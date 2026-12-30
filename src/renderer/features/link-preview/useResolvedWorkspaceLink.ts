/**
 * `[Renderer]` 结合虚拟项目挂载上下文与单父目录缓存切片的本地文件/文件夹链接实时解析 Hook 模块。
 *
 * @remarks
 * 承接 `design/0015`、`design/0016`（跨挂载虚拟路径解析）及 `incidents/0015`（精准订阅单条 `directoryCache[parentCacheKey]` 避免全量目录变动触发历史链接重渲染）。
 */

import * as React from 'react';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';
import { parentDirectory } from '@/stores/workspace/helpers';
import {
  getProjectPathContextSnapshot,
  resolveWorkspacePathTarget,
  type WorkspacePathResolution,
} from '@/stores/workspace/pathResolver';
import type { ClassifiedLinkTarget } from './linkRouter';

// ==============================
// 导出工作区链接解析 Hook 契约
// ==============================

/**
 * {@link useResolvedWorkspaceLink} 的入参配置。
 */
export interface UseResolvedWorkspaceLinkOptions {
  /** 由 `classifyLinkTarget` 产出的初始路由分类结果。 */
  readonly route: ClassifiedLinkTarget;
  /** 当前文档所在基准目录（用于解析 `./`、`../` 相对链接）。 */
  readonly baseDir?: string;
  /** 可选显式覆盖的工作区根路径（如文件精读面板当前聚焦挂载根）。 */
  readonly workspaceRoot?: string;
  /** 是否强制将本地目标视为文件夹（用于 `{{ref:folder:...}}` / `{{ref:dir:...}}` 行内芯片）。 */
  readonly forceFolder?: boolean;
}

/**
 * {@link useResolvedWorkspaceLink} 返回的协同解析结果。
 */
export interface ResolvedWorkspaceLinkResult {
  /** 结合工作区目录元数据修正后的最终路由（可将无尾斜杠目录升级为 `'folder'`）。 */
  readonly route: ClassifiedLinkTarget;
  /** 实际命中的物理工作区根路径（跨挂载时指向目标挂载根）。 */
  readonly workspaceRoot: string;
  /** 解析前的源工作区根路径（用于点击时重新执行跨挂载切换）。 */
  readonly originWorkspaceRoot: string;
  /** 原始链接中的路径原文（用于触发跳转与越界提示）。 */
  readonly rawTargetPath?: string;
  /** 目标路径是否成功解析并落在当前项目/工作区已授权范围内。 */
  readonly isResolvedInWorkspace: boolean;
  /** 目标路径是否指向当前选中仓库之外的外部本地路径。 */
  readonly isExternalTarget?: boolean;
}

// ==============================
// 私有目录探测与路由升级辅助
// ==============================

const SIMPLE_BARE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

function getRawLocalTargetPath(route: ClassifiedLinkTarget): string | null {
  if (route.kind === 'folder') return route.folder.folderPath;
  if (route.kind === 'file') return route.file.filePath;
  if (
    route.kind === 'fallback_tooltip' &&
    route.reason === 'unsupported_scheme' &&
    SIMPLE_BARE_SEGMENT_RE.test(route.href)
  ) {
    return route.href;
  }
  return null;
}

function buildFolderDisplayPath(
  resolution: Extract<WorkspacePathResolution, { kind: 'resolved' }>,
  fallback: string,
): string {
  if (resolution.relativePath) return resolution.relativePath;
  if (resolution.mountAlias) return resolution.mountAlias;
  const tail = resolution.workspaceRoot.replace(/\\/g, '/').split('/').filter(Boolean).pop();
  return tail || fallback || '.';
}

// ==============================
// 导出工作区链接实时类型解析 Hook
// ==============================

/**
 * `[Renderer]` 结合虚拟项目挂载上下文与工作区目录缓存，实时识别并归一化本地文件/文件夹链接。
 *
 * @remarks
 * - 对词法已显式为目录（如末尾 `/`）或解析结果命中挂载根（`relativePath === ''`）的目标直接归类为 `folder`；
 * - 对无后缀且未带行号的本地路径（如 `src/renderer/components`），读取 `directoryCache` 并在已连接状态下
 *   按需触发一次去重 `loadDirectory` 探测其真实 `isDir` 属性，避免将文件夹误渲染或误打开为普通文件；
 * - 对越界/未挂载路径保持原路由与 `isResolvedInWorkspace: false`，不发起任何工作区文件探测 RPC。
 */
export function useResolvedWorkspaceLink({
  route,
  baseDir,
  workspaceRoot: propWorkspaceRoot,
  forceFolder = false,
}: UseResolvedWorkspaceLinkOptions): ResolvedWorkspaceLinkResult {
  // BUG 0207 (P1-5): 当调用方显式传入确定性 workspaceRoot（含 0 挂载纯对话的 ''）时，
  // 停止订阅全局 useWorkspaceStore.workspaceRoot，既防止门禁期串入上一会话仓库路径，又消除 T+420ms 全链接二次重渲染。
  const storeWorkspaceRoot = useWorkspaceStore((s) =>
    propWorkspaceRoot === undefined ? s.workspaceRoot : '',
  );
  const supportsFsRpc = useWorkspaceStore((s) => s.supportsFsRpc);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);

  const rawTargetPath = getRawLocalTargetPath(route);
  const baseRoot = propWorkspaceRoot !== undefined ? propWorkspaceRoot : storeWorkspaceRoot;

  // BUG 0198: 先在无 directoryCache 依赖下解析目标路径与 parentCacheKey，
  // 再仅按单个父目录键精准订阅 directoryCache[parentCacheKey]，消除无关目录变动引发全历史链接重渲染。
  const preResolved = React.useMemo(() => {
    if (!rawTargetPath) {
      return {
        kind: 'passthrough' as const,
        originRoot: baseRoot,
        parentDir: '',
        parentCacheKey: '',
        resolution: null as WorkspacePathResolution | null,
      };
    }

    const projectCtx = getProjectPathContextSnapshot(currentSession, baseRoot);
    const originRoot =
      propWorkspaceRoot !== undefined
        ? propWorkspaceRoot
        : projectCtx.focusWorkspaceRoot || storeWorkspaceRoot;
    const resolution = resolveWorkspacePathTarget({
      rawPath: rawTargetPath,
      workspaceRoot: originRoot,
      baseDir,
      mounts: projectCtx.mounts,
      activeMount: projectCtx.activeMount,
      projectionDirs: projectCtx.projectionDirs,
      registeredRepos: projectCtx.registeredRepos,
      allowRoot: true,
    });

    if (resolution.kind !== 'resolved') {
      return {
        kind: 'unresolved' as const,
        originRoot,
        parentDir: '',
        parentCacheKey: '',
        resolution,
      };
    }

    const parentDir = resolution.relativePath ? parentDirectory(resolution.relativePath) : '';
    const parentCacheKey = workspaceCacheKey(resolution.workspaceRoot, parentDir);
    return {
      kind: 'resolved' as const,
      originRoot,
      parentDir,
      parentCacheKey,
      resolution,
    };
  }, [
    activeMountIdBySession,
    baseDir,
    baseRoot,
    currentSession,
    projectsById,
    propWorkspaceRoot,
    rawTargetPath,
    storeWorkspaceRoot,
  ]);

  const cachedEntries = useWorkspaceStore((s) =>
    preResolved.parentCacheKey ? s.directoryCache[preResolved.parentCacheKey] : undefined,
  );

  const computed = React.useMemo(() => {
    if (preResolved.kind === 'passthrough' || !rawTargetPath || !preResolved.resolution) {
      return {
        route,
        workspaceRoot: baseRoot,
        originWorkspaceRoot: baseRoot,
        rawTargetPath: undefined as string | undefined,
        isResolvedInWorkspace: false,
        probeTarget: null as { workspaceRoot: string; parentDir: string } | null,
      };
    }

    const { originRoot, resolution, parentDir } = preResolved;

    if (resolution.kind !== 'resolved') {
      if (resolution.externalPath && (route.kind === 'file' || route.kind === 'folder')) {
        if (route.kind === 'folder' || forceFolder) {
          return {
            route: {
              kind: 'folder' as const,
              href: route.href,
              normalizedUrl: resolution.externalPath,
              displayHost: resolution.externalPath,
              folder: { folderPath: resolution.externalPath },
            },
            workspaceRoot: originRoot,
            originWorkspaceRoot: originRoot,
            rawTargetPath,
            isResolvedInWorkspace: false,
            isExternalTarget: true,
            probeTarget: null,
          };
        }
        const lineSuffix =
          route.file.startLine !== undefined
            ? route.file.endLine !== undefined &&
              route.file.endLine !== route.file.startLine
              ? `#L${route.file.startLine}-L${route.file.endLine}`
              : `#L${route.file.startLine}`
            : '';
        return {
          route: {
            ...route,
            normalizedUrl: `${resolution.externalPath}${lineSuffix}`,
            file: {
              ...route.file,
              filePath: resolution.externalPath,
            },
          },
          workspaceRoot: originRoot,
          originWorkspaceRoot: originRoot,
          rawTargetPath,
          isResolvedInWorkspace: false,
          isExternalTarget: true,
          probeTarget: null,
        };
      }
      return {
        route,
        workspaceRoot: originRoot,
        originWorkspaceRoot: originRoot,
        rawTargetPath: route.kind === 'fallback_tooltip' ? undefined : rawTargetPath,
        isResolvedInWorkspace: false,
        isExternalTarget: false,
        probeTarget: null,
      };
    }

    const matchedEntry = resolution.relativePath
      ? cachedEntries?.find((entry) => entry.path === resolution.relativePath)
      : undefined;

    const hasLineRange = route.kind === 'file' && route.file.startLine !== undefined;
    const canProbeParent =
      !hasLineRange &&
      !forceFolder &&
      resolution.relativePath !== '' &&
      !cachedEntries &&
      (route.kind === 'file' || route.kind === 'fallback_tooltip');

    // 裸单段名仅在目录缓存实际命中真实条目时才升级，避免普通文本误判为本地路径
    if (route.kind === 'fallback_tooltip') {
      if (!matchedEntry) {
        return {
          route,
          workspaceRoot: originRoot,
          originWorkspaceRoot: originRoot,
          rawTargetPath: undefined,
          isResolvedInWorkspace: false,
          probeTarget: canProbeParent
            ? { workspaceRoot: resolution.workspaceRoot, parentDir }
            : null,
        };
      }
      if (matchedEntry.isDir) {
        return {
          route: {
            kind: 'folder' as const,
            href: route.href,
            normalizedUrl: resolution.relativePath,
            displayHost: resolution.relativePath,
            folder: { folderPath: resolution.relativePath },
          },
          workspaceRoot: resolution.workspaceRoot,
          originWorkspaceRoot: originRoot,
          rawTargetPath,
          isResolvedInWorkspace: true,
          probeTarget: null,
        };
      }
      return {
        route: {
          kind: 'file' as const,
          href: route.href,
          normalizedUrl: resolution.relativePath,
          displayHost: resolution.relativePath,
          file: { filePath: resolution.relativePath },
        },
        workspaceRoot: resolution.workspaceRoot,
        originWorkspaceRoot: originRoot,
        rawTargetPath,
        isResolvedInWorkspace: true,
        probeTarget: null,
      };
    }

    if (
      route.kind === 'folder' ||
      forceFolder ||
      (!hasLineRange && (resolution.relativePath === '' || matchedEntry?.isDir === true))
    ) {
      const folderPath = buildFolderDisplayPath(resolution, rawTargetPath);
      return {
        route: {
          kind: 'folder' as const,
          href: route.href,
          normalizedUrl: folderPath,
          displayHost: folderPath,
          folder: { folderPath },
        },
        workspaceRoot: resolution.workspaceRoot,
        originWorkspaceRoot: originRoot,
        rawTargetPath,
        isResolvedInWorkspace: true,
        probeTarget: null,
      };
    }

    if (route.kind !== 'file') {
      return {
        route,
        workspaceRoot: originRoot,
        originWorkspaceRoot: originRoot,
        rawTargetPath: undefined as string | undefined,
        isResolvedInWorkspace: false,
        probeTarget: null,
      };
    }

    const lineSuffix =
      route.file.startLine !== undefined
        ? route.file.endLine !== undefined &&
          route.file.endLine !== route.file.startLine
          ? `#L${route.file.startLine}-L${route.file.endLine}`
          : `#L${route.file.startLine}`
        : '';

    return {
      route: {
        ...route,
        normalizedUrl: `${resolution.relativePath}${lineSuffix}`,
        file: {
          ...route.file,
          // 显式项目链接保留其根，避免后续预览把仓内路径再次当成无归属的裸链接。
          filePath: resolution.explicitMount
            ? `${resolution.workspaceRoot.replace(/[\\/]+$/, '')}/${resolution.relativePath}`
            : resolution.relativePath,
        },
      },
      workspaceRoot: resolution.workspaceRoot,
      originWorkspaceRoot: originRoot,
      rawTargetPath,
      isResolvedInWorkspace: true,
      isExternalTarget: false,
      probeTarget: canProbeParent
        ? { workspaceRoot: resolution.workspaceRoot, parentDir }
        : null,
    };
  }, [
    baseRoot,
    cachedEntries,
    forceFolder,
    preResolved,
    rawTargetPath,
    route,
  ]);

  const probeRoot = computed.probeTarget?.workspaceRoot ?? '';
  const probeParentDir = computed.probeTarget?.parentDir ?? '';
  const hasProbeTarget = Boolean(computed.probeTarget);

  React.useEffect(() => {
    if (!hasProbeTarget || !probeRoot) return;
    if (supportsFsRpc === false || connectionStatus !== 'connected') return;
    void useWorkspaceStore
      .getState()
      .loadDirectory(probeRoot, probeParentDir)
      .catch(() => {});
  }, [connectionStatus, hasProbeTarget, probeParentDir, probeRoot, supportsFsRpc]);

  return {
    route: computed.route,
    workspaceRoot: computed.workspaceRoot,
    originWorkspaceRoot: computed.originWorkspaceRoot,
    rawTargetPath: computed.rawTargetPath,
    isResolvedInWorkspace: computed.isResolvedInWorkspace,
    isExternalTarget: Boolean(computed.isExternalTarget),
  };
}

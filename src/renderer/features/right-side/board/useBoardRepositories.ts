/**
 * `[Renderer]` 实况看板多挂载仓库范围解析、后台静默 Git 同步与会话项目标题解析模块。
 *
 * @remarks
 * 对应设计见 `design/0011`、`design/0009` 与 `design/0024`；
 * 在不干扰前台聚焦仓库的前提下，为多挂载会话下的非聚焦仓库静默维护文件监听与 Git 状态快照。
 */

import { useEffect, useMemo } from 'react';
import type { SessionSummary__Output } from '@shared/types/index';
import { isBrowserAsyncRenderRuntime, scheduleAfterPaintTransition } from '@/lib/asyncRender';
import { useConnectionStore } from '@/stores/connection.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { resolveSessionFocusWorkspaceRoot, sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { getFileBasename } from '../rightPaneUtils';

// ==============================
// 私有默认会话占位标题集合
// ==============================

const DEFAULT_BOARD_SESSION_PLACEHOLDERS = new Set([
  '新对话',
  'new chat',
  'untitled',
  'untitled chat',
]);

// ==============================
// 导出项目标题解析与多仓订阅 Hook
// ==============================

/**
 * 统一解析实况看板（悬浮看板 / 嵌入看板）顶部「项目」卡片展示标题：
 * `本机别名 ＞ 非占位会话标题 ＞ 所属虚拟项目 displayName ＞ 占位标题`，
 * 确保 AI 自动改名、用户手工改名、本地别名降级与分叉共享项目均与侧栏、顶栏实时一致。
 */
export function resolveBoardSessionProjectTitle(options: {
  readonly session: Pick<SessionSummary__Output, 'sessionId' | 'title' | 'projectId'> | null | undefined;
  readonly projectDisplayName?: string | null;
  readonly localAlias?: string | null;
}): string | undefined {
  const { session, projectDisplayName, localAlias } = options;
  const cleanProjectName = (projectDisplayName ?? '').trim();
  if (!session) {
    return cleanProjectName || undefined;
  }
  const cleanAlias = (localAlias ?? '').trim();
  if (cleanAlias) {
    return cleanAlias;
  }
  const cleanTitle = (session.title ?? '').trim();
  if (cleanTitle && !DEFAULT_BOARD_SESSION_PLACEHOLDERS.has(cleanTitle.toLowerCase())) {
    return cleanTitle;
  }
  if (cleanProjectName) {
    return cleanProjectName;
  }
  return cleanTitle || undefined;
}

/**
 * `[Renderer]` 解析当前会话挂载的有效 Git 仓库列表、聚焦根路径与项目展示名，并后台静默同步非聚焦仓库状态。
 *
 * @remarks
 * - 自动过滤 `detached` / `missing` 挂载并按规范化路径去重；
 * - 已连接 Daemon 时在浏览器首帧绘制后通过 `scheduleAfterPaintTransition` 为非聚焦仓补充监听与静默 Git 状态刷新，
 *   绝不改写当前前台工作区根目录。
 *
 * @returns 挂载仓库列表、当前聚焦根路径、解析后的项目标题及是否属于无挂载项目的标记
 */
export function useBoardRepositories(deferred = false) {
  const session = useSessionStore((state) => state.view.session);
  const projects = useProjectStore((state) => state.projectsById);
  const active = useProjectStore((state) => state.activeMountIdBySession);
  const localAlias = useUiStore((state) =>
    session?.sessionId ? state.localSessionAliases[session.sessionId] : undefined,
  );
  const focusRoot = resolveSessionFocusWorkspaceRoot(session, projects, active);
  const mounts = (session?.projectId ? projects[session.projectId]?.mounts : undefined) ?? session?.mountedRepos;
  const repos = useMemo(() => {
    const seen = new Set<string>();
    return (mounts ?? []).flatMap((mount) => {
      if (mount.status === 'detached' || mount.status === 'missing') return [];
      const root = sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath);
      if (!root || seen.has(root)) return [];
      seen.add(root);
      return [{ root, name: mount.mountAlias || getFileBasename(root), branch: mount.activeWorktreeBranch }];
    });
  }, [mounts]);
  // 未聚焦仓库也要有独立的状态快照。复用工作区的监听去重和请求合并，不能改写前台根目录。
  const connected = useConnectionStore((s) => s.connection.status === 'connected');
  const epoch = useConnectionStore((s) => s.connection.handshake?.daemonEpoch);
  useEffect(() => {
    if (!connected || deferred) return;
    const syncBackgroundRepos = () => {
      const ws = useWorkspaceStore.getState();
      for (const { root } of repos) {
        if (root === focusRoot) continue;
        ws.ensureWorkspaceWatch(root);
        void ws.loadWorkspaceGit(root, { silent: true, background: true });
      }
    };
    if (!isBrowserAsyncRenderRuntime()) {
      syncBackgroundRepos();
      return;
    }
    return scheduleAfterPaintTransition(syncBackgroundRepos, 1);
  }, [connected, deferred, epoch, repos, focusRoot]);
  const projectDisplayName = session?.projectId ? projects[session.projectId]?.displayName : undefined;
  return {
    repos,
    focusRoot,
    projectName: resolveBoardSessionProjectTitle({
      session,
      projectDisplayName,
      localAlias,
    }),
    unmounted: Boolean(session?.projectId && !repos.length),
  };
}

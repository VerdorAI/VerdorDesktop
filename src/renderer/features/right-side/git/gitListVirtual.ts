/**
 * `[Renderer]` 右侧 Git 变更列表（单仓 / 多仓）扁平虚拟滚动拍平纯计算模块（`BUG 0190`）。
 *
 * @remarks
 * 将单仓分组与多挂载仓库树统一拍平为恒定像素高度序列，供 `@tanstack/react-virtual` 驱动，
 * 确保数百至上千个变更文件场景下活 DOM 恒定维持在视口级（约 25–40 行），彻底消除
 * RightSide 展开/收起/拖宽及 Sheet 伸缩期间的全量行重排开销。
 */

import type { GetGitStatusResponse__Output } from '@shared/types/index';
import type { GitChangesViewMode } from '@/stores/ui.store';
import type { EnrichedGitFile } from '../rightPaneUtils';
import { gitFileId, gitGroup, gitGroups, type GitGroup } from './gitChanges';
import { buildGitChangeTree, flattenGitChangeTree } from './gitChangeTree';

// ==============================
// 导出常量与虚拟项数据结构
// ==============================

/** 单仓变更分组头高度（对应 `h-7` = `28px`）。 */
export const GIT_SINGLE_GROUP_HEADER_HEIGHT_PX = 28;

/** 多仓仓库标题行高度（对应 `h-7` + `py-1` = `36px`）。 */
export const GIT_MULTI_REPO_HEADER_HEIGHT_PX = 36;

/** 多仓内部子分组头高度（对应 `h-6` = `24px`）。 */
export const GIT_MULTI_GROUP_HEADER_HEIGHT_PX = 24;

/** 多仓空态/加载提示行高度（`28px`）。 */
export const GIT_MULTI_NOTICE_HEIGHT_PX = 28;

/** 超过该拍平项数时在真实 DOM 视口下启用 `@tanstack/react-virtual` 虚拟化。 */
export const GIT_LIST_VIRTUALIZE_THRESHOLD = 40;

/** 虚拟容器在首帧或无尺寸环境下的兜底测量矩形。 */
export const GIT_VIRTUAL_FALLBACK_RECT = { width: 280, height: 760 } as const;

/** 单个挂载仓库元数据。 */
export interface GitListMountRepo {
  readonly mountId: string;
  readonly root: string;
  readonly label: string;
  readonly isMissing: boolean;
}

/** 多仓聚合视图的单个仓库条目。 */
export interface GitMultiMountRepoEntry {
  readonly mount: GitListMountRepo;
  readonly status: GetGitStatusResponse__Output | null | undefined;
  readonly allFiles: readonly EnrichedGitFile[];
  readonly visible: readonly EnrichedGitFile[];
}

/** 单仓拍平后的虚拟列表项。 */
export type FlatSingleGitVirtualItem =
  | {
      readonly kind: 'group-header';
      readonly key: string;
      readonly groupId: GitGroup;
      readonly title: string;
      readonly files: readonly EnrichedGitFile[];
      readonly top: number;
      readonly height: number;
    }
  | {
      readonly kind: 'dir-row';
      readonly key: string;
      readonly groupId: GitGroup;
      readonly dirKey: string;
      readonly path: string;
      readonly label: string;
      readonly depth: number;
      readonly isCollapsed: boolean;
      readonly fileCount: number;
      readonly hasConflict: boolean;
      readonly top: number;
      readonly height: number;
    }
  | {
      readonly kind: 'file-row';
      readonly key: string;
      readonly groupId: GitGroup;
      readonly depth: number;
      readonly file: EnrichedGitFile;
      readonly fileId: string;
      readonly top: number;
      readonly height: number;
    };

/** 单仓拍平结果。 */
export interface FlattenedSingleGitList {
  readonly items: readonly FlatSingleGitVirtualItem[];
  readonly indexByFileId: ReadonlyMap<string, number>;
  readonly totalHeight: number;
}

/** 多仓拍平后的虚拟列表项。 */
export type FlatMultiGitVirtualItem =
  | {
      readonly kind: 'repo-header';
      readonly key: string;
      readonly entry: GitMultiMountRepoEntry;
      readonly isCollapsed: boolean;
      readonly isFirst: boolean;
      readonly top: number;
      readonly height: number;
    }
  | {
      readonly kind: 'repo-notice';
      readonly key: string;
      readonly mountId: string;
      readonly notice: 'non-repo' | 'loading' | 'filtered' | 'clean';
      readonly top: number;
      readonly height: number;
    }
  | {
      readonly kind: 'group-header';
      readonly key: string;
      readonly mount: GitListMountRepo;
      readonly groupId: GitGroup;
      readonly title: string;
      readonly files: readonly EnrichedGitFile[];
      readonly top: number;
      readonly height: number;
    }
  | {
      readonly kind: 'dir-row';
      readonly key: string;
      readonly mount: GitListMountRepo;
      readonly groupId: GitGroup;
      readonly dirKey: string;
      readonly path: string;
      readonly label: string;
      readonly depth: number;
      readonly isCollapsed: boolean;
      readonly fileCount: number;
      readonly hasConflict: boolean;
      readonly top: number;
      readonly height: number;
    }
  | {
      readonly kind: 'file-row';
      readonly key: string;
      readonly mount: GitListMountRepo;
      readonly groupId: GitGroup;
      readonly depth: number;
      readonly file: EnrichedGitFile;
      readonly fileId: string;
      readonly top: number;
      readonly height: number;
    };

/** 多仓拍平结果。 */
export interface FlattenedMultiGitList {
  readonly items: readonly FlatMultiGitVirtualItem[];
  readonly indexByRootAndFileId: ReadonlyMap<string, number>;
  readonly totalHeight: number;
}

// ==============================
// 导出环境判定与拍平纯函数
// ==============================

/**
 * 判断当前是否处于支持真实 DOM 布局与 `ResizeObserver` 的浏览器/Electron 运行时。
 * Node SSR 与轻量无 DOM Hook 沙箱返回 `false`，保持同步/静态输出 100% 兼容既有单测。
 */
export function isRealDomVirtualRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    typeof ResizeObserver !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function'
  );
}

/**
 * 稳定模块级 `observeElementRect` 实现，避免每次渲染重建回调干扰 `@tanstack/react-virtual`。
 */
export function observeGitVirtualElementRect(
  instance: { readonly scrollElement: Element | null },
  cb: (rect: { readonly width: number; readonly height: number }) => void,
): (() => void) | void {
  const element = instance.scrollElement;
  if (!element) {
    cb(GIT_VIRTUAL_FALLBACK_RECT);
    return;
  }
  const emit = () => {
    const rect = element.getBoundingClientRect();
    cb({
      width: rect.width > 0 ? rect.width : GIT_VIRTUAL_FALLBACK_RECT.width,
      height: rect.height > 0 ? rect.height : GIT_VIRTUAL_FALLBACK_RECT.height,
    });
  };
  emit();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(emit);
  observer.observe(element);
  return () => observer.disconnect();
}

/**
 * 生成单仓或多仓目录折叠状态键，确保不同仓库与分组的同名目录折叠状态互不冲突。
 */
export function makeGitTreeDirCollapseKey(
  scopeId: string,
  groupId: GitGroup,
  dirPath: string,
): string {
  return `${scopeId}::${groupId}::${dirPath}`;
}

/**
 * 将单仓有序 Git 变更列表拍平为恒高虚拟项序列（支持列表模式与类 GitHub 压缩文件树模式）。
 */
export function flattenSingleRepoGitList(params: {
  readonly files: readonly EnrichedGitFile[];
  readonly rowHeight: number;
  readonly viewMode?: GitChangesViewMode;
  readonly collapsedDirKeys?: ReadonlySet<string>;
  readonly scopeId?: string;
}): FlattenedSingleGitList {
  const {
    files,
    rowHeight,
    viewMode = 'list',
    collapsedDirKeys,
    scopeId = 'single',
  } = params;
  const safeRowHeight = Math.max(20, Math.round(rowHeight));
  const items: FlatSingleGitVirtualItem[] = [];
  const indexByFileId = new Map<string, number>();

  const grouped: Record<GitGroup, EnrichedGitFile[]> = {
    conflicts: [],
    changes: [],
  };
  for (const file of files) {
    grouped[gitGroup(file)].push(file);
  }

  let cursorY = 0;
  for (const { id, title } of gitGroups) {
    const group = grouped[id];
    if (!group.length) {
      continue;
    }

    items.push({
      kind: 'group-header',
      key: `group:${id}`,
      groupId: id,
      title,
      files: group,
      top: cursorY,
      height: GIT_SINGLE_GROUP_HEADER_HEIGHT_PX,
    });
    cursorY += GIT_SINGLE_GROUP_HEADER_HEIGHT_PX;

    // 合并冲突分组始终保持平铺直显（不埋入深层目录树），普通变更分组按 viewMode 渲染树或列表。
    if (viewMode === 'tree' && id !== 'conflicts') {
      const treeNodes = buildGitChangeTree(group);
      const flatEntries = flattenGitChangeTree(treeNodes, (dirPath) =>
        Boolean(collapsedDirKeys?.has(makeGitTreeDirCollapseKey(scopeId, id, dirPath))),
      );
      for (const entry of flatEntries) {
        if (entry.kind === 'dir') {
          const dirKey = makeGitTreeDirCollapseKey(scopeId, id, entry.path);
          items.push({
            kind: 'dir-row',
            key: `dir:${dirKey}`,
            groupId: id,
            dirKey,
            path: entry.path,
            label: entry.label,
            depth: entry.depth,
            isCollapsed: entry.isCollapsed,
            fileCount: entry.fileCount,
            hasConflict: entry.hasConflict,
            top: cursorY,
            height: safeRowHeight,
          });
          cursorY += safeRowHeight;
        } else {
          indexByFileId.set(entry.fileId, items.length);
          items.push({
            kind: 'file-row',
            key: entry.fileId,
            groupId: id,
            depth: entry.depth,
            file: entry.file,
            fileId: entry.fileId,
            top: cursorY,
            height: safeRowHeight,
          });
          cursorY += safeRowHeight;
        }
      }
      continue;
    }

    for (const file of group) {
      const fileId = gitFileId(file);
      indexByFileId.set(fileId, items.length);
      items.push({
        kind: 'file-row',
        key: fileId,
        groupId: id,
        depth: 0,
        file,
        fileId,
        top: cursorY,
        height: safeRowHeight,
      });
      cursorY += safeRowHeight;
    }
  }

  return {
    items,
    indexByFileId,
    totalHeight: cursorY,
  };
}

/**
 * 将多挂载仓库 Git 变更列表拍平为恒高虚拟项序列（支持列表模式与类 GitHub 压缩文件树模式）。
 */
export function flattenMultiMountGitList(params: {
  readonly entries: readonly GitMultiMountRepoEntry[];
  readonly collapsedMountIds: ReadonlySet<string>;
  readonly rowHeight: number;
  readonly viewMode?: GitChangesViewMode;
  readonly collapsedDirKeys?: ReadonlySet<string>;
}): FlattenedMultiGitList {
  const {
    entries,
    collapsedMountIds,
    rowHeight,
    viewMode = 'list',
    collapsedDirKeys,
  } = params;
  const safeRowHeight = Math.max(20, Math.round(rowHeight));
  const items: FlatMultiGitVirtualItem[] = [];
  const indexByRootAndFileId = new Map<string, number>();

  let cursorY = 0;
  for (let repoIdx = 0; repoIdx < entries.length; repoIdx += 1) {
    const entry = entries[repoIdx]!;
    const { mount, status, allFiles, visible } = entry;
    const isCollapsed = collapsedMountIds.has(mount.mountId);

    items.push({
      kind: 'repo-header',
      key: `repo:${mount.mountId}`,
      entry,
      isCollapsed,
      isFirst: repoIdx === 0,
      top: cursorY,
      height: GIT_MULTI_REPO_HEADER_HEIGHT_PX,
    });
    cursorY += GIT_MULTI_REPO_HEADER_HEIGHT_PX;

    if (isCollapsed) continue;

    if (status?.isGitRepo === false) {
      items.push({
        kind: 'repo-notice',
        key: `notice:${mount.mountId}:non-repo`,
        mountId: mount.mountId,
        notice: 'non-repo',
        top: cursorY,
        height: GIT_MULTI_NOTICE_HEIGHT_PX,
      });
      cursorY += GIT_MULTI_NOTICE_HEIGHT_PX;
      continue;
    }

    if (!status) {
      items.push({
        kind: 'repo-notice',
        key: `notice:${mount.mountId}:loading`,
        mountId: mount.mountId,
        notice: 'loading',
        top: cursorY,
        height: GIT_MULTI_NOTICE_HEIGHT_PX,
      });
      cursorY += GIT_MULTI_NOTICE_HEIGHT_PX;
      continue;
    }

    if (!visible.length) {
      items.push({
        kind: 'repo-notice',
        key: `notice:${mount.mountId}:${allFiles.length > 0 ? 'filtered' : 'clean'}`,
        mountId: mount.mountId,
        notice: allFiles.length > 0 ? 'filtered' : 'clean',
        top: cursorY,
        height: GIT_MULTI_NOTICE_HEIGHT_PX,
      });
      cursorY += GIT_MULTI_NOTICE_HEIGHT_PX;
      continue;
    }

    const grouped: Record<GitGroup, EnrichedGitFile[]> = {
      conflicts: [],
      changes: [],
    };
    for (const file of visible) {
      grouped[gitGroup(file)].push(file);
    }

    // 仓库头已展示该仓总文件数与总 Diff 统计；无合并冲突时无需再渲染重复的「变更 · N +X -Y」子分组头。
    const showGroupHeaders = grouped.conflicts.length > 0;
    for (const { id, title } of gitGroups) {
      const group = grouped[id];
      if (!group.length) continue;

      if (showGroupHeaders) {
        items.push({
          kind: 'group-header',
          key: `repo:${mount.mountId}:group:${id}`,
          mount,
          groupId: id,
          title,
          files: group,
          top: cursorY,
          height: GIT_MULTI_GROUP_HEADER_HEIGHT_PX,
        });
        cursorY += GIT_MULTI_GROUP_HEADER_HEIGHT_PX;
      }

      if (viewMode === 'tree' && id !== 'conflicts') {
        const treeNodes = buildGitChangeTree(group);
        const flatEntries = flattenGitChangeTree(treeNodes, (dirPath) =>
          Boolean(collapsedDirKeys?.has(makeGitTreeDirCollapseKey(mount.mountId, id, dirPath))),
        );
        for (const treeEntry of flatEntries) {
          if (treeEntry.kind === 'dir') {
            const dirKey = makeGitTreeDirCollapseKey(mount.mountId, id, treeEntry.path);
            items.push({
              kind: 'dir-row',
              key: `repo:${mount.mountId}:dir:${dirKey}`,
              mount,
              groupId: id,
              dirKey,
              path: treeEntry.path,
              label: treeEntry.label,
              depth: treeEntry.depth,
              isCollapsed: treeEntry.isCollapsed,
              fileCount: treeEntry.fileCount,
              hasConflict: treeEntry.hasConflict,
              top: cursorY,
              height: safeRowHeight,
            });
            cursorY += safeRowHeight;
          } else {
            indexByRootAndFileId.set(`${mount.root}::${treeEntry.fileId}`, items.length);
            items.push({
              kind: 'file-row',
              key: `${mount.root}::${treeEntry.fileId}`,
              mount,
              groupId: id,
              depth: treeEntry.depth,
              file: treeEntry.file,
              fileId: treeEntry.fileId,
              top: cursorY,
              height: safeRowHeight,
            });
            cursorY += safeRowHeight;
          }
        }
        continue;
      }

      for (const file of group) {
        const fileId = gitFileId(file);
        indexByRootAndFileId.set(`${mount.root}::${fileId}`, items.length);
        items.push({
          kind: 'file-row',
          key: `${mount.root}::${fileId}`,
          mount,
          groupId: id,
          depth: 0,
          file,
          fileId,
          top: cursorY,
          height: safeRowHeight,
        });
        cursorY += safeRowHeight;
      }
    }
  }

  return {
    items,
    indexByRootAndFileId,
    totalHeight: cursorY,
  };
}

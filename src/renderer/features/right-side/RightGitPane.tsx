/**
 * `[Renderer]` 右侧协作面板 Git 变更、提交历史与对话记录子视图容器。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0010`、`design/0016`、`design/0067`、`design/0070`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  DiscoveredWorktreeItem__Output,
  GitCommitSummary__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import type { TimelineItem } from '@/entities/timeline';
import {
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  FolderGit2,
  FolderPlus,
  FolderTree,
  GitBranch,
  GitFork,
  List,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  buildFileLabelDragDescriptor,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useActiveLabelDrag,
} from '@/components/label-drag';
import { DiffFlipStat } from '@/components/ui/diff-flip-counter';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useHorizontalRailFade } from '@/components/ui/useHorizontalRailFade';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { CheckpointsTab } from '@/features/workspace-inspector/CheckpointsTab';
import {
  CheckpointDiffSheet,
  type CheckpointDiffTarget,
} from '@/features/workspace-inspector/CheckpointDiffSheet';
import { splitGitChanges } from '@/stores/workspace/helpers';
import { computeDiffViewActivity } from '@/stores/workspace/diffSync';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useProgressiveCount,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  formatMountDisplayTarget,
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useEffectiveMounts,
  useHasTempCloneWorktreeCapability,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import {
  fileDiffKey, filterPendingReviewsForSession, useWorkspaceStore, workspaceRelativePath,
  type GitSubView, type PendingReviewComment,
} from '@/stores/workspace.store';
import { UnmountedWorkspaceEmptyState } from './MountRepoSwitcher';
import {
  computeHorizontalScrollContentWidth,
  estimateMonospaceTextWidth,
} from './files/fileTreeLayout';
import { useTransientLocalBlur } from './files/filePreview';
import {
  GIT_TREE_INDENT_STEP_PX,
  GitChangeDirRow,
  GitChangeRow,
  GitChangesEmptyState,
} from './git/GitChangeRow';
import { GitDiffSheet } from './git/GitDiffSheet';
import { gitFileId, gitGroup, gitGroups, isGitConflict, orderedGitFiles } from './git/gitChanges';
import {
  buildGitChangeTree,
  collectGitChangeTreeFiles,
  findGitTreeAncestorDirPaths,
} from './git/gitChangeTree';
import {
  flattenMultiMountGitList,
  flattenSingleRepoGitList,
  GIT_LIST_VIRTUALIZE_THRESHOLD,
  GIT_VIRTUAL_FALLBACK_RECT,
  isRealDomVirtualRuntime,
  makeGitTreeDirCollapseKey,
  observeGitVirtualElementRect,
  type FlatMultiGitVirtualItem,
  type FlatSingleGitVirtualItem,
} from './git/gitListVirtual';
import { shouldPrefetchGitListDiffs } from './git/gitDiffWindow';
import { GitHistoryView, resolveDefaultHistoryMountId } from './git/GitHistoryView';
import {
  clearPendingGitCommentJump,
  consumePendingGitCommentJump,
  jumpToPendingReviewComment,
  peekPendingGitCommentJump,
  PendingReview,
  subscribePendingGitCommentJump,
} from './git/PendingReview';
import {
  buildSessionEditMap,
  getFileBasename,
  mergeGitChangeFiles,
  toEnrichedGitFiles,
  type EnrichedGitFile,
} from './rightPaneUtils';

// ==============================
// 导出 Props 接口
// ==============================

/**
 * {@link RightGitPane} 组件属性。
 */
export interface RightGitPaneProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为分栏副面板）。 */
  paneIdx: 0 | 1;
  /** 当前面板运行时状态快照。 */
  pane: RightPaneState;
  /** 是否处于大屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;
  /** 是否处于移动窄屏断点（禁用自动宽屏展开，保持单列紧凑视图）。 */
  isMobileViewport?: boolean;
  /** 可选附加容器类名。 */
  className?: string;
}

// ==============================
// 私有常量与细粒度 Diff 统计子组件
// ==============================

const HISTORY_SPLIT_SENTINEL = 'commit:history';
const CHECKPOINT_SHEET_SENTINEL = 'checkpoint:diff';
const action = 'rounded px-1.5 py-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40';
const tabIds: readonly GitSubView[] = ['changes', 'history', 'checkpoints'];

/** 在列表模式下为同名改动文件生成紧凑父目录消歧提示（唯一文件名不加冗余路径）。 */
function buildDuplicateBasenameHints(
  files: readonly EnrichedGitFile[],
): ReadonlyMap<string, string> {
  const counts = new Map<string, number>();
  for (const file of files) {
    const base = getFileBasename(file.path);
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const hints = new Map<string, string>();
  for (const file of files) {
    const base = getFileBasename(file.path);
    if ((counts.get(base) ?? 0) < 2) continue;
    const normalized = file.path.replace(/\\/g, '/');
    const slashIdx = normalized.lastIndexOf('/');
    if (slashIdx > 0) {
      hints.set(gitFileId(file), normalized.slice(0, slashIdx));
    }
  }
  return hints;
}

function normalizeDiscoveredWorktreePathKey(rawPath: string | null | undefined): string {
  return (rawPath ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

/** 单行细粒度订阅自身 Diff 统计，消除整表订阅 `fileDiffCache` 导致的 N 次全量重渲染。 */
const GitRowDiffBadge = React.memo(function GitRowDiffBadge({
  root,
  file,
  onOpenDiff,
}: {
  root: string;
  file: EnrichedGitFile;
  onOpenDiff: () => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const key = fileDiffKey(root, file.path, file.staged);
  const diff = useWorkspaceStore((state) => state.fileDiffCache[key]);
  if (diff?.isBinary || (!diff && file.isBinary)) return null;
  if (!diff && file.added === undefined && file.removed === undefined) return null;
  return (
    <DiffFlipStat
      className="text-[10px]"
      added={diff?.additions ?? file.added ?? 0}
      removed={diff?.deletions ?? file.removed ?? 0}
      hideZero
      title={t('git.pane.viewFullDiffTitle', { path: file.path })}
      onClick={onOpenDiff}
    />
  );
});

/** 聚合计算一组或多仓 Git 变更文件的总增删行数，以基本字符串签名订阅避免整表重渲染。 */
const GitAggregateDiffBadge = React.memo(function GitAggregateDiffBadge({
  entries,
  className,
}: {
  readonly entries: readonly { readonly root: string; readonly files: readonly EnrichedGitFile[] }[];
  readonly className?: string;
}) {
  const sig = useWorkspaceStore((state) => {
    let added = 0;
    let removed = 0;
    let hasAny = false;
    for (const bucket of entries) {
      for (const file of bucket.files) {
        const diff = state.fileDiffCache[fileDiffKey(bucket.root, file.path, file.staged)];
        if (diff?.isBinary || (!diff && file.isBinary)) continue;
        const a = diff?.additions ?? file.added;
        const r = diff?.deletions ?? file.removed;
        if (a !== undefined || r !== undefined) {
          hasAny = true;
          added += a ?? 0;
          removed += r ?? 0;
        }
      }
    }
    return hasAny ? `${added}:${removed}` : '';
  });
  if (!sig) return null;
  const [addedStr, removedStr] = sig.split(':');
  const added = Number(addedStr) || 0;
  const removed = Number(removedStr) || 0;
  if (added === 0 && removed === 0) return null;
  return (
    <span data-slot="git-total-diff-stat" className="inline-flex shrink-0 items-center">
      <DiffFlipStat
        className={cn('text-[10.5px]', className)}
        added={added}
        removed={removed}
        asSpan
        hideZero
      />
    </span>
  );
});

// ==============================
// 导出右侧 Git 面板组件
// ==============================

/**
 * `[Renderer]` 右侧协作面板 Git 变更管理、提交树历史与检查点组合视图。
 *
 * @remarks
 * 承接 `design/0008`、`design/0009` 与 `design/0070`：
 * - 以统一 `HEAD ↔ Worktree` 单列表展示多挂载仓库变更与跨目录重命名（`R`），冲突条目置顶，弱化暂存区与手工提交表单；
 * - 集成变更（`changes`）、拓扑提交历史（`history`）与工作区检查点（`checkpoints`）三子视图，
 *   并在选中条目时展开 `GitDiffSheet` 宽屏预览；
 * - Diff 统计 badge 采用细粒度订阅，避免 `fileDiffCache` 增量回填导致整表重渲染。
 *
 * @param props - 组件属性 {@link RightGitPaneProps}
 * @returns 右侧 Git 面板视图元素
 */
export const RightGitPane: React.FC<RightGitPaneProps> = ({
  paneIdx,
  pane,
  inlineDetail = false,
  isMobileViewport = false,
  className,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const activeSessionId = useSessionStore((state) => state.activeSessionId);
  const session = useSessionStore((state) => state.view.session);
  const hasSession = Boolean(activeSessionId);
  // 欢迎态无会话时隐藏「检查（checkpoints）」分段，并将历史残留的 checkpoints 状态安全派生回退为 changes（design/0102）。
  const visibleTabIds = React.useMemo<readonly GitSubView[]>(
    () => (hasSession ? tabIds : ['changes', 'history']),
    [hasSession],
  );
  const tabs = React.useMemo<readonly [GitSubView, string][]>(
    () => visibleTabIds.map((id) => [id, t(`git.tabs.${id}`)]),
    [t, visibleTabIds],
  );
  const gitTarget = useWorkspaceStore((state) => state.gitTargetRoot);
  const rawSubView = useWorkspaceStore((state) => state.gitSubView);
  const subView: GitSubView = !hasSession && rawSubView === 'checkpoints' ? 'changes' : rawSubView;
  const reviewQueue = useWorkspaceStore((state) => state.pendingReviewComments);
  const writable = useWorkspaceStore((state) => state.gitCapabilities.supportsStageCommitRpc !== false);
  const rightOpen = useUiStore((state) => state.rightOpen);
  const gitChangesViewMode = useUiStore((state) => state.gitChangesViewMode);
  const setGitChangesViewMode = useUiStore((state) => state.setGitChangesViewMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const codeFontSizePx = useUiStore((state) => state.resolvedFonts.codeFontSizePx);
  // 仅订阅已提交回合 + 当前活跃回合工具调用签名，流式纯文本增量期间零重渲染（BUG 0087）。
  const committedTurns = useSessionStore((state) => state.committedTurns);
  const activeTurnToolSig = useSessionStore((state) => {
    const items = state.activeTurn?.items;
    if (!items || items.length === 0) return '';
    let sig = '';
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind !== 'tool_call') continue;
      const commitHash = item.gitEvent?.kind === 'git_commit' ? item.gitEvent.commit.hash : '';
      sig += `${item.id}:${item.status}:${commitHash}|`;
    }
    return sig;
  });
  const timeline = React.useMemo<readonly TimelineItem[]>(() => {
    const out: TimelineItem[] = [];
    for (const turn of committedTurns) {
      for (const item of turn.items) {
        if (item.kind === 'tool_call') out.push(item);
      }
    }
    if (activeTurnToolSig) {
      const activeItems = useSessionStore.getState().activeTurn?.items ?? [];
      for (const item of activeItems) {
        if (item.kind === 'tool_call') out.push(item);
      }
    }
    return out;
  }, [committedTurns, activeTurnToolSig]);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const sessionProjectId = session?.projectId?.trim() || '';
  const discoveredWorktrees = useProjectStore((state) =>
    sessionProjectId ? state.discoveredWorktreesByProjectId[sessionProjectId] : undefined,
  );
  const dismissedWorktreePaths = useProjectStore((state) =>
    sessionProjectId ? state.dismissedWorktreePathsByProjectId[sessionProjectId] : undefined,
  );
  const canTempCloneWorktree = useHasTempCloneWorktreeCapability();
  const { mounts, activeMount, setActiveMountId } = useEffectiveMounts();
  const hasRepoLinkMount = React.useMemo(
    () => mounts.some((m) => m.mountKind !== 'temp_clone'),
    [mounts],
  );
  const visibleDiscoveredWorktrees = React.useMemo<readonly DiscoveredWorktreeItem__Output[]>(() => {
    if (!sessionProjectId || !discoveredWorktrees || discoveredWorktrees.length === 0) return [];
    const dismissedSet = new Set(
      (dismissedWorktreePaths ?? []).map((p) => normalizeDiscoveredWorktreePathKey(p)),
    );
    const mountedPaths = new Set(
      mounts
        .map((m) => normalizeDiscoveredWorktreePathKey(m.activeTargetPath || m.originRootPath))
        .filter(Boolean),
    );
    return discoveredWorktrees.filter((item) => {
      if (item.alreadyMounted) return false;
      const norm = normalizeDiscoveredWorktreePathKey(item.worktreePath);
      if (!norm) return false;
      if (dismissedSet.has(norm) || mountedPaths.has(norm)) return false;
      return true;
    });
  }, [discoveredWorktrees, dismissedWorktreePaths, mounts, sessionProjectId]);
  const [attachingWorktreePath, setAttachingWorktreePath] = React.useState<string | null>(null);
  const [refreshingDiscovery, setRefreshingDiscovery] = React.useState(false);
  // 有会话走会话聚焦挂载/旧单仓；欢迎态走已选草稿项目（design/0102）。
  const home = session
    ? resolveSessionFocusWorkspaceRoot(session, projectsById, activeMountIdBySession)
    : sanitizeWorkspaceRpcRoot(activeMount?.activeTargetPath || activeMount?.originRootPath);
  const root = home ? sanitizeWorkspaceRpcRoot(gitTarget) || home : '';
  const gitStatusByRoot = useWorkspaceStore((state) => state.gitStatusByRoot);
  const historyByRoot = useWorkspaceStore((state) => state.historyByRoot);
  const selectedGitCommit = useWorkspaceStore((state) => state.selectedGitCommit);
  const gitStatus = useWorkspaceStore((state) => state.gitStatusByRoot[root] ??
    (state.gitStatusRoot === root || !state.gitStatusRoot ? state.gitStatus : null));
  const loading = useWorkspaceStore((state) => state.loadingGit && state.gitStatusRoot === root);
  const gitError = useWorkspaceStore((state) => state.gitStatusRoot === root ? state.lastError : null);
  const mountRepos = React.useMemo(() => {
    const out: Array<{
      mountId: string;
      root: string;
      displayTarget: string;
      label: string;
      isMissing: boolean;
    }> = [];
    const seen = new Set<string>();
    for (const mount of mounts) {
      const mRoot = sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath || '');
      if (!mRoot || seen.has(mRoot)) continue;
      seen.add(mRoot);
      out.push({
        mountId: mount.mountId,
        root: mRoot,
        displayTarget: formatMountDisplayTarget(mount) || mRoot,
        label: mount.mountAlias || getFileBasename(mRoot) || mount.mountId,
        isMissing: mount.status === 'missing',
      });
    }
    return out;
  }, [mounts]);
  const mountDisplayTargetById = React.useMemo(
    () => new Map(mountRepos.map((item) => [item.mountId, item.displayTarget])),
    [mountRepos],
  );
  const isMultiMount = mountRepos.length >= 2 && !gitTarget;
  const mountsForHistory = React.useMemo(() => {
    const allowedIds = new Set(mountRepos.map((m) => m.mountId));
    return mounts.filter((m) => allowedIds.has(m.mountId));
  }, [mountRepos, mounts]);
  const [manualHistoryMountId, setManualHistoryMountId] = React.useState<string | null>(null);
  const [infoCardOpen, setInfoCardOpen] = React.useState(false);
  const [checkpointDiffTarget, setCheckpointDiffTarget] = React.useState<CheckpointDiffTarget | null>(
    null,
  );
  const [scrollToCommitRequest, setScrollToCommitRequest] = React.useState<{
    readonly hash: string;
    readonly nonce: number;
  } | null>(null);
  React.useEffect(() => {
    setManualHistoryMountId(null);
    setInfoCardOpen(false);
    setCheckpointDiffTarget(null);
    setScrollToCommitRequest(null);
    if (pane.sheetOpen && pane.selectedItemPath === CHECKPOINT_SHEET_SENTINEL) {
      ui().collapsePaneSheet(paneIdx);
    }
  }, [activeSessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  const showHistoryMountSwitcher = mountRepos.length >= 2 && !gitTarget;
  const focusedHistoryMountId = React.useMemo(() => {
    if (!showHistoryMountSwitcher) return activeMount?.mountId ?? null;
    return resolveDefaultHistoryMountId(
      mountsForHistory,
      manualHistoryMountId ?? activeMount?.mountId ?? null,
      gitStatusByRoot,
      historyByRoot,
    );
  }, [
    activeMount?.mountId,
    gitStatusByRoot,
    historyByRoot,
    manualHistoryMountId,
    mountsForHistory,
    showHistoryMountSwitcher,
  ]);
  const activeHistoryRoot = React.useMemo(() => {
    if (!showHistoryMountSwitcher) {
      return sanitizeWorkspaceRpcRoot(root);
    }
    const matched = mountsForHistory.find((m) => m.mountId === focusedHistoryMountId);
    return matched
      ? sanitizeWorkspaceRpcRoot(matched.activeTargetPath || matched.originRootPath || '')
      : '';
  }, [focusedHistoryMountId, mountsForHistory, root, showHistoryMountSwitcher]);
  const mountRootsKey = mountRepos.map((m) => m.root).join('\n');
  const [collapsedMountIds, setCollapsedMountIds] = React.useState<Set<string>>(() => new Set());
  const [collapsedDirKeys, setCollapsedDirKeys] = React.useState<Set<string>>(() => new Set());
  const toggleDirCollapsed = React.useCallback((dirKey: string) => {
    setCollapsedDirKeys((prev) => {
      const next = new Set(prev);
      if (next.has(dirKey)) next.delete(dirKey);
      else next.add(dirKey);
      return next;
    });
  }, []);
  const ws = useWorkspaceStore.getState;
  const ui = useUiStore.getState;
  const listScrollRef = React.useRef<HTMLDivElement | null>(null);
  const gitViewModeBlurRef = useTransientLocalBlur<HTMLDivElement>(gitChangesViewMode, {
    enabled: subView === 'changes',
    radiusPx: 2.4,
    durationMs: 180,
    fromOpacity: 0.36,
  });
  const rows = React.useRef(new Map<string, HTMLDivElement>());
  const lastSheetTarget = React.useRef<string | null>(null);
  const [active, setActive] = React.useState<string | null>(null);
  const [moveTo, setMoveTo] = React.useState<{ id: string; sequence: number; comment?: PendingReviewComment } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const busyRef = React.useRef(false);
  const [reviewOpen, setReviewOpen] = React.useState(false);
  const [externalGitJumpSeq, setExternalGitJumpSeq] = React.useState(0);
  const activeLabelDrag = useActiveLabelDrag();
  const gitHoverPlate = useHoverPlate({
    rowSelector: '[data-slot="git-file-row"], [data-slot="git-dir-row"], [data-slot="git-repo-header-row"]',
  });
  React.useEffect(() => {
    gitHoverPlate.hide();
  }, [collapsedDirKeys, collapsedMountIds, gitChangesViewMode, gitHoverPlate.hide, isMultiMount, root, subView]);
  // 渲染期同步校验归属会话，杜绝切会话瞬间子组件 useEffect 先于父组件发出跨会话脏请求。
  const effectiveCheckpointDiffTarget =
    checkpointDiffTarget && activeSessionId && checkpointDiffTarget.sessionId === activeSessionId
      ? checkpointDiffTarget
      : null;
  const isOverlaySheet = pane.sheetOpen && !inlineDetail;
  const sheetOpen = (isOverlaySheet || inlineDetail) && subView === 'changes';
  const historySplitOpen =
    Boolean(root) && subView === 'history' && !isMobileViewport && (isOverlaySheet || inlineDetail);
  const checkpointSheetOpen =
    Boolean(hasSession && subView === 'checkpoints' && effectiveCheckpointDiffTarget) &&
    !isMobileViewport &&
    (isOverlaySheet || inlineDetail);
  const anySheetOpen = sheetOpen || historySplitOpen || checkpointSheetOpen;
  const diffActivity = computeDiffViewActivity({
    isWindowVisible,
    rightOpen,
    subView,
    sheetOpen,
    hasActiveRepo: Boolean(root && (gitStatus?.isGitRepo !== false || isMultiMount)),
  });

  // BUG 0127：严格将 Diff 回调同步与渐进异步加载绑定到「激活态用户实际查看」，失活即止且切回自动对账脏台账。
  React.useEffect(() => {
    const activeRoots = diffActivity.listActive
      ? isMultiMount
        ? mountRepos.map((m) => m.root)
        : root
          ? [root]
          : []
      : [];
    ws().setDiffViewActivity(diffActivity.listActive, activeRoots, diffActivity.sheetActive);
    return () => {
      ws().setDiffViewActivity(false, [], false);
    };
  }, [diffActivity.listActive, diffActivity.sheetActive, isMultiMount, mountRootsKey, root, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  const deferredTimeline = React.useDeferredValue(timeline);
  // BUG 0114：未推送提交 100% 消费 Daemon 权威 GetGitStatusResponse.unpushedCommits，不再扫聊天时间线伪造提交列表。
  const unpushedCommits = React.useMemo<
    readonly {
      readonly hash: string;
      readonly summary: string;
      readonly filesChanged?: number;
      readonly insertions?: number;
      readonly deletions?: number;
    }[]
  >(() => {
    const aheadCount = gitStatus?.ahead ?? 0;
    if (!gitStatus?.isGitRepo || aheadCount <= 0) return [];
    const serverCommits = gitStatus.unpushedCommits ?? [];
    return serverCommits.slice(0, aheadCount).map((item) => ({
      hash: (item.shortHash || item.hash || '').slice(0, 7),
      summary: item.summary || '',
    }));
  }, [gitStatus?.ahead, gitStatus?.isGitRepo, gitStatus?.unpushedCommits]);
  const sessionReviewQueue = React.useMemo(
    () => filterPendingReviewsForSession(reviewQueue, activeSessionId),
    [reviewQueue, activeSessionId],
  );
  const rootComments = React.useMemo(
    () => sessionReviewQueue.filter((item) => !item.workspaceRoot || item.workspaceRoot === root),
    [sessionReviewQueue, root],
  );
  // Diff 行内批注仅挂载当前仓库的行级批注，避免将 Markdown 段落批注（startLine 可能为 0）误绘为行内锚点。
  const diffLineComments = React.useMemo(
    () =>
      rootComments.filter(
        (item) =>
          (item as PendingReviewComment & { readonly anchorKind?: 'line' | 'paragraph' }).anchorKind !==
            'paragraph' && item.startLine > 0,
      ),
    [rootComments],
  );
  // 底部悬浮审阅坞汇总当前会话在当前工作区（或多挂载项目全部仓库）的全部待发批注（含 Git 行级与 Markdown 段落）。
  const dockComments = React.useMemo(() => {
    if (!isMultiMount) return rootComments;
    const projectRoots = new Set(mountRepos.map((m) => m.root));
    if (root) projectRoots.add(root);
    return sessionReviewQueue.filter((item) => !item.workspaceRoot || projectRoots.has(item.workspaceRoot));
  }, [isMultiMount, mountRepos, sessionReviewQueue, root, rootComments]);
  const allFiles = React.useMemo(() => {
    if (!gitStatus?.isGitRepo) return [];
    const edits = root === home ? buildSessionEditMap(deferredTimeline) : new Map();
    // Git 状态决定实际条目，时间线仅提供计数与旧 Daemon 补丁。
    const changes = splitGitChanges(gitStatus.changes);
    return mergeGitChangeFiles(changes, edits).slice(0, changes.length);
  }, [gitStatus, deferredTimeline, root, home]);

  const visible = React.useMemo(() => orderedGitFiles(allFiles), [allFiles]);
  // 使用并发低优值承载大变更列表与 Diff Sheet 视图，保证切会话/收起面板零阻塞。
  const deferredVisible = useSafeDeferredValue(visible);
  const currentPath = pane.selectedItemPath && workspaceRelativePath(root, pane.selectedItemPath);
  // BUG 0114：严禁为不在 gitStatus.changes 内的路径伪造 status='M' 幻觉条目，变更清单 100% 以 Daemon 权威为准。
  // 树模式下同步按「合并冲突平铺 → 变更压缩目录树深度优先序」传递给 GitDiffSheet，保证左侧连续 Diff 与右侧树顺序严格一致。
  const files = React.useMemo(() => {
    if (gitChangesViewMode !== 'tree') return deferredVisible;
    const conflicts: EnrichedGitFile[] = [];
    const changes: EnrichedGitFile[] = [];
    for (const file of deferredVisible) {
      if (gitGroup(file) === 'conflicts') conflicts.push(file);
      else changes.push(file);
    }
    return [...conflicts, ...collectGitChangeTreeFiles(buildGitChangeTree(changes))];
  }, [deferredVisible, gitChangesViewMode]);
  const singleDuplicateHints = React.useMemo(
    () => (gitChangesViewMode === 'list' ? buildDuplicateBasenameHints(deferredVisible) : new Map<string, string>()),
    [deferredVisible, gitChangesViewMode],
  );
  const activeId = files.some((file) => gitFileId(file) === active) ? active : files[0] ? gitFileId(files[0]) : null;
  // 按文件预分组行级批注（O(1) 查表），避免数百行变更时每行执行 O(M) filter。
  const diffCommentsByFileId = React.useMemo(() => {
    const map = new Map<string, PendingReviewComment[]>();
    if (diffLineComments.length === 0) return map;
    for (const item of diffLineComments) {
      if (item.staged === undefined || item.staged === true) {
        const k = `staged::${item.filePath}`;
        const bucket = map.get(k);
        if (bucket) bucket.push(item);
        else map.set(k, [item]);
      }
      if (item.staged === undefined || item.staged === false) {
        const k = `unstaged::${item.filePath}`;
        const bucket = map.get(k);
        if (bucket) bucket.push(item);
        else map.set(k, [item]);
      }
    }
    return map;
  }, [diffLineComments]);
  // 单仓大变更列表渐进分帧挂载（首帧 40 行铺满视口，后续每帧追加 60 行），彻底杜绝数百行同步挂载卡顿。
  const singleRepoRenderedLimit = useProgressiveCount(deferredVisible.length, {
    initialBatch: 40,
    stepBatch: 60,
    resetKey: root,
    disabled: isMultiMount,
  });

  // 仅在存在缺少服务端 numstat 统计的旧 Daemon 条目时才启用列表视口预拉；新版 Daemon 直接跳过 500 行 IntersectionObserver 拆建（BUG 0190）。
  const needsLegacyDiffPrefetch = React.useMemo(
    () => visible.some((file) => file.added === undefined && file.removed === undefined && !file.isBinary),
    [visible],
  );

  React.useEffect(() => {
    if (!root) return;
    if (isMultiMount) {
      for (const m of mountRepos) {
        ws().ensureWorkspaceWatch(m.root);
      }
    } else {
      ws().ensureWorkspaceWatch(root);
    }
    if (!rightOpen) return;
    setConfirmDiscard((prev) => (prev !== null ? null : prev));
    setActive((prev) => (prev !== null ? null : prev));
    const hasCachedStatus = isMultiMount
      ? mountRepos.every((m) => Boolean(ws().gitStatusByRoot[m.root]))
      : Boolean(ws().gitStatusByRoot[root]);
    const triggerGitLoad = () => {
      if (isMultiMount) {
        for (const m of mountRepos) {
          void ws().loadWorkspaceGit(m.root, {
            silent: Boolean(ws().gitStatusByRoot[m.root]),
            background: m.root !== root,
          });
        }
      } else {
        void ws().loadWorkspaceGit(root, { silent: Boolean(ws().gitStatusByRoot[root]) });
      }
    };
    if (isBrowserAsyncRenderRuntime()) {
      return scheduleAfterPaintTransition(triggerGitLoad, hasCachedStatus ? 2 : 1);
    }
    triggerGitLoad();
    return undefined;
  }, [root, rightOpen, isMultiMount, mountRootsKey, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  // BUG 0020 / BUG 0190：仅对旧版 Daemon（无服务端 numstat 统计）按视口可见行 2 路并发降级补拉。
  React.useEffect(() => {
    if (!needsLegacyDiffPrefetch) {
      return;
    }
    const canPrefetch = shouldPrefetchGitListDiffs({
      isWindowVisible,
      rightOpen,
      root,
      subView,
      sheetOpen,
      isGitRepo: Boolean(gitStatus?.isGitRepo),
      fileCount: visible.length,
    });
    if (!canPrefetch || typeof IntersectionObserver === 'undefined' || !listScrollRef.current) {
      return;
    }

    const fileByNode = new Map<Element, EnrichedGitFile>();
    const queued = new Map<string, { path: string; staged: boolean }>();

    const observer = new IntersectionObserver(
      (entries) => {
        const store = ws();
        for (const entry of entries) {
          const file = fileByNode.get(entry.target);
          if (!file) continue;
          const id = gitFileId(file);
          if (entry.isIntersecting) {
            if (file.added !== undefined || file.removed !== undefined || file.isBinary) continue;
            const key = fileDiffKey(root, file.path, file.staged);
            if (store.fileDiffCache[key]?.source === 'daemon_rpc') continue;
            queued.set(id, { path: file.path, staged: file.staged });
            void store
              .loadFileDiff(root, file.path, file.staged, { priority: 'normal' })
              .catch(() => {})
              .finally(() => {
                queued.delete(id);
              });
          } else if (queued.has(id)) {
            queued.delete(id);
            store.cancelQueuedFileDiff(root, file.path, file.staged);
          }
        }
      },
      { root: listScrollRef.current, rootMargin: '0px' },
    );

    for (const file of visible) {
      if (file.added !== undefined || file.removed !== undefined || file.isBinary) continue;
      const node = rows.current.get(`${root}::${gitFileId(file)}`);
      if (node) {
        fileByNode.set(node, file);
        observer.observe(node);
      }
    }

    return () => {
      observer.disconnect();
      const store = ws();
      const selectedPath = store.selectedFilePath;
      const selectedStaged = store.selectedDiffStaged;
      for (const item of queued.values()) {
        if (selectedPath === item.path && selectedStaged === item.staged) continue;
        store.cancelQueuedFileDiff(root, item.path, item.staged);
      }
      queued.clear();
    };
  }, [gitStatus?.isGitRepo, isWindowVisible, needsLegacyDiffPrefetch, rightOpen, root, sheetOpen, subView, visible, ws]);

  // 若从其他支持展开详情的标签页保持展开态切回 Git，而上次停留在「对话记录」且无当前差异审阅目标，
  // 自动切回「变更」子视图以无缝承接详情区域（点击对话记录文件打开宽屏 Diff Sheet 时则保持留在对话记录）。
  React.useEffect(() => {
    if (
      pane.sheetOpen &&
      pane.selectedItemPath !== CHECKPOINT_SHEET_SENTINEL &&
      subView !== 'changes' &&
      subView !== 'history' &&
      !(subView === 'checkpoints' && effectiveCheckpointDiffTarget)
    ) {
      ws().setGitSubView('changes');
    }
  }, [effectiveCheckpointDiffTarget, pane.selectedItemPath, pane.sheetOpen, subView, ws]);

  // 切离对话记录子视图、手动收起覆盖式 Sheet（true -> false）或从内嵌双栏缩窄退出后，清空当前对话记录差异目标。
  const prevPaneSheetOpenRef = React.useRef(pane.sheetOpen);
  const prevInlineDetailRef = React.useRef(Boolean(inlineDetail));
  React.useEffect(() => {
    const wasSheetOpen = prevPaneSheetOpenRef.current;
    const wasInlineDetail = prevInlineDetailRef.current;
    prevPaneSheetOpenRef.current = pane.sheetOpen;
    prevInlineDetailRef.current = Boolean(inlineDetail);
    if (
      subView !== 'checkpoints' ||
      (wasSheetOpen && !pane.sheetOpen && !inlineDetail) ||
      (wasInlineDetail && !inlineDetail && !pane.sheetOpen)
    ) {
      setCheckpointDiffTarget((prev) => (prev !== null ? null : prev));
    }
  }, [inlineDetail, pane.sheetOpen, subView]);

  // 仅同步「已展开」Sheet 下的哨兵路径：默认未打开 Sheet 时切至「历史」严禁自动弹出宽屏视图；
  // 仅当 Sheet 本身已打开（例如从「变更」或「文件」保持展开态切入）时才切换至 `commit:history` 以隐藏重复标题条。
  React.useEffect(() => {
    if (subView !== 'history') {
      setInfoCardOpen(false);
      return;
    }
    if (!pane.sheetOpen || !root || isMobileViewport || inlineDetail) return;
    if (pane.selectedItemPath !== HISTORY_SPLIT_SENTINEL) {
      ui().selectItemForSheet(paneIdx, HISTORY_SPLIT_SENTINEL);
    }
  }, [inlineDetail, isMobileViewport, pane.selectedItemPath, pane.sheetOpen, paneIdx, root, subView, ui]);

  React.useEffect(
    () =>
      subscribePendingGitCommentJump(() => {
        setExternalGitJumpSeq((seq) => seq + 1);
      }),
    [],
  );

  React.useEffect(() => {
    if (!sheetOpen || !currentPath) {
      lastSheetTarget.current = null;
      return;
    }
    const match = files.find((file) => file.path === currentPath && file.staged === ws().selectedDiffStaged) ??
      files.find((file) => file.path === currentPath);
    if (!match) return;
    const id = gitFileId(match);
    const target = `${root}::${id}`;
    if (lastSheetTarget.current === target) return;
    lastSheetTarget.current = target;
    setActive(id);
    setMoveTo((prev) => prev?.id === id ? prev : { id, sequence: (prev?.sequence ?? 0) + 1 });
  }, [sheetOpen, currentPath, files, ws, root]);

  // 承接从文件预览面板跨面板跳回 Git Diff 的行级批注精确定位请求（T16）。
  React.useEffect(() => {
    const pending = peekPendingGitCommentJump();
    if (!pending) return;
    const matchesCurrentRoot = !pending.workspaceRoot || pending.workspaceRoot === root;
    const matchedMount = !matchesCurrentRoot
      ? mountRepos.find((m) => m.root === pending.workspaceRoot)
      : undefined;
    if (!matchesCurrentRoot && !matchedMount) return;
    if (!matchesCurrentRoot && matchedMount) {
      setActiveMountId(matchedMount.mountId);
      return;
    }
    const match =
      files.find((file) => file.path === pending.filePath && file.staged === pending.staged) ??
      files.find((file) => file.path === pending.filePath);
    if (!match) return;
    consumePendingGitCommentJump(pending.sequence);
    const id = gitFileId(match);
    lastSheetTarget.current = `${root}::${id}`;
    setActive(id);
    rows.current.get(`${root}::${id}`)?.scrollIntoView?.({ block: 'nearest' });
    setMoveTo((prev) => ({
      id,
      sequence: (prev?.sequence ?? 0) + 1,
      comment: pending.comment,
    }));
  }, [externalGitJumpSeq, files, mountRepos, root, setActiveMountId]);

  const activateRef = React.useRef<(id: string) => void>(() => {});
  const activate = React.useCallback((id: string) => {
    activateRef.current(id);
  }, []);

  const jumpInRoot = (targetRoot: string, mountId: string | undefined, file: EnrichedGitFile, comment?: PendingReviewComment) => {
    clearPendingGitCommentJump();
    if (mountId && mountId !== activeMount?.mountId) {
      setActiveMountId(mountId);
    }
    const id = gitFileId(file);
    ws().selectFile(file.path);
    useWorkspaceStore.setState({ selectedDiffStaged: file.staged });
    if (targetRoot) {
      void ws().loadFileDiff(targetRoot, file.path, file.staged, { priority: 'high' }).catch(() => {});
    }
    ui().selectItemForSheet(paneIdx, file.path);
    activate(id);
    setMoveTo((prev) => ({ id, sequence: (prev?.sequence ?? 0) + 1, comment }));
  };

  const jump = (file: EnrichedGitFile, comment?: PendingReviewComment) => {
    jumpInRoot(root, activeMount?.mountId, file, comment);
  };

  const jumpReview = (comment: PendingReviewComment) => {
    void jumpToPendingReviewComment(comment, {
      preferredPaneIdx: paneIdx,
      currentRoot: root,
      gitChanges: allFiles,
      onGitJump: ({ workspaceRoot, filePath, staged, status }) => {
        const targetRoot = workspaceRoot || root;
        const matchedMount = mountRepos.find((m) => m.root === targetRoot);
        const repoStatus = ws().gitStatusByRoot[targetRoot];
        const repoFiles: readonly EnrichedGitFile[] =
          targetRoot === root
            ? allFiles
            : repoStatus?.isGitRepo
              ? toEnrichedGitFiles(splitGitChanges(repoStatus.changes))
              : [];
        const match =
          repoFiles.find((file) => file.path === filePath && file.staged === staged) ??
          repoFiles.find((file) => file.path === filePath);
        const targetFile: EnrichedGitFile = match ?? { path: filePath, staged: false, status };
        if (subView !== 'changes') ws().setGitSubView('changes');
        jumpInRoot(targetRoot, matchedMount?.mountId ?? activeMount?.mountId, targetFile, comment);
      },
    });
  };

  const changeTab = (tab: GitSubView) => {
    if (tab === subView) return;
    setInfoCardOpen(false);
    if (tab !== 'checkpoints') {
      setCheckpointDiffTarget(null);
    }
    if (tab === 'history') {
      ws().setGitSubView('history');
      // 严格尊重当前 Sheet 开合状态：已打开则无缝切至历史双栏哨兵，未打开则保持紧凑单列不突然弹出。
      if (pane.sheetOpen && root && !isMobileViewport && !inlineDetail) {
        ui().selectItemForSheet(paneIdx, HISTORY_SPLIT_SENTINEL);
      }
      return;
    }
    ui().collapsePaneSheet(paneIdx);
    ws().selectGitCommit(null);
    ws().setGitSubView(tab);
  };

  const handleCloseCheckpointDiff = React.useCallback(() => {
    setCheckpointDiffTarget(null);
    if (pane.sheetOpen && pane.selectedItemPath === CHECKPOINT_SHEET_SENTINEL) {
      ui().collapsePaneSheet(paneIdx);
    }
  }, [pane.selectedItemPath, pane.sheetOpen, paneIdx, ui]);

  const handleOpenCheckpointDiff = React.useCallback(
    (target: CheckpointDiffTarget) => {
      // 宽屏内嵌双栏态下再次点击同一文件支持收起关闭，避免无法关闭左侧差异面板。
      if (
        inlineDetail &&
        effectiveCheckpointDiffTarget &&
        effectiveCheckpointDiffTarget.turnId === target.turnId &&
        effectiveCheckpointDiffTarget.mountKey === target.mountKey &&
        effectiveCheckpointDiffTarget.path === target.path
      ) {
        setCheckpointDiffTarget(null);
        return;
      }
      setCheckpointDiffTarget(target);
      if (!inlineDetail) {
        ui().selectItemForSheet(paneIdx, CHECKPOINT_SHEET_SENTINEL);
      }
    },
    [effectiveCheckpointDiffTarget, inlineDetail, paneIdx, ui],
  );

  const handleSelectHistoryMount = (mountId: string) => {
    setManualHistoryMountId(mountId);
    setInfoCardOpen(false);
    setScrollToCommitRequest(null);
    ws().selectGitCommit(null);
    setActiveMountId(mountId);
  };

  const handleSelectCommit = (
    commitRoot: string,
    commit: Pick<GitCommitSummary__Output, 'hash'> & { readonly shortHash?: string },
  ) => {
    const safeRoot = sanitizeWorkspaceRpcRoot(commitRoot) || commitRoot;
    ws().selectGitCommit({ root: safeRoot, hash: commit.hash });
    if (isMobileViewport) {
      setInfoCardOpen(true);
    } else if (!historySplitOpen && !inlineDetail) {
      // 折叠态点击提交行：直接弹出宽屏双栏 Sheet 并定位至该提交。
      ui().selectItemForSheet(paneIdx, HISTORY_SPLIT_SENTINEL);
      setScrollToCommitRequest((prev) => ({ hash: commit.hash, nonce: (prev?.nonce ?? 0) + 1 }));
    }
    void ws().loadGitCommitDetail(safeRoot, commit.hash, 0).catch(() => {});
  };

  const handleSelectParentCommit = (parentHash: string) => {
    if (!activeHistoryRoot || !parentHash) return;
    const loadedCommits = ws().historyByRoot[activeHistoryRoot]?.commits ?? [];
    const matched = loadedCommits.find((item) => item.hash === parentHash);
    if (matched) {
      handleSelectCommit(activeHistoryRoot, matched);
      setScrollToCommitRequest((prev) => ({ hash: parentHash, nonce: (prev?.nonce ?? 0) + 1 }));
      return;
    }
    handleSelectCommit(activeHistoryRoot, { hash: parentHash, shortHash: parentHash.slice(0, 7) });
  };

  const handleExpandHistorySplit = () => {
    if (!root || isMobileViewport) return;
    ui().selectItemForSheet(paneIdx, HISTORY_SPLIT_SENTINEL);
  };

  const handleInspectHistoryLocalChanges = (targetRoot: string) => {
    const matched = mountRepos.find((m) => m.root === targetRoot);
    if (matched) {
      if (matched.mountId !== activeMount?.mountId) {
        setActiveMountId(matched.mountId);
      }
      // 多挂载下若该仓库此前在「变更」视图处于折叠态，自动展开以便立即看到本地改动。
      setCollapsedMountIds((prev) => {
        if (!prev.has(matched.mountId)) return prev;
        const next = new Set(prev);
        next.delete(matched.mountId);
        return next;
      });
    }
    changeTab('changes');
  };

  const clickFile = (event: React.MouseEvent, file: EnrichedGitFile) => {
    if (shouldSuppressLabelDragClick()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    jump(file);
  };

  const run = async (operation: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await operation(); }
    catch (err) { ui().pushToast(String(err), 'error'); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const markConflictResolved = (file: EnrichedGitFile) => {
    if (!root) return;
    void run(async () => {
      await ws().stageFiles(root, [file.path], false);
    });
  };

  const discardInRoot = (targetRoot: string, file: EnrichedGitFile) => {
    const id = `${targetRoot}::${gitFileId(file)}`;
    if (confirmDiscard !== id) { setConfirmDiscard(id); return; }
    setConfirmDiscard(null);
    void run(async () => {
      await ws().discardFiles(targetRoot, [file.path]);
      ui().pushToast(t('git.pane.discardedToast', { name: getFileBasename(file.path) }));
    });
  };

  const discard = (file: EnrichedGitFile) => {
    discardInRoot(root, file);
  };

  // BUG 0136：多仓按各自仓库根路径统一转换归一后的 Git 变更记录（零跨仓工具补数），
  // 使行、分组、仓库头与顶栏汇总 100% 复用同一份 EnrichedGitFile[]，不受 Diff 缓存冷热与 LRU 淘汰影响。
  const multiMountRepoEntries = React.useMemo(() => {
    if (!isMultiMount) return [];
    return mountRepos.map((mount) => {
      const mStatus = gitStatusByRoot[mount.root];
      const mAllFiles = mStatus?.isGitRepo
        ? toEnrichedGitFiles(splitGitChanges(mStatus.changes))
        : [];
      const mVisible = orderedGitFiles(mAllFiles);
      return {
        mount,
        status: mStatus,
        allFiles: mAllFiles,
        visible: mVisible,
      };
    });
  }, [isMultiMount, mountRepos, gitStatusByRoot]);
  const deferredMultiMountRepoEntries = useSafeDeferredValue(multiMountRepoEntries);
  const multiDuplicateHintsByRoot = React.useMemo(() => {
    const map = new Map<string, ReadonlyMap<string, string>>();
    if (!isMultiMount || gitChangesViewMode !== 'list') return map;
    for (const entry of deferredMultiMountRepoEntries) {
      map.set(entry.mount.root, buildDuplicateBasenameHints(entry.visible));
    }
    return map;
  }, [deferredMultiMountRepoEntries, gitChangesViewMode, isMultiMount]);
  const multiMountTotalFiles = React.useMemo(
    () => deferredMultiMountRepoEntries.reduce((sum, entry) => sum + entry.visible.length, 0),
    [deferredMultiMountRepoEntries],
  );
  // 多仓大批量变更同样走渐进分帧挂载预算，防止多仓数百个文件同时挂载卡死切换帧。
  const multiMountRenderedBudget = useProgressiveCount(multiMountTotalFiles, {
    initialBatch: 40,
    stepBatch: 60,
    resetKey: mountRootsKey,
    disabled: !isMultiMount,
  });

  const headerAggregateEntries = React.useMemo(() => {
    if (isMultiMount) {
      return deferredMultiMountRepoEntries.map(({ mount, visible: mVisible }) => ({
        root: mount.root,
        files: mVisible,
      }));
    }
    return root ? [{ root, files: deferredVisible }] : [];
  }, [deferredMultiMountRepoEntries, deferredVisible, isMultiMount, root]);

  // BUG 0190：大批量变更列表（> 40 项）在真实 DOM 运行时统一拍平并交由 @tanstack/react-virtual 虚拟化，
  // 将数百至上千个 GitChangeRow 压减为恒定视口级活 DOM，彻底消除展开/收起/调宽全量重排。
  const singleTreeScopeId = root || 'single';
  const flattenedSingleList = React.useMemo(
    () =>
      !isMultiMount
        ? flattenSingleRepoGitList({
            files: deferredVisible,
            rowHeight,
            viewMode: gitChangesViewMode,
            collapsedDirKeys,
            scopeId: singleTreeScopeId,
          })
        : null,
    [collapsedDirKeys, deferredVisible, gitChangesViewMode, isMultiMount, rowHeight, singleTreeScopeId],
  );
  const flattenedMultiList = React.useMemo(
    () =>
      isMultiMount
        ? flattenMultiMountGitList({
            entries: deferredMultiMountRepoEntries,
            collapsedMountIds,
            rowHeight,
            viewMode: gitChangesViewMode,
            collapsedDirKeys,
          })
        : null,
    [collapsedDirKeys, collapsedMountIds, deferredMultiMountRepoEntries, gitChangesViewMode, isMultiMount, rowHeight],
  );
  const activeFlatListCount = isMultiMount
    ? (flattenedMultiList?.items.length ?? 0)
    : (flattenedSingleList?.items.length ?? 0);
  const useVirtualGitList =
    subView === 'changes' &&
    isRealDomVirtualRuntime() &&
    activeFlatListCount > GIT_LIST_VIRTUALIZE_THRESHOLD;

  const gitListVirtualizer = useVirtualizer({
    count: useVirtualGitList ? activeFlatListCount : 0,
    getScrollElement: () => listScrollRef.current,
    getItemKey: React.useCallback(
      (index: number) =>
        isMultiMount
          ? (flattenedMultiList?.items[index]?.key ?? `multi:${index}`)
          : (flattenedSingleList?.items[index]?.key ?? `single:${index}`),
      [flattenedMultiList, flattenedSingleList, isMultiMount],
    ),
    estimateSize: React.useCallback(
      (index: number) =>
        isMultiMount
          ? (flattenedMultiList?.items[index]?.height ?? rowHeight)
          : (flattenedSingleList?.items[index]?.height ?? rowHeight),
      [flattenedMultiList, flattenedSingleList, isMultiMount, rowHeight],
    ),
    overscan: 8,
    initialRect: GIT_VIRTUAL_FALLBACK_RECT,
    observeElementRect: observeGitVirtualElementRect,
  });

  const [gitListViewportWidth, setGitListViewportWidth] = React.useState(0);
  const [gitHorizontalMetrics, setGitHorizontalMetrics] = React.useState<{
    readonly contentWidthPx: number | null;
    readonly overflowing: boolean;
    readonly defaultRailWidthPx: number;
  }>({ contentWidthPx: null, overflowing: false, defaultRailWidthPx: 64 });

  // 细粒度订阅当前可见文件在 fileDiffCache 中的最大统计文本宽度签名，确保异步回填 `+N -M` 后自动校准水平滚动上限。
  const gitDiffWidthSig = useWorkspaceStore((state) => {
    if (subView !== 'changes') return '';
    let maxStatChars = 0;
    let count = 0;
    const scanFile = (targetRoot: string, file: EnrichedGitFile) => {
      const diff = state.fileDiffCache[fileDiffKey(targetRoot, file.path, file.staged)];
      if (diff?.isBinary || (!diff && file.isBinary)) return;
      const added = diff?.additions ?? file.added ?? 0;
      const removed = diff?.deletions ?? file.removed ?? 0;
      if (added <= 0 && removed <= 0) return;
      count += 1;
      const len = (added > 0 ? String(added).length + 1 : 0) + (removed > 0 ? String(removed).length + 1 : 0) + (added > 0 && removed > 0 ? 1 : 0);
      if (len > maxStatChars) maxStatChars = len;
    };
    if (isMultiMount) {
      for (const repo of deferredMultiMountRepoEntries) {
        if (collapsedMountIds.has(repo.mount.mountId)) continue;
        for (const file of repo.visible) scanFile(repo.mount.root, file);
      }
    } else if (root) {
      for (const file of deferredVisible) scanFile(root, file);
    }
    return `${count}:${maxStatChars}`;
  });

  const gitVirtualItems = gitListVirtualizer.getVirtualItems();
  const gitVirtualRangeSig =
    useVirtualGitList && gitVirtualItems.length > 0
      ? `${gitVirtualItems[0]!.index}:${gitVirtualItems[gitVirtualItems.length - 1]!.index}:${gitVirtualItems.length}`
      : 'static';

  React.useEffect(() => {
    const el = listScrollRef.current;
    if (!el || subView !== 'changes') return;
    const syncWidth = () => {
      const next = Math.round(el.clientWidth);
      setGitListViewportWidth((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [subView, isMultiMount, root]);

  // 计算 Git 变更列表/文件树水平滚动所需画布总宽：最长目录或文件名（含层级缩进）+ 最宽右侧固定栏（+N -M、悬停按钮与 A/M/R 徽标）+ 尾距。
  React.useLayoutEffect(() => {
    if (subView !== 'changes' || gitListViewportWidth <= 0) {
      setGitHorizontalMetrics((prev) =>
        prev.contentWidthPx === null && !prev.overflowing
          ? prev
          : { contentWidthPx: null, overflowing: false, defaultRailWidthPx: 64 },
      );
      return;
    }

    const diffCache = ws().fileDiffCache;
    const fileEntries: Array<{ readonly root: string; readonly file: EnrichedGitFile; readonly indentPx: number }> = [];
    const dirEntries: Array<{
      readonly dirKey: string;
      readonly label: string;
      readonly indentPx: number;
      readonly isCollapsed: boolean;
      readonly fileCount: number;
    }> = [];

    if (isMultiMount && flattenedMultiList) {
      for (const item of flattenedMultiList.items) {
        if (item.kind === 'file-row') {
          fileEntries.push({
            root: item.mount.root,
            file: item.file,
            indentPx: 8 + item.depth * GIT_TREE_INDENT_STEP_PX,
          });
        } else if (item.kind === 'dir-row') {
          dirEntries.push({
            dirKey: item.dirKey,
            label: item.label,
            indentPx: 8 + item.depth * GIT_TREE_INDENT_STEP_PX,
            isCollapsed: item.isCollapsed,
            fileCount: item.fileCount,
          });
        }
      }
    } else if (!isMultiMount && root && flattenedSingleList) {
      for (const item of flattenedSingleList.items) {
        if (item.kind === 'file-row') {
          fileEntries.push({
            root,
            file: item.file,
            indentPx: item.depth * GIT_TREE_INDENT_STEP_PX,
          });
        } else if (item.kind === 'dir-row') {
          dirEntries.push({
            dirKey: item.dirKey,
            label: item.label,
            indentPx: item.depth * GIT_TREE_INDENT_STEP_PX,
            isCollapsed: item.isCollapsed,
            fileCount: item.fileCount,
          });
        }
      }
    }

    if (fileEntries.length === 0 && dirEntries.length === 0) {
      setGitHorizontalMetrics((prev) =>
        prev.contentWidthPx === null && !prev.overflowing
          ? prev
          : { contentWidthPx: null, overflowing: false, defaultRailWidthPx: 64 },
      );
      return;
    }

    let maxLeftWidthPx = 0;
    let maxPinnedRightWidthPx = 38;
    let maxBaseRightWidthPx = 38;
    for (const dirEntry of dirEntries) {
      const dirEl = rows.current.get(`dir::${dirEntry.dirKey}`);
      const leftInner = dirEl?.querySelector<HTMLElement>('[data-slot="git-dir-select-inner"]');
      const leftW = leftInner
        ? Math.ceil(leftInner.scrollWidth) + 16 + dirEntry.indentPx
        : dirEntry.indentPx + 44 + estimateMonospaceTextWidth(dirEntry.label, codeFontSizePx);
      if (leftW > maxLeftWidthPx) maxLeftWidthPx = leftW;
      if (dirEl && dirEntry.isCollapsed && typeof dirEl.style?.setProperty === 'function') {
        const rightRail = dirEl.querySelector<HTMLElement>('[data-slot="git-dir-right-rail"]');
        const dirRightW =
          rightRail && rightRail.offsetWidth > 0
            ? Math.ceil(rightRail.offsetWidth)
            : 22 + String(dirEntry.fileCount).length * 7;
        dirEl.style.setProperty('--verdor-row-rail-w', `${dirRightW}px`);
      }
    }

    for (const { root: targetRoot, file, indentPx } of fileEntries) {
      const fid = gitFileId(file);
      const rowKey = `${targetRoot}::${fid}`;
      const rowEl = rows.current.get(rowKey);
      const leftInner = rowEl?.querySelector<HTMLElement>('[data-slot="git-file-select-inner"]');
      const leftBtn = rowEl?.querySelector<HTMLElement>('[data-slot="git-file-select-btn"]');
      const rightRail = rowEl?.querySelector<HTMLElement>('[data-slot="git-file-right-rail"]');
      const actionsReveal = rowEl?.querySelector<HTMLElement>('[data-slot="git-row-actions-reveal"]');

      // 优先测量不被 flex-1 拉伸的内层真实内容宽（+ 16px 左右内边距），避免短文件名误触发水平溢出。
      const leftW = leftInner
        ? Math.ceil(leftInner.scrollWidth) + 16 + indentPx
        : leftBtn
          ? Math.ceil(leftBtn.scrollWidth) + indentPx
          : indentPx + 36 + estimateMonospaceTextWidth(getFileBasename(file.path), codeFontSizePx);
      if (leftW > maxLeftWidthPx) maxLeftWidthPx = leftW;

      const hoverActionReservePx =
        writable && !isGitConflict(file.status) ? 26 : 0;

      let baseRightW: number;
      let rightW: number;
      if (rightRail && rightRail.offsetWidth > 0) {
        const currentActionsW = actionsReveal ? Math.ceil(actionsReveal.offsetWidth) : 0;
        baseRightW = Math.max(24, Math.ceil(rightRail.offsetWidth) - currentActionsW);
        const missingActionsW = Math.max(0, hoverActionReservePx - currentActionsW);
        rightW = Math.ceil(rightRail.offsetWidth) + missingActionsW;
      } else {
        const diff = diffCache[fileDiffKey(targetRoot, file.path, file.staged)];
        const added = diff?.additions ?? file.added ?? 0;
        const removed = diff?.deletions ?? file.removed ?? 0;
        let diffText = '';
        if (!diff?.isBinary && !file.isBinary) {
          if (added > 0) diffText += `+${added}`;
          if (removed > 0) diffText += `${diffText ? ' ' : ''}-${removed}`;
        }
        const diffStatW = diffText ? estimateMonospaceTextWidth(diffText, 10) + 8 : 0;
        const commentW = (diffCommentsByFileId.get(fid)?.length ?? 0) > 0 ? 22 : 0;
        baseRightW = 38 + diffStatW + commentW;
        rightW = baseRightW + hoverActionReservePx;
      }
      if (rowEl && typeof rowEl.style?.setProperty === 'function') {
        rowEl.style.setProperty('--verdor-row-rail-w', `${baseRightW}px`);
        if (hoverActionReservePx > 0) {
          rowEl.style.setProperty('--verdor-row-hover-extra', `${hoverActionReservePx}px`);
        }
      }
      if (baseRightW > maxBaseRightWidthPx) maxBaseRightWidthPx = baseRightW;
      if (rightW > maxPinnedRightWidthPx) maxPinnedRightWidthPx = rightW;
    }

    const next = computeHorizontalScrollContentWidth({
      viewportWidthPx: gitListViewportWidth,
      maxLeftWidthPx,
      maxPinnedRightWidthPx,
    });
    setGitHorizontalMetrics((prev) =>
      prev.contentWidthPx === next.contentWidthPx &&
      prev.overflowing === next.overflowing &&
      prev.defaultRailWidthPx === maxBaseRightWidthPx
        ? prev
        : { ...next, defaultRailWidthPx: maxBaseRightWidthPx },
    );
  }, [
    codeFontSizePx,
    collapsedDirKeys,
    collapsedMountIds,
    deferredMultiMountRepoEntries,
    deferredVisible,
    diffCommentsByFileId,
    flattenedMultiList,
    flattenedSingleList,
    gitChangesViewMode,
    gitDiffWidthSig,
    gitListViewportWidth,
    gitVirtualRangeSig,
    isMultiMount,
    multiMountRenderedBudget,
    root,
    singleRepoRenderedLimit,
    subView,
    writable,
    ws,
  ]);

  useHorizontalRailFade({
    scrollRef: listScrollRef,
    enabled: subView === 'changes',
    defaultRailWidthPx: gitHorizontalMetrics.defaultRailWidthPx,
    overflowing: gitHorizontalMetrics.overflowing,
    contentSig: `${gitHorizontalMetrics.contentWidthPx ?? 0}:${gitListViewportWidth}:${gitDiffWidthSig}`,
  });

  const gitHorizontalContentStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      gitHorizontalMetrics.contentWidthPx !== null
        ? { width: `${gitHorizontalMetrics.contentWidthPx}px`, minWidth: '100%' }
        : { minWidth: '100%' },
    [gitHorizontalMetrics.contentWidthPx],
  );

  // 单仓/多仓变更结构或行高变化时同步重算虚拟项偏移。
  React.useEffect(() => {
    if (!useVirtualGitList) return;
    gitListVirtualizer.measure();
  }, [gitListVirtualizer, rowHeight, useVirtualGitList, isMultiMount, flattenedSingleList, flattenedMultiList]);

  const pendingScrollToActiveIdRef = React.useRef<string | null>(null);

  const scrollActiveFileRowIntoView = React.useCallback(
    (id: string) => {
      if (useVirtualGitList) {
        const idx = isMultiMount
          ? flattenedMultiList?.indexByRootAndFileId.get(`${root}::${id}`)
          : flattenedSingleList?.indexByFileId.get(id);
        if (idx !== undefined) {
          gitListVirtualizer.scrollToIndex(idx, { align: 'auto' });
          return true;
        }
      }
      const el = rows.current.get(`${root}::${id}`);
      if (el) {
        el.scrollIntoView?.({ block: 'nearest' });
        return true;
      }
      return false;
    },
    [flattenedMultiList, flattenedSingleList, gitListVirtualizer, isMultiMount, root, useVirtualGitList],
  );

  React.useEffect(() => {
    const pendingId = pendingScrollToActiveIdRef.current;
    if (!pendingId) return;
    if (scrollActiveFileRowIntoView(pendingId)) {
      pendingScrollToActiveIdRef.current = null;
    }
  }, [collapsedDirKeys, flattenedMultiList, flattenedSingleList, scrollActiveFileRowIntoView]);

  activateRef.current = (id: string) => {
    setActive(id);
    // 文件树模式下若目标文件位于折叠目录内，自动展开其祖先目录并在提交重渲染后补滚定位。
    let expandedAncestors = false;
    if (gitChangesViewMode === 'tree' && collapsedDirKeys.size > 0) {
      const scopeId = isMultiMount ? (activeMount?.mountId ?? '') : singleTreeScopeId;
      const targetFiles = isMultiMount
        ? (deferredMultiMountRepoEntries.find((entry) => entry.mount.root === root)?.visible ?? deferredVisible)
        : deferredVisible;
      const changeFiles = targetFiles.filter((file) => gitGroup(file) !== 'conflicts');
      const ancestorDirs = findGitTreeAncestorDirPaths(buildGitChangeTree(changeFiles), id);
      if (scopeId && ancestorDirs.length > 0) {
        const toExpand = ancestorDirs
          .map((dirPath) => makeGitTreeDirCollapseKey(scopeId, 'changes', dirPath))
          .filter((dirKey) => collapsedDirKeys.has(dirKey));
        if (toExpand.length > 0) {
          expandedAncestors = true;
          pendingScrollToActiveIdRef.current = id;
          setCollapsedDirKeys((prev) => {
            const next = new Set(prev);
            for (const dirKey of toExpand) next.delete(dirKey);
            return next;
          });
        }
      }
    }
    if (!expandedAncestors) {
      pendingScrollToActiveIdRef.current = null;
      scrollActiveFileRowIntoView(id);
    }
  };

  const review = dockComments.length > 0 && (
    <PendingReview
      comments={dockComments}
      onJump={jumpReview}
      open={reviewOpen}
      setOpen={setReviewOpen}
    />
  );

  const handleRefreshWorktreeDiscovery = React.useCallback(async () => {
    if (!sessionProjectId || refreshingDiscovery) return;
    setRefreshingDiscovery(true);
    try {
      await useProjectStore.getState().discoverProjectWorktrees({ projectId: sessionProjectId });
    } catch {
      // 旧版服务或瞬时故障静默保持现状，不打断 Git 面板主浏览流。
    } finally {
      setRefreshingDiscovery(false);
    }
  }, [refreshingDiscovery, sessionProjectId]);

  const handleAttachDiscoveredWorktree = React.useCallback(
    async (item: DiscoveredWorktreeItem__Output) => {
      if (!sessionProjectId || attachingWorktreePath) return;
      const targetKey = normalizeDiscoveredWorktreePathKey(item.worktreePath);
      setAttachingWorktreePath(targetKey);
      try {
        await useProjectStore.getState().attachMount({
          projectId: sessionProjectId,
          repoId: item.repoId,
          worktreePath: item.worktreePath,
          ...(item.branch.trim() ? { worktreeBranch: item.branch.trim() } : {}),
          ...(item.parentMountId.trim() ? { parentMountId: item.parentMountId.trim() } : {}),
        });
        ui().pushToast(
          t('git.worktreeDiscovery.attachedToast', {
            branch: item.branch || getFileBasename(item.worktreePath) || item.repoDisplayName,
          }),
          'success',
        );
      } catch {
        ui().pushToast(t('git.worktreeDiscovery.attachFailedToast'), 'error');
      } finally {
        setAttachingWorktreePath(null);
      }
    },
    [attachingWorktreePath, sessionProjectId, t, ui],
  );

  const handleDismissDiscoveredWorktree = React.useCallback(
    (item: DiscoveredWorktreeItem__Output) => {
      if (!sessionProjectId) return;
      useProjectStore.getState().dismissDiscoveredWorktree(sessionProjectId, item.worktreePath);
    },
    [sessionProjectId],
  );

  const branchLabel = !root
    ? t('git.pane.unmounted')
    : isMultiMount
      ? t('git.pane.reposCount', { count: mountRepos.length })
      : gitStatus?.branch ||
        (gitStatus?.isGitRepo === false
          ? t('git.pane.nonGitRepo')
          : loading
            ? t('git.pane.loadingBranch')
            : t('git.pane.branchNotLoaded'));
  const branchTitle = isMultiMount
    ? mountRepos.map((m) => m.displayTarget).join('\n')
    : activeMount
      ? formatMountDisplayTarget(activeMount) || root
      : root;

  const renderDirRow = (
    item: Extract<FlatSingleGitVirtualItem | FlatMultiGitVirtualItem, { readonly kind: 'dir-row' }>,
  ) => (
    <GitChangeDirRow
      ref={(node) => {
        const refKey = `dir::${item.dirKey}`;
        if (node) rows.current.set(refKey, node);
        else rows.current.delete(refKey);
      }}
      path={item.path}
      label={item.label}
      depth={item.depth}
      isCollapsed={item.isCollapsed}
      fileCount={item.fileCount}
      hasConflict={item.hasConflict}
      rowHeight={rowHeight}
      horizontallyOverflowing={gitHorizontalMetrics.overflowing}
      onMouseEnter={(event) => gitHoverPlate.moveTo(event.currentTarget)}
      onToggle={() => toggleDirCollapsed(item.dirKey)}
    />
  );

  const renderMultiFileRow = (
    m: { readonly mountId: string; readonly root: string; readonly label: string },
    file: EnrichedGitFile,
    fileId: string,
    conflict: boolean,
    depth: number,
  ) => {
    const isFocusedRepo = m.root === root;
    const discardKey = `${m.root}::${fileId}`;
    const dragSourceId = `git-row:${paneIdx}:${m.root}:${fileId}`;
    const isDraggingRow =
      activeLabelDrag?.phase === 'dragging' &&
      activeLabelDrag.source.id === dragSourceId;
    const parentDirHint =
      gitChangesViewMode === 'list'
        ? (multiDuplicateHintsByRoot.get(m.root)?.get(fileId) ?? null)
        : null;
    return (
      <GitChangeRow
        file={file}
        rowHeight={rowHeight}
        depth={depth}
        parentDirHint={parentDirHint}
        horizontallyOverflowing={gitHorizontalMetrics.overflowing}
        hasHoverActions={writable && !conflict}
        ref={(node) => {
          if (node) rows.current.set(discardKey, node);
          else rows.current.delete(discardKey);
        }}
        active={isFocusedRepo && sheetOpen && activeId === fileId}
        className={isDraggingRow ? 'opacity-45' : undefined}
        onMouseEnter={(event) => gitHoverPlate.moveTo(event.currentTarget)}
        onPointerDown={(event) => {
          const target = event.target as { closest?: (s: string) => unknown } | null;
          if (typeof target?.closest === 'function' && target.closest('button:not([data-slot="git-file-select-btn"])')) {
            return;
          }
          const descriptor = buildFileLabelDragDescriptor({
            sourceId: dragSourceId,
            filePath: file.path,
            workspaceRoot: m.root,
            mountAlias: m.label,
            isDiff: true,
          });
          startPendingLabelDrag(event, descriptor);
        }}
        onSelect={(event) => {
          if (shouldSuppressLabelDragClick()) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          jumpInRoot(m.root, m.mountId, file);
        }}
      >
        <GitRowDiffBadge
          root={m.root}
          file={file}
          onOpenDiff={() => jumpInRoot(m.root, m.mountId, file)}
        />
        {writable && !conflict && (
          <div
            data-slot="git-row-actions-reveal"
            className={cn(
              'grid shrink-0 transition-[grid-template-columns,opacity] duration-200 ease-[var(--ease-panel)]',
              confirmDiscard === discardKey
                ? 'grid-cols-[1fr] opacity-100 pointer-events-auto'
                : 'grid-cols-[0fr] opacity-0 pointer-events-none group-hover:grid-cols-[1fr] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:grid-cols-[1fr] group-focus-within:opacity-100 group-focus-within:pointer-events-auto',
            )}
          >
            <div
              className={cn(
                'flex min-w-0 items-center gap-0.5 overflow-hidden transition-transform duration-200 ease-[var(--ease-panel)]',
                confirmDiscard === discardKey
                  ? 'translate-x-0'
                  : 'translate-x-1.5 group-hover:translate-x-0 group-focus-within:translate-x-0',
              )}
            >
              <button
                type="button"
                disabled={busy}
                className={cn(action, confirmDiscard === discardKey && 'border border-destructive text-destructive')}
                title={confirmDiscard === discardKey ? t('git.pane.confirmDiscardTitle') : t('git.pane.discardTitle')}
                aria-label={confirmDiscard === discardKey ? t('git.pane.confirmDiscardAria') : t('git.pane.discardTitle')}
                onClick={() => discardInRoot(m.root, file)}
              >
                {confirmDiscard === discardKey ? t('common:actions.confirm') : <RotateCcw className="size-3" />}
              </button>
            </div>
          </div>
        )}
      </GitChangeRow>
    );
  };

  const renderSingleFileRow = (
    file: EnrichedGitFile,
    fileId: string,
    conflict: boolean,
    depth: number,
  ) => {
    const discardKey = `${root}::${fileId}`;
    const dragSourceId = `git-row:${paneIdx}:${root}:${fileId}`;
    const isDraggingRow =
      activeLabelDrag?.phase === 'dragging' &&
      activeLabelDrag.source.id === dragSourceId;
    const fileComments = diffCommentsByFileId.get(fileId) ?? [];
    const parentDirHint =
      gitChangesViewMode === 'list' ? (singleDuplicateHints.get(fileId) ?? null) : null;
    return (
      <GitChangeRow
        file={file}
        rowHeight={rowHeight}
        depth={depth}
        parentDirHint={parentDirHint}
        horizontallyOverflowing={gitHorizontalMetrics.overflowing}
        hasHoverActions={writable && !conflict}
        ref={(node) => { if (node) rows.current.set(discardKey, node); else rows.current.delete(discardKey); }}
        active={sheetOpen && activeId === fileId}
        className={isDraggingRow ? 'opacity-45' : undefined}
        onMouseEnter={(event) => gitHoverPlate.moveTo(event.currentTarget)}
        onSelect={(event) => clickFile(event, file)}
        onPointerDown={(event) => {
          const target = event.target as { closest?: (s: string) => unknown } | null;
          if (typeof target?.closest === 'function' && target.closest('button:not([data-slot="git-file-select-btn"])')) {
            return;
          }
          const descriptor = buildFileLabelDragDescriptor({
            sourceId: dragSourceId,
            filePath: file.path,
            workspaceRoot: root,
            isDiff: true,
          });
          startPendingLabelDrag(event, descriptor);
        }}
      >
        {fileComments.length > 0 && <button type="button" className="rounded bg-review/15 px-1 text-review"
          title={t('git.pane.jumpToFileComment')} onClick={() => jumpReview(fileComments[0])}>{fileComments.length}</button>}
        <GitRowDiffBadge root={root} file={file} onOpenDiff={() => jump(file)} />
        {writable && !conflict && (
          <div
            data-slot="git-row-actions-reveal"
            className={cn(
              'grid shrink-0 transition-[grid-template-columns,opacity] duration-200 ease-[var(--ease-panel)]',
              confirmDiscard === discardKey
                ? 'grid-cols-[1fr] opacity-100 pointer-events-auto'
                : 'grid-cols-[0fr] opacity-0 pointer-events-none group-hover:grid-cols-[1fr] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:grid-cols-[1fr] group-focus-within:opacity-100 group-focus-within:pointer-events-auto',
            )}
          >
            <div
              className={cn(
                'flex min-w-0 items-center gap-0.5 overflow-hidden transition-transform duration-200 ease-[var(--ease-panel)]',
                confirmDiscard === discardKey
                  ? 'translate-x-0'
                  : 'translate-x-1.5 group-hover:translate-x-0 group-focus-within:translate-x-0',
              )}
            >
              <button type="button" disabled={busy}
                className={cn(action, confirmDiscard === discardKey && 'border border-destructive text-destructive')}
                title={confirmDiscard === discardKey ? t('git.pane.confirmDiscardTitle') : t('git.pane.discardTitle')}
                aria-label={confirmDiscard === discardKey ? t('git.pane.confirmDiscardAria') : t('git.pane.discardTitle')} onClick={() => discard(file)}>
                {confirmDiscard === discardKey ? t('common:actions.confirm') : <RotateCcw className="size-3" />}
              </button>
            </div>
          </div>
        )}
      </GitChangeRow>
    );
  };

  return (
    <div
      data-slot="right-git-pane"
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      className={cn('flex min-h-0 flex-1 overflow-hidden', className)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && (confirmDiscard || infoCardOpen)) {
          event.stopPropagation();
          if (infoCardOpen) setInfoCardOpen(false);
          setConfirmDiscard(null);
        }
      }}>
      {historySplitOpen ? (
        <GitHistoryView
          mode="split"
          root={root}
          mounts={mountsForHistory}
          showMountSwitcher={showHistoryMountSwitcher}
          focusedMountId={focusedHistoryMountId}
          activeHistoryRoot={activeHistoryRoot}
          selectedCommit={selectedGitCommit}
          infoCardOpen={infoCardOpen}
          scrollToCommitRequest={scrollToCommitRequest}
          onSelectMount={handleSelectHistoryMount}
          onSelectCommit={handleSelectCommit}
          onSelectParentCommit={handleSelectParentCommit}
          onInspectLocalChanges={handleInspectHistoryLocalChanges}
          onCloseInfoCard={() => setInfoCardOpen(false)}
          splitHeader={{
            branchLabel,
            branchTitle,
            ahead: isMultiMount ? 0 : (gitStatus?.ahead ?? 0),
            behind: isMultiMount ? 0 : (gitStatus?.behind ?? 0),
            subView,
            tabs,
            onChangeSubView: changeTab,
            worktreeLabel: gitTarget ? t('git.pane.worktreeLabel', { name: getFileBasename(gitTarget) }) : null,
            onExitWorktree: gitTarget
              ? () => {
                  setInfoCardOpen(false);
                  ui().collapsePaneSheet(paneIdx);
                  ws().setGitTargetRoot(null);
                }
              : undefined,
            onCollapseSplit: isOverlaySheet ? () => ui().collapsePaneSheet(paneIdx) : undefined,
          }}
        />
      ) : (
        <>
      {sheetOpen && <GitDiffSheet key={root} root={root} files={files} active={activeId} moveTo={moveTo}
        activeViewing={diffActivity.sheetActive}
        comments={diffLineComments} onActive={activate} onNavigate={jump} onComment={jumpReview} writable={writable && !busy}
        onOpenInFiles={(file) => ui().openFileTabInPane(paneIdx, root, file.path)}
        onStage={markConflictResolved} pendingReview={review} />}
      {checkpointSheetOpen && effectiveCheckpointDiffTarget ? (
        <CheckpointDiffSheet
          target={effectiveCheckpointDiffTarget}
          onCollapse={inlineDetail ? handleCloseCheckpointDiff : undefined}
          onSelectFile={(mountKey, mountAlias, path) => {
            handleOpenCheckpointDiff({
              ...effectiveCheckpointDiffTarget,
              mountKey,
              mountAlias,
              path,
            });
          }}
        />
      ) : null}
      <div data-slot="right-git-list" className={cn('flex min-w-0 flex-col overflow-hidden',
        anySheetOpen ? 'w-[280px] shrink-0 border-l border-border' : 'flex-1')}>
        <div className="flex h-9 shrink-0 items-center gap-1.5 px-2 text-xs select-none">
          <GitBranch className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
          <span
            className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]"
            title={branchTitle}
          >
            {branchLabel}
          </span>
          {!isMultiMount && gitStatus && (gitStatus.ahead > 0 || gitStatus.behind > 0) && (
            <StatusMicroBadge tone={gitStatus.ahead > 0 ? 'primary' : 'amber'} className="font-mono tabular">
              {gitStatus.ahead > 0 ? `↑${gitStatus.ahead}` : ''}
              {gitStatus.ahead > 0 && gitStatus.behind > 0 ? ' ' : ''}
              {gitStatus.behind > 0 ? `↓${gitStatus.behind}` : ''}
            </StatusMicroBadge>
          )}
          {subView === 'changes' && headerAggregateEntries.length > 0 ? (
            <GitAggregateDiffBadge entries={headerAggregateEntries} />
          ) : null}
          {subView === 'changes' ? (
            <button
              type="button"
              data-slot="git-view-mode-toggle-btn"
              data-view-mode={gitChangesViewMode}
              className={action}
              aria-label={
                gitChangesViewMode === 'tree'
                  ? t('git.pane.switchToListView')
                  : t('git.pane.switchToTreeView')
              }
              title={
                gitChangesViewMode === 'tree'
                  ? t('git.pane.switchToListView')
                  : t('git.pane.switchToTreeView')
              }
              onClick={() => {
                setGitChangesViewMode(gitChangesViewMode === 'tree' ? 'list' : 'tree');
              }}
            >
              {gitChangesViewMode === 'tree' ? (
                <List className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <FolderTree className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          ) : null}
          {subView === 'changes' &&
          hasSession &&
          sessionProjectId &&
          hasRepoLinkMount &&
          (canTempCloneWorktree || visibleDiscoveredWorktrees.length > 0) ? (
            <button
              type="button"
              data-slot="git-discover-worktrees-btn"
              className={action}
              disabled={refreshingDiscovery}
              aria-label={
                refreshingDiscovery
                  ? t('git.worktreeDiscovery.refreshingDiscovery')
                  : t('git.worktreeDiscovery.refreshDiscovery')
              }
              title={
                refreshingDiscovery
                  ? t('git.worktreeDiscovery.refreshingDiscovery')
                  : t('git.worktreeDiscovery.refreshDiscovery')
              }
              onClick={() => void handleRefreshWorktreeDiscovery()}
            >
              <GitFork
                className={cn('size-3.5', refreshingDiscovery && 'animate-pulse')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          ) : null}
          {subView !== 'history' && (
            <button
              type="button"
              data-slot="git-refresh-status-btn"
              className={action}
              disabled={subView === 'changes' ? !root || loading : !hasSession}
              aria-label={t('git.pane.refreshStatus')}
              title={t('git.pane.refreshStatus')}
              onClick={() => {
                if (subView === 'checkpoints') {
                  ws().bumpCheckpointRevision();
                  return;
                }
                if (isMultiMount) {
                  for (const m of mountRepos) {
                    ws().invalidateDirectories(m.root, [], true);
                  }
                } else {
                  ws().invalidateDirectories(root, [], true);
                }
              }}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
            </button>
          )}
          {isOverlaySheet ? (
            <button
              type="button"
              data-slot="git-collapse-detail-btn"
              className={action}
              title={t('shell.collapseDetail')}
              aria-label={t('shell.collapseDetail')}
              onClick={() => ui().collapsePaneSheet(paneIdx)}
            >
              <ChevronsRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {!root ? (
          <UnmountedWorkspaceEmptyState moduleLabel={t('git.pane.emptyModuleLabel')} />
        ) : (
          <>
        {gitTarget && <div className="flex items-center gap-1 px-2 pb-1 text-xs text-muted-foreground select-none">
          <span className="flex-1 truncate" title={gitTarget}>
            {t('git.pane.worktreeLabel', { name: getFileBasename(gitTarget) })}
          </span>
          <button type="button" className={action} onClick={() => { ui().collapsePaneSheet(paneIdx); ws().setGitTargetRoot(null); }}>
            {t('git.pane.backToMainRepo')}
          </button>
        </div>}
        <nav aria-label={t('git.pane.subViewAria')} className="mx-2 my-1.5 shrink-0">
          <SegmentedControl
            role="group"
            layout="grid"
            ariaLabel={t('git.pane.subViewAria')}
            value={subView}
            onChange={changeTab}
            className={cn(
              tabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3',
              'gap-0.5 bg-muted/60 text-xs',
            )}
            itemClassName="h-6 min-h-0 px-1.5 py-0 text-[11.5px] font-medium"
            options={tabs.map(([id, label]) => ({
              value: id,
              label,
            }))}
          />
        </nav>
        {subView === 'changes' && gitError && <p role="alert" className="px-2 py-1 text-xs text-destructive"><ErrorMessage error={gitError} action={t('git.pane.loadStatusFailed')} /></p>}
        {subView === 'history' && (
          <GitHistoryView
            mode="compact"
            root={root}
            mounts={mountsForHistory}
            showMountSwitcher={showHistoryMountSwitcher}
            focusedMountId={focusedHistoryMountId}
            activeHistoryRoot={activeHistoryRoot}
            selectedCommit={selectedGitCommit}
            infoCardOpen={infoCardOpen}
            isMobileViewport={isMobileViewport}
            onExpandSplit={!isMobileViewport && !inlineDetail ? handleExpandHistorySplit : undefined}
            scrollToCommitRequest={scrollToCommitRequest}
            onSelectMount={handleSelectHistoryMount}
            onSelectCommit={handleSelectCommit}
            onSelectParentCommit={handleSelectParentCommit}
            onInspectLocalChanges={handleInspectHistoryLocalChanges}
            onCloseInfoCard={() => setInfoCardOpen(false)}
          />
        )}
        {hasSession && subView === 'checkpoints' && (
          <CheckpointsTab
            className="min-h-0 flex-1"
            activeDiffTarget={checkpointSheetOpen ? effectiveCheckpointDiffTarget : null}
            onOpenFileDiff={isMobileViewport ? undefined : handleOpenCheckpointDiff}
            onActiveDiffInvalidated={handleCloseCheckpointDiff}
          />
        )}
        {subView === 'changes' && (
          <>
            {visibleDiscoveredWorktrees.length > 0 ? (
              <section
                data-slot="git-worktree-discovery-banner"
                aria-label={t('git.worktreeDiscovery.bannerTitle', {
                  repo: visibleDiscoveredWorktrees[0]!.repoDisplayName,
                })}
                className="mx-2 mb-1.5 flex shrink-0 flex-col gap-1.5 rounded-lg border border-emphasis/30 bg-emphasis/8 px-2.5 py-2 text-xs select-none"
              >
                {visibleDiscoveredWorktrees.map((item, idx) => {
                  const normPath = normalizeDiscoveredWorktreePathKey(item.worktreePath);
                  const isAttaching = attachingWorktreePath === normPath;
                  const subtitle = item.branch
                    ? t('git.worktreeDiscovery.bannerSubtitle', {
                        branch: item.branch,
                        path: item.worktreePath,
                      })
                    : t('git.worktreeDiscovery.bannerSubtitleNoBranch', {
                        path: item.worktreePath,
                      });
                  return (
                    <div
                      key={`${item.repoId}:${normPath}`}
                      data-slot="git-worktree-discovery-item"
                      className={cn(
                        'flex flex-col gap-1.5',
                        idx > 0 && 'border-t border-emphasis/20 pt-1.5',
                      )}
                    >
                      <div className="flex items-start gap-1.5">
                        <GitFork
                          className="mt-0.5 size-3.5 shrink-0 text-emphasis"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11.5px] font-medium text-foreground">
                            {t('git.worktreeDiscovery.bannerTitle', {
                              repo: item.repoDisplayName || item.repoId,
                            })}
                          </p>
                          <p
                            className="truncate font-mono text-[10.5px] text-muted-foreground select-text"
                            title={item.worktreePath}
                          >
                            {subtitle}
                          </p>
                        </div>
                        {idx === 0 ? (
                          <button
                            type="button"
                            data-slot="git-worktree-discovery-refresh-btn"
                            disabled={refreshingDiscovery}
                            aria-label={
                              refreshingDiscovery
                                ? t('git.worktreeDiscovery.refreshingDiscovery')
                                : t('git.worktreeDiscovery.refreshDiscovery')
                            }
                            title={
                              refreshingDiscovery
                                ? t('git.worktreeDiscovery.refreshingDiscovery')
                                : t('git.worktreeDiscovery.refreshDiscovery')
                            }
                            onClick={() => void handleRefreshWorktreeDiscovery()}
                            className="shrink-0 cursor-pointer rounded p-1 text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-45"
                          >
                            <RefreshCw
                              className={cn('size-3', refreshingDiscovery && 'animate-spin')}
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          </button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pl-5">
                        <button
                          type="button"
                          data-slot="git-worktree-discovery-attach-btn"
                          disabled={Boolean(attachingWorktreePath)}
                          onClick={() => void handleAttachDiscoveredWorktree(item)}
                          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground tx-fast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          <FolderPlus className="size-3" strokeWidth={1.75} aria-hidden="true" />
                          <span>
                            {isAttaching
                              ? t('git.worktreeDiscovery.attaching')
                              : t('git.worktreeDiscovery.attachToChat')}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-slot="git-worktree-discovery-dismiss-btn"
                          disabled={isAttaching}
                          onClick={() => handleDismissDiscoveredWorktree(item)}
                          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('git.worktreeDiscovery.dismiss')}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>
            ) : null}
            <div
              ref={(node) => {
                listScrollRef.current = node;
                gitHoverPlate.containerRef.current = node;
              }}
              data-slot="git-list-scroll"
              data-horizontal-overflow={gitHorizontalMetrics.overflowing ? 'true' : 'false'}
              onMouseLeave={gitHoverPlate.hide}
              className="relative min-h-0 flex-1 overflow-auto"
              aria-label={t('git.pane.fileListAria')}
            >
              <div
                ref={gitHoverPlate.plateRef}
                data-slot="git-list-hover-plate"
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
              />
              <div
                ref={gitViewModeBlurRef}
                data-slot="git-changes-mode-stage"
                data-view-mode={gitChangesViewMode}
              >
              {isMultiMount ? (
                useVirtualGitList && flattenedMultiList ? (
                  <div
                    data-slot="git-multi-mount-list"
                    data-virtualized="true"
                    style={{
                      height: gitListVirtualizer.getTotalSize(),
                      position: 'relative',
                      ...gitHorizontalContentStyle,
                    }}
                  >
                    {gitListVirtualizer.getVirtualItems().map((vItem) => {
                      const flatItem = flattenedMultiList.items[vItem.index];
                      if (!flatItem) return null;
                      const slotStyle: React.CSSProperties = {
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${vItem.size}px`,
                        transform: `translate3d(0, ${vItem.start}px, 0)`,
                      };
                      if (flatItem.kind === 'repo-header') {
                        const { mount: m, status: mStatus, allFiles: mAllFiles, visible: mVisible } = flatItem.entry;
                        const isFocusedRepo = m.root === root;
                        const isCollapsed = flatItem.isCollapsed;
                        const Chevron = isCollapsed ? ChevronRight : ChevronDown;
                        return (
                          <div
                            key={flatItem.key}
                            data-slot="git-mount-section"
                            data-mount-id={m.mountId}
                            style={slotStyle}
                            className={cn('py-1', !flatItem.isFirst && 'border-t border-border/50')}
                          >
                            <div
                              data-slot="git-repo-header-row"
                              onMouseEnter={(event) => gitHoverPlate.moveTo(event.currentTarget)}
                              className="group relative flex h-7 items-center gap-1.5 rounded-md px-2 text-xs select-none"
                            >
                              <button
                                type="button"
                                aria-expanded={!isCollapsed}
                                onClick={() => {
                                  setCollapsedMountIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(m.mountId)) next.delete(m.mountId);
                                    else next.add(m.mountId);
                                    return next;
                                  });
                                  if (m.mountId !== activeMount?.mountId) {
                                    setActiveMountId(m.mountId);
                                  }
                                }}
                                className="sticky left-0 flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                              >
                                <Chevron className="size-3 shrink-0 text-muted-foreground" />
                                <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                                <span
                                  className={cn(
                                    'truncate font-mono text-[12px]',
                                    isFocusedRepo ? 'font-semibold text-foreground' : 'font-medium text-foreground/90',
                                  )}
                                  title={mountDisplayTargetById.get(m.mountId) ?? m.root}
                                >
                                  {m.label}
                                </span>
                                {mStatus?.branch ? (
                                  <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                                    {mStatus.branch}
                                  </span>
                                ) : null}
                              </button>
                              <div className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1.5 rounded-r-md pl-1.5">
                              {mStatus && (mStatus.ahead > 0 || mStatus.behind > 0) ? (
                                <StatusMicroBadge tone={mStatus.ahead > 0 ? 'primary' : 'amber'} className="font-mono tabular">
                                  {mStatus.ahead > 0 ? `↑${mStatus.ahead}` : ''}
                                  {mStatus.ahead > 0 && mStatus.behind > 0 ? ' ' : ''}
                                  {mStatus.behind > 0 ? `↓${mStatus.behind}` : ''}
                                </StatusMicroBadge>
                              ) : null}
                              {mVisible.length > 0 ? (
                                <GitAggregateDiffBadge
                                  entries={[{ root: m.root, files: mVisible }]}
                                  className="text-[10px]"
                                />
                              ) : null}
                              {mAllFiles.length > 0 ? (
                                <span className="shrink-0 rounded bg-muted/75 px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground tabular">
                                  {mAllFiles.length}
                                </span>
                              ) : null}
                              <div className="grid shrink-0 grid-cols-[0fr] opacity-0 pointer-events-none transition-[grid-template-columns,opacity] duration-200 ease-[var(--ease-panel)] group-hover:grid-cols-[1fr] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:grid-cols-[1fr] group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
                                <div className="flex min-w-0 items-center overflow-hidden translate-x-1.5 transition-transform duration-200 ease-[var(--ease-panel)] group-hover:translate-x-0 group-focus-within:translate-x-0">
                                  <button
                                    type="button"
                                    className={action}
                                    aria-label={t('git.pane.refreshRepoChanges', { label: m.label })}
                                    title={t('git.pane.refreshRepoChanges', { label: m.label })}
                                    onClick={() => ws().invalidateDirectories(m.root, [], true)}
                                  >
                                    <RefreshCw className="size-3" strokeWidth={1.75} />
                                  </button>
                                </div>
                              </div>
                              </div>
                            </div>
                          </div>
                        );
                      }
                      if (flatItem.kind === 'repo-notice') {
                        return (
                          <div key={flatItem.key} style={slotStyle} className="pl-2">
                            <p className="px-3 py-1.5 text-[11px] text-muted-foreground">
                              {flatItem.notice === 'non-repo'
                                ? t('git.pane.nonGitRepo')
                                : flatItem.notice === 'loading'
                                  ? t('git.empty.loading')
                                  : flatItem.notice === 'filtered'
                                    ? t('git.pane.noChangesUnderFilter')
                                    : t('git.pane.workingTreeClean')}
                            </p>
                          </div>
                        );
                      }
                      if (flatItem.kind === 'group-header') {
                        const conflict = flatItem.groupId === 'conflicts';
                        const m = flatItem.mount;
                        return (
                          <div key={flatItem.key} style={slotStyle} className="pl-2">
                            <div className={cn('group flex h-6 items-center gap-1 px-2 text-[11px] text-muted-foreground', conflict && 'bg-amber/8 text-amber')}>
                              <span className="sticky left-2 mr-auto whitespace-nowrap">{flatItem.title} · {flatItem.files.length}</span>
                              <div data-conflict-header={conflict ? 'true' : undefined} className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1 pl-1.5 pr-2">
                              <GitAggregateDiffBadge
                                entries={[{ root: m.root, files: flatItem.files }]}
                                className="text-[10px]"
                              />
                              </div>
                            </div>
                          </div>
                        );
                      }
                      if (flatItem.kind === 'dir-row') {
                        return (
                          <div key={flatItem.key} style={slotStyle} className="pl-2">
                            {renderDirRow(flatItem)}
                          </div>
                        );
                      }
                      return (
                        <div key={flatItem.key} style={slotStyle} className="pl-2">
                          {renderMultiFileRow(
                            flatItem.mount,
                            flatItem.file,
                            flatItem.fileId,
                            flatItem.groupId === 'conflicts',
                            flatItem.depth,
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                <div data-slot="git-multi-mount-list" style={gitHorizontalContentStyle} className="divide-y divide-border/50">
                  {(() => {
                    let remainingMultiBudget = multiMountRenderedBudget;
                    const itemsByMountId = new Map<string, FlatMultiGitVirtualItem[]>();
                    if (flattenedMultiList) {
                      for (const item of flattenedMultiList.items) {
                        if (item.kind === 'repo-header' || item.kind === 'repo-notice') continue;
                        const bucket = itemsByMountId.get(item.mount.mountId);
                        if (bucket) bucket.push(item);
                        else itemsByMountId.set(item.mount.mountId, [item]);
                      }
                    }
                    return deferredMultiMountRepoEntries.map(({ mount: m, status: mStatus, allFiles: mAllFiles, visible: mVisible }) => {
                    const isFocusedRepo = m.root === root;
                    const isCollapsed = collapsedMountIds.has(m.mountId);
                    const Chevron = isCollapsed ? ChevronRight : ChevronDown;
                    const repoFlatItems = itemsByMountId.get(m.mountId) ?? [];
                    return (
                      <section
                        key={m.mountId}
                        data-slot="git-mount-section"
                        data-mount-id={m.mountId}
                        className="py-1"
                      >
                        <div
                          data-slot="git-repo-header-row"
                          onMouseEnter={(event) => gitHoverPlate.moveTo(event.currentTarget)}
                          className="group relative flex h-7 items-center gap-1.5 rounded-md pl-2 text-xs select-none"
                        >
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            onClick={() => {
                              setCollapsedMountIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(m.mountId)) next.delete(m.mountId);
                                else next.add(m.mountId);
                                return next;
                              });
                              if (m.mountId !== activeMount?.mountId) {
                                setActiveMountId(m.mountId);
                              }
                            }}
                            className="sticky left-2 flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                          >
                            <Chevron className="size-3 shrink-0 text-muted-foreground" />
                            <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                            <span
                              className={cn(
                                'truncate font-mono text-[12px]',
                                isFocusedRepo ? 'font-semibold text-foreground' : 'font-medium text-foreground/90',
                              )}
                              title={m.displayTarget}
                            >
                              {m.label}
                            </span>
                            {mStatus?.branch ? (
                              <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                                {mStatus.branch}
                              </span>
                            ) : null}
                          </button>
                          <div className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1.5 rounded-r-md pl-1.5 pr-2">
                          {mStatus && (mStatus.ahead > 0 || mStatus.behind > 0) ? (
                            <StatusMicroBadge tone={mStatus.ahead > 0 ? 'primary' : 'amber'} className="font-mono tabular">
                              {mStatus.ahead > 0 ? `↑${mStatus.ahead}` : ''}
                              {mStatus.ahead > 0 && mStatus.behind > 0 ? ' ' : ''}
                              {mStatus.behind > 0 ? `↓${mStatus.behind}` : ''}
                            </StatusMicroBadge>
                          ) : null}
                          {mVisible.length > 0 ? (
                            <GitAggregateDiffBadge
                              entries={[{ root: m.root, files: mVisible }]}
                              className="text-[10px]"
                            />
                          ) : null}
                          {mAllFiles.length > 0 ? (
                            <span className="shrink-0 rounded bg-muted/75 px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground tabular">
                              {mAllFiles.length}
                            </span>
                          ) : null}
                          <div className="grid shrink-0 grid-cols-[0fr] opacity-0 pointer-events-none transition-[grid-template-columns,opacity] duration-200 ease-[var(--ease-panel)] group-hover:grid-cols-[1fr] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:grid-cols-[1fr] group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
                            <div className="flex min-w-0 items-center overflow-hidden translate-x-1.5 transition-transform duration-200 ease-[var(--ease-panel)] group-hover:translate-x-0 group-focus-within:translate-x-0">
                              <button
                                type="button"
                                className={action}
                                aria-label={t('git.pane.refreshRepoChanges', { label: m.label })}
                                title={t('git.pane.refreshRepoChanges', { label: m.label })}
                                onClick={() => ws().invalidateDirectories(m.root, [], true)}
                              >
                                <RefreshCw className="size-3" strokeWidth={1.75} />
                              </button>
                            </div>
                          </div>
                          </div>
                        </div>
                        {!isCollapsed && (
                          <div className="pl-2">
                            {mStatus?.isGitRepo === false ? (
                              <p className="px-3 py-1.5 text-[11px] text-muted-foreground">{t('git.pane.nonGitRepo')}</p>
                            ) : !mStatus ? (
                              <p className="px-3 py-1.5 text-[11px] text-muted-foreground">{t('git.empty.loading')}</p>
                            ) : !mVisible.length ? (
                              <p className="px-3 py-1.5 text-[11px] text-muted-foreground">
                                {mAllFiles.length > 0 ? t('git.pane.noChangesUnderFilter') : t('git.pane.workingTreeClean')}
                              </p>
                            ) : (
                              repoFlatItems.map((repoItem) => {
                                if (repoItem.kind === 'group-header') {
                                  const conflict = repoItem.groupId === 'conflicts';
                                  return (
                                    <div key={repoItem.key} className={cn('group flex h-6 items-center gap-1 pl-2 text-[11px] text-muted-foreground', conflict && 'bg-amber/8 text-amber')}>
                                      <span className="sticky left-2 mr-auto whitespace-nowrap">{repoItem.title} · {repoItem.files.length}</span>
                                      <div data-conflict-header={conflict ? 'true' : undefined} className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1 pl-1.5 pr-2">
                                        <GitAggregateDiffBadge
                                          entries={[{ root: m.root, files: repoItem.files }]}
                                          className="text-[10px]"
                                        />
                                      </div>
                                    </div>
                                  );
                                }
                                if (repoItem.kind === 'dir-row') {
                                  if (remainingMultiBudget <= 0) return null;
                                  return <React.Fragment key={repoItem.key}>{renderDirRow(repoItem)}</React.Fragment>;
                                }
                                if (repoItem.kind === 'file-row') {
                                  if (remainingMultiBudget <= 0) return null;
                                  remainingMultiBudget -= 1;
                                  return (
                                    <React.Fragment key={repoItem.key}>
                                      {renderMultiFileRow(
                                        repoItem.mount,
                                        repoItem.file,
                                        repoItem.fileId,
                                        repoItem.groupId === 'conflicts',
                                        repoItem.depth,
                                      )}
                                    </React.Fragment>
                                  );
                                }
                                return null;
                              })
                            )}
                          </div>
                        )}
                      </section>
                    );
                  });
                  })()}
                </div>
                )
              ) : (
                <>
                  {!deferredVisible.length && <GitChangesEmptyState status={
                    !root ? 'no-root' : gitStatus?.isGitRepo === false ? 'non-repo' :
                      loading ? 'loading' : allFiles.length ? 'filtered' : gitError ? 'failed' : 'clean'
                  } />}
                  {useVirtualGitList && flattenedSingleList ? (
                    <div
                      data-slot="git-virtual-list"
                      data-virtualized="true"
                      style={{
                        height: gitListVirtualizer.getTotalSize(),
                        position: 'relative',
                        ...gitHorizontalContentStyle,
                      }}
                    >
                      {gitListVirtualizer.getVirtualItems().map((vItem) => {
                        const flatItem = flattenedSingleList.items[vItem.index];
                        if (!flatItem) return null;
                        const slotStyle: React.CSSProperties = {
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${vItem.size}px`,
                          transform: `translate3d(0, ${vItem.start}px, 0)`,
                        };
                        if (flatItem.kind === 'group-header') {
                          const conflict = flatItem.groupId === 'conflicts';
                          const showGroupAggregate =
                            conflict || deferredVisible.some((file) => gitGroup(file) === 'conflicts');
                          return (
                            <div
                              key={flatItem.key}
                              style={slotStyle}
                              className={cn('group relative z-[1] flex h-7 items-center gap-1 pl-2 text-xs text-muted-foreground', conflict && 'bg-amber/8 text-amber')}
                            >
                              <span className="sticky left-2 mr-auto whitespace-nowrap">{flatItem.title} · {flatItem.files.length}</span>
                              {showGroupAggregate && flatItem.files.length > 0 ? (
                                <div data-conflict-header={conflict ? 'true' : undefined} className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1 pl-1.5 pr-2">
                                  <GitAggregateDiffBadge
                                    entries={[{ root, files: flatItem.files }]}
                                    className="text-[10px]"
                                  />
                                </div>
                              ) : null}
                            </div>
                          );
                        }
                        if (flatItem.kind === 'dir-row') {
                          return (
                            <div key={flatItem.key} style={slotStyle} className="z-[1]">
                              {renderDirRow(flatItem)}
                            </div>
                          );
                        }
                        return (
                          <div key={flatItem.key} style={slotStyle} className="z-[1]">
                            {renderSingleFileRow(
                              flatItem.file,
                              flatItem.fileId,
                              flatItem.groupId === 'conflicts',
                              flatItem.depth,
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                  <div style={gitHorizontalContentStyle}>
                  {(() => {
                    let remainingSingleBudget = singleRepoRenderedLimit;
                    const hasSingleRepoConflicts = deferredVisible.some((file) => gitGroup(file) === 'conflicts');
                    const itemsByGroup = new Map<string, FlatSingleGitVirtualItem[]>();
                    if (flattenedSingleList) {
                      for (const item of flattenedSingleList.items) {
                        if (item.kind === 'group-header') continue;
                        const bucket = itemsByGroup.get(item.groupId);
                        if (bucket) bucket.push(item);
                        else itemsByGroup.set(item.groupId, [item]);
                      }
                    }
                    return gitGroups.map(({ id, title }) => {
                    const group = deferredVisible.filter((file) => gitGroup(file) === id);
                    const conflict = id === 'conflicts';
                    if (!group.length) return null;
                    const groupFlatItems = itemsByGroup.get(id) ?? [];
                    return (
                      <section key={id} aria-label={title} data-slot="git-change-group-section">
                        <div className={cn('group flex h-7 items-center gap-1 pl-2 text-xs text-muted-foreground', conflict && 'bg-amber/8 text-amber')}>
                          <span className="sticky left-2 mr-auto whitespace-nowrap">{title} · {group.length}</span>
                          {hasSingleRepoConflicts && group.length > 0 ? (
                            <div data-conflict-header={conflict ? 'true' : undefined} className="verdor-git-rail-fade sticky right-0 z-[1] flex h-full shrink-0 items-center gap-1 pl-1.5 pr-2">
                              <GitAggregateDiffBadge
                                entries={[{ root, files: group }]}
                                className="text-[10px]"
                              />
                            </div>
                          ) : null}
                        </div>
                        {groupFlatItems.map((groupItem) => {
                          if (groupItem.kind === 'dir-row') {
                            if (remainingSingleBudget <= 0) return null;
                            return <React.Fragment key={groupItem.key}>{renderDirRow(groupItem)}</React.Fragment>;
                          }
                          if (groupItem.kind === 'file-row') {
                            if (remainingSingleBudget <= 0) return null;
                            remainingSingleBudget -= 1;
                            return (
                              <React.Fragment key={groupItem.key}>
                                {renderSingleFileRow(
                                  groupItem.file,
                                  groupItem.fileId,
                                  conflict,
                                  groupItem.depth,
                                )}
                              </React.Fragment>
                            );
                          }
                          return null;
                        })}
                      </section>
                    );
                  });
                  })()}
                  </div>
                  )}
                </>
              )}
              </div>
            </div>
            {gitStatus?.isGitRepo && gitStatus.ahead > 0 && (
              <section
                data-slot="git-unpushed-section"
                aria-label={t('git.pane.unpushedCommits')}
                className="shrink-0 border-t border-border bg-muted/30 px-2.5 py-2 text-xs select-none"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <span>{t('git.pane.unpushedCommits')}</span>
                    <StatusMicroBadge tone="primary" className="font-mono tabular">
                      ↑ {gitStatus.ahead}
                    </StatusMicroBadge>
                  </span>
                  {gitStatus.behind > 0 ? (
                    <StatusMicroBadge tone="amber" className="font-mono tabular">
                      {t('git.pane.behindCount', { count: gitStatus.behind })}
                    </StatusMicroBadge>
                  ) : (
                    <span className="text-[10.5px] text-muted-foreground">
                      {t('git.pane.notPushedRemote')}
                    </span>
                  )}
                </div>
                {unpushedCommits.length > 0 ? (
                  <ul className="space-y-1">
                    {unpushedCommits.map((commit) => (
                      <li
                        key={commit.hash}
                        className="flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-accent/60"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11.5px] font-medium text-foreground" title={commit.summary}>
                            {commit.summary}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground tabular">
                            <span className="font-mono text-foreground/75">{commit.hash}</span>
                            {commit.filesChanged !== undefined ? (
                              <span>{t('git.pane.filesChanged', { count: commit.filesChanged })}</span>
                            ) : null}
                            {commit.insertions !== undefined || commit.deletions !== undefined ? (
                              <span className="font-mono">
                                <span style={{ color: 'var(--diff-add-fg)' }}>+{commit.insertions ?? 0}</span>{' '}
                                <span style={{ color: 'var(--diff-del-fg)' }}>−{commit.deletions ?? 0}</span>
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {gitStatus.ahead > unpushedCommits.length ? (
                  <p className="mt-1 px-1.5 text-[11px] text-muted-foreground tabular">
                    {unpushedCommits.length > 0
                      ? t('git.pane.moreUnpushed', { count: gitStatus.ahead - unpushedCommits.length })
                      : t('git.pane.aheadUnpushed', { count: gitStatus.ahead })}
                  </p>
                ) : null}
              </section>
            )}
          </>
        )}
        {!anySheetOpen && review && <div className="px-2 pb-2">{review}</div>}
          </>
        )}
      </div>
        </>
      )}
    </div>
  );
};
RightGitPane.displayName = 'RightGitPane';

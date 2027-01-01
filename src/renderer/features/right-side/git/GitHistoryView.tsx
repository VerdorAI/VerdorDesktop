/**
 * `[Renderer]` Git 只读提交历史与镜像双栏泳道图虚拟列表视图（`design/0070`）。
 *
 * @remarks
 * 承接 `design/0070`、`design/0016`、`spec/0007` 与 `spec/0008`：
 * - 宽屏展开态（`mode="split"`）采用紧凑 `28px` 行高与反向左表布局：
 *   左侧 `flex-1` 依次展示「时间 · 作者 · 提交信息 · 分支/标签」（分支徽章紧贴中缝），
 *   右侧 `280px` 仅展示「提交图 SVG · 短哈希」；
 *   顶栏、列头与单个 `@tanstack/react-virtual` 滚动容器共享水平底线与行高，保证 1:1 像素持平；
 * - 无论展开态还是折叠态（`mode="compact"`），均通过行锚定 `@base-ui/react/preview-card`
 *   在 **Hover 时直接显示完整提交信息与全部快捷操作**（复用 {@link GitCommitInfoCard}，零文件列表、零 Diff）；
 * - 桌面端折叠态（`mode="compact"` 且提供 `onExpandSplit`）下 **点击提交行直接弹出宽屏双栏 Sheet**
 *   并选中/定位至该提交；移动端无 Hover 时点击弹出轻量模态信息卡。
 * - 多挂载会话下仅在本子视图按需挂载 {@link MountRepoSwitcher}（不影响「变更」视图的纵向分组列表）；
 * - 泳道颜色全部消费双主题语义令牌 `--git-lane-0` 至 `--git-lane-7`，渲染层零硬编码 Hex。
 */

import * as React from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { Dialog } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { PreviewCard } from '@base-ui/react/preview-card';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  Info,
  MessageSquarePlus,
  RefreshCw,
  Tag,
} from 'lucide-react';
import type {
  GetGitStatusResponse__Output,
  GitCommitSummary__Output,
  GitRefDecoration__Output,
  ProjectMount__Output,
} from '@shared/types/index';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { readDraft, sessionDraftKey, updateDraft, welcomeDraftKey } from '@/features/composer/composerDraft';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { sanitizeWorkspaceRpcRoot } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  useWorkspaceStore,
  type GitHistoryBucket,
  type GitSubView,
  type SelectedGitCommitRef,
} from '@/stores/workspace.store';
import { splitGitChanges } from '@/stores/workspace/helpers';
import { MountRepoSwitcher } from '../MountRepoSwitcher';
import { GitCommitInfoCard } from './GitCommitInfoCard';
import {
  LANE_WIDTH,
  MAX_RENDERED_LANES,
  type CommitGraphRowLayout,
} from './commitGraphLayout';
import {
  CommitGraphSvg,
  GIT_TIMELINE_COMPACT_ROW_HEIGHT,
  GIT_TIMELINE_HOVER_PLATE_CLASS,
  GIT_TIMELINE_ROW_BASE_CLASS,
  GitTimelineBadge,
  GitTimelineCompactRowContent,
  GitTimelineSearchInput,
  LocalChangesGraphSvg,
} from './GitTimelineRowPrimitives';

// ==============================
// 导出公共类型与挂载解析纯函数
// ==============================

/**
 * 镜像双栏模式下右侧 `280px` 栏头部配置（与「变更」「检查」页签位置像素级对齐）。
 */
export interface GitHistorySplitHeaderProps {
  /** 右侧栏分支/仓库标题。 */
  readonly branchLabel: string;
  /** 悬停完整提示文本（单仓路径或多仓列表）。 */
  readonly branchTitle: string;
  /** 领先远端提交数。 */
  readonly ahead: number;
  /** 落后远端提交数。 */
  readonly behind: number;
  /** 当前子视图标识。 */
  readonly subView: GitSubView;
  /** 子视图页签选项列表。 */
  readonly tabs: readonly [GitSubView, string][];
  /** 切换子视图回调。 */
  readonly onChangeSubView: (tab: GitSubView) => void;
  /** 可选独立工作目录提示标签（`gitTarget` 非空时显示）。 */
  readonly worktreeLabel?: string | null;
  /** 返回主仓回调。 */
  readonly onExitWorktree?: () => void;
  /** 收起宽屏镜像视图回调（仅覆盖式 Sheet 态提供）。 */
  readonly onCollapseSplit?: () => void;
}

/**
 * {@link GitHistoryView} 组件属性。
 */
export interface GitHistoryViewProps {
  /** 单仓模式下的仓库根路径（或已选中的工作目录覆写路径）。 */
  readonly root: string;
  /** 当前会话全部非 `detached` 挂载集合。 */
  readonly mounts: readonly ProjectMount__Output[];
  /** 是否在历史视图顶部显示 {@link MountRepoSwitcher}（严格仅 `mounts.length >= 2 && !gitTarget` 时为 `true`）。 */
  readonly showMountSwitcher: boolean;
  /** 当前聚焦的挂载点 ID。 */
  readonly focusedMountId: string | null;
  /** 当前实际查询提交历史的规范物理根路径。 */
  readonly activeHistoryRoot: string;
  /** 当前已选中的提交引用（用于列表行高亮）。 */
  readonly selectedCommit: SelectedGitCommitRef | null;
  /** 移动端无 Hover 场景下是否打开轻量提交详情弹层。 */
  readonly infoCardOpen?: boolean;
  /** 是否处于移动窄屏断点（无 Hover，点击弹出详情 Sheet 弹层）。 */
  readonly isMobileViewport?: boolean;
  /** 渲染模式：`split` 为紧凑宽屏镜像双栏，`compact` 为窄栏/移动端单列。 */
  readonly mode?: 'split' | 'compact';
  /** `split` 模式下右侧 `280px` 栏头部配置。 */
  readonly splitHeader?: GitHistorySplitHeaderProps;
  /** `compact` 模式下点击提交行或展开按钮弹出宽屏镜像 Sheet 的回调。 */
  readonly onExpandSplit?: () => void;
  /** 外部触发的滚动定位请求（如点击父提交胶囊后定位至对应行）。 */
  readonly scrollToCommitRequest?: { readonly hash: string; readonly nonce: number } | null;
  /** 用户主动点击切换器胶囊时的回调。 */
  readonly onSelectMount: (mountId: string) => void;
  /** 点击提交行选中（桌面折叠态同时弹出宽屏 Sheet）。 */
  readonly onSelectCommit: (root: string, commit: GitCommitSummary__Output) => void;
  /** 点击父提交短哈希胶囊跳转的回调。 */
  readonly onSelectParentCommit?: (parentHash: string) => void;
  /** 点击顶部「本地未提交变更（HEAD）」工作区行跳转至变更视图的回调。 */
  readonly onInspectLocalChanges?: (root: string) => void;
  /** 关闭移动端详情弹层回调。 */
  readonly onCloseInfoCard?: () => void;
  /** 可选附加容器类名。 */
  readonly className?: string;
}

/**
 * 多挂载仓库在提交历史视图中的可用性判定快照。
 */
export interface HistoryMountAvailability {
  /** 目录缺失或不可用的挂载点 ID 集合。 */
  readonly disabledMountIds: Set<string>;
  /** 已明确探测为非 Git 仓库的挂载点 ID 集合（冷启动 `undefined` 绝不误置灰）。 */
  readonly nonGitMountIds: Set<string>;
  /** 可参与默认聚焦与切换的挂载点列表。 */
  readonly availableMounts: ProjectMount__Output[];
}

/**
 * 根据已知 Git 状态与历史缓存判定多挂载仓库可用性。
 *
 * @remarks
 * 严格遵守冷启动保护：仅当 `gitStatusByRoot[root]?.isGitRepo === false` 或
 * `historyByRoot[root]?.isGitRepo === false` 时才判定为非 Git 仓库并置灰禁用。
 */
export function resolveHistoryMountAvailability(
  mounts: readonly ProjectMount__Output[],
  gitStatusByRoot: Readonly<Record<string, GetGitStatusResponse__Output | undefined>>,
  historyByRoot: Readonly<Record<string, GitHistoryBucket | undefined>>,
): HistoryMountAvailability {
  const disabledMountIds = new Set<string>();
  const nonGitMountIds = new Set<string>();
  const availableMounts: ProjectMount__Output[] = [];

  for (const mount of mounts) {
    const rawRoot = mount.activeTargetPath || mount.originRootPath || '';
    const mRoot = sanitizeWorkspaceRpcRoot(rawRoot);
    const isMissing = mount.status === 'missing' || !mRoot;
    if (isMissing) {
      disabledMountIds.add(mount.mountId);
      continue;
    }
    const statusKnownNonGit =
      gitStatusByRoot[mRoot]?.isGitRepo === false ||
      (rawRoot !== mRoot && gitStatusByRoot[rawRoot]?.isGitRepo === false);
    const historyKnownNonGit =
      historyByRoot[mRoot]?.isGitRepo === false ||
      (rawRoot !== mRoot && historyByRoot[rawRoot]?.isGitRepo === false);
    if (statusKnownNonGit || historyKnownNonGit) {
      nonGitMountIds.add(mount.mountId);
      continue;
    }
    availableMounts.push(mount);
  }

  return { disabledMountIds, nonGitMountIds, availableMounts };
}

/**
 * 解析提交历史视图的默认聚焦挂载点 ID（绝不产生跨 Store 写副作用）。
 *
 * @remarks
 * 优先沿用调用方偏好的挂载点 ID（若可用），否则回落至首个可用仓库；全部不可用时返回 `null`。
 */
export function resolveDefaultHistoryMountId(
  mounts: readonly ProjectMount__Output[],
  preferredMountId: string | null,
  gitStatusByRoot: Readonly<Record<string, GetGitStatusResponse__Output | undefined>>,
  historyByRoot: Readonly<Record<string, GitHistoryBucket | undefined>>,
): string | null {
  const { availableMounts } = resolveHistoryMountAvailability(
    mounts,
    gitStatusByRoot,
    historyByRoot,
  );
  if (preferredMountId && availableMounts.some((m) => m.mountId === preferredMountId)) {
    return preferredMountId;
  }
  return availableMounts[0]?.mountId ?? null;
}

// ==============================
// 私有常量、格式化与 SVG 几何辅助
// ==============================

/** 宽屏单行镜像列表紧凑行高（px），贴近 VS Code Git Graph 密度。 */
const SPLIT_ROW_HEIGHT = 28;
/** 窄栏/移动端双行紧凑列表行高（px），复用布局算法基线。 */
const COMPACT_ROW_HEIGHT = GIT_TIMELINE_COMPACT_ROW_HEIGHT;
const LOAD_MORE_THRESHOLD = 15;
const SEARCH_DEBOUNCE_MS = 250;
const MAX_VISIBLE_REF_BADGES = 2;
const HOVER_PREVIEW_OPEN_DELAY_MS = 600;
const HOVER_PREVIEW_CLOSE_DELAY_MS = 180;

const EMPTY_BUCKET: GitHistoryBucket = {
  commits: [],
  layouts: [],
  cursor: { activeLanes: [], laneColors: [], nextColorSlot: 0 },
  availableRefs: [],
  refFilter: '',
  searchQuery: '',
  sortOrder: 'topo',
  headCommit: '',
  latestHeadHint: null,
  isGitRepo: true,
  isShallow: false,
  hasMore: false,
  nextSkip: 0,
  loading: false,
  loadingMore: false,
  error: null,
  unimplemented: false,
};

type NormalizedRefKind = 'head' | 'local' | 'remote' | 'tag';

function classifyRefKind(ref: GitRefDecoration__Output): NormalizedRefKind {
  const kind = (ref.kind || '').toLowerCase();
  const full = ref.fullRef || '';
  if (kind === 'head' || ref.name === 'HEAD' || full === 'HEAD') {
    return 'head';
  }
  if (kind === 'remote' || full.startsWith('refs/remotes/')) {
    return 'remote';
  }
  if (kind === 'tag' || full.startsWith('refs/tags/')) {
    return 'tag';
  }
  return 'local';
}

function getRefBadgeClass(ref: GitRefDecoration__Output): string {
  const kind = classifyRefKind(ref);
  if (kind === 'head' || ref.isCurrent) {
    return 'border-emphasis/40 bg-emphasis/14 text-emphasis';
  }
  if (kind === 'tag') {
    return 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]';
  }
  if (kind === 'remote') {
    return 'border-border bg-muted/60 text-muted-foreground';
  }
  return 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]';
}

function formatRelativeTime(unixRaw: string | number | undefined, locale?: string): string {
  const sec = Number(unixRaw);
  if (!Number.isFinite(sec) || sec <= 0) return '';
  return formatRelativeTimeIntl(sec * 1000, { locale, style: 'short' });
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function appendCommitReferenceToComposerDraft(commit: GitCommitSummary__Output): void {
  const conn = useConnectionStore.getState();
  const node = conn.activeNodeId || conn.connection.endpointAddress || 'default';
  const sessionId = useSessionStore.getState().activeSessionId;
  const draftKey = sessionId ? sessionDraftKey(node, sessionId) : welcomeDraftKey(node);
  const shortHash = commit.shortHash || commit.hash.slice(0, 7);
  const snippet = `[commit ${shortHash}] ${commit.subject}`.trim();
  const current = readDraft(draftKey);
  const nextMarkup = current.markup
    ? `${current.markup}${/\s$/.test(current.markup) ? '' : ' '}${snippet}`
    : snippet;
  updateDraft(draftKey, {
    markup: nextMarkup,
    hydratedVersion: (current.hydratedVersion ?? 0) + 1,
  });

  if (typeof document !== 'undefined') {
    const focusEditor = () => {
      const editor = document.querySelector<HTMLElement>('[data-slot="composer-inline-editor"]');
      if (!editor) return;
      editor.focus();
      if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(focusEditor);
    } else {
      focusEditor();
    }
  }
  useUiStore
    .getState()
    .pushToast(
      rendererI18n.t('rightSide:git.history.quotedToast', { lng: getActiveRendererLocale() }),
    );
}

function priorityOrderForRef(ref: GitRefDecoration__Output): number {
  const kind = classifyRefKind(ref);
  if (kind === 'head') return 0;
  if (ref.isCurrent) return 1;
  if (kind === 'local') return 2;
  if (kind === 'tag') return 3;
  return 4;
}

// ==============================
// 私有行组件（泳道 SVG 与紧凑行原语复用自 GitTimelineRowPrimitives）
// ==============================

interface LocalChangesSummary {
  readonly fileCount: number;
  readonly additions: number;
  readonly deletions: number;
  readonly branch: string;
}

interface GitHistoryLocalRowProps {
  readonly summary: LocalChangesSummary;
  readonly headLane: number;
  readonly headColorSlot: number;
  readonly hasCommitsBelow: boolean;
  readonly graphWidth: number;
  readonly rowHeight: number;
  readonly mode: 'split' | 'compact';
  readonly onHoverRow?: (target: HTMLElement) => void;
  readonly onInspect?: () => void;
}

const GitHistoryLocalRow = React.memo(function GitHistoryLocalRow({
  summary,
  headLane,
  headColorSlot,
  hasCommitsBelow,
  graphWidth,
  rowHeight,
  mode,
  onHoverRow,
  onInspect,
}: GitHistoryLocalRowProps) {
  const { t } = useAppTranslation('rightSide');
  const fileCountLabel = t('git.history.localChangesFiles', { count: summary.fileCount });
  const branchLabel = summary.branch || 'HEAD';

  return (
    <div
      role={onInspect ? 'button' : undefined}
      tabIndex={onInspect ? 0 : undefined}
      data-slot="git-history-local-head-row"
      data-row-mode={mode}
      title={onInspect ? t('git.history.localChangesHint') : undefined}
      onPointerEnter={(event) => onHoverRow?.(event.currentTarget)}
      onClick={() => onInspect?.()}
      onKeyDown={(event) => {
        if (!onInspect) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onInspect();
        }
      }}
      className={cn(
        'flex h-full w-full items-stretch text-left tx-fast select-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
        onInspect && 'cursor-pointer',
      )}
    >
      {mode === 'split' ? (
        <>
          <div
            data-slot="git-history-row-info"
            className="flex min-w-0 flex-1 items-center gap-2.5 px-3"
          >
            <span className="w-[64px] shrink-0 truncate text-[11px] leading-tight text-emphasis/90">
              {t('git.history.localChangesTime')}
            </span>
            <span
              className="w-[100px] shrink-0 truncate font-mono text-[11px] leading-tight text-muted-foreground"
              title={branchLabel}
            >
              {branchLabel}
            </span>
            <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 leading-tight">
              <span className="min-w-0 truncate text-right text-[12px] font-medium leading-tight text-foreground">
                {t('git.history.localChangesTitle')}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {fileCountLabel}
              </span>
              {summary.additions > 0 || summary.deletions > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums">
                  {summary.additions > 0 ? (
                    <span className="text-diff-add-fg">+{summary.additions}</span>
                  ) : null}
                  {summary.deletions > 0 ? (
                    <span className="text-diff-del-fg">-{summary.deletions}</span>
                  ) : null}
                </span>
              ) : null}
              <span className="inline-flex shrink-0 items-center rounded-sm border border-emphasis/35 bg-emphasis/12 px-1 py-px font-mono text-[10px] font-medium leading-tight text-emphasis">
                {t('git.history.localChangesBadge')}
              </span>
            </div>
          </div>
          <div
            data-slot="git-history-row-graph"
            className="flex w-[280px] shrink-0 items-center justify-between gap-2 border-l border-border/50 px-2"
          >
            <div className="min-w-0 flex-1 overflow-hidden">
              <LocalChangesGraphSvg
                lane={headLane}
                colorSlot={headColorSlot}
                width={graphWidth}
                rowHeight={rowHeight}
                connectDown={hasCommitsBelow}
              />
            </div>
            <span className="w-[64px] shrink-0 text-right font-mono text-[11px] font-medium leading-tight tabular-nums text-emphasis">
              HEAD*
            </span>
          </div>
        </>
      ) : (
        <GitTimelineCompactRowContent
          graph={
            <LocalChangesGraphSvg
              lane={headLane}
              colorSlot={headColorSlot}
              width={graphWidth}
              rowHeight={rowHeight}
              connectDown={hasCommitsBelow}
            />
          }
          leadingBadges={
            <GitTimelineBadge tone="head">{t('git.history.localChangesBadge')}</GitTimelineBadge>
          }
          title={t('git.history.localChangesTitle')}
          emphasized
          meta={
            <>
              <span className="shrink-0 font-mono font-medium tabular-nums text-emphasis">
                HEAD*
              </span>
              <span aria-hidden="true" className="opacity-50">·</span>
              <span className="shrink-0 tabular-nums">{fileCountLabel}</span>
              {summary.additions > 0 || summary.deletions > 0 ? (
                <>
                  <span aria-hidden="true" className="opacity-50">·</span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
                    {summary.additions > 0 ? (
                      <span className="text-diff-add-fg">+{summary.additions}</span>
                    ) : null}
                    {summary.deletions > 0 ? (
                      <span className="text-diff-del-fg">-{summary.deletions}</span>
                    ) : null}
                  </span>
                </>
              ) : null}
            </>
          }
        />
      )}
    </div>
  );
});

interface CommitRefBadgesProps {
  readonly refs: readonly GitRefDecoration__Output[];
  readonly maxBadgeWidthClass?: string;
}

const CommitRefBadges = React.memo(function CommitRefBadges({
  refs,
  maxBadgeWidthClass = 'max-w-[116px]',
}: CommitRefBadgesProps) {
  const isOpenRef = React.useRef(false);
  const { t } = useAppTranslation('rightSide');
  const handleOpenChange = React.useCallback((open: boolean) => {
    if (isOpenRef.current !== open) {
      isOpenRef.current = open;
      useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (isOpenRef.current) {
        isOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  if (!refs.length) return null;

  const sorted = [...refs].sort((a, b) => priorityOrderForRef(a) - priorityOrderForRef(b));
  const visible = sorted.slice(0, MAX_VISIBLE_REF_BADGES);
  const overflow = sorted.slice(MAX_VISIBLE_REF_BADGES);

  return (
    <span className="inline-flex shrink-0 items-center gap-1 select-none">
      {visible.map((ref) => {
        const kind = classifyRefKind(ref);
        return (
          <span
            key={ref.fullRef || `${kind}:${ref.name}`}
            title={ref.fullRef || ref.name}
            className={cn(
              'inline-flex shrink-0 items-center gap-0.5 rounded-sm border px-1 py-px text-[10px] font-medium leading-tight',
              maxBadgeWidthClass,
              getRefBadgeClass(ref),
            )}
          >
            {kind === 'tag' ? (
              <Tag className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            ) : null}
            <span className="truncate font-mono">{ref.name || ref.fullRef}</span>
          </span>
        );
      })}
      {overflow.length > 0 ? (
        <PreviewCard.Root onOpenChange={handleOpenChange}>
          <PreviewCard.Trigger
            render={
              <button
                type="button"
                data-slot="git-history-ref-overflow"
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                className="inline-flex shrink-0 cursor-pointer items-center rounded-sm border border-border bg-muted/70 px-1 py-px font-mono text-[10px] font-medium leading-tight text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              />
            }
          >
            +{overflow.length}
          </PreviewCard.Trigger>
          <PreviewCard.Portal>
            <PreviewCard.Positioner
              side="top"
              sideOffset={6}
              collisionPadding={8}
              className="z-[var(--z-popover)] outline-none"
            >
              <PreviewCard.Popup className="popover-glass verdor-baseui-popup max-w-[260px] rounded-lg border border-border p-2 text-popover-foreground shadow-[var(--shadow-popover)] outline-none select-none">
                <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                  {t('git.history.allRefs')}
                </div>
                <div className="flex flex-wrap gap-1">
                  {sorted.map((ref) => {
                    const kind = classifyRefKind(ref);
                    return (
                      <span
                        key={ref.fullRef || `${kind}:${ref.name}`}
                        title={ref.fullRef || ref.name}
                        className={cn(
                          'inline-flex max-w-full items-center gap-1 rounded-sm border px-1.5 py-0.5 font-mono text-[10.5px] leading-tight',
                          getRefBadgeClass(ref),
                        )}
                      >
                        {kind === 'tag' ? (
                          <Tag className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        )}
                        <span className="truncate">{ref.name || ref.fullRef}</span>
                      </span>
                    );
                  })}
                </div>
              </PreviewCard.Popup>
            </PreviewCard.Positioner>
          </PreviewCard.Portal>
        </PreviewCard.Root>
      ) : null}
    </span>
  );
});

interface GitHistoryRowProps {
  readonly root: string;
  readonly commit: GitCommitSummary__Output;
  readonly layout: CommitGraphRowLayout;
  readonly graphWidth: number;
  readonly rowHeight: number;
  readonly selected: boolean;
  readonly mode: 'split' | 'compact';
  readonly localIncomingColorSlot?: number | null;
  readonly localPassThrough?: { readonly lane: number; readonly colorSlot: number } | null;
  readonly onHoverRow?: (target: HTMLElement) => void;
  readonly onSelect: () => void;
  readonly onSelectParentCommit?: (parentHash: string) => void;
}

const GitHistoryRow = React.memo(function GitHistoryRow({
  root,
  commit,
  layout,
  graphWidth,
  rowHeight,
  selected,
  mode,
  localIncomingColorSlot = null,
  localPassThrough = null,
  onHoverRow,
  onSelect,
  onSelectParentCommit,
}: GitHistoryRowProps) {
  const { t, locale } = useAppTranslation('rightSide');
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const anchorOffsetXRef = React.useRef<number | null>(null);
  const [hoverOpen, setHoverOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);

  const hoverCountRef = React.useRef(false);
  const menuCountRef = React.useRef(false);

  const recordPointerOffset = React.useCallback((clientX: number | undefined) => {
    const el = rowRef.current;
    if (!el || typeof clientX !== 'number' || !Number.isFinite(clientX)) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    anchorOffsetXRef.current = Math.max(12, Math.min(rect.width - 12, clientX - rect.left));
  }, []);

  const virtualAnchor = React.useMemo(
    () => ({
      getBoundingClientRect: () => {
        const el = rowRef.current;
        if (!el) return new DOMRect(0, 0, 0, 0);
        const rect = el.getBoundingClientRect();
        const offsetX = anchorOffsetXRef.current;
        if (mode === 'compact' || offsetX === null) {
          return rect;
        }
        const x = Math.max(rect.left + 12, Math.min(rect.right - 12, rect.left + offsetX));
        return new DOMRect(x, rect.top, 0, rect.height);
      },
    }),
    [mode],
  );

  const syncCount = React.useCallback((ref: React.MutableRefObject<boolean>, open: boolean) => {
    if (ref.current !== open) {
      ref.current = open;
      useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
    }
  }, []);

  const handleHoverOpenChange = React.useCallback(
    (open: boolean) => {
      const next = open && !menuOpen;
      setHoverOpen(next);
      syncCount(hoverCountRef, next);
    },
    [menuOpen, syncCount],
  );

  const handleMenuOpenChange = React.useCallback(
    (open: boolean) => {
      setMenuOpen(open);
      syncCount(menuCountRef, open);
      if (open) {
        setHoverOpen(false);
        syncCount(hoverCountRef, false);
      }
    },
    [syncCount],
  );

  React.useEffect(() => {
    return () => {
      syncCount(hoverCountRef, false);
      syncCount(menuCountRef, false);
    };
  }, [syncCount]);

  const shortHash = commit.shortHash || commit.hash.slice(0, 7);
  const relativeTime = formatRelativeTime(commit.authorTimeUnix, locale);
  const floatingSide = mode === 'compact' ? 'left' : 'bottom';
  const floatingAlign = mode === 'compact' ? 'start' : 'center';

  return (
    <ContextMenu.Root onOpenChange={handleMenuOpenChange}>
      <PreviewCard.Root
        open={menuOpen ? false : hoverOpen}
        onOpenChange={handleHoverOpenChange}
      >
        <PreviewCard.Trigger
          delay={HOVER_PREVIEW_OPEN_DELAY_MS}
          closeDelay={HOVER_PREVIEW_CLOSE_DELAY_MS}
          render={
            <ContextMenu.Trigger
              render={
                <div
                  ref={rowRef}
                  role="button"
                  tabIndex={0}
                  data-slot="git-history-row"
                  data-row-mode={mode}
                  data-commit-hash={commit.hash}
                  data-lane={layout.lane}
                  data-is-head={commit.isHead ? 'true' : undefined}
                  data-is-merge={layout.isMerge ? 'true' : undefined}
                  data-truncated-parent={layout.isTruncatedParent ? 'true' : undefined}
                  aria-pressed={selected}
                  onPointerEnter={(event) => {
                    onHoverRow?.(event.currentTarget);
                    if (!hoverOpen) {
                      recordPointerOffset(event.clientX);
                    }
                  }}
                  onPointerMove={(event) => {
                    if (!hoverOpen) {
                      recordPointerOffset(event.clientX);
                    }
                  }}
                  onContextMenu={(event) => recordPointerOffset(event.clientX)}
                  onClick={() => {
                    setHoverOpen(false);
                    syncCount(hoverCountRef, false);
                    onSelect();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setHoverOpen(false);
                      syncCount(hoverCountRef, false);
                      onSelect();
                    }
                  }}
                  className={cn(
                    GIT_TIMELINE_ROW_BASE_CLASS,
                    selected && 'bg-emphasis/12 text-foreground',
                  )}
                />
              }
            />
          }
        >
          {mode === 'split' ? (
            <>
              {/* 左侧信息表单元格（已按需求反向排列）：时间 · 作者 · 提交信息 · 分支/标签 */}
              <div
                data-slot="git-history-row-info"
                className="flex min-w-0 flex-1 items-center gap-2.5 px-3"
              >
                <span className="w-[64px] shrink-0 truncate text-[11px] leading-tight tabular-nums text-muted-foreground">
                  {relativeTime || '—'}
                </span>
                <span
                  className="w-[100px] shrink-0 truncate text-[11px] leading-tight text-muted-foreground select-text"
                  title={commit.authorName}
                >
                  {commit.authorName || '—'}
                </span>
                <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 leading-tight">
                  <span
                    className={cn(
                      'min-w-0 truncate text-right text-[12px] leading-tight select-text',
                      selected || commit.isHead ? 'font-medium text-foreground' : 'text-foreground/92',
                    )}
                    title={commit.subject}
                  >
                    {commit.subject || t('git.history.noSubject')}
                  </span>
                  <CommitRefBadges refs={commit.refs} maxBadgeWidthClass="max-w-[120px]" />
                </div>
              </div>

              {/* 右侧镜像泳道单元格：仅提交图 SVG + 等宽短哈希 */}
              <div
                data-slot="git-history-row-graph"
                className="flex w-[280px] shrink-0 items-center justify-between gap-2 border-l border-border/50 px-2"
              >
                <div className="min-w-0 flex-1 overflow-hidden">
                  <CommitGraphSvg
                    layout={layout}
                    width={graphWidth}
                    rowHeight={rowHeight}
                    isHead={commit.isHead}
                    localIncomingColorSlot={localIncomingColorSlot}
                    localPassThrough={localPassThrough}
                  />
                </div>
                <span className="w-[64px] shrink-0 text-right font-mono text-[11px] leading-tight tabular-nums text-foreground/80 select-text">
                  {shortHash}
                </span>
              </div>
            </>
          ) : (
            <GitTimelineCompactRowContent
              graph={
                <CommitGraphSvg
                  layout={layout}
                  width={graphWidth}
                  rowHeight={rowHeight}
                  isHead={commit.isHead}
                  localIncomingColorSlot={localIncomingColorSlot}
                  localPassThrough={localPassThrough}
                />
              }
              leadingBadges={<CommitRefBadges refs={commit.refs} maxBadgeWidthClass="max-w-[92px]" />}
              title={commit.subject || t('git.history.noSubject')}
              titleTooltip={commit.subject}
              emphasized={selected || commit.isHead}
              selectableTitle
              meta={
                <>
                  <span className="shrink-0 font-mono tabular-nums text-foreground/75 select-text">
                    {shortHash}
                  </span>
                  {commit.authorName ? (
                    <>
                      <span aria-hidden="true" className="opacity-50">·</span>
                      <span className="min-w-0 truncate select-text">{commit.authorName}</span>
                    </>
                  ) : null}
                  {relativeTime ? (
                    <>
                      <span aria-hidden="true" className="opacity-50">·</span>
                      <span className="shrink-0 tabular-nums">{relativeTime}</span>
                    </>
                  ) : null}
                </>
              }
            />
          )}
        </PreviewCard.Trigger>

        <PreviewCard.Portal>
          <PreviewCard.Positioner
            anchor={virtualAnchor}
            positionMethod="fixed"
            side={floatingSide}
            align={floatingAlign}
            sideOffset={6}
            collisionPadding={10}
            className="z-[var(--z-popover)] outline-none"
          >
            <PreviewCard.Popup
              data-slot="git-commit-hover-popup"
              className="popover-glass verdor-baseui-popup overflow-hidden rounded-xl border border-border shadow-[var(--shadow-popover)] outline-none select-none"
            >
              <GitCommitInfoCard
                embedded
                root={root}
                commitHash={commit.hash}
                summaryHint={commit}
                onClose={() => handleHoverOpenChange(false)}
                onSelectParentCommit={(parentHash) => {
                  handleHoverOpenChange(false);
                  onSelectParentCommit?.(parentHash);
                }}
                onQuoteToComposer={appendCommitReferenceToComposerDraft}
              />
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>

      <ContextMenu.Portal>
        <ContextMenu.Positioner
          sideOffset={4}
          collisionPadding={10}
          className="z-[var(--z-popover)] outline-none"
        >
          <ContextMenu.Popup
            data-slot="git-history-context-menu"
            className="popover-glass verdor-baseui-popup min-w-[168px] rounded-lg border border-border p-1 text-[12px] text-popover-foreground shadow-[var(--shadow-menu)] outline-none select-none"
          >
            <ContextMenu.Item
              onClick={onSelect}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <Info className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <span>
                {mode === 'compact' ? t('git.history.expandHistoryView') : t('git.history.selectThisCommit')}
              </span>
            </ContextMenu.Item>
            <ContextMenu.Item
              onClick={() => {
                void copyTextSafe(commit.hash).then((ok) => {
                  if (ok) useUiStore.getState().pushToast(t('git.history.copiedHashToast'));
                });
              }}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('git.history.copyFullHash')}</span>
            </ContextMenu.Item>
            <ContextMenu.Item
              onClick={() => {
                void copyTextSafe(commit.subject).then((ok) => {
                  if (ok) useUiStore.getState().pushToast(t('git.history.copiedMessageToast'));
                });
              }}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('git.history.copyMessage')}</span>
            </ContextMenu.Item>
            <ContextMenu.Separator className="my-1 h-px bg-border/80" />
            <ContextMenu.Item
              onClick={() => appendCommitReferenceToComposerDraft(commit)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <MessageSquarePlus className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('git.history.quoteToChat')}</span>
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});

// ==============================
// 导出提交历史主视图组件
// ==============================

/**
 * `[Renderer]` Git 只读提交历史视图组件。
 *
 * @param props - 组件属性 {@link GitHistoryViewProps}
 * @returns 紧凑镜像双栏或单列的提交历史视图（行内锚定 Hover 预览与点击 Popover）
 */
export const GitHistoryView: React.FC<GitHistoryViewProps> = ({
  root,
  mounts,
  showMountSwitcher,
  focusedMountId,
  activeHistoryRoot,
  selectedCommit,
  infoCardOpen = false,
  isMobileViewport = false,
  mode = 'compact',
  splitHeader,
  onExpandSplit,
  scrollToCommitRequest,
  onSelectMount,
  onSelectCommit,
  onSelectParentCommit,
  onInspectLocalChanges,
  onCloseInfoCard,
  className,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const isSplit = mode === 'split';
  const rowHeight = isSplit ? SPLIT_ROW_HEIGHT : COMPACT_ROW_HEIGHT;
  const safeActiveRoot = sanitizeWorkspaceRpcRoot(activeHistoryRoot || root);
  const gitStatusByRoot = useWorkspaceStore((state) => state.gitStatusByRoot);
  const gitStatusRoot = useWorkspaceStore((state) => state.gitStatusRoot);
  const fallbackGitStatus = useWorkspaceStore((state) => state.gitStatus);
  const historyByRoot = useWorkspaceStore((state) => state.historyByRoot);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const bucket = safeActiveRoot ? (historyByRoot[safeActiveRoot] ?? EMPTY_BUCKET) : EMPTY_BUCKET;
  const activeGitStatus = safeActiveRoot
    ? (gitStatusByRoot[safeActiveRoot] ??
        (gitStatusRoot === safeActiveRoot ? fallbackGitStatus : null))
    : null;

  const { disabledMountIds, nonGitMountIds } = React.useMemo(
    () => resolveHistoryMountAvailability(mounts, gitStatusByRoot, historyByRoot),
    [gitStatusByRoot, historyByRoot, mounts],
  );

  const [refMenuOpen, setRefMenuOpen] = React.useState(false);
  const refMenuOpenRef = React.useRef(false);
  const [searchInput, setSearchInput] = React.useState(bucket.searchQuery);
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadMoreTriggeredKeyRef = React.useRef<string>('');
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const historyHoverPlate = useHoverPlate({ coalesce: true });

  React.useEffect(() => {
    historyHoverPlate.hide();
  }, [
    bucket.commits.length,
    bucket.refFilter,
    bucket.searchQuery,
    bucket.sortOrder,
    historyHoverPlate.hide,
    mode,
    safeActiveRoot,
  ]);

  const handleRefMenuOpenChange = React.useCallback((open: boolean) => {
    setRefMenuOpen(open);
    if (refMenuOpenRef.current !== open) {
      refMenuOpenRef.current = open;
      useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (refMenuOpenRef.current) {
        refMenuOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // 切换活跃历史根时立即重置本地搜索草稿并清理未触发防抖，防止跨仓误查询。
  React.useEffect(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const curBucket = safeActiveRoot
      ? useWorkspaceStore.getState().historyByRoot[safeActiveRoot]
      : undefined;
    setSearchInput(curBucket?.searchQuery ?? '');
    loadMoreTriggeredKeyRef.current = '';
  }, [safeActiveRoot]);

  // 进入、切换仓库根或应用窗口回到前台时自动开启文件监听并静默同步本地 HEAD 状态与最新提交历史，无需手动刷新。
  const prevWindowVisibleRef = React.useRef(isWindowVisible);
  React.useEffect(() => {
    if (!safeActiveRoot) return;
    const store = useWorkspaceStore.getState();
    store.ensureWorkspaceWatch(safeActiveRoot);
    void store.loadWorkspaceGit(safeActiveRoot, {
      silent: true,
      background: safeActiveRoot !== sanitizeWorkspaceRpcRoot(root),
    });
    void store.loadGitHistory(safeActiveRoot, { forceRefresh: true, silent: true });
  }, [root, safeActiveRoot]);

  React.useEffect(() => {
    const wasVisible = prevWindowVisibleRef.current;
    prevWindowVisibleRef.current = isWindowVisible;
    if (!wasVisible && isWindowVisible && safeActiveRoot) {
      const store = useWorkspaceStore.getState();
      void store.loadWorkspaceGit(safeActiveRoot, {
        silent: true,
        background: safeActiveRoot !== sanitizeWorkspaceRpcRoot(root),
      });
      void store.loadGitHistory(safeActiveRoot, { forceRefresh: true, silent: true });
    }
  }, [isWindowVisible, root, safeActiveRoot]);

  const handleSearchChange = (nextValue: string) => {
    setSearchInput(nextValue);
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
    }
    const targetRoot = safeActiveRoot;
    if (!targetRoot) return;
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void useWorkspaceStore.getState().setGitHistoryQuery(targetRoot, {
        searchQuery: nextValue,
      });
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleClearSearch = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSearchInput('');
    if (!safeActiveRoot) return;
    void useWorkspaceStore.getState().setGitHistoryQuery(safeActiveRoot, {
      searchQuery: '',
    });
  };

  const handleSelectRefFilter = (fullRef: string) => {
    handleRefMenuOpenChange(false);
    if (!safeActiveRoot) return;
    void useWorkspaceStore.getState().setGitHistoryQuery(safeActiveRoot, {
      refFilter: fullRef,
    });
  };

  const handleChangeSort = (sortOrder: 'topo' | 'date') => {
    if (!safeActiveRoot || bucket.sortOrder === sortOrder) return;
    void useWorkspaceStore.getState().setGitHistoryQuery(safeActiveRoot, {
      sortOrder,
    });
  };

  const handleRefresh = () => {
    if (!safeActiveRoot) return;
    loadMoreTriggeredKeyRef.current = '';
    void useWorkspaceStore.getState().loadGitHistory(safeActiveRoot, {
      forceRefresh: true,
    });
  };

  const groupedRefs = React.useMemo(() => {
    const local: GitRefDecoration__Output[] = [];
    const remote: GitRefDecoration__Output[] = [];
    const tags: GitRefDecoration__Output[] = [];
    for (const ref of bucket.availableRefs) {
      const kind = classifyRefKind(ref);
      if (kind === 'head') continue;
      if (kind === 'remote') remote.push(ref);
      else if (kind === 'tag') tags.push(ref);
      else local.push(ref);
    }
    return { local, remote, tags };
  }, [bucket.availableRefs]);

  const namedCurrentBranch = React.useMemo(() => {
    const raw = activeGitStatus?.branch?.trim() ?? '';
    return raw && raw !== 'HEAD' ? raw : '';
  }, [activeGitStatus?.branch]);

  const activeRefLabel = React.useMemo(() => {
    if (!bucket.refFilter) return t('git.history.allBranches');
    if (bucket.refFilter === 'HEAD') {
      return namedCurrentBranch
        ? t('git.history.currentHeadBranch', { branch: namedCurrentBranch })
        : t('git.history.currentHead');
    }
    const matched = bucket.availableRefs.find((r) => r.fullRef === bucket.refFilter);
    return matched?.name || bucket.refFilter.replace(/^refs\/(heads|remotes|tags)\//, '');
  }, [bucket.availableRefs, bucket.refFilter, namedCurrentBranch, t]);

  // 实时汇总本地 HEAD 之上的工作区未提交变更（直接订阅 gitStatus，随本地编辑/提交自动联动）。
  const localChangesSummary = React.useMemo<LocalChangesSummary | null>(() => {
    if (!activeGitStatus?.isGitRepo) return null;
    const changes = splitGitChanges(activeGitStatus.changes ?? []);
    if (changes.length === 0) return null;
    let additions = 0;
    let deletions = 0;
    for (const item of changes) {
      additions += item.additions ?? 0;
      deletions += item.deletions ?? 0;
    }
    return {
      fileCount: changes.length,
      additions,
      deletions,
      branch: activeGitStatus.branch || '',
    };
  }, [activeGitStatus]);

  const refFilterIncludesHead = React.useMemo(() => {
    if (!bucket.refFilter || bucket.refFilter === 'HEAD') return true;
    if (!namedCurrentBranch) return false;
    return (
      bucket.refFilter === namedCurrentBranch ||
      bucket.refFilter === `refs/heads/${namedCurrentBranch}`
    );
  }, [bucket.refFilter, namedCurrentBranch]);

  const showLocalChangesRow = Boolean(
    localChangesSummary && !bucket.searchQuery.trim() && refFilterIncludesHead,
  );

  const headGraphPlacement = React.useMemo(() => {
    const headIdx = bucket.commits.findIndex((c) => c.isHead);
    const headLayout = headIdx >= 0 ? bucket.layouts[headIdx] : bucket.layouts[0];
    return {
      headIndex: headIdx,
      lane: headLayout?.lane ?? 0,
      colorSlot: headLayout?.colorSlot ?? 0,
    };
  }, [bucket.commits, bucket.layouts]);

  const lastHandledScrollNonceRef = React.useRef<number | null>(null);
  const prevCommitsLenRef = React.useRef<number>(bucket.commits.length);
  React.useEffect(() => {
    lastHandledScrollNonceRef.current = null;
  }, [safeActiveRoot]);
  // 筛选/排序/HEAD 重置导致列表回到首页或变短时，清空分页防重入键防止死锁在 80 条。
  React.useEffect(() => {
    if (bucket.commits.length < prevCommitsLenRef.current) {
      loadMoreTriggeredKeyRef.current = '';
    }
    prevCommitsLenRef.current = bucket.commits.length;
  }, [bucket.commits.length]);
  React.useEffect(() => {
    loadMoreTriggeredKeyRef.current = '';
  }, [bucket.headCommit, bucket.refFilter, bucket.searchQuery, bucket.sortOrder]);

  const maxLaneSeen = React.useMemo(() => {
    let max = showLocalChangesRow ? headGraphPlacement.lane : 0;
    for (const layout of bucket.layouts) {
      if (layout.maxLane > max) max = layout.maxLane;
    }
    return max;
  }, [bucket.layouts, headGraphPlacement.lane, showLocalChangesRow]);

  const graphWidth =
    (Math.min(Math.max(maxLaneSeen, 0), MAX_RENDERED_LANES - 1) + 1) * LANE_WIDTH + 8;

  const totalRowCount = (showLocalChangesRow ? 1 : 0) + bucket.commits.length;

  const virtualizer = useVirtualizer({
    count: totalRowCount,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    initialRect: { width: isSplit ? 880 : 320, height: 520 },
    getItemKey: (index) => {
      if (showLocalChangesRow && index === 0) return '__local_head_changes__';
      const commitIdx = showLocalChangesRow ? index - 1 : index;
      return bucket.commits[commitIdx]?.hash ?? index;
    },
  });

  // 切换展开/折叠模式时同步重新测量虚拟列表行高（28px ↔ 44px）。
  React.useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  const virtualItems = virtualizer.getVirtualItems();
  const lastVirtualIndex =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : -1;
  const lastCommitVirtualIndex = showLocalChangesRow ? lastVirtualIndex - 1 : lastVirtualIndex;

  // 距末尾 <= 15 行时防重入触发下一页加载（键含 headCommit/筛选/nextSkip，自动刷新回首页绝不死锁）。
  React.useEffect(() => {
    if (
      !safeActiveRoot ||
      !bucket.hasMore ||
      bucket.loading ||
      bucket.loadingMore ||
      bucket.unimplemented ||
      bucket.commits.length === 0 ||
      lastCommitVirtualIndex < 0
    ) {
      return;
    }
    if (lastCommitVirtualIndex >= bucket.commits.length - LOAD_MORE_THRESHOLD) {
      const triggerKey = `${safeActiveRoot}::${bucket.headCommit}::${bucket.refFilter}::${bucket.searchQuery}::${bucket.sortOrder}::${bucket.nextSkip}::${bucket.commits.length}`;
      if (loadMoreTriggeredKeyRef.current === triggerKey) return;
      loadMoreTriggeredKeyRef.current = triggerKey;
      void useWorkspaceStore.getState().loadMoreGitHistory(safeActiveRoot);
    }
  }, [
    bucket.commits.length,
    bucket.hasMore,
    bucket.headCommit,
    bucket.loading,
    bucket.loadingMore,
    bucket.nextSkip,
    bucket.refFilter,
    bucket.searchQuery,
    bucket.sortOrder,
    bucket.unimplemented,
    lastCommitVirtualIndex,
    safeActiveRoot,
  ]);

  // 外部提交定位请求按 nonce 单次消费，翻页/静默刷新/本地工作区变脏时绝不重复将用户拉回旧提交。
  React.useEffect(() => {
    if (!scrollToCommitRequest?.hash) return;
    if (lastHandledScrollNonceRef.current === scrollToCommitRequest.nonce) return;
    const targetIdx = bucket.commits.findIndex((c) => c.hash === scrollToCommitRequest.hash);
    if (targetIdx >= 0) {
      lastHandledScrollNonceRef.current = scrollToCommitRequest.nonce;
      virtualizer.scrollToIndex(targetIdx + (showLocalChangesRow ? 1 : 0), { align: 'center' });
    }
  }, [bucket.commits, scrollToCommitRequest, showLocalChangesRow, virtualizer]);

  const noAvailableRepo = mounts.length > 0 && !safeActiveRoot;
  const selectedCommitMatchesRoot = Boolean(
    selectedCommit &&
      safeActiveRoot &&
      sanitizeWorkspaceRpcRoot(selectedCommit.root) === safeActiveRoot,
  );
  const selectedCommitSummaryHint = React.useMemo<GitCommitSummary__Output | null>(() => {
    if (!selectedCommitMatchesRoot || !selectedCommit) return null;
    return bucket.commits.find((item) => item.hash === selectedCommit.hash) ?? null;
  }, [bucket.commits, selectedCommit, selectedCommitMatchesRoot]);
  const showMobileDialog = Boolean(
    isMobileViewport && infoCardOpen && selectedCommitMatchesRoot && selectedCommit && onCloseInfoCard,
  );

  const filterControls = (
    <div className="flex min-w-0 items-center gap-1.5">
      <Popover.Root open={refMenuOpen} onOpenChange={handleRefMenuOpenChange}>
        <Popover.Trigger
          render={
            <button
              type="button"
              data-slot="git-history-ref-filter-trigger"
              aria-label={t('git.history.filterRefAria')}
              title={bucket.refFilter || t('git.history.allBranches')}
              className={cn(
                'inline-flex h-6 min-w-0 cursor-pointer items-center justify-between gap-1 rounded-md border border-border/80 bg-background px-1.5 text-[11px] text-foreground tx-fast hover:bg-accent',
                isSplit ? 'max-w-[196px] flex-1' : 'flex-1',
              )}
            />
          }
        >
          <span className="flex min-w-0 items-center gap-1">
            <GitBranch className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate font-mono">{activeRefLabel}</span>
          </span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className="z-[var(--z-popover)] outline-none"
          >
            <Popover.Popup
              data-slot="git-history-ref-filter-menu"
              role="listbox"
              aria-label={t('git.history.selectRefAria')}
              className="popover-glass verdor-baseui-popup max-h-[300px] w-[224px] overflow-y-auto rounded-xl border border-border p-1 text-[11.5px] text-popover-foreground shadow-[var(--shadow-popover)] outline-none select-none"
            >
              <button
                type="button"
                role="option"
                aria-selected={!bucket.refFilter}
                onClick={() => handleSelectRefFilter('')}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast hover:bg-accent',
                  !bucket.refFilter && 'bg-emphasis/10 font-medium text-emphasis',
                )}
              >
                <span className="truncate">{t('git.history.allBranches')}</span>
                {!bucket.refFilter ? <Check className="size-3 shrink-0" strokeWidth={2} /> : null}
              </button>
              <button
                type="button"
                role="option"
                data-slot="git-history-ref-head-option"
                aria-selected={bucket.refFilter === 'HEAD'}
                onClick={() => handleSelectRefFilter('HEAD')}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast hover:bg-accent',
                  bucket.refFilter === 'HEAD' && 'bg-emphasis/10 font-medium text-emphasis',
                )}
              >
                <span className="truncate font-mono">
                  {namedCurrentBranch
                    ? t('git.history.currentHeadBranch', { branch: namedCurrentBranch })
                    : t('git.history.currentHead')}
                </span>
                {bucket.refFilter === 'HEAD' ? (
                  <Check className="size-3 shrink-0" strokeWidth={2} />
                ) : null}
              </button>

              {groupedRefs.local.length > 0 ? (
                <div className="mt-1">
                  <div className="px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t('git.history.localBranches')}
                  </div>
                  {groupedRefs.local.map((ref) => {
                    const selected = bucket.refFilter === ref.fullRef;
                    return (
                      <button
                        key={ref.fullRef}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        title={ref.fullRef}
                        onClick={() => handleSelectRefFilter(ref.fullRef)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left tx-fast hover:bg-accent',
                          selected && 'bg-emphasis/10 font-medium text-emphasis',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <GitBranch className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                          <span className="truncate font-mono">{ref.name || ref.fullRef}</span>
                        </span>
                        {selected ? <Check className="size-3 shrink-0" strokeWidth={2} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {groupedRefs.remote.length > 0 ? (
                <div className="mt-1">
                  <div className="px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t('git.history.remoteBranches')}
                  </div>
                  {groupedRefs.remote.map((ref) => {
                    const selected = bucket.refFilter === ref.fullRef;
                    return (
                      <button
                        key={ref.fullRef}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        title={ref.fullRef}
                        onClick={() => handleSelectRefFilter(ref.fullRef)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left tx-fast hover:bg-accent',
                          selected && 'bg-emphasis/10 font-medium text-emphasis',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <GitBranch className="size-3 shrink-0 text-muted-foreground/75" strokeWidth={1.75} aria-hidden="true" />
                          <span className="truncate font-mono">{ref.name || ref.fullRef}</span>
                        </span>
                        {selected ? <Check className="size-3 shrink-0" strokeWidth={2} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {groupedRefs.tags.length > 0 ? (
                <div className="mt-1">
                  <div className="px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t('git.history.tags')}
                  </div>
                  {groupedRefs.tags.map((ref) => {
                    const selected = bucket.refFilter === ref.fullRef;
                    return (
                      <button
                        key={ref.fullRef}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        title={ref.fullRef}
                        onClick={() => handleSelectRefFilter(ref.fullRef)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left tx-fast hover:bg-accent',
                          selected && 'bg-emphasis/10 font-medium text-emphasis',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Tag className="size-3 shrink-0 text-[var(--verdor-amber)]" strokeWidth={1.75} aria-hidden="true" />
                          <span className="truncate font-mono">{ref.name || ref.fullRef}</span>
                        </span>
                        {selected ? <Check className="size-3 shrink-0" strokeWidth={2} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      <div
        role="group"
        aria-label={t('git.history.sortOrderAria')}
        className="inline-flex h-6 shrink-0 items-center rounded-md bg-muted/65 p-0.5 text-[10.5px]"
      >
        <button
          type="button"
          data-slot="git-history-sort-topo"
          aria-pressed={bucket.sortOrder === 'topo'}
          onClick={() => handleChangeSort('topo')}
          className={cn(
            'h-5 cursor-pointer rounded-sm px-1.5 font-medium tx-fast',
            bucket.sortOrder === 'topo'
              ? 'bg-card text-foreground shadow-2xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t('git.history.topoOrder')}
        </button>
        <button
          type="button"
          data-slot="git-history-sort-date"
          aria-pressed={bucket.sortOrder === 'date'}
          onClick={() => handleChangeSort('date')}
          className={cn(
            'h-5 cursor-pointer rounded-sm px-1.5 font-medium tx-fast',
            bucket.sortOrder === 'date'
              ? 'bg-card text-foreground shadow-2xs'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t('git.history.dateOrder')}
        </button>
      </div>

      {!isSplit && onExpandSplit ? (
        <button
          type="button"
          data-slot="git-history-expand-split"
          aria-label={t('git.history.expandSplitHistory')}
          title={t('git.history.expandSplitHistory')}
          onClick={onExpandSplit}
          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
        >
          <ChevronsLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );

  const searchBox = (
    <GitTimelineSearchInput
      value={searchInput}
      onChange={handleSearchChange}
      onClear={handleClearSearch}
      placeholder={t('git.history.searchPlaceholder')}
      ariaLabel={t('git.history.searchAria')}
      clearLabel={t('common:actions.clearSearch')}
      inputDataSlot="git-history-search-input"
      clearDataSlot="git-history-search-clear"
    />
  );

  return (
    <div
      data-slot="git-history-view"
      data-history-mode={mode}
      data-row-height={rowHeight}
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-hidden select-none',
        className,
      )}
    >
      {/* 顶部控制带：宽屏镜像态将左右顶栏置于同一 Flex 行与底线内，保证 100% 持平 */}
      {isSplit ? (
        <div
          data-slot="git-history-split-header"
          className="flex shrink-0 items-stretch border-b border-border bg-card"
        >
          <div
            data-slot="git-history-toolbar"
            className="flex min-w-0 flex-1 flex-col justify-between gap-1 px-3 py-1"
          >
            {showMountSwitcher && mounts.length >= 2 ? (
              <MountRepoSwitcher
                mounts={mounts}
                activeMountId={focusedMountId}
                disabledMountIds={disabledMountIds}
                nonGitMountIds={nonGitMountIds}
                onSelectMount={onSelectMount}
                className="border-b-0 px-0 py-0"
              />
            ) : null}
            <div className="flex min-w-0 items-center justify-between gap-2">
              {filterControls}
              {splitHeader?.worktreeLabel && splitHeader.onExitWorktree ? (
                <div className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/70 bg-muted/45 px-2 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="max-w-[140px] truncate">{splitHeader.worktreeLabel}</span>
                  <button
                    type="button"
                    onClick={splitHeader.onExitWorktree}
                    className="cursor-pointer font-medium text-foreground hover:text-emphasis"
                  >
                    {t('git.pane.backToMainRepo')}
                  </button>
                </div>
              ) : null}
            </div>
            <div className="flex min-w-0 items-center gap-2">{searchBox}</div>
          </div>

          {splitHeader ? (
            <div
              data-slot="git-history-split-right-header"
              className="flex w-[280px] shrink-0 flex-col justify-between gap-1 border-l border-border px-2 py-1"
            >
              <div className="flex h-6 items-center gap-1.5 text-xs">
                <GitBranch className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]"
                  title={splitHeader.branchTitle}
                >
                  {splitHeader.branchLabel}
                </span>
                {splitHeader.ahead > 0 || splitHeader.behind > 0 ? (
                  <StatusMicroBadge
                    tone={splitHeader.ahead > 0 ? 'primary' : 'amber'}
                    className="font-mono tabular"
                  >
                    {splitHeader.ahead > 0 ? `↑${splitHeader.ahead}` : ''}
                    {splitHeader.ahead > 0 && splitHeader.behind > 0 ? ' ' : ''}
                    {splitHeader.behind > 0 ? `↓${splitHeader.behind}` : ''}
                  </StatusMicroBadge>
                ) : null}
                {splitHeader.onCollapseSplit ? (
                  <button
                    type="button"
                    data-slot="git-history-collapse-split"
                    aria-label={t('git.history.collapseSplitView')}
                    title={t('git.history.collapseSplitView')}
                    onClick={splitHeader.onCollapseSplit}
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <ChevronsRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <nav aria-label={t('git.pane.subViewAria')} className="shrink-0">
                <SegmentedControl
                  role="group"
                  layout="grid"
                  ariaLabel={t('git.pane.subViewAria')}
                  value={splitHeader.subView}
                  onChange={splitHeader.onChangeSubView}
                  className={cn(
                    splitHeader.tabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3',
                    'gap-0.5 bg-muted/60 text-xs',
                  )}
                  itemClassName="h-6 min-h-0 px-1.5 py-0 text-[11.5px] font-medium"
                  options={splitHeader.tabs.map(([id, label]) => ({
                    value: id,
                    label,
                  }))}
                />
              </nav>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          {showMountSwitcher && mounts.length >= 2 ? (
            <MountRepoSwitcher
              mounts={mounts}
              activeMountId={focusedMountId}
              disabledMountIds={disabledMountIds}
              nonGitMountIds={nonGitMountIds}
              onSelectMount={onSelectMount}
            />
          ) : null}
          {!noAvailableRepo ? (
            <div
              data-slot="git-history-toolbar"
              className="flex shrink-0 flex-col gap-1 border-b border-border/70 px-2 py-1"
            >
              {filterControls}
              {searchBox}
            </div>
          ) : null}
        </>
      )}

      {noAvailableRepo ? (
        <div
          data-slot="git-history-no-available-repo"
          className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
        >
          <GitCommitHorizontal className="size-5 opacity-60" strokeWidth={1.75} aria-hidden="true" />
          <p>{t('git.history.noGitRepos')}</p>
        </div>
      ) : (
        <>
          {/* 顶部全宽状态条（历史已自动静默刷新，不再弹人工刷新横幅） */}
          {bucket.isShallow && bucket.commits.length > 0 ? (
            <div
              data-slot="git-history-shallow-banner"
              className="shrink-0 border-b border-border/60 bg-muted/40 px-3 py-0.5 text-[10.5px] text-muted-foreground"
            >
              {t('git.history.fetchedOnlyNotice')}
            </div>
          ) : null}

          {/* 镜像双栏共享列头行（左表反向：时间 · 作者 · 提交信息 / 分支） */}
          {isSplit ? (
            <div
              data-slot="git-history-column-header"
              className="flex h-6 shrink-0 items-stretch border-b border-border/70 bg-muted/25 text-[10.5px] font-medium text-muted-foreground select-none"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5 px-3">
                <span className="w-[64px] shrink-0 truncate">{t('git.history.colTime')}</span>
                <span className="w-[100px] shrink-0 truncate">{t('git.history.colAuthor')}</span>
                <span className="min-w-0 flex-1 truncate text-right">{t('git.history.colSubjectRefs')}</span>
              </div>
              <div className="flex w-[280px] shrink-0 items-center justify-between gap-2 border-l border-border/60 px-2">
                <span className="min-w-0 flex-1 truncate">{t('git.history.colGraph')}</span>
                <span className="w-[64px] shrink-0 truncate text-right">{t('git.history.colHash')}</span>
              </div>
            </div>
          ) : null}

          {/* 主体列表与降级空态 */}
          {bucket.unimplemented ? (
            <div
              data-slot="git-history-unimplemented"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
            >
              <GitCommitHorizontal className="size-5 opacity-60" strokeWidth={1.75} aria-hidden="true" />
              <p>{t('git.history.unimplemented')}</p>
            </div>
          ) : !bucket.isGitRepo ? (
            <div
              data-slot="git-history-non-repo"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
            >
              <GitCommitHorizontal className="size-5 opacity-60" strokeWidth={1.75} aria-hidden="true" />
              <p>{t('git.empty.nonRepo')}</p>
            </div>
          ) : bucket.loading && bucket.commits.length === 0 ? (
            <div
              data-slot="git-history-loading"
              role="status"
              aria-live="polite"
              className="flex flex-1 items-center justify-center px-4 py-8 text-xs text-muted-foreground"
            >
              {t('git.history.loadingHistory')}
            </div>
          ) : bucket.error && bucket.commits.length === 0 ? (
            <div
              data-slot="git-history-error"
              role="alert"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
            >
              <p className="text-foreground">{t('git.history.loadFailed')}</p>
              <p className="max-w-[240px] text-[11px]">{bucket.error}</p>
              <button
                type="button"
                onClick={handleRefresh}
                className="mt-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[11.5px] text-foreground tx-fast hover:bg-accent"
              >
                <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('common:actions.retry')}</span>
              </button>
            </div>
          ) : totalRowCount === 0 ? (
            <div
              data-slot="git-history-empty"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
            >
              <GitCommitHorizontal className="size-5 opacity-60" strokeWidth={1.75} aria-hidden="true" />
              <p>
                {bucket.searchQuery || bucket.refFilter
                  ? t('git.history.noMatchingCommits')
                  : t('git.history.noCommitsYet')}
              </p>
            </div>
          ) : (
            <div
              ref={scrollContainerRef}
              onMouseLeave={historyHoverPlate.hide}
              data-slot="git-history-scroll"
              aria-label={t('git.history.listAria')}
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
            >
              <div
                ref={historyHoverPlate.containerRef}
                style={{
                  height: `${virtualizer.getTotalSize()}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
                <div
                  ref={historyHoverPlate.plateRef}
                  data-slot="git-history-hover-plate"
                  aria-hidden="true"
                  className={GIT_TIMELINE_HOVER_PLATE_CLASS}
                />
                {virtualItems.map((virtualRow) => {
                  if (showLocalChangesRow && virtualRow.index === 0 && localChangesSummary) {
                    return (
                      <div
                        key={virtualRow.key}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${rowHeight}px`,
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      >
                        <GitHistoryLocalRow
                          summary={localChangesSummary}
                          headLane={headGraphPlacement.lane}
                          headColorSlot={headGraphPlacement.colorSlot}
                          hasCommitsBelow={headGraphPlacement.headIndex >= 0}
                          graphWidth={graphWidth}
                          rowHeight={rowHeight}
                          mode={mode}
                          onHoverRow={historyHoverPlate.moveTo}
                          onInspect={
                            onInspectLocalChanges
                              ? () => onInspectLocalChanges(safeActiveRoot)
                              : undefined
                          }
                        />
                      </div>
                    );
                  }
                  const commitIndex = showLocalChangesRow ? virtualRow.index - 1 : virtualRow.index;
                  const commit = bucket.commits[commitIndex];
                  const layout = bucket.layouts[commitIndex];
                  if (!commit || !layout) return null;
                  const isSelected = Boolean(
                    selectedCommit &&
                      sanitizeWorkspaceRpcRoot(selectedCommit.root) === safeActiveRoot &&
                      selectedCommit.hash === commit.hash,
                  );
                  const hasLocalLink = showLocalChangesRow && headGraphPlacement.headIndex >= 0;
                  const localIncomingColorSlot =
                    hasLocalLink && commitIndex === headGraphPlacement.headIndex
                      ? headGraphPlacement.colorSlot
                      : null;
                  const localPassThrough =
                    hasLocalLink && commitIndex < headGraphPlacement.headIndex
                      ? { lane: headGraphPlacement.lane, colorSlot: headGraphPlacement.colorSlot }
                      : null;
                  return (
                    <div
                      key={virtualRow.key}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${rowHeight}px`,
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <GitHistoryRow
                        root={safeActiveRoot}
                        commit={commit}
                        layout={layout}
                        graphWidth={graphWidth}
                        rowHeight={rowHeight}
                        selected={isSelected}
                        mode={mode}
                        localIncomingColorSlot={localIncomingColorSlot}
                        localPassThrough={localPassThrough}
                        onHoverRow={historyHoverPlate.moveTo}
                        onSelect={() => onSelectCommit(safeActiveRoot, commit)}
                        onSelectParentCommit={onSelectParentCommit}
                      />
                    </div>
                  );
                })}
              </div>
              {bucket.loadingMore ? (
                <div
                  data-slot="git-history-loading-more"
                  className="py-2 text-center text-[11px] text-muted-foreground"
                >
                  {t('git.history.loadingMore')}
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
      {showMobileDialog && selectedCommit ? (
        <Dialog.Root
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) onCloseInfoCard?.();
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/60 backdrop-blur-[2px]" />
            <Dialog.Popup
              data-slot="git-commit-mobile-sheet"
              className="popover-glass verdor-baseui-popup fixed inset-x-3 bottom-3 z-[var(--z-modal)] overflow-hidden rounded-xl border border-border shadow-[var(--shadow-popover)] outline-none select-none"
            >
              <GitCommitInfoCard
                embedded
                root={safeActiveRoot}
                commitHash={selectedCommit.hash}
                summaryHint={selectedCommitSummaryHint}
                onClose={() => onCloseInfoCard?.()}
                onSelectParentCommit={(parentHash) => onSelectParentCommit?.(parentHash)}
                onQuoteToComposer={appendCommitReferenceToComposerDraft}
                className="w-full"
              />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </div>
  );
};
GitHistoryView.displayName = 'GitHistoryView';

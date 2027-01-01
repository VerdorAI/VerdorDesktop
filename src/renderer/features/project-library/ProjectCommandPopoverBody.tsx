/**
 * `[Renderer]` 项目与独立工作目录双栏检视弹出层（方向 C · 一卡双轨）及二级分支卡片（`design/0016`、`design/0051`、`design/0057`、`design/0105`）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CopyPlus,
  CornerDownLeft,
  FolderPlus,
  GitBranch,
  Globe,
  Layers,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DiscoveredWorktreeItem__Output,
  DraftMountSpec,
  ProjectMount__Output,
  RegisteredRepo__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  PopoverActionRow,
  PopoverEmptyState,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { ActionTooltip } from '@/components/ui/tooltip';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  clearInlineMotionFilter,
  createBlurViewSwitchMotionPreset,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import {
  buildDraftProjectMounts,
  formatMountDisplayTarget,
  resolveEffectiveDraftMountSpecs,
} from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import { projectSelection, workspaceRows } from './workspaceSelection';
import { WorkspaceCommandRow } from './WorkspaceCommandRow';
import { TempCloneInlineForm } from './TempCloneInlineForm';
import type { useWorkspaceSelector } from './useWorkspaceSelector';

// ==============================
// 导出属性契约与路径缩写工具
// ==============================

/** 独立工作目录候选项最小结构。 */
export interface WorktreeCandidate {
  /** 目录物理路径。 */
  readonly path: string;
  /** 可选分支名称。 */
  readonly branch?: string;
}

/**
 * {@link ProjectBranchPopoverCard} 分支与独立工作目录管理视图的输入属性。
 */
export interface ProjectBranchPopoverCardProps {
  /** 目标已关联项目挂载对象。 */
  mount: ProjectMount__Output;
  /** 该项目下的独立工作目录候选列表。 */
  worktrees: readonly WorktreeCandidate[];
  /** 是否正在拉取工作目录列表。 */
  loading: boolean;
  /** 当前项目是否正执行切换/创建操作。 */
  busy: boolean;
  /** 是否在底部提供原地新建分支表单。 */
  allowCreateBranch?: boolean;
  /** 切换已有分支目录、切回主目录或新建分支回调。 */
  onSwitchWorktree: (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; createBranch?: string; resetToOrigin?: boolean },
  ) => Promise<void> | void;
  /** 可选：将已有分支目录或新建分支目录并列挂入当前虚拟项目（不替换现有主目录/其他挂载）。 */
  onAttachWorktree?: (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; worktreeBranch?: string; createBranch?: string },
  ) => Promise<void> | void;
  /** 当前虚拟项目中已并列挂载的全部目录路径（用于标记「已并列」并避免重复并列添加）。 */
  mountedTargetPaths?: readonly string[];
  /** 归属于当前仓库的新发现未挂载独立工作目录列表（`design/0105`）。 */
  discoveredWorktrees?: readonly DiscoveredWorktreeItem__Output[];
  /** 正在执行一键并列挂入的新发现工作目录路径。 */
  attachingWorktreePath?: string | null;
  /** 并列挂入新发现独立工作目录回调。 */
  onAttachDiscoveredWorktree?: (item: DiscoveredWorktreeItem__Output) => Promise<void> | void;
  /** 忽略新发现独立工作目录提示回调。 */
  onDismissDiscoveredWorktree?: (item: DiscoveredWorktreeItem__Output) => void;
  /** 是否在底部展示「自动挂入后续新建工作目录」开关（仅会话态 Git 主项目可用，`design/0105`）。 */
  showAutoAttachSwitch?: boolean;
  /** 当前是否开启自动挂入后续新建工作目录。 */
  autoAttachNewWorktrees?: boolean;
  /** 是否正在更新自动挂入开关。 */
  autoAttachBusy?: boolean;
  /** 切换自动挂入后续新建工作目录开关回调。 */
  onToggleAutoAttachNewWorktrees?: (
    mount: ProjectMount__Output,
    enabled: boolean,
  ) => Promise<void> | void;
  /** 渲染形态：`'popover'` 用于欢迎页轻量气泡，`'inspector'` 用于主从双栏右侧检视面板。 */
  variant?: 'popover' | 'inspector';
  /** 请求关闭当前分支卡片回调。 */
  onClose?: () => void;
}

/**
 * {@link ProjectCommandPopoverBody} 组件的输入属性。
 */
export interface ProjectCommandPopoverBodyProps {
  /** 无批量权限或旧服务时保留原单项入口。 */
  workspace?: ReturnType<typeof useWorkspaceSelector>;
  /** 是否处于真实会话关联模式（否则为欢迎草稿预选模式）。 */
  isSessionMode: boolean;
  /** 项目库中所有已登记仓库。 */
  registeredRepos: readonly RegisteredRepo__Output[];
  /** 当前会话已关联项目列表。 */
  mounts: readonly ProjectMount__Output[];
  /** 欢迎草稿态下已勾选的仓库 ID 集合。 */
  draftRepoIds?: readonly string[];
  /** 欢迎草稿态下的结构化挂载规格列表（支持直选工作目录、新建分支与临时克隆，`design/0105`）。 */
  draftMountSpecs?: readonly DraftMountSpec[];
  /** 当前连接节点是否支持 `temp_clone_worktree_v1` 能力位（`design/0105`）。 */
  supportsTempCloneWorktree?: boolean;
  /** 会话模式下的当前虚拟项目 ID（供临时克隆内联表单与新工作目录发现使用）。 */
  projectId?: string;
  /** 可选目标设备节点 ID。 */
  targetNodeId?: string;
  /** 当前忙碌操作键（用于局部加载指示与防重锁）。 */
  busyKey: string | null;
  /** 当前选中并在右侧检视的 `mountId`。 */
  expandedMountId: string | null;
  /** 正在拉取独立工作目录列表的 `mountId`。 */
  loadingWtMountId: string | null;
  /** 按 `mountId` 缓存的独立工作目录列表。 */
  worktreesByMountId: Readonly<Record<string, readonly WorktreeCandidate[]>>;
  /** 勾选或取消关联仓库回调。 */
  onToggleRepo: (repoId: string, matchedMount?: ProjectMount__Output) => Promise<void> | void;
  /** 可选一键取消全部关联回调。 */
  onClearAll?: () => Promise<void> | void;
  /** 选中并加载某已关联项目的独立工作目录列表。 */
  onToggleWorktree: (mount: ProjectMount__Output) => Promise<void> | void;
  /** 可选显式关闭/清空当前选中的分支检视态回调。 */
  onCloseWorktree?: (mountId?: string) => void;
  /** 切换已有独立工作目录、切回主目录或新建分支目录。 */
  onSwitchWorktree: (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; createBranch?: string; resetToOrigin?: boolean },
  ) => Promise<void> | void;
  /** 可选：并列挂入已有或新建分支的独立工作目录（与主目录/其他工作目录共存）。 */
  onAttachWorktree?: (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; worktreeBranch?: string; createBranch?: string },
  ) => Promise<void> | void;
  /** 可选：请求将指定临时克隆挂载一键转正保存至项目库（`design/0105`）。 */
  onPromoteTempClone?: (mount: ProjectMount__Output) => void;
  /** 可选：请求移除临时克隆挂载（会话态先执行脏检，草稿态直接移出清单，`design/0105`）。 */
  onRemoveTempClone?: (mount: ProjectMount__Output) => Promise<void> | void;
  /** 可选：切换指定主项目挂载的自动挂入新建工作目录选项（`design/0105`）。 */
  onToggleAutoAttachNewWorktrees?: (
    mount: ProjectMount__Output,
    enabled: boolean,
  ) => Promise<void> | void;
  /** 正在更新自动挂入选项的挂载点 ID。 */
  autoAttachBusyMountId?: string | null;
  /** 当前会话项目新发现且未忽略的独立工作目录候选列表（`design/0105`）。 */
  discoveredWorktrees?: readonly DiscoveredWorktreeItem__Output[];
  /** 正在执行一键挂入的新发现工作目录路径。 */
  attachingWorktreePath?: string | null;
  /** 一键挂入新发现独立工作目录回调。 */
  onAttachDiscoveredWorktree?: (item: DiscoveredWorktreeItem__Output) => Promise<void> | void;
  /** 忽略新发现独立工作目录提示回调。 */
  onDismissDiscoveredWorktree?: (item: DiscoveredWorktreeItem__Output) => void;
  /** 临时克隆完成或加入草稿后的可选回调。 */
  onTempCloneAttached?: () => void;
  /** 是否在分支检视底部允许原地输入新建分支目录。 */
  allowCreateBranch?: boolean;
  /** 可选悬空失效目录告警列表。 */
  missingMounts?: readonly ProjectMount__Output[];
  /** 可选活跃 Turn 写锁冲突确认对象。 */
  forceConflict?: { readonly message: string } | null;
  /** 取消强制执行写锁冲突回调。 */
  onCancelForceConflict?: () => void;
  /** 确认强制执行写锁冲突回调。 */
  onConfirmForceConflict?: () => Promise<void> | void;
  /** 可选内联错误文本。 */
  errorText?: string | null;
  /** 打开「项目」板块管理页或指定项目详情回调（兼添加本地文件夹）。 */
  onOpenProjectSettings?: (detailRepoId?: string) => void;
  /** 请求关闭外层弹出层回调。 */
  onClose?: () => void;
}

/**
 * 将本地绝对路径优雅缩写为面向人类阅读的短路径（如 `/Users/alice/Projects/app` → `~/Projects/app`）。
 */
export function formatShortDisplayPath(rawPath: string): string {
  if (!rawPath) return '';
  const normalized = rawPath.replace(/\\/g, '/');
  const homeReplaced = normalized
    .replace(/^\/Users\/[^/]+(?=\/|$)/, '~')
    .replace(/^\/home\/[^/]+(?=\/|$)/, '~')
    .replace(/^[A-Za-z]:\/Users\/[^/]+(?=\/|$)/, '~');
  if (homeReplaced.length <= 44) return homeReplaced;
  const parts = homeReplaced.split('/').filter(Boolean);
  if (parts.length <= 3) return homeReplaced;
  const prefix = homeReplaced.startsWith('~') ? '~' : homeReplaced.startsWith('/') ? '' : parts[0];
  const tail = parts.slice(-2).join('/');
  return `${prefix}/…/${tail}`;
}

// ==============================
// 私有路径归一化与列表项模型
// ==============================

function normalizeComparablePath(value?: string): string {
  if (!value) return '';
  return value
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
}

function isSameNormalizedPath(a?: string, b?: string): boolean {
  const na = normalizeComparablePath(a);
  const nb = normalizeComparablePath(b);
  return Boolean(na && nb && na === nb);
}

interface CommandRepoRow {
  readonly rowKey: string;
  readonly repoId: string;
  readonly displayName: string;
  readonly rawPath: string;
  readonly shortPath: string;
  readonly checked: boolean;
  readonly matchedMount?: ProjectMount__Output;
  readonly branchMount?: ProjectMount__Output;
  readonly branchLabel?: string;
  readonly isCoexistingMount?: boolean;
  readonly isTempClone: boolean;
  readonly isMissing: boolean;
  readonly isGitRepo: boolean;
  readonly discoveredCount: number;
}

interface UnifiedWorktreeEntry {
  readonly path: string;
  readonly branch?: string;
  readonly isCurrent: boolean;
  readonly isOrigin: boolean;
  readonly alreadyMountedElsewhere: boolean;
  readonly discoveredItem?: DiscoveredWorktreeItem__Output;
}

// ==============================
// 导出分支与独立工作目录管理视图（双栏右侧检视 + 欢迎页卡片共用）
// ==============================

/**
 * `[Renderer]` 单个项目的分支与独立工作目录管理视图。
 *
 * @remarks
 * - 统一承载「当前已挂载 / 新发现的工作目录 / 其他工作目录」三段语义清单，彻底避免在一级列表堆叠重复条目；
 * - 每条未挂载工作目录默认全宽展示分支名，悬停或聚焦时右侧柔显「切换 / 并列挂入（+ 忽略）」紧凑图标按钮，
 *   全部挂载受控 {@link ActionTooltip} 显示完整说明文字，零原生 `title` 延迟；
 * - 底部提供简洁的新建分支内联表单（「新建并切换」「新建并并列挂入」双图标按钮 + Tooltip）与「自动挂入后续新建工作目录」开关。
 */
export const ProjectBranchPopoverCard: React.FC<ProjectBranchPopoverCardProps> = ({
  mount,
  worktrees,
  loading,
  busy,
  allowCreateBranch = true,
  onSwitchWorktree,
  onAttachWorktree,
  mountedTargetPaths = [],
  discoveredWorktrees = [],
  attachingWorktreePath = null,
  onAttachDiscoveredWorktree,
  onDismissDiscoveredWorktree,
  showAutoAttachSwitch = false,
  autoAttachNewWorktrees = false,
  autoAttachBusy = false,
  onToggleAutoAttachNewWorktrees,
  variant = 'popover',
  onClose,
}) => {
  const { t } = useAppTranslation('projects');
  const [branchQuery, setBranchQuery] = React.useState('');
  const [newBranchName, setNewBranchName] = React.useState('');

  React.useEffect(() => {
    setBranchQuery('');
    setNewBranchName('');
  }, [mount.mountId]);

  // 合并 git listWorktrees 与后台扫描到的 discoveredWorktrees，按归一化路径去重
  const unifiedEntries = React.useMemo<UnifiedWorktreeEntry[]>(() => {
    const discoveredByNormPath = new Map<string, DiscoveredWorktreeItem__Output>();
    for (const item of discoveredWorktrees) {
      const key = normalizeComparablePath(item.worktreePath);
      if (key) discoveredByNormPath.set(key, item);
    }

    const seen = new Set<string>();
    const list: UnifiedWorktreeEntry[] = [];

    const pushCandidate = (path: string, branch?: string) => {
      const key = normalizeComparablePath(path);
      if (!key || seen.has(key)) return;
      seen.add(key);
      const isCurrent = isSameNormalizedPath(path, mount.activeTargetPath);
      const isOrigin = isSameNormalizedPath(path, mount.originRootPath);
      const alreadyMountedElsewhere =
        !isCurrent &&
        mountedTargetPaths.some((mountedPath) => isSameNormalizedPath(mountedPath, path));
      const discoveredItem =
        !isCurrent && !alreadyMountedElsewhere ? discoveredByNormPath.get(key) : undefined;
      list.push({
        path,
        branch: branch || discoveredItem?.branch,
        isCurrent,
        isOrigin,
        alreadyMountedElsewhere,
        discoveredItem,
      });
    };

    for (const wt of worktrees) {
      pushCandidate(wt.path, wt.branch);
    }
    for (const item of discoveredWorktrees) {
      pushCandidate(item.worktreePath, item.branch);
    }
    return list;
  }, [discoveredWorktrees, mount.activeTargetPath, mount.originRootPath, mountedTargetPaths, worktrees]);

  const trimmedBranchQuery = branchQuery.trim().toLowerCase();
  const filteredEntries = React.useMemo(() => {
    if (!trimmedBranchQuery) return unifiedEntries;
    return unifiedEntries.filter((entry) => {
      const hay = `${entry.branch ?? ''} ${entry.path}`.toLowerCase();
      return hay.includes(trimmedBranchQuery);
    });
  }, [trimmedBranchQuery, unifiedEntries]);

  const mountedEntries = React.useMemo(
    () => filteredEntries.filter((e) => e.isCurrent || e.alreadyMountedElsewhere),
    [filteredEntries],
  );
  const discoveredEntries = React.useMemo(
    () => filteredEntries.filter((e) => !e.isCurrent && !e.alreadyMountedElsewhere && Boolean(e.discoveredItem)),
    [filteredEntries],
  );
  const otherEntries = React.useMemo(
    () => filteredEntries.filter((e) => !e.isCurrent && !e.alreadyMountedElsewhere && !e.discoveredItem),
    [filteredEntries],
  );

  const hasGroupedSections = variant === 'inspector' || discoveredEntries.length > 0;
  const showFilterBar = !loading && (unifiedEntries.length >= 4 || Boolean(branchQuery));
  const isInspector = variant === 'inspector';
  const trimmedNewBranch = newBranchName.trim();

  const renderWorktreeRow = (entry: UnifiedWorktreeEntry) => {
    const branchTitle = entry.branch || formatShortDisplayPath(entry.path);
    const shortPath = formatShortDisplayPath(entry.path);
    const isAttachingThis =
      Boolean(attachingWorktreePath) &&
      isSameNormalizedPath(attachingWorktreePath ?? undefined, entry.path);
    const canAttachParallel = Boolean(
      (entry.discoveredItem && onAttachDiscoveredWorktree) || onAttachWorktree,
    );
    const canDismiss = Boolean(entry.discoveredItem && onDismissDiscoveredWorktree);
    const rowDisabled = busy || Boolean(attachingWorktreePath);

    const handleParallelClick = async (event: React.MouseEvent) => {
      event.stopPropagation();
      if (rowDisabled) return;
      if (entry.discoveredItem && onAttachDiscoveredWorktree) {
        await onAttachDiscoveredWorktree(entry.discoveredItem);
        return;
      }
      if (onAttachWorktree) {
        await onAttachWorktree(mount, {
          targetWorktreePath: entry.path,
          worktreeBranch: entry.branch,
        });
        if (!isInspector) onClose?.();
      }
    };

    const handleSwitchClick = async (event?: React.MouseEvent) => {
      event?.stopPropagation();
      if (rowDisabled || entry.isCurrent) return;
      await onSwitchWorktree(mount, { targetWorktreePath: entry.path });
      if (!isInspector) onClose?.();
    };

    return (
      <div
        key={entry.path}
        data-slot={entry.discoveredItem ? 'discovered-worktree-row' : 'worktree-row'}
        className={cn(
          'group relative flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 tx-fast',
          entry.isCurrent
            ? 'bg-emphasis/12 text-emphasis'
            : 'text-foreground/90 hover:bg-accent/70',
        )}
      >
        <button
          type="button"
          data-slot="branch-option-row"
          data-current={entry.isCurrent ? 'true' : 'false'}
          disabled={rowDisabled || entry.isCurrent}
          onClick={() => void handleSwitchClick()}
          className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer disabled:cursor-default"
        >
          <GitBranch
            className={cn(
              'mt-0.5 size-3.5 shrink-0',
              entry.isCurrent
                ? 'text-emphasis'
                : 'text-muted-foreground group-hover:text-foreground',
            )}
            strokeWidth={1.75}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-mono text-[12px] font-medium">{branchTitle}</span>
              {entry.isOrigin ? (
                <span className="shrink-0 rounded-sm bg-muted/85 px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-muted-foreground">
                  {t('common.mainDir')}
                </span>
              ) : null}
              {entry.alreadyMountedElsewhere ? (
                <span
                  data-slot="branch-already-mounted-badge"
                  className="shrink-0 rounded-sm bg-muted/85 px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-muted-foreground"
                >
                  {t('popover.alreadyParallel')}
                </span>
              ) : null}
            </div>
            <div
              className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/75"
              title={entry.path}
            >
              {shortPath}
            </div>
          </div>
        </button>

        {entry.isCurrent ? (
          <span className="inline-flex shrink-0 items-center px-1 text-emphasis">
            <Check className="size-3.5" strokeWidth={2.2} />
          </span>
        ) : entry.alreadyMountedElsewhere ? null : (
          <div
            className={cn(
              'flex shrink-0 items-center gap-1 tx-fast',
              entry.discoveredItem
                ? 'opacity-85 group-hover:opacity-100 group-focus-within:opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
            )}
          >
            <ActionTooltip content={t('popover.switchWorktreeTitle')} side="top">
              <button
                type="button"
                data-slot="branch-switch-btn"
                aria-label={t('popover.switchWorktreeTitle')}
                disabled={rowDisabled}
                onClick={(e) => void handleSwitchClick(e)}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border/75 bg-card/90 text-muted-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-emphasis/12 hover:text-emphasis disabled:pointer-events-none disabled:opacity-45"
              >
                <ArrowLeftRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
              </button>
            </ActionTooltip>

            {canAttachParallel ? (
              <ActionTooltip content={t('popover.attachParallelTitle')} side="top">
                <button
                  type="button"
                  data-slot="branch-parallel-attach-btn"
                  aria-label={t('popover.attachParallelTitle')}
                  disabled={rowDisabled}
                  onClick={(e) => void handleParallelClick(e)}
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md border tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                    entry.discoveredItem
                      ? 'border-emphasis/35 bg-emphasis/12 text-emphasis hover:bg-emphasis/20'
                      : 'border-border/75 bg-card/90 text-muted-foreground hover:border-emphasis/45 hover:bg-emphasis/12 hover:text-emphasis',
                  )}
                >
                  {isAttachingThis ? (
                    <Loader2 className="size-3 spin-slow" strokeWidth={1.9} aria-hidden="true" />
                  ) : (
                    <CopyPlus className="size-3" strokeWidth={1.85} aria-hidden="true" />
                  )}
                </button>
              </ActionTooltip>
            ) : null}

            {canDismiss && entry.discoveredItem ? (
              <ActionTooltip content={t('popover.dismissDiscoveredTitle')} side="top">
                <button
                  type="button"
                  data-slot="worktree-discovered-dismiss-btn"
                  aria-label={t('popover.dismissDiscoveredTitle')}
                  disabled={rowDisabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDismissDiscoveredWorktree?.(entry.discoveredItem!);
                  }}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                >
                  <X className="size-3" strokeWidth={1.85} aria-hidden="true" />
                </button>
              </ActionTooltip>
            ) : null}
          </div>
        )}
      </div>
    );
  };

  return (
    <div data-slot="project-branch-card" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 1. 顶栏标题（检视态展示仓库名+分支数+短路径；浮泡态保持精简） */}
      {isInspector ? (
        <div className="mb-2 flex items-start justify-between gap-2 px-1">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12.5px] font-semibold text-foreground">
                {mount.mountAlias}
              </span>
              {!loading && unifiedEntries.length > 0 ? (
                <span className="shrink-0 rounded-sm bg-muted/85 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground tabular">
                  {t('popover.branchCountBadge', { count: unifiedEntries.length })}
                </span>
              ) : null}
            </div>
            <div
              className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground"
              title={formatMountDisplayTarget(mount)}
            >
              {formatShortDisplayPath(formatMountDisplayTarget(mount))}
            </div>
          </div>
          {mount.isWorktree ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSwitchWorktree(mount, { resetToOrigin: true })}
              className="shrink-0 rounded-md px-1.5 py-1 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10 disabled:opacity-50"
            >
              {t('popover.resetToMain')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 2. 分支过滤行 */}
      {showFilterBar ? (
        <PopoverSearchRow
          value={branchQuery}
          onChange={setBranchQuery}
          placeholder={t('popover.filterBranchPlaceholder', { alias: mount.mountAlias })}
          ariaLabel={t('popover.filterBranchAria')}
          clearAriaLabel={t('popover.clearBranchFilterAria')}
          trailingSlot={
            !isInspector ? (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                {unifiedEntries.length}
              </span>
            ) : undefined
          }
        />
      ) : !isInspector ? (
        <PopoverSectionLabel
          title={
            <span className="inline-flex min-w-0 items-center gap-1">
              <span className="truncate">
                {t('popover.branchSectionTitle', { alias: mount.mountAlias })}
              </span>
              {!loading && unifiedEntries.length > 0 ? (
                <span className="shrink-0 font-mono text-[10.5px] opacity-80 tabular">
                  ({unifiedEntries.length})
                </span>
              ) : null}
            </span>
          }
          trailing={
            mount.isWorktree ? (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await onSwitchWorktree(mount, { resetToOrigin: true });
                  onClose?.();
                }}
                className="shrink-0 text-[11px] font-normal text-emphasis hover:underline cursor-pointer disabled:opacity-50"
              >
                {t('popover.resetToMain')}
              </button>
            ) : null
          }
        />
      ) : null}

      {!isInspector && showFilterBar && mount.isWorktree ? (
        <div className="mt-1 flex justify-end px-2">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              await onSwitchWorktree(mount, { resetToOrigin: true });
              onClose?.();
            }}
            className="shrink-0 text-[11px] font-normal text-emphasis hover:underline cursor-pointer disabled:opacity-50"
          >
            {t('popover.resetToMain')}
          </button>
        </div>
      ) : null}

      {/* 3. 中段工作目录清单 */}
      <div
        className={cn(
          'mt-1.5 flex-1 overflow-y-auto',
          isInspector ? 'max-h-[268px]' : 'max-h-[236px]',
        )}
      >
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.8} />
            <span>{t('popover.loadingWorktrees')}</span>
          </div>
        ) : unifiedEntries.length === 0 ? (
          <PopoverEmptyState
            title={t('popover.emptyWorktreesTitle')}
            description={t('popover.emptyWorktreesDesc')}
          />
        ) : filteredEntries.length === 0 ? (
          <div className="py-6 text-center text-[11.5px] text-muted-foreground">
            {t('popover.noMatchingBranch', { query: branchQuery.trim() })}
          </div>
        ) : hasGroupedSections ? (
          <div className="space-y-2.5">
            {mountedEntries.length > 0 ? (
              <div className="space-y-0.5">
                <PopoverSectionLabel title={t('popover.mountedWorktreesSection')} />
                {mountedEntries.map(renderWorktreeRow)}
              </div>
            ) : null}

            {discoveredEntries.length > 0 ? (
              <div className="space-y-0.5" data-slot="inspector-discovered-section">
                <PopoverSectionLabel
                  title={
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-emphasis" aria-hidden="true" />
                      <span>
                        {t('popover.discoveredWorktreesSection')}{' '}
                        <span className="font-mono tabular">({discoveredEntries.length})</span>
                      </span>
                    </span>
                  }
                  trailing={
                    onDismissDiscoveredWorktree && discoveredEntries.length > 1 ? (
                      <button
                        type="button"
                        disabled={busy || Boolean(attachingWorktreePath)}
                        onClick={() => {
                          for (const entry of discoveredEntries) {
                            if (entry.discoveredItem) {
                              onDismissDiscoveredWorktree(entry.discoveredItem);
                            }
                          }
                        }}
                        className="shrink-0 text-[11px] font-normal text-muted-foreground tx-fast cursor-pointer hover:text-foreground disabled:opacity-50"
                      >
                        {t('popover.dismissAllDiscovered')}
                      </button>
                    ) : null
                  }
                />
                {discoveredEntries.map(renderWorktreeRow)}
              </div>
            ) : null}

            {otherEntries.length > 0 ? (
              <div className="space-y-0.5">
                <PopoverSectionLabel
                  title={
                    <span>
                      {t('popover.otherWorktreesSection')}{' '}
                      <span className="font-mono tabular">({otherEntries.length})</span>
                    </span>
                  }
                />
                {otherEntries.map(renderWorktreeRow)}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-0.5">{filteredEntries.map(renderWorktreeRow)}</div>
        )}
      </div>

      {/* 4. 底部原地新建分支（双图标按钮 + Tooltip）与自动挂入微语开关 */}
      {allowCreateBranch || (showAutoAttachSwitch && onToggleAutoAttachNewWorktrees) ? (
        <div
          className={cn(
            'mt-auto space-y-1.5 pt-2',
            isInspector && 'border-t border-[var(--hovercard-hairline)]',
          )}
        >
          {allowCreateBranch ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!trimmedNewBranch || busy) return;
                await onSwitchWorktree(mount, { createBranch: trimmedNewBranch });
                setNewBranchName('');
                if (!isInspector) onClose?.();
              }}
              className="flex items-center gap-1 rounded-md border border-transparent bg-muted/55 p-1 pl-2 tx-fast focus-within:border-emphasis/45 focus-within:bg-background/80"
            >
              <Plus className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <input
                type="text"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                placeholder={t('popover.newBranchPlaceholder')}
                aria-label={t('popover.newBranchAria')}
                disabled={busy}
                className="h-6 min-w-0 flex-1 select-text bg-transparent font-mono text-[11px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
              />
              <ActionTooltip content={t('popover.createSwitchTitle')} side="top">
                <button
                  type="submit"
                  data-slot="branch-switch-create-btn"
                  aria-label={t('popover.createSwitchTitle')}
                  disabled={busy || !trimmedNewBranch}
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-40',
                    trimmedNewBranch
                      ? 'bg-emphasis/14 text-emphasis hover:bg-emphasis/22'
                      : 'text-muted-foreground',
                  )}
                >
                  {busy ? (
                    <Loader2 className="size-3 spin-slow" strokeWidth={1.85} aria-hidden="true" />
                  ) : (
                    <CornerDownLeft className="size-3" strokeWidth={1.9} aria-hidden="true" />
                  )}
                </button>
              </ActionTooltip>
              {onAttachWorktree ? (
                <ActionTooltip content={t('popover.createParallelTitle')} side="top">
                  <button
                    type="button"
                    data-slot="branch-parallel-create-btn"
                    aria-label={t('popover.createParallelTitle')}
                    disabled={busy || !trimmedNewBranch}
                    onClick={async () => {
                      if (!trimmedNewBranch || busy) return;
                      await onAttachWorktree(mount, { createBranch: trimmedNewBranch });
                      setNewBranchName('');
                      if (!isInspector) onClose?.();
                    }}
                    className={cn(
                      'inline-flex size-6 shrink-0 items-center justify-center rounded-md border tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-40',
                      trimmedNewBranch
                        ? 'border-emphasis/35 bg-card text-emphasis hover:bg-emphasis/12'
                        : 'border-transparent text-muted-foreground',
                    )}
                  >
                    <CopyPlus className="size-3" strokeWidth={1.85} aria-hidden="true" />
                  </button>
                </ActionTooltip>
              ) : null}
            </form>
          ) : null}

          {showAutoAttachSwitch && onToggleAutoAttachNewWorktrees ? (
            <div
              data-slot="worktree-auto-attach-row"
              className="flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5"
            >
              <ActionTooltip content={t('worktreeDiscovery.autoAttachSwitchDesc')} side="top">
                <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                  {t('worktreeDiscovery.autoAttachSwitchLabel')}
                </span>
              </ActionTooltip>
              <button
                type="button"
                role="switch"
                aria-checked={autoAttachNewWorktrees}
                aria-label={t('worktreeDiscovery.autoAttachSwitchLabel')}
                data-slot="worktree-auto-attach-switch"
                disabled={busy || autoAttachBusy}
                onClick={() => void onToggleAutoAttachNewWorktrees(mount, !autoAttachNewWorktrees)}
                className={cn(
                  'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
                  autoAttachNewWorktrees
                    ? 'border-primary bg-primary'
                    : 'border-input bg-input/75 dark:bg-input',
                )}
              >
                <span
                  className={cn(
                    'block size-2.5 rounded-full shadow-xs transition-transform duration-150',
                    autoAttachNewWorktrees
                      ? 'translate-x-3 bg-primary-foreground'
                      : 'translate-x-0 bg-card dark:bg-foreground/80',
                  )}
                />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
ProjectBranchPopoverCard.displayName = 'ProjectBranchPopoverCard';

// ==============================
// 导出主从双栏挂载命令弹出层（方向 C · 一卡双轨）
// ==============================

/**
 * `[Renderer]` 方向 C（一卡双轨 · 左目录右细部）项目文件夹与独立工作目录双栏检视弹出层。
 *
 * @remarks
 * - **左轨（项目与工作区台账）**：置顶无边框搜索、已关联项目（带新发现计数微丸，零堆叠工作树）、虚拟工作区与项目库，
 *   贴底归口「临时克隆远程仓库」「添加本地文件夹」「管理项目库 / 工作区」；
 * - **右栏（实时细部检视）**：选中左轨任意项目即以纯原地高斯模糊（`blur 2.2px / y = 0`）呈现该仓库全部分支、
 *   新发现工作目录（含「切换 / 并列 / 忽略」图标按钮与受控 Tooltip）、原地新建分支及自动挂入开关；
 *   选中临时克隆、缺失目录或未关联仓库时展示对应上下文摘要与直达操作。
 */
export const ProjectCommandPopoverBody: React.FC<ProjectCommandPopoverBodyProps> = ({
  workspace,
  isSessionMode,
  registeredRepos,
  mounts,
  draftRepoIds = [],
  draftMountSpecs,
  supportsTempCloneWorktree = false,
  projectId,
  targetNodeId,
  busyKey,
  expandedMountId,
  loadingWtMountId,
  worktreesByMountId,
  onToggleRepo,
  onClearAll,
  onToggleWorktree,
  onCloseWorktree,
  onSwitchWorktree,
  onAttachWorktree,
  onPromoteTempClone,
  onRemoveTempClone,
  onToggleAutoAttachNewWorktrees,
  autoAttachBusyMountId = null,
  discoveredWorktrees = [],
  attachingWorktreePath = null,
  onAttachDiscoveredWorktree,
  onDismissDiscoveredWorktree,
  onTempCloneAttached,
  allowCreateBranch = true,
  missingMounts = [],
  forceConflict = null,
  onCancelForceConflict,
  onConfirmForceConflict,
  errorText = null,
  onOpenProjectSettings,
  onClose,
}) => {
  const { t } = useAppTranslation('projects');
  const [query, setQuery] = React.useState('');
  const [cursor, setCursor] = React.useState(0);
  const [focusedWorkspace, setFocusedWorkspace] = React.useState<string | null>(null);
  const [selectedRowKey, setSelectedRowKey] = React.useState<string | null>(expandedMountId);
  const [tempCloneFormOpen, setTempCloneFormOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    searchInputRef.current?.focus({ preventScroll: true });
  }, []);

  const [showAll, setShowAll] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const effectiveDraftMounts = React.useMemo(() => {
    if (isSessionMode) return null;
    if (!draftMountSpecs && !supportsTempCloneWorktree) return null;
    const effectiveSpecs = resolveEffectiveDraftMountSpecs(draftMountSpecs ?? [], draftRepoIds);
    return buildDraftProjectMounts(effectiveSpecs, registeredRepos);
  }, [draftMountSpecs, draftRepoIds, isSessionMode, registeredRepos, supportsTempCloneWorktree]);

  const activeMountsForSelection = isSessionMode ? mounts : effectiveDraftMounts;
  const selection = React.useMemo(
    () => projectSelection(registeredRepos, draftRepoIds, activeMountsForSelection),
    [activeMountsForSelection, draftRepoIds, registeredRepos],
  );
  const mountedTargetPaths = React.useMemo(
    () =>
      (activeMountsForSelection ?? [])
        .filter((m) => m.status !== 'detached' && m.mountKind !== 'temp_clone')
        .map((m) => m.activeTargetPath || m.originRootPath)
        .filter(Boolean),
    [activeMountsForSelection],
  );

  // 按仓库与主挂载归集未挂载的新发现独立工作目录，驱动左轨微丸计数与右栏检视分组
  const discoveredByRepoId = React.useMemo(() => {
    const map = new Map<string, DiscoveredWorktreeItem__Output[]>();
    if (!isSessionMode || !supportsTempCloneWorktree || discoveredWorktrees.length === 0) {
      return map;
    }
    for (const item of discoveredWorktrees) {
      const alreadyMounted = mountedTargetPaths.some((p) =>
        isSameNormalizedPath(p, item.worktreePath),
      );
      if (item.alreadyMounted || alreadyMounted) continue;
      const bucket = map.get(item.repoId) ?? [];
      bucket.push(item);
      map.set(item.repoId, bucket);
    }
    return map;
  }, [discoveredWorktrees, isSessionMode, mountedTargetPaths, supportsTempCloneWorktree]);

  const allRows = React.useMemo<CommandRepoRow[]>(() => {
    const rows: CommandRepoRow[] = [];
    const linkedCountByRepo = new Map<string, number>();
    const discoveredOwnerMountIdByRepo = new Map<string, string>();
    if (selection.linked) {
      for (const { repoId, mount } of selection.linked) {
        if (!repoId || mount.mountKind === 'temp_clone') continue;
        linkedCountByRepo.set(repoId, (linkedCountByRepo.get(repoId) ?? 0) + 1);
        const existingOwner = discoveredOwnerMountIdByRepo.get(repoId);
        if (!existingOwner || !mount.isWorktree) {
          discoveredOwnerMountIdByRepo.set(repoId, mount.mountId);
        }
      }
    }
    function append(repoId: string, checked: boolean, matchedMount?: ProjectMount__Output) {
      const repo = selection.byId.get(repoId);
      if (!repo && !matchedMount) return;
      const isTempClone = matchedMount?.mountKind === 'temp_clone';
      const rawPath = matchedMount
        ? formatMountDisplayTarget(matchedMount) ||
          (isTempClone ? t('tempClone.remoteTargetFallback') : '')
        : repo?.originRootPath || '';
      const shortPath = isTempClone ? rawPath : formatShortDisplayPath(rawPath);
      const isCoexistingMount = Boolean(
        matchedMount && !isTempClone && repoId && (linkedCountByRepo.get(repoId) ?? 0) > 1,
      );
      const isGitRepo = repo ? repo.gitMeta?.isGitRepo !== false : true;
      let branchMount: ProjectMount__Output | undefined;
      if (!isTempClone) {
        if (matchedMount && isGitRepo && (isSessionMode || supportsTempCloneWorktree)) {
          branchMount = matchedMount;
        } else if (!isSessionMode && supportsTempCloneWorktree && repo && isGitRepo) {
          branchMount = {
            mountId: `draft-pick:${repo.repoId}`,
            repoId: repo.repoId,
            mountAlias: repo.displayName || repo.originRootPath,
            originRootPath: repo.originRootPath,
            activeTargetPath: '',
            activeWorktreeBranch: repo.gitMeta?.currentBranch ?? '',
            isWorktree: false,
            status: 'active',
            sortOrder: 0,
            mountKind: 'repo_link',
            remoteUrl: '',
            cloneRef: '',
            cloneDepth: 0,
            parentMountId: '',
            autoAttachNewWorktrees: false,
          };
        }
      }
      const isDiscoveredOwnerRow = Boolean(
        matchedMount &&
          !isTempClone &&
          repoId &&
          discoveredOwnerMountIdByRepo.get(repoId) === matchedMount.mountId,
      );
      const discoveredCount = isDiscoveredOwnerRow
        ? (discoveredByRepoId.get(repoId)?.length ?? 0)
        : 0;
      rows.push({
        rowKey: matchedMount?.mountId || repoId,
        repoId,
        displayName: isTempClone
          ? matchedMount?.mountAlias || t('tempClone.remoteTargetFallback')
          : isCoexistingMount
            ? matchedMount?.mountAlias || repo?.displayName || ''
            : repo?.displayName || matchedMount?.mountAlias || '',
        rawPath,
        shortPath,
        checked,
        matchedMount,
        branchMount,
        branchLabel:
          matchedMount?.activeWorktreeBranch ||
          matchedMount?.cloneRef ||
          repo?.gitMeta?.currentBranch ||
          undefined,
        isCoexistingMount,
        isTempClone,
        isMissing: matchedMount?.status === 'missing',
        isGitRepo,
        discoveredCount,
      });
    }
    if (selection.linked) {
      for (const { repoId, mount } of selection.linked) append(repoId, true, mount);
    } else {
      for (const id of selection.selected) append(id, true);
    }
    for (const id of selection.byId.keys()) {
      if (!selection.selected.has(id)) append(id, false);
    }
    return rows;
  }, [discoveredByRepoId, isSessionMode, selection, supportsTempCloneWorktree, t]);

  const trimmedQuery = query.trim().toLowerCase();
  const filteredRows = React.useMemo(() => {
    if (!trimmedQuery) return allRows;
    return allRows.filter((row) => {
      const hay = `${row.displayName} ${row.rawPath} ${row.branchLabel ?? ''}`.toLowerCase();
      return hay.includes(trimmedQuery);
    });
  }, [allRows, trimmedQuery]);

  const linkedRows = React.useMemo(
    () => filteredRows.filter((row) => row.checked),
    [filteredRows],
  );
  const libraryRows = React.useMemo(
    () => filteredRows.filter((row) => !row.checked),
    [filteredRows],
  );
  const groups = React.useMemo(
    () => workspaceRows(workspace?.presets ?? [], selection, trimmedQuery, showAll, t),
    [workspace?.presets, selection, trimmedQuery, showAll, t],
  );
  const orderedRows = [...linkedRows, ...groups, ...libraryRows];
  const anyBusy = Boolean(busyKey || workspace?.busy);
  const groupDisabled = anyBusy || Boolean(workspace?.loading || workspace?.error || forceConflict);
  const workspaceError = actionError || workspace?.error;

  const manage = () => {
    onCloseWorktree?.();
    onClose?.();
    workspace?.manage();
  };

  const activateGroup = async (group: (typeof groups)[number]) => {
    if (!workspace || groupDisabled) return;
    if (group.repair) return manage();
    if (!group.count) return;
    onCloseWorktree?.();
    setFocusedWorkspace(group.preset.workspaceId);
    setActionError(null);
    try {
      await workspace.onAddWorkspace(group.preset);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (/\u5f85\u6838\u5bf9/.test(reason)) setActionError(t('popover.errorVerifyResult'));
      else if (/ABORTED|NOT_FOUND|^(10|5) /.test(reason))
        setActionError(t('popover.errorWorkspaceChanged'));
      else if (/FAILED_PRECONDITION|^9 /.test(reason))
        setActionError(t('popover.errorProjectUnavailable'));
      else setActionError(reason || t('popover.errorRetryRefresh'));
    }
  };

  // 解析当前右侧检视面板绑定的行：搜索时仅匹配过滤后可见行，避免左右栏脱节
  const inspectedRow = React.useMemo<CommandRepoRow | null>(() => {
    const candidateRows = trimmedQuery ? filteredRows : allRows;
    if (selectedRowKey) {
      const exact = candidateRows.find((r) => r.rowKey === selectedRowKey);
      if (exact) return exact;
    }
    if (expandedMountId) {
      const byExpanded = candidateRows.find(
        (r) => r.branchMount?.mountId === expandedMountId || r.rowKey === expandedMountId,
      );
      if (byExpanded) return byExpanded;
    }
    return linkedRows[0] ?? libraryRows[0] ?? null;
  }, [allRows, expandedMountId, filteredRows, libraryRows, linkedRows, selectedRowKey, trimmedQuery]);

  const inspectedBranchMount = inspectedRow?.branchMount;
  const inspectedBranchMountId = inspectedBranchMount?.mountId ?? null;

  // 选中可切换工作目录的仓库时，若该 mount 尚未缓存且未加载，自动触发拉取
  React.useEffect(() => {
    if (!inspectedBranchMount || !inspectedBranchMountId) return;
    if (inspectedRow?.isMissing || inspectedRow?.isTempClone) return;
    const hasCached = Object.prototype.hasOwnProperty.call(
      worktreesByMountId,
      inspectedBranchMountId,
    );
    if (!hasCached && loadingWtMountId !== inspectedBranchMountId) {
      void onToggleWorktree(inspectedBranchMount);
    }
  }, [
    inspectedBranchMount,
    inspectedBranchMountId,
    inspectedRow?.isMissing,
    inspectedRow?.isTempClone,
    loadingWtMountId,
    onToggleWorktree,
    worktreesByMountId,
  ]);

  const groupIndex = focusedWorkspace
    ? groups.findIndex((group) => group.preset.workspaceId === focusedWorkspace)
    : -1;
  const focusedIndex =
    groupIndex >= 0
      ? linkedRows.length + groupIndex
      : Math.min(cursor, Math.max(0, orderedRows.length - 1));
  const setFocusedIndex = (index: number) => {
    const target = orderedRows[index];
    setFocusedWorkspace(target && 'preset' in target ? target.preset.workspaceId : null);
    setCursor(index);
  };

  React.useEffect(() => {
    if (document.activeElement === searchInputRef.current) {
      listRef.current?.querySelector('[data-focused="true"]')?.scrollIntoView({ block: 'nearest' });
    }
  }, [focusedIndex, query]);

  const hasAnyLinked = React.useMemo(() => allRows.some((row) => row.checked), [allRows]);

  const selectRowForInspector = React.useCallback(
    (row: CommandRepoRow) => {
      setSelectedRowKey(row.rowKey);
      if (row.branchMount && !row.isMissing && !row.isTempClone) {
        if (expandedMountId !== row.branchMount.mountId) {
          void onToggleWorktree(row.branchMount);
        }
      }
    },
    [expandedMountId, onToggleWorktree],
  );

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      if (orderedRows.length === 0) return;
      event.preventDefault();
      const nextIdx = (focusedIndex + 1) % orderedRows.length;
      setFocusedIndex(nextIdx);
      const nextTarget = orderedRows[nextIdx];
      if (nextTarget && !('preset' in nextTarget)) {
        selectRowForInspector(nextTarget);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      if (orderedRows.length === 0) return;
      event.preventDefault();
      const nextIdx = (focusedIndex - 1 + orderedRows.length) % orderedRows.length;
      setFocusedIndex(nextIdx);
      const nextTarget = orderedRows[nextIdx];
      if (nextTarget && !('preset' in nextTarget)) {
        selectRowForInspector(nextTarget);
      }
      return;
    }
    if (event.key === 'Enter' && orderedRows.length > 0) {
      const target = orderedRows[focusedIndex];
      event.preventDefault();
      event.stopPropagation();
      if (!target || anyBusy || event.repeat) return;
      if ('preset' in target) {
        void activateGroup(target);
      } else if (target.isTempClone && target.matchedMount && onRemoveTempClone) {
        void onRemoveTempClone(target.matchedMount);
      } else {
        void onToggleRepo(target.repoId, target.matchedMount);
      }
      return;
    }
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery('');
    }
  };

  const renderRailRepoRow = (row: CommandRepoRow, flatIndex: number) => {
    const branchId = row.branchMount?.mountId;
    const isRowBusy =
      (row.repoId ? busyKey === row.repoId : false) ||
      (row.matchedMount ? busyKey === row.matchedMount.mountId : false) ||
      (branchId ? busyKey === `wt:${branchId}` : false);
    const isSelected = inspectedRow?.rowKey === row.rowKey;
    const isFocused = flatIndex === focusedIndex;

    const sublineText = row.isTempClone
      ? row.branchLabel || row.shortPath
      : row.matchedMount
        ? row.matchedMount.isWorktree
          ? row.branchLabel || t('common.worktree')
          : `${row.branchLabel || t('common.defaultBranch')} · ${t('common.mainDir')}`
        : row.branchLabel || row.shortPath;

    return (
      <div
        key={row.rowKey}
        data-focused={isFocused}
        data-selected={isSelected ? 'true' : 'false'}
        data-slot={row.matchedMount ? 'mounted-repo-item' : 'library-repo-item'}
        data-mount-kind={row.isTempClone ? 'temp_clone' : undefined}
        onMouseEnter={() => setFocusedIndex(flatIndex)}
        onClick={() => selectRowForInspector(row)}
        className={cn(
          'group flex items-center gap-2 rounded-md px-2 py-1.5 tx-fast cursor-pointer',
          isSelected
            ? 'bg-accent/95 ring-1 ring-border/80'
            : isFocused
              ? 'bg-accent/65'
              : row.checked
                ? 'bg-accent/30 hover:bg-accent/60'
                : 'hover:bg-accent/55',
        )}
      >
        <button
          type="button"
          disabled={anyBusy}
          data-slot="repo-mount-option"
          data-repo-id={row.repoId}
          data-mount-id={row.matchedMount?.mountId}
          aria-pressed={row.checked}
          aria-label={row.displayName}
          onClick={(e) => {
            e.stopPropagation();
            if (row.isTempClone && row.matchedMount && onRemoveTempClone) {
              void onRemoveTempClone(row.matchedMount);
              return;
            }
            setSelectedRowKey(row.rowKey);
            void onToggleRepo(row.repoId, row.matchedMount);
          }}
          className={cn(
            'flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast cursor-pointer disabled:opacity-60',
            row.checked
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-input bg-background/70 group-hover:border-muted-foreground/60',
          )}
        >
          {isRowBusy ? (
            <Loader2 className="size-3 spin-slow" strokeWidth={2} />
          ) : row.checked ? (
            <Check className="size-3" strokeWidth={2.4} />
          ) : null}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12px] font-medium text-foreground">
              {row.displayName}
            </span>
            {row.isTempClone ? (
              <span
                data-slot="temp-clone-badge"
                className="shrink-0 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1 py-0.5 text-[9.5px] font-medium leading-none text-emphasis"
              >
                {t('tempClone.badge')}
              </span>
            ) : null}
            {row.isCoexistingMount && !row.isTempClone ? (
              <span
                data-slot="coexisting-mount-badge"
                className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-[9.5px] font-medium leading-none text-muted-foreground"
              >
                {row.matchedMount?.isWorktree ? t('popover.coexistingBranch') : t('common.mainDir')}
              </span>
            ) : null}
            {row.isMissing ? (
              <span className="shrink-0 rounded-sm bg-amber/15 px-1 py-0.5 text-[9.5px] font-medium leading-none text-amber">
                {t('popover.dirMissing')}
              </span>
            ) : null}
          </div>

          <div
            data-slot={row.branchMount && !row.isTempClone ? 'project-branch-pill' : undefined}
            className="mt-0.5 flex items-center gap-1 truncate font-mono text-[10.5px] text-muted-foreground"
            title={row.rawPath}
          >
            {row.isTempClone ? (
              <Globe className="size-2.5 shrink-0 text-emphasis/80" strokeWidth={1.75} />
            ) : row.isGitRepo ? (
              <GitBranch className="size-2.5 shrink-0 opacity-75" strokeWidth={1.75} />
            ) : null}
            <span className="truncate">{sublineText}</span>
          </div>
        </div>

        {row.discoveredCount > 0 ? (
          <ActionTooltip
            content={t('popover.discoveredCountTitle', { count: row.discoveredCount })}
            side="top"
          >
            <span
              data-slot="repo-discovered-count-badge"
              className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-emphasis/14 px-1.5 font-mono text-[10px] font-semibold text-emphasis tabular"
            >
              <span className="size-1.5 rounded-full bg-emphasis" aria-hidden="true" />
              <span>{row.discoveredCount}</span>
            </span>
          </ActionTooltip>
        ) : null}
      </div>
    );
  };

  const canTempCloneInSession = Boolean(isSessionMode && supportsTempCloneWorktree && projectId);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const inspectorBlurPreset = React.useMemo(
    () => createBlurViewSwitchMotionPreset(resolvedMotionMode, isWindowVisible),
    [isWindowVisible, resolvedMotionMode],
  );
  const inspectorMotionRef = React.useRef<HTMLDivElement | null>(null);

  if (canTempCloneInSession && tempCloneFormOpen) {
    return (
      <div
        className="flex select-none flex-col overflow-hidden p-2"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setTempCloneFormOpen(false);
          }
        }}
      >
        <TempCloneInlineForm
          mode="session"
          projectId={projectId}
          targetNodeId={targetNodeId}
          disabled={anyBusy}
          onCompleted={() => {
            onTempCloneAttached?.();
          }}
          onClose={() => setTempCloneFormOpen(false)}
        />
      </div>
    );
  }

  const inspectedDiscovered =
    inspectedRow && !inspectedRow.isTempClone && inspectedRow.repoId
      ? (discoveredByRepoId.get(inspectedRow.repoId) ?? [])
      : [];
  const inspectedShowAutoAttach = Boolean(
    isSessionMode &&
      supportsTempCloneWorktree &&
      inspectedRow?.matchedMount &&
      !inspectedRow.isTempClone &&
      !inspectedRow.matchedMount.isWorktree &&
      onToggleAutoAttachNewWorktrees,
  );
  const inspectorKey = inspectedRow?.rowKey ?? '__empty__';

  return (
    <div
      data-slot="project-split-popover"
      className="grid min-h-[380px] select-none grid-cols-1 overflow-hidden sm:grid-cols-[260px_minmax(0,1fr)]"
    >
      {/* 左轨：项目与工作区台账（彻底零工作树堆叠） */}
      <div className="flex flex-col border-b border-[var(--hovercard-hairline)] p-2 sm:border-b-0 sm:border-r">
        <PopoverSearchRow
          value={query}
          onChange={(nextValue) => {
            setQuery(nextValue);
            setCursor(0);
            setFocusedWorkspace(null);
          }}
          inputRef={searchInputRef}
          onKeyDown={handleSearchKeyDown}
          clearOnEscape={false}
          focusOnClear
          placeholder={
            workspace
              ? t('popover.searchWorkspacesOrProjectsPlaceholder')
              : t('popover.searchProjectsPlaceholder')
          }
          ariaLabel={
            workspace
              ? t('popover.searchWorkspacesOrProjectsAria')
              : t('popover.searchProjectsAria')
          }
          clearAriaLabel={t('popover.clearSearchAria')}
        />

        {/* 异常/告警反馈区（仅存在时柔和展开） */}
        {missingMounts.length > 0 ||
        forceConflict ||
        errorText ||
        workspace?.loading ||
        workspaceError ? (
          <div className="mt-1.5 space-y-1.5">
            {missingMounts.length > 0 ? (
              <div
                role="alert"
                data-slot="missing-mount-alert"
                className="flex items-start gap-2 rounded-lg bg-amber/10 px-2.5 py-2 text-[11px] text-foreground"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div>
                    {t('popover.missingMountNotice', {
                      names: missingMounts.map((m) => m.mountAlias).join(t('common.listSeparator')),
                    })}
                  </div>
                  {onOpenProjectSettings ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onOpenProjectSettings(missingMounts[0]?.repoId || undefined);
                      }}
                      className="font-medium text-emphasis underline-offset-4 hover:underline cursor-pointer"
                    >
                      {t('popover.viewProjectDetail')}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {forceConflict ? (
              <div
                role="alert"
                data-slot="write-lock-conflict"
                className="space-y-2 rounded-lg bg-amber/10 p-2.5 text-[11px]"
              >
                <p className="text-foreground">{forceConflict.message}</p>
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px]"
                    onClick={onCancelForceConflict}
                  >
                    {t('popover.waitFinish')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-6 px-2 text-[11px]"
                    disabled={anyBusy}
                    onClick={() => void onConfirmForceConflict?.()}
                  >
                    {t('popover.forceAction')}
                  </Button>
                </div>
              </div>
            ) : null}

            {errorText ? (
              <div
                role="alert"
                className="rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11px] text-destructive"
              >
                <ErrorMessage error={errorText} action={t('popover.updateProjectFailed')} />
              </div>
            ) : null}

            {workspace?.loading ? (
              <div
                role="status"
                className="px-2 py-0.5 text-[11px] text-muted-foreground"
              >
                {t('popover.loadingProjectsAndWorkspaces')}
              </div>
            ) : workspaceError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md bg-destructive/8 px-2 py-1 text-[11px]"
              >
                <ErrorMessage error={workspaceError} action={t('popover.updateWorkspaceFailed')} />
                <button
                  type="button"
                  className="shrink-0 cursor-pointer text-emphasis hover:underline"
                  onClick={() => {
                    setActionError(null);
                    workspace?.refresh();
                  }}
                >
                  {t('popover.refreshRetry')}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 左轨滚动主体 */}
        <div
          ref={listRef}
          className="mt-1.5 max-h-[180px] flex-1 space-y-2.5 overflow-y-auto sm:max-h-[304px]"
        >
          {allRows.length === 0 && !groups.length && !workspace?.loading && !workspace?.error ? (
            <PopoverEmptyState
              title={t('popover.emptyLibraryTitle')}
              description={t('popover.emptyLibraryDesc')}
            />
          ) : orderedRows.length === 0 ? (
            workspace?.loading || workspace?.error ? null : (
              <div className="py-5 text-center text-[11.5px] text-muted-foreground">
                {workspace
                  ? t('popover.noMatchWorkspacesOrProjects', { query: query.trim() })
                  : t('popover.noMatchProjectFolders', { query: query.trim() })}
              </div>
            )
          ) : (
            <>
              {linkedRows.length > 0 ? (
                <div className="space-y-0.5">
                  <PopoverSectionLabel
                    title={
                      <span>
                        {t('popover.linkedSection')}{' '}
                        <span className="font-mono tabular">({linkedRows.length})</span>
                      </span>
                    }
                    trailing={
                      hasAnyLinked && onClearAll ? (
                        <button
                          type="button"
                          disabled={anyBusy}
                          onClick={() => {
                            onCloseWorktree?.();
                            void onClearAll();
                          }}
                          className="shrink-0 text-[11px] font-normal text-emphasis hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {t('popover.clearAllLinks')}
                        </button>
                      ) : null
                    }
                  />
                  <div className="space-y-0.5">
                    {linkedRows.map((row, idx) => renderRailRepoRow(row, idx))}
                  </div>
                </div>
              ) : null}

              {groups.length > 0 ? (
                <div className="space-y-0.5" data-slot="workspace-group">
                  <PopoverSectionLabel
                    title={t('common.workspaces')}
                    trailing={
                      <span className="inline-flex items-center gap-1.5">
                        {!trimmedQuery && workspace && workspace.presets.length > 5 ? (
                          <button
                            type="button"
                            className="shrink-0 cursor-pointer font-normal text-emphasis hover:underline"
                            onClick={() => setShowAll(!showAll)}
                          >
                            {showAll ? t('popover.collapseList') : t('popover.viewAllList')}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="shrink-0 cursor-pointer font-normal text-muted-foreground hover:text-foreground"
                          onClick={manage}
                        >
                          {t('popover.manageWorkspaces')}
                        </button>
                      </span>
                    }
                  />
                  {groups.map((group, idx) => (
                    <WorkspaceCommandRow
                      key={group.preset.workspaceId}
                      row={group}
                      focused={focusedIndex === linkedRows.length + idx}
                      disabled={groupDisabled}
                      onHover={() => setFocusedIndex(linkedRows.length + idx)}
                      onAction={() => void activateGroup(group)}
                    />
                  ))}
                </div>
              ) : null}

              {libraryRows.length > 0 ? (
                <div className="space-y-0.5">
                  <PopoverSectionLabel
                    title={
                      <span>
                        {t('library.title')}{' '}
                        <span className="font-mono tabular">({libraryRows.length})</span>
                      </span>
                    }
                  />
                  <div className="space-y-0.5">
                    {libraryRows.map((row, idx) =>
                      renderRailRepoRow(row, linkedRows.length + groups.length + idx),
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* 左轨底部快捷动作区 */}
        {canTempCloneInSession || onOpenProjectSettings || workspace ? (
          <div className="mt-2 space-y-0.5 border-t border-[var(--hovercard-hairline)] pt-1.5">
            {canTempCloneInSession ? (
              <PopoverActionRow
                data-slot="temp-clone-entry-btn"
                disabled={anyBusy}
                onClick={() => {
                  onCloseWorktree?.();
                  setTempCloneFormOpen(true);
                }}
                icon={<Globe className="size-3.5 text-emphasis" strokeWidth={1.75} />}
              >
                {t('tempClone.entryButton')}
              </PopoverActionRow>
            ) : null}

            {onOpenProjectSettings || workspace ? (
              <div className="flex items-center gap-1">
                {onOpenProjectSettings ? (
                  <PopoverActionRow
                    onClick={() => {
                      onCloseWorktree?.();
                      onClose?.();
                      onOpenProjectSettings();
                    }}
                    icon={<FolderPlus className="size-3.5 text-emphasis" strokeWidth={1.75} />}
                  >
                    {t('popover.addLocalFolder')}
                  </PopoverActionRow>
                ) : (
                  <div className="flex-1" />
                )}
                {workspace && groups.length === 0 ? (
                  <ActionTooltip content={t('popover.manageWorkspaces')} side="top">
                    <button
                      type="button"
                      aria-label={t('popover.manageWorkspaces')}
                      onClick={manage}
                      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                    >
                      <Layers className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </ActionTooltip>
                ) : null}
                {onOpenProjectSettings ? (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseWorktree?.();
                      onClose?.();
                      onOpenProjectSettings();
                    }}
                    className="shrink-0 rounded-md px-2 py-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                  >
                    {t('popover.manageLibrary')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 右栏：选中仓库的实时工作目录与上下文检视（纯原地高斯模糊切换，终态归零 filter: none） */}
      <div
        data-slot="project-inspector-pane"
        className="flex min-w-0 flex-col bg-[var(--hovercard-well)] p-2.5"
      >
        <m.div
          key={inspectorKey}
          ref={inspectorMotionRef}
          initial={inspectorBlurPreset.enter.initial}
          animate={inspectorBlurPreset.enter.animate}
          transition={inspectorBlurPreset.enter.transition}
          onAnimationComplete={() => clearInlineMotionFilter(inspectorMotionRef.current)}
          className="flex min-h-0 flex-1 flex-col"
        >
          {!inspectedRow ? (
            <div className="flex flex-1 flex-col items-start justify-center gap-2 px-3 py-6">
              <div className="text-[12.5px] font-semibold text-foreground">
                {t('popover.emptyInspectorTitle')}
              </div>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                {t('popover.emptyInspectorDesc')}
              </p>
            </div>
          ) : inspectedRow.isTempClone && inspectedRow.matchedMount ? (
            <div className="flex flex-1 flex-col justify-between gap-4 p-1.5">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Globe className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} />
                  <span className="truncate text-[13px] font-semibold text-foreground">
                    {inspectedRow.displayName}
                  </span>
                  <span className="shrink-0 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emphasis">
                    {t('tempClone.badge')}
                  </span>
                </div>
                {inspectedRow.branchLabel ? (
                  <div className="inline-flex items-center gap-1 rounded-sm bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                    <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
                    <span>{inspectedRow.branchLabel}</span>
                  </div>
                ) : null}
                <div
                  className="break-all rounded-md bg-muted/45 px-2.5 py-2 font-mono text-[11px] text-muted-foreground select-text"
                  title={inspectedRow.rawPath}
                >
                  {inspectedRow.rawPath}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--hovercard-hairline)] pt-2.5">
                {isSessionMode && onPromoteTempClone ? (
                  <button
                    type="button"
                    disabled={anyBusy}
                    data-slot="temp-clone-promote-btn"
                    onClick={() => {
                      onClose?.();
                      onPromoteTempClone(inspectedRow.matchedMount!);
                    }}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-emphasis/35 bg-emphasis/12 px-2.5 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20 disabled:opacity-50"
                  >
                    <FolderPlus className="size-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{t('tempClone.promoteAction')}</span>
                  </button>
                ) : null}
                {onRemoveTempClone ? (
                  <button
                    type="button"
                    disabled={anyBusy}
                    onClick={() => void onRemoveTempClone(inspectedRow.matchedMount!)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:border-destructive/40 hover:bg-destructive/8 hover:text-destructive disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{t('popover.removeTempCloneAction')}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : inspectedRow.isMissing ? (
            <div className="flex flex-1 flex-col items-start justify-center gap-3 px-2 py-4">
              <div className="flex items-center gap-2 text-amber">
                <AlertTriangle className="size-4 shrink-0" strokeWidth={1.75} />
                <span className="text-[12.5px] font-semibold">{inspectedRow.displayName}</span>
              </div>
              <p className="font-mono text-[11px] text-muted-foreground">{inspectedRow.shortPath}</p>
              <p className="text-[11.5px] text-muted-foreground">
                {t('popover.missingMountNotice', { names: inspectedRow.displayName })}
              </p>
              {onOpenProjectSettings ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onOpenProjectSettings(inspectedRow.repoId || undefined);
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-amber/40 bg-amber/12 px-2.5 text-[11.5px] font-medium text-amber tx-fast cursor-pointer hover:bg-amber/20"
                >
                  {t('popover.relocate')}
                </button>
              ) : null}
            </div>
          ) : inspectedRow.branchMount ? (
            <ProjectBranchPopoverCard
              variant="inspector"
              mount={inspectedRow.branchMount}
              worktrees={worktreesByMountId[inspectedRow.branchMount.mountId] ?? []}
              loading={loadingWtMountId === inspectedRow.branchMount.mountId}
              busy={anyBusy}
              allowCreateBranch={allowCreateBranch || (!isSessionMode && supportsTempCloneWorktree)}
              onSwitchWorktree={onSwitchWorktree}
              onAttachWorktree={onAttachWorktree}
              mountedTargetPaths={mountedTargetPaths}
              discoveredWorktrees={inspectedDiscovered}
              attachingWorktreePath={attachingWorktreePath}
              onAttachDiscoveredWorktree={onAttachDiscoveredWorktree}
              onDismissDiscoveredWorktree={onDismissDiscoveredWorktree}
              showAutoAttachSwitch={inspectedShowAutoAttach}
              autoAttachNewWorktrees={Boolean(inspectedRow.matchedMount?.autoAttachNewWorktrees)}
              autoAttachBusy={Boolean(
                inspectedRow.matchedMount &&
                  autoAttachBusyMountId === inspectedRow.matchedMount.mountId,
              )}
              onToggleAutoAttachNewWorktrees={onToggleAutoAttachNewWorktrees}
              onClose={onClose}
            />
          ) : (
            <div className="flex flex-1 flex-col items-start justify-center gap-2.5 px-2.5 py-4">
              <div className="text-[13px] font-semibold text-foreground">
                {inspectedRow.displayName}
              </div>
              <div
                className="max-w-full truncate font-mono text-[11px] text-muted-foreground"
                title={inspectedRow.rawPath}
              >
                {inspectedRow.shortPath}
              </div>
              {inspectedRow.branchLabel ? (
                <div className="inline-flex items-center gap-1 rounded-sm bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                  <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
                  <span>{inspectedRow.branchLabel}</span>
                </div>
              ) : null}
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                {t('popover.unlinkedRepoInspectorHint')}
              </p>
              <button
                type="button"
                disabled={anyBusy}
                onClick={() => void onToggleRepo(inspectedRow.repoId, inspectedRow.matchedMount)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-emphasis/35 bg-emphasis/12 px-3 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20 disabled:opacity-50"
              >
                <Plus className="size-3.5 shrink-0" strokeWidth={1.9} />
                <span>{t('popover.linkRepoAction')}</span>
              </button>
            </div>
          )}
        </m.div>
      </div>
    </div>
  );
};
ProjectCommandPopoverBody.displayName = 'ProjectCommandPopoverBody';

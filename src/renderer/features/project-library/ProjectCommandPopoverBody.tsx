/**
 * `[Renderer]` 项目与分支切换无头命令面板主体及二级 Worktree 选择卡（`design/0016`、`design/0051`、`design/0057`）。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Popover } from '@base-ui/react/popover';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  FolderPlus,
  GitBranch,
  Globe,
  Loader2,
  Plus,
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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  buildDraftProjectMounts,
  formatMountDisplayTarget,
  resolveEffectiveDraftMountSpecs,
} from '@/stores/project.store';
import { projectSelection, workspaceRows } from './workspaceSelection';
import { WorkspaceCommandRow } from './WorkspaceCommandRow';
import { TempCloneInlineForm } from './TempCloneInlineForm';
import { WorktreeDiscoveredBanner } from './WorktreeDiscoveredBanner';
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
 * {@link ProjectBranchPopoverCard} 二级分支选择卡片的输入属性。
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
  /** 请求关闭当前二级分支卡片回调。 */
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
  /** 会话模式下的当前虚拟项目 ID（供临时克隆内联表单与新工作目录发现条使用）。 */
  projectId?: string;
  /** 可选目标设备节点 ID。 */
  targetNodeId?: string;
  /** 当前忙碌操作键（用于局部加载指示与防重锁）。 */
  busyKey: string | null;
  /** 当前打开二级分支卡片的 `mountId`。 */
  expandedMountId: string | null;
  /** 正在拉取独立工作目录列表的 `mountId`。 */
  loadingWtMountId: string | null;
  /** 按 `mountId` 缓存的独立工作目录列表。 */
  worktreesByMountId: Readonly<Record<string, readonly WorktreeCandidate[]>>;
  /** 勾选或取消关联仓库回调。 */
  onToggleRepo: (repoId: string, matchedMount?: ProjectMount__Output) => Promise<void> | void;
  /** 可选一键取消全部关联回调。 */
  onClearAll?: () => Promise<void> | void;
  /** 打开或收起某已关联项目的二级分支选择卡片。 */
  onToggleWorktree: (mount: ProjectMount__Output) => Promise<void> | void;
  /** 可选显式关闭指定（或当前）二级分支卡片回调，用于避免跨行切换竞态。 */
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
  /** 是否在二级分支卡片底部允许原地输入新建分支目录。 */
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

/**
 * 归一化路径并兼容 macOS `/private/tmp` 与 `/tmp`、`/private/var` 与 `/var` 别名比对。
 */
function isSameNormalizedPath(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const norm = (value: string) =>
    value
      .replace(/\\/g, '/')
      .replace(/\/+$/, '')
      .replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
  return norm(a) === norm(b);
}

// ==============================
// 内部列表项模型
// ==============================

interface CommandRepoRow {
  readonly rowKey: string;
  readonly repoId: string;
  readonly displayName: string;
  readonly rawPath: string;
  readonly shortPath: string;
  readonly checked: boolean;
  readonly matchedMount?: ProjectMount__Output;
  /** 用于触发二级分支卡片的目标挂载对象（含草稿态未勾选 Git 仓库直选工作目录占位）。 */
  readonly branchMount?: ProjectMount__Output;
  readonly branchLabel?: string;
  readonly isCoexistingMount?: boolean;
  readonly isTempClone: boolean;
  readonly isMissing: boolean;
}

interface CommandRepoRowItemProps {
  row: CommandRepoRow;
  isSessionMode: boolean;
  supportsTempCloneWorktree: boolean;
  flatIndex: number;
  isFocused: boolean;
  isRowBusy: boolean;
  anyBusy: boolean;
  isExpanded: boolean;
  wtList: readonly WorktreeCandidate[];
  loadingWt: boolean;
  allowCreateBranch: boolean;
  mountedTargetPaths: readonly string[];
  autoAttachBusy: boolean;
  onHover: (index: number) => void;
  onToggleRepo: (repoId: string, matchedMount?: ProjectMount__Output) => Promise<void> | void;
  onRemoveTempClone?: (mount: ProjectMount__Output) => Promise<void> | void;
  onPromoteTempClone?: (mount: ProjectMount__Output) => void;
  onToggleWorktree: (mount: ProjectMount__Output) => Promise<void> | void;
  onCloseBranchPopover: (mount?: ProjectMount__Output) => void;
  onSwitchWorktree: (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; createBranch?: string; resetToOrigin?: boolean },
  ) => Promise<void> | void;
  onAttachWorktree?: (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; worktreeBranch?: string; createBranch?: string },
  ) => Promise<void> | void;
  onToggleAutoAttachNewWorktrees?: (
    mount: ProjectMount__Output,
    enabled: boolean,
  ) => Promise<void> | void;
  onOpenProjectSettings?: () => void;
  onCloseMain?: () => void;
}

const CommandRepoRowItem: React.FC<CommandRepoRowItemProps> = ({
  row,
  isSessionMode,
  supportsTempCloneWorktree,
  flatIndex,
  isFocused,
  isRowBusy,
  anyBusy,
  isExpanded,
  wtList,
  loadingWt,
  allowCreateBranch,
  mountedTargetPaths,
  autoAttachBusy,
  onHover,
  onToggleRepo,
  onRemoveTempClone,
  onPromoteTempClone,
  onToggleWorktree,
  onCloseBranchPopover,
  onSwitchWorktree,
  onAttachWorktree,
  onToggleAutoAttachNewWorktrees,
  onOpenProjectSettings,
  onCloseMain,
}) => {
  const { t } = useAppTranslation('projects');
  // 锚定到整行容器（覆盖主卡片全宽内缩 8px），确保二级分支卡片无论向右还是碰撞向左翻转都停靠在主卡片外侧 8px，绝不遮挡主卡片
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const showAutoAttachSwitch = Boolean(
    isSessionMode &&
      supportsTempCloneWorktree &&
      row.matchedMount &&
      !row.isTempClone &&
      !row.matchedMount.isWorktree &&
      onToggleAutoAttachNewWorktrees,
  );

  return (
    <div
      ref={rowRef}
      data-focused={isFocused}
      data-slot={row.matchedMount ? 'mounted-repo-item' : undefined}
      data-mount-kind={row.isTempClone ? 'temp_clone' : undefined}
      onMouseEnter={() => onHover(flatIndex)}
      className={cn(
        'group flex items-center gap-2 rounded-md px-2.5 py-2 tx-fast',
        isExpanded
          ? 'bg-accent/90 ring-1 ring-border/70'
          : isFocused
            ? 'bg-accent/80'
            : row.checked
              ? 'bg-accent/35'
              : 'hover:bg-accent/65',
      )}
    >
      {/* 左侧主勾选区域 */}
      <button
        type="button"
        disabled={anyBusy}
        data-slot="repo-mount-option"
        data-repo-id={row.repoId}
        data-mount-id={row.matchedMount?.mountId}
        aria-pressed={row.checked}
        onClick={() => {
          if (isExpanded && row.branchMount) {
            onCloseBranchPopover(row.branchMount);
          }
          if (row.isTempClone && row.matchedMount && onRemoveTempClone) {
            void onRemoveTempClone(row.matchedMount);
            return;
          }
          void onToggleRepo(row.repoId, row.matchedMount);
        }}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer disabled:opacity-60"
      >
        <span
          className={cn(
            'flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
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
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {row.displayName}
            </span>
            {row.isTempClone ? (
              <span
                data-slot="temp-clone-badge"
                title={t('tempClone.badgeTooltip')}
                className="shrink-0 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-emphasis"
              >
                {t('tempClone.badge')}
              </span>
            ) : null}
            {row.isCoexistingMount && !row.isTempClone ? (
              <span
                data-slot="coexisting-mount-badge"
                className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-muted-foreground"
              >
                {row.matchedMount?.isWorktree ? t('popover.coexistingBranch') : t('common.mainDir')}
              </span>
            ) : null}
            {row.isMissing ? (
              <span className="shrink-0 rounded bg-amber/15 px-1.5 py-0.5 text-[10px] font-medium text-amber">
                {t('popover.dirMissing')}
              </span>
            ) : null}
          </span>
          <span
            className="mt-0.5 block truncate font-mono text-[10.5px] text-muted-foreground"
            title={row.rawPath}
          >
            {row.shortPath}
          </span>
        </span>
      </button>

      {/* 临时克隆挂载：隐藏分支切换器，提供只读引用徽标与「转正保存到项目库」入口 */}
      {row.isTempClone && row.matchedMount ? (
        <div className="flex shrink-0 items-center gap-1">
          {row.branchLabel ? (
            <span
              data-slot="temp-clone-ref-pill"
              className="inline-flex max-w-[84px] items-center gap-1 truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
            >
              <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{row.branchLabel}</span>
            </span>
          ) : null}
          {isSessionMode && onPromoteTempClone ? (
            <button
              type="button"
              disabled={anyBusy}
              data-slot="temp-clone-promote-btn"
              title={t('tempClone.promoteAction')}
              onClick={() => {
                onCloseMain?.();
                onPromoteTempClone(row.matchedMount!);
              }}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1.5 text-[10.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/18 disabled:opacity-50"
            >
              <FolderPlus className="size-3 shrink-0" strokeWidth={1.75} />
              <span className="max-w-[96px] truncate">{t('tempClone.promoteAction')}</span>
            </button>
          ) : null}
        </div>
      ) : row.branchMount ? (
        row.isMissing ? (
          onOpenProjectSettings ? (
            <button
              type="button"
              onClick={() => {
                onCloseMain?.();
                onOpenProjectSettings();
              }}
              className="shrink-0 rounded-md border border-amber/35 bg-amber/12 px-2 py-1 text-[11px] font-medium text-amber tx-fast cursor-pointer hover:bg-amber/20"
            >
              {t('popover.relocate')}
            </button>
          ) : null
        ) : (
          <Popover.Root
            open={isExpanded}
            onOpenChange={(nextOpen) => {
              if (!row.branchMount) return;
              if (nextOpen) {
                if (!isExpanded) {
                  void onToggleWorktree(row.branchMount);
                }
              } else if (isExpanded) {
                onCloseBranchPopover(row.branchMount);
              }
            }}
          >
            <Popover.Trigger
              type="button"
              disabled={anyBusy}
              data-slot="project-branch-pill"
              aria-expanded={isExpanded}
              title={t('popover.branchPillTitle')}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-sm border px-2 py-0.5 font-mono text-[11px] font-medium tx-fast cursor-pointer disabled:opacity-60',
                isExpanded
                  ? 'border-[color-mix(in_srgb,var(--verdor-lapis)_55%,transparent)] bg-[color-mix(in_srgb,var(--verdor-lapis)_24%,transparent)] text-[var(--label-file)] shadow-xs'
                  : 'border-[color-mix(in_srgb,var(--verdor-lapis)_34%,transparent)] bg-[color-mix(in_srgb,var(--verdor-lapis)_13%,transparent)] text-[var(--label-file)] hover:bg-[color-mix(in_srgb,var(--verdor-lapis)_21%,transparent)]',
              )}
            >
              <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
              <span className="max-w-[96px] truncate">{row.branchLabel || t('common.mainDir')}</span>
              <ChevronRight
                className={cn(
                  'size-3 shrink-0 opacity-75 transition-transform duration-150',
                  isExpanded && 'translate-x-0.5 opacity-100',
                )}
                strokeWidth={1.85}
              />
            </Popover.Trigger>

            <Popover.Portal>
              <Popover.Positioner
                anchor={rowRef}
                side="right"
                align="start"
                sideOffset={16}
                alignOffset={-8}
                collisionPadding={12}
                className="z-[calc(var(--z-popover)+1)]"
              >
                <Popover.Popup
                  data-slot="project-branch-popover"
                  aria-label={t('popover.branchPopoverAria', { name: row.displayName })}
                  className="prokit-sub-popup popover-glass w-[min(272px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
                >
                  <ProjectBranchPopoverCard
                    mount={row.branchMount}
                    worktrees={wtList}
                    loading={loadingWt}
                    busy={anyBusy}
                    allowCreateBranch={allowCreateBranch}
                    onSwitchWorktree={onSwitchWorktree}
                    onAttachWorktree={onAttachWorktree}
                    mountedTargetPaths={mountedTargetPaths}
                    showAutoAttachSwitch={showAutoAttachSwitch}
                    autoAttachNewWorktrees={Boolean(row.matchedMount?.autoAttachNewWorktrees)}
                    autoAttachBusy={autoAttachBusy}
                    onToggleAutoAttachNewWorktrees={onToggleAutoAttachNewWorktrees}
                    onClose={() => onCloseBranchPopover(row.branchMount)}
                  />
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )
      ) : null}
    </div>
  );
};

// ==============================
// 导出二级分支与独立工作目录选择卡片
// ==============================

/**
 * `[Renderer]` 二级侧滑弹出卡片：独立承载单个项目的分支与独立工作目录切换、搜索与原地新建。
 *
 * @remarks
 * 通过与一级文件夹命令面板空间解耦，确保主项目列表高度稳定不被挤压，同时赋予多分支切换、
 * 路径核对与新建分支充裕的阅读和交互空间。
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
  showAutoAttachSwitch = false,
  autoAttachNewWorktrees = false,
  autoAttachBusy = false,
  onToggleAutoAttachNewWorktrees,
  onClose,
}) => {
  const { t } = useAppTranslation('projects');
  const [branchQuery, setBranchQuery] = React.useState('');
  const [newBranchName, setNewBranchName] = React.useState('');

  const trimmedBranchQuery = branchQuery.trim().toLowerCase();
  const filteredWorktrees = React.useMemo(() => {
    if (!trimmedBranchQuery) return worktrees;
    return worktrees.filter((wt) => {
      const hay = `${wt.branch ?? ''} ${wt.path}`.toLowerCase();
      return hay.includes(trimmedBranchQuery);
    });
  }, [trimmedBranchQuery, worktrees]);

  const showFilterBar = !loading && worktrees.length >= 4;

  return (
    <div data-slot="project-branch-card" className="flex flex-col overflow-hidden">
      {/* 1. 顶部无头锚点：>= 4 条分支用内嵌柔底搜索行，< 4 条用无底色微标题 */}
      {showFilterBar ? (
        <PopoverSearchRow
          value={branchQuery}
          onChange={setBranchQuery}
          placeholder={t('popover.filterBranchPlaceholder', { alias: mount.mountAlias })}
          ariaLabel={t('popover.filterBranchAria')}
          clearAriaLabel={t('popover.clearBranchFilterAria')}
          trailingSlot={
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
              {worktrees.length}
            </span>
          }
        />
      ) : (
        <PopoverSectionLabel
          title={
            <span className="inline-flex min-w-0 items-center gap-1">
              <span className="truncate">{t('popover.branchSectionTitle', { alias: mount.mountAlias })}</span>
              {!loading && worktrees.length > 0 ? (
                <span className="shrink-0 font-mono text-[10.5px] opacity-80 tabular">
                  ({worktrees.length})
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
      )}

      {showFilterBar && mount.isWorktree ? (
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

      {/* 2. 中段独立工作目录 / 分支清单 */}
      <div className="mt-1 max-h-[220px] overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.8} />
            <span>{t('popover.loadingWorktrees')}</span>
          </div>
        ) : worktrees.length === 0 ? (
          <PopoverEmptyState
            title={t('popover.emptyWorktreesTitle')}
            description={t('popover.emptyWorktreesDesc')}
          />
        ) : filteredWorktrees.length === 0 ? (
          <div className="py-5 text-center text-[11.5px] text-muted-foreground">
            {t('popover.noMatchingBranch', { query: branchQuery.trim() })}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filteredWorktrees.map((wt) => {
              const isCurrent = isSameNormalizedPath(wt.path, mount.activeTargetPath);
              const isOrigin = isSameNormalizedPath(wt.path, mount.originRootPath);
              const alreadyMountedElsewhere =
                !isCurrent &&
                mountedTargetPaths.some((mountedPath) => isSameNormalizedPath(mountedPath, wt.path));
              const branchTitle = wt.branch || formatShortDisplayPath(wt.path);
              return (
                <div
                  key={wt.path}
                  className={cn(
                    'group flex w-full items-center gap-1 rounded-md px-1.5 py-1 tx-fast',
                    isCurrent
                      ? 'bg-emphasis/10 text-emphasis'
                      : 'text-foreground/90 hover:bg-accent/70',
                  )}
                >
                  <button
                    type="button"
                    data-slot="branch-option-row"
                    data-current={isCurrent ? 'true' : 'false'}
                    disabled={busy || isCurrent}
                    onClick={async () => {
                      await onSwitchWorktree(mount, { targetWorktreePath: wt.path });
                      onClose?.();
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2 rounded-sm px-1 py-0.5 text-left cursor-pointer disabled:cursor-default"
                  >
                    <GitBranch
                      className={cn(
                        'mt-0.5 size-3.5 shrink-0',
                        isCurrent
                          ? 'text-emphasis'
                          : 'text-muted-foreground group-hover:text-foreground',
                      )}
                      strokeWidth={1.8}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-[12px] font-medium">
                          {branchTitle}
                        </span>
                        {isOrigin ? (
                          <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-muted-foreground">
                            {t('common.mainDir')}
                          </span>
                        ) : null}
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground"
                        title={wt.path}
                      >
                        {formatShortDisplayPath(wt.path)}
                      </div>
                    </div>
                  </button>
                  {isCurrent ? (
                    <span className="inline-flex shrink-0 items-center px-1 text-emphasis">
                      <Check className="size-3.5" strokeWidth={2.2} />
                    </span>
                  ) : alreadyMountedElsewhere ? (
                    <span
                      data-slot="branch-already-mounted-badge"
                      className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    >
                      {t('popover.alreadyParallel')}
                    </span>
                  ) : onAttachWorktree ? (
                    <button
                      type="button"
                      data-slot="branch-parallel-attach-btn"
                      disabled={busy}
                      title={t('popover.attachParallelTitle')}
                      onClick={async () => {
                        await onAttachWorktree(mount, {
                          targetWorktreePath: wt.path,
                          worktreeBranch: wt.branch,
                        });
                        onClose?.();
                      }}
                      className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-sm border border-border/80 bg-card/85 px-1.5 text-[10.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:border-emphasis/40 hover:bg-emphasis/10 hover:text-emphasis disabled:opacity-50"
                    >
                      <Plus className="size-2.5" strokeWidth={2} />
                      <span>{t('popover.attachParallel')}</span>
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 末行紧凑内联新建条（支持原地切换新建或并列挂载新建分支目录） */}
      {allowCreateBranch ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const branch = newBranchName.trim();
            if (!branch || busy) return;
            await onSwitchWorktree(mount, { createBranch: branch });
            setNewBranchName('');
            onClose?.();
          }}
          className="mt-1.5 flex items-center gap-1 rounded-md border border-transparent bg-muted/55 p-1 pl-2 tx-fast focus-within:border-primary/40 focus-within:bg-background/80"
        >
          <input
            type="text"
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            placeholder={t('popover.newBranchPlaceholder')}
            aria-label={t('popover.newBranchAria')}
            disabled={busy}
            className="h-6 min-w-0 flex-1 select-text bg-transparent font-mono text-[11px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
          />
          {onAttachWorktree ? (
            <button
              type="button"
              data-slot="branch-parallel-create-btn"
              disabled={busy || !newBranchName.trim()}
              title={t('popover.createParallelTitle')}
              onClick={async () => {
                const branch = newBranchName.trim();
                if (!branch || busy) return;
                await onAttachWorktree(mount, { createBranch: branch });
                setNewBranchName('');
                onClose?.();
              }}
              className={cn(
                'inline-flex h-6 shrink-0 items-center gap-0.5 rounded-sm px-1.5 text-[11px] font-medium tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                newBranchName.trim()
                  ? 'border border-emphasis/30 bg-card text-emphasis hover:bg-emphasis/10'
                  : 'text-muted-foreground',
              )}
            >
              <Plus className="size-3" strokeWidth={1.9} />
              <span>{t('popover.attachParallel')}</span>
            </button>
          ) : null}
          <button
            type="submit"
            disabled={busy || !newBranchName.trim()}
            title={t('popover.createSwitchTitle')}
            className={cn(
              'inline-flex h-6 shrink-0 items-center gap-1 rounded-sm px-2 text-[11px] font-medium tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
              newBranchName.trim()
                ? 'bg-emphasis/14 text-emphasis hover:bg-emphasis/20'
                : 'text-muted-foreground',
            )}
          >
            {busy ? (
              <Loader2 className="size-3 spin-slow" strokeWidth={1.75} />
            ) : (
              <>
                <Plus className="size-3" strokeWidth={1.9} />
                <span>{t('common.create')}</span>
              </>
            )}
          </button>
        </form>
      ) : null}

      {/* 4. 已挂载 Git 主项目底部：自动挂入后续新建工作目录开关（design/0105） */}
      {showAutoAttachSwitch && onToggleAutoAttachNewWorktrees ? (
        <div
          data-slot="worktree-auto-attach-row"
          title={t('worktreeDiscovery.autoAttachSwitchDesc')}
          className="mt-1.5 flex items-center justify-between gap-2 rounded-md bg-muted/45 px-2 py-1.5"
        >
          <span className="min-w-0 truncate text-[11px] text-foreground/90">
            {t('worktreeDiscovery.autoAttachSwitchLabel')}
          </span>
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
  );
};
ProjectBranchPopoverCard.displayName = 'ProjectBranchPopoverCard';

// ==============================
// 导出 Raycast 式文件夹命令弹出层主体
// ==============================

/**
 * `[Renderer]` 方向二（Raycast × Linear Command Popover）项目文件夹与独立工作目录选择器主体。
 *
 * @remarks
 * 供顶栏 {@link ProjectMountCapsule} 与输入舱底座 {@link SessionContextStrip} 共享复用：
 * - 置顶无边框一体搜索栏（支持 `↑↓` 键盘焦点、`Enter` 切换关联、`Esc` 先清词再关弹层）；
 * - 「已关联 / 虚拟工作区 / 项目库」统一检索和键盘导航，保留项目短路径；
 * - 已关联行内放置青金石藏蓝分支微丸，点击通过嵌套 `@base-ui/react/popover` 在侧边弹出独立二级分支卡片
 *   {@link ProjectBranchPopoverCard}（主列表零挤压，空间不足自动翻转）；
 * - 贴底动作脚栏直达「添加本地文件夹…」与「管理项目库 →」。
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
  const allRows = React.useMemo<CommandRepoRow[]>(() => {
    const rows: CommandRepoRow[] = [];
    const linkedCountByRepo = new Map<string, number>();
    if (selection.linked) {
      for (const { repoId, mount } of selection.linked) {
        if (!repoId || mount.mountKind === 'temp_clone') continue;
        linkedCountByRepo.set(repoId, (linkedCountByRepo.get(repoId) ?? 0) + 1);
      }
    }
    function append(repoId: string, checked: boolean, matchedMount?: ProjectMount__Output) {
      const repo = selection.byId.get(repoId);
      if (!repo && !matchedMount) return;
      const isTempClone = matchedMount?.mountKind === 'temp_clone';
      const rawPath = matchedMount
        ? formatMountDisplayTarget(matchedMount) || (isTempClone ? t('tempClone.remoteTargetFallback') : '')
        : repo?.originRootPath || '';
      const shortPath = isTempClone ? rawPath : formatShortDisplayPath(rawPath);
      const isCoexistingMount = Boolean(
        matchedMount && !isTempClone && repoId && (linkedCountByRepo.get(repoId) ?? 0) > 1,
      );
      const isGitRepo = repo ? repo.gitMeta?.isGitRepo !== false : true;
      let branchMount: ProjectMount__Output | undefined;
      if (!isTempClone) {
        if (matchedMount && (isSessionMode || supportsTempCloneWorktree)) {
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
        branchLabel: matchedMount?.activeWorktreeBranch || matchedMount?.cloneRef || undefined,
        isCoexistingMount,
        isTempClone,
        isMissing: matchedMount?.status === 'missing',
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
  }, [isSessionMode, selection, supportsTempCloneWorktree, t]);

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
      else if (/ABORTED|NOT_FOUND|^(10|5) /.test(reason)) setActionError(t('popover.errorWorkspaceChanged'));
      else if (/FAILED_PRECONDITION|^9 /.test(reason)) setActionError(t('popover.errorProjectUnavailable'));
      else setActionError(reason || t('popover.errorRetryRefresh'));
    }
  };

  // 加入后已关联区会变长，焦点随工作区移动，避免再次按 Enter 误删项目。
  const groupIndex = focusedWorkspace ? groups.findIndex((group) => group.preset.workspaceId === focusedWorkspace) : -1;
  const focusedIndex = groupIndex >= 0 ? linkedRows.length + groupIndex : Math.min(cursor, Math.max(0, orderedRows.length - 1));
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

  const hasAnyLinked = React.useMemo(
    () => allRows.some((row) => row.checked),
    [allRows],
  );

  const closeBranchPopover = React.useCallback(
    (mount?: ProjectMount__Output) => {
      if (onCloseWorktree) {
        onCloseWorktree(mount?.mountId);
        return;
      }
      if (mount && expandedMountId === mount.mountId) {
        void onToggleWorktree(mount);
      }
    },
    [expandedMountId, onCloseWorktree, onToggleWorktree],
  );

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      if (orderedRows.length === 0) return;
      event.preventDefault();
      setFocusedIndex((focusedIndex + 1) % orderedRows.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      if (orderedRows.length === 0) return;
      event.preventDefault();
      setFocusedIndex((focusedIndex - 1 + orderedRows.length) % orderedRows.length);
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

  const renderRepoRow = (row: CommandRepoRow, flatIndex: number) => {
    const branchId = row.branchMount?.mountId;
    const isRowBusy =
      (row.repoId ? busyKey === row.repoId : false) ||
      (row.matchedMount ? busyKey === row.matchedMount.mountId : false) ||
      (branchId ? busyKey === `wt:${branchId}` : false);
    const isExpanded = Boolean(branchId && expandedMountId === branchId);
    const wtList = branchId ? (worktreesByMountId[branchId] ?? []) : [];

    return (
      <CommandRepoRowItem
        key={row.rowKey}
        row={row}
        isSessionMode={isSessionMode}
        supportsTempCloneWorktree={supportsTempCloneWorktree}
        flatIndex={flatIndex}
        isFocused={flatIndex === focusedIndex}
        isRowBusy={isRowBusy}
        anyBusy={anyBusy}
        isExpanded={isExpanded}
        wtList={wtList}
        loadingWt={Boolean(branchId && loadingWtMountId === branchId)}
        allowCreateBranch={allowCreateBranch || (!isSessionMode && supportsTempCloneWorktree)}
        mountedTargetPaths={mountedTargetPaths}
        autoAttachBusy={Boolean(
          row.matchedMount && autoAttachBusyMountId === row.matchedMount.mountId,
        )}
        onHover={setFocusedIndex}
        onToggleRepo={onToggleRepo}
        onRemoveTempClone={onRemoveTempClone}
        onPromoteTempClone={onPromoteTempClone}
        onToggleWorktree={onToggleWorktree}
        onCloseBranchPopover={closeBranchPopover}
        onSwitchWorktree={onSwitchWorktree}
        onAttachWorktree={onAttachWorktree}
        onToggleAutoAttachNewWorktrees={onToggleAutoAttachNewWorktrees}
        onOpenProjectSettings={onOpenProjectSettings}
        onCloseMain={onClose}
      />
    );
  };

  const canTempCloneInSession = Boolean(isSessionMode && supportsTempCloneWorktree && projectId);

  if (canTempCloneInSession && tempCloneFormOpen) {
    return (
      <div className="flex select-none flex-col overflow-hidden p-1.5">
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

  return (
    <div className="flex select-none flex-col overflow-hidden p-1.5">
      {/* 1. 顶部内嵌柔底搜索行（无横线、无重页眉） */}
      <PopoverSearchRow
        value={query}
        onChange={(nextValue) => {
          setQuery(nextValue);
          setCursor(0);
          setFocusedWorkspace(null);
          if (expandedMountId) {
            onCloseWorktree?.();
          }
        }}
        inputRef={searchInputRef}
        onKeyDown={handleSearchKeyDown}
        clearOnEscape={false}
        focusOnClear
        placeholder={workspace ? t('popover.searchWorkspacesOrProjectsPlaceholder') : t('popover.searchProjectsPlaceholder')}
        ariaLabel={workspace ? t('popover.searchWorkspacesOrProjectsAria') : t('popover.searchProjectsAria')}
        clearAriaLabel={t('popover.clearSearchAria')}
      />

      {/* 异常/告警反馈区（仅存在时柔和展开，无全宽横线） */}
      {missingMounts.length > 0 || forceConflict || errorText ? (
        <div className="mt-1.5 space-y-1.5">
          {missingMounts.length > 0 ? (
            <div
              role="alert"
              data-slot="missing-mount-alert"
              className="flex items-start gap-2 rounded-lg bg-amber/10 px-2.5 py-2 text-[11.5px] text-foreground"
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
              className="space-y-2 rounded-lg bg-amber/10 p-2.5 text-[11.5px]"
            >
              <p className="text-foreground">{forceConflict.message}</p>
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  onClick={onCancelForceConflict}
                >
                  {t('popover.waitFinish')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-7 px-2 text-[11px]"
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
              className="rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive"
            >
              <ErrorMessage error={errorText} action={t('popover.updateProjectFailed')} />
            </div>
          ) : null}
        </div>
      ) : null}

      {workspace ? (
        <div className="mt-1 flex items-center justify-between gap-2 px-2 py-0.5 text-[11px] text-muted-foreground">
          {workspace.loading ? (
            <span role="status" className="truncate">{t('popover.loadingProjectsAndWorkspaces')}</span>
          ) : workspaceError ? (
            <div role="alert" className="flex min-w-0 items-center gap-2">
              <ErrorMessage error={workspaceError} action={t('popover.updateWorkspaceFailed')} />
              <button
                type="button"
                className="shrink-0 cursor-pointer text-emphasis hover:underline"
                onClick={() => {
                  setActionError(null);
                  workspace.refresh();
                }}
              >
                {t('popover.refreshRetry')}
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="ml-auto shrink-0 cursor-pointer rounded-sm px-1 py-0.5 hover:bg-accent hover:text-foreground"
            onClick={manage}
          >
            {t('popover.manageWorkspaces')}
          </button>
        </div>
      ) : null}

      {/* 新发现独立工作目录轻提示条（仅会话态且存在未忽略候选时呈现） */}
      {isSessionMode &&
      supportsTempCloneWorktree &&
      projectId &&
      discoveredWorktrees.length > 0 &&
      onAttachDiscoveredWorktree &&
      onDismissDiscoveredWorktree ? (
        <div className="mt-1.5">
          <WorktreeDiscoveredBanner
            projectId={projectId}
            candidates={discoveredWorktrees}
            attachingPath={attachingWorktreePath}
            onAttach={onAttachDiscoveredWorktree}
            onDismiss={onDismissDiscoveredWorktree}
            variant="inline"
          />
        </div>
      ) : null}

      {/* 2. 已关联、虚拟工作区与其余项目共享同一键盘顺序 */}
      <div ref={listRef} className="mt-1.5 max-h-[300px] space-y-2.5 overflow-y-auto">
        {allRows.length === 0 && !groups.length && !workspace?.loading && !workspace?.error ? (
          <PopoverEmptyState
            title={t('popover.emptyLibraryTitle')}
            description={t('popover.emptyLibraryDesc')}
          />
        ) : orderedRows.length === 0 ? workspace?.loading || workspace?.error ? null : (
          <div className="py-5 text-center text-[11.5px] text-muted-foreground">
            {workspace
              ? t('popover.noMatchWorkspacesOrProjects', { query: query.trim() })
              : t('popover.noMatchProjectFolders', { query: query.trim() })}
          </div>
        ) : (
          <>
            {linkedRows.length > 0 ? (
              <div className="space-y-0.5">
                <PopoverSectionLabel
                  title={
                    <span>
                      {t('popover.linkedSection')} <span className="font-mono tabular">({linkedRows.length})</span>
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
                  {linkedRows.map((row, idx) => renderRepoRow(row, idx))}
                </div>
              </div>
            ) : null}

            {groups.length > 0 ? (
              <div className="space-y-0.5" data-slot="workspace-group">
                <PopoverSectionLabel
                  title={t('common.workspaces')}
                  trailing={
                    !trimmedQuery && workspace && workspace.presets.length > 5 ? (
                      <button
                        type="button"
                        className="shrink-0 cursor-pointer font-normal text-emphasis hover:underline"
                        onClick={() => setShowAll(!showAll)}
                      >
                        {showAll ? t('popover.collapseList') : t('popover.viewAllList')}
                      </button>
                    ) : null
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
                      {t('library.title')} <span className="font-mono tabular">({libraryRows.length})</span>
                    </span>
                  }
                />
                <div className="space-y-0.5">
                  {libraryRows.map((row, idx) =>
                    renderRepoRow(row, linkedRows.length + groups.length + idx),
                  )}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* 3. 远端临时克隆入口（仅在已开启对话的顶栏「添加项目」面板且节点支持 temp_clone_worktree_v1 时展示） */}
      {canTempCloneInSession ? (
        <div className="mt-1.5">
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
        </div>
      ) : null}

      {/* 4. 末行双端自然融入动作（零横线、零脚栏底色） */}
      {onOpenProjectSettings ? (
        <div className="mt-1 flex items-center gap-1">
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
        </div>
      ) : null}
    </div>
  );
};
ProjectCommandPopoverBody.displayName = 'ProjectCommandPopoverBody';

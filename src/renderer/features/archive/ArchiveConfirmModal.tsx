/**
 * `[Renderer]` 会话归档四阶段风险确认弹窗（单条 + 批量统一，`design/0042`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（零工程黑话、中文引号）与 `spec/0008`（100% 语义 Token、零左竖线装饰条、
 * 零 `transition-all` 与入场 `ease-in`、基于 `@base-ui/react` 无头原语、壳体默认 `user-select: none`）：
 * - 单条模式分四个阶段逐项明示对话与队列、后台任务、直挂主项目提醒（仅提醒不托管）与受管工作树处置；
 * - 常规独占工作树默认拍 N 天快照并安全移除目录，支持切换暂保留目录；
 * - 不可拍快照工作树默认保留目录，显式强删须勾选高危二次确认后才解锁主按钮（高危 `destructive` 态）；
 * - 批量模式顶部展示四桶统计，默认跳过高风险/待发队列项，取消跳过时对异常工作树安全降级为仅保留目录；
 * - 提交期遇 TOCTOU 漂移时保持弹窗开启、展示漂移横幅并刷新最新风险评估，绝不踢出当前对话。
 */

import * as React from 'react';
import { Checkbox } from '@base-ui/react/checkbox';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  FolderGit2,
  FolderInput,
  GitBranch,
  Globe,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  ArchiveSessionPreviewItem__Output,
  ArchiveSessionRequest,
  ArchiveTempCloneAction__Output,
  ArchiveTempClonePreview__Output,
  ArchiveWorktreeAction__Output,
  ArchiveWorktreePreview__Output,
  SessionSummary__Output as Session,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import {
  classifyBatchItems,
  countLocalOnlyQueuedMessages,
  defaultTempCloneAction,
  getDefaultWorktreeAction,
  hasTempCloneForceDiscardMissingConfirm,
  isDirtyOrFailedTempClone,
  isNormalExclusiveWorktree,
  isPreviewSessionBusy,
  isUnsnapshotableWorktree,
  normalizeRiskReasonCode,
  sumMainRepoDirtyCount,
} from './archiveHelpers';

// ==============================
// 导出属性与决策载荷契约
// ==============================

/** 批量归档确认后逐条执行的计划项。 */
export interface ArchiveBatchExecutionEntry {
  readonly session: Session;
  readonly request: ArchiveSessionRequest & { sessionId: string };
  readonly clearLocalQueue: boolean;
}

/** 用户在四阶段确认弹窗点选确认后交由宿主执行的完整决策载荷。 */
export interface ArchiveConfirmDecision {
  /** 单条模式提交的归档请求载荷。 */
  readonly request?: ArchiveSessionRequest & { sessionId: string };
  /** 批量模式提交的逐条归档计划。 */
  readonly batchPlan?: readonly ArchiveBatchExecutionEntry[];
  /** 批量模式中自动跳过的已置顶会话数。 */
  readonly batchPinnedCount?: number;
  /** 批量模式中因勾选保护而跳过的高风险/待处理会话数。 */
  readonly batchSkippedRiskyCount?: number;
  /** 归档成功后需要清空前端本机队列的会话清单。 */
  readonly clearLocalQueues: readonly Session[];
  /** 当前节点生效的快照保留天数（`0` 表示暂不自动释放）。 */
  readonly snapshotRetentionDays: number;
  /** 是否处于旧版服务降级模式（不支持预检）。 */
  readonly legacyMode: boolean;
  /** 单条模式各工作树选定的处置动作（用于精确匹配事后 Toast）。 */
  readonly selectedActions?: Readonly<Record<string, ArchiveWorktreeAction__Output>>;
  /** 单条模式是否存在受管工作树挂载。 */
  readonly hasWorktrees?: boolean;
  /** 单条模式各临时克隆挂载选定的处置动作（`design/0105`）。 */
  readonly mountTempCloneActions?: Readonly<Record<string, ArchiveTempCloneAction__Output>>;
  /** 单条模式是否已勾选强制丢弃临时克隆未保存改动的二次确认（`design/0105`）。 */
  readonly confirmDiscardTempClone?: boolean;
}

/** {@link ArchiveConfirmModal} 组件输入属性。 */
export interface ArchiveConfirmModalProps {
  readonly open: boolean;
  readonly batch: boolean;
  readonly groupName?: string;
  readonly sessions: readonly Session[];
  readonly loading: boolean;
  readonly submitting: boolean;
  readonly legacyMode: boolean;
  readonly previewItems: readonly ArchiveSessionPreviewItem__Output[];
  readonly snapshotRetentionDays: number;
  readonly driftError: string | null;
  readonly submitError: string | null;
  readonly onRefreshPreview: () => void;
  readonly onCancel: () => void;
  readonly onConfirm: (decision: ArchiveConfirmDecision) => void;
  /** 可选：阶段 4 临时克隆点击「先转正保存到项目库」时的引导回调。 */
  readonly onPromoteTempClone?: (mountId: string) => void;
}

// ==============================
// 私有语义子组件（无头 Checkbox / Radio / 徽标 / 阶段卡）
// ==============================

type SemanticTone = 'neutral' | 'safe' | 'notice' | 'warning' | 'danger';

const CHIP_TONE_CLASS: Readonly<Record<SemanticTone, string>> = {
  neutral: 'border-border bg-muted/60 text-muted-foreground',
  safe: 'border-done/30 bg-done/12 text-done',
  notice: 'border-amber/35 bg-amber/12 text-amber',
  warning: 'border-amber/35 bg-amber/12 text-amber',
  danger: 'border-destructive/35 bg-destructive/12 text-destructive',
};

const STAGE_CARD_TONE_CLASS: Readonly<Record<SemanticTone, string>> = {
  neutral: 'border-border bg-card',
  safe: 'border-border bg-card',
  notice: 'border-amber/35 bg-card',
  warning: 'border-amber/35 bg-card',
  danger: 'border-destructive/35 bg-card',
};

const STAGE_INDEX_TONE_CLASS: Readonly<Record<SemanticTone, string>> = {
  neutral: 'bg-muted text-muted-foreground',
  safe: 'bg-done/12 text-done',
  notice: 'bg-amber/12 text-amber',
  warning: 'bg-amber/12 text-amber',
  danger: 'bg-destructive/12 text-destructive',
};

function StageChip({
  tone = 'neutral',
  className,
  children,
}: {
  readonly tone?: SemanticTone;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight select-none',
        CHIP_TONE_CLASS[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

function StageCard({
  index,
  title,
  badge,
  tone = 'safe',
  dataSlot,
  children,
}: {
  readonly index: string;
  readonly title: string;
  readonly badge: React.ReactNode;
  readonly tone?: SemanticTone;
  readonly dataSlot: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section
      data-slot={dataSlot}
      className={cn(
        'flex flex-col gap-2 rounded-xl border px-3.5 py-3 select-none',
        STAGE_CARD_TONE_CLASS[tone],
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
            STAGE_INDEX_TONE_CLASS[tone],
          )}
        >
          {index}
        </span>
        <h3 className="mr-auto text-[13px] font-medium text-foreground">{title}</h3>
        {badge}
      </div>
      {children}
    </section>
  );
}

function ArchiveCheckbox({
  checked,
  onCheckedChange,
  disabled = false,
  tone = 'primary',
  dataSlot,
  children,
}: {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly tone?: 'primary' | 'destructive';
  readonly dataSlot: string;
  readonly children: React.ReactNode;
}) {
  const checkedStyle =
    tone === 'destructive'
      ? 'data-[checked]:border-destructive data-[checked]:bg-destructive data-[checked]:text-destructive-foreground'
      : 'data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground';

  return (
    <label
      className={cn(
        'flex items-start gap-2.5 text-[12px] leading-relaxed text-foreground select-none',
        disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
      )}
    >
      <Checkbox.Root
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(Boolean(next))}
        disabled={disabled}
        data-slot={dataSlot}
        className={cn(
          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border border-input bg-background tx-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          checkedStyle,
        )}
      >
        <Checkbox.Indicator className="flex items-center justify-center">
          <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
        </Checkbox.Indicator>
      </Checkbox.Root>
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

function WorktreeRadioChoice({
  value,
  selected,
  danger = false,
  disabled = false,
  dataSlot,
  title,
  badge,
  description,
}: {
  readonly value: string;
  readonly selected: boolean;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly dataSlot: string;
  readonly title: React.ReactNode;
  readonly badge?: React.ReactNode;
  readonly description: string;
}) {
  return (
    <label
      data-slot={dataSlot}
      data-selected={selected ? 'true' : 'false'}
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 tx-fast select-none',
        disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
        selected && danger
          ? 'border-destructive bg-destructive/10'
          : selected
            ? 'border-emphasis bg-emphasis/10'
            : 'border-border bg-popover hover:bg-accent/50',
      )}
    >
      <Radio.Root
        value={value}
        disabled={disabled}
        className={cn(
          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border tx-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          selected && danger
            ? 'border-destructive text-destructive'
            : selected
              ? 'border-emphasis text-emphasis'
              : 'border-input text-transparent',
        )}
      >
        <Radio.Indicator className="size-2 rounded-full bg-current" />
      </Radio.Root>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-foreground">
          {title}
          {badge}
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
    </label>
  );
}

// ==============================
// 导出四阶段归档确认弹窗组件
// ==============================

/**
 * `[Renderer]` 统一承载单条与批量会话归档确认的居中四阶段弹窗。
 */
export const ArchiveConfirmModal: React.FC<ArchiveConfirmModalProps> = ({
  open,
  batch,
  groupName,
  sessions,
  loading,
  submitting,
  legacyMode,
  previewItems,
  snapshotRetentionDays,
  driftError,
  submitError,
  onRefreshPreview,
  onCancel,
  onConfirm,
  onPromoteTempClone,
}) => {
  const { t } = useAppTranslation(['chat', 'diagnostics']);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);

  const [discardQueueConfirmed, setDiscardQueueConfirmed] = React.useState(false);
  const [worktreeActions, setWorktreeActions] = React.useState<
    Record<string, ArchiveWorktreeAction__Output>
  >({});
  const [confirmForceByMount, setConfirmForceByMount] = React.useState<Record<string, boolean>>({});
  const [tempCloneActions, setTempCloneActions] = React.useState<
    Record<string, ArchiveTempCloneAction__Output>
  >({});
  const [confirmDiscardTempCloneByMount, setConfirmDiscardTempCloneByMount] = React.useState<
    Record<string, boolean>
  >({});
  const [batchSkipRisky, setBatchSkipRisky] = React.useState(true);
  const [batchDetailsExpanded, setBatchDetailsExpanded] = React.useState(false);

  const singleSession = sessions[0] ?? null;
  const singlePreview = !batch ? previewItems[0] ?? null : null;

  // 每次打开弹窗时重置交互态，避免跨会话遗留勾选状态。
  React.useEffect(() => {
    if (!open) return;
    setDiscardQueueConfirmed(false);
    setConfirmForceByMount({});
    setConfirmDiscardTempCloneByMount({});
    setBatchSkipRisky(true);
    setBatchDetailsExpanded(false);
  }, [open, batch, singleSession?.sessionId]);

  // 预检加载完成或 TOCTOU 漂移刷新后，对齐每个受管工作树与临时克隆的合法动作选项。
  React.useEffect(() => {
    if (!open || batch || !singlePreview) return;
    setWorktreeActions((prev) => {
      const next: Record<string, ArchiveWorktreeAction__Output> = {};
      for (const wt of singlePreview.worktrees) {
        const existing = prev[wt.mountKey];
        if (wt.dirMissing || wt.isShared) {
          next[wt.mountKey] = 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE';
        } else if (wt.canSnapshot) {
          next[wt.mountKey] =
            existing === 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE' ||
            existing === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE'
              ? existing
              : getDefaultWorktreeAction(wt);
        } else {
          next[wt.mountKey] =
            existing === 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT' &&
            wt.canForceRemove
              ? existing
              : 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE';
        }
      }
      return next;
    });
    setConfirmForceByMount((prev) => {
      const next: Record<string, boolean> = {};
      for (const wt of singlePreview.worktrees) {
        if (isUnsnapshotableWorktree(wt) && wt.canForceRemove && prev[wt.mountKey]) {
          next[wt.mountKey] = true;
        }
      }
      return next;
    });
    const tempClones = singlePreview.tempCloneMounts ?? [];
    setTempCloneActions((prev) => {
      const next: Record<string, ArchiveTempCloneAction__Output> = {};
      for (const tc of tempClones) {
        const existing = prev[tc.mountId];
        if (isDirtyOrFailedTempClone(tc)) {
          next[tc.mountId] =
            existing === 'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY' ||
            existing === 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP'
              ? existing
              : defaultTempCloneAction(tc);
        } else {
          next[tc.mountId] =
            existing === 'ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN' ||
            existing === 'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY'
              ? existing
              : defaultTempCloneAction(tc);
        }
      }
      return next;
    });
    setConfirmDiscardTempCloneByMount((prev) => {
      const next: Record<string, boolean> = {};
      for (const tc of tempClones) {
        if (isDirtyOrFailedTempClone(tc) && prev[tc.mountId]) {
          next[tc.mountId] = true;
        }
      }
      return next;
    });
  }, [open, batch, singlePreview]);

  const sessionsById = React.useMemo(
    () => new Map<string, Session>(sessions.map((item) => [item.sessionId, item])),
    [sessions],
  );

  // ==============================
  // 单条模式状态推导
  // ==============================

  const singleLocalQueueCount = React.useMemo(
    () => (!batch && singleSession ? countLocalOnlyQueuedMessages(singleSession) : 0),
    [batch, singleSession, open, singlePreview],
  );
  const singleTotalQueued = (singlePreview?.pendingDeliveryCount ?? 0) + singleLocalQueueCount;
  const singleIsBusy = singlePreview ? isPreviewSessionBusy(singlePreview) : false;
  const singleWorktrees = singlePreview?.worktrees ?? [];
  const singleTempClones = singlePreview?.tempCloneMounts ?? [];
  const singleMainRepos = singlePreview?.mainRepos ?? [];
  const singleHasDangerWorktree = singleWorktrees.some(isUnsnapshotableWorktree);
  const singleIsDanger =
    singleHasDangerWorktree || singlePreview?.highestRisk === 'ARCHIVE_RISK_LEVEL_DANGER';

  const resolveWtAction = React.useCallback(
    (wt: ArchiveWorktreePreview__Output): ArchiveWorktreeAction__Output =>
      worktreeActions[wt.mountKey] ?? getDefaultWorktreeAction(wt),
    [worktreeActions],
  );

  const resolveTempCloneAction = React.useCallback(
    (tc: ArchiveTempClonePreview__Output): ArchiveTempCloneAction__Output =>
      tempCloneActions[tc.mountId] ?? defaultTempCloneAction(tc),
    [tempCloneActions],
  );

  const singleSelectedForceMounts = singleWorktrees.filter(
    (wt) =>
      isUnsnapshotableWorktree(wt) &&
      wt.canForceRemove &&
      resolveWtAction(wt) === 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT',
  );
  const singleAnyForceSelected = singleSelectedForceMounts.length > 0;
  const singleAnyTempCloneForceSelected = singleTempClones.some(
    (tc) =>
      resolveTempCloneAction(tc) === 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP',
  );
  const singleAnyForceDanger = singleAnyForceSelected || singleAnyTempCloneForceSelected;
  const singleAnyRemoveSelected = singleWorktrees.some(
    (wt) =>
      isNormalExclusiveWorktree(wt) &&
      resolveWtAction(wt) === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
  );
  const singleHasActionableWorktree = singleWorktrees.some(
    (wt) => !wt.dirMissing && !wt.isShared,
  );
  const singleQueueMissingConfirm = singleTotalQueued > 0 && !discardQueueConfirmed;
  const singleForceMissingConfirm = singleSelectedForceMounts.some(
    (wt) => !confirmForceByMount[wt.mountKey],
  );
  const singleTempCloneForceMissingConfirm = hasTempCloneForceDiscardMissingConfirm(
    singleTempClones,
    tempCloneActions,
    confirmDiscardTempCloneByMount,
  );
  const singleCanSubmit =
    Boolean(singleSession) &&
    !loading &&
    !submitting &&
    !singleQueueMissingConfirm &&
    !singleForceMissingConfirm &&
    !singleTempCloneForceMissingConfirm;

  const handlePromoteTempCloneClick = React.useCallback(
    (mountId: string) => {
      if (submitting) return;
      if (onPromoteTempClone) {
        onPromoteTempClone(mountId);
        return;
      }
      onCancel();
      useProjectStore.getState().requestOpenMountPopover();
    },
    [onCancel, onPromoteTempClone, submitting],
  );

  // ==============================
  // 批量模式状态推导
  // ==============================

  const batchSummary = React.useMemo(() => {
    if (!batch) {
      return {
        classified: [] as ReturnType<typeof classifyBatchItems>['classified'],
        counts: { safe: 0, notice: 0, danger: 0, pinned: 0 },
      };
    }
    return classifyBatchItems(previewItems, sessionsById, pinnedSessionIds);
  }, [batch, previewItems, sessionsById, pinnedSessionIds]);

  const batchSafeAndNoticeCount = batchSummary.counts.safe + batchSummary.counts.notice;
  const batchTargetItems = React.useMemo(
    () =>
      batchSummary.classified.filter((entry) => {
        if (entry.bucket === 'pinned') return false;
        if (batchSkipRisky && entry.bucket === 'danger') return false;
        return true;
      }),
    [batchSkipRisky, batchSummary.classified],
  );
  const batchCanSubmit = !loading && !submitting && batchTargetItems.length > 0;

  // ==============================
  // 确认提交构造
  // ==============================

  const handleSingleConfirm = () => {
    if (!singleSession || !singleCanSubmit) return;
    const clearLocalQueues =
      singleLocalQueueCount > 0 && discardQueueConfirmed ? [singleSession] : [];

    if (legacyMode) {
      onConfirm({
        request: {
          sessionId: singleSession.sessionId,
          force: singleIsBusy,
        },
        clearLocalQueues,
        snapshotRetentionDays,
        legacyMode: true,
        hasWorktrees: false,
      });
      return;
    }

    const mountWorktreeActions: Record<string, ArchiveWorktreeAction__Output> = {};
    for (const wt of singleWorktrees) {
      mountWorktreeActions[wt.mountKey] = resolveWtAction(wt);
    }

    const mountTempCloneActions: Record<string, ArchiveTempCloneAction__Output> = {};
    for (const tc of singleTempClones) {
      mountTempCloneActions[tc.mountId] = resolveTempCloneAction(tc);
    }
    const hasTempClones = Object.keys(mountTempCloneActions).length > 0;
    const confirmDiscardTempClone =
      singleAnyTempCloneForceSelected && !singleTempCloneForceMissingConfirm;

    const actionableActions = singleWorktrees
      .filter((wt) => !wt.dirMissing && !wt.isShared)
      .map((wt) => mountWorktreeActions[wt.mountKey]);
    let topAction: ArchiveWorktreeAction__Output = 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED';
    if (singleWorktrees.length === 1) {
      topAction = mountWorktreeActions[singleWorktrees[0].mountKey];
    } else if (actionableActions.length > 0) {
      const unique = new Set(actionableActions);
      topAction =
        unique.size === 1 ? actionableActions[0] : 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE';
    }

    const confirmDiscardForce =
      singleAnyForceSelected && singleSelectedForceMounts.every((wt) => confirmForceByMount[wt.mountKey]);

    onConfirm({
      request: {
        sessionId: singleSession.sessionId,
        force: singleIsBusy,
        reclaimWorktree: topAction === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
        worktreeAction: topAction,
        confirmDiscardUntrackedOrUnsnapshotable: confirmDiscardForce,
        ...(Object.keys(mountWorktreeActions).length > 0 ? { mountWorktreeActions } : {}),
        ...(hasTempClones ? { mountTempCloneActions } : {}),
        ...(confirmDiscardTempClone ? { confirmDiscardTempClone: true } : {}),
        clearPendingDeliveries: singleTotalQueued > 0 && discardQueueConfirmed,
      },
      clearLocalQueues,
      snapshotRetentionDays,
      legacyMode: false,
      selectedActions: mountWorktreeActions,
      hasWorktrees: singleWorktrees.length > 0,
      ...(hasTempClones ? { mountTempCloneActions } : {}),
      ...(confirmDiscardTempClone ? { confirmDiscardTempClone: true } : {}),
    });
  };

  const handleBatchConfirm = () => {
    if (!batchCanSubmit) return;
    const plan: ArchiveBatchExecutionEntry[] = [];
    const clearLocalQueues: Session[] = [];

    for (const entry of batchTargetItems) {
      const { item, session, localQueueCount } = entry;
      const busy = isPreviewSessionBusy(item);
      const hasQueue = item.pendingDeliveryCount + localQueueCount > 0;
      if (localQueueCount > 0) {
        clearLocalQueues.push(session);
      }

      if (legacyMode) {
        plan.push({
          session,
          request: {
            sessionId: session.sessionId,
            force: busy,
          },
          clearLocalQueue: localQueueCount > 0,
        });
        continue;
      }

      // 批量模式绝不静默强删：正常独占工作树拍快照并移除，异常/共享/缺失一律安全走 KEEP_WORKTREE；
      // 临时克隆干净项自动清理，存在未保存改动或探测失败项一律安全保留目录。
      const mountWorktreeActions: Record<string, ArchiveWorktreeAction__Output> = {};
      for (const wt of item.worktrees) {
        mountWorktreeActions[wt.mountKey] = isNormalExclusiveWorktree(wt)
          ? 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE'
          : 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE';
      }
      const mountTempCloneActions: Record<string, ArchiveTempCloneAction__Output> = {};
      for (const tc of item.tempCloneMounts ?? []) {
        mountTempCloneActions[tc.mountId] = defaultTempCloneAction(tc);
      }
      const hasNormalWt = item.worktrees.some(isNormalExclusiveWorktree);
      const hasUnsnapshotableWt = item.worktrees.some(isUnsnapshotableWorktree);
      const topAction: ArchiveWorktreeAction__Output =
        hasNormalWt && !hasUnsnapshotableWt
          ? 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE'
          : item.worktrees.length > 0
            ? 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE'
            : 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED';

      plan.push({
        session,
        request: {
          sessionId: session.sessionId,
          force: busy,
          reclaimWorktree: topAction === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
          worktreeAction: topAction,
          confirmDiscardUntrackedOrUnsnapshotable: false,
          ...(Object.keys(mountWorktreeActions).length > 0 ? { mountWorktreeActions } : {}),
          ...(Object.keys(mountTempCloneActions).length > 0 ? { mountTempCloneActions } : {}),
          clearPendingDeliveries: hasQueue,
        },
        clearLocalQueue: localQueueCount > 0,
      });
    }

    onConfirm({
      batchPlan: plan,
      batchPinnedCount: batchSummary.counts.pinned,
      batchSkippedRiskyCount: batchSkipRisky ? batchSummary.counts.danger : 0,
      clearLocalQueues,
      snapshotRetentionDays,
      legacyMode,
    });
  };

  // ==============================
  // 阶段内容渲染辅助
  // ==============================

  const singleTitleText = singleSession?.title || singlePreview?.title || t('archive.untitled');

  const headerTitle = batch
    ? groupName
      ? t('archive.modal.batch.titleNamed', { group: groupName })
      : t('archive.modal.batch.title')
    : singleIsDanger
      ? t('archive.modal.titleDanger')
      : t('archive.modal.title');

  const headerSubtitle = batch
    ? t('archive.modal.batch.subtitle', { count: batchSummary.classified.length || sessions.length })
    : legacyMode
      ? t('archive.modal.subtitleLegacy', { title: singleTitleText })
      : singleIsDanger
        ? t('archive.modal.subtitleDanger', { title: singleTitleText })
        : singleMainRepos.length > 0 && singleWorktrees.length === 0
          ? t('archive.modal.subtitleMainOnly', { title: singleTitleText })
          : t('archive.modal.subtitle', { title: singleTitleText });

  const renderSingleStage1 = (item: ArchiveSessionPreviewItem__Output) => {
    const tone: SemanticTone = singleIsBusy || singleTotalQueued > 0 ? 'warning' : 'safe';
    let badgeText = t('archive.modal.stage1.badgeIdle');
    if (singleIsBusy && singleTotalQueued > 0) {
      badgeText = t('archive.modal.stage1.badgeRunningAndQueue');
    } else if (singleTotalQueued > 0) {
      badgeText = t('archive.modal.stage1.badgePendingQueue');
    } else if (item.isRunning) {
      badgeText = t('archive.modal.stage1.badgeRunning');
    } else if (item.pendingApprovalCount > 0) {
      badgeText = t('archive.modal.stage1.badgePendingApproval');
    } else if (item.activeSubsessionCount > 0) {
      badgeText = t('archive.modal.stage1.badgeRunning');
    }

    let primaryDesc = t('archive.modal.stage1.descIdle');
    if (item.isRunning && (item.activeSubsessionCount > 0 || item.pendingApprovalCount > 0)) {
      primaryDesc = t('archive.modal.stage1.descRunningWithSubAndApproval', {
        subsessions: item.activeSubsessionCount,
        approvals: item.pendingApprovalCount,
      });
    } else if (item.isRunning) {
      primaryDesc = t('archive.modal.stage1.descRunning');
    } else if (item.pendingApprovalCount > 0) {
      primaryDesc = t('archive.modal.stage1.descApprovalOnly', {
        approvals: item.pendingApprovalCount,
      });
    } else if (item.activeSubsessionCount > 0) {
      primaryDesc = t('archive.modal.stage1.descSubsessionOnly', {
        subsessions: item.activeSubsessionCount,
      });
    }

    return (
      <StageCard
        index="1"
        title={t('archive.modal.stage1.title')}
        tone={tone}
        dataSlot="archive-stage-1"
        badge={
          <StageChip tone={tone}>
            {tone === 'safe' ? (
              <Check className="size-3" strokeWidth={2} aria-hidden="true" />
            ) : (
              <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{badgeText}</span>
          </StageChip>
        }
      >
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          {primaryDesc}
          {singleTotalQueued > 0 ? ` ${t('archive.modal.stage1.descQueue', { count: singleTotalQueued })}` : ''}
        </p>
        {singleTotalQueued > 0 ? (
          <ArchiveCheckbox
            checked={discardQueueConfirmed}
            onCheckedChange={setDiscardQueueConfirmed}
            disabled={submitting}
            dataSlot="archive-discard-queue-checkbox"
          >
            {singleIsBusy
              ? t('archive.modal.stage1.confirmDiscardQueueAndAbort', { count: singleTotalQueued })
              : t('archive.modal.stage1.confirmDiscardQueue', { count: singleTotalQueued })}
          </ArchiveCheckbox>
        ) : null}
      </StageCard>
    );
  };

  const renderSingleStage2 = (item: ArchiveSessionPreviewItem__Output) => {
    const hasTasks = item.sessionBackgroundTaskCount > 0;
    const hasBrowser = item.hasBrowserSession;
    const tone: SemanticTone = hasTasks || hasBrowser ? 'warning' : 'safe';

    const desc =
      hasTasks && hasBrowser
        ? t('archive.modal.stage2.descTasksAndBrowser', { tasks: item.sessionBackgroundTaskCount })
        : hasTasks
          ? t('archive.modal.stage2.descTasks', { tasks: item.sessionBackgroundTaskCount })
          : hasBrowser
            ? t('archive.modal.stage2.descBrowserOnly')
            : t('archive.modal.stage2.descNone');

    return (
      <StageCard
        index="2"
        title={t('archive.modal.stage2.title')}
        tone={tone}
        dataSlot="archive-stage-2"
        badge={
          <StageChip tone={tone}>
            {tone === 'safe' ? (
              <Check className="size-3" strokeWidth={2} aria-hidden="true" />
            ) : (
              <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>
              {tone === 'safe'
                ? t('archive.modal.stage2.badgeNone')
                : t('archive.modal.stage2.badgeWillStop')}
            </span>
          </StageChip>
        }
      >
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">{desc}</p>
      </StageCard>
    );
  };

  const renderSingleStage3 = (item: ArchiveSessionPreviewItem__Output) => {
    if (legacyMode || item.mainRepos.length === 0) return null;
    const hasNotice = item.mainRepos.some((repo) => repo.isDirty || repo.statusUnavailable);
    const tone: SemanticTone = hasNotice ? 'notice' : 'safe';

    return (
      <StageCard
        index="3"
        title={t('archive.modal.stage3.title')}
        tone={tone}
        dataSlot="archive-stage-3"
        badge={
          <StageChip tone={tone}>
            <span>
              {hasNotice
                ? t('archive.modal.stage3.badgeNotice')
                : t('archive.modal.stage3.badgeClean')}
            </span>
          </StageChip>
        }
      >
        {!hasNotice ? (
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
            {t('archive.modal.stage3.descAllClean', { count: item.mainRepos.length })}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {item.mainRepos.map((repo) => {
              const name = repo.mountAlias || repo.repoId || repo.mountKey;
              return (
                <div
                  key={repo.mountKey || name}
                  className="flex flex-col gap-1.5 rounded-lg bg-muted/50 px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <FolderGit2
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="text-[12.5px] font-medium text-foreground">{name}</span>
                    {repo.currentBranch ? (
                      <StageChip tone="neutral">
                        <GitBranch className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        <span>{repo.currentBranch}</span>
                      </StageChip>
                    ) : null}
                    {repo.statusUnavailable ? (
                      <StageChip tone="notice">
                        {t('archive.modal.stage3.statusUnavailableChip')}
                      </StageChip>
                    ) : repo.isDirty ? (
                      <StageChip tone="notice">
                        {repo.changedFileCount > 0 && repo.untrackedFileCount > 0
                          ? t('archive.modal.stage3.dirtyAndUntrackedChip', {
                              changed: repo.changedFileCount,
                              untracked: repo.untrackedFileCount,
                            })
                          : t('archive.modal.stage3.dirtyChangesChip', {
                              count: Math.max(1, repo.changedFileCount + repo.untrackedFileCount),
                            })}
                      </StageChip>
                    ) : (
                      <StageChip tone="safe">{t('archive.modal.stage3.badgeClean')}</StageChip>
                    )}
                  </div>
                  {repo.statusUnavailable ? (
                    <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                      {t('archive.modal.stage3.statusUnavailableNote')}
                    </p>
                  ) : null}
                </div>
              );
            })}
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {t('archive.modal.stage3.descDirtyNote')}
            </p>
          </div>
        )}
      </StageCard>
    );
  };

  const renderSingleStage4 = (item: ArchiveSessionPreviewItem__Output) => {
    const tempClones = item.tempCloneMounts ?? [];
    if (legacyMode || (item.worktrees.length === 0 && tempClones.length === 0)) return null;

    const anyUnsnapshotable = item.worktrees.some(isUnsnapshotableWorktree);
    const anyNormal = item.worktrees.some(isNormalExclusiveWorktree);
    const anyShared = item.worktrees.some((wt) => wt.isShared);
    const anyDirtyTempClone = tempClones.some(isDirtyOrFailedTempClone);
    const anyInspectFailedTempClone = tempClones.some((tc) => tc.inspectFailed);
    const tone: SemanticTone =
      anyUnsnapshotable || singleAnyTempCloneForceSelected || anyInspectFailedTempClone
        ? 'danger'
        : anyDirtyTempClone
          ? 'warning'
          : anyNormal
            ? 'safe'
            : anyShared
              ? 'notice'
              : 'safe';

    const badgeContent =
      item.worktrees.length === 0 ? (
        anyInspectFailedTempClone ? (
          <>
            <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('diagnostics:archiveTempClone.badgeInspectFailed')}</span>
          </>
        ) : anyDirtyTempClone ? (
          <>
            <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('diagnostics:archiveTempClone.badgeDirty')}</span>
          </>
        ) : (
          <>
            <Check className="size-3" strokeWidth={2} aria-hidden="true" />
            <span>{t('diagnostics:archiveTempClone.badgeClean')}</span>
          </>
        )
      ) : anyUnsnapshotable ? (
        <>
          <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('archive.modal.stage4.badgeCannotSnapshot')}</span>
        </>
      ) : anyNormal ? (
        <>
          <Clock className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>
            {snapshotRetentionDays === 0
              ? t('archive.modal.stage4.badgeCanSnapshotForever')
              : t('archive.modal.stage4.badgeCanSnapshot', { days: snapshotRetentionDays })}
          </span>
        </>
      ) : anyShared ? (
        <span>{t('archive.modal.stage4.badgeShared')}</span>
      ) : (
        <span>{t('archive.modal.stage4.badgeMissing')}</span>
      );

    return (
      <StageCard
        index="4"
        title={
          item.worktrees.length === 0
            ? t('diagnostics:archiveTempClone.stageTitle')
            : t('archive.modal.stage4.title')
        }
        tone={tone}
        dataSlot="archive-stage-4"
        badge={<StageChip tone={tone}>{badgeContent}</StageChip>}
      >
        <div className="flex flex-col gap-2.5">
          {item.worktrees.map((wt) => {
            const name = wt.mountAlias || wt.repoId || wt.mountKey;
            const selectedAction = resolveWtAction(wt);
            const dirtyCount = wt.changedFileCount + wt.untrackedFileCount;

            if (wt.dirMissing || wt.isShared) {
              return (
                <div
                  key={wt.mountKey}
                  data-slot={`archive-worktree-${wt.mountKey}`}
                  className="flex flex-col gap-1.5 rounded-lg bg-muted/50 px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <GitBranch
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="text-[12.5px] font-medium text-foreground">{name}</span>
                    {wt.worktreeBranch ? (
                      <StageChip tone="neutral">{wt.worktreeBranch}</StageChip>
                    ) : null}
                    <StageChip tone={wt.isShared ? 'notice' : 'neutral'}>
                      {wt.isShared
                        ? t('archive.modal.stage4.badgeShared')
                        : t('archive.modal.stage4.badgeMissing')}
                    </StageChip>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    {wt.isShared
                      ? t('archive.modal.stage4.metaShared')
                      : t('archive.modal.stage4.metaMissing')}
                  </p>
                </div>
              );
            }

            if (wt.canSnapshot) {
              const metaText =
                wt.aheadCount > 0 || wt.isDirty || dirtyCount > 0
                  ? t('archive.modal.stage4.metaAheadDirty', {
                      main: wt.mainBranch || 'main',
                      ahead: wt.aheadCount,
                      dirty: dirtyCount,
                    })
                  : t('archive.modal.stage4.metaClean', {
                      main: wt.mainBranch || 'main',
                    });

              return (
                <div
                  key={wt.mountKey}
                  data-slot={`archive-worktree-${wt.mountKey}`}
                  className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <GitBranch
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="text-[12.5px] font-medium text-foreground">{name}</span>
                    {wt.worktreeBranch ? (
                      <StageChip tone="neutral">{wt.worktreeBranch}</StageChip>
                    ) : null}
                    <span className="text-[11.5px] text-muted-foreground">{metaText}</span>
                  </div>
                  <RadioGroup
                    value={selectedAction}
                    disabled={submitting}
                    onValueChange={(next) => {
                      const action = next as ArchiveWorktreeAction__Output;
                      setWorktreeActions((prev) => ({ ...prev, [wt.mountKey]: action }));
                    }}
                    className="flex flex-col gap-1.5"
                  >
                    <WorktreeRadioChoice
                      value="ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE"
                      selected={selectedAction === 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE'}
                      disabled={submitting}
                      dataSlot={`archive-wt-opt-remove-${wt.mountKey}`}
                      title={
                        snapshotRetentionDays === 0
                          ? t('archive.modal.stage4.optionSnapshotAndRemoveTitleForever')
                          : t('archive.modal.stage4.optionSnapshotAndRemoveTitle', {
                              days: snapshotRetentionDays,
                            })
                      }
                      badge={
                        <StageChip tone="safe">
                          {t('archive.modal.stage4.optionSnapshotAndRemoveRecommended')}
                        </StageChip>
                      }
                      description={
                        snapshotRetentionDays === 0
                          ? t('archive.modal.stage4.optionSnapshotAndRemoveDescForever')
                          : t('archive.modal.stage4.optionSnapshotAndRemoveDesc', {
                              days: snapshotRetentionDays,
                            })
                      }
                    />
                    <WorktreeRadioChoice
                      value="ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE"
                      selected={selectedAction === 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE'}
                      disabled={submitting}
                      dataSlot={`archive-wt-opt-keep-${wt.mountKey}`}
                      title={t('archive.modal.stage4.optionKeepTitle')}
                      description={t('archive.modal.stage4.optionKeepDesc')}
                    />
                  </RadioGroup>
                </div>
              );
            }

            // 无法拍完整快照的高风险受管工作树
            const reasonKey = normalizeRiskReasonCode(wt.riskReasonCode);
            const reasonText = t(`archive.modal.stage4.reasons.${reasonKey}`);
            const isForce =
              selectedAction === 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT';

            return (
              <div
                key={wt.mountKey}
                data-slot={`archive-worktree-${wt.mountKey}`}
                className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <GitBranch
                    className="size-3.5 shrink-0 text-destructive"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="text-[12.5px] font-medium text-foreground">{name}</span>
                  {wt.worktreeBranch ? (
                    <StageChip tone="neutral">{wt.worktreeBranch}</StageChip>
                  ) : null}
                  <StageChip tone="danger">{reasonText}</StageChip>
                </div>

                {wt.riskDetail && wt.riskDetail !== reasonText ? (
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground select-text">
                    {wt.riskDetail}
                  </p>
                ) : null}

                {wt.skippedEntries.length > 0 ? (
                  <p className="font-mono text-[11px] leading-relaxed text-muted-foreground select-text">
                    {t('archive.modal.stage4.skippedEntriesLabel', {
                      entries: wt.skippedEntries.join(t('archive.listSeparator')),
                    })}
                  </p>
                ) : null}

                <RadioGroup
                  value={selectedAction}
                  disabled={submitting}
                  onValueChange={(next) => {
                    const action = next as ArchiveWorktreeAction__Output;
                    setWorktreeActions((prev) => ({ ...prev, [wt.mountKey]: action }));
                    if (action !== 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT') {
                      setConfirmForceByMount((prev) => ({ ...prev, [wt.mountKey]: false }));
                    }
                  }}
                  className="flex flex-col gap-1.5"
                >
                  <WorktreeRadioChoice
                    value="ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE"
                    selected={!isForce}
                    disabled={submitting}
                    dataSlot={`archive-wt-opt-keep-${wt.mountKey}`}
                    title={t('archive.modal.stage4.optionKeepUnsnapshotableTitle')}
                    badge={
                      <StageChip tone="safe">
                        {t('archive.modal.stage4.optionKeepUnsnapshotableBadge')}
                      </StageChip>
                    }
                    description={t('archive.modal.stage4.optionKeepUnsnapshotableDesc')}
                  />
                  {wt.canForceRemove ? (
                    <WorktreeRadioChoice
                      value="ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT"
                      selected={isForce}
                      danger
                      disabled={submitting}
                      dataSlot={`archive-wt-opt-force-${wt.mountKey}`}
                      title={
                        <span className="inline-flex items-center gap-1.5 text-destructive">
                          <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('archive.modal.stage4.optionForceRemoveTitle')}</span>
                        </span>
                      }
                      description={t('archive.modal.stage4.optionForceRemoveDesc')}
                    />
                  ) : null}
                </RadioGroup>

                {isForce && wt.canForceRemove ? (
                  <div
                    data-slot="archive-force-danger-box"
                    className="flex flex-col gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5"
                  >
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-destructive">
                      <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('archive.modal.stage4.forceDangerTitle')}</span>
                    </div>
                    <p className="text-[12px] leading-relaxed text-foreground">
                      {t('archive.modal.stage4.forceDangerDesc', { repo: name })}
                    </p>
                    <ArchiveCheckbox
                      checked={Boolean(confirmForceByMount[wt.mountKey])}
                      onCheckedChange={(checked) =>
                        setConfirmForceByMount((prev) => ({ ...prev, [wt.mountKey]: checked }))
                      }
                      disabled={submitting}
                      tone="destructive"
                      dataSlot="archive-force-confirm-checkbox"
                    >
                      {t('archive.modal.stage4.forceDangerCheckbox')}
                    </ArchiveCheckbox>
                  </div>
                ) : null}
              </div>
            );
          })}

          {tempClones.length > 0 ? (
            <div data-slot="archive-stage-4-temp-clones" className="flex flex-col gap-2.5">
              {item.worktrees.length > 0 ? (
                <h4 className="pt-1 text-[12px] font-medium text-muted-foreground">
                  {t('diagnostics:archiveTempClone.stageTitle')}
                </h4>
              ) : null}
              {tempClones.map((tc) => {
                const name = tc.mountAlias || tc.remoteUrl || tc.mountId;
                const branchLabel = tc.activeBranch || tc.cloneRef;
                const dirtyOrFailed = isDirtyOrFailedTempClone(tc);
                const selectedAction = resolveTempCloneAction(tc);
                const isForce =
                  selectedAction === 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP';

                if (!dirtyOrFailed) {
                  return (
                    <div
                      key={tc.mountId}
                      data-slot={`archive-temp-clone-${tc.mountId}`}
                      className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Globe
                          className="size-3.5 shrink-0 text-muted-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="text-[12.5px] font-medium text-foreground">{name}</span>
                        {branchLabel ? <StageChip tone="neutral">{branchLabel}</StageChip> : null}
                        <StageChip tone="safe">
                          {t('diagnostics:archiveTempClone.badgeClean')}
                        </StageChip>
                      </div>
                      {tc.remoteUrl ? (
                        <p
                          className="truncate font-mono text-[11px] text-muted-foreground select-text"
                          title={tc.remoteUrl}
                        >
                          {tc.remoteUrl}
                        </p>
                      ) : null}
                      <RadioGroup
                        value={selectedAction}
                        disabled={submitting}
                        onValueChange={(next) => {
                          const action = next as ArchiveTempCloneAction__Output;
                          setTempCloneActions((prev) => ({ ...prev, [tc.mountId]: action }));
                        }}
                        className="flex flex-col gap-1.5"
                      >
                        <WorktreeRadioChoice
                          value="ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN"
                          selected={selectedAction === 'ARCHIVE_TEMP_CLONE_ACTION_CLEANUP_IF_CLEAN'}
                          disabled={submitting}
                          dataSlot={`archive-tc-opt-cleanup-${tc.mountId}`}
                          title={t('diagnostics:archiveTempClone.badgeClean')}
                          description={t('diagnostics:archiveTempClone.cleanAutoCleanupDesc')}
                        />
                        <WorktreeRadioChoice
                          value="ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY"
                          selected={selectedAction === 'ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY'}
                          disabled={submitting}
                          dataSlot={`archive-tc-opt-keep-${tc.mountId}`}
                          title={t('diagnostics:archiveTempClone.optionKeepTitle')}
                          description={t('diagnostics:archiveTempClone.optionKeepDesc')}
                        />
                      </RadioGroup>
                    </div>
                  );
                }

                return (
                  <div
                    key={tc.mountId}
                    data-slot={`archive-temp-clone-${tc.mountId}`}
                    className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Globe
                        className={cn(
                          'size-3.5 shrink-0',
                          tc.inspectFailed ? 'text-destructive' : 'text-amber',
                        )}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="text-[12.5px] font-medium text-foreground">{name}</span>
                      {branchLabel ? <StageChip tone="neutral">{branchLabel}</StageChip> : null}
                      <StageChip tone={tc.inspectFailed ? 'danger' : 'warning'}>
                        {tc.inspectFailed
                          ? t('diagnostics:archiveTempClone.badgeInspectFailed')
                          : t('diagnostics:archiveTempClone.badgeDirty')}
                      </StageChip>
                    </div>
                    {tc.remoteUrl ? (
                      <p
                        className="truncate font-mono text-[11px] text-muted-foreground select-text"
                        title={tc.remoteUrl}
                      >
                        {tc.remoteUrl}
                      </p>
                    ) : null}
                    <div className="flex flex-col gap-1 rounded-md border border-amber/35 bg-amber/10 px-2.5 py-2 text-[11.5px]">
                      {tc.inspectFailed ? (
                        <p className="leading-relaxed text-foreground">
                          {t('diagnostics:archiveTempClone.inspectFailedDesc')}
                        </p>
                      ) : (
                        <>
                          <p className="font-medium text-foreground">
                            {t('diagnostics:archiveTempClone.unsavedWarningTitle')}
                          </p>
                          <p className="text-muted-foreground tabular-nums">
                            {t('diagnostics:archiveTempClone.unsavedStats', {
                              dirty: tc.dirtyFileCount,
                              unpushed: tc.unpushedCommitCount,
                              stashes: tc.stashCount,
                            })}
                          </p>
                        </>
                      )}
                      <div className="pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={submitting}
                          data-slot={`archive-tc-promote-btn-${tc.mountId}`}
                          onClick={() => handlePromoteTempCloneClick(tc.mountId)}
                        >
                          <FolderInput className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('diagnostics:archiveTempClone.actionPromoteFirst')}</span>
                        </Button>
                      </div>
                    </div>

                    <RadioGroup
                      value={selectedAction}
                      disabled={submitting}
                      onValueChange={(next) => {
                        const action = next as ArchiveTempCloneAction__Output;
                        setTempCloneActions((prev) => ({ ...prev, [tc.mountId]: action }));
                        if (action !== 'ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP') {
                          setConfirmDiscardTempCloneByMount((prev) => ({
                            ...prev,
                            [tc.mountId]: false,
                          }));
                        }
                      }}
                      className="flex flex-col gap-1.5"
                    >
                      <WorktreeRadioChoice
                        value="ARCHIVE_TEMP_CLONE_ACTION_KEEP_DIRECTORY"
                        selected={!isForce}
                        disabled={submitting}
                        dataSlot={`archive-tc-opt-keep-${tc.mountId}`}
                        title={t('diagnostics:archiveTempClone.optionKeepTitle')}
                        description={t('diagnostics:archiveTempClone.optionKeepDesc')}
                      />
                      <WorktreeRadioChoice
                        value="ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP"
                        selected={isForce}
                        danger
                        disabled={submitting}
                        dataSlot={`archive-tc-opt-force-${tc.mountId}`}
                        title={
                          <span className="inline-flex items-center gap-1.5 text-destructive">
                            <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                            <span>{t('diagnostics:archiveTempClone.optionForceDiscardTitle')}</span>
                          </span>
                        }
                        description={t('diagnostics:archiveTempClone.optionForceDiscardDesc')}
                      />
                    </RadioGroup>

                    {isForce ? (
                      <div
                        data-slot="archive-tc-force-danger-box"
                        className="flex flex-col gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5"
                      >
                        <ArchiveCheckbox
                          checked={Boolean(confirmDiscardTempCloneByMount[tc.mountId])}
                          onCheckedChange={(checked) =>
                            setConfirmDiscardTempCloneByMount((prev) => ({
                              ...prev,
                              [tc.mountId]: checked,
                            }))
                          }
                          disabled={submitting}
                          tone="destructive"
                          dataSlot="archive-tc-force-confirm-checkbox"
                        >
                          {t('diagnostics:archiveTempClone.forceDiscardCheckbox')}
                        </ArchiveCheckbox>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </StageCard>
    );
  };

  const renderBatchBody = () => {
    const { counts, classified } = batchSummary;
    return (
      <div className="flex flex-col gap-3">
        <div
          data-slot="archive-batch-stats"
          className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4"
        >
          <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
            <span className="font-mono text-[18px] font-semibold text-done">{counts.safe}</span>
            <span className="text-[11px] text-muted-foreground">
              {t('archive.modal.batch.statSafe')}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
            <span className="font-mono text-[18px] font-semibold text-amber">{counts.notice}</span>
            <span className="text-[11px] text-muted-foreground">
              {t('archive.modal.batch.statNotice')}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
            <span className="font-mono text-[18px] font-semibold text-destructive">
              {counts.danger}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {t('archive.modal.batch.statDanger')}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
            <span className="font-mono text-[18px] font-semibold text-foreground">
              {counts.pinned}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {t('archive.modal.batch.statPinned')}
            </span>
          </div>
        </div>

        <section
          data-slot="archive-batch-guard"
          className={cn(
            'flex flex-col gap-2.5 rounded-xl border bg-card px-3.5 py-3',
            counts.danger > 0 ? 'border-amber/35' : 'border-border',
          )}
        >
          {counts.danger > 0 ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-amber/12 text-[11px] font-semibold text-amber"
                >
                  !
                </span>
                <h3 className="mr-auto text-[13px] font-medium text-foreground">
                  {t('archive.modal.batch.riskGuardTitle')}
                </h3>
                <StageChip tone="danger">
                  {t('archive.modal.batch.riskGuardBadge', { count: counts.danger })}
                </StageChip>
              </div>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                {t('archive.modal.batch.riskGuardDesc')}
              </p>
              <ArchiveCheckbox
                checked={batchSkipRisky}
                onCheckedChange={setBatchSkipRisky}
                disabled={submitting}
                dataSlot="archive-batch-skip-risky-checkbox"
              >
                {t('archive.modal.batch.skipRiskyCheckbox', { count: batchSafeAndNoticeCount })}
              </ArchiveCheckbox>
            </>
          ) : null}

          <button
            type="button"
            data-slot="archive-batch-toggle-details"
            onClick={() => setBatchDetailsExpanded((prev) => !prev)}
            className="inline-flex w-fit cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            {batchDetailsExpanded ? (
              <ChevronUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>
              {batchDetailsExpanded
                ? t('archive.modal.batch.collapseDetails')
                : t('archive.modal.batch.expandDetails', { count: classified.length })}
            </span>
          </button>

          {batchDetailsExpanded ? (
            <div data-slot="archive-batch-details-list" className="flex flex-col gap-1.5">
              {classified.map(({ item, session, bucket }) => {
                const label = session.title || item.title || t('archive.untitled');
                const dirtyMainCount = sumMainRepoDirtyCount(item.mainRepos);
                const hasNormalWt = item.worktrees.some(isNormalExclusiveWorktree);

                let chipTone: SemanticTone = 'neutral';
                let chipText = t('archive.modal.batch.itemNoWorktree');
                if (bucket === 'pinned') {
                  chipTone = 'neutral';
                  chipText = t('archive.modal.batch.itemPinnedSkipped');
                } else if (bucket === 'danger') {
                  chipTone = batchSkipRisky ? 'danger' : 'warning';
                  chipText = batchSkipRisky
                    ? t('archive.modal.batch.itemRiskySkipped')
                    : t('archive.modal.batch.itemRiskyKeep');
                } else if (dirtyMainCount > 0) {
                  chipTone = 'notice';
                  chipText = t('archive.modal.batch.itemMainNotice', { count: dirtyMainCount });
                } else if (hasNormalWt) {
                  chipTone = 'safe';
                  chipText =
                    snapshotRetentionDays === 0
                      ? t('archive.modal.batch.itemWorktreeRemoveForever')
                      : t('archive.modal.batch.itemWorktreeRemove', {
                          days: snapshotRetentionDays,
                        });
                }

                return (
                  <div
                    key={item.sessionId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2"
                  >
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                      {label}
                    </span>
                    <StageChip tone={chipTone}>{chipText}</StageChip>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      </div>
    );
  };

  // ==============================
  // 底部提示与主按钮形态推导
  // ==============================

  const singleFooterHint =
    singleQueueMissingConfirm || singleForceMissingConfirm || singleTempCloneForceMissingConfirm
      ? t('archive.modal.actions.hintConfirmRequired')
      : singleTotalQueued > 0 || singleAnyForceDanger
        ? t('archive.modal.actions.hintAllConfirmed')
        : singleWorktrees.some(isNormalExclusiveWorktree)
          ? snapshotRetentionDays === 0
            ? t('archive.modal.actions.hintRetentionForever')
            : t('archive.modal.actions.hintRetention', { days: snapshotRetentionDays })
          : t('archive.modal.actions.hintPermanentHistory');

  const singleConfirmLabel = submitting
    ? t('archive.modal.actions.archiving')
    : singleAnyForceDanger
      ? t('archive.modal.actions.confirmForceRemove')
      : singleAnyRemoveSelected
        ? t('archive.modal.actions.confirmAndRemove')
        : singleHasActionableWorktree
          ? t('archive.modal.actions.confirmKeep')
          : t('archive.modal.actions.confirm');

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) {
          onCancel();
        }
      }}
    >
      <DialogContent
        data-slot="archive-confirm-modal"
        className="flex max-h-[calc(100vh-96px)] max-w-[616px] flex-col gap-4 overflow-hidden bg-popover p-5 select-none"
      >
        <DialogHeader className="pr-7">
          <DialogTitle>{headerTitle}</DialogTitle>
          <DialogDescription>{headerSubtitle}</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
          {driftError ? (
            <div
              data-slot="archive-drift-banner"
              role="alert"
              className="flex flex-col gap-2 rounded-xl border border-amber/35 bg-amber/12 px-3.5 py-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <AlertTriangle
                  className="size-4 shrink-0 text-amber"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="mr-auto text-[13px] font-medium text-foreground">
                  {t('archive.modal.driftBannerTitle')}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loading || submitting}
                  onClick={onRefreshPreview}
                  data-slot="archive-refresh-preview-btn"
                >
                  <RefreshCw
                    className={cn('size-3.5', loading && 'animate-spin')}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{t('archive.modal.refreshPreview')}</span>
                </Button>
              </div>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {t('archive.modal.driftBannerDesc')}
              </p>
              <p className="text-[12px] leading-relaxed text-foreground select-text">{driftError}</p>
            </div>
          ) : null}

          {submitError && !driftError ? (
            <div
              data-slot="archive-submit-error"
              role="alert"
              className="flex flex-col gap-1 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-3 text-[12px]"
            >
              <p className="font-medium text-destructive select-text">{submitError}</p>
              <p className="text-muted-foreground">{t('archive.modal.failedStayHint')}</p>
            </div>
          ) : null}

          {legacyMode ? (
            <div
              data-slot="archive-legacy-notice"
              className="flex flex-col gap-1 rounded-xl border border-amber/35 bg-amber/12 px-3.5 py-2.5"
            >
              <span className="text-[12.5px] font-medium text-foreground">
                {t('archive.modal.legacyNoticeTitle')}
              </span>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {t('archive.modal.legacyNoticeDesc')}
              </p>
            </div>
          ) : null}

          {loading && previewItems.length === 0 ? (
            <div
              data-slot="archive-preview-loading"
              className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-4"
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
                <span>{t('archive.modal.loadingTitle')}</span>
              </div>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {t('archive.modal.loadingDesc')}
              </p>
              <div className="space-y-2 pt-1" aria-hidden="true">
                <div className="h-9 rounded-lg bg-muted/65 animate-pulse" />
                <div className="h-9 rounded-lg bg-muted/50 animate-pulse" />
                <div className="h-14 rounded-lg bg-muted/40 animate-pulse" />
              </div>
            </div>
          ) : batch ? (
            renderBatchBody()
          ) : singlePreview ? (
            <>
              {renderSingleStage1(singlePreview)}
              {renderSingleStage2(singlePreview)}
              {renderSingleStage3(singlePreview)}
              {renderSingleStage4(singlePreview)}
            </>
          ) : null}
        </div>

        <DialogFooter className="flex-row items-center justify-between gap-3 sm:justify-between">
          <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
            {!batch &&
            !singleQueueMissingConfirm &&
            !singleForceMissingConfirm &&
            !singleTempCloneForceMissingConfirm ? (
              <Clock className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            ) : null}
            <span className="truncate">
              {batch ? t('archive.modal.batch.footerHint') : singleFooterHint}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={onCancel}
              data-slot="archive-modal-cancel-btn"
            >
              {t('archive.modal.actions.cancel')}
            </Button>
            {batch ? (
              <Button
                variant="default"
                size="sm"
                disabled={!batchCanSubmit}
                onClick={handleBatchConfirm}
                data-slot="archive-modal-confirm-btn"
              >
                <Archive className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>
                  {submitting
                    ? t('archive.modal.actions.archiving')
                    : t('archive.modal.batch.confirmButton', { count: batchTargetItems.length })}
                </span>
              </Button>
            ) : (
              <Button
                variant={singleAnyForceDanger ? 'destructive' : 'default'}
                size="sm"
                disabled={!singleCanSubmit}
                onClick={handleSingleConfirm}
                data-slot="archive-modal-confirm-btn"
              >
                {singleAnyForceDanger ? (
                  <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Archive className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                )}
                <span>{singleConfirmLabel}</span>
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
ArchiveConfirmModal.displayName = 'ArchiveConfirmModal';

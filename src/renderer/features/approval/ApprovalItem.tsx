/**
 * `[Renderer]` 单条工具权限审批交互卡片与原位收敛视图内部模块。
 *
 * @remarks
 * 承接 `design/0019`（通用工具审批）、`design/0016` / `design/0020`（虚拟项目挂载与跨父作用域扩权警示）、
 * `design/0038` / `design/0044`（子代理/子会话归属标注）、`design/0042`（AI 受控归档四阶段摘要）、
 * `design/0062` / `design/0093`（电脑控制与高危受限域禁「始终允许」）及 `spec/0007`、`spec/0008`。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  AlertTriangle,
  Archive,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  FolderMinus,
  FolderPlus,
  GitBranch,
  Globe,
  Layers,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  isSubSessionSummary,
  type ApprovalDecisionKind,
  type PendingApproval__Output,
  type SendSessionCommandResponse__Output,
} from '@shared/types/index';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { ShortcutBadge } from '@/components/common/ShortcutBadge';
import { HarnessBrandIcon } from '@/components/icons/HarnessBrandIcons';
import { DockedRimRow } from '@/components/ui/docked-rim';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ApprovalResolvedBanner } from './ApprovalResolvedBanner';
import {
  extractApprovalPreview,
  isComputerUseApproval,
  isStrictDisallowAlwaysApproval,
  parseProjectMountApproval,
  parseSessionArchiveApproval,
} from './approvalPreview';
import {
  buildBlankAskUserQuestionSubmission,
  parseAskUserQuestionApproval,
  type AskUserQuestionSubmission,
} from './askQuestion';
import { AskUserQuestionCard } from './AskUserQuestionCard';

// ==============================
// 内部状态类型与子组件契约
// ==============================

/**
 * 单条待审批项在原位收敛过渡期的瞬态状态。
 *
 * @internal
 */
export interface ConvergingApprovalState {
  /** 触发收敛的原始待审批条目快照。 */
  readonly approval: PendingApproval__Output;
  /** 本端提交或远端同步回来的裁决结果类型。 */
  readonly decision: ApprovalDecisionKind | string;
  /** 完成裁决的客户端标识；本端裁决时可为空字符串。 */
  readonly resolvedByClientId: string;
  /** 可选裁决附加说明或原因文本。 */
  readonly reason?: string;
  /** 当前过渡阶段：`'collapsing'` 为 150ms 面板淡出，`'converged'` 已转为单行结果节点。 */
  readonly phase: 'collapsing' | 'converged';
}

/**
 * {@link ApprovalItem} 的渲染属性。
 *
 * @internal
 */
export interface ApprovalItemProps {
  /** 待审批请求条目快照。 */
  approval: PendingApproval__Output;
  /** 渲染形态：`'rim'` 贴合输入卡片顶沿的融合式 `DockedRim` 托盘项，`'dock'` 作为独立停靠项。 */
  variant: 'rim' | 'dock';
  /** 是否在图标下方绘制垂直时间轴连线（仅 `variant="timeline"` 生效）。 */
  showConnector: boolean;
  /** 是否作为当前首个待审批项展示 `Mod+Enter` / `Esc` 键盘快捷键提示徽章。 */
  isPrimaryShortcutTarget: boolean;
  /** 当前可操作卡片之后仍待审批的请求数。 */
  queuedCount?: number;
  /** 可选收敛过渡态；当 `phase === 'converged'` 时就地渲染为 {@link ApprovalResolvedBanner}。 */
  converging?: ConvergingApprovalState;
  /** 可选「暂时收起」回调（仅 Ask 交互问答项在 `variant="rim"` 下透传给问答卡片顶栏）。 */
  onCollapseAsk?: () => void;
  /** 审批提交回调函数，提交失败时抛出的错误将回显于当前项告警区域。 */
  onDecide: (
    approval: PendingApproval__Output,
    decision: ApprovalDecisionKind,
    options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
  ) => Promise<SendSessionCommandResponse__Output | null | void>;
}

/**
 * `[Renderer]` 渲染单条待审批请求的交互卡片与原位收敛过渡态。
 *
 * @remarks
 * 本组件为 `ApprovalDock` 内部拆分条目，不直接对外导出。交互期间锁定正在提交的
 * `submittingDecision` 防止重复点击；收到裁决并进入 `converged` 阶段后，无缝切换为
 * {@link ApprovalResolvedBanner} 以避免时间轴跳动。
 *
 * @internal
 */
export function ApprovalItem({
  approval,
  variant,
  showConnector,
  isPrimaryShortcutTarget,
  queuedCount = 0,
  converging,
  onCollapseAsk,
  onDecide,
}: ApprovalItemProps) {
  const { t, locale } = useAppTranslation('chat');
  const [cmdExpanded, setCmdExpanded] = React.useState(false);
  const [structuredValue, setStructuredValue] = React.useState(() => approval.prefill || '');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [submittingDecision, setSubmittingDecision] = React.useState<ApprovalDecisionKind | null>(
    null,
  );
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const sessions = useSessionStore((s) => s.sessions);
  const currentSession = useSessionStore((s) => s.view.session);
  const externalSubagents = useSessionStore((s) => s.view.externalSubagents);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const currentMounts = React.useMemo(
    () => resolveSessionMounts(currentSession, projectsById),
    [currentSession, projectsById],
  );
  const mountApproval = React.useMemo(
    () => parseProjectMountApproval(approval, registeredRepos, currentMounts),
    [approval, currentMounts, locale, registeredRepos],
  );
  const archiveApproval = React.useMemo(
    () => parseSessionArchiveApproval(approval),
    [approval, locale],
  );
  const askQuestionMeta = React.useMemo(
    () => parseAskUserQuestionApproval(approval),
    [approval],
  );
  const preview = React.useMemo(() => extractApprovalPreview(approval), [approval, locale]);

  const originSessionId = (approval.originSessionId || '').trim();
  const subagentId = (approval.subagentId || '').trim();
  const expandsParentScope = Boolean(approval.expandsParentScope);
  const syncProjectIds = React.useMemo(
    () => (Array.isArray(approval.syncProjectIds) ? approval.syncProjectIds.filter(Boolean) : []),
    [approval.syncProjectIds],
  );
  const isSubSessionApproval = expandsParentScope || Boolean(originSessionId);
  const isExternalSubagentApproval = !isSubSessionApproval && Boolean(subagentId);

  const subagentLabel = React.useMemo(() => {
    if (!subagentId) return '';
    const directTitle = (approval.subagentTitle || '').trim();
    if (directTitle) return directTitle;
    const matched = externalSubagents.find((item) => item.subagentId === subagentId);
    if (matched?.title?.trim()) return matched.title.trim();
    return subagentId.slice(0, 8);
  }, [approval.subagentTitle, externalSubagents, subagentId]);

  const originSubSession = React.useMemo(() => {
    if (!originSessionId) return null;
    if (currentSession?.sessionId === originSessionId) return currentSession;
    const directChildren = currentSession?.sessionId
      ? subSessionsByParentId[currentSession.sessionId] ?? []
      : [];
    const direct = directChildren.find((child) => child.sessionId === originSessionId);
    if (direct) return direct;
    for (const children of Object.values(subSessionsByParentId)) {
      const matched = children.find((child) => child.sessionId === originSessionId);
      if (matched) return matched;
    }
    return null;
  }, [currentSession, originSessionId, subSessionsByParentId]);

  const originSessionLabel = React.useMemo(() => {
    const directOriginTitle = (approval.originTitle || '').trim();
    if (directOriginTitle) return directOriginTitle;
    if (!originSessionId) return '';
    const alias = localSessionAliases[originSessionId]?.trim();
    if (alias) return alias;
    const title = originSubSession?.title?.trim();
    if (title) return title;
    return originSessionId.slice(0, 8);
  }, [approval.originTitle, localSessionAliases, originSessionId, originSubSession?.title]);

  const originHarnessKind =
    approval.originHarnessKind && approval.originHarnessKind !== 'HARNESS_KIND_UNSPECIFIED'
      ? approval.originHarnessKind
      : originSubSession?.harnessKind;
  const originProviderId = originSubSession?.providerId || undefined;
  const originModelId = (approval.originModelId || originSubSession?.modelId || '').trim();
  const decisionContext = (approval.decisionContext || '').trim();

  const parentSession = React.useMemo(() => {
    const resolvedParentId = (
      originSubSession?.parentSessionId ||
      (currentSession && isSubSessionSummary(currentSession)
        ? currentSession.parentSessionId
        : '')
    ).trim();
    if (resolvedParentId) {
      if (currentSession?.sessionId === resolvedParentId) return currentSession;
      return sessions.find((s) => s.sessionId === resolvedParentId) ?? null;
    }
    if (currentSession && !isSubSessionSummary(currentSession)) {
      return currentSession;
    }
    return null;
  }, [currentSession, originSubSession?.parentSessionId, sessions]);

  const syncScopeLabels = React.useMemo(() => {
    if (syncProjectIds.length === 0) return [];
    const parentProjectId = parentSession?.projectId?.trim() || '';
    const subProjectId = (
      originSubSession?.projectId ||
      (currentSession && isSubSessionSummary(currentSession) ? currentSession.projectId : '')
    ).trim();
    const hasMatchedSub = Boolean(subProjectId && syncProjectIds.includes(subProjectId));
    return syncProjectIds.map((pid) => {
      const shortId = pid.slice(0, 8);
      if (subProjectId && pid === subProjectId) {
        return t('approval.item.subSessionScope', { shortId });
      }
      if (parentProjectId && pid === parentProjectId) {
        return t('approval.item.parentSessionScope', { shortId });
      }
      if (expandsParentScope && !parentProjectId && hasMatchedSub && syncProjectIds.length === 2) {
        return t('approval.item.parentSessionScope', { shortId });
      }
      const projectTitle = projectsById[pid]?.displayName?.trim();
      return projectTitle ? `${projectTitle} (${shortId})` : shortId;
    });
  }, [
    currentSession,
    expandsParentScope,
    originSubSession?.projectId,
    parentSession?.projectId,
    projectsById,
    syncProjectIds,
    t,
  ]);

  const commandPreviewText =
    !mountApproval && !archiveApproval && !askQuestionMeta ? preview.commandOrTarget.trim() : '';
  const commandLines = React.useMemo(
    () => (commandPreviewText ? commandPreviewText.split('\n') : []),
    [commandPreviewText],
  );
  const isLongCommand = commandLines.length > 3 || commandPreviewText.length > 160;

  const computerUseApproval = isComputerUseApproval(approval);
  const disallowAlways = isStrictDisallowAlwaysApproval(approval);
  const fallbackActionTitle = computerUseApproval
    ? t('approval.item.actionComputerUse')
    : approval.toolMeta?.nativeDomain === 'NATIVE_TOOL_DOMAIN_BROWSER'
      ? t('nativeTools.browser.domainLabel')
      : /bash|exec|shell|command|terminal/i.test(approval.toolName || '')
        ? t('approval.item.actionTerminal')
        : /write|edit|patch|create|delete|rm/i.test(approval.toolName || '')
          ? t('approval.item.actionFileEdit')
          : t('approval.item.actionGeneric');
  const headerTitle = expandsParentScope
    ? mountApproval
      ? t('approval.item.expandsMountTitle')
      : t('approval.item.expandsScopeTitle')
    : mountApproval
      ? mountApproval.actionTitle
      : archiveApproval
        ? t('archive.mcp.cardTitle')
        : askQuestionMeta
          ? t('approval.item.waitingQuestionTitle')
          : fallbackActionTitle;
  const headerTarget = mountApproval
    ? mountApproval.repoDisplayName
    : archiveApproval
      ? t('archive.mcp.toolDisplayName')
      : askQuestionMeta
        ? askQuestionMeta.questions[0]?.header ||
          t('approval.item.questionCountFallback', { count: askQuestionMeta.questions.length })
        : preview.commandOrTarget;

  const interactionKind = (approval.interactionKind || '').trim().toLowerCase();
  const promptOptions = approval.options ?? [];
  const promptPlaceholder = approval.placeholder || '';
  const promptPrefill = approval.prefill || '';
  const isStructuredSelect =
    !mountApproval && !archiveApproval && !askQuestionMeta && interactionKind === 'select' && promptOptions.length > 0;
  const isStructuredInput = !mountApproval && !archiveApproval && !askQuestionMeta && interactionKind === 'input';
  const isStructuredEditor = !mountApproval && !archiveApproval && !askQuestionMeta && interactionKind === 'editor';
  const isStructuredConfirm = !mountApproval && !archiveApproval && !askQuestionMeta && interactionKind === 'confirm';

  const submitUnlockTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearSubmitUnlockTimer = React.useCallback(() => {
    if (submitUnlockTimerRef.current !== null) {
      clearTimeout(submitUnlockTimerRef.current);
      submitUnlockTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    setCmdExpanded(false);
    setStructuredValue(promptPrefill);
    setSubmittingDecision(null);
    setErrorMsg(null);
    clearSubmitUnlockTimer();
    return () => {
      clearSubmitUnlockTimer();
    };
  }, [approval.approvalId, promptPrefill, clearSubmitUnlockTimer]);

  const handleAction = React.useCallback(
    async (
      decision: ApprovalDecisionKind,
      options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
    ) => {
      if (submittingDecision) return;
      clearSubmitUnlockTimer();
      setErrorMsg(null);
      setSubmittingDecision(decision);
      try {
        const ack = await onDecide(approval, decision, options);
        // BUG 0107：直接消费确定态响应，避免断流时按钮永久灰死。
        if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
          setErrorMsg(ack.message || t('approval.item.rejectedDefault'));
          setSubmittingDecision(null);
          return;
        }
        if (ack?.status === 'COMMAND_ACK_STATUS_ALREADY_RESOLVED') {
          setSubmittingDecision(null);
          return;
        }
        // 已受理但若会话流与全局通知双路失联，在 8s 后自动解锁并触发快照对账，严禁永久置灰。
        submitUnlockTimerRef.current = setTimeout(() => {
          submitUnlockTimerRef.current = null;
          setSubmittingDecision(null);
          const sid = useSessionStore.getState().activeSessionId;
          if (sid) {
            void useSessionStore.getState().selectSession(sid).catch(() => {});
          }
        }, 8000);
      } catch (err) {
        clearSubmitUnlockTimer();
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setSubmittingDecision(null);
      }
    },
    [approval, clearSubmitUnlockTimer, onDecide, submittingDecision, t],
  );

  const handleSubmitQuestion = React.useCallback(
    async (submission: AskUserQuestionSubmission) => {
      await handleAction('APPROVAL_DECISION_KIND_ALLOW', {
        ...(approval.supportsRewrite ? { updatedInputJson: submission.updatedInputJson } : {}),
        reason: submission.summaryText,
      });
    },
    [approval.supportsRewrite, handleAction],
  );

  const handleCancelQuestion = React.useCallback(async () => {
    if (askQuestionMeta && approval.supportsRewrite) {
      const blankSubmission = buildBlankAskUserQuestionSubmission(
        askQuestionMeta,
        approval.inputJson,
      );
      await handleAction('APPROVAL_DECISION_KIND_ALLOW', {
        updatedInputJson: blankSubmission.updatedInputJson,
        reason: blankSubmission.summaryText,
      });
      return;
    }
    await handleAction('APPROVAL_DECISION_KIND_DENY', {
      reason: t('approval.item.skipQuestionReason'),
    });
  }, [approval.inputJson, approval.supportsRewrite, askQuestionMeta, handleAction, t]);

  // 已完成 150ms 面板淡出收敛时，直接就地渲染单行已裁决节点。
  if (converging?.phase === 'converged') {
    const resolvedItem: ApprovalResolvedBannerItem = {
      id: `converged-${approval.approvalId}`,
      kind: 'approval_resolved',
      turnId: approval.turnId,
      approvalId: approval.approvalId,
      toolCallId: approval.toolCallId,
      toolName: approval.toolName,
      decision: converging.decision,
      resolvedByClientId: converging.resolvedByClientId,
      reason: converging.reason,
      timestampUnixMs: Date.now(),
    };
    return (
      <div className={cn(variant === 'rim' && 'px-3.5 py-2')}>
        <ApprovalResolvedBanner
          item={resolvedItem}
          targetLabel={headerTarget}
          variant="banner"
          showConnector={showConnector}
        />
      </div>
    );
  }

  const isCollapsing = converging?.phase === 'collapsing';
  const isRim = variant === 'rim';

  const isDetachMountAction =
    mountApproval?.action === 'detach' ||
    mountApproval?.action === 'batch_detach' ||
    mountApproval?.action === 'detach_workspace';
  const isTempCloneMountAction = mountApproval?.action === 'attach_temp_clone';
  const tempCloneMeta = mountApproval?.tempClone;
  const isWorkspaceMountAction =
    mountApproval?.action === 'attach_workspace' ||
    mountApproval?.action === 'detach_workspace';
  const isWorktreeMountAction =
    mountApproval?.action === 'switch_worktree' ||
    Boolean(mountApproval?.worktreeDetail);
  const showMountItemsList = Boolean(
    mountApproval &&
      (mountApproval.items.length > 1 ||
        mountApproval.action === 'batch_attach' ||
        mountApproval.action === 'attach_workspace' ||
        mountApproval.action === 'batch_detach' ||
        mountApproval.action === 'detach_workspace') &&
      mountApproval.items.length > 0,
  );
  const visibleMountItems = showMountItemsList ? mountApproval!.items.slice(0, 6) : [];
  const overflowMountItemsCount = showMountItemsList
    ? Math.max(0, mountApproval!.items.length - visibleMountItems.length)
    : 0;

  const archiveStageSummaries = React.useMemo(() => {
    if (!archiveApproval) return null;
    const sep = t('archive.listSeparator');
    const chatDesc =
      archiveApproval.sessionBackgroundTaskCount > 0
        ? t('archive.mcp.stageSummaryChatDesc', {
            tasks: archiveApproval.sessionBackgroundTaskCount,
          })
        : t('archive.mcp.stageSummaryChatDescNoTasks');

    const dirtyMainRepos = archiveApproval.mainRepos.filter(
      (repo) => repo.isDirty || repo.changedFileCount > 0 || repo.untrackedFileCount > 0,
    );
    const unavailableMainRepos = archiveApproval.mainRepos.filter((repo) => repo.statusUnavailable);
    let mainDesc = t('archive.mcp.stageSummaryMainClean');
    if (dirtyMainRepos.length > 0) {
      const summary = dirtyMainRepos
        .map((repo) => {
          const name = repo.mountAlias || repo.mountKey;
          const totalChanges = repo.changedFileCount + repo.untrackedFileCount;
          if (repo.changedFileCount > 0 && repo.untrackedFileCount > 0) {
            return `${name} (${t('archive.modal.stage3.dirtyAndUntrackedChip', {
              changed: repo.changedFileCount,
              untracked: repo.untrackedFileCount,
            })})`;
          }
          if (totalChanges > 0) {
            return `${name} (${t('archive.modal.stage3.dirtyChangesChip', {
              count: totalChanges,
            })})`;
          }
          return name;
        })
        .join(sep);
      mainDesc = t('archive.mcp.stageSummaryMainDirty', { summary });
    } else if (unavailableMainRepos.length > 0) {
      const summary = unavailableMainRepos
        .map((repo) => `${repo.mountAlias || repo.mountKey} (${t('archive.modal.stage3.statusUnavailableChip')})`)
        .join(sep);
      mainDesc = t('archive.mcp.stageSummaryMainDirty', { summary });
    }

    let worktreeDesc: string;
    if (archiveApproval.worktrees.length > 0) {
      const summary = archiveApproval.worktrees
        .map((wt) => {
          const name = wt.mountAlias || wt.mountKey;
          return wt.worktreeBranch ? `${name} (${wt.worktreeBranch})` : name;
        })
        .join(sep);
      if (archiveApproval.worktreeAction === 'keep_worktree') {
        worktreeDesc = t('archive.mcp.stageSummaryWorktreeKeep', { summary });
      } else if (archiveApproval.snapshotRetentionDays > 0) {
        worktreeDesc = t('archive.mcp.stageSummaryWorktreeRemove', {
          summary,
          days: archiveApproval.snapshotRetentionDays,
        });
      } else {
        worktreeDesc = `${summary} · ${t('archive.modal.stage4.optionSnapshotAndRemoveTitleForever')}`;
      }
    } else if (archiveApproval.previewAvailable) {
      worktreeDesc = t('archive.mcp.stageSummaryWorktreeNone');
    } else if (archiveApproval.worktreeAction === 'keep_worktree') {
      worktreeDesc = t('archive.mcp.rimPendingKeepHint');
    } else if (archiveApproval.snapshotRetentionDays > 0) {
      worktreeDesc = t('archive.mcp.rimPendingRemoveHint', {
        days: archiveApproval.snapshotRetentionDays,
      });
    } else {
      worktreeDesc = t('archive.modal.stage4.optionSnapshotAndRemoveTitleForever');
    }

    return { chatDesc, mainDesc, worktreeDesc };
  }, [archiveApproval, t]);

  const actionBodyContent = askQuestionMeta ? (
    <AskUserQuestionCard
      parsed={askQuestionMeta}
      rawInputJson={approval.inputJson}
      mode="approval"
      variant={isRim ? 'rim' : 'card'}
      draftCacheKey={`approval:${approval.approvalId}`}
      preserveDraftOnSubmit
      disabled={isCollapsing}
      busy={Boolean(submittingDecision)}
      errorMessage={errorMsg}
      onSubmit={handleSubmitQuestion}
      onCancel={handleCancelQuestion}
      onCollapse={isRim ? onCollapseAsk : undefined}
      className={cn(
        'border-0 bg-transparent shadow-none',
        isRim ? 'min-h-0 flex-1' : 'p-0',
      )}
    />
  ) : archiveApproval && archiveStageSummaries ? (
    <div
      data-slot="session-archive-approval-card"
      className={cn(isRim ? 'space-y-2' : 'space-y-2.5')}
    >
      {!isRim ? (
        <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-foreground">
          <span
            aria-hidden="true"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-amber/12 text-amber"
          >
            <Archive className="size-3.5" strokeWidth={1.75} />
          </span>
          <span>{headerTitle}</span>
          <StatusMicroBadge tone="amber">
            {t('archive.mcp.manualApprovalBadge')}
          </StatusMicroBadge>
        </div>
      ) : null}

      <div
        data-slot="session-archive-approval-reason"
        className="rounded-lg border border-border/75 bg-muted/45 px-2.5 py-2 text-[12px] leading-relaxed text-foreground select-text"
      >
        <span className="font-medium text-muted-foreground">
          {t('archive.mcp.reasonLabel')}
        </span>
        <span>{archiveApproval.reason || t('archive.mcp.defaultReason')}</span>
      </div>

      <div
        data-slot="session-archive-approval-summary"
        className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
      >
        <div className="rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-[11.5px]">
          <p className="font-medium text-foreground">
            {t('archive.mcp.stageSummaryChatTitle')}
          </p>
          <p className="mt-0.5 leading-relaxed text-muted-foreground">
            {archiveStageSummaries.chatDesc}
          </p>
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-[11.5px]">
          <p className="font-medium text-foreground">
            {t('archive.mcp.stageSummaryMainTitle')}
          </p>
          <p className="mt-0.5 leading-relaxed text-muted-foreground">
            {archiveStageSummaries.mainDesc}
          </p>
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-[11.5px]">
          <p className="font-medium text-foreground">
            {t('archive.mcp.stageSummaryWorktreeTitle')}
          </p>
          <p className="mt-0.5 leading-relaxed text-muted-foreground">
            {archiveStageSummaries.worktreeDesc}
          </p>
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1.5 text-[11.5px]">
          <p className="font-medium text-foreground">
            {t('archive.mcp.stageSummaryGuardTitle')}
          </p>
          <p className="mt-0.5 leading-relaxed text-muted-foreground">
            {t('archive.mcp.stageSummaryGuardDesc')}
          </p>
        </div>
      </div>

      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
        {t('archive.mcp.footerHint')}
      </p>

      {errorMsg ? (
        <p className="text-[12px] text-destructive" role="alert">
          <ErrorMessage error={errorMsg} action={t('approval.item.submitErrorAction')} />
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
        <AsyncActionButton
          size="sm"
          variant="outline"
          data-decision="deny"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
          className={cn(isRim ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[13px]')}
        >
          <X className="size-3.5" strokeWidth={1.75} />
          <span>{t('archive.mcp.denyButton')}</span>
          {isPrimaryShortcutTarget ? <ShortcutBadge keys="Esc" className="ml-0.5" /> : null}
        </AsyncActionButton>

        <AsyncActionButton
          size="sm"
          variant="default"
          data-decision="allow"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW')}
          className={cn(isRim ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[13px]')}
        >
          <Check className="size-3.5" strokeWidth={1.75} />
          <span>{t('archive.mcp.allowButton')}</span>
          {isPrimaryShortcutTarget ? (
            <ShortcutBadge
              keys="Mod+Enter"
              className="ml-0.5 opacity-80 [&>kbd]:border-primary-foreground/25 [&>kbd]:bg-primary-foreground/15 [&>kbd]:text-primary-foreground"
            />
          ) : null}
        </AsyncActionButton>
      </div>
    </div>
  ) : (
    <>
      <div className={cn(isRim ? 'space-y-1.5' : 'space-y-2')}>
        {mountApproval ? (
          <>
            {!isRim ? (
              <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md',
                    isDetachMountAction || expandsParentScope || tempCloneMeta?.insecureTransport
                      ? 'bg-amber/12 text-amber'
                      : 'bg-emphasis/12 text-emphasis',
                  )}
                >
                  {isTempCloneMountAction ? (
                    <Globe className="size-3.5" strokeWidth={1.75} />
                  ) : isDetachMountAction ? (
                    <FolderMinus className="size-3.5" strokeWidth={1.75} />
                  ) : isWorkspaceMountAction ? (
                    <Layers className="size-3.5" strokeWidth={1.75} />
                  ) : isWorktreeMountAction ? (
                    <GitBranch className="size-3.5" strokeWidth={1.75} />
                  ) : (
                    <FolderPlus className="size-3.5" strokeWidth={1.75} />
                  )}
                </span>
                <span>{headerTitle}</span>
                <StatusMicroBadge
                  tone={
                    expandsParentScope || isDetachMountAction || tempCloneMeta?.insecureTransport
                      ? 'amber'
                      : 'primary'
                  }
                >
                  {mountApproval.repoDisplayName}
                </StatusMicroBadge>
                {mountApproval.worktreeDetail ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-normal text-muted-foreground">
                    {mountApproval.worktreeDetail}
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <StatusMicroBadge
                  tone={
                    expandsParentScope || isDetachMountAction || tempCloneMeta?.insecureTransport
                      ? 'amber'
                      : 'primary'
                  }
                >
                  {mountApproval.repoDisplayName}
                </StatusMicroBadge>
                {mountApproval.worktreeDetail ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {mountApproval.worktreeDetail}
                  </span>
                ) : null}
              </div>
            )}
            {mountApproval.derivedFromMountedMain && mountApproval.parentMountAlias ? (
              <div
                data-slot="approval-derived-main-repo-badge"
                className="flex items-center gap-1.5 rounded-lg border border-emphasis/35 bg-emphasis/10 px-2.5 py-1.5 text-[11.5px] font-medium text-emphasis"
              >
                <GitBranch className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>
                  {t('approval.tempClone.derivedMainRepoHighlight', {
                    repo: mountApproval.parentMountAlias,
                  })}
                </span>
              </div>
            ) : null}
            {tempCloneMeta ? (
              <div className="space-y-2">
                {tempCloneMeta.insecureTransport ? (
                  <div
                    data-slot="approval-temp-clone-http-warning"
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-amber/40 bg-amber/12 px-2.5 py-2 text-[11.5px]"
                  >
                    <AlertTriangle
                      className="mt-0.5 size-3.5 shrink-0 text-amber"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-medium text-foreground">
                        {t('approval.tempClone.plainHttpWarningTitle')}
                      </p>
                      <p className="leading-relaxed text-muted-foreground">
                        {t('approval.tempClone.plainHttpWarningDesc')}
                      </p>
                    </div>
                  </div>
                ) : null}
                <dl
                  data-slot="approval-temp-clone-details"
                  className={cn(
                    'grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px]',
                    !isRim && 'rounded-lg border border-border bg-muted/35 px-3 py-2',
                  )}
                >
                  {tempCloneMeta.host ? (
                    <>
                      <dt className="text-muted-foreground">{t('approval.tempClone.hostLabel')}</dt>
                      <dd className="min-w-0 truncate font-mono text-foreground select-text">
                        {tempCloneMeta.host}
                      </dd>
                    </>
                  ) : null}
                  {tempCloneMeta.remoteUrl ? (
                    <>
                      <dt className="text-muted-foreground">{t('approval.tempClone.urlLabel')}</dt>
                      <dd
                        className="min-w-0 break-all font-mono text-foreground select-text"
                        title={tempCloneMeta.remoteUrl}
                      >
                        {tempCloneMeta.remoteUrl}
                      </dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">{t('approval.tempClone.refLabel')}</dt>
                  <dd className="min-w-0 truncate font-mono text-foreground select-text">
                    {tempCloneMeta.cloneRef || t('approval.tempClone.defaultRefValue')}
                  </dd>
                  <dt className="text-muted-foreground">{t('approval.tempClone.depthLabel')}</dt>
                  <dd className="min-w-0 text-foreground">
                    {tempCloneMeta.fullClone
                      ? t('approval.tempClone.fullCloneValue')
                      : t('approval.tempClone.shallowValue', { depth: tempCloneMeta.depth })}
                  </dd>
                </dl>
              </div>
            ) : showMountItemsList ? (
              <ul
                data-slot="approval-mount-items"
                className={cn(
                  'space-y-1 text-[11.5px]',
                  !isRim && 'rounded-lg border border-border bg-muted/35 px-2.5 py-2',
                )}
              >
                {visibleMountItems.map((item, idx) => {
                  const branchTag = item.createBranch || item.activeWorktreeBranch || '';
                  return (
                    <li
                      key={`${item.mountId || item.repoId || item.displayName}-${branchTag}-${idx}`}
                      data-slot="approval-mount-item-row"
                      className="flex min-w-0 items-center justify-between gap-2"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-foreground">
                          {item.displayName}
                        </span>
                        {branchTag ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                            <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            <span className="max-w-[120px] truncate">
                              {item.createBranch
                                ? t('approval.item.createBranchTag', { branch: item.createBranch })
                                : branchTag}
                            </span>
                          </span>
                        ) : null}
                        {item.createBranch && item.parentRepoMounted && item.parentMountAlias ? (
                          <span
                            data-slot="approval-item-derived-main-badge"
                            className="inline-flex shrink-0 items-center rounded bg-emphasis/12 px-1.5 py-0.5 text-[10px] font-medium text-emphasis"
                          >
                            {t('approval.preview.derivedFromMountedMainBadge', {
                              repo: item.parentMountAlias,
                            })}
                          </span>
                        ) : null}
                      </div>
                      {item.originRootPath ? (
                        <span
                          className="min-w-0 max-w-[46%] truncate font-mono text-[10.5px] text-muted-foreground select-text"
                          title={item.originRootPath}
                        >
                          {item.originRootPath}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
                {overflowMountItemsCount > 0 ? (
                  <li className="text-[11px] text-muted-foreground">
                    {t('approval.item.overflowMountItems', { count: overflowMountItemsCount })}
                  </li>
                ) : null}
              </ul>
            ) : mountApproval.originRootPath ? (
              <div
                data-slot="approval-origin-path"
                className={cn(
                  'truncate font-mono text-[11.5px] text-muted-foreground select-text',
                  !isRim && 'rounded-lg border border-border bg-muted/40 px-3 py-1.5',
                )}
                title={mountApproval.originRootPath}
              >
                {mountApproval.originRootPath}
              </div>
            ) : null}
            {mountApproval.skippedExistingCount > 0 ? (
              <p className="text-[11px] text-muted-foreground">
                {t('approval.item.skippedExistingMounts', {
                  count: mountApproval.skippedExistingCount,
                })}
              </p>
            ) : null}
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {mountApproval.reason || t('approval.item.defaultMountReason')}
            </p>
          </>
        ) : (
          <>
            {!isRim ? (
              <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-foreground">
                <span
                  aria-hidden="true"
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-amber/12 text-amber"
                >
                  <ShieldAlert className="size-3.5" strokeWidth={1.75} />
                </span>
                <span>{headerTitle}</span>
                {preview.sourceLabel ? (
                  <span
                    data-slot="approval-source-badge"
                    className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground"
                  >
                    {preview.sourceLabel}
                  </span>
                ) : null}
                <StatusMicroBadge tone="amber">
                  {expandsParentScope
                    ? t('approval.item.scopeOverflowBadge')
                    : t('approval.item.pendingBadge')}
                </StatusMicroBadge>
              </div>
            ) : null}
            <p className={cn(isRim ? 'text-[12px]' : 'text-[12.5px]', 'leading-relaxed text-muted-foreground')}>
              {approval.reason ||
                t('approval.item.defaultToolReason', { toolName: approval.toolName })}
            </p>
            {commandPreviewText ? (
              <div className={cn('overflow-hidden', !isRim && 'rounded-lg border border-border bg-muted/40')}>
                <pre
                  data-slot="approval-command-preview"
                  className={cn(
                    'overflow-x-auto px-3 py-1.5 font-mono text-[11.5px] leading-[1.55] text-foreground/90 whitespace-pre-wrap break-all select-text',
                    isLongCommand && !cmdExpanded && 'line-clamp-3',
                  )}
                >
                  {commandPreviewText}
                </pre>
                {isLongCommand ? (
                  <button
                    type="button"
                    data-slot="approval-cmd-expand-toggle"
                    aria-expanded={cmdExpanded}
                    onClick={() => setCmdExpanded((prev) => !prev)}
                    className="flex w-full items-center justify-between border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60 hover:text-foreground"
                  >
                    <span>
                      {cmdExpanded
                        ? t('approval.item.collapseCommand')
                        : commandLines.length > 1
                          ? t('approval.item.expandCommandMulti', { count: commandLines.length })
                          : t('approval.item.expandCommandSingle')}
                    </span>
                    {cmdExpanded ? (
                      <ChevronUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>

      {errorMsg ? (
        <p className="mt-2 text-[12px] text-destructive" role="alert">
          <ErrorMessage error={errorMsg} action={t('approval.item.submitErrorAction')} />
        </p>
      ) : null}

      {isStructuredSelect ? (
        <div className="mt-2.5 space-y-2">
          <div data-slot="approval-prompt-options" className="flex flex-wrap gap-1.5">
            {promptOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                data-slot="approval-prompt-option-btn"
                disabled={Boolean(submittingDecision) || isCollapsing}
                onClick={() =>
                  void handleAction('APPROVAL_DECISION_KIND_ALLOW', { selectedValue: opt })
                }
                className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-[12.5px] font-medium text-foreground tx-fast select-none hover:border-emphasis/40 hover:bg-emphasis/8 disabled:opacity-55 cursor-pointer"
              >
                {opt}
              </button>
            ))}
          </div>
          <div className="flex items-center">
            <AsyncActionButton
              size="sm"
              variant="outline"
              loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
              disabled={Boolean(submittingDecision) || isCollapsing}
              onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
              className="h-8 px-3.5 text-[13px]"
            >
              <X className="size-3.5" strokeWidth={1.75} />
              <span>{t('approval.item.cancel')}</span>
            </AsyncActionButton>
          </div>
        </div>
      ) : isStructuredInput ? (
        <div className="mt-2.5 space-y-2">
          <input
            type="text"
            data-slot="approval-prompt-input"
            value={structuredValue}
            placeholder={promptPlaceholder || t('approval.item.inputPlaceholder')}
            onChange={(e) => setStructuredValue(e.target.value)}
            className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
          />
          <div className="flex flex-wrap items-center gap-2">
            <AsyncActionButton
              size="sm"
              variant="default"
              loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
              disabled={Boolean(submittingDecision) || isCollapsing}
              onClick={() =>
                handleAction('APPROVAL_DECISION_KIND_ALLOW', {
                  selectedValue: structuredValue,
                })
              }
              className="h-8 px-3.5 text-[13px]"
            >
              <Check className="size-3.5" strokeWidth={1.75} />
              <span>{t('approval.item.confirmSubmit')}</span>
            </AsyncActionButton>
            <AsyncActionButton
              size="sm"
              variant="outline"
              loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
              disabled={Boolean(submittingDecision) || isCollapsing}
              onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
              className="h-8 px-3.5 text-[13px]"
            >
              <X className="size-3.5" strokeWidth={1.75} />
              <span>{t('approval.item.cancel')}</span>
            </AsyncActionButton>
          </div>
        </div>
      ) : isStructuredEditor ? (
        <div className="mt-2.5 space-y-2">
          <textarea
            rows={4}
            data-slot="approval-prompt-editor"
            value={structuredValue}
            placeholder={promptPlaceholder || t('approval.item.editorPlaceholder')}
            onChange={(e) => setStructuredValue(e.target.value)}
            className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-[12.5px] leading-[1.55] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
          />
          <div className="flex flex-wrap items-center gap-2">
            <AsyncActionButton
              size="sm"
              variant="default"
              loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
              disabled={Boolean(submittingDecision) || isCollapsing}
              onClick={() =>
                handleAction('APPROVAL_DECISION_KIND_ALLOW', {
                  selectedValue: structuredValue,
                })
              }
              className="h-8 px-3.5 text-[13px]"
            >
              <Check className="size-3.5" strokeWidth={1.75} />
              <span>{t('approval.item.confirmSubmit')}</span>
            </AsyncActionButton>
            <AsyncActionButton
              size="sm"
              variant="outline"
              loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
              disabled={Boolean(submittingDecision) || isCollapsing}
              onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
              className="h-8 px-3.5 text-[13px]"
            >
              <X className="size-3.5" strokeWidth={1.75} />
              <span>{t('approval.item.cancel')}</span>
            </AsyncActionButton>
          </div>
        </div>
      ) : (
        <div className={cn(isRim ? 'mt-2.5' : 'mt-3', 'flex flex-wrap items-center gap-2')}>
          <AsyncActionButton
            size="sm"
            variant="default"
            loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
            disabled={Boolean(submittingDecision) || isCollapsing}
            onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW')}
            className={cn(isRim ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[13px]')}
          >
            <Check className="size-3.5" strokeWidth={1.75} />
            <span>
              {expandsParentScope
                ? t('approval.item.allowParentAndSub')
                : isTempCloneMountAction
                  ? t('approval.tempClone.allowButton')
                  : mountApproval
                    ? t('approval.item.allowMountChange')
                    : isStructuredConfirm
                      ? t('approval.item.confirm')
                      : t('approval.item.allowRun')}
            </span>
            {isPrimaryShortcutTarget ? (
              <ShortcutBadge
                keys="Mod+Enter"
                className="ml-0.5 opacity-80 [&>kbd]:border-primary-foreground/25 [&>kbd]:bg-primary-foreground/15 [&>kbd]:text-primary-foreground"
              />
            ) : null}
          </AsyncActionButton>

          <AsyncActionButton
            size="sm"
            variant="outline"
            loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
            disabled={Boolean(submittingDecision) || isCollapsing}
            onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
            className={cn(isRim ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[13px]')}
          >
            <X className="size-3.5" strokeWidth={1.75} />
            <span>
              {isTempCloneMountAction
                ? t('approval.tempClone.denyButton')
                : isStructuredConfirm
                  ? t('approval.item.cancel')
                  : t('approval.item.deny')}
            </span>
            {isPrimaryShortcutTarget ? <ShortcutBadge keys="Esc" className="ml-0.5" /> : null}
          </AsyncActionButton>

          {!mountApproval && !archiveApproval && !isStructuredConfirm && !disallowAlways ? (
            <AsyncActionButton
              size="sm"
              variant="ghost"
              loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS'}
              disabled={Boolean(submittingDecision) || isCollapsing}
              onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW_ALWAYS')}
              className={cn(
                'ml-auto px-2.5 text-muted-foreground',
                isRim ? 'h-7 text-[11.5px]' : 'h-8 text-[12.5px]',
              )}
            >
              {isSubSessionApproval
                ? t('approval.item.alwaysAllowSubSession')
                : t('approval.item.alwaysAllowSession')}
            </AsyncActionButton>
          ) : null}
        </div>
      )}
    </>
  );

  const queueBadge = queuedCount > 0 ? (
    <span
      data-slot="approval-queue-count"
      role="status"
      className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground tabular"
    >
      <Layers className="size-3" strokeWidth={1.75} aria-hidden="true" />
      {t('approval.item.morePending', { count: queuedCount })}
    </span>
  ) : null;

  if (isRim) {
    const showRimHeaderRow =
      !askQuestionMeta || isSubSessionApproval || isExternalSubagentApproval;
    return (
      <div
        data-slot="approval-rim-item"
        data-approval-id={approval.approvalId}
        data-approval-kind={
          expandsParentScope
            ? 'subsession_scope_expansion'
            : mountApproval
              ? 'project_mount'
              : archiveApproval
                ? 'session_archive'
                : askQuestionMeta
                  ? 'ask_question'
                  : 'tool'
        }
        data-expands-parent-scope={expandsParentScope ? 'true' : 'false'}
        className={cn(
          'w-full transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
          askQuestionMeta && 'flex min-h-0 flex-1 flex-col',
          isCollapsing ? 'pointer-events-none scale-[0.985] opacity-0' : 'scale-100 opacity-100',
        )}
      >
        {showRimHeaderRow ? (
          <DockedRimRow className="shrink-0 py-1.5 text-[11.5px]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {mountApproval ? (
              isTempCloneMountAction ? (
                <Globe
                  className={cn(
                    'size-3.5 shrink-0',
                    tempCloneMeta?.insecureTransport ? 'text-amber' : 'text-emphasis',
                  )}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              ) : isDetachMountAction ? (
                <FolderMinus className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
              ) : isWorkspaceMountAction ? (
                <Layers className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
              ) : isWorktreeMountAction ? (
                <GitBranch className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <FolderPlus className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
              )
            ) : archiveApproval ? (
              <Archive className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.85} aria-hidden="true" />
            )}
            {isSubSessionApproval ? (
              <span
                data-slot="approval-subsession-badge"
                className="inline-flex items-center gap-1.5 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-medium text-foreground"
              >
                {originHarnessKind && originHarnessKind !== 'HARNESS_KIND_UNSPECIFIED' ? (
                  <HarnessBrandIcon
                    kind={originHarnessKind}
                    providerId={originProviderId}
                    size={13}
                    className="shrink-0"
                  />
                ) : (
                  <GitBranch className="size-3 shrink-0 text-amber" strokeWidth={1.75} />
                )}
                <span>
                  {t('approval.item.collabTaskLabel', {
                    label: originSessionLabel || t('approval.item.collabTaskFallback'),
                  })}
                </span>
                {originModelId ? (
                  <span className="font-mono text-[10.5px] font-normal text-muted-foreground">
                    · {originModelId}
                  </span>
                ) : null}
              </span>
            ) : isExternalSubagentApproval ? (
              <span
                data-slot="approval-subagent-badge"
                className="inline-flex items-center gap-1 rounded-full bg-background/80 px-2 py-0.5 text-[11px] font-medium text-foreground"
              >
                <Bot className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} />
                <span>
                  {t('approval.item.fromSubagentLabel', {
                    label: subagentLabel || t('approval.item.subagentFallback'),
                  })}
                </span>
              </span>
            ) : null}
            {expandsParentScope ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber/15 px-1.5 py-0.5 text-[10.5px] font-medium text-amber">
                <Layers className="size-3 shrink-0" strokeWidth={1.75} />
                <span>{t('approval.item.parentChildExpandBadge')}</span>
              </span>
            ) : null}
            {isSubSessionApproval || isExternalSubagentApproval ? (
              <span className="text-muted-foreground/55" aria-hidden="true">
                ·
              </span>
            ) : null}
            <span className="truncate font-medium text-foreground">{headerTitle}</span>
            {preview.sourceLabel ? (
              <span
                data-slot="approval-source-badge"
                className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10.5px] font-normal text-muted-foreground"
              >
                {preview.sourceLabel}
              </span>
            ) : null}
            {archiveApproval ? (
              <StatusMicroBadge tone="amber">{t('archive.mcp.manualApprovalBadge')}</StatusMicroBadge>
            ) : !isSubSessionApproval && !isExternalSubagentApproval && !mountApproval && !askQuestionMeta ? (
              <StatusMicroBadge tone="amber">{t('approval.item.pendingBadge')}</StatusMicroBadge>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {queueBadge}
            {isExternalSubagentApproval ? (
              <button
                type="button"
                data-slot="approval-inspect-subagent-btn"
                onClick={() => useSessionStore.getState().focusExternalSubagent(subagentId)}
                className="cursor-pointer rounded-sm px-1.5 py-0.5 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
              >
                {t('approval.item.inspectProcess')}
              </button>
            ) : null}
          </div>
        </DockedRimRow>
        ) : queueBadge ? (
          <div className="flex shrink-0 justify-end px-3.5 pt-1.5">{queueBadge}</div>
        ) : null}

        <div
          data-slot="approval-panel"
          className={cn(
            'text-[12px]',
            askQuestionMeta ? 'flex min-h-0 flex-1 flex-col' : 'px-3.5 pb-2.5 pt-1',
          )}
        >
          {isSubSessionApproval && decisionContext ? (
            <div
              data-slot="approval-decision-context"
              className="mb-2 rounded-md border border-border/75 bg-muted/45 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-foreground/90 select-text"
            >
              <span className="font-medium text-muted-foreground">
                {t('approval.item.currentProgressLabel')}
              </span>
              <span>{decisionContext}</span>
            </div>
          ) : null}
          {expandsParentScope ? (
            <div
              data-slot="approval-parent-sync-notice"
              className="mb-2 rounded-md border border-amber/35 bg-amber/10 px-2.5 py-1.5 text-[11.5px] leading-relaxed"
            >
              <p className="font-medium text-foreground">
                {mountApproval?.repoDisplayName
                  ? t('approval.item.parentSyncNoticeWithRepo', {
                      repo: mountApproval.repoDisplayName,
                    })
                  : t('approval.item.parentSyncNotice')}
              </p>
              {syncScopeLabels.length > 0 ? (
                <p className="font-mono text-[10.5px] text-muted-foreground">
                  {t('approval.item.syncScopePrefix', { scopes: syncScopeLabels.join(' + ') })}
                </p>
              ) : null}
            </div>
          ) : null}
          {actionBodyContent}
        </div>
      </div>
    );
  }

  const actionPanel = (
    <div
      data-slot="approval-panel"
      data-approval-kind={
        expandsParentScope
          ? 'subsession_scope_expansion'
          : mountApproval
            ? 'project_mount'
            : archiveApproval
              ? 'session_archive'
              : askQuestionMeta
                ? 'ask_question'
                : 'tool'
      }
      data-expands-parent-scope={expandsParentScope ? 'true' : 'false'}
      className={cn(
        'rounded-xl border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] select-none',
        askQuestionMeta
          ? 'border-emphasis/35'
          : expandsParentScope
            ? 'border-amber/55'
            : 'border-amber/35',
        'transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
        isCollapsing ? 'pointer-events-none scale-[0.985] opacity-0' : 'scale-100 opacity-100',
      )}
    >
      {queueBadge ? <div className="mb-1 flex justify-end">{queueBadge}</div> : null}
      {isSubSessionApproval ? (
        <div
          data-slot="approval-subsession-banner"
          className={cn(
            'mb-2.5 rounded-lg border px-2.5 py-2 text-[12px] leading-relaxed',
            expandsParentScope
              ? 'border-amber/40 bg-amber/10 text-foreground'
              : 'border-border/80 bg-muted/45 text-muted-foreground',
          )}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              data-slot="approval-subsession-badge"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium',
                expandsParentScope
                  ? 'bg-amber/20 text-amber'
                  : 'bg-background/85 text-foreground',
              )}
            >
              {originHarnessKind && originHarnessKind !== 'HARNESS_KIND_UNSPECIFIED' ? (
                <HarnessBrandIcon
                  kind={originHarnessKind}
                  providerId={originProviderId}
                  size={13}
                  className="shrink-0"
                />
              ) : (
                <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
              )}
              <span>
                {t('approval.item.collabTaskLabel', {
                  label: originSessionLabel || t('approval.item.collabTaskFallback'),
                })}
              </span>
              {originModelId ? (
                <span className="font-mono text-[10.5px] font-normal text-muted-foreground">
                  · {originModelId}
                </span>
              ) : null}
            </span>
            {expandsParentScope ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber">
                <Layers className="size-3 shrink-0" strokeWidth={1.75} />
                <span>{t('approval.item.syncOpenProjectBadge')}</span>
              </span>
            ) : null}
          </div>
          {decisionContext ? (
            <p
              data-slot="approval-decision-context"
              className="mt-1.5 text-[11.5px] leading-relaxed text-foreground/90 select-text"
            >
              <span className="font-medium text-muted-foreground">
                {t('approval.item.currentProgressLabel')}
              </span>
              <span>{decisionContext}</span>
            </p>
          ) : null}
          {expandsParentScope ? (
            <div data-slot="approval-parent-sync-notice" className="mt-1.5 space-y-1">
              <p className="font-medium text-foreground">
                {mountApproval?.repoDisplayName
                  ? t('approval.item.parentSyncNoticeWithRepo', {
                      repo: mountApproval.repoDisplayName,
                    })
                  : t('approval.item.parentSyncNotice')}
              </p>
              {syncScopeLabels.length > 0 ? (
                <p className="font-mono text-[11px] text-muted-foreground">
                  {t('approval.item.syncScopePrefix', { scopes: syncScopeLabels.join(' + ') })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : isExternalSubagentApproval ? (
        <div
          data-slot="approval-subagent-banner"
          className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/45 px-2.5 py-2 text-[12px] text-muted-foreground"
        >
          <span
            data-slot="approval-subagent-badge"
            className="inline-flex items-center gap-1 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-medium text-foreground"
          >
            <Bot className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} />
            <span>
              {t('approval.item.fromSubagentLabel', {
                label: subagentLabel || t('approval.item.subagentFallback'),
              })}
            </span>
          </span>
          <button
            type="button"
            data-slot="approval-inspect-subagent-btn"
            onClick={() => useSessionStore.getState().focusExternalSubagent(subagentId)}
            className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
          >
            {t('approval.item.inspectProcess')}
          </button>
        </div>
      ) : null}

      {actionBodyContent}
    </div>
  );

  return (
    <div
      data-slot="approval-dock-item"
      data-approval-id={approval.approvalId}
      className="w-full"
    >
      {actionPanel}
    </div>
  );
}

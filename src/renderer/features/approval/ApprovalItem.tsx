import * as React from 'react';
import {
  AlertCircle,
  Check,
  FolderMinus,
  FolderPlus,
  GitBranch,
  Layers,
  MessageCircleQuestion,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  isSubSessionSummary,
  type ApprovalDecisionKind,
  type PendingApproval__Output,
} from '@shared/types/index';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { ShortcutBadge } from '@/components/common/ShortcutBadge';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { resolveSessionMounts, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ApprovalResolvedBanner } from './ApprovalResolvedBanner';
import { extractApprovalPreview, parseProjectMountApproval } from './approvalPreview';
import {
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
  /** 渲染形态：`'timeline'` 嵌入时间轴节点并带左竖线，`'dock'` 作为底部独立浮动停靠项。 */
  variant: 'timeline' | 'dock';
  /** 是否在图标下方绘制垂直时间轴连线（仅 `variant="timeline"` 生效）。 */
  showConnector: boolean;
  /** 是否作为当前首个待审批项展示 `Mod+Enter` / `Esc` 键盘快捷键提示徽章。 */
  isPrimaryShortcutTarget: boolean;
  /** 可选收敛过渡态；当 `phase === 'converged'` 时就地渲染为 {@link ApprovalResolvedBanner}。 */
  converging?: ConvergingApprovalState;
  /** 审批提交回调函数，提交失败时抛出的错误将回显于当前项告警区域。 */
  onDecide: (
    approval: PendingApproval__Output,
    decision: ApprovalDecisionKind,
    options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
  ) => Promise<void>;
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
  converging,
  onDecide,
}: ApprovalItemProps) {
  const [showRawInput, setShowRawInput] = React.useState(false);
  const [rewriteOpen, setRewriteOpen] = React.useState(false);
  const [rewriteDraft, setRewriteDraft] = React.useState(() => approval.inputJson || '');
  const [rewriteError, setRewriteError] = React.useState<string | null>(null);
  const [structuredValue, setStructuredValue] = React.useState(() => approval.prefill || '');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [submittingDecision, setSubmittingDecision] = React.useState<ApprovalDecisionKind | null>(
    null,
  );
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const sessions = useSessionStore((s) => s.sessions);
  const currentSession = useSessionStore((s) => s.view.session);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const currentMounts = React.useMemo(
    () => resolveSessionMounts(currentSession, projectsById),
    [currentSession, projectsById],
  );
  const mountApproval = React.useMemo(
    () => parseProjectMountApproval(approval, registeredRepos, currentMounts),
    [approval, currentMounts, registeredRepos],
  );
  const askQuestionMeta = React.useMemo(
    () => parseAskUserQuestionApproval(approval),
    [approval],
  );
  const preview = React.useMemo(() => extractApprovalPreview(approval), [approval]);

  const originSessionId = (approval.originSessionId || '').trim();
  const expandsParentScope = Boolean(approval.expandsParentScope);
  const syncProjectIds = React.useMemo(
    () => (Array.isArray(approval.syncProjectIds) ? approval.syncProjectIds.filter(Boolean) : []),
    [approval.syncProjectIds],
  );
  const isSubSessionApproval = expandsParentScope || Boolean(originSessionId);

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
    if (!originSessionId) return '';
    const alias = localSessionAliases[originSessionId]?.trim();
    if (alias) return alias;
    const title = originSubSession?.title?.trim();
    if (title) return title;
    return originSessionId.slice(0, 8);
  }, [localSessionAliases, originSessionId, originSubSession?.title]);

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
        return `子会话 (${shortId})`;
      }
      if (parentProjectId && pid === parentProjectId) {
        return `父会话 (${shortId})`;
      }
      if (expandsParentScope && !parentProjectId && hasMatchedSub && syncProjectIds.length === 2) {
        return `父会话 (${shortId})`;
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
  ]);

  const prettyInputToDisplay = mountApproval
    ? mountApproval.sanitizedPrettyInput
    : preview.prettyInput;
  const headerTitle = expandsParentScope
    ? mountApproval
      ? '子会话申请越界挂载'
      : '子会话越界权限申请'
    : mountApproval
      ? mountApproval.actionTitle
      : askQuestionMeta
        ? '等待回答问题'
        : '等待审批';
  const headerTarget = mountApproval
    ? mountApproval.repoDisplayName
    : askQuestionMeta
      ? askQuestionMeta.questions[0]?.header || `共 ${askQuestionMeta.questions.length} 个问题`
      : preview.commandOrTarget;

  const interactionKind = (approval.interactionKind || '').trim().toLowerCase();
  const promptOptions = approval.options ?? [];
  const promptPlaceholder = approval.placeholder || '';
  const promptPrefill = approval.prefill || '';
  const isStructuredSelect = !mountApproval && !askQuestionMeta && interactionKind === 'select' && promptOptions.length > 0;
  const isStructuredInput = !mountApproval && !askQuestionMeta && interactionKind === 'input';
  const isStructuredEditor = !mountApproval && !askQuestionMeta && interactionKind === 'editor';
  const isStructuredConfirm = !mountApproval && !askQuestionMeta && interactionKind === 'confirm';

  React.useEffect(() => {
    setRewriteOpen(false);
    setRewriteError(null);
    setRewriteDraft(prettyInputToDisplay || approval.inputJson || '');
    setStructuredValue(promptPrefill);
  }, [approval.approvalId, approval.inputJson, prettyInputToDisplay, promptPrefill]);

  const handleAction = React.useCallback(
    async (
      decision: ApprovalDecisionKind,
      options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
    ) => {
      if (submittingDecision) return;
      let nextOptions = options;
      if (
        rewriteOpen &&
        approval.supportsRewrite &&
        (decision === 'APPROVAL_DECISION_KIND_ALLOW' ||
          decision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS') &&
        nextOptions?.updatedInputJson === undefined
      ) {
        try {
          const parsed = JSON.parse(rewriteDraft);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            setRewriteError('参数必须是有效的 JSON 对象');
            return;
          }
          setRewriteError(null);
          nextOptions = {
            ...nextOptions,
            updatedInputJson: JSON.stringify(parsed),
          };
        } catch {
          setRewriteError('JSON 格式无效，请检查后重试');
          return;
        }
      }
      setErrorMsg(null);
      setSubmittingDecision(decision);
      try {
        await onDecide(approval, decision, nextOptions);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setSubmittingDecision(null);
      }
    },
    [approval, onDecide, rewriteDraft, rewriteOpen, submittingDecision],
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
    await handleAction('APPROVAL_DECISION_KIND_DENY', {
      reason: '用户跳过回答问题',
    });
  }, [handleAction]);

  // 已完成 150ms 面板淡出收敛时，直接就地渲染单行已裁决节点。
  if (converging?.phase === 'converged') {
    const resolvedItem: ApprovalResolvedBannerItem = {
      id: `converged-${approval.approvalId}`,
      kind: 'approval_resolved',
      turnId: approval.turnId,
      approvalId: approval.approvalId,
      toolCallId: approval.toolCallId,
      decision: converging.decision,
      resolvedByClientId: converging.resolvedByClientId,
      reason: converging.reason,
      timestampUnixMs: Date.now(),
    };
    return (
      <ApprovalResolvedBanner
        item={resolvedItem}
        targetLabel={headerTarget}
        variant={variant === 'timeline' ? 'timeline' : 'banner'}
        showConnector={showConnector}
      />
    );
  }

  const isCollapsing = converging?.phase === 'collapsing';

  const actionPanel = (
    <div
      data-slot="approval-panel"
      data-approval-kind={
        expandsParentScope
          ? 'subsession_scope_expansion'
          : mountApproval
            ? 'project_mount'
            : askQuestionMeta
              ? 'ask_question'
              : 'tool'
      }
      data-expands-parent-scope={expandsParentScope ? 'true' : 'false'}
      className={cn(
        'mt-2.5 rounded-lg border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
        expandsParentScope ? 'border-amber/55' : 'border-border',
        'transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
        isCollapsing ? 'pointer-events-none scale-[0.985] opacity-0' : 'scale-100 opacity-100',
      )}
    >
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
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                expandsParentScope
                  ? 'bg-amber/20 text-amber'
                  : 'bg-background/80 text-foreground',
              )}
            >
              <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
              <span>来自子会话：{originSessionLabel || '子会话'}</span>
            </span>
            {expandsParentScope ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber">
                <Layers className="size-3 shrink-0" strokeWidth={1.75} />
                <span>父子联动扩权</span>
              </span>
            ) : null}
          </div>
          {expandsParentScope ? (
            <div data-slot="approval-parent-sync-notice" className="mt-1.5 space-y-1">
              <p className="font-medium text-foreground">
                批准后将同时为父会话与子会话开启此仓库挂载
                {mountApproval?.repoDisplayName ? `（${mountApproval.repoDisplayName}）` : ''}
              </p>
              {syncScopeLabels.length > 0 ? (
                <p className="font-mono text-[11px] text-muted-foreground">
                  同步作用域：{syncScopeLabels.join(' + ')}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {askQuestionMeta ? (
        <AskUserQuestionCard
          parsed={askQuestionMeta}
          rawInputJson={approval.inputJson}
          mode="approval"
          disabled={isCollapsing}
          busy={Boolean(submittingDecision)}
          errorMessage={errorMsg}
          onSubmit={handleSubmitQuestion}
          onCancel={handleCancelQuestion}
          className="border-0 bg-transparent p-0 shadow-none"
        />
      ) : (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              {mountApproval ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-foreground">
                    {mountApproval.action === 'switch_worktree' ? (
                      <GitBranch className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                    ) : mountApproval.action === 'detach' ? (
                      <FolderMinus className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                    ) : (
                      <FolderPlus className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
                    )}
                    <span>{mountApproval.repoDisplayName}</span>
                    {mountApproval.worktreeDetail ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-normal text-muted-foreground">
                        {mountApproval.worktreeDetail}
                      </span>
                    ) : null}
                  </div>
                  {mountApproval.originRootPath ? (
                    <div
                      data-slot="approval-origin-path"
                      className="truncate font-mono text-[12px] text-muted-foreground"
                      title={mountApproval.originRootPath}
                    >
                      {mountApproval.originRootPath}
                    </div>
                  ) : null}
                  <p className="text-[13px] leading-relaxed text-muted-foreground">
                    {mountApproval.reason || 'AI 申请调整当前对话关联的项目文件夹，确认后将立即生效。'}
                  </p>
                </>
              ) : (
                <p className="text-[13px] leading-relaxed text-muted-foreground">
                  {approval.reason || `允许「${approval.toolName}」执行此操作？`}
                </p>
              )}
            </div>
            {prettyInputToDisplay || approval.supportsRewrite ? (
              <div className="flex shrink-0 items-center gap-1">
                {approval.supportsRewrite && !mountApproval && !askQuestionMeta ? (
                  <button
                    type="button"
                    data-slot="approval-rewrite-toggle"
                    onClick={() => {
                      setRewriteError(null);
                      setRewriteOpen((prev) => !prev);
                    }}
                    className="shrink-0 rounded-sm px-1.5 py-0.5 text-[11.5px] text-primary tx-fast select-none cursor-pointer hover:bg-primary/10"
                  >
                    {rewriteOpen ? '取消编辑' : '编辑参数'}
                  </button>
                ) : null}
                {prettyInputToDisplay ? (
                  <button
                    type="button"
                    onClick={() => setShowRawInput((prev) => !prev)}
                    className="shrink-0 rounded-sm px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast select-none cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {showRawInput ? '收起参数' : '查看参数'}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {rewriteOpen && approval.supportsRewrite && !mountApproval && !askQuestionMeta ? (
            <div data-slot="approval-rewrite-panel" className="mt-2 space-y-1.5">
              <textarea
                rows={4}
                data-slot="approval-rewrite-textarea"
                value={rewriteDraft}
                onChange={(e) => {
                  setRewriteDraft(e.target.value);
                  if (rewriteError) setRewriteError(null);
                }}
                aria-label="修改工具调用参数（JSON 对象）"
                className="w-full rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
              />
              {rewriteError ? (
                <p data-slot="approval-rewrite-error" className="text-[11.5px] text-destructive" role="alert">
                  {rewriteError}
                </p>
              ) : null}
            </div>
          ) : null}

          {showRawInput && prettyInputToDisplay ? (
            <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[11.5px] leading-[1.55] text-foreground select-text">
              {prettyInputToDisplay}
            </pre>
          ) : null}

          {errorMsg ? (
            <p className="mt-2 text-[12px] text-destructive" role="alert">
              {errorMsg}
            </p>
          ) : null}

          {isStructuredSelect ? (
            <div className="mt-3 space-y-2">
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
                    className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-[12.5px] font-medium text-foreground tx-fast select-none hover:border-primary/40 hover:bg-primary/8 disabled:opacity-55 cursor-pointer"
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
                  <span>取消</span>
                </AsyncActionButton>
              </div>
            </div>
          ) : isStructuredInput ? (
            <div className="mt-3 space-y-2">
              <input
                type="text"
                data-slot="approval-prompt-input"
                value={structuredValue}
                placeholder={promptPlaceholder || '请输入内容…'}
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
                  <span>确认提交</span>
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
                  <span>取消</span>
                </AsyncActionButton>
              </div>
            </div>
          ) : isStructuredEditor ? (
            <div className="mt-3 space-y-2">
              <textarea
                rows={4}
                data-slot="approval-prompt-editor"
                value={structuredValue}
                placeholder={promptPlaceholder || '请输入详细内容…'}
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
                  <span>确认提交</span>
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
                  <span>取消</span>
                </AsyncActionButton>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <AsyncActionButton
                size="sm"
                variant="default"
                loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
                disabled={Boolean(submittingDecision) || isCollapsing}
                onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW')}
                className="h-8 px-3.5 text-[13px]"
              >
                <Check className="size-3.5" strokeWidth={1.75} />
                <span>
                  {expandsParentScope
                    ? '允许（父子同开）'
                    : mountApproval
                      ? '允许挂载变更'
                      : isStructuredConfirm
                        ? '确认'
                        : '允许执行'}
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
                className="h-8 px-3.5 text-[13px]"
              >
                <X className="size-3.5" strokeWidth={1.75} />
                <span>{isStructuredConfirm ? '取消' : '拒绝'}</span>
                {isPrimaryShortcutTarget ? <ShortcutBadge keys="Esc" className="ml-0.5" /> : null}
              </AsyncActionButton>

              {!mountApproval && !isStructuredConfirm ? (
                <AsyncActionButton
                  size="sm"
                  variant="ghost"
                  loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS'}
                  disabled={Boolean(submittingDecision) || isCollapsing}
                  onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW_ALWAYS')}
                  className="ml-auto h-8 px-2.5 text-[12.5px] text-muted-foreground"
                >
                  本会话始终允许
                </AsyncActionButton>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );

  if (variant === 'dock') {
    return (
      <div
        data-slot="approval-dock-item"
        data-approval-id={approval.approvalId}
        className="w-full"
      >
        <div className="flex items-center gap-2 text-[13.5px]">
          <span
            className={cn(
              'flex size-5 shrink-0 items-center justify-center',
              askQuestionMeta ? 'text-primary' : 'text-amber',
            )}
            aria-hidden="true"
          >
            {askQuestionMeta ? (
              <MessageCircleQuestion className="size-3.5" strokeWidth={1.75} />
            ) : (
              <ShieldAlert className="size-3.5" strokeWidth={1.75} />
            )}
          </span>
          <span className="shrink-0 font-medium text-foreground">{headerTitle}</span>
          <span className="min-w-0 truncate font-mono text-[12.5px] text-muted-foreground">
            {headerTarget}
          </span>
        </div>
        {actionPanel}
      </div>
    );
  }

  return (
    <div
      role="listitem"
      data-slot="approval-timeline-node"
      data-approval-id={approval.approvalId}
      className="flex gap-3"
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div
          className={cn(
            'mt-[3px] flex size-5 items-center justify-center',
            askQuestionMeta ? 'text-primary' : 'text-amber',
          )}
          aria-hidden="true"
        >
          {askQuestionMeta ? (
            <MessageCircleQuestion className="size-3.5" strokeWidth={1.75} />
          ) : (
            <AlertCircle className="size-3.5" strokeWidth={1.75} />
          )}
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>
      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex items-center gap-2 text-[13.5px]">
          <span className="shrink-0 font-medium text-foreground">{headerTitle}</span>
          <span className="min-w-0 truncate font-mono text-[12.5px] text-muted-foreground">
            {headerTarget}
          </span>
        </div>
        {actionPanel}
      </div>
    </div>
  );
}

/**
 * `[Renderer]` 单个会话的完整聊天工作台页面容器（时间轴、顶栏、审批停靠与输入舱编排）。
 *
 * @remarks
 * 对应设计与规范见 `design/0007`、`design/0016`、`design/0019`、`design/0020`、`design/0022`、`design/0038` 与 `spec/0007`。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  queuedTurn,
  turnAttachmentsToExternalFiles,
  type LocalQueueDispatchOutcome,
  type LocalQueueItem,
} from '../approval/sessionQueue';
import { ArrowUpRight, ChevronUp, MessageCircleQuestion, RotateCw, ShieldAlert } from 'lucide-react';
import {
  isSubSessionSummary,
  resolveEffectiveSessionControlMode,
  type PendingApproval__Output,
} from '@shared/types/index';
import { DockedRim, DockedRimRow } from '@/components/ui/docked-rim';
import type { TimelineTurnStatus } from '@/entities/timeline/index';
import {
  ApprovalDock,
  AskUserQuestionCard,
  AuthGuideCard,
  ElicitationDock,
  LocalQueueBar,
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
  parseAskUserQuestionApproval,
  useSessionLocalQueue,
  type AskUserQuestionSubmission,
  type ElicitationRequest,
  type ElicitationResponsePayload,
  type LocalQueueTurnTerminalStatus,
} from '@/features/approval/index';
import type { ExternalAttachmentItem } from '@/features/composer/ComposerAttachments';
import {
  ComposerBar,
  extractMentionsFromMarkup,
  markupToPlainPrompt,
  type ComposerBarProps,
  type ContinuationTargetSelection,
  type LocalQueueEnqueuePayload,
} from '@/features/composer/index';
import { EASE_OUT_EXPO, resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ChatStageResizeHandles, useChatStageWidth } from '@/app/layout/chatStageWidth';
import { useWorkbenchCorridor } from '@/app/layout/corridorContext';
import { readDraft, sessionDraftKey, updateDraft, useComposerDraft } from '@/features/composer/composerDraft';
import { useConnectionStore } from '@/stores/connection.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ArchiveSnapshotBanner, useArchivedSession } from '@/features/archive/ArchiveSnapshotBanner';
import { ChatTimeline } from './ChatTimeline';
import { RepoRenameProposal } from './RepoRenameProposal';
import { SubagentConversationView } from './SubagentConversationView';
import { SubSessionManagedBar } from './SubSessionManagedBar';
import { ParentRemoteReleaseBar, SubSessionTakeoverDock } from './SubSessionTakeoverDock';
import {
  DockedPlanRimBar,
  extractSessionPlanEntries,
  type FloatingPlanEntry,
} from './FloatingPlanPill';
import { TelemetryCapsule } from './TelemetryCapsule';
import { useSessionContinuation } from './useSessionContinuation';

// ==============================
// 导出属性契约与会话页面容器
// ==============================

/**
 * 触发 `AUTH_REQUIRED` 时冻结捕获的完整待发快照（H12：授权完成后精确重发失败快照）。
 */
export interface PendingAuthSubmissionSnapshot {
  /** 触发授权失败时归属的会话 ID。 */
  readonly sessionId: string;
  /** 已展开纯文本提示词。 */
  readonly prompt: string;
  /** 保留行内引用标记的原始 `draftMarkup`。 */
  readonly markup: string;
  /** 从快照中提取去重后的上下文引用列表。 */
  readonly mentions: readonly string[];
}

/**
 * 触发纯 GUI 授权引导卡的上下文描述。
 */
export interface SessionAuthPromptState {
  /** 需要授权的具名 Provider 名称。 */
  readonly providerName: string;
  /** 可选简要原因描述。 */
  readonly reason?: string;
  /** 可选 OAuth 系统浏览器跳转地址。 */
  readonly authUrl?: string;
  /** 队列消息由原队列负责重试，不再另建一份纯文本授权快照。 */
  readonly queuedItemId?: string;
  /** 触发本次授权拦截时的完整待发快照（用于精确续发，不盲读当前编辑区）。 */
  readonly pendingSubmission?: PendingAuthSubmissionSnapshot;
}

/**
 * {@link SessionChatPage} 组件的输入属性。
 */
export interface SessionChatPageProps {
  /** 路由层传入的目标会话 ID（`/nodes/$nodeId/sessions/$sessionId`）；变动时同步至 `useSessionStore`。 */
  sessionId?: string;
  /** 显式覆盖的工作区根目录路径，供右侧文件检查器与 `@mention` 补全使用。 */
  workspaceRoot?: string;
  /** 点击时间轴任意 Diff 计数时触发的自定义跳转回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击轮次检查点按钮时触发的自定义跳转回调。 */
  onOpenCheckpoints?: () => void;
  /** 可选显式注入的执行计划条目列表；省略时自动从会话时间轴中提取最新计划快照。 */
  planEntries?: readonly FloatingPlanEntry[];
  /** 可选外部注入的待处理 ACP Elicitation 问询队列。 */
  elicitationRequests?: readonly ElicitationRequest[];
  /** 响应 ACP Elicitation 问询时的回调。 */
  onRespondElicitation?: (payload: ElicitationResponsePayload) => Promise<void> | void;
  /** 可选外部注入的 `AUTH_REQUIRED` 授权引导上下文。 */
  authPrompt?: SessionAuthPromptState | null;
  /** 可选外部浏览器打开覆盖回调（用于单测或主进程桥接）。 */
  onOpenExternalUrl?: (url: string) => boolean | Promise<boolean> | void;
  /** 可选显式开关跨渠道对话接续入口（省略时按顶层标准会话与节点能力自动推导）。 */
  continuationEnabled?: boolean;
  /** 对话态在模型选择器中点选目标渠道具体模型时触发（供 W3 接入 PrepareContinuation RPC）。 */
  onSelectContinuationTarget?: (target: ContinuationTargetSelection) => void;
  /** 投递未知核对态点击「结束核对，保留原渠道」时触发（供 W3 接入 CancelContinuation RPC）。 */
  onAbandonReconcileContinuation?: (operationId: string) => Promise<void> | void;
  /** 投递未知核对态点击「查看目标记录」时触发。 */
  onViewReconcileTargetHistory?: (operationId: string) => void;
  /** 透传给底部 {@link ComposerBar} 的部分覆盖属性。 */
  composerProps?: Partial<ComposerBarProps>;
  /** 附加到 `<section>` 根容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 根据协议 `turnStatus` 与末轮已提交状态推导本轮终态（H02 区分正常完成 vs 中止/失败）。
 */
export function resolveLastTurnTerminalStatus(
  turnStatus: string,
  lastCommittedStatus?: TimelineTurnStatus | null,
): LocalQueueTurnTerminalStatus {
  if (turnStatus === 'TURN_STATUS_ABORTED') return 'aborted';
  if (turnStatus === 'TURN_STATUS_FAILED') return 'failed';
  if (
    lastCommittedStatus === 'aborted' ||
    lastCommittedStatus === 'failed' ||
    lastCommittedStatus === 'completed'
  ) {
    return lastCommittedStatus;
  }
  if (turnStatus === 'TURN_STATUS_COMPLETED') return 'completed';
  return null;
}

/**
 * `[Renderer]` 根据当前草稿构建不可变待发快照（供 H12 授权恢复精确重发）。
 */
export function buildPendingAuthSnapshot(
  sessionId: string,
  markup: string,
  plainTextOverride?: string,
): PendingAuthSubmissionSnapshot | undefined {
  const cleanSessionId = sessionId.trim();
  const prompt = (plainTextOverride ?? markupToPlainPrompt(markup)).trim();
  if (!cleanSessionId || !prompt) return undefined;
  return {
    sessionId: cleanSessionId,
    prompt,
    markup,
    mentions: extractMentionsFromMarkup(markup),
  };
}

function extractUrlFromError(err: unknown): string | undefined {
  const text = err instanceof Error ? err.message : String(err ?? '');
  const match = text.match(/https?:\/\/[^\s"'<>]+/i);
  return match?.[0];
}

function isElicitationApproval(approval: PendingApproval__Output): boolean {
  const kind = (approval.interactionKind || '').trim().toLowerCase();
  return (
    kind === 'elicitation_form' ||
    kind === 'elicitation_url' ||
    Boolean((approval.elicitationId || '').trim()) ||
    Boolean((approval.elicitationUrl || '').trim())
  );
}

function deriveElicitationRequestFromApproval(
  approval: PendingApproval__Output,
): ElicitationRequest {
  const kind = (approval.interactionKind || '').trim().toLowerCase();
  const elicitationId = (approval.elicitationId || approval.approvalId).trim();
  const originTitle = (approval.originTitle || '').trim();
  const providerLabel = originTitle
    ? `协作任务：${originTitle}`
    : (approval.subagentTitle || '').trim() || undefined;
  const descriptionParts = [
    (approval.decisionContext || '').trim()
      ? `当前进展：${(approval.decisionContext || '').trim()}`
      : '',
    (approval.reason || '').trim(),
  ].filter(Boolean);
  const description = descriptionParts.join(' · ') || undefined;

  if (kind === 'elicitation_url' || Boolean((approval.elicitationUrl || '').trim())) {
    return {
      kind: 'url',
      elicitationId,
      providerName: providerLabel,
      title: originTitle ? `${originTitle} 需要外部确认` : '需要确认外部链接',
      description,
      url: (approval.elicitationUrl || '').trim(),
    };
  }

  let parsedFields: Array<{
    name: string;
    title?: string;
    description?: string;
    type: 'string' | 'boolean' | 'enum';
    options?: Array<string | { value: string; label?: string }>;
    required?: boolean;
    defaultValue?: string | boolean;
    placeholder?: string;
  }> = [];
  try {
    const raw = JSON.parse(approval.inputJson || '{}') as Record<string, unknown>;
    const schema = (raw.requestedSchema ?? raw.schema ?? raw) as Record<string, unknown>;
    const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
    const requiredSet = new Set(
      Array.isArray(schema.required)
        ? schema.required.filter((v): v is string => typeof v === 'string')
        : [],
    );
    if (props && typeof props === 'object') {
      parsedFields = Object.entries(props).map(([name, def]) => {
        const enumVals = Array.isArray(def?.enum)
          ? def.enum.filter((v): v is string => typeof v === 'string')
          : [];
        const fieldType: 'string' | 'boolean' | 'enum' =
          enumVals.length > 0
            ? 'enum'
            : def?.type === 'boolean'
              ? 'boolean'
              : 'string';
        return {
          name,
          title: typeof def?.title === 'string' ? def.title : undefined,
          description: typeof def?.description === 'string' ? def.description : undefined,
          type: fieldType,
          ...(enumVals.length > 0 ? { options: enumVals } : {}),
          required: requiredSet.has(name),
          ...(typeof def?.default === 'string' || typeof def?.default === 'boolean'
            ? { defaultValue: def.default }
            : {}),
        };
      });
    }
  } catch {
    parsedFields = [];
  }

  return {
    kind: 'form',
    elicitationId,
    providerName: providerLabel,
    title: originTitle ? `${originTitle} 需要补充信息` : '需要补充信息',
    description,
    fields:
      parsedFields.length > 0
        ? parsedFields
        : [
            {
              name: 'response',
              title: '补充说明',
              type: 'string',
              placeholder: approval.placeholder || '请输入内容…',
              defaultValue: approval.prefill || '',
              required: true,
            },
          ],
  };
}

function resolveSessionProviderDisplayName(
  harnessKind: unknown,
  harnesses: ReadonlyArray<{ readonly kind?: unknown; readonly displayName?: string }>,
): string {
  const matched = harnesses.find((h) => h.kind === harnessKind && h.displayName);
  if (matched?.displayName) return matched.displayName;
  if (typeof harnessKind === 'string' && harnessKind.trim()) {
    return harnessKind
      .replace(/^HARNESS_KIND_/i, '')
      .split('_')
      .filter(Boolean)
      .map((s) => s[0].toUpperCase() + s.slice(1).toLowerCase())
      .join(' ');
  }
  return '当前 Provider';
}

/**
 * `[Renderer]` 会话主舞台页面容器（对应 `/nodes/$nodeId/sessions/$sessionId`）。
 *
 * @remarks
 * 统一装配：
 * - 顶部中央悬浮计划胶囊 {@link FloatingPlanPill}（并在存在计划时自动为时间轴顶部预留留白）；
 * - 主对话时间轴 {@link ChatTimeline}；
 * - 输入舱上方同槽位阻塞停靠区（{@link AuthGuideCard} / {@link ElicitationDock} 聚焦最前沿 1 张）
 *   与按 `sessionId` 落盘持久化的本机待发队列 {@link LocalQueueBar}；
 * - 底部独立悬浮输入舱 {@link ComposerBar}，并按 `sessionId` 隔离未发送草稿（H13）、冻结捕获
 *   授权待发快照（H12）、严格以 `activeSessionIdRef` 守卫跨会话 UI 更新（H03）。
 */
export function SessionChatPage({
  sessionId,
  workspaceRoot,
  onOpenDiff,
  onOpenCheckpoints,
  planEntries: propPlanEntries,
  elicitationRequests = [],
  onRespondElicitation,
  authPrompt: propAuthPrompt,
  onOpenExternalUrl,
  continuationEnabled: propContinuationEnabled,
  onSelectContinuationTarget,
  onAbandonReconcileContinuation,
  onViewReconcileTargetHistory,
  composerProps,
  className,
}: SessionChatPageProps) {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeSubagentId = useSessionStore((s) => s.activeSubagentId);
  const focusExternalSubagent = useSessionStore((s) => s.focusExternalSubagent);
  const selectSession = useSessionStore((s) => s.selectSession);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const resolveApproval = useSessionStore((s) => s.resolveApproval);
  const takeoverSession = useSessionStore((s) => s.takeoverSession);
  const releaseSessionControl = useSessionStore((s) => s.releaseSessionControl);
  const sessions = useSessionStore((s) => s.sessions);
  const sessionItems = useSessionStore((s) => s.view.items);
  const externalSubagents = useSessionStore((s) => s.view.externalSubagents);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  // BUG 0100: 严禁在页面顶层订阅高频 50fps 变化的 s.activeTurn 对象，仅订阅低频标量切片。
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status ?? null);
  const activeTurnId = useSessionStore((s) => s.activeTurn?.turnId ?? s.view.activeTurnId);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const sessionSummary = useSessionStore((s) => s.view.session);
  const viewCapabilities = useSessionStore((s) => s.view.capabilities);
  const turnStatus = useSessionStore((s) => s.view.turnStatus);
  const lastError = useSessionStore((s) => s.view.lastError);
  const remoteQueue = useSessionStore((s) => s.view.remoteQueue);
  const deliveryDrafts = useSessionStore((s) => s.view.deliveryDrafts);
  const activeContinuation = useSessionStore((s) => s.view.activeContinuation);
  const continuationMarkers = useSessionStore((s) => s.view.continuationMarkers);
  const daemonCapabilities = useConnectionStore((s) => s.connection.handshake?.capabilities);
  const connectionMode = useConnectionStore((s) => s.connection.mode);
  const supportsDaemonFollowUp = useSessionStore((s) =>
    (s.view.capabilities ?? s.view.session?.harnessCapabilities)?.daemonFollowUp === true,
  );
  const daemonFollowUp = useUiStore((s) => s.realtimeDeliveryEnabled) && supportsDaemonFollowUp;
  const resolveDelivery = useSessionStore((s) => s.resolveDelivery);
  const resumeRemoteQueue = useSessionStore((s) => s.resumeRemoteQueue);
  const pauseRemoteQueue = useSessionStore((s) => s.pauseRemoteQueue);
  const promoteRemoteDelivery = useSessionStore((s) => s.promoteRemoteDelivery);
  const dispatchRemoteDeliveryNow = useSessionStore((s) => s.dispatchRemoteDeliveryNow);
  const clearRemoteQueue = useSessionStore((s) => s.clearRemoteQueue);
  const consumeForkDraftPrompt = useSessionStore((s) => s.consumeForkDraftPrompt);
  const redoSessionAction = useSessionStore((s) => s.redoSession);
  const [redoingRollback, setRedoingRollback] = React.useState(false);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);
  const pushToast = useUiStore((s) => s.pushToast);
  const chatStageStyle = useUiStore((s) => s.chatStageStyle);
  const { floatingBoardColumnReservePx } = useWorkbenchCorridor();

  const effectiveSessionId = sessionId ?? activeSessionId;
  const archived = useArchivedSession(effectiveSessionId, sessionSummary);
  const sessionKey = (effectiveSessionId || '').trim();
  const subSessionsForCurrent = useSessionStore((s) =>
    sessionKey ? s.subSessionsByParentId[sessionKey] : undefined,
  );
  const pendingDraftPrompt = useSessionStore((s) =>
    sessionKey ? s.pendingForkDraftBySession[sessionKey] : undefined,
  );

  // 当当前会话在运行期间新创建了 SubAgent（外部子代理 / 子会话 / 委派工具）且看板处于关闭或其他 Tab 时，
  // 被动打开实况看板并唤醒智能体卡片展开，让新 SubAgent 带插入动画落入看板供用户交互。
  const subagentBaselineSessionRef = React.useRef<string>('');
  const wasLoadingSnapshotRef = React.useRef<boolean>(loadingSnapshot);
  const knownSubagentIdsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    const currentIds = new Set<string>();
    for (const ext of externalSubagents) {
      if (ext.subagentId) currentIds.add(`ext:${ext.subagentId}`);
    }
    for (const sub of subSessionsForCurrent ?? []) {
      if (sub.sessionId) currentIds.add(`sub:${sub.sessionId}`);
    }
    for (const item of sessionItems) {
      if (
        item.kind === 'tool_call' &&
        (item.activity.verb === 'subagent' || item.activity.verb === 'subsession')
      ) {
        const key = (item.linkedSubagentId || item.activity.subagent?.childId || item.id).trim();
        if (key) currentIds.add(`tool:${key}`);
      }
    }

    // 切换会话或刚完成历史快照水合时仅刷新基线，不对历史旧记录误弹看板。
    if (
      !sessionKey ||
      subagentBaselineSessionRef.current !== sessionKey ||
      loadingSnapshot ||
      wasLoadingSnapshotRef.current
    ) {
      subagentBaselineSessionRef.current = sessionKey;
      wasLoadingSnapshotRef.current = loadingSnapshot;
      knownSubagentIdsRef.current = currentIds;
      return;
    }

    let hasNewSubagent = false;
    for (const id of currentIds) {
      if (!knownSubagentIdsRef.current.has(id)) {
        knownSubagentIdsRef.current.add(id);
        hasNewSubagent = true;
      }
    }
    if (hasNewSubagent) {
      useUiStore.getState().revealBoardForSubagent();
    }
  }, [externalSubagents, loadingSnapshot, sessionItems, sessionKey, subSessionsForCurrent]);
  const sessionFocusRoot = React.useMemo(
    () => resolveSessionFocusWorkspaceRoot(sessionSummary, projectsById, activeMountIdBySession),
    [activeMountIdBySession, projectsById, sessionSummary],
  );
  const effectiveWorkspaceRoot = sanitizeWorkspaceRpcRoot(workspaceRoot) || sessionFocusRoot;

  // H13：渲染时直接读取目标草稿，不在切换后的 effect 中搬运旧值。
  const draftNode = useConnectionStore((s) => s.activeNodeId || s.connection.endpointAddress || 'default');
  const draftKey = sessionDraftKey(draftNode, sessionKey);
  const { markup: localDraftMarkup } = useComposerDraft(draftKey);
  const setLocalDraftMarkup = React.useCallback((markup: string) => {
    updateDraft(draftKey, { markup });
  }, [draftKey]);
  const latestLocalDraftRef = React.useRef<string>('');

  const [localSyncVersion, setLocalSyncVersion] = React.useState(0);
  const [localAuthPrompt, setLocalAuthPrompt] = React.useState<SessionAuthPromptState | null>(null);
  const [resumingAuth, setResumingAuth] = React.useState(false);

  const activeSessionIdRef = React.useRef(effectiveSessionId);
  const resumeGenRef = React.useRef(0);
  const remoteQueueClearGenRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const onDraftMarkupChangeRef = React.useRef(composerProps?.onDraftMarkupChange);
  onDraftMarkupChangeRef.current = composerProps?.onDraftMarkupChange;
  const [clearingRemoteQueue, setClearingRemoteQueue] = React.useState(false);
  const [collapsedAskKey, setCollapsedAskKey] = React.useState('');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const isControlledDraft = composerProps?.draftMarkup !== undefined;
  const draftMarkup = isControlledDraft ? (composerProps?.draftMarkup ?? '') : localDraftMarkup;
  const syncVersion =
    composerProps?.syncVersion !== undefined ? composerProps.syncVersion : localSyncVersion;

  latestLocalDraftRef.current = draftMarkup;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      resumeGenRef.current += 1;
      remoteQueueClearGenRef.current += 1;
    };
  }, []);

  // 分叉预填与会话瞬态重置。
  React.useLayoutEffect(() => {
    if (sessionKey) {
      const forkPrefill = consumeForkDraftPrompt(sessionKey);
      if (forkPrefill !== undefined) {
        if (!isControlledDraft) {
          setLocalDraftMarkup(forkPrefill);
          latestLocalDraftRef.current = forkPrefill;
          setLocalSyncVersion((v) => v + 1);
        } else {
          onDraftMarkupChangeRef.current?.(forkPrefill);
        }
      }
    }

    activeSessionIdRef.current = effectiveSessionId;
    resumeGenRef.current += 1;
    remoteQueueClearGenRef.current += 1;
    setClearingRemoteQueue(false);
    setCollapsedAskKey('');
    setLocalAuthPrompt(null);
    setResumingAuth(false);
  }, [effectiveSessionId, sessionKey, isControlledDraft, consumeForkDraftPrompt, pendingDraftPrompt, setLocalDraftMarkup]);

  // 直接通过 URL 导航至指定会话时，保持路由参数与 SessionStore 同步。
  React.useEffect(() => {
    if (!sessionId || sessionId === activeSessionId) return;
    void selectSession(sessionId);
  }, [sessionId, activeSessionId, selectSession]);

  // 将当前有效工作区路径同步到 WorkspaceStore（0 挂载纯对话同步清空为 ''，杜绝残留旧仓或泄露 p/<hash>）。
  React.useEffect(() => {
    setWorkspaceRoot(effectiveWorkspaceRoot);
  }, [effectiveWorkspaceRoot, setWorkspaceRoot]);

  const resolvedPlanEntries = React.useMemo(() => {
    if (propPlanEntries) return propPlanEntries;
    return extractSessionPlanEntries(sessionItems);
  }, [propPlanEntries, sessionItems]);

  const hasPlanEntries = resolvedPlanEntries.length > 0;
  const activeAuthPrompt = propAuthPrompt !== undefined ? propAuthPrompt : localAuthPrompt;
  const isTurnRunning =
    activeTurnStatus === 'running' || turnStatus === 'TURN_STATUS_RUNNING';

  const lastCommittedStatus =
    committedTurns.length > 0 ? committedTurns[committedTurns.length - 1]?.status ?? null : null;
  const lastTurnTerminalStatus = React.useMemo(
    () => resolveLastTurnTerminalStatus(turnStatus, lastCommittedStatus),
    [turnStatus, lastCommittedStatus],
  );

  const isViewingSubSession = Boolean(sessionSummary && isSubSessionSummary(sessionSummary));

  // 实时态非阻塞交互问答（AskUserQuestion / ask_question）统一收口至输入舱顶沿 DockedRim 托盘（bugs/0092），
  // 并纳入 hasBlockingGate 阻断门控，确保触发 ask-question 时暂停待发队列等待用户决策，绝不误当作回合结束直接发出。
  const [submittedQuestionIds, setSubmittedQuestionIds] = React.useState<readonly string[]>([]);
  React.useEffect(() => {
    setSubmittedQuestionIds([]);
  }, [sessionKey]);

  // BUG 0097: 按 originSessionId 隔离当前会话专属审批，避免聚合进父流的直属子会话审批误锁父会话队列。
  const ownPendingApprovals = React.useMemo(
    () =>
      pendingApprovals.filter(
        (item) =>
          !effectiveSessionId ||
          !item.originSessionId ||
          item.originSessionId === effectiveSessionId,
      ),
    [pendingApprovals, effectiveSessionId],
  );

  const ownElicitationRequests = React.useMemo(() => {
    const ownIds = new Set<string>();
    for (const a of ownPendingApprovals) {
      if (a.approvalId) ownIds.add(a.approvalId);
      if (a.elicitationId) ownIds.add(a.elicitationId);
    }
    return elicitationRequests.filter((item) => ownIds.has(item.elicitationId));
  }, [elicitationRequests, ownPendingApprovals]);

  const blockedQuestionToolIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const approval of ownPendingApprovals) {
      if (approval.toolCallId) ids.add(approval.toolCallId);
      if (isAskUserQuestionToolName(approval.toolName)) {
        ids.add('__ask_question_pending__');
      }
    }
    return ids;
  }, [ownPendingApprovals]);

  const pendingTurnQuestion = React.useMemo(() => {
    if (archived || isViewingSubSession) return null;
    // 依赖低频结构变化后的 sessionItems / activeTurnStatus，仅在工具或轮次结构变更时重算。
    const currentActiveTurn = useSessionStore.getState().activeTurn;
    return findPendingTurnAskQuestion(committedTurns, currentActiveTurn, {
      blockedQuestionToolIds,
      submittedQuestionIds,
    });
  }, [
    archived,
    isViewingSubSession,
    committedTurns,
    sessionItems,
    activeTurnId,
    activeTurnStatus,
    blockedQuestionToolIds,
    submittedQuestionIds,
  ]);

  const hasPendingAskQuestion = React.useMemo(() => {
    if (archived || isViewingSubSession) return false;
    if (pendingTurnQuestion) return true;
    const currentActiveTurn = useSessionStore.getState().activeTurn;
    return hasPendingAskQuestionDecision(committedTurns, currentActiveTurn, {
      blockedQuestionToolIds,
      submittedQuestionIds,
    });
  }, [
    archived,
    isViewingSubSession,
    pendingTurnQuestion,
    committedTurns,
    sessionItems,
    activeTurnId,
    activeTurnStatus,
    blockedQuestionToolIds,
    submittedQuestionIds,
  ]);

  const hasBlockingGate = Boolean(
    activeAuthPrompt ||
      ownElicitationRequests.length > 0 ||
      ownPendingApprovals.length > 0 ||
      hasPendingAskQuestion,
  );

  const handleDraftMarkupChange = React.useCallback(
    (nextMarkup: string) => {
      if (!isControlledDraft) {
        latestLocalDraftRef.current = nextMarkup;
        setLocalDraftMarkup(nextMarkup);
      }
      composerProps?.onDraftMarkupChange?.(nextMarkup);
    },
    [setLocalDraftMarkup, isControlledDraft, composerProps],
  );

  const handleDispatchQueuedItem = React.useCallback(
    async (item: LocalQueueItem): Promise<LocalQueueDispatchOutcome> => {
      const targetSessionId = activeSessionIdRef.current;
      // BUG 0133：若会话已切离或快照尚未对齐目标会话，返回 'deferred' 而非 false，绝不误标 error 暂停。
      if (!targetSessionId || item.sessionId !== targetSessionId) return 'deferred';
      // 同步读取 store 最新态做二次防线，按 originSessionId 隔离本会话审批，杜绝 ask-question 或本会话审批刚到达瞬间抢跑误发
      const liveState = useSessionStore.getState();
      if (
        liveState.loadingSnapshot ||
        (liveState.view.session?.sessionId &&
          liveState.view.session.sessionId !== targetSessionId)
      ) {
        return 'deferred';
      }
      const liveOwnApprovals = liveState.view.pendingApprovals.filter(
        (approval) => !approval.originSessionId || approval.originSessionId === targetSessionId,
      );
      if (
        liveOwnApprovals.length > 0 ||
        (!isViewingSubSession &&
          hasPendingAskQuestionDecision(liveState.committedTurns, liveState.activeTurn, {
            blockedQuestionToolIds,
            submittedQuestionIds,
          }))
      ) {
        return 'deferred';
      }
      try {
        const ack = await sendCommand(queuedTurn(item, extractMentionsFromMarkup));
        if (ack.status === 'COMMAND_ACK_STATUS_REJECTED') {
          throw new Error(ack.message || '消息未发送，请重试');
        }
        return true;
      } catch (err) {
        // H03：所有可见 UI 提示与授权弹卡必须位于同会话守卫内，绝不把会话 A 的提示弹到会话 B
        if (activeSessionIdRef.current === targetSessionId) {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (/\bauth[_\s-]?required\b|未授权|需授权|unauthorized|unauthenticated/i.test(msg)) {
            const providerName = resolveSessionProviderDisplayName(
              sessionSummary?.harnessKind,
              harnesses,
            );
            setLocalAuthPrompt({
              providerName,
              reason: msg,
              authUrl: extractUrlFromError(err),
              queuedItemId: item.id,
            });
          }
          pushToast(msg || '续发本机队列消息失败', 'error');
        }
        return false;
      }
    },
    [
      blockedQuestionToolIds,
      harnesses,
      pushToast,
      sendCommand,
      sessionSummary?.harnessKind,
      submittedQuestionIds,
    ],
  );

  const handleInterruptForQueueSendNow = React.useCallback(async (): Promise<boolean> => {
    const targetSessionId = activeSessionIdRef.current;
    if (!targetSessionId) return false;
    // BUG 0098: 强绑定非空 expectedTurnId，绝不发出无目标 turnId 的中断指令，防止状态滞后时误停后续轮次。
    const targetTurnId = (activeTurnId || useSessionStore.getState().view.activeTurnId || '').trim();
    if (!targetTurnId) return false;
    try {
      await sendCommand({
        sessionId: targetSessionId,
        interrupt: {
          turnId: targetTurnId,
          reason: 'user_requested',
        },
      });
      return true;
    } catch (err) {
      if (activeSessionIdRef.current === targetSessionId) {
        pushToast(err instanceof Error ? err.message : '中断当前轮次失败', 'error');
      }
      return false;
    }
  }, [activeTurnId, pushToast, sendCommand]);

  // BUG 0133：仅当快照加载完成且 view.session 已对齐目标会话（或外传非空 prop 时）才允许本机队列边沿判定与自动续发。
  const viewSessionId = useSessionStore((s) => s.view.session?.sessionId ?? null);
  const isSessionViewReady =
    !loadingSnapshot &&
    Boolean(effectiveSessionId) &&
    (!viewSessionId || viewSessionId === effectiveSessionId);

  const localQueue = useSessionLocalQueue({
    sessionId: effectiveSessionId,
    // BUG 0098: 仅以真实回合运行态判断 isTurnRunning，不再把远端待发项误判为运行中。
    isTurnRunning,
    lastTurnTerminalStatus,
    hasBlockingGate,
    hasError: Boolean(lastError),
    daemonFollowUp,
    viewReady: isSessionViewReady,
    onDispatchItem: handleDispatchQueuedItem,
    onInterruptTurn: handleInterruptForQueueSendNow,
  });

  const stashedDraftBeforeEditRef = React.useRef<{
    sessionKey: string;
    markup: string;
    files: readonly ExternalAttachmentItem[];
  } | null>(null);

  React.useEffect(() => {
    if (stashedDraftBeforeEditRef.current && stashedDraftBeforeEditRef.current.sessionKey !== sessionKey) {
      stashedDraftBeforeEditRef.current = null;
    }
  }, [sessionKey]);

  const focusComposerEditor = React.useCallback(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    window.requestAnimationFrame(() => {
      const editor = document.querySelector<HTMLElement>('[data-slot="composer-inline-editor"]');
      editor?.focus();
    });
  }, []);

  const syncDraftToComposer = React.useCallback(
    (nextMarkup: string, nextFiles?: readonly ExternalAttachmentItem[]) => {
      latestLocalDraftRef.current = nextMarkup;
      if (!isControlledDraft) {
        updateDraft(draftKey, {
          markup: nextMarkup,
          ...(nextFiles !== undefined ? { files: nextFiles } : {}),
        });
        setLocalSyncVersion((v) => v + 1);
      } else if (nextFiles !== undefined) {
        updateDraft(draftKey, { files: nextFiles });
      }
      onDraftMarkupChangeRef.current?.(nextMarkup);
    },
    [draftKey, isControlledDraft],
  );

  const handleEditLocalQueueItem = React.useCallback(
    (item: LocalQueueItem) => {
      if (item.sending) return;
      const currentDraft = readDraft(draftKey);
      const currentMarkup = isControlledDraft ? latestLocalDraftRef.current : currentDraft.markup;
      if (!localQueue.items.some((entry) => entry.editing)) {
        stashedDraftBeforeEditRef.current = {
          sessionKey,
          markup: currentMarkup,
          files: currentDraft.files,
        };
      }
      localQueue.beginEdit(item.id);
      const restoredFiles = turnAttachmentsToExternalFiles(item.attachments);
      syncDraftToComposer(item.markup || item.plainText, restoredFiles);
      focusComposerEditor();
    },
    [draftKey, focusComposerEditor, isControlledDraft, localQueue, sessionKey, syncDraftToComposer],
  );

  const handleCancelEditLocalQueueItem = React.useCallback(
    (itemId: string) => {
      localQueue.finishEdit(itemId);
      const stashed =
        stashedDraftBeforeEditRef.current?.sessionKey === sessionKey
          ? stashedDraftBeforeEditRef.current
          : null;
      stashedDraftBeforeEditRef.current = null;
      syncDraftToComposer(stashed?.markup ?? '', stashed?.files ?? []);
    },
    [localQueue, sessionKey, syncDraftToComposer],
  );

  const handleWithdrawLocalQueueItem = React.useCallback(
    (itemId: string) => {
      const target = localQueue.items.find((entry) => entry.id === itemId);
      if (!target || target.sending) return;
      localQueue.remove(itemId);
      // 若撤回的正是当前已回填至输入框编辑的条目，输入框已保留其最新内容，仅退出排队即可。
      if (target.editing) {
        stashedDraftBeforeEditRef.current = null;
        focusComposerEditor();
        return;
      }
      const currentDraft = readDraft(draftKey);
      const currentMarkup = (isControlledDraft ? latestLocalDraftRef.current : currentDraft.markup).trim();
      const restoredMarkup = (target.markup || target.plainText).trim();
      const mergedMarkup = currentMarkup && restoredMarkup
        ? `${currentMarkup}\n\n${restoredMarkup}`
        : restoredMarkup || currentMarkup;
      const restoredFiles = turnAttachmentsToExternalFiles(target.attachments);
      const mergedFiles = restoredFiles.length > 0
        ? [...currentDraft.files, ...restoredFiles]
        : currentDraft.files;
      syncDraftToComposer(mergedMarkup, mergedFiles);
      focusComposerEditor();
    },
    [draftKey, focusComposerEditor, isControlledDraft, localQueue, syncDraftToComposer],
  );

  const editingQueueItem = React.useMemo(
    () => localQueue.items.find((item) => item.editing) ?? null,
    [localQueue.items],
  );

  const handleLocalQueueEnqueue = React.useCallback(
    (payload: LocalQueueEnqueuePayload) => {
      const activeEditing = localQueue.items.find((item) => item.editing);
      if (activeEditing) {
        localQueue.finishEdit(activeEditing.id, payload);
        stashedDraftBeforeEditRef.current = null;
        return true;
      }
      if (!localQueue.enqueue(payload)) return false;
      composerProps?.onLocalQueueEnqueue?.(payload);
      return true;
    },
    [localQueue, composerProps],
  );

  const appendRecovered = (text: string) => {
    const existing = isControlledDraft ? latestLocalDraftRef.current : readDraft(draftKey).markup;
    const next = existing ? `${existing}\n\n${text}` : text;
    latestLocalDraftRef.current = next;
    if (!isControlledDraft) {
      setLocalDraftMarkup(next);
      setLocalSyncVersion((v) => v + 1);
    }
    onDraftMarkupChangeRef.current?.(next);
    pushToast('已追加到输入框，未发送');
  };

  const handleQueueAction = async (
    action: 'all' | 'withdraw' | 'acknowledge' | 'resume' | 'pause' | 'promote' | 'dispatch_now',
    id: string,
  ) => {
    const targetSessionId = activeSessionIdRef.current;
    if (!targetSessionId || clearingRemoteQueue) return;
    const myGen = ++remoteQueueClearGenRef.current;
    setClearingRemoteQueue(true);
    try {
      let text = '';
      if (action === 'resume') {
        await resumeRemoteQueue(targetSessionId);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast('已恢复等待队列');
        return;
      }
      if (action === 'pause') {
        await pauseRemoteQueue(targetSessionId);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast('已暂停等待队列');
        return;
      }
      if (action === 'promote') {
        await promoteRemoteDelivery(targetSessionId, id);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast('已置顶至队首');
        return;
      }
      if (action === 'dispatch_now') {
        await dispatchRemoteDeliveryNow(targetSessionId, id);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast('已请求立刻发送');
        return;
      }
      if (action === 'all') {
        const cleared = await clearRemoteQueue(targetSessionId);
        if (!cleared) return;
        text = [...cleared.steering, ...cleared.followUp].filter(Boolean).join('\n\n');
      } else {
        text = await resolveDelivery(targetSessionId, id, action);
      }
      if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
          remoteQueueClearGenRef.current !== myGen) return;
      if (action === 'acknowledge') pushToast('已确认，不会重新发送');
      else if (text) appendRecovered(text);
      else pushToast('没有可取回的消息，请核对发送状态');
    } catch (err) {
      if (
        mountedRef.current &&
        activeSessionIdRef.current === targetSessionId &&
        remoteQueueClearGenRef.current === myGen
      ) {
        pushToast(err instanceof Error ? err.message : '消息操作失败', 'error');
      }
    } finally {
      if (mountedRef.current && remoteQueueClearGenRef.current === myGen) {
        setClearingRemoteQueue(false);
      }
    }
  };
  const remoteItemActions = (id?: string, showPromote = false) =>
    id ? (
      <div className="ml-auto flex shrink-0 items-center gap-2 select-none">
        {remoteQueue?.issuesComplete ? (
          <>
            <button
              type="button"
              data-slot="dispatch-now-delivery"
              className="shrink-0 text-primary tx-fast hover:underline disabled:opacity-55 cursor-pointer"
              disabled={clearingRemoteQueue || hasBlockingGate}
              onClick={() => void handleQueueAction('dispatch_now', id)}
            >
              立刻发送
            </button>
            {showPromote ? (
              <button
                type="button"
                data-slot="promote-delivery"
                className="shrink-0 text-muted-foreground tx-fast hover:text-foreground disabled:opacity-55 cursor-pointer"
                disabled={clearingRemoteQueue}
                onClick={() => void handleQueueAction('promote', id)}
              >
                置顶
              </button>
            ) : null}
            <button
              type="button"
              data-slot="withdraw-delivery"
              className="shrink-0 text-primary tx-fast hover:underline disabled:opacity-55 cursor-pointer"
              disabled={clearingRemoteQueue}
              onClick={() => void handleQueueAction('withdraw', id)}
            >
              撤回并编辑
            </button>
          </>
        ) : null}
      </div>
    ) : null;

  const handleAuthRequired = React.useCallback(
    (error: unknown) => {
      const targetSessionId = activeSessionIdRef.current || '';
      const providerName = resolveSessionProviderDisplayName(
        sessionSummary?.harnessKind,
        harnesses,
      );
      const reason = error instanceof Error ? error.message : String(error ?? '');
      // H12：冻结捕获当前触发失败的完整待发快照，确保授权完成后精确重发该份快照
      const snapshot = buildPendingAuthSnapshot(targetSessionId, latestLocalDraftRef.current);
      setLocalAuthPrompt({
        providerName,
        reason: reason || undefined,
        authUrl: extractUrlFromError(error),
        pendingSubmission: snapshot,
      });
      composerProps?.onAuthRequired?.(error);
    },
    [sessionSummary?.harnessKind, harnesses, composerProps],
  );

  // 授权卡本身也是阻塞项；等它关闭后再重试，且不误发已被取消或移位的消息。
  const retryQueuedId = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (hasBlockingGate || !retryQueuedId.current) return;
    const id = retryQueuedId.current;
    retryQueuedId.current = null;
    if (localQueue.items[0]?.id === id) localQueue.resume();
  }, [hasBlockingGate, localQueue]);

  const handleResumeAfterAuth = React.useCallback(async () => {
    const targetSessionId = activeSessionIdRef.current;
    if (activeAuthPrompt?.queuedItemId) {
      retryQueuedId.current = activeAuthPrompt.queuedItemId;
      setLocalAuthPrompt(null);
      return;
    }
    const myGen = ++resumeGenRef.current;
    setResumingAuth(true);

    // H12：优先重发冻结保存的失败快照，避免盲读可能已变动的编辑区
    const frozenSnapshot = activeAuthPrompt?.pendingSubmission;
    const fallbackSnapshot = targetSessionId
      ? buildPendingAuthSnapshot(targetSessionId, latestLocalDraftRef.current)
      : undefined;
    const snapshot =
      frozenSnapshot && (!targetSessionId || frozenSnapshot.sessionId === targetSessionId)
        ? frozenSnapshot
        : fallbackSnapshot;

    try {
      if (snapshot) {
        await sendCommand({
          sessionId: snapshot.sessionId,
          submitTurn: {
            prompt: snapshot.prompt,
            mentions: [...snapshot.mentions],
          },
        });
        if (
          !mountedRef.current ||
          activeSessionIdRef.current !== targetSessionId ||
          resumeGenRef.current !== myGen
        ) {
          return;
        }
        // 仅当当前编辑区草稿仍与已成功续发的快照一致时才清稿，不误删用户新编写的文本
        if (latestLocalDraftRef.current === snapshot.markup) {
          if (!isControlledDraft) {
            latestLocalDraftRef.current = '';
            setLocalDraftMarkup('');
            setLocalSyncVersion((v) => v + 1);
          }
          onDraftMarkupChangeRef.current?.('');
        }
      }
      if (
        mountedRef.current &&
        activeSessionIdRef.current === targetSessionId &&
        resumeGenRef.current === myGen
      ) {
        setLocalAuthPrompt(null);
        pushToast('已完成授权并续发消息');
      }
    } catch (err) {
      if (
        mountedRef.current &&
        activeSessionIdRef.current === targetSessionId &&
        resumeGenRef.current === myGen
      ) {
        pushToast(err instanceof Error ? err.message : '授权续发失败，草稿已保留', 'error');
      }
    } finally {
      if (mountedRef.current && resumeGenRef.current === myGen) {
        setResumingAuth(false);
      }
    }
  }, [activeAuthPrompt, sendCommand, sessionKey, isControlledDraft, pushToast, setLocalDraftMarkup]);

  const handleDismissAuth = React.useCallback(() => {
    setLocalAuthPrompt(null);
  }, []);

  const derivedElicitationPairs = React.useMemo(() => {
    const pairs: Array<{
      readonly approval: PendingApproval__Output;
      readonly request: ElicitationRequest;
    }> = [];
    for (const item of pendingApprovals) {
      if (isElicitationApproval(item)) {
        pairs.push({
          approval: item,
          request: deriveElicitationRequestFromApproval(item),
        });
      }
    }
    return pairs;
  }, [pendingApprovals]);

  const effectiveElicitationRequests = React.useMemo(
    () => [
      ...elicitationRequests,
      ...derivedElicitationPairs.map((pair) => pair.request),
    ],
    [derivedElicitationPairs, elicitationRequests],
  );

  // 监测主对话时间线中由跨引擎协作任务冒泡上来的 AUTH_REQUIRED 系统提示，自动在主对话原地弹出授权引导卡。
  const seenAuthNoticeIdRef = React.useRef<string>('');
  React.useEffect(() => {
    for (let i = sessionItems.length - 1; i >= 0; i -= 1) {
      const item = sessionItems[i];
      if (
        item.kind === 'system' &&
        typeof item.noticeCode === 'string' &&
        item.noticeCode.startsWith('subsession_auth_required:')
      ) {
        if (seenAuthNoticeIdRef.current === item.id) return;
        seenAuthNoticeIdRef.current = item.id;
        const providerId = item.noticeCode.slice('subsession_auth_required:'.length).trim();
        const matched = harnesses.find(
          (h) => h.id === providerId || h.displayName?.toLowerCase() === providerId.toLowerCase(),
        );
        setLocalAuthPrompt({
          providerName: matched?.displayName || providerId || '协作引擎',
          reason: item.text,
        });
        return;
      }
    }
  }, [harnesses, sessionItems]);

  const handleRespondElicitation = React.useCallback(
    async (payload: ElicitationResponsePayload) => {
      const matchedDerived = derivedElicitationPairs.find(
        (pair) => pair.request.elicitationId === payload.elicitationId,
      );
      if (matchedDerived) {
        const decision =
          payload.decision === 'accept'
            ? 'APPROVAL_DECISION_KIND_ALLOW'
            : 'APPROVAL_DECISION_KIND_DENY';
        await resolveApproval(matchedDerived.approval.approvalId, decision, {
          ...(payload.decision === 'accept' && payload.values
            ? { updatedInputJson: JSON.stringify(payload.values) }
            : {}),
          reason:
            payload.decision === 'decline'
              ? '用户拒绝问询请求'
              : payload.decision === 'cancel'
                ? '用户取消问询'
                : undefined,
        });
        return;
      }
      if (onRespondElicitation) {
        await onRespondElicitation(payload);
        return;
      }
      pushToast(
        payload.decision === 'accept'
          ? '已提交问询响应'
          : payload.decision === 'decline'
            ? '已拒绝问询请求'
            : '已取消问询',
      );
    },
    [derivedElicitationPairs, onRespondElicitation, pushToast, resolveApproval],
  );

  const parentSessionId = (sessionSummary?.parentSessionId || '').trim();
  const spawnedBySessionId = (sessionSummary?.spawnedBySessionId || '').trim();
  const spawnedBySessionTitle = React.useMemo(() => {
    if (!spawnedBySessionId) return '';
    return sessions.find((s) => s.sessionId === spawnedBySessionId)?.title?.trim() || '原对话';
  }, [sessions, spawnedBySessionId]);

  const effectiveControlMode = resolveEffectiveSessionControlMode(sessionSummary);
  const isAiManagedMode =
    !archived && effectiveControlMode === 'SESSION_CONTROL_MODE_AI_MANAGED';
  const isUserTakenOverMode =
    !archived && effectiveControlMode === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER';

  const handleClearSubmittedContinuationDraft = React.useCallback(
    (submittedMarkup: string) => {
      if (latestLocalDraftRef.current !== submittedMarkup) return;
      if (!isControlledDraft) {
        latestLocalDraftRef.current = '';
        setLocalDraftMarkup('');
        setLocalSyncVersion((v) => v + 1);
      }
      onDraftMarkupChangeRef.current?.('');
    },
    [isControlledDraft, setLocalDraftMarkup],
  );

  const handleOpenContinuationSettings = React.useCallback(() => {
    if (composerProps?.onOpenSettings) {
      composerProps.onOpenSettings();
      return;
    }
    useUiStore.getState().openSettingsModal('models');
  }, [composerProps]);

  const continuation = useSessionContinuation({
    sessionId: effectiveSessionId,
    sessionSummary,
    activeContinuation,
    continuationMarkers,
    committedTurnCount: committedTurns.length,
    archived: Boolean(archived),
    daemonCapabilities,
    nodeKey: draftNode,
    workspaceRoot: effectiveWorkspaceRoot,
    isLocalDaemon: connectionMode !== 'remote',
    draftKey,
    draftMarkup,
    isControlledDraft,
    onClearSubmittedDraft: handleClearSubmittedContinuationDraft,
    onRefreshSession: (sid) => selectSession(sid),
    onOpenSettings: handleOpenContinuationSettings,
    onViewReconcileTargetHistory,
    onPushToast: pushToast,
    continuationEnabledOverride: propContinuationEnabled ?? composerProps?.continuationEnabled,
  });

  const resolvedContinuationEnabled = continuation.continuationEnabled;

  const handleSelectContinuationTarget = React.useCallback(
    (target: ContinuationTargetSelection) => {
      onSelectContinuationTarget?.(target);
      composerProps?.onSelectContinuationTarget?.(target);
      if (!composerProps?.continuationDockProps) {
        continuation.selectTarget(target);
      }
    },
    [composerProps, continuation, onSelectContinuationTarget],
  );

  const effectiveContinuationDockProps = React.useMemo<
    ComposerBarProps['continuationDockProps']
  >(() => {
    if (archived) return null;
    if (composerProps?.continuationDockProps) {
      return composerProps.continuationDockProps;
    }
    const dockProps = continuation.continuationDockProps;
    if (!dockProps) return null;
    if (
      dockProps.phase === 'reconcile_required' &&
      onAbandonReconcileContinuation &&
      activeContinuation?.operationId
    ) {
      return {
        ...dockProps,
        onAbandonReconcile: () =>
          onAbandonReconcileContinuation(activeContinuation.operationId),
      };
    }
    return dockProps;
  }, [
    activeContinuation?.operationId,
    archived,
    composerProps?.continuationDockProps,
    continuation.continuationDockProps,
    onAbandonReconcileContinuation,
  ]);

  // 顶层主对话下仍处于临时人工介入态的协作任务（供主对话顶部一键远端收回）。
  const takenOverChildTasks = React.useMemo(() => {
    if (isViewingSubSession || !subSessionsForCurrent?.length) return [];
    return subSessionsForCurrent
      .filter(
        (child) =>
          resolveEffectiveSessionControlMode(child) === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER',
      )
      .map((child) => ({
        sessionId: child.sessionId,
        title: child.title?.trim() || '协作任务',
      }));
  }, [isViewingSubSession, subSessionsForCurrent]);

  const handleTakeoverCurrent = React.useCallback(
    async (interruptActiveTurn: boolean) => {
      if (!effectiveSessionId) return;
      await takeoverSession(effectiveSessionId, { interruptActiveTurn });
      pushToast('已临时介入当前协作任务');
    },
    [effectiveSessionId, pushToast, takeoverSession],
  );

  const handleReleaseCurrent = React.useCallback(
    async (options: { interruptIfRunning: boolean; returnToMain: boolean }) => {
      if (!effectiveSessionId) return;
      await releaseSessionControl(effectiveSessionId, {
        interruptIfRunning: options.interruptIfRunning,
      });
      pushToast('已交还主对话自动推进');
      if (options.returnToMain && parentSessionId) {
        await selectSession(parentSessionId);
      }
    },
    [effectiveSessionId, parentSessionId, pushToast, releaseSessionControl, selectSession],
  );

  const handleRemoteReleaseChild = React.useCallback(
    async (childSessionId: string) => {
      await releaseSessionControl(childSessionId, { interruptIfRunning: false });
      pushToast('已恢复主对话自动推进');
    },
    [pushToast, releaseSessionControl],
  );

  // 单焦点审批原则 + 顶沿融合托盘（DockedRim）：
  // 1. 主对话视角下，全部普通待审批（过滤已由 ElicitationDock 承接的表单/外链项）收口至 ComposerBar 融合式顶沿托盘；
  // 2. 子会话视角下绝不渲染审批按钮，仅在只读托管舱或顶沿轻提示返回主对话统一裁决。
  const nonElicitationPendingApprovals = React.useMemo(
    () => pendingApprovals.filter((item) => !isElicitationApproval(item)),
    [pendingApprovals],
  );
  const rimPendingApprovals = isViewingSubSession ? [] : nonElicitationPendingApprovals;
  const subSessionRedirectApprovalCount = isViewingSubSession ? pendingApprovals.length : 0;

  // BUG 0119：统一识别当前活跃的 Ask 交互提问（阻塞审批通道或 Turn 非阻塞通道），
  // 展开态以磨砂玻璃悬浮层贴合输入舱顶沿向上弹出并锁定底层时间轴滚动；暂收态落回顶沿紧凑条并解锁滚动。
  const hasRimAskApproval =
    !archived &&
    !isAiManagedMode &&
    rimPendingApprovals.some((item) => isAskUserQuestionToolName(item.toolName));
  const hasTurnAskQuestion =
    !archived &&
    !isAiManagedMode &&
    rimPendingApprovals.length === 0 &&
    subSessionRedirectApprovalCount === 0 &&
    Boolean(pendingTurnQuestion);
  const activeAskKey = hasRimAskApproval
    ? `approval:${rimPendingApprovals.map((item) => item.approvalId).join(',')}`
    : hasTurnAskQuestion && pendingTurnQuestion
      ? `turn:${pendingTurnQuestion.tool.toolCallId}`
      : '';
  const isAskCollapsed = Boolean(activeAskKey) && collapsedAskKey === activeAskKey;
  const isAskFloatingVisible = Boolean(activeAskKey) && !isAskCollapsed;

  React.useEffect(() => {
    if (!activeAskKey && collapsedAskKey) {
      setCollapsedAskKey('');
    }
  }, [activeAskKey, collapsedAskKey]);

  const activeAskQuestionCount = React.useMemo(() => {
    if (hasRimAskApproval) {
      let count = 0;
      for (const item of rimPendingApprovals) {
        const parsed = parseAskUserQuestionApproval(item);
        if (parsed) count += parsed.questions.length;
      }
      return count;
    }
    if (hasTurnAskQuestion && pendingTurnQuestion) {
      return pendingTurnQuestion.parsed.questions.length;
    }
    return 0;
  }, [hasRimAskApproval, hasTurnAskQuestion, pendingTurnQuestion, rimPendingApprovals]);

  const effectiveSessionCaps = viewCapabilities ?? sessionSummary?.harnessCapabilities ?? null;
  const questionReplyCmdIdRef = React.useRef<{ key: string; clientCmdId: string } | null>(null);
  const handleSubmitPendingTurnQuestion = React.useCallback(
    async (submission: AskUserQuestionSubmission) => {
      if (!pendingTurnQuestion) return;
      const targetSessionId = activeSessionIdRef.current || effectiveSessionId;
      if (!targetSessionId) {
        throw new Error('当前未选中会话，无法提交回答');
      }
      const toolCallId = pendingTurnQuestion.tool.toolCallId;
      const replyKey = `${targetSessionId}\0${toolCallId}\0${submission.replyPrompt}`;
      let clientCmdId =
        questionReplyCmdIdRef.current?.key === replyKey
          ? questionReplyCmdIdRef.current.clientCmdId
          : '';
      if (!clientCmdId) {
        clientCmdId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `qreply-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        questionReplyCmdIdRef.current = { key: replyKey, clientCmdId };
      }
      let ack;
      try {
        // BUG 0106：决策问答回复统一以 DELIVERY_INTENT_REPLY 交给 Daemon 权威路由，
        // 不再由前端根据本地 turnStatus 和能力位四路猜测。
        ack = await sendCommand({
          sessionId: targetSessionId,
          clientCmdId,
          deliverTurn: {
            content: { prompt: submission.replyPrompt, mentions: [], isDecisionReply: true },
            intent: 'DELIVERY_INTENT_REPLY',
            replyToQuestionId: toolCallId,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (!/\bunimplemented\b|command payload is required|unknown field.*deliver_?turn/i.test(msg)) {
          // 弱网/ACK 丢失时先对账权威结果
          const reconciled = await useSessionStore
            .getState()
            .getCommandResult(targetSessionId, clientCmdId);
          if (
            reconciled?.found &&
            reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
            reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED'
          ) {
            questionReplyCmdIdRef.current = null;
            setSubmittedQuestionIds((prev) => (prev.includes(toolCallId) ? prev : [...prev, toolCallId]));
            return;
          }
          throw err;
        }
        // 兼容旧版 Daemon 回退
        const liveView = useSessionStore.getState().view;
        const isSessionRunning = liveView.turnStatus === 'TURN_STATUS_RUNNING';
        if (!isSessionRunning) {
          ack = await sendCommand({
            sessionId: targetSessionId,
            clientCmdId,
            submitTurn: { prompt: submission.replyPrompt, mentions: [], isDecisionReply: true },
          });
        } else if (effectiveSessionCaps?.supportsFollowUp) {
          ack = await sendCommand({
            sessionId: targetSessionId,
            clientCmdId,
            followUp: {
              text: submission.replyPrompt,
              ...(liveView.activeTurnId ? { expectedTurnId: liveView.activeTurnId } : {}),
              isDecisionReply: true,
            },
          });
        } else if (effectiveSessionCaps?.supportsSteer) {
          ack = await sendCommand({
            sessionId: targetSessionId,
            clientCmdId,
            steer: {
              text: submission.replyPrompt,
              ...(liveView.activeTurnId ? { expectedTurnId: liveView.activeTurnId } : {}),
            },
          });
        } else {
          ack = await sendCommand({
            sessionId: targetSessionId,
            clientCmdId,
            submitTurn: { prompt: submission.replyPrompt, mentions: [], isDecisionReply: true },
          });
        }
      }
      if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
        questionReplyCmdIdRef.current = null;
        throw new Error(ack.message || '提交问答回复被拒绝，请重试');
      }
      questionReplyCmdIdRef.current = null;
      setSubmittedQuestionIds((prev) => (prev.includes(toolCallId) ? prev : [...prev, toolCallId]));
    },
    [effectiveSessionCaps?.supportsFollowUp, effectiveSessionCaps?.supportsSteer, effectiveSessionId, pendingTurnQuestion, sendCommand],
  );

  // 同一时段仅聚焦最前沿 1 张阻塞卡（AuthGuideCard > ElicitationDock > 外部自定义 topDockSlot）；
  // 全部权限审批停靠在 ComposerBar 融合式顶沿托盘（workRimSlot / DockedRim），与 DockedPlanRimBar/WorkRimBar 同源家族语言。
  const topBlockingCard = activeAuthPrompt ? (
    <AuthGuideCard
      providerName={activeAuthPrompt.providerName}
      reason={activeAuthPrompt.reason}
      authUrl={activeAuthPrompt.authUrl}
      busy={resumingAuth}
      onOpenExternalUrl={onOpenExternalUrl}
      onResumeSubmit={handleResumeAfterAuth}
      onDismiss={handleDismissAuth}
    />
  ) : !isViewingSubSession && effectiveElicitationRequests.length > 0 ? (
    <ElicitationDock
      requests={effectiveElicitationRequests}
      onRespond={handleRespondElicitation}
      onOpenExternalUrl={onOpenExternalUrl}
    />
  ) : (
    composerProps?.topDockSlot ?? null
  );

  const hasLocalQueue = localQueue.items.length > 0;
  const remoteSteering = remoteQueue?.steering ?? [];
  const remoteFollowUp = remoteQueue?.followUp ?? [];
  const recoverable = Array.from(deliveryDrafts ?? []).filter(([, draft]) => draft.state);
  const hasPendingRemote = remoteSteering.length > 0 || remoteFollowUp.length > 0;
  const canRetrieve = hasPendingRemote || (!remoteQueue?.issuesComplete && remoteQueue?.paused);
  const deliveryLabel: Record<string, string> = {
    pending: '已受理，等待发送', dispatching: '投递中', accepted: '已投递',
    rejected: '未发送', unknown: '投递结果未知，请核对后再发送', cleared: '已清空',
  };
  const statusLabel = deliveryLabel[remoteQueue?.deliveryState ?? ''];
  const hasRemoteQueue = canRetrieve || recoverable.length > 0 ||
    remoteQueue?.deliveryState === 'pending' || remoteQueue?.deliveryState === 'dispatching' ||
    (!remoteQueue?.issuesComplete && (remoteQueue?.deliveryState === 'unknown' || remoteQueue?.deliveryState === 'rejected'));
  const lastAcceptedRef = React.useRef('');
  React.useEffect(() => {
    if (remoteQueue?.deliveryState !== 'accepted' || !remoteQueue.deliveryId) return;
    if (lastAcceptedRef.current === remoteQueue.deliveryId) return;
    lastAcceptedRef.current = remoteQueue.deliveryId;
    pushToast('消息已投递');
  }, [remoteQueue, pushToast]);
  const sessionRedoCount = Number(sessionSummary?.redoCount ?? 0) || 0;
  const supportsAnyRollback = Boolean(
    sessionSummary?.harnessCapabilities?.supportsConversationRollback ||
      sessionSummary?.harnessCapabilities?.supportsCheckpointUndo,
  );
  const showRedoBanner =
    Boolean(effectiveSessionId) &&
    sessionRedoCount > 0 &&
    !isTurnRunning &&
    pendingApprovals.length === 0 &&
    !hasTurnAskQuestion &&
    supportsAnyRollback;

  const handleRedoRollback = React.useCallback(async () => {
    if (!effectiveSessionId || redoingRollback) return;
    setRedoingRollback(true);
    try {
      const res = await redoSessionAction({ sessionId: effectiveSessionId, steps: 1 });
      const count = Math.max(1, res.redoneTurns || 1);
      const filesCount = res.restoredFilesCount ?? 0;
      const toastMsg =
        res.redoneMode === 'ROLLBACK_MODE_FILES_ONLY'
          ? `已恢复回退前的 ${filesCount} 个工作区文件`
          : res.redoneMode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
            ? `已恢复 ${count} 轮对话与 ${filesCount} 个工作区文件`
            : `已恢复最近回退的 ${count} 轮对话`;
      useUiStore.getState().pushToast(toastMsg);
    } catch (err) {
      useUiStore
        .getState()
        .pushToast(err instanceof Error ? err.message : '恢复回退内容失败', 'error');
    } finally {
      setRedoingRollback(false);
    }
  }, [effectiveSessionId, redoSessionAction, redoingRollback]);

  const { maxWidthStyle: stageMaxWidthStyle } = useChatStageWidth({
    chatStageStyleOverride: chatStageStyle,
    columnBoardReservePxOverride: floatingBoardColumnReservePx,
  });

  const combinedTopDockSlot =
    topBlockingCard || showRedoBanner || isUserTakenOverMode || takenOverChildTasks.length > 0 ? (
      <div data-slot="session-top-dock-stack" className="space-y-2">
        {isUserTakenOverMode ? (
          <SubSessionTakeoverDock
            parentSessionId={parentSessionId}
            isTurnRunning={isTurnRunning}
            maxWidthStyle={stageMaxWidthStyle}
            onRelease={handleReleaseCurrent}
          />
        ) : null}
        {takenOverChildTasks.length > 0 ? (
          <ParentRemoteReleaseBar
            takenOverTasks={takenOverChildTasks}
            maxWidthStyle={stageMaxWidthStyle}
            onRemoteRelease={handleRemoteReleaseChild}
          />
        ) : null}
        {topBlockingCard}
        {showRedoBanner ? (
          <div
            role="status"
            data-slot="rollback-redo-bar"
            style={stageMaxWidthStyle}
            className="mx-auto flex w-full items-center justify-between gap-2 rounded-lg border border-border/80 bg-card/95 px-3 py-2 text-[12px] text-foreground shadow-xs select-none"
          >
            <div className="flex min-w-0 items-center gap-2">
              <RotateCw className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
              <span className="truncate font-medium">存在可恢复的回退</span>
              <span className="font-mono text-[11px] text-muted-foreground tabular">
                可恢复 {sessionRedoCount} 步
              </span>
            </div>
            <button
              type="button"
              data-slot="rollback-redo-btn"
              disabled={redoingRollback}
              onClick={() => void handleRedoRollback()}
              className="rounded-md bg-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-primary tx-fast select-none hover:bg-primary/18 disabled:opacity-55 cursor-pointer"
            >
              {redoingRollback ? '恢复中…' : '恢复回退'}
            </button>
          </div>
        ) : null}
      </div>
    ) : null;

  // 排队等待（远端待发队列 / 本机待发暂存队列）整合进输入舱融合式顶沿托盘（workRimSlot），
  // 取代原先与 Timeline 末尾重复的「思考中」WorkRimBar。
  const queuedMessagesRimNode =
    hasRemoteQueue || hasLocalQueue ? (
      <div className="space-y-1.5">
        {hasRemoteQueue ? (
          <DockedRim
            role="region"
            aria-label="等待发送队列"
            data-slot="remote-queue-bar"
            className="space-y-1.5 px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <span role="status">
                  {remoteQueue?.paused ? '已暂停 · ' : ''}{recoverable.length ? `${recoverable.length} 条待核对` : statusLabel || '等待发送'}
                  {remoteQueue?.reason ? `：${remoteQueue.reason}` : ''}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground tabular">
                  {remoteSteering.length + remoteFollowUp.length} 条
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {remoteQueue?.paused && hasPendingRemote ? (
                  <button
                    type="button"
                    data-slot="remote-queue-resume-btn"
                    disabled={clearingRemoteQueue || hasBlockingGate}
                    onClick={() => void handleQueueAction('resume', '')}
                    className="rounded-sm bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary tx-fast select-none hover:bg-primary/20 disabled:opacity-55 cursor-pointer"
                  >
                    恢复发送
                  </button>
                ) : !remoteQueue?.paused && hasPendingRemote && remoteQueue?.issuesComplete ? (
                  <button
                    type="button"
                    data-slot="remote-queue-pause-btn"
                    disabled={clearingRemoteQueue}
                    onClick={() => void handleQueueAction('pause', '')}
                    className="rounded-sm px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast select-none hover:bg-muted/60 hover:text-foreground disabled:opacity-55 cursor-pointer"
                  >
                    暂停
                  </button>
                ) : null}
                <button
                  type="button"
                  data-slot="remote-queue-clear-btn"
                  disabled={clearingRemoteQueue || !canRetrieve}
                  hidden={!canRetrieve}
                  onClick={() => void handleQueueAction('all', '')}
                  className="rounded-sm px-2 py-0.5 text-[11px] font-medium text-primary tx-fast select-none hover:bg-primary/10 disabled:opacity-55 cursor-pointer"
                >
                  {clearingRemoteQueue ? '处理中…' : '全部撤回并编辑'}
                </button>
              </div>
            </div>
            <div className="max-h-48 space-y-1 overflow-y-auto text-[11.5px] text-muted-foreground">
              {recoverable.map(([id, draft]) => (
                <div key={id} role="alert" className="whitespace-pre-wrap break-words select-text">
                  {draft.state === 'unknown' ? '结果未知，请勿重复发送' : '未发送'}
                  {draft.reason ? `（${draft.reason}）` : ''}：{draft.text}
                  <div className="flex gap-3 text-primary select-none">
                    <button type="button" disabled={clearingRemoteQueue} onClick={() => appendRecovered(draft.text)}>
                      取回到草稿
                    </button>
                    {remoteQueue?.issuesComplete && (
                      <button type="button" data-slot="acknowledge-delivery" disabled={clearingRemoteQueue}
                        onClick={() => void handleQueueAction('acknowledge', id)}>
                        已核对，不重发
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {remoteSteering.map((text, idx) => (
                <div key={`steer-${idx}`} className="flex items-baseline gap-1.5 truncate">
                  <span className="shrink-0 rounded bg-amber/12 px-1 py-0.5 text-[10px] font-medium text-amber">
                    插入
                  </span>
                  <span className="truncate text-foreground/85 select-text">{text}</span>
                  {remoteItemActions(remoteQueue?.steeringIds?.[idx], idx > 0)}
                </div>
              ))}
              {remoteFollowUp.map((text, idx) => (
                <div key={`follow-${idx}`} className="flex items-baseline gap-1.5 truncate">
                  <span className="shrink-0 rounded bg-primary/12 px-1 py-0.5 text-[10px] font-medium text-primary">
                    排队
                  </span>
                  <span className="truncate text-foreground/85 select-text">{text}</span>
                  {remoteItemActions(remoteQueue?.followUpIds?.[idx], idx > 0 || remoteSteering.length > 0)}
                </div>
              ))}
            </div>
          </DockedRim>
        ) : null}
        <LocalQueueBar
          variant="rim"
          items={localQueue.items}
          isTurnRunning={isTurnRunning}
          onResume={localQueue.resume}
          onSendNowItem={(id) => void localQueue.sendNow(id)}
          sendNowDisabled={hasBlockingGate}
          onEditItem={handleEditLocalQueueItem}
          onCancelEditItem={handleCancelEditLocalQueueItem}
          onMoveUpItem={localQueue.moveUp}
          onRemoveItem={handleWithdrawLocalQueueItem}
          onClearAll={localQueue.clear}
        />
      </div>
    ) : null;

  const composerReserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      floatingBoardColumnReservePx > 0
        ? {
            ...composerProps?.style,
            paddingRight: `${floatingBoardColumnReservePx + 24}px`,
          }
        : composerProps?.style,
    [composerProps?.style, floatingBoardColumnReservePx],
  );
  const telemetryReserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      floatingBoardColumnReservePx > 0
        ? { paddingRight: `${floatingBoardColumnReservePx + 16}px` }
        : undefined,
    [floatingBoardColumnReservePx],
  );

  return (
    <section
      data-slot="session-chat-page"
      data-chat-style={chatStageStyle}
      className={cn(
        'relative flex h-full min-h-0 flex-1 flex-col',
        className,
      )}
    >
      {activeSubagentId ? (
        <SubagentConversationView
          subagentId={activeSubagentId}
          columnBoardReservePx={floatingBoardColumnReservePx}
          onOpenDiff={onOpenDiff}
          onBack={() => focusExternalSubagent(null)}
        />
      ) : (
        <>
          {chatStageStyle === 'precision-workbench' ? (
            <TelemetryCapsule planEntries={resolvedPlanEntries} style={telemetryReserveStyle} />
          ) : null}

          {archived && <ArchiveSnapshotBanner key={`${archived.sessionId}:${archived.archivedUnixMs}:${archived.archiveWorktreeState}`} session={archived} />}
          {!archived && !isViewingSubSession && spawnedBySessionId ? (
            <div
              data-slot="session-spawned-origin-bar"
              style={telemetryReserveStyle}
              className="flex items-center justify-center px-4 pt-2 select-none"
            >
              <button
                type="button"
                onClick={() => void selectSession(spawnedBySessionId)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/85 px-2.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast hover:border-primary/35 hover:text-foreground"
              >
                <span>来自「{spawnedBySessionTitle}」</span>
                <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {!archived && effectiveSessionId && sessionSummary?.harnessKind === 'HARNESS_KIND_BAMBOO' && !isViewingSubSession ? (
            <RepoRenameProposal key={effectiveSessionId} sessionId={effectiveSessionId} />
          ) : null}
          <ChatTimeline
            hasFloatingPlan={chatStageStyle === 'precision-workbench'}
            scrollLocked={isAskFloatingVisible}
            columnBoardReservePx={floatingBoardColumnReservePx}
            onOpenDiff={archived ? undefined : onOpenDiff}
            onOpenCheckpoints={archived ? undefined : onOpenCheckpoints}
          />

          {isAiManagedMode ? (
            <SubSessionManagedBar
              parentSessionId={parentSessionId || spawnedBySessionId}
              isTurnRunning={isTurnRunning}
              pendingApprovalCount={subSessionRedirectApprovalCount}
              maxWidthStyle={stageMaxWidthStyle}
              containerStyle={composerReserveStyle}
              onReturnToMain={
                parentSessionId || spawnedBySessionId
                  ? () => void selectSession(parentSessionId || spawnedBySessionId)
                  : undefined
              }
              onTakeover={handleTakeoverCurrent}
            />
          ) : (
            <ComposerBar
              {...composerProps}
              placeholder={
                editingQueueItem
                  ? '正在修改待发队列中的消息，按 Enter 保存回原排队位…'
                  : isUserTakenOverMode
                    ? '输入补充说明以微调当前子任务…'
                    : composerProps?.placeholder
              }
              draftKey={draftKey}
              style={composerReserveStyle}
              sessionId={effectiveSessionId}
              workspaceRoot={effectiveWorkspaceRoot}
              draftMarkup={draftMarkup}
              syncVersion={syncVersion}
              onDraftMarkupChange={handleDraftMarkupChange}
              hasLocalQueue={hasLocalQueue || (!daemonFollowUp && hasPendingRemote)}
              hasPendingAskQuestion={hasPendingAskQuestion}
              onLocalQueueEnqueue={handleLocalQueueEnqueue}
              onAuthRequired={handleAuthRequired}
              continuationEnabled={resolvedContinuationEnabled}
              onSelectContinuationTarget={handleSelectContinuationTarget}
              pendingContinuationTarget={
                composerProps?.pendingContinuationTarget ??
                continuation.pendingContinuationTarget
              }
              continuationDockProps={effectiveContinuationDockProps}
              topDockSlot={archived ? null : combinedTopDockSlot}
              floatingRimSlot={
                isAskFloatingVisible ? (
                  <m.div
                    key={activeAskKey}
                    data-slot="ask-question-floating-shell"
                    initial={
                      effectiveMotionMode === 'off'
                        ? false
                        : effectiveMotionMode === 'reduced'
                          ? { opacity: 0 }
                          : { opacity: 0, y: 10 }
                    }
                    animate={{ opacity: 1, y: 0 }}
                    transition={
                      effectiveMotionMode === 'off'
                        ? { duration: 0 }
                        : effectiveMotionMode === 'reduced'
                          ? { duration: 0.1, ease: 'easeOut' }
                          : { duration: 0.18, ease: EASE_OUT_EXPO }
                    }
                    className="w-full"
                  >
                    {hasRimAskApproval ? (
                      <ApprovalDock
                        approvals={rimPendingApprovals}
                        variant="rim"
                        onCollapseAsk={() => setCollapsedAskKey(activeAskKey)}
                      />
                    ) : pendingTurnQuestion ? (
                      <DockedRim
                        surface="glass"
                        data-slot="ask-question-rim-dock"
                        data-ask-floating="true"
                        className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden"
                      >
                        <AskUserQuestionCard
                          parsed={pendingTurnQuestion.parsed}
                          rawInputJson={pendingTurnQuestion.tool.inputJson}
                          mode="turn"
                          variant="rim"
                          draftCacheKey={activeAskKey}
                          onSubmit={handleSubmitPendingTurnQuestion}
                          onCollapse={() => setCollapsedAskKey(activeAskKey)}
                          className="min-h-0 flex-1"
                        />
                      </DockedRim>
                    ) : null}
                  </m.div>
                ) : undefined
              }
              workRimSlot={
                archived ? null : isAskCollapsed ? (
                  <DockedRim
                    role="region"
                    aria-label="已收起的待确认问答"
                    data-slot="ask-question-collapsed-bar"
                  >
                    <DockedRimRow className="py-1.5 text-[11.5px]">
                      <div className="flex min-w-0 items-center gap-2">
                        <MessageCircleQuestion
                          className="size-3.5 shrink-0 text-primary"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium text-foreground">
                          {activeAskQuestionCount > 0
                            ? `有待确认的问题（共 ${activeAskQuestionCount} 题）`
                            : '有待确认的问题'}
                        </span>
                      </div>
                      <button
                        type="button"
                        data-slot="ask-question-expand"
                        onClick={() => setCollapsedAskKey('')}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary tx-fast hover:bg-primary/20"
                      >
                        <span>展开回答</span>
                        <ChevronUp className="size-3" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </DockedRimRow>
                  </DockedRim>
                ) : isAskFloatingVisible ? null : rimPendingApprovals.length > 0 && !hasRimAskApproval ? (
                  <ApprovalDock approvals={rimPendingApprovals} variant="rim" />
                ) : subSessionRedirectApprovalCount > 0 ? (
                  <DockedRim
                    tone="amber"
                    role="status"
                    data-slot="subsession-approval-redirect-banner"
                  >
                    <DockedRimRow className="py-1.5 text-[11.5px]">
                      <div className="flex min-w-0 items-center gap-2">
                        <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} />
                        <span className="truncate font-medium">
                          当前协作任务有 {subSessionRedirectApprovalCount} 项待确认事项已汇聚至主对话，请返回主对话统一处理
                        </span>
                      </div>
                      {parentSessionId ? (
                        <button
                          type="button"
                          data-slot="subsession-goto-main-approval-btn"
                          onClick={() => void useSessionStore.getState().selectSession(parentSessionId)}
                          className="shrink-0 cursor-pointer rounded-sm bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber tx-fast hover:bg-amber/25"
                        >
                          前往主对话
                        </button>
                      ) : null}
                    </DockedRimRow>
                  </DockedRim>
                ) : queuedMessagesRimNode ? (
                  queuedMessagesRimNode
                ) : chatStageStyle !== 'precision-workbench' && hasPlanEntries ? (
                  <DockedPlanRimBar entries={resolvedPlanEntries} />
                ) : undefined
              }
            />
          )}

          <ChatStageResizeHandles columnBoardReservePx={floatingBoardColumnReservePx} />
        </>
      )}
    </section>
  );
}

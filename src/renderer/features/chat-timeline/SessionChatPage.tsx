/**
 * `[Renderer]` 单个会话的完整聊天工作台页面容器（时间轴、顶栏、审批/托盘停靠、回收坞与输入舱编排）。
 *
 * @remarks
 * 对应设计与规范见 `design/0007`、`design/0016`、`design/0019`、`design/0020`、`design/0022`、
 * `design/0038`、`design/0044`、`design/0050`、`design/0052`、`design/0054`、`design/0067`、
 * `design/0075`、`design/0084`（顶部悬浮拖拽回收坞）、`design/0086`、`design/0094`（会话消费归属节点级保活态）、
 * `spec/0007`、`spec/0008` 与 `incidents/0015`、`incidents/0016`。
 */

import * as React from 'react';
import {
  queuedTurn,
  turnAttachmentsToExternalFiles,
  type LocalQueueDispatchOutcome,
  type LocalQueueItem,
} from '../approval/sessionQueue';
import { ArrowUpRight, RotateCw } from 'lucide-react';
import {
  isSubSessionSummary,
  resolveEffectiveSessionControlMode,
  type ApprovalDecisionKind,
  type PendingApproval__Output,
  type TurnAttachmentInput,
} from '@shared/types/index';
import { resolveAcpRunningMode } from '@/entities/harness/capabilities';
import {
  tChat,
  type TimelineItem,
  type TimelineTurn,
  type TimelineTurnStatus,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  ApprovalDock,
  AskUserQuestionCard,
  AuthGuideCard,
  ElicitationDock,
  LocalQueueBar,
  clearCachedAskQuestionState,
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
  isElicitationApproval,
  parseAskUserQuestionApproval,
  readCachedAskQuestionState,
  useSessionLocalQueue,
  writeCachedAskQuestionState,
  type AskUserQuestionSubmission,
  type ElicitationRequest,
  type ElicitationResponsePayload,
  type LocalQueueTurnTerminalStatus,
} from '@/features/approval/index';
import type { ExternalAttachmentItem } from '@/features/composer/ComposerAttachments';
import {
  ComposerBar,
  extractMentionsFromMarkup,
  isAuthRequiredError,
  markupToPlainPrompt,
  resolveEffectivePromptSuggestion,
  type ComposerBarProps,
  DOCKED_RIM_PRIORITY,
  resolveDockedRimLayers,
  type ComposerDockedRimConfig,
  type ContinuationTargetSelection,
  type LocalQueueEnqueuePayload,
} from '@/features/composer/index';
import { DockedRimRow } from '@/components/ui/docked-rim';
import {
  consumePendingGenieMessage,
  markPendingGenieMessage,
} from '@/components/ui/magic-send-genie';
import { LabelTrashDropDock } from '@/components/label-drag';
import { AcpAuthDialog } from '@/features/settings/index';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { ChatStageResizeHandles, useChatStageWidth } from '@/app/layout/chatStageWidth';
import {
  registerDeferredRightSideAction,
  useConversationEntranceGateSelector,
} from '@/app/layout/conversationEntranceGate';
import { useWorkbenchCorridor } from '@/app/layout/corridorContext';
import {
  ensureLiveAttachmentPreviewUrls,
  readDraft,
  sessionDraftKey,
  updateDraft,
  useComposerDraft,
} from '@/features/composer/composerDraft';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { PluginActionApprovalBanner } from '@/features/plugins';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  observeRecap,
  peekInitialRecapState,
  recapNodeKey,
  type SessionRecap,
} from '@/stores/session-recap';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ArchiveSnapshotBanner, useArchivedSession } from '@/features/archive/ArchiveSnapshotBanner';
import { sanitizeBootstrapCopyText } from './BootstrapTimeline';
import { ChatTimeline } from './ChatTimeline';
import {
  AskCollapsedRimContent,
  QueueCollapsedRimContent,
  RemoteQueueItemActions,
  RemoteQueueRimContent,
  SubSessionApprovalRedirectRimContent,
} from './ComposerRimContents';
import { LiveActivitySvg } from './LiveActivitySvg';
import { RepoRenameProposal } from './RepoRenameProposal';
import { SessionWorkspaceRootContext } from './sessionWorkspaceRootContext';
import {
  isWithinAskRimEntranceWheelGrace,
  resolveEffectiveRimBottomOffsetPx,
} from './rimScrollPolicy';
import { SubagentConversationView } from './SubagentConversationView';
import { SubSessionManagedBar } from './SubSessionManagedBar';
import { ParentRemoteReleaseBar, SubSessionTakeoverDock } from './SubSessionTakeoverDock';
import {
  ContextStripPlanPill,
  extractSessionPlanEntries,
  mapServerPlanToFloatingEntries,
  selectPrimaryChecklistPlan,
  type FloatingPlanEntry,
} from './FloatingPlanPill';
import { useSessionContinuation } from './useSessionContinuation';
import { useSessionNodeLiveness } from './useSessionNodeLiveness';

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
  /**
   * 是否嵌入在「项目管理」工作区画板右侧直聊区运行（`design/0072`）。
   * 为 `true` 时严禁拉起或预留右侧协作面板，仅执行纯直接对话。
   */
  embeddedInWorkspace?: boolean;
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

const EMPTY_PLAN_ENTRIES: readonly FloatingPlanEntry[] = [];
const EMPTY_RESOLVED_PLAN: {
  readonly entries: readonly FloatingPlanEntry[];
  readonly explanation?: string;
} = { entries: EMPTY_PLAN_ENTRIES };

function extractUrlFromError(err: unknown): string | undefined {
  const text = err instanceof Error ? err.message : String(err ?? '');
  const match = text.match(/https?:\/\/[^\s"'<>]+/i);
  return match?.[0];
}

function deriveElicitationRequestFromApproval(
  approval: PendingApproval__Output,
): ElicitationRequest {
  const kind = (approval.interactionKind || '').trim().toLowerCase();
  const elicitationId = (approval.elicitationId || approval.approvalId).trim();
  const originTitle = (approval.originTitle || '').trim();
  const providerLabel = originTitle
    ? tChat('sessionPage.collabTaskPrefix', { title: originTitle })
    : (approval.subagentTitle || '').trim() || undefined;
  const descriptionParts = [
    (approval.decisionContext || '').trim()
      ? tChat('sessionPage.currentProgressPrefix', {
          context: (approval.decisionContext || '').trim(),
        })
      : '',
    (approval.reason || '').trim(),
  ].filter(Boolean);
  const description = descriptionParts.join(' · ') || undefined;

  if (kind === 'elicitation_url' || Boolean((approval.elicitationUrl || '').trim())) {
    return {
      kind: 'url',
      elicitationId,
      providerName: providerLabel,
      title: originTitle
        ? tChat('sessionPage.needsExternalConfirmWithOrigin', { origin: originTitle })
        : tChat('sessionPage.needsExternalConfirm'),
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
    title: originTitle
      ? tChat('sessionPage.needsInfoWithOrigin', { origin: originTitle })
      : tChat('sessionPage.needsInfo'),
    description,
    fields:
      parsedFields.length > 0
        ? parsedFields
        : [
            {
              name: 'response',
              title: tChat('sessionPage.additionalNotes'),
              type: 'string',
              placeholder: approval.placeholder || tChat('sessionPage.inputPlaceholder'),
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
  return tChat('sessionPage.currentProviderFallback');
}

function hasSameQuestionRelevantItems(
  prevItems: readonly TimelineItem[],
  nextItems: readonly TimelineItem[],
): boolean {
  let i = 0;
  let j = 0;
  const isRelevant = (item: TimelineItem): boolean =>
    item.kind !== 'assistant' && item.kind !== 'thinking';
  while (true) {
    while (i < prevItems.length && !isRelevant(prevItems[i]!)) i += 1;
    while (j < nextItems.length && !isRelevant(nextItems[j]!)) j += 1;
    if (i >= prevItems.length && j >= nextItems.length) return true;
    if (i >= prevItems.length || j >= nextItems.length) return false;
    if (prevItems[i] !== nextItems[j]) return false;
    i += 1;
    j += 1;
  }
}

/**
 * `[Renderer]` 会话主舞台页面容器（对应 `/nodes/$nodeId/sessions/$sessionId`）。
 *
 * @remarks
 * 统一装配：
 * - 主对话时间轴 {@link ChatTimeline}；
 * - 输入舱上方同槽位阻塞停靠区（{@link AuthGuideCard} / {@link ElicitationDock} 聚焦最前沿 1 张）
 *   与一体化顶沿悬浮托盘（Ask 问答 / 权限审批 / 待发队列）；
 * - 底部独立悬浮输入舱 {@link ComposerBar}（左下角底座带收纳轻量执行计划胶囊 {@link ContextStripPlanPill}），
 *   并按 `sessionId` 隔离未发送草稿（H13）、冻结捕获授权待发快照（H12）、严格以 `activeSessionIdRef` 守卫跨会话 UI 更新（H03）。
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
  embeddedInWorkspace = false,
  className,
}: SessionChatPageProps) {
  const { t } = useAppTranslation('chat');
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeSubagentId = useSessionStore((s) => s.activeSubagentId);
  const wasViewingSubagentRef = React.useRef(Boolean(activeSubagentId));
  const returningFromSubagent = !activeSubagentId && wasViewingSubagentRef.current;
  React.useEffect(() => {
    wasViewingSubagentRef.current = Boolean(activeSubagentId);
  }, [activeSubagentId]);
  const focusExternalSubagent = useSessionStore((s) => s.focusExternalSubagent);
  const selectSession = useSessionStore((s) => s.selectSession);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const resolveApproval = useSessionStore((s) => s.resolveApproval);
  const takeoverSession = useSessionStore((s) => s.takeoverSession);
  const releaseSessionControl = useSessionStore((s) => s.releaseSessionControl);
  const sessions = useSessionStore((s) => s.sessions);
  const sessionItems = useSessionStore((s) => s.view.items);
  const sessionPlans = useSessionStore((s) => s.view.plans);
  const hasServerPlans = useSessionStore((s) => s.view.hasServerPlans);
  // 仅订阅稳定的子代理 ID 指纹串，防止子代理流式输出期间 50fps 触发整页重渲染并饿死看板并发更新。
  const externalSubagentIdsKey = useSessionStore((s) =>
    s.view.externalSubagents
      .map((ext) => ext.subagentId)
      .filter(Boolean)
      .join('\u0000'),
  );
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  // BUG 0100 / BUG 0204 (N6): 严禁在页面顶层订阅高频 50fps 变化的完整 s.activeTurn 对象，
  // 也不得在 useMemo 内直读 getState().activeTurn 造成并发撕裂；改用结构稳定窄选择器，
  // 仅当 activeTurn 内非流式文本/思考条目（tool_call / user / steer / follow_up / approval_resolved）结构变化时刷新引用。
  const lastActiveTurnForQuestionsRef = React.useRef<TimelineTurn | null>(null);
  const activeTurnForQuestions = useSessionStore(
    React.useCallback((s) => {
      const cur = s.activeTurn;
      const prev = lastActiveTurnForQuestionsRef.current;
      if (cur === prev) return prev;
      if (!cur || !prev || cur.turnId !== prev.turnId || cur.status !== prev.status) {
        lastActiveTurnForQuestionsRef.current = cur;
        return cur;
      }
      if (hasSameQuestionRelevantItems(prev.items, cur.items)) {
        return prev;
      }
      lastActiveTurnForQuestionsRef.current = cur;
      return cur;
    }, []),
  );
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status ?? null);
  const activeTurnId = useSessionStore((s) => s.activeTurn?.turnId ?? s.view.activeTurnId);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const sessionSummary = useSessionStore((s) => s.view.session);
  const viewCapabilities = useSessionStore((s) => s.view.capabilities);
  const turnStatus = useSessionStore((s) => s.view.turnStatus);
  const lastError = useSessionStore((s) => s.view.lastError);
  // 订阅 Daemon 权威决策等待态标量切片，避免失败未送达轮次误冲掉仍在等待的 AskUserQuestionCard（BUG 0159）。
  const runtimeWaitingForDecision = useSessionStore(
    (s) => s.view.runtimeState?.waitingForDecision === true,
  );
  const runtimeWaitingDecisionTurnId = useSessionStore(
    (s) => s.view.runtimeState?.waitingDecisionTurnId ?? '',
  );
  const runtimePromptSuggestion = useSessionStore(
    (s) => s.view.runtimeState?.promptSuggestion ?? '',
  );
  const runtimePromptSuggestionTurnId = useSessionStore(
    (s) => s.view.runtimeState?.promptSuggestionTurnId ?? '',
  );
  const recapNode = useConnectionStore(recapNodeKey);
  const remoteQueue = useSessionStore((s) => s.view.remoteQueue);
  const deliveryDrafts = useSessionStore((s) => s.view.deliveryDrafts);
  const activeContinuation = useSessionStore((s) => s.view.activeContinuation);
  const continuationMarkers = useSessionStore((s) => s.view.continuationMarkers);
  const daemonCapabilities = useConnectionStore((s) => s.connection.handshake?.capabilities);
  const connectionMode = useConnectionStore((s) => s.connection.mode);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const supportsDaemonFollowUp = useSessionStore((s) =>
    (s.view.capabilities ?? s.view.session?.harnessCapabilities)?.daemonFollowUp === true,
  );
  const pendingInitialRevealSessionId = useSessionStore((s) => s.pendingInitialRevealSessionId);
  const effectiveSessionCaps = viewCapabilities ?? sessionSummary?.harnessCapabilities ?? null;
  const acpRunningMode = resolveAcpRunningMode(sessionSummary?.harnessKind, effectiveSessionCaps);
  // 严格采信后端权威下发的 supportsSteer 展示提示，前端不再按引擎类型二次覆写。
  const supportsInTurnSteer = effectiveSessionCaps?.supportsSteer === true;
  // BUG 0138: 服务端权威投递默认常开，不再受实验开关门控。
  const daemonFollowUp = supportsDaemonFollowUp;
  const resolveDelivery = useSessionStore((s) => s.resolveDelivery);
  const withdrawDelivery = useSessionStore((s) => s.withdrawDelivery);
  const resumeRemoteQueue = useSessionStore((s) => s.resumeRemoteQueue);
  const pauseRemoteQueue = useSessionStore((s) => s.pauseRemoteQueue);
  const promoteRemoteDelivery = useSessionStore((s) => s.promoteRemoteDelivery);
  const dispatchRemoteDeliveryNow = useSessionStore((s) => s.dispatchRemoteDeliveryNow);
  const insertRemoteDeliveryNow = useSessionStore((s) => s.insertRemoteDeliveryNow);
  const clearRemoteQueue = useSessionStore((s) => s.clearRemoteQueue);
  const consumeForkDraftPrompt = useSessionStore((s) => s.consumeForkDraftPrompt);
  const redoSessionAction = useSessionStore((s) => s.redoSession);
  const [redoingRollback, setRedoingRollback] = React.useState(false);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);
  const pushToast = useUiStore((s) => s.pushToast);
  const { floatingBoardColumnReservePx } = useWorkbenchCorridor();

  const effectiveSessionId = sessionId ?? activeSessionId;
  const archived = useArchivedSession(effectiveSessionId, sessionSummary);
  const sessionKey = (effectiveSessionId || '').trim();
  const isRightSideDeferred = useConversationEntranceGateSelector((snap) =>
    Boolean(
      sessionKey &&
        snap.active &&
        snap.mode !== 'welcome-handoff' &&
        snap.sessionId === sessionKey,
    ),
  );
  const {
    owningNodeId,
    nodeConnectionStatus,
    nodeReconnecting,
    isNodeAlert,
  } = useSessionNodeLiveness(effectiveSessionId);
  const owningNodeConnected =
    nodeConnectionStatus === undefined
      ? connectionStatus === 'connected'
      : nodeConnectionStatus === 'connected' && !nodeReconnecting;
  const [reconnectingOwningNode, setReconnectingOwningNode] = React.useState(false);
  const subSessionsForCurrent = useSessionStore((s) =>
    sessionKey ? s.subSessionsByParentId[sessionKey] : undefined,
  );
  const pendingDraftPrompt = useSessionStore((s) =>
    sessionKey ? s.pendingForkDraftBySession[sessionKey] : undefined,
  );
  const isTopLevelForSubagentGuard =
    Boolean(sessionKey) &&
    !(sessionSummary?.parentSessionId || '').trim() &&
    (sessionSummary?.subsessionDepth ?? 0) === 0;
  const subSessionsHydratedForCurrent = subSessionsForCurrent !== undefined;

  // 当当前会话在运行期间新创建了 SubAgent（外部子代理 / 子会话 / 委派工具）且看板处于关闭或其他 Tab 时，
  // 被动打开实况看板并唤醒智能体卡片展开，让新 SubAgent 带插入动画落入看板供用户交互。
  // P0-5：门禁延后期及顶层会话首次 subSessions 水合完成前一律静默吸收历史基线，杜绝历史子会话回包强弹看板。
  const subagentBaselineSessionRef = React.useRef<string>('');
  const wasLoadingSnapshotRef = React.useRef<boolean>(loadingSnapshot);
  const wasSubSessionsHydratedRef = React.useRef<boolean>(subSessionsHydratedForCurrent);
  const knownSubagentIdsRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    const currentIds = new Set<string>();
    const activeRevealCandidateIds = new Set<string>();
    if (externalSubagentIdsKey) {
      for (const id of externalSubagentIdsKey.split('\u0000')) {
        if (id) {
          const key = `ext:${id}`;
          currentIds.add(key);
          activeRevealCandidateIds.add(key);
        }
      }
    }
    for (const sub of subSessionsForCurrent ?? []) {
      if (sub.sessionId) {
        const key = `sub:${sub.sessionId}`;
        currentIds.add(key);
        // BUG 0207 (P2-1): 二次切回曾水合过的顶层会话时，后台已完结历史子会话仅纳入基线，
        // 仅对仍在运行/待决中的活跃派生子会话触发自动弹板，避免延迟回包误弹实况看板。
        const rawSubState = (sub.subsessionState || '').trim().toLowerCase();
        const isLiveSubSession =
          sub.turnStatus === 'TURN_STATUS_RUNNING' ||
          rawSubState === 'running' ||
          rawSubState === 'pending' ||
          rawSubState === 'in_progress' ||
          rawSubState === 'starting' ||
          rawSubState === 'waiting_approval';
        if (isLiveSubSession) {
          activeRevealCandidateIds.add(key);
        }
      }
    }
    for (const item of sessionItems) {
      if (
        item.kind === 'tool_call' &&
        (item.activity.verb === 'subagent' || item.activity.verb === 'subsession')
      ) {
        const key = (item.linkedSubagentId || item.activity.subagent?.childId || item.id).trim();
        if (key) {
          const toolKey = `tool:${key}`;
          currentIds.add(toolKey);
          activeRevealCandidateIds.add(toolKey);
        }
      }
    }

    const sessionChanged = subagentBaselineSessionRef.current !== sessionKey;
    const justHydratedSubSessions =
      isTopLevelForSubagentGuard &&
      subSessionsHydratedForCurrent &&
      !wasSubSessionsHydratedRef.current;

    // 切换会话、刚完成历史快照水合、处于对话优先入场门禁期、或顶层会话刚完成首次历史子会话水合时仅刷新基线，
    // 绝不对历史旧记录误弹看板。
    if (
      !sessionKey ||
      sessionChanged ||
      loadingSnapshot ||
      wasLoadingSnapshotRef.current ||
      isRightSideDeferred ||
      (isTopLevelForSubagentGuard && !subSessionsHydratedForCurrent) ||
      justHydratedSubSessions
    ) {
      subagentBaselineSessionRef.current = sessionKey;
      wasLoadingSnapshotRef.current = loadingSnapshot;
      wasSubSessionsHydratedRef.current = !sessionChanged && subSessionsHydratedForCurrent;
      knownSubagentIdsRef.current = currentIds;
      return;
    }

    let hasNewSubagent = false;
    for (const id of currentIds) {
      if (!knownSubagentIdsRef.current.has(id)) {
        knownSubagentIdsRef.current.add(id);
        if (activeRevealCandidateIds.has(id)) {
          hasNewSubagent = true;
        }
      }
    }
    if (hasNewSubagent) {
      useUiStore.getState().revealBoardForSubagent();
    }
  }, [
    externalSubagentIdsKey,
    isRightSideDeferred,
    isTopLevelForSubagentGuard,
    loadingSnapshot,
    sessionItems,
    sessionKey,
    subSessionsForCurrent,
    subSessionsHydratedForCurrent,
  ]);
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
  const [authDialogOpen, setAuthDialogOpen] = React.useState(false);
  const [resumingAuth, setResumingAuth] = React.useState(false);

  const activeSessionIdRef = React.useRef(effectiveSessionId);
  const resumeGenRef = React.useRef(0);
  const remoteQueueClearGenRef = React.useRef(0);
  const sendingSuggestedPromptRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  const onDraftMarkupChangeRef = React.useRef(composerProps?.onDraftMarkupChange);
  onDraftMarkupChangeRef.current = composerProps?.onDraftMarkupChange;
  const [clearingRemoteQueue, setClearingRemoteQueue] = React.useState(false);
  const [collapsedAskKey, setCollapsedAskKey] = React.useState('');
  const [collapsedQueueSessionKey, setCollapsedQueueSessionKey] = React.useState('');
  const [dismissedPromptSuggestionKey, setDismissedPromptSuggestionKey] = React.useState<
    string | null
  >(null);
  const [recapForSuggestion, setRecapForSuggestion] = React.useState<{
    readonly sessionId: string;
    readonly recap: SessionRecap | null;
  }>(() => ({
    sessionId: sessionKey,
    recap: sessionKey ? (peekInitialRecapState(sessionKey)?.recap ?? null) : null,
  }));
  const [measuredFloatingRimOverhangPx, setMeasuredFloatingRimOverhangPx] = React.useState<
    number | null
  >(null);

  React.useLayoutEffect(() => {
    setMeasuredFloatingRimOverhangPx(null);
  }, [sessionKey]);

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
    setDismissedPromptSuggestionKey(null);
    setLocalAuthPrompt(null);
    setAuthDialogOpen(false);
    setResumingAuth(false);
  }, [effectiveSessionId, sessionKey, isControlledDraft, consumeForkDraftPrompt, pendingDraftPrompt, setLocalDraftMarkup]);

  // 直接通过 URL 导航至指定会话时，保持路由参数与 SessionStore 同步。
  React.useEffect(() => {
    if (!sessionId || sessionId === activeSessionId) return;
    void selectSession(
      sessionId,
      undefined,
      embeddedInWorkspace ? { entranceMode: 'none' } : undefined,
    );
  }, [sessionId, activeSessionId, embeddedInWorkspace, selectSession]);

  // 将当前有效工作区路径同步到 WorkspaceStore（0 挂载纯对话同步清空为 ''，杜绝残留旧仓或泄露 p/<hash>）。
  // P0-5：对话优先入场门禁活跃期间延后触发 setWorkspaceRoot（防止第 0ms 抢跑 WatchWorkspace 与 refreshWorkspaceTasks），
  // 待对话入场动画完毕后由门禁原子冲刷，不影响输入舱直接读取的本地 effectiveWorkspaceRoot。
  React.useEffect(() => {
    if (isRightSideDeferred && sessionKey) {
      registerDeferredRightSideAction(sessionKey, 'workspace-root-sync', () => {
        if (useSessionStore.getState().activeSessionId === sessionKey) {
          setWorkspaceRoot(effectiveWorkspaceRoot);
        }
      });
      return;
    }
    setWorkspaceRoot(effectiveWorkspaceRoot);
  }, [effectiveWorkspaceRoot, isRightSideDeferred, sessionKey, setWorkspaceRoot]);

  // 权威计划源切换判据（design/0075）：新版 Daemon 协商 session_plans.v1 或已观测到服务端计划通道时，
  // 严格消费服务端主会话 checklist 计划（空态绝不回退鞭尸旧工具块）；仅旧版节点平滑回退前端只读兜底。
  const supportsServerPlans =
    Boolean(daemonCapabilities?.includes('session_plans.v1')) || hasServerPlans;

  const serverResolvedPlan = React.useMemo(() => {
    if (!supportsServerPlans) return EMPTY_RESOLVED_PLAN;
    const primary = selectPrimaryChecklistPlan(sessionPlans);
    if (!primary) return EMPTY_RESOLVED_PLAN;
    return mapServerPlanToFloatingEntries(primary);
  }, [supportsServerPlans, sessionPlans]);

  const legacyExtractedPlanEntries = React.useMemo(() => {
    if (propPlanEntries || supportsServerPlans) return EMPTY_PLAN_ENTRIES;
    return extractSessionPlanEntries(sessionItems);
  }, [propPlanEntries, supportsServerPlans, sessionItems]);

  const resolvedPlanEntries = propPlanEntries
    ? propPlanEntries
    : supportsServerPlans
      ? serverResolvedPlan.entries
      : legacyExtractedPlanEntries;
  const resolvedPlanExplanation =
    !propPlanEntries && supportsServerPlans ? serverResolvedPlan.explanation : undefined;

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

  React.useEffect(() => {
    if (archived || !sessionKey || isViewingSubSession) {
      setRecapForSuggestion((prev) =>
        prev.sessionId === sessionKey && prev.recap === null
          ? prev
          : { sessionId: sessionKey, recap: null },
      );
      return;
    }
    const peeked = peekInitialRecapState(sessionKey)?.recap ?? null;
    setRecapForSuggestion((prev) =>
      prev.sessionId === sessionKey && prev.recap === peeked
        ? prev
        : { sessionId: sessionKey, recap: peeked },
    );
    return observeRecap(sessionKey, (resource) => {
      const nextRecap = resource.getState().recap;
      setRecapForSuggestion((prev) =>
        prev.sessionId === sessionKey && prev.recap === nextRecap
          ? prev
          : { sessionId: sessionKey, recap: nextRecap },
      );
    });
  }, [archived, isViewingSubSession, recapNode, sessionKey]);

  // 实时态非阻塞交互问答（AskUserQuestion / ask_question）统一收口至输入舱顶沿 DockedRim 托盘（bugs/0092），
  // 并纳入 hasBlockingGate 阻断门控；已提交与排队问答状态提升至 useSessionStore 持久化，跨会话切换绝不复活旧卡片。
  const rawSubmittedQuestionIds = useSessionStore((s) =>
    sessionKey ? s.submittedQuestionToolIdsBySession[sessionKey] : undefined,
  );
  const submittedQuestionIds = React.useMemo<readonly string[]>(
    () => rawSubmittedQuestionIds ?? [],
    [rawSubmittedQuestionIds],
  );
  const releaseQueuedQuestionReply = React.useCallback(
    (targetSessionId: string, deliveryId?: string) => {
      useSessionStore.getState().releaseQueuedQuestionReply(targetSessionId, deliveryId);
    },
    [],
  );
  const rawDismissedQuestionToolIds = useSessionStore((s) =>
    sessionKey ? s.optimisticallyDismissedQuestionToolIdsBySession[sessionKey] : undefined,
  );
  const dismissedQuestionToolIds = React.useMemo(
    () =>
      rawDismissedQuestionToolIds && rawDismissedQuestionToolIds.length > 0
        ? new Set(rawDismissedQuestionToolIds)
        : undefined,
    [rawDismissedQuestionToolIds],
  );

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
    return findPendingTurnAskQuestion(committedTurns, activeTurnForQuestions, {
      blockedQuestionToolIds,
      submittedQuestionIds,
      dismissedQuestionToolIds,
      runtimeWaitingForDecision,
      runtimeWaitingDecisionTurnId,
    });
  }, [
    archived,
    isViewingSubSession,
    committedTurns,
    activeTurnForQuestions,
    blockedQuestionToolIds,
    submittedQuestionIds,
    dismissedQuestionToolIds,
    runtimeWaitingForDecision,
    runtimeWaitingDecisionTurnId,
  ]);

  const hasPendingAskQuestion = React.useMemo(() => {
    if (archived || isViewingSubSession) return false;
    if (pendingTurnQuestion) return true;
    return hasPendingAskQuestionDecision(committedTurns, activeTurnForQuestions, {
      blockedQuestionToolIds,
      submittedQuestionIds,
      dismissedQuestionToolIds,
      runtimeWaitingForDecision,
      runtimeWaitingDecisionTurnId,
    });
  }, [
    archived,
    isViewingSubSession,
    pendingTurnQuestion,
    committedTurns,
    activeTurnForQuestions,
    blockedQuestionToolIds,
    submittedQuestionIds,
    dismissedQuestionToolIds,
    runtimeWaitingForDecision,
    runtimeWaitingDecisionTurnId,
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
            dismissedQuestionToolIds,
            runtimeWaitingForDecision: liveState.view.runtimeState?.waitingForDecision === true,
            runtimeWaitingDecisionTurnId: liveState.view.runtimeState?.waitingDecisionTurnId ?? '',
          }))
      ) {
        return 'deferred';
      }
      try {
        const ack = await sendCommand(queuedTurn(item, extractMentionsFromMarkup));
        if (ack.status === 'COMMAND_ACK_STATUS_REJECTED') {
          throw new Error(ack.message || t('sessionPage.messageNotSent'));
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
          pushToast(msg || t('sessionPage.dispatchQueueFailed'), 'error');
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
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (/\bTURN_CHANGED\b|interrupt target changed/i.test(msg)) {
        const refreshSession = useSessionStore.getState().selectSession;
        if (typeof refreshSession === 'function') {
          void Promise.resolve(refreshSession(targetSessionId)).catch(() => {});
        }
        return false;
      }
      if (activeSessionIdRef.current === targetSessionId) {
        pushToast(presentError(err, t('sessionPage.interruptFailed')).message, 'error');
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
    // 旧节点的本机队列没有原生插入路径，ACP 只等本轮自然结束。
    onInterruptTurn: acpRunningMode === null ? handleInterruptForQueueSendNow : undefined,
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
      syncDraftToComposer(
        stashed?.markup ?? '',
        stashed?.files ? ensureLiveAttachmentPreviewUrls(stashed.files) : [],
      );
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

  const appendRecovered = (
    text: string,
    attachments?: readonly TurnAttachmentInput[],
  ) => {
    const currentDraft = readDraft(draftKey);
    const existing = isControlledDraft ? latestLocalDraftRef.current : currentDraft.markup;
    const trimmedText = text.trim();
    const next = existing && trimmedText
      ? `${existing}\n\n${text}`
      : trimmedText
        ? text
        : existing;
    const restoredFiles = turnAttachmentsToExternalFiles(attachments);
    const mergedFiles =
      restoredFiles.length > 0 ? [...currentDraft.files, ...restoredFiles] : undefined;
    syncDraftToComposer(next, mergedFiles);
    focusComposerEditor();
    pushToast(t('sessionPage.appendedToComposer'));
  };

  const extractRecoverableTurnPrompt = React.useCallback((turn: TimelineTurn): string => {
    const parts: string[] = [];
    for (const item of turn.items) {
      if (item.kind !== 'user') continue;
      const cleaned = item.text
        .replace(/^[ \t]*【本轮上下文变更[：:]\s*[^】]+】(?:[ \t]*\r?\n+)?/, '')
        .trim();
      if (cleaned) parts.push(cleaned);
    }
    return parts.join('\n\n');
  }, []);

  const handleRecoverFailedTurn = React.useCallback(
    (turn: TimelineTurn) => {
      const text = extractRecoverableTurnPrompt(turn);
      if (!text) return;
      appendRecovered(text);
      const currentView = useSessionStore.getState().view;
      if (
        currentView.lastErrorSource === 'turn_settled' &&
        (!currentView.lastErrorTurnId || currentView.lastErrorTurnId === turn.turnId)
      ) {
        useSessionStore.getState().dismissLastError();
      }
    },
    // appendRecovered 仅依赖 ref 与稳定 setter
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draftKey, extractRecoverableTurnPrompt, isControlledDraft],
  );

  const handleQueueAction = async (
    action: 'all' | 'withdraw' | 'delete' | 'acknowledge' | 'resume' | 'pause' | 'promote' | 'dispatch_now' | 'insert_now',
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
        pushToast(t('sessionPage.queueResumed'));
        return;
      }
      if (action === 'pause') {
        await pauseRemoteQueue(targetSessionId);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast(t('sessionPage.queuePaused'));
        return;
      }
      if (action === 'promote') {
        await promoteRemoteDelivery(targetSessionId, id);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast(t('sessionPage.queuePromoted'));
        return;
      }
      if (action === 'insert_now') {
        await insertRemoteDeliveryNow(targetSessionId, id);
        return;
      }
      if (action === 'dispatch_now') {
        await dispatchRemoteDeliveryNow(targetSessionId, id);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        pushToast(t('sessionPage.dispatchRequested'));
        return;
      }
      if (action === 'delete') {
        await withdrawDelivery(targetSessionId, id);
        if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
            remoteQueueClearGenRef.current !== myGen) return;
        releaseQueuedQuestionReply(targetSessionId, id);
        pushToast(t('sessionPage.queuedDeleted'));
        return;
      }
      let recoveredAttachments: readonly TurnAttachmentInput[] | undefined;
      let savedDraftMarkup: string | undefined;
      if (action === 'all') {
        const cleared = await clearRemoteQueue(targetSessionId);
        if (!cleared) return;
        releaseQueuedQuestionReply(targetSessionId);
        text = [...cleared.steering, ...cleared.followUp].filter(Boolean).join('\n\n');
        if (cleared.attachments.length > 0) {
          recoveredAttachments = cleared.attachments;
        }
      } else if (action === 'withdraw') {
        const withdrawn = await withdrawDelivery(targetSessionId, id);
        releaseQueuedQuestionReply(targetSessionId, id);
        savedDraftMarkup = withdrawn.markup;
        recoveredAttachments = withdrawn.attachments;
        text = withdrawn.text;
      } else {
        text = await resolveDelivery(targetSessionId, id, action);
        if (action === 'acknowledge') {
          releaseQueuedQuestionReply(targetSessionId, id);
        }
      }
      if (!mountedRef.current || activeSessionIdRef.current !== targetSessionId ||
          remoteQueueClearGenRef.current !== myGen) return;
      if (action === 'acknowledge') pushToast(t('sessionPage.acknowledgedNoResend'));
      else if (savedDraftMarkup || text || recoveredAttachments?.length) {
        appendRecovered(savedDraftMarkup || text, recoveredAttachments);
      } else pushToast(t('sessionPage.noRecoverableMessage'));
    } catch (err) {
      if (
        mountedRef.current &&
        activeSessionIdRef.current === targetSessionId &&
        remoteQueueClearGenRef.current === myGen
      ) {
        pushToast(err instanceof Error ? err.message : t('sessionPage.messageActionFailed'), 'error');
      }
    } finally {
      if (mountedRef.current && remoteQueueClearGenRef.current === myGen) {
        setClearingRemoteQueue(false);
      }
    }
  };
  const remoteItemActions = (id?: string, _showPromote = false, canInsertInTurn = false) =>
    id ? (
      <RemoteQueueItemActions
        deliveryId={id}
        issuesComplete={Boolean(remoteQueue?.issuesComplete)}
        isTurnRunning={isTurnRunning}
        canInsertInTurn={canInsertInTurn}
        supportsInTurnSteer={supportsInTurnSteer}
        paused={Boolean(remoteQueue?.paused)}
        busy={clearingRemoteQueue}
        hasBlockingGate={hasBlockingGate}
        hasPendingAskQuestion={hasPendingAskQuestion}
        onAction={(action, itemId) => void handleQueueAction(action, itemId)}
      />
    ) : null;

  const handleAuthRequired = React.useCallback(
    (error: unknown, overridePrompt?: string) => {
      const targetSessionId = activeSessionIdRef.current || '';
      const providerName = resolveSessionProviderDisplayName(
        sessionSummary?.harnessKind,
        harnesses,
      );
      const rawReason = error instanceof Error ? error.message : String(error ?? '');
      const reason = sanitizeBootstrapCopyText(rawReason)
        .replace(/https?:\/\/[^\s"'<>)]+/gi, '')
        .replace(/\s+/g, ' ')
        .replace(/^[：:，,。\s]+|[：:，,。\s]+$/g, '')
        .trim();
      // H12：冻结捕获当前触发失败的完整待发快照，确保授权完成后精确重发该份快照
      const snapshot = overridePrompt
        ? {
            sessionId: targetSessionId,
            prompt: overridePrompt,
            markup: '',
            mentions: [],
          }
        : buildPendingAuthSnapshot(targetSessionId, latestLocalDraftRef.current);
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
        // 仅当当前编辑区草稿仍与已成功续发的快照一致（且快照非空草稿直发）时才清稿，不误删用户新编写的文本
        if (snapshot.markup && latestLocalDraftRef.current === snapshot.markup) {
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
        pushToast(t('sessionPage.authResumed'));
      }
    } catch (err) {
      if (
        mountedRef.current &&
        activeSessionIdRef.current === targetSessionId &&
        resumeGenRef.current === myGen
      ) {
        pushToast(err instanceof Error ? err.message : t('sessionPage.authResumeFailed'), 'error');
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

  // 监测延迟激活或休眠唤醒在后台失败触发的 AUTH_REQUIRED 轮次结算，自动在主对话原地弹出纯 GUI 授权引导卡。
  const promptedAuthTurnKeysRef = React.useRef<Set<string>>(new Set());
  const prevAuthTurnScanSessionRef = React.useRef<string>('');
  React.useEffect(() => {
    if (!sessionKey || loadingSnapshot) return;
    const isFreshSession = prevAuthTurnScanSessionRef.current !== sessionKey;
    prevAuthTurnScanSessionRef.current = sessionKey;
    const latestTurn =
      committedTurns.length > 0 ? committedTurns[committedTurns.length - 1] : null;
    if (isFreshSession) {
      const now = Date.now();
      for (const turn of committedTurns) {
        if (turn.status !== 'failed') continue;
        const turnTs = turn.settledUnixMs ?? turn.startedUnixMs ?? 0;
        const isJustFailedLatest = turn === latestTurn && turnTs > 0 && now - turnTs < 10_000;
        if (!isJustFailedLatest) {
          promptedAuthTurnKeysRef.current.add(`${sessionKey}:${turn.turnId}`);
        }
      }
    }
    if (!latestTurn || latestTurn.status !== 'failed' || !latestTurn.errorMessage) return;
    if (!isAuthRequiredError(latestTurn.errorMessage)) return;
    const dedupeKey = `${sessionKey}:${latestTurn.turnId}`;
    if (promptedAuthTurnKeysRef.current.has(dedupeKey)) return;
    promptedAuthTurnKeysRef.current.add(dedupeKey);
    const userParts: string[] = [];
    for (const item of latestTurn.items) {
      if (item.kind !== 'user') continue;
      const trimmed = item.text.trim();
      if (trimmed) userParts.push(trimmed);
    }
    const userText = userParts.join('\n\n');
    handleAuthRequired(new Error(latestTurn.errorMessage), userText || undefined);
  }, [committedTurns, handleAuthRequired, loadingSnapshot, sessionKey]);

  const interactiveAuthHarness = React.useMemo(() => {
    const pid = (sessionSummary?.providerId || '').trim().toLowerCase();
    const matched =
      (pid
        ? harnesses.find(
            (h) =>
              (h.id || '').trim().toLowerCase() === pid ||
              (h.displayName || '').trim().toLowerCase() === pid,
          )
        : undefined) ?? harnesses.find((h) => h.kind === sessionSummary?.harnessKind);
    if (!matched || !matched.id || !(matched.authMethods && matched.authMethods.length > 0)) {
      return null;
    }
    return matched;
  }, [harnesses, sessionSummary?.harnessKind, sessionSummary?.providerId]);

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
        const sanitizedReason = sanitizeBootstrapCopyText(item.text)
          .replace(/https?:\/\/[^\s"'<>)]+/gi, '')
          .replace(/\s+/g, ' ')
          .replace(/^[：:，,。\s]+|[：:，,。\s]+$/g, '')
          .trim();
        setLocalAuthPrompt({
          providerName: matched?.displayName || providerId || t('sessionPage.collabEngineFallback'),
          reason: sanitizedReason || undefined,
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
              ? t('sessionPage.elicitationDeclined')
              : payload.decision === 'cancel'
                ? t('sessionPage.elicitationCancelled')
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
          ? t('sessionPage.elicitationSubmitted')
          : payload.decision === 'decline'
            ? t('sessionPage.elicitationDeclinedToast')
            : t('sessionPage.elicitationCancelledToast'),
      );
    },
    [derivedElicitationPairs, onRespondElicitation, pushToast, resolveApproval, t],
  );

  const parentSessionId = (sessionSummary?.parentSessionId || '').trim();
  const spawnedBySessionId = (sessionSummary?.spawnedBySessionId || '').trim();
  const spawnedBySessionTitle = React.useMemo(() => {
    if (!spawnedBySessionId) return '';
    return (
      sessions.find((s) => s.sessionId === spawnedBySessionId)?.title?.trim() ||
      t('sessionPage.originSessionFallback')
    );
  }, [sessions, spawnedBySessionId, t]);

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

  const hasUnsettledQueueForContinuation =
    localQueue.items.length > 0 ||
    (remoteQueue?.steering?.length ?? 0) > 0 ||
    (remoteQueue?.followUp?.length ?? 0) > 0 ||
    remoteQueue?.deliveryState === 'pending' ||
    remoteQueue?.deliveryState === 'dispatching' ||
    remoteQueue?.deliveryState === 'unknown';
  const isSessionBusyForContinuation =
    isTurnRunning || hasUnsettledQueueForContinuation || ownPendingApprovals.length > 0;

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
    isSessionBusy: isSessionBusyForContinuation,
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
        title: child.title?.trim() || t('subsession.defaultTaskTitle'),
      }));
  }, [isViewingSubSession, subSessionsForCurrent, t]);

  const handleTakeoverCurrent = React.useCallback(
    async (interruptActiveTurn: boolean) => {
      if (!effectiveSessionId) return;
      await takeoverSession(effectiveSessionId, { interruptActiveTurn });
      pushToast(t('sessionPage.takeoverSuccess'));
    },
    [effectiveSessionId, pushToast, t, takeoverSession],
  );

  const handleReleaseCurrent = React.useCallback(
    async (options: { interruptIfRunning: boolean; returnToMain: boolean }) => {
      if (!effectiveSessionId) return;
      await releaseSessionControl(effectiveSessionId, {
        interruptIfRunning: options.interruptIfRunning,
      });
      pushToast(t('sessionPage.releasedSuccess'));
      if (options.returnToMain && parentSessionId) {
        await selectSession(parentSessionId);
      }
    },
    [effectiveSessionId, parentSessionId, pushToast, releaseSessionControl, selectSession, t],
  );

  const handleRemoteReleaseChild = React.useCallback(
    async (childSessionId: string) => {
      await releaseSessionControl(childSessionId, { interruptIfRunning: false });
      pushToast(t('sessionPage.remoteReleasedSuccess'));
    },
    [pushToast, releaseSessionControl, t],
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
  const pluginPendingApprovals = usePluginStore((s) => s.pendingApprovals);

  // BUG 0119 / BUG 0204 (N3): 统一识别当前活跃的 Ask 交互提问（阻塞审批通道或 Turn 非阻塞通道），
  // 阻塞审批通道须验证 parseAskUserQuestionApproval 载荷有效，避免空占位审批渲染「0 个问题」空壳或退化裸卡。
  const primaryRimApproval = rimPendingApprovals[0];
  const parsedPrimaryRimAsk = React.useMemo(
    () => (primaryRimApproval ? parseAskUserQuestionApproval(primaryRimApproval) : null),
    [primaryRimApproval],
  );
  const hasRimAskApproval =
    !archived &&
    !isAiManagedMode &&
    Boolean(primaryRimApproval && parsedPrimaryRimAsk);
  const hasTurnAskQuestion =
    !archived &&
    !isAiManagedMode &&
    rimPendingApprovals.length === 0 &&
    subSessionRedirectApprovalCount === 0 &&
    Boolean(pendingTurnQuestion);
  const activeAskKey = hasRimAskApproval
    ? `approval:${primaryRimApproval.approvalId}`
    : hasTurnAskQuestion && pendingTurnQuestion
      ? `turn:${pendingTurnQuestion.tool.toolCallId}`
      : '';
  const askActivatedAtRef = React.useRef<{ key: string; at: number }>({ key: '', at: 0 });
  if (askActivatedAtRef.current.key !== activeAskKey) {
    askActivatedAtRef.current = {
      key: activeAskKey,
      at: activeAskKey ? performance.now() : 0,
    };
  }
  const isAskCollapsed = Boolean(activeAskKey) && collapsedAskKey === activeAskKey;
  const isAskFloatingVisible = Boolean(activeAskKey) && !isAskCollapsed;

  React.useEffect(() => {
    if (!activeAskKey && collapsedAskKey) {
      setCollapsedAskKey('');
    }
  }, [activeAskKey, collapsedAskKey]);

  const activeAskQuestionCount = React.useMemo(() => {
    if (hasRimAskApproval && parsedPrimaryRimAsk) {
      return parsedPrimaryRimAsk.questions.length;
    }
    if (hasTurnAskQuestion && pendingTurnQuestion) {
      return pendingTurnQuestion.parsed.questions.length;
    }
    return 0;
  }, [hasRimAskApproval, hasTurnAskQuestion, parsedPrimaryRimAsk, pendingTurnQuestion]);

  const handleOptimisticResolveAskApproval = React.useCallback(
    async (
      approvalId: string,
      decision: ApprovalDecisionKind,
      options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
    ) => {
      const targetSessionId = activeSessionIdRef.current || effectiveSessionId;
      if (!targetSessionId) return null;
      const cacheKey = `approval:${approvalId}`;
      const matchedApproval = useSessionStore
        .getState()
        .view.pendingApprovals.find((item) => item.approvalId === approvalId);
      const parsedAsk = matchedApproval ? parseAskUserQuestionApproval(matchedApproval) : null;
      const draftSignature = parsedAsk
        ? parsedAsk.questions.map((q) => `${q.id}:${q.question}`).join('|')
        : '';
      const savedDraft = draftSignature
        ? readCachedAskQuestionState(cacheKey, draftSignature)
        : null;

      // 0ms 乐观隐藏阻塞式 AskUserQuestion 卡片并清除侧栏「需处理」，后台异步完成审批裁决；失败时先对账再无损恢复卡片与草稿。
      const approvalCmdId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `acard-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const dismissSnapshot = useSessionStore
        .getState()
        .optimisticallyDismissPendingApproval(targetSessionId, approvalId);

      void (async () => {
        try {
          await useSessionStore.getState().resolveApproval(approvalId, decision, {
            ...options,
            sessionId: targetSessionId,
            clientCmdId: approvalCmdId,
            optimisticAsync: true,
          });
          clearCachedAskQuestionState(cacheKey);
        } catch (err) {
          const reconciled = await useSessionStore
            .getState()
            .getCommandResult(targetSessionId, approvalCmdId)
            .catch(() => null);
          if (
            reconciled?.found &&
            reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
            reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED'
          ) {
            clearCachedAskQuestionState(cacheKey);
            return;
          }
          const restored = useSessionStore
            .getState()
            .restoreOptimisticallyDismissedApproval(dismissSnapshot);
          if (restored) {
            if (savedDraft) {
              writeCachedAskQuestionState(cacheKey, savedDraft);
            }
            pushToast(presentError(err, t('sessionPage.questionReplyRejected')).message, 'error');
          }
        }
      })();
      return null;
    },
    [effectiveSessionId, pushToast, t],
  );

  const questionReplyCmdIdRef = React.useRef<{ key: string; clientCmdId: string } | null>(null);
  const handleSubmitPendingTurnQuestion = React.useCallback(
    (submission: AskUserQuestionSubmission) => {
      if (!pendingTurnQuestion) return;
      const targetSessionId = activeSessionIdRef.current || effectiveSessionId;
      if (!targetSessionId) {
        throw new Error(t('sessionPage.noSessionSelected'));
      }
      const toolCallId = pendingTurnQuestion.tool.toolCallId;
      // 同步防重入守卫（读取 Store 权威表，跨会话切换同样生效）：防止 FloatingRimLayer 退场动画期内双击或连按 Enter 重复派发第二条问答回执。
      if (
        useSessionStore.getState().submittedQuestionToolIdsBySession[targetSessionId]?.includes(
          toolCallId,
        )
      ) {
        return;
      }
      useSessionStore.getState().markQuestionReplySubmitted(targetSessionId, toolCallId);

      const draftCacheKey = `turn:${toolCallId}`;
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

      // 0ms 乐观异步前端直接处理：立即关闭问答浮层；仅在空闲态同步写入乐观用户轮次，
      // 运行中收尾态绝不截断仍在流式的 activeTurn，由后端 DELIVERY_INTENT_REPLY 置顶队首并在结算边界自动续发。
      // 问答回执在时间线中渲染为语义左轨节点（ask_reply）而非普通气泡，不登记 Genie 飞行队列避免残留孤儿记录。
      const liveRunning =
        useSessionStore.getState().activeTurn?.status === 'running' ||
        useSessionStore.getState().view.turnStatus === 'TURN_STATUS_RUNNING';
      const recordedOptimisticTurn = !liveRunning;
      if (recordedOptimisticTurn) {
        useSessionStore.getState().recordOptimisticUserTurn({
          sessionId: targetSessionId,
          clientCmdId,
          prompt: submission.replyPrompt,
          mentions: [],
        });
      }

      const isQueuedDisposition = (disposition?: string | null): boolean =>
        disposition === 'DELIVERY_DISPOSITION_QUEUED' ||
        disposition === 'DELIVERY_DISPOSITION_STEERING' ||
        disposition === 'DELIVERY_DISPOSITION_WAITING_BOUNDARY' ||
        disposition === 'DELIVERY_DISPOSITION_WAITING_APPROVAL' ||
        disposition === 'DELIVERY_DISPOSITION_INTERRUPTING';

      const sendWithFallback = async () => {
        try {
          // BUG 0106：决策问答回复统一以 DELIVERY_INTENT_REPLY 交给 Daemon 权威路由，
          // 不再由前端根据本地 turnStatus 和能力位四路猜测。
          return await sendCommand({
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
            throw err;
          }
          // 兼容旧版 Daemon 回退
          const liveView = useSessionStore.getState().view;
          const isSessionRunning = liveView.turnStatus === 'TURN_STATUS_RUNNING';
          if (!isSessionRunning) {
            return sendCommand({
              sessionId: targetSessionId,
              clientCmdId,
              submitTurn: { prompt: submission.replyPrompt, mentions: [], isDecisionReply: true },
            });
          }
          if (effectiveSessionCaps?.supportsFollowUp) {
            return sendCommand({
              sessionId: targetSessionId,
              clientCmdId,
              followUp: {
                text: submission.replyPrompt,
                ...(liveView.activeTurnId ? { expectedTurnId: liveView.activeTurnId } : {}),
                isDecisionReply: true,
              },
            });
          }
          if (effectiveSessionCaps?.supportsSteer) {
            return sendCommand({
              sessionId: targetSessionId,
              clientCmdId,
              steer: {
                text: submission.replyPrompt,
                ...(liveView.activeTurnId ? { expectedTurnId: liveView.activeTurnId } : {}),
              },
            });
          }
          return sendCommand({
            sessionId: targetSessionId,
            clientCmdId,
            submitTurn: { prompt: submission.replyPrompt, mentions: [], isDecisionReply: true },
          });
        }
      };

      void (async () => {
        try {
          const ack = await sendWithFallback();
          if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
            questionReplyCmdIdRef.current = null;
            if (recordedOptimisticTurn) {
              useSessionStore.getState().rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
            }
            useSessionStore.getState().unmarkQuestionReplySubmitted(targetSessionId, toolCallId);
            pushToast(ack.message || t('sessionPage.questionReplyRejected'), 'error');
            return;
          }
          questionReplyCmdIdRef.current = null;
          clearCachedAskQuestionState(draftCacheKey);
          if (isQueuedDisposition(ack?.disposition)) {
            const queuedId = (ack?.deliveryId || clientCmdId).trim();
            if (queuedId) {
              useSessionStore.getState().trackQueuedQuestionReply(targetSessionId, queuedId, toolCallId);
            }
            if (recordedOptimisticTurn) {
              // 已入服务端队首待发，仅撤回乐观气泡但保留已清除的决策态，绝不把侧栏弹回「需处理」。
              useSessionStore
                .getState()
                .rollbackOptimisticUserTurn(targetSessionId, clientCmdId, {
                  preserveDecisionCleared: true,
                });
            }
            return;
          }
          if (recordedOptimisticTurn && ack?.turnId) {
            useSessionStore.getState().recordOptimisticUserTurn({
              sessionId: targetSessionId,
              turnId: ack.turnId,
              clientCmdId,
              prompt: submission.replyPrompt,
              mentions: [],
            });
          }
        } catch (err) {
          // 弱网/ACK 丢失时先对账权威结果
          const reconciled = await useSessionStore
            .getState()
            .getCommandResult(targetSessionId, clientCmdId)
            .catch(() => null);
          const reconciledPersistedTurn = Boolean(
            reconciled?.found &&
              (reconciled.turnId?.trim() || (reconciled.seq && reconciled.seq !== '0')),
          );
          if (
            reconciled?.found &&
            reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
            (reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED' ||
              reconciledPersistedTurn)
          ) {
            questionReplyCmdIdRef.current = null;
            clearCachedAskQuestionState(draftCacheKey);
            if (
              reconciled.operationState === 'COMMAND_OPERATION_STATE_FAILED' ||
              isQueuedDisposition(reconciled.disposition)
            ) {
              const isFailed = reconciled.operationState === 'COMMAND_OPERATION_STATE_FAILED';
              if (!isFailed) {
                const queuedId = (reconciled.deliveryId || clientCmdId).trim();
                if (queuedId) {
                  useSessionStore.getState().trackQueuedQuestionReply(targetSessionId, queuedId, toolCallId);
                }
              }
              if (recordedOptimisticTurn) {
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(
                    targetSessionId,
                    clientCmdId,
                    isFailed ? undefined : { preserveDecisionCleared: true },
                  );
              }
              if (isFailed) {
                useSessionStore.getState().unmarkQuestionReplySubmitted(targetSessionId, toolCallId);
                pushToast(
                  reconciled.message || t('sessionPage.questionReplyRejected'),
                  'error',
                );
              }
              return;
            }
            if (recordedOptimisticTurn && reconciled.turnId) {
              useSessionStore.getState().recordOptimisticUserTurn({
                sessionId: targetSessionId,
                turnId: reconciled.turnId,
                clientCmdId,
                prompt: submission.replyPrompt,
                mentions: [],
              });
            }
            return;
          }
          if (
            reconciled?.found &&
            reconciled.operationState === 'COMMAND_OPERATION_STATE_REJECTED'
          ) {
            questionReplyCmdIdRef.current = null;
          }
          if (recordedOptimisticTurn) {
            useSessionStore.getState().rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
          }
          useSessionStore.getState().unmarkQuestionReplySubmitted(targetSessionId, toolCallId);
          pushToast(presentError(err, t('sessionPage.questionReplyRejected')).message, 'error');
        }
      })();
    },
    [
      effectiveSessionCaps?.supportsFollowUp,
      effectiveSessionCaps?.supportsSteer,
      effectiveSessionId,
      pendingTurnQuestion,
      pushToast,
      sendCommand,
      t,
    ],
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
      onStartInteractiveAuth={
        interactiveAuthHarness ? () => setAuthDialogOpen(true) : undefined
      }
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
  const remoteSteering = React.useMemo(
    () => remoteQueue?.steering ?? [],
    [remoteQueue?.steering],
  );
  const remoteFollowUp = React.useMemo(
    () => remoteQueue?.followUp ?? [],
    [remoteQueue?.followUp],
  );
  const remoteAttachmentSummaryById = React.useMemo(() => {
    const map = new Map<string, string>();
    if (!deliveryDrafts) return map;
    for (const [id, draft] of deliveryDrafts) {
      const files = draft.attachments;
      if (!files?.length) continue;
      const allImages = files.every((file) => file.kind === 'ATTACHMENT_KIND_IMAGE');
      map.set(
        id,
        allImages
          ? t('sessionPage.attachmentImages', { count: files.length })
          : t('sessionPage.attachmentFiles', { count: files.length }),
      );
    }
    return map;
  }, [deliveryDrafts, t]);

  const recoverable = React.useMemo(
    () => Array.from(deliveryDrafts ?? []).filter(([, draft]) => draft.state),
    [deliveryDrafts],
  );
  const hasPendingRemote = remoteSteering.length > 0 || remoteFollowUp.length > 0;
  const canRetrieve = hasPendingRemote || (!remoteQueue?.issuesComplete && remoteQueue?.paused);
  const deliveryLabel: Record<string, string> = {
    pending: t('sessionPage.delivery.pending'),
    dispatching: t('sessionPage.delivery.dispatching'),
    accepted: t('sessionPage.delivery.accepted'),
    rejected: t('sessionPage.delivery.rejected'),
    unknown: t('sessionPage.delivery.unknown'),
    cleared: t('sessionPage.delivery.cleared'),
  };
  const statusLabel = deliveryLabel[remoteQueue?.deliveryState ?? ''];
  const hasRemoteQueue = canRetrieve || recoverable.length > 0 ||
    remoteQueue?.deliveryState === 'pending' || remoteQueue?.deliveryState === 'dispatching' ||
    (!remoteQueue?.issuesComplete && (remoteQueue?.deliveryState === 'unknown' || remoteQueue?.deliveryState === 'rejected'));
  const hasAnyQueue = hasRemoteQueue || hasLocalQueue;
  const queueCollapseScopeKey = sessionKey || '__draft__';
  const isQueueCollapsed =
    hasAnyQueue && !editingQueueItem && collapsedQueueSessionKey === queueCollapseScopeKey;

  React.useEffect(() => {
    if ((!hasAnyQueue || Boolean(editingQueueItem)) && collapsedQueueSessionKey) {
      setCollapsedQueueSessionKey('');
    }
  }, [collapsedQueueSessionKey, editingQueueItem, hasAnyQueue]);

  // 用户在时间轴上用滚轮浏览时自动折叠默认展开的顶沿托盘（Ask / 待发队列），避免遮挡正文阅读；
  // BUG 0204 (N4): 刚激活的 Ask 托盘保留 320ms 入场弹簧防误触冷却窗口，避免触控板残余惯性滚轮首帧将其秒缩。
  const handleTimelineWheelScroll = React.useCallback(() => {
    if (
      activeAskKey &&
      !isAskCollapsed &&
      !isWithinAskRimEntranceWheelGrace(askActivatedAtRef.current.at, performance.now())
    ) {
      setCollapsedAskKey(activeAskKey);
    }
    if (hasAnyQueue && !isQueueCollapsed && !editingQueueItem) {
      setCollapsedQueueSessionKey(queueCollapseScopeKey);
    }
  }, [
    activeAskKey,
    editingQueueItem,
    hasAnyQueue,
    isAskCollapsed,
    isQueueCollapsed,
    queueCollapseScopeKey,
  ]);

  // 点击「回到底部」后立即恢复非阻塞托盘（待发队列）。
  const handleScrollToBottomClick = React.useCallback(() => {
    if (isQueueCollapsed) {
      setCollapsedQueueSessionKey('');
    }
  }, [isQueueCollapsed]);

  // 抵达底部后再自动展开曾收起的 Ask 浮层，防止平滑滚底途中被 `scrollLocked`（overflow-y-hidden）中断。
  const handleScrollToBottomSettled = React.useCallback(() => {
    if (isAskCollapsed) {
      setCollapsedAskKey('');
    }
  }, [isAskCollapsed]);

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
          ? t('rollback.redoToastFilesOnly', { files: filesCount })
          : res.redoneMode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
            ? t('rollback.redoToastBoth', { turns: count, files: filesCount })
            : t('rollback.redoToastChatOnly', { turns: count });
      useUiStore.getState().pushToast(toastMsg);
    } catch (err) {
      useUiStore
        .getState()
        .pushToast(err instanceof Error ? err.message : t('rollback.redoToastFailed'), 'error');
    } finally {
      setRedoingRollback(false);
    }
  }, [effectiveSessionId, redoSessionAction, redoingRollback, t]);

  const { maxWidthStyle: stageMaxWidthStyle } = useChatStageWidth({
    columnBoardReservePxOverride: floatingBoardColumnReservePx,
  });

  const combinedTopDockSlot =
    topBlockingCard || isUserTakenOverMode || takenOverChildTasks.length > 0 ? (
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
      </div>
    ) : null;

  // 统一收编进 ComposerBar 一体化「顶沿托盘（DockedRim）」优先级叠栈壳体（BUG 0129）：
  // 业务侧按声明式数组注入各项托盘与 priority，由 ComposerDockedRim 自动按「越靠下优先级越高」
  // 阶梯叠放并从输入舱卡片背面自下而上丝绒弹出/向下收回，彻底告别互斥三元互相吞掉与多处手写外壳。
  // 必须使用 useMemo 保持数组引用稳定，避免输入打字或悬浮高度测量触发 ComposerDockedRim 穿透重渲染。
  const localQueuePaused = localQueue.items.some((item) => Boolean(item.pausedReason));
  const rimCallbacksRef = React.useRef({
    handleQueueAction,
    appendRecovered,
    remoteItemActions,
    resumeLocalQueue: localQueue.resume,
    sendNowLocalQueue: localQueue.sendNow,
    moveUpLocalQueue: localQueue.moveUp,
    clearLocalQueue: localQueue.clear,
    handleEditLocalQueueItem,
    handleCancelEditLocalQueueItem,
    handleWithdrawLocalQueueItem,
  });
  rimCallbacksRef.current = {
    handleQueueAction,
    appendRecovered,
    remoteItemActions,
    resumeLocalQueue: localQueue.resume,
    sendNowLocalQueue: localQueue.sendNow,
    moveUpLocalQueue: localQueue.moveUp,
    clearLocalQueue: localQueue.clear,
    handleEditLocalQueueItem,
    handleCancelEditLocalQueueItem,
    handleWithdrawLocalQueueItem,
  };

  const handleReconnectOwningNode = React.useCallback(async () => {
    if (reconnectingOwningNode) return;
    setReconnectingOwningNode(true);
    try {
      const connStore = useConnectionStore.getState();
      const targetDeviceId =
        owningNodeId ??
        connStore.focusedNodeId ??
        connStore.activeNodeId ??
        connStore.localDeviceId;
      if (
        targetDeviceId &&
        (Boolean(connStore.devicesById[targetDeviceId]) || connStore.connection.mode === 'remote')
      ) {
        await connStore.connectDevice(targetDeviceId);
      } else {
        const launchMode =
          connStore.connection.mode === 'ephemeral' ? 'ephemeral' : 'persistent';
        await connStore.connectLocalByPreference(launchMode);
      }
      if (
        effectiveSessionId &&
        mountedRef.current &&
        activeSessionIdRef.current === effectiveSessionId
      ) {
        void useSessionStore.getState().selectSession(effectiveSessionId);
      }
    } catch (err) {
      pushToast(presentError(err, t('heartbeat.nodeDisconnected')).message, 'error');
    } finally {
      if (mountedRef.current) {
        setReconnectingOwningNode(false);
      }
    }
  }, [effectiveSessionId, owningNodeId, pushToast, reconnectingOwningNode, t]);

  const composerDockedRims = React.useMemo<ComposerDockedRimConfig[]>(() => {
    const rims: ComposerDockedRimConfig[] = [];
    if (archived) return rims;

    // 48 · 归属节点保活异常态托盘（重连中 / 已断开：覆盖运行态与空闲会话，提供原地一键重连，design/0094）
    if (isNodeAlert) {
      const nodeAlertState = nodeReconnecting ? 'reconnecting' : 'disconnected';
      rims.push({
        key: `node-liveness:${owningNodeId ?? 'default'}:${nodeAlertState}`,
        priority: DOCKED_RIM_PRIORITY.NODE_LIVENESS,
        presentation: 'floating-glass',
        floatingAnchor: 'stack-top',
        compact: true,
        tone: nodeReconnecting ? 'amber' : 'destructive',
        role: 'status',
        dataSlot: 'node-liveness-rim-dock',
        dataAttributes: {
          'data-node-liveness': nodeAlertState,
          ...(owningNodeId ? { 'data-node-id': owningNodeId } : {}),
        },
        content: (
          <DockedRimRow className="py-1.5 text-[11.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <LiveActivitySvg phase={nodeAlertState} size={15} className="shrink-0" />
              <div className="flex min-w-0 items-baseline gap-1.5 truncate">
                <span
                  className={cn(
                    'shrink-0 font-medium',
                    nodeReconnecting ? 'text-amber' : 'text-destructive',
                  )}
                >
                  {nodeReconnecting
                    ? t('heartbeat.nodeReconnecting')
                    : t('heartbeat.nodeDisconnected')}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {nodeReconnecting
                    ? t('heartbeat.nodeReconnectingDetail')
                    : t('heartbeat.nodeDisconnectedDetail')}
                </span>
              </div>
            </div>
            <button
              type="button"
              data-slot="node-liveness-reconnect-btn"
              disabled={reconnectingOwningNode}
              onClick={() => void handleReconnectOwningNode()}
              className={cn(
                'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium tx-fast disabled:pointer-events-none disabled:opacity-55',
                nodeReconnecting
                  ? 'bg-amber/12 text-amber hover:bg-amber/20'
                  : 'bg-destructive/12 text-destructive hover:bg-destructive/20',
              )}
            >
              <RotateCw
                className={cn('size-3', reconnectingOwningNode && 'spin-slow')}
                strokeWidth={1.9}
                aria-hidden="true"
              />
              <span>
                {reconnectingOwningNode
                  ? t('heartbeat.reconnectingAction')
                  : t('heartbeat.reconnectNow')}
              </span>
            </button>
          </DockedRimRow>
        ),
      });
    }

    // 18 · 回退后可恢复提示条（收编于唯一 Rim 壳体，彻底消除悬浮于输入舱外层的独立卡片）
    if (showRedoBanner) {
      rims.push({
        key: `rollback-redo:${effectiveSessionId}`,
        priority: DOCKED_RIM_PRIORITY.ROLLBACK_REDO,
        presentation: 'floating-glass',
        floatingAnchor: 'stack-top',
        compact: true,
        role: 'status',
        dataSlot: 'rollback-redo-bar',
        content: (
          <DockedRimRow className="py-1.5 text-[11.5px]">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <RotateCw
                className="size-3.5 shrink-0 text-emphasis"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span className="truncate font-medium text-foreground">
                {t('rollback.redoAvailable')}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                {t('rollback.redoSteps', { count: sessionRedoCount })}
              </span>
            </div>
            <button
              type="button"
              data-slot="rollback-redo-btn"
              disabled={redoingRollback}
              onClick={() => void handleRedoRollback()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast select-none hover:bg-emphasis/18 disabled:pointer-events-none disabled:opacity-55"
            >
              {redoingRollback ? t('rollback.redoRestoring') : t('rollback.redoAction')}
            </button>
          </DockedRimRow>
        ),
      });
    }

    // 20 · 待发暂存队列（远端 / 本机队列，支持一键向下暂收为单行摘要条以免遮挡主对话时间线）
    if (hasAnyQueue) {
      const totalQueueCount =
        remoteSteering.length + remoteFollowUp.length + localQueue.items.length;
      const isQueuePaused = hasRemoteQueue ? Boolean(remoteQueue?.paused) : localQueuePaused;
      rims.push({
        key: `queued-messages:${sessionKey}`,
        priority: DOCKED_RIM_PRIORITY.QUEUE,
        presentation: 'floating-glass',
        floatingAnchor: 'stack-top',
        tone: !hasRemoteQueue && localQueuePaused ? 'amber' : 'default',
        dataSlot: 'queued-messages-rim-dock',
        collapsed: isQueueCollapsed,
        collapsedDataSlot: 'queued-messages-collapsed-bar',
        collapsedAriaLabel: t('sessionPage.collapsedQueueAria'),
        collapsedContent: (
          <QueueCollapsedRimContent
            totalCount={totalQueueCount}
            paused={isQueuePaused}
            recoverableCount={recoverable.length}
            statusLabel={hasRemoteQueue ? statusLabel : t('sessionPage.localQueueLabel')}
            onExpand={() => setCollapsedQueueSessionKey('')}
          />
        ),
        content: (
          <div className="min-h-0 divide-y divide-border/60 overflow-y-auto overscroll-contain">
            {hasRemoteQueue ? (
              <RemoteQueueRimContent
                key={effectiveSessionId}
                paused={Boolean(remoteQueue?.paused)}
                reason={remoteQueue?.reason}
                statusLabel={statusLabel}
                hasPendingRemote={hasPendingRemote}
                issuesComplete={Boolean(remoteQueue?.issuesComplete)}
                canRetrieve={Boolean(canRetrieve)}
                busy={clearingRemoteQueue}
                hasBlockingGate={hasBlockingGate}
                recoverable={recoverable.map(([id, draft]) => ({
                  id,
                  state: draft.state,
                  reason: draft.reason,
                  text: draft.text,
                  attachments: draft.attachments,
                }))}
                steering={remoteSteering}
                steeringIds={remoteQueue?.steeringIds}
                followUp={remoteFollowUp}
                followUpIds={remoteQueue?.followUpIds}
                attachmentSummaryById={remoteAttachmentSummaryById}
                onQueueAction={(action, id) => void rimCallbacksRef.current.handleQueueAction(action, id)}
                onRecoverDraft={(text, attachments) =>
                  rimCallbacksRef.current.appendRecovered(text, attachments)
                }
                renderItemActions={(id, showPromote, canInsertInTurn) =>
                  rimCallbacksRef.current.remoteItemActions(id, showPromote, canInsertInTurn)
                }
                onCollapse={() => setCollapsedQueueSessionKey(queueCollapseScopeKey)}
              />
            ) : null}
            {hasLocalQueue ? (
              <LocalQueueBar
                variant="rim"
                bare
                items={localQueue.items}
                isTurnRunning={isTurnRunning}
                onResume={() => rimCallbacksRef.current.resumeLocalQueue()}
                onSendNowItem={
                  isTurnRunning && acpRunningMode !== null
                    ? undefined
                    : (id) => void rimCallbacksRef.current.sendNowLocalQueue(id)
                }
                sendNowDisabled={hasBlockingGate}
                onEditItem={(id) => rimCallbacksRef.current.handleEditLocalQueueItem(id)}
                onCancelEditItem={(id) => rimCallbacksRef.current.handleCancelEditLocalQueueItem(id)}
                onMoveUpItem={(id) => rimCallbacksRef.current.moveUpLocalQueue(id)}
                onRemoveItem={(id) => rimCallbacksRef.current.handleWithdrawLocalQueueItem(id)}
                onClearAll={() => rimCallbacksRef.current.clearLocalQueue()}
                onCollapse={
                  !hasRemoteQueue
                    ? () => setCollapsedQueueSessionKey(queueCollapseScopeKey)
                    : undefined
                }
              />
            ) : null}
          </div>
        ),
      });
    }

    // 30 · 权限审批（含项目挂载审批、插件写操作审批）与子会话审批汇聚单行提醒，全部归口唯一权威悬浮 Rim 壳体
    if (pluginPendingApprovals.length > 0) {
      rims.push({
        key: `plugin-approval:${pluginPendingApprovals[0]?.approvalId ?? pluginPendingApprovals.length}`,
        priority: DOCKED_RIM_PRIORITY.APPROVAL,
        presentation: 'floating-glass',
        floatingAnchor: 'stack-top',
        tone: 'amber',
        role: 'region',
        dataSlot: 'plugin-action-approval-rim-dock',
        dataAttributes: {
          'data-approval-count': String(pluginPendingApprovals.length),
        },
        content: <PluginActionApprovalBanner approvals={pluginPendingApprovals} />,
      });
    }
    if (rimPendingApprovals.length > 0 && !hasRimAskApproval) {
      rims.push({
        // 队首切换时复用同一悬浮外壳，绝不占常规流挤压对话时间轴。
        key: `approval:${sessionKey}`,
        priority: DOCKED_RIM_PRIORITY.APPROVAL,
        presentation: 'floating-glass',
        floatingAnchor: 'stack-top',
        tone: 'amber',
        dataSlot: 'approval-rim-dock',
        dataAttributes: {
          'data-approval-count': String(rimPendingApprovals.length),
        },
        content: <ApprovalDock approvals={rimPendingApprovals} variant="rim" bare />,
      });
    } else if (subSessionRedirectApprovalCount > 0) {
      rims.push({
        key: 'subsession-approval-redirect',
        priority: DOCKED_RIM_PRIORITY.APPROVAL,
        presentation: 'floating-glass',
        floatingAnchor: 'stack-top',
        compact: true,
        tone: 'amber',
        role: 'status',
        dataSlot: 'subsession-approval-redirect-banner',
        content: (
          <SubSessionApprovalRedirectRimContent
            count={subSessionRedirectApprovalCount}
            onReturnToMain={
              parentSessionId
                ? () => void useSessionStore.getState().selectSession(parentSessionId)
                : undefined
            }
          />
        ),
      });
    }

    // 50 · Ask 交互确认连续 Sheet（从无到有自下而上弹出，展开 ↔ 收起共用同一壳体连贯伸缩，提交后从上到下收回）
    if (isAskFloatingVisible || isAskCollapsed) {
      const askCollapsedContent = (
        <AskCollapsedRimContent
          questionCount={activeAskQuestionCount}
          onExpand={() => setCollapsedAskKey('')}
        />
      );
      if (hasRimAskApproval) {
        rims.push({
          key: `ask-approval:${activeAskKey}`,
          priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
          presentation: 'floating-glass',
          tone: 'default',
          role: 'region',
          dataSlot: 'approval-rim-dock',
          dataAttributes: {
            'data-approval-count': String(rimPendingApprovals.length),
          },
          collapsed: isAskCollapsed,
          collapsedDataSlot: 'ask-question-collapsed-bar',
          collapsedAriaLabel: t('sessionPage.collapsedAskAria'),
          collapsedContent: askCollapsedContent,
          content: (
            <ApprovalDock
              approvals={rimPendingApprovals}
              variant="rim"
              bare
              onResolve={handleOptimisticResolveAskApproval}
              onCollapseAsk={() => setCollapsedAskKey(activeAskKey)}
            />
          ),
        });
      } else if (pendingTurnQuestion) {
        rims.push({
          key: `ask-turn:${activeAskKey}`,
          priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
          presentation: 'floating-glass',
          tone: 'default',
          role: 'region',
          dataSlot: 'ask-question-rim-dock',
          collapsed: isAskCollapsed,
          collapsedDataSlot: 'ask-question-collapsed-bar',
          collapsedAriaLabel: t('sessionPage.collapsedAskAria'),
          collapsedContent: askCollapsedContent,
          content: (
            <AskUserQuestionCard
              parsed={pendingTurnQuestion.parsed}
              rawInputJson={pendingTurnQuestion.tool.inputJson}
              mode="turn"
              variant="rim"
              draftCacheKey={activeAskKey}
              preserveDraftOnSubmit
              onSubmit={handleSubmitPendingTurnQuestion}
              onCollapse={() => setCollapsedAskKey(activeAskKey)}
              className="min-h-0 flex-1"
            />
          ),
        });
      }
    }

    return rims;
  }, [
    acpRunningMode,
    activeAskKey,
    activeAskQuestionCount,
    archived,
    canRetrieve,
    clearingRemoteQueue,
    effectiveSessionId,
    handleOptimisticResolveAskApproval,
    handleReconnectOwningNode,
    handleRedoRollback,
    handleSubmitPendingTurnQuestion,
    hasAnyQueue,
    hasBlockingGate,
    hasLocalQueue,
    hasPendingAskQuestion,
    hasPendingRemote,
    hasRemoteQueue,
    hasRimAskApproval,
    isAskCollapsed,
    isAskFloatingVisible,
    isNodeAlert,
    isQueueCollapsed,
    isTurnRunning,
    localQueue.items,
    localQueuePaused,
    nodeReconnecting,
    owningNodeId,
    parentSessionId,
    pendingTurnQuestion,
    pluginPendingApprovals,
    queueCollapseScopeKey,
    reconnectingOwningNode,
    recoverable,
    redoingRollback,
    remoteAttachmentSummaryById,
    remoteFollowUp,
    remoteQueue,
    remoteSteering,
    rimPendingApprovals,
    sessionKey,
    sessionRedoCount,
    showRedoBanner,
    statusLabel,
    subSessionRedirectApprovalCount,
    supportsInTurnSteer,
    t,
  ]);

  // 依据唯一权威悬浮 Rim 裁决结果计算「回到底部」按钮的回退避让高度，
  // 覆盖单行紧凑/收起条与展开态审批/队列/计划浮层，DOM 实测就绪后自动以实测值为准。
  const floatingRimBottomOffsetPx = React.useMemo(() => {
    if (archived || isAiManagedMode) return 0;
    const { floatingItems } = resolveDockedRimLayers(composerDockedRims);
    if (floatingItems.length === 0) {
      return resolveEffectiveRimBottomOffsetPx(measuredFloatingRimOverhangPx, {
        hasCollapsedAsk: false,
        queueState: 'none',
      });
    }
    const hasFloatingCollapsedAsk = floatingItems.some(
      (item) =>
        (item.key.startsWith('ask-approval:') || item.key.startsWith('ask-turn:')) &&
        Boolean(item.collapsed),
    );
    const floatingQueueItem = floatingItems.find((item) => item.key.startsWith('queued-messages:'));
    const queueState = !floatingQueueItem
      ? 'none'
      : floatingQueueItem.collapsed
        ? 'collapsed'
        : 'expanded';
    const hasCompactRim = floatingItems.some((item) => Boolean(item.compact));
    const hasExpandedFloatingRim =
      floatingItems.length > 1 ||
      floatingItems.some((item) => !item.compact && !(item.collapsed && item.collapsedContent));
    return resolveEffectiveRimBottomOffsetPx(measuredFloatingRimOverhangPx, {
      hasCollapsedAsk: hasFloatingCollapsedAsk,
      queueState,
      hasCompactRim,
      hasExpandedFloatingRim,
    });
  }, [archived, composerDockedRims, isAiManagedMode, measuredFloatingRimOverhangPx]);

  const effectiveColumnBoardReservePx = embeddedInWorkspace ? 0 : floatingBoardColumnReservePx;
  // 仅工作区画板内嵌直聊且未传入外部回调时屏蔽右侧面板拉起；常规对话页必须透传 undefined，
  // 以便 TimelineStep / DiffFlipCounter / MessageTurnParts 走默认 openRightSideForDiff（含 Sheet 弹出）与 openRightSideForCheckpoint。
  const effectiveOnOpenDiff = React.useMemo<((filePath?: string) => void) | undefined>(
    () => onOpenDiff ?? (embeddedInWorkspace ? () => {} : undefined),
    [embeddedInWorkspace, onOpenDiff],
  );
  const effectiveOnOpenCheckpoints = React.useMemo<(() => void) | undefined>(
    () => onOpenCheckpoints ?? (embeddedInWorkspace ? () => {} : undefined),
    [embeddedInWorkspace, onOpenCheckpoints],
  );

  const composerReserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      effectiveColumnBoardReservePx > 0
        ? {
            ...composerProps?.style,
            paddingRight: `${effectiveColumnBoardReservePx + 24}px`,
          }
        : composerProps?.style,
    [composerProps?.style, effectiveColumnBoardReservePx],
  );
  const telemetryReserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      effectiveColumnBoardReservePx > 0
        ? { paddingRight: `${effectiveColumnBoardReservePx + 16}px` }
        : undefined,
    [effectiveColumnBoardReservePx],
  );

  const lastCommittedTurnId =
    committedTurns.length > 0
      ? committedTurns[committedTurns.length - 1]?.turnId ?? ''
      : '';

  const activePromptSuggestion = React.useMemo(
    () =>
      resolveEffectivePromptSuggestion({
        mode: 'chat',
        archived: Boolean(archived),
        isTurnRunning,
        isWaitingForDecision: runtimeWaitingForDecision || hasPendingAskQuestion,
        hasBlockingGate: hasBlockingGate || hasRimAskApproval,
        hasPendingContinuation: Boolean(
          effectiveContinuationDockProps ||
            continuation.pendingContinuationTarget ||
            composerProps?.pendingContinuationTarget,
        ),
        isEditingQueueItem: Boolean(editingQueueItem),
        disabled: Boolean(
          loadingSnapshot ||
            isViewingSubSession ||
            isAiManagedMode ||
            !owningNodeConnected ||
            (effectiveSessionId && pendingInitialRevealSessionId === effectiveSessionId),
        ),
        lastCommittedTurnId,
        nativeSuggestion: runtimePromptSuggestion,
        nativeTurnId: runtimePromptSuggestionTurnId,
        recap:
          recapForSuggestion.sessionId === sessionKey ? recapForSuggestion.recap : null,
        dismissedKey: dismissedPromptSuggestionKey,
      }),
    [
      archived,
      composerProps?.pendingContinuationTarget,
      continuation.pendingContinuationTarget,
      dismissedPromptSuggestionKey,
      editingQueueItem,
      effectiveContinuationDockProps,
      effectiveSessionId,
      hasBlockingGate,
      hasPendingAskQuestion,
      hasRimAskApproval,
      isAiManagedMode,
      isTurnRunning,
      isViewingSubSession,
      lastCommittedTurnId,
      loadingSnapshot,
      owningNodeConnected,
      pendingInitialRevealSessionId,
      recapForSuggestion,
      runtimePromptSuggestion,
      runtimePromptSuggestionTurnId,
      runtimeWaitingForDecision,
      sessionKey,
    ],
  );

  const suggestedPromptDisabled = Boolean(
    archived ||
      isViewingSubSession ||
      isAiManagedMode ||
      isTurnRunning ||
      hasBlockingGate ||
      hasPendingAskQuestion ||
      !owningNodeConnected ||
      continuation.pendingContinuationTarget ||
      composerProps?.pendingContinuationTarget ||
      effectiveContinuationDockProps,
  );

  const handleSendSuggestedPrompt = React.useCallback(
    async (rawPrompt: string): Promise<boolean> => {
      const prompt = rawPrompt.trim();
      const targetSessionId = activeSessionIdRef.current;
      if (!prompt || !targetSessionId || suggestedPromptDisabled || sendingSuggestedPromptRef.current) {
        return false;
      }
      sendingSuggestedPromptRef.current = true;
      const clientCmdId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `next-action-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const contentPayload = { prompt, mentions: [] as string[] };

      try {
        // 0ms 立即乐观上屏推荐问题/重试提示，实际发往 Daemon 与最终收敛全部在后台异步完成。
        markPendingGenieMessage(targetSessionId, prompt, { messageId: clientCmdId });
        useSessionStore.getState().recordOptimisticUserTurn({
          sessionId: targetSessionId,
          clientCmdId,
          prompt,
          mentions: [],
        });

        const isQueuedDisposition = (disposition?: string | null): boolean =>
          disposition === 'DELIVERY_DISPOSITION_QUEUED' ||
          disposition === 'DELIVERY_DISPOSITION_STEERING' ||
          disposition === 'DELIVERY_DISPOSITION_WAITING_BOUNDARY' ||
          disposition === 'DELIVERY_DISPOSITION_WAITING_APPROVAL' ||
          disposition === 'DELIVERY_DISPOSITION_INTERRUPTING';

        void (async () => {
          try {
            let ack;
            try {
              ack = await sendCommand({
                sessionId: targetSessionId,
                clientCmdId,
                deliverTurn: {
                  content: contentPayload,
                  intent: 'DELIVERY_INTENT_AUTO',
                },
              });
            } catch (deliverErr) {
              const msg = deliverErr instanceof Error ? deliverErr.message : String(deliverErr ?? '');
              if (
                !/\bunimplemented\b|command payload is required|unknown field.*deliver_?turn/i.test(
                  msg,
                )
              ) {
                throw deliverErr;
              }
              // 兼容旧版未实现 deliverTurn 的守护进程：复用同一 clientCmdId 回退 submitTurn。
              ack = await sendCommand({
                sessionId: targetSessionId,
                clientCmdId,
                submitTurn: contentPayload,
              });
            }

            if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
              consumePendingGenieMessage(targetSessionId, prompt, clientCmdId);
              useSessionStore
                .getState()
                .rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
              pushToast(ack.message || t('errors.sendRetry'), 'error');
              return;
            }
            if (isQueuedDisposition(ack?.disposition)) {
              consumePendingGenieMessage(targetSessionId, prompt, clientCmdId);
              useSessionStore
                .getState()
                .rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
              return;
            }
            if (ack?.turnId) {
              useSessionStore.getState().recordOptimisticUserTurn({
                sessionId: targetSessionId,
                turnId: ack.turnId,
                clientCmdId,
                prompt,
                mentions: [],
              });
            }
          } catch (err) {
            const reconciled = await useSessionStore
              .getState()
              .getCommandResult(targetSessionId, clientCmdId)
              .catch(() => null);
            const reconciledPersistedTurn = Boolean(
              reconciled?.found &&
                (reconciled.turnId?.trim() || (reconciled.seq && reconciled.seq !== '0')),
            );
            if (
              reconciled?.found &&
              reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
              (reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED' ||
                reconciledPersistedTurn)
            ) {
              if (reconciled.operationState === 'COMMAND_OPERATION_STATE_FAILED') {
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
                pushToast(reconciled.message || t('errors.messageSavedStartFailed'), 'error');
                return;
              }
              if (isQueuedDisposition(reconciled.disposition)) {
                consumePendingGenieMessage(targetSessionId, prompt, clientCmdId);
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
                return;
              }
              if (reconciled.turnId) {
                useSessionStore.getState().recordOptimisticUserTurn({
                  sessionId: targetSessionId,
                  turnId: reconciled.turnId,
                  clientCmdId,
                  prompt,
                  mentions: [],
                });
              }
              return;
            }

            consumePendingGenieMessage(targetSessionId, prompt, clientCmdId);
            useSessionStore
              .getState()
              .rollbackOptimisticUserTurn(targetSessionId, clientCmdId);
            if (isAuthRequiredError(err)) {
              handleAuthRequired(err, prompt);
              return;
            }
            pushToast(err instanceof Error ? err.message : t('errors.sendRetry'), 'error');
          }
        })();
        return true;
      } finally {
        sendingSuggestedPromptRef.current = false;
      }
    },
    [handleAuthRequired, pushToast, sendCommand, suggestedPromptDisabled],
  );

  const handleRetryFailedTurn = React.useCallback(
    async (turn: TimelineTurn): Promise<boolean> => {
      const text = extractRecoverableTurnPrompt(turn);
      if (!text) return false;
      const sent = await handleSendSuggestedPrompt(text);
      if (sent) {
        useSessionStore.getState().dismissLastError();
      }
      return sent;
    },
    [extractRecoverableTurnPrompt, handleSendSuggestedPrompt],
  );

  return (
    <section
      data-slot="session-chat-page"
      data-embedded-workspace={embeddedInWorkspace ? 'true' : undefined}
      className={cn(
        'relative flex h-full min-h-0 flex-1 flex-col',
        className,
      )}
    >
      <LabelTrashDropDock reserveRightPx={effectiveColumnBoardReservePx} />
      <SessionWorkspaceRootContext.Provider value={effectiveWorkspaceRoot}>
        {activeSubagentId ? (
          <SubagentConversationView
            subagentId={activeSubagentId}
            columnBoardReservePx={effectiveColumnBoardReservePx}
            onOpenDiff={archived ? undefined : effectiveOnOpenDiff}
            onBack={() => focusExternalSubagent(null)}
          />
        ) : (
          <>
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
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/85 px-2.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast hover:border-emphasis/35 hover:text-foreground"
                >
                  <span>{t('sessionPage.spawnedFrom', { title: spawnedBySessionTitle })}</span>
                  <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ) : null}
            {!archived && effectiveSessionId && !isViewingSubSession ? (
              <RepoRenameProposal key={effectiveSessionId} sessionId={effectiveSessionId} />
            ) : null}
            <ChatTimeline
              hasFloatingPlan={false}
              scrollLocked={isAskFloatingVisible}
              skipInitialEnter={!returningFromSubagent}
              columnBoardReservePx={effectiveColumnBoardReservePx}
              bottomFloatingRimOffsetPx={floatingRimBottomOffsetPx}
              onUserWheelScroll={handleTimelineWheelScroll}
              onScrollToBottomClick={handleScrollToBottomClick}
              onScrollToBottomSettled={handleScrollToBottomSettled}
              showSessionRecap={
                !archived &&
                Boolean(effectiveSessionId) &&
                !isViewingSubSession &&
                !hasPendingAskQuestion &&
                !hasRimAskApproval
              }
              onSendSuggestedPrompt={archived ? undefined : handleSendSuggestedPrompt}
              sendSuggestedPromptDisabled={suggestedPromptDisabled}
              onOpenDiff={archived ? undefined : effectiveOnOpenDiff}
              onOpenCheckpoints={archived ? undefined : effectiveOnOpenCheckpoints}
              onRecoverFailedTurn={archived ? undefined : handleRecoverFailedTurn}
              onRetryFailedTurn={archived ? undefined : handleRetryFailedTurn}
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
              submitting={
                Boolean(composerProps?.submitting) ||
                Boolean(effectiveSessionId && pendingInitialRevealSessionId === effectiveSessionId)
              }
              placeholder={
                editingQueueItem
                  ? t('sessionPage.editingQueuePlaceholder')
                  : isUserTakenOverMode
                    ? t('sessionPage.takeoverPlaceholder')
                    : composerProps?.placeholder
              }
              promptSuggestion={
                composerProps?.promptSuggestion !== undefined
                  ? composerProps.promptSuggestion
                  : activePromptSuggestion
              }
              onDismissPromptSuggestion={
                composerProps?.onDismissPromptSuggestion ?? setDismissedPromptSuggestionKey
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
              dockedRim={composerDockedRims}
              contextStripLeftSlot={
                composerProps?.contextStripLeftSlot ??
                (!archived && hasPlanEntries ? (
                  <ContextStripPlanPill
                    key={sessionKey}
                    entries={resolvedPlanEntries}
                    explanation={resolvedPlanExplanation}
                  />
                ) : undefined)
              }
              onFloatingRimOverhangChange={setMeasuredFloatingRimOverhangPx}
            />
          )}

          <ChatStageResizeHandles columnBoardReservePx={floatingBoardColumnReservePx} />
        </>
      )}
      </SessionWorkspaceRootContext.Provider>
      {interactiveAuthHarness ? (
        <AcpAuthDialog
          open={authDialogOpen}
          onOpenChange={setAuthDialogOpen}
          providerId={interactiveAuthHarness.id}
          displayName={
            activeAuthPrompt?.providerName ||
            interactiveAuthHarness.displayName ||
            interactiveAuthHarness.id
          }
          authMethods={interactiveAuthHarness.authMethods ?? []}
          onAuthCompleted={() => {
            setAuthDialogOpen(false);
            void handleResumeAfterAuth();
          }}
        />
      ) : null}
    </section>
  );
}

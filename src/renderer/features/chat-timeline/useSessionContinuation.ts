/**
 * `[Renderer]` 跨渠道对话接续状态编排与真实 RPC 闭环自定义 Hook（`design/0050`）。
 *
 * @remarks
 * 统一串联 6 个 `SessionService` 接续 RPC（含 `GenerateContinuationSummary` 服务端流），
 * 严格遵守：
 * - `incidents/0008`：单调请求代次守卫与会话切换隔离，防止慢回包跨目标/跨会话串台；
 * - `incidents/0004`：所有 React Hooks 置于顶层，所有协议数组均做空值兜底；
 * - `design/0050 §2.2 / §2.3 / §4.3`：首次展开零预选、双击幂等 `operationId`、
 *   提交成功精确清空已提交草稿版本、失败 100% 保留草稿、旧 Daemon 平滑降级与 `presentError` 脱敏。
 */

import * as React from 'react';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  isSubSessionSummary,
  resolveEffectiveSessionControlMode,
  type ContinuationErrorCode__Output,
  type ContinuationMode,
  type ContinuationOperation__Output,
  type ContinuationSummaryStreamEnvelope,
  type PrepareContinuationResponse__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import {
  tChat,
  type TimelineContinuationMarker,
  type TimelineContinuationOperation,
} from '@/entities/timeline/index';
import {
  extractMentionsFromMarkup,
  markupToPlainPrompt,
  type ComposerBarProps,
  type ContinuationDockAttachmentCandidate,
  type ContinuationDockBudget,
  type ContinuationDockPhase,
  type ContinuationDockPreviewRecord,
  type ContinuationDockSummaryProgress,
  type ContinuationDockTechnicalDetail,
  type ContinuationTargetSelection,
} from '@/features/composer/index';
import { prepareExternalAttachmentsForSubmit } from '@/features/composer/attachmentTransfer';
import {
  rememberDraftModelPreference,
  rememberProviderSelection,
} from '@/features/composer/providerCatalog';
import {
  consumeDraft,
  readDraft,
  type ComposerDraft,
} from '@/features/composer/composerDraft';
import { presentError } from '@/lib/presentError';
import { getVerdorClient } from '@/platform/runtime';
import { resolveContinuationChannelLabel } from './ContinuationMarkerRow';

// ==============================
// 导出入参与返回契约
// ==============================

/** {@link useSessionContinuation} 自定义 Hook 的配置入参。 */
export interface UseSessionContinuationOptions {
  /** 当前活跃会话 ID。 */
  readonly sessionId: string | null | undefined;
  /** 当前活跃会话摘要。 */
  readonly sessionSummary: SessionSummary__Output | null;
  /** 时间线视图中来自快照或 `WatchSession` 的当前接续操作态。 */
  readonly activeContinuation: TimelineContinuationOperation | null;
  /** 时间线视图中已提交的永久切换标记列表（用于监听 `continuationCommitted` 收口）。 */
  readonly continuationMarkers: readonly TimelineContinuationMarker[];
  /** 当前已提交的历史轮次数（用于核对态缺省展示）。 */
  readonly committedTurnCount: number;
  /** 当前会话是否已归档。 */
  readonly archived: boolean;
  /** 当前连接节点在 `HandshakeResponse.capabilities` 中声明的能力列表。 */
  readonly daemonCapabilities?: readonly string[] | null;
  /** 当前连接节点标识（用于按节点缓存 `UNIMPLEMENTED` 降级态）。 */
  readonly nodeKey: string;
  /** 当前会话聚焦工作区根路径（供本轮新附件工作区零拷贝归一化）。 */
  readonly workspaceRoot: string;
  /** 当前是否连接本机守护进程（决定本轮新附件是否支持本地路径链接）。 */
  readonly isLocalDaemon: boolean;
  /** 当前会话草稿存储键。 */
  readonly draftKey: string;
  /** 当前输入框 `draftMarkup`。 */
  readonly draftMarkup: string;
  /** 外部是否以受控方式管理草稿。 */
  readonly isControlledDraft: boolean;
  /** 提交确认成功后精确清理被提交版本草稿的回调。 */
  readonly onClearSubmittedDraft: (
    submittedMarkup: string,
    submittedSnapshot: ComposerDraft,
  ) => void;
  /** 释放 `reconcile_required` 后触发重新水合当前会话快照（可选）。 */
  readonly onRefreshSession?: (sessionId: string) => Promise<unknown> | void;
  /** 摘要未配置时点击「前往设置」的回调。 */
  readonly onOpenSettings?: () => void;
  /** 核对态点击「查看目标记录」的外部覆写回调（可选）。 */
  readonly onViewReconcileTargetHistory?: (operationId: string) => void;
  /** 全局轻提示推送回调（可选）。 */
  readonly onPushToast?: (message: string, level?: 'info' | 'warning' | 'error') => void;
  /** 当前会话是否处于回复进行中、存在待发队列或待处理审批（忙碌期间温和等待空闲，不弹红框报错）。 */
  readonly isSessionBusy?: boolean;
  /** 外部显式覆写是否启用跨渠道对话接续入口（常用于单测或外层控制）。 */
  readonly continuationEnabledOverride?: boolean;
}

/** {@link useSessionContinuation} 返回的跨渠道接续状态与控制句柄。 */
export interface UseSessionContinuationResult {
  /** 当前会话是否允许在模型选择器中点选其他渠道发起跨渠道对话接续。 */
  readonly continuationEnabled: boolean;
  /** 当前已点选但尚未确认提交的待切换目标（用于模型选择器「当前」/「待切换」标识）。 */
  readonly pendingContinuationTarget: ComposerBarProps['pendingContinuationTarget'];
  /** 透传给 `ComposerBar` / `ContinuationConfirmDock` 的完整贴附确认面板属性；无待切换或核对态时为 `null`。 */
  readonly continuationDockProps: ComposerBarProps['continuationDockProps'];
  /** 在对话态模型选择器中点选其他渠道具体模型时触发。 */
  readonly selectTarget: (target: ContinuationTargetSelection) => void;
  /** 取消未提交接续并清理临时态（始终保留草稿与新附件）。 */
  readonly cancelContinuation: (info?: { readonly hadGeneratedSummary?: boolean }) => void;
  /** 核对态用户显式点击「结束核对，保留原渠道」时触发。 */
  readonly abandonReconcile: (operationId?: string) => Promise<void>;
}

// ==============================
// 内部错误脱敏与字段映射辅助
// ==============================

interface ContinuationErrorPresentation {
  readonly message: string;
  readonly actionLabel?: string;
  readonly actionKind?: 'reprepare' | 'open_settings';
  readonly technicalDetail: ContinuationDockTechnicalDetail | null;
}

const CONTINUATION_COMMIT_STALL_TIMEOUT_MS = 15_000;
const CONTINUATION_FORCE_CANCEL_AFTER_MS = 5_000;

interface InFlightCommitState {
  readonly sessionId: string;
  readonly operationId: string;
  readonly mode: 'full' | 'summary';
  readonly submittedMarkup: string;
  readonly submittedDraftSnapshot: ComposerDraft;
  readonly submittedDraftVersion: number;
  readonly targetProviderId?: string;
  readonly targetModelValue?: string;
  readonly startedAtMs: number;
}

function getScopedContinuationClient(targetNodeId?: string | null): VerdorClient {
  const client = getVerdorClient();
  const clean = (targetNodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean) as VerdorClient;
  }
  return client;
}

function createClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cont-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isUnimplementedError(err: unknown, errorCode?: string): boolean {
  if (errorCode && errorCode.toUpperCase() === 'UNIMPLEMENTED') {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/\bunimplemented\b|HTTP 404|HTTP 501/i.test(msg)) {
    return true;
  }
  const detail = presentError(err).detail ?? '';
  return detail.includes('UNIMPLEMENTED');
}

function parseNumericToken(raw: string | number | undefined): number {
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function toDockBudget(
  budget: PrepareContinuationResponse__Output['targetBudget'],
): ContinuationDockBudget | null {
  if (!budget) return null;
  return {
    known: Boolean(budget.known),
    contextWindowTokens: parseNumericToken(budget.contextWindowTokens),
    availableInputTokens: parseNumericToken(budget.availableInputTokens),
    estimatedFullTokens: parseNumericToken(budget.estimatedFullTokens),
    estimatedDraftTokens: parseNumericToken(budget.estimatedDraftTokens),
    fitsFullTranscript: Boolean(budget.fitsFullTranscript),
    overflowTokens: parseNumericToken(budget.overflowTokens),
  };
}

function toDockAttachments(
  list: PrepareContinuationResponse__Output['historyAttachments'],
): ContinuationDockAttachmentCandidate[] {
  return (list ?? []).map((item) => ({
    attachmentKey: item.attachmentKey,
    messageId: item.messageId,
    turnNumber: item.turnNumber,
    name: item.name,
    mimeType: item.mimeType,
    sizeBytes: parseNumericToken(item.sizeBytes),
    availableLocally: Boolean(item.availableLocally),
    supportedByTarget: Boolean(item.supportedByTarget),
    unavailableReason: item.unavailableReason || undefined,
  }));
}

function toDockPreviewRecord(
  record: {
    readonly turnNumber: number;
    readonly messageId: string;
    readonly role: string;
    readonly authorLabel: string;
    readonly purifiedText: string;
    readonly interrupted: boolean;
    readonly toolSummaries: readonly string[];
    readonly omittedAttachments: readonly string[];
  },
): ContinuationDockPreviewRecord {
  const roleStr = String(record.role || '');
  const role =
    roleStr === 'MESSAGE_ROLE_USER' || roleStr === 'user'
      ? 'user'
      : roleStr === 'MESSAGE_ROLE_ASSISTANT' || roleStr === 'assistant'
        ? 'assistant'
        : 'system';
  return {
    turnNumber: record.turnNumber,
    messageId: record.messageId,
    role,
    authorLabel: record.authorLabel,
    purifiedText: record.purifiedText,
    interrupted: record.interrupted,
    toolSummaries: record.toolSummaries,
    omittedAttachments: record.omittedAttachments,
  };
}

function mapOperationPhaseToDockPhase(phase: string): ContinuationDockPhase | null {
  switch (phase) {
    case 'CONTINUATION_PHASE_PREPARING':
      return 'sending_preparing';
    case 'CONTINUATION_PHASE_OPENING_TARGET':
      return 'sending_opening';
    case 'CONTINUATION_PHASE_DISPATCHING':
      return 'sending_dispatching';
    case 'CONTINUATION_PHASE_RECONCILE_REQUIRED':
      return 'reconcile_required';
    default:
      return null;
  }
}

/**
 * 从错误对象或错误消息文本中提取标准化的 `CONTINUATION_ERROR_CODE_*` 业务错误码。
 *
 * @param rawError - 原始 RPC 错误对象或字符串
 * @returns 识别到的非 `UNSPECIFIED` 接续错误码；未命中时返回 `undefined`
 */
export function extractContinuationErrorCode(
  rawError: unknown,
): ContinuationErrorCode__Output | undefined {
  const fields = rawError as { message?: unknown; errorCode?: unknown; code?: unknown } | null;
  const direct = String(fields?.errorCode ?? '').trim();
  if (
    direct.startsWith('CONTINUATION_ERROR_CODE_') &&
    direct !== 'CONTINUATION_ERROR_CODE_UNSPECIFIED'
  ) {
    return direct as ContinuationErrorCode__Output;
  }
  const text = String(fields?.message ?? rawError ?? '').trim();
  const match = /\b(CONTINUATION_ERROR_CODE_[A-Z0-9_]+)\b/.exec(text);
  if (match?.[1] && match[1] !== 'CONTINUATION_ERROR_CODE_UNSPECIFIED') {
    return match[1] as ContinuationErrorCode__Output;
  }
  return undefined;
}

function isTransientBusyContinuationCode(code?: string): boolean {
  return (
    code === 'CONTINUATION_ERROR_CODE_SESSION_BUSY' ||
    code === 'CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY'
  );
}

function isDriftOrExpiredContinuationCode(code?: string): boolean {
  return (
    code === 'CONTINUATION_ERROR_CODE_PREVIEW_EXPIRED' ||
    code === 'CONTINUATION_ERROR_CODE_HISTORY_DRIFT'
  );
}

function presentContinuationError(
  errorCode: ContinuationErrorCode__Output | string | undefined,
  rawError: unknown,
  stage: string,
  operationId?: string,
  targetChannelLabel = tChat('continuation.targetChannelFallback'),
): ContinuationErrorPresentation {
  const opPrefix = operationId?.trim() ? operationId.trim().slice(0, 8) : undefined;
  const rawCode = String(errorCode ?? 'CONTINUATION_ERROR_CODE_UNSPECIFIED').trim();
  const code =
    rawCode && rawCode !== 'CONTINUATION_ERROR_CODE_UNSPECIFIED'
      ? rawCode
      : (extractContinuationErrorCode(rawError) ?? 'CONTINUATION_ERROR_CODE_UNSPECIFIED');

  const buildDetail = (safeCode?: string): ContinuationDockTechnicalDetail | null => {
    const resolvedCode =
      safeCode || (code && code !== 'CONTINUATION_ERROR_CODE_UNSPECIFIED' ? code : undefined);
    if (!resolvedCode && !opPrefix && !stage) return null;
    return {
      ...(resolvedCode ? { code: resolvedCode } : {}),
      ...(opPrefix ? { operationPrefix: opPrefix } : {}),
      ...(stage ? { stage } : {}),
    };
  };

  switch (code) {
    case 'CONTINUATION_ERROR_CODE_HISTORY_DRIFT':
    case 'CONTINUATION_ERROR_CODE_PREVIEW_EXPIRED':
      return {
        message: tChat('continuation.errors.historyDrift'),
        actionLabel: tChat('continuation.errors.reprepareAction'),
        actionKind: 'reprepare',
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_SUMMARY_UNCONFIGURED':
      return {
        message: tChat('continuation.errors.summaryUnconfigured'),
        actionLabel: tChat('continuation.errors.openSettingsAction'),
        actionKind: 'open_settings',
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_SUMMARY_DRIFT':
      return {
        message: tChat('continuation.errors.summaryDrift'),
        actionLabel: tChat('continuation.errors.reprepareAction'),
        actionKind: 'reprepare',
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_SUMMARY_FAILED':
      return {
        message: tChat('continuation.errors.summaryFailed'),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_BUDGET_EXCEEDED':
      return {
        message: tChat('continuation.errors.budgetExceeded', { channel: targetChannelLabel }),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_SESSION_BUSY':
      return {
        message: tChat('continuation.errors.sessionBusy'),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY':
      return {
        message: tChat('continuation.errors.queueNonEmpty'),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_CONTROL_MODE_BLOCKED':
      return {
        message: tChat('continuation.errors.controlModeBlocked'),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_UNSUPPORTED_DRIVER':
      return {
        message: tChat('continuation.errors.unsupportedDriver', { channel: targetChannelLabel }),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_AUTH_REQUIRED':
      return {
        message: tChat('continuation.errors.authRequired', { channel: targetChannelLabel }),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_MODEL_UNAVAILABLE':
      return {
        message: tChat('continuation.errors.modelUnavailable'),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_RECONCILE_PENDING':
      return {
        message: tChat('continuation.errors.reconcilePending'),
        technicalDetail: buildDetail(code),
      };
    case 'CONTINUATION_ERROR_CODE_IDEMPOTENCY_CONFLICT':
      return {
        message: tChat('continuation.errors.idempotencyConflict'),
        actionLabel: tChat('continuation.errors.reprepareAction'),
        actionKind: 'reprepare',
        technicalDetail: buildDetail(code),
      };
    default: {
      const presented = presentError(rawError, tChat('continuation.errors.switchFailed'));
      const safeCode = presented.detail?.split(' · ')[0] || undefined;
      return {
        message: presented.message,
        ...(safeCode?.includes('FAILED_PRECONDITION')
          ? { actionLabel: tChat('continuation.errors.reprepareAction'), actionKind: 'reprepare' as const }
          : {}),
        technicalDetail: buildDetail(safeCode),
      };
    }
  }
}

// ==============================
// 导出跨渠道对话接续编排 Hook
// ==============================

/**
 * `[Renderer]` 编排单会话跨渠道/跨模型/跨账号对话接续全流程（预检、预览、摘要流式生成、提交与核对兜底）。
 *
 * @remarks
 * 承接 `design/0050` 与 `design/0068`，内置单调请求代次守卫（`incidents/0008`）、
 * 幂等 `operationId` 与组件卸载清理（中止在途摘要流与超时定时器）。
 *
 * @param options - 接续编排配置项，详见 {@link UseSessionContinuationOptions}
 * @returns 接续能力开关、待切换目标、停靠确认面板 Props 及取消/核对操作句柄
 */
export function useSessionContinuation({
  sessionId,
  sessionSummary,
  activeContinuation,
  continuationMarkers,
  committedTurnCount,
  archived,
  daemonCapabilities,
  nodeKey,
  workspaceRoot,
  isLocalDaemon,
  draftKey,
  draftMarkup,
  isControlledDraft,
  onClearSubmittedDraft,
  onRefreshSession,
  onOpenSettings,
  onViewReconcileTargetHistory,
  onPushToast,
  isSessionBusy = false,
  continuationEnabledOverride,
}: UseSessionContinuationOptions): UseSessionContinuationResult {
  const [unsupportedNodes, setUnsupportedNodes] = React.useState<Readonly<Record<string, true>>>(
    {},
  );
  const [selectedTarget, setSelectedTarget] = React.useState<ContinuationTargetSelection | null>(
    null,
  );
  const [instanceSeq, setInstanceSeq] = React.useState(0);
  const [phase, setPhase] = React.useState<ContinuationDockPhase>('choose');
  const [prepareResponse, setPrepareResponse] =
    React.useState<PrepareContinuationResponse__Output | null>(null);
  const [selectedAttachmentKeys, setSelectedAttachmentKeys] = React.useState<readonly string[]>(
    [],
  );
  const [previewRecords, setPreviewRecords] = React.useState<
    readonly ContinuationDockPreviewRecord[]
  >([]);
  const [previewCursor, setPreviewCursor] = React.useState('');
  const [previewHasMore, setPreviewHasMore] = React.useState(false);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [summaryProgress, setSummaryProgress] =
    React.useState<ContinuationDockSummaryProgress | null>(null);
  const [generatedSummaryText, setGeneratedSummaryText] = React.useState('');
  const [summaryText, setSummaryText] = React.useState('');
  const [estimatedSummaryTokens, setEstimatedSummaryTokens] = React.useState<number | undefined>(
    undefined,
  );
  const [summaryFitsTargetBudget, setSummaryFitsTargetBudget] = React.useState(true);
  const [errorState, setErrorState] = React.useState<ContinuationErrorPresentation | null>(null);
  const [reconcileOpId, setReconcileOpId] = React.useState<string | null>(null);

  const mountedRef = React.useRef(true);
  const activeSessionIdRef = React.useRef<string | null | undefined>(sessionId);
  activeSessionIdRef.current = sessionId;
  const isSessionBusyRef = React.useRef(Boolean(isSessionBusy));
  isSessionBusyRef.current = Boolean(isSessionBusy);

  const prepareGenRef = React.useRef(0);
  const previewGenRef = React.useRef(0);
  const summaryGenRef = React.useRef(0);
  const draftVersionRef = React.useRef(1);
  const preparedDraftSigRef = React.useRef('');
  const activeSummaryStreamRef = React.useRef<{
    readonly requestId: string;
    readonly nodeId: string;
    readonly unsubscribe: () => void;
  } | null>(null);
  const committingRef = React.useRef(false);
  const inFlightCommitRef = React.useRef<InFlightCommitState | null>(null);
  const commitStallTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearCommitStallTimer = React.useCallback(() => {
    if (commitStallTimerRef.current !== null) {
      clearTimeout(commitStallTimerRef.current);
      commitStallTimerRef.current = null;
    }
  }, []);
  const idempotencyKeyRef = React.useRef<{ readonly key: string; readonly operationId: string } | null>(
    null,
  );
  const draftMarkupRef = React.useRef(draftMarkup);
  draftMarkupRef.current = draftMarkup;

  const sessionKey = (sessionId || '').trim();
  const draftSnapshot = readDraft(draftKey);
  const newAttachmentBytes = React.useMemo(
    () =>
      draftSnapshot.files.reduce(
        (sum, item) => sum + (item.file?.size && Number.isFinite(item.file.size) ? item.file.size : 0),
        0,
      ),
    [draftSnapshot.files],
  );
  const plainDraftText = React.useMemo(() => markupToPlainPrompt(draftMarkup), [draftMarkup]);
  const draftSignature = `${plainDraftText.length}:${newAttachmentBytes}`;

  const cleanupSummaryStream = React.useCallback((sendCancelRpc: boolean) => {
    const active = activeSummaryStreamRef.current;
    if (!active) return;
    activeSummaryStreamRef.current = null;
    active.unsubscribe();
    if (sendCancelRpc) {
      const client = getScopedContinuationClient(active.nodeId);
      if (typeof client.generateContinuationSummaryCancel === 'function') {
        void client.generateContinuationSummaryCancel(active.requestId).catch(() => {});
      }
    }
  }, []);

  const resetLocalContinuationState = React.useCallback(() => {
    cleanupSummaryStream(true);
    clearCommitStallTimer();
    prepareGenRef.current += 1;
    previewGenRef.current += 1;
    summaryGenRef.current += 1;
    committingRef.current = false;
    inFlightCommitRef.current = null;
    idempotencyKeyRef.current = null;
    preparedDraftSigRef.current = '';
    setSelectedTarget(null);
    setPhase('choose');
    setPrepareResponse(null);
    setSelectedAttachmentKeys([]);
    setPreviewRecords([]);
    setPreviewCursor('');
    setPreviewHasMore(false);
    setPreviewLoading(false);
    setSummaryProgress(null);
    setGeneratedSummaryText('');
    setSummaryText('');
    setEstimatedSummaryTokens(undefined);
    setSummaryFitsTargetBudget(true);
    setErrorState(null);
    setReconcileOpId(null);
  }, [cleanupSummaryStream, clearCommitStallTimer]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupSummaryStream(true);
      clearCommitStallTimer();
      prepareGenRef.current += 1;
      previewGenRef.current += 1;
      summaryGenRef.current += 1;
    };
  }, [cleanupSummaryStream, clearCommitStallTimer]);

  // 切换会话时彻底清理本地临时接续状态并中止旧摘要流。
  React.useEffect(() => {
    resetLocalContinuationState();
  }, [sessionKey, resetLocalContinuationState]);

  const markNodeUnsupported = React.useCallback(() => {
    setUnsupportedNodes((prev) => (prev[nodeKey] ? prev : { ...prev, [nodeKey]: true }));
    resetLocalContinuationState();
    onPushToast?.(tChat('continuation.errors.unsupportedNodeToast'), 'warning');
  }, [nodeKey, onPushToast, resetLocalContinuationState]);

  const finalizeCommitted = React.useCallback(
    (committedOpId: string) => {
      const inFlight = inFlightCommitRef.current;
      if (inFlight && inFlight.operationId === committedOpId) {
        if (!isControlledDraft) {
          consumeDraft(draftKey, inFlight.submittedDraftSnapshot);
        }
        onClearSubmittedDraft(inFlight.submittedMarkup, inFlight.submittedDraftSnapshot);
        // 跨渠道接续确认建会成功后同步更新最近使用的智能体与模型偏好（预览未确认阶段绝不写）。
        if (inFlight.targetProviderId) {
          rememberProviderSelection(inFlight.targetProviderId, nodeKey);
          if (inFlight.targetModelValue) {
            rememberDraftModelPreference(inFlight.targetProviderId, inFlight.targetModelValue, nodeKey, {
              rememberProvider: true,
            });
          }
        }
      }
      resetLocalContinuationState();
    },
    [draftKey, isControlledDraft, nodeKey, onClearSubmittedDraft, resetLocalContinuationState],
  );

  // 监听 WatchSession 推送的 continuationCommitted 标记与 continuationUpdated 阶段帧。
  React.useEffect(() => {
    const inFlight = inFlightCommitRef.current;
    if (!inFlight || inFlight.sessionId !== sessionKey) return;

    const committedMarker = continuationMarkers.find(
      (marker) => marker.operationId === inFlight.operationId,
    );
    if (committedMarker) {
      finalizeCommitted(inFlight.operationId);
      return;
    }

    if (activeContinuation && activeContinuation.operationId === inFlight.operationId) {
      if (activeContinuation.phase === 'CONTINUATION_PHASE_COMMITTED') {
        finalizeCommitted(inFlight.operationId);
        return;
      }
      if (activeContinuation.phase === 'CONTINUATION_PHASE_RECONCILE_REQUIRED') {
        clearCommitStallTimer();
        committingRef.current = false;
        inFlightCommitRef.current = null;
        setReconcileOpId(activeContinuation.operationId);
        setPhase('reconcile_required');
        setErrorState(
          activeContinuation.errorMessage
            ? presentContinuationError(
                activeContinuation.errorCode,
                activeContinuation.errorMessage,
                'reconcile_required',
                activeContinuation.operationId,
                selectedTarget?.provider.displayName || tChat('continuation.targetChannelFallback'),
              )
            : null,
        );
        return;
      }
      if (
        activeContinuation.phase === 'CONTINUATION_PHASE_FAILED' ||
        activeContinuation.phase === 'CONTINUATION_PHASE_CANCELLED'
      ) {
        clearCommitStallTimer();
        committingRef.current = false;
        const prevMode = inFlight.mode;
        inFlightCommitRef.current = null;
        setPhase(prevMode === 'summary' ? 'review_summary' : 'choose');
        setErrorState(
          presentContinuationError(
            activeContinuation.errorCode,
            activeContinuation.errorMessage || tChat('continuation.errors.switchIncomplete'),
            activeContinuation.phase,
            activeContinuation.operationId,
            selectedTarget?.provider.displayName || tChat('continuation.targetChannelFallback'),
          ),
        );
        return;
      }
      const mapped = mapOperationPhaseToDockPhase(activeContinuation.phase);
      if (mapped) {
        setPhase(mapped);
      }
    }
  }, [
    activeContinuation,
    continuationMarkers,
    finalizeCommitted,
    selectedTarget?.provider.displayName,
    sessionKey,
  ]);

  const runPrepare = React.useCallback(
    async (
      target: ContinuationTargetSelection,
      attachmentKeys: readonly string[],
      draftVersion: number,
      options?: { readonly silent?: boolean },
    ) => {
      const targetSessionId = activeSessionIdRef.current?.trim();
      if (!targetSessionId) return null;
      const myGen = ++prepareGenRef.current;
      const currentPlainLen = markupToPlainPrompt(draftMarkupRef.current).length;
      const currentFiles = readDraft(draftKey).files;
      const currentAttBytes = currentFiles.reduce(
        (sum, item) => sum + (item.file?.size && Number.isFinite(item.file.size) ? item.file.size : 0),
        0,
      );
      const currentSig = `${currentPlainLen}:${currentAttBytes}`;

      if (!options?.silent) {
        setPhase('preparing_preview');
        setErrorState(null);
      }

      try {
        const targetNodeId = (nodeKey || '').trim();
        const res = await getScopedContinuationClient(targetNodeId).prepareContinuation({
          sessionId: targetSessionId,
          // 只读预览始终按 Daemon 权威最新段创建，避免客户端摘要段号短暂滞后误报 HISTORY_DRIFT。
          expectedSegmentId: '0',
          target: {
            providerId: target.provider.providerId,
            ...(target.accountId ? { accountId: target.accountId } : {}),
            harnessKind: target.provider.harnessKind,
            modelProvider: target.modelProvider ?? '',
            modelId: target.modelId,
          },
          selectedHistoryAttachmentKeys: attachmentKeys,
          draftVersion,
          draftCharCount: currentPlainLen,
          newAttachmentsBytes: currentAttBytes,
        });

        if (
          !mountedRef.current ||
          activeSessionIdRef.current?.trim() !== targetSessionId ||
          prepareGenRef.current !== myGen
        ) {
          return null;
        }

        preparedDraftSigRef.current = currentSig;
        idempotencyKeyRef.current = null;
        setPrepareResponse(res);
        setErrorState(null);
        setPhase((prev) =>
          prev === 'preparing_preview' || prev === 'waiting_idle' || prev === 'error'
            ? 'choose'
            : prev,
        );
        return res;
      } catch (err) {
        if (
          !mountedRef.current ||
          activeSessionIdRef.current?.trim() !== targetSessionId ||
          prepareGenRef.current !== myGen
        ) {
          return null;
        }
        if (isUnimplementedError(err)) {
          markNodeUnsupported();
          return null;
        }
        const extractedCode = extractContinuationErrorCode(err);
        // 当前对话仍在回复中或待发队列未清空属于正常等待态，不弹红框报错，待空闲后自动准备就绪。
        if (isTransientBusyContinuationCode(extractedCode)) {
          setErrorState(null);
          setPhase((prev) =>
            prev === 'generating_summary' ||
            prev === 'sending_preparing' ||
            prev === 'sending_opening' ||
            prev === 'sending_dispatching' ||
            prev === 'reconcile_required'
              ? prev
              : 'waiting_idle',
          );
          return null;
        }
        // 打字防抖触发的静默预算重算失败绝不向用户抛出突兀红框；若预览失效则交由后续或提交时自动刷新。
        if (options?.silent) {
          if (isDriftOrExpiredContinuationCode(extractedCode)) {
            setPrepareResponse(null);
          }
          return null;
        }
        setPhase('error');
        setErrorState(
          presentContinuationError(
            extractedCode,
            err,
            'prepare',
            undefined,
            target.provider.displayName,
          ),
        );
        return null;
      }
    },
    [draftKey, markNodeUnsupported, nodeKey],
  );

  // 会话从忙碌转为空闲或完成新一轮消息后，自动将 waiting_idle 恢复为就绪预览态。
  const idleRecoverySig = `${sessionKey}|${Boolean(isSessionBusy)}|${sessionSummary?.turnStatus ?? ''}|${sessionSummary?.latestSeq ?? ''}|${committedTurnCount}`;
  const prevIdleRecoverySigRef = React.useRef(idleRecoverySig);
  React.useEffect(() => {
    const prevSig = prevIdleRecoverySigRef.current;
    prevIdleRecoverySigRef.current = idleRecoverySig;
    if (!selectedTarget || phase !== 'waiting_idle' || isSessionBusy) return;
    if (prevSig === idleRecoverySig) return;
    void runPrepare(selectedTarget, selectedAttachmentKeys, draftVersionRef.current);
  }, [idleRecoverySig, isSessionBusy, phase, runPrepare, selectedAttachmentKeys, selectedTarget]);

  // 草稿长度或新附件体积变化时递增版本号，并在非发送/非摘要生成态防抖重算预算。
  React.useEffect(() => {
    draftVersionRef.current += 1;
    if (!selectedTarget || !prepareResponse) return;
    if (
      phase === 'preparing_preview' ||
      phase === 'waiting_idle' ||
      phase === 'generating_summary' ||
      phase === 'sending_preparing' ||
      phase === 'sending_opening' ||
      phase === 'sending_dispatching' ||
      phase === 'reconcile_required'
    ) {
      return;
    }
    if (draftSignature === preparedDraftSigRef.current) return;

    const scheduledDraftVersion = draftVersionRef.current;
    const timer = setTimeout(() => {
      void runPrepare(selectedTarget, selectedAttachmentKeys, scheduledDraftVersion, {
        silent: true,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [
    draftSignature,
    phase,
    prepareResponse,
    runPrepare,
    selectedAttachmentKeys,
    selectedTarget,
  ]);

  const selectTarget = React.useCallback(
    (target: ContinuationTargetSelection) => {
      const targetSessionId = activeSessionIdRef.current?.trim();
      if (!targetSessionId || committingRef.current) return;

      cleanupSummaryStream(true);
      const targetNodeId = (nodeKey || '').trim();
      const stalePreviewId = prepareResponse?.previewId;
      if (stalePreviewId) {
        void getScopedContinuationClient(targetNodeId)
          .cancelContinuation({
            sessionId: targetSessionId,
            previewId: stalePreviewId,
            abandonReconcile: false,
          })
          .catch(() => {});
      }

      previewGenRef.current += 1;
      summaryGenRef.current += 1;
      idempotencyKeyRef.current = null;
      setSelectedTarget(target);
      setInstanceSeq((seq) => seq + 1);
      setPrepareResponse(null);
      setSelectedAttachmentKeys([]);
      setPreviewRecords([]);
      setPreviewCursor('');
      setPreviewHasMore(false);
      setPreviewLoading(false);
      setSummaryProgress(null);
      setGeneratedSummaryText('');
      setSummaryText('');
      setEstimatedSummaryTokens(undefined);
      setSummaryFitsTargetBudget(true);
      setErrorState(null);
      setReconcileOpId(null);

      // 会话正在回复或队列未清空时先挂入温和等待态，避免立刻触发必然被拒的 PrepareContinuation 报错。
      if (isSessionBusyRef.current) {
        setPhase('waiting_idle');
        return;
      }

      void runPrepare(target, [], draftVersionRef.current);
    },
    [cleanupSummaryStream, nodeKey, prepareResponse?.previewId, runPrepare],
  );

  const handleToggleHistoryAttachment = React.useCallback(
    (attachmentKey: string, selected: boolean) => {
      if (!selectedTarget || committingRef.current || phase === 'generating_summary') return;
      const nextKeys = selected
        ? Array.from(new Set([...selectedAttachmentKeys, attachmentKey]))
        : selectedAttachmentKeys.filter((item) => item !== attachmentKey);
      setSelectedAttachmentKeys(nextKeys);
      setPreviewRecords([]);
      setPreviewCursor('');
      setPreviewHasMore(false);
      void runPrepare(selectedTarget, nextKeys, draftVersionRef.current, { silent: true });
    },
    [phase, runPrepare, selectedAttachmentKeys, selectedTarget],
  );

  const handleLoadPreview = React.useCallback(async () => {
    const previewId = prepareResponse?.previewId?.trim();
    const targetSessionId = activeSessionIdRef.current?.trim();
    if (!previewId || !targetSessionId || previewLoading) return;
    const targetNodeId = (nodeKey || '').trim();
    const myGen = ++previewGenRef.current;
    setPreviewLoading(true);
    try {
      const res = await getScopedContinuationClient(targetNodeId).readContinuationPreview({
        previewId,
        cursor: previewCursor,
        pageSize: 20,
      });
      if (
        !mountedRef.current ||
        activeSessionIdRef.current?.trim() !== targetSessionId ||
        previewGenRef.current !== myGen
      ) {
        return;
      }
      const incoming = (res.records ?? []).map(toDockPreviewRecord);
      setPreviewRecords((prev) => {
        const seen = new Set(prev.map((item) => item.messageId));
        const merged = [...prev];
        for (const item of incoming) {
          if (item.messageId && seen.has(item.messageId)) continue;
          if (item.messageId) seen.add(item.messageId);
          merged.push(item);
        }
        return merged;
      });
      setPreviewCursor(res.nextCursor ?? '');
      setPreviewHasMore(Boolean(res.hasMore));
      if (res.exclusions) {
        setPrepareResponse((prev) =>
          prev && prev.previewId === previewId ? { ...prev, exclusions: res.exclusions } : prev,
        );
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        activeSessionIdRef.current?.trim() !== targetSessionId ||
        previewGenRef.current !== myGen
      ) {
        return;
      }
      if (isUnimplementedError(err)) {
        markNodeUnsupported();
        return;
      }
      const extractedCode = extractContinuationErrorCode(err);
      if (isTransientBusyContinuationCode(extractedCode)) {
        setPhase('waiting_idle');
        setErrorState(null);
        return;
      }
      setErrorState(
        presentContinuationError(
          extractedCode,
          err,
          'preview',
          undefined,
          selectedTarget?.provider.displayName,
        ),
      );
    } finally {
      if (mountedRef.current && previewGenRef.current === myGen) {
        setPreviewLoading(false);
      }
    }
  }, [
    markNodeUnsupported,
    nodeKey,
    prepareResponse?.previewId,
    previewCursor,
    previewLoading,
    selectedTarget?.provider.displayName,
  ]);

  const handleGenerateSummary = React.useCallback(async () => {
    const targetSessionId = activeSessionIdRef.current?.trim();
    if (!targetSessionId || !selectedTarget || committingRef.current) return;
    let activePrepare = prepareResponse;
    if (!activePrepare?.previewId?.trim()) {
      activePrepare = await runPrepare(
        selectedTarget,
        selectedAttachmentKeys,
        draftVersionRef.current,
      );
    }
    const previewId = activePrepare?.previewId?.trim();
    if (!previewId) return;

    cleanupSummaryStream(true);
    const myGen = ++summaryGenRef.current;
    const summaryRequestId = createClientUuid();
    let streamedBuffer = '';
    let settled = false;

    setPhase('generating_summary');
    setSummaryProgress(null);
    setErrorState(null);

    const targetNodeId = (nodeKey || '').trim();
    const client = getScopedContinuationClient(targetNodeId);
    const finishStream = () => {
      if (settled) return;
      settled = true;
      if (activeSummaryStreamRef.current?.requestId === summaryRequestId) {
        activeSummaryStreamRef.current.unsubscribe();
        activeSummaryStreamRef.current = null;
      }
    };

    const unsubscribe = client.onContinuationSummaryFrame(
      (envelope: ContinuationSummaryStreamEnvelope) => {
        if (envelope.requestId !== summaryRequestId) return;
        if (
          !mountedRef.current ||
          activeSessionIdRef.current?.trim() !== targetSessionId ||
          summaryGenRef.current !== myGen
        ) {
          finishStream();
          return;
        }

        if (envelope.frame) {
          const frame = envelope.frame;
          if (frame.totalChunks > 0 || frame.stageLabel) {
            setSummaryProgress({
              completedChunks: frame.completedChunks,
              totalChunks: frame.totalChunks,
              stageLabel: frame.stageLabel || undefined,
            });
          }
          if (frame.textDelta) {
            streamedBuffer += frame.textDelta;
          }
          if (
            (frame.errorCode && frame.errorCode !== 'CONTINUATION_ERROR_CODE_UNSPECIFIED') ||
            frame.errorMessage
          ) {
            finishStream();
            setPhase('choose');
            setErrorState(
              presentContinuationError(
                frame.errorCode,
                frame.errorMessage || tChat('continuation.errors.summaryRetry'),
                'summary',
                summaryRequestId,
                selectedTarget?.provider.displayName,
              ),
            );
            return;
          }
          if (frame.done) {
            finishStream();
            const finalText = (frame.finalSummaryText || streamedBuffer).trim();
            if (!finalText) {
              setPhase('choose');
              setErrorState(
                presentContinuationError(
                  'CONTINUATION_ERROR_CODE_SUMMARY_FAILED',
                  tChat('continuation.errors.summaryEmpty'),
                  'summary',
                  summaryRequestId,
                  selectedTarget?.provider.displayName,
                ),
              );
              return;
            }
            const estTokens = parseNumericToken(frame.estimatedSummaryTokens);
            setGeneratedSummaryText(finalText);
            setSummaryText(finalText);
            setEstimatedSummaryTokens(estTokens > 0 ? estTokens : undefined);
            setSummaryFitsTargetBudget(frame.fitsTargetBudget !== false);
            setPhase('review_summary');
            setErrorState(null);
            return;
          }
        }

        if (envelope.done && !settled) {
          finishStream();
          if (isUnimplementedError(envelope.error, envelope.errorCode)) {
            markNodeUnsupported();
            return;
          }
          if (envelope.errorCode?.toUpperCase() === 'CANCELLED') {
            return;
          }
          if (envelope.error) {
            setPhase('choose');
            setErrorState(
              presentContinuationError(
                undefined,
                new Error(envelope.error),
                'summary',
                summaryRequestId,
                selectedTarget?.provider.displayName,
              ),
            );
            return;
          }
          const fallbackFinal = streamedBuffer.trim();
          if (fallbackFinal) {
            setGeneratedSummaryText(fallbackFinal);
            setSummaryText(fallbackFinal);
            setPhase('review_summary');
            setErrorState(null);
          } else {
            setPhase('choose');
            setErrorState(
              presentContinuationError(
                'CONTINUATION_ERROR_CODE_SUMMARY_FAILED',
                tChat('continuation.errors.summaryEmpty'),
                'summary',
                summaryRequestId,
                selectedTarget?.provider.displayName,
              ),
            );
          }
        }
      },
    );

    activeSummaryStreamRef.current = {
      requestId: summaryRequestId,
      nodeId: targetNodeId,
      unsubscribe,
    };

    try {
      await client.generateContinuationSummaryStart(
        {
          previewId,
          summaryRequestId,
          confirmedSummaryRecipientFingerprint:
            activePrepare?.summaryRecipient?.recipientFingerprint ?? '',
        },
        summaryRequestId,
      );
    } catch (err) {
      finishStream();
      if (
        !mountedRef.current ||
        activeSessionIdRef.current?.trim() !== targetSessionId ||
        summaryGenRef.current !== myGen
      ) {
        return;
      }
      if (isUnimplementedError(err)) {
        markNodeUnsupported();
        return;
      }
      setPhase('choose');
      setErrorState(
        presentContinuationError(
          extractContinuationErrorCode(err),
          err,
          'summary',
          summaryRequestId,
          selectedTarget?.provider.displayName,
        ),
      );
    }
  }, [
    cleanupSummaryStream,
    markNodeUnsupported,
    prepareResponse,
    runPrepare,
    selectedAttachmentKeys,
    selectedTarget,
  ]);

  const executeCommit = React.useCallback(
    async (
      mode: 'full' | 'summary',
      attachmentKeys: readonly string[],
      confirmedSummaryText: string,
    ) => {
      if (committingRef.current) return;
      const targetSessionId = activeSessionIdRef.current?.trim();
      if (!targetSessionId || !selectedTarget) return;

      const submittedDraftSnapshot = readDraft(draftKey);
      const submittedMarkup = draftMarkupRef.current;
      const submittedDraftVersion = draftVersionRef.current;
      const prompt = markupToPlainPrompt(submittedMarkup).trim();
      const baseMentions = extractMentionsFromMarkup(submittedMarkup);

      if (!prompt && submittedDraftSnapshot.files.length === 0) {
        return;
      }
      if (mode === 'summary' && !confirmedSummaryText.trim()) {
        return;
      }

      let activePrepare = prepareResponse;
      if (!activePrepare?.previewId) {
        if (mode !== 'full') return;
        const refreshed = await runPrepare(selectedTarget, attachmentKeys, submittedDraftVersion);
        if (!refreshed?.previewId) return;
        if (!refreshed.fullTranscriptAvailable) {
          setPhase('choose');
          setErrorState(
            presentContinuationError(
              'CONTINUATION_ERROR_CODE_BUDGET_EXCEEDED',
              refreshed.fullTranscriptBlockedReason || undefined,
              'prepare',
              undefined,
              selectedTarget.provider.displayName,
            ),
          );
          return;
        }
        activePrepare = refreshed;
      }

      const preparedAtts =
        submittedDraftSnapshot.files.length > 0
          ? await prepareExternalAttachmentsForSubmit({
              externalFiles: submittedDraftSnapshot.files,
              workspaceRoot,
              supportsMultimodalImage: selectedTarget.provider.capabilities.supportsMultimodalImage,
              isLocalDaemon,
            })
          : { mentions: [], attachments: [], warnings: [], error: undefined };

      if (preparedAtts.error) {
        setErrorState({
          message: preparedAtts.error,
          technicalDetail: { stage: 'attachments' },
        });
        return;
      }
      for (const warn of preparedAtts.warnings) {
        onPushToast?.(warn, 'warning');
      }

      const mergedMentions = Array.from(new Set([...baseMentions, ...preparedAtts.mentions]));
      const protoMode: ContinuationMode =
        mode === 'summary'
          ? 'CONTINUATION_MODE_SUMMARY'
          : 'CONTINUATION_MODE_FULL_TRANSCRIPT';

      const submitWithPrepare = async (
        prep: PrepareContinuationResponse__Output,
        allowAutoRefresh: boolean,
      ): Promise<void> => {
        const reuseKey = JSON.stringify([
          targetSessionId,
          prep.previewId,
          protoMode,
          submittedDraftVersion,
          prompt,
          confirmedSummaryText.trim(),
          [...attachmentKeys].sort(),
        ]);
        const operationId =
          idempotencyKeyRef.current?.key === reuseKey
            ? idempotencyKeyRef.current.operationId
            : createClientUuid();
        idempotencyKeyRef.current = { key: reuseKey, operationId };

        committingRef.current = true;
        clearCommitStallTimer();
        inFlightCommitRef.current = {
          sessionId: targetSessionId,
          operationId,
          mode,
          submittedMarkup,
          submittedDraftSnapshot,
          submittedDraftVersion,
          targetProviderId: selectedTarget?.provider.providerId,
          targetModelValue: selectedTarget?.modelValue || selectedTarget?.modelId,
          startedAtMs: Date.now(),
        };
        setPhase('sending_preparing');
        setErrorState(null);

        const targetNodeId = (nodeKey || '').trim();
        try {
          const res = await getScopedContinuationClient(targetNodeId).commitContinuation({
            sessionId: targetSessionId,
            previewId: prep.previewId,
            operationId,
            mode: protoMode,
            confirmedHistoryVersion: prep.historyVersion,
            confirmedPurifiedContentSha256: prep.purifiedContentSha256,
            confirmedTargetRecipientFingerprint:
              prep.targetRecipient?.recipientFingerprint ?? '',
            selectedHistoryAttachmentKeys: attachmentKeys,
            confirmedSummaryText: mode === 'summary' ? confirmedSummaryText.trim() : '',
            draftVersion: submittedDraftVersion,
            prompt,
            mentions: mergedMentions,
            attachments: preparedAtts.attachments,
          });

          if (!mountedRef.current || activeSessionIdRef.current?.trim() !== targetSessionId) {
            committingRef.current = false;
            inFlightCommitRef.current = null;
            return;
          }

          const op: ContinuationOperation__Output | null = res.operation ?? null;
          if (!op || op.phase === 'CONTINUATION_PHASE_COMMITTED') {
            finalizeCommitted(operationId);
            return;
          }

          if (op.phase === 'CONTINUATION_PHASE_RECONCILE_REQUIRED') {
            committingRef.current = false;
            inFlightCommitRef.current = null;
            setReconcileOpId(op.operationId || operationId);
            setPhase('reconcile_required');
            setErrorState(
              op.errorMessage
                ? presentContinuationError(
                    op.errorCode,
                    op.errorMessage,
                    'reconcile_required',
                    op.operationId || operationId,
                    selectedTarget.provider.displayName,
                  )
                : null,
            );
            return;
          }

          if (
            op.phase === 'CONTINUATION_PHASE_FAILED' ||
            op.phase === 'CONTINUATION_PHASE_CANCELLED'
          ) {
            committingRef.current = false;
            inFlightCommitRef.current = null;
            setPhase(mode === 'summary' ? 'review_summary' : 'choose');
            setErrorState(
              presentContinuationError(
                op.errorCode,
                op.errorMessage || tChat('continuation.errors.switchIncomplete'),
                op.phase,
                op.operationId || operationId,
                selectedTarget.provider.displayName,
              ),
            );
            return;
          }

          const mapped = mapOperationPhaseToDockPhase(op.phase);
          if (mapped) {
            setPhase(mapped);
          }
          // BUG 0110：非终态返回后挂接超时对账守卫，防止 WatchSession 丢帧导致 committingRef 永久锁死。
          clearCommitStallTimer();
          const opIdForWatch = op.operationId || operationId;
          commitStallTimerRef.current = setTimeout(() => {
            commitStallTimerRef.current = null;
            const activeCommit = inFlightCommitRef.current;
            if (!mountedRef.current || !activeCommit || activeCommit.operationId !== operationId) {
              return;
            }
            committingRef.current = false;
            inFlightCommitRef.current = null;
            setReconcileOpId(opIdForWatch);
            setPhase('reconcile_required');
            setErrorState({
              message: tChat('continuation.errors.commitSyncTimeout'),
              technicalDetail: {
                operationPrefix: opIdForWatch.slice(0, 8),
                stage: 'commit_sync_timeout',
              },
            });
            void onRefreshSession?.(targetSessionId);
          }, CONTINUATION_COMMIT_STALL_TIMEOUT_MS);
        } catch (err) {
          if (!mountedRef.current || activeSessionIdRef.current?.trim() !== targetSessionId) {
            committingRef.current = false;
            inFlightCommitRef.current = null;
            return;
          }
          committingRef.current = false;
          inFlightCommitRef.current = null;
          if (isUnimplementedError(err)) {
            markNodeUnsupported();
            return;
          }
          const extractedCode = extractContinuationErrorCode(err);
          // 直接发送模式下若预览过期或历史轻微推进，静默重算一次预览并无缝重发，不打断用户。
          if (
            allowAutoRefresh &&
            mode === 'full' &&
            isDriftOrExpiredContinuationCode(extractedCode)
          ) {
            const refreshed = await runPrepare(selectedTarget, attachmentKeys, submittedDraftVersion, {
              silent: true,
            });
            if (refreshed?.previewId && refreshed.fullTranscriptAvailable) {
              await submitWithPrepare(refreshed, false);
              return;
            }
            if (refreshed && !refreshed.fullTranscriptAvailable) {
              setPhase('choose');
              setErrorState(
                presentContinuationError(
                  'CONTINUATION_ERROR_CODE_BUDGET_EXCEEDED',
                  refreshed.fullTranscriptBlockedReason || undefined,
                  'commit',
                  operationId,
                  selectedTarget.provider.displayName,
                ),
              );
              return;
            }
          }
          if (isTransientBusyContinuationCode(extractedCode)) {
            setPhase('waiting_idle');
            setErrorState(null);
            return;
          }
          setPhase(mode === 'summary' ? 'review_summary' : 'choose');
          setErrorState(
            presentContinuationError(
              extractedCode,
              err,
              'commit',
              operationId,
              selectedTarget.provider.displayName,
            ),
          );
        }
      };

      await submitWithPrepare(activePrepare, true);
    },
    [
      clearCommitStallTimer,
      draftKey,
      finalizeCommitted,
      isLocalDaemon,
      markNodeUnsupported,
      nodeKey,
      onPushToast,
      onRefreshSession,
      prepareResponse,
      runPrepare,
      selectedTarget,
      workspaceRoot,
    ],
  );

  const handleCommitFull = React.useCallback(
    async ({ selectedHistoryAttachmentKeys }: { readonly selectedHistoryAttachmentKeys: readonly string[] }) => {
      await executeCommit('full', selectedHistoryAttachmentKeys, '');
    },
    [executeCommit],
  );

  const handleCommitSummary = React.useCallback(
    async ({
      summaryText: confirmedSummaryText,
      selectedHistoryAttachmentKeys,
    }: {
      readonly summaryText: string;
      readonly selectedHistoryAttachmentKeys: readonly string[];
    }) => {
      await executeCommit('summary', selectedHistoryAttachmentKeys, confirmedSummaryText);
    },
    [executeCommit],
  );

  const cancelContinuation = React.useCallback(
    (info?: { readonly hadGeneratedSummary?: boolean; readonly force?: boolean }) => {
      if (committingRef.current) {
        const inFlight = inFlightCommitRef.current;
        const canForceEscape =
          Boolean(info?.force) ||
          !inFlight ||
          Date.now() - inFlight.startedAtMs >= CONTINUATION_FORCE_CANCEL_AFTER_MS;
        if (!canForceEscape) return;
        const targetSessionId = activeSessionIdRef.current?.trim();
        const targetNodeId = (nodeKey || '').trim();
        const opId = inFlight?.operationId ?? '';
        resetLocalContinuationState();
        if (targetSessionId && opId) {
          void getScopedContinuationClient(targetNodeId)
            .cancelContinuation({
              sessionId: targetSessionId,
              operationId: opId,
              abandonReconcile: true,
            })
            .catch(() => {});
        }
        onPushToast?.(tChat('continuation.errors.exitedWaitToast'), 'info');
        return;
      }
      const targetSessionId = activeSessionIdRef.current?.trim();
      const targetNodeId = (nodeKey || '').trim();
      const targetName =
        selectedTarget?.provider.displayName || tChat('continuation.targetChannelFallback');
      const stalePreviewId = prepareResponse?.previewId;
      const hadSummary =
        info?.hadGeneratedSummary ?? Boolean(generatedSummaryText.trim() || summaryText.trim());

      resetLocalContinuationState();

      if (targetSessionId && stalePreviewId) {
        void getScopedContinuationClient(targetNodeId)
          .cancelContinuation({
            sessionId: targetSessionId,
            previewId: stalePreviewId,
            abandonReconcile: false,
          })
          .catch(() => {});
      }

      if (hadSummary) {
        onPushToast?.(
          tChat('continuation.errors.summaryNotSentToast', { channel: targetName }),
          'info',
        );
      }
    },
    [
      generatedSummaryText,
      nodeKey,
      onPushToast,
      prepareResponse?.previewId,
      resetLocalContinuationState,
      selectedTarget?.provider.displayName,
      summaryText,
    ],
  );

  const abandonReconcile = React.useCallback(
    async (explicitOperationId?: string) => {
      const targetSessionId = activeSessionIdRef.current?.trim();
      const opId =
        explicitOperationId?.trim() ||
        reconcileOpId?.trim() ||
        activeContinuation?.operationId?.trim() ||
        '';
      if (!targetSessionId || !opId) return;

      const targetNodeId = (nodeKey || '').trim();
      try {
        await getScopedContinuationClient(targetNodeId).cancelContinuation({
          sessionId: targetSessionId,
          operationId: opId,
          abandonReconcile: true,
        });
        if (!mountedRef.current || activeSessionIdRef.current?.trim() !== targetSessionId) {
          return;
        }
        resetLocalContinuationState();
        onPushToast?.(tChat('continuation.errors.reconcileAbandonedToast'), 'info');
        await onRefreshSession?.(targetSessionId);
      } catch (err) {
        if (!mountedRef.current || activeSessionIdRef.current?.trim() !== targetSessionId) {
          return;
        }
        const presented = presentError(err, tChat('continuation.errors.abandonReconcileFailed'));
        setErrorState({
          message: presented.message,
          technicalDetail: {
            code: presented.detail?.split(' · ')[0],
            operationPrefix: opId.slice(0, 8),
            stage: 'abandon_reconcile',
          },
        });
        onPushToast?.(presented.message, 'error');
      }
    },
    [
      activeContinuation?.operationId,
      onPushToast,
      onRefreshSession,
      reconcileOpId,
      resetLocalContinuationState,
    ],
  );

  const isTopLevelStandard =
    !archived &&
    Boolean(sessionSummary) &&
    !isSubSessionSummary(sessionSummary) &&
    resolveEffectiveSessionControlMode(sessionSummary) === 'SESSION_CONTROL_MODE_USER_STANDARD';

  const daemonSupportsContinuation =
    Boolean(daemonCapabilities?.includes('session_continuation.v1')) &&
    !unsupportedNodes[nodeKey];

  const continuationEnabled =
    continuationEnabledOverride ?? (isTopLevelStandard && daemonSupportsContinuation);

  const pendingContinuationTarget = React.useMemo<ComposerBarProps['pendingContinuationTarget']>(
    () =>
      selectedTarget
        ? {
            providerId: selectedTarget.provider.providerId,
            ...(selectedTarget.accountId ? { accountId: selectedTarget.accountId } : {}),
            modelValue: selectedTarget.modelValue,
            modelId: selectedTarget.modelId,
          }
        : null,
    [selectedTarget],
  );

  const continuationDockProps = React.useMemo<ComposerBarProps['continuationDockProps']>(() => {
    if (archived || !sessionKey) return null;

    const sourceChannelLabel = resolveContinuationChannelLabel(
      sessionSummary?.providerId,
      sessionSummary?.harnessKind,
    );
    const sourceModelLabel = sessionSummary?.modelId || tChat('continuation.currentModelFallback');

    // 1. 优先展示本机已触发的待切换确认面板（含核对态）
    if (selectedTarget) {
      const targetChannelLabel =
        selectedTarget.provider.displayName ||
        resolveContinuationChannelLabel(
          selectedTarget.provider.providerId,
          String(selectedTarget.provider.harnessKind),
        );
      const targetModelLabel = selectedTarget.modelLabel || selectedTarget.modelId;
      const activeReconcileId = reconcileOpId || activeContinuation?.operationId || '';

      const handleErrorAction = errorState?.actionKind
        ? () => {
            if (errorState.actionKind === 'open_settings') {
              onOpenSettings?.();
              return;
            }
            if (errorState.actionKind === 'reprepare') {
              void runPrepare(selectedTarget, selectedAttachmentKeys, draftVersionRef.current);
            }
          }
        : undefined;

      return {
        instanceKey: `${sessionKey}:${instanceSeq}`,
        reason: prepareResponse?.reason ?? 'cross_provider',
        sourceChannelLabel,
        sourceModelLabel,
        targetChannelLabel,
        targetModelLabel,
        targetRecipient: prepareResponse?.targetRecipient
          ? {
              displayLabel: prepareResponse.targetRecipient.displayLabel,
              providerLabel: prepareResponse.targetRecipient.providerLabel || undefined,
              accountAlias: prepareResponse.targetRecipient.accountAlias || undefined,
              recipientFingerprint:
                prepareResponse.targetRecipient.recipientFingerprint || undefined,
            }
          : null,
        includedTurnCount: prepareResponse?.includedTurnCount ?? committedTurnCount,
        targetBudget: toDockBudget(prepareResponse?.targetBudget ?? null),
        fullTranscriptAvailable: prepareResponse
          ? prepareResponse.fullTranscriptAvailable
          : undefined,
        fullTranscriptBlockedReason: prepareResponse?.fullTranscriptBlockedReason || undefined,
        summaryAvailable: prepareResponse ? prepareResponse.summaryAvailable : true,
        summaryBlockedReason: prepareResponse?.summaryBlockedReason || undefined,
        summaryRecipient: prepareResponse?.summaryRecipient
          ? {
              displayLabel: prepareResponse.summaryRecipient.displayLabel,
              providerLabel: prepareResponse.summaryRecipient.providerLabel || undefined,
              accountAlias: prepareResponse.summaryRecipient.accountAlias || undefined,
              recipientFingerprint:
                prepareResponse.summaryRecipient.recipientFingerprint || undefined,
            }
          : null,
        summarySameAsTarget: Boolean(prepareResponse?.summarySameAsTarget),
        exclusions: prepareResponse?.exclusions
          ? {
              hiddenThinkingCount: prepareResponse.exclusions.hiddenThinkingCount,
              rolledBackMessageCount: prepareResponse.exclusions.rolledBackMessageCount,
              omittedAttachmentCount: prepareResponse.exclusions.omittedAttachmentCount,
              redactedSecretCount: prepareResponse.exclusions.redactedSecretCount,
              strippedSystemCount: prepareResponse.exclusions.strippedSystemCount,
            }
          : null,
        historyAttachments: toDockAttachments(prepareResponse?.historyAttachments ?? []),
        selectedHistoryAttachmentKeys: selectedAttachmentKeys,
        onToggleHistoryAttachment: handleToggleHistoryAttachment,
        previewRecords,
        previewLoading,
        previewHasMore,
        onLoadPreview: handleLoadPreview,
        phase,
        summaryProgress,
        generatedSummaryText,
        summaryText,
        onSummaryTextChange: setSummaryText,
        summaryFitsTargetBudget,
        estimatedSummaryTokens,
        emptyDraftSuggestion: prepareResponse?.emptyDraftSuggestion || undefined,
        errorText: errorState?.message ?? null,
        errorActionLabel: errorState?.actionLabel,
        onErrorAction: handleErrorAction,
        technicalDetail: errorState?.technicalDetail ?? null,
        onCancel: cancelContinuation,
        onBackToChoose: () => {
          setPhase('choose');
          setErrorState(null);
        },
        onGenerateSummary: handleGenerateSummary,
        onCommitFull: handleCommitFull,
        onCommitSummary: handleCommitSummary,
        onOpenSettings,
        onViewTargetHistory:
          activeReconcileId && onViewReconcileTargetHistory
            ? () => onViewReconcileTargetHistory(activeReconcileId)
            : activeReconcileId
              ? () => {
                  onPushToast?.(tChat('continuation.errors.viewTargetHistoryToast'), 'info');
                }
              : undefined,
        onAbandonReconcile: activeReconcileId
          ? () => abandonReconcile(activeReconcileId)
          : undefined,
      };
    }

    // 2. 重启或切回会话后从服务端快照恢复的 reconcile_required 核对卡
    if (
      activeContinuation &&
      activeContinuation.phase === 'CONTINUATION_PHASE_RECONCILE_REQUIRED'
    ) {
      const targetChannel = resolveContinuationChannelLabel(
        activeContinuation.marker?.targetProviderId,
        activeContinuation.marker?.targetHarnessKind,
      );
      const defaultChannel = tChat('continuation.defaultChannel');
      const resolvedTargetChannel =
        targetChannel !== defaultChannel ? targetChannel : tChat('continuation.targetChannelFallback');
      const opId = activeContinuation.operationId;
      return {
        instanceKey: `reconcile-${opId}`,
        phase: 'reconcile_required',
        sourceChannelLabel,
        sourceModelLabel,
        targetChannelLabel: resolvedTargetChannel,
        targetModelLabel:
          activeContinuation.marker?.targetModelId || tChat('continuation.targetModelFallback'),
        targetRecipient: activeContinuation.marker?.targetRecipientLabel
          ? { displayLabel: activeContinuation.marker.targetRecipientLabel }
          : null,
        includedTurnCount:
          activeContinuation.marker?.includedTurnCount ?? committedTurnCount,
        errorText:
          errorState?.message ??
          (activeContinuation.errorMessage
            ? presentContinuationError(
                activeContinuation.errorCode,
                activeContinuation.errorMessage,
                'reconcile_required',
                opId,
                resolvedTargetChannel,
              ).message
            : null),
        technicalDetail: errorState?.technicalDetail ?? {
          ...(activeContinuation.errorCode &&
          activeContinuation.errorCode !== 'CONTINUATION_ERROR_CODE_UNSPECIFIED'
            ? { code: activeContinuation.errorCode }
            : {}),
          ...(opId ? { operationPrefix: opId.slice(0, 8) } : {}),
          stage: 'reconcile_required',
        },
        onCancel: () => {},
        onViewTargetHistory: onViewReconcileTargetHistory
          ? () => onViewReconcileTargetHistory(opId)
          : () => {
              onPushToast?.(tChat('continuation.errors.viewTargetHistoryToast'), 'info');
            },
        onAbandonReconcile: () => abandonReconcile(opId),
      };
    }

    return null;
  }, [
    abandonReconcile,
    activeContinuation,
    archived,
    cancelContinuation,
    committedTurnCount,
    errorState,
    estimatedSummaryTokens,
    generatedSummaryText,
    handleCommitFull,
    handleCommitSummary,
    handleGenerateSummary,
    handleLoadPreview,
    handleToggleHistoryAttachment,
    instanceSeq,
    onOpenSettings,
    onPushToast,
    onViewReconcileTargetHistory,
    phase,
    prepareResponse,
    previewHasMore,
    previewLoading,
    previewRecords,
    reconcileOpId,
    runPrepare,
    selectedAttachmentKeys,
    selectedTarget,
    sessionKey,
    sessionSummary?.harnessKind,
    sessionSummary?.modelId,
    sessionSummary?.providerId,
    summaryFitsTargetBudget,
    summaryProgress,
    summaryText,
  ]);

  return {
    continuationEnabled,
    pendingContinuationTarget,
    continuationDockProps,
    selectTarget,
    cancelContinuation,
    abandonReconcile,
  };
}

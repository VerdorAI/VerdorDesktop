/**
 * `[Renderer]` 会话列表、流式帧批处理合流、历史快照水合与审批裁决状态库。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0006`（§5.1 帧合并）、`design/0020`、`design/0038`、`design/0082`、
 * `design/0085`、`design/0094`、`incidents/0011`、`incidents/0015`、`incidents/0016` 与 `incidents/0017`：
 * - 通过 20ms 窗口的 `createRendererStreamBatcher` 合并高频流式事件，并在审批集合未变时执行
 *   copy-on-write 短路避免 50Hz 引用重建风暴（`incidents/0015`）；
 * - 维护仅缓存空闲稳态的复合键切会话 LRU（上限 6 条 / 单条 2 MiB / 总量 8 MiB，命中前校验 6 项字段，`incidents/0016`）；
 * - 限制 `resolvedApprovalNoticeIds` 有界容量（`<= 512`，`incidents/0017`），并分离暴露 `committedTurns` 与 `activeTurn`。
 */

import { startTransition } from 'react';
import { create } from 'zustand';
import {
  areSessionEditDiffsEqual,
  isSubSessionSummary,
  isTerminalNativeToolPhase,
  normalizePendingApproval,
  normalizeQuotaThresholdNotice,
  normalizeSessionEditDiff,
  normalizeSessionSummary,
  normalizeSessionTagDefinition,
  parseEditDiffUnixMsBigInt,
  turnAttachmentOutputToInput,
  type BatchDeleteTagDefinitionsResult,
  type BatchUpdateSessionTagsResult,
  type MergeTagDefinitionsResult,
  type PendingApproval__Output,
  type SessionEditDiffSummary__Output,
  type SessionSummary__Output,
  type SessionTagDefinition__Output,
  type StreamErrorEvent,
  type TurnAttachmentInput,
} from '@shared/types/index';
import type { DeliveryDraft } from '@/entities/timeline/session-delivery';
import {
  applySessionFrames,
  applyToolEditProgressCallback,
  compareSeq,
  createEmptySessionViewState,
  flattenTurns,
  hydrateSessionSnapshot,
  isOptimisticTurnId,
  makeOptimisticTurnId,
  mergePendingApprovals,
  mergeRefreshedSessionSnapshot,
  prependOlderSessionMessages,
  turnAttachmentInputsToTimelineAttachments,
  type SessionViewState,
  type TimelineAttachment,
  type TimelineItem,
  type TimelineTurn,
} from '@/entities/timeline/index';
import {
  beginConversationEntrance,
  cancelConversationEntrance,
  isRightSideStageMounted,
  registerDeferredRightSideAction,
} from '@/app/layout/conversationEntranceGate';
import {
  captureDeliveryGenieOrigin,
  markPendingGenieMessage,
  rememberDeliveryGenieOrigin,
} from '@/components/ui/magic-send-genie';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
} from '@/lib/asyncRender';
import { getActiveRendererLocale } from '@/i18n';
import { formatDaemonStatusNoticeMessage } from '@/lib/presentError';
import { recordRendererLog } from '@/lib/rendererLogBuffer';
import { getVerdorClient } from '@/platform/runtime';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  collectCandidatePendingQuestionToolIds,
  findPendingTurnAskQuestion,
  hasActiveLocalQuestionSuppression,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
} from '@/features/approval/askQuestion';
import {
  flushPendingDraftPersistence,
  hydrateDraftFromServer,
  sessionDraftKey,
} from '@/features/composer/composerDraft';
import {
  registerActiveSessionIdGetter,
  registerActiveSessionKeyGetter,
} from './activeSessionBridge';
import { isDeviceLive, useConnectionStore } from './connection.store';
import {
  beforeLeaveSession,
  buildSessionRightSideSanitizeContext,
  enterSessionOptimistic,
  flushPendingRightSidePersistence,
  getCachedSessionRightSide,
  handleSessionDeleted,
  hydrateSessionFromServer,
  resetCoordinatorForNode,
  resetCoordinatorForNodeSwitch,
} from './right-side-session.coordinator';
import {
  beginRecapSelection,
  cancelRecapSelection,
  refreshVisibleRecap,
} from './session-recap';
import { usePluginToolProgressStore } from './plugin-tool-progress.store';
import { useProjectStore } from './project.store';
import { useTerminalStore } from './terminal.store';
import { getSessionReadSeq, useUiStore } from './ui.store';
import { useUsageStore } from './usage.store';
import { useWorkspaceStore } from './workspace.store';
import {
  clearAllRecentlyDeletedSessions,
  clearSessionRecentlyDeleted,
  flushSessionBatcher,
  getOrCreateSessionBatcher,
  groupSessionsByProject,
  isSessionNotFoundError,
  isSessionRecentlyDeleted,
  markSessionRecentlyDeleted,
  resetSessionBatcherForTests,
  sortAggregatedSessionsByPriority,
} from './session/helpers';
import type {
  ActiveBootstrapHeader,
  AggregatedSessionEntry,
  BootstrapStepItem,
  BootstrapStepRuntimeStatus,
  OptimisticApprovalDismissSnapshot,
  ProjectSessionGroup,
  SessionBootstrapRecord,
  SessionStoreState,
  StreamGapNotice,
} from './session/types';

// ==============================
// 导出类型与纯辅助函数重导出
// ==============================

export type {
  ActiveBootstrapHeader,
  AggregatedSessionEntry,
  BootstrapStepItem,
  BootstrapStepRuntimeStatus,
  ProjectSessionGroup,
  SessionBootstrapRecord,
  SessionStoreState,
  StreamGapNotice,
};
export { runSessionBootstrapStream } from './session/bootstrap';
export {
  groupSessionsByProject,
  isSessionRecentlyDeleted,
  resetSessionBatcherForTests,
  sortAggregatedSessionsByPriority,
};

// ==============================
// 内部代次守卫与父子谱系辅助
// ==============================

let selectSessionGen = 0;
let historyWindowEpoch = 0;
const refreshSessionsGenByNode = new Map<string, number>();
const subSessionLoadGenByParent = new Map<string, number>();
const inFlightSubSessionLoadByParent = new Map<string, Promise<SessionSummary__Output[]>>();
const resolvedApprovalNoticeIds = new Set<string>();
const lastAppliedPhaseNoticeIdByScope = new Map<string, bigint>();
const lastPhaseWriteEpochByScope = new Map<string, number>();
const lastNoticeEpochByNode = new Map<string, string>();
let phaseWriteEpochCounter = 0;

/**
 * 标记当前活跃会话已真实附着并正在消费实时 `WatchSession` 流（绑定 `selectSessionGen` 世代）。
 * 与缓存视图或已断线的静态 `runtimeState.revision > 0` 严格区分，避免 Q-04 吞掉合法恢复通知。
 */
let liveWatchAttachedScope: {
  readonly nodeId: string;
  readonly sessionId: string;
  readonly gen: number;
} | null = null;

function parseRuntimeRevision(raw: string | number | undefined | null): bigint {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    return 0n;
  }
}

function parseNumericNoticeId(raw: string | number | undefined | null): bigint | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  try {
    const val = BigInt(trimmed);
    return val > 0n ? val : null;
  } catch {
    return null;
  }
}

function makePhaseNoticeScopeKey(nodeId: string | undefined, sessionId: string): string {
  const cleanNode = (nodeId ?? '').trim() || 'default';
  return `${cleanNode}::${sessionId.trim()}`;
}

function recordPhaseWriteEpoch(nodeId: string | undefined, sessionId: string): void {
  const cleanSid = sessionId.trim();
  if (!cleanSid) return;
  phaseWriteEpochCounter += 1;
  lastPhaseWriteEpochByScope.set(makePhaseNoticeScopeKey(nodeId, cleanSid), phaseWriteEpochCounter);
}

function clearPhaseTrackingForSession(sessionId: string, nodeId?: string): void {
  const cleanSid = sessionId.trim();
  if (!cleanSid) return;
  if (nodeId && nodeId.trim() && nodeId.trim() !== 'default') {
    const key = makePhaseNoticeScopeKey(nodeId, cleanSid);
    lastAppliedPhaseNoticeIdByScope.delete(key);
    lastPhaseWriteEpochByScope.delete(key);
    return;
  }
  const suffix = `::${cleanSid}`;
  for (const key of Array.from(lastAppliedPhaseNoticeIdByScope.keys())) {
    if (key.endsWith(suffix)) lastAppliedPhaseNoticeIdByScope.delete(key);
  }
  for (const key of Array.from(lastPhaseWriteEpochByScope.keys())) {
    if (key.endsWith(suffix)) lastPhaseWriteEpochByScope.delete(key);
  }
}

function clearPhaseNoticeWatermarksForNode(nodeId: string): void {
  const cleanNode = nodeId.trim() || 'default';
  const prefix = `${cleanNode}::`;
  for (const key of Array.from(lastAppliedPhaseNoticeIdByScope.keys())) {
    if (key.startsWith(prefix)) lastAppliedPhaseNoticeIdByScope.delete(key);
  }
}

function clearPhaseTrackingForNode(nodeId: string): void {
  const cleanNode = nodeId.trim() || 'default';
  const prefix = `${cleanNode}::`;
  clearPhaseNoticeWatermarksForNode(cleanNode);
  for (const key of Array.from(lastPhaseWriteEpochByScope.keys())) {
    if (key.startsWith(prefix)) lastPhaseWriteEpochByScope.delete(key);
  }
  lastNoticeEpochByNode.delete(cleanNode);
}

function isLiveWatchAttachedForSession(
  sessionId: string,
  nodeId: string | undefined,
): boolean {
  if (!liveWatchAttachedScope) return false;
  if (liveWatchAttachedScope.gen !== selectSessionGen) return false;
  if (liveWatchAttachedScope.sessionId !== sessionId) return false;
  const attachedNode = liveWatchAttachedScope.nodeId || 'default';
  const targetNode = (nodeId ?? '').trim() || 'default';
  if (attachedNode === targetNode) return true;
  return attachedNode === 'default' || targetNode === 'default';
}

function resolveFocusedOrDefaultNodeId(): string {
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.localDeviceId || 'default';
}

function getScopedSessionClient(nodeId?: string | null): VerdorClient {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean) as VerdorClient;
  }
  return client;
}

function resolveTargetNodeForSession(
  sessionId: string | null | undefined,
  explicitNodeId: string | null | undefined,
  state: Pick<SessionStoreState, 'nodeIdBySessionId' | 'activeSessionKey'>,
): string {
  const explicit = (explicitNodeId ?? '').trim();
  if (explicit) return explicit;
  const sid = (sessionId ?? '').trim();
  if (sid) {
    const indexed = state.nodeIdBySessionId[sid];
    if (indexed) return indexed;
    if (state.activeSessionKey?.sessionId === sid && state.activeSessionKey.nodeId) {
      return state.activeSessionKey.nodeId;
    }
  }
  return resolveFocusedOrDefaultNodeId();
}

function buildAggregatedEntries(
  sessionsByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  viewScope: 'all' | string,
  state: Pick<SessionStoreState, 'pendingApprovalBySession' | 'pendingDecisionBySession'>,
): AggregatedSessionEntry[] {
  const entries: AggregatedSessionEntry[] = [];
  const cleanScope = (viewScope || 'all').trim() || 'all';
  if (cleanScope !== 'all') {
    const list = sessionsByNode[cleanScope] ?? [];
    for (const session of list) {
      entries.push({ nodeId: cleanScope, session });
    }
  } else {
    const conn = useConnectionStore.getState();
    const hasDevices = conn.devices.length > 0;
    for (const [nodeId, list] of Object.entries(sessionsByNode)) {
      if (hasDevices && conn.devicesById[nodeId] && !isDeviceLive(conn.devicesById[nodeId])) {
        continue;
      }
      for (const session of list) {
        entries.push({ nodeId, session });
      }
    }
  }
  const ui = useUiStore.getState();
  return sortAggregatedSessionsByPriority(entries, {
    pendingApprovalBySession: state.pendingApprovalBySession,
    pendingDecisionBySession: state.pendingDecisionBySession,
    pinnedSessionIds: ui.pinnedSessionIds,
    sessionReadSeq: ui.sessionReadSeq,
  });
}

function projectTopLevelSessions(
  sessionsByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  viewScope: 'all' | string,
  state: Pick<SessionStoreState, 'pendingApprovalBySession' | 'pendingDecisionBySession'>,
): SessionSummary__Output[] {
  return buildAggregatedEntries(sessionsByNode, viewScope, state).map((item) => item.session);
}

function rebuildNodeIdIndex(
  sessionsByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  subSessionsByParentId: Readonly<Record<string, SessionSummary__Output[]>>,
  prevIndex: Readonly<Record<string, string>>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [nodeId, list] of Object.entries(sessionsByNode)) {
    for (const item of list) {
      next[item.sessionId] = nodeId;
    }
  }
  for (const [parentId, subs] of Object.entries(subSessionsByParentId)) {
    const parentNode = next[parentId] ?? prevIndex[parentId];
    if (!parentNode) continue;
    for (const sub of subs) {
      next[sub.sessionId] = parentNode;
    }
  }
  return next;
}

function mapSessionsInBuckets(
  prevByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  mapper: (session: SessionSummary__Output, nodeId: string) => SessionSummary__Output,
): Record<string, SessionSummary__Output[]> {
  let anyChanged = false;
  const nextByNode: Record<string, SessionSummary__Output[]> = {};
  for (const [nodeId, list] of Object.entries(prevByNode)) {
    let listChanged = false;
    const mapped = list.map((item) => {
      const nextItem = mapper(item, nodeId);
      if (nextItem !== item) listChanged = true;
      return nextItem;
    });
    if (listChanged) anyChanged = true;
    nextByNode[nodeId] = listChanged ? mapped : list;
  }
  return anyChanged ? nextByNode : (prevByNode as Record<string, SessionSummary__Output[]>);
}

/** 将已更新的单条会话摘要同步写回 `sessionsByNode` 对应节点分桶，保持与 `sessions` 严格同帧一致（零无谓重分配）。 */
function syncSessionSummaryInBuckets(
  prevByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  updated: SessionSummary__Output,
  nodeIdHint?: string | null,
): Record<string, SessionSummary__Output[]> {
  const hint = (nodeIdHint ?? '').trim();
  const hasHintBucket = Boolean(hint && hint !== 'default' && prevByNode[hint]);
  return mapSessionsInBuckets(prevByNode, (item, nid) => {
    if (item.sessionId !== updated.sessionId) return item;
    if (hasHintBucket && nid !== hint) return item;
    return updated;
  });
}

/**
 * 同时更新顶层 `sessions`（若当前 `viewScope` 包含该会话）与 `sessionsByNode` 对应分桶；
 * 即使单节点 `viewScope` 过滤导致 `prevSessions.findIndex(...) === -1`，后台节点分桶也绝不漏更。
 * 无变更时零数组分配、O(1) 定位目标节点分桶，彻底消除流式期全节点 `.map()` 扫描（P1-03）。
 */
function patchSessionSummaryInTopAndBuckets(
  prevSessions: SessionSummary__Output[],
  prevByNode: Record<string, SessionSummary__Output[]>,
  sessionId: string,
  nodeIdHint: string | null | undefined,
  computeNext: (cur: SessionSummary__Output) => SessionSummary__Output | null,
): {
  nextSessions: SessionSummary__Output[];
  nextSessionsByNode: Record<string, SessionSummary__Output[]>;
} {
  const hint = (nodeIdHint ?? '').trim();
  const hasHintBucket = Boolean(hint && hint !== 'default' && prevByNode[hint]);
  if (hasHintBucket) {
    const bucket = prevByNode[hint]!;
    const bucketIdx = bucket.findIndex((item) => item.sessionId === sessionId);
    if (bucketIdx < 0) {
      return { nextSessions: prevSessions, nextSessionsByNode: prevByNode };
    }
    const existing = bucket[bucketIdx]!;
    const candidate = computeNext(existing);
    if (!candidate || candidate === existing) {
      return { nextSessions: prevSessions, nextSessionsByNode: prevByNode };
    }
    const nextBucket = bucket.slice();
    nextBucket[bucketIdx] = candidate;
    let nextSessions = prevSessions;
    // 多节点同名 sessionId 严格隔离（Q-07）：仅当顶层列表对应槽位指向本节点对象（或全节点唯一）时才更新顶层投影。
    const topIdx = prevSessions.findIndex((item) => item === existing);
    const fallbackTopIdx =
      topIdx >= 0
        ? topIdx
        : Object.keys(prevByNode).length <= 1
          ? prevSessions.findIndex((item) => item.sessionId === sessionId)
          : -1;
    if (fallbackTopIdx >= 0) {
      nextSessions = prevSessions.slice();
      nextSessions[fallbackTopIdx] = candidate;
    }
    return {
      nextSessions,
      nextSessionsByNode: { ...prevByNode, [hint]: nextBucket },
    };
  }

  let nextSessions = prevSessions;
  const topIdx = prevSessions.findIndex((item) => item.sessionId === sessionId);
  let topOriginal: SessionSummary__Output | undefined;
  let topUpdated: SessionSummary__Output | null = null;
  if (topIdx >= 0) {
    topOriginal = prevSessions[topIdx];
    const candidate = computeNext(topOriginal);
    if (candidate && candidate !== topOriginal) {
      nextSessions = prevSessions.slice();
      nextSessions[topIdx] = candidate;
      topUpdated = candidate;
    }
  }

  let nextByNode: Record<string, SessionSummary__Output[]> | null = null;
  for (const [nid, list] of Object.entries(prevByNode)) {
    const idx = list.findIndex((item) => item.sessionId === sessionId);
    if (idx < 0) continue;
    const existing = list[idx]!;
    const candidate =
      existing === topOriginal ? topUpdated : computeNext(existing);
    if (!candidate || candidate === existing) continue;
    if (!nextByNode) {
      nextByNode = { ...prevByNode };
    }
    const nextList = list.slice();
    nextList[idx] = candidate;
    nextByNode[nid] = nextList;
  }
  return {
    nextSessions,
    nextSessionsByNode: nextByNode ?? prevByNode,
  };
}

function isFocusedTagNode(targetNodeId: string): boolean {
  const cleanTarget = targetNodeId.trim() || 'default';
  const focused = resolveFocusedOrDefaultNodeId();
  return cleanTarget === focused;
}

function doesSessionBelongToNode(
  sessionId: string,
  targetNodeId: string,
  state: Pick<SessionStoreState, 'nodeIdBySessionId' | 'sessionsByNode' | 'activeSessionKey'>,
): boolean {
  const cleanTarget = targetNodeId.trim() || 'default';
  const owner =
    state.nodeIdBySessionId[sessionId] ||
    (state.activeSessionKey?.sessionId === sessionId ? state.activeSessionKey.nodeId : '') ||
    Object.entries(state.sessionsByNode).find(([, list]) =>
      list.some((item) => item.sessionId === sessionId),
    )?.[0] ||
    '';
  if (!owner || owner === 'default' || cleanTarget === 'default') {
    return Object.keys(state.sessionsByNode).length === 0 || cleanTarget === (owner || 'default');
  }
  return owner === cleanTarget;
}

function upsertSessionInBuckets(
  prevByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  nodeId: string,
  session: SessionSummary__Output,
): Record<string, SessionSummary__Output[]> {
  const existing = prevByNode[nodeId] ?? [];
  const nextList = [session, ...existing.filter((item) => item.sessionId !== session.sessionId)];
  return {
    ...prevByNode,
    [nodeId]: nextList,
  };
}

function removeSessionFromBuckets(
  prevByNode: Readonly<Record<string, SessionSummary__Output[]>>,
  sessionId: string,
  nodeId?: string,
): Record<string, SessionSummary__Output[]> {
  let anyChanged = false;
  const nextByNode: Record<string, SessionSummary__Output[]> = { ...prevByNode };
  const targetNodes = nodeId ? [nodeId] : Object.keys(prevByNode);
  for (const nid of targetNodes) {
    const list = prevByNode[nid];
    if (!list) continue;
    const filtered = list.filter((item) => item.sessionId !== sessionId);
    if (filtered.length !== list.length) {
      nextByNode[nid] = filtered;
      anyChanged = true;
    }
  }
  return anyChanged ? nextByNode : (prevByNode as Record<string, SessionSummary__Output[]>);
}

function isFrameForActiveNode(
  frameNodeId: string | undefined,
  activeKey: SessionStoreState['activeSessionKey'],
): boolean {
  const incoming = (frameNodeId ?? '').trim();
  if (!incoming || !activeKey?.nodeId || activeKey.nodeId === 'default') return true;
  return incoming === activeKey.nodeId;
}

/**
 * 列表刷新单飞协调器：按 `(workspaceRoot, projectId)` 作用域合并并发与高频事件触发的 `refreshSessions`，
 * 避免生命周期通知风暴重复触发昂贵的 `ListSessions` RPC。
 */
const DEFAULT_LIST_SESSIONS_LIMIT = 200;
/** 左侧边栏会话列表按页真分页懒加载的单页条数（首屏轻快，触底续载自动突破旧版 200 条上限）。 */
export const SESSION_LIST_PAGE_SIZE = 50;
/** 后台事件触发 `refreshSessions` 时单次重刷前段的最大窗口条数（已翻页超过此窗口时保留尾部已载入老对话）。 */
const SESSION_LIST_REFRESH_MAX_WINDOW = 200;
/** 侧边栏存在未载入历史页时，服务端远端检索单节点最大返回条数。 */
const SESSION_REMOTE_SEARCH_LIMIT = 100;
/** 单页恰好全被子会话占满时的最大连续顺延补翻次数。 */
const MAX_CONSECUTIVE_SUBSESSION_SKIP_PAGES = 3;
const REFRESH_COALESCE_MS = 120;
const REFRESH_FAILURE_BACKOFF_MS = [300, 800, 1500] as const;

interface ScopedRefreshFlight {
  promise: Promise<SessionSummary__Output[]>;
  dirty: boolean;
}

const inFlightRefreshByScope = new Map<string, ScopedRefreshFlight>();
const scheduledRefreshTimerByScope = new Map<string, ReturnType<typeof setTimeout>>();
const consecutiveRefreshFailuresByScope = new Map<string, number>();
/** 按节点追踪顺序分页已消费的 SQL 偏移水位（不受搜索补充结果干扰）。 */
const loadedOffsetByNode = new Map<string, number>();
/** 按节点单飞追踪在途的触底续载请求。 */
const inFlightLoadMoreByNode = new Map<string, Promise<SessionSummary__Output[]>>();
let remoteSearchGen = 0;
let tagNoticeRefreshTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleTagNoticeRefresh(callback: () => void): void {
  if (tagNoticeRefreshTimer) clearTimeout(tagNoticeRefreshTimer);
  tagNoticeRefreshTimer = setTimeout(() => {
    tagNoticeRefreshTimer = null;
    callback();
  }, 180);
}

function clearRefreshCoordinators(): void {
  inFlightRefreshByScope.clear();
  for (const timer of scheduledRefreshTimerByScope.values()) {
    clearTimeout(timer);
  }
  scheduledRefreshTimerByScope.clear();
  consecutiveRefreshFailuresByScope.clear();
  loadedOffsetByNode.clear();
  inFlightLoadMoreByNode.clear();
  remoteSearchGen += 1;
  inFlightSubSessionLoadByParent.clear();
  if (tagNoticeRefreshTimer) {
    clearTimeout(tagNoticeRefreshTimer);
    tagNoticeRefreshTimer = null;
  }
}

function addApprovalIdToMap(
  prevIds: Readonly<Record<string, string[]>>,
  targets: readonly string[],
  approvalId: string,
): Record<string, string[]> {
  if (!approvalId || targets.length === 0) return { ...prevIds };
  let changed = false;
  const nextIds: Record<string, string[]> = { ...prevIds };
  for (const targetId of targets) {
    if (!targetId) continue;
    const existing = nextIds[targetId] ?? [];
    if (!existing.includes(approvalId)) {
      nextIds[targetId] = [...existing, approvalId];
      changed = true;
    }
  }
  return changed ? nextIds : (prevIds as Record<string, string[]>);
}

function removeApprovalIdFromMap(
  prevIds: Readonly<Record<string, string[]>>,
  approvalId: string,
): { nextIds: Record<string, string[]>; changed: boolean } {
  if (!approvalId) {
    return { nextIds: prevIds as Record<string, string[]>, changed: false };
  }
  let changed = false;
  const nextIds: Record<string, string[]> = { ...prevIds };
  for (const [sid, list] of Object.entries(prevIds)) {
    if (!list.includes(approvalId)) continue;
    nextIds[sid] = list.filter((id) => id !== approvalId);
    changed = true;
  }
  return { nextIds: changed ? nextIds : (prevIds as Record<string, string[]>), changed };
}

const deliveryLocalPayloadBySession = new Map<string, Map<string, DeliveryDraft>>();

interface OptimisticDecisionSnapshot {
  readonly prevPendingDecision: boolean;
  readonly prevSessionWaitingForDecision: boolean;
  readonly prevRuntimeWaitingForDecision: boolean;
  readonly prevRuntimeWaitingDecisionTurnId: string;
  readonly prevRuntimeStateRevision: string;
}

interface OptimisticWaitingAsyncSnapshot {
  readonly prevActiveTurn: TimelineTurn;
  readonly prevActiveTurnId: string;
  readonly prevTurnStatus: SessionSummary__Output['turnStatus'];
  readonly prevForegroundPhase: SessionSummary__Output['foregroundPhase'];
  readonly prevRuntimeState: SessionViewState['runtimeState'];
  readonly prevRuntimeStateRevision: string;
  readonly prevLastMainActivityUnixMs?: number;
  readonly prevLastMainActivityKind?: SessionViewState['lastMainActivityKind'];
  readonly prevTurnDispatchedAsyncWaiter?: boolean;
}

interface PendingOptimisticUserTurn {
  readonly sessionId: string;
  readonly turnId: string;
  readonly clientCmdId: string;
  readonly prompt: string;
  readonly mentions?: readonly string[];
  readonly attachments?: readonly TimelineAttachment[];
  readonly startedUnixMs: number;
  readonly decisionSnapshot?: OptimisticDecisionSnapshot;
  readonly waitingAsyncSnapshot?: OptimisticWaitingAsyncSnapshot;
}

/**
 * 尚未被服务端权威帧或快照接管的本地异步乐观发送记录（按 sessionId 索引）。
 * 用于在切换会话往返、新建会话首帧快照尚未落盘或断流快照刷新期间，无缝保全用户刚发出的乐观气泡。
 */
const pendingOptimisticTurnsBySession = new Map<string, PendingOptimisticUserTurn>();

interface OptimisticallyDismissedApprovalEntry {
  readonly sessionId: string;
  readonly originSessionId: string;
  readonly approvalId: string;
  readonly toolCallId: string;
  readonly turnId: string;
  readonly isAskQuestion: boolean;
}

/**
 * 已在前端 0ms 乐观隐藏、等待后台 `ResolveApproval` 落盘收敛的阻塞式待审批记录（按全局唯一 `approvalId` 索引）。
 * 防止并发到达的快照刷新、父子会话汇聚通知或 `watchAttached` 在 `approvalResolved` 帧抵达前将该审批重新闪现，
 * 同时追踪其 `toolCallId`（缺省时降级绑定具体 `turnId` 作用域）以阻止同轮 `tool_call` 降级复活为非阻塞问答卡。
 */
const optimisticallyDismissedApprovalsById = new Map<string, OptimisticallyDismissedApprovalEntry>();

function resolveDismissedQuestionToken(entry: OptimisticallyDismissedApprovalEntry): string {
  if (entry.toolCallId) return entry.toolCallId;
  if (entry.turnId) return `__ask_question_dismissed_turn__:${entry.turnId}`;
  return '__ask_question_dismissed__';
}

function markApprovalOptimisticallyDismissed(
  sessionId: string,
  approval: PendingApproval__Output,
): void {
  const sid = sessionId.trim();
  const aid = approval.approvalId.trim();
  if (!sid || !aid) return;
  optimisticallyDismissedApprovalsById.set(aid, {
    sessionId: sid,
    originSessionId: (approval.originSessionId || '').trim(),
    approvalId: aid,
    toolCallId: (approval.toolCallId || '').trim(),
    turnId: (approval.turnId || '').trim(),
    isAskQuestion: isAskUserQuestionToolName(approval.toolName),
  });
}

function unmarkApprovalOptimisticallyDismissed(approvalId: string): boolean {
  const aid = approvalId.trim();
  if (!aid) return false;
  return optimisticallyDismissedApprovalsById.delete(aid);
}

function clearOptimisticallyDismissedApprovalsForSession(sessionId: string): boolean {
  const sid = sessionId.trim();
  if (!sid) return false;
  let removed = false;
  for (const [aid, entry] of optimisticallyDismissedApprovalsById) {
    if (entry.sessionId === sid || entry.originSessionId === sid) {
      optimisticallyDismissedApprovalsById.delete(aid);
      removed = true;
    }
  }
  return removed;
}

function pruneOptimisticallyDismissedApprovalsFromSnapshot(
  sessionId: string,
  serverApprovals: readonly PendingApproval__Output[],
  _view: SessionViewState,
): boolean {
  const sid = sessionId.trim();
  if (!sid || optimisticallyDismissedApprovalsById.size === 0) return false;
  const serverIds = new Set(serverApprovals.map((item) => item.approvalId));
  let pruned = false;
  for (const [aid, entry] of optimisticallyDismissedApprovalsById) {
    if (entry.sessionId !== sid && entry.originSessionId !== sid) continue;
    if (serverIds.has(aid)) continue;
    // 服务端权威快照已不再包含该 pendingApproval，说明审批已由服务端收敛（即便同轮仍在 RUNNING 继续执行），
    // 立即清理乐观隐藏占位，杜绝切会话回流后脏残留封杀后续 AskQuestion。
    optimisticallyDismissedApprovalsById.delete(aid);
    pruned = true;
  }
  return pruned;
}

function isApprovalOptimisticallyDismissed(approvalId: string): boolean {
  const aid = approvalId.trim();
  return Boolean(aid && optimisticallyDismissedApprovalsById.has(aid));
}

function filterOutOptimisticallyDismissedApprovals(
  _sessionId: string,
  approvals: readonly PendingApproval__Output[],
): PendingApproval__Output[] {
  if (optimisticallyDismissedApprovalsById.size === 0 || approvals.length === 0) {
    return approvals as PendingApproval__Output[];
  }
  let changed = false;
  const filtered: PendingApproval__Output[] = [];
  for (const item of approvals) {
    if (optimisticallyDismissedApprovalsById.has(item.approvalId)) {
      changed = true;
    } else {
      filtered.push(item);
    }
  }
  return changed ? filtered : (approvals as PendingApproval__Output[]);
}

function collectDismissedQuestionToolIds(sessionId: string): Set<string> | undefined {
  const sid = sessionId.trim();
  if (!sid || optimisticallyDismissedApprovalsById.size === 0) return undefined;
  let result: Set<string> | undefined;
  for (const entry of optimisticallyDismissedApprovalsById.values()) {
    if (!entry.isAskQuestion) continue;
    if (entry.sessionId !== sid && entry.originSessionId !== sid) continue;
    if (!result) result = new Set<string>();
    result.add(resolveDismissedQuestionToken(entry));
  }
  return result;
}

function buildDismissedQuestionToolIdsRecord(): Record<string, readonly string[]> {
  if (optimisticallyDismissedApprovalsById.size === 0) return {};
  const map = new Map<string, Set<string>>();
  for (const entry of optimisticallyDismissedApprovalsById.values()) {
    if (!entry.isAskQuestion) continue;
    const token = resolveDismissedQuestionToken(entry);
    for (const sid of [entry.sessionId, entry.originSessionId]) {
      if (!sid) continue;
      let set = map.get(sid);
      if (!set) {
        set = new Set<string>();
        map.set(sid, set);
      }
      set.add(token);
    }
  }
  const record: Record<string, readonly string[]> = {};
  for (const [sid, set] of map) {
    record[sid] = Array.from(set);
  }
  return record;
}

function parseRuntimeRevisionBigInt(rev?: string | null): bigint {
  const raw = (rev ?? '').trim();
  if (!raw) return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

function hasNewerRuntimeStateRevision(
  currentRevision: string | undefined,
  baselineRevision: string | undefined,
): boolean {
  return parseRuntimeRevisionBigInt(currentRevision) > parseRuntimeRevisionBigInt(baselineRevision);
}

/**
 * 清除视图中的决策等待态（`view.session.waitingForDecision` 与 `view.runtimeState.waitingForDecision` / `waitingDecisionTurnId`），
 * 严守 `runtimeState.revision` 不递增，确保 Daemon 后续推送的权威 `runtimeStateChanged` 无条件覆盖生效。
 */
function clearDecisionWaitingInView(view: SessionViewState): SessionViewState {
  const nextSession =
    view.session && view.session.waitingForDecision
      ? { ...view.session, waitingForDecision: false }
      : view.session;
  const nextRuntimeState =
    view.runtimeState &&
    (view.runtimeState.waitingForDecision || Boolean(view.runtimeState.waitingDecisionTurnId))
      ? {
          ...view.runtimeState,
          waitingForDecision: false,
          waitingDecisionTurnId: '',
        }
      : view.runtimeState;
  if (nextSession === view.session && nextRuntimeState === view.runtimeState) {
    return view;
  }
  return {
    ...view,
    ...(nextSession !== view.session ? { session: nextSession } : {}),
    ...(nextRuntimeState !== view.runtimeState ? { runtimeState: nextRuntimeState } : {}),
  };
}

function findCommittedUserTurnMatch(
  view: SessionViewState,
  pending: PendingOptimisticUserTurn,
): boolean {
  const matchesItem = (item: TimelineItem): boolean =>
    item.kind === 'user' &&
    item.optimistic !== true &&
    ((Boolean(pending.clientCmdId) && item.clientCmdId === pending.clientCmdId) ||
      (!isOptimisticTurnId(pending.turnId) && item.turnId === pending.turnId));
  if (view.activeTurn?.items.some(matchesItem)) return true;
  return view.committedTurns.some(
    (turn) =>
      (!isOptimisticTurnId(pending.turnId) && turn.turnId === pending.turnId) ||
      turn.items.some(matchesItem),
  );
}

function mergePendingOptimisticTurnIntoView(
  sessionId: string,
  baseView: SessionViewState,
): SessionViewState {
  const pending = pendingOptimisticTurnsBySession.get(sessionId);
  if (!pending) return baseView;

  if (findCommittedUserTurnMatch(baseView, pending)) {
    pendingOptimisticTurnsBySession.delete(sessionId);
    return baseView;
  }

  if (
    baseView.activeTurn?.items.some(
      (item) =>
        item.kind === 'user' &&
        item.optimistic === true &&
        item.clientCmdId === pending.clientCmdId,
    )
  ) {
    return baseView;
  }

  // 兼容未透传 clientCmdId 的旧快照：若快照中已存在真实运行中的用户回合或近期已落盘终结回合且原文一致，直接收敛，
  // 防止切换回已结束会话时注入过期乐观占位轮导致侧栏瞬间闪现「进行中」。
  const trimmedPendingPrompt = pending.prompt.trim();
  if (
    baseView.activeTurn &&
    !isOptimisticTurnId(baseView.activeTurn.turnId) &&
    baseView.activeTurn.items.some(
      (item) =>
        item.kind === 'user' &&
        item.optimistic !== true &&
        item.text.trim() === trimmedPendingPrompt,
    )
  ) {
    pendingOptimisticTurnsBySession.delete(sessionId);
    return baseView;
  }
  const lastCommittedTurn = baseView.committedTurns[baseView.committedTurns.length - 1];
  if (
    lastCommittedTurn &&
    lastCommittedTurn.startedUnixMs >= pending.startedUnixMs - 5_000 &&
    lastCommittedTurn.items.some(
      (item) =>
        item.kind === 'user' &&
        item.optimistic !== true &&
        item.text.trim() === trimmedPendingPrompt,
    )
  ) {
    pendingOptimisticTurnsBySession.delete(sessionId);
    return baseView;
  }

  // 若服务端快照的远端队列已收录该幂等命令（说明 Daemon 将其判入排队/插入），不应再伪造主气泡。
  if (
    baseView.remoteQueue.steeringIds?.includes(pending.clientCmdId) ||
    baseView.remoteQueue.followUpIds?.includes(pending.clientCmdId) ||
    baseView.remoteQueue.issues?.some((issue) => issue.deliveryId === pending.clientCmdId)
  ) {
    pendingOptimisticTurnsBySession.delete(sessionId);
    return baseView;
  }

  const optimisticTurn: TimelineTurn = {
    turnId: pending.turnId,
    status: 'running',
    startedUnixMs: pending.startedUnixMs,
    items: [
      {
        id: `optimistic-${pending.clientCmdId}`,
        kind: 'user',
        turnId: pending.turnId,
        text: pending.prompt,
        clientCmdId: pending.clientCmdId,
        optimistic: true,
        ...(pending.mentions && pending.mentions.length > 0
          ? { mentions: [...pending.mentions] }
          : {}),
        ...(pending.attachments && pending.attachments.length > 0
          ? { attachments: [...pending.attachments] }
          : {}),
        timestampUnixMs: pending.startedUnixMs,
      },
    ],
  };
  const committedTurns = baseView.activeTurn
    ? [...baseView.committedTurns, { ...baseView.activeTurn, status: 'completed' as const }]
    : baseView.committedTurns;
  const nextSession = baseView.session
    ? {
        ...baseView.session,
        activeTurnId: pending.turnId,
        turnStatus: 'TURN_STATUS_RUNNING' as const,
        redoCount: 0,
        waitingForDecision: false,
      }
    : baseView.session;
  return clearDecisionWaitingInView({
    ...baseView,
    committedTurns,
    activeTurn: optimisticTurn,
    items: flattenTurns(committedTurns, optimisticTurn),
    activeTurnId: pending.turnId,
    turnStatus: 'TURN_STATUS_RUNNING',
    lastFrameReceivedUnixMs: Math.max(baseView.lastFrameReceivedUnixMs ?? 0, pending.startedUnixMs),
    ...(nextSession !== baseView.session ? { session: nextSession } : {}),
  });
}

function saveDeliveryLocalPayload(
  sessionId: string,
  id: string,
  draft: {
    readonly text: string;
    readonly markup?: string;
    readonly attachments?: readonly TurnAttachmentInput[];
    readonly inFlightLocal?: boolean;
  },
): DeliveryDraft {
  let map = deliveryLocalPayloadBySession.get(sessionId);
  if (!map) {
    map = new Map();
    deliveryLocalPayloadBySession.set(sessionId, map);
  }
  const existing = map.get(id);
  const markup = draft.markup !== undefined ? draft.markup : existing?.markup;
  const attachments = draft.attachments?.length ? draft.attachments : existing?.attachments;
  const inFlightLocal =
    draft.inFlightLocal !== undefined ? draft.inFlightLocal : existing?.inFlightLocal;
  const next: DeliveryDraft = {
    ...existing,
    text: draft.text,
    ...(markup !== undefined ? { markup } : {}),
    ...(attachments?.length ? { attachments } : {}),
    ...(inFlightLocal ? { inFlightLocal: true } : {}),
  };
  map.set(id, next);
  return next;
}

function getDeliveryLocalPayload(sessionId: string, id: string): DeliveryDraft | undefined {
  return deliveryLocalPayloadBySession.get(sessionId)?.get(id);
}

function deleteDeliveryLocalPayload(sessionId: string, id: string): void {
  const map = deliveryLocalPayloadBySession.get(sessionId);
  if (!map) return;
  map.delete(id);
  if (map.size === 0) {
    deliveryLocalPayloadBySession.delete(sessionId);
  }
}

function clearSessionDeliveryLocalPayloads(sessionId: string): void {
  deliveryLocalPayloadBySession.delete(sessionId);
}

function seedDeliveryDraftsForSession(
  sessionId: string,
  liveDrafts?: ReadonlyMap<string, DeliveryDraft>,
): ReadonlyMap<string, DeliveryDraft> | undefined {
  const cached = deliveryLocalPayloadBySession.get(sessionId);
  if ((!cached || cached.size === 0) && (!liveDrafts || liveDrafts.size === 0)) {
    return undefined;
  }
  const merged = new Map<string, DeliveryDraft>();
  if (cached) {
    for (const [id, entry] of cached) {
      merged.set(id, entry);
    }
  }
  if (liveDrafts) {
    for (const [id, entry] of liveDrafts) {
      const prev = merged.get(id);
      if (!prev) {
        merged.set(id, entry);
      } else {
        const markup = entry.markup ?? prev.markup;
        const attachments = entry.attachments?.length ? entry.attachments : prev.attachments;
        merged.set(id, {
          ...entry,
          ...(markup !== undefined ? { markup } : {}),
          ...(attachments?.length ? { attachments } : {}),
          ...(entry.inFlightLocal || prev.inFlightLocal ? { inFlightLocal: true } : {}),
        });
      }
    }
  }
  return merged;
}

function reconcileSessionDeliveryLocalPayloads(
  sessionId: string,
  queue: SessionViewState['remoteQueue'] | undefined,
  finalDrafts: ReadonlyMap<string, DeliveryDraft> | undefined,
): void {
  const map = deliveryLocalPayloadBySession.get(sessionId);
  if (!map || map.size === 0 || !queue) return;
  if (queue.deliveryState === 'cleared') {
    deliveryLocalPayloadBySession.delete(sessionId);
    return;
  }
  const terminalState =
    queue.deliveryState === 'accepted' ||
    queue.deliveryState === 'acknowledged' ||
    queue.deliveryState === 'withdrawn';
  if (terminalState && queue.deliveryId) {
    map.delete(queue.deliveryId);
  }
  const confirmedIds = new Set<string>([
    ...(queue.steeringIds ?? []),
    ...(queue.followUpIds ?? []),
    ...(queue.issues ?? []).map((item) => item.deliveryId),
  ]);
  for (const id of confirmedIds) {
    const entry = map.get(id);
    if (entry?.inFlightLocal) {
      const { inFlightLocal: _cleared, ...rest } = entry;
      map.set(id, rest);
    }
  }
  if (queue.issuesComplete) {
    for (const [id, entry] of [...map]) {
      if (entry.inFlightLocal) continue;
      if (!finalDrafts?.has(id)) {
        map.delete(id);
      }
    }
  }
  if (map.size === 0) {
    deliveryLocalPayloadBySession.delete(sessionId);
  }
}

const MAX_CACHED_SESSION_VIEWS = 6;
const MAX_SINGLE_CACHED_SESSION_VIEW_CHARS = 2 * 1024 * 1024;
const MAX_TOTAL_CACHED_SESSION_VIEW_CHARS = 8 * 1024 * 1024;

interface CachedSessionViewEntry {
  readonly view: SessionViewState;
  readonly estimatedChars: number;
  readonly locale: string;
}

const sessionViewLruCache = new Map<string, CachedSessionViewEntry>();
let totalCachedSessionViewChars = 0;

function makeSessionViewCacheKey(nodeId: string | null | undefined, sessionId: string): string {
  const cleanNode = (nodeId ?? '').trim() || 'default';
  return `${cleanNode}::${sessionId.trim()}`;
}

function resolveEffectiveForegroundPhase(
  view: Pick<SessionViewState, 'runtimeState' | 'session'>,
): SessionSummary__Output['foregroundPhase'] | undefined {
  const runtimePhase = view.runtimeState?.foregroundPhase;
  if (runtimePhase && runtimePhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED') {
    return runtimePhase;
  }
  return view.session?.foregroundPhase;
}

function normalizeForegroundPhaseForCompare(
  phase: SessionSummary__Output['foregroundPhase'] | undefined,
): string {
  if (
    !phase ||
    phase === 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' ||
    phase === 'SESSION_FOREGROUND_PHASE_IDLE'
  ) {
    return 'SESSION_FOREGROUND_PHASE_UNSPECIFIED';
  }
  return phase;
}

function estimateSessionViewChars(view: SessionViewState): number {
  let total = 0;
  const addText = (value: string | undefined): boolean => {
    if (!value) return false;
    total += value.length;
    return total > MAX_SINGLE_CACHED_SESSION_VIEW_CHARS;
  };
  for (const turn of view.committedTurns) {
    for (const item of turn.items) {
      if (item.kind === 'tool_call') {
        if (addText(item.inputJson) || addText(item.output)) return total;
      } else if ('text' in item && typeof item.text === 'string') {
        if (addText(item.text)) return total;
      }
    }
  }
  for (const sub of view.externalSubagents) {
    if (addText(sub.latestText)) return total;
    for (const item of sub.items) {
      if (item.kind === 'tool_call') {
        if (addText(item.inputJson) || addText(item.output)) return total;
      } else if ('text' in item && typeof item.text === 'string') {
        if (addText(item.text)) return total;
      }
    }
  }
  return total;
}

function canCacheSessionView(view: SessionViewState): boolean {
  return Boolean(
    view.session &&
      view.activeTurn === null &&
      view.turnStatus !== 'TURN_STATUS_RUNNING' &&
      view.session.turnStatus !== 'TURN_STATUS_RUNNING' &&
      view.pendingApprovals.length === 0 &&
      !view.runtimeState?.waitingForDecision &&
      !view.session.waitingForDecision &&
      !isViewWaitingForDecision(view) &&
      !view.externalSubagents.some(
        (s) => s.state === 'running' || s.state === 'requires_action',
      ) &&
      normalizeForegroundPhaseForCompare(resolveEffectiveForegroundPhase(view)) ===
        'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
  );
}

function deleteSessionViewCacheEntry(cacheKey: string): void {
  const existing = sessionViewLruCache.get(cacheKey);
  if (!existing) return;
  sessionViewLruCache.delete(cacheKey);
  totalCachedSessionViewChars = Math.max(0, totalCachedSessionViewChars - existing.estimatedChars);
}

/**
 * 精确淘汰指定会话的空闲态切会话 LRU 视图缓存（供删除、归档、回滚、重做与远端变更通知调用）。
 *
 * @remarks
 * 传入 `cleanNode === 'default'` 或缺省时按后缀 `::${sid}` 清理全部节点前缀；
 * 传入具体 `daemonId` 时同步清理 `${cleanNode}::${sid}` 与 `default::${sid}`，彻底消除冷启动键前缀错位漏驱逐。
 */
export function evictCachedSessionView(
  sessionId: string | null | undefined,
  nodeId?: string | null,
): void {
  const sid = (sessionId ?? '').trim();
  if (!sid) return;
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode && cleanNode !== 'default') {
    deleteSessionViewCacheEntry(makeSessionViewCacheKey(cleanNode, sid));
    deleteSessionViewCacheEntry(makeSessionViewCacheKey('default', sid));
    return;
  }
  const suffix = `::${sid}`;
  for (const key of [...sessionViewLruCache.keys()]) {
    if (key.endsWith(suffix)) {
      deleteSessionViewCacheEntry(key);
    }
  }
}

function evictCachedSessionViewsForNode(nodeId: string | null | undefined): void {
  const cleanNode = (nodeId ?? '').trim();
  if (!cleanNode) return;
  const prefix = `${cleanNode}::`;
  for (const key of [...sessionViewLruCache.keys()]) {
    if (key.startsWith(prefix)) {
      deleteSessionViewCacheEntry(key);
    }
  }
}

function clearCachedSessionViews(): void {
  sessionViewLruCache.clear();
  totalCachedSessionViewChars = 0;
}

/**
 * 原地同步更新空闲切会话 LRU 缓存中命中条目的 `view.session.editDiff`，
 * 避免轻量 `edit_diff_changed` 驱逐缓存，同时保证切回该会话时即时呈现最新差异汇总（`design/0098 §6.2`）。
 */
function patchCachedSessionViewEditDiff(
  sessionId: string,
  nodeId: string | null | undefined,
  computeNext: (cur: SessionSummary__Output) => SessionSummary__Output | null,
): void {
  const cleanSid = sessionId.trim();
  if (!cleanSid) return;
  const cleanNode = (nodeId ?? '').trim();
  const applyKey = (cacheKey: string) => {
    const entry = sessionViewLruCache.get(cacheKey);
    if (!entry?.view.session || entry.view.session.sessionId !== cleanSid) return;
    const nextSession = computeNext(entry.view.session);
    if (!nextSession || nextSession === entry.view.session) return;
    sessionViewLruCache.set(cacheKey, {
      ...entry,
      view: {
        ...entry.view,
        session: nextSession,
      },
    });
  };
  if (cleanNode && cleanNode !== 'default') {
    applyKey(makeSessionViewCacheKey(cleanNode, cleanSid));
    applyKey(makeSessionViewCacheKey('default', cleanSid));
    return;
  }
  const suffix = `::${cleanSid}`;
  for (const key of sessionViewLruCache.keys()) {
    if (key.endsWith(suffix)) {
      applyKey(key);
    }
  }
}

function cacheSessionView(
  nodeId: string | null | undefined,
  sessionId: string | null | undefined,
  view: SessionViewState,
): void {
  const sid = (sessionId ?? '').trim();
  if (!sid || view.session?.sessionId !== sid) return;
  const cacheKey = makeSessionViewCacheKey(nodeId, sid);
  if (!canCacheSessionView(view)) {
    deleteSessionViewCacheEntry(cacheKey);
    return;
  }
  const estimatedChars = estimateSessionViewChars(view);
  if (estimatedChars > MAX_SINGLE_CACHED_SESSION_VIEW_CHARS) {
    deleteSessionViewCacheEntry(cacheKey);
    return;
  }
  deleteSessionViewCacheEntry(cacheKey);
  sessionViewLruCache.set(cacheKey, {
    view,
    estimatedChars,
    locale: getActiveRendererLocale(),
  });
  totalCachedSessionViewChars += estimatedChars;
  while (
    sessionViewLruCache.size > MAX_CACHED_SESSION_VIEWS ||
    totalCachedSessionViewChars > MAX_TOTAL_CACHED_SESSION_VIEW_CHARS
  ) {
    const oldestKey = sessionViewLruCache.keys().next().value;
    if (!oldestKey || oldestKey === cacheKey) break;
    deleteSessionViewCacheEntry(oldestKey);
  }
}

function getValidatedCachedSessionView(
  nodeId: string | null | undefined,
  sessionId: string | null | undefined,
  knownSummary: SessionSummary__Output | null,
): SessionViewState | null {
  const sid = (sessionId ?? '').trim();
  if (!sid || !knownSummary) return null;
  const cacheKey = makeSessionViewCacheKey(nodeId, sid);
  const entry = sessionViewLruCache.get(cacheKey);
  if (!entry) return null;
  const cached = entry.view;
  const isFreshAndIdle =
    entry.locale === getActiveRendererLocale() &&
    canCacheSessionView(cached) &&
    cached.latestSeq === knownSummary.latestSeq &&
    cached.turnStatus === knownSummary.turnStatus &&
    normalizeForegroundPhaseForCompare(resolveEffectiveForegroundPhase(cached)) ===
      normalizeForegroundPhaseForCompare(knownSummary.foregroundPhase) &&
    (cached.session?.archivedUnixMs ?? '') === (knownSummary.archivedUnixMs ?? '') &&
    (cached.session?.undoCount ?? 0) === (knownSummary.undoCount ?? 0) &&
    (cached.session?.redoCount ?? 0) === (knownSummary.redoCount ?? 0);
  if (!isFreshAndIdle) {
    deleteSessionViewCacheEntry(cacheKey);
    return null;
  }
  const mergedSession = mergeSessionSummaryMonotonic(cached.session ?? undefined, knownSummary);
  const refreshedSession =
    cached.session?.harnessCapabilities && !mergedSession.harnessCapabilities
      ? { ...mergedSession, harnessCapabilities: cached.session.harnessCapabilities }
      : mergedSession;
  const freshSummaryCaps = knownSummary.harnessCapabilities ?? null;
  const cachedViewCaps = cached.capabilities ?? cached.session?.harnessCapabilities ?? null;
  const mergedViewCaps =
    freshSummaryCaps &&
    cachedViewCaps?.promptImageCapability &&
    cachedViewCaps.promptImageCapability !== 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED' &&
    freshSummaryCaps.promptImageCapability === 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED'
      ? { ...freshSummaryCaps, promptImageCapability: cachedViewCaps.promptImageCapability }
      : freshSummaryCaps;
  const cachedCapsChanged = Boolean(
    mergedViewCaps &&
      (!cachedViewCaps ||
        mergedViewCaps.supportsSteer !== cachedViewCaps.supportsSteer ||
        mergedViewCaps.steerCapability !== cachedViewCaps.steerCapability ||
        mergedViewCaps.daemonFollowUp !== cachedViewCaps.daemonFollowUp ||
        mergedViewCaps.supportsFollowUp !== cachedViewCaps.supportsFollowUp ||
        mergedViewCaps.supportsQueueControl !== cachedViewCaps.supportsQueueControl ||
        mergedViewCaps.promptImageCapability !== cachedViewCaps.promptImageCapability ||
        mergedViewCaps.supportsConversationRollback !==
          cachedViewCaps.supportsConversationRollback ||
        mergedViewCaps.supportsSessionFork !== cachedViewCaps.supportsSessionFork),
  );
  const refreshedView =
    refreshedSession === cached.session && !cachedCapsChanged
      ? cached
      : {
          ...cached,
          session:
            cachedCapsChanged && mergedViewCaps
              ? { ...refreshedSession, harnessCapabilities: mergedViewCaps }
              : refreshedSession,
          ...(cachedCapsChanged && mergedViewCaps ? { capabilities: mergedViewCaps } : {}),
        };
  sessionViewLruCache.delete(cacheKey);
  sessionViewLruCache.set(cacheKey, {
    ...entry,
    view: refreshedView,
  });
  return refreshedView;
}

function isSameTimelineItemShapeForCacheReuse(a: TimelineItem, b: TimelineItem): boolean {
  if (a.id !== b.id || a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'tool_call' && b.kind === 'tool_call') {
    return (
      a.toolName === b.toolName &&
      a.status === b.status &&
      Boolean(a.isError) === Boolean(b.isError) &&
      a.output.length === b.output.length &&
      a.inputJson === b.inputJson
    );
  }
  if (a.kind === 'approval_resolved' && b.kind === 'approval_resolved') {
    return (
      a.decision === b.decision &&
      (a.reason?.length ?? 0) === (b.reason?.length ?? 0)
    );
  }
  if (a.kind === 'quick_shell' && b.kind === 'quick_shell') {
    return (
      a.block.taskId === b.block.taskId &&
      a.block.status === b.block.status &&
      a.block.exitCode === b.block.exitCode &&
      a.block.continuationState === b.block.continuationState &&
      a.block.detachedToBackground === b.block.detachedToBackground &&
      a.block.outputPreview.length === b.block.outputPreview.length
    );
  }
  if (
    a.kind !== 'tool_call' &&
    a.kind !== 'approval_resolved' &&
    a.kind !== 'quick_shell' &&
    b.kind !== 'tool_call' &&
    b.kind !== 'approval_resolved' &&
    b.kind !== 'quick_shell'
  ) {
    return (
      a.text.length === b.text.length &&
      Boolean(a.isError) === Boolean(b.isError)
    );
  }
  return false;
}

function canReuseCachedCommittedTurns(
  cached: SessionViewState,
  hydrated: SessionViewState,
): boolean {
  if (
    cached.latestSeq !== hydrated.latestSeq ||
    cached.activeTurn !== null ||
    hydrated.activeTurn !== null ||
    cached.hasMoreMessages !== hydrated.hasMoreMessages ||
    cached.oldestMessageSeq !== hydrated.oldestMessageSeq ||
    cached.committedTurns.length !== hydrated.committedTurns.length
  ) {
    return false;
  }
  for (let i = 0; i < hydrated.committedTurns.length; i += 1) {
    const prevTurn = cached.committedTurns[i];
    const nextTurn = hydrated.committedTurns[i];
    if (
      !prevTurn ||
      !nextTurn ||
      prevTurn.turnId !== nextTurn.turnId ||
      prevTurn.status !== nextTurn.status ||
      (prevTurn.errorMessage ?? '') !== (nextTurn.errorMessage ?? '') ||
      prevTurn.items.length !== nextTurn.items.length
    ) {
      return false;
    }
    for (let j = 0; j < nextTurn.items.length; j += 1) {
      const prevItem = prevTurn.items[j];
      const nextItem = nextTurn.items[j];
      if (!prevItem || !nextItem || !isSameTimelineItemShapeForCacheReuse(prevItem, nextItem)) {
        return false;
      }
    }
  }
  return true;
}

function sameStringList(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a) return b.length === 0;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function syncSessionApprovalsInMap(
  prevIds: Readonly<Record<string, string[]>>,
  sessionId: string,
  approvals: readonly PendingApproval__Output[],
  parentSessionId = '',
  prevCounts?: Readonly<Record<string, number>>,
): Record<string, string[]> {
  const currentApprovalIds = Array.from(
    new Set(approvals.map((a) => a.approvalId?.trim()).filter((id): id is string => Boolean(id))),
  );
  const previousForSession = prevIds[sessionId] ?? [];
  const removedFromSession = previousForSession.filter((id) => !currentApprovalIds.includes(id));

  let nextIds: Record<string, string[]> | null = null;
  const ensureMutable = (): Record<string, string[]> => {
    if (!nextIds) {
      nextIds = { ...prevIds };
    }
    return nextIds;
  };

  // 若旧版无 approvalId 通知曾降级将 pendingApprovalBySession[sessionId] 置为 >0，
  // 当权威快照/帧确认 currentApprovalIds 为空时必须显式写入 []，确保 derivePendingCounts 将该计数归零不卡死。
  const needsZeroOutFallbackCount =
    currentApprovalIds.length === 0 && (prevCounts?.[sessionId] ?? 0) > 0;
  if (!sameStringList(prevIds[sessionId], currentApprovalIds) || needsZeroOutFallbackCount) {
    ensureMutable()[sessionId] = currentApprovalIds;
  }

  // 若某个审批来自子会话，将其 ID 同步记入子会话集合，确保子会话行与父会话同步。
  for (const approval of approvals) {
    const id = approval.approvalId?.trim();
    const originId = approval.originSessionId?.trim();
    if (!id || !originId || originId === sessionId) continue;
    const sourceMap = nextIds ?? prevIds;
    const childList = sourceMap[originId] ?? [];
    if (!childList.includes(id)) {
      ensureMutable()[originId] = [...childList, id];
    }
  }

  // 若父会话中某审批已收敛移除，同步从曾经关联的子会话集合中剔除该 ID。
  for (const removedId of removedFromSession) {
    const sourceMap = nextIds ?? prevIds;
    for (const [sid, list] of Object.entries(sourceMap)) {
      if (sid === sessionId || !list.includes(removedId)) continue;
      ensureMutable()[sid] = list.filter((id) => id !== removedId);
    }
  }

  // 若当前水合的是子会话，将其未决审批 ID 合并进父会话集合（保留父会话其他未决项）。
  const normalizedParentId = parentSessionId.trim();
  if (normalizedParentId && normalizedParentId !== sessionId) {
    const sourceMap = nextIds ?? prevIds;
    const prevParentList = sourceMap[normalizedParentId] ?? [];
    const mergedParent = prevParentList.filter((id) => !removedFromSession.includes(id));
    for (const id of currentApprovalIds) {
      if (!mergedParent.includes(id)) {
        mergedParent.push(id);
      }
    }
    if (!sameStringList(sourceMap[normalizedParentId], mergedParent)) {
      ensureMutable()[normalizedParentId] = mergedParent;
    }
  }

  return nextIds ?? (prevIds as Record<string, string[]>);
}

function setSessionPendingDecision(
  prevMap: Readonly<Record<string, number>>,
  sessionId: string,
  waiting: boolean,
): Record<string, number> {
  if (!sessionId) return prevMap as Record<string, number>;
  const currentlyWaiting = (prevMap[sessionId] ?? 0) > 0;
  if (currentlyWaiting === waiting) return prevMap as Record<string, number>;
  const next = { ...prevMap };
  if (waiting) {
    next[sessionId] = 1;
  } else {
    delete next[sessionId];
  }
  return next;
}

const submittedQuestionToolIdsBySessionMap = new Map<string, Set<string>>();
const queuedQuestionReplyBySession = new Map<string, Map<string, string>>();
const activeSessionNoticeReconcileTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearActiveSessionNoticeReconcileTimers(): void {
  for (const timer of activeSessionNoticeReconcileTimers.values()) {
    clearTimeout(timer);
  }
  activeSessionNoticeReconcileTimers.clear();
}

function pruneSubmittedQuestionToolIdsFromSnapshot(
  sessionId: string,
  view: SessionViewState,
): boolean {
  const sid = sessionId.trim();
  if (!sid) return false;
  const subSet = submittedQuestionToolIdsBySessionMap.get(sid);
  if (!subSet || subSet.size === 0) return false;
  const queuedStillActive = new Set<string>(queuedQuestionReplyBySession.get(sid)?.values() ?? []);
  const candidateIds = new Set<string>(
    collectCandidatePendingQuestionToolIds(view.committedTurns, view.activeTurn, {
      runtimeWaitingForDecision: view.runtimeState?.waitingForDecision,
      runtimeWaitingDecisionTurnId: view.runtimeState?.waitingDecisionTurnId,
    }),
  );
  let changed = false;
  for (const tid of Array.from(subSet)) {
    if (queuedStillActive.has(tid)) continue;
    // 权威快照中该 toolCallId 已不再属于最新未决候选提问（说明回复已被服务端消费或已推进至新回合），立即回收以免残留毒化后续提问（BUG 0204 #5b）。
    if (!candidateIds.has(tid)) {
      subSet.delete(tid);
      changed = true;
    }
  }
  if (subSet.size === 0) {
    submittedQuestionToolIdsBySessionMap.delete(sid);
  }
  return changed;
}

function buildSubmittedQuestionToolIdsRecord(): Record<string, readonly string[]> {
  if (submittedQuestionToolIdsBySessionMap.size === 0) return {};
  const record: Record<string, readonly string[]> = {};
  for (const [sid, set] of submittedQuestionToolIdsBySessionMap) {
    if (set.size > 0) {
      record[sid] = Array.from(set);
    }
  }
  return record;
}

function getSubmittedQuestionToolIdsForSession(sessionId: string): readonly string[] | undefined {
  const sid = sessionId.trim();
  if (!sid) return undefined;
  const set = submittedQuestionToolIdsBySessionMap.get(sid);
  return set && set.size > 0 ? Array.from(set) : undefined;
}

function markSubmittedQuestionToolIdInMap(sessionId: string, toolCallId: string): boolean {
  const sid = sessionId.trim();
  const tid = toolCallId.trim();
  if (!sid || !tid) return false;
  let set = submittedQuestionToolIdsBySessionMap.get(sid);
  if (!set) {
    set = new Set<string>();
    submittedQuestionToolIdsBySessionMap.set(sid, set);
  }
  if (set.has(tid)) return false;
  set.add(tid);
  return true;
}

function unmarkSubmittedQuestionToolIdInMap(sessionId: string, toolCallId: string): boolean {
  const sid = sessionId.trim();
  const tid = toolCallId.trim();
  if (!sid || !tid) return false;
  const set = submittedQuestionToolIdsBySessionMap.get(sid);
  if (!set || !set.delete(tid)) return false;
  if (set.size === 0) {
    submittedQuestionToolIdsBySessionMap.delete(sid);
  }
  return true;
}

function trackQueuedQuestionReplyInMap(sessionId: string, deliveryId: string, toolCallId: string): void {
  const sid = sessionId.trim();
  const did = deliveryId.trim();
  const tid = toolCallId.trim();
  if (!sid || !did || !tid) return;
  let map = queuedQuestionReplyBySession.get(sid);
  if (!map) {
    map = new Map<string, string>();
    queuedQuestionReplyBySession.set(sid, map);
  }
  map.set(did, tid);
}

function releaseQueuedQuestionReplyInMap(sessionId: string, deliveryId?: string): boolean {
  const sid = sessionId.trim();
  if (!sid) return false;
  const map = queuedQuestionReplyBySession.get(sid);
  if (!map || map.size === 0) return false;
  let changed = false;
  if (deliveryId) {
    const did = deliveryId.trim();
    const matched = did ? map.get(did) : undefined;
    if (matched) {
      map.delete(did);
      if (unmarkSubmittedQuestionToolIdInMap(sid, matched)) {
        changed = true;
      }
    }
  } else {
    for (const tid of map.values()) {
      if (unmarkSubmittedQuestionToolIdInMap(sid, tid)) {
        changed = true;
      }
    }
    map.clear();
  }
  if (map.size === 0) {
    queuedQuestionReplyBySession.delete(sid);
  }
  return changed;
}

function consumeSubmittedQuestionRepliesOnCommit(
  sessionId: string,
  deliveryIds?: readonly string[],
): boolean {
  const sid = sessionId.trim();
  if (!sid) return false;
  let changed = false;
  if (deliveryIds && deliveryIds.length > 0) {
    const qMap = queuedQuestionReplyBySession.get(sid);
    if (qMap) {
      for (const did of deliveryIds) {
        const clean = (did ?? '').trim();
        if (!clean) continue;
        const tid = qMap.get(clean);
        if (tid) {
          qMap.delete(clean);
          if (unmarkSubmittedQuestionToolIdInMap(sid, tid)) {
            changed = true;
          }
        }
      }
      if (qMap.size === 0) {
        queuedQuestionReplyBySession.delete(sid);
      }
    }
  }
  // 一旦该会话收到新的已提交用户消息或同轮插入，非排队态的已提交问答已被服务端受理消费，释放抑制集以免残留。
  const queuedStillActive = new Set<string>(queuedQuestionReplyBySession.get(sid)?.values() ?? []);
  const subSet = submittedQuestionToolIdsBySessionMap.get(sid);
  if (subSet) {
    for (const tid of Array.from(subSet)) {
      if (!queuedStillActive.has(tid)) {
        subSet.delete(tid);
        changed = true;
      }
    }
    if (subSet.size === 0) {
      submittedQuestionToolIdsBySessionMap.delete(sid);
    }
  }
  return changed;
}

function isViewWaitingForDecision(view: SessionViewState, sessionIdHint?: string): boolean {
  const sid = (sessionIdHint || view.session?.sessionId || '').trim();
  const dismissedQuestionToolIds = sid ? collectDismissedQuestionToolIds(sid) : undefined;
  const submittedQuestionIds = sid ? getSubmittedQuestionToolIdsForSession(sid) : undefined;
  if (view.turnStatus === 'TURN_STATUS_ABORTED') {
    return false;
  }
  // BUG 0204 (#5b): 仅当本地抑制集精准命中当前候选回合的未决提问时才压制服务端 waitingForDecision，
  // 杜绝历史残留旧 toolCallId 仅因集合非空就一刀切抹杀后续新轮次的提问决策态。
  const hasLocalSuppression = hasActiveLocalQuestionSuppression(
    view.committedTurns,
    view.activeTurn,
    {
      dismissedQuestionToolIds,
      submittedQuestionIds,
      runtimeWaitingForDecision: view.runtimeState?.waitingForDecision,
      runtimeWaitingDecisionTurnId: view.runtimeState?.waitingDecisionTurnId,
    },
  );
  if (hasLocalSuppression) {
    // 存在乐观隐藏审批或已提交待收敛的 AskQuestion 时，不得被尚未更新的旧 runtimeState / session.waitingForDecision
    // 盲目翻回 true；严格结合当前时间线判定是否还有其他未作答的新提问。
    return hasPendingAskQuestionDecision(view.committedTurns, view.activeTurn, {
      dismissedQuestionToolIds,
      submittedQuestionIds,
      runtimeWaitingForDecision: false,
      runtimeWaitingDecisionTurnId: view.runtimeState?.waitingDecisionTurnId,
    });
  }
  if (view.runtimeState?.waitingForDecision === true) return true;
  if (view.runtimeState?.waitingForDecision === false) {
    // 权威 runtimeState 已明确宣告非决策等待态时，绝不再被陈旧的 view.session.waitingForDecision 覆盖；
    // 仅当最新活跃/提交轮次本身仍包含未作答提问时回退识别。
    return hasPendingAskQuestionDecision(view.committedTurns, view.activeTurn, {
      dismissedQuestionToolIds,
      submittedQuestionIds,
      runtimeWaitingForDecision: false,
      runtimeWaitingDecisionTurnId: '',
    });
  }
  if (view.session?.waitingForDecision === true) return true;
  return hasPendingAskQuestionDecision(view.committedTurns, view.activeTurn, {
    dismissedQuestionToolIds,
    submittedQuestionIds,
    runtimeWaitingForDecision: view.runtimeState?.waitingForDecision,
    runtimeWaitingDecisionTurnId: view.runtimeState?.waitingDecisionTurnId,
  });
}

function derivePendingCounts(
  idsMap: Readonly<Record<string, string[]>>,
  prevCounts: Readonly<Record<string, number>>,
): Record<string, number> {
  let nextCounts: Record<string, number> | null = null;
  for (const [sid, list] of Object.entries(idsMap)) {
    const count = list.length;
    if (prevCounts[sid] !== count) {
      if (!nextCounts) {
        nextCounts = { ...prevCounts };
      }
      nextCounts[sid] = count;
    }
  }
  return nextCounts ?? (prevCounts as Record<string, number>);
}

function hasResolvedApprovalInView(view: SessionViewState, approvalId: string): boolean {
  if (!approvalId) return false;
  if (
    view.activeTurn?.items.some(
      (item) => item.kind === 'approval_resolved' && item.approvalId === approvalId,
    )
  ) {
    return true;
  }
  for (let i = view.committedTurns.length - 1; i >= 0; i--) {
    if (
      view.committedTurns[i].items.some(
        (item) => item.kind === 'approval_resolved' && item.approvalId === approvalId,
      )
    ) {
      return true;
    }
  }
  return false;
}

function parseSummaryTimestamp(session: Pick<SessionSummary__Output, 'updatedUnixMs' | 'createdUnixMs'>): number {
  return Number.parseInt(session.updatedUnixMs || session.createdUnixMs || '0', 10) || 0;
}

function sortSubSessionsDesc(list: readonly SessionSummary__Output[]): SessionSummary__Output[] {
  return [...list].sort((a, b) => parseSummaryTimestamp(b) - parseSummaryTimestamp(a));
}

function findParentSessionIdForSub(
  subSessionId: string,
  state: Pick<SessionStoreState, 'subSessionsByParentId' | 'view'>,
): string {
  if (!subSessionId) return '';
  if (state.view.session?.sessionId === subSessionId && state.view.session.parentSessionId) {
    return state.view.session.parentSessionId;
  }
  for (const [parentId, children] of Object.entries(state.subSessionsByParentId)) {
    if (children.some((child) => child.sessionId === subSessionId)) {
      return parentId;
    }
  }
  return '';
}

function findSessionSummaryForNode(
  sessionId: string,
  nodeId: string | null | undefined,
  state: Pick<SessionStoreState, 'sessions' | 'subSessionsByParentId' | 'view'> & {
    readonly sessionsByNode?: Readonly<Record<string, SessionSummary__Output[]>>;
  },
): SessionSummary__Output | null {
  if (!sessionId) return null;
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode && state.sessionsByNode?.[cleanNode]) {
    const inNodeBucket = state.sessionsByNode[cleanNode].find((s) => s.sessionId === sessionId);
    if (inNodeBucket) return inNodeBucket;
  }
  return findSessionSummaryInStore(sessionId, state);
}

function findSessionSummaryInStore(
  sessionId: string,
  state: Pick<SessionStoreState, 'sessions' | 'subSessionsByParentId' | 'view'> & {
    readonly sessionsByNode?: Readonly<Record<string, SessionSummary__Output[]>>;
  },
): SessionSummary__Output | null {
  if (!sessionId) return null;
  if (state.view.session?.sessionId === sessionId) return state.view.session;
  const topLevel = state.sessions.find((s) => s.sessionId === sessionId);
  if (topLevel) return topLevel;
  if (state.sessionsByNode) {
    for (const list of Object.values(state.sessionsByNode)) {
      const match = list.find((s) => s.sessionId === sessionId);
      if (match) return match;
    }
  }
  for (const children of Object.values(state.subSessionsByParentId)) {
    const child = children.find((s) => s.sessionId === sessionId);
    if (child) return child;
  }
  return null;
}

function parseSeqNumber(seq?: string | number | null): number {
  if (typeof seq === 'number') {
    return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
  }
  if (typeof seq === 'string' && seq.trim()) {
    const parsed = Number.parseInt(seq, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

function resolveAuthoritativeTurnStatus(
  viewTurnStatus: string | undefined,
  fallback: SessionSummary__Output['turnStatus'],
): SessionSummary__Output['turnStatus'] {
  if (
    viewTurnStatus &&
    viewTurnStatus !== 'TURN_STATUS_UNSPECIFIED' &&
    viewTurnStatus.startsWith('TURN_STATUS_')
  ) {
    return viewTurnStatus as SessionSummary__Output['turnStatus'];
  }
  return fallback;
}

function parseTimestampNumber(ts?: string | number | null): number {
  if (typeof ts === 'number') {
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  }
  if (typeof ts === 'string' && ts.trim()) {
    const parsed = Number(ts);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

/**
 * 单调合并同一会话的两个摘要对象，防止陈旧的 `ListSessions` 或并发回包将已推进的
 * `turnStatus`、`latestSeq`、`lastReadSeq`、`updatedUnixMs` 或 `editDiff` 倒退回旧状态造成侧栏闪烁或核销复活（`bugs/0093`、`design/0098`）。
 */
export function mergeSessionSummaryMonotonic(
  existing: SessionSummary__Output | undefined,
  incoming: SessionSummary__Output,
): SessionSummary__Output {
  if (!existing) return incoming;
  const existingSeq = parseSeqNumber(existing.latestSeq);
  const incomingSeq = parseSeqNumber(incoming.latestSeq);
  const existingReadSeq = parseSeqNumber(existing.lastReadSeq);
  const incomingReadSeq = parseSeqNumber(incoming.lastReadSeq);
  const existingUpdated = parseTimestampNumber(existing.updatedUnixMs);
  const incomingUpdated = parseTimestampNumber(incoming.updatedUnixMs);

  const incomingIsStale =
    incomingSeq < existingSeq ||
    (incomingSeq === existingSeq && incomingUpdated > 0 && incomingUpdated < existingUpdated);

  const bestLatestSeq =
    existingSeq > incomingSeq ? existing.latestSeq : incoming.latestSeq;
  const bestLastReadSeq =
    existingReadSeq > incomingReadSeq ? existing.lastReadSeq : incoming.lastReadSeq;
  const bestUpdatedUnixMs =
    existingUpdated > incomingUpdated ? existing.updatedUnixMs : incoming.updatedUnixMs;

  // 独立按 BigInt updatedUnixMs 择新合并 editDiff，确保已提交核销归零态（updatedBig > 0n）
  // 绝不被在途旧 ListSessions 快照回退复活（design/0098 §6.2）。
  const existingDiff = normalizeSessionEditDiff(existing.editDiff);
  const incomingDiff = normalizeSessionEditDiff(incoming.editDiff);
  const existingDiffTs = parseEditDiffUnixMsBigInt(existingDiff?.updatedUnixMs);
  const incomingDiffTs = parseEditDiffUnixMsBigInt(incomingDiff?.updatedUnixMs);
  let bestEditDiff: SessionEditDiffSummary__Output | null;
  if (existingDiffTs > incomingDiffTs) {
    bestEditDiff =
      existing.editDiff && areSessionEditDiffsEqual(existing.editDiff, existingDiff)
        ? existing.editDiff
        : existingDiff;
  } else if (incomingDiffTs > existingDiffTs) {
    bestEditDiff =
      incoming.editDiff && areSessionEditDiffsEqual(incoming.editDiff, incomingDiff)
        ? incoming.editDiff
        : incomingDiff;
  } else if (incomingDiff !== null) {
    bestEditDiff =
      incoming.editDiff && areSessionEditDiffsEqual(incoming.editDiff, incomingDiff)
        ? incoming.editDiff
        : incomingDiff;
  } else {
    bestEditDiff =
      existing.editDiff && areSessionEditDiffsEqual(existing.editDiff, existingDiff)
        ? existing.editDiff
        : existingDiff;
  }

  if (incomingIsStale) {
    return {
      ...incoming,
      turnStatus: existing.turnStatus,
      activeTurnId: existing.activeTurnId,
      undoCount: existing.undoCount,
      redoCount: existing.redoCount,
      waitingForDecision: existing.waitingForDecision,
      foregroundPhase: existing.foregroundPhase,
      latestSeq: bestLatestSeq,
      lastReadSeq: bestLastReadSeq,
      updatedUnixMs: bestUpdatedUnixMs,
      editDiff: bestEditDiff,
    };
  }

  return {
    ...incoming,
    latestSeq: bestLatestSeq,
    lastReadSeq: bestLastReadSeq,
    updatedUnixMs: bestUpdatedUnixMs,
    editDiff: bestEditDiff,
  };
}

function resolveExpectedSegmentId(
  sessionId: string,
  state: Pick<SessionStoreState, 'sessions' | 'subSessionsByParentId' | 'view'>,
): string | undefined {
  const summary = findSessionSummaryInStore(sessionId, state);
  const raw = summary?.activeSegmentId;
  if (raw === undefined || raw === null) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '0') return undefined;
  return trimmed;
}

function resolveSessionKnownLatestSeq(
  sessionId: string,
  state: Pick<SessionStoreState, 'sessions' | 'subSessionsByParentId' | 'view'> & {
    readonly sessionsByNode?: Readonly<Record<string, SessionSummary__Output[]>>;
  },
): number {
  if (!sessionId) return 0;
  let maxSeq = 0;
  if (state.view.session?.sessionId === sessionId) {
    maxSeq = Math.max(
      maxSeq,
      parseSeqNumber(state.view.latestSeq),
      parseSeqNumber(state.view.session.latestSeq),
    );
  }
  const topLevel = state.sessions.find((s) => s.sessionId === sessionId);
  if (topLevel) {
    maxSeq = Math.max(maxSeq, parseSeqNumber(topLevel.latestSeq));
  }
  if (state.sessionsByNode) {
    for (const list of Object.values(state.sessionsByNode)) {
      const hit = list.find((s) => s.sessionId === sessionId);
      if (hit) {
        maxSeq = Math.max(maxSeq, parseSeqNumber(hit.latestSeq));
      }
    }
  }
  for (const children of Object.values(state.subSessionsByParentId)) {
    const child = children.find((s) => s.sessionId === sessionId);
    if (child) {
      maxSeq = Math.max(maxSeq, parseSeqNumber(child.latestSeq));
    }
  }
  return maxSeq;
}

function markSessionReadIfNeeded(
  sessionId: string | null | undefined,
  seq: number,
  nodeId?: string | null,
  options?: { readonly immediate?: boolean },
): void {
  if (!sessionId || !Number.isFinite(seq) || seq <= 0 || isSessionRecentlyDeleted(sessionId)) return;
  const normalized = Math.floor(seq);
  const ui = useUiStore.getState();
  const resolvedNodeId = (nodeId ?? '').trim() || undefined;
  if (normalized <= getSessionReadSeq(ui.sessionReadSeq, resolvedNodeId, sessionId)) {
    if (options?.immediate) {
      ui.flushPendingSessionReadSync();
    }
    return;
  }
  ui.markSessionRead(sessionId, normalized, resolvedNodeId, options);
}

// 判断目标工作区根路径是否归属于刚刚删除的会话，若是则清空工作区焦点避免继续轮询已删除目录。
function resetWorkspaceIfOwnedByDeletedSession(
  deletedSummary: SessionSummary__Output | null,
): void {
  const ws = useWorkspaceStore.getState();
  const currentRoot = (ws.workspaceRoot || '').trim();
  const currentGitRoot = (ws.gitTargetRoot || '').trim();
  if (!currentRoot && !currentGitRoot) return;

  const ownedRoots = new Set(
    [
      deletedSummary?.effectiveCwd,
      deletedSummary?.worktreePath,
      deletedSummary?.workspaceRoot,
    ]
      .map((item) => (item ?? '').trim())
      .filter(Boolean),
  );
  if (
    !deletedSummary ||
    (currentRoot && ownedRoots.has(currentRoot)) ||
    (currentGitRoot && ownedRoots.has(currentGitRoot))
  ) {
    ws.setWorkspaceRoot('');
    ws.setGitTargetRoot(null);
    void ws.loadWorkspaceGit('');
  }
}

// 从状态快照中级联清理指定已删除会话的本地列表、待决审批与子会话缓存。
function buildDeletedSessionCachePatch(
  prev: SessionStoreState,
  deletedSessionId: string,
  deletedParentId: string,
): Partial<SessionStoreState> {
  evictCachedSessionView(deletedSessionId);
  const nextPending = { ...prev.pendingApprovalBySession };
  delete nextPending[deletedSessionId];

  const nextDecision = { ...prev.pendingDecisionBySession };
  delete nextDecision[deletedSessionId];

  const nextIdsMap = { ...prev.pendingApprovalIdsBySession };
  const removedChildIds = nextIdsMap[deletedSessionId] ?? [];
  delete nextIdsMap[deletedSessionId];
  if (deletedParentId && removedChildIds.length > 0 && nextIdsMap[deletedParentId]) {
    nextIdsMap[deletedParentId] = nextIdsMap[deletedParentId].filter(
      (id) => !removedChildIds.includes(id),
    );
    nextPending[deletedParentId] = nextIdsMap[deletedParentId].length;
  }

  const nextSubMap = { ...prev.subSessionsByParentId };
  delete nextSubMap[deletedSessionId];
  if (deletedParentId && nextSubMap[deletedParentId]) {
    nextSubMap[deletedParentId] = nextSubMap[deletedParentId].filter(
      (item) => item.sessionId !== deletedSessionId,
    );
  }

  const nextMessages = { ...prev.firstMessageBySession };
  delete nextMessages[deletedSessionId];
  const nextBootstrap = { ...prev.bootstrapRecordBySessionId };
  delete nextBootstrap[deletedSessionId];

  const nextForkDraft = { ...prev.pendingForkDraftBySession };
  delete nextForkDraft[deletedSessionId];

  const nextSessionsByNode = removeSessionFromBuckets(prev.sessionsByNode, deletedSessionId);
  const nextNodeIdBySessionId = { ...prev.nodeIdBySessionId };
  delete nextNodeIdBySessionId[deletedSessionId];

  return {
    sessions: prev.sessions.filter((item) => item.sessionId !== deletedSessionId),
    sessionsByNode: nextSessionsByNode,
    nodeIdBySessionId: nextNodeIdBySessionId,
    pendingApprovalBySession: nextPending,
    pendingApprovalIdsBySession: nextIdsMap,
    pendingDecisionBySession: nextDecision,
    subSessionsByParentId: nextSubMap,
    firstMessageBySession: nextMessages,
    bootstrapRecordBySessionId: nextBootstrap,
    pendingForkDraftBySession: nextForkDraft,
    pendingInitialRevealSessionId:
      prev.pendingInitialRevealSessionId === deletedSessionId
        ? null
        : prev.pendingInitialRevealSessionId,
  };
}

// 回执与首帧可能乱序，只有用户正文进入真实回合才移除暂存消息。
function reconcileFirstMessage(prev: SessionStoreState, sessionId: string, view: SessionViewState) {
  const messages = prev.firstMessageBySession;
  if (!messages[sessionId]) return messages;
  const hasUser = (turn: NonNullable<SessionViewState['activeTurn']>) =>
    turn.items.some((item) => item.kind === 'user');
  if (!(view.activeTurn && hasUser(view.activeTurn)) && !view.committedTurns.some(hasUser)) {
    return messages;
  }
  const next = { ...messages };
  delete next[sessionId];
  return next;
}

// ==============================
// 导出 Store 实例
// ==============================

/**
 * 管理会话列表、子会话谱系、时间线流式状态与父子联动审批队列的 Zustand Store。
 *
 * @remarks
 * 在切换会话、退出到新建草稿或应用服务端快照补偿前，内部都会先行冲刷批处理器中的残余帧并
 * `unwatchSession` 旧会话，并通过单调请求代次防脏写守卫（`incidents/0008`）防止旧会话或旧子会话
 * 异步响应污染当前视图状态。
 */
export const useSessionStore = create<SessionStoreState>((set, get) => ({
  sessions: [],
  sessionsByNode: {},
  nodeIdBySessionId: {},
  activeSessionKey: null,
  tagDefinitions: [],
  tagDefinitionsByNode: {},
  loadingTagDefinitions: false,
  activeSessionId: null,
  activeSubagentId: null,
  draftWorkspaceRoot: '',
  draftSkillNames: [],
  draftTagIds: [],
  view: createEmptySessionViewState(),
  committedTurns: [],
  activeTurn: null,
  loadingSessions: false,
  sessionsTotalByNode: {},
  sessionsHasMoreByNode: {},
  loadingMoreSessionsByNode: {},
  remoteSearchQuery: '',
  remoteSearchLoading: false,
  remoteSearchSessionsByNode: {},
  loadingSnapshot: false,
  snapshotHydrationEpoch: 0,
  loadingOlderMessages: false,
  olderMessagesError: null,
  sendingCommand: false,
  inFlightCommandsBySession: {},
  streamGapNotice: null,
  pendingApprovalBySession: {},
  pendingApprovalIdsBySession: {},
  pendingDecisionBySession: {},
  optimisticallyDismissedQuestionToolIdsBySession: {},
  submittedQuestionToolIdsBySession: {},
  subSessionsByParentId: {},
  loadingSubSessionsByParentId: {},
  firstMessageBySession: {},
  userSendScrollNonce: 0,
  bootstrapRecordBySessionId: {},
  activeBootstrapHeader: null,
  pendingInitialRevealSessionId: null,
  welcomeDraftMarkup: '',
  pendingForkDraftBySession: {},

  toggleDraftSkill: (skillName) => {
    const normalized = skillName.trim();
    if (!normalized) return;
    set((prev) => ({
      draftSkillNames: prev.draftSkillNames.includes(normalized)
        ? prev.draftSkillNames.filter((item) => item !== normalized)
        : [...prev.draftSkillNames, normalized],
    }));
  },

  setDraftSkillNames: (skillNames) => {
    const next: string[] = [];
    const seen = new Set<string>();
    for (const raw of skillNames) {
      const normalized = raw.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      next.push(normalized);
    }
    set({ draftSkillNames: next });
  },

  toggleDraftTagId: (tagId) => {
    const normalized = tagId.trim();
    if (!normalized) return;
    set((prev) => ({
      draftTagIds: prev.draftTagIds.includes(normalized)
        ? prev.draftTagIds.filter((item) => item !== normalized)
        : prev.draftTagIds.length < 8
          ? [...prev.draftTagIds, normalized]
          : prev.draftTagIds,
    }));
  },

  setDraftTagIds: (tagIds) => {
    const next: string[] = [];
    const seen = new Set<string>();
    for (const raw of tagIds) {
      const normalized = raw.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      next.push(normalized);
      if (next.length >= 8) break;
    }
    set({ draftTagIds: next });
  },

  getSessionNodeId: (sessionId) => {
    const sid = sessionId.trim();
    if (!sid) return null;
    const state = get();
    if (state.nodeIdBySessionId[sid]) return state.nodeIdBySessionId[sid];
    if (state.activeSessionKey?.sessionId === sid) return state.activeSessionKey.nodeId;
    for (const [nodeId, list] of Object.entries(state.sessionsByNode)) {
      if (list.some((item) => item.sessionId === sid)) {
        return nodeId;
      }
    }
    return null;
  },

  listSessionsForNode: (nodeId) => {
    const clean = nodeId.trim();
    if (!clean) return [];
    return get().sessionsByNode[clean] ?? [];
  },

  getAggregatedSessions: (viewScope) => {
    const state = get();
    const resolvedScope = viewScope ?? useConnectionStore.getState().viewScope ?? 'all';
    if (Object.keys(state.sessionsByNode).length === 0 && state.sessions.length > 0) {
      const fallbackNode = resolveFocusedOrDefaultNodeId();
      return buildAggregatedEntries({ [fallbackNode]: state.sessions }, resolvedScope, state);
    }
    return buildAggregatedEntries(state.sessionsByNode, resolvedScope, state);
  },

  projectNode: (nodeId) => {
    const clean = (nodeId ?? '').trim();
    if (!clean) return;
    set((prev) => {
      const hasAnyTagBuckets = Object.keys(prev.tagDefinitionsByNode).length > 0;
      const hasMultiDevices = useConnectionStore.getState().devices.length > 1;
      if (!hasAnyTagBuckets && !hasMultiDevices) return prev;
      const projectedTags = prev.tagDefinitionsByNode[clean] ?? [];
      if (projectedTags === prev.tagDefinitions) return prev;
      return { tagDefinitions: projectedTags };
    });
  },

  projectSessionsForViewScope: (viewScope) => {
    const state = get();
    if (Object.keys(state.sessionsByNode).length === 0) return;
    const resolvedScope = viewScope ?? useConnectionStore.getState().viewScope ?? 'all';
    const nextSessions = projectTopLevelSessions(state.sessionsByNode, resolvedScope, state);
    set({ sessions: nextSessions });
  },

  loadSessions: async (nodeId, options) => {
    return get().refreshSessions(
      options?.workspaceRoot ?? '',
      options?.projectId ?? '',
      nodeId,
    );
  },

  refreshSessions: async (workspaceRoot = '', projectId = '', nodeId?: string) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const scopeKey = `${targetNodeId}\0${workspaceRoot}\0${projectId}`;
    const existingFlight = inFlightRefreshByScope.get(scopeKey);
    if (existingFlight) {
      // 同节点同作用域在途请求直接单飞合并，并标 dirty，待本轮结束后最多补刷 1 次最新状态。
      existingFlight.dirty = true;
      return existingFlight.promise;
    }

    const pendingTimer = scheduledRefreshTimerByScope.get(scopeKey);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      scheduledRefreshTimerByScope.delete(scopeKey);
    }

    const runRefresh = async (): Promise<SessionSummary__Output[]> => {
      const gen = (refreshSessionsGenByNode.get(targetNodeId) ?? 0) + 1;
      refreshSessionsGenByNode.set(targetNodeId, gen);
      const refreshStartPhaseEpoch = phaseWriteEpochCounter;
      const loadGenSnapshot = new Map(subSessionLoadGenByParent);
      set({ loadingSessions: true });
      try {
        const client = getScopedSessionClient(targetNodeId);
        const baseQuery = {
          workspaceRoot,
          ...(projectId ? { projectId } : {}),
        };
        const isUnfiltered = !workspaceRoot && !projectId;
        const grouped: Record<string, SessionSummary__Output[]> = {};
        let topLevel: SessionSummary__Output[] = [];
        let pageTotal = 0;
        let consumedOffset = 0;
        let nextHasMore = false;
        let usedPagedApi = false;
        const prevLoadedOffset = isUnfiltered ? (loadedOffsetByNode.get(targetNodeId) ?? 0) : 0;
        const refreshLimit = isUnfiltered
          ? Math.min(
              SESSION_LIST_REFRESH_MAX_WINDOW,
              Math.max(SESSION_LIST_PAGE_SIZE, prevLoadedOffset),
            )
          : DEFAULT_LIST_SESSIONS_LIMIT;

        const collectPageItems = (rawItems: readonly SessionSummary__Output[]) => {
          let hasSub = false;
          for (const raw of rawItems) {
            const item = normalizeSessionSummary(raw);
            if (isSubSessionSummary(item)) {
              hasSub = true;
              const parentId = item.parentSessionId.trim();
              if (parentId) {
                if (!grouped[parentId]) {
                  grouped[parentId] = [];
                }
                grouped[parentId].push(item);
              }
            } else {
              topLevel.push(item);
            }
          }
          return hasSub;
        };

        if (typeof client.listSessionsPage === 'function') {
          usedPagedApi = true;
          const firstPage = await client.listSessionsPage({
            ...baseQuery,
            includeSubsessions: true,
            limit: refreshLimit,
            offset: 0,
          });
          const firstRows = firstPage?.sessions ?? [];
          collectPageItems(firstRows);
          consumedOffset = firstRows.length;
          pageTotal = Math.max(firstPage?.total ?? 0, consumedOffset);

          // 极端保护：若首页恰好全被子会话占满但库里还有更早记录，最多连续顺延 3 页直至拿到顶层会话。
          let skipCount = 0;
          while (
            topLevel.length === 0 &&
            consumedOffset < pageTotal &&
            firstRows.length > 0 &&
            skipCount < MAX_CONSECUTIVE_SUBSESSION_SKIP_PAGES
          ) {
            skipCount += 1;
            const extraPage = await client.listSessionsPage({
              ...baseQuery,
              includeSubsessions: true,
              limit: SESSION_LIST_PAGE_SIZE,
              offset: consumedOffset,
            });
            const extraRows = extraPage?.sessions ?? [];
            if (extraRows.length === 0) break;
            collectPageItems(extraRows);
            consumedOffset += extraRows.length;
            pageTotal = Math.max(extraPage?.total ?? pageTotal, consumedOffset);
          }

          if (isUnfiltered) {
            const effectiveOffset =
              prevLoadedOffset > refreshLimit
                ? Math.min(pageTotal, Math.max(consumedOffset, prevLoadedOffset))
                : consumedOffset;
            loadedOffsetByNode.set(targetNodeId, effectiveOffset);
            nextHasMore = effectiveOffset < pageTotal && consumedOffset > 0;
          }
        } else {
          const allWithSubs = await client.listSessions({
            ...baseQuery,
            includeSubsessions: true,
          });
          const normalizedAll = (allWithSubs ?? []).map((item) => normalizeSessionSummary(item));
          const hasAnySubSession = collectPageItems(normalizedAll);

          if (hasAnySubSession && normalizedAll.length >= DEFAULT_LIST_SESSIONS_LIMIT) {
            const topList = await client
              .listSessions({
                ...baseQuery,
                includeSubsessions: false,
              })
              .catch(() => null);
            if (topList !== null) {
              topLevel = topList
                .map((item) => normalizeSessionSummary(item))
                .filter((item) => !isSubSessionSummary(item));
            }
          }
          pageTotal = topLevel.length;
          consumedOffset = topLevel.length;
          nextHasMore = false;
        }

        if (refreshSessionsGenByNode.get(targetNodeId) !== gen) {
          return get().sessionsByNode[targetNodeId] ?? get().sessions;
        }

        consecutiveRefreshFailuresByScope.delete(scopeKey);

        const mergeTopLevelWithPrev = (
          prevSessions: readonly SessionSummary__Output[],
        ): SessionSummary__Output[] => {
          const prevById = new Map<string, SessionSummary__Output>();
          for (const item of prevSessions) {
            prevById.set(item.sessionId, item);
          }
          const seenIds = new Set<string>();
          const mergedHead = topLevel.map((item) => {
            seenIds.add(item.sessionId);
            const prevItem = prevById.get(item.sessionId);
            const merged = mergeSessionSummaryMonotonic(prevItem, item);
            const pendingOpt = pendingOptimisticTurnsBySession.get(item.sessionId);
            if (
              pendingOpt &&
              (merged.waitingForDecision ||
                merged.turnStatus !== 'TURN_STATUS_RUNNING' ||
                merged.foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC')
            ) {
              return {
                ...merged,
                activeTurnId: merged.activeTurnId || pendingOpt.turnId,
                turnStatus: 'TURN_STATUS_RUNNING' as const,
                waitingForDecision: false,
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
              };
            }
            // Q-06：若在本次 ListSessions 在途期间，任意活跃或后台会话已通过实时通道写入过更新的前景阶段，
            // 且回包未证明新回合/新状态或更高 seq，则保留在途期间收到的最新前景相位，杜绝同 seq 旧快照倒退。
            if (
              prevItem?.foregroundPhase &&
              prevItem.foregroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' &&
              merged.foregroundPhase !== prevItem.foregroundPhase
            ) {
              const writeEpoch =
                lastPhaseWriteEpochByScope.get(makePhaseNoticeScopeKey(targetNodeId, item.sessionId)) ??
                0;
              const incomingSeq = parseSeqNumber(item.latestSeq);
              const existingSeq = parseSeqNumber(prevItem.latestSeq);
              const sameTurnStatus = item.turnStatus === prevItem.turnStatus;
              const prevTurnId = (prevItem.activeTurnId || '').trim();
              const incomingTurnId = (item.activeTurnId || '').trim();
              const sameTurn = !prevTurnId || !incomingTurnId || prevTurnId === incomingTurnId;
              if (
                writeEpoch > refreshStartPhaseEpoch &&
                sameTurnStatus &&
                sameTurn &&
                incomingSeq <= existingSeq
              ) {
                return { ...merged, foregroundPhase: prevItem.foregroundPhase };
              }
            }
            return merged;
          });
          // 若用户已向下翻页超过单次刷新窗口（>200 条），保留已加载的尾部历史会话防列表回缩跳动。
          if (usedPagedApi && isUnfiltered && prevLoadedOffset > refreshLimit) {
            for (const oldItem of prevSessions) {
              if (!seenIds.has(oldItem.sessionId) && !isSessionRecentlyDeleted(oldItem.sessionId)) {
                seenIds.add(oldItem.sessionId);
                mergedHead.push(oldItem);
              }
            }
          }
          return mergedHead;
        };

        set((prev) => {
          const nextSubMap: Record<string, SessionSummary__Output[]> = {
            ...prev.subSessionsByParentId,
          };
          const parentIdsToSync = new Set<string>(Object.keys(grouped));
          if (isUnfiltered) {
            for (const top of topLevel) {
              parentIdsToSync.add(top.sessionId);
            }
          }
          for (const parentId of parentIdsToSync) {
            if (
              (subSessionLoadGenByParent.get(parentId) ?? 0) !==
              (loadGenSnapshot.get(parentId) ?? 0)
            ) {
              continue;
            }
            const children = grouped[parentId];
            if (children && children.length > 0) {
              nextSubMap[parentId] = sortSubSessionsDesc(children);
            } else if (isUnfiltered && parentId in nextSubMap) {
              nextSubMap[parentId] = [];
            }
          }
          const prevNodeBucket = prev.sessionsByNode[targetNodeId] ?? prev.sessions;
          const activeSyncedId =
            prev.activeSessionId &&
            !prev.loadingSnapshot &&
            prev.view.session?.sessionId === prev.activeSessionId &&
            (!prev.activeSessionKey?.nodeId || prev.activeSessionKey.nodeId === targetNodeId)
              ? prev.activeSessionId
              : null;
          const activeViewSeq = activeSyncedId
            ? Math.max(
                parseSeqNumber(prev.view.latestSeq),
                parseSeqNumber(prev.view.session?.latestSeq),
              )
            : 0;
          const activeViewLiveFg =
            activeSyncedId &&
            prev.view.runtimeState &&
            parseRuntimeRevision(prev.view.runtimeState.revision) > 0n
              ? resolveEffectiveForegroundPhase(prev.view)
              : undefined;
          const activeWatchAttached = Boolean(
            activeSyncedId && isLiveWatchAttachedForSession(activeSyncedId, targetNodeId),
          );
          const preserveActiveViewForegroundPhase = (
            item: SessionSummary__Output,
          ): SessionSummary__Output => {
            if (
              !activeSyncedId ||
              item.sessionId !== activeSyncedId ||
              !activeViewLiveFg ||
              activeViewLiveFg === 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' ||
              item.foregroundPhase === activeViewLiveFg
            ) {
              return item;
            }
            const itemSeq = parseSeqNumber(item.latestSeq);
            const viewTurnId = (
              prev.view.runtimeState?.activeTurnId ||
              prev.view.activeTurnId ||
              prev.view.session?.activeTurnId ||
              ''
            ).trim();
            const itemTurnId = (item.activeTurnId || '').trim();
            const sameTurn = !viewTurnId || !itemTurnId || viewTurnId === itemTurnId;
            const bothRunningSameTurn =
              sameTurn &&
              item.turnStatus === 'TURN_STATUS_RUNNING' &&
              prev.view.turnStatus === 'TURN_STATUS_RUNNING';
            if ((activeViewSeq > 0 && itemSeq <= activeViewSeq && sameTurn) || (activeWatchAttached && bothRunningSameTurn)) {
              return { ...item, foregroundPhase: activeViewLiveFg };
            }
            return item;
          };
          const mergedNodeSessions = mergeTopLevelWithPrev(prevNodeBucket).map(
            preserveActiveViewForegroundPhase,
          );
          const nextSessionsByNode: Record<string, SessionSummary__Output[]> = {
            ...prev.sessionsByNode,
            [targetNodeId]: mergedNodeSessions,
          };
          const nextNodeIdIndex = rebuildNodeIdIndex(
            nextSessionsByNode,
            nextSubMap,
            prev.nodeIdBySessionId,
          );

          let nextDecisionMap = prev.pendingDecisionBySession;
          const activeLocalWaiting = activeSyncedId ? isViewWaitingForDecision(prev.view) : false;
          for (const item of mergedNodeSessions) {
            const hasPendingOptimistic = pendingOptimisticTurnsBySession.has(item.sessionId);
            const hasSuppressedQuestion =
              Boolean(collectDismissedQuestionToolIds(item.sessionId)?.size) ||
              Boolean(submittedQuestionToolIdsBySessionMap.get(item.sessionId)?.size);
            const shouldWait =
              hasPendingOptimistic ||
              (hasSuppressedQuestion && (item.sessionId !== activeSyncedId || !activeLocalWaiting))
                ? false
                : Boolean(item.waitingForDecision) ||
                  (item.sessionId === activeSyncedId && activeLocalWaiting);
            nextDecisionMap = setSessionPendingDecision(nextDecisionMap, item.sessionId, shouldWait);
          }

          const connState = useConnectionStore.getState();
          const hasMultiNode =
            connState.devices.length > 1 || Object.keys(nextSessionsByNode).length > 1;
          const nextSessions = hasMultiNode
            ? projectTopLevelSessions(nextSessionsByNode, connState.viewScope, {
                pendingApprovalBySession: prev.pendingApprovalBySession,
                pendingDecisionBySession: nextDecisionMap,
              })
            : mergedNodeSessions;

          let nextView = prev.view;
          if (
            prev.view.session &&
            (!prev.activeSessionKey?.nodeId ||
              prev.activeSessionKey.nodeId === 'default' ||
              prev.activeSessionKey.nodeId === targetNodeId)
          ) {
            const curViewSession = prev.view.session;
            const curViewParentId = (curViewSession.parentSessionId || '').trim();
            const matchedFresh = curViewParentId
              ? nextSubMap[curViewParentId]?.find(
                  (item) => item.sessionId === curViewSession.sessionId,
                )
              : mergedNodeSessions.find((item) => item.sessionId === curViewSession.sessionId);
            if (matchedFresh) {
              const mergedViewSession = mergeSessionSummaryMonotonic(curViewSession, matchedFresh);
              const rawFreshCaps = matchedFresh.harnessCapabilities ?? null;
              const prevCaps = prev.view.capabilities ?? curViewSession.harnessCapabilities ?? null;
              const freshCaps =
                rawFreshCaps &&
                prevCaps?.promptImageCapability &&
                prevCaps.promptImageCapability !== 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED' &&
                rawFreshCaps.promptImageCapability === 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED'
                  ? { ...rawFreshCaps, promptImageCapability: prevCaps.promptImageCapability }
                  : rawFreshCaps;
              const capsChanged = Boolean(
                freshCaps &&
                  (!prevCaps ||
                    freshCaps.supportsSteer !== prevCaps.supportsSteer ||
                    freshCaps.steerCapability !== prevCaps.steerCapability ||
                    freshCaps.daemonFollowUp !== prevCaps.daemonFollowUp ||
                    freshCaps.supportsFollowUp !== prevCaps.supportsFollowUp ||
                    freshCaps.supportsQueueControl !== prevCaps.supportsQueueControl ||
                    freshCaps.promptImageCapability !== prevCaps.promptImageCapability ||
                    freshCaps.supportsConversationRollback !==
                      prevCaps.supportsConversationRollback ||
                    freshCaps.supportsSessionFork !== prevCaps.supportsSessionFork),
              );
              const metaChanged =
                capsChanged ||
                mergedViewSession.title !== curViewSession.title ||
                mergedViewSession.pinned !== curViewSession.pinned ||
                mergedViewSession.projectId !== curViewSession.projectId ||
                mergedViewSession.archivedUnixMs !== curViewSession.archivedUnixMs ||
                mergedViewSession.waitingForDecision !== curViewSession.waitingForDecision ||
                !areSessionEditDiffsEqual(mergedViewSession.editDiff, curViewSession.editDiff) ||
                (mergedViewSession.tags ?? []).length !== (curViewSession.tags ?? []).length ||
                (mergedViewSession.tags ?? []).some(
                  (tag, idx) =>
                    tag.tagId !== curViewSession.tags?.[idx]?.tagId ||
                    tag.name !== curViewSession.tags?.[idx]?.name ||
                    tag.origin !== curViewSession.tags?.[idx]?.origin,
                ) ||
                (mergedViewSession.mountedRepos ?? []).length !==
                  (curViewSession.mountedRepos ?? []).length;
              if (metaChanged) {
                nextView = {
                  ...prev.view,
                  session: capsChanged && freshCaps
                    ? { ...mergedViewSession, harnessCapabilities: freshCaps }
                    : mergedViewSession,
                  ...(capsChanged && freshCaps ? { capabilities: freshCaps } : {}),
                };
              }
            }
          }
          return {
            sessions: nextSessions,
            sessionsByNode: nextSessionsByNode,
            nodeIdBySessionId: nextNodeIdIndex,
            subSessionsByParentId: nextSubMap,
            ...(isUnfiltered
              ? {
                  sessionsTotalByNode: {
                    ...prev.sessionsTotalByNode,
                    [targetNodeId]: Math.max(pageTotal, mergedNodeSessions.length),
                  },
                  sessionsHasMoreByNode: {
                    ...prev.sessionsHasMoreByNode,
                    [targetNodeId]: nextHasMore,
                  },
                }
              : {}),
            ...(nextDecisionMap !== prev.pendingDecisionBySession
              ? { pendingDecisionBySession: nextDecisionMap }
              : {}),
            ...(nextView !== prev.view ? { view: nextView } : {}),
            loadingSessions: false,
          };
        });
        const activeId = get().activeSessionId;
        const activeNode = get().activeSessionKey?.nodeId ?? targetNodeId;
        if (activeId && activeNode === targetNodeId) {
          const activeSummary = topLevel.find((item) => item.sessionId === activeId);
          if (activeSummary) {
            markSessionReadIfNeeded(activeId, parseSeqNumber(activeSummary.latestSeq), targetNodeId);
          }
        }
        return topLevel;
      } catch {
        const failCount = (consecutiveRefreshFailuresByScope.get(scopeKey) ?? 0) + 1;
        consecutiveRefreshFailuresByScope.set(scopeKey, failCount);
        set({ loadingSessions: false });
        return get().sessionsByNode[targetNodeId] ?? get().sessions;
      }
    };

    const flight: ScopedRefreshFlight = {
      promise: Promise.resolve([]),
      dirty: false,
    };
    const promise = runRefresh().finally(() => {
      if (inFlightRefreshByScope.get(scopeKey) === flight) {
        inFlightRefreshByScope.delete(scopeKey);
      }
      if (!flight.dirty) {
        return;
      }
      const failCount = consecutiveRefreshFailuresByScope.get(scopeKey) ?? 0;
      const delayMs =
        failCount > 0
          ? REFRESH_FAILURE_BACKOFF_MS[Math.min(failCount - 1, REFRESH_FAILURE_BACKOFF_MS.length - 1)]
          : REFRESH_COALESCE_MS;
      if (!scheduledRefreshTimerByScope.has(scopeKey)) {
        const timer = setTimeout(() => {
          scheduledRefreshTimerByScope.delete(scopeKey);
          void get().refreshSessions(workspaceRoot, projectId, targetNodeId);
        }, delayMs);
        scheduledRefreshTimerByScope.set(scopeKey, timer);
      }
    });
    flight.promise = promise;
    inFlightRefreshByScope.set(scopeKey, flight);
    return promise;
  },

  loadMoreSessions: async (nodeId?: string) => {
    const connState = useConnectionStore.getState();
    const stateBefore = get();
    const explicitNodeId = (nodeId ?? '').trim();
    const targetNodeIds: string[] = [];

    if (explicitNodeId) {
      targetNodeIds.push(explicitNodeId);
    } else if ((connState.viewScope || 'all') === 'all') {
      for (const [nid, hasMore] of Object.entries(stateBefore.sessionsHasMoreByNode)) {
        if (hasMore) targetNodeIds.push(nid);
      }
      if (targetNodeIds.length === 0) {
        return stateBefore.sessions;
      }
    } else {
      const scopedNode = (connState.viewScope || '').trim() || resolveFocusedOrDefaultNodeId();
      if (scopedNode && stateBefore.sessionsHasMoreByNode[scopedNode]) {
        targetNodeIds.push(scopedNode);
      } else {
        return stateBefore.sessions;
      }
    }

    const loadSingleNodePage = (nid: string): Promise<SessionSummary__Output[]> => {
      const existing = inFlightLoadMoreByNode.get(nid);
      if (existing) return existing;

      const task = (async (): Promise<SessionSummary__Output[]> => {
        const snap = get();
        if (!snap.sessionsHasMoreByNode[nid]) {
          return snap.sessionsByNode[nid] ?? snap.sessions;
        }
        const client = getScopedSessionClient(nid);
        if (typeof client.listSessionsPage !== 'function') {
          set((prev) => ({
            sessionsHasMoreByNode: { ...prev.sessionsHasMoreByNode, [nid]: false },
            loadingMoreSessionsByNode: { ...prev.loadingMoreSessionsByNode, [nid]: false },
          }));
          return get().sessionsByNode[nid] ?? get().sessions;
        }

        const startGen = refreshSessionsGenByNode.get(nid) ?? 0;
        let offset = loadedOffsetByNode.get(nid) ?? (snap.sessionsByNode[nid]?.length ?? 0);
        set((prev) => ({
          loadingMoreSessionsByNode: { ...prev.loadingMoreSessionsByNode, [nid]: true },
        }));

        try {
          const appendedTop: SessionSummary__Output[] = [];
          const appendedSubs: Record<string, SessionSummary__Output[]> = {};
          let pageTotal = snap.sessionsTotalByNode[nid] ?? offset;
          let lastBatchLen = 0;
          let attempts = 0;

          do {
            attempts += 1;
            const page = await client.listSessionsPage({
              includeSubsessions: true,
              limit: SESSION_LIST_PAGE_SIZE,
              offset,
            });
            const rows = page?.sessions ?? [];
            lastBatchLen = rows.length;
            pageTotal = Math.max(page?.total ?? pageTotal, offset + rows.length);
            if (rows.length === 0) break;

            for (const raw of rows) {
              const item = normalizeSessionSummary(raw);
              if (isSubSessionSummary(item)) {
                const parentId = item.parentSessionId.trim();
                if (parentId) {
                  if (!appendedSubs[parentId]) appendedSubs[parentId] = [];
                  appendedSubs[parentId].push(item);
                }
              } else if (!isSessionRecentlyDeleted(item.sessionId)) {
                appendedTop.push(item);
              }
            }
            offset += rows.length;
          } while (
            appendedTop.length === 0 &&
            offset < pageTotal &&
            lastBatchLen > 0 &&
            attempts <= MAX_CONSECUTIVE_SUBSESSION_SKIP_PAGES
          );

          if ((refreshSessionsGenByNode.get(nid) ?? 0) !== startGen) {
            return get().sessionsByNode[nid] ?? get().sessions;
          }

          loadedOffsetByNode.set(nid, offset);
          const nextHasMore = offset < pageTotal && lastBatchLen > 0;

          set((prev) => {
            const prevBucket = prev.sessionsByNode[nid] ?? (Object.keys(prev.sessionsByNode).length === 0 ? prev.sessions : []);
            const indexById = new Map<string, number>();
            const mergedBucket: SessionSummary__Output[] = prevBucket.map((item, idx) => {
              indexById.set(item.sessionId, idx);
              return item;
            });

            for (const item of appendedTop) {
              const existingIdx = indexById.get(item.sessionId);
              if (existingIdx !== undefined) {
                mergedBucket[existingIdx] = mergeSessionSummaryMonotonic(
                  mergedBucket[existingIdx],
                  item,
                );
              } else {
                indexById.set(item.sessionId, mergedBucket.length);
                mergedBucket.push(item);
              }
            }

            const nextSubMap: Record<string, SessionSummary__Output[]> = {
              ...prev.subSessionsByParentId,
            };
            for (const [parentId, subs] of Object.entries(appendedSubs)) {
              const existingSubs = nextSubMap[parentId] ?? [];
              const subById = new Map<string, SessionSummary__Output>();
              for (const s of existingSubs) subById.set(s.sessionId, s);
              for (const s of subs) {
                subById.set(s.sessionId, mergeSessionSummaryMonotonic(subById.get(s.sessionId), s));
              }
              nextSubMap[parentId] = sortSubSessionsDesc(Array.from(subById.values()));
            }

            const nextSessionsByNode: Record<string, SessionSummary__Output[]> = {
              ...prev.sessionsByNode,
              [nid]: mergedBucket,
            };
            const nextNodeIdIndex = rebuildNodeIdIndex(
              nextSessionsByNode,
              nextSubMap,
              prev.nodeIdBySessionId,
            );

            let nextDecisionMap = prev.pendingDecisionBySession;
            for (const item of appendedTop) {
              if (item.waitingForDecision) {
                nextDecisionMap = setSessionPendingDecision(nextDecisionMap, item.sessionId, true);
              }
            }

            const latestConn = useConnectionStore.getState();
            const hasMultiNode =
              latestConn.devices.length > 1 || Object.keys(nextSessionsByNode).length > 1;
            const nextSessions = hasMultiNode
              ? projectTopLevelSessions(nextSessionsByNode, latestConn.viewScope, {
                  pendingApprovalBySession: prev.pendingApprovalBySession,
                  pendingDecisionBySession: nextDecisionMap,
                })
              : mergedBucket;

            return {
              sessions: nextSessions,
              sessionsByNode: nextSessionsByNode,
              nodeIdBySessionId: nextNodeIdIndex,
              subSessionsByParentId: nextSubMap,
              sessionsTotalByNode: {
                ...prev.sessionsTotalByNode,
                [nid]: Math.max(pageTotal, mergedBucket.length),
              },
              sessionsHasMoreByNode: {
                ...prev.sessionsHasMoreByNode,
                [nid]: nextHasMore,
              },
              loadingMoreSessionsByNode: {
                ...prev.loadingMoreSessionsByNode,
                [nid]: false,
              },
              ...(nextDecisionMap !== prev.pendingDecisionBySession
                ? { pendingDecisionBySession: nextDecisionMap }
                : {}),
            };
          });

          return get().sessionsByNode[nid] ?? get().sessions;
        } catch {
          set((prev) => ({
            loadingMoreSessionsByNode: { ...prev.loadingMoreSessionsByNode, [nid]: false },
          }));
          return get().sessionsByNode[nid] ?? get().sessions;
        }
      })().finally(() => {
        if (inFlightLoadMoreByNode.get(nid) === task) {
          inFlightLoadMoreByNode.delete(nid);
        }
      });

      inFlightLoadMoreByNode.set(nid, task);
      return task;
    };

    await Promise.all(targetNodeIds.map((nid) => loadSingleNodePage(nid)));
    return get().sessions;
  },

  searchSessionsRemote: async (query: string, viewScope?: 'all' | string) => {
    const trimmed = query.trim();
    const gen = ++remoteSearchGen;
    if (!trimmed) {
      set((prev) => {
        if (
          !prev.remoteSearchQuery &&
          !prev.remoteSearchLoading &&
          Object.keys(prev.remoteSearchSessionsByNode).length === 0
        ) {
          return prev;
        }
        return {
          remoteSearchQuery: '',
          remoteSearchLoading: false,
          remoteSearchSessionsByNode: {},
        };
      });
      return;
    }

    const state = get();
    const effectiveScope = (viewScope ?? useConnectionStore.getState().viewScope ?? 'all').trim() || 'all';
    const candidateNodes: string[] = [];
    if (effectiveScope === 'all') {
      for (const [nid, hasMore] of Object.entries(state.sessionsHasMoreByNode)) {
        if (hasMore) candidateNodes.push(nid);
      }
    } else if (state.sessionsHasMoreByNode[effectiveScope]) {
      candidateNodes.push(effectiveScope);
    }

    if (candidateNodes.length === 0) {
      set({
        remoteSearchQuery: trimmed,
        remoteSearchLoading: false,
        remoteSearchSessionsByNode: {},
      });
      return;
    }

    set({
      remoteSearchQuery: trimmed,
      remoteSearchLoading: true,
    });

    const settled = await Promise.allSettled(
      candidateNodes.map(async (nid) => {
        const client = getScopedSessionClient(nid);
        if (typeof client.listSessionsPage !== 'function') {
          return { nid, sessions: [] as SessionSummary__Output[] };
        }
        const page = await client.listSessionsPage({
          query: trimmed,
          includeSubsessions: false,
          limit: SESSION_REMOTE_SEARCH_LIMIT,
          offset: 0,
        });
        const top = (page?.sessions ?? [])
          .map((item) => normalizeSessionSummary(item))
          .filter((item) => !isSubSessionSummary(item) && !isSessionRecentlyDeleted(item.sessionId));
        return { nid, sessions: top };
      }),
    );

    if (remoteSearchGen !== gen) return;

    const nextByNode: Record<string, SessionSummary__Output[]> = {};
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value.sessions.length > 0) {
        nextByNode[res.value.nid] = res.value.sessions;
      }
    }

    set((prev) => {
      const nextNodeIdIndex = { ...prev.nodeIdBySessionId };
      for (const [nid, list] of Object.entries(nextByNode)) {
        for (const item of list) {
          if (!nextNodeIdIndex[item.sessionId]) {
            nextNodeIdIndex[item.sessionId] = nid;
          }
        }
      }
      return {
        remoteSearchLoading: false,
        remoteSearchSessionsByNode: nextByNode,
        nodeIdBySessionId: nextNodeIdIndex,
      };
    });
  },

  loadTagDefinitions: async (nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    if (isFocusedTagNode(targetNodeId)) {
      set({ loadingTagDefinitions: true });
    }
    try {
      const client = getScopedSessionClient(targetNodeId);
      if (typeof client.listTagDefinitions !== 'function') {
        if (isFocusedTagNode(targetNodeId)) {
          set({ loadingTagDefinitions: false });
        }
        return get().tagDefinitionsByNode[targetNodeId] ?? get().tagDefinitions;
      }
      const list = await client.listTagDefinitions();
      const normalized = (list ?? []).map((item) => normalizeSessionTagDefinition(item));
      set((prev) => {
        const focused = isFocusedTagNode(targetNodeId);
        return {
          tagDefinitionsByNode: {
            ...prev.tagDefinitionsByNode,
            [targetNodeId]: normalized,
          },
          ...(focused
            ? { tagDefinitions: normalized, loadingTagDefinitions: false }
            : {}),
        };
      });
      return normalized;
    } catch {
      if (isFocusedTagNode(targetNodeId)) {
        set({ loadingTagDefinitions: false });
      }
      return get().tagDefinitionsByNode[targetNodeId] ?? get().tagDefinitions;
    }
  },

  upsertTagDefinition: async (req, nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(targetNodeId);
    const raw = await client.upsertTagDefinition(req);
    const saved = normalizeSessionTagDefinition(raw);
    set((prev) => {
      const focused = isFocusedTagNode(targetNodeId);
      const baseDefs =
        prev.tagDefinitionsByNode[targetNodeId] ??
        (focused ? prev.tagDefinitions : []);
      const exists = baseDefs.some((t) => t.tagId === saved.tagId);
      const nextDefs = exists
        ? baseDefs.map((t) => (t.tagId === saved.tagId ? saved : t))
        : [...baseDefs, saved];
      return {
        tagDefinitionsByNode: {
          ...prev.tagDefinitionsByNode,
          [targetNodeId]: nextDefs,
        },
        ...(focused ? { tagDefinitions: nextDefs } : {}),
      };
    });
    return saved;
  },

  deleteTagDefinition: async (tagId, nodeId) => {
    const id = tagId.trim();
    if (!id) return;
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(targetNodeId);
    await client.deleteTagDefinition(id);
    set((prev) => {
      const focused = isFocusedTagNode(targetNodeId);
      const baseDefs =
        prev.tagDefinitionsByNode[targetNodeId] ??
        (focused ? prev.tagDefinitions : []);
      const nextNodeDefs = baseDefs.filter((t) => t.tagId !== id);
      const ownsViewSession = Boolean(
        prev.view.session &&
          doesSessionBelongToNode(prev.view.session.sessionId, targetNodeId, prev),
      );
      return {
        tagDefinitionsByNode: {
          ...prev.tagDefinitionsByNode,
          [targetNodeId]: nextNodeDefs,
        },
        ...(focused
          ? {
              tagDefinitions: nextNodeDefs,
              draftTagIds: prev.draftTagIds.filter((item) => item !== id),
            }
          : {}),
        sessions: prev.sessions.map((s) =>
          doesSessionBelongToNode(s.sessionId, targetNodeId, prev)
            ? {
                ...s,
                tags: (s.tags ?? []).filter((b) => b.tagId !== id),
              }
            : s,
        ),
        sessionsByNode: mapSessionsInBuckets(prev.sessionsByNode, (s, nid) =>
          nid === targetNodeId
            ? { ...s, tags: (s.tags ?? []).filter((b) => b.tagId !== id) }
            : s,
        ),
        view:
          prev.view.session && ownsViewSession
            ? {
                ...prev.view,
                session: {
                  ...prev.view.session,
                  tags: (prev.view.session.tags ?? []).filter((b) => b.tagId !== id),
                },
              }
            : prev.view,
      };
    });
    void useProjectStore
      .getState()
      .loadRegisteredRepos('', targetNodeId !== 'default' ? targetNodeId : undefined);
  },

  batchDeleteTagDefinitions: async (tagIds, nodeId) => {
    const uniqueIds = Array.from(
      new Set(tagIds.map((id) => id.trim()).filter((id) => id.length > 0)),
    );
    if (uniqueIds.length === 0) {
      return {
        deletedCount: 0,
        affectedSessionCount: 0,
        affectedRepoCount: 0,
      };
    }
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(targetNodeId);
    let result: BatchDeleteTagDefinitionsResult;
    const isUnimplementedErr = (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /UNIMPLEMENTED/i.test(msg) || /\bHTTP\s+(404|501)\b/i.test(msg);
    };

    if (typeof client.batchDeleteTagDefinitions === 'function') {
      try {
        result = await client.batchDeleteTagDefinitions({ tagIds: uniqueIds });
      } catch (err) {
        if (!isUnimplementedErr(err)) throw err;
        let deletedCount = 0;
        for (const id of uniqueIds) {
          await client.deleteTagDefinition(id);
          deletedCount += 1;
        }
        result = {
          deletedCount,
          affectedSessionCount: 0,
          affectedRepoCount: 0,
        };
      }
    } else {
      let deletedCount = 0;
      for (const id of uniqueIds) {
        await client.deleteTagDefinition(id);
        deletedCount += 1;
      }
      result = {
        deletedCount,
        affectedSessionCount: 0,
        affectedRepoCount: 0,
      };
    }

    const removedSet = new Set(uniqueIds);
    set((prev) => {
      const focused = isFocusedTagNode(targetNodeId);
      const baseDefs =
        prev.tagDefinitionsByNode[targetNodeId] ??
        (focused ? prev.tagDefinitions : []);
      const nextNodeDefs = baseDefs.filter((t) => !removedSet.has(t.tagId));
      const ownsViewSession = Boolean(
        prev.view.session &&
          doesSessionBelongToNode(prev.view.session.sessionId, targetNodeId, prev),
      );
      return {
        tagDefinitionsByNode: {
          ...prev.tagDefinitionsByNode,
          [targetNodeId]: nextNodeDefs,
        },
        ...(focused
          ? {
              tagDefinitions: nextNodeDefs,
              draftTagIds: prev.draftTagIds.filter((item) => !removedSet.has(item)),
            }
          : {}),
        sessions: prev.sessions.map((s) =>
          doesSessionBelongToNode(s.sessionId, targetNodeId, prev)
            ? {
                ...s,
                tags: (s.tags ?? []).filter((b) => !removedSet.has(b.tagId)),
              }
            : s,
        ),
        sessionsByNode: mapSessionsInBuckets(prev.sessionsByNode, (s, nid) =>
          nid === targetNodeId
            ? { ...s, tags: (s.tags ?? []).filter((b) => !removedSet.has(b.tagId)) }
            : s,
        ),
        view:
          prev.view.session && ownsViewSession
            ? {
                ...prev.view,
                session: {
                  ...prev.view.session,
                  tags: (prev.view.session.tags ?? []).filter((b) => !removedSet.has(b.tagId)),
                },
              }
            : prev.view,
      };
    });
    void get().loadTagDefinitions(targetNodeId);
    void useProjectStore
      .getState()
      .loadRegisteredRepos('', targetNodeId !== 'default' ? targetNodeId : undefined);
    return result;
  },

  mergeTagDefinitions: async (req, nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(targetNodeId);
    if (typeof client.mergeTagDefinitions !== 'function') {
      throw new Error('UNIMPLEMENTED: SessionService.MergeTagDefinitions is unavailable');
    }
    const result: MergeTagDefinitionsResult = await client.mergeTagDefinitions(req);
    const mergedSourceSet = new Set(
      (req.sourceTagIds ?? []).map((id) => id.trim()).filter((id) => id && id !== req.targetTagId),
    );
    const remapSessionTags = (s: SessionSummary__Output): SessionSummary__Output => {
      const existingTags = s.tags ?? [];
      if (!existingTags.some((b) => mergedSourceSet.has(b.tagId))) return s;
      const seen = new Set<string>();
      const nextTags = [];
      for (const binding of existingTags) {
        if (mergedSourceSet.has(binding.tagId)) {
          if (!seen.has(req.targetTagId)) {
            seen.add(req.targetTagId);
            nextTags.push({
              ...binding,
              tagId: req.targetTagId,
              name: result.targetTag?.name || binding.name,
            });
          }
        } else if (!seen.has(binding.tagId)) {
          seen.add(binding.tagId);
          nextTags.push(binding);
        }
      }
      return { ...s, tags: nextTags };
    };
    set((prev) => {
      const focused = isFocusedTagNode(targetNodeId);
      const baseDefs =
        prev.tagDefinitionsByNode[targetNodeId] ??
        (focused ? prev.tagDefinitions : []);
      const nextNodeDefs = baseDefs
        .filter((t) => !mergedSourceSet.has(t.tagId))
        .map((t) => (result.targetTag && t.tagId === result.targetTag.tagId ? result.targetTag : t));
      const ownsViewSession = Boolean(
        prev.view.session &&
          doesSessionBelongToNode(prev.view.session.sessionId, targetNodeId, prev),
      );
      return {
        tagDefinitionsByNode: {
          ...prev.tagDefinitionsByNode,
          [targetNodeId]: nextNodeDefs,
        },
        ...(focused
          ? {
              tagDefinitions: nextNodeDefs,
              draftTagIds: Array.from(
                new Set(
                  prev.draftTagIds.map((id) => (mergedSourceSet.has(id) ? req.targetTagId : id)),
                ),
              ),
            }
          : {}),
        sessions: prev.sessions.map((s) =>
          doesSessionBelongToNode(s.sessionId, targetNodeId, prev) ? remapSessionTags(s) : s,
        ),
        sessionsByNode: mapSessionsInBuckets(prev.sessionsByNode, (s, nid) =>
          nid === targetNodeId ? remapSessionTags(s) : s,
        ),
        view:
          prev.view.session && ownsViewSession
            ? {
                ...prev.view,
                session: remapSessionTags(prev.view.session),
              }
            : prev.view,
      };
    });
    void useProjectStore
      .getState()
      .loadRegisteredRepos('', targetNodeId !== 'default' ? targetNodeId : undefined);
    await Promise.all([
      get().loadTagDefinitions(targetNodeId),
      get().refreshSessions('', '', targetNodeId),
    ]);
    return result;
  },

  batchUpdateSessionTags: async (req, nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(targetNodeId);
    if (typeof client.batchUpdateSessionTags !== 'function') {
      throw new Error('UNIMPLEMENTED: SessionService.BatchUpdateSessionTags is unavailable');
    }
    const result: BatchUpdateSessionTagsResult = await client.batchUpdateSessionTags(req);
    await Promise.all([
      get().loadTagDefinitions(targetNodeId),
      get().refreshSessions('', '', targetNodeId),
    ]);
    return result;
  },

  updateSessionMetadata: async (req, nodeId) => {
    const targetNodeId = resolveTargetNodeForSession(req.sessionId, nodeId, get());
    const client = getScopedSessionClient(targetNodeId);
    const raw = await client.updateSessionMetadata(req);
    const updated = normalizeSessionSummary(raw);
    set((prev) => {
      let subChanged = false;
      const nextSubMap: Record<string, SessionSummary__Output[]> = {
        ...prev.subSessionsByParentId,
      };
      for (const [parentId, list] of Object.entries(prev.subSessionsByParentId)) {
        if (list.some((item) => item.sessionId === updated.sessionId)) {
          nextSubMap[parentId] = list.map((item) =>
            item.sessionId === updated.sessionId ? updated : item,
          );
          subChanged = true;
        }
      }
      const nextByNode = mapSessionsInBuckets(prev.sessionsByNode, (item, nid) =>
        nid === targetNodeId && item.sessionId === updated.sessionId ? updated : item,
      );
      const nextRemoteSearchByNode = mapSessionsInBuckets(
        prev.remoteSearchSessionsByNode,
        (item, nid) =>
          nid === targetNodeId && item.sessionId === updated.sessionId ? updated : item,
      );
      return {
        sessions: prev.sessions.map((item) =>
          item.sessionId === updated.sessionId ? updated : item,
        ),
        sessionsByNode: nextByNode,
        remoteSearchSessionsByNode: nextRemoteSearchByNode,
        view:
          prev.view.session?.sessionId === updated.sessionId
            ? {
                ...prev.view,
                session: updated,
              }
            : prev.view,
        ...(subChanged ? { subSessionsByParentId: nextSubMap } : {}),
      };
    });
    return updated;
  },

  loadSubSessions: async (parentSessionId, options) => {
    const normalizedParentId = parentSessionId.trim();
    if (!normalizedParentId) return [];
    const targetNodeId = resolveTargetNodeForSession(normalizedParentId, options?.nodeId, get());
    if (options?.dedupe) {
      const existing = inFlightSubSessionLoadByParent.get(normalizedParentId);
      if (existing) {
        return existing;
      }
    }
    const gen = (subSessionLoadGenByParent.get(normalizedParentId) ?? 0) + 1;
    subSessionLoadGenByParent.set(normalizedParentId, gen);

    set((prev) => ({
      loadingSubSessionsByParentId: {
        ...prev.loadingSubSessionsByParentId,
        [normalizedParentId]: true,
      },
    }));

    let task!: Promise<SessionSummary__Output[]>;
    task = (async (): Promise<SessionSummary__Output[]> => {
      try {
        const list = await getScopedSessionClient(targetNodeId).listSessions({
          parentSessionId: normalizedParentId,
          includeSubsessions: true,
        });
        if (subSessionLoadGenByParent.get(normalizedParentId) !== gen) {
          return get().subSessionsByParentId[normalizedParentId] ?? [];
        }
        const normalized = sortSubSessionsDesc(
          (list ?? [])
            .map((item) => normalizeSessionSummary(item))
            .filter(
              (item) =>
                item.parentSessionId === normalizedParentId ||
                (isSubSessionSummary(item) && !item.parentSessionId),
            ),
        );
        set((prev) => {
          const nextLoading = { ...prev.loadingSubSessionsByParentId };
          delete nextLoading[normalizedParentId];
          return {
            subSessionsByParentId: {
              ...prev.subSessionsByParentId,
              [normalizedParentId]: normalized,
            },
            loadingSubSessionsByParentId: nextLoading,
          };
        });
        return normalized;
      } catch {
        if (subSessionLoadGenByParent.get(normalizedParentId) === gen) {
          set((prev) => {
            const nextLoading = { ...prev.loadingSubSessionsByParentId };
            delete nextLoading[normalizedParentId];
            return { loadingSubSessionsByParentId: nextLoading };
          });
        }
        return get().subSessionsByParentId[normalizedParentId] ?? [];
      } finally {
        if (inFlightSubSessionLoadByParent.get(normalizedParentId) === task) {
          inFlightSubSessionLoadByParent.delete(normalizedParentId);
        }
      }
    })();

    inFlightSubSessionLoadByParent.set(normalizedParentId, task);
    return task;
  },

  upsertSubSession: (rawSubSession) => {
    const subSession = normalizeSessionSummary(rawSubSession);
    const parentId = subSession.parentSessionId.trim();
    if (!parentId || !subSession.sessionId) return;
    set((prev) => {
      const existing = prev.subSessionsByParentId[parentId] ?? [];
      const idx = existing.findIndex((s) => s.sessionId === subSession.sessionId);
      const nextList =
        idx >= 0
          ? existing.map((s, i) => (i === idx ? subSession : s))
          : [subSession, ...existing];
      return {
        subSessionsByParentId: {
          ...prev.subSessionsByParentId,
          [parentId]: sortSubSessionsDesc(nextList),
        },
      };
    });
  },

  removeSubSession: (parentSessionId, subSessionId) => {
    if (!subSessionId) return;
    set((prev) => {
      const nextMap = { ...prev.subSessionsByParentId };
      let changed = false;
      const targetParents = parentSessionId
        ? [parentSessionId]
        : Object.keys(prev.subSessionsByParentId);
      for (const pid of targetParents) {
        const list = nextMap[pid];
        if (!list) continue;
        const filtered = list.filter((item) => item.sessionId !== subSessionId);
        if (filtered.length !== list.length) {
          nextMap[pid] = filtered;
          changed = true;
        }
      }
      if (!changed) return prev;
      return { subSessionsByParentId: nextMap };
    });
  },

  cancelSubSession: async (subSessionId, reason = 'user_cancel_subsession') => {
    const response = await get().sendCommand({
      sessionId: subSessionId,
      interrupt: { reason },
    });
    const parentId = findParentSessionIdForSub(subSessionId, get());
    if (parentId) {
      set((prev) => {
        const list = prev.subSessionsByParentId[parentId];
        if (!list) return prev;
        return {
          subSessionsByParentId: {
            ...prev.subSessionsByParentId,
            [parentId]: list.map((item) =>
              item.sessionId === subSessionId
                ? {
                    ...item,
                    subsessionState: 'cancelled',
                    turnStatus: 'TURN_STATUS_ABORTED',
                  }
                : item,
            ),
          },
        };
      });
      void get().loadSubSessions(parentId);
    }
    return response;
  },

  focusExternalSubagent: (subagentId) => {
    const clean = (subagentId ?? '').trim();
    set({ activeSubagentId: clean || null });
  },

  cancelExternalSubagent: async (subagentId, parentSessionId) => {
    const cleanSubId = subagentId.trim();
    const targetSessionId = (
      parentSessionId ||
      get().view.session?.sessionId ||
      get().activeSessionId ||
      ''
    ).trim();
    if (!targetSessionId || !cleanSubId) {
      throw new Error('缺少会话或子代理标识，无法中止');
    }
    return get().sendCommand({
      sessionId: targetSessionId,
      cancelSubagent: { subagentId: cleanSubId },
    });
  },

  takeoverSession: async (sessionId, options) => {
    const targetId = sessionId.trim();
    if (!targetId) return null;
    const applyLocalMode = (mode: SessionSummary__Output['controlMode']) => {
      set((prev) => {
        const nextViewSession =
          prev.view.session?.sessionId === targetId
            ? { ...prev.view.session, controlMode: mode, controlUpdatedUnixMs: String(Date.now()) }
            : prev.view.session;
        const nextSubMap: Record<string, SessionSummary__Output[]> = {};
        let subChanged = false;
        for (const [pid, list] of Object.entries(prev.subSessionsByParentId)) {
          if (list.some((item) => item.sessionId === targetId)) {
            subChanged = true;
            nextSubMap[pid] = list.map((item) =>
              item.sessionId === targetId
                ? { ...item, controlMode: mode, controlUpdatedUnixMs: String(Date.now()) }
                : item,
            );
          } else {
            nextSubMap[pid] = list;
          }
        }
        return {
          ...(nextViewSession !== prev.view.session
            ? { view: { ...prev.view, session: nextViewSession } }
            : {}),
          ...(subChanged ? { subSessionsByParentId: nextSubMap } : {}),
        };
      });
    };
    try {
      const resp = await get().sendCommand({
        sessionId: targetId,
        takeoverSession: {
          interruptActiveTurn: Boolean(options?.interruptActiveTurn),
          reason: options?.reason ?? '',
        },
      });
      applyLocalMode('SESSION_CONTROL_MODE_USER_TAKEN_OVER');
      return resp;
    } catch (err) {
      const grpcCode = (err as { grpcCode?: unknown; code?: unknown } | null)?.grpcCode ??
        (err as { code?: unknown } | null)?.code;
      const msg = err instanceof Error ? err.message : String(err ?? '');
      // BUG 0115：严格收窄至明确的 UNIMPLEMENTED / 旧版无此命令才回退，绝不在宽泛 unknown 错误下伪造接管成功。
      const isLegacyUnsupported =
        grpcCode === 12 ||
        grpcCode === 'UNIMPLEMENTED' ||
        /\bUNIMPLEMENTED\b|command payload is required|unknown (service|method)/i.test(msg);
      if (isLegacyUnsupported) {
        applyLocalMode('SESSION_CONTROL_MODE_USER_TAKEN_OVER');
        return null;
      }
      throw err;
    }
  },

  releaseSessionControl: async (sessionId, options) => {
    const targetId = sessionId.trim();
    if (!targetId) return null;
    const applyLocalMode = (mode: SessionSummary__Output['controlMode']) => {
      set((prev) => {
        const nextViewSession =
          prev.view.session?.sessionId === targetId
            ? { ...prev.view.session, controlMode: mode, controlUpdatedUnixMs: String(Date.now()) }
            : prev.view.session;
        const nextSubMap: Record<string, SessionSummary__Output[]> = {};
        let subChanged = false;
        for (const [pid, list] of Object.entries(prev.subSessionsByParentId)) {
          if (list.some((item) => item.sessionId === targetId)) {
            subChanged = true;
            nextSubMap[pid] = list.map((item) =>
              item.sessionId === targetId
                ? { ...item, controlMode: mode, controlUpdatedUnixMs: String(Date.now()) }
                : item,
            );
          } else {
            nextSubMap[pid] = list;
          }
        }
        return {
          ...(nextViewSession !== prev.view.session
            ? { view: { ...prev.view, session: nextViewSession } }
            : {}),
          ...(subChanged ? { subSessionsByParentId: nextSubMap } : {}),
        };
      });
    };
    try {
      const resp = await get().sendCommand({
        sessionId: targetId,
        releaseSessionControl: {
          interruptIfRunning: Boolean(options?.interruptIfRunning),
          handbackNote: options?.handbackNote ?? '',
        },
      });
      applyLocalMode('SESSION_CONTROL_MODE_AI_MANAGED');
      return resp;
    } catch (err) {
      const grpcCode = (err as { grpcCode?: unknown; code?: unknown } | null)?.grpcCode ??
        (err as { code?: unknown } | null)?.code;
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const isLegacyUnsupported =
        grpcCode === 12 ||
        grpcCode === 'UNIMPLEMENTED' ||
        /\bUNIMPLEMENTED\b|command payload is required|unknown (service|method)/i.test(msg);
      if (isLegacyUnsupported) {
        applyLocalMode('SESSION_CONTROL_MODE_AI_MANAGED');
        return null;
      }
      throw err;
    }
  },

  selectSession: async (sessionId, nodeId, options) => {
    const prevState = get();
    const prevId = prevState.activeSessionId;
    const prevNodeId =
      prevState.activeSessionKey?.nodeId ||
      (prevId ? prevState.nodeIdBySessionId[prevId] : undefined) ||
      resolveFocusedOrDefaultNodeId();
    const targetNodeId = resolveTargetNodeForSession(sessionId, nodeId, prevState);
    const client = getScopedSessionClient(targetNodeId);
    const gen = ++selectSessionGen;
    historyWindowEpoch += 1;
    clearActiveSessionNoticeReconcileTimers();

    // 切换会话前先冲刷上一会话仍在批处理窗口内排队的流式帧。
    get().flushPendingFrames();

    // 同步 focusedNodeId 不变式：切入具名会话时原子同步 focusedNodeId / activeNodeId，绝不篡改 viewScope。
    if (targetNodeId && targetNodeId !== 'default') {
      useConnectionStore.getState().syncFocusedNodeForSession(targetNodeId);
    }

    const switchingSession =
      prevId !== sessionId || (prevState.activeSessionKey?.nodeId ?? '') !== targetNodeId;
    if (switchingSession) {
      // 切换会话（含命中缓存视图）时立刻清除旧 Watch 附着标记，直到新 WatchSession 真正收到 watchAttached/实时帧，
      // 防止缓存里的历史 runtimeState.revision 阻断切换窗口期到达的合法 Notice（Q-04）。
      liveWatchAttachedScope = null;
    }
    if (prevId && switchingSession) {
      markSessionReadIfNeeded(prevId, resolveSessionKnownLatestSeq(prevId, get()), prevNodeId, {
        immediate: true,
      });
      void flushPendingDraftPersistence();
      beforeLeaveSession(prevId, prevNodeId);
      const prevClient = getScopedSessionClient(prevNodeId);
      if (typeof prevClient.unwatchSession === 'function') {
        void prevClient.unwatchSession(prevId).catch(() => {});
      }
    }

    const knownSummaryForTarget = findSessionSummaryForNode(sessionId, targetNodeId, get());
    const cachedTargetView = switchingSession
      ? getValidatedCachedSessionView(targetNodeId, sessionId, knownSummaryForTarget)
      : null;

    // 必须在 set(...) 之前开启对话优先入场门禁，确保 Zustand 同步订阅者（如 Providers.unsubSessionFocus）
    // 在切会话第 0ms 即观测到门禁活跃态，不提前抢跑右侧与看板 RPC（spec/0020 · P0-3 / P0-5）。
    const isTargetArchived = Number(knownSummaryForTarget?.archivedUnixMs ?? 0) > 0;
    if (switchingSession) {
      if (isTargetArchived) {
        cancelConversationEntrance();
      } else if (options?.entranceMode !== 'none') {
        const entranceMode =
          options?.entranceMode === 'welcome-handoff'
            ? 'welcome-handoff'
            : options?.entranceMode === 'new-session'
              ? 'new-session'
              : isRightSideStageMounted()
                ? 'session-switch'
                : 'route-enter';
        beginConversationEntrance(sessionId, { mode: entranceMode });
      }
    }

    set((prev) => {
      // 切离上一会话前，将已落定空闲态视图写入有界 LRU 缓存（严格要求非加载中、无活跃轮、非运行态、零待决审批；BUG 0207 · Q-S6）。
      if (
        prevId &&
        switchingSession &&
        !prev.loadingSnapshot &&
        prev.view.session?.sessionId === prevId
      ) {
        cacheSessionView(prevNodeId, prevId, prev.view);
      }
      let nextSessions = prev.sessions;
      let nextSessionsByNode = prev.sessionsByNode;
      if (prevId && prevId !== sessionId && prev.view.session?.sessionId === prevId) {
        const prevViewSession = prev.view.session;
        const prevTurnStatus = resolveAuthoritativeTurnStatus(
          prev.view.turnStatus,
          prevViewSession.turnStatus,
        );
        const patched = patchSessionSummaryInTopAndBuckets(
          prev.sessions,
          prev.sessionsByNode,
          prevId,
          prevNodeId,
          (cur) => {
            const merged = mergeSessionSummaryMonotonic(cur, {
              ...cur,
              ...prevViewSession,
              turnStatus: prevTurnStatus,
              latestSeq:
                parseSeqNumber(prev.view.latestSeq) > parseSeqNumber(prevViewSession.latestSeq)
                  ? prev.view.latestSeq
                  : prevViewSession.latestSeq,
            });
            return merged.turnStatus !== cur.turnStatus ||
              merged.latestSeq !== cur.latestSeq ||
              merged.lastReadSeq !== cur.lastReadSeq ||
              merged.updatedUnixMs !== cur.updatedUnixMs
              ? merged
              : null;
          },
        );
        nextSessions = patched.nextSessions;
        nextSessionsByNode = patched.nextSessionsByNode;
      }
      let nextInitialView: SessionViewState | null = null;
      if (switchingSession) {
        if (cachedTargetView) {
          const mergedCached = mergePendingOptimisticTurnIntoView(sessionId, cachedTargetView);
          const filteredCachedApprovals = filterOutOptimisticallyDismissedApprovals(
            sessionId,
            mergedCached.pendingApprovals,
          );
          nextInitialView =
            filteredCachedApprovals === mergedCached.pendingApprovals
              ? mergedCached
              : { ...mergedCached, pendingApprovals: filteredCachedApprovals };
        } else {
          nextInitialView = mergePendingOptimisticTurnIntoView(sessionId, {
            ...createEmptySessionViewState(),
            session: findSessionSummaryForNode(sessionId, targetNodeId, {
              sessions: nextSessions,
              sessionsByNode: nextSessionsByNode,
              subSessionsByParentId: prev.subSessionsByParentId,
              view: prev.view,
            }),
          });
        }
      }
      return {
        sessions: nextSessions,
        sessionsByNode: nextSessionsByNode,
        activeSessionId: sessionId,
        activeSessionKey: { nodeId: targetNodeId, sessionId },
        nodeIdBySessionId:
          prev.nodeIdBySessionId[sessionId] === targetNodeId
            ? prev.nodeIdBySessionId
            : { ...prev.nodeIdBySessionId, [sessionId]: targetNodeId },
        activeSubagentId: null,
        ...(nextInitialView
          ? {
              view: nextInitialView,
              committedTurns: nextInitialView.committedTurns,
              activeTurn: nextInitialView.activeTurn,
            }
          : {}),
        loadingSnapshot: !cachedTargetView,
        ...(cachedTargetView
          ? { snapshotHydrationEpoch: prev.snapshotHydrationEpoch + 1 }
          : {}),
        loadingOlderMessages: false,
        olderMessagesError: null,
        sendingCommand: (prev.inFlightCommandsBySession[sessionId] ?? 0) > 0,
        streamGapNotice: null,
      };
    });
    if (switchingSession) {
      enterSessionOptimistic(sessionId, undefined, targetNodeId);
    }
    markSessionReadIfNeeded(sessionId, resolveSessionKnownLatestSeq(sessionId, get()), targetNodeId);

    // 已知顶层会话的子会话列表收口至门禁释放后加载（非浏览器环境或无门禁时立即执行），
    // 防止对话入场动画期间抢占主线程与 RPC 信道，并配合 SessionChatPage 基线守卫杜绝误弹看板。
    const preloadedSubSessions = Boolean(
      knownSummaryForTarget && !isSubSessionSummary(knownSummaryForTarget),
    );
    if (preloadedSubSessions) {
      registerDeferredRightSideAction(sessionId, 'load-subsessions', () => {
        const triggerLoad = () => {
          if (get().activeSessionId === sessionId) {
            void get().loadSubSessions(sessionId, { nodeId: targetNodeId });
          }
        };
        if (isBrowserAsyncRenderRuntime()) {
          scheduleAfterPaintTransition(triggerLoad, 1);
        } else {
          triggerLoad();
        }
      });
    }

    try {
      const acceptRecap = beginRecapSelection(sessionId);
      const snapshot = await client.getSessionSnapshot(sessionId, 200);
      clearSessionRecentlyDeleted(sessionId);
      // BUG 0199: 代次、活跃会话与多设备 nodeId 校验严格前置到 hydrateSessionSnapshot 与
      // reconcileSessionDeliveryLocalPayloads 之前，避免快速连切时过期快照在主线程空跑水合。
      const isCurrentActive =
        selectSessionGen === gen &&
        get().activeSessionId === sessionId &&
        (get().activeSessionKey?.nodeId ?? targetNodeId) === targetNodeId;
      if (!isCurrentActive) {
        const staleSanitizeCtx = buildSessionRightSideSanitizeContext(
          snapshot.session ?? findSessionSummaryForNode(sessionId, targetNodeId, get()),
        );
        hydrateSessionFromServer(sessionId, snapshot.rightSideState, staleSanitizeCtx, {
          nodeId: targetNodeId,
          isCurrentActive: false,
        });
        return createEmptySessionViewState();
      }

      const seededDrafts = seedDeliveryDraftsForSession(sessionId);
      const hydrated = hydrateSessionSnapshot(snapshot, seededDrafts);
      if (snapshot.deliveryQueue) {
        reconcileSessionDeliveryLocalPayloads(sessionId, hydrated.remoteQueue, hydrated.deliveryDrafts);
      }
      const rightSideSanitizeCtx = buildSessionRightSideSanitizeContext(
        hydrated.session ?? findSessionSummaryForNode(sessionId, targetNodeId, get()),
      );
      acceptRecap(snapshot.recap, snapshot.recapStatus ?? null);
      useTerminalStore
        .getState()
        .hydrateSessionTasks(sessionId, snapshot.sessionTasks ?? [], targetNodeId);
      const connState = useConnectionStore.getState();
      const draftNodeKey =
        (targetNodeId && targetNodeId !== 'default' ? targetNodeId : '') ||
        connState.focusedNodeId ||
        connState.activeNodeId ||
        connState.connection.endpointAddress ||
        'default';
      hydrateDraftFromServer(sessionDraftKey(draftNodeKey, sessionId), snapshot.composerDraft);

      const commitHydratedState = () => {
        set((prev) => {
          const baseHydrated =
            cachedTargetView &&
            prev.view.session?.sessionId === sessionId &&
            prev.committedTurns === cachedTargetView.committedTurns &&
            canReuseCachedCommittedTurns(cachedTargetView, hydrated)
              ? {
                  ...hydrated,
                  committedTurns: cachedTargetView.committedTurns,
                  items: cachedTargetView.items,
                }
              : hydrated;
          const mergedOptimistic = mergePendingOptimisticTurnIntoView(sessionId, baseHydrated);
          const prunedDismissed = pruneOptimisticallyDismissedApprovalsFromSnapshot(
            sessionId,
            mergedOptimistic.pendingApprovals,
            mergedOptimistic,
          );
          const prunedSubmitted = pruneSubmittedQuestionToolIdsFromSnapshot(
            sessionId,
            mergedOptimistic,
          );
          const filteredApprovals = filterOutOptimisticallyDismissedApprovals(
            sessionId,
            mergedOptimistic.pendingApprovals,
          );
          const finalHydrated =
            filteredApprovals === mergedOptimistic.pendingApprovals
              ? mergedOptimistic
              : { ...mergedOptimistic, pendingApprovals: filteredApprovals };
          cacheSessionView(targetNodeId, sessionId, finalHydrated);
          const parentId = finalHydrated.session?.parentSessionId?.trim() ?? '';
          const nextIdsMap = syncSessionApprovalsInMap(
            prev.pendingApprovalIdsBySession,
            sessionId,
            finalHydrated.pendingApprovals,
            parentId,
            prev.pendingApprovalBySession,
          );
          const nextPending = derivePendingCounts(nextIdsMap, prev.pendingApprovalBySession);
          const hydratedWaiting = isViewWaitingForDecision(finalHydrated, sessionId);
          const nextDecisionMap = setSessionPendingDecision(
            prev.pendingDecisionBySession,
            sessionId,
            hydratedWaiting,
          );
          let nextSessions = prev.sessions;
          let nextSessionsByNode = prev.sessionsByNode;
          if (finalHydrated.session) {
            const target = finalHydrated.session;
            const authoritativeTurnStatus = resolveAuthoritativeTurnStatus(
              finalHydrated.turnStatus,
              target.turnStatus,
            );
            const authoritativeLatestSeq =
              parseSeqNumber(finalHydrated.latestSeq) > parseSeqNumber(target.latestSeq)
                ? finalHydrated.latestSeq
                : target.latestSeq;
            const authoritativeFgPhase =
              resolveEffectiveForegroundPhase(finalHydrated) ?? target.foregroundPhase;
            const patched = patchSessionSummaryInTopAndBuckets(
              prev.sessions,
              prev.sessionsByNode,
              target.sessionId,
              targetNodeId,
              (cur) => {
                const mergedSummary = mergeSessionSummaryMonotonic(cur, {
                  ...cur,
                  title: target.title || cur.title,
                  providerId: target.providerId,
                  harnessKind: target.harnessKind,
                  harnessCapabilities: target.harnessCapabilities,
                  modelProvider: target.modelProvider,
                  modelId: target.modelId,
                  configOptions: target.configOptions,
                  activeSegmentId: target.activeSegmentId,
                  segmentCount: target.segmentCount,
                  pendingContinuationId: target.pendingContinuationId,
                  continuationState: target.continuationState,
                  activeTurnId: target.activeTurnId,
                  turnStatus: authoritativeTurnStatus,
                  latestSeq: authoritativeLatestSeq,
                  lastReadSeq: target.lastReadSeq,
                  updatedUnixMs: target.updatedUnixMs || cur.updatedUnixMs,
                  undoCount: target.undoCount,
                  redoCount: target.redoCount,
                  waitingForDecision: hydratedWaiting,
                  ...(authoritativeFgPhase &&
                  authoritativeFgPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
                    ? { foregroundPhase: authoritativeFgPhase }
                    : {}),
                  editDiff: target.editDiff,
                });
                return cur.title !== mergedSummary.title ||
                  cur.turnStatus !== mergedSummary.turnStatus ||
                  cur.latestSeq !== mergedSummary.latestSeq ||
                  cur.lastReadSeq !== mergedSummary.lastReadSeq ||
                  cur.updatedUnixMs !== mergedSummary.updatedUnixMs ||
                  cur.activeTurnId !== mergedSummary.activeTurnId ||
                  cur.activeSegmentId !== mergedSummary.activeSegmentId ||
                  cur.segmentCount !== mergedSummary.segmentCount ||
                  cur.pendingContinuationId !== mergedSummary.pendingContinuationId ||
                  cur.continuationState !== mergedSummary.continuationState ||
                  cur.providerId !== mergedSummary.providerId ||
                  cur.harnessKind !== mergedSummary.harnessKind ||
                  cur.modelProvider !== mergedSummary.modelProvider ||
                  cur.modelId !== mergedSummary.modelId ||
                  cur.undoCount !== mergedSummary.undoCount ||
                  cur.redoCount !== mergedSummary.redoCount ||
                  cur.waitingForDecision !== mergedSummary.waitingForDecision ||
                  cur.foregroundPhase !== mergedSummary.foregroundPhase ||
                  !areSessionEditDiffsEqual(cur.editDiff, mergedSummary.editDiff)
                  ? mergedSummary
                  : null;
              },
            );
            nextSessions = patched.nextSessions;
            nextSessionsByNode = patched.nextSessionsByNode;
          }
          return {
            sessions: nextSessions,
            sessionsByNode: nextSessionsByNode,
            firstMessageBySession: reconcileFirstMessage(prev, sessionId, finalHydrated),
            view: finalHydrated,
            committedTurns: finalHydrated.committedTurns,
            activeTurn: finalHydrated.activeTurn,
            loadingSnapshot: false,
            snapshotHydrationEpoch: prev.snapshotHydrationEpoch + 1,
            pendingApprovalIdsBySession: nextIdsMap,
            pendingApprovalBySession: nextPending,
            pendingDecisionBySession: nextDecisionMap,
            ...(prunedDismissed
              ? { optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord() }
              : {}),
            ...(prunedSubmitted
              ? { submittedQuestionToolIdsBySession: buildSubmittedQuestionToolIdsRecord() }
              : {}),
          };
        });
      };

      if (Number(hydrated.session?.archivedUnixMs ?? 0) > 0) {
        cancelConversationEntrance(sessionId);
      }

      if (isBrowserAsyncRenderRuntime()) {
        // 对话内容优先提交上屏；服务端 RightSide 快照写入热缓存，若当前会话仍处于对话入场门禁期，
        // 则自动排入 'right-side-projection' 延迟队列，待对话动画落稳后再原子投影（spec/0020）。
        startTransition(commitHydratedState);
        hydrateSessionFromServer(sessionId, snapshot.rightSideState, rightSideSanitizeCtx, {
          nodeId: targetNodeId,
          isCurrentActive: true,
        });
      } else {
        hydrateSessionFromServer(sessionId, snapshot.rightSideState, rightSideSanitizeCtx, {
          nodeId: targetNodeId,
          isCurrentActive: true,
        });
        commitHydratedState();
      }

      markSessionReadIfNeeded(
        sessionId,
        Math.max(
          parseSeqNumber(hydrated.latestSeq),
          parseSeqNumber(hydrated.session?.latestSeq),
        ),
        targetNodeId,
      );

      if (hydrated.session) {
        if (isSubSessionSummary(hydrated.session)) {
          get().upsertSubSession(hydrated.session);
        } else if (!preloadedSubSessions) {
          registerDeferredRightSideAction(sessionId, 'load-subsessions', () => {
            const triggerLoad = () => {
              if (get().activeSessionId === sessionId) {
                void get().loadSubSessions(sessionId, { nodeId: targetNodeId });
              }
            };
            if (isBrowserAsyncRenderRuntime()) {
              scheduleAfterPaintTransition(triggerLoad, 1);
            } else {
              triggerLoad();
            }
          });
        }
      }

      await client.watchSession(sessionId, hydrated.latestSeq || '0');
      return hydrated;
    } catch (err) {
      cancelRecapSelection(sessionId);
      const existingSummary = findSessionSummaryInStore(sessionId, get());
      if (isSessionNotFoundError(err)) {
        cancelConversationEntrance(sessionId);
        clearPhaseTrackingForSession(sessionId, targetNodeId);
        markSessionRecentlyDeleted(sessionId);
        handleSessionDeleted(sessionId, targetNodeId);
        useUiStore.getState().removeSessionReadSeq(sessionId, targetNodeId);
        if (selectSessionGen === gen && get().activeSessionId === sessionId) {
          const empty = createEmptySessionViewState();
          set({
            activeSessionId: null,
            activeSessionKey: null,
            activeSubagentId: null,
            view: empty,
            committedTurns: empty.committedTurns,
            activeTurn: empty.activeTurn,
            loadingSnapshot: false,
            loadingOlderMessages: false,
            streamGapNotice: null,
          });
          enterSessionOptimistic(null, undefined, targetNodeId);
          resetWorkspaceIfOwnedByDeletedSession(existingSummary);
          useUiStore.getState().pushToast('该对话不存在或已被删除', 'warning');
          void get().refreshSessions('', '', targetNodeId);
        }
        return createEmptySessionViewState();
      }
      const fallbackView: SessionViewState = {
        ...createEmptySessionViewState(),
        session: existingSummary,
        lastError: err instanceof Error ? err.message : String(err),
        lastErrorSource: 'snapshot',
        lastErrorTurnId: null,
      };
      if (selectSessionGen === gen && get().activeSessionId === sessionId) {
        set({
          view: fallbackView,
          committedTurns: fallbackView.committedTurns,
          activeTurn: fallbackView.activeTurn,
          loadingSnapshot: false,
          loadingOlderMessages: false,
          olderMessagesError: null,
        });
      }
      return fallbackView;
    }
  },

  loadOlderMessages: async () => {
    const state = get();
    const sessionId = state.activeSessionId;
    if (
      !sessionId ||
      state.loadingSnapshot ||
      state.loadingOlderMessages ||
      !state.view.hasMoreMessages
    ) {
      return;
    }
    const beforeSeq = state.view.oldestMessageSeq;
    if (!beforeSeq || beforeSeq === '0') {
      return;
    }
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, state);
    const gen = selectSessionGen;
    const epoch = historyWindowEpoch;
    set({ loadingOlderMessages: true, olderMessagesError: null });
    try {
      const page = await getScopedSessionClient(targetNodeId).listSessionMessages(
        sessionId,
        beforeSeq,
        20,
      );
      // 双向代次与历史窗口代次守卫（BUG 0148）：若在途期间发生切换会话、断流快照刷新或回退/重做，
      // 直接丢弃过期分页响应，绝不允许将其拼接到已重置的新窗口之前造成整段历史跳段。
      if (
        selectSessionGen !== gen ||
        historyWindowEpoch !== epoch ||
        get().activeSessionId !== sessionId
      ) {
        return;
      }
      set((prev) => {
        if (
          selectSessionGen !== gen ||
          historyWindowEpoch !== epoch ||
          prev.activeSessionId !== sessionId
        ) {
          return prev;
        }
        const nextView = prependOlderSessionMessages(prev.view, page, beforeSeq);
        return {
          firstMessageBySession: reconcileFirstMessage(prev, sessionId, nextView),
          view: nextView,
          committedTurns: nextView.committedTurns,
          activeTurn: nextView.activeTurn,
          loadingOlderMessages: false,
          olderMessagesError: null,
        };
      });
    } catch (err) {
      if (
        selectSessionGen === gen &&
        historyWindowEpoch === epoch &&
        get().activeSessionId === sessionId
      ) {
        const message = err instanceof Error ? err.message : String(err);
        set({
          loadingOlderMessages: false,
          olderMessagesError: message || '更早历史加载失败',
        });
      }
    }
  },

  openNewSessionDraft: (workspaceRoot) => {
    const prevState = get();
    const prevId = prevState.activeSessionId;
    const prevNodeId =
      prevState.activeSessionKey?.nodeId ||
      (prevId ? prevState.nodeIdBySessionId[prevId] : undefined) ||
      resolveFocusedOrDefaultNodeId();
    selectSessionGen += 1;
    historyWindowEpoch += 1;
    clearActiveSessionNoticeReconcileTimers();
    get().flushPendingFrames();
    if (prevId) {
      if (prevState.view.session?.sessionId === prevId) {
        cacheSessionView(prevNodeId, prevId, prevState.view);
      }
      markSessionReadIfNeeded(prevId, resolveSessionKnownLatestSeq(prevId, get()), prevNodeId, {
        immediate: true,
      });
      beforeLeaveSession(prevId, prevNodeId);
      const prevClient = getScopedSessionClient(prevNodeId);
      if (typeof prevClient.unwatchSession === 'function') {
        void prevClient.unwatchSession(prevId).catch(() => {});
      }
    }
    cancelConversationEntrance();
    const empty = createEmptySessionViewState();
    set((prev) => ({
      activeSessionId: null,
      activeSessionKey: null,
      activeSubagentId: null,
      draftWorkspaceRoot: workspaceRoot ?? prev.draftWorkspaceRoot,
      view: empty,
      committedTurns: empty.committedTurns,
      activeTurn: empty.activeTurn,
      loadingOlderMessages: false,
      olderMessagesError: null,
      sendingCommand: false,
      streamGapNotice: null,
    }));
    enterSessionOptimistic(null, undefined, prevNodeId);
    if (useConnectionStore.getState().devices.length > 0) {
      useConnectionStore.getState().syncFocusedNodeForSession(null);
    }
  },

  setSessionBootstrapRecord: (sessionId, record) => {
    const id = sessionId.trim();
    if (!id) return;
    set((prev) => ({
      bootstrapRecordBySessionId: {
        ...prev.bootstrapRecordBySessionId,
        [id]: record,
      },
    }));
  },

  markBootstrapCollapsePlayed: (sessionId) => {
    const id = sessionId.trim();
    if (!id) return;
    set((prev) => {
      const existing = prev.bootstrapRecordBySessionId[id];
      if (!existing || !existing.animateCollapse) return prev;
      return {
        bootstrapRecordBySessionId: {
          ...prev.bootstrapRecordBySessionId,
          [id]: {
            ...existing,
            animateCollapse: false,
          },
        },
      };
    });
  },

  setPendingInitialRevealSessionId: (sessionId) => {
    set({ pendingInitialRevealSessionId: sessionId ? sessionId.trim() || null : null });
  },

  setActiveBootstrapHeader: (header) => {
    set({ activeBootstrapHeader: header });
  },

  setWelcomeDraftMarkup: (markup) => {
    set({ welcomeDraftMarkup: markup });
  },

  finalizeCreatedSession: async (rawCreated, workspaceRootHint, firstMessage, targetNodeId, options) => {
    const resolvedNodeId = (targetNodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(resolvedNodeId);
    const created = normalizeSessionSummary(rawCreated);
    const resolvedRoot = (workspaceRootHint ?? created.workspaceRoot ?? '').trim();
    if (resolvedRoot) {
      void client.updatePreferences({ lastWorkspaceRoot: resolvedRoot }).catch(() => {});
    }
    if (options?.entranceMode === 'new-session' || options?.entranceMode === 'welcome-handoff') {
      beginConversationEntrance(created.sessionId, { mode: options.entranceMode });
    }
    if (options?.beforeSelectCreated) {
      await options.beforeSelectCreated(created);
    }
    set((prev) => {
      const nextSessionsByNode = isSubSessionSummary(created)
        ? prev.sessionsByNode
        : upsertSessionInBuckets(prev.sessionsByNode, resolvedNodeId, created);
      const nextSessions = isSubSessionSummary(created)
        ? prev.sessions
        : [created, ...prev.sessions.filter((item) => item.sessionId !== created.sessionId)];
      return {
        firstMessageBySession: firstMessage
          ? {
              ...prev.firstMessageBySession,
              [created.sessionId]: {
                text: firstMessage,
                failed: false,
                ...(options?.firstMessageClientCmdId
                  ? { clientCmdId: options.firstMessageClientCmdId }
                  : {}),
              },
            }
          : prev.firstMessageBySession,
        draftWorkspaceRoot: resolvedRoot,
        sessions: nextSessions,
        sessionsByNode: nextSessionsByNode,
        nodeIdBySessionId: {
          ...prev.nodeIdBySessionId,
          [created.sessionId]: resolvedNodeId,
        },
        view: {
          ...prev.view,
          session: created,
        },
      };
    });
    if (isSubSessionSummary(created)) {
      get().upsertSubSession(created);
    } else {
      void get().refreshSessions('', '', resolvedNodeId);
    }
    await get().selectSession(created.sessionId, resolvedNodeId, options);
    const cachedAfterCreate = getCachedSessionRightSide(created.sessionId, resolvedNodeId);
    if (!cachedAfterCreate || (!cachedAfterCreate.hydratedFromServer && cachedAfterCreate.revision === 0)) {
      const sanitizeCtx = buildSessionRightSideSanitizeContext(created);
      hydrateSessionFromServer(created.sessionId, null, sanitizeCtx, {
        nodeId: resolvedNodeId,
        isCurrentActive: get().activeSessionId === created.sessionId,
        persistIfDefaultCreated: true,
      });
    }
    return created;
  },

  createSession: async (input, firstMessage, targetNodeId, options) => {
    const resolvedNodeId = (targetNodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const client = getScopedSessionClient(resolvedNodeId);
    const created = await client.createSession(input);
    return get().finalizeCreatedSession(created, input.workspaceRoot, firstMessage, resolvedNodeId, options);
  },

  deleteSession: async (req) => {
    const stateBefore = get();
    const targetNodeId = resolveTargetNodeForSession(req.sessionId, req.nodeId, stateBefore);
    const client = getScopedSessionClient(targetNodeId);
    const deletedParentId = findParentSessionIdForSub(req.sessionId, stateBefore);
    const deletedSummary = findSessionSummaryInStore(req.sessionId, stateBefore);
    const wasActive = stateBefore.activeSessionId === req.sessionId;
    const latestSeqBeforeDelete = stateBefore.view.latestSeq || '0';

    if (wasActive) {
      get().flushPendingFrames();
      if (typeof client.unwatchSession === 'function') {
        void client.unwatchSession(req.sessionId).catch(() => {});
      }
    }

    try {
      await client.deleteSession(req);
    } catch (err) {
      if (
        wasActive &&
        get().activeSessionId === req.sessionId &&
        typeof client.watchSession === 'function'
      ) {
        void client.watchSession(req.sessionId, latestSeqBeforeDelete).catch(() => {});
      }
      throw err;
    }

    if (wasActive) {
      liveWatchAttachedScope = null;
      cancelConversationEntrance(req.sessionId);
    }
    clearPhaseTrackingForSession(req.sessionId, targetNodeId);
    markSessionRecentlyDeleted(req.sessionId);
    handleSessionDeleted(req.sessionId, targetNodeId);
    usePluginToolProgressStore.getState().clearSession(req.sessionId, targetNodeId);
    useUiStore.getState().removeSessionReadSeq(req.sessionId, targetNodeId);
    clearSessionDeliveryLocalPayloads(req.sessionId);
    pendingOptimisticTurnsBySession.delete(req.sessionId);
    const prevOffsetAfterDel = loadedOffsetByNode.get(targetNodeId);
    if (prevOffsetAfterDel && prevOffsetAfterDel > 0) {
      loadedOffsetByNode.set(targetNodeId, Math.max(0, prevOffsetAfterDel - 1));
    }
    set((prev) => {
      const remoteBucket = prev.remoteSearchSessionsByNode[targetNodeId];
      if (!remoteBucket || !remoteBucket.some((item) => item.sessionId === req.sessionId)) {
        return prev;
      }
      const filtered = remoteBucket.filter((item) => item.sessionId !== req.sessionId);
      const nextRemote = { ...prev.remoteSearchSessionsByNode };
      if (filtered.length > 0) {
        nextRemote[targetNodeId] = filtered;
      } else {
        delete nextRemote[targetNodeId];
      }
      return { remoteSearchSessionsByNode: nextRemote };
    });

    if (get().activeSessionId === req.sessionId) {
      selectSessionGen += 1;
      historyWindowEpoch += 1;
      get().flushPendingFrames();
      const empty = createEmptySessionViewState();
      set({
        activeSessionId: null,
        activeSessionKey: null,
        activeSubagentId: null,
        view: empty,
        committedTurns: empty.committedTurns,
        activeTurn: empty.activeTurn,
        loadingSnapshot: false,
        loadingOlderMessages: false,
        olderMessagesError: null,
        sendingCommand: false,
        streamGapNotice: null,
      });
      enterSessionOptimistic(null, undefined, targetNodeId);
      resetWorkspaceIfOwnedByDeletedSession(deletedSummary);
    }

    set((prev) => buildDeletedSessionCachePatch(prev, req.sessionId, deletedParentId));
    const remaining = await get().refreshSessions('', '', targetNodeId);

    if (wasActive && deletedParentId) {
      const parentExists =
        remaining.some((item) => item.sessionId === deletedParentId) ||
        Boolean(findSessionSummaryInStore(deletedParentId, get()));
      if (parentExists && get().activeSessionId === null) {
        await get().selectSession(deletedParentId, targetNodeId);
      }
    }
  },

  rememberDeliveryDraft: (sessionId, id, draft) => {
    if (!sessionId || !id) return;
    const liveView = get().activeSessionId === sessionId ? get().view : null;
    const alreadyKnownOnServer = Boolean(
      liveView?.remoteQueue?.steeringIds?.includes(id) ||
        liveView?.remoteQueue?.followUpIds?.includes(id) ||
        liveView?.remoteQueue?.issues?.some((issue) => issue.deliveryId === id),
    );
    const saved = saveDeliveryLocalPayload(sessionId, id, {
      ...draft,
      inFlightLocal: !alreadyKnownOnServer,
    });
    if (!liveView) return;
    const deliveryDrafts = new Map(liveView.deliveryDrafts);
    const existing = deliveryDrafts.get(id);
    deliveryDrafts.set(id, {
      ...existing,
      ...saved,
    });
    set({ view: { ...liveView, deliveryDrafts } });
  },

  sendCommand: async (req, options) => {
    const pendingOptForSession = pendingOptimisticTurnsBySession.get(req.sessionId);
    const isMatchedPendingOptimistic = Boolean(
      req.clientCmdId &&
        pendingOptForSession &&
        pendingOptForSession.clientCmdId === req.clientCmdId,
    );
    const optimisticAsync = options?.optimisticAsync === true || isMatchedPendingOptimistic;
    // 先于 RPC 登记原文与附件：queueUpdated 可能先于 ACK 到达，不能被迟到的 ACK 覆盖。
    const command = req.steer ?? req.followUp;
    const deliverText = req.deliverTurn?.content?.prompt;
    const draftAttachments =
      req.deliverTurn?.content?.attachments ?? req.steer?.attachments ?? req.followUp?.attachments;
    const id = req.clientCmdId;
    const isDeliveryCommand = Boolean(req.deliverTurn || command);
    if (id && isDeliveryCommand) {
      const draftText = command?.expectedTurnId ? command.text : deliverText;
      if (draftText !== undefined || draftAttachments?.length) {
        const liveView = get().activeSessionId === req.sessionId ? get().view : null;
        const existing = liveView?.deliveryDrafts?.get(id) ?? getDeliveryLocalPayload(req.sessionId, id);
        const alreadyKnownOnServer = Boolean(
          liveView?.remoteQueue?.steeringIds?.includes(id) ||
            liveView?.remoteQueue?.followUpIds?.includes(id) ||
            liveView?.remoteQueue?.issues?.some((issue) => issue.deliveryId === id),
        );
        const saved = saveDeliveryLocalPayload(req.sessionId, id, {
          text: draftText ?? existing?.text ?? '',
          ...(existing?.markup !== undefined ? { markup: existing.markup } : {}),
          ...(draftAttachments?.length
            ? { attachments: draftAttachments }
            : existing?.attachments?.length
              ? { attachments: existing.attachments }
              : {}),
          inFlightLocal: !alreadyKnownOnServer,
        });
        if (liveView) {
          const deliveryDrafts = new Map(liveView.deliveryDrafts);
          deliveryDrafts.set(id, {
            ...existing,
            ...saved,
          });
          set({ view: { ...liveView, deliveryDrafts } });
        }
      }
    }
    const { sessionId, submitTurn, deliverTurn } = req;
    const state = get();
    const isEmpty =
      state.activeSessionId === sessionId && !state.activeTurn && !state.committedTurns.length;
    const contentSource = submitTurn ?? deliverTurn?.content;
    const pending =
      !optimisticAsync && contentSource && (isEmpty || state.firstMessageBySession[sessionId])
        ? {
            text:
              contentSource.prompt ||
              contentSource.attachments?.map((file) => file.name).join('\n') ||
              '',
            failed: false,
          }
        : null;
    const isUserMessageCommand = Boolean(
      req.submitTurn || req.deliverTurn || req.steer || req.followUp,
    );
    // setConfigOption 与前端已立即乐观落盘的异步直发命令（optimisticAsync）均不得锁死发送按钮与输入框。
    const tracksSendingState = !req.setConfigOption && !optimisticAsync;
    if (tracksSendingState || pending) {
      set((prev) => {
        const nextCount = tracksSendingState
          ? (prev.inFlightCommandsBySession[sessionId] ?? 0) + 1
          : (prev.inFlightCommandsBySession[sessionId] ?? 0);
        const nextInFlight = tracksSendingState
          ? { ...prev.inFlightCommandsBySession, [sessionId]: nextCount }
          : prev.inFlightCommandsBySession;
        return {
          ...(tracksSendingState
            ? {
                inFlightCommandsBySession: nextInFlight,
                sendingCommand: Boolean(
                  prev.activeSessionId && (nextInFlight[prev.activeSessionId] ?? 0) > 0,
                ),
              }
            : {}),
          ...(isUserMessageCommand && !optimisticAsync && prev.activeSessionId === sessionId
            ? { userSendScrollNonce: prev.userSendScrollNonce + 1 }
            : {}),
          ...(pending && {
            firstMessageBySession: { ...prev.firstMessageBySession, [sessionId]: pending },
          }),
        };
      });
    }
    const releaseInFlight = (
      prev: SessionStoreState,
    ): Partial<Pick<SessionStoreState, 'inFlightCommandsBySession' | 'sendingCommand'>> => {
      if (!tracksSendingState) {
        return {};
      }
      const curCount = prev.inFlightCommandsBySession[sessionId] ?? 0;
      let nextInFlight = prev.inFlightCommandsBySession;
      if (curCount > 1) {
        nextInFlight = { ...prev.inFlightCommandsBySession, [sessionId]: curCount - 1 };
      } else if (curCount === 1) {
        nextInFlight = { ...prev.inFlightCommandsBySession };
        delete nextInFlight[sessionId];
      }
      return {
        inFlightCommandsBySession: nextInFlight,
        sendingCommand: Boolean(prev.activeSessionId && (nextInFlight[prev.activeSessionId] ?? 0) > 0),
      };
    };
    const resolvedExpectedSegmentId =
      req.expectedSegmentId !== undefined
        ? req.expectedSegmentId
        : resolveExpectedSegmentId(sessionId, state);
    const targetNodeId = resolveTargetNodeForSession(sessionId, options?.nodeId, state);
    const commandReq =
      resolvedExpectedSegmentId !== undefined
        ? { ...req, expectedSegmentId: resolvedExpectedSegmentId }
        : req;
    try {
      const response = await getScopedSessionClient(targetNodeId).sendSessionCommand(commandReq);
      if (id && isDeliveryCommand && response.status === 'COMMAND_ACK_STATUS_REJECTED') {
        deleteDeliveryLocalPayload(sessionId, id);
      }
      if (pending && response.status === 'COMMAND_ACK_STATUS_REJECTED') {
        throw new Error(response.message || '消息发送失败');
      }
      if (tracksSendingState) {
        set((prev) => releaseInFlight(prev));
      }
      return response;
    } catch (err) {
      if (tracksSendingState || pending) {
        set((prev) => {
          const flightPatch = releaseInFlight(prev);
          if (!pending || prev.firstMessageBySession[sessionId] !== pending) {
            return flightPatch;
          }
          return {
            ...flightPatch,
            firstMessageBySession: {
              ...prev.firstMessageBySession,
              [sessionId]: { ...pending, failed: true },
            },
          };
        });
      }
      throw err;
    }
  },

  resolveApproval: async (approvalId, decision, options) => {
    const sessionId = options?.sessionId?.trim() || get().activeSessionId;
    if (!sessionId) return null;
    const response = await get().sendCommand(
      {
        sessionId,
        ...(options?.clientCmdId ? { clientCmdId: options.clientCmdId } : {}),
        resolveApproval: {
          approvalId,
          decision,
          ...(options?.updatedInputJson ? { updatedInputJson: options.updatedInputJson } : {}),
          ...(options?.reason ? { reason: options.reason } : {}),
          ...(options?.selectedValue !== undefined ? { selectedValue: options.selectedValue } : {}),
        },
      },
      options?.optimisticAsync ? { optimisticAsync: true } : undefined,
    );
    // BUG 0107：直接消费确定态响应，不再单靠会话流/Notice 事件收敛或静默吞掉 REJECTED。
    if (response.status === 'COMMAND_ACK_STATUS_REJECTED') {
      throw new Error(response.message || '审批操作被拒绝，请刷新后重试');
    }
    let clearedDismissed = false;
    if (response.status === 'COMMAND_ACK_STATUS_ALREADY_RESOLVED') {
      clearedDismissed = unmarkApprovalOptimisticallyDismissed(approvalId);
    }
    if (
      response.status === 'COMMAND_ACK_STATUS_ALREADY_RESOLVED' ||
      response.approvalExecution ||
      clearedDismissed
    ) {
      set((prev) => {
        const dismissedPatch = clearedDismissed
          ? { optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord() }
          : {};
        if (prev.activeSessionId !== sessionId) {
          return clearedDismissed ? dismissedPatch : prev;
        }
        let nextView = prev.view;
        let nextIdsMap = prev.pendingApprovalIdsBySession;
        let nextPendingMap = prev.pendingApprovalBySession;
        if (response.status === 'COMMAND_ACK_STATUS_ALREADY_RESOLVED') {
          const remaining = prev.view.pendingApprovals.filter(
            (item) => item.approvalId !== approvalId,
          );
          if (remaining.length !== prev.view.pendingApprovals.length) {
            nextView = { ...nextView, pendingApprovals: remaining };
            const parentId = nextView.session?.parentSessionId?.trim() ?? '';
            nextIdsMap = syncSessionApprovalsInMap(
              prev.pendingApprovalIdsBySession,
              sessionId,
              remaining,
              parentId,
              prev.pendingApprovalBySession,
            );
            nextPendingMap = derivePendingCounts(nextIdsMap, prev.pendingApprovalBySession);
          }
        }
        if (response.approvalExecution?.approvalId) {
          nextView = {
            ...nextView,
            approvalExecutions: {
              ...(nextView.approvalExecutions ?? {}),
              [response.approvalExecution.approvalId]: response.approvalExecution,
            },
          };
        }
        if (nextView === prev.view && !clearedDismissed) return prev;
        return {
          ...(nextView !== prev.view ? { view: nextView } : {}),
          pendingApprovalIdsBySession: nextIdsMap,
          pendingApprovalBySession: nextPendingMap,
          ...dismissedPatch,
        };
      });
    }
    return response;
  },

  optimisticallyDismissPendingApproval: (sessionId, approvalId) => {
    const cleanSessionId = sessionId.trim();
    const cleanApprovalId = approvalId.trim();
    if (!cleanSessionId || !cleanApprovalId) return null;

    const current = get();
    const isActiveTarget = current.activeSessionId === cleanSessionId;
    const matchedApproval = isActiveTarget
      ? current.view.pendingApprovals.find((item) => item.approvalId === cleanApprovalId) ?? null
      : null;
    if (!matchedApproval) return null;

    const summary = findSessionSummaryInStore(cleanSessionId, current);
    const snapshot: OptimisticApprovalDismissSnapshot = {
      sessionId: cleanSessionId,
      approval: matchedApproval,
      prevPendingDecision: (current.pendingDecisionBySession[cleanSessionId] ?? 0) > 0,
      prevSessionWaitingForDecision: Boolean(
        current.view.session?.waitingForDecision ?? summary?.waitingForDecision,
      ),
      prevRuntimeWaitingForDecision: Boolean(current.view.runtimeState?.waitingForDecision),
      prevRuntimeWaitingDecisionTurnId: current.view.runtimeState?.waitingDecisionTurnId ?? '',
      prevRuntimeStateRevision: current.view.runtimeState?.revision ?? '0',
    };

    markApprovalOptimisticallyDismissed(cleanSessionId, matchedApproval);
    const nextDismissedToolIds = buildDismissedQuestionToolIdsRecord();

    set((prev) => {
      const { nextIds: removedIdsMap } = removeApprovalIdFromMap(
        prev.pendingApprovalIdsBySession,
        cleanApprovalId,
      );
      let nextIdsMap = removedIdsMap;
      let nextView = prev.view;
      if (prev.activeSessionId === cleanSessionId) {
        const remaining = prev.view.pendingApprovals.filter(
          (item) => item.approvalId !== cleanApprovalId,
        );
        const parentId = prev.view.session?.parentSessionId?.trim() ?? '';
        nextIdsMap = syncSessionApprovalsInMap(
          removedIdsMap,
          cleanSessionId,
          remaining,
          parentId,
          prev.pendingApprovalBySession,
        );
        nextView = clearDecisionWaitingInView({
          ...prev.view,
          pendingApprovals: remaining,
        });
      }
      const nextPendingMap = derivePendingCounts(nextIdsMap, prev.pendingApprovalBySession);
      const nextDecisionMap = setSessionPendingDecision(
        prev.pendingDecisionBySession,
        cleanSessionId,
        false,
      );
      const { nextSessions, nextSessionsByNode } = patchSessionSummaryInTopAndBuckets(
        prev.sessions,
        prev.sessionsByNode,
        cleanSessionId,
        prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
        (cur) => (cur.waitingForDecision ? { ...cur, waitingForDecision: false } : null),
      );
      return {
        ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
        ...(nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: nextSessionsByNode }
          : {}),
        ...(nextView !== prev.view ? { view: nextView } : {}),
        pendingApprovalIdsBySession: nextIdsMap,
        pendingApprovalBySession: nextPendingMap,
        pendingDecisionBySession: nextDecisionMap,
        optimisticallyDismissedQuestionToolIdsBySession: nextDismissedToolIds,
      };
    });

    return snapshot;
  },

  restoreOptimisticallyDismissedApproval: (snapshot) => {
    if (!snapshot) return false;
    const cleanSessionId = snapshot.sessionId.trim();
    const cleanApprovalId = snapshot.approval.approvalId.trim();
    if (!cleanSessionId || !cleanApprovalId) return false;

    const unmarked = unmarkApprovalOptimisticallyDismissed(cleanApprovalId);
    const nextDismissedToolIds = buildDismissedQuestionToolIdsRecord();
    if (resolvedApprovalNoticeIds.has(cleanApprovalId)) {
      if (unmarked) {
        set({ optimisticallyDismissedQuestionToolIdsBySession: nextDismissedToolIds });
      }
      return false;
    }

    let restored = false;
    set((prev) => {
      const isActiveTarget = prev.activeSessionId === cleanSessionId;
      if (isActiveTarget && hasResolvedApprovalInView(prev.view, cleanApprovalId)) {
        return unmarked
          ? { optimisticallyDismissedQuestionToolIdsBySession: nextDismissedToolIds }
          : prev;
      }
      restored = true;

      const parentId = isActiveTarget
        ? (prev.view.session?.parentSessionId?.trim() ?? '')
        : findParentSessionIdForSub(cleanSessionId, prev);
      const candidateTargets = Array.from(
        new Set([cleanSessionId, snapshot.approval.originSessionId, parentId].filter(Boolean)),
      );
      let nextIdsMap = addApprovalIdToMap(
        prev.pendingApprovalIdsBySession,
        candidateTargets,
        cleanApprovalId,
      );
      let nextView = prev.view;
      if (isActiveTarget) {
        const mergedApprovals = mergePendingApprovals(
          [snapshot.approval],
          prev.view.pendingApprovals,
          prev.view,
        );
        nextIdsMap = syncSessionApprovalsInMap(
          nextIdsMap,
          cleanSessionId,
          mergedApprovals,
          parentId,
          prev.pendingApprovalBySession,
        );
        const hadPrevDecision =
          snapshot.prevPendingDecision ||
          snapshot.prevSessionWaitingForDecision ||
          snapshot.prevRuntimeWaitingForDecision;
        const newerRuntimeArrived = hasNewerRuntimeStateRevision(
          prev.view.runtimeState?.revision,
          snapshot.prevRuntimeStateRevision,
        );
        const restoredRuntimeState =
          hadPrevDecision && !newerRuntimeArrived && prev.view.runtimeState
            ? {
                ...prev.view.runtimeState,
                waitingForDecision: snapshot.prevRuntimeWaitingForDecision,
                waitingDecisionTurnId: snapshot.prevRuntimeWaitingDecisionTurnId,
              }
            : prev.view.runtimeState;
        const restoredSessionWaiting = newerRuntimeArrived
          ? Boolean(prev.view.runtimeState?.waitingForDecision)
          : snapshot.prevSessionWaitingForDecision;
        const restoredSession =
          prev.view.session && prev.view.session.waitingForDecision !== restoredSessionWaiting
            ? { ...prev.view.session, waitingForDecision: restoredSessionWaiting }
            : prev.view.session;
        nextView = {
          ...prev.view,
          pendingApprovals: mergedApprovals,
          ...(restoredRuntimeState !== prev.view.runtimeState
            ? { runtimeState: restoredRuntimeState }
            : {}),
          ...(restoredSession !== prev.view.session ? { session: restoredSession } : {}),
        };
      }

      const nextPendingMap = derivePendingCounts(nextIdsMap, prev.pendingApprovalBySession);
      const shouldRestoreDecision =
        snapshot.prevPendingDecision ||
        snapshot.prevSessionWaitingForDecision ||
        snapshot.prevRuntimeWaitingForDecision;
      const newerRuntime =
        isActiveTarget &&
        hasNewerRuntimeStateRevision(
          prev.view.runtimeState?.revision,
          snapshot.prevRuntimeStateRevision,
        );
      const finalDecisionWaiting = newerRuntime
        ? Boolean(prev.view.runtimeState?.waitingForDecision)
        : shouldRestoreDecision;
      const nextDecisionMap = setSessionPendingDecision(
        prev.pendingDecisionBySession,
        cleanSessionId,
        finalDecisionWaiting,
      );
      const { nextSessions, nextSessionsByNode } = patchSessionSummaryInTopAndBuckets(
        prev.sessions,
        prev.sessionsByNode,
        cleanSessionId,
        prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
        (cur) =>
          cur.waitingForDecision !== finalDecisionWaiting
            ? { ...cur, waitingForDecision: finalDecisionWaiting }
            : null,
      );

      return {
        ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
        ...(nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: nextSessionsByNode }
          : {}),
        ...(nextView !== prev.view ? { view: nextView } : {}),
        pendingApprovalIdsBySession: nextIdsMap,
        pendingApprovalBySession: nextPendingMap,
        pendingDecisionBySession: nextDecisionMap,
        optimisticallyDismissedQuestionToolIdsBySession: nextDismissedToolIds,
      };
    });
    return restored;
  },

  withdrawDelivery: async (sessionId, id) => {
    if (!sessionId || !id.trim()) {
      throw new Error('缺少会话或消息标识');
    }
    // 必须在发起 RPC 前捕获本地缓存的 markup 与附件：服务端广播的 withdrawn queueUpdated 帧可能先于 RPC 响应抵达并删除 view.deliveryDrafts[id]。
    const liveCached = get().activeSessionId === sessionId ? get().view.deliveryDrafts?.get(id) : undefined;
    const sessionCached = getDeliveryLocalPayload(sessionId, id);
    const cachedMarkup = liveCached?.markup ?? sessionCached?.markup;
    const cachedAttachments =
      liveCached?.attachments?.length
        ? liveCached.attachments
        : sessionCached?.attachments?.length
          ? sessionCached.attachments
          : undefined;

    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { withdrawDeliveryId: id },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '请重新核对消息状态');
    }
    const texts = [...res.clearedSteering, ...res.clearedFollowUp];
    const daemonAttachments = (res.restoredAttachments ?? []).map(turnAttachmentOutputToInput);
    const attachments = cachedAttachments?.length ? [...cachedAttachments] : daemonAttachments;
    if (texts.length !== 1) throw new Error('未取回消息，请核对发送状态');
    const text = texts[0] ?? '';
    if (!text && attachments.length === 0) {
      throw new Error('未取回消息，请核对发送状态');
    }
    deleteDeliveryLocalPayload(sessionId, id);
    return {
      text,
      ...(cachedMarkup !== undefined ? { markup: cachedMarkup } : {}),
      attachments,
    };
  },

  resolveDelivery: async (sessionId, id, action) => {
    // BUG 0106: 不再在前端依据可能陈旧的本地 remoteQueue 预校验拒绝，
    // 直接将带 deliveryId 的指令交给 Daemon 权威裁决并同步队列事件。
    if (!sessionId || !id.trim()) {
      throw new Error('缺少会话或消息标识');
    }
    if (action === 'withdraw') {
      const withdrawn = await get().withdrawDelivery(sessionId, id);
      return withdrawn.text;
    }
    // 独立命令不可回退为清空全部；队列只由服务端事件更新。
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { acknowledgeDeliveryId: id },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '请重新核对消息状态');
    }
    deleteDeliveryLocalPayload(sessionId, id);
    return '';
  },

  resumeRemoteQueue: async (targetSessionId) => {
    const sessionId = targetSessionId ?? get().activeSessionId;
    if (!sessionId) return;
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { resumeQueue: true },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '恢复队列失败，请检查是否有待处理的审批或问答');
    }
  },

  pauseRemoteQueue: async (targetSessionId) => {
    const sessionId = targetSessionId ?? get().activeSessionId;
    if (!sessionId) return;
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { pauseQueue: true },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '暂停队列失败');
    }
  },

  promoteRemoteDelivery: async (sessionId, id) => {
    if (!sessionId || !id.trim()) {
      throw new Error('缺少会话或消息标识');
    }
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { promoteDeliveryId: id },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '置顶消息失败');
    }
  },

  dispatchRemoteDeliveryNow: async (sessionId, id) => {
    if (!sessionId || !id.trim()) {
      throw new Error('缺少会话或消息标识');
    }
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { dispatchNowDeliveryId: id },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '立即发送失败');
    }
  },

  insertRemoteDeliveryNow: async (sessionId, id) => {
    if (!sessionId || !id.trim()) {
      throw new Error('缺少会话或消息标识');
    }
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      clientCmdId: crypto.randomUUID(),
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      manageDelivery: { insertNowDeliveryId: id },
    });
    if (
      res.status !== 'COMMAND_ACK_STATUS_ACCEPTED' &&
      res.status !== 'COMMAND_ACK_STATUS_DUPLICATE'
    ) {
      throw new Error(res.message || '插入当前轮失败，原排队消息已保留');
    }
  },

  getCommandResult: async (sessionId, clientCmdId) => {
    if (!sessionId || !clientCmdId.trim()) return null;
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const client = getScopedSessionClient(targetNodeId);
    if (typeof client.getSessionCommandResult !== 'function') return null;
    try {
      return await client.getSessionCommandResult({ sessionId, clientCmdId });
    } catch {
      return null;
    }
  },

  recordOptimisticUserTurn: ({ sessionId, turnId, clientCmdId, prompt, mentions, attachments }) => {
    const cleanSessionId = sessionId.trim();
    const cleanCmdId = clientCmdId.trim();
    if (!cleanSessionId || !cleanCmdId) return;
    const explicitTurnId = turnId?.trim() ?? '';
    const existingPending = pendingOptimisticTurnsBySession.get(cleanSessionId);
    const isSamePending = existingPending?.clientCmdId === cleanCmdId;
    const now = isSamePending ? existingPending.startedUnixMs : Date.now();
    const resolvedTurnId =
      explicitTurnId ||
      (isSamePending && !isOptimisticTurnId(existingPending.turnId)
        ? existingPending.turnId
        : makeOptimisticTurnId(cleanCmdId));
    const timelineAttachments = turnAttachmentInputsToTimelineAttachments(attachments);
    const resolvedMentions =
      mentions && mentions.length > 0
        ? [...mentions]
        : isSamePending && existingPending.mentions?.length
          ? existingPending.mentions
          : undefined;
    const resolvedAttachments =
      timelineAttachments.length > 0
        ? timelineAttachments
        : isSamePending && existingPending.attachments?.length
          ? existingPending.attachments
          : undefined;

    // 首次乐观发消息时记录发送前的决策等待态快照，以便在 0ms 乐观清除「需处理」后，
    // 一旦后台发送被拒单/失败（如 BUG 0159）仍能精准恢复问答卡与决策态。
    const preState = get();
    const preSummary = findSessionSummaryInStore(cleanSessionId, preState);
    const isActiveBefore = preState.activeSessionId === cleanSessionId;
    const decisionSnapshot: OptimisticDecisionSnapshot | undefined = isSamePending
      ? existingPending.decisionSnapshot
      : {
          prevPendingDecision: (preState.pendingDecisionBySession[cleanSessionId] ?? 0) > 0,
          prevSessionWaitingForDecision: Boolean(
            (isActiveBefore ? preState.view.session?.waitingForDecision : undefined) ??
              preSummary?.waitingForDecision,
          ),
          prevRuntimeWaitingForDecision: Boolean(
            isActiveBefore && preState.view.runtimeState?.waitingForDecision,
          ),
          prevRuntimeWaitingDecisionTurnId: isActiveBefore
            ? (preState.view.runtimeState?.waitingDecisionTurnId ?? '')
            : '',
          prevRuntimeStateRevision: isActiveBefore
            ? (preState.view.runtimeState?.revision ?? '0')
            : '0',
        };

    const preFgPhase =
      (isActiveBefore
        ? (preState.view.runtimeState?.foregroundPhase ?? preState.view.session?.foregroundPhase)
        : undefined) ?? preSummary?.foregroundPhase;
    const isPriorWaitingAsync =
      isActiveBefore &&
      Boolean(preState.view.activeTurn && !isOptimisticTurnId(preState.view.activeTurn.turnId)) &&
      (preFgPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' || String(preFgPhase ?? '') === '4');
    const waitingAsyncSnapshot: OptimisticWaitingAsyncSnapshot | undefined = isSamePending
      ? existingPending.waitingAsyncSnapshot
      : isPriorWaitingAsync && preState.view.activeTurn
        ? {
            prevActiveTurn: preState.view.activeTurn,
            prevActiveTurnId: preState.view.activeTurnId || preState.view.activeTurn.turnId,
            prevTurnStatus:
              (preState.view.session?.turnStatus ??
                preSummary?.turnStatus ??
                'TURN_STATUS_RUNNING') as SessionSummary__Output['turnStatus'],
            prevForegroundPhase:
              preFgPhase ?? ('SESSION_FOREGROUND_PHASE_WAITING_ASYNC' as const),
            prevRuntimeState: preState.view.runtimeState,
            prevRuntimeStateRevision: preState.view.runtimeState?.revision ?? '0',
            ...(preState.view.lastMainActivityUnixMs !== undefined
              ? { prevLastMainActivityUnixMs: preState.view.lastMainActivityUnixMs }
              : {}),
            ...(preState.view.lastMainActivityKind !== undefined
              ? { prevLastMainActivityKind: preState.view.lastMainActivityKind }
              : {}),
            ...(preState.view.turnDispatchedAsyncWaiter !== undefined
              ? { prevTurnDispatchedAsyncWaiter: preState.view.turnDispatchedAsyncWaiter }
              : {}),
          }
        : undefined;

    const nextPending: PendingOptimisticUserTurn = {
      sessionId: cleanSessionId,
      turnId: resolvedTurnId,
      clientCmdId: cleanCmdId,
      prompt,
      ...(resolvedMentions ? { mentions: resolvedMentions } : {}),
      ...(resolvedAttachments ? { attachments: resolvedAttachments } : {}),
      startedUnixMs: now,
      ...(decisionSnapshot ? { decisionSnapshot } : {}),
      ...(waitingAsyncSnapshot ? { waitingAsyncSnapshot } : {}),
    };
    pendingOptimisticTurnsBySession.set(cleanSessionId, nextPending);

    set((prev) => {
      const nextDecisionMap = setSessionPendingDecision(
        prev.pendingDecisionBySession,
        cleanSessionId,
        false,
      );
      if (prev.activeSessionId !== cleanSessionId) {
        const { nextSessions, nextSessionsByNode } = patchSessionSummaryInTopAndBuckets(
          prev.sessions,
          prev.sessionsByNode,
          cleanSessionId,
          prev.nodeIdBySessionId[cleanSessionId],
          (cur) =>
            cur.turnStatus !== 'TURN_STATUS_RUNNING' ||
            cur.activeTurnId !== resolvedTurnId ||
            cur.waitingForDecision ||
            cur.foregroundPhase !== 'SESSION_FOREGROUND_PHASE_ACTIVE'
              ? {
                  ...cur,
                  activeTurnId: resolvedTurnId,
                  turnStatus: 'TURN_STATUS_RUNNING',
                  waitingForDecision: false,
                  foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
                }
              : null,
        );
        if (
          nextSessions === prev.sessions &&
          nextSessionsByNode === prev.sessionsByNode &&
          nextDecisionMap === prev.pendingDecisionBySession
        ) {
          return prev;
        }
        return {
          ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
          ...(nextSessionsByNode !== prev.sessionsByNode
            ? { sessionsByNode: nextSessionsByNode }
            : {}),
          ...(nextDecisionMap !== prev.pendingDecisionBySession
            ? { pendingDecisionBySession: nextDecisionMap }
            : {}),
        };
      }

      if (findCommittedUserTurnMatch(prev.view, nextPending)) {
        pendingOptimisticTurnsBySession.delete(cleanSessionId);
        return prev;
      }

      // 若 activeTurn 中已有同 clientCmdId 的乐观条目，仅在收到 Daemon 真实 turnId 时原位升级，绝不重复插入或二次触发滚动。
      if (prev.view.activeTurn) {
        const existingOptIdx = prev.view.activeTurn.items.findIndex(
          (item) =>
            item.kind === 'user' &&
            item.optimistic === true &&
            item.clientCmdId === cleanCmdId,
        );
        if (existingOptIdx >= 0) {
          const clearedBaseView = clearDecisionWaitingInView(prev.view);
          if (
            (!explicitTurnId || prev.view.activeTurn.turnId === explicitTurnId) &&
            clearedBaseView === prev.view &&
            nextDecisionMap === prev.pendingDecisionBySession
          ) {
            return prev;
          }
          const upgradedTurn: TimelineTurn =
            explicitTurnId && prev.view.activeTurn.turnId !== explicitTurnId
              ? {
                  ...prev.view.activeTurn,
                  turnId: explicitTurnId,
                  items: prev.view.activeTurn.items.map((item, idx) =>
                    idx === existingOptIdx ? { ...item, turnId: explicitTurnId } : item,
                  ),
                }
              : prev.view.activeTurn;
          const upgradedTurnId = upgradedTurn.turnId;
          const nextSession = clearedBaseView.session
            ? {
                ...clearedBaseView.session,
                activeTurnId: upgradedTurnId,
                turnStatus: 'TURN_STATUS_RUNNING' as const,
                waitingForDecision: false,
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
              }
            : clearedBaseView.session;
          const nextRuntimeState = clearedBaseView.runtimeState
            ? {
                ...clearedBaseView.runtimeState,
                turnStatus: 'TURN_STATUS_RUNNING' as const,
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
                asyncWait: null,
              }
            : clearedBaseView.runtimeState;
          const nextView: SessionViewState = clearDecisionWaitingInView({
            ...clearedBaseView,
            activeTurn: upgradedTurn,
            items:
              upgradedTurn === prev.view.activeTurn
                ? clearedBaseView.items
                : flattenTurns(clearedBaseView.committedTurns, upgradedTurn),
            activeTurnId: upgradedTurnId,
            turnStatus: 'TURN_STATUS_RUNNING' as const,
            lastMainActivityUnixMs: now,
            lastMainActivityKind: 'other',
            turnDispatchedAsyncWaiter: false,
            ...(nextSession !== clearedBaseView.session ? { session: nextSession } : {}),
            ...(nextRuntimeState !== clearedBaseView.runtimeState
              ? { runtimeState: nextRuntimeState }
              : {}),
          });
          const { nextSessions, nextSessionsByNode } = patchSessionSummaryInTopAndBuckets(
            prev.sessions,
            prev.sessionsByNode,
            cleanSessionId,
            prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
            (cur) =>
              cur.activeTurnId !== upgradedTurnId ||
              cur.turnStatus !== 'TURN_STATUS_RUNNING' ||
              cur.waitingForDecision ||
              cur.foregroundPhase !== 'SESSION_FOREGROUND_PHASE_ACTIVE'
                ? {
                    ...cur,
                    activeTurnId: upgradedTurnId,
                    turnStatus: 'TURN_STATUS_RUNNING',
                    waitingForDecision: false,
                    foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
                  }
                : null,
          );
          return {
            ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
            ...(nextSessionsByNode !== prev.sessionsByNode
              ? { sessionsByNode: nextSessionsByNode }
              : {}),
            ...(nextDecisionMap !== prev.pendingDecisionBySession
              ? { pendingDecisionBySession: nextDecisionMap }
              : {}),
            view: nextView,
            activeTurn: upgradedTurn,
          };
        }
      }

      const committedTurns = prev.view.activeTurn
        ? [
            ...prev.view.committedTurns,
            {
              ...prev.view.activeTurn,
              status: 'completed' as const,
              ...(waitingAsyncSnapshot
                ? { optimisticallyFrozenFromWaitingAsync: true as const }
                : {}),
            },
          ]
        : prev.view.committedTurns;
      const optimisticTurn: TimelineTurn = {
        turnId: resolvedTurnId,
        status: 'running',
        startedUnixMs: now,
        items: [
          {
            id: `optimistic-${cleanCmdId}`,
            kind: 'user',
            turnId: resolvedTurnId,
            text: prompt,
            clientCmdId: cleanCmdId,
            optimistic: true,
            ...(resolvedMentions && resolvedMentions.length > 0
              ? { mentions: [...resolvedMentions] }
              : {}),
            ...(resolvedAttachments && resolvedAttachments.length > 0
              ? { attachments: [...resolvedAttachments] }
              : {}),
            timestampUnixMs: now,
          },
        ],
      };
      const nextSession = prev.view.session
        ? {
            ...prev.view.session,
            activeTurnId: resolvedTurnId,
            turnStatus: 'TURN_STATUS_RUNNING' as const,
            redoCount: 0,
            waitingForDecision: false,
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
          }
        : prev.view.session;
      const nextRuntimeState = prev.view.runtimeState
        ? {
            ...prev.view.runtimeState,
            turnStatus: 'TURN_STATUS_RUNNING' as const,
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
            asyncWait: null,
          }
        : prev.view.runtimeState;
      const nextView: SessionViewState = clearDecisionWaitingInView({
        ...prev.view,
        committedTurns,
        activeTurn: optimisticTurn,
        items: flattenTurns(committedTurns, optimisticTurn),
        activeTurnId: resolvedTurnId,
        turnStatus: 'TURN_STATUS_RUNNING' as const,
        lastFrameReceivedUnixMs: Math.max(prev.view.lastFrameReceivedUnixMs ?? 0, now),
        lastMainActivityUnixMs: now,
        lastMainActivityKind: 'other',
        turnDispatchedAsyncWaiter: false,
        lastError: null,
        lastErrorReason: null,
        lastErrorMetadata: null,
        lastErrorSource: null,
        lastErrorTurnId: null,
        ...(nextSession !== prev.view.session ? { session: nextSession } : {}),
        ...(nextRuntimeState !== prev.view.runtimeState
          ? { runtimeState: nextRuntimeState }
          : {}),
      });
      const { nextSessions, nextSessionsByNode } = patchSessionSummaryInTopAndBuckets(
        prev.sessions,
        prev.sessionsByNode,
        cleanSessionId,
        prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
        (cur) =>
          cur.turnStatus !== 'TURN_STATUS_RUNNING' ||
          cur.activeTurnId !== resolvedTurnId ||
          cur.waitingForDecision ||
          cur.foregroundPhase !== 'SESSION_FOREGROUND_PHASE_ACTIVE'
            ? {
                ...cur,
                activeTurnId: resolvedTurnId,
                turnStatus: 'TURN_STATUS_RUNNING',
                waitingForDecision: false,
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
              }
            : null,
      );
      return {
        ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
        ...(nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: nextSessionsByNode }
          : {}),
        ...(nextDecisionMap !== prev.pendingDecisionBySession
          ? { pendingDecisionBySession: nextDecisionMap }
          : {}),
        firstMessageBySession: reconcileFirstMessage(prev, cleanSessionId, nextView),
        view: nextView,
        committedTurns,
        activeTurn: optimisticTurn,
        userSendScrollNonce: prev.userSendScrollNonce + 1,
      };
    });
  },

  rollbackOptimisticUserTurn: (sessionId, clientCmdId, options) => {
    const cleanSessionId = sessionId.trim();
    const cleanCmdId = clientCmdId.trim();
    if (!cleanSessionId || !cleanCmdId) return;
    const pending = pendingOptimisticTurnsBySession.get(cleanSessionId);
    const matchedPending = pending && pending.clientCmdId === cleanCmdId ? pending : undefined;
    if (matchedPending) {
      pendingOptimisticTurnsBySession.delete(cleanSessionId);
    }
    deleteDeliveryLocalPayload(cleanSessionId, cleanCmdId);

    set((prev) => {
      const decisionSnap = options?.preserveDecisionCleared
        ? undefined
        : matchedPending?.decisionSnapshot;
      const hadPrevDecision = Boolean(
        decisionSnap &&
          (decisionSnap.prevPendingDecision ||
            decisionSnap.prevSessionWaitingForDecision ||
            decisionSnap.prevRuntimeWaitingForDecision),
      );
      const isActiveTarget = prev.activeSessionId === cleanSessionId;
      const newerRuntimeArrived = Boolean(
        isActiveTarget &&
          decisionSnap &&
          hasNewerRuntimeStateRevision(
            prev.view.runtimeState?.revision,
            decisionSnap.prevRuntimeStateRevision,
          ),
      );
      const restoredDecisionWaiting = hadPrevDecision
        ? newerRuntimeArrived
          ? Boolean(prev.view.runtimeState?.waitingForDecision)
          : true
        : undefined;

      let nextSessions = prev.sessions;
      let nextSessionsByNode = prev.sessionsByNode;
      const syncSummaryToFallback = (fallbackStatus: SessionSummary__Output['turnStatus']) => {
        const patched = patchSessionSummaryInTopAndBuckets(
          prev.sessions,
          prev.sessionsByNode,
          cleanSessionId,
          prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
          (cur) => {
            const shouldRevertStatus =
              cur.turnStatus === 'TURN_STATUS_RUNNING' &&
              (isOptimisticTurnId(cur.activeTurnId) ||
                (matchedPending && cur.activeTurnId === matchedPending.turnId));
            const nextWaitFlag =
              restoredDecisionWaiting !== undefined
                ? restoredDecisionWaiting
                : cur.waitingForDecision;
            if (!shouldRevertStatus && cur.waitingForDecision === nextWaitFlag) {
              return null;
            }
            return {
              ...cur,
              ...(shouldRevertStatus
                ? { activeTurnId: '', turnStatus: fallbackStatus }
                : {}),
              waitingForDecision: nextWaitFlag,
            };
          },
        );
        nextSessions = patched.nextSessions;
        nextSessionsByNode = patched.nextSessionsByNode;
      };

      const nextDecisionMap =
        restoredDecisionWaiting !== undefined
          ? setSessionPendingDecision(
              prev.pendingDecisionBySession,
              cleanSessionId,
              restoredDecisionWaiting,
            )
          : prev.pendingDecisionBySession;

      if (!isActiveTarget) {
        syncSummaryToFallback('TURN_STATUS_UNSPECIFIED');
        if (
          nextSessions === prev.sessions &&
          nextSessionsByNode === prev.sessionsByNode &&
          nextDecisionMap === prev.pendingDecisionBySession
        ) {
          return prev;
        }
        return {
          ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
          ...(nextSessionsByNode !== prev.sessionsByNode
            ? { sessionsByNode: nextSessionsByNode }
            : {}),
          ...(nextDecisionMap !== prev.pendingDecisionBySession
            ? { pendingDecisionBySession: nextDecisionMap }
            : {}),
        };
      }

      const active = prev.view.activeTurn;
      const fallbackTurnStatus: SessionSummary__Output['turnStatus'] =
        prev.view.committedTurns.length > 0 ? 'TURN_STATUS_COMPLETED' : 'TURN_STATUS_UNSPECIFIED';
      const restoredRuntimeState =
        hadPrevDecision && !newerRuntimeArrived && prev.view.runtimeState && decisionSnap
          ? {
              ...prev.view.runtimeState,
              waitingForDecision: decisionSnap.prevRuntimeWaitingForDecision,
              waitingDecisionTurnId: decisionSnap.prevRuntimeWaitingDecisionTurnId,
            }
          : prev.view.runtimeState;

      if (!active) {
        syncSummaryToFallback(fallbackTurnStatus);
        const restoredViewSession =
          restoredDecisionWaiting !== undefined &&
          prev.view.session &&
          prev.view.session.waitingForDecision !== restoredDecisionWaiting
            ? { ...prev.view.session, waitingForDecision: restoredDecisionWaiting }
            : prev.view.session;
        const viewChanged =
          restoredRuntimeState !== prev.view.runtimeState ||
          restoredViewSession !== prev.view.session;
        if (
          !viewChanged &&
          nextSessions === prev.sessions &&
          nextSessionsByNode === prev.sessionsByNode &&
          nextDecisionMap === prev.pendingDecisionBySession
        ) {
          return prev;
        }
        return {
          ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
          ...(nextSessionsByNode !== prev.sessionsByNode
            ? { sessionsByNode: nextSessionsByNode }
            : {}),
          ...(nextDecisionMap !== prev.pendingDecisionBySession
            ? { pendingDecisionBySession: nextDecisionMap }
            : {}),
          ...(viewChanged
            ? {
                view: {
                  ...prev.view,
                  ...(restoredRuntimeState !== prev.view.runtimeState
                    ? { runtimeState: restoredRuntimeState }
                    : {}),
                  ...(restoredViewSession !== prev.view.session
                    ? { session: restoredViewSession }
                    : {}),
                },
              }
            : {}),
        };
      }

      const targetIdx = active.items.findIndex(
        (item) =>
          item.kind === 'user' &&
          item.optimistic === true &&
          item.clientCmdId === cleanCmdId,
      );
      if (targetIdx < 0) {
        return prev;
      }

      const remainingItems = active.items.filter((_, idx) => idx !== targetIdx);
      if (remainingItems.length === 0) {
        const priorWait = matchedPending?.waitingAsyncSnapshot;
        const lastCommitted = prev.view.committedTurns[prev.view.committedTurns.length - 1];
        // Q-09：仅当旧轮仍带有未确认临时冻结标记时才允许恢复为 activeTurn；
        // 若期间服务端已下发权威 turnSettled / turnAborted 清除了该标记，严禁把已终结旧轮复活！
        const canRestorePriorWaitingTurn = Boolean(
          priorWait &&
            lastCommitted &&
            lastCommitted.turnId === priorWait.prevActiveTurn.turnId &&
            lastCommitted.optimisticallyFrozenFromWaitingAsync === true,
        );
        if (canRestorePriorWaitingTurn && priorWait && lastCommitted) {
          const { optimisticallyFrozenFromWaitingAsync: _clearedFlag, ...restPrevTurn } =
            priorWait.prevActiveTurn;
          const restoredTurn: TimelineTurn = {
            ...restPrevTurn,
            items: lastCommitted.items,
            status: 'running',
          };
          const restoredCommittedTurns = prev.view.committedTurns.slice(0, -1);
          const restoredFg =
            restoredDecisionWaiting === true
              ? ('SESSION_FOREGROUND_PHASE_WAITING_DECISION' as const)
              : (priorWait.prevForegroundPhase ?? ('SESSION_FOREGROUND_PHASE_WAITING_ASYNC' as const));
          const restoredWaitingTurnId =
            restoredDecisionWaiting === true
              ? (!newerRuntimeArrived && decisionSnap?.prevRuntimeWaitingDecisionTurnId) ||
                prev.view.runtimeState?.waitingDecisionTurnId ||
                ''
              : restoredDecisionWaiting === false
                ? ''
                : undefined;
          // Q-09 / BUG 0204 (#3)：若期间 runtimeState.revision 已前进，绝不用旧快照整体覆盖导致新审批/队列或修订号倒退；
          // 同时必须透传 restoredDecisionWaiting 与 waitingDecisionTurnId，杜绝早退分支丢失飞途刚到达的 AskQuestion 等待态。
          const hasNewerWaitRuntime = hasNewerRuntimeStateRevision(
            prev.view.runtimeState?.revision,
            priorWait.prevRuntimeStateRevision,
          );
          const baseRestoredRt = hasNewerWaitRuntime
            ? prev.view.runtimeState
              ? {
                  ...prev.view.runtimeState,
                  activeTurnId: priorWait.prevActiveTurnId,
                  turnStatus: 'TURN_STATUS_RUNNING' as const,
                  foregroundPhase: restoredFg,
                }
              : prev.view.runtimeState
            : (priorWait.prevRuntimeState ??
              (prev.view.runtimeState
                ? {
                    ...prev.view.runtimeState,
                    activeTurnId: priorWait.prevActiveTurnId,
                    turnStatus: 'TURN_STATUS_RUNNING' as const,
                    foregroundPhase: restoredFg,
                  }
                : null));
          const restoredRt =
            baseRestoredRt && restoredDecisionWaiting !== undefined
              ? {
                  ...baseRestoredRt,
                  waitingForDecision: restoredDecisionWaiting,
                  ...(restoredWaitingTurnId !== undefined
                    ? { waitingDecisionTurnId: restoredWaitingTurnId }
                    : {}),
                  ...(restoredDecisionWaiting
                    ? {
                        foregroundPhase:
                          'SESSION_FOREGROUND_PHASE_WAITING_DECISION' as const,
                      }
                    : {}),
                }
              : baseRestoredRt;
          const patched = patchSessionSummaryInTopAndBuckets(
            prev.sessions,
            prev.sessionsByNode,
            cleanSessionId,
            prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
            (cur) => ({
              ...cur,
              activeTurnId: priorWait.prevActiveTurnId,
              turnStatus: priorWait.prevTurnStatus || 'TURN_STATUS_RUNNING',
              foregroundPhase: restoredFg,
              ...(restoredDecisionWaiting !== undefined
                ? { waitingForDecision: restoredDecisionWaiting }
                : {}),
            }),
          );
          const nextViewSession = prev.view.session
            ? {
                ...prev.view.session,
                activeTurnId: priorWait.prevActiveTurnId,
                turnStatus: priorWait.prevTurnStatus || 'TURN_STATUS_RUNNING',
                foregroundPhase: restoredFg,
                ...(restoredDecisionWaiting !== undefined
                  ? { waitingForDecision: restoredDecisionWaiting }
                  : {}),
              }
            : prev.view.session;
          const nextView: SessionViewState = {
            ...prev.view,
            committedTurns: restoredCommittedTurns,
            activeTurn: restoredTurn,
            items: flattenTurns(restoredCommittedTurns, restoredTurn),
            activeTurnId: priorWait.prevActiveTurnId,
            turnStatus: priorWait.prevTurnStatus || 'TURN_STATUS_RUNNING',
            runtimeState: restoredRt,
            ...(priorWait.prevLastMainActivityUnixMs !== undefined
              ? { lastMainActivityUnixMs: priorWait.prevLastMainActivityUnixMs }
              : {}),
            ...(priorWait.prevLastMainActivityKind !== undefined
              ? { lastMainActivityKind: priorWait.prevLastMainActivityKind }
              : {}),
            ...(priorWait.prevTurnDispatchedAsyncWaiter !== undefined
              ? { turnDispatchedAsyncWaiter: priorWait.prevTurnDispatchedAsyncWaiter }
              : {}),
            ...(nextViewSession !== prev.view.session ? { session: nextViewSession } : {}),
          };
          return {
            ...(patched.nextSessions !== prev.sessions ? { sessions: patched.nextSessions } : {}),
            ...(patched.nextSessionsByNode !== prev.sessionsByNode
              ? { sessionsByNode: patched.nextSessionsByNode }
              : {}),
            ...(nextDecisionMap !== prev.pendingDecisionBySession
              ? { pendingDecisionBySession: nextDecisionMap }
              : {}),
            view: nextView,
            committedTurns: restoredCommittedTurns,
            activeTurn: restoredTurn,
          };
        }

        syncSummaryToFallback(fallbackTurnStatus);
        const nextSession = prev.view.session
          ? {
              ...prev.view.session,
              activeTurnId: '',
              turnStatus: fallbackTurnStatus,
              ...(restoredDecisionWaiting !== undefined
                ? { waitingForDecision: restoredDecisionWaiting }
                : {}),
            }
          : prev.view.session;
        const nextView: SessionViewState = {
          ...prev.view,
          activeTurn: null,
          items: flattenTurns(prev.view.committedTurns, null),
          activeTurnId: '',
          turnStatus: fallbackTurnStatus,
          ...(restoredRuntimeState !== prev.view.runtimeState
            ? { runtimeState: restoredRuntimeState }
            : {}),
          ...(nextSession !== prev.view.session ? { session: nextSession } : {}),
        };
        let nextFirstMessages = prev.firstMessageBySession;
        if (cleanSessionId in prev.firstMessageBySession) {
          nextFirstMessages = { ...prev.firstMessageBySession };
          delete nextFirstMessages[cleanSessionId];
        }
        return {
          ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
          ...(nextSessionsByNode !== prev.sessionsByNode
            ? { sessionsByNode: nextSessionsByNode }
            : {}),
          ...(nextDecisionMap !== prev.pendingDecisionBySession
            ? { pendingDecisionBySession: nextDecisionMap }
            : {}),
          firstMessageBySession: nextFirstMessages,
          view: nextView,
          activeTurn: null,
        };
      }

      const nextActive: TimelineTurn = {
        ...active,
        items: remainingItems,
      };
      const nextView: SessionViewState = {
        ...prev.view,
        activeTurn: nextActive,
        items: flattenTurns(prev.view.committedTurns, nextActive),
        ...(restoredRuntimeState !== prev.view.runtimeState
          ? { runtimeState: restoredRuntimeState }
          : {}),
      };
      return {
        ...(nextDecisionMap !== prev.pendingDecisionBySession
          ? { pendingDecisionBySession: nextDecisionMap }
          : {}),
        view: nextView,
        activeTurn: nextActive,
      };
    });
  },

  reconcilePendingDecisionFromView: (sessionId) => {
    const cleanSessionId = sessionId.trim();
    if (!cleanSessionId) return;
    set((prev) => {
      if (prev.activeSessionId !== cleanSessionId) return prev;
      const shouldWait = isViewWaitingForDecision(prev.view, cleanSessionId);
      const nextDecisionMap = setSessionPendingDecision(
        prev.pendingDecisionBySession,
        cleanSessionId,
        shouldWait,
      );
      const { nextSessions, nextSessionsByNode } = patchSessionSummaryInTopAndBuckets(
        prev.sessions,
        prev.sessionsByNode,
        cleanSessionId,
        prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[cleanSessionId],
        (cur) =>
          cur.waitingForDecision !== shouldWait
            ? { ...cur, waitingForDecision: shouldWait }
            : null,
      );
      const nextViewSession =
        prev.view.session && prev.view.session.waitingForDecision !== shouldWait
          ? { ...prev.view.session, waitingForDecision: shouldWait }
          : prev.view.session;
      const nextRuntimeState =
        prev.view.runtimeState && prev.view.runtimeState.waitingForDecision !== shouldWait
          ? {
              ...prev.view.runtimeState,
              waitingForDecision: shouldWait,
              ...(!shouldWait ? { waitingDecisionTurnId: '' } : {}),
            }
          : prev.view.runtimeState;
      const viewChanged =
        nextViewSession !== prev.view.session || nextRuntimeState !== prev.view.runtimeState;
      if (
        nextDecisionMap === prev.pendingDecisionBySession &&
        nextSessions === prev.sessions &&
        nextSessionsByNode === prev.sessionsByNode &&
        !viewChanged
      ) {
        return prev;
      }
      return {
        ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
        ...(nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: nextSessionsByNode }
          : {}),
        ...(nextDecisionMap !== prev.pendingDecisionBySession
          ? { pendingDecisionBySession: nextDecisionMap }
          : {}),
        ...(viewChanged
          ? {
              view: {
                ...prev.view,
                ...(nextViewSession !== prev.view.session ? { session: nextViewSession } : {}),
                ...(nextRuntimeState !== prev.view.runtimeState
                  ? { runtimeState: nextRuntimeState }
                  : {}),
              },
            }
          : {}),
      };
    });
  },

  markQuestionReplySubmitted: (sessionId, toolCallId) => {
    const cleanSessionId = sessionId.trim();
    if (!markSubmittedQuestionToolIdInMap(cleanSessionId, toolCallId)) return;
    set({ submittedQuestionToolIdsBySession: buildSubmittedQuestionToolIdsRecord() });
    get().reconcilePendingDecisionFromView(cleanSessionId);
  },

  unmarkQuestionReplySubmitted: (sessionId, toolCallId) => {
    const cleanSessionId = sessionId.trim();
    if (!unmarkSubmittedQuestionToolIdInMap(cleanSessionId, toolCallId)) return;
    set({ submittedQuestionToolIdsBySession: buildSubmittedQuestionToolIdsRecord() });
    get().reconcilePendingDecisionFromView(cleanSessionId);
  },

  trackQueuedQuestionReply: (sessionId, deliveryId, toolCallId) => {
    trackQueuedQuestionReplyInMap(sessionId, deliveryId, toolCallId);
  },

  releaseQueuedQuestionReply: (sessionId, deliveryId) => {
    const cleanSessionId = sessionId.trim();
    if (!releaseQueuedQuestionReplyInMap(cleanSessionId, deliveryId)) return;
    set({ submittedQuestionToolIdsBySession: buildSubmittedQuestionToolIdsRecord() });
    get().reconcilePendingDecisionFromView(cleanSessionId);
  },

  clearRemoteQueue: async (targetSessionId) => {
    const sessionId = targetSessionId ?? get().activeSessionId;
    if (!sessionId) return null;
    const beforeView = get().activeSessionId === sessionId ? get().view : null;
    const before = beforeView?.remoteQueue;
    const queuedIds = [
      ...(before?.steeringIds ?? []),
      ...(before?.followUpIds ?? []),
    ];
    const localCollectedAttachments: TurnAttachmentInput[] = [];
    for (const itemId of queuedIds) {
      const cached = beforeView?.deliveryDrafts?.get(itemId) ?? getDeliveryLocalPayload(sessionId, itemId);
      if (cached?.attachments?.length) {
        localCollectedAttachments.push(...cached.attachments);
      }
    }
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      clearQueue: {},
    });
    if (res.status === 'COMMAND_ACK_STATUS_REJECTED') {
      throw new Error(res.message || '取回失败');
    }
    const steering = Array.isArray(res.clearedSteering) ? [...res.clearedSteering] : [];
    const followUp = Array.isArray(res.clearedFollowUp) ? [...res.clearedFollowUp] : [];
    const daemonAttachments = (res.restoredAttachments ?? []).map(turnAttachmentOutputToInput);
    const attachments =
      daemonAttachments.length > 0 ? daemonAttachments : localCollectedAttachments;
    clearSessionDeliveryLocalPayloads(sessionId);
    set((prev) => {
      if (prev.activeSessionId !== sessionId || prev.view.remoteQueue !== before ||
          before?.issuesComplete || prev.view.capabilities?.daemonFollowUp) return prev;
      return {
        view: {
          ...prev.view,
          remoteQueue: { steering: [], followUp: [] },
        },
      };
    });
    return { steering, followUp, attachments };
  },

  cancelPendingArchive: async (targetSessionId) => {
    const sessionId = (targetSessionId ?? get().activeSessionId ?? '').trim();
    if (!sessionId) return null;
    const expectedSegmentId = resolveExpectedSegmentId(sessionId, get());
    const targetNodeId = resolveTargetNodeForSession(sessionId, undefined, get());
    const res = await getScopedSessionClient(targetNodeId).sendSessionCommand({
      sessionId,
      ...(expectedSegmentId !== undefined ? { expectedSegmentId } : {}),
      cancelPendingArchive: {},
    });
    if (res.status === 'COMMAND_ACK_STATUS_REJECTED') {
      throw new Error(res.message || '取消预约归档失败');
    }
    set((prev) => {
      if (
        prev.activeSessionId !== sessionId ||
        !prev.view.runtimeState?.turnEndArchivePending
      ) {
        return prev;
      }
      return {
        view: {
          ...prev.view,
          runtimeState: {
            ...prev.view.runtimeState,
            turnEndArchivePending: false,
            turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
          },
        },
      };
    });
    return res;
  },

  forkFromSession: async (req) => {
    const originSessionId = get().activeSessionId;
    const targetNodeId = resolveTargetNodeForSession(req.sessionId, undefined, get());
    const client = getScopedSessionClient(targetNodeId);
    const res = await client.forkSession(req);
    const created = res.session;
    if (created?.sessionId) {
      const normalized = normalizeSessionSummary(created);
      const promptText = String(res.forkedPromptText ?? '').trim();
      if (promptText) {
        set((prev) => ({
          pendingForkDraftBySession: {
            ...prev.pendingForkDraftBySession,
            [normalized.sessionId]: promptText,
          },
        }));
      }
      if (get().activeSessionId === originSessionId) {
        await get().finalizeCreatedSession(normalized, normalized.workspaceRoot, undefined, targetNodeId);
      } else {
        set((prev) => ({
          sessions: [
            normalized,
            ...prev.sessions.filter((item) => item.sessionId !== normalized.sessionId),
          ],
          sessionsByNode: upsertSessionInBuckets(prev.sessionsByNode, targetNodeId, normalized),
          nodeIdBySessionId: {
            ...prev.nodeIdBySessionId,
            [normalized.sessionId]: targetNodeId,
          },
        }));
        void get().refreshSessions('', '', targetNodeId);
      }
    }
    return res;
  },

  rollbackSession: async (req) => {
    const targetNodeId = resolveTargetNodeForSession(req.sessionId, undefined, get());
    const client = getScopedSessionClient(targetNodeId);
    const res = await client.rollbackSession(req);
    evictCachedSessionView(req.sessionId, targetNodeId);
    const updated = res.session ? normalizeSessionSummary(res.session) : null;
    const restoredPrompt = String(res.restoredPrompt ?? '');
    const isFilesOnly = req.mode === 'ROLLBACK_MODE_FILES_ONLY';
    if (!isFilesOnly) refreshVisibleRecap(req.sessionId, 'history');
    set((prev) => {
      const patched = updated
        ? patchSessionSummaryInTopAndBuckets(
            prev.sessions,
            prev.sessionsByNode,
            updated.sessionId,
            targetNodeId,
            (cur) => mergeSessionSummaryMonotonic(cur, updated),
          )
        : { nextSessions: prev.sessions, nextSessionsByNode: prev.sessionsByNode };
      const nextView =
        updated && prev.activeSessionId === updated.sessionId
          ? {
              ...prev.view,
              session: mergeSessionSummaryMonotonic(prev.view.session ?? undefined, updated),
            }
          : prev.view;
      const nextDrafts =
        !isFilesOnly && restoredPrompt.length > 0
          ? {
              ...prev.pendingForkDraftBySession,
              [req.sessionId]: restoredPrompt,
            }
          : prev.pendingForkDraftBySession;
      return {
        sessions: patched.nextSessions,
        ...(patched.nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: patched.nextSessionsByNode }
          : {}),
        view: nextView,
        pendingForkDraftBySession: nextDrafts,
      };
    });
    const ws = useWorkspaceStore.getState();
    ws.bumpCheckpointRevision();
    if ((res.restoredFilesCount ?? 0) > 0) {
      void ws.loadWorkspaceGit(undefined, { silent: true });
    }
    return res;
  },

  redoSession: async (req) => {
    const targetNodeId = resolveTargetNodeForSession(req.sessionId, undefined, get());
    const client = getScopedSessionClient(targetNodeId);
    const res = await client.redoSession(req);
    evictCachedSessionView(req.sessionId, targetNodeId);
    refreshVisibleRecap(req.sessionId, 'history');
    const updated = res.session ? normalizeSessionSummary(res.session) : null;
    if (updated) {
      set((prev) => {
        const patched = patchSessionSummaryInTopAndBuckets(
          prev.sessions,
          prev.sessionsByNode,
          updated.sessionId,
          targetNodeId,
          (cur) => mergeSessionSummaryMonotonic(cur, updated),
        );
        return {
          sessions: patched.nextSessions,
          ...(patched.nextSessionsByNode !== prev.sessionsByNode
            ? { sessionsByNode: patched.nextSessionsByNode }
            : {}),
          view:
            prev.activeSessionId === updated.sessionId
              ? {
                  ...prev.view,
                  session: mergeSessionSummaryMonotonic(prev.view.session ?? undefined, updated),
                }
              : prev.view,
        };
      });
    }
    const ws = useWorkspaceStore.getState();
    ws.bumpCheckpointRevision();
    if ((res.restoredFilesCount ?? 0) > 0) {
      void ws.loadWorkspaceGit(undefined, { silent: true });
    }
    return res;
  },

  consumeForkDraftPrompt: (sessionId) => {
    const current = get().pendingForkDraftBySession[sessionId];
    if (current === undefined) return undefined;
    set((prev) => {
      if (!(sessionId in prev.pendingForkDraftBySession)) return prev;
      const next = { ...prev.pendingForkDraftBySession };
      delete next[sessionId];
      return { pendingForkDraftBySession: next };
    });
    return current;
  },

  enqueueSessionFrame: (frame) => {
    const state = get();
    const activeId = state.activeSessionId;
    const frameSid = (frame.sessionId || activeId || '').trim();
    const frameNodeId = frame.nodeId ?? state.activeSessionKey?.nodeId;
    const isForActiveSession =
      Boolean(activeId) &&
      (!frame.sessionId || frame.sessionId === activeId) &&
      isFrameForActiveNode(frame.nodeId, state.activeSessionKey);
    if (!activeId || !isForActiveSession) {
      // 非活跃会话收到终态帧时仍顺手清理对应瞬时进度，避免切回时残留幽灵进度。
      if (frameSid) {
        const progressStore = usePluginToolProgressStore.getState();
        if (frame.event === 'toolCallCompleted' && frame.toolCallCompleted) {
          progressStore.clearExecution({
            nodeId: frameNodeId,
            sessionId: frameSid,
            executionId: frame.toolCallCompleted.toolMeta?.nativeExecutionId,
            toolCallId: frame.toolCallCompleted.toolCallId,
          });
        } else if (
          frame.event === 'nativeToolUpdated' &&
          frame.nativeToolUpdated &&
          isTerminalNativeToolPhase(frame.nativeToolUpdated.toolMeta?.phase)
        ) {
          progressStore.clearExecution({
            nodeId: frameNodeId,
            sessionId: frameSid,
            executionId:
              frame.nativeToolUpdated.nativeExecutionId ||
              frame.nativeToolUpdated.toolMeta?.nativeExecutionId,
            toolCallId: frame.nativeToolUpdated.toolCallId,
          });
        } else if (
          frame.event === 'turnSettled' ||
          frame.event === 'turnAborted' ||
          frame.event === 'sessionRolledBack'
        ) {
          progressStore.clearSession(frameSid, frameNodeId);
        }
      }
      return;
    }
    if (frame.event === 'watchAttached' && Array.isArray(frame.watchAttached?.sessionTasks)) {
      useTerminalStore
        .getState()
        .hydrateSessionTasks(
          frame.sessionId || activeId,
          frame.watchAttached.sessionTasks,
          frameNodeId,
        );
    } else if (frame.event === 'backgroundTaskUpdated' && frame.backgroundTaskUpdated) {
      useTerminalStore.getState().upsertSessionTask(frame.backgroundTaskUpdated, frameNodeId);
    }
    const batcher = getOrCreateSessionBatcher((frames) => {
      get().applyBatchedFrames(frames);
    });
    batcher.push(frame);
  },

  applySessionFrame: (frame) => {
    get().enqueueSessionFrame(frame);
  },

  applyBatchedFrames: (frames) => {
    if (frames.length === 0) return;
    // 在提交 React 状态（卸载队列托盘并挂载新落位气泡）前，先捕获队列项几何并登记一次性 Genie 飞行，
    // 使插入/排队消息确认受理后与普通直发复用同一套 macOS Genie 动画落位到最新受理位置。
    const preState = get();
    const preActiveId = preState.activeSessionId;
    if (preActiveId) {
      const preLatestSeq = preState.view.latestSeq || '0';
      const existingItemIds = new Set<string>();
      for (const item of preState.view.activeTurn?.items ?? []) {
        existingItemIds.add(item.id);
        existingItemIds.add(item.id.replace(/-(?:text|attachment)-0$/, ''));
      }
      for (const frame of frames) {
        if (frame.sessionId && frame.sessionId !== preActiveId) continue;
        const seq = String(frame.seq ?? '0');
        if (seq !== '0' && compareSeq(seq, preLatestSeq) <= 0) continue;
        if (frame.event === 'queueUpdated' && frame.queueUpdated) {
          const prevSteerLen = preState.view.remoteQueue.steering.length;
          const nextSteerLen = frame.queueUpdated.steering?.length ?? 0;
          const prevFollowLen = preState.view.remoteQueue.followUp.length;
          const nextFollowLen = frame.queueUpdated.followUp?.length ?? 0;
          if (frame.queueUpdated.deliveryState === 'accepted' || nextSteerLen < prevSteerLen) {
            rememberDeliveryGenieOrigin(frame.queueUpdated.deliveryId, 'steer');
          }
          if (nextFollowLen < prevFollowLen) {
            rememberDeliveryGenieOrigin(frame.queueUpdated.deliveryId, 'follow_up');
          }
        } else if (frame.event === 'steerCommitted' && frame.steerCommitted) {
          const msgId = (frame.steerCommitted.messageId || '').trim();
          if (!msgId || existingItemIds.has(msgId)) continue;
          existingItemIds.add(msgId);
          const origin = captureDeliveryGenieOrigin(frame.steerCommitted.clientCmdId, 'steer');
          markPendingGenieMessage(preActiveId, frame.steerCommitted.text || '', {
            messageId: msgId,
            sourceRect: origin.sourceRect,
            pulseEl: origin.pulseEl,
            blocksLiveIndicator: false,
          });
        } else if (
          frame.event === 'userTurnCommitted' &&
          frame.userTurnCommitted &&
          (frame.userTurnCommitted.sourceDeliveryIds?.length ?? 0) > 0
        ) {
          const msgId = (frame.userTurnCommitted.messageId || '').trim() || `user-${seq}`;
          if (existingItemIds.has(msgId)) continue;
          existingItemIds.add(msgId);
          const origin = captureDeliveryGenieOrigin(
            frame.userTurnCommitted.sourceDeliveryIds[0],
            'follow_up',
          );
          markPendingGenieMessage(preActiveId, frame.userTurnCommitted.prompt || '', {
            messageId: msgId,
            sourceRect: origin.sourceRect,
            pulseEl: origin.pulseEl,
          });
        }
      }
    }
    const pendingToasts: Array<{ message: string; level: 'info' | 'warning' | 'error' }> = [];
    let settledReadTarget: { sessionId: string; seq: number } | null = null;
    set((prev) => {
      const activeId = prev.activeSessionId;
      if (!activeId) return prev;
      const relevant = frames.filter(
        (frame) => !frame.sessionId || frame.sessionId === activeId,
      );
      if (relevant.length === 0) return prev;

      if (
        relevant.some(
          (frame) =>
            frame.event === 'watchAttached' ||
            frame.event === 'runtimeStateChanged' ||
            frame.event === 'textDelta' ||
            frame.event === 'thinkingDelta' ||
            frame.event === 'toolCallStarted',
        )
      ) {
        liveWatchAttachedScope = {
          nodeId: prev.activeSessionKey?.nodeId || prev.nodeIdBySessionId[activeId] || 'default',
          sessionId: activeId,
          gen: selectSessionGen,
        };
      }

      const rawNextView = applySessionFrames(prev.view, relevant);
      if (rawNextView === prev.view) return prev;

      let clearedDismissedInFrames = false;
      let submittedQuestionStateChanged = false;
      for (const frame of relevant) {
        if (frame.event === 'approvalResolved' && frame.approvalResolved?.approvalId) {
          if (unmarkApprovalOptimisticallyDismissed(frame.approvalResolved.approvalId)) {
            clearedDismissedInFrames = true;
          }
        } else if (frame.event === 'userTurnCommitted' && frame.userTurnCommitted) {
          const deliveryIds = [
            ...(frame.userTurnCommitted.sourceDeliveryIds ?? []),
            ...(frame.userTurnCommitted.clientCmdId ? [frame.userTurnCommitted.clientCmdId] : []),
          ];
          if (consumeSubmittedQuestionRepliesOnCommit(activeId, deliveryIds)) {
            submittedQuestionStateChanged = true;
          }
        } else if (frame.event === 'steerCommitted' && frame.steerCommitted) {
          const ids = frame.steerCommitted.clientCmdId ? [frame.steerCommitted.clientCmdId] : [];
          if (consumeSubmittedQuestionRepliesOnCommit(activeId, ids)) {
            submittedQuestionStateChanged = true;
          }
        } else if (frame.event === 'queueUpdated' && frame.queueUpdated) {
          const st = (frame.queueUpdated.deliveryState || '').trim().toLowerCase();
          const did = (frame.queueUpdated.deliveryId || '').trim();
          if (st === 'cleared') {
            if (releaseQueuedQuestionReplyInMap(activeId)) {
              submittedQuestionStateChanged = true;
            }
          } else if (st === 'rejected' || st === 'withdrawn' || st === 'acknowledged') {
            if (did && releaseQueuedQuestionReplyInMap(activeId, did)) {
              submittedQuestionStateChanged = true;
            }
          } else if (st === 'accepted' && did) {
            const qMap = queuedQuestionReplyBySession.get(activeId);
            if (qMap?.delete(did) && qMap.size === 0) {
              queuedQuestionReplyBySession.delete(activeId);
            }
          }
        }
      }
      const filteredViewApprovals = filterOutOptimisticallyDismissedApprovals(
        activeId,
        rawNextView.pendingApprovals,
      );
      const nextView =
        filteredViewApprovals === rawNextView.pendingApprovals
          ? rawNextView
          : { ...rawNextView, pendingApprovals: filteredViewApprovals };

      const pendingOptimistic = pendingOptimisticTurnsBySession.get(activeId);
      if (pendingOptimistic) {
        // 若在途乐观发送期间收到 watchAttached 或 runtimeStateChanged 且服务端声明当前仍处于决策等待态，
        // 同步将真实服务端等待态补录进 decisionSnapshot，保证后续若发送失败/拒单回滚时能完整恢复 AskQuestion。
        for (const frame of relevant) {
          const serverRuntime =
            frame.event === 'watchAttached'
              ? frame.watchAttached?.runtimeState
              : frame.event === 'runtimeStateChanged'
                ? frame.runtimeStateChanged?.runtimeState
                : null;
          if (
            serverRuntime?.waitingForDecision &&
            !pendingOptimistic.decisionSnapshot?.prevRuntimeWaitingForDecision
          ) {
            pendingOptimisticTurnsBySession.set(activeId, {
              ...pendingOptimistic,
              decisionSnapshot: {
                prevPendingDecision: true,
                prevSessionWaitingForDecision: true,
                prevRuntimeWaitingForDecision: true,
                prevRuntimeWaitingDecisionTurnId: serverRuntime.waitingDecisionTurnId ?? '',
                prevRuntimeStateRevision:
                  pendingOptimistic.decisionSnapshot?.prevRuntimeStateRevision ??
                  (prev.view.runtimeState?.revision ?? '0'),
              },
            });
          }
        }
        const stillOptimistic = Boolean(
          nextView.activeTurn?.items.some(
            (item) =>
              item.kind === 'user' &&
              item.optimistic === true &&
              item.clientCmdId === pendingOptimistic.clientCmdId,
          ),
        );
        if (
          !stillOptimistic ||
          findCommittedUserTurnMatch(nextView, pendingOptimistic) ||
          relevant.some(
            (frame) =>
              frame.event === 'sessionRolledBack' ||
              frame.event === 'turnAborted' ||
              (frame.event === 'turnSettled' && nextView.activeTurn === null),
          )
        ) {
          pendingOptimisticTurnsBySession.delete(activeId);
        }
      }

      let nextDrafts = prev.pendingForkDraftBySession;
      for (const frame of relevant) {
        if (frame.event === 'sessionRolledBack' && frame.sessionRolledBack) {
          const rb = frame.sessionRolledBack;
          const isFilesOnly =
            rb.mode === 'ROLLBACK_MODE_FILES_ONLY' || (rb.mode as unknown) === 3;
          const prompt = String(rb.restoredPrompt ?? '');
          if (!isFilesOnly && prompt.length > 0) {
            nextDrafts = { ...nextDrafts, [activeId]: prompt };
          }
        }
      }

      // 合并摘要与 waitingForDecision 判定为单次零分配补丁调用，流式纯文本增量零克隆、零全节点遍历（BUG 0087 / BUG 0189 / P1-03）。
      const nextWaitingForDecision = isViewWaitingForDecision(nextView, activeId);
      const nextDecisionMap = setSessionPendingDecision(
        prev.pendingDecisionBySession,
        activeId,
        nextWaitingForDecision,
      );
      const hasContinuationCommitted = relevant.some(
        (frame) => frame.event === 'continuationCommitted',
      );
      const authoritativeTurnStatus = nextView.session
        ? resolveAuthoritativeTurnStatus(nextView.turnStatus, nextView.session.turnStatus)
        : nextView.turnStatus;
      const isNowStreaming =
        nextView.activeTurn?.status === 'running' ||
        authoritativeTurnStatus === 'TURN_STATUS_RUNNING';
      const activeNodeHint = prev.activeSessionKey?.nodeId ?? prev.nodeIdBySessionId[activeId];
      const target = nextView.session;
      const effectiveForegroundPhase = resolveEffectiveForegroundPhase(nextView);
      const hasEffectiveFgPhase = Boolean(
        effectiveForegroundPhase &&
          effectiveForegroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
      );
      const hasCommittedUserFrame = target
        ? relevant.some(
            (frame) => frame.event === 'steerCommitted' || frame.event === 'userTurnCommitted',
          )
        : false;
      const patched = patchSessionSummaryInTopAndBuckets(
        prev.sessions,
        prev.sessionsByNode,
        target ? target.sessionId : activeId,
        activeNodeHint,
        (cur) => {
          if (target && hasContinuationCommitted) {
            return {
              ...cur,
              providerId: target.providerId,
              harnessKind: target.harnessKind,
              harnessCapabilities: target.harnessCapabilities,
              modelProvider: target.modelProvider,
              modelId: target.modelId,
              configOptions: target.configOptions,
              activeSegmentId: target.activeSegmentId,
              segmentCount: target.segmentCount,
              pendingContinuationId: target.pendingContinuationId,
              continuationState: target.continuationState,
              externalSessionId: target.externalSessionId || cur.externalSessionId,
              activeTurnId: target.activeTurnId,
              turnStatus: target.turnStatus,
              latestSeq: target.latestSeq,
              undoCount: target.undoCount,
              redoCount: target.redoCount,
              updatedUnixMs: target.updatedUnixMs || cur.updatedUnixMs,
              waitingForDecision: nextWaitingForDecision,
              ...(hasEffectiveFgPhase ? { foregroundPhase: effectiveForegroundPhase } : {}),
            };
          }
          if (target) {
            const effectiveTurnStatus = resolveAuthoritativeTurnStatus(
              nextView.turnStatus,
              target.turnStatus,
            );
            const effectiveLatestSeq =
              parseSeqNumber(nextView.latestSeq) > parseSeqNumber(target.latestSeq)
                ? nextView.latestSeq
                : target.latestSeq;
            const nextUpdatedUnixMs = hasCommittedUserFrame
              ? target.updatedUnixMs || cur.updatedUnixMs
              : cur.updatedUnixMs;
            const shouldSyncLatestSeq = !isNowStreaming && cur.latestSeq !== effectiveLatestSeq;
            const waitingChanged = cur.waitingForDecision !== nextWaitingForDecision;
            const fgPhaseChanged =
              hasEffectiveFgPhase && cur.foregroundPhase !== effectiveForegroundPhase;
            if (
              shouldSyncLatestSeq ||
              cur.turnStatus !== effectiveTurnStatus ||
              cur.undoCount !== target.undoCount ||
              cur.redoCount !== target.redoCount ||
              cur.updatedUnixMs !== nextUpdatedUnixMs ||
              waitingChanged ||
              fgPhaseChanged
            ) {
              return {
                ...cur,
                turnStatus: effectiveTurnStatus,
                latestSeq: isNowStreaming ? cur.latestSeq : effectiveLatestSeq,
                undoCount: target.undoCount,
                redoCount: target.redoCount,
                updatedUnixMs: nextUpdatedUnixMs,
                waitingForDecision: nextWaitingForDecision,
                ...(hasEffectiveFgPhase ? { foregroundPhase: effectiveForegroundPhase } : {}),
              };
            }
            return null;
          }
          const fgPhaseChanged =
            hasEffectiveFgPhase && cur.foregroundPhase !== effectiveForegroundPhase;
          return cur.waitingForDecision !== nextWaitingForDecision || fgPhaseChanged
            ? {
                ...cur,
                waitingForDecision: nextWaitingForDecision,
                ...(hasEffectiveFgPhase ? { foregroundPhase: effectiveForegroundPhase } : {}),
              }
            : null;
        },
      );
      const nextSessions = patched.nextSessions;
      const nextSessionsByNode = patched.nextSessionsByNode;
      if (
        hasEffectiveFgPhase &&
        (nextSessions !== prev.sessions || nextSessionsByNode !== prev.sessionsByNode)
      ) {
        recordPhaseWriteEpoch(activeNodeHint, target ? target.sessionId : activeId);
      }

      if (!isNowStreaming) {
        const nextSeq = Math.max(
          parseSeqNumber(nextView.latestSeq),
          parseSeqNumber(nextView.session?.latestSeq),
        );
        if (nextSeq > 0) {
          settledReadTarget = { sessionId: activeId, seq: nextSeq };
        }
      }

      const parentId = nextView.session?.parentSessionId?.trim() ?? '';
      const nextIdsMap = syncSessionApprovalsInMap(
        prev.pendingApprovalIdsBySession,
        activeId,
        nextView.pendingApprovals,
        parentId,
        prev.pendingApprovalBySession,
      );
      const nextPendingMap = derivePendingCounts(nextIdsMap, prev.pendingApprovalBySession);

      const hasHistoryMutationFrame = relevant.some(
        (frame) => frame.event === 'sessionRolledBack' || frame.event === 'sessionRedone',
      );
      if (hasHistoryMutationFrame) {
        historyWindowEpoch += 1;
        evictCachedSessionView(activeId, prev.activeSessionKey?.nodeId);
      }
      for (const frame of relevant) {
        if (frame.event === 'userTurnCommitted' && frame.userTurnCommitted?.sourceDeliveryIds?.length) {
          for (const committedId of frame.userTurnCommitted.sourceDeliveryIds) {
            deleteDeliveryLocalPayload(activeId, committedId);
          }
        } else if (frame.event === 'steerCommitted' && frame.steerCommitted?.clientCmdId) {
          deleteDeliveryLocalPayload(activeId, frame.steerCommitted.clientCmdId);
        } else if (frame.event === 'queueUpdated' && frame.queueUpdated) {
          reconcileSessionDeliveryLocalPayloads(activeId, nextView.remoteQueue, nextView.deliveryDrafts);
        } else if (frame.event === 'watchAttached' && frame.watchAttached?.deliveryQueue) {
          reconcileSessionDeliveryLocalPayloads(activeId, nextView.remoteQueue, nextView.deliveryDrafts);
        }
      }

      return {
        sessions: nextSessions,
        ...(nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: nextSessionsByNode }
          : {}),
        firstMessageBySession: reconcileFirstMessage(prev, activeId, nextView),
        view: nextView,
        committedTurns: nextView.committedTurns,
        activeTurn: nextView.activeTurn,
        pendingApprovalIdsBySession: nextIdsMap,
        pendingApprovalBySession: nextPendingMap,
        pendingDecisionBySession: nextDecisionMap,
        pendingForkDraftBySession: nextDrafts,
        ...(clearedDismissedInFrames
          ? { optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord() }
          : {}),
        ...(submittedQuestionStateChanged
          ? { submittedQuestionToolIdsBySession: buildSubmittedQuestionToolIdsRecord() }
          : {}),
        ...(hasHistoryMutationFrame
          ? { loadingOlderMessages: false, olderMessagesError: null }
          : {}),
      };
    });
    const activeNodeForProgress = get().activeSessionKey?.nodeId;
    const activeSidForProgress = get().activeSessionId;
    const progressStore = usePluginToolProgressStore.getState();
    for (const frame of frames) {
      const fSid = (frame.sessionId || activeSidForProgress || '').trim();
      if (!fSid) continue;
      const fNode = (frame as { readonly nodeId?: string }).nodeId ?? activeNodeForProgress;
      if (frame.event === 'toolCallCompleted' && frame.toolCallCompleted) {
        progressStore.clearExecution({
          nodeId: fNode,
          sessionId: fSid,
          executionId: frame.toolCallCompleted.toolMeta?.nativeExecutionId,
          toolCallId: frame.toolCallCompleted.toolCallId,
        });
      } else if (
        frame.event === 'nativeToolUpdated' &&
        frame.nativeToolUpdated &&
        isTerminalNativeToolPhase(frame.nativeToolUpdated.toolMeta?.phase)
      ) {
        progressStore.clearExecution({
          nodeId: fNode,
          sessionId: fSid,
          executionId:
            frame.nativeToolUpdated.nativeExecutionId ||
            frame.nativeToolUpdated.toolMeta?.nativeExecutionId,
          toolCallId: frame.nativeToolUpdated.toolCallId,
        });
      } else if (
        frame.event === 'turnSettled' ||
        frame.event === 'turnAborted' ||
        frame.event === 'sessionRolledBack'
      ) {
        progressStore.clearSession(fSid, fNode);
      }
    }
    const hasToolCompleted = frames.some((f) => f.event === 'toolCallCompleted');
    const hasTurnOrRollbackSettled = frames.some(
      (f) =>
        f.event === 'turnSettled' ||
        f.event === 'sessionRolledBack' ||
        f.event === 'sessionRedone',
    );
    if (hasTurnOrRollbackSettled) {
      const ws = useWorkspaceStore.getState();
      ws.bumpCheckpointRevision();
      ws.scheduleWorkspaceFilesRefresh(undefined, 350);
      ws.scheduleWorkspaceGitRefresh(undefined, 350);
      if (
        frames.some(
          (f) =>
            (f.event === 'sessionRolledBack' &&
              (f.sessionRolledBack?.restoredFilesCount ?? 0) > 0) ||
            (f.event === 'sessionRedone' && (f.sessionRedone?.restoredFilesCount ?? 0) > 0),
        )
      ) {
        void ws.loadWorkspaceGit(undefined, { silent: true });
      }
    } else if (hasToolCompleted) {
      // BUG 0050：工具调用完成后防抖同步目录树与 Git 状态，避免新建文件等待窗口失焦回焦才出现。
      const ws = useWorkspaceStore.getState();
      ws.scheduleWorkspaceFilesRefresh(undefined, 400);
      ws.scheduleWorkspaceGitRefresh(undefined, 400);
    }
    if (settledReadTarget !== null) {
      const target: { sessionId: string; seq: number } = settledReadTarget;
      markSessionReadIfNeeded(target.sessionId, target.seq, get().activeSessionKey?.nodeId, {
        immediate: true,
      });
    }
    const failedApprovalExecs = frames
      .map((f) =>
        f.event === 'approvalExecutionChanged' ? f.approvalExecutionChanged?.execution : null,
      )
      .filter(
        (exec): exec is NonNullable<typeof exec> =>
          Boolean(exec && exec.state === 'APPROVAL_EXECUTION_STATE_FAILED'),
      );
    for (const exec of failedApprovalExecs) {
      const detail = exec.failureReason?.trim();
      pendingToasts.push({
        message: detail ? `审批后续执行失败：${detail}` : '审批已通过，但后续执行失败',
        level: 'error',
      });
    }
    if (pendingToasts.length > 0) {
      const ui = useUiStore.getState();
      for (const item of pendingToasts) {
        ui.pushToast(item.message, item.level);
      }
    }
  },

  flushPendingFrames: () => {
    flushSessionBatcher();
  },

  applySnapshotRefresh: (payload) => {
    const state = get();
    if (payload.sessionId !== state.activeSessionId) return;
    if (!isFrameForActiveNode(payload.nodeId, state.activeSessionKey)) return;
    usePluginToolProgressStore
      .getState()
      .clearSession(payload.sessionId, payload.nodeId ?? state.activeSessionKey?.nodeId);
    evictCachedSessionView(payload.sessionId, payload.nodeId ?? state.activeSessionKey?.nodeId);
    get().flushPendingFrames();
    // 递增历史窗口代次，作废此前在途的 loadOlderMessages 过期回包（BUG 0148）。
    historyWindowEpoch += 1;
    refreshVisibleRecap(payload.sessionId);
    const seededDrafts = seedDeliveryDraftsForSession(payload.sessionId, get().view.deliveryDrafts);
    const hydrated = hydrateSessionSnapshot(payload.snapshot, seededDrafts);
    useTerminalStore
      .getState()
      .hydrateSessionTasks(
        payload.sessionId,
        payload.snapshot.sessionTasks ?? [],
        payload.nodeId ?? state.activeSessionKey?.nodeId,
      );
    if (payload.snapshot.deliveryQueue) {
      reconcileSessionDeliveryLocalPayloads(
        payload.sessionId,
        hydrated.remoteQueue,
        hydrated.deliveryDrafts,
      );
    }
    const message =
      payload.reason === 'stream_gap'
        ? '连接曾发生丢帧，已从快照同步最新状态'
        : '连接已恢复，已从快照同步最新状态';
    set((prev) => {
      if (prev.activeSessionId !== payload.sessionId) return prev;
      // 若此前已向上翻页且新快照与现有窗口存在连续重叠锚点，安全保留较早历史前缀并绝不复活已回退轮次（BUG 0148）；
      // 若存在尚未落盘的在途异步乐观发送，一并保全避免快照刷新瞬间把刚发出的用户气泡抹掉。
      const refreshNodeKey =
        (payload.nodeId ?? '').trim() ||
        prev.activeSessionKey?.nodeId ||
        prev.nodeIdBySessionId[payload.sessionId] ||
        'default';
      const knownEpoch = lastNoticeEpochByNode.get(refreshNodeKey);
      const hydratedWithEpoch = knownEpoch ? { ...hydrated, daemonEpoch: knownEpoch } : hydrated;
      const mergedWithOptimistic = mergePendingOptimisticTurnIntoView(
        payload.sessionId,
        mergeRefreshedSessionSnapshot(prev.view, hydratedWithEpoch),
      );
      const prunedRefreshDismissed = pruneOptimisticallyDismissedApprovalsFromSnapshot(
        payload.sessionId,
        mergedWithOptimistic.pendingApprovals,
        mergedWithOptimistic,
      );
      const prunedRefreshSubmitted = pruneSubmittedQuestionToolIdsFromSnapshot(
        payload.sessionId,
        mergedWithOptimistic,
      );
      const filteredRefreshApprovals = filterOutOptimisticallyDismissedApprovals(
        payload.sessionId,
        mergedWithOptimistic.pendingApprovals,
      );
      const mergedView =
        filteredRefreshApprovals === mergedWithOptimistic.pendingApprovals
          ? mergedWithOptimistic
          : { ...mergedWithOptimistic, pendingApprovals: filteredRefreshApprovals };
      const parentId = mergedView.session?.parentSessionId?.trim() ?? '';
      const nextIdsMap = syncSessionApprovalsInMap(
        prev.pendingApprovalIdsBySession,
        payload.sessionId,
        mergedView.pendingApprovals,
        parentId,
        prev.pendingApprovalBySession,
      );
      const refreshedWaiting = isViewWaitingForDecision(mergedView, payload.sessionId);
      const nextDecisionMap = setSessionPendingDecision(
        prev.pendingDecisionBySession,
        payload.sessionId,
        refreshedWaiting,
      );
      let nextSessions = prev.sessions;
      let nextSessionsByNode = prev.sessionsByNode;
      if (mergedView.session) {
        const target = mergedView.session;
        const authoritativeTurnStatus = resolveAuthoritativeTurnStatus(
          mergedView.turnStatus,
          target.turnStatus,
        );
        const authoritativeLatestSeq =
          parseSeqNumber(mergedView.latestSeq) > parseSeqNumber(target.latestSeq)
            ? mergedView.latestSeq
            : target.latestSeq;
        const authoritativeFgPhase =
          resolveEffectiveForegroundPhase(mergedView) ?? target.foregroundPhase;
        const patched = patchSessionSummaryInTopAndBuckets(
          prev.sessions,
          prev.sessionsByNode,
          target.sessionId,
          payload.nodeId ?? prev.activeSessionKey?.nodeId,
          (cur) => {
            const mergedSummary = mergeSessionSummaryMonotonic(cur, {
              ...cur,
              title: target.title || cur.title,
              providerId: target.providerId,
              harnessKind: target.harnessKind,
              harnessCapabilities: target.harnessCapabilities,
              modelProvider: target.modelProvider,
              modelId: target.modelId,
              configOptions: target.configOptions,
              activeSegmentId: target.activeSegmentId,
              segmentCount: target.segmentCount,
              pendingContinuationId: target.pendingContinuationId,
              continuationState: target.continuationState,
              activeTurnId: target.activeTurnId,
              turnStatus: authoritativeTurnStatus,
              latestSeq: authoritativeLatestSeq,
              lastReadSeq: target.lastReadSeq,
              updatedUnixMs: target.updatedUnixMs || cur.updatedUnixMs,
              undoCount: target.undoCount,
              redoCount: target.redoCount,
              waitingForDecision: refreshedWaiting,
              ...(authoritativeFgPhase &&
              authoritativeFgPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
                ? { foregroundPhase: authoritativeFgPhase }
                : {}),
              editDiff: target.editDiff,
            });
            return cur.title !== mergedSummary.title ||
              cur.turnStatus !== mergedSummary.turnStatus ||
              cur.latestSeq !== mergedSummary.latestSeq ||
              cur.lastReadSeq !== mergedSummary.lastReadSeq ||
              cur.updatedUnixMs !== mergedSummary.updatedUnixMs ||
              cur.activeTurnId !== mergedSummary.activeTurnId ||
              cur.activeSegmentId !== mergedSummary.activeSegmentId ||
              cur.segmentCount !== mergedSummary.segmentCount ||
              cur.pendingContinuationId !== mergedSummary.pendingContinuationId ||
              cur.continuationState !== mergedSummary.continuationState ||
              cur.providerId !== mergedSummary.providerId ||
              cur.harnessKind !== mergedSummary.harnessKind ||
              cur.modelProvider !== mergedSummary.modelProvider ||
              cur.modelId !== mergedSummary.modelId ||
              cur.undoCount !== mergedSummary.undoCount ||
              cur.redoCount !== mergedSummary.redoCount ||
              cur.waitingForDecision !== mergedSummary.waitingForDecision ||
              cur.foregroundPhase !== mergedSummary.foregroundPhase ||
              !areSessionEditDiffsEqual(cur.editDiff, mergedSummary.editDiff)
              ? mergedSummary
              : null;
          },
        );
        nextSessions = patched.nextSessions;
        nextSessionsByNode = patched.nextSessionsByNode;
      }
      return {
        sessions: nextSessions,
        ...(nextSessionsByNode !== prev.sessionsByNode
          ? { sessionsByNode: nextSessionsByNode }
          : {}),
        firstMessageBySession: reconcileFirstMessage(prev, payload.sessionId, mergedView),
        view: mergedView,
        committedTurns: mergedView.committedTurns,
        activeTurn: mergedView.activeTurn,
        snapshotHydrationEpoch: prev.snapshotHydrationEpoch + 1,
        loadingOlderMessages: false,
        olderMessagesError: null,
        streamGapNotice: {
          sessionId: payload.sessionId,
          reason: payload.reason,
          message,
          timestampUnixMs: Date.now(),
        },
        pendingApprovalIdsBySession: nextIdsMap,
        pendingApprovalBySession: derivePendingCounts(nextIdsMap, prev.pendingApprovalBySession),
        pendingDecisionBySession: nextDecisionMap,
        ...(prunedRefreshDismissed
          ? { optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord() }
          : {}),
        ...(prunedRefreshSubmitted
          ? { submittedQuestionToolIdsBySession: buildSubmittedQuestionToolIdsRecord() }
          : {}),
      };
    });
    markSessionReadIfNeeded(
      payload.sessionId,
      Math.max(
        parseSeqNumber(hydrated.latestSeq),
        parseSeqNumber(hydrated.session?.latestSeq),
      ),
      payload.nodeId ?? get().activeSessionKey?.nodeId,
    );
  },

  dismissStreamGapNotice: () => {
    set({ streamGapNotice: null });
  },

  handleCallbackFrame: (frame) => {
    if (frame.payload !== 'toolEditProgress' || !frame.toolEditProgress) {
      return;
    }
    if (!isFrameForActiveNode(frame.nodeId, get().activeSessionKey)) {
      return;
    }
    const targetSessionId = frame.sessionId?.trim();
    if (!targetSessionId) return;
    set((prev) => {
      if (prev.activeSessionId !== targetSessionId) return prev;
      const nextView = applyToolEditProgressCallback(prev.view, frame.toolEditProgress!);
      if (nextView === prev.view) return prev;
      return { view: nextView };
    });
  },

  applyNotice: (frame) => {
    get().handleNotice(frame);
  },

  handleNotice: (frame) => {
    const noticeNodeId = (frame.nodeId ?? '').trim() || resolveFocusedOrDefaultNodeId();
    const isNoticeActiveNode = isFrameForActiveNode(frame.nodeId, get().activeSessionKey);
    if (frame.payload === 'heartbeat' && frame.heartbeat?.daemonEpoch) {
      const epochNodeKey = noticeNodeId || 'default';
      const nextEpoch = frame.heartbeat.daemonEpoch.trim();
      if (nextEpoch) {
        const prevEpoch = lastNoticeEpochByNode.get(epochNodeKey);
        if (prevEpoch && prevEpoch !== nextEpoch) {
          clearPhaseNoticeWatermarksForNode(epochNodeKey);
        }
        lastNoticeEpochByNode.set(epochNodeKey, nextEpoch);
      }
      return;
    }
    if (frame.payload === 'daemonStatus' && frame.daemonStatus) {
      const ds = frame.daemonStatus;
      const text = formatDaemonStatusNoticeMessage({
        errorReason: ds.errorReason,
        errorMetadata: ds.errorMetadata,
        message: ds.message,
      });
      if (text) {
        const level =
          ds.level === 'error'
            ? 'error'
            : ds.level === 'warn' || ds.level === 'warning'
              ? 'warning'
              : 'info';
        useUiStore.getState().pushToast(text, level);
      }
      return;
    }
    if (frame.payload === 'sessionChanged') {
      const changed = frame.sessionChanged;
      const patchSessionEditDiff = (
        targetSid: string,
        targetNodeId: string,
        nextRaw: unknown,
      ): void => {
        const cleanSid = targetSid.trim();
        if (!cleanSid) return;
        const nextDiff = normalizeSessionEditDiff(nextRaw);
        if (!nextDiff) return;
        const nextDiffTs = parseEditDiffUnixMsBigInt(nextDiff.updatedUnixMs);
        const computeNextSummary = (
          cur: SessionSummary__Output,
        ): SessionSummary__Output | null => {
          const curDiff = normalizeSessionEditDiff(cur.editDiff);
          const curDiffTs = parseEditDiffUnixMsBigInt(curDiff?.updatedUnixMs);
          if (curDiffTs > nextDiffTs) {
            return null;
          }
          if (areSessionEditDiffsEqual(cur.editDiff, nextDiff)) {
            return null;
          }
          return { ...cur, editDiff: nextDiff };
        };

        patchCachedSessionViewEditDiff(cleanSid, targetNodeId, computeNextSummary);
        set((prev) => {
          const patched = patchSessionSummaryInTopAndBuckets(
            prev.sessions,
            prev.sessionsByNode,
            cleanSid,
            targetNodeId,
            computeNextSummary,
          );
          const isMatchingViewSession =
            prev.view.session != null &&
            prev.view.session.sessionId === cleanSid &&
            (!targetNodeId ||
              targetNodeId === 'default' ||
              !prev.activeSessionKey?.nodeId ||
              prev.activeSessionKey.nodeId === 'default' ||
              prev.activeSessionKey.nodeId === targetNodeId);
          const nextViewSession = isMatchingViewSession
            ? (computeNextSummary(prev.view.session!) ?? prev.view.session)
            : prev.view.session;
          if (
            patched.nextSessions === prev.sessions &&
            patched.nextSessionsByNode === prev.sessionsByNode &&
            nextViewSession === prev.view.session
          ) {
            return prev;
          }
          return {
            ...(patched.nextSessions !== prev.sessions ? { sessions: patched.nextSessions } : {}),
            ...(patched.nextSessionsByNode !== prev.sessionsByNode
              ? { sessionsByNode: patched.nextSessionsByNode }
              : {}),
            ...(nextViewSession !== prev.view.session
              ? { view: { ...prev.view, session: nextViewSession } }
              : {}),
          };
        });
      };

      if (changed?.sessionId) {
        const changedSid = changed.sessionId.trim();
        const matchingCacheEntries: CachedSessionViewEntry[] = [];
        if (noticeNodeId && noticeNodeId !== 'default') {
          const directEntry = sessionViewLruCache.get(
            makeSessionViewCacheKey(noticeNodeId, changedSid),
          );
          if (directEntry) matchingCacheEntries.push(directEntry);
          const defaultEntry = sessionViewLruCache.get(
            makeSessionViewCacheKey('default', changedSid),
          );
          if (defaultEntry) matchingCacheEntries.push(defaultEntry);
        } else {
          const suffix = `::${changedSid}`;
          for (const [key, entry] of sessionViewLruCache.entries()) {
            if (key.endsWith(suffix)) {
              matchingCacheEntries.push(entry);
            }
          }
        }
        if (matchingCacheEntries.length > 0) {
          const rawNoticeSeq =
            changed.latestSeq !== undefined && changed.latestSeq !== null
              ? String(changed.latestSeq).trim()
              : '';
          const noticeSeqStr =
            rawNoticeSeq && rawNoticeSeq !== '0' && parseSeqNumber(rawNoticeSeq) > 0
              ? rawNoticeSeq
              : '';
          const shouldEvictForAction =
            changed.action !== 'edit_diff_changed' &&
            changed.action !== 'read_seq_updated' &&
            matchingCacheEntries.some(
              (cachedForNotice) =>
                changed.action === 'deleted' ||
                changed.action === 'archived' ||
                changed.action === 'unarchived' ||
                changed.action === 'turn_started' ||
                changed.action === 'turn_settled' ||
                changed.action === 'turn_aborted' ||
                changed.action === 'rolled_back' ||
                changed.action === 'redone' ||
                (changed.action === 'runtime_phase_changed' &&
                  normalizeForegroundPhaseForCompare(
                    resolveEffectiveForegroundPhase(cachedForNotice.view),
                  ) !== normalizeForegroundPhaseForCompare(changed.foregroundPhase)) ||
                (changed.action === 'updated' &&
                  Boolean(changed.waitingForDecision) !==
                    Boolean(
                      cachedForNotice.view.session?.waitingForDecision ||
                        cachedForNotice.view.runtimeState?.waitingForDecision,
                    )) ||
                (Boolean(noticeSeqStr) && cachedForNotice.view.latestSeq !== noticeSeqStr),
            );
          if (shouldEvictForAction) {
            evictCachedSessionView(changedSid, noticeNodeId);
          }
        }
      }
      if (changed?.action === 'recap_updated') {
        if (changed.sessionId) refreshVisibleRecap(changed.sessionId, 'update');
        return;
      }
      if (changed?.action === 'read_seq_updated') {
        // 仅推进已读位点的轻量通知，绝不触发全量 refreshSessions() 回声风暴。
        return;
      }
      if (changed?.action === 'edit_diff_changed') {
        // 仅原地刷新会话未提交编辑差异的轻量通知，严禁驱逐 LRU 或触发全量 refreshSessions() 回声风暴（design/0098 §6.2）。
        if (changed.sessionId) {
          patchSessionEditDiff(changed.sessionId, noticeNodeId, changed.editDiff);
        }
        return;
      }
      if (changed?.action === 'runtime_phase_changed' && changed.sessionId) {
        // 仅同步前景静默阶段（ACTIVE ⇄ WAITING_ASYNC / WAITING_DECISION / IDLE）的轻量通知，
        // 原位刷新侧栏摘要与当前视图会话前景态，绝不触发全量 refreshSessions() 回声风暴（BUG 0195）。
        // 跨通道竞态守卫（Q-04 / Q-06 / Q-07 / Q-10 / Q-11 / Q-12）：
        // 1. 拒绝 <= 已消费 numeric noticeId 水位线的重复/乱序通知（合法同值通知同样推进水位线）；
        // 2. 仅当活跃会话确实处于已附着实时 WatchSession（isLiveWatchAttachedForSession）且持有有效 revision > 0 时，
        //    才以 WatchSession 有序流为唯一真源（缓存切回或流断线期间不阻断合法 Notice 恢复）；
        // 3. 严格按 (nodeId, sessionId) 隔离多节点同名会话，拒绝跨节点污染顶层列表与 view.session；
        // 4. 拒绝落后于本地 latestSeq（含活跃视图 latestSeq）的迟到通知，并禁止把已结算会话误翻回 ACTIVE / WAITING_ASYNC。
        const targetSid = changed.sessionId.trim();
        const nextFgPhase = changed.foregroundPhase;
        const noticeSeq = changed.latestSeq ? String(changed.latestSeq) : '';
        const parsedNoticeId = parseNumericNoticeId(frame.noticeId);
        const phaseScopeKey = makePhaseNoticeScopeKey(noticeNodeId, targetSid);
        if (parsedNoticeId !== null) {
          const prevWatermark = lastAppliedPhaseNoticeIdByScope.get(phaseScopeKey);
          if (prevWatermark !== undefined && parsedNoticeId <= prevWatermark) {
            return;
          }
        }
        const isActivePhaseOnly = nextFgPhase === 'SESSION_FOREGROUND_PHASE_ACTIVE';
        const isWaitingAsyncPhase = nextFgPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC';
        const noticeTurnStatus = changed.turnStatus;
        const allowsCompletedWaitingAsync =
          isWaitingAsyncPhase && noticeTurnStatus === 'TURN_STATUS_COMPLETED';
        const hasPendingOptimisticTurn =
          isNoticeActiveNode && pendingOptimisticTurnsBySession.has(targetSid);
        if (
          hasPendingOptimisticTurn &&
          nextFgPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC'
        ) {
          // 刚在 WAITING_ASYNC 下 0ms 乐观直发新消息时，忽略旧回合迟到的 WAITING_ASYNC 广播，防止把新轮反手翻回等待态。
          return;
        }
        if (targetSid && nextFgPhase && nextFgPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED') {
          let acceptedValidNotice = false;
          let wrotePhase = false;
          set((prev) => {
            const explicitNode =
              noticeNodeId && noticeNodeId !== 'default' ? noticeNodeId : '';
            const isMultiNodeStore = Object.keys(prev.sessionsByNode).length > 1;
            const viewNodeMatches =
              !explicitNode ||
              !prev.activeSessionKey?.nodeId ||
              prev.activeSessionKey.nodeId === 'default' ||
              prev.activeSessionKey.nodeId === explicitNode;
            const isActiveTarget =
              prev.activeSessionId === targetSid &&
              !prev.loadingSnapshot &&
              prev.view.session?.sessionId === targetSid &&
              viewNodeMatches;
            if (isActiveTarget) {
              const activeViewSeq = Math.max(
                parseSeqNumber(prev.view.latestSeq),
                parseSeqNumber(prev.view.session?.latestSeq),
              );
              if (
                noticeSeq &&
                activeViewSeq > 0 &&
                compareSeq(noticeSeq, String(activeViewSeq)) < 0
              ) {
                return prev;
              }
              const liveRtPhase = prev.view.runtimeState?.foregroundPhase;
              const hasLiveWatchRuntime = Boolean(
                isLiveWatchAttachedForSession(targetSid, noticeNodeId) &&
                  prev.view.runtimeState &&
                  parseRuntimeRevision(prev.view.runtimeState.revision) > 0n &&
                  liveRtPhase &&
                  liveRtPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
              );
              if (hasLiveWatchRuntime) {
                return prev;
              }
            }
            const isEligibleSummary = (item: SessionSummary__Output): boolean => {
              if (item.sessionId !== targetSid) {
                return false;
              }
              if (noticeSeq && item.latestSeq && compareSeq(noticeSeq, item.latestSeq) < 0) {
                return false;
              }
              if (isActivePhaseOnly && item.turnStatus !== 'TURN_STATUS_RUNNING') {
                return false;
              }
              if (
                isWaitingAsyncPhase &&
                item.turnStatus !== 'TURN_STATUS_RUNNING' &&
                !(allowsCompletedWaitingAsync && item.turnStatus === 'TURN_STATUS_COMPLETED')
              ) {
                return false;
              }
              return true;
            };

            const nextSessionsByNode = mapSessionsInBuckets(prev.sessionsByNode, (item, nid) => {
              const nodeMatches = !explicitNode
                ? !isMultiNodeStore || nid === 'default'
                : nid === explicitNode;
              if (!nodeMatches || !isEligibleSummary(item)) {
                return item;
              }
              acceptedValidNotice = true;
              if (item.foregroundPhase === nextFgPhase) {
                return item;
              }
              wrotePhase = true;
              return { ...item, foregroundPhase: nextFgPhase };
            });

            let nextSessions = prev.sessions;
            if (isMultiNodeStore && explicitNode) {
              if (nextSessionsByNode !== prev.sessionsByNode) {
                const connState = useConnectionStore.getState();
                nextSessions = projectTopLevelSessions(nextSessionsByNode, connState.viewScope, {
                  pendingApprovalBySession: prev.pendingApprovalBySession,
                  pendingDecisionBySession: prev.pendingDecisionBySession,
                });
              }
            } else {
              let sessionsChanged = false;
              const mapped = prev.sessions.map((item) => {
                if (!isEligibleSummary(item)) {
                  return item;
                }
                if (explicitNode) {
                  const ownerNode = prev.nodeIdBySessionId[item.sessionId];
                  if (ownerNode && ownerNode !== 'default' && ownerNode !== explicitNode) {
                    return item;
                  }
                }
                acceptedValidNotice = true;
                if (item.foregroundPhase === nextFgPhase) {
                  return item;
                }
                sessionsChanged = true;
                wrotePhase = true;
                return { ...item, foregroundPhase: nextFgPhase };
              });
              if (sessionsChanged) {
                nextSessions = mapped;
              }
            }

            const canApplyToView =
              prev.view.session != null &&
              viewNodeMatches &&
              isEligibleSummary(prev.view.session) &&
              (!noticeSeq ||
                !prev.view.latestSeq ||
                compareSeq(noticeSeq, prev.view.latestSeq) >= 0) &&
              (!isActivePhaseOnly ||
                prev.view.turnStatus === 'TURN_STATUS_RUNNING' ||
                prev.view.turnStatus === 'TURN_STATUS_UNSPECIFIED') &&
              (!isWaitingAsyncPhase ||
                prev.view.turnStatus === 'TURN_STATUS_RUNNING' ||
                prev.view.turnStatus === 'TURN_STATUS_UNSPECIFIED' ||
                (allowsCompletedWaitingAsync && prev.view.turnStatus === 'TURN_STATUS_COMPLETED'));
            if (canApplyToView) {
              acceptedValidNotice = true;
            }
            const nextViewSession =
              canApplyToView && prev.view.session!.foregroundPhase !== nextFgPhase
                ? { ...prev.view.session!, foregroundPhase: nextFgPhase }
                : prev.view.session;
            if (nextViewSession !== prev.view.session) {
              wrotePhase = true;
            }
            const nextViewRuntime =
              canApplyToView &&
              prev.view.runtimeState &&
              !isLiveWatchAttachedForSession(targetSid, noticeNodeId) &&
              prev.view.runtimeState.foregroundPhase !== nextFgPhase
                ? {
                    ...prev.view.runtimeState,
                    foregroundPhase: nextFgPhase,
                    ...(nextFgPhase !== 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC'
                      ? { asyncWait: null }
                      : {}),
                  }
                : prev.view.runtimeState;
            if (
              nextSessions === prev.sessions &&
              nextSessionsByNode === prev.sessionsByNode &&
              nextViewSession === prev.view.session &&
              nextViewRuntime === prev.view.runtimeState
            ) {
              return prev;
            }
            return {
              ...(nextSessions !== prev.sessions ? { sessions: nextSessions } : {}),
              ...(nextSessionsByNode !== prev.sessionsByNode
                ? { sessionsByNode: nextSessionsByNode }
                : {}),
              ...(nextViewSession !== prev.view.session || nextViewRuntime !== prev.view.runtimeState
                ? {
                    view: {
                      ...prev.view,
                      ...(nextViewSession !== prev.view.session
                        ? { session: nextViewSession }
                        : {}),
                      ...(nextViewRuntime !== prev.view.runtimeState
                        ? { runtimeState: nextViewRuntime }
                        : {}),
                    },
                  }
                : {}),
            };
          });
          if (acceptedValidNotice && parsedNoticeId !== null) {
            lastAppliedPhaseNoticeIdByScope.set(phaseScopeKey, parsedNoticeId);
          }
          if (wrotePhase) {
            recordPhaseWriteEpoch(noticeNodeId, targetSid);
          }
        }
        return;
      }
      if (
        changed?.action === 'tag_definition_upserted' ||
        changed?.action === 'tag_definition_deleted' ||
        changed?.action === 'tag_definitions_changed' ||
        changed?.action === 'tags_updated'
      ) {
        scheduleTagNoticeRefresh(() => {
          void get().loadTagDefinitions(noticeNodeId);
          void get().refreshSessions('', '', noticeNodeId);
        });
        return;
      }
      if (changed?.action === 'deleted' && changed.sessionId) {
        refreshVisibleRecap(changed.sessionId, 'deleted');
        const deletedId = changed.sessionId;
        clearPhaseTrackingForSession(deletedId, noticeNodeId);
        if (liveWatchAttachedScope?.sessionId === deletedId) {
          liveWatchAttachedScope = null;
        }
        markSessionRecentlyDeleted(deletedId);
        handleSessionDeleted(deletedId, noticeNodeId);
        usePluginToolProgressStore.getState().clearSession(deletedId, noticeNodeId);
        useUiStore.getState().removeSessionReadSeq(deletedId, noticeNodeId);
        pendingOptimisticTurnsBySession.delete(deletedId);
        const clearedDeletedDismissed = clearOptimisticallyDismissedApprovalsForSession(deletedId);
        if (clearedDeletedDismissed) {
          set({
            optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord(),
          });
        }
        const currentState = get();
        const deletedSummary = findSessionSummaryInStore(deletedId, currentState);
        const deletedParentId = findParentSessionIdForSub(deletedId, currentState);
        const wasActive = currentState.activeSessionId === deletedId && isNoticeActiveNode;
        if (wasActive) {
          selectSessionGen += 1;
          historyWindowEpoch += 1;
          get().flushPendingFrames();
          const client = getScopedSessionClient(noticeNodeId);
          if (typeof client.unwatchSession === 'function') {
            void client.unwatchSession(deletedId).catch(() => {});
          }
          const empty = createEmptySessionViewState();
          set({
            activeSessionId: null,
            activeSessionKey: null,
            activeSubagentId: null,
            view: empty,
            committedTurns: empty.committedTurns,
            activeTurn: empty.activeTurn,
            loadingSnapshot: false,
            loadingOlderMessages: false,
            olderMessagesError: null,
            streamGapNotice: null,
          });
          enterSessionOptimistic(null, undefined, noticeNodeId);
          resetWorkspaceIfOwnedByDeletedSession(deletedSummary);
        }
        set((prev) => buildDeletedSessionCachePatch(prev, deletedId, deletedParentId));
        void get()
          .refreshSessions('', '', noticeNodeId)
          .then(async (remaining) => {
            if (wasActive && deletedParentId && get().activeSessionId === null) {
              const parentExists =
                remaining.some((item) => item.sessionId === deletedParentId) ||
                Boolean(findSessionSummaryInStore(deletedParentId, get()));
              if (parentExists) {
                await get().selectSession(deletedParentId, noticeNodeId);
              }
            }
          });
        return;
      }
      if (
        changed?.action === 'created' &&
        changed.sessionId &&
        changed.spawnedBySessionId &&
        changed.spawnedBySessionId === get().activeSessionId &&
        isNoticeActiveNode &&
        changed.sessionId !== get().activeSessionId
      ) {
        const newSessionId = changed.sessionId;
        const newTitle = (changed.title || '').trim() || '新对话';
        useUiStore.getState().pushToast(`已为你创建新对话「${newTitle}」`, 'info', {
          label: '前往查看',
          onClick: () => {
            void get().selectSession(newSessionId, noticeNodeId);
          },
        });
      }
      // 当后端广播会话标题变更（如自动重命名、外部引擎改名或用户手工改名）时，同帧原子同步侧栏、顶栏与看板会话标题，
      // 随后再经 refreshSessions 拉齐完整元数据（标签/置顶/挂载），避免顶栏或看板滞后不同步。
      if (
        (changed?.action === 'updated' || changed?.action === 'metadata_updated') &&
        changed.sessionId
      ) {
        const updatedSessionId = changed.sessionId.trim();
        const updatedTitle = (changed.title || '').trim();
        if (updatedSessionId && updatedTitle) {
          set((prev) => {
            let sessionsChanged = false;
            const nextSessions = prev.sessions.map((item) => {
              if (item.sessionId !== updatedSessionId || item.title === updatedTitle) {
                return item;
              }
              sessionsChanged = true;
              return { ...item, title: updatedTitle };
            });
            const nextSessionsByNode = mapSessionsInBuckets(prev.sessionsByNode, (item, nid) =>
              item.sessionId === updatedSessionId &&
              item.title !== updatedTitle &&
              (!noticeNodeId || noticeNodeId === 'default' || nid === noticeNodeId)
                ? { ...item, title: updatedTitle }
                : item,
            );

            let subsChanged = false;
            const nextSubMap: Record<string, SessionSummary__Output[]> = {
              ...prev.subSessionsByParentId,
            };
            for (const [parentId, list] of Object.entries(prev.subSessionsByParentId)) {
              if (!list.some((item) => item.sessionId === updatedSessionId && item.title !== updatedTitle)) {
                continue;
              }
              subsChanged = true;
              nextSubMap[parentId] = list.map((item) =>
                item.sessionId === updatedSessionId && item.title !== updatedTitle
                  ? { ...item, title: updatedTitle }
                  : item,
              );
            }

            const nextViewSession =
              prev.view.session?.sessionId === updatedSessionId &&
              prev.view.session.title !== updatedTitle
                ? { ...prev.view.session, title: updatedTitle }
                : prev.view.session;

            if (
              !sessionsChanged &&
              nextSessionsByNode === prev.sessionsByNode &&
              !subsChanged &&
              nextViewSession === prev.view.session
            ) {
              return prev;
            }
            return {
              ...(sessionsChanged ? { sessions: nextSessions } : {}),
              ...(nextSessionsByNode !== prev.sessionsByNode
                ? { sessionsByNode: nextSessionsByNode }
                : {}),
              ...(subsChanged ? { subSessionsByParentId: nextSubMap } : {}),
              ...(nextViewSession !== prev.view.session
                ? { view: { ...prev.view, session: nextViewSession } }
                : {}),
            };
          });
        }
      }
      // 同步全会话维度的等待用户决策状态（如后台会话发起 ask_question 暂停或用户直接回复清零），
      // 保障左侧栏无需切入该会话即可实时高亮黄色「需处理」，且绝不被改名 updated 通知误清。
      if (changed?.sessionId) {
        const targetSid = changed.sessionId.trim();
        if (
          targetSid &&
          (changed.action === 'turn_settled' || changed.action === 'turn_started') &&
          changed.editDiff != null
        ) {
          patchSessionEditDiff(targetSid, noticeNodeId, changed.editDiff);
        }
        const noticeWaiting = Boolean(changed.waitingForDecision);
        const noticeSeq = parseSeqNumber(changed.latestSeq);
        const hasPendingOptimistic = pendingOptimisticTurnsBySession.has(targetSid);
        const shouldSetDecisionTrue =
          !hasPendingOptimistic &&
          (changed.action === 'turn_settled' || changed.action === 'updated') &&
          noticeWaiting;
        const shouldClearDecision =
          changed.action === 'turn_started' ||
          changed.action === 'turn_aborted' ||
          (changed.action === 'turn_settled' && !noticeWaiting);
        if (targetSid && (shouldSetDecisionTrue || shouldClearDecision)) {
          const nextWait = shouldSetDecisionTrue;
          set((prev) => {
            const isActiveTarget = prev.view.session?.sessionId === targetSid;
            const activeViewSeq = isActiveTarget
              ? Math.max(
                  parseSeqNumber(prev.view.latestSeq),
                  parseSeqNumber(prev.view.session?.latestSeq),
                )
              : 0;
            // 跨通道乱序护栏：Session Stream 与全局 Notice 通道异步并发；
            // 当活跃会话视图序号已推进到等于或晚于本条 Notice 时，严禁旧的 turn_started / turn_settled Notice
            // 反向擦除流里刚建立的 waitingForDecision 与 waitingDecisionTurnId。
            if (isActiveTarget && activeViewSeq > 0) {
              if (!nextWait && (noticeSeq === 0 || noticeSeq <= activeViewSeq)) {
                return prev;
              }
              if (nextWait && noticeSeq > 0 && noticeSeq < activeViewSeq) {
                return prev;
              }
            }
            if (!isActiveTarget && noticeSeq > 0) {
              const targetSummary = findSessionSummaryInStore(targetSid, prev);
              const summarySeq = parseSeqNumber(targetSummary?.latestSeq);
              if (summarySeq > 0 && noticeSeq < summarySeq) {
                return prev;
              }
            }
            const nextDecisionMap = setSessionPendingDecision(
              prev.pendingDecisionBySession,
              targetSid,
              nextWait,
            );
            const noticeFgPhase = changed.foregroundPhase;
            const hasNoticeFgPhase = Boolean(
              noticeFgPhase && noticeFgPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
            );
            let sessionsChanged = false;
            const nextSessions = prev.sessions.map((item) => {
              if (item.sessionId !== targetSid) {
                return item;
              }
              const waitDiff = item.waitingForDecision !== nextWait;
              const fgDiff = hasNoticeFgPhase && item.foregroundPhase !== noticeFgPhase;
              if (!waitDiff && !fgDiff) {
                return item;
              }
              sessionsChanged = true;
              return {
                ...item,
                waitingForDecision: nextWait,
                ...(fgDiff ? { foregroundPhase: noticeFgPhase } : {}),
              };
            });
            const nextSessionsByNode = mapSessionsInBuckets(prev.sessionsByNode, (item, nid) => {
              if (
                item.sessionId !== targetSid ||
                (noticeNodeId && noticeNodeId !== 'default' && nid !== noticeNodeId)
              ) {
                return item;
              }
              const waitDiff = item.waitingForDecision !== nextWait;
              const fgDiff = hasNoticeFgPhase && item.foregroundPhase !== noticeFgPhase;
              if (!waitDiff && !fgDiff) {
                return item;
              }
              return {
                ...item,
                waitingForDecision: nextWait,
                ...(fgDiff ? { foregroundPhase: noticeFgPhase } : {}),
              };
            });
            const nextViewSession =
              isActiveTarget &&
              prev.view.session &&
              (prev.view.session.waitingForDecision !== nextWait ||
                (hasNoticeFgPhase && prev.view.session.foregroundPhase !== noticeFgPhase))
                ? {
                    ...prev.view.session,
                    waitingForDecision: nextWait,
                    ...(hasNoticeFgPhase ? { foregroundPhase: noticeFgPhase } : {}),
                  }
                : prev.view.session;
            const nextViewRuntime =
              isActiveTarget && prev.view.runtimeState
                ? !nextWait &&
                  (prev.view.runtimeState.waitingForDecision ||
                    Boolean(prev.view.runtimeState.waitingDecisionTurnId))
                  ? {
                      ...prev.view.runtimeState,
                      waitingForDecision: false,
                      waitingDecisionTurnId: '',
                    }
                  : nextWait &&
                      (!prev.view.runtimeState.waitingForDecision ||
                        (hasNoticeFgPhase &&
                          prev.view.runtimeState.foregroundPhase !== noticeFgPhase))
                    ? {
                        ...prev.view.runtimeState,
                        waitingForDecision: true,
                        ...(hasNoticeFgPhase ? { foregroundPhase: noticeFgPhase } : {}),
                      }
                    : prev.view.runtimeState
                : prev.view.runtimeState;
            const viewChanged =
              nextViewSession !== prev.view.session || nextViewRuntime !== prev.view.runtimeState;
            if (
              nextDecisionMap === prev.pendingDecisionBySession &&
              !sessionsChanged &&
              nextSessionsByNode === prev.sessionsByNode &&
              !viewChanged
            ) {
              return prev;
            }
            return {
              ...(sessionsChanged ? { sessions: nextSessions } : {}),
              ...(nextSessionsByNode !== prev.sessionsByNode
                ? { sessionsByNode: nextSessionsByNode }
                : {}),
              pendingDecisionBySession: nextDecisionMap,
              ...(viewChanged
                ? {
                    view: {
                      ...prev.view,
                      ...(nextViewSession !== prev.view.session ? { session: nextViewSession } : {}),
                      ...(nextViewRuntime !== prev.view.runtimeState
                        ? { runtimeState: nextViewRuntime }
                        : {}),
                    },
                  }
                : {}),
            };
          });
          // BUG 0204 (#6c): 当活跃主会话通过 Notice 收到 waitingForDecision=true，但本地视图尚未拿到对应提问工具帧时，
          // 经短暂防抖拉取快照执行静默对账，兜底首帧/跨流丢帧导致 Rim 缺失而不误弹断连横幅。
          if (nextWait && get().activeSessionId === targetSid && !get().loadingSnapshot) {
            const liveView = get().view;
            const hasLocalAskAlready =
              liveView.pendingApprovals.some((a) => isAskUserQuestionToolName(a.toolName)) ||
              Boolean(
                findPendingTurnAskQuestion(liveView.committedTurns, liveView.activeTurn, {
                  runtimeWaitingForDecision: true,
                  runtimeWaitingDecisionTurnId: liveView.runtimeState?.waitingDecisionTurnId,
                }),
              );
            if (!hasLocalAskAlready) {
              const timerKey = `decision:${targetSid}`;
              const existingTimer = activeSessionNoticeReconcileTimers.get(timerKey);
              if (existingTimer) clearTimeout(existingTimer);
              const snapshotGen = selectSessionGen;
              const timer = setTimeout(() => {
                activeSessionNoticeReconcileTimers.delete(timerKey);
                const cur = get();
                if (selectSessionGen !== snapshotGen || cur.activeSessionId !== targetSid) return;
                const alreadyRecovered =
                  cur.view.pendingApprovals.some((a) => isAskUserQuestionToolName(a.toolName)) ||
                  Boolean(
                    findPendingTurnAskQuestion(cur.view.committedTurns, cur.view.activeTurn, {
                      runtimeWaitingForDecision: true,
                      runtimeWaitingDecisionTurnId: cur.view.runtimeState?.waitingDecisionTurnId,
                    }),
                  );
                if (alreadyRecovered) return;
                void getScopedSessionClient(noticeNodeId)
                  .getSessionSnapshot(targetSid, 200)
                  .then((snapshot) => {
                    if (selectSessionGen !== snapshotGen || get().activeSessionId !== targetSid) {
                      return;
                    }
                    const hydrated = hydrateSessionSnapshot(
                      snapshot,
                      seedDeliveryDraftsForSession(targetSid, get().view.deliveryDrafts),
                    );
                    set((prev) => {
                      if (selectSessionGen !== snapshotGen || prev.activeSessionId !== targetSid) {
                        return prev;
                      }
                      const knownEpoch = lastNoticeEpochByNode.get(noticeNodeId || 'default');
                      const hydratedWithEpoch = knownEpoch
                        ? { ...hydrated, daemonEpoch: knownEpoch }
                        : hydrated;
                      const merged = mergePendingOptimisticTurnIntoView(
                        targetSid,
                        mergeRefreshedSessionSnapshot(prev.view, hydratedWithEpoch),
                      );
                      const filteredApprovals = filterOutOptimisticallyDismissedApprovals(
                        targetSid,
                        merged.pendingApprovals,
                      );
                      const finalView =
                        filteredApprovals === merged.pendingApprovals
                          ? merged
                          : { ...merged, pendingApprovals: filteredApprovals };
                      return {
                        view: finalView,
                        committedTurns: finalView.committedTurns,
                        activeTurn: finalView.activeTurn,
                        snapshotHydrationEpoch: prev.snapshotHydrationEpoch + 1,
                        pendingDecisionBySession: setSessionPendingDecision(
                          prev.pendingDecisionBySession,
                          targetSid,
                          isViewWaitingForDecision(finalView, targetSid),
                        ),
                      };
                    });
                  })
                  .catch(() => {});
              }, 120);
              activeSessionNoticeReconcileTimers.set(timerKey, timer);
            }
          }
        }
      }
      void get().refreshSessions('', '', noticeNodeId);
    } else if (frame.payload === 'subSessionChanged' && frame.subSessionChanged) {
      const {
        sessionId,
        parentSessionId,
        action,
        subsessionState,
        title,
        controlMode,
        harnessKind,
        modelId,
      } = frame.subSessionChanged;
      const normalizedParentId = (
        parentSessionId || findParentSessionIdForSub(sessionId, get())
      ).trim();

      if (action === 'deleted') {
        clearPhaseTrackingForSession(sessionId, noticeNodeId);
        if (liveWatchAttachedScope?.sessionId === sessionId) {
          liveWatchAttachedScope = null;
        }
        markSessionRecentlyDeleted(sessionId);
        handleSessionDeleted(sessionId, noticeNodeId);
        usePluginToolProgressStore.getState().clearSession(sessionId, noticeNodeId);
        useUiStore.getState().removeSessionReadSeq(sessionId, noticeNodeId);
        const currentState = get();
        const deletedSummary = findSessionSummaryInStore(sessionId, currentState);
        const wasActive = currentState.activeSessionId === sessionId;
        if (wasActive) {
          selectSessionGen += 1;
          historyWindowEpoch += 1;
          get().flushPendingFrames();
          const client = getVerdorClient();
          if (typeof client.unwatchSession === 'function') {
            void client.unwatchSession(sessionId).catch(() => {});
          }
          const empty = createEmptySessionViewState();
          set({
            activeSessionId: null,
            activeSubagentId: null,
            view: empty,
            committedTurns: empty.committedTurns,
            activeTurn: empty.activeTurn,
            loadingSnapshot: false,
            loadingOlderMessages: false,
            olderMessagesError: null,
            streamGapNotice: null,
          });
          enterSessionOptimistic(null);
          resetWorkspaceIfOwnedByDeletedSession(deletedSummary);
        }
        get().removeSubSession(normalizedParentId, sessionId);
        set((prev) => buildDeletedSessionCachePatch(prev, sessionId, normalizedParentId));
        if (wasActive && normalizedParentId) {
          void get().selectSession(normalizedParentId);
        }
        return;
      }

      // 乐观更新本地已缓存的子会话状态、控制权与标题
      if (normalizedParentId && sessionId) {
        const hasControlMode =
          controlMode && controlMode !== 'SESSION_CONTROL_MODE_UNSPECIFIED';
        const hasHarnessKind =
          harnessKind && harnessKind !== 'HARNESS_KIND_UNSPECIFIED';
        set((prev) => {
          const existing = prev.subSessionsByParentId[normalizedParentId];
          const nextViewSession =
            prev.view.session?.sessionId === sessionId
              ? {
                  ...prev.view.session,
                  ...(title ? { title } : {}),
                  ...(subsessionState ? { subsessionState } : {}),
                  ...(hasControlMode ? { controlMode } : {}),
                  ...(hasHarnessKind ? { harnessKind } : {}),
                  ...(modelId ? { modelId } : {}),
                }
              : prev.view.session;
          if (!existing) {
            return nextViewSession !== prev.view.session
              ? { view: { ...prev.view, session: nextViewSession } }
              : prev;
          }
          const idx = existing.findIndex((item) => item.sessionId === sessionId);
          if (idx < 0) {
            return nextViewSession !== prev.view.session
              ? { view: { ...prev.view, session: nextViewSession } }
              : prev;
          }
          const current = existing[idx];
          const updated: SessionSummary__Output = {
            ...current,
            ...(title ? { title } : {}),
            ...(subsessionState ? { subsessionState } : {}),
            ...(hasControlMode ? { controlMode } : {}),
            ...(hasHarnessKind ? { harnessKind } : {}),
            ...(modelId ? { modelId } : {}),
            ...(subsessionState === 'running'
              ? { turnStatus: 'TURN_STATUS_RUNNING' }
              : subsessionState === 'cancelled'
                ? { turnStatus: 'TURN_STATUS_ABORTED' }
                : subsessionState === 'failed'
                  ? { turnStatus: 'TURN_STATUS_FAILED' }
                  : subsessionState === 'completed'
                    ? { turnStatus: 'TURN_STATUS_COMPLETED' }
                    : {}),
          };
          const nextList = existing.map((item, i) => (i === idx ? updated : item));
          return {
            ...(nextViewSession !== prev.view.session
              ? { view: { ...prev.view, session: nextViewSession } }
              : {}),
            subSessionsByParentId: {
              ...prev.subSessionsByParentId,
              [normalizedParentId]: nextList,
            },
          };
        });

        const state = get();
        const shouldReloadParentSubs =
          state.activeSessionId === normalizedParentId ||
          state.activeSessionId === sessionId ||
          normalizedParentId in state.subSessionsByParentId ||
          state.sessions.some((s) => s.sessionId === normalizedParentId);
        if (shouldReloadParentSubs) {
          void get().loadSubSessions(normalizedParentId, { nodeId: noticeNodeId });
        }
      }
    } else if (frame.payload === 'noticeGap') {
      // BUG 0109 / Q-11: 仅清理触发 Gap 的对应节点水位线，绝不跨节点清空其他健康设备的回放保护。
      const rawNoticeNodeId = (frame.nodeId ?? '').trim();
      clearPhaseNoticeWatermarksForNode(rawNoticeNodeId || 'default');
      void get().refreshSessions('', '', noticeNodeId);
      const currentActive = get().activeSessionId;
      if (currentActive && isNoticeActiveNode) {
        void (
          rawNoticeNodeId && rawNoticeNodeId !== 'default'
            ? get().selectSession(currentActive, rawNoticeNodeId)
            : get().selectSession(currentActive)
        ).catch(() => {});
      }
    } else if (frame.payload === 'approvalPending' && frame.approvalPending) {
      const {
        sessionId,
        approvalId,
        toolCallId,
        toolName,
        summary,
        originSessionId,
        parentSessionId,
        expandsParentScope,
      } = frame.approvalPending;
      const state = get();
      const resolvedParentId = (
        parentSessionId ||
        findParentSessionIdForSub(originSessionId || sessionId, state)
      ).trim();

      const candidateTargets = Array.from(
        new Set([sessionId, originSessionId, resolvedParentId].filter(Boolean)),
      );
      if (candidateTargets.length === 0) return;
      for (const targetId of candidateTargets) {
        evictCachedSessionView(targetId, noticeNodeId);
      }

      const normalizedApprovalId = (approvalId || '').trim();
      if (normalizedApprovalId && isApprovalOptimisticallyDismissed(normalizedApprovalId)) {
        return;
      }
      if (normalizedApprovalId) {
        set((prev) => {
          const nextIdsMap = addApprovalIdToMap(
            prev.pendingApprovalIdsBySession,
            candidateTargets,
            normalizedApprovalId,
          );
          if (nextIdsMap === prev.pendingApprovalIdsBySession) {
            return prev;
          }
          return {
            pendingApprovalIdsBySession: nextIdsMap,
            pendingApprovalBySession: derivePendingCounts(
              nextIdsMap,
              prev.pendingApprovalBySession,
            ),
          };
        });
      } else {
        set((prev) => {
          const nextPending = { ...prev.pendingApprovalBySession };
          for (const targetId of candidateTargets) {
            nextPending[targetId] = (nextPending[targetId] ?? 0) + 1;
          }
          return { pendingApprovalBySession: nextPending };
        });
      }

      // 若用户当前停留在父会话主视图且审批源自子会话：
      // 1) 刷新子会话列表以展示标题与 waiting_approval 状态；
      // 2) 若当前 timeline 尚未包含该 approvalId，立即合并进父 pendingApprovals 并异步拉取父快照补齐完整字段。
      const isSubApprovalForActiveParent =
        Boolean(resolvedParentId) &&
        resolvedParentId === state.activeSessionId &&
        (Boolean(originSessionId) || sessionId !== resolvedParentId);
      if (isSubApprovalForActiveParent) {
        if (originSessionId) {
          void get().loadSubSessions(resolvedParentId);
        }
        const alreadyInTimeline =
          normalizedApprovalId !== '' &&
          state.view.pendingApprovals.some((item) => item.approvalId === normalizedApprovalId);
        if (
          normalizedApprovalId &&
          !alreadyInTimeline &&
          !hasResolvedApprovalInView(state.view, normalizedApprovalId)
        ) {
          const provisionalApproval = normalizePendingApproval({
            approvalId: normalizedApprovalId,
            sessionId: resolvedParentId,
            turnId: state.view.activeTurnId || '',
            toolCallId: toolCallId || '',
            toolName: toolName || '',
            inputJson: '',
            reason: summary || '',
            supportsRewrite: false,
            createdUnixMs: frame.timestampUnixMs || String(Date.now()),
            originSessionId: (originSessionId || sessionId || '').trim(),
            syncProjectIds: [],
            expandsParentScope: Boolean(expandsParentScope),
          });
          set((prev) => {
            if (prev.activeSessionId !== resolvedParentId) return prev;
            const merged = mergePendingApprovals(
              prev.view.pendingApprovals,
              [provisionalApproval],
              prev.view,
            );
            if (merged.length === prev.view.pendingApprovals.length) return prev;
            const nextIdsMap = syncSessionApprovalsInMap(
              prev.pendingApprovalIdsBySession,
              resolvedParentId,
              merged,
              prev.view.session?.parentSessionId ?? '',
              prev.pendingApprovalBySession,
            );
            return {
              view: { ...prev.view, pendingApprovals: merged },
              pendingApprovalIdsBySession: nextIdsMap,
              pendingApprovalBySession: derivePendingCounts(
                nextIdsMap,
                prev.pendingApprovalBySession,
              ),
            };
          });

          const snapshotGen = selectSessionGen;
          void getScopedSessionClient(noticeNodeId)
            .getSessionSnapshot(resolvedParentId, 200)
            .then((snapshot) => {
              if (selectSessionGen !== snapshotGen || get().activeSessionId !== resolvedParentId) {
                return;
              }
              const incoming = (snapshot.pendingApprovals ?? [])
                .map((item) => normalizePendingApproval(item))
                .filter((item) => !resolvedApprovalNoticeIds.has(item.approvalId));
              if (incoming.length === 0) return;
              set((prev) => {
                if (prev.activeSessionId !== resolvedParentId) return prev;
                const merged = mergePendingApprovals(
                  prev.view.pendingApprovals,
                  incoming,
                  prev.view,
                );
                const nextIdsMap = syncSessionApprovalsInMap(
                  prev.pendingApprovalIdsBySession,
                  resolvedParentId,
                  merged,
                  prev.view.session?.parentSessionId ?? '',
                  prev.pendingApprovalBySession,
                );
                return {
                  view: { ...prev.view, pendingApprovals: merged },
                  pendingApprovalIdsBySession: nextIdsMap,
                  pendingApprovalBySession: derivePendingCounts(
                    nextIdsMap,
                    prev.pendingApprovalBySession,
                  ),
                };
              });
            })
            .catch(() => {});
        }
      } else if (
        sessionId === state.activeSessionId &&
        normalizedApprovalId &&
        !state.loadingSnapshot &&
        !state.view.pendingApprovals.some((item) => item.approvalId === normalizedApprovalId) &&
        !hasResolvedApprovalInView(state.view, normalizedApprovalId)
      ) {
        // BUG 0204 (#6b): 活跃主会话自身收到 approvalPending Notice 但实时流尚未送达 approvalRequested 时，
        // 经 120ms 防抖拉取快照对账补齐缺失审批，既避免正常流式双拉取又消除「侧栏亮红点但主视图无 Rim」。
        const targetSid = sessionId;
        const timerKey = `approval:${targetSid}`;
        const existingTimer = activeSessionNoticeReconcileTimers.get(timerKey);
        if (existingTimer) clearTimeout(existingTimer);
        const snapshotGen = selectSessionGen;
        const timer = setTimeout(() => {
          activeSessionNoticeReconcileTimers.delete(timerKey);
          const cur = get();
          if (selectSessionGen !== snapshotGen || cur.activeSessionId !== targetSid) return;
          if (
            isApprovalOptimisticallyDismissed(normalizedApprovalId) ||
            resolvedApprovalNoticeIds.has(normalizedApprovalId) ||
            cur.view.pendingApprovals.some((item) => item.approvalId === normalizedApprovalId) ||
            hasResolvedApprovalInView(cur.view, normalizedApprovalId)
          ) {
            return;
          }
          void getScopedSessionClient(noticeNodeId)
            .getSessionSnapshot(targetSid, 200)
            .then((snapshot) => {
              if (selectSessionGen !== snapshotGen || get().activeSessionId !== targetSid) {
                return;
              }
              const incoming = (snapshot.pendingApprovals ?? [])
                .map((item) => normalizePendingApproval(item))
                .filter(
                  (item) =>
                    !resolvedApprovalNoticeIds.has(item.approvalId) &&
                    !isApprovalOptimisticallyDismissed(item.approvalId),
                );
              if (incoming.length === 0) return;
              set((prev) => {
                if (selectSessionGen !== snapshotGen || prev.activeSessionId !== targetSid) {
                  return prev;
                }
                const merged = mergePendingApprovals(
                  prev.view.pendingApprovals,
                  incoming,
                  prev.view,
                );
                if (merged.length === prev.view.pendingApprovals.length) return prev;
                const nextIdsMap = syncSessionApprovalsInMap(
                  prev.pendingApprovalIdsBySession,
                  targetSid,
                  merged,
                  prev.view.session?.parentSessionId ?? '',
                  prev.pendingApprovalBySession,
                );
                return {
                  view: { ...prev.view, pendingApprovals: merged },
                  pendingApprovalIdsBySession: nextIdsMap,
                  pendingApprovalBySession: derivePendingCounts(
                    nextIdsMap,
                    prev.pendingApprovalBySession,
                  ),
                };
              });
            })
            .catch(() => {});
        }, 120);
        activeSessionNoticeReconcileTimers.set(timerKey, timer);
      }
    } else if (frame.payload === 'approvalResolved' && frame.approvalResolved) {
      const { sessionId, approvalId } = frame.approvalResolved;
      evictCachedSessionView(sessionId, noticeNodeId);
      const normalizedApprovalId = (approvalId || '').trim();
      if (normalizedApprovalId) {
        const clearedNoticeDismissed = unmarkApprovalOptimisticallyDismissed(normalizedApprovalId);
        if (resolvedApprovalNoticeIds.has(normalizedApprovalId)) {
          resolvedApprovalNoticeIds.delete(normalizedApprovalId);
        }
        resolvedApprovalNoticeIds.add(normalizedApprovalId);
        while (resolvedApprovalNoticeIds.size > 512) {
          const oldest = resolvedApprovalNoticeIds.values().next().value;
          if (!oldest) break;
          resolvedApprovalNoticeIds.delete(oldest);
        }
        set((prev) => {
          const { nextIds, changed } = removeApprovalIdFromMap(
            prev.pendingApprovalIdsBySession,
            normalizedApprovalId,
          );
          const hasInView = prev.view.pendingApprovals.some(
            (item) => item.approvalId === normalizedApprovalId,
          );
          if (!changed && !hasInView) {
            return clearedNoticeDismissed
              ? { optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord() }
              : prev;
          }
          const nextPending = changed
            ? derivePendingCounts(nextIds, prev.pendingApprovalBySession)
            : prev.pendingApprovalBySession;
          const nextView = hasInView
            ? {
                ...prev.view,
                pendingApprovals: prev.view.pendingApprovals.filter(
                  (item) => item.approvalId !== normalizedApprovalId,
                ),
              }
            : prev.view;
          return {
            pendingApprovalIdsBySession: nextIds,
            pendingApprovalBySession: nextPending,
            view: nextView,
            ...(clearedNoticeDismissed
              ? { optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord() }
              : {}),
          };
        });
      } else {
        const resolvedParentId = findParentSessionIdForSub(sessionId, get());
        const targetsToDecrement = Array.from(new Set([sessionId, resolvedParentId].filter(Boolean)));
        if (targetsToDecrement.length > 0) {
          set((prev) => {
            const nextPending = { ...prev.pendingApprovalBySession };
            for (const targetId of targetsToDecrement) {
              nextPending[targetId] = Math.max(0, (nextPending[targetId] ?? 1) - 1);
            }
            return { pendingApprovalBySession: nextPending };
          });
        }
      }
    } else if (
      (frame.payload === 'quotaThreshold' || Boolean(frame.quotaThreshold)) &&
      frame.quotaThreshold
    ) {
      useUsageStore.getState().handleNotice(frame);
    }
  },

  handleStreamError: (info) => {
    if (info.stream === 'session' && info.key && isSessionRecentlyDeleted(info.key)) {
      return;
    }
    recordRendererLog(
      'error',
      `stream:${info.stream || 'unknown'}`,
      info.key ? `[${info.key}] ${info.error}` : info.error,
    );
    if (
      info.stream === 'session' &&
      info.key &&
      info.key === get().activeSessionId &&
      isFrameForActiveNode(info.nodeId, get().activeSessionKey)
    ) {
      // Q-04：当前会话 Watch 流发生错误/断连后立即解除实时 Watch 独占标记，允许 WatchNotices 兜底恢复最新前景态。
      liveWatchAttachedScope = null;
      set((prev) => ({
        view: {
          ...prev.view,
          lastError: info.error,
          lastErrorReason: null,
          lastErrorMetadata: null,
          lastErrorSource: 'stream',
          lastErrorTurnId: null,
        },
      }));
    }
  },

  dismissLastError: () => {
    set((prev) => {
      if (!prev.view.lastError && !prev.view.lastErrorReason) return prev;
      return {
        view: {
          ...prev.view,
          lastError: null,
          lastErrorReason: null,
          lastErrorMetadata: null,
          lastErrorSource: null,
          lastErrorTurnId: null,
        },
      };
    });
  },

  resetNode: (nodeId) => {
    const cleanNodeId = nodeId.trim();
    if (!cleanNodeId) return;
    usePluginToolProgressStore.getState().clearNode(cleanNodeId);
    clearPhaseTrackingForNode(cleanNodeId);
    if (liveWatchAttachedScope?.nodeId === cleanNodeId) {
      liveWatchAttachedScope = null;
    }
    evictCachedSessionViewsForNode(cleanNodeId);
    resetCoordinatorForNode(cleanNodeId);
    refreshSessionsGenByNode.delete(cleanNodeId);
    loadedOffsetByNode.delete(cleanNodeId);
    inFlightLoadMoreByNode.delete(cleanNodeId);
    const scopePrefix = `${cleanNodeId}\0`;
    for (const key of [...inFlightRefreshByScope.keys()]) {
      if (key.startsWith(scopePrefix)) inFlightRefreshByScope.delete(key);
    }
    for (const [key, timer] of [...scheduledRefreshTimerByScope.entries()]) {
      if (key.startsWith(scopePrefix)) {
        clearTimeout(timer);
        scheduledRefreshTimerByScope.delete(key);
      }
    }
    for (const key of [...consecutiveRefreshFailuresByScope.keys()]) {
      if (key.startsWith(scopePrefix)) consecutiveRefreshFailuresByScope.delete(key);
    }

    const prevState = get();
    const removedIds = new Set<string>();
    for (const item of prevState.sessionsByNode[cleanNodeId] ?? []) {
      removedIds.add(item.sessionId);
    }
    for (const [sid, ownerNode] of Object.entries(prevState.nodeIdBySessionId)) {
      if (ownerNode === cleanNodeId) {
        removedIds.add(sid);
      }
    }
    for (const sid of removedIds) {
      subSessionLoadGenByParent.delete(sid);
      inFlightSubSessionLoadByParent.delete(sid);
      deliveryLocalPayloadBySession.delete(sid);
      pendingOptimisticTurnsBySession.delete(sid);
      clearOptimisticallyDismissedApprovalsForSession(sid);
    }

    const isActiveNode = prevState.activeSessionKey?.nodeId === cleanNodeId;
    if (isActiveNode) {
      selectSessionGen += 1;
      historyWindowEpoch += 1;
      resetSessionBatcherForTests();
      enterSessionOptimistic(null, undefined, cleanNodeId);
    }

    set((prev) => {
      const nextSessionsByNode = { ...prev.sessionsByNode };
      delete nextSessionsByNode[cleanNodeId];
      const nextSessionsTotalByNode = { ...prev.sessionsTotalByNode };
      delete nextSessionsTotalByNode[cleanNodeId];
      const nextSessionsHasMoreByNode = { ...prev.sessionsHasMoreByNode };
      delete nextSessionsHasMoreByNode[cleanNodeId];
      const nextLoadingMoreByNode = { ...prev.loadingMoreSessionsByNode };
      delete nextLoadingMoreByNode[cleanNodeId];
      const nextRemoteSearchByNode = { ...prev.remoteSearchSessionsByNode };
      delete nextRemoteSearchByNode[cleanNodeId];
      const nextTagDefinitionsByNode = { ...prev.tagDefinitionsByNode };
      delete nextTagDefinitionsByNode[cleanNodeId];
      const focusedAfterDrop = resolveFocusedOrDefaultNodeId();

      const nextNodeIdBySessionId: Record<string, string> = {};
      for (const [sid, owner] of Object.entries(prev.nodeIdBySessionId)) {
        if (owner !== cleanNodeId && !removedIds.has(sid)) {
          nextNodeIdBySessionId[sid] = owner;
        }
      }

      const nextPendingApproval = { ...prev.pendingApprovalBySession };
      const nextPendingApprovalIds = { ...prev.pendingApprovalIdsBySession };
      const nextPendingDecision = { ...prev.pendingDecisionBySession };
      const nextSubSessions = { ...prev.subSessionsByParentId };
      const nextLoadingSubs = { ...prev.loadingSubSessionsByParentId };
      const nextFirstMsg = { ...prev.firstMessageBySession };
      const nextBootstrap = { ...prev.bootstrapRecordBySessionId };
      const nextForkDraft = { ...prev.pendingForkDraftBySession };
      const nextInFlight = { ...prev.inFlightCommandsBySession };
      for (const sid of removedIds) {
        delete nextPendingApproval[sid];
        delete nextPendingApprovalIds[sid];
        delete nextPendingDecision[sid];
        delete nextSubSessions[sid];
        delete nextLoadingSubs[sid];
        delete nextFirstMsg[sid];
        delete nextBootstrap[sid];
        delete nextForkDraft[sid];
        delete nextInFlight[sid];
      }

      const viewScope = useConnectionStore.getState().viewScope ?? 'all';
      const nextSessions = projectTopLevelSessions(nextSessionsByNode, viewScope, {
        pendingApprovalBySession: nextPendingApproval,
        pendingDecisionBySession: nextPendingDecision,
      });

      const empty = isActiveNode ? createEmptySessionViewState() : null;
      return {
        sessions: nextSessions,
        sessionsByNode: nextSessionsByNode,
        sessionsTotalByNode: nextSessionsTotalByNode,
        sessionsHasMoreByNode: nextSessionsHasMoreByNode,
        loadingMoreSessionsByNode: nextLoadingMoreByNode,
        remoteSearchSessionsByNode: nextRemoteSearchByNode,
        tagDefinitionsByNode: nextTagDefinitionsByNode,
        ...(cleanNodeId === focusedAfterDrop ? { tagDefinitions: [] } : {}),
        nodeIdBySessionId: nextNodeIdBySessionId,
        pendingApprovalBySession: nextPendingApproval,
        pendingApprovalIdsBySession: nextPendingApprovalIds,
        pendingDecisionBySession: nextPendingDecision,
        subSessionsByParentId: nextSubSessions,
        loadingSubSessionsByParentId: nextLoadingSubs,
        firstMessageBySession: nextFirstMsg,
        bootstrapRecordBySessionId: nextBootstrap,
        pendingForkDraftBySession: nextForkDraft,
        inFlightCommandsBySession: nextInFlight,
        optimisticallyDismissedQuestionToolIdsBySession: buildDismissedQuestionToolIdsRecord(),
        ...(isActiveNode && empty
          ? {
              activeSessionId: null,
              activeSessionKey: null,
              activeSubagentId: null,
              view: empty,
              committedTurns: empty.committedTurns,
              activeTurn: empty.activeTurn,
              loadingSnapshot: false,
              loadingOlderMessages: false,
              olderMessagesError: null,
              sendingCommand: false,
              streamGapNotice: null,
            }
          : {}),
      };
    });
  },

  reset: () => {
    void flushPendingRightSidePersistence();
    resetCoordinatorForNodeSwitch();
    usePluginToolProgressStore.getState().reset();
    useUsageStore.getState().reset();
    selectSessionGen += 1;
    historyWindowEpoch += 1;
    refreshSessionsGenByNode.clear();
    subSessionLoadGenByParent.clear();
    clearRefreshCoordinators();
    resolvedApprovalNoticeIds.clear();
    lastAppliedPhaseNoticeIdByScope.clear();
    lastPhaseWriteEpochByScope.clear();
    lastNoticeEpochByNode.clear();
    liveWatchAttachedScope = null;
    clearCachedSessionViews();
    deliveryLocalPayloadBySession.clear();
    pendingOptimisticTurnsBySession.clear();
    optimisticallyDismissedApprovalsById.clear();
    submittedQuestionToolIdsBySessionMap.clear();
    queuedQuestionReplyBySession.clear();
    clearActiveSessionNoticeReconcileTimers();
    clearAllRecentlyDeletedSessions();
    resetSessionBatcherForTests();
    cancelConversationEntrance();
    const empty = createEmptySessionViewState();
    set({
      sessions: [],
      sessionsByNode: {},
      nodeIdBySessionId: {},
      activeSessionKey: null,
      tagDefinitions: [],
      tagDefinitionsByNode: {},
      loadingTagDefinitions: false,
      activeSessionId: null,
      activeSubagentId: null,
      view: empty,
      committedTurns: empty.committedTurns,
      activeTurn: empty.activeTurn,
      loadingSessions: false,
      sessionsTotalByNode: {},
      sessionsHasMoreByNode: {},
      loadingMoreSessionsByNode: {},
      remoteSearchQuery: '',
      remoteSearchLoading: false,
      remoteSearchSessionsByNode: {},
      loadingSnapshot: false,
      snapshotHydrationEpoch: 0,
      loadingOlderMessages: false,
      olderMessagesError: null,
      sendingCommand: false,
      inFlightCommandsBySession: {},
      streamGapNotice: null,
      pendingApprovalBySession: {},
      pendingApprovalIdsBySession: {},
      pendingDecisionBySession: {},
      optimisticallyDismissedQuestionToolIdsBySession: {},
      submittedQuestionToolIdsBySession: {},
      subSessionsByParentId: {},
      loadingSubSessionsByParentId: {},
      firstMessageBySession: {},
      userSendScrollNonce: 0,
      bootstrapRecordBySessionId: {},
      activeBootstrapHeader: null,
      pendingInitialRevealSessionId: null,
      welcomeDraftMarkup: '',
      draftSkillNames: [],
      draftTagIds: [],
      pendingForkDraftBySession: {},
    });
  },
}));

registerActiveSessionIdGetter(() => useSessionStore.getState().activeSessionId);
registerActiveSessionKeyGetter(() => useSessionStore.getState().activeSessionKey);

useConnectionStore.subscribe((next, prev) => {
  if (next.viewScope !== prev.viewScope) {
    useSessionStore.getState().projectSessionsForViewScope(next.viewScope);
  }
  const beforeFocus =
    prev.focusedNodeId || prev.activeNodeId || prev.localDeviceId || 'default';
  const afterFocus =
    next.focusedNodeId || next.activeNodeId || next.localDeviceId || 'default';
  if (beforeFocus !== afterFocus) {
    useSessionStore.getState().projectNode(afterFocus);
  }
});

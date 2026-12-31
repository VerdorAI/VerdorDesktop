/**
 * `[Renderer]` 插件清单治理、SDUI 声明式视图增量缓存与 UI Effect 协调状态库。
 *
 * @remarks
 * 本模块负责维护已安装插件元信息、工作区随仓插件信任审批、SDUI 视图缓存协商
 * （`knownLayoutHash` / `knownDataRev` 零重渲染复用）以及与 {@link useUiStore} 的右侧栏槽位联动。
 */

import { create } from 'zustand';
import {
  normalizeListPluginBoardStatusInput,
  type InvokePluginActionResult,
  type NoticeFrame__Output,
  type PluginBoardStatusItemDto,
  type PluginBoardStatusTrackSourceDto,
  type PluginInfoDto,
  type QueryPluginDataResult,
} from '@shared/types/index';
import {
  applyPluginViewPatches,
  buildPluginDataSliceCacheKey,
  buildPluginViewCacheKey,
  buildPluginWorkspaceScope,
  canonicalizeSliceParamsJson,
  normalizePluginNodeScope,
  normalizePluginWorkspaceScope,
  parseStateJsonSafe,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
  type CachedPluginDataSliceEntry,
  type CachedPluginViewEntry,
} from '@/features/plugins/sdui/viewCache';
import {
  buildLiveSnapshotsFromBoardItems,
  emitLivePluginEntitySnapshots,
} from '@/features/link-preview/pluginEntitySync';
import { linkPreviewCache } from '@/features/link-preview/useLinkPreviewCache';
import { clearSduiAvatarCaches } from '@/features/plugins/sdui/primitives/SduiUserAvatar';
import { clearSduiRemoteImageCaches } from '@/features/plugins/sdui/primitives/SduiRemoteImageResolver';
import { clearSduiEntityRefCaches } from '@/features/plugins/sdui/primitives/SduiEntityRefProvider';
import type { SduiPendingReviewDraft } from '@/features/plugins/sdui/primitives/SduiDiffReviewParts';
import { getVerdorClient } from '@/platform/runtime';
import { readActiveSessionIdFromBridge } from './activeSessionBridge';
import { useConnectionStore } from './connection.store';
import {
  registerOptimisticPluginSheetSink,
  useUiStore,
  type PluginRightSideSlot,
  type PluginTabId,
} from './ui.store';
import { isBrowserAsyncRenderRuntime } from '@/lib/asyncRender';
import { dispatchPluginNoticeFrame, syncRightSideSlots } from './plugin/helpers';
import {
  createPluginWindowStoreActions,
  maybeAutoOpenWindowOnPluginEnable,
} from './plugin/windowActions';
import type {
  OptimisticPluginSheetSnapshot,
  PendingPluginComposeQuote,
  PluginNodeBucket,
  PluginStoreState as BasePluginStoreState,
  QueryPluginDataStoreInput,
  WebFloatingPluginWindowState,
} from './plugin/types';

// ==============================
// 导出类型重导出与会话键辅助
// ==============================

export type {
  OptimisticPluginSheetSnapshot,
  PendingPluginComposeQuote,
  PluginNodeBucket,
  QueryPluginDataStoreInput,
  WebFloatingPluginWindowState,
} from './plugin/types';
export type { PluginRightSideSlot };

/**
 * 单个 SDUI 详情视图共享的审阅待发草稿队列与整体意见摘要（`spec/0008` 草稿零丢失）。
 */
export interface PluginViewReviewDraftState {
  /** 待提交的行级审阅批注列表。 */
  readonly comments: readonly SduiPendingReviewDraft[];
  /** 审批浮层整体审阅总结草稿文本。 */
  readonly summary: string;
}

type InvokePluginActionWithPaneParams = Parameters<BasePluginStoreState['invokePluginAction']>[0] & {
  /** 可选发起动作的右侧分栏索引（缺省自动定位承载该 `pluginTabId` 的分栏）。 */
  readonly paneIdx?: 0 | 1;
};

/**
 * 扩展后的插件状态库契约（包含视图级审阅/回复草稿缓存与分栏透传）。
 */
export type PluginStoreState = Omit<
  BasePluginStoreState,
  'invokePluginAction' | 'handleNotice'
> & {
  /** 按 `${scopeKey}::${pluginId}::${viewId}` 缓存的 PR 审阅待发草稿与整体意见（跨 Tab 零丢失）。 */
  reviewDraftsByView: Record<string, PluginViewReviewDraftState>;
  /** 按 `${scopeKey}::${pluginId}::${viewId}` 缓存的讨论区评论回复草稿文本（跨 Tab 零丢失）。 */
  replyDraftsByView: Record<string, string>;
  /** 向指定视图审阅草稿队列追加单条行级批注。 */
  addReviewDraft: (viewKey: string, draft: SduiPendingReviewDraft) => void;
  /** 修改指定视图审阅草稿队列中的单条批注。 */
  updateReviewDraft: (
    viewKey: string,
    draftId: string,
    patch: Partial<Pick<SduiPendingReviewDraft, 'body' | 'line' | 'startLine' | 'side' | 'startSide'>>,
  ) => void;
  /** 移除指定视图审阅草稿队列中的单条批注。 */
  removeReviewDraft: (viewKey: string, draftId: string) => void;
  /** 更新指定视图的审批总结草稿文本。 */
  setReviewDraftSummary: (viewKey: string, summary: string) => void;
  /** 清空指定视图的全部待发审阅草稿与总结文本（仅在提交成功确认后调用）。 */
  clearReviewDrafts: (viewKey: string) => void;
  /** 更新指定视图讨论区回复草稿文本。 */
  setReplyDraft: (viewKey: string, text: string) => void;
  /** 清空指定视图讨论区回复草稿文本（仅在提交成功确认后调用）。 */
  clearReplyDraft: (viewKey: string) => void;
  /** 触发插件声明式视图动作（支持透传分栏索引 `paneIdx` 防一分二副分栏串扰）。 */
  invokePluginAction: (
    params: InvokePluginActionWithPaneParams,
  ) => ReturnType<BasePluginStoreState['invokePluginAction']>;
  /** 消费守护进程推送的插件通知帧（`Providers` 统一防抖同步时可传入 `skipStateChangedRefresh`）。 */
  handleNotice: (
    frame: NoticeFrame__Output & { readonly nodeId?: string },
    options?: { readonly skipStateChangedRefresh?: boolean },
  ) => void;
};

const EMPTY_REVIEW_DRAFT_STATE: PluginViewReviewDraftState = Object.freeze({
  comments: Object.freeze([]),
  summary: '',
});

/**
 * 规范化视图 ID（去除 `:rail` 语境导航后缀），保证左侧主画幅与右侧语境轨共享同一草稿键。
 */
export function normalizePluginDraftViewId(viewId?: string | null): string {
  const clean = (viewId ?? '').trim() || 'main';
  if (clean.endsWith(':rail')) {
    return clean.slice(0, -':rail'.length) || 'main';
  }
  return clean;
}

/**
 * 构造按节点、工作区、插件与视图强隔离的草稿缓存键 `${scopeKey}::${pluginId}::${viewId}`。
 */
export function buildPluginDraftViewKey(params: {
  readonly nodeKey?: string | null;
  readonly workspaceRoot?: string | null;
  readonly pluginId?: string | null;
  readonly viewId?: string | null;
}): string {
  const scopeKey = `${normalizePluginNodeScope(params.nodeKey ?? undefined)}::${normalizePluginWorkspaceScope(params.workspaceRoot ?? undefined)}`;
  const cleanPluginId = (params.pluginId ?? '').trim() || '__standalone__';
  const cleanViewId = normalizePluginDraftViewId(params.viewId);
  return `${scopeKey}::${cleanPluginId}::${cleanViewId}`;
}

/**
 * 构造按设备节点与会话隔离的看板插件状态复合键 `${nodeKey || 'default'}::${sessionId || '__workspace__'}`。
 */
export function buildPluginBoardSessionKey(
  sessionId?: string | null,
  nodeKey?: string | null,
): string {
  const cleanNode = (nodeKey ?? '').trim() || 'default';
  const cleanSession = (sessionId ?? '').trim() || '__workspace__';
  return `${cleanNode}::${cleanSession}`;
}

// ==============================
// 私有代次与节点守卫辅助
// ==============================

const refreshPluginsGenByNode = new Map<string, number>();
const refreshApprovalsGenByNode = new Map<string, number>();
const refreshSlashGenByNode = new Map<string, number>();
const loadPluginViewGenByKey = new Map<string, number>();
const inFlightPluginViews = new Map<string, Promise<CachedPluginViewEntry | null>>();
const lastValidatedAtByViewKey = new Map<string, number>();
const pendingSeededStateByViewKey = new Map<string, Record<string, unknown>>();

function clearPendingSeededViewState(scopedKey: string, compatKey?: string): void {
  pendingSeededStateByViewKey.delete(scopedKey);
  if (compatKey && compatKey !== scopedKey) {
    pendingSeededStateByViewKey.delete(compatKey);
  }
}

function consumePendingSeededViewState(
  scopedKey: string,
  compatKey?: string,
): Record<string, unknown> {
  const fromScoped = pendingSeededStateByViewKey.get(scopedKey);
  if (fromScoped) {
    pendingSeededStateByViewKey.delete(scopedKey);
  }
  const fromCompat =
    compatKey && compatKey !== scopedKey ? pendingSeededStateByViewKey.get(compatKey) : undefined;
  if (fromCompat && compatKey) {
    pendingSeededStateByViewKey.delete(compatKey);
  }
  if (!fromScoped && !fromCompat) return {};
  return {
    ...(fromCompat ?? {}),
    ...(fromScoped ?? {}),
  };
}

const LOCAL_SELECTION_ONLY_NODE_KINDS = new Set([
  'diff_viewer',
  'git_graph',
  'file_tree',
  'check_list',
]);

function collectClientOnlyStateKeysFromNode(
  node: CachedPluginViewEntry['document']['root'],
  out: Set<string>,
): void {
  if (!node) return;
  if (node.clientOnly) {
    const sk = node.stateKey?.trim();
    if (sk) out.add(sk);
    if (node.propsJson?.trim()) {
      try {
        const parsed = JSON.parse(node.propsJson) as Record<string, unknown>;
        for (const propKey of ['filterStateKey', 'secondaryFilterKey', 'selectedStateKey']) {
          const val = parsed[propKey];
          if (typeof val === 'string' && val.trim()) {
            out.add(val.trim());
          }
        }
      } catch {
        // 忽略畸形 propsJson
      }
    }
  } else if (LOCAL_SELECTION_ONLY_NODE_KINDS.has(node.kind) && !node.actionId?.trim()) {
    const sk = node.stateKey?.trim();
    if (sk) out.add(sk);
  }
  for (const ch of node.children ?? []) {
    collectClientOnlyStateKeysFromNode(ch, out);
  }
}

function collectClientOnlyStateKeysFromDocument(
  doc: CachedPluginViewEntry['document'] | null | undefined,
  out: Set<string>,
): void {
  if (!doc) return;
  collectClientOnlyStateKeysFromNode(doc.root, out);
  for (const act of doc.footerActions ?? []) {
    collectClientOnlyStateKeysFromNode(act, out);
  }
}

function resolvePairedPluginViewDocument(
  viewsMap: Readonly<Record<string, CachedPluginViewEntry>>,
  pluginId: string,
  viewId: string,
  slot: 'compact' | 'sheet',
  daemonId: string,
  wsScope: string,
): CachedPluginViewEntry['document'] | null {
  if (slot === 'sheet' && !viewId.endsWith(':rail')) {
    const railViewId = `${viewId}:rail`;
    const railScopedKey = buildPluginViewCacheKey(pluginId, railViewId, 'compact', daemonId, wsScope);
    const railCompatKey = buildPluginViewCacheKey(pluginId, railViewId, 'compact');
    return (
      (viewsMap[railScopedKey] ?? (wsScope === '__global__' ? viewsMap[railCompatKey] : undefined))
        ?.document ?? null
    );
  }
  if (slot === 'compact' && viewId.endsWith(':rail')) {
    const sheetViewId = viewId.slice(0, -':rail'.length) || 'main';
    const sheetScopedKey = buildPluginViewCacheKey(pluginId, sheetViewId, 'sheet', daemonId, wsScope);
    const sheetCompatKey = buildPluginViewCacheKey(pluginId, sheetViewId, 'sheet');
    return (
      (viewsMap[sheetScopedKey] ?? (wsScope === '__global__' ? viewsMap[sheetCompatKey] : undefined))
        ?.document ?? null
    );
  }
  return null;
}

function collectPreservedClientOnlyState(params: {
  readonly cached: CachedPluginViewEntry | undefined;
  readonly incomingDoc: CachedPluginViewEntry['document'] | null | undefined;
  readonly pairedDoc?: CachedPluginViewEntry['document'] | null;
  readonly viewId: string;
}): Record<string, unknown> {
  const { cached, incomingDoc, pairedDoc, viewId } = params;
  if (!cached || cached.viewId !== viewId) return {};
  const keys = new Set<string>();
  collectClientOnlyStateKeysFromDocument(incomingDoc, keys);
  collectClientOnlyStateKeysFromDocument(cached.document, keys);
  collectClientOnlyStateKeysFromDocument(pairedDoc, keys);
  if (keys.size === 0) return {};
  const preserved: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(cached.state, key) && cached.state[key] !== undefined) {
      preserved[key] = cached.state[key];
    }
  }
  return preserved;
}

function resolvePluginTargetPaneIdx(pluginTabId: PluginTabId, explicitPaneIdx?: 0 | 1): 0 | 1 {
  if (explicitPaneIdx === 0 || explicitPaneIdx === 1) {
    return explicitPaneIdx;
  }
  const uiState = useUiStore.getState();
  if (uiState.panes[1]?.activePluginTabId === pluginTabId) return 1;
  if (uiState.panes[0]?.activePluginTabId === pluginTabId) return 0;
  if (uiState.panes[1]?.openPluginTabs.includes(pluginTabId)) return 1;
  return 0;
}

function findFirstWarmableDataKey(
  node: CachedPluginViewEntry['document']['root'],
): { readonly dataKey: string; readonly paramsJson: string } | null {
  if (!node) return null;
  if (node.kind === 'compact_list' && node.dataKey?.trim()) {
    let paramsJson = '{}';
    if (node.propsJson?.trim()) {
      try {
        const parsed = JSON.parse(node.propsJson) as { dataParams?: unknown };
        if (parsed.dataParams && typeof parsed.dataParams === 'object') {
          paramsJson = canonicalizeSliceParamsJson(JSON.stringify(parsed.dataParams));
        }
      } catch {
        // 忽略无效 propsJson
      }
    }
    return { dataKey: node.dataKey.trim(), paramsJson };
  }
  for (const ch of node.children ?? []) {
    const hit = findFirstWarmableDataKey(ch);
    if (hit) return hit;
  }
  return null;
}

function resolvePluginNodeKey(explicit?: string | null): string {
  const clean = (explicit ?? '').trim();
  if (clean) return clean;
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function resolvePluginDaemonId(nodeKey?: string | null): string {
  const conn = useConnectionStore.getState();
  const key = resolvePluginNodeKey(nodeKey);
  const dev = conn.devicesById[key];
  if (dev?.daemonId?.trim()) return dev.daemonId.trim();
  if (
    (!nodeKey || key === conn.focusedNodeId || key === conn.activeNodeId) &&
    conn.connection.handshake?.daemonId?.trim()
  ) {
    return conn.connection.handshake.daemonId.trim();
  }
  return key && key !== 'default' ? key : 'local';
}

function resolveLinkPreviewSyncHostIds(explicit?: string | null): string[] {
  const conn = useConnectionStore.getState();
  const target = resolvePluginNodeKey(explicit);
  const hosts = new Set<string>([target]);
  const isFocusedOrDefault =
    !explicit ||
    target === conn.focusedNodeId ||
    target === conn.activeNodeId ||
    (target === 'default' && !conn.activeNodeId);
  if (isFocusedOrDefault) {
    const activeSmartHost =
      (conn.activeNodeId || conn.connection.endpointAddress || 'default').trim() || 'default';
    hosts.add(activeSmartHost);
    if (conn.focusedNodeId?.trim()) {
      hosts.add(conn.focusedNodeId.trim());
    }
    if (conn.activeNodeId?.trim()) {
      hosts.add(conn.activeNodeId.trim());
    }
  }
  return Array.from(hosts);
}

const ENTITY_MUTATING_PLUGIN_ACTION_RE =
  /(?:^|_)(?:merge|close|reopen|draft|state|rerun|cancel|approve|dismiss|update|edit|label|assign|review|submit|create|delete)(?:_|$)/i;

/**
 * 解析指定参数对应的插件数据切片五元组缓存键（供内联胶囊订阅共享切片缓存更新）。
 */
export function resolveCachedPluginDataSliceKey(input: {
  readonly pluginId: string;
  readonly dataKey: string;
  readonly paramsJson?: string;
  readonly workspaceRoot?: string;
  readonly nodeId?: string;
}): string | null {
  const cleanPluginId = input.pluginId.trim();
  const cleanDataKey = input.dataKey.trim();
  if (!cleanPluginId || !cleanDataKey) return null;
  const targetNodeKey = resolvePluginNodeKey(input.nodeId);
  const daemonId = resolvePluginDaemonId(targetNodeKey);
  const wsScope = normalizePluginWorkspaceScope(input.workspaceRoot);
  const canonicalParams = canonicalizeSliceParamsJson(input.paramsJson);
  return buildPluginDataSliceCacheKey({
    nodeKey: daemonId,
    workspaceScope: wsScope,
    pluginId: cleanPluginId,
    dataKey: cleanDataKey,
    paramsJson: canonicalParams,
  });
}

/**
 * 同步窥探当前节点与工作区下已缓存的 `QueryPluginData` 完整切片条目（零网络请求）。
 */
export function peekCachedPluginDataSliceEntry(input: {
  readonly pluginId: string;
  readonly dataKey: string;
  readonly paramsJson?: string;
  readonly workspaceRoot?: string;
  readonly nodeId?: string;
}): CachedPluginDataSliceEntry | undefined {
  const sliceKey = resolveCachedPluginDataSliceKey(input);
  if (!sliceKey) return undefined;
  return sharedPluginDataSliceCache.get(sliceKey);
}

/**
 * 同步窥探当前节点与工作区下已缓存的 `QueryPluginData` 切片 JSON 载荷（零网络请求）。
 *
 * @remarks
 * 供行内渲染器（如 {@link BareRepoRefChip}）在组件挂载或虚拟滚动复用首帧直接读取热缓存，
 * 避免命中缓存时仍先闪现一帧回退文本再跳变为插件胶囊。
 */
export function peekCachedPluginDataSlice(input: {
  readonly pluginId: string;
  readonly dataKey: string;
  readonly paramsJson?: string;
  readonly workspaceRoot?: string;
  readonly nodeId?: string;
}): string | null {
  return peekCachedPluginDataSliceEntry(input)?.payloadJson ?? null;
}

function getScopedPluginClient(nodeKey?: string | null) {
  const client = getVerdorClient();
  const clean = (nodeKey ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

function createEmptyPluginBucket(): PluginNodeBucket {
  const emptyBoard: PluginBoardStatusItemDto[] = [];
  return {
    plugins: [],
    pluginsEnabled: true,
    pluginsLoaded: false,
    loading: false,
    lastError: null,
    unimplemented: false,
    boardStatusItems: emptyBoard,
    boardStatus: emptyBoard,
    boardStatusBySession: {},
    views: {},
    refreshNonceByPlugin: {},
    optimisticSheetByPlugin: {},
    revalidatingByViewKey: {},
    pendingComposeQuote: null,
    pendingApprovals: [],
    slashCommands: [],
  };
}

function snapshotPluginBucket(state: PluginStoreState): PluginNodeBucket {
  return {
    plugins: state.plugins,
    pluginsEnabled: state.pluginsEnabled,
    pluginsLoaded: Boolean(state.pluginsLoaded),
    loading: state.loading,
    lastError: state.lastError ?? null,
    unimplemented: Boolean(state.unimplemented),
    boardStatusItems: state.boardStatusItems,
    boardStatus: state.boardStatus,
    boardStatusBySession: state.boardStatusBySession,
    views: state.views,
    refreshNonceByPlugin: state.refreshNonceByPlugin,
    optimisticSheetByPlugin: state.optimisticSheetByPlugin,
    revalidatingByViewKey: state.revalidatingByViewKey,
    pendingComposeQuote: state.pendingComposeQuote,
    pendingApprovals: state.pendingApprovals,
    slashCommands: state.slashCommands,
  };
}

function putViewWithCompatKeys(
  views: Readonly<Record<string, CachedPluginViewEntry>>,
  pluginId: string,
  viewId: string,
  slot: 'compact' | 'sheet',
  daemonId: string,
  workspaceRoot: string,
  entry: CachedPluginViewEntry,
): Record<string, CachedPluginViewEntry> {
  const wsScope = normalizePluginWorkspaceScope(workspaceRoot);
  const scopedKey = buildPluginViewCacheKey(pluginId, viewId, slot, daemonId, wsScope);
  const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
  const legacyKey = `${pluginId}::${viewId || 'main'}::${slot}`;
  const stored: CachedPluginViewEntry =
    entry.key === scopedKey &&
    entry.daemonId === daemonId &&
    entry.nodeKey === daemonId &&
    entry.workspaceScope === wsScope
      ? entry
      : {
          ...entry,
          key: scopedKey,
          daemonId,
          nodeKey: daemonId,
          workspaceScope: wsScope,
        };
  const next: Record<string, CachedPluginViewEntry> = {
    ...views,
    [scopedKey]: stored,
    [legacyKey]: stored,
  };
  if (compatKey !== scopedKey) {
    next[compatKey] = stored;
  }
  return next;
}

function shouldSyncTopLevelBoardStatus(sessionId: string): boolean {
  const cleanSid = sessionId.trim();
  if (!cleanSid) return true;
  const activeSid = readActiveSessionIdFromBridge().trim();
  return !activeSid || activeSid === cleanSid;
}

function writeSessionBoardStatus(
  bucket: PluginNodeBucket,
  nodeKey: string,
  sessionId: string,
  items: readonly PluginBoardStatusItemDto[],
): Partial<PluginNodeBucket> {
  const list = [...items];
  const sessionScope = sessionId.trim() || '__workspace__';
  const scopedKey = buildPluginBoardSessionKey(sessionId, nodeKey);
  const nextBySession: Record<string, PluginBoardStatusItemDto[]> = {
    ...bucket.boardStatusBySession,
    [scopedKey]: list,
    [sessionScope]: list,
  };
  if (shouldSyncTopLevelBoardStatus(sessionId)) {
    return {
      boardStatusBySession: nextBySession,
      boardStatusItems: list,
      boardStatus: list,
    };
  }
  return {
    boardStatusBySession: nextBySession,
  };
}

function isPluginServiceUnimplemented(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /\bHTTP\s+501\b/i.test(message) ||
    /\bunknown\s+(?:service|method)\b/i.test(message)
  );
}

const boardInFlightByScope = new Map<string, Promise<PluginBoardStatusItemDto[]>>();
const boardReqGenByScope = new Map<string, number>();
const lastBoardLoadedAtByScope = new Map<string, number>();
const directRefreshNonceByViewKey = new Map<string, number>();
const refreshActionInFlightByKey = new Map<string, Promise<InvokePluginActionResult | null>>();
const dirtyPluginAtByScope = new Map<string, number>();
const dirtyBoardSessions = new Set<string>();

function buildDirtyPluginScopeKey(nodeKey: string, workspaceRoot: string, pluginId: string): string {
  return `${normalizePluginNodeScope(nodeKey)}::${normalizePluginWorkspaceScope(workspaceRoot)}::${pluginId.trim()}`;
}

function buildDirtyBoardSessionKey(nodeKey: string, sessionId: string): string {
  return `${normalizePluginNodeScope(nodeKey)}::${sessionId.trim()}`;
}

/** 标记指定 `(nodeKey, workspaceRoot, pluginId)` 为脏态（记录单调时间戳，视图与各切片独立比对自身校验时间，零消费竞争）。 */
export function markPluginScopeDirty(nodeKey: string, workspaceRoot: string, pluginId: string): void {
  if (!pluginId.trim()) return;
  dirtyPluginAtByScope.set(buildDirtyPluginScopeKey(nodeKey, workspaceRoot, pluginId), Date.now());
}

/** 读取指定插件作用域最近一次脏态时间戳（无脏态返回 `0`）。 */
export function getPluginScopeDirtyAt(
  nodeKey: string,
  workspaceRoot: string,
  pluginId: string,
): number {
  if (!pluginId.trim()) return 0;
  return dirtyPluginAtByScope.get(buildDirtyPluginScopeKey(nodeKey, workspaceRoot, pluginId)) ?? 0;
}

/** 标记指定非活跃会话的实况看板为脏态，切入该会话时即时重验。 */
export function markBoardSessionDirty(nodeKey: string, sessionId: string): void {
  if (!sessionId.trim()) return;
  dirtyBoardSessions.add(buildDirtyBoardSessionKey(nodeKey, sessionId));
}

/** 检查并消费指定会话的实况看板脏态标记。 */
export function consumeBoardSessionDirty(nodeKey: string, sessionId: string): boolean {
  if (!sessionId.trim()) return false;
  const k = buildDirtyBoardSessionKey(nodeKey, sessionId);
  if (dirtyBoardSessions.has(k)) {
    dirtyBoardSessions.delete(k);
    return true;
  }
  return false;
}

/** 读取指定插件视图缓存键最近一次校验成功（含 `notModified` 续期）的时间戳。 */
export function getPluginViewLastValidatedAt(viewKey: string): number {
  return lastValidatedAtByViewKey.get(viewKey) ?? 0;
}

/**
 * 检查并消费由 `invokePluginAction('refresh')` 同步写回缓存的视图刷新序号，
 * 避免同一槽位被自己刚递增的 `refreshNonce` 二次重复调用 `GetView`。
 */
export function consumeDirectPluginRefreshNonce(viewKey: string, nonce: number): boolean {
  if (!viewKey || nonce <= 0) return false;
  if (directRefreshNonceByViewKey.get(viewKey) === nonce) {
    directRefreshNonceByViewKey.delete(viewKey);
    return true;
  }
  return false;
}

function appendConditionalHintToRpcParams(canonicalParams: string, hintKey?: string): string {
  const cleanKey = (hintKey ?? '').trim();
  if (!cleanKey) return canonicalParams;
  try {
    const parsed = JSON.parse(canonicalParams) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(rec, cleanKey)) {
        return canonicalParams;
      }
      return JSON.stringify({ ...rec, [cleanKey]: 'conditional' });
    }
  } catch {
    // 非对象参数原样透传
  }
  return canonicalParams;
}

// ==============================
// 导出 Store 实例
// ==============================

/**
 * 管理插件发现、信任授权、声明式 SDUI 视图缓存与跨层效果的 Zustand Store。
 *
 * @remarks
 * 收到宿主推送的插件通知帧时，由 `Providers` 在组件外部通过
 * `usePluginStore.getState().handleNotice(frame)` 驱动增量更新；在断开连接时由
 * `usePluginStore.getState().reset()` 清空视图缓存并注销右侧栏插件槽位。
 */
export const usePluginStore = create<PluginStoreState>((set, get) => {
  const commitNodeBucket = (
    nodeKey: string,
    updater: (bucket: PluginNodeBucket) => Partial<PluginNodeBucket>,
  ) => {
    set((prev) => {
      const isFocused = prev.activeNodeId === nodeKey || prev.activeNodeId === 'default' && nodeKey === resolvePluginNodeKey();
      const base = isFocused
        ? snapshotPluginBucket(prev)
        : (prev.byNode[nodeKey] ?? createEmptyPluginBucket());
      const nextBucket: PluginNodeBucket = {
        ...base,
        ...updater(base),
      };
      const nextByNode = {
        ...prev.byNode,
        [nodeKey]: nextBucket,
      };
      if (isFocused) {
        return {
          byNode: nextByNode,
          ...nextBucket,
        };
      }
      return { byNode: nextByNode };
    });
  };

  return {
  activeNodeId: 'default',
  byNode: {},
  reviewDraftsByView: {},
  replyDraftsByView: {},
  openPluginWindows: [],
  pluginOverlaysHidden: false,
  suppressedAutoPopupPlugins: [],
  webFloatingWindows: [],
  ...createEmptyPluginBucket(),
  ...createPluginWindowStoreActions(set, get),

  addReviewDraft: (viewKey, draft) => {
    const key = viewKey.trim();
    if (!key) return;
    set((prev) => {
      const existing = prev.reviewDraftsByView[key] ?? EMPTY_REVIEW_DRAFT_STATE;
      return {
        reviewDraftsByView: {
          ...prev.reviewDraftsByView,
          [key]: {
            ...existing,
            comments: [...existing.comments, draft],
          },
        },
      };
    });
  },

  updateReviewDraft: (viewKey, draftId, patch) => {
    const key = viewKey.trim();
    if (!key || !draftId) return;
    set((prev) => {
      const existing = prev.reviewDraftsByView[key];
      if (!existing) return prev;
      let changed = false;
      const nextComments = existing.comments.map((item) => {
        if (item.id !== draftId) return item;
        changed = true;
        return { ...item, ...patch };
      });
      if (!changed) return prev;
      return {
        reviewDraftsByView: {
          ...prev.reviewDraftsByView,
          [key]: {
            ...existing,
            comments: nextComments,
          },
        },
      };
    });
  },

  removeReviewDraft: (viewKey, draftId) => {
    const key = viewKey.trim();
    if (!key || !draftId) return;
    set((prev) => {
      const existing = prev.reviewDraftsByView[key];
      if (!existing) return prev;
      const nextComments = existing.comments.filter((item) => item.id !== draftId);
      if (nextComments.length === existing.comments.length) return prev;
      if (nextComments.length === 0 && !existing.summary) {
        const nextMap = { ...prev.reviewDraftsByView };
        delete nextMap[key];
        return { reviewDraftsByView: nextMap };
      }
      return {
        reviewDraftsByView: {
          ...prev.reviewDraftsByView,
          [key]: {
            ...existing,
            comments: nextComments,
          },
        },
      };
    });
  },

  setReviewDraftSummary: (viewKey, summary) => {
    const key = viewKey.trim();
    if (!key) return;
    set((prev) => {
      const existing = prev.reviewDraftsByView[key] ?? EMPTY_REVIEW_DRAFT_STATE;
      if (existing.summary === summary) return prev;
      if (!summary && existing.comments.length === 0) {
        if (!(key in prev.reviewDraftsByView)) return prev;
        const nextMap = { ...prev.reviewDraftsByView };
        delete nextMap[key];
        return { reviewDraftsByView: nextMap };
      }
      return {
        reviewDraftsByView: {
          ...prev.reviewDraftsByView,
          [key]: {
            ...existing,
            summary,
          },
        },
      };
    });
  },

  clearReviewDrafts: (viewKey) => {
    const key = viewKey.trim();
    if (!key) return;
    set((prev) => {
      if (!(key in prev.reviewDraftsByView)) return prev;
      const nextMap = { ...prev.reviewDraftsByView };
      delete nextMap[key];
      return { reviewDraftsByView: nextMap };
    });
  },

  setReplyDraft: (viewKey, text) => {
    const key = viewKey.trim();
    if (!key) return;
    set((prev) => {
      if (!text) {
        if (!(key in prev.replyDraftsByView)) return prev;
        const nextMap = { ...prev.replyDraftsByView };
        delete nextMap[key];
        return { replyDraftsByView: nextMap };
      }
      if (prev.replyDraftsByView[key] === text) return prev;
      return {
        replyDraftsByView: {
          ...prev.replyDraftsByView,
          [key]: text,
        },
      };
    });
  },

  clearReplyDraft: (viewKey) => {
    const key = viewKey.trim();
    if (!key) return;
    set((prev) => {
      if (!(key in prev.replyDraftsByView)) return prev;
      const nextMap = { ...prev.replyDraftsByView };
      delete nextMap[key];
      return { replyDraftsByView: nextMap };
    });
  },

  refreshPlugins: async (workspaceRoot = '', nodeId) => {
    const targetNodeKey = resolvePluginNodeKey(nodeId);
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.listPlugins !== 'function') {
      commitNodeBucket(targetNodeKey, () => ({
        pluginsLoaded: true,
        lastError: null,
        unimplemented: true,
        loading: false,
      }));
      return;
    }
    const gen = (refreshPluginsGenByNode.get(targetNodeKey) ?? 0) + 1;
    refreshPluginsGenByNode.set(targetNodeKey, gen);
    commitNodeBucket(targetNodeKey, () => ({ loading: true, lastError: null }));
    try {
      const res = await client.listPlugins({ workspaceRoot, includeDisabled: true });
      if (refreshPluginsGenByNode.get(targetNodeKey) !== gen) {
        return;
      }
      const plugins = [...res.plugins];
      commitNodeBucket(targetNodeKey, () => ({
        plugins,
        pluginsEnabled: res.pluginsEnabled,
        pluginsLoaded: true,
        loading: false,
        lastError: null,
        unimplemented: Boolean(res.unimplemented),
      }));
      const isActiveNode =
        targetNodeKey === get().activeNodeId || get().activeNodeId === 'default';
      if (isActiveNode) {
        syncRightSideSlots(plugins);
      }
      void get().refreshPluginSlashCommands({ workspaceRoot });
      void get().refreshPendingApprovals();
      // 真实浏览器运行时在后台静默预热 keepAlive: true 的已启用 SDUI 插件主蓝图及首屏切片，
      // 确保用户首次点开插件标签时 0ms 直接命中内存缓存，不出现同步等待插件感。
      if (isActiveNode && isBrowserAsyncRenderRuntime()) {
        for (const p of plugins) {
          if (
            !p.trusted ||
            !p.enabled ||
            !p.rightSide?.keepAlive ||
            !p.abilitiesProvides.includes('ui.sdui@v1')
          ) {
            continue;
          }
          void get()
            .loadPluginView({
              pluginId: p.pluginId,
              workspaceRoot,
              viewId: 'main',
              slot: 'compact',
            })
            .then((entry) => {
              const slice = entry ? findFirstWarmableDataKey(entry.document.root) : null;
              if (!slice) return;
              void get()
                .queryPluginData({
                  pluginId: p.pluginId,
                  workspaceRoot,
                  dataKey: slice.dataKey,
                  paramsJson: slice.paramsJson,
                })
                .catch(() => {});
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      if (refreshPluginsGenByNode.get(targetNodeKey) !== gen) {
        return;
      }
      if (isPluginServiceUnimplemented(err)) {
        commitNodeBucket(targetNodeKey, () => ({
          pluginsLoaded: true,
          loading: false,
          lastError: null,
          unimplemented: true,
        }));
      } else {
        commitNodeBucket(targetNodeKey, () => ({
          loading: false,
          lastError: err instanceof Error ? err.message : String(err),
          unimplemented: false,
        }));
      }
    }
  },

  loadBoardStatus: async (input, nodeId, options) => {
    const parsed = normalizeListPluginBoardStatusInput(input);
    const targetNodeKey = resolvePluginNodeKey(parsed.nodeId || nodeId);
    const client = getScopedPluginClient(targetNodeKey);
    const listBoardFn = client.listPluginBoardStatus;
    if (typeof listBoardFn !== 'function') {
      return [];
    }
    // 与 writeSessionBoardStatus 保持同一会话维度键，避免同会话因 workspaceRoot 空/非空分叉造成竞态覆写。
    const scopeKey = `${targetNodeKey}::${parsed.sessionId || '__workspace__'}`;
    const staleAfterMs = options?.staleAfterMs ?? 0;
    const force = options?.force === true;
    if (!force && staleAfterMs > 0) {
      const lastLoaded = lastBoardLoadedAtByScope.get(scopeKey) ?? 0;
      if (lastLoaded > 0 && Date.now() - lastLoaded < staleAfterMs) {
        const sessionKey = buildPluginBoardSessionKey(parsed.sessionId, targetNodeKey);
        return get().boardStatusBySession[sessionKey] ?? get().boardStatusItems;
      }
    }
    const existing = boardInFlightByScope.get(scopeKey);
    if (!force && existing) {
      return existing;
    }
    const gen = (boardReqGenByScope.get(scopeKey) ?? 0) + 1;
    boardReqGenByScope.set(scopeKey, gen);
    let task: Promise<PluginBoardStatusItemDto[]> | null = null;
    task = (async (): Promise<PluginBoardStatusItemDto[]> => {
      try {
        const requestArg = parsed.sessionId
          ? { workspaceRoot: parsed.workspaceRoot, sessionId: parsed.sessionId }
          : parsed.workspaceRoot;
        const items = await listBoardFn.call(client, requestArg);
        if (boardReqGenByScope.get(scopeKey) !== gen) {
          return items;
        }
        lastBoardLoadedAtByScope.set(scopeKey, Date.now());
        commitNodeBucket(targetNodeKey, (bucket) =>
          writeSessionBoardStatus(bucket, targetNodeKey, parsed.sessionId, items),
        );
        const liveSnapshots = buildLiveSnapshotsFromBoardItems(items);
        if (liveSnapshots.length > 0) {
          emitLivePluginEntitySnapshots(resolveLinkPreviewSyncHostIds(targetNodeKey), liveSnapshots);
        }
        return items;
      } catch {
        // 若当前连接的守护进程未启用看板状态接口则静默降级忽略。
        return [];
      } finally {
        if (task && boardInFlightByScope.get(scopeKey) === task) {
          boardInFlightByScope.delete(scopeKey);
        }
      }
    })();
    boardInFlightByScope.set(scopeKey, task);
    return task;
  },

  refreshBoardStatus: async (workspaceRootOrInput = '', nodeId) => {
    await get().loadBoardStatus(workspaceRootOrInput, nodeId);
  },

  trackPluginBoardStatus: async (input) => {
    const targetNodeKey = resolvePluginNodeKey(input.nodeId);
    const client = getScopedPluginClient(targetNodeKey);
    const effectiveSessionId = (input.sessionId ?? readActiveSessionIdFromBridge() ?? '').trim();
    const sessionScope = effectiveSessionId || '__workspace__';
    const scopedSessionKey = buildPluginBoardSessionKey(effectiveSessionId, targetNodeKey);

    const stateSnapshot = get();
    const currentBucket =
      targetNodeKey === stateSnapshot.activeNodeId ||
      (stateSnapshot.activeNodeId === 'default' && targetNodeKey === resolvePluginNodeKey())
        ? snapshotPluginBucket(stateSnapshot)
        : (stateSnapshot.byNode[targetNodeKey] ?? createEmptyPluginBucket());

    const prevItems = [
      ...(currentBucket.boardStatusBySession[scopedSessionKey] ??
        currentBucket.boardStatusBySession[sessionScope] ??
        (shouldSyncTopLevelBoardStatus(effectiveSessionId)
          ? currentBucket.boardStatusItems
          : [])),
    ];

    const cleanPluginId = input.pluginId.trim();
    const pluginDisplayName =
      currentBucket.plugins.find((p) => p.pluginId === cleanPluginId)?.displayName ||
      cleanPluginId;
    const trackSource: PluginBoardStatusTrackSourceDto =
      input.source === 'mcp' || input.source === 'ambient' ? input.source : 'manual';
    const optimisticId =
      (
        input.targetKey ||
        input.canonicalUrl ||
        input.displayHint ||
        `${cleanPluginId}:tracked`
      ).trim();

    const existingIdx = prevItems.findIndex(
      (it) =>
        it.pluginId === cleanPluginId &&
        (it.id === optimisticId ||
          (Boolean(input.canonicalUrl?.trim()) &&
            it.canonicalUrl === input.canonicalUrl?.trim())),
    );

    let optimisticList: PluginBoardStatusItemDto[];
    if (existingIdx >= 0) {
      const prevEntry = prevItems[existingIdx]!;
      const updatedEntry: PluginBoardStatusItemDto = {
        ...prevEntry,
        trackSource,
        ...(input.displayHint?.trim() ? { label: input.displayHint.trim() } : {}),
        ...(input.canonicalUrl?.trim() ? { canonicalUrl: input.canonicalUrl.trim() } : {}),
        removable: true,
        updatedUnixMs: Date.now(),
      };
      if (trackSource === 'manual') {
        optimisticList = [
          updatedEntry,
          ...prevItems.filter((_, idx) => idx !== existingIdx),
        ];
      } else {
        optimisticList = prevItems.map((it, idx) =>
          idx === existingIdx ? updatedEntry : it,
        );
      }
    } else {
      const optimisticItem: PluginBoardStatusItemDto = {
        pluginId: cleanPluginId,
        pluginDisplayName,
        id: optimisticId,
        label:
          input.displayHint?.trim() ||
          input.targetKey?.trim() ||
          input.canonicalUrl?.trim() ||
          cleanPluginId,
        value: '',
        tone: 'primary',
        detail: '',
        actionId: '',
        lifecycle: 'active',
        trackSource,
        canonicalUrl: input.canonicalUrl?.trim() ?? '',
        openViewId: '',
        openSheet: true,
        removable: true,
        icon: '',
        updatedUnixMs: Date.now(),
      };
      optimisticList = [optimisticItem, ...prevItems];
    }

    commitNodeBucket(targetNodeKey, (bucket) =>
      writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, optimisticList),
    );

    if (typeof client.trackPluginBoardStatus !== 'function') {
      commitNodeBucket(targetNodeKey, (bucket) =>
        writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, prevItems),
      );
      return {
        ok: false,
        item: null,
        items: prevItems,
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      };
    }

    try {
      const res = await client.trackPluginBoardStatus({
        ...input,
        pluginId: cleanPluginId,
        sessionId: effectiveSessionId,
        locale: input.locale?.trim() || useUiStore.getState().resolvedLocale,
      });
      if (!res.ok) {
        commitNodeBucket(targetNodeKey, (bucket) =>
          writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, prevItems),
        );
        return res;
      }

      const otherPlugins = prevItems.filter((it) => it.pluginId !== cleanPluginId);
      let reconciled: PluginBoardStatusItemDto[];
      if (res.items.length > 0) {
        const hasOtherInRes = res.items.some((it) => it.pluginId !== cleanPluginId);
        reconciled = hasOtherInRes ? [...res.items] : [...res.items, ...otherPlugins];
      } else if (res.item) {
        const restSamePlugin = prevItems.filter(
          (it, idx) =>
            it.pluginId === cleanPluginId &&
            idx !== existingIdx &&
            it.id !== res.item!.id,
        );
        reconciled =
          (res.item.trackSource ?? trackSource) === 'manual'
            ? [res.item, ...restSamePlugin, ...otherPlugins]
            : [...restSamePlugin, res.item, ...otherPlugins];
      } else {
        reconciled = optimisticList;
      }

      commitNodeBucket(targetNodeKey, (bucket) =>
        writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, reconciled),
      );
      const liveSnapshots = buildLiveSnapshotsFromBoardItems(reconciled);
      if (liveSnapshots.length > 0) {
        emitLivePluginEntitySnapshots(resolveLinkPreviewSyncHostIds(targetNodeKey), liveSnapshots);
      }
      return res;
    } catch (err) {
      commitNodeBucket(targetNodeKey, (bucket) =>
        writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, prevItems),
      );
      throw err;
    }
  },

  untrackPluginBoardStatus: async (input) => {
    const targetNodeKey = resolvePluginNodeKey(input.nodeId);
    const client = getScopedPluginClient(targetNodeKey);
    const effectiveSessionId = (input.sessionId ?? readActiveSessionIdFromBridge() ?? '').trim();
    const sessionScope = effectiveSessionId || '__workspace__';
    const scopedSessionKey = buildPluginBoardSessionKey(effectiveSessionId, targetNodeKey);

    const stateSnapshot = get();
    const currentBucket =
      targetNodeKey === stateSnapshot.activeNodeId ||
      (stateSnapshot.activeNodeId === 'default' && targetNodeKey === resolvePluginNodeKey())
        ? snapshotPluginBucket(stateSnapshot)
        : (stateSnapshot.byNode[targetNodeKey] ?? createEmptyPluginBucket());

    const prevItems = [
      ...(currentBucket.boardStatusBySession[scopedSessionKey] ??
        currentBucket.boardStatusBySession[sessionScope] ??
        (shouldSyncTopLevelBoardStatus(effectiveSessionId)
          ? currentBucket.boardStatusItems
          : [])),
    ];

    const cleanPluginId = input.pluginId.trim();
    const cleanItemId = input.itemId.trim();
    const optimisticItems = prevItems.filter(
      (it) => !(it.pluginId === cleanPluginId && it.id === cleanItemId),
    );

    commitNodeBucket(targetNodeKey, (bucket) =>
      writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, optimisticItems),
    );

    if (typeof client.untrackPluginBoardStatus !== 'function') {
      commitNodeBucket(targetNodeKey, (bucket) =>
        writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, prevItems),
      );
      return {
        ok: false,
        items: prevItems,
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      };
    }

    try {
      const res = await client.untrackPluginBoardStatus({
        ...input,
        pluginId: cleanPluginId,
        itemId: cleanItemId,
        sessionId: effectiveSessionId,
        locale: input.locale?.trim() || useUiStore.getState().resolvedLocale,
      });
      if (!res.ok) {
        commitNodeBucket(targetNodeKey, (bucket) =>
          writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, prevItems),
        );
        return res;
      }

      if (res.items.length > 0) {
        const otherPlugins = prevItems.filter((it) => it.pluginId !== cleanPluginId);
        const hasOtherInRes = res.items.some((it) => it.pluginId !== cleanPluginId);
        const reconciled = hasOtherInRes ? [...res.items] : [...res.items, ...otherPlugins];
        commitNodeBucket(targetNodeKey, (bucket) =>
          writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, reconciled),
        );
      }
      return res;
    } catch (err) {
      commitNodeBucket(targetNodeKey, (bucket) =>
        writeSessionBoardStatus(bucket, targetNodeKey, effectiveSessionId, prevItems),
      );
      throw err;
    }
  },

  queryPluginData: async (input) => {
    const targetNodeKey = resolvePluginNodeKey(input.nodeId);
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const client = getScopedPluginClient(targetNodeKey);
    const queryDataFn = client.queryPluginData;
    if (typeof queryDataFn !== 'function') {
      return {
        notModified: false,
        etag: '',
        payloadJson: '',
        staleAfterMs: 0,
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      };
    }

    const cleanPluginId = input.pluginId.trim();
    const cleanDataKey = input.dataKey.trim();
    const cleanRepoIds = Array.isArray(input.repoIds)
      ? input.repoIds.map((id) => id.trim()).filter(Boolean)
      : [];
    const wsScope = buildPluginWorkspaceScope(input.workspaceRoot, input.sessionId, cleanRepoIds);
    const mode = input.revalidateMode ?? (input.force ? 'force' : 'default');
    const canonicalParams = canonicalizeSliceParamsJson(input.paramsJson);
    const sliceKey = buildPluginDataSliceCacheKey({
      nodeKey: daemonId,
      workspaceScope: wsScope,
      pluginId: cleanPluginId,
      dataKey: cleanDataKey,
      paramsJson: canonicalParams,
    });

    const cached = sharedPluginDataSliceCache.get(sliceKey);
    if (mode === 'default' && cached && sharedPluginDataSliceCache.isFresh(cached)) {
      return {
        notModified: true,
        etag: cached.etag,
        payloadJson: cached.payloadJson,
        staleAfterMs: cached.staleAfterMs,
      };
    }

    if (mode === 'force') {
      sharedPluginDataSliceCache.invalidateKey(sliceKey);
    }

    const reqEpoch = sharedPluginDataSliceCache.getInvalidationEpoch(
      daemonId,
      wsScope,
      cleanPluginId,
      sliceKey,
    );
    const rpcParamsJson =
      mode === 'conditional'
        ? appendConditionalHintToRpcParams(canonicalParams, input.conditionalHintKey)
        : canonicalParams;

    const runNetworkQuery = (): Promise<QueryPluginDataResult> =>
      sharedPluginDataSliceCache.getOrRunInFlight(
        sliceKey,
        async () => {
          const latestCached = sharedPluginDataSliceCache.get(sliceKey) ?? cached;
          if (latestCached) {
            commitNodeBucket(targetNodeKey, (b) => ({
              revalidatingByViewKey: { ...b.revalidatingByViewKey, [sliceKey]: true },
            }));
          }
          try {
            const knownEtag =
              mode === 'force' ? '' : input.knownEtag?.trim() || latestCached?.etag || '';
            const res = await queryDataFn.call(client, {
              pluginId: cleanPluginId,
              workspaceRoot: input.workspaceRoot?.trim() ?? '',
              sessionId: input.sessionId?.trim() ?? '',
              dataKey: cleanDataKey,
              paramsJson: rpcParamsJson,
              knownEtag,
              locale: input.locale?.trim() || useUiStore.getState().resolvedLocale,
              ...(cleanRepoIds.length > 0 ? { repoIds: cleanRepoIds } : {}),
            });

            if (res.notModified && latestCached) {
              const renewedStale =
                res.staleAfterMs > 0 ? res.staleAfterMs : latestCached.staleAfterMs;
              const renewed =
                sharedPluginDataSliceCache.touchFreshness(
                  sliceKey,
                  Date.now(),
                  renewedStale,
                  reqEpoch,
                ) ?? latestCached;
              return {
                notModified: true,
                etag: res.etag || renewed.etag,
                payloadJson: renewed.payloadJson,
                staleAfterMs: renewed.staleAfterMs,
              };
            }

            if (!res.errorReason && !res.unimplemented) {
              sharedPluginDataSliceCache.set(
                {
                  key: sliceKey,
                  nodeKey: daemonId,
                  workspaceScope: wsScope,
                  pluginId: cleanPluginId,
                  dataKey: cleanDataKey,
                  paramsJson: canonicalParams,
                  etag: res.etag,
                  payloadJson: res.payloadJson,
                  fetchedAtMs: Date.now(),
                  staleAfterMs: res.staleAfterMs,
                },
                reqEpoch,
              );
            }
            return res;
          } finally {
            if (latestCached) {
              commitNodeBucket(targetNodeKey, (b) => {
                if (!b.revalidatingByViewKey[sliceKey]) {
                  return {};
                }
                const nextMap = { ...b.revalidatingByViewKey };
                delete nextMap[sliceKey];
                return { revalidatingByViewKey: nextMap };
              });
            }
          }
        },
        reqEpoch,
      );

    if (input.staleWhileRevalidate && mode === 'default' && cached) {
      void runNetworkQuery().catch(() => {});
      return {
        notModified: true,
        etag: cached.etag,
        payloadJson: cached.payloadJson,
        staleAfterMs: cached.staleAfterMs,
      };
    }

    return runNetworkQuery();
  },

  setOptimisticPluginSheet: (pluginId, snapshot, nodeId) => {
    const cleanPluginId = pluginId.trim();
    if (!cleanPluginId) return;
    const targetNodeKey = resolvePluginNodeKey(nodeId);
    commitNodeBucket(targetNodeKey, (b) => ({
      optimisticSheetByPlugin: {
        ...b.optimisticSheetByPlugin,
        [cleanPluginId]: snapshot,
      },
    }));
  },

  setPluginTrust: async (params) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.setPluginTrust !== 'function') {
      return null;
    }
    const prevPlugin = get().plugins.find((p) => p.pluginId === params.pluginId);
    const previouslyEnabled = Boolean(prevPlugin?.enabled && prevPlugin?.trusted);
    const updated = await client.setPluginTrust(params);
    if (params.enabled === false) {
      void get()
        .closePluginWindow({ nodeId: targetNodeKey, pluginId: params.pluginId })
        .catch(() => {});
    } else if (updated) {
      maybeAutoOpenWindowOnPluginEnable({
        plugin: updated,
        previouslyEnabled,
        nodeId: targetNodeKey,
        openPluginWindow: get().openPluginWindow,
      });
    }
    void get()
      .refreshPlugins(params.workspaceRoot ?? '', targetNodeKey)
      .catch(() => {
        commitNodeBucket(targetNodeKey, () => ({ lastError: '插件列表同步失败，请稍后刷新' }));
      });
    return updated;
  },

  loadPluginView: async ({
    pluginId,
    workspaceRoot = '',
    sessionId = '',
    viewId = 'main',
    slot = 'compact',
    nodeId,
    cursor = '',
    pageSize = 30,
    force = false,
    repoIds,
  }) => {
    const rawNodeKey = resolvePluginNodeKey(nodeId);
    const targetNodeKey =
      rawNodeKey === 'default' && get().activeNodeId !== 'default'
        ? get().activeNodeId
        : rawNodeKey;
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const client = getScopedPluginClient(targetNodeKey);
    const getPluginViewFn = client.getPluginView?.bind(client);
    if (typeof getPluginViewFn !== 'function') {
      return null;
    }
    const cleanRepoIds = Array.isArray(repoIds)
      ? repoIds.map((id) => id.trim()).filter(Boolean)
      : [];
    const wsScope = buildPluginWorkspaceScope(workspaceRoot, sessionId, cleanRepoIds);
    const key = buildPluginViewCacheKey(pluginId, viewId, slot, daemonId, wsScope);
    const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
    const compatCandidate = get().views[compatKey];
    const allowCompatFallback =
      wsScope === '__global__' &&
      compatCandidate &&
      (!compatCandidate.workspaceScope || compatCandidate.workspaceScope === '__global__') &&
      (!compatCandidate.daemonId || compatCandidate.daemonId === daemonId);
    const cached =
      get().views[key] ??
      (allowCompatFallback ? compatCandidate : undefined) ??
      (await sharedPluginViewCache.get(key));

    // 蓝图/视图处于 staleAfterMs 软新鲜度窗口内且非强制刷新时，0ms 直接复用内存缓存、零 RPC 不打插件。
    const staleAfterMs = cached?.document.staleAfterMs ?? 0;
    const latestValidatedAt = cached
      ? Math.max(
          cached.updatedAt,
          lastValidatedAtByViewKey.get(key) ?? 0,
          wsScope === '__global__' ? (lastValidatedAtByViewKey.get(compatKey) ?? 0) : 0,
        )
      : 0;
    if (
      !force &&
      cached &&
      staleAfterMs > 0 &&
      Date.now() - latestValidatedAt < staleAfterMs
    ) {
      const seededFast = consumePendingSeededViewState(
        key,
        wsScope === '__global__' ? compatKey : undefined,
      );
      const hasSeededFast = Object.keys(seededFast).length > 0;
      const effectiveCached: CachedPluginViewEntry = hasSeededFast
        ? {
            ...cached,
            state: { ...cached.state, ...seededFast },
            updatedAt: Date.now(),
          }
        : cached;
      if (hasSeededFast) {
        sharedPluginViewCache.set(effectiveCached);
      }
      if (
        hasSeededFast ||
        !get().views[key] ||
        (wsScope === '__global__' && !get().views[compatKey])
      ) {
        commitNodeBucket(targetNodeKey, (b) => ({
          views: putViewWithCompatKeys(
            b.views,
            pluginId,
            viewId,
            slot,
            daemonId,
            wsScope,
            effectiveCached,
          ),
        }));
      }
      return effectiveCached;
    }

    const inFlightKey = `${targetNodeKey}::${key}::${force ? '1' : '0'}`;
    const existingInFlight = inFlightPluginViews.get(inFlightKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const genScopeKey = `${targetNodeKey}::${key}`;
    const requestGen = (loadPluginViewGenByKey.get(genScopeKey) ?? 0) + 1;
    loadPluginViewGenByKey.set(genScopeKey, requestGen);

    if (cached) {
      commitNodeBucket(targetNodeKey, (b) => ({
        revalidatingByViewKey: {
          ...b.revalidatingByViewKey,
          [key]: true,
          ...(wsScope === '__global__' && compatKey !== key ? { [compatKey]: true } : {}),
        },
      }));
    }

    const resolvePairedDocument = (): CachedPluginViewEntry['document'] | null =>
      resolvePairedPluginViewDocument(get().views, pluginId, viewId, slot, daemonId, wsScope);

    let runLoad: Promise<CachedPluginViewEntry | null> | null = null;
    runLoad = (async (): Promise<CachedPluginViewEntry | null> => {
      try {
        const res = await getPluginViewFn({
          pluginId,
          workspaceRoot,
          sessionId,
          viewId,
          knownLayoutHash: !force && cached ? cached.layoutHash : '',
          knownDataRev: !force && cached ? cached.dataRev : 0,
          slot,
          cursor,
          pageSize,
          ...(cleanRepoIds.length > 0 ? { repoIds: cleanRepoIds } : {}),
        });

        // 若在途期间已触发更新一代请求，直接丢弃慢旧响应防止覆写新状态（P2-1）。
        if (loadPluginViewGenByKey.get(genScopeKey) !== requestGen) {
          return get().views[key] ?? cached ?? null;
        }

        const latestCached = get().views[key] ?? cached;

        if (res.notModified && latestCached) {
          const validatedNow = Date.now();
          const seededState = consumePendingSeededViewState(
            key,
            wsScope === '__global__' ? compatKey : undefined,
          );
          const hasSeeded = Object.keys(seededState).length > 0;
          lastValidatedAtByViewKey.set(key, validatedNow);
          if (wsScope === '__global__' && compatKey !== key) {
            lastValidatedAtByViewKey.set(compatKey, validatedNow);
          }
          const legacyKey = `${pluginId}::${viewId || 'main'}::${slot}`;
          const stateNow = get();
          const isFocusedTarget =
            stateNow.activeNodeId === targetNodeKey ||
            (stateNow.activeNodeId === 'default' && targetNodeKey === resolvePluginNodeKey());
          const targetViews = isFocusedTarget
            ? stateNow.views
            : stateNow.byNode[targetNodeKey]?.views;
          if (
            !hasSeeded &&
            latestCached.key === key &&
            latestCached.daemonId === daemonId &&
            latestCached.nodeKey === daemonId &&
            latestCached.workspaceScope === wsScope &&
            targetViews?.[key] === latestCached &&
            targetViews?.[legacyKey] === latestCached &&
            (compatKey === key || targetViews?.[compatKey] === latestCached)
          ) {
            return latestCached;
          }
          const normalizedCached: CachedPluginViewEntry =
            !hasSeeded &&
            latestCached.key === key &&
            latestCached.daemonId === daemonId &&
            latestCached.nodeKey === daemonId &&
            latestCached.workspaceScope === wsScope
              ? latestCached
              : {
                  ...latestCached,
                  key,
                  daemonId,
                  nodeKey: daemonId,
                  workspaceScope: wsScope,
                  ...(hasSeeded
                    ? {
                        state: { ...latestCached.state, ...seededState },
                        updatedAt: validatedNow,
                      }
                    : {}),
                };
          sharedPluginViewCache.set(normalizedCached);
          commitNodeBucket(targetNodeKey, (b) => ({
            views: putViewWithCompatKeys(
              b.views,
              pluginId,
              viewId,
              slot,
              daemonId,
              wsScope,
              normalizedCached,
            ),
          }));
          return normalizedCached;
        }

        if (res.layoutUnchanged && latestCached) {
          const seededState = consumePendingSeededViewState(
            key,
            wsScope === '__global__' ? compatKey : undefined,
          );
          let nextEntry: CachedPluginViewEntry = {
            ...latestCached,
            key,
            daemonId,
            nodeKey: daemonId,
            workspaceScope: wsScope,
          };
          if (res.document) {
            const serverState = parseStateJsonSafe(res.document.stateJson);
            const preservedClientState = collectPreservedClientOnlyState({
              cached: latestCached,
              incomingDoc: res.document,
              pairedDoc: resolvePairedDocument(),
              viewId,
            });
            const mergedState = {
              ...latestCached.state,
              ...serverState,
              ...preservedClientState,
              ...seededState,
            };
            nextEntry = {
              ...nextEntry,
              dataRev: res.document.dataRev || latestCached.dataRev,
              document: {
                ...latestCached.document,
                title: res.document.title || latestCached.document.title,
                subtitle: res.document.subtitle || latestCached.document.subtitle,
                dataRev: res.document.dataRev || latestCached.dataRev,
                stateJson: JSON.stringify(mergedState),
                ...(res.document.chromeMode !== undefined
                  ? { chromeMode: res.document.chromeMode }
                  : {}),
                ...(res.document.staleAfterMs !== undefined
                  ? { staleAfterMs: res.document.staleAfterMs }
                  : {}),
                ...(res.document.revalidatingHint !== undefined
                  ? { revalidatingHint: res.document.revalidatingHint }
                  : {}),
              },
              state: mergedState,
              updatedAt: Date.now(),
            };
          } else if (Object.keys(seededState).length > 0) {
            nextEntry = {
              ...nextEntry,
              state: { ...nextEntry.state, ...seededState },
              updatedAt: Date.now(),
            };
          }
          if (res.patches.length > 0) {
            nextEntry = applyPluginViewPatches(nextEntry, res.patches);
          }
          lastValidatedAtByViewKey.set(key, nextEntry.updatedAt);
          if (wsScope === '__global__' && compatKey !== key) {
            lastValidatedAtByViewKey.set(compatKey, nextEntry.updatedAt);
          }
          sharedPluginViewCache.set(nextEntry);
          commitNodeBucket(targetNodeKey, (b) => ({
            views: putViewWithCompatKeys(
              b.views,
              pluginId,
              viewId,
              slot,
              daemonId,
              wsScope,
              nextEntry,
            ),
          }));
          return nextEntry;
        }

        if (res.document) {
          const serverInitialState = parseStateJsonSafe(res.document.stateJson);
          const preservedClientState = collectPreservedClientOnlyState({
            cached: latestCached,
            incomingDoc: res.document,
            pairedDoc: resolvePairedDocument(),
            viewId,
          });
          const seededState = consumePendingSeededViewState(
            key,
            wsScope === '__global__' ? compatKey : undefined,
          );
          const mergedInitialState = {
            ...serverInitialState,
            ...preservedClientState,
            ...seededState,
          };
          let nextEntry: CachedPluginViewEntry = {
            key,
            daemonId,
            nodeKey: daemonId,
            workspaceScope: wsScope,
            pluginId,
            viewId,
            slot,
            layoutHash: res.document.layoutHash,
            dataRev: res.document.dataRev,
            document: res.document,
            state: mergedInitialState,
            updatedAt: Date.now(),
          };
          if (res.patches.length > 0) {
            nextEntry = applyPluginViewPatches(nextEntry, res.patches);
          }
          lastValidatedAtByViewKey.set(key, nextEntry.updatedAt);
          if (wsScope === '__global__' && compatKey !== key) {
            lastValidatedAtByViewKey.set(compatKey, nextEntry.updatedAt);
          }
          sharedPluginViewCache.set(nextEntry);
          commitNodeBucket(targetNodeKey, (b) => ({
            views: putViewWithCompatKeys(
              b.views,
              pluginId,
              viewId,
              slot,
              daemonId,
              wsScope,
              nextEntry,
            ),
          }));
          return nextEntry;
        }

        return latestCached ?? null;
      } finally {
        if (runLoad && inFlightPluginViews.get(inFlightKey) === runLoad) {
          inFlightPluginViews.delete(inFlightKey);
        }
        if (cached && loadPluginViewGenByKey.get(genScopeKey) === requestGen) {
          commitNodeBucket(targetNodeKey, (b) => {
            if (!b.revalidatingByViewKey[key] && !b.revalidatingByViewKey[compatKey]) {
              return {};
            }
            const nextRevalidating = { ...b.revalidatingByViewKey };
            delete nextRevalidating[key];
            if (wsScope === '__global__') {
              delete nextRevalidating[compatKey];
            }
            return { revalidatingByViewKey: nextRevalidating };
          });
        }
      }
    })();

    inFlightPluginViews.set(inFlightKey, runLoad);
    return runLoad;
  },

  seedPendingViewState: (
    pluginId,
    viewId,
    slot,
    initialState,
    workspaceRoot = '',
    nodeId,
  ) => {
    const cleanPluginId = pluginId.trim();
    const cleanViewId = viewId.trim() || 'main';
    if (!cleanPluginId || !initialState || typeof initialState !== 'object' || Array.isArray(initialState)) {
      return;
    }
    const entries = Object.entries(initialState);
    if (entries.length === 0) return;

    const rawNodeKey = resolvePluginNodeKey(nodeId);
    const targetNodeKey =
      rawNodeKey === 'default' && get().activeNodeId !== 'default'
        ? get().activeNodeId
        : rawNodeKey;
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const wsScope = normalizePluginWorkspaceScope(workspaceRoot);
    const key = buildPluginViewCacheKey(cleanPluginId, cleanViewId, slot, daemonId, wsScope);
    const compatKey = buildPluginViewCacheKey(cleanPluginId, cleanViewId, slot);

    const stateNow = get();
    const isFocusedTarget =
      stateNow.activeNodeId === targetNodeKey ||
      (stateNow.activeNodeId === 'default' && targetNodeKey === resolvePluginNodeKey());
    const targetViews = isFocusedTarget ? stateNow.views : (stateNow.byNode[targetNodeKey]?.views ?? {});
    const existing =
      targetViews[key] ?? (wsScope === '__global__' ? targetViews[compatKey] : undefined);
    if (existing) {
      // 目标视图已命中缓存：仅 0ms 就地合并并清理该 key 旧 pending 种子，绝不滞留新种子，
      // 防止后续后台 SWR 误消费种子回滚用户手动切换的 Tab/筛选状态。
      clearPendingSeededViewState(key, wsScope === '__global__' ? compatKey : undefined);
      const nextEntry: CachedPluginViewEntry = {
        ...existing,
        key,
        daemonId,
        nodeKey: daemonId,
        workspaceScope: wsScope,
        state: { ...existing.state, ...initialState },
        updatedAt: Date.now(),
      };
      sharedPluginViewCache.set(nextEntry);
      commitNodeBucket(targetNodeKey, (b) => ({
        views: putViewWithCompatKeys(
          b.views,
          cleanPluginId,
          cleanViewId,
          slot,
          daemonId,
          workspaceRoot,
          nextEntry,
        ),
      }));
      return;
    }

    const prevSeed = pendingSeededStateByViewKey.get(key) ?? {};
    const mergedSeed = { ...prevSeed, ...initialState };
    pendingSeededStateByViewKey.set(key, mergedSeed);
    if (wsScope === '__global__' && compatKey !== key) {
      pendingSeededStateByViewKey.set(compatKey, mergedSeed);
    }
  },

  updateLocalViewState: (pluginId, viewId, slot, stateKey, value, workspaceRoot = '') => {
    const rawNodeKey = resolvePluginNodeKey();
    const targetNodeKey =
      rawNodeKey === 'default' && get().activeNodeId !== 'default'
        ? get().activeNodeId
        : rawNodeKey;
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const wsScope = normalizePluginWorkspaceScope(workspaceRoot);
    const key = buildPluginViewCacheKey(pluginId, viewId, slot, daemonId, wsScope);
    const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
    clearPendingSeededViewState(key, wsScope === '__global__' ? compatKey : undefined);
    const existing =
      get().views[key] ??
      (wsScope === '__global__' ? get().views[compatKey] : undefined);
    if (!existing) return;
    const nextState = { ...existing.state, [stateKey]: value };
    const nextEntry: CachedPluginViewEntry = {
      ...existing,
      key,
      daemonId,
      nodeKey: daemonId,
      workspaceScope: wsScope,
      state: nextState,
      updatedAt: Date.now(),
    };
    sharedPluginViewCache.set(nextEntry);
    commitNodeBucket(targetNodeKey, (b) => ({
      views: putViewWithCompatKeys(
        b.views,
        pluginId,
        viewId,
        slot,
        daemonId,
        workspaceRoot,
        nextEntry,
      ),
    }));
  },

  invokePluginAction: async ({
    pluginId,
    workspaceRoot = '',
    sessionId = '',
    viewId = 'main',
    slot = 'compact',
    paneIdx,
    nodeId,
    source = 'view',
    actionId,
    payloadJson = '{}',
    cursor = '',
    pageSize = 30,
    repoIds,
  }) => {
    const rawNodeKey = resolvePluginNodeKey(nodeId);
    const targetNodeKey =
      rawNodeKey === 'default' && get().activeNodeId !== 'default'
        ? get().activeNodeId
        : rawNodeKey;
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const client = getScopedPluginClient(targetNodeKey);
    const invokePluginActionFn = client.invokePluginAction?.bind(client);
    if (typeof invokePluginActionFn !== 'function') {
      return null;
    }
    const isTimelineDetachedAction = source === 'timeline' && !viewId.trim();
    const bridgeSessionAtStart = readActiveSessionIdFromBridge().trim();
    const originSessionId = (sessionId || bridgeSessionAtStart).trim();
    const cleanRepoIds = Array.isArray(repoIds)
      ? repoIds.map((id) => id.trim()).filter(Boolean)
      : [];
    const wsScope = buildPluginWorkspaceScope(workspaceRoot, sessionId, cleanRepoIds);
    const key = buildPluginViewCacheKey(pluginId, viewId, slot, daemonId, wsScope);
    const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
    const existing = isTimelineDetachedAction
      ? undefined
      : (get().views[key] ?? (wsScope === '__global__' ? get().views[compatKey] : undefined));
    const isRefreshAction = actionId === 'refresh';
    const refreshInFlightKey = isRefreshAction ? `${targetNodeKey}::${key}` : '';
    if (isRefreshAction) {
      const inflight = refreshActionInFlightByKey.get(refreshInFlightKey);
      if (inflight) {
        return inflight;
      }
    }

    const runAction = async (): Promise<InvokePluginActionResult | null> => {
      const res = await invokePluginActionFn({
        pluginId,
        workspaceRoot,
        sessionId,
        viewId,
        actionId,
        payloadJson,
        stateJson: existing ? JSON.stringify(existing.state) : '{}',
        cursor,
        pageSize,
        ...(cleanRepoIds.length > 0 ? { repoIds: cleanRepoIds } : {}),
      });

      const currentBridgeSession = readActiveSessionIdFromBridge().trim();
      const isSameActiveNode = targetNodeKey === resolvePluginNodeKey();
      const isSameActiveSession =
        originSessionId === currentBridgeSession ||
        (bridgeSessionAtStart === '' && currentBridgeSession === '');
      const canRunForegroundUiEffect = isSameActiveNode && isSameActiveSession;

      const syncHostIds = resolveLinkPreviewSyncHostIds(targetNodeKey);
      if (actionId.startsWith('auth_')) {
        clearSduiAvatarCaches({ accountOnly: true });
        clearSduiRemoteImageCaches();
        clearSduiEntityRefCaches();
        linkPreviewCache.invalidatePlugin(syncHostIds, pluginId, { revalidateActive: true });
      } else if (isRefreshAction) {
        clearSduiAvatarCaches({ accountOnly: true });
        clearSduiRemoteImageCaches({ failuresOnly: true });
        clearSduiEntityRefCaches({ entityOnly: true });
        linkPreviewCache.invalidatePlugin(syncHostIds, pluginId, { revalidateActive: true });
      } else if (res.ok && ENTITY_MUTATING_PLUGIN_ACTION_RE.test(actionId)) {
        clearSduiEntityRefCaches({ entityOnly: true });
        linkPreviewCache.invalidatePlugin(syncHostIds, pluginId, { revalidateActive: true });
      }

      if (res.updatedDocument && canRunForegroundUiEffect) {
        const nextState = parseStateJsonSafe(res.updatedDocument.stateJson);
        if (res.openSheet && slot === 'compact') {
          const sheetViewId = res.focusItemId || res.updatedDocument.viewId || viewId;
          if (!isTimelineDetachedAction || sheetViewId.trim()) {
            const effectiveSheetViewId = sheetViewId.trim() || 'main';
            const sheetKey = buildPluginViewCacheKey(
              pluginId,
              effectiveSheetViewId,
              'sheet',
              daemonId,
              wsScope,
            );
            const sheetEntry: CachedPluginViewEntry = {
              key: sheetKey,
              daemonId,
              nodeKey: daemonId,
              workspaceScope: wsScope,
              pluginId,
              viewId: effectiveSheetViewId,
              slot: 'sheet',
              layoutHash: res.updatedDocument.layoutHash,
              dataRev: res.updatedDocument.dataRev,
              document: res.updatedDocument,
              state: nextState,
              updatedAt: Date.now(),
            };
            lastValidatedAtByViewKey.set(sheetKey, sheetEntry.updatedAt);
            sharedPluginViewCache.set(sheetEntry);
            commitNodeBucket(targetNodeKey, (b) => {
              let nextViews = putViewWithCompatKeys(
                b.views,
                pluginId,
                effectiveSheetViewId,
                'sheet',
                daemonId,
                wsScope,
                sheetEntry,
              );
              if (existing && res.focusItemId) {
                const compactWithSelection: CachedPluginViewEntry = {
                  ...existing,
                  key,
                  daemonId,
                  nodeKey: daemonId,
                  workspaceScope: wsScope,
                  state: { ...existing.state, selectedItemId: res.focusItemId },
                  updatedAt: Date.now(),
                };
                sharedPluginViewCache.set(compactWithSelection);
                nextViews = putViewWithCompatKeys(
                  nextViews,
                  pluginId,
                  viewId,
                  slot,
                  daemonId,
                  wsScope,
                  compactWithSelection,
                );
              }
              return { views: nextViews };
            });
          }
        } else if (!isTimelineDetachedAction) {
          const isRefresh = isRefreshAction;
          const isScopeMutation =
            actionId === 'select_repo' ||
            actionId === 'set_filter_state' ||
            actionId === 'bind_repo' ||
            actionId === 'unbind_repo';
          const shouldInvalidateSlices = isScopeMutation || isRefresh;
          if (shouldInvalidateSlices) {
            sharedPluginDataSliceCache.invalidateByPlugin(pluginId, {
              nodeKey: daemonId,
              workspaceScope: wsScope,
            });
          }
          // refresh 严格保留原始 slot 与本地客户端状态（Tab/搜索/选中文件/草稿），绝不将 sheet 错写回 compact。
          const targetSlot = isScopeMutation ? 'compact' : slot;
          const targetViewId = res.updatedDocument.viewId || viewId;
          const targetKey = buildPluginViewCacheKey(
            pluginId,
            targetViewId,
            targetSlot,
            daemonId,
            wsScope,
          );
          const existingTarget = get().views[targetKey] ?? existing;
          const preservedForAction = !isScopeMutation
            ? collectPreservedClientOnlyState({
                cached: existingTarget,
                incomingDoc: res.updatedDocument,
                pairedDoc: resolvePairedPluginViewDocument(
                  get().views,
                  pluginId,
                  targetViewId,
                  targetSlot,
                  daemonId,
                  wsScope,
                ),
                viewId: targetViewId,
              })
            : {};
          const mergedActionState = {
            ...nextState,
            ...preservedForAction,
          };
          const nowMs = Date.now();
          const nextEntry: CachedPluginViewEntry = {
            key: targetKey,
            daemonId,
            nodeKey: daemonId,
            workspaceScope: wsScope,
            pluginId,
            viewId: targetViewId,
            slot: targetSlot,
            layoutHash: res.updatedDocument.layoutHash,
            dataRev: res.updatedDocument.dataRev,
            document: res.updatedDocument,
            state: mergedActionState,
            updatedAt: nowMs,
          };
          lastValidatedAtByViewKey.set(targetKey, nowMs);
          sharedPluginViewCache.set(nextEntry);
          commitNodeBucket(targetNodeKey, (b) => {
            const nextNonce = shouldInvalidateSlices
              ? (b.refreshNonceByPlugin[pluginId] ?? 0) + 1
              : (b.refreshNonceByPlugin[pluginId] ?? 0);
            if (isRefresh && nextNonce > 0) {
              directRefreshNonceByViewKey.set(targetKey, nextNonce);
            }
            return {
              views: putViewWithCompatKeys(
                b.views,
                pluginId,
                targetViewId,
                targetSlot,
                daemonId,
                wsScope,
                nextEntry,
              ),
              refreshNonceByPlugin: shouldInvalidateSlices
                ? {
                    ...b.refreshNonceByPlugin,
                    [pluginId]: nextNonce,
                  }
                : b.refreshNonceByPlugin,
            };
          });
          if (isRefresh) {
            void get().loadBoardStatus(
              { workspaceRoot, sessionId: originSessionId },
              targetNodeKey,
              { force: true },
            );
          }
          if (actionId === 'select_repo' || actionId === 'bind_repo' || actionId === 'unbind_repo') {
            const tabId: PluginTabId = `plugin:${pluginId}`;
            const uiState = useUiStore.getState();
            ([0, 1] as const).forEach((paneIdx) => {
              const p = uiState.panes[paneIdx];
              if (p.activePluginTabId === tabId && p.selectedItemPath && p.selectedItemPath !== 'main') {
                uiState.requestPluginSheetOpen(paneIdx, tabId, 'main');
              }
            });
          }
        }
      } else if (Array.isArray(res.patches) && res.patches.length > 0 && existing && canRunForegroundUiEffect) {
        const patched: CachedPluginViewEntry = {
          ...applyPluginViewPatches(existing, res.patches),
          key,
          daemonId,
          nodeKey: daemonId,
          workspaceScope: wsScope,
        };
        lastValidatedAtByViewKey.set(key, patched.updatedAt);
        sharedPluginViewCache.set(patched);
        commitNodeBucket(targetNodeKey, (b) => ({
          views: putViewWithCompatKeys(
            b.views,
            pluginId,
            viewId,
            slot,
            daemonId,
            wsScope,
            patched,
          ),
        }));
      }

      if (res.ok && res.composeQuote) {
        commitNodeBucket(targetNodeKey, () => ({
          pendingComposeQuote: {
            text: res.composeQuote,
            sessionId: originSessionId,
          },
        }));
      }
      if (canRunForegroundUiEffect) {
        const tabId: PluginTabId = `plugin:${pluginId}`;
        const targetPaneIdx = resolvePluginTargetPaneIdx(tabId, paneIdx);
        if (res.ok && res.navigateTarget) {
          useUiStore.getState().executePluginNavigateTarget(res.navigateTarget, targetPaneIdx);
        }
        if (res.openSheet) {
          useUiStore.getState().requestPluginSheetOpen(targetPaneIdx, tabId, res.focusItemId || undefined);
        } else if (res.closeSheet) {
          useUiStore.getState().collapsePaneSheet(targetPaneIdx);
        }
      }

      return res;
    };

    if (!isRefreshAction) {
      return runAction();
    }
    const task = runAction().finally(() => {
      if (refreshActionInFlightByKey.get(refreshInFlightKey) === task) {
        refreshActionInFlightByKey.delete(refreshInFlightKey);
      }
    });
    refreshActionInFlightByKey.set(refreshInFlightKey, task);
    return task;
  },

  handleNotice: (frame, options) => {
    const noticeNodeKey = resolvePluginNodeKey(frame.nodeId);
    const daemonId = resolvePluginDaemonId(noticeNodeKey);
    const isFocused =
      !frame.nodeId ||
      noticeNodeKey === get().activeNodeId ||
      get().activeNodeId === 'default';
    dispatchPluginNoticeFrame(frame, {
      daemonId,
      isFocusedNode: isFocused,
      skipStateChangedRefresh: options?.skipStateChangedRefresh,
      getActiveSessionId: readActiveSessionIdFromBridge,
      refreshPlugins: get().refreshPlugins,
      loadBoardStatus: get().loadBoardStatus,
      markBoardSessionDirty,
      markPluginDirty: markPluginScopeDirty,
      onPluginDataInvalidated: (nodeKey, invalidatedPluginId) => {
        clearSduiEntityRefCaches({ entityOnly: true });
        linkPreviewCache.invalidatePlugin(
          resolveLinkPreviewSyncHostIds(nodeKey),
          invalidatedPluginId,
          { revalidateActive: true },
        );
      },
      updateState: (updater) => {
        commitNodeBucket(noticeNodeKey, (bucket) => {
          const synthetic = { ...get(), ...bucket } as PluginStoreState;
          return updater(synthetic) as Partial<PluginNodeBucket>;
        });
      },
    });
  },

  setPendingComposeQuote: (quote) => {
    if (quote === null) {
      set({ pendingComposeQuote: null });
      return;
    }
    if (typeof quote === 'string') {
      const originSessionId = readActiveSessionIdFromBridge();
      set({ pendingComposeQuote: { text: quote, sessionId: originSessionId } });
      return;
    }
    set({ pendingComposeQuote: quote });
  },

  projectNode: (nodeId) => {
    const nextNode = nodeId.trim() || 'default';
    let projectedPlugins: PluginInfoDto[] | null = null;
    set((prev) => {
      if (prev.activeNodeId === nextNode) return prev;
      const savedPrev = snapshotPluginBucket(prev);
      const nextByNode = {
        ...prev.byNode,
        [prev.activeNodeId]: savedPrev,
      };
      const targetBucket = nextByNode[nextNode] ?? createEmptyPluginBucket();
      projectedPlugins = targetBucket.plugins;
      return {
        activeNodeId: nextNode,
        byNode: nextByNode,
        ...targetBucket,
      };
    });
    if (projectedPlugins !== null) {
      syncRightSideSlots(projectedPlugins);
    }
  },

  resetNode: (nodeId) => {
    const clean = nodeId.trim();
    if (!clean) return;
    refreshPluginsGenByNode.delete(clean);
    refreshApprovalsGenByNode.delete(clean);
    refreshSlashGenByNode.delete(clean);
    const nodeGenPrefix = `${clean}::`;
    for (const k of Array.from(loadPluginViewGenByKey.keys())) {
      if (k.startsWith(nodeGenPrefix)) loadPluginViewGenByKey.delete(k);
    }
    const daemonScope = normalizePluginNodeScope(resolvePluginDaemonId(clean));
    const draftPrefix = `${daemonScope}::`;
    for (const k of Array.from(lastValidatedAtByViewKey.keys())) {
      if (k.startsWith(draftPrefix)) lastValidatedAtByViewKey.delete(k);
    }
    for (const k of Array.from(pendingSeededStateByViewKey.keys())) {
      if (k.startsWith(draftPrefix)) pendingSeededStateByViewKey.delete(k);
    }
    for (const k of Array.from(directRefreshNonceByViewKey.keys())) {
      if (k.startsWith(draftPrefix)) directRefreshNonceByViewKey.delete(k);
    }
    for (const k of Array.from(boardInFlightByScope.keys())) {
      if (k.startsWith(nodeGenPrefix)) boardInFlightByScope.delete(k);
    }
    for (const k of Array.from(boardReqGenByScope.keys())) {
      if (k.startsWith(nodeGenPrefix)) boardReqGenByScope.delete(k);
    }
    for (const k of Array.from(lastBoardLoadedAtByScope.keys())) {
      if (k.startsWith(nodeGenPrefix)) lastBoardLoadedAtByScope.delete(k);
    }
    for (const k of Array.from(refreshActionInFlightByKey.keys())) {
      if (k.startsWith(nodeGenPrefix)) refreshActionInFlightByKey.delete(k);
    }
    for (const k of Array.from(dirtyPluginAtByScope.keys())) {
      if (k.startsWith(draftPrefix)) dirtyPluginAtByScope.delete(k);
    }
    for (const k of Array.from(dirtyBoardSessions)) {
      if (k.startsWith(nodeGenPrefix) || k.startsWith(draftPrefix)) dirtyBoardSessions.delete(k);
    }
    clearSduiAvatarCaches();
    clearSduiRemoteImageCaches();
    clearSduiEntityRefCaches();
    linkPreviewCache.clearHost(clean);
    sharedPluginDataSliceCache.invalidateByNode(resolvePluginDaemonId(clean));
    const wasActive = get().activeNodeId === clean;
    if (wasActive) {
      syncRightSideSlots([]);
    }
    set((prev) => {
      const nextByNode = { ...prev.byNode };
      delete nextByNode[clean];
      const nextReviewDrafts = Object.fromEntries(
        Object.entries(prev.reviewDraftsByView).filter(([k]) => !k.startsWith(draftPrefix)),
      );
      const nextReplyDrafts = Object.fromEntries(
        Object.entries(prev.replyDraftsByView).filter(([k]) => !k.startsWith(draftPrefix)),
      );
      const nextWebFloating = prev.webFloatingWindows.filter((w) => w.nodeId !== clean);
      const nextOpenWindows = prev.openPluginWindows.filter((w) => w.nodeId !== clean);
      if (prev.activeNodeId === clean) {
        return {
          byNode: nextByNode,
          reviewDraftsByView: nextReviewDrafts,
          replyDraftsByView: nextReplyDrafts,
          webFloatingWindows: nextWebFloating,
          openPluginWindows: nextOpenWindows,
          ...createEmptyPluginBucket(),
        };
      }
      return {
        byNode: nextByNode,
        reviewDraftsByView: nextReviewDrafts,
        replyDraftsByView: nextReplyDrafts,
        webFloatingWindows: nextWebFloating,
        openPluginWindows: nextOpenWindows,
      };
    });
  },

  reset: () => {
    refreshPluginsGenByNode.clear();
    refreshApprovalsGenByNode.clear();
    refreshSlashGenByNode.clear();
    loadPluginViewGenByKey.clear();
    inFlightPluginViews.clear();
    lastValidatedAtByViewKey.clear();
    pendingSeededStateByViewKey.clear();
    directRefreshNonceByViewKey.clear();
    boardInFlightByScope.clear();
    boardReqGenByScope.clear();
    lastBoardLoadedAtByScope.clear();
    refreshActionInFlightByKey.clear();
    dirtyPluginAtByScope.clear();
    dirtyBoardSessions.clear();
    clearSduiAvatarCaches();
    clearSduiRemoteImageCaches();
    clearSduiEntityRefCaches();
    linkPreviewCache.clear();
    sharedPluginDataSliceCache.clear();
    syncRightSideSlots([]);
    set({
      activeNodeId: 'default',
      byNode: {},
      reviewDraftsByView: {},
      replyDraftsByView: {},
      openPluginWindows: [],
      webFloatingWindows: [],
      ...createEmptyPluginBucket(),
    });
  },

  scanLocalExternalPlugins: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.scanLocalExternalPlugins !== 'function') {
      return { candidates: [], warnings: [] };
    }
    return client.scanLocalExternalPlugins(req);
  },

  inspectExternalPlugin: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.inspectExternalPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持外部插件探测');
    }
    return client.inspectExternalPlugin(req);
  },

  installExternalPlugin: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.installExternalPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持外部插件安装');
    }
    const res = await client.installExternalPlugin(req);
    void get()
      .refreshPlugins('', targetNodeKey)
      .catch(() => {
        commitNodeBucket(targetNodeKey, () => ({ lastError: '插件列表同步失败，请稍后刷新' }));
      });
    return res;
  },

  updateImportedPlugin: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.updateImportedPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持插件更新');
    }
    const res = await client.updateImportedPlugin(req);
    if (res.updated) {
      void get()
        .refreshPlugins('', targetNodeKey)
        .catch(() => {
          commitNodeBucket(targetNodeKey, () => ({ lastError: '插件列表同步失败，请稍后刷新' }));
        });
    }
    return res;
  },

  uninstallPlugin: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.uninstallPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持插件卸载');
    }
    const res = await client.uninstallPlugin(req);
    void get()
      .refreshPlugins('', targetNodeKey)
      .catch(() => {
        commitNodeBucket(targetNodeKey, () => ({ lastError: '插件列表同步失败，请稍后刷新' }));
      });
    return res;
  },

  refreshPendingApprovals: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.listPendingPluginApprovals !== 'function') {
      return;
    }
    const gen = (refreshApprovalsGenByNode.get(targetNodeKey) ?? 0) + 1;
    refreshApprovalsGenByNode.set(targetNodeKey, gen);
    try {
      const res = await client.listPendingPluginApprovals(req);
      if (refreshApprovalsGenByNode.get(targetNodeKey) !== gen) {
        return;
      }
      const incomingPending = res.approvals.filter((item) => item.state === 'pending');
      commitNodeBucket(targetNodeKey, (s) => {
        const incomingById = new Map(incomingPending.map((item) => [item.approvalId, item]));
        const merged = s.pendingApprovals
          .filter((item) => incomingById.has(item.approvalId))
          .map((item) => incomingById.get(item.approvalId) ?? item);
        const mergedIds = new Set(merged.map((item) => item.approvalId));
        for (const item of incomingPending) {
          if (!mergedIds.has(item.approvalId)) {
            merged.push(item);
          }
        }
        return { pendingApprovals: merged };
      });
    } catch {
      // 旧版守护进程或短暂网络波动时保持静默降级。
    }
  },

  resolvePluginApproval: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.resolvePluginApproval !== 'function') {
      return null;
    }
    const res = await client.resolvePluginApproval(req);
    commitNodeBucket(targetNodeKey, (s) => ({
      pendingApprovals: s.pendingApprovals.filter(
        (item) => item.approvalId !== req.approvalId,
      ),
    }));
    return res;
  },

  refreshPluginSlashCommands: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.listPluginSlashCommands !== 'function') {
      return;
    }
    const gen = (refreshSlashGenByNode.get(targetNodeKey) ?? 0) + 1;
    refreshSlashGenByNode.set(targetNodeKey, gen);
    try {
      const res = await client.listPluginSlashCommands(req);
      if (refreshSlashGenByNode.get(targetNodeKey) !== gen) {
        return;
      }
      commitNodeBucket(targetNodeKey, () => ({ slashCommands: [...res.commands] }));
    } catch {
      // 旧版守护进程暂未提供扩展命令目录时静默降级为空。
    }
  },

  invokePluginSlashCommand: async (req) => {
    const targetNodeKey = resolvePluginNodeKey();
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.invokePluginSlashCommand !== 'function') {
      return null;
    }
    const originSessionId = (req.sessionId || readActiveSessionIdFromBridge()).trim();
    const res = await client.invokePluginSlashCommand(req);
    if (res.ok && res.composeQuote) {
      commitNodeBucket(targetNodeKey, () => ({
        pendingComposeQuote: {
          text: res.composeQuote,
          sessionId: originSessionId,
        },
      }));
    }
    return res;
  },

  completePluginMention: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.completePluginMention !== 'function') {
      return { candidates: [] };
    }
    try {
      return await client.completePluginMention(req);
    } catch {
      return { candidates: [] };
    }
  },

  resolvePluginMention: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.resolvePluginMention !== 'function') {
      return null;
    }
    return client.resolvePluginMention(req);
  },

  suggestPluginCommitMessage: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.suggestPluginCommitMessage !== 'function') {
      return null;
    }
    return client.suggestPluginCommitMessage(req);
  },

  getPluginSecretStatus: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.getPluginSecretStatus !== 'function') {
      return { keys: [], unimplemented: true };
    }
    return client.getPluginSecretStatus(req);
  },

  setPluginSecrets: async (req) => {
    const client = getScopedPluginClient(resolvePluginNodeKey());
    if (typeof client.setPluginSecrets !== 'function') {
      throw new Error('当前连接的设备服务暂不支持扩展凭据配置');
    }
    return client.setPluginSecrets(req);
  },

  invalidateViewsForLocaleChange: () => {
    lastValidatedAtByViewKey.clear();
    sharedPluginViewCache.clear();
    sharedPluginDataSliceCache.clear();
    set((state) => {
      const nextNonces: Record<string, number> = { ...state.refreshNonceByPlugin };
      for (const plugin of state.plugins) {
        nextNonces[plugin.pluginId] = (nextNonces[plugin.pluginId] ?? 0) + 1;
      }
      const nextByNode: Record<string, PluginNodeBucket> = {};
      for (const [nid, bucket] of Object.entries(state.byNode)) {
        const nodeNonces = { ...bucket.refreshNonceByPlugin };
        for (const p of bucket.plugins) {
          nodeNonces[p.pluginId] = (nodeNonces[p.pluginId] ?? 0) + 1;
        }
        nextByNode[nid] = {
          ...bucket,
          views: {},
          revalidatingByViewKey: {},
          refreshNonceByPlugin: nodeNonces,
        };
      }
      return {
        views: {},
        revalidatingByViewKey: {},
        refreshNonceByPlugin: nextNonces,
        byNode: nextByNode,
      };
    });
  },
  };
});

registerOptimisticPluginSheetSink((pluginId, snapshot) => {
  usePluginStore.getState().setOptimisticPluginSheet(pluginId, snapshot);
});

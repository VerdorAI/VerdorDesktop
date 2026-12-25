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
  type PluginBoardStatusItemDto,
  type PluginBoardStatusTrackSourceDto,
  type PluginInfoDto,
  type QueryPluginDataResult,
} from '@shared/types/index';
import {
  applyPluginViewPatches,
  buildPluginDataSliceCacheKey,
  buildPluginViewCacheKey,
  canonicalizeSliceParamsJson,
  normalizePluginWorkspaceScope,
  parseStateJsonSafe,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
  type CachedPluginViewEntry,
} from '@/features/plugins/sdui/viewCache';
import { getVerdorClient } from '@/platform/runtime';
import { readActiveSessionIdFromBridge } from './activeSessionBridge';
import { useConnectionStore } from './connection.store';
import {
  registerOptimisticPluginSheetSink,
  useUiStore,
  type PluginRightSideSlot,
  type PluginTabId,
} from './ui.store';
import { dispatchPluginNoticeFrame, syncRightSideSlots } from './plugin/helpers';
import type {
  OptimisticPluginSheetSnapshot,
  PendingPluginComposeQuote,
  PluginNodeBucket,
  PluginStoreState,
  QueryPluginDataStoreInput,
} from './plugin/types';

// ==============================
// 导出类型重导出与会话键辅助
// ==============================

export type {
  OptimisticPluginSheetSnapshot,
  PendingPluginComposeQuote,
  PluginNodeBucket,
  PluginStoreState,
  QueryPluginDataStoreInput,
} from './plugin/types';
export type { PluginRightSideSlot };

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
  ...createEmptyPluginBucket(),

  refreshPlugins: async (workspaceRoot = '', nodeId) => {
    const targetNodeKey = resolvePluginNodeKey(nodeId);
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.listPlugins !== 'function') {
      commitNodeBucket(targetNodeKey, () => ({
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
        loading: false,
        lastError: null,
        unimplemented: Boolean(res.unimplemented),
      }));
      if (targetNodeKey === get().activeNodeId || get().activeNodeId === 'default') {
        syncRightSideSlots(plugins);
      }
      void get().refreshPluginSlashCommands({ workspaceRoot });
      void get().refreshPendingApprovals();
    } catch (err) {
      if (refreshPluginsGenByNode.get(targetNodeKey) !== gen) {
        return;
      }
      if (isPluginServiceUnimplemented(err)) {
        commitNodeBucket(targetNodeKey, () => ({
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

  loadBoardStatus: async (input, nodeId) => {
    const parsed = normalizeListPluginBoardStatusInput(input);
    const targetNodeKey = resolvePluginNodeKey(parsed.nodeId || nodeId);
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.listPluginBoardStatus !== 'function') {
      return [];
    }
    try {
      const requestArg = parsed.sessionId
        ? { workspaceRoot: parsed.workspaceRoot, sessionId: parsed.sessionId }
        : parsed.workspaceRoot;
      const items = await client.listPluginBoardStatus(requestArg);
      commitNodeBucket(targetNodeKey, (bucket) =>
        writeSessionBoardStatus(bucket, targetNodeKey, parsed.sessionId, items),
      );
      return items;
    } catch {
      // 若当前连接的守护进程未启用看板状态接口则静默降级忽略。
      return [];
    }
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
    const wsScope = normalizePluginWorkspaceScope(input.workspaceRoot);
    const canonicalParams = canonicalizeSliceParamsJson(input.paramsJson);
    const sliceKey = buildPluginDataSliceCacheKey({
      nodeKey: daemonId,
      workspaceScope: wsScope,
      pluginId: cleanPluginId,
      dataKey: cleanDataKey,
      paramsJson: canonicalParams,
    });

    const cached = sharedPluginDataSliceCache.get(sliceKey);
    if (!input.force && cached && sharedPluginDataSliceCache.isFresh(cached)) {
      return {
        notModified: true,
        etag: cached.etag,
        payloadJson: cached.payloadJson,
        staleAfterMs: cached.staleAfterMs,
      };
    }

    const runNetworkQuery = (): Promise<QueryPluginDataResult> =>
      sharedPluginDataSliceCache.getOrRunInFlight(sliceKey, async () => {
        const latestCached = sharedPluginDataSliceCache.get(sliceKey) ?? cached;
        if (latestCached) {
          commitNodeBucket(targetNodeKey, (b) => ({
            revalidatingByViewKey: { ...b.revalidatingByViewKey, [sliceKey]: true },
          }));
        }
        try {
          const knownEtag = !input.force
            ? (input.knownEtag?.trim() || latestCached?.etag || '')
            : '';
          const res = await queryDataFn.call(client, {
            pluginId: cleanPluginId,
            workspaceRoot: input.workspaceRoot?.trim() ?? '',
            sessionId: input.sessionId?.trim() ?? '',
            dataKey: cleanDataKey,
            paramsJson: canonicalParams,
            knownEtag,
            locale: input.locale?.trim() || useUiStore.getState().resolvedLocale,
          });

          if (res.notModified && latestCached) {
            const renewedStale =
              res.staleAfterMs > 0 ? res.staleAfterMs : latestCached.staleAfterMs;
            const renewed =
              sharedPluginDataSliceCache.touchFreshness(sliceKey, Date.now(), renewedStale) ??
              latestCached;
            return {
              notModified: true,
              etag: res.etag || renewed.etag,
              payloadJson: renewed.payloadJson,
              staleAfterMs: renewed.staleAfterMs,
            };
          }

          if (!res.errorReason && !res.unimplemented) {
            sharedPluginDataSliceCache.set({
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
            });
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
      });

    if (input.staleWhileRevalidate && !input.force && cached) {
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
    const updated = await client.setPluginTrust(params);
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
    cursor = '',
    pageSize = 30,
    force = false,
  }) => {
    const targetNodeKey = resolvePluginNodeKey();
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.getPluginView !== 'function') {
      return null;
    }
    const wsScope = normalizePluginWorkspaceScope(workspaceRoot);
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

    if (cached) {
      commitNodeBucket(targetNodeKey, (b) => ({
        revalidatingByViewKey: {
          ...b.revalidatingByViewKey,
          [key]: true,
          ...(wsScope === '__global__' && compatKey !== key ? { [compatKey]: true } : {}),
        },
      }));
    }

    try {
      const res = await client.getPluginView({
        pluginId,
        workspaceRoot,
        sessionId,
        viewId,
        knownLayoutHash: !force && cached ? cached.layoutHash : '',
        knownDataRev: !force && cached ? cached.dataRev : 0,
        slot,
        cursor,
        pageSize,
      });

      if (res.notModified && cached) {
        const normalizedCached: CachedPluginViewEntry =
          cached.key === key &&
          cached.daemonId === daemonId &&
          cached.nodeKey === daemonId &&
          cached.workspaceScope === wsScope
            ? cached
            : {
                ...cached,
                key,
                daemonId,
                nodeKey: daemonId,
                workspaceScope: wsScope,
              };
        if (!get().views[key] || (wsScope === '__global__' && !get().views[compatKey])) {
          commitNodeBucket(targetNodeKey, (b) => ({
            views: putViewWithCompatKeys(
              b.views,
              pluginId,
              viewId,
              slot,
              daemonId,
              workspaceRoot,
              normalizedCached,
            ),
          }));
        }
        return normalizedCached;
      }

      if (res.layoutUnchanged && cached) {
        let nextEntry: CachedPluginViewEntry = {
          ...cached,
          key,
          daemonId,
          nodeKey: daemonId,
          workspaceScope: wsScope,
        };
        if (res.document) {
          const mergedState = {
            ...cached.state,
            ...parseStateJsonSafe(res.document.stateJson),
          };
          nextEntry = {
            ...nextEntry,
            dataRev: res.document.dataRev || cached.dataRev,
            document: {
              ...cached.document,
              title: res.document.title || cached.document.title,
              subtitle: res.document.subtitle || cached.document.subtitle,
              dataRev: res.document.dataRev || cached.dataRev,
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
        }
        if (res.patches.length > 0) {
          nextEntry = applyPluginViewPatches(nextEntry, res.patches);
        }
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
        return nextEntry;
      }

      if (res.document) {
        const initialState = parseStateJsonSafe(res.document.stateJson);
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
          state: initialState,
          updatedAt: Date.now(),
        };
        if (res.patches.length > 0) {
          nextEntry = applyPluginViewPatches(nextEntry, res.patches);
        }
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
        return nextEntry;
      }

      return cached ?? null;
    } finally {
      if (cached) {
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
  },

  updateLocalViewState: (pluginId, viewId, slot, stateKey, value, workspaceRoot = '') => {
    const targetNodeKey = resolvePluginNodeKey();
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const wsScope = normalizePluginWorkspaceScope(workspaceRoot);
    const key = buildPluginViewCacheKey(pluginId, viewId, slot, daemonId, wsScope);
    const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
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
    actionId,
    payloadJson = '{}',
    cursor = '',
    pageSize = 30,
  }) => {
    const targetNodeKey = resolvePluginNodeKey();
    const daemonId = resolvePluginDaemonId(targetNodeKey);
    const client = getScopedPluginClient(targetNodeKey);
    if (typeof client.invokePluginAction !== 'function') {
      return null;
    }
    const originSessionId = (sessionId || readActiveSessionIdFromBridge()).trim();
    const wsScope = normalizePluginWorkspaceScope(workspaceRoot);
    const key = buildPluginViewCacheKey(pluginId, viewId, slot, daemonId, wsScope);
    const compatKey = buildPluginViewCacheKey(pluginId, viewId, slot);
    const existing =
      get().views[key] ??
      (wsScope === '__global__' ? get().views[compatKey] : undefined);
    const res = await client.invokePluginAction({
      pluginId,
      workspaceRoot,
      sessionId,
      viewId,
      actionId,
      payloadJson,
      stateJson: existing ? JSON.stringify(existing.state) : '{}',
      cursor,
      pageSize,
    });

    if (res.updatedDocument) {
      const nextState = parseStateJsonSafe(res.updatedDocument.stateJson);
      if (res.openSheet && slot === 'compact') {
        const sheetViewId = res.focusItemId || res.updatedDocument.viewId || viewId;
        const sheetKey = buildPluginViewCacheKey(
          pluginId,
          sheetViewId,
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
          viewId: sheetViewId,
          slot: 'sheet',
          layoutHash: res.updatedDocument.layoutHash,
          dataRev: res.updatedDocument.dataRev,
          document: res.updatedDocument,
          state: nextState,
          updatedAt: Date.now(),
        };
        sharedPluginViewCache.set(sheetEntry);
        commitNodeBucket(targetNodeKey, (b) => {
          let nextViews = putViewWithCompatKeys(
            b.views,
            pluginId,
            sheetViewId,
            'sheet',
            daemonId,
            workspaceRoot,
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
              workspaceRoot,
              compactWithSelection,
            );
          }
          return { views: nextViews };
        });
      } else {
        const isScopeMutation =
          actionId === 'select_repo' ||
          actionId === 'set_filter_state' ||
          actionId === 'bind_repo' ||
          actionId === 'unbind_repo' ||
          actionId === 'refresh';
        if (isScopeMutation) {
          sharedPluginDataSliceCache.invalidateByPlugin(pluginId, {
            nodeKey: daemonId,
            workspaceScope: wsScope,
          });
        }
        const targetSlot = isScopeMutation ? 'compact' : slot;
        const targetViewId = res.updatedDocument.viewId || viewId;
        const targetKey = buildPluginViewCacheKey(
          pluginId,
          targetViewId,
          targetSlot,
          daemonId,
          wsScope,
        );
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
          state: nextState,
          updatedAt: Date.now(),
        };
        sharedPluginViewCache.set(nextEntry);
        commitNodeBucket(targetNodeKey, (b) => ({
          views: putViewWithCompatKeys(
            b.views,
            pluginId,
            targetViewId,
            targetSlot,
            daemonId,
            workspaceRoot,
            nextEntry,
          ),
          refreshNonceByPlugin: isScopeMutation
            ? {
                ...b.refreshNonceByPlugin,
                [pluginId]: (b.refreshNonceByPlugin[pluginId] ?? 0) + 1,
              }
            : b.refreshNonceByPlugin,
        }));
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
    } else if (res.patches.length > 0 && existing) {
      const patched: CachedPluginViewEntry = {
        ...applyPluginViewPatches(existing, res.patches),
        key,
        daemonId,
        nodeKey: daemonId,
        workspaceScope: wsScope,
      };
      sharedPluginViewCache.set(patched);
      commitNodeBucket(targetNodeKey, (b) => ({
        views: putViewWithCompatKeys(
          b.views,
          pluginId,
          viewId,
          slot,
          daemonId,
          workspaceRoot,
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
    if (res.ok && res.navigateTarget) {
      useUiStore.getState().executePluginNavigateTarget(res.navigateTarget);
    }
    if (res.openSheet) {
      const tabId: PluginTabId = `plugin:${pluginId}`;
      useUiStore.getState().requestPluginSheetOpen(0, tabId, res.focusItemId || undefined);
    } else if (res.closeSheet) {
      useUiStore.getState().collapsePaneSheet(0);
    }

    return res;
  },

  handleNotice: (frame) => {
    const noticeNodeKey = resolvePluginNodeKey(frame.nodeId);
    const daemonId = resolvePluginDaemonId(noticeNodeKey);
    const isFocused =
      !frame.nodeId ||
      noticeNodeKey === get().activeNodeId ||
      get().activeNodeId === 'default';
    dispatchPluginNoticeFrame(frame, {
      daemonId,
      isFocusedNode: isFocused,
      getActiveSessionId: readActiveSessionIdFromBridge,
      refreshPlugins: get().refreshPlugins,
      loadBoardStatus: get().loadBoardStatus,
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
    sharedPluginDataSliceCache.invalidateByNode(resolvePluginDaemonId(clean));
    const wasActive = get().activeNodeId === clean;
    if (wasActive) {
      syncRightSideSlots([]);
    }
    set((prev) => {
      const nextByNode = { ...prev.byNode };
      delete nextByNode[clean];
      if (prev.activeNodeId === clean) {
        return {
          byNode: nextByNode,
          ...createEmptyPluginBucket(),
        };
      }
      return { byNode: nextByNode };
    });
  },

  reset: () => {
    refreshPluginsGenByNode.clear();
    refreshApprovalsGenByNode.clear();
    refreshSlashGenByNode.clear();
    sharedPluginDataSliceCache.clear();
    syncRightSideSlots([]);
    set({
      activeNodeId: 'default',
      byNode: {},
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

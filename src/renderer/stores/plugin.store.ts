/**
 * `[Renderer]` 插件清单治理、SDUI 声明式视图增量缓存与 UI Effect 协调状态库。
 *
 * @remarks
 * 本模块负责维护已安装插件元信息、工作区随仓插件信任审批、SDUI 视图缓存协商
 * （`knownLayoutHash` / `knownDataRev` 零重渲染复用）以及与 {@link useUiStore} 的右侧栏槽位联动。
 */

import { create } from 'zustand';
import {
  applyPluginViewPatches,
  buildPluginViewCacheKey,
  parseStateJsonSafe,
  sharedPluginViewCache,
  type CachedPluginViewEntry,
} from '@/features/plugins/sdui/viewCache';
import { getVerdorClient } from '@/platform/runtime';
import { readActiveSessionIdFromBridge } from './activeSessionBridge';
import { useConnectionStore } from './connection.store';
import { useUiStore, type PluginTabId } from './ui.store';
import { dispatchPluginNoticeFrame, syncRightSideSlots } from './plugin/helpers';
import type { PendingPluginComposeQuote, PluginStoreState } from './plugin/types';

// ==============================
// 导出类型重导出
// ==============================

export type { PendingPluginComposeQuote, PluginStoreState } from './plugin/types';

// ==============================
// 私有代次与节点守卫辅助
// ==============================

let refreshPluginsGen = 0;
let refreshApprovalsGen = 0;
let refreshSlashGen = 0;

function resolvePluginNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.activeNodeId || conn.connection.endpointAddress || 'default';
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
export const usePluginStore = create<PluginStoreState>((set, get) => ({
  plugins: [],
  pluginsEnabled: true,
  loading: false,
  lastError: null,
  unimplemented: false,
  boardStatusItems: [],
  views: {},
  refreshNonceByPlugin: {},
  pendingComposeQuote: null,
  pendingApprovals: [],
  slashCommands: [],

  refreshPlugins: async (workspaceRoot = '') => {
    const client = getVerdorClient();
    if (typeof client.listPlugins !== 'function') {
      set({ lastError: null, unimplemented: true, loading: false });
      return;
    }
    const gen = ++refreshPluginsGen;
    const expectedNodeKey = resolvePluginNodeKey();
    set({ loading: true, lastError: null });
    try {
      const res = await client.listPlugins({ workspaceRoot, includeDisabled: true });
      if (gen !== refreshPluginsGen || resolvePluginNodeKey() !== expectedNodeKey) {
        return;
      }
      const plugins = [...res.plugins];
      set({
        plugins,
        pluginsEnabled: res.pluginsEnabled,
        loading: false,
        lastError: null,
        unimplemented: Boolean(res.unimplemented),
      });
      syncRightSideSlots(plugins);
      void get().refreshPluginSlashCommands({ workspaceRoot });
      void get().refreshPendingApprovals();
    } catch (err) {
      if (gen !== refreshPluginsGen || resolvePluginNodeKey() !== expectedNodeKey) {
        return;
      }
      if (isPluginServiceUnimplemented(err)) {
        set({ loading: false, lastError: null, unimplemented: true });
      } else {
        set({
          loading: false,
          lastError: err instanceof Error ? err.message : String(err),
          unimplemented: false,
        });
      }
    }
  },

  refreshBoardStatus: async (workspaceRoot = '') => {
    const client = getVerdorClient();
    if (typeof client.listPluginBoardStatus !== 'function') {
      return;
    }
    try {
      const items = await client.listPluginBoardStatus(workspaceRoot);
      set({ boardStatusItems: items });
    } catch {
      // 若当前连接的守护进程未启用看板状态接口则静默降级忽略。
    }
  },

  setPluginTrust: async (params) => {
    const client = getVerdorClient();
    if (typeof client.setPluginTrust !== 'function') {
      return null;
    }
    const updated = await client.setPluginTrust(params);
    // BUG 0112：解耦写 ACK 与读模型刷新，写成功立即返回并解除操作锁，后台异步刷新列表。
    void get()
      .refreshPlugins(params.workspaceRoot ?? '')
      .catch(() => {
        set({ lastError: '插件列表同步失败，请稍后刷新' });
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
    const client = getVerdorClient();
    if (typeof client.getPluginView !== 'function') {
      return null;
    }
    const key = buildPluginViewCacheKey(pluginId, viewId, slot);
    const cached = get().views[key] ?? (await sharedPluginViewCache.get(key));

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
      // 命中 NOT_MODIFIED 时复用精确对象引用，避免触发关联订阅组件的冗余重渲染。
      if (!get().views[key]) {
        set((s) => ({ views: { ...s.views, [key]: cached } }));
      }
      return cached;
    }

    if (res.layoutUnchanged && cached) {
      let nextEntry: CachedPluginViewEntry = cached;
      if (res.document) {
        const mergedState = {
          ...cached.state,
          ...parseStateJsonSafe(res.document.stateJson),
        };
        nextEntry = {
          ...cached,
          dataRev: res.document.dataRev || cached.dataRev,
          document: {
            ...cached.document,
            title: res.document.title || cached.document.title,
            subtitle: res.document.subtitle || cached.document.subtitle,
            dataRev: res.document.dataRev || cached.dataRev,
            stateJson: JSON.stringify(mergedState),
          },
          state: mergedState,
          updatedAt: Date.now(),
        };
      }
      if (res.patches.length > 0) {
        nextEntry = applyPluginViewPatches(nextEntry, res.patches);
      }
      sharedPluginViewCache.set(nextEntry);
      set((s) => ({ views: { ...s.views, [key]: nextEntry } }));
      return nextEntry;
    }

    if (res.document) {
      const initialState = parseStateJsonSafe(res.document.stateJson);
      let nextEntry: CachedPluginViewEntry = {
        key,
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
      set((s) => ({ views: { ...s.views, [key]: nextEntry } }));
      return nextEntry;
    }

    return cached ?? null;
  },

  updateLocalViewState: (pluginId, viewId, slot, stateKey, value) => {
    const key = buildPluginViewCacheKey(pluginId, viewId, slot);
    const existing = get().views[key];
    if (!existing) return;
    const nextState = { ...existing.state, [stateKey]: value };
    const nextEntry: CachedPluginViewEntry = {
      ...existing,
      state: nextState,
      updatedAt: Date.now(),
    };
    sharedPluginViewCache.set(nextEntry);
    set((s) => ({ views: { ...s.views, [key]: nextEntry } }));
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
    const client = getVerdorClient();
    if (typeof client.invokePluginAction !== 'function') {
      return null;
    }
    const originSessionId = (sessionId || readActiveSessionIdFromBridge()).trim();
    const key = buildPluginViewCacheKey(pluginId, viewId, slot);
    const existing = get().views[key];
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
        const sheetKey = buildPluginViewCacheKey(pluginId, sheetViewId, 'sheet');
        const sheetEntry: CachedPluginViewEntry = {
          key: sheetKey,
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
        const updatedViews: Record<string, CachedPluginViewEntry> = { [sheetKey]: sheetEntry };
        if (existing && res.focusItemId) {
          const compactWithSelection: CachedPluginViewEntry = {
            ...existing,
            state: { ...existing.state, selectedItemId: res.focusItemId },
            updatedAt: Date.now(),
          };
          sharedPluginViewCache.set(compactWithSelection);
          updatedViews[key] = compactWithSelection;
        }
        set((s) => ({ views: { ...s.views, ...updatedViews } }));
      } else {
        const isScopeMutation =
          actionId === 'select_repo' ||
          actionId === 'set_filter_state' ||
          actionId === 'bind_repo' ||
          actionId === 'unbind_repo' ||
          actionId === 'refresh';
        const targetSlot = isScopeMutation ? 'compact' : slot;
        const targetViewId = res.updatedDocument.viewId || viewId;
        const targetKey = buildPluginViewCacheKey(pluginId, targetViewId, targetSlot);
        const nextEntry: CachedPluginViewEntry = {
          key: targetKey,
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
        set((s) => ({
          views: { ...s.views, [targetKey]: nextEntry },
          // 切仓、筛选或刷新时联动递增刷新计数，保证另一侧槽位（compact ↔ sheet）同步更新。
          refreshNonceByPlugin: isScopeMutation
            ? {
                ...s.refreshNonceByPlugin,
                [pluginId]: (s.refreshNonceByPlugin[pluginId] ?? 0) + 1,
              }
            : s.refreshNonceByPlugin,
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
      const patched = applyPluginViewPatches(existing, res.patches);
      sharedPluginViewCache.set(patched);
      set((s) => ({ views: { ...s.views, [key]: patched } }));
    }

    if (res.ok && res.composeQuote) {
      set({
        pendingComposeQuote: {
          text: res.composeQuote,
          sessionId: originSessionId,
        },
      });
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
    dispatchPluginNoticeFrame(frame, {
      refreshPlugins: get().refreshPlugins,
      updateState: (updater) => set(updater),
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

  reset: () => {
    refreshPluginsGen += 1;
    refreshApprovalsGen += 1;
    refreshSlashGen += 1;
    syncRightSideSlots([]);
    set({
      plugins: [],
      pluginsEnabled: true,
      loading: false,
      lastError: null,
      unimplemented: false,
      boardStatusItems: [],
      views: {},
      refreshNonceByPlugin: {},
      pendingComposeQuote: null,
      pendingApprovals: [],
      slashCommands: [],
    });
  },

  scanLocalExternalPlugins: async (req) => {
    const client = getVerdorClient();
    if (typeof client.scanLocalExternalPlugins !== 'function') {
      return { candidates: [], warnings: [] };
    }
    return client.scanLocalExternalPlugins(req);
  },

  inspectExternalPlugin: async (req) => {
    const client = getVerdorClient();
    if (typeof client.inspectExternalPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持外部插件探测');
    }
    return client.inspectExternalPlugin(req);
  },

  installExternalPlugin: async (req) => {
    const client = getVerdorClient();
    if (typeof client.installExternalPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持外部插件安装');
    }
    const res = await client.installExternalPlugin(req);
    void get()
      .refreshPlugins('')
      .catch(() => {
        set({ lastError: '插件列表同步失败，请稍后刷新' });
      });
    return res;
  },

  updateImportedPlugin: async (req) => {
    const client = getVerdorClient();
    if (typeof client.updateImportedPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持插件更新');
    }
    const res = await client.updateImportedPlugin(req);
    if (res.updated) {
      void get()
        .refreshPlugins('')
        .catch(() => {
          set({ lastError: '插件列表同步失败，请稍后刷新' });
        });
    }
    return res;
  },

  uninstallPlugin: async (req) => {
    const client = getVerdorClient();
    if (typeof client.uninstallPlugin !== 'function') {
      throw new Error('当前连接的设备服务暂不支持插件卸载');
    }
    const res = await client.uninstallPlugin(req);
    void get()
      .refreshPlugins('')
      .catch(() => {
        set({ lastError: '插件列表同步失败，请稍后刷新' });
      });
    return res;
  },

  refreshPendingApprovals: async (req) => {
    const client = getVerdorClient();
    if (typeof client.listPendingPluginApprovals !== 'function') {
      return;
    }
    const gen = ++refreshApprovalsGen;
    const expectedNodeKey = resolvePluginNodeKey();
    try {
      const res = await client.listPendingPluginApprovals(req);
      if (gen !== refreshApprovalsGen || resolvePluginNodeKey() !== expectedNodeKey) {
        return;
      }
      const incomingPending = res.approvals.filter((item) => item.state === 'pending');
      set((s) => {
        const incomingById = new Map(incomingPending.map((item) => [item.approvalId, item]));
        // 保留既有队列顺序（防止队首审批被跳换），并追加快照中新发现的待审项。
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
    const client = getVerdorClient();
    if (typeof client.resolvePluginApproval !== 'function') {
      return null;
    }
    const expectedNodeKey = resolvePluginNodeKey();
    const res = await client.resolvePluginApproval(req);
    if (resolvePluginNodeKey() === expectedNodeKey) {
      set((s) => ({
        pendingApprovals: s.pendingApprovals.filter(
          (item) => item.approvalId !== req.approvalId,
        ),
      }));
    }
    return res;
  },

  refreshPluginSlashCommands: async (req) => {
    const client = getVerdorClient();
    if (typeof client.listPluginSlashCommands !== 'function') {
      return;
    }
    const gen = ++refreshSlashGen;
    const expectedNodeKey = resolvePluginNodeKey();
    try {
      const res = await client.listPluginSlashCommands(req);
      if (gen !== refreshSlashGen || resolvePluginNodeKey() !== expectedNodeKey) {
        return;
      }
      set({ slashCommands: [...res.commands] });
    } catch {
      // 旧版守护进程暂未提供扩展命令目录时静默降级为空。
    }
  },

  invokePluginSlashCommand: async (req) => {
    const client = getVerdorClient();
    if (typeof client.invokePluginSlashCommand !== 'function') {
      return null;
    }
    const expectedNodeKey = resolvePluginNodeKey();
    const originSessionId = (req.sessionId || readActiveSessionIdFromBridge()).trim();
    const res = await client.invokePluginSlashCommand(req);
    if (res.ok && res.composeQuote && resolvePluginNodeKey() === expectedNodeKey) {
      set({
        pendingComposeQuote: {
          text: res.composeQuote,
          sessionId: originSessionId,
        },
      });
    }
    return res;
  },

  completePluginMention: async (req) => {
    const client = getVerdorClient();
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
    const client = getVerdorClient();
    if (typeof client.resolvePluginMention !== 'function') {
      return null;
    }
    return client.resolvePluginMention(req);
  },

  suggestPluginCommitMessage: async (req) => {
    const client = getVerdorClient();
    if (typeof client.suggestPluginCommitMessage !== 'function') {
      return null;
    }
    return client.suggestPluginCommitMessage(req);
  },

  getPluginSecretStatus: async (req) => {
    const client = getVerdorClient();
    if (typeof client.getPluginSecretStatus !== 'function') {
      return { keys: [], unimplemented: true };
    }
    return client.getPluginSecretStatus(req);
  },

  setPluginSecrets: async (req) => {
    const client = getVerdorClient();
    if (typeof client.setPluginSecrets !== 'function') {
      throw new Error('当前连接的设备服务暂不支持扩展凭据配置');
    }
    return client.setPluginSecrets(req);
  },

  invalidateViewsForLocaleChange: () => {
    sharedPluginViewCache.clear();
    set((state) => {
      const nextNonces: Record<string, number> = { ...state.refreshNonceByPlugin };
      for (const plugin of state.plugins) {
        nextNonces[plugin.pluginId] = (nextNonces[plugin.pluginId] ?? 0) + 1;
      }
      return {
        views: {},
        refreshNonceByPlugin: nextNonces,
      };
    });
  },
}));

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
import { getZephyrClient } from '@/platform/runtime';
import { useUiStore, type PluginTabId } from './ui.store';
import { dispatchPluginNoticeFrame, syncRightSideSlots } from './plugin/helpers';
import type { PluginStoreState } from './plugin/types';

// ==============================
// 导出类型重导出
// ==============================

export type { PluginStoreState } from './plugin/types';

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
  boardStatusItems: [],
  views: {},
  refreshNonceByPlugin: {},
  pendingComposeQuote: null,

  refreshPlugins: async (workspaceRoot = '') => {
    const client = getZephyrClient();
    if (typeof client.listPlugins !== 'function') {
      return;
    }
    set({ loading: true });
    try {
      const res = await client.listPlugins({ workspaceRoot, includeDisabled: true });
      const plugins = [...res.plugins];
      set({
        plugins,
        pluginsEnabled: res.pluginsEnabled,
        loading: false,
      });
      syncRightSideSlots(plugins);
    } catch {
      set({ loading: false });
    }
  },

  refreshBoardStatus: async (workspaceRoot = '') => {
    const client = getZephyrClient();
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
    const client = getZephyrClient();
    if (typeof client.setPluginTrust !== 'function') {
      return null;
    }
    const updated = await client.setPluginTrust(params);
    await get().refreshPlugins(params.workspaceRoot ?? '');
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
    const client = getZephyrClient();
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
    const client = getZephyrClient();
    if (typeof client.invokePluginAction !== 'function') {
      return null;
    }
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
      const nextEntry: CachedPluginViewEntry = {
        key,
        pluginId,
        viewId,
        slot,
        layoutHash: res.updatedDocument.layoutHash,
        dataRev: res.updatedDocument.dataRev,
        document: res.updatedDocument,
        state: nextState,
        updatedAt: Date.now(),
      };
      sharedPluginViewCache.set(nextEntry);
      set((s) => ({ views: { ...s.views, [key]: nextEntry } }));
    } else if (res.patches.length > 0 && existing) {
      const patched = applyPluginViewPatches(existing, res.patches);
      sharedPluginViewCache.set(patched);
      set((s) => ({ views: { ...s.views, [key]: patched } }));
    }

    if (res.composeQuote) {
      set({ pendingComposeQuote: res.composeQuote });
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

  setPendingComposeQuote: (quote) => set({ pendingComposeQuote: quote }),

  reset: () => {
    syncRightSideSlots([]);
    set({
      plugins: [],
      pluginsEnabled: true,
      loading: false,
      boardStatusItems: [],
      views: {},
      refreshNonceByPlugin: {},
      pendingComposeQuote: null,
    });
  },
}));

import { create } from 'zustand';
import type {
  InvokePluginActionResult,
  NoticeFrame__Output,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PluginViewPatchDto,
} from '@shared/types/index';
import { normalizePluginViewPatch } from '@shared/types/index';
import {
  applyPluginViewPatches,
  buildPluginViewCacheKey,
  parseStateJsonSafe,
  sharedPluginViewCache,
  type CachedPluginViewEntry,
} from '@/features/plugins/sdui/viewCache';
import { getZephyrClient } from '@/platform/runtime';
import { useUiStore, type PluginTabId } from './ui.store';

export interface PluginStoreState {
  plugins: PluginInfoDto[];
  pluginsEnabled: boolean;
  loading: boolean;
  boardStatusItems: PluginBoardStatusItemDto[];
  /** Keyed by `${pluginId}::${viewId}::${slot}` */
  views: Record<string, CachedPluginViewEntry>;
  /** Incremented per plugin when a `refresh_view` UI effect arrives. */
  refreshNonceByPlugin: Record<string, number>;
  /** Pending quote string injected from plugin actions/iframe to Left Side composer. */
  pendingComposeQuote: string | null;

  refreshPlugins: (workspaceRoot?: string) => Promise<void>;
  refreshBoardStatus: (workspaceRoot?: string) => Promise<void>;
  setPluginTrust: (params: {
    pluginId: string;
    workspaceRoot?: string;
    manifestHash?: string;
    trusted: boolean;
    enabled: boolean;
    grantedPermissions?: readonly string[];
  }) => Promise<PluginInfoDto | null>;
  loadPluginView: (params: {
    pluginId: string;
    workspaceRoot?: string;
    sessionId?: string;
    viewId?: string;
    slot?: 'compact' | 'sheet';
    cursor?: string;
    pageSize?: number;
    force?: boolean;
  }) => Promise<CachedPluginViewEntry | null>;
  updateLocalViewState: (
    pluginId: string,
    viewId: string,
    slot: 'compact' | 'sheet',
    key: string,
    value: unknown,
  ) => void;
  invokePluginAction: (params: {
    pluginId: string;
    workspaceRoot?: string;
    sessionId?: string;
    viewId?: string;
    slot?: 'compact' | 'sheet';
    actionId: string;
    payloadJson?: string;
    cursor?: string;
    pageSize?: number;
  }) => Promise<InvokePluginActionResult | null>;
  handleNotice: (frame: NoticeFrame__Output) => void;
  setPendingComposeQuote: (quote: string | null) => void;
  reset: () => void;
}

function syncRightSideSlots(plugins: readonly PluginInfoDto[]): void {
  const ui = useUiStore.getState();
  const nextRegistered = new Set<string>();

  for (const p of plugins) {
    const rs = p.rightSide;
    const providesRightSide = p.abilitiesProvides.includes('ui.right_side@v1');
    if (providesRightSide && rs?.register && p.enabled && p.trusted) {
      nextRegistered.add(p.pluginId);
      ui.registerRightSidePluginSlot({
        pluginId: p.pluginId,
        register: true,
        title: rs.title || p.displayName,
        description: p.description,
        icon: rs.icon,
        sheet: {
          enabled: rs.sheetEnabled,
          policy: rs.sheetPolicy,
          defaultWidthRatio: rs.defaultWidthRatio,
        },
      });
    } else if (providesRightSide && rs?.register && p.state === 'untrusted') {
      // Surface untrusted workspace plugins in Right Side with a trust-approval prompt card
      // while Daemon still strictly blocks execution until approved.
      nextRegistered.add(p.pluginId);
      ui.registerRightSidePluginSlot({
        pluginId: p.pluginId,
        register: true,
        title: `${rs.title || p.displayName} (待审批)`,
        description: p.lastError || '工作区随仓插件需确认哈希信任后方可加载',
        icon: rs.icon,
        sheet: { enabled: false, policy: 'locked-compact' },
      });
    }
  }

  for (const existing of Object.values(ui.rightSidePluginSlots)) {
    if (!nextRegistered.has(existing.pluginId)) {
      ui.unregisterRightSidePluginSlot(existing.pluginId);
    }
  }
}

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
      // Ignore quietly when daemon does not implement board status.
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
      // Zero rerender: reuse exact cached entry object if already in state.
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
    const f = frame as unknown as Record<string, unknown>;
    const payloadKind = f.payload;

    if (payloadKind === 'pluginStateChanged' && f.pluginStateChanged) {
      const notice = f.pluginStateChanged as Record<string, unknown>;
      const wsRoot = typeof notice.workspaceRoot === 'string' ? notice.workspaceRoot : '';
      void get().refreshPlugins(wsRoot);
      if (notice.reason && typeof notice.reason === 'string') {
        useUiStore.getState().pushToast(`插件 ${String(notice.pluginId ?? '')}: ${notice.reason}`, 'warning');
      }
      return;
    }

    if (payloadKind === 'pluginUiEffect' && f.pluginUiEffect) {
      const effect = f.pluginUiEffect as Record<string, unknown>;
      const pluginId = typeof effect.pluginId === 'string' ? effect.pluginId : '';
      if (!pluginId) return;
      const tabId: PluginTabId = `plugin:${pluginId}`;
      const ui = useUiStore.getState();

      if (effect.openTab) {
        ui.setRightOpen(true);
        ui.openPluginInPane(0, tabId);
      }
      if (effect.openSheet) {
        ui.setRightOpen(true);
        ui.requestPluginSheetOpen(
          0,
          tabId,
          typeof effect.focusItemId === 'string' ? effect.focusItemId : undefined,
        );
      } else if (effect.closeSheet) {
        ui.collapsePaneSheet(0);
      }
      if (effect.refreshView) {
        set((s) => ({
          refreshNonceByPlugin: {
            ...s.refreshNonceByPlugin,
            [pluginId]: (s.refreshNonceByPlugin[pluginId] ?? 0) + 1,
          },
        }));
      }
      if (typeof effect.toastMessage === 'string' && effect.toastMessage.trim()) {
        const level =
          effect.toastLevel === 'error' || effect.toastLevel === 'warning'
            ? effect.toastLevel
            : 'info';
        ui.pushToast(effect.toastMessage, level);
      }
      return;
    }

    if (payloadKind === 'pluginViewPatched' && f.pluginViewPatched) {
      const patched = f.pluginViewPatched as Record<string, unknown>;
      const pluginId = typeof patched.pluginId === 'string' ? patched.pluginId : '';
      const viewId = typeof patched.viewId === 'string' && patched.viewId ? patched.viewId : 'main';
      const rawPatches = Array.isArray(patched.patches) ? patched.patches : [];
      const patches: PluginViewPatchDto[] = rawPatches.map(normalizePluginViewPatch);
      if (!pluginId || patches.length === 0) return;

      set((s) => {
        const nextViews = { ...s.views };
        for (const slot of ['compact', 'sheet'] as const) {
          const key = buildPluginViewCacheKey(pluginId, viewId, slot);
          const existing = nextViews[key];
          if (existing) {
            const updated = applyPluginViewPatches(existing, patches);
            sharedPluginViewCache.set(updated);
            nextViews[key] = updated;
          }
        }
        return { views: nextViews };
      });
    }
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

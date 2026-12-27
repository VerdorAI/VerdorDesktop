/**
 * `[Renderer]` 插件独立窗口（`ui.window@v1` / `host.window@v1`）双运行时协调与纯 Web 浮动层状态机。
 *
 * @remarks
 * 承接 `design/0091` §工作方式.4–5：
 * - **Electron 桌面端（`canFloatWindow === true`）**：透传调用主进程原生 `PluginWindowManager` IPC，
 *   并在 `setPluginTrust` 启用声明 `autoOpenOnEnable: true` 蓝图的插件时自动协同打开窗口；
 * - **纯 Web SPA（`canFloatWindow === false`）**：在内存维护工作台顶层自由浮动多窗口表
 *   `webFloatingWindows`（严格遵循单插件 `<= 3` 含 `overlay <= 1`、全局 `panel <= 5` + `overlay <= 3` 配额、
 *   后台 `userInitiated === false` 自动弹窗抑制与 `reportPluginWindowState` 回执），驱动
 *   `PluginFloatingPanelLayer` 零落差承载。
 */

import type {
  ClosePluginWindowInput,
  ClosePluginWindowResult,
  DockPluginWindowInput,
  DockPluginWindowResult,
  ListPluginWindowsInput,
  ListPluginWindowsResult,
  OpenPluginWindowInput,
  OpenPluginWindowResult,
  PluginInfoDto,
  PluginOpenWindowInstanceDto,
  PluginWindowBlueprintDto,
  PluginWindowCommandEvent,
  PluginWindowPresetDto,
  PopOutPluginTabInput,
  PopOutPluginTabResult,
  SetPluginAutoPopupSuppressedInput,
  SetPluginAutoPopupSuppressedResult,
  ToggleAllPluginOverlaysResult,
  UpdatePluginWindowInput,
  UpdatePluginWindowResult,
} from '@shared/types/index';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '../connection.store';
import { useUiStore } from '../ui.store';
import type { PluginStoreState, WebFloatingPluginWindowState } from './types';

// ==============================
// 导出常量与纯辅助函数
// ==============================

const MAX_WINDOWS_PER_PLUGIN = 3;
const MAX_OVERLAYS_PER_PLUGIN = 1;
const MAX_GLOBAL_PANELS = 5;
const MAX_GLOBAL_OVERLAYS = 3;

const DEFAULT_PANEL_WIDTH = 520;
const DEFAULT_PANEL_HEIGHT = 600;
const MIN_PANEL_WIDTH = 280;
const MIN_PANEL_HEIGHT = 240;

const DEFAULT_OVERLAY_WIDTH = 128;
const DEFAULT_OVERLAY_HEIGHT = 136;
const MIN_OVERLAY_EDGE = 48;
const MAX_OVERLAY_EDGE = 420;

/** 构造 `(nodeId, pluginId, windowKey)` 运行期隔离键。 */
export function buildPluginWindowRuntimeKey(
  nodeId: string,
  pluginId: string,
  windowKey: string,
): string {
  return `${(nodeId || 'local').trim() || 'local'}::${pluginId.trim()}::${windowKey.trim()}`;
}

/** 判断指定插件是否在当前本机自动弹窗抑制名单中。 */
export function isPluginAutoPopupSuppressed(
  suppressedList: readonly string[],
  pluginId: string,
  daemonId?: string,
): boolean {
  const cleanPlugin = pluginId.trim();
  const cleanDaemon = (daemonId ?? '').trim();
  if (!cleanPlugin) return false;
  if (suppressedList.includes(cleanPlugin)) return true;
  if (cleanDaemon && suppressedList.includes(`${cleanDaemon}::${cleanPlugin}`)) {
    return true;
  }
  return false;
}

/** 将纯 Web 浮动窗口状态投影为统一 {@link PluginOpenWindowInstanceDto} 快照（供市场/命令面板/状态回执复用）。 */
export function projectWebFloatingToInstanceDto(
  win: WebFloatingPluginWindowState,
  overlaysHidden: boolean,
): PluginOpenWindowInstanceDto {
  const conn = useConnectionStore.getState();
  const dev = win.nodeId ? conn.devicesById[win.nodeId] : undefined;
  return {
    windowKey: win.windowKey,
    preset: win.preset,
    title: win.title,
    visible: win.preset === 'overlay' ? win.visible && !overlaysHidden : win.visible,
    focused: true,
    alwaysOnTop: win.alwaysOnTop,
    logicalWidth: Math.round(win.width),
    logicalHeight: Math.round(win.height),
    nodeId: win.nodeId,
    daemonId: win.daemonId,
    pluginId: win.pluginId,
    pluginDisplayName: win.pluginDisplayName,
    ...(dev?.alias?.trim() ? { deviceAlias: dev.alias.trim() } : {}),
    ...(dev?.colorToken ? { deviceColorToken: dev.colorToken } : {}),
    dockedEdge: win.dockedEdge,
    allowDockToRightSide: win.allowDockToRightSide,
  };
}

// ==============================
// 私有运行期判定与几何钳位辅助
// ==============================

function isNativeWindowHost(): boolean {
  try {
    const caps = getPlatformCapabilities();
    const client = getVerdorClient();
    return Boolean(caps.canFloatWindow && typeof client.openPluginWindow === 'function');
  } catch {
    return false;
  }
}

function resolveWindowNodeAndDaemon(
  explicitNodeId?: string,
  explicitDaemonId?: string,
): { readonly nodeId: string; readonly daemonId: string } {
  const conn = useConnectionStore.getState();
  const nodeId =
    (explicitNodeId ?? '').trim() ||
    conn.focusedNodeId ||
    conn.activeNodeId ||
    conn.connection.endpointAddress ||
    'local';
  const dev = conn.devicesById[nodeId];
  const daemonId =
    (explicitDaemonId ?? '').trim() ||
    dev?.daemonId?.trim() ||
    conn.connection.handshake?.daemonId?.trim() ||
    nodeId ||
    'local';
  return { nodeId, daemonId };
}

function findPluginInfoForNode(
  state: PluginStoreState,
  nodeId: string,
  pluginId: string,
): PluginInfoDto | undefined {
  const bucket = nodeId && state.byNode[nodeId] ? state.byNode[nodeId].plugins : state.plugins;
  return (
    bucket.find((p) => p.pluginId === pluginId) ??
    state.plugins.find((p) => p.pluginId === pluginId)
  );
}

function findMatchingBlueprint(
  plugin: PluginInfoDto | undefined,
  windowKey: string,
  blueprintKey?: string,
  explicit?: PluginWindowBlueprintDto,
): PluginWindowBlueprintDto | undefined {
  if (explicit) return explicit;
  const list = plugin?.windows ?? [];
  if (list.length === 0) return undefined;
  const cleanBp = (blueprintKey ?? '').trim();
  if (cleanBp) {
    const byBp = list.find((item) => item.windowKey === cleanBp);
    if (byBp) return byBp;
  }
  return list.find((item) => item.windowKey === windowKey) ?? list[0];
}

function clampWebWindowDimensions(
  preset: PluginWindowPresetDto,
  width: number | undefined,
  height: number | undefined,
): { readonly width: number; readonly height: number } {
  const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
  if (preset === 'overlay') {
    const w = Math.max(
      MIN_OVERLAY_EDGE,
      Math.min(MAX_OVERLAY_EDGE, Math.round(width ?? DEFAULT_OVERLAY_WIDTH)),
    );
    const h = Math.max(
      MIN_OVERLAY_EDGE,
      Math.min(MAX_OVERLAY_EDGE, Math.round(height ?? DEFAULT_OVERLAY_HEIGHT)),
    );
    return { width: w, height: h };
  }
  const maxW = Math.max(MIN_PANEL_WIDTH, Math.round(vw * 0.85));
  const maxH = Math.max(MIN_PANEL_HEIGHT, Math.round(vh * 0.85));
  const w = Math.max(MIN_PANEL_WIDTH, Math.min(maxW, Math.round(width ?? DEFAULT_PANEL_WIDTH)));
  const h = Math.max(MIN_PANEL_HEIGHT, Math.min(maxH, Math.round(height ?? DEFAULT_PANEL_HEIGHT)));
  return { width: w, height: h };
}

function computeInitialWebPosition(
  preset: PluginWindowPresetDto,
  width: number,
  height: number,
  existingCount: number,
): { readonly x: number; readonly y: number; readonly dockedEdge: 'left' | 'right' | null } {
  const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
  const offset = (existingCount % 6) * 28;
  if (preset === 'overlay') {
    return {
      x: Math.max(16, vw - width - 24 - offset),
      y: Math.max(64, vh - height - 24 - offset),
      dockedEdge: 'right',
    };
  }
  const x = Math.max(16, Math.min(vw - width - 16, Math.round((vw - width) / 2) + offset));
  const y = Math.max(56, Math.min(vh - height - 16, Math.round((vh - height) / 2) + offset));
  return { x, y, dockedEdge: null };
}

function reportWebPluginWindowsToDaemon(
  nodeId: string,
  pluginId: string,
  workspaceRoot: string,
  windows: readonly WebFloatingPluginWindowState[],
  overlaysHidden: boolean,
): void {
  try {
    const baseClient = getVerdorClient();
    const client =
      nodeId && nodeId !== 'default' && nodeId !== 'local' && typeof baseClient.forNode === 'function'
        ? baseClient.forNode(nodeId)
        : baseClient;
    if (typeof client.reportPluginWindowState !== 'function') return;
    const snapshots = windows
      .filter((w) => w.nodeId === nodeId && w.pluginId === pluginId)
      .map((w) => projectWebFloatingToInstanceDto(w, overlaysHidden));
    void client
      .reportPluginWindowState({
        nodeId,
        pluginId,
        workspaceRoot,
        windows: snapshots,
      })
      .catch(() => {});
  } catch {
    // 忽略连接未就绪或旧版守护进程未实现回执接口时的异常
  }
}

// ==============================
// 导出 Store 动作工厂与启用联动
// ==============================

type StoreSet = (
  updater:
    | Partial<PluginStoreState>
    | ((prev: PluginStoreState) => Partial<PluginStoreState> | PluginStoreState),
) => void;
type StoreGet = () => PluginStoreState;

/**
 * 构造挂载于 `usePluginStore` 的独立窗口控制动作集合（同时支持 Electron 原生多窗与 Web 浮动层）。
 */
export function createPluginWindowStoreActions(set: StoreSet, get: StoreGet) {
  let nextWebZOrder = 1;

  const syncWebInstancesProjection = (
    webWindows: readonly WebFloatingPluginWindowState[],
    overlaysHidden: boolean,
  ): PluginOpenWindowInstanceDto[] =>
    webWindows.map((w) => projectWebFloatingToInstanceDto(w, overlaysHidden));

  const openWebWindowInternal = (
    input: OpenPluginWindowInput,
  ): OpenPluginWindowResult => {
    const state = get();
    const { nodeId, daemonId } = resolveWindowNodeAndDaemon(input.nodeId, input.daemonId);
    const pluginId = input.pluginId.trim();
    const windowKey = (input.windowKey || 'main').trim() || 'main';
    if (!pluginId) {
      return { ok: false, errorReason: 'INVALID_ARGUMENT' };
    }

    const plugin = findPluginInfoForNode(state, nodeId, pluginId);
    const blueprint = findMatchingBlueprint(plugin, windowKey, input.blueprintKey, input.blueprint);
    const preset: PluginWindowPresetDto =
      input.preset ?? blueprint?.preset ?? 'panel';

    // 非手势后台自动弹窗遵守本机抑制名单
    if (
      input.userInitiated === false &&
      isPluginAutoPopupSuppressed(state.suppressedAutoPopupPlugins, pluginId, daemonId)
    ) {
      return { ok: false, suppressed: true, errorReason: 'PLUGIN_WINDOW_AUTO_POPUP_SUPPRESSED' };
    }

    const runtimeKey = buildPluginWindowRuntimeKey(nodeId, pluginId, windowKey);
    const existing = state.webFloatingWindows.find((w) => w.runtimeKey === runtimeKey);
    const zOrder = ++nextWebZOrder;

    if (existing) {
      const dims =
        input.width !== undefined || input.height !== undefined
          ? clampWebWindowDimensions(
              existing.preset,
              input.width ?? existing.width,
              input.height ?? existing.height,
            )
          : { width: existing.width, height: existing.height };
      const updatedWin: WebFloatingPluginWindowState = {
        ...existing,
        title: input.title?.trim() || existing.title,
        viewId: input.viewId?.trim() || existing.viewId,
        entry: input.entry?.trim() || existing.entry,
        workspaceRoot: input.workspaceRoot ?? existing.workspaceRoot,
        sessionId: input.sessionId ?? existing.sessionId,
        initialState: input.initialState ?? existing.initialState,
        width: dims.width,
        height: dims.height,
        alwaysOnTop: input.alwaysOnTop ?? existing.alwaysOnTop,
        visible: true,
        zOrder,
      };
      const nextList = state.webFloatingWindows.map((w) =>
        w.runtimeKey === runtimeKey ? updatedWin : w,
      );
      const nextOverlaysHidden =
        updatedWin.preset === 'overlay' && input.userInitiated !== false
          ? false
          : state.pluginOverlaysHidden;
      const projected = syncWebInstancesProjection(nextList, nextOverlaysHidden);
      set({
        webFloatingWindows: nextList,
        pluginOverlaysHidden: nextOverlaysHidden,
        openPluginWindows: projected,
      });
      reportWebPluginWindowsToDaemon(
        nodeId,
        pluginId,
        updatedWin.workspaceRoot,
        nextList,
        nextOverlaysHidden,
      );
      return {
        ok: true,
        window: projectWebFloatingToInstanceDto(updatedWin, nextOverlaysHidden),
      };
    }

    // 并发配额检验：单 (nodeId, pluginId) <= 3（含 overlay <= 1），全局 panel <= 5 + overlay <= 3
    const samePlugin = state.webFloatingWindows.filter(
      (w) => w.nodeId === nodeId && w.pluginId === pluginId,
    );
    if (samePlugin.length >= MAX_WINDOWS_PER_PLUGIN) {
      return { ok: false, errorReason: 'PLUGIN_WINDOW_QUOTA_EXCEEDED' };
    }
    if (
      preset === 'overlay' &&
      samePlugin.filter((w) => w.preset === 'overlay').length >= MAX_OVERLAYS_PER_PLUGIN
    ) {
      return { ok: false, errorReason: 'PLUGIN_WINDOW_QUOTA_EXCEEDED' };
    }
    const globalPresetCount = state.webFloatingWindows.filter((w) => w.preset === preset).length;
    if (
      (preset === 'panel' && globalPresetCount >= MAX_GLOBAL_PANELS) ||
      (preset === 'overlay' && globalPresetCount >= MAX_GLOBAL_OVERLAYS)
    ) {
      return { ok: false, errorReason: 'PLUGIN_WINDOW_QUOTA_EXCEEDED' };
    }

    const dims = clampWebWindowDimensions(
      preset,
      input.width ?? blueprint?.defaultWidth,
      input.height ?? blueprint?.defaultHeight,
    );
    const pos = computeInitialWebPosition(
      preset,
      dims.width,
      dims.height,
      state.webFloatingWindows.filter((w) => w.preset === preset).length,
    );
    const uiMode =
      input.uiMode ??
      (blueprint?.web?.mode === 'declarative'
        ? 'declarative'
        : blueprint?.uiMode ?? 'declarative');
    const created: WebFloatingPluginWindowState = {
      runtimeKey,
      nodeId,
      daemonId,
      pluginId,
      pluginDisplayName:
        input.pluginDisplayName?.trim() || plugin?.displayName || pluginId,
      pluginIcon: input.pluginIcon?.trim() || blueprint?.icon || plugin?.rightSide?.icon || '',
      windowKey,
      preset,
      uiMode,
      chromeMode: input.chromeMode ?? blueprint?.chromeMode ?? 'standard',
      title: input.title?.trim() || blueprint?.title || plugin?.displayName || pluginId,
      viewId:
        input.viewId?.trim() ||
        blueprint?.web?.viewId?.trim() ||
        blueprint?.viewId?.trim() ||
        'main',
      entry: input.entry?.trim() || blueprint?.entry?.trim() || './ui/index.html',
      workspaceRoot: input.workspaceRoot ?? plugin?.workspaceRoot ?? '',
      sessionId: input.sessionId ?? '',
      initialState: input.initialState,
      x: pos.x,
      y: pos.y,
      width: dims.width,
      height: dims.height,
      zOrder,
      visible: true,
      alwaysOnTop: input.alwaysOnTop ?? blueprint?.alwaysOnTop ?? (preset === 'overlay'),
      resizable: input.resizable ?? blueprint?.resizable ?? (preset === 'panel'),
      dockedEdge: pos.dockedEdge,
      allowDockToRightSide:
        input.allowDockToRightSide ??
        Boolean(
          preset === 'panel' &&
            plugin?.abilitiesProvides.includes('ui.right_side@v1') &&
            plugin?.rightSide?.register,
        ),
    };
    const nextList = [...state.webFloatingWindows, created];
    const nextOverlaysHidden =
      created.preset === 'overlay' && input.userInitiated !== false
        ? false
        : state.pluginOverlaysHidden;
    const projected = syncWebInstancesProjection(nextList, nextOverlaysHidden);
    set({
      webFloatingWindows: nextList,
      pluginOverlaysHidden: nextOverlaysHidden,
      openPluginWindows: projected,
    });
    reportWebPluginWindowsToDaemon(
      nodeId,
      pluginId,
      created.workspaceRoot,
      nextList,
      nextOverlaysHidden,
    );
    return {
      ok: true,
      window: projectWebFloatingToInstanceDto(created, nextOverlaysHidden),
    };
  };

  return {
    syncPluginWindowsSnapshot: (snapshot: {
      readonly windows: readonly PluginOpenWindowInstanceDto[];
      readonly overlaysHidden: boolean;
    }) => {
      set({
        openPluginWindows: [...snapshot.windows],
        pluginOverlaysHidden: Boolean(snapshot.overlaysHidden),
      });
    },

    setSuppressedAutoPopupPlugins: (keys: readonly string[]) => {
      set({ suppressedAutoPopupPlugins: [...keys] });
    },

    refreshPluginWindows: async (
      filter?: ListPluginWindowsInput,
    ): Promise<ListPluginWindowsResult> => {
      if (!isNativeWindowHost()) {
        const state = get();
        const filtered = state.openPluginWindows.filter((item) => {
          if (filter?.nodeId && item.nodeId !== filter.nodeId) return false;
          if (filter?.pluginId && item.pluginId !== filter.pluginId) return false;
          if (filter?.preset && item.preset !== filter.preset) return false;
          return true;
        });
        return { windows: filtered, overlaysHidden: state.pluginOverlaysHidden };
      }
      try {
        const res = await getVerdorClient().listPluginWindows?.(filter);
        if (res && !filter?.nodeId && !filter?.pluginId && !filter?.preset) {
          set({
            openPluginWindows: [...res.windows],
            pluginOverlaysHidden: Boolean(res.overlaysHidden),
          });
        }
        return res ?? { windows: [], overlaysHidden: false };
      } catch {
        return { windows: get().openPluginWindows, overlaysHidden: get().pluginOverlaysHidden };
      }
    },

    openPluginWindow: async (input: OpenPluginWindowInput): Promise<OpenPluginWindowResult> => {
      if (isNativeWindowHost()) {
        const { nodeId, daemonId } = resolveWindowNodeAndDaemon(input.nodeId, input.daemonId);
        const plugin = findPluginInfoForNode(get(), nodeId, input.pluginId);
        const blueprint = findMatchingBlueprint(
          plugin,
          input.windowKey,
          input.blueprintKey,
          input.blueprint,
        );
        const res = await getVerdorClient().openPluginWindow!({
          ...input,
          nodeId,
          daemonId,
          pluginDisplayName: input.pluginDisplayName || plugin?.displayName || input.pluginId,
          pluginIcon: input.pluginIcon || blueprint?.icon || plugin?.rightSide?.icon || '',
          ...(blueprint ? { blueprint } : {}),
          grantedPermissions: input.grantedPermissions ?? plugin?.grantedPermissions,
        });
        if (res.ok) {
          void get().refreshPluginWindows();
        }
        return res;
      }
      return openWebWindowInternal(input);
    },

    updatePluginWindow: async (
      input: UpdatePluginWindowInput,
    ): Promise<UpdatePluginWindowResult> => {
      if (isNativeWindowHost()) {
        const { nodeId } = resolveWindowNodeAndDaemon(input.nodeId);
        const res = await getVerdorClient().updatePluginWindow!({ ...input, nodeId });
        if (res.ok) {
          void get().refreshPluginWindows();
        }
        return res;
      }
      const state = get();
      const { nodeId } = resolveWindowNodeAndDaemon(input.nodeId);
      const runtimeKey = buildPluginWindowRuntimeKey(nodeId, input.pluginId, input.windowKey);
      const target = state.webFloatingWindows.find((w) => w.runtimeKey === runtimeKey);
      if (!target) {
        return { ok: false, errorReason: 'NOT_FOUND' };
      }
      const dims =
        input.width !== undefined || input.height !== undefined
          ? clampWebWindowDimensions(
              target.preset,
              input.width ?? target.width,
              input.height ?? target.height,
            )
          : { width: target.width, height: target.height };
      const updated: WebFloatingPluginWindowState = {
        ...target,
        title: input.title !== undefined ? input.title : target.title,
        width: dims.width,
        height: dims.height,
        alwaysOnTop: input.alwaysOnTop !== undefined ? input.alwaysOnTop : target.alwaysOnTop,
        visible: input.visible !== undefined ? input.visible : target.visible,
      };
      const nextList = state.webFloatingWindows.map((w) =>
        w.runtimeKey === runtimeKey ? updated : w,
      );
      set({
        webFloatingWindows: nextList,
        openPluginWindows: syncWebInstancesProjection(nextList, state.pluginOverlaysHidden),
      });
      if (input.refreshView) {
        set((prev) => ({
          refreshNonceByPlugin: {
            ...prev.refreshNonceByPlugin,
            [input.pluginId]: (prev.refreshNonceByPlugin[input.pluginId] ?? 0) + 1,
          },
        }));
      }
      reportWebPluginWindowsToDaemon(
        nodeId,
        input.pluginId,
        updated.workspaceRoot,
        nextList,
        state.pluginOverlaysHidden,
      );
      return {
        ok: true,
        window: projectWebFloatingToInstanceDto(updated, state.pluginOverlaysHidden),
      };
    },

    closePluginWindow: async (
      input?: ClosePluginWindowInput,
    ): Promise<ClosePluginWindowResult> => {
      if (isNativeWindowHost()) {
        const res = await getVerdorClient().closePluginWindow!(input);
        void get().refreshPluginWindows();
        return res;
      }
      const state = get();
      const removed: WebFloatingPluginWindowState[] = [];
      const kept: WebFloatingPluginWindowState[] = [];
      for (const win of state.webFloatingWindows) {
        const matchNode = !input?.nodeId || win.nodeId === input.nodeId;
        const matchPlugin = !input?.pluginId || win.pluginId === input.pluginId;
        const matchKey = !input?.windowKey || win.windowKey === input.windowKey;
        if (matchNode && matchPlugin && matchKey) {
          removed.push(win);
        } else {
          kept.push(win);
        }
      }
      if (removed.length > 0) {
        set({
          webFloatingWindows: kept,
          openPluginWindows: syncWebInstancesProjection(kept, state.pluginOverlaysHidden),
        });
        const touchedPairs = new Set<string>();
        for (const win of removed) {
          const pairKey = `${win.nodeId}::${win.pluginId}`;
          if (touchedPairs.has(pairKey)) continue;
          touchedPairs.add(pairKey);
          reportWebPluginWindowsToDaemon(
            win.nodeId,
            win.pluginId,
            win.workspaceRoot,
            kept,
            state.pluginOverlaysHidden,
          );
        }
      }
      return { ok: true, closedCount: removed.length };
    },

    popOutPluginTab: async (input: PopOutPluginTabInput): Promise<PopOutPluginTabResult> => {
      const { nodeId, daemonId } = resolveWindowNodeAndDaemon(input.nodeId, input.daemonId);
      const plugin = findPluginInfoForNode(get(), nodeId, input.pluginId);
      const panelBlueprint =
        input.blueprint ??
        plugin?.windows?.find((b) => b.preset === 'panel' && b.allowPopOutFromTab) ??
        plugin?.windows?.find((b) => b.preset === 'panel');
      const windowKey = (input.windowKey || panelBlueprint?.windowKey || 'panel').trim() || 'panel';

      if (isNativeWindowHost() && typeof getVerdorClient().popOutPluginTab === 'function') {
        const res = await getVerdorClient().popOutPluginTab!({
          ...input,
          nodeId,
          daemonId,
          windowKey,
          pluginDisplayName: input.pluginDisplayName || plugin?.displayName || input.pluginId,
          pluginIcon: input.pluginIcon || panelBlueprint?.icon || plugin?.rightSide?.icon || '',
          ...(panelBlueprint ? { blueprint: panelBlueprint } : {}),
          grantedPermissions: input.grantedPermissions ?? plugin?.grantedPermissions,
        });
        if (res.ok) {
          void get().refreshPluginWindows();
        }
        return res;
      }
      const opened = openWebWindowInternal({
        nodeId,
        daemonId,
        pluginId: input.pluginId,
        pluginDisplayName: input.pluginDisplayName || plugin?.displayName || input.pluginId,
        pluginIcon: input.pluginIcon || panelBlueprint?.icon || plugin?.rightSide?.icon || '',
        workspaceRoot: input.workspaceRoot ?? plugin?.workspaceRoot ?? '',
        sessionId: input.sessionId ?? '',
        windowKey,
        blueprint: panelBlueprint,
        preset: 'panel',
        uiMode: input.uiMode ?? panelBlueprint?.uiMode ?? plugin?.rightSide?.uiMode ?? 'declarative',
        title: input.title || panelBlueprint?.title || plugin?.rightSide?.title || plugin?.displayName,
        viewId: input.viewId || panelBlueprint?.viewId || 'main',
        entry: input.entry || panelBlueprint?.entry || plugin?.rightSide?.entry || './ui/index.html',
        initialState: input.initialState,
        userInitiated: true,
        allowDockToRightSide: true,
      });
      return opened;
    },

    dockPluginWindow: async (input: DockPluginWindowInput): Promise<DockPluginWindowResult> => {
      const { nodeId } = resolveWindowNodeAndDaemon(input.nodeId);
      if (isNativeWindowHost() && typeof getVerdorClient().dockPluginWindow === 'function') {
        const res = await getVerdorClient().dockPluginWindow!({ ...input, nodeId });
        void get().refreshPluginWindows();
        return res;
      }
      const state = get();
      const runtimeKey = buildPluginWindowRuntimeKey(nodeId, input.pluginId, input.windowKey);
      const existing = state.webFloatingWindows.find((w) => w.runtimeKey === runtimeKey);
      const viewId = existing?.viewId || 'main';
      if (existing) {
        await get().closePluginWindow({
          nodeId,
          pluginId: input.pluginId,
          windowKey: input.windowKey,
        });
      }
      const ui = useUiStore.getState();
      ui.setRightOpen(true);
      ui.openPluginInPane(0, `plugin:${input.pluginId}`, { viewId });
      return {
        ok: true,
        pluginId: input.pluginId,
        windowKey: input.windowKey,
        viewId,
      };
    },

    toggleAllPluginOverlays: async (hidden?: boolean): Promise<ToggleAllPluginOverlaysResult> => {
      const client = getVerdorClient();
      if (typeof client.toggleAllPluginOverlays === 'function') {
        const res = await client.toggleAllPluginOverlays(
          hidden === undefined ? undefined : { hidden },
        );
        set((prev) => ({
          pluginOverlaysHidden: res.overlaysHidden,
          openPluginWindows: isNativeWindowHost()
            ? prev.openPluginWindows
            : syncWebInstancesProjection(prev.webFloatingWindows, res.overlaysHidden),
        }));
        if (isNativeWindowHost()) {
          void get().refreshPluginWindows();
        }
        return {
          overlaysHidden: res.overlaysHidden,
          affectedCount: isNativeWindowHost()
            ? res.affectedCount
            : get().webFloatingWindows.filter((w) => w.preset === 'overlay').length,
        };
      }
      const nextHidden = typeof hidden === 'boolean' ? hidden : !get().pluginOverlaysHidden;
      set((prev) => ({
        pluginOverlaysHidden: nextHidden,
        openPluginWindows: syncWebInstancesProjection(prev.webFloatingWindows, nextHidden),
      }));
      return {
        overlaysHidden: nextHidden,
        affectedCount: get().webFloatingWindows.filter((w) => w.preset === 'overlay').length,
      };
    },

    setPluginAutoPopupSuppressed: async (
      input: SetPluginAutoPopupSuppressedInput,
    ): Promise<SetPluginAutoPopupSuppressedResult> => {
      const { nodeId, daemonId } = resolveWindowNodeAndDaemon(input.nodeId, input.daemonId);
      const client = getVerdorClient();
      if (typeof client.setPluginAutoPopupSuppressed === 'function') {
        const res = await client.setPluginAutoPopupSuppressed({
          ...input,
          nodeId,
          daemonId,
        });
        if (res.ok) {
          set({ suppressedAutoPopupPlugins: [...res.suppressedAutoPopupPlugins] });
        }
        return res;
      }
      const key = `${daemonId}::${input.pluginId.trim()}`;
      const next = new Set(get().suppressedAutoPopupPlugins);
      if (input.suppressed) {
        next.add(key);
      } else {
        next.delete(key);
        next.delete(input.pluginId.trim());
      }
      const list = Array.from(next);
      set({ suppressedAutoPopupPlugins: list });
      return { ok: true, suppressed: input.suppressed, suppressedAutoPopupPlugins: list };
    },

    handlePluginWindowCommand: async (event: PluginWindowCommandEvent): Promise<void> => {
      // Electron 桌面端由主进程 PluginWindowManager 直接消费 NoticeFrame #37，渲染层仅在 Web SPA 接管。
      if (isNativeWindowHost()) {
        return;
      }
      if (event.op === 'close') {
        await get().closePluginWindow({
          nodeId: event.nodeId,
          pluginId: event.pluginId,
          windowKey: event.windowKey,
        });
        return;
      }
      if (event.op === 'update') {
        await get().updatePluginWindow({
          nodeId: event.nodeId,
          pluginId: event.pluginId,
          windowKey: event.windowKey,
          ...(event.title ? { title: event.title } : {}),
          ...(event.preferredWidth > 0 ? { width: event.preferredWidth } : {}),
          ...(event.preferredHeight > 0 ? { height: event.preferredHeight } : {}),
          ...(event.alwaysOnTop !== undefined ? { alwaysOnTop: event.alwaysOnTop } : {}),
          ...(event.visible !== undefined ? { visible: event.visible } : {}),
          ...(event.summary !== undefined ? { summary: event.summary } : {}),
          refreshView: event.refreshView,
        });
        return;
      }
      let initialState: Record<string, unknown> | undefined;
      if (event.stateJson?.trim()) {
        try {
          const parsed = JSON.parse(event.stateJson);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            initialState = parsed as Record<string, unknown>;
          }
        } catch {
          // 忽略畸形 JSON
        }
      }
      await get().openPluginWindow({
        nodeId: event.nodeId,
        pluginId: event.pluginId,
        workspaceRoot: event.workspaceRoot,
        sessionId: event.sessionId,
        windowKey: event.windowKey,
        blueprintKey: event.blueprintKey || undefined,
        preset: event.preset,
        title: event.title || undefined,
        viewId: event.viewId || undefined,
        entry: event.entry || undefined,
        initialState,
        width: event.preferredWidth > 0 ? event.preferredWidth : undefined,
        height: event.preferredHeight > 0 ? event.preferredHeight : undefined,
        alwaysOnTop: event.alwaysOnTop,
        resizable: event.resizable,
        userInitiated: event.userInitiated,
      });
    },

    bringWebFloatingWindowToFront: (runtimeKey: string) => {
      const zOrder = ++nextWebZOrder;
      set((prev) => ({
        webFloatingWindows: prev.webFloatingWindows.map((w) =>
          w.runtimeKey === runtimeKey ? { ...w, zOrder } : w,
        ),
      }));
    },

    updateWebFloatingWindowRect: (
      runtimeKey: string,
      patch: {
        readonly x?: number;
        readonly y?: number;
        readonly width?: number;
        readonly height?: number;
        readonly dockedEdge?: 'left' | 'right' | null;
      },
    ) => {
      set((prev) => {
        let changed = false;
        const nextList = prev.webFloatingWindows.map((w) => {
          if (w.runtimeKey !== runtimeKey) return w;
          changed = true;
          const dims =
            patch.width !== undefined || patch.height !== undefined
              ? clampWebWindowDimensions(w.preset, patch.width ?? w.width, patch.height ?? w.height)
              : { width: w.width, height: w.height };
          return {
            ...w,
            x: patch.x !== undefined ? Math.round(patch.x) : w.x,
            y: patch.y !== undefined ? Math.round(patch.y) : w.y,
            width: dims.width,
            height: dims.height,
            dockedEdge: patch.dockedEdge !== undefined ? patch.dockedEdge : w.dockedEdge,
          };
        });
        if (!changed) return prev;
        return {
          webFloatingWindows: nextList,
          openPluginWindows: syncWebInstancesProjection(nextList, prev.pluginOverlaysHidden),
        };
      });
    },
  };
}

/**
 * 当用户首次主动启用声明了 `autoOpenOnEnable: true` 窗口蓝图的插件时，协同打开其默认窗口（`design/0091`）。
 */
export function maybeAutoOpenWindowOnPluginEnable(params: {
  readonly plugin: PluginInfoDto | null | undefined;
  readonly previouslyEnabled: boolean;
  readonly nodeId?: string;
  readonly openPluginWindow: (input: OpenPluginWindowInput) => Promise<OpenPluginWindowResult>;
}): void {
  const { plugin, previouslyEnabled, nodeId, openPluginWindow } = params;
  if (!plugin || previouslyEnabled || !plugin.enabled || !plugin.trusted) {
    return;
  }
  const autoBp = (plugin.windows ?? []).find((w) => w.autoOpenOnEnable);
  if (!autoBp) return;
  void openPluginWindow({
    ...(nodeId ? { nodeId } : {}),
    pluginId: plugin.pluginId,
    pluginDisplayName: plugin.displayName || plugin.pluginId,
    pluginIcon: autoBp.icon || plugin.rightSide?.icon || '',
    workspaceRoot: plugin.workspaceRoot,
    windowKey: autoBp.windowKey,
    blueprint: autoBp,
    preset: autoBp.preset,
    uiMode: autoBp.uiMode,
    chromeMode: autoBp.chromeMode,
    title: autoBp.title || plugin.displayName || plugin.pluginId,
    viewId: autoBp.viewId || 'main',
    entry: autoBp.entry || './ui/index.html',
    alwaysOnTop: autoBp.alwaysOnTop,
    resizable: autoBp.resizable,
    userInitiated: true,
    grantedPermissions: plugin.grantedPermissions,
  }).catch(() => {});
}

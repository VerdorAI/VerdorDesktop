/**
 * `[Renderer]` 独立插件窗口宿主壳与沙箱 `<iframe>` 的 `WindowHostBridge`（`verdor-plugin-v1`）桥接模块。
 *
 * @remarks
 * 承接 `design/0091 §数据与接口.3` 与 `spec/0005`：
 * - 严格锁定 `event.source === iframeWin`、`event.origin === expectedOrigin`（必须是已登记的 26 位
 *   `verdor-plugin://<originHash>` 源）与消息白名单，阻断跨源或未白名单消息；
 * - 提供 `O(1)` 本地 `HitBitmap` 位图命中查表（缓存 Base64 解码结果避免 `pointermove` 高频分配）与
 *   `InteractiveRegions` 矩形命中检测；
 * - 向插件沙箱实时注入双配色四态 CSS 语义令牌、`reducedMotion`、`powerState`、拖拽位移速度与受控极角。
 */

import type {
  HostToPluginWindowMessage,
  PluginWindowBootstrapPayload,
  PluginWindowContextMenuItemDto,
  PluginWindowHitBitmapPayload,
  PluginWindowHostContextPayload,
  PluginWindowInteractiveRegionDto,
  PluginWindowOpenPopoverPayload,
  PluginWindowPreloadApi,
  PluginWindowPresetDto,
} from '@shared/types/plugin';
import type { PluginUiNavigateTargetDto } from '@shared/types/plugin';

// ==============================
// 导出常量、白名单与纯检测工具
// ==============================

/** `verdor-plugin-v1` 独立窗口双向通信通道标识。 */
export const PLUGIN_WINDOW_BRIDGE_CHANNEL = 'verdor-plugin-v1';

/** 允许来自插件沙箱 `<iframe>` 的白名单消息类型集合。 */
export const WINDOW_HOST_BRIDGE_ALLOWED_TYPES: ReadonlySet<string> = new Set([
  'ready',
  'composeQuote',
  'callBackend',
  'queryData',
  'ui:navigate',
  'window:open',
  'window:update',
  'window:close',
  'window:list',
  'window:beginDrag',
  'window:dragHeartbeat',
  'window:endDrag',
  'window:setInteractiveRegions',
  'window:setHitBitmap',
  'window:setHitTestResult',
  'window:openPopover',
  'window:closePopover',
  'window:setContextMenuItems',
  'window:subscribePointerVector',
]);

const WINDOW_INJECTED_CSS_TOKENS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--emphasis',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--destructive',
  '--destructive-foreground',
  '--border',
  '--input',
  '--ring',
  '--verdor-radius-xs',
  '--verdor-radius-sm',
  '--verdor-radius-md',
  '--verdor-radius-lg',
  '--verdor-radius-xl',
  '--verdor-radius-2xl',
  '--verdor-amber',
  '--verdor-done',
  '--verdor-lapis',
  '--verdor-lapis-foreground',
  '--review',
  '--verdor-ease',
  '--verdor-duration',
] as const;

/** 缓存解码后的紧凑位图结构，用于 `pointermove` `O(1)` 零分配查表。 */
export interface DecodedHitBitmap {
  readonly cols: number;
  readonly rows: number;
  readonly bytes: Uint8Array;
}

/** 将 `PluginWindowHitBitmapPayload` 解码为定长字节视图（非法数据返回 `null`）。 */
export function decodeHitBitmap(payload: PluginWindowHitBitmapPayload | null | undefined): DecodedHitBitmap | null {
  if (!payload || typeof payload !== 'object') return null;
  const cols = Math.floor(Number(payload.cols));
  const rows = Math.floor(Number(payload.rows));
  if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 1 || rows < 1 || cols > 64 || rows > 64) {
    return null;
  }
  const raw = typeof payload.bitmaskBase64 === 'string' ? payload.bitmaskBase64.trim() : '';
  if (!raw || raw.length > 1024) return null;
  try {
    if (typeof atob === 'function') {
      const bin = atob(raw);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return { cols, rows, bytes };
    }
    const buf = Buffer.from(raw, 'base64');
    return { cols, rows, bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
  } catch {
    return null;
  }
}

/** 在解码后的 `HitBitmap` 上按归一化窗口坐标 `normX, normY ∈ [0, 1]` 执行 `O(1)` 命中查表。 */
export function hitTestDecodedBitmap(
  bitmap: DecodedHitBitmap | null,
  normX: number,
  normY: number,
): boolean {
  if (!bitmap) return true;
  if (!Number.isFinite(normX) || !Number.isFinite(normY)) return false;
  if (normX < 0 || normY < 0 || normX > 1 || normY > 1) return false;
  const col = Math.min(bitmap.cols - 1, Math.max(0, Math.floor(normX * bitmap.cols)));
  const row = Math.min(bitmap.rows - 1, Math.max(0, Math.floor(normY * bitmap.rows)));
  const bitIndex = row * bitmap.cols + col;
  const byteIdx = bitIndex >> 3;
  if (byteIdx >= bitmap.bytes.length) return false;
  return Boolean(bitmap.bytes[byteIdx] & (1 << (bitIndex & 7)));
}

/** 在矩形热区列表上按 CSS 像素坐标执行命中检测。 */
export function hitTestInteractiveRegions(
  regions: readonly PluginWindowInteractiveRegionDto[],
  x: number,
  y: number,
): boolean {
  for (const r of regions) {
    if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
      return true;
    }
  }
  return false;
}

/** 从当前独立窗口文档根采集最新双配色四态 CSS 语义令牌。 */
export function collectWindowHostThemeTokens(): Record<string, string> {
  const tokens: Record<string, string> = {};
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return tokens;
  }
  const computed = window.getComputedStyle(document.documentElement);
  for (const key of WINDOW_INJECTED_CSS_TOKENS) {
    const val = computed.getPropertyValue(key).trim();
    if (val) {
      tokens[key] = val;
    }
  }
  return tokens;
}

/** 构造下发至插件沙箱的 `host:windowContext` 载荷。 */
export function buildHostWindowContextPayload(
  bootstrap: PluginWindowBootstrapPayload,
  tokens: Record<string, string>,
): PluginWindowHostContextPayload {
  return {
    pluginId: bootstrap.pluginId,
    windowKey: bootstrap.windowKey,
    preset: bootstrap.preset,
    palette: bootstrap.palette,
    theme: bootstrap.theme,
    motionMode: bootstrap.motionMode,
    reducedMotion: bootstrap.reducedMotion,
    powerState: bootstrap.powerState,
    focused: bootstrap.focused,
    alwaysOnTop: bootstrap.alwaysOnTop,
    ...(bootstrap.initialState ? { initialState: bootstrap.initialState } : {}),
    ...(bootstrap.summary !== undefined ? { summary: bootstrap.summary } : {}),
    ...(bootstrap.viewRefreshSeq !== undefined ? { viewRefreshSeq: bootstrap.viewRefreshSeq } : {}),
    capabilities: { ...bootstrap.capabilities },
    tokens,
  };
}

/** 向指定沙箱子帧发送标准化 `verdor-plugin-v1` 宿主消息。 */
export function postHostMessageToPluginIframe(
  iframeWin: Window | null | undefined,
  expectedOrigin: string,
  message: HostToPluginWindowMessage | { readonly type: string; readonly id?: string; readonly payload?: Record<string, unknown> },
): void {
  if (!iframeWin || !expectedOrigin) return;
  try {
    iframeWin.postMessage(
      {
        channel: PLUGIN_WINDOW_BRIDGE_CHANNEL,
        ...message,
      },
      expectedOrigin,
    );
  } catch {
    // 忽略子帧卸载或尚未提交源时的投递异常
  }
}

// ==============================
// 导出双向消息路由工厂
// ==============================

/** {@link createPluginWindowIframeMessageHandler} 的配置依赖。 */
export interface PluginWindowIframeBridgeOptions {
  readonly getIframeWindow: () => Window | null | undefined;
  readonly expectedOrigin: string;
  readonly bootstrap: PluginWindowBootstrapPayload;
  readonly api: PluginWindowPreloadApi;
  readonly onLocalHitBitmap?: (bitmap: PluginWindowHitBitmapPayload) => void;
  readonly onLocalInteractiveRegions?: (regions: readonly PluginWindowInteractiveRegionDto[]) => void;
  readonly onLocalHitTestResult?: (opaque: boolean) => void;
  readonly onLocalDragPhase?: (phase: 'begin' | 'end') => void;
  readonly onReady?: () => void;
}

/**
 * 创建严格校验 `event.source === iframeWin` 与 `event.origin === expectedOrigin` 的双向 `postMessage` 处理器。
 */
export function createPluginWindowIframeMessageHandler(
  options: PluginWindowIframeBridgeOptions,
): (event: MessageEvent) => void {
  return (event: MessageEvent) => {
    const iframeWin = options.getIframeWindow();
    if (!iframeWin || event.source !== iframeWin) {
      return;
    }
    if (!options.expectedOrigin || event.origin !== options.expectedOrigin) {
      return;
    }
    const data = event.data as {
      readonly channel?: unknown;
      readonly id?: unknown;
      readonly type?: unknown;
      readonly payload?: Record<string, unknown>;
    } | null;
    if (!data || data.channel !== PLUGIN_WINDOW_BRIDGE_CHANNEL || typeof data.type !== 'string') {
      return;
    }

    const reqId = typeof data.id === 'string' && data.id ? data.id : undefined;
    const reply = (payload: Record<string, unknown>) => {
      if (!reqId) return;
      postHostMessageToPluginIframe(iframeWin, options.expectedOrigin, {
        id: reqId,
        type: 'host:response',
        payload,
      });
    };

    if (!WINDOW_HOST_BRIDGE_ALLOWED_TYPES.has(data.type)) {
      reply({ ok: false, error: 'UNSUPPORTED_MESSAGE_TYPE' });
      return;
    }

    const payload =
      data.payload && typeof data.payload === 'object' && !Array.isArray(data.payload)
        ? data.payload
        : {};
    const { api, bootstrap } = options;

    switch (data.type) {
      case 'ready': {
        options.onReady?.();
        const tokens = collectWindowHostThemeTokens();
        postHostMessageToPluginIframe(iframeWin, options.expectedOrigin, {
          type: 'host:theme',
          payload: {
            theme: bootstrap.theme,
            palette: bootstrap.palette,
            motionMode: bootstrap.motionMode,
            tokens,
            pluginId: bootstrap.pluginId,
            slot: bootstrap.preset,
          },
        });
        postHostMessageToPluginIframe(iframeWin, options.expectedOrigin, {
          type: 'host:windowContext',
          payload: buildHostWindowContextPayload(bootstrap, tokens),
        });
        reply({ ok: true });
        return;
      }

      case 'composeQuote': {
        const text = typeof payload.text === 'string' ? payload.text : '';
        if (text) {
          void api.requestComposeQuote(text).catch(() => {});
        }
        reply({ ok: Boolean(text) });
        return;
      }

      case 'ui:navigate': {
        const mod = payload.module === 'git' ? 'git' : payload.module === 'files' ? 'files' : null;
        const relativePath = String(payload.relativePath ?? payload.path ?? '').trim();
        if (mod && relativePath) {
          const target: PluginUiNavigateTargetDto = {
            module: mod,
            mountId: typeof payload.mountId === 'string' ? payload.mountId : '',
            relativePath,
            line: typeof payload.line === 'number' ? payload.line : 0,
            staged: Boolean(payload.staged),
          };
          void api.requestUiNavigate(target).catch(() => {});
          reply({ ok: true });
          return;
        }
        reply({ ok: false, error: 'INVALID_NAVIGATE_TARGET' });
        return;
      }

      case 'callBackend': {
        const actionId = typeof payload.actionId === 'string' ? payload.actionId.trim() : '';
        if (!actionId) {
          reply({ ok: false, error: 'actionId is required' });
          return;
        }
        const payloadJson =
          typeof payload.payloadJson === 'string'
            ? payload.payloadJson
            : JSON.stringify(payload.payload ?? {});
        void api
          .invokePluginAction({
            workspaceRoot: bootstrap.workspaceRoot,
            sessionId: bootstrap.sessionId,
            viewId: typeof payload.viewId === 'string' ? payload.viewId : bootstrap.viewId || 'main',
            actionId,
            payloadJson,
          })
          .then((res) => reply({ ok: Boolean(res?.ok), result: res }))
          .catch((err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      case 'queryData': {
        const dataKey = typeof payload.dataKey === 'string' ? payload.dataKey.trim() : '';
        if (!dataKey) {
          reply({ ok: false, error: 'dataKey is required' });
          return;
        }
        void api
          .queryPluginData({
            workspaceRoot: bootstrap.workspaceRoot,
            sessionId: bootstrap.sessionId,
            dataKey,
            ...(typeof payload.paramsJson === 'string' ? { paramsJson: payload.paramsJson } : {}),
            ...(typeof payload.knownEtag === 'string' ? { knownEtag: payload.knownEtag } : {}),
          })
          .then((res) => reply({ ok: !res?.errorReason && !res?.unimplemented, result: res }))
          .catch((err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      case 'window:open': {
        const windowKey = typeof payload.windowKey === 'string' ? payload.windowKey.trim() : '';
        if (!windowKey) {
          reply({ ok: false, errorReason: 'INVALID_ARGUMENT' });
          return;
        }
        const preset: PluginWindowPresetDto | undefined =
          payload.preset === 'overlay'
            ? 'overlay'
            : payload.preset === 'panel'
              ? 'panel'
              : undefined;
        void api
          .openWindow({
            windowKey,
            ...(typeof payload.blueprintKey === 'string' ? { blueprintKey: payload.blueprintKey } : {}),
            ...(preset ? { preset } : {}),
            ...(typeof payload.title === 'string' ? { title: payload.title } : {}),
            ...(typeof payload.viewId === 'string' ? { viewId: payload.viewId } : {}),
            ...(typeof payload.entry === 'string' ? { entry: payload.entry } : {}),
            ...(payload.initialState && typeof payload.initialState === 'object' && !Array.isArray(payload.initialState)
              ? { initialState: payload.initialState as Record<string, unknown> }
              : {}),
            ...(typeof payload.width === 'number' ? { width: payload.width } : {}),
            ...(typeof payload.height === 'number' ? { height: payload.height } : {}),
            ...(typeof payload.alwaysOnTop === 'boolean' ? { alwaysOnTop: payload.alwaysOnTop } : {}),
            ...(typeof payload.resizable === 'boolean' ? { resizable: payload.resizable } : {}),
          })
          .then((res) => reply(res as unknown as Record<string, unknown>))
          .catch((err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      case 'window:update': {
        const rawSummary =
          payload.summary && typeof payload.summary === 'object' && !Array.isArray(payload.summary)
            ? (payload.summary as Record<string, unknown>)
            : null;
        void api
          .updateWindow({
            ...(typeof payload.windowKey === 'string' ? { windowKey: payload.windowKey } : {}),
            ...(typeof payload.title === 'string' ? { title: payload.title } : {}),
            ...(typeof payload.width === 'number' ? { width: payload.width } : {}),
            ...(typeof payload.height === 'number' ? { height: payload.height } : {}),
            ...(typeof payload.alwaysOnTop === 'boolean' ? { alwaysOnTop: payload.alwaysOnTop } : {}),
            ...(typeof payload.visible === 'boolean' ? { visible: payload.visible } : {}),
            ...(typeof payload.contentProtection === 'boolean'
              ? { contentProtection: payload.contentProtection }
              : {}),
            ...(rawSummary
              ? {
                  summary: {
                    tone:
                      rawSummary.tone === 'primary' ||
                      rawSummary.tone === 'muted' ||
                      rawSummary.tone === 'amber' ||
                      rawSummary.tone === 'done' ||
                      rawSummary.tone === 'destructive'
                        ? rawSummary.tone
                        : 'default',
                    title: typeof rawSummary.title === 'string' ? rawSummary.title.slice(0, 40) : '',
                    subtitle:
                      typeof rawSummary.subtitle === 'string' ? rawSummary.subtitle.slice(0, 80) : '',
                    badgeCount:
                      typeof rawSummary.badgeCount === 'number' && Number.isFinite(rawSummary.badgeCount)
                        ? Math.max(0, Math.trunc(rawSummary.badgeCount))
                        : 0,
                    targetSessionId:
                      typeof rawSummary.targetSessionId === 'string' ? rawSummary.targetSessionId : '',
                  },
                }
              : payload.summary === null
                ? { summary: null }
                : {}),
          })
          .then((res) => reply(res as unknown as Record<string, unknown>))
          .catch((err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      case 'window:close': {
        const windowKey = typeof payload.windowKey === 'string' ? payload.windowKey.trim() : '';
        void api
          .closeWindow(windowKey ? { windowKey } : undefined)
          .then((res) => reply(res as unknown as Record<string, unknown>))
          .catch((err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      case 'window:list': {
        void api
          .listWindows()
          .then((windows) => reply({ ok: true, windows }))
          .catch((err) => reply({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        return;
      }

      case 'window:beginDrag': {
        const pointerId = typeof payload.pointerId === 'number' ? payload.pointerId : undefined;
        options.onLocalDragPhase?.('begin');
        api.beginDrag(pointerId !== undefined ? { pointerId } : undefined);
        return;
      }

      case 'window:dragHeartbeat': {
        api.heartbeatDrag?.();
        return;
      }

      case 'window:endDrag': {
        options.onLocalDragPhase?.('end');
        api.endDrag();
        return;
      }

      case 'window:setInteractiveRegions': {
        const regions = Array.isArray(payload.regions)
          ? (payload.regions as PluginWindowInteractiveRegionDto[]).filter(
              (r) =>
                r &&
                typeof r === 'object' &&
                Number.isFinite(r.x) &&
                Number.isFinite(r.y) &&
                Number.isFinite(r.width) &&
                Number.isFinite(r.height),
            )
          : [];
        options.onLocalInteractiveRegions?.(regions);
        void api.setInteractiveRegions(regions).catch(() => {});
        return;
      }

      case 'window:setHitBitmap': {
        const cols = Number(payload.cols);
        const rows = Number(payload.rows);
        const bitmaskBase64 = typeof payload.bitmaskBase64 === 'string' ? payload.bitmaskBase64 : '';
        if (Number.isFinite(cols) && Number.isFinite(rows) && bitmaskBase64) {
          const bitmap: PluginWindowHitBitmapPayload = { cols, rows, bitmaskBase64 };
          options.onLocalHitBitmap?.(bitmap);
          void api.setHitBitmap(bitmap).catch(() => {});
        }
        return;
      }

      case 'window:setHitTestResult': {
        const opaque = Boolean(payload.opaque);
        options.onLocalHitTestResult?.(opaque);
        api.setHitTestResult(opaque);
        return;
      }

      case 'window:openPopover': {
        if (payload.document && typeof payload.document === 'object') {
          void api
            .openPopover(payload as unknown as PluginWindowOpenPopoverPayload)
            .then((res) => reply(res as unknown as Record<string, unknown>))
            .catch(() => reply({ ok: false }));
        }
        return;
      }

      case 'window:closePopover': {
        void api.closePopover().catch(() => {});
        return;
      }

      case 'window:setContextMenuItems': {
        const rawItems = Array.isArray(payload.items) ? payload.items : [];
        const items: PluginWindowContextMenuItemDto[] = rawItems
          .filter(
            (it): it is PluginWindowContextMenuItemDto =>
              Boolean(it) &&
              typeof it === 'object' &&
              typeof (it as { actionId?: unknown }).actionId === 'string' &&
              typeof (it as { label?: unknown }).label === 'string',
          )
          .slice(0, 4);
        void api.setContextMenuItems(items).catch(() => {});
        return;
      }

      case 'window:subscribePointerVector': {
        const enabled = Boolean(payload.enabled);
        void api
          .subscribePointerVector(enabled)
          .then((res) => reply(res as unknown as Record<string, unknown>))
          .catch(() => reply({ granted: false }));
        return;
      }
    }
  };
}

/**
 * `[Renderer]` 插件隔离渲染宿主机（`ui.iframe@v1`），通过 26 位 `<originHash>` 独占 `verdor-plugin://` 协议源与校验后 `postMessage` / `MessageChannel` 桥接运行。
 *
 * @remarks
 * 对应规范与设计见 `spec/0005`、`spec/0008`、`design/0001`、`design/0005`、`design/0014` 与 `design/0091 §工作方式.3.2`。
 */

import * as React from 'react';
import {
  computePluginOriginHash,
  type PluginWindowPresetDto,
} from '@shared/types/index';
import { detectRuntime, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出通信协议常量与公共类型
// ==============================

/**
 * `ui.iframe@v1` 插件沙箱与宿主之间的 `postMessage` 固定通信通道标识。
 */
export const PLUGIN_IFRAME_CHANNEL = 'verdor-plugin-v1';

/**
 * {@link PluginIframeHost} 沙箱插件宿主组件的输入属性。
 */
export interface PluginIframeHostProps {
  /** 目标插件唯一标识，同时用于构造按 `(daemonId, pluginId)` 隔离的 `verdor-plugin://` 协议源与查询刷新令牌。 */
  pluginId: string;
  /** 可选显式归属连接节点 ID（缺省走当前聚焦节点）。 */
  nodeId?: string;
  /** 可选显式归属守护进程 ID（缺省从连接池元数据推导）。 */
  daemonId?: string;
  /**
   * 插件前端入口相对路径（如 `'./ui/index.html'`）。
   *
   * @defaultValue `'./ui/index.html'`
   */
  entry?: string;
  /**
   * 当前关联的工作区根路径，会作为查询参数透传给协议处理器。
   *
   * @defaultValue `''`
   */
  workspaceRoot?: string;
  /**
   * 当前活动会话 ID，调用后端动作时透传给宿主插件服务。
   *
   * @defaultValue `''`
   */
  sessionId?: string;
  /** 面板挂载槽位（`'compact'` 紧凑侧栏或 `'sheet'` 展开抽屉）。 */
  slot: 'compact' | 'sheet';
  /** 追加至 `<iframe>` 元素上的自定义 CSS 类名。 */
  className?: string;
  /** 内联样式覆写（例如按内容自撑高度避免嵌套滚动条）。 */
  style?: React.CSSProperties;
  /** 插件子帧上报内容高度（`window:reportContentHeight`）时的受控回调。 */
  onContentHeight?: (heightPx: number) => void;
}

/**
 * 宿主与 `ui.iframe@v1` 插件之间双向传递的标准化消息封包结构。
 */
export interface PluginBridgeEnvelope {
  /** 协议通道标识，固定为 {@link PLUGIN_IFRAME_CHANNEL}。 */
  channel: typeof PLUGIN_IFRAME_CHANNEL;
  /** 请求-响应关联 ID；存在时宿主通过 `host:response` 回传结果。 */
  id?: string;
  /** 消息事件类型（如 `'ready'`、`'composeQuote'`、`'callBackend'`、`'host:theme'`、`'host:event'`）。 */
  type: string;
  /** 结构化消息载荷。 */
  payload?: Record<string, unknown>;
}

// ==============================
// 私有 CSS 主题变量注入清单
// ==============================

const INJECTED_CSS_TOKENS = [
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
  '--md-inline-code-fg',
  '--md-inline-code-bg',
  '--verdor-ease',
  '--verdor-duration',
] as const;

const REGISTERED_PLUGIN_ORIGIN_URL_RE = /^verdor-plugin:\/\/[0-9a-f]{26}(?:\/|$)/i;

/**
 * `PluginIframeHost` 白名单允许的插件 -> 宿主消息类型集合。
 */
export const ALLOWED_PLUGIN_IFRAME_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'ready',
  'composeQuote',
  'callBackend',
  'window:open',
  'window:update',
  'window:close',
  'window:list',
  'window:reportContentHeight',
]);

/** 判断 URL 是否属于经 26 位十六进制 `<originHash>` 隔离登记的 `verdor-plugin://` 协议源。 */
export function isRegisteredVerdorPluginUrl(url: string): boolean {
  return REGISTERED_PLUGIN_ORIGIN_URL_RE.test(url.trim());
}

/**
 * 按双运行时安全模型计算 `<iframe sandbox>` 属性（`design/0091 §工作方式.3.2` · `design/0071`）：
 * - Electron 桌面端且目标严格为 26 位 `<originHash>` 独占源：启用 `allow-scripts allow-same-origin`
 *   恢复真实自然 Origin 与严格 `event.origin === expectedOrigin` 校验；
 * - 纯 Web SPA 运行时（或任何非 26 位回退源）：锁死 `allow-scripts`（严禁 `allow-same-origin`），
 *   强制不透明 `Origin: "null"` 并经 `MessageChannel` 端口通信。
 */
export function resolvePluginIframeSandbox(
  runtime: 'electron' | 'web',
  src: string,
): string {
  if (runtime === 'electron' && isRegisteredVerdorPluginUrl(src)) {
    return 'allow-scripts allow-same-origin';
  }
  return 'allow-scripts';
}

/** 校验 `window.message` 来源是否符合当前运行态沙箱约束。 */
export function isAllowedPluginIframeMessageOrigin(params: {
  readonly runtime: 'electron' | 'web';
  readonly sandbox: string;
  readonly eventOrigin: string;
  readonly expectedOrigin: string;
}): boolean {
  const { runtime, sandbox, eventOrigin, expectedOrigin } = params;
  const hasSameOrigin = sandbox.split(/\s+/).includes('allow-same-origin');
  if (runtime === 'electron' && hasSameOrigin) {
    return Boolean(expectedOrigin) && eventOrigin === expectedOrigin;
  }
  // 不透明沙箱（Web SPA 或降级 URL）仅接受 `'null'` 或显式同源，外加 `event.source === iframeWin` 双重绑定
  return eventOrigin === 'null';
}

function isUserGestureActive(): boolean {
  if (typeof navigator === 'undefined') return false;
  const activation = (
    navigator as Navigator & {
      readonly userActivation?: { readonly isActive?: boolean; readonly hasBeenActive?: boolean };
    }
  ).userActivation;
  return Boolean(activation?.isActive);
}

// ==============================
// 导出令牌采集、协议解析与沙箱宿主组件
// ==============================

/**
 * `[Renderer]` 从宿主根文档实时提取计算后的主题与动效 CSS 自定义属性快照。
 *
 * @remarks
 * 用于向沙箱隔离的 `ui.iframe@v1` 插件前端同步当前纸墨双主题（`light` / `dark`）与
 * 动效模式（`data-motion`）。在无 DOM 环境（如纯 Node 单元测试）下安全降级返回暗色默认快照。
 *
 * @returns 包含当前主题极性、动效模式及有效 CSS 变量键值对的对象
 */
export function collectHostThemeTokens(): {
  theme: 'light' | 'dark';
  motionMode: string;
  tokens: Record<string, string>;
} {
  const tokens: Record<string, string> = {};
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const root = document.documentElement;
    const computed = window.getComputedStyle(root);
    for (const key of INJECTED_CSS_TOKENS) {
      const val = computed.getPropertyValue(key).trim();
      if (val) {
        tokens[key] = val;
      }
    }
    const theme = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const motionMode = root.getAttribute('data-motion') || 'full';
    return { theme, motionMode, tokens };
  }
  return { theme: 'dark', motionMode: 'full', tokens };
}

/**
 * `[Renderer]` 计算 `ui.iframe@v1` 插件的沙箱加载 URL 与严格 `event.origin` 期望源（`design/0091 §工作方式.3.2`）。
 *
 * @remarks
 * - **Electron 运行态**：基于 `(daemonId, pluginId)` 计算 26 位十六进制 `<originHash>` 独占安全协议地址
 *   `verdor-plugin://<originHash>/<entry>`，期望源固定为 `verdor-plugin://<originHash>`，
 *   配合主进程协议处理器经 Daemon 代理读取受限资源；
 * - **Web 降级运行态**：通过 {@link detectRuntime} 检测为 `'web'` 且存在 `window` 时，
 *   回退至同源路径 `/plugins/<pluginId>/ui/<entry>`，期望源为 `window.location.origin`。
 *
 * @param pluginId - 插件唯一标识
 * @param entry - 插件前端入口路径，默认 `'./ui/index.html'`（自动裁剪前导 `./` 与 `ui/`）
 * @param workspaceRoot - 可选工作区根路径，非空时作为 `workspaceRoot` 查询参数附加
 * @param daemonId - 目标守护进程 ID（用于多机隔离哈希，缺省 `'local'`）
 * @returns 包含 `iframe.src` 与消息源校验基准 `expectedOrigin` 的目标对象
 */
export function resolvePluginIframeTarget(
  pluginId: string,
  entry = './ui/index.html',
  workspaceRoot = '',
  daemonId = 'local',
): { src: string; expectedOrigin: string } {
  const cleanEntry = entry
    .replace(/^\.?\//, '')
    .replace(/^ui\//, '') || 'index.html';
  const query = workspaceRoot ? `?workspaceRoot=${encodeURIComponent(workspaceRoot)}` : '';

  if (detectRuntime() === 'web' && typeof window !== 'undefined') {
    return {
      src: `${window.location.origin}/plugins/${encodeURIComponent(pluginId)}/ui/${cleanEntry}${query}`,
      expectedOrigin: window.location.origin,
    };
  }
  const originHash = computePluginOriginHash((daemonId || 'local').trim() || 'local', pluginId);
  return {
    src: `verdor-plugin://${originHash}/${cleanEntry}${query}`,
    expectedOrigin: `verdor-plugin://${originHash}`,
  };
}

/**
 * `[Renderer]` 沙箱化 `ui.iframe@v1` 插件前端宿主组件（双运行时隔离模型，对应 `design/0091 §工作方式.3.2`）。
 *
 * @remarks
 * 安全隔离与跨边界契约：
 * - **双运行时隔离沙箱**：Electron 下对 26 位 `<originHash>` 独占 `verdor-plugin://` 协议源启用
 *   `allow-scripts allow-same-origin` 以恢复自然 Origin 并强校验 `event.origin === expectedOrigin`；
 *   纯 Web SPA 锁死 `sandbox="allow-scripts"`（不透明 `'null'` 源）并在 `onLoad` 建立 `MessageChannel` 私有端口；
 *   两端均严禁插件脚本访问 `window.verdor` 预加载桥接、宿主 IndexedDB 或宿主 DOM；
 * - **严格帧源与消息白名单校验**：校验 `event.source === iframe.contentWindow`、通道固定为
 *   {@link PLUGIN_IFRAME_CHANNEL} 且消息类型命中 {@link ALLOWED_PLUGIN_IFRAME_MESSAGE_TYPES}；
 * - **双向桥接消息**：支持 `ready`、`composeQuote`、`callBackend`、`window:open`/`update`/`close`/`list`
 *   及 `window:reportContentHeight`，并在主题、配色、动效或 `refreshNonceByPlugin` 变更时推送 `host:theme` 与 `host:event`；
 * - **资源清理**：组件卸载时自动注销 `window` 的 `message` 监听器并关闭活跃 `MessagePort`。
 *
 * @param props - 宿主组件配置，详见 {@link PluginIframeHostProps}
 * @returns 带沙箱隔离属性的受控 `<iframe>` 元素
 */
export const PluginIframeHost: React.FC<PluginIframeHostProps> = ({
  pluginId,
  nodeId,
  daemonId,
  entry = './ui/index.html',
  workspaceRoot = '',
  sessionId = '',
  slot,
  className,
  style,
  onContentHeight,
}) => {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const colorPalette = useUiStore((s) => s.colorPalette);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const invokePluginAction = usePluginStore((s) => s.invokePluginAction);
  const setPendingComposeQuote = usePluginStore((s) => s.setPendingComposeQuote);
  const refreshNonce = usePluginStore((s) => s.refreshNonceByPlugin[pluginId] ?? 0);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const devicesCount = useConnectionStore((s) => s.devices.length);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const handshakeDaemonId = useConnectionStore((s) => s.connection.handshake?.daemonId);

  const targetNodeId = (nodeId ?? '').trim() || focusedNodeId || '';
  const allowHandshakeFallback =
    devicesCount === 0 ||
    !targetNodeId ||
    targetNodeId === focusedNodeId ||
    targetNodeId === activeNodeId;
  const targetDaemonId =
    (daemonId ?? '').trim() ||
    (targetNodeId ? devicesById[targetNodeId]?.daemonId : undefined) ||
    (allowHandshakeFallback ? handshakeDaemonId : undefined) ||
    targetNodeId ||
    'local';

  const fallbackTarget = React.useMemo(
    () => resolvePluginIframeTarget(pluginId, entry, workspaceRoot, targetDaemonId),
    [pluginId, entry, workspaceRoot, targetDaemonId],
  );
  const [resolvedTarget, setResolvedTarget] = React.useState<{
    src: string;
    expectedOrigin: string;
  }>(fallbackTarget);

  React.useEffect(() => {
    setResolvedTarget(fallbackTarget);
    if (detectRuntime() === 'web') {
      return;
    }
    let cancelled = false;
    let client;
    try {
      const base = getVerdorClient();
      client =
        targetNodeId && typeof base.forNode === 'function' ? base.forNode(targetNodeId) : base;
    } catch {
      return;
    }
    if (typeof client.buildPluginAssetUrl !== 'function') {
      return;
    }
    void client
      .buildPluginAssetUrl({
        ...(targetNodeId ? { nodeId: targetNodeId } : {}),
        daemonId: targetDaemonId,
        pluginId,
        entry,
        ...(workspaceRoot ? { workspaceRoot } : {}),
      })
      .then((res) => {
        if (!cancelled && res?.url && res?.expectedOrigin) {
          setResolvedTarget({ src: res.url, expectedOrigin: res.expectedOrigin });
        }
      })
      .catch(() => {
        // 降级保留按 computePluginOriginHash 推导的本地隔离目标
      });
    return () => {
      cancelled = true;
    };
  }, [entry, fallbackTarget, pluginId, targetDaemonId, targetNodeId, workspaceRoot]);

  const { src, expectedOrigin } = resolvedTarget;
  const runtime = detectRuntime();
  const sandboxAttr = resolvePluginIframeSandbox(runtime, src);
  const usesOpaqueSandbox = !sandboxAttr.split(/\s+/).includes('allow-same-origin');
  const postTargetOrigin = usesOpaqueSandbox ? '*' : expectedOrigin;
  const activePortRef = React.useRef<MessagePort | null>(null);

  const postToSandbox = React.useCallback(
    (msg: PluginBridgeEnvelope) => {
      if (usesOpaqueSandbox && activePortRef.current) {
        try {
          activePortRef.current.postMessage(msg);
          return;
        } catch {
          // 端口失效时降级尝试 iframeWin.postMessage
        }
      }
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(msg, postTargetOrigin);
      } catch {
        // 子帧尚未完成 origin 提交或已卸载时静默忽略
      }
    },
    [postTargetOrigin, usesOpaqueSandbox],
  );

  const pushThemeTokens = React.useCallback(() => {
    const themePayload = collectHostThemeTokens();
    postToSandbox({
      channel: PLUGIN_IFRAME_CHANNEL,
      type: 'host:theme',
      payload: {
        ...themePayload,
        palette: colorPalette,
        slot,
        pluginId,
      },
    });
  }, [colorPalette, pluginId, postToSandbox, slot]);

  React.useEffect(() => {
    pushThemeTokens();
  }, [resolvedTheme, colorPalette, resolvedMotionMode, pushThemeTokens]);

  React.useEffect(() => {
    if (refreshNonce === 0) return;
    postToSandbox({
      channel: PLUGIN_IFRAME_CHANNEL,
      type: 'host:event',
      payload: { event: 'refresh_view', nonce: refreshNonce, slot },
    });
  }, [refreshNonce, postToSandbox, slot]);

  const handleIncomingEnvelope = React.useCallback(
    (
      raw: unknown,
      replyFn: (payload: Record<string, unknown>) => void,
    ) => {
      const data = raw as Partial<PluginBridgeEnvelope> | null;
      if (!data || data.channel !== PLUGIN_IFRAME_CHANNEL || typeof data.type !== 'string') {
        return;
      }
      if (!ALLOWED_PLUGIN_IFRAME_MESSAGE_TYPES.has(data.type)) {
        if (data.id) {
          replyFn({ ok: false, error: 'UNSUPPORTED_MESSAGE_TYPE' });
        }
        return;
      }

      if (data.type === 'ready') {
        pushThemeTokens();
        replyFn({ ok: true });
        return;
      }

      if (data.type === 'composeQuote') {
        const quote = typeof data.payload?.text === 'string' ? data.payload.text : '';
        if (quote) {
          setPendingComposeQuote(quote);
        }
        replyFn({ ok: Boolean(quote) });
        return;
      }

      if (data.type === 'callBackend') {
        const actionId =
          typeof data.payload?.actionId === 'string' ? data.payload.actionId : '';
        if (!actionId) {
          replyFn({ ok: false, error: 'actionId is required' });
          return;
        }
        void invokePluginAction({
          pluginId,
          workspaceRoot,
          sessionId,
          viewId: typeof data.payload?.viewId === 'string' ? data.payload.viewId : 'main',
          slot,
          actionId,
          payloadJson: JSON.stringify(data.payload?.payload ?? {}),
        })
          .then((res) => {
            replyFn({ ok: Boolean(res?.ok), result: res });
          })
          .catch((err) => {
            replyFn({ ok: false, error: err instanceof Error ? err.message : String(err) });
          });
        return;
      }

      if (data.type === 'window:open') {
        const payload = data.payload ?? {};
        const windowKey = typeof payload.windowKey === 'string' ? payload.windowKey.trim() : '';
        if (!windowKey) {
          replyFn({ ok: false, errorReason: 'INVALID_ARGUMENT' });
          return;
        }
        const preset: PluginWindowPresetDto | undefined =
          payload.preset === 'overlay'
            ? 'overlay'
            : payload.preset === 'panel'
              ? 'panel'
              : undefined;
        const initialState =
          payload.initialState &&
          typeof payload.initialState === 'object' &&
          !Array.isArray(payload.initialState)
            ? (payload.initialState as Record<string, unknown>)
            : undefined;
        void usePluginStore
          .getState()
          .openPluginWindow({
            ...(targetNodeId ? { nodeId: targetNodeId } : {}),
            daemonId: targetDaemonId,
            pluginId,
            workspaceRoot,
            sessionId,
            windowKey,
            ...(typeof payload.blueprintKey === 'string' && payload.blueprintKey.trim()
              ? { blueprintKey: payload.blueprintKey.trim() }
              : {}),
            ...(preset ? { preset } : {}),
            ...(typeof payload.title === 'string' ? { title: payload.title } : {}),
            ...(typeof payload.viewId === 'string' ? { viewId: payload.viewId } : {}),
            ...(typeof payload.entry === 'string' ? { entry: payload.entry } : {}),
            ...(initialState ? { initialState } : {}),
            ...(typeof payload.width === 'number' ? { width: payload.width } : {}),
            ...(typeof payload.height === 'number' ? { height: payload.height } : {}),
            ...(typeof payload.alwaysOnTop === 'boolean'
              ? { alwaysOnTop: payload.alwaysOnTop }
              : {}),
            ...(typeof payload.resizable === 'boolean' ? { resizable: payload.resizable } : {}),
            userInitiated:
              isUserGestureActive() ||
              (typeof document !== 'undefined' && document.activeElement === iframeRef.current),
          })
          .then((res) => replyFn(res as unknown as Record<string, unknown>))
          .catch((err) =>
            replyFn({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          );
        return;
      }

      if (data.type === 'window:update') {
        const payload = data.payload ?? {};
        const windowKey = typeof payload.windowKey === 'string' ? payload.windowKey.trim() : '';
        if (!windowKey) {
          replyFn({ ok: false, errorReason: 'INVALID_ARGUMENT' });
          return;
        }
        const rawSummary =
          payload.summary && typeof payload.summary === 'object' && !Array.isArray(payload.summary)
            ? (payload.summary as Record<string, unknown>)
            : null;
        void usePluginStore
          .getState()
          .updatePluginWindow({
            ...(targetNodeId ? { nodeId: targetNodeId } : {}),
            pluginId,
            windowKey,
            ...(typeof payload.title === 'string' ? { title: payload.title } : {}),
            ...(typeof payload.width === 'number' ? { width: payload.width } : {}),
            ...(typeof payload.height === 'number' ? { height: payload.height } : {}),
            ...(typeof payload.alwaysOnTop === 'boolean'
              ? { alwaysOnTop: payload.alwaysOnTop }
              : {}),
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
          .then((res) => replyFn(res as unknown as Record<string, unknown>))
          .catch((err) =>
            replyFn({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          );
        return;
      }

      if (data.type === 'window:reportContentHeight') {
        const rawH = Number(data.payload?.height);
        if (Number.isFinite(rawH) && rawH > 0 && onContentHeight) {
          onContentHeight(Math.max(240, Math.min(2400, Math.ceil(rawH))));
        }
        return;
      }

      if (data.type === 'window:close') {
        const payload = data.payload ?? {};
        const windowKey = typeof payload.windowKey === 'string' ? payload.windowKey.trim() : '';
        void usePluginStore
          .getState()
          .closePluginWindow({
            ...(targetNodeId ? { nodeId: targetNodeId } : {}),
            pluginId,
            ...(windowKey ? { windowKey } : {}),
          })
          .then((res) => replyFn(res as unknown as Record<string, unknown>))
          .catch((err) =>
            replyFn({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          );
        return;
      }

      if (data.type === 'window:list') {
        void usePluginStore
          .getState()
          .refreshPluginWindows({
            ...(targetNodeId ? { nodeId: targetNodeId } : {}),
            pluginId,
          })
          .then((res) => replyFn({ ok: true, windows: res.windows }))
          .catch((err) =>
            replyFn({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          );
      }
    },
    [
      invokePluginAction,
      onContentHeight,
      pluginId,
      pushThemeTokens,
      sessionId,
      setPendingComposeQuote,
      slot,
      targetDaemonId,
      targetNodeId,
      workspaceRoot,
    ],
  );

  // 纯 Web SPA 不可授 allow-same-origin：onLoad 后主动建立 MessageChannel 私有端口握手
  const disposeActivePort = React.useCallback(() => {
    const port = activePortRef.current;
    if (port) {
      port.onmessage = null;
      try {
        port.close();
      } catch {
        // 忽略已关闭端口
      }
      activePortRef.current = null;
    }
  }, []);

  const handleIframeLoad = React.useCallback(() => {
    if (usesOpaqueSandbox && typeof MessageChannel !== 'undefined') {
      const iframeWin = iframeRef.current?.contentWindow;
      if (iframeWin) {
        disposeActivePort();
        const channel = new MessageChannel();
        const hostPort = channel.port1;
        activePortRef.current = hostPort;
        hostPort.onmessage = (event: MessageEvent) => {
          const data = event.data as Partial<PluginBridgeEnvelope> | null;
          handleIncomingEnvelope(data, (payload) => {
            if (!data?.id) return;
            try {
              hostPort.postMessage({
                channel: PLUGIN_IFRAME_CHANNEL,
                id: data.id,
                type: 'host:response',
                payload,
              } satisfies PluginBridgeEnvelope);
            } catch {
              // 忽略已关闭端口
            }
          });
        };
        hostPort.start();
        try {
          iframeWin.postMessage(
            {
              channel: PLUGIN_IFRAME_CHANNEL,
              type: 'host:initPort',
              payload: { pluginId, slot },
            } satisfies PluginBridgeEnvelope,
            '*',
            [channel.port2],
          );
        } catch {
          // 子帧未就绪时由 fallback postMessage 兜底
        }
      }
    }
    pushThemeTokens();
  }, [disposeActivePort, handleIncomingEnvelope, pluginId, pushThemeTokens, slot, usesOpaqueSandbox]);

  React.useEffect(() => disposeActivePort, [disposeActivePort]);

  React.useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) {
        return;
      }
      if (
        !isAllowedPluginIframeMessageOrigin({
          runtime,
          sandbox: sandboxAttr,
          eventOrigin: event.origin,
          expectedOrigin,
        })
      ) {
        return;
      }
      const data = event.data as Partial<PluginBridgeEnvelope> | null;
      handleIncomingEnvelope(data, (payload) => {
        if (!data?.id) return;
        postToSandbox({
          channel: PLUGIN_IFRAME_CHANNEL,
          id: data.id,
          type: 'host:response',
          payload,
        });
      });
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [expectedOrigin, handleIncomingEnvelope, postToSandbox, runtime, sandboxAttr]);

  return (
    <iframe
      ref={iframeRef}
      title={`plugin-${pluginId}-${slot}`}
      data-slot="plugin-iframe-host"
      data-plugin-id={pluginId}
      data-plugin-slot={slot}
      data-runtime={runtime}
      src={src}
      sandbox={sandboxAttr}
      onLoad={handleIframeLoad}
      style={style}
      className={className || 'h-full min-h-[260px] w-full rounded-lg border border-border bg-background'}
    />
  );
};

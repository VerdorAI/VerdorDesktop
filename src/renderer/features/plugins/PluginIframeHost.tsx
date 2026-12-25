/**
 * `[Renderer]` 插件隔离渲染宿主机（`ui.iframe@v1`），通过 `verdor-plugin://` 协议与校验后 `postMessage` 桥接运行。
 *
 * @remarks
 * 对应规范与设计见 `spec/0005`、`spec/0008`、`design/0001` 与 `design/0005`。
 */

import * as React from 'react';
import { computePluginOriginHash } from '@shared/types/index';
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
  '--radius',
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
 * `[Renderer]` 计算 `ui.iframe@v1` 插件的沙箱加载 URL 与严格 `event.origin` 期望源。
 *
 * @remarks
 * - **Electron 运行态**：生成自定义安全协议地址 `verdor-plugin://<pluginId>/<entry>`，
 *   期望源固定为 `verdor-plugin://<pluginId>`，配合主进程协议处理器经 Daemon 代理读取受限资源；
 * - **Web 降级运行态**：通过 {@link detectRuntime} 检测为 `'web'` 且存在 `window` 时，
 *   回退至同源路径 `/plugins/<pluginId>/ui/<entry>`，期望源为 `window.location.origin`。
 *
 * @param pluginId - 插件唯一标识
 * @param entry - 插件前端入口路径，默认 `'./ui/index.html'`（自动裁剪前导 `./` 与 `ui/`）
 * @param workspaceRoot - 可选工作区根路径，非空时作为 `workspaceRoot` 查询参数附加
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
 * `[Renderer]` 沙箱化 `ui.iframe@v1` 插件前端宿主组件（`<iframe sandbox="allow-scripts">`）。
 *
 * @remarks
 * 安全隔离与跨边界契约：
 * - **隔离沙箱**：仅授予 `allow-scripts`，不授予 `allow-same-origin`，彻底隔离插件脚本与宿主的
 *   `window.verdor` 预加载桥接、IndexedDB 及宿主 DOM；
 * - **严格帧源校验**：在全局 `window.message` 监听中同时校验
 *   `event.source === iframe.contentWindow` 与 `event.origin === expectedOrigin`，且通道必须匹配
 *   {@link PLUGIN_IFRAME_CHANNEL}；
 * - **双向桥接消息**：支持处理插件侧 `ready`（立即回推主题令牌）、`composeQuote`（写入输入框待引用区）
 *   与 `callBackend`（转发至 {@link usePluginStore} 的 `invokePluginAction`），并在主题、动效或
 *   `refreshNonceByPlugin` 变更时主动向子帧推送 `host:theme` 与 `host:event`；
 * - **资源清理**：组件卸载时自动注销 `window` 上的 `message` 事件监听器。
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
}) => {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const colorPalette = useUiStore((s) => s.colorPalette);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const invokePluginAction = usePluginStore((s) => s.invokePluginAction);
  const setPendingComposeQuote = usePluginStore((s) => s.setPendingComposeQuote);
  const refreshNonce = usePluginStore((s) => s.refreshNonceByPlugin[pluginId] ?? 0);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const handshakeDaemonId = useConnectionStore((s) => s.connection.handshake?.daemonId);

  const targetNodeId = (nodeId ?? '').trim() || focusedNodeId || '';
  const targetDaemonId =
    (daemonId ?? '').trim() ||
    (targetNodeId ? devicesById[targetNodeId]?.daemonId : undefined) ||
    handshakeDaemonId ||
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

  const pushThemeTokens = React.useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const themePayload = collectHostThemeTokens();
    const msg: PluginBridgeEnvelope = {
      channel: PLUGIN_IFRAME_CHANNEL,
      type: 'host:theme',
      payload: {
        ...themePayload,
        slot,
        pluginId,
      },
    };
    try {
      win.postMessage(msg, expectedOrigin);
    } catch {
      // 子帧尚未完成 origin 提交前静默忽略投递错误
    }
  }, [expectedOrigin, pluginId, slot]);

  React.useEffect(() => {
    pushThemeTokens();
  }, [resolvedTheme, colorPalette, resolvedMotionMode, pushThemeTokens]);

  React.useEffect(() => {
    if (refreshNonce === 0) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        {
          channel: PLUGIN_IFRAME_CHANNEL,
          type: 'host:event',
          payload: { event: 'refresh_view', nonce: refreshNonce, slot },
        } satisfies PluginBridgeEnvelope,
        expectedOrigin,
      );
    } catch {
      // 忽略页面卸载期间的跨域 postMessage 失败
    }
  }, [refreshNonce, expectedOrigin, slot]);

  React.useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) {
        return;
      }
      if (event.origin !== expectedOrigin) {
        return;
      }
      const data = event.data as Partial<PluginBridgeEnvelope> | null;
      if (!data || data.channel !== PLUGIN_IFRAME_CHANNEL || typeof data.type !== 'string') {
        return;
      }

      const reply = (payload: Record<string, unknown>) => {
        if (!data.id) return;
        try {
          iframeWin.postMessage(
            {
              channel: PLUGIN_IFRAME_CHANNEL,
              id: data.id,
              type: 'host:response',
              payload,
            } satisfies PluginBridgeEnvelope,
            expectedOrigin,
          );
        } catch {
          // 忽略已卸载分离的 iframe 帧
        }
      };

      if (data.type === 'ready') {
        pushThemeTokens();
        reply({ ok: true });
        return;
      }

      if (data.type === 'composeQuote') {
        const quote = typeof data.payload?.text === 'string' ? data.payload.text : '';
        if (quote) {
          setPendingComposeQuote(quote);
        }
        reply({ ok: Boolean(quote) });
        return;
      }

      if (data.type === 'callBackend') {
        const actionId =
          typeof data.payload?.actionId === 'string' ? data.payload.actionId : '';
        if (!actionId) {
          reply({ ok: false, error: 'actionId is required' });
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
            reply({ ok: Boolean(res?.ok), result: res });
          })
          .catch((err) => {
            reply({ ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    expectedOrigin,
    invokePluginAction,
    pluginId,
    pushThemeTokens,
    sessionId,
    setPendingComposeQuote,
    slot,
    workspaceRoot,
  ]);

  return (
    <iframe
      ref={iframeRef}
      title={`plugin-${pluginId}-${slot}`}
      data-slot="plugin-iframe-host"
      data-plugin-id={pluginId}
      data-plugin-slot={slot}
      src={src}
      sandbox="allow-scripts"
      onLoad={pushThemeTokens}
      className={className || 'h-full min-h-[260px] w-full rounded-lg border border-border bg-background'}
    />
  );
};

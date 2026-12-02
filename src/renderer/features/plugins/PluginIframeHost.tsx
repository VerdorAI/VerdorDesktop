import * as React from 'react';
import { detectRuntime } from '@/platform/runtime';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

export const PLUGIN_IFRAME_CHANNEL = 'verdor-plugin-v1';

const INJECTED_CSS_TOKENS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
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
  '--verdor-amber',
  '--verdor-ease',
  '--verdor-duration',
] as const;

export interface PluginIframeHostProps {
  pluginId: string;
  entry?: string;
  workspaceRoot?: string;
  sessionId?: string;
  slot: 'compact' | 'sheet';
  className?: string;
}

export interface PluginBridgeEnvelope {
  channel: typeof PLUGIN_IFRAME_CHANNEL;
  id?: string;
  type: string;
  payload?: Record<string, unknown>;
}

/**
 * Collects live computed theme & motion CSS custom properties from the host document
 * so sandboxed `ui.iframe@v1` frontends automatically match Verdor's active theme pack.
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
 * Computes the isolated iframe URL and expected strict `event.origin` for `ui.iframe@v1`.
 */
export function resolvePluginIframeTarget(
  pluginId: string,
  entry = './ui/index.html',
  workspaceRoot = '',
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
  return {
    src: `verdor-plugin://${encodeURIComponent(pluginId)}/${cleanEntry}${query}`,
    expectedOrigin: `verdor-plugin://${pluginId}`,
  };
}

/**
 * Sandboxed `ui.iframe@v1` host (`<iframe sandbox="allow-scripts">`):
 * - Strictly isolates plugin HTML/JS from `window.zephyr` and Electron preload.
 * - Validates `event.source === iframe.contentWindow` and `event.origin === expectedOrigin`
 *   on every `verdor-plugin-v1` postMessage frame.
 * - Streams live theme & motion CSS variables on mount and on every theme/motion switch.
 */
export const PluginIframeHost: React.FC<PluginIframeHostProps> = ({
  pluginId,
  entry = './ui/index.html',
  workspaceRoot = '',
  sessionId = '',
  slot,
  className,
}) => {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const invokePluginAction = usePluginStore((s) => s.invokePluginAction);
  const setPendingComposeQuote = usePluginStore((s) => s.setPendingComposeQuote);
  const refreshNonce = usePluginStore((s) => s.refreshNonceByPlugin[pluginId] ?? 0);

  const { src, expectedOrigin } = React.useMemo(
    () => resolvePluginIframeTarget(pluginId, entry, workspaceRoot),
    [pluginId, entry, workspaceRoot],
  );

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
      // Ignore if iframe has not finished committing its origin yet.
    }
  }, [expectedOrigin, pluginId, slot]);

  React.useEffect(() => {
    pushThemeTokens();
  }, [resolvedTheme, resolvedMotionMode, pushThemeTokens]);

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
      // Ignore cross-origin postMessage failure during unload.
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
          // Ignore detached iframe.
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
      className={className || 'h-full min-h-[260px] w-full rounded-xl border border-border bg-background'}
    />
  );
};

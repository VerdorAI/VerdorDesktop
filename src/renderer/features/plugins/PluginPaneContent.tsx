import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { PluginIframeHost } from './PluginIframeHost';
import { PluginTrustCard } from './PluginTrustCard';
import { SduiRenderer, type SduiActionContext } from './sdui/SduiRenderer';
import { buildPluginViewCacheKey } from './sdui/viewCache';

export interface PluginPaneContentProps {
  pluginId: string;
  slot: 'compact' | 'sheet';
  viewId?: string;
}

/**
 * Renders live plugin content inside a Right Side `compact` or `sheet` slot:
 * - Untrusted workspace plugins render `PluginTrustCard` for hash-pinned approval.
 * - `uiMode: "html"` plugins mount `PluginIframeHost` (`<iframe sandbox="allow-scripts">`).
 * - `uiMode: "declarative"` plugins fetch & cache SDUI `ViewDocument` via `(layoutHash, dataRev)`.
 */
export const PluginPaneContent: React.FC<PluginPaneContentProps> = ({
  pluginId,
  slot,
  viewId = 'main',
}) => {
  const plugin = usePluginStore((s) => s.plugins.find((p) => p.pluginId === pluginId));
  const cacheKey = buildPluginViewCacheKey(pluginId, viewId, slot);
  const cachedView = usePluginStore((s) => s.views[cacheKey]);
  const refreshNonce = usePluginStore((s) => s.refreshNonceByPlugin[pluginId] ?? 0);
  const loadPluginView = usePluginStore((s) => s.loadPluginView);
  const updateLocalViewState = usePluginStore((s) => s.updateLocalViewState);
  const invokePluginAction = usePluginStore((s) => s.invokePluginAction);
  const setPendingComposeQuote = usePluginStore((s) => s.setPendingComposeQuote);

  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const activeSessionId = useSessionStore((s) => s.activeSessionId ?? '');

  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const isHtmlMode =
    plugin?.rightSide?.uiMode === 'html' && plugin.abilitiesProvides.includes('ui.iframe@v1');
  const isSduiMode = !isHtmlMode && Boolean(plugin?.abilitiesProvides.includes('ui.sdui@v1'));

  const doLoad = React.useCallback(
    async (force = false) => {
      if (!plugin || !plugin.trusted || !plugin.enabled || !isSduiMode) return;
      setLoading(true);
      setError(null);
      try {
        await loadPluginView({
          pluginId,
          workspaceRoot,
          sessionId: activeSessionId,
          viewId,
          slot,
          force,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [plugin, isSduiMode, loadPluginView, pluginId, workspaceRoot, activeSessionId, viewId, slot],
  );

  React.useEffect(() => {
    void doLoad(false);
  }, [doLoad, refreshNonce]);

  const handleAction = React.useCallback(
    (act: SduiActionContext) => {
      if (act.actionKind === 'compose_quote') {
        try {
          const parsed = JSON.parse(act.payloadJson) as { text?: string };
          if (parsed.text) {
            setPendingComposeQuote(parsed.text);
          }
        } catch {
          // ignore
        }
        return;
      }
      if (act.actionKind === 'open_link') {
        try {
          const parsed = JSON.parse(act.payloadJson) as { url?: string };
          if (parsed.url && /^https?:\/\//i.test(parsed.url)) {
            window.open(parsed.url, '_blank', 'noopener,noreferrer');
          }
        } catch {
          // ignore
        }
        return;
      }
      void invokePluginAction({
        pluginId,
        workspaceRoot,
        sessionId: activeSessionId,
        viewId,
        slot,
        actionId: act.actionId,
        payloadJson: act.payloadJson,
        cursor: act.cursor,
      });
    },
    [invokePluginAction, pluginId, workspaceRoot, activeSessionId, viewId, slot, setPendingComposeQuote],
  );

  if (!plugin) {
    return (
      <div className="rounded-xl border border-dashed border-border p-3 text-[12px] text-muted-foreground">
        已挂载插件槽位（{pluginId}），正在等待宿主清单同步…
      </div>
    );
  }

  if (!plugin.trusted || plugin.state === 'untrusted') {
    return <PluginTrustCard plugin={plugin} />;
  }

  if (!plugin.enabled) {
    return (
      <div className="rounded-xl border border-border bg-muted/40 p-3 text-[12px] text-muted-foreground">
        插件 {plugin.displayName} 当前已禁用{plugin.lastError ? `：${plugin.lastError}` : ''}。
      </div>
    );
  }

  if (isHtmlMode) {
    return (
      <PluginIframeHost
        pluginId={plugin.pluginId}
        entry={plugin.rightSide?.entry}
        workspaceRoot={plugin.workspaceRoot || workspaceRoot}
        sessionId={activeSessionId}
        slot={slot}
      />
    );
  }

  if (cachedView) {
    return (
      <div className="space-y-2">
        <SduiRenderer
          document={cachedView.document}
          state={cachedView.state}
          onStateChange={(k, v) => updateLocalViewState(pluginId, viewId, slot, k, v)}
          onAction={handleAction}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 text-[12px] text-muted-foreground">
      <span>{error ? `加载失败：${error}` : loading ? '正在加载插件视图…' : '暂无视图数据'}</span>
      <button
        type="button"
        onClick={() => void doLoad(true)}
        className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground cursor-pointer hover:text-primary"
      >
        <RefreshCw className="size-3" />
        <span>刷新</span>
      </button>
    </div>
  );
};

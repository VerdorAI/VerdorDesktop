import * as React from 'react';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { presentError } from '@/lib/presentError';
import { RefreshCw } from 'lucide-react';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { PluginIframeHost } from './PluginIframeHost';
import { PluginTrustCard } from './PluginTrustCard';
import { SduiRenderer, type SduiActionContext } from './sdui/SduiRenderer';
import { buildPluginViewCacheKey } from './sdui/viewCache';

// ==============================
// 导出插件面板容器属性
// ==============================

/**
 * {@link PluginPaneContent} 右侧栏插件内容容器的输入属性。
 */
export interface PluginPaneContentProps {
  /** 待渲染插件的唯一标识。 */
  pluginId: string;
  /** 面板挂载槽位（`'compact'` 紧凑侧栏或 `'sheet'` 展开抽屉）。 */
  slot: 'compact' | 'sheet';
  /**
   * 声明式插件视图标识，未指定时默认加载主视图。
   *
   * @defaultValue `'main'`
   */
  viewId?: string;
}

// ==============================
// 导出插件面板内容分发组件
// ==============================

/**
 * `[Renderer]` 在右侧栏 `compact` 或 `sheet` 槽位中按安全门控与 UI 模式分发渲染插件内容。
 *
 * @remarks
 * 本组件依赖全局 {@link usePluginStore}、{@link useSessionStore} 与 {@link useWorkspaceStore}：
 * 1. 清单尚未同步时展示占位等待提示；
 * 2. 未受信任工作区插件强制渲染 {@link PluginTrustCard} 等待哈希信任审批，已禁用插件展示停用说明；
 * 3. `uiMode === 'html'` 且具备 `ui.iframe@v1` 能力的插件挂载 {@link PluginIframeHost} 沙箱视图；
 * 4. 具备 `ui.sdui@v1` 能力的声明式插件通过 `loadPluginView` 协商加载视图快照并交由 {@link SduiRenderer}
 *    渲染，同时负责分发 `compose_quote`、`open_link`（仅允许 `http:` / `https:` 且附加 `noopener,noreferrer`）
 *    与 `call_plugin_action` 交互动作。
 *
 * @param props - 面板容器配置属性，详见 {@link PluginPaneContentProps}
 * @returns 根据插件状态与 UI 模式切换的面板内容元素
 */
export const PluginPaneContent: React.FC<PluginPaneContentProps> = ({
  pluginId,
  slot,
  viewId = 'main',
}) => {
  const plugin = usePluginStore((s) => s.plugins.find((p) => p.pluginId === pluginId));
  const cacheKey = buildPluginViewCacheKey(pluginId, viewId, slot);
  const cachedView = usePluginStore((s) => s.views[cacheKey]);
  const deferredCachedView = useSafeDeferredValue(cachedView);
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
    if (!isBrowserAsyncRenderRuntime()) {
      void doLoad(false);
      return;
    }
    return scheduleAfterPaintTransition(() => {
      void doLoad(false);
    }, 1);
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
          // 忽略格式异常的引用载荷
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
          // 忽略格式异常的外链打开载荷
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
      <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">
        已挂载插件槽位（{pluginId}），正在等待宿主清单同步…
      </div>
    );
  }

  if (!plugin.trusted || plugin.state === 'untrusted') {
    return <PluginTrustCard plugin={plugin} />;
  }

  if (!plugin.enabled) {
    return (
      <div className="rounded-lg border border-border bg-muted/40 p-3 text-[12px] text-muted-foreground">
        插件 {plugin.displayName} 当前已禁用{plugin.lastError ? `：${presentError(plugin.lastError).message}` : ''}。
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

  if (deferredCachedView) {
    return (
      <div className="space-y-2">
        <SduiRenderer
          document={deferredCachedView.document}
          state={deferredCachedView.state}
          onStateChange={(k, v) => updateLocalViewState(pluginId, viewId, slot, k, v)}
          onAction={handleAction}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-[12px] text-muted-foreground">
      <span>{error ? `加载失败：${presentError(error).message}` : loading ? '正在加载插件视图…' : '暂无视图数据'}</span>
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

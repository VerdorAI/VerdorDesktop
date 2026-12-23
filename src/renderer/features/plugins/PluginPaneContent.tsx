import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { AlertTriangle, KeyRound, RefreshCw } from 'lucide-react';
import { ERROR_REASONS } from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { useConnectionStore } from '@/stores/connection.store';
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
  /** 可选打开插件详情/凭据配置的快捷跳转回调（用于 `PLUGIN_SECRET_REQUIRED` 等恢复动作）。 */
  onOpenPluginDetail?: (pluginId: string) => void;
}

// ==============================
// 私有结构化错误负载辅助
// ==============================

interface PluginStructuredErrorState {
  readonly raw: unknown;
  readonly errorReason?: string;
  readonly errorMetadata?: Readonly<Record<string, string>>;
}

function presentPluginError(errState: PluginStructuredErrorState | null) {
  if (!errState) return null;
  if (errState.errorReason) {
    return presentStructuredError({
      errorReason: errState.errorReason,
      errorMetadata: errState.errorMetadata,
      fallbackMessage:
        typeof errState.raw === 'string'
          ? errState.raw
          : errState.raw instanceof Error
            ? errState.raw.message
            : '',
    });
  }
  return presentError(errState.raw);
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
 *    与 `call_plugin_action` 交互动作；命中 `PLUGIN_SECRET_REQUIRED` 时自动挂载前往配置令牌快捷恢复入口。
 *
 * @param props - 面板容器配置属性，详见 {@link PluginPaneContentProps}
 * @returns 根据插件状态与 UI 模式切换的面板内容元素
 */
export const PluginPaneContent: React.FC<PluginPaneContentProps> = ({
  pluginId,
  slot,
  viewId = 'main',
  onOpenPluginDetail,
}) => {
  const { t, i18n } = useAppTranslation(['errors', 'market']);
  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = null;
  }
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);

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
  const [error, setError] = React.useState<PluginStructuredErrorState | null>(null);
  const [actionError, setActionError] = React.useState<PluginStructuredErrorState | null>(null);

  const isHtmlMode =
    plugin?.rightSide?.uiMode === 'html' && plugin.abilitiesProvides.includes('ui.iframe@v1');
  const isSduiMode = !isHtmlMode && Boolean(plugin?.abilitiesProvides.includes('ui.sdui@v1'));

  const handleOpenPluginDetail = React.useCallback(() => {
    if (onOpenPluginDetail) {
      onOpenPluginDetail(pluginId);
      return;
    }
    if (router && activeNodeId) {
      void router.navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: activeNodeId } as never,
        search: {
          view: 'installed',
          tab: 'plugins',
          plugin: pluginId,
        } as never,
      });
    }
  }, [activeNodeId, onOpenPluginDetail, pluginId, router]);

  const canOpenPluginDetail = Boolean(onOpenPluginDetail || (router && activeNodeId));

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
        setError({ raw: err });
      } finally {
        setLoading(false);
      }
    },
    [plugin, isSduiMode, loadPluginView, pluginId, workspaceRoot, activeSessionId, viewId, slot],
  );

  const prevContextRef = React.useRef<string>('');
  const prevRefreshNonceRef = React.useRef<number>(refreshNonce);

  React.useEffect(() => {
    const contextSig = `${activeSessionId}::${workspaceRoot}`;
    const shouldForce =
      (prevContextRef.current !== '' && prevContextRef.current !== contextSig) ||
      prevRefreshNonceRef.current !== refreshNonce;
    prevContextRef.current = contextSig;
    prevRefreshNonceRef.current = refreshNonce;

    if (!isBrowserAsyncRenderRuntime()) {
      void doLoad(shouldForce);
      return;
    }
    return scheduleAfterPaintTransition(() => {
      void doLoad(shouldForce);
    }, 1);
  }, [doLoad, refreshNonce, activeSessionId, workspaceRoot]);

  const handleAction = React.useCallback(
    (act: SduiActionContext) => {
      setActionError(null);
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
      })
        .then((res) => {
          if (res && !res.ok) {
            setActionError({
              raw: res.errorMessage || '',
              ...(res.errorReason ? { errorReason: res.errorReason } : {}),
              ...(res.errorMetadata ? { errorMetadata: res.errorMetadata } : {}),
            });
          }
        })
        .catch((err) => {
          setActionError({ raw: err });
        });
    },
    [invokePluginAction, pluginId, workspaceRoot, activeSessionId, viewId, slot, setPendingComposeQuote],
  );

  const presentedLoadError = React.useMemo(
    () => presentPluginError(error),
    [error, i18n.language],
  );
  const presentedActionError = React.useMemo(
    () => presentPluginError(actionError),
    [actionError, i18n.language],
  );

  if (!plugin) {
    return (
      <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">
        {t('market:plugins.pane.waitingManifest', { pluginId })}
      </div>
    );
  }

  if (!plugin.trusted || plugin.state === 'untrusted') {
    return <PluginTrustCard plugin={plugin} />;
  }

  if (!plugin.enabled) {
    return (
      <div className="rounded-lg border border-border bg-muted/40 p-3 text-[12px] text-muted-foreground">
        {t('market:plugins.pane.disabled', {
          name: plugin.displayName,
          reason: plugin.lastError ? `: ${presentError(plugin.lastError).message}` : '',
        })}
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
        {actionError ? (
          <div
            role="alert"
            data-slot="plugin-pane-action-error"
            data-error-reason={presentedActionError?.reason}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <ErrorMessage
                error={actionError.raw}
                errorReason={actionError.errorReason}
                errorMetadata={actionError.errorMetadata}
              />
            </div>
            {presentedActionError?.reason === ERROR_REASONS.PLUGIN_SECRET_REQUIRED &&
            canOpenPluginDetail ? (
              <button
                type="button"
                data-slot="plugin-secret-config-btn"
                onClick={handleOpenPluginDetail}
                className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 text-[11.5px] font-medium text-primary tx-fast hover:bg-primary/16"
              >
                <KeyRound className="size-3" strokeWidth={1.75} />
                <span>{t('actions.configurePluginToken')}</span>
              </button>
            ) : null}
          </div>
        ) : null}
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
    <div
      data-slot="plugin-pane-empty-or-error"
      data-error-reason={presentedLoadError?.reason}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-[12px] text-muted-foreground"
    >
      <span className="min-w-0 flex-1">
        {error ? (
          <ErrorMessage
            error={error.raw}
            errorReason={error.errorReason}
            errorMetadata={error.errorMetadata}
          />
        ) : loading ? (
          t('market:plugins.pane.loadingView')
        ) : (
          t('market:plugins.pane.noViewData')
        )}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        {presentedLoadError?.reason === ERROR_REASONS.PLUGIN_SECRET_REQUIRED &&
        canOpenPluginDetail ? (
          <button
            type="button"
            data-slot="plugin-secret-config-btn"
            onClick={handleOpenPluginDetail}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 text-[11px] font-medium text-primary tx-fast hover:bg-primary/16"
          >
            <KeyRound className="size-3" strokeWidth={1.75} />
            <span>{t('actions.configurePluginToken')}</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void doLoad(true)}
          className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground cursor-pointer hover:text-primary"
        >
          <RefreshCw className="size-3" />
          <span>{t('market:plugins.pane.refresh')}</span>
        </button>
      </div>
    </div>
  );
};

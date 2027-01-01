/**
 * `[Renderer]` 右侧栏插件内容分发容器模块（`design/0078` v2.1、`design/0091` 与 `spec/0005`）。
 *
 * @remarks
 * 承接插件在 `compact` / `sheet` 槽位中的信任门控、`ui.iframe@v1` 与 `ui.sdui@v1` 分发、
 * 五段式视图缓存与无闪烁 SWR、原槽位刷新去重（`consumeDirectPluginRefreshNonce`）、
 * Keep-Alive 久离切回超期静默刷新以及 `ui:navigate` / `open_window` 动作路由。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import { AlertTriangle, KeyRound, RefreshCw } from 'lucide-react';
import { ERROR_REASONS, type PluginUiNavigateTargetDto } from '@shared/types/index';
import { useConversationEntranceGateSelector } from '@/app/layout/conversationEntranceGate';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  consumeDirectPluginRefreshNonce,
  getPluginScopeDirtyAt,
  getPluginViewLastValidatedAt,
  usePluginStore,
} from '@/stores/plugin.store';
import { derivePluginViewTabInitialState, useUiStore } from '@/stores/ui.store';
import { PluginIframeHost } from './PluginIframeHost';
import { PluginTrustCard } from './PluginTrustCard';
import {
  useActivePluginDaemonKey,
  type SduiHostContextValue,
} from './sdui/primitives/context';
import { useEffectivePluginScope } from './sdui/primitives/effectivePluginScope';
import { useSduiBlurTransition } from './sdui/primitives/SduiBlurTransition';
import {
  isMatchingJumpView,
  peekPendingSduiThreadJump,
  SDUI_THREAD_JUMP_EVENT,
  type SduiThreadJumpEventDetail,
} from './sdui/primitives/threadJumpCoordinator';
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
  /** 所属右侧分栏索引（`0` 为主卡，`1` 为副卡）。 */
  paneIdx?: 0 | 1;
  /** 是否处于全出血无框 `edge` 模式。 */
  edgeChrome?: boolean;
  /**
   * 可选与主详情 Sheet 共享 `localViewState` 的目标视图 ID（如右侧 `:rail` 语境导航轨绑定左侧 `sheetViewId`）。
   */
  sharedStateViewId?: string;
  /**
   * 当目标 `viewId`（如 `${sheetViewId}:rail`）未在插件端实现或返回空文档时，自动回退至 `'main'` 列表视图。
   *
   * @defaultValue false
   */
  fallbackToMainOnMissing?: boolean;
  /** 当 `fallbackToMainOnMissing` 回退至 `'main'` 状态变化时通知外部壳层。 */
  onFallbackToMainChange?: (fellBack: boolean) => void;
  /** 可选打开插件详情/凭据配置的快捷跳转回调（用于 `PLUGIN_SECRET_REQUIRED` 等恢复动作）。 */
  onOpenPluginDetail?: (pluginId: string) => void;
  /** 当前插件槽位是否处于真实可见态（用于 Keep-Alive 切回超期 SWR 与轮询暂停门控，缺省 `true`）。 */
  isSlotVisible?: boolean;
  /** 可选由宿主注入至紧凑视图首行 `toolbar` 右侧的尾部控件（如收起态「主视图 / 标签页」切换按钮组）。 */
  toolbarTrailing?: React.ReactNode;
  /** 可选由宿主注入替代紧凑视图首行 `toolbar` 下方主体的覆盖内容。 */
  compactBodyOverlay?: React.ReactNode;
  /** 与 `compactBodyOverlay` 搭配的过渡键值。 */
  compactBodyModeKey?: string;
  /** 仅渲染 `:rail` 顶部持久导航头（供镜像双栏 `git_graph` 复用于右栏顶部）。 */
  railHeaderOnly?: boolean;
  /** 镜像双栏 `git_graph` 统一接管整卡时的右栏宽度（px）。 */
  mirroredSplitRightWidthPx?: number;
  /** 镜像双栏 `git_graph` 统一接管整卡时注入右栏顶部的 `:rail` 导航头。 */
  mirroredSplitRightHeader?: React.ReactNode;
}

// ==============================
// 私有结构化错误与载荷解析辅助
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

function parseActionPayloadObject(payloadJson: string): Record<string, unknown> {
  if (!payloadJson || !payloadJson.trim()) return {};
  try {
    const parsed = JSON.parse(payloadJson);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseNavigateTargetPayload(raw: Record<string, unknown>): PluginUiNavigateTargetDto | null {
  const relativePath = String(raw.relativePath ?? raw.relative_path ?? raw.path ?? '').trim();
  if (!relativePath) return null;
  return {
    module: raw.module === 'git' ? 'git' : 'files',
    mountId: String(raw.mountId ?? raw.mount_id ?? '').trim(),
    relativePath,
    line: Math.max(0, Math.trunc(Number(raw.line ?? 0) || 0)),
    staged: Boolean(raw.staged),
  };
}

// ==============================
// 导出插件面板内容分发组件
// ==============================

/**
 * `[Renderer]` 在右侧栏 `compact` 或 `sheet` 槽位中按安全门控与 UI 模式分发渲染插件内容。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005`：
 * 1. 采用五段式作用域隔离键（`nodeKey + workspaceScope + pluginId + viewId + slot`）读取视图缓存；
 * 2. SWR 无闪烁刷新：`deferredCachedView` 已存在时后台重拉期间绝不回退骨架屏，仅由 `revalidatingByViewKey` 驱动微弱脉搏指示；
 * 3. 首次展开 Sheet 尚未拿到远端视图时，优先展示 `optimisticSheetByPlugin[pluginId]` 乐观头信息与语义骨架；
 * 4. 支持 `:rail` 语境导航轨与主画幅共享 `localViewState`（0ms 纯本地联动）及缺失 `:rail` 时优雅回退 `'main'`；
 * 5. 统一派发 `compose_quote`、`open_link`、`close_sheet`、`open_sheet`、`ui_navigate` 与 `call_plugin_action`。
 *
 * @param props - 面板容器配置属性，详见 {@link PluginPaneContentProps}
 * @returns 根据插件状态与 UI 模式切换的面板内容元素
 */
export const PluginPaneContent: React.FC<PluginPaneContentProps> = ({
  pluginId,
  slot,
  viewId = 'main',
  paneIdx = 0,
  edgeChrome = false,
  sharedStateViewId,
  fallbackToMainOnMissing = false,
  onFallbackToMainChange,
  onOpenPluginDetail,
  isSlotVisible = true,
  toolbarTrailing,
  compactBodyOverlay,
  compactBodyModeKey,
  railHeaderOnly = false,
  mirroredSplitRightWidthPx,
  mirroredSplitRightHeader,
}) => {
  const { t, i18n } = useAppTranslation(['errors', 'market']);
  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = null;
  }
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const daemonKey = useActivePluginDaemonKey();
  const {
    workspaceRoot,
    sessionId: activeSessionId,
    repoIds,
    repoIdsKey,
    workspaceScope,
  } = useEffectivePluginScope();
  const isEntranceDeferred = useConversationEntranceGateSelector((snap) =>
    Boolean(
      activeSessionId &&
        snap.active &&
        snap.mode !== 'welcome-handoff' &&
        snap.sessionId === activeSessionId,
    ),
  );
  const effectiveSlotVisible = isSlotVisible && !isEntranceDeferred;

  const [missingRailViewId, setMissingRailViewId] = React.useState<string | null>(null);
  const isFallingBackToMain = Boolean(
    fallbackToMainOnMissing && viewId !== 'main' && missingRailViewId === viewId,
  );
  const effectiveViewId = isFallingBackToMain ? 'main' : viewId;

  React.useEffect(() => {
    onFallbackToMainChange?.(isFallingBackToMain);
  }, [isFallingBackToMain, onFallbackToMainChange]);

  const plugin = usePluginStore((s) => s.plugins.find((p) => p.pluginId === pluginId));
  const scopedCacheKey = buildPluginViewCacheKey({
    nodeKey: daemonKey,
    workspaceScope,
    pluginId,
    viewId: effectiveViewId,
    slot,
  });
  const compatCacheKey = buildPluginViewCacheKey(pluginId, effectiveViewId, slot);
  const cachedView = usePluginStore(
    (s) =>
      s.views[scopedCacheKey] ??
      (workspaceScope === '__global__' ? s.views[compatCacheKey] : undefined),
  );
  const deferredCachedView = useSafeDeferredValue(cachedView);

  // 将非 PR/Issue 视图（如 Commit、Workflow Run、Stack）水合后的文档标题同步至右侧插件多视图标签栏。
  React.useEffect(() => {
    if (slot !== 'sheet') return;
    const docTitle = cachedView?.document?.title?.trim();
    if (!docTitle || !pluginId || !effectiveViewId || effectiveViewId === 'main') return;
    useUiStore.getState().updatePluginViewTabMetaInPane(paneIdx, pluginId, effectiveViewId, {
      title: docTitle,
    });
  }, [cachedView?.document?.title, effectiveViewId, paneIdx, pluginId, slot]);

  const activeSharedSheetId =
    sharedStateViewId && !isFallingBackToMain ? sharedStateViewId : '';
  const sharedSheetScopedKey = activeSharedSheetId
    ? buildPluginViewCacheKey({
        nodeKey: daemonKey,
        workspaceScope,
        pluginId,
        viewId: activeSharedSheetId,
        slot: 'sheet',
      })
    : '';
  const sharedSheetCompatKey = activeSharedSheetId
    ? buildPluginViewCacheKey(pluginId, activeSharedSheetId, 'sheet')
    : '';
  const sharedSheetView = usePluginStore((s) =>
    activeSharedSheetId
      ? (s.views[sharedSheetScopedKey] ??
        (workspaceScope === '__global__' ? s.views[sharedSheetCompatKey] : undefined))
      : undefined,
  );

  const isRevalidating = usePluginStore((s) =>
    Boolean(
      s.revalidatingByViewKey[scopedCacheKey] ||
        (workspaceScope === '__global__' && s.revalidatingByViewKey[compatCacheKey]),
    ),
  );
  const optimisticSheet = usePluginStore((s) => s.optimisticSheetByPlugin[pluginId] ?? null);
  const refreshNonce = usePluginStore((s) => s.refreshNonceByPlugin[pluginId] ?? 0);
  const loadPluginView = usePluginStore((s) => s.loadPluginView);
  const updateLocalViewState = usePluginStore((s) => s.updateLocalViewState);
  const invokePluginAction = usePluginStore((s) => s.invokePluginAction);
  const setPendingComposeQuote = usePluginStore((s) => s.setPendingComposeQuote);

  const pendingSharedStateRef = React.useRef<Record<string, unknown>>({});
  const [loading, setLoading] = React.useState(false);
  const [isManualRefreshing, setIsManualRefreshing] = React.useState(false);
  const [inlineEditCount, setInlineEditCount] = React.useState(0);
  const [error, setError] = React.useState<PluginStructuredErrorState | null>(null);
  const [actionError, setActionError] = React.useState<PluginStructuredErrorState | null>(null);
  const prevSlotVisibleRef = React.useRef<boolean>(effectiveSlotVisible);
  const lastValidatedAtRef = React.useRef<number>(cachedView?.updatedAt ?? 0);

  const reportInlineEditing = React.useCallback((editing: boolean) => {
    setInlineEditCount((prev) => Math.max(0, prev + (editing ? 1 : -1)));
  }, []);

  const isHtmlMode =
    plugin?.rightSide?.uiMode === 'html' && plugin.abilitiesProvides.includes('ui.iframe@v1');
  const isSduiMode = !isHtmlMode && Boolean(plugin?.abilitiesProvides.includes('ui.sdui@v1'));

  // 当右侧 :rail 在左侧 Sheet 尚未完成首次水合前已发生本地状态切换时，待 Sheet 落库立即追平补丁。
  React.useEffect(() => {
    if (!activeSharedSheetId || !sharedSheetView) return;
    const pendingEntries = Object.entries(pendingSharedStateRef.current);
    if (pendingEntries.length === 0) return;
    pendingSharedStateRef.current = {};
    for (const [k, v] of pendingEntries) {
      updateLocalViewState(pluginId, activeSharedSheetId, 'sheet', k, v, workspaceScope);
    }
  }, [activeSharedSheetId, pluginId, sharedSheetView, updateLocalViewState, workspaceScope]);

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

  const prevRefreshNonceRef = React.useRef<number>(refreshNonce);
  const pendingHiddenRefreshNonceRef = React.useRef<number | null>(null);
  const loadGenRef = React.useRef<number>(0);

  const doLoad = React.useCallback(
    async (force = false, consumedNonce?: number) => {
      if (!plugin || !plugin.trusted || !plugin.enabled || !isSduiMode) return;
      const gen = loadGenRef.current + 1;
      loadGenRef.current = gen;
      if (consumedNonce !== undefined) {
        prevRefreshNonceRef.current = consumedNonce;
      }
      const probingContextualRail =
        fallbackToMainOnMissing && !isFallingBackToMain && effectiveViewId !== 'main';
      setLoading(true);
      setError(null);
      try {
        const entry = await loadPluginView({
          pluginId,
          workspaceRoot,
          sessionId: activeSessionId,
          ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
          viewId: effectiveViewId,
          slot,
          force,
        });
        if (loadGenRef.current !== gen) return;
        if (entry) {
          lastValidatedAtRef.current = entry.updatedAt || Date.now();
        }
        if (
          probingContextualRail &&
          (!entry ||
            (!entry.document.root &&
              !entry.document.title &&
              entry.document.footerActions.length === 0))
        ) {
          setMissingRailViewId(viewId);
        }
      } catch (err) {
        if (loadGenRef.current !== gen) return;
        if (probingContextualRail) {
          setMissingRailViewId(viewId);
        } else {
          setError({ raw: err });
        }
      } finally {
        if (loadGenRef.current === gen) {
          setLoading(false);
        }
      }
    },
    [
      activeSessionId,
      effectiveViewId,
      fallbackToMainOnMissing,
      isFallingBackToMain,
      isSduiMode,
      loadPluginView,
      plugin,
      pluginId,
      repoIds,
      slot,
      viewId,
      workspaceRoot,
    ],
  );

  React.useEffect(() => {
    // 仅当收到显式 refreshNonce 失效信号时才穿透 staleAfterMs 强制重拉；
    // 若该 nonce 正是由本槽位刚同步返回 UpdatedDocument 的 refresh 动作递增，跳过二次重复 GetView。
    const shouldForce = prevRefreshNonceRef.current !== refreshNonce;
    if (shouldForce && consumeDirectPluginRefreshNonce(scopedCacheKey, refreshNonce)) {
      prevRefreshNonceRef.current = refreshNonce;
      lastValidatedAtRef.current = Date.now();
      return;
    }

    // 若槽位当前处于不可见态（如保活隐藏或右侧栏收起）或正处于对话优先入场门禁期，
    // 即使尚无缓存也严禁抢发 GetPluginView RPC，待槽位可见且门禁释放后再统一拉取（P0-5）。
    if (!effectiveSlotVisible) {
      if (shouldForce) {
        pendingHiddenRefreshNonceRef.current = refreshNonce;
      }
      prevRefreshNonceRef.current = refreshNonce;
      return;
    }

    // 若之前在不可见/门禁期暂存了强刷 nonce 且当前无缓存，由本主加载 Effect 一次性消费并拉取（避免与下方 SWR Effect 双发 RPC，P1-3）。
    const pendingNonce = !cachedView ? pendingHiddenRefreshNonceRef.current : null;
    if (pendingNonce !== null) {
      pendingHiddenRefreshNonceRef.current = null;
    }
    const effectiveForce = shouldForce || pendingNonce !== null;
    const effectiveNonce = pendingNonce ?? refreshNonce;

    if (!isBrowserAsyncRenderRuntime() || !cachedView) {
      void doLoad(effectiveForce, effectiveNonce);
      return () => {
        loadGenRef.current += 1;
      };
    }
    const cancelScheduled = scheduleAfterPaintTransition(() => {
      void doLoad(effectiveForce, effectiveNonce);
    }, 1);
    return () => {
      cancelScheduled();
      loadGenRef.current += 1;
    };
  }, [activeSessionId, daemonKey, doLoad, effectiveSlotVisible, effectiveViewId, refreshNonce, repoIdsKey, scopedCacheKey, workspaceRoot, workspaceScope]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep-Alive 切回可见或对话入场门禁释放（false -> true）：无缓存首次拉取已由主加载 Effect 独占处理，
  // 本 Effect 仅负责已有缓存的脏态/超期 SWR 静默重验，杜绝同 commit 双发 GetPluginView（P1-3）。
  React.useEffect(() => {
    const wasVisible = prevSlotVisibleRef.current;
    prevSlotVisibleRef.current = effectiveSlotVisible;
    if (wasVisible || !effectiveSlotVisible) return;
    if (!plugin || !plugin.trusted || !plugin.enabled || !isSduiMode || !cachedView) return;

    const pendingNonce = pendingHiddenRefreshNonceRef.current;
    pendingHiddenRefreshNonceRef.current = null;
    const lastCheck = Math.max(
      lastValidatedAtRef.current,
      cachedView.updatedAt ?? 0,
      getPluginViewLastValidatedAt(scopedCacheKey),
    );
    const dirtyAt = getPluginScopeDirtyAt(daemonKey, workspaceScope, pluginId);
    if (pendingNonce !== null || (dirtyAt > 0 && dirtyAt > lastCheck)) {
      void doLoad(true, pendingNonce ?? undefined);
      return;
    }

    const staleMs =
      cachedView.document.staleAfterMs && cachedView.document.staleAfterMs > 0
        ? cachedView.document.staleAfterMs
        : 30_000;
    if (lastCheck > 0 && Date.now() - lastCheck < staleMs) return;
    void doLoad(false);
  }, [cachedView, daemonKey, doLoad, effectiveSlotVisible, isSduiMode, plugin, pluginId, scopedCacheKey, workspaceScope]);

  const handleStateChange = React.useCallback(
    (stateKey: string, value: unknown) => {
      updateLocalViewState(pluginId, effectiveViewId, slot, stateKey, value, workspaceScope);
      if (activeSharedSheetId) {
        if (sharedSheetView) {
          updateLocalViewState(pluginId, activeSharedSheetId, 'sheet', stateKey, value, workspaceScope);
        } else {
          pendingSharedStateRef.current[stateKey] = value;
        }
      } else if (slot === 'sheet' && effectiveViewId && !effectiveViewId.endsWith(':rail')) {
        // Sheet 侧更新共享状态（如讨论行批注跳「变更」Tab 或定位 active_file）时，
        // 同步镜像更新已缓存的配对 :rail（compact）状态，保证跨槽位动作的 stateJson 始终一致。
        updateLocalViewState(
          pluginId,
          `${effectiveViewId}:rail`,
          'compact',
          stateKey,
          value,
          workspaceScope,
        );
      }
    },
    [activeSharedSheetId, effectiveViewId, pluginId, sharedSheetView, slot, updateLocalViewState, workspaceScope],
  );

  // 当携带评论/审查锚点的外部链接定位到当前 Sheet 时，若当前停留在变更/提交/检查子页，自动切回概览页以挂载讨论流并滚动落位。
  // 每个 pending.seq 至多触发一次自动切页，避免目标锚点不存在时 20s TTL 内锁死用户手动切往变更/提交/检查子页。
  const appliedJumpSeqRef = React.useRef<string | null>(null);
  const currentDetailTabRef = React.useRef<unknown>(cachedView?.state?.detail_tab);
  currentDetailTabRef.current = cachedView?.state?.detail_tab;
  React.useEffect(() => {
    if (slot !== 'sheet' || !effectiveViewId) return;
    const ensureOverviewForJump = (seqKey: string) => {
      if (appliedJumpSeqRef.current === seqKey) return;
      appliedJumpSeqRef.current = seqKey;
      const currentTab = currentDetailTabRef.current;
      if (typeof currentTab === 'string' && currentTab && currentTab !== 'overview') {
        handleStateChange('detail_tab', 'overview');
      }
    };
    const initialPending = peekPendingSduiThreadJump(effectiveViewId);
    if (initialPending) {
      ensureOverviewForJump(`${effectiveViewId}:${initialPending.seq}`);
    }
    if (typeof window === 'undefined') return;
    const onJump = (ev: Event) => {
      const detail = (ev as CustomEvent<SduiThreadJumpEventDetail>).detail;
      if (!detail?.anchorId) return;
      if (isMatchingJumpView(detail.viewId, effectiveViewId)) {
        const queued = peekPendingSduiThreadJump(effectiveViewId);
        const seqKey = queued
          ? `${effectiveViewId}:${queued.seq}`
          : `${effectiveViewId}:ev:${detail.anchorId}:${Date.now()}`;
        ensureOverviewForJump(seqKey);
      }
    };
    window.addEventListener(SDUI_THREAD_JUMP_EVENT, onJump);
    return () => {
      window.removeEventListener(SDUI_THREAD_JUMP_EVENT, onJump);
    };
  }, [effectiveViewId, handleStateChange, slot]);

  const handleAction = React.useCallback(
    async (act: SduiActionContext): Promise<boolean> => {
      setActionError(null);
      if (act.actionKind === 'compose_quote') {
        const parsed = parseActionPayloadObject(act.payloadJson);
        if (typeof parsed.text === 'string' && parsed.text) {
          setPendingComposeQuote(parsed.text);
        }
        return true;
      }
      if (act.actionKind === 'open_link') {
        const parsed = parseActionPayloadObject(act.payloadJson);
        if (typeof parsed.url === 'string' && /^https?:\/\//i.test(parsed.url)) {
          window.open(parsed.url, '_blank', 'noopener,noreferrer');
        }
        return true;
      }
      if (act.actionKind === 'close_sheet') {
        usePluginStore.getState().setOptimisticPluginSheet(pluginId, null);
        useUiStore.getState().collapsePaneSheet(paneIdx);
        return true;
      }
      if (act.actionKind === 'open_sheet') {
        const parsed = parseActionPayloadObject(act.payloadJson);
        const targetViewId = String(parsed.openViewId ?? parsed.viewId ?? '').trim();
        if (targetViewId) {
          const optimisticTitle =
            typeof (parsed.optimisticTitle ?? parsed.title) === 'string'
              ? String(parsed.optimisticTitle ?? parsed.title)
              : undefined;
          const optimisticSubtitle =
            typeof (parsed.optimisticSubtitle ?? parsed.subtitle) === 'string'
              ? String(parsed.optimisticSubtitle ?? parsed.subtitle)
              : undefined;
          const skeletonKind =
            typeof parsed.skeletonKind === 'string' ? parsed.skeletonKind : undefined;
          const entityObj =
            parsed.pluginEntity && typeof parsed.pluginEntity === 'object' && !Array.isArray(parsed.pluginEntity)
              ? (parsed.pluginEntity as Record<string, unknown>)
              : null;
          const canonicalUrl =
            typeof (entityObj?.canonicalUrl ?? parsed.canonicalUrl ?? parsed.url) === 'string'
              ? String(entityObj?.canonicalUrl ?? parsed.canonicalUrl ?? parsed.url).trim() || undefined
              : undefined;
          const targetKey =
            typeof (entityObj?.targetKey ?? parsed.targetKey) === 'string'
              ? String(entityObj?.targetKey ?? parsed.targetKey).trim() || undefined
              : undefined;
          const entityKind =
            typeof parsed.kind === 'string' && parsed.kind.trim()
              ? parsed.kind.trim().toLowerCase()
              : undefined;
          const rawState = typeof parsed.state === 'string' ? parsed.state : undefined;
          const rawIcon = typeof parsed.icon === 'string' ? parsed.icon : undefined;
          const entityState = derivePluginViewTabInitialState(rawState, rawIcon) || undefined;
          useUiStore.getState().openPluginInPane(paneIdx, `plugin:${pluginId}`, {
            viewId: targetViewId,
            openSheet: true,
            optimisticTitle,
            optimisticSubtitle,
            skeletonKind,
            canonicalUrl,
            targetKey,
            entityKind,
            entityState,
          });
        }
        if (!parsed.callBackend || !act.actionId) {
          return true;
        }
      }
      if (act.actionKind === 'ui_navigate' || act.actionKind === 'ui:navigate') {
        const target = parseNavigateTargetPayload(parseActionPayloadObject(act.payloadJson));
        if (target) {
          useUiStore.getState().executePluginNavigateTarget(target, paneIdx);
        }
        return true;
      }
      if (act.actionKind === 'open_window') {
        const parsed = parseActionPayloadObject(act.payloadJson);
        const windowKey = String(parsed.windowKey ?? parsed.window_key ?? 'main').trim() || 'main';
        const preset =
          parsed.preset === 'overlay'
            ? 'overlay'
            : parsed.preset === 'panel'
              ? 'panel'
              : undefined;
        const initialState =
          parsed.initialState &&
          typeof parsed.initialState === 'object' &&
          !Array.isArray(parsed.initialState)
            ? (parsed.initialState as Record<string, unknown>)
            : undefined;
        const res = await usePluginStore.getState().openPluginWindow({
          pluginId,
          workspaceRoot,
          sessionId: activeSessionId,
          windowKey,
          ...(typeof parsed.blueprintKey === 'string' && parsed.blueprintKey.trim()
            ? { blueprintKey: parsed.blueprintKey.trim() }
            : {}),
          ...(preset ? { preset } : {}),
          ...(typeof parsed.title === 'string' && parsed.title.trim()
            ? { title: parsed.title.trim() }
            : {}),
          ...(typeof parsed.viewId === 'string' && parsed.viewId.trim()
            ? { viewId: parsed.viewId.trim() }
            : {}),
          ...(typeof parsed.entry === 'string' && parsed.entry.trim()
            ? { entry: parsed.entry.trim() }
            : {}),
          ...(initialState ? { initialState } : {}),
          ...(typeof parsed.width === 'number' ? { width: parsed.width } : {}),
          ...(typeof parsed.height === 'number' ? { height: parsed.height } : {}),
          ...(typeof parsed.alwaysOnTop === 'boolean' ? { alwaysOnTop: parsed.alwaysOnTop } : {}),
          ...(typeof parsed.resizable === 'boolean' ? { resizable: parsed.resizable } : {}),
          userInitiated: true,
        });
        if (!res.ok && res.errorReason) {
          setActionError({ raw: '', errorReason: res.errorReason });
          return false;
        }
        return res.ok;
      }
      if (act.actionKind === 'close_window') {
        const parsed = parseActionPayloadObject(act.payloadJson);
        const windowKey = String(parsed.windowKey ?? parsed.window_key ?? '').trim();
        await usePluginStore.getState().closePluginWindow({
          pluginId,
          ...(windowKey ? { windowKey } : {}),
        });
        return true;
      }

      const isRefreshAction = act.actionId === 'refresh';
      if (isRefreshAction) setIsManualRefreshing(true);
      try {
        const res = await invokePluginAction({
          pluginId,
          workspaceRoot,
          sessionId: activeSessionId,
          ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
          viewId: effectiveViewId,
          slot,
          paneIdx,
          actionId: act.actionId,
          payloadJson: act.payloadJson,
          cursor: act.cursor,
        });
        if (res && !res.ok) {
          setActionError({
            raw: res.errorMessage || '',
            ...(res.errorReason ? { errorReason: res.errorReason } : {}),
            ...(res.errorMetadata ? { errorMetadata: res.errorMetadata } : {}),
          });
          return false;
        }
        return res?.ok === true;
      } catch (err) {
        setActionError({ raw: err });
        return false;
      } finally {
        if (isRefreshAction) setIsManualRefreshing(false);
      }
    },
    [
      activeSessionId,
      effectiveViewId,
      invokePluginAction,
      paneIdx,
      pluginId,
      repoIds,
      setPendingComposeQuote,
      slot,
      workspaceRoot,
    ],
  );

  const presentedLoadError = React.useMemo(
    () => presentPluginError(error),
    [error, i18n.language],
  );
  const presentedActionError = React.useMemo(
    () => presentPluginError(actionError),
    [actionError, i18n.language],
  );

  const hostContext = React.useMemo<SduiHostContextValue>(
    () => ({
      pluginId,
      workspaceRoot,
      sessionId: activeSessionId,
      ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
      viewId: effectiveViewId,
      ...(activeSharedSheetId ? { sharedStateViewId: activeSharedSheetId } : {}),
      slot,
      paneIdx,
      edgeChrome,
      isSlotVisible,
      isRefreshing: isRevalidating || isManualRefreshing,
      isInlineEditing: inlineEditCount > 0,
      reportInlineEditing,
      ...(toolbarTrailing !== undefined ? { toolbarTrailing } : {}),
      ...(compactBodyOverlay !== undefined ? { compactBodyOverlay } : {}),
      ...(compactBodyModeKey !== undefined ? { compactBodyModeKey } : {}),
      ...(railHeaderOnly ? { railHeaderOnly: true } : {}),
      ...(mirroredSplitRightWidthPx !== undefined ? { mirroredSplitRightWidthPx } : {}),
      ...(mirroredSplitRightHeader !== undefined ? { mirroredSplitRightHeader } : {}),
    }),
    [
      activeSessionId,
      activeSharedSheetId,
      compactBodyModeKey,
      compactBodyOverlay,
      edgeChrome,
      effectiveViewId,
      inlineEditCount,
      isManualRefreshing,
      isRevalidating,
      isSlotVisible,
      mirroredSplitRightHeader,
      mirroredSplitRightWidthPx,
      paneIdx,
      pluginId,
      railHeaderOnly,
      repoIds,
      reportInlineEditing,
      slot,
      toolbarTrailing,
      workspaceRoot,
    ],
  );

  // 仅当本槽位此前呈现过乐观骨架/加载占位，随后水合为正式 SDUI 文档，或在同实例内切换文档蓝图（如绑仓/切仓）时播放高斯柔焦过渡。
  const sawPlaceholderBeforeViewRef = React.useRef(!deferredCachedView);
  const viewHostTransitionKey = deferredCachedView
    ? `${deferredCachedView.viewId}::${deferredCachedView.document.layoutHash}`
    : '__placeholder__';
  const viewHostBlurRef = useSduiBlurTransition<HTMLDivElement>(viewHostTransitionKey, {
    enabled: Boolean(deferredCachedView) && !railHeaderOnly,
    animateOnMount: sawPlaceholderBeforeViewRef.current,
    radiusPx: 2.4,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 200,
  });
  React.useEffect(() => {
    if (!deferredCachedView) {
      sawPlaceholderBeforeViewRef.current = true;
    } else {
      sawPlaceholderBeforeViewRef.current = false;
    }
  }, [deferredCachedView]);

  if (!plugin) {
    return (
      <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">
        {t('market:plugins.pane.waitingManifest', { pluginId })}
      </div>
    );
  }

  if (!plugin.trusted || plugin.state === 'untrusted' || plugin.requiresPermissionReview) {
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
    const mergedState = activeSharedSheetId
      ? { ...deferredCachedView.state, ...(sharedSheetView?.state ?? {}) }
      : deferredCachedView.state;
    const showRevalidatingPulse =
      !railHeaderOnly && (isRevalidating || Boolean(deferredCachedView.document.revalidatingHint));

    return (
      <div
        ref={viewHostBlurRef}
        data-slot="plugin-pane-view-host"
        data-revalidating={showRevalidatingPulse ? 'true' : undefined}
        className={cn(
          'relative min-w-0',
          edgeChrome ? 'flex min-h-0 flex-1 flex-col' : 'space-y-2',
        )}
      >
        {showRevalidatingPulse ? (
          <div
            data-slot="plugin-pane-revalidating-bar"
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-0.5 bg-emphasis/45 animate-pulse"
          />
        ) : null}
        {actionError ? (
          <div
            role="alert"
            data-slot="plugin-pane-action-error"
            data-error-reason={presentedActionError?.reason}
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive',
              edgeChrome && 'mx-3 mt-2',
            )}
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
                className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-emphasis/40 bg-emphasis/10 px-2 text-[11.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/16"
              >
                <KeyRound className="size-3" strokeWidth={1.75} />
                <span>{t('actions.configurePluginToken')}</span>
              </button>
            ) : null}
          </div>
        ) : null}
        <SduiRenderer
          document={deferredCachedView.document}
          state={mergedState}
          onStateChange={handleStateChange}
          onAction={handleAction}
          hostContext={hostContext}
          edgeChrome={edgeChrome}
        />
      </div>
    );
  }

  const matchingOptimisticSheet =
    slot === 'sheet' &&
    !error &&
    optimisticSheet &&
    (!optimisticSheet.viewId || optimisticSheet.viewId === effectiveViewId)
      ? optimisticSheet
      : null;

  if (matchingOptimisticSheet) {
    return (
      <div
        data-slot="plugin-optimistic-sheet"
        data-skeleton-kind={matchingOptimisticSheet.skeletonKind || 'diff'}
        className="flex min-h-0 flex-1 flex-col select-none"
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border/60 px-3.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-semibold text-foreground">
              {matchingOptimisticSheet.title}
            </div>
            {matchingOptimisticSheet.subtitle ? (
              <div className="truncate font-mono text-[11px] text-muted-foreground">
                {matchingOptimisticSheet.subtitle}
              </div>
            ) : null}
          </div>
        </div>
        <div className="space-y-3 p-3.5" aria-hidden="true">
          <div className="h-7 w-full rounded-md bg-muted/45 animate-pulse" />
          <div className="space-y-1.5 rounded-lg border border-border/50 p-3">
            <div className="h-3.5 w-2/5 rounded bg-muted/55 animate-pulse" />
            <div className="h-3 w-4/5 rounded bg-muted/40 animate-pulse" />
            <div className="h-3 w-3/5 rounded bg-muted/40 animate-pulse" />
          </div>
          <div className="space-y-1.5 rounded-lg border border-border/50 p-3">
            <div className="h-3.5 w-1/3 rounded bg-muted/55 animate-pulse" />
            <div className="h-3 w-3/4 rounded bg-muted/40 animate-pulse" />
            <div className="h-3 w-1/2 rounded bg-muted/40 animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-slot="plugin-pane-empty-or-error"
      data-error-reason={presentedLoadError?.reason}
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-[12px] text-muted-foreground',
        edgeChrome && 'm-3',
      )}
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
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-emphasis/40 bg-emphasis/10 px-2 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/16"
          >
            <KeyRound className="size-3" strokeWidth={1.75} />
            <span>{t('actions.configurePluginToken')}</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void doLoad(true)}
          className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground cursor-pointer hover:text-emphasis"
        >
          <RefreshCw className="size-3" />
          <span>{t('market:plugins.pane.refresh')}</span>
        </button>
      </div>
    </div>
  );
};

/**
 * `[Renderer]` 挂载于路由层之上的全局运行时初始化、事件桥接与节能状态协调器。
 */

import React, { useEffect } from 'react';
import { LazyMotion, MotionConfig, domMax } from 'motion/react';
import { hasArtifactsV1Capability } from '@shared/types/artifact';
import { isWelcomeBrowserSessionId } from '@shared/types/browser';
import type { DeviceRecord } from '@shared/types/connection';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { resolveMotionConfigReduced } from '@/lib/motion';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import {
  registerDraftNodePoolProbe,
  rescheduleUnsavedDraftsForNode,
  resetDraftNode,
} from '@/features/composer/composerDraft';
import { useArtifactStore } from '@/stores/artifact.store';
import { useBrowserStore } from '@/stores/browser.store';
import { useComputerStore } from '@/stores/computer.store';
import {
  isDeviceLive,
  resolveNodeHomeDir,
  useConnectionStore,
} from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import {
  consumeBoardSessionDirty,
  getPluginViewLastValidatedAt,
  markBoardSessionDirty,
  markPluginScopeDirty,
  usePluginStore,
} from '@/stores/plugin.store';
import { usePluginToolProgressStore } from '@/stores/plugin-tool-progress.store';
import {
  buildPluginViewCacheKey,
  buildPluginWorkspaceScope,
  sharedPluginDataSliceCache,
} from '@/features/plugins/sdui/viewCache';
import { useRightSideActivationStore } from '@/stores/right-side-activation';
import {
  buildDraftProjectMounts,
  hasTempCloneWorktreeCapability,
  resolveEffectiveDraftMountSpecs,
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { extractProjectName } from '@/lib/format';
import { useArchiveStore } from '@/stores/archive.store';
import { useAutomationStore } from '@/stores/automation.store';
import {
  buildSessionRightSideSanitizeContext,
  handleRightSideChangedNotice,
  handleSessionArchived,
  registerRightSideBeforeUnloadFlush,
  resanitizeActiveSession,
  resetCoordinatorForNode,
  resetCoordinatorForNodeSwitch,
  sanitizeWelcomeRightSideForNode,
  startRightSideStoreAutoSync,
} from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import {
  clearPendingSessionReadForNode,
  isRightInlineDetailWidth,
  useUiStore,
} from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore } from '@/stores/workspace.store';
import { invalidateModelMetadataCatalog } from '@/features/composer/useModelMetadataCatalog';
import { invalidateModelRegistryOverview } from '@/features/settings/hooks/useModelRegistryOverview';
import {
  getConversationEntranceSnapshot,
  registerDeferredRightSideAction,
} from '@/app/layout/conversationEntranceGate';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
} from '@/lib/asyncRender';
import { ErrorBoundary } from './ErrorBoundary';
import { LabelDragOverlay } from '@/components/label-drag';
import { installGlobalNativeTooltipSuppressor } from '@/components/ui/custom-hover-context';
import { installRendererLogCapture, recordRendererLog } from '@/lib/rendererLogBuffer';

// ==============================
// 导出 Props 契约与全局协调器
// ==============================

const BROWSER_COOKIE_SHARE_TOGGLE_EVENT = 'verdor:browser-cookie-share-toggle';
const STARTUP_SPLASH_HINT_STORAGE_KEY = 'verdor.startupSplashHint.v1';

function readStartupSplashHint(): boolean {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(STARTUP_SPLASH_HINT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStartupSplashHint(shouldSplash: boolean): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    if (shouldSplash) {
      window.localStorage.setItem(STARTUP_SPLASH_HINT_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(STARTUP_SPLASH_HINT_STORAGE_KEY);
    }
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

/**
 * 通知全局同步协调器当前活跃节点的「允许使用内置浏览器 Cookie」开关已变更：
 * - 开启时立即推送一份最新 `persist:verdor-preview` Cookie 快照至 Daemon；
 * - 关闭时暂停后续同步（Daemon 侧已同步清空持久化 Cookie 与鉴权预览缓存）。
 */
export function notifyBrowserInternalCookiesChanged(enabled: boolean): void {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<boolean>(BROWSER_COOKIE_SHARE_TOGGLE_EVENT, { detail: Boolean(enabled) }),
  );
}

/**
 * 内置浏览器 Cookie 同步双门控（`design/0085` 多机安全隔离硬红线）：
 * - 远端开关 `remoteAllowCookies` 为 `false` 或目标设备缺失时，一律拒绝导出；
 * - 本机安全传输（`device.isLocalTransport === true`）在开关开启时放行；
 * - 远端设备（`device.isLocalTransport === false`）仅当本机显式勾选 `device.allowBrowserCookieSync === true`（默认 `false`）时才放行。
 */
export function shouldSyncBrowserCookiesToNode(
  device: Pick<DeviceRecord, 'isLocalTransport' | 'allowBrowserCookieSync'> | null | undefined,
  remoteAllowCookies: boolean,
): boolean {
  if (!remoteAllowCookies || !device) return false;
  if (device.isLocalTransport === true) return true;
  return device.allowBrowserCookieSync === true;
}

/**
 * 结构化单节点断连清理辅助（`design/0085`）：
 * 优先调用各 Store 的 `resetNode(nodeId)` 精准释放单节点状态；若尚无 `resetNode` 则仅在已无其余在线节点时回退全量 `reset()`。
 */
export function resetStoreForNode(
  store: { readonly resetNode?: (nodeId: string) => void; readonly reset: () => void },
  nodeId: string,
  remainingConnectedCount: number,
): void {
  if (typeof store.resetNode === 'function') {
    store.resetNode(nodeId);
  } else if (remainingConnectedCount === 0) {
    store.reset();
  }
}

/**
 * 在多设备池中某单一设备彻底断开时，精准释放该节点在全部 12 个渲染层 Store 与协调器中的状态，绝不误伤其他在线节点。
 */
export function cleanupDisconnectedNodeStores(
  droppedNodeId: string,
  remainingConnectedCount: number,
  droppedWasLocal = false,
): void {
  const cleanId = droppedNodeId.trim();
  if (!cleanId) return;
  resetCoordinatorForNode(cleanId);
  resetDraftNode(cleanId);
  clearPendingSessionReadForNode(cleanId);
  resetStoreForNode(useSessionStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useWorkspaceStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useProjectStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(usePluginStore.getState(), cleanId, remainingConnectedCount);
  usePluginToolProgressStore.getState().clearNode(cleanId);
  resetStoreForNode(useTerminalStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useBrowserStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useArchiveStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useArtifactStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useWorkspaceCanvasStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useAutomationStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useUsageStore.getState(), cleanId, remainingConnectedCount);
  resetStoreForNode(useMarketStore.getState(), cleanId, remainingConnectedCount);
  if (droppedWasLocal || remainingConnectedCount === 0) {
    useComputerStore.getState().reset();
  }
}

/**
 * 将全部按节点分桶的渲染层 Store 原子投影至目标聚焦节点；若目标节点已在线且尚未加载插件清单，按需补拉一次。
 */
export function projectNodeStoresForFocus(nodeId: string | null | undefined): void {
  const clean = (nodeId ?? '').trim();
  if (!clean) return;
  useSessionStore.getState().projectNode(clean);
  useWorkspaceStore.getState().projectNode(clean);
  useProjectStore.getState().projectNode(clean);
  usePluginStore.getState().projectNode(clean);
  useTerminalStore.getState().projectNode(clean);
  useBrowserStore.getState().projectNode(clean);
  useArchiveStore.getState().projectNode(clean);

  const conn = useConnectionStore.getState();
  const isTargetOnline =
    conn.devices.length > 0
      ? conn.devicesById[clean]?.status === 'connected'
      : conn.connection.status === 'connected';
  if (!isTargetOnline) return;

  const pluginState = usePluginStore.getState();
  const targetBucket =
    pluginState.activeNodeId === clean ? pluginState : pluginState.byNode[clean];
  const alreadyLoaded = Boolean(
    targetBucket &&
      (targetBucket.pluginsLoaded ||
        targetBucket.plugins.length > 0 ||
        targetBucket.unimplemented),
  );
  if (!alreadyLoaded && !targetBucket?.loading) {
    const activeWsRoot =
      sanitizeWorkspaceRpcRoot(useWorkspaceStore.getState().workspaceRoot) ||
      sanitizeWorkspaceRpcRoot(useSessionStore.getState().view.session?.workspaceRoot) ||
      '';
    void pluginState.refreshPlugins(activeWsRoot, clean);
  }
}

function getScopedProviderClient(nodeId?: string | null) {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

/**
 * {@link Providers} 的组件属性接口。
 */
export interface ProvidersProps {
  /** 需要注入全局偏好水合、推送订阅及错误边界的子应用节点。 */
  children: React.ReactNode;
}

/**
 * `[Renderer]` 渲染进程全局运行时编排器，作为最外层服务容器包裹路由树并内嵌 {@link ErrorBoundary}。
 *
 * @remarks
 * 本组件对应设计与规范见 `design/0005`、`design/0006`（§5.4 窗口可见性保持与帧调度）、
 * `design/0007`、`design/0016`、`spec/0008` 与 `incidents/0004`。
 * 在首次挂载的 `useEffect` 中按四阶段完成全链路初始化（兼容 React 19 `StrictMode` 双次挂载与清理重放）：
 * 1. **偏好与初始状态水合**：依次拉取桌面偏好（主题、动效、字体、侧栏/右侧双分栏宽度、最近工作区、终端偏好）、
 *    已保存远程节点档案以及宿主连接状态；当初始处于 `'connected'` 时自动拉取项目库、会话列表、后台任务与插件清单；
 * 2. **底层推送流桥接**：订阅 {@link getVerdorClient} 的 6 条单向事件流（`onConnectionState`、
 *    `onSessionFrame`、`onSessionSnapshotRefresh`、`onBackgroundFrame`、`onStreamError`、`onNotice`），
 *    统一抹平 Electron IPC 与纯 Web Connect-Web 的差异；当连接迁至 `'disconnected'` 时级联调用
 *    会话/项目库/工作区/终端/插件/浏览器 Store 的 `reset()`；
 * 3. **活跃会话虚拟项目同步**：监听 `useSessionStore` 活跃会话变更，按需加载虚拟项目元信息并同步聚焦；
 * 4. **窗口回焦校对与系统媒体监听**：注册 `document.visibilitychange`、`window.focus` 触发
 *    工作区文件与 Git 状态 SWR 校对（保持 `isWindowVisible` 激活以持续运行动画与流式输出），并监听系统浅/暗色主题与减弱动效偏好切换。
 *
 * 所有事件监听与 Store 订阅均在组件卸载时返回幂等清理函数统一注销，杜绝泄漏。
 */
export const Providers: React.FC<ProvidersProps> = ({ children }) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const reducedMotion = resolveMotionConfigReduced(resolvedMotionMode, isWindowVisible);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const isLocalTransport = useConnectionStore((s) => s.connection.isLocalTransport === true);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const focusedDeviceAllowCookieSync = useConnectionStore((s) => {
    const id = s.focusedNodeId ?? s.activeNodeId;
    if (id && s.devicesById[id]) {
      return Boolean(s.devicesById[id].allowBrowserCookieSync);
    }
    return false;
  });
  const activeNodeKey = useConnectionStore(
    (s) =>
      s.focusedNodeId ||
      s.activeNodeId ||
      s.connection.handshake?.daemonId ||
      s.connection.endpointAddress ||
      s.connection.mode ||
      '',
  );

  // 全局屏蔽整套系统自带的浏览器原生 hover / title Tooltip（含 Shadow DOM、禁用控件与 SVG <title>）。
  useEffect(
    () => (typeof document !== 'undefined' ? installGlobalNativeTooltipSuppressor(document) : undefined),
    [],
  );
  useEffect(() => installRendererLogCapture(), []);

  // 监听界面语言热切换，清空插件 SDUI 视图缓存并在已连接状态下重载插件描述与斜杠命令。
  const localeChangeSeq = useUiStore((s) => s.localeChangeSeq);
  useEffect(() => {
    if (localeChangeSeq === 0) return;
    usePluginStore.getState().invalidateViewsForLocaleChange?.();
    if (useConnectionStore.getState().connection.status === 'connected') {
      const activeWsRoot = useWorkspaceStore.getState().workspaceRoot;
      void usePluginStore.getState().refreshPlugins(activeWsRoot);
    }
  }, [localeChangeSeq]);

  // Electron 桌面端采用原生 WebContentsView（60/120fps 硬件加速），
  // 严格执行内置浏览器 Cookie 同步双门控（shouldSyncBrowserCookiesToNode）：
  // 1) 远端配置 allowBrowserInternalCookies=true；
  // 2) 本机传输自动放行，远端设备必须在本机显式开启 device.allowBrowserCookieSync=true（默认 false），绝不向未授权远端导出任何 Cookie。
  useEffect(() => {
    if (connectionStatus !== 'connected') return undefined;
    if (!getPlatformCapabilities().canEmbedNativeBrowser) return undefined;
    const baseClient = getVerdorClient();
    const scopedClient = getScopedProviderClient(focusedNodeId);
    const nativeBrowser = baseClient.browser;
    if (
      !nativeBrowser ||
      typeof nativeBrowser.exportLegacyCookies !== 'function' ||
      typeof scopedClient.browserImportCookies !== 'function'
    ) {
      return undefined;
    }

    const resolveTargetCookieDevice = (): Pick<
      DeviceRecord,
      'isLocalTransport' | 'allowBrowserCookieSync'
    > => {
      const connState = useConnectionStore.getState();
      const targetId = focusedNodeId || connState.focusedNodeId || connState.activeNodeId;
      if (targetId && connState.devicesById[targetId]) {
        return connState.devicesById[targetId];
      }
      return {
        isLocalTransport: connState.connection.isLocalTransport === true,
        allowBrowserCookieSync: false,
      };
    };

    let cancelled = false;
    let enabled = false;
    let inFlight = false;
    let pendingAgain = false;

    const syncSnapshotToDaemon = async () => {
      if (cancelled) return;
      if (!shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)) {
        return;
      }
      if (inFlight) {
        pendingAgain = true;
        return;
      }
      inFlight = true;
      try {
        do {
          pendingAgain = false;
          if (cancelled || !shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)) {
            return;
          }
          const cookies = await nativeBrowser.exportLegacyCookies?.();
          if (
            cancelled ||
            !cookies ||
            !shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)
          ) {
            return;
          }
          await scopedClient.browserImportCookies?.(cookies, 'electron-sync-snapshot');
        } while (
          pendingAgain &&
          !cancelled &&
          shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)
        );
      } catch {
        // 连接旧版 Daemon 或节点短暂波动时静默跳过，不打扰桌面原生浏览体验
      } finally {
        inFlight = false;
      }
    };

    void scopedClient
      .getConfigSummary()
      .then((summary) => {
        if (cancelled) return;
        enabled = Boolean(summary.allowBrowserInternalCookies);
        if (shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)) {
          void syncSnapshotToDaemon();
        }
      })
      .catch(() => {});

    const unsubCookies = nativeBrowser.onCookiesChanged?.(() => {
      if (shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)) {
        void syncSnapshotToDaemon();
      }
    });

    const handleToggleEvent = (event: Event) => {
      const next = Boolean((event as CustomEvent<boolean>).detail);
      enabled = next;
      if (shouldSyncBrowserCookiesToNode(resolveTargetCookieDevice(), enabled)) {
        void syncSnapshotToDaemon();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(BROWSER_COOKIE_SHARE_TOGGLE_EVENT, handleToggleEvent);
    }

    return () => {
      cancelled = true;
      unsubCookies?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener(BROWSER_COOKIE_SHARE_TOGGLE_EVENT, handleToggleEvent);
      }
    };
  }, [activeNodeKey, connectionStatus, focusedNodeId, focusedDeviceAllowCookieSync]);

  // Electron 桌面端全局挂载 Browser Use 人机共驾桥接订阅：
  // 即使右侧浏览器面板尚未打开，智能体发起 open_tab 物化请求、控制态变化或元素标注仍可立即响应。
  useEffect(() => {
    if (!getPlatformCapabilities().canEmbedNativeBrowser) return undefined;
    const nativeBrowser = getVerdorClient().browser;
    if (!nativeBrowser) return undefined;

    const unsubControl = nativeBrowser.onControlStateChanged?.((event) => {
      useBrowserStore.getState().applyControlStateEvent(event);
    });
    const unsubMaterialize = nativeBrowser.onTabMaterializeRequest?.((event) => {
      useBrowserStore.getState().materializeControlledTab(event);
    });
    const unsubAnnotated = nativeBrowser.onElementAnnotated?.((annotation) => {
      const browserStore = useBrowserStore.getState();
      browserStore.setAnnotatingSurface(null);
      if (!annotation.cancelled) {
        browserStore.setPendingAnnotation(annotation);
      }
    });
    const unsubOpenLinkInTab = nativeBrowser.onOpenLinkInTab?.((event) => {
      useBrowserStore
        .getState()
        .openLinkInNewTabFromSurface(event.sourceSurfaceKey, event.url, {
          activate: event.activate,
        });
    });

    const resolveEffectiveBrowserSessionId = () => {
      const sid = useSessionStore.getState().activeSessionId;
      if (sid) return sid;
      const browserSid = useBrowserStore.getState().activeSessionId;
      return isWelcomeBrowserSessionId(browserSid) ? browserSid : '';
    };
    const reportCurrentSession = (sessionId: string) => {
      void nativeBrowser.reportActiveSession?.(sessionId).catch(() => {});
    };
    let lastReportedBrowserSid = resolveEffectiveBrowserSessionId();
    reportCurrentSession(lastReportedBrowserSid);
    const syncEffectiveBrowserSession = () => {
      const next = resolveEffectiveBrowserSessionId();
      if (next !== lastReportedBrowserSid) {
        lastReportedBrowserSid = next;
        reportCurrentSession(next);
      }
    };
    const unsubSession = useSessionStore.subscribe((state, prev) => {
      if (state.activeSessionId !== prev.activeSessionId) {
        syncEffectiveBrowserSession();
      }
    });
    const unsubBrowserActiveSid = useBrowserStore.subscribe((state, prev) => {
      if (state.activeSessionId !== prev.activeSessionId) {
        syncEffectiveBrowserSession();
      }
    });

    // 将各会话已打开的全部内置浏览器标签页增量同步给主进程，供智能体自动列举与免交接控制；
    // 严格跳过欢迎态专用桶（__welcome__::*）以隔绝 AI Browser Use（design/0102）。
    const syncedFingerprints = new Map<string, string>();
    const syncAllSessionTabs = () => {
      if (typeof nativeBrowser.syncSessionTabs !== 'function') return;
      const { bySession } = useBrowserStore.getState();
      const aliveSessionIds = new Set<string>();
      for (const [sid, bucket] of Object.entries(bySession)) {
        if (!sid || sid === '__default__' || isWelcomeBrowserSessionId(sid)) continue;
        aliveSessionIds.add(sid);
        const summaries = (['pane-0', 'pane-1'] as const).flatMap((paneKey) => {
          const pane = bucket.byPane[paneKey];
          return pane.tabs.map((tab) => ({
            tabId: tab.id,
            surfaceKey: tab.surfaceKey,
            paneKey,
            url: tab.url,
            title: tab.navState?.title || tab.title,
            preset: tab.preset,
            active: tab.id === pane.activeTabId,
            hydratedLazy: Boolean(tab.hydratedLazy),
          }));
        });
        const fp = summaries
          .map(
            (item) =>
              `${item.tabId}\0${item.surfaceKey}\0${item.paneKey}\0${item.url}\0${item.title}\0${item.active ? '1' : '0'}\0${item.hydratedLazy ? '1' : '0'}`,
          )
          .join('\n');
        if (syncedFingerprints.get(sid) !== fp) {
          syncedFingerprints.set(sid, fp);
          void nativeBrowser.syncSessionTabs(sid, summaries).catch(() => {});
        }
      }
      for (const prevSid of [...syncedFingerprints.keys()]) {
        if (!aliveSessionIds.has(prevSid)) {
          syncedFingerprints.delete(prevSid);
          void nativeBrowser.syncSessionTabs(prevSid, []).catch(() => {});
        }
      }
    };
    syncAllSessionTabs();
    const unsubBrowserTabs = useBrowserStore.subscribe((state, prev) => {
      if (state.bySession !== prev.bySession) {
        syncAllSessionTabs();
      }
    });

    return () => {
      unsubControl?.();
      unsubMaterialize?.();
      unsubAnnotated?.();
      unsubOpenLinkInTab?.();
      unsubSession();
      unsubBrowserActiveSid();
      unsubBrowserTabs();
    };
  }, [activeNodeKey, connectionStatus]);

  // Electron 桌面端且为本地安全直连时，挂载 Computer Use 状态与 120 秒交还提醒订阅。
  useEffect(() => {
    if (!getPlatformCapabilities().canUseComputerControl || connectionStatus !== 'connected' || !isLocalTransport) {
      useComputerStore.getState().reset();
      return undefined;
    }
    const store = useComputerStore.getState();
    const unbind = store.bindBridge();
    void store.refreshStatus(useSessionStore.getState().activeSessionId ?? undefined).catch(() => {});
    return () => {
      unbind();
    };
  }, [activeNodeKey, connectionStatus, isLocalTransport]);

  // 在路由器首跳重定向（`/` -> `/connect`）前同步捕获入口 Hash，区分显式深链与正常默认启动。
  const initialHashRef = React.useRef<string>(
    typeof window !== 'undefined' ? window.location.hash : '',
  );
  const startupHydrationInitRef = React.useRef(false);

  // 首帧绘制前同步标记启动水合态，杜绝偏好返回前的短暂窗口闪现「首次欢迎引导页」再跳回启卷加载屏。
  React.useLayoutEffect(() => {
    if (startupHydrationInitRef.current) return;
    startupHydrationInitRef.current = true;
    const initialHash = initialHashRef.current;
    if (initialHash.startsWith('#/connect')) {
      return;
    }
    const caps = getPlatformCapabilities();
    if (!caps.canProbeLocalDaemon && !caps.canSpawnSidecar) {
      return;
    }
    const connState = useConnectionStore.getState();
    if (connState.connection.status === 'disconnected' && !connState.startupAutoConnecting) {
      connState.setStartupHydrating(true, readStartupSplashHint());
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const client = getVerdorClient();
    const updater = client.updater;

    // 同步随包内嵌本机服务更新状态至连接 Store，使启动加载屏与路由跳转守卫共享唯一实时真相源。
    let unsubUpdater = () => {};
    if (updater) {
      void updater
        .getUpdateState()
        .then((snap) => {
          if (!cancelled) {
            useConnectionStore.getState().setBundledDaemonSync(snap.desktop.bundledDaemon ?? null);
          }
        })
        .catch(() => {});
      unsubUpdater = updater.onUpdateStateChanged((snap) => {
        if (!cancelled) {
          useConnectionStore.getState().setBundledDaemonSync(snap.desktop.bundledDaemon ?? null);
        }
      });
    }

    // 同步首次引导完成标记至本机轻量预判缓存，供下次冷启动首帧无缝渲染启卷屏。
    const unsubOnboardingHint = useUiStore.subscribe((state, prev) => {
      if (state.onboardingCompleted !== prev.onboardingCompleted) {
        writeStartupSplashHint(Boolean(state.onboardingCompleted));
      }
    });

    // 1. 水合本地偏好、节点档案列表与初始连接状态。
    const prefsPromise = useUiStore
      .getState()
      .hydrateFromPreferences()
      .then((prefs) => {
        if (!prefs) return null;
        if (prefs.lastWorkspaceRoot) {
          const safeLastRoot = sanitizeWorkspaceRpcRoot(prefs.lastWorkspaceRoot);
          useSessionStore.setState({ draftWorkspaceRoot: safeLastRoot });
          useWorkspaceStore.getState().setWorkspaceRoot(safeLastRoot);
        }
        if (typeof prefs.terminalOpen === 'boolean') {
          useTerminalStore.setState({ drawerOpen: prefs.terminalOpen });
        }
        if (typeof prefs.terminalHeight === 'number' && prefs.terminalHeight > 0) {
          useTerminalStore.setState({ drawerHeight: prefs.terminalHeight });
        }
        if (prefs.pluginWindows) {
          const pluginStore = usePluginStore.getState();
          if (Array.isArray(prefs.pluginWindows.suppressedAutoPopupPlugins)) {
            pluginStore.setSuppressedAutoPopupPlugins(
              prefs.pluginWindows.suppressedAutoPopupPlugins,
            );
          }
          if (typeof prefs.pluginWindows.overlaysHidden === 'boolean') {
            pluginStore.syncPluginWindowsSnapshot({
              windows: pluginStore.openPluginWindows,
              overlaysHidden: prefs.pluginWindows.overlaysHidden,
            });
          }
        }
        return prefs;
      });

    void usePluginStore
      .getState()
      .refreshPluginWindows()
      .catch(() => {});

    void useConnectionStore
      .getState()
      .loadProfiles()
      .catch(() => {});

    const connPromise = useConnectionStore
      .getState()
      .hydrateConnectionState()
      .then((state) => {
        if (state.status === 'connected') {
          void useProjectStore.getState().loadRegisteredRepos();
          void useSessionStore.getState().refreshSessions();
          const activeWsRoot = useWorkspaceStore.getState().workspaceRoot;
          const activeSid = useSessionStore.getState().activeSessionId;
          const terminalStore = useTerminalStore.getState();
          if (activeWsRoot) {
            void terminalStore.refreshWorkspaceTasks(activeWsRoot);
          } else {
            void terminalStore.refreshTasks({
              scope: 'TASK_SCOPE_WORKSPACE',
              includeHistorical: true,
            });
          }
          if (activeSid) {
            void terminalStore.refreshSessionTasks(activeSid);
          }
          void terminalStore.refreshActiveSessionTasks();
          void usePluginStore.getState().refreshPlugins(activeWsRoot);
          if (hasArtifactsV1Capability(state.handshake?.capabilities)) {
            void useArtifactStore.getState().startWatch();
            void useArtifactStore.getState().loadTypes(activeWsRoot);
            void useArtifactStore.getState().loadArtifacts({
              onlyDeleted: false,
              includeDeleted: false,
            });
            if (activeSid) {
              void useWorkspaceStore.getState().syncUnsentWorkspaceCommentsFromDaemon(activeSid);
              void useArtifactStore.getState().loadUnsentCommentsForSession(activeSid);
            }
          }
          useWorkspaceStore.getState().rearmWorkspaceWatches();
          if (activeWsRoot) {
            useWorkspaceStore.getState().ensureWorkspaceWatch(activeWsRoot, { force: true });
            void useWorkspaceStore.getState().loadWorkspaceGit(activeWsRoot, { silent: true });
          }
        }
        return state;
      });

    // 若已完成首次引导且非显式深链，重启后自动探测本机 Daemon（未运行时按偏好默认启动本机临时运行时）。
    void Promise.all([prefsPromise, connPromise]).then(([prefs, state]) => {
      if (cancelled) return;
      const shouldExpectAutoLocal = Boolean(
        prefs?.onboardingCompleted && prefs.lastMode !== 'remote',
      );
      if (prefs) {
        writeStartupSplashHint(shouldExpectAutoLocal);
      }
      const initialHash = initialHashRef.current;
      const caps = getPlatformCapabilities();
      if (
        !initialHash.startsWith('#/connect') &&
        (caps.canProbeLocalDaemon || caps.canSpawnSidecar) &&
        shouldExpectAutoLocal &&
        state.status === 'disconnected'
      ) {
        const launchMode =
          prefs?.localLaunchMode === 'persistent' ? 'persistent' : 'ephemeral';
        void useConnectionStore.getState().autoConnectLocalStartup(launchMode);
      }
      useConnectionStore.getState().setStartupHydrating(false, shouldExpectAutoLocal);
    });

    // 注册多节点并发池草稿连接态探针，确保不同已连节点的草稿防抖各自落盘不互踩。
    registerDraftNodePoolProbe((nodeKey) => {
      const conn = useConnectionStore.getState();
      if (conn.devices.length === 0) return null;
      const dev = conn.devicesById[nodeKey];
      return dev ? dev.status === 'connected' : false;
    });

    // 聚焦节点变更时原子投影全部按节点分桶的渲染层 Store（无损保留其他节点状态）。
    const unsubFocusedProjection = useConnectionStore.subscribe((next, prev) => {
      const nextFocus = next.focusedNodeId ?? next.activeNodeId;
      const prevFocus = prev.focusedNodeId ?? prev.activeNodeId;
      if (nextFocus && nextFocus !== prevFocus && (next.devices.length > 0 || prev.devices.length > 0)) {
        projectNodeStoresForFocus(nextFocus);
      }
    });

    // 多设备并发池状态同步 + 分级水合（Tiered Hydration）+ 单节点精准断连清理（区分被动保活终态保留当前阅读对话现场，`design/0094`）。
    const connectedDeviceIds = new Set<string>();
    const deferredHydrateTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const deferredPassiveCleanupNodes = new Map<string, { readonly wasLocal: boolean }>();

    const resolveActiveSessionOwningNodeId = (): string | null => {
      const sess = useSessionStore.getState();
      if (!sess.activeSessionId) return null;
      if (sess.activeSessionKey?.sessionId === sess.activeSessionId && sess.activeSessionKey.nodeId) {
        return sess.activeSessionKey.nodeId;
      }
      return sess.nodeIdBySessionId[sess.activeSessionId] ?? null;
    };

    const flushDeferredPassiveCleanups = () => {
      if (deferredPassiveCleanupNodes.size === 0) return;
      const activeOwningNode = resolveActiveSessionOwningNodeId();
      const conn = useConnectionStore.getState();
      const remainingLiveCount = conn.devices.filter((d) => isDeviceLive(d)).length;
      for (const [nodeId, meta] of Array.from(deferredPassiveCleanupNodes.entries())) {
        const dev = conn.devicesById[nodeId];
        if (dev && isDeviceLive(dev)) {
          deferredPassiveCleanupNodes.delete(nodeId);
          continue;
        }
        // 一旦用户离开该断连节点的对话页（或转为显式主动断开），立即补做该节点 Store 清理
        const stillRetained =
          Boolean(dev && dev.status === 'error' && dev.passiveDisconnect) &&
          activeOwningNode === nodeId;
        if (!stillRetained) {
          deferredPassiveCleanupNodes.delete(nodeId);
          cleanupDisconnectedNodeStores(nodeId, remainingLiveCount, meta.wasLocal);
        }
      }
    };

    const unsubPassiveCleanupOnSessionLeave = useSessionStore.subscribe((next, prev) => {
      if (
        next.activeSessionId !== prev.activeSessionId ||
        next.activeSessionKey?.nodeId !== prev.activeSessionKey?.nodeId
      ) {
        flushDeferredPassiveCleanups();
      }
    });

    const hydrateConnectedNodeTiered = (device: DeviceRecord) => {
      const nodeId = device.deviceId;
      // 节点恢复在线后重新调度断连期间保留在内存的未落盘草稿（BUG 0174）。
      rescheduleUnsavedDraftsForNode(nodeId);
      // Tier 1（即时）：仅拉取核心会话摘要 + Harness 目录，绝不阻塞首屏绘制。
      void useSessionStore.getState().loadSessions(nodeId);
      if (
        device.harnesses.length === 0 &&
        useConnectionStore.getState().connection.harnesses.length === 0
      ) {
        void useConnectionStore.getState().refreshHarnesses(false).catch(() => {});
      }
      // Tier 2（延迟非阻塞）：在首帧后后台水合项目库、插件与任务分桶。
      const existingTimer = deferredHydrateTimers.get(nodeId);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        deferredHydrateTimers.delete(nodeId);
        if (cancelled) return;
        const latestDev = useConnectionStore.getState().devicesById[nodeId];
        if (!latestDev || latestDev.status !== 'connected') return;
        void useProjectStore.getState().loadForNode(nodeId).catch(() => {});
        void useTerminalStore.getState().refreshActiveSessionTasks(nodeId).catch(() => {});
        const focused = useConnectionStore.getState().focusedNodeId;
        if (focused === nodeId) {
          const activeWsRoot = useWorkspaceStore.getState().workspaceRoot;
          void usePluginStore.getState().refreshPlugins(activeWsRoot, nodeId);
          useWorkspaceStore.getState().rearmWorkspaceWatches();
        }
      }, 80);
      deferredHydrateTimers.set(nodeId, timer);
    };

    const reconcileDevicesPoolSnapshot = (
      nextDevices: readonly DeviceRecord[],
      prevDevicesById: Readonly<Record<string, DeviceRecord>>,
    ) => {
      const nextConnected = new Set<string>();
      for (const dev of nextDevices) {
        if (dev.status === 'connected') {
          nextConnected.add(dev.deviceId);
        }
      }
      const remainingLiveCount = nextDevices.filter((d) => isDeviceLive(d)).length;

      for (const dev of nextDevices) {
        if (dev.status === 'connected') {
          deferredPassiveCleanupNodes.delete(dev.deviceId);
          if (!connectedDeviceIds.has(dev.deviceId)) {
            hydrateConnectedNodeTiered(dev);
          }
        }
      }

      const activeOwningNodeId = resolveActiveSessionOwningNodeId();
      for (const prevId of [...connectedDeviceIds]) {
        if (nextConnected.has(prevId)) continue;
        const latestDev = nextDevices.find((d) => d.deviceId === prevId);
        // 仅当设备明确离开在线/重连态时执行单节点清理（reconnecting 期间保留现场避免闪烁）。
        if (!latestDev || latestDev.status === 'disconnected' || latestDev.status === 'error') {
          const timer = deferredHydrateTimers.get(prevId);
          if (timer) {
            clearTimeout(timer);
            deferredHydrateTimers.delete(prevId);
          }
          const wasLocal = Boolean(
            latestDev?.isLocalTransport ?? prevDevicesById[prevId]?.isLocalTransport,
          );
          // 被动保活 60s 终态且用户正停留于该节点活跃对话页时，暂缓清空对话视图，原地冻结等待一键重连或切离（design/0094）。
          const preserveCurrentSessionScene =
            Boolean(latestDev && latestDev.status === 'error' && latestDev.passiveDisconnect) &&
            activeOwningNodeId === prevId;
          if (preserveCurrentSessionScene) {
            deferredPassiveCleanupNodes.set(prevId, { wasLocal });
          } else {
            deferredPassiveCleanupNodes.delete(prevId);
            cleanupDisconnectedNodeStores(prevId, remainingLiveCount, wasLocal);
          }
        }
      }
      flushDeferredPassiveCleanups();

      connectedDeviceIds.clear();
      for (const id of nextConnected) {
        connectedDeviceIds.add(id);
      }
    };

    let unsubDevices = () => {};
    if (client.devices) {
      void client.devices
        .getDevicesState()
        .then((snap) => {
          if (cancelled || !snap) return;
          const prevMap = useConnectionStore.getState().devicesById;
          useConnectionStore.getState().applyDevicesSnapshot(snap);
          const focused = useConnectionStore.getState().focusedNodeId;
          if (focused) projectNodeStoresForFocus(focused);
          reconcileDevicesPoolSnapshot(snap.devices, prevMap);
        })
        .catch(() => {});

      unsubDevices = client.devices.onDevicesStateChanged((snap) => {
        if (cancelled || !snap) return;
        const prevMap = useConnectionStore.getState().devicesById;
        useConnectionStore.getState().applyDevicesSnapshot(snap);
        reconcileDevicesPoolSnapshot(snap.devices, prevMap);
      });
    }

    // 2. 桥接 VerdorClient 下行推送流（同时兼容 Electron IPC 与纯 Web Connect 模式）。
    const unsubConnection = client.onConnectionState((state) => {
      const connStore = useConnectionStore.getState();
      const prevConnection = connStore.connection;
      const previousStatus = prevConnection.status;
      const previousEpoch = prevConnection.handshake?.daemonEpoch ?? '';
      const nextEpoch = state.handshake?.daemonEpoch ?? '';
      const isNewConnection =
        state.status === 'connected' &&
        (previousStatus !== 'connected' || (nextEpoch !== '' && nextEpoch !== previousEpoch));
      connStore.applyConnectionState(state);
      if (isNewConnection) {
        if (
          previousStatus === 'connected' &&
          previousEpoch !== '' &&
          nextEpoch !== previousEpoch &&
          useConnectionStore.getState().devices.length === 0
        ) {
          clearPendingSessionReadForNode(null);
        }
        const workspace = useWorkspaceStore.getState();
        const { draftWorkspaceRoot } = useSessionStore.getState();
        const safeDraftRoot = sanitizeWorkspaceRpcRoot(draftWorkspaceRoot);
        if (!workspace.workspaceRoot && safeDraftRoot) {
          workspace.setWorkspaceRoot(safeDraftRoot);
        }
        const activeNode = useConnectionStore.getState().focusedNodeId ?? useConnectionStore.getState().activeNodeId ?? undefined;
        const draftNodeKey =
          activeNode ||
          state.endpointAddress ||
          'default';
        rescheduleUnsavedDraftsForNode(draftNodeKey);
        // Tier 1：即时加载会话列表
        void useSessionStore.getState().refreshSessions('', '', activeNode);
        // Tier 2：非阻塞延后拉取其余重型模块
        const activeWsRoot = useWorkspaceStore.getState().workspaceRoot;
        const activeSid = useSessionStore.getState().activeSessionId;
        const nodeHomeDir = resolveNodeHomeDir(useConnectionStore.getState(), activeNode);
        const effectiveTerminalRoot = activeWsRoot || (!activeSid ? nodeHomeDir : '');
        void useProjectStore.getState().loadRegisteredRepos('', activeNode);
        const terminalStore = useTerminalStore.getState();
        if (effectiveTerminalRoot) {
          void terminalStore.refreshWorkspaceTasks(effectiveTerminalRoot);
        } else {
          void terminalStore.refreshTasks({
            scope: 'TASK_SCOPE_WORKSPACE',
            includeHistorical: true,
          });
        }
        if (activeSid) {
          void terminalStore.refreshSessionTasks(activeSid, activeNode);
        }
        void terminalStore.refreshActiveSessionTasks(activeNode);
        void usePluginStore.getState().refreshPlugins(activeWsRoot, activeNode);
        if (hasArtifactsV1Capability(state.handshake?.capabilities)) {
          void useArtifactStore.getState().startWatch();
          void useArtifactStore.getState().loadTypes(activeWsRoot);
          void useArtifactStore.getState().loadArtifacts({
            onlyDeleted: false,
            includeDeleted: false,
          });
          if (activeSid) {
            void useWorkspaceStore.getState().syncUnsentWorkspaceCommentsFromDaemon(activeSid);
            void useArtifactStore.getState().loadUnsentCommentsForSession(activeSid);
          }
        } else {
          useArtifactStore.getState().reset();
        }
        useWorkspaceStore.getState().rearmWorkspaceWatches();
        if (activeWsRoot) {
          useWorkspaceStore.getState().ensureWorkspaceWatch(activeWsRoot, { force: true });
          void useWorkspaceStore.getState().loadWorkspaceGit(activeWsRoot, { silent: true });
        }
      } else if (state.status === 'disconnected' && previousStatus !== 'disconnected') {
        const latestConn = useConnectionStore.getState();
        const remainingLive = latestConn.devices.filter((d) => isDeviceLive(d)).length;
        if (latestConn.devices.length === 0 || remainingLive === 0) {
          clearPendingSessionReadForNode(null);
          resetCoordinatorForNodeSwitch();
          useSessionStore.getState().reset();
          useProjectStore.getState().reset();
          useWorkspaceStore.getState().reset();
          useWorkspaceCanvasStore.getState().reset();
          useTerminalStore.getState().reset();
          usePluginStore.getState().reset();
          usePluginToolProgressStore.getState().reset();
          useBrowserStore.getState().reset();
          useArchiveStore.getState().reset();
          useComputerStore.getState().reset();
          useAutomationStore.getState().reset();
          useArtifactStore.getState().reset();
          useUsageStore.getState().reset();
          useMarketStore.getState().reset();
        }
      }
    });

    const unsubRightSideAutoSync = startRightSideStoreAutoSync(
      () => useSessionStore.getState().activeSessionId,
      () => useSessionStore.getState().activeSessionKey?.nodeId ?? useConnectionStore.getState().focusedNodeId,
    );
    const unsubRightSideBeforeUnload = registerRightSideBeforeUnloadFlush();

    const revalidateVisiblePluginsAndBoard = (
      reason: 'focus' | 'turnSettled',
      eventSessionId?: string,
    ) => {
      if (cancelled || useConnectionStore.getState().connection.status !== 'connected') return;
      const ui = useUiStore.getState();
      const ws = useWorkspaceStore.getState();
      const pluginStore = usePluginStore.getState();
      const conn = useConnectionStore.getState();
      const activeSessionId = (useSessionStore.getState().activeSessionId ?? '').trim();
      const targetSessionId = (eventSessionId ?? '').trim();
      const wsRoot = ws.workspaceRoot || '';
      const activeNodeKey = conn.focusedNodeId || conn.activeNodeId || 'default';
      const daemonId =
        conn.devicesById[activeNodeKey]?.daemonId?.trim() ||
        conn.connection.handshake?.daemonId?.trim() ||
        (activeNodeKey !== 'default' ? activeNodeKey : 'local');

      // 非当前活跃会话回合结束：严禁在后台盲刷，仅标记看板与已启用插件脏态，待切入会话/槽位时再重验。
      if (
        reason === 'turnSettled' &&
        targetSessionId &&
        activeSessionId &&
        targetSessionId !== activeSessionId
      ) {
        markBoardSessionDirty(activeNodeKey, targetSessionId);
        for (const p of pluginStore.plugins) {
          if (p.trusted && p.enabled && !p.requiresPermissionReview) {
            markPluginScopeDirty(daemonId, wsRoot, p.pluginId);
          }
        }
        return;
      }

      const effectiveSessionId = targetSessionId || activeSessionId;
      const projectState = useProjectStore.getState();
      const effectiveDraftSpecs = !effectiveSessionId
        ? resolveEffectiveDraftMountSpecs(projectState.draftMountSpecs, projectState.draftRepoIds)
        : [];
      const draftRepoIds = !effectiveSessionId ? projectState.draftRepoIds : [];
      const effectiveDraftRoot =
        !effectiveSessionId && effectiveDraftSpecs.length > 0
          ? (() => {
              const draftMounts = buildDraftProjectMounts(
                effectiveDraftSpecs,
                projectState.registeredRepos,
              );
              const preferredMountId = projectState.activeDraftMountIdByNode[activeNodeKey] ?? '';
              const preferred =
                draftMounts.find(
                  (m) =>
                    m.mountId === preferredMountId &&
                    m.mountKind !== 'temp_clone' &&
                    Boolean(m.activeTargetPath || m.originRootPath),
                ) ??
                draftMounts.find(
                  (m) =>
                    m.mountKind !== 'temp_clone' &&
                    Boolean(m.activeTargetPath || m.originRootPath),
                );
              return (preferred?.activeTargetPath || preferred?.originRootPath || '').trim();
            })()
          : '';
      const effectivePluginWsRoot = effectiveSessionId ? wsRoot : effectiveDraftRoot;
      const effectivePluginWsScope = buildPluginWorkspaceScope(
        effectivePluginWsRoot,
        effectiveSessionId,
        draftRepoIds,
      );
      const visiblePanes = ui.rightOpen ? (ui.rightSplit ? ui.panes : [ui.panes[0]]) : [];
      const isBoardVisible =
        (ui.boardPlacement === 'floating' && ui.floatingBoardVisible) ||
        visiblePanes.some((p) => !p.activePluginTabId && p.activeTab === 'board');

      // 1. 静默刷新当前活跃会话看板：回合结束强制刷新（若未挂载则标脏）；回焦严格遵守 30s 新鲜窗口（快速回焦零请求）。
      if (reason === 'turnSettled') {
        if (isBoardVisible) {
          void pluginStore.loadBoardStatus(
            { workspaceRoot: wsRoot, sessionId: effectiveSessionId },
            activeNodeKey,
            { force: true },
          );
        } else if (effectiveSessionId) {
          markBoardSessionDirty(activeNodeKey, effectiveSessionId);
        }
      } else if (isBoardVisible) {
        void pluginStore.loadBoardStatus(
          { workspaceRoot: wsRoot, sessionId: effectiveSessionId },
          activeNodeKey,
          { staleAfterMs: 30_000 },
        );
      }

      // 2. 仅对右侧栏展开且处于真实可见态的开放插件槽位触发 SWR 重验；非可见已启用插件在 turnSettled 时标记脏态。
      const now = Date.now();
      const visiblePluginIds = new Set<string>();
      const inlineDetailActive = isRightInlineDetailWidth(ui.rightBaseWidth);

      for (const pane of visiblePanes) {
        if (!pane.activePluginTabId || !pane.activePluginTabId.startsWith('plugin:')) continue;
        const pluginId = pane.activePluginTabId.slice('plugin:'.length).trim();
        if (!pluginId || visiblePluginIds.has(pluginId)) continue;
        const livePlugin = pluginStore.plugins.find((p) => p.pluginId === pluginId);
        if (!livePlugin || !livePlugin.trusted || !livePlugin.enabled || livePlugin.requiresPermissionReview) {
          continue;
        }
        visiblePluginIds.add(pluginId);

        const selectedViewId = (pane.selectedItemPath ?? '').trim();
        const hasDetail = Boolean(
          (pane.sheetOpen || inlineDetailActive) && selectedViewId && selectedViewId !== 'main',
        );
        const targets: Array<{ viewId: string; slot: 'compact' | 'sheet' }> = hasDetail
          ? [
              { viewId: `${selectedViewId}:rail`, slot: 'compact' },
              { viewId: selectedViewId, slot: 'sheet' },
            ]
          : [{ viewId: 'main', slot: 'compact' }];

        for (const tgt of targets) {
          const viewKey = buildPluginViewCacheKey({
            nodeKey: daemonId,
            workspaceScope: effectivePluginWsScope,
            pluginId,
            viewId: tgt.viewId,
            slot: tgt.slot,
          });
          const cached = pluginStore.views[viewKey];
          if (reason === 'turnSettled') {
            void pluginStore.loadPluginView({
              pluginId,
              workspaceRoot: effectivePluginWsRoot,
              sessionId: effectiveSessionId,
              viewId: tgt.viewId,
              slot: tgt.slot,
              force: true,
              ...(draftRepoIds.length > 0 ? { repoIds: draftRepoIds } : {}),
            });
          } else {
            const staleMs =
              cached?.document.staleAfterMs && cached.document.staleAfterMs > 0
                ? cached.document.staleAfterMs
                : 30_000;
            const lastValidated = Math.max(
              cached?.updatedAt ?? 0,
              getPluginViewLastValidatedAt(viewKey),
            );
            if (!cached || now - lastValidated >= staleMs) {
              void pluginStore.loadPluginView({
                pluginId,
                workspaceRoot: effectivePluginWsRoot,
                sessionId: effectiveSessionId,
                viewId: tgt.viewId,
                slot: tgt.slot,
                force: false,
                ...(draftRepoIds.length > 0 ? { repoIds: draftRepoIds } : {}),
              });
            }
          }
        }

        // 仅对当前处于活跃挂载订阅态（listeners.size > 0）的业务切片执行保留 ETag 的条件重验，
        // 严禁风暴重拉历史已关闭详情、不可变 commit 切片或 avatars:resolve。
        const subscribedSlices = sharedPluginDataSliceCache.listSubscribedByPlugin(pluginId, {
          nodeKey: daemonId,
          workspaceScope: effectivePluginWsScope,
        });
        for (const slice of subscribedSlices) {
          if (slice.dataKey === 'avatars:resolve' || slice.dataKey.startsWith('commit:')) continue;
          if (reason === 'focus' && sharedPluginDataSliceCache.isFresh(slice, now)) continue;
          void pluginStore
            .queryPluginData({
              pluginId,
              workspaceRoot: effectivePluginWsRoot,
              sessionId: effectiveSessionId,
              dataKey: slice.dataKey,
              paramsJson: slice.paramsJson,
              revalidateMode: 'conditional',
              conditionalHintKey: '__verdor_revalidate',
              ...(draftRepoIds.length > 0 ? { repoIds: draftRepoIds } : {}),
            })
            .catch(() => {});
        }
      }

      if (reason === 'turnSettled') {
        for (const p of pluginStore.plugins) {
          if (
            p.trusted &&
            p.enabled &&
            !p.requiresPermissionReview &&
            !visiblePluginIds.has(p.pluginId)
          ) {
            markPluginScopeDirty(daemonId, wsRoot, p.pluginId);
          }
        }
      }
    };

    let turnSettledPluginTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleTurnSettledPluginRevalidation = (sessionId?: string) => {
      if (turnSettledPluginTimer !== null) clearTimeout(turnSettledPluginTimer);
      turnSettledPluginTimer = setTimeout(() => {
        turnSettledPluginTimer = null;
        revalidateVisiblePluginsAndBoard('turnSettled', sessionId);
      }, 500);
    };

    const unsubSessionFrame = client.onSessionFrame((frame) => {
      useSessionStore.getState().enqueueSessionFrame(frame);
      // Agent 工具调用完成或回合结算后，后台防抖静默刷新 Git 状态，即使右侧栏收起或改动位于未展开深层子目录也能保持新鲜。
      if (frame.event === 'turnSettled' || frame.event === 'toolCallCompleted') {
        const wsState = useWorkspaceStore.getState();
        const targetRoot = wsState.gitTargetRoot || wsState.workspaceRoot;
        if (targetRoot) {
          wsState.scheduleWorkspaceGitRefresh(targetRoot, frame.event === 'turnSettled' ? 220 : 480);
        }
        if (frame.event === 'turnSettled') {
          scheduleTurnSettledPluginRevalidation(frame.sessionId);
        }
      }
    });

    const unsubSnapshotRefresh = client.onSessionSnapshotRefresh((payload) => {
      useSessionStore.getState().applySnapshotRefresh(payload);
    });

    const unsubBackgroundFrame = client.onBackgroundFrame((frame) => {
      useTerminalStore.getState().applyBackgroundFrame(frame);
    });

    const unsubStreamError = client.onStreamError((info) => {
      recordRendererLog(
        'error',
        'stream',
        `${info.stream || 'unknown'}: ${info.error || 'stream error'}`,
      );
      useSessionStore.getState().handleStreamError(info);
      if (info.stream === 'background' && info.key) {
        useTerminalStore
          .getState()
          .handleBackgroundStreamError(info.key, info.error, info.nodeId);
      }
    });

    const unsubCallbackFrame = client.onCallbackFrame?.((frame) => {
      if (frame.payload === 'pluginToolProgress' || frame.pluginToolProgress) {
        usePluginToolProgressStore.getState().ingestCallbackFrame(frame);
      }
      useSessionStore.getState().handleCallbackFrame(frame);
      useWorkspaceStore.getState().handleCallbackFrame(frame);
    });

    const unsubArtifactEvent = client.artifact?.onArtifactEvent?.((frame) => {
      useArtifactStore.getState().applyArtifactEvent(frame);
      if (frame.event === 'commentChanged') {
        const activeSid = useSessionStore.getState().activeSessionId;
        if (activeSid) {
          if (frame.commentChanged?.targetKind === 'WORKSPACE_FILE') {
            void useWorkspaceStore.getState().syncUnsentWorkspaceCommentsFromDaemon(activeSid);
          } else if (frame.commentChanged?.targetKind === 'ARTIFACT') {
            void useArtifactStore.getState().loadUnsentCommentsForSession(activeSid);
          }
        }
      }
    });

    const unsubArtifactNetworkBlocked = client.artifact?.onArtifactNetworkBlocked?.((report) => {
      useArtifactStore.getState().recordNetworkBlocked(report);
    });

    const unsubPluginWindowCommand = client.onPluginWindowCommand?.((event) => {
      void usePluginStore.getState().handlePluginWindowCommand(event);
    });
    const unsubPluginWindowListChanged = client.onPluginWindowListChanged?.((snapshot) => {
      usePluginStore.getState().syncPluginWindowsSnapshot(snapshot);
    });
    const unsubPluginWindowDocked = client.onPluginWindowDocked?.((event) => {
      const ui = useUiStore.getState();
      ui.setRightOpen(true);
      ui.openPluginInPane(0, `plugin:${event.pluginId}`, {
        ...(event.viewId ? { viewId: event.viewId } : {}),
      });
    });

    // M5 / design/0087：按 nodeId 120ms 防抖合并刷新插件与市场状态，避免连续通知触发冗余网络请求。
    const marketplaceSyncTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const marketplaceSyncWsByNode = new Map<string, string>();
    const MARKETPLACE_SYNC_DEBOUNCE_MS = 120;

    const scheduleMarketplaceSync = (rawNodeId?: string, workspaceRoot?: string) => {
      if (cancelled) return;
      const conn = useConnectionStore.getState();
      const explicitNodeId = (rawNodeId ?? '').trim();
      const nodeKey =
        explicitNodeId ||
        conn.focusedNodeId ||
        conn.activeNodeId ||
        conn.connection.endpointAddress ||
        'default';
      const cleanWs = (workspaceRoot ?? '').trim();
      if (cleanWs) {
        marketplaceSyncWsByNode.set(nodeKey, cleanWs);
      }

      const prevTimer = marketplaceSyncTimers.get(nodeKey);
      if (prevTimer) {
        clearTimeout(prevTimer);
      }
      const timer = setTimeout(() => {
        marketplaceSyncTimers.delete(nodeKey);
        const queuedWs = marketplaceSyncWsByNode.get(nodeKey) ?? '';
        marketplaceSyncWsByNode.delete(nodeKey);
        if (cancelled) return;

        const latestConn = useConnectionStore.getState();
        const hasPool = latestConn.devices.length > 0;
        const isOnline = hasPool
          ? Boolean(
              nodeKey &&
                nodeKey !== 'default' &&
                latestConn.devicesById[nodeKey]?.status === 'connected',
            )
          : latestConn.connection.status === 'connected';
        if (!isOnline) return;

        const activeOrFocusedNodeKey =
          latestConn.focusedNodeId ||
          latestConn.activeNodeId ||
          latestConn.connection.endpointAddress ||
          'default';
        const isFocusedNode = nodeKey === activeOrFocusedNodeKey;
        const effectiveWsRoot =
          queuedWs ||
          (isFocusedNode
            ? useWorkspaceStore.getState().workspaceRoot ||
              useSessionStore.getState().view.session?.workspaceRoot ||
              ''
            : '');
        const scopedNodeArg = explicitNodeId || (nodeKey !== 'default' ? nodeKey : undefined);

        void usePluginStore.getState().refreshPlugins(effectiveWsRoot, scopedNodeArg);

        const marketState = useMarketStore.getState();
        const marketTargetKey =
          (marketState.targetNodeId && marketState.targetNodeId !== 'all'
            ? marketState.targetNodeId.trim()
            : '') || activeOrFocusedNodeKey;
        if (marketTargetKey === nodeKey) {
          if (!marketState.mcpUnsupported) {
            void marketState.loadMcpServers();
          }
          void marketState.loadSkills(effectiveWsRoot);
          if (!marketState.sourcesUnimplemented) {
            void marketState.loadSources(false);
          }
        }
      }, MARKETPLACE_SYNC_DEBOUNCE_MS);
      marketplaceSyncTimers.set(nodeKey, timer);
    };

    const unsubNotice = client.onNotice((frame) => {
      useSessionStore.getState().handleNotice(frame);
      const browserNotice = (frame as { browserControlState?: {
        sessionId?: string;
        tabId?: string;
        controlState?: string;
        controlEpoch?: string | number;
        stateRevision?: string | number;
        displayHost?: string;
        pauseReason?: string;
      } }).browserControlState;
      if (frame.payload === 'browserControlState' && browserNotice?.tabId) {
        const mappedState =
          browserNotice.controlState === 'BROWSER_CONTROL_STATE_AGENT_CONTROLLED'
            ? 'agent_controlled'
            : browserNotice.controlState === 'BROWSER_CONTROL_STATE_AGENT_STANDBY'
              ? 'agent_standby'
              : browserNotice.controlState === 'BROWSER_CONTROL_STATE_PAUSED_BY_HUMAN'
                ? 'paused_by_human'
                : browserNotice.controlState === 'BROWSER_CONTROL_STATE_PAUSED_BY_DEVTOOLS'
                  ? 'paused_by_devtools'
                  : 'idle';
        if (browserNotice.sessionId) {
          useBrowserStore.getState().recordRemoteControlStateNotice({
            sessionId: browserNotice.sessionId,
            tabId: browserNotice.tabId,
            controlState: mappedState,
            controlEpoch: Number(browserNotice.controlEpoch ?? 0),
            stateRevision: Number(browserNotice.stateRevision ?? 0),
            displayHost: browserNotice.displayHost ?? '',
            pauseReason: browserNotice.pauseReason || undefined,
          });
        } else {
          const byPane = useBrowserStore.getState().byPane;
          for (const paneKey of ['pane-0', 'pane-1'] as const) {
            const tab = byPane[paneKey].tabs.find((t) => t.id === browserNotice.tabId);
            if (tab) {
              useBrowserStore.getState().applyControlStateEvent({
                surfaceKey: tab.surfaceKey,
                tabId: tab.id,
                ownerSessionId: '',
                handedOffFromUser: Boolean(tab.handedOffFromUser),
                controlState: mappedState,
                controlEpoch: Number(browserNotice.controlEpoch ?? 0),
                stateRevision: Number(browserNotice.stateRevision ?? 0),
                displayHost: browserNotice.displayHost ?? '',
                pauseReason: browserNotice.pauseReason || undefined,
              });
            }
          }
        }
      }
      if (frame.payload === 'sessionRightSideChanged' && frame.sessionRightSideChanged) {
        const sessionState = useSessionStore.getState();
        const activeSid = sessionState.activeSessionId;
        const activeSummary = activeSid
          ? sessionState.view.session?.sessionId === activeSid
            ? sessionState.view.session
            : sessionState.sessions.find((s) => s.sessionId === activeSid) ?? null
          : null;
        const sanitizeCtx =
          activeSid && activeSid === frame.sessionRightSideChanged.sessionId
            ? buildSessionRightSideSanitizeContext(activeSummary)
            : undefined;
        void handleRightSideChangedNotice(
          frame.sessionRightSideChanged,
          activeSid,
          sanitizeCtx,
          frame.nodeId,
        ).catch(() => {});
      }
      if (frame.payload === 'sessionChanged' && frame.sessionChanged) {
        const { action, sessionId } = frame.sessionChanged;
        const archive = useArchiveStore.getState();
        if (action === 'archived') {
          handleSessionArchived(sessionId, frame.nodeId);
        }
        if (action === 'archived' && useSessionStore.getState().activeSessionId === sessionId) {
          useSessionStore.getState().openNewSessionDraft();
        }
        if (
          action === 'archived' ||
          action === 'unarchived' ||
          (action !== 'edit_diff_changed' &&
            action !== 'read_seq_updated' &&
            action !== 'runtime_phase_changed' &&
            archive.items.some((item) => item.sessionId === sessionId))
        ) {
          void archive.load(frame.nodeId).catch(() => {
            useUiStore.getState().pushToast(
              String(
                rendererI18n.t('app.archiveRefreshFailed', {
                  ns: 'nav',
                  lng: getActiveRendererLocale(),
                }),
              ),
              'warning',
            );
          });
        }
      }
      const rawNoticeFrame = frame as unknown as Record<string, unknown>;
      useProjectStore.getState().handleNotice(frame);
      if (
        frame.payload === 'worktreeDiscovered' &&
        frame.worktreeDiscovered?.autoAttached &&
        frame.worktreeDiscovered.item
      ) {
        const discoveredItem = frame.worktreeDiscovered.item;
        const branchLabel =
          discoveredItem.branch?.trim() || extractProjectName(discoveredItem.worktreePath);
        useUiStore.getState().pushToast(
          String(
            rendererI18n.t('worktreeDiscovery.autoAttachedToast', {
              ns: 'projects',
              lng: getActiveRendererLocale(),
              branch: branchLabel,
            }),
          ),
        );
      }
      usePluginStore.getState().handleNotice(frame, { skipStateChangedRefresh: true });
      if (
        (frame.payload === 'pluginStateChanged' ||
          rawNoticeFrame.payload === 'plugin_state_changed') &&
        (frame.pluginStateChanged || rawNoticeFrame.plugin_state_changed)
      ) {
        const pNotice = (frame.pluginStateChanged ??
          rawNoticeFrame.plugin_state_changed) as Record<string, unknown>;
        const noticeWsRoot =
          typeof pNotice.workspaceRoot === 'string'
            ? pNotice.workspaceRoot
            : typeof pNotice.workspace_root === 'string'
              ? pNotice.workspace_root
              : '';
        scheduleMarketplaceSync(frame.nodeId, noticeWsRoot);
      }
      useAutomationStore.getState().handleNotice(frame);
      if (frame.payload === 'automationChanged') {
        const sessionState = useSessionStore.getState();
        const activeSid = sessionState.activeSessionId;
        const activeNodeId =
          sessionState.activeSessionKey?.nodeId ||
          useConnectionStore.getState().focusedNodeId ||
          useConnectionStore.getState().activeNodeId ||
          '';
        if (activeSid && (!frame.nodeId || !activeNodeId || frame.nodeId === activeNodeId)) {
          void useTerminalStore
            .getState()
            .refreshSessionTasks(activeSid, frame.nodeId || activeNodeId || undefined);
        }
      }
      if (
        (frame.payload === 'projectTopologyChanged' &&
          frame.projectTopologyChanged?.action !== 'renamed') ||
        frame.payload === 'pluginStateChanged'
      ) {
        if (frame.payload === 'pluginStateChanged') {
          useRightSideActivationStore.getState().invalidatePlugin();
        }
        const sessionState = useSessionStore.getState();
        const activeSid = sessionState.activeSessionId;
        if (activeSid) {
          const activeSummary =
            sessionState.view.session?.sessionId === activeSid
              ? sessionState.view.session
              : sessionState.sessions.find((s) => s.sessionId === activeSid) ?? null;
          resanitizeActiveSession(activeSid, buildSessionRightSideSanitizeContext(activeSummary));
        } else if (frame.payload === 'pluginStateChanged') {
          sanitizeWelcomeRightSideForNode(frame.nodeId);
        }
      }
      if (frame.payload === 'noticeGap') {
        void useTerminalStore.getState().refreshActiveSessionTasks(frame.nodeId).catch(() => {});
      }
      if (frame.payload === 'backgroundTask') {
        const notice = frame.backgroundTask;
        const terminalStore = useTerminalStore.getState();
        if (notice) {
          terminalStore.applyBackgroundTaskNotice(notice, frame.nodeId);
        }
        const activeSid = useSessionStore.getState().activeSessionId;
        const wsState = useWorkspaceStore.getState();
        const activeWsRoot = wsState.workspaceRoot;
        const canonicalActiveWsRoot = activeWsRoot
          ? (wsState.canonicalRoots[activeWsRoot] ?? activeWsRoot)
          : '';
        const noticeSid = notice?.sessionId?.trim() ?? '';
        const noticeRoot = notice?.workspaceRoot?.trim() ?? '';
        if (noticeSid) {
          const activeNodeId =
            useConnectionStore.getState().focusedNodeId ||
            useConnectionStore.getState().activeNodeId ||
            '';
          const matchesActiveNode =
            !frame.nodeId || !activeNodeId || frame.nodeId === activeNodeId;
          if (activeSid && noticeSid === activeSid && matchesActiveNode) {
            void terminalStore.refreshSessionTasks(activeSid, frame.nodeId || activeNodeId || undefined);
          } else if (notice?.status === 'TASK_STATUS_SCHEDULED') {
            void terminalStore.refreshActiveSessionTasks(frame.nodeId);
          }
        } else if (notice?.scope === 'TASK_SCOPE_WORKSPACE' || noticeRoot) {
          const nodeHomeDir = resolveNodeHomeDir(useConnectionStore.getState(), frame.nodeId);
          const effectiveWsRoot = activeWsRoot || (!activeSid ? nodeHomeDir : '');
          const canonicalEffectiveWsRoot = effectiveWsRoot
            ? (wsState.canonicalRoots[effectiveWsRoot] ?? effectiveWsRoot)
            : '';
          const matchesActiveWs =
            !effectiveWsRoot ||
            !noticeRoot ||
            noticeRoot === effectiveWsRoot ||
            noticeRoot === canonicalEffectiveWsRoot ||
            (Boolean(nodeHomeDir) && noticeRoot === nodeHomeDir);
          const targetRoot = noticeRoot || effectiveWsRoot;
          if (matchesActiveWs && targetRoot) {
            void terminalStore.refreshWorkspaceTasks(targetRoot);
          }
        } else {
          if (activeWsRoot) {
            void terminalStore.refreshWorkspaceTasks(activeWsRoot);
          }
          if (activeSid) {
            const activeNodeId =
              useConnectionStore.getState().focusedNodeId ||
              useConnectionStore.getState().activeNodeId ||
              '';
            if (!frame.nodeId || !activeNodeId || frame.nodeId === activeNodeId) {
              void terminalStore.refreshSessionTasks(
                activeSid,
                frame.nodeId || activeNodeId || undefined,
              );
            }
          }
          void terminalStore.refreshActiveSessionTasks(frame.nodeId);
        }
      } else if (frame.payload === 'workspaceFsChanged' && frame.workspaceFsChanged) {
        const { workspaceRoot, changedDirs, gitChanged } = frame.workspaceFsChanged;
        void useWorkspaceStore
          .getState()
          .invalidateDirectories(workspaceRoot, changedDirs, gitChanged, frame.nodeId);
      } else if (frame.payload === 'configChanged') {
        // BUG 0112 & design/0069：响应全局配置变更广播，实时同步脱敏配置摘要并作废模型元信息与未识别概览缓存。
        const currentNodeKey =
          frame.nodeId ||
          useConnectionStore.getState().focusedNodeId ||
          useConnectionStore.getState().activeNodeId ||
          useConnectionStore.getState().connection.endpointAddress ||
          'default';
        invalidateModelMetadataCatalog(currentNodeKey);
        invalidateModelRegistryOverview(currentNodeKey);
        useRightSideActivationStore.getState().invalidatePlugin();
        void useConnectionStore
          .getState()
          .refreshConfigSummary(frame.nodeId || undefined)
          .catch(() => {});
        const configScope = (
          frame.configChanged?.scope ??
          ((rawNoticeFrame.config_changed as { scope?: string } | undefined)?.scope ?? '')
        )
          .trim()
          .toLowerCase();
        if (
          configScope === 'marketplace' ||
          configScope === 'mcp' ||
          configScope === 'settings'
        ) {
          scheduleMarketplaceSync(frame.nodeId);
        }
        if (
          getPlatformCapabilities().canUseComputerControl &&
          useConnectionStore.getState().isNodeLocalTransport(frame.nodeId)
        ) {
          void useComputerStore
            .getState()
            .refreshStatus(useSessionStore.getState().activeSessionId ?? undefined)
            .catch(() => {});
        }
      } else if (frame.payload === 'harnessCatalogChanged') {
        useUsageStore.getState().handleNotice(frame);
        void useConnectionStore.getState().refreshHarnesses(false).catch(() => {});
      } else if (frame.payload === 'repoLibraryChanged') {
        useRightSideActivationStore.getState().invalidatePlugin();
        void useProjectStore.getState().loadRegisteredRepos('', frame.nodeId).catch(() => {});
      } else if (frame.payload === 'artifactChanged' && frame.artifactChanged) {
        useArtifactStore.getState().handleArtifactChangedNotice(frame.artifactChanged);
        const activeSid = useSessionStore.getState().activeSessionId;
        if (
          activeSid &&
          hasArtifactsV1Capability(useConnectionStore.getState().connection.handshake?.capabilities)
        ) {
          void useArtifactStore.getState().loadUnsentCommentsForSession(activeSid);
        }
      }
    });

    // 3. 事件驱动同步活跃会话虚拟项目聚焦与会话级/工作区级后台任务兜底拉取。
    let lastSyncedSessionKey = '';
    let lastSyncedSessionId = '';
    let lastDiscoveredProjectKey = '';
    let pendingFocusSync: { key: string; epoch: number } | null = null;
    let cancelPendingCommentsSync: (() => void) | null = null;
    const unsubSessionFocus = useSessionStore.subscribe((state) => {
      const session = state.view.session;
      const key = session ? `${session.sessionId}::${session.projectId || ''}::${session.workspaceRoot || ''}` : '';
      if (key !== lastSyncedSessionKey) {
        lastSyncedSessionKey = key;
        if (session?.projectId && !useProjectStore.getState().projectsById[session.projectId]) {
          void useProjectStore.getState().loadProject(session.projectId);
        }
        useProjectStore.getState().syncActiveSessionFocus();
        const sessionNode =
          (session?.sessionId && state.activeSessionKey?.sessionId === session.sessionId
            ? state.activeSessionKey.nodeId
            : undefined) ||
          (session?.sessionId ? state.nodeIdBySessionId[session.sessionId] : undefined) ||
          undefined;
        const discoverKey = session?.projectId ? `${sessionNode ?? ''}::${session.projectId}` : '';
        if (
          session?.projectId &&
          discoverKey !== lastDiscoveredProjectKey &&
          hasTempCloneWorktreeCapability(sessionNode)
        ) {
          lastDiscoveredProjectKey = discoverKey;
          void useProjectStore
            .getState()
            .discoverProjectWorktrees({ projectId: session.projectId }, sessionNode)
            .catch(() => {});
        }
      }
      const nextSessionId = session?.sessionId ?? '';
      const nextSessionNodeId =
        (state.activeSessionKey?.sessionId === nextSessionId
          ? state.activeSessionKey.nodeId
          : undefined) ||
        (nextSessionId ? state.nodeIdBySessionId[nextSessionId] : undefined) ||
        undefined;
      const nextFocusSessionKey = nextSessionId
        ? `${nextSessionNodeId ?? ''}::${nextSessionId}`
        : '';
      if (!nextFocusSessionKey) {
        lastSyncedSessionId = '';
        pendingFocusSync = null;
        return;
      }
      const gateSnap = getConversationEntranceSnapshot();
      const samePendingRegistration = Boolean(
        pendingFocusSync &&
          pendingFocusSync.key === nextFocusSessionKey &&
          gateSnap.active &&
          gateSnap.sessionId === nextSessionId &&
          pendingFocusSync.epoch === gateSnap.epoch,
      );
      if (nextFocusSessionKey !== lastSyncedSessionId && !samePendingRegistration) {
        // BUG 0207 (P2-2): 一旦切往其他会话立即清空上一已同步会话键，杜绝 A->B(门禁未落定)->A 折返漏消费脏标。
        lastSyncedSessionId = '';
        const connState = useConnectionStore.getState();
        const conn = connState.connection;
        const activeNodeKey =
          nextSessionNodeId || connState.focusedNodeId || connState.activeNodeId || 'default';
        const targetNodeConnected =
          connState.devices.length > 0
            ? connState.devicesById[activeNodeKey]?.status === 'connected' ||
              conn.status === 'connected'
            : conn.status === 'connected';
        if (targetNodeConnected) {
          // BUG 0207 (Q-S5): 仅在 runSessionFocusSync 实际执行时才落定 lastSyncedSessionId，
          // 杜绝门禁中途 cancelConversationEntrance 丢弃挂起回调后再次返回同会话被永久跳过。
          const runSessionFocusSync = () => {
            if (pendingFocusSync?.key === nextFocusSessionKey) {
              pendingFocusSync = null;
            }
            if (useSessionStore.getState().activeSessionId !== nextSessionId) return;
            lastSyncedSessionId = nextFocusSessionKey;
            void useTerminalStore
              .getState()
              .refreshSessionTasks(nextSessionId, nextSessionNodeId);
            if (consumeBoardSessionDirty(activeNodeKey, nextSessionId)) {
              const projState = useProjectStore.getState();
              const focusRoot =
                resolveSessionFocusWorkspaceRoot(
                  useSessionStore.getState().view.session,
                  projState.projectsById,
                  projState.activeMountIdBySession,
                ) ||
                useWorkspaceStore.getState().workspaceRoot ||
                '';
              void usePluginStore.getState().loadBoardStatus(
                {
                  workspaceRoot: focusRoot,
                  sessionId: nextSessionId,
                },
                activeNodeKey,
                { force: true },
              );
            }
            if (hasArtifactsV1Capability(conn.handshake?.capabilities)) {
              const syncUnsentComments = () => {
                cancelPendingCommentsSync = null;
                if (cancelled || useSessionStore.getState().activeSessionId !== nextSessionId) return;
                void useWorkspaceStore
                  .getState()
                  .syncUnsentWorkspaceCommentsFromDaemon(nextSessionId);
                void useArtifactStore
                  .getState()
                  .loadUnsentCommentsForSession(nextSessionId);
              };
              cancelPendingCommentsSync?.();
              cancelPendingCommentsSync = null;
              // 浏览器运行时将低优先级未发评论对账错峰 1 帧，避免与门禁释放瞬间的右侧展开弹簧惊群抢帧。
              if (isBrowserAsyncRenderRuntime()) {
                cancelPendingCommentsSync = scheduleAfterPaintTransition(syncUnsentComments, 1);
              } else {
                syncUnsentComments();
              }
            }
          };
          const queued = registerDeferredRightSideAction(
            nextSessionId,
            'providers-session-focus-sync',
            runSessionFocusSync,
          );
          if (queued) {
            pendingFocusSync = {
              key: nextFocusSessionKey,
              epoch: getConversationEntranceSnapshot().epoch,
            };
          }
        }
      }
    });

    // 冷启动/重载或切换不同项目工作区时，workspaceRoot 可能在建连后才完成水合；
    // 监听其变化并精准拉取该工作区级终端（含重启后历史记录），不触碰 sessionTasksBySessionId。
    let lastSyncedWorkspaceRoot = (() => {
      const ws = useWorkspaceStore.getState();
      return ws.workspaceRoot ? (ws.canonicalRoots[ws.workspaceRoot] ?? ws.workspaceRoot) : '';
    })();
    const unsubWorkspaceTasks = useWorkspaceStore.subscribe((state) => {
      const rawRoot = state.workspaceRoot;
      const nextRoot = rawRoot ? (state.canonicalRoots[rawRoot] ?? rawRoot) : '';
      if (nextRoot === lastSyncedWorkspaceRoot) return;
      lastSyncedWorkspaceRoot = nextRoot;
      if (nextRoot && useConnectionStore.getState().connection.status === 'connected') {
        void useTerminalStore.getState().refreshWorkspaceTasks(nextRoot);
      }
    });

    // 4. 注册窗口回焦 SWR 校对与系统媒体查询变更监听（失焦/离开界面不暂停动画与流式输出，确保画面持续流畅）。
    let focusRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFocusFileRevalidation = () => {
      if (focusRefreshTimer !== null) clearTimeout(focusRefreshTimer);
      focusRefreshTimer = setTimeout(() => {
        focusRefreshTimer = null;
        if (cancelled || useConnectionStore.getState().connection.status !== 'connected') return;
        // 插件与实况看板回焦重验独立于本地 focusRoot（无本地 Git 目录的独立会话亦可重验绑定仓插件）。
        revalidateVisiblePluginsAndBoard('focus');
        const ws = useWorkspaceStore.getState();
        const ui = useUiStore.getState();
        const session = useSessionStore.getState().view.session;
        const proj = useProjectStore.getState();
        const activeMount =
          session && session.mountedRepos?.length
            ? proj.projectsById[session.projectId ?? '']?.mounts?.find(
                (m) => m.mountId === proj.activeMountIdBySession[session.sessionId],
              ) ?? session.mountedRepos.find((m) => m.mountId === proj.activeMountIdBySession[session.sessionId])
            : undefined;
        const focusRoot =
          activeMount?.activeTargetPath ||
          activeMount?.originRootPath ||
          ws.gitTargetRoot ||
          ws.workspaceRoot;
        if (!focusRoot) return;
        const openPaths = ui.panes.flatMap((p) => {
          const isExt = (t: (typeof p.openFileTabs)[number]) =>
            t.isExternal || t.root === EXTERNAL_WORKSPACE_ROOT;
          const paths = p.openFileTabs.filter((t) => !isExt(t)).map((t) => t.path);
          const selectedIsExternal = p.openFileTabs.some(
            (t) => isExt(t) && t.path === p.selectedItemPath,
          );
          if (p.selectedItemPath && !selectedIsExternal) {
            paths.push(p.selectedItemPath);
          }
          return paths;
        });
        void ws.revalidateWorkspaceFiles(focusRoot, openPaths);
        void ws.loadWorkspaceGit(focusRoot, { silent: true });
        if (session?.projectId) {
          const focusSessionNode =
            useSessionStore.getState().getSessionNodeId(session.sessionId) || undefined;
          if (hasTempCloneWorktreeCapability(focusSessionNode)) {
            void proj
              .discoverProjectWorktrees({ projectId: session.projectId }, focusSessionNode)
              .catch(() => {});
          }
        }
      }, 100);
    };

    const isElectronRuntime = getPlatformCapabilities().runtime === 'electron';

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      const docVisible = document.visibilityState === 'visible';
      // 纯 Web 运行时由浏览器标签页可见性驱动节能门控（切标签页/最小化才为 hidden，分屏失焦仍为 visible）；
      // Electron 运行时由主进程可靠窗口事件（minimize/hide/restore/show）驱动，绝不将 blur 视作不可见（BUG 0087 / BUG 0025）。
      if (!isElectronRuntime) {
        useUiStore.getState().setWindowVisible(docVisible);
      }
      if (docVisible) {
        scheduleFocusFileRevalidation();
      }
    };

    const handleFocus = () => {
      const isDocVisible =
        typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      if (isDocVisible) scheduleFocusFileRevalidation();
    };

    useUiStore
      .getState()
      .setWindowVisible(
        isElectronRuntime || typeof document === 'undefined'
          ? true
          : document.visibilityState === 'visible',
      );

    const unsubWindowVisibility =
      typeof client.onWindowVisibility === 'function'
        ? client.onWindowVisibility((event) => {
            const wasVisible = useUiStore.getState().isWindowVisible;
            useUiStore.getState().setWindowVisible(Boolean(event.visible));
            if (!wasVisible && event.visible) {
              scheduleFocusFileRevalidation();
            }
          })
        : () => {};

    const unsubWindowFullscreen =
      typeof client.onWindowFullscreen === 'function'
        ? client.onWindowFullscreen((event) => {
            useUiStore.getState().setWindowFullscreen(Boolean(event.fullscreen));
          })
        : () => {};

    const unsubWindowMaximized =
      typeof client.onWindowMaximized === 'function'
        ? client.onWindowMaximized((event) => {
            useUiStore.getState().setWindowMaximized(Boolean(event.maximized));
          })
        : () => {};

    if (isElectronRuntime && typeof client.getWindowFullscreen === 'function') {
      void client
        .getWindowFullscreen()
        .then((fullscreen) => {
          if (!cancelled) {
            useUiStore.getState().setWindowFullscreen(Boolean(fullscreen));
          }
        })
        .catch(() => {});
    } else {
      useUiStore.getState().setWindowFullscreen(false);
    }

    if (isElectronRuntime && typeof client.getWindowMaximized === 'function') {
      void client
        .getWindowMaximized()
        .then((maximized) => {
          if (!cancelled) {
            useUiStore.getState().setWindowMaximized(Boolean(maximized));
          }
        })
        .catch(() => {});
    } else {
      useUiStore.getState().setWindowMaximized(false);
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }

    const darkMedia =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const reducedMotionMedia =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const handleMediaChange = () => {
      useUiStore.getState().syncSystemMediaQueries();
    };
    darkMedia?.addEventListener?.('change', handleMediaChange);
    reducedMotionMedia?.addEventListener?.('change', handleMediaChange);

    return () => {
      cancelled = true;
      registerDraftNodePoolProbe(null);
      unsubFocusedProjection();
      unsubPassiveCleanupOnSessionLeave();
      deferredPassiveCleanupNodes.clear();
      unsubDevices();
      for (const timer of deferredHydrateTimers.values()) {
        clearTimeout(timer);
      }
      deferredHydrateTimers.clear();
      for (const timer of marketplaceSyncTimers.values()) {
        clearTimeout(timer);
      }
      marketplaceSyncTimers.clear();
      marketplaceSyncWsByNode.clear();
      unsubUpdater();
      unsubOnboardingHint();
      unsubConnection();
      unsubSessionFrame();
      unsubSnapshotRefresh();
      unsubBackgroundFrame();
      unsubStreamError();
      unsubCallbackFrame?.();
      unsubArtifactEvent?.();
      unsubArtifactNetworkBlocked?.();
      unsubPluginWindowCommand?.();
      unsubPluginWindowListChanged?.();
      unsubPluginWindowDocked?.();
      unsubNotice();
      unsubRightSideAutoSync();
      unsubRightSideBeforeUnload();
      cancelPendingCommentsSync?.();
      cancelPendingCommentsSync = null;
      unsubSessionFocus();
      unsubWorkspaceTasks();
      unsubWindowVisibility();
      unsubWindowFullscreen();
      unsubWindowMaximized();

      if (focusRefreshTimer !== null) {
        clearTimeout(focusRefreshTimer);
      }
      if (turnSettledPluginTimer !== null) {
        clearTimeout(turnSettledPluginTimer);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
      darkMedia?.removeEventListener?.('change', handleMediaChange);
      reducedMotionMedia?.removeEventListener?.('change', handleMediaChange);
    };
  }, []);

  return (
    <ErrorBoundary>
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion={reducedMotion}>
          {children}
          <LabelDragOverlay />
        </MotionConfig>
      </LazyMotion>
    </ErrorBoundary>
  );
};

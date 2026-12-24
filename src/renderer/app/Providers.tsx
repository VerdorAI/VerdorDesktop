/**
 * `[Renderer]` 挂载于路由层之上的全局运行时初始化、事件桥接与节能状态协调器。
 */

import React, { useEffect } from 'react';
import { LazyMotion, MotionConfig, domMax } from 'motion/react';
import { hasArtifactsV1Capability } from '@shared/types/artifact';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { resolveMotionConfigReduced } from '@/lib/motion';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useArtifactStore } from '@/stores/artifact.store';
import { useBrowserStore } from '@/stores/browser.store';
import { useComputerStore } from '@/stores/computer.store';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useArchiveStore } from '@/stores/archive.store';
import { useAutomationStore } from '@/stores/automation.store';
import {
  buildSessionRightSideSanitizeContext,
  handleRightSideChangedNotice,
  handleSessionArchived,
  registerRightSideBeforeUnloadFlush,
  resanitizeActiveSession,
  resetCoordinatorForNodeSwitch,
  startRightSideStoreAutoSync,
} from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore } from '@/stores/workspace.store';
import { invalidateModelMetadataCatalog } from '@/features/composer/useModelMetadataCatalog';
import { invalidateModelRegistryOverview } from '@/features/settings/hooks/useModelRegistryOverview';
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
  const activeNodeKey = useConnectionStore(
    (s) =>
      s.activeNodeId ||
      s.connection.handshake?.daemonId ||
      s.connection.endpointAddress ||
      s.connection.mode ||
      '',
  );

  // 全局屏蔽整套系统自带的浏览器原生 hover / title Tooltip（含 Shadow DOM、禁用控件与 SVG <title>）。
  useEffect(() => installGlobalNativeTooltipSuppressor(document), []);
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
  // 仅当用户在设置中显式开启「允许使用内置浏览器 Cookie」时，将 persist:verdor-preview Cookie
  // 实时快照同步至 Daemon 共享 Cookie Store；关闭开关后立刻停止同步并由 Daemon 清空留存。
  useEffect(() => {
    if (connectionStatus !== 'connected') return undefined;
    if (!getPlatformCapabilities().canEmbedNativeBrowser) return undefined;
    const client = getVerdorClient();
    const nativeBrowser = client.browser;
    if (
      !nativeBrowser ||
      typeof nativeBrowser.exportLegacyCookies !== 'function' ||
      typeof client.browserImportCookies !== 'function'
    ) {
      return undefined;
    }

    let cancelled = false;
    let enabled = false;
    let inFlight = false;
    let pendingAgain = false;

    const syncSnapshotToDaemon = async () => {
      if (cancelled || !enabled) return;
      if (inFlight) {
        pendingAgain = true;
        return;
      }
      inFlight = true;
      try {
        do {
          pendingAgain = false;
          if (!enabled || cancelled) return;
          const cookies = await nativeBrowser.exportLegacyCookies?.();
          if (cancelled || !enabled || !cookies) return;
          await client.browserImportCookies?.(cookies, 'electron-sync-snapshot');
        } while (pendingAgain && !cancelled && enabled);
      } catch {
        // 连接旧版 Daemon 或节点短暂波动时静默跳过，不打扰桌面原生浏览体验
      } finally {
        inFlight = false;
      }
    };

    void client
      .getConfigSummary()
      .then((summary) => {
        if (cancelled) return;
        enabled = Boolean(summary.allowBrowserInternalCookies);
        if (enabled) {
          void syncSnapshotToDaemon();
        }
      })
      .catch(() => {});

    const unsubCookies = nativeBrowser.onCookiesChanged?.(() => {
      if (enabled) {
        void syncSnapshotToDaemon();
      }
    });

    const handleToggleEvent = (event: Event) => {
      const next = Boolean((event as CustomEvent<boolean>).detail);
      enabled = next;
      if (enabled) {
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
  }, [activeNodeKey, connectionStatus]);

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

    const reportCurrentSession = (sessionId: string | null) => {
      void nativeBrowser.reportActiveSession?.(sessionId ?? '').catch(() => {});
    };
    reportCurrentSession(useSessionStore.getState().activeSessionId);
    const unsubSession = useSessionStore.subscribe((state, prev) => {
      if (state.activeSessionId !== prev.activeSessionId) {
        reportCurrentSession(state.activeSessionId);
      }
    });

    // 将各会话已打开的全部内置浏览器标签页增量同步给主进程，供智能体自动列举与免交接控制。
    const syncedFingerprints = new Map<string, string>();
    const syncAllSessionTabs = () => {
      if (typeof nativeBrowser.syncSessionTabs !== 'function') return;
      const { bySession } = useBrowserStore.getState();
      const aliveSessionIds = new Set<string>();
      for (const [sid, bucket] of Object.entries(bySession)) {
        if (!sid || sid === '__default__') continue;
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
        return prefs;
      });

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

    // 2. 桥接 VerdorClient 下行推送流（同时兼容 Electron IPC 与纯 Web Connect 模式）。
    const unsubConnection = client.onConnectionState((state) => {
      const prevConnection = useConnectionStore.getState().connection;
      const previousStatus = prevConnection.status;
      const previousEpoch = prevConnection.handshake?.daemonEpoch ?? '';
      const nextEpoch = state.handshake?.daemonEpoch ?? '';
      const isNewConnection =
        state.status === 'connected' &&
        (previousStatus !== 'connected' || (nextEpoch !== '' && nextEpoch !== previousEpoch));
      useConnectionStore.getState().applyConnectionState(state);
      if (isNewConnection) {
        const workspace = useWorkspaceStore.getState();
        const { draftWorkspaceRoot } = useSessionStore.getState();
        const safeDraftRoot = sanitizeWorkspaceRpcRoot(draftWorkspaceRoot);
        if (!workspace.workspaceRoot && safeDraftRoot) {
          workspace.setWorkspaceRoot(safeDraftRoot);
        }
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
        } else {
          useArtifactStore.getState().reset();
        }
        useWorkspaceStore.getState().rearmWorkspaceWatches();
        if (activeWsRoot) {
          useWorkspaceStore.getState().ensureWorkspaceWatch(activeWsRoot, { force: true });
          void useWorkspaceStore.getState().loadWorkspaceGit(activeWsRoot, { silent: true });
        }
      } else if (state.status === 'disconnected' && previousStatus !== 'disconnected') {
        resetCoordinatorForNodeSwitch();
        useSessionStore.getState().reset();
        useProjectStore.getState().reset();
        useWorkspaceStore.getState().reset();
        useWorkspaceCanvasStore.getState().reset();
        useTerminalStore.getState().reset();
        usePluginStore.getState().reset();
        useBrowserStore.getState().reset();
        useComputerStore.getState().reset();
        useAutomationStore.getState().reset();
        useArtifactStore.getState().reset();
      }
    });

    const unsubRightSideAutoSync = startRightSideStoreAutoSync(
      () => useSessionStore.getState().activeSessionId,
    );
    const unsubRightSideBeforeUnload = registerRightSideBeforeUnloadFlush();

    const unsubSessionFrame = client.onSessionFrame((frame) => {
      useSessionStore.getState().enqueueSessionFrame(frame);
      // Agent 工具调用完成或回合结算后，后台防抖静默刷新 Git 状态，即使右侧栏收起或改动位于未展开深层子目录也能保持新鲜。
      if (frame.event === 'turnSettled' || frame.event === 'toolCallCompleted') {
        const wsState = useWorkspaceStore.getState();
        const targetRoot = wsState.gitTargetRoot || wsState.workspaceRoot;
        if (targetRoot) {
          wsState.scheduleWorkspaceGitRefresh(targetRoot, frame.event === 'turnSettled' ? 220 : 480);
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
        useTerminalStore.getState().handleBackgroundStreamError(info.key, info.error);
      }
    });

    const unsubCallbackFrame = client.onCallbackFrame?.((frame) => {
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
        ).catch(() => {});
      }
      if (frame.payload === 'sessionChanged' && frame.sessionChanged) {
        const { action, sessionId } = frame.sessionChanged;
        const archive = useArchiveStore.getState();
        if (action === 'archived') {
          handleSessionArchived(sessionId);
        }
        if (action === 'archived' && useSessionStore.getState().activeSessionId === sessionId) {
          useSessionStore.getState().openNewSessionDraft();
        }
        if (action === 'archived' || action === 'unarchived' ||
            archive.items.some((item) => item.sessionId === sessionId)) {
          void archive.load().catch(() => {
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
      useProjectStore.getState().handleNotice(frame);
      usePluginStore.getState().handleNotice(frame);
      useAutomationStore.getState().handleNotice(frame);
      if (frame.payload === 'automationChanged') {
        const activeSid = useSessionStore.getState().activeSessionId;
        if (activeSid) {
          void useTerminalStore.getState().refreshSessionTasks(activeSid);
        }
      }
      if (
        (frame.payload === 'projectTopologyChanged' &&
          frame.projectTopologyChanged?.action !== 'renamed') ||
        frame.payload === 'pluginStateChanged'
      ) {
        const sessionState = useSessionStore.getState();
        const activeSid = sessionState.activeSessionId;
        if (activeSid) {
          const activeSummary =
            sessionState.view.session?.sessionId === activeSid
              ? sessionState.view.session
              : sessionState.sessions.find((s) => s.sessionId === activeSid) ?? null;
          resanitizeActiveSession(activeSid, buildSessionRightSideSanitizeContext(activeSummary));
        }
      }
      if (frame.payload === 'backgroundTask') {
        const notice = frame.backgroundTask;
        const terminalStore = useTerminalStore.getState();
        const activeSid = useSessionStore.getState().activeSessionId;
        const wsState = useWorkspaceStore.getState();
        const activeWsRoot = wsState.workspaceRoot;
        const canonicalActiveWsRoot = activeWsRoot
          ? (wsState.canonicalRoots[activeWsRoot] ?? activeWsRoot)
          : '';
        const noticeSid = notice?.sessionId?.trim() ?? '';
        const noticeRoot = notice?.workspaceRoot?.trim() ?? '';
        if (noticeSid) {
          if (activeSid && noticeSid === activeSid) {
            void terminalStore.refreshSessionTasks(activeSid);
          }
        } else if (notice?.scope === 'TASK_SCOPE_WORKSPACE' || noticeRoot) {
          const matchesActiveWs =
            !activeWsRoot ||
            !noticeRoot ||
            noticeRoot === activeWsRoot ||
            noticeRoot === canonicalActiveWsRoot;
          const targetRoot = noticeRoot || activeWsRoot;
          if (matchesActiveWs && targetRoot) {
            void terminalStore.refreshWorkspaceTasks(targetRoot);
          }
        } else {
          if (activeWsRoot) {
            void terminalStore.refreshWorkspaceTasks(activeWsRoot);
          }
          if (activeSid) {
            void terminalStore.refreshSessionTasks(activeSid);
          }
        }
      } else if (frame.payload === 'workspaceFsChanged' && frame.workspaceFsChanged) {
        const { workspaceRoot, changedDirs, gitChanged } = frame.workspaceFsChanged;
        void useWorkspaceStore.getState().invalidateDirectories(workspaceRoot, changedDirs, gitChanged);
      } else if (frame.payload === 'configChanged') {
        // BUG 0112 & design/0069：响应全局配置变更广播，实时同步脱敏配置摘要并作废模型元信息与未识别概览缓存。
        const currentNodeKey =
          useConnectionStore.getState().activeNodeId ||
          useConnectionStore.getState().connection.endpointAddress ||
          'default';
        invalidateModelMetadataCatalog(currentNodeKey);
        invalidateModelRegistryOverview(currentNodeKey);
        void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
        if (
          getPlatformCapabilities().canUseComputerControl &&
          useConnectionStore.getState().connection.isLocalTransport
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
        void useProjectStore.getState().loadRegisteredRepos().catch(() => {});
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
    const unsubSessionFocus = useSessionStore.subscribe((state) => {
      const session = state.view.session;
      const key = session ? `${session.sessionId}::${session.projectId || ''}::${session.workspaceRoot || ''}` : '';
      if (key !== lastSyncedSessionKey) {
        lastSyncedSessionKey = key;
        if (session?.projectId && !useProjectStore.getState().projectsById[session.projectId]) {
          void useProjectStore.getState().loadProject(session.projectId);
        }
        useProjectStore.getState().syncActiveSessionFocus();
      }
      const nextSessionId = session?.sessionId ?? '';
      if (nextSessionId !== lastSyncedSessionId) {
        lastSyncedSessionId = nextSessionId;
        const conn = useConnectionStore.getState().connection;
        if (nextSessionId && conn.status === 'connected') {
          void useTerminalStore.getState().refreshSessionTasks(nextSessionId);
          if (hasArtifactsV1Capability(conn.handshake?.capabilities)) {
            void useWorkspaceStore
              .getState()
              .syncUnsentWorkspaceCommentsFromDaemon(nextSessionId);
            void useArtifactStore
              .getState()
              .loadUnsentCommentsForSession(nextSessionId);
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
      unsubNotice();
      unsubRightSideAutoSync();
      unsubRightSideBeforeUnload();
      unsubSessionFocus();
      unsubWorkspaceTasks();
      unsubWindowVisibility();
      unsubWindowFullscreen();
      unsubWindowMaximized();

      if (focusRefreshTimer !== null) {
        clearTimeout(focusRefreshTimer);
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

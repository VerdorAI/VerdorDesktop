/**
 * `[Renderer]` 右侧协作浏览器接入 Daemon 统一内置浏览器运行时与一次性旧 Cookie 迁移 Hook。
 *
 * @remarks
 * 承接 `design/0013`、`design/0014` §6 与 `bugs/0033`：
 * - 探测当前已连 Daemon 是否提供统一内置浏览器服务；若连接旧版 Daemon 或离线，自动回退至兼容模式；
 * - 首次在 Electron 桌面端接入具备统一浏览器的 Daemon 时，将旧版 Electron 预览分区的存量 Cookie
 *   一次性导入 Daemon 唯一 Cookie Store，确认后再清理旧分区 Cookie，杜绝两套 Cookie 并存；
 * - 宿主未检测到任何兼容 Chromium 内核时，返回 `runtimeMissing` 供面板呈现三段式引导与一键托管下载。
 */

import * as React from 'react';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type {
  BrowserSurfaceKey,
  BrowserViewportPreset,
  DaemonBrowserFrameEvent,
  DaemonBrowserInputPayload,
  DaemonBrowserInstallProgress,
  DaemonBrowserRuntimeInfo,
} from '@shared/types/browser';
import { getVerdorClient } from '@/platform';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

export interface UseDaemonBrowserOptions {
  readonly visible: boolean;
  readonly sheetOpen: boolean;
  readonly activeSurfaceKey: BrowserSurfaceKey;
  readonly activeUrl: string;
  readonly activePreset: BrowserViewportPreset;
  readonly reloadToken: number;
  readonly legacyBridge?: DesktopBrowserBridge;
}

export interface UseDaemonBrowserResult {
  /** 当前活跃节点是否已切换至 Daemon 统一内置浏览器模式。 */
  readonly daemonMode: boolean;
  /** Daemon 统一浏览器内核探测摘要（未探测或旧版不支持时为 `null`）。 */
  readonly runtimeStatus: DaemonBrowserRuntimeInfo | null;
  /** Daemon 已支持统一浏览器，但宿主机既未装 Chrome/Edge 也未下载内置轻量内核。 */
  readonly runtimeMissing: boolean;
  /** 当前活跃标签页最新的纯 DOM 画面帧 Data URL（无原生窗体穿透）。 */
  readonly frameDataUrl: string | null;
  /** 托管轻量浏览器内核下载进度（下载中或失败态非空）。 */
  readonly installProgress: DaemonBrowserInstallProgress | null;
  readonly installing: boolean;
  readonly installManagedKernel: () => Promise<void>;
  readonly goBack: () => Promise<void>;
  readonly goForward: () => Promise<void>;
  readonly reload: () => Promise<void>;
  readonly closeTab: (surfaceKey: BrowserSurfaceKey) => Promise<void>;
  readonly dispatchInput: (payload: Omit<DaemonBrowserInputPayload, 'tabId'>) => void;
}

const LEGACY_MIGRATION_STORAGE_PREFIX = 'verdor.browser.legacyCookiesMigrated.';

function hasMigratedLegacyCookies(nodeKey: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(`${LEGACY_MIGRATION_STORAGE_PREFIX}${nodeKey}`) === '1';
  } catch {
    return false;
  }
}

function markMigratedLegacyCookies(nodeKey: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LEGACY_MIGRATION_STORAGE_PREFIX}${nodeKey}`, '1');
    }
  } catch {
    // 忽略受限环境存储异常
  }
}

export function useDaemonBrowser({
  visible,
  sheetOpen,
  activeSurfaceKey,
  activeUrl,
  activePreset,
  reloadToken,
  legacyBridge,
}: UseDaemonBrowserOptions): UseDaemonBrowserResult {
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeNodeKey = useConnectionStore(
    (s) =>
      s.activeNodeId ||
      s.connection.handshake?.daemonId ||
      s.connection.endpointAddress ||
      s.connection.mode ||
      '',
  );
  const isConnected = connectionStatus === 'connected';

  const [runtimeStatus, setRuntimeStatus] = React.useState<DaemonBrowserRuntimeInfo | null>(null);
  const [framesByTab, setFramesByTab] = React.useState<Record<string, string>>({});
  const [installProgress, setInstallProgress] = React.useState<DaemonBrowserInstallProgress | null>(
    null,
  );
  const [installing, setInstalling] = React.useState(false);

  const probeGenRef = React.useRef(0);
  const openedTabUrlsRef = React.useRef<Map<string, string>>(new Map());
  const lastReloadTokenRef = React.useRef<number>(reloadToken);

  const refreshRuntimeStatus = React.useCallback(async () => {
    if (!isConnected) {
      setRuntimeStatus(null);
      return;
    }
    const client = getVerdorClient();
    if (typeof client.getBrowserRuntimeStatus !== 'function') {
      setRuntimeStatus(null);
      return;
    }
    const gen = ++probeGenRef.current;
    try {
      const info = await client.getBrowserRuntimeStatus();
      if (gen !== probeGenRef.current) return;
      if (info.unimplemented) {
        setRuntimeStatus(null);
        return;
      }
      setRuntimeStatus(info);
    } catch {
      if (gen !== probeGenRef.current) return;
      setRuntimeStatus(null);
    }
  }, [isConnected]);

  React.useEffect(() => {
    if (!visible && !sheetOpen) return;
    void refreshRuntimeStatus();
  }, [activeNodeKey, refreshRuntimeStatus, sheetOpen, visible]);

  const daemonMode = Boolean(isConnected && runtimeStatus && !runtimeStatus.unimplemented);
  const runtimeMissing = Boolean(daemonMode && runtimeStatus && !runtimeStatus.available);

  // 首次在桌面端连上具备统一浏览器的可用 Daemon 时，一次性将旧版分区 Cookie 迁移至 Daemon 唯一 Cookie Store。
  React.useEffect(() => {
    if (!daemonMode || !runtimeStatus?.available || !activeNodeKey || !legacyBridge) {
      return;
    }
    if (
      typeof legacyBridge.exportLegacyCookies !== 'function' ||
      typeof legacyBridge.clearLegacyCookies !== 'function'
    ) {
      return;
    }
    const client = getVerdorClient();
    if (typeof client.browserImportCookies !== 'function') {
      return;
    }
    if (hasMigratedLegacyCookies(activeNodeKey)) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const legacyCookies = await legacyBridge.exportLegacyCookies?.();
        if (cancelled) return;
        if (!legacyCookies || legacyCookies.length === 0) {
          markMigratedLegacyCookies(activeNodeKey);
          return;
        }
        await client.browserImportCookies?.(legacyCookies, 'electron-legacy-preview');
        if (cancelled) return;
        await legacyBridge.clearLegacyCookies?.();
        markMigratedLegacyCookies(activeNodeKey);
      } catch {
        // 迁移失败时不标记完成，下次可安全重试
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeNodeKey, daemonMode, legacyBridge, runtimeStatus?.available]);

  // 订阅 Daemon 推送的实时画面帧与托管内核下载进度。
  React.useEffect(() => {
    if (!daemonMode) return undefined;
    const client = getVerdorClient();
    const unsubFrame =
      typeof client.onBrowserFrame === 'function'
        ? client.onBrowserFrame((event: DaemonBrowserFrameEvent) => {
            if (!event.tab?.tabId) return;
            if (event.frameDataUrl) {
              setFramesByTab((prev) =>
                prev[event.tab.tabId] === event.frameDataUrl
                  ? prev
                  : { ...prev, [event.tab.tabId]: event.frameDataUrl },
              );
            }
            useBrowserStore.getState().applyNavigationState({
              paneKey: event.tab.tabId as BrowserSurfaceKey,
              url: event.tab.url,
              title: event.tab.title,
              isLoading: event.tab.isLoading,
              canGoBack: event.tab.canGoBack,
              canGoForward: event.tab.canGoForward,
              lastError: event.tab.lastError || undefined,
              recentConsoleErrors: event.tab.recentConsoleErrors,
            });
          })
        : () => {};

    const unsubProgress =
      typeof client.onBrowserInstallProgress === 'function'
        ? client.onBrowserInstallProgress((progress) => {
            setInstallProgress(progress);
            if (progress.done) {
              setInstalling(false);
              if (progress.runtime) {
                setRuntimeStatus(progress.runtime);
              }
            }
          })
        : () => {};

    return () => {
      unsubFrame();
      unsubProgress();
    };
  }, [daemonMode]);

  // 当激活标签页 URL 或视口变化且 Sheet 展开时，驱动 Daemon 统一浏览器打开/导航并开启画面帧订阅。
  React.useEffect(() => {
    if (!daemonMode || !runtimeStatus?.available || !visible || !sheetOpen || !activeUrl) {
      return undefined;
    }
    const client = getVerdorClient();
    if (
      typeof client.browserOpenTab !== 'function' ||
      typeof client.browserWatchTab !== 'function'
    ) {
      return undefined;
    }

    let disposed = false;
    const isMobile = activePreset === 'mobile_390';
    const w = isMobile ? 390 : 1024;
    const h = isMobile ? 844 : 720;

    void (async () => {
      try {
        const lastUrl = openedTabUrlsRef.current.get(activeSurfaceKey);
        const tabInfo =
          lastUrl !== activeUrl
            ? await client.browserOpenTab?.({
                tabId: activeSurfaceKey,
                url: activeUrl,
                viewportWidth: w,
                viewportHeight: h,
                viewportPreset: activePreset,
              })
            : null;
        if (disposed) return;
        openedTabUrlsRef.current.set(activeSurfaceKey, activeUrl);
        if (tabInfo) {
          useBrowserStore.getState().applyNavigationState({
            paneKey: activeSurfaceKey,
            url: tabInfo.url,
            title: tabInfo.title,
            isLoading: tabInfo.isLoading,
            canGoBack: tabInfo.canGoBack,
            canGoForward: tabInfo.canGoForward,
            lastError: tabInfo.lastError || undefined,
            recentConsoleErrors: tabInfo.recentConsoleErrors,
          });
        }
        await client.browserWatchTab?.({
          tabId: activeSurfaceKey,
          maxFps: 4,
          quality: 75,
        });
      } catch (err) {
        if (disposed) return;
        useBrowserStore.getState().applyNavigationState({
          paneKey: activeSurfaceKey,
          url: activeUrl,
          title: '',
          isLoading: false,
          canGoBack: false,
          canGoForward: false,
          lastError: err instanceof Error ? err.message : String(err),
          recentConsoleErrors: [],
        });
      }
    })();

    return () => {
      disposed = true;
      void client.browserUnwatchTab?.(activeSurfaceKey);
    };
  }, [activePreset, activeSurfaceKey, activeUrl, daemonMode, runtimeStatus?.available, sheetOpen, visible]);

  // 同步视口预设切换（自适应 ↔ 390×844 手机视口）。
  React.useEffect(() => {
    if (!daemonMode || !runtimeStatus?.available || !openedTabUrlsRef.current.has(activeSurfaceKey)) {
      return;
    }
    const isMobile = activePreset === 'mobile_390';
    void getVerdorClient().browserControl?.({
      tabId: activeSurfaceKey,
      action: 'set_viewport',
      viewportPreset: activePreset,
      viewportWidth: isMobile ? 390 : 1024,
      viewportHeight: isMobile ? 844 : 720,
    });
  }, [activePreset, activeSurfaceKey, daemonMode, runtimeStatus?.available]);

  // 响应工具栏显式刷新计数递增。
  React.useEffect(() => {
    if (lastReloadTokenRef.current === reloadToken) return;
    lastReloadTokenRef.current = reloadToken;
    if (!daemonMode || !runtimeStatus?.available || !activeUrl) return;
    void getVerdorClient().browserControl?.({
      tabId: activeSurfaceKey,
      action: 'reload',
    });
  }, [activeSurfaceKey, activeUrl, daemonMode, reloadToken, runtimeStatus?.available]);

  const installManagedKernel = React.useCallback(async () => {
    const client = getVerdorClient();
    if (!daemonMode || installing || typeof client.installManagedBrowserRuntime !== 'function') {
      return;
    }
    setInstalling(true);
    setInstallProgress({
      stage: 'resolving',
      percent: 2,
      downloadedBytes: 0,
      totalBytes: 0,
      message: '正在准备下载内置浏览器内核…',
      done: false,
    });
    try {
      const nextRuntime = await client.installManagedBrowserRuntime(false);
      setRuntimeStatus(nextRuntime);
      useUiStore.getState().pushToast('内置浏览器内核已就绪', 'info');
    } catch (error) {
      useUiStore
        .getState()
        .pushToast(
          `下载内置浏览器内核失败：${error instanceof Error ? error.message : String(error)}`,
          'error',
        );
    } finally {
      setInstalling(false);
    }
  }, [daemonMode, installing]);

  const goBack = React.useCallback(async () => {
    await getVerdorClient().browserControl?.({ tabId: activeSurfaceKey, action: 'back' });
  }, [activeSurfaceKey]);

  const goForward = React.useCallback(async () => {
    await getVerdorClient().browserControl?.({ tabId: activeSurfaceKey, action: 'forward' });
  }, [activeSurfaceKey]);

  const reload = React.useCallback(async () => {
    await getVerdorClient().browserControl?.({ tabId: activeSurfaceKey, action: 'reload' });
  }, [activeSurfaceKey]);

  const closeTab = React.useCallback(async (surfaceKey: BrowserSurfaceKey) => {
    openedTabUrlsRef.current.delete(surfaceKey);
    await getVerdorClient().browserControl?.({ tabId: surfaceKey, action: 'close' });
  }, []);

  const dispatchInput = React.useCallback(
    (payload: Omit<DaemonBrowserInputPayload, 'tabId'>) => {
      if (!daemonMode || !runtimeStatus?.available) return;
      void getVerdorClient().browserDispatchInput?.({
        ...payload,
        tabId: activeSurfaceKey,
      });
    },
    [activeSurfaceKey, daemonMode, runtimeStatus?.available],
  );

  return {
    daemonMode,
    runtimeStatus,
    runtimeMissing,
    frameDataUrl: framesByTab[activeSurfaceKey] ?? null,
    installProgress,
    installing,
    installManagedKernel,
    goBack,
    goForward,
    reload,
    closeTab,
    dispatchInput,
  };
}

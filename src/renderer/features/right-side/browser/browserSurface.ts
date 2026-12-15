import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type {
  BrowserNavigationState,
  BrowserPaneKey,
  BrowserSurfaceKey,
  BrowserViewportBounds,
} from '@shared/types/browser';
import {
  normalizeAllowedBrowserUrl,
  parseBrowserSurfaceKey,
  useBrowserStore,
} from '@/stores/browser.store';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';

interface BrowserSurfaceOptions {
  paneKey: BrowserPaneKey;
  bridge: DesktopBrowserBridge;
  getBounds: () => BrowserViewportBounds | null;
  initiallyOccluded: boolean;
}

interface TabSurfaceEntry {
  hasSurface: boolean;
  hidden?: boolean;
  visibilityRevision: number;
  boundsSent?: string;
  navigationToken?: number;
  pendingNavigation?: { latest?: BrowserNavigationState };
}

/** 从当前运行时取得可用的原生桥接，静态 Web 使用 iframe。 */
export function getNativeBrowserBridge(): DesktopBrowserBridge | undefined {
  return getPlatformCapabilities().canEmbedNativeBrowser ? getVerdorClient().browser : undefined;
}

/**
 * 协调单个右侧分栏下多个 Chromium 浏览器标签页表面的显式导航、折叠/切换保活、遮挡与回收。
 *
 * @remarks
 * - 仅在标签页被关闭、清空或整个浏览器模块卸载时销毁 `WebContentsView`；
 * - 折叠 Sheet、切换后台标签或切换其他右侧模块时仅隐藏视图并保留页面实例与滚动定位，
 *   再次展开或切回时直接同步边界并恢复可见，绝不重复 `navigate` 刷新页面。
 */
export function connectBrowserSurface({
  paneKey, bridge, getBounds, initiallyOccluded,
}: BrowserSurfaceOptions) {
  const store = useBrowserStore.getState();
  const entries = new Map<BrowserSurfaceKey, TabSurfaceEntry>();
  let occluded = initiallyOccluded;
  let disposed = false;

  function readPane() {
    return useBrowserStore.getState().byPane[paneKey];
  }

  function getOrCreateEntry(surfaceKey: BrowserSurfaceKey): TabSurfaceEntry {
    let entry = entries.get(surfaceKey);
    if (!entry) {
      entry = { hasSurface: false, visibilityRevision: 0 };
      entries.set(surfaceKey, entry);
    }
    return entry;
  }

  function releaseSurface(surfaceKey: BrowserSurfaceKey) {
    const entry = entries.get(surfaceKey);
    if (!entry) return;
    entry.visibilityRevision += 1;
    entry.pendingNavigation = undefined;
    entry.navigationToken = undefined;
    entry.boundsSent = undefined;
    if (entry.hasSurface || entry.hidden !== undefined) {
      void bridge.disposeView(surfaceKey).catch(reportBridgeError);
    }
    entry.hidden = undefined;
    entry.hasSurface = false;
    entries.delete(surfaceKey);
    store.setSnapshotDataUrl(surfaceKey, null);
  }

  function releaseAll() {
    for (const surfaceKey of [...entries.keys()]) {
      releaseSurface(surfaceKey);
    }
  }

  function hideSurface(surfaceKey: BrowserSurfaceKey, entry: TabSurfaceEntry, captureSnapshot: boolean) {
    if (entry.hidden === true && entry.boundsSent === undefined) return;
    entry.hidden = true;
    entry.boundsSent = undefined;
    const revision = ++entry.visibilityRevision;
    void bridge.setOccluded(surfaceKey, true).then(({ snapshotDataUrl }) => {
      if (!disposed && revision === entry.visibilityRevision && captureSnapshot && occluded) {
        store.setSnapshotDataUrl(surfaceKey, snapshotDataUrl ?? null);
      }
    }).catch((error: unknown) => {
      if (revision === entry.visibilityRevision) entry.hidden = undefined;
      reportBridgeError(error);
    });
  }

  function showSurfaceAt(surfaceKey: BrowserSurfaceKey, entry: TabSurfaceEntry, bounds: BrowserViewportBounds) {
    const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
    if (entry.boundsSent === key && entry.hidden === false) return;
    entry.boundsSent = key;
    const revision = ++entry.visibilityRevision;
    void bridge.syncBounds(surfaceKey, bounds).then(async () => {
      if (disposed || occluded || revision !== entry.visibilityRevision) return;
      if (entry.hidden !== false) {
        entry.hidden = false;
        await bridge.setOccluded(surfaceKey, false);
      }
      if (!disposed && revision === entry.visibilityRevision) {
        store.setSnapshotDataUrl(surfaceKey, null);
      }
    }).catch((error: unknown) => {
      if (revision === entry.visibilityRevision) {
        entry.boundsSent = undefined;
        entry.hidden = undefined;
      }
      reportBridgeError(error);
    });
  }

  function navigateSurface(surfaceKey: BrowserSurfaceKey, entry: TabSurfaceEntry, url: string, bounds: BrowserViewportBounds) {
    const pending: NonNullable<TabSurfaceEntry['pendingNavigation']> = {};
    entry.pendingNavigation = pending;
    void bridge.navigate(surfaceKey, url, bounds).then(() => {
      if (entry.pendingNavigation !== pending) return;
      entry.pendingNavigation = undefined;
      if (pending.latest) store.applyNavigationState(pending.latest);
    }, (error: unknown) => {
      if (entry.pendingNavigation !== pending) return;
      entry.pendingNavigation = undefined;
      store.applyNavigationState({
        paneKey: surfaceKey,
        url,
        title: '',
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        recentConsoleErrors: [],
        ...pending.latest,
        lastError: pending.latest?.lastError || (error instanceof Error ? error.message : String(error)),
      });
    });
  }

  function refresh() {
    if (disposed) return;
    const pane = readPane();
    const aliveSurfaceKeys = new Set<BrowserSurfaceKey>();
    for (const tab of pane.tabs) {
      aliveSurfaceKeys.add(tab.surfaceKey);
    }

    // 1. 仅回收已被显式关闭或清空的标签页视图。
    for (const existingKey of [...entries.keys()]) {
      if (!aliveSurfaceKeys.has(existingKey)) {
        releaseSurface(existingKey);
      }
    }

    const bounds = getBounds();

    // 2. 后台标签页统一隐藏保活（绝不销毁或重新加载），活跃标签页按展开/遮挡状态协调显示。
    for (const tab of pane.tabs) {
      const url = normalizeAllowedBrowserUrl(tab.url);
      if (!url) {
        if (entries.has(tab.surfaceKey)) releaseSurface(tab.surfaceKey);
        continue;
      }

      const isActive = tab.id === pane.activeTabId;
      if (!isActive) {
        const bgEntry = entries.get(tab.surfaceKey);
        if (bgEntry?.hasSurface) {
          hideSurface(tab.surfaceKey, bgEntry, false);
        }
        continue;
      }

      const entry = getOrCreateEntry(tab.surfaceKey);
      const shouldHide = occluded || !bounds || Boolean(tab.navState?.lastError);
      if (shouldHide) {
        hideSurface(tab.surfaceKey, entry, occluded);
      }
      if (!bounds) continue;

      const reqToken = tab.navigationRequest?.token;
      if (tab.managedByAgent && reqToken === undefined) {
        // 由主进程 BrowserAutomationController 直接物化并驱动导航的受控标签页：
        // 渲染层仅同步几何边界与显隐，严禁重复发起 loadURL 抢占导航所有权。
        entry.hasSurface = true;
      } else if (!entry.hasSurface || (reqToken !== undefined && entry.navigationToken !== reqToken)) {
        entry.navigationToken = reqToken;
        entry.hasSurface = true;
        navigateSurface(tab.surfaceKey, entry, url, bounds);
      }
      if (!shouldHide) {
        showSurfaceAt(tab.surfaceKey, entry, bounds);
      }
    }
  }

  const unsubscribeNavigation = bridge.onNavigationState((state) => {
    if (disposed) return;
    const parsed = parseBrowserSurfaceKey(state.paneKey);
    if (parsed.paneKey !== paneKey) return;
    const entry = entries.get(state.paneKey);
    if (!entry || !entry.hasSurface) return;
    if (entry.pendingNavigation) entry.pendingNavigation.latest = state;
    store.applyNavigationState(entry.pendingNavigation ? { ...state, url: '' } : state);
  });

  const unsubscribeStore = useBrowserStore.subscribe((state, previous) => {
    if (state.byPane[paneKey] !== previous.byPane[paneKey]) {
      refresh();
    }
  });
  refresh();

  return {
    refresh,
    setOccluded(next: boolean) {
      if (occluded === next) return;
      occluded = next;
      refresh();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeNavigation();
      unsubscribeStore();
      releaseAll();
    },
  };
}

function reportBridgeError(error: unknown): void {
  console.warn('浏览器预览视图同步失败', error);
}

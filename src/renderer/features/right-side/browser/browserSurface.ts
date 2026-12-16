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
  readonly sessionId: string;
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
 * 协调单个右侧分栏下多个 Chromium 浏览器标签页表面的显式导航、折叠/切会话保活、懒加载、遮挡与回收。
 *
 * @remarks
 * - 仅在标签页于当前会话被显式关闭或清空时销毁 `WebContentsView`；
 * - 切离会话或组件卸载时若标签仍存活于对应会话分桶，跳过 `disposeView` 交由协调器 `suspendSessionSurfaces` 隐藏保活；
 * - 处于 `hydratedLazy === true` 的持久化恢复标签在未展开/未激活前绝不触发 `navigate` 创建原生视图。
 */
export function connectBrowserSurface({
  paneKey, bridge, getBounds, initiallyOccluded,
}: BrowserSurfaceOptions) {
  const store = useBrowserStore.getState();
  const entries = new Map<BrowserSurfaceKey, TabSurfaceEntry>();
  let occluded = initiallyOccluded;
  let disposed = false;

  function readState() {
    const state = useBrowserStore.getState();
    return {
      activeSessionId: state.activeSessionId,
      pane: state.byPane[paneKey],
    };
  }

  function getOrCreateEntry(surfaceKey: BrowserSurfaceKey, sessionId: string): TabSurfaceEntry {
    let entry = entries.get(surfaceKey);
    if (!entry) {
      entry = { sessionId, hasSurface: false, visibilityRevision: 0 };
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

  function releaseAll(preserveLiveTabs = false) {
    const bySession = preserveLiveTabs ? useBrowserStore.getState().bySession : null;
    for (const [surfaceKey, entry] of [...entries.entries()]) {
      if (preserveLiveTabs && bySession) {
        const bucket = bySession[entry.sessionId];
        const stillLive = bucket?.byPane[paneKey].tabs.some((tab) => tab.surfaceKey === surfaceKey);
        if (stillLive) {
          entry.visibilityRevision += 1;
          entry.pendingNavigation = undefined;
          entries.delete(surfaceKey);
          continue;
        }
      }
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
    const { activeSessionId, pane } = readState();
    const aliveSurfaceKeys = new Set<BrowserSurfaceKey>();
    for (const tab of pane.tabs) {
      aliveSurfaceKeys.add(tab.surfaceKey);
    }

    // 1. 仅回收当前会话内被显式关闭/清空的标签页视图；切到其他会话时仅卸下本控制器跟踪，绝不调用 disposeView。
    for (const [existingKey, existingEntry] of [...entries.entries()]) {
      if (existingEntry.sessionId !== activeSessionId) {
        existingEntry.visibilityRevision += 1;
        existingEntry.pendingNavigation = undefined;
        entries.delete(existingKey);
        continue;
      }
      if (!aliveSurfaceKeys.has(existingKey)) {
        releaseSurface(existingKey);
      }
    }

    const bounds = getBounds();

    // 2. 后台标签页统一隐藏保活；懒加载标签在真正展开激活前绝不创建原生视图。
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

      const shouldHide = occluded || !bounds || Boolean(tab.navState?.lastError);

      // 持久化恢复或 LRU 驱逐后的懒加载标签：在遮挡/折叠态下绝不创建原生视图。
      if (tab.hydratedLazy && shouldHide) {
        continue;
      }

      const entry = getOrCreateEntry(tab.surfaceKey, activeSessionId);
      if (shouldHide) {
        hideSurface(tab.surfaceKey, entry, occluded);
      }
      if (!bounds) continue;

      if (tab.hydratedLazy) {
        useBrowserStore.getState().markTabActivated(paneKey, tab.id, activeSessionId);
      }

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
    if (
      state.activeSessionId !== previous.activeSessionId ||
      state.byPane[paneKey] !== previous.byPane[paneKey]
    ) {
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
    dispose(options?: { readonly preserveLiveTabs?: boolean }) {
      if (disposed) return;
      disposed = true;
      unsubscribeNavigation();
      unsubscribeStore();
      releaseAll(Boolean(options?.preserveLiveTabs));
    },
  };
}

function reportBridgeError(error: unknown): void {
  console.warn('浏览器预览视图同步失败', error);
}

import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type {
  BrowserNavigationState,
  BrowserPaneKey,
  BrowserViewportBounds,
} from '@shared/types/browser';
import { normalizeAllowedBrowserUrl, useBrowserStore } from '@/stores/browser.store';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';

interface BrowserSurfaceOptions {
  paneKey: BrowserPaneKey;
  bridge: DesktopBrowserBridge;
  getBounds: () => BrowserViewportBounds | null;
  initiallyOccluded: boolean;
}

/** 从当前运行时取得可用的原生桥接，静态 Web 使用 iframe。 */
export function getNativeBrowserBridge(): DesktopBrowserBridge | undefined {
  return getPlatformCapabilities().canEmbedNativeBrowser ? getVerdorClient().browser : undefined;
}

/**
 * 协调单个 Chromium 视图的显式导航、遮挡与回收。
 *
 * @remarks 恢复前先同步最新边界。遮挡再次出现或槽位销毁时，丢弃上一轮异步结果。
 */
export function connectBrowserSurface({
  paneKey, bridge, getBounds, initiallyOccluded,
}: BrowserSurfaceOptions) {
  const store = useBrowserStore.getState();
  let occluded = initiallyOccluded;
  let hidden: boolean | undefined;
  let visibilityRevision = 0;
  let boundsSent: string | undefined;
  let disposed = false;
  let hasSurface = false;
  let navigationRequest: ReturnType<typeof readPane>['navigationRequest'];
  let pendingNavigation: { latest?: BrowserNavigationState } | undefined;

  function readPane() {
    return useBrowserStore.getState().byPane[paneKey];
  }

  function release() {
    visibilityRevision += 1;
    pendingNavigation = undefined;
    navigationRequest = undefined;
    boundsSent = undefined;
    if (hasSurface || hidden !== undefined) void bridge.disposeView(paneKey).catch(reportBridgeError);
    hidden = undefined;
    hasSurface = false;
  }

  function hide() {
    if (hidden === true && boundsSent === undefined) return;
    hidden = true;
    boundsSent = undefined;
    const revision = ++visibilityRevision;
    void bridge.setOccluded(paneKey, true).then(({ snapshotDataUrl }) => {
      if (!disposed && revision === visibilityRevision && occluded) {
        store.setSnapshotDataUrl(paneKey, snapshotDataUrl ?? null);
      }
    }).catch((error: unknown) => {
      if (revision === visibilityRevision) hidden = undefined;
      reportBridgeError(error);
    });
  }

  function showAt(bounds: BrowserViewportBounds) {
    const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
    if (boundsSent === key) return;
    boundsSent = key;
    const revision = ++visibilityRevision;
    void bridge.syncBounds(paneKey, bounds).then(async () => {
      if (disposed || occluded || revision !== visibilityRevision) return;
      if (hidden !== false) {
        hidden = false;
        await bridge.setOccluded(paneKey, false);
      }
      if (!disposed && revision === visibilityRevision) {
        store.setSnapshotDataUrl(paneKey, null);
      }
    }).catch((error: unknown) => {
      if (revision === visibilityRevision) {
        boundsSent = undefined;
        hidden = undefined;
      }
      reportBridgeError(error);
    });
  }

  function navigate(url: string, bounds: BrowserViewportBounds) {
    const pending: NonNullable<typeof pendingNavigation> = {};
    pendingNavigation = pending;
    void bridge.navigate(paneKey, url, bounds).then(() => {
      if (pendingNavigation !== pending) return;
      pendingNavigation = undefined;
      if (pending.latest) store.applyNavigationState(pending.latest);
    }, (error: unknown) => {
      if (pendingNavigation !== pending) return;
      pendingNavigation = undefined;
      store.applyNavigationState({
        paneKey,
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
    const url = normalizeAllowedBrowserUrl(pane.url);
    if (!url) {
      release();
      return;
    }

    const bounds = getBounds();
    const shouldHide = occluded || !bounds || Boolean(pane.navState?.lastError);
    if (shouldHide) hide();
    if (!bounds) return;

    if (!hasSurface || navigationRequest !== pane.navigationRequest) {
      navigationRequest = pane.navigationRequest;
      hasSurface = true;
      navigate(url, bounds);
    }
    if (!shouldHide) showAt(bounds);
  }

  const unsubscribeNavigation = bridge.onNavigationState((state) => {
    if (disposed || !hasSurface || state.paneKey !== paneKey) return;
    if (pendingNavigation) pendingNavigation.latest = state;
    store.applyNavigationState(pendingNavigation ? { ...state, url: '' } : state);
  });
  const unsubscribeStore = useBrowserStore.subscribe((state, previous) => {
    const pane = state.byPane[paneKey];
    const prior = previous.byPane[paneKey];
    if (pane.navigationRequest !== prior.navigationRequest || !pane.url && prior.url
      || pane.navState?.lastError !== prior.navState?.lastError || pane.preset !== prior.preset) {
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
      release();
      store.setSnapshotDataUrl(paneKey, null);
    },
  };
}

function reportBridgeError(error: unknown): void {
  console.warn('浏览器预览视图同步失败', error);
}

/**
 * `[Renderer]` Electron 原生 `WebContentsView` 浏览器表面生命周期协调器。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0013`、`design/0061`、`design/0063`、`design/0090`、`incidents/0017` 与 `incidents/0018`：
 * - 管理单分栏多标签的显式导航、会话切换与跨画布卸载时的无损隐藏保活（`preservedSurfacesByBridge`）；
 * - 实施两阶段冻结静帧与原子揭示（`deferHide` → `commitOccludedHidden` / `revealSurface`）消除切页闪白；
 * - 兜底响应主进程 10 分钟空闲回收与 16 槽容量驱逐（`surfaceMissing` 自动重导航恢复及 `onSurfaceDisposed` 失效态同步，见 `incidents/0018`）。
 */

import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type {
  BrowserNavigationState,
  BrowserOccludedResult,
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

// ==============================
// 私有类型定义与跨挂载保活表面注册表
// ==============================

interface BrowserSurfaceOptions {
  paneKey: BrowserPaneKey;
  bridge: DesktopBrowserBridge;
  getBounds: () => BrowserViewportBounds | null;
  initiallyOccluded: boolean;
}

interface TabSurfaceEntry {
  sessionId: string;
  hasSurface: boolean;
  hidden?: boolean;
  pendingDeferredHide?: boolean;
  visibilityRevision: number;
  boundsSent?: string;
  navigationToken?: number;
  pendingNavigation?: { latest?: BrowserNavigationState };
}

const SNAPSHOT_PAINT_TIMEOUT_MS = 120;
// 记录同一 bridge 下因跨画布/分栏卸载而保活的原生表面及最后导航令牌，避免切回时重复调用 loadURL 整页刷新（BUG 0163）。
const preservedSurfacesByBridge = new WeakMap<
  DesktopBrowserBridge,
  Map<BrowserSurfaceKey, number | undefined>
>();

interface LiveBrowserSurfaceRebinder {
  rebindKeys: (
    keyMap: ReadonlyMap<BrowserSurfaceKey, BrowserSurfaceKey>,
    toSessionId: string,
  ) => void;
}

const liveBrowserSurfaceRebinders = new Set<LiveBrowserSurfaceRebinder>();

/**
 * 欢迎态无缝接力至新会话时，在主进程 `rebindSessionSurfaces` 之后、渲染层 `adoptSessionBucket` 之前，
 * 同步原地重绑全部活跃 `connectBrowserSurface` 实例的 `entries` / `activeBlobUrls` 与跨挂载 `preservedSurfaces`，
 * 确保零 `loadURL` 重载（`design/0102`）。
 */
export function rebindLiveBrowserSurfaceKeys(
  keyMap: ReadonlyMap<BrowserSurfaceKey, BrowserSurfaceKey>,
  toSessionId: string,
  explicitBridge?: DesktopBrowserBridge,
): void {
  if (keyMap.size === 0) return;
  const cleanTo = toSessionId.trim();
  for (const controller of liveBrowserSurfaceRebinders) {
    controller.rebindKeys(keyMap, cleanTo);
  }
  const bridge = explicitBridge ?? getNativeBrowserBridge();
  if (bridge) {
    const preserved = preservedSurfacesByBridge.get(bridge);
    if (preserved) {
      for (const [oldKey, newKey] of keyMap) {
        if (oldKey === newKey || !preserved.has(oldKey)) continue;
        const token = preserved.get(oldKey);
        preserved.delete(oldKey);
        preserved.set(newKey, token);
      }
    }
  }
}

function getPreservedSurfaces(bridge: DesktopBrowserBridge): Map<BrowserSurfaceKey, number | undefined> {
  let map = preservedSurfacesByBridge.get(bridge);
  if (!map) {
    map = new Map();
    preservedSurfacesByBridge.set(bridge, map);
  }
  return map;
}

// ==============================
// 导出原生桥接探测与表面生命周期协调器
// ==============================

/** 从当前运行时取得可用的原生桥接，静态 Web 使用 iframe。 */
export function getNativeBrowserBridge(): DesktopBrowserBridge | undefined {
  return getPlatformCapabilities().canEmbedNativeBrowser ? getVerdorClient().browser : undefined;
}

/**
 * 协调单个右侧分栏下多个 Chromium 浏览器标签页表面的显式导航、折叠/切会话保活、懒加载、双缓冲防闪遮挡与回收。
 *
 * @remarks
 * - 仅在标签页于当前会话被显式关闭或清空时销毁 `WebContentsView`；
 * - 切离会话或组件卸载时若标签仍存活于对应会话分桶，跳过 `disposeView` 交由协调器 `suspendSessionSurfaces` 隐藏保活；
 * - 处于 `hydratedLazy === true` 的持久化恢复标签在未展开/未激活前绝不触发 `navigate` 创建原生视图；
 * - **双缓冲零闪交接（`bugs/0156`）**：
 *   - 进场冻结优先走 `setOccluded(key, true, { deferHide: true })` → 渲染层 JPEG `Blob` URL 解码落屏 →
 *     `commitOccludedHidden(key, freezeToken)` 再隐藏原生层；
 *   - 退场恢复优先走单跳原子 `revealSurface(key, bounds)` → 等待原生视图落屏帧 → 再清空静帧快照并 `revokeObjectURL`；
 * - **主进程驱逐自愈（`incidents/0018`）**：当 `revealSurface` 返回 `surfaceMissing: true` 或收到
 *   `onSurfaceDisposed` 通知时，立即清理失效保活缓存并按当前标签 URL 自动重导航，杜绝永久白屏。
 */
export function connectBrowserSurface({
  paneKey, bridge, getBounds, initiallyOccluded,
}: BrowserSurfaceOptions) {
  const store = useBrowserStore.getState();
  const entries = new Map<BrowserSurfaceKey, TabSurfaceEntry>();
  const activeBlobUrls = new Map<BrowserSurfaceKey, string>();
  const preservedSurfaces = getPreservedSurfaces(bridge);
  let occluded = initiallyOccluded;
  let disposed = false;

  function readState() {
    const state = useBrowserStore.getState();
    return {
      activeSessionId: state.activeSessionId,
      pane: state.byPane[paneKey],
    };
  }

  function applySurfaceSnapshot(surfaceKey: BrowserSurfaceKey, nextUrl: string | null) {
    const prevBlob = activeBlobUrls.get(surfaceKey);
    if (nextUrl && nextUrl.startsWith('blob:')) {
      activeBlobUrls.set(surfaceKey, nextUrl);
    } else {
      activeBlobUrls.delete(surfaceKey);
    }
    store.setSnapshotDataUrl(surfaceKey, nextUrl);
    if (prevBlob && prevBlob !== nextUrl) {
      revokeBlobUrlSafe(prevBlob, nextUrl !== null);
    }
  }

  function revokeAllBlobUrls() {
    for (const blobUrl of activeBlobUrls.values()) {
      revokeBlobUrlSafe(blobUrl, false);
    }
    activeBlobUrls.clear();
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
    entry.pendingDeferredHide = false;
    preservedSurfaces.delete(surfaceKey);
    if (entry.hasSurface || entry.hidden !== undefined) {
      void bridge.disposeView(surfaceKey).catch(reportBridgeError);
    }
    entry.hidden = undefined;
    entry.hasSurface = false;
    entries.delete(surfaceKey);
    applySurfaceSnapshot(surfaceKey, null);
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
          // 跨画布或分栏卸载时若存活表面尚未隐藏（含两阶段 deferHide 未兑现），必须立即同步隐藏保活（BUG 0163）；
          // 严禁调用 disposeView，保留页面实例、Cookie 与滚动状态。
          if (entry.hasSurface) {
            preservedSurfaces.set(surfaceKey, entry.navigationToken);
            if (entry.hidden !== true || entry.pendingDeferredHide) {
              entry.hidden = true;
              entry.pendingDeferredHide = false;
              entry.boundsSent = undefined;
              void bridge.setOccluded(surfaceKey, true).catch(reportBridgeError);
            }
          }
          if (activeBlobUrls.has(surfaceKey)) {
            applySurfaceSnapshot(surfaceKey, null);
          }
          entries.delete(surfaceKey);
          continue;
        }
      }
      releaseSurface(surfaceKey);
    }
    if (!preserveLiveTabs) {
      revokeAllBlobUrls();
    }
  }

  function hideSurface(surfaceKey: BrowserSurfaceKey, entry: TabSurfaceEntry, captureSnapshot: boolean) {
    if (entry.hidden === true && entry.boundsSent === undefined) return;
    const wasVisibleSurface = entry.hasSurface && entry.hidden !== true;
    const useTwoPhaseFreeze =
      captureSnapshot &&
      wasVisibleSurface &&
      typeof bridge.commitOccludedHidden === 'function';

    entry.hidden = true;
    entry.pendingDeferredHide = useTwoPhaseFreeze;
    entry.boundsSent = undefined;
    const revision = ++entry.visibilityRevision;

    const freezePromise = useTwoPhaseFreeze
      ? bridge.setOccluded(surfaceKey, true, { deferHide: true })
      : bridge.setOccluded(surfaceKey, true);

    void freezePromise
      .then(async (result) => {
        if (disposed || revision !== entry.visibilityRevision) {
          return;
        }
        if (captureSnapshot && occluded) {
          const snapshotUrl = createSnapshotUrl(result);
          applySurfaceSnapshot(surfaceKey, snapshotUrl);
          if (useTwoPhaseFreeze && snapshotUrl) {
            await waitForSnapshotDecodedAndPainted(snapshotUrl);
          }
        }
        if (
          useTwoPhaseFreeze &&
          !disposed &&
          revision === entry.visibilityRevision &&
          occluded &&
          result.freezeToken !== undefined &&
          typeof bridge.commitOccludedHidden === 'function'
        ) {
          await bridge.commitOccludedHidden(surfaceKey, result.freezeToken);
          if (revision === entry.visibilityRevision) {
            entry.pendingDeferredHide = false;
          }
        } else if (revision === entry.visibilityRevision) {
          entry.pendingDeferredHide = false;
        }
      })
      .catch((error: unknown) => {
        if (revision === entry.visibilityRevision) {
          entry.hidden = undefined;
          entry.pendingDeferredHide = false;
        }
        reportBridgeError(error);
      });
  }

  function showSurfaceAt(surfaceKey: BrowserSurfaceKey, entry: TabSurfaceEntry, bounds: BrowserViewportBounds) {
    const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height},${bounds.cornerRadiusPx ?? 8}`;
    if (entry.boundsSent === key && entry.hidden === false) return;
    entry.boundsSent = key;
    entry.pendingDeferredHide = false;
    const revision = ++entry.visibilityRevision;
    const needsReveal = entry.hidden !== false;

    const showPromise: Promise<BrowserOccludedResult | void> =
      needsReveal && typeof bridge.revealSurface === 'function'
        ? (() => {
            entry.hidden = false;
            return bridge.revealSurface(surfaceKey, bounds);
          })()
        : bridge.syncBounds(surfaceKey, bounds).then(async () => {
            if (disposed || occluded || revision !== entry.visibilityRevision) return undefined;
            if (entry.hidden !== false) {
              entry.hidden = false;
              return bridge.setOccluded(surfaceKey, false);
            }
            return undefined;
          });

    void showPromise
      .then(async (result) => {
        if (disposed || occluded || revision !== entry.visibilityRevision) return;
        // 若主进程因活跃会话尚未切换完毕或已切离而拒绝恢复，回滚本地隐藏标记并保留静帧快照，
        // 避免误清快照且确保后续重试可正确重显（杜绝永久白屏）。
        if (result && typeof result === 'object' && result.rejectedInactiveSession === true) {
          entry.hidden = true;
          entry.boundsSent = undefined;
          return;
        }
        // BUG 0201 / BUG 0163: 若目标原生视图已在隐藏期间被主进程 10 分钟空闲回收或 16 槽容量驱逐，
        // 清除失效保活标记并自动回退按当前标签 URL 重新加载，彻底杜绝永久白屏。
        if (result && typeof result === 'object' && result.surfaceMissing === true) {
          preservedSurfaces.delete(surfaceKey);
          const tab = readState().pane.tabs.find((item) => item.surfaceKey === surfaceKey);
          const recoverUrl = tab ? normalizeAllowedBrowserUrl(tab.url) : null;
          if (recoverUrl) {
            entry.hasSurface = true;
            entry.hidden = false;
            entry.boundsSent = key;
            entry.navigationToken = tab?.navigationRequest?.token;
            preservedSurfaces.set(surfaceKey, entry.navigationToken);
            navigateSurface(surfaceKey, entry, recoverUrl, bounds);
          } else {
            entry.hasSurface = false;
            entry.hidden = undefined;
            entry.boundsSent = undefined;
          }
          applySurfaceSnapshot(surfaceKey, null);
          return;
        }
        if (needsReveal) {
          await waitForAnimationFrames(2);
        }
        if (!disposed && !occluded && revision === entry.visibilityRevision) {
          applySurfaceSnapshot(surfaceKey, null);
        }
      })
      .catch((error: unknown) => {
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
        if (existingEntry.hasSurface) {
          preservedSurfaces.set(existingKey, existingEntry.navigationToken);
        }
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
        preservedSurfaces.delete(tab.surfaceKey);
        useBrowserStore.getState().markTabActivated(paneKey, tab.id, activeSessionId);
      }

      const reqToken = tab.navigationRequest?.token;
      if ((tab.managedByAgent || tab.initialNavHandledByMain) && reqToken === undefined) {
        // 由主进程 BrowserAutomationController 直接物化并驱动首次导航的标签页：
        // 渲染层仅同步几何边界与显隐，严禁重复发起 loadURL 抢占导航所有权。
        entry.hasSurface = true;
        preservedSurfaces.set(tab.surfaceKey, reqToken);
      } else if (
        !entry.hasSurface &&
        !tab.hydratedLazy &&
        preservedSurfaces.has(tab.surfaceKey) &&
        preservedSurfaces.get(tab.surfaceKey) === reqToken
      ) {
        // 切回原对话画布且视图未被驱逐/销毁：直接经 revealSurface 无损恢复，绝不重复 loadURL 刷新页面（BUG 0163）。
        entry.navigationToken = reqToken;
        entry.hasSurface = true;
        entry.hidden = true;
      } else if (!entry.hasSurface || (reqToken !== undefined && entry.navigationToken !== reqToken)) {
        entry.navigationToken = reqToken;
        entry.hasSurface = true;
        preservedSurfaces.set(tab.surfaceKey, reqToken);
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

  const unsubscribeDisposed = bridge.onSurfaceDisposed?.((event) => {
    preservedSurfaces.delete(event.paneKey);
    if (disposed) return;
    const parsed = parseBrowserSurfaceKey(event.paneKey);
    if (parsed.paneKey !== paneKey) return;
    const entry = entries.get(event.paneKey);
    if (entry) {
      entry.visibilityRevision += 1;
      entry.hasSurface = false;
      entry.hidden = undefined;
      entry.boundsSent = undefined;
      entry.navigationToken = undefined;
      entry.pendingDeferredHide = false;
      entry.pendingNavigation = undefined;
    }
    const { pane } = readState();
    const activeTab = pane.tabs.find((tab) => tab.id === pane.activeTabId);
    if (!occluded && activeTab?.surfaceKey === event.paneKey) {
      refresh();
    }
  });

  const unsubscribeStore = useBrowserStore.subscribe((state, previous) => {
    if (
      state.activeSessionId !== previous.activeSessionId ||
      state.byPane[paneKey] !== previous.byPane[paneKey]
    ) {
      refresh();
    }
  });

  const rebinder: LiveBrowserSurfaceRebinder = {
    rebindKeys(keyMap, toSessionId) {
      for (const [oldKey, newKey] of keyMap) {
        if (oldKey === newKey) continue;
        const entry = entries.get(oldKey);
        if (entry) {
          entries.delete(oldKey);
          entry.sessionId = toSessionId;
          entries.set(newKey, entry);
        }
        const blobUrl = activeBlobUrls.get(oldKey);
        if (blobUrl !== undefined) {
          activeBlobUrls.delete(oldKey);
          activeBlobUrls.set(newKey, blobUrl);
        }
        if (preservedSurfaces.has(oldKey)) {
          const token = preservedSurfaces.get(oldKey);
          preservedSurfaces.delete(oldKey);
          preservedSurfaces.set(newKey, token);
        }
      }
    },
  };
  liveBrowserSurfaceRebinders.add(rebinder);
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
      liveBrowserSurfaceRebinders.delete(rebinder);
      unsubscribeNavigation();
      unsubscribeDisposed?.();
      unsubscribeStore();
      releaseAll(Boolean(options?.preserveLiveTabs));
    },
  };
}

// ==============================
// 私有快照解码、Blob URL 回收与帧同步辅助
// ==============================

function createSnapshotUrl(result: BrowserOccludedResult): string | null {
  if (
    result.snapshotBytes &&
    result.snapshotBytes.byteLength > 0 &&
    typeof Blob === 'function' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const bytesCopy = new Uint8Array(result.snapshotBytes.byteLength);
    bytesCopy.set(result.snapshotBytes);
    const blob = new Blob([bytesCopy], { type: result.snapshotMimeType ?? 'image/jpeg' });
    return URL.createObjectURL(blob);
  }
  return result.snapshotDataUrl ?? null;
}

function revokeBlobUrlSafe(url: string, deferOneFrame: boolean): void {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
    return;
  }
  const revoke = () => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // 忽略已释放的 Blob URL
    }
  };
  if (
    deferOneFrame &&
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function'
  ) {
    window.requestAnimationFrame(() => revoke());
    return;
  }
  revoke();
}

async function waitForSnapshotDecodedAndPainted(snapshotUrl: string): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return;
  }
  const paintPromise = (async () => {
    if (typeof Image === 'function') {
      try {
        const img = new Image();
        img.src = snapshotUrl;
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // 图片解码异常时仍推进帧等待，交由后续兜底
      }
    }
    await waitForAnimationFrames(2);
  })();

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, SNAPSHOT_PAINT_TIMEOUT_MS);
    void paintPromise.then(finish, finish);
  });
}

function waitForAnimationFrames(count: number): Promise<void> {
  if (
    count <= 0 ||
    typeof window === 'undefined' ||
    typeof window.requestAnimationFrame !== 'function'
  ) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let remaining = count;
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) {
        resolve();
      } else {
        window.requestAnimationFrame(step);
      }
    };
    window.requestAnimationFrame(step);
  });
}

function reportBridgeError(error: unknown): void {
  console.warn('Failed to sync browser preview surface', error);
}

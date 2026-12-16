import * as React from 'react';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { BrowserViewportBounds } from '@shared/types/browser';
import {
  DEFAULT_BROWSER_SESSION_ID,
  parseBrowserSurfaceKey,
  useBrowserStore,
} from '@/stores/browser.store';
import {
  MOBILE_BREAKPOINT_PX,
  isRightBaseInlineDetail,
  selectPaneOccludedForBrowser,
  useUiStore,
  type UiStoreState,
} from '@/stores/ui.store';
import {
  RIGHT_SIDE_OCCLUSION_EVENT,
  type RightSideOcclusionEventDetail,
} from '../RightSideStack';
import { computeBrowserPresetRect } from './browserHelpers';
import { connectBrowserSurface } from './browserSurface';

function isPaneOccluded(
  state: UiStoreState,
  paneIdx: 0 | 1,
  inlineDetailOverride?: boolean,
): boolean {
  const pane = state.panes[paneIdx];
  const rightSplit = state.rightSplit
    && (typeof window === 'undefined' || window.innerWidth >= MOBILE_BREAKPOINT_PX);
  const browserSurfaceVisible =
    pane.sheetOpen ||
    (inlineDetailOverride !== undefined ? inlineDetailOverride : isRightBaseInlineDetail(state));
  return !state.rightOpen
    || (paneIdx === 1 && !rightSplit)
    || pane.activeTab !== 'browser'
    || Boolean(pane.activePluginTabId)
    || !browserSurfaceVisible
    || selectPaneOccludedForBrowser({ ...state, rightSplit }, paneIdx);
}

/**
 * 将右侧分栏、Sheet 展开动画过渡态与浮层信号合并为视图遮挡状态，并为原生及 Web 预览测量同一个宿主槽位。
 *
 * @remarks
 * 当 `options.isSheetExpanding` 为 `true`（`.tx-sheet` 正在执行展开动画）时，临时将原生 `WebContentsView`
 * 保持在遮挡/静帧冻结态并跳过帧内 `ResizeObserver` 同步，杜绝展开期高频 `syncBounds` IPC 造成卡顿与画面抖动；
 * 展开动画落位后自动恢复实活视口并一次性同步最终边界；
 * 当右侧面板处于宽屏内嵌直显态（`inlineDetail`）时，即使 `sheetOpen === false` 也视原生网页视口为可见并同步边界。
 */
export function useBrowserOcclusion(
  paneIdx: 0 | 1,
  bridge?: DesktopBrowserBridge,
  options?: { readonly isSheetExpanding?: boolean; readonly inlineDetail?: boolean },
) {
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const isSheetExpanding = Boolean(options?.isSheetExpanding);
  const isExpandingRef = React.useRef(isSheetExpanding);
  isExpandingRef.current = isSheetExpanding;
  const inlineDetailRef = React.useRef<boolean | undefined>(options?.inlineDetail);
  inlineDetailRef.current = options?.inlineDetail;
  const syncOcclusionRef = React.useRef<(() => void) | null>(null);
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [isOccluded, setIsOccluded] = React.useState(
    () => isSheetExpanding || isPaneOccluded(useUiStore.getState(), paneIdx, options?.inlineDetail),
  );
  const [viewport, setViewport] = React.useState<{ width: number; height: number }>();

  React.useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let eventOccluded = false;
    let rafId: number | null = null;
    const readOcclusion = () =>
      isExpandingRef.current
      || eventOccluded
      || isPaneOccluded(useUiStore.getState(), paneIdx, inlineDetailRef.current);
    const readRect = () => {
      const rect = host.getBoundingClientRect();
      const { preset } = useBrowserStore.getState().byPane[paneKey];
      return computeBrowserPresetRect(rect, preset);
    };
    const surface = bridge && connectBrowserSurface({
      paneKey,
      bridge,
      initiallyOccluded: readOcclusion(),
      getBounds: () => toNativeBounds(readRect()),
    });

    const flushPendingMaterializations = () => {
      if (!bridge?.ackTabMaterialized) return;
      const browserState = useBrowserStore.getState();
      const currentSessionId = browserState.activeSessionId;
      const matched = browserState.pendingMaterializations.filter((item) => {
        if (item.background) return false;
        const parsed = parseBrowserSurfaceKey(item.surfaceKey);
        if (parsed.paneKey !== paneKey) return false;
        if (
          currentSessionId !== DEFAULT_BROWSER_SESSION_ID &&
          item.sessionId !== currentSessionId
        ) {
          return false;
        }
        return true;
      });
      if (matched.length === 0) return;
      const rect = readRect();
      const bounds = toNativeBounds(rect);
      if (!bounds) return;
      for (const pending of matched) {
        useBrowserStore.getState().clearPendingMaterialize(pending.requestId);
        void bridge.ackTabMaterialized(pending.requestId, pending.surfaceKey, bounds).catch(() => {});
      }
    };

    const sync = () => {
      // 即使处于 Sheet 展开动画或弹窗遮挡态，只要宿主槽位矩形已就绪就立刻回执物化，避免 8s 超时卡死。
      flushPendingMaterializations();
      if (isExpandingRef.current) return;
      const rect = readRect();
      const { width, height } = rect;
      setViewport((current) => current?.width === width && current.height === height
        ? current
        : { width, height });
      surface?.refresh();
    };
    const scheduleSync = () => {
      if (isExpandingRef.current) return;
      sync();
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          sync();
        });
      }
    };
    const syncOcclusion = () => {
      const occluded = readOcclusion();
      surface?.setOccluded(occluded);
      setIsOccluded(occluded);
      flushPendingMaterializations();
      if (!occluded) scheduleSync();
    };
    syncOcclusionRef.current = syncOcclusion;
    const onOcclusionEvent = (event: Event) => {
      const { detail } = event as CustomEvent<RightSideOcclusionEventDetail>;
      if (!detail) return;
      eventOccluded = paneIdx === 0 ? detail.pane0Occluded : detail.pane1Occluded;
      syncOcclusion();
    };
    const observer = new ResizeObserver(sync);
    observer.observe(host);
    const unsubscribeUi = useUiStore.subscribe(syncOcclusion);
    const unsubscribeBrowser = useBrowserStore.subscribe((state, previous) => {
      if (state.pendingMaterializations !== previous.pendingMaterializations) {
        flushPendingMaterializations();
      }
      if (
        state.activeSessionId !== previous.activeSessionId ||
        state.byPane[paneKey].preset !== previous.byPane[paneKey].preset ||
        state.byPane[paneKey].activeTabId !== previous.byPane[paneKey].activeTabId
      ) {
        scheduleSync();
      }
    });
    const onResize = () => {
      syncOcclusion();
      sync();
    };
    const onTransitionEnd = (event: Event) => {
      if (event.target instanceof Element && event.target.contains(host)) sync();
    };
    window.addEventListener(RIGHT_SIDE_OCCLUSION_EVENT, onOcclusionEvent);
    window.addEventListener('resize', onResize);
    window.addEventListener('transitionend', onTransitionEnd, true);
    window.addEventListener('transitioncancel', onTransitionEnd, true);
    syncOcclusion();
    sync();

    return () => {
      syncOcclusionRef.current = null;
      if (rafId !== null && typeof window !== 'undefined') window.cancelAnimationFrame(rafId);
      observer.disconnect();
      unsubscribeUi();
      unsubscribeBrowser();
      window.removeEventListener(RIGHT_SIDE_OCCLUSION_EVENT, onOcclusionEvent);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('transitionend', onTransitionEnd, true);
      window.removeEventListener('transitioncancel', onTransitionEnd, true);
      surface?.dispose({ preserveLiveTabs: true });
    };
  }, [bridge, paneIdx, paneKey]);

  React.useLayoutEffect(() => {
    isExpandingRef.current = isSheetExpanding;
    inlineDetailRef.current = options?.inlineDetail;
    syncOcclusionRef.current?.();
  }, [isSheetExpanding, options?.inlineDetail]);

  return { hostRef, isOccluded, viewport };
}

function toNativeBounds(rect: BrowserViewportBounds): BrowserViewportBounds | null {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  const right = Math.round(rect.x + rect.width);
  const bottom = Math.round(rect.y + rect.height);
  if (right <= x || bottom <= y || x < 0 || y < 0
    || right > window.innerWidth || bottom > window.innerHeight) return null;

  // 渲染层外框（BrowserDepthFrame）已精确测量内槽边界，直接传 insetPx: 0 消除双重缩进耦合。
  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
    insetPx: 0,
  };
}

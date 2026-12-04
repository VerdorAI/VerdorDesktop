import * as React from 'react';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { BrowserViewportBounds } from '@shared/types/browser';
import { useBrowserStore } from '@/stores/browser.store';
import {
  MOBILE_BREAKPOINT_PX, selectPaneOccludedForBrowser, useUiStore, type UiStoreState,
} from '@/stores/ui.store';
import {
  RIGHT_SIDE_OCCLUSION_EVENT,
  type RightSideOcclusionEventDetail,
} from '../RightSideStack';
import { computeBrowserPresetRect } from './browserHelpers';
import { connectBrowserSurface } from './browserSurface';

function isPaneOccluded(state: UiStoreState, paneIdx: 0 | 1): boolean {
  const pane = state.panes[paneIdx];
  const rightSplit = state.rightSplit
    && (typeof window === 'undefined' || window.innerWidth >= MOBILE_BREAKPOINT_PX);
  return !state.rightOpen
    || (paneIdx === 1 && !rightSplit)
    || pane.activeTab !== 'browser'
    || Boolean(pane.activePluginTabId)
    || !pane.sheetOpen
    || selectPaneOccludedForBrowser({ ...state, rightSplit }, paneIdx);
}

/**
 * 将右侧分栏、Sheet 展开态与浮层信号合并为视图遮挡状态，并为原生及 Web 预览测量同一个宿主槽位。
 */
export function useBrowserOcclusion(paneIdx: 0 | 1, bridge?: DesktopBrowserBridge) {
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [isOccluded, setIsOccluded] = React.useState(() => isPaneOccluded(useUiStore.getState(), paneIdx));
  const [viewport, setViewport] = React.useState<{ width: number; height: number }>();

  React.useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let eventOccluded = false;
    let rafId: number | null = null;
    const readOcclusion = () => eventOccluded || isPaneOccluded(useUiStore.getState(), paneIdx);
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

    const sync = () => {
      const { width, height } = readRect();
      setViewport((current) => current?.width === width && current.height === height
        ? current
        : { width, height });
      surface?.refresh();
    };
    const scheduleSync = () => {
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
      if (!occluded) scheduleSync();
    };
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
      if (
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
      if (rafId !== null && typeof window !== 'undefined') window.cancelAnimationFrame(rafId);
      observer.disconnect();
      unsubscribeUi();
      unsubscribeBrowser();
      window.removeEventListener(RIGHT_SIDE_OCCLUSION_EVENT, onOcclusionEvent);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('transitionend', onTransitionEnd, true);
      window.removeEventListener('transitioncancel', onTransitionEnd, true);
      surface?.dispose();
    };
  }, [bridge, paneIdx, paneKey]);

  return { hostRef, isOccluded, viewport };
}

function toNativeBounds(rect: BrowserViewportBounds): BrowserViewportBounds | null {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  const right = Math.round(rect.x + rect.width);
  const bottom = Math.round(rect.y + rect.height);
  if (right <= x || bottom <= y || x < 0 || y < 0
    || right > window.innerWidth || bottom > window.innerHeight) return null;

  // 主进程会对 IPC 边界四边各缩 8px。DOM 槽已预留安全内衬，在此恢复该偏移。
  const inset = 8;
  return {
    x: x - inset,
    y: y - inset,
    width: right - x + inset * 2,
    height: bottom - y + inset * 2,
  };
}

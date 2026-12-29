/**
 * `[Renderer]` 内置浏览器原生 `WebContentsView` 与 Web 预览共享的单一同步遮挡与几何测量 Hook。
 *
 * @remarks
 * 对应设计与调研见 `design/0013`、`design/0061`、`design/0063`、`design/0090` 与 `research/0007`；
 * 直接订阅 `useUiStore` 计算同步遮挡态，协调原生视图矩形广播、透明子窗口 Portal 预热及智能体待物化标签回执，
 * 卸载时完整释放 `ResizeObserver`、全局监听与保活表面句柄。
 */

import * as React from 'react';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { BrowserViewportBounds, BrowserViewportPreset } from '@shared/types/browser';
import { warmElectronOverlayPortal } from '@/lib/electronOverlayPortal';
import {
  DEFAULT_BROWSER_SESSION_ID,
  normalizeAllowedBrowserUrl,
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
import { computeBrowserPresetRect } from './browserHelpers';
import { connectBrowserSurface } from './browserSurface';
import { setActiveNativeBrowserRect } from './browserViewportRegistry';

// ==============================
// 私有遮挡状态判定辅助
// ==============================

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

// ==============================
// 导出遮挡与几何同步 Hook
// ==============================

/**
 * 将右侧分栏、Sheet 展开动画过渡态与重遮挡信号合并为单一同步遮挡真源，为原生及 Web 预览测量同一个宿主槽位。
 *
 * @remarks
 * - **单一同步真源（`bugs/0156`）**：直接订阅 `useUiStore` 推导遮挡状态，移除与 `RIGHT_SIDE_OCCLUSION_EVENT` 的双源冗余竞态滞后；
 * - **活跃浏览器矩形广播**：在 Electron 原生浏览器可见时实时向 `browserViewportRegistry` 同步像素对齐后的客户区矩形并静默预热
 *   同进程透明子窗口 Portal，供 HoverCard 执行几何避让与 AABB 分流；
 * - **亚像素尺寸对齐**：返回的 `viewport` 与 `toNativeBounds` 同源取整，消除遮挡静帧与原生 `WebContentsView` 之间的 `1px` 微缩放跳动。
 */
export function useBrowserOcclusion(
  paneIdx: 0 | 1,
  bridge?: DesktopBrowserBridge,
  options?: {
    readonly isSheetExpanding?: boolean;
    readonly inlineDetail?: boolean;
    readonly forceOccluded?: boolean;
  },
) {
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const isSheetExpanding = Boolean(options?.isSheetExpanding);
  const forceOccluded = Boolean(options?.forceOccluded);
  const isExpandingRef = React.useRef(isSheetExpanding);
  isExpandingRef.current = isSheetExpanding;
  const forceOccludedRef = React.useRef(forceOccluded);
  forceOccludedRef.current = forceOccluded;
  const inlineDetailRef = React.useRef<boolean | undefined>(options?.inlineDetail);
  inlineDetailRef.current = options?.inlineDetail;
  const syncOcclusionRef = React.useRef<(() => void) | null>(null);
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [isOccluded, setIsOccluded] = React.useState(
    () =>
      isSheetExpanding ||
      forceOccluded ||
      isPaneOccluded(useUiStore.getState(), paneIdx, options?.inlineDetail),
  );
  const [viewport, setViewport] = React.useState<{ width: number; height: number }>();

  React.useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let rafId: number | null = null;
    const readOcclusion = () =>
      isExpandingRef.current
      || forceOccludedRef.current
      || isPaneOccluded(useUiStore.getState(), paneIdx, inlineDetailRef.current);
    const readPresetAndRect = () => {
      const rect = host.getBoundingClientRect();
      const { preset } = useBrowserStore.getState().byPane[paneKey];
      return { preset, rect: computeBrowserPresetRect(rect, preset) };
    };
    const surface = bridge && connectBrowserSurface({
      paneKey,
      bridge,
      initiallyOccluded: readOcclusion(),
      getBounds: () => {
        const { preset, rect } = readPresetAndRect();
        return toNativeBounds(rect, preset);
      },
    });

    const syncActiveViewportRegistry = (occluded: boolean, nativeBounds: BrowserViewportBounds | null) => {
      if (!bridge || occluded || !nativeBounds) {
        setActiveNativeBrowserRect(paneKey, null);
        return;
      }
      const pane = useBrowserStore.getState().byPane[paneKey];
      const activeTab = pane.activeTabId
        ? pane.tabs.find((tab) => tab.id === pane.activeTabId) ?? pane.tabs[0]
        : pane.tabs[0];
      const activeUrl = activeTab ? normalizeAllowedBrowserUrl(activeTab.url) : null;
      if (!activeUrl || Boolean(activeTab?.navState?.lastError)) {
        setActiveNativeBrowserRect(paneKey, null);
        return;
      }
      setActiveNativeBrowserRect(paneKey, {
        left: nativeBounds.x,
        top: nativeBounds.y,
        right: nativeBounds.x + nativeBounds.width,
        bottom: nativeBounds.y + nativeBounds.height,
        width: nativeBounds.width,
        height: nativeBounds.height,
      });
      // 首个原生浏览器激活可见时静默预热同进程透明子窗口 Portal，确保后续重叠态 0ms 无闪提升
      warmElectronOverlayPortal();
    };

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
      const { preset, rect } = readPresetAndRect();
      const bounds = toNativeBounds(rect, preset);
      if (!bounds) return;
      for (const pending of matched) {
        useBrowserStore.getState().clearPendingMaterialize(pending.requestId);
        void bridge.ackTabMaterialized(pending.requestId, pending.surfaceKey, bounds).catch(() => {});
      }
    };

    const sync = () => {
      // 即使处于 Sheet 展开动画或弹窗遮挡态，只要宿主槽位矩形已就绪就立刻回执物化，避免 8s 超时卡死。
      flushPendingMaterializations();
      const occluded = readOcclusion();
      if (isExpandingRef.current) {
        syncActiveViewportRegistry(true, null);
        return;
      }
      const { preset, rect } = readPresetAndRect();
      const nativeBounds = toNativeBounds(rect, preset);
      const width = nativeBounds?.width ?? Math.round(rect.width);
      const height = nativeBounds?.height ?? Math.round(rect.height);
      setViewport((current) => current?.width === width && current.height === height
        ? current
        : { width, height });
      syncActiveViewportRegistry(occluded, nativeBounds);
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
      if (occluded) {
        syncActiveViewportRegistry(true, null);
      } else {
        scheduleSync();
      }
    };
    syncOcclusionRef.current = syncOcclusion;
    const observer = new ResizeObserver(sync);
    observer.observe(host);
    const unsubscribeUi = useUiStore.subscribe(syncOcclusion);
    const unsubscribeBrowser = useBrowserStore.subscribe((state, previous) => {
      if (state.pendingMaterializations !== previous.pendingMaterializations) {
        flushPendingMaterializations();
      }
      if (
        state.activeSessionId !== previous.activeSessionId ||
        state.byPane[paneKey] !== previous.byPane[paneKey]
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
      window.removeEventListener('resize', onResize);
      window.removeEventListener('transitionend', onTransitionEnd, true);
      window.removeEventListener('transitioncancel', onTransitionEnd, true);
      setActiveNativeBrowserRect(paneKey, null);
      surface?.dispose({ preserveLiveTabs: true });
    };
  }, [bridge, paneIdx, paneKey]);

  React.useLayoutEffect(() => {
    isExpandingRef.current = isSheetExpanding;
    forceOccludedRef.current = forceOccluded;
    inlineDetailRef.current = options?.inlineDetail;
    syncOcclusionRef.current?.();
  }, [isSheetExpanding, forceOccluded, options?.inlineDetail]);

  return { hostRef, isOccluded, viewport };
}

// ==============================
// 私有像素对齐坐标换算辅助
// ==============================

/** 与 `BrowserDepthFrame`（`p-1` / `4px` + `rounded-lg` / `8px`）及外层 `RightSideCard`（`rounded-xl` / `12px`）严格同心的原生圆角半径。 */
const CONCENTRIC_BROWSER_CORNER_RADIUS_PX = 8;

function toNativeBounds(
  rect: BrowserViewportBounds,
  _preset: BrowserViewportPreset,
): BrowserViewportBounds | null {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  const right = Math.round(rect.x + rect.width);
  const bottom = Math.round(rect.y + rect.height);
  if (right <= x || bottom <= y || x < 0 || y < 0
    || right > window.innerWidth || bottom > window.innerHeight) return null;

  // 渲染层外框（BrowserDepthFrame）已提供 p-1（4px）无内边框同心呼吸边，直接传 insetPx: 0 避免双重缩进；
  // fill 与 mobile_390 统一使用 8px 同心圆角（12px 外卡 - 1px 边框 - 4px 呼吸边 ≈ 8px），
  // 彻底消灭 Electron 45 单值 setBorderRadius 下的左下角直角刺穿与四角缺口。
  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
    insetPx: 0,
    cornerRadiusPx: CONCENTRIC_BROWSER_CORNER_RADIUS_PX,
  };
}

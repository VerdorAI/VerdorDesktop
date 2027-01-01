/**
 * `[Renderer]` 水平滚动列表固定右栏透明化所需的左侧文字 Alpha 羽化裁切同步控制器。
 *
 * @remarks
 * 解决右侧 `sticky right-0` 状态栏与底层 `useHoverPlate` 滑动高亮底板的动画割裂问题：
 * - 右侧固定栏保持 `background: transparent`，使底层 `useHoverPlate` 滑板与选中态底色从行最左到最右一体连贯；
 * - 本 Hook 仅在滚动容器上同步 CSS 自定义属性（`--verdor-hscroll-left`、`--verdor-hscroll-vp`、
 *   `--verdor-hscroll-max`、`--verdor-hscroll-rail-w`），配合 `globals.css` 的 `mask-image`
 *   在左侧文字进入透明右栏前将其自身柔和羽化淡出至 `alpha: 0`；
 * - 垂直滚动期间若 `scrollLeft` 未变化，本 Hook 执行 **0 次 DOM 写入**与 **0 次 React 重渲染**，
 *   对 120Hz 虚拟滚动零开销。
 */

import * as React from 'react';

// ==============================
// 导出配置契约与横向羽化同步 Hook
// ==============================

/**
 * {@link useHorizontalRailFade} 配置参数。
 */
export interface UseHorizontalRailFadeOptions {
  /** 列表水平滚动容器 Ref（如 `git-list-scroll`、`file-tree-scroll` 或 `file-search-scroll`）。 */
  readonly scrollRef: React.RefObject<HTMLElement | null>;
  /** 是否启用监听与变量同步（如列表面板切离当前页签时可置 `false` 省去监听）。 */
  readonly enabled?: boolean;
  /** 可选：列表默认右侧固定栏预留像素宽（供尚未实测单行宽度的行兜底）。 */
  readonly defaultRailWidthPx?: number;
  /** 可选：外部已计算的水平溢出态；省略时由本 Hook 按 `scrollWidth > clientWidth + 1` 自动写入 `data-horizontal-overflow`。 */
  readonly overflowing?: boolean;
  /** 可选：当内容宽度或条目数变化时触发重新同步几何变量的轻量签名。 */
  readonly contentSig?: string | number | null;
}

/**
 * `[Renderer]` 同步水平滚动容器几何 CSS 变量以驱动左侧文字右缘平滑 Alpha 羽化。
 */
export function useHorizontalRailFade({
  scrollRef,
  enabled = true,
  defaultRailWidthPx = 64,
  overflowing,
  contentSig,
}: UseHorizontalRailFadeOptions): void {
  const lastLeftRef = React.useRef<number | null>(null);
  const lastViewportRef = React.useRef<number | null>(null);
  const lastMaxRef = React.useRef<number | null>(null);
  const lastRailRef = React.useRef<number | null>(null);
  const lastOverflowRef = React.useRef<boolean | null>(null);
  const overflowingRef = React.useRef<boolean | undefined>(overflowing);
  overflowingRef.current = overflowing;
  const defaultRailRef = React.useRef<number>(defaultRailWidthPx);
  defaultRailRef.current = defaultRailWidthPx;

  const syncMetrics = React.useCallback(
    (forceGeometry: boolean) => {
      const el = scrollRef.current;
      if (!el || typeof el.style?.setProperty !== 'function') return;

      const nextLeft = Math.max(0, Math.round(el.scrollLeft || 0));
      if (lastLeftRef.current !== nextLeft) {
        lastLeftRef.current = nextLeft;
        el.style.setProperty('--verdor-hscroll-left', `${nextLeft}px`);
      }

      if (!forceGeometry) return;

      const clientW = Math.max(0, Math.round(el.clientWidth || 0));
      const scrollW = Math.max(clientW, Math.round(el.scrollWidth || clientW));
      const maxLeft = Math.max(0, scrollW - clientW);
      const railW = Math.max(0, Math.round(defaultRailRef.current || 0));

      if (lastViewportRef.current !== clientW) {
        lastViewportRef.current = clientW;
        el.style.setProperty('--verdor-hscroll-vp', `${clientW}px`);
      }
      if (lastMaxRef.current !== maxLeft) {
        lastMaxRef.current = maxLeft;
        el.style.setProperty('--verdor-hscroll-max', `${maxLeft}px`);
      }
      if (lastRailRef.current !== railW) {
        lastRailRef.current = railW;
        el.style.setProperty('--verdor-hscroll-rail-w', `${railW}px`);
      }

      if (overflowingRef.current === undefined && el.dataset) {
        const nextOverflow = maxLeft > 1;
        if (lastOverflowRef.current !== nextOverflow) {
          lastOverflowRef.current = nextOverflow;
          el.dataset.horizontalOverflow = nextOverflow ? 'true' : 'false';
        }
      }
    },
    [scrollRef],
  );

  React.useLayoutEffect(() => {
    if (!enabled) {
      lastLeftRef.current = null;
      lastViewportRef.current = null;
      lastMaxRef.current = null;
      lastRailRef.current = null;
      lastOverflowRef.current = null;
      return;
    }
    syncMetrics(true);
  }, [contentSig, defaultRailWidthPx, enabled, overflowing, syncMetrics]);

  React.useEffect(() => {
    if (!enabled) return;
    const el = scrollRef.current;
    if (!el || typeof el.addEventListener !== 'function') return;

    syncMetrics(true);

    const onScroll = () => {
      // 垂直滚动期间 scrollLeft 不变时直接早退，保持 0 次 DOM 样式写入。
      syncMetrics(false);
    };

    el.addEventListener('scroll', onScroll, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => syncMetrics(true));
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [enabled, scrollRef, syncMetrics]);
}

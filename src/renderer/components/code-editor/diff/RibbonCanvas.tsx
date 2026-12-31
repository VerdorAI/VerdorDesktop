/**
 * `[Renderer]` JetBrains 风格中央 SVG 三次贝塞尔连接带与 Hunk 搬运按钮组件（`design/0103`）。
 *
 * @remarks
 * - 严格基于真实测量坐标（`measureSourceRangePixels` / `measureFoldBlockPixels`）在视口范围裁剪绘制，
 *   支持自动换行、块级审阅卡片与 0 行插入/删除细线过渡；
 * - 提供 {@link syncRibbonCanvasDomDirect} 同步直绘路径，在滚动/滚轮同一帧内直接更新 SVG `<path>`
 *   与操作按钮坐标，零 React 重渲染与 1 帧滞后脱钩；
 * - 上下 1px 描边严格对齐半像素（`top + 0.5` / `bottom - 0.5`），与左右双侧 `.verdor-diff-edge-top/bottom`
 *   无缝连通；100% 消费语义 CSS Token，零硬编码色值。
 */

import * as React from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

// ==============================
// 导出连接带几何描述、同步直绘与组件属性
// ==============================

/** 单条待绘制连接带的语义配色变体。 */
export type RibbonColorVariant = 'added' | 'deleted' | 'modified' | 'ours' | 'conflict';

/** 单条 Hunk 三次贝塞尔连接带的真实视口几何快照。 */
export interface RibbonHunkGeometry {
  readonly key: string;
  readonly index: number;
  readonly variant: RibbonColorVariant;
  readonly leftTop: number;
  readonly leftBottom: number;
  readonly leftMidY: number;
  readonly rightTop: number;
  readonly rightBottom: number;
  readonly rightMidY: number;
  readonly fading?: boolean;
  /** 是否显示「向右采用（`»`）」按钮（例如左 → 右还原或 Ours → Result）。 */
  readonly canApplyRight?: boolean;
  readonly applyRightTitle?: string;
  /** 是否显示「向左采用（`«`）」按钮（例如右 → 左或 Theirs → Result）。 */
  readonly canApplyLeft?: boolean;
  readonly applyLeftTitle?: string;
  /** 可选冲突忽略（`×`）按钮（仅三栏合并冲突槽使用）。 */
  readonly canDismiss?: boolean;
  readonly dismissTitle?: string;
}

/** 单对未改动折叠条之间的虚线连接带几何快照。 */
export interface RibbonFoldGeometry {
  readonly key: string;
  readonly leftTop: number;
  readonly leftBottom: number;
  readonly rightTop: number;
  readonly rightBottom: number;
}

/** {@link RibbonCanvas} 组件属性。 */
export interface RibbonCanvasProps {
  readonly containerRef?: React.Ref<HTMLDivElement>;
  readonly width?: number;
  readonly height: number;
  readonly hunks: readonly RibbonHunkGeometry[];
  readonly folds?: readonly RibbonFoldGeometry[];
  readonly onApplyRight?: (index: number) => void;
  readonly onApplyLeft?: (index: number) => void;
  readonly onDismiss?: (index: number) => void;
  /** 拖拽调整左右分栏比时的起始回调（传入指针 clientX）。 */
  readonly onResizeStart?: (clientX: number) => void;
  /** 中央区域鼠标滚轮透传（确保鼠标停在连接带上方亦可驱动双栏同步滚动）。 */
  readonly onWheel?: React.WheelEventHandler<HTMLDivElement>;
  readonly ariaLabel?: string;
}

const COLOR_MAP: Record<RibbonColorVariant, { readonly fill: string; readonly stroke: string }> = {
  added: { fill: 'var(--diff-add-bg)', stroke: 'var(--diff-add-fg)' },
  deleted: { fill: 'var(--diff-del-bg)', stroke: 'var(--diff-del-fg)' },
  modified: { fill: 'var(--diff-mod-bg)', stroke: 'var(--diff-mod-fg)' },
  ours: { fill: 'var(--diff-ours-bg)', stroke: 'var(--diff-ours-fg)' },
  conflict: { fill: 'var(--diff-del-bg)', stroke: 'var(--diff-del-fg)' },
};

/** 生成一条从 `(0, lt..lb)` 到 `(w, rt..rb)` 的对称三次贝塞尔闭合连接带路径。 */
export function buildBezierRibbonPath(
  w: number,
  lt: number,
  lb: number,
  rt: number,
  rb: number,
): string {
  const cx = w * 0.5;
  const f = (n: number) => Number(n.toFixed(1));
  return [
    `M 0 ${f(lt)}`,
    `C ${f(cx)} ${f(lt)}, ${f(cx)} ${f(rt)}, ${f(w)} ${f(rt)}`,
    `L ${f(w)} ${f(rb)}`,
    `C ${f(cx)} ${f(rb)}, ${f(cx)} ${f(lb)}, 0 ${f(lb)}`,
    'Z',
  ].join(' ');
}

/** 生成单条三次贝塞尔边线路径（用于 1px 上下轮廓线或折叠虚线）。 */
export function buildBezierCurveEdge(w: number, ly: number, ry: number): string {
  const cx = w * 0.5;
  const f = (n: number) => Number(n.toFixed(1));
  return `M 0 ${f(ly)} C ${f(cx)} ${f(ly)}, ${f(cx)} ${f(ry)}, ${f(w)} ${f(ry)}`;
}

function computeRibbonBounds(h: RibbonHunkGeometry) {
  const lZero = Math.abs(h.leftBottom - h.leftTop) < 0.5;
  const rZero = Math.abs(h.rightBottom - h.rightTop) < 0.5;
  const lt = lZero ? h.leftTop - 0.5 : h.leftTop + 0.5;
  const lb = lZero ? h.leftTop + 0.5 : Math.max(h.leftBottom - 0.5, lt + 1);
  const rt = rZero ? h.rightTop - 0.5 : h.rightTop + 0.5;
  const rb = rZero ? h.rightTop + 0.5 : Math.max(h.rightBottom - 0.5, rt + 1);
  const fillLt = lZero ? h.leftTop - 1 : h.leftTop;
  const fillLb = lZero ? h.leftTop + 1 : Math.max(h.leftBottom, fillLt + 2);
  const fillRt = rZero ? h.rightTop - 1 : h.rightTop;
  const fillRb = rZero ? h.rightTop + 1 : Math.max(h.rightBottom, fillRt + 2);
  return { lt, lb, rt, rb, fillLt, fillLb, fillRt, fillRb };
}

function computeActionTop(mid: number, safeHeight: number): number {
  return Math.round(Math.max(2, Math.min(safeHeight - 20, mid - 9)));
}

const RIBBON_OVERSCAN_PX = 360;

/**
 * 同步直绘更新已挂载的 SVG 连接带路径与操作按钮位置（零 React state 滞后）。
 * 返回 `true` 表示全部当前可视节点已原位直绘完成；返回 `false` 表示存在未挂载的新节点需要 React 补挂。
 */
export function syncRibbonCanvasDomDirect(
  containerEl: HTMLElement | null,
  width: number,
  height: number,
  hunks: readonly RibbonHunkGeometry[],
  folds: readonly RibbonFoldGeometry[],
): boolean {
  if (!containerEl) return false;
  const svg = containerEl.querySelector<SVGSVGElement>('svg.verdor-ribbon-svg');
  if (!svg) return false;

  const safeHeight = Math.max(1, Math.round(height));
  const overscan = RIBBON_OVERSCAN_PX;
  svg.setAttribute('viewBox', `0 0 ${width} ${safeHeight}`);

  const foldMap = new Map<string, SVGPathElement>();
  for (const el of svg.querySelectorAll<SVGPathElement>('path[data-fold-key]')) {
    const key = el.dataset.foldKey;
    if (key) foldMap.set(key, el);
  }

  let needsReactSync = false;

  for (const f of folds) {
    const minY = Math.min(f.leftTop, f.rightTop);
    const maxY = Math.max(f.leftBottom, f.rightBottom);
    const visible = maxY >= -overscan && minY <= safeHeight + overscan;
    const pathEl = foldMap.get(f.key);
    if (!pathEl) {
      if (visible) needsReactSync = true;
      continue;
    }
    if (!visible) {
      pathEl.style.display = 'none';
      continue;
    }
    pathEl.style.display = '';
    const midL = (f.leftTop + f.leftBottom) * 0.5;
    const midR = (f.rightTop + f.rightBottom) * 0.5;
    pathEl.setAttribute('d', buildBezierCurveEdge(width, midL, midR));
  }

  const groupMap = new Map<string, SVGGElement>();
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-hunk-key]')) {
    const key = g.dataset.hunkKey;
    if (key) groupMap.set(key, g);
  }

  const rightBtnMap = new Map<string, HTMLButtonElement>();
  const leftBtnMap = new Map<string, HTMLButtonElement>();
  const dismissBtnMap = new Map<string, HTMLButtonElement>();
  for (const btn of containerEl.querySelectorAll<HTMLButtonElement>('button[data-hunk-key]')) {
    const key = btn.dataset.hunkKey;
    if (!key) continue;
    if (btn.dataset.slot === 'ribbon-apply-right-btn') rightBtnMap.set(key, btn);
    else if (btn.dataset.slot === 'ribbon-apply-left-btn') leftBtnMap.set(key, btn);
    else if (btn.dataset.slot === 'ribbon-dismiss-btn') dismissBtnMap.set(key, btn);
  }

  for (const h of hunks) {
    const minY = Math.min(h.leftTop, h.rightTop);
    const maxY = Math.max(h.leftBottom, h.rightBottom);
    const visible = maxY >= -overscan && minY <= safeHeight + overscan;
    const g = groupMap.get(h.key);
    if (!g) {
      if (visible) needsReactSync = true;
      continue;
    }

    const rBtn = rightBtnMap.get(h.key);
    const lBtn = leftBtnMap.get(h.key);
    const dBtn = dismissBtnMap.get(h.key);

    if (!visible) {
      g.style.display = 'none';
      if (rBtn) rBtn.style.display = 'none';
      if (lBtn) lBtn.style.display = 'none';
      if (dBtn) dBtn.style.display = 'none';
      continue;
    }

    g.style.display = '';
    const b = computeRibbonBounds(h);
    const fillPath = g.querySelector<SVGPathElement>('path[data-ribbon-role="fill"]');
    const topPath = g.querySelector<SVGPathElement>('path[data-ribbon-role="top"]');
    const bottomPath = g.querySelector<SVGPathElement>('path[data-ribbon-role="bottom"]');
    if (fillPath) fillPath.setAttribute('d', buildBezierRibbonPath(width, b.fillLt, b.fillLb, b.fillRt, b.fillRb));
    if (topPath) topPath.setAttribute('d', buildBezierCurveEdge(width, b.lt, b.rt));
    if (bottomPath) bottomPath.setAttribute('d', buildBezierCurveEdge(width, b.lb, b.rb));

    if (rBtn) {
      rBtn.style.display = '';
      rBtn.style.top = `${computeActionTop(h.leftTop === h.leftBottom ? h.rightMidY : h.leftMidY, safeHeight)}px`;
    }
    if (lBtn) {
      lBtn.style.display = '';
      lBtn.style.top = `${computeActionTop(h.rightTop === h.rightBottom ? h.leftMidY : h.rightMidY, safeHeight)}px`;
    }
    if (dBtn) {
      dBtn.style.display = '';
      dBtn.style.top = `${Math.round(Math.max(2, Math.min(safeHeight - 20, h.leftMidY + 12)))}px`;
    }
  }

  return !needsReactSync;
}

/**
 * `[Renderer]` 中央 SVG 连接带画布与 Hunk 快捷操作浮层。
 */
export const RibbonCanvas = React.memo(function RibbonCanvas({
  containerRef,
  width = 40,
  height,
  hunks,
  folds = [],
  onApplyRight,
  onApplyLeft,
  onDismiss,
  onResizeStart,
  onWheel,
  ariaLabel,
}: RibbonCanvasProps) {
  const safeHeight = Math.max(1, Math.round(height));
  const overscan = RIBBON_OVERSCAN_PX;

  const visibleHunks = hunks.filter((h) => {
    const minY = Math.min(h.leftTop, h.rightTop);
    const maxY = Math.max(h.leftBottom, h.rightBottom);
    return maxY >= -overscan && minY <= safeHeight + overscan;
  });

  const visibleFolds = folds.filter((f) => {
    const minY = Math.min(f.leftTop, f.rightTop);
    const maxY = Math.max(f.leftBottom, f.rightBottom);
    return maxY >= -overscan && minY <= safeHeight + overscan;
  });

  const handleMouseDown = React.useCallback(
    (ev: React.MouseEvent<HTMLDivElement>) => {
      if (!onResizeStart || ev.button !== 0) return;
      if ((ev.target as HTMLElement)?.closest?.('button')) return;
      ev.preventDefault();
      onResizeStart(ev.clientX);
    },
    [onResizeStart],
  );

  return (
    <div
      ref={containerRef}
      data-slot="ribbon-canvas"
      aria-label={ariaLabel}
      onMouseDown={handleMouseDown}
      onWheel={onWheel}
      style={{ width }}
      className={
        onResizeStart
          ? 'verdor-ribbon-strip verdor-ribbon-strip--resizable'
          : 'verdor-ribbon-strip'
      }
    >
      <svg
        className="verdor-ribbon-svg"
        viewBox={`0 0 ${width} ${safeHeight}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {/* 折叠对虚线连接 */}
        {visibleFolds.map((f) => {
          const midL = (f.leftTop + f.leftBottom) * 0.5;
          const midR = (f.rightTop + f.rightBottom) * 0.5;
          return (
            <path
              key={f.key}
              data-fold-key={f.key}
              d={buildBezierCurveEdge(width, midL, midR)}
              fill="none"
              stroke="var(--border)"
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.85"
            />
          );
        })}

        {/* Hunk 填充与上下 1px 轮廓（半像素对齐左右双侧 CSS inset 边框） */}
        {visibleHunks.map((h) => {
          const colors = COLOR_MAP[h.variant];
          const pathClass = h.fading
            ? 'verdor-ribbon-path verdor-ribbon-path--fading'
            : 'verdor-ribbon-path';
          const b = computeRibbonBounds(h);
          return (
            <g key={h.key} className={pathClass} data-hunk-index={h.index} data-hunk-key={h.key}>
              <path
                data-ribbon-role="fill"
                d={buildBezierRibbonPath(width, b.fillLt, b.fillLb, b.fillRt, b.fillRb)}
                fill={colors.fill}
              />
              <path
                data-ribbon-role="top"
                d={buildBezierCurveEdge(width, b.lt, b.rt)}
                fill="none"
                stroke={colors.stroke}
                strokeWidth="1"
                opacity="0.52"
              />
              <path
                data-ribbon-role="bottom"
                d={buildBezierCurveEdge(width, b.lb, b.rb)}
                fill="none"
                stroke={colors.stroke}
                strokeWidth="1"
                opacity="0.52"
              />
            </g>
          );
        })}
      </svg>

      {/* Hunk 快捷操作按钮层（`»` / `«` / `×`） */}
      <div className="verdor-ribbon-action-layer">
        {visibleHunks.map((h) => {
          const showRight = Boolean(h.canApplyRight && onApplyRight);
          const showLeft = Boolean(h.canApplyLeft && onApplyLeft);
          const showDismiss = Boolean(h.canDismiss && onDismiss);
          if (!showRight && !showLeft && !showDismiss) return null;

          const anchorRightY = computeActionTop(
            h.leftTop === h.leftBottom ? h.rightMidY : h.leftMidY,
            safeHeight,
          );
          const anchorLeftY = computeActionTop(
            h.rightTop === h.rightBottom ? h.leftMidY : h.rightMidY,
            safeHeight,
          );

          return (
            <React.Fragment key={`${h.key}-actions`}>
              {showRight ? (
                <button
                  type="button"
                  data-slot="ribbon-apply-right-btn"
                  data-hunk-index={h.index}
                  data-hunk-key={h.key}
                  title={h.applyRightTitle}
                  aria-label={h.applyRightTitle}
                  style={{ top: anchorRightY, left: showLeft ? 3 : Math.round((width - 18) / 2) }}
                  className="verdor-ribbon-action-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onApplyRight?.(h.index);
                  }}
                >
                  <ChevronRight className="size-3" />
                </button>
              ) : null}

              {showLeft ? (
                <button
                  type="button"
                  data-slot="ribbon-apply-left-btn"
                  data-hunk-index={h.index}
                  data-hunk-key={h.key}
                  title={h.applyLeftTitle}
                  aria-label={h.applyLeftTitle}
                  style={{ top: anchorLeftY, right: showRight ? 3 : Math.round((width - 18) / 2) }}
                  className="verdor-ribbon-action-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onApplyLeft?.(h.index);
                  }}
                >
                  <ChevronLeft className="size-3" />
                </button>
              ) : null}

              {showDismiss ? (
                <button
                  type="button"
                  data-slot="ribbon-dismiss-btn"
                  data-hunk-index={h.index}
                  data-hunk-key={h.key}
                  title={h.dismissTitle}
                  aria-label={h.dismissTitle}
                  style={{
                    top: Math.round(Math.max(2, Math.min(safeHeight - 20, h.leftMidY + 12))),
                    left: Math.round((width - 18) / 2),
                  }}
                  className="verdor-ribbon-action-btn"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onDismiss?.(h.index);
                  }}
                >
                  <X className="size-2.5" />
                </button>
              ) : null}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
});

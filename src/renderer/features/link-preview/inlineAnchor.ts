/**
 * `[Renderer]` 跨行折断内联链接的视觉行聚簇与 Floating UI / Base UI 虚拟定位锚点构造模块（对应 `design/0015`）。
 */

// ==============================
// 导出几何矩形与虚拟锚点契约
// ==============================

/**
 * 与 `DOMRect` 兼容的二维布局矩形只读接口（便于测试直接传入纯对象夹具）。
 */
export interface RectLike {
  /** 左边界 X 坐标（像素）。 */
  readonly left: number;
  /** 上边界 Y 坐标（像素）。 */
  readonly top: number;
  /** 右边界 X 坐标（像素）。 */
  readonly right: number;
  /** 下边界 Y 坐标（像素）。 */
  readonly bottom: number;
  /** 矩形宽度（像素）。 */
  readonly width: number;
  /** 矩形高度（像素）。 */
  readonly height: number;
}

/**
 * 视口坐标系下的指针位置（`clientX` / `clientY`）。
 */
export interface PointerCoords {
  /** 指针相对视口左边缘的横坐标（像素）。 */
  readonly x: number;
  /** 指针相对视口上边缘的纵坐标（像素）。 */
  readonly y: number;
}

/**
 * 兼容 Base UI / Floating UI 的虚拟定位锚点协议接口。
 */
export interface InlineVirtualElement {
  /** 返回当前锚定的视口边界矩形。 */
  getBoundingClientRect(): DOMRect;
  /** 关联的真实 DOM 元素，用于悬浮定位器确定滚动容器与剪切上下文。 */
  readonly contextElement?: Element;
}

// ==============================
// 私有可变矩形合并与 DOMRect 适配
// ==============================

// 聚合同行内联片段时使用的可变边界聚合框
interface MutableRect {
  left: number;   // 当前行聚合最小左边界
  top: number;    // 当前行聚合最小上边界
  right: number;  // 当前行聚合最大右边界
  bottom: number; // 当前行聚合最大下边界
}

function toNormalizedRect(rect: RectLike): RectLike | null {
  const width = Number.isFinite(rect.width) ? rect.width : rect.right - rect.left;
  const height = Number.isFinite(rect.height) ? rect.height : rect.bottom - rect.top;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const left = rect.left;
  const top = rect.top;
  const right = Number.isFinite(rect.right) ? rect.right : left + width;
  const bottom = Number.isFinite(rect.bottom) ? rect.bottom : top + height;
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function toDomRect(rect: RectLike): DOMRect {
  if (typeof DOMRect !== 'undefined') {
    return new DOMRect(rect.left, rect.top, rect.width, rect.height);
  }
  return {
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
    toJSON() {
      return {
        x: rect.left,
        y: rect.top,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    },
  } as DOMRect;
}

function axisDistance(value: number, min: number, max: number): number {
  if (value < min) return min - value;
  if (value > max) return value - max;
  return 0;
}

// ==============================
// 导出换行聚簇与虚拟锚点构建函数
// ==============================

/**
 * `[Renderer]` 将换行折断的内联 `<a>` 链接 `getClientRects()` 碎片按视觉行合并为边界框数组。
 *
 * @remarks
 * 自动过滤宽高非正数或包含 `NaN` 的空片段，并通过顶部/中心 Y 轴差值或至少 50% 垂直重叠度
 * 将同一视觉行的内联片段归并为一个矩形框，最终按从上到下、从左到右有序输出。
 *
 * @param rects - 来自 `Element.getClientRects()` 的可迭代或类数组矩形集合
 * @param lineTolerancePx - 判定同行片段的最大垂直误差像素阈值（负值按 `0` 处理）
 * @returns 按视觉行由上至下排列的矩形列表
 *
 * @defaultValue `lineTolerancePx = 4`
 */
export function clusterClientRectsByLine(
  rects: Iterable<RectLike> | ArrayLike<RectLike>,
  lineTolerancePx = 4,
): RectLike[] {
  const rawList: RectLike[] = [];
  const list = Array.from(rects);
  for (const r of list) {
    const normalized = toNormalizedRect(r);
    if (normalized) {
      rawList.push(normalized);
    }
  }

  if (rawList.length === 0) {
    return [];
  }

  rawList.sort((a, b) => (a.top !== b.top ? a.top - b.top : a.left - b.left));

  const clusters: MutableRect[] = [];
  const tolerance = Math.max(0, lineTolerancePx);

  for (const rect of rawList) {
    const rectCenterY = (rect.top + rect.bottom) / 2;
    let matched: MutableRect | null = null;

    for (const cluster of clusters) {
      const clusterCenterY = (cluster.top + cluster.bottom) / 2;
      const topDelta = Math.abs(rect.top - cluster.top);
      const centerDelta = Math.abs(rectCenterY - clusterCenterY);
      const overlap = Math.min(rect.bottom, cluster.bottom) - Math.max(rect.top, cluster.top);
      const minHeight = Math.min(rect.height, cluster.bottom - cluster.top);
      const overlapsMajority = minHeight > 0 && overlap >= minHeight * 0.5;

      if (topDelta <= tolerance || centerDelta <= tolerance || overlapsMajority) {
        matched = cluster;
        break;
      }
    }

    if (matched) {
      matched.left = Math.min(matched.left, rect.left);
      matched.top = Math.min(matched.top, rect.top);
      matched.right = Math.max(matched.right, rect.right);
      matched.bottom = Math.max(matched.bottom, rect.bottom);
    } else {
      clusters.push({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
    }
  }

  return clusters
    .sort((a, b) => (a.top !== b.top ? a.top - b.top : a.left - b.left))
    .map((cluster) => ({
      left: cluster.left,
      top: cluster.top,
      right: cluster.right,
      bottom: cluster.bottom,
      width: Math.max(0, cluster.right - cluster.left),
      height: Math.max(0, cluster.bottom - cluster.top),
    }));
}

/**
 * `[Renderer]` 为跨多行折断的链接解析精确的 HoverCard 定位行矩形。
 *
 * @remarks
 * - 若传入有效指针坐标 `(x, y)`，优先命中包含该坐标的视觉行（附带 `2px` 边缘容差）；
 *   若未直接落入任一行内，则选择垂直距离最近的行（垂直距离相等时取水平距离最近者）；
 * - 若无有效指针坐标（如键盘焦点触发），稳定回退为首个视觉行矩形 `clustered[0]`。
 *
 * @param rects - 原始内联客户端矩形列表
 * @param pointer - 当前悬停指针坐标；传入 `null` / `undefined` 时使用首行回退策略
 * @param lineTolerancePx - 同行聚合容差（像素），默认 `4`
 * @returns 选定的单行锚点矩形；有效矩形集合为空时返回 `null`
 */
export function resolveInlineAnchorRect(
  rects: Iterable<RectLike> | ArrayLike<RectLike>,
  pointer?: PointerCoords | null,
  lineTolerancePx = 4,
): RectLike | null {
  const clustered = clusterClientRectsByLine(rects, lineTolerancePx);
  if (clustered.length === 0) {
    return null;
  }
  if (!pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) {
    return clustered[0];
  }

  const hitPadding = 2;

  // 1. 优先命中指针直接覆盖的视觉行矩形
  for (const line of clustered) {
    if (
      pointer.x >= line.left - hitPadding &&
      pointer.x <= line.right + hitPadding &&
      pointer.y >= line.top - hitPadding &&
      pointer.y <= line.bottom + hitPadding
    ) {
      return line;
    }
  }

  // 2. 否则选取垂直距离最近（同距时取水平最近）的视觉行
  let best = clustered[0];
  let bestDy = axisDistance(pointer.y, best.top, best.bottom);
  let bestDx = axisDistance(pointer.x, best.left, best.right);

  for (let i = 1; i < clustered.length; i++) {
    const candidate = clustered[i];
    const dy = axisDistance(pointer.y, candidate.top, candidate.bottom);
    const dx = axisDistance(pointer.x, candidate.left, candidate.right);
    if (dy < bestDy || (dy === bestDy && dx < bestDx)) {
      best = candidate;
      bestDy = dy;
      bestDx = dx;
    }
  }

  return best;
}

/**
 * `[Renderer]` 构造驱动 Base UI / Floating UI 悬浮层精准贴靠指针所在行的虚拟锚点对象。
 *
 * @remarks
 * 消除跨行长链接在悬停时使用 `getBoundingClientRect()` 整体包围盒导致的浮层飘向空白中心的问题；
 * 当目标元素尚未挂载或无可聚合子矩形时，安全降级返回空矩形或元素自身 `getBoundingClientRect()`。
 *
 * @param getElement - 惰性获取目标 `<a>` 元素的读取函数
 * @param getPointer - 惰性获取最新指针坐标的读取函数
 * @returns 符合 {@link InlineVirtualElement} 协议的虚拟定位锚点
 */
export function createInlineVirtualAnchor(
  getElement: () => Element | null,
  getPointer: () => PointerCoords | null,
): InlineVirtualElement {
  return {
    get contextElement() {
      return getElement() ?? undefined;
    },
    getBoundingClientRect(): DOMRect {
      const el = getElement();
      if (!el) {
        return toDomRect({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
      }
      const clientRects = typeof el.getClientRects === 'function' ? el.getClientRects() : [];
      const resolved = resolveInlineAnchorRect(clientRects, getPointer());
      if (resolved) {
        return toDomRect(resolved);
      }
      return el.getBoundingClientRect();
    },
  };
}

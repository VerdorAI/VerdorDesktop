export interface RectLike {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface PointerCoords {
  readonly x: number;
  readonly y: number;
}

export interface InlineVirtualElement {
  getBoundingClientRect(): DOMRect;
  readonly contextElement?: Element;
}

interface MutableRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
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

/**
 * Clusters fragmented `getClientRects()` boxes from a wrapped inline `<a>` link
 * into per-visual-line bounding boxes sorted top-to-bottom.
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

function axisDistance(value: number, min: number, max: number): number {
  if (value < min) return min - value;
  if (value > max) return value - max;
  return 0;
}

/**
 * Resolves the exact visual line rect to anchor a HoverCard against when a link wraps
 * across multiple lines:
 * - Given pointer `(x, y)`, prefers the visual line containing the pointer, or the
 *   vertically closest line (tie-breaking by horizontal distance).
 * - Without pointer coordinates (e.g. keyboard focus), falls back to the first visual
 *   line rect `clustered[0]`.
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

  // 1. Direct pointer hit inside a visual line rect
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

  // 2. Nearest visual line by vertical distance (then horizontal distance)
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
 * Builds a Base UI / Floating UI compatible virtual anchor for a wrapped inline link element.
 * Eliminates hover-card drift toward the whitespace center of multi-line links.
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

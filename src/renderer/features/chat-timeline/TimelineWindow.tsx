import * as React from 'react';
import { mountedRows, TimelineHeightIndex, type TimelineRange } from './timelineHeightIndex';

export interface TimelineWindowProps<T> {
  rows: readonly T[];
  /** 段内唯一，追加或裁剪后保持稳定。 */
  getKey: (row: T) => string;
  /** index 是段内原始下标，不是窗口内下标。 */
  renderRow: (row: T, index: number) => React.ReactNode;
  /** 未测行的高度，含行间距。 */
  estimateSize: number;
  /** 传入时由外层统一应用增量，窗口不再写 scrollTop。 */
  onAdjustScroll?: (delta: number) => void;
}

const PAGE_SIZE = 20;
const EMPTY = { start: 0, end: 0 };
const FOCUSABLE = 'button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, [tabindex], [contenteditable="true"]';

interface WindowContentProps<T> {
  row: T;
  position: number;
  renderRow: TimelineWindowProps<T>['renderRow'];
}

// 滚动只调用新进入窗口的行渲染函数。
function RowContent<T>({ row, position, renderRow }: WindowContentProps<T>) {
  return renderRow(row, position);
}
const WindowContent = React.memo(RowContent) as typeof RowContent;

/** 只扣本轮、本组实际贴住视口上沿的控制栏。重叠部分只计算一次。 */
export function timelineViewport(root: HTMLElement, segment: HTMLElement) {
  const turn = segment.closest('[data-slot="message-turn"]') ?? root;
  const toggle = turn.querySelector('[data-slot="timeline-display-toggle"]');
  const groupHeader = segment.closest('[data-slot="timeline-tool-group"]')?.firstElementChild;
  const top = root.getBoundingClientRect().top + root.clientTop;
  const bottom = top + root.clientHeight;
  let visibleTop = top;
  const journal = segment.closest('[data-editorial-journal]')?.querySelector?.('[data-slot="editorial-journal-toggle"]');
  for (const control of [toggle, groupHeader, journal]) {
    if (!control || getComputedStyle(control).position !== 'sticky') continue;
    const rect = control.getBoundingClientRect();
    if (rect.top <= visibleTop && rect.bottom > visibleTop) visibleTop = Math.min(rect.bottom, bottom);
  }
  return { top: visibleTop - segment.getBoundingClientRect().top, height: bottom - visibleTop };
}

const windowIndices = new WeakMap<HTMLElement, TimelineHeightIndex>();

/** 目标行尚未挂载时用同一个高度索引定位，避免为查找交界线而临时铺开整段。 */
export function timelineRowBounds(scope: HTMLElement, key: string) {
  const mounted = scope.querySelector<HTMLElement>(`[data-timeline-node="${CSS.escape(key)}"]`);
  if (mounted) return mounted.getBoundingClientRect();
  for (const segment of scope.querySelectorAll<HTMLElement>('[data-timeline-window]')) {
    const index = windowIndices.get(segment);
    const position = index?.positions.get(key);
    if (!index || position === undefined) continue;
    const start = segment.getBoundingClientRect().top;
    return { top: start + index.offsets[position], bottom: start + index.offsets[position + 1] };
  }
  return undefined;
}

function rowElements(segment: HTMLElement) {
  return segment.querySelectorAll<HTMLElement>(':scope > [data-window-row]');
}

/**
 * 共享最近的时间线视口。首个布局之前（含 SSR）仅输出估高占位，
 * 不猜测每个段是否可见，也不抢占外层的初始定位。
 */
export function TimelineWindow<T>({ rows, getKey, renderRow, estimateSize, onAdjustScroll }: TimelineWindowProps<T>) {
  const container = React.useRef<HTMLDivElement>(null);
  const [heights, setHeights] = React.useState(() => new Map<string, number>());
  const keys = React.useMemo(() => rows.map(getKey), [rows, getKey]);
  const index = React.useMemo(() => new TimelineHeightIndex(keys, estimateSize, heights), [keys, estimateSize, heights]);
  // recent 展开可能在同一实例前插大量行，不能拿旧下标渲染新的段首。
  const firstKey = keys[0];
  const [selection, setSelection] = React.useState<TimelineRange & { firstKey?: string }>(EMPTY);
  const range = selection.firstKey === firstKey ? selection : EMPTY;
  const setRange = React.useCallback((next: TimelineRange) => {
    setSelection(prev => prev.firstKey === firstKey && prev.start === next.start && prev.end === next.end
      ? prev : { ...next, firstKey });
  }, [firstKey]);
  const [focused, setFocused] = React.useState<string>();
  const [degraded, setDegraded] = React.useState(false);
  const [standalone, setStandalone] = React.useState(false);
  const [page, setPage] = React.useState(0);
  const pendingFocus = React.useRef<{ key: string; backwards: boolean } | null>(null);
  const layout = React.useRef('');
  const observer = React.useRef<ResizeObserver | null>(null);
  const observed = React.useRef(new Set<HTMLElement>());
  const refresh = React.useRef<() => void>(() => {});

  React.useLayoutEffect(() => {
    if (focused !== undefined && !index.positions.has(focused)) setFocused(undefined);
    if (pendingFocus.current && !index.positions.has(pendingFocus.current.key)) pendingFocus.current = null;
  }, [focused, index]);

  React.useLayoutEffect(() => {
    const segment = container.current!;
    windowIndices.set(segment, index);
    const root = segment.closest<HTMLElement>('[data-timeline-scroll]');
    setStandalone(!root);
    if (!root) {
      setDegraded(true);
      const start = Math.min(page, Math.max(0, keys.length - 1));
      setRange({ start, end: Math.min(start + PAGE_SIZE, keys.length) });
      return;
    }

    let frame: number | undefined;
    let invalidated = false;
    const updateRange = () => {
      const viewport = timelineViewport(root, segment);
      const target = index.range(viewport.top, viewport.height);
      // 计算与占位仍然同步，昂贵的行树（文件预览、差异等）允许让出主线程。
      // 滚动跳转时 React 可丢弃尚未提交的旧窗口，键盘定位仍走下方的同步路径。
      React.startTransition(() => setRange(target));
      return viewport;
    };

    const measure = () => {
      frame = undefined;
      const viewport = updateRange();
      if (!viewport.height || !segment.getClientRects().length) return;
      const style = getComputedStyle(segment);
      const signature = [segment.clientWidth, style.fontFamily, style.fontSize, style.lineHeight, estimateSize].join('|');
      const reset = invalidated || signature !== layout.current;
      layout.current = signature;
      invalidated = false;
      // 只缓存偏离估值的高度，等高列表滚动时无需重建索引。
      let next = reset && heights.size ? new Map<string, number>() : heights;
      let failed = false;
      for (const element of rowElements(segment)) {
        const key = element.dataset.windowRow!;
        const size = element.getBoundingClientRect().height;
        if (!(size > 0 && Number.isFinite(size))) {
          failed = true;
          continue;
        }
        if ((next.get(key) ?? estimateSize) === size) continue;
        if (next === heights) next = new Map(heights);
        if (size === estimateSize) next.delete(key);
        else next.set(key, size);
      }
      setDegraded(failed || !observer.current);
      if (next === heights) return;
      for (const key of next.keys()) if (!index.positions.has(key)) next.delete(key);
      const delta = index.adjustment(new TimelineHeightIndex(keys, estimateSize, next), viewport.top);
      setHeights(next);
      if (delta && root.dataset.timelinePositioning !== 'true') {
        if (onAdjustScroll) onAdjustScroll(delta);
        else root.scrollTop += delta;
      }
    };
    const hasFrames = typeof window.requestAnimationFrame === 'function';
    const schedule = () => {
      if (frame !== undefined) return;
      frame = hasFrames ? window.requestAnimationFrame(measure) : window.setTimeout(measure, 16);
    };
    const invalidate = () => {
      invalidated = true;
      schedule();
    };
    refresh.current = schedule;
    if (typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver(schedule);
      // 正文、前段或工具组变高也会移动当前段，即使本段自身高度没变。
      for (let node: HTMLElement | null = segment; node; node = node.parentElement) {
        observer.current.observe(node);
        if (node === root) break;
      }
    }
    root.addEventListener('scroll', updateRange, { passive: true });
    window.addEventListener('resize', schedule);
    document.fonts?.addEventListener('loadingdone', invalidate);
    // 子级布局效应先于外层定位运行。等外层按占位滚到尾部或交界线后，
    // 再读取实际视口，避免先构造顶部行，也不让每个离屏段各自挂载尾部。
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) updateRange();
    });
    schedule();
    return () => {
      disposed = true;
      windowIndices.delete(segment);
      root.removeEventListener('scroll', updateRange);
      window.removeEventListener('resize', schedule);
      document.fonts?.removeEventListener('loadingdone', invalidate);
      observer.current?.disconnect();
      observer.current = null;
      observed.current.clear();
      refresh.current = () => {};
      if (frame !== undefined) {
        if (hasFrames) window.cancelAnimationFrame(frame);
        else window.clearTimeout(frame);
      }
    };
  }, [index, heights, keys, estimateSize, onAdjustScroll, page, setRange]);

  React.useLayoutEffect(() => {
    const elements = new Set(rowElements(container.current!));
    for (const element of observed.current) {
      if (!elements.has(element)) observer.current?.unobserve(element);
    }
    for (const element of elements) {
      if (!observed.current.has(element)) observer.current?.observe(element);
      const pending = pendingFocus.current;
      if (pending && element.dataset.windowRow === pending.key) {
        pendingFocus.current = null;
        const controls = Array.from(element.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.tabIndex >= 0);
        (controls.at(pending.backwards ? -1 : 0) ?? element).focus({ preventScroll: true });
        element.scrollIntoView?.({ block: 'nearest' });
      }
    }
    observed.current = elements;
    refresh.current();
  });

  const moveTo = (target: number, backwards: boolean) => {
    if (target < 0 || target >= keys.length) return;
    pendingFocus.current = { key: keys[target], backwards };
    const segment = container.current!;
    const root = segment.closest<HTMLElement>('[data-timeline-scroll]');
    if (!root) {
      setPage(Math.floor(target / PAGE_SIZE) * PAGE_SIZE);
      return;
    }
    const viewport = timelineViewport(root, segment);
    const top = backwards ? index.offsets[target + 1] - viewport.height : index.offsets[target];
    root.scrollTop += top - viewport.top;
    setRange(index.range(top, viewport.height));
  };

  const handleTab = (event: React.KeyboardEvent<HTMLDivElement>, position: number) => {
    if (event.defaultPrevented || event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = position + (event.shiftKey ? -1 : 1);
    if (target < 0 || target >= keys.length || (target >= range.start && target < range.end)) return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.tabIndex >= 0);
    if (controls.length && controls.at(event.shiftKey ? 0 : -1) !== event.target) return;
    event.preventDefault();
    moveTo(target, event.shiftKey);
  };

  const visible = mountedRows({ start: range.start, end: Math.min(range.end, rows.length) },
    focused === undefined ? undefined : index.positions.get(focused));
  const children: React.ReactNode[] = [];
  let cursor = 0;
  const padTo = (end: number) => {
    if (standalone) return;
    const height = index.offsets[end] - index.offsets[cursor];
    if (height > 0) children.push(<div key={`pad:${end}`} aria-hidden="true" style={{ height }} />);
  };
  for (const position of visible) {
    const key = keys[position];
    padTo(position);
    if (degraded && position === range.start && position > 0) {
      children.push(
        <button key="earlier" type="button" onClick={() => moveTo(position - 1, true)}>查看更早步骤</button>,
      );
    }
    children.push(
      <div
        key={`row:${key}`}
        data-window-row={key}
        style={{ display: 'flow-root' }}
        tabIndex={-1}
        onFocus={() => setFocused(key)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
        }}
        onKeyDown={event => handleTab(event, position)}
      >
        <WindowContent row={rows[position]} position={position} renderRow={renderRow} />
      </div>,
    );
    cursor = position + 1;
    if (degraded && cursor === range.end && cursor < rows.length) {
      children.push(
        <button key="later" type="button" onClick={() => moveTo(range.end, false)}>查看后续步骤</button>,
      );
    }
  }
  padTo(rows.length);
  return (
    <div ref={container} data-timeline-window="" data-estimate-size={estimateSize} style={{ overflowAnchor: 'none' }}>
      {children}
    </div>
  );
}

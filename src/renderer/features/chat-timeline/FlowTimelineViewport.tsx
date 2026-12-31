/**
 * `[Renderer]` 单层文档流扁平块虚拟视口（`design/0052`、`incidents/0015` · 彻底根治 `BUG 0128` 纵向叠压）。
 *
 * @remarks
 * 核心物理与性能不变量：
 * 1. **零 `position: absolute` 堆叠**：可见窗口 `[start, end)` 内的全部块严格位于同一个标准 `flex-col` 文档流，
 *    通过 `TopSpacer` 与 `BottomSpacer` 维持总滚动高度；任意折叠动画、图片加载或流式撑高都由浏览器盒模型自然下推，
 *    物理几何上永久杜绝两个可见节点纵向叠压；
 * 2. **短会话快路径**：总块数 `<= virtualThreshold`（默认 `60`）时直接全量标准文档流渲染，零高度索引开销；
 * 3. **单层权威测高与单次锚点补偿**：`ResizeObserver` 按单帧 `rAF` 批处理写入实测高度；视口上方离屏块高度变动时
 *    在同一帧补偿 `scrollTop`（吸底态不反向锁死）；宽度变化时失效缓存并自然重排；高度为 `0` 时冻结写入；
 * 4. **流式尾部隔离**：`footer`（承载 `ActiveTurnTail`）紧随 `BottomSpacer` 处于同一正常文档流内，绝不与末条历史块叠压。
 */

import * as React from 'react';
import { CorridorColumn, useCorridorWidthAnimation } from '@/app/layout/CorridorMotion';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isBrowserAsyncRenderRuntime, useProgressiveTailStart } from '@/lib/asyncRender';
import { TIMELINE_SMOOTH_SCROLL_DATA_ATTR } from '@/lib/autoScroll';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  computeFlowViewportBuffer,
  mountedRows,
  TimelineHeightIndex,
  type TimelineRange,
} from './timelineHeightIndex';
import { FLOW_VIRTUAL_THRESHOLD } from './timelineBlocks';
import { TimelineHoverPlateHost } from './TimelineHoverPlateHost';

// ==============================
// 导出单层文档流视口 Handle、伪占位常量与属性契约
// ==============================

/**
 * 时间轴滚动容器内部底部的永久【伪占位】留白类名（`56px`，叠加尾部 `pb-2` 共 `64px`）。
 *
 * @remarks
 * 即使当前不存在任何输入舱顶沿托盘（`DockedRim`），时间轴滚筒内部底端也始终默认留出最小单行折叠 Rim
 * 所需的呼吸空间；当单行最小 Rim 贴合输入舱顶沿向上探入时间轴底部（约 `24px–32px`）时，
 * 恰好稳落于此伪占位区域内，既不遮挡滚到底部的最新回复，也绝不挤压改变 `ChatTimeline` 视口高度。
 */
export const TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS = 'pb-14';

/**
 * {@link FlowTimelineViewport} 暴露给外层（如 `ChatTimeline`）的命令式滚动与测量控制句柄。
 */
export interface FlowTimelineViewportHandle {
  /** 立即或平滑滚动到容器最底部。 */
  readonly scrollToBottom: (behavior?: ScrollBehavior) => void;
  /** 返回底层唯一 `[data-timeline-scroll]` 滚动容器元素。 */
  readonly getScrollElement: () => HTMLDivElement | null;
  /** 将指定块 `key` 滚动进视口（支持目标块尚未挂载时通过高度索引精确定位）。 */
  readonly scrollToKey: (key: string, behavior?: ScrollBehavior) => boolean;
  /** 使所有已测高度缓存失效并调度一次全量重测（如切换字体或排版设置后）。 */
  readonly invalidateHeights: () => void;
  /** 通知视口某个块折叠过渡已落稳，触发一次权威高度回写。 */
  readonly notifyBlockSettled: () => void;
  /** 捕获当前滚动视口顶部首个可见块的稳定键与相对视口顶边偏移（供向上加载历史精确锚定）。 */
  readonly captureTopAnchor: () => { readonly key: string; readonly offsetInViewport: number } | null;
  /**
   * 向上前置加载更早历史后，将指定锚点块精确锚回原屏幕位置（兼容非虚拟化、虚拟化及跨阈值切换），
   * 并在随后几帧实测高度回写时自动做像素级微调。返回生效后的新 `scrollTop`，未命中时返回 `null`。
   */
  readonly restorePrependAnchor: (anchor: {
    readonly key: string;
    readonly offsetInViewport: number;
    readonly revealPx?: number;
  }) => number | null;
}

/**
 * {@link FlowTimelineViewport} 组件属性。
 */
export interface FlowTimelineViewportProps<T> {
  /** 唯一滚动视口控制句柄引用。 */
  readonly viewportRef?: React.Ref<FlowTimelineViewportHandle>;
  /** 历史已提交内容拍平后的有序扁平块序列（推荐引用稳定以配合 `React.memo`）。 */
  readonly blocks: readonly T[];
  /** 提取每个扁平块的确定性稳定键。 */
  readonly getKey: (block: T) => string;
  /** 为未实测的扁平块提供初始估高（px）。 */
  readonly estimateHeight: (block: T, index: number) => number;
  /** 渲染单个扁平块节点。 */
  readonly renderBlock: (block: T, index: number) => React.ReactNode;
  /** 启用单层窗口裁剪的块数量阈值，默认 `60`（`FLOW_VIRTUAL_THRESHOLD`）。 */
  readonly virtualThreshold?: number;
  /** 可选会话作用域键；切换时重置非虚拟化长列表的尾部渐进窗口，确保首屏始终秒出最新对话。 */
  readonly resetKey?: string | number | null;
  /** 初次挂载虚拟化长列表时是否按吸底对齐（首帧跳过 `scrollTop === 0` 顶区误裁，BUG 0207 · Q-S3）。 */
  readonly initialAlignToBottom?: boolean;
  /** 暂缓非虚拟化中等列表的顶部渐进补块（如外层正在播放顺序入场滑入动画期间，BUG 0207 · Q-S4）。 */
  readonly deferProgressiveExpansion?: boolean;
  /** 滚动容器顶部区域（错误/断流提示、加载更早历史、书斋页头等）。 */
  readonly header?: React.ReactNode;
  /** 紧随历史块文档流末尾的尾部区域（乐观首条、`ActiveTurnTail`、空态占位等）。 */
  readonly footer?: React.ReactNode;
  /** 当前是否处于吸底态（用于避免在吸底态反向锚点锁死）。 */
  readonly isAtBottomRef?: React.RefObject<boolean>;
  /** 是否锁定底层滚动（如 `AskUserQuestion` 玻璃浮层弹出期间，守住 `BUG 0119`）。 */
  readonly scrollLocked?: boolean;
  /** 滚动事件回调。 */
  readonly onScroll?: (el: HTMLDivElement) => void;
  /** 滚轮事件回调。 */
  readonly onWheel?: React.WheelEventHandler<HTMLDivElement>;
  /** 触摸开始回调。 */
  readonly onTouchStart?: React.TouchEventHandler<HTMLDivElement>;
  /** 触摸移动回调。 */
  readonly onTouchMove?: React.TouchEventHandler<HTMLDivElement>;
  /** 滚动容器额外类名。 */
  readonly className?: string;
  /** 滚动容器内联样式（如为右侧悬浮看板预留右内边距）。 */
  readonly style?: React.CSSProperties;
  /** 中央内容列额外类名。 */
  readonly columnClassName?: string;
  /** 中央内容列内联样式（如 `maxWidth`）。 */
  readonly columnStyle?: React.CSSProperties;
  /** 用于外部选择器标记（如 `data-plan-padded`）。 */
  readonly dataPlanPadded?: boolean;
  /** 供无障碍阅读器识别的区域名称。 */
  readonly ariaLabel?: string;
}

// ==============================
// 私有单块记忆化包装与工具函数
// ==============================

const FOCUSABLE_SELECTOR =
  'button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, [tabindex], [contenteditable="true"]';

const MAX_CACHED_HEIGHT_SESSIONS = 12;

interface CachedSessionHeights {
  readonly widthBucket: number;
  readonly heights: Map<string, number>;
}

const sessionHeightCache = new Map<string, CachedSessionHeights>();

function normalizeHeightCacheKey(resetKey: string | number | null | undefined): string {
  if (resetKey === null || resetKey === undefined) return '';
  const clean = String(resetKey).trim();
  return clean && clean !== 'none' ? clean : '';
}

function toWidthBucket(clientWidth: number): number {
  return clientWidth > 0 ? Math.round(clientWidth / 8) * 8 : 0;
}

function readCachedHeightsForResetKey(
  resetKey: string | number | null | undefined,
  currentWidthBucket = 0,
): { readonly widthBucket: number; readonly heights: Map<string, number> } | null {
  const key = normalizeHeightCacheKey(resetKey);
  if (!key) return null;
  const entry = sessionHeightCache.get(key);
  if (!entry || entry.heights.size === 0) return null;
  // BUG 0207 (P1-3): 校验 widthBucket，若容器列宽已变化超过 1 个桶距（8px）则丢弃过期旧宽缓存。
  if (
    currentWidthBucket > 0 &&
    entry.widthBucket > 0 &&
    Math.abs(entry.widthBucket - currentWidthBucket) > 8
  ) {
    return null;
  }
  // LRU touch
  sessionHeightCache.delete(key);
  sessionHeightCache.set(key, entry);
  return {
    widthBucket: entry.widthBucket,
    heights: new Map(entry.heights),
  };
}

function writeCachedHeightsForResetKey(
  resetKey: string | number | null | undefined,
  widthBucket: number,
  heights: Map<string, number>,
): void {
  const key = normalizeHeightCacheKey(resetKey);
  if (!key || heights.size === 0) return;
  if (sessionHeightCache.has(key)) {
    sessionHeightCache.delete(key);
  }
  sessionHeightCache.set(key, {
    widthBucket,
    heights: new Map(heights),
  });
  while (sessionHeightCache.size > MAX_CACHED_HEIGHT_SESSIONS) {
    const oldest = sessionHeightCache.keys().next().value;
    if (oldest === undefined) break;
    sessionHeightCache.delete(oldest);
  }
}

/** 清空虚拟视口会话级实测高度 LRU 缓存（仅供单元测试隔离）。 @internal */
export function resetFlowTimelineHeightCacheForTests(): void {
  sessionHeightCache.clear();
}

interface MemoBlockCellProps<T> {
  readonly block: T;
  readonly index: number;
  readonly renderBlock: (block: T, index: number) => React.ReactNode;
}

function RawBlockCell<T>({ block, index, renderBlock }: MemoBlockCellProps<T>) {
  return <>{renderBlock(block, index)}</>;
}

const MemoBlockCell = React.memo(RawBlockCell) as typeof RawBlockCell;

function readBlockElements(listHost: HTMLElement): NodeListOf<HTMLElement> {
  return listHost.querySelectorAll<HTMLElement>(':scope > [data-flow-block-key]');
}

// ==============================
// 导出单层文档流扁平块虚拟视口组件
// ==============================

/**
 * `[Renderer]` 幽篁对话时间线唯一单层文档流虚拟视口（零 `position: absolute`、物理零叠压）。
 */
export function FlowTimelineViewport<T>({
  viewportRef,
  blocks,
  getKey,
  estimateHeight,
  renderBlock,
  virtualThreshold = FLOW_VIRTUAL_THRESHOLD,
  resetKey,
  initialAlignToBottom = false,
  deferProgressiveExpansion = false,
  header,
  footer,
  isAtBottomRef,
  scrollLocked = false,
  onScroll,
  onWheel,
  onTouchStart,
  onTouchMove,
  className,
  style,
  columnClassName,
  columnStyle,
  dataPlanPadded,
  ariaLabel,
}: FlowTimelineViewportProps<T>): React.ReactElement {
  const { t } = useAppTranslation('chat');
  const resolvedAriaLabel = ariaLabel ?? t('timeline.ariaLabel');
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const listHostRef = React.useRef<HTMLDivElement | null>(null);
  const corridorWidthAnim = useCorridorWidthAnimation();

  const isVirtualized = blocks.length > virtualThreshold;
  const keys = React.useMemo(() => blocks.map(getKey), [blocks, getKey]);
  const estimatedByIndex = React.useMemo(
    () => blocks.map((block, index) => estimateHeight(block, index)),
    [blocks, estimateHeight],
  );

  const initialCacheEntryRef = React.useRef<
    { readonly widthBucket: number; readonly heights: Map<string, number> } | null | undefined
  >(undefined);
  if (initialCacheEntryRef.current === undefined) {
    initialCacheEntryRef.current = readCachedHeightsForResetKey(resetKey);
  }
  const [measuredHeights, setMeasuredHeights] = React.useState<Map<string, number>>(
    () => initialCacheEntryRef.current?.heights ?? new Map(),
  );
  const measuredHeightsRef = React.useRef(measuredHeights);
  measuredHeightsRef.current = measuredHeights;
  const resetKeyRef = React.useRef(resetKey);
  resetKeyRef.current = resetKey;
  const didInitialAlignRef = React.useRef(false);

  const heightIndex = React.useMemo(
    () =>
      new TimelineHeightIndex(
        keys,
        (_key, idx) => estimatedByIndex[idx] ?? 32,
        measuredHeights,
      ),
    [keys, estimatedByIndex, measuredHeights],
  );
  const heightIndexRef = React.useRef(heightIndex);
  heightIndexRef.current = heightIndex;

  // 默认初始窗口覆盖末尾一段（浏览器端 28 块与非虚拟化首帧窗口对齐，完整覆盖桌面视口底屏避免上下半屏滑入割裂；SSR 保持 32 块兼容）
  const initialVirtualTailCount = isBrowserAsyncRenderRuntime() ? 28 : 32;
  const [range, setRange] = React.useState<TimelineRange>(() => {
    if (!isVirtualized) return { start: 0, end: blocks.length };
    const initialCount = Math.min(blocks.length, initialVirtualTailCount);
    return { start: Math.max(0, blocks.length - initialCount), end: blocks.length };
  });
  // 非虚拟化中等会话（<= 60 块）在浏览器端启用尾部优先渐进挂载：首帧先挂载末尾 28 块完整覆盖整个底部视口
  // （避免首屏可见块被切碎成文本先出、上方步骤晚帧蹦出），随后逐帧向上补齐屏外早期历史。
  const progressiveTailStart = useProgressiveTailStart(blocks.length, {
    initialTail: 28,
    stepBatch: 24,
    resetKey,
    disabled: isVirtualized,
    paused: deferProgressiveExpansion,
  });
  const [focusedKey, setFocusedKey] = React.useState<string | undefined>(undefined);

  const pendingFocusRef = React.useRef<{ key: string; backwards: boolean } | null>(null);
  // BUG 0207 (P1-3): 初始命中 LRU 缓存时将宽桶作为基线签名，确保挂起首测若列宽已变能触发 widthChanged 重测。
  const lastLayoutSignatureRef = React.useRef<string>(
    initialCacheEntryRef.current && initialCacheEntryRef.current.widthBucket > 0
      ? String(initialCacheEntryRef.current.widthBucket)
      : '',
  );
  const invalidatedRef = React.useRef(false);
  const measureRafRef = React.useRef<number | null>(null);
  const observerRef = React.useRef<ResizeObserver | null>(null);
  const observedSetRef = React.useRef<Set<HTMLElement>>(new Set());
  const scrollLockedRef = React.useRef(scrollLocked);
  scrollLockedRef.current = scrollLocked;
  const lockedScrollTopRef = React.useRef<number | null>(null);
  // 向上加载更早历史后的多帧像素级锚点校准锁（覆盖虚拟化窗口切换与首帧估高 -> 实测高度过渡，用户主动滚轮/触摸即刻释放）。
  const pendingAnchorLockRef = React.useRef<{
    readonly key: string;
    readonly targetOffset: number;
    remainingPasses: number;
  } | null>(null);
  const clearPendingAnchorLock = React.useCallback(() => {
    pendingAnchorLockRef.current = null;
  }, []);

  const prevResetKeyRef = React.useRef(resetKey);
  React.useLayoutEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    pendingAnchorLockRef.current = null;
    didInitialAlignRef.current = false;
    const currentBucket = toWidthBucket(listHostRef.current?.clientWidth ?? 0);
    const restoredEntry = readCachedHeightsForResetKey(resetKey, currentBucket);
    const restored = restoredEntry?.heights ?? new Map<string, number>();
    lastLayoutSignatureRef.current =
      restoredEntry && restoredEntry.widthBucket > 0 ? String(restoredEntry.widthBucket) : '';
    measuredHeightsRef.current = restored;
    heightIndexRef.current = new TimelineHeightIndex(
      keys,
      (_key, idx) => estimatedByIndex[idx] ?? 32,
      restored,
    );
    setMeasuredHeights(restored);
  }, [estimatedByIndex, keys, resetKey]);

  const findMountedBlockElement = React.useCallback((key: string): HTMLElement | null => {
    const hostEl = listHostRef.current;
    if (!hostEl) return null;
    for (const el of readBlockElements(hostEl)) {
      if (el.dataset.flowBlockKey === key) return el;
    }
    return null;
  }, []);

  const alignMountedAnchorIfLocked = React.useCallback(
    (decrementPass = false): boolean => {
      const lock = pendingAnchorLockRef.current;
      const scrollEl = scrollRef.current;
      if (!lock || !scrollEl) return false;
      const blockEl = findMountedBlockElement(lock.key);
      if (!blockEl) return false;
      const currentOffset =
        blockEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top;
      const drift = currentOffset - lock.targetOffset;
      if (Math.abs(drift) >= 0.5) {
        scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop + drift);
      }
      if (decrementPass) {
        lock.remainingPasses -= 1;
        if (lock.remainingPasses <= 0) {
          pendingAnchorLockRef.current = null;
        }
      }
      return true;
    },
    [findMountedBlockElement],
  );

  // 同步测量当前已挂载块的真实像素高度并刷新高度索引，供前置加载历史后调用 syncRange 前对齐，
  // 防止基于旧估高算出偏移的虚拟窗口或在下一帧 runMeasure 时叠加二次 delta 跳动。
  const measureMountedBlocksSync = React.useCallback(() => {
    if (!isVirtualized) return;
    const scrollEl = scrollRef.current;
    const hostEl = listHostRef.current;
    if (!scrollEl || !hostEl || scrollEl.clientHeight <= 0 || hostEl.clientWidth <= 0) return;

    const index = heightIndexRef.current;
    const prevMap = measuredHeightsRef.current;
    let nextMap = prevMap;
    let mutated = false;
    for (const element of readBlockElements(hostEl)) {
      const key = element.dataset.flowBlockKey;
      if (!key) continue;
      const measured = element.getBoundingClientRect().height;
      if (!(measured > 0 && Number.isFinite(measured))) continue;
      const rounded = Math.round(measured * 10) / 10;
      const existing = nextMap.get(key);
      if (existing !== undefined && Math.abs(existing - rounded) < 0.5) continue;
      if (!mutated) {
        nextMap = new Map(prevMap);
        mutated = true;
      }
      nextMap.set(key, rounded);
    }
    if (!mutated) return;
    for (const existingKey of nextMap.keys()) {
      if (!index.positions.has(existingKey)) {
        nextMap.delete(existingKey);
      }
    }
    const nextIndex = new TimelineHeightIndex(
      index.keys,
      (_k, idx) => estimatedByIndex[idx] ?? 32,
      nextMap,
    );
    measuredHeightsRef.current = nextMap;
    heightIndexRef.current = nextIndex;
    writeCachedHeightsForResetKey(resetKeyRef.current, toWidthBucket(hostEl.clientWidth), nextMap);
    setMeasuredHeights(nextMap);
  }, [estimatedByIndex, isVirtualized]);

  const computeCurrentRange = React.useCallback((): TimelineRange => {
    const scrollEl = scrollRef.current;
    const hostEl = listHostRef.current;
    const index = heightIndexRef.current;
    if (!isVirtualized) {
      return { start: 0, end: index.keys.length };
    }
    if (!scrollEl || !hostEl || scrollEl.clientHeight <= 0) {
      const tailCount = Math.min(index.keys.length, initialVirtualTailCount);
      return { start: Math.max(0, index.keys.length - tailCount), end: index.keys.length };
    }
    const listRect = hostEl.getBoundingClientRect();
    const scrollRect = scrollEl.getBoundingClientRect();
    const listTopInScroll = listRect.top - scrollRect.top;
    const visibleTop = -listTopInScroll;
    const viewportHeight = scrollEl.clientHeight;
    const bufferPx = computeFlowViewportBuffer(viewportHeight);
    const next = index.range(visibleTop, viewportHeight, bufferPx);
    // BUG 0207 (P0-B)：当历史块非空且 listHost 仍与可见视口/上缓冲区相交（即 footer 未独占整屏）时，
    // 若因尾部实测高度超出静态估高导致 visibleTop - bufferPx >= index.total 退化为空区间 {0, 0}，
    // 立即钳位至末尾可见窗口，彻底阻断“卸载成纯 spacer-tail + ResizeObserver 绘制前活锁”。
    if (
      next.start === next.end &&
      index.keys.length > 0 &&
      visibleTop > 0 &&
      listRect.bottom > scrollRect.top - bufferPx
    ) {
      const clampedTop = Math.max(0, index.total - viewportHeight);
      const fallback = index.range(clampedTop, viewportHeight, bufferPx);
      if (fallback.end > fallback.start) {
        return fallback;
      }
      const tailCount = Math.min(index.keys.length, initialVirtualTailCount);
      return { start: Math.max(0, index.keys.length - tailCount), end: index.keys.length };
    }
    return next;
  }, [initialVirtualTailCount, isVirtualized]);

  const syncRange = React.useCallback(() => {
    const next = computeCurrentRange();
    setRange((prev) =>
      prev.start === next.start && prev.end === next.end ? prev : next,
    );
  }, [computeCurrentRange]);

  const runMeasure = React.useCallback(() => {
    measureRafRef.current = null;
    if (!isVirtualized) return;
    const scrollEl = scrollRef.current;
    const hostEl = listHostRef.current;
    if (!scrollEl || !hostEl) return;
    // 容器隐藏/最小化时高度为 0，冻结高度写入并保留既有 Spacer（design/0052 §4）
    if (scrollEl.clientHeight <= 0 || hostEl.clientWidth <= 0) return;

    // 走廊列宽弹簧动画或右侧栏拖拽调宽期间冻结全量高度缓存清空与 React 重渲染，杜绝 60fps 强制同步布局抖动；
    // 吸底态顺手轻贴底缘，待动画/拖拽落稳后由订阅回调一次性触发权威重测（BUG 0190）。
    if (corridorWidthAnim.isAnimating() || useUiStore.getState().rightDragging) {
      if (Boolean(isAtBottomRef?.current) && scrollEl.dataset.timelinePositioning !== 'true') {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
      return;
    }

    const index = heightIndexRef.current;
    const widthSignature = String(Math.round(hostEl.clientWidth));
    const widthChanged =
      lastLayoutSignatureRef.current !== '' &&
      lastLayoutSignatureRef.current !== widthSignature;
    const shouldReset = invalidatedRef.current || widthChanged;
    lastLayoutSignatureRef.current = widthSignature;
    invalidatedRef.current = false;

    const mountedEls = readBlockElements(hostEl);
    const prevMap = measuredHeightsRef.current;
    // BUG 0207 (P0-B)：仅在当前存在可立即重测的挂载块时才按宽变清空旧缓存，严禁在 0 挂载块帧把实测表刷空。
    let nextMap: Map<string, number> =
      shouldReset && prevMap.size > 0 && mountedEls.length > 0 ? new Map() : prevMap;
    let mutated = nextMap !== prevMap;

    for (const element of mountedEls) {
      const key = element.dataset.flowBlockKey;
      if (!key) continue;
      const measured = element.getBoundingClientRect().height;
      if (!(measured > 0 && Number.isFinite(measured))) continue;
      const rounded = Math.round(measured * 10) / 10;
      const existing = nextMap.get(key);
      if (existing !== undefined && Math.abs(existing - rounded) < 0.5) continue;
      if (!mutated) {
        nextMap = new Map(prevMap);
        mutated = true;
      }
      nextMap.set(key, rounded);
    }

    if (mutated) {
      // 清理已不存在的旧键，防止长会话切换后 Map 残留
      for (const existingKey of nextMap.keys()) {
        if (!index.positions.has(existingKey)) {
          nextMap.delete(existingKey);
        }
      }
      const nextIndex = new TimelineHeightIndex(
        index.keys,
        (_k, idx) => estimatedByIndex[idx] ?? 32,
        nextMap,
      );
      const listTopInScroll =
        hostEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top;
      const visibleTop = -listTopInScroll;
      const delta = index.adjustment(nextIndex, visibleTop);

      measuredHeightsRef.current = nextMap;
      heightIndexRef.current = nextIndex;
      writeCachedHeightsForResetKey(resetKeyRef.current, toWidthBucket(hostEl.clientWidth), nextMap);
      setMeasuredHeights(nextMap);

      // 非吸底态下对锚点上方高度变动做单帧一次性 scrollTop 补偿（design/0052 §2.4B）；
      // 若当前正处于向上加载历史的锚点校准期，优先直接用真实 DOM 块位置精准对齐，避免估高差叠加漂移。
      const atBottomNow = Boolean(isAtBottomRef?.current);
      if (pendingAnchorLockRef.current && !atBottomNow && scrollEl.dataset.timelinePositioning !== 'true') {
        if (!alignMountedAnchorIfLocked(true) && delta !== 0) {
          scrollEl.scrollTop += delta;
        }
      } else if (delta !== 0 && scrollEl.dataset.timelinePositioning !== 'true') {
        if (atBottomNow) {
          if (scrollEl.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR] !== 'true') {
            scrollEl.scrollTop = scrollEl.scrollHeight;
          }
        } else {
          scrollEl.scrollTop += delta;
        }
      }
    } else if (pendingAnchorLockRef.current && scrollEl.dataset.timelinePositioning !== 'true') {
      alignMountedAnchorIfLocked(true);
    }

    syncRange();
  }, [
    alignMountedAnchorIfLocked,
    corridorWidthAnim,
    estimatedByIndex,
    isAtBottomRef,
    isVirtualized,
    syncRange,
  ]);

  const scheduleMeasure = React.useCallback(() => {
    if (!isVirtualized || measureRafRef.current !== null) return;
    if (typeof window.requestAnimationFrame === 'function') {
      measureRafRef.current = window.requestAnimationFrame(runMeasure);
    } else {
      measureRafRef.current = window.setTimeout(runMeasure, 16);
    }
  }, [isVirtualized, runMeasure]);

  // 块序列长度、resetKey 或虚拟化开关变更时同步修正可见区间；
  // BUG 0207 (Q-S3 / P1-3)：
  // 1. 非虚拟化分支同样锁存 didInitialAlignRef=true，防止 60->61 跨阈值或在顶部点「加载更早历史」时被强拽回底部；
  // 2. 初始吸底不要求 scrollTop === 0，确保同实例切换 resetKey 后即使上一会话留有 scrollTop 也能准确置底并同步测高。
  React.useLayoutEffect(() => {
    if (!isVirtualized) {
      didInitialAlignRef.current = true;
      setRange((prev) =>
        prev.start === 0 && prev.end === blocks.length
          ? prev
          : { start: 0, end: blocks.length },
      );
      return;
    }
    if (initialAlignToBottom && !didInitialAlignRef.current) {
      didInitialAlignRef.current = true;
      const scrollEl = scrollRef.current;
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
      measureMountedBlocksSync();
    }
    syncRange();
    scheduleMeasure();
  }, [blocks.length, initialAlignToBottom, isVirtualized, measureMountedBlocksSync, resetKey, scheduleMeasure, syncRange]);

  // 焦点键失效时自动清理
  React.useLayoutEffect(() => {
    if (focusedKey !== undefined && !heightIndex.positions.has(focusedKey)) {
      setFocusedKey(undefined);
    }
    if (pendingFocusRef.current && !heightIndex.positions.has(pendingFocusRef.current.key)) {
      pendingFocusRef.current = null;
    }
  }, [focusedKey, heightIndex]);

  // 挂接唯一 ResizeObserver（观察视口、列表容器与当前挂载块）
  React.useLayoutEffect(() => {
    if (!isVirtualized || typeof ResizeObserver === 'undefined') return;
    const scrollEl = scrollRef.current;
    const hostEl = listHostRef.current;
    if (!scrollEl || !hostEl) return;

    const observer = new ResizeObserver(scheduleMeasure);
    observerRef.current = observer;
    observer.observe(scrollEl);
    observer.observe(hostEl);

    const onWindowResize = () => scheduleMeasure();
    window.addEventListener('resize', onWindowResize);
    document.fonts?.addEventListener('loadingdone', scheduleMeasure);
    const unsubscribeCorridorWidth = corridorWidthAnim.subscribe((animating) => {
      if (!animating) {
        invalidatedRef.current = true;
        scheduleMeasure();
      }
    });
    const unsubscribeRightDrag = useUiStore.subscribe((state, prev) => {
      if (prev.rightDragging && !state.rightDragging) {
        invalidatedRef.current = true;
        scheduleMeasure();
      }
    });

    return () => {
      window.removeEventListener('resize', onWindowResize);
      document.fonts?.removeEventListener('loadingdone', scheduleMeasure);
      unsubscribeCorridorWidth();
      unsubscribeRightDrag();
      observer.disconnect();
      observerRef.current = null;
      observedSetRef.current.clear();
      if (measureRafRef.current !== null) {
        if (typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(measureRafRef.current);
        } else {
          window.clearTimeout(measureRafRef.current);
        }
        measureRafRef.current = null;
      }
    };
  }, [corridorWidthAnim, isVirtualized, scheduleMeasure]);

  // 同步观测当前已挂载的可见块并完成待定键盘聚焦（BUG 0198: 补齐精确依赖，仅在观测集变化或存在锚点校准锁时按需测量）
  React.useLayoutEffect(() => {
    const hostEl = listHostRef.current;
    if (!hostEl || !isVirtualized) return;

    const currentEls = new Set(readBlockElements(hostEl));
    let observedChanged = false;
    for (const prevEl of observedSetRef.current) {
      if (!currentEls.has(prevEl)) {
        observerRef.current?.unobserve(prevEl);
        observedChanged = true;
      }
    }
    for (const el of currentEls) {
      if (!observedSetRef.current.has(el)) {
        observerRef.current?.observe(el);
        observedChanged = true;
      }
      const pending = pendingFocusRef.current;
      if (pending && el.dataset.flowBlockKey === pending.key) {
        pendingFocusRef.current = null;
        const focusables = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (node) => node.tabIndex >= 0,
        );
        (focusables.at(pending.backwards ? -1 : 0) ?? el).focus({ preventScroll: true });
        el.scrollIntoView?.({ block: 'nearest' });
      }
    }
    observedSetRef.current = currentEls;
    const hasAnchorLock = Boolean(pendingAnchorLockRef.current);
    if (hasAnchorLock) {
      alignMountedAnchorIfLocked();
    }
    if (observedChanged || hasAnchorLock) {
      scheduleMeasure();
    }
  }, [
    alignMountedAnchorIfLocked,
    focusedKey,
    isVirtualized,
    keys,
    range.end,
    range.start,
    scheduleMeasure,
  ]);

  // 锁定态下记录当前 scrollTop 并保持 overflow-y-auto 实体 6px 滚动条槽位不销毁
  // （规避 macOS 默认悬浮滚动条下切 overflow-y-hidden 导致 6px 宽跳变与虚拟列表缓存误清空），
  // 同时阻断滚轮、触摸与滚动条轨道拖拽穿透（守住 BUG 0119）。
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!scrollLocked) {
      lockedScrollTopRef.current = null;
      return;
    }
    lockedScrollTopRef.current = el ? el.scrollTop : null;
  }, [scrollLocked]);

  React.useEffect(() => {
    if (!scrollLocked) return;
    const el = scrollRef.current;
    if (!el) return;
    const preventScroll = (event: Event) => {
      event.preventDefault();
    };
    const preventScrollbarDrag = (event: PointerEvent) => {
      if (typeof el.getBoundingClientRect !== 'function') return;
      const rect = el.getBoundingClientRect();
      if (event.clientX >= rect.right - 16 && event.clientX <= rect.right) {
        event.preventDefault();
      }
    };
    el.addEventListener('wheel', preventScroll, { passive: false });
    el.addEventListener('touchmove', preventScroll, { passive: false });
    el.addEventListener('pointerdown', preventScrollbarDrag);
    return () => {
      el.removeEventListener('wheel', preventScroll);
      el.removeEventListener('touchmove', preventScroll);
      el.removeEventListener('pointerdown', preventScrollbarDrag);
    };
  }, [scrollLocked]);

  // 暴露命令式 Handle
  React.useImperativeHandle(
    viewportRef,
    () => ({
      scrollToBottom(behavior: ScrollBehavior = 'auto') {
        const el = scrollRef.current;
        if (!el) return;
        if (behavior === 'smooth') {
          el.scrollTo({ top: el.scrollHeight, behavior });
        } else {
          el.scrollTop = el.scrollHeight;
        }
        if (scrollLockedRef.current) {
          lockedScrollTopRef.current = el.scrollTop;
        }
        // BUG 0207 (P0-B)：置底后同步测量已挂载末尾块刷新 heightIndexRef，杜绝估高偏低导致 syncRange 越界归零。
        if (isVirtualized) {
          measureMountedBlocksSync();
        }
        syncRange();
      },
      getScrollElement() {
        return scrollRef.current;
      },
      scrollToKey(key: string, behavior: ScrollBehavior = 'smooth') {
        const scrollEl = scrollRef.current;
        const hostEl = listHostRef.current;
        if (!scrollEl || !hostEl) return false;
        const mounted = hostEl.querySelector<HTMLElement>(
          `[data-flow-block-key="${CSS.escape(key)}"]`,
        );
        if (mounted) {
          mounted.scrollIntoView({ behavior, block: 'center' });
          if (scrollLockedRef.current) {
            lockedScrollTopRef.current = scrollEl.scrollTop;
          }
          return true;
        }
        const index = heightIndexRef.current;
        const position = index.positions.get(key);
        if (position === undefined) return false;
        const listOffsetTop =
          hostEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
        const targetTop = Math.max(0, listOffsetTop + (index.offsets[position] ?? 0) - scrollEl.clientHeight * 0.35);
        scrollEl.scrollTo({ top: targetTop, behavior });
        if (scrollLockedRef.current) {
          lockedScrollTopRef.current = scrollEl.scrollTop;
        }
        syncRange();
        return true;
      },
      invalidateHeights() {
        invalidatedRef.current = true;
        measuredHeightsRef.current = new Map();
        setMeasuredHeights(new Map());
        scheduleMeasure();
      },
      notifyBlockSettled() {
        scheduleMeasure();
      },
      captureTopAnchor() {
        const scrollEl = scrollRef.current;
        const hostEl = listHostRef.current;
        if (
          !scrollEl ||
          !hostEl ||
          typeof scrollEl.getBoundingClientRect !== 'function' ||
          typeof hostEl.querySelectorAll !== 'function'
        ) {
          return null;
        }
        const scrollTopY = scrollEl.getBoundingClientRect().top;
        for (const el of readBlockElements(hostEl)) {
          const key = el.dataset.flowBlockKey;
          if (!key) continue;
          const rect = el.getBoundingClientRect();
          if (rect.height <= 0) continue;
          if (rect.bottom > scrollTopY + 1) {
            return { key, offsetInViewport: rect.top - scrollTopY };
          }
        }
        return null;
      },
      restorePrependAnchor({ key, offsetInViewport, revealPx = 0 }) {
        const scrollEl = scrollRef.current;
        const hostEl = listHostRef.current;
        if (!scrollEl || !hostEl || !key) return null;
        const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        const mountedEl = findMountedBlockElement(key);
        if (mountedEl && typeof mountedEl.getBoundingClientRect === 'function') {
          const currentOffset =
            mountedEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top;
          const baseTop = Math.max(0, scrollEl.scrollTop + (currentOffset - offsetInViewport));
          const nextTop =
            revealPx > 0 && maxScroll > 0
              ? Math.max(0, Math.min(maxScroll, baseTop) - Math.min(baseTop, revealPx))
              : baseTop;
          scrollEl.scrollTop = nextTop;
          if (scrollLockedRef.current) {
            lockedScrollTopRef.current = scrollEl.scrollTop;
          }
          if (isVirtualized && revealPx <= 0) {
            pendingAnchorLockRef.current = { key, targetOffset: offsetInViewport, remainingPasses: 2 };
            measureMountedBlocksSync();
            syncRange();
            scheduleMeasure();
          } else {
            pendingAnchorLockRef.current = null;
          }
          return scrollEl.scrollTop;
        }

        const index = heightIndexRef.current;
        const position = index.positions.get(key);
        if (position === undefined) return null;
        const listOffsetTop =
          hostEl.getBoundingClientRect().top -
          scrollEl.getBoundingClientRect().top +
          scrollEl.scrollTop;
        const blockTop = index.offsets[position] ?? 0;
        const baseTop = Math.max(0, listOffsetTop + blockTop - offsetInViewport);
        const nextTop =
          revealPx > 0 && maxScroll > 0
            ? Math.max(0, Math.min(maxScroll, baseTop) - Math.min(baseTop, revealPx))
            : baseTop;
        scrollEl.scrollTop = nextTop;
        if (scrollLockedRef.current) {
          lockedScrollTopRef.current = scrollEl.scrollTop;
        }
        pendingAnchorLockRef.current =
          revealPx > 0 ? null : { key, targetOffset: offsetInViewport, remainingPasses: 3 };
        if (isVirtualized) {
          syncRange();
          scheduleMeasure();
        }
        return scrollEl.scrollTop;
      },
    }),
    [findMountedBlockElement, isVirtualized, measureMountedBlocksSync, scheduleMeasure, syncRange],
  );

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (scrollLockedRef.current) {
      if (lockedScrollTopRef.current === null) {
        lockedScrollTopRef.current = el.scrollTop;
      } else if (Math.abs(el.scrollTop - lockedScrollTopRef.current) > 0.5) {
        el.scrollTop = lockedScrollTopRef.current;
      }
      return;
    }
    if (isVirtualized) {
      // 吸底流式平滑追底期间历史末尾块已完整挂载，跳过逐帧 syncRange 的双 getBoundingClientRect() 强制重排；
      // 用户一旦上滑打断，smooth 标记立即清除并即时恢复跟手区间同步。
      const skipRangeSync =
        el.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR] === 'true' &&
        Boolean(isAtBottomRef?.current);
      if (!skipRangeSync) {
        syncRange();
      }
    }
    onScroll?.(el);
  }, [isVirtualized, onScroll, syncRange]);

  const moveFocusToIndex = React.useCallback(
    (targetIdx: number, backwards: boolean) => {
      const index = heightIndexRef.current;
      if (targetIdx < 0 || targetIdx >= index.keys.length) return;
      const targetKey = index.keys[targetIdx]!;
      pendingFocusRef.current = { key: targetKey, backwards };
      const scrollEl = scrollRef.current;
      const hostEl = listHostRef.current;
      if (scrollEl && hostEl) {
        const listOffsetTop =
          hostEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
        const blockTop = index.offsets[targetIdx] ?? 0;
        const blockBottom = index.offsets[targetIdx + 1] ?? blockTop;
        const nextScrollTop = backwards
          ? Math.max(0, listOffsetTop + blockBottom - scrollEl.clientHeight)
          : Math.max(0, listOffsetTop + blockTop);
        scrollEl.scrollTop = nextScrollTop;
        setRange(
          index.range(
            Math.max(0, nextScrollTop - listOffsetTop),
            scrollEl.clientHeight,
            computeFlowViewportBuffer(scrollEl.clientHeight),
          ),
        );
      }
    },
    [],
  );

  const handleBlockKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, index: number) => {
      if (
        !isVirtualized ||
        event.defaultPrevented ||
        event.key !== 'Tab' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const target = index + (event.shiftKey ? -1 : 1);
      if (target < 0 || target >= keys.length || (target >= range.start && target < range.end)) {
        return;
      }
      const controls = Array.from(
        event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((node) => node.tabIndex >= 0);
      if (controls.length && controls.at(event.shiftKey ? 0 : -1) !== event.target) {
        return;
      }
      event.preventDefault();
      moveFocusToIndex(target, event.shiftKey);
    },
    [isVirtualized, keys.length, moveFocusToIndex, range.end, range.start],
  );

  // 计算最终挂载节点列表（严格正常 flex-col 文档流 + 上下静态高度 Spacer，零 position: absolute！）
  const renderedBlocks = React.useMemo(() => {
    if (!isVirtualized) {
      const startIdx = Math.min(progressiveTailStart, blocks.length);
      const nodes: React.ReactNode[] = [];
      if (startIdx > 0) {
        let topHeight = 0;
        for (let i = 0; i < startIdx; i += 1) {
          topHeight += estimatedByIndex[i] ?? 32;
        }
        if (topHeight > 0) {
          nodes.push(
            <div
              key="progressive-head-spacer"
              data-slot="flow-timeline-spacer"
              aria-hidden="true"
              style={{ height: `${topHeight}px` }}
              className="w-full shrink-0"
            />,
          );
        }
      }
      for (let index = startIdx; index < blocks.length; index += 1) {
        const block = blocks[index]!;
        const key = keys[index]!;
        nodes.push(
          <div
            key={key}
            data-slot="flow-timeline-block"
            data-flow-block-key={key}
            className="[display:flow-root]"
          >
            <MemoBlockCell block={block} index={index} renderBlock={renderBlock} />
          </div>,
        );
      }
      return nodes;
    }

    const clampedEnd = Math.min(range.end, blocks.length);
    const clampedStart = Math.min(range.start, clampedEnd);
    const focusedIndex =
      focusedKey !== undefined ? heightIndex.positions.get(focusedKey) : undefined;
    const mounted = mountedRows({ start: clampedStart, end: clampedEnd }, focusedIndex);

    const nodes: React.ReactNode[] = [];
    let cursor = 0;

    const pushSpacer = (toIndex: number, spacerKey: string) => {
      const height = (heightIndex.offsets[toIndex] ?? 0) - (heightIndex.offsets[cursor] ?? 0);
      if (height > 0) {
        nodes.push(
          <div
            key={spacerKey}
            data-slot="flow-timeline-spacer"
            aria-hidden="true"
            style={{ height: `${height}px` }}
            className="w-full shrink-0"
          />,
        );
      }
    };

    for (const position of mounted) {
      const block = blocks[position];
      const key = keys[position];
      if (block === undefined || key === undefined) continue;
      pushSpacer(position, `spacer-before:${position}`);
      nodes.push(
        <div
          key={key}
          data-slot="flow-timeline-block"
          data-flow-block-key={key}
          tabIndex={-1}
          onFocus={() => setFocusedKey(key)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setFocusedKey(undefined);
            }
          }}
          onKeyDown={(event) => handleBlockKeyDown(event, position)}
          className="[display:flow-root]"
        >
          <MemoBlockCell block={block} index={position} renderBlock={renderBlock} />
        </div>,
      );
      cursor = position + 1;
    }

    pushSpacer(blocks.length, 'spacer-tail');
    return nodes;
  }, [
    blocks,
    estimatedByIndex,
    focusedKey,
    handleBlockKeyDown,
    heightIndex,
    isVirtualized,
    keys,
    progressiveTailStart,
    range.end,
    range.start,
    renderBlock,
  ]);

  return (
    <div
      ref={scrollRef}
      role="log"
      aria-label={resolvedAriaLabel}
      data-slot="flow-timeline-viewport"
      data-timeline-scroll=""
      data-rim-placeholder="true"
      data-virtualized={isVirtualized ? 'true' : 'false'}
      data-scroll-locked={scrollLocked ? 'true' : undefined}
      data-plan-padded={dataPlanPadded ? 'true' : undefined}
      onScroll={handleScroll}
      onWheel={(event) => {
        clearPendingAnchorLock();
        onWheel?.(event);
      }}
      onTouchStart={(event) => {
        clearPendingAnchorLock();
        onTouchStart?.(event);
      }}
      onTouchMove={onTouchMove}
      style={{ overflowAnchor: 'none', ...style }}
      className={cn(
        'verdor-floating-scrollbar flex-1 overflow-x-hidden overflow-y-auto pl-6 pr-4',
        TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS,
        scrollLocked && 'overscroll-none',
        className,
      )}
    >
      {header}
      <CorridorColumn
        data-slot="chat-timeline-column"
        style={columnStyle}
        className={cn('mx-auto flex w-full flex-col', columnClassName)}
      >
        <TimelineHoverPlateHost className="flex w-full flex-col">
          <div
            ref={listHostRef}
            data-slot="flow-timeline-list"
            className="flex w-full flex-col"
          >
            {renderedBlocks}
          </div>
          {footer}
        </TimelineHoverPlateHost>
      </CorridorColumn>
    </div>
  );
}

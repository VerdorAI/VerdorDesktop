/**
 * `[Renderer]` 实况看板「模块级差量演进（三拍无缝接力）」状态机 Hook（`design/0011` · `spec/0020` · `plan/0107`）。
 *
 * @remarks
 * 统一协调悬浮占列、悬浮覆盖与内嵌单列/宽屏 Bento 的模块生命周期演进：
 * - **区分首次整组入场与常驻差量演进**：看板从隐藏态首次出现或顶栏开关时走整组 `45ms` 错拍滑入；
 *   看板常驻期间发生会话切换（`session-switch` 释放）或同会话模块增删时，走三拍模块级差量演进；
 * - **零空白、零跳补三拍编排**：
 *   - Beat 0（`T = 0`）：保留卡原地保活（由各卡内部 `<BlurMorphSurface>` 执行交叉高斯模糊），
 *     退场卡冻结快照停钟禁落槽并锁槽高向右滑出（`SPRING_VELVET_DISMISS`）；
 *   - Beat 1（`layoutDelayMs`）：退场槽将 `height + marginTop` 同比归零收缝卸载，
 *     与新增槽从 `0 → targetHeightPx + slotGapPx` 平滑撑开占位（`SPRING_VELVET_PANEL`）同步接力；
 *   - Beat 2（`enterDelayMs`）：占位就位后新增卡按 `45ms` 错拍自右缘丝绒滑入（`SPRING_VELVET_CARD`）；
 * - **快速连切折返与拖拽协同**：单调 `transitionGen` 支持 `A → B → C` 中途打断与退场槽原地救活；
 *   纯 `displayIds` 顺序重排（集合未增删）同步直通，保障 `useBoardSort` FLIP 零延迟衔接；
 *   无布局环境（SSR / Node 单测）或 `'off'` 档自动零开销直通不锁高。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { BoardCardId } from '@shared/board-preferences';
import { animate, frame, releaseElement } from 'motion/react';
import { isBrowserAsyncRenderRuntime } from '@/lib/asyncRender';
import {
  EASE_PANEL,
  SPRING_VELVET_PANEL,
  computeBoardDiffSchedule,
  computeStaggerDelaySec,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
  type ResolvedMotionMode,
} from '@/lib/motion';

// ==============================
// 导出插槽状态与配置契约
// ==============================

/** 单个实况看板活动模块插槽的演进阶段。 */
export type BoardDiffSlotPhase =
  | 'steady'
  | 'exiting-slide'
  | 'exiting-collapse'
  | 'entering-reserve'
  | 'entering-slide';

/** 单个活动模块插槽的声明式渲染描述符（直接由 `BoardCardsStack` 渲染 `<m.div>`，兼容浅渲染探针）。 */
export interface BoardDiffSlot<TSnapshot> {
  /** 模块稳定标识（`agents` / `terminals` / `status` / `deliverables`）。 */
  readonly id: BoardCardId;
  /** 当前三拍演进阶段。 */
  readonly phase: BoardDiffSlotPhase;
  /** 退场期间冻结的上一帧快照数据，防止退场动画期误读新会话 Store。 */
  readonly frozenSnapshot?: TSnapshot;
  /** 退场锁定的实时插槽高度（px）。 */
  readonly lockedHeightPx?: number;
  /** 退场锁定的实时插槽顶距（px）。 */
  readonly lockedMarginTopPx?: number;
  /** 新增槽精确测得的块级内层卡片自然高度（px）。 */
  readonly targetHeightPx?: number;
  /** 新增槽目标顶距（px）。 */
  readonly targetMarginTopPx?: number;
  /** 新增槽是否已进入 Beat 1 高度撑开阶段（`false` 表示尚在 Beat 0 等待退场滑出）。 */
  readonly reserveExpanding?: boolean;
  /** 是否处于宽屏 Bento 2D 网格演进态（网格内不执行单列 `height` 插值）。 */
  readonly bentoMode?: boolean;
  /** 单卡错拍延迟（单位：秒）。 */
  readonly delaySec: number;
  /** 本次演进单调代次。 */
  readonly gen: number;
}

/** {@link useBoardModuleDiffChoreography} 的输入选项。 */
export interface UseBoardModuleDiffChoreographyOptions<TSnapshot> {
  /** 看板当前是否可见。 */
  readonly visible: boolean;
  /** 是否处于 `session-switch` 对话优先门禁延后期（冻结不触发增删演进）。 */
  readonly deferred: boolean;
  /** 是否处于右侧栏内嵌态。 */
  readonly embedded: boolean;
  /** 窄屏覆盖态是否已收束为微缩实况胶囊。 */
  readonly overlayCompact: boolean;
  /** 经 `useBoardSort` 排序后的当前可见活动模块列表。 */
  readonly displayIds: readonly BoardCardId[];
  /** 当前快照中各模块的最新有效数据（用于在退场瞬间冻结）。 */
  readonly snapshotByCard: Readonly<Partial<Record<BoardCardId, TSnapshot>>>;
  /** 单列下活动插槽的标准顶距（px，悬浮占列 `10`、覆盖与内嵌单列 `8`）。 */
  readonly slotGapPx: number;
  /** 当前解析动效档位。 */
  readonly motionMode: ResolvedMotionMode;
  /** 当前窗口是否可见。 */
  readonly isWindowVisible: boolean;
  /** 活动区容器引用（用于同源探测内嵌宽屏 Bento 2 列 Grid 与执行保留卡 FLIP）。 */
  readonly gridContainerRef: RefObject<HTMLDivElement | null>;
  /** 可选内嵌卡片栈根容器引用（当 0 卡增至 2 卡且 `gridContainerRef` 尚未挂载时用于查询外层宽屏容器宽度）。 */
  readonly stackRootRef?: RefObject<HTMLDivElement | null>;
}

/** {@link useBoardModuleDiffChoreography} 的返回值。 */
export interface BoardModuleDiffChoreographyResult<TSnapshot> {
  /** 当前需要渲染的有序插槽列表（含在途退场槽与占位入场槽）。 */
  readonly slots: readonly BoardDiffSlot<TSnapshot>[];
  /** 绑定各插槽 DOM 引用的注册回调（用于精准测量实时高与固有高）。 */
  readonly registerSlotElement: (id: BoardCardId, el: HTMLDivElement | null) => void;
  /** 通知指定退场槽收缝动画已完成，可立即移除。 */
  readonly markExitCollapsed: (id: BoardCardId, gen: number) => void;
  /** 通知指定入场槽滑入动画已完成，可切换回 `steady` 释放临时样式。 */
  readonly markEnterSettled: (id: BoardCardId, gen: number) => void;
}

// ==============================
// 私有布局辅助与安全兜底常量
// ==============================

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface SlotHeightControls {
  cancel?: () => void;
  stop?: () => void;
  then?: (onFulfilled?: () => void, onRejected?: () => void) => unknown;
}

interface ActiveSlotHeightAnim {
  readonly kind: 'collapse' | 'expand' | 'revive';
  readonly gen: number;
  readonly targetHeight?: number;
  readonly controls: SlotHeightControls | null;
}

function clearSlotInlineGeometry(el: HTMLElement | null | undefined) {
  if (!el) return;
  delete el.dataset.boardSlotAnim;
  el.style.removeProperty('height');
  el.style.removeProperty('margin-top');
  el.style.removeProperty('overflow');
  if (typeof frame?.postRender === 'function') {
    frame.postRender(() => {
      if (!el.dataset.boardSlotAnim) {
        el.style.removeProperty('height');
        el.style.removeProperty('margin-top');
        el.style.removeProperty('overflow');
      }
    });
  }
}

const EXIT_COLLAPSE_SETTLE_CAP_MS = 340;
const ENTER_SLIDE_SETTLE_CAP_MS = 460;
const BENTO_EXIT_SLIDE_MS = 165;
const BENTO_REDUCED_EXIT_MS = 95;

function buildSteadySlots<TSnapshot>(
  ids: readonly BoardCardId[],
  gen: number,
): BoardDiffSlot<TSnapshot>[] {
  return ids.map((id) => ({
    id,
    phase: 'steady',
    delaySec: 0,
    gen,
  }));
}

function isExitingPhase(phase: BoardDiffSlotPhase): boolean {
  return phase === 'exiting-slide' || phase === 'exiting-collapse';
}

function hasSameIdSet(a: readonly BoardCardId[], b: readonly BoardCardId[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  for (const id of b) {
    if (!setA.has(id)) return false;
  }
  return true;
}

function hasSameIdOrder(a: readonly BoardCardId[], b: readonly BoardCardId[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function detectBentoGridMode(
  embedded: boolean,
  gridEl: HTMLElement | null,
  stackRootEl: HTMLElement | null | undefined,
  maxCardCount: number,
): boolean {
  // 前后均不足 2 张活动卡时全程为单列 grid-cols-1，走单列平滑高度撑收而非 2D Bento（P1-2）。
  if (!embedded || maxCardCount < 2 || typeof window === 'undefined') return false;
  if (gridEl) {
    try {
      const cols = window
        .getComputedStyle(gridEl)
        .gridTemplateColumns.trim()
        .split(/\s+/)
        .filter((token) => token && token !== 'none');
      if (cols.length >= 2) return true;
    } catch {
      // 单测环境安全回退宽度判断
    }
  }
  const anchor = gridEl ?? stackRootEl;
  const container =
    anchor && typeof anchor.closest === 'function'
      ? anchor.closest<HTMLElement>('[data-slot="right-board-tab"]')
      : null;
  if (container && typeof container.getBoundingClientRect === 'function') {
    return container.getBoundingClientRect().width >= 600;
  }
  return false;
}

function measureInnerCardHeight(slotEl: HTMLElement | null | undefined): number {
  if (!slotEl || typeof slotEl.getBoundingClientRect !== 'function') return 0;
  const cardEl =
    slotEl.querySelector<HTMLElement>('[data-board-surface]') ??
    (slotEl.firstElementChild as HTMLElement | null);
  const target = cardEl ?? slotEl;
  const rect = target.getBoundingClientRect();
  return Number.isFinite(rect.height) && rect.height > 0 ? Math.ceil(rect.height) : 0;
}

function measureSlotCurrentGeometry(
  slotEl: HTMLElement | null | undefined,
  fallbackGapPx: number,
): { heightPx: number; marginTopPx: number } {
  if (!slotEl || typeof slotEl.getBoundingClientRect !== 'function') {
    return { heightPx: 0, marginTopPx: fallbackGapPx };
  }
  const rect = slotEl.getBoundingClientRect();
  const heightPx = Number.isFinite(rect.height) && rect.height > 0 ? Math.ceil(rect.height) : 0;
  let marginTopPx = fallbackGapPx;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const parsed = parseFloat(window.getComputedStyle(slotEl).marginTop);
    if (Number.isFinite(parsed) && parsed >= 0) {
      marginTopPx = parsed;
    }
  }
  return { heightPx, marginTopPx };
}

/**
 * 按目标 `displayIds` 顺序将新增槽精准插入到其首个非退场后继槽之前，同时保留在途退场槽的原相对位置。
 */
function mergeSlotsWithTargetOrder<TSnapshot>(
  prevSlots: readonly BoardDiffSlot<TSnapshot>[],
  displayIds: readonly BoardCardId[],
  enteringById: ReadonlyMap<BoardCardId, BoardDiffSlot<TSnapshot>>,
): BoardDiffSlot<TSnapshot>[] {
  const result = [...prevSlots];
  for (const id of displayIds) {
    const enteringSlot = enteringById.get(id);
    if (!enteringSlot) continue;
    const targetIdx = displayIds.indexOf(id);
    let insertAt = result.length;
    for (let i = targetIdx + 1; i < displayIds.length; i += 1) {
      const nextTargetId = displayIds[i];
      const existingIdx = result.findIndex(
        (slot) => slot.id === nextTargetId && !isExitingPhase(slot.phase),
      );
      if (existingIdx >= 0) {
        insertAt = existingIdx;
        break;
      }
    }
    result.splice(insertAt, 0, enteringSlot);
  }
  return result;
}

/**
 * 纯排序重排（集合未增删）：保持退场槽相对位置，将全部活跃槽按最新 `displayIds` 同步重排。
 */
function reorderActiveSlots<TSnapshot>(
  prevSlots: readonly BoardDiffSlot<TSnapshot>[],
  displayIds: readonly BoardCardId[],
): BoardDiffSlot<TSnapshot>[] {
  const activeById = new Map<BoardCardId, BoardDiffSlot<TSnapshot>>();
  for (const slot of prevSlots) {
    if (!isExitingPhase(slot.phase)) {
      activeById.set(slot.id, slot);
    }
  }
  let activeCursor = 0;
  return prevSlots.map((slot) => {
    if (isExitingPhase(slot.phase)) return slot;
    const nextId = displayIds[activeCursor++];
    return (nextId ? activeById.get(nextId) : undefined) ?? slot;
  });
}

// ==============================
// 导出三拍模块级差量演进 Hook
// ==============================

/**
 * `[Renderer]` 实况看板模块级差量演进状态机 Hook。
 */
export function useBoardModuleDiffChoreography<TSnapshot>(
  options: UseBoardModuleDiffChoreographyOptions<TSnapshot>,
): BoardModuleDiffChoreographyResult<TSnapshot> {
  const {
    visible,
    deferred,
    embedded,
    overlayCompact,
    displayIds,
    snapshotByCard,
    slotGapPx,
    motionMode,
    isWindowVisible,
    gridContainerRef,
    stackRootRef,
  } = options;

  const effectiveMode = resolveEffectiveMotionMode(motionMode, isWindowVisible);
  const browserRuntime = isBrowserAsyncRenderRuntime();

  const genRef = useRef(0);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const slotElementsRef = useRef<Map<BoardCardId, HTMLDivElement>>(new Map());
  const slotHeightAnimsRef = useRef<Map<BoardCardId, ActiveSlotHeightAnim>>(new Map());
  // 首帧即种子化活跃快照缓存，配合末尾 useIsomorphicLayoutEffect 同步刷新，彻底消除退场首帧快照空窗（P0-1）。
  const prevSnapshotByCardRef = useRef<Partial<Record<BoardCardId, TSnapshot>>>({
    ...snapshotByCard,
  });
  const prevVisibleRef = useRef(visible);
  const prevCompactRef = useRef(overlayCompact);
  const prevDisplayIdsRef = useRef<readonly BoardCardId[]>(displayIds);
  const pendingBentoFlipRef = useRef<Map<BoardCardId, DOMRect> | null>(null);

  const [slots, setSlots] = useState<readonly BoardDiffSlot<TSnapshot>[]>(() =>
    buildSteadySlots<TSnapshot>(displayIds, 0),
  );
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  const clearAllTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timersRef.current.delete(timer);
      fn();
    }, Math.max(0, ms));
    timersRef.current.add(timer);
    return timer;
  }, []);

  const registerSlotElement = useCallback((id: BoardCardId, el: HTMLDivElement | null) => {
    if (el) {
      slotElementsRef.current.set(id, el);
    } else {
      slotElementsRef.current.delete(id);
    }
  }, []);

  const markExitCollapsed = useCallback((id: BoardCardId, expectedGen: number) => {
    setSlots((prev) => {
      const target = prev.find((slot) => slot.id === id);
      if (!target || target.phase !== 'exiting-collapse' || target.gen !== expectedGen) {
        return prev;
      }
      return prev.filter((slot) => slot.id !== id);
    });
  }, []);

  const markEnterSettled = useCallback((id: BoardCardId, expectedGen: number) => {
    setSlots((prev) => {
      const idx = prev.findIndex(
        (slot) => slot.id === id && slot.phase === 'entering-slide' && slot.gen === expectedGen,
      );
      if (idx < 0) return prev;
      const next = [...prev];
      next[idx] = {
        id,
        phase: 'steady',
        delaySec: 0,
        gen: expectedGen,
      };
      return next;
    });
  }, []);

  const stopSlotHeightAnim = useCallback((id: BoardCardId, clearInline: boolean) => {
    const active = slotHeightAnimsRef.current.get(id);
    if (active) {
      slotHeightAnimsRef.current.delete(id);
      try {
        if (typeof active.controls?.cancel === 'function') {
          active.controls.cancel();
        } else {
          active.controls?.stop?.();
        }
      } catch {
        // 忽略底层动画已回收异常
      }
    }
    const el = slotElementsRef.current.get(id);
    if (el) {
      try {
        if (typeof releaseElement === 'function') {
          releaseElement(el);
        }
      } catch {
        // 单测环境安全降级
      }
      if (clearInline) {
        clearSlotInlineGeometry(el);
      }
    }
  }, []);

  const stopAllSlotHeightAnims = useCallback(
    (clearInline: boolean) => {
      const ids = new Set<BoardCardId>([
        ...slotHeightAnimsRef.current.keys(),
        ...slotElementsRef.current.keys(),
      ]);
      for (const id of ids) {
        stopSlotHeightAnim(id, clearInline);
      }
    },
    [stopSlotHeightAnim],
  );

  // 组件卸载清理全部挂起定时器与插槽高度弹簧
  useEffect(
    () => () => {
      clearAllTimers();
      stopAllSlotHeightAnims(true);
    },
    [clearAllTimers, stopAllSlotHeightAnims],
  );

  // 缓存最近一次活跃快照供退场瞬间冻结（Render 完成后记录，避免打断当前帧读取上一帧快照）
  const displayKey = displayIds.join(',');

  // 主状态跃迁编排（于布局阶段同步执行以保证实时几何测量精确且无首帧闪烁）
  useIsomorphicLayoutEffect(() => {
    const wasVisible = prevVisibleRef.current;
    const wasCompact = prevCompactRef.current;
    const prevIds = prevDisplayIdsRef.current;

    prevVisibleRef.current = visible;
    prevCompactRef.current = overlayCompact;

    // 1. 覆盖态收束为微缩胶囊：清空定时器并直接同步槽状态（胶囊态会提前 return 卸载分卡）
    if (overlayCompact) {
      clearAllTimers();
      genRef.current += 1;
      prevDisplayIdsRef.current = displayIds;
      setSlots(buildSteadySlots<TSnapshot>(displayIds, genRef.current));
      return;
    }

    // 2. 看板不可见或刚从隐藏/胶囊态切换为可见（whole-stack 首次入场 / 顶栏开关）
    if (!visible) {
      clearAllTimers();
      genRef.current += 1;
      prevDisplayIdsRef.current = displayIds;
      // 关闭途中立即移除未露面的 entering-reserve 占位槽与在途退场槽，仅留当前活跃卡随整组逆序滑出
      setSlots(buildSteadySlots<TSnapshot>(displayIds, genRef.current));
      return;
    }

    if (!wasVisible || wasCompact || !browserRuntime || effectiveMode === 'off') {
      clearAllTimers();
      genRef.current += 1;
      prevDisplayIdsRef.current = displayIds;
      setSlots(buildSteadySlots<TSnapshot>(displayIds, genRef.current));
      return;
    }

    // 3. session-switch 门禁延后期（deferred=true）：保持现有稳驻插槽不动
    if (deferred) {
      return;
    }

    // 4. 仅排序变更（集合未增删，例如 useBoardSort 拖拽换位）：同步零延迟重排
    if (hasSameIdSet(prevIds, displayIds)) {
      prevDisplayIdsRef.current = displayIds;
      if (!hasSameIdOrder(prevIds, displayIds)) {
        setSlots((prev) => reorderActiveSlots(prev, displayIds));
      }
      return;
    }

    // 5. 模块集合真实增删：执行三拍无缝差量演进
    clearAllTimers();
    const gen = ++genRef.current;
    prevDisplayIdsRef.current = displayIds;

    const currentSlots = slotsRef.current;
    const isBento = detectBentoGridMode(
      embedded,
      gridContainerRef.current,
      stackRootRef?.current,
      Math.max(currentSlots.length, displayIds.length),
    );

    const existingById = new Map<BoardCardId, BoardDiffSlot<TSnapshot>>();
    for (const slot of currentSlots) {
      existingById.set(slot.id, slot);
    }

    const displaySet = new Set(displayIds);
    const exitingIds: BoardCardId[] = [];
    const enteringIds: BoardCardId[] = [];
    const retainedIds: BoardCardId[] = [];

    for (const slot of currentSlots) {
      if (displaySet.has(slot.id)) {
        retainedIds.push(slot.id);
      } else if (!isExitingPhase(slot.phase)) {
        exitingIds.push(slot.id);
      }
    }
    for (const id of displayIds) {
      if (!existingById.has(id)) {
        enteringIds.push(id);
      }
    }

    // Bento 宽屏 2D 网格路径：退场卡轻隐滑出 -> 移除退场卡并插入新卡 -> 保留卡 WAAPI FLIP 平滑挪格
    if (isBento) {
      const firstRects = new Map<BoardCardId, DOMRect>();
      for (const id of retainedIds) {
        const el = slotElementsRef.current.get(id);
        if (el && typeof el.getBoundingClientRect === 'function') {
          firstRects.set(id, el.getBoundingClientRect());
        }
      }

      const commitBentoFinal = () => {
        if (genRef.current !== gen) return;
        pendingBentoFlipRef.current = firstRects;
        const enterSet = new Set(enteringIds);
        let enterCursor = 0;
        const nextSlots: BoardDiffSlot<TSnapshot>[] = displayIds.map((id) => {
          if (enterSet.has(id)) {
            const idx = enterCursor++;
            return {
              id,
              phase: 'entering-slide',
              bentoMode: true,
              delaySec:
                effectiveMode === 'full'
                  ? computeStaggerDelaySec(idx)
                  : 0,
              gen,
            };
          }
          return { id, phase: 'steady', bentoMode: true, delaySec: 0, gen };
        });
        setSlots(nextSlots);

        if (enteringIds.length > 0) {
          scheduleTimer(() => {
            if (genRef.current !== gen) return;
            setSlots((prev) =>
              prev.map((slot) =>
                slot.phase === 'entering-slide' && slot.gen === gen
                  ? { id: slot.id, phase: 'steady', delaySec: 0, gen }
                  : slot,
              ),
            );
          }, effectiveMode === 'reduced' ? 140 : ENTER_SLIDE_SETTLE_CAP_MS);
        }
      };

      if (exitingIds.length > 0) {
        const exitSet = new Set(exitingIds);
        setSlots(
          currentSlots.map((slot) => {
            if (displaySet.has(slot.id)) {
              return { id: slot.id, phase: 'steady', bentoMode: true, delaySec: 0, gen };
            }
            if (exitSet.has(slot.id)) {
              return {
                id: slot.id,
                phase: 'exiting-slide',
                bentoMode: true,
                frozenSnapshot: prevSnapshotByCardRef.current[slot.id] ?? slot.frozenSnapshot,
                delaySec: 0,
                gen,
              };
            }
            return slot;
          }),
        );
        scheduleTimer(
          commitBentoFinal,
          effectiveMode === 'reduced' ? BENTO_REDUCED_EXIT_MS : BENTO_EXIT_SLIDE_MS,
        );
      } else {
        commitBentoFinal();
      }
      return;
    }

    // 单列路径（悬浮占列 / 悬浮覆盖 / 内嵌单列）：严格三拍零跳动接力
    const retainedSet = new Set(retainedIds);
    let hasMidInsert = false;
    for (const id of enteringIds) {
      const idx = displayIds.indexOf(id);
      for (let j = idx + 1; j < displayIds.length; j += 1) {
        if (retainedSet.has(displayIds[j])) {
          hasMidInsert = true;
          break;
        }
      }
      if (hasMidInsert) break;
    }

    const activeExitingGeometries = new Map<
      BoardCardId,
      { heightPx: number; marginTopPx: number }
    >();
    const validExitingIds: BoardCardId[] = [];
    const instantCollapseReserveGeometries = new Map<
      BoardCardId,
      { heightPx: number; marginTopPx: number }
    >();
    for (const id of exitingIds) {
      const slot = existingById.get(id);
      const geo = measureSlotCurrentGeometry(slotElementsRef.current.get(id), slotGapPx);
      if (geo.heightPx <= 0) continue;
      // 尚处于屏外占位（entering-reserve）即被快速连切移除的槽：无需原地定格 165ms 滑出，当帧直接收拢归零（P1-1）。
      if (slot?.phase === 'entering-reserve') {
        instantCollapseReserveGeometries.set(id, geo);
      } else {
        activeExitingGeometries.set(id, geo);
        validExitingIds.push(id);
      }
    }

    // 仅仍在屏内滑出的 exiting-slide 槽需要触发 Beat 0 等待；已在 exiting-collapse 的槽不拖慢新卡入场（P1-1）。
    const alreadySlidingOutCount = currentSlots.filter(
      (slot) => slot.phase === 'exiting-slide' && !displaySet.has(slot.id),
    ).length;
    const hasExiting = validExitingIds.length > 0 || alreadySlidingOutCount > 0;
    const hasEntering = enteringIds.length > 0;

    const schedule = computeBoardDiffSchedule({
      mode: effectiveMode,
      hasExiting,
      hasEntering,
      hasMidInsert,
    });

    const reversedExitOrder = [...validExitingIds].reverse();
    const exitDelayById = new Map<BoardCardId, number>();
    reversedExitOrder.forEach((id, revIdx) => {
      const delayMs =
        schedule.exitStaggerMs > 0
          ? Math.min(revIdx * schedule.exitStaggerMs, schedule.exitStaggerCapMs)
          : 0;
      exitDelayById.set(id, delayMs / 1000);
    });

    const updatedPrevSlots: BoardDiffSlot<TSnapshot>[] = [];
    for (const slot of currentSlots) {
      if (displaySet.has(slot.id)) {
        // 保留卡或快速连切救活的退场卡：立即切回 steady 动量折返
        updatedPrevSlots.push({
          id: slot.id,
          phase: 'steady',
          delaySec: 0,
          gen,
        });
      } else if (instantCollapseReserveGeometries.has(slot.id)) {
        const geo = instantCollapseReserveGeometries.get(slot.id)!;
        updatedPrevSlots.push({
          id: slot.id,
          phase: 'exiting-collapse',
          frozenSnapshot: prevSnapshotByCardRef.current[slot.id] ?? slot.frozenSnapshot,
          lockedHeightPx: geo.heightPx,
          lockedMarginTopPx: geo.marginTopPx,
          delaySec: 0,
          gen,
        });
      } else if (activeExitingGeometries.has(slot.id)) {
        const geo = activeExitingGeometries.get(slot.id)!;
        updatedPrevSlots.push({
          id: slot.id,
          phase: 'exiting-slide',
          frozenSnapshot: prevSnapshotByCardRef.current[slot.id] ?? slot.frozenSnapshot,
          lockedHeightPx: geo.heightPx,
          lockedMarginTopPx: geo.marginTopPx,
          delaySec: exitDelayById.get(slot.id) ?? 0,
          gen,
        });
      } else if (slot.phase === 'exiting-collapse') {
        // 已在收缝途中的旧槽保留原 gen 继续平滑归零，绝不覆写 gen 导致弹簧被取消弹回满高（P1-1）。
        updatedPrevSlots.push(slot);
      } else if (slot.phase === 'exiting-slide') {
        updatedPrevSlots.push({ ...slot, gen });
      }
      // 若 geo.heightPx <= 0（单测无布局环境），直接跳过省略退场槽不留僵死节点
    }

    const enteringById = new Map<BoardCardId, BoardDiffSlot<TSnapshot>>();
    enteringIds.forEach((id, idx) => {
      const staggerSec =
        schedule.enterStaggerMs > 0
          ? computeStaggerDelaySec(idx, schedule.enterStaggerMs / 1000)
          : 0;
      enteringById.set(id, {
        id,
        phase: 'entering-reserve',
        targetMarginTopPx: slotGapPx,
        reserveExpanding: schedule.layoutDelayMs <= 0,
        delaySec: staggerSec,
        gen,
      });
    });

    const mergedSlots = mergeSlotsWithTargetOrder(updatedPrevSlots, displayIds, enteringById);
    setSlots(mergedSlots);

    const hasImmediateCollapsing = mergedSlots.some((slot) => slot.phase === 'exiting-collapse');
    if (hasImmediateCollapsing) {
      scheduleTimer(() => {
        if (genRef.current !== gen) return;
        setSlots((prev) => prev.filter((slot) => slot.phase !== 'exiting-collapse'));
      }, effectiveMode === 'reduced' ? 140 : EXIT_COLLAPSE_SETTLE_CAP_MS);
    }

    // Beat 1：退场槽收缝（H + marginTop -> 0）∥ 入场槽撑开占位（0 -> H_new + slotGapPx）
    if (hasExiting) {
      scheduleTimer(() => {
        if (genRef.current !== gen) return;
        setSlots((prev) =>
          prev.map((slot) => {
            if (slot.phase === 'exiting-slide') {
              return { ...slot, phase: 'exiting-collapse', delaySec: 0, gen };
            }
            if (slot.phase === 'entering-reserve') {
              return { ...slot, reserveExpanding: true, gen };
            }
            return slot;
          }),
        );

        // 安全兜底：防止浏览器后台降频或测试环境缺失 onAnimationComplete 遗留已归零退场槽
        scheduleTimer(() => {
          if (genRef.current !== gen) return;
          setSlots((prev) => prev.filter((slot) => slot.phase !== 'exiting-collapse'));
        }, effectiveMode === 'reduced' ? 140 : EXIT_COLLAPSE_SETTLE_CAP_MS);
      }, schedule.layoutDelayMs);
    }

    // Beat 2：占位展开到位后，新模块自上而下 45ms 错拍从最右缘丝绒滑入
    if (hasEntering) {
      scheduleTimer(() => {
        if (genRef.current !== gen) return;
        setSlots((prev) =>
          prev.map((slot) =>
            slot.phase === 'entering-reserve'
              ? { ...slot, phase: 'entering-slide', reserveExpanding: true, gen }
              : slot,
          ),
        );

        const maxStaggerMs =
          schedule.enterStaggerMs > 0
            ? Math.min((enteringIds.length - 1) * schedule.enterStaggerMs, 220)
            : 0;
        scheduleTimer(() => {
          if (genRef.current !== gen) return;
          setSlots((prev) =>
            prev.map((slot) =>
              slot.phase === 'entering-slide' && slot.gen === gen
                ? { id: slot.id, phase: 'steady', delaySec: 0, gen }
                : slot,
            ),
          );
        }, (effectiveMode === 'reduced' ? 140 : ENTER_SLIDE_SETTLE_CAP_MS) + maxStaggerMs);
      }, schedule.enterDelayMs);
    }
  }, [
    browserRuntime,
    clearAllTimers,
    deferred,
    displayKey,
    effectiveMode,
    embedded,
    gridContainerRef,
    overlayCompact,
    scheduleTimer,
    slotGapPx,
    stackRootRef,
    visible,
  ]);

  // 首帧精确测高：对尚未测高的 entering-reserve 槽读取内层块级卡片自然高度（<= 0 直接降级 steady 防 0px 卡死，P1-3）
  const unmeasuredEnteringKey = slots
    .filter((slot) => slot.phase === 'entering-reserve' && slot.targetHeightPx === undefined)
    .map((slot) => `${slot.id}:${slot.gen}`)
    .join(',');

  useIsomorphicLayoutEffect(() => {
    if (!unmeasuredEnteringKey) return;
    const measurements = new Map<BoardCardId, number>();
    for (const slot of slotsRef.current) {
      if (slot.phase !== 'entering-reserve' || slot.targetHeightPx !== undefined) continue;
      const el = slotElementsRef.current.get(slot.id);
      measurements.set(slot.id, measureInnerCardHeight(el));
    }
    if (measurements.size === 0) return;

    setSlots((prev) => {
      let changed = false;
      const next = prev.map((slot) => {
        if (slot.phase !== 'entering-reserve' || slot.targetHeightPx !== undefined) return slot;
        const measured = measurements.get(slot.id) ?? 0;
        changed = true;
        if (measured <= 0) {
          // 无布局环境（如 Node / JSDOM 单测）立即释放高度锁，避免永久卡在 0px
          return { id: slot.id, phase: 'steady' as const, delaySec: 0, gen: slot.gen };
        }
        return { ...slot, targetHeightPx: measured };
      });
      return changed ? next : prev;
    });
  }, [unmeasuredEnteringKey]);

  // 单列插槽高度与顶距弹簧驱动（exiting-collapse 收缝 ∥ entering-reserve 撑开 ∥ 快速连切原地救活，steady 自动归零内联样式）
  useIsomorphicLayoutEffect(() => {
    const panelTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_PANEL, {
      isWindowVisible,
    });
    const liveIds = new Set<BoardCardId>(slots.map((slot) => slot.id));
    for (const activeId of Array.from(slotHeightAnimsRef.current.keys())) {
      if (!liveIds.has(activeId)) {
        stopSlotHeightAnim(activeId, true);
      }
    }

    for (const slot of slots) {
      const el = slotElementsRef.current.get(slot.id);
      if (!el) continue;

      if (slot.bentoMode || effectiveMode === 'off') {
        stopSlotHeightAnim(slot.id, true);
        continue;
      }

      if (slot.phase === 'exiting-slide') {
        stopSlotHeightAnim(slot.id, false);
        el.dataset.boardSlotAnim = 'lock';
        el.style.height = `${slot.lockedHeightPx ?? 0}px`;
        el.style.marginTop = `${slot.lockedMarginTopPx ?? slotGapPx}px`;
        el.style.overflow = 'visible';
        continue;
      }

      if (slot.phase === 'exiting-collapse') {
        const existing = slotHeightAnimsRef.current.get(slot.id);
        if (existing?.kind === 'collapse' && existing.gen === slot.gen) {
          continue;
        }
        const wasCollapsing = el.dataset.boardSlotAnim === 'collapse';
        const liveH =
          typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect().height : 0;
        const startH = wasCollapsing && liveH > 0 ? liveH : (slot.lockedHeightPx ?? liveH);
        const liveMt =
          typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? parseFloat(window.getComputedStyle(el).marginTop)
            : Number.NaN;
        const startMt =
          wasCollapsing && Number.isFinite(liveMt) && liveMt >= 0
            ? liveMt
            : (slot.lockedMarginTopPx ?? slotGapPx);
        stopSlotHeightAnim(slot.id, false);
        el.dataset.boardSlotAnim = 'collapse';
        el.style.overflow = 'hidden';
        try {
          const controls = animate(
            el,
            { height: [startH, 0], marginTop: [startMt, 0] },
            panelTransition as never,
          ) as unknown as SlotHeightControls;
          slotHeightAnimsRef.current.set(slot.id, {
            kind: 'collapse',
            gen: slot.gen,
            controls,
          });
          if (typeof controls?.then === 'function') {
            controls.then(
              () => {
                // markExitCollapsed 内部已严格核对 phase === 'exiting-collapse' && target.gen === slot.gen，
                // 跨 gen 续播旧收缝槽可安全卸载而不误删已被救活的稳态槽（P1-1）。
                markExitCollapsed(slot.id, slot.gen);
              },
              () => {
                // 被打断或救活时静默忽略
              },
            );
          }
        } catch {
          markExitCollapsed(slot.id, slot.gen);
        }
        continue;
      }

      if (slot.phase === 'entering-reserve' && !slot.reserveExpanding) {
        stopSlotHeightAnim(slot.id, false);
        el.dataset.boardSlotAnim = 'reserve';
        el.style.height = '0px';
        el.style.marginTop = '0px';
        el.style.overflow = 'hidden';
        continue;
      }

      if (
        (slot.phase === 'entering-reserve' && slot.reserveExpanding) ||
        slot.phase === 'entering-slide'
      ) {
        const targetH = slot.targetHeightPx;
        if (targetH === undefined || targetH <= 0) {
          if (!el.dataset.boardSlotAnim) {
            el.dataset.boardSlotAnim = 'reserve';
            el.style.height = '0px';
            el.style.marginTop = '0px';
            el.style.overflow = 'hidden';
          }
          continue;
        }
        const existing = slotHeightAnimsRef.current.get(slot.id);
        const nextOverflow = slot.phase === 'entering-slide' ? 'visible' : 'hidden';
        if (
          existing?.kind === 'expand' &&
          existing.gen === slot.gen &&
          existing.targetHeight === targetH
        ) {
          // Beat 2（entering-slide）切回 overflow: visible，防止右缘走廊与末尾追加卡片下半部被硬裁（P1-3）。
          el.style.overflow = nextOverflow;
          continue;
        }
        const wasExpanding = existing?.kind === 'expand';
        const startH = wasExpanding ? el.getBoundingClientRect().height : 0;
        const startMt = wasExpanding
          ? parseFloat(window.getComputedStyle(el).marginTop) || 0
          : 0;
        stopSlotHeightAnim(slot.id, false);
        el.dataset.boardSlotAnim = 'expand';
        el.style.overflow = nextOverflow;
        try {
          const controls = animate(
            el,
            { height: [startH, targetH], marginTop: [startMt, slot.targetMarginTopPx ?? slotGapPx] },
            panelTransition as never,
          ) as unknown as SlotHeightControls;
          slotHeightAnimsRef.current.set(slot.id, {
            kind: 'expand',
            gen: slot.gen,
            targetHeight: targetH,
            controls,
          });
        } catch {
          clearSlotInlineGeometry(el);
        }
        continue;
      }

      // steady：检测是否由退场/占位状态被快速连切原地救活，若是则平滑回弹恢复自然高度后再清空内联样式
      const animTag = el.dataset.boardSlotAnim;
      if (!animTag) continue;

      if (animTag === 'collapse' || animTag === 'reserve') {
        const currentH =
          typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect().height : 0;
        const currentMt =
          typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? parseFloat(window.getComputedStyle(el).marginTop) || 0
            : 0;
        const naturalH = measureInnerCardHeight(el);
        stopSlotHeightAnim(slot.id, false);

        if (naturalH > 0 && Math.abs(naturalH - currentH) >= 2) {
          el.dataset.boardSlotAnim = 'revive';
          el.style.overflow = 'hidden';
          try {
            const controls = animate(
              el,
              { height: [currentH, naturalH], marginTop: [currentMt, slotGapPx] },
              panelTransition as never,
            ) as unknown as SlotHeightControls;
            slotHeightAnimsRef.current.set(slot.id, {
              kind: 'revive',
              gen: slot.gen,
              targetHeight: naturalH,
              controls,
            });
            if (typeof controls?.then === 'function') {
              controls.then(
                () => {
                  const cur = slotHeightAnimsRef.current.get(slot.id);
                  if (cur?.kind === 'revive' && cur.gen === slot.gen) {
                    stopSlotHeightAnim(slot.id, true);
                  }
                },
                () => {
                  // 被新切换打断时交给新阶段接管
                },
              );
            }
          } catch {
            clearSlotInlineGeometry(el);
          }
          continue;
        }
      }

      stopSlotHeightAnim(slot.id, true);
    }
  }, [slots, effectiveMode, isWindowVisible, markExitCollapsed, slotGapPx, stopSlotHeightAnim]);

  // Bento 2D 网格保留卡 WAAPI FLIP 挪格
  useIsomorphicLayoutEffect(() => {
    const firstRects = pendingBentoFlipRef.current;
    if (!firstRects) return;
    pendingBentoFlipRef.current = null;
    if (effectiveMode === 'off') return;
    const duration = effectiveMode === 'reduced' ? 110 : 260;

    for (const [id, first] of firstRects.entries()) {
      const el = slotElementsRef.current.get(id);
      if (!el || typeof el.getBoundingClientRect !== 'function' || typeof el.animate !== 'function') {
        continue;
      }
      const last = el.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate(
        [
          { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration, easing: `cubic-bezier(${EASE_PANEL.join(',')})` },
      );
    }
  }, [slots, effectiveMode]);

  // 布局提交阶段同步刷新活跃模块最近快照缓存，供下次退场首帧零空窗冻结保活（P0-1）
  useIsomorphicLayoutEffect(() => {
    if (deferred) return;
    const nextCache: Partial<Record<BoardCardId, TSnapshot>> = { ...prevSnapshotByCardRef.current };
    for (const id of displayIds) {
      if (snapshotByCard[id] !== undefined) {
        nextCache[id] = snapshotByCard[id];
      }
    }
    prevSnapshotByCardRef.current = nextCache;
  }, [deferred, displayKey, snapshotByCard]);

  // 为即将退场但 useLayoutEffect 尚未切换 phase 的首帧槽同步补齐上一帧冻结快照，
  // 防止首轮 Render 提前返回 null 卸载真实 DOM 导致测高归零跳过退场动画（P0-1）。
  const hydratedSlots = useMemo<readonly BoardDiffSlot<TSnapshot>[]>(() => {
    let changed = false;
    const next = slots.map((slot) => {
      if (snapshotByCard[slot.id] !== undefined || slot.frozenSnapshot !== undefined) {
        return slot;
      }
      const fallback = prevSnapshotByCardRef.current[slot.id];
      if (fallback === undefined) return slot;
      changed = true;
      return { ...slot, frozenSnapshot: fallback };
    });
    return changed ? next : slots;
  }, [slots, snapshotByCard]);

  return {
    slots: hydratedSlots,
    registerSlotElement,
    markExitCollapsed,
    markEnterSettled,
  };
}

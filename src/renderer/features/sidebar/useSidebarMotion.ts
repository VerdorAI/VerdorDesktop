/**
 * `[Renderer]` 侧边栏会话卡片动效编排模块（状态竖线淡出衔接、选中滑板丝绒移位、卡片迁移轻量化 FLIP）。
 *
 * @remarks
 * 严格遵循 `spec/0008`、`spec/0020`（唯一弹簧真源，禁止硬编码 `stiffness` / `damping`）与虚拟化几何单一真源约束：
 * - **布局几何单一真源**：拍平虚拟列表场景直接消费 `flatLayout` 产出的全量业务坐标快照（按复合键索引），
 *   彻底区分「业务重排」与「虚拟滚动挂载」，不再将滚入视窗的老会话误判为 `enter`，且跳过禁用/离屏/滚动期全部 DOM 测量；
 * - **永不压暗整行、绝不偏离组头**：彻底移除组头独立 FLIP `transform`（消除组头叠压上一卡片的错位）与整行从 `opacity: 0`
 *   起步的 `enter` / `reduced` 淡入（保证新建与迁移会话全程 100% 清晰可读）；
 * - **Motion 14.14.0 中断安全回收**：结合元素级代次令牌与同帧 `requestAnimationFrame` 后置清理守卫，
 *   防止 `ctrl.stop()` 经 `MotionValueState.flush()` 在下一帧把中途采样值写回 DOM 造成半透明或位移永久残留；
 * - **完整无障碍与节能降级**：`'reduced'` / `'off'` 档或窗口离屏不执行卡片位移，选中滑板按档位平滑退化。
 */

import * as React from 'react';
import { animate } from 'motion/react';
import type { StatusSpineTone } from '@/components/ui/status-badge';
import {
  EASE_OUT_EXPO,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DOCK,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
  type ResolvedMotionMode,
} from '@/lib/motion';
import type { SidebarSessionIndicator } from '@/stores/ui.store';
import type { SidebarSectionId, SidebarStatusSection } from './projectTreeHelpers';

// ==============================
// 导出纯分类算法与状态竖线淡出辅助
// ==============================

/** 单条侧栏会话卡片的几何位置与分组快照。 */
export interface SidebarCardLayoutSnapshot {
  /** 会话唯一标识（虚拟模式优先传入 `${nodeId}::${sessionId}` 复合键，兼容旧调用传裸 `sessionId`）。 */
  readonly sessionId: string;
  /** 所属分组 ID（状态分组或虚拟工作区分组）。 */
  readonly sectionId: SidebarSectionId;
  /** 在所属分组内的 0-based 下标。 */
  readonly index: number;
  /** 相对列表内容容器顶部的垂直像素偏移。 */
  readonly top: number;
}

/** 单条侧栏分组头（含其上方可选跨语义域分隔线 `hr`）的几何位置快照。 */
export interface SidebarHeaderLayoutSnapshot {
  /** 分组唯一标识。 */
  readonly sectionId: SidebarSectionId;
  /** 分组标题行顶边相对列表内容容器的垂直偏移（`row.top + row.paddingTopPx`，与下方卡片保持 0px 同频位移）。 */
  readonly headerTop: number;
  /** 分组头槽位总高度（像素，供可视区裁剪）。 */
  readonly height: number;
  /** 当前帧该分组头上方是否携带跨语义域隔离细线 `hr`。 */
  readonly hasLeadingDivider: boolean;
}

/** 一次布局更新中单条会话卡片的物理动效角色。 */
export type SidebarCardMotionRole = 'lifted-move' | 'queue-shift' | 'enter' | 'static';

/** 单条会话卡片计算出的 FLIP 动效指令。 */
export interface SidebarCardMotionPlan {
  readonly sessionId: string;
  readonly role: SidebarCardMotionRole;
  /** 从上一帧视觉位置到当前新布局位置的垂直偏移（`prevTop - nextTop`）。 */
  readonly deltaY: number;
}

/** 卡片位移动画过滤阈值（像素），吸收亚像素抖动。 */
const MOTION_EPSILON_PX = 1;
/** 主角卡片延迟微错拍（秒），让排队兄弟先一步下移拉开空位。 */
const LIFTED_CARD_DELAY_SEC = 0.035;
/** 抽出卡片水平轻抽距离（像素，完整落于 `px-2.5` 侧栏留白内防裁剪）。 */
const LIFTED_CARD_PULL_X_PX = 5;
/** 抽出卡片轻微提浮缩放比例。 */
const LIFTED_CARD_SCALE = 1.024;
/** 兜底回收定时器时长（毫秒），覆盖物理弹簧自然收敛，防异常情况下遗留内联样式。 */
const CLEANUP_FALLBACK_MS = 900;
/** 单次重排允许同时播放位移的卡片上限（超出说明发生大跨度剧变，直接收敛避免掉帧）。 */
const MAX_SIMULTANEOUS_SHIFT_ROWS = 18;

/** 将侧栏互斥状态指示器映射为对应的 {@link StatusSpineTone} 色阶。 */
export function indicatorToSpineTone(indicator: SidebarSessionIndicator): StatusSpineTone {
  switch (indicator) {
    case 'approval_needed':
      return 'amber';
    case 'failed':
      return 'destructive';
    case 'running':
      return 'primary';
    case 'unread':
      return 'done';
    default:
      return 'none';
  }
}

/**
 * 计算会话从上一帧状态指示器切换至当前帧时，是否需要跨组衔接竖线淡出动画。
 *
 * @returns 当由有色状态转为 `'idle'` 时返回上一帧的语义色阶；其余返回 `null`。
 */
export function resolveSpineFadeTone(
  prevIndicator: SidebarSessionIndicator | undefined,
  nextIndicator: SidebarSessionIndicator,
): StatusSpineTone | null {
  if (nextIndicator !== 'idle' || !prevIndicator || prevIndicator === 'idle') {
    return null;
  }
  const tone = indicatorToSpineTone(prevIndicator);
  return tone === 'none' ? null : tone;
}

/**
 * 对比前后两帧侧栏卡片快照，精准识别「被抽出插队的主角卡片」「排队让位的兄弟卡片」与「新插入卡片」。
 *
 * @remarks
 * - **跨分组迁移**（`prev.sectionId !== next.sectionId`）：一律判定为 `'lifted-move'`；
 * - **同分组内重排**：若同组内存在位移方向与多数卡片相反、或跃迁跨度 `|deltaIndex| > 1` 的卡片，
 *   将该主动跳位卡判定为 `'lifted-move'`，其余顺移卡片判定为 `'queue-shift'`；
 *   若恰好两张相邻卡片互换位置，将上升至前位的卡片判定为 `'lifted-move'`，让位下移的卡片判定为 `'queue-shift'`；
 * - **仅因上方增删卡片导致整体上下平移**：均判定为 `'queue-shift'`。
 */
export function classifySidebarCardMoves(
  prevSnapshots: ReadonlyMap<string, SidebarCardLayoutSnapshot>,
  nextSnapshots: readonly SidebarCardLayoutSnapshot[],
): readonly SidebarCardMotionPlan[] {
  if (prevSnapshots.size === 0 || nextSnapshots.length === 0) {
    return [];
  }

  // 先识别同分组内发生组内名次变化的条目，以便区分主动跳位卡与被动让位卡
  const sameSectionReorderedByGroup = new Map<
    SidebarSectionId,
    Array<{ readonly sessionId: string; readonly deltaIndex: number; readonly deltaY: number }>
  >();

  for (const next of nextSnapshots) {
    const prev = prevSnapshots.get(next.sessionId);
    if (!prev || prev.sectionId !== next.sectionId) continue;
    const deltaIndex = next.index - prev.index;
    const deltaY = prev.top - next.top;
    if (deltaIndex !== 0 && Math.abs(deltaY) >= MOTION_EPSILON_PX) {
      const list = sameSectionReorderedByGroup.get(next.sectionId) ?? [];
      list.push({ sessionId: next.sessionId, deltaIndex, deltaY });
      sameSectionReorderedByGroup.set(next.sectionId, list);
    }
  }

  const sameSectionLiftedIds = new Set<string>();
  for (const entries of sameSectionReorderedByGroup.values()) {
    if (entries.length === 0) continue;
    const upEntries = entries.filter((e) => e.deltaIndex < 0);
    const downEntries = entries.filter((e) => e.deltaIndex > 0);
    if (upEntries.length === 0 || downEntries.length === 0) {
      continue;
    }
    if (upEntries.length <= downEntries.length) {
      for (const e of upEntries) sameSectionLiftedIds.add(e.sessionId);
    } else {
      for (const e of downEntries) sameSectionLiftedIds.add(e.sessionId);
    }
  }

  const plans: SidebarCardMotionPlan[] = [];
  for (const next of nextSnapshots) {
    const prev = prevSnapshots.get(next.sessionId);
    if (!prev) {
      plans.push({ sessionId: next.sessionId, role: 'enter', deltaY: 0 });
      continue;
    }
    const deltaY = prev.top - next.top;
    if (Math.abs(deltaY) < MOTION_EPSILON_PX) {
      plans.push({ sessionId: next.sessionId, role: 'static', deltaY: 0 });
      continue;
    }
    const isCrossSection = prev.sectionId !== next.sectionId;
    if (isCrossSection || sameSectionLiftedIds.has(next.sessionId)) {
      plans.push({ sessionId: next.sessionId, role: 'lifted-move', deltaY });
    } else {
      plans.push({ sessionId: next.sessionId, role: 'queue-shift', deltaY });
    }
  }

  return plans;
}

// ==============================
// 导出侧栏动效编排 Hooks
// ==============================

interface MotionControlHandle {
  readonly stop: () => void;
  readonly cancel?: () => void;
}

interface ActiveAnimationRecord {
  readonly stop: () => void;
  readonly cleanup: () => void;
}

/** {@link useSidebarCardChoreography} 输入配置。 */
export interface UseSidebarCardChoreographyOptions {
  /** 侧栏列表内容相对定位容器 Ref。 */
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  /** 当前渲染的侧栏状态分组列表。 */
  readonly sections: readonly SidebarStatusSection[];
  /** 折叠分组映射。 */
  readonly collapsedGroups: Readonly<Partial<Record<SidebarSectionId, boolean>>>;
  /** 切节点/搜索/筛选等上下文切换重置键（变更时静默重建坐标基线，不触发重排飞动）。 */
  readonly resetKey: string;
  /** 解析后的动效档位。 */
  readonly resolvedMotionMode: ResolvedMotionMode;
  /** 窗口是否可见。 */
  readonly isWindowVisible: boolean;
  /** 是否禁用重排动画（如侧栏拖拽调宽期）。 */
  readonly disabled: boolean;
  /** 当发生真实重排动画前触发（用于暂时收起悬停滑板避免视觉错位）。 */
  readonly onWillAnimate?: () => void;
  /**
   * 可选：由拍平虚拟列表预计算的全量业务卡片坐标快照（按复合键标识）；
   * 传入时直接以纯数据计算 `deltaY`（零 `getBoundingClientRect` 全量遍历），并彻底隔离虚拟窗口滚动挂载。
   */
  readonly virtualCards?: readonly SidebarCardLayoutSnapshot[];
  /**
   * 可选：由拍平虚拟列表预计算的分组头（含上方 `hr` 分隔线）纯数据坐标快照；
   * 传入时与下方卡片沿同一 `SPRING_VELVET_CARD` 同步挤压推移，并在新出现跨语义域 `hr` 时轻柔渐显展开。
   */
  readonly virtualHeaders?: readonly SidebarHeaderLayoutSnapshot[];
  /** 可选：与 `virtualCards` 配套的预计算布局排序指纹（避免在 Hook 内重复遍历拼串）。 */
  readonly layoutOrderKey?: string;
  /** 可选：滚动容器 Ref，用于在虚拟模式下仅对当前视窗可见范围内的卡片播位移（跳过远距编辑/焦点保活行）。 */
  readonly scrollElementRef?: React.RefObject<HTMLDivElement | null>;
  /** 可选：当前是否正在滚动中（滚动期间跳过业务重排动画，保证 120Hz 零干扰）。 */
  readonly isScrollingRef?: React.RefObject<boolean>;
  /** 可选：当前正在执行侧栏拖拽重排时的源行键（跳过源占位行本身并让兄弟行平滑走 `queue-shift` 让位）。 */
  readonly dragSourceKey?: string | null;
  /** 可选：当前正在拖拽排序的工作区分组 ID（跳过该源分组头本身，仅让兄弟分组头平滑让位）。 */
  readonly dragSourceSectionId?: SidebarSectionId | null;
  /** 可选：当前是否处于侧栏内部拖拽排序期间（统一采用纯垂直 `queue-shift` 避免兄弟卡意外抽出提浮）。 */
  readonly isDragReordering?: boolean;
}

/** {@link useSidebarCardChoreography} 返回的状态与供选中滑板协同的引用。 */
export interface SidebarCardChoreographyResult {
  /** 最近一次布局中处于 `'lifted-move'` 主角迁移态的会话标识集合（供选中滑板同步错拍）。 */
  readonly lastLiftedIdsRef: React.RefObject<ReadonlySet<string>>;
  /** 最近一次布局是否发生过真实卡片位移。 */
  readonly lastHadLayoutMotionRef: React.RefObject<boolean>;
}

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function cancelDirectElementWaapi(el: HTMLElement): void {
  if (typeof el.getAnimations !== 'function') return;
  try {
    for (const anim of el.getAnimations()) {
      anim.cancel();
    }
  } catch {
    // 忽略旧环境或已卸载节点上的 getAnimations 异常
  }
}

function clearRowMotionInlineStyles(el: HTMLElement, virtualSlotEl: HTMLElement | null): void {
  if (virtualSlotEl) {
    virtualSlotEl.style.zIndex = '';
  }
  el.classList.remove('verdor-sidebar-card-lifted');
  delete el.dataset.cardMoving;
  el.style.transform = '';
  el.style.transformOrigin = '';
  el.style.opacity = '';
  el.style.willChange = '';
}

function stopMotionControl(ctrl: MotionControlHandle | null): void {
  if (!ctrl) return;
  try {
    // 优先 cancel() 避免 Motion 14.14.0 NativeAnimationExtended.stop() 采样中途值并向下一帧回写；
    // 若句柄无 cancel（如旧版本或单测桩）则回退 stop()，并由同帧 FIFO rAF 兜底清零。
    if (typeof ctrl.cancel === 'function') {
      ctrl.cancel();
    } else {
      ctrl.stop();
    }
  } catch {
    // 忽略测试桩或已停止句柄异常
  }
}

/**
 * `[Renderer]` 侧栏会话卡片「抽出 → 队列让位 → 塞入」轻量化数据驱动 FLIP 编排器。
 */
export function useSidebarCardChoreography({
  containerRef,
  sections,
  collapsedGroups,
  resetKey,
  resolvedMotionMode,
  isWindowVisible,
  disabled,
  onWillAnimate,
  virtualCards,
  virtualHeaders,
  layoutOrderKey: externalLayoutOrderKey,
  scrollElementRef,
  isScrollingRef,
  dragSourceKey = null,
  dragSourceSectionId = null,
  isDragReordering = false,
}: UseSidebarCardChoreographyOptions): SidebarCardChoreographyResult {
  const prevCardsRef = React.useRef<Map<string, SidebarCardLayoutSnapshot>>(new Map());
  const prevHeadersRef = React.useRef<Map<SidebarSectionId, SidebarHeaderLayoutSnapshot>>(
    new Map(),
  );
  const prevResetKeyRef = React.useRef<string | null>(null);
  const activeAnimationsRef = React.useRef<Map<HTMLElement, ActiveAnimationRecord>>(new Map());
  const elementGenRef = React.useRef<WeakMap<HTMLElement, number>>(new WeakMap());
  const pendingCleanupRafsRef = React.useRef<Map<HTMLElement, number>>(new Map());
  const pendingOpacityRafsRef = React.useRef<Map<HTMLElement, number>>(new Map());
  const lastLiftedIdsRef = React.useRef<ReadonlySet<string>>(new Set());
  const lastHadLayoutMotionRef = React.useRef(false);

  const bumpElementGen = React.useCallback((el: HTMLElement): number => {
    const existingRaf = pendingCleanupRafsRef.current.get(el);
    if (existingRaf !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(existingRaf);
      pendingCleanupRafsRef.current.delete(el);
    }
    const nextGen = (elementGenRef.current.get(el) ?? 0) + 1;
    elementGenRef.current.set(el, nextGen);
    return nextGen;
  }, []);

  // Motion 14.14.0 在 stop() 中可能向下一帧 frame.render 调度 MotionValueState.flush()；
  // 通过 FIFO 排在其后的同帧 rAF 再次校验代次并清零内联样式，且为 opacity 维护独立不取消守卫
  // （即便同帧立刻启动新的纯位移 lifted-move 动画，也不允许残留半透明，P0-01）。
  const schedulePostFrameStyleClear = React.useCallback(
    (el: HTMLElement, virtualSlotEl: HTMLElement | null, expectedGen: number) => {
      if (typeof requestAnimationFrame !== 'function') return;
      const existingRaf = pendingCleanupRafsRef.current.get(el);
      if (existingRaf !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(existingRaf);
      }
      const rafId = requestAnimationFrame(() => {
        pendingCleanupRafsRef.current.delete(el);
        if (elementGenRef.current.get(el) !== expectedGen) return;
        cancelDirectElementWaapi(el);
        clearRowMotionInlineStyles(el, virtualSlotEl);
      });
      pendingCleanupRafsRef.current.set(el, rafId);

      const existingOpacityRaf = pendingOpacityRafsRef.current.get(el);
      if (existingOpacityRaf !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(existingOpacityRaf);
      }
      const opacityRafId = requestAnimationFrame(() => {
        pendingOpacityRafsRef.current.delete(el);
        if (el.style.opacity) {
          el.style.opacity = '';
        }
      });
      pendingOpacityRafsRef.current.set(el, opacityRafId);
    },
    [],
  );

  const stopAllAnimations = React.useCallback(() => {
    for (const record of activeAnimationsRef.current.values()) {
      record.stop();
      record.cleanup();
    }
    activeAnimationsRef.current.clear();
  }, []);

  React.useEffect(
    () => () => {
      stopAllAnimations();
      if (typeof cancelAnimationFrame === 'function') {
        for (const rafId of pendingCleanupRafsRef.current.values()) {
          cancelAnimationFrame(rafId);
        }
        for (const rafId of pendingOpacityRafsRef.current.values()) {
          cancelAnimationFrame(rafId);
        }
      }
      pendingCleanupRafsRef.current.clear();
      pendingOpacityRafsRef.current.clear();
    },
    [stopAllAnimations],
  );

  // 优先复用上游拍平阶段已产出的布局排序指纹，未传时才在 Hook 内派生（兼容历史调用与单测）。
  const layoutOrderKey = React.useMemo(() => {
    if (externalLayoutOrderKey !== undefined) {
      return externalLayoutOrderKey;
    }
    const parts: string[] = [];
    for (const sec of sections) {
      if (collapsedGroups[sec.id]) {
        parts.push(`${sec.id}:collapsed`);
        continue;
      }
      const ids = sec.items.map((it) => it.scopedKey || it.session.sessionId).join(',');
      parts.push(`${sec.id}:${ids}`);
    }
    return parts.join('|');
  }, [collapsedGroups, externalLayoutOrderKey, sections]);

  useIsoLayoutEffect(() => {
    const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
    const isReset = prevResetKeyRef.current !== resetKey;
    prevResetKeyRef.current = resetKey;

    const prevCards = prevCardsRef.current;
    const prevHeaders = prevHeadersRef.current;
    const isScrolling = Boolean(isScrollingRef?.current);

    // 路径 A：虚拟列表纯数据模式（唯一几何真源，零无谓 DOM 查询）
    if (virtualCards !== undefined) {
      const nextCardMap = new Map<string, SidebarCardLayoutSnapshot>();
      for (const snap of virtualCards) {
        nextCardMap.set(snap.sessionId, snap);
      }
      const nextHeaderMap = new Map<SidebarSectionId, SidebarHeaderLayoutSnapshot>();
      if (virtualHeaders) {
        for (const hSnap of virtualHeaders) {
          nextHeaderMap.set(hSnap.sectionId, hSnap);
        }
      }

      const hasPrevSnapshot = prevCards.size > 0 || prevHeaders.size > 0;
      const hasNextSnapshot = virtualCards.length > 0 || nextHeaderMap.size > 0;
      const canRunFull =
        !isReset &&
        !disabled &&
        !isScrolling &&
        effectiveMode === 'full' &&
        hasPrevSnapshot &&
        hasNextSnapshot;
      const canRunReducedDivider =
        !isReset &&
        !disabled &&
        !isScrolling &&
        effectiveMode === 'reduced' &&
        prevHeaders.size > 0 &&
        nextHeaderMap.size > 0;

      if (!canRunFull && !canRunReducedDivider) {
        if (activeAnimationsRef.current.size > 0) {
          stopAllAnimations();
        }
        lastLiftedIdsRef.current = new Set();
        lastHadLayoutMotionRef.current = false;
        prevCardsRef.current = nextCardMap;
        prevHeadersRef.current = nextHeaderMap;
        return;
      }

      const container = containerRef.current;
      if (!container) {
        prevCardsRef.current = nextCardMap;
        prevHeadersRef.current = nextHeaderMap;
        return;
      }

      // 先停止在途动画并清零内联样式，避免双写冲突。
      if (activeAnimationsRef.current.size > 0) {
        stopAllAnimations();
      }

      const plans = canRunFull ? classifySidebarCardMoves(prevCards, virtualCards) : [];
      const movablePlans = plans.filter(
        (plan) => plan.role === 'lifted-move' || plan.role === 'queue-shift',
      );

      // 计算分组头同步挤压位移与新出现跨语义域 hr 的轻柔显隐计划（纯数据差值，与下方卡片严格 0px 同频）。
      interface HeaderMotionPlan {
        readonly sectionId: SidebarSectionId;
        readonly deltaY: number;
        readonly revealDivider: boolean;
        readonly headerTop: number;
        readonly height: number;
      }
      const headerPlans: HeaderMotionPlan[] = [];
      if (virtualHeaders && prevHeaders.size > 0) {
        for (const nextH of virtualHeaders) {
          if (dragSourceSectionId && nextH.sectionId === dragSourceSectionId) continue;
          const prevH = prevHeaders.get(nextH.sectionId);
          const deltaY = canRunFull && prevH ? prevH.headerTop - nextH.headerTop : 0;
          const hasShift = Math.abs(deltaY) >= MOTION_EPSILON_PX;
          const revealDivider = nextH.hasLeadingDivider && (!prevH || !prevH.hasLeadingDivider);
          if (hasShift || revealDivider) {
            headerPlans.push({
              sectionId: nextH.sectionId,
              deltaY: hasShift ? deltaY : 0,
              revealDivider,
              headerTop: nextH.headerTop,
              height: nextH.height,
            });
          }
        }
      }

      lastLiftedIdsRef.current = new Set();
      lastHadLayoutMotionRef.current = false;

      if (movablePlans.length === 0 && headerPlans.length === 0) {
        prevCardsRef.current = nextCardMap;
        prevHeadersRef.current = nextHeaderMap;
        return;
      }

      // 仅收集当前真实挂载且处于视窗附近的行与分组头（排除 rangeExtractor 远距保活节点）。
      const scrollEl = scrollElementRef?.current ?? null;
      const viewTop = scrollEl ? scrollEl.scrollTop - 80 : -Infinity;
      const viewBottom =
        scrollEl && scrollEl.clientHeight > 0
          ? scrollEl.scrollTop + scrollEl.clientHeight + 80
          : Infinity;

      const mountedByKey = new Map<string, HTMLElement>();
      if (movablePlans.length > 0) {
        const rowEls = container.querySelectorAll<HTMLElement>(
          '[data-slot="sidebar-session-row"][data-session-id]',
        );
        rowEls.forEach((rowEl) => {
          const rowKey = rowEl.dataset.rowKey;
          const sessionKey = rowEl.dataset.sessionKey || rowEl.dataset.sessionId;
          if (rowKey) mountedByKey.set(rowKey, rowEl);
          if (sessionKey && !mountedByKey.has(sessionKey)) {
            mountedByKey.set(sessionKey, rowEl);
          }
        });
      }

      const mountedHeaderMotionBySection = new Map<SidebarSectionId, HTMLElement>();
      const mountedDividerLineBySection = new Map<SidebarSectionId, HTMLElement>();
      if (headerPlans.length > 0) {
        const sectionEls = container.querySelectorAll<HTMLElement>(
          '[data-slot="sidebar-status-section"][data-status-group]',
        );
        sectionEls.forEach((secEl) => {
          const secId = secEl.dataset.statusGroup as SidebarSectionId | undefined;
          if (!secId) return;
          const motionEl = secEl.querySelector<HTMLElement>('[data-slot="sidebar-section-motion"]');
          if (motionEl) {
            mountedHeaderMotionBySection.set(secId, motionEl);
          }
          const lineEl = secEl.querySelector<HTMLElement>(
            '[data-slot="sidebar-zone-divider-line"]',
          );
          if (lineEl) {
            mountedDividerLineBySection.set(secId, lineEl);
          }
        });
      }

      const visibleMovablePlans = movablePlans.filter((plan) => {
        if (dragSourceKey && plan.sessionId === dragSourceKey) return false;
        if (!mountedByKey.has(plan.sessionId)) return false;
        const snap = nextCardMap.get(plan.sessionId);
        if (!snap) return false;
        return snap.top + 54 >= viewTop && snap.top <= viewBottom;
      });

      const visibleHeaderPlans = headerPlans.filter((plan) => {
        const inView = plan.headerTop + plan.height >= viewTop && plan.headerTop <= viewBottom;
        if (!inView) return false;
        const canShift = plan.deltaY !== 0 && mountedHeaderMotionBySection.has(plan.sectionId);
        const canReveal = plan.revealDivider && mountedDividerLineBySection.has(plan.sectionId);
        return canShift || canReveal;
      });

      if (
        (visibleMovablePlans.length === 0 && visibleHeaderPlans.length === 0) ||
        visibleMovablePlans.length > MAX_SIMULTANEOUS_SHIFT_ROWS
      ) {
        prevCardsRef.current = nextCardMap;
        prevHeadersRef.current = nextHeaderMap;
        return;
      }

      const liftedIds = new Set<string>();
      const shiftTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
        isWindowVisible,
      });
      const liftedDockTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_DOCK, {
        delaySec: LIFTED_CARD_DELAY_SEC,
        isWindowVisible,
      });

      const registerAnimatedEl = (
        el: HTMLElement,
        virtualSlotEl: HTMLElement | null,
        stopFn: () => void,
      ) => {
        const animGen = bumpElementGen(el);
        let cleaned = false;
        const safeCleanup = () => {
          if (cleaned) return;
          cleaned = true;
          const cleanupGen = bumpElementGen(el);
          cancelDirectElementWaapi(el);
          clearRowMotionInlineStyles(el, virtualSlotEl);
          schedulePostFrameStyleClear(el, virtualSlotEl, cleanupGen);
          if (activeAnimationsRef.current.get(el)?.cleanup === safeCleanup) {
            activeAnimationsRef.current.delete(el);
          }
        };
        activeAnimationsRef.current.set(el, {
          stop: () => {
            if (elementGenRef.current.get(el) === animGen) {
              stopFn();
            }
          },
          cleanup: safeCleanup,
        });
        return safeCleanup;
      };

      let anyMotion = false;
      for (const plan of visibleMovablePlans) {
        const el = mountedByKey.get(plan.sessionId);
        if (!el) continue;
        const effectiveRole = isDragReordering ? 'queue-shift' : plan.role;

        if (effectiveRole === 'lifted-move') {
          liftedIds.add(plan.sessionId);
          const rawId = el.dataset.sessionId;
          if (rawId) liftedIds.add(rawId);
          anyMotion = true;

          const virtualSlotEl =
            el.parentElement?.dataset.slot === 'sidebar-virtual-slot'
              ? el.parentElement
              : null;
          if (virtualSlotEl) {
            virtualSlotEl.style.zIndex = '5';
          }
          el.classList.add('verdor-sidebar-card-lifted');
          el.dataset.cardMoving = 'true';
          el.style.opacity = '';
          el.style.willChange = 'transform';
          el.style.transform = `translate3d(0px, ${plan.deltaY}px, 0)`;

          let ctrl: MotionControlHandle | null = null;
          const timer = window.setTimeout(() => {
            stopMotionControl(ctrl);
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(el, virtualSlotEl, () => {
            window.clearTimeout(timer);
            stopMotionControl(ctrl);
          });

          try {
            ctrl = animate(
              el,
              {
                y: [plan.deltaY, 0],
                x: [0, LIFTED_CARD_PULL_X_PX, 0],
                scale: [1, LIFTED_CARD_SCALE, 1],
              },
              {
                ...liftedDockTransition,
                x: {
                  duration: 0.34,
                  times: [0, 0.34, 1],
                  ease: EASE_OUT_EXPO,
                },
                scale: {
                  duration: 0.34,
                  times: [0, 0.34, 1],
                  ease: EASE_OUT_EXPO,
                },
                onComplete: () => {
                  window.clearTimeout(timer);
                  done();
                },
              },
            );
          } catch {
            window.clearTimeout(timer);
            done();
          }
        } else if (effectiveRole === 'queue-shift') {
          anyMotion = true;
          el.style.opacity = '';
          el.style.willChange = 'transform';
          el.style.transform = `translate3d(0px, ${plan.deltaY}px, 0)`;

          let ctrl: MotionControlHandle | null = null;
          const timer = window.setTimeout(() => {
            stopMotionControl(ctrl);
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(el, null, () => {
            window.clearTimeout(timer);
            stopMotionControl(ctrl);
          });

          try {
            ctrl = animate(
              el,
              { y: [plan.deltaY, 0], x: 0, scale: 1 },
              {
                ...shiftTransition,
                onComplete: () => {
                  window.clearTimeout(timer);
                  done();
                },
              },
            );
          } catch {
            window.clearTimeout(timer);
            done();
          }
        }
      }

      // 分组头（含其上方 hr）与下方卡片同源同步弹簧挤压推移，新出现 hr 轻柔渐显展开。
      for (const hPlan of visibleHeaderPlans) {
        if (hPlan.deltaY !== 0) {
          const motionEl = mountedHeaderMotionBySection.get(hPlan.sectionId);
          if (motionEl) {
            anyMotion = true;
            motionEl.style.opacity = '';
            motionEl.style.willChange = 'transform';
            motionEl.style.transform = `translate3d(0px, ${hPlan.deltaY}px, 0)`;

            let ctrl: MotionControlHandle | null = null;
            const timer = window.setTimeout(() => {
              stopMotionControl(ctrl);
              done();
            }, CLEANUP_FALLBACK_MS);
            const done = registerAnimatedEl(motionEl, null, () => {
              window.clearTimeout(timer);
              stopMotionControl(ctrl);
            });

            try {
              ctrl = animate(
                motionEl,
                { y: [hPlan.deltaY, 0] },
                {
                  ...shiftTransition,
                  onComplete: () => {
                    window.clearTimeout(timer);
                    done();
                  },
                },
              );
            } catch {
              window.clearTimeout(timer);
              done();
            }
          }
        }

        if (hPlan.revealDivider) {
          const lineEl = mountedDividerLineBySection.get(hPlan.sectionId);
          if (lineEl) {
            lineEl.style.transformOrigin = 'center';
            lineEl.style.willChange =
              effectiveMode === 'full' ? 'transform, opacity' : 'opacity';

            let ctrl: MotionControlHandle | null = null;
            const timer = window.setTimeout(() => {
              stopMotionControl(ctrl);
              done();
            }, CLEANUP_FALLBACK_MS);
            const done = registerAnimatedEl(lineEl, null, () => {
              window.clearTimeout(timer);
              stopMotionControl(ctrl);
            });

            try {
              ctrl =
                effectiveMode === 'full'
                  ? animate(
                      lineEl,
                      { opacity: [0, 1], scaleX: [0.35, 1] },
                      {
                        duration: 0.22,
                        ease: EASE_OUT_EXPO,
                        onComplete: () => {
                          window.clearTimeout(timer);
                          done();
                        },
                      },
                    )
                  : animate(
                      lineEl,
                      { opacity: [0, 1] },
                      {
                        ...TRANSITION_REDUCED_FADE,
                        onComplete: () => {
                          window.clearTimeout(timer);
                          done();
                        },
                      },
                    );
            } catch {
              window.clearTimeout(timer);
              done();
            }
          }
        }
      }

      lastLiftedIdsRef.current = liftedIds;
      lastHadLayoutMotionRef.current = anyMotion;
      if (anyMotion) {
        onWillAnimate?.();
      }
      prevCardsRef.current = nextCardMap;
      prevHeadersRef.current = nextHeaderMap;
      return;
    }

    // 路径 B：兼容非虚拟化调用与既有单测（跳过禁用/非 full 档的无谓 DOM 测量）
    const container = containerRef.current;
    if (!container) return;

    if (disabled || effectiveMode !== 'full') {
      if (activeAnimationsRef.current.size > 0) {
        stopAllAnimations();
      }
      lastLiftedIdsRef.current = new Set();
      lastHadLayoutMotionRef.current = false;
      if (isReset) {
        prevCardsRef.current = new Map();
      }
      return;
    }

    const containerRectBefore = container.getBoundingClientRect();
    const interruptedTops = new Map<string, number>();
    if (!isReset && activeAnimationsRef.current.size > 0) {
      const rowEls = container.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-session-row"][data-session-id]',
      );
      rowEls.forEach((el) => {
        const sid = el.dataset.sessionKey || el.dataset.sessionId;
        if (sid && activeAnimationsRef.current.has(el)) {
          interruptedTops.set(sid, el.getBoundingClientRect().top - containerRectBefore.top);
        }
      });
    }
    stopAllAnimations();

    const containerRect = container.getBoundingClientRect();
    const rowElementsById = new Map<string, HTMLElement>();
    const nextCards: SidebarCardLayoutSnapshot[] = [];
    const nextCardMap = new Map<string, SidebarCardLayoutSnapshot>();

    const sectionEls = container.querySelectorAll<HTMLElement>(
      '[data-slot="sidebar-status-section"][data-status-group]',
    );
    let foundNestedRows = false;
    sectionEls.forEach((secEl) => {
      const groupId = secEl.dataset.statusGroup as SidebarSectionId | undefined;
      if (!groupId) return;
      const rows = secEl.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-session-row"][data-session-id]',
      );
      if (rows.length > 0) {
        foundNestedRows = true;
      }
      rows.forEach((rowEl, idx) => {
        const sid = rowEl.dataset.rowKey || rowEl.dataset.sessionKey || rowEl.dataset.sessionId;
        if (!sid) return;
        const top = rowEl.getBoundingClientRect().top - containerRect.top;
        const snap: SidebarCardLayoutSnapshot = {
          sessionId: sid,
          sectionId: groupId,
          index: idx,
          top,
        };
        rowElementsById.set(sid, rowEl);
        nextCards.push(snap);
        nextCardMap.set(sid, snap);
      });
    });

    if (!foundNestedRows) {
      const groupCounters = new Map<SidebarSectionId, number>();
      const flatRowEls = container.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-session-row"][data-session-id]',
      );
      flatRowEls.forEach((rowEl) => {
        const sid = rowEl.dataset.rowKey || rowEl.dataset.sessionKey || rowEl.dataset.sessionId;
        const groupId = rowEl.dataset.statusGroup as SidebarSectionId | undefined;
        if (!sid || !groupId) return;
        const parsedIdx =
          rowEl.dataset.sectionIndex !== undefined
            ? Number.parseInt(rowEl.dataset.sectionIndex, 10)
            : Number.NaN;
        const fallbackIdx = groupCounters.get(groupId) ?? 0;
        const index = Number.isFinite(parsedIdx) ? parsedIdx : fallbackIdx;
        groupCounters.set(groupId, fallbackIdx + 1);
        const top = rowEl.getBoundingClientRect().top - containerRect.top;
        const snap: SidebarCardLayoutSnapshot = {
          sessionId: sid,
          sectionId: groupId,
          index,
          top,
        };
        rowElementsById.set(sid, rowEl);
        nextCards.push(snap);
        nextCardMap.set(sid, snap);
      });
    }

    const shouldAnimate = !isReset && prevCards.size > 0 && nextCards.length > 0;
    lastLiftedIdsRef.current = new Set();
    lastHadLayoutMotionRef.current = false;

    if (shouldAnimate) {
      const effectivePrevCards = new Map(prevCards);
      for (const [sid, visualTop] of interruptedTops) {
        const existing = effectivePrevCards.get(sid);
        if (existing) {
          effectivePrevCards.set(sid, { ...existing, top: visualTop });
        }
      }

      const plans = classifySidebarCardMoves(effectivePrevCards, nextCards);
      const liftedIds = new Set<string>();
      let anyMotion = false;

      const shiftTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
        isWindowVisible,
      });
      const liftedDockTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_DOCK, {
        delaySec: LIFTED_CARD_DELAY_SEC,
        isWindowVisible,
      });

      const registerAnimatedEl = (
        el: HTMLElement,
        virtualSlotEl: HTMLElement | null,
        stopFn: () => void,
      ) => {
        const animGen = bumpElementGen(el);
        let cleaned = false;
        const safeCleanup = () => {
          if (cleaned) return;
          cleaned = true;
          const cleanupGen = bumpElementGen(el);
          cancelDirectElementWaapi(el);
          clearRowMotionInlineStyles(el, virtualSlotEl);
          schedulePostFrameStyleClear(el, virtualSlotEl, cleanupGen);
          if (activeAnimationsRef.current.get(el)?.cleanup === safeCleanup) {
            activeAnimationsRef.current.delete(el);
          }
        };
        activeAnimationsRef.current.set(el, {
          stop: () => {
            if (elementGenRef.current.get(el) === animGen) {
              stopFn();
            }
          },
          cleanup: safeCleanup,
        });
        return safeCleanup;
      };

      for (const plan of plans) {
        if (dragSourceKey && plan.sessionId === dragSourceKey) continue;
        const el = rowElementsById.get(plan.sessionId);
        if (!el) continue;
        const effectiveRole = isDragReordering ? 'queue-shift' : plan.role;

        if (effectiveRole === 'lifted-move') {
          liftedIds.add(plan.sessionId);
          const rawId = el.dataset.sessionId;
          if (rawId) liftedIds.add(rawId);
          anyMotion = true;

          const virtualSlotEl =
            el.parentElement?.dataset.slot === 'sidebar-virtual-slot'
              ? el.parentElement
              : null;
          if (virtualSlotEl) {
            virtualSlotEl.style.zIndex = '5';
          }
          el.classList.add('verdor-sidebar-card-lifted');
          el.dataset.cardMoving = 'true';
          el.style.opacity = '';
          el.style.willChange = 'transform';
          el.style.transform = `translate3d(0px, ${plan.deltaY}px, 0)`;

          let ctrl: MotionControlHandle | null = null;
          const timer = window.setTimeout(() => {
            stopMotionControl(ctrl);
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(el, virtualSlotEl, () => {
            window.clearTimeout(timer);
            stopMotionControl(ctrl);
          });

          try {
            ctrl = animate(
              el,
              {
                y: [plan.deltaY, 0],
                x: [0, LIFTED_CARD_PULL_X_PX, 0],
                scale: [1, LIFTED_CARD_SCALE, 1],
              },
              {
                ...liftedDockTransition,
                x: {
                  duration: 0.34,
                  times: [0, 0.34, 1],
                  ease: EASE_OUT_EXPO,
                },
                scale: {
                  duration: 0.34,
                  times: [0, 0.34, 1],
                  ease: EASE_OUT_EXPO,
                },
                onComplete: () => {
                  window.clearTimeout(timer);
                  done();
                },
              },
            );
          } catch {
            window.clearTimeout(timer);
            done();
          }
        } else if (effectiveRole === 'queue-shift') {
          anyMotion = true;
          el.style.opacity = '';
          el.style.willChange = 'transform';
          el.style.transform = `translate3d(0px, ${plan.deltaY}px, 0)`;

          let ctrl: MotionControlHandle | null = null;
          const timer = window.setTimeout(() => {
            stopMotionControl(ctrl);
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(el, null, () => {
            window.clearTimeout(timer);
            stopMotionControl(ctrl);
          });

          try {
            ctrl = animate(
              el,
              { y: [plan.deltaY, 0], x: 0, scale: 1 },
              {
                ...shiftTransition,
                onComplete: () => {
                  window.clearTimeout(timer);
                  done();
                },
              },
            );
          } catch {
            window.clearTimeout(timer);
            done();
          }
        }
      }

      lastLiftedIdsRef.current = liftedIds;
      lastHadLayoutMotionRef.current = anyMotion;
      if (anyMotion) {
        onWillAnimate?.();
      }
    }

    prevCardsRef.current = nextCardMap;
  }, [
    bumpElementGen,
    containerRef,
    disabled,
    dragSourceKey,
    dragSourceSectionId,
    isDragReordering,
    isScrollingRef,
    isWindowVisible,
    layoutOrderKey,
    onWillAnimate,
    resetKey,
    resolvedMotionMode,
    schedulePostFrameStyleClear,
    scrollElementRef,
    stopAllAnimations,
    virtualCards,
    virtualHeaders,
  ]);

  return { lastLiftedIdsRef, lastHadLayoutMotionRef };
}

/** {@link useSidebarActivePlate} 输入配置。 */
export interface UseSidebarActivePlateOptions {
  /** 列表内容相对定位容器 Ref。 */
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  /** 当前选中的活跃会话 ID。 */
  readonly activeSessionId: string | null;
  /** 可选：当前选中的活跃会话复合身份键（`${nodeId}::${sessionId}`），用于多设备精确协同。 */
  readonly activeSessionScopedKey?: string | null;
  /** 当前是否处于行内编辑或归档态（为真时隐藏普通选中底板，由行本身专属态承载）。 */
  readonly suppressPlate: boolean;
  /** 驱动位置重算的布局版本键（如分组条目顺序/折叠/筛选变化）。 */
  readonly layoutSignature: string;
  /** 切节点/搜索/筛选重置键（变更时瞬时落位，绝不跨上下文飞滑）。 */
  readonly resetKey: string;
  /** 解析后的动效档位。 */
  readonly resolvedMotionMode: ResolvedMotionMode;
  /** 窗口是否可见。 */
  readonly isWindowVisible: boolean;
  /** 是否处于侧栏拖拽调宽中（拖拽期间 0ms 贴合，零拖尾）。 */
  readonly isDragging: boolean;
  /** 来自 {@link useSidebarCardChoreography} 的主角迁移 ID 集合，用于同步滑板微错拍。 */
  readonly lastLiftedIdsRef: React.RefObject<ReadonlySet<string>>;
  /**
   * 可选：由拍平虚拟列表预计算的活跃会话精确顶部偏移（px）；传入时 O(1) 定位，
   * 活跃行滚出视口卸载后底板仍精准停靠且滚回即显（`BUG 0189` R1）；未传时回退 DOM 查询兼容既有调用与单测。
   */
  readonly activeItemOffsetTop?: number | null;
  /** 可选：配合 `activeItemOffsetTop` 使用的活跃卡片固定高度（px，默认 `54`）。 */
  readonly activeItemHeight?: number;
}

/** {@link useSidebarActivePlate} 返回句柄。 */
export interface SidebarActivePlateHandle {
  /** 绑定至 `data-slot="sidebar-active-plate"` 的绝对定位底板元素。 */
  readonly plateRef: React.RefObject<HTMLDivElement | null>;
  /** 水合完成并已接管选中高亮底板（客户端首次测量后为 `true`，SSR 首帧保持 `false` 兜底静态样式）。 */
  readonly plateReady: boolean;
}

/**
 * `[Renderer]` 侧边栏选中会话高亮滑板控制器：切会话或卡片重排时沿唯一丝绒弹簧平滑滑移，绝不闪切。
 */
export function useSidebarActivePlate({
  containerRef,
  activeSessionId,
  activeSessionScopedKey,
  suppressPlate,
  layoutSignature,
  resetKey,
  resolvedMotionMode,
  isWindowVisible,
  isDragging,
  lastLiftedIdsRef,
  activeItemOffsetTop,
  activeItemHeight = 54,
}: UseSidebarActivePlateOptions): SidebarActivePlateHandle {
  const plateRef = React.useRef<HTMLDivElement | null>(null);
  const [plateReady, setPlateReady] = React.useState(false);
  const lastGeomRef = React.useRef<{ x: number; y: number; width: number; height: number } | null>(
    null,
  );
  const prevResetKeyRef = React.useRef<string | null>(null);
  const activeCtrlRef = React.useRef<MotionControlHandle | null>(null);
  const plateGenRef = React.useRef(0);
  const platePostRafRef = React.useRef<number | null>(null);

  const cancelPlatePostRaf = React.useCallback(() => {
    if (platePostRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(platePostRafRef.current);
      platePostRafRef.current = null;
    }
  }, []);

  const stopPlateAnim = React.useCallback(() => {
    cancelPlatePostRaf();
    plateGenRef.current += 1;
    stopMotionControl(activeCtrlRef.current);
    activeCtrlRef.current = null;
    if (plateRef.current) {
      cancelDirectElementWaapi(plateRef.current);
    }
  }, [cancelPlatePostRaf]);

  const schedulePlateSettleGuard = React.useCallback(
    (
      plate: HTMLDivElement,
      expectedGen: number,
      target: { readonly transform?: string; readonly opacity: string },
    ) => {
      if (typeof requestAnimationFrame !== 'function') return;
      cancelPlatePostRaf();
      platePostRafRef.current = requestAnimationFrame(() => {
        platePostRafRef.current = null;
        if (plateGenRef.current !== expectedGen || plateRef.current !== plate) return;
        cancelDirectElementWaapi(plate);
        if (target.transform !== undefined) {
          plate.style.transform = target.transform;
        }
        plate.style.opacity = target.opacity;
        plate.style.willChange = '';
      });
    },
    [cancelPlatePostRaf],
  );

  React.useEffect(() => () => stopPlateAnim(), [stopPlateAnim]);

  const syncPlatePosition = React.useCallback(
    (animateMove: boolean) => {
      const container = containerRef.current;
      const plate = plateRef.current;
      if (!container || !plate) return;

      if (!activeSessionId || suppressPlate) {
        stopPlateAnim();
        const gen = plateGenRef.current;
        lastGeomRef.current = null;
        plate.style.opacity = '0';
        plate.style.willChange = '';
        schedulePlateSettleGuard(plate, gen, { opacity: '0' });
        return;
      }

      let nextX = 0;
      let nextY = 0;
      let nextW = 0;
      let nextH = 0;

      if (activeItemOffsetTop !== undefined) {
        if (activeItemOffsetTop === null) {
          stopPlateAnim();
          const gen = plateGenRef.current;
          lastGeomRef.current = null;
          plate.style.opacity = '0';
          plate.style.willChange = '';
          schedulePlateSettleGuard(plate, gen, { opacity: '0' });
          return;
        }
        nextX = 0;
        nextY = activeItemOffsetTop;
        nextW =
          container.clientWidth > 0 ? container.clientWidth : container.getBoundingClientRect().width;
        nextH = activeItemHeight;
      } else {
        let targetBtn: HTMLElement | null = null;
        const candidateRows = container.querySelectorAll<HTMLElement>(
          '[data-slot="sidebar-session-row"][data-session-id]',
        );
        for (const row of candidateRows) {
          if (
            (activeSessionScopedKey && row.dataset.sessionKey === activeSessionScopedKey) ||
            row.dataset.sessionId === activeSessionId
          ) {
            targetBtn = row;
            break;
          }
        }
        if (!targetBtn) {
          stopPlateAnim();
          const gen = plateGenRef.current;
          lastGeomRef.current = null;
          plate.style.opacity = '0';
          plate.style.willChange = '';
          schedulePlateSettleGuard(plate, gen, { opacity: '0' });
          return;
        }

        // 优先使用 offsetTop / offsetLeft（不受目标行正在执行的 FLIP transform 干扰），精准锚定目标卡槽。
        let offsetX = 0;
        let offsetY = 0;
        let cursor: HTMLElement | null = targetBtn;
        while (cursor && cursor !== container) {
          offsetX += cursor.offsetLeft;
          offsetY += cursor.offsetTop;
          cursor = cursor.offsetParent as HTMLElement | null;
        }
        nextX = offsetX;
        nextY = offsetY;
        nextW = targetBtn.offsetWidth;
        nextH = targetBtn.offsetHeight;

        if (cursor !== container || nextW <= 0 || nextH <= 0) {
          const cRect = container.getBoundingClientRect();
          const tRect = targetBtn.getBoundingClientRect();
          nextX = tRect.left - cRect.left;
          nextY = tRect.top - cRect.top;
          nextW = tRect.width;
          nextH = tRect.height;
        }
      }

      if (nextW <= 0 || nextH <= 0) {
        plate.style.opacity = '0';
        return;
      }

      const prevGeom = lastGeomRef.current;
      const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
      const movedEnough =
        Boolean(prevGeom) &&
        (Math.abs(prevGeom!.x - nextX) >= MOTION_EPSILON_PX ||
          Math.abs(prevGeom!.y - nextY) >= MOTION_EPSILON_PX);
      const shouldSpring =
        animateMove && !isDragging && effectiveMode === 'full' && movedEnough;
      const shouldReducedFade =
        animateMove && !isDragging && effectiveMode === 'reduced' && movedEnough;

      plate.style.width = `${nextW}px`;
      plate.style.height = `${nextH}px`;

      const targetTransform = `translate3d(${nextX}px, ${nextY}px, 0)`;

      if (shouldSpring && prevGeom) {
        const cRect = container.getBoundingClientRect();
        const pRect = plate.getBoundingClientRect();
        const startX = pRect.width > 0 ? pRect.left - cRect.left : prevGeom.x;
        const startY = pRect.height > 0 ? pRect.top - cRect.top : prevGeom.y;

        stopPlateAnim();
        const animGen = plateGenRef.current;
        const isFollowingLiftedCard = Boolean(
          (activeSessionScopedKey && lastLiftedIdsRef.current?.has(activeSessionScopedKey)) ||
            (activeSessionId && lastLiftedIdsRef.current?.has(activeSessionId)),
        );
        if (isFollowingLiftedCard) {
          plate.style.transform = targetTransform;
          plate.style.opacity = '0';
          plate.style.willChange = 'opacity';
          try {
            activeCtrlRef.current = animate(
              plate,
              { opacity: [0, 1] },
              {
                delay: LIFTED_CARD_DELAY_SEC + 0.28,
                duration: 0.14,
                ease: EASE_OUT_EXPO,
                onComplete: () => {
                  if (plateGenRef.current !== animGen) return;
                  activeCtrlRef.current = null;
                  plate.style.transform = targetTransform;
                  plate.style.opacity = '1';
                  plate.style.willChange = '';
                },
              },
            );
          } catch {
            plate.style.opacity = '1';
            plate.style.willChange = '';
          }
        } else {
          plate.style.willChange = 'transform, opacity';
          plate.style.opacity = '1';
          const springTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
            isWindowVisible,
          });
          try {
            activeCtrlRef.current = animate(
              plate,
              { x: [startX, nextX], y: [startY, nextY] },
              {
                ...springTransition,
                onComplete: () => {
                  if (plateGenRef.current !== animGen) return;
                  activeCtrlRef.current = null;
                  plate.style.willChange = '';
                  plate.style.transform = targetTransform;
                  plate.style.opacity = '1';
                },
              },
            );
          } catch {
            plate.style.transform = targetTransform;
            plate.style.willChange = '';
          }
        }
      } else if (shouldReducedFade) {
        stopPlateAnim();
        const animGen = plateGenRef.current;
        plate.style.transform = targetTransform;
        try {
          activeCtrlRef.current = animate(
            plate,
            { opacity: [0.35, 1] },
            {
              ...TRANSITION_REDUCED_FADE,
              onComplete: () => {
                if (plateGenRef.current !== animGen) return;
                activeCtrlRef.current = null;
                plate.style.opacity = '1';
              },
            },
          );
        } catch {
          plate.style.opacity = '1';
        }
      } else {
        stopPlateAnim();
        const gen = plateGenRef.current;
        plate.style.transform = targetTransform;
        plate.style.opacity = '1';
        plate.style.willChange = '';
        schedulePlateSettleGuard(plate, gen, { transform: targetTransform, opacity: '1' });
      }

      lastGeomRef.current = { x: nextX, y: nextY, width: nextW, height: nextH };
      setPlateReady((prev) => (prev ? prev : true));
    },
    [
      activeItemHeight,
      activeItemOffsetTop,
      activeSessionId,
      activeSessionScopedKey,
      containerRef,
      isDragging,
      isWindowVisible,
      lastLiftedIdsRef,
      resolvedMotionMode,
      schedulePlateSettleGuard,
      stopPlateAnim,
      suppressPlate,
    ],
  );

  useIsoLayoutEffect(() => {
    const isReset = prevResetKeyRef.current !== resetKey;
    prevResetKeyRef.current = resetKey;
    syncPlatePosition(!isReset);
  }, [layoutSignature, resetKey, syncPlatePosition]);

  // 仅监听容器宽度变化（侧栏调宽/窗口缩放）瞬时贴合；忽略分组增删导致的垂直高度变化，避免掐断在途弹簧滑移。
  const hasLayoutContent = Boolean(layoutSignature);
  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let lastObservedWidth = container.getBoundingClientRect().width;
    const observer = new ResizeObserver((entries) => {
      const nextWidth =
        entries[0]?.contentRect?.width ?? container.getBoundingClientRect().width;
      if (Math.abs(nextWidth - lastObservedWidth) < MOTION_EPSILON_PX) {
        return;
      }
      lastObservedWidth = nextWidth;
      syncPlatePosition(false);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, hasLayoutContent, syncPlatePosition]);

  return { plateRef, plateReady };
}

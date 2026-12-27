/**
 * `[Renderer]` 侧边栏会话卡片动效编排模块（状态竖线淡出衔接、选中滑板丝绒移位、卡片抽出排队 FLIP）。
 *
 * @remarks
 * 严格遵循 `spec/0008`、`spec/0020`（唯一弹簧真源，禁止硬编码 `stiffness` / `damping`）与 `BUG 0167`：
 * - **全命令式 GPU 合成层驱动**：所有位置与选中滑板动画均通过 `motion/react` `animate()` 在
 *   `useLayoutEffect` 中命令式执行，零额外 React 状态重渲染，守住 120Hz 快速交互与长对话流式 0 重渲染底线；
 * - **“抽出卡片 → 排队让位 → 塞入卡槽”三拍物理编排**：
 *   1. 兄弟卡片与分组头 `t = 0` 立即沿 {@link SPRING_VELVET_CARD} 上下顺移让出/补齐空位；
 *   2. 跨组迁移或主动跃迁的主角卡片临时提浮至 `z-[5]`，微微向右抽出 `5px` + 轻抬 `1.024x` + 柔影，
 *      延迟 `35ms` 沿 {@link SPRING_VELVET_DOCK} 稳稳塞入目标卡槽后立刻回收内联样式与合成层；
 *   3. 选中态底板 `sidebar-active-plate` 沿 {@link SPRING_VELVET_CARD} / {@link SPRING_VELVET_DOCK}
 *      丝绒滑向目标会话，切会话、连点打断与跨组跟飞均不断裂；
 * - **完整无障碍与节能降级**：`'reduced'` 档退化为 `<= 120ms` 纯淡入淡出，`'off'` 档或窗口离屏零动画。
 */

import * as React from 'react';
import { animate } from 'motion/react';
import type { StatusSpineTone } from '@/components/ui/status-badge';
import {
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DOCK,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
  type ResolvedMotionMode,
} from '@/lib/motion';
import type { SidebarSessionIndicator } from '@/stores/ui.store';
import type { SidebarStatusGroup, SidebarStatusSection } from './projectTreeHelpers';

// ==============================
// 导出纯分类算法与状态竖线淡出辅助
// ==============================

/** 单条侧栏会话卡片的几何位置与分组快照。 */
export interface SidebarCardLayoutSnapshot {
  /** 会话 ID。 */
  readonly sessionId: string;
  /** 所属状态分组 ID。 */
  readonly sectionId: SidebarStatusGroup;
  /** 在所属分组内的 0-based 下标。 */
  readonly index: number;
  /** 相对列表内容容器顶部的垂直像素偏移。 */
  readonly top: number;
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
    SidebarStatusGroup,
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
      // 单边整体顺移（例如前方新增/移除了卡片）属于排队让位，而非主动抽卡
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
  readonly collapsedGroups: Readonly<Partial<Record<SidebarStatusGroup, boolean>>>;
  /** 切节点/搜索/筛选/分组折叠变更键（变更时静默重建坐标基线，不触发重排飞动）。 */
  readonly resetKey: string;
  /** 解析后的动效档位。 */
  readonly resolvedMotionMode: ResolvedMotionMode;
  /** 窗口是否可见。 */
  readonly isWindowVisible: boolean;
  /** 是否禁用重排动画（如大列表 `content-visibility: auto` 或侧栏拖拽调宽期）。 */
  readonly disabled: boolean;
  /** 当发生真实重排动画前触发（用于暂时收起悬停滑板避免视觉错位）。 */
  readonly onWillAnimate?: () => void;
}

/** {@link useSidebarCardChoreography} 返回的状态与供选中滑板协同的引用。 */
export interface SidebarCardChoreographyResult {
  /** 最近一次布局中处于 `'lifted-move'` 主角迁移态的会话 ID 集合（供选中滑板同步错拍）。 */
  readonly lastLiftedIdsRef: React.RefObject<ReadonlySet<string>>;
  /** 最近一次布局是否发生过真实卡片位移。 */
  readonly lastHadLayoutMotionRef: React.RefObject<boolean>;
}

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * `[Renderer]` 侧栏会话卡片「抽出 → 队列让位 → 塞入」命令式 FLIP 编排器。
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
}: UseSidebarCardChoreographyOptions): SidebarCardChoreographyResult {
  const prevCardsRef = React.useRef<Map<string, SidebarCardLayoutSnapshot>>(new Map());
  const prevSectionsRef = React.useRef<Map<SidebarStatusGroup, number>>(new Map());
  const prevResetKeyRef = React.useRef<string | null>(null);
  const activeAnimationsRef = React.useRef<Map<HTMLElement, ActiveAnimationRecord>>(new Map());
  const lastLiftedIdsRef = React.useRef<ReadonlySet<string>>(new Set());
  const lastHadLayoutMotionRef = React.useRef(false);

  const stopAllAnimations = React.useCallback(() => {
    for (const record of activeAnimationsRef.current.values()) {
      record.stop();
      record.cleanup();
    }
    activeAnimationsRef.current.clear();
  }, []);

  React.useEffect(() => () => stopAllAnimations(), [stopAllAnimations]);

  // 紧凑布局指纹：仅当可见分组/条目顺序变更时触发测量与 FLIP，过滤无关渲染。
  const layoutOrderKey = React.useMemo(() => {
    const parts: string[] = [];
    for (const sec of sections) {
      if (collapsedGroups[sec.id]) {
        parts.push(`${sec.id}:collapsed`);
        continue;
      }
      const ids = sec.items.map((it) => it.session.sessionId).join(',');
      parts.push(`${sec.id}:${ids}`);
    }
    return parts.join('|');
  }, [collapsedGroups, sections]);

  useIsoLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
    const isReset = prevResetKeyRef.current !== resetKey;
    prevResetKeyRef.current = resetKey;

    // 1. 若尚有在途动画，先记录在途节点的当前视觉屏幕坐标，保证连击打断时从半空无缝接力。
    const containerRectBefore = container.getBoundingClientRect();
    const interruptedTops = new Map<string, number>();
    if (!isReset && activeAnimationsRef.current.size > 0) {
      const rowEls = container.querySelectorAll<HTMLElement>('[data-slot="sidebar-session-row"][data-session-id]');
      rowEls.forEach((el) => {
        const sid = el.dataset.sessionId;
        if (sid && activeAnimationsRef.current.has(el)) {
          interruptedTops.set(sid, el.getBoundingClientRect().top - containerRectBefore.top);
        }
      });
    }
    stopAllAnimations();

    // 2. 测量全部静止新布局坐标（已清除所有在途 transform）。
    const containerRect = container.getBoundingClientRect();
    const rowElementsById = new Map<string, HTMLElement>();
    const nextCards: SidebarCardLayoutSnapshot[] = [];
    const nextCardMap = new Map<string, SidebarCardLayoutSnapshot>();
    const nextSectionTops = new Map<SidebarStatusGroup, number>();
    const sectionHeaderEls = new Map<SidebarStatusGroup, HTMLElement>();

    const sectionEls = container.querySelectorAll<HTMLElement>('[data-slot="sidebar-status-section"][data-status-group]');
    let foundNestedRows = false;
    sectionEls.forEach((secEl) => {
      const groupId = secEl.dataset.statusGroup as SidebarStatusGroup | undefined;
      if (!groupId) return;
      const headerEl =
        secEl.querySelector<HTMLElement>('[data-slot="sidebar-section-header"]') ?? secEl;
      nextSectionTops.set(groupId, headerEl.getBoundingClientRect().top - containerRect.top);
      sectionHeaderEls.set(groupId, headerEl);

      const rows = secEl.querySelectorAll<HTMLElement>('[data-slot="sidebar-session-row"][data-session-id]');
      if (rows.length > 0) {
        foundNestedRows = true;
      }
      rows.forEach((rowEl, idx) => {
        const sid = rowEl.dataset.sessionId;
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

    // 拍平虚拟列表模式下，行节点与组头平级挂载在独立虚拟槽位壳内（内层独占 FLIP transform，互不干扰）。
    if (!foundNestedRows) {
      const groupCounters = new Map<SidebarStatusGroup, number>();
      const flatRowEls = container.querySelectorAll<HTMLElement>(
        '[data-slot="sidebar-session-row"][data-session-id]',
      );
      flatRowEls.forEach((rowEl) => {
        const sid = rowEl.dataset.sessionId;
        const groupId = rowEl.dataset.statusGroup as SidebarStatusGroup | undefined;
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

    const prevCards = prevCardsRef.current;
    const prevSections = prevSectionsRef.current;
    const shouldAnimate =
      !isReset &&
      !disabled &&
      effectiveMode !== 'off' &&
      prevCards.size > 0 &&
      nextCards.length > 0;

    lastLiftedIdsRef.current = new Set();
    lastHadLayoutMotionRef.current = false;

    if (shouldAnimate) {
      // 将在途打断节点的真实视觉坐标合并进 prevCards，实现丝滑中断续接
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

      const registerAnimatedEl = (
        el: HTMLElement,
        stopFn: () => void,
        cleanupFn: () => void,
      ) => {
        let cleaned = false;
        const safeCleanup = () => {
          if (cleaned) return;
          cleaned = true;
          cleanupFn();
          if (activeAnimationsRef.current.get(el)?.cleanup === safeCleanup) {
            activeAnimationsRef.current.delete(el);
          }
        };
        activeAnimationsRef.current.set(el, { stop: stopFn, cleanup: safeCleanup });
        return safeCleanup;
      };

      const shiftTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
        isWindowVisible,
      });
      const liftedDockTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_DOCK, {
        delaySec: LIFTED_CARD_DELAY_SEC,
        isWindowVisible,
      });

      for (const plan of plans) {
        const el = rowElementsById.get(plan.sessionId);
        if (!el) continue;

        if (plan.role === 'lifted-move') {
          liftedIds.add(plan.sessionId);
          anyMotion = true;

          if (effectiveMode === 'reduced') {
            el.style.opacity = '0.2';
            let ctrl: { stop: () => void } | null = null;
            const timer = window.setTimeout(() => {
              ctrl?.stop();
              done();
            }, REDUCED_FADE_MAX_MS + 60);
            const done = registerAnimatedEl(
              el,
              () => {
                window.clearTimeout(timer);
                ctrl?.stop();
              },
              () => {
                window.clearTimeout(timer);
                el.style.opacity = '';
              },
            );
            try {
              ctrl = animate(el, { opacity: [0.2, 1] }, {
                ...TRANSITION_REDUCED_FADE,
                onComplete: done,
              });
            } catch {
              done();
            }
            continue;
          }

          // Full 档：「抽出 → 让位 → 塞入」单控制柄物理编排（y 走丝绒停靠弹簧，x/scale 走同步轻抽曲线，零竞态清理）
          const virtualSlotEl =
            el.parentElement?.dataset.slot === 'sidebar-virtual-slot'
              ? el.parentElement
              : null;
          if (virtualSlotEl) {
            virtualSlotEl.style.zIndex = '5';
          }
          el.classList.add('verdor-sidebar-card-lifted');
          el.dataset.cardMoving = 'true';
          el.style.willChange = 'transform';
          el.style.transform = `translate3d(0px, ${plan.deltaY}px, 0)`;

          let ctrl: { stop: () => void } | null = null;
          const timer = window.setTimeout(() => {
            ctrl?.stop();
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(
            el,
            () => {
              window.clearTimeout(timer);
              ctrl?.stop();
            },
            () => {
              window.clearTimeout(timer);
              if (virtualSlotEl) {
                virtualSlotEl.style.zIndex = '';
              }
              el.classList.remove('verdor-sidebar-card-lifted');
              delete el.dataset.cardMoving;
              el.style.transform = '';
              el.style.willChange = '';
            },
          );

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
                onComplete: done,
              },
            );
          } catch {
            done();
          }
        } else if (plan.role === 'queue-shift') {
          anyMotion = true;
          if (effectiveMode === 'reduced') continue;

          el.style.willChange = 'transform';
          el.style.transform = `translate3d(0px, ${plan.deltaY}px, 0)`;

          let ctrl: { stop: () => void } | null = null;
          const timer = window.setTimeout(() => {
            ctrl?.stop();
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(
            el,
            () => {
              window.clearTimeout(timer);
              ctrl?.stop();
            },
            () => {
              window.clearTimeout(timer);
              el.style.transform = '';
              el.style.willChange = '';
            },
          );

          try {
            ctrl = animate(
              el,
              { y: [plan.deltaY, 0], x: 0, scale: 1 },
              {
                ...shiftTransition,
                onComplete: done,
              },
            );
          } catch {
            done();
          }
        } else if (plan.role === 'enter') {
          anyMotion = true;
          el.style.opacity = '0';
          if (effectiveMode === 'full') {
            el.style.willChange = 'transform, opacity';
            el.style.transform = 'translate3d(0px, -10px, 0) scale(0.975)';
          }
          let ctrl: { stop: () => void } | null = null;
          const timer = window.setTimeout(() => {
            ctrl?.stop();
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(
            el,
            () => {
              window.clearTimeout(timer);
              ctrl?.stop();
            },
            () => {
              window.clearTimeout(timer);
              el.style.opacity = '';
              el.style.transform = '';
              el.style.willChange = '';
            },
          );
          try {
            ctrl =
              effectiveMode === 'reduced'
                ? animate(el, { opacity: [0, 1] }, { ...TRANSITION_REDUCED_FADE, onComplete: done })
                : animate(
                    el,
                    { opacity: [0, 1], y: [-10, 0], scale: [0.975, 1] },
                    {
                      ...resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
                        delaySec: 0.03,
                        isWindowVisible,
                      }),
                      onComplete: done,
                    },
                  );
          } catch {
            done();
          }
        }
      }

      // 分组标题头随上下分组变化同步顺滑跟移，杜绝分组标题生硬跳位
      if (effectiveMode === 'full') {
        for (const [groupId, nextTop] of nextSectionTops) {
          const prevTop = prevSections.get(groupId);
          if (prevTop === undefined) continue;
          const deltaY = prevTop - nextTop;
          if (Math.abs(deltaY) < MOTION_EPSILON_PX) continue;
          const headerEl = sectionHeaderEls.get(groupId);
          if (!headerEl) continue;

          anyMotion = true;
          headerEl.style.willChange = 'transform';
          headerEl.style.transform = `translate3d(0px, ${deltaY}px, 0)`;

          let ctrl: { stop: () => void } | null = null;
          const timer = window.setTimeout(() => {
            ctrl?.stop();
            done();
          }, CLEANUP_FALLBACK_MS);
          const done = registerAnimatedEl(
            headerEl,
            () => {
              window.clearTimeout(timer);
              ctrl?.stop();
            },
            () => {
              window.clearTimeout(timer);
              headerEl.style.transform = '';
              headerEl.style.willChange = '';
            },
          );
          try {
            ctrl = animate(
              headerEl,
              { y: [deltaY, 0], x: 0, scale: 1 },
              {
                ...shiftTransition,
                onComplete: done,
              },
            );
          } catch {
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
    prevSectionsRef.current = nextSectionTops;
  }, [
    containerRef,
    disabled,
    isWindowVisible,
    layoutOrderKey,
    onWillAnimate,
    resetKey,
    resolvedMotionMode,
    stopAllAnimations,
  ]);

  return { lastLiftedIdsRef, lastHadLayoutMotionRef };
}

/** {@link useSidebarActivePlate} 输入配置。 */
export interface UseSidebarActivePlateOptions {
  /** 列表内容相对定位容器 Ref。 */
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  /** 当前选中的活跃会话 ID。 */
  readonly activeSessionId: string | null;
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
  const activeCtrlRef = React.useRef<{ stop: () => void } | null>(null);

  const stopPlateAnim = React.useCallback(() => {
    activeCtrlRef.current?.stop();
    activeCtrlRef.current = null;
  }, []);

  React.useEffect(() => () => stopPlateAnim(), [stopPlateAnim]);

  const syncPlatePosition = React.useCallback(
    (animateMove: boolean) => {
      const container = containerRef.current;
      const plate = plateRef.current;
      if (!container || !plate) return;

      if (!activeSessionId || suppressPlate) {
        stopPlateAnim();
        lastGeomRef.current = null;
        plate.style.opacity = '0';
        plate.style.willChange = '';
        return;
      }

      let nextX = 0;
      let nextY = 0;
      let nextW = 0;
      let nextH = 0;

      if (activeItemOffsetTop !== undefined) {
        if (activeItemOffsetTop === null) {
          stopPlateAnim();
          lastGeomRef.current = null;
          plate.style.opacity = '0';
          plate.style.willChange = '';
          return;
        }
        nextX = 0;
        nextY = activeItemOffsetTop;
        nextW = container.clientWidth > 0 ? container.clientWidth : container.getBoundingClientRect().width;
        nextH = activeItemHeight;
      } else {
        let targetBtn: HTMLElement | null = null;
        const candidateRows = container.querySelectorAll<HTMLElement>(
          '[data-slot="sidebar-session-row"][data-session-id]',
        );
        for (const row of candidateRows) {
          if (row.dataset.sessionId === activeSessionId) {
            targetBtn = row;
            break;
          }
        }
        if (!targetBtn) {
          stopPlateAnim();
          lastGeomRef.current = null;
          plate.style.opacity = '0';
          plate.style.willChange = '';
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

        // jsdom 等无 offsetParent 布局环境回退 getBoundingClientRect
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
      const shouldSpring =
        animateMove &&
        Boolean(prevGeom) &&
        !isDragging &&
        effectiveMode === 'full' &&
        (Math.abs(prevGeom!.x - nextX) >= MOTION_EPSILON_PX ||
          Math.abs(prevGeom!.y - nextY) >= MOTION_EPSILON_PX);

      const shouldReducedFade =
        animateMove &&
        Boolean(prevGeom) &&
        !isDragging &&
        effectiveMode === 'reduced' &&
        (Math.abs(prevGeom!.x - nextX) >= MOTION_EPSILON_PX ||
          Math.abs(prevGeom!.y - nextY) >= MOTION_EPSILON_PX);

      plate.style.width = `${nextW}px`;
      plate.style.height = `${nextH}px`;

      if (shouldSpring && prevGeom) {
        // 读取滑板此刻视觉坐标，连点切会话可从半途无缝折弯跟飞
        const cRect = container.getBoundingClientRect();
        const pRect = plate.getBoundingClientRect();
        const startX = pRect.width > 0 ? pRect.left - cRect.left : prevGeom.x;
        const startY = pRect.height > 0 ? pRect.top - cRect.top : prevGeom.y;

        stopPlateAnim();
        const isFollowingLiftedCard = Boolean(
          activeSessionId && lastLiftedIdsRef.current?.has(activeSessionId),
        );
        if (isFollowingLiftedCard) {
          // 主角卡片自身处于提浮迁移态（自带独立表面与阴影）时，隐藏底层滑板并直接落位至目标卡槽，
          // 待卡片临近落槽时柔和显形，彻底杜绝双层底板重影。
          plate.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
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
                  activeCtrlRef.current = null;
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
                  activeCtrlRef.current = null;
                  plate.style.willChange = '';
                  plate.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
                },
              },
            );
          } catch {
            plate.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
            plate.style.willChange = '';
          }
        }
      } else if (shouldReducedFade) {
        stopPlateAnim();
        plate.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
        try {
          activeCtrlRef.current = animate(
            plate,
            { opacity: [0.35, 1] },
            {
              ...TRANSITION_REDUCED_FADE,
              onComplete: () => {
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
        plate.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
        plate.style.opacity = '1';
        plate.style.willChange = '';
      }

      lastGeomRef.current = { x: nextX, y: nextY, width: nextW, height: nextH };
      setPlateReady((prev) => (prev ? prev : true));
    },
    [
      activeItemHeight,
      activeItemOffsetTop,
      activeSessionId,
      containerRef,
      isDragging,
      isWindowVisible,
      lastLiftedIdsRef,
      resolvedMotionMode,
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
  // 依赖 hasLayoutContent 以覆盖空态 -> 首条会话出现时容器重建后的观察器重绑。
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

/**
 * `[Renderer]` 会话进入/切换时间线按视觉顺序依次滑入编排原语（`spec/0008` · `spec/0020`）。
 *
 * @remarks
 * 当目标会话消息就绪后（不再等待右侧面板/悬浮看板），优先接管首帧进入的可见时间线单元
 * （历史已提交块 → 活跃轮次步骤/正文 → 实时状态行/错误卡/回顾框），
 * 严格按自上而下的文档视觉顺序依次做纯合成层（`opacity + translateY`）滑入，
 * 待全部单元落稳回调 `onComplete` 后再由 `conversationEntranceGate` 释放 RightSide 与悬浮看板加载：
 * - **零乱序 / 零抢跑**：先同步置底确定真实可视窗口，再按统一 DOM 顺序编排，彻底杜绝「文本先滑入、时间线步骤后续」的错乱；
 * - **预算与低配机友好**：仅对当前视口内可见单元执行轻量级 `animate()`（不额外挂载成排 `<m.div>` 组件树），
 *   总交错跨度严格封顶于 {@link CHOREO_STAGGER_MAX_SPAN_SEC}（`0.22s`），完成后即时回收所有内联合成样式；
 * - **三档动效合规**：仅 `'full'` 档执行逐块顺序位移滑入；`'reduced'` 由外层执行 `<= 110ms` 纯透明淡入；
 *   `'off'` 或离屏状态 `0ms` 瞬态直出。
 */

import { animate, frame, releaseElement } from 'motion/react';
import {
  CHOREO_STAGGER_ITEM_SEC,
  CHOREO_STAGGER_MAX_SPAN_SEC,
  EASE_OUT_EXPO,
  type ResolvedMotionMode,
} from '@/lib/motion';

// ==============================
// 导出顺序滑入常量与纯计算函数
// ==============================

/** 单条时间线单元顺序滑入时长（毫秒，严格 `<= 240ms`，强减速 `EASE_OUT_EXPO`）。 */
export const TIMELINE_SEQUENTIAL_ENTER_DURATION_MS = 200;

/** 单条时间线单元顺序滑入垂直起始偏移（像素，纯 GPU 合成层 `translateY`）。 */
export const TIMELINE_SEQUENTIAL_ENTER_Y_PX = 10;

/**
 * 整段顺序滑入在 `useDelayedTransitionStage` 中的收敛兜底窗口（毫秒）：
 * 严格大于执行器自身最大安全兜底（`220ms` 错峰 + `200ms` 滑入 + `60ms` 缓冲 = `480ms`），
 * 且小于门禁上限 `650ms`，确保执行器先收敛并清理控制器，杜绝三套时钟倒挂（BUG 0207 · Q-S1）。
 */
export const TIMELINE_SEQUENTIAL_ENTER_CAP_MS = 520;

/** 单次会话切换顺序滑入最多纳入编排的可见单元上限（保护低配机合成层预算）。 */
export const MAX_SEQUENTIAL_ENTRANCE_TARGETS = 18;

/**
 * 计算 `count` 个按视觉从上到下排列单元的严格递增交错延迟（单位：秒）。
 *
 * @remarks
 * - 当单元较少时以 {@link CHOREO_STAGGER_ITEM_SEC}（`0.036s`）均匀递增；
 * - 当单元较多时自动线性压缩步长，既确保每一块都严格晚于前一块滑入，
 *   又将总错峰跨度严格钳制在 {@link CHOREO_STAGGER_MAX_SPAN_SEC}（`0.22s`）以内。
 */
export function computeSequentialEntranceDelaysSec(count: number): readonly number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const stepSec = Math.min(
    CHOREO_STAGGER_ITEM_SEC,
    CHOREO_STAGGER_MAX_SPAN_SEC / (count - 1),
  );
  const delays: number[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    delays[i] = Math.round(i * stepSec * 10000) / 10000;
  }
  return delays;
}

/**
 * 从时间线滚动视口内按严格自上而下的视觉/文档顺序采集参与本次滑入编排的顶层单元。
 *
 * @remarks
 * 采集顺序恒定为：
 * 1. `[data-slot="flow-timeline-list"]` 下的已提交历史块 `[data-slot="flow-timeline-block"]`；
 * 2. `[data-slot="chat-timeline-footer"]` 下的子单元（若命中 `active-turn-tail` 则进一步展开其
 *    `message-turn` 内的单个块与底部 `active-turn-live-indicator`，确保活跃步骤与正文逐条有序滑入）。
 *
 * 在真实带几何尺寸的浏览器视口中仅保留与当前可视区域相交的单元，避免屏外历史块占用错峰预算。
 */
export function collectOrderedEntranceTargets(scrollEl: HTMLElement): HTMLElement[] {
  const subagentColumnEl = scrollEl.querySelector<HTMLElement>('[data-slot="subagent-view-column"]');
  if (subagentColumnEl) {
    const subTargets: HTMLElement[] = [];
    for (const child of Array.from(subagentColumnEl.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child.dataset.slot === 'timeline-hover-plate') continue;
      if (child.dataset.slot === 'message-turn') {
        for (const turnBlock of Array.from(child.children)) {
          if (turnBlock instanceof HTMLElement) {
            subTargets.push(turnBlock);
          }
        }
      } else {
        subTargets.push(child);
      }
    }
    return selectVisibleEntranceTargets(scrollEl, subTargets);
  }

  const columnEl =
    scrollEl.querySelector<HTMLElement>('[data-slot="chat-timeline-column"]') ?? scrollEl;
  const rawTargets: HTMLElement[] = [];

  const listEl = columnEl.querySelector<HTMLElement>('[data-slot="flow-timeline-list"]');
  if (listEl) {
    for (const child of Array.from(listEl.children)) {
      if (child instanceof HTMLElement && child.dataset.slot === 'flow-timeline-block') {
        rawTargets.push(child);
      }
    }
  }

  const footerEl =
    columnEl.querySelector<HTMLElement>('[data-slot="chat-timeline-footer"]') ??
    Array.from(columnEl.children).find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child !== listEl && child.dataset.slot !== 'flow-timeline-list',
    ) ??
    null;
  if (footerEl) {
    for (const child of Array.from(footerEl.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child.dataset.slot === 'timeline-hover-plate') continue;
      if (child.dataset.slot === 'active-turn-tail') {
        for (const tailChild of Array.from(child.children)) {
          if (!(tailChild instanceof HTMLElement)) continue;
          if (tailChild.dataset.slot === 'message-turn') {
            for (const turnBlock of Array.from(tailChild.children)) {
              if (turnBlock instanceof HTMLElement) {
                rawTargets.push(turnBlock);
              }
            }
          } else {
            rawTargets.push(tailChild);
          }
        }
      } else {
        rawTargets.push(child);
      }
    }
  }

  return selectVisibleEntranceTargets(scrollEl, rawTargets);
}

function selectVisibleEntranceTargets(
  scrollEl: HTMLElement,
  rawTargets: HTMLElement[],
): HTMLElement[] {
  if (rawTargets.length === 0) {
    return [];
  }

  const viewportRect =
    typeof scrollEl.getBoundingClientRect === 'function'
      ? scrollEl.getBoundingClientRect()
      : null;
  const hasRealViewportHeight = Boolean(viewportRect && viewportRect.height > 0);

  let visibleTargets: HTMLElement[];
  if (hasRealViewportHeight && viewportRect) {
    const marginPx = 16;
    visibleTargets = rawTargets.filter((el) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.height > 0 &&
        rect.bottom > viewportRect.top - marginPx &&
        rect.top < viewportRect.bottom + marginPx
      );
    });
    // 若几何尚未完成首帧回流（全部 rect.height === 0），安全回退取尾部单元。
    if (visibleTargets.length === 0) {
      visibleTargets = rawTargets.slice(-MAX_SEQUENTIAL_ENTRANCE_TARGETS);
    }
  } else {
    visibleTargets = rawTargets.slice(-MAX_SEQUENTIAL_ENTRANCE_TARGETS);
  }

  if (visibleTargets.length > MAX_SEQUENTIAL_ENTRANCE_TARGETS) {
    return visibleTargets.slice(-MAX_SEQUENTIAL_ENTRANCE_TARGETS);
  }
  return visibleTargets;
}

// ==============================
// 导出顺序滑入执行器
// ==============================

/** {@link runSequentialTimelineEntrance} 配置参数。 */
export interface RunSequentialTimelineEntranceOptions {
  /** 结合窗口可见性解析后的有效动效档位。 */
  readonly motionMode: ResolvedMotionMode;
  /** 全部可见单元滑入完毕（或跳过）时触发的收敛回调。 */
  readonly onComplete?: () => void;
}

type EntranceAnimationControls = {
  stop?: () => void;
  cancel?: () => void;
};

let nextEntranceRunId = 0;

function clearElementEntranceInlineStyles(el: HTMLElement): void {
  el.style.removeProperty('opacity');
  el.style.removeProperty('transform');
  el.style.removeProperty('will-change');
  delete el.dataset.entranceOrder;
  delete el.dataset.entranceRunId;
}

function abortAndReleaseEntranceTargets(
  controlsList: readonly EntranceAnimationControls[],
  targets: readonly HTMLElement[],
  runId: string,
): void {
  // BUG 0207 (P0-A / Q-S1)：优先调用 cancel() 取消原生 WAAPI 动画而不触发 NativeAnimationExtended.updateMotionValue()
  // 采样初帧 opacity:0 并排队下一帧 frame.render；随后显式 releaseElement 拆解 MotionValueState 挂起渲染并清除内联样式。
  for (const controls of controlsList) {
    try {
      if (typeof controls.cancel === 'function') {
        controls.cancel();
      } else {
        controls.stop?.();
      }
    } catch {
      // 单个控制器异常不阻断后续节点回收
    }
  }
  for (const el of targets) {
    if (el.dataset.entranceRunId && el.dataset.entranceRunId !== runId) {
      continue;
    }
    try {
      if (typeof releaseElement === 'function') {
        releaseElement(el);
      }
    } catch {
      // 单测环境无完整 styleEffect 时安全忽略
    }
    clearElementEntranceInlineStyles(el);
  }
  // 同帧 postRender 终极兜底：即便存在已排入当前帧 frame.render 的 JS 驱动写入，亦在浏览器 Paint 前彻底清零，
  // 且严格校验 entranceRunId 绝不误伤后续新一轮入场动画。
  if (typeof frame?.postRender === 'function') {
    frame.postRender(() => {
      for (const el of targets) {
        if (!el.dataset.entranceRunId) {
          el.style.removeProperty('opacity');
          el.style.removeProperty('transform');
          el.style.removeProperty('will-change');
        }
      }
    });
  }
}

/**
 * 在绘制前（`useLayoutEffect`）同步隐藏并按从上到下顺序驱动时间线可见单元依次滑入。
 *
 * @returns 清理函数：中止尚未完成的动画并立即回收全部内联样式，确保永不残留半透明节点。
 */
export function runSequentialTimelineEntrance(
  scrollEl: HTMLElement,
  options: RunSequentialTimelineEntranceOptions,
): () => void {
  if (options.motionMode !== 'full') {
    return () => {};
  }

  const targets = collectOrderedEntranceTargets(scrollEl);
  if (targets.length === 0) {
    options.onComplete?.();
    return () => {};
  }

  const runId = String(++nextEntranceRunId);
  const delays = computeSequentialEntranceDelaysSec(targets.length);
  const durationSec = TIMELINE_SEQUENTIAL_ENTER_DURATION_MS / 1000;
  const controlsList: EntranceAnimationControls[] = [];
  let finished = false;
  let remaining = targets.length;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;

  const finalizeAll = (timedOut: boolean) => {
    if (finished) return;
    finished = true;
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (timedOut) {
      abortAndReleaseEntranceTargets(controlsList, targets, runId);
    } else {
      for (const el of targets) {
        if (el.dataset.entranceRunId && el.dataset.entranceRunId !== runId) {
          continue;
        }
        try {
          if (typeof releaseElement === 'function') {
            releaseElement(el);
          }
        } catch {
          // 忽略非 DOM 单测环境异常
        }
        clearElementEntranceInlineStyles(el);
      }
    }
    options.onComplete?.();
  };

  for (let i = 0; i < targets.length; i += 1) {
    const el = targets[i]!;
    const delaySec = delays[i] ?? 0;

    // 绘制前同步写入初始隐藏帧与顺序标记，杜绝首帧闪现与乱序。
    el.dataset.entranceOrder = String(i);
    el.dataset.entranceRunId = runId;
    el.style.opacity = '0';
    el.style.transform = `translate3d(0, ${TIMELINE_SEQUENTIAL_ENTER_Y_PX}px, 0)`;
    el.style.willChange = 'opacity, transform';

    let elementDone = false;
    const handleElementComplete = () => {
      if (elementDone || finished) return;
      elementDone = true;
      if (!el.dataset.entranceRunId || el.dataset.entranceRunId === runId) {
        try {
          if (typeof releaseElement === 'function') {
            releaseElement(el);
          }
        } catch {
          // 忽略非 DOM 单测环境异常
        }
        clearElementEntranceInlineStyles(el);
      }
      remaining -= 1;
      if (remaining <= 0) {
        finalizeAll(false);
      }
    };

    try {
      const controls = animate(
        el,
        {
          opacity: [0, 1],
          y: [TIMELINE_SEQUENTIAL_ENTER_Y_PX, 0],
        },
        {
          duration: durationSec,
          delay: delaySec,
          ease: EASE_OUT_EXPO,
          onComplete: handleElementComplete,
        },
      );
      controlsList.push(controls as EntranceAnimationControls);
    } catch {
      // 无 Web Animations 运行时（如精简单测环境）安全兜底立即还原可见态。
      handleElementComplete();
    }
  }

  if (!finished && typeof setTimeout === 'function') {
    const maxDelaySec = delays[delays.length - 1] ?? 0;
    const capMs = Math.ceil((maxDelaySec + durationSec) * 1000) + 60;
    safetyTimer = setTimeout(() => finalizeAll(true), capMs);
  }

  return () => {
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (finished) return;
    finished = true;
    abortAndReleaseEntranceTargets(controlsList, targets, runId);
  };
}

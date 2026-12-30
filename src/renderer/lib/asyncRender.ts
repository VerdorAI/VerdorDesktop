/**
 * `[Renderer]` 浏览器帧级异步挂载、可中断过渡与大列表渐进分批渲染原语。
 *
 * @remarks
 * 解决跨界面跳转、切换会话或切入大批量 Git Diff / 长对话时间线时的首帧同步阻塞卡顿问题：
 * - **SSR / Node 单测安全**：在无 `window` / `document` / `requestAnimationFrame` 的静态渲染环境下直接返回就绪态与完整范围，
 *   确保现有服务端静态渲染单测零回退；
 * - **可中断并发调度**：在真实浏览器与 Electron 渲染进程中，先让出首帧完成路由、侧栏高亮与轻壳绘制，
 *   再经 `requestAnimationFrame` + `React.startTransition` 低优先级异步刷新重型子树；
 * - **连切自动取消**：若用户在等待帧期间快速连切会话或页面，旧帧立即 `cancelAnimationFrame` 作废，零浪费渲染。
 */

import * as React from 'react';
import {
  VIEW_SWITCH_ENTER_DURATION_MS,
  VIEW_SWITCH_ENTER_REDUCED_MS,
  VIEW_SWITCH_EXIT_DURATION_MS,
  VIEW_SWITCH_EXIT_REDUCED_MS,
  VIEW_SWITCH_SKELETON_DELAY_MS,
  type ResolvedMotionMode,
} from '@/lib/motion';

// ==============================
// 导出运行时判定与通用帧调度工具
// ==============================

/**
 * 判断当前是否处于支持 `requestAnimationFrame` 的真实浏览器 / Electron 渲染运行时。
 */
export function isBrowserAsyncRenderRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function'
  );
}

/**
 * 调度跨 `frames` 个绘制帧后在 `React.startTransition` 中执行回调，返回可随时中止的清理函数。
 *
 * @remarks
 * - `frames <= 0` 或非浏览器运行时直接同步执行回调；
 * - 任意时刻调用返回的取消函数都会立即 `cancelAnimationFrame`，杜绝陈旧回调回写。
 */
export function scheduleAfterPaintTransition(
  callback: () => void,
  frames = 1,
): () => void {
  if (!isBrowserAsyncRenderRuntime() || frames <= 0) {
    React.startTransition(callback);
    return () => {};
  }

  let cancelled = false;
  let remaining = Math.max(1, Math.floor(frames));
  let rafId: number | null = null;

  const step = () => {
    rafId = null;
    if (cancelled) return;
    remaining -= 1;
    if (remaining > 0) {
      rafId = window.requestAnimationFrame(step);
      return;
    }
    React.startTransition(() => {
      if (!cancelled) {
        callback();
      }
    });
  };

  rafId = window.requestAnimationFrame(step);

  return () => {
    cancelled = true;
    if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}

// ==============================
// 导出异步挂载与渐进分批渲染 Hooks
// ==============================

/**
 * `[Renderer]` 并发延迟值 Hook（浏览器真并发 + Node 轻量 Hook 沙箱单测安全封装）：
 * - 真实浏览器 / Electron 运行时直接委托 `React.useDeferredValue`，让重型派生计算可被高优点击/切页打断；
 * - Node SSR 或仅代理基础 Hook 的轻量单测沙箱中同步直通原值，零额外分发器依赖。
 */
export function useSafeDeferredValue<T>(value: T): T {
  if (!isBrowserAsyncRenderRuntime()) {
    return value;
  }
  // isBrowserAsyncRenderRuntime() 在同一运行时实例生命周期内恒定不变。
  return React.useDeferredValue(value);
}

/** {@link useDeferredMount} 可选配置项。 */
export interface UseDeferredMountOptions {
  /** 是否禁用延迟、首帧立即可用（例如空内容或极小内容直通）。 @defaultValue false */
  readonly immediate?: boolean;
  /** 让出的渲染帧数（通常为 `1`，复杂双层并发场景可用 `2`）。 @defaultValue 1 */
  readonly frames?: number;
}

/**
 * `[Renderer]` 帧级异步挂载门控 Hook：在组件初次挂载或 `resetKey` 变更时先让出首帧绘制轻量外壳/占位，
 * 随后经 `requestAnimationFrame` + `React.startTransition` 异步解锁重型子树渲染。
 *
 * @param resetKey - 触发重新异步让帧的稳定键（如会话 ID、仓库根路径或大文件指纹）
 * @param options - 可选门控配置
 * @returns 当前是否已解锁重型子树渲染
 */
export function useDeferredMount(
  resetKey: string | number | null | undefined,
  options?: UseDeferredMountOptions,
): boolean {
  const immediate = Boolean(options?.immediate) || !isBrowserAsyncRenderRuntime();
  const frames = options?.frames ?? 1;
  const normalizedKey = resetKey ?? '';

  const [readyKey, setReadyKey] = React.useState<string | number | null>(() =>
    immediate ? normalizedKey : null,
  );

  React.useEffect(() => {
    if (immediate) {
      setReadyKey(normalizedKey);
      return;
    }
    if (readyKey === normalizedKey) {
      return;
    }
    return scheduleAfterPaintTransition(() => {
      setReadyKey(normalizedKey);
    }, frames);
  }, [frames, immediate, normalizedKey, readyKey]);

  return immediate || readyKey === normalizedKey;
}

/** {@link useProgressiveCount} 配置项。 */
export interface UseProgressiveCountOptions {
  /** 首帧同步挂载的最大条目数。 */
  readonly initialBatch: number;
  /** 后续每帧异步追加的条目步长。 */
  readonly stepBatch: number;
  /** 列表作用域键（变更时重置渐进进度）。 */
  readonly resetKey?: string | number | null;
  /** 禁用渐进分批，直接返回全量长度。 */
  readonly disabled?: boolean;
}

/**
 * `[Renderer]` 大列表渐进分批渲染 Hook：当条目数超过 `initialBatch` 时首帧仅挂载视口首批条目，
 * 后续每帧经 `requestAnimationFrame` + `React.startTransition` 渐进追加直至全量，避免一次性砸出数百个 DOM 节点。
 */
export function useProgressiveCount(
  total: number,
  options: UseProgressiveCountOptions,
): number {
  const safeTotal = Math.max(0, total);
  const initialBatch = Math.max(1, options.initialBatch);
  const stepBatch = Math.max(1, options.stepBatch);
  const bypass = Boolean(options.disabled) || !isBrowserAsyncRenderRuntime() || safeTotal <= initialBatch;
  const resetKey = options.resetKey ?? '';

  const [state, setState] = React.useState<{
    readonly key: string | number;
    readonly count: number;
  }>(() => ({
    key: resetKey,
    count: bypass ? safeTotal : Math.min(safeTotal, initialBatch),
  }));

  const currentCount = bypass
    ? safeTotal
    : state.key === resetKey
      ? Math.min(safeTotal, Math.max(initialBatch, state.count))
      : Math.min(safeTotal, initialBatch);

  React.useEffect(() => {
    if (bypass) {
      if (state.key !== resetKey || state.count !== safeTotal) {
        setState({ key: resetKey, count: safeTotal });
      }
      return;
    }
    if (state.key !== resetKey) {
      setState({ key: resetKey, count: Math.min(safeTotal, initialBatch) });
      return;
    }
    if (currentCount >= safeTotal) {
      return;
    }
    return scheduleAfterPaintTransition(() => {
      setState((prev) => {
        if (prev.key !== resetKey) {
          return { key: resetKey, count: Math.min(safeTotal, initialBatch) };
        }
        const nextCount = Math.min(safeTotal, prev.count + stepBatch);
        return nextCount === prev.count ? prev : { key: resetKey, count: nextCount };
      });
    }, 1);
  }, [bypass, currentCount, initialBatch, resetKey, safeTotal, state.count, state.key, stepBatch]);

  return currentCount;
}

/** {@link useProgressiveTailStart} 配置项。 */
export interface UseProgressiveTailStartOptions {
  /** 首帧优先挂载的尾部最新块数（紧贴对话底部，立刻可读可吸底）。 */
  readonly initialTail: number;
  /** 后续每帧向上异步补齐的块步长。 */
  readonly stepBatch: number;
  /** 作用域键（如会话 ID 切换时重置尾部渐进窗口）。 */
  readonly resetKey?: string | number | null;
  /** 禁用渐进（直接从 `0` 开始渲染全量）。 */
  readonly disabled?: boolean;
  /** 暂缓增量展开（如外层正在播放顺序入场滑入动画期间，避免顶部批量插块打断帧率，BUG 0207 · Q-S4）。 */
  readonly paused?: boolean;
}

/**
 * `[Renderer]` 尾部优先渐进挂载 Hook（专用于吸底阅读的对话时间线）：
 * 首帧先渲染末尾 `[total - initialTail, total)` 保证最新对话瞬间可见，随后每帧向上渐进补齐至 `0`。
 *
 * @returns 当前已解锁渲染的起始下标 `startIndex`（`0` 表示全部块均已解锁）
 */
export function useProgressiveTailStart(
  total: number,
  options: UseProgressiveTailStartOptions,
): number {
  const safeTotal = Math.max(0, total);
  const initialTail = Math.max(1, options.initialTail);
  const stepBatch = Math.max(1, options.stepBatch);
  const paused = Boolean(options.paused);
  const bypass = Boolean(options.disabled) || !isBrowserAsyncRenderRuntime() || safeTotal <= initialTail;
  const resetKey = options.resetKey ?? '';

  const [state, setState] = React.useState<{
    readonly key: string | number;
    readonly unlockedTail: number;
    readonly fullyUnlocked: boolean;
  }>(() => ({
    key: resetKey,
    unlockedTail: bypass ? safeTotal : Math.min(safeTotal, initialTail),
    fullyUnlocked: bypass,
  }));

  // 同作用域一旦完成全量解锁，后续新块追加（如一轮对话提交落入历史区）不再将顶部已挂载块回退成估算 Spacer，
  // 防止顶部高度瞬间塌陷引发视口向上跳滚。
  const alreadyUnlocked = state.key === resetKey && state.fullyUnlocked;
  const unlockedTail =
    bypass || alreadyUnlocked
      ? safeTotal
      : state.key === resetKey
        ? Math.min(safeTotal, Math.max(initialTail, state.unlockedTail))
        : Math.min(safeTotal, initialTail);

  React.useEffect(() => {
    if (bypass || alreadyUnlocked) {
      if (state.key !== resetKey || state.unlockedTail !== safeTotal || !state.fullyUnlocked) {
        setState({ key: resetKey, unlockedTail: safeTotal, fullyUnlocked: true });
      }
      return;
    }
    if (state.key !== resetKey) {
      setState({
        key: resetKey,
        unlockedTail: Math.min(safeTotal, initialTail),
        fullyUnlocked: false,
      });
      return;
    }
    if (unlockedTail >= safeTotal) {
      if (!state.fullyUnlocked) {
        setState({ key: resetKey, unlockedTail: safeTotal, fullyUnlocked: true });
      }
      return;
    }
    if (paused) {
      return;
    }
    return scheduleAfterPaintTransition(() => {
      setState((prev) => {
        if (prev.key !== resetKey) {
          return {
            key: resetKey,
            unlockedTail: Math.min(safeTotal, initialTail),
            fullyUnlocked: false,
          };
        }
        const nextTail = Math.min(safeTotal, prev.unlockedTail + stepBatch);
        const nextFullyUnlocked = nextTail >= safeTotal;
        return nextTail === prev.unlockedTail && nextFullyUnlocked === prev.fullyUnlocked
          ? prev
          : { key: resetKey, unlockedTail: nextTail, fullyUnlocked: nextFullyUnlocked };
      });
    }, 1);
  }, [
    alreadyUnlocked,
    bypass,
    initialTail,
    paused,
    resetKey,
    safeTotal,
    state.fullyUnlocked,
    state.key,
    state.unlockedTail,
    stepBatch,
    unlockedTail,
  ]);

  return Math.max(0, safeTotal - unlockedTail);
}

// ==============================
// 导出视图切换三段式过渡状态机（BUG 0166）
// ==============================

/**
 * 视图/会话切换编排的五阶段状态集合：
 * - `idle`：稳态展示目标内容；
 * - `exiting`：旧视图快速退场中（`renderedKey` 维持旧键以便旧画面原地淡出）；
 * - `waiting_blank`：目标内容尚未就绪且等待不足阈值（默认 `< 1000ms`），呈现干净静默空白面，零 Loading 闪烁；
 * - `waiting_skeleton`：目标内容等待满阈值（默认 `>= 1000ms`）仍未就绪，柔和显现无转圈结构化骨架屏；
 * - `entering`：新内容已就绪，正在执行丝绒入场过渡。
 */
export type DelayedTransitionStage =
  | 'idle'
  | 'exiting'
  | 'waiting_blank'
  | 'waiting_skeleton'
  | 'entering';

/** {@link useDelayedTransitionStage} 配置项。 */
export interface UseDelayedTransitionStageOptions {
  /** 当前目标内容是否已完全就绪（涵盖远程快照同步与帧级异步挂载解锁）。 */
  readonly ready: boolean;
  /** 当前实际生效的动效档位（`'full' | 'reduced' | 'off'`）。 */
  readonly motionMode: ResolvedMotionMode;
  /**
   * 切换 `transitionKey` 时是否允许旧内容先执行退场过渡。
   * 例如保活标签原地刷新或无旧内容可退场时可设为 `false`。
   *
   * @defaultValue true
   */
  readonly enableExit?: boolean;
  /**
   * 目标就绪时是否执行入场过渡（例如已挂载保活标签在切换会话时原位并发刷新，可设为 `false` 直达 `idle`）。
   *
   * @defaultValue true
   */
  readonly enableEnter?: boolean;
  /**
   * 首次挂载且初始已就绪时是否直接落位 `idle`（不播放切会话入场动画，对齐 `spec/0020` 条款 7）。
   *
   * @defaultValue true
   */
  readonly skipInitialEnter?: boolean;
  /** 自定义退场动画时长（ms）；缺省时按 `motionMode` 取 `110ms` / `80ms` / `0ms`。 */
  readonly exitDurationMs?: number;
  /** 静默空白缓冲等待阈值（ms），满该时长仍未就绪才切入 `waiting_skeleton`。 @defaultValue 1000 */
  readonly skeletonDelayMs?: number;
  /** 自定义入场收敛时长（ms）；缺省时按 `motionMode` 取 `180ms` / `110ms` / `0ms`。 */
  readonly enterDurationMs?: number;
}

/** {@link useDelayedTransitionStage} 返回的只读状态视图与收敛句柄。 */
export interface DelayedTransitionState {
  /** 当前所处编排阶段。 */
  readonly stage: DelayedTransitionStage;
  /** 当前应渲染内容对应的作用域键（`exiting` 阶段保持旧键，其余阶段为最新目标键）。 */
  readonly renderedKey: string;
  /** 每次进入 `entering` 递增的入场代次（用于驱动新内容独立入场动画）。 */
  readonly enterEpoch: number;
  /** 当前是否应挂载/显示内容视图（`idle` / `entering` 渲染新内容，`exiting` 渲染旧内容）。 */
  readonly showContent: boolean;
  /** 当前是否处于 `< 1s` 静默空白等待面。 */
  readonly showBlank: boolean;
  /** 当前是否应展示 `>= 1s` 延迟结构化骨架屏。 */
  readonly showSkeleton: boolean;
  /** 当入场动画提前结束时可调用，将 `entering` 立即收敛为 `idle`（传入 `expectedEnterEpoch` 可拦截陈旧回调）。 */
  readonly markEnterSettled: (expectedEnterEpoch?: number) => void;
}

/**
 * 内部过渡状态机快照（导出仅供单测直接验证纯状态转移不变量）。
 *
 * @internal
 */
export interface DelayedTransitionMachineSnapshot {
  readonly stage: DelayedTransitionStage;
  readonly targetKey: string;
  readonly renderedKey: string;
  readonly exitEpoch: number;
  readonly waitEpoch: number;
  readonly enterEpoch: number;
}

/**
 * {@link deriveNextDelayedTransitionState} 的同步输入参数。
 *
 * @internal
 */
export interface DelayedTransitionStepInput {
  readonly targetKey: string;
  readonly ready: boolean;
  readonly motionMode: ResolvedMotionMode;
  readonly enableExit: boolean;
  readonly enableEnter: boolean;
}

/**
 * 构造过渡状态机的初始快照（纯函数）。
 *
 * @internal
 */
export function createInitialDelayedTransitionState(
  targetKey: string,
  ready: boolean,
  motionMode: ResolvedMotionMode,
  skipInitialEnter: boolean,
): DelayedTransitionMachineSnapshot {
  if (ready) {
    const stage: DelayedTransitionStage =
      skipInitialEnter || motionMode === 'off' ? 'idle' : 'entering';
    return {
      stage,
      targetKey,
      renderedKey: targetKey,
      exitEpoch: 0,
      waitEpoch: 0,
      enterEpoch: stage === 'entering' ? 1 : 0,
    };
  }
  return {
    stage: 'waiting_blank',
    targetKey,
    renderedKey: targetKey,
    exitEpoch: 0,
    waitEpoch: 1,
    enterEpoch: 0,
  };
}

/**
 * 根据新渲染输入同步推导下一过渡阶段（纯函数，保证切换当帧零闪烁、连切自动取消陈旧等待）。
 *
 * @internal
 */
export function deriveNextDelayedTransitionState(
  prev: DelayedTransitionMachineSnapshot,
  input: DelayedTransitionStepInput,
): DelayedTransitionMachineSnapshot {
  const { targetKey, ready, motionMode, enableExit, enableEnter } = input;
  const animated = motionMode !== 'off';
  const allowEnter = animated && enableEnter;

  // 1. 目标作用域键发生切换（如 A -> B，或在退场/等待中连切 B -> C）
  if (targetKey !== prev.targetKey) {
    if (enableExit && animated && (prev.stage === 'idle' || prev.stage === 'entering')) {
      return {
        stage: 'exiting',
        targetKey,
        renderedKey: prev.renderedKey,
        exitEpoch: prev.exitEpoch + 1,
        waitEpoch: prev.waitEpoch,
        enterEpoch: prev.enterEpoch,
      };
    }

    if (prev.stage === 'exiting') {
      // 连切打断：若切至 off 档或禁用退场则立即终止退场；否则保活原退场计时器并更新最新目标键，避免无限拖延。
      if (!animated || !enableExit) {
        return ready
          ? {
              stage: 'idle',
              targetKey,
              renderedKey: targetKey,
              exitEpoch: prev.exitEpoch,
              waitEpoch: prev.waitEpoch,
              enterEpoch: prev.enterEpoch,
            }
          : {
              stage: 'waiting_blank',
              targetKey,
              renderedKey: targetKey,
              exitEpoch: prev.exitEpoch,
              waitEpoch: prev.waitEpoch + 1,
              enterEpoch: prev.enterEpoch,
            };
      }
      return {
        ...prev,
        targetKey,
      };
    }

    // 此前处于 waiting_blank / waiting_skeleton，或 off 档 / 禁用退场：立即作废旧等待并面向新目标键。
    if (ready) {
      return allowEnter
        ? {
            stage: 'entering',
            targetKey,
            renderedKey: targetKey,
            exitEpoch: prev.exitEpoch,
            waitEpoch: prev.waitEpoch,
            enterEpoch: prev.enterEpoch + 1,
          }
        : {
            stage: 'idle',
            targetKey,
            renderedKey: targetKey,
            exitEpoch: prev.exitEpoch,
            waitEpoch: prev.waitEpoch,
            enterEpoch: prev.enterEpoch,
          };
    }

    return {
      stage: 'waiting_blank',
      targetKey,
      renderedKey: targetKey,
      exitEpoch: prev.exitEpoch,
      waitEpoch: prev.waitEpoch + 1,
      enterEpoch: prev.enterEpoch,
    };
  }

  // 2. 同一目标键内，响应 ready 或 motionMode 变化
  if (prev.stage === 'exiting') {
    if (!animated) {
      return ready
        ? {
            stage: 'idle',
            targetKey,
            renderedKey: targetKey,
            exitEpoch: prev.exitEpoch,
            waitEpoch: prev.waitEpoch,
            enterEpoch: prev.enterEpoch,
          }
        : {
            stage: 'waiting_blank',
            targetKey,
            renderedKey: targetKey,
            exitEpoch: prev.exitEpoch,
            waitEpoch: prev.waitEpoch + 1,
            enterEpoch: prev.enterEpoch,
          };
    }
    return prev;
  }

  if (prev.stage === 'waiting_blank' || prev.stage === 'waiting_skeleton') {
    if (ready) {
      return allowEnter
        ? {
            stage: 'entering',
            targetKey,
            renderedKey: targetKey,
            exitEpoch: prev.exitEpoch,
            waitEpoch: prev.waitEpoch,
            enterEpoch: prev.enterEpoch + 1,
          }
        : {
            stage: 'idle',
            targetKey,
            renderedKey: targetKey,
            exitEpoch: prev.exitEpoch,
            waitEpoch: prev.waitEpoch,
            enterEpoch: prev.enterEpoch,
          };
    }
    return prev;
  }

  if (prev.stage === 'entering') {
    if (!ready) {
      return {
        stage: 'waiting_blank',
        targetKey,
        renderedKey: targetKey,
        exitEpoch: prev.exitEpoch,
        waitEpoch: prev.waitEpoch + 1,
        enterEpoch: prev.enterEpoch,
      };
    }
    if (!allowEnter) {
      return {
        ...prev,
        stage: 'idle',
      };
    }
    return prev;
  }

  // prev.stage === 'idle'
  if (!ready) {
    return {
      stage: 'waiting_blank',
      targetKey,
      renderedKey: targetKey,
      exitEpoch: prev.exitEpoch,
      waitEpoch: prev.waitEpoch + 1,
      enterEpoch: prev.enterEpoch,
    };
  }

  return prev;
}

/**
 * 退场计时器完成时将状态推进至 `entering` / `idle`（若新目标已就绪）或 `waiting_blank`（若尚未就绪）。
 *
 * @internal
 */
export function advanceAfterExitTimer(
  prev: DelayedTransitionMachineSnapshot,
  latest: Pick<DelayedTransitionStepInput, 'targetKey' | 'ready' | 'motionMode' | 'enableEnter'>,
): DelayedTransitionMachineSnapshot {
  if (prev.stage !== 'exiting') return prev;
  const targetKey = latest.targetKey;
  if (latest.ready) {
    return latest.motionMode === 'off' || !latest.enableEnter
      ? {
          stage: 'idle',
          targetKey,
          renderedKey: targetKey,
          exitEpoch: prev.exitEpoch,
          waitEpoch: prev.waitEpoch,
          enterEpoch: prev.enterEpoch,
        }
      : {
          stage: 'entering',
          targetKey,
          renderedKey: targetKey,
          exitEpoch: prev.exitEpoch,
          waitEpoch: prev.waitEpoch,
          enterEpoch: prev.enterEpoch + 1,
        };
  }
  return {
    stage: 'waiting_blank',
    targetKey,
    renderedKey: targetKey,
    exitEpoch: prev.exitEpoch,
    waitEpoch: prev.waitEpoch + 1,
    enterEpoch: prev.enterEpoch,
  };
}

/**
 * `[Renderer]` 统一会话/面板切换三段式编排状态机 Hook（`BUG 0166`）：
 * 「旧视图快速退场 → `< 1s` 静默空白缓冲 / `>= 1s` 延迟结构化骨架屏 → 新视图柔顺入场」。
 *
 * @remarks
 * - **常规 `< 1s` 就绪零闪屏**：快速切换场景全程不触发 `waiting_skeleton`，避免高频 Loading Flash；
 * - **连切竞态免疫**：快速连续切换多个目标时自动作废旧等待计时器，绝不残留旧骨架或错会话回闪；
 * - **三档动效合规**：`'off'` 档跳过进退场动画但仍保留 `1000ms` 延迟静态骨架防闪屏；
 * - **SSR / Node 单测安全**：非浏览器运行时不注册任何定时器，同步返回无副作用状态。
 */
export function useDelayedTransitionStage(
  transitionKey: string | number | null | undefined,
  options: UseDelayedTransitionStageOptions,
): DelayedTransitionState {
  const browserRuntime = isBrowserAsyncRenderRuntime();
  const targetKey = String(transitionKey ?? '');
  const enableExit = options.enableExit ?? true;
  const enableEnter = options.enableEnter ?? true;
  const skipInitialEnter = options.skipInitialEnter ?? true;
  const skeletonDelayMs = options.skeletonDelayMs ?? VIEW_SWITCH_SKELETON_DELAY_MS;
  const exitDurationMs =
    options.exitDurationMs ??
    (options.motionMode === 'off'
      ? 0
      : options.motionMode === 'reduced'
        ? VIEW_SWITCH_EXIT_REDUCED_MS
        : VIEW_SWITCH_EXIT_DURATION_MS);
  const enterDurationMs =
    options.enterDurationMs ??
    (options.motionMode === 'off'
      ? 0
      : options.motionMode === 'reduced'
        ? VIEW_SWITCH_ENTER_REDUCED_MS
        : VIEW_SWITCH_ENTER_DURATION_MS);

  const [machine, setMachine] = React.useState<DelayedTransitionMachineSnapshot>(() =>
    createInitialDelayedTransitionState(
      targetKey,
      options.ready,
      options.motionMode,
      skipInitialEnter,
    ),
  );

  const settledEnterEpochRef = React.useRef<number>(0);

  const rawEffectiveMachine = React.useMemo(
    () =>
      browserRuntime
        ? deriveNextDelayedTransitionState(machine, {
            targetKey,
            ready: options.ready,
            motionMode: options.motionMode,
            enableExit,
            enableEnter,
          })
        : createInitialDelayedTransitionState(targetKey, options.ready, 'off', true),
    [browserRuntime, enableEnter, enableExit, machine, options.motionMode, options.ready, targetKey],
  );
  // 若该 enterEpoch 已在 useLayoutEffect 中同步调用 markEnterSettled()（例如 0 动画单元空会话），
  // 立即收敛至 idle 且阻止下方持久化 useEffect 将 stage 回写回 entering（P1-5）。
  const effectiveMachine =
    rawEffectiveMachine.stage === 'entering' &&
    rawEffectiveMachine.enterEpoch > 0 &&
    settledEnterEpochRef.current === rawEffectiveMachine.enterEpoch
      ? { ...rawEffectiveMachine, stage: 'idle' as const }
      : rawEffectiveMachine;

  const latestRef = React.useRef({
    targetKey,
    ready: options.ready,
    motionMode: options.motionMode,
    enableEnter,
    effectiveMachine,
  });
  latestRef.current = {
    targetKey,
    ready: options.ready,
    motionMode: options.motionMode,
    enableEnter,
    effectiveMachine,
  };

  // 将同步推导出的阶段持久化到 state，避免渲染期重复重算。
  React.useEffect(() => {
    if (!browserRuntime) return;
    const synced =
      effectiveMachine.stage === 'entering' &&
      effectiveMachine.enterEpoch > 0 &&
      settledEnterEpochRef.current === effectiveMachine.enterEpoch
        ? { ...effectiveMachine, stage: 'idle' as const }
        : effectiveMachine;
    if (
      synced.stage !== machine.stage ||
      synced.targetKey !== machine.targetKey ||
      synced.renderedKey !== machine.renderedKey ||
      synced.exitEpoch !== machine.exitEpoch ||
      synced.waitEpoch !== machine.waitEpoch ||
      synced.enterEpoch !== machine.enterEpoch
    ) {
      setMachine(synced);
    }
  }, [browserRuntime, effectiveMachine, machine]);

  // 退场阶段单次计时器（仅按 exitEpoch 锚定，连切期间不重置避免旧视图卡滞）。
  React.useEffect(() => {
    if (!browserRuntime || effectiveMachine.stage !== 'exiting') return;
    const expectedExitEpoch = effectiveMachine.exitEpoch;
    const timer = setTimeout(() => {
      setMachine((prev) => {
        const base = prev.stage === 'exiting' ? prev : latestRef.current.effectiveMachine;
        if (base.stage !== 'exiting' || base.exitEpoch !== expectedExitEpoch) return prev;
        return advanceAfterExitTimer(base, latestRef.current);
      });
    }, Math.max(0, exitDurationMs));
    return () => clearTimeout(timer);
  }, [browserRuntime, effectiveMachine.exitEpoch, effectiveMachine.stage, exitDurationMs]);

  // 静默空白缓冲满阈值（默认 1000ms）后柔和切入延迟骨架屏。
  React.useEffect(() => {
    if (!browserRuntime || effectiveMachine.stage !== 'waiting_blank') return;
    const expectedWaitEpoch = effectiveMachine.waitEpoch;
    const timer = setTimeout(() => {
      setMachine((prev) => {
        const base = prev.stage === 'waiting_blank' ? prev : latestRef.current.effectiveMachine;
        if (
          base.stage !== 'waiting_blank' ||
          base.waitEpoch !== expectedWaitEpoch ||
          latestRef.current.ready
        ) {
          return prev;
        }
        return {
          ...base,
          stage: 'waiting_skeleton',
        };
      });
    }, Math.max(0, skeletonDelayMs));
    return () => clearTimeout(timer);
  }, [browserRuntime, effectiveMachine.stage, effectiveMachine.waitEpoch, skeletonDelayMs]);

  // 入场动画结束后自动收敛至稳态 idle。
  React.useEffect(() => {
    if (!browserRuntime || effectiveMachine.stage !== 'entering') return;
    const expectedEnterEpoch = effectiveMachine.enterEpoch;
    const timer = setTimeout(() => {
      setMachine((prev) => {
        const base = prev.stage === 'entering' ? prev : latestRef.current.effectiveMachine;
        if (base.stage !== 'entering' || base.enterEpoch !== expectedEnterEpoch) return prev;
        return {
          ...base,
          stage: 'idle',
        };
      });
    }, Math.max(0, enterDurationMs));
    return () => clearTimeout(timer);
  }, [browserRuntime, effectiveMachine.enterEpoch, effectiveMachine.stage, enterDurationMs]);

  const markEnterSettled = React.useCallback((expectedEnterEpoch?: number) => {
    const latest = latestRef.current.effectiveMachine;
    if (expectedEnterEpoch !== undefined && latest.enterEpoch !== expectedEnterEpoch) {
      return;
    }
    if (latest.stage === 'entering' && latest.enterEpoch > 0) {
      settledEnterEpochRef.current = latest.enterEpoch;
    }
    setMachine((prev) => {
      const base = prev.stage === 'entering' ? prev : latestRef.current.effectiveMachine;
      if (expectedEnterEpoch !== undefined && base.enterEpoch !== expectedEnterEpoch) {
        return prev;
      }
      return base.stage === 'entering' ? { ...base, stage: 'idle' } : prev;
    });
  }, []);

  const stage = effectiveMachine.stage;
  return {
    stage,
    renderedKey: effectiveMachine.renderedKey,
    enterEpoch: effectiveMachine.enterEpoch,
    showContent: stage === 'idle' || stage === 'entering' || stage === 'exiting',
    showBlank: stage === 'waiting_blank',
    showSkeleton: stage === 'waiting_skeleton',
    markEnterSettled,
  };
}

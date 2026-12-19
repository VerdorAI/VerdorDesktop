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

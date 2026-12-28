/**
 * `[Renderer]` Right Side 自适应 Sheet 展开阶段协调 Hook 与常量定义。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0006`（§5.2 动效时长）与 `spec/0008`。
 */

import * as React from 'react';
import type { ResolvedMotionMode } from '@/stores/ui.store';

// ==============================
// 导出常量与公共类型定义
// ==============================

/** 桌面完整动效档下 `.tx-sheet` 宽度/高度弹性过渡时长（毫秒，对齐 `globals.css` `420ms`）。 */
export const SHEET_EXPAND_TRANSITION_MS = 420;

/** 桌面减弱动效档（`reduced`）下 `.tx-sheet` 过渡时长（毫秒，对齐 `globals.css`）。 */
export const SHEET_EXPAND_REDUCED_MS = 120;

/** 移动 Web 视口无桌面宽度伸缩过渡时，为首帧壳层绘制预留的让帧时长（毫秒）。 */
export const SHEET_EXPAND_MOBILE_PAINT_MS = 32;

/** `transitionend` 兜底冗余时间（毫秒），确保背景标签或测试环境下永不卡死在占位态。 */
export const SHEET_EXPAND_SETTLE_BUFFER_MS = 32;

/**
 * Right Side Sheet 展开生命周期阶段：
 * - `'closed'`：Sheet 处于合上态；
 * - `'expanding'`：Sheet 刚触发从合上到展开，正在高优执行容器展开动画，重型内容暂缓挂载并展示轻量加载占位；
 * - `'ready'`：Sheet 展开动画已落位（或处于免动画/已展开态），允许挂载与渲染完整重型内容。
 */
export type SheetExpandPhase = 'closed' | 'expanding' | 'ready';

/**
 * 通过 React Context 向各 RSide Sheet 子视图广播的展开阶段契约。
 */
export interface SheetExpandContextValue {
  /** 当前 Sheet 展开生命周期阶段。 */
  readonly phase: SheetExpandPhase;

  /** 重型内部正文是否已解锁渲染（`phase === 'ready'` 时为 `true`）。 */
  readonly contentReady: boolean;

  /** Sheet 是否正处于展开动画过渡期（`phase === 'expanding'` 时为 `true`）。 */
  readonly isExpanding: boolean;
}

/**
 * {@link useSheetExpandPhase} Hook 入参。
 */
export interface UseSheetExpandPhaseParams {
  /** 承载 `.tx-sheet` 宽度/高度 CSS 过渡的卡片元素引用。 */
  readonly cardRef: React.RefObject<HTMLElement | null>;

  /** 当前面板 Sheet 是否处于打开状态。 */
  readonly sheetOpen: boolean;

  /** 是否处于宽屏基础宽度内嵌直显双栏态（无展开过渡动画，立即可渲染详情）。 */
  readonly inlineDetail?: boolean;

  /** 结合窗口可见性解析后的当前生效动效模式。 */
  readonly effectiveMotionMode: ResolvedMotionMode;

  /** 是否处于移动 Web 全屏视口（`< 768px`）。 */
  readonly isMobileViewport: boolean;
}

// ==============================
// 导出纯函数判定工具
// ==============================

/**
 * 判断一次 Sheet 状态变更是否需要延迟重型正文挂载以保障展开动画优先顺滑执行。
 *
 * @remarks
 * - 仅在 Sheet 从合上态转为展开态（`!prevSheetOpen && nextSheetOpen`）且未关闭动效时返回 `true`；
 * - 已展开状态下切换文件、切换模式或跨支持 Sheet 的标签页切换时返回 `false`，绝不回退骨架屏。
 *
 * @param params - 包含前后 `sheetOpen` 状态与生效动效模式的参数对象
 * @returns 是否应在展开过渡期延后重型内容挂载
 */
export function shouldDeferSheetContentOnExpand(params: {
  readonly prevSheetOpen: boolean;
  readonly nextSheetOpen: boolean;
  readonly effectiveMotionMode: ResolvedMotionMode;
}): boolean {
  if (params.effectiveMotionMode === 'off') {
    return false;
  }
  return !params.prevSheetOpen && params.nextSheetOpen;
}

/**
 * 计算 Sheet 展开动画落位兜底超时时长（毫秒）。
 *
 * @param effectiveMotionMode - 当前生效动效模式
 * @param isMobileViewport - 是否处于移动 Web 断点
 * @returns 兜底超时时长；`off` 档返回 `0`
 */
export function resolveSheetExpandSettleTimeoutMs(
  effectiveMotionMode: ResolvedMotionMode,
  isMobileViewport: boolean,
): number {
  if (effectiveMotionMode === 'off') {
    return 0;
  }
  if (isMobileViewport) {
    return SHEET_EXPAND_MOBILE_PAINT_MS;
  }
  if (effectiveMotionMode === 'reduced') {
    return SHEET_EXPAND_REDUCED_MS + SHEET_EXPAND_SETTLE_BUFFER_MS;
  }
  return SHEET_EXPAND_TRANSITION_MS + SHEET_EXPAND_SETTLE_BUFFER_MS;
}

/**
 * 判断 CSS `transitionend` / `transitioncancel` 事件属性是否属于 Sheet 几何展开动画。
 *
 * @param propertyName - `TransitionEvent.propertyName`
 * @returns 属于 `width` / `height` / `top` 几何过渡时返回 `true`
 */
export function isSheetGeometryTransitionProperty(propertyName: string): boolean {
  return propertyName === 'width' || propertyName === 'height' || propertyName === 'top';
}

// ==============================
// 导出 Context 与展开阶段调度 Hook
// ==============================

const DEFAULT_SHEET_EXPAND_CONTEXT: SheetExpandContextValue = {
  phase: 'ready',
  contentReady: true,
  isExpanding: false,
};

/**
 * Right Side Sheet 展开阶段 Context。
 *
 * @remarks
 * 默认值为 `{ phase: 'ready', contentReady: true, isExpanding: false }`，
 * 确保子视图脱离 {@link RightSideCard} 独立挂载或在静态测试渲染时立即可用。
 */
export const SheetExpandContext = React.createContext<SheetExpandContextValue>(
  DEFAULT_SHEET_EXPAND_CONTEXT,
);

/**
 * 读取当前所属 {@link RightSideCard} 的 Sheet 展开阶段与正文解锁标记。
 *
 * @returns 当前 Sheet 展开阶段上下文对象
 */
export function useSheetExpandPhaseContext(): SheetExpandContextValue {
  return React.useContext(SheetExpandContext);
}

/**
 * `[Renderer]` 解耦 RSide Sheet 外壳展开动画与内部重型内容挂载的生命周期 Hook。
 *
 * @remarks
 * - **零首帧闪挂重型子树**：通过 `settledOpen` 初始对齐 `sheetOpen` 实现——初次挂载已展开时直接 `'ready'`；
 *   运行时 `sheetOpen` 由 `false` 翻转为 `true` 的首帧，同步派生为 `'expanding'`（`contentReady: false`），
 *   先只绘制轻量外壳与 Loading 占位，避免重型正文抢占首帧主线程或随 `320ms` 宽度变化逐帧重排；
 * - **精准落位 + 可中断并发水合**：监听卡片本体的 `transitionend` / `transitioncancel`（匹配几何属性后让出 1 帧）
 *   并辅以超时兜底，随后通过 `React.startTransition` 低优先级解锁重型正文挂载，期间交互点击可即时打断；
 * - **中途取消零浪费**：若用户在展开动画结束前收起 Sheet，立即注销监听与定时器，重型内容零挂载。
 *
 * @param params - Hook 入参 {@link UseSheetExpandPhaseParams}
 * @returns 当前展开阶段上下文值 {@link SheetExpandContextValue}
 */
export function useSheetExpandPhase({
  cardRef,
  sheetOpen,
  inlineDetail = false,
  effectiveMotionMode,
  isMobileViewport,
}: UseSheetExpandPhaseParams): SheetExpandContextValue {
  const [settledOpen, setSettledOpen] = React.useState<boolean>(sheetOpen);

  React.useEffect(() => {
    if (inlineDetail || !sheetOpen) {
      if (settledOpen) {
        setSettledOpen(false);
      }
      return;
    }

    if (settledOpen) {
      return;
    }

    if (effectiveMotionMode === 'off') {
      setSettledOpen(true);
      return;
    }

    let settled = false;
    let rafId: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const cardEl = cardRef.current;

    const cleanup = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (rafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (cardEl && !isMobileViewport) {
        cardEl.removeEventListener('transitionend', handleTransitionDone);
        cardEl.removeEventListener('transitioncancel', handleTransitionDone);
      }
    };

    const commitReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      React.startTransition(() => {
        setSettledOpen(true);
      });
    };

    const scheduleAfterPaint = () => {
      if (settled) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          commitReady();
        });
      } else {
        commitReady();
      }
    };

    function handleTransitionDone(event: TransitionEvent) {
      if (event.target !== cardEl) return;
      if (!isSheetGeometryTransitionProperty(event.propertyName)) return;
      scheduleAfterPaint();
    }

    if (cardEl && !isMobileViewport) {
      cardEl.addEventListener('transitionend', handleTransitionDone);
      cardEl.addEventListener('transitioncancel', handleTransitionDone);
    }

    const timeoutMs = resolveSheetExpandSettleTimeoutMs(effectiveMotionMode, isMobileViewport);
    fallbackTimer = setTimeout(commitReady, timeoutMs);

    return cleanup;
  }, [cardRef, sheetOpen, inlineDetail, settledOpen, effectiveMotionMode, isMobileViewport]);

  const phase: SheetExpandPhase = inlineDetail
    ? 'ready'
    : !sheetOpen
      ? 'closed'
      : settledOpen || effectiveMotionMode === 'off'
        ? 'ready'
        : 'expanding';

  return React.useMemo<SheetExpandContextValue>(
    () => ({
      phase,
      contentReady: phase === 'ready',
      isExpanding: phase === 'expanding',
    }),
    [phase],
  );
}

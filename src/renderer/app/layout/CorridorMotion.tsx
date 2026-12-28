/**
 * `[Renderer]` 主对话走廊宽度平滑过渡与右侧栏同源单弹簧协同动效上下文模块（`spec/0020`、`design/0007`、`design/0008`）。
 *
 * @remarks
 * 统一协调左侧导航栏、主对话走廊宽度、顶栏右侧操作区与右侧栏（`RightSideStack`）的
 * 合成层 `transform` 同步位移动画，并在宽度动画期间向虚拟时间轴提供零重渲染生命周期通知。
 */

import * as React from 'react';
import { animate, m, motionValue, useMotionValue, type MotionValue, type Transition } from 'motion/react';
import { SPRING_VELVET_DISMISS, SPRING_VELVET_PANEL } from '@/lib/motion';
import { beginLayoutTransition } from './layoutTransitionGate';

interface CorridorColumnMotionContext {
  readonly columnX: MotionValue<number>;
  readonly enabled: boolean;
  readonly viewportWidth: number;
  readonly requestExtraBleed: (extraPx: number) => () => void;
  readonly getActiveTransition: () => Transition;
  readonly isRightGeometryTransition: () => boolean;
  readonly beginWidthAnimation: () => () => void;
  readonly isWidthAnimating: () => boolean;
  readonly subscribeWidthAnimation: (listener: (animating: boolean) => void) => () => void;
}

const ColumnOffset = React.createContext<CorridorColumnMotionContext | null>(null);
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function parsePixelLength(value: React.CSSProperties['maxWidth']): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const match = /^(\d+(?:\.\d+)?)px$/.exec(value.trim());
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
  }
  return null;
}

function readParentContentMetrics(
  parent: HTMLElement | null,
  fallbackMinWidth: number,
): { availWidth: number; isFlexParent: boolean } {
  if (!parent || parent.clientWidth <= 0) {
    return { availWidth: fallbackMinWidth, isFlexParent: false };
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const cs = window.getComputedStyle(parent);
    const paddingLeft = Number.parseFloat(cs.paddingLeft) || 0;
    const paddingRight = Number.parseFloat(cs.paddingRight) || 0;
    const contentWidth = parent.clientWidth - paddingLeft - paddingRight;
    const isFlexParent = cs.display.includes('flex');
    if (contentWidth > 0) {
      return { availWidth: Math.max(fallbackMinWidth, contentWidth), isFlexParent };
    }
    return { availWidth: fallbackMinWidth, isFlexParent };
  }
  return {
    availWidth: Math.max(fallbackMinWidth, parent.clientWidth - 40),
    isFlexParent: false,
  };
}

/** `[Renderer]` 对话走廊宽度过渡动画的零重渲染生命周期只读句柄。 */
export interface CorridorWidthAnimationLifecycle {
  /** 查询当前走廊内是否有 `CorridorColumn` 正在执行宽度弹簧过渡（零 React 状态读取）。 */
  readonly isAnimating: () => boolean;
  /** 订阅宽度动画启停事件，用于动画期冻结虚拟列表缓存清空并在落稳后一次性权威重测。 */
  readonly subscribe: (listener: (animating: boolean) => void) => () => void;
}

const NOOP_WIDTH_ANIMATION_LIFECYCLE: CorridorWidthAnimationLifecycle = {
  isAnimating: () => false,
  subscribe: () => () => {},
};

/**
 * 读取当前 {@link CorridorMotion} 内对话列宽度动画的轻量生命周期句柄。
 *
 * @remarks
 * 仅通过上下文 ref 与监听器集合通信，绝不触发 React 重渲染；
 * 供 `FlowTimelineViewport` 与 `ChatTimeline` 在宽度过渡期间暂停虚拟高度缓存重建与吸底误判，
 * 动画落稳后一次性权威重测，保证 60/120fps 高性能体验。
 */
export function useCorridorWidthAnimation(): CorridorWidthAnimationLifecycle {
  const motionCtx = React.useContext(ColumnOffset);
  return React.useMemo<CorridorWidthAnimationLifecycle>(() => {
    if (!motionCtx) return NOOP_WIDTH_ANIMATION_LIFECYCLE;
    return {
      isAnimating: motionCtx.isWidthAnimating,
      subscribe: motionCtx.subscribeWidthAnimation,
    };
  }, [motionCtx]);
}

/** `[Renderer]` {@link useTitleBarRightMotion} Hook 入参选项。 */
export interface TitleBarRightMotionOptions {
  /** 顶栏外层当前右侧占位宽度（`rightInset`，px）。 */
  readonly rightInset: number;
  /** 当前窗口视口宽度（px）。 */
  readonly viewportWidth: number;
  /** 由 {@link CorridorMotion} 驱动的共享 RSide 双向右界位移真源。 */
  readonly rightEdgeX: MotionValue<number>;
  /** 是否启用全动效丝绒跟随（拖拽调宽、窄屏或低动效档下为 `false`）。 */
  readonly enabled: boolean;
}

/**
 * 驱动 `TitleBar` 右侧操作按钮组与 `RightSideStack` 双向同步位移动画的 Hook。
 *
 * @remarks
 * 优先直接只读镜像 {@link CorridorMotion} 共享的双向 `rightEdgeX` 真源（展开 `+Δ → 0`、收起 `-Δ → 0`），
 * 确保滚动条、顶栏右侧按钮、悬浮看板与 RSide 四者同源单弹簧 0 帧差联动；
 * 仅在脱离 `CorridorMotion` 独立挂载时回退至本地 FLIP 弹簧。
 */
export function useTitleBarRightMotion({
  rightInset,
  viewportWidth,
  rightEdgeX,
  enabled,
}: TitleBarRightMotionOptions): MotionValue<number> {
  const [titleRightActionsX] = React.useState(() => motionValue(0));
  const previous = React.useRef({ rightInset, viewportWidth });

  useIsomorphicLayoutEffect(() => {
    const from = previous.current;
    previous.current = { rightInset, viewportWidth };

    if (!enabled || from.viewportWidth !== viewportWidth) {
      titleRightActionsX.jump(0);
      return undefined;
    }

    const delta = rightInset - from.rightInset;
    if (delta === 0) {
      return undefined;
    }

    const sharedEdge = rightEdgeX.get();
    // CorridorMotion 位于子树内且已先于本 Hook 的 layoutEffect 完成 jump(edge)：
    // 只要共享右界位移与本次变化方向一致（展开为正、收起为负），直接同源零帧差镜像。
    if (Math.abs(sharedEdge) >= 0.5 && Math.sign(sharedEdge) === Math.sign(delta)) {
      titleRightActionsX.jump(sharedEdge);
      return rightEdgeX.on('change', (latest) => {
        titleRightActionsX.set(latest);
      });
    }

    const startX = titleRightActionsX.get() + delta;
    titleRightActionsX.jump(startX);
    if (Math.abs(startX) < 0.5) {
      titleRightActionsX.jump(0);
      return undefined;
    }

    const controls = animate(titleRightActionsX, 0, {
      ...(delta > 0 ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS),
      restDelta: 0.5,
      restSpeed: 10,
    });
    return () => {
      controls.stop();
    };
  }, [enabled, rightInset, viewportWidth, rightEdgeX, titleRightActionsX]);

  return titleRightActionsX;
}

interface CorridorMotionProps {
  viewportWidth: number;
  left: number;
  /** 包含悬浮看板占列宽，用于计算正文中心。 */
  right: number;
  /** 只有 RSide 改变滚动视口右界。 */
  rightInset: number;
  edgeX: MotionValue<number>;
  enabled: boolean;
  children: React.ReactNode;
}

function resolveOpeningDirection(
  from: { left: number; right: number; rightInset: number },
  next: { left: number; right: number; rightInset: number },
): boolean {
  if (next.left !== from.left) return next.left > from.left;
  if (next.rightInset !== from.rightInset) return next.rightInset > from.rightInset;
  return next.right > from.right;
}

/** 走廊按目标宽度排版一次。RSide 开合时，裁切右界与滚动条双向同步走全程，正文只走中心差。 */
export function CorridorMotion({
  viewportWidth, left, right, rightInset, edgeX, enabled, children,
}: CorridorMotionProps) {
  const columnX = useMotionValue(0);
  const frameRef = React.useRef<HTMLDivElement>(null);
  const previous = React.useRef({ viewportWidth, left, right, rightInset });
  const baseBleedRef = React.useRef(0);
  const extraBleedsRef = React.useRef<Set<{ px: number }>>(new Set());
  const widthAnimCountRef = React.useRef(0);
  const widthAnimListenersRef = React.useRef<Set<(animating: boolean) => void>>(new Set());

  // 在 render 阶段基于上次已提交布局推导本次开合方向及是否由右侧几何触发，确保子级 CorridorColumn 的
  // useLayoutEffect（先于父级执行）能够立即读取到同源弹簧参数且仅在右侧变化时登记全局布局门禁。
  const openingForCommit = resolveOpeningDirection(previous.current, { left, right, rightInset });
  const rightGeometryForCommit =
    right !== previous.current.right || rightInset !== previous.current.rightInset;
  const rightGeometryTransitionRef = React.useRef<boolean>(rightGeometryForCommit);
  rightGeometryTransitionRef.current = rightGeometryForCommit;
  const activeTransitionRef = React.useRef<Transition>({
    ...(openingForCommit ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS),
    restDelta: 0.5,
    restSpeed: 10,
  });
  activeTransitionRef.current = {
    ...(openingForCommit ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS),
    restDelta: 0.5,
    restSpeed: 10,
  };

  const controllerRef = React.useRef<{
    syncBleed: () => void;
    requestExtraBleed: (extraPx: number) => () => void;
    getActiveTransition: () => Transition;
    isRightGeometryTransition: () => boolean;
    beginWidthAnimation: () => () => void;
    isWidthAnimating: () => boolean;
    subscribeWidthAnimation: (listener: (animating: boolean) => void) => () => void;
  } | null>(null);
  if (!controllerRef.current) {
    const syncBleed = () => {
      const frame = frameRef.current;
      if (!frame) return;
      let maxExtra = 0;
      for (const token of extraBleedsRef.current) {
        if (token.px > maxExtra) maxExtra = token.px;
      }
      const total = Math.max(0, baseBleedRef.current) + maxExtra;
      if (total > 0) {
        frame.style.setProperty('--corridor-bleed', `${total}px`);
      } else {
        frame.style.removeProperty('--corridor-bleed');
      }
    };
    const requestExtraBleed = (extraPx: number) => {
      if (!(extraPx > 0)) return () => {};
      const token = { px: extraPx };
      extraBleedsRef.current.add(token);
      syncBleed();
      return () => {
        extraBleedsRef.current.delete(token);
        syncBleed();
      };
    };
    const emitWidthAnimating = (animating: boolean) => {
      for (const listener of widthAnimListenersRef.current) {
        listener(animating);
      }
    };
    const beginWidthAnimation = () => {
      let released = false;
      widthAnimCountRef.current += 1;
      if (widthAnimCountRef.current === 1) {
        emitWidthAnimating(true);
      }
      return () => {
        if (released) return;
        released = true;
        widthAnimCountRef.current = Math.max(0, widthAnimCountRef.current - 1);
        if (widthAnimCountRef.current === 0) {
          emitWidthAnimating(false);
        }
      };
    };
    const isWidthAnimating = () => widthAnimCountRef.current > 0;
    const subscribeWidthAnimation = (listener: (animating: boolean) => void) => {
      widthAnimListenersRef.current.add(listener);
      return () => {
        widthAnimListenersRef.current.delete(listener);
      };
    };
    const getActiveTransition = () => activeTransitionRef.current;
    const isRightGeometryTransition = () => rightGeometryTransitionRef.current;
    controllerRef.current = {
      syncBleed,
      requestExtraBleed,
      getActiveTransition,
      isRightGeometryTransition,
      beginWidthAnimation,
      isWidthAnimating,
      subscribeWidthAnimation,
    };
  }
  const {
    syncBleed,
    requestExtraBleed,
    getActiveTransition,
    isRightGeometryTransition,
    beginWidthAnimation,
    isWidthAnimating,
    subscribeWidthAnimation,
  } = controllerRef.current;

  React.useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { viewportWidth, left, right, rightInset };
    if (!enabled || from.viewportWidth !== viewportWidth) {
      edgeX.jump(0);
      columnX.jump(0);
      baseBleedRef.current = 0;
      syncBleed();
      return;
    }

    // 双向对称 FLIP：展开 RSide 时 edge > 0（右界左推），收起 RSide 时 edge < 0（右界与滚动条同步右推），
    // 中途反向自动从当前屏幕坐标无缝折返；正文内层以 column = center - edge 精确合成屏幕中心位移。
    const center = columnX.get() + edgeX.get() + (from.left - left + right - from.right) / 2;
    const edge = edgeX.get() + rightInset - from.rightInset;
    const column = center - edge;
    edgeX.jump(edge);
    columnX.jump(column);
    if (!edge && !column) return;

    // 滚动容器不能单独设 overflow-x: visible。仅当内层相对外层向左偏（column < 0，如展开 RSide 或展开左栏）时
    // 为左侧预留绘制空间；收起 RSide 时 edge < 0 且 column > 0，左边界天然位于左导航之下，无需负 bleed。
    const resetBleed = () => {
      baseBleedRef.current = 0;
      syncBleed();
    };
    baseBleedRef.current = column < 0 ? -column : 0;
    syncBleed();
    const opening = resolveOpeningDirection(from, { left, right, rightInset });
    const rightGeometryChanged = right !== from.right || rightInset !== from.rightInset;
    const transition: Transition = {
      ...(opening ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS),
      restDelta: 0.5,
      restSpeed: 10,
    };

    // 右侧协作面板或悬浮看板占列触发走廊平滑让位时登记布局门禁，待弹簧完整落稳后再放行会话时间线挂载与入场。
    const releaseCorridorGate = rightGeometryChanged
      ? beginLayoutTransition('corridor-right', { maxDurationMs: opening ? 650 : 520 })
      : null;
    let remainingAnimations = (edge ? 1 : 0) + (column ? 1 : 0);
    const markAnimationDone = () => {
      remainingAnimations -= 1;
      if (remainingAnimations <= 0) {
        releaseCorridorGate?.();
      }
    };

    const edgeAnimation = edge
      ? animate(edgeX, 0, {
          ...transition,
          onComplete: markAnimationDone,
        })
      : null;
    const columnAnimation = column
      ? animate(columnX, 0, {
          ...transition,
          onComplete: () => {
            resetBleed();
            markAnimationDone();
          },
        })
      : null;
    return () => {
      edgeAnimation?.stop();
      columnAnimation?.stop();
      resetBleed();
      releaseCorridorGate?.();
    };
  }, [enabled, viewportWidth, left, right, rightInset, columnX, edgeX, syncBleed]);

  const contextValueRef = React.useRef<CorridorColumnMotionContext | null>(null);
  if (
    !contextValueRef.current ||
    contextValueRef.current.columnX !== columnX ||
    contextValueRef.current.enabled !== enabled ||
    contextValueRef.current.viewportWidth !== viewportWidth
  ) {
    contextValueRef.current = {
      columnX,
      enabled,
      viewportWidth,
      requestExtraBleed,
      getActiveTransition,
      isRightGeometryTransition,
      beginWidthAnimation,
      isWidthAnimating,
      subscribeWidthAnimation,
    };
  }

  return (
    <ColumnOffset.Provider value={contextValueRef.current}>
      <m.div ref={frameRef} style={{ x: edgeX }} className="relative flex min-h-0 min-w-0 flex-1">
        {children}
      </m.div>
    </ColumnOffset.Provider>
  );
}

/** 单帧慢帧预算（毫秒）：任一宽过渡帧超时即刻单跳落稳，杜绝连续重排拖垮 60/120fps（BUG 0190）。 */
const SLOW_FRAME_BUDGET_MS = 24;

/** 判定为重型对话列的内容阈值：命中时单次按目标宽度排版、全程交由纯 GPU translateX 平移（零逐帧重排）。 */
const HEAVY_CORRIDOR_FLOW_BLOCK_THRESHOLD = 10;
const HEAVY_CORRIDOR_COMPLEX_SUBTREE_THRESHOLD = 4;
const HEAVY_CORRIDOR_SCROLL_HEIGHT_PX = 1400;

/**
 * 探测当前 `CorridorColumn` 是否承载重型对话内容（大量流式块、代码块/表格/Diff 或长文高度）。
 * 重型对话在右侧面板挤压/舒展时直接单次排版，避免 400ms 逐帧改写 `maxWidth` 导致整页 Markdown 连续折行卡顿。
 */
export function isHeavyCorridorColumn(el: HTMLElement): boolean {
  if (typeof el.querySelectorAll === 'function') {
    if (el.querySelectorAll('[data-flow-block-key]').length >= HEAVY_CORRIDOR_FLOW_BLOCK_THRESHOLD) {
      return true;
    }
    if (
      el.querySelectorAll('pre, table, diffs-container, .verdor-code-editor').length >=
      HEAVY_CORRIDOR_COMPLEX_SUBTREE_THRESHOLD
    ) {
      return true;
    }
  }
  return (el.scrollHeight || 0) >= HEAVY_CORRIDOR_SCROLL_HEIGHT_PX;
}

/**
 * 嵌套列（如欢迎页内的输入舱）只由最外层承载位移与宽度丝绒过渡，避免重复平移。
 * 当 RSide / 侧栏 / 悬浮看板开关导致可用走廊压窄或放宽对话列 `maxWidth` 时，
 * 与 `CorridorMotion` 同源弹簧平滑挤压/舒展（大屏未变宽时严格零重排；过渡期暂停虚拟视口缓存重建以保 60/120fps）。
 */
export function CorridorColumn(props: Pick<React.ComponentProps<'div'>, 'className' | 'style' | 'children'>) {
  const motionCtx = React.useContext(ColumnOffset);
  const elRef = React.useRef<HTMLDivElement | null>(null);
  const targetMaxWidth = parsePixelLength(props.style?.maxWidth);
  const previousRef = React.useRef<{ maxWidth: number | null; viewportWidth: number }>({
    maxWidth: targetMaxWidth,
    viewportWidth: motionCtx?.viewportWidth ?? 0,
  });
  const liveWidthRef = React.useRef<number | null>(targetMaxWidth);
  const [maxWidthMotion] = React.useState<MotionValue<string>>(() =>
    motionValue(targetMaxWidth !== null ? `${targetMaxWidth}px` : ''),
  );
  const widthMotionRef = React.useRef<MotionValue<number> | null>(null);

  useIsomorphicLayoutEffect(() => {
    const prev = previousRef.current;
    const currentViewportWidth = motionCtx?.viewportWidth ?? 0;
    previousRef.current = { maxWidth: targetMaxWidth, viewportWidth: currentViewportWidth };

    const el = elRef.current;
    const resetInlineWidth = (finalWidth: number | null) => {
      if (finalWidth !== null) {
        maxWidthMotion.jump(`${finalWidth}px`);
      }
      if (!el) return;
      el.style.width = '';
      el.style.marginLeft = '';
      el.style.flexShrink = '';
      el.style.contain = '';
    };

    if (
      !motionCtx ||
      !motionCtx.enabled ||
      targetMaxWidth === null ||
      prev.maxWidth === null ||
      prev.viewportWidth !== currentViewportWidth ||
      !el
    ) {
      liveWidthRef.current = targetMaxWidth;
      resetInlineWidth(targetMaxWidth);
      return undefined;
    }

    const startWidth = liveWidthRef.current ?? prev.maxWidth;
    if (Math.abs(startWidth - targetMaxWidth) < 1 || isHeavyCorridorColumn(el)) {
      liveWidthRef.current = targetMaxWidth;
      resetInlineWidth(targetMaxWidth);
      return undefined;
    }

    const shrinking = targetMaxWidth < startWidth;
    // 精确扣除父容器真实 paddingLeft / paddingRight（包含悬浮看板占列 380px 与 --corridor-bleed），
    // 并区分 flex / block 居中方式，避免超宽收缩期偏移或压缩瞬跳。
    const { availWidth: parentAvailWidth, isFlexParent } = readParentContentMetrics(
      el.parentElement,
      targetMaxWidth,
    );
    const overflowStart = Math.max(0, startWidth - parentAvailWidth);
    const releaseBleed = shrinking && overflowStart > 0
      ? motionCtx.requestExtraBleed(overflowStart / 2)
      : () => {};
    const endWidthAnimation = motionCtx.beginWidthAnimation();
    // 仅由 RightSide 或悬浮看板占列触发的列宽过渡才登记会话切换布局门禁，纯左侧 Sidebar 开关或手调列宽不阻塞时间线。
    const releaseWidthGate = motionCtx.isRightGeometryTransition()
      ? beginLayoutTransition('corridor-column', { maxDurationMs: 650 })
      : null;

    const mv = widthMotionRef.current ?? motionValue(startWidth);
    widthMotionRef.current = mv;
    mv.jump(startWidth);

    // 仅启用安全的样式隔离（不加 contain: layout，以免改变内部 fixed 浮层/Popover 的坐标参考系）。
    el.style.contain = 'style';

    let lastAppliedQuantized = -1;
    let lastFrameAt = typeof performance !== 'undefined' ? performance.now() : 0;
    let settledEarly = false;
    let controls: ReturnType<typeof animate> | null = null;

    const writeWidth = (quantized: number) => {
      if (quantized === lastAppliedQuantized) return;
      lastAppliedQuantized = quantized;
      maxWidthMotion.set(`${quantized}px`);
      if (quantized > parentAvailWidth + 0.5) {
        el.style.width = `${quantized}px`;
        if (isFlexParent) {
          el.style.flexShrink = '0';
          el.style.marginLeft = '';
        } else {
          el.style.flexShrink = '';
          el.style.marginLeft = `${-(quantized - parentAvailWidth) / 2}px`;
        }
      } else {
        el.style.width = '';
        el.style.flexShrink = '';
        el.style.marginLeft = '';
      }
    };

    const finishWidthAnimation = () => {
      if (settledEarly) return;
      settledEarly = true;
      liveWidthRef.current = targetMaxWidth;
      resetInlineWidth(targetMaxWidth);
      releaseBleed();
      endWidthAnimation();
      releaseWidthGate?.();
    };

    const applyWidth = (latest: number) => {
      if (settledEarly) return;
      liveWidthRef.current = latest;
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      const nearTarget = Math.abs(latest - targetMaxWidth) <= 1.5;
      if (lastFrameAt > 0 && now > lastFrameAt && !nearTarget) {
        const dt = now - lastFrameAt;
        // 检测到明显掉帧（> 24ms）即刻单跳落稳至目标宽度，剩余由纯 GPU columnX/edgeX 丝绒滑完（BUG 0190）。
        if (dt > SLOW_FRAME_BUDGET_MS) {
          controls?.stop();
          finishWidthAnimation();
          return;
        }
      }
      lastFrameAt = now;

      // 2px 步进量化：视觉依然平顺且把中段重排频率直接削减 4 倍，末段精准落位至 targetMaxWidth。
      const quantized = nearTarget ? targetMaxWidth : Math.round(latest / 2) * 2;
      writeWidth(quantized);
    };

    writeWidth(Math.round(startWidth / 2) * 2);
    const unsubscribe = mv.on('change', applyWidth);
    const transition = motionCtx.getActiveTransition();
    controls = animate(mv, targetMaxWidth, {
      ...transition,
      onComplete: finishWidthAnimation,
    });

    return () => {
      unsubscribe();
      controls?.stop();
      releaseBleed();
      endWidthAnimation();
      releaseWidthGate?.();
    };
  }, [maxWidthMotion, motionCtx, targetMaxWidth]);

  if (!motionCtx) return <div {...props} />;
  const { children, style, ...attributes } = props;
  return (
    <ColumnOffset.Provider value={null}>
      <m.div
        ref={elRef}
        {...attributes}
        style={{
          ...style,
          x: motionCtx.columnX,
          ...(targetMaxWidth !== null ? { maxWidth: maxWidthMotion } : undefined),
        }}
      >
        {children}
      </m.div>
    </ColumnOffset.Provider>
  );
}

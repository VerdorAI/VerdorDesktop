/**
 * `[Renderer]` 侧边栏组件实体淡化物理拖拽悬浮渲染层。
 *
 * @remarks
 * 严格遵循 `spec/0008` 与 `spec/0020`（唯一弹簧真源，禁止硬编码 `stiffness` / `damping`）：
 * - 绝不将拖拽对象折叠为文字 Label 胶囊，而是直接渲染被拖组件本体（`SidebarSessionRow` 或
 *   工作区分组头）的半透明淡化克隆体；
 * - 复用 `@/lib/motion` 的 `SPRING_LABEL_DRAG_*` 弹簧真源与 `computeSidebarCardSwayState` 空气阻力微风模型，
 *   通过 `pointerBridgeRef` 直写 `MotionValue` 实现 120Hz 零 React 重渲丝滑跟手；
 * - 完整响应 `full / reduced / off` 三档动效与窗口离屏自动降级。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  m,
  useAnimationFrame,
  useMotionValue,
  useSpring,
  useVelocity,
} from 'motion/react';
import type { DragPoint, DragRect } from '@/components/label-drag/types';
import {
  SPRING_LABEL_DRAG_FOLLOW,
  SPRING_LABEL_DRAG_RETURN,
  SPRING_LABEL_DRAG_SCALE,
  SPRING_LABEL_DRAG_SWAY,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { type ResolvedMotionMode } from '@/stores/ui.store';
import {
  computeSidebarCardSwayState,
  computeSwayTransformOrigin,
  type SidebarDragKind,
  type SidebarSessionDragIntent,
} from './sidebarDragHelpers';

// ==============================
// 导出公共类型与覆盖层组件
// ==============================

/** 一次侧边栏实体淡化拖拽会话的渲染快照。 */
export interface SidebarDragOverlaySession {
  readonly dragId: number;
  readonly kind: SidebarDragKind;
  readonly phase: 'dragging' | 'settling';
  readonly outcome?: 'committed' | 'cancelled';
  readonly intent: SidebarSessionDragIntent | 'reorder-workspace';
  readonly sourceRect: DragRect;
  readonly grabOffset: DragPoint;
  readonly pointer: DragPoint;
  readonly settleTargetRect: DragRect | null;
  readonly cloneNode: HTMLElement | null;
}

/** {@link SidebarDragOverlay} 组件属性。 */
export interface SidebarDragOverlayProps {
  readonly session: SidebarDragOverlaySession | null;
  readonly pointerBridgeRef: React.MutableRefObject<((x: number, y: number) => void) | null>;
  readonly resolvedMotionMode: ResolvedMotionMode;
  readonly isWindowVisible: boolean;
}

// ==============================
// 私有实体淡化物理跟手幽灵节点
// ==============================

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

interface SidebarDragGhostProps {
  readonly session: SidebarDragOverlaySession;
  readonly pointerBridgeRef: React.MutableRefObject<((x: number, y: number) => void) | null>;
  readonly effectiveMode: ResolvedMotionMode;
}

const SidebarDragGhost: React.FC<SidebarDragGhostProps> = ({
  session,
  pointerBridgeRef,
  effectiveMode,
}) => {
  const {
    kind,
    phase,
    intent,
    sourceRect,
    grabOffset,
    pointer,
    settleTargetRect,
    cloneNode,
  } = session;
  const isFullMotion = effectiveMode === 'full';
  const isArmed =
    phase === 'dragging' &&
    (intent === 'pin' || intent === 'reorder' || intent === 'reorder-workspace');

  const origin = React.useMemo(
    () => computeSwayTransformOrigin(grabOffset, sourceRect),
    [grabOffset, sourceRect],
  );

  const initialLeft = pointer.x - grabOffset.x;
  const initialTop = pointer.y - grabOffset.y;

  const rawX = useMotionValue(initialLeft);
  const rawY = useMotionValue(initialTop);
  const springX = useSpring(rawX, SPRING_LABEL_DRAG_FOLLOW);
  const springY = useSpring(rawY, SPRING_LABEL_DRAG_FOLLOW);

  const velocityX = useVelocity(springX);
  const velocityY = useVelocity(springY);

  const rawRotate = useMotionValue(0);
  const rawSkewX = useMotionValue(0);
  const rawScale = useMotionValue(1);

  const swayRotate = useSpring(rawRotate, SPRING_LABEL_DRAG_SWAY);
  const swaySkewX = useSpring(rawSkewX, SPRING_LABEL_DRAG_SWAY);
  const liftScale = useSpring(rawScale, SPRING_LABEL_DRAG_SCALE);

  const grabOffsetRef = React.useRef(grabOffset);
  grabOffsetRef.current = grabOffset;
  const isFullMotionRef = React.useRef(isFullMotion);
  isFullMotionRef.current = isFullMotion;

  // 注册 120Hz 直写指针桥，拖拽移动期间零 React 重渲。
  React.useEffect(() => {
    if (phase !== 'dragging') {
      pointerBridgeRef.current = null;
      return;
    }
    const updatePointer = (clientX: number, clientY: number) => {
      const left = clientX - grabOffsetRef.current.x;
      const top = clientY - grabOffsetRef.current.y;
      if (isFullMotionRef.current) {
        rawX.set(left);
        rawY.set(top);
      } else {
        rawX.jump(left);
        rawY.jump(top);
        springX.jump(left);
        springY.jump(top);
      }
    };
    pointerBridgeRef.current = updatePointer;
    return () => {
      if (pointerBridgeRef.current === updatePointer) {
        pointerBridgeRef.current = null;
      }
    };
  }, [phase, pointerBridgeRef, rawX, rawY, springX, springY]);

  // 结算阶段将位置平滑归拢至真实落位槽位，并归零摇曳倾角。
  React.useEffect(() => {
    if (phase !== 'settling') return;
    rawRotate.set(0);
    rawSkewX.set(0);
    rawScale.set(1);
    if (settleTargetRect) {
      if (isFullMotion) {
        rawX.set(settleTargetRect.left);
        rawY.set(settleTargetRect.top);
      } else {
        rawX.jump(settleTargetRect.left);
        rawY.jump(settleTargetRect.top);
        springX.jump(settleTargetRect.left);
        springY.jump(settleTargetRect.top);
      }
    }
  }, [
    isFullMotion,
    phase,
    rawRotate,
    rawScale,
    rawSkewX,
    rawX,
    rawY,
    settleTargetRect,
    springX,
    springY,
  ]);

  // 复用物理随风摇曳引擎驱动宽幅侧栏实体卡片的自然阻尼摆动。
  useAnimationFrame((elapsedMs) => {
    if (!isFullMotion || phase !== 'dragging') return;
    const sway = computeSidebarCardSwayState({
      velocityX: velocityX.get(),
      velocityY: velocityY.get(),
      grabRatioX: origin.grabRatioX,
      elapsedSec: Math.max(0, elapsedMs / 1000),
      isOverDropZone: isArmed,
      effectiveMode,
    });
    rawRotate.set(sway.rotateDeg);
    rawSkewX.set(sway.skewXDeg);
    rawScale.set(sway.scale);
  });

  // 将已净化的原组件实体克隆挂载入浮层容器。
  const cloneHostRef = React.useRef<HTMLDivElement | null>(null);
  useIsoLayoutEffect(() => {
    const host = cloneHostRef.current;
    if (!host || !cloneNode) return;
    host.replaceChildren(cloneNode);
    return () => {
      if (cloneNode.parentNode === host) {
        host.removeChild(cloneNode);
      }
    };
  }, [cloneNode]);

  const activeOpacity = intent === 'unpin' ? 0.52 : 0.72;
  const ghostAnimate =
    phase === 'settling'
      ? { opacity: 0, scale: settleTargetRect || !isFullMotion ? 1 : 0.96 }
      : { opacity: activeOpacity, scale: 1 };

  const ghostTransition =
    effectiveMode === 'off'
      ? TRANSITION_INSTANT
      : effectiveMode === 'reduced'
        ? TRANSITION_REDUCED_FADE
        : SPRING_LABEL_DRAG_RETURN;

  return (
    <m.div
      data-slot="sidebar-drag-ghost-frame"
      data-drag-kind={kind}
      data-drag-phase={phase}
      data-drag-intent={intent}
      data-motion-mode={effectiveMode}
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        width: `${sourceRect.width}px`,
        height: `${sourceRect.height}px`,
        x: isFullMotion ? springX : rawX,
        y: isFullMotion ? springY : rawY,
        rotate: isFullMotion ? swayRotate : 0,
        skewX: isFullMotion ? swaySkewX : 0,
        scale: isFullMotion ? liftScale : 1,
        transformOrigin: origin.transformOrigin,
        willChange: 'transform',
      }}
      className="pointer-events-none select-none"
    >
      <m.div
        initial={false}
        animate={ghostAnimate}
        transition={ghostTransition}
        data-slot="sidebar-drag-ghost"
        data-drag-kind={kind}
        data-drag-intent={intent}
        className="verdor-sidebar-drag-ghost h-full w-full"
      >
        <div ref={cloneHostRef} className="h-full w-full" />
      </m.div>
    </m.div>
  );
};

/**
 * `[Renderer]` 侧边栏组件实体淡化拖拽浮层（无活跃拖拽时零 DOM 挂载）。
 */
export const SidebarDragOverlay: React.FC<SidebarDragOverlayProps> = ({
  session,
  pointerBridgeRef,
  resolvedMotionMode,
  isWindowVisible,
}) => {
  if (!session || typeof document === 'undefined') return null;
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  return createPortal(
    <div
      data-slot="sidebar-drag-overlay"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[var(--z-toast)] overflow-hidden"
    >
      <SidebarDragGhost
        key={session.dragId}
        session={session}
        pointerBridgeRef={pointerBridgeRef}
        effectiveMode={effectiveMode}
      />
    </div>,
    document.body,
  );
};
SidebarDragOverlay.displayName = 'SidebarDragOverlay';

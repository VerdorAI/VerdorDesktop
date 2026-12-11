/**
 * `[Renderer]` 主对话舞台宽度共享解析 Hook 与桌面端左右边缘隐式拖拽调宽手柄。
 *
 * @remarks
 * 参考悬浮实况看板（`FloatingBoardOverlay` + `ProjectContextCard`）的隐式边线调宽交互：
 * - 平时完全隐形，不干扰对话画布留白；
 * - 鼠标悬停对话容器左右外缘时显现细指示条与 `cursor-ew-resize`；
 * - 拖拽时左右对称按 `2×` 位移实时伸缩（使被拖边缘 1:1 紧随指针），并同步更新所有同宽容器；
 * - 仅在拖拽瞬间显示实时 `px` 宽度气泡，松手后自动隐退并持久化偏好；
 * - 双击任一边缘手柄即刻复位当前对话风格的默认基础宽度（740 / 720 / 820px）。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  MOBILE_BREAKPOINT_PX,
  resolveEffectiveChatContentWidth,
  useUiStore,
  type ChatStageStyle,
  type ResolvedChatContentWidth,
} from '@/stores/ui.store';
import { useWorkbenchCorridor } from './corridorContext';

// ==============================
// 导出对称拖拽计算与 Hook 类型
// ==============================

const DESKTOP_MEDIA_QUERY = `(min-width: ${MOBILE_BREAKPOINT_PX}px)`;
const KEYBOARD_RESIZE_STEP_PX = 20;

/**
 * 计算居中容器单侧拖拽后的新宽度（由于容器水平居中，单侧位移 Δx 对应总宽变化 2·Δx，
 * 从而让被拖拽边缘 1:1 精确跟随指针）。
 */
export function computeSymmetricDragWidth(params: {
  edge: 'left' | 'right';
  startX: number;
  clientX: number;
  startWidth: number;
  minWidthPx: number;
  maxWidthPx: number;
}): number {
  const { edge, startX, clientX, startWidth, minWidthPx, maxWidthPx } = params;
  const rawDelta = edge === 'right' ? clientX - startX : startX - clientX;
  const nextWidth = Math.round(startWidth + rawDelta * 2);
  return Math.max(minWidthPx, Math.min(maxWidthPx, nextWidth));
}

function subscribeDesktopStageResize(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const query = window.matchMedia(DESKTOP_MEDIA_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getDesktopStageResizeSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

/**
 * 探测当前是否处于桌面端视口（`>= 768px`），无 `matchMedia` 环境安全回退 `true`。
 */
export function useDesktopStageResize(): boolean {
  return React.useSyncExternalStore(
    subscribeDesktopStageResize,
    getDesktopStageResizeSnapshot,
    () => true,
  );
}

/**
 * {@link useChatStageWidth} 可选覆盖参数。
 */
export interface UseChatStageWidthOptions {
  /** 显式覆盖当前生效的对话主区风格（例如欢迎页固定使用 `'quiet-tactile'` 基线）。 */
  readonly chatStageStyleOverride?: ChatStageStyle;
  /** 显式覆盖右侧悬浮看板占列让位像素值（独立挂载未包裹走廊上下文时使用）。 */
  readonly columnBoardReservePxOverride?: number;
}

/**
 * {@link useChatStageWidth} 返回值：包含钳制后的生效像素宽度与可直接透传的内联 `maxWidth` 样式。
 */
export interface ChatStageWidthState extends ResolvedChatContentWidth {
  /** 可直接挂在 `mx-auto w-full` 容器上的内联最大宽度样式。 */
  readonly maxWidthStyle: React.CSSProperties;
  /** 当前实际生效的右侧悬浮看板占列让位像素值。 */
  readonly columnBoardReservePx: number;
}

/**
 * 统一读取主对话容器当前生效宽度（融合对话风格默认基线、持久化自定义宽度、
 * 实时拖拽草稿宽度与工作台安全走廊上限钳制）。
 */
export function useChatStageWidth(options?: UseChatStageWidthOptions): ChatStageWidthState {
  const storeChatStageStyle = useUiStore((s) => s.chatStageStyle);
  const persistedWidthPx = useUiStore((s) => s.chatContentMaxWidthPx);
  const draftWidthPx = useUiStore((s) => s.chatContentWidthDraftPx);
  const corridor = useWorkbenchCorridor();

  const chatStageStyle = options?.chatStageStyleOverride ?? storeChatStageStyle;
  const columnBoardReservePx =
    options?.columnBoardReservePxOverride ?? corridor.floatingBoardColumnReservePx;

  const resolved = React.useMemo(
    () =>
      resolveEffectiveChatContentWidth({
        chatStageStyle,
        persistedWidthPx,
        draftWidthPx,
        chatAvailWidth: corridor.chatAvailWidth,
        floatingBoardColumnReservePx: columnBoardReservePx,
      }),
    [
      chatStageStyle,
      columnBoardReservePx,
      corridor.chatAvailWidth,
      draftWidthPx,
      persistedWidthPx,
    ],
  );

  const maxWidthStyle = React.useMemo<React.CSSProperties>(
    () => ({ maxWidth: `${resolved.effectiveWidthPx}px` }),
    [resolved.effectiveWidthPx],
  );

  return {
    ...resolved,
    maxWidthStyle,
    columnBoardReservePx,
  };
}

// ==============================
// 导出主对话容器左右边缘隐式拖拽手柄
// ==============================

/** {@link ChatStageResizeHandles} 组件属性。 */
export interface ChatStageResizeHandlesProps {
  /** 显式覆盖对话主区视觉风格（用于确定双击复位基准宽度）。 */
  readonly chatStageStyleOverride?: ChatStageStyle;
  /** 显式覆盖右侧悬浮看板占列让位像素值。 */
  readonly columnBoardReservePx?: number;
  /** 覆盖桌面端探测结果（供测试确定性注入）。 */
  readonly desktop?: boolean;
  /** 额外附加到外层定位覆盖层的类名。 */
  readonly className?: string;
}

interface WidthDragSession {
  pointerId: number;
  edge: 'left' | 'right';
  startX: number;
  startWidth: number;
  minWidthPx: number;
  maxWidthPx: number;
}

/**
 * `[Renderer]` 主对话舞台左右边缘隐式拖拽调宽手柄层。
 *
 * @remarks
 * 须放置在带 `relative` 定位的舞台容器内部，采用外层 `pointer-events-none`、
 * 仅左右外侧 12px 窄条 `pointer-events-auto` 的非侵入布局，确保绝不遮挡正文选择、
 * 输入框交互或右侧滚动条。
 */
export const ChatStageResizeHandles: React.FC<ChatStageResizeHandlesProps> = React.memo(
  function ChatStageResizeHandles({
    chatStageStyleOverride,
    columnBoardReservePx: columnReserveOverride,
    desktop: desktopOverride,
    className,
  }) {
    const detectedDesktop = useDesktopStageResize();
    const desktop = desktopOverride ?? detectedDesktop;
    const {
      defaultWidthPx,
      minWidthPx,
      maxWidthPx,
      effectiveWidthPx,
      canResize,
      isDragging,
      maxWidthStyle,
      columnBoardReservePx,
    } = useChatStageWidth({
      chatStageStyleOverride,
      columnBoardReservePxOverride: columnReserveOverride,
    });

    const dragRef = React.useRef<WidthDragSession | null>(null);
    const [activeEdge, setActiveEdge] = React.useState<'left' | 'right' | null>(null);

    React.useEffect(() => {
      return () => {
        if (dragRef.current) {
          dragRef.current = null;
          useUiStore.getState().setChatContentWidthDraftPx(null);
        }
      };
    }, []);

    const handleResetWidth = React.useCallback(() => {
      dragRef.current = null;
      setActiveEdge(null);
      useUiStore.getState().resetChatContentMaxWidthPx();
    }, []);

    const handlePointerDown = React.useCallback(
      (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || dragRef.current || !canResize) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragRef.current = {
          pointerId: event.pointerId,
          edge,
          startX: event.clientX,
          startWidth: effectiveWidthPx,
          minWidthPx,
          maxWidthPx,
        };
        setActiveEdge(edge);
        useUiStore.getState().setChatContentWidthDraftPx(effectiveWidthPx);
      },
      [canResize, effectiveWidthPx, maxWidthPx, minWidthPx],
    );

    const handlePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const nextWidth = computeSymmetricDragWidth({
        edge: drag.edge,
        startX: drag.startX,
        clientX: event.clientX,
        startWidth: drag.startWidth,
        minWidthPx: drag.minWidthPx,
        maxWidthPx: drag.maxWidthPx,
      });
      useUiStore.getState().setChatContentWidthDraftPx(nextWidth);
    }, []);

    const handlePointerUp = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const finalWidth = computeSymmetricDragWidth({
        edge: drag.edge,
        startX: drag.startX,
        clientX: event.clientX,
        startWidth: drag.startWidth,
        minWidthPx: drag.minWidthPx,
        maxWidthPx: drag.maxWidthPx,
      });
      dragRef.current = null;
      setActiveEdge(null);
      useUiStore.getState().setChatContentMaxWidthPx(finalWidth);
    }, []);

    const handlePointerCancel = React.useCallback(() => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setActiveEdge(null);
      useUiStore.getState().setChatContentWidthDraftPx(null);
    }, []);

    const handleKeyDown = React.useCallback(
      (edge: 'left' | 'right', event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!canResize) return;
        if (event.key === 'Home') {
          event.preventDefault();
          handleResetWidth();
          return;
        }
        const direction =
          event.key === 'ArrowRight'
            ? edge === 'right'
              ? 1
              : -1
            : event.key === 'ArrowLeft'
              ? edge === 'right'
                ? -1
                : 1
              : 0;
        if (direction === 0) return;
        event.preventDefault();
        const nextWidth = Math.max(
          minWidthPx,
          Math.min(maxWidthPx, effectiveWidthPx + direction * KEYBOARD_RESIZE_STEP_PX),
        );
        useUiStore.getState().setChatContentMaxWidthPx(nextWidth);
      },
      [canResize, effectiveWidthPx, handleResetWidth, maxWidthPx, minWidthPx],
    );

    if (!desktop || !canResize) {
      return null;
    }

    const overlayStyle: React.CSSProperties | undefined =
      columnBoardReservePx > 0
        ? { paddingRight: `${columnBoardReservePx + 24}px` }
        : undefined;

    const handleTitle = `左右拖拽调节对话宽度（双击复位默认 ${defaultWidthPx}px）`;

    return (
      <div
        data-slot="chat-stage-resize-overlay"
        data-dragging={isDragging ? 'true' : 'false'}
        style={overlayStyle}
        className={cn(
          'pointer-events-none absolute inset-0 z-[var(--z-local-float)] flex justify-center px-6 select-none',
          className,
        )}
      >
        <div className="relative h-full w-full" style={maxWidthStyle}>
          {/* 左侧边缘隐式调宽热区 */}
          <div
            data-slot="chat-stage-width-handle-left"
            role="separator"
            aria-orientation="vertical"
            aria-label="左右拖拽调节对话容器宽度"
            aria-valuemin={minWidthPx}
            aria-valuemax={maxWidthPx}
            aria-valuenow={effectiveWidthPx}
            aria-valuetext={`${effectiveWidthPx}px`}
            tabIndex={0}
            title={handleTitle}
            onPointerDown={(event) => handlePointerDown('left', event)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handlePointerCancel}
            onDoubleClick={handleResetWidth}
            onKeyDown={(event) => handleKeyDown('left', event)}
            className="group/chat-handle pointer-events-auto absolute inset-y-6 -left-3 z-[1] flex w-3 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-y-3 left-1/2 w-px -translate-x-1/2 rounded-full bg-primary/25 transition-opacity duration-150',
                isDragging
                  ? 'opacity-100'
                  : 'opacity-0 group-hover/chat-handle:opacity-70 group-focus-visible/chat-handle:opacity-80',
              )}
            />
            <span
              aria-hidden="true"
              className={cn(
                'relative w-[2.5px] rounded-full bg-primary transition-[opacity,height,background-color] duration-150',
                isDragging && activeEdge === 'left'
                  ? 'h-16 opacity-100'
                  : isDragging
                    ? 'h-10 opacity-75'
                    : 'h-9 opacity-0 group-hover/chat-handle:h-14 group-hover/chat-handle:opacity-95 group-focus-visible/chat-handle:h-14 group-focus-visible/chat-handle:opacity-100',
              )}
            />
          </div>

          {/* 右侧边缘隐式调宽热区 */}
          <div
            data-slot="chat-stage-width-handle-right"
            role="separator"
            aria-orientation="vertical"
            aria-label="左右拖拽调节对话容器宽度"
            aria-valuemin={minWidthPx}
            aria-valuemax={maxWidthPx}
            aria-valuenow={effectiveWidthPx}
            aria-valuetext={`${effectiveWidthPx}px`}
            tabIndex={0}
            title={handleTitle}
            onPointerDown={(event) => handlePointerDown('right', event)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handlePointerCancel}
            onDoubleClick={handleResetWidth}
            onKeyDown={(event) => handleKeyDown('right', event)}
            className="group/chat-handle pointer-events-auto absolute inset-y-6 -right-3 z-[1] flex w-3 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-y-3 left-1/2 w-px -translate-x-1/2 rounded-full bg-primary/25 transition-opacity duration-150',
                isDragging
                  ? 'opacity-100'
                  : 'opacity-0 group-hover/chat-handle:opacity-70 group-focus-visible/chat-handle:opacity-80',
              )}
            />
            <span
              aria-hidden="true"
              className={cn(
                'relative w-[2.5px] rounded-full bg-primary transition-[opacity,height,background-color] duration-150',
                isDragging && activeEdge === 'right'
                  ? 'h-16 opacity-100'
                  : isDragging
                    ? 'h-10 opacity-75'
                    : 'h-9 opacity-0 group-hover/chat-handle:h-14 group-hover/chat-handle:opacity-95 group-focus-visible/chat-handle:h-14 group-focus-visible/chat-handle:opacity-100',
              )}
            />
          </div>

          {/* 仅拖拽瞬间浮现的实时像素宽度气泡（非拖拽态彻底隐藏，严守 spec/0008 不常驻度量） */}
          {isDragging ? (
            <span
              data-slot="chat-stage-width-chip"
              aria-live="polite"
              className={cn(
                'pointer-events-none absolute top-3 z-[2] rounded-full border border-primary/30 bg-popover px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-primary shadow-sm transition-opacity duration-150',
                activeEdge === 'left' ? 'left-1.5' : 'right-1.5',
              )}
            >
              {effectiveWidthPx}px
            </span>
          ) : null}
        </div>
      </div>
    );
  },
);
ChatStageResizeHandles.displayName = 'ChatStageResizeHandles';

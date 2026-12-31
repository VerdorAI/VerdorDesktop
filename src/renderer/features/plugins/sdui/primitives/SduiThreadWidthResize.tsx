/**
 * `[Renderer]` 插件详情居中讨论流（`SduiCommentThreadNode`）自定义宽度解析 Hook 与对称隐式拖拽调宽手柄。
 *
 * @remarks
 * 严格对齐主对话舞台 {@link ChatStageResizeHandles}（`chatStageWidth.tsx`）的视觉与交互手感：
 * - 平时完全隐形，不干扰正文留白；
 * - 悬停居中正文左右外缘时显现统一 `ResizeHandle` 垂直药丸与 `cursor-col-resize`；
 * - 拖拽时左右对称按 `2×` 位移 1:1 跟随指针实时伸缩，同步联动顶部就绪卡、正文流与底部回复坞；
 * - 仅拖拽瞬间浮现实时 `px` 宽度气泡，松手后自动隐退并持久化至 `ui.store` / `DesktopPreferences`；
 * - 双击任一边缘手柄或聚焦按 `Home` 即刻复位默认宽度（`840px`）。
 */

import * as React from 'react';
import {
  computeSymmetricDragWidth,
  useDesktopStageResize,
} from '@/app/layout/chatStageWidth';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT,
  PLUGIN_DETAIL_CONTENT_WIDTH_MAX,
  PLUGIN_DETAIL_CONTENT_WIDTH_MIN,
  PLUGIN_DETAIL_HORIZONTAL_GUTTER_PX,
  useUiStore,
} from '@/stores/ui.store';

// ==============================
// 导出宽度钳制解析函数与 Hook 契约
// ==============================

const KEYBOARD_RESIZE_STEP_PX = 20;
const MIN_RESIZE_SLACK_PX = 32;
/** 底部评论回复框相对正文阅读列的水平舒展余量（左右各宽 12px；最宽时与底部 12px y 轴留白一致）。 */
export const PLUGIN_DETAIL_COMPOSER_EXTRA_WIDTH_PX = 24;

/** {@link resolveEffectivePluginDetailWidth} 的解析结果。 */
export interface ResolvedPluginDetailWidth {
  /** 默认基线宽度（`840px`）。 */
  readonly defaultWidthPx: number;
  /** 当前容器下允许收缩的下限宽度（像素）。 */
  readonly minWidthPx: number;
  /** 当前容器下允许拉伸的上限宽度（像素）。 */
  readonly maxWidthPx: number;
  /** 当前真正生效的像素宽度（已融合草稿态、持久偏好与容器上限钳制）。 */
  readonly effectiveWidthPx: number;
  /** 当前容器是否具备足够水平余量以启用边缘拖拽调宽。 */
  readonly canResize: boolean;
  /** 当前是否处于活跃拖拽中（用于仅拖拽期显示 `px` 气泡）。 */
  readonly isDragging: boolean;
}

/** {@link usePluginDetailStageWidth} 返回值。 */
export interface PluginDetailStageWidthState extends ResolvedPluginDetailWidth {
  /** 可直接挂在 `mx-auto w-full` 居中正文列上的内联 `maxWidth` 样式。 */
  readonly maxWidthStyle: React.CSSProperties;
  /** 底部评论回复坞的内联 `maxWidth` 样式（比正文列略宽 `24px`，最宽时与 `12px` 底部 y 轴留白齐平）。 */
  readonly composerMaxWidthStyle: React.CSSProperties;
}

/**
 * 依据持久化自定义宽度、实时拖拽草稿宽度与容器实测可用宽度，计算插件详情居中正文列的最终生效宽度。
 */
export function resolveEffectivePluginDetailWidth(params: {
  readonly persistedWidthPx: number | null;
  readonly draftWidthPx: number | null;
  readonly containerWidthPx: number;
}): ResolvedPluginDetailWidth {
  const { persistedWidthPx, draftWidthPx, containerWidthPx } = params;
  const hasMeasuredContainer = Number.isFinite(containerWidthPx) && containerWidthPx > 0;
  const availableInnerPx = hasMeasuredContainer
    ? Math.max(0, Math.floor(containerWidthPx) - PLUGIN_DETAIL_HORIZONTAL_GUTTER_PX)
    : PLUGIN_DETAIL_CONTENT_WIDTH_MAX;

  const maxWidthPx = hasMeasuredContainer
    ? Math.min(PLUGIN_DETAIL_CONTENT_WIDTH_MAX, availableInnerPx)
    : PLUGIN_DETAIL_CONTENT_WIDTH_MAX;
  const minWidthPx = Math.min(PLUGIN_DETAIL_CONTENT_WIDTH_MIN, maxWidthPx);
  const isDragging = typeof draftWidthPx === 'number' && Number.isFinite(draftWidthPx);
  const desiredWidthPx = isDragging
    ? draftWidthPx
    : typeof persistedWidthPx === 'number' && Number.isFinite(persistedWidthPx)
      ? persistedWidthPx
      : PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT;

  const effectiveWidthPx =
    maxWidthPx > 0
      ? Math.max(minWidthPx, Math.min(maxWidthPx, Math.round(desiredWidthPx)))
      : PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT;

  const canResize =
    hasMeasuredContainer && maxWidthPx >= PLUGIN_DETAIL_CONTENT_WIDTH_MIN + MIN_RESIZE_SLACK_PX;

  return {
    defaultWidthPx: PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT,
    minWidthPx,
    maxWidthPx,
    effectiveWidthPx,
    canResize,
    isDragging,
  };
}

/**
 * 订阅容器实测宽度（`ResizeObserver`）与 `ui.store` 插件详情列宽偏好，返回实时生效宽度与 `maxWidthStyle`。
 */
export function usePluginDetailStageWidth(
  containerRef: React.RefObject<HTMLElement | null>,
  containerWidthOverride?: number,
): PluginDetailStageWidthState {
  const persistedWidthPx = useUiStore((s) => s.pluginDetailContentMaxWidthPx);
  const draftWidthPx = useUiStore((s) => s.pluginDetailContentWidthDraftPx);
  const [measuredWidthPx, setMeasuredWidthPx] = React.useState(0);

  React.useEffect(() => {
    if (typeof containerWidthOverride === 'number') return;
    const el = containerRef.current;
    if (!el) return;

    const update = (next: number) => {
      const rounded = Math.round(next);
      setMeasuredWidthPx((prev) => (prev === rounded ? prev : rounded));
    };

    if (typeof el.getBoundingClientRect === 'function') {
      const initialWidth = el.getBoundingClientRect().width;
      if (initialWidth > 0) {
        update(initialWidth);
      }
    }

    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      update(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, containerWidthOverride]);

  const effectiveContainerWidth =
    typeof containerWidthOverride === 'number' ? containerWidthOverride : measuredWidthPx;

  const resolved = React.useMemo(
    () =>
      resolveEffectivePluginDetailWidth({
        persistedWidthPx,
        draftWidthPx,
        containerWidthPx: effectiveContainerWidth,
      }),
    [draftWidthPx, effectiveContainerWidth, persistedWidthPx],
  );

  const maxWidthStyle = React.useMemo<React.CSSProperties>(
    () => ({ maxWidth: `${resolved.effectiveWidthPx}px` }),
    [resolved.effectiveWidthPx],
  );
  const composerMaxWidthStyle = React.useMemo<React.CSSProperties>(
    () => ({
      maxWidth: `${resolved.effectiveWidthPx + PLUGIN_DETAIL_COMPOSER_EXTRA_WIDTH_PX}px`,
    }),
    [resolved.effectiveWidthPx],
  );

  return {
    ...resolved,
    maxWidthStyle,
    composerMaxWidthStyle,
  };
}

// ==============================
// 导出详情居中正文左右边缘隐式拖拽手柄组件
// ==============================

/** {@link SduiThreadWidthResizeHandles} 组件属性。 */
export interface SduiThreadWidthResizeHandlesProps {
  /** 由 {@link usePluginDetailStageWidth} 解析出的实时宽度状态。 */
  readonly widthState: PluginDetailStageWidthState;
  /** 覆盖桌面端断点探测（供测试确定性注入）。 */
  readonly desktop?: boolean;
  /** 追加至外层覆盖容器的额外类名。 */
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
 * `[Renderer]` 插件详情页居中正文与回复坞左右外缘隐式拖拽调宽手柄层。
 */
export const SduiThreadWidthResizeHandles: React.FC<SduiThreadWidthResizeHandlesProps> =
  React.memo(function SduiThreadWidthResizeHandles({
    widthState,
    desktop: desktopOverride,
    className,
  }) {
    const { t } = useAppTranslation('rightSide');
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
    } = widthState;

    const dragRef = React.useRef<WidthDragSession | null>(null);
    const [activeEdge, setActiveEdge] = React.useState<'left' | 'right' | null>(null);

    React.useEffect(() => {
      return () => {
        if (dragRef.current) {
          dragRef.current = null;
          useUiStore.getState().setPluginDetailContentWidthDraftPx(null);
        }
      };
    }, []);

    const handleResetWidth = React.useCallback(() => {
      dragRef.current = null;
      setActiveEdge(null);
      useUiStore.getState().resetPluginDetailContentMaxWidthPx();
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
        useUiStore.getState().setPluginDetailContentWidthDraftPx(effectiveWidthPx);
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
      useUiStore.getState().setPluginDetailContentWidthDraftPx(nextWidth);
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
      useUiStore.getState().setPluginDetailContentMaxWidthPx(finalWidth);
    }, []);

    const handlePointerCancel = React.useCallback(() => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setActiveEdge(null);
      useUiStore.getState().setPluginDetailContentWidthDraftPx(null);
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
        useUiStore.getState().setPluginDetailContentMaxWidthPx(nextWidth);
      },
      [canResize, effectiveWidthPx, handleResetWidth, maxWidthPx, minWidthPx],
    );

    if (!desktop || !canResize) {
      return null;
    }

    const handleTitle = t('sdui.thread.widthHandleTitle', { width: defaultWidthPx });
    const handleAria = t('sdui.thread.widthHandleAria');

    return (
      <div
        data-slot="sdui-thread-width-resize-overlay"
        data-dragging={isDragging ? 'true' : 'false'}
        className={cn(
          'pointer-events-none absolute inset-0 z-[var(--z-local-float)] flex justify-center px-6 select-none',
          className,
        )}
      >
        <div className="relative h-full w-full" style={maxWidthStyle}>
          <ResizeHandle
            orientation="vertical"
            active={isDragging && activeEdge === 'left'}
            data-slot="sdui-thread-width-handle-left"
            aria-label={handleAria}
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
            className="pointer-events-auto absolute inset-y-6 -left-3 z-[1] w-3"
          />

          <ResizeHandle
            orientation="vertical"
            active={isDragging && activeEdge === 'right'}
            data-slot="sdui-thread-width-handle-right"
            aria-label={handleAria}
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
            className="pointer-events-auto absolute inset-y-6 -right-3 z-[1] w-3"
          />

          {isDragging ? (
            <span
              data-slot="sdui-thread-width-chip"
              aria-live="polite"
              className={cn(
                'pointer-events-none absolute top-3 z-[2] rounded-full border border-emphasis/30 bg-popover px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-emphasis shadow-sm transition-opacity duration-150',
                activeEdge === 'left' ? 'left-1.5' : 'right-1.5',
              )}
            >
              {effectiveWidthPx}px
            </span>
          ) : null}
        </div>
      </div>
    );
  });
SduiThreadWidthResizeHandles.displayName = 'SduiThreadWidthResizeHandles';

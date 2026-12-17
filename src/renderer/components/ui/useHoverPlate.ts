/**
 * `[Renderer]` 列表行间滑动高亮底板（Hover Plate）轻量控制器。
 *
 * @remarks
 * 复用与模型选择框（`ModelConfigPopover`）同源的 GPU 合成层滑板交互模型：
 * - 鼠标从外部首次进入列表时，滑板瞬时锚定目标行后柔和淡入，杜绝从 `(0, 0)` 飞入的突兀感；
 * - 鼠标在行间移动时，通过 `transform: translate3d(...)` + `height` + `width` 丝滑跟随；
 * - 鼠标离开列表或列表结构折叠变化时柔和淡出隐藏，全程零 React 状态重渲染。
 */

import * as React from 'react';

// ==============================
// 导出行间滑板 Hook 返回契约与实现
// ==============================

/**
 * {@link useHoverPlate} 返回的容器/滑板 Ref 与定位动作句柄。
 */
export interface HoverPlateHandle {
  /** 绑定至包含滑板与所有目标行的 `relative` 定位容器。 */
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  /** 绑定至绝对定位高亮滑板节点（`pointer-events-none absolute top-0 left-0`）。 */
  readonly plateRef: React.RefObject<HTMLDivElement | null>;
  /** 将高亮滑板平滑移动至指定目标行元素。 */
  readonly moveTo: (target: HTMLElement | null) => void;
  /** 柔和淡出隐藏高亮滑板。 */
  readonly hide: () => void;
}

/**
 * `[Renderer]` 驱动侧边栏导航、对话列表与归档列表的丝滑行间滑板 hover 动效。
 */
export function useHoverPlate({ coalesce = false }: { coalesce?: boolean } = {}): HoverPlateHandle {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const plateRef = React.useRef<HTMLDivElement | null>(null);
  const visibleRef = React.useRef(false);
  const pending = React.useRef<HTMLElement | null>(null);
  const frame = React.useRef<number | null>(null);
  const cancelPending = React.useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    pending.current = null;
  }, []);
  React.useEffect(() => cancelPending, [cancelPending]);

  const hide = React.useCallback(() => {
    cancelPending();
    const plate = plateRef.current;
    visibleRef.current = false;
    if (!plate) return;
    plate.style.opacity = '0';
  }, [cancelPending]);

  const position = React.useCallback((target: HTMLElement | null) => {
    const container = containerRef.current;
    const plate = plateRef.current;
    if (!container || !plate || !target) {
      hide();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    if (targetRect.width <= 0 || targetRect.height <= 0) {
      hide();
      return;
    }

    const x = targetRect.left - containerRect.left - container.clientLeft + container.scrollLeft;
    const y = targetRect.top - containerRect.top - container.clientTop + container.scrollTop;
    const applyGeometry = () => {
      plate.style.width = `${targetRect.width}px`;
      plate.style.height = `${targetRect.height}px`;
      plate.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    };

    if (!visibleRef.current) {
      // 首次进入列表时先瞬时落位再淡入，避免滑板从左上角或上次停留处长距离飞跃
      plate.style.transition = 'none';
      applyGeometry();
      void plate.getBoundingClientRect();
      plate.style.transition = '';
    } else {
      applyGeometry();
    }

    visibleRef.current = true;
    plate.style.opacity = '1';
  }, [hide]);

  // 同一帧快速跨过多行时只测量最后一行，不让前一行的样式写入触发下一行的同步布局。
  const moveTo = React.useCallback((target: HTMLElement | null) => {
    if (!coalesce || !target) return position(target);
    pending.current = target;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      const row = pending.current;
      frame.current = null;
      pending.current = null;
      position(row && containerRef.current?.contains(row) ? row : null);
    });
  }, [coalesce, position]);

  return { containerRef, plateRef, moveTo, hide };
}

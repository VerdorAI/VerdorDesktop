/**
 * `[Renderer]` 列表行间滑动高亮底板（Hover Plate）轻量控制器。
 *
 * @remarks
 * 复用与模型选择框（`ModelConfigPopover`）同源的 GPU 合成层滑板交互模型（遵循 `spec/0008` 与 `BUG 0167`）：
 * - 鼠标从外部首次进入列表时，滑板瞬时锚定目标行后柔和淡入，杜绝从 `(0, 0)` 飞入的突兀感；
 * - 缓存上次写入的 `width` / `height`，恒高恒宽列表连续滑过期间跳过非合成层宽高写入，纯走 GPU `translate3d(...)`；
 * - 显隐期间按需挂载与回收 `will-change: transform, opacity`，离开列表淡出结束后及时释放合成层显存，全程零 React 重渲染。
 */

import * as React from 'react';

// ==============================
// 导出行间滑板 Hook 配置、返回契约与实现
// ==============================

/**
 * {@link useHoverPlate} 可选配置项。
 */
export interface UseHoverPlateOptions {
  /**
   * 是否在同一动画帧内合并多次 `moveTo` 测量（默认 `false`，`mouseenter` 当帧即刻启动以实现零帧滞后跟手）。
   *
   * @defaultValue false
   */
  readonly coalesce?: boolean;
}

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

// ==============================
// 私有常量
// ==============================

/** 宽高缓存容差（px），用于吸收子像素浮点抖动并避免恒高行重复写入 `width` / `height`。 */
const SIZE_EPSILON_PX = 0.25;
/** 滑板淡出后回收 `will-change` 的等待时长（ms，略大于 `150ms` 淡出时长）。 */
const WILL_CHANGE_RELEASE_DELAY_MS = 180;

/**
 * `[Renderer]` 驱动侧边栏导航、对话列表、文件树与归档列表的丝滑行间滑板 hover 动效。
 */
export function useHoverPlate({ coalesce = false }: UseHoverPlateOptions = {}): HoverPlateHandle {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const plateRef = React.useRef<HTMLDivElement | null>(null);
  const visibleRef = React.useRef(false);
  const lastWidthRef = React.useRef<number | null>(null);
  const lastHeightRef = React.useRef<number | null>(null);
  const pending = React.useRef<HTMLElement | null>(null);
  const frame = React.useRef<number | null>(null);
  const releaseWillChangeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelReleaseWillChange = React.useCallback(() => {
    if (releaseWillChangeTimerRef.current !== null) {
      clearTimeout(releaseWillChangeTimerRef.current);
      releaseWillChangeTimerRef.current = null;
    }
  }, []);

  const cancelPending = React.useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    pending.current = null;
  }, []);

  React.useEffect(
    () => () => {
      cancelPending();
      cancelReleaseWillChange();
    },
    [cancelPending, cancelReleaseWillChange],
  );

  const hide = React.useCallback(() => {
    cancelPending();
    cancelReleaseWillChange();
    const plate = plateRef.current;
    visibleRef.current = false;
    if (!plate) return;
    plate.style.opacity = '0';
    releaseWillChangeTimerRef.current = setTimeout(() => {
      releaseWillChangeTimerRef.current = null;
      if (!visibleRef.current && plateRef.current) {
        plateRef.current.style.willChange = '';
      }
    }, WILL_CHANGE_RELEASE_DELAY_MS);
  }, [cancelPending, cancelReleaseWillChange]);

  const position = React.useCallback(
    (target: HTMLElement | null) => {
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

      cancelReleaseWillChange();

      const x = targetRect.left - containerRect.left - container.clientLeft + container.scrollLeft;
      const y = targetRect.top - containerRect.top - container.clientTop + container.scrollTop;
      const width = targetRect.width;
      const height = targetRect.height;

      const applyGeometry = () => {
        if (
          lastWidthRef.current === null ||
          Math.abs(width - lastWidthRef.current) > SIZE_EPSILON_PX
        ) {
          plate.style.width = `${width}px`;
          lastWidthRef.current = width;
        }
        if (
          lastHeightRef.current === null ||
          Math.abs(height - lastHeightRef.current) > SIZE_EPSILON_PX
        ) {
          plate.style.height = `${height}px`;
          lastHeightRef.current = height;
        }
        plate.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      };

      if (plate.style.willChange !== 'transform, opacity') {
        plate.style.willChange = 'transform, opacity';
      }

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
    },
    [cancelReleaseWillChange, hide],
  );

  const moveTo = React.useCallback(
    (target: HTMLElement | null) => {
      if (!coalesce || !target) return position(target);
      pending.current = target;
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        const row = pending.current;
        frame.current = null;
        pending.current = null;
        position(row && containerRef.current?.contains(row) ? row : null);
      });
    },
    [coalesce, position],
  );

  return { containerRef, plateRef, moveTo, hide };
}

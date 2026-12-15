/**
 * `[Renderer]` 零弹跳一次成型丝绒折叠原语（CSS Grid `0fr ↔ 1fr` + `display: flow-root`）。
 *
 * @remarks
 * 严格遵循 `design/0052`（ADR）与 `spec/0020`：
 * - 彻底废除 `scaleY` 压扁缩放与 `scrollHeight` 估高末帧切 `height: auto` 的回弹隐患；
 * - 由浏览器在每一帧实时计算精确固有高度，动画终帧与稳态 `1fr` 像素差恒为 `0.00px`；
 * - 支持 `railAware`（`-30px` / `+30px`）与 `tailClip`（`-4px` / `+4px`）左延裁剪，全程免切 `overflow`；
 * - 零业务 Store 耦合（仅通过 `useUiStore` 读取全局动效档位或接受显式 `motionMode` 覆写）。
 */

import * as React from 'react';
import { createVelvetCollapsePreset } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';

// ==============================
// 导出丝绒折叠组件属性契约
// ==============================

/**
 * {@link VelvetCollapse} 组件属性。
 */
export interface VelvetCollapseProps {
  /** 当前是否处于展开态；`true` 对应 `1fr`，`false` 对应 `0fr`。 */
  readonly open: boolean;
  /** 折叠区内容；建议首尾子元素避免使用垂直 `margin`（统一用 `padding`/`gap`）。 */
  readonly children: React.ReactNode;
  /**
   * 链内轨道左延模式：外层 `-30px`、内层 `+30px`，
   * 使 `x = 12px` 主轴圆点与 `2.5px` 光环全程落在裁剪框内，无需切换 `overflow`。
   */
  readonly railAware?: boolean;
  /**
   * 尾徽章左延呼吸余量模式：外层 `-4px`、内层 `+4px`，
   * 防止 `22px` 大圆外圈转弧与光环贴边裁切。
   */
  readonly tailClip?: boolean;
  /** 仅在首次打开后才挂载子节点，减轻长会话默认收起组的初始子树开销。 */
  readonly lazyMount?: boolean;
  /** 显式覆写动效档位（测试或隔离上下文可选传入）。 */
  readonly motionMode?: ResolvedMotionMode;
  /** 展开或收起过渡稳定落定后的回调（供外层虚拟化索引做一次权威高度回写）。 */
  readonly onSettled?: (open: boolean) => void;
  /** 追加至外层容器的样式类名。 */
  readonly className?: string;
  /** 追加至内层裁剪容器的样式类名。 */
  readonly innerClassName?: string;
  /** 可选自定义 `data-slot` 标识，默认 `'velvet-collapse'`。 */
  readonly dataSlot?: string;
}

// ==============================
// 导出零弹跳一次成型丝绒折叠组件
// ==============================

/**
 * `[Renderer]` 基于 CSS Grid `0fr ↔ 1fr` 与 `display: flow-root` 的零弹跳物理高度折叠容器。
 */
export const VelvetCollapse: React.FC<VelvetCollapseProps> = React.memo(function VelvetCollapse({
  open,
  children,
  railAware = false,
  tailClip = false,
  lazyMount = false,
  motionMode,
  onSettled,
  className,
  innerClassName,
  dataSlot = 'velvet-collapse',
}) {
  const storeMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const preset = React.useMemo(
    () => createVelvetCollapsePreset(motionMode ?? storeMotionMode, isWindowVisible),
    [motionMode, storeMotionMode, isWindowVisible],
  );

  const [hasMountedOnce, setHasMountedOnce] = React.useState(open);
  React.useEffect(() => {
    if (open && !hasMountedOnce) {
      setHasMountedOnce(true);
    }
  }, [open, hasMountedOnce]);

  const prevOpenRef = React.useRef(open);
  React.useEffect(() => {
    if (prevOpenRef.current === open) return;
    prevOpenRef.current = open;
    if (!preset.enabled && onSettled) {
      onSettled(open);
    }
  }, [open, preset.enabled, onSettled]);

  const handleTransitionEnd = React.useCallback(
    (event: React.TransitionEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.propertyName !== 'grid-template-rows' && event.propertyName !== 'opacity') return;
      onSettled?.(open);
    },
    [onSettled, open],
  );

  const shouldRenderChildren = !lazyMount || open || hasMountedOnce;

  return (
    <div
      data-slot={dataSlot}
      data-open={open ? 'true' : 'false'}
      data-rail-aware={railAware ? 'true' : 'false'}
      data-tail-clip={tailClip ? 'true' : 'false'}
      data-motion-effective={preset.effectiveMode}
      aria-hidden={!open}
      onTransitionEnd={handleTransitionEnd}
      className={cn('verdor-velvet-collapse', className)}
    >
      <div className={cn('verdor-velvet-collapse-inner', innerClassName)}>
        {shouldRenderChildren ? children : null}
      </div>
    </div>
  );
});

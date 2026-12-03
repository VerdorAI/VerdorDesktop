import * as React from 'react';
import { PetMoodIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { usePetMood } from './usePetMood';

// ==============================
// 导出组件属性接口
// ==============================

/**
 * {@link PetWidget} 静伴挂件的组件属性。
 */
export interface PetWidgetProps {
  /**
   * 展示形态变体：`'compact'` 用于状态栏紧凑停靠，`'sidebar'` 渲染侧栏单行伴随条目。
   *
   * @defaultValue `'sidebar'`
   */
  variant?: 'sidebar' | 'compact';
  /**
   * 是否响应 `pet.store` 中的 `placement === 'hidden'` 设置并自动折叠隐藏组件。
   *
   * @defaultValue `true`
   */
  respectPlacement?: boolean;
  /** 可选自定义点击回调；未传入时默认调用 `cyclePreviewMood()` 轮流预览六态情绪。 */
  onClick?: () => void;
  /** 追加至根 `<button>` 元素的自定义样式类名。 */
  className?: string;
}

// ==============================
// 导出静伴挂件组件
// ==============================

/**
 * `[Renderer]` 幽篁灵静伴挂件（0fps 零功耗静默停靠组件）。
 *
 * @remarks
 * 严格对齐 `0006-desktop-workbench-v1.html`（L363-376）与 `design/0006 §4` 视觉规范：
 * - **双形态支持**：通过 `variant` 在侧栏行级形态（`'sidebar'`）与底栏紧凑胶囊形态（`'compact'`）间切换；
 * - **可见性控制**：当 `respectPlacement` 为 `true`（默认）且 Store 处于 `'hidden'` 停靠态时返回 `null`；
 * - **无障碍与交互**：渲染为原生 `<button type="button">`，携带包含中文状态描述的 `aria-label` 与 `title`
 *   悬浮提示（存在 `bubbleText` 时优先拼接展示气泡正文）。
 *
 * @param props - 组件配置属性，详见 {@link PetWidgetProps}
 * @returns 渲染后的挂件按钮元素，或处于隐藏状态时返回 `null`
 */
export const PetWidget: React.FC<PetWidgetProps> = ({
  variant = 'sidebar',
  respectPlacement = true,
  onClick,
  className,
}) => {
  const { mood, label, placement, bubbleText, cyclePreviewMood } = usePetMood();

  if (respectPlacement && placement === 'hidden') {
    return null;
  }

  const handleClick = () => {
    if (onClick) {
      onClick();
    } else {
      cyclePreviewMood();
    }
  };

  const tooltip = bubbleText
    ? `幽篁灵 · ${label}：${bubbleText}`
    : `幽篁灵 · ${label}（点击切换状态预览）`;

  if (variant === 'compact') {
    return (
      <button
        type="button"
        onClick={handleClick}
        title={tooltip}
        aria-label={`幽篁灵状态：${label}`}
        className={cn(
          'inline-flex h-6 items-center gap-1.5 rounded-md px-1.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
          className,
        )}
      >
        <PetMoodIcon mood={mood} size={16} />
        <span className="truncate">{label}</span>
        <span className="font-mono text-[10.5px] opacity-65 tabular">0fps</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={tooltip}
      aria-label={`幽篁灵 · ${label}`}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-sidebar-accent',
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <PetMoodIcon mood={mood} size={20} className="shrink-0" />
        <span className="truncate text-[12.5px] text-muted-foreground">
          幽篁灵 · {label}
        </span>
      </span>
      <span className="shrink-0 font-mono text-[11px] text-muted-foreground/70 tabular">
        0fps
      </span>
    </button>
  );
};
PetWidget.displayName = 'PetWidget';

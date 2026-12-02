import * as React from 'react';
import { PetMoodIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { usePetMood } from './usePetMood';

export interface PetWidgetProps {
  /** Compact variant for StatusBar docking; default renders sidebar one-line companion row. */
  variant?: 'sidebar' | 'compact';
  /** Respect `pet.store.placement === 'hidden'` by collapsing the widget (default true). */
  respectPlacement?: boolean;
  /** Optional custom click handler; defaults to cycling the 6-state mood preview. */
  onClick?: () => void;
  className?: string;
}

/**
 * 幽篁灵静伴挂件（0fps 零功耗静默停靠）.
 * Strictly aligned with `0006-desktop-workbench-v1.html` L363-376 & `design/0006 §4`.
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

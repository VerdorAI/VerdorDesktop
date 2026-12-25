/**
 * `[Renderer]` 全软件统一标签胶囊原语（`design/0082`）。
 *
 * @remarks
 * - 零业务 Store 耦合，统一用于侧栏、全部项目、单项目详情、虚拟工作区与同屏双栏「标签管理」；
 * - 图标走 {@link TagLucideIcon} 支持全套 Lucide 动态加载，色系 100% 绑定幽篁 6 档纸墨语义 Token。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TagLucideIcon, resolveTagColorOption } from './tag-registry';

// ==============================
// 导出属性契约与统一标签胶囊组件
// ==============================

/** 标签胶囊尺寸档位。 */
export type TagPillSize = 'sm' | 'md' | 'lg';

/** {@link TagPill} 组件输入属性。 */
export interface TagPillProps {
  /** 标签展示名称。 */
  readonly name: string;
  /** Lucide kebab-case 图标短名（默认 `'tag'`）。 */
  readonly icon?: string | null;
  /** 6 档纸墨语义色标识（默认 `'neutral'`）。 */
  readonly colorToken?: string | null;
  /** 尺寸档位：`sm`（紧凑列表行）、`md`（标准胶囊）、`lg`（详情顶栏大胶囊）。 */
  readonly size?: TagPillSize;
  /** 是否处于激活/选中态（用于筛选条与矩阵多选）。 */
  readonly active?: boolean;
  /** 可选右侧计数徽标。 */
  readonly count?: number;
  /** 点击胶囊时的回调；传入后自动渲染为可交互按钮。 */
  readonly onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  /** 可选移除回调；传入后右侧渲染 `×` 按钮。 */
  readonly onRemove?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** 移除按钮无障碍提示。 */
  readonly removeAriaLabel?: string;
  /** 禁用交互。 */
  readonly disabled?: boolean;
  /** 可选悬浮提示。 */
  readonly title?: string;
  /** 可选外部类名。 */
  readonly className?: string;
  /** 稳定测试标记。 */
  readonly dataSlot?: string;
}

const SIZE_CLASSES: Record<TagPillSize, { readonly root: string; readonly icon: string }> = {
  sm: {
    root: 'h-5 gap-1 px-1.5 text-[11px] rounded-md',
    icon: 'size-3',
  },
  md: {
    root: 'h-6 gap-1.5 px-2 text-[12px] rounded-md',
    icon: 'size-3.5',
  },
  lg: {
    root: 'h-7 gap-1.5 px-2.5 text-[13px] font-medium rounded-lg',
    icon: 'size-3.5',
  },
};

/**
 * `[Renderer]` 统一标签胶囊原语（全套 Lucide 图标 + 6 档纸墨语义色）。
 */
export const TagPill: React.FC<TagPillProps> = ({
  name,
  icon,
  colorToken,
  size = 'md',
  active = false,
  count,
  onClick,
  onRemove,
  removeAriaLabel,
  disabled = false,
  title,
  className,
  dataSlot = 'tag-pill',
}) => {
  const color = resolveTagColorOption(colorToken);
  const sizeSpec = SIZE_CLASSES[size];
  const interactive = Boolean(onClick) && !disabled;

  const baseClasses = cn(
    color.pillClassName,
    'inline-flex max-w-full shrink-0 items-center leading-none whitespace-nowrap tx-fast',
    sizeSpec.root,
    interactive && 'cursor-pointer hover:brightness-95 dark:hover:brightness-110',
    active && 'ring-1.5 ring-emphasis/65 ring-offset-1 ring-offset-background',
    disabled && 'opacity-60',
    onRemove && 'pr-1',
    className,
  );

  const innerContent = (
    <>
      <TagLucideIcon
        name={icon}
        className={cn('shrink-0', sizeSpec.icon)}
        strokeWidth={1.85}
        aria-hidden="true"
      />
      <span className="max-w-[168px] truncate">{name}</span>
      {typeof count === 'number' ? (
        <span className="ml-0.5 text-[10.5px] opacity-75 tabular-nums">{count}</span>
      ) : null}
    </>
  );

  if (onClick && !onRemove) {
    return (
      <button
        type="button"
        disabled={disabled}
        title={title ?? name}
        data-slot={dataSlot}
        data-active={active ? 'true' : undefined}
        onClick={onClick}
        className={baseClasses}
      >
        {innerContent}
      </button>
    );
  }

  return (
    <span
      title={title ?? name}
      data-slot={dataSlot}
      data-active={active ? 'true' : undefined}
      onClick={interactive ? onClick : undefined}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onClick?.(event as unknown as React.MouseEvent<HTMLElement>);
              }
            }
          : undefined
      }
      className={baseClasses}
    >
      {innerContent}
      {onRemove ? (
        <button
          type="button"
          disabled={disabled}
          aria-label={removeAriaLabel ?? `移除标签「${name}」`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove(event);
          }}
          className="ml-0.5 inline-flex size-4 cursor-pointer items-center justify-center rounded-sm opacity-75 tx-fast hover:bg-foreground/10 hover:opacity-100 disabled:pointer-events-none"
        >
          <X className="size-2.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
};

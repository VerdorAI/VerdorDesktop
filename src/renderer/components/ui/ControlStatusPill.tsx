/**
 * `[Renderer]` 通用人机共驾悬浮状态胶囊原语。
 *
 * @remarks
 * 从内置浏览器胶囊中抽离出的纯展示与交互原语，复用 `.verdor-browser-dof-pill`
 * 光学毛玻璃视觉语义，不绑定任何浏览器专属文案或 Store，供浏览器面板与电脑控制提示共同复用。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出通用状态胶囊属性与组件
// ==============================

/** 通用状态胶囊的光学语义色调枚举（与 `.verdor-browser-dof-pill[data-pill-tone]` 对齐）。 */
export type ControlStatusPillTone =
  | 'agent_controlled'
  | 'agent_standby'
  | 'paused_by_human'
  | 'paused_by_devtools'
  | 'annotating'
  | 'neutral'
  | 'destructive';

/** 状态胶囊右侧渲染的单枚交互动作描述。 */
export interface ControlStatusPillAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly variant?: 'default' | 'primary';
  readonly disabled?: boolean;
  readonly dataSlot?: string;
  /** 为 `true` 时渲染为 24×24 紧凑纯图标按钮，文案放入 `aria-label` 与 `title`。 */
  readonly iconOnly?: boolean;
  readonly onClick?: () => void;
}

/** {@link ControlStatusPill} 组件输入属性。 */
export interface ControlStatusPillProps {
  /** 视觉色调：驱动边框光晕与状态圆点语义。 */
  readonly tone: ControlStatusPillTone;
  /** 主提示文案。 */
  readonly statusText: string;
  /** 可选前置图标插槽。 */
  readonly leadingIcon?: React.ReactNode;
  /** 右侧按钮组列表。 */
  readonly actions?: readonly ControlStatusPillAction[];
  /** 为 `true` 时统一将右侧动作渲染为紧凑纯图标按钮，并展示纤细分隔线。 */
  readonly iconOnlyActions?: boolean;
  /** 自定义容器 `data-slot` 标识，默认 `'control-status-pill'`。 */
  readonly dataSlot?: string;
  /** 是否在 `agent_controlled` 状态下显示呼吸脉冲（默认 `true`）。 */
  readonly pulseDot?: boolean;
  /** 外层附加类名。 */
  readonly className?: string;
}

const pillActionButton =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border/80 bg-background/85 px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:cursor-not-allowed';

const pillPrimaryButton =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:cursor-not-allowed';

const pillIconActionButton =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:cursor-not-allowed';

const pillIconPrimaryButton =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:cursor-not-allowed';

/**
 * `[Renderer]` 零业务耦合的通用毛玻璃状态控制条组件（遵守 `spec/0015` 8px/6px 同心圆角规范）。
 */
export const ControlStatusPill: React.FC<ControlStatusPillProps> = ({
  tone,
  statusText,
  leadingIcon,
  actions = [],
  iconOnlyActions = false,
  dataSlot = 'control-status-pill',
  pulseDot = true,
  className,
}) => {
  const isAgent = tone === 'agent_controlled';
  const isStandby = tone === 'agent_standby' || tone === 'neutral';
  const isHuman = tone === 'paused_by_human';
  const isDevTools = tone === 'paused_by_devtools' || tone === 'destructive';
  const isAnnotating = tone === 'annotating';
  const compactIconMode = iconOnlyActions || (actions.length > 0 && actions.every((a) => a.iconOnly));

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot={dataSlot}
      data-pill-tone={tone}
      className={cn(
        'verdor-browser-dof-pill flex max-w-full items-center rounded-lg text-foreground backdrop-blur-md select-none',
        compactIconMode ? 'gap-2 py-1 pr-1.5 pl-2.5' : 'gap-2.5 py-1.5 pr-2 pl-3',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-2 shrink-0 rounded-full',
          isAgent && (pulseDot ? 'bg-primary animate-pulse' : 'bg-primary'),
          isStandby && 'bg-muted-foreground',
          isHuman && 'bg-amber',
          isDevTools && 'bg-destructive',
          isAnnotating && 'bg-primary',
        )}
      />

      {leadingIcon ?? null}

      <span className="truncate text-[11.5px] font-medium text-foreground">{statusText}</span>

      {actions.length > 0 ? (
        <>
          {compactIconMode ? (
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border/80" />
          ) : null}
          <div className={cn('flex shrink-0 items-center', compactIconMode ? 'gap-1' : 'gap-1.5')}>
            {actions.map((action) => {
              const isIconOnly = Boolean(iconOnlyActions || action.iconOnly);
              const buttonClass = isIconOnly
                ? action.variant === 'primary'
                  ? pillIconPrimaryButton
                  : pillIconActionButton
                : action.variant === 'primary'
                  ? pillPrimaryButton
                  : pillActionButton;
              return (
                <button
                  key={action.id}
                  type="button"
                  data-slot={action.dataSlot}
                  disabled={action.disabled}
                  onClick={action.onClick}
                  aria-label={isIconOnly ? action.label : undefined}
                  title={isIconOnly ? action.label : undefined}
                  className={buttonClass}
                >
                  {action.icon ?? null}
                  {isIconOnly ? null : <span>{action.label}</span>}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
};
ControlStatusPill.displayName = 'ControlStatusPill';

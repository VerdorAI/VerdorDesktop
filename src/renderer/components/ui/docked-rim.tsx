/**
 * `[Renderer]` 悬浮卡片顶沿融合停靠托盘原语（`spec/0015`、`spec/0018`、`design/0038`）。
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// ==============================
// 变体样式定义与导出类型
// ==============================

/**
 * `[Renderer]` {@link DockedRim} 附着于悬浮卡片顶沿的同心圆角轨变体集合。
 *
 * @remarks
 * 统一承载“贴合悬浮卡片顶沿（`rounded-t-xl border border-b-0`）”的计划轨、状态脉搏条、
 * 子代理审批托盘与悬浮上展问答抽屉：
 * - `tone` 支持 `default`（静谧灰）、`destructive`（停滞/异常）与 `amber`（警示）三种语义色调；
 * - `surface` 支持 `default`（实底常驻轨，保持零多余合成模糊开销）与 `glass`（半透明磨砂玻璃悬浮层，
 *   专用于向上覆在 `ChatTimeline` 之上的 Ask 提问浮层）。
 *
 * @defaultValue `tone = 'default'`，`surface = 'default'`
 */
const dockedRimVariants = cva(
  'mx-2.5 overflow-hidden rounded-t-xl border border-b-0 text-[12px] select-none transition-colors',
  {
    variants: {
      tone: {
        default: 'text-foreground',
        destructive: 'text-destructive',
        amber: 'text-foreground',
      },
      surface: {
        default: '',
        glass: 'docked-rim-glass ask-question-glass text-foreground',
      },
    },
    compoundVariants: [
      {
        surface: 'default',
        tone: 'default',
        class: 'border-border/80 bg-muted/92',
      },
      {
        surface: 'default',
        tone: 'destructive',
        class: 'border-destructive/35 bg-destructive/12',
      },
      {
        surface: 'default',
        tone: 'amber',
        class: 'border-amber/35 bg-amber/14',
      },
    ],
    defaultVariants: {
      tone: 'default',
      surface: 'default',
    },
  },
);

/**
 * `[Renderer]` {@link DockedRim} 顶沿轨根容器属性。
 */
export interface DockedRimProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof dockedRimVariants> {}

/**
 * `[Renderer]` {@link DockedRimBody} 向上展开内容区属性。
 */
export interface DockedRimBodyProps extends React.HTMLAttributes<HTMLDivElement> {}

/**
 * `[Renderer]` {@link DockedRimRow} 非折叠态单行状态轨属性。
 */
export interface DockedRimRowProps extends React.HTMLAttributes<HTMLDivElement> {}

/**
 * `[Renderer]` {@link DockedRimTrigger} 可点击展开/收起的顶沿轨触发按钮属性。
 */
export interface DockedRimTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {}

// ==============================
// 导出复合顶沿轨原语组件
// ==============================

/**
 * `[Renderer]` 附着于悬浮输入卡片顶沿的复合顶沿轨根容器。
 *
 * @remarks
 * 组合 {@link DockedRimBody}（可选上展内容区）与 {@link DockedRimTrigger} / {@link DockedRimRow}
 * （底部单行常驻条）使用；默认附带 `data-slot="docked-rim"`，可通过 props 透传覆盖具体业务 slot。
 *
 * @example
 * ```tsx
 * <DockedRim>
 *   {open ? <DockedRimBody>...</DockedRimBody> : null}
 *   <DockedRimTrigger aria-expanded={open} onClick={toggle}>...</DockedRimTrigger>
 * </DockedRim>
 * ```
 */
const DockedRim = React.forwardRef<HTMLDivElement, DockedRimProps>(
  ({ className, tone, surface, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="docked-rim"
      data-rim-surface={surface ?? 'default'}
      {...props}
      className={cn(dockedRimVariants({ tone, surface }), className)}
    />
  ),
);
DockedRim.displayName = 'DockedRim';

/**
 * `[Renderer]` {@link DockedRim} 的向上展开式滚动内容区域（带底部细分割线，限高 `260px`）。
 */
const DockedRimBody = React.forwardRef<HTMLDivElement, DockedRimBodyProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="docked-rim-body"
      className={cn(
        'max-h-[260px] overflow-y-auto border-b border-border/70 bg-card/85 px-3.5 pt-3 pb-2.5 text-[12.5px]',
        className,
      )}
      {...props}
    />
  ),
);
DockedRimBody.displayName = 'DockedRimBody';

/**
 * `[Renderer]` {@link DockedRim} 的单行静态状态内容条（供无展开面板的实时脉搏条复用）。
 */
const DockedRimRow = React.forwardRef<HTMLDivElement, DockedRimRowProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="docked-rim-row"
      className={cn('flex w-full items-center justify-between gap-2.5 px-3.5 py-2', className)}
      {...props}
    />
  ),
);
DockedRimRow.displayName = 'DockedRimRow';

/**
 * `[Renderer]` {@link DockedRim} 的单行可点击触发条按钮（点击向上展开或收起 {@link DockedRimBody}）。
 */
const DockedRimTrigger = React.forwardRef<HTMLButtonElement, DockedRimTriggerProps>(
  ({ className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      data-slot="docked-rim-trigger"
      className={cn(
        'flex w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left text-[12px] tx-fast cursor-pointer hover:bg-muted/75',
        className,
      )}
      {...props}
    />
  ),
);
DockedRimTrigger.displayName = 'DockedRimTrigger';

/** 折叠后的待发卡片背板；最多露出两层，不为后续消息挂载交互控件。 */
export function QueueStackLayers({ count, variant = 'rim', slot }: {
  count: number;
  variant?: 'rim' | 'card';
  slot: string;
}) {
  if (count < 2) return null;
  return (
    <div className="pointer-events-none" aria-hidden="true">
      {count > 2 ? (
        <div data-slot={slot} className={cn('mx-4 h-1.5 rounded-t-lg', variant === 'rim' ? 'bg-background/35' : 'bg-muted/35')} />
      ) : null}
      <div data-slot={slot} className={cn('mx-2 h-1.5 rounded-t-lg', variant === 'rim' ? 'bg-background/60' : 'bg-muted/60')} />
    </div>
  );
}

export { DockedRim, DockedRimBody, DockedRimRow, DockedRimTrigger, dockedRimVariants };

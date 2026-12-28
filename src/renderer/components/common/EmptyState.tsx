/**
 * `[Renderer]` 通用空态占位与轻引导组件（遵守 `spec/0007` 自然语言表达与 `spec/0008` 纸墨留白规范）。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link EmptyState} 空状态占位组件属性。
 */
export interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  /** 可选前置图标节点（自动包裹于 `aria-hidden="true"` 的圆角底框中）。 */
  icon?: React.ReactNode;

  /** 居中主标题内容（必填）。 */
  title: React.ReactNode;

  /** 可选辅助说明文案或引导描述节点。 */
  description?: React.ReactNode;

  /** 可选主操作区插槽（通常传入主按钮或异步动作按钮）。 */
  action?: React.ReactNode;

  /** 可选次要操作插槽（并排展示于 `action` 之后）。 */
  secondaryAction?: React.ReactNode;

  /**
   * 是否使用紧凑间距与较小图标底框（适合侧栏、抽屉与小卡片区域）。
   *
   * @defaultValue false
   */
  compact?: boolean;

  /**
   * 是否渲染卡片外框（`rounded-lg border border-border bg-card`）。
   *
   * @defaultValue false
   */
  bordered?: boolean;
}

// ==============================
// 导出空状态占位组件
// ==============================

/**
 * `[Renderer]` 统一视觉风格的空状态与缺失数据引导组件。
 *
 * @remarks
 * 图标容器自动注入 `aria-hidden="true"`，避免纯装饰性占位图形干扰屏幕阅读器读屏；
 * 主标题与描述文字由调用方提供完整语义。
 *
 * @defaultValue `compact = false`、`bordered = false`
 *
 * @example
 * ```tsx
 * <EmptyState
 *   compact
 *   bordered
 *   icon={<GitBranch className="size-4" />}
 *   title="当前工作区暂无未提交变更"
 *   description="修改代码后可在此查看增量 Diff 或创建快照。"
 * />
 * ```
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  compact = false,
  bordered = false,
  className,
  ...props
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 px-4 py-6' : 'gap-3 px-6 py-10',
        bordered && 'rounded-lg border border-border bg-card',
        className,
      )}
      {...props}
    >
      {icon ? (
        <div
          aria-hidden="true"
          className={cn(
            'flex items-center justify-center rounded-lg bg-muted/75 text-muted-foreground',
            compact ? 'size-9' : 'size-11',
          )}
        >
          {icon}
        </div>
      ) : null}
      <div className="max-w-sm space-y-1">
        <div className="text-[14px] font-medium text-foreground">{title}</div>
        {description ? (
          <p className="text-[13px] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action || secondaryAction ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}

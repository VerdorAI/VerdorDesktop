import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出状态类型与 Props 定义
// ==============================

/**
 * `[Renderer]` {@link StatusIndicator} 支持的五种连接/运行状态标识。
 */
export type StatusKind = 'connected' | 'connecting' | 'warning' | 'error' | 'idle';

/**
 * `[Renderer]` {@link StatusIndicator} 状态圆点指示器属性。
 */
export interface StatusIndicatorProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** 状态枚举值，决定指示圆点颜色、默认脉冲动效与无障碍读屏文本。 */
  status: StatusKind;

  /** 可选紧邻圆点展示的文本标签；未传时将为圆点自动设置中文 `aria-label`。 */
  label?: React.ReactNode;

  /**
   * 指示圆点直径规格：`'sm'`（8px）或 `'md'`（10px）。
   *
   * @defaultValue 'sm'
   */
  size?: 'sm' | 'md';

  /**
   * 是否开启圆点扩散脉冲动效；省略时仅在 `status === 'connecting'` 时自动激活。
   */
  pulse?: boolean;
}

// ==============================
// 私有状态样式与读屏文本映射
// ==============================

// 各状态枚举对应的指示圆点背景色类名。
const STATUS_DOT_CLASS: Record<StatusKind, string> = {
  connected: 'bg-primary',             // 已连接（竹青主色）
  connecting: 'bg-amber',              // 连接建立中（琥珀色）
  warning: 'bg-amber',                 // 降级或需要注意状态
  error: 'bg-destructive',             // 错误或连接中断
  idle: 'bg-muted-foreground/50',      // 空闲或未激活
};

// 无额外 label 文本时自动附着到圆点的中文默认无障碍标签。
const STATUS_DEFAULT_ARIA: Record<StatusKind, string> = {
  connected: '已连接',    // 已连接无障碍读屏文本
  connecting: '连接中',   // 连接中无障碍读屏文本
  warning: '需要注意',    // 警告状态无障碍读屏文本
  error: '异常',          // 错误状态无障碍读屏文本
  idle: '空闲',           // 空闲状态无障碍读屏文本
};

// ==============================
// 导出状态圆点指示器组件
// ==============================

/**
 * `[Renderer]` 节点、守护进程与服务状态指示圆点组件。
 *
 * @remarks
 * - **无障碍策略**：未传入 `label` 时圆点自动挂载中文 `aria-label`（如 `'已连接'`）；
 *   传入 `label` 时圆点自动标记 `aria-hidden="true"`，由可见标签承担完整语义；
 * - **自定义数据属性**：根节点暴露 `data-slot="status-indicator"` 与 `data-status={status}` 便于测试断言与样式钩子。
 *
 * @defaultValue `size = 'sm'`、`pulse = (status === 'connecting')`
 *
 * @example
 * ```tsx
 * <StatusIndicator status="connecting" label="正在握手 Daemon..." />
 * <StatusIndicator status="connected" size="md" />
 * ```
 */
export function StatusIndicator({
  status,
  label,
  size = 'sm',
  pulse,
  className,
  ...props
}: StatusIndicatorProps) {
  const showPulse = pulse ?? status === 'connecting';
  const dotSizeClass = size === 'md' ? 'size-2.5' : 'size-2';

  return (
    <span
      data-slot="status-indicator"
      data-status={status}
      className={cn('inline-flex items-center gap-1.5', className)}
      {...props}
    >
      <span
        aria-label={label ? undefined : STATUS_DEFAULT_ARIA[status]}
        aria-hidden={label ? 'true' : undefined}
        className="relative inline-flex shrink-0 items-center justify-center"
      >
        <span
          className={cn(
            'rounded-full',
            dotSizeClass,
            STATUS_DOT_CLASS[status],
            showPulse && 'opacity-90',
          )}
        />
        {showPulse ? (
          <span
            aria-hidden="true"
            className={cn(
              'absolute inset-0 rounded-full opacity-40 animate-ping',
              STATUS_DOT_CLASS[status],
            )}
          />
        ) : null}
      </span>
      {label !== undefined ? (
        <span className="truncate text-[12.5px] text-muted-foreground">{label}</span>
      ) : null}
    </span>
  );
}

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出类型定义
// ==============================

/** Sheet 懒加载轻量化骨架占位的视觉形态变体。 */
export type SheetLoadingVariant = 'code' | 'document' | 'diff' | 'browser' | 'plugin';

/**
 * {@link SheetContentLoading} 组件属性。
 */
export interface SheetContentLoadingProps {
  /** 内容形态变体，用于呈现贴合目标视图结构的极简占位骨架。 */
  readonly variant: SheetLoadingVariant;

  /** 面向人类阅读的轻提示文案（如「正在读取文件…」）。 */
  readonly label?: string;

  /** 可选附加容器类名。 */
  readonly className?: string;
}

// ==============================
// 私有静态骨架结构配置
// ==============================

const DEFAULT_LABELS: Readonly<Record<SheetLoadingVariant, string>> = {
  code: '正在读取文件…',
  document: '正在准备文档…',
  diff: '正在读取差异…',
  browser: '正在准备页面…',
  plugin: '正在准备内容…',
};

const CODE_BAR_WIDTHS = ['w-2/5', 'w-4/5', 'w-3/5', 'w-11/12', 'w-1/2', 'w-3/4', 'w-2/3'] as const;
const DOC_BAR_WIDTHS = ['w-3/5', 'w-full', 'w-11/12', 'w-4/5', 'w-2/3'] as const;

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` Right Side Sheet 展开过渡期及异步拉取阶段的极轻量 Loading 占位组件。
 *
 * @remarks
 * 设计约束（遵循 `spec/0007` 与 `spec/0008`）：
 * - DOM 节点极简且仅消费语义 Token，在 `.tx-sheet` 宽度过渡期间几乎零 Layout / Paint 成本；
 * - 仅在生效动效模式为 `'full'` 时启用克制脉冲微光与旋转图标，`'reduced'` / `'off'` 档保持静态稳定展示。
 *
 * @param props - 组件属性 {@link SheetContentLoadingProps}
 * @returns 轻量化加载占位区域元素
 */
export const SheetContentLoading: React.FC<SheetContentLoadingProps> = ({
  variant,
  label,
  className,
}) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const animate = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible) === 'full';
  const pulse = animate ? 'animate-pulse' : undefined;
  const displayLabel = label ?? DEFAULT_LABELS[variant];

  return (
    <div
      data-slot="right-sheet-loading"
      data-loading-variant={variant}
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-5 text-xs text-muted-foreground select-none',
        className,
      )}
    >
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2
          className={cn('size-3.5 shrink-0', animate && 'animate-spin')}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span>{displayLabel}</span>
      </div>

      {variant === 'browser' ? (
        <div className="flex min-h-32 flex-1 flex-col gap-3 rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className={cn('h-4 w-2/5 rounded-md bg-muted/70', pulse)} />
          <div className={cn('h-24 w-full rounded-lg bg-muted/45', pulse)} />
          <div className="space-y-2 pt-1">
            <div className={cn('h-3 w-5/6 rounded bg-muted/60', pulse)} />
            <div className={cn('h-3 w-2/3 rounded bg-muted/50', pulse)} />
          </div>
        </div>
      ) : variant === 'diff' ? (
        <div className="space-y-3">
          <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className={cn('mb-3 h-3.5 w-1/3 rounded bg-muted/75', pulse)} />
            <div className="space-y-2">
              <div className={cn('h-3 w-11/12 rounded bg-muted/55', pulse)} />
              <div className={cn('h-3 w-4/5 rounded bg-muted/45', pulse)} />
              <div className={cn('h-3 w-3/4 rounded bg-muted/55', pulse)} />
              <div className={cn('h-3 w-2/3 rounded bg-muted/45', pulse)} />
            </div>
          </div>
          <div className="rounded-lg border border-border/50 bg-muted/15 p-3">
            <div className={cn('mb-2.5 h-3.5 w-1/4 rounded bg-muted/65', pulse)} />
            <div className="space-y-2">
              <div className={cn('h-3 w-5/6 rounded bg-muted/45', pulse)} />
              <div className={cn('h-3 w-3/5 rounded bg-muted/40', pulse)} />
            </div>
          </div>
        </div>
      ) : variant === 'document' ? (
        <div className="max-w-2xl space-y-3">
          <div className={cn('h-5 w-2/5 rounded-md bg-muted/75', pulse)} />
          {DOC_BAR_WIDTHS.map((widthClass, idx) => (
            <div key={idx} className={cn('h-3 rounded bg-muted/55', widthClass, pulse)} />
          ))}
          <div className={cn('mt-2 h-20 w-full rounded-lg bg-muted/35', pulse)} />
        </div>
      ) : variant === 'plugin' ? (
        <div className="space-y-3 rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className={cn('h-4 w-1/3 rounded bg-muted/75', pulse)} />
          <div className={cn('h-3 w-5/6 rounded bg-muted/55', pulse)} />
          <div className={cn('h-3 w-2/3 rounded bg-muted/45', pulse)} />
        </div>
      ) : (
        <div className="space-y-2.5">
          {CODE_BAR_WIDTHS.map((widthClass, idx) => (
            <div key={idx} className="flex items-center gap-3">
              <div className={cn('h-3 w-6 shrink-0 rounded bg-muted/45', pulse)} />
              <div className={cn('h-3 rounded bg-muted/60', widthClass, pulse)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
SheetContentLoading.displayName = 'SheetContentLoading';

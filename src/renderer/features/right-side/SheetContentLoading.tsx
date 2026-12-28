/**
 * `[Renderer]` 对话时间线与右侧 Sheet 慢加载阶段的纯结构语义骨架屏组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`spec/0007`、`spec/0008` 与 `BUG 0166`；
 * 按视图形态提供无边框、零旋转噪点的语义骨架占位，并按全局动效档位自动降级为静态骨架。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出类型定义
// ==============================

/** 懒加载与慢加载延迟骨架屏的语义视觉变体。 */
export type SheetLoadingVariant = 'code' | 'document' | 'diff' | 'browser' | 'plugin' | 'timeline';

/**
 * {@link SheetContentLoading} 组件属性。
 */
export interface SheetContentLoadingProps {
  /** 内容形态变体，用于呈现贴合目标视图结构的极简纯结构骨架。 */
  readonly variant: SheetLoadingVariant;

  /** 面向屏幕阅读器或可选展示的轻提示文案（如「正在读取文件…」）。 */
  readonly label?: string;

  /**
   * 是否展示顶部低对比度文字提示行（默认 `false`，呈现零转圈纯结构语义骨架屏，遵循 `BUG 0166`）。
   *
   * @defaultValue false
   */
  readonly showLabel?: boolean;

  /** 自定义 `data-slot` 标识（默认 `'right-sheet-loading'`，便于时间线或特定容器区分）。 */
  readonly dataSlot?: string;

  /** 可选附加容器类名。 */
  readonly className?: string;
}

// ==============================
// 私有静态骨架结构配置
// ==============================

const DEFAULT_LABEL_KEYS: Readonly<Record<SheetLoadingVariant, string>> = {
  code: 'loading.code',
  document: 'loading.document',
  diff: 'loading.diff',
  browser: 'loading.browser',
  plugin: 'loading.plugin',
  timeline: 'loading.timeline',
};

const CODE_BAR_WIDTHS = ['w-2/5', 'w-4/5', 'w-3/5', 'w-11/12', 'w-1/2', 'w-3/4', 'w-2/3'] as const;
const DOC_BAR_WIDTHS = ['w-3/5', 'w-full', 'w-11/12', 'w-4/5', 'w-2/3'] as const;
const TIMELINE_ASSISTANT_LINES = ['w-11/12', 'w-full', 'w-4/5', 'w-3/5'] as const;

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 对话时间线与 Right Side 延迟慢加载阶段的纯结构语义骨架屏组件。
 *
 * @remarks
 * 设计约束（遵循 `spec/0007`、`spec/0008` 与 `BUG 0166`）：
 * - 默认移除生硬的旋转 `Loader2` 与提示文字噪点，100% 消费语义 Token（`bg-muted/*`），无机械边框堆叠；
 * - 通过 `role="status"` 与 `aria-label` 保留完整屏幕阅读器可访问性；
 * - 仅在生效动效模式为 `'full'` 时启用克制 `animate-pulse`，`'reduced'` / `'off'` 档保持静态稳定骨架。
 *
 * @param props - 组件属性 {@link SheetContentLoadingProps}
 * @returns 纯结构语义骨架占位区域元素
 */
export const SheetContentLoading: React.FC<SheetContentLoadingProps> = ({
  variant,
  label,
  showLabel = false,
  dataSlot = 'right-sheet-loading',
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const animate = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible) === 'full';
  const pulse = animate ? 'animate-pulse' : undefined;
  const displayLabel = label ?? t(DEFAULT_LABEL_KEYS[variant]);

  return (
    <div
      data-slot={dataSlot}
      data-loading-variant={variant}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={displayLabel}
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-5 text-xs text-muted-foreground select-none',
        className,
      )}
    >
      {showLabel ? (
        <div className="text-[12px] text-muted-foreground/80">{displayLabel}</div>
      ) : null}

      {variant === 'timeline' ? (
        <div className="flex w-full flex-col gap-7 pt-2">
          {/* 第 1 轮：右侧用户气泡骨架 + 左侧舒展助手段落与结构化浅底块 */}
          <div className="flex justify-end">
            <div className="flex w-[58%] max-w-[380px] flex-col gap-2 rounded-2xl bg-muted/60 px-4 py-3">
              <div className={cn('h-3 w-full rounded bg-muted-foreground/20', pulse)} />
              <div className={cn('h-3 w-2/3 rounded bg-muted-foreground/15', pulse)} />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className={cn('h-3.5 w-36 rounded bg-muted/80', pulse)} />
            <div className="space-y-2.5">
              {TIMELINE_ASSISTANT_LINES.map((widthClass, idx) => (
                <div key={idx} className={cn('h-3 rounded bg-muted/85', widthClass, pulse)} />
              ))}
            </div>
            <div className="mt-1 space-y-2 rounded-xl bg-muted/45 p-3.5">
              <div className={cn('h-3 w-1/3 rounded bg-muted-foreground/20', pulse)} />
              <div className={cn('h-3 w-5/6 rounded bg-muted-foreground/14', pulse)} />
              <div className={cn('h-3 w-3/4 rounded bg-muted-foreground/14', pulse)} />
            </div>
          </div>

          {/* 第 2 轮：更低明度自然收尾 */}
          <div className="flex justify-end opacity-75">
            <div className="flex w-[42%] max-w-[280px] flex-col gap-2 rounded-2xl bg-muted/55 px-4 py-3">
              <div className={cn('h-3 w-5/6 rounded bg-muted-foreground/18', pulse)} />
            </div>
          </div>

          <div className="space-y-2.5 opacity-65">
            <div className={cn('h-3 w-11/12 rounded bg-muted/75', pulse)} />
            <div className={cn('h-3 w-3/4 rounded bg-muted/65', pulse)} />
            <div className={cn('h-3 w-1/2 rounded bg-muted/55', pulse)} />
          </div>
        </div>
      ) : variant === 'browser' ? (
        <div className="flex min-h-32 flex-1 flex-col gap-3 rounded-lg bg-muted/25 p-4">
          <div className={cn('h-4 w-2/5 rounded-sm bg-muted/70', pulse)} />
          <div className={cn('h-24 w-full rounded-lg bg-muted/45', pulse)} />
          <div className="space-y-2 pt-1">
            <div className={cn('h-3 w-5/6 rounded bg-muted/60', pulse)} />
            <div className={cn('h-3 w-2/3 rounded bg-muted/50', pulse)} />
          </div>
        </div>
      ) : variant === 'diff' ? (
        <div className="space-y-3">
          <div className="rounded-lg bg-muted/25 p-3">
            <div className={cn('mb-3 h-3.5 w-1/3 rounded bg-muted/75', pulse)} />
            <div className="space-y-2">
              <div className={cn('h-3 w-11/12 rounded bg-muted/55', pulse)} />
              <div className={cn('h-3 w-4/5 rounded bg-muted/45', pulse)} />
              <div className={cn('h-3 w-3/4 rounded bg-muted/55', pulse)} />
              <div className={cn('h-3 w-2/3 rounded bg-muted/45', pulse)} />
            </div>
          </div>
          <div className="rounded-lg bg-muted/20 p-3">
            <div className={cn('mb-2.5 h-3.5 w-1/4 rounded bg-muted/65', pulse)} />
            <div className="space-y-2">
              <div className={cn('h-3 w-5/6 rounded bg-muted/45', pulse)} />
              <div className={cn('h-3 w-3/5 rounded bg-muted/40', pulse)} />
            </div>
          </div>
        </div>
      ) : variant === 'document' ? (
        <div className="max-w-2xl space-y-3">
          <div className={cn('h-5 w-2/5 rounded-sm bg-muted/75', pulse)} />
          {DOC_BAR_WIDTHS.map((widthClass, idx) => (
            <div key={idx} className={cn('h-3 rounded bg-muted/55', widthClass, pulse)} />
          ))}
          <div className={cn('mt-2 h-20 w-full rounded-lg bg-muted/35', pulse)} />
        </div>
      ) : variant === 'plugin' ? (
        <div className="space-y-3 rounded-lg bg-muted/25 p-4">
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

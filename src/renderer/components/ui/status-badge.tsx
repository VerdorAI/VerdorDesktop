/**
 * `[Renderer]` 语义状态微标（`StatusMicroBadge`）与侧栏状态书脊（`StatusSpine`）基础原语（`spec/0008`、`spec/0018`、`design/0007`）。
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// ==============================
// 变体样式定义与导出类型
// ==============================

/**
 * `[Renderer]` {@link StatusMicroBadge} 紧凑型（`17px` 高）语义状态微标变体集合。
 *
 * @remarks
 * 适用于侧栏会话卡、工具行尾、检查器状态栏等高密度位点；与通用 {@link ./badge#Badge | Badge} 区分，
 * 锁定 `h-[17px]`、`text-[10px]` 与 `leading-none` 以保障恒高卡片零抖动。
 */
const statusMicroBadgeVariants = cva(
  'inline-flex h-[17px] shrink-0 items-center gap-1 rounded-sm text-[10px] font-medium leading-none select-none',
  {
    variants: {
      tone: {
        amber: 'text-[var(--verdor-amber)]',
        destructive: 'text-destructive',
        primary: 'text-emphasis',
        lapis: 'text-[var(--verdor-lapis)]',
        done: 'text-[var(--verdor-done)]',
        muted: 'text-muted-foreground',
      },
      appearance: {
        soft: 'px-1.5',
        ghost: 'px-0.5 bg-transparent',
      },
    },
    compoundVariants: [
      { tone: 'amber', appearance: 'soft', className: 'bg-[var(--verdor-amber)]/14' },
      { tone: 'destructive', appearance: 'soft', className: 'bg-destructive/14' },
      { tone: 'primary', appearance: 'soft', className: 'bg-emphasis/14' },
      { tone: 'lapis', appearance: 'soft', className: 'bg-[var(--verdor-lapis)]/14' },
      { tone: 'done', appearance: 'soft', className: 'bg-[var(--verdor-done)]/14' },
      { tone: 'muted', appearance: 'soft', className: 'bg-muted' },
    ],
    defaultVariants: {
      tone: 'muted',
      appearance: 'soft',
    },
  },
);

const STATUS_DOT_TONE_CLASS: Readonly<
  Record<NonNullable<VariantProps<typeof statusMicroBadgeVariants>['tone']>, string>
> = {
  amber: 'bg-[var(--verdor-amber)]',
  destructive: 'bg-destructive',
  primary: 'bg-primary',
  lapis: 'bg-[var(--verdor-lapis)]',
  done: 'bg-[var(--verdor-done)]',
  muted: 'bg-muted-foreground',
};

/**
 * `[Renderer]` {@link StatusSpine} 卡片左侧 `2.5px` 绝对定位语义书脊条变体集合。
 */
const statusSpineVariants = cva(
  'verdor-status-spine pointer-events-none absolute left-[2px] top-2 bottom-2 w-[2.5px] rounded-full',
  {
    variants: {
      tone: {
        none: 'bg-transparent',
        amber: 'bg-[var(--verdor-amber)]',
        destructive: 'bg-destructive',
        primary: 'bg-primary',
        lapis: 'bg-[var(--verdor-lapis)]',
        done: 'bg-[var(--verdor-done)]',
      },
      pulse: {
        true: 'verdor-spine-running',
        false: '',
      },
    },
    defaultVariants: {
      tone: 'none',
      pulse: false,
    },
  },
);

/** {@link StatusSpine} 支持的语义色阶联合类型。 */
export type StatusSpineTone = NonNullable<VariantProps<typeof statusSpineVariants>['tone']>;

/**
 * `[Renderer]` {@link StatusMicroBadge} 属性。
 */
export interface StatusMicroBadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof statusMicroBadgeVariants> {
  /** 可选前置微型图标（建议 `size-[10px]`）。 */
  icon?: React.ReactNode;
  /** 为 `true` 时在左侧展示 `6px` 语义脉冲圆点（常用于进行中状态）。 */
  pulseDot?: boolean;
}

/**
 * `[Renderer]` {@link StatusSpine} 属性。
 */
export interface StatusSpineProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof statusSpineVariants> {
  /**
   * 当组件因跨分组迁移而新挂载且当前 `tone` 已变为 `'none'` 时，
   * 传入上一帧的语义色阶以在首帧衔接并触发柔和淡出过渡（避免点击已读后竖线突兀闪没）。
   */
  readonly exitingTone?: StatusSpineTone | null;
}

// ==============================
// 导出状态微标与书脊原语组件
// ==============================

/**
 * `[Renderer]` 高密度语义状态微标（支持浅底胶囊与透明脉冲点两种外观）。
 *
 * @example
 * ```tsx
 * <StatusMicroBadge tone="amber" icon={<ShieldAlert className="size-[10px]" />}>
 *   待审批
 * </StatusMicroBadge>
 * <StatusMicroBadge tone="primary" appearance="ghost" pulseDot>
 *   执行中
 * </StatusMicroBadge>
 * ```
 */
const StatusMicroBadge = React.forwardRef<HTMLSpanElement, StatusMicroBadgeProps>(
  ({ className, tone = 'muted', appearance = 'soft', icon, pulseDot = false, children, ...props }, ref) => (
    <span
      ref={ref}
      data-slot="status-micro-badge"
      {...props}
      className={cn(statusMicroBadgeVariants({ tone, appearance }), className)}
    >
      {pulseDot ? (
        <span
          aria-hidden="true"
          className={cn(
            'size-1.5 shrink-0 animate-pulse rounded-full',
            STATUS_DOT_TONE_CLASS[tone ?? 'muted'],
          )}
        />
      ) : icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center">
          {icon}
        </span>
      ) : null}
      <span className="inline-flex min-w-0 items-center">{children}</span>
    </span>
  ),
);
StatusMicroBadge.displayName = 'StatusMicroBadge';

/**
 * `[Renderer]` 卡片左侧 `2.5px` 绝对定位语义书脊指示条（零布局占位，支持平滑淡出、入场与色阶切换）。
 *
 * @remarks
 * - 当 `tone` 由有色态切换为 `'none'` 时，内部自动保留上一有效色阶并切换 `data-spine-visible="false"`，
 *   经纯 GPU `opacity + scaleY` 过渡柔和淡出，杜绝点击已读后竖线瞬间闪没；
 * - 若卡片因跨分组迁移导致重新挂载且传入 `exitingTone`，首帧先以该色阶显现并在下一帧启动淡出，
 *   保证跨分组飞行期间竖线淡出连贯不断裂。
 */
const StatusSpine = React.forwardRef<HTMLSpanElement, StatusSpineProps>(
  ({ className, tone = 'none', pulse = false, exitingTone = null, ...props }, ref) => {
    const resolvedTone: StatusSpineTone = tone ?? 'none';
    const lastVisibleToneRef = React.useRef<StatusSpineTone>(
      resolvedTone !== 'none'
        ? resolvedTone
        : exitingTone && exitingTone !== 'none'
          ? exitingTone
          : 'none',
    );
    if (resolvedTone !== 'none') {
      lastVisibleToneRef.current = resolvedTone;
    } else if (exitingTone && exitingTone !== 'none' && lastVisibleToneRef.current === 'none') {
      lastVisibleToneRef.current = exitingTone;
    }

    const [exitingFrameActive, setExitingFrameActive] = React.useState(
      () => resolvedTone === 'none' && Boolean(exitingTone && exitingTone !== 'none'),
    );

    // 仅处理跨分组新挂载时的首帧衔接淡出；同位更新（有色 -> none）直接由 DOM 切换 data-spine-visible 触发过渡，零回弹闪烁。
    React.useEffect(() => {
      if (resolvedTone !== 'none') {
        if (exitingFrameActive) setExitingFrameActive(false);
        return;
      }
      if (!exitingFrameActive) return;
      if (
        typeof window === 'undefined' ||
        typeof window.requestAnimationFrame !== 'function' ||
        (typeof document !== 'undefined' &&
          (document.hidden || document.documentElement.dataset.motion === 'off'))
      ) {
        setExitingFrameActive(false);
        return;
      }
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setExitingFrameActive(false);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }, [exitingFrameActive, resolvedTone]);

    const isVisible = resolvedTone !== 'none' || exitingFrameActive;
    const paintTone: StatusSpineTone =
      resolvedTone !== 'none' ? resolvedTone : lastVisibleToneRef.current;

    return (
      <span
        ref={ref}
        aria-hidden="true"
        data-slot="status-spine"
        {...props}
        data-spine-visible={isVisible ? 'true' : 'false'}
        className={cn(
          statusSpineVariants({
            tone: paintTone,
            pulse: resolvedTone !== 'none' && Boolean(pulse),
          }),
          className,
        )}
      />
    );
  },
);
StatusSpine.displayName = 'StatusSpine';

export { StatusMicroBadge, StatusSpine, statusMicroBadgeVariants, statusSpineVariants };

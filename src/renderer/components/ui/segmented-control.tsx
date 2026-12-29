/**
 * `[Renderer]` 统一分段选择器原语（连贯 Hover 滑板 + 丝绒弹簧 Active 滑块）。
 *
 * @remarks
 * 严格遵循 `spec/0008`、`spec/0015`（同心圆角）与 `spec/0020`（唯一弹簧真源 `SPRING_VELVET_CARD`）：
 * - **连贯 Hover 滑板**：复用与侧边栏同源的 {@link useHoverPlate} GPU 合成层滑板，
 *   鼠标在相邻选项间移动时底板平滑跟随，首次进入瞬时落位不飞跃；
 * - **丝绒弹簧 Active 滑块**：基于托盘局部几何坐标（免疫父级滚动与转场 transform），
 *   切换选中项时以 {@link SPRING_VELVET_CARD} 临界阻尼弹簧平滑横移，随时可打断零过冲；
 * - **三级动效降级**：`full` 完整弹簧横移 + 滑板跟随，`reduced` 取消弹簧位移（保留滑板微反馈），
 *   `off` 与窗口离屏全量瞬时切态（`TRANSITION_INSTANT` / `transition-none`）；
 * - **多角色无障碍兼容**：支持 `'group'`（按钮组）、`'tablist'`（页签组）、`'radiogroup'`（单选按钮组）
 *   以及原生 `<input type="radio" name={radioName} />`（支持原生方向键导航与表单契约）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  resolveEffectiveMotionMode,
  SPRING_VELVET_CARD,
  TRANSITION_INSTANT,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useHoverPlate } from './useHoverPlate';

// ==============================
// 导出分段选项与属性契约
// ==============================

/** 单个分段选项的声明式配置。 */
export interface SegmentedControlOption<T extends string> {
  /** 唯一选项取值。 */
  readonly value: T;
  /** 选项主展示内容（支持纯文本或带计数/徽标的节点）。 */
  readonly label: React.ReactNode;
  /** 可选额外无障碍名称。 */
  readonly ariaLabel?: string;
  /** 可选悬停提示文案。 */
  readonly title?: string;
  /** 可选稳定定位标记（`data-slot`）。 */
  readonly dataSlot?: string;
  /** 可选附加透传 `data-*` 属性。 */
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** 单独禁用该选项。 */
  readonly disabled?: boolean;
}

/** 分段选择器的视觉色调变体。 */
export type SegmentedControlTone = 'default' | 'bordered' | 'sidebar' | 'primary' | 'surface' | 'flat';

/** 分段选择器的高度与内边距尺寸档位。 */
export type SegmentedControlSize = 'xs' | 'sm' | 'md';

/** 分段选择器的无障碍语义角色。 */
export type SegmentedControlRole = 'group' | 'tablist' | 'radiogroup';

/**
 * 分段选择器的布局方式。
 *
 * - `'inline'`：按内容自然宽度紧凑横排（默认，支持超宽折行）；
 * - `'grid'`：等宽网格列布局（搭配 `className="grid-cols-*"` 使用）；
 * - `'adaptive'`：自适应铺满外层容器宽度（`flex w-full flex-wrap` + `flex-auto`），
 *   按各选项内容比例自然分配空间并在极窄容器下优雅折行，适合搭配 `tone="flat"` 交给外层 `div` 适配。
 */
export type SegmentedControlLayout = 'inline' | 'grid' | 'adaptive';

/** {@link SegmentedControl} 组件输入属性。 */
export interface SegmentedControlProps<T extends string> {
  /** 当前选中取值（缺省或未命中任何选项时隐藏激活滑块）。 */
  readonly value: T | undefined;
  /** 候选选项集合。 */
  readonly options: ReadonlyArray<SegmentedControlOption<T>>;
  /** 选项切换回调。 */
  readonly onChange: (nextValue: T) => void;
  /** 组级无障碍名称。 */
  readonly ariaLabel: string;
  /** 无障碍语义角色（默认 `'group'`）。 */
  readonly role?: SegmentedControlRole;
  /** 当 `role="radiogroup"` 且需要原生 `<input type="radio">` 方向键导航时传入 `name`。 */
  readonly radioName?: string;
  /** 托盘与滑块配色变体（默认 `'default'`）。 */
  readonly tone?: SegmentedControlTone;
  /** 选项高度与字号尺寸档位（默认 `'sm'`）。 */
  readonly size?: SegmentedControlSize;
  /** 布局方式：`'inline'` 自适应紧凑横排（默认）、`'grid'` 等宽网格或 `'adaptive'` 随外层容器自适应平铺。 */
  readonly layout?: SegmentedControlLayout;
  /** 是否整体禁用。 */
  readonly disabled?: boolean;
  /** 根容器稳定定位标记（`data-slot`）。 */
  readonly dataSlot?: string;
  /** 根容器附加透传 `data-*` 属性。 */
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** 外层托盘额外类名。 */
  readonly className?: string;
  /** 单个选项按钮/标签额外类名。 */
  readonly itemClassName?: string;
  /** 激活态滑块额外类名覆写（例如主题强调色或警示色胶囊）。 */
  readonly activeIndicatorClassName?: string;
  /** 激活态文字额外类名覆写。 */
  readonly activeTextClassName?: string;
}

interface IndicatorRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// ==============================
// 导出通用分段选择器组件
// ==============================

const TONE_TRACK_CLASS: Readonly<Record<SegmentedControlTone, string>> = {
  default: 'rounded-lg bg-muted/75 p-0.5',
  bordered: 'rounded-lg border border-border/80 bg-muted/60 p-0.5',
  sidebar: 'rounded-lg bg-transparent p-0',
  primary: 'rounded-md border border-border bg-background p-0.5',
  surface: 'rounded-lg bg-background/75 p-0.5',
  flat: 'bg-transparent p-0 gap-0.5',
};

const LAYOUT_TRACK_CLASS: Readonly<Record<SegmentedControlLayout, string>> = {
  inline: 'inline-flex flex-wrap items-center',
  grid: 'grid',
  adaptive: 'flex w-full min-w-0 flex-wrap items-center',
};

const TONE_HOVER_PLATE_CLASS: Readonly<Record<SegmentedControlTone, string>> = {
  default: 'rounded-md bg-foreground/[0.06] dark:bg-foreground/[0.08]',
  bordered: 'rounded-md bg-foreground/[0.06] dark:bg-foreground/[0.08]',
  sidebar: 'rounded-md bg-sidebar-accent/60',
  primary: 'rounded-sm bg-muted/70',
  surface: 'rounded-md bg-foreground/[0.06] dark:bg-foreground/[0.08]',
  flat: 'rounded-md bg-foreground/[0.05] dark:bg-foreground/[0.08]',
};

const TONE_ACTIVE_PILL_CLASS: Readonly<Record<SegmentedControlTone, string>> = {
  default: 'rounded-md bg-background shadow-2xs ring-1 ring-border/60 dark:bg-card',
  bordered: 'rounded-md bg-card shadow-2xs ring-1 ring-border/60',
  sidebar: 'rounded-md bg-sidebar-accent',
  primary: 'rounded-sm bg-emphasis/12 ring-1 ring-emphasis/20',
  surface: 'rounded-md bg-card shadow-xs ring-1 ring-border/55',
  flat: 'rounded-md bg-accent/85 dark:bg-accent/90',
};

const TONE_ACTIVE_TEXT_CLASS: Readonly<Record<SegmentedControlTone, string>> = {
  default: 'font-medium text-foreground',
  bordered: 'font-medium text-foreground',
  sidebar: 'font-medium text-foreground',
  primary: 'font-medium text-emphasis',
  surface: 'font-semibold text-foreground',
  flat: 'font-medium text-foreground',
};

const SIZE_ITEM_CLASS: Readonly<Record<SegmentedControlSize, string>> = {
  xs: 'min-h-[22px] rounded-sm px-2 py-0.5 text-[11px]',
  sm: 'min-h-[26px] rounded-md px-2.5 py-1 text-[12px]',
  md: 'min-h-[28px] rounded-md px-3 py-1 text-[12.5px]',
};

/**
 * `[Renderer]` 统一连贯 Hover 滑板 + 丝绒弹簧 Active 滑块分段选择器组件。
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  role = 'group',
  radioName,
  tone = 'default',
  size = 'sm',
  layout = 'inline',
  disabled = false,
  dataSlot,
  dataAttributes,
  className,
  itemClassName,
  activeIndicatorClassName,
  activeTextClassName,
}: SegmentedControlProps<T>): React.ReactElement {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const hoverPlate = useHoverPlate();
  const itemRefs = React.useRef<Map<T, HTMLElement>>(new Map());
  const prevValueRef = React.useRef<T | undefined>(value);
  const animateNextMoveRef = React.useRef(false);
  const [indicator, setIndicator] = React.useState<IndicatorRect | null>(null);

  const measureActive = React.useCallback((animate: boolean) => {
    const target = value !== undefined ? itemRefs.current.get(value) : undefined;
    if (!target) {
      setIndicator(null);
      return;
    }
    const width = target.offsetWidth;
    const height = target.offsetHeight;
    if (width <= 0 || height <= 0) {
      return;
    }
    const next: IndicatorRect = {
      x: target.offsetLeft,
      y: target.offsetTop,
      width,
      height,
    };
    setIndicator((prev) => {
      if (
        prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height
      ) {
        return prev;
      }
      // 仅在实际几何变更时更新是否启用弹簧，避免无关重渲染在中途打断在途弹簧。
      animateNextMoveRef.current = Boolean(prev) && animate;
      return next;
    });
  }, [value]);

  const useIsoLayoutEffect =
    typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

  // 选中值变化时以弹簧横移；首次挂载直接瞬时落位，零首帧飞跃。
  useIsoLayoutEffect(() => {
    const valueChanged = prevValueRef.current !== value;
    prevValueRef.current = value;
    measureActive(valueChanged);
  }, [measureActive, options, value]);

  // 托盘或激活项尺寸因视口/字体变化时瞬时贴合，不产生滞后拖尾。
  React.useEffect(() => {
    const container = hoverPlate.containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      measureActive(false);
    });
    observer.observe(container);
    for (const el of itemRefs.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [hoverPlate.containerRef, measureActive, options, value]);

  React.useEffect(() => {
    if (disabled) hoverPlate.hide();
  }, [disabled, hoverPlate.hide]);

  const useNativeRadio = role === 'radiogroup' && Boolean(radioName);
  const activeTransition =
    effectiveMotionMode === 'full' && animateNextMoveRef.current
      ? SPRING_VELVET_CARD
      : TRANSITION_INSTANT;

  const setItemRef = (optValue: T) => (node: HTMLElement | null) => {
    if (node) {
      itemRefs.current.set(optValue, node);
    } else {
      itemRefs.current.delete(optValue);
    }
  };

  const handleHoverEnter = (optDisabled: boolean, el: HTMLElement) => {
    if (disabled || optDisabled) return;
    hoverPlate.moveTo(el);
  };

  return (
    <div
      ref={hoverPlate.containerRef}
      role={role}
      aria-label={ariaLabel}
      data-slot={dataSlot ?? 'segmented-control'}
      data-tone={tone}
      data-layout={layout}
      onMouseLeave={hoverPlate.hide}
      {...(dataAttributes ?? {})}
      className={cn(
        'relative isolate select-none',
        LAYOUT_TRACK_CLASS[layout],
        TONE_TRACK_CLASS[tone],
        className,
      )}
    >
      {/* 1. 连贯 Hover 滑板（底层 z-0） */}
      <div
        ref={hoverPlate.plateRef}
        data-slot="segmented-hover-plate"
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-0 left-0 z-0 opacity-0',
          TONE_HOVER_PLATE_CLASS[tone],
          effectiveMotionMode === 'off'
            ? 'transition-none'
            : 'transition-[transform,height,width,opacity] duration-150 ease-out',
        )}
      />

      {/* 2. 丝绒弹簧 Active 滑块（中层 z-[1]，位于文字下方、Hover 滑板上方） */}
      {indicator ? (
        <m.div
          aria-hidden="true"
          data-slot="segmented-active-indicator"
          initial={false}
          animate={{
            x: indicator.x,
            y: indicator.y,
            width: indicator.width,
            height: indicator.height,
          }}
          transition={activeTransition}
          className={cn(
            'pointer-events-none absolute top-0 left-0 z-[1]',
            TONE_ACTIVE_PILL_CLASS[tone],
            activeIndicatorClassName,
          )}
        />
      ) : null}

      {/* 3. 选项交互层（顶层 z-[2]） */}
      {options.map((opt) => {
        const active = value === opt.value;
        const optDisabled = disabled || Boolean(opt.disabled);
        const ssrFallbackActiveClass =
          active && !indicator ? cn(TONE_ACTIVE_PILL_CLASS[tone], activeIndicatorClassName) : null;
        const baseItemClass = cn(
          'relative z-[2] inline-flex items-center justify-center gap-1.5 whitespace-nowrap tx-fast',
          layout === 'adaptive' && 'flex-auto min-w-0',
          SIZE_ITEM_CLASS[size],
          optDisabled ? 'pointer-events-none opacity-50' : 'cursor-pointer',
          active
            ? cn(TONE_ACTIVE_TEXT_CLASS[tone], activeTextClassName)
            : 'text-muted-foreground hover:text-foreground',
          ssrFallbackActiveClass,
          itemClassName,
        );

        if (useNativeRadio) {
          return (
            <label
              key={opt.value}
              ref={setItemRef(opt.value)}
              data-slot={opt.dataSlot}
              data-active={active ? 'true' : undefined}
              title={opt.title}
              onMouseEnter={(event) => handleHoverEnter(optDisabled, event.currentTarget)}
              {...(opt.dataAttributes ?? {})}
              className={cn(
                baseItemClass,
                'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50',
              )}
            >
              <input
                type="radio"
                name={radioName}
                value={opt.value}
                checked={active}
                disabled={optDisabled}
                aria-label={opt.ariaLabel}
                className="peer sr-only"
                onFocus={(event) => {
                  const host = event.currentTarget.parentElement;
                  if (host) handleHoverEnter(optDisabled, host);
                }}
                onChange={() => onChange(opt.value)}
              />
              {opt.label}
            </label>
          );
        }

        const itemRole =
          role === 'tablist' ? 'tab' : role === 'radiogroup' ? 'radio' : undefined;

        return (
          <button
            key={opt.value}
            ref={setItemRef(opt.value)}
            type="button"
            role={itemRole}
            disabled={optDisabled}
            data-slot={opt.dataSlot}
            data-active={active ? 'true' : undefined}
            title={opt.title}
            aria-label={opt.ariaLabel}
            aria-pressed={role === 'group' ? active : undefined}
            aria-selected={role === 'tablist' ? active : undefined}
            aria-checked={role === 'radiogroup' ? active : undefined}
            onClick={() => onChange(opt.value)}
            onMouseEnter={(event) => handleHoverEnter(optDisabled, event.currentTarget)}
            onFocus={(event) => handleHoverEnter(optDisabled, event.currentTarget)}
            {...(opt.dataAttributes ?? {})}
            className={baseItemClass}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
SegmentedControl.displayName = 'SegmentedControl';

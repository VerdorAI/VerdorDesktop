/**
 * `[Renderer]` 幽篁数据图表唯一收口原语层（基于 `recharts` v3，对应 `design/0056`、`spec/0011`）。
 *
 * @remarks
 * - 全仓仅允许本文件直接导入 `recharts`；所有数据可视化画布（如 `/nodes/$nodeId/usage`）必须通过
 *   本模块消费图表原语，并经由路由级 `React.lazy()` 独立分包，确保主对话工作台首屏 0 KB 增量；
 * - 所有颜色均通过幽篁「纸墨轩」语义 CSS 变量绑定，日和浅色 / 墨竹暗色双主题实时切换零闪烁；
 * - 内置 {@link ChartGlideCursor} 与 {@link ChartGlideDot} 合成层丝绒滑行原语，配合
 *   {@link ChartContainer} 的 `gliding` 状态遵循 `spec/0008` 首入瞬移零飞出、图内丝滑跟随；
 * - 严禁在主对话首屏、`SessionContextStrip` 或窄实况看板中导入本文件。
 */

import * as React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出图表配置契约与调色板
// ==============================

/** 单系列图表配置项（绑定标签与 CSS 变量色）。 */
export interface ChartSeriesConfig {
  readonly label: string;
  /** CSS 颜色变量或计算色（严禁硬编码 Hex，例如 `var(--primary)`）。 */
  readonly color: string;
}

/** 键值映射到系列配置的图表主题表。 */
export type ChartConfig = Readonly<Record<string, ChartSeriesConfig>>;

/** 幽篁「纸墨轩」低饱和多系列图表语义色盘（日和浅色 × 墨竹暗色双主题自适应）。 */
export const VERDOR_CHART_SERIES_COLORS: readonly string[] = [
  'var(--primary)',
  'var(--verdor-lapis)',
  'var(--verdor-amber)',
  'var(--verdor-plum)',
  'var(--muted-foreground)',
];

/** 按索引稳定取用幽篁语义色盘颜色。 */
export function getVerdorChartColor(index: number): string {
  const safe = Math.abs(Math.floor(index)) % VERDOR_CHART_SERIES_COLORS.length;
  return VERDOR_CHART_SERIES_COLORS[safe] ?? 'var(--primary)';
}

// ==============================
// 导出图表面板容器、悬浮提示、丝绒准线与图例
// ==============================

const ChartConfigContext = React.createContext<ChartConfig>({});

export interface ChartContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 图表系列标签与颜色配置。 */
  readonly config: ChartConfig;
  /**
   * 是否开启图内丝绒平滑滑行过渡（用于准线、锚点与 Tooltip）。
   * 首次移入图内第一帧保持 `false` 瞬时落位零飞出，下一帧切换 `true` 实现平滑滑行。
   */
  readonly gliding?: boolean;
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 统一数据图表外容器，为内部系列注入 `--color-<key>` CSS 变量并统一 `tabular-nums`。
 */
export const ChartContainer: React.FC<ChartContainerProps> = ({
  config,
  gliding = false,
  className,
  style,
  children,
  ...rest
}) => {
  const cssVars = React.useMemo(() => {
    const vars: Record<string, string> = {};
    for (const [key, item] of Object.entries(config)) {
      if (item?.color) {
        vars[`--color-${key}`] = item.color;
      }
    }
    return vars;
  }, [config]);

  return (
    <ChartConfigContext.Provider value={config}>
      <div
        data-slot="verdor-chart-container"
        data-chart-gliding={gliding ? 'true' : 'false'}
        style={{ ...cssVars, ...style } as React.CSSProperties}
        className={cn(
          'relative w-full text-[11.5px] text-muted-foreground tabular select-none',
          className,
        )}
        {...rest}
      >
        {children}
      </div>
    </ChartConfigContext.Provider>
  );
};
ChartContainer.displayName = 'ChartContainer';

export interface ChartGlideCursorProps {
  /** 视觉形态：`'area'` 为垂直细虚线，`'bar'` 为圆角柔底光带。 */
  readonly mode?: 'area' | 'bar';
  /** Recharts 注入的当前折线点坐标数组。 */
  readonly points?: ReadonlyArray<{ readonly x?: number; readonly y?: number }>;
  /** Recharts 注入的柱图光带左边界 X。 */
  readonly x?: number;
  /** Recharts 注入的绘图区顶部 Y。 */
  readonly y?: number;
  /** Recharts 注入的柱图分类槽位宽度。 */
  readonly width?: number;
  /** Recharts 注入的绘图区高度。 */
  readonly height?: number;
  /** Recharts 注入的绘图区顶部偏移。 */
  readonly top?: number;
}

/**
 * `[Renderer]` 基于 `translate3d` 的 Recharts 丝绒平滑跟随准线 / 柱图光带（严守合成层过渡）。
 */
export const ChartGlideCursor: React.FC<ChartGlideCursorProps> = ({
  mode = 'area',
  points,
  x,
  y,
  width,
  height,
  top,
}) => {
  const plotTop = typeof top === 'number' ? top : typeof y === 'number' ? y : 0;
  const plotHeight = typeof height === 'number' && height > 0 ? height : 0;
  if (plotHeight <= 0) return null;

  if (mode === 'bar') {
    const slotW = typeof width === 'number' && width > 0 ? width : 36;
    const bandW = Math.min(52, Math.max(22, slotW * 0.72));
    const centerX =
      typeof x === 'number'
        ? x + slotW / 2
        : typeof points?.[0]?.x === 'number'
          ? points[0].x
          : null;
    if (centerX == null || !Number.isFinite(centerX)) return null;
    return (
      <g
        className="verdor-chart-glide"
        style={{ transform: `translate3d(${centerX.toFixed(1)}px, 0px, 0)` }}
      >
        <rect
          x={-(bandW / 2)}
          y={plotTop}
          width={bandW}
          height={plotHeight}
          rx={6}
          fill="var(--muted)"
          fillOpacity={0.48}
        />
      </g>
    );
  }

  const lineX =
    typeof points?.[0]?.x === 'number'
      ? points[0].x
      : typeof x === 'number'
        ? x + (typeof width === 'number' ? width / 2 : 0)
        : null;
  if (lineX == null || !Number.isFinite(lineX)) return null;

  return (
    <g
      className="verdor-chart-glide"
      style={{ transform: `translate3d(${lineX.toFixed(1)}px, 0px, 0)` }}
    >
      <line
        x1={0}
        y1={plotTop}
        x2={0}
        y2={plotTop + plotHeight}
        stroke="var(--primary)"
        strokeOpacity={0.44}
        strokeWidth={1.25}
        strokeDasharray="3 3"
      />
    </g>
  );
};
ChartGlideCursor.displayName = 'ChartGlideCursor';

export interface ChartGlideDotProps {
  readonly cx?: number;
  readonly cy?: number;
  readonly stroke?: string;
  readonly radius?: number;
  readonly strokeWidth?: number;
}

/**
 * `[Renderer]` 基于 `translate3d` 的 Recharts 丝绒平滑跟随发光数据锚点。
 */
export const ChartGlideDot: React.FC<ChartGlideDotProps> = ({
  cx,
  cy,
  stroke = 'var(--primary)',
  radius = 4,
  strokeWidth = 2,
}) => {
  if (
    typeof cx !== 'number' ||
    typeof cy !== 'number' ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy)
  ) {
    return null;
  }

  return (
    <circle
      cx={0}
      cy={0}
      r={radius}
      fill="var(--card)"
      stroke={stroke}
      strokeWidth={strokeWidth}
      className="verdor-chart-glide"
      style={{ transform: `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)` }}
    />
  );
};
ChartGlideDot.displayName = 'ChartGlideDot';

export interface ChartTooltipPayloadItem {
  readonly dataKey?: string | number;
  readonly name?: string;
  readonly value?: number | string;
  readonly color?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface ChartTooltipContentProps {
  readonly active?: boolean;
  readonly payload?: readonly ChartTooltipPayloadItem[];
  readonly label?: string | number;
  /** 自定义标题格式化函数。 */
  readonly labelFormatter?: (label: string, payload?: readonly ChartTooltipPayloadItem[]) => string;
  /** 可选右上角副标（例如当日回合数 `31 轮`）。 */
  readonly subtitleFormatter?: (
    label: string,
    payload?: readonly ChartTooltipPayloadItem[],
  ) => string | null;
  /** 自定义数值格式化函数。 */
  readonly valueFormatter?: (value: number, seriesKey: string) => string;
  /** 是否按数值降序排列并显示各系列占比百分比。 */
  readonly showShare?: boolean;
  /** 是否在底部展示总计行。 */
  readonly showTotal?: boolean;
  /** 总计行文案（默认「合计」）。 */
  readonly totalLabel?: string;
}

/**
 * `[Renderer]` 纸墨轩风格磨砂图表悬浮提示卡（供 Recharts `<Tooltip content={...} />` 消费）。
 */
export const ChartTooltipContent: React.FC<ChartTooltipContentProps> = ({
  active,
  payload,
  label,
  labelFormatter,
  subtitleFormatter,
  valueFormatter,
  showShare = false,
  showTotal = false,
  totalLabel,
}) => {
  const { t } = useAppTranslation('common');
  const resolvedTotalLabel = totalLabel ?? t('ui.chart.total');
  const config = React.useContext(ChartConfigContext);

  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const visibleItems = payload.filter((item) => {
    const num = Number(item.value ?? 0);
    return Number.isFinite(num) && num > 0;
  });
  if (visibleItems.length === 0) {
    return null;
  }

  const orderedItems = showShare
    ? [...visibleItems].sort((a, b) => (Number(b.value ?? 0) || 0) - (Number(a.value ?? 0) || 0))
    : visibleItems;

  const rawLabel = label != null ? String(label) : '';
  const formattedLabel = labelFormatter ? labelFormatter(rawLabel, payload) : rawLabel;
  const subtitle = subtitleFormatter ? subtitleFormatter(rawLabel, payload) : null;
  const total = visibleItems.reduce((sum, item) => sum + (Number(item.value ?? 0) || 0), 0);

  return (
    <div
      data-slot="verdor-chart-tooltip"
      className="min-w-[196px] rounded-xl border border-border/90 bg-popover/95 px-3 py-2.5 text-[11.5px] text-popover-foreground shadow-[var(--shadow-popover)] backdrop-blur-md tabular"
    >
      {formattedLabel || subtitle ? (
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <span className="text-[12px] font-medium text-foreground">{formattedLabel}</span>
          {subtitle ? <span className="text-[10.5px] text-muted-foreground">{subtitle}</span> : null}
        </div>
      ) : null}
      <div className="space-y-1.5">
        {orderedItems.map((item) => {
          const key = String(item.dataKey ?? item.name ?? '');
          const cfg = config[key];
          const numVal = Number(item.value ?? 0) || 0;
          const swatch = cfg?.color || item.color || 'var(--primary)';
          const name = cfg?.label || item.name || key;
          const sharePct = total > 0 ? Math.round((numVal / total) * 100) : 0;
          return (
            <div key={key} className="flex items-center justify-between gap-3.5">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: swatch }}
                />
                <span className="truncate">{name}</span>
              </span>
              <span className="shrink-0 font-mono text-[11.5px] font-medium text-foreground">
                {valueFormatter ? valueFormatter(numVal, key) : String(numVal)}
                {showShare && visibleItems.length > 1 ? (
                  <span className="ml-1.5 font-normal text-[10.5px] text-muted-foreground">
                    {sharePct}%
                  </span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      {showTotal && visibleItems.length > 1 ? (
        <div className="mt-2 flex items-center justify-between gap-3 border-t border-border/70 pt-1.5 text-[11.5px] font-medium text-foreground">
          <span>{resolvedTotalLabel}</span>
          <span className="font-mono">
            {valueFormatter ? valueFormatter(total, '__total__') : String(total)}
          </span>
        </div>
      ) : null}
    </div>
  );
};
ChartTooltipContent.displayName = 'ChartTooltipContent';

export interface ChartLegendProps {
  readonly keys: readonly string[];
  readonly className?: string;
}

/**
 * `[Renderer]` 极简图表图例条，按 `ChartConfig` 展示系列色块与自然中文名。
 */
export const ChartLegend: React.FC<ChartLegendProps> = ({ keys, className }) => {
  const config = React.useContext(ChartConfigContext);
  if (keys.length === 0) return null;

  return (
    <div
      data-slot="verdor-chart-legend"
      className={cn(
        'flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-muted-foreground',
        className,
      )}
    >
      {keys.map((key) => {
        const cfg = config[key];
        if (!cfg) return null;
        return (
          <span key={key} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: cfg.color }}
            />
            <span>{cfg.label}</span>
          </span>
        );
      })}
    </div>
  );
};
ChartLegend.displayName = 'ChartLegend';

// ==============================
// 导出轻量 Recharts 微图组件（KPI Sparkline & 单助手微趋势）
// ==============================

export interface MiniSparklineProps {
  readonly values: readonly number[];
  /** 语义 CSS 变量色（例如 `var(--primary)` / `var(--verdor-lapis)`）。 */
  readonly colorVar?: string;
  readonly width?: number;
  readonly height?: number;
  readonly className?: string;
}

/**
 * `[Renderer]` 固定尺寸迷你趋势微线（基于 Recharts `<AreaChart>`，无 `ResizeObserver` 依赖，
 * 兼顾桌面浏览器与 Node SSR 单测渲染）。
 */
export const MiniSparkline: React.FC<MiniSparklineProps> = ({
  values,
  colorVar = 'var(--primary)',
  width = 72,
  height = 26,
  className,
}) => {
  const rawId = React.useId();
  const gradId = React.useMemo(
    () => `verdor-spark-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawId],
  );
  const data = React.useMemo(
    () => values.map((v, index) => ({ index, value: Number.isFinite(v) && v > 0 ? v : 0 })),
    [values],
  );

  if (data.length < 2) return null;

  return (
    <div
      data-slot="verdor-mini-sparkline"
      aria-hidden="true"
      className={cn('shrink-0 overflow-hidden', className)}
      style={{ width, height }}
    >
      <AreaChart width={width} height={height} data={data} margin={{ top: 3, right: 2, bottom: 2, left: 2 }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colorVar} stopOpacity={0.26} />
            <stop offset="100%" stopColor={colorVar} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          type="monotone"
          dataKey="value"
          stroke={colorVar}
          strokeWidth={1.6}
          fill={`url(#${gradId})`}
          isAnimationActive={false}
          dot={false}
          activeDot={false}
        />
      </AreaChart>
    </div>
  );
};
MiniSparkline.displayName = 'MiniSparkline';

export interface ProviderMiniTrendPoint {
  readonly dayKey: string;
  readonly dayLabel: string;
  readonly fullLabel: string;
  readonly value: number;
  readonly turnCount: number;
}

export interface ProviderMiniAreaChartProps {
  readonly data: readonly ProviderMiniTrendPoint[];
  readonly seriesLabel: string;
  readonly colorVar?: string;
  readonly valueFormatter: (value: number) => string;
  readonly animate?: boolean;
}

/**
 * `[Renderer]` 右侧详情抽屉专属单助手趋势微图（消费 `detail.dailyBuckets`，带丝绒滑行准线与磨砂提示）。
 */
export const ProviderMiniAreaChart: React.FC<ProviderMiniAreaChartProps> = ({
  data,
  seriesLabel,
  colorVar = 'var(--primary)',
  valueFormatter,
  animate = true,
}) => {
  const { t } = useAppTranslation('common');
  const rawId = React.useId();
  const gradId = React.useMemo(
    () => `verdor-rside-area-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawId],
  );
  const [gliding, setGliding] = React.useState(false);
  const enteredRef = React.useRef(false);
  const rafRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const config = React.useMemo<ChartConfig>(
    () => ({
      value: { label: seriesLabel, color: colorVar },
    }),
    [colorVar, seriesLabel],
  );

  const handleMouseMove = React.useCallback(() => {
    if (enteredRef.current) return;
    enteredRef.current = true;
    if (typeof requestAnimationFrame === 'function') {
      rafRef.current = requestAnimationFrame(() => {
        setGliding(true);
      });
    }
  }, []);

  const handleMouseLeave = React.useCallback(() => {
    enteredRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setGliding(false);
  }, []);

  if (data.length === 0) return null;

  return (
    <ChartContainer config={config} gliding={gliding}>
      <div className="h-[104px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data as ProviderMiniTrendPoint[]}
            margin={{ top: 8, right: 16, left: 10, bottom: 0 }}
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colorVar} stopOpacity={0.28} />
                <stop offset="100%" stopColor={colorVar} stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="dayLabel"
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              tickMargin={6}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 10 }}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={<ChartGlideCursor mode="area" />}
              content={
                <ChartTooltipContent
                  labelFormatter={(lbl) => {
                    const matched = data.find((d) => d.dayLabel === lbl);
                    return matched ? matched.fullLabel : lbl;
                  }}
                  subtitleFormatter={(lbl) => {
                    const matched = data.find((d) => d.dayLabel === lbl);
                    return matched && matched.turnCount > 0
                      ? t('ui.chart.turnCount', { count: matched.turnCount })
                      : null;
                  }}
                  valueFormatter={(val) => valueFormatter(val)}
                />
              }
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={colorVar}
              strokeWidth={1.8}
              fill={`url(#${gradId})`}
              isAnimationActive={animate}
              animationDuration={320}
              animationEasing="ease-out"
              dot={false}
              activeDot={(dotProps) => (
                <ChartGlideDot
                  cx={dotProps.cx}
                  cy={dotProps.cy}
                  stroke={colorVar}
                  radius={4}
                  strokeWidth={2}
                />
              )}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ChartContainer>
  );
};
ProviderMiniAreaChart.displayName = 'ProviderMiniAreaChart';

// ==============================
// 受控再导出 Recharts 绘图原语（仅限懒加载图表画布经本模块复用）
// ==============================

export {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
};

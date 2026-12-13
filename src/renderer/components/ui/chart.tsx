/**
 * `[Renderer]` 幽篁数据图表唯一收口原语层（基于 `recharts` v3，对应 `design/0056`、`spec/0011`）。
 *
 * @remarks
 * - 全仓仅允许本文件直接导入 `recharts`；所有数据可视化画布（如 `/nodes/$nodeId/usage`）必须通过
 *   本模块消费图表原语，并经由路由级 `React.lazy()` 独立分包，确保主对话工作台首屏 0 KB 增量；
 * - 所有颜色均通过幽篁「纸墨轩」语义 CSS 变量绑定，日和浅色 / 墨竹暗色双主题实时切换零闪烁；
 * - 严禁在主对话首屏、`SessionContextStrip` 或窄实况看板中导入本文件。
 */

import * as React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
// 导出图表面板容器、悬浮提示与图例
// ==============================

const ChartConfigContext = React.createContext<ChartConfig>({});

export interface ChartContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 图表系列标签与颜色配置。 */
  readonly config: ChartConfig;
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 统一数据图表外容器，为内部系列注入 `--color-<key>` CSS 变量并统一 `tabular-nums`。
 */
export const ChartContainer: React.FC<ChartContainerProps> = ({
  config,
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

export interface ChartTooltipPayloadItem {
  readonly dataKey?: string | number;
  readonly name?: string;
  readonly value?: number | string;
  readonly color?: string;
}

export interface ChartTooltipContentProps {
  readonly active?: boolean;
  readonly payload?: readonly ChartTooltipPayloadItem[];
  readonly label?: string | number;
  /** 自定义标题格式化函数。 */
  readonly labelFormatter?: (label: string) => string;
  /** 自定义数值格式化函数。 */
  readonly valueFormatter?: (value: number, seriesKey: string) => string;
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
  valueFormatter,
  showTotal = false,
  totalLabel = '合计',
}) => {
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

  const rawLabel = label != null ? String(label) : '';
  const formattedLabel = labelFormatter ? labelFormatter(rawLabel) : rawLabel;
  const total = visibleItems.reduce((sum, item) => sum + (Number(item.value ?? 0) || 0), 0);

  return (
    <div
      data-slot="verdor-chart-tooltip"
      className="min-w-[168px] rounded-lg border border-border/90 bg-popover/95 px-3 py-2 text-[12px] text-popover-foreground shadow-md backdrop-blur-sm tabular"
    >
      {formattedLabel ? (
        <div className="mb-1.5 border-b border-border/70 pb-1 text-[11.5px] font-medium text-foreground">
          {formattedLabel}
        </div>
      ) : null}
      <div className="space-y-1">
        {visibleItems.map((item) => {
          const key = String(item.dataKey ?? item.name ?? '');
          const cfg = config[key];
          const numVal = Number(item.value ?? 0) || 0;
          const swatch = cfg?.color || item.color || 'var(--primary)';
          const name = cfg?.label || item.name || key;
          return (
            <div key={key} className="flex items-center justify-between gap-3">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-xs"
                  style={{ backgroundColor: swatch }}
                />
                <span className="truncate">{name}</span>
              </span>
              <span className="shrink-0 font-mono text-[11.5px] font-medium text-foreground">
                {valueFormatter ? valueFormatter(numVal, key) : String(numVal)}
              </span>
            </div>
          );
        })}
      </div>
      {showTotal && visibleItems.length > 1 ? (
        <div className="mt-1.5 flex items-center justify-between gap-3 border-t border-border/70 pt-1 text-[11.5px] font-medium text-foreground">
          <span>{totalLabel}</span>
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
      className={cn('flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-muted-foreground', className)}
    >
      {keys.map((key) => {
        const cfg = config[key];
        if (!cfg) return null;
        return (
          <span key={key} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-xs"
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
// 受控再导出 Recharts 绘图原语（仅限懒加载图表画布经本模块复用）
// ==============================

export {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
};

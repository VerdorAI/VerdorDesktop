/**
 * `[Renderer]` 幽篁数据图表唯一收口原语层（基于 `echarts` v6 按需模块化 `echarts/core` + `SVGRenderer`，对应 `design/0056`、`spec/0011`）。
 *
 * @remarks
 * - 全仓仅允许本文件直接导入 `echarts/*` 子模块（严禁整包导入根路径 `'echarts'` 或引入第三方 `echarts-for-react`）；
 * - 所有数据可视化画布（如 `/nodes/$nodeId/usage`）必须通过本模块消费图表原语，并经由路由级 `React.lazy()` 独立分包，
 *   确保主对话工作台首屏 0 KB 体积增量；
 * - 内置 {@link useVerdorChartTheme} 监听 `<html>` 主题与配色属性（琴漆朱批 × 月下竹影明暗四态），实时解析语义 CSS 变量并喂入
 *   `SVGRenderer` 矢量实例，配合幽篁磨砂 DOM 浮卡（`.verdor-echart-tooltip`）实现零闪烁四态切换；
 * - 严禁在主对话首屏、`SessionContextStrip` 或 `340px` 窄实况看板中导入本文件。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import * as echarts from 'echarts/core';
import {
  BarChart,
  LineChart,
  type BarSeriesOption,
  type LineSeriesOption,
} from 'echarts/charts';
import {
  AxisPointerComponent,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
  type AxisPointerComponentOption,
  type GridComponentOption,
  type MarkLineComponentOption,
  type TooltipComponentOption,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  AxisPointerComponent,
  MarkLineComponent,
  SVGRenderer,
]);

// ==============================
// 导出图表配置契约与语义调色板
// ==============================

/** 按需组合后的幽篁 ECharts 强类型配置项契约。 */
export type VerdorEChartsOption = echarts.ComposeOption<
  | LineSeriesOption
  | BarSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | AxisPointerComponentOption
  | MarkLineComponentOption
>;

/** 单系列图表配置项（绑定可读标签与语义 CSS 变量色）。 */
export interface ChartSeriesConfig {
  readonly label: string;
  /** 语义 CSS 颜色变量（例如 `var(--emphasis)`，严禁硬编码 Hex）。 */
  readonly color: string;
}

/** 系列键映射到系列配置的图表主题表。 */
export type ChartConfig = Readonly<Record<string, ChartSeriesConfig>>;

/**
 * 幽篁低饱和多系列图表语义色盘（双配色明暗四态自适应）。
 *
 * @remarks
 * 首系列取 `--emphasis`：在素笺/月白/夜黛下与主色一致，在「琴漆朱批 · 漆夜」下自动取明月黛色，
 * 与正文象牙白、朱批审阅色（`--verdor-lapis`）、金徽琥珀（`--verdor-amber`）及静梅紫（`--verdor-plum`）清晰拉开色相。
 */
export const VERDOR_CHART_SERIES_COLORS: readonly string[] = [
  'var(--emphasis)',
  'var(--verdor-lapis)',
  'var(--verdor-amber)',
  'var(--verdor-plum)',
  'var(--muted-foreground)',
];

/**
 * 按系列索引稳定取用幽篁语义色盘 CSS 变量。
 *
 * @param index - 系列序号（从 0 起）
 * @returns 语义 CSS 变量表达式（如 `'var(--emphasis)'`）
 */
export function getVerdorChartColor(index: number): string {
  const safe = Math.abs(Math.floor(index)) % VERDOR_CHART_SERIES_COLORS.length;
  return VERDOR_CHART_SERIES_COLORS[safe] ?? 'var(--emphasis)';
}

// ==============================
// 私有语义 CSS 变量解析与四套主题实时监听辅助
// ==============================

interface RgbTriplet {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface ResolvedVerdorChartPalette {
  readonly revision: number;
  readonly primary: string;
  readonly primaryRgb: RgbTriplet;
  readonly emphasis: string;
  readonly emphasisRgb: RgbTriplet;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly border: string;
  readonly borderRgb: RgbTriplet;
  readonly muted: string;
  readonly mutedRgb: RgbTriplet;
  readonly card: string;
  readonly fontSans: string;
  readonly fontMono: string;
}

const HASH_CHAR = String.fromCharCode(35);
const FALLBACK_ACCENT_RGB: RgbTriplet = { r: 92, g: 124, b: 168 };
const FALLBACK_MUTED_RGB: RgbTriplet = { r: 140, g: 138, b: 132 };
const FALLBACK_BORDER_RGB: RgbTriplet = { r: 128, g: 126, b: 120 };

function extractCssVarName(expr: string): string {
  const trimmed = expr.trim();
  const match = trimmed.match(/^var\(\s*(--[a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1];
  return trimmed;
}

function parseComputedColorToRgb(rawColor: string, fallback: RgbTriplet): RgbTriplet {
  const trimmed = rawColor.trim();
  if (!trimmed) return fallback;

  if (trimmed.startsWith(HASH_CHAR)) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(`${hex[0]}${hex[0]}`, 16);
      const g = Number.parseInt(`${hex[1]}${hex[1]}`, 16);
      const b = Number.parseInt(`${hex[2]}${hex[2]}`, 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r, g, b };
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return { r, g, b };
      }
    }
  }

  const rgbMatch = trimmed.match(
    /rgba?\(\s*(\d+(?:\.\d+)?)\s*[\s,]\s*(\d+(?:\.\d+)?)\s*[\s,]\s*(\d+(?:\.\d+)?)/i,
  );
  if (rgbMatch) {
    const r = Math.round(Number(rgbMatch[1]));
    const g = Math.round(Number(rgbMatch[2]));
    const b = Math.round(Number(rgbMatch[3]));
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b };
    }
  }

  return fallback;
}

function toRgbCss(rgb: RgbTriplet): string {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

function withAlpha(rgb: RgbTriplet, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Number(clamped.toFixed(3))})`;
}

function readComputedCssToken(
  styles: CSSStyleDeclaration | null,
  tokenOrExpr: string,
  fallbackRgb: RgbTriplet,
): { readonly color: string; readonly rgb: RgbTriplet } {
  const varName = extractCssVarName(tokenOrExpr);
  if (!styles) {
    return { color: toRgbCss(fallbackRgb), rgb: fallbackRgb };
  }
  const raw = varName.startsWith('--') ? styles.getPropertyValue(varName).trim() : varName;
  if (!raw) {
    return { color: toRgbCss(fallbackRgb), rgb: fallbackRgb };
  }
  const rgb = parseComputedColorToRgb(raw, fallbackRgb);
  return { color: raw.startsWith('var(') ? toRgbCss(rgb) : raw, rgb };
}

function snapshotVerdorPalette(revision: number): ResolvedVerdorChartPalette {
  const styles =
    typeof window !== 'undefined' && typeof document !== 'undefined'
      ? window.getComputedStyle(document.documentElement)
      : null;

  const primary = readComputedCssToken(styles, '--primary', FALLBACK_ACCENT_RGB);
  const emphasis = readComputedCssToken(styles, '--emphasis', primary.rgb);
  const fg = readComputedCssToken(styles, '--foreground', { r: 28, g: 27, b: 25 });
  const mutedFg = readComputedCssToken(styles, '--muted-foreground', FALLBACK_MUTED_RGB);
  const border = readComputedCssToken(styles, '--border', FALLBACK_BORDER_RGB);
  const muted = readComputedCssToken(styles, '--muted', FALLBACK_BORDER_RGB);
  const card = readComputedCssToken(styles, '--card', { r: 253, g: 253, b: 251 });

  const fontSans =
    styles?.getPropertyValue('--font-ui').trim() ||
    'Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  const fontMono =
    styles?.getPropertyValue('--font-code').trim() ||
    '"Verdor JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  return {
    revision,
    primary: primary.color,
    primaryRgb: primary.rgb,
    emphasis: emphasis.color,
    emphasisRgb: emphasis.rgb,
    foreground: fg.color,
    mutedForeground: mutedFg.color,
    border: border.color,
    borderRgb: border.rgb,
    muted: muted.color,
    mutedRgb: muted.rgb,
    card: card.color,
    fontSans,
    fontMono,
  };
}

function resolveSeriesToken(
  colorExpr: string,
  fallbackRgb: RgbTriplet,
): { readonly color: string; readonly rgb: RgbTriplet } {
  const styles =
    typeof window !== 'undefined' && typeof document !== 'undefined'
      ? window.getComputedStyle(document.documentElement)
      : null;
  return readComputedCssToken(styles, colorExpr, fallbackRgb);
}

/**
 * 订阅 `document.documentElement` 的主题与配色切换（`class` / `data-theme` / `data-palette`），
 * 自动产出最新语义色板快照以驱动 ECharts `SVGRenderer` 实时换肤。
 */
function useVerdorChartTheme(): ResolvedVerdorChartPalette {
  const [revision, setRevision] = React.useState(0);

  React.useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setRevision((prev) => prev + 1);
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-palette', 'style'],
    });
    return () => observer.disconnect();
  }, []);

  return React.useMemo(() => snapshotVerdorPalette(revision), [revision]);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface TooltipRowModel {
  readonly key: string;
  readonly label: string;
  readonly swatchColor: string;
  readonly formattedValue: string;
  readonly numericValue: number;
}

function renderVerdorTooltipHtml(params: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly rows: readonly TooltipRowModel[];
  readonly showShare?: boolean;
  readonly showTotal?: boolean;
  readonly totalLabel: string;
  readonly formattedTotal?: string;
}): string {
  const {
    title,
    subtitle,
    rows,
    showShare = false,
    showTotal = false,
    totalLabel,
    formattedTotal,
  } = params;

  const visibleRows = rows.filter((r) => Number.isFinite(r.numericValue) && r.numericValue > 0);
  if (visibleRows.length === 0) return '';

  const ordered = showShare
    ? [...visibleRows].sort((a, b) => b.numericValue - a.numericValue)
    : visibleRows;
  const total = visibleRows.reduce((sum, item) => sum + item.numericValue, 0);

  const headerHtml =
    title || subtitle
      ? `<div class="mb-2 flex items-baseline justify-between gap-3">` +
        `<span class="text-[12px] font-medium text-foreground">${escapeHtml(title)}</span>` +
        (subtitle
          ? `<span class="text-[10.5px] text-muted-foreground">${escapeHtml(subtitle)}</span>`
          : '') +
        `</div>`
      : '';

  const bodyHtml = ordered
    .map((item) => {
      const sharePct = total > 0 ? Math.round((item.numericValue / total) * 100) : 0;
      const shareBadge =
        showShare && visibleRows.length > 1
          ? `<span class="ml-1.5 font-normal text-[10.5px] text-muted-foreground">${sharePct}%</span>`
          : '';
      return (
        `<div class="flex items-center justify-between gap-3.5">` +
        `<span class="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">` +
        `<span aria-hidden="true" class="size-1.5 shrink-0 rounded-full" style="background-color:${escapeHtml(item.swatchColor)}"></span>` +
        `<span class="truncate">${escapeHtml(item.label)}</span>` +
        `</span>` +
        `<span class="shrink-0 font-mono text-[11.5px] font-medium text-foreground">${escapeHtml(item.formattedValue)}${shareBadge}</span>` +
        `</div>`
      );
    })
    .join('');

  const totalHtml =
    showTotal && visibleRows.length > 1 && formattedTotal
      ? `<div class="mt-2 flex items-center justify-between gap-3 pt-1.5 text-[11.5px] font-medium text-foreground" style="border-top:1px solid color-mix(in srgb, var(--border) 70%, transparent)">` +
        `<span>${escapeHtml(totalLabel)}</span>` +
        `<span class="font-mono">${escapeHtml(formattedTotal)}</span>` +
        `</div>`
      : '';

  return (
    `<div data-slot="verdor-chart-tooltip" class="min-w-[196px] rounded-xl border border-border/90 bg-popover/95 px-3 py-2.5 text-[11.5px] text-popover-foreground shadow-[var(--shadow-popover)] backdrop-blur-md tabular">` +
    headerHtml +
    `<div class="space-y-1.5">${bodyHtml}</div>` +
    totalHtml +
    `</div>`
  );
}

// ==============================
// 导出图表面板容器与图例原语
// ==============================

const ChartConfigContext = React.createContext<ChartConfig>({});

/** {@link ChartContainer} 组件输入属性。 */
export interface ChartContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 图表系列标签与语义颜色配置。 */
  readonly config: ChartConfig;
  /** 图表内容子节点。 */
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 统一数据图表外容器，为子组件注入 `--color-<key>` CSS 变量并启用 `tabular-nums`。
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

/** {@link ChartLegend} 组件输入属性。 */
export interface ChartLegendProps {
  /** 按顺序展示的系列键名列表。 */
  readonly keys: readonly string[];
  /** 附加到图例容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 极简图表图例条，按 {@link ChartConfig} 展示系列色点与可读名称。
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
// 导出底层 ECharts SVG 宿主组件
// ==============================

/** {@link VerdorEChart} 底层 ECharts SVG 宿主组件输入属性。 */
export interface VerdorEChartProps {
  /** ECharts 模块化配置对象。 */
  readonly option: VerdorEChartsOption;
  /** 容器高度（像素或 CSS 长度，默认 `268`）。 */
  readonly height?: number | string;
  /** 点击绘图网格内某个类目槽位（按横轴索引触发，无需精确点中细线锚点）。 */
  readonly onCategoryClick?: (categoryIndex: number) => void;
  /** 类目总数（配合 `onCategoryClick` 做越界夹紧保护）。 */
  readonly categoryCount?: number;
  /** 附加到图表容器的样式类名。 */
  readonly className?: string;
  /** 自定义 `data-slot` 标识。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 基于 `echarts/core` + `SVGRenderer` 的响应式矢量图表宿主（SSR 安全、零第三方包装依赖）。
 */
export const VerdorEChart: React.FC<VerdorEChartProps> = ({
  option,
  height = 268,
  onCategoryClick,
  categoryCount = 0,
  className,
  dataSlot = 'verdor-echart',
}) => {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const chartRef = React.useRef<echarts.EChartsType | null>(null);
  const onCategoryClickRef = React.useRef(onCategoryClick);
  const categoryCountRef = React.useRef(categoryCount);

  onCategoryClickRef.current = onCategoryClick;
  categoryCountRef.current = categoryCount;

  // 挂载与卸载 ECharts SVG 实例，并绑定 ResizeObserver 零抖动自适应尺寸
  React.useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof window === 'undefined') return;

    const instance = echarts.init(el, null, { renderer: 'svg' });
    chartRef.current = instance;

    const zr = instance.getZr();
    const resolveCategoryIndexAtPixel = (offsetX: number, offsetY: number): number | null => {
      const total = categoryCountRef.current;
      if (total <= 0) return null;
      const point: [number, number] = [offsetX, offsetY];
      if (!instance.containPixel('grid', point)) return null;
      const coord = instance.convertFromPixel({ seriesIndex: 0 }, point);
      if (!Array.isArray(coord) || typeof coord[0] !== 'number' || !Number.isFinite(coord[0])) {
        return null;
      }
      const idx = Math.round(coord[0]);
      if (idx < 0 || idx >= total) return null;
      return idx;
    };

    const handleZrClick = (event: { offsetX: number; offsetY: number }) => {
      const cb = onCategoryClickRef.current;
      if (!cb) return;
      const idx = resolveCategoryIndexAtPixel(event.offsetX, event.offsetY);
      if (idx !== null) {
        cb(idx);
      }
    };

    const handleZrMove = (event: { offsetX: number; offsetY: number }) => {
      if (!onCategoryClickRef.current) return;
      const hit = resolveCategoryIndexAtPixel(event.offsetX, event.offsetY) !== null;
      zr.setCursorStyle(hit ? 'pointer' : 'default');
    };

    zr.on('click', handleZrClick);
    zr.on('mousemove', handleZrMove);

    let rafId: number | null = null;
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
              rafId = null;
              if (chartRef.current && !chartRef.current.isDisposed()) {
                chartRef.current.resize();
              }
            });
          })
        : null;
    resizeObserver?.observe(el);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      zr.off('click', handleZrClick);
      zr.off('mousemove', handleZrMove);
      instance.dispose();
      chartRef.current = null;
    };
  }, []);

  // 配置或主题更新时以 notMerge: true 原子同步，彻底消除隐藏系列残留
  React.useEffect(() => {
    const instance = chartRef.current;
    if (!instance || instance.isDisposed()) return;
    instance.setOption(option, { notMerge: true, lazyUpdate: false });
  }, [option]);

  return (
    <div
      ref={hostRef}
      data-slot={dataSlot}
      style={{ height: typeof height === 'number' ? `${height}px` : height }}
      className={cn('w-full overflow-hidden', className)}
    />
  );
};
VerdorEChart.displayName = 'VerdorEChart';

// ==============================
// 导出双模多系列趋势主图组件（平滑渐变面积 / 独立圆角堆叠柱）
// ==============================

/** 趋势图横轴单日类目描述。 */
export interface VerdorTrendCategory {
  readonly key: string;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly subtitle?: string | null;
}

/** 趋势图单条数据系列描述。 */
export interface VerdorTrendSeries {
  readonly key: string;
  readonly label: string;
  /** 语义 CSS 颜色变量（例如 `'var(--emphasis)'`）。 */
  readonly colorVar: string;
  readonly values: readonly number[];
}

/** {@link VerdorTrendChart} 多系列趋势图组件输入属性。 */
export interface VerdorTrendChartProps {
  /** 可视化形态：`'area'` 平滑三次样条渐变面积图，`'bar'` 圆角堆叠胶囊柱图。 */
  readonly mode: 'area' | 'bar';
  /** 横轴时间类目定义列表。 */
  readonly categories: readonly VerdorTrendCategory[];
  /** 多系列折线/柱图数据集合。 */
  readonly series: readonly VerdorTrendSeries[];
  /** 当前点击锁定的类目键（如 `'2026-12-12'`），非选中柱自动柔化降暗。 */
  readonly selectedCategoryKey?: string | null;
  /** 周期日均值（大于 0 时绘制柔和水平虚线标线）。 */
  readonly averageValue?: number;
  /** 日均参考线标签文案。 */
  readonly averageLabel?: string;
  /** 纵轴刻度值格式化函数。 */
  readonly yAxisFormatter?: (value: number) => string;
  /** 悬浮提示框单系列数值格式化函数。 */
  readonly tooltipValueFormatter?: (value: number, seriesKey: string) => string;
  /** 是否在悬浮提示中追加各系列占比百分比。 */
  readonly showShareInTooltip?: boolean;
  /** 是否在悬浮提示末尾展示各系列合计行。 */
  readonly showTotalInTooltip?: boolean;
  /** 合计行展示标签。 */
  readonly totalLabel?: string;
  /** 图表区域高度（像素）。 */
  readonly height?: number;
  /** 是否启用入场与切换动画。 */
  readonly animate?: boolean;
  /** 点击某横轴类目列触发的选中回调。 */
  readonly onSelectCategory?: (categoryKey: string) => void;
  /** 附加到外层容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 幽篁高工艺多系列趋势图（收口双模 ECharts `SVGRenderer` 配置、主题同步、圆角分段与磨砂提示卡）。
 */
export const VerdorTrendChart: React.FC<VerdorTrendChartProps> = ({
  mode,
  categories,
  series,
  selectedCategoryKey = null,
  averageValue = 0,
  averageLabel = '',
  yAxisFormatter,
  tooltipValueFormatter,
  showShareInTooltip = true,
  showTotalInTooltip = true,
  totalLabel,
  height = 268,
  animate = true,
  onSelectCategory,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const resolvedTotalLabel = totalLabel ?? t('ui.chart.total');
  const palette = useVerdorChartTheme();

  const option = React.useMemo<VerdorEChartsOption>(() => {
    const resolvedSeriesMeta = series.map((s) => ({
      ...s,
      resolved: resolveSeriesToken(s.colorVar, palette.emphasisRgb),
    }));

    const selectedIdx = selectedCategoryKey
      ? categories.findIndex((c) => c.key === selectedCategoryKey)
      : -1;

    // 预计算每个类目上最顶层与最底层的非零系列索引，确保任意单日顶部柱段始终拥有圆润顶角
    const topSeriesIdxByCat: number[] = categories.map((_, catIdx) => {
      let topIdx = -1;
      resolvedSeriesMeta.forEach((s, sIdx) => {
        if ((s.values[catIdx] ?? 0) > 0) topIdx = sIdx;
      });
      return topIdx;
    });
    const nonZeroCountByCat: number[] = categories.map((_, catIdx) =>
      resolvedSeriesMeta.reduce((acc, s) => acc + ((s.values[catIdx] ?? 0) > 0 ? 1 : 0), 0),
    );

    const markLineData: NonNullable<MarkLineComponentOption['data']> = [];
    if (averageValue > 0) {
      markLineData.push({
        yAxis: averageValue,
        lineStyle: {
          color: withAlpha(palette.emphasisRgb, 0.38),
          type: [4, 4],
          width: 1.25,
        },
        label: {
          show: Boolean(averageLabel),
          formatter: () => averageLabel,
          position: 'insideEndTop',
          color: palette.emphasis,
          fontFamily: palette.fontSans,
          fontSize: 10.5,
          fontWeight: 500,
          distance: [0, 4],
        },
      });
    }
    if (mode === 'area' && selectedIdx >= 0) {
      markLineData.push({
        xAxis: selectedIdx,
        lineStyle: {
          color: withAlpha(palette.emphasisRgb, 0.68),
          type: 'solid',
          width: 1.25,
        },
        label: { show: false },
      });
    }

    const echartsSeries: Array<LineSeriesOption | BarSeriesOption> = resolvedSeriesMeta.map(
      (s, sIdx) => {
        const { color, rgb } = s.resolved;
        const attachMarkLine =
          sIdx === 0 && markLineData.length > 0
            ? {
                symbol: ['none', 'none'] as [string, string],
                silent: true,
                animation: false,
                data: markLineData,
              }
            : undefined;

        if (mode === 'area') {
          return {
            id: s.key,
            name: s.label,
            type: 'line',
            stack: 'verdor-usage-stack',
            smooth: 0.36,
            smoothMonotone: 'x',
            showSymbol: categories.length <= 1,
            symbol: 'circle',
            symbolSize: 7,
            cursor: onSelectCategory ? 'pointer' : 'default',
            lineStyle: {
              width: 2,
              color,
              cap: 'round',
              join: 'round',
            },
            itemStyle: {
              color: palette.card,
              borderColor: color,
              borderWidth: 2,
            },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: withAlpha(rgb, 0.28) },
                { offset: 0.82, color: withAlpha(rgb, 0.04) },
                { offset: 1, color: withAlpha(rgb, 0) },
              ]),
            },
            emphasis: {
              focus: 'none',
              scale: true,
              itemStyle: {
                color: palette.card,
                borderColor: color,
                borderWidth: 2.4,
                shadowBlur: 8,
                shadowColor: withAlpha(rgb, 0.36),
              },
            },
            markLine: attachMarkLine,
            data: [...s.values],
          } satisfies LineSeriesOption;
        }

        return {
          id: s.key,
          name: s.label,
          type: 'bar',
          stack: 'verdor-usage-stack',
          barMaxWidth: 30,
          barMinWidth: 8,
          barCategoryGap: '36%',
          cursor: onSelectCategory ? 'pointer' : 'default',
          emphasis: {
            focus: 'none',
            itemStyle: {
              shadowBlur: 10,
              shadowColor: withAlpha(rgb, 0.24),
            },
          },
          markLine: attachMarkLine,
          data: s.values.map((val, catIdx) => {
            const isTop = topSeriesIdxByCat[catIdx] === sIdx;
            const segCount = nonZeroCountByCat[catIdx] ?? 0;
            const dimmed = selectedIdx >= 0 && selectedIdx !== catIdx;
            return {
              value: val,
              itemStyle: {
                color,
                opacity: dimmed ? 0.38 : 1,
                borderColor: palette.card,
                borderWidth: segCount > 1 && val > 0 ? 1 : 0,
                borderRadius: isTop ? (segCount <= 1 ? [5, 5, 2, 2] : [5, 5, 0, 0]) : [0, 0, 0, 0],
              },
            };
          }),
        } satisfies BarSeriesOption;
      },
    );

    const singleCategory = categories.length <= 1;

    return {
      animation: animate,
      animationDuration: 360,
      animationDurationUpdate: 240,
      animationEasing: 'cubicOut',
      animationEasingUpdate: 'cubicOut',
      textStyle: {
        fontFamily: palette.fontSans,
        color: palette.mutedForeground,
      },
      grid: {
        top: 16,
        right: 12,
        bottom: 6,
        left: 6,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        boundaryGap: mode === 'bar' || singleCategory,
        data: categories.map((c) => c.shortLabel),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: palette.mutedForeground,
          fontSize: 10.5,
          fontFamily: palette.fontMono,
          margin: 10,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: {
          show: true,
          lineStyle: {
            color: withAlpha(palette.borderRgb, 0.58),
            width: 1,
            type: 'solid',
          },
        },
        axisLabel: {
          color: palette.mutedForeground,
          fontSize: 10.5,
          fontFamily: palette.fontMono,
          margin: 10,
          formatter: (val: number) => (yAxisFormatter ? yAxisFormatter(val) : String(val)),
        },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        enterable: false,
        transitionDuration: animate ? 0.16 : 0,
        className: 'verdor-echart-tooltip',
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow: none;',
        axisPointer:
          mode === 'bar'
            ? {
                type: 'shadow',
                shadowStyle: {
                  color: withAlpha(palette.mutedRgb, 0.46),
                },
              }
            : {
                type: 'line',
                lineStyle: {
                  color: withAlpha(palette.emphasisRgb, 0.46),
                  width: 1.25,
                  type: [3, 3],
                },
              },
        formatter: (rawParams: unknown) => {
          const items = Array.isArray(rawParams) ? rawParams : [rawParams];
          const first = items[0] as { dataIndex?: number } | undefined;
          const catIdx = typeof first?.dataIndex === 'number' ? first.dataIndex : -1;
          const category = catIdx >= 0 ? categories[catIdx] : undefined;
          if (!category) return '';

          const rows: TooltipRowModel[] = resolvedSeriesMeta.map((s) => {
            const val = Number(s.values[catIdx] ?? 0) || 0;
            return {
              key: s.key,
              label: s.label,
              swatchColor: s.colorVar,
              numericValue: val,
              formattedValue: tooltipValueFormatter
                ? tooltipValueFormatter(val, s.key)
                : String(val),
            };
          });
          const sum = rows.reduce((acc, r) => acc + (r.numericValue > 0 ? r.numericValue : 0), 0);

          return renderVerdorTooltipHtml({
            title: category.fullLabel,
            subtitle: category.subtitle,
            rows,
            showShare: showShareInTooltip,
            showTotal: showTotalInTooltip,
            totalLabel: resolvedTotalLabel,
            formattedTotal: tooltipValueFormatter
              ? tooltipValueFormatter(sum, '__total__')
              : String(sum),
          });
        },
      },
      series: echartsSeries,
    };
  }, [
    animate,
    averageLabel,
    averageValue,
    categories,
    mode,
    onSelectCategory,
    palette,
    resolvedTotalLabel,
    selectedCategoryKey,
    series,
    showShareInTooltip,
    showTotalInTooltip,
    tooltipValueFormatter,
    yAxisFormatter,
  ]);

  const handleCategoryClick = React.useCallback(
    (catIdx: number) => {
      if (!onSelectCategory) return;
      const target = categories[catIdx];
      if (target) {
        onSelectCategory(target.key);
      }
    },
    [categories, onSelectCategory],
  );

  return (
    <VerdorEChart
      option={option}
      height={height}
      categoryCount={categories.length}
      onCategoryClick={onSelectCategory ? handleCategoryClick : undefined}
      dataSlot="verdor-trend-echart"
      className={className}
    />
  );
};
VerdorTrendChart.displayName = 'VerdorTrendChart';

// ==============================
// 导出轻量微图原语（KPI Sparkline & 右侧抽屉单助手趋势微图）
// ==============================

/** {@link MiniSparkline} 迷你折线微图输入属性。 */
export interface MiniSparklineProps {
  /** 有序数值序列。 */
  readonly values: readonly number[];
  /** 语义 CSS 变量色（例如 `'var(--emphasis)'` / `'var(--verdor-lapis)'`）。 */
  readonly colorVar?: string;
  /** 微图画布宽度（像素）。 */
  readonly width?: number;
  /** 微图画布高度（像素）。 */
  readonly height?: number;
  /** 附加到 SVG 根元素的样式类名。 */
  readonly className?: string;
}

/**
 * 构建首帧 / Node SSR 静态平滑微线路径，保证挂载前后零空白闪烁。
 */
function buildStaticSparklineSvgPaths(
  values: readonly number[],
  width: number,
  height: number,
): { readonly linePath: string; readonly areaPath: string } {
  const padX = 2;
  const padTop = 3;
  const padBottom = 2;
  const plotW = Math.max(1, width - padX * 2);
  const plotH = Math.max(1, height - padTop - padBottom);
  const safe = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const maxVal = Math.max(...safe, 1);

  const pts = safe.map((v, idx) => {
    const ratioX = safe.length > 1 ? idx / (safe.length - 1) : 0.5;
    const ratioY = v / maxVal;
    return {
      x: Number((padX + ratioX * plotW).toFixed(2)),
      y: Number((padTop + (1 - ratioY) * plotH).toFixed(2)),
    };
  });

  if (pts.length === 0) return { linePath: '', areaPath: '' };
  let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const midX = Number(((curr.x + next.x) / 2).toFixed(2));
    d += ` C ${midX} ${curr.y}, ${midX} ${next.y}, ${next.x} ${next.y}`;
  }
  const baseY = Number((height - padBottom).toFixed(2));
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const area = `${d} L ${last.x} ${baseY} L ${first.x} ${baseY} Z`;
  return { linePath: d, areaPath: area };
}

/**
 * `[Renderer]` 固定尺寸 KPI 迷你趋势微线（客户端由 ECharts `SVGRenderer` 驱动，首帧/SSR 静态 SVG 无缝兜底）。
 */
export const MiniSparkline: React.FC<MiniSparklineProps> = ({
  values,
  colorVar = 'var(--emphasis)',
  width = 72,
  height = 26,
  className,
}) => {
  const palette = useVerdorChartTheme();
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const [hydrated, setHydrated] = React.useState(false);
  const rawId = React.useId();
  const gradId = React.useMemo(
    () => `verdor-spark-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawId],
  );

  const safeValues = React.useMemo(
    () => values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)),
    [values],
  );

  const option = React.useMemo<VerdorEChartsOption>(() => {
    const { color, rgb } = resolveSeriesToken(colorVar, palette.emphasisRgb);
    return {
      animation: false,
      grid: { top: 3, right: 2, bottom: 2, left: 2, containLabel: false },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        show: false,
        data: safeValues.map((_, i) => i),
      },
      yAxis: {
        type: 'value',
        show: false,
        min: 0,
      },
      series: [
        {
          type: 'line',
          smooth: 0.38,
          smoothMonotone: 'x',
          silent: true,
          showSymbol: false,
          lineStyle: { width: 1.65, color, cap: 'round' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: withAlpha(rgb, 0.26) },
              { offset: 1, color: withAlpha(rgb, 0) },
            ]),
          },
          data: safeValues,
        },
      ],
    };
  }, [colorVar, palette, safeValues]);

  React.useEffect(() => {
    const el = hostRef.current;
    if (!el || safeValues.length < 2 || typeof window === 'undefined') return;
    const instance = echarts.init(el, null, { renderer: 'svg', width, height });
    instance.setOption(option, { notMerge: true });
    setHydrated(true);
    return () => {
      instance.dispose();
    };
  }, [height, option, safeValues.length, width]);

  if (safeValues.length < 2) return null;

  const fallbackPaths = buildStaticSparklineSvgPaths(safeValues, width, height);

  return (
    <div
      data-slot="verdor-mini-sparkline"
      aria-hidden="true"
      className={cn('relative shrink-0 overflow-hidden', className)}
      style={{ width, height }}
    >
      {!hydrated ? (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colorVar} stopOpacity={0.25} />
              <stop offset="100%" stopColor={colorVar} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={fallbackPaths.areaPath} fill={`url(#${gradId})`} />
          <path
            d={fallbackPaths.linePath}
            stroke={colorVar}
            strokeWidth={1.65}
            strokeLinecap="round"
          />
        </svg>
      ) : null}
      <div ref={hostRef} className="absolute inset-0" />
    </div>
  );
};
MiniSparkline.displayName = 'MiniSparkline';

/** {@link ProviderMiniAreaChart} 单日/单时数据点结构。 */
export interface ProviderMiniTrendPoint {
  /** 桶稳定键（如日期或小时键）。 */
  readonly dayKey: string;
  /** 横轴短展示标签。 */
  readonly dayLabel: string;
  /** 悬浮提示完整日期/时间标签。 */
  readonly fullLabel: string;
  /** 当前统计指标数值。 */
  readonly value: number;
  /** 该时间桶对应的对话轮次数。 */
  readonly turnCount: number;
}

/** {@link ProviderMiniAreaChart} 单助手趋势微图组件输入属性。 */
export interface ProviderMiniAreaChartProps {
  /** 时间序列数据点列表。 */
  readonly data: readonly ProviderMiniTrendPoint[];
  /** 系列展示名称。 */
  readonly seriesLabel: string;
  /** 语义 CSS 变量色（默认 `'var(--emphasis)'`）。 */
  readonly colorVar?: string;
  /** 数值格式化函数。 */
  readonly valueFormatter: (value: number) => string;
  /** 是否启用动画。 */
  readonly animate?: boolean;
}

/**
 * `[Renderer]` 右侧详情抽屉专属单助手趋势微图（消费 `detail.dailyBuckets`，基于 ECharts `SVGRenderer`）。
 */
export const ProviderMiniAreaChart: React.FC<ProviderMiniAreaChartProps> = ({
  data,
  seriesLabel,
  colorVar = 'var(--emphasis)',
  valueFormatter,
  animate = true,
}) => {
  const { t } = useAppTranslation('common');
  const palette = useVerdorChartTheme();

  const config = React.useMemo<ChartConfig>(
    () => ({
      value: { label: seriesLabel, color: colorVar },
    }),
    [colorVar, seriesLabel],
  );

  const option = React.useMemo<VerdorEChartsOption>(() => {
    const { color, rgb } = resolveSeriesToken(colorVar, palette.emphasisRgb);
    const singlePoint = data.length <= 1;

    return {
      animation: animate,
      animationDuration: 320,
      animationEasing: 'cubicOut',
      grid: {
        top: 10,
        right: 12,
        bottom: 4,
        left: 8,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        boundaryGap: singlePoint,
        data: data.map((d) => d.dayLabel),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: palette.mutedForeground,
          fontFamily: palette.fontMono,
          fontSize: 10,
          margin: 6,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: 'value',
        show: false,
        min: 0,
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        enterable: false,
        transitionDuration: animate ? 0.14 : 0,
        className: 'verdor-echart-tooltip',
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow: none;',
        axisPointer: {
          type: 'line',
          lineStyle: {
            color: withAlpha(rgb, 0.45),
            width: 1.25,
            type: [3, 3],
          },
        },
        formatter: (rawParams: unknown) => {
          const items = Array.isArray(rawParams) ? rawParams : [rawParams];
          const first = items[0] as { dataIndex?: number } | undefined;
          const idx = typeof first?.dataIndex === 'number' ? first.dataIndex : -1;
          const matched = idx >= 0 ? data[idx] : undefined;
          if (!matched) return '';
          const subtitle =
            matched.turnCount > 0 ? t('ui.chart.turnCount', { count: matched.turnCount }) : null;
          return renderVerdorTooltipHtml({
            title: matched.fullLabel,
            subtitle,
            rows: [
              {
                key: 'value',
                label: seriesLabel,
                swatchColor: colorVar,
                numericValue: matched.value,
                formattedValue: valueFormatter(matched.value),
              },
            ],
            showShare: false,
            showTotal: false,
            totalLabel: t('ui.chart.total'),
          });
        },
      },
      series: [
        {
          name: seriesLabel,
          type: 'line',
          smooth: 0.36,
          smoothMonotone: 'x',
          showSymbol: singlePoint,
          symbol: 'circle',
          symbolSize: 6,
          lineStyle: {
            width: 1.85,
            color,
            cap: 'round',
          },
          itemStyle: {
            color: palette.card,
            borderColor: color,
            borderWidth: 2,
          },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: withAlpha(rgb, 0.28) },
              { offset: 1, color: withAlpha(rgb, 0) },
            ]),
          },
          emphasis: {
            scale: true,
            itemStyle: {
              color: palette.card,
              borderColor: color,
              borderWidth: 2.2,
            },
          },
          data: data.map((d) => d.value),
        },
      ],
    };
  }, [animate, colorVar, data, palette, seriesLabel, t, valueFormatter]);

  if (data.length === 0) return null;

  return (
    <ChartContainer config={config}>
      <VerdorEChart
        option={option}
        height={108}
        categoryCount={data.length}
        dataSlot="verdor-provider-mini-echart"
      />
    </ChartContainer>
  );
};
ProviderMiniAreaChart.displayName = 'ProviderMiniAreaChart';

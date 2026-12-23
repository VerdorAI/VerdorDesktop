/**
 * `[Renderer]` 一体化「本地消耗总览」精密仪表台与双模丝绒趋势图（`design/0056 §二.2.3`）。
 *
 * @remarks
 * - 严格经由 `@/components/ui/chart` 消费 Recharts v3 绘图原语与幽篁语义调色板，严禁直导 `recharts`；
 * - 将四维 KPI（含迷你 Sparkline）、Token 四色构成带与每日双模趋势图（`面积趋势` / `堆叠柱图` × `Token` / `费用`）
 *   融合于同一纸面仪表台；
 * - 悬浮准线、多层发光锚点与磨砂浮卡采用合成层 `translate3d` 丝绒平滑滑行（首次移入瞬时对齐零飞出）；
 * - 支持点击图例开关单个助手系列，以及点击日期点/柱联动切换顶部 KPI 与构成带为当日切片。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import type {
  UsageDailyBucketDto,
  UsageLocalSummaryDto,
  UsageMetricsDto,
} from '@shared/types/index';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ChartContainer,
  ChartGlideCursor,
  ChartGlideDot,
  ChartTooltipContent,
  MiniSparkline,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  getVerdorChartColor,
  type ChartConfig,
} from '@/components/ui/chart';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { UsageChartMetric } from '@/stores/usage.store';
import {
  buildTokenComposition,
  formatDayKeyFull,
  formatDayKeyShort,
  formatUsagePercent,
  formatUsageTokens,
  formatUsageUsd,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性与图形类型契约
// ==============================

/** 每日趋势图可视化形态。 */
export type UsageChartMode = 'area' | 'bar';

export interface DailyTrendChartProps {
  readonly buckets: readonly UsageDailyBucketDto[];
  readonly metric: UsageChartMetric;
  readonly onChangeMetric: (metric: UsageChartMetric) => void;
  /** `providerId -> displayName` 映射表，用于图例与悬浮提示的自然中文展示。 */
  readonly providerNameMap: Readonly<Record<string, string>>;
  /** 当前点击高亮的日期键（`YYYY-MM-DD`）。 */
  readonly selectedDayKey: string | null;
  readonly onSelectDayKey: (dayKey: string | null) => void;
  /** 可选本地消耗汇总 KPI（传入时与趋势图融合呈现一体化仪表台，点击日期自动联动为当日切片）。 */
  readonly summary?: UsageLocalSummaryDto | null;
}

// ==============================
// 私有数据整形与聚合辅助
// ==============================

interface ChartRow {
  readonly dayKey: string;
  readonly dayLabel: string;
  readonly turnCount: number;
  readonly [seriesKey: string]: string | number;
}

interface SeriesSummary {
  readonly allKeys: readonly string[];
  readonly visibleKeys: readonly string[];
  readonly config: ChartConfig;
  readonly rows: readonly ChartRow[];
  readonly hasAnyValue: boolean;
  readonly averageValue: number;
  readonly isFallbackTotal: boolean;
}

function buildChartSeries(
  buckets: readonly UsageDailyBucketDto[],
  metric: UsageChartMetric,
  providerNameMap: Readonly<Record<string, string>>,
  hiddenSeries: ReadonlySet<string>,
  fallbackCostLabel: string,
  fallbackTokensLabel: string,
): SeriesSummary {
  const providerTotals = new Map<string, number>();

  for (const bucket of buckets) {
    for (const [providerId, usage] of Object.entries(bucket.byProvider)) {
      const value = metric === 'cost' ? usage.costUsd : sumUsageTokens(usage);
      if (value > 0) {
        providerTotals.set(providerId, (providerTotals.get(providerId) ?? 0) + value);
      }
    }
  }

  const orderedProviders = Array.from(providerTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  const isFallbackTotal = orderedProviders.length === 0;
  const allKeys = isFallbackTotal ? ['__total__'] : orderedProviders;
  const filteredKeys = isFallbackTotal
    ? allKeys
    : allKeys.filter((key) => !hiddenSeries.has(key));
  const visibleKeys = filteredKeys.length > 0 ? filteredKeys : allKeys;

  const configMap: Record<string, { readonly label: string; readonly color: string }> = {};
  if (isFallbackTotal) {
    configMap.__total__ = {
      label: metric === 'cost' ? fallbackCostLabel : fallbackTokensLabel,
      color: getVerdorChartColor(0),
    };
  } else {
    orderedProviders.forEach((providerId, idx) => {
      configMap[providerId] = {
        label: providerNameMap[providerId] || providerId,
        color: getVerdorChartColor(idx),
      };
    });
  }

  let hasAnyValue = false;
  let totalVisibleSum = 0;
  const rows: ChartRow[] = buckets.map((bucket) => {
    const row: Record<string, string | number> = {
      dayKey: bucket.dayKey,
      dayLabel: formatDayKeyShort(bucket.dayKey),
      turnCount: bucket.turnCount,
    };
    let rowVisibleSum = 0;
    if (isFallbackTotal) {
      const val = metric === 'cost' ? bucket.total.costUsd : sumUsageTokens(bucket.total);
      const safe = val > 0 ? val : 0;
      row.__total__ = safe;
      rowVisibleSum = safe;
      if (safe > 0) hasAnyValue = true;
    } else {
      for (const providerId of orderedProviders) {
        const usage = bucket.byProvider[providerId];
        const val = usage ? (metric === 'cost' ? usage.costUsd : sumUsageTokens(usage)) : 0;
        const safe = val > 0 ? val : 0;
        row[providerId] = safe;
        if (!hiddenSeries.has(providerId)) {
          rowVisibleSum += safe;
        }
        if (safe > 0) hasAnyValue = true;
      }
    }
    totalVisibleSum += rowVisibleSum;
    return row as ChartRow;
  });

  const averageValue = buckets.length > 0 ? totalVisibleSum / buckets.length : 0;

  return {
    allKeys,
    visibleKeys,
    config: configMap,
    rows,
    hasAnyValue,
    averageValue,
    isFallbackTotal,
  };
}

function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function resolveDayKeyFromChartEvent(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const record = event as {
    activePayload?: ReadonlyArray<{ payload?: { dayKey?: unknown } }>;
    payload?: { dayKey?: unknown };
    dayKey?: unknown;
  };
  const fromActive = record.activePayload?.[0]?.payload?.dayKey;
  if (typeof fromActive === 'string' && fromActive) return fromActive;
  if (typeof record.payload?.dayKey === 'string' && record.payload.dayKey) {
    return record.payload.dayKey;
  }
  if (typeof record.dayKey === 'string' && record.dayKey) return record.dayKey;
  return null;
}

// ==============================
// 导出一体化本地消耗仪表台与趋势图组件
// ==============================

/**
 * `[Renderer]` 下半区一体化「本地消耗总览」精密仪表台（KPI + Token 构成带 + 每日双模丝绒趋势图）。
 */
export const DailyTrendChart: React.FC<DailyTrendChartProps> = ({
  buckets,
  metric,
  onChangeMetric,
  providerNameMap,
  selectedDayKey,
  onSelectDayKey,
  summary,
}) => {
  const { t, locale } = useAppTranslation('market');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const animateChart = effectiveMotionMode !== 'off';

  const idPrefix = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [chartMode, setChartMode] = React.useState<UsageChartMode>('area');
  const [hiddenSeries, setHiddenSeries] = React.useState<ReadonlySet<string>>(() => new Set());
  const [hoveredCompKey, setHoveredCompKey] = React.useState<string | null>(null);
  const [hoveredDayKey, setHoveredDayKey] = React.useState<string | null>(null);
  const [chartGliding, setChartGliding] = React.useState(false);

  const enteredRef = React.useRef(false);
  const glideRafRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (glideRafRef.current !== null) cancelAnimationFrame(glideRafRef.current);
    };
  }, []);

  const fallbackCostLabel = t('usage.chart.fallbackCost');
  const fallbackTokensLabel = t('usage.chart.fallbackTokens');
  const { allKeys, visibleKeys, config, rows, hasAnyValue, averageValue, isFallbackTotal } =
    React.useMemo(
      () =>
        buildChartSeries(
          buckets,
          metric,
          providerNameMap,
          hiddenSeries,
          fallbackCostLabel,
          fallbackTokensLabel,
        ),
      [buckets, fallbackCostLabel, fallbackTokensLabel, hiddenSeries, metric, providerNameMap],
    );

  // 切换数据/模式时重置悬停丝滑状态，保证首入瞬移不飞出
  React.useEffect(() => {
    enteredRef.current = false;
    setChartGliding(false);
    setHoveredDayKey(null);
  }, [chartMode, metric, buckets.length]);

  const selectedBucket = React.useMemo(
    () => (selectedDayKey ? buckets.find((b) => b.dayKey === selectedDayKey) ?? null : null),
    [buckets, selectedDayKey],
  );

  // KPI 与 Token 构成带随点击日期联动切换为当日切片
  const activeMetrics: UsageMetricsDto | undefined = selectedBucket?.total ?? summary?.total;
  const activeTotalTokens = sumUsageTokens(activeMetrics);
  const periodTotalTokens = sumUsageTokens(summary?.total);
  const activeCacheRead = activeMetrics?.cacheReadTokens ?? 0;
  const activeCacheTotal = activeCacheRead + (activeMetrics?.cacheWriteTokens ?? 0);
  const activeCostUsd = activeMetrics?.costUsd ?? 0;
  const activeTurns = selectedBucket ? selectedBucket.turnCount : (summary?.totalTurns ?? 0);

  const activeCacheHitRate = React.useMemo(() => {
    if (!selectedBucket) {
      return (summary?.cacheHitRate ?? 0) * 100;
    }
    const denom = activeCacheRead + (selectedBucket.total.inputTokens ?? 0);
    return denom > 0 ? (activeCacheRead / denom) * 100 : 0;
  }, [activeCacheRead, selectedBucket, summary?.cacheHitRate]);

  const compositionSegments = React.useMemo(
    () => buildTokenComposition(activeMetrics),
    [activeMetrics, locale],
  );
  const hoveredCompSegment = React.useMemo(
    () =>
      hoveredCompKey
        ? compositionSegments.find((seg) => seg.key === hoveredCompKey) ?? null
        : null,
    [compositionSegments, hoveredCompKey],
  );

  const tokenSparkValues = React.useMemo(
    () => buckets.map((b) => sumUsageTokens(b.total)),
    [buckets],
  );
  const costSparkValues = React.useMemo(() => buckets.map((b) => b.total.costUsd), [buckets]);

  const formatYAxis = React.useCallback(
    (value: number) => {
      if (metric === 'cost') {
        if (!Number.isFinite(value) || value <= 0) return '$0';
        return value >= 10 ? `$${Math.round(value)}` : `$${value.toFixed(1)}`;
      }
      return formatUsageTokens(value);
    },
    [metric],
  );

  const formatTooltipValue = React.useCallback(
    (value: number) => (metric === 'cost' ? formatUsageUsd(value) : formatUsageTokens(value)),
    [metric],
  );

  const toggleSeriesVisibility = React.useCallback(
    (key: string) => {
      setHiddenSeries((prev) => {
        const next = new Set(prev);
        if (next.has(key)) {
          next.delete(key);
        } else if (next.size < allKeys.length - 1) {
          next.add(key);
        }
        return next;
      });
    },
    [allKeys.length],
  );

  const handleChartMouseMove = React.useCallback((state: unknown) => {
    const dayKey = resolveDayKeyFromChartEvent(state);
    if (dayKey) {
      setHoveredDayKey((prev) => (prev === dayKey ? prev : dayKey));
    }
    if (!enteredRef.current) {
      enteredRef.current = true;
      if (typeof requestAnimationFrame === 'function') {
        glideRafRef.current = requestAnimationFrame(() => {
          setChartGliding(true);
        });
      }
    }
  }, []);

  const handleChartMouseLeave = React.useCallback(() => {
    enteredRef.current = false;
    if (glideRafRef.current !== null) {
      cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = null;
    }
    setChartGliding(false);
    setHoveredDayKey(null);
  }, []);

  const handleChartClick = React.useCallback(
    (entry: unknown) => {
      const dayKey = resolveDayKeyFromChartEvent(entry);
      if (!dayKey) return;
      onSelectDayKey(selectedDayKey === dayKey ? null : dayKey);
    },
    [onSelectDayKey, selectedDayKey],
  );

  const avgDailyTokens = buckets.length > 0 ? periodTotalTokens / buckets.length : 0;
  const avgLabelText =
    averageValue > 0 ? t('usage.chart.dailyAvg', { value: formatYAxis(averageValue) }) : '';

  return (
    <section
      data-slot="usage-daily-trend-card"
      className="@container/telemetry overflow-hidden rounded-xl border border-border/75 bg-card shadow-2xs select-none"
    >
      {/* 顶带：一体化四维 KPI 概览条（零内部方框、按容器宽度 4 列 <-> 2×2 自适应） */}
      {summary ? (
        <div
          data-slot="usage-kpi-strip"
          className="grid grid-cols-2 gap-y-4 px-2 pt-5 pb-4.5 @[780px]/telemetry:grid-cols-4"
        >
          {/* KPI 1：总消耗 Token + 迷你趋势曲线 */}
          <div className="flex flex-col justify-between gap-1.5 px-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-muted-foreground">
                {t('usage.chart.kpiTotalTokens')}
              </span>
              {selectedBucket ? (
                <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  {t('usage.chart.daySlice')}
                </span>
              ) : null}
            </div>
            <div className="flex items-end justify-between gap-2">
              <span className="font-mono text-[24px] font-semibold leading-none tracking-tight text-foreground tabular select-text">
                {formatUsageTokens(activeTotalTokens)}
              </span>
              <MiniSparkline values={tokenSparkValues} colorVar="var(--primary)" />
            </div>
            <div className="truncate text-[11px] text-muted-foreground tabular">
              {selectedBucket
                ? t('usage.chart.dayShare', {
                    pct:
                      periodTotalTokens > 0
                        ? ((activeTotalTokens / periodTotalTokens) * 100).toFixed(1)
                        : '0',
                  })
                : buckets.length > 1
                  ? t('usage.chart.dailyAvgAndCache', {
                      avg: formatUsageTokens(avgDailyTokens),
                      cache: formatUsageTokens(activeCacheTotal),
                    })
                  : t('usage.chart.inputAndOutput', {
                      input: formatUsageTokens(activeMetrics?.inputTokens ?? 0),
                      output: formatUsageTokens(activeMetrics?.outputTokens ?? 0),
                    })}
            </div>
          </div>

          {/* KPI 2：缓存命中率 + 极简比例微轨 */}
          <div className="relative flex flex-col justify-between gap-1.5 px-4 before:absolute before:top-1 before:bottom-1 before:left-0 before:w-px before:bg-border/70">
            <div className="text-[11.5px] font-medium text-muted-foreground">
              {t('usage.chart.kpiCacheHitRate')}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[24px] font-semibold leading-none tracking-tight text-foreground tabular select-text">
                {formatUsagePercent(activeCacheHitRate, 1)}
              </span>
              <div
                aria-hidden="true"
                className="h-1.5 w-[60px] shrink-0 overflow-hidden rounded-full bg-foreground/[0.09]"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                  style={{ width: `${Math.max(0, Math.min(100, activeCacheHitRate))}%` }}
                />
              </div>
            </div>
            <div className="truncate text-[11px] text-muted-foreground tabular">
              {t('usage.chart.cacheReadSub', { tokens: formatUsageTokens(activeCacheRead) })}
            </div>
          </div>

          {/* KPI 3：估算费用 + 迷你费用曲线 */}
          <div className="relative flex flex-col justify-between gap-1.5 px-4 @[780px]/telemetry:before:absolute @[780px]/telemetry:before:top-1 @[780px]/telemetry:before:bottom-1 @[780px]/telemetry:before:left-0 @[780px]/telemetry:before:w-px @[780px]/telemetry:before:bg-border/70">
            <div className="text-[11.5px] font-medium text-muted-foreground">
              {t('usage.chart.kpiEstimatedCost')}
            </div>
            <div className="flex items-end justify-between gap-2">
              <span className="font-mono text-[24px] font-semibold leading-none tracking-tight text-foreground tabular select-text">
                {formatUsageUsd(activeCostUsd)}
              </span>
              {costSparkValues.some((v) => v > 0) ? (
                <MiniSparkline values={costSparkValues} colorVar="var(--verdor-lapis)" />
              ) : null}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {t('usage.chart.estimatedCostSub')}
            </div>
          </div>

          {/* KPI 4：活跃回合 */}
          <div className="relative flex flex-col justify-between gap-1.5 px-4 before:absolute before:top-1 before:bottom-1 before:left-0 before:w-px before:bg-border/70">
            <div className="text-[11.5px] font-medium text-muted-foreground">
              {t('usage.chart.kpiActiveTurns')}
            </div>
            <div className="flex items-baseline gap-1">
              <span className="font-mono text-[24px] font-semibold leading-none tracking-tight text-foreground tabular select-text">
                {t('usage.chart.turnsUnit', { count: activeTurns })}
              </span>
            </div>
            <div className="truncate text-[11px] text-muted-foreground tabular">
              {selectedBucket
                ? t('usage.chart.dayTurnsSub', { day: formatDayKeyFull(selectedBucket.dayKey) })
                : t('usage.chart.periodCoverageSub', {
                    sessions: summary.activeSessions,
                    providers: summary.activeProviders,
                  })}
            </div>
          </div>
        </div>
      ) : null}

      {/* 中带：Token 四色构成比例色带（无边框柔底面，支持悬停双向高亮） */}
      {compositionSegments.length > 0 ? (
        <div
          data-slot="usage-token-composition"
          className="mx-5 rounded-lg bg-secondary/40 px-4 py-3"
        >
          <div className="flex items-center justify-between gap-2 text-[11.5px]">
            <span className="font-medium text-foreground">{t('usage.chart.compositionTitle')}</span>
            <span className="truncate text-[11px] text-muted-foreground tabular">
              {hoveredCompSegment
                ? t('usage.chart.compositionHoverDetail', {
                    label: hoveredCompSegment.label,
                    tokens: formatUsageTokens(hoveredCompSegment.value),
                    pct: hoveredCompSegment.percent.toFixed(1),
                  })
                : t('usage.chart.compositionHoverHint')}
            </span>
          </div>

          <div className="mt-2.5 flex h-2 w-full items-stretch gap-0.5">
            {compositionSegments.map((seg) => {
              const isHovered = hoveredCompKey === seg.key;
              const isDimmed = hoveredCompKey !== null && !isHovered;
              return (
                <div
                  key={seg.key}
                  onMouseEnter={() => setHoveredCompKey(seg.key)}
                  onMouseLeave={() => setHoveredCompKey(null)}
                  title={`${seg.label} ${formatUsageTokens(seg.value)} (${seg.percent.toFixed(1)}%)`}
                  className={cn(
                    'h-full rounded-xs cursor-pointer transition-[opacity,transform] duration-150 ease-out',
                    isHovered && 'scale-y-125',
                    isDimmed && 'opacity-35',
                  )}
                  style={{
                    width: `${Math.max(seg.percent, 1.5)}%`,
                    backgroundColor: seg.colorVar,
                  }}
                />
              );
            })}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground tabular">
            {compositionSegments.map((seg) => {
              const isHovered = hoveredCompKey === seg.key;
              return (
                <span
                  key={seg.key}
                  onMouseEnter={() => setHoveredCompKey(seg.key)}
                  onMouseLeave={() => setHoveredCompKey(null)}
                  className={cn(
                    'inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-150 ease-out',
                    isHovered && 'text-foreground',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-[7px] shrink-0 rounded-xs"
                    style={{ backgroundColor: seg.colorVar }}
                  />
                  <span>{seg.label}</span>
                  <strong className="font-mono font-medium text-foreground">
                    {seg.percent.toFixed(1)}%
                  </strong>
                  <span className="font-mono opacity-80">({formatUsageTokens(seg.value)})</span>
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 主图工作区：工具条（标题 + 交互系列开关 + 图形/指标切换） + 双模丝绒趋势图 */}
      <div className="px-5 pt-5 pb-4.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="shrink-0 text-[13px] font-medium text-foreground">
              {t('usage.chart.dailyTrendTitle')}
            </h3>

            {/* 可点击开关的交互式系列图例芯片 */}
            {!isFallbackTotal && allKeys.length > 0 ? (
              <div
                data-slot="usage-series-toggles"
                className="flex flex-wrap items-center gap-1.5"
              >
                {allKeys.map((key) => {
                  const cfg = config[key];
                  if (!cfg) return null;
                  const isHidden = hiddenSeries.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={!isHidden}
                      onClick={() => toggleSeriesVisibility(key)}
                      className={cn(
                        'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-[opacity,background-color] duration-150 ease-out cursor-pointer',
                        isHidden
                          ? 'bg-secondary/35 text-muted-foreground opacity-45 hover:opacity-75'
                          : 'bg-secondary/50 text-foreground hover:bg-accent',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="size-[7px] shrink-0 rounded-full"
                        style={{ backgroundColor: cfg.color }}
                      />
                      <span>{cfg.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {selectedBucket ? (
              <span
                data-slot="usage-selected-day-pill"
                className="inline-flex h-6 items-center gap-1.5 rounded-full bg-primary/10 px-2.5 text-[11px] font-medium text-primary tabular"
              >
                <span>
                  {formatDayKeyFull(selectedBucket.dayKey)} ·{' '}
                  {metric === 'cost'
                    ? formatUsageUsd(selectedBucket.total.costUsd)
                    : `${formatUsageTokens(sumUsageTokens(selectedBucket.total))} Token`}
                  {' · '}
                  {t('usage.chart.turnsUnit', { count: selectedBucket.turnCount })}
                </span>
                <button
                  type="button"
                  aria-label={t('usage.chart.clearSelectedDayAria')}
                  onClick={() => onSelectDayKey(null)}
                  className="inline-flex size-3.5 items-center justify-center rounded-full hover:bg-primary/15 cursor-pointer"
                >
                  <X className="size-2.5" strokeWidth={2} />
                </button>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <SegmentedControl
              role="tablist"
              tone="default"
              size="xs"
              ariaLabel={t('usage.chart.modeToggleAria')}
              dataSlot="usage-chart-mode-toggle"
              value={chartMode}
              onChange={setChartMode}
              className="h-7 gap-0.5 rounded-md"
              itemClassName="h-5.5 min-h-0 px-2.5 py-0 text-[11.5px]"
              options={[
                { value: 'area', label: t('usage.chart.modeArea'), dataSlot: 'usage-chart-mode-area' },
                { value: 'bar', label: t('usage.chart.modeBar'), dataSlot: 'usage-chart-mode-bar' },
              ]}
            />

            <SegmentedControl
              role="tablist"
              tone="default"
              size="xs"
              ariaLabel={t('usage.chart.metricToggleAria')}
              dataSlot="usage-chart-metric-toggle"
              value={metric}
              onChange={onChangeMetric}
              className="h-7 gap-0.5 rounded-md"
              itemClassName="h-5.5 min-h-0 px-2.5 py-0 text-[11.5px]"
              options={[
                { value: 'tokens', label: t('usage.chart.metricTokens'), dataSlot: 'usage-chart-metric-tokens' },
                { value: 'cost', label: t('usage.chart.metricCost'), dataSlot: 'usage-chart-metric-cost' },
              ]}
            />
          </div>
        </div>

        {/* 趋势图表画布主体 */}
        {rows.length === 0 || !hasAnyValue ? (
          <div
            data-slot="usage-daily-trend-empty"
            className="mt-4 flex h-[220px] items-center justify-center rounded-lg bg-secondary/40 text-[12.5px] text-muted-foreground"
          >
            {metric === 'cost' ? t('usage.chart.emptyCost') : t('usage.chart.emptyTokens')}
          </div>
        ) : (
          <ChartContainer config={config} gliding={chartGliding} className="mt-4">
            <div className="h-[268px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'area' ? (
                  <AreaChart
                    data={rows as ChartRow[]}
                    margin={{ top: 14, right: 12, left: -10, bottom: 2 }}
                    onMouseMove={handleChartMouseMove}
                    onMouseLeave={handleChartMouseLeave}
                    onClick={handleChartClick}
                  >
                    <defs>
                      {visibleKeys.map((key) => {
                        const gradId = `${idPrefix}_area_${sanitizeSvgId(key)}`;
                        const color = config[key]?.color ?? 'var(--primary)';
                        return (
                          <linearGradient key={key} id={gradId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
                            <stop offset="85%" stopColor={color} stopOpacity={0.03} />
                            <stop offset="100%" stopColor={color} stopOpacity={0} />
                          </linearGradient>
                        );
                      })}
                    </defs>

                    <CartesianGrid
                      vertical={false}
                      stroke="var(--border)"
                      strokeOpacity={0.55}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tickMargin={10}
                      minTickGap={16}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 10.5 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tickCount={4}
                      width={52}
                      tickFormatter={formatYAxis}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 10.5 }}
                    />

                    {averageValue > 0 ? (
                      <ReferenceLine
                        y={averageValue}
                        stroke="var(--primary)"
                        strokeOpacity={0.35}
                        strokeDasharray="4 4"
                        label={{
                          value: avgLabelText,
                          position: 'insideTopRight',
                          fill: 'var(--primary)',
                          fontSize: 10,
                          fontWeight: 500,
                        }}
                      />
                    ) : null}

                    {selectedBucket ? (
                      <ReferenceLine
                        x={formatDayKeyShort(selectedBucket.dayKey)}
                        stroke="var(--primary)"
                        strokeOpacity={0.65}
                        strokeWidth={1.25}
                      />
                    ) : null}

                    <Tooltip
                      isAnimationActive={false}
                      cursor={<ChartGlideCursor mode="area" />}
                      content={
                        <ChartTooltipContent
                          showShare
                          showTotal={visibleKeys.length > 1}
                          labelFormatter={(label) => {
                            const matched = rows.find((r) => r.dayLabel === label);
                            return matched ? formatDayKeyFull(matched.dayKey) : label;
                          }}
                          subtitleFormatter={(label) => {
                            const matched = rows.find((r) => r.dayLabel === label);
                            return matched && matched.turnCount > 0
                              ? t('usage.chart.turnsUnit', { count: matched.turnCount })
                              : null;
                          }}
                          valueFormatter={(val) => formatTooltipValue(val)}
                        />
                      }
                    />

                    {visibleKeys.map((key, idx) => {
                      const isTopSeries = idx === visibleKeys.length - 1;
                      const gradId = `${idPrefix}_area_${sanitizeSvgId(key)}`;
                      const color = config[key]?.color ?? 'var(--primary)';
                      return (
                        <Area
                          key={key}
                          type="monotone"
                          dataKey={key}
                          stackId="usage-daily"
                          stroke={color}
                          strokeWidth={1.75}
                          fill={`url(#${gradId})`}
                          isAnimationActive={animateChart}
                          animationDuration={360}
                          animationEasing="ease-out"
                          dot={false}
                          activeDot={(dotProps) => (
                            <ChartGlideDot
                              cx={dotProps.cx}
                              cy={dotProps.cy}
                              stroke={color}
                              radius={isTopSeries ? 4.5 : 3.2}
                              strokeWidth={isTopSeries ? 2.2 : 1.75}
                            />
                          )}
                          className="cursor-pointer"
                        />
                      );
                    })}
                  </AreaChart>
                ) : (
                  <BarChart
                    data={rows as ChartRow[]}
                    margin={{ top: 14, right: 12, left: -10, bottom: 2 }}
                    barCategoryGap="28%"
                    onMouseMove={handleChartMouseMove}
                    onMouseLeave={handleChartMouseLeave}
                    onClick={handleChartClick}
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--border)"
                      strokeOpacity={0.55}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tickMargin={10}
                      minTickGap={16}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 10.5 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tickCount={4}
                      width={52}
                      tickFormatter={formatYAxis}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 10.5 }}
                    />

                    {averageValue > 0 ? (
                      <ReferenceLine
                        y={averageValue}
                        stroke="var(--primary)"
                        strokeOpacity={0.35}
                        strokeDasharray="4 4"
                        label={{
                          value: avgLabelText,
                          position: 'insideTopRight',
                          fill: 'var(--primary)',
                          fontSize: 10,
                          fontWeight: 500,
                        }}
                      />
                    ) : null}

                    <Tooltip
                      isAnimationActive={false}
                      cursor={<ChartGlideCursor mode="bar" />}
                      content={
                        <ChartTooltipContent
                          showShare
                          showTotal={visibleKeys.length > 1}
                          labelFormatter={(label) => {
                            const matched = rows.find((r) => r.dayLabel === label);
                            return matched ? formatDayKeyFull(matched.dayKey) : label;
                          }}
                          subtitleFormatter={(label) => {
                            const matched = rows.find((r) => r.dayLabel === label);
                            return matched && matched.turnCount > 0
                              ? t('usage.chart.turnsUnit', { count: matched.turnCount })
                              : null;
                          }}
                          valueFormatter={(val) => formatTooltipValue(val)}
                        />
                      }
                    />

                    {visibleKeys.map((key, idx) => {
                      const isTopSeries = idx === visibleKeys.length - 1;
                      const color = config[key]?.color ?? 'var(--primary)';
                      const spotlightDay = hoveredDayKey ?? selectedDayKey;
                      return (
                        <Bar
                          key={key}
                          dataKey={key}
                          stackId="usage-daily"
                          fill={color}
                          radius={isTopSeries ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                          maxBarSize={36}
                          isAnimationActive={animateChart}
                          animationDuration={320}
                          animationEasing="ease-out"
                          onClick={handleChartClick}
                          className="cursor-pointer"
                        >
                          {rows.map((row) => {
                            const dimmed = Boolean(spotlightDay && spotlightDay !== row.dayKey);
                            return (
                              <Cell
                                key={`${key}-${row.dayKey}`}
                                fill={color}
                                fillOpacity={dimmed ? 0.42 : 1}
                              />
                            );
                          })}
                        </Bar>
                      );
                    })}
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          </ChartContainer>
        )}
      </div>
    </section>
  );
};
DailyTrendChart.displayName = 'DailyTrendChart';

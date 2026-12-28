/**
 * `[Renderer]` 幽篁「用量总览」第一章：无框四维英雄指标、连续四色 Token 光谱与柔底 ECharts 6 双模趋势舞台（`design/0056` V4、`spec/0008`）。
 *
 * @remarks
 * - 彻底去除外层机械 `border` 卡片框与列间竖向分割线，完全依靠字阶对比、留白栅格与 `bg-secondary/40` 轻表面明度差组织信息；
 * - 严格经由 `@/components/ui/chart` 消费 ECharts（`echarts/core` + `SVGRenderer`）高阶原语与幽篁语义调色板；
 * - 支持单行交互图例开关单个智能体系列，以及点击任意日期/小时列联动切换顶部英雄指标与四色光谱为对应切片。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import type {
  UsageDailyBucketDto,
  UsageLocalSummaryDto,
  UsageMetricsDto,
} from '@shared/types/index';
import {
  ChartContainer,
  MiniSparkline,
  VerdorTrendChart,
  getVerdorChartColor,
  type ChartConfig,
  type VerdorTrendCategory,
  type VerdorTrendSeries,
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

/** 趋势图可视化形态。 */
export type UsageChartMode = 'area' | 'bar';

/** {@link DailyTrendChart} 组件输入属性。 */
export interface DailyTrendChartProps {
  /** 按天或按小时聚合的本地消耗时间桶列表。 */
  readonly buckets: readonly UsageDailyBucketDto[];
  /** 当前展示的纵轴度量指标（费用或 Token 总量）。 */
  readonly metric: UsageChartMetric;
  /** 切换纵轴度量指标的回调。 */
  readonly onChangeMetric: (metric: UsageChartMetric) => void;
  /** `providerId -> displayName` 映射表，用于图例与悬浮提示的自然可读名称展示。 */
  readonly providerNameMap: Readonly<Record<string, string>>;
  /** 当前点击高亮的日期或小时桶键（`YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm`）。 */
  readonly selectedDayKey: string | null;
  /** 选中或取消选中指定日期/小时桶的回调。 */
  readonly onSelectDayKey: (dayKey: string | null) => void;
  /** 可选本地消耗汇总 KPI（传入时在趋势舞台上方呈现无框四维英雄数字带与四色光谱）。 */
  readonly summary?: UsageLocalSummaryDto | null;
}

// ==============================
// 私有数据整形与系列聚合辅助
// ==============================

interface PreparedTrendData {
  readonly allKeys: readonly string[];
  readonly config: ChartConfig;
  readonly categories: readonly VerdorTrendCategory[];
  readonly series: readonly VerdorTrendSeries[];
  readonly hasAnyValue: boolean;
  readonly averageValue: number;
  readonly isFallbackTotal: boolean;
}

function buildPreparedTrendData(params: {
  readonly buckets: readonly UsageDailyBucketDto[];
  readonly metric: UsageChartMetric;
  readonly providerNameMap: Readonly<Record<string, string>>;
  readonly hiddenSeries: ReadonlySet<string>;
  readonly fallbackCostLabel: string;
  readonly fallbackTokensLabel: string;
  readonly formatTurnsSubtitle: (turns: number) => string | null;
}): PreparedTrendData {
  const {
    buckets,
    metric,
    providerNameMap,
    hiddenSeries,
    fallbackCostLabel,
    fallbackTokensLabel,
    formatTurnsSubtitle,
  } = params;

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

  const categories: VerdorTrendCategory[] = buckets.map((bucket) => ({
    key: bucket.dayKey,
    shortLabel: formatDayKeyShort(bucket.dayKey),
    fullLabel: formatDayKeyFull(bucket.dayKey),
    subtitle: formatTurnsSubtitle(bucket.turnCount),
  }));

  let hasAnyValue = false;
  let totalVisibleSum = 0;

  const series: VerdorTrendSeries[] = visibleKeys.map((key) => {
    const cfg = configMap[key] ?? { label: key, color: getVerdorChartColor(0) };
    const values = buckets.map((bucket) => {
      const rawVal = isFallbackTotal
        ? metric === 'cost'
          ? bucket.total.costUsd
          : sumUsageTokens(bucket.total)
        : (() => {
            const usage = bucket.byProvider[key];
            return usage ? (metric === 'cost' ? usage.costUsd : sumUsageTokens(usage)) : 0;
          })();
      const safe = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;
      if (safe > 0) {
        hasAnyValue = true;
        totalVisibleSum += safe;
      }
      return safe;
    });

    return {
      key,
      label: cfg.label,
      colorVar: cfg.color,
      values,
    };
  });

  const averageValue = buckets.length > 0 ? totalVisibleSum / buckets.length : 0;

  return {
    allKeys,
    config: configMap,
    categories,
    series,
    hasAnyValue,
    averageValue,
    isFallbackTotal,
  };
}

// ==============================
// 导出无框英雄指标与趋势舞台组件
// ==============================

/**
 * `[Renderer]` 无框四维英雄数字带 + 连续四色 Token 光谱 + 柔底 ECharts 6 双模趋势舞台。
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

  const [chartMode, setChartMode] = React.useState<UsageChartMode>('area');
  const [hiddenSeries, setHiddenSeries] = React.useState<ReadonlySet<string>>(() => new Set());
  const [hoveredCompKey, setHoveredCompKey] = React.useState<string | null>(null);

  const fallbackCostLabel = t('usage.chart.fallbackCost');
  const fallbackTokensLabel = t('usage.chart.fallbackTokens');
  const formatTurnsSubtitle = React.useCallback(
    (turns: number) => (turns > 0 ? t('usage.chart.turnsUnit', { count: turns }) : null),
    [t],
  );

  const { allKeys, config, categories, series, hasAnyValue, averageValue, isFallbackTotal } =
    React.useMemo(
      () =>
        buildPreparedTrendData({
          buckets,
          metric,
          providerNameMap,
          hiddenSeries,
          fallbackCostLabel,
          fallbackTokensLabel,
          formatTurnsSubtitle,
        }),
      [
        buckets,
        fallbackCostLabel,
        fallbackTokensLabel,
        formatTurnsSubtitle,
        hiddenSeries,
        metric,
        providerNameMap,
      ],
    );

  const selectedBucket = React.useMemo(
    () => (selectedDayKey ? buckets.find((b) => b.dayKey === selectedDayKey) ?? null : null),
    [buckets, selectedDayKey],
  );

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
  const costSparkValues = React.useMemo(
    () => buckets.map((b) => b.total.costUsd),
    [buckets],
  );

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

  const handleSelectDay = React.useCallback(
    (dayKey: string) => {
      onSelectDayKey(selectedDayKey === dayKey ? null : dayKey);
    },
    [onSelectDayKey, selectedDayKey],
  );

  const isHourlySeries = React.useMemo(
    () => buckets.some((b) => b.dayKey.includes('T')),
    [buckets],
  );
  const avgTokens = buckets.length > 0 ? periodTotalTokens / buckets.length : 0;
  const avgLabelText =
    averageValue > 0
      ? t(isHourlySeries ? 'usage.chart.hourlyAvg' : 'usage.chart.dailyAvg', {
          value: formatYAxis(averageValue),
        })
      : '';

  const renderChartControls = () => (
    <div className="flex shrink-0 items-center gap-1.5">
      <SegmentedControl
        role="tablist"
        tone="default"
        size="xs"
        ariaLabel={t('usage.chart.modeToggleAria')}
        dataSlot="usage-chart-mode-toggle"
        value={chartMode}
        onChange={setChartMode}
        className="h-6.5 gap-0.5 rounded-md"
        itemClassName="h-5.5 min-h-0 px-2.5 py-0 text-[11.5px]"
        options={[
          {
            value: 'area',
            label: t('usage.chart.modeArea'),
            dataSlot: 'usage-chart-mode-area',
          },
          {
            value: 'bar',
            label: t('usage.chart.modeBar'),
            dataSlot: 'usage-chart-mode-bar',
          },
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
        className="h-6.5 gap-0.5 rounded-md"
        itemClassName="h-5.5 min-h-0 px-2.5 py-0 text-[11.5px]"
        options={[
          {
            value: 'tokens',
            label: t('usage.chart.metricTokens'),
            dataSlot: 'usage-chart-metric-tokens',
          },
          {
            value: 'cost',
            label: t('usage.chart.metricCost'),
            dataSlot: 'usage-chart-metric-cost',
          },
        ]}
      />
    </div>
  );

  return (
    <section
      data-slot="usage-daily-trend-card"
      className="select-none space-y-5"
    >
      {/* 选中日期/小时切片提示条 */}
      {selectedBucket ? (
        <div
          data-slot="usage-selected-day-pill"
          className="inline-flex h-6.5 items-center gap-2 rounded-full bg-emphasis/12 pl-3 pr-1.5 text-[11.5px] font-medium text-emphasis tabular"
        >
          <span>
            {t('usage.chart.daySlice')} · {formatDayKeyFull(selectedBucket.dayKey)} ·{' '}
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
            className="inline-flex size-4 cursor-pointer items-center justify-center rounded-full hover:bg-emphasis/18"
          >
            <X className="size-3" strokeWidth={2} />
          </button>
        </div>
      ) : null}

      {/* 第一带：无框四维英雄数字（零外框、零竖向硬分割线，纯排版留白） */}
      {summary ? (
        <div
          data-slot="usage-kpi-strip"
          className="grid grid-cols-2 gap-x-7 gap-y-5 @[720px]/usage:grid-cols-4"
        >
          {/* KPI 1：总消耗 Token + 迷你趋势曲线 */}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">
              {t('usage.chart.kpiTotalTokens')}
            </span>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[26px] font-semibold leading-tight tracking-tight text-foreground tabular select-text">
                {formatUsageTokens(activeTotalTokens)}
              </span>
              {tokenSparkValues.length > 1 ? (
                <MiniSparkline values={tokenSparkValues} colorVar="var(--emphasis)" />
              ) : null}
            </div>
            <span className="truncate text-[11.5px] text-muted-foreground tabular">
              {selectedBucket
                ? t('usage.chart.dayShare', {
                    pct:
                      periodTotalTokens > 0
                        ? ((activeTotalTokens / periodTotalTokens) * 100).toFixed(1)
                        : '0',
                  })
                : buckets.length > 1 && !isHourlySeries
                  ? t('usage.chart.dailyAvgAndCache', {
                      avg: formatUsageTokens(avgTokens),
                      cache: formatUsageTokens(activeCacheTotal),
                    })
                  : t('usage.chart.inputAndOutput', {
                      input: formatUsageTokens(activeMetrics?.inputTokens ?? 0),
                      output: formatUsageTokens(activeMetrics?.outputTokens ?? 0),
                    })}
            </span>
          </div>

          {/* KPI 2：缓存命中率 */}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">
              {t('usage.chart.kpiCacheHitRate')}
            </span>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[26px] font-semibold leading-tight tracking-tight text-foreground tabular select-text">
                {formatUsagePercent(activeCacheHitRate, 1)}
              </span>
            </div>
            <span className="truncate text-[11.5px] text-muted-foreground tabular">
              {t('usage.chart.cacheReadSub', { tokens: formatUsageTokens(activeCacheRead) })}
            </span>
          </div>

          {/* KPI 3：估算费用 */}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">
              {t('usage.chart.kpiEstimatedCost')}
            </span>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[26px] font-semibold leading-tight tracking-tight text-foreground tabular select-text">
                {formatUsageUsd(activeCostUsd)}
              </span>
              {costSparkValues.length > 1 && costSparkValues.some((v) => v > 0) ? (
                <MiniSparkline values={costSparkValues} colorVar="var(--verdor-lapis)" />
              ) : null}
            </div>
            <span className="truncate text-[11.5px] text-muted-foreground">
              {t('usage.chart.estimatedCostSub')}
            </span>
          </div>

          {/* KPI 4：活跃回合 */}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">
              {t('usage.chart.kpiActiveTurns')}
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="font-mono text-[26px] font-semibold leading-tight tracking-tight text-foreground tabular select-text">
                {t('usage.chart.turnsUnit', { count: activeTurns })}
              </span>
            </div>
            <span className="truncate text-[11.5px] text-muted-foreground tabular">
              {selectedBucket
                ? t('usage.chart.dayTurnsSub', { day: formatDayKeyFull(selectedBucket.dayKey) })
                : t('usage.chart.periodCoverageSub', {
                    sessions: summary.activeSessions,
                    providers: summary.activeProviders,
                  })}
            </span>
          </div>
        </div>
      ) : null}

      {/* 第二带：无框连续四色 Token 光谱 + 右端单行图表形态/维度切换器 */}
      {compositionSegments.length > 0 ? (
        <div data-slot="usage-token-composition" className="space-y-2">
          <span className="sr-only">{t('usage.chart.compositionTitle')}</span>
          <div className="flex h-[5px] w-full items-stretch gap-0.5 overflow-hidden rounded-full">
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
                    'h-full cursor-pointer rounded-full transition-opacity duration-150 ease-out',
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

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-muted-foreground tabular">
              {compositionSegments.map((seg) => {
                const isHovered = hoveredCompKey === seg.key;
                return (
                  <span
                    key={seg.key}
                    onMouseEnter={() => setHoveredCompKey(seg.key)}
                    onMouseLeave={() => setHoveredCompKey(null)}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 transition-colors duration-150 ease-out',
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
                  </span>
                );
              })}
              {hoveredCompSegment ? (
                <span className="font-mono text-[11px] text-foreground">
                  · {formatUsageTokens(hoveredCompSegment.value)}
                </span>
              ) : null}
            </div>

            {renderChartControls()}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-foreground">
            {t('usage.chart.dailyTrendTitle')}
          </h3>
          {renderChartControls()}
        </div>
      )}

      {/* 第三带：2%–4% 柔底无描边 ECharts 6 趋势舞台（遵循 spec/0008 第三阶轻表面） */}
      <div className="rounded-xl bg-secondary/40 px-4.5 pt-3.5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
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
                      'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[11.5px] transition-[opacity,background-color] duration-150 ease-out',
                      isHidden
                        ? 'bg-background/35 text-muted-foreground opacity-45 hover:opacity-75'
                        : 'bg-background/65 text-foreground hover:bg-accent',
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
          ) : (
            <span className="text-[12px] font-medium text-muted-foreground">
              {t('usage.chart.dailyTrendTitle')}
            </span>
          )}
        </div>

        {categories.length === 0 || !hasAnyValue ? (
          <div
            data-slot="usage-daily-trend-empty"
            className="mt-3 flex h-[204px] items-center justify-center rounded-lg text-[12.5px] text-muted-foreground"
          >
            {metric === 'cost' ? t('usage.chart.emptyCost') : t('usage.chart.emptyTokens')}
          </div>
        ) : (
          <ChartContainer config={config} className="mt-2.5">
            <VerdorTrendChart
              mode={chartMode}
              categories={categories}
              series={series}
              selectedCategoryKey={selectedDayKey}
              averageValue={averageValue}
              averageLabel={avgLabelText}
              yAxisFormatter={formatYAxis}
              tooltipValueFormatter={formatTooltipValue}
              showShareInTooltip
              showTotalInTooltip={series.length > 1}
              height={232}
              animate={animateChart}
              onSelectCategory={handleSelectDay}
            />
          </ChartContainer>
        )}
      </div>
    </section>
  );
};
DailyTrendChart.displayName = 'DailyTrendChart';

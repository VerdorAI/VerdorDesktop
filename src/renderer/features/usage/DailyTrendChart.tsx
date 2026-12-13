/**
 * `[Renderer]` 每日 Token / 估算费用堆叠柱状趋势图（`design/0056 §二.2.3`）。
 *
 * @remarks
 * - 严格经由 `@/components/ui/chart` 消费 Recharts 绘图原语与幽篁语义调色板，严禁直导 `recharts`；
 * - 支持 `Token` / `费用` 即时切换、按智能体堆叠着色、悬浮磨砂明细与点击日期高亮联动。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import type { UsageDailyBucketDto } from '@shared/types/index';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ChartContainer,
  ChartLegend,
  ChartTooltipContent,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  getVerdorChartColor,
  type ChartConfig,
} from '@/components/ui/chart';
import { cn } from '@/lib/utils';
import type { UsageChartMetric } from '@/stores/usage.store';
import {
  formatDayKeyFull,
  formatDayKeyShort,
  formatUsageTokens,
  formatUsageUsd,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性契约
// ==============================

export interface DailyTrendChartProps {
  readonly buckets: readonly UsageDailyBucketDto[];
  readonly metric: UsageChartMetric;
  readonly onChangeMetric: (metric: UsageChartMetric) => void;
  /** `providerId -> displayName` 映射表，用于图例与悬浮提示的自然中文展示。 */
  readonly providerNameMap: Readonly<Record<string, string>>;
  /** 当前点击高亮的日期键（`YYYY-MM-DD`）。 */
  readonly selectedDayKey: string | null;
  readonly onSelectDayKey: (dayKey: string | null) => void;
}

// ==============================
// 私有数据整形辅助
// ==============================

interface ChartRow {
  readonly dayKey: string;
  readonly dayLabel: string;
  readonly turnCount: number;
  readonly [seriesKey: string]: string | number;
}

interface SeriesSummary {
  readonly keys: readonly string[];
  readonly config: ChartConfig;
  readonly rows: readonly ChartRow[];
  readonly hasAnyValue: boolean;
}

function buildChartSeries(
  buckets: readonly UsageDailyBucketDto[],
  metric: UsageChartMetric,
  providerNameMap: Readonly<Record<string, string>>,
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

  const useTotalFallback = orderedProviders.length === 0;
  const keys = useTotalFallback ? ['__total__'] : orderedProviders;

  const configMap: Record<string, { readonly label: string; readonly color: string }> = {};
  if (useTotalFallback) {
    configMap.__total__ = {
      label: metric === 'cost' ? '估算费用' : '总消耗',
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
  const rows: ChartRow[] = buckets.map((bucket) => {
    const row: Record<string, string | number> = {
      dayKey: bucket.dayKey,
      dayLabel: formatDayKeyShort(bucket.dayKey),
      turnCount: bucket.turnCount,
    };
    if (useTotalFallback) {
      const val = metric === 'cost' ? bucket.total.costUsd : sumUsageTokens(bucket.total);
      row.__total__ = val > 0 ? val : 0;
      if (val > 0) hasAnyValue = true;
    } else {
      for (const providerId of orderedProviders) {
        const usage = bucket.byProvider[providerId];
        const val = usage ? (metric === 'cost' ? usage.costUsd : sumUsageTokens(usage)) : 0;
        row[providerId] = val > 0 ? val : 0;
        if (val > 0) hasAnyValue = true;
      }
    }
    return row as ChartRow;
  });

  return {
    keys,
    config: configMap,
    rows,
    hasAnyValue,
  };
}

// ==============================
// 导出每日趋势图组件
// ==============================

/**
 * `[Renderer]` 下半区「每日趋势」卡片，支持 `Token` / `费用` 分段切换与点击日期高亮。
 */
export const DailyTrendChart: React.FC<DailyTrendChartProps> = ({
  buckets,
  metric,
  onChangeMetric,
  providerNameMap,
  selectedDayKey,
  onSelectDayKey,
}) => {
  const { keys, config, rows, hasAnyValue } = React.useMemo(
    () => buildChartSeries(buckets, metric, providerNameMap),
    [buckets, metric, providerNameMap],
  );

  const selectedBucket = React.useMemo(
    () => (selectedDayKey ? buckets.find((b) => b.dayKey === selectedDayKey) ?? null : null),
    [buckets, selectedDayKey],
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

  const handleBarClick = React.useCallback(
    (entry: unknown) => {
      if (!entry || typeof entry !== 'object') return;
      const payload = (entry as { payload?: { dayKey?: unknown }; dayKey?: unknown }).payload;
      const dayKey =
        typeof payload?.dayKey === 'string'
          ? payload.dayKey
          : typeof (entry as { dayKey?: unknown }).dayKey === 'string'
            ? ((entry as { dayKey: string }).dayKey)
            : null;
      if (!dayKey) return;
      onSelectDayKey(selectedDayKey === dayKey ? null : dayKey);
    },
    [onSelectDayKey, selectedDayKey],
  );

  return (
    <section
      data-slot="usage-daily-trend-card"
      className="rounded-lg border border-border bg-card p-4 select-none"
    >
      {/* 卡片顶栏：标题 + 已选日期提示 + Token / 费用切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <h3 className="text-[13.5px] font-medium text-foreground">每日趋势</h3>
          {selectedBucket ? (
            <span
              data-slot="usage-selected-day-pill"
              className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary tabular"
            >
              <span>
                {formatDayKeyFull(selectedBucket.dayKey)} ·{' '}
                {metric === 'cost'
                  ? formatUsageUsd(selectedBucket.total.costUsd)
                  : `${formatUsageTokens(sumUsageTokens(selectedBucket.total))} Token`}
                {' · '}
                {selectedBucket.turnCount} 轮
              </span>
              <button
                type="button"
                aria-label="取消选中日期"
                onClick={() => onSelectDayKey(null)}
                className="inline-flex size-3.5 items-center justify-center rounded-full hover:bg-primary/15 cursor-pointer"
              >
                <X className="size-2.5" strokeWidth={2} />
              </button>
            </span>
          ) : null}
        </div>

        <div
          role="tablist"
          aria-label="趋势指标切换"
          data-slot="usage-chart-metric-toggle"
          className="inline-flex h-7 items-center gap-0.5 rounded-md border border-border/80 bg-muted/60 p-0.5"
        >
          {(
            [
              { id: 'tokens', label: 'Token' },
              { id: 'cost', label: '费用' },
            ] as const
          ).map((item) => {
            const active = metric === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-slot={`usage-chart-metric-${item.id}`}
                onClick={() => onChangeMetric(item.id)}
                className={cn(
                  'inline-flex h-5.5 items-center rounded-sm px-2.5 text-[11.5px] tx-fast cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-card font-medium text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 趋势图表主体 */}
      {rows.length === 0 || !hasAnyValue ? (
        <div
          data-slot="usage-daily-trend-empty"
          className="mt-4 flex h-[184px] items-center justify-center rounded-md bg-secondary/45 text-[12.5px] text-muted-foreground"
        >
          {metric === 'cost'
            ? '所选时间范围内暂无可估算的每日费用记录'
            : '所选时间范围内暂无每日消耗记录'}
        </div>
      ) : (
        <ChartContainer config={config} className="mt-3">
          <div className="h-[212px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={rows as ChartRow[]}
                margin={{ top: 8, right: 6, left: -12, bottom: 2 }}
                barCategoryGap="28%"
              >
                <CartesianGrid
                  vertical={false}
                  stroke="var(--border)"
                  strokeOpacity={0.55}
                  strokeDasharray="3 3"
                />
                <XAxis
                  dataKey="dayLabel"
                  axisLine={false}
                  tickLine={false}
                  tickMargin={8}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tickCount={3}
                  width={48}
                  tickFormatter={formatYAxis}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                />
                <Tooltip
                  cursor={{ fill: 'color-mix(in srgb, var(--muted) 55%, transparent)' }}
                  content={
                    <ChartTooltipContent
                      showTotal={keys.length > 1}
                      labelFormatter={(label) => {
                        const matched = rows.find((r) => r.dayLabel === label);
                        return matched ? formatDayKeyFull(matched.dayKey) : label;
                      }}
                      valueFormatter={(val) => formatTooltipValue(val)}
                    />
                  }
                />
                {keys.map((key, idx) => {
                  const isTopSeries = idx === keys.length - 1;
                  return (
                    <Bar
                      key={key}
                      dataKey={key}
                      stackId="usage-daily"
                      fill={`var(--color-${key})`}
                      radius={isTopSeries ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                      maxBarSize={28}
                      isAnimationActive={false}
                      onClick={handleBarClick}
                      className="cursor-pointer"
                    />
                  );
                })}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ChartLegend keys={keys} className="mt-2.5 justify-end" />
        </ChartContainer>
      )}
    </section>
  );
};
DailyTrendChart.displayName = 'DailyTrendChart';

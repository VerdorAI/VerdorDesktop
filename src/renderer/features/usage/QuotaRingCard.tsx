/**
 * `[Renderer]` 订阅额度环形进度卡与按量/本地记录精简卡（`design/0056 §二.2.3`）。
 *
 * @remarks
 * - 所有环形图原语统一经 `@/components/ui/chart` 导入，严禁直导 `recharts`；
 * - 环形仪表固定 `width={76} height={76}`，在桌面端浏览器与 Node SSR 单测下均可稳定渲染且无 `ResizeObserver` 依赖；
 * - 按量计费与仅本地记录类助手由 {@link CompactLocalUsageCard} 承载，绝不绘制伪造配额环。
 */

import * as React from 'react';
import { AlertCircle, Clock, KeyRound } from 'lucide-react';
import type {
  ProviderQuotaSnapshotDto,
  QuotaWindowDto,
  UsageTimeRangeKey,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { Cell, Pie, PieChart } from '@/components/ui/chart';
import { cn } from '@/lib/utils';
import {
  buildRateLimitNotice,
  computeRemainingPercent,
  formatFreshness,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  formatResetDisplay,
  formatUsageRangeLabel,
  formatUsageTokens,
  formatUsageUsd,
  getQuotaPacingMeta,
  getQuotaSeverityMeta,
  getRemainingStatusText,
  groupQuotaWindows,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性契约
// ==============================

export interface QuotaRingCardProps {
  readonly snapshot: ProviderQuotaSnapshotDto;
  readonly activeRange: UsageTimeRangeKey;
  readonly selected: boolean;
  readonly nowMs?: number;
  readonly onSelect: (providerId: string) => void;
  readonly onManageAuth?: (providerId: string) => void;
}

export interface CompactLocalUsageCardProps {
  readonly snapshot: ProviderQuotaSnapshotDto;
  readonly activeRange: UsageTimeRangeKey;
  readonly selected: boolean;
  readonly onSelect: (providerId: string) => void;
}

// ==============================
// 私有单环仪表与窗口拆分子组件
// ==============================

interface SingleQuotaRingProps {
  readonly win: QuotaWindowDto;
  readonly nowMs: number;
}

const SingleQuotaRing: React.FC<SingleQuotaRingProps> = ({ win, nowMs }) => {
  const used = Math.max(0, Math.min(100, Number.isFinite(win.usedPercent) ? win.usedPercent : 0));
  const remaining = computeRemainingPercent(used);
  const severity = getQuotaSeverityMeta(used);
  const statusText = getRemainingStatusText(used);
  const pacing = getQuotaPacingMeta(win.pacing, used);
  const label = formatQuotaWindowLabel(win);
  const resetText = formatResetDisplay(win.resetsAtUnixMs, nowMs);

  const pieData = React.useMemo(
    () => [
      { key: 'remaining', value: remaining },
      { key: 'used', value: Math.max(0, 100 - remaining) },
    ],
    [remaining],
  );

  return (
    <div
      data-slot="quota-ring-gauge"
      data-severity={severity.tier}
      className="flex min-w-0 flex-1 flex-col items-center text-center"
    >
      <div className="relative flex size-[76px] shrink-0 items-center justify-center">
        <PieChart width={76} height={76}>
          <Pie
            data={pieData}
            dataKey="value"
            cx="50%"
            cy="50%"
            innerRadius={30}
            outerRadius={36}
            startAngle={90}
            endAngle={-270}
            paddingAngle={0}
            stroke="none"
            cornerRadius={remaining > 0 && remaining < 100 ? 4 : 0}
            isAnimationActive={false}
          >
            <Cell fill={severity.strokeVar} />
            <Cell fill={severity.trackVar} />
          </Pie>
        </PieChart>
        <span
          className={cn(
            'pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none select-text',
            severity.textClass,
          )}
        >
          <span className="font-mono text-[14px] font-semibold tabular">
            {formatRemainingPercent(used)}
          </span>
          <span className="mt-0.5 text-[9.5px] font-normal text-muted-foreground">剩余</span>
        </span>
      </div>

      <div className="mt-2 truncate text-[12.5px] font-medium text-foreground">{label}</div>

      <div className="mt-0.5 truncate text-[11px] text-muted-foreground tabular">{resetText}</div>

      <span
        data-slot="quota-pacing-badge"
        className={cn(
          'mt-1.5 inline-flex items-center rounded-sm px-1.5 py-0.5 text-[10.5px] font-medium leading-none',
          pacing.badgeClass,
        )}
      >
        {statusText || pacing.label}
      </span>
    </div>
  );
};

interface SplitWindowsResult {
  readonly primaryRings: readonly QuotaWindowDto[];
  readonly secondaryBars: readonly QuotaWindowDto[];
}

function splitCardWindows(windows: readonly QuotaWindowDto[]): SplitWindowsResult {
  if (windows.length === 0) {
    return { primaryRings: [], secondaryBars: [] };
  }
  const explicitPrimary = windows.filter((w) => w.isPrimary);
  const explicitSecondary = windows.filter((w) => !w.isPrimary);

  if (explicitPrimary.length >= 2) {
    return {
      primaryRings: explicitPrimary.slice(0, 2),
      secondaryBars: explicitSecondary.slice(0, 3),
    };
  }
  if (explicitPrimary.length === 1) {
    return {
      primaryRings: explicitPrimary,
      secondaryBars: explicitSecondary.slice(0, 3),
    };
  }
  if (windows.length >= 2) {
    return {
      primaryRings: windows.slice(0, 2),
      secondaryBars: windows.slice(2, 5),
    };
  }
  return {
    primaryRings: windows.slice(0, 1),
    secondaryBars: [],
  };
}

// ==============================
// 导出实时订阅额度卡片组件
// ==============================

/**
 * `[Renderer]` 支持实时上游配额的智能体订阅额度卡片（自适应双环或单环 + 模型分桶细条）。
 */
export const QuotaRingCard: React.FC<QuotaRingCardProps> = ({
  snapshot,
  activeRange,
  selected,
  nowMs = Date.now(),
  onSelect,
  onManageAuth,
}) => {
  const { primaryRings, secondaryBars } = React.useMemo(
    () => splitCardWindows(snapshot.windows),
    [snapshot.windows],
  );
  const windowGroups = React.useMemo(
    () => groupQuotaWindows(snapshot.windows),
    [snapshot.windows],
  );
  // 多模型组或超过 2 个主窗口时改用分组横条完整展示全部窗口（绝不截断第 3、第 4 窗口，design/0066 §工作方式.1）
  const useGroupedBars =
    windowGroups.length > 1 ||
    snapshot.windows.filter((w) => w.isPrimary).length > 2;
  const localTokens = sumUsageTokens(snapshot.rangeLocalUsage);
  const localCost = formatUsageUsd(snapshot.rangeLocalUsage.costUsd);
  const freshness = formatFreshness(snapshot.fetchedAtUnixMs, nowMs);

  const isAuthExpired = snapshot.fetchStatus === 'auth_expired';
  const isRateLimited = snapshot.fetchStatus === 'rate_limited';
  const isStale = snapshot.fetchStatus === 'stale';
  const isUnavailable = snapshot.fetchStatus === 'unavailable';

  const handleCardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(snapshot.providerId);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-slot="quota-ring-card"
      data-provider-id={snapshot.providerId}
      data-selected={selected ? 'true' : 'false'}
      onClick={() => onSelect(snapshot.providerId)}
      onKeyDown={handleCardKeyDown}
      className={cn(
        'group flex flex-col justify-between rounded-lg border bg-card p-4 text-left tx-fast cursor-pointer select-none',
        selected
          ? 'border-primary/45 shadow-xs'
          : 'border-border hover:border-border/80 hover:bg-card/90 hover:shadow-2xs',
      )}
    >
      {/* 卡片头部：品牌图标 + 名称 + 套餐铭牌 + 脱敏账号 */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <AiBrandIcon
            brand={snapshot.iconKey || snapshot.providerId}
            providerId={snapshot.providerId}
            harnessKind={snapshot.harnessKind}
            size={20}
            framed
            fallbackName={snapshot.displayName}
          />
          <div className="min-w-0">
            <div className="truncate text-[14px] font-medium leading-tight text-foreground">
              {snapshot.displayName || snapshot.providerId}
            </div>
            {snapshot.maskedAccount ? (
              <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground select-text">
                {snapshot.maskedAccount}
              </div>
            ) : null}
          </div>
        </div>

        {snapshot.planLabel ? (
          <span className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
            {snapshot.planLabel}
          </span>
        ) : null}
      </div>

      {/* 异常或降级横幅（限流 / 登录失效 / 过期） */}
      {isAuthExpired ? (
        <div
          data-slot="quota-card-status-auth-expired"
          className="mt-3 flex items-center justify-between gap-2 rounded-md border border-destructive/25 bg-destructive/8 px-2.5 py-2 text-[11.5px] text-destructive"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <KeyRound className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">登录状态已失效，请重新登录后查看额度</span>
          </span>
          {onManageAuth ? (
            <button
              type="button"
              data-slot="quota-card-relogin-btn"
              onClick={(event) => {
                event.stopPropagation();
                onManageAuth(snapshot.providerId);
              }}
              className="shrink-0 rounded-sm bg-card px-2 py-0.5 text-[11px] font-medium text-foreground border border-border/80 tx-fast hover:bg-accent cursor-pointer"
            >
              前往登录
            </button>
          ) : null}
        </div>
      ) : isRateLimited ? (
        <div
          data-slot="quota-card-status-rate-limited"
          className="mt-3 flex items-start gap-1.5 rounded-md border border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 px-2.5 py-1.5 text-[11.5px] text-[var(--verdor-amber)]"
        >
          <Clock className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="leading-snug">
            {buildRateLimitNotice(snapshot.cooldownUntilUnixMs, nowMs)}
          </span>
        </div>
      ) : isStale ? (
        <div
          data-slot="quota-card-status-stale"
          className="mt-3 flex items-center gap-1.5 rounded-md bg-secondary/75 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
        >
          <Clock className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate">暂未刷新，已保留上次同步记录</span>
        </div>
      ) : isUnavailable && primaryRings.length === 0 ? (
        <div
          data-slot="quota-card-status-unavailable"
          className="mt-3 flex items-center gap-1.5 rounded-md bg-secondary/75 px-2.5 py-2 text-[11.5px] text-muted-foreground"
        >
          <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="leading-snug">暂时无法获取实时额度，已保留本地消耗记录</span>
        </div>
      ) : null}

      {/* 卡片中部：多组四窗横条 / 自适应单环或双环剩余配额仪 */}
      {useGroupedBars && windowGroups.length > 0 ? (
        <div
          data-slot="quota-grouped-bars"
          className="mt-4 grid grid-cols-1 gap-3.5 py-1 sm:grid-cols-2"
        >
          {windowGroups.map((group) => (
            <div
              key={group.groupId || group.groupName || 'account'}
              data-slot="quota-group-section"
              className="min-w-0 space-y-2.5"
            >
              {group.groupName ? (
                <div className="truncate text-[11.5px] font-medium text-muted-foreground">
                  {group.groupName}
                </div>
              ) : null}
              {group.windows.map((win) => {
                const used = Math.max(0, Math.min(100, win.usedPercent));
                const rem = computeRemainingPercent(used);
                const sev = getQuotaSeverityMeta(used);
                const statusText = getRemainingStatusText(used);
                const resetText = formatResetDisplay(win.resetsAtUnixMs, nowMs);
                return (
                  <div
                    key={`${group.groupId}:${win.windowId}:${win.label}`}
                    data-slot="quota-group-window-bar"
                    className="min-w-0"
                  >
                    <div className="flex items-baseline justify-between gap-2 text-[11.5px] tabular">
                      <span className="truncate font-medium text-foreground">
                        {formatQuotaWindowLabel(win)}
                      </span>
                      <span className={cn('shrink-0 font-mono font-medium', sev.textClass)}>
                        {statusText ? `${statusText} · ` : ''}剩余 {formatRemainingPercent(used)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={cn('h-full rounded-full', sev.barClass)}
                        style={{ width: `${rem}%` }}
                      />
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground tabular">
                      {resetText}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : primaryRings.length >= 2 ? (
        <div className="mt-4 flex items-start justify-around gap-3 py-1">
          {primaryRings.map((win) => (
            <SingleQuotaRing key={win.windowId || win.label} win={win} nowMs={nowMs} />
          ))}
        </div>
      ) : primaryRings.length === 1 && secondaryBars.length > 0 ? (
        <div className="mt-4 flex items-center gap-4 py-1">
          <div className="shrink-0">
            <SingleQuotaRing win={primaryRings[0]} nowMs={nowMs} />
          </div>
          <div
            data-slot="quota-model-buckets"
            className="flex min-w-0 flex-1 flex-col gap-2.5"
          >
            {secondaryBars.map((bucket) => {
              const used = Math.max(0, Math.min(100, bucket.usedPercent));
              const rem = computeRemainingPercent(used);
              const sev = getQuotaSeverityMeta(used);
              const bucketLabel = formatQuotaWindowLabel(bucket);
              const resetText = formatResetDisplay(bucket.resetsAtUnixMs, nowMs);
              return (
                <div key={bucket.windowId || bucket.label} className="min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="truncate font-medium text-foreground">{bucketLabel}</span>
                    <span className={cn('shrink-0 font-mono tabular', sev.textClass)}>
                      剩余 {formatRemainingPercent(used)}
                    </span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className={cn('h-full rounded-full', sev.barClass)}
                      style={{ width: `${rem}%` }}
                    />
                  </div>
                  <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground tabular">
                    {resetText}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : primaryRings.length === 1 ? (
        <div className="mt-4 flex items-center justify-center py-1">
          <SingleQuotaRing win={primaryRings[0]} nowMs={nowMs} />
        </div>
      ) : !isAuthExpired && !isUnavailable ? (
        <div className="mt-4 rounded-md bg-secondary/45 px-3 py-4 text-center text-[12px] text-muted-foreground">
          开始对话或点击刷新额度后将显示实时配额窗口
        </div>
      ) : null}

      {/* 卡片脚部：本地消耗摘要 + 数据新鲜度 */}
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-[11.5px] text-muted-foreground tabular">
        <span className="truncate">
          {formatUsageRangeLabel(activeRange)} {formatUsageTokens(localTokens)} Token
          {localCost !== '—' ? ` · 估算 ${localCost}` : ''}
        </span>
        <span className="shrink-0 text-[11px]">{freshness}</span>
      </div>
    </div>
  );
};
QuotaRingCard.displayName = 'QuotaRingCard';

// ==============================
// 导出按量计费与本地记录精简卡组件
// ==============================

/**
 * `[Renderer]` 无上游订阅限额接口的已登录助手精简卡（按量计费 / 仅本地记录，绝不绘制伪造配额环）。
 */
export const CompactLocalUsageCard: React.FC<CompactLocalUsageCardProps> = ({
  snapshot,
  activeRange,
  selected,
  onSelect,
}) => {
  const isPayg = snapshot.supportKind === 'pay_as_you_go';
  const badgeText = isPayg ? '按量计费' : '本地记录';
  const subtitle = isPayg
    ? '该助手按量计费，无周期限额'
    : '暂未开放实时额度，仅统计本地消耗';
  const totalTokens = sumUsageTokens(snapshot.rangeLocalUsage);
  const costText = formatUsageUsd(snapshot.rangeLocalUsage.costUsd);

  return (
    <button
      type="button"
      data-slot="compact-local-usage-card"
      data-provider-id={snapshot.providerId}
      data-support-kind={snapshot.supportKind}
      data-selected={selected ? 'true' : 'false'}
      onClick={() => onSelect(snapshot.providerId)}
      className={cn(
        'flex w-full items-center justify-between gap-3 rounded-lg border bg-card px-3.5 py-3 text-left tx-fast cursor-pointer select-none',
        selected
          ? 'border-primary/45 shadow-xs'
          : 'border-border hover:border-border/80 hover:bg-card/90 hover:shadow-2xs',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <AiBrandIcon
          brand={snapshot.iconKey || snapshot.providerId}
          providerId={snapshot.providerId}
          harnessKind={snapshot.harnessKind}
          size={18}
          framed
          fallbackName={snapshot.displayName}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13px] font-medium text-foreground">
              {snapshot.displayName || snapshot.providerId}
            </span>
            <span className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-secondary-foreground">
              {badgeText}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{subtitle}</div>
        </div>
      </div>

      <div className="shrink-0 text-right tabular">
        <div className="font-mono text-[12.5px] font-medium text-foreground">
          {formatUsageTokens(totalTokens)} Token
          {costText !== '—' ? (
            <span className="ml-1.5 font-normal text-muted-foreground">{costText}</span>
          ) : null}
        </div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          {formatUsageRangeLabel(activeRange)} · {snapshot.rangeSessionCount} 个对话 ·{' '}
          {snapshot.rangeTurnCount} 轮
        </div>
      </div>
    </button>
  );
};
CompactLocalUsageCard.displayName = 'CompactLocalUsageCard';

/**
 * `[Renderer]` 幽篁「用量」单智能体无框宽轴详单视图（原右侧挤占抽屉重构为 `880px` 平铺主舞台，对应 `design/0056` V4、`design/0066`、`spec/0008`）。
 *
 * @remarks
 * - 彻底取消旧版 `380px–520px` 右侧浮动抽屉与顶/底硬切横线，对齐 `design/0076` 单项目详情的无框通透工艺；
 * - 保留 `useDeferredMount` 首帧让出机制：切换智能体时首帧即刻绘制身份铭牌，下一帧平滑挂载 ECharts 6 趋势舞台与双栏对账明细；
 * - 限流或鉴权失效时严格按 `spec/0007` 三段式呈现（自然语言说明 + 恢复操作 + 默认折叠的「技术详情」安全诊断码）。
 */

import * as React from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Clock,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings,
} from 'lucide-react';
import type {
  ProviderQuotaSnapshotDto,
  ProviderUsageDetailDto,
  UsageDailyBucketDto,
  UsageTimeRangeKey,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  ChartContainer,
  VerdorTrendChart,
  getVerdorChartColor,
  type ChartConfig,
  type VerdorTrendCategory,
  type VerdorTrendSeries,
} from '@/components/ui/chart';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SettingsSectionDivider } from '@/components/ui/setting-row';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount } from '@/lib/asyncRender';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  parseUsageScopeKey,
  type UsageChartMetric,
  type UsageDeviceRef,
} from '@/stores/usage.store';
import type { UsageChartMode } from './DailyTrendChart';
import {
  buildRateLimitNotice,
  buildTokenComposition,
  computeRemainingPercent,
  computeWindowExpectedRemainingPercent,
  formatCooldownRemaining,
  formatDataSourceLabel,
  formatDayKeyFull,
  formatDayKeyShort,
  formatFreshness,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  formatResetAbsoluteTime,
  formatResetDisplay,
  formatSessionUpdatedLabel,
  formatUsagePercent,
  formatUsageRangeLabel,
  formatUsageTokens,
  formatUsageUsd,
  getQuotaPacingMeta,
  getQuotaSeverityMeta,
  getRemainingStatusText,
  groupQuotaWindows,
  resolveManualRefreshCooldownMs,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性契约
// ==============================

/** {@link UsageRSide} 与 {@link UsageAgentDetailView} 组件输入属性。 */
export interface UsageRSideProps {
  /** 目标智能体提供方标识。 */
  readonly providerId: string;
  /** 当前智能体的实时配额快照（未拉取到时为 `null`）。 */
  readonly snapshot: ProviderQuotaSnapshotDto | null;
  /** 服务端返回的按模型/会话/每日明细详情（加载中时为 `null`）。 */
  readonly detail: ProviderUsageDetailDto | null;
  /** 当前选中的统计时间范围键。 */
  readonly activeRange: UsageTimeRangeKey;
  /** 是否正在加载智能体明细数据。 */
  readonly loading: boolean;
  /** 详情加载报错文案（无错时为 `null`）。 */
  readonly error: string | null;
  /** 是否正在执行手动刷新。 */
  readonly refreshing: boolean;
  /** 可选外部注入当前时间戳（毫秒）。 */
  readonly nowMs?: number;
  /** 可选由总览下传的每日/每小时分桶兜底（详情 RPC 在途时即可即时绘制该助手趋势）。 */
  readonly fallbackBuckets?: readonly UsageDailyBucketDto[];
  /** 多设备聚合视图下归属主设备 ID（用于高消耗会话精准跳往 `/nodes/$nodeId/sessions/$sessionId`）。 */
  readonly ownerNodeId?: string;
  /** 多设备聚合视图下是否展示所属或共用设备徽标。 */
  readonly showDeviceOwnership?: boolean;
  /** 单设备归属元信息。 */
  readonly ownerDevice?: UsageDeviceRef;
  /** 跨设备合并共享账号时的共用设备清单。 */
  readonly sharedDevices?: readonly UsageDeviceRef[];
  /** 兼容历史属性。 */
  readonly showWindowControls?: boolean;
  /** 关闭详情抽屉并返回总览的回调。 */
  readonly onClose: () => void;
  /** 手动刷新当前提供方配额与详情的回调。 */
  readonly onRefreshProvider: (providerId: string) => void;
  /** 点击高消耗会话条目跳往目标对话页的回调。 */
  readonly onOpenSession: (sessionId: string, nodeId?: string) => void;
  /** 跳转设置中心管理该智能体认证信息的回调。 */
  readonly onManageAuth: () => void;
}

// ==============================
// 私有金额与原始值格式化辅助
// ==============================

function formatCurrencyAmount(amount: number, currency: string): string {
  const code = currency.trim().toUpperCase();
  if (!Number.isFinite(amount)) return '—';
  if (!code || code === 'USD') {
    return `$${amount.toFixed(2)}`;
  }
  return `${amount.toFixed(2)} ${code}`;
}

function formatWindowRawDetail(
  usedValue: number,
  limitValue: number,
  unit: string,
): string | null {
  if (!Number.isFinite(limitValue) || limitValue <= 0) return null;
  const u = unit.trim().toLowerCase();
  const lng = getActiveRendererLocale();
  if (u === 'usd') {
    return `$${usedValue.toFixed(2)} / $${limitValue.toFixed(2)}`;
  }
  if (u === 'requests') {
    return rendererI18n.t('market:usage.rside.rawRequests', {
      lng,
      used: Math.round(usedValue),
      limit: Math.round(limitValue),
    });
  }
  if (u === 'credits') {
    return rendererI18n.t('market:usage.rside.rawCredits', {
      lng,
      used: usedValue.toFixed(1),
      limit: limitValue.toFixed(1),
    });
  }
  if (u === 'percent' || !u) {
    return null;
  }
  return `${usedValue} / ${limitValue} ${unit}`;
}

// ==============================
// 导出单智能体无框详单组件
// ==============================

/**
 * `[Renderer]` 单个已登录智能体的 `880px` 无框宽轴详单视图。
 */
export const UsageRSide: React.FC<UsageRSideProps> = ({
  providerId,
  snapshot: fallbackSnapshot,
  detail,
  activeRange,
  loading,
  error,
  refreshing,
  nowMs = Date.now(),
  fallbackBuckets,
  ownerNodeId,
  showDeviceOwnership = false,
  ownerDevice,
  sharedDevices,
  onRefreshProvider,
  onOpenSession,
  onManageAuth,
}) => {
  const { t } = useAppTranslation('market');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const bodyReady = useDeferredMount(`${providerId}::${activeRange}`);

  const [chartMode, setChartMode] = React.useState<UsageChartMode>('area');
  const [chartMetric, setChartMetric] = React.useState<UsageChartMetric>('tokens');

  const parsedScope = React.useMemo(() => parseUsageScopeKey(providerId), [providerId]);
  const rawProviderId = parsedScope.providerId || providerId;
  const snapshot = detail?.snapshot ?? fallbackSnapshot;
  const displayName = snapshot?.displayName || rawProviderId;
  const accountLabel = snapshot?.accountLabel || '';
  const showAccountPill =
    Boolean(accountLabel) &&
    (parsedScope.accountId !== 'default' ||
      Boolean(snapshot && snapshot.accountId && snapshot.accountId !== 'default'));
  const iconKey = snapshot?.iconKey || rawProviderId;
  const planLabel = snapshot?.planLabel || '';
  const cooldownRemainingMs = resolveManualRefreshCooldownMs(snapshot, nowMs);
  const isCoolingDown = cooldownRemainingMs > 0;
  const cooldownLabel = formatCooldownRemaining(cooldownRemainingMs, false);

  const isLivePlan = snapshot?.supportKind === 'live_plan';
  const isPayg = snapshot?.supportKind === 'pay_as_you_go';
  const fetchStatus = snapshot?.fetchStatus ?? 'unspecified';
  const isRateLimited = fetchStatus === 'rate_limited';
  const isAuthExpired = fetchStatus === 'auth_expired';
  const isDegraded =
    isRateLimited ||
    isAuthExpired ||
    fetchStatus === 'stale' ||
    fetchStatus === 'unavailable';

  const models = detail?.models ?? [];
  const topSessions = (detail?.topSessions ?? []).slice(0, 5);
  const windowGroups = React.useMemo(
    () => (snapshot ? groupQuotaWindows(snapshot.windows) : []),
    [snapshot],
  );

  // 计算当前助手在本周期的四维消耗指标
  const agentUsage = snapshot?.rangeLocalUsage;
  const agentTotalTokens = sumUsageTokens(agentUsage);
  const agentInputTokens = agentUsage?.inputTokens ?? 0;
  const agentOutputTokens = agentUsage?.outputTokens ?? 0;
  const agentCacheRead = agentUsage?.cacheReadTokens ?? 0;
  const agentCostUsd = agentUsage?.costUsd ?? 0;
  const agentCacheHitPct = React.useMemo(() => {
    const denom = agentCacheRead + agentInputTokens;
    return denom > 0 ? (agentCacheRead / denom) * 100 : 0;
  }, [agentCacheRead, agentInputTokens]);

  // 合并 detail.dailyBuckets 或总览 fallbackBuckets 构建单智能体专属 ECharts 趋势数据
  const effectiveBuckets = React.useMemo(() => {
    if (detail?.dailyBuckets && detail.dailyBuckets.length > 0) {
      return detail.dailyBuckets;
    }
    return fallbackBuckets ?? [];
  }, [detail?.dailyBuckets, fallbackBuckets]);

  const {
    trendCategories,
    trendSeries,
    trendConfig,
    hasProviderTrend,
    trendAverage,
    isHourlyTrend,
  } = React.useMemo(() => {
    const cats: VerdorTrendCategory[] = [];
    const vals: number[] = [];
    let hasPositive = false;
    let sum = 0;

    for (const bucket of effectiveBuckets) {
      const hasDetailOwnBuckets = Boolean(detail?.dailyBuckets && detail.dailyBuckets.length > 0);
      const providerUsage =
        bucket.byProvider[rawProviderId] ?? (hasDetailOwnBuckets ? bucket.total : undefined);
      const rawVal = providerUsage
        ? chartMetric === 'cost'
          ? providerUsage.costUsd
          : sumUsageTokens(providerUsage)
        : 0;
      const safe = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;
      if (safe > 0) {
        hasPositive = true;
        sum += safe;
      }
      cats.push({
        key: bucket.dayKey,
        shortLabel: formatDayKeyShort(bucket.dayKey),
        fullLabel: formatDayKeyFull(bucket.dayKey),
        subtitle: bucket.turnCount > 0 ? t('usage.chart.turnsUnit', { count: bucket.turnCount }) : null,
      });
      vals.push(safe);
    }

    const colorVar = getVerdorChartColor(0);
    const cfg: ChartConfig = {
      [rawProviderId]: { label: displayName, color: colorVar },
    };
    const ser: VerdorTrendSeries[] = [
      {
        key: rawProviderId,
        label: displayName,
        colorVar,
        values: vals,
      },
    ];

    return {
      trendCategories: cats,
      trendSeries: ser,
      trendConfig: cfg,
      hasProviderTrend: cats.length > 0 && hasPositive,
      trendAverage: cats.length > 0 ? sum / cats.length : 0,
      isHourlyTrend: effectiveBuckets.some((b) => b.dayKey.includes('T')),
    };
  }, [chartMetric, detail?.dailyBuckets, displayName, effectiveBuckets, rawProviderId, t]);

  const formatYAxis = React.useCallback(
    (value: number) => {
      if (chartMetric === 'cost') {
        if (!Number.isFinite(value) || value <= 0) return '$0';
        return value >= 10 ? `$${Math.round(value)}` : `$${value.toFixed(1)}`;
      }
      return formatUsageTokens(value);
    },
    [chartMetric],
  );

  const formatTooltipValue = React.useCallback(
    (value: number) => (chartMetric === 'cost' ? formatUsageUsd(value) : formatUsageTokens(value)),
    [chartMetric],
  );

  const maxModelTokens = React.useMemo(
    () => models.reduce((max, row) => Math.max(max, sumUsageTokens(row.usage)), 0),
    [models],
  );
  const sumModelTokens = React.useMemo(
    () => models.reduce((sum, row) => sum + sumUsageTokens(row.usage), 0),
    [models],
  );

  return (
    <div
      data-slot="usage-rside"
      data-provider-id={providerId}
      className="select-none space-y-6"
    >
      {/* 顶部身份铭牌（无框平铺，对齐 design/0076 单项目详情顶部身份区） */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <AiBrandIcon
            brand={iconKey}
            providerId={rawProviderId}
            harnessKind={snapshot?.harnessKind}
            size={26}
            framed
            fallbackName={displayName}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[19px] font-semibold tracking-[-0.018em] text-foreground">
                {displayName}
              </h2>
              {showAccountPill ? (
                <span
                  data-slot="usage-rside-account-badge"
                  className="shrink-0 rounded-sm bg-emphasis/12 px-1.5 py-0.5 text-[11px] font-medium text-emphasis"
                >
                  {accountLabel}
                </span>
              ) : null}
              {planLabel ? (
                <span className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
                  {planLabel}
                </span>
              ) : null}
              {showDeviceOwnership && sharedDevices && sharedDevices.length > 1 ? (
                <span
                  data-slot="usage-rside-shared-devices"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary/75 px-2 py-0.5 text-[11px] text-muted-foreground"
                >
                  <span aria-hidden="true" className="inline-flex items-center -space-x-1">
                    {sharedDevices.slice(0, 4).map((dev) => (
                      <span
                        key={dev.nodeId}
                        className="size-2 rounded-full ring-1 ring-background"
                        style={{
                          backgroundColor: resolveDeviceColorTone(
                            dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                          ).dotColor,
                        }}
                      />
                    ))}
                  </span>
                  <span>
                    {t('usage.sharedByDevices', {
                      devices: sharedDevices.map((d) => d.alias).join('、'),
                    })}
                  </span>
                </span>
              ) : showDeviceOwnership && ownerDevice ? (
                <span
                  data-slot="usage-rside-owner-device"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] text-foreground"
                  style={{
                    backgroundColor: resolveDeviceColorTone(
                      ownerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                    ).softBg,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full"
                    style={{
                      backgroundColor: resolveDeviceColorTone(
                        ownerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                      ).dotColor,
                    }}
                  />
                  <span>{ownerDevice.alias}</span>
                </span>
              ) : null}
            </div>
            {snapshot ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground select-text">
                {snapshot.maskedAccount ? <span>{snapshot.maskedAccount}</span> : null}
                {snapshot.maskedAccount ? <span aria-hidden="true">·</span> : null}
                <span>{formatDataSourceLabel(snapshot.dataSource)}</span>
                {snapshot.fetchedAtUnixMs > 0 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular">{formatFreshness(snapshot.fetchedAtUnixMs, nowMs)}</span>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isLivePlan ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="usage-rside-refresh-btn"
              disabled={refreshing || isCoolingDown}
              onClick={() => onRefreshProvider(providerId)}
              title={
                isCoolingDown
                  ? t('usage.rside.refreshCooldownTitle', { time: cooldownLabel })
                  : t('usage.rside.refreshProvider')
              }
            >
              <RefreshCw
                className={cn('size-3.5', refreshing && 'animate-spin')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>
                {refreshing
                  ? t('usage.rside.refreshing')
                  : isCoolingDown
                    ? t('usage.rside.refreshAfterCooldown', { time: cooldownLabel })
                    : t('usage.rside.refreshProvider')}
              </span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="usage-rside-manage-auth-btn"
            onClick={onManageAuth}
          >
            <Settings className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('usage.rside.manageAuth')}</span>
          </Button>
        </div>
      </div>

      {/* 主体延迟挂载区 */}
      <div
        data-usage-rside-ready={bodyReady ? 'true' : 'false'}
        className="space-y-7"
      >
        {!bodyReady ? (
          <SheetContentLoading
            variant="document"
            label={t('usage.rside.preparingDetail')}
            className="px-0 py-12"
          />
        ) : (
          <>
            {/* 三段式降级/异常提示（说明 + 恢复动作 + 默认折叠 L3 技术详情） */}
            {snapshot && isDegraded ? (
              <div
                data-slot="usage-rside-degraded-notice"
                data-fetch-status={fetchStatus}
                className={cn(
                  'rounded-lg px-4 py-3 text-[12.5px]',
                  isAuthExpired
                    ? 'bg-destructive/10 text-destructive'
                    : isRateLimited
                      ? 'bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]'
                      : 'bg-secondary/55 text-muted-foreground',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    {isAuthExpired ? (
                      <KeyRound className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    ) : isRateLimited ? (
                      <Clock className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <p className="leading-snug">
                      {isAuthExpired
                        ? t('usage.rside.authExpiredNotice')
                        : isRateLimited
                          ? buildRateLimitNotice(snapshot.cooldownUntilUnixMs, nowMs)
                          : snapshot.statusMessage || t('usage.rside.unavailableFallback')}
                    </p>
                  </div>

                  {isAuthExpired ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-slot="usage-rside-relogin-btn"
                      onClick={onManageAuth}
                    >
                      {t('usage.rside.goToLogin')}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-slot="usage-rside-retry-btn"
                      disabled={refreshing || isCoolingDown}
                      onClick={() => onRefreshProvider(providerId)}
                    >
                      {refreshing
                        ? t('usage.rside.refreshing')
                        : isCoolingDown
                          ? t('usage.rside.retryAfterCooldown', { time: cooldownLabel })
                          : t('usage.rside.retry')}
                    </Button>
                  )}
                </div>

                {snapshot.diagnosticCode ? (
                  <details
                    data-slot="usage-rside-diagnostic-details"
                    className="mt-2 text-[11.5px] text-muted-foreground"
                  >
                    <summary className="cursor-pointer font-medium hover:text-foreground">
                      {t('usage.rside.technicalDetails')}
                    </summary>
                    <div className="mt-1.5 rounded-md bg-background/75 px-2.5 py-1.5 font-mono text-[11px] text-foreground select-text">
                      {t('usage.rside.diagnosticCode', { code: snapshot.diagnosticCode })}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}

            {/* 第一章：全部实时额度窗口与套餐外余额（或按量计费诚实说明） */}
            <section data-slot="usage-rside-quota-section" className="space-y-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
                  {t('usage.rside.windowsSectionTitle')}
                </h3>
                {isLivePlan ? (
                  <span className="text-[11.5px] text-muted-foreground">
                    {t('usage.canvas.expectedCursorLegend')}
                  </span>
                ) : null}
              </div>

              {isLivePlan && snapshot && windowGroups.length > 0 ? (
                <div data-slot="usage-rside-windows-list" className="space-y-4">
                  {snapshot.windowsComplete === false ? (
                    <div
                      data-slot="usage-rside-partial-hint"
                      className="rounded-md bg-secondary/50 px-3 py-2 text-[12px] text-muted-foreground"
                    >
                      {t('usage.rside.partialWindowsHint')}
                    </div>
                  ) : null}

                  {windowGroups.map((group) => (
                    <div
                      key={group.groupId || group.groupName || 'account'}
                      data-slot="usage-rside-window-group"
                      className="space-y-2.5"
                    >
                      {group.groupName ? (
                        <div className="text-[12px] font-medium text-muted-foreground">
                          {group.groupName}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 gap-x-10 gap-y-5 @[680px]/usage:grid-cols-2">
                        {group.windows.map((win) => {
                          const used = Math.max(
                            0,
                            Math.min(100, Number.isFinite(win.usedPercent) ? win.usedPercent : 0),
                          );
                          const rem = computeRemainingPercent(used);
                          const expectedRem = computeWindowExpectedRemainingPercent(win, nowMs);
                          const severity = getQuotaSeverityMeta(used);
                          const statusText = getRemainingStatusText(used);
                          const pacing = getQuotaPacingMeta(win.pacing, used);
                          const label = formatQuotaWindowLabel(win);
                          const resetCountdown = formatResetDisplay(win.resetsAtUnixMs, nowMs);
                          const resetAbs =
                            win.resetsAtUnixMs > 0
                              ? formatResetAbsoluteTime(win.resetsAtUnixMs)
                              : '';
                          const rawDetail = formatWindowRawDetail(
                            win.usedValue,
                            win.limitValue,
                            win.unit,
                          );
                          const statusTone =
                            severity.tier === 'critical'
                              ? 'text-destructive'
                              : severity.tier === 'warning' || win.pacing === 'fast'
                                ? 'text-[var(--verdor-amber)]'
                                : 'text-muted-foreground';
                          const statusDot =
                            severity.tier === 'critical'
                              ? 'bg-destructive'
                              : severity.tier === 'warning' || win.pacing === 'fast'
                                ? 'bg-[var(--verdor-amber)]'
                                : 'bg-primary';

                          return (
                            <div
                              key={`${group.groupId}:${win.windowId || label}`}
                              data-slot="usage-rside-window-item"
                              className="space-y-1.5"
                            >
                              <div className="flex items-baseline justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate text-[13px] font-medium text-foreground">
                                    {label}
                                  </span>
                                  <span
                                    className={cn(
                                      'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px]',
                                      statusTone,
                                    )}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className={cn('size-[5px] rounded-full', statusDot)}
                                    />
                                    <span>{statusText || pacing.label}</span>
                                  </span>
                                </div>
                                <span
                                  className={cn(
                                    'shrink-0 whitespace-nowrap font-mono text-[13.5px] font-semibold tabular select-text',
                                    severity.textClass,
                                  )}
                                >
                                  {t('usage.rside.remainingPrefix', {
                                    pct: formatRemainingPercent(used),
                                  })}
                                </span>
                              </div>

                              <div className="relative h-[6px] w-full rounded-full bg-foreground/[0.085]">
                                <div
                                  className={cn(
                                    'h-full rounded-full transition-[width] duration-300 ease-out',
                                    severity.barClass,
                                  )}
                                  style={{ width: `${rem}%` }}
                                />
                                {expectedRem !== null ? (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute -top-[2.5px] -bottom-[2.5px] w-[1.5px] rounded-[1px] bg-foreground/45"
                                    style={{ left: `${expectedRem}%` }}
                                  />
                                ) : null}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground tabular">
                                <span>
                                  {t('usage.rside.usedAndReset', {
                                    used: formatUsagePercent(used),
                                    reset: resetCountdown,
                                  })}
                                </span>
                                <span className="shrink-0 font-mono select-text">
                                  {rawDetail || resetAbs || ''}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : snapshot && !isLivePlan ? (
                <div
                  data-slot="usage-rside-local-only-hint"
                  className="rounded-lg bg-secondary/40 px-4 py-3 text-[12.5px] text-muted-foreground"
                >
                  {isPayg ? t('usage.rside.paygHint') : t('usage.rside.localOnlyHint')}
                </div>
              ) : null}

              {snapshot?.extraUsage ? (
                <div
                  data-slot="usage-rside-extra-usage"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-4 py-2.5 text-[12px]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">
                      {t('usage.rside.extraUsageTitle')}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="text-muted-foreground">
                      {snapshot.extraUsage.enabled
                        ? t('usage.rside.extraEnabled')
                        : t('usage.rside.extraDisabled')}
                    </span>
                    {snapshot.extraUsage.limitAmount > 0 ? (
                      <span className="font-mono text-muted-foreground select-text">
                        ·{' '}
                        {t('usage.rside.extraUsedOfLimit', {
                          used: formatCurrencyAmount(
                            snapshot.extraUsage.usedAmount,
                            snapshot.extraUsage.currency,
                          ),
                          limit: formatCurrencyAmount(
                            snapshot.extraUsage.limitAmount,
                            snapshot.extraUsage.currency,
                          ),
                        })}
                      </span>
                    ) : snapshot.extraUsage.usedAmount > 0 ? (
                      <span className="font-mono text-muted-foreground select-text">
                        ·{' '}
                        {t('usage.rside.extraUsedOnly', {
                          used: formatCurrencyAmount(
                            snapshot.extraUsage.usedAmount,
                            snapshot.extraUsage.currency,
                          ),
                        })}
                      </span>
                    ) : null}
                  </div>

                  {snapshot.extraUsage.remainingCredits > 0 ? (
                    <span className="font-mono text-foreground select-text">
                      {t('usage.rside.extraRemainingCredits', {
                        amount: formatCurrencyAmount(
                          snapshot.extraUsage.remainingCredits,
                          snapshot.extraUsage.currency,
                        ),
                      })}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* 第二章：单助手本周期四维指标与全宽 ECharts 6 趋势舞台 */}
            {(agentTotalTokens > 0 || hasProviderTrend) ? (
              <>
                <SettingsSectionDivider />

                <section data-slot="usage-rside-trend-section" className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
                      {t('usage.rside.trendTitle', {
                        name: displayName,
                        range: formatUsageRangeLabel(activeRange),
                      })}
                    </h3>

                    {hasProviderTrend ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <SegmentedControl
                          role="tablist"
                          tone="default"
                          size="xs"
                          ariaLabel={t('usage.chart.modeToggleAria')}
                          value={chartMode}
                          onChange={setChartMode}
                          className="h-6.5 gap-0.5 rounded-md"
                          itemClassName="h-5.5 min-h-0 px-2.5 py-0 text-[11.5px]"
                          options={[
                            { value: 'area', label: t('usage.chart.modeArea') },
                            { value: 'bar', label: t('usage.chart.modeBar') },
                          ]}
                        />
                        <SegmentedControl
                          role="tablist"
                          tone="default"
                          size="xs"
                          ariaLabel={t('usage.chart.metricToggleAria')}
                          value={chartMetric}
                          onChange={setChartMetric}
                          className="h-6.5 gap-0.5 rounded-md"
                          itemClassName="h-5.5 min-h-0 px-2.5 py-0 text-[11.5px]"
                          options={[
                            { value: 'tokens', label: t('usage.chart.metricTokens') },
                            { value: 'cost', label: t('usage.chart.metricCost') },
                          ]}
                        />
                      </div>
                    ) : null}
                  </div>

                  {snapshot && agentTotalTokens > 0 ? (
                    <div className="grid grid-cols-2 gap-x-7 gap-y-4 @[720px]/usage:grid-cols-4">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11.5px] text-muted-foreground">
                          {t('usage.chart.kpiTotalTokens')}
                        </span>
                        <span className="font-mono text-[22px] font-semibold text-foreground tabular select-text">
                          {formatUsageTokens(agentTotalTokens)}
                        </span>
                        <span className="truncate text-[11px] text-muted-foreground tabular">
                          {t('usage.chart.inputAndOutput', {
                            input: formatUsageTokens(agentInputTokens),
                            output: formatUsageTokens(agentOutputTokens),
                          })}
                        </span>
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11.5px] text-muted-foreground">
                          {t('usage.chart.kpiCacheHitRate')}
                        </span>
                        <span className="font-mono text-[22px] font-semibold text-foreground tabular select-text">
                          {formatUsagePercent(agentCacheHitPct, 1)}
                        </span>
                        <span className="truncate text-[11px] text-muted-foreground tabular">
                          {t('usage.chart.cacheReadSub', {
                            tokens: formatUsageTokens(agentCacheRead),
                          })}
                        </span>
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11.5px] text-muted-foreground">
                          {t('usage.chart.kpiEstimatedCost')}
                        </span>
                        <span className="font-mono text-[22px] font-semibold text-foreground tabular select-text">
                          {formatUsageUsd(agentCostUsd)}
                        </span>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {t('usage.chart.estimatedCostSub')}
                        </span>
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <span className="text-[11.5px] text-muted-foreground">
                          {t('usage.chart.kpiActiveTurns')}
                        </span>
                        <span className="font-mono text-[22px] font-semibold text-foreground tabular select-text">
                          {t('usage.chart.turnsUnit', { count: snapshot.rangeTurnCount })}
                        </span>
                        <span className="truncate text-[11px] text-muted-foreground tabular">
                          {t('usage.card.compactStats', {
                            range: formatUsageRangeLabel(activeRange),
                            sessions: snapshot.rangeSessionCount,
                            turns: snapshot.rangeTurnCount,
                          })}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {hasProviderTrend ? (
                    <div className="rounded-xl bg-secondary/40 px-4 pt-3 pb-2.5">
                      <ChartContainer config={trendConfig}>
                        <VerdorTrendChart
                          mode={chartMode}
                          categories={trendCategories}
                          series={trendSeries}
                          averageValue={trendAverage}
                          averageLabel={
                            trendAverage > 0
                              ? t(
                                  isHourlyTrend
                                    ? 'usage.chart.hourlyAvg'
                                    : 'usage.chart.dailyAvg',
                                  { value: formatYAxis(trendAverage) },
                                )
                              : undefined
                          }
                          yAxisFormatter={formatYAxis}
                          tooltipValueFormatter={formatTooltipValue}
                          showShareInTooltip={false}
                          showTotalInTooltip={false}
                          height={200}
                          animate={effectiveMotionMode !== 'off'}
                        />
                      </ChartContainer>
                    </div>
                  ) : null}
                </section>
              </>
            ) : null}

            <SettingsSectionDivider />

            {/* 第三章：双栏无框明细（该智能体模型构成 × 近期高消耗对话直达） */}
            <div className="grid grid-cols-1 gap-x-11 gap-y-8 @[720px]/usage:grid-cols-2">
              <section data-slot="usage-rside-models-section" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
                    {t('usage.rside.modelsSectionTitle', {
                      range: formatUsageRangeLabel(activeRange),
                    })}
                  </h3>
                  {loading ? (
                    <Loader2
                      className="size-3.5 animate-spin text-muted-foreground"
                      aria-hidden="true"
                    />
                  ) : null}
                </div>

                {error ? (
                  <div className="rounded-lg bg-destructive/10 px-3.5 py-2.5 text-[12px] text-destructive">
                    {t('usage.rside.detailError')}
                  </div>
                ) : models.length === 0 ? (
                  <div className="flex h-[112px] items-center justify-center rounded-lg bg-secondary/35 text-[12px] text-muted-foreground">
                    {loading ? t('usage.rside.loadingModels') : t('usage.rside.emptyModels')}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {models.map((row) => {
                      const total = sumUsageTokens(row.usage);
                      const barPct =
                        maxModelTokens > 0
                          ? Math.max(5, Math.round((total / maxModelTokens) * 100))
                          : 0;
                      const sharePct = sumModelTokens > 0 ? (total / sumModelTokens) * 100 : 0;
                      const costText = formatUsageUsd(row.usage.costUsd);
                      const segs = buildTokenComposition(row.usage);

                      return (
                        <div
                          key={`${row.providerId}:${row.modelId}`}
                          data-slot="usage-rside-model-item"
                          className="-mx-2.5 space-y-1.5 rounded-lg px-2.5 py-2 transition-colors duration-150 ease-out hover:bg-accent/45"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate font-mono text-[12.5px] font-medium text-foreground select-text">
                              {row.modelId || t('usage.rside.unnamedModel')}
                            </span>
                            <span className="shrink-0 font-mono text-[12.5px] font-medium text-foreground tabular select-text">
                              {formatUsageTokens(total)}
                              <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                                {costText !== '—' ? `${costText} · ` : ''}
                                {sharePct.toFixed(1)}%
                              </span>
                            </span>
                          </div>

                          <div className="h-[3.5px] w-full overflow-hidden rounded-full bg-foreground/[0.08]">
                            <div
                              className="flex h-full gap-px overflow-hidden rounded-full"
                              style={{ width: `${barPct}%` }}
                            >
                              {segs.length > 0 ? (
                                segs.map((seg) => (
                                  <span
                                    key={seg.key}
                                    style={{
                                      width: `${seg.percent}%`,
                                      backgroundColor: seg.colorVar,
                                    }}
                                  />
                                ))
                              ) : (
                                <span className="h-full w-full bg-primary/80" />
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular">
                            <span>{t('usage.chart.turnsUnit', { count: row.turnCount })}</span>
                            <span>
                              {t('usage.rside.inputTokens', {
                                value: formatUsageTokens(row.usage.inputTokens),
                              })}
                            </span>
                            <span>
                              {t('usage.rside.outputTokens', {
                                value: formatUsageTokens(row.usage.outputTokens),
                              })}
                            </span>
                            <span>
                              {t('usage.rside.cacheReadTokens', {
                                value: formatUsageTokens(row.usage.cacheReadTokens),
                              })}
                            </span>
                            {row.usage.thoughtTokens > 0 ? (
                              <span>
                                {t('usage.rside.thoughtTokens', {
                                  value: formatUsageTokens(row.usage.thoughtTokens),
                                })}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section data-slot="usage-rside-sessions-section" className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
                    {t('usage.rside.sessionsSectionTitle')}
                  </h3>
                  {topSessions.length > 0 ? (
                    <span className="text-[11.5px] text-muted-foreground">
                      {t('usage.rside.clickToOpen')}
                    </span>
                  ) : null}
                </div>

                {topSessions.length === 0 ? (
                  <div className="flex h-[112px] items-center justify-center rounded-lg bg-secondary/35 text-[12px] text-muted-foreground">
                    {loading ? t('usage.rside.loadingSessions') : t('usage.rside.emptySessions')}
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {topSessions.map((sess) => {
                      const total = sumUsageTokens(sess.usage);
                      const costText = formatUsageUsd(sess.usage.costUsd);
                      const updatedLabel = formatSessionUpdatedLabel(sess.updatedUnixMs, nowMs);

                      return (
                        <button
                          key={sess.sessionId}
                          type="button"
                          data-slot="usage-rside-session-row"
                          onClick={() =>
                            React.startTransition(() =>
                              onOpenSession(sess.sessionId, ownerNodeId),
                            )
                          }
                          className="group -mx-2.5 flex w-[calc(100%+1.25rem)] cursor-pointer items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ease-out hover:bg-accent/45"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1 text-[13px] font-medium text-foreground">
                              <span className="truncate">
                                {sess.title || t('usage.rside.untitledSession')}
                              </span>
                              <ArrowUpRight
                                className="size-3.5 shrink-0 text-muted-foreground opacity-55 transition-opacity duration-150 group-hover:text-emphasis group-hover:opacity-100"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span>{sess.projectName || t('usage.rside.freeChat')}</span>
                              {sess.modelId ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate font-mono">{sess.modelId}</span>
                                </>
                              ) : null}
                              {updatedLabel ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{updatedLabel}</span>
                                </>
                              ) : null}
                            </div>
                          </div>

                          <div className="shrink-0 text-right tabular">
                            <div className="font-mono text-[12.5px] font-medium text-foreground">
                              {formatUsageTokens(total)}
                            </div>
                            {costText !== '—' ? (
                              <div className="font-mono text-[10.5px] text-muted-foreground">
                                {costText}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
UsageRSide.displayName = 'UsageRSide';

/** V4 语义别名：单智能体无框宽轴详单视图。 */
export const UsageAgentDetailView = UsageRSide;

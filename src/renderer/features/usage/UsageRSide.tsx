/**
 * `[Renderer]` 幽篁「用量」右侧全高悬浮详情抽屉（`Usage RSide`，对应 `design/0056 §二.2.4`、`design/0066`）。
 *
 * @remarks
 * - 去机械顶/底横线与内嵌小卡多层套娃，改用柔和无边框表面分层与清晰留白；
 * - 展示单助手完整订阅配额窗口（精密线性轨道 + 时间流逝预期参考刻度线 + 绝对重置时间）、
 *   单助手近期趋势微图（消费后端已返回的 `detail.dailyBuckets`）、模型四色构成拆分与 Top 5 高消耗对话；
 * - 限流或鉴权失效时严格按 `spec/0007` 三段式呈现（自然语言说明 + 恢复操作 + 默认折叠的「技术详情」安全诊断码）；
 * - 底部粘性动作栏提供带冷却保护的「刷新此助手额度」与直达「管理登录与配置」。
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
  X,
} from 'lucide-react';
import type {
  ProviderQuotaSnapshotDto,
  ProviderUsageDetailDto,
  UsageTimeRangeKey,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  ProviderMiniAreaChart,
  type ProviderMiniTrendPoint,
} from '@/components/ui/chart';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount } from '@/lib/asyncRender';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import {
  WindowControls,
  shouldRenderCustomWindowControls,
} from '@/components/layout/WindowControls';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { parseUsageScopeKey } from '@/stores/usage.store';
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

export interface UsageRSideProps {
  readonly providerId: string;
  readonly snapshot: ProviderQuotaSnapshotDto | null;
  readonly detail: ProviderUsageDetailDto | null;
  readonly activeRange: UsageTimeRangeKey;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refreshing: boolean;
  readonly nowMs?: number;
  readonly showWindowControls?: boolean;
  readonly onClose: () => void;
  readonly onRefreshProvider: (providerId: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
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
// 导出右侧详情抽屉组件
// ==============================

/**
 * `[Renderer]` 单个已登录智能体的右侧全高详情抽屉内容面板。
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
  showWindowControls = false,
  onClose,
  onRefreshProvider,
  onOpenSession,
  onManageAuth,
}) => {
  const { t } = useAppTranslation('market');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  // 展开或切换助手用量抽屉时先让出首帧绘制顶栏与底栏，下一帧再异步挂载 Recharts 趋势图与明细区块。
  const bodyReady = useDeferredMount(`${providerId}::${activeRange}`);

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

  // 消费后端返回的 detail.dailyBuckets 绘制单助手近期趋势微图
  const providerTrendPoints = React.useMemo<readonly ProviderMiniTrendPoint[]>(() => {
    const raw = detail?.dailyBuckets ?? [];
    if (raw.length === 0) return [];
    return raw.map((bucket) => {
      const providerUsage = bucket.byProvider[rawProviderId] ?? bucket.total;
      return {
        dayKey: bucket.dayKey,
        dayLabel: formatDayKeyShort(bucket.dayKey),
        fullLabel: formatDayKeyFull(bucket.dayKey),
        value: sumUsageTokens(providerUsage),
        turnCount: bucket.turnCount,
      };
    });
  }, [detail?.dailyBuckets, rawProviderId]);

  const providerTrendTotal = React.useMemo(
    () => providerTrendPoints.reduce((sum, pt) => sum + pt.value, 0),
    [providerTrendPoints],
  );
  const providerTrendPeak = React.useMemo(
    () => providerTrendPoints.reduce((max, pt) => Math.max(max, pt.value), 0),
    [providerTrendPoints],
  );
  const hasProviderTrend = providerTrendPoints.length > 0 && providerTrendTotal > 0;

  const hasCustomWindowControls = showWindowControls && shouldRenderCustomWindowControls();

  return (
    <div
      data-slot="usage-rside"
      data-provider-id={providerId}
      className="flex h-full min-h-0 flex-col bg-card text-foreground select-none"
    >
      {/* 顶栏：去机械横线，品牌标 + 名称 + 套餐铭牌 + 脱敏账号与来源 */}
      <header
        style={
          hasCustomWindowControls
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
        className={cn(
          'flex shrink-0 items-start justify-between gap-2.5 px-4.5 pt-4 pb-3',
          hasCustomWindowControls && 'verdor-drag-region pr-2.5',
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <AiBrandIcon
            brand={iconKey}
            providerId={rawProviderId}
            harnessKind={snapshot?.harnessKind}
            size={20}
            framed
            fallbackName={displayName}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[14.5px] font-medium text-foreground">{displayName}</h2>
              {showAccountPill ? (
                <span
                  data-slot="usage-rside-account-badge"
                  className="shrink-0 whitespace-nowrap rounded-sm border border-primary/25 bg-primary/8 px-1.5 py-0.5 text-[10.5px] font-medium text-primary"
                >
                  {accountLabel}
                </span>
              ) : null}
              {planLabel ? (
                <span className="shrink-0 whitespace-nowrap rounded-sm bg-secondary/75 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                  {planLabel}
                </span>
              ) : null}
            </div>
            {snapshot ? (
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground select-text">
                {snapshot.maskedAccount
                  ? `${snapshot.maskedAccount} · ${formatDataSourceLabel(snapshot.dataSource)}`
                  : formatDataSourceLabel(snapshot.dataSource)}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-slot="usage-rside-close-btn"
            aria-label={t('usage.rside.closeAria')}
            onClick={onClose}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
          {hasCustomWindowControls ? <WindowControls size="card" withDivider /> : null}
        </div>
      </header>

      {/* 主体滚动区 */}
      <div
        data-usage-rside-ready={bodyReady ? 'true' : 'false'}
        className="contain-panel min-h-0 flex-1 space-y-5.5 overflow-y-auto px-4.5 pt-1 pb-5"
      >
        {!bodyReady ? (
          <SheetContentLoading
            variant="document"
            label={t('usage.rside.preparingDetail')}
            className="px-0 py-10"
          />
        ) : (
          <>
        {/* 区块 1：账号与全部实时额度窗口 */}
        <section data-slot="usage-rside-quota-section" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-medium text-muted-foreground">
              {t('usage.rside.windowsSectionTitle')}
            </h3>
            {snapshot?.fetchedAtUnixMs ? (
              <span className="text-[11px] text-muted-foreground tabular">
                {formatFreshness(snapshot.fetchedAtUnixMs, nowMs)}
              </span>
            ) : null}
          </div>

          {/* 三段式降级/异常反馈（说明 + 恢复动作 + 默认折叠「技术详情」） */}
          {snapshot && isDegraded ? (
            <div
              data-slot="usage-rside-degraded-notice"
              data-fetch-status={fetchStatus}
              className={cn(
                'rounded-lg px-3 py-2.5 text-[12px]',
                isAuthExpired
                  ? 'bg-destructive/10 text-destructive'
                  : isRateLimited
                    ? 'bg-[var(--verdor-amber)]/11 text-[var(--verdor-amber)]'
                    : 'bg-secondary/55 text-muted-foreground',
              )}
            >
              <div className="flex items-start gap-2">
                {isAuthExpired ? (
                  <KeyRound
                    className="mt-0.5 size-3.5 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                ) : isRateLimited ? (
                  <Clock
                    className="mt-0.5 size-3.5 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="mt-0.5 size-3.5 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="leading-snug">
                    {isAuthExpired
                      ? t('usage.rside.authExpiredNotice')
                      : isRateLimited
                        ? buildRateLimitNotice(snapshot.cooldownUntilUnixMs, nowMs)
                        : snapshot.statusMessage || t('usage.rside.unavailableFallback')}
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAuthExpired ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-slot="usage-rside-relogin-btn"
                        onClick={onManageAuth}
                        className="h-7 px-2.5 text-[11.5px]"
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
                        className="h-7 px-2.5 text-[11.5px]"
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
                      className="pt-0.5 text-[11px] text-muted-foreground"
                    >
                      <summary className="cursor-pointer font-medium hover:text-foreground">
                        {t('usage.rside.technicalDetails')}
                      </summary>
                      <div className="mt-1.5 rounded-sm bg-card/85 px-2 py-1.5 font-mono text-[11px] text-foreground select-text">
                        {t('usage.rside.diagnosticCode', { code: snapshot.diagnosticCode })}
                      </div>
                    </details>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* 全部实时额度窗口明细（按模型组承托于柔和无框表面，精密线性轨道 + 绝对重置时间） */}
          {isLivePlan && snapshot && windowGroups.length > 0 ? (
            <div data-slot="usage-rside-windows-list" className="space-y-2.5">
              {snapshot.windowsComplete === false ? (
                <div
                  data-slot="usage-rside-partial-hint"
                  className="rounded-md bg-secondary/55 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
                >
                  {t('usage.rside.partialWindowsHint')}
                </div>
              ) : null}

              {windowGroups.map((group) => (
                <div
                  key={group.groupId || group.groupName || 'account'}
                  data-slot="usage-rside-window-group"
                  className="space-y-3 rounded-lg bg-secondary/40 px-3.5 py-3"
                >
                  {group.groupName ? (
                    <div className="-mb-1 text-[11px] font-medium text-muted-foreground">
                      {group.groupName}
                    </div>
                  ) : null}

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
                      win.resetsAtUnixMs > 0 ? formatResetAbsoluteTime(win.resetsAtUnixMs) : '';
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
                          : 'text-primary';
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
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {label}
                            </span>
                            <span
                              className={cn(
                                'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10.5px] font-medium',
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
                              'shrink-0 whitespace-nowrap font-mono text-[12.5px] font-semibold tabular select-text',
                              severity.textClass,
                            )}
                          >
                            {t('usage.rside.remainingPrefix', { pct: formatRemainingPercent(used) })}
                          </span>
                        </div>

                        <div className="relative h-[6px] w-full rounded-full bg-foreground/[0.08] dark:bg-foreground/[0.09]">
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
                              className="pointer-events-none absolute -top-[2px] -bottom-[2px] w-[1.5px] rounded-[1px] bg-foreground/40"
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
              ))}
            </div>
          ) : snapshot && !isLivePlan ? (
            <div
              data-slot="usage-rside-local-only-hint"
              className="rounded-lg bg-secondary/40 px-3.5 py-2.5 text-[12px] text-muted-foreground"
            >
              {isPayg ? t('usage.rside.paygHint') : t('usage.rside.localOnlyHint')}
            </div>
          ) : null}

          {/* 可选套餐外超额消费或积分余额 */}
          {snapshot?.extraUsage ? (
            <div
              data-slot="usage-rside-extra-usage"
              className="rounded-lg bg-secondary/40 px-3.5 py-2.5 text-[12px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">{t('usage.rside.extraUsageTitle')}</span>
                <span className="text-[11px] text-muted-foreground">
                  {snapshot.extraUsage.enabled
                    ? t('usage.rside.extraEnabled')
                    : t('usage.rside.extraDisabled')}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground tabular">
                {snapshot.extraUsage.limitAmount > 0 ? (
                  <span className="font-mono select-text">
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
                  <span className="font-mono select-text">
                    {t('usage.rside.extraUsedOnly', {
                      used: formatCurrencyAmount(
                        snapshot.extraUsage.usedAmount,
                        snapshot.extraUsage.currency,
                      ),
                    })}
                  </span>
                ) : (
                  <span>{t('usage.rside.extraNone')}</span>
                )}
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
            </div>
          ) : null}
        </section>

        {/* 区块 2：单助手近期消耗趋势微图（消费后端已返回的 detail.dailyBuckets） */}
        {hasProviderTrend ? (
          <section data-slot="usage-rside-trend-section" className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[11.5px] font-medium text-muted-foreground">
                {t('usage.rside.trendTitle', {
                  name: displayName,
                  range: formatUsageRangeLabel(activeRange),
                })}
              </h3>
              <span className="font-mono text-[11px] text-foreground tabular">
                {formatUsageTokens(providerTrendTotal)}
                <span className="ml-1.5 text-muted-foreground">
                  {t('usage.rside.trendPeak', { value: formatUsageTokens(providerTrendPeak) })}
                </span>
              </span>
            </div>
            <div className="rounded-lg bg-secondary/40 px-2.5 pt-2 pb-1.5">
              <ProviderMiniAreaChart
                data={providerTrendPoints}
                seriesLabel={displayName}
                colorVar="var(--primary)"
                valueFormatter={(v) => `${formatUsageTokens(v)} Token`}
                animate={effectiveMotionMode !== 'off'}
              />
            </div>
          </section>
        ) : null}

        {/* 区块 3：该智能体的模型四维构成明细 */}
        <section data-slot="usage-rside-models-section" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-medium text-muted-foreground">
              {t('usage.rside.modelsSectionTitle', { range: formatUsageRangeLabel(activeRange) })}
            </h3>
            {loading ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : null}
          </div>

          {error ? (
            <div className="rounded-lg bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
              {t('usage.rside.detailError')}
            </div>
          ) : models.length === 0 ? (
            <div className="rounded-lg bg-secondary/40 px-3 py-3 text-center text-[12px] text-muted-foreground">
              {loading ? t('usage.rside.loadingModels') : t('usage.rside.emptyModels')}
            </div>
          ) : (
            <div className="space-y-2">
              {models.map((row) => {
                const total = sumUsageTokens(row.usage);
                const costText = formatUsageUsd(row.usage.costUsd);
                const segs = buildTokenComposition(row.usage);
                return (
                  <div
                    key={`${row.providerId}:${row.modelId}`}
                    data-slot="usage-rside-model-item"
                    className="space-y-2 rounded-lg bg-secondary/40 px-3.5 py-2.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-[12px] font-medium text-foreground select-text">
                        {row.modelId || t('usage.rside.unnamedModel')}
                      </span>
                      <span className="shrink-0 font-mono text-[12px] font-medium text-foreground tabular select-text">
                        {formatUsageTokens(total)}
                        {costText !== '—' ? (
                          <span className="ml-1.5 font-normal text-muted-foreground">
                            {costText}
                          </span>
                        ) : null}
                      </span>
                    </div>

                    {segs.length > 0 ? (
                      <div className="flex h-1 w-full gap-px overflow-hidden rounded-full bg-foreground/[0.07]">
                        {segs.map((seg) => (
                          <span
                            key={seg.key}
                            style={{
                              width: `${seg.percent}%`,
                              backgroundColor: seg.colorVar,
                            }}
                          />
                        ))}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-muted-foreground tabular">
                      <span>{t('usage.rside.inputTokens', { value: formatUsageTokens(row.usage.inputTokens) })}</span>
                      <span>{t('usage.rside.outputTokens', { value: formatUsageTokens(row.usage.outputTokens) })}</span>
                      <span>{t('usage.rside.cacheReadTokens', { value: formatUsageTokens(row.usage.cacheReadTokens) })}</span>
                      {row.usage.thoughtTokens > 0 ? (
                        <span>{t('usage.rside.thoughtTokens', { value: formatUsageTokens(row.usage.thoughtTokens) })}</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 区块 4：近期高消耗对话（Top 5） */}
        <section data-slot="usage-rside-sessions-section" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-medium text-muted-foreground">
              {t('usage.rside.sessionsSectionTitle')}
            </h3>
            {topSessions.length > 0 ? (
              <span className="text-[10.5px] text-muted-foreground">{t('usage.rside.clickToOpen')}</span>
            ) : null}
          </div>

          {topSessions.length === 0 ? (
            <div className="rounded-lg bg-secondary/40 px-3 py-3 text-center text-[12px] text-muted-foreground">
              {loading ? t('usage.rside.loadingSessions') : t('usage.rside.emptySessions')}
            </div>
          ) : (
            <div className="space-y-0.5">
              {topSessions.map((sess) => {
                const total = sumUsageTokens(sess.usage);
                const updatedLabel = formatSessionUpdatedLabel(sess.updatedUnixMs, nowMs);
                return (
                  <button
                    key={sess.sessionId}
                    type="button"
                    data-slot="usage-rside-session-row"
                    onClick={() => React.startTransition(() => onOpenSession(sess.sessionId))}
                    className="group flex w-full items-start justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ease-out hover:bg-secondary/55 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-[12.5px] font-medium text-foreground">
                        <span className="truncate">{sess.title || t('usage.rside.untitledSession')}</span>
                        <ArrowUpRight
                          className="size-3 shrink-0 text-muted-foreground opacity-65 group-hover:text-primary"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        <span className="rounded-sm bg-secondary/80 px-1.5 py-0.5 text-secondary-foreground">
                          {sess.projectName || t('usage.rside.freeChat')}
                        </span>
                        {sess.modelId ? (
                          <span className="truncate font-mono">{sess.modelId}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular">
                      <div className="font-mono text-[12px] font-medium text-foreground">
                        {formatUsageTokens(total)}
                      </div>
                      {updatedLabel ? (
                        <div className="mt-0.5 text-[10.5px] text-muted-foreground">
                          {updatedLabel}
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
          </>
        )}
      </div>

      {/* 固定底栏：去硬切线，柔和自然收口 */}
      <footer className="flex shrink-0 items-center justify-between gap-2 px-4.5 pt-2.5 pb-3.5">
        <Button
          type="button"
          size="sm"
          data-slot="usage-rside-refresh-btn"
          disabled={refreshing || isCoolingDown || !isLivePlan}
          onClick={() => onRefreshProvider(providerId)}
          title={
            !isLivePlan
              ? t('usage.rside.refreshDisabledTitle')
              : isCoolingDown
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

        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="usage-rside-manage-auth-btn"
          onClick={onManageAuth}
        >
          <Settings className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('usage.rside.manageAuth')}</span>
        </Button>
      </footer>
    </div>
  );
};
UsageRSide.displayName = 'UsageRSide';

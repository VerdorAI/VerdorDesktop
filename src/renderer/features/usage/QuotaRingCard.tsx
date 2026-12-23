/**
 * `[Renderer]` 订阅剩余额度精密线性卡片与按量/本地记录轻卡（`design/0056`、`design/0066`）。
 *
 * @remarks
 * - 所有实时订阅智能体（单组双窗与多模型组四窗）统一采用纸墨轩精密线性余量轨，
 *   消除圆弧与横条并存的视觉割裂与窄容器文字折行；
 * - 轨道在具备有效 `windowDurationMins` 与 `resetsAtUnixMs` 时自动绘制时间进度预期参考刻线；
 * - 按量计费与仅本地记录类助手由 {@link CompactLocalUsageCard} 承载，绝不绘制伪造配额环或假限额。
 */

import * as React from 'react';
import { AlertCircle, Clock, KeyRound } from 'lucide-react';
import {
  accountScopeKey,
  type ProviderQuotaSnapshotDto,
  type QuotaWindowDto,
  type UsageTimeRangeKey,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  buildRateLimitNotice,
  computeRemainingPercent,
  computeWindowExpectedRemainingPercent,
  formatFreshness,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  formatResetDisplay,
  formatUsagePercent,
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
  /** 当同引擎存在多个账号或当前为非默认受管账号时显式展示账号别名徽章（`design/0068`）。 */
  readonly showAccountBadge?: boolean;
  readonly nowMs?: number;
  /** 当外层处于两列布局且本卡为奇数尾卡时，允许跨双列展开多组内容以避免留白空洞。 */
  readonly spanFullOnTwo?: boolean;
  readonly onSelect: (providerScopeKey: string) => void;
  readonly onManageAuth?: (providerId: string) => void;
}

export interface CompactLocalUsageCardProps {
  readonly snapshot: ProviderQuotaSnapshotDto;
  readonly activeRange: UsageTimeRangeKey;
  readonly selected: boolean;
  readonly showAccountBadge?: boolean;
  readonly onSelect: (providerScopeKey: string) => void;
}

// ==============================
// 私有精密线性余量轨子组件
// ==============================

interface PrecisionQuotaRowProps {
  readonly win: QuotaWindowDto;
  readonly nowMs: number;
  readonly compact: boolean;
}

const PrecisionQuotaRow: React.FC<PrecisionQuotaRowProps> = ({ win, nowMs, compact }) => {
  const { t } = useAppTranslation('market');
  const used = Math.max(0, Math.min(100, Number.isFinite(win.usedPercent) ? win.usedPercent : 0));
  const rem = computeRemainingPercent(used);
  const expectedRem = computeWindowExpectedRemainingPercent(win, nowMs);
  const severity = getQuotaSeverityMeta(used);
  const statusText = getRemainingStatusText(used);
  const pacing = getQuotaPacingMeta(win.pacing, used);
  const label = formatQuotaWindowLabel(win);
  const resetText = formatResetDisplay(win.resetsAtUnixMs, nowMs);

  const statusToneText =
    severity.tier === 'critical'
      ? 'text-destructive'
      : severity.tier === 'warning' || win.pacing === 'fast'
        ? 'text-[var(--verdor-amber)]'
        : 'text-primary';

  const statusDotBg =
    severity.tier === 'critical'
      ? 'bg-destructive'
      : severity.tier === 'warning' || win.pacing === 'fast'
        ? 'bg-[var(--verdor-amber)]'
        : 'bg-primary';

  return (
    <div
      data-slot={compact ? 'quota-group-window-bar' : 'quota-window-bar'}
      data-severity={severity.tier}
      className={cn('flex min-w-0 flex-col', compact ? 'gap-1' : 'gap-1.5')}
    >
      {/* 上行：周期名 + 节奏微点 ↔ 剩余百分比（永不折行） */}
      <div className="flex min-w-0 items-baseline justify-between gap-2 tabular">
        <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap">
          <span
            className={cn(
              'truncate font-medium text-foreground',
              compact ? 'text-[12px]' : 'text-[12.5px]',
            )}
          >
            {label}
          </span>
          {!compact ? (
            <span
              data-slot="quota-pacing-badge"
              className={cn(
                'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10.5px] font-medium',
                statusToneText,
              )}
            >
              <span aria-hidden="true" className={cn('size-[5px] rounded-full', statusDotBg)} />
              <span>{statusText || pacing.label}</span>
            </span>
          ) : null}
        </span>

        <span
          className={cn(
            'inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap font-mono font-semibold select-text',
            severity.textClass,
          )}
        >
          <span
            className={cn(
              'font-sans font-normal text-muted-foreground',
              compact ? 'text-[10px]' : 'text-[10.5px]',
            )}
          >
            {t('usage.card.remaining')}
          </span>
          <span className={cn(compact ? 'text-[13px]' : 'text-[15.5px] tracking-tight')}>
            {formatRemainingPercent(used)}
          </span>
        </span>
      </div>

      {/* 中行：精密线性余量轨 + 窗口时间流逝预期刻度线 */}
      <div
        className={cn(
          'relative w-full rounded-full bg-foreground/[0.08] dark:bg-foreground/[0.09]',
          compact ? 'h-[5.5px]' : 'h-[7px]',
        )}
        title={
          expectedRem !== null
            ? t('usage.card.barTitleWithExpected', {
                remaining: formatRemainingPercent(used),
                used: formatUsagePercent(used),
              })
            : t('usage.card.barTitleSimple', {
                remaining: formatRemainingPercent(used),
                used: formatUsagePercent(used),
              })
        }
      >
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

      {/* 下行：重置倒计时 ↔ 仅在偏快/告警时显现紧凑状态（平稳时释放空间免截断倒计时） */}
      <div className="flex min-w-0 items-center justify-between gap-2 text-[10.5px] text-muted-foreground tabular">
        <span className="min-w-0 truncate whitespace-nowrap">{resetText}</span>
        {compact ? (
          statusText || win.pacing === 'fast' ? (
            <span
              data-slot="quota-pacing-badge"
              className={cn('shrink-0 whitespace-nowrap font-medium', statusToneText)}
            >
              {statusText || t('usage.card.pacingFast')}
            </span>
          ) : null
        ) : (
          <span className="shrink-0 whitespace-nowrap">
            {t('usage.card.usedPercent', { used: formatUsagePercent(used) })}
          </span>
        )}
      </div>
    </div>
  );
};

// ==============================
// 导出实时订阅额度卡片组件
// ==============================

/**
 * `[Renderer]` 支持实时上游配额的智能体订阅剩余额度卡片（全员统一精密线性轨道）。
 */
export const QuotaRingCard: React.FC<QuotaRingCardProps> = ({
  snapshot,
  activeRange,
  selected,
  showAccountBadge = false,
  nowMs = Date.now(),
  spanFullOnTwo = false,
  onSelect,
  onManageAuth,
}) => {
  const { t } = useAppTranslation('market');
  const scopeKey = accountScopeKey(snapshot.providerId, snapshot.accountId);
  const windowGroups = React.useMemo(
    () => groupQuotaWindows(snapshot.windows),
    [snapshot.windows],
  );
  const useGroupedLayout =
    windowGroups.length > 1 || snapshot.windows.length > 2;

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
      onSelect(scopeKey);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-slot="quota-ring-card"
      data-provider-id={snapshot.providerId}
      data-account-id={snapshot.accountId || 'default'}
      data-selected={selected ? 'true' : 'false'}
      onClick={() => onSelect(scopeKey)}
      onKeyDown={handleCardKeyDown}
      className={cn(
        'group flex flex-col justify-between rounded-xl border bg-card px-4.5 pt-4 pb-3.5 text-left transition-[border-color,box-shadow,transform] duration-150 ease-out cursor-pointer select-none',
        spanFullOnTwo && '@[580px]/usage:@max-[860px]/usage:col-span-2',
        selected
          ? 'border-primary/65 shadow-sm ring-1 ring-primary/20'
          : 'border-border/75 shadow-2xs hover:-translate-y-px hover:border-border hover:shadow-xs',
      )}
    >
      <div className="flex flex-1 flex-col">
        {/* 卡片头部：品牌图标 + 名称 + 脱敏账号 + 套餐铭牌 */}
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <AiBrandIcon
              brand={snapshot.iconKey || snapshot.providerId}
              providerId={snapshot.providerId}
              harnessKind={snapshot.harnessKind}
              size={18}
              framed
              fallbackName={snapshot.displayName}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="truncate text-[13.5px] font-medium leading-tight text-foreground">
                  {snapshot.displayName || snapshot.providerId}
                </div>
                {showAccountBadge && snapshot.accountLabel ? (
                  <span
                    data-slot="quota-card-account-badge"
                    className="shrink-0 max-w-[120px] truncate rounded-sm border border-primary/25 bg-primary/8 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                  >
                    {snapshot.accountLabel}
                  </span>
                ) : null}
              </div>
              {snapshot.maskedAccount ? (
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground select-text">
                  {snapshot.maskedAccount}
                </div>
              ) : null}
            </div>
          </div>

          {snapshot.planLabel ? (
            <span className="shrink-0 whitespace-nowrap rounded-sm bg-secondary/75 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
              {snapshot.planLabel}
            </span>
          ) : null}
        </div>

        {/* 异常或降级横幅（无边框柔和提示面） */}
        {isAuthExpired ? (
          <div
            data-slot="quota-card-status-auth-expired"
            className="mt-3 flex items-center justify-between gap-2 rounded-md bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <KeyRound className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{t('usage.card.authExpiredNotice')}</span>
            </span>
            {onManageAuth ? (
              <button
                type="button"
                data-slot="quota-card-relogin-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  onManageAuth(snapshot.providerId);
                }}
                className="shrink-0 whitespace-nowrap rounded-sm bg-card px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast hover:bg-accent cursor-pointer"
              >
                {t('usage.card.goToLogin')}
              </button>
            ) : null}
          </div>
        ) : isRateLimited ? (
          <div
            data-slot="quota-card-status-rate-limited"
            className="mt-3 flex items-start gap-1.5 rounded-md bg-[var(--verdor-amber)]/11 px-2.5 py-1.5 text-[11px] text-[var(--verdor-amber)]"
          >
            <Clock className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="leading-snug">
              {buildRateLimitNotice(snapshot.cooldownUntilUnixMs, nowMs)}
            </span>
          </div>
        ) : isStale ? (
          <div
            data-slot="quota-card-status-stale"
            className="mt-3 flex items-center gap-1.5 rounded-md bg-secondary/65 px-2.5 py-1.5 text-[11px] text-muted-foreground"
          >
            <Clock className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">{t('usage.card.staleNotice')}</span>
          </div>
        ) : isUnavailable && snapshot.windows.length === 0 ? (
          <div
            data-slot="quota-card-status-unavailable"
            className="mt-3 flex items-center gap-1.5 rounded-md bg-secondary/65 px-2.5 py-2 text-[11px] text-muted-foreground"
          >
            <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="leading-snug">{t('usage.card.unavailableNotice')}</span>
          </div>
        ) : null}

        {/* 卡片中部：全员统一的精密线性余量轨（零圆弧/横条分裂、零白卡套灰块） */}
        {useGroupedLayout && windowGroups.length > 0 ? (
          <div
            data-slot="quota-grouped-bars"
            className={cn(
              'mt-3.5 flex flex-1 flex-col gap-3',
              spanFullOnTwo &&
                '@[580px]/usage:@max-[860px]/usage:grid @[580px]/usage:@max-[860px]/usage:grid-cols-2 @[580px]/usage:@max-[860px]/usage:gap-4',
            )}
          >
            {windowGroups.map((group) => (
              <div
                key={group.groupId || group.groupName || 'account'}
                data-slot="quota-group-section"
                className="flex min-w-0 flex-col gap-1.5"
              >
                {group.groupName ? (
                  <div className="truncate text-[11px] font-medium text-muted-foreground">
                    {group.groupName}
                  </div>
                ) : null}
                <div
                  className={cn(
                    'grid gap-x-3 gap-y-2',
                    group.windows.length === 2 ? 'grid-cols-2' : 'grid-cols-1',
                  )}
                >
                  {group.windows.map((win) => (
                    <PrecisionQuotaRow
                      key={`${group.groupId}:${win.windowId}:${win.label}`}
                      win={win}
                      nowMs={nowMs}
                      compact
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : snapshot.windows.length > 0 ? (
          <div
            data-slot="quota-primary-bars"
            className="mt-4 flex flex-1 flex-col justify-center gap-3.5"
          >
            {snapshot.windows.map((win) => (
              <PrecisionQuotaRow
                key={win.windowId || win.label}
                win={win}
                nowMs={nowMs}
                compact={false}
              />
            ))}
          </div>
        ) : !isAuthExpired && !isUnavailable ? (
          <div className="mt-4 flex flex-1 items-center justify-center rounded-lg bg-secondary/45 px-3 py-5 text-center text-[12px] text-muted-foreground">
            {t('usage.card.emptyWindowsHint')}
          </div>
        ) : null}
      </div>

      {/* 卡片脚部：轻盈无分割线自然收口（永不折行） */}
      <div className="mt-4 flex items-center justify-between gap-2.5 text-[11px] text-muted-foreground tabular">
        <span className="min-w-0 truncate whitespace-nowrap">
          {formatUsageRangeLabel(activeRange)}{' '}
          <strong className="font-mono font-medium text-foreground">
            {formatUsageTokens(localTokens)}
          </strong>
          {localCost !== '—' ? (
            <span className="font-mono"> · {localCost}</span>
          ) : null}
        </span>
        <span className="shrink-0 whitespace-nowrap">{freshness}</span>
      </div>
    </div>
  );
};
QuotaRingCard.displayName = 'QuotaRingCard';

// ==============================
// 导出按量计费与本地记录轻卡组件
// ==============================

/**
 * `[Renderer]` 无上游订阅限额接口的已登录助手轻卡（按量计费 / 仅本地记录，绝不绘制伪造配额环）。
 */
export const CompactLocalUsageCard: React.FC<CompactLocalUsageCardProps> = ({
  snapshot,
  activeRange,
  selected,
  showAccountBadge = false,
  onSelect,
}) => {
  const { t } = useAppTranslation('market');
  const scopeKey = accountScopeKey(snapshot.providerId, snapshot.accountId);
  const isPayg = snapshot.supportKind === 'pay_as_you_go';
  const badgeText = isPayg ? t('usage.card.paygBadge') : t('usage.card.localBadge');
  const subtitle = isPayg ? t('usage.card.paygSubtitle') : t('usage.card.localSubtitle');
  const totalTokens = sumUsageTokens(snapshot.rangeLocalUsage);
  const costText = formatUsageUsd(snapshot.rangeLocalUsage.costUsd);

  return (
    <button
      type="button"
      data-slot="compact-local-usage-card"
      data-provider-id={snapshot.providerId}
      data-account-id={snapshot.accountId || 'default'}
      data-support-kind={snapshot.supportKind}
      data-selected={selected ? 'true' : 'false'}
      onClick={() => onSelect(scopeKey)}
      className={cn(
        'flex w-full items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-150 ease-out cursor-pointer select-none',
        selected
          ? 'border-primary/55 bg-card shadow-2xs'
          : 'border-transparent bg-secondary/50 hover:bg-accent/70',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <AiBrandIcon
          brand={snapshot.iconKey || snapshot.providerId}
          providerId={snapshot.providerId}
          harnessKind={snapshot.harnessKind}
          size={17}
          framed
          fallbackName={snapshot.displayName}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {snapshot.displayName || snapshot.providerId}
            </span>
            {showAccountBadge && snapshot.accountLabel ? (
              <span
                data-slot="quota-card-account-badge"
                className="shrink-0 max-w-[110px] truncate rounded-sm border border-primary/25 bg-primary/8 px-1.5 py-0.5 text-[10px] font-medium text-primary"
              >
                {snapshot.accountLabel}
              </span>
            ) : null}
            <span className="shrink-0 whitespace-nowrap rounded-sm bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {badgeText}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{subtitle}</div>
        </div>
      </div>

      <div className="shrink-0 text-right tabular">
        <div className="whitespace-nowrap font-mono text-[12px] font-medium text-foreground">
          {formatUsageTokens(totalTokens)} Token
          {costText !== '—' ? (
            <span className="ml-1.5 font-normal text-muted-foreground">{costText}</span>
          ) : null}
        </div>
        <div className="mt-0.5 whitespace-nowrap text-[10.5px] text-muted-foreground">
          {t('usage.card.compactStats', {
            range: formatUsageRangeLabel(activeRange),
            sessions: snapshot.rangeSessionCount,
            turns: snapshot.rangeTurnCount,
          })}
        </div>
      </div>
    </button>
  );
};
CompactLocalUsageCard.displayName = 'CompactLocalUsageCard';

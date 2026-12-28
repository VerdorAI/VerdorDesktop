/**
 * `[Renderer]` 幽篁「用量总览」第二章：无框垂直对齐「订阅余量一览」横表行与按量/本地轻胶囊（`design/0056` V4、`design/0066`、`spec/0008`）。
 *
 * @remarks
 * - 彻底告别旧版参差不齐的 2×3 边框卡片墙，改为无外框、零逐行分割线、悬停柔底显现的对齐横表行；
 * - 主窗口与次窗口余量轨严格对齐同一垂直基准轴，带理想时间进度参考竖刻线；多模型组或多于 2 窗时原位完整展示全部窗口（零截断）；
 * - 按量计费与仅本地记录类助手由 {@link CompactLocalUsageCard} 轻胶囊承载，绝不绘制伪造配额环或假限额。
 */

import * as React from 'react';
import { AlertCircle, ChevronRight, Clock, KeyRound } from 'lucide-react';
import {
  accountScopeKey,
  type ProviderQuotaSnapshotDto,
  type QuotaWindowDto,
  type UsageTimeRangeKey,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { UsageDeviceRef } from '@/stores/usage.store';
import {
  buildRateLimitNotice,
  computeRemainingPercent,
  computeWindowExpectedRemainingPercent,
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

/** {@link QuotaRingCard} 组件输入属性。 */
export interface QuotaRingCardProps {
  /** 单条智能体或受管账号的实时订阅配额快照。 */
  readonly snapshot: ProviderQuotaSnapshotDto;
  /** 当前选中的统计时间范围键。 */
  readonly activeRange: UsageTimeRangeKey;
  /** 当前行是否处于详情抽屉选中高亮态。 */
  readonly selected: boolean;
  /** 当同引擎存在多个账号或当前为非默认受管账号时显式展示账号别名徽章（`design/0068`）。 */
  readonly showAccountBadge?: boolean;
  /** 「全部设备」多机聚合模式下是否展示所属设备或共用设备色标。 */
  readonly showDeviceOwnership?: boolean;
  /** 单设备归属元信息（未合并时展示单设备语义色点与别名）。 */
  readonly ownerDevice?: UsageDeviceRef;
  /** 经 `accountIdentityHash` 精确去重合并多台设备时的共用设备清单。 */
  readonly sharedDevices?: readonly UsageDeviceRef[];
  /** 可选外部注入当前时间戳（毫秒），用于统一驱动窗口倒计时与节奏刻线。 */
  readonly nowMs?: number;
  /** 兼容历史属性（无框单列横表模式下无需跨列补空）。 */
  readonly spanFullOnTwo?: boolean;
  /** 点击行打开右侧智能体详情抽屉的回调。 */
  readonly onSelect: (providerScopeKey: string, ownerNodeId?: string) => void;
  /** 可选点击重新认证入口的回调。 */
  readonly onManageAuth?: (providerId: string) => void;
}

/** {@link CompactLocalUsageCard} 组件输入属性。 */
export interface CompactLocalUsageCardProps {
  /** 按量计费或仅本地记录类智能体的用量快照。 */
  readonly snapshot: ProviderQuotaSnapshotDto;
  /** 当前选中的统计时间范围键。 */
  readonly activeRange: UsageTimeRangeKey;
  /** 当前胶囊是否处于选中高亮态。 */
  readonly selected: boolean;
  /** 是否展示受管账号别名徽章（`design/0068`）。 */
  readonly showAccountBadge?: boolean;
  /** 多机聚合视图下是否展示所属或共用设备徽标。 */
  readonly showDeviceOwnership?: boolean;
  /** 单设备归属元信息。 */
  readonly ownerDevice?: UsageDeviceRef;
  /** 跨设备共享同一账号时的共用设备列表。 */
  readonly sharedDevices?: readonly UsageDeviceRef[];
  /** 点击轻胶囊选中查看详情的回调。 */
  readonly onSelect: (providerScopeKey: string, ownerNodeId?: string) => void;
}

// ==============================
// 私有精密线性余量轨子组件
// ==============================

interface PrecisionQuotaGaugeProps {
  readonly win: QuotaWindowDto;
  readonly nowMs: number;
  readonly compact?: boolean;
}

const PrecisionQuotaGauge: React.FC<PrecisionQuotaGaugeProps> = ({
  win,
  nowMs,
  compact = false,
}) => {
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
        : 'text-muted-foreground';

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
      className="flex min-w-0 flex-col gap-1.5"
    >
      {/* 上行：周期名 + 节奏微点 ↔ 剩余百分比（单行不折行） */}
      <div className="flex min-w-0 items-baseline justify-between gap-2 tabular">
        <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap">
          <span className="truncate text-[12px] font-medium text-foreground">{label}</span>
          <span
            data-slot="quota-pacing-badge"
            className={cn(
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10.5px]',
              statusToneText,
            )}
          >
            <span aria-hidden="true" className={cn('size-[5px] rounded-full', statusDotBg)} />
            <span>{statusText || pacing.label}</span>
          </span>
        </span>

        <span
          className={cn(
            'inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap font-mono text-[13px] font-semibold select-text',
            severity.textClass,
          )}
        >
          <span className="font-sans text-[10.5px] font-normal text-muted-foreground">
            {t('usage.card.remaining')}
          </span>
          <span>{formatRemainingPercent(used)}</span>
        </span>
      </div>

      {/* 中行：6px 精密线性余量轨 + 理想时间进度竖刻线 */}
      <div
        className="relative h-[6px] w-full rounded-full bg-foreground/[0.085]"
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
            className="pointer-events-none absolute -top-[2.5px] -bottom-[2.5px] w-[1.5px] rounded-[1px] bg-foreground/45"
            style={{ left: `${expectedRem}%` }}
          />
        ) : null}
      </div>

      {/* 下行：重置倒计时 ↔ 已用百分比 */}
      <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground tabular">
        <span className="truncate">{resetText}</span>
        <span className="shrink-0 whitespace-nowrap">
          {t('usage.card.usedPercent', { used: formatUsagePercent(used) })}
        </span>
      </div>
    </div>
  );
};

// ==============================
// 导出无框订阅余量横表行与按量轻胶囊
// ==============================

/**
 * `[Renderer]` 无框对齐「订阅余量一览」单行条目（点击进入该智能体完整详单页）。
 */
export const QuotaRingCard: React.FC<QuotaRingCardProps> = ({
  snapshot,
  activeRange,
  selected,
  showAccountBadge = false,
  showDeviceOwnership = false,
  ownerDevice,
  sharedDevices,
  nowMs = Date.now(),
  onSelect,
  onManageAuth,
}) => {
  const { t } = useAppTranslation('market');
  const scopeKey = accountScopeKey(snapshot.providerId, snapshot.accountId);
  const displayName = snapshot.displayName || snapshot.providerId;
  const accountLabel = snapshot.accountLabel || '';
  const shouldShowAccountPill = Boolean(showAccountBadge && accountLabel);
  const groups = React.useMemo(() => groupQuotaWindows(snapshot.windows), [snapshot.windows]);
  const isMultiGroupOrExtra = groups.length > 1 || snapshot.windows.length > 2;

  const isAuthExpired = snapshot.fetchStatus === 'auth_expired';
  const isRateLimited = snapshot.fetchStatus === 'rate_limited';
  const isStale = snapshot.fetchStatus === 'stale';
  const isUnavailable = snapshot.fetchStatus === 'unavailable';

  const totalRangeTokens = sumUsageTokens(snapshot.rangeLocalUsage);
  const rangeCostText = formatUsageUsd(snapshot.rangeLocalUsage.costUsd);

  const subLineText = React.useMemo(() => {
    const parts: string[] = [];
    if (shouldShowAccountPill && snapshot.planLabel) {
      parts.push(snapshot.planLabel);
    }
    if (snapshot.maskedAccount) {
      parts.push(snapshot.maskedAccount);
    } else if (totalRangeTokens > 0) {
      parts.push(`${formatUsageRangeLabel(activeRange)} ${formatUsageTokens(totalRangeTokens)}`);
    }
    return parts.join(' · ');
  }, [
    activeRange,
    shouldShowAccountPill,
    snapshot.maskedAccount,
    snapshot.planLabel,
    totalRangeTokens,
  ]);

  const handleRowActivate = () => {
    onSelect(scopeKey, ownerDevice?.nodeId);
  };

  const hasSharedDevices = Boolean(showDeviceOwnership && sharedDevices && sharedDevices.length > 1);
  const hasSingleOwnerBadge = Boolean(showDeviceOwnership && !hasSharedDevices && ownerDevice);

  return (
    <div
      role="button"
      tabIndex={0}
      data-slot="quota-ring-card"
      data-provider-id={snapshot.providerId}
      data-provider-scope={scopeKey}
      aria-pressed={selected}
      onClick={handleRowActivate}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          handleRowActivate();
        }
      }}
      className={cn(
        'group -mx-3 cursor-pointer rounded-lg px-3 py-3.5 text-left transition-colors duration-150 ease-out select-none',
        selected ? 'bg-emphasis/10' : 'hover:bg-accent/45',
      )}
    >
      <div className="grid grid-cols-1 items-center gap-4 @[680px]/usage:grid-cols-[236px_minmax(0,1fr)_20px]">
        {/* 左列：智能体身份与套餐/账号（第一行绝不挤爆截断智能体名） */}
        <div className="flex min-w-0 items-center gap-2.5">
          <AiBrandIcon
            brand={snapshot.iconKey || snapshot.providerId}
            providerId={snapshot.providerId}
            harnessKind={snapshot.harnessKind}
            size={22}
            framed
            fallbackName={displayName}
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[13.5px] font-medium text-foreground">
                {displayName}
              </span>
              {shouldShowAccountPill ? (
                <span
                  data-slot="quota-account-badge"
                  className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                >
                  {accountLabel}
                </span>
              ) : snapshot.planLabel ? (
                <span className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {snapshot.planLabel}
                </span>
              ) : null}
            </div>
            {subLineText ? (
              <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground select-text">
                {subLineText}
              </div>
            ) : null}
            {hasSharedDevices && sharedDevices ? (
              <div
                data-slot="quota-shared-devices-badge"
                className="mt-1 inline-flex max-w-full items-center gap-1.5 text-[10.5px] text-muted-foreground"
              >
                <span aria-hidden="true" className="inline-flex shrink-0 items-center -space-x-1">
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
                <span className="truncate">
                  {t('usage.sharedByDevices', {
                    devices: sharedDevices.map((d) => d.alias).join('、'),
                  })}
                </span>
              </div>
            ) : hasSingleOwnerBadge && ownerDevice ? (
              <div
                data-slot="quota-owner-device-badge"
                className="mt-1 inline-flex max-w-full items-center gap-1.5 text-[10.5px] text-muted-foreground"
              >
                <span
                  aria-hidden="true"
                  className="size-[6px] shrink-0 rounded-full"
                  style={{
                    backgroundColor: resolveDeviceColorTone(
                      ownerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                    ).dotColor,
                  }}
                />
                <span className="truncate">{ownerDevice.alias}</span>
              </div>
            ) : null}
          </div>
        </div>

        {/* 中列：主/次窗口双列对齐余量轨，或多模型组全量余量轨 */}
        <div className="min-w-0">
          {isAuthExpired ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('usage.card.authExpiredNotice')}</span>
              </span>
              {onManageAuth ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onManageAuth(snapshot.providerId);
                  }}
                  className="shrink-0 cursor-pointer font-medium underline underline-offset-2"
                >
                  {t('usage.card.goToLogin')}
                </button>
              ) : null}
            </div>
          ) : snapshot.windows.length === 0 ? (
            <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
              {isRateLimited ? (
                <>
                  <Clock className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{buildRateLimitNotice(snapshot.cooldownUntilUnixMs, nowMs)}</span>
                </>
              ) : isUnavailable ? (
                <>
                  <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('usage.card.unavailableNotice')}</span>
                </>
              ) : isStale ? (
                <span>{t('usage.card.staleNotice')}</span>
              ) : (
                <span>{t('usage.card.emptyWindowsHint')}</span>
              )}
            </div>
          ) : isMultiGroupOrExtra ? (
            <div data-slot="quota-grouped-bars" className="space-y-3">
              {groups.map((grp) => (
                <div key={grp.groupId || grp.groupName || 'account'} className="space-y-1.5">
                  {grp.groupName ? (
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {grp.groupName}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 @[620px]/usage:grid-cols-2">
                    {grp.windows.map((win) => (
                      <PrecisionQuotaGauge
                        key={`${grp.groupId}:${win.windowId || win.label}`}
                        win={win}
                        nowMs={nowMs}
                        compact
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 @[620px]/usage:grid-cols-2">
              <PrecisionQuotaGauge win={snapshot.windows[0]} nowMs={nowMs} />
              {snapshot.windows[1] ? (
                <PrecisionQuotaGauge win={snapshot.windows[1]} nowMs={nowMs} />
              ) : (
                <div className="flex flex-col justify-center gap-0.5 text-[11.5px] text-muted-foreground tabular">
                  <span>
                    {formatUsageRangeLabel(activeRange)} · {formatUsageTokens(totalRangeTokens)} Token
                  </span>
                  {rangeCostText !== '—' ? (
                    <span className="font-mono">{rangeCostText}</span>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 右列：轻柔下钻箭头 */}
        <div
          aria-hidden="true"
          className="hidden justify-end text-muted-foreground/55 transition-[transform,color] duration-150 ease-out group-hover:translate-x-0.5 group-hover:text-foreground @[680px]/usage:flex"
        >
          <ChevronRight className="size-4" strokeWidth={1.8} />
        </div>
      </div>
    </div>
  );
};
QuotaRingCard.displayName = 'QuotaRingCard';

/**
 * `[Renderer]` 按量计费与本地记录助手无框轻胶囊（零伪造配额环，点击同样进入单智能体详单）。
 */
export const CompactLocalUsageCard: React.FC<CompactLocalUsageCardProps> = ({
  snapshot,
  activeRange,
  selected,
  showAccountBadge = false,
  showDeviceOwnership = false,
  ownerDevice,
  sharedDevices,
  onSelect,
}) => {
  const { t } = useAppTranslation('market');
  const scopeKey = accountScopeKey(snapshot.providerId, snapshot.accountId);
  const displayName = snapshot.displayName || snapshot.providerId;
  const isPayg = snapshot.supportKind === 'pay_as_you_go';
  const badgeText = isPayg ? t('usage.card.paygBadge') : t('usage.card.localBadge');
  const subtitle = isPayg ? t('usage.card.paygSubtitle') : t('usage.card.localSubtitle');
  const totalTokens = sumUsageTokens(snapshot.rangeLocalUsage);
  const costText = formatUsageUsd(snapshot.rangeLocalUsage.costUsd);
  const hasShared = Boolean(showDeviceOwnership && sharedDevices && sharedDevices.length > 1);
  const hasOwner = Boolean(showDeviceOwnership && !hasShared && ownerDevice);

  return (
    <button
      type="button"
      data-slot="compact-local-usage-card"
      data-provider-id={snapshot.providerId}
      data-provider-scope={scopeKey}
      aria-pressed={selected}
      title={`${subtitle} · ${t('usage.card.compactStats', {
        range: formatUsageRangeLabel(activeRange),
        sessions: snapshot.rangeSessionCount,
        turns: snapshot.rangeTurnCount,
      })}`}
      onClick={() => onSelect(scopeKey, ownerDevice?.nodeId)}
      className={cn(
        'inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-left transition-colors duration-150 ease-out select-none',
        selected ? 'bg-emphasis/12 text-foreground' : 'bg-secondary/45 hover:bg-accent',
      )}
    >
      <AiBrandIcon
        brand={snapshot.iconKey || snapshot.providerId}
        providerId={snapshot.providerId}
        harnessKind={snapshot.harnessKind}
        size={16}
        framed
        fallbackName={displayName}
      />
      <span className="text-[12.5px] font-medium text-foreground">{displayName}</span>
      {showAccountBadge && snapshot.accountLabel ? (
        <span className="rounded-sm bg-background/80 px-1 py-px text-[10px] text-muted-foreground">
          {snapshot.accountLabel}
        </span>
      ) : null}
      {hasShared && sharedDevices ? (
        <span
          data-slot="compact-shared-devices-dots"
          className="inline-flex shrink-0 items-center -space-x-1"
          title={t('usage.sharedByDevices', {
            devices: sharedDevices.map((d) => d.alias).join('、'),
          })}
        >
          {sharedDevices.slice(0, 3).map((dev) => (
            <span
              key={dev.nodeId}
              className="size-1.5 rounded-full ring-1 ring-background"
              style={{
                backgroundColor: resolveDeviceColorTone(
                  dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                ).dotColor,
              }}
            />
          ))}
        </span>
      ) : hasOwner && ownerDevice ? (
        <span
          data-slot="compact-owner-device-badge"
          className="inline-flex max-w-[90px] items-center gap-1 rounded-sm bg-background/80 px-1.5 py-px text-[10px] text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className="size-[5px] shrink-0 rounded-full"
            style={{
              backgroundColor: resolveDeviceColorTone(
                ownerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
              ).dotColor,
            }}
          />
          <span className="truncate">{ownerDevice.alias}</span>
        </span>
      ) : null}
      <span className="text-[11px] text-muted-foreground">{badgeText}</span>
      <span className="sr-only">{subtitle}</span>
      <span className="font-mono text-[11.5px] text-muted-foreground tabular">
        {formatUsageTokens(totalTokens)}
        {costText !== '—' ? ` · ${costText}` : ''}
      </span>
    </button>
  );
};
CompactLocalUsageCard.displayName = 'CompactLocalUsageCard';

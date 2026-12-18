/**
 * `[Renderer]` 幽篁「用量」右侧全高悬浮详情抽屉（`Usage RSide`，对应 `design/0056 §二.2.4`）。
 *
 * @remarks
 * - 展示单助手完整订阅配额窗口（主窗口 + 模型子桶 + 可选超额/余额）、模型四维 Token 拆分与 Top 5 高消耗对话；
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
import { cn } from '@/lib/utils';
import {
  buildRateLimitNotice,
  computeRemainingPercent,
  formatCooldownMinutes,
  formatDataSourceLabel,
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
  readonly onClose: () => void;
  readonly onRefreshProvider: (providerId: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onManageAuth: () => void;
}

// ==============================
// 私有金额与子区块渲染辅助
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
  if (u === 'usd') {
    return `$${usedValue.toFixed(2)} / $${limitValue.toFixed(2)}`;
  }
  if (u === 'requests') {
    return `${Math.round(usedValue)} / ${Math.round(limitValue)} 次请求`;
  }
  if (u === 'credits') {
    return `${usedValue.toFixed(1)} / ${limitValue.toFixed(1)} 积分`;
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
  onClose,
  onRefreshProvider,
  onOpenSession,
  onManageAuth,
}) => {
  const snapshot = detail?.snapshot ?? fallbackSnapshot;
  const displayName = snapshot?.displayName || providerId;
  const iconKey = snapshot?.iconKey || providerId;
  const planLabel = snapshot?.planLabel || '';
  const cooldownMins = snapshot ? formatCooldownMinutes(snapshot.cooldownUntilUnixMs, nowMs) : 0;
  const isCoolingDown = cooldownMins > 0;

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

  return (
    <div
      data-slot="usage-rside"
      data-provider-id={providerId}
      className="flex h-full min-h-0 flex-col bg-card text-foreground select-none"
    >
      {/* 顶栏：品牌图标 + 名称 + 套餐铭牌 + 关闭按钮 */}
      <header className="flex shrink-0 items-center justify-between gap-2.5 border-b border-border/80 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <AiBrandIcon
            brand={iconKey}
            providerId={providerId}
            harnessKind={snapshot?.harnessKind}
            size={20}
            framed
            fallbackName={displayName}
          />
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-[14px] font-medium text-foreground">{displayName}</h2>
            {planLabel ? (
              <span className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
                {planLabel}
              </span>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          data-slot="usage-rside-close-btn"
          aria-label="关闭助手用量详情"
          onClick={onClose}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </header>

      {/* 主体滚动区 */}
      <div className="contain-panel min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {/* 区块 1：账号与全部实时额度窗口 */}
        <section data-slot="usage-rside-quota-section" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-medium text-muted-foreground">账号与订阅额度</h3>
            {snapshot?.fetchedAtUnixMs ? (
              <span className="text-[11px] text-muted-foreground tabular">
                {formatFreshness(snapshot.fetchedAtUnixMs, nowMs)}
              </span>
            ) : null}
          </div>

          {snapshot ? (
            <div className="rounded-lg bg-secondary/45 px-3 py-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground select-text">
                  {snapshot.maskedAccount || displayName}
                </span>
                {snapshot.planLabel ? (
                  <span className="shrink-0 text-[11.5px] text-muted-foreground">
                    {snapshot.planLabel}
                  </span>
                ) : null}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {formatDataSourceLabel(snapshot.dataSource)}
              </div>
            </div>
          ) : null}

          {/* 三段式降级/异常反馈（说明 + 恢复动作 + 默认折叠「技术详情」） */}
          {snapshot && isDegraded ? (
            <div
              data-slot="usage-rside-degraded-notice"
              data-fetch-status={fetchStatus}
              className={cn(
                'rounded-lg border px-3 py-2.5 text-[12px]',
                isAuthExpired
                  ? 'border-destructive/30 bg-destructive/8 text-destructive'
                  : isRateLimited
                    ? 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)]'
                    : 'border-border bg-secondary/55 text-muted-foreground',
              )}
            >
              <div className="flex items-start gap-2">
                {isAuthExpired ? (
                  <KeyRound className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                ) : isRateLimited ? (
                  <Clock className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="leading-snug">
                    {isAuthExpired
                      ? '登录状态已失效，请重新登录后查看额度'
                      : isRateLimited
                        ? buildRateLimitNotice(snapshot.cooldownUntilUnixMs, nowMs)
                        : snapshot.statusMessage || '暂时无法获取最新实时额度，已保留上次同步记录'}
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
                        前往登录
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
                          ? '刷新中…'
                          : isCoolingDown
                            ? `${cooldownMins} 分钟后可重试`
                            : '重试'}
                      </Button>
                    )}
                  </div>

                  {snapshot.diagnosticCode ? (
                    <details
                      data-slot="usage-rside-diagnostic-details"
                      className="pt-0.5 text-[11px] text-muted-foreground"
                    >
                      <summary className="cursor-pointer font-medium hover:text-foreground">
                        技术详情
                      </summary>
                      <div className="mt-1.5 rounded-sm bg-card/80 px-2 py-1.5 font-mono text-[11px] text-foreground select-text">
                        诊断码：{snapshot.diagnosticCode}
                      </div>
                    </details>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* 全部实时额度窗口明细（按模型组展开，并列剩余、已用与绝对重置时间） */}
          {isLivePlan && snapshot && snapshot.windows.length > 0 ? (
            <div data-slot="usage-rside-windows-list" className="space-y-3">
              {snapshot.windowsComplete === false ? (
                <div
                  data-slot="usage-rside-partial-hint"
                  className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
                >
                  部分额度暂不可用，以下仅展示已核实窗口。
                </div>
              ) : null}
              {groupQuotaWindows(snapshot.windows).map((group) => (
                <div
                  key={group.groupId || group.groupName || 'account'}
                  data-slot="usage-rside-window-group"
                  className="space-y-2"
                >
                  {group.groupName ? (
                    <div className="text-[11.5px] font-medium text-muted-foreground">
                      {group.groupName}
                    </div>
                  ) : null}
                  {group.windows.map((win) => {
                    const used = Math.max(
                      0,
                      Math.min(100, Number.isFinite(win.usedPercent) ? win.usedPercent : 0),
                    );
                    const rem = computeRemainingPercent(used);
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

                    return (
                      <div
                        key={`${group.groupId}:${win.windowId || label}`}
                        data-slot="usage-rside-window-item"
                        className="rounded-lg border border-border/80 bg-card px-3 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {label}
                            </span>
                            <span
                              className={cn(
                                'shrink-0 rounded-sm px-1.5 py-0.5 text-[10px] font-medium leading-none',
                                pacing.badgeClass,
                              )}
                            >
                              {statusText || pacing.label}
                            </span>
                          </div>
                          <span
                            className={cn(
                              'shrink-0 font-mono text-[12.5px] font-semibold tabular select-text',
                              severity.textClass,
                            )}
                          >
                            剩余 {formatRemainingPercent(used)}
                          </span>
                        </div>

                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                          <div
                            className={cn('h-full rounded-full', severity.barClass)}
                            style={{ width: `${rem}%` }}
                          />
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground tabular">
                          <span>
                            已用 {formatUsagePercent(used)} · {resetCountdown}
                            {resetAbs ? `（${resetAbs}）` : ''}
                          </span>
                          {rawDetail ? (
                            <span className="font-mono select-text">{rawDetail}</span>
                          ) : null}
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
              className="rounded-lg bg-secondary/45 px-3 py-2.5 text-[12px] text-muted-foreground"
            >
              {isPayg
                ? '该助手按量计费，无周期限额'
                : '暂未开放实时额度，仅统计本地消耗'}
            </div>
          ) : null}

          {/* 可选套餐外超额消费或积分余额 */}
          {snapshot?.extraUsage ? (
            <div
              data-slot="usage-rside-extra-usage"
              className="rounded-lg border border-border/80 bg-secondary/35 px-3 py-2.5 text-[12px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">套餐外用量与余额</span>
                <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-secondary-foreground">
                  {snapshot.extraUsage.enabled ? '已开启' : '未开启'}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground tabular">
                {snapshot.extraUsage.limitAmount > 0 ? (
                  <span className="font-mono select-text">
                    已用 {formatCurrencyAmount(snapshot.extraUsage.usedAmount, snapshot.extraUsage.currency)} /{' '}
                    {formatCurrencyAmount(snapshot.extraUsage.limitAmount, snapshot.extraUsage.currency)}
                  </span>
                ) : snapshot.extraUsage.usedAmount > 0 ? (
                  <span className="font-mono select-text">
                    已用 {formatCurrencyAmount(snapshot.extraUsage.usedAmount, snapshot.extraUsage.currency)}
                  </span>
                ) : (
                  <span>暂无超额消费</span>
                )}
                {snapshot.extraUsage.remainingCredits > 0 ? (
                  <span className="font-mono text-foreground select-text">
                    可用余额 {formatCurrencyAmount(snapshot.extraUsage.remainingCredits, snapshot.extraUsage.currency)}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>

        {/* 区块 2：该智能体的模型明细 */}
        <section data-slot="usage-rside-models-section" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-medium text-muted-foreground">
              模型消耗明细（{formatUsageRangeLabel(activeRange)}）
            </h3>
            {loading ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : null}
          </div>

          {error ? (
            <div className="rounded-lg border border-destructive/25 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
              未能载入该助手明细，请稍后重试
            </div>
          ) : models.length === 0 ? (
            <div className="rounded-lg bg-secondary/45 px-3 py-3 text-center text-[12px] text-muted-foreground">
              {loading ? '正在载入模型明细…' : '所选时间范围内暂无本地模型消耗'}
            </div>
          ) : (
            <div className="space-y-2">
              {models.map((row) => {
                const total = sumUsageTokens(row.usage);
                const costText = formatUsageUsd(row.usage.costUsd);
                return (
                  <div
                    key={`${row.providerId}:${row.modelId}`}
                    data-slot="usage-rside-model-item"
                    className="rounded-lg border border-border/75 bg-card px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[12px] font-medium text-foreground select-text">
                        {row.modelId || '未命名模型'}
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

                    <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular">
                      <span>输入 {formatUsageTokens(row.usage.inputTokens)}</span>
                      <span>输出 {formatUsageTokens(row.usage.outputTokens)}</span>
                      <span>缓存读取 {formatUsageTokens(row.usage.cacheReadTokens)}</span>
                      <span>思考 {formatUsageTokens(row.usage.thoughtTokens)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 区块 3：近期高消耗对话（Top 5） */}
        <section data-slot="usage-rside-sessions-section" className="space-y-2.5">
          <h3 className="text-[12px] font-medium text-muted-foreground">
            近期高消耗对话（前 5）
          </h3>

          {topSessions.length === 0 ? (
            <div className="rounded-lg bg-secondary/45 px-3 py-3 text-center text-[12px] text-muted-foreground">
              {loading ? '正在载入高消耗对话…' : '所选时间范围内暂无对话记录'}
            </div>
          ) : (
            <div className="space-y-1.5">
              {topSessions.map((sess) => {
                const total = sumUsageTokens(sess.usage);
                const updatedLabel = formatSessionUpdatedLabel(sess.updatedUnixMs, nowMs);
                return (
                  <button
                    key={sess.sessionId}
                    type="button"
                    data-slot="usage-rside-session-row"
                    onClick={() => onOpenSession(sess.sessionId)}
                    className="group flex w-full items-start justify-between gap-2.5 rounded-lg border border-border/75 bg-card px-3 py-2.5 text-left tx-fast hover:border-primary/40 hover:bg-accent/40 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-[12.5px] font-medium text-foreground">
                        <span className="truncate">{sess.title || '未命名对话'}</span>
                        <ArrowUpRight
                          className="size-3 shrink-0 text-muted-foreground opacity-70 group-hover:text-primary"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-secondary-foreground">
                          {sess.projectName || '自由对话'}
                        </span>
                        {sess.modelId ? (
                          <span className="truncate font-mono text-[10.5px]">{sess.modelId}</span>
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
      </div>

      {/* 固定底栏：单助手冷却受控刷新 + 管理登录与配置 */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/80 px-4 py-3">
        <Button
          type="button"
          size="sm"
          data-slot="usage-rside-refresh-btn"
          disabled={refreshing || isCoolingDown || !isLivePlan}
          onClick={() => onRefreshProvider(providerId)}
          title={
            !isLivePlan
              ? '该助手暂不提供实时订阅额度刷新'
              : isCoolingDown
                ? `冷却中，${cooldownMins} 分钟后可再次刷新`
                : '刷新此助手额度'
          }
        >
          <RefreshCw
            className={cn('size-3.5', refreshing && 'animate-spin')}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span>
            {refreshing
              ? '刷新中…'
              : isCoolingDown
                ? `${cooldownMins} 分钟后可刷新`
                : '刷新此助手额度'}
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
          <span>管理登录与配置</span>
        </Button>
      </footer>
    </div>
  );
};
UsageRSide.displayName = 'UsageRSide';

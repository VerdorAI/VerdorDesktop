/**
 * `[Renderer]` 对话输入舱右下角统一「上下文 + 当前模型套餐限额」合并浮卡主体。
 *
 * @remarks
 * - 采用上下双域分段视觉设计：上半区呈现上下文占用多色分段条、本会话与上次请求用量、
 *   可展开模型明细及 `/compact` 压缩（含未识别上限原地匹配闭环）；下半区仅呈现当前模型
 *   对应的套餐限额池（以液态进度填充感双列卡片展示，支持「剩余 / 已用」即时切换）；
 * - 100% 语义 Token 与 CSS 渐变（严禁硬编码 Hex、严禁 `transition-all`、严禁引入 `echarts`），
 *   严格遵守 `spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Minimize2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type {
  ModelCatalogCandidate__Output,
  ProviderQuotaSnapshotDto,
  QuotaWindowDto,
} from '@shared/types/index';
import type { SessionUsageSummary } from '@/entities/timeline';
import { ModelBrandIcon } from '@/components/icons/index';
import { InlineContextWindowEditor } from '@/features/settings/components/InlineContextWindowEditor';
import { ModelCatalogMatchPopover } from '@/features/settings/components/ModelCatalogMatchPopover';
import {
  buildRateLimitNotice,
  computeRemainingPercent,
  formatCooldownRemaining,
  formatFreshness,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  formatResetDisplay,
  formatUsagePercent,
  getQuotaSeverityMeta,
  type ApplicableQuotaWindowSelection,
  type RepresentativeQuotaSummary,
} from '@/features/usage/usageHelpers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveContextUsageSeverity } from '@/lib/contextUsageSeverity';
import { formatNumberIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { formatContextBadgeText, type ResolvedModelDisplayMeta } from './providerCatalog';
import type { ContextWindowUsageInfo } from './SessionContextStrip';

// ==============================
// 导出属性契约与内部格式化辅助
// ==============================

/** 多账号缓存条目（用于低余量一键切号及浮卡内只读展示）。 */
export interface OtherCachedAccountQuotaItem {
  readonly accountId: string;
  readonly label: string;
  readonly authState: string;
  readonly scopeKey: string;
  readonly remainingPercent: number | null;
  readonly refreshing: boolean;
  readonly cooldownRemainingMs: number;
}

/** {@link SessionUsageContextCard} 组件输入属性。 */
export interface SessionUsageContextCardProps {
  /** 是否展示上半区上下文窗口信息。 */
  readonly showContext: boolean;
  /** 是否展示下半区当前模型套餐限额信息。 */
  readonly showQuota: boolean;
  /** 当前有效上下文窗口占用信息。 */
  readonly effectiveContextUsage: ContextWindowUsageInfo | null;
  /** 本会话累计 Token 用量（可选）。 */
  readonly sessionUsage: SessionUsageSummary | null;
  /** 上次请求 Token 用量（可选）。 */
  readonly latestTurnUsage: SessionUsageSummary | null;
  /** 是否未识别上下文上限。 */
  readonly isCtxUnmatched: boolean;
  /** 上下文占用百分比（0–100）。 */
  readonly ctxPct: number;
  /** 是否进入上下文告警阈值（>= 75%）。 */
  readonly ctxNearLimit: boolean;
  /** 当前引擎 ID（供品牌图标与设置跳转使用）。 */
  readonly effectiveProviderId: string;
  /** 当前模型 ID。 */
  readonly effectiveModelId: string;
  /** 当前已解析模型元信息。 */
  readonly resolvedModelMeta: ResolvedModelDisplayMeta | null;
  /** 绑定目录用标准模型 ID。 */
  readonly bindingModelId: string;
  /** 绑定目录用作用域 providerId。 */
  readonly bindingScopeProviderId: string;
  /** 是否正在保存模型规格绑定。 */
  readonly savingBinding: boolean;
  /** 绑定错误信息。 */
  readonly bindingError: string | null;
  /** 是否展开行内手填上下文上限编辑器。 */
  readonly manualFillOpen: boolean;
  /** 切换行内手填编辑器显隐。 */
  readonly onSetManualFillOpen: (open: boolean) => void;
  /** 绑定标准目录候选回调。 */
  readonly onBindCatalogCandidate: (candidate: ModelCatalogCandidate__Output) => Promise<void>;
  /** 手动保存上下文上限回调。 */
  readonly onSaveManualContextWindow: (tokens: number) => Promise<void>;
  /** 打开引擎设置按钮文案与回调。 */
  readonly engineSettingsLabel: string;
  readonly onOpenEngineSettings: () => void;
  /** 执行 `/compact` 压缩回调与禁用态。 */
  readonly onCompactContext?: () => void;
  readonly compactDisabled?: boolean;
  /** 关闭外层浮卡回调。 */
  readonly onClose: () => void;

  /** 当前服务商配额快照。 */
  readonly providerSnapshot: ProviderQuotaSnapshotDto | null;
  /** 当前服务商展示名。 */
  readonly displayName: string;
  /** 当前账号展示名。 */
  readonly effectiveAccountLabel: string;
  /** 已启用账号总数（>=2 时在标题区附带账号名）。 */
  readonly enabledAccountCount: number;
  /** 当前模型的代表性额度摘要。 */
  readonly quotaSummary: RepresentativeQuotaSummary;
  /** 经当前模型精准过滤后的配额分组结果。 */
  readonly applicableQuota: ApplicableQuotaWindowSelection;
  /** 其他缓存账号余量列表。 */
  readonly otherCachedAccounts: readonly OtherCachedAccountQuotaItem[];
  /** 点击切换账号回调。 */
  readonly onSwitchAccount?: (account: { readonly accountId: string; readonly label: string }) => void;
  /** 刷新指定账号回调。 */
  readonly onRefreshAccount: (accountId: string) => void;
  /** 手动刷新当前账号状态与回调。 */
  readonly isRefreshingProvider: boolean;
  readonly isCoolingDown: boolean;
  readonly compactCooldownText: string;
  readonly fullCooldownText: string;
  readonly onManualRefreshQuota: () => void;
  /** 打开全部用量视图回调（可选）。 */
  readonly onOpenUsageForProvider?: () => void;
  /** 当前时间戳（用于计算重置倒计时与新鲜度）。 */
  readonly nowMs: number;
}

function formatCompactTokensLocal(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000_000) {
    return `${(tokens / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  }
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens >= 100_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(tokens >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(tokens));
}

function sumUsageRowTokens(usage: {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly thoughtTokens?: number;
} | null | undefined): number {
  if (!usage) return 0;
  return (
    Math.max(0, usage.inputTokens ?? 0) +
    Math.max(0, usage.outputTokens ?? 0) +
    Math.max(0, usage.cacheReadTokens ?? 0) +
    Math.max(0, usage.cacheWriteTokens ?? 0) +
    Math.max(0, usage.thoughtTokens ?? 0)
  );
}

function computeCacheHitPercent(inputTokens = 0, cacheReadTokens = 0): number | null {
  const denom = Math.max(0, inputTokens) + Math.max(0, cacheReadTokens);
  if (denom <= 0 || cacheReadTokens <= 0) return null;
  return Math.min(100, Math.round((cacheReadTokens / denom) * 100));
}

interface QuotaLiquidCardProps {
  readonly win: QuotaWindowDto;
  readonly displayMode: 'remaining' | 'used';
  readonly stale: boolean;
  readonly nowMs: number;
}

const QuotaLiquidCard: React.FC<QuotaLiquidCardProps> = ({
  win,
  displayMode,
  stale,
  nowMs,
}) => {
  const remPct = computeRemainingPercent(win.usedPercent);
  const usedPct = Math.max(0, Math.min(100, Number.isFinite(win.usedPercent) ? win.usedPercent : 0));
  const fillPct = displayMode === 'remaining' ? remPct : usedPct;
  const displayPctText =
    displayMode === 'remaining'
      ? formatRemainingPercent(win.usedPercent)
      : formatUsagePercent(usedPct);
  const sev = getQuotaSeverityMeta(win.usedPercent);

  const isCritical = !stale && sev.tier === 'critical';
  const isWarning = !stale && sev.tier === 'warning';

  const cardBorderClass = stale
    ? 'border-border/70 bg-muted/35'
    : isCritical
      ? 'border-destructive/35 bg-card/75'
      : isWarning
        ? 'border-[var(--verdor-amber)]/35 bg-card/75'
        : 'border-emphasis/28 bg-card/75';

  const liquidFillClass = stale
    ? 'bg-muted-foreground/15'
    : isCritical
      ? 'bg-gradient-to-r from-destructive/14 via-destructive/20 to-destructive/30'
      : isWarning
        ? 'bg-gradient-to-r from-[var(--verdor-amber)]/14 via-[var(--verdor-amber)]/20 to-[var(--verdor-amber)]/30'
        : 'bg-gradient-to-r from-primary/14 via-primary/18 to-primary/28';

  const edgeGlowClass = stale
    ? 'bg-muted-foreground/35'
    : isCritical
      ? 'bg-destructive/70'
      : isWarning
        ? 'bg-[var(--verdor-amber)]/75'
        : 'bg-primary/65';

  const percentTextClass = stale
    ? 'text-muted-foreground'
    : isCritical
      ? 'text-destructive'
      : isWarning
        ? 'text-[var(--verdor-amber)]'
        : 'text-foreground';

  const resetTextClass = stale
    ? 'text-muted-foreground/80'
    : isCritical
      ? 'text-destructive/80'
      : isWarning
        ? 'text-[var(--verdor-amber)]/85'
        : 'text-muted-foreground';

  return (
    <div
      data-slot="context-strip-quota-window"
      data-window-id={win.windowId}
      className={cn(
        'relative overflow-hidden rounded-xl border px-3 py-2.5',
        cardBorderClass,
      )}
    >
      {/* 液态进度填充层 + 液面竖向微光 */}
      {fillPct > 0 ? (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-200 ease-out',
            liquidFillClass,
          )}
          style={{ width: `${Math.max(4, Math.min(100, fillPct))}%` }}
        >
          {fillPct < 99 ? (
            <span
              className={cn(
                'absolute inset-y-0 right-0 w-[1.5px] opacity-85',
                edgeGlowClass,
              )}
            />
          ) : null}
        </div>
      ) : null}

      {/* 前景信息层 */}
      <div className="relative z-[1] space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 tabular">
          <span className="truncate text-[12px] font-medium text-foreground/90">
            {formatQuotaWindowLabel(win)}
          </span>
          <span
            className={cn(
              'shrink-0 font-mono text-[15px] font-semibold tracking-tight',
              percentTextClass,
            )}
          >
            {displayPctText}
          </span>
        </div>
        <div className={cn('flex items-center gap-1 text-[11px] tabular', resetTextClass)}>
          <RefreshCw className="size-2.5 shrink-0 opacity-75" strokeWidth={1.9} aria-hidden="true" />
          <span className="truncate">{formatResetDisplay(win.resetsAtUnixMs, nowMs)}</span>
        </div>
      </div>
    </div>
  );
};

// ==============================
// 导出统一合并浮卡主体组件
// ==============================

/**
 * `[Renderer]` 对话输入舱底栏弹出的上下文窗口占用、模型映射与剩余订阅额度统一浮卡组件（`design/0056`、`design/0066`、`design/0069`）。
 */
export const SessionUsageContextCard: React.FC<SessionUsageContextCardProps> = ({
  showContext,
  showQuota,
  effectiveContextUsage,
  sessionUsage,
  latestTurnUsage,
  isCtxUnmatched,
  ctxPct,
  ctxNearLimit,
  effectiveProviderId,
  effectiveModelId,
  resolvedModelMeta,
  bindingModelId,
  bindingScopeProviderId,
  savingBinding,
  bindingError,
  manualFillOpen,
  onSetManualFillOpen,
  onBindCatalogCandidate,
  onSaveManualContextWindow,
  engineSettingsLabel,
  onOpenEngineSettings,
  onCompactContext,
  compactDisabled = false,
  onClose,
  providerSnapshot,
  displayName,
  effectiveAccountLabel,
  enabledAccountCount,
  quotaSummary,
  applicableQuota,
  otherCachedAccounts,
  onSwitchAccount,
  onRefreshAccount,
  isRefreshingProvider,
  isCoolingDown,
  compactCooldownText,
  fullCooldownText,
  onManualRefreshQuota,
  onOpenUsageForProvider,
  nowMs,
}) => {
  const { t, locale } = useAppTranslation('composer');
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [quotaMode, setQuotaMode] = React.useState<'remaining' | 'used'>('remaining');
  const resolvedCtxSeverity = resolveContextUsageSeverity(ctxPct, isCtxUnmatched);
  const ctxSeverity =
    resolvedCtxSeverity === 'normal' && ctxNearLimit && !isCtxUnmatched
      ? 'warning'
      : resolvedCtxSeverity;

  const modelBadgeLabel =
    effectiveContextUsage?.modelDisplayName ||
    resolvedModelMeta?.displayName ||
    bindingModelId ||
    effectiveModelId ||
    '';

  // 多色分段上下文色带构成
  const ctxSegments = React.useMemo(() => {
    if (!effectiveContextUsage || isCtxUnmatched || ctxPct <= 0) return [];
    const cacheRead = Math.max(0, effectiveContextUsage.cacheReadTokens ?? 0);
    const input = Math.max(0, effectiveContextUsage.inputTokens ?? 0);
    const output = Math.max(0, effectiveContextUsage.outputTokens ?? 0);
    const thoughtAndWrite =
      Math.max(0, effectiveContextUsage.thoughtTokens ?? 0) +
      Math.max(0, effectiveContextUsage.cacheWriteTokens ?? 0);
    const total = cacheRead + input + output + thoughtAndWrite;
    if (total <= 0) return [];
    return [
      { key: 'cache', val: cacheRead, className: 'bg-[var(--verdor-lapis)]' },
      { key: 'input', val: input, className: 'bg-primary' },
      { key: 'output', val: output, className: 'bg-[var(--verdor-amber)]' },
      { key: 'thought', val: thoughtAndWrite, className: 'bg-[var(--verdor-plum)]' },
    ]
      .filter((s) => s.val > 0)
      .map((s) => ({
        key: s.key,
        className: s.className,
        pctOfUsed: (s.val / total) * 100,
      }));
  }, [ctxPct, effectiveContextUsage, isCtxUnmatched]);

  const sessionTotalTokens = sumUsageRowTokens(sessionUsage);
  const lastReqSource = latestTurnUsage ?? (effectiveContextUsage
    ? {
        inputTokens: effectiveContextUsage.inputTokens ?? 0,
        outputTokens: effectiveContextUsage.outputTokens ?? 0,
        cacheReadTokens: effectiveContextUsage.cacheReadTokens ?? 0,
        cacheWriteTokens: effectiveContextUsage.cacheWriteTokens ?? 0,
        thoughtTokens: effectiveContextUsage.thoughtTokens ?? 0,
      }
    : null);
  const lastReqTotalTokens = sumUsageRowTokens(lastReqSource);
  const hasUsageOverviewRows = sessionTotalTokens > 0 || lastReqTotalTokens > 0;

  const hasDetailBreakdown = Boolean(
    effectiveContextUsage &&
      (effectiveContextUsage.inputTokens !== undefined ||
        effectiveContextUsage.outputTokens !== undefined ||
        effectiveContextUsage.thoughtTokens !== undefined ||
        effectiveContextUsage.cacheReadTokens !== undefined ||
        resolvedModelMeta),
  );

  const staleSnapshot = Boolean(
    providerSnapshot &&
      (providerSnapshot.fetchStatus === 'stale' ||
        providerSnapshot.fetchStatus === 'rate_limited'),
  );
  const quotaDotClass =
    quotaSummary.kind === 'window'
      ? quotaSummary.severity.tier === 'critical'
        ? 'bg-destructive'
        : quotaSummary.severity.tier === 'warning' || quotaSummary.emphasized
          ? 'bg-[var(--verdor-amber)]'
          : 'bg-primary'
      : quotaSummary.kind === 'auth_expired'
        ? 'bg-destructive'
        : 'bg-muted-foreground/60';

  const planBadgeLabel = [
    providerSnapshot?.planLabel || '',
    enabledAccountCount >= 2 ? effectiveAccountLabel : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-0">
      {/* ==================== 1. 上半区：上下文窗口 ==================== */}
      {showContext && effectiveContextUsage ? (
        <div data-slot="context-strip-window-section" className="space-y-3">
          {/* 顶行：上下文标题 + 当前模型品牌胶囊 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-[13.5px] font-semibold tracking-tight text-foreground">
                {t('contextStrip.contextTitle')}
              </span>
              {effectiveContextUsage.compacted ? (
                <span
                  data-slot="context-strip-compacted-badge"
                  className="shrink-0 rounded-md bg-emphasis/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis"
                >
                  {t('contextStrip.compactedBadge').replace(/^·\s*/, '')}
                </span>
              ) : null}
            </div>
            {modelBadgeLabel ? (
              <span
                data-slot="context-strip-model-pill"
                title={modelBadgeLabel}
                className="inline-flex max-w-[195px] shrink-0 items-center gap-1.5 rounded-full border border-border/75 bg-muted/55 px-2.5 py-0.5 text-[11.5px] font-medium text-foreground/90"
              >
                <ModelBrandIcon
                  modelId={bindingModelId || effectiveModelId}
                  modelProvider={resolvedModelMeta?.providerId}
                  providerId={effectiveProviderId}
                  size={13}
                  className="shrink-0"
                />
                <span className="truncate">{modelBadgeLabel}</span>
              </span>
            ) : isCtxUnmatched ? (
              <span
                data-slot="context-strip-unmatched-badge"
                className="shrink-0 rounded-md bg-[var(--verdor-amber)]/14 px-1.5 py-0.5 text-[11px] font-medium text-[var(--verdor-amber)]"
              >
                {t('contextStrip.unmatchedBadge')}
              </span>
            ) : null}
          </div>

          {/* 进度条 + 百分比/Token 分数 + 详情展开开关 */}
          {isCtxUnmatched ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] tabular">
                <span data-slot="context-strip-unmatched-used" className="text-foreground/90">
                  {t('contextStrip.unmatchedUsed', {
                    used: formatNumberIntl(effectiveContextUsage.usedTokens, { locale }),
                  })}
                </span>
                <span
                  data-slot="context-strip-unmatched-badge"
                  className="shrink-0 rounded-md bg-[var(--verdor-amber)]/14 px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-[var(--verdor-amber)]"
                >
                  {t('contextStrip.unmatchedBadge')}
                </span>
              </div>
              <p
                data-slot="context-strip-unmatched-guide"
                className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11.5px] leading-snug text-muted-foreground"
              >
                {t('contextStrip.unmatchedGuide')}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {/* 多色分段上下文进度条 */}
              <div
                data-slot="context-strip-segmented-bar"
                className="h-2 w-full overflow-hidden rounded-full bg-muted/80"
              >
                <div
                  className="flex h-full overflow-hidden rounded-full"
                  style={{ width: `${ctxPct}%` }}
                >
                  {ctxSegments.length > 0 ? (
                    ctxSegments.map((seg) => (
                      <span
                        key={seg.key}
                        className={cn('h-full first:rounded-l-full last:rounded-r-full', seg.className)}
                        style={{ width: `${seg.pctOfUsed}%` }}
                      />
                    ))
                  ) : (
                    <span
                      className={cn(
                        'h-full w-full rounded-full',
                        ctxSeverity === 'critical'
                          ? 'bg-destructive'
                          : ctxSeverity === 'warning'
                            ? 'bg-[var(--verdor-amber)]'
                            : 'bg-primary',
                      )}
                    />
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-1.5 font-mono tabular">
                  <span
                    data-slot="context-strip-card-percent"
                    data-context-severity={ctxSeverity}
                    className={cn(
                      'text-[13px] font-semibold',
                      ctxSeverity === 'critical'
                        ? 'text-destructive'
                        : ctxSeverity === 'warning'
                          ? 'text-[var(--verdor-amber)]'
                          : 'text-foreground',
                    )}
                  >
                    {ctxPct}%
                  </span>
                  <span className="text-[11.5px] text-muted-foreground">·</span>
                  <span className="truncate text-[12px] text-muted-foreground">
                    {formatCompactTokensLocal(effectiveContextUsage.usedTokens)} /{' '}
                    {formatCompactTokensLocal(effectiveContextUsage.maxTokens)}
                  </span>
                </div>
                {hasDetailBreakdown ? (
                  <button
                    type="button"
                    data-slot="context-strip-details-toggle"
                    aria-expanded={detailsOpen}
                    onClick={() => setDetailsOpen((prev) => !prev)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
                  >
                    <span>{t('contextStrip.detailsToggle')}</span>
                    <ChevronDown
                      className={cn(
                        'size-3 transition-transform duration-150 ease-out',
                        detailsOpen && 'rotate-180',
                      )}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
              </div>
            </div>
          )}

          {/* 本会话 & 上次请求两行精简统计（对齐图2清爽信息层级） */}
          {hasUsageOverviewRows ? (
            <div
              data-slot="context-strip-usage-summary"
              className="space-y-2.5 border-t border-border/55 pt-2.5"
            >
              {sessionTotalTokens > 0 && sessionUsage ? (
                <div className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12px] font-medium text-foreground/90">
                      {t('contextStrip.thisSession')}
                    </span>
                    <span className="font-mono text-[12px] font-medium text-foreground/90 tabular">
                      {t('contextStrip.tokensUnit', {
                        count: formatCompactTokensLocal(sessionTotalTokens),
                      })}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular">
                    <span>
                      {t('contextStrip.breakdownInput')}{' '}
                      <span className="font-mono text-foreground/80">
                        {formatCompactTokensLocal(sessionUsage.inputTokens)}
                      </span>
                    </span>
                    <span>
                      {t('contextStrip.breakdownOutput')}{' '}
                      <span className="font-mono text-foreground/80">
                        {formatCompactTokensLocal(sessionUsage.outputTokens)}
                      </span>
                    </span>
                    {(() => {
                      const hitPct = computeCacheHitPercent(
                        sessionUsage.inputTokens,
                        sessionUsage.cacheReadTokens,
                      );
                      if (hitPct !== null) {
                        return (
                          <span className="font-mono text-muted-foreground">
                            {t('contextStrip.cacheHitRate', { percent: hitPct })}
                          </span>
                        );
                      }
                      if (typeof sessionUsage.costUsd === 'number' && sessionUsage.costUsd > 0) {
                        return (
                          <span className="font-mono text-foreground/80">
                            ${sessionUsage.costUsd.toFixed(4)}
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>
              ) : null}

              {lastReqTotalTokens > 0 && lastReqSource ? (
                <div className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12px] font-medium text-foreground/90">
                      {t('contextStrip.lastRequest')}
                    </span>
                    <span className="font-mono text-[12px] font-medium text-foreground/90 tabular">
                      {t('contextStrip.tokensUnit', {
                        count: formatCompactTokensLocal(lastReqTotalTokens),
                      })}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular">
                    <span>
                      {t('contextStrip.breakdownInput')}{' '}
                      <span className="font-mono text-foreground/80">
                        {formatCompactTokensLocal(lastReqSource.inputTokens)}
                      </span>
                    </span>
                    <span>
                      {t('contextStrip.breakdownOutput')}{' '}
                      <span className="font-mono text-foreground/80">
                        {formatCompactTokensLocal(lastReqSource.outputTokens)}
                      </span>
                    </span>
                    {(() => {
                      const hitPct = computeCacheHitPercent(
                        lastReqSource.inputTokens,
                        lastReqSource.cacheReadTokens,
                      );
                      if (hitPct !== null) {
                        return (
                          <span className="font-mono text-muted-foreground">
                            {t('contextStrip.cacheHitRate', { percent: hitPct })}
                          </span>
                        );
                      }
                      if ((lastReqSource.thoughtTokens ?? 0) > 0) {
                        return (
                          <span>
                            {t('contextStrip.breakdownThought')}{' '}
                            <span className="font-mono text-emphasis">
                              {formatCompactTokensLocal(lastReqSource.thoughtTokens ?? 0)}
                            </span>
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 按需展开的详细构成与模型能力标签 */}
          {detailsOpen ? (
            <div
              data-slot="context-strip-details-panel"
              className="space-y-2 rounded-xl border border-border/60 bg-muted/35 p-2.5"
            >
              {(() => {
                const metaParts: string[] = [];
                if (resolvedModelMeta) {
                  if (resolvedModelMeta.reasoning) metaParts.push(t('contextStrip.capReasoning'));
                  if (resolvedModelMeta.inputModalities.some((m) => m.toLowerCase() === 'image')) {
                    metaParts.push(t('contextStrip.capVision'));
                  }
                  if (resolvedModelMeta.attachment) metaParts.push(t('contextStrip.capAttachment'));
                  if (resolvedModelMeta.toolCall) metaParts.push(t('contextStrip.capTool'));
                  if ((resolvedModelMeta.maxOutputTokens ?? 0) > 0) {
                    metaParts.push(
                      t('contextStrip.maxOutputSuffix', {
                        limit: formatContextBadgeText(resolvedModelMeta.maxOutputTokens),
                      }),
                    );
                  }
                }
                if (metaParts.length === 0) return null;
                return (
                  <div
                    data-slot="context-strip-model-capabilities"
                    className="flex flex-wrap items-center gap-1 text-[10.5px] text-muted-foreground"
                  >
                    {metaParts.map((part) => (
                      <span
                        key={part}
                        className="rounded-md bg-background/70 px-1.5 py-0.5 text-foreground/80"
                      >
                        {part}
                      </span>
                    ))}
                  </div>
                );
              })()}

              <div
                data-slot="context-strip-token-breakdown"
                className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] tabular"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted-foreground">{t('contextStrip.breakdownInput')}</span>
                  <span className="font-mono font-medium text-foreground">
                    {formatNumberIntl(effectiveContextUsage.inputTokens ?? 0, { locale })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted-foreground">{t('contextStrip.breakdownOutput')}</span>
                  <span className="font-mono font-medium text-foreground">
                    {formatNumberIntl(effectiveContextUsage.outputTokens ?? 0, { locale })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted-foreground">{t('contextStrip.breakdownThought')}</span>
                  <span
                    data-slot="context-strip-thought-tokens"
                    className={cn(
                      'font-mono font-medium',
                      (effectiveContextUsage.thoughtTokens ?? 0) > 0
                        ? 'text-emphasis'
                        : 'text-foreground',
                    )}
                  >
                    {formatNumberIntl(effectiveContextUsage.thoughtTokens ?? 0, { locale })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted-foreground">
                    {t('contextStrip.breakdownCacheRead')}
                  </span>
                  <span className="font-mono font-medium text-foreground">
                    {formatNumberIntl(effectiveContextUsage.cacheReadTokens ?? 0, { locale })}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {/* 未识别上限原地匹配与设置直达闭环 */}
          {isCtxUnmatched ? (
            <div data-slot="context-strip-unmatched-actions" className="space-y-1.5">
              {bindingError ? (
                <div
                  role="alert"
                  data-slot="context-strip-binding-error"
                  className="rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-[11px] text-destructive"
                >
                  {bindingError}
                </div>
              ) : null}

              {manualFillOpen && bindingModelId ? (
                <InlineContextWindowEditor
                  initialContextWindow={0}
                  saveModeHint={t('contextStrip.manualSaveModeHint')}
                  confirmLabel={t('contextStrip.manualConfirmLabel')}
                  saving={savingBinding}
                  onConfirm={onSaveManualContextWindow}
                  onCancel={() => onSetManualFillOpen(false)}
                />
              ) : null}

              {bindingModelId ? (
                <ModelCatalogMatchPopover
                  modelId={bindingModelId}
                  providerId={bindingScopeProviderId}
                  currentCatalogRef={resolvedModelMeta?.catalogRef ?? ''}
                  initialCandidates={resolvedModelMeta?.candidates}
                  side="top"
                  align="end"
                  disabled={savingBinding}
                  onSelectCandidate={onBindCatalogCandidate}
                  onRequestManualFill={() => onSetManualFillOpen(true)}
                  trigger={
                    <button
                      type="button"
                      data-slot="context-strip-match-model-btn"
                      disabled={savingBinding}
                      className="flex h-7.5 w-full cursor-pointer items-center justify-between gap-2 rounded-lg bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast hover:bg-primary/90 disabled:opacity-50"
                    >
                      <span>
                        {savingBinding
                          ? t('contextStrip.saving')
                          : t('contextStrip.selectMatchingModel')}
                      </span>
                      <Sparkles className="size-3.5 shrink-0" strokeWidth={1.8} />
                    </button>
                  }
                />
              ) : null}

              <button
                type="button"
                data-slot="context-strip-open-engine-settings-btn"
                onClick={onOpenEngineSettings}
                className="flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <span className="truncate">{engineSettingsLabel}</span>
                <ArrowRight className="size-3.5 shrink-0" strokeWidth={1.8} />
              </button>
            </div>
          ) : null}

          {/* 轻盈一行：压缩上下文 */}
          {onCompactContext ? (
            <div className="border-t border-border/55 pt-1.5">
              <button
                type="button"
                disabled={compactDisabled}
                data-slot="context-strip-compact-btn"
                onClick={() => {
                  onClose();
                  onCompactContext();
                }}
                className="flex h-7.5 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-[12px] text-foreground/90 tx-fast hover:bg-accent/70 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="inline-flex items-center gap-2">
                  <Minimize2 className="size-3.5 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('contextStrip.compactContext')}</span>
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                  <span>/compact</span>
                  <ChevronRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ==================== 2. 下半区：当前模型套餐限额 ==================== */}
      {showQuota ? (
        <div
          data-slot="context-strip-quota-section"
          className={cn(
            'space-y-2.5',
            showContext && effectiveContextUsage && 'mt-3 border-t border-border/65 pt-3',
          )}
        >
          {/* 顶行：状态圆点 + 套餐限额 + [剩余|已用] 切换 + 右侧套餐方案铭牌 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={cn('size-2 shrink-0 rounded-full', quotaDotClass)}
              />
              <span className="truncate text-[13px] font-semibold tracking-tight text-foreground">
                {t('contextStrip.quotaSectionTitle')}
              </span>
              {providerSnapshot && applicableQuota.groups.length > 0 ? (
                <div
                  role="group"
                  data-slot="context-strip-quota-mode-toggle"
                  className="inline-flex shrink-0 items-center rounded-md bg-muted/75 p-0.5 text-[10.5px]"
                >
                  <button
                    type="button"
                    aria-pressed={quotaMode === 'remaining'}
                    onClick={() => setQuotaMode('remaining')}
                    className={cn(
                      'cursor-pointer rounded-sm px-1.5 py-0.5 font-medium tx-fast',
                      quotaMode === 'remaining'
                        ? 'bg-background text-foreground shadow-2xs dark:bg-card'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t('contextStrip.quotaModeRemaining')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={quotaMode === 'used'}
                    onClick={() => setQuotaMode('used')}
                    className={cn(
                      'cursor-pointer rounded-sm px-1.5 py-0.5 font-medium tx-fast',
                      quotaMode === 'used'
                        ? 'bg-background text-foreground shadow-2xs dark:bg-card'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t('contextStrip.quotaModeUsed')}
                  </button>
                </div>
              ) : null}
            </div>

            {planBadgeLabel ? (
              <span
                title={planBadgeLabel}
                className="max-w-[140px] shrink-0 truncate rounded-md border border-border/70 bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-foreground/85"
              >
                {planBadgeLabel}
              </span>
            ) : (
              <span className="max-w-[140px] shrink-0 truncate text-[11.5px] text-muted-foreground">
                {displayName}
              </span>
            )}
          </div>

          {/* 过期 / 限流 / 部分窗口说明 */}
          {providerSnapshot &&
          (providerSnapshot.fetchStatus === 'stale' ||
            providerSnapshot.fetchStatus === 'rate_limited' ||
            providerSnapshot.windowsComplete === false) ? (
            <p
              data-slot="context-strip-quota-stale-note"
              className="rounded-lg bg-[var(--verdor-amber)]/10 px-2.5 py-1.5 text-[11.5px] leading-snug text-[var(--verdor-amber)]"
            >
              {providerSnapshot.fetchStatus === 'rate_limited'
                ? buildRateLimitNotice(providerSnapshot.cooldownUntilUnixMs, nowMs)
                : providerSnapshot.windowsComplete === false &&
                    providerSnapshot.fetchStatus === 'ok'
                  ? t('contextStrip.partialWindowsNote')
                  : t('contextStrip.staleNote')}
            </p>
          ) : null}

          {/* 仅渲染当前模型匹配的额度池（双列液态进度卡片） */}
          {providerSnapshot && applicableQuota.groups.length > 0 ? (
            <div className="space-y-2.5">
              {applicableQuota.groups.map((group) => (
                <section
                  key={group.groupId || group.groupName || 'account'}
                  data-slot="context-strip-quota-group"
                  data-group-id={group.groupId || undefined}
                  className="space-y-2"
                >
                  {group.groupName ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-foreground/90">
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-lapis)]"
                        />
                        <span className="truncate">{group.groupName}</span>
                      </span>
                      {applicableQuota.matchedCurrentModel ? (
                        <span
                          data-slot="context-strip-quota-current-badge"
                          className="shrink-0 rounded-md bg-[var(--verdor-lapis)]/16 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]"
                        >
                          {t('contextStrip.currentModelPoolBadge')}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  <div
                    className={cn(
                      'grid gap-2',
                      group.windows.length >= 2 ? 'grid-cols-2' : 'grid-cols-1',
                    )}
                  >
                    {group.windows.map((win) => (
                      <QuotaLiquidCard
                        key={`${group.groupId}:${win.windowId}:${win.label}`}
                        win={win}
                        displayMode={quotaMode}
                        stale={staleSnapshot}
                        nowMs={nowMs}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <p
              data-slot="context-strip-quota-empty-note"
              className="rounded-lg bg-muted/50 px-2.5 py-2 text-[11.5px] text-muted-foreground"
            >
              {providerSnapshot?.statusMessage ||
                (quotaSummary.kind === 'pay_as_you_go'
                  ? t('contextStrip.emptyPayAsYouGo')
                  : quotaSummary.kind === 'local_only'
                    ? t('contextStrip.emptyLocalOnly')
                    : quotaSummary.kind === 'auth_expired'
                      ? t('contextStrip.emptyAuthExpired')
                      : t('contextStrip.emptyUnavailable'))}
            </p>
          )}

          {/* 多账号场景：只读缓存的其他账号余量列表 + 低余量一键换号继续 CTA */}
          {otherCachedAccounts.length > 0
            ? (() => {
                const currentTightestRemaining =
                  quotaSummary.kind === 'window' ? quotaSummary.remainingPercent : null;
                const bestSwitchCandidate =
                  onSwitchAccount &&
                  currentTightestRemaining !== null &&
                  currentTightestRemaining <= 15
                    ? [...otherCachedAccounts]
                        .filter(
                          (item) =>
                            item.authState === 'HARNESS_AUTH_STATE_AUTHENTICATED' &&
                            item.remainingPercent !== null &&
                            item.remainingPercent > currentTightestRemaining,
                        )
                        .sort((a, b) => (b.remainingPercent ?? 0) - (a.remainingPercent ?? 0))[0] ??
                      null
                    : null;

                return (
                  <div
                    data-slot="context-strip-other-accounts"
                    className="space-y-2 border-t border-border/60 pt-2.5"
                  >
                    {bestSwitchCandidate ? (
                      <button
                        type="button"
                        data-slot="context-strip-switch-account-cta"
                        onClick={() => {
                          onClose();
                          onSwitchAccount?.({
                            accountId: bestSwitchCandidate.accountId,
                            label: bestSwitchCandidate.label,
                          });
                        }}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-emphasis/35 bg-emphasis/10 px-2.5 py-2 text-left text-[11.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/15"
                      >
                        <span className="truncate">
                          {t('contextStrip.switchAccountCta', {
                            label: bestSwitchCandidate.label,
                            percent: bestSwitchCandidate.remainingPercent,
                          })}
                        </span>
                        <ArrowRight className="size-3.5 shrink-0" strokeWidth={1.8} />
                      </button>
                    ) : null}

                    <div className="text-[11px] font-medium text-muted-foreground">
                      {t('contextStrip.otherAccountsHeader')}
                    </div>
                    <div className="space-y-1">
                      {otherCachedAccounts.map((other) => (
                        <div
                          key={other.accountId}
                          data-slot={`context-strip-other-account-${other.accountId}`}
                          className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11.5px]"
                        >
                          <span className="min-w-0 flex-1 truncate text-foreground">
                            {other.label}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={cn(
                                'font-mono text-[11px] tabular',
                                other.remainingPercent === null
                                  ? 'text-muted-foreground'
                                  : other.remainingPercent <= 15
                                    ? 'text-destructive'
                                    : other.remainingPercent <= 30
                                      ? 'text-[var(--verdor-amber)]'
                                      : 'text-foreground',
                              )}
                            >
                              {other.remainingPercent !== null
                                ? t('contextStrip.otherRemaining', {
                                    percent: other.remainingPercent,
                                  })
                                : t('contextStrip.otherUnsynced')}
                            </span>
                            <button
                              type="button"
                              title={
                                other.cooldownRemainingMs > 0
                                  ? t('contextStrip.cooldownTitle', {
                                      remaining: formatCooldownRemaining(other.cooldownRemainingMs),
                                    })
                                  : t('contextStrip.refreshAccountTitle', { label: other.label })
                              }
                              disabled={other.refreshing || other.cooldownRemainingMs > 0}
                              onClick={() => onRefreshAccount(other.accountId)}
                              className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-45"
                            >
                              <RefreshCw
                                className={cn('size-3', other.refreshing && 'spin-slow')}
                                strokeWidth={1.75}
                              />
                            </button>
                            {onSwitchAccount ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onSwitchAccount({
                                    accountId: other.accountId,
                                    label: other.label,
                                  });
                                }}
                                className="cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
                              >
                                {t('contextStrip.switchAction')}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            : null}

          {/* 底栏：上次同步时间 + 手动刷新 + 查看全部用量 */}
          <div className="flex items-center justify-between gap-2 border-t border-border/55 pt-2 text-[11px]">
            <span role="status" className="truncate text-muted-foreground tabular">
              {providerSnapshot?.fetchedAtUnixMs
                ? formatFreshness(providerSnapshot.fetchedAtUnixMs, nowMs)
                : t('contextStrip.notSyncedYet')}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {providerSnapshot?.supportKind !== 'pay_as_you_go' &&
              providerSnapshot?.supportKind !== 'local_only' ? (
                <button
                  type="button"
                  data-slot="context-strip-quota-refresh"
                  disabled={isRefreshingProvider || isCoolingDown}
                  onClick={onManualRefreshQuota}
                  title={
                    isCoolingDown
                      ? t('contextStrip.cooldownRefreshTitle', { remaining: fullCooldownText })
                      : t('contextStrip.refreshCurrentTitle')
                  }
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                >
                  <RefreshCw
                    className={cn('size-3', isRefreshingProvider && 'spin-slow')}
                    strokeWidth={1.8}
                  />
                  <span>{isCoolingDown ? compactCooldownText : t('contextStrip.refreshAction')}</span>
                </button>
              ) : null}
              {onOpenUsageForProvider ? (
                <button
                  type="button"
                  data-slot="context-strip-quota-all-link"
                  onClick={onOpenUsageForProvider}
                  className="inline-flex h-6 cursor-pointer items-center rounded-md px-1.5 text-[11px] font-medium text-emphasis tx-fast hover:underline"
                >
                  {t('contextStrip.viewAllUsage')}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
SessionUsageContextCard.displayName = 'SessionUsageContextCard';

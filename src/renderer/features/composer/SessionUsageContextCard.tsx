/**
 * `[Renderer]` 对话输入舱右下角统一「上下文 + 当前模型套餐限额」合并浮卡主体（`design/0056`、`design/0066`、`design/0069`、`design/0095`）。
 *
 * @remarks
 * - 采用上下双域分段视觉设计：上半区呈现四主题零撞色六色内容构成进度条（旧版守护进程无 `composition` 时无缝回退
 *   4 色传输条）、六大互斥分类清单与手风琴单开二级细项、单行收口「消耗与缓存明细」（含首轮去重与「本轮累计」）
 *   及 `/compact` 压缩与未识别上限原地匹配闭环；下半区仅呈现当前模型对应的套餐限额池；
 * - 100% 语义 Token 与 CSS 渐变（严禁硬编码 Hex、严禁 `transition-all`、严禁入场 `ease-in`、严禁引入 `echarts`），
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
import type {
  ContextBreakdownSubItemSummary,
  ContextCategoryBreakdownSummary,
  ContextCategoryKey,
  SessionUsageSummary,
} from '@/entities/timeline';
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

function isSameUsageBreakdown(
  a: SessionUsageSummary | null | undefined,
  b:
    | {
        readonly inputTokens?: number;
        readonly outputTokens?: number;
        readonly cacheReadTokens?: number;
        readonly cacheWriteTokens?: number;
        readonly thoughtTokens?: number;
      }
    | null
    | undefined,
): boolean {
  if (!a || !b) return false;
  return (
    Math.max(0, a.inputTokens ?? 0) === Math.max(0, b.inputTokens ?? 0) &&
    Math.max(0, a.outputTokens ?? 0) === Math.max(0, b.outputTokens ?? 0) &&
    Math.max(0, a.cacheReadTokens ?? 0) === Math.max(0, b.cacheReadTokens ?? 0) &&
    Math.max(0, a.cacheWriteTokens ?? 0) === Math.max(0, b.cacheWriteTokens ?? 0) &&
    Math.max(0, a.thoughtTokens ?? 0) === Math.max(0, b.thoughtTokens ?? 0)
  );
}

/** 六大互斥上下文分类的固定展示顺序（对应 `design/0095`）。 */
const CONTEXT_CATEGORY_ORDER: readonly ContextCategoryKey[] = [
  'system_instructions',
  'skills',
  'tools_and_mcp',
  'conversation',
  'tool_activity',
  'host_and_other',
];

/** 四套主题 100% 互不撞色的六大分类语义色映射表（零硬编码 Hex，`design/0095`）。 */
const CONTEXT_CATEGORY_COLOR_CLASS: Readonly<Record<ContextCategoryKey, string>> = {
  system_instructions: 'bg-[var(--verdor-plum)]',
  skills: 'bg-[var(--verdor-done)]',
  tools_and_mcp: 'bg-[var(--verdor-amber)]',
  conversation: 'bg-primary',
  tool_activity: 'bg-[var(--verdor-lapis)]',
  host_and_other: 'bg-muted-foreground/45',
};

const NAMED_SUB_ITEM_KINDS = new Set<string>([
  'skill_body',
  'plugin_tools',
  'external_mcp',
  'tool_output',
  'tool_input',
]);

const STRUCTURAL_SUB_ITEM_KINDS = new Set<string>([
  'instruction',
  'repos',
  'env_preamble',
  'skill_index',
  'skill_delta',
  'builtin_tools',
  'messages',
  'summary',
  'reasoning',
  'other',
]);

type ComposerTranslator = (key: string, options?: Record<string, unknown>) => string;

function formatCategoryMetaSuffix(
  cat: ContextCategoryBreakdownSummary,
  t: ComposerTranslator,
): string {
  if (cat.category === 'skills') {
    if (cat.itemCount > 0 && cat.activeCount > 0) {
      return t('contextStrip.composition.meta.skillsReadSummary', {
        total: cat.itemCount,
        active: cat.activeCount,
      });
    }
    if (cat.itemCount > 0) {
      return t('contextStrip.composition.meta.itemsCount', { count: cat.itemCount });
    }
    return '';
  }
  if (cat.category === 'tools_and_mcp') {
    if (cat.toolLoadMode === 'lazy' && cat.itemCount > 0) {
      return cat.activeCount > 0
        ? t('contextStrip.composition.meta.itemsLazyWithActive', {
            count: cat.itemCount,
            active: cat.activeCount,
          })
        : t('contextStrip.composition.meta.itemsLazy', { count: cat.itemCount });
    }
    if (cat.itemCount > 0) {
      return t('contextStrip.composition.meta.itemsCount', { count: cat.itemCount });
    }
    return '';
  }
  if (cat.itemCount > 0) {
    return t('contextStrip.composition.meta.itemsCount', { count: cat.itemCount });
  }
  return '';
}

function formatSubItemLabel(sub: ContextBreakdownSubItemSummary, t: ComposerTranslator): string {
  const kind = sub.kind.trim().toLowerCase();
  const properName = sub.label.trim();
  if (NAMED_SUB_ITEM_KINDS.has(kind)) {
    return properName
      ? t(`contextStrip.composition.subKinds.${kind}Named`, { name: properName })
      : t(`contextStrip.composition.subKinds.${kind}`);
  }
  if (STRUCTURAL_SUB_ITEM_KINDS.has(kind)) {
    return t(`contextStrip.composition.subKinds.${kind}`);
  }
  return properName || t('contextStrip.composition.subKinds.other');
}

function formatSubItemMetaSuffix(
  sub: ContextBreakdownSubItemSummary,
  t: ComposerTranslator,
): string {
  const kind = sub.kind.trim().toLowerCase();
  if (kind === 'skill_index') {
    if (sub.itemCount > 0 && sub.activeCount > 0) {
      return t('contextStrip.composition.meta.readRatio', {
        active: sub.activeCount,
        total: sub.itemCount,
      });
    }
    if (sub.itemCount > 0) {
      return t('contextStrip.composition.meta.itemsCount', { count: sub.itemCount });
    }
    return '';
  }
  if (kind === 'builtin_tools' || kind === 'plugin_tools' || kind === 'external_mcp') {
    if (sub.itemCount > 0 && sub.activeCount > 0 && sub.activeCount < sub.itemCount) {
      return t('contextStrip.composition.meta.activeRatio', {
        active: sub.activeCount,
        total: sub.itemCount,
      });
    }
    if (sub.itemCount > 0) {
      return t('contextStrip.composition.meta.itemsCount', { count: sub.itemCount });
    }
    return '';
  }
  if (sub.itemCount > 0) {
    return t('contextStrip.composition.meta.itemsCount', { count: sub.itemCount });
  }
  return '';
}

function formatSharePercent(tokens: number, denominator: number): string {
  if (tokens <= 0 || denominator <= 0) return '0%';
  const pct = (tokens / denominator) * 100;
  if (pct > 0 && pct < 1) return '<1%';
  return `${Math.min(100, Math.round(pct))}%`;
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
  const [expandedCategory, setExpandedCategory] = React.useState<ContextCategoryKey | null>(null);
  const [hoveredCategory, setHoveredCategory] = React.useState<ContextCategoryKey | null>(null);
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

  const composition = effectiveContextUsage?.composition ?? null;
  const compositionCategories = React.useMemo(() => {
    if (!composition || composition.categories.length === 0) return [];
    const orderMap = new Map(CONTEXT_CATEGORY_ORDER.map((key, idx) => [key, idx]));
    return composition.categories
      .filter((cat) => cat.tokens > 0)
      .slice()
      .sort((a, b) => (orderMap.get(a.category) ?? 99) - (orderMap.get(b.category) ?? 99));
  }, [composition]);

  const compositionTotalTokens = React.useMemo(
    () => compositionCategories.reduce((acc, cat) => acc + cat.tokens, 0),
    [compositionCategories],
  );
  const hasComposition = Boolean(composition && compositionCategories.length > 0);
  const isEstimatedOnly = Boolean(
    hasComposition &&
      composition?.mode === 'estimated_only' &&
      (effectiveContextUsage?.usedTokens ?? 0) <= 0,
  );
  const showCompositionBreakdown = Boolean(
    hasComposition &&
      effectiveContextUsage &&
      (effectiveContextUsage.usedTokens > 0 || isEstimatedOnly),
  );

  // 六色内容构成色带（新 Daemon `composition` 非空时启用）
  const compositionSegments = React.useMemo(() => {
    if (!showCompositionBreakdown || compositionTotalTokens <= 0) return [];
    return compositionCategories.map((cat) => ({
      category: cat.category,
      className: CONTEXT_CATEGORY_COLOR_CLASS[cat.category],
      pctOfUsed: (cat.tokens / compositionTotalTokens) * 100,
    }));
  }, [compositionCategories, compositionTotalTokens, showCompositionBreakdown]);

  // 旧 Daemon 4 色传输构成回退（无 `composition` 时无缝回退）
  const legacyCtxSegments = React.useMemo(() => {
    if (hasComposition || !effectiveContextUsage || isCtxUnmatched) return [];
    if (ctxPct <= 0 && effectiveContextUsage.usedTokens <= 0) return [];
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
  }, [ctxPct, effectiveContextUsage, hasComposition, isCtxUnmatched]);

  const effectiveBarPct = React.useMemo(() => {
    if (!effectiveContextUsage || isCtxUnmatched) return 0;
    if (effectiveContextUsage.usedTokens > 0) return ctxPct;
    if (isEstimatedOnly && effectiveContextUsage.maxTokens > 0 && compositionTotalTokens > 0) {
      return Math.min(
        100,
        Math.max(0, Math.round((compositionTotalTokens / effectiveContextUsage.maxTokens) * 100)),
      );
    }
    return 0;
  }, [compositionTotalTokens, ctxPct, effectiveContextUsage, isCtxUnmatched, isEstimatedOnly]);

  const hasOpticalFloor = Boolean(
    effectiveContextUsage &&
      !isCtxUnmatched &&
      effectiveBarPct === 0 &&
      (effectiveContextUsage.usedTokens > 0 || (isEstimatedOnly && compositionTotalTokens > 0)),
  );

  const shareDenominator =
    effectiveContextUsage && effectiveContextUsage.usedTokens > 0
      ? effectiveContextUsage.usedTokens
      : compositionTotalTokens;

  const sessionTotalTokens = sumUsageRowTokens(sessionUsage);
  const lastReqSource =
    latestTurnUsage ??
    (effectiveContextUsage
      ? {
          inputTokens: effectiveContextUsage.inputTokens ?? 0,
          outputTokens: effectiveContextUsage.outputTokens ?? 0,
          cacheReadTokens: effectiveContextUsage.cacheReadTokens ?? 0,
          cacheWriteTokens: effectiveContextUsage.cacheWriteTokens ?? 0,
          thoughtTokens: effectiveContextUsage.thoughtTokens ?? 0,
        }
      : null);
  const lastReqTotalTokens = sumUsageRowTokens(lastReqSource);
  const isFirstTurnDuplicate = Boolean(
    sessionTotalTokens > 0 &&
      lastReqTotalTokens > 0 &&
      isSameUsageBreakdown(sessionUsage, lastReqSource),
  );
  const showSessionUsageRow = Boolean(sessionTotalTokens > 0 && sessionUsage);
  const showTurnUsageRow = Boolean(
    lastReqTotalTokens > 0 && lastReqSource && !isFirstTurnDuplicate,
  );
  const hasUsageOverviewRows = showSessionUsageRow || showTurnUsageRow;

  const hasDetailBreakdown = Boolean(
    effectiveContextUsage &&
      (effectiveContextUsage.inputTokens !== undefined ||
        effectiveContextUsage.outputTokens !== undefined ||
        effectiveContextUsage.thoughtTokens !== undefined ||
        effectiveContextUsage.cacheReadTokens !== undefined ||
        resolvedModelMeta),
  );

  const inlineUsageSummaryText = React.useMemo(() => {
    if (showSessionUsageRow && sessionUsage) {
      const hitPct = computeCacheHitPercent(sessionUsage.inputTokens, sessionUsage.cacheReadTokens);
      return hitPct !== null
        ? t('contextStrip.usageInlineSummaryWithCache', {
            total: formatCompactTokensLocal(sessionTotalTokens),
            percent: hitPct,
          })
        : t('contextStrip.usageInlineSummary', {
            total: formatCompactTokensLocal(sessionTotalTokens),
          });
    }
    if (showTurnUsageRow && lastReqSource) {
      const hitPct = computeCacheHitPercent(
        lastReqSource.inputTokens,
        lastReqSource.cacheReadTokens,
      );
      return hitPct !== null
        ? t('contextStrip.turnInlineSummaryWithCache', {
            total: formatCompactTokensLocal(lastReqTotalTokens),
            percent: hitPct,
          })
        : t('contextStrip.turnInlineSummary', {
            total: formatCompactTokensLocal(lastReqTotalTokens),
          });
    }
    return t('contextStrip.usageDetailsTitle');
  }, [
    lastReqSource,
    lastReqTotalTokens,
    sessionTotalTokens,
    sessionUsage,
    showSessionUsageRow,
    showTurnUsageRow,
    t,
  ]);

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
              {isEstimatedOnly ? (
                <span
                  data-slot="context-strip-estimated-badge"
                  className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground"
                >
                  {t('contextStrip.composition.estimatedBadge')}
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

          {/* 进度条 + 百分比/Token 分数 */}
          {isCtxUnmatched ? (
            <div className="space-y-2">
              {showCompositionBreakdown ? (
                <div
                  data-slot="context-strip-segmented-bar"
                  data-bar-mode="composition"
                  className="h-2 w-full overflow-hidden rounded-full bg-muted/80"
                >
                  <div
                    className={cn(
                      'flex h-full w-full overflow-hidden rounded-full',
                      compositionSegments.length > 1 && 'gap-[1px]',
                      isEstimatedOnly && 'opacity-80',
                    )}
                  >
                    {compositionSegments.map((seg) => (
                      <span
                        key={seg.category}
                        data-slot="context-strip-composition-segment"
                        data-category={seg.category}
                        onMouseEnter={() => setHoveredCategory(seg.category)}
                        onMouseLeave={() =>
                          setHoveredCategory((cur) => (cur === seg.category ? null : cur))
                        }
                        className={cn(
                          'h-full transition-opacity duration-150 ease-out first:rounded-l-full last:rounded-r-full',
                          seg.className,
                          hoveredCategory && hoveredCategory !== seg.category && 'opacity-40',
                        )}
                        style={{ width: `${seg.pctOfUsed}%` }}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] tabular">
                <span data-slot="context-strip-unmatched-used" className="text-foreground/90">
                  {isEstimatedOnly
                    ? t('contextStrip.composition.estimatedValue', {
                        used: formatCompactTokensLocal(compositionTotalTokens),
                      })
                    : t('contextStrip.unmatchedUsed', {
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
              {/* 六色内容构成进度条（无 composition 时无缝回退旧 4 色传输条） */}
              <div
                data-slot="context-strip-segmented-bar"
                data-bar-mode={showCompositionBreakdown ? 'composition' : 'legacy'}
                className="h-2 w-full overflow-hidden rounded-full bg-muted/80"
              >
                <div
                  data-slot="context-strip-bar-fill"
                  data-optical-floor={hasOpticalFloor ? 'true' : undefined}
                  className={cn(
                    'flex h-full overflow-hidden rounded-full',
                    !hasOpticalFloor &&
                      showCompositionBreakdown &&
                      compositionSegments.length > 1 &&
                      'gap-[1px]',
                    hasOpticalFloor && 'min-w-[6px]',
                    isEstimatedOnly && 'opacity-80',
                  )}
                  style={{ width: `${effectiveBarPct}%` }}
                >
                  {showCompositionBreakdown ? (
                    compositionSegments.map((seg) => (
                      <span
                        key={seg.category}
                        data-slot="context-strip-composition-segment"
                        data-category={seg.category}
                        onMouseEnter={() => setHoveredCategory(seg.category)}
                        onMouseLeave={() =>
                          setHoveredCategory((cur) => (cur === seg.category ? null : cur))
                        }
                        className={cn(
                          'h-full transition-opacity duration-150 ease-out first:rounded-l-full last:rounded-r-full',
                          seg.className,
                          hoveredCategory && hoveredCategory !== seg.category && 'opacity-40',
                        )}
                        style={{ width: `${seg.pctOfUsed}%` }}
                      />
                    ))
                  ) : legacyCtxSegments.length > 0 ? (
                    legacyCtxSegments.map((seg) => (
                      <span
                        key={seg.key}
                        data-slot="context-strip-legacy-segment"
                        data-segment-key={seg.key}
                        className={cn('h-full first:rounded-l-full last:rounded-r-full', seg.className)}
                        style={{ width: `${seg.pctOfUsed}%` }}
                      />
                    ))
                  ) : effectiveBarPct > 0 || hasOpticalFloor ? (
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
                  ) : null}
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
                    {effectiveBarPct}%
                  </span>
                  <span className="text-[11.5px] text-muted-foreground">·</span>
                  <span className="truncate text-[12px] text-muted-foreground">
                    {isEstimatedOnly
                      ? t('contextStrip.composition.estimatedValue', {
                          used: formatCompactTokensLocal(compositionTotalTokens),
                        })
                      : formatCompactTokensLocal(effectiveContextUsage.usedTokens)}{' '}
                    / {formatCompactTokensLocal(effectiveContextUsage.maxTokens)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* 六大分类内容构成清单 + 手风琴单开二级细项（design/0095） */}
          {showCompositionBreakdown && composition ? (
            <div
              data-slot="context-strip-composition-list"
              data-composition-mode={composition.mode}
              className="space-y-1 border-t border-border/55 pt-2"
            >
              {compositionCategories.map((cat) => {
                const isExpandable = cat.subItems.length > 0 || cat.category === 'host_and_other';
                const isExpanded = isExpandable && expandedCategory === cat.category;
                const isHighlighted = hoveredCategory === cat.category;
                const metaSuffix = formatCategoryMetaSuffix(cat, t);
                const shareText = formatSharePercent(cat.tokens, shareDenominator);

                const rowContent = (
                  <>
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-2 shrink-0 rounded-full',
                          CONTEXT_CATEGORY_COLOR_CLASS[cat.category],
                        )}
                      />
                      <span className="truncate text-[12px] text-foreground/90">
                        {t(`contextStrip.composition.categories.${cat.category}`)}
                      </span>
                      {metaSuffix ? (
                        <span className="truncate text-[10.5px] text-muted-foreground">
                          {metaSuffix}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular">
                      <span className="font-medium text-foreground/90">
                        {formatCompactTokensLocal(cat.tokens)}
                      </span>
                      <span className="w-8 text-right text-[10.5px] text-muted-foreground">
                        {shareText}
                      </span>
                      {isExpandable ? (
                        <ChevronRight
                          className={cn(
                            'size-3 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
                            isExpanded && 'rotate-90 text-foreground',
                          )}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      ) : (
                        <span aria-hidden="true" className="size-3 shrink-0" />
                      )}
                    </span>
                  </>
                );

                return (
                  <div
                    key={cat.category}
                    data-slot="context-strip-composition-item"
                    data-category={cat.category}
                  >
                    {isExpandable ? (
                      <button
                        type="button"
                        data-slot="context-strip-composition-row"
                        data-category={cat.category}
                        aria-expanded={isExpanded}
                        onMouseEnter={() => setHoveredCategory(cat.category)}
                        onMouseLeave={() =>
                          setHoveredCategory((cur) => (cur === cat.category ? null : cur))
                        }
                        onClick={() =>
                          setExpandedCategory((prev) =>
                            prev === cat.category ? null : cat.category,
                          )
                        }
                        className={cn(
                          'flex h-6 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 text-left tx-fast hover:bg-accent/65',
                          (isHighlighted || isExpanded) && 'bg-accent/55',
                        )}
                      >
                        {rowContent}
                      </button>
                    ) : (
                      <div
                        data-slot="context-strip-composition-row"
                        data-category={cat.category}
                        onMouseEnter={() => setHoveredCategory(cat.category)}
                        onMouseLeave={() =>
                          setHoveredCategory((cur) => (cur === cat.category ? null : cur))
                        }
                        className={cn(
                          'flex h-6 w-full items-center justify-between gap-2 rounded-md px-1.5',
                          isHighlighted && 'bg-accent/55',
                        )}
                      >
                        {rowContent}
                      </div>
                    )}

                    {isExpandable ? (
                      <div
                        data-slot="context-strip-composition-subpanel"
                        data-category={cat.category}
                        data-expanded={isExpanded ? 'true' : 'false'}
                        aria-hidden={!isExpanded}
                        className={cn(
                          'grid transition-[grid-template-rows,opacity] duration-150 ease-out',
                          isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                        )}
                      >
                        <div className="overflow-hidden">
                          <div className="mt-1 mb-1 ml-3.5 space-y-1 border-l border-border/70 pl-2.5">
                            {cat.category === 'host_and_other' ? (
                              <p
                                data-slot="context-strip-host-other-hint"
                                className="text-[11px] leading-snug text-muted-foreground"
                              >
                                {t('contextStrip.composition.hostAndOtherHint')}
                              </p>
                            ) : null}
                            {cat.subItems.map((sub, idx) => {
                              const subMeta = formatSubItemMetaSuffix(sub, t);
                              return (
                                <div
                                  key={sub.key || `${sub.kind}-${idx}`}
                                  data-slot="context-strip-composition-subitem"
                                  data-subitem-kind={sub.kind}
                                  className="flex items-center justify-between gap-2 text-[11px] tabular"
                                >
                                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                    <span className="truncate text-foreground/85">
                                      {formatSubItemLabel(sub, t)}
                                    </span>
                                    {subMeta ? (
                                      <span className="shrink-0 text-[10.5px] text-muted-foreground">
                                        {subMeta}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                                    {formatCompactTokensLocal(sub.tokens)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}

              <p
                data-slot="context-strip-composition-note"
                className="pt-1 text-[10.5px] leading-snug text-muted-foreground"
              >
                {t(`contextStrip.composition.notes.${composition.mode}`)}
              </p>
            </div>
          ) : null}

          {/* 消耗与缓存明细收口：单行汇总 + 可展开详表（本轮累计与本会话累计首轮自动去重） */}
          {hasUsageOverviewRows || hasDetailBreakdown ? (
            <div
              data-slot="context-strip-usage-summary"
              className="space-y-2 border-t border-border/55 pt-2"
            >
              <button
                type="button"
                data-slot="context-strip-details-toggle"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-0.5 text-left text-[11.5px] text-muted-foreground tx-fast hover:bg-accent/65 hover:text-foreground"
              >
                <span className="truncate font-mono text-[11.5px] text-foreground/85 tabular">
                  {inlineUsageSummaryText}
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                  <span>{t('contextStrip.detailsToggle')}</span>
                  <ChevronDown
                    className={cn(
                      'size-3 transition-transform duration-150 ease-out',
                      detailsOpen && 'rotate-180',
                    )}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </span>
              </button>

              {detailsOpen ? (
                <div
                  data-slot="context-strip-details-panel"
                  className="space-y-2.5 rounded-xl border border-border/60 bg-muted/35 p-2.5"
                >
                  {showSessionUsageRow && sessionUsage ? (
                    <div
                      data-slot="context-strip-session-usage-row"
                      className="space-y-0.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[11.5px] font-medium text-foreground/90">
                          {t('contextStrip.thisSession')}
                        </span>
                        <span className="font-mono text-[11.5px] font-medium text-foreground/90 tabular">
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

                  {showTurnUsageRow && lastReqSource ? (
                    <div
                      data-slot="context-strip-turn-usage-row"
                      className="space-y-0.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[11.5px] font-medium text-foreground/90">
                          {t('contextStrip.lastRequest')}
                        </span>
                        <span className="font-mono text-[11.5px] font-medium text-foreground/90 tabular">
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

                  {(() => {
                    const metaParts: string[] = [];
                    if (resolvedModelMeta) {
                      if (resolvedModelMeta.reasoning) metaParts.push(t('contextStrip.capReasoning'));
                      if (
                        resolvedModelMeta.inputModalities.some((m) => m.toLowerCase() === 'image')
                      ) {
                        metaParts.push(t('contextStrip.capVision'));
                      }
                      if (resolvedModelMeta.attachment) {
                        metaParts.push(t('contextStrip.capAttachment'));
                      }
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
                      <span className="text-muted-foreground">
                        {t('contextStrip.breakdownInput')}
                      </span>
                      <span className="font-mono font-medium text-foreground">
                        {formatNumberIntl(effectiveContextUsage.inputTokens ?? 0, { locale })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-muted-foreground">
                        {t('contextStrip.breakdownOutput')}
                      </span>
                      <span className="font-mono font-medium text-foreground">
                        {formatNumberIntl(effectiveContextUsage.outputTokens ?? 0, { locale })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-muted-foreground">
                        {t('contextStrip.breakdownThought')}
                      </span>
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

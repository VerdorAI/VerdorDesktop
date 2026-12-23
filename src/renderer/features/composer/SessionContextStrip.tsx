/**
 * `[Renderer]` 对话输入舱底栏（`design/0066`、`design/0069`）：左侧常驻当前助手套餐剩余额度与无头浮卡，右侧独立展示上下文窗口占用、未识别上限引导绑定与一键压缩。
 *
 * @remarks
 * - 项目挂载与 Skill（技能）管理已统一收口至顶部 {@link TitleBar}，本底栏零项目/技能重复入口；
 * - 左侧套餐剩余额度完全独立于 `effectiveContextUsage`，用户在首条消息前即可核对当前助手最紧窗口余量与重置倒计时；
 * - 右侧彻底移除硬编码 `200k` 假分母，严格对齐五级上下文解析优先级：未识别上限时仅展示紧凑已用 Token，并在浮卡内提供原地标准模型匹配与直达引擎设置闭环；
 * - 额度与上下文浮卡基于 `@base-ui/react/popover` 与纯 CSS 进度条渲染，严禁引入 `recharts` 到对话首屏，并遵守 `spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  ArrowRight,
  Minimize2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  accountScopeKey,
  normalizeAccountId,
  type HarnessAccountSummary__Output,
  type ModelCatalogCandidate__Output,
  type ProviderQuotaSnapshotDto,
} from '@shared/types/index';
import type { ContextWindowSummary, SessionUsageSummary } from '@/entities/timeline';
import { PopoverActionRow } from '@/components/ui/headless-popover';
import { InlineContextWindowEditor } from '@/features/settings/components/InlineContextWindowEditor';
import { ModelCatalogMatchPopover } from '@/features/settings/components/ModelCatalogMatchPopover';
import { isConfigRpcUnimplemented } from '@/features/settings/components/modelProviderUtils';
import {
  buildEngineModelRowId,
  invalidateModelRegistryOverview,
} from '@/features/settings/hooks/useModelRegistryOverview';
import {
  buildRateLimitNotice,
  computeRemainingPercent,
  formatCooldownRemaining,
  formatFreshness,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  formatResetDisplay,
  getQuotaSeverityMeta,
  getRemainingStatusText,
  groupQuotaWindows,
  QUOTA_AUTO_POLL_INTERVAL_MS,
  QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
  resolveManualRefreshCooldownMs,
  selectRepresentativeQuotaSummary,
} from '@/features/usage/usageHelpers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatNumberIntl } from '@/lib/formatIntl';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type SettingsSectionId } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import {
  clampAntigravityGoogleContextWindow,
  collectModelMetadataQueries,
  formatContextBadgeText,
  protoConfigOptionsToSessionConfigOptions,
  resolveActiveModelMetadata,
  splitCompositeModelValue,
  type ResolvedModelDisplayMeta,
} from './providerCatalog';
import {
  invalidateModelMetadataCatalog,
  useResolvedModelsMetadata,
} from './useModelMetadataCatalog';

// ==============================
// 导出会话底栏属性契约
// ==============================

/**
 * 对话态上下文窗口用量信息（展示于底座带右侧）。
 */
export interface ContextWindowUsageInfo {
  /** 当前已消耗上下文 Token 数。 */
  readonly usedTokens: number;
  /** 模型上下文窗口上限 Token 数。 */
  readonly maxTokens: number;
  /** 输入 Token 累计数量（可选，用于明细展示）。 */
  readonly inputTokens?: number;
  /** 输出正文 Token 累计数量（可选，用于明细展示）。 */
  readonly outputTokens?: number;
  /** 推理 / 思考链路消耗的 Token 数量（可选，用于明细与微标展示）。 */
  readonly thoughtTokens?: number;
  /** Prompt Cache 命中读取 Token 数量（可选，用于明细展示）。 */
  readonly cacheReadTokens?: number;
  /** Prompt Cache 写入 Token 数量（可选，用于明细展示）。 */
  readonly cacheWriteTokens?: number;
  /** 累计估算费用（美元）。 */
  readonly costUsd?: number;
  /** 当前模型显示名称（可选）。 */
  readonly modelDisplayName?: string;
  /** 当前上下文上限是否为默认回退估算值（保留作历史调用方兼容，始终为 `false`）。 */
  readonly isEstimatedMax?: boolean;
  /** 是否未识别到当前模型的有效上下文上限（`maxTokens <= 0`，`design/0069`）。 */
  readonly isUnmatched?: boolean;
  /** 本次水位是否已由自动或手动上下文压缩重置校准。 */
  readonly compacted?: boolean;
}

/**
 * {@link SessionContextStrip} 组件输入属性。
 */
export interface SessionContextStripProps {
  /** 当前阶段：欢迎态仅渲染左侧套餐剩余额度，对话态右侧独立渲染上下文占用与压缩。 */
  mode: 'welcome' | 'chat';
  /** 当前活跃会话 ID（欢迎态为 `null`）。 */
  sessionId?: string | null;
  /** 当前选中的智能体/服务商 ID（支持首条消息前草稿态直接查询剩余额度）。 */
  providerId?: string | null;
  /** 当前会话或草稿绑定的账号 ID（`design/0068`，省略时按当前会话或默认账号解析）。 */
  accountId?: string | null;
  /** 当前账号展示别名（省略时自动从引擎账号目录水合）。 */
  accountLabel?: string | null;
  /** 在多账号低余量或浮卡内点击一键切换账号时的回调（欢迎态切选号，对话态触发 `0050` 确认停靠栏）。 */
  onSwitchAccount?: (account: { readonly accountId: string; readonly label: string }) => void;
  /** 当前选中的模型 ID（用于精确匹配分组额度，未命中分组时诚实显示「查看额度」）。 */
  modelId?: string | null;
  /** 可选外部覆盖的上下文窗口用量（未提供时自动从 `useSessionStore` 推导）。 */
  contextUsage?: ContextWindowUsageInfo | null;
  /** 可选由父级传入的已匹配模型元信息（省略时组件自动按当前会话解析）。 */
  modelMetadata?: ResolvedModelDisplayMeta | null;
  /** 点击「立即触发 `/compact` 压缩上下文」时的回调。 */
  onCompactContext?: () => void;
  /** 是否允许执行 `/compact`（正发送中或断连时置灰）。 */
  compactDisabled?: boolean;
  /** @deprecated 项目与工作区已收口至顶部 `TitleBar`，保留字段仅作调用方兼容。 */
  workspaceRoot?: string;
  /** @deprecated 项目与工作区已收口至顶部 `TitleBar`，保留字段仅作调用方兼容。 */
  onChooseLegacyWorkspace?: () => void;
  /** @deprecated 项目与工作区已收口至顶部 `TitleBar`，保留字段仅作调用方兼容。 */
  legacyWorkspaceRoot?: string;
  /** @deprecated 设备切换统一收口至侧边栏，保留字段仅作调用方兼容。 */
  onOpenConnectNodes?: () => void;
  /** @deprecated 项目设置入口已收口至顶部 `TitleBar`，保留字段仅作调用方兼容。 */
  onOpenProjectSettings?: () => void;
  /** @deprecated 技能预选已收口至顶部 `TitleBar`，保留字段仅作调用方兼容。 */
  draftSkillNames?: readonly string[];
  /** @deprecated 技能预选已收口至顶部 `TitleBar`，保留字段仅作调用方兼容。 */
  onToggleDraftSkill?: (skillName: string) => void;
  /** 附加自定义类名。 */
  className?: string;
}

// ==============================
// 导出辅助格式化与上下文推导函数
// ==============================

/**
 * 将 Token 数量格式化为紧凑人类可读字符串（如 `84.2k`、`200k`）。
 */
export function formatCompactTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
  }
  return String(Math.round(tokens));
}

const AUTHORITATIVE_OVERRIDE_MATCH_SOURCES = new Set([
  'explicit',
  'native_codex',
  'catalog_ref',
  'catalog_ref_cached',
]);

/**
 * 统一计算当前会话真实生效的上下文窗口占用量（严格与全会话累计计费 `sessionUsage` 解耦，并对齐 `design/0069` 五级解析优先级）。
 *
 * @remarks
 * - 彻底取消硬编码 `200_000` 兜底：未识别到有效上限时诚实返回 `maxTokens = 0`、`isUnmatched = true`；
 * - 当 `resolvedModelMeta.matchSource` 为高优用户权威来源（`explicit` / `native_codex` / `catalog_ref` /
 *   `catalog_ref_cached`）且 `catalogMax > 0` 时，立即压过上一轮快照中可能残留的 `reportedMax`；
 * - 当 `maxTokens === 0` 时绝不对 `usedTokens` 执行 `Math.min(..., 0)` 截断，保留真实已用 Token 数值。
 */
export function deriveEffectiveContextWindowUsage(params: {
  readonly contextWindow?: ContextWindowSummary | null;
  readonly latestTurnUsage?: SessionUsageSummary | null;
  readonly sessionUsage?: SessionUsageSummary | null;
  readonly resolvedModelMeta?: ResolvedModelDisplayMeta | null;
  readonly providerId?: string | null;
  readonly modelId?: string | null;
}): ContextWindowUsageInfo {
  const { contextWindow, latestTurnUsage, sessionUsage, resolvedModelMeta } = params;
  const effectiveProviderId = params.providerId ?? resolvedModelMeta?.providerId;
  const effectiveModelId = params.modelId ?? resolvedModelMeta?.modelId;
  const matchSource = (resolvedModelMeta?.matchSource ?? '').trim();
  const rawReportedMax =
    contextWindow && contextWindow.maxTokens > 0 ? contextWindow.maxTokens : 0;
  const reportedMax = clampAntigravityGoogleContextWindow(rawReportedMax, {
    providerId: effectiveProviderId,
    modelId: effectiveModelId,
    matchedProvider: resolvedModelMeta?.matchedProvider,
    matchSource,
  });
  const rawCatalogMax =
    resolvedModelMeta && resolvedModelMeta.contextWindow > 0
      ? resolvedModelMeta.contextWindow
      : 0;
  const catalogMax = clampAntigravityGoogleContextWindow(rawCatalogMax, {
    providerId: effectiveProviderId,
    modelId: effectiveModelId,
    matchedProvider: resolvedModelMeta?.matchedProvider,
    matchSource,
  });
  const isAuthoritativeOverride = AUTHORITATIVE_OVERRIDE_MATCH_SOURCES.has(matchSource);
  const matchedMax =
    isAuthoritativeOverride && catalogMax > 0
      ? catalogMax
      : reportedMax > 0
        ? reportedMax
        : catalogMax;
  const maxTokens = matchedMax > 0 ? matchedMax : 0;
  const isUnmatched = maxTokens <= 0;
  const costUsd = sessionUsage?.costUsd ?? latestTurnUsage?.costUsd;

  if (contextWindow) {
    const rawUsed = Math.max(0, contextWindow.usedTokens);
    const usedTokens = maxTokens > 0 ? Math.min(rawUsed, maxTokens) : rawUsed;
    const hasStepBreakdown =
      contextWindow.inputTokens > 0 ||
      contextWindow.outputTokens > 0 ||
      contextWindow.cacheReadTokens > 0 ||
      contextWindow.cacheWriteTokens > 0;
    const turnRaw = latestTurnUsage
      ? Math.max(
          0,
          (latestTurnUsage.inputTokens || 0) +
            (latestTurnUsage.outputTokens || 0) +
            (latestTurnUsage.cacheReadTokens || 0) +
            (latestTurnUsage.cacheWriteTokens || 0),
        )
      : 0;
    const canDeriveFromTurn = !hasStepBreakdown && !contextWindow.compacted && turnRaw > 0;
    const fallbackBreakdown = canDeriveFromTurn
      ? (() => {
          const scale = usedTokens > 0 && turnRaw > usedTokens ? usedTokens / turnRaw : 1;
          return {
            inputTokens: Math.round((latestTurnUsage?.inputTokens || 0) * scale),
            outputTokens: Math.round((latestTurnUsage?.outputTokens || 0) * scale),
            thoughtTokens: contextWindow.thoughtTokens || latestTurnUsage?.thoughtTokens || 0,
            cacheReadTokens: Math.round((latestTurnUsage?.cacheReadTokens || 0) * scale),
            cacheWriteTokens: Math.round((latestTurnUsage?.cacheWriteTokens || 0) * scale),
          };
        })()
      : null;
    return {
      usedTokens,
      maxTokens,
      ...(hasStepBreakdown
        ? {
            inputTokens: contextWindow.inputTokens,
            outputTokens: contextWindow.outputTokens,
            thoughtTokens: contextWindow.thoughtTokens,
            cacheReadTokens: contextWindow.cacheReadTokens,
            cacheWriteTokens: contextWindow.cacheWriteTokens,
          }
        : fallbackBreakdown
          ? fallbackBreakdown
          : contextWindow.thoughtTokens > 0
            ? { thoughtTokens: contextWindow.thoughtTokens }
            : {}),
      costUsd,
      modelDisplayName: resolvedModelMeta?.displayName,
      isEstimatedMax: false,
      isUnmatched,
      compacted: contextWindow.compacted,
    };
  }

  const rawUsed = latestTurnUsage
    ? Math.max(
        0,
        (latestTurnUsage.inputTokens || 0) +
          (latestTurnUsage.outputTokens || 0) +
          (latestTurnUsage.cacheReadTokens || 0) +
          (latestTurnUsage.cacheWriteTokens || 0),
      )
    : 0;
  const usedTokens = maxTokens > 0 ? Math.min(rawUsed, maxTokens) : rawUsed;
  return {
    usedTokens,
    maxTokens,
    ...(latestTurnUsage
      ? {
          inputTokens: latestTurnUsage.inputTokens,
          outputTokens: latestTurnUsage.outputTokens,
          thoughtTokens: latestTurnUsage.thoughtTokens,
          cacheReadTokens: latestTurnUsage.cacheReadTokens,
          cacheWriteTokens: latestTurnUsage.cacheWriteTokens,
        }
      : {}),
    costUsd,
    modelDisplayName: resolvedModelMeta?.displayName,
    isEstimatedMax: false,
    isUnmatched,
    compacted: false,
  };
}

// ==============================
// 私有订阅支持判断与稳定常量
// ==============================

const EMPTY_CONFIG_OPTIONS = [] as const;
const LIVE_PLAN_CANDIDATE_PROVIDERS = new Set([
  'codex',
  'claude-code',
  'antigravity',
  'grok',
  'gemini',
  'copilot',
]);

function normalizeEngineProviderId(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === 'claude_code') return 'claude-code';
  return clean;
}

function resolveEffectiveProviderId(
  propProviderId: string | null | undefined,
  sessionProviderId: string | undefined,
  harnessKind: string | undefined,
): string {
  const fromProp = normalizeEngineProviderId(propProviderId);
  if (fromProp) return fromProp;
  const fromSession = normalizeEngineProviderId(sessionProviderId);
  if (fromSession) return fromSession;
  if (harnessKind === 'HARNESS_KIND_CLAUDE_CODE') return 'claude-code';
  if (harnessKind === 'HARNESS_KIND_CODEX') return 'codex';
  if (harnessKind === 'HARNESS_KIND_PI') return 'pi';
  if (harnessKind === 'HARNESS_KIND_ANTIGRAVITY') return 'antigravity';
  if (harnessKind === 'HARNESS_KIND_BAMBOO') return 'bamboo';
  return '';
}

function resolveEngineSettingsNavigation(
  t: (key: string, options?: Record<string, unknown>) => string,
  effectiveProviderId: string,
  modelId: string,
  harnessDisplayName?: string,
): {
  readonly label: string;
  readonly section: SettingsSectionId;
  readonly focusRowId: string | null;
} {
  if (!effectiveProviderId || effectiveProviderId === 'bamboo') {
    return {
      label: t('contextStrip.navBambooSettings'),
      section: 'models',
      focusRowId: 'settings-row-model-providers',
    };
  }
  const displayName =
    effectiveProviderId === 'codex'
      ? 'Codex'
      : effectiveProviderId === 'claude-code'
        ? 'Claude Code'
        : effectiveProviderId === 'pi'
          ? 'Pi'
          : (harnessDisplayName ?? '').trim() || effectiveProviderId;
  return {
    label: t('contextStrip.navEngineSettings', { name: displayName }),
    section: 'agents',
    focusRowId: buildEngineModelRowId(effectiveProviderId, modelId) || null,
  };
}

// ==============================
// 导出会话底栏组件
// ==============================

/**
 * `[Renderer]` 对话输入舱正下方的极简双端底座带：
 * - 左侧：当前助手套餐剩余额度常驻轻入口与无头额度浮卡；
 * - 右侧：对话态上下文窗口占用环、Token 构成与 `/compact` 压缩。
 */
export const SessionContextStrip: React.FC<SessionContextStripProps> = ({
  mode,
  providerId: propProviderId,
  accountId: propAccountId,
  accountLabel: propAccountLabel,
  onSwitchAccount,
  modelId: propModelId,
  contextUsage,
  modelMetadata: propModelMetadata,
  onCompactContext,
  compactDisabled = false,
  className,
}) => {
  const { t, locale } = useAppTranslation('composer');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const sessionSummary = useSessionStore((s) => s.view.session);
  const sessionUsage = useSessionStore((s) => s.view?.sessionUsage ?? null);
  const latestTurnUsage = useSessionStore((s) => s.view?.latestTurnUsage ?? null);
  const contextWindow = useSessionStore((s) => s.view?.contextWindow ?? null);
  const viewConfigOptions = useSessionStore((s) => s.view?.configOptions ?? EMPTY_CONFIG_OPTIONS);

  const usageUnsupported = useUsageStore((s) => s.unsupportedByOldDaemon);
  const usageOverview = useUsageStore((s) => s.overview);
  const snapshotsByProvider = useUsageStore((s) => s.snapshotsByProvider);
  const refreshingIds = useUsageStore((s) => s.refreshingIds);
  const ensureProviderQuota = useUsageStore((s) => s.ensureProviderQuota);
  const refreshQuota = useUsageStore((s) => s.refreshQuota);

  const [quotaOpen, setQuotaOpen] = React.useState(false);
  const [ctxOpen, setCtxOpen] = React.useState(false);
  const [manualFillOpen, setManualFillOpen] = React.useState(false);
  const [savingBinding, setSavingBinding] = React.useState(false);
  const [bindingError, setBindingError] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const prevTurnStatusRef = React.useRef<string | undefined>(sessionSummary?.turnStatus);
  const mountedRef = React.useRef(true);
  const activeNodeKeyRef = React.useRef('');

  const isWelcome = mode === 'welcome';
  const popSide = isWelcome ? 'bottom' : 'top';
  const nodeKey = activeNodeId || connection.endpointAddress || 'default';

  const effectiveProviderId = resolveEffectiveProviderId(
    propProviderId,
    sessionSummary?.providerId,
    sessionSummary?.harnessKind,
  );
  const currentHarness = React.useMemo(
    () =>
      connection.harnesses.find(
        (h) => h.id.trim().toLowerCase() === effectiveProviderId,
      ) ?? null,
    [connection.harnesses, effectiveProviderId],
  );
  const enabledEngineAccounts = React.useMemo<readonly HarnessAccountSummary__Output[]>(
    () => (currentHarness?.accounts ?? []).filter((acct) => acct.enabled),
    [currentHarness?.accounts],
  );
  const effectiveAccountId = normalizeAccountId(
    propAccountId ?? sessionSummary?.accountId ?? currentHarness?.defaultAccountId,
  );
  const effectiveScopeKey = effectiveProviderId
    ? accountScopeKey(effectiveProviderId, effectiveAccountId)
    : '';
  const effectiveAccountLabel = React.useMemo(() => {
    if (propAccountLabel?.trim()) return propAccountLabel.trim();
    if (
      sessionSummary?.accountLabel?.trim() &&
      normalizeAccountId(sessionSummary.accountId) === effectiveAccountId
    ) {
      return sessionSummary.accountLabel.trim();
    }
    const found = enabledEngineAccounts.find(
      (a) => normalizeAccountId(a.accountId) === effectiveAccountId,
    );
    return (
      found?.label ||
      (effectiveAccountId === 'default'
        ? t('contextStrip.defaultAccountLabel')
        : effectiveAccountId)
    );
  }, [
    effectiveAccountId,
    enabledEngineAccounts,
    propAccountLabel,
    sessionSummary?.accountId,
    sessionSummary?.accountLabel,
    t,
  ]);

  const configModelOptionValue = React.useMemo(() => {
    const opts =
      viewConfigOptions.length > 0 ? viewConfigOptions : sessionSummary?.configOptions ?? [];
    const modelOpt = opts.find(
      (opt) =>
        (opt.category || '').trim().toLowerCase() === 'model' ||
        (opt.id || '').trim().toLowerCase() === 'model',
    );
    return (modelOpt?.currentValue || '').trim();
  }, [sessionSummary?.configOptions, viewConfigOptions]);

  const effectiveModelId = (
    propModelId ||
    sessionSummary?.modelId ||
    configModelOptionValue ||
    ''
  ).trim();
  const isLiveCandidate = LIVE_PLAN_CANDIDATE_PROVIDERS.has(effectiveProviderId);

  const providerSnapshot = React.useMemo(() => {
    if (usageUnsupported || !effectiveProviderId) return null;
    return (
      snapshotsByProvider[effectiveScopeKey] ??
      usageOverview?.providers.find(
        (p) => accountScopeKey(p.providerId, p.accountId) === effectiveScopeKey,
      ) ??
      null
    );
  }, [
    effectiveProviderId,
    effectiveScopeKey,
    snapshotsByProvider,
    usageOverview?.providers,
    usageUnsupported,
  ]);

  const isRefreshingProvider = Boolean(
    effectiveProviderId &&
      (refreshingIds.includes(effectiveScopeKey) || refreshingIds.includes(effectiveProviderId)),
  );

  const otherCachedAccounts = React.useMemo(() => {
    if (!effectiveProviderId || enabledEngineAccounts.length < 2) return [];
    const computeTightest = (snap: ProviderQuotaSnapshotDto | null | undefined): number | null => {
      if (!snap || snap.windows.length === 0) return null;
      let peakUsed = -1;
      for (const w of snap.windows) {
        if (Number.isFinite(w.usedPercent) && w.usedPercent > peakUsed) {
          peakUsed = w.usedPercent;
        }
      }
      if (peakUsed < 0) return null;
      return Math.max(0, Math.min(100, Math.round(100 - peakUsed)));
    };
    return enabledEngineAccounts
      .filter((acct) => normalizeAccountId(acct.accountId) !== effectiveAccountId)
      .map((acct) => {
        const aid = normalizeAccountId(acct.accountId);
        const key = accountScopeKey(effectiveProviderId, aid);
        const snap =
          snapshotsByProvider[key] ??
          usageOverview?.providers.find((p) => accountScopeKey(p.providerId, p.accountId) === key) ??
          null;
        return {
          accountId: aid,
          label: acct.label || (aid === 'default' ? t('contextStrip.defaultAccountLabel') : aid),
          authState: acct.authState,
          scopeKey: key,
          remainingPercent: computeTightest(snap),
          refreshing: refreshingIds.includes(key),
          cooldownRemainingMs: resolveManualRefreshCooldownMs(snap, nowMs),
        };
      });
  }, [
    effectiveAccountId,
    effectiveProviderId,
    enabledEngineAccounts,
    nowMs,
    refreshingIds,
    snapshotsByProvider,
    t,
    usageOverview?.providers,
  ]);

  // 广播浮层遮挡信号（避免 Electron 原生 WebContentsView 穿透弹层）
  const anyLocalPopoverOpen = quotaOpen || ctxOpen;
  React.useEffect(() => {
    if (!anyLocalPopoverOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [anyLocalPopoverOpen]);

  // 选定助手或切节点时受控单账号检查（缺失或超过 5 分钟时自动同步）
  React.useEffect(() => {
    if (!effectiveProviderId || !isLiveCandidate || usageUnsupported) return;
    if (connection.status !== 'connected') return;
    void ensureProviderQuota(effectiveProviderId, {
      accountId: effectiveAccountId,
      force: false,
      maxAgeMs: QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
    });
  }, [
    connection.status,
    effectiveAccountId,
    effectiveProviderId,
    ensureProviderQuota,
    isLiveCandidate,
    nodeKey,
    usageUnsupported,
  ]);

  // 每 30 分钟自动同步一次当前助手剩余额度（遵循单飞、冷却与 429 退避）
  React.useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !effectiveProviderId ||
      !isLiveCandidate ||
      usageUnsupported ||
      connection.status !== 'connected'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (useConnectionStore.getState().connection.status !== 'connected') return;
      setNowMs(Date.now());
      void ensureProviderQuota(effectiveProviderId, {
        accountId: effectiveAccountId,
        force: false,
        maxAgeMs: QUOTA_AUTO_POLL_INTERVAL_MS,
      });
    }, QUOTA_AUTO_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    connection.status,
    effectiveAccountId,
    effectiveProviderId,
    ensureProviderQuota,
    isLiveCandidate,
    nodeKey,
    usageUnsupported,
  ]);

  // 当前会话回合结束时重新核对 Daemon 缓存（新鲜时零上游调用）
  React.useEffect(() => {
    const prev = prevTurnStatusRef.current;
    const curr = sessionSummary?.turnStatus;
    prevTurnStatusRef.current = curr;
    if (
      !effectiveProviderId ||
      !isLiveCandidate ||
      usageUnsupported ||
      connection.status !== 'connected'
    ) {
      return;
    }
    if (prev === 'TURN_STATUS_RUNNING' && curr && curr !== 'TURN_STATUS_RUNNING') {
      void ensureProviderQuota(effectiveProviderId, {
        accountId: effectiveAccountId,
        force: false,
      });
    }
  }, [
    connection.status,
    effectiveAccountId,
    effectiveProviderId,
    ensureProviderQuota,
    isLiveCandidate,
    sessionSummary?.turnStatus,
    usageUnsupported,
  ]);

  // 窗口重获焦点时仅校准本地时钟倒计时，不主动触发上游刷新（未刷新时稳定展示缓存）
  React.useEffect(() => {
    if (typeof window === 'undefined' || !effectiveProviderId || !isLiveCandidate) return;
    const onFocus = () => {
      setNowMs(Date.now());
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [effectiveProviderId, isLiveCandidate]);

  // 到达已知重置时间点时立即更新时钟并触发一次受控刷新（绝不自动恢复 100%）
  React.useEffect(() => {
    if (typeof window === 'undefined' || !providerSnapshot || !effectiveProviderId) return;
    let earliestReset = 0;
    const current = Date.now();
    for (const w of providerSnapshot.windows) {
      if (w.resetsAtUnixMs > current && (earliestReset === 0 || w.resetsAtUnixMs < earliestReset)) {
        earliestReset = w.resetsAtUnixMs;
      }
    }
    if (earliestReset === 0) return;
    const delay = Math.min(earliestReset - current + 500, 60 * 60 * 1000);
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
      if (useConnectionStore.getState().connection.status === 'connected') {
        void ensureProviderQuota(effectiveProviderId, {
          accountId: effectiveAccountId,
          force: false,
        });
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [effectiveAccountId, effectiveProviderId, ensureProviderQuota, providerSnapshot]);

  // 点击打开「查看额度」浮卡时：若上次同步已超过 5 分钟（或尚未同步）立即自动刷新
  React.useEffect(() => {
    if (!quotaOpen) return;
    setNowMs(Date.now());
    if (
      effectiveProviderId &&
      isLiveCandidate &&
      !usageUnsupported &&
      connection.status === 'connected'
    ) {
      void ensureProviderQuota(effectiveProviderId, {
        accountId: effectiveAccountId,
        force: false,
        maxAgeMs: QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
      });
    }
  }, [
    connection.status,
    effectiveAccountId,
    effectiveProviderId,
    ensureProviderQuota,
    isLiveCandidate,
    quotaOpen,
    usageUnsupported,
  ]);

  // 节点切换或卸载时复位局部绑定表单状态，防在途回包串写。
  React.useEffect(() => {
    mountedRef.current = true;
    activeNodeKeyRef.current = nodeKey;
    setManualFillOpen(false);
    setBindingError(null);
    setSavingBinding(false);
    return () => {
      mountedRef.current = false;
    };
  }, [nodeKey]);

  // 上下文浮卡关闭时收起内联手填表单与旧错误提示。
  React.useEffect(() => {
    if (!ctxOpen) {
      setManualFillOpen(false);
      setBindingError(null);
    }
  }, [ctxOpen]);

  const localConfigOptions = React.useMemo(
    () =>
      protoConfigOptionsToSessionConfigOptions(
        viewConfigOptions.length > 0 ? viewConfigOptions : sessionSummary?.configOptions ?? [],
      ),
    [sessionSummary?.configOptions, viewConfigOptions],
  );
  const queryAccountId =
    effectiveProviderId === 'bamboo' || effectiveAccountId === 'default'
      ? ''
      : effectiveAccountId;
  const queryScopeProviderId =
    effectiveProviderId === 'bamboo'
      ? (sessionSummary?.modelProvider ?? '').trim()
      : effectiveProviderId || (sessionSummary?.modelProvider ?? '').trim();

  const fallbackQueries = React.useMemo(
    () =>
      propModelMetadata !== undefined || isWelcome
        ? []
        : collectModelMetadataQueries(
            localConfigOptions,
            queryScopeProviderId,
            {
              providerId: queryScopeProviderId,
              modelId: effectiveModelId || sessionSummary?.modelId,
              accountId: queryAccountId,
            },
            queryAccountId,
          ),
    [
      effectiveModelId,
      isWelcome,
      localConfigOptions,
      propModelMetadata,
      queryAccountId,
      queryScopeProviderId,
      sessionSummary?.modelId,
    ],
  );
  const fallbackMetadataMap = useResolvedModelsMetadata(fallbackQueries, {
    enabled: !isWelcome && propModelMetadata === undefined && connection.status === 'connected',
    nodeKey,
  });
  const resolvedModelMeta = React.useMemo(() => {
    if (propModelMetadata !== undefined) return propModelMetadata;
    if (isWelcome) return null;
    return resolveActiveModelMetadata({
      configOptions: localConfigOptions,
      resolvedByKey: fallbackMetadataMap,
      modelProvider: queryScopeProviderId,
      modelId: effectiveModelId || sessionSummary?.modelId,
      fallbackProviderId: effectiveProviderId,
      accountId: queryAccountId,
    });
  }, [
    effectiveModelId,
    effectiveProviderId,
    fallbackMetadataMap,
    isWelcome,
    localConfigOptions,
    propModelMetadata,
    queryAccountId,
    queryScopeProviderId,
    sessionSummary?.modelId,
  ]);

  const effectiveContextUsage: ContextWindowUsageInfo | null = React.useMemo(() => {
    if (contextUsage !== undefined) return contextUsage;
    if (isWelcome) return null;
    if (!contextWindow && !latestTurnUsage && !sessionUsage) {
      if (resolvedModelMeta && resolvedModelMeta.contextWindow <= 0 && effectiveModelId) {
        return deriveEffectiveContextWindowUsage({
          contextWindow: null,
          latestTurnUsage: null,
          sessionUsage: null,
          resolvedModelMeta,
          providerId: effectiveProviderId,
          modelId: effectiveModelId || sessionSummary?.modelId,
        });
      }
      return null;
    }
    return deriveEffectiveContextWindowUsage({
      contextWindow,
      latestTurnUsage,
      sessionUsage,
      resolvedModelMeta,
      providerId: effectiveProviderId,
      modelId: effectiveModelId || sessionSummary?.modelId,
    });
  }, [
    contextUsage,
    contextWindow,
    effectiveModelId,
    effectiveProviderId,
    isWelcome,
    latestTurnUsage,
    resolvedModelMeta,
    sessionSummary?.modelId,
    sessionUsage,
  ]);

  const isCtxUnmatched = Boolean(
    effectiveContextUsage &&
      (effectiveContextUsage.isUnmatched || effectiveContextUsage.maxTokens <= 0),
  );
  const ctxPct =
    effectiveContextUsage && !isCtxUnmatched && effectiveContextUsage.maxTokens > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              (effectiveContextUsage.usedTokens / effectiveContextUsage.maxTokens) * 100,
            ),
          ),
        )
      : 0;
  const ctxNearLimit = !isCtxUnmatched && ctxPct >= 80;
  const circleCircumference = 2 * Math.PI * 7;
  const strokeDashoffset = circleCircumference * (1 - ctxPct / 100);

  const rawBindingModelValue = (effectiveModelId || resolvedModelMeta?.modelId || '').trim();
  const splitBindingModel = React.useMemo(
    () => splitCompositeModelValue(rawBindingModelValue),
    [rawBindingModelValue],
  );
  const bindingModelId = (splitBindingModel.modelId ?? rawBindingModelValue).trim();
  const bindingScopeProviderId = React.useMemo(() => {
    if (effectiveProviderId === 'bamboo') {
      return (
        splitBindingModel.modelProvider ||
        (sessionSummary?.modelProvider ?? '').trim() ||
        (resolvedModelMeta?.providerId ?? '').trim()
      );
    }
    if (effectiveProviderId) {
      return effectiveProviderId;
    }
    return (
      splitBindingModel.modelProvider ||
      (sessionSummary?.modelProvider ?? '').trim() ||
      (resolvedModelMeta?.providerId ?? '').trim()
    );
  }, [
    effectiveProviderId,
    resolvedModelMeta?.providerId,
    sessionSummary?.modelProvider,
    splitBindingModel.modelProvider,
  ]);
  const bindingAccountId = queryAccountId;

  const engineSettingsNavigation = React.useMemo(
    () =>
      resolveEngineSettingsNavigation(
        t,
        effectiveProviderId,
        bindingModelId,
        currentHarness?.displayName,
      ),
    [bindingModelId, currentHarness?.displayName, effectiveProviderId, t],
  );

  const handleBindCatalogCandidate = React.useCallback(
    async (candidate: ModelCatalogCandidate__Output) => {
      if (!bindingModelId) return;
      const client = getVerdorClient();
      if (typeof client?.upsertModelCatalogBinding !== 'function') {
        setBindingError(t('contextStrip.bindUnsupported'));
        return;
      }
      const expectedNode = activeNodeKeyRef.current;
      setSavingBinding(true);
      setBindingError(null);
      try {
        await client.upsertModelCatalogBinding({
          scopeProviderId: bindingScopeProviderId,
          accountId: bindingAccountId,
          modelId: bindingModelId,
          catalogRef: candidate.catalogRef,
          contextWindow: 0,
        });
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNode) return;
        invalidateModelMetadataCatalog(nodeKey);
        invalidateModelRegistryOverview(nodeKey);
        setManualFillOpen(false);
        useUiStore
          .getState()
          .pushToast(
            t('contextStrip.bindSuccess', {
              modelId: bindingModelId,
              targetName: candidate.displayName || candidate.modelId,
            }),
            'info',
          );
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNode) return;
        if (isConfigRpcUnimplemented(err)) {
          setBindingError(t('contextStrip.bindUnsupported'));
        } else {
          setBindingError(presentError(err).message);
        }
      } finally {
        if (mountedRef.current && activeNodeKeyRef.current === expectedNode) {
          setSavingBinding(false);
        }
      }
    },
    [bindingAccountId, bindingModelId, bindingScopeProviderId, nodeKey, t],
  );

  const handleSaveManualContextWindow = React.useCallback(
    async (tokens: number) => {
      if (!bindingModelId) return;
      const client = getVerdorClient();
      if (typeof client?.upsertModelCatalogBinding !== 'function') {
        setBindingError(t('contextStrip.manualWindowUnsupported'));
        return;
      }
      const expectedNode = activeNodeKeyRef.current;
      setSavingBinding(true);
      setBindingError(null);
      try {
        await client.upsertModelCatalogBinding({
          scopeProviderId: bindingScopeProviderId,
          accountId: bindingAccountId,
          modelId: bindingModelId,
          catalogRef: '',
          contextWindow: tokens,
        });
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNode) return;
        invalidateModelMetadataCatalog(nodeKey);
        invalidateModelRegistryOverview(nodeKey);
        setManualFillOpen(false);
        useUiStore
          .getState()
          .pushToast(
            t('contextStrip.manualWindowSuccess', {
              modelId: bindingModelId,
              limit: formatContextBadgeText(tokens),
            }),
            'info',
          );
      } catch (err) {
        if (!mountedRef.current || activeNodeKeyRef.current !== expectedNode) return;
        if (isConfigRpcUnimplemented(err)) {
          setBindingError(t('contextStrip.manualWindowUnsupported'));
        } else {
          setBindingError(presentError(err).message);
        }
      } finally {
        if (mountedRef.current && activeNodeKeyRef.current === expectedNode) {
          setSavingBinding(false);
        }
      }
    },
    [bindingAccountId, bindingModelId, bindingScopeProviderId, nodeKey, t],
  );

  const handleOpenEngineSettings = React.useCallback(() => {
    setCtxOpen(false);
    useUiStore
      .getState()
      .openSettingsModal(engineSettingsNavigation.section, engineSettingsNavigation.focusRowId);
  }, [engineSettingsNavigation.focusRowId, engineSettingsNavigation.section]);

  const quotaSummary = React.useMemo(
    () =>
      selectRepresentativeQuotaSummary({
        snapshot: providerSnapshot,
        modelId: effectiveModelId,
        nowMs,
      }),
    [effectiveModelId, nowMs, providerSnapshot],
  );

  const windowGroups = React.useMemo(
    () => (providerSnapshot ? groupQuotaWindows(providerSnapshot.windows) : []),
    [providerSnapshot],
  );

  const cooldownRemainingMs = resolveManualRefreshCooldownMs(providerSnapshot, nowMs);
  const isCoolingDown = cooldownRemainingMs > 0;
  const compactCooldownText = formatCooldownRemaining(cooldownRemainingMs, true);
  const fullCooldownText = formatCooldownRemaining(cooldownRemainingMs, false);
  const hasAnyOtherCoolingDown = otherCachedAccounts.some((o) => o.cooldownRemainingMs > 0);

  // 浮卡打开期间维护时钟：存在手动刷新 1 分钟冷却时按秒刷新倒计时，否则 30 秒低频刷新
  React.useEffect(() => {
    if (!quotaOpen || typeof window === 'undefined') return;
    const tickMs = isCoolingDown || hasAnyOtherCoolingDown ? 1_000 : 30_000;
    const timer = window.setInterval(() => setNowMs(Date.now()), tickMs);
    return () => window.clearInterval(timer);
  }, [hasAnyOtherCoolingDown, isCoolingDown, quotaOpen]);

  const handleOpenUsageForProvider = React.useCallback(() => {
    setQuotaOpen(false);
    setCtxOpen(false);
    if (!activeNodeId || typeof window === 'undefined') return;
    const query = effectiveScopeKey
      ? `?provider=${encodeURIComponent(effectiveScopeKey)}`
      : '';
    window.location.hash = `#/nodes/${encodeURIComponent(activeNodeId)}/usage${query}`;
  }, [activeNodeId, effectiveScopeKey]);

  const handleManualRefreshQuota = React.useCallback(() => {
    if (!effectiveProviderId || isRefreshingProvider || isCoolingDown) return;
    void refreshQuota(effectiveProviderId, true, effectiveAccountId);
  }, [effectiveAccountId, effectiveProviderId, isCoolingDown, isRefreshingProvider, refreshQuota]);

  const showLeftQuota =
    !usageUnsupported &&
    Boolean(effectiveProviderId) &&
    (quotaSummary.kind !== 'none' || (isLiveCandidate && isRefreshingProvider));

  const renderLeftQuotaTrigger = () => {
    if (!showLeftQuota) return null;

    if (quotaSummary.kind === 'none' && isRefreshingProvider) {
      return (
        <span
          data-slot="context-strip-quota-loading"
          className="inline-flex h-6 items-center gap-1.5 px-2 text-[11.5px] text-muted-foreground"
        >
          <RefreshCw className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('contextStrip.loadingQuota')}</span>
        </span>
      );
    }

    const displayName = providerSnapshot?.displayName || effectiveProviderId;
    let planPrefix = '';
    let primaryText = '';
    let hoverSummary = displayName;
    let triggerSurfaceClass =
      'bg-foreground/[0.045] text-muted-foreground hover:bg-accent/75 hover:text-foreground';
    let barFillClass = 'bg-foreground/70';
    let windowLabelClass = 'text-muted-foreground';
    let percentTextClass = 'text-foreground';
    let statusDotClass = 'bg-muted-foreground/55';
    let barFillWidth = 0;

    switch (quotaSummary.kind) {
      case 'window': {
        planPrefix = quotaSummary.planLabel;
        primaryText = t('contextStrip.windowRemaining', {
          window: quotaSummary.windowLabel,
          remaining: quotaSummary.remainingText,
        });
        barFillWidth =
          quotaSummary.remainingPercent <= 0
            ? 0
            : Math.max(8, Math.min(100, quotaSummary.remainingPercent));
        const resetHint = formatResetDisplay(quotaSummary.window.resetsAtUnixMs, nowMs);
        hoverSummary = [
          displayName,
          planPrefix,
          primaryText,
          quotaSummary.statusLabel,
          resetHint,
        ]
          .filter(Boolean)
          .join(' · ');
        if (quotaSummary.severity.tier === 'critical') {
          triggerSurfaceClass = 'bg-destructive/10 text-destructive hover:bg-destructive/16';
          barFillClass = 'bg-destructive';
          windowLabelClass = 'text-destructive/85';
          percentTextClass = 'text-destructive';
        } else if (quotaSummary.emphasized || quotaSummary.severity.tier === 'warning') {
          triggerSurfaceClass =
            'bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/16';
          barFillClass = 'bg-[var(--verdor-amber)]';
          windowLabelClass = 'text-[var(--verdor-amber)]/85';
          percentTextClass = 'text-[var(--verdor-amber)]';
        }
        break;
      }
      case 'inspect_groups':
      case 'stale': {
        planPrefix = quotaSummary.planLabel;
        primaryText = quotaSummary.label;
        hoverSummary = [displayName, planPrefix, primaryText].filter(Boolean).join(' · ');
        break;
      }
      case 'pay_as_you_go':
      case 'local_only':
      case 'auth_expired':
      case 'unavailable': {
        primaryText = quotaSummary.label;
        hoverSummary = `${displayName} · ${primaryText}`;
        if (quotaSummary.kind === 'auth_expired') {
          triggerSurfaceClass = 'bg-destructive/10 text-destructive hover:bg-destructive/16';
          statusDotClass = 'bg-destructive';
        }
        break;
      }
      default:
        return null;
    }

    return (
      <Popover.Root open={quotaOpen} onOpenChange={setQuotaOpen}>
        <Popover.Trigger
          type="button"
          data-slot="context-strip-quota-trigger"
          data-quota-kind={quotaSummary.kind}
          aria-label={hoverSummary}
          title={hoverSummary}
          className={cn(
            'inline-flex h-6 max-w-full items-center gap-1.5 rounded-full px-2 text-[11.5px] tabular tx-fast cursor-pointer',
            triggerSurfaceClass,
          )}
        >
          {quotaSummary.kind === 'window' ? (
            <>
              <span
                data-slot="context-strip-quota-mini-bar"
                aria-hidden="true"
                className="relative h-[5px] w-6 shrink-0 overflow-hidden rounded-full bg-foreground/15 dark:bg-foreground/18"
              >
                <span
                  className={cn('block h-full rounded-full', barFillClass)}
                  style={{ width: `${barFillWidth}%` }}
                />
              </span>
              <span
                data-slot="context-strip-quota-window-label"
                className={cn('shrink-0 truncate', windowLabelClass)}
              >
                {quotaSummary.windowLabel}
              </span>
              <span
                data-slot="context-strip-quota-percent"
                className={cn('shrink-0 font-mono font-medium', percentTextClass)}
              >
                {quotaSummary.remainingText}
              </span>
            </>
          ) : (
            <>
              <span
                data-slot="context-strip-quota-status-indicator"
                aria-hidden="true"
                className={cn(
                  quotaSummary.kind === 'inspect_groups'
                    ? 'inline-flex h-[5px] w-5 shrink-0 items-center gap-[2px]'
                    : 'size-1.5 shrink-0 rounded-full',
                  quotaSummary.kind === 'inspect_groups' ? '' : statusDotClass,
                )}
              >
                {quotaSummary.kind === 'inspect_groups' ? (
                  <>
                    <span className="h-full flex-1 rounded-full bg-foreground/25" />
                    <span className="h-full flex-1 rounded-full bg-foreground/15" />
                  </>
                ) : null}
              </span>
              <span className="truncate font-medium">{primaryText}</span>
            </>
          )}
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Positioner
            side={popSide}
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="z-[var(--z-popover)]"
          >
            <Popover.Popup
              role="dialog"
              aria-label={t('contextStrip.quotaDialogAriaLabel', { name: displayName })}
              data-slot="context-strip-quota-popover"
              className="composer-baseui-popup popover-glass w-[min(360px,calc(100vw-24px))] max-h-[min(420px,calc(100svh-120px))] overflow-y-auto rounded-xl border border-[var(--popover-border)] p-3 text-[12px] text-popover-foreground outline-none select-none"
            >
              {/* 顶行：助手名（多账号时含账号别名）+ 套餐铭牌 + 关闭按钮 */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {enabledEngineAccounts.length >= 2
                      ? `${displayName} · ${effectiveAccountLabel}`
                      : displayName}
                  </span>
                  {providerSnapshot?.planLabel ? (
                    <span className="shrink-0 rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-secondary-foreground">
                      {providerSnapshot.planLabel}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  data-slot="context-strip-quota-close"
                  aria-label={t('contextStrip.closeQuotaAriaLabel')}
                  onClick={() => setQuotaOpen(false)}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3.5" strokeWidth={1.8} />
                </button>
              </div>

              {/* 分组/过期/降级说明 */}
              {quotaSummary.kind === 'inspect_groups' ? (
                <p
                  data-slot="context-strip-quota-group-note"
                  className="mt-2 rounded-lg bg-muted/55 px-2.5 py-1.5 text-[11.5px] leading-snug text-muted-foreground"
                >
                  {providerSnapshot?.windowsComplete === null
                    ? t('contextStrip.groupNoteLegacy')
                    : t('contextStrip.groupNoteUnconfirmed')}
                </p>
              ) : null}

              {providerSnapshot &&
              (providerSnapshot.fetchStatus === 'stale' ||
                providerSnapshot.fetchStatus === 'rate_limited' ||
                providerSnapshot.windowsComplete === false) ? (
                <p
                  data-slot="context-strip-quota-stale-note"
                  className="mt-2 rounded-lg bg-[var(--verdor-amber)]/10 px-2.5 py-1.5 text-[11.5px] leading-snug text-[var(--verdor-amber)]"
                >
                  {providerSnapshot.fetchStatus === 'rate_limited'
                    ? buildRateLimitNotice(providerSnapshot.cooldownUntilUnixMs, nowMs)
                    : providerSnapshot.windowsComplete === false &&
                        providerSnapshot.fetchStatus === 'ok'
                      ? t('contextStrip.partialWindowsNote')
                      : t('contextStrip.staleNote')}
                </p>
              ) : null}

              {/* 主体：纯 CSS 剩余进度条或无窗口说明 */}
              {providerSnapshot && windowGroups.length > 0 ? (
                <div className="mt-2.5 space-y-3">
                  {windowGroups.map((group) => (
                    <section
                      key={group.groupId || group.groupName || 'account'}
                      data-slot="context-strip-quota-group"
                      className="space-y-2 border-t border-border/60 pt-2 first:border-t-0 first:pt-0"
                    >
                      {group.groupName ? (
                        <div className="text-[11px] font-medium text-muted-foreground">
                          {group.groupName}
                        </div>
                      ) : null}
                      {group.windows.map((win) => {
                        const remPct = computeRemainingPercent(win.usedPercent);
                        const remText = formatRemainingPercent(win.usedPercent);
                        const statusText = getRemainingStatusText(win.usedPercent);
                        const sev = getQuotaSeverityMeta(win.usedPercent);
                        const staleRow =
                          providerSnapshot.fetchStatus === 'stale' ||
                          providerSnapshot.fetchStatus === 'rate_limited';
                        return (
                          <div
                            key={`${group.groupId}:${win.windowId}:${win.label}`}
                            data-slot="context-strip-quota-window"
                            className="space-y-1"
                          >
                            <div className="flex items-baseline justify-between gap-2 tabular">
                              <span className="truncate text-[12px] text-foreground">
                                {formatQuotaWindowLabel(win)}
                              </span>
                              <span
                                className={cn(
                                  'shrink-0 font-mono text-[11.5px] font-medium',
                                  staleRow ? 'text-muted-foreground' : sev.textClass,
                                )}
                              >
                                {statusText && !staleRow ? `${statusText} · ` : ''}
                                {t('contextStrip.windowRemainingRow', { remaining: remText })}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className={cn(
                                  'h-full rounded-full',
                                  staleRow ? 'bg-muted-foreground/45' : sev.barClass,
                                )}
                                style={{ width: `${remPct}%` }}
                              />
                            </div>
                            <div className="text-[11px] text-muted-foreground tabular">
                              {formatResetDisplay(win.resetsAtUnixMs, nowMs)}
                            </div>
                          </div>
                        );
                      })}
                    </section>
                  ))}
                </div>
              ) : (
                <p
                  data-slot="context-strip-quota-empty-note"
                  className="mt-2.5 rounded-lg bg-muted/50 px-2.5 py-2 text-[11.5px] text-muted-foreground"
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

              {/* 多账号场景：只读缓存的其他账号余量列表（打开绝不自动群刷）+ 低余量一键换号继续 CTA */}
              {otherCachedAccounts.length > 0 ? (() => {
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
                    className="mt-3 space-y-2 border-t border-border/70 pt-2.5"
                  >
                    {bestSwitchCandidate ? (
                      <button
                        type="button"
                        data-slot="context-strip-switch-account-cta"
                        onClick={() => {
                          setQuotaOpen(false);
                          onSwitchAccount?.({
                            accountId: bestSwitchCandidate.accountId,
                            label: bestSwitchCandidate.label,
                          });
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-primary/35 bg-primary/10 px-2.5 py-2 text-left text-[11.5px] font-medium text-primary tx-fast hover:bg-primary/15 cursor-pointer"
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
                          className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-[11.5px]"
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
                              onClick={() =>
                                void refreshQuota(effectiveProviderId, true, other.accountId)
                              }
                              className="inline-flex size-5 items-center justify-center rounded text-muted-foreground tx-fast hover:bg-accent hover:text-foreground cursor-pointer disabled:opacity-45"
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
                                  setQuotaOpen(false);
                                  onSwitchAccount({
                                    accountId: other.accountId,
                                    label: other.label,
                                  });
                                }}
                                className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-primary tx-fast hover:bg-primary/10 cursor-pointer"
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
              })() : null}

              {/* 底栏：上次同步时间 + 受控刷新 + 查看全部用量 */}
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2 text-[11px]">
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
                      onClick={handleManualRefreshQuota}
                      title={
                        isCoolingDown
                          ? t('contextStrip.cooldownRefreshTitle', { remaining: fullCooldownText })
                          : t('contextStrip.refreshCurrentTitle')
                      }
                      className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                    >
                      <RefreshCw
                        className={cn('size-3', isRefreshingProvider && 'spin-slow')}
                        strokeWidth={1.8}
                      />
                      <span>{isCoolingDown ? compactCooldownText : t('contextStrip.refreshAction')}</span>
                    </button>
                  ) : null}
                  {activeNodeId ? (
                    <button
                      type="button"
                      data-slot="context-strip-quota-all-link"
                      onClick={handleOpenUsageForProvider}
                      className="inline-flex h-6 items-center rounded-md px-1.5 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:underline"
                    >
                      {t('contextStrip.viewAllUsage')}
                    </button>
                  ) : null}
                </div>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    );
  };

  const ctxTitle = effectiveContextUsage
    ? isCtxUnmatched
      ? effectiveContextUsage.usedTokens > 0
        ? t('contextStrip.ctxTitleUnmatchedUsed', {
            used: formatCompactTokenCount(effectiveContextUsage.usedTokens),
          })
        : t('contextStrip.ctxTitleUnmatched')
      : t('contextStrip.ctxTitleMatched', {
          percent: ctxPct,
          used: formatCompactTokenCount(effectiveContextUsage.usedTokens),
          max: formatCompactTokenCount(effectiveContextUsage.maxTokens),
          thoughtSuffix:
            (effectiveContextUsage.thoughtTokens ?? 0) > 0
              ? t('contextStrip.ctxTitleThoughtSuffix', {
                  thought: formatCompactTokenCount(effectiveContextUsage.thoughtTokens ?? 0),
                })
              : '',
        })
    : '';

  return (
    <div
      data-slot="session-context-strip"
      data-mode={mode}
      className={cn(
        'flex min-h-[26px] items-center justify-between gap-2 px-1.5 pt-1.5 text-[11.5px] text-muted-foreground select-none',
        className,
      )}
    >
      {/* 底栏左侧：独立套餐剩余额度与浮卡（零项目/技能重复控件） */}
      <div data-slot="context-strip-left" className="flex min-w-0 items-center gap-1">
        {renderLeftQuotaTrigger()}
      </div>

      {/* 底栏右侧：对话态最右端极简上下文占比与进度环（未识别上限时仅展示紧凑已用 Token，不伪造百分比与圆环） */}
      {!isWelcome && effectiveContextUsage ? (
        <div data-slot="context-strip-right" className="ml-auto flex shrink-0 items-center gap-1">
          <Popover.Root open={ctxOpen} onOpenChange={setCtxOpen}>
            <Popover.Trigger
              type="button"
              data-slot="context-strip-window-trigger"
              data-unmatched={isCtxUnmatched ? 'true' : undefined}
              aria-label={ctxTitle}
              title={ctxTitle}
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-full px-2 font-mono text-[11.5px] font-medium tabular tx-fast cursor-pointer hover:bg-accent/75',
                ctxNearLimit
                  ? 'text-[var(--verdor-amber)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {isCtxUnmatched ? (
                effectiveContextUsage.usedTokens > 0 ? (
                  <span data-slot="context-strip-window-used">
                    {formatCompactTokenCount(effectiveContextUsage.usedTokens)}
                  </span>
                ) : (
                  <span
                    data-slot="context-strip-window-unmatched"
                    className="font-sans text-[11px] text-[var(--verdor-amber)]"
                  >
                    {t('contextStrip.unmatchedBadge')}
                  </span>
                )
              ) : (
                <>
                  <span data-slot="context-strip-window-percent">{ctxPct}%</span>
                  <svg
                    data-slot="context-strip-window-ring"
                    className="size-3.5 shrink-0 -rotate-90"
                    viewBox="0 0 20 20"
                    aria-hidden="true"
                  >
                    <circle
                      cx="10"
                      cy="10"
                      r="7"
                      fill="none"
                      stroke="currentColor"
                      strokeOpacity="0.22"
                      strokeWidth="2.8"
                    />
                    <circle
                      cx="10"
                      cy="10"
                      r="7"
                      fill="none"
                      stroke={ctxNearLimit ? 'var(--verdor-amber)' : 'var(--primary)'}
                      strokeWidth="2.8"
                      strokeDasharray={String(circleCircumference)}
                      strokeDashoffset={strokeDashoffset}
                      strokeLinecap="round"
                    />
                  </svg>
                </>
              )}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner
                side="top"
                align="end"
                sideOffset={6}
                collisionPadding={12}
                className="z-[var(--z-popover)]"
              >
                <Popover.Popup
                  data-slot="context-strip-window-popover"
                  className={cn(
                    'composer-baseui-popup popover-glass overflow-hidden rounded-xl border border-[var(--popover-border)] p-3 text-[12px] text-popover-foreground outline-none select-none',
                    manualFillOpen
                      ? 'w-[min(348px,calc(100vw-24px))]'
                      : 'w-[min(296px,calc(100vw-24px))]',
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                      <span className="font-medium">{t('contextStrip.windowHeader')}</span>
                      {effectiveContextUsage.compacted ? (
                        <span
                          data-slot="context-strip-compacted-badge"
                          className="shrink-0 text-[11px] font-medium text-primary"
                        >
                          {t('contextStrip.compactedBadge')}
                        </span>
                      ) : null}
                    </div>
                    {isCtxUnmatched ? (
                      <span
                        data-slot="context-strip-unmatched-badge"
                        className="shrink-0 rounded-md bg-[var(--verdor-amber)]/14 px-1.5 py-0.5 text-[11px] font-medium text-[var(--verdor-amber)]"
                      >
                        {t('contextStrip.unmatchedBadge')}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          'shrink-0 font-mono text-[13px] font-semibold tabular',
                          ctxNearLimit ? 'text-amber' : 'text-primary',
                        )}
                      >
                        {ctxPct}%
                      </span>
                    )}
                  </div>

                  {isCtxUnmatched ? (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular">
                        <span data-slot="context-strip-unmatched-used">
                          {t('contextStrip.unmatchedUsed', {
                            used: formatNumberIntl(effectiveContextUsage.usedTokens, { locale }),
                          })}
                        </span>
                        {typeof effectiveContextUsage.costUsd === 'number' &&
                        effectiveContextUsage.costUsd > 0 ? (
                          <span className="text-foreground/85">
                            ${effectiveContextUsage.costUsd.toFixed(4)}
                          </span>
                        ) : null}
                      </div>
                      <p
                        data-slot="context-strip-unmatched-guide"
                        className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11.5px] leading-snug text-muted-foreground"
                      >
                        {t('contextStrip.unmatchedGuide')}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            'h-full rounded-full',
                            ctxNearLimit ? 'bg-amber' : 'bg-primary',
                          )}
                          style={{ width: `${ctxPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular">
                        <span>
                          {formatNumberIntl(effectiveContextUsage.usedTokens, { locale })} /{' '}
                          {formatNumberIntl(effectiveContextUsage.maxTokens, { locale })}
                        </span>
                        {typeof effectiveContextUsage.costUsd === 'number' &&
                        effectiveContextUsage.costUsd > 0 ? (
                          <span className="text-foreground/85">
                            ${effectiveContextUsage.costUsd.toFixed(4)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {(() => {
                    const metaParts: string[] = [];
                    if (effectiveContextUsage.modelDisplayName) {
                      metaParts.push(effectiveContextUsage.modelDisplayName);
                    }
                    if (resolvedModelMeta) {
                      if (resolvedModelMeta.reasoning) metaParts.push(t('contextStrip.capReasoning'));
                      if (
                        resolvedModelMeta.inputModalities.some((m) => m.toLowerCase() === 'image')
                      ) {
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
                        title={metaParts.join(' · ')}
                        className="mt-2 truncate text-[11px] text-muted-foreground"
                      >
                        {metaParts.join(' · ')}
                      </div>
                    );
                  })()}

                  {effectiveContextUsage.inputTokens !== undefined ||
                  effectiveContextUsage.outputTokens !== undefined ||
                  effectiveContextUsage.thoughtTokens !== undefined ||
                  effectiveContextUsage.cacheReadTokens !== undefined ? (
                    <div
                      data-slot="context-strip-token-breakdown"
                      className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/45 px-3 py-2.5 tabular"
                    >
                      <div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {t('contextStrip.breakdownInput')}
                        </div>
                        <div className="mt-0.5 font-mono text-[12px] font-medium text-foreground">
                          {formatNumberIntl(effectiveContextUsage.inputTokens ?? 0, { locale })}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {t('contextStrip.breakdownOutput')}
                        </div>
                        <div className="mt-0.5 font-mono text-[12px] font-medium text-foreground">
                          {formatNumberIntl(effectiveContextUsage.outputTokens ?? 0, { locale })}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {t('contextStrip.breakdownThought')}
                        </div>
                        <div
                          data-slot="context-strip-thought-tokens"
                          className={cn(
                            'mt-0.5 font-mono text-[12px] font-medium',
                            (effectiveContextUsage.thoughtTokens ?? 0) > 0
                              ? 'font-semibold text-primary'
                              : 'text-foreground',
                          )}
                        >
                          {formatNumberIntl(effectiveContextUsage.thoughtTokens ?? 0, { locale })}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {t('contextStrip.breakdownCacheRead')}
                        </div>
                        <div className="mt-0.5 font-mono text-[12px] font-medium text-foreground">
                          {formatNumberIntl(effectiveContextUsage.cacheReadTokens ?? 0, { locale })}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {isCtxUnmatched ? (
                    <div data-slot="context-strip-unmatched-actions" className="mt-2.5 space-y-1.5">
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
                          onConfirm={handleSaveManualContextWindow}
                          onCancel={() => setManualFillOpen(false)}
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
                          onSelectCandidate={handleBindCatalogCandidate}
                          onRequestManualFill={() => setManualFillOpen(true)}
                          trigger={
                            <button
                              type="button"
                              data-slot="context-strip-match-model-btn"
                              disabled={savingBinding}
                              className="flex h-7.5 w-full items-center justify-between gap-2 rounded-lg bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:bg-primary/90 disabled:opacity-50"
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
                        onClick={handleOpenEngineSettings}
                        className="flex h-7 w-full items-center justify-between gap-2 rounded-lg px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <span className="truncate">{engineSettingsNavigation.label}</span>
                        <ArrowRight className="size-3.5 shrink-0" strokeWidth={1.8} />
                      </button>
                    </div>
                  ) : null}

                  {onCompactContext ? (
                    <div className="-mx-1.5 mt-2 -mb-1.5">
                      <PopoverActionRow
                        disabled={compactDisabled}
                        data-slot="context-strip-compact-btn"
                        onClick={() => {
                          setCtxOpen(false);
                          onCompactContext();
                        }}
                        icon={<Minimize2 className="size-3.5 text-primary" strokeWidth={1.8} />}
                        trailing={
                          <span className="font-mono text-[10.5px] text-muted-foreground">
                            /compact
                          </span>
                        }
                      >
                        {t('contextStrip.compactContext')}
                      </PopoverActionRow>
                    </div>
                  ) : null}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        </div>
      ) : null}
    </div>
  );
};
SessionContextStrip.displayName = 'SessionContextStrip';

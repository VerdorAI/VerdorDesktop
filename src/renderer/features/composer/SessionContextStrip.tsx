/**
 * `[Renderer]` 对话输入舱底栏（`design/0066`、`design/0069`）：右下角统一合并展示当前模型套餐剩余额度与上下文窗口占用，悬停预览 / 点击固定打开合并浮卡。
 *
 * @remarks
 * - 项目挂载与 Skill（技能）管理已统一收口至顶部 {@link TitleBar}，本底栏零项目/技能重复入口；
 * - 套餐剩余额度与上下文窗口合并为右下角单一入口，触发器左侧显示当前模型最紧窗口余量、右侧显示「圆环在左 + 百分比在右」上下文占比；
 * - 浮卡内仅呈现当前模型对应的套餐限额池（自动过滤其他模型分组），并保留未识别上限原地匹配、`/compact` 压缩与多账号切号闭环；
 * - 基于 `@base-ui/react/popover` 与纯 CSS 渲染，严禁引入 `echarts` 到对话首屏，并遵守 `spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { RefreshCw } from 'lucide-react';
import {
  accountScopeKey,
  normalizeAccountId,
  type HarnessAccountSummary__Output,
  type ModelCatalogCandidate__Output,
  type ProviderQuotaSnapshotDto,
} from '@shared/types/index';
import type {
  ContextCompositionSummary,
  ContextWindowSummary,
  SessionUsageSummary,
} from '@/entities/timeline';
import { isConfigRpcUnimplemented } from '@/features/settings/components/modelProviderUtils';
import {
  buildEngineModelRowId,
  invalidateModelRegistryOverview,
} from '@/features/settings/hooks/useModelRegistryOverview';
import {
  formatCooldownRemaining,
  formatResetDisplay,
  QUOTA_AUTO_POLL_INTERVAL_MS,
  QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
  resolveManualRefreshCooldownMs,
  selectApplicableQuotaWindowGroups,
  selectRepresentativeQuotaSummary,
} from '@/features/usage/usageHelpers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveContextUsageSeverity } from '@/lib/contextUsageSeverity';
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
import { SessionUsageContextCard } from './SessionUsageContextCard';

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
  /** 六大分类上下文内容构成拆解（`design/0095`，旧版守护进程未下发时为空）。 */
  readonly composition?: ContextCompositionSummary | null;
}

/**
 * {@link SessionContextStrip} 组件输入属性。
 */
export interface SessionContextStripProps {
  /** 当前阶段：欢迎态仅渲染左侧套餐剩余额度，对话态右侧独立渲染上下文占用与压缩。 */
  mode: 'welcome' | 'chat';
  /** 当前活跃会话 ID（欢迎态为 `null`）。 */
  sessionId?: string | null;
  /** 可选目标运行设备 ID（多设备下用于隔离模型元信息解析、绑定写回与设备状态判断）。 */
  targetNodeId?: string | null;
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
  /** 底栏左侧可选轻量扩展槽位（如会话执行计划胶囊），窗口收窄时优先收缩不挤压右侧额度区。 */
  leftSlot?: React.ReactNode;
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
      ...(contextWindow.composition ? { composition: contextWindow.composition } : {}),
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
 * - 左侧：预留轻量扩展槽位（如会话执行计划胶囊，默认留白）；
 * - 右侧：当前助手套餐剩余额度与对话态上下文窗口占用统一合并胶囊及无头浮卡。
 */
export const SessionContextStrip: React.FC<SessionContextStripProps> = ({
  mode,
  targetNodeId: propTargetNodeId,
  providerId: propProviderId,
  accountId: propAccountId,
  accountLabel: propAccountLabel,
  onSwitchAccount,
  modelId: propModelId,
  contextUsage,
  modelMetadata: propModelMetadata,
  onCompactContext,
  compactDisabled = false,
  leftSlot,
  className,
}) => {
  const { t } = useAppTranslation('composer');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const devicesById = useConnectionStore((s) => s.devicesById);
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

  const [pinnedOpen, setPinnedOpen] = React.useState(false);
  const [hoverOpen, setHoverOpen] = React.useState(false);
  const panelOpen = pinnedOpen || hoverOpen;
  const pinnedOpenRef = React.useRef(pinnedOpen);
  const hoverOpenRef = React.useRef(hoverOpen);
  pinnedOpenRef.current = pinnedOpen;
  hoverOpenRef.current = hoverOpen;
  const hoverOpenTimerRef = React.useRef<number | null>(null);
  const hoverCloseTimerRef = React.useRef<number | null>(null);
  const [manualFillOpen, setManualFillOpen] = React.useState(false);
  const [savingBinding, setSavingBinding] = React.useState(false);
  const [bindingError, setBindingError] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const prevTurnStatusRef = React.useRef<string | undefined>(sessionSummary?.turnStatus);
  const mountedRef = React.useRef(true);
  const activeNodeKeyRef = React.useRef('');

  const clearHoverTimers = React.useCallback(() => {
    if (typeof window === 'undefined') return;
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => () => clearHoverTimers(), [clearHoverTimers]);

  const closePanel = React.useCallback(() => {
    clearHoverTimers();
    setPinnedOpen(false);
    setHoverOpen(false);
  }, [clearHoverTimers]);

  const handlePopoverOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails?: { readonly reason?: string }) => {
      clearHoverTimers();
      if (nextOpen) {
        setPinnedOpen(true);
        setHoverOpen(false);
        return;
      }
      if (
        eventDetails?.reason === 'trigger-press' &&
        hoverOpenRef.current &&
        !pinnedOpenRef.current
      ) {
        // 悬停预览态下点击触发器：直接升格为点击锁定而不误关闭
        setPinnedOpen(true);
        setHoverOpen(false);
        return;
      }
      setPinnedOpen(false);
      setHoverOpen(false);
    },
    [clearHoverTimers],
  );

  const handleHoverEnterTrigger = React.useCallback(() => {
    if (typeof window === 'undefined') return;
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (pinnedOpenRef.current || hoverOpenRef.current) return;
    if (hoverOpenTimerRef.current !== null) return;
    hoverOpenTimerRef.current = window.setTimeout(() => {
      hoverOpenTimerRef.current = null;
      if (!pinnedOpenRef.current) {
        setHoverOpen(true);
      }
    }, 240);
  }, []);

  const handleHoverEnterPopup = React.useCallback(() => {
    if (typeof window === 'undefined') return;
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const handleHoverLeave = React.useCallback(() => {
    if (typeof window === 'undefined') return;
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (pinnedOpenRef.current || !hoverOpenRef.current) return;
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      if (!pinnedOpenRef.current) {
        setHoverOpen(false);
      }
    }, 180);
  }, []);

  const isWelcome = mode === 'welcome';
  const popSide = isWelcome ? 'bottom' : 'top';
  const effectiveTargetNodeId = (propTargetNodeId ?? '').trim() || activeNodeId || '';
  const targetDevice = effectiveTargetNodeId ? (devicesById[effectiveTargetNodeId] ?? null) : null;
  const effectiveHarnesses = targetDevice ? targetDevice.harnesses : connection.harnesses;
  const effectiveConnected = targetDevice
    ? targetDevice.status === 'connected'
    : connection.status === 'connected';
  const nodeKey = effectiveTargetNodeId || connection.endpointAddress || 'default';

  const effectiveProviderId = resolveEffectiveProviderId(
    propProviderId,
    sessionSummary?.providerId,
    sessionSummary?.harnessKind,
  );
  const currentHarness = React.useMemo(
    () =>
      effectiveHarnesses.find(
        (h) => h.id.trim().toLowerCase() === effectiveProviderId,
      ) ?? null,
    [effectiveHarnesses, effectiveProviderId],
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
  React.useEffect(() => {
    if (!panelOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [panelOpen]);

  // 选定助手或切节点时受控单账号检查（缺失或超过 5 分钟时自动同步）
  React.useEffect(() => {
    if (!effectiveProviderId || !isLiveCandidate || usageUnsupported) return;
    if (!effectiveConnected) return;
    void ensureProviderQuota(effectiveProviderId, {
      accountId: effectiveAccountId,
      force: false,
      maxAgeMs: QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
    });
  }, [
    effectiveConnected,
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
      !effectiveConnected
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      const connState = useConnectionStore.getState();
      const targetDev = effectiveTargetNodeId ? connState.devicesById[effectiveTargetNodeId] : null;
      const liveConnected = targetDev
        ? targetDev.status === 'connected'
        : connState.connection.status === 'connected';
      if (!liveConnected) return;
      setNowMs(Date.now());
      void ensureProviderQuota(effectiveProviderId, {
        accountId: effectiveAccountId,
        force: false,
        maxAgeMs: QUOTA_AUTO_POLL_INTERVAL_MS,
      });
    }, QUOTA_AUTO_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    effectiveConnected,
    effectiveAccountId,
    effectiveProviderId,
    effectiveTargetNodeId,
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
      !effectiveConnected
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
    effectiveConnected,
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
      const connState = useConnectionStore.getState();
      const targetDev = effectiveTargetNodeId ? connState.devicesById[effectiveTargetNodeId] : null;
      const liveConnected = targetDev
        ? targetDev.status === 'connected'
        : connState.connection.status === 'connected';
      if (liveConnected) {
        void ensureProviderQuota(effectiveProviderId, {
          accountId: effectiveAccountId,
          force: false,
        });
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    effectiveAccountId,
    effectiveProviderId,
    effectiveTargetNodeId,
    ensureProviderQuota,
    providerSnapshot,
  ]);

  // 打开合并浮卡时：若上次同步已超过 5 分钟（或尚未同步）立即自动刷新
  React.useEffect(() => {
    if (!panelOpen) return;
    setNowMs(Date.now());
    if (
      effectiveProviderId &&
      isLiveCandidate &&
      !usageUnsupported &&
      effectiveConnected
    ) {
      void ensureProviderQuota(effectiveProviderId, {
        accountId: effectiveAccountId,
        force: false,
        maxAgeMs: QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
      });
    }
  }, [
    effectiveConnected,
    effectiveAccountId,
    effectiveProviderId,
    ensureProviderQuota,
    isLiveCandidate,
    panelOpen,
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

  // 合并浮卡关闭时收起内联手填表单与旧错误提示。
  React.useEffect(() => {
    if (!panelOpen) {
      setManualFillOpen(false);
      setBindingError(null);
    }
  }, [panelOpen]);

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
    enabled: !isWelcome && propModelMetadata === undefined && effectiveConnected,
    nodeKey,
    targetNodeId: effectiveTargetNodeId || undefined,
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
  const ctxSeverity = resolveContextUsageSeverity(ctxPct, isCtxUnmatched);
  const ctxNearLimit = ctxSeverity !== 'normal';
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
      const baseClient = getVerdorClient();
      const client =
        effectiveTargetNodeId && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(effectiveTargetNodeId)
          : baseClient;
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
    [bindingAccountId, bindingModelId, bindingScopeProviderId, effectiveTargetNodeId, nodeKey, t],
  );

  const handleSaveManualContextWindow = React.useCallback(
    async (tokens: number) => {
      if (!bindingModelId) return;
      const baseClient = getVerdorClient();
      const client =
        effectiveTargetNodeId && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(effectiveTargetNodeId)
          : baseClient;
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
    [bindingAccountId, bindingModelId, bindingScopeProviderId, effectiveTargetNodeId, nodeKey, t],
  );

  const handleOpenEngineSettings = React.useCallback(() => {
    closePanel();
    useUiStore
      .getState()
      .openSettingsModal(engineSettingsNavigation.section, engineSettingsNavigation.focusRowId);
  }, [closePanel, engineSettingsNavigation.focusRowId, engineSettingsNavigation.section]);

  const quotaSummary = React.useMemo(
    () =>
      selectRepresentativeQuotaSummary({
        snapshot: providerSnapshot,
        modelId: effectiveModelId,
        nowMs,
      }),
    [effectiveModelId, nowMs, providerSnapshot],
  );

  const applicableQuota = React.useMemo(
    () =>
      selectApplicableQuotaWindowGroups({
        snapshot: providerSnapshot,
        modelId: effectiveModelId,
      }),
    [effectiveModelId, providerSnapshot],
  );

  const cooldownRemainingMs = resolveManualRefreshCooldownMs(providerSnapshot, nowMs);
  const isCoolingDown = cooldownRemainingMs > 0;
  const compactCooldownText = formatCooldownRemaining(cooldownRemainingMs, true);
  const fullCooldownText = formatCooldownRemaining(cooldownRemainingMs, false);
  const hasAnyOtherCoolingDown = otherCachedAccounts.some((o) => o.cooldownRemainingMs > 0);

  // 浮卡打开期间维护时钟：存在手动刷新 1 分钟冷却时按秒刷新倒计时，否则 30 秒低频刷新
  React.useEffect(() => {
    if (!panelOpen || typeof window === 'undefined') return;
    const tickMs = isCoolingDown || hasAnyOtherCoolingDown ? 1_000 : 30_000;
    const timer = window.setInterval(() => setNowMs(Date.now()), tickMs);
    return () => window.clearInterval(timer);
  }, [hasAnyOtherCoolingDown, isCoolingDown, panelOpen]);

  const handleOpenUsageForProvider = React.useCallback(() => {
    closePanel();
    const targetNode = effectiveTargetNodeId || activeNodeId;
    if (!targetNode || typeof window === 'undefined') return;
    const query = effectiveScopeKey
      ? `?provider=${encodeURIComponent(effectiveScopeKey)}`
      : '';
    window.location.hash = `#/nodes/${encodeURIComponent(targetNode)}/usage${query}`;
  }, [activeNodeId, closePanel, effectiveScopeKey, effectiveTargetNodeId]);

  const handleManualRefreshQuota = React.useCallback(() => {
    if (!effectiveProviderId || isRefreshingProvider || isCoolingDown) return;
    void refreshQuota(effectiveProviderId, true, effectiveAccountId);
  }, [effectiveAccountId, effectiveProviderId, isCoolingDown, isRefreshingProvider, refreshQuota]);

  const handleRefreshAccount = React.useCallback(
    (accountId: string) => {
      if (!effectiveProviderId) return;
      void refreshQuota(effectiveProviderId, true, accountId);
    },
    [effectiveProviderId, refreshQuota],
  );

  const showQuota =
    !usageUnsupported &&
    Boolean(effectiveProviderId) &&
    (quotaSummary.kind !== 'none' || (isLiveCandidate && isRefreshingProvider));
  const showContext = !isWelcome && Boolean(effectiveContextUsage);
  const displayName = providerSnapshot?.displayName || effectiveProviderId;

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

  const quotaTriggerPresentation = React.useMemo(() => {
    if (!showQuota) return null;
    if (quotaSummary.kind === 'none' && isRefreshingProvider) {
      return {
        loading: true as const,
        hoverSummary: t('contextStrip.loadingQuota'),
        emphasizedTone: 'neutral' as const,
      };
    }

    let planPrefix = '';
    let primaryText = '';
    let hoverSummary = displayName;
    let emphasizedTone: 'neutral' | 'warning' | 'critical' = 'neutral';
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
        hoverSummary = [displayName, planPrefix, primaryText, quotaSummary.statusLabel, resetHint]
          .filter(Boolean)
          .join(' · ');
        if (quotaSummary.severity.tier === 'critical') {
          emphasizedTone = 'critical';
          barFillClass = 'bg-destructive';
          windowLabelClass = 'text-destructive/85';
          percentTextClass = 'text-destructive';
        } else if (quotaSummary.emphasized || quotaSummary.severity.tier === 'warning') {
          emphasizedTone = 'warning';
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
          emphasizedTone = 'critical';
          statusDotClass = 'bg-destructive';
        }
        break;
      }
      default:
        return null;
    }

    return {
      loading: false as const,
      kind: quotaSummary.kind,
      primaryText,
      hoverSummary,
      emphasizedTone,
      barFillClass,
      windowLabelClass,
      percentTextClass,
      statusDotClass,
      barFillWidth,
      windowLabel: quotaSummary.kind === 'window' ? quotaSummary.windowLabel : '',
      remainingText: quotaSummary.kind === 'window' ? quotaSummary.remainingText : '',
    };
  }, [displayName, isRefreshingProvider, nowMs, quotaSummary, showQuota, t]);

  const unifiedTriggerAria =
    [quotaTriggerPresentation?.hoverSummary, ctxTitle].filter(Boolean).join(' · ') ||
    t('contextStrip.unifiedAriaLabel');

  const unifiedSurfaceClass =
    quotaTriggerPresentation?.emphasizedTone === 'critical' || ctxSeverity === 'critical'
      ? 'bg-destructive/10 text-destructive hover:bg-destructive/16'
      : quotaTriggerPresentation?.emphasizedTone === 'warning' || ctxSeverity === 'warning'
        ? 'bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/16'
        : 'bg-foreground/[0.045] text-muted-foreground hover:bg-accent/75 hover:text-foreground';

  return (
    <div
      data-slot="session-context-strip"
      data-mode={mode}
      className={cn(
        'relative z-[1] flex min-h-6 items-center justify-between gap-2 px-1.5 text-[11.5px] text-muted-foreground select-none',
        className,
      )}
    >
      {/* 底栏左侧：可选轻量会话状态胶囊（如执行计划），无内容时保持干净留白 */}
      <div
        data-slot="context-strip-left"
        className="flex min-w-0 flex-1 items-center gap-1.5"
      >
        {leftSlot}
      </div>

      {/* 底栏右侧：剩余额度与上下文窗口统一合并触发器 + 悬停预览 / 点击锁定合并浮卡 */}
      {showQuota || showContext ? (
        <div data-slot="context-strip-right" className="ml-auto flex shrink-0 items-center gap-1">
          {showQuota && !showContext && quotaTriggerPresentation?.loading ? (
            <span
              data-slot="context-strip-quota-loading"
              className="inline-flex h-6 items-center gap-1.5 px-2 text-[11.5px] text-muted-foreground"
            >
              <RefreshCw className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('contextStrip.loadingQuota')}</span>
            </span>
          ) : (
            <Popover.Root open={panelOpen} onOpenChange={handlePopoverOpenChange}>
              <Popover.Trigger
                type="button"
                data-slot="context-strip-unified-trigger"
                aria-label={unifiedTriggerAria}
                onMouseEnter={handleHoverEnterTrigger}
                onMouseLeave={handleHoverLeave}
                className={cn(
                  'inline-flex h-6 max-w-full cursor-pointer items-center gap-2 rounded-full px-2.5 text-[11.5px] tabular tx-fast',
                  unifiedSurfaceClass,
                )}
              >
                {/* 1. 套餐剩余额度段 */}
                {showQuota && quotaTriggerPresentation ? (
                  quotaTriggerPresentation.loading ? (
                    <span
                      data-slot="context-strip-quota-loading"
                      className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground"
                    >
                      <RefreshCw className="size-3 spin-slow" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('contextStrip.loadingQuota')}</span>
                    </span>
                  ) : (
                    <span
                      data-slot="context-strip-quota-trigger"
                      data-quota-kind={quotaTriggerPresentation.kind}
                      title={quotaTriggerPresentation.hoverSummary}
                      className="inline-flex min-w-0 items-center gap-1.5"
                    >
                      {quotaTriggerPresentation.kind === 'window' ? (
                        <>
                          <span
                            data-slot="context-strip-quota-mini-bar"
                            aria-hidden="true"
                            className="relative h-[5px] w-6 shrink-0 overflow-hidden rounded-full bg-foreground/15 dark:bg-foreground/18"
                          >
                            <span
                              className={cn(
                                'block h-full rounded-full',
                                quotaTriggerPresentation.barFillClass,
                              )}
                              style={{ width: `${quotaTriggerPresentation.barFillWidth}%` }}
                            />
                          </span>
                          <span
                            data-slot="context-strip-quota-window-label"
                            className={cn('shrink-0 truncate', quotaTriggerPresentation.windowLabelClass)}
                          >
                            {quotaTriggerPresentation.windowLabel}
                          </span>
                          <span
                            data-slot="context-strip-quota-percent"
                            className={cn(
                              'shrink-0 font-mono font-medium',
                              quotaTriggerPresentation.percentTextClass,
                            )}
                          >
                            {quotaTriggerPresentation.remainingText}
                          </span>
                        </>
                      ) : (
                        <>
                          <span
                            data-slot="context-strip-quota-status-indicator"
                            aria-hidden="true"
                            className={cn(
                              quotaTriggerPresentation.kind === 'inspect_groups'
                                ? 'inline-flex h-[5px] w-5 shrink-0 items-center gap-[2px]'
                                : 'size-1.5 shrink-0 rounded-full',
                              quotaTriggerPresentation.kind === 'inspect_groups'
                                ? ''
                                : quotaTriggerPresentation.statusDotClass,
                            )}
                          >
                            {quotaTriggerPresentation.kind === 'inspect_groups' ? (
                              <>
                                <span className="h-full flex-1 rounded-full bg-foreground/25" />
                                <span className="h-full flex-1 rounded-full bg-foreground/15" />
                              </>
                            ) : null}
                          </span>
                          <span className="truncate font-medium">
                            {quotaTriggerPresentation.primaryText}
                          </span>
                        </>
                      )}
                    </span>
                  )
                ) : null}

                {/* 极细分隔竖线 */}
                {showQuota && quotaTriggerPresentation && showContext ? (
                  <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border/75" />
                ) : null}

                {/* 2. 上下文窗口段（圆环在左，百分比在右） */}
                {showContext && effectiveContextUsage ? (
                  <span
                    data-slot="context-strip-window-trigger"
                    data-unmatched={isCtxUnmatched ? 'true' : undefined}
                    data-context-severity={isCtxUnmatched ? undefined : ctxSeverity}
                    title={ctxTitle}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] font-medium tabular',
                      ctxSeverity === 'critical'
                        ? 'text-destructive'
                        : ctxSeverity === 'warning'
                          ? 'text-[var(--verdor-amber)]'
                          : 'text-foreground/90',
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
                            stroke={
                              ctxSeverity === 'critical'
                                ? 'var(--destructive)'
                                : ctxSeverity === 'warning'
                                  ? 'var(--verdor-amber)'
                                  : 'var(--primary)'
                            }
                            strokeWidth="2.8"
                            strokeDasharray={String(circleCircumference)}
                            strokeDashoffset={strokeDashoffset}
                            strokeLinecap="round"
                          />
                        </svg>
                        <span data-slot="context-strip-window-percent">{ctxPct}%</span>
                      </>
                    )}
                  </span>
                ) : null}
              </Popover.Trigger>

              <Popover.Portal>
                <Popover.Positioner
                  side={popSide}
                  align="end"
                  sideOffset={8}
                  collisionPadding={12}
                  className="z-[var(--z-popover)]"
                >
                  <Popover.Popup
                    role="dialog"
                    aria-label={unifiedTriggerAria}
                    data-slot="context-strip-unified-popover"
                    onMouseEnter={handleHoverEnterPopup}
                    onMouseLeave={handleHoverLeave}
                    className="composer-baseui-popup popover-glass max-h-[min(520px,calc(100svh-120px))] w-[min(368px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-[var(--popover-border)] p-3.5 text-[12px] text-popover-foreground shadow-[var(--shadow-float-panel)] outline-none select-none"
                  >
                    <SessionUsageContextCard
                      showContext={showContext}
                      showQuota={showQuota}
                      effectiveContextUsage={effectiveContextUsage}
                      sessionUsage={sessionUsage}
                      latestTurnUsage={latestTurnUsage}
                      isCtxUnmatched={isCtxUnmatched}
                      ctxPct={ctxPct}
                      ctxNearLimit={ctxNearLimit}
                      effectiveProviderId={effectiveProviderId}
                      effectiveModelId={effectiveModelId}
                      resolvedModelMeta={resolvedModelMeta}
                      bindingModelId={bindingModelId}
                      bindingScopeProviderId={bindingScopeProviderId}
                      savingBinding={savingBinding}
                      bindingError={bindingError}
                      manualFillOpen={manualFillOpen}
                      onSetManualFillOpen={setManualFillOpen}
                      onBindCatalogCandidate={handleBindCatalogCandidate}
                      onSaveManualContextWindow={handleSaveManualContextWindow}
                      engineSettingsLabel={engineSettingsNavigation.label}
                      onOpenEngineSettings={handleOpenEngineSettings}
                      onCompactContext={onCompactContext}
                      compactDisabled={compactDisabled}
                      onClose={closePanel}
                      providerSnapshot={providerSnapshot}
                      displayName={displayName}
                      effectiveAccountLabel={effectiveAccountLabel}
                      enabledAccountCount={enabledEngineAccounts.length}
                      quotaSummary={quotaSummary}
                      applicableQuota={applicableQuota}
                      otherCachedAccounts={otherCachedAccounts}
                      onSwitchAccount={onSwitchAccount}
                      onRefreshAccount={handleRefreshAccount}
                      isRefreshingProvider={isRefreshingProvider}
                      isCoolingDown={isCoolingDown}
                      compactCooldownText={compactCooldownText}
                      fullCooldownText={fullCooldownText}
                      onManualRefreshQuota={handleManualRefreshQuota}
                      onOpenUsageForProvider={activeNodeId ? handleOpenUsageForProvider : undefined}
                      nowMs={nowMs}
                    />
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          )}
        </div>
      ) : null}
    </div>
  );
};
SessionContextStrip.displayName = 'SessionContextStrip';

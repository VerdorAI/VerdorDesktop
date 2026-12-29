/**
 * `[Renderer]` 开放插件时间线强类型动作卡、实时进度条与只读紧凑 SDUI 折叠详情组件（`design/0097`）。
 *
 * @remarks
 * - **向后兼容降级**：既无实时进度又无卡片扩展字段时，退化呈现与旧版一致的极简单行；
 * - **运行态单通道扫光**：仅首行左侧标题组 `inline-flex` 挂 `.verdor-step-shimmer-group`
 *   （`headline` 用 `.verdor-step-text-shimmer`，`detailText` 用 `.verdor-step-text-shimmer-muted`，
 *   徽标严禁加 `.verdor-step-text-shimmer`），`h-0.5 rounded-full` 细轨与 `steps[]` 置于扫光组外；
 *   `WAITING_HUMAN` / `WAITING_APPROVAL` 停扫光切琥珀等待态；
 * - **终态强类型动作卡**：展示 23 项白名单 Lucide 图标、语义标题/副标题、`badges[]`、紧凑 `fields[]`
 *   （值区显式 `select-text`）、经 Fail-Closed 校验的受控动作按钮（`requiresConfirmation` 走无头
 *   `@/components/ui/popover`，严禁 `window.confirm`）与 `<VelvetCollapse>` 包裹的只读 `<CompactTimelineSdui />`。
 */

import * as React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Clock,
  Database,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Globe,
  Layers,
  Loader2,
  MessageSquare,
  Play,
  Puzzle,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import {
  isTerminalNativeToolPhase,
  normalizePluginTone,
  type PluginToolAction__Output,
  type PluginToolBadge__Output,
  type PluginToolDetail__Output,
  type PluginToolProgressStep__Output,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { TONE_BADGE_CLASS, TONE_TEXT_CLASS } from '@/features/plugins/sdui';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  selectPluginToolProgress,
  usePluginToolProgressStore,
} from '@/stores/plugin-tool-progress.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';
import { useDetailToggle } from '../timelineDisplay';
import {
  CompactTimelineSdui,
  sanitizeCompactTimelineSduiNodes,
} from './CompactTimelineSdui';
import {
  executePluginToolAction,
  isPluginAvailableForTimelineActions,
  validatePluginToolAction,
} from './plugin-tool-action-router';
import {
  isNativeToolStepFailed,
  isNativeToolStepRunning,
  NativeApprovalGrantedTag,
  NativeApprovalWaitingTag,
  NativePhaseStatusTag,
  NativeStepDuration,
  NativeStepFrame,
} from './stepChrome';

// ==============================
// 导出 23 项白名单 Lucide 图标映射
// ==============================

/** 时间线插件动作卡与实时进度允许使用的 23 项白名单语义图标映射（对齐 `design/0097` §3.5）。 */
export const PLUGIN_TOOL_ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  puzzle: Puzzle,
  'git-pull-request': GitPullRequest,
  'git-commit': GitCommitHorizontal,
  'git-commit-horizontal': GitCommitHorizontal,
  'git-branch': GitBranch,
  'circle-dot': CircleDot,
  'check-circle': CheckCircle2,
  'alert-triangle': AlertTriangle,
  'x-circle': XCircle,
  search: Search,
  'file-code': FileCode2,
  terminal: Terminal,
  globe: Globe,
  database: Database,
  layers: Layers,
  'message-square': MessageSquare,
  sparkles: Sparkles,
  shield: Shield,
  'shield-check': ShieldCheck,
  play: Play,
  clock: Clock,
  activity: Activity,
  'external-link': ExternalLink,
};

/** 根据白名单图标键解析对应 Lucide 图标组件，未命中或为空时回退至 `Puzzle`。 */
export function resolvePluginToolIcon(iconKey?: string | null): LucideIcon {
  const clean = (iconKey ?? '').trim().toLowerCase();
  return (clean && PLUGIN_TOOL_ICON_MAP[clean]) || Puzzle;
}

/**
 * 执行插件时间线卡片动作，兜底捕获异常并在失败时通过非阻塞错误 Toast 轻提示用户（`design/0097`、`spec/0007`）。
 */
export async function runPluginToolCardAction(params: {
  readonly pluginId: string;
  readonly action: PluginToolAction__Output;
  readonly nodeId: string;
  readonly sessionId: string;
  readonly workspaceRoot: string;
  readonly failureToastMessage: string;
}): Promise<boolean> {
  try {
    const result = await executePluginToolAction({
      pluginId: params.pluginId,
      action: params.action,
      nodeId: params.nodeId,
      sessionId: params.sessionId,
      workspaceRoot: params.workspaceRoot,
    });
    if (!result.ok) {
      useUiStore.getState().pushToast(params.failureToastMessage, 'error');
      return false;
    }
    return true;
  } catch {
    useUiStore.getState().pushToast(params.failureToastMessage, 'error');
    return false;
  }
}

// ==============================
// 私有渲染辅助
// ==============================

function hasPluginCardExtensions(detail?: PluginToolDetail__Output | null): boolean {
  if (!detail) return false;
  return Boolean(
    (detail.cardSchemaVersion ?? 0) > 0 ||
      detail.title.trim() ||
      detail.subtitle.trim() ||
      detail.badges.length > 0 ||
      detail.fields.length > 0 ||
      detail.actions.length > 0 ||
      detail.compactSduiJson.trim(),
  );
}

function renderProgressStepStatusIcon(
  status: PluginToolProgressStep__Output['status'],
): React.ReactNode {
  switch (status) {
    case 'PLUGIN_TOOL_STEP_STATUS_DONE':
      return (
        <CheckCircle2
          className="size-3 shrink-0 text-[var(--verdor-done)]"
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'PLUGIN_TOOL_STEP_STATUS_FAILED':
      return (
        <XCircle
          className="size-3 shrink-0 text-destructive"
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    case 'PLUGIN_TOOL_STEP_STATUS_RUNNING':
      return (
        <Loader2
          className="size-3 shrink-0 spin-slow text-emphasis"
          strokeWidth={1.85}
          aria-hidden="true"
        />
      );
    default:
      return (
        <span
          aria-hidden="true"
          className="mx-0.5 inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
        />
      );
  }
}

function renderBadgeChip(badge: PluginToolBadge__Output, idx: number): React.ReactNode {
  const badgeTone = normalizePluginTone(badge.tone);
  return (
    <span
      key={`${badge.label}-${idx}`}
      data-slot="plugin-tool-badge"
      data-badge-tone={badgeTone}
      className={cn(
        'inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium leading-3.5',
        TONE_BADGE_CLASS[badgeTone],
      )}
    >
      {badge.label}
    </span>
  );
}

// ==============================
// 导出开放插件时间线步骤卡片组件
// ==============================

/** {@link PluginToolStepCard} 组件输入属性。 */
export interface PluginToolStepCardProps {
  readonly tool: ToolCallTimelineItem;
  readonly meta: ToolInvocationMeta__Output;
  readonly detail?: PluginToolDetail__Output | null;
  readonly railMode?: 'legacy' | 'semantic';
  readonly showConnector?: boolean;
  readonly isWaitingApproval?: boolean;
  readonly expandedDetails?: Set<string>;
  readonly onDetailSettled?: () => void;
  readonly nodeId?: string;
  readonly sessionId?: string;
  readonly className?: string;
}

/**
 * `[Renderer]` 开放插件 AI 工具时间线强类型动作卡与实时进度组件。
 */
export const PluginToolStepCard: React.FC<PluginToolStepCardProps> = React.memo(
  function PluginToolStepCard({
    tool,
    meta,
    detail,
    railMode = 'semantic',
    showConnector = false,
    isWaitingApproval = false,
    expandedDetails,
    onDetailSettled,
    nodeId,
    sessionId,
    className,
  }) {
    const { t } = useAppTranslation('chat');
    const [sduiExpanded, toggleSduiExpanded] = useDetailToggle(
      expandedDetails,
      tool.id,
      'plugin-sdui',
    );
    const [confirmingActionKey, setConfirmingActionKey] = React.useState<string | null>(null);
    const [busyActionKey, setBusyActionKey] = React.useState<string | null>(null);

    const storeNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? '');
    const storeSessionId = useSessionStore(
      (s) => s.view.session?.sessionId ?? s.activeSessionId ?? '',
    );
    const wsWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
    const sessionWorkspaceRoot = useSessionStore((s) => s.view.session?.workspaceRoot ?? '');

    const resolvedNodeId = (nodeId ?? '').trim() || storeNodeId || 'default';
    const resolvedSessionId = (sessionId ?? '').trim() || storeSessionId;
    const resolvedWorkspaceRoot =
      sanitizeWorkspaceRpcRoot(wsWorkspaceRoot) ||
      sanitizeWorkspaceRpcRoot(sessionWorkspaceRoot) ||
      '';

    const isFailed = isNativeToolStepFailed(tool, meta.phase);
    const isTerminal =
      isTerminalNativeToolPhase(meta.phase) ||
      tool.status === 'completed' ||
      tool.status === 'aborted';
    const isRunning = isNativeToolStepRunning(tool, meta.phase);

    const executionId = (meta.nativeExecutionId || '').trim();
    const toolCallId = (tool.toolCallId || '').trim();

    const liveEntry = usePluginToolProgressStore((s) =>
      !isTerminal && !isFailed
        ? selectPluginToolProgress(s, {
            nodeId: resolvedNodeId,
            sessionId: resolvedSessionId,
            executionId,
            toolCallId,
          })
        : null,
    );
    const liveProgress = liveEntry?.progress ?? null;

    const pluginId = (
      detail?.pluginId ||
      liveProgress?.pluginId ||
      meta.serverId ||
      ''
    ).trim();

    const pluginInfo = usePluginStore((s) => {
      if (!pluginId) return null;
      if (resolvedNodeId && resolvedNodeId !== 'default') {
        if (s.activeNodeId === resolvedNodeId) {
          return s.plugins.find((p) => p.pluginId === pluginId) ?? null;
        }
        const bucket = s.byNode[resolvedNodeId];
        if (bucket) {
          return bucket.plugins.find((p) => p.pluginId === pluginId) ?? null;
        }
        if (s.activeNodeId === 'default') {
          return s.plugins.find((p) => p.pluginId === pluginId) ?? null;
        }
        return null;
      }
      return s.plugins.find((p) => p.pluginId === pluginId) ?? null;
    });

    const isPluginCatalogHydrating = usePluginStore((s) => {
      if (!pluginId) return false;
      if (resolvedNodeId && resolvedNodeId !== 'default') {
        if (s.activeNodeId === resolvedNodeId) {
          return s.loading && s.plugins.length === 0;
        }
        const bucket = s.byNode[resolvedNodeId];
        if (bucket) {
          return bucket.loading && bucket.plugins.length === 0;
        }
        if (s.activeNodeId === 'default') {
          return s.loading && s.plugins.length === 0;
        }
        return false;
      }
      return s.loading && s.plugins.length === 0;
    });

    const compactSduiNodes = React.useMemo(
      () => sanitizeCompactTimelineSduiNodes(detail?.compactSduiJson),
      [detail?.compactSduiJson],
    );
    const hasCompactSdui = compactSduiNodes.length > 0;

    const handleRunAction = React.useCallback(
      async (action: PluginToolAction__Output, actionKey: string) => {
        if (!pluginId || busyActionKey === actionKey) return;
        setBusyActionKey(actionKey);
        try {
          await runPluginToolCardAction({
            pluginId,
            action,
            nodeId: resolvedNodeId,
            sessionId: resolvedSessionId,
            workspaceRoot: resolvedWorkspaceRoot,
            failureToastMessage: t('nativeTools.plugin.actionFailed', { label: action.label }),
          });
        } finally {
          setBusyActionKey((prev) => (prev === actionKey ? null : prev));
        }
      },
      [busyActionKey, pluginId, resolvedNodeId, resolvedSessionId, resolvedWorkspaceRoot, t],
    );

    const isSemanticRail = railMode === 'semantic';
    const isWaitingHuman =
      !isTerminal &&
      (meta.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN' ||
        liveProgress?.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN');
    const waitingApproval =
      !isTerminal &&
      (isWaitingApproval || meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL');
    const isWaitingState = isWaitingHuman || waitingApproval;
    const shouldShimmer = isRunning && !isFailed && !isWaitingState;

    const pluginDisplayName =
      detail?.pluginDisplayName.trim() ||
      liveProgress?.pluginDisplayName.trim() ||
      pluginInfo?.displayName ||
      pluginId;

    const iconKey = liveProgress?.icon.trim() || detail?.icon.trim() || 'puzzle';
    const IconComponent = resolvePluginToolIcon(iconKey);
    const cardTone = isFailed
      ? 'destructive'
      : isWaitingState
        ? 'amber'
        : normalizePluginTone(liveProgress?.tone || detail?.tone);

    const iconColorClass = isFailed
      ? 'text-destructive'
      : isWaitingState
        ? 'text-[var(--verdor-amber)]'
        : shouldShimmer && isSemanticRail
          ? 'verdor-step-running-icon'
          : cardTone !== 'default'
            ? TONE_TEXT_CLASS[cardTone]
            : 'text-muted-foreground';

    const iconEl = <IconComponent className={cn('size-3.5 shrink-0', iconColorClass)} strokeWidth={1.75} />;
    const leadingIcon =
      isRunning && !isSemanticRail && !isWaitingState ? (
        <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
      ) : (
        iconEl
      );

    // 1. 兼容旧版极简单行：既无实时进度又无卡片扩展字段
    if (!liveProgress && !hasPluginCardExtensions(detail)) {
      const fallbackTitle =
        detail?.toolName.trim() ||
        meta.canonicalName.trim() ||
        t('nativeTools.plugin.fallbackLabel');
      return (
        <NativeStepFrame
          railMode={railMode}
          showConnector={showConnector}
          icon={leadingIcon}
          stepVerb="plugin"
          nativeDomain={meta.nativeDomain}
          nativeDetail="plugin"
          className={className}
        >
          <div
            data-slot="plugin-tool-legacy-row"
            data-plugin-id={pluginId || undefined}
            data-step-running={isRunning ? 'true' : undefined}
            className="flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px]"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <span
                className={cn(
                  'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                  shouldShimmer && 'verdor-step-shimmer-group',
                )}
              >
                {isSemanticRail ? (
                  <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                    {iconEl}
                  </span>
                ) : null}
                <BlurSwapText
                  text={fallbackTitle}
                  className={cn(
                    'shrink-0 font-medium',
                    isFailed
                      ? 'text-destructive'
                      : isWaitingState
                        ? 'text-[var(--verdor-amber)]'
                        : shouldShimmer
                          ? 'verdor-step-text-shimmer'
                          : 'text-foreground/90',
                  )}
                />
                {pluginDisplayName ? (
                  <span className="shrink-0 rounded-sm bg-muted/75 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                    {t('nativeTools.plugin.sourceBadge', { name: pluginDisplayName })}
                  </span>
                ) : null}
              </span>
              <NativePhaseStatusTag tool={tool} phase={meta.phase} />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
              {waitingApproval ? <NativeApprovalWaitingTag /> : null}
              {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
            </div>
          </div>
        </NativeStepFrame>
      );
    }

    // 2. 富卡片或实时进度态
    const isLiveView = Boolean(liveProgress) || (!isTerminal && (isRunning || isWaitingState));
    const headline =
      (isLiveView ? liveProgress?.headline.trim() : '') ||
      detail?.title.trim() ||
      detail?.toolName.trim() ||
      meta.canonicalName.trim() ||
      t('nativeTools.plugin.fallbackLabel');
    const detailText =
      (isLiveView ? liveProgress?.detailText.trim() : '') || detail?.subtitle.trim() || '';

    const badges = (
      isLiveView && liveProgress && liveProgress.badges.length > 0
        ? liveProgress.badges
        : (detail?.badges ?? [])
    ).slice(0, 4);

    const hasPercent = Boolean(
      isLiveView &&
        liveProgress &&
        typeof liveProgress.percent === 'number' &&
        Number.isFinite(liveProgress.percent),
    );
    const percent = hasPercent
      ? Math.max(0, Math.min(100, Math.round(liveProgress!.percent!)))
      : null;
    const progressSteps = isLiveView && liveProgress ? liveProgress.steps.slice(0, 6) : [];
    const showStepRatio = Boolean(
      isLiveView && liveProgress && liveProgress.totalSteps > 0 && liveProgress.currentStep > 0,
    );

    const fields = !isLiveView ? (detail?.fields ?? []).slice(0, 6) : [];
    const rawActions = !isLiveView ? (detail?.actions ?? []).slice(0, 3) : [];
    const pluginAvailable = isPluginAvailableForTimelineActions(pluginInfo);
    const allowedActions = pluginAvailable
      ? rawActions.filter((act) => validatePluginToolAction(pluginInfo, act).allowed)
      : [];
    const showDisabledFallbackActions =
      !pluginAvailable && !isPluginCatalogHydrating && rawActions.length > 0;
    const showSduiSection = !isLiveView && hasCompactSdui;
    const sduiToggleLabel =
      detail?.compactSduiTitle.trim() ||
      (sduiExpanded
        ? t('nativeTools.plugin.collapseDetails')
        : t('nativeTools.plugin.expandDetails'));

    return (
      <NativeStepFrame
        railMode={railMode}
        showConnector={showConnector}
        icon={leadingIcon}
        stepVerb="plugin"
        nativeDomain={meta.nativeDomain}
        nativeDetail="plugin"
        className={className}
      >
        <div
          data-slot="plugin-tool-step-card"
          data-plugin-id={pluginId || undefined}
          data-phase={meta.phase}
          data-live-progress={liveProgress ? 'true' : undefined}
          data-step-running={isRunning ? 'true' : undefined}
          className="flex w-[calc(100%+0.375rem)] flex-col rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px]"
        >
          {/* 首行：左侧标题组（仅此处挂单通道扫光） + 右侧状态/步序/百分比/展开开关 */}
          <div className="flex min-h-6 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <span
                data-slot="plugin-tool-shimmer-header"
                className={cn(
                  'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                  shouldShimmer && 'verdor-step-shimmer-group',
                )}
              >
                {isSemanticRail ? (
                  <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                    {iconEl}
                  </span>
                ) : null}
                <BlurSwapText
                  text={headline}
                  className={cn(
                    'shrink-0 font-medium',
                    isFailed
                      ? 'text-destructive'
                      : isWaitingState
                        ? 'text-[var(--verdor-amber)]'
                        : shouldShimmer
                          ? 'verdor-step-text-shimmer'
                          : 'text-foreground/90',
                  )}
                />
                {detailText ? (
                  <span
                    title={detailText}
                    className={cn(
                      'min-w-0 truncate text-[12px]',
                      shouldShimmer ? 'verdor-step-text-shimmer-muted' : 'text-muted-foreground',
                    )}
                  >
                    {detailText}
                  </span>
                ) : null}
                {badges.map(renderBadgeChip)}
              </span>

              {isWaitingHuman ? (
                <span
                  data-slot="plugin-tool-waiting-human"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/12 px-2 py-0.5 text-[10.5px] font-medium text-[var(--verdor-amber)]"
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-[var(--verdor-amber)] dot-running"
                  />
                  {t('nativeTools.plugin.waitingHuman')}
                </span>
              ) : null}
              <NativePhaseStatusTag tool={tool} phase={meta.phase} />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {showStepRatio && liveProgress ? (
                <span
                  data-slot="plugin-tool-step-ratio"
                  className="shrink-0 font-mono text-[11px] text-muted-foreground tabular"
                >
                  {t('nativeTools.plugin.stepProgress', {
                    current: liveProgress.currentStep,
                    total: liveProgress.totalSteps,
                  })}
                </span>
              ) : null}
              {percent !== null ? (
                <span
                  data-slot="plugin-tool-percent"
                  className="shrink-0 font-mono text-[11px] text-muted-foreground tabular"
                >
                  {percent}%
                </span>
              ) : null}
              {!isLiveView && pluginDisplayName && badges.length === 0 ? (
                <span className="shrink-0 rounded-sm bg-muted/75 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {t('nativeTools.plugin.sourceBadge', { name: pluginDisplayName })}
                </span>
              ) : null}
              {showSduiSection ? (
                <button
                  type="button"
                  data-slot="plugin-sdui-toggle"
                  aria-expanded={sduiExpanded}
                  onClick={toggleSduiExpanded}
                  className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  <span>{sduiToggleLabel}</span>
                  <ChevronDown
                    className={cn(
                      'size-3 shrink-0 transition-transform duration-150',
                      sduiExpanded && 'rotate-180',
                    )}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
              <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
              {waitingApproval ? <NativeApprovalWaitingTag /> : null}
              {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
            </div>
          </div>

          {/* 实时进度细轨（置于扫光组外，严禁 rounded-[2px]） */}
          {percent !== null ? (
            <div
              data-slot="plugin-tool-progress-track"
              className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  'h-full rounded-full tx-fast',
                  isWaitingState ? 'bg-[var(--verdor-amber)]' : 'bg-primary',
                )}
                style={{ width: `${percent}%` }}
              />
            </div>
          ) : null}

          {/* 实时子步骤轨迹（置于扫光组外） */}
          {progressSteps.length > 0 ? (
            <ul
              data-slot="plugin-tool-progress-steps"
              className="mt-1.5 space-y-1 pl-5 text-[11.5px]"
            >
              {progressSteps.map((step, idx) => (
                <li
                  key={step.id || `progress-step-${idx}`}
                  data-step-status={step.status}
                  className="flex min-w-0 items-center gap-1.5"
                >
                  {renderProgressStepStatusIcon(step.status)}
                  <span className="shrink-0 text-foreground/85">{step.label}</span>
                  {step.detail ? (
                    <span className="min-w-0 truncate text-muted-foreground">{step.detail}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {/* 终态紧凑键值摘要（值区显式 select-text） */}
          {fields.length > 0 ? (
            <dl
              data-slot="plugin-tool-fields"
              className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5 text-[11.5px]"
            >
              {fields.map((field, idx) => {
                const fTone = normalizePluginTone(field.tone);
                return (
                  <React.Fragment key={`${field.label}-${idx}`}>
                    <dt className="shrink-0 text-muted-foreground">{field.label}</dt>
                    <dd
                      className={cn(
                        'min-w-0 break-words select-text',
                        field.monospace && 'font-mono',
                        TONE_TEXT_CLASS[fTone],
                      )}
                    >
                      {field.value}
                    </dd>
                  </React.Fragment>
                );
              })}
            </dl>
          ) : null}

          {/* 终态受控动作按钮区（停用/未安装插件降级为只读禁用态） */}
          {allowedActions.length > 0 || showDisabledFallbackActions ? (
            <div
              data-slot="plugin-tool-actions"
              className="mt-1.5 flex flex-wrap items-center gap-1.5"
            >
              {allowedActions.map((action, idx) => {
                const actionKey = action.id || `${action.kind}:${action.targetId}:${idx}`;
                const ActIcon = resolvePluginToolIcon(action.icon || 'external-link');
                const actTone = normalizePluginTone(action.tone);
                const isBusy = busyActionKey === actionKey;
                const actionBtnCls = cn(
                  'inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11.5px] font-medium tx-fast disabled:cursor-not-allowed disabled:opacity-50',
                  actTone === 'primary'
                    ? 'border-emphasis/30 bg-emphasis/10 text-emphasis hover:bg-emphasis/15'
                    : actTone === 'destructive'
                      ? 'border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15'
                      : actTone === 'amber'
                        ? 'border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/15'
                        : actTone === 'done'
                          ? 'border-[var(--verdor-done)]/30 bg-[var(--verdor-done)]/10 text-[var(--verdor-done)] hover:bg-[var(--verdor-done)]/15'
                          : 'border-border bg-card text-foreground/90 hover:border-emphasis/40 hover:bg-accent/60 hover:text-foreground',
                );

                if (action.requiresConfirmation) {
                  return (
                    <Popover
                      key={actionKey}
                      open={confirmingActionKey === actionKey}
                      onOpenChange={(open) => setConfirmingActionKey(open ? actionKey : null)}
                    >
                      <PopoverTrigger
                        render={
                          <button
                            type="button"
                            data-slot="plugin-tool-action-btn"
                            data-action-id={action.id || action.targetId}
                            data-action-kind={action.kind}
                            data-requires-confirmation="true"
                            disabled={isBusy}
                            className={actionBtnCls}
                          />
                        }
                      >
                        <ActIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span>{action.label}</span>
                      </PopoverTrigger>
                      <PopoverContent align="start" sideOffset={6} className="w-64 p-2.5 select-none">
                        <p className="text-[12px] font-medium text-foreground">
                          {t('nativeTools.plugin.confirmActionTitle', { label: action.label })}
                        </p>
                        <div className="mt-2.5 flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            data-slot="plugin-tool-action-confirm-cancel"
                            onClick={() => setConfirmingActionKey(null)}
                            className="inline-flex h-6.5 cursor-pointer items-center rounded-md border border-border bg-card px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                          >
                            {t('nativeTools.plugin.confirmActionCancel')}
                          </button>
                          <button
                            type="button"
                            data-slot="plugin-tool-action-confirm-proceed"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmingActionKey(null);
                              void handleRunAction(action, actionKey);
                            }}
                            className="inline-flex h-6.5 cursor-pointer items-center rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast hover:opacity-90 disabled:opacity-50"
                          >
                            {t('nativeTools.plugin.confirmActionProceed')}
                          </button>
                        </div>
                      </PopoverContent>
                    </Popover>
                  );
                }

                return (
                  <button
                    key={actionKey}
                    type="button"
                    data-slot="plugin-tool-action-btn"
                    data-action-id={action.id || action.targetId}
                    data-action-kind={action.kind}
                    disabled={isBusy}
                    onClick={() => void handleRunAction(action, actionKey)}
                    className={actionBtnCls}
                  >
                    <ActIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>{action.label}</span>
                  </button>
                );
              })}

              {showDisabledFallbackActions ? (
                <>
                  {rawActions.map((action, idx) => (
                    <button
                      key={action.id || `disabled-act-${idx}`}
                      type="button"
                      data-slot="plugin-tool-action-disabled"
                      disabled
                      className="inline-flex h-6.5 shrink-0 cursor-not-allowed items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-2 text-[11.5px] font-medium text-muted-foreground opacity-60"
                    >
                      <span>{action.label}</span>
                    </button>
                  ))}
                  <span
                    data-slot="plugin-tool-disabled-hint"
                    className="text-[11px] text-muted-foreground"
                  >
                    {t('nativeTools.plugin.pluginDisabledHint')}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}

          {/* 可选只读紧凑 SDUI 详情折叠区（默认收起） */}
          {showSduiSection ? (
            <VelvetCollapse
              open={sduiExpanded}
              lazyMount
              onSettled={() => onDetailSettled?.()}
              dataSlot="plugin-sdui-collapse"
            >
              <CompactTimelineSdui nodes={compactSduiNodes} />
            </VelvetCollapse>
          ) : null}
        </div>
      </NativeStepFrame>
    );
  },
);
PluginToolStepCard.displayName = 'PluginToolStepCard';

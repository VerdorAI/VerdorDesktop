/**
 * `[Renderer]` 内置协作浏览器 21 项强类型动作单行卡片与人工接力专卡组件（`design/0093` §6.1）。
 *
 * @remarks
 * - 完整覆盖 `BrowserToolAction` 21 项枚举（从 `chat:nativeTools.browser.actions.*` 取自然语义文案）；
 * - `screenshot` 严格渲染简洁单行直达右侧浏览器（首期零缩略图缓存与拉取 RPC）；
 * - `temporary_release`（尤其 `WAITING_HUMAN` 阶段）渲染柔和琥珀人工接力卡与「前往浏览器协助」按钮；
 * - 所有网页标题、域名与目标标签按纯文本安全渲染（零 `dangerouslySetInnerHTML`），点击跳转统一走
 *   `useBrowserStore.getState().focusOrOpenSessionTab`。
 */

import * as React from 'react';
import {
  ArrowUpRight,
  Camera,
  ChevronDown,
  Code2,
  Globe,
  Hand,
  Loader2,
  MousePointerClick,
  Terminal,
} from 'lucide-react';
import type {
  BrowserToolAction,
  BrowserToolDetail__Output,
  ToolInvocationMeta__Output,
} from '@shared/types/index';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useBrowserStore } from '@/stores/browser.store';
import { useSessionStore } from '@/stores/session.store';
import { useDetailToggle } from '../timelineDisplay';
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
// 导出 21 项浏览器动作语义映射纯函数
// ==============================

const BROWSER_ACTION_I18N_KEY: Readonly<Record<BrowserToolAction, string>> = {
  BROWSER_TOOL_ACTION_UNSPECIFIED: 'fallback',
  BROWSER_TOOL_ACTION_LIST_TABS: 'listTabs',
  BROWSER_TOOL_ACTION_OPEN: 'open',
  BROWSER_TOOL_ACTION_NAVIGATE: 'navigate',
  BROWSER_TOOL_ACTION_SNAPSHOT: 'snapshot',
  BROWSER_TOOL_ACTION_CLICK: 'click',
  BROWSER_TOOL_ACTION_HOVER: 'hover',
  BROWSER_TOOL_ACTION_DRAG: 'drag',
  BROWSER_TOOL_ACTION_FILL: 'fill',
  BROWSER_TOOL_ACTION_SELECT: 'select',
  BROWSER_TOOL_ACTION_UPLOAD_FILE: 'uploadFile',
  BROWSER_TOOL_ACTION_PRESS: 'press',
  BROWSER_TOOL_ACTION_SCROLL: 'scroll',
  BROWSER_TOOL_ACTION_HANDLE_DIALOG: 'handleDialog',
  BROWSER_TOOL_ACTION_TEMPORARY_RELEASE: 'temporaryRelease',
  BROWSER_TOOL_ACTION_WAIT: 'wait',
  BROWSER_TOOL_ACTION_SCREENSHOT: 'screenshot',
  BROWSER_TOOL_ACTION_CONSOLE: 'console',
  BROWSER_TOOL_ACTION_NETWORK: 'network',
  BROWSER_TOOL_ACTION_CLOSE_TAB: 'closeTab',
  BROWSER_TOOL_ACTION_EVALUATE: 'evaluate',
  BROWSER_TOOL_ACTION_CDP_COMMAND: 'cdpCommand',
} as unknown as Readonly<Record<BrowserToolAction, string>>;

/** 根据强类型 `BrowserToolDetail` 解析 `chat:nativeTools.browser.*` 语义键路径。 */
export function resolveBrowserActionI18nKey(detail: BrowserToolDetail__Output): string {
  if (detail.action === 'BROWSER_TOOL_ACTION_NAVIGATE') {
    const sub = detail.subAction.trim().toLowerCase();
    if (sub === 'back' || sub === 'forward' || sub === 'reload') {
      return `nativeTools.browser.subActions.${sub}`;
    }
  }
  const key = BROWSER_ACTION_I18N_KEY[detail.action] ?? 'fallback';
  return `nativeTools.browser.actions.${key}`;
}

function renderBrowserIcon(
  action: BrowserToolDetail__Output['action'],
  isRunning: boolean,
  isSemanticRail: boolean,
): React.ReactNode {
  if (isRunning && !isSemanticRail) {
    return <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />;
  }
  const iconClass = cn(
    'size-3.5 shrink-0',
    isRunning && isSemanticRail ? 'verdor-step-running-icon' : 'text-muted-foreground',
  );
  switch (action) {
    case 'BROWSER_TOOL_ACTION_SCREENSHOT':
      return <Camera className={iconClass} strokeWidth={1.75} />;
    case 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE':
      return <Hand className={iconClass} strokeWidth={1.75} />;
    case 'BROWSER_TOOL_ACTION_EVALUATE':
    case 'BROWSER_TOOL_ACTION_CDP_COMMAND':
      return <Code2 className={iconClass} strokeWidth={1.75} />;
    case 'BROWSER_TOOL_ACTION_CONSOLE':
    case 'BROWSER_TOOL_ACTION_NETWORK':
      return <Terminal className={iconClass} strokeWidth={1.75} />;
    case 'BROWSER_TOOL_ACTION_CLICK':
    case 'BROWSER_TOOL_ACTION_HOVER':
    case 'BROWSER_TOOL_ACTION_DRAG':
    case 'BROWSER_TOOL_ACTION_FILL':
    case 'BROWSER_TOOL_ACTION_SELECT':
    case 'BROWSER_TOOL_ACTION_PRESS':
      return <MousePointerClick className={iconClass} strokeWidth={1.75} />;
    default:
      return <Globe className={iconClass} strokeWidth={1.75} />;
  }
}

// ==============================
// 导出浏览器强类型卡片组件
// ==============================

/** {@link BrowserToolCard} 组件输入属性。 */
export interface BrowserToolCardProps {
  readonly tool: ToolCallTimelineItem;
  readonly meta: ToolInvocationMeta__Output;
  readonly detail: BrowserToolDetail__Output;
  readonly railMode?: 'legacy' | 'semantic';
  readonly showConnector?: boolean;
  readonly isWaitingApproval?: boolean;
  readonly expandedDetails?: Set<string>;
  readonly onDetailSettled?: () => void;
  readonly className?: string;
}

/**
 * `[Renderer]` 内置协作浏览器强类型时间线卡片组件。
 */
export const BrowserToolCard: React.FC<BrowserToolCardProps> = React.memo(function BrowserToolCard({
  tool,
  meta,
  detail,
  railMode = 'semantic',
  showConnector = false,
  isWaitingApproval = false,
  expandedDetails,
  onDetailSettled,
  className,
}) {
  const { t } = useAppTranslation('chat');
  const [expanded, toggleExpanded] = useDetailToggle(expandedDetails, tool.id, 'browser-detail');
  const isSemanticRail = railMode === 'semantic';

  const isWaitingHuman = meta.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN';
  const waitingApproval = isWaitingApproval || meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL';
  const isRunning = isNativeToolStepRunning(tool, meta.phase);
  const isFailed = isNativeToolStepFailed(tool, meta.phase);

  const handleJumpToBrowser = React.useCallback(() => {
    const sessionState = useSessionStore.getState();
    const nodeId = sessionState.activeSessionKey?.nodeId ?? undefined;
    const sessionId =
      sessionState.view.session?.sessionId ?? sessionState.activeSessionId ?? undefined;
    useBrowserStore.getState().focusOrOpenSessionTab({
      nodeId,
      sessionId,
      tabId: detail.tabId || undefined,
      fallbackUrl: detail.urlSummary || undefined,
      title: detail.pageTitle || detail.displayHost || undefined,
    });
  }, [detail.displayHost, detail.pageTitle, detail.tabId, detail.urlSummary]);

  const icon = renderBrowserIcon(detail.action, isRunning, isSemanticRail);
  const actionLabel = t(resolveBrowserActionI18nKey(detail));
  const canJump =
    detail.action !== 'BROWSER_TOOL_ACTION_CLOSE_TAB' &&
    Boolean(detail.tabId || detail.urlSummary || detail.displayHost);

  // 1. 人工接力专卡：temporary_release 等待人工协助或进行中
  const showHumanHandoffCard =
    detail.action === 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE' &&
    (isWaitingHuman || isRunning) &&
    !isFailed;
  if (showHumanHandoffCard) {
    return (
      <NativeStepFrame
        railMode={railMode}
        showConnector={showConnector}
        icon={<Hand className="size-3.5 text-amber" strokeWidth={1.75} />}
        stepVerb="browser"
        nativeDomain={meta.nativeDomain}
        nativeDetail={meta.detail}
        className={className}
      >
        <div
          data-slot="browser-temporary-release-card"
          data-browser-action={detail.action}
          data-phase={meta.phase}
          className="flex w-full max-w-[460px] flex-col gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-foreground select-none"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-foreground">
              <Hand className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{t('nativeTools.browser.temporaryReleaseTitle')}</span>
            </div>
            <span
              data-slot="browser-waiting-human-badge"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber/15 px-2 py-0.5 text-[10.5px] font-medium text-amber"
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-amber dot-running" />
              {t('nativeTools.phases.waitingHuman')}
            </span>
          </div>

          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {(detail.releaseReason ?? '').trim() || t('nativeTools.browser.temporaryReleaseDefault')}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {detail.displayHost ? (
              <span
                data-slot="browser-host-pill"
                className="max-w-[200px] truncate rounded-sm bg-background/70 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
              >
                {detail.displayHost}
              </span>
            ) : (
              <span />
            )}
            <button
              type="button"
              data-slot="browser-assist-action"
              onClick={handleJumpToBrowser}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-amber/20 px-2.5 text-[12px] font-medium text-foreground tx-fast hover:bg-amber/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <span>{t('nativeTools.browser.temporaryReleaseAction')}</span>
              <ArrowUpRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      </NativeStepFrame>
    );
  }

  // 2. 截屏单行卡片（首期不做缩略图预览与拉取 RPC，仅直达右侧浏览器）
  if (detail.action === 'BROWSER_TOOL_ACTION_SCREENSHOT') {
    return (
      <NativeStepFrame
        railMode={railMode}
        showConnector={showConnector}
        icon={icon}
        stepVerb="browser"
        nativeDomain={meta.nativeDomain}
        nativeDetail={meta.detail}
        className={className}
      >
        <div
          data-slot="browser-screenshot-row"
          data-browser-action={detail.action}
          data-step-running={isRunning ? 'true' : undefined}
          className="flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            <span
              className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                isRunning && !isFailed && 'verdor-step-shimmer-group',
              )}
            >
              {isSemanticRail ? (
                <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                  {icon}
                </span>
              ) : null}
              <BlurSwapText
                text={actionLabel}
                className={cn(
                  'shrink-0 font-medium',
                  isFailed
                    ? 'text-destructive'
                    : isRunning
                      ? 'verdor-step-text-shimmer'
                      : 'text-foreground/90',
                )}
              />
              {detail.displayHost ? (
                <span
                  data-slot="browser-host-pill"
                  className="max-w-[180px] shrink-0 truncate rounded-sm bg-muted/75 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                >
                  {detail.displayHost}
                </span>
              ) : null}
              {detail.pageTitle ? (
                <span className="min-w-0 truncate text-[12px] text-muted-foreground">
                  {detail.pageTitle}
                </span>
              ) : null}
            </span>
            <NativePhaseStatusTag tool={tool} phase={meta.phase} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {canJump ? (
              <button
                type="button"
                data-slot="browser-jump-btn"
                onClick={handleJumpToBrowser}
                className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-emphasis/90 tx-fast hover:bg-accent hover:text-emphasis"
              >
                <span>{t('nativeTools.browser.screenshotAction')}</span>
                <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
            {waitingApproval ? <NativeApprovalWaitingTag /> : null}
            {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
          </div>
        </div>
      </NativeStepFrame>
    );
  }

  // 3. 常规浏览器单行动作（含 evaluate / cdp_command 可展开结果摘要）
  const isScriptOrCdp =
    detail.action === 'BROWSER_TOOL_ACTION_EVALUATE' ||
    detail.action === 'BROWSER_TOOL_ACTION_CDP_COMMAND';
  const scriptOutput = isScriptOrCdp && !isRunning ? tool.output.trim() : '';
  const hasExpandableSummary = Boolean(scriptOutput);
  const subLabel =
    detail.action === 'BROWSER_TOOL_ACTION_CDP_COMMAND' && detail.subAction
      ? detail.subAction
      : detail.action === 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE' && detail.releaseReason
        ? detail.releaseReason
        : detail.targetLabel || detail.pageTitle || '';

  return (
    <NativeStepFrame
      railMode={railMode}
      showConnector={showConnector}
      icon={icon}
      stepVerb="browser"
      nativeDomain={meta.nativeDomain}
      nativeDetail={meta.detail}
      className={className}
    >
      <div
        data-slot="browser-tool-card"
        data-browser-action={detail.action}
        data-step-running={isRunning ? 'true' : undefined}
        data-timeline-hover-row={hasExpandableSummary ? 'true' : undefined}
        className={cn(
          'group/step-row flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px] tx-fast',
          hasExpandableSummary && 'hover:bg-accent/70',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <span
            className={cn(
              'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
              isRunning && !isFailed && 'verdor-step-shimmer-group',
            )}
          >
            {isSemanticRail ? (
              <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                {icon}
              </span>
            ) : null}
            {hasExpandableSummary ? (
              <button
                type="button"
                onClick={toggleExpanded}
                aria-expanded={expanded}
                className="flex min-w-0 items-center gap-1.5 text-left tx-fast cursor-pointer group-hover/step-row:text-foreground"
              >
                <BlurSwapText
                  text={actionLabel}
                  className={cn(
                    'shrink-0 font-medium',
                    isFailed
                      ? 'text-destructive'
                      : isRunning
                        ? 'verdor-step-text-shimmer'
                        : 'text-foreground/90',
                  )}
                />
                <ChevronDown
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground/80 transition-transform duration-150',
                    expanded && 'rotate-180',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            ) : (
              <BlurSwapText
                text={actionLabel}
                className={cn(
                  'shrink-0 font-medium',
                  isFailed
                    ? 'text-destructive'
                    : isRunning
                      ? 'verdor-step-text-shimmer'
                      : 'text-foreground/90',
                )}
              />
            )}

            {detail.displayHost ? (
              <span
                data-slot="browser-host-pill"
                className="max-w-[180px] shrink-0 truncate rounded-sm bg-muted/75 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground group-hover/step-row:bg-background/60"
              >
                {detail.displayHost}
              </span>
            ) : null}

            {detail.previewOnly ? (
              <span
                data-slot="browser-preview-only-badge"
                className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground group-hover/step-row:bg-background/60"
              >
                {t('nativeTools.browser.previewOnlyBadge')}
              </span>
            ) : null}

            {detail.action === 'BROWSER_TOOL_ACTION_LIST_TABS' && detail.tabCount > 0 ? (
              <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular group-hover/step-row:bg-background/60">
                {t('nativeTools.browser.tabCountBadge', { count: detail.tabCount })}
              </span>
            ) : null}

            {subLabel ? (
              <span
                title={subLabel}
                className={cn(
                  'min-w-0 truncate text-[12px]',
                  detail.action === 'BROWSER_TOOL_ACTION_CDP_COMMAND' && 'font-mono',
                  isRunning && !isFailed
                    ? 'verdor-step-text-shimmer-muted'
                    : 'text-muted-foreground',
                )}
              >
                {subLabel}
              </span>
            ) : null}
          </span>

          <NativePhaseStatusTag tool={tool} phase={meta.phase} />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canJump ? (
            <button
              type="button"
              data-slot="browser-jump-btn"
              title={t('nativeTools.browser.openInRight')}
              aria-label={t('nativeTools.browser.openInRight')}
              onClick={handleJumpToBrowser}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <ArrowUpRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
          <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
          {waitingApproval ? <NativeApprovalWaitingTag /> : null}
          {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
        </div>
      </div>

      {hasExpandableSummary ? (
        <VelvetCollapse
          open={expanded}
          lazyMount
          onSettled={() => onDetailSettled?.()}
          dataSlot="browser-script-detail-collapse"
        >
          <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] text-muted-foreground whitespace-pre-wrap select-text">
            {scriptOutput.slice(0, 1200)}
          </pre>
        </VelvetCollapse>
      ) : null}
    </NativeStepFrame>
  );
});
BrowserToolCard.displayName = 'BrowserToolCard';

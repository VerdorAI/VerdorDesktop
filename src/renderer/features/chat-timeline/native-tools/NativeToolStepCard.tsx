/**
 * `[Renderer]` 幽篁强类型原生工具时间线卡片总分发器（`design/0093` §6）。
 *
 * @remarks
 * 严格遵循 `@grpc/proto-loader --oneofs --longs=String` 真实类型形态：
 * 按 `switch (meta.detail)` 穷举判别并从同级属性 `meta.browser` / `meta.artifact` / `meta.computer` 等
 * 提取强类型载荷（**严禁访问 `.detail.case`**）。
 */

import * as React from 'react';
import { ArrowUpRight, Layers, Loader2, SquareTerminal } from 'lucide-react';
import type { ToolInvocationMeta__Output } from '@shared/types/index';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { emitJumpToQuickShellTask } from '@/features/composer/quickShellBridge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  ArtifactSessionCard,
  extractArtifactSessionCardData,
} from '@/features/right-side/artifacts/ArtifactSessionCard';
import { BrowserToolCard } from './BrowserToolCard';
import { ComputerToolCard } from './ComputerToolCard';
import { GenericNativeToolCard } from './GenericNativeToolCard';
import { PluginToolStepCard } from './PluginToolStepCard';
import {
  isNativeToolStepRunning,
  NativeApprovalGrantedTag,
  NativeApprovalWaitingTag,
  NativeStepDuration,
  NativeStepFrame,
} from './stepChrome';

// ==============================
// 导出原生强类型卡片判别与分发组件
// ==============================

/**
 * 判断一条工具调用携带的 `toolMeta` 是否应交由 {@link NativeToolStepCard} 强类型渲染。
 *
 * @remarks
 * `TOOL_ORIGIN_HARNESS_BUILTIN`（如 `read_file` / `edit_file` / `bash`）且无 `detail` 载荷时返回 `false`，
 * 继续交由 `TimelineStep` 原有代码文件/终端渲染路径。
 */
export function shouldRenderNativeToolCard(
  meta?: ToolInvocationMeta__Output | null,
): meta is ToolInvocationMeta__Output {
  if (!meta) return false;
  if (meta.detail) return true;
  return (
    meta.origin === 'TOOL_ORIGIN_VERDOR_NATIVE' ||
    meta.origin === 'TOOL_ORIGIN_VERDOR_PLUGIN' ||
    meta.origin === 'TOOL_ORIGIN_EXTERNAL_MCP'
  );
}

/** {@link NativeToolStepCard} 组件输入属性。 */
export interface NativeToolStepCardProps {
  readonly tool: ToolCallTimelineItem;
  readonly meta: ToolInvocationMeta__Output;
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
 * `[Renderer]` 按 `switch (meta.detail)` 穷举分发幽篁第一方内置工具与扩展插件强类型卡片。
 */
export const NativeToolStepCard: React.FC<NativeToolStepCardProps> = React.memo(
  function NativeToolStepCard({
    tool,
    meta,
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
    switch (meta.detail) {
      case 'quickShellRead': {
        const detail = meta.quickShellRead;
        const isRunning = isNativeToolStepRunning(tool, meta.phase);
        const waitingApproval =
          isWaitingApproval || meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL';
        const icon = isRunning ? (
          <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
        ) : (
          <SquareTerminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
        );
        const commandSummary = detail?.commandSummary?.trim() || '';
        const grepQuery = detail?.grepQuery?.trim() || '';
        const hasLineRange =
          detail !== null &&
          detail !== undefined &&
          detail.startLine > 0 &&
          detail.endLine >= detail.startLine;
        const targetTaskId = detail?.taskId?.trim() || '';

        return (
          <NativeStepFrame
            railMode={railMode}
            showConnector={showConnector}
            icon={icon}
            stepVerb="quick_shell_read"
            nativeDomain={meta.nativeDomain}
            nativeDetail={meta.detail}
            className={className}
          >
            <div
              data-slot="quick-shell-read-tool-card"
              data-step-running={isRunning ? 'true' : undefined}
              className="flex min-w-0 flex-wrap items-center gap-1.5 py-0.5 text-[12.5px]"
            >
              <span className="font-medium text-foreground/90">
                {t('nativeTools.quickShell.readToolTitle')}
              </span>
              {commandSummary ? (
                <>
                  <span className="text-muted-foreground/60" aria-hidden="true">·</span>
                  <code className="max-w-[260px] truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11.5px] text-foreground/85 select-text">
                    {commandSummary}
                  </code>
                </>
              ) : null}
              {grepQuery ? (
                <>
                  <span className="text-muted-foreground/60" aria-hidden="true">·</span>
                  <span className="text-muted-foreground">
                    {t('nativeTools.quickShell.readToolGrep', { query: grepQuery })}
                  </span>
                </>
              ) : hasLineRange && detail ? (
                <>
                  <span className="text-muted-foreground/60" aria-hidden="true">·</span>
                  <span className="text-muted-foreground tabular">
                    {t('nativeTools.quickShell.readToolLineRange', {
                      start: detail.startLine,
                      end: detail.endLine,
                    })}
                  </span>
                </>
              ) : null}
              {targetTaskId ? (
                <button
                  type="button"
                  data-slot="quick-shell-read-locate-btn"
                  onClick={() => emitJumpToQuickShellTask(targetTaskId)}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10"
                >
                  <span>{t('nativeTools.quickShell.locateSourceCard')}</span>
                  <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : null}
              {waitingApproval ? <NativeApprovalWaitingTag /> : null}
              {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
              <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
            </div>
          </NativeStepFrame>
        );
      }

      case 'browser':
        if (meta.browser) {
          return (
            <BrowserToolCard
              tool={tool}
              meta={meta}
              detail={meta.browser}
              railMode={railMode}
              showConnector={showConnector}
              isWaitingApproval={isWaitingApproval}
              expandedDetails={expandedDetails}
              onDetailSettled={onDetailSettled}
              className={className}
            />
          );
        }
        break;

      case 'artifact': {
        const cardData = extractArtifactSessionCardData(tool);
        if (cardData) {
          const isRunning = isNativeToolStepRunning(tool, meta.phase);
          const waitingApproval =
            isWaitingApproval || meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL';
          const icon = isRunning ? (
            <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
          ) : (
            <Layers className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          );
          return (
            <NativeStepFrame
              railMode={railMode}
              showConnector={showConnector}
              icon={icon}
              stepVerb="artifact"
              nativeDomain={meta.nativeDomain}
              nativeDetail={meta.detail}
              className={className}
            >
              <div
                data-step-running={isRunning ? 'true' : undefined}
                className="flex min-w-0 flex-wrap items-center gap-2 py-0.5"
              >
                <ArtifactSessionCard data={cardData} isRunning={isRunning} />
                {waitingApproval ? <NativeApprovalWaitingTag /> : null}
                {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
                <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
              </div>
            </NativeStepFrame>
          );
        }
        return (
          <GenericNativeToolCard
            tool={tool}
            meta={meta}
            railMode={railMode}
            showConnector={showConnector}
            isWaitingApproval={isWaitingApproval}
            className={className}
          />
        );
      }

      case 'computer':
        return (
          <ComputerToolCard
            tool={tool}
            meta={meta}
            detail={meta.computer}
            railMode={railMode}
            showConnector={showConnector}
            isWaitingApproval={isWaitingApproval}
            className={className}
          />
        );

      case 'plugin':
        return (
          <PluginToolStepCard
            tool={tool}
            meta={meta}
            detail={meta.plugin}
            railMode={railMode}
            showConnector={showConnector}
            isWaitingApproval={isWaitingApproval}
            expandedDetails={expandedDetails}
            onDetailSettled={onDetailSettled}
            nodeId={nodeId}
            sessionId={sessionId}
            className={className}
          />
        );

      case 'comment':
      case 'subsession':
      case 'workspaceMount':
      case 'automation':
      case 'skill':
      case 'sessionMeta':
        return (
          <GenericNativeToolCard
            tool={tool}
            meta={meta}
            railMode={railMode}
            showConnector={showConnector}
            isWaitingApproval={isWaitingApproval}
            className={className}
          />
        );

      default:
        break;
    }

    // Fail-Closed C5 守卫：未携带 detail 的 Computer Use 工具一律强制走脱敏卡
    if (meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_COMPUTER') {
      return (
        <ComputerToolCard
          tool={tool}
          meta={meta}
          detail={meta.computer}
          railMode={railMode}
          showConnector={showConnector}
          isWaitingApproval={isWaitingApproval}
          className={className}
        />
      );
    }

    return (
      <GenericNativeToolCard
        tool={tool}
        meta={meta}
        railMode={railMode}
        showConnector={showConnector}
        isWaitingApproval={isWaitingApproval}
        className={className}
      />
    );
  },
);
NativeToolStepCard.displayName = 'NativeToolStepCard';

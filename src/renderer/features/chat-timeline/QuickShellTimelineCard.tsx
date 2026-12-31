/**
 * `[Renderer]` 对话时间线快捷终端一等执行卡片组件（`design/0104` §3）。
 *
 * @remarks
 * - 以独立屏障块（`quick_shell_card`）呈现在对话流中，不接入左侧 AI 过程语义轨；
 * - 运行中且本地持有活跃任务摘要时复用 `<XtermViewport enableWebgl={false} embedded chromeMode="embedded" />`（固定 `220px` 高），
 *   历史或退出态呈现洁净 `select-text` 等宽输出预览（最大 `220px` 可滚动）；
 * - 长驻命令（运行超过 `30s` 或识别到本地预览地址）柔和提供「转入后台并让助手继续」按钮；
 * - 退出后按 `continuationState` 呈现真实状态徽标，并在未自动续答时提供「让助手继续回答」「附带说明追问」「在右侧终端打开」动作。
 */

import * as React from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownRight,
  ExternalLink,
  Folder,
  MessageSquarePlus,
  Square,
  SquareTerminal,
} from 'lucide-react';
import {
  isTaskStatusTerminal,
  type BackgroundTaskSummary__Output,
  type QuickShellContentBlock__Output,
} from '@shared/types/index';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { QuickShellTimelineItem } from '@/entities/timeline/index';
import { emitInsertShellRef } from '@/features/composer/quickShellBridge';
import { acquireTerminalWatch } from '@/features/terminal/useKeepAliveXterm';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出快捷终端时间线卡片属性契约
// ==============================

/** {@link QuickShellTimelineCard} 组件属性。 */
export interface QuickShellTimelineCardProps {
  /** 时间线快捷终端条目数据。 */
  readonly item: QuickShellTimelineItem;
  /** 所属会话 ID（供续答与引用芯片跳转使用）。 */
  readonly sessionId?: string;
  /** 目标设备节点 ID。 */
  readonly nodeId?: string;
  /** 当前会话是否允许写入/触发续答。 */
  readonly isSessionWritable?: boolean;
  /** 是否正处于引用芯片跳转后的短暂高亮态。 */
  readonly highlighted?: boolean;
  /** 展开/收起过渡落稳后通知虚拟列表刷新测高。 */
  readonly onLayoutSettled?: () => void;
}

// ==============================
// 私有格式化与任务查找辅助
// ==============================

const LONG_RUNNING_HINT_THRESHOLD_MS = 30_000;

function formatQuickShellDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(secs < 10 ? 1 : 0)}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = Math.floor(secs % 60);
  return `${mins}m ${remSecs}s`;
}

function extractShortDirName(dir: string): string {
  const clean = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) || clean : clean;
}

function formatShortCommandLabel(command: string): string {
  const singleLine = command.replace(/\s+/g, ' ').trim();
  return singleLine.length > 48 ? `${singleLine.slice(0, 45)}…` : singleLine;
}

function findLiveTask(
  state: Pick<
    ReturnType<typeof useTerminalStore.getState>,
    'tasks' | 'sessionTasksBySessionId' | 'byNode'
  >,
  taskId: string,
  nodeId?: string,
): BackgroundTaskSummary__Output | undefined {
  if (!taskId) return undefined;
  const searchBucket = (
    tasks: readonly BackgroundTaskSummary__Output[] | undefined,
    bySession: Readonly<Record<string, readonly BackgroundTaskSummary__Output[]>> | undefined,
  ): BackgroundTaskSummary__Output | undefined => {
    if (tasks) {
      for (const t of tasks) {
        if (t.taskId === taskId) return t;
      }
    }
    if (bySession) {
      for (const list of Object.values(bySession)) {
        for (const t of list) {
          if (t.taskId === taskId) return t;
        }
      }
    }
    return undefined;
  };
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode && state.byNode?.[cleanNode]) {
    const bucket = state.byNode[cleanNode];
    const hit = searchBucket(bucket?.tasks, bucket?.sessionTasksBySessionId);
    if (hit) return hit;
  }
  const topHit = searchBucket(state.tasks, state.sessionTasksBySessionId);
  if (topHit) return topHit;
  if (state.byNode) {
    for (const bucket of Object.values(state.byNode)) {
      const hit = searchBucket(bucket?.tasks, bucket?.sessionTasksBySessionId);
      if (hit) return hit;
    }
  }
  return undefined;
}

function resolveQuickShellStatusTone(
  block: QuickShellContentBlock__Output,
): 'running' | 'success' | 'danger' | 'muted' {
  if (block.status === 'TASK_STATUS_RUNNING') return 'running';
  if (block.status === 'TASK_STATUS_EXITED' && block.exitCode === 0) return 'success';
  if (block.status === 'TASK_STATUS_KILLED' || block.status === 'TASK_STATUS_CANCELLED') {
    return 'muted';
  }
  return 'danger';
}

// ==============================
// 导出快捷终端时间线卡片组件
// ==============================

/**
 * `[Renderer]` 对话时间线内的一等快捷终端执行卡片（`design/0104`）。
 */
export const QuickShellTimelineCard: React.FC<QuickShellTimelineCardProps> = React.memo(
  function QuickShellTimelineCard({
    item,
    sessionId,
    nodeId,
    isSessionWritable = true,
    highlighted = false,
    onLayoutSettled,
  }) {
    const { t } = useAppTranslation(['chat', 'common']);
    const { block } = item;
    const taskId = block.taskId;
    const liveTask = useTerminalStore((s) => findLiveTask(s, taskId, nodeId));
    const connectionStatus = useConnectionStore((s) => s.connection.status);

    const isRunning =
      block.status === 'TASK_STATUS_RUNNING' || liveTask?.status === 'TASK_STATUS_RUNNING';
    const isTerminal = !isRunning && isTaskStatusTerminal(block.status);
    const hasOutputContent = Boolean(block.outputPreview.trim() || block.binaryOmitted);

    const [expanded, setExpanded] = React.useState<boolean>(() => isRunning || hasOutputContent);
    const [copied, setCopied] = React.useState(false);
    const [submitting, setSubmitting] = React.useState(false);
    const [localContinued, setLocalContinued] = React.useState(false);
    const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
    const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    // 运行期间每秒推进一次耗时，用于柔和触发 30s 长驻命令引导
    React.useEffect(() => {
      if (!isRunning) return;
      const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
      return () => window.clearInterval(timer);
    }, [isRunning]);

    React.useEffect(() => {
      return () => {
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      };
    }, []);

    const liveCreatedMs = Number(liveTask?.createdUnixMs || 0);
    const startedMs =
      Number.isFinite(liveCreatedMs) && liveCreatedMs > 0
        ? liveCreatedMs
        : item.timestampUnixMs || 0;
    const storedDurationMs = Number(block.durationMs || 0);
    const elapsedMs = isRunning
      ? startedMs > 0
        ? Math.max(0, nowMs - startedMs)
        : 0
      : storedDurationMs;
    const durationText = formatQuickShellDuration(elapsedMs);
    const shortDir = extractShortDirName(block.workingDir);
    const statusTone = resolveQuickShellStatusTone(block);

    const statusLabel = isRunning
      ? block.detachedToBackground
        ? t('chat:nativeTools.quickShell.detached')
        : t('chat:nativeTools.quickShell.running')
      : block.status === 'TASK_STATUS_EXITED' && block.exitCode === 0
        ? t('chat:nativeTools.quickShell.exitedOk')
        : block.status === 'TASK_STATUS_EXITED'
          ? t('chat:nativeTools.quickShell.exitedWithCode', { code: block.exitCode })
          : block.status === 'TASK_STATUS_KILLED' || block.status === 'TASK_STATUS_CANCELLED'
            ? t('chat:nativeTools.quickShell.stopped')
            : t('chat:nativeTools.quickShell.failed');

    const detectedUrl = (block.detectedLocalUrl || liveTask?.detectedLocalUrl || '').trim();
    const showLongRunningGuide = Boolean(
      isRunning &&
        !block.detachedToBackground &&
        sessionId &&
        isSessionWritable &&
        (elapsedMs >= LONG_RUNNING_HINT_THRESHOLD_MS || Boolean(detectedUrl)),
    );

    const isAlreadyContinued =
      localContinued ||
      block.continuationState === 'QUICK_SHELL_CONTINUATION_STATE_CONTINUED' ||
      block.continuationState === 'QUICK_SHELL_CONTINUATION_STATE_QUEUED';

    const continuationStatusText = (() => {
      if (block.detachedToBackground) {
        return t('chat:nativeTools.quickShell.detached');
      }
      if (block.continuationState === 'QUICK_SHELL_CONTINUATION_STATE_PENDING_EXIT' && isRunning) {
        return t('chat:nativeTools.quickShell.waitingForExit');
      }
      if (block.continuationState === 'QUICK_SHELL_CONTINUATION_STATE_QUEUED') {
        return t('chat:nativeTools.quickShell.queuedForAssistant');
      }
      if (
        localContinued ||
        block.continuationState === 'QUICK_SHELL_CONTINUATION_STATE_CONTINUED'
      ) {
        return t('chat:nativeTools.quickShell.continuedByAssistant');
      }
      if (isTerminal) {
        return t('chat:nativeTools.quickShell.localOnlyDone');
      }
      return '';
    })();

    const handleCopyOutput = async () => {
      const textToCopy = block.outputPreview || block.command;
      if (!textToCopy) return;
      try {
        await navigator.clipboard.writeText(textToCopy);
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
      } catch {
        // 无剪贴板权限时静默忽略
      }
    };

    const handleStop = () => {
      if (!taskId) return;
      void useTerminalStore.getState().killTask(taskId, false).catch((err) => {
        useUiStore.getState().pushToast(presentError(err).message);
      });
    };

    const handleOpenInRightTerminal = () => {
      if (!taskId) return;
      const releaseBridge = isRunning ? acquireTerminalWatch(taskId, nodeId) : null;
      useTerminalStore.getState().setActiveTask(taskId);
      const ui = useUiStore.getState();
      ui.openModuleInPane(0, 'terminal');
      ui.selectItemForSheet(0, taskId);
      if (releaseBridge) {
        window.setTimeout(() => {
          releaseBridge();
        }, 350);
      }
    };

    const handleContinueWithAssistant = async (detachIfRunning = false) => {
      if (!sessionId || !taskId || !isSessionWritable || submitting) return;
      setSubmitting(true);
      try {
        await useSessionStore.getState().sendCommand({
          sessionId,
          continueQuickShell: {
            taskId,
            detachIfRunning,
          },
        });
        setLocalContinued(true);
      } catch (err) {
        useUiStore.getState().pushToast(presentError(err).message);
      } finally {
        setSubmitting(false);
      }
    };

    const handleAskWithNote = () => {
      if (!sessionId || !taskId) return;
      emitInsertShellRef({
        sessionId,
        taskId,
        label: formatShortCommandLabel(block.command || taskId),
      });
    };

    const canRenderLiveXterm = Boolean(isRunning && liveTask && expanded);
    const canAttach = connectionStatus === 'connected';

    return (
      <div
        data-slot="quick-shell-timeline-card"
        data-quick-shell-task-id={taskId}
        data-quick-shell-status={block.status}
        data-quick-shell-highlighted={highlighted ? 'true' : undefined}
        className={cn(
          'overflow-hidden rounded-lg border border-border bg-card text-foreground transition-shadow duration-200',
          highlighted && 'ring-2 ring-emphasis/45 border-emphasis/50',
        )}
      >
        {/* 卡片顶栏：命令行 + 工作目录 + 状态胶囊 + 耗时 + 轻量操作 */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 select-none">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <SquareTerminal
              className="size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <code
              data-slot="quick-shell-card-command"
              title={block.command}
              className="min-w-0 truncate font-mono text-[12.5px] font-medium text-foreground select-text"
            >
              {block.command}
            </code>
            {shortDir ? (
              <span
                title={block.workingDir}
                className="hidden shrink-0 items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground sm:inline-flex"
              >
                <Folder className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="max-w-[120px] truncate">{shortDir}</span>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span
              data-slot="quick-shell-card-status"
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                statusTone === 'running' && 'bg-primary/12 text-emphasis',
                statusTone === 'success' && 'bg-muted/70 text-foreground/85',
                statusTone === 'muted' && 'bg-muted/70 text-muted-foreground',
                statusTone === 'danger' && 'bg-destructive/12 text-destructive',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 rounded-full',
                  statusTone === 'running' && 'bg-primary dot-running',
                  statusTone === 'success' && 'bg-[var(--verdor-done)]',
                  statusTone === 'muted' && 'bg-muted-foreground/60',
                  statusTone === 'danger' && 'bg-destructive',
                )}
              />
              <span>{statusLabel}</span>
            </span>

            {durationText ? (
              <span className="font-mono text-[11px] text-muted-foreground/80 tabular">
                {durationText}
              </span>
            ) : null}

            {isRunning ? (
              <button
                type="button"
                data-slot="quick-shell-card-stop"
                onClick={handleStop}
                aria-label={t('common:quickShell.stop')}
                title={t('common:quickShell.stop')}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive/10"
              >
                <Square className="size-3 fill-current" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('common:quickShell.stop')}</span>
              </button>
            ) : null}

            {block.outputPreview ? (
              <button
                type="button"
                data-slot="quick-shell-card-copy"
                onClick={() => void handleCopyOutput()}
                aria-label={t('chat:nativeTools.quickShell.copyOutput')}
                title={
                  copied
                    ? t('chat:nativeTools.quickShell.outputCopied')
                    : t('chat:nativeTools.quickShell.copyOutput')
                }
                className="inline-flex size-6 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-foreground"
              >
                {copied ? (
                  <Check className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              data-slot="quick-shell-card-open-terminal"
              onClick={handleOpenInRightTerminal}
              aria-label={t('chat:nativeTools.quickShell.openInTerminal')}
              title={t('chat:nativeTools.quickShell.openInTerminal')}
              className="inline-flex size-6 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-foreground"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-slot="quick-shell-card-toggle"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={expanded ? t('common:quickShell.collapse') : t('common:quickShell.expand')}
              className="inline-flex size-6 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-foreground"
            >
              {expanded ? (
                <ChevronUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* 展开输出体：运行中实时 PTY 或退出后固定 220px 洁净文本预览 */}
        <VelvetCollapse
          open={expanded}
          onSettled={() => onLayoutSettled?.()}
          dataSlot="quick-shell-card-body-collapse"
        >
          <div className="border-t border-border/70 bg-muted/20">
            {canRenderLiveXterm && liveTask ? (
              <div
                data-slot="quick-shell-card-live-pty"
                className="relative h-[220px] w-full overflow-hidden"
              >
                <XtermViewport
                  task={liveTask}
                  nodeId={nodeId}
                  visible={expanded}
                  allowRemoteResize={false}
                  enableWebgl={false}
                  embedded
                  chromeMode="embedded"
                  canAttach={canAttach}
                />
              </div>
            ) : block.binaryOmitted ? (
              <div className="px-3.5 py-3 text-xs text-muted-foreground select-none">
                {t('chat:nativeTools.quickShell.binaryOmittedHint')}
              </div>
            ) : block.outputPreview ? (
              <pre
                data-slot="quick-shell-card-output"
                className="max-h-[220px] overflow-auto px-3.5 py-2.5 font-mono text-[12px] leading-[1.55] text-foreground/90 whitespace-pre-wrap break-words select-text"
              >
                {block.outputPreview}
              </pre>
            ) : (
              <div className="px-3.5 py-2.5 text-xs text-muted-foreground select-none">
                {isRunning
                  ? t('chat:nativeTools.quickShell.noOutputYet')
                  : t('chat:nativeTools.quickShell.emptyOutput')}
              </div>
            )}

            {block.outputTruncated ? (
              <div
                data-slot="quick-shell-card-truncated-hint"
                className="border-t border-border/50 bg-muted/35 px-3.5 py-1.5 text-[11px] text-muted-foreground select-none"
              >
                {t('chat:nativeTools.quickShell.truncatedHint')}
              </div>
            ) : null}
          </div>
        </VelvetCollapse>

        {/* 长驻命令引导条（运行超 30s 或检测到本地端口） */}
        {showLongRunningGuide ? (
          <div
            data-slot="quick-shell-card-long-running"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-3 py-1.5 text-[11px] select-none"
          >
            <span className="text-muted-foreground">
              {t('chat:nativeTools.quickShell.longRunningHint')}
            </span>
            <button
              type="button"
              data-slot="quick-shell-card-detach-continue"
              disabled={submitting}
              onClick={() => void handleContinueWithAssistant(true)}
              className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/12 px-2 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-primary/18 disabled:opacity-50"
            >
              <CornerDownRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('chat:nativeTools.quickShell.keepInBackgroundAndContinue')}</span>
            </button>
          </div>
        ) : null}

        {/* 底栏：接续状态说明与退出后主动决策按钮 */}
        {continuationStatusText || (isTerminal && sessionId && isSessionWritable) ? (
          <div
            data-slot="quick-shell-card-footer"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-card/70 px-3 py-1.5 text-[11px] select-none"
          >
            <span className="text-muted-foreground">{continuationStatusText}</span>

            {isTerminal && sessionId && isSessionWritable ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {!isAlreadyContinued ? (
                  <button
                    type="button"
                    data-slot="quick-shell-card-continue"
                    disabled={submitting}
                    onClick={() => void handleContinueWithAssistant(false)}
                    className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/12 px-2 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-primary/18 disabled:opacity-50"
                  >
                    <CornerDownRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('chat:nativeTools.quickShell.continueWithAssistant')}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  data-slot="quick-shell-card-ask-note"
                  onClick={handleAskWithNote}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-background/80 px-2 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-muted"
                >
                  <MessageSquarePlus className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('chat:nativeTools.quickShell.askWithNote')}</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  },
);

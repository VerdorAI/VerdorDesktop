/**
 * `[Renderer]` 终端视口归属认领栏、只读观测横幅与任务状态/来源自然语言格式化模块。
 *
 * @remarks
 * 承接 `design/0012`（交互式终端视口所有权与 Agent 介入锁）、`design/0081`（`TaskCapabilities` 三层只读硬门禁）
 * 及 `spec/0007`（面向用户的自然状态与引擎名称映射，禁止透出底层协议缩写）。
 */

import { useState } from 'react';
import { Hand, Lock } from 'lucide-react';
import {
  inferTaskCategory,
  resolveEffectiveSessionControlMode,
  type BackgroundTaskSummary__Output,
  type SessionSummary__Output,
  type TaskCapabilities__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import type { StatusMicroBadgeProps } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { useTerminalStore } from '@/stores/terminal.store';

// ==============================
// 导出任务状态与来源格式化辅助
// ==============================

/** 终端与调度展示层共享的翻译函数签名。 */
export type TaskTranslateFn = (key: string, options?: Record<string, unknown>) => string;

const DEFAULT_INTERACTIVE_CAPABILITIES: TaskCapabilities__Output = {
  canWriteInput: true,
  canResizeViewport: true,
  canStopDirectly: true,
  canRequestAgentStop: false,
};

/**
 * 将后端状态原因码映射为面向用户的自然语言短语，避免暴露内部原因枚举。
 */
export function resolveTaskStatusReasonLabel(
  reason: string | undefined | null,
  t: TaskTranslateFn,
): string {
  const normalized = (reason || '').trim().toLowerCase();
  if (!normalized) return '';
  if (normalized === 'daemon_restarted') return t('board.terminals.reasonDaemonRestarted');
  if (normalized === 'harness_closed') return t('board.terminals.reasonHarnessClosed');
  if (normalized === 'paused' || normalized === 'schedule_paused') {
    return t('board.terminals.reasonPaused');
  }
  if (normalized === 'stopped_by_user') {
    return t('board.terminals.reasonStoppedByUser');
  }
  return '';
}

/**
 * 统一格式化后台任务、终端与定时计划的胶囊状态文案，根治非运行态误报「退出 0」。
 */
export function formatTaskStatusLabel(
  task: BackgroundTaskSummary__Output,
  t: TaskTranslateFn,
): string {
  switch (task.status) {
    case 'TASK_STATUS_RUNNING':
      return t('terminal.tab.running');
    case 'TASK_STATUS_SCHEDULED':
      return t('terminal.tab.scheduled');
    case 'TASK_STATUS_CANCELLED': {
      const reason = (task.statusReason || '').trim().toLowerCase();
      if (reason === 'paused' || reason === 'schedule_paused') {
        return t('board.terminals.reasonPaused');
      }
      if (reason === 'stopped_by_user') {
        return t('board.terminals.reasonStoppedByUser');
      }
      return t('terminal.tab.cancelled');
    }
    case 'TASK_STATUS_KILLED': {
      const reason = (task.statusReason || '').trim().toLowerCase();
      if (reason === 'stopped_by_user') {
        return t('board.terminals.reasonStoppedByUser');
      }
      return t('terminal.tab.killed');
    }
    case 'TASK_STATUS_FAILED':
      return t('terminal.tab.failed');
    case 'TASK_STATUS_UNKNOWN': {
      const reason = resolveTaskStatusReasonLabel(task.statusReason, t);
      return reason
        ? t('terminal.tab.unknownStatusDetail', { reason })
        : t('terminal.tab.unknown');
    }
    case 'TASK_STATUS_EXITED': {
      if (task.hasExitCode) {
        return t('terminal.tab.exited', { code: task.exitCode });
      }
      const reason = resolveTaskStatusReasonLabel(task.statusReason, t);
      if (reason) {
        return reason;
      }
      const category = inferTaskCategory(task);
      if (
        category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER' ||
        category === 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND'
      ) {
        return t('board.terminals.statusDone');
      }
      return t('terminal.tab.exited', { code: task.exitCode });
    }
    default:
      return t('terminal.tab.unknown');
  }
}

/**
 * 格式化 `XtermViewport` 非运行态顶栏状态说明，仅在确有退出码时附带退出码。
 */
export function formatXtermNonRunningBanner(
  task: BackgroundTaskSummary__Output,
  t: TaskTranslateFn,
): string {
  switch (task.status) {
    case 'TASK_STATUS_SCHEDULED':
      return t('terminal.tab.scheduled');
    case 'TASK_STATUS_CANCELLED': {
      const reason = (task.statusReason || '').trim().toLowerCase();
      if (reason === 'paused' || reason === 'schedule_paused') {
        return t('board.terminals.reasonPaused');
      }
      if (reason === 'stopped_by_user') {
        return t('board.terminals.reasonStoppedByUser');
      }
      return t('terminal.tab.cancelled');
    }
    case 'TASK_STATUS_KILLED': {
      const reason = (task.statusReason || '').trim().toLowerCase();
      if (reason === 'stopped_by_user') {
        return t('board.terminals.reasonStoppedByUser');
      }
      return t('terminal.tab.killed');
    }
    case 'TASK_STATUS_FAILED':
      return task.hasExitCode
        ? t('terminal.xterm.exitStatus', {
            status: t('terminal.xterm.taskFailed'),
            code: task.exitCode,
          })
        : t('terminal.xterm.taskFailed');
    case 'TASK_STATUS_UNKNOWN': {
      const reason = resolveTaskStatusReasonLabel(task.statusReason, t);
      return reason
        ? t('terminal.tab.unknownStatusDetail', { reason })
        : t('terminal.tab.unknown');
    }
    case 'TASK_STATUS_EXITED': {
      if (task.hasExitCode) {
        return t('terminal.xterm.exitStatus', {
          status: t('terminal.xterm.processExited'),
          code: task.exitCode,
        });
      }
      const reason = resolveTaskStatusReasonLabel(task.statusReason, t);
      return reason
        ? t('board.terminals.sourceWithDetail', {
            source: t('terminal.xterm.processExited'),
            detail: reason,
          })
        : t('terminal.xterm.processExited');
    }
    default:
      return t('terminal.tab.unknown');
  }
}

/**
 * 依据任务状态返回语义化的 `StatusMicroBadge` 色调。
 */
export function resolveTaskStatusTone(
  task: BackgroundTaskSummary__Output,
): NonNullable<StatusMicroBadgeProps['tone']> {
  switch (task.status) {
    case 'TASK_STATUS_RUNNING':
      return 'primary';
    case 'TASK_STATUS_SCHEDULED':
      return 'lapis';
    case 'TASK_STATUS_FAILED':
      return 'destructive';
    case 'TASK_STATUS_UNKNOWN':
      return 'amber';
    case 'TASK_STATUS_EXITED':
      return task.hasExitCode && task.exitCode !== 0 ? 'destructive' : 'muted';
    default:
      return 'muted';
  }
}

/**
 * 依据任务状态返回小圆点语义背景类名。
 */
export function resolveTaskStatusDotClass(task: BackgroundTaskSummary__Output): string {
  switch (task.status) {
    case 'TASK_STATUS_RUNNING':
      return 'bg-primary';
    case 'TASK_STATUS_SCHEDULED':
      return 'bg-[var(--verdor-lapis)]';
    case 'TASK_STATUS_FAILED':
      return 'bg-destructive';
    case 'TASK_STATUS_UNKNOWN':
      return 'bg-[var(--verdor-amber)]';
    default:
      return 'bg-muted-foreground/45';
  }
}

/**
 * 从当前会话摘要推导面向用户的自然助手名称，绝不输出底层协议缩写。
 */
export function resolveSessionAgentLabel(
  session: SessionSummary__Output | null | undefined,
): string {
  if (!session) return '';
  switch (session.harnessKind) {
    case 'HARNESS_KIND_BAMBOO':
      return 'Bamboo';
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
      return 'Codex';
    case 'HARNESS_KIND_PI':
      return 'Pi';
    case 'HARNESS_KIND_ANTIGRAVITY':
      return 'Antigravity';
    default: {
      const provider = (session.providerId || '').trim();
      const lower = provider.toLowerCase();
      if (!lower || lower.includes('acp')) return '';
      if (lower.includes('antigravity') || lower === 'agy') return 'Antigravity';
      if (lower.includes('claude')) return 'Claude Code';
      if (lower.includes('codex')) return 'Codex';
      if (lower.includes('gemini')) return 'Gemini';
      if (lower.includes('bamboo')) return 'Bamboo';
      if (lower === 'pi') return 'Pi';
      return provider;
    }
  }
}

/**
 * 将任务来源引擎映射为面向用户的自然显示名（绝不裸露底层协议术语）。
 */
export function resolveTaskSourceLabel(
  task: BackgroundTaskSummary__Output,
  sessionAgentLabel: string,
  t: TaskTranslateFn,
): string {
  const raw = (task.sourceEngine || '').trim();
  const lower = raw.toLowerCase();
  if (lower === 'claude-code' || lower === 'claude_code' || lower === 'claude') return 'Claude Code';
  if (lower === 'codex') return 'Codex';
  if (lower === 'pi') return 'Pi';
  if (lower === 'antigravity' || lower === 'agy') return 'Antigravity';
  if (lower === 'bamboo') return 'Bamboo';
  if (lower === 'automation') return t('board.terminals.automationLabel');
  if (!lower || lower === 'acp' || lower.includes('acp')) {
    if (sessionAgentLabel && !/acp/i.test(sessionAgentLabel)) {
      return sessionAgentLabel;
    }
    return t('board.terminals.agentFallback');
  }
  return raw;
}

/**
 * 判定当前会话是否允许用户发送新的控制类引导消息（归档、托管中或待核对态均不可写）。
 */
export function isSessionWritableForTaskControl(
  sessionId: string | null | undefined,
  session: SessionSummary__Output | null | undefined,
  archived: boolean,
): boolean {
  if (!sessionId || archived) return false;
  if (resolveEffectiveSessionControlMode(session) === 'SESSION_CONTROL_MODE_AI_MANAGED') {
    return false;
  }
  if (session?.continuationState === 'CONTINUATION_PHASE_RECONCILE_REQUIRED') {
    return false;
  }
  return true;
}

// ==============================
// 导出视口归属与只读横幅组件
// ==============================

/** {@link ViewportClaimBar} 组件属性。 */
export interface ViewportClaimBarProps {
  /** 目标后台任务 ID。 */
  taskId: string;
  /** 当前客户端是否持有该 PTY 任务的视口控制权。 */
  ownsViewport: boolean;
  /** 任务是否属于智能体创建的会话级 PTY（需要用户显式解锁才允许键盘写入）。 */
  agent: boolean;
  /** 智能体 PTY 当前是否已被用户手动解锁输入。 */
  unlocked: boolean;
  /** 读取当前终端可见行列尺寸的回调，用于认领视口时同步给后端。 */
  dimensions: () => { cols: number; rows: number };
  /** 任务操作能力位图；缺失写入与改尺寸能力时强制切换为纯只读说明栏。 */
  capabilities?: TaskCapabilities__Output;
  /** 可选目标设备节点 ID，用于跨设备认领视口。 */
  nodeId?: string;
  /** 面向用户的来源智能体或任务渠道显示名。 */
  sourceLabel?: string;
  /** 任务是否已进入终态历史只读模式。 @defaultValue false */
  isHistorical?: boolean;
  /** 后端附带的状态原因码（如 `log_evicted` 时提示日志已回收）。 */
  statusReason?: string;
  /** 持久化日志是否已触发滚动截断。 */
  logTruncated?: boolean;
}

/**
 * 展示视口归属、Agent 介入状态或强只读说明横幅。
 *
 * @remarks
 * 当任务不具备写入与尺寸控制能力（`!canWriteInput && !canResizeViewport`）时，
 * 严格隐藏全部接管与解锁交互按钮，仅渲染静默只读说明栏。
 */
export function ViewportClaimBar({
  taskId,
  nodeId,
  ownsViewport,
  agent,
  unlocked,
  dimensions,
  capabilities = DEFAULT_INTERACTIVE_CAPABILITIES,
  sourceLabel = '',
  isHistorical = false,
  statusReason,
}: ViewportClaimBarProps) {
  const { t } = useAppTranslation('rightSide');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isReadOnly = !capabilities.canWriteInput && !capabilities.canResizeViewport;
  if (isReadOnly) {
    const resolvedAgent = sourceLabel.trim() || t('board.terminals.agentFallback');
    const bannerText = isHistorical
      ? t('terminal.tab.readOnlyHistoryBanner')
      : t('terminal.tab.readOnlyBanner', { agent: resolvedAgent });
    const showEvictedNotice = isHistorical && statusReason === 'log_evicted';

    return (
      <div
        data-slot="terminal-readonly-banner"
        className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-muted/50 px-2.5 py-1 text-[11.5px] text-muted-foreground select-none"
      >
        <Lock className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{bannerText}</span>
        {showEvictedNotice ? (
          <span className="shrink-0 text-[11px] text-muted-foreground/85">
            {t('terminal.tab.logEvictedNotice')}
          </span>
        ) : null}
      </div>
    );
  }

  if (ownsViewport && !agent) return null;

  const claim = async () => {
    setBusy(true);
    setError('');
    try {
      const { cols, rows } = dimensions();
      const result = await useTerminalStore.getState().claimViewport(taskId, cols, rows, nodeId);
      if (!result.ok) setError(result.message || t('terminal.viewportClaim.claimFailed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.viewportClaim.claimFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 space-y-1 border-b border-border bg-muted/60 px-2 py-1 text-xs text-muted-foreground select-none">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {!ownsViewport ? (
          <>
            <Lock className="size-3 shrink-0" aria-hidden="true" />
            <span>
              {agent && !unlocked
                ? t('terminal.viewportClaim.agentReadOnly')
                : t('terminal.viewportClaim.readOnly')}
            </span>
            {capabilities.canResizeViewport ? (
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => void claim()}
                disabled={busy}
              >
                <Hand className="size-3" aria-hidden="true" /> {t('terminal.viewportClaim.takeControl')}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Lock className="size-3 shrink-0" aria-hidden="true" />
            <span>
              {unlocked
                ? t('terminal.viewportClaim.agentUnlocked')
                : t('terminal.viewportClaim.agentReadOnly')}
            </span>
            {capabilities.canWriteInput ? (
              <Button
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs"
                aria-pressed={unlocked}
                onClick={() => useTerminalStore.getState().setAgentInputUnlocked(taskId, !unlocked)}
              >
                {unlocked
                  ? t('terminal.viewportClaim.restoreReadOnly')
                  : t('terminal.viewportClaim.interveneInput')}
              </Button>
            ) : null}
          </>
        )}
      </div>
      {error && !ownsViewport ? (
        <p role="alert" className="text-destructive">
          {presentError(error).message}
        </p>
      ) : null}
    </div>
  );
}

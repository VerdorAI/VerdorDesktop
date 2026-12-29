/**
 * `[Renderer]` 只读结构化后台调度与时间线视口组件模块（对应 `design/0081`、`spec/0007` 与 `spec/0008`）。
 *
 * @remarks
 * 为 `TASK_LOG_FORMAT_STRUCTURED_TIMELINE` 类后台调度任务提供纯只读摘要卡、下次触发倒计时、
 * 关联持久化自动化（`AutomationService`）快捷启停/立即执行与结构化事件时间线。
 */

import { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  ExternalLink,
  MessageSquareQuote,
  Pause,
  Play,
  Repeat,
} from 'lucide-react';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  isTaskStatusActive,
  normalizeAutomationSchedule,
  type AutomationScheduleDto,
  type BackgroundTaskSummary__Output,
  type TaskTimelineEvent__Output,
} from '@shared/types/index';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useAutomationStore } from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  formatTaskStatusLabel,
  resolveTaskStatusTone,
  type TaskTranslateFn,
} from './ViewportClaimBar';

// ==============================
// 导出属性契约
// ==============================

/** {@link ReadOnlyScheduleViewport} 组件属性。 */
export interface ReadOnlyScheduleViewportProps {
  /** 待展示的后台调度任务摘要。 */
  task: BackgroundTaskSummary__Output;
  /** 目标节点当前是否已连接；未连接时禁用远端拉取与自动化控制按钮。 @defaultValue true */
  connected?: boolean;
  /** 可选所属会话 ID，用于多设备路由解析与操作后刷新会话任务列表。 */
  sessionId?: string | null;
}

// ==============================
// 私有常量与格式化辅助
// ==============================

const EMPTY_EVENTS: readonly TaskTimelineEvent__Output[] = [];
const COUNTDOWN_REFRESH_MS = 15_000;

function formatScheduleKindLabel(
  kind: string | undefined,
  recurring: boolean,
  t: TaskTranslateFn,
): string {
  const normalized = (kind || '').trim().toLowerCase();
  if (normalized === 'once_timer' || normalized === 'once' || normalized === 'timer') {
    return t('terminal.schedule.kindOnceTimer');
  }
  if (normalized === 'cron') return t('terminal.schedule.kindCron');
  if (normalized === 'interval') return t('terminal.schedule.kindInterval');
  if (normalized === 'sleep' || normalized === 'delay') return t('terminal.schedule.kindSleep');
  if (normalized === 'git' || normalized === 'git_commit' || normalized === 'git_push') {
    return t('terminal.schedule.kindGit');
  }
  if (normalized === 'webhook') return t('terminal.schedule.kindWebhook');
  return recurring
    ? t('terminal.schedule.kindCron')
    : t('terminal.schedule.kindOnceTimer');
}

function formatRelativeDuration(diffMs: number): string {
  const totalSeconds = Math.max(1, Math.floor(diffMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    const secs = totalSeconds % 60;
    return secs > 0 && totalMinutes < 5 ? `${totalMinutes}m ${secs}s` : `${totalMinutes}m`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const mins = totalMinutes % 60;
    return mins > 0 ? `${totalHours}h ${mins}m` : `${totalHours}h`;
  }
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
}

function formatTimestamp(unixMsRaw: string | number | undefined, locale: string): string {
  const ms = Number(unixMsRaw || 0);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function resolveEventDotClass(kind: string): string {
  const lower = (kind || '').trim().toLowerCase();
  if (lower.includes('fail') || lower.includes('error')) return 'bg-destructive';
  if (lower.includes('cancel') || lower.includes('pause') || lower.includes('skip')) {
    return 'bg-muted-foreground/55';
  }
  if (lower.includes('warn') || lower.includes('retry') || lower.includes('unknown')) {
    return 'bg-[var(--verdor-amber)]';
  }
  return 'bg-primary';
}

function generateRunRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `schedule-run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getScopedScheduleClient(targetNodeId?: string | null): VerdorClient {
  const client = getVerdorClient();
  const clean = (targetNodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean) as VerdorClient;
  }
  return client;
}

function resolveScheduleTargetNodeId(sessionId?: string | null): string | undefined {
  const sid = (sessionId ?? '').trim();
  if (sid) {
    const indexed = useSessionStore.getState().getSessionNodeId(sid);
    if (indexed) return indexed;
  }
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || undefined;
}

// ==============================
// 导出只读结构化调度视口组件
// ==============================

/**
 * 承载 `TASK_LOG_FORMAT_STRUCTURED_TIMELINE` 的 100% 只读结构化调度与时间线视口（对应 `design/0081`）。
 *
 * @remarks
 * 不挂载 `@xterm/xterm` 与任何键盘输入框；展示触发规则、下次触发倒计时（15s 周期刷新）、触发统计、
 * 原生自动化快捷控制与结构化执行时间线，内容区域显式启用 `select-text` 便于复制与引用；
 * 组件卸载时自动清除倒计时定时器并取消在途自动化拉取回调。
 */
export function ReadOnlyScheduleViewport({
  task,
  connected = true,
  sessionId,
}: ReadOnlyScheduleViewportProps) {
  const { t, locale } = useAppTranslation('rightSide');
  const events = useTerminalStore(
    (state) => state.timelineEventsByTaskId[task.taskId] ?? EMPTY_EVENTS,
  );
  const meta = task.scheduleMeta;
  const automationId = meta?.automationId?.trim() || '';
  const lockedNodeId = resolveScheduleTargetNodeId(task.sessionId || sessionId);
  const linkedSchedule = useAutomationStore((state) => {
    if (!automationId) return undefined;
    const nodeSchedules = lockedNodeId ? state.byNode[lockedNodeId]?.schedules : undefined;
    return (
      nodeSchedules?.find((item) => item.scheduleId === automationId) ??
      state.schedules.find((item) => item.scheduleId === automationId)
    );
  });
  const isActive = isTaskStatusActive(task.status);
  const hasLinkedSchedule = Boolean(linkedSchedule);
  const nextFireMs = Number(meta?.nextFireUnixMs || 0);
  const hasValidNextFire = isActive && Number.isFinite(nextFireMs) && nextFireMs > 0;

  const [now, setNow] = useState(() => Date.now());
  const [automationBusy, setAutomationBusy] = useState(false);

  useEffect(() => {
    if (!connected || !task.taskId) return;
    void useTerminalStore
      .getState()
      .loadTaskHistory(task.taskId, lockedNodeId ? { nodeId: lockedNodeId } : undefined);
  }, [connected, lockedNodeId, task.taskId]);

  useEffect(() => {
    if (!connected || !automationId || hasLinkedSchedule) return;
    const targetNodeId = resolveScheduleTargetNodeId(task.sessionId || sessionId);
    const client = getScopedScheduleClient(targetNodeId);
    const api = typeof client.getAutomation === 'function' ? client : client.automation;
    if (!api || typeof api.getAutomation !== 'function') return;
    let cancelled = false;
    void api
      .getAutomation(automationId)
      .then((raw) => {
        if (cancelled || !raw) return;
        const schedule = normalizeAutomationSchedule(raw);
        if (!schedule.scheduleId) return;
        const autoState = useAutomationStore.getState();
        const pool = targetNodeId
          ? (autoState.byNode[targetNodeId]?.schedules ?? autoState.schedules)
          : autoState.schedules;
        const alreadyPresent = pool.some((item) => item.scheduleId === schedule.scheduleId);
        if (!alreadyPresent) {
          autoState.upsertSchedule(schedule, targetNodeId);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [connected, automationId, hasLinkedSchedule, task.sessionId, sessionId]);

  useEffect(() => {
    if (!hasValidNextFire) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, COUNTDOWN_REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasValidNextFire, nextFireMs]);

  const orderedEvents = useMemo(() => {
    return [...events].sort((a, b) => Number(b.timestampUnixMs || 0) - Number(a.timestampUnixMs || 0));
  }, [events]);

  const normalizedStatusReason = (task.statusReason || '').trim().toLowerCase();
  const isAutomationPaused = linkedSchedule
    ? !linkedSchedule.enabled
    : normalizedStatusReason === 'paused' ||
      normalizedStatusReason === 'schedule_paused' ||
      task.status === 'TASK_STATUS_CANCELLED';

  const refreshAfterAutomationMutation = async (targetNodeId?: string) => {
    const targetSessionId = task.sessionId || sessionId;
    if (targetSessionId) {
      await useTerminalStore.getState().refreshSessionTasks(targetSessionId, targetNodeId);
    }
    await useTerminalStore.getState().loadTaskHistory(task.taskId, {
      force: true,
      ...(targetNodeId ? { nodeId: targetNodeId } : {}),
    });
  };

  const resolveAutomationSchedule = async (
    targetNodeId?: string,
  ): Promise<AutomationScheduleDto | null> => {
    const autoState = useAutomationStore.getState();
    const existing =
      linkedSchedule ??
      (automationId
        ? ((targetNodeId
            ? autoState.byNode[targetNodeId]?.schedules.find(
                (item) => item.scheduleId === automationId,
              )
            : undefined) ??
          autoState.schedules.find((item) => item.scheduleId === automationId))
        : undefined);
    if (existing) return existing;
    if (!automationId) return null;
    const client = getScopedScheduleClient(targetNodeId);
    const api = typeof client.getAutomation === 'function' ? client : client.automation;
    if (api && typeof api.getAutomation === 'function') {
      const raw = await api.getAutomation(automationId);
      if (!raw) return null;
      const schedule = normalizeAutomationSchedule(raw);
      if (schedule.scheduleId) {
        useAutomationStore.getState().upsertSchedule(schedule, targetNodeId);
      }
      return schedule;
    }
    return null;
  };

  const handleToggleAutomation = async () => {
    if (!automationId || automationBusy) return;
    const targetNodeId = resolveScheduleTargetNodeId(task.sessionId || sessionId);
    setAutomationBusy(true);
    try {
      const schedule = await resolveAutomationSchedule(targetNodeId);
      if (!schedule) {
        throw new Error(t('terminal.schedule.automationActionFailed'));
      }
      await useAutomationStore.getState().toggleEnabled(schedule, !schedule.enabled, targetNodeId);
      await refreshAfterAutomationMutation(targetNodeId);
    } catch (cause) {
      const detail = presentError(cause).message;
      useUiStore
        .getState()
        .pushToast(
          detail
            ? `${t('terminal.schedule.automationActionFailed')}: ${detail}`
            : t('terminal.schedule.automationActionFailed'),
          'error',
        );
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleRunAutomationNow = async () => {
    if (!automationId || automationBusy) return;
    const targetNodeId = resolveScheduleTargetNodeId(task.sessionId || sessionId);
    setAutomationBusy(true);
    try {
      const schedule = await resolveAutomationSchedule(targetNodeId);
      if (schedule) {
        await useAutomationStore.getState().runNow(schedule, targetNodeId);
      } else {
        const client = getScopedScheduleClient(targetNodeId);
        const api = typeof client.runAutomation === 'function' ? client : client.automation;
        if (!api || typeof api.runAutomation !== 'function') {
          throw new Error(t('terminal.schedule.automationActionFailed'));
        }
        await api.runAutomation({
          scheduleId: automationId,
          requestId: generateRunRequestId(),
        });
      }
      await refreshAfterAutomationMutation(targetNodeId);
    } catch (cause) {
      const detail = presentError(cause).message;
      useUiStore
        .getState()
        .pushToast(
          detail
            ? `${t('terminal.schedule.automationActionFailed')}: ${detail}`
            : t('terminal.schedule.automationActionFailed'),
          'error',
        );
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleQuoteEvent = (event: TaskTimelineEvent__Output, index: number) => {
    const title = task.title || task.command || t('terminal.tab.defaultTitle');
    const timeText = formatTimestamp(event.timestampUnixMs, locale);
    const lines = [
      timeText ? `[${timeText}] ${event.summary}` : event.summary,
      ...(event.detail ? [event.detail] : []),
    ].filter(Boolean);
    const snippet = lines.join('\n').trim();
    if (!snippet) return;
    useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: `schedule://${task.taskId}/${event.eventId || index}`,
      startLine: 1,
      endLine: Math.max(1, lines.length),
      snippet,
      label: t('terminal.tab.quoteLabel', { title }),
      kind: 'code',
    });
    useUiStore.getState().pushToast(t('terminal.schedule.quoteEventToast'), 'info');
  };

  const countdownLabel = useMemo(() => {
    if (!hasValidNextFire) return '';
    const diffMs = nextFireMs - now;
    if (diffMs <= 5_000) return t('terminal.schedule.countdownSoon');
    return t('terminal.schedule.countdownIn', { duration: formatRelativeDuration(diffMs) });
  }, [hasValidNextFire, nextFireMs, now, t]);

  const ruleKindLabel = formatScheduleKindLabel(meta?.kind, Boolean(meta?.recurring), t);
  const fireCountText =
    meta && meta.maxIterations > 0
      ? t('terminal.schedule.fireCountWithMax', {
          count: meta.fireCount,
          max: meta.maxIterations,
        })
      : t('terminal.schedule.fireCountOnly', { count: meta?.fireCount ?? 0 });

  return (
    <div
      data-slot="readonly-schedule-viewport"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background select-none"
    >
      {/* 无框书斋质感全出血主画布（零多层嵌套边框套娃，仅以 2% 柔底阶梯与留白分层） */}
      <div className="verdor-floating-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 pb-14">
        <section data-slot="schedule-meta-card" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--verdor-lapis)]">
                  {meta?.recurring ? (
                    <Repeat className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Clock className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{ruleKindLabel}</span>
                </div>
                <StatusMicroBadge
                  tone={isAutomationPaused ? 'amber' : resolveTaskStatusTone(task)}
                >
                  {isAutomationPaused
                    ? t('board.terminals.reasonPaused')
                    : formatTaskStatusLabel(task, t)}
                </StatusMicroBadge>
              </div>
              <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground select-text">
                {task.title || task.command || t('terminal.tab.schedulesAndTimers')}
              </h2>
            </div>

            {automationId ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-slot="schedule-automation-toggle"
                  disabled={!connected || automationBusy}
                  onClick={() => void handleToggleAutomation()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-secondary px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isAutomationPaused ? (
                    <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Pause className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>
                    {isAutomationPaused
                      ? t('terminal.schedule.resumeAutomation')
                      : t('terminal.schedule.pauseAutomation')}
                  </span>
                </button>
                <button
                  type="button"
                  data-slot="schedule-automation-run"
                  disabled={!connected || automationBusy}
                  onClick={() => void handleRunAutomationNow()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('terminal.schedule.runAutomationNow')}</span>
                </button>
              </div>
            ) : null}
          </div>

          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-muted/45 px-3 py-2.5">
              <dt className="text-[10.5px] font-medium text-muted-foreground">
                {t('terminal.schedule.ruleLabel')}
              </dt>
              <dd className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-foreground select-text">
                <span>{ruleKindLabel}</span>
                {meta?.expression ? (
                  <code className="rounded-sm bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                    {meta.expression}
                  </code>
                ) : null}
              </dd>
            </div>

            {hasValidNextFire ? (
              <div className="rounded-lg bg-muted/45 px-3 py-2.5">
                <dt className="text-[10.5px] font-medium text-muted-foreground">
                  {t('terminal.schedule.nextFireLabel')}
                </dt>
                <dd className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-foreground tabular-nums select-text">
                  <span>{formatTimestamp(nextFireMs, locale)}</span>
                  {countdownLabel ? (
                    <StatusMicroBadge tone="lapis">{countdownLabel}</StatusMicroBadge>
                  ) : null}
                </dd>
              </div>
            ) : null}

            <div className="rounded-lg bg-muted/45 px-3 py-2.5">
              <dt className="text-[10.5px] font-medium text-muted-foreground">
                {t('terminal.schedule.fireCountLabel')}
              </dt>
              <dd className="mt-1 text-[12.5px] text-foreground tabular-nums select-text">
                {fireCountText}
              </dd>
            </div>

            <div className="rounded-lg bg-muted/45 px-3 py-2.5">
              <dt className="text-[10.5px] font-medium text-muted-foreground">
                {t('terminal.schedule.persistenceLabel')}
              </dt>
              <dd className="mt-1 text-[12.5px] text-foreground select-text">
                {meta?.durable
                  ? t('terminal.schedule.durableValue')
                  : t('terminal.schedule.sessionOnlyValue')}
              </dd>
            </div>

            {meta?.timezone ? (
              <div className="rounded-lg bg-muted/45 px-3 py-2.5 sm:col-span-2">
                <dt className="text-[10.5px] font-medium text-muted-foreground">
                  {t('terminal.schedule.timezoneLabel')}
                </dt>
                <dd className="mt-1 font-mono text-[11.5px] text-foreground select-text">
                  {meta.timezone}
                </dd>
              </div>
            ) : null}
          </dl>

          {meta?.promptSummary ? (
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">
                {t('terminal.schedule.promptLabel')}
              </div>
              <p className="rounded-lg bg-muted/45 px-3 py-2.5 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground select-text">
                {meta.promptSummary}
              </p>
            </div>
          ) : null}

          {task.command ? (
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">
                {t('terminal.schedule.commandLabel')}
              </div>
              <pre className="overflow-x-auto rounded-lg bg-muted/45 px-3 py-2.5 whitespace-pre-wrap break-all font-mono text-[11.5px] text-foreground select-text">
                {task.command}
              </pre>
            </div>
          ) : null}
        </section>

        <section data-slot="schedule-timeline-section" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-medium text-muted-foreground">
              {t('terminal.schedule.timelineTitle')}
            </h3>
            <StatusMicroBadge tone="muted" className="tabular-nums">
              {orderedEvents.length}
            </StatusMicroBadge>
          </div>

          {orderedEvents.length === 0 ? (
            <div
              data-slot="schedule-timeline-empty"
              className="rounded-lg bg-muted/45 px-3 py-6 text-center text-[11.5px] text-muted-foreground"
            >
              {t('terminal.schedule.timelineEmpty')}
            </div>
          ) : (
            <ol className="space-y-1 border-l-[1.5px] border-border pl-3" role="list">
              {orderedEvents.map((event, index) => {
                const timeText = formatTimestamp(event.timestampUnixMs, locale);
                return (
                  <li
                    key={event.eventId || `${event.timestampUnixMs}-${index}`}
                    data-slot="schedule-timeline-event"
                    className="group relative flex items-start justify-between gap-3 rounded-md px-2.5 py-2 tx-fast hover:bg-muted/45"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute -left-[16px] top-[14px] size-[7px] rounded-full ring-[3px] ring-background',
                        resolveEventDotClass(event.kind),
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-[12.5px] font-medium text-foreground select-text">
                          {event.summary}
                        </span>
                        {timeText ? (
                          <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/80 tabular-nums">
                            {timeText}
                          </span>
                        ) : null}
                      </div>

                      {event.detail ? (
                        <p className="mt-0.5 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-muted-foreground select-text">
                          {event.detail}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 tx-fast group-hover:opacity-100 group-focus-within:opacity-100">
                      {event.linkedSessionId ? (
                        <button
                          type="button"
                          data-slot="schedule-open-linked-session"
                          aria-label={t('terminal.schedule.openLinkedSession')}
                          title={t('terminal.schedule.openLinkedSession')}
                          onClick={() => {
                            const lockedNodeId = resolveScheduleTargetNodeId(task.sessionId || sessionId);
                            if (lockedNodeId) {
                              void useSessionStore
                                .getState()
                                .selectSession(event.linkedSessionId, lockedNodeId);
                            } else {
                              void useSessionStore.getState().selectSession(event.linkedSessionId);
                            }
                          }}
                          className="inline-flex size-6 items-center justify-center rounded-md text-emphasis tx-fast cursor-pointer hover:bg-accent"
                        >
                          <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        data-slot="schedule-quote-event"
                        aria-label={t('terminal.schedule.quoteEvent')}
                        title={t('terminal.schedule.quoteEvent')}
                        onClick={() => handleQuoteEvent(event, index)}
                        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <MessageSquareQuote className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

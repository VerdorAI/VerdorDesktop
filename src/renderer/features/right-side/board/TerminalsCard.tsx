/**
 * `[Renderer]` 实况看板「终端与后台任务」分组卡片及单行条目组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0012`、`design/0081`、`spec/0007`、`spec/0008` 与 `spec/0015`；
 * 统一呈现交互式用户 PTY、智能体后台命令与结构化定时任务，支持秒级运行计时、端口预览直达内置浏览器、只读锁提示与直接终止操作。
 */

import { useMemo, useState } from 'react';
import { Clock, Globe, Lock, Radar, Square, SquareTerminal, Terminal } from 'lucide-react';
import type { TaskCategory__Output } from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  durationLabel,
  type LiveTerminalItem,
  type LiveTerminalOutcome,
} from '@/entities/live-overview/selectors';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useBrowserStore } from '@/stores/browser.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardCompleted, boardActionClass } from './BoardCard';
import { BoardActivity } from './BoardRecord';
import { useLiveBoardClock } from './useLiveBoardClock';

// ==============================
// 私有分类图标、副标题与端口预览辅助
// ==============================

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

function isTerminalRunning(item: LiveTerminalItem): boolean {
  return item.outcome ? item.outcome === 'running' : item.running;
}

function isTerminalActive(item: LiveTerminalItem): boolean {
  return item.active ?? item.running;
}

function resolveTerminalCategory(item: LiveTerminalItem): TaskCategory__Output {
  if (item.category && item.category !== 'TASK_CATEGORY_UNSPECIFIED') {
    return item.category;
  }
  return item.scope === 'user' ? 'TASK_CATEGORY_USER_PTY' : 'TASK_CATEGORY_AGENT_PTY';
}

function resolveReasonLabel(statusReason: string | undefined, t: TranslateFn): string {
  const reason = (statusReason || '').trim().toLowerCase();
  if (reason === 'daemon_restarted') return t('board.terminals.reasonDaemonRestarted');
  if (reason === 'harness_closed') return t('board.terminals.reasonHarnessClosed');
  if (reason === 'paused' || reason === 'schedule_paused') return t('board.terminals.reasonPaused');
  if (reason === 'stopped_by_user') return t('board.terminals.reasonStoppedByUser');
  return '';
}

function renderTerminalIcon(item: LiveTerminalItem, category: TaskCategory__Output) {
  if (category === 'TASK_CATEGORY_USER_PTY' || category === 'TASK_CATEGORY_USER_QUICK_SHELL') {
    return <SquareTerminal size={15} />;
  }
  if (category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER') {
    return <Clock size={15} />;
  }
  if (category === 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND' && item.isMonitor) {
    return <Radar size={15} />;
  }
  return <Terminal size={15} />;
}

function formatTerminalSubtitle(
  item: LiveTerminalItem,
  category: TaskCategory__Output,
  status: LiveTerminalOutcome,
  active: boolean,
  hasExitCode: boolean,
  t: TranslateFn,
): string {
  const reasonText = resolveReasonLabel(item.statusReason, t);
  const exitText =
    !active && hasExitCode && item.exitCode != null
      ? t('board.terminals.exitCode', { code: item.exitCode })
      : '';

  if (category === 'TASK_CATEGORY_USER_PTY') {
    const base = t('board.terminals.localTerminal');
    if (exitText) {
      return t('board.terminals.sourceWithDetail', { source: base, detail: exitText });
    }
    if (reasonText) {
      return t('board.terminals.sourceWithDetail', { source: base, detail: reasonText });
    }
    return base;
  }

  if (category === 'TASK_CATEGORY_USER_QUICK_SHELL') {
    const base = item.sourceLabel || t('sdui.quickShell.sourceBadge');
    if (exitText) {
      return t('board.terminals.sourceWithDetail', { source: base, detail: exitText });
    }
    if (reasonText) {
      return t('board.terminals.sourceWithDetail', { source: base, detail: reasonText });
    }
    return base;
  }

  const source = item.sourceLabel || t('board.terminals.agentFallback');

  if (category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER') {
    const detail = item.scheduleSummary || t('board.terminals.scheduleTask');
    const base = t('board.terminals.sourceWithDetail', { source, detail });
    if (reasonText) {
      return t('board.terminals.sourceWithDetail', { source: base, detail: reasonText });
    }
    return base;
  }

  const base = t('board.terminals.sourceWithDetail', {
    source,
    detail: t('board.terminals.agentBackground'),
  });
  if (status === 'unknown' && reasonText) {
    return t('board.terminals.sourceWithDetail', { source: base, detail: reasonText });
  }
  if (exitText) {
    return t('board.terminals.sourceWithDetail', { source: base, detail: exitText });
  }
  if (reasonText) {
    return t('board.terminals.sourceWithDetail', { source: base, detail: reasonText });
  }
  return base;
}

function portButton(item: LiveTerminalItem, t: TranslateFn) {
  const { previewPort, previewUrl } = item;
  if (!isTerminalRunning(item) || !previewUrl || !previewPort) return null;
  return (
    <button
      type="button"
      aria-label={t('board.terminals.previewPortAria', { port: previewPort })}
      onClick={() => useBrowserStore.getState().openUrlInRightBrowser(previewUrl)}
      className="inline-flex cursor-pointer items-center gap-1 rounded-sm bg-emphasis/10 px-1.5 py-[1px] font-mono text-[10.5px] leading-[17px] text-emphasis tabular-nums transition-colors duration-150 hover:bg-emphasis/18 focus-visible:outline-2 focus-visible:outline-primary"
    >
      <Globe size={11} aria-hidden />:{previewPort}
    </button>
  );
}

// ==============================
// 导出终端条目与分组卡片组件
// ==============================

/**
 * `[Renderer]` 实况看板单条终端或后台任务活动行组件。
 *
 * @remarks
 * 根据任务分类（`TASK_CATEGORY_USER_PTY` / `TASK_CATEGORY_SCHEDULE_OR_TIMER` / 后台监视器等）渲染对应图标与语义副标题；
 * 点击行身跳转右侧终端面板并激活该任务，监听预览端口时展示 `:port` 快捷入口，只读任务显示锁标，可终止任务提供停止按钮。
 *
 * @param props - 任务条目摘要、面板索引、秒级时钟时间戳与停止回调
 * @returns 单条终端活动行元素
 */
export function BoardTerminalRow({
  item,
  paneIdx,
  now,
  onStop,
}: {
  item: LiveTerminalItem;
  paneIdx: 0 | 1;
  now: number;
  onStop: (taskId: string) => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const active = isTerminalActive(item);
  const category = resolveTerminalCategory(item);
  const status: LiveTerminalOutcome = item.outcome ?? (active ? 'running' : 'done');
  const hasExitCode = Boolean(item.hasExitCode ?? item.exitCode != null);
  const readOnly =
    item.readOnly ??
    (item.capabilities
      ? !item.capabilities.canWriteInput && !item.capabilities.canResizeViewport
      : false);
  const canStopDirectly =
    item.canStopDirectly ??
    (item.capabilities ? Boolean(item.capabilities.canStopDirectly && active) : active);
  const reasonText = resolveReasonLabel(item.statusReason, t);
  const label = {
    running: t('board.terminals.statusRunning'),
    scheduled: t('board.terminals.statusScheduled'),
    done: t('board.terminals.statusDone'),
    cancelled: t('board.terminals.statusCancelled'),
    failed: t('board.terminals.statusFailed'),
    unknown: t('board.terminals.statusUnknown'),
  }[status];
  const subtitle = formatTerminalSubtitle(item, category, status, active, hasExitCode, t);
  const footer =
    !active && hasExitCode && item.exitCode != null
      ? t('board.terminals.exitCode', { code: item.exitCode })
      : status === 'unknown' && reasonText
        ? reasonText
        : item.previewUrl || item.scheduleSummary;
  const previewBtn = portButton(item, t);
  const hasActions = Boolean(previewBtn || readOnly || canStopDirectly);

  return (
    <div
      data-slot="board-terminal-row"
      data-task-id={item.taskId}
      data-task-status={status}
    >
      <BoardActivity
        icon={renderTerminalIcon(item, category)}
        title={item.title}
        subtitle={subtitle}
        status={status}
        label={label}
        detail={item.command}
        footer={footer}
        time={
          status === 'running' && item.createdUnixMs
            ? durationLabel(Math.max(0, now - item.createdUnixMs)) || item.uptimeLabel
            : item.uptimeLabel
        }
        slot="board-terminal-open-btn"
        onOpen={() => {
          useTerminalStore.getState().setActiveTask(item.taskId);
          const ui = useUiStore.getState();
          ui.openModuleInPane(paneIdx, 'terminal');
          ui.selectItemForSheet(paneIdx, item.taskId);
        }}
        actions={
          hasActions ? (
            <>
              {previewBtn}
              {readOnly && (
                <span
                  data-slot="board-terminal-readonly-lock"
                  role="img"
                  aria-label={t('board.terminals.readOnlyAria')}
                  className="pointer-events-none inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground/75"
                >
                  <Lock size={12} aria-hidden="true" />
                </span>
              )}
              {canStopDirectly && (
                <button
                  type="button"
                  data-slot="board-terminal-stop-btn"
                  aria-label={t('board.terminals.stopAria', { title: item.title })}
                  onClick={() => onStop(item.taskId)}
                  className={`${boardActionClass} size-5 min-h-0 justify-center rounded-sm p-0 opacity-75 group-hover/record:opacity-100 focus-visible:opacity-100 hover:text-destructive`}
                >
                  <Square size={11} aria-hidden="true" />
                </button>
              )}
            </>
          ) : undefined
        }
      />
    </div>
  );
}

/**
 * `[Renderer]` 实况看板「终端」分组独立卡片组件。
 *
 * @remarks
 * 将活跃运行中终端与待触发定时任务置顶并按秒驱动运行计时，已结束任务收纳进 {@link BoardCompleted} 折叠区；
 * 卡片收起时若存在首个监听端口服务，则在顶栏角标保留快捷预览入口。当终端列表为空时返回 `null`。
 *
 * @param props - 终端条目列表、面板索引、看板可见性及展示模式属性
 * @returns 终端分组卡片元素，或列表为空时返回 `null`
 */
export function TerminalsCard({
  terminals,
  paneIdx,
  boardVisible = true,
  embedded = false,
  overlay = false,
  sessionKey,
  morphKey,
  syncPending = false,
}: {
  terminals: readonly LiveTerminalItem[];
  paneIdx: 0 | 1;
  boardVisible?: boolean;
  embedded?: boolean;
  overlay?: boolean;
  sessionKey?: string;
  morphKey?: string;
  syncPending?: boolean;
}) {
  const { t } = useAppTranslation('rightSide');
  const [error, setError] = useState('');
  const [open, setOpen] = useState(true);
  const [errorSessionKey, setErrorSessionKey] = useState(sessionKey);
  if (errorSessionKey !== sessionKey) {
    setErrorSessionKey(sessionKey);
    if (error) setError('');
  }
  const online = terminals.filter(isTerminalActive);
  const completed = terminals.filter((task) => !isTerminalActive(task));
  const firstPreview = online.find(
    (task) => isTerminalRunning(task) && task.previewUrl && task.previewPort,
  );
  const liveOrigins = useMemo(
    () =>
      online
        .filter((task) => isTerminalRunning(task))
        .map((task) => task.createdUnixMs)
        .filter((ts): ts is number => typeof ts === 'number' && ts > 0),
    [online],
  );
  const now = useLiveBoardClock(open && liveOrigins.length > 0, liveOrigins, boardVisible);
  if (!terminals.length) return null;

  async function stop(taskId: string) {
    setError('');
    try {
      const result = await useTerminalStore.getState().killTask(taskId);
      if (!result.ok) setError(result.message || t('board.terminals.cannotStop'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('board.terminals.cannotStop'));
    }
  }

  return (
    <BoardCard
      dataSlot="board-terminals-card"
      title={t('board.terminals.title')}
      icon={SquareTerminal}
      embedded={embedded}
      overlay={overlay}
      morphKey={morphKey}
      syncPending={syncPending}
      collapsible
      open={open}
      onToggle={() => setOpen(!open)}
      badge={!open && firstPreview && portButton(firstPreview, t)}
      aside={terminals.length}
    >
      {online.map((item) => (
        <BoardTerminalRow key={item.taskId} item={item} paneIdx={paneIdx} now={now} onStop={stop} />
      ))}
      {completed.length > 0 && (
        <BoardCompleted count={completed.length}>
          {completed.map((item) => (
            <BoardTerminalRow key={item.taskId} item={item} paneIdx={paneIdx} now={now} onStop={stop} />
          ))}
        </BoardCompleted>
      )}
      {error && (
        <p role="alert" className="px-2 pt-1 text-xs text-destructive">
          <ErrorMessage error={error} action={t('board.terminals.stopFailed')} />
        </p>
      )}
    </BoardCard>
  );
}

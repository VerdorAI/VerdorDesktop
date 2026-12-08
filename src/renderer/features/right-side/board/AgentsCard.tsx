import { useCallback, useState } from 'react';
import { Radar, Square } from 'lucide-react';
import type { LiveOverviewSnapshot, LiveSubAgentItem } from '@/entities/live-overview';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardEmpty, boardActionClass, boardBadgeClass } from './BoardCard';

const statusLabel: Record<LiveSubAgentItem['status'], string> = {
  running: '运行中',
  approval: '等待审批',
  done: '已完成',
  cancelled: '已中止',
  failed: '失败',
};

const statusToneClass: Record<LiveSubAgentItem['status'], string> = {
  running: 'text-primary',
  approval: 'text-amber',
  done: 'text-muted-foreground',
  cancelled: 'text-muted-foreground',
  failed: 'text-destructive',
};

const statusDotClass: Record<LiveSubAgentItem['status'], string> = {
  running: 'bg-primary animate-pulse',
  approval: 'bg-amber animate-pulse',
  done: 'bg-muted-foreground/45',
  cancelled: 'bg-muted-foreground/35',
  failed: 'bg-destructive',
};

export interface AgentsCardProps {
  agents: LiveOverviewSnapshot['agentsAndWatchers'];
  onFocusSession?: (sessionId: string) => void;
  onCancelSubSession?: (sessionId: string) => Promise<unknown> | void;
  embedded?: boolean;
  overlay?: boolean;
}

export function AgentsCard({
  agents,
  onFocusSession,
  onCancelSubSession,
  embedded = false,
  overlay = false,
}: AgentsCardProps) {
  const [expanded, setExpanded] = useState<boolean>();
  const [lastLive, setLastLive] = useState(agents.hasLiveOrApproval);
  const [cancellingIds, setCancellingIds] = useState<Record<string, boolean>>({});

  const handleFocus = useCallback(
    (sessionId: string) => {
      if (onFocusSession) {
        onFocusSession(sessionId);
        return;
      }
      void useSessionStore.getState().selectSession(sessionId);
    },
    [onFocusSession],
  );

  const handleCancel = useCallback(
    async (sessionId: string, title: string) => {
      setCancellingIds((prev) => ({ ...prev, [sessionId]: true }));
      try {
        if (onCancelSubSession) {
          await onCancelSubSession(sessionId);
        } else {
          await useSessionStore.getState().cancelSubSession(sessionId);
        }
        useUiStore.getState().pushToast(`已请求中止子会话「${title}」`);
      } catch (err) {
        useUiStore
          .getState()
          .pushToast(
            `中止子会话失败：${err instanceof Error ? err.message : String(err)}`,
            'error',
          );
      } finally {
        setCancellingIds((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
      }
    },
    [onCancelSubSession],
  );

  if (lastLive !== agents.hasLiveOrApproval) {
    setLastLive(agents.hasLiveOrApproval);
    setExpanded(undefined);
  }

  // 覆盖悬浮态默认保持折叠单行以保证多卡同屏；非覆盖态在有活跃或待审批时自动展开
  const open = expanded ?? (!overlay && agents.hasLiveOrApproval);
  const runningCount = agents.subAgents.filter((a) => a.status === 'running').length;
  const hasApproval = agents.subAgents.some((a) => a.status === 'approval');

  return (
    <BoardCard
      dataSlot="board-agents-card"
      title="智能体"
      embedded={embedded}
      overlay={overlay}
      collapsible
      open={open}
      onToggle={() => setExpanded(!open)}
      ariaLabel={open ? '收起智能体' : '展开智能体'}
      liveTone={hasApproval ? 'amber' : runningCount > 0 ? 'primary' : null}
      badge={
        !open && runningCount > 0 ? (
          <span className={boardBadgeClass}>{runningCount} 运行中</span>
        ) : null
      }
      aside={
        <span className="font-mono text-[11px] tabular-nums">
          {agents.totalCount > 0 ? `+${agents.totalCount}` : '0'}
        </span>
      }
    >
      {agents.totalCount === 0 ? (
        <BoardEmpty>当前没有运行中的子会话或后台监听任务</BoardEmpty>
      ) : (
        <div className="flex flex-col divide-y divide-border/45">
          {agents.subAgents.map((agent) => {
            const isActive = agent.status === 'running' || agent.status === 'approval';
            const isCancelling = Boolean(agent.sessionId && cancellingIds[agent.sessionId]);
            const purposeText = agent.spawnPurpose || agent.hint;

            return (
              <div
                key={agent.id}
                data-slot="board-subagent-row"
                data-subsession-id={agent.sessionId || ''}
                data-subagent-status={agent.status}
                className="flex flex-col gap-1 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-accent/40"
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`size-1.5 shrink-0 rounded-full ${statusDotClass[agent.status]}`} aria-hidden="true" />
                    <p className="truncate text-xs font-medium text-foreground">{agent.role}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      data-slot="subagent-status-badge"
                      className={`${boardBadgeClass} ${statusToneClass[agent.status]}`}
                    >
                      {statusLabel[agent.status]}
                    </span>
                    {agent.elapsedLabel ? (
                      <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                        {agent.elapsedLabel}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex min-w-0 items-center justify-between gap-2 pl-3.5">
                  <p title={purposeText || undefined} className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                    {purposeText || statusLabel[agent.status]}
                  </p>
                  {agent.sessionId ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        data-slot="subsession-focus-btn"
                        className={`${boardActionClass} min-h-6 px-1.5 text-[11px] text-primary hover:text-primary`}
                        onClick={() => handleFocus(agent.sessionId!)}
                      >
                        聚焦会话
                      </button>
                      {isActive ? (
                        <button
                          type="button"
                          data-slot="subsession-cancel-btn"
                          disabled={isCancelling}
                          aria-label={`中止子会话 ${agent.role}`}
                          title={`中止子会话 ${agent.role}`}
                          className={`${boardActionClass} min-h-6 px-1.5 text-[11px] text-destructive hover:text-destructive`}
                          onClick={() => void handleCancel(agent.sessionId!, agent.role)}
                        >
                          <Square className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{isCancelling ? '中止中' : '中止'}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}

          {agents.watchers.map((watcher) => (
            <div
              key={watcher.id}
              className="flex min-w-0 items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-accent/40"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Radar className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span title={watcher.label} className="truncate text-xs text-foreground">
                  {watcher.label}
                </span>
              </span>
              <span className={boardBadgeClass}>{watcher.active ? '监听中' : '已停止'}</span>
            </div>
          ))}
        </div>
      )}
    </BoardCard>
  );
}

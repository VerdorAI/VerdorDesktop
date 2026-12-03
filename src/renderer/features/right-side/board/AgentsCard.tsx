import { useCallback, useState } from 'react';
import { ChevronDown, Radar, Square, Users } from 'lucide-react';
import type { LiveOverviewSnapshot, LiveSubAgentItem } from '@/entities/live-overview';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardEmpty, boardActionClass, boardBadgeClass, boardRowClass } from './BoardCard';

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
  done: '',
  cancelled: 'text-muted-foreground',
  failed: 'text-destructive',
};

export interface AgentsCardProps {
  agents: LiveOverviewSnapshot['agentsAndWatchers'];
  onFocusSession?: (sessionId: string) => void;
  onCancelSubSession?: (sessionId: string) => Promise<unknown> | void;
}

export function AgentsCard({ agents, onFocusSession, onCancelSubSession }: AgentsCardProps) {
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
  const open = expanded ?? agents.hasLiveOrApproval;

  return (
    <BoardCard icon={Users} title="智能体" aside={
      <button type="button" className={boardActionClass} aria-expanded={open}
        aria-label={open ? '收起智能体' : '展开智能体'} onClick={() => setExpanded(!open)}>
        +{agents.totalCount} <ChevronDown className={`size-3.5 ${open ? 'rotate-180' : ''}`} />
      </button>
    }>
      {open && (
        <>
          {agents.totalCount === 0 && <BoardEmpty>暂无子代理或守望</BoardEmpty>}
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
                className={boardRowClass}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{agent.role}</p>
                  {purposeText ? (
                    <p title={purposeText} className="truncate text-xs text-muted-foreground">
                      {purposeText}
                    </p>
                  ) : null}
                </div>
                <span
                  data-slot="subagent-status-badge"
                  className={`${boardBadgeClass} ${statusToneClass[agent.status]}`}
                >
                  {statusLabel[agent.status]}
                </span>
                {agent.elapsedLabel ? (
                  <span className="shrink-0 text-xs text-muted-foreground">{agent.elapsedLabel}</span>
                ) : null}
                {agent.sessionId ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      data-slot="subsession-focus-btn"
                      className={boardActionClass}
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
                        className={`${boardActionClass} text-destructive hover:text-destructive`}
                        onClick={() => void handleCancel(agent.sessionId!, agent.role)}
                      >
                        <Square className="size-3" strokeWidth={1.75} />
                        <span>{isCancelling ? '中止中' : '中止'}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {agents.watchers.map((watcher) => (
            <div key={watcher.id} className={boardRowClass}>
              <Radar className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span title={watcher.label} className="flex-1 truncate text-xs">{watcher.label}</span>
              <span className={boardBadgeClass}>{watcher.active ? '监听中' : '已停止'}</span>
            </div>
          ))}
        </>
      )}
    </BoardCard>
  );
}

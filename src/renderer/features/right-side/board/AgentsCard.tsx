import { useState } from 'react';
import { ChevronDown, Radar, Users } from 'lucide-react';
import type { LiveOverviewSnapshot } from '@/entities/live-overview';
import { useSessionStore } from '@/stores/session.store';
import { BoardCard, BoardEmpty, boardActionClass, boardBadgeClass, boardRowClass } from './BoardCard';

const statusLabel = { running: '运行中', approval: '待审批', done: '已完成', failed: '失败' };

export function AgentsCard({ agents }: { agents: LiveOverviewSnapshot['agentsAndWatchers'] }) {
  const [expanded, setExpanded] = useState<boolean>();
  const [lastLive, setLastLive] = useState(agents.hasLiveOrApproval);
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
          {agents.subAgents.map((agent) => (
            <div key={agent.id} className={boardRowClass}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs">{agent.role}</p>
                {agent.hint && <p title={agent.hint} className="truncate text-xs text-muted-foreground">{agent.hint}</p>}
              </div>
              <span className={`${boardBadgeClass} ${agent.status === 'approval' ? 'text-amber' : agent.status === 'running' ? 'text-primary' : ''}`}>
                {statusLabel[agent.status]}
              </span>
              {agent.elapsedLabel && <span className="shrink-0 text-xs text-muted-foreground">{agent.elapsedLabel}</span>}
              {agent.sessionId && (
                <button type="button" className={boardActionClass} onClick={() => {
                  if (agent.sessionId) void useSessionStore.getState().selectSession(agent.sessionId);
                }}>聚焦</button>
              )}
            </div>
          ))}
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

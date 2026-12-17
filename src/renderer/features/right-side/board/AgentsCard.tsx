import { useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Bot, Check, Radar, Square } from 'lucide-react';
import { HarnessBrandIcon } from '@/components/icons/HarnessBrandIcons';
import type { LiveOverviewSnapshot, LiveSubAgentItem } from '@/entities/live-overview';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardCompleted, boardActionClass, boardBadgeClass } from './BoardCard';
import { BoardActivity } from './BoardRecord';

const statusLabel = {
  running: '运行中', approval: '等待审批', done: '已完成', cancelled: '已中止', failed: '失败',
};

export interface AgentsCardProps {
  agents: LiveOverviewSnapshot['agentsAndWatchers'];
  activeSubagentId?: string | null;
  onFocusSession?: (sessionId: string) => void;
  onInspectSubagent?: (subagentId: string) => void;
  onCancelSubSession?: (sessionId: string) => Promise<unknown> | void;
  onCancelExternalSubagent?: (subagentId: string) => Promise<unknown> | void;
  embedded?: boolean;
  overlay?: boolean;
}

function isOnline(agent: LiveSubAgentItem) {
  return agent.status === 'running' || agent.status === 'approval';
}

function AgentRow({ agent, activeSubagentId, onFocusSession, onInspectSubagent,
  onCancelSubSession, onCancelExternalSubagent, initialIds,
}: Omit<AgentsCardProps, 'agents'> & { agent: LiveSubAgentItem; initialIds: Set<string> }) {
  const [cancelling, setCancelling] = useState(false);
  const [fresh, setFresh] = useState(() => !initialIds.has(agent.id));
  const mode = useUiStore((s) => s.isWindowVisible ? s.resolvedMotionMode : 'off');
  useEffect(() => {
    initialIds.add(agent.id);
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 1400);
    return () => clearTimeout(timer);
  }, [agent.id, fresh, initialIds]);

  const { sessionId, subagentId, role } = agent;
  const inspectId = !sessionId && !agent.isSubSession ? subagentId || agent.id : undefined;
  const inspecting = Boolean(inspectId && activeSubagentId === inspectId);
  const canCancel = isOnline(agent) && (sessionId || (agent.kind === 'external_subagent' && subagentId && agent.canCancel));
  const purpose = agent.latestActivity || agent.spawnPurpose || agent.hint;
  const taskMeta = agent.isSubSession
    ? ['协作任务', agent.agentType].filter(Boolean).join(' · ')
    : agent.agentType || '子代理';

  function activate() {
    if (sessionId) void (onFocusSession ?? useSessionStore.getState().selectSession)(sessionId);
    else if (inspectId) (onInspectSubagent ?? useSessionStore.getState().focusExternalSubagent)(inspectId);
  }

  async function cancel() {
    const name = sessionId ? '子会话' : '子代理';
    setCancelling(true);
    try {
      if (sessionId) await (onCancelSubSession ?? useSessionStore.getState().cancelSubSession)(sessionId);
      else if (subagentId) await (onCancelExternalSubagent ?? useSessionStore.getState().cancelExternalSubagent)(subagentId);
      useUiStore.getState().pushToast(`已请求中止${name}「${role}」`);
    } catch (err) {
      useUiStore.getState().pushToast(`中止${name}失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setCancelling(false);
    }
  }

  return (
    <m.div
      layout={mode === 'full' ? 'position' : false}
      initial={mode === 'off' ? false : mode === 'full' ? { opacity: 0, y: -10, scale: 0.97 } : { opacity: 0 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: mode === 'full' ? 0.24 : mode === 'off' ? 0 : 0.12, ease: [0.22, 1, 0.36, 1] }}
      data-slot="board-subagent-row"
      data-subsession-id={sessionId || ''}
      data-external-subagent-id={subagentId || ''}
      data-subagent-kind={agent.kind || (agent.isSubSession ? 'subsession' : 'tool_delegate')}
      data-subagent-status={agent.status}
      data-subagent-inspecting={inspecting || undefined}
      data-subagent-fresh={fresh || undefined}
      className={`rounded-md transition-colors duration-300 ${inspecting ? 'bg-primary/10' : fresh ? 'bg-primary/12 ring-1 ring-primary/25' : ''}`}
    >
      <BoardActivity
        session={agent.session}
        title={role}
        subtitle={[taskMeta, purpose].filter(Boolean).join(' · ')}
        detail={agent.latestText || purpose}
        footer={[taskMeta, agent.modelId].filter(Boolean).join(' · ')}
        status={agent.status}
        label={statusLabel[agent.status]}
        time={agent.elapsedLabel}
        icon={agent.harnessKind && agent.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
          ? <HarnessBrandIcon kind={agent.harnessKind} providerId={agent.providerId} size={15} />
          : agent.status === 'done' ? <Check size={15} /> : <Bot size={15} />}
        slot={sessionId ? 'subsession-focus-btn' : 'subagent-inspect-btn'}
        openLabel={sessionId ? '查看过程' : '查看'}
        onOpen={sessionId || inspectId ? activate : undefined}
        badge={<>
          {agent.controlMode === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER' && (
            <span data-slot="subsession-taken-over-badge" className={`${boardBadgeClass} bg-amber/15 text-amber`}>人工介入中</span>
          )}
          {inspecting && <span data-slot="subagent-inspecting-badge" className={boardBadgeClass}>查看中</span>}
        </>}
        actions={canCancel && (
          <button type="button" data-slot={sessionId ? 'subsession-cancel-btn' : 'external-subagent-cancel-btn'}
            disabled={cancelling} aria-label={`中止${sessionId ? '子会话' : '子代理'} ${role}`}
            className={`${boardActionClass} min-h-5 px-1 text-[11px] hover:text-destructive`} onClick={cancel}>
            <Square size={10} aria-hidden="true" />{cancelling ? '中止中' : '中止'}
          </button>
        )}
      />
    </m.div>
  );
}

export function AgentsCard({ agents, embedded = false, overlay = false, ...callbacks }: AgentsCardProps) {
  const revealSeq = useUiStore((s) => s.subagentRevealSeq);
  const [initialIds] = useState(() => new Set(agents.subAgents.map((agent) => agent.id)));
  const [collapsedAt, setCollapsedAt] = useState<number>();
  const open = collapsedAt !== revealSeq;
  const online = agents.subAgents.filter(isOnline);
  const completed = agents.subAgents.filter((agent) => !isOnline(agent));
  const listening = agents.watchers.filter((watcher) => watcher.active);
  const stopped = agents.watchers.filter((watcher) => !watcher.active);
  const liveCount = online.length + listening.length;
  const cancelledCount = completed.filter((agent) => agent.status === 'cancelled').length;
  const failedCount = completed.filter((agent) => agent.status === 'failed').length;
  const doneCount = completed.length + stopped.length;
  if (agents.totalCount === 0) return null;

  const renderAgent = (agent: LiveSubAgentItem) => <AgentRow key={agent.id} agent={agent} initialIds={initialIds} {...callbacks} />;
  const renderWatcher = (watcher: typeof listening[number]) => (
    <BoardActivity key={watcher.id} icon={<Radar size={15} />} title={watcher.label} subtitle="后台监听"
      status={watcher.active ? 'running' : 'cancelled'} label={watcher.active ? '监听中' : '已停止'} />
  );
  return (
    <BoardCard icon={Bot} dataSlot="board-agents-card" title="智能体" embedded={embedded} overlay={overlay}
      collapsible open={open} onToggle={() => setCollapsedAt(open ? revealSeq : undefined)}
      ariaLabel={open ? '收起智能体' : '展开智能体'}
      liveTone={online.some((agent) => agent.status === 'approval') ? 'amber' : liveCount ? 'primary' : null}
      badge={liveCount ? <span className="text-[11.5px] text-primary">{liveCount} 个运行中</span> : null}
      aside={agents.totalCount}
    >
      {cancelledCount > 0 && <span className="sr-only">{cancelledCount} 个已中止</span>}
      {failedCount > 0 && <span className="sr-only">{failedCount} 个失败</span>}
      <AnimatePresence initial={false}>{online.map(renderAgent)}</AnimatePresence>
      {listening.map(renderWatcher)}
      {doneCount > 0 && <BoardCompleted count={doneCount}>{completed.map(renderAgent)}{stopped.map(renderWatcher)}</BoardCompleted>}
    </BoardCard>
  );
}

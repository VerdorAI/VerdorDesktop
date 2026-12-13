import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m, type Transition } from 'motion/react';
import { Radar, Square } from 'lucide-react';
import { HarnessBrandIcon } from '@/components/icons/HarnessBrandIcons';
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
  running: 'bg-primary/10 text-primary',
  approval: 'bg-amber/12 text-amber',
  done: 'text-muted-foreground',
  cancelled: 'text-muted-foreground',
  failed: 'bg-destructive/10 text-destructive',
};

const statusDotClass: Record<LiveSubAgentItem['status'], string> = {
  running: 'bg-primary animate-pulse',
  approval: 'bg-amber animate-pulse',
  done: 'bg-muted-foreground/45',
  cancelled: 'bg-muted-foreground/35',
  failed: 'bg-destructive',
};

const SUBAGENT_INSERT_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const FRESH_HIGHLIGHT_MS = 1400;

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

export function AgentsCard({
  agents,
  activeSubagentId = null,
  onFocusSession,
  onInspectSubagent,
  onCancelSubSession,
  onCancelExternalSubagent,
  embedded = false,
  overlay = false,
}: AgentsCardProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const subagentRevealSeq = useUiStore((s) => s.subagentRevealSeq);

  const [expanded, setExpanded] = useState<boolean>();
  const [lastLive, setLastLive] = useState(agents.hasLiveOrApproval);
  const [lastRevealSeq, setLastRevealSeq] = useState(subagentRevealSeq);
  const [cancellingIds, setCancellingIds] = useState<Record<string, boolean>>({});
  const [freshIds, setFreshIds] = useState<Record<string, boolean>>({});
  const seenAgentIdsRef = useRef<Set<string>>(new Set(agents.subAgents.map((a) => a.id)));
  const freshTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = freshTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // 监测新插入看板的 SubAgent ID，触发短暂的入驻高亮提示并随 motion 动画滑入看板。
  useEffect(() => {
    const newlyAdded: string[] = [];
    for (const agent of agents.subAgents) {
      if (!seenAgentIdsRef.current.has(agent.id)) {
        seenAgentIdsRef.current.add(agent.id);
        newlyAdded.push(agent.id);
      }
    }
    if (newlyAdded.length === 0) return;

    setFreshIds((prev) => {
      const next = { ...prev };
      for (const id of newlyAdded) {
        next[id] = true;
      }
      return next;
    });

    for (const id of newlyAdded) {
      const existing = freshTimersRef.current.get(id);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        freshTimersRef.current.delete(id);
        setFreshIds((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }, FRESH_HIGHLIGHT_MS);
      freshTimersRef.current.set(id, timer);
    }
  }, [agents.subAgents]);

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

  const handleInspect = useCallback(
    (subagentId: string) => {
      if (onInspectSubagent) {
        onInspectSubagent(subagentId);
        return;
      }
      useSessionStore.getState().focusExternalSubagent(subagentId);
    },
    [onInspectSubagent],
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

  const handleCancelExternal = useCallback(
    async (subagentId: string, title: string) => {
      setCancellingIds((prev) => ({ ...prev, [subagentId]: true }));
      try {
        if (onCancelExternalSubagent) {
          await onCancelExternalSubagent(subagentId);
        } else {
          await useSessionStore.getState().cancelExternalSubagent(subagentId);
        }
        useUiStore.getState().pushToast(`已请求中止子代理「${title}」`);
      } catch (err) {
        useUiStore
          .getState()
          .pushToast(
            `中止子代理失败：${err instanceof Error ? err.message : String(err)}`,
            'error',
          );
      } finally {
        setCancellingIds((prev) => {
          const next = { ...prev };
          delete next[subagentId];
          return next;
        });
      }
    },
    [onCancelExternalSubagent],
  );

  if (lastLive !== agents.hasLiveOrApproval) {
    setLastLive(agents.hasLiveOrApproval);
    setExpanded(undefined);
  }
  if (lastRevealSeq !== subagentRevealSeq) {
    setLastRevealSeq(subagentRevealSeq);
    if (agents.subAgents.length > 0) {
      setExpanded(true);
    }
  }

  // 覆盖悬浮态默认保持折叠单行以保证多卡同屏；非覆盖态在有活跃或待审批时自动展开，新 SubAgent 被动唤醒时强制展开
  const open = expanded ?? (!overlay && agents.hasLiveOrApproval);
  const runningCount = agents.subAgents.filter((a) => a.status === 'running').length;
  const hasApproval = agents.subAgents.some((a) => a.status === 'approval');

  const animateInsert = resolvedMotionMode !== 'off' && isWindowVisible;
  const insertInitial = !animateInsert
    ? false
    : resolvedMotionMode === 'reduced'
      ? { opacity: 0 }
      : { opacity: 0, y: -10, scale: 0.97 };
  const insertAnimate = !animateInsert
    ? undefined
    : resolvedMotionMode === 'reduced'
      ? { opacity: 1 }
      : { opacity: 1, y: 0, scale: 1 };
  const insertTransition: Transition | undefined = !animateInsert
    ? undefined
    : resolvedMotionMode === 'reduced'
      ? { duration: 0.12, ease: SUBAGENT_INSERT_EASE }
      : { duration: 0.24, ease: SUBAGENT_INSERT_EASE };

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
        <BoardEmpty>当前没有运行中的子代理、子会话或后台监听任务</BoardEmpty>
      ) : (
        <div className="flex flex-col divide-y divide-border/45">
          <AnimatePresence initial={false}>
            {agents.subAgents.map((agent) => {
              const isActive = agent.status === 'running' || agent.status === 'approval';
              const cancelKey = agent.sessionId || agent.subagentId || '';
              const isCancelling = Boolean(cancelKey && cancellingIds[cancelKey]);
              const isExternal = agent.kind === 'external_subagent';
              const canCancelExternal = Boolean(isExternal && agent.subagentId && agent.canCancel && isActive);
              const inspectId = !agent.sessionId && !agent.isSubSession ? agent.subagentId || agent.id : '';
              const isInspecting = Boolean(inspectId && activeSubagentId && activeSubagentId === inspectId);
              const isFresh = Boolean(freshIds[agent.id]);
              const purposeText = agent.latestActivity || agent.spawnPurpose || agent.hint;
              const isTakenOver =
                agent.controlMode === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER';
              const kindChip = agent.isSubSession
                ? agent.agentType
                  ? `协作任务 · ${agent.agentType}`
                  : '协作任务'
                : agent.agentType
                  ? agent.agentType
                  : '子代理';

              const handleRowActivate = () => {
                if (agent.sessionId) {
                  handleFocus(agent.sessionId);
                } else if (inspectId) {
                  handleInspect(inspectId);
                }
              };

              return (
                <m.div
                  key={agent.id}
                  layout={animateInsert ? 'position' : false}
                  initial={insertInitial}
                  animate={insertAnimate}
                  transition={insertTransition}
                  data-slot="board-subagent-row"
                  data-subsession-id={agent.sessionId || ''}
                  data-external-subagent-id={agent.subagentId || ''}
                  data-subagent-kind={agent.kind || (agent.isSubSession ? 'subsession' : 'tool_delegate')}
                  data-subagent-status={agent.status}
                  data-subagent-inspecting={isInspecting ? 'true' : undefined}
                  data-subagent-fresh={isFresh ? 'true' : undefined}
                  role="button"
                  tabIndex={0}
                  onClick={handleRowActivate}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleRowActivate();
                    }
                  }}
                  className={`flex cursor-pointer flex-col gap-1 rounded-lg px-2 py-2 transition-colors duration-300 ${
                    isInspecting
                      ? 'bg-primary/10'
                      : isFresh
                        ? 'bg-primary/12 ring-1 ring-primary/25'
                        : 'hover:bg-accent/45'
                  }`}
                >
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={`size-1.5 shrink-0 rounded-full ${statusDotClass[agent.status]}`} aria-hidden="true" />
                      {agent.isSubSession &&
                      agent.harnessKind &&
                      agent.harnessKind !== 'HARNESS_KIND_UNSPECIFIED' ? (
                        <HarnessBrandIcon
                          kind={agent.harnessKind}
                          providerId={agent.providerId}
                          size={13}
                          className="shrink-0"
                        />
                      ) : null}
                      <p className="truncate text-xs font-medium text-foreground">{agent.role}</p>
                      <span className="shrink-0 rounded bg-muted/70 px-1 py-px text-[10px] text-muted-foreground">
                        {kindChip}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isTakenOver ? (
                        <span
                          data-slot="subsession-taken-over-badge"
                          className={`${boardBadgeClass} bg-amber/15 text-amber`}
                        >
                          人工介入中
                        </span>
                      ) : null}
                      {isInspecting ? (
                        <span
                          data-slot="subagent-inspecting-badge"
                          className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground"
                        >
                          查看中
                        </span>
                      ) : (
                        <span
                          data-slot="subagent-status-badge"
                          className={`${boardBadgeClass} ${statusToneClass[agent.status]}`}
                        >
                          {statusLabel[agent.status]}
                        </span>
                      )}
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
                    <div className="flex shrink-0 items-center gap-1">
                      {agent.sessionId ? (
                        <>
                          <button
                            type="button"
                            data-slot="subsession-focus-btn"
                            className={`${boardActionClass} min-h-6 px-1.5 text-[11px] text-primary hover:text-primary`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleFocus(agent.sessionId!);
                            }}
                          >
                            查看过程
                          </button>
                          {isActive ? (
                            <button
                              type="button"
                              data-slot="subsession-cancel-btn"
                              disabled={isCancelling}
                              aria-label={`中止子会话 ${agent.role}`}
                              title={`中止子会话 ${agent.role}`}
                              className={`${boardActionClass} min-h-6 px-1.5 text-[11px] text-destructive hover:text-destructive`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleCancel(agent.sessionId!, agent.role);
                              }}
                            >
                              <Square className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                              <span>{isCancelling ? '中止中' : '中止'}</span>
                            </button>
                          ) : null}
                        </>
                      ) : inspectId ? (
                        <button
                          type="button"
                          data-slot="subagent-inspect-btn"
                          className={`${boardActionClass} min-h-6 px-1.5 text-[11px] text-primary hover:text-primary`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleInspect(inspectId);
                          }}
                        >
                          {isInspecting ? '查看中' : '查看'}
                        </button>
                      ) : null}

                      {canCancelExternal ? (
                        <button
                          type="button"
                          data-slot="external-subagent-cancel-btn"
                          disabled={isCancelling}
                          aria-label={`中止子代理 ${agent.role}`}
                          title={`中止子代理 ${agent.role}`}
                          className={`${boardActionClass} min-h-6 px-1.5 text-[11px] text-destructive hover:text-destructive`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCancelExternal(agent.subagentId!, agent.role);
                          }}
                        >
                          <Square className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{isCancelling ? '中止中' : '中止'}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </m.div>
              );
            })}
          </AnimatePresence>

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

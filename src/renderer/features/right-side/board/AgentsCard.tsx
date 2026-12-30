/**
 * `[Renderer]` 实况看板「智能体与监视器」分组卡片组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`spec/0007`、`spec/0008` 与 `spec/0015`；
 * 统一展示当前会话下的协作子会话、外部子代理与后台监视器，支持运行态实时计时、点击聚焦/检视详情及请求取消。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Bot, Radar, Square } from 'lucide-react';
import { HarnessBrandIcon } from '@/components/icons/HarnessBrandIcons';
import {
  durationLabel,
  type LiveOverviewSnapshot,
  type LiveSubAgentItem,
} from '@/entities/live-overview';
import { formatSubagentModelPresentation, type SessionViewState } from '@/entities/timeline';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { BoardCard, BoardCompleted, boardActionClass, boardBadgeClass } from './BoardCard';
import { BoardActivity } from './BoardRecord';
import { useLiveBoardClock } from './useLiveBoardClock';

// ==============================
// 私有状态文案与空配置常量
// ==============================

const EMPTY_CONFIG_OPTIONS: SessionViewState['configOptions'] = [];

const statusLabelKey = {
  running: 'board.agents.statusRunning',
  approval: 'board.agents.statusApproval',
  done: 'board.agents.statusDone',
  cancelled: 'board.agents.statusCancelled',
  failed: 'board.agents.statusFailed',
  unknown: 'board.agents.statusUnknown',
} as const;

// ==============================
// 导出 Props 接口
// ==============================

/**
 * {@link AgentsCard} 组件属性。
 */
export interface AgentsCardProps {
  /** 实况总览快照中的子代理与后台监视器集合。 */
  agents: LiveOverviewSnapshot['agentsAndWatchers'];
  /** 当前正在对话流中检视的外部子代理标识。 */
  activeSubagentId?: string | null;
  /** 点击协作子会话时切换聚焦会话的回调（缺省回退至 `session.store`）。 */
  onFocusSession?: (sessionId: string) => void;
  /** 点击外部子代理时检视其详情流的回调（缺省回退至 `session.store`）。 */
  onInspectSubagent?: (subagentId: string) => void;
  /** 请求取消运行中协作子会话的回调。 */
  onCancelSubSession?: (sessionId: string) => Promise<unknown> | void;
  /** 请求取消运行中外部子代理的回调。 */
  onCancelExternalSubagent?: (subagentId: string) => Promise<unknown> | void;
  /** 看板当前是否可见（不可见或退场时暂停实时时钟节拍）。 */
  boardVisible?: boolean;
  /** 是否以右侧栏内嵌分卡样式渲染。 */
  embedded?: boolean;
  /** 是否以窄屏覆盖悬浮分卡样式渲染。 */
  overlay?: boolean;
  /** 所属会话标识；变更时原位重置历史子代理基线而不销毁重建外层 `<BoardCard>` 壳体（P0-5）。 */
  sessionKey?: string;
  /** 跨会话交叉高斯模糊触发键。 */
  morphKey?: string;
  /** 慢网门禁期内部轻柔待同步态标记。 */
  syncPending?: boolean;
  /** 由聚合层冻结透传的模型配置选项（防止退场与门禁期直读新会话 Store）。 */
  configOptions?: SessionViewState['configOptions'];
}

// ==============================
// 私有行渲染辅助
// ==============================

function isOnline(agent: LiveSubAgentItem) {
  return agent.status === 'running' || agent.status === 'approval';
}

function AgentRow({
  agent,
  now,
  activeSubagentId,
  onFocusSession,
  onInspectSubagent,
  onCancelSubSession,
  onCancelExternalSubagent,
  initialIds,
  configOptions: configOptionsProp,
}: Omit<AgentsCardProps, 'agents' | 'boardVisible' | 'sessionKey' | 'morphKey' | 'syncPending'> & {
  agent: LiveSubAgentItem;
  now: number;
  initialIds: Set<string>;
}) {
  const { t } = useAppTranslation('rightSide');
  const [cancelling, setCancelling] = useState(false);
  const [fresh, setFresh] = useState(() => !initialIds.has(agent.id));
  const mode = useUiStore((s) => (s.isWindowVisible ? s.resolvedMotionMode : 'off'));
  const storeConfigOptions = useSessionStore((s) =>
    configOptionsProp !== undefined ? EMPTY_CONFIG_OPTIONS : s.view.configOptions,
  );
  const configOptions = configOptionsProp ?? storeConfigOptions;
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
    ? [t('board.agents.collabTask'), agent.agentType].filter(Boolean).join(' · ')
    : agent.agentType || t('board.agents.subagent');
  const modelPresentation = useMemo(
    () =>
      formatSubagentModelPresentation({
        modelId: agent.modelId,
        modelProvider: agent.modelProvider,
        configOptions,
      }),
    [agent.modelId, agent.modelProvider, configOptions],
  );
  const footerModelText = modelPresentation
    ? agent.modelInherited
      ? `${modelPresentation.label}（${t('board.agents.inheritedModel')}）`
      : modelPresentation.label
    : '';

  function activate() {
    if (sessionId) void (onFocusSession ?? useSessionStore.getState().selectSession)(sessionId);
    else if (inspectId) (onInspectSubagent ?? useSessionStore.getState().focusExternalSubagent)(inspectId);
  }

  async function cancel() {
    const kind = sessionId ? t('board.agents.subsession') : t('board.agents.subagent');
    setCancelling(true);
    try {
      if (sessionId) await (onCancelSubSession ?? useSessionStore.getState().cancelSubSession)(sessionId);
      else if (subagentId) await (onCancelExternalSubagent ?? useSessionStore.getState().cancelExternalSubagent)(subagentId);
      useUiStore.getState().pushToast(t('board.agents.cancelRequestedToast', { kind, role }));
    } catch (err) {
      useUiStore.getState().pushToast(
        t('board.agents.cancelFailedToast', {
          kind,
          error: err instanceof Error ? err.message : String(err),
        }),
        'error',
      );
    } finally {
      setCancelling(false);
    }
  }

  return (
    <m.div
      layout={mode === 'full' ? 'position' : false}
      initial={
        fresh && mode !== 'off'
          ? mode === 'full'
            ? { opacity: 0, y: -10, scale: 0.97 }
            : { opacity: 0 }
          : false
      }
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: mode === 'full' ? 0.24 : mode === 'off' ? 0 : 0.12, ease: [0.22, 1, 0.36, 1] }}
      data-slot="board-subagent-row"
      data-subsession-id={sessionId || ''}
      data-external-subagent-id={subagentId || ''}
      data-subagent-kind={agent.kind || (agent.isSubSession ? 'subsession' : 'tool_delegate')}
      data-subagent-status={agent.status}
      data-subagent-inspecting={inspecting || undefined}
      data-subagent-fresh={fresh || undefined}
      className={`rounded-md transition-colors duration-300 ${inspecting ? 'bg-emphasis/10' : fresh ? 'bg-emphasis/12 ring-1 ring-emphasis/25' : ''}`}
    >
      <BoardActivity
        session={agent.session}
        title={role}
        subtitle={[taskMeta, modelPresentation?.label, purpose].filter(Boolean).join(' · ')}
        detail={agent.latestText || purpose}
        footer={[taskMeta, footerModelText].filter(Boolean).join(' · ')}
        status={agent.status}
        label={t(statusLabelKey[agent.status])}
        time={
          isOnline(agent) && agent.createdUnixMs
            ? durationLabel(Math.max(0, now - agent.createdUnixMs)) || agent.elapsedLabel
            : agent.elapsedLabel
        }
        icon={
          (agent.harnessKind && agent.harnessKind !== 'HARNESS_KIND_UNSPECIFIED') ||
          Boolean(agent.providerId?.trim()) ? (
            <HarnessBrandIcon kind={agent.harnessKind} providerId={agent.providerId} size={15} />
          ) : (
            <Bot size={15} />
          )
        }
        slot={sessionId ? 'subsession-focus-btn' : 'subagent-inspect-btn'}
        openLabel={sessionId ? t('board.agents.viewProcess') : t('board.agents.inspect')}
        onOpen={sessionId || inspectId ? activate : undefined}
        badge={<>
          {agent.controlMode === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER' && (
            <span data-slot="subsession-taken-over-badge" className={`${boardBadgeClass} bg-amber/15 text-amber`}>{t('board.agents.takenOverBadge')}</span>
          )}
          {inspecting && <span data-slot="subagent-inspecting-badge" className={boardBadgeClass}>{t('board.agents.inspectingBadge')}</span>}
        </>}
        actions={canCancel && (
          <button type="button" data-slot={sessionId ? 'subsession-cancel-btn' : 'external-subagent-cancel-btn'}
            disabled={cancelling}
            aria-label={t('board.agents.cancelAria', {
              kind: sessionId ? t('board.agents.subsession') : t('board.agents.subagent'),
              role,
            })}
            className={`${boardActionClass} min-h-5 rounded-sm px-1 text-[11px] opacity-75 group-hover/record:opacity-100 focus-visible:opacity-100 hover:text-destructive`} onClick={cancel}>
            <Square size={10} aria-hidden="true" />{cancelling ? t('board.agents.cancelling') : t('board.agents.cancel')}
          </button>
        )}
      />
    </m.div>
  );
}

// ==============================
// 导出智能体与监视器卡片组件
// ==============================

/**
 * `[Renderer]` 实况看板「智能体与监视器」独立分卡。
 *
 * @remarks
 * 将在线子代理与活跃后台监视器置顶实时计时展示，已结束条目收拢至 {@link BoardCompleted} 二级折叠区；
 * 存在审批挂起子代理时高亮琥珀色实时脉冲点，当子代理与监视器总数为 0 时返回 `null`。
 *
 * @param props - 组件属性 {@link AgentsCardProps}
 * @returns 智能体分卡元素，或无条目时返回 `null`
 */
export function AgentsCard({
  agents,
  boardVisible = true,
  embedded = false,
  overlay = false,
  sessionKey,
  morphKey,
  syncPending = false,
  configOptions,
  ...callbacks
}: AgentsCardProps) {
  const { t } = useAppTranslation('rightSide');
  const revealSeq = useUiStore((s) => s.subagentRevealSeq);
  const effectiveSessionKey = sessionKey ?? '__default__';
  // P0-5：在 Render 顶部按 sessionKey 幂等建立历史基线 ID 集合，避免外层去掉 key={sessionId} 后
  // 切换历史会话时整表误标 fresh 或由已挂载 AnimatePresence 误播掉落动画。
  const seenBySessionRef = useRef<{ key: string; ids: Set<string> } | null>(null);
  if (!seenBySessionRef.current || seenBySessionRef.current.key !== effectiveSessionKey) {
    seenBySessionRef.current = {
      key: effectiveSessionKey,
      ids: new Set(agents.subAgents.map((agent) => agent.id)),
    };
  }
  const initialIds = seenBySessionRef.current.ids;
  const [collapsedAt, setCollapsedAt] = useState<number>();
  const prevSessionKeyRef = useRef(effectiveSessionKey);
  if (prevSessionKeyRef.current !== effectiveSessionKey) {
    prevSessionKeyRef.current = effectiveSessionKey;
    if (collapsedAt !== undefined) {
      setCollapsedAt(undefined);
    }
  }
  const open = collapsedAt !== revealSeq;
  const online = agents.subAgents.filter(isOnline);
  const completed = agents.subAgents.filter((agent) => !isOnline(agent));
  const listening = agents.watchers.filter((watcher) => watcher.active);
  const stopped = agents.watchers.filter((watcher) => !watcher.active);
  const liveCount = online.length + listening.length;
  const cancelledCount = completed.filter((agent) => agent.status === 'cancelled').length;
  const failedCount = completed.filter((agent) => agent.status === 'failed').length;
  const doneCount = completed.length + stopped.length;
  const liveOrigins = useMemo(
    () =>
      online
        .map((agent) => agent.createdUnixMs)
        .filter((ts): ts is number => typeof ts === 'number' && ts > 0),
    [online],
  );
  const now = useLiveBoardClock(open && liveOrigins.length > 0, liveOrigins, boardVisible);
  if (agents.totalCount === 0) return null;

  const renderAgent = (agent: LiveSubAgentItem) => (
    <AgentRow
      key={`${effectiveSessionKey}::${agent.id}`}
      agent={agent}
      now={now}
      initialIds={initialIds}
      configOptions={configOptions}
      {...callbacks}
    />
  );
  const renderWatcher = (watcher: typeof listening[number]) => (
    <BoardActivity key={`${effectiveSessionKey}::${watcher.id}`} icon={<Radar size={15} />} title={watcher.label} subtitle={t('board.agents.backgroundWatcher')}
      status={watcher.active ? 'running' : 'cancelled'} label={watcher.active ? t('board.agents.watching') : t('board.agents.stopped')} />
  );
  return (
    <BoardCard icon={Bot} dataSlot="board-agents-card" title={t('board.agents.title')} embedded={embedded} overlay={overlay}
      morphKey={morphKey} syncPending={syncPending}
      collapsible open={open} onToggle={() => setCollapsedAt(open ? revealSeq : undefined)}
      ariaLabel={open ? t('board.agents.collapseAria') : t('board.agents.expandAria')}
      liveTone={online.some((agent) => agent.status === 'approval') ? 'amber' : liveCount ? 'primary' : null}
      badge={
        liveCount ? (
          <span
            className={
              online.some((agent) => agent.status === 'approval')
                ? 'text-[11px] font-medium text-amber'
                : 'text-[11px] font-medium text-emphasis'
            }
          >
            {t('board.agents.runningCount', { count: liveCount })}
          </span>
        ) : null
      }
      aside={agents.totalCount}
    >
      {cancelledCount > 0 && <span className="sr-only">{t('board.agents.cancelledCountSr', { count: cancelledCount })}</span>}
      {failedCount > 0 && <span className="sr-only">{t('board.agents.failedCountSr', { count: failedCount })}</span>}
      <AnimatePresence initial={false}>{online.map(renderAgent)}</AnimatePresence>
      {listening.map(renderWatcher)}
      {doneCount > 0 && <BoardCompleted count={doneCount}>{completed.map(renderAgent)}{stopped.map(renderWatcher)}</BoardCompleted>}
    </BoardCard>
  );
}

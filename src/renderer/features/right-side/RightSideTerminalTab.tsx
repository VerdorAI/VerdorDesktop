/**
 * `[Renderer]` 右侧协作面板终端与后台任务标签页组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0012`、`design/0081`、`design/0089`、`spec/0007`、`spec/0008` 与 `incidents/0017`；
 * 统一承载交互式 PTY 终端、只读任务流、结构化定时任务视口、6 槽历史终端 LRU 保活与代理环境变更感知。
 */

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronsRight,
  CircleStop,
  Clock,
  Info,
  Lock,
  MessageSquareQuote,
  Pause,
  Play,
  Plus,
  Radar,
  Search,
  Square,
  SquareTerminal,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BackgroundTaskSummary__Output,
  NetworkProxySettingsSummaryDto,
  ProxyEndpointDto,
  TaskCategory__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Button } from '@/components/ui/button';
import { PopoverSectionLabel } from '@/components/ui/headless-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useArchivedSession } from '@/features/archive/ArchiveSnapshotBanner';
import { ReadOnlyScheduleViewport } from '@/features/terminal/ReadOnlyScheduleViewport';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import {
  formatTaskStatusLabel,
  isSessionWritableForTaskControl,
  resolveSessionAgentLabel,
  resolveTaskSourceLabel,
  resolveTaskStatusDotClass,
  resolveTaskStatusTone,
} from '@/features/terminal/ViewportClaimBar';
import { XtermViewport, type XtermViewportHandle } from '@/features/terminal/XtermViewport';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusActive,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SheetContentLoading } from './SheetContentLoading';

// ==============================
// 导出属性、纯辅助与常量
// ==============================

/**
 * {@link RightSideTerminalTab} 组件属性。
 */
export interface RightSideTerminalTabProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为分栏副面板）。 */
  paneIdx?: 0 | 1;
  /** 保活宿主可显式传递实际可见性。省略时跟随右侧面板所选标签。 */
  visible?: boolean;
  /** 是否处于大屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;
}

/** 已结束历史 `ANSI_STREAM` 终端同时保活的 `XtermViewport` 最大槽位数。 */
export const HISTORICAL_XTERM_LRU_LIMIT = 6;

/**
 * 构造影响终端与后台命令代理环境的有效签名（忽略 `applyToBrowser` 与 `applyToHarnesses` 等无关字段）。
 */
export function buildTerminalEffectiveProxySignature(
  proxy:
    | Pick<
        NetworkProxySettingsSummaryDto,
        | 'mode'
        | 'usePerProtocol'
        | 'unified'
        | 'http'
        | 'https'
        | 'socks5'
        | 'authConfigured'
        | 'username'
        | 'bypassPrivateRanges'
        | 'bypassList'
        | 'applyToTerminal'
      >
    | null
    | undefined,
): string {
  if (!proxy) {
    return '';
  }
  if (!proxy.applyToTerminal) {
    return 'term=0';
  }
  const fmtEp = (ep: ProxyEndpointDto | null | undefined): string =>
    ep ? `${ep.protocol}://${ep.host.trim().toLowerCase().replace(/^\[|\]$/g, '')}:${ep.port}` : '';
  const bypass = [...proxy.bypassList]
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
  return [
    'term=1',
    `mode=${proxy.mode}`,
    `per=${proxy.usePerProtocol ? '1' : '0'}`,
    `u=${fmtEp(proxy.unified)}`,
    `h=${fmtEp(proxy.http)}`,
    `hs=${fmtEp(proxy.https)}`,
    `s=${fmtEp(proxy.socks5)}`,
    `auth=${proxy.authConfigured ? '1' : '0'}:${(proxy.username ?? '').trim()}`,
    `priv=${proxy.bypassPrivateRanges ? '1' : '0'}`,
    `bypass=${bypass}`,
  ].join('|');
}

// ==============================
// 私有样式常量、任务分类图标与历史槽位筛选辅助
// ==============================

const compactActionButton =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border/80 bg-background/70 px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45';

const expandSheetPill =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-emphasis/35 bg-emphasis/10 px-2 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/15';

function renderCategoryIcon(category: TaskCategory__Output, className = 'size-3 shrink-0 text-muted-foreground') {
  switch (category) {
    case 'TASK_CATEGORY_USER_PTY':
      return <SquareTerminal className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'TASK_CATEGORY_AGENT_PTY':
      return <Terminal className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'TASK_CATEGORY_ACP_HOSTED_TERMINAL':
    case 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND':
      return <Radar className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'TASK_CATEGORY_SCHEDULE_OR_TIMER':
      return <Clock className={className} strokeWidth={1.75} aria-hidden="true" />;
    default:
      return <Terminal className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
}

function isDeliverTurnUnsupportedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (/暂不支持(?:原生|运行中)插入当前轮|durable delivery is unavailable|草稿已保留/i.test(msg)) {
    return false;
  }
  return /command payload is required|unknown field.*deliver_?turn|unknown (?:method|service)|\bunimplemented\b/i.test(msg);
}

function generateStopClientCmdId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ask-stop-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 计算按 6 槽历史 LRU 预算裁剪后的可挂载 `ANSI_STREAM` 任务集合。
 */
function selectBudgetedAnsiTasks(
  ansiTasks: readonly BackgroundTaskSummary__Output[],
  historicalLruIds: readonly string[],
  selectedId: string | undefined,
  mountedTaskIds: ReadonlySet<string>,
  browserRuntime: boolean,
): BackgroundTaskSummary__Output[] {
  const allowedHistorical = new Set<string>();
  const historicalById = new Map<string, BackgroundTaskSummary__Output>();
  for (const task of ansiTasks) {
    if (isTaskStatusTerminal(task.status)) {
      historicalById.set(task.taskId, task);
    }
  }

  const pushHistorical = (id: string | undefined) => {
    if (!id || !historicalById.has(id) || allowedHistorical.has(id)) return;
    if (allowedHistorical.size >= HISTORICAL_XTERM_LRU_LIMIT) return;
    allowedHistorical.add(id);
  };

  if (browserRuntime) {
    // 浏览器懒挂载模式：仅在已通过 rAF 解锁的槽位内按最近访问 LRU 保留最多 6 个历史视口
    if (selectedId && mountedTaskIds.has(selectedId)) {
      pushHistorical(selectedId);
    }
    for (const id of historicalLruIds) {
      if (mountedTaskIds.has(id)) {
        pushHistorical(id);
      }
    }
    for (const id of mountedTaskIds) {
      pushHistorical(id);
    }
    return ansiTasks.filter((task) => {
      if (!mountedTaskIds.has(task.taskId)) return false;
      if (isTaskStatusTerminal(task.status)) {
        return allowedHistorical.has(task.taskId);
      }
      return true;
    });
  }

  // 非浏览器（如 SSR/同步测试）：活跃 ANSI 任务全保留，历史 ANSI 任务最多挂载 6 个（始终包含当前选中项）
  pushHistorical(selectedId);
  for (const id of historicalLruIds) {
    pushHistorical(id);
  }
  for (const task of ansiTasks) {
    if (isTaskStatusTerminal(task.status)) {
      pushHistorical(task.taskId);
    }
  }
  return ansiTasks.filter((task) => {
    if (isTaskStatusTerminal(task.status)) {
      return allowedHistorical.has(task.taskId);
    }
    return true;
  });
}

// ==============================
// 导出 Right Side 终端标签页组件
// ==============================

/** Right Side 终端页（支持无头三组选择器、强只读终端、结构化调度视口、6 槽历史 LRU 与引导停止）。 */
export function RightSideTerminalTab({
  paneIdx = 0,
  visible,
  inlineDetail = false,
}: RightSideTerminalTabProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const { t: tSettings } = useAppTranslation('settings');
  const { workspaceRoot, canonicalRoot, sessionId } = useTerminalTasks();
  const sessionSummary = useSessionStore((state) => state.view.session);
  const archivedSession = useArchivedSession(sessionId, sessionSummary);
  const sessionWritable = isSessionWritableForTaskControl(
    sessionId,
    sessionSummary,
    Boolean(archivedSession),
  );
  const sessionAgentLabel = resolveSessionAgentLabel(sessionSummary);

  const panelVisible = useUiStore(
    (state) =>
      state.rightOpen &&
      state.panes[paneIdx].activeTab === 'terminal' &&
      (paneIdx === 0 || state.rightSplit),
  );
  const sheetOpen = useUiStore((state) => state.panes[paneIdx].sheetOpen);
  const isOverlaySheet = sheetOpen && !inlineDetail;
  const showSplitLayout = isOverlaySheet || inlineDetail;
  const connected = useConnectionStore((state) => state.connection.status === 'connected');
  const activeProxyNodeKey = useConnectionStore(
    (state) => state.focusedNodeId || state.activeNodeId || 'default',
  );
  const daemonTerminalProxySignature = useConnectionStore((state) => {
    const nodeId = state.focusedNodeId || state.activeNodeId;
    const summary =
      (nodeId ? state.configSummaryByNode[nodeId] : null) ?? state.configSummary;
    return buildTerminalEffectiveProxySignature(summary?.networkProxy);
  });
  const focusedNodeIsLocal = useConnectionStore((state) => {
    const nodeId = state.focusedNodeId || state.activeNodeId;
    if (nodeId && state.devicesById[nodeId]) {
      return state.devicesById[nodeId].isLocal;
    }
    return state.connection.isLocalTransport === true;
  });
  const [localTerminalProxySignature, setLocalTerminalProxySignature] = useState<string>('');
  const [staleProxyTaskIds, setStaleProxyTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const prevProxySigRef = useRef<{ readonly nodeKey: string; readonly sig: string }>({
    nodeKey: activeProxyNodeKey,
    sig: daemonTerminalProxySignature,
  });

  useEffect(() => {
    if (!focusedNodeIsLocal) {
      setLocalTerminalProxySignature('');
      return;
    }
    let cancelled = false;
    let unsub: (() => void) | undefined;
    try {
      const proxyBridge = getVerdorClient()?.proxy;
      if (proxyBridge?.getLocalConfig) {
        void proxyBridge
          .getLocalConfig()
          .then((snap) => {
            if (cancelled) return;
            setLocalTerminalProxySignature(
              buildTerminalEffectiveProxySignature({
                ...snap.config,
                authConfigured: snap.authConfigured,
              }),
            );
          })
          .catch(() => {});
      }
      if (proxyBridge?.onLocalStateChanged) {
        unsub = proxyBridge.onLocalStateChanged((snap) => {
          if (cancelled) return;
          setLocalTerminalProxySignature(
            buildTerminalEffectiveProxySignature({
              ...snap.config,
              authConfigured: snap.authConfigured,
            }),
          );
        });
      }
    } catch {
      // 测试或纯 Web 环境下无本机代理桥接，静默跳过
    }
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [focusedNodeIsLocal]);
  const workspaceTasks = useTerminalStore((state) => state.tasks);
  const sessionBucket = useTerminalStore((state) =>
    sessionId ? state.sessionTasksBySessionId[sessionId] : undefined,
  );
  const deferredWorkspaceTasks = useSafeDeferredValue(workspaceTasks);
  const deferredSessionBucket = useSafeDeferredValue(sessionBucket);
  const activeTaskId = useTerminalStore((state) => state.activeTaskId);

  const mergedTasks = useMemo(
    () =>
      selectMergedTasksForContext(
        {
          tasks: deferredWorkspaceTasks,
          sessionTasksBySessionId:
            sessionId && deferredSessionBucket ? { [sessionId]: deferredSessionBucket } : {},
        },
        sessionId,
        canonicalRoot,
      ),
    [canonicalRoot, deferredSessionBucket, deferredWorkspaceTasks, sessionId],
  );

  const { userTasks, agentTasks, scheduleTasks } = useMemo(() => {
    const user: BackgroundTaskSummary__Output[] = [];
    const agent: BackgroundTaskSummary__Output[] = [];
    const schedule: BackgroundTaskSummary__Output[] = [];
    for (const task of mergedTasks) {
      const category = inferTaskCategory(task);
      if (category === 'TASK_CATEGORY_USER_PTY') {
        user.push(task);
      } else if (category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER') {
        schedule.push(task);
      } else {
        agent.push(task);
      }
    }
    return { userTasks: user, agentTasks: agent, scheduleTasks: schedule };
  }, [mergedTasks]);

  const tasks = useMemo(
    () => [...userTasks, ...agentTasks, ...scheduleTasks],
    [agentTasks, scheduleTasks, userTasks],
  );
  const effectiveTerminalProxySignature = focusedNodeIsLocal
    ? daemonTerminalProxySignature || localTerminalProxySignature
    : daemonTerminalProxySignature;
  const userTasksRef = useRef(userTasks);
  userTasksRef.current = userTasks;

  // 监测影响终端的有效代理签名变化：仅实际影响终端代理时提示已打开的运行中交互终端重开（design/0089 §6.3）
  useEffect(() => {
    const prev = prevProxySigRef.current;
    if (prev.nodeKey !== activeProxyNodeKey) {
      prevProxySigRef.current = {
        nodeKey: activeProxyNodeKey,
        sig: effectiveTerminalProxySignature,
      };
      return;
    }
    if (!effectiveTerminalProxySignature) {
      return;
    }
    if (!prev.sig) {
      prevProxySigRef.current = {
        nodeKey: activeProxyNodeKey,
        sig: effectiveTerminalProxySignature,
      };
      return;
    }
    if (prev.sig !== effectiveTerminalProxySignature) {
      prevProxySigRef.current = {
        nodeKey: activeProxyNodeKey,
        sig: effectiveTerminalProxySignature,
      };
      const openRunningUserPtys = userTasksRef.current
        .filter((task) => task.status === 'TASK_STATUS_RUNNING')
        .map((task) => task.taskId);
      if (openRunningUserPtys.length > 0) {
        setStaleProxyTaskIds((current) => {
          const next = new Set(current);
          for (const id of openRunningUserPtys) {
            next.add(id);
          }
          return next;
        });
      }
    }
  }, [activeProxyNodeKey, effectiveTerminalProxySignature]);

  // 清理已退出或已移除终端的过期提醒状态
  useEffect(() => {
    if (staleProxyTaskIds.size === 0) return;
    const runningUserIds = new Set(
      userTasks
        .filter((task) => task.status === 'TASK_STATUS_RUNNING')
        .map((task) => task.taskId),
    );
    setStaleProxyTaskIds((current) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of current) {
        if (runningUserIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [staleProxyTaskIds.size, userTasks]);
  const groups = useMemo(
    () =>
      [
        ['user', t('terminal.tab.userTerminals'), userTasks],
        ['agent', t('terminal.tab.agentBackground'), agentTasks],
        ['schedule', t('terminal.tab.schedulesAndTimers'), scheduleTasks],
      ] as const,
    [agentTasks, scheduleTasks, t, userTasks],
  );
  const nonEmptyGroups = useMemo(
    () => groups.filter(([, , entries]) => entries.length > 0),
    [groups],
  );

  const selected = tasks.find((task) => task.taskId === activeTaskId) ?? tasks[0];
  const selectedId = selected?.taskId;
  const selectedCategory = selected ? inferTaskCategory(selected) : null;
  const selectedLogFormat = selected ? inferTaskLogFormat(selected) : null;
  const isSelectedAnsiStream = selectedLogFormat === 'TASK_LOG_FORMAT_ANSI_STREAM';
  const isSelectedTimeline = selectedLogFormat === 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE';
  const isSelectedActive = Boolean(selected && isTaskStatusActive(selected.status));
  const selectedCapabilities = useMemo(
    () =>
      selected
        ? resolveTaskCapabilities(selected, sessionWritable)
        : {
            canWriteInput: false,
            canResizeViewport: false,
            canStopDirectly: false,
            canRequestAgentStop: false,
          },
    [selected, sessionWritable],
  );
  const isSelectedReadOnly =
    Boolean(selected) &&
    !selectedCapabilities.canWriteInput &&
    !selectedCapabilities.canResizeViewport;
  const selectedSourceLabel = selected
    ? resolveTaskSourceLabel(selected, sessionAgentLabel, t)
    : t('board.terminals.agentFallback');

  const paused = useTerminalStore((state) =>
    Boolean(selectedId && state.scrollPausedTaskIds[selectedId]),
  );
  const searchOpen = useTerminalStore((state) =>
    Boolean(selectedId && state.searchOpenByTaskId[selectedId]),
  );
  const canAttachPty = getPlatformCapabilities().canAttachPty;
  const canAttach = connected && canAttachPty;
  const shown = panelVisible && visible !== false;
  const browserRuntime = isBrowserAsyncRenderRuntime();

  const ansiTasks = useMemo(
    () => tasks.filter((task) => inferTaskLogFormat(task) === 'TASK_LOG_FORMAT_ANSI_STREAM'),
    [tasks],
  );

  // 最近访问的历史 ANSI_STREAM 任务 LRU 队列（上限 6 槽，避免历史任务撑爆 DOM/WebGL）
  const [historicalLruIds, setHistoricalLruIds] = useState<string[]>([]);
  useEffect(() => {
    const validHistoricalIds = new Set(
      ansiTasks.filter((task) => isTaskStatusTerminal(task.status)).map((task) => task.taskId),
    );
    setHistoricalLruIds((prev) => {
      let next = prev.filter((id) => validHistoricalIds.has(id));
      if (selectedId && validHistoricalIds.has(selectedId)) {
        next = [selectedId, ...next.filter((id) => id !== selectedId)].slice(
          0,
          HISTORICAL_XTERM_LRU_LIMIT,
        );
      }
      if (next.length === prev.length && next.every((id, idx) => id === prev[idx])) {
        return prev;
      }
      return next;
    });
  }, [ansiTasks, selectedId]);

  // 按需懒保活终端视口：浏览器端仅在某 ANSI_STREAM 任务实际激活时经 rAF 异步创建 Xterm 实例
  const [mountedTaskIds, setMountedTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!browserRuntime) return;
    const liveAnsiIds = new Set(ansiTasks.map((item) => item.taskId));
    setMountedTaskIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (liveAnsiIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [browserRuntime, ansiTasks]);

  useEffect(() => {
    if (!browserRuntime || !shown || !selectedId || !isSelectedAnsiStream) return;
    if (mountedTaskIds.has(selectedId)) return;
    return scheduleAfterPaintTransition(() => {
      setMountedTaskIds((prev) => {
        if (prev.has(selectedId)) return prev;
        const next = new Set(prev);
        next.add(selectedId);
        // 浏览器端若历史 ANSI_STREAM 槽位超出 6 槽预算，按 LRU 回收最久未查看的历史槽
        const historicalMounted = ansiTasks
          .filter((item) => next.has(item.taskId) && isTaskStatusTerminal(item.status))
          .map((item) => item.taskId);
        if (historicalMounted.length > HISTORICAL_XTERM_LRU_LIMIT) {
          const keepOrder = [selectedId, ...historicalLruIds.filter((id) => id !== selectedId)];
          const keepSet = new Set(keepOrder.slice(0, HISTORICAL_XTERM_LRU_LIMIT));
          for (const id of historicalMounted) {
            if (!keepSet.has(id) && keepSet.size < HISTORICAL_XTERM_LRU_LIMIT) {
              keepSet.add(id);
            }
          }
          for (const id of historicalMounted) {
            if (!keepSet.has(id)) next.delete(id);
          }
        }
        return next;
      });
    }, 1);
  }, [ansiTasks, browserRuntime, historicalLruIds, isSelectedAnsiStream, mountedTaskIds, selectedId, shown]);

  const renderedViewportTasks = useMemo(
    () =>
      selectBudgetedAnsiTasks(
        ansiTasks,
        historicalLruIds,
        selectedId,
        mountedTaskIds,
        browserRuntime,
      ),
    [ansiTasks, browserRuntime, historicalLruIds, mountedTaskIds, selectedId],
  );
  const waitingSelectedViewport = Boolean(
    browserRuntime &&
      shown &&
      selectedId &&
      isSelectedAnsiStream &&
      !mountedTaskIds.has(selectedId),
  );

  const [selectorOpen, setSelectorOpen] = useState(false);
  const [askStopOpen, setAskStopOpen] = useState(false);
  const [requestingAgentStop, setRequestingAgentStop] = useState(false);
  const [creating, setCreating] = useState(false);
  const [forceAvailable, setForceAvailable] = useState<ReadonlySet<string>>(() => new Set());
  const stopTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const viewportHandles = useRef(new Map<string, XtermViewportHandle>());
  const [error, setError] = useState('');

  useEffect(() => {
    setAskStopOpen(false);
  }, [selectedId]);

  const handleMountViewport = useCallback((taskId: string, handle: XtermViewportHandle | null) => {
    if (handle) viewportHandles.current.set(taskId, handle);
    else viewportHandles.current.delete(taskId);
  }, []);

  useEffect(() => {
    if (!connected || !workspaceRoot) return;
    const workspace = useWorkspaceStore.getState();
    workspace.setExpandedDirs(workspaceRoot, workspace.expandedDirs[workspaceRoot] ?? []);
  }, [connected, workspaceRoot]);

  useEffect(() => {
    const timers = stopTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const create = async () => {
    setCreating(true);
    setError('');
    try {
      const created = await useTerminalStore
        .getState()
        .createUserTerminal({ workspaceRoot, cols: 80, rows: 24 });
      if (useUiStore.getState().panes[paneIdx].sheetOpen) {
        useUiStore.getState().selectItemForSheet(paneIdx, created.taskId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.tab.createFailed'));
    } finally {
      setCreating(false);
    }
  };

  const stop = async (taskId: string, force: boolean) => {
    setError('');
    if (!force && !stopTimers.current.has(taskId) && !forceAvailable.has(taskId)) {
      stopTimers.current.set(
        taskId,
        setTimeout(() => {
          stopTimers.current.delete(taskId);
          const state = useTerminalStore.getState();
          const currentTasks = selectMergedTasksForContext(state, sessionId, canonicalRoot);
          const task = currentTasks.find((item) => item.taskId === taskId);
          if (task?.status === 'TASK_STATUS_RUNNING') {
            setForceAvailable((previous) => new Set([...previous, taskId]));
          }
        }, 3000),
      );
    }
    try {
      const result = await useTerminalStore.getState().killTask(taskId, force);
      if (!result.ok) setError(result.message || t('terminal.tab.stopFailed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.tab.stopFailed'));
    }
  };

  const handleDeleteHistory = async (taskId: string) => {
    setError('');
    try {
      await useTerminalStore.getState().deleteTaskHistory(taskId);
    } catch (cause) {
      const detail = cause instanceof Error ? presentError(cause).message : '';
      useUiStore
        .getState()
        .pushToast(
          detail ? `${t('terminal.tab.deleteFailed')}: ${detail}` : t('terminal.tab.deleteFailed'),
          'error',
        );
    }
  };

  const handleConfirmAskAgentStop = async () => {
    if (!selected || requestingAgentStop) return;
    const targetSessionId = selected.sessionId || sessionId;
    if (!targetSessionId) return;

    const isSchedule = inferTaskCategory(selected) === 'TASK_CATEGORY_SCHEDULE_OR_TIMER';
    const title = selected.title || selected.command || t('terminal.tab.defaultTitle');
    const ref = selected.externalTaskId || selected.taskId;
    const prompt = isSchedule
      ? t('terminal.tab.askAgentStopPromptSchedule', { title, ref })
      : t('terminal.tab.askAgentStopPromptTask', { title, ref });
    const clientCmdId = generateStopClientCmdId();
    const contentPayload = { prompt, mentions: [] as string[] };

    setRequestingAgentStop(true);
    try {
      const sendCommand = useSessionStore.getState().sendCommand;
      let ack;
      try {
        ack = await sendCommand({
          sessionId: targetSessionId,
          clientCmdId,
          deliverTurn: {
            content: contentPayload,
            intent: 'DELIVERY_INTENT_AUTO',
          },
        });
      } catch (deliverErr) {
        if (!isDeliverTurnUnsupportedError(deliverErr)) {
          throw deliverErr;
        }
        // 兼容旧版未实现 deliverTurn 的服务：复用同一 clientCmdId 回退 submitTurn
        ack = await sendCommand({
          sessionId: targetSessionId,
          clientCmdId,
          submitTurn: contentPayload,
        });
      }

      if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
        useUiStore
          .getState()
          .pushToast(ack.message || t('terminal.tab.askAgentStopFailedToast'), 'error');
        return;
      }

      setAskStopOpen(false);
      useUiStore.getState().pushToast(t('terminal.tab.askAgentStopSentToast'), 'info');
    } catch (cause) {
      const detail = cause instanceof Error ? presentError(cause).message : '';
      useUiStore
        .getState()
        .pushToast(
          detail
            ? `${t('terminal.tab.askAgentStopFailedToast')}: ${detail}`
            : t('terminal.tab.askAgentStopFailedToast'),
          'error',
        );
    } finally {
      setRequestingAgentStop(false);
    }
  };

  const expandSheet = () => {
    useUiStore.getState().selectItemForSheet(paneIdx, selectedId ?? 'terminal');
  };

  const collapseSheet = () => {
    useUiStore.getState().collapsePaneSheet(paneIdx);
  };

  const selectSessionInList = (taskId: string) => {
    startTransition(() => {
      useTerminalStore.getState().setActiveTask(taskId);
      useUiStore.getState().selectItemForSheet(paneIdx, taskId);
    });
  };

  const selectTaskFromCompactPopover = (taskId: string) => {
    setSelectorOpen(false);
    startTransition(() => {
      useTerminalStore.getState().setActiveTask(taskId);
    });
  };

  const clearSelectedViewport = () => {
    if (!selectedId || !isSelectedAnsiStream) return;
    viewportHandles.current.get(selectedId)?.clear();
  };

  const quoteSelectedOutput = () => {
    if (!selected || !isSelectedAnsiStream) return;
    const sample = viewportHandles.current.get(selected.taskId)?.readTailLines(40);
    if (!sample?.text) {
      useUiStore.getState().pushToast(t('terminal.tab.noOutputToQuote'), 'info');
      return;
    }
    const lineCount = sample.text.split('\n').length;
    const endLine = Math.max(1, sample.totalLines);
    const startLine = Math.max(1, endLine - lineCount + 1);
    const title = selected.title || selected.command || t('terminal.tab.defaultTitle');
    useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: `terminal://${selected.taskId}`,
      startLine,
      endLine,
      snippet: sample.text,
      label: t('terminal.tab.quoteLabel', { title }),
      kind: 'code',
    });
    useUiStore.getState().pushToast(t('terminal.tab.quotedToast'), 'info');
  };

  const canAskAgentStop = Boolean(
    selected && selectedCapabilities.canRequestAgentStop && isSelectedActive,
  );
  const isScheduleStop = selectedCategory === 'TASK_CATEGORY_SCHEDULE_OR_TIMER';

  const renderAskAgentStopControl = () => {
    if (!canAskAgentStop || !selected) return null;
    const buttonLabel = isScheduleStop
      ? t('terminal.tab.askAgentCancel')
      : t('terminal.tab.askAgentStop');
    const confirmTitle = isScheduleStop
      ? t('terminal.tab.askAgentCancelConfirmTitle', { agent: selectedSourceLabel })
      : t('terminal.tab.askAgentStopConfirmTitle', { agent: selectedSourceLabel });
    const confirmDesc = isScheduleStop
      ? t('terminal.tab.askAgentCancelConfirmDesc', { agent: selectedSourceLabel })
      : t('terminal.tab.askAgentStopConfirmDesc', { agent: selectedSourceLabel });

    return (
      <Popover open={askStopOpen} onOpenChange={setAskStopOpen}>
        <PopoverTrigger
          type="button"
          data-slot="terminal-ask-agent-stop"
          disabled={!connected || requestingAgentStop}
          className={compactActionButton}
        >
          <CircleStop className="size-3" strokeWidth={1.75} aria-hidden="true" />
          <span>{buttonLabel}</span>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          data-slot="terminal-ask-agent-stop-confirm"
          className="popover-glass w-[280px] space-y-2.5 p-3 select-none"
        >
          <div className="space-y-1">
            <div className="text-[12.5px] font-medium leading-snug text-foreground">
              {confirmTitle}
            </div>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">{confirmDesc}</p>
          </div>
          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="terminal-ask-agent-stop-cancel"
              onClick={() => setAskStopOpen(false)}
              className="h-7 px-2.5 text-xs"
            >
              {t('terminal.tab.askAgentStopCancelBtn')}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-slot="terminal-ask-agent-stop-submit"
              disabled={!connected || requestingAgentStop}
              onClick={() => void handleConfirmAskAgentStop()}
              className="h-7 px-2.5 text-xs"
            >
              {t('terminal.tab.askAgentStopConfirmBtn')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    );
  };

  const renderPlaybackControls = (compactForceHeight: boolean) => (
    <>
      {isSelectedAnsiStream ? (
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('terminal.tab.find')}
            title={t('terminal.tab.findShortcut')}
            aria-pressed={searchOpen}
            disabled={!selectedId}
            onClick={() =>
              selectedId && useTerminalStore.getState().setSearchOpen(selectedId, !searchOpen)
            }
          >
            <Search />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={paused ? t('terminal.tab.resumeFollow') : t('terminal.tab.pauseScroll')}
            title={paused ? t('terminal.tab.resumeFollow') : t('terminal.tab.pauseScroll')}
            aria-pressed={paused}
            disabled={!selectedId}
            onClick={() => selectedId && useTerminalStore.getState().toggleScrollPaused(selectedId)}
          >
            {paused ? <Play /> : <Pause />}
          </Button>
        </>
      ) : null}
      {selected && selectedCapabilities.canStopDirectly && isSelectedActive ? (
        <Button
          variant="ghost"
          size="icon-sm"
          data-slot="terminal-toolbar-stop"
          aria-label={t('terminal.tab.stopProcess')}
          title={t('terminal.tab.stopProcess')}
          disabled={!canAttach}
          onClick={() => selectedId && void stop(selectedId, false)}
        >
          <Square />
        </Button>
      ) : null}
      {selected &&
      selectedCapabilities.canStopDirectly &&
      isSelectedActive &&
      selectedId &&
      forceAvailable.has(selectedId) ? (
        <Button
          variant="outline"
          size="sm"
          className={
            compactForceHeight
              ? 'h-7 px-2 text-xs text-destructive'
              : 'h-6 px-2 text-[11px] text-destructive'
          }
          disabled={!canAttach}
          onClick={() => void stop(selectedId, true)}
        >
          {t('terminal.tab.forceKill')}
        </Button>
      ) : null}
      {renderAskAgentStopControl()}
    </>
  );

  const footerScopeLabel =
    selectedCategory === 'TASK_CATEGORY_USER_PTY'
      ? t('terminal.tab.userTerminals')
      : selectedCategory === 'TASK_CATEGORY_SCHEDULE_OR_TIMER'
        ? t('terminal.tab.schedulesAndTimers')
        : t('terminal.tab.agentBackground');

  return (
    <section
      aria-label={t('terminal.tab.defaultTitle')}
      data-slot={showSplitLayout ? 'right-terminal-sheet-wrap' : 'right-terminal-compact'}
      data-sheet-open={isOverlaySheet ? 'true' : 'false'}
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      className={cn(
        'h-full min-h-0 min-w-0 flex-1 overflow-hidden select-none',
        showSplitLayout ? 'flex-row' : 'flex-col',
      )}
      style={{ display: shown ? 'flex' : 'none' }}
    >
      {/* 左侧主视口：通过固定节点层级实现「紧凑态 ↔ 宽屏双栏/覆盖大屏」切换零卸载保活 */}
      <div
        data-slot={showSplitLayout ? 'right-terminal-sheet' : 'right-terminal-main'}
        className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      >
        {showSplitLayout ? (
          <header
            data-slot="right-terminal-sheet-toolbar"
            className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2.5"
          >
            <div className="flex min-w-0 items-center gap-2">
              {selected ? (
                <span
                  aria-hidden="true"
                  className={cn('size-2 shrink-0 rounded-full', resolveTaskStatusDotClass(selected))}
                />
              ) : (
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-muted-foreground/45" />
              )}
              {selectedCategory ? renderCategoryIcon(selectedCategory) : null}
              <span className="truncate text-[12px] font-semibold text-foreground">
                {selected?.title || selected?.command || t('terminal.tab.defaultTitle')}
              </span>
              {selected?.command && selected.command !== selected.title ? (
                <span className="hidden truncate font-mono text-[11px] text-muted-foreground @[520px]:inline">
                  {selected.command}
                </span>
              ) : null}
              {selected ? (
                <StatusMicroBadge tone={resolveTaskStatusTone(selected)}>
                  {formatTaskStatusLabel(selected, t)}
                </StatusMicroBadge>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {isSelectedAnsiStream ? (
                <>
                  <button
                    type="button"
                    data-slot="right-terminal-clear"
                    disabled={!selectedId}
                    onClick={clearSelectedViewport}
                    className={compactActionButton}
                  >
                    {t('terminal.tab.clearScreen')}
                  </button>
                  <button
                    type="button"
                    data-slot="right-terminal-quote"
                    disabled={!selectedId}
                    title={t('terminal.tab.quoteLogTitle')}
                    onClick={quoteSelectedOutput}
                    className={compactActionButton}
                  >
                    <MessageSquareQuote className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('terminal.tab.quoteLog')}</span>
                  </button>
                </>
              ) : null}
              {renderPlaybackControls(false)}
              {isOverlaySheet ? (
                <button
                  type="button"
                  data-slot="right-terminal-collapse-sheet"
                  title={t('terminal.tab.collapseToCompactTitle')}
                  onClick={collapseSheet}
                  className={compactActionButton}
                >
                  <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('terminal.tab.collapseToCompact')}</span>
                </button>
              ) : null}
            </div>
          </header>
        ) : (
          <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
            <Popover open={selectorOpen} onOpenChange={setSelectorOpen}>
              <PopoverTrigger
                type="button"
                role="combobox"
                aria-label={t('terminal.tab.selectTerminal')}
                aria-expanded={selectorOpen}
                aria-haspopup="listbox"
                disabled={!tasks.length}
                data-slot="right-terminal-selector"
                className={cn(
                  'relative flex h-7 min-w-28 flex-1 items-center gap-1.5 rounded-md border border-border bg-background/80 px-2 text-left tx-fast cursor-pointer',
                  'hover:bg-accent/50 focus-visible:border-primary/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-55',
                  selectorOpen && 'border-emphasis/55 bg-accent/40',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    selected ? resolveTaskStatusDotClass(selected) : 'bg-muted-foreground/45',
                  )}
                />
                {selectedCategory ? renderCategoryIcon(selectedCategory) : null}
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground">
                  {selected?.title || selected?.command || t('terminal.tab.selectTerminal')}
                </span>
                {isSelectedReadOnly ? (
                  <Lock
                    className="size-3 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-label={t('terminal.tab.readOnlyBadge')}
                  />
                ) : null}
                {selected ? (
                  <StatusMicroBadge tone={resolveTaskStatusTone(selected)}>
                    {formatTaskStatusLabel(selected, t)}
                  </StatusMicroBadge>
                ) : null}
                <ChevronDown
                  className={cn(
                    'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
                    selectorOpen && 'rotate-180 text-foreground',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </PopoverTrigger>

              <PopoverContent
                align="start"
                sideOffset={6}
                data-slot="right-terminal-selector-popover"
                className="popover-glass w-[300px] max-w-[calc(100vw-2rem)] p-1.5 select-none"
              >
                <div
                  role="listbox"
                  aria-label={t('terminal.tab.selectTerminal')}
                  className="max-h-[300px] space-y-1 overflow-y-auto"
                >
                  {nonEmptyGroups.map(([groupKey, groupLabel, entries], groupIndex) => (
                    <div
                      key={groupKey}
                      data-slot="right-terminal-selector-group"
                      data-group={groupKey}
                      className={cn(
                        'space-y-0.5',
                        groupIndex > 0 && 'mt-1 border-t border-border/60 pt-1',
                      )}
                    >
                      <PopoverSectionLabel
                        title={groupLabel}
                        trailing={<span className="tabular-nums">{entries.length}</span>}
                      />
                      {entries.map((task) => {
                        const isSelected = task.taskId === selectedId;
                        const category = inferTaskCategory(task);
                        const caps = resolveTaskCapabilities(task, sessionWritable);
                        const isReadOnly = !caps.canWriteInput && !caps.canResizeViewport;
                        return (
                          <button
                            key={task.taskId}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            data-slot="right-terminal-selector-option"
                            data-task-id={task.taskId}
                            onClick={() => selectTaskFromCompactPopover(task.taskId)}
                            className={cn(
                              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer',
                              isSelected
                                ? 'bg-emphasis/10 text-foreground'
                                : 'text-foreground hover:bg-accent/65',
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                resolveTaskStatusDotClass(task),
                              )}
                            />
                            {renderCategoryIcon(category)}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] font-medium leading-tight">
                                {task.title || task.command || 'Shell'}
                              </span>
                              {task.command && task.command !== task.title ? (
                                <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                                  {task.command}
                                </span>
                              ) : null}
                            </span>
                            {isReadOnly ? (
                              <Lock
                                className="size-3 shrink-0 text-muted-foreground"
                                strokeWidth={1.75}
                                aria-label={t('terminal.tab.readOnlyBadge')}
                              />
                            ) : null}
                            <StatusMicroBadge
                              tone={resolveTaskStatusTone(task)}
                              className="max-w-[132px] shrink"
                              title={formatTaskStatusLabel(task, t)}
                            >
                              <span className="truncate">{formatTaskStatusLabel(task, t)}</span>
                            </StatusMicroBadge>
                            {isSelected ? (
                              <Check
                                className="size-3 shrink-0 text-emphasis"
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('terminal.tab.newUserTerminal')}
              title={t('terminal.tab.newUserTerminal')}
              disabled={!canAttach || !workspaceRoot || creating}
              onClick={() => void create()}
            >
              <Plus />
            </Button>
            {renderPlaybackControls(true)}
            <button
              type="button"
              data-slot="right-terminal-expand-sheet"
              title={t('terminal.tab.expandSheetTitle')}
              onClick={expandSheet}
              className={expandSheetPill}
            >
              <ArrowUpRight className="size-3" strokeWidth={1.9} aria-hidden="true" />
              <span>{t('terminal.tab.expandSheet')}</span>
            </button>
          </header>
        )}

        {!canAttachPty ? (
          <p className="border-b border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
            {t('terminal.tab.webNoInteractive')}
          </p>
        ) : null}
        {canAttachPty && !connected ? (
          <p className="border-b border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
            {t('terminal.tab.connectRequired')}
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="border-b border-border bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive"
          >
            <ErrorMessage error={error} action={t('terminal.tab.operationFailed')} />
          </p>
        ) : null}
        {selectedId && staleProxyTaskIds.has(selectedId) ? (
          <div
            role="status"
            data-slot="terminal-proxy-stale-notice"
            className="flex items-center justify-between gap-2 border-b border-border/80 bg-muted/45 px-2.5 py-1 text-[11.5px] text-muted-foreground select-none"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Info className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{tSettings('sections.proxy.terminalStaleNotice')}</span>
            </span>
            <button
              type="button"
              data-slot="terminal-proxy-stale-dismiss"
              aria-label={t('common:actions.close', { defaultValue: 'Close' })}
              onClick={() =>
                setStaleProxyTaskIds((current) => {
                  const next = new Set(current);
                  next.delete(selectedId);
                  return next;
                })
              }
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <div className="relative min-h-0 flex-1 select-text">
          {!tasks.length ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center text-xs text-muted-foreground select-none">
              <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <SquareTerminal className="size-4" aria-hidden="true" />
              </span>
              <p>{workspaceRoot ? t('terminal.tab.emptyWithRoot') : t('terminal.tab.emptyNoRoot')}</p>
            </div>
          ) : null}
          {waitingSelectedViewport ? (
            <div className="absolute inset-0 z-[1] bg-background">
              <SheetContentLoading variant="code" label={t('terminal.tab.preparingViewport')} />
            </div>
          ) : null}
          {selected && isSelectedTimeline ? (
            <ReadOnlyScheduleViewport
              key={selected.taskId}
              task={selected}
              connected={connected}
              sessionId={sessionId}
            />
          ) : null}
          {renderedViewportTasks.map((task) => {
            const taskCaps = resolveTaskCapabilities(task, sessionWritable);
            const taskSource = resolveTaskSourceLabel(task, sessionAgentLabel, t);
            return (
              <XtermViewport
                key={task.taskId}
                task={task}
                canAttach={canAttach}
                capabilities={taskCaps}
                sourceLabel={taskSource}
                sessionWritable={sessionWritable}
                visible={shown && isSelectedAnsiStream && task.taskId === selectedId}
                onMountHandle={handleMountViewport}
              />
            );
          })}
        </div>

        {!showSplitLayout && tasks.length > 0 ? (
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-2.5 py-1 text-[10.5px] text-muted-foreground">
            <span className="truncate font-mono tabular">
              {t('terminal.tab.footerSummary', {
                scope: footerScopeLabel,
                count: tasks.filter((item) => isTaskStatusActive(item.status)).length,
              })}
            </span>
            <span className="shrink-0">{t('terminal.tab.footerKeepAlive')}</span>
          </footer>
        ) : null}
      </div>

      {/* 右侧 260px 锚定终端与调度列表（大屏覆盖展开或宽屏内嵌直显态展示，移动端全屏由 RightSideCard 隐藏） */}
      {showSplitLayout ? (
        <aside
          data-slot="right-terminal-list"
          aria-label={t('terminal.tab.sessionListAria')}
          className="flex w-[260px] shrink-0 flex-col border-l border-border bg-card"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <SquareTerminal
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="truncate text-[12px] font-medium text-foreground">
                {t('terminal.tab.sessionListTitle')}
              </span>
              <StatusMicroBadge tone="muted" className="tabular-nums">
                {tasks.length}
              </StatusMicroBadge>
            </div>
            <button
              type="button"
              data-slot="right-terminal-new-btn"
              disabled={!canAttach || !workspaceRoot || creating}
              onClick={() => void create()}
              className={compactActionButton}
            >
              <Plus className="size-3" strokeWidth={1.9} aria-hidden="true" />
              <span>{t('common:actions.create')}</span>
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
            {!tasks.length ? (
              <div className="flex flex-col items-center gap-2.5 rounded-lg border border-dashed border-border/80 bg-background/40 px-4 py-6 text-center">
                <span className="flex size-9 items-center justify-center rounded-md bg-accent/60 text-muted-foreground">
                  <SquareTerminal className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  {workspaceRoot ? t('terminal.tab.emptyWithRoot') : t('terminal.tab.emptyListNoRoot')}
                </p>
              </div>
            ) : (
              nonEmptyGroups.map(([groupKey, groupLabel, entries]) => (
                <div key={groupKey} data-slot="right-terminal-list-group" data-group={groupKey} className="space-y-1">
                  <div className="px-1.5 text-[10.5px] font-medium text-muted-foreground">
                    {groupLabel} ({entries.length})
                  </div>
                  <div className="space-y-1" role="list">
                    {entries.map((task) => {
                      const isSelected = task.taskId === selectedId;
                      const category = inferTaskCategory(task);
                      const taskCaps = resolveTaskCapabilities(task, sessionWritable);
                      const taskIsActive = isTaskStatusActive(task.status);
                      const taskIsTerminal = isTaskStatusTerminal(task.status);
                      const taskIsReadOnly =
                        !taskCaps.canWriteInput && !taskCaps.canResizeViewport;
                      const showReadOnlyLock =
                        taskIsReadOnly || category === 'TASK_CATEGORY_AGENT_PTY';
                      const canStopInList = taskCaps.canStopDirectly && taskIsActive;
                      const canDeleteHistory =
                        taskIsTerminal && !task.scheduleMeta?.automationId?.trim();
                      const taskTitle =
                        task.title || task.command || t('terminal.tab.defaultTitle');

                      return (
                        <div
                          key={task.taskId}
                          role="listitem"
                          data-slot="right-terminal-session-item"
                          data-task-id={task.taskId}
                          data-active={isSelected ? 'true' : 'false'}
                          tabIndex={0}
                          onClick={() => selectSessionInList(task.taskId)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              selectSessionInList(task.taskId);
                            }
                          }}
                          className={cn(
                            'group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            isSelected
                              ? 'border-emphasis/40 bg-emphasis/8 text-foreground'
                              : 'border-transparent bg-background/50 text-foreground hover:border-border/70 hover:bg-accent/45',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              resolveTaskStatusDotClass(task),
                            )}
                          />
                          {renderCategoryIcon(category)}
                          <div className="min-w-0 flex-1 overflow-hidden">
                            <div
                              className="truncate text-[12px] font-medium leading-tight"
                              title={taskTitle}
                            >
                              {task.title || task.command || 'Shell'}
                            </div>
                            <div className="mt-1 flex min-w-0 items-center gap-1.5">
                              <StatusMicroBadge
                                tone={resolveTaskStatusTone(task)}
                                className="max-w-full shrink"
                                title={formatTaskStatusLabel(task, t)}
                              >
                                <span className="truncate">{formatTaskStatusLabel(task, t)}</span>
                              </StatusMicroBadge>
                              {task.command ? (
                                <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-muted-foreground">
                                  {task.command}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          {showReadOnlyLock ? (
                            <Lock
                              className="size-3 shrink-0 text-muted-foreground"
                              strokeWidth={1.75}
                              aria-label={
                                taskIsReadOnly
                                  ? t('terminal.tab.readOnlyBadge')
                                  : t('terminal.tab.readOnlyFollowAria')
                              }
                            />
                          ) : null}
                          {canStopInList ? (
                            <button
                              type="button"
                              data-slot="terminal-list-stop"
                              disabled={!canAttach}
                              aria-label={t('terminal.tab.stopTask', { title: taskTitle })}
                              title={t('terminal.tab.stopTask', { title: taskTitle })}
                              onClick={(event) => {
                                event.stopPropagation();
                                void stop(task.taskId, false);
                              }}
                              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-background/80 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Square className="size-3" strokeWidth={1.8} aria-hidden="true" />
                            </button>
                          ) : null}
                          {canDeleteHistory ? (
                            <button
                              type="button"
                              data-slot="terminal-delete-history"
                              disabled={!connected}
                              aria-label={t('terminal.tab.deleteRecordAria', { title: taskTitle })}
                              title={t('terminal.tab.deleteRecord')}
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleDeleteHistory(task.taskId);
                              }}
                              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-background/80 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="shrink-0 border-t border-border/70 px-3 py-1.5 text-[10.5px] text-muted-foreground">
            {isOverlaySheet
              ? t('terminal.tab.sheetFooterOverlay')
              : t('terminal.tab.sheetFooterInline')}
          </div>
        </aside>
      ) : null}
    </section>
  );
}

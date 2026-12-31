/**
 * `[Renderer]` 右侧协作面板终端与后台任务标签页组件（v2 浏览器家族同构重构）。
 *
 * @remarks
 * 对应设计与规范见 `design/0012`（ADR v2）、`design/0013`、`design/0081`、`design/0089`、`spec/0007`、`spec/0008` 与 `incidents/0017`；
 * - 采用与内置浏览器 1:1 对齐的 `sheet-on-select` 双态结构：合上态（340px）呈现无框 `34px` 单行垂直列表与全宽 `+` 按钮，
 *   展开态呈现全出血零内边框左侧视口 + 右侧 `260px ⇄ 50px` 可折叠图标轨；
 * - 统一 40px 单行融合顶栏与全套 `24×24px / 14px`（`strokeWidth=1.75`）纯 Lucide 图标按钮，彻底消除巨型图标与多层灰色横幅；
 * - 行尾交互采用 Diff 同款 CSS Grid `0fr → 1fr` + `translateX(6px) → 0` 悬停滑入：用户终端直接 `×` 关闭（零垃圾桶），
 *   智能体后台与定时调度提供 `Pause/Play` 与 `×` 移除，严格遵循 `design/0081` 能力门禁；
 * - 复用 `useHoverPlate` GPU 滑动底板与 `components/label-drag` 物理随风摇曳纸签拖拽，支持同组纵向排序与拖入对话输入舱引用。
 */

import * as React from 'react';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronRight,
  ChevronsRight,
  Clock,
  Eraser,
  Globe,
  Lock,
  MessageSquareQuote,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  Radar,
  Repeat,
  Search,
  SquareTerminal,
  Terminal,
  X,
} from 'lucide-react';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeAutomationSchedule,
  type AutomationScheduleDto,
  type BackgroundTaskSummary__Output,
  type NetworkProxySettingsSummaryDto,
  type ProxyEndpointDto,
  type TaskCategory__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  buildTerminalTaskLabelDragDescriptor,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useActiveLabelDrag,
  useLabelDropZone,
} from '@/components/label-drag';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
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
import { useAutomationStore } from '@/stores/automation.store';
import { useBrowserStore } from '@/stores/browser.store';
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
  type TaskHistoryState,
} from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  computeVerticalInsertIndex,
  isNoopTabReorder,
} from './browser/browserTabDnd';
import {
  selectRunningTerminalOpenPorts,
  type TerminalOpenPortEntry,
} from './browser/terminalOpenPorts';
import { SheetContentLoading } from './SheetContentLoading';
import { MountRepoSwitcher } from './MountRepoSwitcher';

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
// 私有样式常量、分组排序与分类图标辅助
// ==============================

type TerminalDragSubGroup = 'user' | 'agent-active' | 'agent-history' | 'schedule';

/** 与内置浏览器 1:1 统一的标准工具栏纯图标按钮：24×24px（size-6）· rounded-md 6px。 */
const toolbarIconButton =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35 disabled:cursor-not-allowed';

/** 行尾 Diff 同款滑入小按钮：20×20px（size-5）· rounded-sm 4px。 */
const rowActionButton =
  'inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-35 disabled:cursor-not-allowed';

/** Diff 同款悬停滑入外层 Grid 容器：非悬停严格 0px 占位，悬停/键盘聚焦丝滑展开。 */
const rowActionsRevealOuter =
  'grid shrink-0 grid-cols-[0fr] opacity-0 pointer-events-none transition-[grid-template-columns,opacity] duration-200 ease-[var(--ease-panel)] group-hover:grid-cols-[1fr] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100 group-focus-visible:pointer-events-auto has-[:focus-visible]:grid-cols-[1fr] has-[:focus-visible]:opacity-100 has-[:focus-visible]:pointer-events-auto';

/** Diff 同款悬停滑入内层位移动画容器。 */
const rowActionsRevealInner =
  'flex min-w-0 items-center gap-0.5 overflow-hidden pl-1 translate-x-1.5 transition-transform duration-200 ease-[var(--ease-panel)] group-hover:translate-x-0 group-focus-visible:translate-x-0 has-[:focus-visible]:translate-x-0';

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r/g;

function extractHistoryTailSnippet(
  history: TaskHistoryState | undefined,
  maxLines = 24,
): { text: string; totalLines: number } | null {
  if (!history || history.chunks.length === 0) return null;
  const decoder = new TextDecoder();
  const decoded = history.chunks
    .map((chunk) => decoder.decode(chunk.data, { stream: true }))
    .join('')
    .concat(decoder.decode());
  const cleaned = decoded.replace(ANSI_ESCAPE_RE, '').trimEnd();
  if (!cleaned) return null;
  const lines = cleaned.split('\n');
  const tail = lines.slice(-maxLines).join('\n').trim();
  if (!tail) return null;
  return { text: tail, totalLines: lines.length };
}

function isUnsupportedDeleteError(cause: unknown): boolean {
  const msg = (cause instanceof Error ? cause.message : String(cause ?? '')).toLowerCase();
  return (
    msg.includes('unimplemented') ||
    msg.includes('not implemented') ||
    msg.includes('code 12') ||
    msg.includes('404') ||
    msg.includes('501')
  );
}

function isStillActiveDeleteError(cause: unknown): boolean {
  const msg = (cause instanceof Error ? cause.message : String(cause ?? '')).toLowerCase();
  return (
    msg.includes('still_active') ||
    msg.includes('still active') ||
    msg.includes('still running') ||
    msg.includes('failed_precondition') ||
    msg.includes('cannot_delete')
  );
}

function resolveTerminalActionNodeId(
  sessionId?: string | null,
  fallbackNodeKey?: string,
): string | undefined {
  const sid = (sessionId ?? '').trim();
  if (sid) {
    const indexed = useSessionStore.getState().getSessionNodeId(sid);
    if (indexed) return indexed;
  }
  const conn = useConnectionStore.getState();
  const candidate = (conn.focusedNodeId || conn.activeNodeId || fallbackNodeKey || '').trim();
  return candidate && candidate !== 'default' ? candidate : undefined;
}

function resolveCategoryIconKey(
  task: BackgroundTaskSummary__Output,
  category: TaskCategory__Output,
): 'square-terminal' | 'radar' | 'clock' | 'repeat' {
  if (category === 'TASK_CATEGORY_USER_PTY' || category === 'TASK_CATEGORY_USER_QUICK_SHELL') {
    return 'square-terminal';
  }
  if (category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER') {
    return task.scheduleMeta?.recurring ? 'repeat' : 'clock';
  }
  return 'radar';
}

function renderCategoryIcon(
  task: BackgroundTaskSummary__Output,
  category: TaskCategory__Output,
  className = 'size-3.5 shrink-0',
) {
  switch (category) {
    case 'TASK_CATEGORY_USER_PTY':
    case 'TASK_CATEGORY_USER_QUICK_SHELL':
      return <SquareTerminal className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'TASK_CATEGORY_AGENT_PTY':
      return <Terminal className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'TASK_CATEGORY_ACP_HOSTED_TERMINAL':
    case 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND':
      return <Radar className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'TASK_CATEGORY_SCHEDULE_OR_TIMER':
      return task.scheduleMeta?.recurring ? (
        <Repeat className={className} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <Clock className={className} strokeWidth={1.75} aria-hidden="true" />
      );
    default:
      return <Terminal className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
}

/** 拖拽同组排序时展示的零抖动主色插入指示线（1:1 复刻 BrowserTabDropIndicator）。 */
const TerminalTaskDropIndicator: React.FC<{
  readonly index: number;
  readonly edge: 'top' | 'bottom';
  readonly compact?: boolean;
}> = ({ index, edge, compact = false }) => (
  <div
    data-slot="right-terminal-drop-indicator"
    data-insert-index={index}
    aria-hidden="true"
    className={cn(
      'pointer-events-none absolute z-[var(--z-local-float)] flex items-center',
      compact ? 'right-0.5 left-0.5' : 'right-1 left-1',
      edge === 'top' ? '-top-[2px]' : '-bottom-[2px]',
    )}
  >
    <span className="size-1.5 shrink-0 rounded-full bg-primary" />
    <span className="h-[2px] flex-1 rounded-xs bg-primary" />
  </div>
);

function applyCustomGroupOrder(
  items: readonly BackgroundTaskSummary__Output[],
  customIds: readonly string[] | undefined,
): BackgroundTaskSummary__Output[] {
  if (!customIds || customIds.length === 0) return [...items];
  const rank = new Map<string, number>();
  customIds.forEach((id, idx) => rank.set(id, idx));
  return [...items].sort((a, b) => {
    const ra = rank.get(a.taskId);
    const rb = rank.get(b.taskId);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}

function isDeliverTurnUnsupportedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (/暂不支持(?:原生|运行中)插入当前轮|durable delivery is unavailable|草稿已保留/i.test(msg)) {
    return false;
  }
  return /command payload is required|unknown field.*deliver_?turn|unknown (?:method|service)|\bunimplemented\b/i.test(
    msg,
  );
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

/** Right Side 终端页（`sheet-on-select` 单行垂直标签轨、260px⇄50px 折叠图标轨、Diff 滑入动作与 File 纸签拖拽）。 */
export function RightSideTerminalTab({
  paneIdx = 0,
  visible,
  inlineDetail = false,
}: RightSideTerminalTabProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const {
    workspaceRoot,
    canonicalRoot,
    sessionId,
    isHomeFallback,
    mounts,
    activeMount,
    setActiveMountId,
  } = useTerminalTasks();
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
  const paneSelectedItemPath = useUiStore((state) => state.panes[paneIdx].selectedItemPath);
  const isSplitDualTerminal = useUiStore(
    (state) =>
      state.rightSplit &&
      state.panes[0].activeTab === 'terminal' &&
      !state.panes[0].activePluginTabId &&
      state.panes[1].activeTab === 'terminal' &&
      !state.panes[1].activePluginTabId,
  );
  const primaryPaneVisibleTaskId = useUiStore((state) => {
    if (paneIdx !== 1 || !state.rightSplit) return '';
    const primary = state.panes[0];
    if (primary.activeTab !== 'terminal' || primary.activePluginTabId) return '';
    if (!primary.sheetOpen && !inlineDetail) return '';
    return primary.selectedItemPath || '';
  });
  const isOverlaySheet = sheetOpen && !inlineDetail;
  const showTerminalView = isOverlaySheet || inlineDetail;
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
  const allSessionTasks = useTerminalStore((state) => state.sessionTasksBySessionId);
  const detectedLocalUrls = useTerminalStore((state) => state.detectedLocalUrls);
  const automationSchedules = useAutomationStore((state) => state.schedules);
  const deferredWorkspaceTasks = useSafeDeferredValue(workspaceTasks);
  const deferredSessionBucket = useSafeDeferredValue(sessionBucket);
  const activeTaskId = useTerminalStore((state) => state.activeTaskId);

  const [railCompact, setRailCompact] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(true);
  const [customGroupOrder, setCustomGroupOrder] = useState<
    Partial<Record<TerminalDragSubGroup, readonly string[]>>
  >({});
  const isCompactRail = showTerminalView && railCompact;

  const railAsideRef = useRef<HTMLElement>(null);
  const listHoverPlate = useHoverPlate();
  const portHoverPlate = useHoverPlate();
  const activeLabelDrag = useActiveLabelDrag();
  const terminalDropZoneId = `terminal-task-list-${paneKey}`;
  const activeTerminalDrag =
    activeLabelDrag?.phase === 'dragging' &&
    activeLabelDrag.source.chipPayload.terminalTask?.paneKey === paneKey
      ? activeLabelDrag.source.chipPayload.terminalTask
      : null;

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

  const { userTasks, agentActiveTasks, agentHistoryTasks, scheduleTasks } = useMemo(() => {
    const user: BackgroundTaskSummary__Output[] = [];
    const agentActive: BackgroundTaskSummary__Output[] = [];
    const agentHistory: BackgroundTaskSummary__Output[] = [];
    const schedule: BackgroundTaskSummary__Output[] = [];
    for (const task of mergedTasks) {
      const category = inferTaskCategory(task);
      if (category === 'TASK_CATEGORY_USER_PTY' || category === 'TASK_CATEGORY_USER_QUICK_SHELL') {
        user.push(task);
      } else if (category === 'TASK_CATEGORY_SCHEDULE_OR_TIMER') {
        schedule.push(task);
      } else if (isTaskStatusTerminal(task.status)) {
        agentHistory.push(task);
      } else {
        agentActive.push(task);
      }
    }
    return {
      userTasks: applyCustomGroupOrder(user, customGroupOrder.user),
      agentActiveTasks: applyCustomGroupOrder(agentActive, customGroupOrder['agent-active']),
      agentHistoryTasks: applyCustomGroupOrder(agentHistory, customGroupOrder['agent-history']),
      scheduleTasks: applyCustomGroupOrder(schedule, customGroupOrder.schedule),
    };
  }, [customGroupOrder, mergedTasks]);

  const tasks = useMemo(
    () => [...userTasks, ...agentActiveTasks, ...agentHistoryTasks, ...scheduleTasks],
    [agentActiveTasks, agentHistoryTasks, scheduleTasks, userTasks],
  );

  const terminalOpenPorts: readonly TerminalOpenPortEntry[] = useMemo(
    () =>
      selectRunningTerminalOpenPorts({
        tasks: workspaceTasks,
        sessionTasksBySessionId: allSessionTasks,
        detectedLocalUrls,
        sessionId,
        workspaceRoot,
      }),
    [allSessionTasks, detectedLocalUrls, sessionId, workspaceRoot, workspaceTasks],
  );

  const portByTaskId = useMemo(() => {
    const map = new Map<string, TerminalOpenPortEntry>();
    for (const entry of terminalOpenPorts) {
      if (!map.has(entry.taskId)) {
        map.set(entry.taskId, entry);
      }
    }
    return map;
  }, [terminalOpenPorts]);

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

  const selected = isSplitDualTerminal
    ? ((paneSelectedItemPath
        ? tasks.find((task) => task.taskId === paneSelectedItemPath)
        : undefined) ??
      tasks.find((task) => task.taskId === activeTaskId) ??
      tasks[0])
    : (tasks.find((task) => task.taskId === activeTaskId) ??
      (paneSelectedItemPath
        ? tasks.find((task) => task.taskId === paneSelectedItemPath)
        : undefined) ??
      tasks[0]);
  const selectedId = selected?.taskId;
  const effectivePrimaryPaneTaskId = primaryPaneVisibleTaskId || (paneIdx === 1 ? activeTaskId || '' : '');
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
      if (showTerminalView && selectedId && validHistoricalIds.has(selectedId)) {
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
  }, [ansiTasks, selectedId, showTerminalView]);

  // 按需懒保活终端视口：浏览器端仅在视口实际展开且 ANSI_STREAM 任务激活时经 rAF 异步创建 Xterm 实例（合上态零挂载零发 RPC）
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
    if (!browserRuntime || !shown || !showTerminalView || !selectedId || !isSelectedAnsiStream) {
      return;
    }
    if (mountedTaskIds.has(selectedId)) return;
    return scheduleAfterPaintTransition(() => {
      setMountedTaskIds((prev) => {
        if (prev.has(selectedId)) return prev;
        const next = new Set(prev);
        next.add(selectedId);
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
  }, [
    ansiTasks,
    browserRuntime,
    historicalLruIds,
    isSelectedAnsiStream,
    mountedTaskIds,
    selectedId,
    showTerminalView,
    shown,
  ]);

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
      showTerminalView &&
      selectedId &&
      isSelectedAnsiStream &&
      !mountedTaskIds.has(selectedId),
  );

  const [askStopTarget, setAskStopTarget] = useState<{
    readonly taskId: string;
    readonly origin: 'toolbar' | 'list';
  } | null>(null);
  const [requestingAgentStop, setRequestingAgentStop] = useState(false);
  const [creating, setCreating] = useState(false);
  const [automationBusyId, setAutomationBusyId] = useState<string | null>(null);
  const [forceAvailable, setForceAvailable] = useState<ReadonlySet<string>>(() => new Set());
  const stopTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const viewportHandles = useRef(new Map<string, XtermViewportHandle>());
  const [error, setError] = useState('');

  // 切离当前选中的任务时自动收起旧任务确认弹窗，但保留刚刚切换到目标任务打开的弹窗。
  useEffect(() => {
    setAskStopTarget((current) => (current && current.taskId === selectedId ? current : null));
  }, [selectedId]);

  // 切换节点、会话或工作区根目录时清空本地组内自定义排序，避免旧上下文 ID 残留。
  useEffect(() => {
    setCustomGroupOrder({});
  }, [activeProxyNodeKey, sessionId, canonicalRoot]);

  // 形态切换、列表变化或进入拖拽时收起滑板，避免陈旧几何残留
  useEffect(() => {
    listHoverPlate.hide();
  }, [isCompactRail, tasks.length, historyExpanded, activeTerminalDrag?.taskId, listHoverPlate.hide]);

  useEffect(() => {
    portHoverPlate.hide();
  }, [isCompactRail, terminalOpenPorts.length, portHoverPlate.hide]);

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

  const getSubGroupItems = useCallback(
    (subGroup: TerminalDragSubGroup): readonly BackgroundTaskSummary__Output[] => {
      switch (subGroup) {
        case 'user':
          return userTasks;
        case 'agent-active':
          return agentActiveTasks;
        case 'agent-history':
          return agentHistoryTasks;
        case 'schedule':
          return scheduleTasks;
      }
    },
    [agentActiveTasks, agentHistoryTasks, scheduleTasks, userTasks],
  );

  const resolveSubGroupInsertIndex = useCallback(
    (subGroup: TerminalDragSubGroup, clientY: number): number => {
      const aside = railAsideRef.current;
      const items = getSubGroupItems(subGroup);
      if (!aside) return items.length;
      const nodes = aside.querySelectorAll<HTMLElement>(
        `[data-slot="right-terminal-session-item"][data-drag-group="${subGroup}"]`,
      );
      const rects = Array.from(nodes).map((node) => {
        const box = node.getBoundingClientRect();
        return { top: box.top, height: box.height };
      });
      return computeVerticalInsertIndex(clientY, rects);
    },
    [getSubGroupItems],
  );

  useLabelDropZone({
    id: terminalDropZoneId,
    kind: 'terminal-task-list',
    priority: 30,
    elementRef: railAsideRef,
    disabled: !shown,
    accepts: (payload) => payload.terminalTask?.paneKey === paneKey,
    onDrop: (payload, point) => {
      const info = payload.terminalTask;
      if (!info || info.paneKey !== paneKey) return false;
      const items = getSubGroupItems(info.groupKey);
      const fromIndex = items.findIndex((item) => item.taskId === info.taskId);
      const insertIndex = resolveSubGroupInsertIndex(info.groupKey, point.y);
      if (fromIndex < 0 || isNoopTabReorder(fromIndex, insertIndex)) return true;

      const ids = items.map((item) => item.taskId);
      const [moved] = ids.splice(fromIndex, 1);
      if (!moved) return false;
      const adjustedIndex = insertIndex > fromIndex ? insertIndex - 1 : insertIndex;
      ids.splice(Math.max(0, Math.min(ids.length, adjustedIndex)), 0, moved);
      setCustomGroupOrder((prev) => ({
        ...prev,
        [info.groupKey]: ids,
      }));
      return true;
    },
  });

  const dragDropIndicator = useMemo<{
    readonly groupKey: TerminalDragSubGroup;
    readonly insertIndex: number;
  } | null>(() => {
    if (
      !activeTerminalDrag ||
      !activeLabelDrag ||
      activeLabelDrag.phase !== 'dragging' ||
      activeLabelDrag.hoveredZoneId !== terminalDropZoneId
    ) {
      return null;
    }
    const items = getSubGroupItems(activeTerminalDrag.groupKey);
    const fromIndex = items.findIndex((item) => item.taskId === activeTerminalDrag.taskId);
    const insertIndex = resolveSubGroupInsertIndex(
      activeTerminalDrag.groupKey,
      activeLabelDrag.pointer.y,
    );
    if (fromIndex < 0 || isNoopTabReorder(fromIndex, insertIndex)) {
      return null;
    }
    return {
      groupKey: activeTerminalDrag.groupKey,
      insertIndex,
    };
  }, [
    activeLabelDrag,
    activeTerminalDrag,
    getSubGroupItems,
    resolveSubGroupInsertIndex,
    terminalDropZoneId,
  ]);

  const create = async () => {
    setCreating(true);
    setError('');
    try {
      const created = await useTerminalStore
        .getState()
        .createUserTerminal({ workspaceRoot: isHomeFallback ? '' : workspaceRoot, cols: 80, rows: 24 });
      useUiStore.getState().selectItemForSheet(paneIdx, created.taskId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.tab.createFailed'));
    } finally {
      setCreating(false);
    }
  };

  const stop = async (taskId: string, force: boolean): Promise<boolean> => {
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
      if (!result.ok) {
        setError(result.message || t('terminal.tab.stopFailed'));
        return false;
      }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('terminal.tab.stopFailed'));
      return false;
    }
  };

  const collapseSheetIfEmpty = () => {
    const remaining = selectMergedTasksForContext(
      useTerminalStore.getState(),
      sessionId,
      canonicalRoot,
    );
    if (remaining.length === 0) {
      const ui = useUiStore.getState();
      if (ui.panes[paneIdx].sheetOpen && !inlineDetail) {
        ui.collapsePaneSheet(paneIdx);
      }
    }
  };

  const handleDeleteHistory = async (
    taskId: string,
    options?: { readonly silentIfUnsupported?: boolean; readonly retryOnStillActive?: boolean },
  ): Promise<boolean> => {
    setError('');
    const attempt = async () => {
      await useTerminalStore.getState().deleteTaskHistory(taskId);
    };
    try {
      await attempt();
      collapseSheetIfEmpty();
      return true;
    } catch (cause) {
      if (options?.retryOnStillActive && isStillActiveDeleteError(cause)) {
        await new Promise((resolve) => setTimeout(resolve, 220));
        try {
          await attempt();
          collapseSheetIfEmpty();
          return true;
        } catch (retryCause) {
          cause = retryCause;
        }
      }
      if (options?.silentIfUnsupported && isUnsupportedDeleteError(cause)) {
        return false;
      }
      const detail = cause instanceof Error ? presentError(cause).message : '';
      useUiStore
        .getState()
        .pushToast(
          detail ? `${t('terminal.tab.deleteFailed')}: ${detail}` : t('terminal.tab.deleteFailed'),
          'error',
        );
      return false;
    }
  };

  /** 用户终端直接关闭（停止后立即移除，不留僵尸退出行）；AI/历史项停止并移除或直接移除记录。 */
  const handleCloseOrRemoveTask = async (task: BackgroundTaskSummary__Output) => {
    const taskCaps = resolveTaskCapabilities(task, sessionWritable);
    const active = isTaskStatusActive(task.status);
    if (active ? !canAttach : !connected) return;
    const isAutomation = Boolean(task.scheduleMeta?.automationId?.trim());

    if (active && taskCaps.canStopDirectly) {
      const killed = await stop(task.taskId, false);
      if (killed && !isAutomation) {
        await handleDeleteHistory(task.taskId, {
          silentIfUnsupported: true,
          retryOnStillActive: true,
        });
      }
      return;
    }

    if (active && taskCaps.canRequestAgentStop) {
      useTerminalStore.getState().setActiveTask(task.taskId);
      useUiStore.getState().selectItemForSheet(paneIdx, task.taskId);
      setAskStopTarget({ taskId: task.taskId, origin: 'toolbar' });
      return;
    }

    if (isTaskStatusTerminal(task.status) && !isAutomation) {
      await handleDeleteHistory(task.taskId);
    }
  };

  const resolveAutomationPaused = useCallback(
    (task: BackgroundTaskSummary__Output): boolean => {
      const automationId = task.scheduleMeta?.automationId?.trim();
      if (automationId) {
        const lockedNodeId = resolveTerminalActionNodeId(
          task.sessionId || sessionId,
          activeProxyNodeKey,
        );
        const byNodeList = lockedNodeId
          ? useAutomationStore.getState().byNode[lockedNodeId]?.schedules
          : undefined;
        const linked =
          byNodeList?.find((item) => item.scheduleId === automationId) ??
          automationSchedules.find((item) => item.scheduleId === automationId);
        if (linked) return !linked.enabled;
      }
      const reason = (task.statusReason || '').trim().toLowerCase();
      return (
        reason === 'paused' ||
        reason === 'schedule_paused' ||
        task.status === 'TASK_STATUS_CANCELLED'
      );
    },
    [activeProxyNodeKey, automationSchedules, sessionId],
  );

  const handleToggleAutomationPause = async (task: BackgroundTaskSummary__Output) => {
    const automationId = task.scheduleMeta?.automationId?.trim();
    if (!automationId || automationBusyId === task.taskId) return;
    const targetSessionId = task.sessionId || sessionId;
    const lockedNodeId = resolveTerminalActionNodeId(targetSessionId, activeProxyNodeKey);
    setAutomationBusyId(task.taskId);
    try {
      const autoState = useAutomationStore.getState();
      let schedule: AutomationScheduleDto | undefined =
        (lockedNodeId
          ? autoState.byNode[lockedNodeId]?.schedules.find(
              (item) => item.scheduleId === automationId,
            )
          : undefined) ?? autoState.schedules.find((item) => item.scheduleId === automationId);
      if (!schedule) {
        const rootClient = getVerdorClient();
        const scopedClient: VerdorClient =
          lockedNodeId && typeof rootClient.forNode === 'function'
            ? (rootClient.forNode(lockedNodeId) as VerdorClient)
            : rootClient;
        const api =
          typeof scopedClient.getAutomation === 'function'
            ? scopedClient
            : scopedClient.automation;
        if (api && typeof api.getAutomation === 'function') {
          const raw = await api.getAutomation(automationId);
          if (raw) {
            schedule = normalizeAutomationSchedule(raw);
            if (schedule.scheduleId) {
              useAutomationStore.getState().upsertSchedule(schedule, lockedNodeId);
            }
          }
        }
      }
      if (!schedule) {
        throw new Error(t('terminal.schedule.automationActionFailed'));
      }
      await useAutomationStore.getState().toggleEnabled(schedule, !schedule.enabled, lockedNodeId);
      if (targetSessionId) {
        await useTerminalStore.getState().refreshSessionTasks(targetSessionId, lockedNodeId);
      }
      await useTerminalStore.getState().loadTaskHistory(task.taskId, {
        force: true,
        ...(lockedNodeId ? { nodeId: lockedNodeId } : {}),
      });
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
      setAutomationBusyId(null);
    }
  };

  const handleConfirmAskAgentStop = async (targetTask: BackgroundTaskSummary__Output) => {
    if (requestingAgentStop) return;
    const targetSessionId = targetTask.sessionId || sessionId;
    if (!targetSessionId) return;

    const isSchedule = inferTaskCategory(targetTask) === 'TASK_CATEGORY_SCHEDULE_OR_TIMER';
    const title = targetTask.title || targetTask.command || t('terminal.tab.defaultTitle');
    const ref = targetTask.externalTaskId || targetTask.taskId;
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

      setAskStopTarget(null);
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

  const collapseSheet = () => {
    useUiStore.getState().collapsePaneSheet(paneIdx);
  };

  const selectSessionInList = (taskId: string) => {
    startTransition(() => {
      useTerminalStore.getState().setActiveTask(taskId);
      useUiStore.getState().selectItemForSheet(paneIdx, taskId);
    });
  };

  const openPortInBrowser = (url: string) => {
    useBrowserStore.getState().openUrlInRightBrowser(url, paneKey, { openSheet: true });
  };

  const clearSelectedViewport = () => {
    if (!selectedId || !isSelectedAnsiStream) return;
    viewportHandles.current.get(selectedId)?.clear();
  };

  const quoteTaskOutput = (targetTask: BackgroundTaskSummary__Output | undefined) => {
    if (!targetTask) return;
    const isAnsi = inferTaskLogFormat(targetTask) === 'TASK_LOG_FORMAT_ANSI_STREAM';
    const title = targetTask.title || targetTask.command || t('terminal.tab.defaultTitle');
    if (isAnsi) {
      const sample = viewportHandles.current.get(targetTask.taskId)?.readTailLines(40);
      if (!sample?.text) {
        useUiStore.getState().pushToast(t('terminal.tab.noOutputToQuote'), 'info');
        return;
      }
      const lineCount = sample.text.split('\n').length;
      const endLine = Math.max(1, sample.totalLines);
      const startLine = Math.max(1, endLine - lineCount + 1);
      useWorkspaceStore.getState().enqueueComposerQuote({
        filePath: `terminal://${targetTask.taskId}`,
        startLine,
        endLine,
        snippet: sample.text,
        label: t('terminal.tab.quoteLabel', { title }),
        kind: 'code',
      });
      useUiStore.getState().pushToast(t('terminal.tab.quotedToast'), 'info');
      return;
    }

    const summary = [
      title,
      targetTask.scheduleMeta?.expression
        ? `${t('terminal.schedule.ruleLabel')}: ${targetTask.scheduleMeta.expression}`
        : '',
      targetTask.scheduleMeta?.promptSummary || targetTask.command || '',
    ]
      .filter(Boolean)
      .join('\n');
    useWorkspaceStore.getState().enqueueComposerQuote({
      filePath: `schedule://${targetTask.taskId}`,
      startLine: 1,
      endLine: Math.max(1, summary.split('\n').length),
      snippet: summary,
      label: t('terminal.tab.quoteLabel', { title }),
      kind: 'code',
    });
    useUiStore.getState().pushToast(t('terminal.tab.quotedToast'), 'info');
  };

  const handleRowPointerDown = (
    event: React.PointerEvent<HTMLElement>,
    task: BackgroundTaskSummary__Output,
    subGroup: TerminalDragSubGroup,
  ) => {
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        '[data-slot="terminal-row-actions-reveal"], [data-slot="terminal-row-port-chip"]',
      )
    ) {
      return;
    }
    const category = inferTaskCategory(task);
    const isSchedule = inferTaskLogFormat(task) === 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE';
    const title = task.title || task.command || t('terminal.tab.defaultTitle');
    const portInfo = portByTaskId.get(task.taskId);
    const tail = isSchedule
      ? null
      : (viewportHandles.current.get(task.taskId)?.readTailLines(24) ??
        extractHistoryTailSnippet(useTerminalStore.getState().historyByTaskId[task.taskId], 24));
    const snippet = isSchedule
      ? [
          title,
          task.scheduleMeta?.expression
            ? `${t('terminal.schedule.ruleLabel')}: ${task.scheduleMeta.expression}`
            : '',
          task.scheduleMeta?.promptSummary || task.command || '',
        ]
          .filter(Boolean)
          .join('\n')
      : (tail?.text ?? '');
    startPendingLabelDrag(event, {
      ...buildTerminalTaskLabelDragDescriptor({
        sourceId: `terminal-task:${paneIdx}:${task.taskId}`,
        paneKey,
        taskId: task.taskId,
        groupKey: subGroup,
        title,
        leadingIcon: resolveCategoryIconKey(task, category),
        refSuffix: portInfo ? `:${portInfo.port}` : undefined,
        snippet,
        totalLines: tail?.totalLines,
        isSchedule,
        quotedToast: t('terminal.tab.quotedToast'),
        compactRail: isCompactRail,
      }),
      onActivate: () => {
        listHoverPlate.hide();
      },
    });
  };

  const selectedIsUserPty = selectedCategory === 'TASK_CATEGORY_USER_PTY';
  const selectedAutomationId = selected?.scheduleMeta?.automationId?.trim() || '';
  const selectedAutomationPaused = selected ? resolveAutomationPaused(selected) : false;
  const selectedPort = selected ? portByTaskId.get(selected.taskId) : undefined;
  const canAskAgentStopSelected = Boolean(
    selected && selectedCapabilities.canRequestAgentStop && isSelectedActive,
  );
  const isAskStopOpenForSelected = Boolean(
    selected && askStopTarget?.taskId === selected.taskId && askStopTarget.origin === 'toolbar',
  );

  const renderAskAgentStopPopover = (
    targetTask: BackgroundTaskSummary__Output,
    origin: 'toolbar' | 'list',
    triggerIcon: React.ReactNode,
    triggerSlot: string,
    triggerClassName: string,
  ) => {
    const isSched = inferTaskCategory(targetTask) === 'TASK_CATEGORY_SCHEDULE_OR_TIMER';
    const sourceLabel = resolveTaskSourceLabel(targetTask, sessionAgentLabel, t);
    const buttonLabel = isSched
      ? t('terminal.tab.askAgentCancel')
      : t('terminal.tab.askAgentStop');
    const confirmTitle = isSched
      ? t('terminal.tab.askAgentCancelConfirmTitle', { agent: sourceLabel })
      : t('terminal.tab.askAgentStopConfirmTitle', { agent: sourceLabel });
    const confirmDesc = isSched
      ? t('terminal.tab.askAgentCancelConfirmDesc', { agent: sourceLabel })
      : t('terminal.tab.askAgentStopConfirmDesc', { agent: sourceLabel });
    const isOpen =
      askStopTarget?.taskId === targetTask.taskId && askStopTarget.origin === origin;

    return (
      <Popover
        open={isOpen}
        onOpenChange={(nextOpen) =>
          setAskStopTarget(nextOpen ? { taskId: targetTask.taskId, origin } : null)
        }
      >
        <PopoverTrigger
          type="button"
          data-slot={triggerSlot}
          aria-label={buttonLabel}
          title={buttonLabel}
          disabled={!connected || requestingAgentStop}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          className={triggerClassName}
        >
          {triggerIcon}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          data-slot="terminal-ask-agent-stop-confirm"
          className="popover-glass w-[272px] space-y-2.5 p-3 select-none"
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
              onClick={() => setAskStopTarget(null)}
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
              onClick={() => void handleConfirmAskAgentStop(targetTask)}
              className="h-7 px-2.5 text-xs"
            >
              {t('terminal.tab.askAgentStopConfirmBtn')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    );
  };

  const renderTaskRow = (
    task: BackgroundTaskSummary__Output,
    subGroup: TerminalDragSubGroup,
    idx: number,
    groupLength: number,
  ) => {
    const isSelected = task.taskId === selectedId;
    const category = inferTaskCategory(task);
    const isUserPty = category === 'TASK_CATEGORY_USER_PTY';
    const taskCaps = resolveTaskCapabilities(task, sessionWritable);
    const taskIsActive = isTaskStatusActive(task.status);
    const taskIsTerminal = isTaskStatusTerminal(task.status);
    const taskIsReadOnly = !taskCaps.canWriteInput && !taskCaps.canResizeViewport;
    const showReadOnlyLock = taskIsReadOnly || category === 'TASK_CATEGORY_AGENT_PTY';
    const automationId = task.scheduleMeta?.automationId?.trim() || '';
    const isAutomationPaused = automationId ? resolveAutomationPaused(task) : false;
    const portInfo = portByTaskId.get(task.taskId);
    const taskTitle = task.title || task.command || t('terminal.tab.defaultTitle');
    const statusLabel = formatTaskStatusLabel(task, t);
    const tooltip = `${taskTitle}${task.command && task.command !== taskTitle ? `\n${task.command}` : ''}\n${statusLabel}`;
    const isDraggingRow = activeTerminalDrag?.taskId === task.taskId;

    const showTopDrop =
      dragDropIndicator?.groupKey === subGroup && dragDropIndicator.insertIndex === idx;
    const showBottomDrop =
      idx === groupLength - 1 &&
      dragDropIndicator?.groupKey === subGroup &&
      dragDropIndicator.insertIndex === groupLength;

    const showRowActions =
      isUserPty ||
      Boolean(automationId) ||
      (taskCaps.canStopDirectly && taskIsActive) ||
      (taskCaps.canRequestAgentStop && taskIsActive) ||
      (taskIsTerminal && !automationId);

    if (isCompactRail) {
      return (
        <div key={task.taskId} className="relative">
          {showTopDrop && dragDropIndicator ? (
            <TerminalTaskDropIndicator index={dragDropIndicator.insertIndex} edge="top" compact />
          ) : null}
          <button
            type="button"
            role="listitem"
            data-slot="right-terminal-session-item"
            data-task-id={task.taskId}
            data-drag-group={subGroup}
            data-active={isSelected && showTerminalView ? 'true' : 'false'}
            data-label-draggable="true"
            data-label-dragging-source={isDraggingRow ? 'true' : undefined}
            aria-label={taskTitle}
            title={tooltip}
            onPointerDown={(event) => handleRowPointerDown(event, task, subGroup)}
            onClick={(event) => {
              if (shouldSuppressLabelDragClick()) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              selectSessionInList(task.taskId);
            }}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                void handleCloseOrRemoveTask(task);
              }
            }}
            onMouseEnter={(event) => {
              if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
            }}
            onFocus={(event) => {
              if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
            }}
            className={cn(
              'relative z-[1] flex size-[34px] shrink-0 items-center justify-center rounded-lg tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isSelected
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground',
              isDraggingRow && 'opacity-45',
            )}
          >
            <span className="relative flex size-[18px] items-center justify-center">
              {renderCategoryIcon(task, category, 'size-4')}
              <span
                aria-hidden="true"
                className={cn(
                  'absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-[1.5px]',
                  isSelected ? 'ring-accent' : 'ring-card',
                  isAutomationPaused ? 'bg-[var(--verdor-amber)]' : resolveTaskStatusDotClass(task),
                )}
              />
            </span>
          </button>
          {showBottomDrop && dragDropIndicator ? (
            <TerminalTaskDropIndicator
              index={dragDropIndicator.insertIndex}
              edge="bottom"
              compact
            />
          ) : null}
        </div>
      );
    }

    return (
      <div key={task.taskId} className="relative">
        {showTopDrop && dragDropIndicator ? (
          <TerminalTaskDropIndicator index={dragDropIndicator.insertIndex} edge="top" />
        ) : null}
        <div
          role="listitem"
          data-slot="right-terminal-session-item"
          data-task-id={task.taskId}
          data-drag-group={subGroup}
          data-active={isSelected && showTerminalView ? 'true' : 'false'}
          data-label-draggable="true"
          data-label-dragging-source={isDraggingRow ? 'true' : undefined}
          tabIndex={0}
          title={tooltip}
          onPointerDown={(event) => handleRowPointerDown(event, task, subGroup)}
          onClick={(event) => {
            if (shouldSuppressLabelDragClick()) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            selectSessionInList(task.taskId);
          }}
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (event.button === 1) {
              event.preventDefault();
              void handleCloseOrRemoveTask(task);
            }
          }}
          onMouseEnter={(event) => {
            if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
          }}
          onFocus={(event) => {
            if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              selectSessionInList(task.taskId);
            }
          }}
          className={cn(
            'group relative z-[1] flex h-[34px] items-center rounded-md px-2 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            isSelected && showTerminalView
              ? 'bg-accent text-foreground font-medium'
              : isSelected
                ? 'bg-accent/65 text-foreground'
                : 'text-foreground/90 hover:text-foreground',
            isDraggingRow && 'opacity-45',
          )}
        >
          {/* 图标槽 + 右下角 6px 语义状态微点 */}
          <span className="relative mr-2 flex size-4 shrink-0 items-center justify-center text-muted-foreground group-hover:text-foreground">
            {renderCategoryIcon(task, category, 'size-3.5')}
            <span
              aria-hidden="true"
              className={cn(
                'absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-[1.5px]',
                isSelected ? 'ring-accent' : 'ring-card',
                isAutomationPaused ? 'bg-[var(--verdor-amber)]' : resolveTaskStatusDotClass(task),
              )}
            />
          </span>

          {/* 单行截断标题 */}
          <span className="min-w-0 flex-1 truncate text-[12.5px] leading-none">{taskTitle}</span>

          {/* 行尾低噪微元（端口 / 锁标）+ Diff 同款 0fr->1fr 滑入动作槽（平时零死空白） */}
          <div className="flex shrink-0 items-center">
            {portInfo ? (
              <button
                type="button"
                data-slot="terminal-row-port-chip"
                title={t('terminal.tab.openPortTitle', { url: portInfo.url })}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  openPortInBrowser(portInfo.url);
                }}
                className="ml-1.5 inline-flex h-[18px] shrink-0 items-center rounded-sm bg-emphasis/12 px-1 font-mono text-[10px] font-medium leading-none text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
              >
                :{portInfo.port}
              </button>
            ) : null}

            {showReadOnlyLock ? (
              <span
                className="ml-1.5 inline-flex shrink-0 items-center text-muted-foreground/75"
                title={
                  taskIsReadOnly
                    ? t('terminal.tab.readOnlyBadge')
                    : t('terminal.tab.readOnlyFollowAria')
                }
              >
                <Lock
                  className="size-[11px]"
                  strokeWidth={1.75}
                  aria-label={
                    taskIsReadOnly
                      ? t('terminal.tab.readOnlyBadge')
                      : t('terminal.tab.readOnlyFollowAria')
                  }
                />
              </span>
            ) : null}

            {showRowActions ? (
              <div
                data-slot="terminal-row-actions-reveal"
                className={cn(
                  rowActionsRevealOuter,
                  askStopTarget?.taskId === task.taskId &&
                    askStopTarget.origin === 'list' &&
                    'grid-cols-[1fr] opacity-100 pointer-events-auto',
                )}
              >
                <div
                  className={cn(
                    rowActionsRevealInner,
                    askStopTarget?.taskId === task.taskId &&
                      askStopTarget.origin === 'list' &&
                      'translate-x-0',
                  )}
                >
                  {isUserPty ? (
                    /* 用户终端：直接 × 关闭，无停止方块与垃圾桶图标 */
                    <button
                      type="button"
                      data-slot="terminal-list-close"
                      disabled={taskIsActive ? !canAttach : !connected}
                      aria-label={t('terminal.tab.closeTerminalAria', { title: taskTitle })}
                      title={t('terminal.tab.closeTerminal')}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleCloseOrRemoveTask(task);
                      }}
                      className={rowActionButton}
                    >
                      <X className="size-3" strokeWidth={1.85} aria-hidden="true" />
                    </button>
                  ) : (
                    <>
                      {/* AI / 调度：活跃态支持 Pause/Play 暂停恢复 */}
                      {automationId ? (
                        <button
                          type="button"
                          data-slot="terminal-list-pause"
                          disabled={!connected || automationBusyId === task.taskId}
                          aria-label={
                            isAutomationPaused
                              ? t('terminal.schedule.resumeAutomation')
                              : t('terminal.schedule.pauseAutomation')
                          }
                          title={
                            isAutomationPaused
                              ? t('terminal.schedule.resumeAutomation')
                              : t('terminal.schedule.pauseAutomation')
                          }
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleToggleAutomationPause(task);
                          }}
                          className={cn(
                            rowActionButton,
                            isAutomationPaused && 'text-[var(--verdor-amber)]',
                          )}
                        >
                          {isAutomationPaused ? (
                            <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          ) : (
                            <Pause className="size-3" strokeWidth={1.8} aria-hidden="true" />
                          )}
                        </button>
                      ) : taskCaps.canStopDirectly && taskIsActive ? (
                        <button
                          type="button"
                          data-slot="terminal-list-stop"
                          disabled={!canAttach}
                          aria-label={t('terminal.tab.stopTask', { title: taskTitle })}
                          title={t('terminal.tab.stopTask', { title: taskTitle })}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            void stop(task.taskId, false);
                          }}
                          className={rowActionButton}
                        >
                          <Pause className="size-3" strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      ) : taskCaps.canRequestAgentStop && taskIsActive ? (
                        renderAskAgentStopPopover(
                          task,
                          'list',
                          <Pause className="size-3" strokeWidth={1.8} aria-hidden="true" />,
                          'terminal-list-ask-stop',
                          rowActionButton,
                        )
                      ) : null}

                      {/* AI / 调度：× 移除（终态直接删除，活跃直停项停止并移除，零垃圾桶图标） */}
                      {(!automationId && (taskIsTerminal || taskCaps.canStopDirectly)) ? (
                        <button
                          type="button"
                          data-slot={
                            taskIsTerminal ? 'terminal-delete-history' : 'terminal-list-remove'
                          }
                          disabled={taskIsActive ? !canAttach : !connected}
                          aria-label={t('terminal.tab.deleteRecordAria', { title: taskTitle })}
                          title={
                            taskIsActive
                              ? t('terminal.tab.stopAndRemove')
                              : t('terminal.tab.removeRecord')
                          }
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleCloseOrRemoveTask(task);
                          }}
                          className={rowActionButton}
                        >
                          <X className="size-3" strokeWidth={1.85} aria-hidden="true" />
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
        {showBottomDrop && dragDropIndicator ? (
          <TerminalTaskDropIndicator index={dragDropIndicator.insertIndex} edge="bottom" />
        ) : null}
      </div>
    );
  };

  return (
    <section
      aria-label={t('terminal.tab.defaultTitle')}
      data-slot={showTerminalView ? 'right-terminal-sheet-wrap' : 'right-terminal-list-view'}
      data-sheet-open={isOverlaySheet ? 'true' : 'false'}
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      data-rail-compact={isCompactRail ? 'true' : 'false'}
      className="h-full min-h-0 min-w-0 flex-1 flex-row overflow-hidden select-none"
      style={{ display: shown ? 'flex' : 'none' }}
    >
      {/* 左侧全高主视口：合上态以 CSS hidden 离屏保活，确保 XtermViewport 实例零卸载与零丢缓冲 */}
      <div
        data-slot="right-terminal-sheet"
        className={cn(
          '@container min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
          showTerminalView ? 'flex' : 'hidden',
        )}
      >
        {/* 唯一 40px 单行融合顶栏（全套 24×24px / 14px 轻图标） */}
        <header
          data-slot="right-terminal-sheet-toolbar"
          className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {selected && selectedCategory ? (
              <span className="flex size-[18px] shrink-0 items-center justify-center text-muted-foreground">
                {renderCategoryIcon(selected, selectedCategory, 'size-3.5')}
              </span>
            ) : (
              <SquareTerminal
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <span
              className="max-w-[220px] shrink-0 truncate text-[12.5px] font-medium text-foreground"
              title={selected?.title || selected?.command || t('terminal.tab.defaultTitle')}
            >
              {selected?.title || selected?.command || t('terminal.tab.defaultTitle')}
            </span>
            {selected?.command && selected.command !== selected.title ? (
              <span
                className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground/80 @[520px]:inline"
                title={selected.command}
              >
                {selected.command}
              </span>
            ) : null}
            {selected ? (
              <StatusMicroBadge
                tone={
                  selectedAutomationId && selectedAutomationPaused
                    ? 'amber'
                    : resolveTaskStatusTone(selected)
                }
              >
                {selectedAutomationId && selectedAutomationPaused
                  ? t('board.terminals.reasonPaused')
                  : formatTaskStatusLabel(selected, t)}
              </StatusMicroBadge>
            ) : null}
            {isSelectedReadOnly ? (
              <span
                data-slot="terminal-toolbar-readonly"
                title={t('terminal.tab.readOnlyBanner', { agent: selectedSourceLabel })}
                className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground/80"
              >
                <Lock
                  className="size-3 shrink-0"
                  strokeWidth={1.75}
                  aria-label={t('terminal.tab.readOnlyBadge')}
                />
                {selectedSourceLabel ? (
                  <span className="hidden @[440px]:inline">{selectedSourceLabel}</span>
                ) : null}
              </span>
            ) : null}
            {selectedPort ? (
              <button
                type="button"
                data-slot="terminal-toolbar-port-chip"
                title={t('terminal.tab.openPortTitle', { url: selectedPort.url })}
                onClick={() => openPortInBrowser(selectedPort.url)}
                className="inline-flex h-5 shrink-0 items-center gap-1 rounded-sm bg-emphasis/12 px-1.5 font-mono text-[10.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
              >
                <Globe className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>:{selectedPort.port}</span>
              </button>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {isSelectedAnsiStream ? (
              <>
                <button
                  type="button"
                  data-slot="right-terminal-search-btn"
                  aria-label={t('terminal.tab.find')}
                  title={t('terminal.tab.findShortcut')}
                  aria-pressed={searchOpen}
                  disabled={!selectedId}
                  onClick={() =>
                    selectedId && useTerminalStore.getState().setSearchOpen(selectedId, !searchOpen)
                  }
                  className={cn(
                    toolbarIconButton,
                    searchOpen && 'bg-emphasis/15 text-emphasis hover:bg-emphasis/20 hover:text-emphasis',
                  )}
                >
                  <Search className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-slot="right-terminal-scroll-toggle"
                  aria-label={paused ? t('terminal.tab.resumeFollow') : t('terminal.tab.pauseScroll')}
                  title={paused ? t('terminal.tab.resumeFollow') : t('terminal.tab.pauseScroll')}
                  aria-pressed={paused}
                  disabled={!selectedId}
                  onClick={() =>
                    selectedId && useTerminalStore.getState().toggleScrollPaused(selectedId)
                  }
                  className={cn(
                    toolbarIconButton,
                    paused && 'bg-emphasis/15 text-emphasis hover:bg-emphasis/20 hover:text-emphasis',
                  )}
                >
                  <ArrowDownToLine className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-slot="right-terminal-clear"
                  aria-label={t('terminal.tab.clearScreen')}
                  title={t('terminal.tab.clearScreen')}
                  disabled={!selectedId}
                  onClick={clearSelectedViewport}
                  className={toolbarIconButton}
                >
                  <Eraser className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-slot="right-terminal-quote"
                  aria-label={t('terminal.tab.quoteLog')}
                  title={t('terminal.tab.quoteLogTitle')}
                  disabled={!selectedId}
                  onClick={() => quoteTaskOutput(selected)}
                  className={toolbarIconButton}
                >
                  <MessageSquareQuote className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </>
            ) : selected ? (
              <button
                type="button"
                data-slot="right-terminal-quote"
                aria-label={t('terminal.tab.quoteLog')}
                title={t('terminal.tab.quoteLogTitle')}
                onClick={() => quoteTaskOutput(selected)}
                className={toolbarIconButton}
              >
                <MessageSquareQuote className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {selected ? (
              <>
                <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-border" />
                {selectedIsUserPty ? (
                  <>
                    <button
                      type="button"
                      data-slot="terminal-toolbar-close"
                      aria-label={t('terminal.tab.closeTerminal')}
                      title={t('terminal.tab.closeTerminal')}
                      disabled={isSelectedActive ? !canAttach : !connected}
                      onClick={() => void handleCloseOrRemoveTask(selected)}
                      className={cn(
                        toolbarIconButton,
                        'hover:bg-destructive/12 hover:text-destructive',
                      )}
                    >
                      <X className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                    </button>
                    {selectedCapabilities.canStopDirectly &&
                    isSelectedActive &&
                    selectedId &&
                    forceAvailable.has(selectedId) ? (
                      <button
                        type="button"
                        data-slot="terminal-toolbar-force-kill"
                        disabled={!canAttach}
                        onClick={() => void stop(selectedId, true)}
                        className="inline-flex h-[22px] shrink-0 items-center rounded-md bg-destructive/15 px-2 text-[11px] font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive hover:text-white disabled:opacity-40"
                      >
                        {t('terminal.tab.forceKill')}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <>
                    {selectedAutomationId ? (
                      <button
                        type="button"
                        data-slot="terminal-toolbar-pause"
                        aria-label={
                          selectedAutomationPaused
                            ? t('terminal.schedule.resumeAutomation')
                            : t('terminal.schedule.pauseAutomation')
                        }
                        title={
                          selectedAutomationPaused
                            ? t('terminal.schedule.resumeAutomation')
                            : t('terminal.schedule.pauseAutomation')
                        }
                        disabled={!connected || automationBusyId === selected.taskId}
                        onClick={() => void handleToggleAutomationPause(selected)}
                        className={cn(
                          toolbarIconButton,
                          selectedAutomationPaused && 'bg-[var(--verdor-amber)]/15 text-[var(--verdor-amber)]',
                        )}
                      >
                        {selectedAutomationPaused ? (
                          <Play className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                        ) : (
                          <Pause className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        )}
                      </button>
                    ) : selectedCapabilities.canStopDirectly && isSelectedActive ? (
                      <button
                        type="button"
                        data-slot="terminal-toolbar-stop"
                        aria-label={t('terminal.tab.stopProcess')}
                        title={t('terminal.tab.stopProcess')}
                        disabled={!canAttach}
                        onClick={() => selectedId && void stop(selectedId, false)}
                        className={toolbarIconButton}
                      >
                        <Pause className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    ) : canAskAgentStopSelected ? (
                      renderAskAgentStopPopover(
                        selected,
                        'toolbar',
                        <Pause className="size-3.5" strokeWidth={1.75} aria-hidden="true" />,
                        'terminal-ask-agent-stop',
                        cn(
                          toolbarIconButton,
                          isAskStopOpenForSelected && 'bg-emphasis/15 text-emphasis',
                        ),
                      )
                    ) : null}

                    {selectedCapabilities.canStopDirectly &&
                    isSelectedActive &&
                    selectedId &&
                    forceAvailable.has(selectedId) ? (
                      <button
                        type="button"
                        data-slot="terminal-toolbar-force-kill"
                        disabled={!canAttach}
                        onClick={() => void stop(selectedId, true)}
                        className="inline-flex h-[22px] shrink-0 items-center rounded-md bg-destructive/15 px-2 text-[11px] font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive hover:text-white disabled:opacity-40"
                      >
                        {t('terminal.tab.forceKill')}
                      </button>
                    ) : null}

                    {!selectedAutomationId &&
                    (isTaskStatusTerminal(selected.status) ||
                      selectedCapabilities.canStopDirectly) ? (
                      <button
                        type="button"
                        data-slot="terminal-toolbar-remove"
                        aria-label={
                          isSelectedActive
                            ? t('terminal.tab.stopAndRemove')
                            : t('terminal.tab.removeRecord')
                        }
                        title={
                          isSelectedActive
                            ? t('terminal.tab.stopAndRemove')
                            : t('terminal.tab.removeRecord')
                        }
                        disabled={isSelectedActive ? !canAttach : !connected}
                        onClick={() => void handleCloseOrRemoveTask(selected)}
                        className={cn(
                          toolbarIconButton,
                          'hover:bg-destructive/12 hover:text-destructive',
                        )}
                      >
                        <X className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    ) : null}
                  </>
                )}
              </>
            ) : null}
          </div>
        </header>

        {error ? (
          <p
            role="alert"
            className="shrink-0 border-b border-border bg-destructive/10 px-3 py-1.5 text-[11.5px] text-destructive"
          >
            <ErrorMessage error={error} action={t('terminal.tab.operationFailed')} />
          </p>
        ) : null}

        {/* 全出血零内边框视口承载区 */}
        <div className="relative min-h-0 flex-1 overflow-hidden select-text">
          {!tasks.length ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center text-xs text-muted-foreground select-none">
              <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <SquareTerminal className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <p>
                {isHomeFallback
                  ? t('terminal.tab.emptyHomeHint')
                  : workspaceRoot
                    ? t('terminal.tab.emptyWithRoot')
                    : t('terminal.tab.emptyNoRoot')}
              </p>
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
            const isDuplicateInSecondaryPane =
              paneIdx === 1 &&
              Boolean(effectivePrimaryPaneTaskId) &&
              effectivePrimaryPaneTaskId === task.taskId;
            return (
              <XtermViewport
                key={task.taskId}
                task={task}
                canAttach={canAttach}
                allowRemoteResize={!isDuplicateInSecondaryPane}
                capabilities={taskCaps}
                sourceLabel={taskSource}
                sessionWritable={sessionWritable}
                visible={shown && showTerminalView && isSelectedAnsiStream && task.taskId === selectedId}
                proxyStale={staleProxyTaskIds.has(task.taskId)}
                onCreateTerminal={canAttach ? () => void create() : undefined}
                onDismissProxyStale={() =>
                  setStaleProxyTaskIds((current) => {
                    const next = new Set(current);
                    next.delete(task.taskId);
                    return next;
                  })
                }
                onQuoteOutput={() => quoteTaskOutput(task)}
                onRemoveRecord={
                  !task.scheduleMeta?.automationId?.trim()
                    ? () => void handleDeleteHistory(task.taskId)
                    : undefined
                }
                onMountHandle={handleMountViewport}
              />
            );
          })}
        </div>
      </div>

      {/* 右侧锚定垂直终端与任务列表轨（合上态全宽 340px · 展开态 260px ⇄ 50px 极简图标轨，1:1 对齐浏览器） */}
      <aside
        ref={railAsideRef}
        data-slot="right-terminal-list"
        data-rail-mode={isCompactRail ? 'compact' : showTerminalView ? 'full' : 'list'}
        aria-label={t('terminal.tab.sessionListAria')}
        className={cn(
          'flex min-h-0 flex-col bg-card/85 transition-[width] duration-150 ease-[var(--ease-panel)]',
          showTerminalView
            ? isCompactRail
              ? 'w-[50px] shrink-0 border-l border-border'
              : 'w-[260px] shrink-0 border-l border-border'
            : 'min-w-0 flex-1',
        )}
      >
        {/* 右栏 40px 顶栏：与浏览器 1:1 对齐（折叠图标轨 + >> 收起回列表） */}
        <div
          className={cn(
            'flex h-10 shrink-0 items-center border-b border-border',
            isCompactRail ? 'justify-center px-1.5' : 'justify-between gap-2 px-3 pr-2',
          )}
        >
          {isCompactRail ? (
            <button
              type="button"
              data-slot="right-terminal-rail-toggle"
              aria-label={t('terminal.tab.expandRail')}
              title={t('terminal.tab.expandRail')}
              onClick={() => setRailCompact(false)}
              className={toolbarIconButton}
            >
              <PanelRightOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-1.5">
                <SquareTerminal
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="truncate text-[12px] font-medium text-foreground">
                  {t('terminal.tab.defaultTitle')}
                </span>
                {isHomeFallback ? (
                  <StatusMicroBadge tone="muted">{t('terminal.tab.homeScopeBadge')}</StatusMicroBadge>
                ) : null}
                {tasks.length > 0 ? (
                  <StatusMicroBadge tone="muted" className="tabular-nums">
                    {tasks.length}
                  </StatusMicroBadge>
                ) : null}
              </div>

              {showTerminalView ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    data-slot="right-terminal-rail-toggle"
                    aria-label={t('terminal.tab.collapseRail')}
                    title={t('terminal.tab.collapseRail')}
                    onClick={() => setRailCompact(true)}
                    className={toolbarIconButton}
                  >
                    <PanelRightClose className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {isOverlaySheet ? (
                    <button
                      type="button"
                      data-slot="right-terminal-collapse-sheet"
                      aria-label={t('terminal.tab.collapseToCompact')}
                      title={t('terminal.tab.collapseToCompactTitle')}
                      onClick={collapseSheet}
                      className={toolbarIconButton}
                    >
                      <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* 多项目挂载切换器（欢迎态已选多仓或会话多挂载下支持原地切换目标终端根目录，design/0102） */}
        {!isCompactRail && mounts.length >= 2 ? (
          <MountRepoSwitcher
            mounts={mounts}
            activeMountId={activeMount?.mountId ?? null}
            onSelectMount={(mountId) => setActiveMountId(mountId)}
          />
        ) : null}

        {/* 未连接或纯 Web 轻提示（不占大屏视口行高，仅在列表区温和提示） */}
        {!isCompactRail && !canAttachPty ? (
          <p className="shrink-0 border-b border-border/60 bg-muted/35 px-3 py-1.5 text-[11px] text-muted-foreground">
            {t('terminal.tab.webNoInteractive')}
          </p>
        ) : !isCompactRail && !connected ? (
          <p className="shrink-0 border-b border-border/60 bg-muted/35 px-3 py-1.5 text-[11px] text-muted-foreground">
            {t('terminal.tab.connectRequired')}
          </p>
        ) : null}

        {/* 列表滚动体 + GPU 滑动高亮底板（useHoverPlate） */}
        <div
          className={cn(
            'verdor-floating-scrollbar min-h-0 flex-1 overflow-y-auto',
            isCompactRail ? 'px-[7px] py-2' : 'px-2 py-1.5',
          )}
        >
          {!tasks.length ? (
            isCompactRail ? (
              <div className="flex flex-col items-center">
                <button
                  type="button"
                  data-slot="right-terminal-new-btn"
                  aria-label={t('terminal.tab.newUserTerminal')}
                  title={t('terminal.tab.newUserTerminal')}
                  disabled={!canAttach || creating}
                  onClick={() => void create()}
                  className="flex size-[34px] items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="size-4" strokeWidth={1.85} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div
                data-slot="right-terminal-empty"
                className="mx-0.5 my-2 flex flex-col items-center gap-2.5 rounded-lg border border-dashed border-border/80 bg-background/50 px-4 py-6 text-center"
              >
                <span className="flex size-9 items-center justify-center rounded-md bg-accent/60 text-muted-foreground">
                  <SquareTerminal className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="space-y-1">
                  <div className="text-[12.5px] font-medium text-foreground">
                    {t('terminal.tab.emptyWithRoot')}
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {isHomeFallback
                      ? t('terminal.tab.emptyHomeHint')
                      : workspaceRoot
                        ? t('terminal.tab.emptyHintWithRoot')
                        : t('terminal.tab.emptyListNoRoot')}
                  </p>
                </div>
                <button
                  type="button"
                  data-slot="right-terminal-new-btn"
                  disabled={!canAttach || creating}
                  onClick={() => void create()}
                  className="mt-0.5 inline-flex h-[34px] w-full items-center justify-center gap-1.5 rounded-md bg-accent text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Plus className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                  <span>{t('terminal.tab.newUserTerminal')}</span>
                </button>
              </div>
            )
          ) : (
            <div
              ref={listHoverPlate.containerRef}
              onMouseLeave={listHoverPlate.hide}
              className={cn(
                'relative flex w-full flex-col',
                isCompactRail && 'items-center gap-1.5',
              )}
            >
              {/* GPU 合成层滑动底板（1:1 对齐 Sidebar & RightSideBrowserTab） */}
              <div
                ref={listHoverPlate.plateRef}
                aria-hidden="true"
                data-slot="terminal-list-hover-plate"
                className={cn(
                  'pointer-events-none absolute top-0 left-0 z-0 bg-accent/65 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out',
                  isCompactRail ? 'rounded-lg' : 'rounded-md',
                )}
              />

              {/* 组一：用户终端 + 正下方 Chrome 风格全宽 + 按钮（共享滑板） */}
              <div
                data-slot="right-terminal-list-group"
                data-group="user"
                className={cn('flex flex-col', isCompactRail ? 'items-center gap-1.5' : 'gap-0.5')}
              >
                {!isCompactRail ? (
                  <div className="flex items-center justify-between px-2 pt-0.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
                    <span>{t('terminal.tab.userTerminals')}</span>
                    <span className="tabular-nums">{userTasks.length}</span>
                  </div>
                ) : null}
                <div
                  role="list"
                  className={cn('flex flex-col', isCompactRail ? 'items-center gap-1.5' : 'gap-0.5')}
                >
                  {userTasks.map((task, idx) =>
                    renderTaskRow(task, 'user', idx, userTasks.length),
                  )}
                </div>
                <button
                  type="button"
                  data-slot="right-terminal-new-btn"
                  aria-label={t('terminal.tab.newUserTerminal')}
                  title={t('terminal.tab.newUserTerminal')}
                  disabled={!canAttach || !workspaceRoot || creating}
                  onClick={() => void create()}
                  onMouseEnter={(event) => {
                    if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
                  }}
                  onFocus={(event) => {
                    if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
                  }}
                  className={cn(
                    'relative z-[1] flex items-center justify-center text-muted-foreground tx-fast cursor-pointer hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40',
                    isCompactRail ? 'size-[34px] rounded-lg' : 'mt-0.5 h-[34px] w-full rounded-md',
                  )}
                >
                  <Plus className="size-4" strokeWidth={1.85} aria-hidden="true" />
                </button>
              </div>

              {/* 组二：智能体后台（活跃居前，已结束折叠收纳） */}
              {agentActiveTasks.length + agentHistoryTasks.length > 0 ? (
                <div
                  data-slot="right-terminal-list-group"
                  data-group="agent"
                  className={cn(
                    'flex flex-col',
                    isCompactRail
                      ? 'relative mt-1.5 items-center gap-1.5 pt-2 before:absolute before:top-0 before:left-1/2 before:h-px before:w-[18px] before:-translate-x-1/2 before:bg-border before:content-[""]'
                      : 'mt-3 gap-0.5',
                  )}
                >
                  {!isCompactRail ? (
                    <div className="flex items-center justify-between px-2 pt-0.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
                      <span>{t('terminal.tab.agentBackground')}</span>
                      <span className="tabular-nums">
                        {agentActiveTasks.length + agentHistoryTasks.length}
                      </span>
                    </div>
                  ) : null}

                  {agentActiveTasks.length > 0 ? (
                    <div
                      role="list"
                      className={cn(
                        'flex flex-col',
                        isCompactRail ? 'items-center gap-1.5' : 'gap-0.5',
                      )}
                    >
                      {agentActiveTasks.map((task, idx) =>
                        renderTaskRow(task, 'agent-active', idx, agentActiveTasks.length),
                      )}
                    </div>
                  ) : null}

                  {agentHistoryTasks.length > 0 ? (
                    <>
                      {!isCompactRail ? (
                        <button
                          type="button"
                          data-slot="right-terminal-history-toggle"
                          aria-expanded={historyExpanded}
                          onClick={() => setHistoryExpanded((prev) => !prev)}
                          onMouseEnter={(event) => {
                            if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
                          }}
                          onFocus={(event) => {
                            if (!activeTerminalDrag) listHoverPlate.moveTo(event.currentTarget);
                          }}
                          className="relative z-[1] mt-0.5 flex h-[26px] w-full items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground/80 tx-fast cursor-pointer hover:text-foreground"
                        >
                          <ChevronRight
                            className={cn(
                              'size-3 shrink-0 transition-transform duration-150 ease-[var(--ease-panel)]',
                              historyExpanded && 'rotate-90',
                            )}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span>
                            {t('terminal.tab.completedGroupCount', {
                              count: agentHistoryTasks.length,
                            })}
                          </span>
                        </button>
                      ) : null}
                      {historyExpanded || isCompactRail ? (
                        <div
                          role="list"
                          className={cn(
                            'flex flex-col',
                            isCompactRail ? 'items-center gap-1.5' : 'gap-0.5',
                          )}
                        >
                          {agentHistoryTasks.map((task, idx) =>
                            renderTaskRow(task, 'agent-history', idx, agentHistoryTasks.length),
                          )}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}

              {/* 组三：定时与调度（空组自动隐藏） */}
              {scheduleTasks.length > 0 ? (
                <div
                  data-slot="right-terminal-list-group"
                  data-group="schedule"
                  className={cn(
                    'flex flex-col',
                    isCompactRail
                      ? 'relative mt-1.5 items-center gap-1.5 pt-2 before:absolute before:top-0 before:left-1/2 before:h-px before:w-[18px] before:-translate-x-1/2 before:bg-border before:content-[""]'
                      : 'mt-3 gap-0.5',
                  )}
                >
                  {!isCompactRail ? (
                    <div className="flex items-center justify-between px-2 pt-0.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
                      <span>{t('terminal.tab.schedulesAndTimers')}</span>
                      <span className="tabular-nums">{scheduleTasks.length}</span>
                    </div>
                  ) : null}
                  <div
                    role="list"
                    className={cn(
                      'flex flex-col',
                      isCompactRail ? 'items-center gap-1.5' : 'gap-0.5',
                    )}
                  >
                    {scheduleTasks.map((task, idx) =>
                      renderTaskRow(task, 'schedule', idx, scheduleTasks.length),
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* 底部实时监听端口直跳区（对齐浏览器，仅识别到活跃端口且非 50px 图标轨时显现） */}
        {!isCompactRail && terminalOpenPorts.length > 0 ? (
          <div
            data-slot="right-terminal-open-ports"
            className="shrink-0 border-t border-border/70 px-2 py-2"
          >
            <div className="flex items-center justify-between px-1.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
              <span className="inline-flex items-center gap-1.5">
                <Globe className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('terminal.tab.localPortsTitle')}</span>
              </span>
              <span className="tabular-nums">{terminalOpenPorts.length}</span>
            </div>
            <div
              ref={portHoverPlate.containerRef}
              onMouseLeave={portHoverPlate.hide}
              className="relative flex flex-col gap-0.5"
            >
              <div
                ref={portHoverPlate.plateRef}
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 z-0 rounded-md bg-accent/65 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
              />
              {terminalOpenPorts.map((entry) => (
                <button
                  key={`${entry.taskId}:${entry.port}`}
                  type="button"
                  data-slot="right-terminal-port-row"
                  title={t('terminal.tab.openPortTitle', { url: entry.url })}
                  onClick={() => openPortInBrowser(entry.url)}
                  onMouseEnter={(event) => portHoverPlate.moveTo(event.currentTarget)}
                  onFocus={(event) => portHoverPlate.moveTo(event.currentTarget)}
                  className="relative z-[1] flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left tx-fast cursor-pointer hover:text-foreground"
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-primary"
                  />
                  <span className="shrink-0 font-mono text-[11.5px] font-medium text-foreground">
                    :{entry.port}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                    {entry.label}
                  </span>
                  <ArrowUpRight
                    className="size-3 shrink-0 text-muted-foreground/70"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* 50px 极简图标轨底栏 >> 收起回列表入口（1:1 对齐浏览器） */}
        {isCompactRail && isOverlaySheet ? (
          <div className="flex h-9 shrink-0 items-center justify-center border-t border-border/70">
            <button
              type="button"
              data-slot="right-terminal-collapse-sheet"
              aria-label={t('terminal.tab.collapseToCompact')}
              title={t('terminal.tab.collapseToCompactTitle')}
              onClick={collapseSheet}
              className={toolbarIconButton}
            >
              <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </aside>
    </section>
  );
}

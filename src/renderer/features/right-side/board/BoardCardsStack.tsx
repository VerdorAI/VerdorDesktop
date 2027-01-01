/**
 * `[Renderer]` 实况看板卡片聚合栈组件（内嵌态与外部悬浮态共享同一语义卡片集合与排序交互）。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0071`、`design/0078`、`design/0084`、`spec/0008`、
 * `spec/0020`、`plan/0107`、`incidents/0015` 与 `BUG 0100`；
 * - 采用细粒度 `useShallow` 与外部子代理结构等值去抖，彻底隔离 50fps 字符流输出造成的无效重渲染；
 * - 跨会话切换时采取「模块级差量演进」而非整栈隐退：保留模块外壳静止并原位触发交叉高斯模糊与卡高平滑过渡，
 *   退场模块冻结快照先锁槽滑出再平滑收缝，新增模块先占位撑开再自右缘错拍滑入，彻底杜绝空白跳动；
 * - 统一编排工作区、智能体、产物、终端与插件状态卡片的拖拽排序与宽屏 Bento 布局。
 */

import * as React from 'react';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hasArtifactsV1Capability, type ArtifactSummaryDto } from '@shared/types/artifact';
import type { BoardCardId } from '@shared/board-preferences';
import {
  resolveEffectiveSessionControlMode,
  type BackgroundTaskSummary__Output,
  type HarnessInfo__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { useNavigate } from '@tanstack/react-router';
import { Layers, Maximize2 } from 'lucide-react';
import { m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import type { ExternalSubagentState, SessionViewState } from '@/entities/timeline';
import { useActiveLabelDrag } from '@/components/label-drag';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import {
  selectLiveOverviewSnapshot,
  type LiveBoardStatusItem,
  type LiveDeliverableItem,
  type LiveOverviewSnapshot,
  type LiveTerminalItem,
} from '@/entities/live-overview';
import { buildProviderCatalog } from '@/features/composer/providerCatalog';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { ActionTooltip } from '@/components/ui/tooltip';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import {
  CHOREO_BOARD_DEFERRED_SOFT_SYNC_MS,
  CHOREO_STAGGER_BOARD_CARD_SEC,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  TRANSITION_INSTANT,
  computeStaggerDelaySec,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { AgentsCard } from './AgentsCard';
import { DeliverablesCard } from './DeliverablesCard';
import { useBoardModuleDiffChoreography } from './useBoardModuleDiffChoreography';
import { useBoardRepositories } from './useBoardRepositories';
import { useBoardSort } from './useBoardSort';
import { PluginStatusCard, isCompatibleBoardStatusDrag } from './PluginStatusCard';
import { ProjectContextCard } from './ProjectContextCard';
import { TerminalsCard } from './TerminalsCard';

// ==============================
// 私有常量、子代理去抖、引擎标签与跨会话指纹辅助
// ==============================

const EMPTY_SESSION_TASKS: readonly BackgroundTaskSummary__Output[] = [];
const CROSS_SESSION_HYDRATION_MORPH_WINDOW_MS = 1500;

type BoardModuleId = 'project' | BoardCardId;

const BOARD_MODULE_IDS: readonly BoardModuleId[] = [
  'project',
  'agents',
  'terminals',
  'status',
  'deliverables',
];

type BoardCardSnapshotPayload =
  | {
      readonly kind: 'agents';
      readonly sessionId: string;
      readonly agents: LiveOverviewSnapshot['agentsAndWatchers'];
      readonly activeSubagentId: string | null;
      readonly configOptions: SessionViewState['configOptions'];
    }
  | {
      readonly kind: 'terminals';
      readonly sessionId: string;
      readonly terminals: readonly LiveTerminalItem[];
    }
  | {
      readonly kind: 'status';
      readonly sessionId: string;
      readonly workspaceRoot: string;
      readonly items: readonly LiveBoardStatusItem[];
    }
  | {
      readonly kind: 'deliverables';
      readonly items: readonly LiveDeliverableItem[];
    };

interface FrozenBoardBundle {
  readonly sessionId: string;
  readonly snapshot: LiveOverviewSnapshot;
  readonly projectScope: ReturnType<typeof useBoardRepositories>;
  readonly pendingApprovals: SessionViewState['pendingApprovals'];
  readonly configOptions: SessionViewState['configOptions'];
  readonly workspaceRoot: string;
  readonly activeSubagentId: string | null;
}

interface ModuleMorphTracker {
  initialized: boolean;
  lastSessionId: string;
  sessionEnteredAt: number;
  seq: Record<BoardModuleId, number>;
  lastSig: Record<BoardModuleId, string>;
  pendingSession: Partial<Record<BoardModuleId, string>>;
}

/**
 * 判断两份外部子代理列表在看板展示维度上是否实质等价：
 * - 运行期若仅发生 50fps 字符流（`latestText` / `updatedUnixMs`）增量，而子代理集合、状态、
 *   标题与最新活动步未变，则复用旧引用，避免打断看板渲染或触发 React `useDeferredValue` 饥饿；
 * - 一旦新增子代理、状态切换、标题/职责更新、新工具步骤出现或进入终态后正文更新，立即返回 `false` 同步刷新。
 */
function areBoardSubagentsEquivalent(
  prev: readonly ExternalSubagentState[],
  next: readonly ExternalSubagentState[],
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (a === b) continue;
    if (
      a.subagentId !== b.subagentId ||
      a.parentSubagentId !== b.parentSubagentId ||
      a.parentToolCallId !== b.parentToolCallId ||
      a.title !== b.title ||
      a.description !== b.description ||
      a.state !== b.state ||
      a.canCancel !== b.canCancel ||
      (a.modelId ?? '') !== (b.modelId ?? '') ||
      (a.modelProvider ?? '') !== (b.modelProvider ?? '') ||
      a.activities.length !== b.activities.length
    ) {
      return false;
    }
    const lastA = a.activities.length > 0 ? a.activities[a.activities.length - 1] : undefined;
    const lastB = b.activities.length > 0 ? b.activities[b.activities.length - 1] : undefined;
    if (
      lastA?.id !== lastB?.id ||
      lastA?.label !== lastB?.label ||
      lastA?.status !== lastB?.status ||
      lastA?.isError !== lastB?.isError
    ) {
      return false;
    }
    const rawState = (b.state || '').trim().toLowerCase();
    const isStreamingState =
      rawState === '' ||
      rawState === 'running' ||
      rawState === 'in_progress' ||
      rawState === 'pending' ||
      rawState === 'active' ||
      rawState === 'starting';
    if (!isStreamingState && a.latestText !== b.latestText) {
      return false;
    }
  }
  return true;
}

const KNOWN_PROVIDER_LABELS: Readonly<Record<string, string>> = Object.freeze({
  bamboo: 'Bamboo',
  antigravity: 'Antigravity',
  'claude-code': 'Claude Code',
  claude_code: 'Claude Code',
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'Pi',
  gemini: 'Gemini',
  'gemini-cli': 'Gemini CLI',
  gemini_cli: 'Gemini CLI',
  cursor: 'Cursor',
  copilot: 'GitHub Copilot',
  kiro: 'Kiro CLI',
  junie: 'JetBrains Junie',
  devin: 'Devin CLI',
});

function isCleanProviderLabel(value?: string | null): value is string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return lower !== 'acp' && lower !== 'harness_kind_acp' && !/\bacp\b/i.test(trimmed);
}

function resolveSessionProviderLabel(
  session: SessionSummary__Output | null | undefined,
  harnesses: readonly HarnessInfo__Output[],
): string | undefined {
  if (!session) return undefined;
  const rawProviderId = (session.providerId || '').trim();
  const rawProviderLower = rawProviderId.toLowerCase();
  const catalog = buildProviderCatalog(harnesses);

  if (rawProviderLower && rawProviderLower !== 'acp') {
    const matchedCatalog = catalog.find(
      (entry) => entry.providerId.toLowerCase() === rawProviderLower,
    );
    if (isCleanProviderLabel(matchedCatalog?.displayName)) {
      return matchedCatalog.displayName.trim();
    }
    const matchedRaw = harnesses.find(
      (entry) => (entry.id || '').trim().toLowerCase() === rawProviderLower,
    );
    if (isCleanProviderLabel(matchedRaw?.displayName)) {
      return matchedRaw.displayName.trim();
    }
  }

  const rawKind = session.harnessKind;
  if (rawKind && rawKind !== 'HARNESS_KIND_UNSPECIFIED' && rawKind !== 'HARNESS_KIND_ACP') {
    const matchedByKind = catalog.find((entry) => entry.harnessKind === rawKind);
    if (isCleanProviderLabel(matchedByKind?.displayName)) {
      return matchedByKind.displayName.trim();
    }
    const stripped = rawKind.replace(/^HARNESS_KIND_/i, '').toLowerCase();
    if (KNOWN_PROVIDER_LABELS[stripped]) {
      return KNOWN_PROVIDER_LABELS[stripped];
    }
  }

  if (rawProviderId && rawProviderLower !== 'acp') {
    if (KNOWN_PROVIDER_LABELS[rawProviderLower]) {
      return KNOWN_PROVIDER_LABELS[rawProviderLower];
    }
    const formatted = rawProviderId
      .replace(/^custom:/i, '')
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' ');
    if (isCleanProviderLabel(formatted)) {
      return formatted;
    }
  }

  return undefined;
}

/** 计算各模块稳定语义指纹（排除 `elapsedLabel` / `uptimeLabel` / `seenVersion` 等高频易变字段，P1-4）。 */
function computeModuleSignatures(
  bundle: FrozenBoardBundle,
): Record<BoardModuleId, string> {
  const { snapshot, projectScope, pendingApprovals } = bundle;
  const { project, git, agentsAndWatchers, terminals, pluginStatuses, deliverables } = snapshot;

  const repoSig = projectScope.repos
    .map((repo) => `${repo.root}:${repo.name}:${repo.branch ?? ''}`)
    .join('|');
  const projectSig = [
    projectScope.projectName ?? '',
    projectScope.unmounted ? '1' : '0',
    repoSig,
    project.name,
    project.nodeLabel,
    project.workspaceRoleLabel,
    project.branch,
    project.effectiveCwd,
    project.harnessLabel,
    project.modelLabel,
    project.contextPercent ?? '',
    project.tokensLabel,
    project.costLabel,
    pendingApprovals.length,
    git.isGitRepo ? '1' : '0',
    git.branch,
    git.dirtyCount,
    git.ahead,
    git.behind,
  ].join('\u001f');

  const agentsSig = [
    agentsAndWatchers.totalCount,
    agentsAndWatchers.subAgents
      .map((a) => `${a.id}:${a.role}:${a.status}:${a.latestActivity ?? ''}:${a.modelId ?? ''}`)
      .join('|'),
    agentsAndWatchers.watchers
      .map((w) => `${w.id}:${w.label}:${w.active ? '1' : '0'}`)
      .join('|'),
  ].join('\u001f');

  const terminalsSig = terminals
    .map(
      (item) =>
        `${item.taskId}:${item.title}:${item.outcome ?? ''}:${item.running ? '1' : '0'}:${item.exitCode ?? ''}:${item.previewPort ?? ''}`,
    )
    .join('|');

  const statusSig = pluginStatuses
    .map(
      (item) =>
        `${item.pluginId}:${item.id}:${item.label}:${item.value ?? ''}:${item.tone ?? ''}:${item.lifecycle ?? ''}`,
    )
    .join('|');

  const deliverablesSig = deliverables
    .map(
      (item) =>
        `${item.id}:${item.artifactId ?? ''}:${item.title}:${item.version ?? ''}:${item.relativePath}`,
    )
    .join('|');

  return {
    project: projectSig,
    agents: agentsSig,
    terminals: terminalsSig,
    status: statusSig,
    deliverables: deliverablesSig,
  };
}

// ==============================
// 导出 Props 接口与看板聚合栈组件
// ==============================

/**
 * {@link BoardCardsStack} 组件属性。
 */
export interface BoardCardsStackProps {
  /** 外部看板的可见目标；退场期间保留卡片和滚动容器。 */
  visible?: boolean;
  /**
   * 是否处于 `session-switch` 对话优先入场门禁期：暂停全部看板 RPC 请求并原子冻结上一会话快照
   * 稳驻原列位（零整板隐退闪白）；超过 `180ms` 慢网等待才轻柔展示待同步态，释放后走模块级差量演进
   * （`spec/0020` · `plan/0107`）。
   *
   * @defaultValue false
   */
  deferred?: boolean;
  /** 所属右侧面板索引（`0` 为主面板，`1` 为分栏副面板）。 */
  paneIdx?: 0 | 1;
  /** 是否处于右侧栏内嵌模式（`false` 表示对话区右侧外部悬浮态）。 */
  embedded?: boolean;
  /** 是否处于窄屏悬浮覆盖态。 */
  overlay?: boolean;
  /** 窄屏覆盖态是否临时收束为 36px 单行微缩实况胶囊（Compact HUD Pill）。 */
  overlayCompact?: boolean;
  /** 切换窄屏覆盖态收束微缩胶囊的回调。 */
  onOverlayCompactChange?: (compact: boolean) => void;
  /** 悬浮看板当前生效宽度（像素）。 */
  floatingWidthPx?: number;
  /** 当前是否正通过工作区首卡左缘手柄拖拽调整悬浮宽度。 */
  draggingWidth?: boolean;
  /** 双击宽度手柄复位默认宽度的回调。 */
  onResetFloatingWidth?: () => void;
  /** 悬浮宽度拖拽按下事件回调。 */
  onFloatingWidthPointerDown?: (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => void;
  /** 悬浮宽度拖拽移动事件回调。 */
  onFloatingWidthPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** 悬浮宽度拖拽释放提交事件回调。 */
  onFloatingWidthPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** 悬浮宽度拖拽取消回退事件回调。 */
  onFloatingWidthPointerCancel?: () => void;
}

/** 在内嵌独立分卡与外部悬浮独立光学分卡之间复用同一组语义卡片。 */
export const BoardCardsStack = React.memo(function BoardCardsStack({
  visible = true,
  deferred = false,
  paneIdx = 0,
  embedded = false,
  overlay = false,
  overlayCompact = false,
  onOverlayCompactChange,
  floatingWidthPx,
  draggingWidth = false,
  onResetFloatingWidth,
  onFloatingWidthPointerDown,
  onFloatingWidthPointerMove,
  onFloatingWidthPointerUp,
  onFloatingWidthPointerCancel,
}: BoardCardsStackProps) {
  const { t } = useAppTranslation('rightSide');
  const navigate = useNavigate();
  const { workspaceRoot, canonicalRoot, sessionId } = useTerminalTasks();
  // BUG 0100: 严禁直接订阅整块 state.view，仅通过 useShallow 订阅看板真实消费的低频切片，
  // 彻底阻断流式输出期间 50fps 全量重渲染；外部子代理在选择器内完成结构等值去抖，
  // 仅当子代理增删、状态切换或最新步骤改变时返回新引用（纯 50fps 字符流 0 重渲染），
  // 并直接同步喂入看板快照，避免并发延迟被流式更新饿死直到终态才显现。
  const stableExternalSubagentsRef = useRef<readonly ExternalSubagentState[]>([]);
  const boardExternalSubagents = useSessionStore((state) => {
    const next = state.view.externalSubagents;
    if (areBoardSubagentsEquivalent(stableExternalSubagentsRef.current, next)) {
      return stableExternalSubagentsRef.current;
    }
    stableExternalSubagentsRef.current = next;
    return next;
  });

  const overviewBase = useSessionStore(
    useShallow((state) => ({
      session: state.view.session,
      configOptions: state.view.configOptions,
      currentRepoContext: state.view.currentRepoContext,
      pendingApprovals: state.view.pendingApprovals,
      activeTurnId: state.view.activeTurnId,
      turnStatus: state.view.turnStatus,
      committedTurns: state.view.committedTurns,
      sessionUsage: state.view.sessionUsage,
      contextWindow: state.view.contextWindow,
      items: state.view.items,
      activeContinuation: state.view.activeContinuation,
    })),
  );
  const overviewView = useMemo(
    () => ({
      ...overviewBase,
      externalSubagents: boardExternalSubagents,
    }),
    [boardExternalSubagents, overviewBase],
  );
  const activeSubagentId = useSessionStore((state) => state.activeSubagentId);
  const sessions = useSessionStore((state) => state.sessions);
  const subSessionsByParentId = useSessionStore((state) => state.subSessionsByParentId);
  const pendingApprovalBySession = useSessionStore((state) => state.pendingApprovalBySession);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const focusWorkspaceRoot = overviewView.session
    ? resolveSessionFocusWorkspaceRoot(overviewView.session, projectsById, activeMountIdBySession)
    : sanitizeWorkspaceRpcRoot(workspaceRoot);
  const cachedGitStatus = useWorkspaceStore((state) =>
    focusWorkspaceRoot
      ? (state.gitStatusByRoot[focusWorkspaceRoot] ??
        (!state.gitStatusRoot || state.gitStatusRoot === focusWorkspaceRoot ? state.gitStatus : null))
      : null,
  );
  const activeSessionId = overviewView.session?.sessionId || sessionId || '';
  const tasks = useTerminalStore((state) => state.tasks);
  const activeSessionTasks =
    useTerminalStore((state) =>
      activeSessionId ? state.sessionTasksBySessionId[activeSessionId] : undefined,
    ) ?? EMPTY_SESSION_TASKS;
  const detectedLocalUrls = useTerminalStore((state) => state.detectedLocalUrls);
  const boardStatusItems = usePluginStore((state) =>
    activeSessionId && activeSessionId in state.boardStatusBySession
      ? state.boardStatusBySession[activeSessionId]!
      : state.boardStatusItems,
  );
  const plugins = usePluginStore((state) => state.plugins);
  const rightSidePluginSlots = useUiStore((state) => state.rightSidePluginSlots);
  const activeLabelDrag = useActiveLabelDrag();
  const artifactsById = useArtifactStore((state) => state.artifactsById);
  const artifactTypesCatalog = useArtifactStore((state) => state.typesCatalog);
  const sessionArtifactIds = useArtifactStore((state) =>
    activeSessionId ? state.sessionArtifactIdsBySessionId[activeSessionId] : undefined,
  );
  const erasedArtifactIds = useArtifactStore((state) => state.erasedArtifactIds);
  const connection = useConnectionStore((state) => state.connection);
  const activeNodeId = useConnectionStore((state) => state.activeNodeId);
  const hasArtifactsCapability = hasArtifactsV1Capability(connection.handshake?.capabilities);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const order = useUiStore((state) => state.boardCardOrder);
  const statusLimit = useUiStore((state) => state.boardStatusLimit);
  const gitStatus = cachedGitStatus;

  const isTopLevelSession =
    Boolean(activeSessionId) &&
    !(overviewView.session?.parentSessionId || '').trim() &&
    (overviewView.session?.subsessionDepth ?? 0) === 0;
  const activeSubSessions = useMemo(
    () => (isTopLevelSession && activeSessionId ? subSessionsByParentId[activeSessionId] ?? [] : []),
    [activeSessionId, isTopLevelSession, subSessionsByParentId],
  );

  // 将看板快照所依赖的非子代理大集合输入降级为并发可中断值，切换会话时保留卡片原地平滑刷新；
  // 会话核心视图（含已去抖的 externalSubagents 与 items）及 activeSubSessions 保持同步直通，
  // 确保运行中的 SubAgent / SubSession 在启动首帧即可即时呈现，不被并发流式刷新饥饿延后至终态。
  const deferredGitStatus = useSafeDeferredValue(gitStatus);
  const deferredSessions = useSafeDeferredValue(sessions);
  const deferredTasks = useSafeDeferredValue(tasks);
  const deferredSessionTasks = useSafeDeferredValue(activeSessionTasks);
  const deferredBoardStatusItems = useSafeDeferredValue(boardStatusItems);

  const attemptedArtifactLoadRef = useRef<string>('');
  useEffect(() => {
    if (deferred) return;
    const artifactLoadKey = `${connection.handshake?.daemonEpoch ?? ''}:${activeSessionId ?? ''}`;
    if (
      connection.status !== 'connected' ||
      !hasArtifactsCapability ||
      !activeSessionId ||
      sessionArtifactIds !== undefined
    ) {
      if (sessionArtifactIds !== undefined && attemptedArtifactLoadRef.current === artifactLoadKey) {
        attemptedArtifactLoadRef.current = '';
      }
      return;
    }
    if (attemptedArtifactLoadRef.current === artifactLoadKey) return;
    const runLoad = () => {
      if (attemptedArtifactLoadRef.current === artifactLoadKey) return;
      attemptedArtifactLoadRef.current = artifactLoadKey;
      void useArtifactStore
        .getState()
        .loadSessionArtifacts(activeSessionId)
        .finally(() => {
          const loaded = useArtifactStore.getState().sessionArtifactIdsBySessionId[activeSessionId];
          if (loaded === undefined && attemptedArtifactLoadRef.current === artifactLoadKey) {
            attemptedArtifactLoadRef.current = '';
          }
        });
    };
    if (!isBrowserAsyncRenderRuntime()) {
      runLoad();
      return;
    }
    return scheduleAfterPaintTransition(runLoad, 1);
  }, [
    activeSessionId,
    connection.handshake?.daemonEpoch,
    connection.status,
    deferred,
    hasArtifactsCapability,
    sessionArtifactIds,
  ]);

  const { sessionArtifacts, deletedArtifactIds } = useMemo(() => {
    const deleted = new Set<string>(Object.keys(erasedArtifactIds));
    const list: ArtifactSummaryDto[] = [];
    const seen = new Set<string>();
    const addCandidate = (summary: ArtifactSummaryDto | undefined) => {
      if (!summary?.artifactId) return;
      if (summary.deletedUnixMs > 0) {
        deleted.add(summary.artifactId);
      }
      if (seen.has(summary.artifactId)) return;
      seen.add(summary.artifactId);
      list.push(summary);
    };

    if (activeSessionId && sessionArtifactIds) {
      for (const aid of sessionArtifactIds) {
        addCandidate(artifactsById[aid]);
      }
    }
    for (const summary of Object.values(artifactsById)) {
      if (summary.deletedUnixMs > 0) {
        deleted.add(summary.artifactId);
      }
      if (
        activeSessionId &&
        (summary.creatorSessionId === activeSessionId || summary.latestSessionId === activeSessionId)
      ) {
        addCandidate(summary);
      }
    }
    return { sessionArtifacts: list, deletedArtifactIds: deleted };
  }, [activeSessionId, artifactsById, erasedArtifactIds, sessionArtifactIds]);

  useEffect(() => {
    if (deferred || connection.status !== 'connected') return;
    const statusInput = activeSessionId
      ? { workspaceRoot, sessionId: activeSessionId }
      : workspaceRoot;
    if (!isBrowserAsyncRenderRuntime()) {
      void usePluginStore.getState().refreshBoardStatus(statusInput);
      return;
    }
    return scheduleAfterPaintTransition(() => {
      void usePluginStore.getState().refreshBoardStatus(statusInput);
    }, 1);
  }, [activeSessionId, connection.status, connection.handshake?.daemonEpoch, deferred, workspaceRoot]);

  const hasLoadedSubSessions = useSessionStore((state) =>
    Boolean(activeSessionId && activeSessionId in state.subSessionsByParentId),
  );
  const attemptedSubLoadRef = useRef<string>('');

  useEffect(() => {
    if (
      deferred ||
      connection.status !== 'connected' ||
      !isTopLevelSession ||
      !activeSessionId ||
      hasLoadedSubSessions
    ) {
      if (hasLoadedSubSessions && attemptedSubLoadRef.current === activeSessionId) {
        attemptedSubLoadRef.current = '';
      }
      return;
    }
    const store = useSessionStore.getState();
    if (
      store.loadingSubSessionsByParentId[activeSessionId] ||
      attemptedSubLoadRef.current === activeSessionId
    ) {
      return;
    }
    const runLoad = () => {
      const latest = useSessionStore.getState();
      if (
        latest.loadingSubSessionsByParentId[activeSessionId] ||
        attemptedSubLoadRef.current === activeSessionId
      ) {
        return;
      }
      attemptedSubLoadRef.current = activeSessionId;
      void latest.loadSubSessions(activeSessionId, { dedupe: true });
    };
    if (!isBrowserAsyncRenderRuntime()) {
      runLoad();
      return;
    }
    return scheduleAfterPaintTransition(runLoad, 1);
  }, [activeSessionId, connection.status, deferred, isTopLevelSession, hasLoadedSubSessions]);

  useEffect(() => {
    if (deferred || connection.status !== 'connected' || !focusWorkspaceRoot) return;
    const ws = useWorkspaceStore.getState();
    ws.ensureWorkspaceWatch(focusWorkspaceRoot);
    if (!cachedGitStatus) {
      if (!isBrowserAsyncRenderRuntime()) {
        void ws.loadWorkspaceGit(focusWorkspaceRoot, { silent: true });
        return;
      }
      return scheduleAfterPaintTransition(() => {
        void useWorkspaceStore.getState().loadWorkspaceGit(focusWorkspaceRoot, { silent: true });
      }, 1);
    }
  }, [connection.status, connection.handshake?.daemonEpoch, deferred, focusWorkspaceRoot, cachedGitStatus]);

  const handleFocusSubSession = useCallback(
    (targetSessionId: string) => {
      if (!targetSessionId) return;
      startTransition(() => {
        if (activeNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: activeNodeId, sessionId: targetSessionId },
          });
        }
        void useSessionStore.getState().selectSession(targetSessionId);
      });
    },
    [activeNodeId, navigate],
  );

  const handleInspectSubagent = useCallback((subagentId: string) => {
    useSessionStore.getState().focusExternalSubagent(subagentId);
  }, []);

  const handleCancelExternalSubagent = useCallback(
    (subagentId: string) =>
      useSessionStore.getState().cancelExternalSubagent(subagentId, activeSessionId || undefined),
    [activeSessionId],
  );

  const sessionWritable = useMemo(() => {
    const activeSession = overviewView.session;
    const isArchived = Number(activeSession?.archivedUnixMs ?? 0) > 0;
    const isAiManaged =
      resolveEffectiveSessionControlMode(activeSession) === 'SESSION_CONTROL_MODE_AI_MANAGED';
    const continuationPhase = (
      overviewView.activeContinuation?.phase ||
      activeSession?.continuationState ||
      ''
    )
      .trim()
      .toLowerCase();
    const isReconcileRequired =
      continuationPhase === 'continuation_phase_reconcile_required' ||
      continuationPhase === 'reconcile_required';
    return !isArchived && !isAiManaged && !isReconcileRequired;
  }, [overviewView.activeContinuation?.phase, overviewView.session]);

  const sessionProviderLabel = useMemo(
    () => resolveSessionProviderLabel(overviewView.session, connection.harnesses),
    [connection.harnesses, overviewView.session],
  );

  // 多仓后台 Git 同步遵守 deferred 门禁（P0-3）：门禁期零后台 Git RPC，并随快照打包原子冻结
  const liveProjectScope = useBoardRepositories(deferred);

  // BUG 0207 / plan 0107 (P0-3): 门禁延后期（deferred=true）若已有上一帧快照则将
  // sessionId / snapshot / projectScope / pendingApprovals / configOptions / workspaceRoot / activeSubagentId
  // 原子冻结，防止门禁期内头卡、审批条、模型标签或微缩胶囊出现新旧会话串台。
  const frozenBundleRef = useRef<FrozenBoardBundle | null>(null);
  const boardBundle = useMemo<FrozenBoardBundle>(() => {
    if (deferred && frozenBundleRef.current !== null) {
      return frozenBundleRef.current;
    }
    const nextSnapshot = selectLiveOverviewSnapshot({
      view: overviewView as unknown as SessionViewState,
      contextPercent:
        overviewView.contextWindow && overviewView.contextWindow.maxTokens > 0
          ? (overviewView.contextWindow.usedTokens /
              overviewView.contextWindow.maxTokens) *
            100
          : undefined,
      workspaceRoot,
      taskWorkspaceRoot: canonicalRoot,
      gitStatus: deferredGitStatus,
      sessions: deferredSessions,
      subSessions: activeSubSessions,
      tasks: deferredTasks,
      sessionTasks: deferredSessionTasks,
      sessionId: activeSessionId || undefined,
      sessionWritable,
      sessionProviderLabel,
      pendingApprovalBySession,
      boardStatusItems: deferredBoardStatusItems,
      sessionArtifacts,
      sessionArtifactsHydrated: sessionArtifactIds !== undefined,
      deletedArtifactIds,
      detectedLocalUrls,
      now: Date.now(),
      nodeLabel:
        connection.handshake?.hostname ||
        (connection.status === 'connected' ? connection.transportLabel || t('board.connectedNode') : undefined),
    });
    const entry: FrozenBoardBundle = {
      sessionId: activeSessionId || sessionId || '',
      snapshot: nextSnapshot,
      projectScope: liveProjectScope,
      pendingApprovals: overviewBase.pendingApprovals,
      configOptions: overviewBase.configOptions,
      workspaceRoot,
      activeSubagentId,
    };
    frozenBundleRef.current = entry;
    return entry;
  }, [
    deferred,
    overviewView,
    overviewBase.pendingApprovals,
    overviewBase.configOptions,
    workspaceRoot,
    canonicalRoot,
    deferredGitStatus,
    deferredSessions,
    activeSubSessions,
    deferredTasks,
    deferredSessionTasks,
    activeSessionId,
    sessionId,
    sessionWritable,
    sessionProviderLabel,
    pendingApprovalBySession,
    deferredBoardStatusItems,
    sessionArtifacts,
    sessionArtifactIds,
    deletedArtifactIds,
    detectedLocalUrls,
    connection.handshake?.hostname,
    connection.status,
    connection.transportLabel,
    liveProjectScope,
    activeSubagentId,
    t,
  ]);

  const { snapshot, projectScope } = boardBundle;
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  // 超过 180ms 才对卡片内部动态层开启轻柔待同步态（本地快切零闪烁，慢网优雅反馈，P0-2 / P1-5）
  const [deferredSoftSync, setDeferredSoftSync] = useState(false);
  useEffect(() => {
    if (!deferred || !visible || effectiveMotionMode === 'off') {
      setDeferredSoftSync(false);
      return;
    }
    const timer = setTimeout(() => {
      setDeferredSoftSync(true);
    }, CHOREO_BOARD_DEFERRED_SOFT_SYNC_MS);
    return () => {
      clearTimeout(timer);
      setDeferredSoftSync(false);
    };
  }, [deferred, effectiveMotionMode, visible]);
  const syncPending = deferred && visible && effectiveMotionMode !== 'off' && deferredSoftSync;

  // 跨会话逐模块稳定 morphKey（仅跨会话且语义内容真实改变时递增；同会话 1% 上下文 / 计时器 / 已读标记零误播，P1-4）
  const morphTrackerRef = useRef<ModuleMorphTracker>({
    initialized: false,
    lastSessionId: '',
    sessionEnteredAt: 0,
    seq: { project: 0, agents: 0, terminals: 0, status: 0, deliverables: 0 },
    lastSig: { project: '', agents: '', terminals: '', status: '', deliverables: '' },
    pendingSession: {},
  });
  const moduleSignatures = useMemo(() => computeModuleSignatures(boardBundle), [boardBundle]);
  const morphKeys = useMemo<Record<BoardModuleId, string>>(() => {
    const tracker = morphTrackerRef.current;
    const currentSid = boardBundle.sessionId;
    const now = Date.now();

    if (!tracker.initialized) {
      tracker.initialized = true;
      tracker.lastSessionId = currentSid;
      tracker.sessionEnteredAt = now;
      for (const id of BOARD_MODULE_IDS) {
        tracker.lastSig[id] = moduleSignatures[id];
      }
    } else if (!visible || deferred || effectiveMotionMode === 'off') {
      if (currentSid !== tracker.lastSessionId) {
        tracker.lastSessionId = currentSid;
        tracker.sessionEnteredAt = now;
        tracker.pendingSession = {};
      }
      for (const id of BOARD_MODULE_IDS) {
        tracker.lastSig[id] = moduleSignatures[id];
      }
    } else if (currentSid !== tracker.lastSessionId) {
      const hadPrevSession = Boolean(tracker.lastSessionId);
      tracker.lastSessionId = currentSid;
      tracker.sessionEnteredAt = now;
      tracker.pendingSession = {};
      for (const id of BOARD_MODULE_IDS) {
        const nextSig = moduleSignatures[id];
        if (hadPrevSession && nextSig !== tracker.lastSig[id]) {
          tracker.seq[id] += 1;
        } else if (hadPrevSession) {
          tracker.pendingSession[id] = currentSid;
        }
        tracker.lastSig[id] = nextSig;
      }
    } else {
      const withinHydrationWindow =
        now - tracker.sessionEnteredAt <= CROSS_SESSION_HYDRATION_MORPH_WINDOW_MS;
      for (const id of BOARD_MODULE_IDS) {
        const nextSig = moduleSignatures[id];
        if (
          withinHydrationWindow &&
          tracker.pendingSession[id] === currentSid &&
          nextSig !== tracker.lastSig[id]
        ) {
          tracker.seq[id] += 1;
          delete tracker.pendingSession[id];
        } else if (!withinHydrationWindow && tracker.pendingSession[id]) {
          delete tracker.pendingSession[id];
        }
        tracker.lastSig[id] = nextSig;
      }
    }

    return {
      project: `project:${tracker.seq.project}`,
      agents: `agents:${tracker.seq.agents}`,
      terminals: `terminals:${tracker.seq.terminals}`,
      status: `status:${tracker.seq.status}`,
      deliverables: `deliverables:${tracker.seq.deliverables}`,
    };
  }, [boardBundle.sessionId, deferred, effectiveMotionMode, moduleSignatures, visible]);

  const handleCollapseToPill = useCallback(() => {
    onOverlayCompactChange?.(true);
  }, [onOverlayCompactChange]);

  const isDraggingCompatiblePlugin = Boolean(
    activeLabelDrag?.phase === 'dragging' &&
      isCompatibleBoardStatusDrag(activeLabelDrag.source, plugins, rightSidePluginSlots),
  );

  const activeCardFlags: Record<BoardCardId, boolean> = {
    agents: snapshot.agentsAndWatchers.totalCount > 0,
    terminals: snapshot.terminals.length > 0,
    status: snapshot.pluginStatuses.length > 0 || isDraggingCompatiblePlugin,
    deliverables: snapshot.deliverables.length > 0,
  };
  const ids = order.filter((id) => activeCardFlags[id]);
  const { displayIds, draggingId, preview, ...sortEvents } = useBoardSort(ids);

  const snapshotByCard = useMemo<Partial<Record<BoardCardId, BoardCardSnapshotPayload>>>(() => {
    const map: Partial<Record<BoardCardId, BoardCardSnapshotPayload>> = {};
    if (activeCardFlags.agents) {
      map.agents = {
        kind: 'agents',
        sessionId: boardBundle.sessionId,
        agents: snapshot.agentsAndWatchers,
        activeSubagentId: boardBundle.activeSubagentId,
        configOptions: boardBundle.configOptions,
      };
    }
    if (activeCardFlags.terminals) {
      map.terminals = {
        kind: 'terminals',
        sessionId: boardBundle.sessionId,
        terminals: snapshot.terminals,
      };
    }
    if (activeCardFlags.status) {
      map.status = {
        kind: 'status',
        sessionId: boardBundle.sessionId,
        workspaceRoot: boardBundle.workspaceRoot,
        items: snapshot.pluginStatuses,
      };
    }
    if (activeCardFlags.deliverables) {
      map.deliverables = {
        kind: 'deliverables',
        items: snapshot.deliverables,
      };
    }
    return map;
  }, [
    activeCardFlags.agents,
    activeCardFlags.deliverables,
    activeCardFlags.status,
    activeCardFlags.terminals,
    boardBundle.activeSubagentId,
    boardBundle.configOptions,
    boardBundle.sessionId,
    boardBundle.workspaceRoot,
    snapshot.agentsAndWatchers,
    snapshot.deliverables,
    snapshot.pluginStatuses,
    snapshot.terminals,
  ]);

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const stackRootRef = useRef<HTMLDivElement | null>(null);
  const slotGapPx = embedded ? 8 : 10;
  const { slots, registerSlotElement, markEnterSettled } =
    useBoardModuleDiffChoreography<BoardCardSnapshotPayload>({
      visible,
      deferred,
      embedded,
      overlayCompact,
      displayIds,
      snapshotByCard,
      slotGapPx,
      motionMode: resolvedMotionMode,
      isWindowVisible,
      gridContainerRef,
      stackRootRef,
    });

  // 渲染指定模块卡片（退场槽严格使用冻结快照并停钟禁落槽，保留槽不销毁重建壳体）
  const renderActivityCard = (
    id: BoardCardId,
    isExiting: boolean,
    frozenPayload?: BoardCardSnapshotPayload,
  ): React.ReactNode => {
    const payload = (isExiting ? frozenPayload : undefined) ?? snapshotByCard[id] ?? frozenPayload;
    if (!payload) return null;
    const cardSyncPending = isExiting ? false : syncPending;
    const cardMorphKey = isExiting ? undefined : morphKeys[id];
    const cardBoardVisible = isExiting ? false : visible;

    if (payload.kind === 'agents') {
      return (
        <AgentsCard
          sessionKey={payload.sessionId}
          agents={payload.agents}
          activeSubagentId={payload.activeSubagentId}
          configOptions={payload.configOptions}
          onFocusSession={handleFocusSubSession}
          onInspectSubagent={handleInspectSubagent}
          onCancelExternalSubagent={handleCancelExternalSubagent}
          boardVisible={cardBoardVisible}
          embedded={embedded}
          overlay={overlay}
          morphKey={cardMorphKey}
          syncPending={cardSyncPending}
        />
      );
    }
    if (payload.kind === 'terminals') {
      return (
        <TerminalsCard
          sessionKey={payload.sessionId}
          terminals={payload.terminals}
          paneIdx={paneIdx}
          boardVisible={cardBoardVisible}
          embedded={embedded}
          overlay={overlay}
          morphKey={cardMorphKey}
          syncPending={cardSyncPending}
        />
      );
    }
    if (payload.kind === 'status') {
      return (
        <PluginStatusCard
          items={payload.items}
          statusLimit={statusLimit}
          workspaceRoot={payload.workspaceRoot}
          sessionId={payload.sessionId || undefined}
          paneIdx={paneIdx}
          embedded={embedded}
          overlay={overlay}
          morphKey={cardMorphKey}
          syncPending={cardSyncPending}
          exiting={isExiting}
        />
      );
    }
    return (
      <DeliverablesCard
        items={payload.items}
        typesCatalog={artifactTypesCatalog}
        paneIdx={paneIdx}
        embedded={embedded}
        overlay={overlay}
        morphKey={cardMorphKey}
        syncPending={cardSyncPending}
      />
    );
  };

  if (!embedded && overlay && overlayCompact) {
    const liveAgents =
      snapshot.agentsAndWatchers.subAgents.filter(
        (a) => a.status === 'running' || a.status === 'approval',
      ).length + snapshot.agentsAndWatchers.watchers.filter((w) => w.active).length;
    const liveTerminals = snapshot.terminals.filter((item) => item.active ?? item.running).length;
    const liveTotal = liveAgents + liveTerminals;
    const hasPending =
      boardBundle.pendingApprovals.length > 0 ||
      snapshot.agentsAndWatchers.subAgents.some((a) => a.status === 'approval');
    const pillTitle = projectScope.projectName || snapshot.project.name;
    const pct = snapshot.project.contextPercent;
    const pillHidden = {
      opacity: 0,
      scale: effectiveMotionMode === 'full' ? 0.92 : 1,
      x: effectiveMotionMode === 'full' ? 24 : 0,
    };
    const pillTransition = resolveVelvetTransition(
      resolvedMotionMode,
      visible ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS,
      { isWindowVisible },
    );
    return (
      <ActionTooltip content={t('board.expandFromPillTitle')} side="left" disabled={!visible}>
        <m.button
          type="button"
          data-slot="floating-board-compact-pill"
          data-board-sync-pending={syncPending ? 'true' : undefined}
          aria-label={t('board.expandFromPillAria')}
          onClick={() => onOverlayCompactChange?.(false)}
          initial={visible && !deferred && effectiveMotionMode !== 'off' ? pillHidden : false}
          animate={visible ? { opacity: 1, scale: 1, x: 0 } : pillHidden}
          transition={pillTransition}
          className={`board-card-overlay inline-flex h-9 max-w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-xs text-foreground transition-colors duration-150 hover:border-emphasis/45 focus-visible:outline-2 focus-visible:outline-primary ${
            visible && !deferred ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <Layers className="size-3.5 shrink-0 text-emphasis" aria-hidden="true" />
          <span data-board-sync-layer="" className="max-w-[132px] truncate font-medium">
            <BlurSwapText text={pillTitle} crossfade />
          </span>
          {pct !== null ? (
            <>
            <span aria-hidden="true" className="h-3 w-px bg-border/80" />
            <span
              data-board-sync-layer=""
              className={`font-mono text-[11px] font-medium tabular-nums ${
                pct >= 88 ? 'text-destructive' : pct >= 72 ? 'text-amber' : 'text-emphasis'
              }`}
            >
              <BlurSwapText text={`${pct}%`} />
            </span>
          </>
        ) : null}
        {hasPending || liveTotal > 0 ? (
          <>
            <span aria-hidden="true" className="h-3 w-px bg-border/80" />
            <span
              data-board-sync-layer=""
              className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                hasPending ? 'text-amber' : 'text-emphasis'
              }`}
            >
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${hasPending ? 'bg-amber' : 'bg-primary'}`}
              />
              <span>
                {hasPending
                  ? t('board.compactPillPending')
                  : t('board.compactPillActive', { count: liveTotal })}
              </span>
            </span>
          </>
        ) : null}
        <Maximize2 className="ml-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </m.button>
      </ActionTooltip>
    );
  }

  const offscreenX = embedded ? Math.min((floatingWidthPx ?? 340) + 24, 380) : (floatingWidthPx ?? 356) + 32;
  const offscreenCardState = { opacity: 0, x: effectiveMotionMode === 'full' ? offscreenX : 0 };
  const steadyCardState = { opacity: 1, x: 0 };

  const projectNode = (
    <ProjectContextCard
      project={snapshot.project}
      git={snapshot.git}
      scope={projectScope}
      pendingApprovals={boardBundle.pendingApprovals}
      morphKey={morphKeys.project}
      syncPending={syncPending}
      boardVisible={visible}
      contentInert={deferred}
      paneIdx={paneIdx}
      embedded={embedded}
      overlay={overlay}
      floatingWidthPx={floatingWidthPx}
      draggingWidth={draggingWidth}
      onResetFloatingWidth={onResetFloatingWidth}
      onCollapseToPill={overlay && onOverlayCompactChange ? handleCollapseToPill : undefined}
      onFloatingWidthPointerDown={onFloatingWidthPointerDown}
      onFloatingWidthPointerMove={onFloatingWidthPointerMove}
      onFloatingWidthPointerUp={onFloatingWidthPointerUp}
      onFloatingWidthPointerCancel={onFloatingWidthPointerCancel}
    />
  );

  // 直接在 BoardCardsStack JSX 中展开插槽元素（不拆子组件），保持单测浅渲染树可见性与 data-board-key 计数精确（P0-8）
  const renderSlotItem = (slot: (typeof slots)[number], index: number) => {
    const isExiting = slot.phase === 'exiting-slide' || slot.phase === 'exiting-collapse';
    // 首轮 Render 若当前快照已移除该模块但 layout 尚未转入 exiting-slide，先以 frozenSnapshot 保活渲染，
    // 防止 Commit 提前卸载卡片导致测高归零跳过退场滑出与收缝动画（P0-1）。
    const isLeaving = isExiting || (!deferred && snapshotByCard[slot.id] === undefined);
    const isDraggedPlaceholder = !isExiting && draggingId === slot.id;
    const marginClass = embedded ? 'mt-2' : 'mt-2.5';
    const radiusClass = embedded ? 'rounded-lg' : 'rounded-xl';

    const wholeStackDelay = computeStaggerDelaySec(
      visible ? index + 1 : slots.length - (index + 1),
      CHOREO_STAGGER_BOARD_CARD_SEC,
    );

    const initialTarget =
      slot.phase === 'entering-reserve' || slot.phase === 'entering-slide'
        ? offscreenCardState
        : !embedded && visible && !deferred && effectiveMotionMode !== 'off'
          ? offscreenCardState
          : false;

    const animateTarget =
      !embedded && !visible
        ? offscreenCardState
        : isExiting || slot.phase === 'entering-reserve'
          ? offscreenCardState
          : steadyCardState;

    const transition =
      slot.phase === 'entering-reserve' || slot.phase === 'exiting-collapse'
        ? TRANSITION_INSTANT
        : slot.phase === 'exiting-slide'
          ? resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_DISMISS, {
              delaySec: slot.delaySec,
              isWindowVisible,
              dragging: draggingWidth,
            })
          : slot.phase === 'entering-slide'
            ? resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
                delaySec: slot.delaySec,
                isWindowVisible,
                dragging: draggingWidth,
              })
            : embedded
              ? TRANSITION_INSTANT
              : resolveVelvetTransition(
                  resolvedMotionMode,
                  visible ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS,
                  {
                    delaySec: wholeStackDelay,
                    isWindowVisible,
                    dragging: draggingWidth,
                  },
                );

    return (
      <div
        key={slot.id}
        ref={(el) => registerSlotElement(slot.id, el)}
        data-board-key={slot.id}
        data-board-slot-phase={slot.phase}
        data-board-exiting={isExiting ? 'true' : undefined}
        inert={isExiting || deferred || undefined}
        aria-hidden={isExiting || undefined}
        className={`board-slot relative min-w-0 ${marginClass} ${radiusClass} ${
          isDraggedPlaceholder ? 'board-card-drag-placeholder' : ''
        }`}
      >
        <m.div
          initial={initialTarget}
          animate={animateTarget}
          transition={transition}
          onAnimationComplete={
            slot.phase === 'entering-slide'
              ? () => markEnterSettled(slot.id, slot.gen)
              : undefined
          }
          className={`min-w-0 ${radiusClass}`}
        >
          {renderActivityCard(slot.id, isLeaving, slot.frozenSnapshot)}
        </m.div>
      </div>
    );
  };

  if (embedded) {
    return (
      <div
        ref={stackRootRef}
        {...sortEvents}
        data-slot="board-cards-stack"
        data-board-embedded="true"
        data-board-deferred={deferred ? 'true' : undefined}
        data-board-sync-pending={syncPending ? 'true' : undefined}
        className={`flex min-w-0 flex-col ${deferred ? 'pointer-events-none' : ''}`}
      >
        <div data-board-slot="project" className="relative min-w-0 rounded-lg">
          {projectNode}
        </div>
        {slots.length > 0 ? (
          <div
            ref={gridContainerRef}
            data-slot="board-activity-grid"
            className={
              slots.length >= 2
                ? 'grid min-w-0 grid-cols-1 @min-[600px]:mt-2 @min-[600px]:grid-cols-2 @min-[600px]:items-start @min-[600px]:gap-2.5 @min-[600px]:[&>.board-slot]:mt-0'
                : 'grid min-w-0 grid-cols-1'
            }
          >
            {slots.map((slot, index) => renderSlotItem(slot, index))}
          </div>
        ) : null}
        {preview}
      </div>
    );
  }

  const projectDelay = computeStaggerDelaySec(
    visible ? 0 : slots.length,
    CHOREO_STAGGER_BOARD_CARD_SEC,
  );
  const projectTransition = resolveVelvetTransition(
    resolvedMotionMode,
    visible ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS,
    {
      delaySec: projectDelay,
      isWindowVisible,
      dragging: draggingWidth,
    },
  );

  return (
    <div
      {...sortEvents}
      data-slot="board-cards-stack"
      data-board-embedded="false"
      data-board-deferred={deferred ? 'true' : undefined}
      data-board-sync-pending={syncPending ? 'true' : undefined}
      className={`flex min-w-0 flex-col ${
        visible && !deferred ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      <m.div
        key="project"
        data-board-slot="project"
        initial={visible && !deferred && effectiveMotionMode !== 'off' ? offscreenCardState : false}
        animate={visible ? steadyCardState : offscreenCardState}
        transition={projectTransition}
        className="min-w-0 rounded-xl"
      >
        {projectNode}
      </m.div>
      {slots.map((slot, index) => renderSlotItem(slot, index))}
      {preview}
    </div>
  );
});

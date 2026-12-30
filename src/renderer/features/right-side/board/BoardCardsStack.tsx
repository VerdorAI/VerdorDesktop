/**
 * `[Renderer]` 实况看板卡片聚合栈组件（内嵌态与外部悬浮态共享同一语义卡片集合与排序交互）。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0071`、`design/0078`、`design/0084`、`spec/0008`、
 * `spec/0020`、`incidents/0015` 与 `BUG 0100`；
 * 采用细粒度 `useShallow` 与外部子代理结构等值去抖，彻底隔离 50fps 字符流输出造成的无效重渲染，
 * 并统一编排工作区、智能体、产物、终端与插件状态卡片的拖拽排序与宽屏 Bento 布局。
 */

import * as React from 'react';
import { startTransition, useCallback, useEffect, useMemo, useRef } from 'react';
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
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { buildProviderCatalog } from '@/features/composer/providerCatalog';
import { useTerminalTasks } from '@/features/terminal/useTerminalTasks';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import {
  CHOREO_STAGGER_BOARD_CARD_SEC,
  EASE_MICRO,
  EASE_OUT_EXPO,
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
import { useBoardRepositories } from './useBoardRepositories';
import { useBoardSort } from './useBoardSort';
import { PluginStatusCard, isCompatibleBoardStatusDrag } from './PluginStatusCard';
import { ProjectContextCard } from './ProjectContextCard';
import { TerminalsCard } from './TerminalsCard';

// ==============================
// 私有常量、子代理去抖与引擎标签解析
// ==============================

const EMPTY_SESSION_TASKS: readonly BackgroundTaskSummary__Output[] = [];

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
   * 是否处于 `session-switch` 对话优先入场门禁期：暂停全部看板 RPC 请求并在原列位原地轻隐防串台，
   * 待对话入场动画完毕后再原地显形并加载数据（`spec/0020` · P1-1）。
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

  // BUG 0207 (P1-Perf-4 / P1-4): 门禁延后期（deferred=true）若已有上一帧快照则连同所属 sessionId 原地冻结复用，
  // 跳过高开销 selectLiveOverviewSnapshot 同步重算与卡片增删 DOM 抖动，同时保持 <AgentsCard key> 与快照同源，
  // 杜绝提前用新 sessionId 挂载旧 agents 导致门禁释放后历史子代理集体误播新建高亮与掉落动效。
  const frozenSnapshotRef = useRef<{
    readonly sessionId: string;
    readonly snapshot: ReturnType<typeof selectLiveOverviewSnapshot>;
  } | null>(null);
  const snapshotEntry = useMemo(() => {
    if (deferred && frozenSnapshotRef.current !== null) {
      return frozenSnapshotRef.current;
    }
    const next = selectLiveOverviewSnapshot({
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
    const entry = { sessionId: activeSessionId || sessionId || '', snapshot: next };
    frozenSnapshotRef.current = entry;
    return entry;
  }, [
    deferred,
    overviewView,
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
    t,
  ]);
  const snapshot = snapshotEntry.snapshot;

  const projectScope = useBoardRepositories(deferred);
  const handleCollapseToPill = useCallback(() => {
    onOverlayCompactChange?.(true);
  }, [onOverlayCompactChange]);

  const projectNode = (
    <ProjectContextCard
      project={snapshot.project}
      git={snapshot.git}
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

  const agentsNode = (
    <AgentsCard
      key={snapshotEntry.sessionId || sessionId}
      agents={snapshot.agentsAndWatchers}
      activeSubagentId={activeSubagentId}
      onFocusSession={handleFocusSubSession}
      onInspectSubagent={handleInspectSubagent}
      onCancelExternalSubagent={handleCancelExternalSubagent}
      boardVisible={visible}
      embedded={embedded}
      overlay={overlay}
    />
  );

  const terminalsNode = (
    <TerminalsCard
      terminals={snapshot.terminals}
      paneIdx={paneIdx}
      boardVisible={visible}
      embedded={embedded}
      overlay={overlay}
    />
  );

  const deliverablesNode = (
    <DeliverablesCard
      items={snapshot.deliverables}
      typesCatalog={artifactTypesCatalog}
      paneIdx={paneIdx}
      embedded={embedded}
      overlay={overlay}
    />
  );

  const isDraggingCompatiblePlugin = Boolean(
    activeLabelDrag?.phase === 'dragging' &&
      isCompatibleBoardStatusDrag(activeLabelDrag.source, plugins, rightSidePluginSlots),
  );

  const statusNode = (
    <PluginStatusCard
      items={snapshot.pluginStatuses}
      statusLimit={statusLimit}
      workspaceRoot={workspaceRoot}
      sessionId={activeSessionId || undefined}
      paneIdx={paneIdx}
      embedded={embedded}
      overlay={overlay}
    />
  );

  const cards: Record<BoardCardId, React.ReactNode> = {
    agents: snapshot.agentsAndWatchers.totalCount ? agentsNode : null,
    terminals: snapshot.terminals.length ? terminalsNode : null,
    status: snapshot.pluginStatuses.length || isDraggingCompatiblePlugin ? statusNode : null,
    deliverables: snapshot.deliverables.length ? deliverablesNode : null,
  };
  const ids = order.filter((id) => cards[id] !== null);
  const { displayIds, draggingId, preview, ...sortEvents } = useBoardSort(ids);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  // 区分「session-switch 原地轻隐恢复」与「正常侧滑展开」，并在门禁释放后 300ms 收敛窗内
  // 对异步新到达分卡沿用原地轻显（x: 0），杜绝顶部原位柔显而下方新卡从窗外 +388px 甩入的割裂抽搐（P1-1 / P1-2）。
  const wasDeferredRef = useRef(deferred);
  const deferredRecoverUntilRef = useRef(0);
  const justRecoveredFromDeferred = !deferred && wasDeferredRef.current;
  const withinDeferredRecoverWindow =
    !deferred && (justRecoveredFromDeferred || Date.now() <= deferredRecoverUntilRef.current);
  useEffect(() => {
    if (!deferred && wasDeferredRef.current) {
      deferredRecoverUntilRef.current = Date.now() + 300;
    } else if (deferred) {
      deferredRecoverUntilRef.current = 0;
    }
    wasDeferredRef.current = deferred;
  }, [deferred]);

  const wrapCard = (id: BoardCardId | 'project', index: number) => {
    const node = id === 'project' ? projectNode : cards[id];
    const key = id === 'project' ? undefined : id;
    const isDraggedPlaceholder = key !== undefined && draggingId === key;

    if (embedded) {
      return (
        <div
          key={id}
          data-board-key={key}
          className={`relative min-w-0 rounded-lg ${isDraggedPlaceholder ? 'board-card-drag-placeholder' : ''}`}
        >
          {node}
        </div>
      );
    }

    const delay = computeStaggerDelaySec(
      visible ? index : displayIds.length - index,
      CHOREO_STAGGER_BOARD_CARD_SEC,
    );
    const offscreenX = (floatingWidthPx ?? 356) + 32;
    const hidden = { opacity: 0, x: effectiveMotionMode === 'full' ? offscreenX : 0 };
    const inPlaceHidden = { opacity: 0, x: 0 };
    const isDeferredHide = visible && deferred;
    const animateTarget = isDeferredHide
      ? inPlaceHidden
      : visible
        ? { opacity: 1, x: 0 }
        : hidden;
    const transition = isDeferredHide
      ? effectiveMotionMode === 'off'
        ? TRANSITION_INSTANT
        : { duration: 0.1, ease: EASE_MICRO }
      : visible && withinDeferredRecoverWindow
        ? effectiveMotionMode === 'off'
          ? TRANSITION_INSTANT
          : effectiveMotionMode === 'reduced'
            ? { duration: 0.11, ease: 'easeOut' as const }
            : { duration: 0.18, ease: EASE_OUT_EXPO, delay }
        : resolveVelvetTransition(
            resolvedMotionMode,
            visible ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS,
            {
              delaySec: delay,
              isWindowVisible,
              dragging: draggingWidth,
            },
          );
    return (
      <m.div
        key={id}
        data-board-key={key}
        initial={
          visible && !deferred && effectiveMotionMode !== 'off'
            ? withinDeferredRecoverWindow
              ? inPlaceHidden
              : hidden
            : false
        }
        animate={animateTarget}
        transition={transition}
        className={`min-w-0 rounded-xl ${isDraggedPlaceholder ? 'board-card-drag-placeholder' : ''}`}
      >
        {node}
      </m.div>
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
      overviewBase.pendingApprovals.length > 0 ||
      snapshot.agentsAndWatchers.subAgents.some((a) => a.status === 'approval');
    const pillTitle = projectScope.projectName || snapshot.project.name;
    const pct = snapshot.project.contextPercent;
    const pillHidden = {
      opacity: 0,
      scale: effectiveMotionMode === 'full' ? 0.92 : 1,
      x: effectiveMotionMode === 'full' ? 24 : 0,
    };
    const pillDeferredHidden = { opacity: 0, scale: 1, x: 0 };
    const pillTransition =
      visible && deferred
        ? effectiveMotionMode === 'off'
          ? TRANSITION_INSTANT
          : { duration: 0.1, ease: EASE_MICRO }
        : resolveVelvetTransition(
            resolvedMotionMode,
            visible ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS,
            { isWindowVisible },
          );
    return (
      <m.button
        type="button"
        data-slot="floating-board-compact-pill"
        aria-label={t('board.expandFromPillAria')}
        title={t('board.expandFromPillTitle')}
        onClick={() => onOverlayCompactChange?.(false)}
        initial={visible && !deferred && effectiveMotionMode !== 'off' ? pillHidden : false}
        animate={visible ? (deferred ? pillDeferredHidden : { opacity: 1, scale: 1, x: 0 }) : pillHidden}
        transition={pillTransition}
        className={`board-card-overlay inline-flex h-9 max-w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-xs text-foreground transition-colors duration-150 hover:border-emphasis/45 focus-visible:outline-2 focus-visible:outline-primary ${
          visible && !deferred ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <Layers className="size-3.5 shrink-0 text-emphasis" aria-hidden="true" />
        <span className="max-w-[132px] truncate font-medium">{pillTitle}</span>
        {pct !== null ? (
          <>
            <span aria-hidden="true" className="h-3 w-px bg-border/80" />
            <span
              className={`font-mono text-[11px] font-medium tabular-nums ${
                pct >= 88 ? 'text-destructive' : pct >= 72 ? 'text-amber' : 'text-emphasis'
              }`}
            >
              {pct}%
            </span>
          </>
        ) : null}
        {hasPending || liveTotal > 0 ? (
          <>
            <span aria-hidden="true" className="h-3 w-px bg-border/80" />
            <span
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
    );
  }

  if (embedded) {
    return (
      <div
        {...sortEvents}
        data-slot="board-cards-stack"
        data-board-embedded="true"
        data-board-deferred={deferred ? 'true' : undefined}
        className={`flex min-w-0 flex-col gap-2 transition-opacity duration-100 ${
          deferred ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        {wrapCard('project', 0)}
        {displayIds.length > 0 ? (
          <div
            data-slot="board-activity-grid"
            className={
              displayIds.length === 1
                ? 'grid min-w-0 grid-cols-1 gap-2'
                : 'grid min-w-0 grid-cols-1 gap-2 @min-[600px]:grid-cols-2 @min-[600px]:items-start @min-[600px]:gap-2.5'
            }
          >
            {displayIds.map((id, index) => wrapCard(id, index + 1))}
          </div>
        ) : null}
        {preview}
      </div>
    );
  }

  return (
    <div
      {...sortEvents}
      data-slot="board-cards-stack"
      data-board-embedded="false"
      data-board-deferred={deferred ? 'true' : undefined}
      className={`flex min-w-0 flex-col gap-2.5 ${
        visible && !deferred ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      {wrapCard('project', 0)}
      {displayIds.map((id, index) => wrapCard(id, index + 1))}
      {preview}
    </div>
  );
});

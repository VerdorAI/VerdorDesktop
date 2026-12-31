/**
 * `[Renderer]` 外部只读子代理对话观察视图（`design/0038` · `BUG 0188`）。
 *
 * @remarks
 * 当用户点击右侧实况看板「智能体」条目或审批跳转进入外部子代理时，在当前会话主画布内平滑切入本视图：
 * - **高度复用主对话渲染与动效体系**：直接将外部子代理的同构 `TimelineItem[]` 组装为标准
 *   {@link TimelineTurn} 交由 {@link MessageTurn} 渲染，并接入与 {@link ChatTimeline} 完全同源的
 *   {@link useDelayedTransitionStage} + {@link createViewSwitchMotionPreset} + {@link runSequentialTimelineEntrance}
 *   三档入场编排（`full` 视口逐块顺序滑入、`reduced` 纯透明淡入、`off` 瞬态直出）；
 * - **单焦点审批与严格无对话框边界**：所有子代理的权限审批统一收口在主对话（Main）展示与裁决，
 *   本只读视图绝不渲染 `ApprovalDock` 或 `ComposerBar`，仅在存在待审批时于底部只读栏提示返回主对话处理。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { ArrowLeft, Bot, Cpu, Eye, Loader2, ShieldAlert, Square } from 'lucide-react';
import { CorridorColumn } from '@/app/layout/CorridorMotion';
import {
  completeConversationEntrance,
  DEFAULT_CONVERSATION_SETTLE_CAP_MS,
  notifyConversationDataReady,
  REDUCED_CONVERSATION_SETTLE_CAP_MS,
  useConversationEntranceGateSelector,
} from '@/app/layout/conversationEntranceGate';
import { ChatStageResizeHandles, useChatStageWidth } from '@/app/layout/chatStageWidth';
import { useMediaLightboxStore } from '@/components/common/mediaLightbox.store';
import { ScrollEdgeBlurFade } from '@/components/common/ScrollEdgeBlurFade';
import {
  buildSubagentTimelineTurn,
  formatSubagentModelPresentation,
  isAsyncSubagentSpawnTool,
  resolveSubagentEffectiveModel,
  type ExternalSubagentState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isBrowserAsyncRenderRuntime, useDelayedTransitionStage } from '@/lib/asyncRender';
import {
  CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  createSmoothBottomScrollController,
  evaluateAtBottomTransition,
  readScrollViewportMetrics,
  type ScrollViewportMetrics,
  type SmoothBottomScrollController,
} from '@/lib/autoScroll';
import { formatDurationMs } from '@/lib/format';
import {
  createViewSwitchMotionPreset,
  EASE_OUT_EXPO,
  resolveEffectiveMotionMode,
  resolveStreamScrollTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { MessageTurn } from './MessageTurn';
import {
  runSequentialTimelineEntrance,
  TIMELINE_SEQUENTIAL_ENTER_CAP_MS,
} from './sequentialTimelineEntrance';
import { TimelineHoverPlateHost } from './TimelineHoverPlateHost';

// ==============================
// 导出属性契约与只读对话观察视图
// ==============================

/** {@link SubagentConversationView} 组件属性。 */
export interface SubagentConversationViewProps {
  /** 待查看的外部子代理标识（L1 `childSessionId`、L2 `meta:<tcID>` 或 L3 派生 ID）。 */
  readonly subagentId: string;
  /** 返回顶层主对话或上级协作任务视图的回调。 */
  readonly onBack: () => void;
  /** 点击任意文件 Diff 计数时的跳转回调（透传给复用的 `MessageTurn`）。 */
  readonly onOpenDiff?: (filePath?: string) => void;
  /** 右侧悬浮实况看板处于独立占列模式时需让出的右侧占位宽度（像素）。 */
  readonly columnBoardReservePx?: number;
  /** 附加到根容器的样式类名。 */
  readonly className?: string;
}

const AGY_SHARDED_SUBAGENT_PATTERN = /^agy-subagent:.+:\d+$/;

function extractAliasParentToolCallId(cleanId: string): string {
  if (cleanId.startsWith('meta:')) {
    return cleanId.slice('meta:'.length).trim();
  }
  if (cleanId.startsWith('agy-subagent:')) {
    const rest = cleanId.slice('agy-subagent:'.length).trim();
    const colonIdx = rest.lastIndexOf(':');
    return colonIdx > 0 ? rest.slice(0, colonIdx).trim() : rest;
  }
  if (cleanId.startsWith('claude-task:')) {
    return cleanId.slice('claude-task:'.length).trim();
  }
  if (cleanId.startsWith('codex-collab:')) {
    return cleanId.slice('codex-collab:'.length).trim();
  }
  if (cleanId.startsWith('tool-')) {
    return cleanId.slice('tool-'.length).trim();
  }
  return '';
}

function deriveLogicalSubagentKey(
  sessionId: string | undefined,
  rawSubagentId: string,
  externalSubagent: ExternalSubagentState | null,
  parentTool: ToolCallTimelineItem | null,
): string {
  const cleanId = rawSubagentId.trim();
  const effectiveId = (externalSubagent?.subagentId || cleanId).trim();
  // 多实例分片（如 swarm worker-1 / worker-2）保留完整分片 ID 以区分不同 worker 切换动画。
  const anchor = AGY_SHARDED_SUBAGENT_PATTERN.test(effectiveId)
    ? effectiveId
    : AGY_SHARDED_SUBAGENT_PATTERN.test(cleanId)
      ? cleanId
      : (
          parentTool?.toolCallId ||
          externalSubagent?.parentToolCallId ||
          extractAliasParentToolCallId(cleanId) ||
          effectiveId
        ).trim();
  return `${sessionId || 'none'}::${anchor || 'subagent'}`;
}

function resolveSubagentContext(
  items: readonly { readonly kind: string }[],
  externalSubagents: readonly ExternalSubagentState[],
  subagentId: string,
): {
  readonly externalSubagent: ExternalSubagentState | null;
  readonly parentTool: ToolCallTimelineItem | null;
} {
  const cleanId = subagentId.trim();
  const candidates: ToolCallTimelineItem[] = [];
  for (const item of items) {
    if (item.kind === 'tool_call') {
      candidates.push(item as ToolCallTimelineItem);
    }
  }
  for (const sub of externalSubagents) {
    for (const item of sub.items) {
      if (item.kind === 'tool_call') {
        candidates.push(item as ToolCallTimelineItem);
      }
    }
  }

  let matchedSub = externalSubagents.find((item) => item.subagentId === cleanId) ?? null;

  // 若视图由 meta:<tcID> / agy-subagent:<tcID> / claude-task:<tcID> / codex-collab:<tcID> 打开，
  // 而后端随后已归并到关联同一 parentToolCallId 的规范子代理，无缝切换跟踪。
  const aliasTcId = extractAliasParentToolCallId(cleanId);
  if (!matchedSub && aliasTcId) {
    matchedSub =
      externalSubagents.find(
        (item) => item.parentToolCallId === aliasTcId || item.subagentId === cleanId,
      ) ?? null;
  }

  const findTool = (ext: ExternalSubagentState | null): ToolCallTimelineItem | null => {
    for (const tool of candidates) {
      if (tool.linkedSubagentId === cleanId) return tool;
      if (ext?.subagentId && tool.linkedSubagentId === ext.subagentId) return tool;
      if (tool.activity.subagent?.childId === cleanId) return tool;
      if (ext?.subagentId && tool.activity.subagent?.childId === ext.subagentId) return tool;
      if (tool.id === cleanId || tool.toolCallId === cleanId) return tool;
      if (ext?.parentToolCallId && tool.toolCallId === ext.parentToolCallId) return tool;
      if (aliasTcId && tool.toolCallId === aliasTcId) return tool;
    }
    return null;
  };

  const parentTool = findTool(matchedSub);

  // 若视图以 L3 父工具 ID（如 tool-tc-1）打开，随后升级出 L1/L2/合成 externalSubagent，通过父工具关联自动命中。
  if (!matchedSub && parentTool) {
    const linkedIds = [
      parentTool.linkedSubagentId,
      parentTool.activity.subagent?.childId,
      parentTool.toolCallId ? `meta:${parentTool.toolCallId}` : '',
      parentTool.toolCallId ? `agy-subagent:${parentTool.toolCallId}` : '',
      parentTool.toolCallId ? `claude-task:${parentTool.toolCallId}` : '',
      parentTool.toolCallId ? `codex-collab:${parentTool.toolCallId}` : '',
    ].filter((v): v is string => Boolean(v && v.trim()));
    matchedSub =
      externalSubagents.find(
        (item) =>
          linkedIds.includes(item.subagentId) ||
          (Boolean(parentTool.toolCallId) && item.parentToolCallId === parentTool.toolCallId),
      ) ?? null;
  }

  return {
    externalSubagent: matchedSub,
    parentTool,
  };
}

/**
 * `[Renderer]` 复用主对话渲染管线与视图切换动效编排的外部子代理只读观察界面（无输入对话框）。
 */
export function SubagentConversationView({
  subagentId,
  onBack,
  onOpenDiff,
  columnBoardReservePx = 0,
  className,
}: SubagentConversationViewProps) {
  const { t } = useAppTranslation('chat');
  const view = useSessionStore((s) => s.view);
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);
  const snapshotHydrationEpoch = useSessionStore((s) => s.snapshotHydrationEpoch);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const [cancelling, setCancelling] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = React.useRef(false);

  const { externalSubagent, parentTool } = React.useMemo(
    () => resolveSubagentContext(view.items, view.externalSubagents, subagentId),
    [subagentId, view.externalSubagents, view.items],
  );

  const effectiveSubagentId = externalSubagent?.subagentId || subagentId;
  const logicalSubagentKey = React.useMemo(
    () => deriveLogicalSubagentKey(view.session?.sessionId, subagentId, externalSubagent, parentTool),
    [externalSubagent, parentTool, subagentId, view.session?.sessionId],
  );

  const isParentTurnRunning = React.useMemo(() => {
    if (view.turnStatus !== 'TURN_STATUS_RUNNING') return false;
    const toolTurnId = (parentTool?.turnId || '').trim();
    if (!toolTurnId) return true;
    return !view.committedTurns.some(
      (turn) => turn.turnId === toolTurnId && turn.status !== 'running',
    );
  }, [parentTool?.turnId, view.committedTurns, view.turnStatus]);

  const subTurn = React.useMemo(
    () =>
      buildSubagentTimelineTurn({
        subagentId: effectiveSubagentId,
        externalSubagent,
        parentTool,
        isParentTurnRunning,
      }),
    [effectiveSubagentId, externalSubagent, isParentTurnRunning, parentTool],
  );

  // 对齐 ActiveTurnTail：切入运行中 SubAgent 首帧及后续快照刷新时将已有条目记入 hydratedItemIds 与 animatedStepIds，
  // 确保外层顺序滑入与内层因果步进/流式高斯模糊不发生双动画叠加；切入后流式新到步骤与新增正文仍正常播放动画。
  const hydratedSnapshotRef = React.useRef<{
    key: string;
    capturedInitial: boolean;
    lastCapturedEpoch: number;
    ids: Set<string>;
    animatedStepIds: Set<string>;
  }>({
    key: logicalSubagentKey,
    capturedInitial: false,
    lastCapturedEpoch: -1,
    ids: new Set(),
    animatedStepIds: new Set(),
  });
  if (hydratedSnapshotRef.current.key !== logicalSubagentKey) {
    hydratedSnapshotRef.current = {
      key: logicalSubagentKey,
      capturedInitial: false,
      lastCapturedEpoch: -1,
      ids: new Set(),
      animatedStepIds: new Set(),
    };
  }
  if (
    !loadingSnapshot &&
    (!hydratedSnapshotRef.current.capturedInitial ||
      hydratedSnapshotRef.current.lastCapturedEpoch !== snapshotHydrationEpoch)
  ) {
    hydratedSnapshotRef.current.capturedInitial = true;
    hydratedSnapshotRef.current.lastCapturedEpoch = snapshotHydrationEpoch;
    for (const item of subTurn.items) {
      if (!item.id) continue;
      hydratedSnapshotRef.current.ids.add(item.id);
      if (item.kind === 'thinking' || item.kind === 'tool_call') {
        hydratedSnapshotRef.current.animatedStepIds.add(item.id);
      }
    }
  }
  const hydratedItemIds = hydratedSnapshotRef.current.ids;
  const animatedStepIds = hydratedSnapshotRef.current.animatedStepIds;

  const subApprovals = React.useMemo(
    () =>
      view.pendingApprovals.filter(
        (approval) =>
          (approval.subagentId &&
            (approval.subagentId === subagentId ||
              approval.subagentId === effectiveSubagentId)) ||
          (parentTool && approval.toolCallId === parentTool.toolCallId),
      ),
    [effectiveSubagentId, parentTool, subagentId, view.pendingApprovals],
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const uiState = useUiStore.getState();
      if (
        useMediaLightboxStore.getState().open ||
        uiState.hoverCardOpenCount > 0 ||
        uiState.popoverOpenCount > 0 ||
        uiState.modalOpenCount > 0 ||
        uiState.commandPaletteOpen ||
        uiState.diagnosticsModalOpen ||
        uiState.settingsModalOpen
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const rawState = (externalSubagent?.state || '').trim().toLowerCase();
  const isApproval = rawState === 'requires_action' || subApprovals.length > 0;
  const isRunning =
    !isApproval &&
    (rawState === 'running' ||
      rawState === 'in_progress' ||
      rawState === 'pending' ||
      rawState === 'active' ||
      rawState === 'starting' ||
      ((!externalSubagent || rawState === '') &&
        (parentTool?.status === 'running' ||
          (isParentTurnRunning &&
            (parentTool == null ||
              (!parentTool.isError &&
                isAsyncSubagentSpawnTool(parentTool.toolName, parentTool.inputJson)))))));
  const isCancelled = rawState === 'cancelled' || rawState === 'canceled';
  const isFailed = rawState === 'failed' || rawState === 'error' || Boolean(parentTool?.isError);
  const isUnknown = !isApproval && !isRunning && !isCancelled && !isFailed && rawState === 'unknown';
  const isLive = isRunning || isApproval;

  // 接入与 ChatTimeline 同源的视图切换状态机与顺序滑入编排（spec/0008 · spec/0020 · BUG 0188）。
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const isEntranceGatedForSession = useConversationEntranceGateSelector((snap) =>
    Boolean(activeSessionId && snap.active && snap.sessionId === activeSessionId),
  );
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const viewSwitchPreset = React.useMemo(
    () => createViewSwitchMotionPreset(resolvedMotionMode, isWindowVisible),
    [isWindowVisible, resolvedMotionMode],
  );
  const subagentTransition = useDelayedTransitionStage(logicalSubagentKey, {
    ready: true,
    motionMode: effectiveMotionMode,
    enableExit: false,
    skipInitialEnter: false,
    enterDurationMs:
      effectiveMotionMode === 'full' ? TIMELINE_SEQUENTIAL_ENTER_CAP_MS : undefined,
  });

  // 若从非对话页返回时直接落入外部子代理视图（未挂载 ChatTimeline），同步上报就绪并在入场落稳后释放右侧门禁（P0-3）。
  React.useEffect(() => {
    if (!isEntranceGatedForSession || !activeSessionId) return;
    notifyConversationDataReady(activeSessionId, {
      maxSettleMs:
        effectiveMotionMode === 'off'
          ? 16
          : effectiveMotionMode === 'reduced'
            ? REDUCED_CONVERSATION_SETTLE_CAP_MS
            : DEFAULT_CONVERSATION_SETTLE_CAP_MS,
    });
    if (subagentTransition.stage === 'idle') {
      completeConversationEntrance(activeSessionId);
    }
  }, [
    activeSessionId,
    effectiveMotionMode,
    isEntranceGatedForSession,
    subagentTransition.stage,
  ]);

  const lastSequentialEnterEpochRef = React.useRef(0);
  const isLiveRef = React.useRef(isLive);
  isLiveRef.current = isLive;
  const prevViewportMetricsRef = React.useRef<ScrollViewportMetrics | null>(null);
  const userScrollUpUntilRef = React.useRef(0);
  const lastTouchYRef = React.useRef<number | null>(null);
  const smoothMotionModeRef = React.useRef(resolvedMotionMode);
  smoothMotionModeRef.current = resolvedMotionMode;
  const smoothWindowVisibleRef = React.useRef(isWindowVisible);
  smoothWindowVisibleRef.current = isWindowVisible;
  const smoothFollowerRef = React.useRef<SmoothBottomScrollController | null>(null);
  if (smoothFollowerRef.current === null) {
    smoothFollowerRef.current = createSmoothBottomScrollController({
      onProgress: (metrics) => {
        prevViewportMetricsRef.current = metrics;
      },
      onUserInterrupted: (el) => {
        prevViewportMetricsRef.current = readScrollViewportMetrics(el);
        userScrolledUpRef.current = true;
      },
    });
  }

  React.useEffect(
    () => () => {
      smoothFollowerRef.current?.cancel();
    },
    [],
  );

  React.useEffect(() => {
    smoothFollowerRef.current?.cancel();
    prevViewportMetricsRef.current = null;
    userScrollUpUntilRef.current = 0;
  }, [logicalSubagentKey]);

  React.useEffect(() => {
    const follower = smoothFollowerRef.current;
    if (!follower) return;
    if (effectiveMotionMode !== 'full' && follower.isChasing()) {
      follower.cancel();
      const viewport = scrollRef.current;
      if (
        viewport &&
        isLiveRef.current &&
        !userScrolledUpRef.current &&
        performance.now() > userScrollUpUntilRef.current
      ) {
        viewport.scrollTop = viewport.scrollHeight;
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
      }
    }
  }, [effectiveMotionMode]);

  React.useLayoutEffect(() => {
    const enterEpoch = subagentTransition.enterEpoch;
    if (
      !subagentTransition.showContent ||
      subagentTransition.stage !== 'entering' ||
      enterEpoch <= 0
    ) {
      return undefined;
    }
    if (lastSequentialEnterEpochRef.current === enterEpoch) {
      return undefined;
    }

    const viewport = scrollRef.current;
    if (!viewport) return undefined;

    lastSequentialEnterEpochRef.current = enterEpoch;
    userScrolledUpRef.current = false;
    userScrollUpUntilRef.current = 0;
    smoothFollowerRef.current?.cancel();

    // 切入或切换 SubAgent 首帧先同步重置滚动条（运行态吸底、已完结置顶），杜绝跨子代理残留旧 scrollTop。
    viewport.scrollTop = isLiveRef.current ? viewport.scrollHeight : 0;
    prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);

    if (effectiveMotionMode !== 'full') {
      return undefined;
    }

    let completedNormally = false;
    const cleanup = runSequentialTimelineEntrance(viewport, {
      motionMode: effectiveMotionMode,
      onComplete: () => {
        completedNormally = true;
        subagentTransition.markEnterSettled(enterEpoch);
      },
    });
    return () => {
      cleanup();
      if (!completedNormally && lastSequentialEnterEpochRef.current === enterEpoch) {
        lastSequentialEnterEpochRef.current = 0;
      }
    };
  }, [
    effectiveMotionMode,
    logicalSubagentKey,
    subagentTransition.enterEpoch,
    subagentTransition.markEnterSettled,
    subagentTransition.showContent,
    subagentTransition.stage,
  ]);

  const followBottomSmoothly = React.useCallback(
    (viewport: HTMLDivElement, preReadMetrics?: ScrollViewportMetrics) => {
      if (!isLiveRef.current || userScrolledUpRef.current) return;
      if (performance.now() <= userScrollUpUntilRef.current) return;
      const metrics = preReadMetrics ?? readScrollViewportMetrics(viewport);
      const startedSmooth = smoothFollowerRef.current?.followToBottom(viewport, {
        mode: smoothMotionModeRef.current,
        isWindowVisible: smoothWindowVisibleRef.current,
        metrics,
      });
      prevViewportMetricsRef.current = startedSmooth ? metrics : readScrollViewportMetrics(viewport);
    },
    [],
  );

  // 处于运行态且用户未主动上翻历史时，新流式步骤或文本自动换行到达保持丝绒平滑吸底。
  const liveTailVersion = `${subTurn.items.length}:${externalSubagent?.latestText.length ?? 0}`;
  React.useEffect(() => {
    if (typeof ResizeObserver !== 'undefined' || !isLive || userScrolledUpRef.current) return;
    const viewport = scrollRef.current;
    if (!viewport) return;
    followBottomSmoothly(viewport);
  }, [followBottomSmoothly, isLive, liveTailVersion, logicalSubagentKey]);

  // 监听子代理运行态内容列高度增长（含 StreamPacer 自动换行撑高），丝滑平滑追底。
  React.useLayoutEffect(() => {
    if (!isLive || !subagentTransition.showContent || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const viewport = scrollRef.current;
    if (!viewport) return undefined;
    const contentEl = viewport.querySelector<HTMLElement>('[data-slot="subagent-view-column"]');

    const observer = new ResizeObserver(() => {
      if (!isLiveRef.current || userScrolledUpRef.current) return;
      if (performance.now() <= userScrollUpUntilRef.current) return;
      const prevMetrics = prevViewportMetricsRef.current;
      const nextMetrics = readScrollViewportMetrics(viewport);
      const clientShrank =
        prevMetrics !== null && nextMetrics.clientHeight < prevMetrics.clientHeight - 1;
      if (clientShrank) {
        smoothFollowerRef.current?.cancel();
        viewport.scrollTop = viewport.scrollHeight;
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
        return;
      }
      followBottomSmoothly(viewport, nextMetrics);
    });
    observer.observe(viewport);
    if (contentEl) {
      observer.observe(contentEl);
    }
    return () => observer.disconnect();
  }, [followBottomSmoothly, isLive, logicalSubagentKey, subagentTransition.showContent]);

  const handleWheel = React.useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    if (event.deltaY < 0) {
      userScrollUpUntilRef.current = performance.now() + 260;
      smoothFollowerRef.current?.cancel();
    } else if (event.deltaY > 0) {
      userScrollUpUntilRef.current = 0;
    }
  }, []);

  const handleTouchStart = React.useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    lastTouchYRef.current = event.touches[0]?.clientY ?? null;
  }, []);

  const handleTouchMove = React.useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    const nextY = event.touches[0]?.clientY;
    if (nextY === undefined) return;
    if (lastTouchYRef.current !== null && nextY > lastTouchYRef.current + 2) {
      userScrollUpUntilRef.current = performance.now() + 260;
      smoothFollowerRef.current?.cancel();
    }
    lastTouchYRef.current = nextY;
  }, []);

  const handlePointerDownCapture = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (event.clientX >= rect.right - 16 && event.clientX <= rect.right) {
      userScrollUpUntilRef.current = performance.now() + 260;
      smoothFollowerRef.current?.cancel();
    }
  }, []);

  const handleKeyDownCapture = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'PageUp' && event.key !== 'Home') return;
    userScrollUpUntilRef.current = performance.now() + 260;
    smoothFollowerRef.current?.cancel();
  }, []);

  const handleScroll = React.useCallback(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const userScrollUpIntent = performance.now() <= userScrollUpUntilRef.current;
    if (
      !userScrollUpIntent &&
      !userScrolledUpRef.current &&
      smoothFollowerRef.current?.isOwnScrollPosition(viewport.scrollTop)
    ) {
      return;
    }
    const nextMetrics = readScrollViewportMetrics(viewport);
    const isSmoothChasingBottom =
      !userScrollUpIntent && Boolean(smoothFollowerRef.current?.isChasing());
    const transition = evaluateAtBottomTransition({
      prevAtBottom: !userScrolledUpRef.current,
      prevMetrics: prevViewportMetricsRef.current,
      nextMetrics,
      thresholdPx: CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
      userScrollUpIntent,
      isSmoothChasingBottom,
    });

    if (userScrollUpIntent || !transition.atBottom) {
      smoothFollowerRef.current?.cancel();
    }

    if (transition.shouldReassertBottom && isLiveRef.current) {
      if (
        resolveStreamScrollTransition(
          smoothMotionModeRef.current,
          smoothWindowVisibleRef.current,
        ) !== null
      ) {
        smoothFollowerRef.current?.followToBottom(viewport, {
          mode: smoothMotionModeRef.current,
          isWindowVisible: smoothWindowVisibleRef.current,
        });
      } else {
        smoothFollowerRef.current?.cancel();
        viewport.scrollTop = viewport.scrollHeight;
      }
      prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
    } else {
      prevViewportMetricsRef.current = nextMetrics;
    }

    userScrolledUpRef.current = !transition.atBottom;
  }, []);

  const statusText = isApproval
    ? t('subagent.statusApproval')
    : isRunning
      ? t('subagent.statusRunning')
      : isCancelled
        ? t('subagent.statusCancelled')
        : isFailed
          ? t('subagent.statusFailed')
          : isUnknown
            ? t('subagent.statusUnknown')
            : t('subagent.statusCompleted');

  const roleTitle =
    externalSubagent?.title?.trim() ||
    parentTool?.activity.subagent?.role?.trim() ||
    parentTool?.activity.subagent?.agentType?.trim() ||
    t('subagent.defaultRole');
  const agentType = parentTool?.activity.subagent?.agentType?.trim() || '';
  const typeTag =
    agentType && agentType.toLowerCase() !== roleTitle.toLowerCase() ? agentType : '';
  const parentTitle = view.session?.title?.trim() || t('subagent.defaultParent');
  const isParentSubSession = Boolean(
    (view.session?.parentSessionId || '').trim() || (view.session?.subsessionDepth ?? 0) > 0,
  );
  const backLabel = isParentSubSession ? t('subagent.backToSubsession') : t('subagent.backToMain');
  const canCancel = Boolean(externalSubagent?.canCancel && isLive);
  const durationLabel =
    !isLive && parentTool?.durationMs ? formatDurationMs(parentTool.durationMs) : '';

  // 解析并格式化子代理所用模型（Daemon 权威上报 > 委派入参显式指定 > 同引擎继承兜底；未知诚实隐藏）。
  const resolvedModel = React.useMemo(
    () =>
      resolveSubagentEffectiveModel({
        externalSubagent,
        parentTool,
        session: view.session,
        configOptions: view.configOptions,
      }),
    [externalSubagent, parentTool, view.configOptions, view.session],
  );
  const modelPresentation = React.useMemo(
    () =>
      formatSubagentModelPresentation({
        modelId: resolvedModel.modelId,
        modelProvider: resolvedModel.modelProvider,
        configOptions: view.configOptions,
      }),
    [resolvedModel.modelId, resolvedModel.modelProvider, view.configOptions],
  );
  const modelTooltip = modelPresentation
    ? resolvedModel.inherited
      ? `${modelPresentation.fullTitle} · ${t('subagent.modelInheritedHint')}`
      : modelPresentation.fullTitle
    : '';

  const handleCancel = React.useCallback(async () => {
    if (!externalSubagent || !externalSubagent.canCancel || cancelling) return;
    setCancelling(true);
    try {
      await useSessionStore
        .getState()
        .cancelExternalSubagent(externalSubagent.subagentId, view.session?.sessionId);
      useUiStore.getState().pushToast(t('subagent.cancelRequestedToast', { role: roleTitle }));
    } catch (err) {
      useUiStore
        .getState()
        .pushToast(
          t('subagent.cancelFailedToast', {
            error: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
    } finally {
      setCancelling(false);
    }
  }, [cancelling, externalSubagent, roleTitle, t, view.session?.sessionId]);

  const reserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      columnBoardReservePx > 0
        ? { paddingRight: `${columnBoardReservePx + 24}px` }
        : undefined,
    [columnBoardReservePx],
  );

  const { maxWidthStyle: stageMaxWidthStyle } = useChatStageWidth({
    columnBoardReservePxOverride: columnBoardReservePx,
  });

  const hasVisibleBody = subTurn.items.length > 0;
  const hasRichProgress = subTurn.items.some((entry) => entry.kind !== 'user');
  const hasPendingApprovalsInMain = subApprovals.length > 0;

  const useReducedStageFade =
    effectiveMotionMode === 'reduced' && subagentTransition.stage === 'entering';
  const stageInitial = useReducedStageFade ? viewSwitchPreset.enter.initial : false;
  const stageAnimateTarget = useReducedStageFade
    ? viewSwitchPreset.enter.animate
    : { opacity: 1, y: 0 };
  const stageTransition = useReducedStageFade
    ? viewSwitchPreset.enter.transition
    : { duration: 0 };

  const browserRuntime = isBrowserAsyncRenderRuntime();
  const headerInitial =
    !browserRuntime
      ? false
      : effectiveMotionMode === 'full'
        ? { opacity: 0, y: -4 }
        : effectiveMotionMode === 'reduced'
          ? { opacity: 0 }
          : false;
  const footerInitial =
    !browserRuntime
      ? false
      : effectiveMotionMode === 'full'
        ? { opacity: 0, y: 6 }
        : effectiveMotionMode === 'reduced'
          ? { opacity: 0 }
          : false;
  const chromeTransition =
    effectiveMotionMode === 'full'
      ? { duration: 0.18, ease: EASE_OUT_EXPO }
      : effectiveMotionMode === 'reduced'
        ? { duration: 0.11, ease: 'easeOut' as const }
        : { duration: 0 };

  return (
    <div
      data-slot="subagent-conversation-view"
      data-subagent-id={subagentId}
      data-transition-stage={subagentTransition.stage}
      className={cn('relative flex h-full min-h-0 flex-1 flex-col', className)}
    >
      {/* 顶部返回与面包屑状态条（仅随容器首次挂载轻量入场，SubAgent 间切换保持稳态不闪烁） */}
      <m.header
        data-slot="subagent-view-header"
        initial={headerInitial}
        animate={{ opacity: 1, y: 0 }}
        transition={chromeTransition}
        style={reserveStyle}
        className="shrink-0 select-none border-b border-border/50 bg-transparent px-6 py-2.5"
      >
        <CorridorColumn
          style={stageMaxWidthStyle}
          className="mx-auto flex w-full items-center justify-between gap-3"
        >
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <button
              type="button"
              data-slot="subagent-back-btn"
              onClick={onBack}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12.5px] font-medium text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{backLabel}</span>
            </button>

            <span className="text-border" aria-hidden="true">
              /
            </span>

            <span className="hidden max-w-[10rem] truncate text-muted-foreground sm:inline">
              {parentTitle}
            </span>

            <span className="hidden text-border sm:inline" aria-hidden="true">
              /
            </span>

            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              {isRunning ? (
                <Loader2 className="size-3.5 shrink-0 spin-slow text-emphasis" strokeWidth={1.75} />
              ) : (
                <Bot
                  className={cn(
                    'size-3.5 shrink-0',
                    isApproval ? 'text-amber' : isFailed ? 'text-destructive' : 'text-emphasis',
                  )}
                  strokeWidth={1.75}
                />
              )}
              <span data-slot="subagent-view-title" className="truncate">
                {roleTitle}
              </span>
            </span>

            {typeTag ? (
              <span className="shrink-0 rounded-md bg-muted/75 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {typeTag}
              </span>
            ) : null}

            {modelPresentation ? (
              <span
                data-slot="subagent-view-model"
                data-model-id={resolvedModel.modelId}
                data-model-inherited={resolvedModel.inherited ? 'true' : undefined}
                title={modelTooltip}
                aria-label={t('subagent.modelAria', { model: modelPresentation.label })}
                className="inline-flex max-w-[13rem] min-w-0 shrink items-center gap-1 rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
              >
                <Cpu className="size-3 shrink-0 text-muted-foreground/85" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">{modelPresentation.label}</span>
              </span>
            ) : null}

            <span
              data-slot="subagent-view-status"
              data-subagent-state={
                isApproval
                  ? 'approval'
                  : isRunning
                    ? 'running'
                    : isCancelled
                      ? 'cancelled'
                      : isFailed
                        ? 'failed'
                        : isUnknown
                          ? 'unknown'
                          : 'completed'
              }
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium tabular',
                isApproval
                  ? 'bg-amber/12 text-amber'
                  : isRunning
                    ? 'bg-emphasis/10 text-emphasis'
                    : isFailed
                      ? 'bg-destructive/10 text-destructive'
                      : 'bg-muted/75 text-muted-foreground',
              )}
            >
              {isLive ? (
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    effectiveMotionMode === 'full' && 'animate-pulse',
                    isApproval ? 'bg-amber' : 'bg-primary',
                  )}
                  aria-hidden="true"
                />
              ) : null}
              <span>{durationLabel ? `${statusText} · ${durationLabel}` : statusText}</span>
            </span>
          </div>

          {canCancel ? (
            <button
              type="button"
              data-slot="subagent-view-cancel-btn"
              disabled={cancelling}
              onClick={() => void handleCancel()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1 text-[12px] font-medium text-destructive tx-fast hover:bg-destructive/15 disabled:opacity-50"
            >
              <Square className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{cancelling ? t('subagent.cancelling') : t('subagent.cancel')}</span>
            </button>
          ) : null}
        </CorridorColumn>
      </m.header>

      {/* 中间对话阅读廊：100% 复用主对话 MessageTurn 渲染管线与顺序滑入编排 */}
      <div className="isolate relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <m.div
          key={`subagent-stage:${logicalSubagentKey}`}
          data-slot="subagent-stage-motion"
          data-stage={subagentTransition.stage}
          initial={stageInitial}
          animate={stageAnimateTarget}
          transition={stageTransition}
          onAnimationComplete={() => {
            if (useReducedStageFade) {
              subagentTransition.markEnterSettled();
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div
            ref={scrollRef}
            data-slot="subagent-view-scroll"
            style={{ ...reserveStyle, overflowAnchor: 'none' }}
            data-timeline-scroll
            onScroll={handleScroll}
            onWheel={handleWheel}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onPointerDownCapture={handlePointerDownCapture}
            onKeyDownCapture={handleKeyDownCapture}
            className="verdor-floating-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-6 py-6"
          >
            <CorridorColumn
              style={stageMaxWidthStyle}
              className="mx-auto w-full"
            >
              <TimelineHoverPlateHost className="w-full">
                <div data-slot="subagent-view-column" className="w-full space-y-3">
                {hasVisibleBody ? (
                  <MessageTurn
                    key={logicalSubagentKey}
                    turn={subTurn}
                    isActiveTurn={isLive}
                    isLatestTurn
                    isHydrated={!isLive}
                    hydratedItemIds={hydratedItemIds}
                    hydratedSyncEpoch={snapshotHydrationEpoch}
                    animatedStepIds={animatedStepIds}
                    capabilities={view.capabilities}
                    onOpenDiff={onOpenDiff}
                    canFork={false}
                    canRollback={false}
                    canRollbackFiles={false}
                  />
                ) : (
                  <div className="select-none rounded-xl border border-border/70 bg-card/70 px-5 py-6 text-center text-[13px] text-muted-foreground">
                    {isLive ? t('subagent.initializing') : t('subagent.noRecords')}
                  </div>
                )}

                {isLive ? (
                  <div
                    data-slot="subagent-live-progress"
                    className="flex select-none items-center gap-2 text-[12.5px] text-muted-foreground"
                  >
                    <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
                    <span>
                      {hasRichProgress
                        ? t('subagent.liveProgressRich')
                        : t('subagent.liveProgressStarting')}
                    </span>
                  </div>
                ) : null}
                </div>
              </TimelineHoverPlateHost>
            </CorridorColumn>
          </div>
        </m.div>
        <ScrollEdgeBlurFade
          scrollRef={scrollRef}
          observeKey={`${logicalSubagentKey}:${subagentTransition.stage}`}
          rightInsetPx={10}
        />
      </div>

      {/* 底部只读提示栏：严格无对话框 / 无输入舱；有待审批时引导回到主对话统一裁决 */}
      <m.footer
        data-slot="subagent-readonly-footer"
        initial={footerInitial}
        animate={{ opacity: 1, y: 0 }}
        transition={chromeTransition}
        style={reserveStyle}
        className="shrink-0 select-none px-6 pb-4 pt-2"
      >
        <CorridorColumn
          style={stageMaxWidthStyle}
          className={cn(
            'mx-auto flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-[12px] shadow-xs',
            hasPendingApprovalsInMain
              ? 'border-amber/40 bg-amber/10 text-foreground'
              : 'border-border/75 bg-card/90 text-muted-foreground',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {hasPendingApprovalsInMain ? (
              <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Eye className="size-3.5 shrink-0 text-muted-foreground/85" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="truncate">
              {hasPendingApprovalsInMain
                ? t('subagent.approvalsRedirect', { count: subApprovals.length })
                : t('subagent.readonlyNotice')}
            </span>
          </div>
          <button
            type="button"
            data-slot="subagent-footer-back-btn"
            onClick={onBack}
            className={cn(
              'shrink-0 cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium tx-fast',
              hasPendingApprovalsInMain
                ? 'bg-primary text-primary-foreground hover:opacity-90'
                : 'text-emphasis hover:bg-emphasis/10',
            )}
          >
            {hasPendingApprovalsInMain ? t('subagent.gotoMainApproval') : backLabel}
          </button>
        </CorridorColumn>
      </m.footer>

      <ChatStageResizeHandles columnBoardReservePx={columnBoardReservePx} />
    </div>
  );
}

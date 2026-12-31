/**
 * `[Renderer]` 主对话滚动时间轴画布组件模块（单层文档流虚拟化、流式尾部隔离、检查点回退与自动吸底）。
 *
 * @remarks
 * 承接 `design/0019`、`design/0040` / `design/0043`（对话与工作区检查点回退）、`design/0050`（跨渠道接续分隔行）、
 * `design/0052`（单层文档流语义左轨与虚拟化）、`design/0067`（会话回顾框）及 `incidents/0015`、`incidents/0016`
 * （切会话期间 `!loadingSnapshot` + 180ms 防抖拉取检查点，防止快速切会话齐射 RPC）。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { ScrollEdgeBlurFade } from '@/components/common/ScrollEdgeBlurFade';
import { ArrowDown, Loader2, RefreshCw, X } from 'lucide-react';
import { CorridorColumn, useCorridorWidthAnimation } from '@/app/layout/CorridorMotion';
import { useWorkbenchCorridor } from '@/app/layout/corridorContext';
import {
  completeConversationEntrance,
  DEFAULT_CONVERSATION_SETTLE_CAP_MS,
  GENIE_CONVERSATION_SETTLE_CAP_MS,
  notifyConversationDataReady,
  REDUCED_CONVERSATION_SETTLE_CAP_MS,
  useConversationEntranceGateSelector,
} from '@/app/layout/conversationEntranceGate';
import { useChatStageWidth } from '@/app/layout/chatStageWidth';
import { useHasBlockingMagicSendGenie } from '@/components/ui/magic-send-genie';
import { VerdorBrandIcon } from '@/components/icons/index';
import {
  MarkdownHostRuntimeContext,
  type MarkdownHostRuntimeContextValue,
} from '@/components/markdown';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import type { TimelineContinuationMarker, TimelineTurn } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import type { RollbackMode, TurnCheckpointSummary__Output } from '@shared/types/index';
import {
  useDeferredMount,
  useDelayedTransitionStage,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import {
  createViewSwitchMotionPreset,
  resolveEffectiveMotionMode,
  resolveStreamScrollTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import {
  CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  createSmoothBottomScrollController,
  evaluateAtBottomTransition,
  readScrollViewportMetrics,
  type ScrollViewportMetrics,
  type SmoothBottomScrollController,
} from '@/lib/autoScroll';
import { isAskUserQuestionToolName, turnStartsWithAskQuestionReply } from '@/features/approval/index';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useArchivedSession } from '@/features/archive/ArchiveSnapshotBanner';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ActiveTurnTail } from './ActiveTurnTail';
import {
  TimelineDisplayContext,
  useTimelineDisplayCache,
  useTimelineExpandAnchor,
  VIRTUALIZATION_ITEM_THRESHOLD,
  type TurnDisplay,
} from './timelineDisplay';
import type { SemanticRailTone } from '@/components/ui/semantic-timeline-rail';
import {
  estimateTimelineBlockHeight,
  flattenTurnToBlocks,
  FLOW_VIRTUAL_THRESHOLD,
  resolveTurnEndsWithFinalProse,
  resolveTurnTrailingRailTone,
  type TimelineRenderBlock,
} from './timelineBlocks';
import { FlowTimelineBlockView } from './FlowTimelineBlockView';
import { TimelineErrorCard } from './TimelineErrorCard';
import { resolveTimelineErrorPresentation } from './timelineErrorState';
import {
  FlowTimelineViewport,
  TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS,
  type FlowTimelineViewportHandle,
} from './FlowTimelineViewport';
import { ContinuationMarkerRow } from './ContinuationMarkerRow';
import { FirstMessage } from './FirstMessage';
import {
  shouldAutoCollapseRimOnWheel,
  type RimWheelCollapseInput,
} from './rimScrollPolicy';
import { SessionRecapBar } from './SessionRecapBar';
import {
  runSequentialTimelineEntrance,
  TIMELINE_SEQUENTIAL_ENTER_CAP_MS,
} from './sequentialTimelineEntrance';
import { buildProviderCatalog } from '../composer/providerCatalog';
import { subscribeJumpToQuickShellTask } from '../composer/quickShellBridge';
import { useSessionEffectiveWorkspaceRoot } from './sessionWorkspaceRootContext';

// ==============================
// 导出常量、属性契约与主时间轴画布
// ==============================

/** 自动切换为虚拟滚动渲染的轮次或条目总数阈值（超过该阈值即启用 `VirtualList`）。 */
export { CHAT_TIMELINE_BOTTOM_THRESHOLD_PX, VIRTUALIZATION_ITEM_THRESHOLD };

/**
 * {@link ChatTimeline} 组件的输入属性。
 */
export interface ChatTimelineProps {
  /** 点击任意文件变更计数时触发的自定义回调；未传入时使用默认 Diff 检查器跳转行为。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击轮次底部「检查点」按钮时触发的自定义回调。 */
  onOpenCheckpoints?: () => void;
  /** 点击失败/未送达轮次提示中的「填入输入框重试」按钮回调（BUG 0159）。 */
  onRecoverFailedTurn?: (turn: TimelineTurn) => void;
  /** 点击失败或意外中断轮次提示中的「直接重试」一键重发回调。 */
  onRetryFailedTurn?: (turn: TimelineTurn) => Promise<boolean> | boolean;
  /** 是否存在顶部悬浮执行计划胶囊；为 `true` 时自动为滚动容器预留顶部安全留白。 */
  hasFloatingPlan?: boolean;
  /** 是否锁定底层时间轴滚动（例如 Ask 交互提问悬浮层展开期间防止误滑与滚动穿透）。 */
  scrollLocked?: boolean;
  /** 右侧悬浮实况看板处于独立占列模式（`column`）时需为内部内容让出的右侧占位宽度（像素）。 */
  columnBoardReservePx?: number;
  /** 输入舱顶沿悬浮托盘向上探出并覆入时间轴底部的像素高度；用于抬高「回到底部」按钮防止遮挡。 */
  bottomFloatingRimOffsetPx?: number;
  /** 用户在时间轴视口上发起纵向滚轮浏览时触发（含 `scrollLocked` 期间），用于自动折叠遮挡视线的顶沿托盘。 */
  onUserWheelScroll?: (info: RimWheelCollapseInput) => void;
  /** 用户主动点击「回到底部」按钮时立即触发（适用于无需等待滚动锁解开的非阻塞托盘自动展开）。 */
  onScrollToBottomClick?: () => void;
  /** 用户点击「回到底部」并抵达底部后触发（用于避免平滑滚动中途被 `scrollLocked` 截断）。 */
  onScrollToBottomSettled?: () => void;
  /** 是否在时间轴最底部展示当前主对话的虚线回顾框与下一步推荐（顶层非归档主会话为 `true`）。 */
  showSessionRecap?: boolean;
  /** 时间轴底部虚线回顾框显隐变化回调（供父级控制空态手动触发按钮）。 */
  onRecapVisibilityChange?: (visible: boolean) => void;
  /** 点击「下一步推荐」按钮时直接作为用户消息发送的回调（不触碰输入舱草稿）。 */
  onSendSuggestedPrompt?: (prompt: string) => Promise<boolean> | boolean;
  /** 当前是否禁用「下一步推荐」直发按钮（如断线、待审批或待确认跨渠道接续）。 */
  sendSuggestedPromptDisabled?: boolean;
  /** 首次挂载时是否跳过顺序入场动画（默认 `true`；仅由 SubAgent 返回主对话/切往子会话重挂载时传 `false`）。 */
  skipInitialEnter?: boolean;
  /** 附加到最外层滚动容器的自定义样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 主对话滚动时间轴画布（内容区最大宽度 `740px` 居中）。
 *
 * @remarks
 * 架构与性能优化契约：
 * - **流式增量订阅隔离**：仅订阅 `useSessionStore` 中的冻结历史轮次 `committedTurns`，
 *   绝不直接订阅高频变化的 `activeTurn`；活跃流式尾部全权交由 {@link ActiveTurnTail}
 *   挂载并保持零历史重渲染；
 * - **按需虚拟列表**：当已提交轮次数量或累计时间轴条目数超过 {@link VIRTUALIZATION_ITEM_THRESHOLD}
 *   时自动切换至 {@link VirtualList}，且虚拟复用行与快照恢复历史均严格传入 `isHydrated={true}`；
 * - **动画去重与首次限流**：按 `activeSessionId` 维护会话级 `animatedStepIdsRef`，仅允许实时新到且
 *   位于屏幕内的步骤参与视口动画预算；
 * - **自动吸底与悬浮按钮**：监听滚动位置与 `BOTTOM_THRESHOLD_PX` 判定吸底状态，出现新轮次或
 *   流式尾部增长时通过 `requestAnimationFrame` 自动追随底部，不阻塞用户手动向上回溯历史。
 *
 * @param props - 组件属性，参见 {@link ChatTimelineProps}
 * @returns 对话时间轴画布节点
 */
export const ChatTimeline = React.memo(function ChatTimeline({
  onOpenDiff,
  onOpenCheckpoints,
  onRecoverFailedTurn,
  onRetryFailedTurn,
  hasFloatingPlan = false,
  scrollLocked = false,
  columnBoardReservePx = 0,
  bottomFloatingRimOffsetPx = 0,
  onUserWheelScroll,
  onScrollToBottomClick,
  onScrollToBottomSettled,
  showSessionRecap = false,
  onRecapVisibilityChange,
  onSendSuggestedPrompt,
  sendSuggestedPromptDisabled = false,
  skipInitialEnter = true,
  className,
}: ChatTimelineProps) {
  const { t } = useAppTranslation('chat');
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const corridorWidthAnim = useCorridorWidthAnimation();
  const { isRouteEnterHold = false } = useWorkbenchCorridor();
  const activeEntranceMode = useConversationEntranceGateSelector((snap) =>
    activeSessionId && snap.active && snap.sessionId === activeSessionId ? snap.mode : null,
  );
  const isMagicSendAnimating = useHasBlockingMagicSendGenie(activeSessionId);
  const firstMessage = useSessionStore((s) =>
    s.activeSessionId ? s.firstMessageBySession[s.activeSessionId] : undefined,
  );
  const userSendScrollNonce = useSessionStore((s) => s.userSendScrollNonce);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  // BUG 0207 (Q-S6): 将 useSafeDeferredValue 与 activeSessionId 绑定，杜绝并发滞后帧把旧会话轮次漏画进新会话。
  const taggedCommittedTurns = React.useMemo(
    () => ({ sessionId: activeSessionId, turns: committedTurns }),
    [activeSessionId, committedTurns],
  );
  const deferredCommittedTurnsEntry = useSafeDeferredValue(taggedCommittedTurns);
  const deferredCommittedTurns =
    deferredCommittedTurnsEntry.sessionId === activeSessionId
      ? deferredCommittedTurnsEntry.turns
      : committedTurns;
  const loadingSnapshot = useSessionStore((s) => s.loadingSnapshot);

  // 对话优先入场门禁查询：对话内容与入场动画不再等待右侧面板/悬浮看板，
  // 而是在对话加载且入场动画（或首条消息 MagicSendGenie 飞行）落稳后再释放右侧与悬浮看板加载（spec/0020）。
  const isEntranceGatedForSession = activeEntranceMode !== null;
  const isNewSessionEntrance =
    activeEntranceMode === 'new-session' || activeEntranceMode === 'welcome-handoff';

  // 切会话首帧、入场门禁期、向上前置加载更早历史（首轮 turnId 变更）或同会话增量追加（1~2 轮）时同步直通 committedTurns：
  // 1) 切会话首帧确保历史时间线块与底部活跃轮次/回顾区在同一提交帧原子齐步滑入；
  // 2) 向上加载历史（一次拉取 20 条通常 >2 轮）绝不能落入 useDeferredValue 滞后帧，否则恢复锚点会在旧 DOM 上误判 delta=0 提前清空，
  //    导致下一帧新历史插入顶部后视口直接停在最顶端而非保持当前阅读位置。
  const prevCommittedSessionIdRef = React.useRef(activeSessionId);
  const isSameCommittedSession = prevCommittedSessionIdRef.current === activeSessionId;
  React.useLayoutEffect(() => {
    prevCommittedSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);
  const isOlderHistoryPrepended =
    committedTurns.length > deferredCommittedTurns.length &&
    (deferredCommittedTurns.length === 0 ||
      committedTurns[0]?.turnId !== deferredCommittedTurns[0]?.turnId);
  const effectiveCommittedTurns =
    !loadingSnapshot &&
    (!isSameCommittedSession ||
      isEntranceGatedForSession ||
      isOlderHistoryPrepended ||
      (committedTurns.length >= deferredCommittedTurns.length &&
        committedTurns.length - deferredCommittedTurns.length <= 2))
      ? committedTurns
      : deferredCommittedTurns;
  const timelineCache = useTimelineDisplayCache(activeSessionId, effectiveCommittedTurns);
  const estimatedCommittedItems = React.useMemo(() => {
    let count = 0;
    for (let i = 0; i < committedTurns.length; i += 1) {
      count += committedTurns[i].items.length;
      if (count > 12) return count;
    }
    return count;
  }, [committedTurns]);
  // BUG 0207 (P1-Perf-3): 冷加载期间（loadingSnapshot=true）传 null 使 readyKey 维持未就绪，
  // 待快照真正到达后再按轮次与条目体量决定是否让出 1 帧先绘制壳层，避免冷到货或长缓存单帧卡死主线程。
  const timelineMountReady = useDeferredMount(loadingSnapshot ? null : activeSessionId, {
    immediate:
      Boolean(firstMessage) ||
      (committedTurns.length <= 2 && estimatedCommittedItems <= 12),
  });
  const loadingOlderMessages = useSessionStore((s) => s.loadingOlderMessages);
  const olderMessagesError = useSessionStore((s) => s.olderMessagesError);
  const hasMoreMessages = useSessionStore((s) => s.view.hasMoreMessages);
  const loadOlderMessages = useSessionStore((s) => s.loadOlderMessages);
  const streamGapNotice = useSessionStore((s) => s.streamGapNotice);
  const dismissStreamGapNotice = useSessionStore((s) => s.dismissStreamGapNotice);
  const dismissLastError = useSessionStore((s) => s.dismissLastError);
  const selectSession = useSessionStore((s) => s.selectSession);
  const lastError = useSessionStore((s) => s.view.lastError);
  const lastErrorReason = useSessionStore((s) => s.view.lastErrorReason);
  const lastErrorMetadata = useSessionStore((s) => s.view.lastErrorMetadata);
  const lastErrorSource = useSessionStore((s) => s.view.lastErrorSource);
  const lastErrorTurnId = useSessionStore((s) => s.view.lastErrorTurnId);
  const capabilities = useSessionStore((s) => s.view.capabilities);
  // 收窄对 view.session 的订阅粒度，仅选取时间轴真实消费的低频元数据字段（BUG 0087）。
  const sessionMeta = useSessionStore(
    useShallow((s) => ({
      sessionId: s.view.session?.sessionId,
      archivedUnixMs: s.view.session?.archivedUnixMs,
      harnessKind: s.view.session?.harnessKind,
      harnessCapabilities: s.view.session?.harnessCapabilities,
      title: s.view.session?.title,
      modelId: s.view.session?.modelId,
      controlMode: s.view.session?.controlMode,
      continuationState: s.view.session?.continuationState,
    })),
  );
  const activeNodeIdForQuickShell = useConnectionStore(
    (s) => s.focusedNodeId || s.activeNodeId || undefined,
  );
  const sessionEffectiveWorkspaceRoot = useSessionEffectiveWorkspaceRoot();
  const archived = Boolean(
    useArchivedSession(
      activeSessionId,
      sessionMeta.sessionId
        ? ({ sessionId: sessionMeta.sessionId, archivedUnixMs: sessionMeta.archivedUnixMs } as Parameters<
            typeof useArchivedSession
          >[1])
        : null,
    ),
  );
  const hasActiveTurn = useSessionStore((s) => Boolean(s.activeTurn));
  const activeTurnId = useSessionStore((s) => s.activeTurn?.turnId ?? '');
  const continuationMarkers = useSessionStore((s) => s.view.continuationMarkers);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const isPendingInitialReveal = useSessionStore((s) =>
    Boolean(s.activeSessionId && s.pendingInitialRevealSessionId === s.activeSessionId),
  );
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const timelineDisplayMode = useUiStore((s) => s.timelineDisplayMode);
  const timelineRecentCount = useUiStore((s) => s.timelineRecentCount);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const pushToast = useUiStore((s) => s.pushToast);

  // 对话优先加载与入场编排（spec/0020）：切会话直接切走旧时间线（零退场滞留），
  // 立即加载目标会话内容并按从上到下顺序依次滑入（新建对话由 MagicSendGenie 独占首条消息动画，严禁双动画叠加）；
  // 未就绪则维持空白缓冲并满阈值显现结构化无转圈骨架屏；待对话动画完毕再释放 RightSide 与悬浮看板。
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const viewSwitchPreset = React.useMemo(
    () => createViewSwitchMotionPreset(resolvedMotionMode, isWindowVisible),
    [isWindowVisible, resolvedMotionMode],
  );
  const timelineDataReady = !loadingSnapshot && timelineMountReady;
  // 新建会话或正在执行 MagicSendGenie 时禁用时间线首次顺序滑入（防双动画抢位，P0-2）；
  // 从非对话页切入已有会话（含热缓存会话）时启用首次顺序滑入，确保完整呈现先对话动画后展右侧的节奏。
  // BUG 0207 (P1-1): 透出 WorkbenchShell 首帧纯派生 isRouteEnterHold，避免从非对话页点击 ActivityBar
  // 返回同一活跃短会话时子组件先于父 useLayoutEffect 读到 activeEntranceMode=null 而跳过顺序入场并提前开闸。
  const effectiveSkipInitialEnter =
    isNewSessionEntrance || isMagicSendAnimating
      ? true
      : activeEntranceMode === 'route-enter' || isRouteEnterHold
        ? false
        : skipInitialEnter;
  const timelineTransition = useDelayedTransitionStage(activeSessionId ?? 'none', {
    ready: timelineDataReady,
    motionMode: effectiveMotionMode,
    enableExit: false,
    skipInitialEnter: effectiveSkipInitialEnter,
    enterDurationMs:
      effectiveMotionMode === 'full' ? TIMELINE_SEQUENTIAL_ENTER_CAP_MS : undefined,
  });
  const isTimelineLiveVisible = timelineTransition.showContent;

  // 向对话优先门禁上报内容就绪并在入场动画（或新建会话 MagicSendGenie 飞行）落稳后释放右侧面板与悬浮看板（spec/0020 · P0-2）。
  const hasNewSessionRenderedContent =
    Boolean(firstMessage) || !loadingSnapshot || committedTurns.length > 0 || hasActiveTurn;
  React.useEffect(() => {
    if (!isEntranceGatedForSession || !activeSessionId) return;

    if (isNewSessionEntrance) {
      if (!hasNewSessionRenderedContent) return;
      notifyConversationDataReady(activeSessionId, {
        maxSettleMs:
          effectiveMotionMode === 'off' ? 16 : GENIE_CONVERSATION_SETTLE_CAP_MS,
      });
      if (effectiveMotionMode === 'off' || !isMagicSendAnimating) {
        completeConversationEntrance(activeSessionId);
      }
      return;
    }

    if (!timelineDataReady) return;
    notifyConversationDataReady(activeSessionId, {
      maxSettleMs:
        effectiveMotionMode === 'off'
          ? 16
          : isMagicSendAnimating
            ? GENIE_CONVERSATION_SETTLE_CAP_MS
            : effectiveMotionMode === 'reduced'
              ? REDUCED_CONVERSATION_SETTLE_CAP_MS
              : DEFAULT_CONVERSATION_SETTLE_CAP_MS,
    });
    if (
      timelineTransition.renderedKey === activeSessionId &&
      timelineTransition.stage === 'idle' &&
      !isMagicSendAnimating
    ) {
      completeConversationEntrance(activeSessionId);
    }
  }, [
    activeSessionId,
    effectiveMotionMode,
    hasNewSessionRenderedContent,
    isEntranceGatedForSession,
    isMagicSendAnimating,
    isNewSessionEntrance,
    timelineDataReady,
    timelineTransition.renderedKey,
    timelineTransition.stage,
  ]);
  const [displayRevision, bumpDisplayRevision] = React.useReducer((v: number) => v + 1, 0);
  const checkpointRevision = useWorkspaceStore((s) => s.checkpointRevision);

  const [checkpointByTurnId, setCheckpointByTurnId] = React.useState<
    ReadonlyMap<string, TurnCheckpointSummary__Output>
  >(() => new Map());
  const [externalDriftFiles, setExternalDriftFiles] = React.useState<readonly string[]>([]);
  const [pendingDriftConfirm, setPendingDriftConfirm] = React.useState<{
    readonly turn: TimelineTurn;
    readonly mode: RollbackMode;
  } | null>(null);
  const [confirmingForceRollback, setConfirmingForceRollback] = React.useState(false);

  const mountedRef = React.useRef(true);
  const activeSessionIdRef = React.useRef(activeSessionId);
  const forkGenRef = React.useRef(0);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      forkGenRef.current += 1;
    };
  }, []);

  React.useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
    forkGenRef.current += 1;
  }, [activeSessionId]);

  const canForkSession = React.useMemo(() => {
    if (archived || !activeSessionId || hasActiveTurn) return false;
    const matchedHarness = harnesses.find((h) => h.kind === sessionMeta.harnessKind);
    const target =
      matchedHarness && capabilities
        ? { ...matchedHarness, capabilities }
        : (capabilities ?? matchedHarness ?? null);
    return evaluateHarnessFeature(target, 'sessionFork').supported;
  }, [archived, activeSessionId, capabilities, harnesses, hasActiveTurn, sessionMeta.harnessKind]);

  const handleForkFromTurn = React.useCallback(
    async (turn: TimelineTurn, userText?: string) => {
      const targetSessionId = activeSessionIdRef.current;
      if (!targetSessionId || hasActiveTurn) return;
      const myGen = ++forkGenRef.current;
      const isStale = () =>
        !mountedRef.current ||
        activeSessionIdRef.current !== targetSessionId ||
        forkGenRef.current !== myGen;
      const firstUser = turn.items.find((item) => item.kind === 'user');
      const rawCandidate = (userText ?? (firstUser?.kind === 'user' ? firstUser.text : '')).trim();
      const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
      const normalizedTarget = normalize(rawCandidate);
      try {
        const resp = await getVerdorClient().listSessionForkPoints(targetSessionId);
        if (isStale()) return;
        const points = resp.points ?? [];
        if (points.length === 0) {
          pushToast(t('fork.noPoints'), 'error');
          return;
        }
        const matched =
          points.find((p) => p.text.trim() === rawCandidate) ??
          points.find((p) => normalize(p.text) === normalizedTarget) ??
          (points.length === 1 ? points[0] : undefined);
        if (!matched) {
          pushToast(t('fork.notMatched'), 'error');
          return;
        }
        await useSessionStore.getState().forkFromSession({
          sessionId: targetSessionId,
          entryId: matched.entryId,
        });
        if (isStale()) return;
        pushToast(t('fork.success'));
      } catch (err) {
        if (!isStale()) {
          pushToast(err instanceof Error ? err.message : t('fork.failed'), 'error');
        }
      }
    },
    [hasActiveTurn, pushToast, t],
  );

  const effectiveCaps = archived ? null : capabilities ?? sessionMeta.harnessCapabilities ?? null;

  const canRollbackSession = React.useMemo(() => {
    if (!activeSessionId || hasActiveTurn || pendingApprovals.length > 0) return false;
    return Boolean(effectiveCaps?.supportsConversationRollback);
  }, [activeSessionId, effectiveCaps?.supportsConversationRollback, hasActiveTurn, pendingApprovals.length]);

  const canRollbackFilesSession = React.useMemo(() => {
    if (!activeSessionId || hasActiveTurn || pendingApprovals.length > 0) return false;
    return Boolean(effectiveCaps?.supportsCheckpointUndo);
  }, [activeSessionId, effectiveCaps?.supportsCheckpointUndo, hasActiveTurn, pendingApprovals.length]);

  // 切换会话时立即同步清空检查点与外部漂移文件提示，避免 180ms 防抖窗口或目标会话不支持检查点时残留旧会话提示。
  React.useLayoutEffect(() => {
    setCheckpointByTurnId((prev) => (prev.size > 0 ? new Map() : prev));
    setExternalDriftFiles((prev) => (prev.length > 0 ? [] : prev));
  }, [activeSessionId]);

  // 空闲态下按需同步会话检查点摘要，驱动三模态回退菜单的文件计数与外部手改提示（零外部进程唤醒）。
  // BUG 0199: 在挂载门禁与快照加载落稳后再延迟 180ms 发起，避免快速连续切会话时对中间跳过会话齐射重型 git diff。
  React.useEffect(() => {
    if (!timelineMountReady) return;
    if (
      !activeSessionId ||
      loadingSnapshot ||
      hasActiveTurn ||
      (!effectiveCaps?.supportsCheckpointUndo && !effectiveCaps?.supportsConversationRollback)
    ) {
      if (!activeSessionId || (!effectiveCaps?.supportsCheckpointUndo && !effectiveCaps?.supportsConversationRollback)) {
        setCheckpointByTurnId((prev) => (prev.size > 0 ? new Map() : prev));
        setExternalDriftFiles((prev) => (prev.length > 0 ? [] : prev));
      }
      return;
    }
    let cancelled = false;
    const client = getVerdorClient();
    if (typeof client.listTurnCheckpoints !== 'function') {
      return;
    }
    const timer = setTimeout(() => {
      if (cancelled || activeSessionIdRef.current !== activeSessionId) return;
      void client
        .listTurnCheckpoints({ sessionId: activeSessionId, includeFileList: false })
        .then((resp) => {
          if (cancelled || activeSessionIdRef.current !== activeSessionId) return;
          const nextMap = new Map<string, TurnCheckpointSummary__Output>();
          for (const item of resp.checkpoints ?? []) {
            if (item.turnId) {
              nextMap.set(item.turnId, item);
            }
          }
          setCheckpointByTurnId(nextMap);
          setExternalDriftFiles(resp.hasExternalUncommittedDrift ? resp.externalDriftFiles ?? [] : []);
        })
        .catch(() => {
          // 静默降级：即使旧版节点未实现检查点列表查询，亦不阻塞基础对话回退操作。
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    activeSessionId,
    checkpointRevision,
    committedTurns.length,
    effectiveCaps?.supportsCheckpointUndo,
    effectiveCaps?.supportsConversationRollback,
    hasActiveTurn,
    loadingSnapshot,
    timelineMountReady,
  ]);

  const executeRollbackToTurn = React.useCallback(
    async (turn: TimelineTurn, requestedMode?: RollbackMode, force = false) => {
      const targetSessionId = activeSessionIdRef.current;
      if (!targetSessionId || hasActiveTurn) return;
      const resolvedMode: RollbackMode =
        requestedMode ??
        (canRollbackSession && canRollbackFilesSession
          ? 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
          : canRollbackSession
            ? 'ROLLBACK_MODE_CONVERSATION_ONLY'
            : 'ROLLBACK_MODE_FILES_ONLY');
      try {
        const res = await useSessionStore.getState().rollbackSession({
          sessionId: targetSessionId,
          targetTurnId: turn.turnId,
          mode: resolvedMode,
          force,
        });
        const currentView = useSessionStore.getState().view;
        if (
          currentView.lastErrorSource === 'turn_settled' &&
          (!currentView.lastErrorTurnId || currentView.lastErrorTurnId === turn.turnId)
        ) {
          useSessionStore.getState().dismissLastError();
        }
        const count = Math.max(1, res.rolledBackTurns || 1);
        const filesCount = res.restoredFilesCount ?? 0;
        if (resolvedMode === 'ROLLBACK_MODE_FILES_ONLY') {
          pushToast(t('rollback.toastFilesOnly', { files: filesCount }));
        } else if (resolvedMode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES') {
          pushToast(t('rollback.toastBoth', { turns: count, files: filesCount }));
        } else {
          pushToast(t('rollback.toastChatOnly', { turns: count }));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !force &&
          resolvedMode !== 'ROLLBACK_MODE_CONVERSATION_ONLY' &&
          (msg.includes('external edits') || /外部手动修改/.test(msg))
        ) {
          setPendingDriftConfirm({ turn, mode: resolvedMode });
          return;
        }
        pushToast(err instanceof Error ? err.message : t('rollback.toastFailed'), 'error');
      }
    },
    [canRollbackFilesSession, canRollbackSession, hasActiveTurn, pushToast, t],
  );

  const handleRollbackToTurn = React.useCallback(
    (turn: TimelineTurn, mode?: RollbackMode) => {
      void executeRollbackToTurn(turn, mode, false);
    },
    [executeRollbackToTurn],
  );

  const handleConfirmForceRollback = React.useCallback(async () => {
    if (!pendingDriftConfirm || confirmingForceRollback) return;
    setConfirmingForceRollback(true);
    try {
      const target = pendingDriftConfirm;
      setPendingDriftConfirm(null);
      await executeRollbackToTurn(target.turn, target.mode, true);
    } finally {
      setConfirmingForceRollback(false);
    }
  }, [confirmingForceRollback, executeRollbackToTurn, pendingDriftConfirm]);

  const { maxWidthStyle: stageMaxWidthStyle } = useChatStageWidth({
    columnBoardReservePxOverride: columnBoardReservePx,
  });

  // 会话级已动画步骤 ID 集合：切换会话时重置，确保虚拟列表卸载重挂载期间不重播入场动画。
  const sessionKeyRef = React.useRef<string | null>(activeSessionId);
  const animatedStepIdsRef = React.useRef<Set<string>>(new Set());
  if (sessionKeyRef.current !== activeSessionId) {
    sessionKeyRef.current = activeSessionId;
    animatedStepIdsRef.current = new Set();
  }

  const [atBottom, setAtBottom] = React.useState(true);
  const atBottomRef = React.useRef(true);
  const viewportRef = React.useRef<FlowTimelineViewportHandle | null>(null);
  const pendingScrollAnchorRef = React.useRef<{
    prevHeight: number;
    prevTop: number;
    prevMaxScroll: number;
    anchorBlockKey: string | null;
    anchorOffsetInViewport: number;
    prevFirstTurnId: string | null;
    prevTurnCount: number;
  } | null>(null);
  const justRestoredOlderAnchorRef = React.useRef(false);
  const prevViewportMetricsRef = React.useRef<ScrollViewportMetrics | null>(null);
  const userScrollUpUntilRef = React.useRef(0);
  const layoutTransitionUntilRef = React.useRef(0);
  const lastTouchYRef = React.useRef<number | null>(null);
  const settleRafRef = React.useRef<number | null>(null);
  const forceSettlePendingRef = React.useRef(false);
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
        if (atBottomRef.current) {
          atBottomRef.current = false;
          setAtBottom(false);
        }
      },
    });
  }
  const pendingScrollArrivalCleanupRef = React.useRef<(() => void) | null>(null);
  const pendingScrollArrivalActiveRef = React.useRef(false);
  const onScrollToBottomSettledRef = React.useRef(onScrollToBottomSettled);
  onScrollToBottomSettledRef.current = onScrollToBottomSettled;

  const cancelPendingScrollArrival = React.useCallback(() => {
    pendingScrollArrivalActiveRef.current = false;
    pendingScrollArrivalCleanupRef.current?.();
    pendingScrollArrivalCleanupRef.current = null;
  }, []);

  const completePendingScrollArrival = React.useCallback(
    (snapIfNeeded: boolean) => {
      if (!pendingScrollArrivalActiveRef.current) return;
      cancelPendingScrollArrival();
      if (snapIfNeeded) {
        const el = viewportRef.current?.getScrollElement();
        if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 4) {
          viewportRef.current?.scrollToBottom('auto');
          prevViewportMetricsRef.current = readScrollViewportMetrics(el);
        }
      }
      onScrollToBottomSettledRef.current?.();
    },
    [cancelPendingScrollArrival],
  );

  const cancelScheduledSettle = React.useCallback(() => {
    forceSettlePendingRef.current = false;
    if (settleRafRef.current !== null) {
      window.cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = null;
    }
    smoothFollowerRef.current?.cancel();
  }, []);

  React.useEffect(
    () => () => {
      cancelScheduledSettle();
      cancelPendingScrollArrival();
    },
    [cancelPendingScrollArrival, cancelScheduledSettle],
  );

  React.useEffect(() => {
    cancelPendingScrollArrival();
    smoothFollowerRef.current?.cancel();
  }, [activeSessionId, cancelPendingScrollArrival]);

  // 动效降级为 reduced / off、窗口离屏或进入滚动锁定态时，立刻中止在途平滑追底避免悬停半路或离屏耗电。
  React.useEffect(() => {
    const follower = smoothFollowerRef.current;
    if (!follower) return;
    if (scrollLocked) {
      follower.cancel();
      return;
    }
    if (effectiveMotionMode !== 'full' && follower.isChasing()) {
      follower.cancel();
      const viewport = viewportRef.current?.getScrollElement();
      if (
        viewport &&
        atBottomRef.current &&
        !viewport.dataset.timelinePositioning &&
        performance.now() > userScrollUpUntilRef.current
      ) {
        viewportRef.current?.scrollToBottom('auto');
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
      }
    }
  }, [effectiveMotionMode, scrollLocked]);

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = 'auto') => {
    smoothFollowerRef.current?.cancel();
    userScrollUpUntilRef.current = 0;
    viewportRef.current?.scrollToBottom(behavior);
    const el = viewportRef.current?.getScrollElement();
    if (el) {
      prevViewportMetricsRef.current = readScrollViewportMetrics(el);
    }
    if (!atBottomRef.current) {
      atBottomRef.current = true;
      setAtBottom(true);
    }
  }, []);

  const handleScrollToBottomButtonClick = React.useCallback(() => {
    cancelPendingScrollArrival();
    onScrollToBottomClick?.();
    const useSmooth = resolvedMotionMode !== 'off';
    scrollToBottom(useSmooth ? 'smooth' : 'auto');

    if (!onScrollToBottomSettledRef.current) {
      return;
    }
    const el = viewportRef.current?.getScrollElement() ?? null;
    const alreadyAtBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
    if (!useSmooth || alreadyAtBottom || typeof window === 'undefined') {
      onScrollToBottomSettledRef.current();
      return;
    }

    pendingScrollArrivalActiveRef.current = true;
    const handleScrollEnd = () => completePendingScrollArrival(false);
    el.addEventListener('scrollend', handleScrollEnd, { once: true });
    const fallbackTimer = window.setTimeout(() => {
      completePendingScrollArrival(true);
    }, 360);
    pendingScrollArrivalCleanupRef.current = () => {
      el.removeEventListener('scrollend', handleScrollEnd);
      window.clearTimeout(fallbackTimer);
    };
  }, [
    cancelPendingScrollArrival,
    completePendingScrollArrival,
    onScrollToBottomClick,
    resolvedMotionMode,
    scrollToBottom,
  ]);

  // 多帧沉降置底调度器：用户发送消息或切换会话时用 force=true 强制恢复吸底并覆盖后续布局帧；
  // 若沉降期间用户主动向上滚动或触发锚点定位，立即中止以免抢占用户视角。
  const scheduleSettleBottom = React.useCallback(
    (options?: { force?: boolean; passes?: number; immediate?: boolean }) => {
      const force = Boolean(options?.force);
      const immediate = force || Boolean(options?.immediate);
      const passes = Math.max(1, options?.passes ?? 1);
      if (!force && !atBottomRef.current) return;

      cancelScheduledSettle();

      const applyBottom = () => {
        const viewport = viewportRef.current?.getScrollElement();
        if (!viewport || viewport.dataset.timelinePositioning) return false;
        layoutTransitionUntilRef.current = Math.max(
          layoutTransitionUntilRef.current,
          performance.now() + 180,
        );
        viewportRef.current?.scrollToBottom('auto');
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
        if (!atBottomRef.current) {
          atBottomRef.current = true;
          setAtBottom(true);
        }
        return true;
      };

      if (force) {
        forceSettlePendingRef.current = true;
        userScrollUpUntilRef.current = 0;
        if (!atBottomRef.current) {
          atBottomRef.current = true;
          setAtBottom(true);
        }
      }

      if (immediate && (force || performance.now() > userScrollUpUntilRef.current)) {
        applyBottom();
      }

      let remaining = passes;
      const step = () => {
        settleRafRef.current = null;
        if (performance.now() <= userScrollUpUntilRef.current) {
          forceSettlePendingRef.current = false;
          return;
        }
        if (!atBottomRef.current) {
          forceSettlePendingRef.current = false;
          return;
        }
        applyBottom();
        remaining -= 1;
        if (remaining > 0) {
          settleRafRef.current = window.requestAnimationFrame(step);
        } else {
          forceSettlePendingRef.current = false;
        }
      };
      settleRafRef.current = window.requestAnimationFrame(step);
    },
    [cancelScheduledSettle],
  );

  // 流式打字自动换行与增量内容撑高专用丝绒平滑追底：
  // full 档按实际增量叠加位移，reduced / off / 窗口离屏自动降级同步贴底。
  const followBottomSmoothly = React.useCallback(
    (viewport: HTMLDivElement, preReadMetrics?: ScrollViewportMetrics) => {
      if (!atBottomRef.current || scrollLocked || viewport.dataset.timelinePositioning) {
        return;
      }
      if (performance.now() <= userScrollUpUntilRef.current) {
        return;
      }
      if (corridorWidthAnim.isAnimating()) {
        smoothFollowerRef.current?.cancel();
        viewport.scrollTop = viewport.scrollHeight;
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
        return;
      }
      if (settleRafRef.current !== null) {
        window.cancelAnimationFrame(settleRafRef.current);
        settleRafRef.current = null;
      }
      const metrics = preReadMetrics ?? readScrollViewportMetrics(viewport);
      const startedSmooth = smoothFollowerRef.current?.followToBottom(viewport, {
        mode: smoothMotionModeRef.current,
        isWindowVisible: smoothWindowVisibleRef.current,
        metrics,
      });
      if (startedSmooth) {
        prevViewportMetricsRef.current = metrics;
      } else {
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
      }
    },
    [corridorWidthAnim, scrollLocked],
  );

  const lastSequentialEnterEpochRef = React.useRef(0);

  // 切换会话完成门禁放行进入 entering 时：绘制前先同步置底确定真实视口，
  // 再在 full 档对视口内全部可见时间线单元按严格从上到下的视觉顺序执行纯合成层依次滑入。
  // BUG 0207 (P0-A)：由同一 useLayoutEffect 独占创建与清理本轮动画局部变量，严禁跨阶段 useEffect
  // 读取共享 ref 回头误杀同帧新建动画；StrictMode 模拟卸载时复位 epoch 守卫保证重挂可重入。
  React.useLayoutEffect(() => {
    const enterEpoch = timelineTransition.enterEpoch;
    if (!isTimelineLiveVisible || timelineTransition.stage !== 'entering' || enterEpoch <= 0) {
      return undefined;
    }
    if (lastSequentialEnterEpochRef.current === enterEpoch) {
      return undefined;
    }

    const viewport = viewportRef.current?.getScrollElement();
    if (!viewport) return undefined;

    lastSequentialEnterEpochRef.current = enterEpoch;

    if (!viewport.dataset.timelinePositioning && performance.now() > userScrollUpUntilRef.current) {
      viewportRef.current?.scrollToBottom('auto');
      prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
    }

    if (effectiveMotionMode !== 'full') {
      return undefined;
    }

    let completedNormally = false;
    const cleanup = runSequentialTimelineEntrance(viewport, {
      motionMode: effectiveMotionMode,
      onComplete: () => {
        completedNormally = true;
        timelineTransition.markEnterSettled(enterEpoch);
      },
    });
    return () => {
      cleanup();
      if (!completedNormally && lastSequentialEnterEpochRef.current === enterEpoch) {
        lastSequentialEnterEpochRef.current = 0;
      }
    };
  }, [
    activeSessionId,
    effectiveMotionMode,
    isTimelineLiveVisible,
    timelineTransition.enterEpoch,
    timelineTransition.markEnterSettled,
    timelineTransition.stage,
  ]);

  // 切换会话或完成初始快照与异步挂载解锁后重置滚动位置与度量基线至底部。
  React.useEffect(() => {
    prevViewportMetricsRef.current = null;
    layoutTransitionUntilRef.current = 0;
    if (!activeSessionId || !isTimelineLiveVisible) return;
    scheduleSettleBottom({ force: true, passes: 3 });
    return () => cancelScheduledSettle();
  }, [activeSessionId, isTimelineLiveVisible, scheduleSettleBottom, cancelScheduledSettle]);

  // BUG 0118：用户发送新消息（submitTurn / deliverTurn / steer / followUp）时无条件恢复吸底并多帧沉降置底。
  React.useEffect(() => {
    if (userSendScrollNonce <= 0) return;
    scheduleSettleBottom({ force: true, passes: 4 });
  }, [userSendScrollNonce, scheduleSettleBottom]);

  // 新会话首条乐观消息插入时同样无条件置底。
  React.useEffect(() => {
    if (!firstMessage) return;
    scheduleSettleBottom({ force: true, passes: 3 });
  }, [firstMessage, scheduleSettleBottom]);

  // 传递引用稳定的尾流通知回调：流式输出增长时仅驱动平滑追底而不触发 ChatTimeline 重渲染；
  // 新轮次启动或轮次内新增用户发言时携带 force=true 强制恢复吸底并同步沉降置底（保证 MagicSendGenie 目标在屏）。
  const handleTailUpdate = React.useCallback(
    (options?: { force?: boolean }) => {
      if (options?.force) {
        scheduleSettleBottom({ force: true, passes: 4 });
        return;
      }
      // token 到达不等于 pacedText 已换行。只由布局后的观察器驱动，避免提交中强制测高。
      if (typeof ResizeObserver !== 'undefined' || !atBottomRef.current) return;
      if (forceSettlePendingRef.current) {
        scheduleSettleBottom({ immediate: true, passes: 1 });
        return;
      }
      const viewport = viewportRef.current?.getScrollElement();
      if (!viewport) return;
      followBottomSmoothly(viewport);
    },
    [followBottomSmoothly, scheduleSettleBottom],
  );

  const getActiveScrollElement = React.useCallback((): HTMLDivElement | null => {
    return viewportRef.current?.getScrollElement() ?? null;
  }, []);

  // BUG 0118：轻量监听唯一滚动容器与内容列高度变化，在吸底态且无用户上滑意图时自动压底。
  // 流式打字自动换行与增量内容撑高走丝绒平滑追底；输入框增高压缩视口高度、切会话/发信强沉降与走廊动画保持同步紧贴。
  // 必须使用 useLayoutEffect（且依赖 isTimelineLiveVisible）：确保本观察器严格早于子组件
  // ScrollEdgeBlurFade（useEffect）创建，防止边缘 mask-image 抢在压底前读到旧 scrollTop 引发帧闪。
  React.useLayoutEffect(() => {
    if (!isTimelineLiveVisible || typeof ResizeObserver === 'undefined') return;
    const viewport = getActiveScrollElement();
    if (!viewport) return;
    const contentEl = viewport.querySelector<HTMLElement>('[data-slot="chat-timeline-column"]');

    const observer = new ResizeObserver(() => {
      if (!atBottomRef.current || viewport.dataset.timelinePositioning) return;
      if (performance.now() <= userScrollUpUntilRef.current) return;
      if (corridorWidthAnim.isAnimating()) {
        smoothFollowerRef.current?.cancel();
        viewport.scrollTop = viewport.scrollHeight;
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
        return;
      }
      const prevMetrics = prevViewportMetricsRef.current;
      const nextMetrics = readScrollViewportMetrics(viewport);
      const clientShrank =
        prevMetrics !== null && nextMetrics.clientHeight < prevMetrics.clientHeight - 1;
      if (forceSettlePendingRef.current) {
        // 保留发送/切会话剩余的沉降帧，不因首个 observer 通知重置为一帧。
        viewportRef.current?.scrollToBottom('auto');
        prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
        return;
      }
      if (clientShrank) {
        scheduleSettleBottom({ immediate: true, passes: 1 });
        return;
      }
      followBottomSmoothly(viewport, nextMetrics);
    });
    observer.observe(viewport);
    if (contentEl) {
      observer.observe(contentEl);
    }
    return () => observer.disconnect();
  }, [
    activeSessionId,
    corridorWidthAnim,
    followBottomSmoothly,
    getActiveScrollElement,
    isTimelineLiveVisible,
    scheduleSettleBottom,
  ]);

  // 切换展示偏好时以变更前的正文或轮次为锚点，不因较早步骤变高而跳到下一轮。
  React.useLayoutEffect(() => {
    let frame: number | undefined;
    const unsubscribe = useUiStore.subscribe((next, previous) => {
      if (previous.timelineDisplayMode === next.timelineDisplayMode &&
          previous.timelineRecentCount === next.timelineRecentCount) return;
      const root = getActiveScrollElement();
      if (!root) return;
      if (frame !== undefined) cancelAnimationFrame(frame);
      const follow = atBottomRef.current;
      const top = root.getBoundingClientRect().top;
      const anchor = !follow && Array.from(root.querySelectorAll<HTMLElement>('[data-turn-id]'))
        .find(el => el.getBoundingClientRect().bottom > top);
      const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
      let passes = 0;
      const settle = () => {
        if (!root.isConnected || root.dataset.timelinePositioning) return;
        if (follow) root.scrollTop = root.scrollHeight;
        else if (anchor && anchor.isConnected) {
          root.scrollTop += anchor.getBoundingClientRect().top - root.getBoundingClientRect().top - offset;
        }
        if (++passes < 3) frame = requestAnimationFrame(settle);
      };
      frame = requestAnimationFrame(settle);
    });
    return () => {
      unsubscribe();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [getActiveScrollElement, activeSessionId]);

  const triggerLoadOlderMessages = React.useCallback(() => {
    if (
      loadingSnapshot ||
      loadingOlderMessages ||
      useSessionStore.getState().loadingOlderMessages ||
      !hasMoreMessages
    ) {
      return;
    }
    const el = getActiveScrollElement();
    if (el) {
      const capturedBlock = viewportRef.current?.captureTopAnchor?.() ?? null;
      pendingScrollAnchorRef.current = {
        prevHeight: el.scrollHeight,
        prevTop: el.scrollTop,
        prevMaxScroll: Math.max(0, el.scrollHeight - el.clientHeight),
        anchorBlockKey: capturedBlock?.key ?? null,
        anchorOffsetInViewport: capturedBlock?.offsetInViewport ?? 0,
        prevFirstTurnId: committedTurns[0]?.turnId ?? null,
        prevTurnCount: committedTurns.length,
      };
    }
    void loadOlderMessages();
  }, [
    committedTurns,
    getActiveScrollElement,
    hasMoreMessages,
    loadOlderMessages,
    loadingOlderMessages,
    loadingSnapshot,
  ]);

  React.useEffect(() => {
    pendingScrollAnchorRef.current = null;
    justRestoredOlderAnchorRef.current = false;
  }, [activeSessionId]);

  React.useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    if (!anchor || loadingOlderMessages) return;
    // 若 effectiveCommittedTurns 尚落后于最新 committedTurns（并发延迟帧），暂不消费锚点，等待实际 DOM 渲染完成再精确归位。
    if (effectiveCommittedTurns !== committedTurns) return;
    pendingScrollAnchorRef.current = null;
    const el = getActiveScrollElement();
    if (!el) return;

    // 加载失败或未实际前置插入新历史时，不恢复锚点也不置位 justRestoredOlderAnchorRef，避免打断当前位置或误触发额外补偿。
    const didPrepend =
      !olderMessagesError &&
      committedTurns.length > anchor.prevTurnCount &&
      committedTurns[0]?.turnId !== anchor.prevFirstTurnId;
    if (!didPrepend) return;

    const wasUnscrollable = anchor.prevMaxScroll <= CHAT_TIMELINE_BOTTOM_THRESHOLD_PX;
    const delta = el.scrollHeight - anchor.prevHeight;
    let restoredByBlock = false;
    if (anchor.anchorBlockKey && typeof viewportRef.current?.restorePrependAnchor === 'function') {
      const revealPx = wasUnscrollable ? TOP_REVEAL_ON_UNSCROLLABLE_LOAD_PX : 0;
      const restoredTop = viewportRef.current.restorePrependAnchor({
        key: anchor.anchorBlockKey,
        offsetInViewport: anchor.anchorOffsetInViewport,
        revealPx,
      });
      if (restoredTop !== null) {
        restoredByBlock = true;
        justRestoredOlderAnchorRef.current = true;
        cancelScheduledSettle();
        if (wasUnscrollable && el.scrollHeight - el.clientHeight > CHAT_TIMELINE_BOTTOM_THRESHOLD_PX) {
          if (atBottomRef.current) {
            atBottomRef.current = false;
            setAtBottom(false);
          }
        }
        prevViewportMetricsRef.current = readScrollViewportMetrics(el);
      }
    }

    if (!restoredByBlock && delta > 0) {
      justRestoredOlderAnchorRef.current = true;
      cancelScheduledSettle();
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      let nextTop = anchor.prevTop + delta;
      // 当原先视口本身短于/贴合屏高无法向上滚动时，向上轻推露出新加载的早期历史并脱离吸底态，
      // 避免被浏览器钳位在最底端导致「已加载却未上移」或被进行中的流式回复拽回底部。
      if (wasUnscrollable && maxScroll > 0) {
        const revealPx = Math.min(delta, TOP_REVEAL_ON_UNSCROLLABLE_LOAD_PX);
        nextTop = Math.max(0, Math.min(maxScroll, nextTop) - revealPx);
        if (atBottomRef.current) {
          atBottomRef.current = false;
          setAtBottom(false);
        }
      }
      el.scrollTop = nextTop;
      prevViewportMetricsRef.current = readScrollViewportMetrics(el);
    }
  }, [
    cancelScheduledSettle,
    committedTurns,
    effectiveCommittedTurns,
    getActiveScrollElement,
    loadingOlderMessages,
    olderMessagesError,
  ]);

  const handleViewportWheel = React.useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      const distanceToBottomPx = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
      if (
        shouldAutoCollapseRimOnWheel({
          deltaY: event.deltaY,
          deltaX: event.deltaX,
          distanceToBottomPx,
        })
      ) {
        if (event.deltaY < 0) {
          cancelPendingScrollArrival();
        }
        onUserWheelScroll?.({
          deltaY: event.deltaY,
          deltaX: event.deltaX,
          distanceToBottomPx,
        });
      }
      if (scrollLocked) return;
      if (event.deltaY < 0) {
        userScrollUpUntilRef.current = performance.now() + 260;
        layoutTransitionUntilRef.current = 0;
        cancelScheduledSettle();
        // 当内容短于视口（无法产生 scroll 事件）或已贴顶时，响应纵向向上滚轮直接加载更早历史。
        if (
          !olderMessagesError &&
          Math.abs(event.deltaY) >= Math.abs(event.deltaX) &&
          el.scrollTop <= TOP_LAZY_LOAD_THRESHOLD_PX &&
          !hasScrollableAncestorWithUpwardRoom(event.target, el)
        ) {
          triggerLoadOlderMessages();
        }
      } else if (event.deltaY > 0) {
        userScrollUpUntilRef.current = 0;
      }
    },
    [
      cancelPendingScrollArrival,
      cancelScheduledSettle,
      olderMessagesError,
      onUserWheelScroll,
      scrollLocked,
      triggerLoadOlderMessages,
    ],
  );

  const handleViewportTouchStart = React.useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    if (scrollLocked) return;
    lastTouchYRef.current = event.touches[0]?.clientY ?? null;
  }, [scrollLocked]);

  const handleViewportTouchMove = React.useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      if (scrollLocked) return;
      const nextY = event.touches[0]?.clientY;
      if (nextY === undefined) return;
      if (lastTouchYRef.current !== null && nextY > lastTouchYRef.current + 2) {
        cancelPendingScrollArrival();
        userScrollUpUntilRef.current = performance.now() + 260;
        layoutTransitionUntilRef.current = 0;
        cancelScheduledSettle();
        const el = event.currentTarget;
        if (
          !olderMessagesError &&
          el.scrollTop <= TOP_LAZY_LOAD_THRESHOLD_PX &&
          !hasScrollableAncestorWithUpwardRoom(event.target, el)
        ) {
          triggerLoadOlderMessages();
        }
      }
      lastTouchYRef.current = nextY;
    },
    [
      cancelPendingScrollArrival,
      cancelScheduledSettle,
      olderMessagesError,
      scrollLocked,
      triggerLoadOlderMessages,
    ],
  );

  const handleTimelinePointerDownCapture = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (scrollLocked) return;
      const el = getActiveScrollElement();
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // 命中右侧滚动条轨道区域时立刻撤除布局过渡护栏，确保手动拖拽滚动条随时拥有最高优先级。
      if (event.clientX >= rect.right - 16 && event.clientX <= rect.right) {
        userScrollUpUntilRef.current = performance.now() + 260;
        layoutTransitionUntilRef.current = 0;
        cancelScheduledSettle();
      }
    },
    [cancelScheduledSettle, getActiveScrollElement, scrollLocked],
  );

  const handleTimelineKeyDownCapture = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (scrollLocked) return;
      if (event.key !== 'ArrowUp' && event.key !== 'PageUp' && event.key !== 'Home') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      cancelPendingScrollArrival();
      userScrollUpUntilRef.current = performance.now() + 260;
      layoutTransitionUntilRef.current = 0;
      cancelScheduledSettle();
      const el = getActiveScrollElement();
      if (el && !olderMessagesError && el.scrollTop <= TOP_LAZY_LOAD_THRESHOLD_PX) {
        triggerLoadOlderMessages();
      }
    },
    [
      cancelPendingScrollArrival,
      cancelScheduledSettle,
      getActiveScrollElement,
      olderMessagesError,
      scrollLocked,
      triggerLoadOlderMessages,
    ],
  );

  const handleViewportScroll = React.useCallback(
    (el: HTMLDivElement) => {
      const userScrollUpIntent = performance.now() <= userScrollUpUntilRef.current;
      // O(1) 零重排快路径：本控制器平滑追底写入引发的自身 scroll 事件直接放行，
      // 避免每帧重复读取 scrollHeight / clientHeight 触发 Forced Reflow；
      // 一旦用户向上滚轮或拖离当前位置（isOwnScrollPosition 返回 false），立即回落完整裁决。
      if (
        !userScrollUpIntent &&
        atBottomRef.current &&
        !pendingScrollArrivalActiveRef.current &&
        !pendingScrollAnchorRef.current &&
        smoothFollowerRef.current?.isOwnScrollPosition(el.scrollTop)
      ) {
        return;
      }

      const nextMetrics = readScrollViewportMetrics(el);
      const isLayoutTransitioning =
        !userScrollUpIntent &&
        (corridorWidthAnim.isAnimating() || performance.now() <= layoutTransitionUntilRef.current);
      const isSmoothChasingBottom =
        !userScrollUpIntent && Boolean(smoothFollowerRef.current?.isChasing());
      const transition = evaluateAtBottomTransition({
        prevAtBottom: atBottomRef.current,
        prevMetrics: prevViewportMetricsRef.current,
        nextMetrics,
        thresholdPx: CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
        userScrollUpIntent,
        isLayoutTransitioning,
        isSmoothChasingBottom,
      });

      if (userScrollUpIntent || !transition.atBottom) {
        smoothFollowerRef.current?.cancel();
      }

      if (
        transition.shouldReassertBottom &&
        !el.dataset.timelinePositioning &&
        !pendingScrollAnchorRef.current
      ) {
        const canSmoothReassert =
          !isLayoutTransitioning &&
          !corridorWidthAnim.isAnimating() &&
          !forceSettlePendingRef.current &&
          resolveStreamScrollTransition(
            smoothMotionModeRef.current,
            smoothWindowVisibleRef.current,
          ) !== null;
        if (canSmoothReassert) {
          smoothFollowerRef.current?.followToBottom(el, {
            mode: smoothMotionModeRef.current,
            isWindowVisible: smoothWindowVisibleRef.current,
          });
          prevViewportMetricsRef.current = readScrollViewportMetrics(el);
        } else {
          smoothFollowerRef.current?.cancel();
          el.scrollTop = el.scrollHeight;
          prevViewportMetricsRef.current = readScrollViewportMetrics(el);
        }
      } else {
        prevViewportMetricsRef.current = nextMetrics;
      }

      if (
        pendingScrollArrivalActiveRef.current &&
        nextMetrics.scrollHeight - nextMetrics.scrollTop - nextMetrics.clientHeight <= 4
      ) {
        completePendingScrollArrival(false);
      }
      const nextAtBottom =
        pendingScrollArrivalActiveRef.current && !userScrollUpIntent ? true : transition.atBottom;
      if (nextAtBottom !== atBottomRef.current) {
        atBottomRef.current = nextAtBottom;
        setAtBottom(nextAtBottom);
      }
      // 加载更早历史在途期间若用户继续滚动：已滚回底部则撤销锚点不往回拽，否则动态刷新当前顶部锚点保持跟手。
      if (loadingOlderMessages && pendingScrollAnchorRef.current) {
        if (nextAtBottom) {
          pendingScrollAnchorRef.current = null;
        } else {
          const refreshedBlock = viewportRef.current?.captureTopAnchor?.() ?? null;
          pendingScrollAnchorRef.current = {
            ...pendingScrollAnchorRef.current,
            prevHeight: el.scrollHeight,
            prevTop: el.scrollTop,
            prevMaxScroll: Math.max(0, el.scrollHeight - el.clientHeight),
            anchorBlockKey: refreshedBlock?.key ?? pendingScrollAnchorRef.current.anchorBlockKey,
            anchorOffsetInViewport:
              refreshedBlock?.offsetInViewport ??
              pendingScrollAnchorRef.current.anchorOffsetInViewport,
          };
        }
      }
      if (
        !pendingScrollAnchorRef.current &&
        (!nextAtBottom || userScrollUpIntent) &&
        !olderMessagesError &&
        el.scrollTop <= TOP_LAZY_LOAD_THRESHOLD_PX
      ) {
        triggerLoadOlderMessages();
      }
    },
    [
      completePendingScrollArrival,
      corridorWidthAnim,
      loadingOlderMessages,
      olderMessagesError,
      triggerLoadOlderMessages,
    ],
  );

  // 走廊宽度动画落稳后，若仍处于吸底态则一次性紧贴底缘，避免收起变宽内容变短后产生底部留白。
  React.useEffect(() => {
    return corridorWidthAnim.subscribe((animating) => {
      if (animating) {
        smoothFollowerRef.current?.cancel();
        layoutTransitionUntilRef.current = Math.max(
          layoutTransitionUntilRef.current,
          performance.now() + 450,
        );
        return;
      }
      if (atBottomRef.current && !scrollLocked) {
        const viewport = getActiveScrollElement();
        if (viewport) {
          smoothFollowerRef.current?.cancel();
          viewportRef.current?.scrollToBottom('auto');
          prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
        }
      }
    });
  }, [corridorWidthAnim, getActiveScrollElement, scrollLocked]);

  const lastCommittedTurnId =
    effectiveCommittedTurns.length > 0
      ? effectiveCommittedTurns[effectiveCommittedTurns.length - 1]?.turnId ?? null
      : null;
  const blockedQuestionToolIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const approval of pendingApprovals) {
      if (approval.toolCallId) {
        ids.add(approval.toolCallId);
      }
      if (isAskUserQuestionToolName(approval.toolName)) {
        ids.add('__ask_question_pending__');
      }
    }
    return ids;
  }, [pendingApprovals]);

  const providerDisplayNames = React.useMemo(() => {
    const map = new Map<string, string>();
    const catalog = buildProviderCatalog(harnesses);
    for (const entry of catalog) {
      if (entry.providerId && entry.displayName) {
        map.set(entry.providerId, entry.displayName);
        map.set(entry.providerId.toLowerCase(), entry.displayName);
      }
    }
    return map;
  }, [harnesses]);

  const markerByFirstTurnId = React.useMemo(() => {
    const map = new Map<string, TimelineContinuationMarker>();
    for (const marker of continuationMarkers ?? []) {
      if (marker.firstTurnId) {
        map.set(marker.firstTurnId, marker);
      }
    }
    return map;
  }, [continuationMarkers]);

  const activeTurnMarker = React.useMemo(() => {
    if (!activeTurnId) return null;
    const marker = markerByFirstTurnId.get(activeTurnId) ?? null;
    if (!marker) return null;
    if (committedTurns.some((turn) => turn.turnId === activeTurnId)) {
      return null;
    }
    return marker;
  }, [activeTurnId, committedTurns, markerByFirstTurnId]);

  const handleJumpToMarkerSource = React.useCallback(
    (marker: TimelineContinuationMarker) => {
      const root = getActiveScrollElement();
      if (!root) return;
      const candidateTurnIds: string[] = [];
      if (marker.throughTurnId) {
        candidateTurnIds.push(marker.throughTurnId);
      }
      const firstIdx = committedTurns.findIndex((t) => t.turnId === marker.firstTurnId);
      if (firstIdx > 0 && committedTurns[firstIdx - 1]) {
        candidateTurnIds.push(committedTurns[firstIdx - 1]!.turnId);
      }
      for (const targetId of candidateTurnIds) {
        const el = Array.from(root.querySelectorAll<HTMLElement>('[data-turn-id]')).find(
          (node) => node.dataset.turnId === targetId,
        );
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
    },
    [committedTurns, getActiveScrollElement],
  );

  // 仅订阅布尔值而非整个 activeTurn 对象，彻底守住 BUG 0100 高频流式 0 历史重渲染契约
  const activeTurnStartsWithAskReply = useSessionStore((s) =>
    Boolean(s.activeTurn && turnStartsWithAskQuestionReply(s.activeTurn)),
  );
  const turnIdsFollowedByAskReply = React.useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < effectiveCommittedTurns.length; i += 1) {
      if (i + 1 < effectiveCommittedTurns.length) {
        if (turnStartsWithAskQuestionReply(effectiveCommittedTurns[i + 1]!)) {
          set.add(effectiveCommittedTurns[i]!.turnId);
        }
      } else if (activeTurnStartsWithAskReply) {
        set.add(effectiveCommittedTurns[i]!.turnId);
      }
    }
    return set;
  }, [activeTurnStartsWithAskReply, effectiveCommittedTurns]);

  const ensureTurnDisplay = React.useCallback(
    (turnId: string): TurnDisplay => {
      let entry = timelineCache.get(turnId);
      if (!entry) {
        entry = {
          expandedSegments: new Set(),
          details: new Set(),
          collapsedGroups: new Set(),
          expandedBrowserGroups: new Set(),
        };
        timelineCache.set(turnId, entry);
      }
      return entry;
    },
    [timelineCache],
  );

  const expandAnchor = useTimelineExpandAnchor();

  const handleToggleBlockSegment = React.useCallback(
    (turnId: string, segmentId: string, buttonEl?: HTMLElement) => {
      expandAnchor.lock(buttonEl);
      const entry = ensureTurnDisplay(turnId);
      if (entry.expandedSegments.has(segmentId)) {
        entry.expandedSegments.delete(segmentId);
      } else {
        entry.expandedSegments.add(segmentId);
      }
      entry.collapsedGroups.clear();
      bumpDisplayRevision();
    },
    [ensureTurnDisplay, expandAnchor],
  );

  const handleToggleBlockToolGroup = React.useCallback(
    (turnId: string, groupId: string, buttonEl?: HTMLElement) => {
      expandAnchor.lock(buttonEl);
      const entry = ensureTurnDisplay(turnId);
      if (entry.collapsedGroups.has(groupId)) {
        entry.collapsedGroups.delete(groupId);
      } else {
        entry.collapsedGroups.add(groupId);
      }
      bumpDisplayRevision();
    },
    [ensureTurnDisplay, expandAnchor],
  );

  const handleToggleBlockBrowserGroup = React.useCallback(
    (turnId: string, groupId: string, isLiveTail: boolean, buttonEl?: HTMLElement) => {
      expandAnchor.lock(buttonEl);
      const entry = ensureTurnDisplay(turnId);
      if (isLiveTail) {
        if (entry.collapsedGroups.has(groupId)) {
          entry.collapsedGroups.delete(groupId);
        } else {
          entry.collapsedGroups.add(groupId);
        }
      } else if (entry.expandedBrowserGroups.has(groupId)) {
        entry.expandedBrowserGroups.delete(groupId);
      } else {
        entry.expandedBrowserGroups.add(groupId);
      }
      bumpDisplayRevision();
    },
    [ensureTurnDisplay, expandAnchor],
  );

  const handleBlockSettled = React.useCallback(() => {
    expandAnchor.settle();
    viewportRef.current?.notifyBlockSettled();
  }, [expandAnchor]);

  // 将所有已提交历史轮次通过 WeakMap 记忆化的纯函数拍平为唯一单层有序渲染块序列（design/0052 §2.4B）；
  // 布局门禁未放行、快照加载中或首帧未解锁异步挂载时直接短路返回空序列，避免与 RightSide / 悬浮看板动画争抢主线程。
  const {
    committedBlocks,
    firstBlockKeyByTurnId,
    activeTurnLeadingChainTone,
    activeTurnPrecededByProse,
  } = React.useMemo(() => {
    void displayRevision;
    const flat: TimelineRenderBlock[] = [];
    const firstKeyMap = new Map<string, string>();
    if (!timelineDataReady) {
      return {
        committedBlocks: flat,
        firstBlockKeyByTurnId: firstKeyMap,
        activeTurnLeadingChainTone: null as SemanticRailTone | null,
        activeTurnPrecededByProse: false,
      };
    }
    let pendingLeadingTone: SemanticRailTone | null = null;
    let prevEndedWithProse = false;
    for (const turn of effectiveCommittedTurns) {
      const isLatestTurn = !hasActiveTurn && turn.turnId === lastCommittedTurnId;
      const entry = timelineCache.get(turn.turnId);
      const followedByAsk = turnIdsFollowedByAskReply.has(turn.turnId);
      const startsWithAsk = turnStartsWithAskQuestionReply(turn);
      const leadingChainTone = startsWithAsk ? pendingLeadingTone : null;
      const precededByAssistantProse = startsWithAsk && prevEndedWithProse;
      const turnBlocks = flattenTurnToBlocks(turn, {
        mode: timelineDisplayMode,
        recentCount: timelineRecentCount,
        expandedSegments: entry?.expandedSegments,
        collapsedGroups: entry?.collapsedGroups,
        expandedBrowserGroups: entry?.expandedBrowserGroups,
        isActiveTurn: false,
        isLatestTurn,
        hasSubsequentAskReply: followedByAsk,
        leadingChainTone,
        precededByAssistantProse,
        trailingChainTone: followedByAsk ? 'lapis' : null,
        pendingApprovalToolIds: isLatestTurn ? blockedQuestionToolIds : undefined,
        continuationMarker: markerByFirstTurnId.get(turn.turnId) ?? null,
      });
      pendingLeadingTone = followedByAsk ? resolveTurnTrailingRailTone(turnBlocks) : null;
      prevEndedWithProse = resolveTurnEndsWithFinalProse(turnBlocks);
      const firstContentBlock = turnBlocks.find((b) => b.kind !== 'continuation_marker');
      if (firstContentBlock && !firstKeyMap.has(turn.turnId)) {
        firstKeyMap.set(turn.turnId, firstContentBlock.key);
      }
      for (const block of turnBlocks) {
        flat.push(block);
      }
    }
    return {
      committedBlocks: flat,
      firstBlockKeyByTurnId: firstKeyMap,
      activeTurnLeadingChainTone: activeTurnStartsWithAskReply ? pendingLeadingTone : null,
      activeTurnPrecededByProse: activeTurnStartsWithAskReply && prevEndedWithProse,
    };
  }, [
    activeTurnStartsWithAskReply,
    blockedQuestionToolIds,
    displayRevision,
    effectiveCommittedTurns,
    hasActiveTurn,
    lastCommittedTurnId,
    markerByFirstTurnId,
    timelineCache,
    timelineDataReady,
    timelineDisplayMode,
    timelineRecentCount,
    turnIdsFollowedByAskReply,
  ]);

  const prevSettleStateRef = React.useRef<{
    sessionId: string | null;
    hasActiveTurn: boolean;
    committedCount: number;
    blockCount: number;
  }>({
    sessionId: activeSessionId,
    hasActiveTurn,
    committedCount: effectiveCommittedTurns.length,
    blockCount: committedBlocks.length,
  });

  // 同会话轮次结算（activeTurn -> null）、已提交轮次追加或扁平块数变动时，
  // 在绘制前同步压底并开启短暂布局过渡护栏，防止活动尾部卸载或步骤自动折叠导致浏览器 clamp scrollTop 后视口上跳。
  React.useLayoutEffect(() => {
    const prev = prevSettleStateRef.current;
    const sameSession = prev.sessionId === activeSessionId;
    const turnJustSettled = sameSession && prev.hasActiveTurn && !hasActiveTurn;
    const committedGrew = sameSession && effectiveCommittedTurns.length > prev.committedCount;
    const blocksChanged = sameSession && committedBlocks.length !== prev.blockCount;
    prevSettleStateRef.current = {
      sessionId: activeSessionId,
      hasActiveTurn,
      committedCount: effectiveCommittedTurns.length,
      blockCount: committedBlocks.length,
    };

    if (justRestoredOlderAnchorRef.current) {
      justRestoredOlderAnchorRef.current = false;
      return;
    }
    if (!isTimelineLiveVisible || pendingScrollAnchorRef.current) return;
    if (!turnJustSettled && !committedGrew && !blocksChanged) return;
    if (!atBottomRef.current || performance.now() <= userScrollUpUntilRef.current) return;

    const viewport = viewportRef.current?.getScrollElement();
    if (!viewport || viewport.dataset.timelinePositioning) return;

    layoutTransitionUntilRef.current = Math.max(
      layoutTransitionUntilRef.current,
      performance.now() + TURN_SETTLE_LAYOUT_WINDOW_MS,
    );
    smoothFollowerRef.current?.cancel();
    viewportRef.current?.scrollToBottom('auto');
    prevViewportMetricsRef.current = readScrollViewportMetrics(viewport);
    scheduleSettleBottom({ passes: turnJustSettled ? 4 : 2 });
  }, [
    activeSessionId,
    committedBlocks.length,
    effectiveCommittedTurns.length,
    hasActiveTurn,
    isTimelineLiveVisible,
    scheduleSettleBottom,
  ]);

  const handleJumpToMarkerSourceResolved = React.useCallback(
    (marker: TimelineContinuationMarker) => {
      const candidateTurnIds: string[] = [];
      if (marker.throughTurnId) {
        candidateTurnIds.push(marker.throughTurnId);
      }
      const firstIdx = committedTurns.findIndex((t) => t.turnId === marker.firstTurnId);
      if (firstIdx > 0 && committedTurns[firstIdx - 1]) {
        candidateTurnIds.push(committedTurns[firstIdx - 1]!.turnId);
      }
      for (const targetId of candidateTurnIds) {
        const blockKey = firstBlockKeyByTurnId.get(targetId);
        if (blockKey && viewportRef.current?.scrollToKey(blockKey, 'smooth')) {
          return;
        }
      }
      handleJumpToMarkerSource(marker);
    },
    [committedTurns, firstBlockKeyByTurnId, handleJumpToMarkerSource],
  );

  const getBlockKey = React.useCallback((block: TimelineRenderBlock) => block.key, []);

  const isSessionWritableForQuickShell = React.useMemo(() => {
    if (!activeSessionId || archived) return false;
    if (sessionMeta.controlMode === 'SESSION_CONTROL_MODE_AI_MANAGED') return false;
    if (sessionMeta.continuationState === 'CONTINUATION_PHASE_RECONCILE_REQUIRED') return false;
    return true;
  }, [activeSessionId, archived, sessionMeta.continuationState, sessionMeta.controlMode]);

  const [highlightedQuickShellTaskId, setHighlightedQuickShellTaskId] = React.useState<
    string | null
  >(null);
  const quickShellHighlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const committedBlocksRef = React.useRef(committedBlocks);
  committedBlocksRef.current = committedBlocks;

  React.useEffect(() => {
    const unsubscribe = subscribeJumpToQuickShellTask((taskId) => {
      const cleanId = taskId.trim();
      if (!cleanId) return;
      const targetBlock = committedBlocksRef.current.find(
        (b) => b.kind === 'quick_shell_card' && b.item.block.taskId === cleanId,
      );
      if (targetBlock) {
        viewportRef.current?.scrollToKey(targetBlock.key, 'smooth');
      } else {
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(cleanId)
            : cleanId.replace(/"/g, '\\"');
        const el = document.querySelector<HTMLElement>(`[data-quick-shell-task-id="${escaped}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setHighlightedQuickShellTaskId(cleanId);
      if (quickShellHighlightTimerRef.current) {
        clearTimeout(quickShellHighlightTimerRef.current);
      }
      quickShellHighlightTimerRef.current = setTimeout(() => {
        setHighlightedQuickShellTaskId((prev) => (prev === cleanId ? null : prev));
      }, 2200);
    });
    return () => {
      unsubscribe();
      if (quickShellHighlightTimerRef.current) {
        clearTimeout(quickShellHighlightTimerRef.current);
      }
    };
  }, []);

  const chatMarkdownHostRuntime = React.useMemo<MarkdownHostRuntimeContextValue>(
    () => ({
      nodeId: activeNodeIdForQuickShell,
      sessionId: activeSessionId || undefined,
      workingDir: sessionEffectiveWorkspaceRoot || undefined,
      isSessionWritable: isSessionWritableForQuickShell,
      onBlockLayoutSettled: handleBlockSettled,
    }),
    [
      activeNodeIdForQuickShell,
      activeSessionId,
      handleBlockSettled,
      isSessionWritableForQuickShell,
      sessionEffectiveWorkspaceRoot,
    ],
  );

  const errorPresentation = React.useMemo(
    () =>
      resolveTimelineErrorPresentation({
        committedBlocks,
        lastCommittedTurnId,
        hasActiveTurn,
        lastError,
        lastErrorReason,
        lastErrorSource,
        lastErrorTurnId,
      }),
    [
      committedBlocks,
      hasActiveTurn,
      lastCommittedTurnId,
      lastError,
      lastErrorReason,
      lastErrorSource,
      lastErrorTurnId,
    ],
  );

  const renderFlowBlock = React.useCallback(
    (block: TimelineRenderBlock) => {
      const entry = ensureTurnDisplay(block.turnId);
      const isLatestTurn = !hasActiveTurn && block.turnId === lastCommittedTurnId;
      const errorPresentationMode =
        block.kind === 'turn_failed_notice'
          ? block.key === errorPresentation.primaryFailedBlockKey
            ? 'expanded'
            : block.key === errorPresentation.absorbedFailedBlockKey
              ? 'hidden'
              : 'collapsed'
          : undefined;
      return (
        <FlowTimelineBlockView
          block={block}
          isActiveTurn={false}
          isStreamingTail={false}
          isHydrated
          pendingApprovalToolIds={isLatestTurn ? blockedQuestionToolIds : undefined}
          expandedDetails={entry.details}
          onToggleSegment={handleToggleBlockSegment}
          onToggleToolGroup={handleToggleBlockToolGroup}
          onToggleBrowserGroup={handleToggleBlockBrowserGroup}
          animatedStepIds={animatedStepIdsRef.current}
          onBlockSettled={handleBlockSettled}
          onJumpToMarkerSource={handleJumpToMarkerSourceResolved}
          providerDisplayNames={providerDisplayNames}
          capabilities={capabilities}
          canFork={canForkSession}
          onForkFromTurn={handleForkFromTurn}
          canRollback={canRollbackSession}
          canRollbackFiles={canRollbackFilesSession}
          checkpointSummary={checkpointByTurnId.get(block.turnId) ?? null}
          onRollbackToTurn={archived ? undefined : handleRollbackToTurn}
          onRecoverFailedTurn={archived ? undefined : onRecoverFailedTurn}
          onRetryFailedTurn={archived ? undefined : onRetryFailedTurn}
          retryFailedTurnDisabled={sendSuggestedPromptDisabled}
          onOpenDiff={onOpenDiff}
          onOpenCheckpoints={onOpenCheckpoints}
          insideRecentConveyor={timelineDisplayMode === 'recent' && block.kind === 'activity_step'}
          markTurnAnchor={firstBlockKeyByTurnId.get(block.turnId) === block.key}
          highlightedQuickShellTaskId={highlightedQuickShellTaskId}
          activeSessionId={activeSessionId}
          activeNodeId={activeNodeIdForQuickShell}
          isSessionWritable={isSessionWritableForQuickShell}
          errorPresentationMode={errorPresentationMode}
        />
      );
    },
    [
      archived,
      blockedQuestionToolIds,
      canForkSession,
      canRollbackFilesSession,
      canRollbackSession,
      capabilities,
      checkpointByTurnId,
      ensureTurnDisplay,
      errorPresentation.absorbedFailedBlockKey,
      errorPresentation.primaryFailedBlockKey,
      firstBlockKeyByTurnId,
      handleBlockSettled,
      handleForkFromTurn,
      handleJumpToMarkerSourceResolved,
      handleRollbackToTurn,
      handleToggleBlockSegment,
      handleToggleBlockToolGroup,
      hasActiveTurn,
      highlightedQuickShellTaskId,
      isSessionWritableForQuickShell,
      activeNodeIdForQuickShell,
      activeSessionId,
      lastCommittedTurnId,
      onOpenCheckpoints,
      onOpenDiff,
      onRecoverFailedTurn,
      onRetryFailedTurn,
      providerDisplayNames,
      sendSuggestedPromptDisabled,
      timelineDisplayMode,
    ],
  );

  const gapBanner = streamGapNotice ? (
    <div
      role="status"
      data-slot="stream-gap-notice"
      style={stageMaxWidthStyle}
      className="mx-auto mb-3 flex w-full items-center justify-between gap-2 rounded-lg border border-amber/30 bg-card px-3.5 py-2 text-[12.5px] text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <RefreshCw className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
        <span className="truncate">{streamGapNotice.message}</span>
      </div>
      <button
        type="button"
        onClick={dismissStreamGapNotice}
        aria-label={t('timeline.dismissSyncNotice')}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  ) : null;

  const handleResyncAfterError = React.useCallback(async () => {
    if (!activeSessionId) return;
    dismissLastError();
    await selectSession(activeSessionId);
  }, [activeSessionId, dismissLastError, selectSession]);

  const lastCommittedTurn =
    effectiveCommittedTurns.length > 0
      ? effectiveCommittedTurns[effectiveCommittedTurns.length - 1]
      : null;
  const absorbedFailedTurn = errorPresentation.absorbedFailedTurnBlock?.turn ?? null;
  const retryTargetTurn = absorbedFailedTurn ?? lastCommittedTurn;
  const retryTargetTurnHasUserText = Boolean(
    retryTargetTurn?.items.some((item) => item.kind === 'user' && item.text.trim().length > 0),
  );
  const isDisconnectLikeError = Boolean(
    lastError &&
      /disconnect|stream|unavailable|reset|eof|closed|timeout|deadline|network|fetch|断连|断开|连接|同步/i.test(
        lastError,
      ),
  );

  const bottomErrorCard =
    errorPresentation.showBottomErrorCard && lastError ? (
      <TimelineErrorCard
        dataSlot="timeline-error-notice"
        title={isDisconnectLikeError ? t('errors.disconnectTitle') : t('errors.updateErrorTitle')}
        errorAction={isDisconnectLikeError ? t('errors.disconnectAction') : t('errors.updateErrorAction')}
        errorMessage={lastError}
        errorReason={lastErrorReason}
        errorMetadata={lastErrorMetadata}
        secondaryErrors={errorPresentation.bottomSecondaryErrors}
        tone="destructive"
        icon={isDisconnectLikeError ? 'disconnect' : 'error'}
        onResync={activeSessionId ? handleResyncAfterError : undefined}
        onRetryDirect={
          !archived &&
          !hasActiveTurn &&
          retryTargetTurn &&
          retryTargetTurnHasUserText &&
          onRetryFailedTurn
            ? () => onRetryFailedTurn(retryTargetTurn)
            : undefined
        }
        retryDirectLabel={absorbedFailedTurn ? undefined : t('errors.retryLastDirect')}
        retryDirectDisabled={sendSuggestedPromptDisabled}
        onFillComposer={
          !archived &&
          absorbedFailedTurn &&
          retryTargetTurnHasUserText &&
          onRecoverFailedTurn
            ? () => onRecoverFailedTurn(absorbedFailedTurn)
            : undefined
        }
        onRollback={
          !archived &&
          absorbedFailedTurn &&
          canRollbackSession
            ? () => handleRollbackToTurn(absorbedFailedTurn, 'ROLLBACK_MODE_CONVERSATION_ONLY')
            : undefined
        }
        onDismiss={dismissLastError}
        suppressEntranceMotion={timelineTransition.stage === 'entering'}
        className="mt-4 mb-1"
      />
    ) : null;

  const olderHistoryBanner = hasMoreMessages ? (
    <div style={stageMaxWidthStyle} className="mx-auto mb-2 flex w-full justify-center">
      <button
        type="button"
        disabled={loadingOlderMessages}
        onClick={triggerLoadOlderMessages}
        data-slot="load-older-messages-btn"
        data-state={
          loadingOlderMessages ? 'loading' : olderMessagesError ? 'error' : 'idle'
        }
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium tx-fast disabled:cursor-default disabled:opacity-70 cursor-pointer',
          olderMessagesError
            ? 'border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive/10'
            : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        {loadingOlderMessages ? (
          <>
            <Loader2 className="size-3 spin-slow" strokeWidth={1.75} />
            <span>{t('timeline.loadingOlder')}</span>
          </>
        ) : olderMessagesError ? (
          <>
            <RefreshCw className="size-3" strokeWidth={1.75} />
            <span>{t('timeline.loadOlderFailed')}</span>
          </>
        ) : (
          <span>{t('timeline.loadOlder')}</span>
        )}
      </button>
    </div>
  ) : null;

  // 跨轮问答的上下两段轨线分别止于历史区底部和活跃区顶部，中间不能再留轮间距。
  const joinsHistoryRail = activeTurnLeadingChainTone !== null && !firstMessage && !activeTurnMarker;
  const tailElement = (
    <>
      {activeTurnMarker ? (
        <ContinuationMarkerRow
          marker={activeTurnMarker}
          providerDisplayNames={providerDisplayNames}
          onJumpToSource={handleJumpToMarkerSource}
          className="mb-5"
        />
      ) : null}
      <ActiveTurnTail
        animatedStepIds={animatedStepIdsRef.current}
        leadingChainTone={activeTurnLeadingChainTone}
        precededByAssistantProse={activeTurnPrecededByProse}
        onTailUpdate={handleTailUpdate}
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />
    </>
  );

  const scrollRightPaddingStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      columnBoardReservePx > 0
        ? { paddingRight: `${columnBoardReservePx + 16}px` }
        : undefined,
    [columnBoardReservePx],
  );
  const chatCenterReserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      columnBoardReservePx > 0
        ? { paddingRight: `${columnBoardReservePx + 24}px` }
        : undefined,
    [columnBoardReservePx],
  );

  const displaySessionKey = timelineTransition.renderedKey || (activeSessionId ?? 'none');
  // full 档由 runSequentialTimelineEntrance 负责逐块严格按序滑入，外层不叠加整体位移；
  // reduced 档由外层容器执行 <= 110ms 纯透明淡入，off 档 0ms 直出。
  const useReducedStageFade =
    effectiveMotionMode === 'reduced' && timelineTransition.stage === 'entering';
  const stageInitial = useReducedStageFade ? viewSwitchPreset.enter.initial : false;
  const stageAnimateTarget = useReducedStageFade
    ? viewSwitchPreset.enter.animate
    : { opacity: 1, y: 0 };
  const stageTransition = useReducedStageFade
    ? viewSwitchPreset.enter.transition
    : { duration: 0 };

  return (
    <TimelineDisplayContext.Provider value={timelineCache}>
    <div
      data-slot="chat-timeline"
      data-scroll-locked={scrollLocked ? 'true' : undefined}
      data-transition-stage={loadingSnapshot && firstMessage ? 'first-message' : timelineTransition.stage}
      onPointerDownCapture={handleTimelinePointerDownCapture}
      onKeyDownCapture={handleTimelineKeyDownCapture}
      className={cn('contain-panel isolate relative flex min-h-0 flex-1 flex-col pr-2', className)}
    >
      {loadingSnapshot && firstMessage ? (
        <div
          data-timeline-scroll=""
          data-rim-placeholder="true"
          data-scroll-locked={scrollLocked ? 'true' : undefined}
          onWheel={handleViewportWheel}
          style={scrollRightPaddingStyle}
          className={cn(
            'verdor-floating-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto pl-6 pr-4',
            TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS,
            hasFloatingPlan ? 'pt-14' : 'pt-4',
            scrollLocked && 'overscroll-none',
          )}
        >
          <CorridorColumn style={stageMaxWidthStyle} className="mx-auto flex w-full flex-col pt-1 pb-2">
            <FirstMessage {...firstMessage} />
          </CorridorColumn>
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {timelineTransition.showContent ? (
            <m.div
              key={`timeline-stage:${displaySessionKey}`}
              data-slot="timeline-stage-motion"
              data-stage={timelineTransition.stage}
              initial={stageInitial}
              animate={stageAnimateTarget}
              transition={stageTransition}
              onAnimationComplete={() => {
                if (useReducedStageFade) {
                  timelineTransition.markEnterSettled();
                }
              }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <MarkdownHostRuntimeContext.Provider value={chatMarkdownHostRuntime}>
              <FlowTimelineViewport
                viewportRef={viewportRef}
                resetKey={displaySessionKey}
                initialAlignToBottom
                deferProgressiveExpansion={timelineTransition.stage === 'entering'}
                blocks={committedBlocks}
                getKey={getBlockKey}
                estimateHeight={estimateTimelineBlockHeight}
                renderBlock={renderFlowBlock}
                virtualThreshold={FLOW_VIRTUAL_THRESHOLD}
                isAtBottomRef={atBottomRef}
                scrollLocked={scrollLocked}
                dataPlanPadded={hasFloatingPlan}
                onScroll={handleViewportScroll}
                onWheel={handleViewportWheel}
                onTouchStart={handleViewportTouchStart}
                onTouchMove={handleViewportTouchMove}
                style={scrollRightPaddingStyle}
                columnStyle={stageMaxWidthStyle}
                className={cn(hasFloatingPlan ? 'pt-14' : 'pt-4')}
                header={
                  gapBanner || olderHistoryBanner ? (
                    <CorridorColumn style={stageMaxWidthStyle} className="mx-auto w-full space-y-3 pb-3">
                      {gapBanner}
                      {olderHistoryBanner}
                    </CorridorColumn>
                  ) : null
                }
                footer={
                  <div
                    data-slot="chat-timeline-footer"
                    className={cn('flex flex-col pb-2', !joinsHistoryRail && 'pt-1')}
                  >
                    {firstMessage ? <FirstMessage {...firstMessage} /> : null}
                    {tailElement}
                    {/* BUG 0207 (P1-2): 用纯 <div> 包裹内部根为 <m.div> 的底部报错卡与对话回顾，
                        使 collectOrderedEntranceTargets 统一驱动普通 DOM 节点走 styleSubjectEffect + releaseElement，
                        杜绝直接动画化 Motion VisualElement 导致内部动画互相抢跑与 cancel 残留 y=10。 */}
                    {bottomErrorCard ? (
                      <div data-slot="timeline-footer-error-wrap" className="w-full">
                        {bottomErrorCard}
                      </div>
                    ) : null}
                    {showSessionRecap && activeSessionId ? (
                      <div data-slot="timeline-footer-recap-wrap" className="w-full">
                        <SessionRecapBar
                          key={`recap:${activeSessionId}`}
                          sessionId={activeSessionId}
                          onVisibilityChange={onRecapVisibilityChange}
                          onSendSuggestedPrompt={onSendSuggestedPrompt}
                          sendSuggestedPromptDisabled={sendSuggestedPromptDisabled}
                          suppressEntranceMotion={timelineTransition.stage === 'entering'}
                        />
                      </div>
                    ) : null}
                    {!firstMessage && !isPendingInitialReveal && committedTurns.length === 0 ? (
                      <EmptySessionPlaceholder />
                    ) : null}
                  </div>
                }
              />
              </MarkdownHostRuntimeContext.Provider>
            </m.div>
          ) : (
            <div
              data-slot="timeline-async-blank"
              className="min-h-0 flex-1"
              style={chatCenterReserveStyle}
              aria-hidden="true"
            />
          )}

          {/* 满 1s 仍未就绪时才柔和淡入结构化无转圈骨架屏；常规 < 1s 切换全程零闪烁（BUG 0166）。 */}
          <AnimatePresence>
            {timelineTransition.showSkeleton ? (
              <m.div
                key={`timeline-skeleton:${activeSessionId ?? 'none'}`}
                data-slot="timeline-async-skeleton-layer"
                initial={viewSwitchPreset.skeleton.initial}
                animate={viewSwitchPreset.skeleton.animate}
                exit={viewSwitchPreset.skeleton.exit}
                transition={viewSwitchPreset.skeleton.transition}
                style={scrollRightPaddingStyle}
                className={cn(
                  'pointer-events-none absolute inset-0 overflow-hidden pl-6 pr-4',
                  TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS,
                  hasFloatingPlan ? 'pt-14' : 'pt-4',
                )}
              >
                <CorridorColumn style={stageMaxWidthStyle} className="mx-auto flex w-full flex-col">
                  <SheetContentLoading
                    variant="timeline"
                    dataSlot="timeline-async-skeleton"
                    className="p-0"
                  />
                </CorridorColumn>
              </m.div>
            ) : null}
          </AnimatePresence>
        </div>
      )}

      {/* 仅对滚动视口上下沿施加平滑 Alpha 渐入渐出，无额外遮罩层与滤镜。 */}
      <ScrollEdgeBlurFade
        getScrollElement={getActiveScrollElement}
        observeKey={`${activeSessionId ?? ''}:${timelineTransition.stage}`}
        topHeightPx={hasFloatingPlan ? 52 : 44}
      />

      {/* 仅使用透明度与位移的合成层吸底按钮，避免触发重排或绘制闪烁；悬浮 Rim 探出时自动抬高避让，锁定底层滚动期间隐藏防干扰。 */}
      {(() => {
        const safeRimOffsetPx =
          Number.isFinite(bottomFloatingRimOffsetPx) && bottomFloatingRimOffsetPx > 0
            ? Math.round(bottomFloatingRimOffsetPx)
            : 0;
        const anchorStyle: React.CSSProperties | undefined =
          columnBoardReservePx > 0 || safeRimOffsetPx > 0
            ? {
                ...(columnBoardReservePx > 0
                  ? { paddingLeft: '24px', paddingRight: `${columnBoardReservePx + 16}px` }
                  : undefined),
                ...(safeRimOffsetPx > 0
                  ? { transform: `translate3d(0, -${safeRimOffsetPx}px, 0)` }
                  : undefined),
              }
            : undefined;
        return (
          <div
            data-slot="scroll-to-bottom-anchor"
            data-rim-offset-px={safeRimOffsetPx > 0 ? String(safeRimOffsetPx) : undefined}
            style={anchorStyle}
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-3 z-[var(--z-local-float)] flex justify-center',
              resolvedMotionMode !== 'off' &&
                'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
            )}
          >
            <CorridorColumn>
              <div
                className={cn(
                  'transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
                  atBottom || scrollLocked ? 'translate-y-2 opacity-0' : 'translate-y-0 opacity-100',
                )}
              >
                <button
                  type="button"
                  tabIndex={atBottom || scrollLocked ? -1 : 0}
                  onClick={handleScrollToBottomButtonClick}
                  aria-label={t('timeline.scrollToBottom')}
                  data-slot="scroll-to-bottom-btn"
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[12.5px] font-medium text-foreground shadow-sm tx-fast hover:bg-accent',
                    atBottom || scrollLocked
                      ? 'pointer-events-none'
                      : 'pointer-events-auto cursor-pointer',
                  )}
                >
                  <ArrowDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                  <span>{t('timeline.scrollToBottom')}</span>
                </button>
              </div>
            </CorridorColumn>
          </div>
        );
      })()}

      <Dialog
        open={Boolean(pendingDriftConfirm)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !confirmingForceRollback) {
            setPendingDriftConfirm(null);
          }
        }}
      >
        <DialogContent data-slot="rollback-external-drift-dialog" className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t('rollback.driftTitle')}</DialogTitle>
            <DialogDescription>
              {t('rollback.driftDescPrefix')}{' '}
              <span className="font-mono text-foreground">/redo</span>{' '}
              {t('rollback.driftDescSuffix')}
            </DialogDescription>
          </DialogHeader>
          {externalDriftFiles.length > 0 ? (
            <div className="max-h-28 overflow-y-auto rounded-md border border-border/80 bg-muted/45 px-3 py-2 font-mono text-[11.5px] text-foreground select-text">
              {externalDriftFiles.slice(0, 8).map((file) => (
                <div key={file} className="truncate py-0.5">
                  {file}
                </div>
              ))}
              {externalDriftFiles.length > 8 ? (
                <div className="pt-0.5 text-muted-foreground">
                  {t('rollback.driftMoreFiles', { count: externalDriftFiles.length })}
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" size="sm" />}>{t('rollback.cancel')}</DialogClose>
            <Button
              variant="default"
              size="sm"
              data-slot="rollback-confirm-force-btn"
              disabled={confirmingForceRollback}
              onClick={() => void handleConfirmForceRollback()}
            >
              {confirmingForceRollback ? t('rollback.restoring') : t('rollback.confirmRestore')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </TimelineDisplayContext.Provider>
  );
});

// ==============================
// 私有阈值常量与空状态占位符
// ==============================

const TOP_LAZY_LOAD_THRESHOLD_PX = 120; // 向上滚动接近顶部时自动触发历史懒加载的像素阈值
const TOP_REVEAL_ON_UNSCROLLABLE_LOAD_PX = 96; // 不可滚动视口加载更早历史后向上轻推露出的像素高度
const TURN_SETTLE_LAYOUT_WINDOW_MS = 320; // 轮次结算时吸收单帧 DOM 高度收缩-回弹的短暂过渡护栏（ms）

/** 判断滚轮/触摸目标是否位于仍有向上滚动余量的内部可滚容器内，防止误触主时间轴加载更早历史。 */
function hasScrollableAncestorWithUpwardRoom(
  target: EventTarget | null,
  boundary: HTMLElement,
): boolean {
  let node: HTMLElement | null = null;
  if (target && typeof target === 'object') {
    const candidate = target as Partial<HTMLElement> & { parentElement?: HTMLElement | null };
    if (typeof candidate.scrollTop === 'number' && typeof candidate.scrollHeight === 'number') {
      node = candidate as HTMLElement;
    } else if (candidate.parentElement) {
      node = candidate.parentElement;
    }
  }
  while (node && node !== boundary) {
    if (
      typeof node.scrollTop === 'number' &&
      typeof node.scrollHeight === 'number' &&
      typeof node.clientHeight === 'number' &&
      node.scrollTop > 0 &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      const overflowY =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(node).overflowY
          : node.style?.overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        return true;
      }
    }
    node = node.parentElement ?? null;
  }
  return false;
}

// 当会话既无已提交轮次又无进行中轮次与待审批请求时展示的居中空状态提示。
const EmptySessionPlaceholder = React.memo(function EmptySessionPlaceholder() {
  const { t } = useAppTranslation('chat');
  const hasActiveTurn = useSessionStore((s) => Boolean(s.activeTurn));
  const hasPendingApprovals = useSessionStore((s) => s.view.pendingApprovals.length > 0);
  const sessionTitle = useSessionStore((s) => s.view.session?.title ?? '');

  if (hasActiveTurn || hasPendingApprovals) return null;

  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <VerdorBrandIcon size={34} className="mb-3" />
      <h2 className="font-serif text-[24px] font-medium tracking-[-0.01em] text-foreground">
        {sessionTitle || t('timeline.emptyTitle')}
      </h2>
      <p className="mt-1.5 max-w-md text-[13.5px] leading-relaxed text-muted-foreground">
        {t('timeline.emptyDescPrefix')}{' '}
        <span className="font-mono text-foreground">@</span>{' '}
        {t('timeline.emptyDescMiddle')}{' '}
        <span className="font-mono text-foreground">/</span>{' '}
        {t('timeline.emptyDescSuffix')}
      </p>
    </div>
  );
});

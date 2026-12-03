/**
 * `[Renderer]` 幽篁桌面端无气泡对话时间轴、流式尾部隔离与工具活动渲染模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，负责装配会话主舞台、冻结历史对话轮次与隔离高频流式增量、
 * 按需切换虚拟滚动、呈现思考/工具/Git 活动细线时间轴以及流式代码 Diff 计数翻页。
 * 状态依赖 `useSessionStore`（`activeSessionId`、`committedTurns`、`activeTurn`、
 * `pendingApprovals`、`streamGapNotice`）、`useWorkspaceStore`（同步工作区与跳转 Diff 视图）
 * 以及 `useUiStore`（读取动效降级档位 `resolvedMotionMode` 与窗口可见性）。
 *
 * ## 核心导出分组
 *
 * - 页面与时间轴主画布：{@link SessionChatPage}、{@link SessionChatPageProps}、
 *   {@link ChatTimeline}、{@link ChatTimelineProps}、{@link VIRTUALIZATION_ITEM_THRESHOLD}
 * - 轮次与流式尾部隔离：{@link MessageTurn}、{@link MessageTurnProps}、
 *   {@link ActiveTurnTail}、{@link ActiveTurnTailProps}
 * - 活动时间轴与步骤组件：{@link ActivityTimeline}、{@link ActivityTimelineProps}、
 *   {@link ActivityTimelineNode}、{@link ThinkingTimelineItem}、
 *   {@link MAX_ANIMATED_STEPS_PER_BATCH}、{@link TIMELINE_STAGGER_STEP_MS}、
 *   {@link TimelineStep}、{@link TimelineStepProps}、{@link TimelineStepItem}
 * - 动效 Hook 与专属节点：{@link useTimelineEnterMotion}、{@link TimelineEnterMotionResult}、
 *   {@link TIMELINE_MAX_DELAY_MS}、{@link GitTimelineItem}、{@link GitTimelineItemProps}、
 *   {@link DiffFlipCounter}、{@link DiffFlipCounterProps}
 *
 * ## 性能与资源清理契约
 *
 * - {@link ChatTimeline} 仅订阅已提交历史 `committedTurns`，高频流式正文与步骤增量下沉至
 *   {@link ActiveTurnTail} 独立订阅，确保历史轮次零重渲染；
 * - 渐进模糊入场由 {@link useTimelineEnterMotion} 控制，动画结束或安全兜底定时器到期后自动移除
 *   `.tl-entering` 与内联 `will-change` 以释放 GPU 合成层；所有 `setTimeout` 与
 *   `requestAnimationFrame` 句柄均在组件卸载或依赖变化时清理；
 * - 内部子文件（`AssistantProse`、`markdownConfig`）不直接对外暴露，请通过本入口引用。
 *
 * @packageDocumentation
 */

export {
  ActiveTurnTail,
  type ActiveTurnTailProps,
} from './ActiveTurnTail';
export {
  ActivityTimeline,
  MAX_ANIMATED_STEPS_PER_BATCH,
  TIMELINE_STAGGER_STEP_MS,
  type ActivityTimelineNode,
  type ActivityTimelineProps,
  type ThinkingTimelineItem,
} from './ActivityTimeline';
export {
  ChatTimeline,
  VIRTUALIZATION_ITEM_THRESHOLD,
  type ChatTimelineProps,
} from './ChatTimeline';
export {
  DiffFlipCounter,
  type DiffFlipCounterProps,
} from './DiffFlipCounter';
export {
  GitTimelineItem,
  type GitTimelineItemProps,
} from './GitTimelineItem';
export {
  MessageTurn,
  type MessageTurnProps,
} from './MessageTurn';
export {
  SessionChatPage,
  type SessionChatPageProps,
} from './SessionChatPage';
export {
  TIMELINE_MAX_DELAY_MS,
  TimelineStep,
  useTimelineEnterMotion,
  type TimelineEnterMotionResult,
  type TimelineStepItem,
  type TimelineStepProps,
} from './TimelineStep';

/**
 * `[Renderer]` 会话时间线领域实体（活动分类、60fps 微批节流、状态归约、快照水合与节点解耦活跃态）统一入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，除微批器默认定时器回退外无强制 DOM 依赖。
 * 上层 Store（如 `session.store`）、适配器（`WebConnectAdapter`）与时间线渲染组件均应
 * 从本入口导入模型与纯逻辑函数。
 * 对应设计与规范见 `design/0006`（§5.1 帧合并）、`design/0022`、`design/0038`、`design/0052`、
 * `design/0081`、`design/0085`、`design/0093`、`design/0094`、`spec/0005`、`spec/0007` 与
 * `incidents/0011`、`incidents/0015`、`incidents/0016`、`incidents/0017`。
 *
 * ## 核心能力分组
 *
 * - **领域模型与空状态**：{@link ACTIVITY_VERB_LABELS}、{@link createEmptySessionViewState}、
 *   {@link toTimelineAttachments}、{@link SessionViewState}、{@link TimelineTurn}、{@link TimelineTurnStatus}、
 *   {@link TimelineItem}、{@link ToolCallTimelineItem}、{@link MessageTimelineItem}、
 *   {@link ApprovalResolvedBannerItem}、{@link TimelineAttachment}、{@link ActivityStepMeta}、
 *   {@link ActivityVerbKind}、{@link ActivityVerbLabel}、{@link GitEventMetadata}、
 *   {@link GitCommitMetadata}、{@link GitPushCommitEntry}、{@link GitPushMetadata}、
 *   {@link GitSwitchRepoMetadata}、{@link ContextWindowSummary}、{@link DiffStats}、
 *   {@link RepoContext}、{@link SessionUsageSummary}；
 * - **活动动词、插件/Git 格式化与旧端内置工具兼容**：{@link classifyActivityStep}、{@link parseDiffStats}、
 *   {@link classifyPluginToolStep}、{@link isGitToolCall}、{@link deriveLegacyNativeToolHint}（`design/0093`）；
 * - **60fps 多设备微批帧节流器**：{@link createRendererStreamBatcher}、{@link RendererStreamBatcherOptions}、
 *   {@link RendererStreamBatcher}（按 `(nodeId, sessionId, turnId, itemId)` 隔离合并，`design/0085`）；
 * - **不可变状态归约与子代理模型投影**：{@link applySessionFrame}、{@link applySessionFrames}、
 *   {@link buildSubagentTimelineTurn}、{@link resolveSubagentEffectiveModel}、{@link mergePendingApprovals}、
 *   {@link parseTimestamp}、{@link compareSeq}、{@link flattenTurns}（含 `incidents/0017` 512KB 双语截断与 `incidents/0015` 防 O(N²) 重分类）；
 * - **全量快照水合与增量翻页**：{@link hydrateSessionSnapshot}、{@link mergeRefreshedSessionSnapshot}、
 *   {@link prependOlderSessionMessages}（`incidents/0016` 单遍分类优化）；
 * - **节点保活解耦的实时活跃态推导**：{@link deriveLiveActivitySnapshot}、{@link formatElapsedClock}、
 *   {@link formatCompactTurnTokens}、{@link DeriveLiveActivityInput}、{@link LiveActivityPhase}、
 *   {@link LiveActivitySnapshot}（依据 `design/0094` 移除 30s 静默 `stalled` 误报，直接透传所属节点连接保活态）。
 *
 * ## 性能与资源清理契约
 *
 * - **微批与零延迟直通**：{@link createRendererStreamBatcher} 在 `[16, 32]ms` 时间窗或 `64KB`
 *   缓冲区上限内自动拼接同 `(nodeId, sessionId, turnId, itemId)` 的文本/思考增量帧；遇到审批请求、
 *   审批结果、回合终止或工具边界等关键帧时立即冲刷队列并同步直通；
 * - **定时器释放**：创建 `RendererStreamBatcher` 实例后，必须在 Store 重置、断连或组件卸载时
 *   调用 `batcher.dispose()` 清理挂起定时器与缓存；
 * - **引用不可变保证**：归约器在流式更新 `activeTurn` 期间严格保持 `committedTurns` 原数组引用
 *   （`===`），确保历史回合列表不会被 `React.memo` 误重渲染。
 *
 * @example
 * ```ts
 * import {
 *   hydrateSessionSnapshot,
 *   createRendererStreamBatcher,
 *   applySessionFrames,
 * } from '@/entities/timeline';
 *
 * let view = hydrateSessionSnapshot(snapshot);
 * const batcher = createRendererStreamBatcher({
 *   windowMs: 20,
 *   onFlush: (frames) => {
 *     view = applySessionFrames(view, frames);
 *   },
 * });
 * batcher.dispose();
 * ```
 *
 * @packageDocumentation
 */

export {
  ACTIVITY_VERB_LABELS,
  OPTIMISTIC_TURN_ID_PREFIX,
  createEmptySessionViewState,
  getActivityVerbLabel,
  isOptimisticTurnId,
  makeOptimisticTurnId,
  mergeContinuationMarkers,
  normalizeContinuationMarker,
  normalizeContinuationOperation,
  resolveLocalizedVerbLabel,
  tChat,
  toTimelineAttachments,
  turnAttachmentInputsToTimelineAttachments,
  type TimelineAttachment,
  type ActivityStepMeta,
  type ActivityVerbKind,
  type ActivityVerbLabel,
  type ApprovalResolvedBannerItem,
  type QuickShellTimelineItem,
  type ContextBreakdownMode,
  type ContextBreakdownSubItemSummary,
  type ContextCategoryBreakdownSummary,
  type ContextCategoryKey,
  type ContextCompositionSummary,
  type ContextToolLoadMode,
  type ContextWindowSummary,
  type DiffStats,
  type LiveToolEditProgress,
  type ExternalSubagentActivityStep,
  type ExternalSubagentState,
  type GitCommitBatchEntry,
  type GitCommitFileEntry,
  type GitCommitMetadata,
  type GitEventMetadata,
  type GitInlinePushSummary,
  type GitProgressStage,
  type GitPushCommitEntry,
  type GitPushMetadata,
  type GitPushRefKind,
  type GitPushTargetEntry,
  type GitSwitchRepoMetadata,
  type MessageTimelineItem,
  type PluginToolIconKind,
  type RepoContext,
  type SessionUsageSummary,
  type SessionViewState,
  type SubagentStepMetadata,
  type TimelineContinuationMarker,
  type TimelineContinuationMode,
  type TimelineContinuationOperation,
  type TimelineContinuationPhase,
  type TimelineContinuationReason,
  type TimelineItem,
  type TimelineTurn,
  type TimelineTurnStatus,
  type ToolCallTimelineItem,
} from './types';
export {
  classifyActivityStep,
  isAsyncSubagentSpawnTool,
  isPlanTrackingToolCall,
  isSubagentToolCall,
  parseDiffStats,
  type ClassifyActivityOptions,
} from './classifier';
export {
  classifyPluginToolStep,
  parsePluginToolInvocation,
} from './pluginToolFormatter';
export {
  isGitShellCommand,
  isGitToolCall,
  isGitToolName,
  sanitizeGitCommandOutput,
} from './git-event-parser';
export {
  createRendererStreamBatcher,
  type RendererStreamBatcher,
  type RendererStreamBatcherOptions,
} from './batcher';
export {
  applySessionFrame,
  applySessionFrames,
  applyToolEditProgressCallback,
  compareSeq,
  flattenTurns,
  mergePendingApprovals,
  parseTimestamp,
} from './reducer';
export { buildSubagentTimelineTurn } from './reducer-subagents';
export {
  canSubagentInheritParentModel,
  extractSessionActiveModelId,
  formatReadableModelSlug,
  formatSubagentModelPresentation,
  isExplicitInheritModelValue,
  isSubagentModelPlaceholder,
  normalizeSubagentModelId,
  resolveSubagentEffectiveModel,
  selectAuthoritativeSubagentModel,
  type ResolvedSubagentModel,
  type SubagentModelPresentation,
} from './subagentModel';
export {
  hydrateSessionSnapshot,
  mergeRefreshedSessionSnapshot,
  prependOlderSessionMessages,
} from './snapshot';
export {
  deriveLegacyNativeToolHint,
  unwrapLegacyToolNameAndInput,
  type LegacyNativeToolDomain,
  type LegacyNativeToolHint,
  type UnwrappedLegacyToolCall,
} from './native-tool-fallback';
export {
  deriveLiveActivitySnapshot,
  formatCompactTurnTokens,
  formatElapsedClock,
  LIVE_ASYNC_WAIT_AFTER_ACTIVE_WORK_MS,
  LIVE_ASYNC_WAIT_AFTER_TEXT_MS,
  LIVE_ASYNC_WAIT_AFTER_TOOL_MS,
  LIVE_BACKGROUND_SETTLE_DELAY_MS,
  LIVE_STALL_THRESHOLD_MS,
  type DeriveLiveActivityInput,
  type LiveActivityPhase,
  type LiveActivitySnapshot,
  type LiveAsyncWaitInfo,
} from './heartbeat';

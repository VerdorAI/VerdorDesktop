/**
 * `[Renderer]` 幽篁桌面端工具权限审批、纯 GUI 授权引导、ACP 问询停靠卡与本机持久化队列模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，对应设计见 `design/0019`、`design/0020`、`design/0038`、
 * `design/0042`、`design/0044`、`design/0062`、`design/0093` 与 `spec/0007`、`spec/0008`，
 * 统一承载输入舱正上方的阻塞停靠与排队交互：
 * - 工具权限审批停靠与跨端 `First-Decision-Wins` 收敛（含子代理权限透传、强类型预览与高危域禁「始终允许」）：
 *   {@link ApprovalDock}、{@link ApprovalResolvedBanner}、{@link isComputerUseApproval}、{@link isStrictDisallowAlwaysApproval}；
 * - 交互式提问卡片（`AskUserQuestion`）：{@link AskUserQuestionCard} 与参数/答复解析辅助；
 * - 纯 GUI `AUTH_REQUIRED` 授权引导（保留草稿零丢失、默认系统浏览器 OAuth）：{@link AuthGuideCard}；
 * - ACP `CreateElicitation` 表单与防钓鱼主机名高亮 URL 问询：{@link ElicitationDock}；
 * - 首轮创建/连接未落地前的待发回执停靠条：{@link PendingFirstTurnDock}；
 * - 按 `sessionId` 落盘本机持久化（刷新重开默认强制安全暂停）的待发队列：{@link LocalQueueBar}、{@link useSessionLocalQueue}。
 *
 * @packageDocumentation
 */

export {
  ApprovalDock,
  extractApprovalPreview,
  type ApprovalDockProps,
} from './ApprovalDock';
export {
  isComputerUseApproval,
  isStrictDisallowAlwaysApproval,
} from './approvalPreview';
export {
  AskUserQuestionCard,
  type AskUserQuestionCardProps,
} from './AskUserQuestionCard';
export {
  applyRecommendedSelections,
  buildAskUserQuestionSubmission,
  buildBlankAskUserQuestionSubmission,
  buildDirectAskQuestionApprovalPayload,
  canApprovalAcceptDirectTextReply,
  clearCachedAskQuestionState,
  collectCandidatePendingQuestionToolIds,
  createInitialAskQuestionDrafts,
  findPendingTurnAskQuestion,
  hasActiveLocalQuestionSuppression,
  hasAnyRecommendedOption,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
  isSkippedAskQuestionAnswer,
  isUndeliveredFailedTurn,
  parseAskUserQuestionApproval,
  parseAskUserQuestionInput,
  parseAskUserQuestionReplyMessage,
  readCachedAskQuestionState,
  resolveNextAskQuestionStep,
  resolveSingleQuestionAnswer,
  stripRecommendationMarker,
  stripRedundantAskQuestionFallbackText,
  turnStartsWithAskQuestionReply,
  writeCachedAskQuestionState,
  type AskQuestionAnswerDraft,
  type AskQuestionItem,
  type AskQuestionOption,
  type AskUserQuestionSubmission,
  type CachedAskQuestionDraftState,
  type ParsedAskQuestionReply,
  type ParsedAskQuestionReplyItem,
  type ParsedAskUserQuestion,
  type PendingAskQuestionOptions,
  type PendingTurnAskQuestion,
} from './askQuestion';
export {
  ApprovalResolvedBanner,
  buildApprovalVerdictLabel,
  formatClientLabel,
  isApprovalAllowed,
  isApprovalAlwaysAllowed,
  type ApprovalResolvedBannerProps,
} from './ApprovalResolvedBanner';
export {
  AuthGuideCard,
  openExternalBrowserUrl,
  type AuthGuideCardProps,
} from './AuthGuideCard';
export {
  ElicitationDock,
  extractElicitationDisplayHost,
  isElicitationApproval,
  tryOpenElicitationExternalUrl,
  type ElicitationDecision,
  type ElicitationDockProps,
  type ElicitationFormFieldSchema,
  type ElicitationFormRequest,
  type ElicitationRequest,
  type ElicitationResponsePayload,
  type ElicitationUnknownRequest,
  type ElicitationUrlRequest,
  type ParsedElicitationHost,
} from './ElicitationDock';
export {
  LocalQueueBar,
  formatLocalQueuePausedLabel,
  removePersistedLocalQueueItem,
  renderQueuedSummaryContent,
  useSessionLocalQueue,
  type LocalQueueBarProps,
  type LocalQueueTurnTerminalStatus,
  type UseSessionLocalQueueOptions,
  type UseSessionLocalQueueResult,
} from './LocalQueueBar';
export {
  PendingFirstTurnDock,
  type PendingFirstTurnDockProps,
} from './PendingFirstTurnDock';

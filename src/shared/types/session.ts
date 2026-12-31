/**
 * `[Shared]` Agent 会话生命周期、指令载荷与流式快照同步事件类型。
 *
 * @remarks
 * 本模块仅包含 TypeScript 类型定义与 Proto 类型重导出，运行于 `[Shared]` 共享层，
 * 不依赖 Node、Electron 或 DOM 运行时。
 * 对应设计与故障复盘见 `spec/0002`、`design/0001`、`design/0020`、`design/0038` 与 `incidents/0011`。
 */

import { normalizeToolInvocationMeta } from './native-tool';
import { normalizeQuickShellSource, normalizeTaskStatus } from './background';
import type {
  ContinueQuickShellCommand,
  ContinueQuickShellCommand__Output,
} from '../gen/verdor/core/v1/ContinueQuickShellCommand';
import type {
  QuickShellContentBlock,
  QuickShellContentBlock__Output,
} from '../gen/verdor/core/v1/QuickShellContentBlock';
import type {
  QuickShellContinuationState,
  QuickShellContinuationState__Output,
} from '../gen/verdor/core/v1/QuickShellContinuationState';
import type { QuickShellSource } from '../gen/verdor/core/v1/QuickShellSource';
import type {
  QuickShellUpdatedEvent,
  QuickShellUpdatedEvent__Output,
} from '../gen/verdor/core/v1/QuickShellUpdatedEvent';
import type {
  RunQuickShellCommand,
  RunQuickShellCommand__Output,
} from '../gen/verdor/core/v1/RunQuickShellCommand';
import type { ApprovalDecisionKind } from '../gen/verdor/core/v1/ApprovalDecisionKind';
import type { ApprovalExecution, ApprovalExecution__Output } from '../gen/verdor/core/v1/ApprovalExecution';
import type { ApprovalExecutionChangedEvent, ApprovalExecutionChangedEvent__Output } from '../gen/verdor/core/v1/ApprovalExecutionChangedEvent';
import type { ApprovalExecutionState, ApprovalExecutionState__Output } from '../gen/verdor/core/v1/ApprovalExecutionState';
import type { ApprovalPendingNotice, ApprovalPendingNotice__Output } from '../gen/verdor/core/v1/ApprovalPendingNotice';
import type { AttachmentContentBlock, AttachmentContentBlock__Output } from '../gen/verdor/core/v1/AttachmentContentBlock';
import type { AttachmentKind, AttachmentKind__Output } from '../gen/verdor/core/v1/AttachmentKind';
import type { BatchDeleteTagDefinitionsRequest } from '../gen/verdor/core/v1/BatchDeleteTagDefinitionsRequest';
import type {
  BatchDeleteTagDefinitionsResponse,
  BatchDeleteTagDefinitionsResponse__Output,
} from '../gen/verdor/core/v1/BatchDeleteTagDefinitionsResponse';
import type { BatchUpdateSessionTagsRequest } from '../gen/verdor/core/v1/BatchUpdateSessionTagsRequest';
import type {
  BatchUpdateSessionTagsResponse,
  BatchUpdateSessionTagsResponse__Output,
} from '../gen/verdor/core/v1/BatchUpdateSessionTagsResponse';
import type { BootstrapAuthRequiredEvent, BootstrapAuthRequiredEvent__Output } from '../gen/verdor/core/v1/BootstrapAuthRequiredEvent';
import type { BootstrapReadyEvent, BootstrapReadyEvent__Output } from '../gen/verdor/core/v1/BootstrapReadyEvent';
import type { BootstrapStepEvent, BootstrapStepEvent__Output } from '../gen/verdor/core/v1/BootstrapStepEvent';
import type { BootstrapStepStatus, BootstrapStepStatus__Output } from '../gen/verdor/core/v1/BootstrapStepStatus';
import type { CancelContinuationRequest, CancelContinuationRequest__Output } from '../gen/verdor/core/v1/CancelContinuationRequest';
import type { CancelContinuationResponse, CancelContinuationResponse__Output } from '../gen/verdor/core/v1/CancelContinuationResponse';
import type { CommandOperationState, CommandOperationState__Output } from '../gen/verdor/core/v1/CommandOperationState';
import type { ConfigOptionsUpdatedEvent, ConfigOptionsUpdatedEvent__Output } from '../gen/verdor/core/v1/ConfigOptionsUpdatedEvent';
import type { CheckpointFileChange, CheckpointFileChange__Output } from '../gen/verdor/core/v1/CheckpointFileChange';
import type { CommitContinuationRequest, CommitContinuationRequest__Output } from '../gen/verdor/core/v1/CommitContinuationRequest';
import type { CommitContinuationResponse, CommitContinuationResponse__Output } from '../gen/verdor/core/v1/CommitContinuationResponse';
import type { ComposerDraft, ComposerDraft__Output } from '../gen/verdor/core/v1/ComposerDraft';
import type { ContextBreakdownMode, ContextBreakdownMode__Output } from '../gen/verdor/core/v1/ContextBreakdownMode';
import type { ContextBreakdownSubItem, ContextBreakdownSubItem__Output } from '../gen/verdor/core/v1/ContextBreakdownSubItem';
import type { ContextCategory, ContextCategory__Output } from '../gen/verdor/core/v1/ContextCategory';
import type { ContextCategoryBreakdown, ContextCategoryBreakdown__Output } from '../gen/verdor/core/v1/ContextCategoryBreakdown';
import type { ContextCompositionBreakdown, ContextCompositionBreakdown__Output } from '../gen/verdor/core/v1/ContextCompositionBreakdown';
import type { ContextWindowMetrics, ContextWindowMetrics__Output } from '../gen/verdor/core/v1/ContextWindowMetrics';
import type { ToolSchemaLoadMode, ToolSchemaLoadMode__Output } from '../gen/verdor/core/v1/ToolSchemaLoadMode';
import type { UsageMetrics, UsageMetrics__Output } from '../gen/verdor/core/v1/UsageMetrics';
import type { ContinuationAttachmentCandidate, ContinuationAttachmentCandidate__Output } from '../gen/verdor/core/v1/ContinuationAttachmentCandidate';
import type { ContinuationBudget, ContinuationBudget__Output } from '../gen/verdor/core/v1/ContinuationBudget';
import type { ContinuationCommittedEvent, ContinuationCommittedEvent__Output } from '../gen/verdor/core/v1/ContinuationCommittedEvent';
import type { ContinuationErrorCode, ContinuationErrorCode__Output } from '../gen/verdor/core/v1/ContinuationErrorCode';
import type { ContinuationExclusionSummary, ContinuationExclusionSummary__Output } from '../gen/verdor/core/v1/ContinuationExclusionSummary';
import type { ContinuationMarker, ContinuationMarker__Output } from '../gen/verdor/core/v1/ContinuationMarker';
import type { ContinuationMode, ContinuationMode__Output } from '../gen/verdor/core/v1/ContinuationMode';
import type { ContinuationOperation, ContinuationOperation__Output } from '../gen/verdor/core/v1/ContinuationOperation';
import type { ContinuationPhase, ContinuationPhase__Output } from '../gen/verdor/core/v1/ContinuationPhase';
import type { ContinuationPreviewRecord, ContinuationPreviewRecord__Output } from '../gen/verdor/core/v1/ContinuationPreviewRecord';
import type { ContinuationReason, ContinuationReason__Output } from '../gen/verdor/core/v1/ContinuationReason';
import type { ContinuationRecipient, ContinuationRecipient__Output } from '../gen/verdor/core/v1/ContinuationRecipient';
import type { ContinuationSummaryFrame, ContinuationSummaryFrame__Output } from '../gen/verdor/core/v1/ContinuationSummaryFrame';
import type { ContinuationTargetRef, ContinuationTargetRef__Output } from '../gen/verdor/core/v1/ContinuationTargetRef';
import type { ContinuationUpdatedEvent, ContinuationUpdatedEvent__Output } from '../gen/verdor/core/v1/ContinuationUpdatedEvent';
import type { CreateSessionStreamFrame, CreateSessionStreamFrame__Output } from '../gen/verdor/core/v1/CreateSessionStreamFrame';
import type { DeleteSessionResponse__Output } from '../gen/verdor/core/v1/DeleteSessionResponse';
import type { DeliveryDisposition, DeliveryDisposition__Output } from '../gen/verdor/core/v1/DeliveryDisposition';
import type { DeliveryIntent, DeliveryIntent__Output } from '../gen/verdor/core/v1/DeliveryIntent';
import type { ExternalSubagentSnapshot, ExternalSubagentSnapshot__Output } from '../gen/verdor/core/v1/ExternalSubagentSnapshot';
import type { ForkSessionRequest } from '../gen/verdor/core/v1/ForkSessionRequest';
import type { ForkSessionResponse, ForkSessionResponse__Output } from '../gen/verdor/core/v1/ForkSessionResponse';
import type { GenerateContinuationSummaryRequest, GenerateContinuationSummaryRequest__Output } from '../gen/verdor/core/v1/GenerateContinuationSummaryRequest';
import type { GetContinuationRequest, GetContinuationRequest__Output } from '../gen/verdor/core/v1/GetContinuationRequest';
import type { GetContinuationResponse, GetContinuationResponse__Output } from '../gen/verdor/core/v1/GetContinuationResponse';
import type { GetSessionCommandResultRequest, GetSessionCommandResultRequest__Output } from '../gen/verdor/core/v1/GetSessionCommandResultRequest';
import type { GetSessionCommandResultResponse, GetSessionCommandResultResponse__Output } from '../gen/verdor/core/v1/GetSessionCommandResultResponse';
import type { GetSessionSnapshotResponse__Output } from '../gen/verdor/core/v1/GetSessionSnapshotResponse';
import type { GetTurnCheckpointDetailRequest } from '../gen/verdor/core/v1/GetTurnCheckpointDetailRequest';
import type { GetTurnCheckpointDetailResponse, GetTurnCheckpointDetailResponse__Output } from '../gen/verdor/core/v1/GetTurnCheckpointDetailResponse';
import type { GetTurnCheckpointDiffRequest } from '../gen/verdor/core/v1/GetTurnCheckpointDiffRequest';
import type { GetTurnCheckpointDiffResponse, GetTurnCheckpointDiffResponse__Output } from '../gen/verdor/core/v1/GetTurnCheckpointDiffResponse';
import type { HarnessCapabilities, HarnessCapabilities__Output } from '../gen/verdor/core/v1/HarnessCapabilities';
import type { PromptImageCapability, PromptImageCapability__Output } from '../gen/verdor/core/v1/PromptImageCapability';
import type { HarnessKind, HarnessKind__Output } from '../gen/verdor/core/v1/HarnessKind';
import type { HarnessRuntimeState, HarnessRuntimeState__Output } from '../gen/verdor/core/v1/HarnessRuntimeState';
import type { ListSessionForkPointsResponse, ListSessionForkPointsResponse__Output } from '../gen/verdor/core/v1/ListSessionForkPointsResponse';
import type { ListSessionMessagesResponse__Output } from '../gen/verdor/core/v1/ListSessionMessagesResponse';
import type { ListTurnCheckpointsRequest } from '../gen/verdor/core/v1/ListTurnCheckpointsRequest';
import type { ListTurnCheckpointsResponse, ListTurnCheckpointsResponse__Output } from '../gen/verdor/core/v1/ListTurnCheckpointsResponse';
import type { MergeTagDefinitionsRequest } from '../gen/verdor/core/v1/MergeTagDefinitionsRequest';
import type {
  MergeTagDefinitionsResponse,
  MergeTagDefinitionsResponse__Output,
} from '../gen/verdor/core/v1/MergeTagDefinitionsResponse';
import type { MessageRole__Output } from '../gen/verdor/core/v1/MessageRole';
import type { PendingApproval, PendingApproval__Output } from '../gen/verdor/core/v1/PendingApproval';
import type { PlanEntryStatus, PlanEntryStatus__Output } from '../gen/verdor/core/v1/PlanEntryStatus';
import type { PlanKind, PlanKind__Output } from '../gen/verdor/core/v1/PlanKind';
import type { PlanUpdatedEvent, PlanUpdatedEvent__Output } from '../gen/verdor/core/v1/PlanUpdatedEvent';
import type { PrepareContinuationRequest, PrepareContinuationRequest__Output } from '../gen/verdor/core/v1/PrepareContinuationRequest';
import type { PrepareContinuationResponse, PrepareContinuationResponse__Output } from '../gen/verdor/core/v1/PrepareContinuationResponse';
import type { QueueUpdatedEvent, QueueUpdatedEvent__Output } from '../gen/verdor/core/v1/QueueUpdatedEvent';
import type { ReadContinuationPreviewRequest, ReadContinuationPreviewRequest__Output } from '../gen/verdor/core/v1/ReadContinuationPreviewRequest';
import type { ReadContinuationPreviewResponse, ReadContinuationPreviewResponse__Output } from '../gen/verdor/core/v1/ReadContinuationPreviewResponse';
import type { RedoSessionRequest } from '../gen/verdor/core/v1/RedoSessionRequest';
import type { RedoSessionResponse, RedoSessionResponse__Output } from '../gen/verdor/core/v1/RedoSessionResponse';
import type { RefreshSessionRecapResponse__Output } from '../gen/verdor/core/v1/RefreshSessionRecapResponse';
import type { RegenerateSessionTitleResponse__Output } from '../gen/verdor/core/v1/RegenerateSessionTitleResponse';
import type { RollbackMode } from '../gen/verdor/core/v1/RollbackMode';
import type { RollbackSessionRequest } from '../gen/verdor/core/v1/RollbackSessionRequest';
import type { RollbackSessionResponse, RollbackSessionResponse__Output } from '../gen/verdor/core/v1/RollbackSessionResponse';
import type { SendSessionCommandRequest } from '../gen/verdor/core/v1/SendSessionCommandRequest';
import type { SendSessionCommandResponse, SendSessionCommandResponse__Output } from '../gen/verdor/core/v1/SendSessionCommandResponse';
import type { SessionAsyncWaitSummary, SessionAsyncWaitSummary__Output } from '../gen/verdor/core/v1/SessionAsyncWaitSummary';
import type { SessionConfigChoice, SessionConfigChoice__Output } from '../gen/verdor/core/v1/SessionConfigChoice';
import type { SessionConfigOption, SessionConfigOption__Output } from '../gen/verdor/core/v1/SessionConfigOption';
import type { SessionEditDiffSummary, SessionEditDiffSummary__Output } from '../gen/verdor/core/v1/SessionEditDiffSummary';
import type { SessionForegroundPhase, SessionForegroundPhase__Output } from '../gen/verdor/core/v1/SessionForegroundPhase';
import type { SessionForkPoint, SessionForkPoint__Output } from '../gen/verdor/core/v1/SessionForkPoint';
import type { SessionPlanEntry, SessionPlanEntry__Output } from '../gen/verdor/core/v1/SessionPlanEntry';
import type { SessionPlanSnapshot, SessionPlanSnapshot__Output } from '../gen/verdor/core/v1/SessionPlanSnapshot';
import type { SessionRecapState, SessionRecapState__Output } from '../gen/verdor/core/v1/SessionRecapState';
import type { SessionRecapStatus, SessionRecapStatus__Output } from '../gen/verdor/core/v1/SessionRecapStatus';
import type { SessionRecapTagChange, SessionRecapTagChange__Output } from '../gen/verdor/core/v1/SessionRecapTagChange';
import type { SessionRedoneEvent, SessionRedoneEvent__Output } from '../gen/verdor/core/v1/SessionRedoneEvent';
import type { SessionRightSideChangedNotice, SessionRightSideChangedNotice__Output } from '../gen/verdor/core/v1/SessionRightSideChangedNotice';
import type { SessionRightSideState, SessionRightSideState__Output } from '../gen/verdor/core/v1/SessionRightSideState';
import type { SessionRolledBackEvent, SessionRolledBackEvent__Output } from '../gen/verdor/core/v1/SessionRolledBackEvent';
import { normalizeArchiveWorktreeAction } from './archive';
import { normalizeProjectMount, type ProjectMountSpecInput } from './project';
import type { SessionRuntimeState, SessionRuntimeState__Output } from '../gen/verdor/core/v1/SessionRuntimeState';
import type { SessionServerFrame__Output } from '../gen/verdor/core/v1/SessionServerFrame';
import type { SessionSummary, SessionSummary__Output } from '../gen/verdor/core/v1/SessionSummary';
import type { SessionTagBinding, SessionTagBinding__Output } from '../gen/verdor/core/v1/SessionTagBinding';
import type {
  SessionTagDefinition,
  SessionTagDefinition__Output as ProtoSessionTagDefinition__Output,
} from '../gen/verdor/core/v1/SessionTagDefinition';
import type { SessionTagSuggestion, SessionTagSuggestion__Output } from '../gen/verdor/core/v1/SessionTagSuggestion';
import type { SuggestSessionTagsResponse__Output } from '../gen/verdor/core/v1/SuggestSessionTagsResponse';
import type { SetSessionConfigOptionCommand, SetSessionConfigOptionCommand__Output } from '../gen/verdor/core/v1/SetSessionConfigOptionCommand';
import type { SlashCommandInfo__Output } from '../gen/verdor/core/v1/SlashCommandInfo';
import type { StoredMessage, StoredMessage__Output } from '../gen/verdor/core/v1/StoredMessage';
import type { SubSessionChangedNotice, SubSessionChangedNotice__Output } from '../gen/verdor/core/v1/SubSessionChangedNotice';
import type { TagOrigin, TagOrigin__Output } from '../gen/verdor/core/v1/TagOrigin';
import type { TurnAttachment, TurnAttachment__Output } from '../gen/verdor/core/v1/TurnAttachment';
import type { TurnCheckpointSummary, TurnCheckpointSummary__Output } from '../gen/verdor/core/v1/TurnCheckpointSummary';
import type { WorktreeMode } from '../gen/verdor/core/v1/WorktreeMode';

// ==============================
// Proto 会话领域类型重导出
// ==============================

export type {
  ApprovalDecisionKind,
  ApprovalExecution,
  ApprovalExecution__Output,
  HarnessRuntimeState,
  HarnessRuntimeState__Output,
  SessionAsyncWaitSummary,
  SessionAsyncWaitSummary__Output,
  SessionEditDiffSummary,
  SessionEditDiffSummary__Output,
  SessionForegroundPhase,
  SessionForegroundPhase__Output,
  SessionRuntimeState,
  SessionRuntimeState__Output,
  ApprovalExecutionChangedEvent,
  ApprovalExecutionChangedEvent__Output,
  ApprovalExecutionState,
  ApprovalExecutionState__Output,
  ApprovalPendingNotice,
  ApprovalPendingNotice__Output,
  AttachmentContentBlock,
  AttachmentContentBlock__Output,
  AttachmentKind,
  AttachmentKind__Output,
  BatchDeleteTagDefinitionsRequest,
  BatchDeleteTagDefinitionsResponse,
  BatchDeleteTagDefinitionsResponse__Output,
  BatchUpdateSessionTagsRequest,
  BatchUpdateSessionTagsResponse,
  BatchUpdateSessionTagsResponse__Output,
  BootstrapAuthRequiredEvent,
  BootstrapAuthRequiredEvent__Output,
  ComposerDraft,
  ComposerDraft__Output,
  ContextBreakdownMode,
  ContextBreakdownMode__Output,
  ContextBreakdownSubItem,
  ContextBreakdownSubItem__Output,
  ContextCategory,
  ContextCategory__Output,
  ContextCategoryBreakdown,
  ContextCategoryBreakdown__Output,
  ContextCompositionBreakdown,
  ContextCompositionBreakdown__Output,
  ContextWindowMetrics,
  ContextWindowMetrics__Output,
  ToolSchemaLoadMode,
  ToolSchemaLoadMode__Output,
  UsageMetrics,
  UsageMetrics__Output,
  BootstrapReadyEvent,
  BootstrapReadyEvent__Output,
  BootstrapStepEvent,
  BootstrapStepEvent__Output,
  BootstrapStepStatus,
  BootstrapStepStatus__Output,
  CancelContinuationRequest,
  CancelContinuationRequest__Output,
  CancelContinuationResponse,
  CancelContinuationResponse__Output,
  ConfigOptionsUpdatedEvent,
  ConfigOptionsUpdatedEvent__Output,
  CheckpointFileChange,
  CheckpointFileChange__Output,
  CommitContinuationRequest,
  CommitContinuationRequest__Output,
  CommitContinuationResponse,
  CommitContinuationResponse__Output,
  ContinuationAttachmentCandidate,
  ContinuationAttachmentCandidate__Output,
  ContinuationBudget,
  ContinuationBudget__Output,
  ContinuationCommittedEvent,
  ContinuationCommittedEvent__Output,
  ContinuationErrorCode,
  ContinuationErrorCode__Output,
  ContinuationExclusionSummary,
  ContinuationExclusionSummary__Output,
  ContinuationMarker,
  ContinuationMarker__Output,
  ContinuationMode,
  ContinuationMode__Output,
  ContinuationOperation,
  ContinuationOperation__Output,
  ContinuationPhase,
  ContinuationPhase__Output,
  ContinuationPreviewRecord,
  ContinuationPreviewRecord__Output,
  ContinuationReason,
  ContinuationReason__Output,
  ContinuationRecipient,
  ContinuationRecipient__Output,
  ContinuationSummaryFrame,
  ContinuationSummaryFrame__Output,
  ContinuationTargetRef,
  ContinuationTargetRef__Output,
  ContinuationUpdatedEvent,
  ContinuationUpdatedEvent__Output,
  CreateSessionStreamFrame,
  CreateSessionStreamFrame__Output,
  GenerateContinuationSummaryRequest,
  GenerateContinuationSummaryRequest__Output,
  GetContinuationRequest,
  GetContinuationRequest__Output,
  GetContinuationResponse,
  GetContinuationResponse__Output,
  GetTurnCheckpointDetailRequest,
  GetTurnCheckpointDetailResponse,
  GetTurnCheckpointDetailResponse__Output,
  GetTurnCheckpointDiffRequest,
  GetTurnCheckpointDiffResponse,
  GetTurnCheckpointDiffResponse__Output,
  ListTurnCheckpointsRequest,
  ListTurnCheckpointsResponse,
  ListTurnCheckpointsResponse__Output,
  TurnAttachment,
  TurnAttachment__Output,
  TurnCheckpointSummary,
  TurnCheckpointSummary__Output,
  SetSessionConfigOptionCommand,
  SetSessionConfigOptionCommand__Output,
  SessionConfigChoice,
  SessionConfigChoice__Output,
  SessionConfigOption,
  SessionConfigOption__Output,
  DeleteSessionResponse__Output,
  ExternalSubagentSnapshot,
  ExternalSubagentSnapshot__Output,
  ForkSessionRequest,
  RedoSessionRequest,
  RedoSessionResponse,
  RedoSessionResponse__Output,
  RefreshSessionRecapResponse__Output,
  RegenerateSessionTitleResponse__Output,
  SessionRecapState,
  SessionRecapState__Output,
  SessionRecapStatus,
  SessionRecapStatus__Output,
  SessionRecapTagChange,
  SessionRecapTagChange__Output,
  SessionTagSuggestion,
  SessionTagSuggestion__Output,
  SuggestSessionTagsResponse__Output,
  RollbackMode,
  RollbackSessionRequest,
  RollbackSessionResponse,
  RollbackSessionResponse__Output,
  SessionRedoneEvent,
  SessionRedoneEvent__Output,
  SessionRightSideChangedNotice,
  SessionRightSideChangedNotice__Output,
  SessionRightSideState,
  SessionRightSideState__Output,
  SessionRolledBackEvent,
  SessionRolledBackEvent__Output,
  ForkSessionResponse,
  ForkSessionResponse__Output,
  GetSessionSnapshotResponse__Output,
  HarnessCapabilities,
  HarnessCapabilities__Output,
  PromptImageCapability,
  PromptImageCapability__Output,
  ListSessionForkPointsResponse,
  ListSessionForkPointsResponse__Output,
  ListSessionMessagesResponse__Output,
  PendingApproval,
  PendingApproval__Output,
  PlanEntryStatus,
  PlanEntryStatus__Output,
  PlanKind,
  PlanKind__Output,
  PlanUpdatedEvent,
  PlanUpdatedEvent__Output,
  PrepareContinuationRequest,
  PrepareContinuationRequest__Output,
  PrepareContinuationResponse,
  PrepareContinuationResponse__Output,
  QueueUpdatedEvent,
  QueueUpdatedEvent__Output,
  ContinueQuickShellCommand,
  ContinueQuickShellCommand__Output,
  QuickShellContentBlock,
  QuickShellContentBlock__Output,
  QuickShellContinuationState,
  QuickShellContinuationState__Output,
  QuickShellUpdatedEvent,
  QuickShellUpdatedEvent__Output,
  RunQuickShellCommand,
  RunQuickShellCommand__Output,
  ReadContinuationPreviewRequest,
  ReadContinuationPreviewRequest__Output,
  ReadContinuationPreviewResponse,
  ReadContinuationPreviewResponse__Output,
  SendSessionCommandRequest,
  SendSessionCommandResponse,
  SendSessionCommandResponse__Output,
  SessionForkPoint,
  SessionForkPoint__Output,
  SessionPlanEntry,
  SessionPlanEntry__Output,
  SessionPlanSnapshot,
  SessionPlanSnapshot__Output,
  SessionServerFrame__Output,
  SessionSummary,
  SessionSummary__Output,
  MergeTagDefinitionsRequest,
  MergeTagDefinitionsResponse,
  MergeTagDefinitionsResponse__Output,
  SessionTagBinding,
  SessionTagBinding__Output,
  SessionTagDefinition,
  StoredMessage,
  StoredMessage__Output,
  SubSessionChangedNotice,
  SubSessionChangedNotice__Output,
  TagOrigin,
  TagOrigin__Output,
};

/**
 * 统一更新会话元数据（标题、多选关联项目、标签集合、置顶态与已读位点）的请求载荷。
 */
export interface UpdateSessionMetadataInput {
  sessionId: string;
  title?: string;
  updateMountedRepos?: boolean;
  repoIds?: string[];
  updateTags?: boolean;
  tagIds?: string[];
  pinned?: boolean;
  lastReadSeq?: string | number;
}

/**
 * 全局标签定义输出契约（对 `design/0082` 新增的对话/项目聚合计数保留可选，兼容旧版 Daemon 响应）。
 */
export type SessionTagDefinition__Output = Omit<
  ProtoSessionTagDefinition__Output,
  'sessionCount' | 'repoCount'
> & {
  /** 绑定此标签的活跃（未归档）对话数（`design/0082`）。 */
  sessionCount?: number;
  /** 绑定此标签的已授权项目数（`design/0082`）。 */
  repoCount?: number;
};

/**
 * 新建或更新全局可复用标签定义的请求载荷。
 */
export interface UpsertTagDefinitionInput {
  tagId?: string;
  name: string;
  icon?: string;
  colorToken?: string;
}

/**
 * 批量删除全局标签定义的请求载荷（`SessionService.BatchDeleteTagDefinitions`，`design/0082`）。
 */
export interface BatchDeleteTagDefinitionsInput {
  /** 待删除的全局标签 ID 列表（1..100 项，服务端去重后单事务级联解绑）。 */
  tagIds: string[];
}

/**
 * 批量删除全局标签定义的响应结果（`design/0082`）。
 */
export interface BatchDeleteTagDefinitionsResult {
  /** 实际删除的全局标签定义数量。 */
  deletedCount: number;
  /** 受影响并解绑标签的对话数。 */
  affectedSessionCount: number;
  /** 受影响并解绑标签的项目数。 */
  affectedRepoCount: number;
}

/**
 * 将一个或多个源全局标签合并至目标保留标签的请求载荷（`SessionService.MergeTagDefinitions`，`design/0082`）。
 */
export interface MergeTagDefinitionsInput {
  /** 待合并并移除的源标签 ID 列表（1..50 项，不得包含 `targetTagId`）。 */
  sourceTagIds: string[];
  /** 合并后保留的目标标签 ID。 */
  targetTagId: string;
}

/**
 * 合并全局标签定义的响应结果（`design/0082`）。
 */
export interface MergeTagDefinitionsResult {
  /** 合并后的目标保留标签最新定义（含更新后的对话与项目聚合计数）。 */
  targetTag: SessionTagDefinition__Output | null;
  /** 实际合并并移除的源标签数量。 */
  mergedTagCount: number;
  /** 迁移或自动去重涉及的对话数。 */
  affectedSessionCount: number;
  /** 迁移或自动去重涉及的项目数。 */
  affectedRepoCount: number;
}

/**
 * 批量为多个会话追加或移除标签绑定的请求载荷（`SessionService.BatchUpdateSessionTags`，`design/0082`）。
 */
export interface BatchUpdateSessionTagsInput {
  /** 目标会话 ID 列表（1..200 项）。 */
  sessionIds: string[];
  /** 待批量追加的全局标签 ID 列表。 */
  addTagIds?: string[];
  /** 待批量移除的全局标签 ID 列表。 */
  removeTagIds?: string[];
}

/**
 * 批量更新会话标签绑定的响应结果（`design/0082`）。
 */
export interface BatchUpdateSessionTagsResult {
  /** 实际发生标签变更的会话数。 */
  updatedCount: number;
  /** 因处于已归档只读态而被跳过的会话数。 */
  skippedArchivedCount: number;
  /** 因已达单会话 8 标签上限而未能全部追加的会话数。 */
  skippedLimitCount: number;
}

/**
 * 从指定历史锚点或分支末梢分叉出平行顶层会话的请求载荷。
 */
export interface ForkSessionInput {
  readonly sessionId: string;
  readonly entryId?: string;
  readonly title?: string;
}

// ==============================
// 会话输入载荷与快照刷新事件
// ==============================

/**
 * 创建新 Agent 会话的请求参数。
 */
export interface CreateSessionInput {
  /** 会话绑定的工作区根目录绝对路径（0 挂载或使用 `projectId`/`repoIds` 时可省略或为空）。 */
  workspaceRoot?: string;
  /** 目标底层 Agent Harness 引擎类型。 */
  harnessKind: HarnessKind;
  /** 可选自定义会话初始标题；省略时由服务端或首轮输入推导。 */
  title?: string;
  /** 标识初始标题是前端首条输入截断预览，允许平台高阶自动标题安全替换（`design/0067`）。 */
  titleIsPreview?: boolean;
  /** 会话关联的 Git Worktree 隔离策略；省略时主进程默认传入 `'WORKTREE_MODE_NONE'`。 */
  worktreeMode?: WorktreeMode;
  /** 当使用或创建独立 Worktree 时指定的分支名。 */
  worktreeBranch?: string;
  /** 可选会话默认模型提供方 ID（覆盖守护进程全局默认值）。 */
  modelProvider?: string;
  /** 可选会话默认模型 ID（覆盖守护进程全局默认值）。 */
  modelId?: string;
  /** 可选 Harness 级扩展启动选项（如 `effort` / `mode` / ACP 初始配置键值）。 */
  harnessOptions?: Record<string, string>;
  /** 可选复用的虚拟项目 ID。 */
  projectId?: string;
  /** 可选初始挂载的已登记项目库 ID 列表（`projectId` 与 `repoIds` 均为空时开启 0 挂载直聊）。 */
  repoIds?: string[];
  /** 可选发起派生的父会话 ID（非空时创建严格单层 `SubSession`）。 */
  parentSessionId?: string;
  /** 可选派发该子会话时声明的任务目的摘要。 */
  spawnPurpose?: string;
  /** 可选目标规范助手标识（如 `'gemini'`、`'kimi-code'`、`'custom:my-agent'`）。 */
  providerId?: string;
  /** 可选目标外部智能体账号 ID（`design/0068`，省略时由守护进程按引擎默认账号解析）。 */
  accountId?: string;
  /** 可选来源工作区 ID（仅归属快照，删除工作区不级联删除会话）。 */
  workspaceId?: string;
  /** 是否延迟首次引擎激活至首条消息发送后在后台异步唤醒（乐观落库建会，零等待进入对话）。 */
  deferHarnessOpen?: boolean;
  /** 可选建会即绑定的初始全局标签 ID 列表（`design/0082`，不计入首轮 ContextDelta）。 */
  initialTagIds?: string[];
  /** 可选结构化初始挂载规格列表（支持直选工作目录、新建分支与远端临时克隆，`design/0105`）。 */
  initialMounts?: ProjectMountSpecInput[];
}

/**
 * 分页列举会话摘要的查询过滤条件。
 */
export interface ListSessionsInput {
  readonly archiveFilter?: import('../gen/verdor/core/v1/SessionArchiveFilter').SessionArchiveFilter;
  /** 可选工作区根路径过滤。 */
  workspaceRoot?: string;
  /** 可选虚拟项目 ID 过滤。 */
  projectId?: string;
  /** 非空时仅返回指定父会话派生的子会话。 */
  parentSessionId?: string;
  /** 是否在结果中包含子会话（默认 `false` 仅返回顶层会话）。 */
  includeSubsessions?: boolean;
  /** 可选标题或标签子串过滤（后端不区分大小写）。 */
  query?: string;
  /** 分页返回条数上限。 */
  limit?: number;
  /** 分页偏移量。 */
  offset?: number;
}

/**
 * 随单轮用户提示词附带的外部多模态图片、本地文件路径链接或轻量暂存文档载荷。
 */
export interface TurnAttachmentInput {
  /** 原始文件名（如 `screenshot.png`、`archive.zip`）。 */
  readonly name: string;
  /** MIME 类型（如 `image/png`、`application/zip`）。 */
  readonly mimeType?: string;
  /** 载体分流类别（多模态图片 / 本机路径链接 / 轻量内联文档）。 */
  readonly kind: AttachmentKind;
  /** 内联二进制载荷（仅图片或轻量内联文档填充；本地文件链接必须省略）。 */
  readonly data?: Uint8Array;
  /** 本机磁盘绝对路径（本地文件链接或本地图片溯源时填充）。 */
  readonly localPath?: string;
  /** 原始文件体积（字节）。 */
  readonly sizeBytes?: number;
  /** 可选轻量缩略图二进制载荷（仅图片且 <= 256 KiB 时保留供历史消息气泡展示）。 */
  readonly thumbnailData?: Uint8Array;
}

/**
 * 写入或更新 Daemon SQLite 输入框草稿的请求载荷（BUG 0133）。
 */
export interface ComposerDraftInput {
  /** 规范化草稿键（会话草稿 `"session:<id>"`，欢迎页草稿 `"welcome"`）。 */
  readonly draftKey: string;
  /** 关联会话 ID；欢迎页草稿留空。 */
  readonly sessionId?: string;
  /** 输入框富文本标记内容（含 `@` / `#` 引用标记）。 */
  readonly markup: string;
  /** 随草稿持久化的外部附件载荷列表。 */
  readonly attachments?: readonly TurnAttachmentInput[];
  /** 可选扩展载荷 JSON（预留引用/模型覆盖等扩展字段）。 */
  readonly payloadJson?: string;
  /** 可选客户端写入时间戳（毫秒）。 */
  readonly updatedUnixMs?: number;
}

/**
 * 向运行中或空闲会话投递控制/交互指令的请求载荷。
 *
 * @remarks
 * 调用方应在以下互斥动作分支中选择其一传入：`submitTurn`、`steer`、`followUp`、
 * `interrupt`、`resolveApproval` 或 `slashCommand`。
 */
export type {
  CommandOperationState,
  CommandOperationState__Output,
  DeliveryDisposition,
  DeliveryDisposition__Output,
  DeliveryIntent,
  DeliveryIntent__Output,
  GetSessionCommandResultRequest,
  GetSessionCommandResultRequest__Output,
  GetSessionCommandResultResponse,
  GetSessionCommandResultResponse__Output,
};

/**
 * 统一用户输入投递意图载荷（BUG 0106）：由 Daemon 依据执行时真实状态权威决策路由。
 */
export interface DeliverTurnInput {
  /** 投递内容载荷（正文、@引用、附件与可选模型覆盖）。 */
  content: {
    prompt: string;
    mentions?: string[];
    modelProvider?: string;
    modelId?: string;
    attachments?: TurnAttachmentInput[];
    isDecisionReply?: boolean;
  };
  /** 用户投递意图（AUTO / ENQUEUE / INSERT / SEND_NOW / REPLY）。 */
  intent: DeliveryIntent;
  /** 回复特定决策问题时可附带的提问 ID。 */
  replyToQuestionId?: string;
  /** 可选 CAS 活跃回合守卫；普通插入/排队无需客户端感知 activeTurnId。 */
  expectedTurnId?: string;
}

/**
 * 按 `clientCmdId` 查询权威命令受理与执行结果的请求入参（BUG 0106）。
 */
export interface GetSessionCommandResultInput {
  sessionId: string;
  clientCmdId: string;
}

/**
 * 服务端队列管理指令载荷（BUG 0106：扩展 promote / dispatchNow / pause / reorder 与可选 CAS 版本）。
 */
export interface ManageDeliveryInput {
  acknowledgeDeliveryId?: string;
  withdrawDeliveryId?: string;
  resumeQueue?: boolean;
  pauseQueue?: boolean;
  promoteDeliveryId?: string;
  dispatchNowDeliveryId?: string;
  insertNowDeliveryId?: string;
  reorderDeliveryIds?: string[];
  expectedQueueRevision?: number | string;
}

/** `[Shared]` 向 `SessionService.SendSessionCommand` 提交的跨进程会话交互命令载荷（`design/0019`、`design/0054`）。 */
export interface SendSessionCommandInput {
  /** 目标会话唯一标识。 */
  sessionId: string;
  /** 客户端生成的命令幂等去重键；省略时由主进程自动填充随机 UUID。 */
  clientCmdId?: string;
  /** 可选期望活跃运行段号（`design/0050` 防过期段写入保护）。 */
  expectedSegmentId?: number | string;
  /** 提交新的一轮用户对话提示词。 */
  submitTurn?: {
    /** 用户输入的提示词正文（附带外部附件时可为空串）。 */
    prompt: string;
    /** `@` 引用的工作区相对路径或实体标识列表。 */
    mentions?: string[];
    /** 覆盖本轮对话使用的模型提供方 ID。 */
    modelProvider?: string;
    /** 覆盖本轮对话使用的模型 ID。 */
    modelId?: string;
    /** 随本轮附带的外部多模态图片、本地文件链接或轻量暂存文件列表。 */
    attachments?: TurnAttachmentInput[];
    /** 标记为 AskQuestion / 决策回复，用于解除任务决策等待态（BUG 0097）。 */
    isDecisionReply?: boolean;
  };
  /** 在当前轮次运行中注入纠偏引导文本（需 Harness 支持 `supportsSteer`）。 */
  steer?: {
    expectedTurnId?: string;
    /** 注入的引导指令文本。 */
    text: string;
    /** `@` 引用的工作区相对路径或实体标识列表。 */
    mentions?: string[];
    /** 覆盖续跑使用的模型提供方 ID。 */
    modelProvider?: string;
    /** 覆盖续跑使用的模型 ID。 */
    modelId?: string;
    /** 随插队附带的外部多模态图片或文件列表。 */
    attachments?: TurnAttachmentInput[];
  };
  /** 在当前轮次结束后追加跟进输入（需 Harness 支持 `supportsFollowUp`）。 */
  followUp?: {
    expectedTurnId?: string;
    /** 追加的后续输入文本。 */
    text: string;
    /** `@` 引用的工作区相对路径或实体标识列表。 */
    mentions?: string[];
    /** 覆盖后续轮次使用的模型提供方 ID。 */
    modelProvider?: string;
    /** 覆盖后续轮次使用的模型 ID。 */
    modelId?: string;
    /** 随追问附带的外部多模态图片或文件列表。 */
    attachments?: TurnAttachmentInput[];
    /** 标记为 AskQuestion / 决策回复，优先插入队首恢复原任务且禁止与普通消息合并（BUG 0097）。 */
    isDecisionReply?: boolean;
  };
  /** 请求中断当前正在执行的 Agent 轮次。 */
  interrupt?: {
    /** 指定待中断的轮次 ID；省略时中断当前活跃轮次。 */
    turnId?: string;
    /** 中断原因说明；主进程默认回退为 `'user_interrupt'`。 */
    reason?: string;
  };
  /** 提交用户对挂起工具调用审批请求的处理决策。 */
  resolveApproval?: {
    /** 待处理的审批项唯一 ID。 */
    approvalId: string;
    /** 审批决策结果（允许、始终允许或拒绝）。 */
    decision: ApprovalDecisionKind;
    /** 可选改写后的工具输入 JSON 字符串（需 Harness 支持 `supportsApprovalRewrite`）。 */
    updatedInputJson?: string;
    /** 审批附带的说明或拒绝理由。 */
    reason?: string;
    /** 结构化交互 UI 精确回传值（如 `select` 选中项或 `input`/`editor` 输入文本）。 */
    selectedValue?: string;
  };
  /** 统一用户输入投递意图（BUG 0106：替代前端双轨分流）。 */
  deliverTurn?: DeliverTurnInput;
  /** 清空执行引擎远端待投递排队（`steering` / `followUp`）。 */
  clearQueue?: Record<string, never>;
  manageDelivery?: ManageDeliveryInput;
  /** 执行内置或 Harness 注册的斜杠命令。 */
  slashCommand?: {
    /** 斜杠命令名称（不含前导 `/` 或遵循服务端约定）。 */
    name: string;
    /** 命令参数列表。 */
    args?: string[];
    /** 原始完整斜杠命令行输入文本。 */
    rawInput?: string;
  };
  /** 动态调整活动会话的配置项（如 ACP `thought_level` / `model` / `mode` 等）。 */
  setConfigOption?: {
    /** 目标配置项 ID（如 `'thought_level'` / `'model'` / `'mode'`）。 */
    optionId: string;
    /** 枚举/文本选项的目标值（`isBool=false` 时使用）。 */
    value?: string;
    /** 布尔开关选项的目标值（`isBool=true` 时使用）。 */
    boolValue?: boolean;
    /** 是否为布尔类型配置项。 */
    isBool?: boolean;
  };
  /** 独立中断指定外部子代理的当前前台工作。 */
  cancelSubagent?: {
    /** 目标外部子代理标识（L1 `childSessionID` 或 L2 虚拟 ID）。 */
    subagentId: string;
  };
  /** 将处于 AI 托管态的会话临时切换为用户介入态（`USER_TAKEN_OVER`）。 */
  takeoverSession?: {
    /** 若当前存在活跃生成回合，是否同步原子中断后再接入控制权。 */
    interruptActiveTurn?: boolean;
    /** 可选人工接入原因说明。 */
    reason?: string;
  };
  /** 将处于用户临时介入态的会话控制权一键归还给主对话自动推进（`AI_MANAGED`）。 */
  releaseSessionControl?: {
    /** 若用户在介入态发起的回合仍在运行，是否先中止再归还控制权。 */
    interruptIfRunning?: boolean;
    /** 可选人工补充说明（将随增量摘要回传给主对话上下文）。 */
    handbackNote?: string;
  };
  /** 撤销已预约的本轮结束后自动归档承诺（`design/0042`）。 */
  cancelPendingArchive?: Record<string, never>;
  /** 在对话中运行一条单命令 PTY 快捷终端（`design/0104`）。 */
  runQuickShell?: {
    command: string;
    workingDir?: string;
    shellHint?: string;
    source?: QuickShellSource;
    autoContinueAi?: boolean;
    sourceMessageId?: string;
    sourceBlockIndex?: number;
    cols?: number;
    rows?: number;
    workspaceRoot?: string;
  };
  /** 显式将某次快捷终端执行结果交回助手继续回答（`design/0104`）。 */
  continueQuickShell?: {
    taskId: string;
    userNote?: string;
    detachIfRunning?: boolean;
    modelProvider?: string;
    modelId?: string;
  };
}

/**
 * 服务端流重同步通知事件载荷。
 *
 * @remarks
 * 当 `RpcStreamHub` 收到 `streamGap` 帧或完成断线重连拉取最新全量快照后触发，
 * 提示渲染层状态仓库以完整快照替换局部陈旧时间线并继续增量订阅。
 */
export interface SessionSnapshotRefreshEvent {
  /** 可选归属节点 ID（多设备并行池下必填）。 */
  nodeId?: string;
  /** 发生快照刷新的目标会话 ID。 */
  sessionId: string;
  /** 主进程重新拉取得到的完整会话快照。 */
  snapshot: GetSessionSnapshotResponse__Output;
  /** 触发快照刷新的原因：`'stream_gap'`（流序号缺口回放失败）或 `'reconnect'`（重连恢复）。 */
  reason: 'stream_gap' | 'reconnect';
}

/**
 * 流式建会通道向渲染层投递的事件信封（兼顾阶段帧、流结束与结构化错误）。
 */
export interface CreateSessionStreamEnvelope {
  /** 本次建会流的客户端请求标识。 */
  readonly requestId: string;
  /** 归一化后的服务端冷启动事件帧；流终结或报错帧时可为空。 */
  readonly frame?: CreateSessionStreamFrame__Output;
  /** 服务端流是否已正常或异常终结。 */
  readonly done?: boolean;
  /** 可选错误文案（`done: true` 且流异常终止时填充）。 */
  readonly error?: string;
  /** 可选结构化错误码（如 `'UNIMPLEMENTED'` / `'CANCELLED'`）。 */
  readonly errorCode?: string;
}

/**
 * 跨渠道对话接续目标描述符（对应 `ContinuationTargetRef`，`design/0050`）。
 */
export interface ContinuationTargetInput {
  readonly providerId?: string;
  /** 可选目标账号 ID（`design/0068`，支持同引擎跨账号接续）。 */
  readonly accountId?: string;
  readonly harnessKind: HarnessKind;
  readonly modelProvider?: string;
  readonly modelId: string;
  readonly harnessOptions?: Record<string, string>;
}

/**
 * 准备跨渠道对话接续预览与预算评估的请求载荷（`SessionService.PrepareContinuation`）。
 */
export interface PrepareContinuationInput {
  readonly sessionId: string;
  readonly expectedSegmentId?: number | string;
  readonly target: ContinuationTargetInput;
  readonly selectedHistoryAttachmentKeys?: readonly string[];
  readonly draftVersion?: number | string;
  readonly draftCharCount?: number | string;
  readonly newAttachmentsBytes?: number | string;
}

/**
 * 按需分页读取净化后待外发历史正文的请求载荷（`SessionService.ReadContinuationPreview`）。
 */
export interface ReadContinuationPreviewInput {
  readonly previewId: string;
  readonly cursor?: string;
  readonly pageSize?: number;
}

/**
 * 触发平台摘要服务生成接续摘要流的请求载荷（`SessionService.GenerateContinuationSummary`）。
 */
export interface GenerateContinuationSummaryInput {
  readonly previewId: string;
  readonly summaryRequestId?: string;
  readonly confirmedSummaryRecipientFingerprint?: string;
}

/**
 * 流式摘要生成通道向渲染层投递的事件信封（兼顾进度/草案帧、流结束与结构化错误）。
 */
export interface ContinuationSummaryStreamEnvelope {
  /** 本次摘要流的客户端请求标识。 */
  readonly requestId: string;
  /** 归一化后的服务端摘要进度或最终草案帧；流终结或报错帧时可为空。 */
  readonly frame?: ContinuationSummaryFrame__Output;
  /** 服务端流是否已正常或异常终结。 */
  readonly done?: boolean;
  /** 可选错误文案（`done: true` 且流异常终止时填充）。 */
  readonly error?: string;
  /** 可选结构化错误码（如 `'UNIMPLEMENTED'` / `'CANCELLED'`）。 */
  readonly errorCode?: string;
}

/**
 * 最终用户显式确认提交跨渠道对话接续的请求载荷（`SessionService.CommitContinuation`）。
 */
export interface CommitContinuationInput {
  readonly sessionId: string;
  readonly previewId: string;
  readonly operationId: string;
  readonly mode: ContinuationMode;
  readonly confirmedHistoryVersion: string;
  readonly confirmedPurifiedContentSha256: string;
  readonly confirmedTargetRecipientFingerprint: string;
  readonly selectedHistoryAttachmentKeys?: readonly string[];
  readonly confirmedSummaryText?: string;
  readonly draftVersion?: number | string;
  readonly prompt: string;
  readonly mentions?: readonly string[];
  readonly attachments?: readonly TurnAttachmentInput[];
}

/**
 * 查询指定跨渠道接续操作实时状态的请求载荷（`SessionService.GetContinuation`）。
 */
export interface GetContinuationInput {
  readonly sessionId: string;
  readonly operationId: string;
}

/**
 * 取消未提交接续预览或用户显式结束 `reconcile_required` 核对态的请求载荷（`SessionService.CancelContinuation`）。
 */
export interface CancelContinuationInput {
  readonly sessionId: string;
  readonly previewId?: string;
  readonly operationId?: string;
  readonly abandonReconcile?: boolean;
}

// ==============================
// 会话与审批协议归一化辅助（incidents/0004 防回归）
// ==============================

/**
 * 归一化单条 `PendingApproval`（同时兼容 gRPC-JS 与 Connect-Web Proto3 JSON 省略默认字段）。
 *
 * @remarks
 * 严格补齐 `originSessionId`、`syncProjectIds ?? []` 与 `expandsParentScope: Boolean(...)`，
 * 防止纯静态 Web 端消费空数组字段时出现 `undefined` 崩溃。
 */
function normalizePromptImageCapability(raw: unknown): PromptImageCapability__Output {
  if (raw === 1 || raw === '1' || raw === 'PROMPT_IMAGE_CAPABILITY_SUPPORTED') {
    return 'PROMPT_IMAGE_CAPABILITY_SUPPORTED';
  }
  if (raw === 2 || raw === '2' || raw === 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED') {
    return 'PROMPT_IMAGE_CAPABILITY_UNSUPPORTED';
  }
  return 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED';
}

export function normalizeHarnessCapabilities(
  raw: Partial<HarnessCapabilities> | Partial<HarnessCapabilities__Output> | null | undefined,
): HarnessCapabilities__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    daemonFollowUp: (rec.daemonFollowUp ?? rec.daemon_follow_up) === true,
    supportsSteer: Boolean(rec.supportsSteer ?? rec.supports_steer),
    supportsFollowUp: Boolean(rec.supportsFollowUp ?? rec.supports_follow_up),
    supportsApprovalRewrite: Boolean(rec.supportsApprovalRewrite ?? rec.supports_approval_rewrite),
    supportsCheckpointUndo: Boolean(rec.supportsCheckpointUndo ?? rec.supports_checkpoint_undo),
    usesCoreModelCatalog: Boolean(rec.usesCoreModelCatalog ?? rec.uses_core_model_catalog),
    supportsSessionResume: Boolean(rec.supportsSessionResume ?? rec.supports_session_resume),
    supportsStreaming: Boolean(rec.supportsStreaming ?? rec.supports_streaming),
    supportsToolApproval: Boolean(rec.supportsToolApproval ?? rec.supports_tool_approval),
    supportsSkillIsolation: Boolean(rec.supportsSkillIsolation ?? rec.supports_skill_isolation),
    supportsMcpOverride: Boolean(rec.supportsMcpOverride ?? rec.supports_mcp_override),
    supportsSessionFork: Boolean(rec.supportsSessionFork ?? rec.supports_session_fork),
    supportsQueueControl: Boolean(rec.supportsQueueControl ?? rec.supports_queue_control),
    supportsStructuredUiPrompt: Boolean(rec.supportsStructuredUiPrompt ?? rec.supports_structured_ui_prompt),
    supportsConversationRollback: Boolean(
      rec.supportsConversationRollback ?? rec.supports_conversation_rollback,
    ),
    supportsCrossProviderContinuation: Boolean(
      rec.supportsCrossProviderContinuation ?? rec.supports_cross_provider_continuation,
    ),
    supportsNativeModelSwitch: Boolean(
      rec.supportsNativeModelSwitch ?? rec.supports_native_model_switch,
    ),
    steerCapability: (rec.steerCapability ??
      rec.steer_capability ??
      'STEER_CAPABILITY_UNSPECIFIED') as HarnessCapabilities__Output['steerCapability'],
    promptImageCapability: normalizePromptImageCapability(
      rec.promptImageCapability ?? rec.prompt_image_capability,
    ),
  };
}

/** `[Shared]` 归一化单条待审批条目（兼容 gRPC-JS 与 Connect-Web 缺省数组及 `design/0093` `toolMeta` 投影）。 */
export function normalizePendingApproval(
  raw: Partial<PendingApproval> | Partial<PendingApproval__Output> | null | undefined,
): PendingApproval__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSyncIds = rec.syncProjectIds ?? rec.sync_project_ids;
  const rawOptions = rec.options;
  return {
    approvalId: String(rec.approvalId ?? rec.approval_id ?? ''),
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    toolCallId: String(rec.toolCallId ?? rec.tool_call_id ?? ''),
    toolName: String(rec.toolName ?? rec.tool_name ?? ''),
    inputJson: String(rec.inputJson ?? rec.input_json ?? ''),
    reason: String(rec.reason ?? ''),
    supportsRewrite: Boolean(rec.supportsRewrite ?? rec.supports_rewrite),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    originSessionId: String(rec.originSessionId ?? rec.origin_session_id ?? ''),
    syncProjectIds: Array.isArray(rawSyncIds)
      ? rawSyncIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [],
    expandsParentScope: Boolean(rec.expandsParentScope ?? rec.expands_parent_scope),
    interactionKind: String(rec.interactionKind ?? rec.interaction_kind ?? ''),
    options: Array.isArray(rawOptions)
      ? rawOptions.filter((opt): opt is string => typeof opt === 'string')
      : [],
    placeholder: String(rec.placeholder ?? ''),
    prefill: String(rec.prefill ?? ''),
    subagentId: String(rec.subagentId ?? rec.subagent_id ?? ''),
    subagentTitle: String(rec.subagentTitle ?? rec.subagent_title ?? ''),
    elicitationId: String(rec.elicitationId ?? rec.elicitation_id ?? ''),
    elicitationUrl: String(rec.elicitationUrl ?? rec.elicitation_url ?? ''),
    originHarnessKind: (rec.originHarnessKind ??
      rec.origin_harness_kind ??
      'HARNESS_KIND_UNSPECIFIED') as PendingApproval__Output['originHarnessKind'],
    originModelId: String(rec.originModelId ?? rec.origin_model_id ?? ''),
    originTitle: String(rec.originTitle ?? rec.origin_title ?? ''),
    decisionContext: String(rec.decisionContext ?? rec.decision_context ?? ''),
    toolMeta: normalizeToolInvocationMeta(rec.toolMeta ?? rec.tool_meta) ?? null,
  };
}

/**
 * 原位三模态回退请求载荷（`SessionService.RollbackSession`，对应 `design/0040` 与 `design/0043`）。
 *
 * @remarks
 * 采用 Inclusive 锚点语义：指定 `targetTurnId` 时撤回该轮及之后全部轮次，或将工作区文件还原至该轮执行前检查点。
 */
export interface RollbackSessionInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 可选目标回合 ID（Inclusive 起点）；为空时按 `steps` 撤回末尾若干轮。 */
  readonly targetTurnId?: string;
  /** 未指定 `targetTurnId` 时撤回的末尾轮次数（默认 1）。 */
  readonly steps?: number;
  /** 回退模式（省略时由守护进程按当前会话能力协商最优模式）。 */
  readonly mode?: RollbackMode;
  /** 是否跳过对话结束后的外部手动修改保护，强制还原文件（覆盖前的磁盘状态仍会存入重做栈）。 */
  readonly force?: boolean;
}

/**
 * 原位对称重做请求载荷（`SessionService.RedoSession`，对应 `design/0040` 与 `design/0043`）。
 */
export interface RedoSessionInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 恢复最近回退的步数（0 或省略视为 1）。 */
  readonly steps?: number;
}

/**
 * 查询会话轮次检查点摘要请求载荷（`SessionService.ListTurnCheckpoints`，对应 `design/0043`）。
 */
export interface ListTurnCheckpointsInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 是否同时返回每轮检查点影响的明细文件列表。 */
  readonly includeFileList?: boolean;
  /** 仅返回纯 SQLite 轻量轮次概览（跳过全量工作区 Git diff 统计与外部漂移扫描）。 */
  readonly summaryOnly?: boolean;
}

/**
 * 按需查询单个轮次检查点累计变更统计与详细文件清单请求载荷（`SessionService.GetTurnCheckpointDetail`）。
 */
export interface GetTurnCheckpointDetailInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 目标轮次 ID。 */
  readonly turnId: string;
}

/**
 * 查询轮次检查点相对当前实时工作区 Unified Diff 请求载荷（`SessionService.GetTurnCheckpointDiff`，对应 `design/0043`）。
 */
export interface GetTurnCheckpointDiffInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 目标轮次 ID。 */
  readonly turnId: string;
  /** 可选挂载标识（多挂载虚拟项目下过滤单仓）。 */
  readonly mountKey?: string;
  /** 可选单文件相对路径（省略时返回整轮合并 Diff）。 */
  readonly relativePath?: string;
  /** 上下文行数（默认 3）。 */
  readonly contextLines?: number;
  /** 最大字节上限（0 采用服务端默认）。 */
  readonly maxBytes?: number;
}

/**
 * 归一化单条检查点文件变更摘要（`CheckpointFileChange`）。
 */
export function normalizeCheckpointFileChange(raw: unknown): CheckpointFileChange__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    mountKey: String(rec.mountKey ?? rec.mount_key ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    path: String(rec.path ?? ''),
    oldPath: String(rec.oldPath ?? rec.old_path ?? ''),
    status: String(rec.status ?? ''),
    additions: Number(rec.additions ?? 0) || 0,
    deletions: Number(rec.deletions ?? 0) || 0,
    isBinary: Boolean(rec.isBinary ?? rec.is_binary ?? false),
  };
}

/**
 * 归一化单轮检查点汇总（`TurnCheckpointSummary`）。
 */
export function normalizeTurnCheckpointSummary(raw: unknown): TurnCheckpointSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSkipped = rec.skippedLargeFiles ?? rec.skipped_large_files;
  const rawFiles = rec.files;
  return {
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    turnSeq: String(rec.turnSeq ?? rec.turn_seq ?? '0'),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    canRollbackConversation: Boolean(
      rec.canRollbackConversation ?? rec.can_rollback_conversation ?? false,
    ),
    canRollbackFiles: Boolean(rec.canRollbackFiles ?? rec.can_rollback_files ?? false),
    cumulativeFilesChanged:
      Number(rec.cumulativeFilesChanged ?? rec.cumulative_files_changed ?? 0) || 0,
    cumulativeAdditions: Number(rec.cumulativeAdditions ?? rec.cumulative_additions ?? 0) || 0,
    cumulativeDeletions: Number(rec.cumulativeDeletions ?? rec.cumulative_deletions ?? 0) || 0,
    skippedLargeFiles: Array.isArray(rawSkipped)
      ? rawSkipped.filter((v): v is string => typeof v === 'string')
      : [],
    files: Array.isArray(rawFiles) ? rawFiles.map(normalizeCheckpointFileChange) : [],
    statsComputed: Boolean(rec.statsComputed ?? rec.stats_computed ?? false),
    turnFilesChanged: Number(rec.turnFilesChanged ?? rec.turn_files_changed ?? 0) || 0,
    turnAdditions: Number(rec.turnAdditions ?? rec.turn_additions ?? 0) || 0,
    turnDeletions: Number(rec.turnDeletions ?? rec.turn_deletions ?? 0) || 0,
  };
}

/**
 * 归一化单条 `SessionSummary`（补齐 `mountedRepos ?? []` 及单层 `SubSession` 谱系与 `forkedFromSessionId` 扩展字段）。
 */
export function normalizeSessionSummary(
  raw: Partial<SessionSummary> | Partial<SessionSummary__Output> | null | undefined,
): SessionSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawMounts = rec.mountedRepos ?? rec.mounted_repos;
  const rawDepth = rec.subsessionDepth ?? rec.subsession_depth ?? 0;
  const parsedDepth = typeof rawDepth === 'number' ? rawDepth : Number(rawDepth) || 0;
  const parentSessionId = String(rec.parentSessionId ?? rec.parent_session_id ?? '');

  return {
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    title: String(rec.title ?? ''),
    workspaceRoot: String(rec.workspaceRoot ?? rec.workspace_root ?? ''),
    effectiveCwd: String(rec.effectiveCwd ?? rec.effective_cwd ?? ''),
    worktreePath: String(rec.worktreePath ?? rec.worktree_path ?? ''),
    worktreeBranch: String(rec.worktreeBranch ?? rec.worktree_branch ?? ''),
    harnessKind: (rec.harnessKind ?? rec.harness_kind ?? 'HARNESS_KIND_UNSPECIFIED') as SessionSummary__Output['harnessKind'],
    harnessCapabilities: normalizeHarnessCapabilities(
      (rec.harnessCapabilities ?? rec.harness_capabilities ?? null) as Partial<HarnessCapabilities__Output> | null,
    ),
    externalSessionId: String(rec.externalSessionId ?? rec.external_session_id ?? ''),
    instructionMeta: (rec.instructionMeta ?? rec.instruction_meta ?? null) as SessionSummary__Output['instructionMeta'],
    latestSeq: String(rec.latestSeq ?? rec.latest_seq ?? '0'),
    activeTurnId: String(rec.activeTurnId ?? rec.active_turn_id ?? ''),
    turnStatus: (rec.turnStatus ?? rec.turn_status ?? 'TURN_STATUS_UNSPECIFIED') as SessionSummary__Output['turnStatus'],
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    modelProvider: String(rec.modelProvider ?? rec.model_provider ?? ''),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    undoCount: typeof rec.undoCount === 'number' ? rec.undoCount : Number(rec.undo_count ?? 0) || 0,
    redoCount: typeof rec.redoCount === 'number' ? rec.redoCount : Number(rec.redo_count ?? 0) || 0,
    projectId: String(rec.projectId ?? rec.project_id ?? ''),
    projectHash: String(rec.projectHash ?? rec.project_hash ?? ''),
    mountedRepos: Array.isArray(rawMounts)
      ? rawMounts.map((item) => normalizeProjectMount(item as Record<string, unknown>))
      : [],
    parentSessionId,
    archivedUnixMs: String(rec.archivedUnixMs ?? rec.archived_unix_ms ?? '0'),
    hasArchiveSnapshot: Boolean(rec.hasArchiveSnapshot ?? rec.has_archive_snapshot),
    archiveWorktreeState: (rec.archiveWorktreeState ?? rec.archive_worktree_state ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED') as SessionSummary__Output['archiveWorktreeState'],
    forkedFromSessionId: String(rec.forkedFromSessionId ?? rec.forked_from_session_id ?? ''),
    subsessionDepth: parsedDepth > 0 ? parsedDepth : parentSessionId ? 1 : 0,
    subsessionState: String(rec.subsessionState ?? rec.subsession_state ?? ''),
    spawnPurpose: String(rec.spawnPurpose ?? rec.spawn_purpose ?? ''),
    configOptions: normalizeSessionConfigOptions(rec.configOptions ?? rec.config_options),
    tags: normalizeSessionTagBindings(rec.tags),
    lastReadSeq: String(rec.lastReadSeq ?? rec.last_read_seq ?? '0'),
    pendingContextDeltaCount:
      typeof rec.pendingContextDeltaCount === 'number'
        ? rec.pendingContextDeltaCount
        : Number(rec.pending_context_delta_count ?? 0) || 0,
    pinned: Boolean(rec.pinned),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    accountId: String(rec.accountId ?? rec.account_id ?? 'default') || 'default',
    accountLabel: String(rec.accountLabel ?? rec.account_label ?? ''),
    workspaceId: String(rec.workspaceId ?? rec.workspace_id ?? ''),
    controlMode: (rec.controlMode ??
      rec.control_mode ??
      'SESSION_CONTROL_MODE_UNSPECIFIED') as SessionSummary__Output['controlMode'],
    spawnedBySessionId: String(rec.spawnedBySessionId ?? rec.spawned_by_session_id ?? ''),
    controlUpdatedUnixMs: String(rec.controlUpdatedUnixMs ?? rec.control_updated_unix_ms ?? '0'),
    activeSegmentId: String(rec.activeSegmentId ?? rec.active_segment_id ?? '0'),
    segmentCount:
      typeof rec.segmentCount === 'number'
        ? rec.segmentCount
        : Number(rec.segment_count ?? 0) || 0,
    pendingContinuationId: String(
      rec.pendingContinuationId ?? rec.pending_continuation_id ?? '',
    ),
    continuationState: normalizeContinuationPhase(
      rec.continuationState ?? rec.continuation_state,
    ),
    waitingForDecision: Boolean(rec.waitingForDecision ?? rec.waiting_for_decision),
    foregroundPhase: normalizeSessionForegroundPhase(
      rec.foregroundPhase ?? rec.foreground_phase,
    ),
    editDiff: normalizeSessionEditDiff(rec.editDiff ?? rec.edit_diff),
  };
}

/**
 * 将 `SessionEditDiffSummary.updatedUnixMs`（`int64` 字符串或数值）解析为非负 `BigInt` 毫秒时间戳。
 *
 * 用于跨流（`edit_diff_changed` / `turn_settled` / `ListSessions`）单调合并，防止旧快照覆盖已核销归零状态（见 `design/0098 §6.2`）。
 */
export function parseEditDiffUnixMsBigInt(raw: string | number | null | undefined): bigint {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? BigInt(Math.trunc(raw)) : 0n;
  }
  if (typeof raw !== 'string') return 0n;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '0') return 0n;
  try {
    const parsed = BigInt(trimmed);
    return parsed > 0n ? parsed : 0n;
  } catch {
    return 0n;
  }
}

/**
 * 归一化会话级已编辑内容净差异汇总（`SessionEditDiffSummary`，见 `design/0098 §6`）。
 *
 * 关键不变量：仅当四项（新增行、删除行、文件数、更新时间）全部为 `0`（从未进入编辑追踪）时返回 `null`；
 * 提交或还原核销归零态（`updatedBig > 0n`）必须保留零结构与最新时间戳，供 `mergeSessionSummaryMonotonic` 防幽灵复活。
 */
export function normalizeSessionEditDiff(raw: unknown): SessionEditDiffSummary__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const additions = Math.max(0, Math.trunc(Number(rec.additions ?? 0) || 0));
  const deletions = Math.max(0, Math.trunc(Number(rec.deletions ?? 0) || 0));
  const filesChanged = Math.max(
    0,
    Math.trunc(Number(rec.filesChanged ?? rec.files_changed ?? 0) || 0),
  );
  const updatedBig = parseEditDiffUnixMsBigInt(
    (rec.updatedUnixMs ?? rec.updated_unix_ms) as string | number | undefined,
  );
  if (additions === 0 && deletions === 0 && filesChanged === 0 && updatedBig === 0n) {
    return null;
  }
  return {
    additions,
    deletions,
    filesChanged,
    updatedUnixMs: updatedBig.toString(),
  };
}

/**
 * 比较两份 `SessionEditDiffSummary` 是否四元组完全一致，用于避免无谓 Store 克隆与 React 重渲染。
 */
export function areSessionEditDiffsEqual(
  a: SessionEditDiffSummary__Output | null | undefined,
  b: SessionEditDiffSummary__Output | null | undefined,
): boolean {
  return (
    (a?.additions ?? 0) === (b?.additions ?? 0) &&
    (a?.deletions ?? 0) === (b?.deletions ?? 0) &&
    (a?.filesChanged ?? 0) === (b?.filesChanged ?? 0) &&
    (a?.updatedUnixMs ?? '0') === (b?.updatedUnixMs ?? '0')
  );
}

/** 归一化可分叉历史消息锚点结构。 */
export function normalizeSessionForkPoint(
  raw: Partial<SessionForkPoint> | Partial<SessionForkPoint__Output> | Record<string, unknown> | null | undefined,
): SessionForkPoint__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    entryId: String(rec.entryId ?? rec.entry_id ?? ''),
    parentId: String(rec.parentId ?? rec.parent_id ?? ''),
    text: String(rec.text ?? ''),
    timestampUnixMs: String(rec.timestampUnixMs ?? rec.timestamp_unix_ms ?? '0'),
    isActiveLeaf: Boolean(rec.isActiveLeaf ?? rec.is_active_leaf),
  };
}

/** 统一 Watch、快照及增量帧的队列字段；不得按原文去重。 */
export function normalizeDeliveryQueue(raw: unknown): QueueUpdatedEvent__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string') : [];
  const issues = Array.isArray(q.issues) ? q.issues.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const issue = item as Record<string, unknown>;
    const deliveryId = issue.deliveryId ?? issue.delivery_id;
    const { state, text } = issue;
    return typeof deliveryId === 'string' && deliveryId.trim() && typeof text === 'string' &&
      (state === 'unknown' || state === 'rejected') ? [{ deliveryId, text, state }] : [];
  }) : [];
  return {
    issues,
    issuesComplete: (q.issuesComplete ?? q.issues_complete) === true,
    steeringIds: strings(q.steeringIds ?? q.steering_ids),
    steering: strings(q.steering),
    followUp: strings(q.followUp ?? q.follow_up),
    paused: q.paused === true,
    deliveryId: String(q.deliveryId ?? q.delivery_id ?? ''),
    deliveryState: String(q.deliveryState ?? q.delivery_state ?? ''),
    reason: String(q.reason ?? ''),
    followUpIds: strings(q.followUpIds ?? q.follow_up_ids),
    queueRevision: String(q.queueRevision ?? q.queue_revision ?? '0'),
  };
}

/** 归一化单条审批副作用执行状态记录（BUG 0107）。 */
export function normalizeApprovalExecution(raw: unknown): ApprovalExecution__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const approvalId = String(rec.approvalId ?? rec.approval_id ?? '');
  if (!approvalId) return null;
  return {
    approvalId,
    operationId: String(rec.operationId ?? rec.operation_id ?? ''),
    state: (rec.state ?? 'APPROVAL_EXECUTION_STATE_UNSPECIFIED') as ApprovalExecutionState__Output,
    failureReason: String(rec.failureReason ?? rec.failure_reason ?? ''),
    revision: String(rec.revision ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    toolCallId: String(rec.toolCallId ?? rec.tool_call_id ?? ''),
    toolName: String(rec.toolName ?? rec.tool_name ?? ''),
  };
}

const ATTACHMENT_KIND_MAP: Record<string, AttachmentKind__Output> = {
  '0': 'ATTACHMENT_KIND_UNSPECIFIED',
  '1': 'ATTACHMENT_KIND_IMAGE',
  '2': 'ATTACHMENT_KIND_FILE_LINK',
  '3': 'ATTACHMENT_KIND_INLINE_FILE',
  ATTACHMENT_KIND_UNSPECIFIED: 'ATTACHMENT_KIND_UNSPECIFIED',
  ATTACHMENT_KIND_IMAGE: 'ATTACHMENT_KIND_IMAGE',
  ATTACHMENT_KIND_FILE_LINK: 'ATTACHMENT_KIND_FILE_LINK',
  ATTACHMENT_KIND_INLINE_FILE: 'ATTACHMENT_KIND_INLINE_FILE',
};

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64Pure(encoded: string): Uint8Array {
  const clean = encoded.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  const padded = clean.padEnd(clean.length + ((4 - (clean.length % 4)) % 4), '=');
  if (typeof atob === 'function') {
    try {
      const bin = atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    } catch {
      return new Uint8Array(0);
    }
  }
  let padding = 0;
  if (padded.endsWith('==')) padding = 2;
  else if (padded.endsWith('=')) padding = 1;
  const outLen = Math.max(0, (padded.length / 4) * 3 - padding);
  const out = new Uint8Array(outLen);
  let outOffset = 0;
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(padded[i] ?? '');
    const c1 = BASE64_ALPHABET.indexOf(padded[i + 1] ?? '');
    const c2 = padded[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(padded[i + 2] ?? '');
    const c3 = padded[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(padded[i + 3] ?? '');
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return new Uint8Array(0);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outOffset < outLen) out[outOffset++] = (triple >> 16) & 0xff;
    if (outOffset < outLen) out[outOffset++] = (triple >> 8) & 0xff;
    if (outOffset < outLen) out[outOffset++] = triple & 0xff;
  }
  return out;
}

/**
 * 将 gRPC-JS `Buffer`、`Uint8Array`、`ArrayBuffer` 或 Connect-Web Proto3 JSON Base64 字符串解码为独立 `Uint8Array`。
 */
export function decodeAttachmentBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) {
    return raw.byteLength > 0
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice()
      : new Uint8Array(0);
  }
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength > 0 ? new Uint8Array(raw).slice() : new Uint8Array(0);
  }
  if (ArrayBuffer.isView(raw)) {
    return raw.byteLength > 0
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice()
      : new Uint8Array(0);
  }
  if (typeof raw === 'string') {
    return decodeBase64Pure(raw);
  }
  return new Uint8Array(0);
}

/**
 * 归一化单条 `TurnAttachment`（兼容 gRPC-JS `Buffer` 与 Connect-Web camelCase/snake_case Base64 载荷）。
 */
export function normalizeTurnAttachmentOutput(raw: unknown): TurnAttachment__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const data = decodeAttachmentBytes(rec.data);
  const thumbnailData = decodeAttachmentBytes(rec.thumbnailData ?? rec.thumbnail_data);
  const rawKind = String(rec.kind ?? 'ATTACHMENT_KIND_UNSPECIFIED').trim();
  return {
    name: String(rec.name ?? ''),
    mimeType: String(rec.mimeType ?? rec.mime_type ?? ''),
    kind: ATTACHMENT_KIND_MAP[rawKind] ?? 'ATTACHMENT_KIND_UNSPECIFIED',
    data: data as unknown as TurnAttachment__Output['data'],
    localPath: String(rec.localPath ?? rec.local_path ?? ''),
    sizeBytes: String(rec.sizeBytes ?? rec.size_bytes ?? (data.byteLength > 0 ? data.byteLength : '0')),
    thumbnailData: thumbnailData as unknown as TurnAttachment__Output['thumbnailData'],
  };
}

/**
 * 将服务端返回的 `TurnAttachment__Output` 转为渲染层输入舱与队列可复用的 `TurnAttachmentInput`。
 */
export function turnAttachmentOutputToInput(att: TurnAttachment__Output): TurnAttachmentInput {
  const data = decodeAttachmentBytes(att.data);
  const thumbnailData = decodeAttachmentBytes(att.thumbnailData);
  const parsedSize = Number(att.sizeBytes);
  const sizeBytes =
    Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : data.byteLength;
  return {
    name: att.name,
    ...(att.mimeType ? { mimeType: att.mimeType } : {}),
    kind: att.kind,
    ...(data.byteLength > 0 ? { data } : {}),
    ...(att.localPath ? { localPath: att.localPath } : {}),
    ...(sizeBytes > 0 ? { sizeBytes } : {}),
    ...(thumbnailData.byteLength > 0 ? { thumbnailData } : {}),
  };
}

/** 归一化 `SendSessionCommandResponse`（确保 `clearedSteering`、`clearedFollowUp` 与 `restoredAttachments` 始终为规范数组）。 */
export function normalizeSendSessionCommandResponse(
  raw: Partial<SendSessionCommandResponse> | Partial<SendSessionCommandResponse__Output> | Record<string, unknown> | null | undefined,
): SendSessionCommandResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSteer = rec.clearedSteering ?? rec.cleared_steering;
  const rawFollow = rec.clearedFollowUp ?? rec.cleared_follow_up;
  const rawRestored = rec.restoredAttachments ?? rec.restored_attachments;
  return {
    status: (rec.status ?? 'COMMAND_ACK_STATUS_UNSPECIFIED') as SendSessionCommandResponse__Output['status'],
    seq: String(rec.seq ?? '0'),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    message: String(rec.message ?? ''),
    resolvedByClientId: String(rec.resolvedByClientId ?? rec.resolved_by_client_id ?? ''),
    clearedSteering: Array.isArray(rawSteer) ? rawSteer.filter((v): v is string => typeof v === 'string') : [],
    clearedFollowUp: Array.isArray(rawFollow) ? rawFollow.filter((v): v is string => typeof v === 'string') : [],
    operationId: String(rec.operationId ?? rec.operation_id ?? ''),
    deliveryId: String(rec.deliveryId ?? rec.delivery_id ?? ''),
    disposition: (rec.disposition ?? 'DELIVERY_DISPOSITION_UNSPECIFIED') as DeliveryDisposition__Output,
    operationState: (rec.operationState ?? rec.operation_state ?? 'COMMAND_OPERATION_STATE_UNSPECIFIED') as CommandOperationState__Output,
    stateRevision: String(rec.stateRevision ?? rec.state_revision ?? '0'),
    clientCmdId: String(rec.clientCmdId ?? rec.client_cmd_id ?? ''),
    approvalExecution: normalizeApprovalExecution(rec.approvalExecution ?? rec.approval_execution),
    restoredAttachments: Array.isArray(rawRestored)
      ? rawRestored
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map(normalizeTurnAttachmentOutput)
      : [],
  };
}

/** 归一化 `GetSessionCommandResultResponse`（BUG 0106 / BUG 0107）。 */
export function normalizeGetSessionCommandResultResponse(
  raw: Partial<GetSessionCommandResultResponse> | Partial<GetSessionCommandResultResponse__Output> | Record<string, unknown> | null | undefined,
): GetSessionCommandResultResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    found: rec.found === true,
    status: (rec.status ?? 'COMMAND_ACK_STATUS_UNSPECIFIED') as GetSessionCommandResultResponse__Output['status'],
    seq: String(rec.seq ?? '0'),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    message: String(rec.message ?? ''),
    operationId: String(rec.operationId ?? rec.operation_id ?? ''),
    deliveryId: String(rec.deliveryId ?? rec.delivery_id ?? ''),
    disposition: (rec.disposition ?? 'DELIVERY_DISPOSITION_UNSPECIFIED') as DeliveryDisposition__Output,
    operationState: (rec.operationState ?? rec.operation_state ?? 'COMMAND_OPERATION_STATE_UNSPECIFIED') as CommandOperationState__Output,
    stateRevision: String(rec.stateRevision ?? rec.state_revision ?? '0'),
    clientCmdId: String(rec.clientCmdId ?? rec.client_cmd_id ?? ''),
    approvalExecution: normalizeApprovalExecution(rec.approvalExecution ?? rec.approval_execution),
  };
}

const TAG_ORIGIN_MAP: Record<string, TagOrigin__Output> = {
  '0': 'TAG_ORIGIN_UNSPECIFIED',
  '1': 'TAG_ORIGIN_USER',
  '2': 'TAG_ORIGIN_AI',
  user: 'TAG_ORIGIN_USER',
  ai: 'TAG_ORIGIN_AI',
  TAG_ORIGIN_UNSPECIFIED: 'TAG_ORIGIN_UNSPECIFIED',
  TAG_ORIGIN_USER: 'TAG_ORIGIN_USER',
  TAG_ORIGIN_AI: 'TAG_ORIGIN_AI',
};

/**
 * 归一化单条全局标签定义（兼容 gRPC-JS 与 Connect-Web camelCase/snake_case 及 `design/0082` 聚合计数）。
 */
export function normalizeSessionTagDefinition(
  raw: Partial<SessionTagDefinition> | Partial<SessionTagDefinition__Output> | Record<string, unknown> | null | undefined,
): SessionTagDefinition__Output {
  const item = (raw ?? {}) as Record<string, unknown>;
  return {
    tagId: String(item.tagId ?? item.tag_id ?? ''),
    name: String(item.name ?? ''),
    icon: String(item.icon ?? 'tag') || 'tag',
    colorToken: String(item.colorToken ?? item.color_token ?? 'neutral') || 'neutral',
    createdUnixMs: String(item.createdUnixMs ?? item.created_unix_ms ?? '0'),
    updatedUnixMs: String(item.updatedUnixMs ?? item.updated_unix_ms ?? '0'),
    sessionCount: Number(item.sessionCount ?? item.session_count ?? 0) || 0,
    repoCount: Number(item.repoCount ?? item.repo_count ?? 0) || 0,
  };
}

/**
 * 归一化批量删除全局标签响应（补齐 Connect-Web Proto3 JSON 省略的零值计数，`design/0082`）。
 */
export function normalizeBatchDeleteTagDefinitionsResult(
  raw:
    | Partial<BatchDeleteTagDefinitionsResponse>
    | Partial<BatchDeleteTagDefinitionsResponse__Output>
    | Record<string, unknown>
    | null
    | undefined,
): BatchDeleteTagDefinitionsResult {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    deletedCount: Number(rec.deletedCount ?? rec.deleted_count ?? 0) || 0,
    affectedSessionCount: Number(rec.affectedSessionCount ?? rec.affected_session_count ?? 0) || 0,
    affectedRepoCount: Number(rec.affectedRepoCount ?? rec.affected_repo_count ?? 0) || 0,
  };
}

/**
 * 归一化合并全局标签响应（补齐 Connect-Web Proto3 JSON 省略的零值与目标标签字段，`design/0082`）。
 */
export function normalizeMergeTagDefinitionsResult(
  raw:
    | Partial<MergeTagDefinitionsResponse>
    | Partial<MergeTagDefinitionsResponse__Output>
    | Record<string, unknown>
    | null
    | undefined,
): MergeTagDefinitionsResult {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawTarget = rec.targetTag ?? rec.target_tag;
  return {
    targetTag:
      rawTarget && typeof rawTarget === 'object'
        ? normalizeSessionTagDefinition(rawTarget as Record<string, unknown>)
        : null,
    mergedTagCount: Number(rec.mergedTagCount ?? rec.merged_tag_count ?? 0) || 0,
    affectedSessionCount: Number(rec.affectedSessionCount ?? rec.affected_session_count ?? 0) || 0,
    affectedRepoCount: Number(rec.affectedRepoCount ?? rec.affected_repo_count ?? 0) || 0,
  };
}

/**
 * 归一化批量更新会话标签响应（补齐 Connect-Web Proto3 JSON 省略的零值计数，`design/0082`）。
 */
export function normalizeBatchUpdateSessionTagsResult(
  raw:
    | Partial<BatchUpdateSessionTagsResponse>
    | Partial<BatchUpdateSessionTagsResponse__Output>
    | Record<string, unknown>
    | null
    | undefined,
): BatchUpdateSessionTagsResult {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    updatedCount: Number(rec.updatedCount ?? rec.updated_count ?? 0) || 0,
    skippedArchivedCount: Number(rec.skippedArchivedCount ?? rec.skipped_archived_count ?? 0) || 0,
    skippedLimitCount: Number(rec.skippedLimitCount ?? rec.skipped_limit_count ?? 0) || 0,
  };
}

/**
 * 归一化会话标签绑定列表（含独立 `origin` AI/User 来源字段）。
 */
export function normalizeSessionTagBindings(raw: unknown): SessionTagBinding__Output[] {
  if (!Array.isArray(raw)) return [];
  const out: SessionTagBinding__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const rawOrigin = String(item.origin ?? 'TAG_ORIGIN_UNSPECIFIED');
    out.push({
      tagId: String(item.tagId ?? item.tag_id ?? ''),
      name: String(item.name ?? ''),
      icon: String(item.icon ?? 'tag') || 'tag',
      colorToken: String(item.colorToken ?? item.color_token ?? 'neutral') || 'neutral',
      origin: TAG_ORIGIN_MAP[rawOrigin] ?? TAG_ORIGIN_MAP[rawOrigin.toLowerCase()] ?? 'TAG_ORIGIN_UNSPECIFIED',
      taggedByModel: String(item.taggedByModel ?? item.tagged_by_model ?? ''),
      reason: String(item.reason ?? ''),
      createdUnixMs: String(item.createdUnixMs ?? item.created_unix_ms ?? '0'),
    });
  }
  return out;
}

function normalizeSessionConfigChoice(
  rawChoice: unknown,
  depth: number,
): SessionConfigChoice__Output | null {
  if (!rawChoice || typeof rawChoice !== 'object') return null;
  const choice = rawChoice as Record<string, unknown>;
  const rawEfforts = depth < 1 ? (choice.effortChoices ?? choice.effort_choices) : undefined;
  const effortChoices: SessionConfigChoice__Output[] = Array.isArray(rawEfforts)
    ? rawEfforts
        .map((item) => normalizeSessionConfigChoice(item, depth + 1))
        .filter((item): item is SessionConfigChoice__Output => item !== null)
    : [];
  return {
    value: String(choice.value ?? ''),
    label: String(choice.label ?? choice.value ?? ''),
    description: String(choice.description ?? ''),
    group: String(choice.group ?? ''),
    effortChoices,
    defaultEffort: String(choice.defaultEffort ?? choice.default_effort ?? ''),
    effortProbed: Boolean(choice.effortProbed ?? choice.effort_probed),
  };
}

/**
 * 归一化会话动态配置选项数组（兼容 Connect-Web 省略空 `repeated` 与 camelCase/snake_case 字段）。
 */
export function normalizeSessionConfigOptions(
  raw: unknown,
): SessionConfigOption__Output[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: SessionConfigOption__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const rawChoices = item.choices;
    const choices: SessionConfigChoice__Output[] = Array.isArray(rawChoices)
      ? rawChoices
          .map((choice) => normalizeSessionConfigChoice(choice, 0))
          .filter((choice): choice is SessionConfigChoice__Output => choice !== null)
      : [];
    result.push({
      id: String(item.id ?? ''),
      name: String(item.name ?? item.id ?? ''),
      description: String(item.description ?? ''),
      category: String(item.category ?? ''),
      kind: String(item.kind ?? ''),
      currentValue: String(item.currentValue ?? item.current_value ?? ''),
      choices,
      currentBool: Boolean(item.currentBool ?? item.current_bool),
    });
  }
  return result;
}

/**
 * 归一化单条 `ExternalSubagentSnapshot`（兼容 camelCase 与 snake_case 载荷）。
 */
export function normalizeExternalSubagentSnapshot(
  raw: Partial<ExternalSubagentSnapshot> | Partial<ExternalSubagentSnapshot__Output> | null | undefined,
): ExternalSubagentSnapshot__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    subagentId: String(rec.subagentId ?? rec.subagent_id ?? ''),
    parentSubagentId: String(rec.parentSubagentId ?? rec.parent_subagent_id ?? ''),
    parentToolCallId: String(rec.parentToolCallId ?? rec.parent_tool_call_id ?? ''),
    recognitionTier: String(rec.recognitionTier ?? rec.recognition_tier ?? ''),
    title: String(rec.title ?? ''),
    description: String(rec.description ?? ''),
    state: String(rec.state ?? ''),
    canCancel: Boolean(rec.canCancel ?? rec.can_cancel),
    cwd: String(rec.cwd ?? ''),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    modelProvider: String(rec.modelProvider ?? rec.model_provider ?? ''),
  };
}

/**
 * 归一化外部子代理快照数组（兼容 Connect-Web 省略空 `repeated` 与 camelCase/snake_case 字段）。
 */
export function normalizeExternalSubagentSnapshots(
  raw: unknown,
): ExternalSubagentSnapshot__Output[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => normalizeExternalSubagentSnapshot(entry));
}

/**
 * 归一化动态斜杠命令列表（兼容 Connect-Web 省略空 `repeated` 与 camelCase/snake_case 字段）。
 */
export function normalizeSlashCommands(raw: unknown): SlashCommandInfo__Output[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: SlashCommandInfo__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    result.push({
      name: String(item.name ?? ''),
      description: String(item.description ?? ''),
      usage: String(item.usage ?? ''),
      available: Boolean(item.available),
      unavailableReason: String(item.unavailableReason ?? item.unavailable_reason ?? ''),
      source: String(item.source ?? ''),
    });
  }
  return result;
}

/**
 * 判断一条会话摘要是否为派生子会话（`parentSessionId` 非空或 `subsessionDepth > 0`）。
 */
export function isSubSessionSummary(
  session: Pick<SessionSummary__Output, 'parentSessionId' | 'subsessionDepth'> | null | undefined,
): boolean {
  if (!session) return false;
  return Boolean(session.parentSessionId?.trim()) || (session.subsessionDepth ?? 0) > 0;
}

/**
 * 解析会话当前生效的控制权归属状态（兼容尚未返回 `controlMode` 的旧版 Daemon）。
 */
export function resolveEffectiveSessionControlMode(
  session:
    | Pick<SessionSummary__Output, 'controlMode' | 'parentSessionId' | 'subsessionDepth'>
    | null
    | undefined,
): SessionSummary__Output['controlMode'] {
  if (!session) return 'SESSION_CONTROL_MODE_USER_STANDARD';
  if (
    session.controlMode === 'SESSION_CONTROL_MODE_USER_STANDARD' ||
    session.controlMode === 'SESSION_CONTROL_MODE_AI_MANAGED' ||
    session.controlMode === 'SESSION_CONTROL_MODE_USER_TAKEN_OVER'
  ) {
    return session.controlMode;
  }
  return isSubSessionSummary(session)
    ? 'SESSION_CONTROL_MODE_AI_MANAGED'
    : 'SESSION_CONTROL_MODE_USER_STANDARD';
}

/**
 * 判断一条 `SubSession` 是否处于活跃态（`running` 或 `waiting_approval`，或回退流式运行态）。
 */
export function isSubSessionActive(
  session: Pick<SessionSummary__Output, 'subsessionState' | 'turnStatus'> | null | undefined,
): boolean {
  if (!session) return false;
  const state = (session.subsessionState || '').trim().toLowerCase();
  if (state === 'running' || state === 'waiting_approval') {
    return true;
  }
  if (state === 'completed' || state === 'failed' || state === 'cancelled') {
    return false;
  }
  return session.turnStatus === 'TURN_STATUS_RUNNING';
}

const BOOTSTRAP_STEP_STATUS_MAP: Record<string, BootstrapStepStatus__Output> = {
  '0': 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED',
  '1': 'BOOTSTRAP_STEP_STATUS_RUNNING',
  '2': 'BOOTSTRAP_STEP_STATUS_COMPLETED',
  '3': 'BOOTSTRAP_STEP_STATUS_SKIPPED',
  '4': 'BOOTSTRAP_STEP_STATUS_FAILED',
  BOOTSTRAP_STEP_STATUS_UNSPECIFIED: 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED',
  BOOTSTRAP_STEP_STATUS_RUNNING: 'BOOTSTRAP_STEP_STATUS_RUNNING',
  BOOTSTRAP_STEP_STATUS_COMPLETED: 'BOOTSTRAP_STEP_STATUS_COMPLETED',
  BOOTSTRAP_STEP_STATUS_SKIPPED: 'BOOTSTRAP_STEP_STATUS_SKIPPED',
  BOOTSTRAP_STEP_STATUS_FAILED: 'BOOTSTRAP_STEP_STATUS_FAILED',
};

/**
 * 归一化一条 `CreateSessionStreamFrame`（兼容 gRPC-JS 与 Connect-Web Proto3 JSON 枚举/camelCase/snake_case 差异）。
 */
export function normalizeCreateSessionStreamFrame(
  raw: CreateSessionStreamFrame | CreateSessionStreamFrame__Output | Record<string, unknown> | null | undefined,
): CreateSessionStreamFrame__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawStep = (rec.step ?? null) as Record<string, unknown> | null;
  const rawAuth = (rec.authRequired ?? rec.auth_required ?? null) as Record<string, unknown> | null;
  const rawReady = (rec.ready ?? null) as Record<string, unknown> | null;

  if (rawStep && typeof rawStep === 'object') {
    const rawStatus = String(rawStep.status ?? 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED');
    return {
      event: 'step',
      step: {
        phase: String(rawStep.phase ?? ''),
        status: BOOTSTRAP_STEP_STATUS_MAP[rawStatus] ?? 'BOOTSTRAP_STEP_STATUS_UNSPECIFIED',
        target: String(rawStep.target ?? ''),
        detail: String(rawStep.detail ?? ''),
        durationMs: String(rawStep.durationMs ?? rawStep.duration_ms ?? '0'),
        errorMessage: String(rawStep.errorMessage ?? rawStep.error_message ?? ''),
        errorReason: String(rawStep.errorReason ?? rawStep.error_reason ?? ''),
        errorMetadata:
          rawStep.errorMetadata && typeof rawStep.errorMetadata === 'object'
            ? ({ ...(rawStep.errorMetadata as Record<string, string>) })
            : rawStep.error_metadata && typeof rawStep.error_metadata === 'object'
              ? ({ ...(rawStep.error_metadata as Record<string, string>) })
              : {},
      },
      authRequired: null,
      ready: null,
    };
  }

  if (rawAuth && typeof rawAuth === 'object') {
    const rawMethods = rawAuth.authMethods ?? rawAuth.auth_methods;
    return {
      event: 'authRequired',
      step: null,
      authRequired: {
        providerId: String(rawAuth.providerId ?? rawAuth.provider_id ?? ''),
        providerName: String(rawAuth.providerName ?? rawAuth.provider_name ?? ''),
        accountId: String(rawAuth.accountId ?? rawAuth.account_id ?? ''),
        accountLabel: String(rawAuth.accountLabel ?? rawAuth.account_label ?? ''),
        reason: String(rawAuth.reason ?? ''),
        authUrl: String(rawAuth.authUrl ?? rawAuth.auth_url ?? ''),
        failedPhase: String(rawAuth.failedPhase ?? rawAuth.failed_phase ?? ''),
        authMethods: Array.isArray(rawMethods)
          ? rawMethods
              .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
              .map((m) => ({
                id: String(m.id ?? ''),
                name: String(m.name ?? ''),
                description: String(m.description ?? ''),
                type: String(m.type ?? ''),
              }))
          : [],
      },
      ready: null,
    };
  }

  if (rawReady && typeof rawReady === 'object') {
    const session = normalizeSessionSummary(
      (rawReady.session ?? {}) as Partial<SessionSummary>,
    );
    return {
      event: 'ready',
      step: null,
      authRequired: null,
      ready: { session },
    };
  }

  return {
    step: null,
    authRequired: null,
    ready: null,
  };
}

// ==============================
// 跨渠道对话接续协议归一化辅助（design/0050 + incidents/0004）
// ==============================

const CONTINUATION_MODE_MAP: Record<string, ContinuationMode__Output> = {
  '0': 'CONTINUATION_MODE_UNSPECIFIED',
  '1': 'CONTINUATION_MODE_FULL_TRANSCRIPT',
  '2': 'CONTINUATION_MODE_SUMMARY',
  CONTINUATION_MODE_UNSPECIFIED: 'CONTINUATION_MODE_UNSPECIFIED',
  CONTINUATION_MODE_FULL_TRANSCRIPT: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
  CONTINUATION_MODE_SUMMARY: 'CONTINUATION_MODE_SUMMARY',
};

const CONTINUATION_REASON_MAP: Record<string, ContinuationReason__Output> = {
  '0': 'CONTINUATION_REASON_UNSPECIFIED',
  '1': 'CONTINUATION_REASON_CROSS_PROVIDER',
  '2': 'CONTINUATION_REASON_RECIPIENT_CHANGED',
  '3': 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED',
  CONTINUATION_REASON_UNSPECIFIED: 'CONTINUATION_REASON_UNSPECIFIED',
  CONTINUATION_REASON_CROSS_PROVIDER: 'CONTINUATION_REASON_CROSS_PROVIDER',
  CONTINUATION_REASON_RECIPIENT_CHANGED: 'CONTINUATION_REASON_RECIPIENT_CHANGED',
  CONTINUATION_REASON_CONTEXT_RESET_REQUIRED: 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED',
};

const CONTINUATION_PHASE_MAP: Record<string, ContinuationPhase__Output> = {
  '0': 'CONTINUATION_PHASE_UNSPECIFIED',
  '1': 'CONTINUATION_PHASE_PREPARING',
  '2': 'CONTINUATION_PHASE_OPENING_TARGET',
  '3': 'CONTINUATION_PHASE_DISPATCHING',
  '4': 'CONTINUATION_PHASE_COMMITTED',
  '5': 'CONTINUATION_PHASE_FAILED',
  '6': 'CONTINUATION_PHASE_CANCELLED',
  '7': 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
  CONTINUATION_PHASE_UNSPECIFIED: 'CONTINUATION_PHASE_UNSPECIFIED',
  CONTINUATION_PHASE_PREPARING: 'CONTINUATION_PHASE_PREPARING',
  CONTINUATION_PHASE_OPENING_TARGET: 'CONTINUATION_PHASE_OPENING_TARGET',
  CONTINUATION_PHASE_DISPATCHING: 'CONTINUATION_PHASE_DISPATCHING',
  CONTINUATION_PHASE_COMMITTED: 'CONTINUATION_PHASE_COMMITTED',
  CONTINUATION_PHASE_FAILED: 'CONTINUATION_PHASE_FAILED',
  CONTINUATION_PHASE_CANCELLED: 'CONTINUATION_PHASE_CANCELLED',
  CONTINUATION_PHASE_RECONCILE_REQUIRED: 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
};

const CONTINUATION_ERROR_CODE_MAP: Record<string, ContinuationErrorCode__Output> = {
  '0': 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
  '1': 'CONTINUATION_ERROR_CODE_SESSION_BUSY',
  '2': 'CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY',
  '3': 'CONTINUATION_ERROR_CODE_CONTROL_MODE_BLOCKED',
  '4': 'CONTINUATION_ERROR_CODE_UNSUPPORTED_DRIVER',
  '5': 'CONTINUATION_ERROR_CODE_AUTH_REQUIRED',
  '6': 'CONTINUATION_ERROR_CODE_MODEL_UNAVAILABLE',
  '7': 'CONTINUATION_ERROR_CODE_BUDGET_EXCEEDED',
  '8': 'CONTINUATION_ERROR_CODE_HISTORY_DRIFT',
  '9': 'CONTINUATION_ERROR_CODE_PREVIEW_EXPIRED',
  '10': 'CONTINUATION_ERROR_CODE_SUMMARY_UNCONFIGURED',
  '11': 'CONTINUATION_ERROR_CODE_SUMMARY_DRIFT',
  '12': 'CONTINUATION_ERROR_CODE_SUMMARY_FAILED',
  '13': 'CONTINUATION_ERROR_CODE_RECONCILE_PENDING',
  '14': 'CONTINUATION_ERROR_CODE_IDEMPOTENCY_CONFLICT',
  CONTINUATION_ERROR_CODE_UNSPECIFIED: 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
  CONTINUATION_ERROR_CODE_SESSION_BUSY: 'CONTINUATION_ERROR_CODE_SESSION_BUSY',
  CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY: 'CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY',
  CONTINUATION_ERROR_CODE_CONTROL_MODE_BLOCKED: 'CONTINUATION_ERROR_CODE_CONTROL_MODE_BLOCKED',
  CONTINUATION_ERROR_CODE_UNSUPPORTED_DRIVER: 'CONTINUATION_ERROR_CODE_UNSUPPORTED_DRIVER',
  CONTINUATION_ERROR_CODE_AUTH_REQUIRED: 'CONTINUATION_ERROR_CODE_AUTH_REQUIRED',
  CONTINUATION_ERROR_CODE_MODEL_UNAVAILABLE: 'CONTINUATION_ERROR_CODE_MODEL_UNAVAILABLE',
  CONTINUATION_ERROR_CODE_BUDGET_EXCEEDED: 'CONTINUATION_ERROR_CODE_BUDGET_EXCEEDED',
  CONTINUATION_ERROR_CODE_HISTORY_DRIFT: 'CONTINUATION_ERROR_CODE_HISTORY_DRIFT',
  CONTINUATION_ERROR_CODE_PREVIEW_EXPIRED: 'CONTINUATION_ERROR_CODE_PREVIEW_EXPIRED',
  CONTINUATION_ERROR_CODE_SUMMARY_UNCONFIGURED: 'CONTINUATION_ERROR_CODE_SUMMARY_UNCONFIGURED',
  CONTINUATION_ERROR_CODE_SUMMARY_DRIFT: 'CONTINUATION_ERROR_CODE_SUMMARY_DRIFT',
  CONTINUATION_ERROR_CODE_SUMMARY_FAILED: 'CONTINUATION_ERROR_CODE_SUMMARY_FAILED',
  CONTINUATION_ERROR_CODE_RECONCILE_PENDING: 'CONTINUATION_ERROR_CODE_RECONCILE_PENDING',
  CONTINUATION_ERROR_CODE_IDEMPOTENCY_CONFLICT: 'CONTINUATION_ERROR_CODE_IDEMPOTENCY_CONFLICT',
};

/** 归一化跨渠道接续模式枚举为标准 `ContinuationMode__Output`（`design/0050`）。 */
export function normalizeContinuationMode(raw: unknown): ContinuationMode__Output {
  const key = String(raw ?? 'CONTINUATION_MODE_UNSPECIFIED').trim();
  return CONTINUATION_MODE_MAP[key] ?? 'CONTINUATION_MODE_UNSPECIFIED';
}

/** 归一化跨渠道接续原因枚举为标准 `ContinuationReason__Output`（`design/0050`）。 */
export function normalizeContinuationReason(raw: unknown): ContinuationReason__Output {
  const key = String(raw ?? 'CONTINUATION_REASON_UNSPECIFIED').trim();
  return CONTINUATION_REASON_MAP[key] ?? 'CONTINUATION_REASON_UNSPECIFIED';
}

/** 归一化跨渠道接续阶段枚举为标准 `ContinuationPhase__Output`（`design/0050`）。 */
export function normalizeContinuationPhase(raw: unknown): ContinuationPhase__Output {
  const key = String(raw ?? 'CONTINUATION_PHASE_UNSPECIFIED').trim();
  return CONTINUATION_PHASE_MAP[key] ?? 'CONTINUATION_PHASE_UNSPECIFIED';
}

/** 归一化跨渠道接续错误码枚举为标准 `ContinuationErrorCode__Output`（`design/0050`）。 */
export function normalizeContinuationErrorCode(raw: unknown): ContinuationErrorCode__Output {
  const key = String(raw ?? 'CONTINUATION_ERROR_CODE_UNSPECIFIED').trim();
  return CONTINUATION_ERROR_CODE_MAP[key] ?? 'CONTINUATION_ERROR_CODE_UNSPECIFIED';
}

const QUICK_SHELL_CONTINUATION_STATE_BY_NUM: readonly QuickShellContinuationState__Output[] = [
  'QUICK_SHELL_CONTINUATION_STATE_UNSPECIFIED',
  'QUICK_SHELL_CONTINUATION_STATE_NONE',
  'QUICK_SHELL_CONTINUATION_STATE_PENDING_EXIT',
  'QUICK_SHELL_CONTINUATION_STATE_QUEUED',
  'QUICK_SHELL_CONTINUATION_STATE_CONTINUED',
  'QUICK_SHELL_CONTINUATION_STATE_CANCELLED',
];

/** 归一化 `QuickShellContinuationState` 枚举（兼容 Electron 字符串枚举与 Connect-Web 数字枚举）。 */
export function normalizeQuickShellContinuationState(
  raw: unknown,
): QuickShellContinuationState__Output {
  if (
    typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= 0 &&
    raw < QUICK_SHELL_CONTINUATION_STATE_BY_NUM.length
  ) {
    return QUICK_SHELL_CONTINUATION_STATE_BY_NUM[raw] ?? 'QUICK_SHELL_CONTINUATION_STATE_UNSPECIFIED';
  }
  if (
    typeof raw === 'string' &&
    QUICK_SHELL_CONTINUATION_STATE_BY_NUM.includes(raw as QuickShellContinuationState__Output)
  ) {
    return raw as QuickShellContinuationState__Output;
  }
  return 'QUICK_SHELL_CONTINUATION_STATE_UNSPECIFIED';
}

/**
 * 归一化单条 `QuickShellContentBlock__Output`（显式补齐 Connect-Web ProtoJSON 省略的零值字段
 * 如 `exitCode: 0`、`durationMs: '0'`、`totalBytes: '0'` 及数字枚举，`design/0104`）。
 */
export function normalizeQuickShellContentBlock(
  raw: unknown,
): QuickShellContentBlock__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawExit = rec.exitCode ?? rec.exit_code;
  const exitCode =
    typeof rawExit === 'number' && Number.isFinite(rawExit)
      ? Math.trunc(rawExit)
      : Number.isFinite(Number(rawExit))
        ? Math.trunc(Number(rawExit))
        : 0;
  return {
    taskId: String(rec.taskId ?? rec.task_id ?? ''),
    command: String(rec.command ?? ''),
    workingDir: String(rec.workingDir ?? rec.working_dir ?? ''),
    shellHint: String(rec.shellHint ?? rec.shell_hint ?? ''),
    source: normalizeQuickShellSource(rec.source),
    status: normalizeTaskStatus(rec.status),
    exitCode,
    hasExitCode: Boolean(rec.hasExitCode ?? rec.has_exit_code),
    durationMs: String(rec.durationMs ?? rec.duration_ms ?? '0'),
    outputPreview: String(rec.outputPreview ?? rec.output_preview ?? ''),
    outputTruncated: Boolean(rec.outputTruncated ?? rec.output_truncated),
    totalLines: Number(rec.totalLines ?? rec.total_lines ?? 0) || 0,
    totalBytes: String(rec.totalBytes ?? rec.total_bytes ?? '0'),
    rawLogRolled: Boolean(rec.rawLogRolled ?? rec.raw_log_rolled),
    binaryOmitted: Boolean(rec.binaryOmitted ?? rec.binary_omitted),
    transcriptAvailable: Boolean(rec.transcriptAvailable ?? rec.transcript_available),
    detectedLocalUrl: String(rec.detectedLocalUrl ?? rec.detected_local_url ?? ''),
    detachedToBackground: Boolean(rec.detachedToBackground ?? rec.detached_to_background),
    continuationState: normalizeQuickShellContinuationState(
      rec.continuationState ?? rec.continuation_state,
    ),
    continuationTurnId: String(rec.continuationTurnId ?? rec.continuation_turn_id ?? ''),
    userNote: String(rec.userNote ?? rec.user_note ?? ''),
  };
}

/** 归一化 `QuickShellUpdatedEvent__Output` 实时帧载荷（兼容 camelCase 与 snake_case）。 */
export function normalizeQuickShellUpdatedEvent(raw: unknown): QuickShellUpdatedEvent__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawBlock = rec.block;
  return {
    messageId: String(rec.messageId ?? rec.message_id ?? ''),
    block:
      rawBlock && typeof rawBlock === 'object' ? normalizeQuickShellContentBlock(rawBlock) : null,
  };
}

/** 归一化单条 `StoredMessage`（补齐 `blocks ?? []` 与段归属字段，防 Connect-Web 缺省值）。 */
export function normalizeStoredMessage(
  raw: Partial<StoredMessage> | Partial<StoredMessage__Output> | Record<string, unknown> | null | undefined,
): StoredMessage__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    messageId: String(rec.messageId ?? rec.message_id ?? ''),
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    role: (rec.role ?? 'MESSAGE_ROLE_UNSPECIFIED') as MessageRole__Output,
    blocks: Array.isArray(rec.blocks)
      ? (rec.blocks as Array<Record<string, unknown>>).map((blk) => {
          if (!blk || typeof blk !== 'object') {
            return blk as unknown as StoredMessage__Output['blocks'][number];
          }
          const tu = (blk.toolUse ?? blk.tool_use) as Record<string, unknown> | null | undefined;
          const tr = (blk.toolResult ?? blk.tool_result) as Record<string, unknown> | null | undefined;
          const qs = (blk.quickShell ?? blk.quick_shell) as Record<string, unknown> | null | undefined;
          if (tu && typeof tu === 'object') {
            return {
              ...blk,
              block: blk.block ?? 'toolUse',
              toolUse: {
                toolCallId: String(tu.toolCallId ?? tu.tool_call_id ?? ''),
                toolName: String(tu.toolName ?? tu.tool_name ?? ''),
                inputJson: String(tu.inputJson ?? tu.input_json ?? ''),
                toolMeta: normalizeToolInvocationMeta(tu.toolMeta ?? tu.tool_meta) ?? null,
              },
            } as unknown as StoredMessage__Output['blocks'][number];
          }
          if (tr && typeof tr === 'object') {
            return {
              ...blk,
              block: blk.block ?? 'toolResult',
              toolResult: {
                toolCallId: String(tr.toolCallId ?? tr.tool_call_id ?? ''),
                toolName: String(tr.toolName ?? tr.tool_name ?? ''),
                output: String(tr.output ?? tr.content ?? ''),
                isError: Boolean(tr.isError ?? tr.is_error),
                toolMeta: normalizeToolInvocationMeta(tr.toolMeta ?? tr.tool_meta) ?? null,
              },
            } as unknown as StoredMessage__Output['blocks'][number];
          }
          if (qs && typeof qs === 'object') {
            return {
              ...blk,
              block: blk.block ?? 'quickShell',
              quickShell: normalizeQuickShellContentBlock(qs),
            } as unknown as StoredMessage__Output['blocks'][number];
          }
          if (blk.text && typeof blk.text === 'object') {
            const tb = blk.text as Record<string, unknown>;
            return {
              ...blk,
              block: blk.block ?? 'text',
              text: { text: String(tb.text ?? '') },
            } as unknown as StoredMessage__Output['blocks'][number];
          }
          if (blk.thinking && typeof blk.thinking === 'object') {
            const th = blk.thinking as Record<string, unknown>;
            return {
              ...blk,
              block: blk.block ?? 'thinking',
              thinking: { thinking: String(th.thinking ?? '') },
            } as unknown as StoredMessage__Output['blocks'][number];
          }
          if (blk.attachment && typeof blk.attachment === 'object') {
            return {
              ...blk,
              block: blk.block ?? 'attachment',
            } as unknown as StoredMessage__Output['blocks'][number];
          }
          return blk as unknown as StoredMessage__Output['blocks'][number];
        })
      : [],
    seq: String(rec.seq ?? '0'),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    requestedModel: (rec.requestedModel ?? rec.requested_model ?? null) as StoredMessage__Output['requestedModel'],
    segmentId: String(rec.segmentId ?? rec.segment_id ?? '0'),
    segmentProviderId: String(rec.segmentProviderId ?? rec.segment_provider_id ?? ''),
    segmentAccountId: String(rec.segmentAccountId ?? rec.segment_account_id ?? ''),
    segmentHarnessKind: (rec.segmentHarnessKind ??
      rec.segment_harness_kind ??
      'HARNESS_KIND_UNSPECIFIED') as HarnessKind__Output,
  };
}

/** 归一化接续接收方脱敏披露对象。 */
export function normalizeContinuationRecipient(raw: unknown): ContinuationRecipient__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    displayLabel: String(rec.displayLabel ?? rec.display_label ?? ''),
    providerLabel: String(rec.providerLabel ?? rec.provider_label ?? ''),
    accountAlias: String(rec.accountAlias ?? rec.account_alias ?? ''),
    recipientFingerprint: String(rec.recipientFingerprint ?? rec.recipient_fingerprint ?? ''),
  };
}

/** 归一化目标模型上下文窗口预算评估对象。 */
export function normalizeContinuationBudget(raw: unknown): ContinuationBudget__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    known: Boolean(rec.known),
    contextWindowTokens: String(rec.contextWindowTokens ?? rec.context_window_tokens ?? '0'),
    availableInputTokens: String(rec.availableInputTokens ?? rec.available_input_tokens ?? '0'),
    estimatedFullTokens: String(rec.estimatedFullTokens ?? rec.estimated_full_tokens ?? '0'),
    estimatedDraftTokens: String(rec.estimatedDraftTokens ?? rec.estimated_draft_tokens ?? '0'),
    fitsFullTranscript: Boolean(rec.fitsFullTranscript ?? rec.fits_full_transcript),
    overflowTokens: String(rec.overflowTokens ?? rec.overflow_tokens ?? '0'),
  };
}

/** 归一化净化脱敏排除统计。 */
export function normalizeContinuationExclusionSummary(
  raw: unknown,
): ContinuationExclusionSummary__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    hiddenThinkingCount: Number(rec.hiddenThinkingCount ?? rec.hidden_thinking_count ?? 0) || 0,
    rolledBackMessageCount:
      Number(rec.rolledBackMessageCount ?? rec.rolled_back_message_count ?? 0) || 0,
    omittedAttachmentCount:
      Number(rec.omittedAttachmentCount ?? rec.omitted_attachment_count ?? 0) || 0,
    redactedSecretCount: Number(rec.redactedSecretCount ?? rec.redacted_secret_count ?? 0) || 0,
    strippedSystemCount: Number(rec.strippedSystemCount ?? rec.stripped_system_count ?? 0) || 0,
  };
}

/** 归一化单条可勾选历史附件候选项。 */
export function normalizeContinuationAttachmentCandidate(
  raw: unknown,
): ContinuationAttachmentCandidate__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    attachmentKey: String(rec.attachmentKey ?? rec.attachment_key ?? ''),
    messageId: String(rec.messageId ?? rec.message_id ?? ''),
    turnNumber: Number(rec.turnNumber ?? rec.turn_number ?? 0) || 0,
    name: String(rec.name ?? ''),
    mimeType: String(rec.mimeType ?? rec.mime_type ?? ''),
    kind: (rec.kind ?? 'ATTACHMENT_KIND_UNSPECIFIED') as AttachmentKind__Output,
    sizeBytes: String(rec.sizeBytes ?? rec.size_bytes ?? '0'),
    availableLocally: Boolean(rec.availableLocally ?? rec.available_locally),
    supportedByTarget: Boolean(rec.supportedByTarget ?? rec.supported_by_target),
    unavailableReason: String(rec.unavailableReason ?? rec.unavailable_reason ?? ''),
  };
}

/** 归一化单条净化预览记录（补齐 `toolSummaries ?? []` 与 `omittedAttachments ?? []`）。 */
export function normalizeContinuationPreviewRecord(
  raw: unknown,
): ContinuationPreviewRecord__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawTools = rec.toolSummaries ?? rec.tool_summaries;
  const rawOmitted = rec.omittedAttachments ?? rec.omitted_attachments;
  return {
    turnNumber: Number(rec.turnNumber ?? rec.turn_number ?? 0) || 0,
    messageId: String(rec.messageId ?? rec.message_id ?? ''),
    role: (rec.role ?? 'MESSAGE_ROLE_UNSPECIFIED') as MessageRole__Output,
    authorLabel: String(rec.authorLabel ?? rec.author_label ?? ''),
    purifiedText: String(rec.purifiedText ?? rec.purified_text ?? ''),
    interrupted: Boolean(rec.interrupted),
    toolSummaries: Array.isArray(rawTools)
      ? rawTools.filter((item): item is string => typeof item === 'string')
      : [],
    omittedAttachments: Array.isArray(rawOmitted)
      ? rawOmitted.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

/** 归一化单条协议级 `ContinuationMarker__Output`（兼容 camelCase 与 snake_case）。 */
export function normalizeContinuationMarkerProto(raw: unknown): ContinuationMarker__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawIncluded = rec.includedAttachmentNames ?? rec.included_attachment_names;
  const rawOmitted = rec.omittedAttachmentNames ?? rec.omitted_attachment_names;
  return {
    operationId: String(rec.operationId ?? rec.operation_id ?? ''),
    firstTurnId: String(rec.firstTurnId ?? rec.first_turn_id ?? ''),
    markerSeq: String(rec.markerSeq ?? rec.marker_seq ?? '0'),
    sourceSegmentId: String(rec.sourceSegmentId ?? rec.source_segment_id ?? '0'),
    targetSegmentId: String(rec.targetSegmentId ?? rec.target_segment_id ?? '0'),
    reason: normalizeContinuationReason(rec.reason),
    mode: normalizeContinuationMode(rec.mode),
    sourceProviderId: String(rec.sourceProviderId ?? rec.source_provider_id ?? ''),
    sourceAccountId: String(rec.sourceAccountId ?? rec.source_account_id ?? ''),
    sourceAccountLabel: String(rec.sourceAccountLabel ?? rec.source_account_label ?? ''),
    sourceHarnessKind: (rec.sourceHarnessKind ??
      rec.source_harness_kind ??
      'HARNESS_KIND_UNSPECIFIED') as HarnessKind__Output,
    sourceModelProvider: String(rec.sourceModelProvider ?? rec.source_model_provider ?? ''),
    sourceModelId: String(rec.sourceModelId ?? rec.source_model_id ?? ''),
    targetProviderId: String(rec.targetProviderId ?? rec.target_provider_id ?? ''),
    targetAccountId: String(rec.targetAccountId ?? rec.target_account_id ?? ''),
    targetAccountLabel: String(rec.targetAccountLabel ?? rec.target_account_label ?? ''),
    targetHarnessKind: (rec.targetHarnessKind ??
      rec.target_harness_kind ??
      'HARNESS_KIND_UNSPECIFIED') as HarnessKind__Output,
    targetModelProvider: String(rec.targetModelProvider ?? rec.target_model_provider ?? ''),
    targetModelId: String(rec.targetModelId ?? rec.target_model_id ?? ''),
    targetRecipientLabel: String(rec.targetRecipientLabel ?? rec.target_recipient_label ?? ''),
    includedTurnCount: Number(rec.includedTurnCount ?? rec.included_turn_count ?? 0) || 0,
    throughTurnId: String(rec.throughTurnId ?? rec.through_turn_id ?? ''),
    firstSourceMessageId: String(rec.firstSourceMessageId ?? rec.first_source_message_id ?? ''),
    lastSourceMessageId: String(rec.lastSourceMessageId ?? rec.last_source_message_id ?? ''),
    includedAttachmentNames: Array.isArray(rawIncluded)
      ? rawIncluded.filter((item): item is string => typeof item === 'string')
      : [],
    omittedAttachmentNames: Array.isArray(rawOmitted)
      ? rawOmitted.filter((item): item is string => typeof item === 'string')
      : [],
    confirmedSummaryText: String(rec.confirmedSummaryText ?? rec.confirmed_summary_text ?? ''),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
  };
}

/** 归一化协议级 `ContinuationOperation__Output`。 */
export function normalizeContinuationOperationProto(
  raw: unknown,
): ContinuationOperation__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    operationId: String(rec.operationId ?? rec.operation_id ?? ''),
    sourceSegmentId: String(rec.sourceSegmentId ?? rec.source_segment_id ?? '0'),
    targetSegmentId: String(rec.targetSegmentId ?? rec.target_segment_id ?? '0'),
    mode: normalizeContinuationMode(rec.mode),
    phase: normalizeContinuationPhase(rec.phase),
    targetTurnId: String(rec.targetTurnId ?? rec.target_turn_id ?? ''),
    errorCode: normalizeContinuationErrorCode(rec.errorCode ?? rec.error_code),
    errorMessage: String(rec.errorMessage ?? rec.error_message ?? ''),
    marker:
      rec.marker && typeof rec.marker === 'object'
        ? normalizeContinuationMarkerProto(rec.marker)
        : null,
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
  };
}

/** 归一化 `PrepareContinuationResponse`（严守 Connect-Web 空数组与缺省布尔兜底）。 */
export function normalizePrepareContinuationResponse(
  raw: unknown,
): PrepareContinuationResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawAttachments = rec.historyAttachments ?? rec.history_attachments;
  return {
    previewId: String(rec.previewId ?? rec.preview_id ?? ''),
    expiresUnixMs: String(rec.expiresUnixMs ?? rec.expires_unix_ms ?? '0'),
    reason: normalizeContinuationReason(rec.reason),
    sourceSegmentId: String(rec.sourceSegmentId ?? rec.source_segment_id ?? '0'),
    historyVersion: String(rec.historyVersion ?? rec.history_version ?? ''),
    purifiedContentSha256: String(rec.purifiedContentSha256 ?? rec.purified_content_sha256 ?? ''),
    includedTurnCount: Number(rec.includedTurnCount ?? rec.included_turn_count ?? 0) || 0,
    cutoffTurnId: String(rec.cutoffTurnId ?? rec.cutoff_turn_id ?? ''),
    cutoffSeq: String(rec.cutoffSeq ?? rec.cutoff_seq ?? '0'),
    targetRecipient: normalizeContinuationRecipient(rec.targetRecipient ?? rec.target_recipient),
    targetBudget: normalizeContinuationBudget(rec.targetBudget ?? rec.target_budget),
    fullTranscriptAvailable: Boolean(rec.fullTranscriptAvailable ?? rec.full_transcript_available),
    fullTranscriptBlockedReason: String(
      rec.fullTranscriptBlockedReason ?? rec.full_transcript_blocked_reason ?? '',
    ),
    summaryAvailable: Boolean(rec.summaryAvailable ?? rec.summary_available),
    summaryBlockedReason: String(rec.summaryBlockedReason ?? rec.summary_blocked_reason ?? ''),
    summaryRecipient: normalizeContinuationRecipient(rec.summaryRecipient ?? rec.summary_recipient),
    summarySameAsTarget: Boolean(rec.summarySameAsTarget ?? rec.summary_same_as_target),
    exclusions: normalizeContinuationExclusionSummary(rec.exclusions),
    historyAttachments: Array.isArray(rawAttachments)
      ? rawAttachments.map(normalizeContinuationAttachmentCandidate)
      : [],
    emptyDraftSuggestion: String(rec.emptyDraftSuggestion ?? rec.empty_draft_suggestion ?? ''),
  };
}

/** 归一化 `ReadContinuationPreviewResponse`。 */
export function normalizeReadContinuationPreviewResponse(
  raw: unknown,
): ReadContinuationPreviewResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    records: Array.isArray(rec.records) ? rec.records.map(normalizeContinuationPreviewRecord) : [],
    nextCursor: String(rec.nextCursor ?? rec.next_cursor ?? ''),
    hasMore: Boolean(rec.hasMore ?? rec.has_more),
    exclusions: normalizeContinuationExclusionSummary(rec.exclusions),
  };
}

/** 归一化单帧 `ContinuationSummaryFrame`。 */
export function normalizeContinuationSummaryFrame(raw: unknown): ContinuationSummaryFrame__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    summaryRequestId: String(rec.summaryRequestId ?? rec.summary_request_id ?? ''),
    completedChunks: Number(rec.completedChunks ?? rec.completed_chunks ?? 0) || 0,
    totalChunks: Number(rec.totalChunks ?? rec.total_chunks ?? 0) || 0,
    stageLabel: String(rec.stageLabel ?? rec.stage_label ?? ''),
    textDelta: String(rec.textDelta ?? rec.text_delta ?? ''),
    done: Boolean(rec.done),
    finalSummaryText: String(rec.finalSummaryText ?? rec.final_summary_text ?? ''),
    estimatedSummaryTokens: String(
      rec.estimatedSummaryTokens ?? rec.estimated_summary_tokens ?? '0',
    ),
    fitsTargetBudget: Boolean(rec.fitsTargetBudget ?? rec.fits_target_budget),
    errorCode: normalizeContinuationErrorCode(rec.errorCode ?? rec.error_code),
    errorMessage: String(rec.errorMessage ?? rec.error_message ?? ''),
  };
}

/** 归一化 `CommitContinuationResponse`。 */
export function normalizeCommitContinuationResponse(
  raw: unknown,
): CommitContinuationResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    operation: normalizeContinuationOperationProto(rec.operation),
  };
}

/** 归一化 `GetContinuationResponse`。 */
export function normalizeGetContinuationResponse(raw: unknown): GetContinuationResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    operation: normalizeContinuationOperationProto(rec.operation),
  };
}

/** 归一化 `CancelContinuationResponse`。 */
export function normalizeCancelContinuationResponse(
  raw: unknown,
): CancelContinuationResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    phase: normalizeContinuationPhase(rec.phase),
    released: Boolean(rec.released),
  };
}

const TURN_STATUS_BY_NUM: readonly SessionRuntimeState__Output['turnStatus'][] = [
  'TURN_STATUS_UNSPECIFIED',
  'TURN_STATUS_RUNNING',
  'TURN_STATUS_COMPLETED',
  'TURN_STATUS_ABORTED',
  'TURN_STATUS_FAILED',
];

const HARNESS_RUNTIME_STATE_BY_NUM: readonly SessionRuntimeState__Output['harnessState'][] = [
  'HARNESS_RUNTIME_STATE_UNSPECIFIED',
  'HARNESS_RUNTIME_STATE_DORMANT',
  'HARNESS_RUNTIME_STATE_WAKING',
  'HARNESS_RUNTIME_STATE_ACTIVE',
  'HARNESS_RUNTIME_STATE_REOPENING',
];

function normalizeTurnStatusOutput(raw: unknown): SessionRuntimeState__Output['turnStatus'] {
  if (typeof raw === 'number') {
    return TURN_STATUS_BY_NUM[raw] ?? 'TURN_STATUS_UNSPECIFIED';
  }
  if (
    typeof raw === 'string' &&
    TURN_STATUS_BY_NUM.includes(raw as SessionRuntimeState__Output['turnStatus'])
  ) {
    return raw as SessionRuntimeState__Output['turnStatus'];
  }
  return 'TURN_STATUS_UNSPECIFIED';
}

function normalizeHarnessRuntimeStateOutput(
  raw: unknown,
): SessionRuntimeState__Output['harnessState'] {
  if (typeof raw === 'number') {
    return HARNESS_RUNTIME_STATE_BY_NUM[raw] ?? 'HARNESS_RUNTIME_STATE_UNSPECIFIED';
  }
  if (
    typeof raw === 'string' &&
    HARNESS_RUNTIME_STATE_BY_NUM.includes(raw as SessionRuntimeState__Output['harnessState'])
  ) {
    return raw as SessionRuntimeState__Output['harnessState'];
  }
  return 'HARNESS_RUNTIME_STATE_UNSPECIFIED';
}

const SESSION_FOREGROUND_PHASE_BY_NUM: readonly SessionForegroundPhase__Output[] = [
  'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
  'SESSION_FOREGROUND_PHASE_IDLE',
  'SESSION_FOREGROUND_PHASE_ACTIVE',
  'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
  'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
];

/**
 * 归一化协议级 `SessionForegroundPhase__Output`（兼容 gRPC 字符串枚举、Connect-Web 数字枚举与缺省回退）。
 */
export function normalizeSessionForegroundPhase(raw: unknown): SessionForegroundPhase__Output {
  if (typeof raw === 'number') {
    return SESSION_FOREGROUND_PHASE_BY_NUM[raw] ?? 'SESSION_FOREGROUND_PHASE_UNSPECIFIED';
  }
  if (
    typeof raw === 'string' &&
    SESSION_FOREGROUND_PHASE_BY_NUM.includes(raw as SessionForegroundPhase__Output)
  ) {
    return raw as SessionForegroundPhase__Output;
  }
  return 'SESSION_FOREGROUND_PHASE_UNSPECIFIED';
}

/**
 * 归一化协议级 `SessionAsyncWaitSummary__Output`（兼容 camelCase 与 snake_case）。
 */
export function normalizeSessionAsyncWaitSummary(
  raw: unknown,
): SessionAsyncWaitSummary__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const activeSubagentCount =
    Number(rec.activeSubagentCount ?? rec.active_subagent_count ?? 0) || 0;
  const activeScheduleCount =
    Number(rec.activeScheduleCount ?? rec.active_schedule_count ?? 0) || 0;
  const activeCommandCount =
    Number(rec.activeCommandCount ?? rec.active_command_count ?? 0) || 0;
  const primarySubagentId = String(rec.primarySubagentId ?? rec.primary_subagent_id ?? '');
  const primaryTaskId = String(rec.primaryTaskId ?? rec.primary_task_id ?? '');
  const primaryTitle = String(rec.primaryTitle ?? rec.primary_title ?? '');
  const waitingSinceUnixMs = String(rec.waitingSinceUnixMs ?? rec.waiting_since_unix_ms ?? '0');
  if (
    activeSubagentCount === 0 &&
    activeScheduleCount === 0 &&
    activeCommandCount === 0 &&
    !primarySubagentId &&
    !primaryTaskId &&
    !primaryTitle
  ) {
    return null;
  }
  return {
    activeSubagentCount,
    activeScheduleCount,
    activeCommandCount,
    primarySubagentId,
    primaryTaskId,
    primaryTitle,
    waitingSinceUnixMs,
  };
}

/**
 * 归一化协议级 `SessionRuntimeState__Output`（兼容 Electron gRPC 与 Connect-Web Proto3 JSON，
 * 显式补全 `turnEndArchivePending` / `turnEndArchiveAction` / `approvalExecutions` / `queue` /
 * `promptSuggestion` / `promptSuggestionTurnId` / `foregroundPhase` / `asyncWait` / `lastMainActivityUnixMs` 等字段）。
 */
export function normalizeSessionRuntimeState(raw: unknown): SessionRuntimeState__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawExecs = rec.approvalExecutions ?? rec.approval_executions;
  return {
    revision: String(rec.revision ?? '0'),
    activeTurnId: String(rec.activeTurnId ?? rec.active_turn_id ?? ''),
    turnStatus: normalizeTurnStatusOutput(rec.turnStatus ?? rec.turn_status),
    waitingForDecision: (rec.waitingForDecision ?? rec.waiting_for_decision) === true,
    waitingDecisionTurnId: String(
      rec.waitingDecisionTurnId ?? rec.waiting_decision_turn_id ?? '',
    ),
    harnessState: normalizeHarnessRuntimeStateOutput(rec.harnessState ?? rec.harness_state),
    modeSwitchPending: (rec.modeSwitchPending ?? rec.mode_switch_pending) === true,
    workspaceSyncPending: (rec.workspaceSyncPending ?? rec.workspace_sync_pending) === true,
    interruptPending: (rec.interruptPending ?? rec.interrupt_pending) === true,
    queue: normalizeDeliveryQueue(rec.queue),
    approvalExecutions: Array.isArray(rawExecs)
      ? rawExecs
          .map((item) => normalizeApprovalExecution(item))
          .filter((item): item is NonNullable<typeof item> => item !== null)
      : [],
    turnEndArchivePending: (rec.turnEndArchivePending ?? rec.turn_end_archive_pending) === true,
    turnEndArchiveAction: normalizeArchiveWorktreeAction(
      rec.turnEndArchiveAction ?? rec.turn_end_archive_action,
    ),
    promptSuggestion: String(rec.promptSuggestion ?? rec.prompt_suggestion ?? ''),
    promptSuggestionTurnId: String(
      rec.promptSuggestionTurnId ?? rec.prompt_suggestion_turn_id ?? '',
    ),
    foregroundPhase: normalizeSessionForegroundPhase(
      rec.foregroundPhase ?? rec.foreground_phase,
    ),
    asyncWait: normalizeSessionAsyncWaitSummary(rec.asyncWait ?? rec.async_wait),
    lastMainActivityUnixMs: String(
      rec.lastMainActivityUnixMs ?? rec.last_main_activity_unix_ms ?? '0',
    ),
  };
}

// ==============================
// 会话任务与步骤计划协议归一化（design/0075）
// ==============================

const PLAN_KIND_BY_NUM: readonly PlanKind__Output[] = [
  'PLAN_KIND_UNSPECIFIED',
  'PLAN_KIND_CHECKLIST',
  'PLAN_KIND_MARKDOWN',
];

const PLAN_ENTRY_STATUS_BY_NUM: readonly PlanEntryStatus__Output[] = [
  'PLAN_ENTRY_STATUS_UNSPECIFIED',
  'PLAN_ENTRY_STATUS_PENDING',
  'PLAN_ENTRY_STATUS_IN_PROGRESS',
  'PLAN_ENTRY_STATUS_COMPLETED',
  'PLAN_ENTRY_STATUS_SKIPPED',
  'PLAN_ENTRY_STATUS_FAILED',
];

/**
 * 归一化协议级 `PlanKind__Output` 枚举（兼容数字枚举与 Proto3 JSON 字符串枚举，`design/0075`）。
 *
 * @param raw - 原始 `kind` 枚举值
 * @returns 规范化的 {@link PlanKind__Output}；未知值回退为 `'PLAN_KIND_UNSPECIFIED'`
 */
export function normalizePlanKind(raw: unknown): PlanKind__Output {
  if (typeof raw === 'number') {
    return PLAN_KIND_BY_NUM[raw] ?? 'PLAN_KIND_UNSPECIFIED';
  }
  if (
    typeof raw === 'string' &&
    PLAN_KIND_BY_NUM.includes(raw as PlanKind__Output)
  ) {
    return raw as PlanKind__Output;
  }
  return 'PLAN_KIND_UNSPECIFIED';
}

/**
 * 归一化协议级 `PlanEntryStatus__Output` 5 态枚举（兼容数字枚举与 Proto3 JSON 字符串枚举，`design/0075`）。
 *
 * @param raw - 原始 `status` 枚举值
 * @returns 规范化的 {@link PlanEntryStatus__Output}；未知值回退为 `'PLAN_ENTRY_STATUS_UNSPECIFIED'`
 */
export function normalizePlanEntryStatus(raw: unknown): PlanEntryStatus__Output {
  if (typeof raw === 'number') {
    return PLAN_ENTRY_STATUS_BY_NUM[raw] ?? 'PLAN_ENTRY_STATUS_UNSPECIFIED';
  }
  if (
    typeof raw === 'string' &&
    PLAN_ENTRY_STATUS_BY_NUM.includes(raw as PlanEntryStatus__Output)
  ) {
    return raw as PlanEntryStatus__Output;
  }
  return 'PLAN_ENTRY_STATUS_UNSPECIFIED';
}

/**
 * 归一化单条计划步骤 `SessionPlanEntry__Output`（兼容 camelCase 与 snake_case 并补齐 `blockedBy ?? []`，`design/0075`）。
 *
 * @param raw - 原始计划步骤对象
 * @returns 规范化的 {@link SessionPlanEntry__Output}
 */
export function normalizeSessionPlanEntry(raw: unknown): SessionPlanEntry__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawBlockedBy = rec.blockedBy ?? rec.blocked_by;
  return {
    id: String(rec.id ?? ''),
    content: String(rec.content ?? ''),
    activeLabel: String(rec.activeLabel ?? rec.active_label ?? ''),
    description: String(rec.description ?? ''),
    status: normalizePlanEntryStatus(rec.status),
    priority: String(rec.priority ?? ''),
    blockedBy: Array.isArray(rawBlockedBy)
      ? rawBlockedBy
          .map((item) => String(item ?? '').trim())
          .filter((item) => item.length > 0)
      : [],
    owner: String(rec.owner ?? ''),
  };
}

/**
 * 归一化单份会话计划快照 `SessionPlanSnapshot__Output`（兼容 Electron gRPC 与 Connect-Web Proto3 JSON，`design/0075`）。
 *
 * @remarks
 * 兼容全部 camelCase 与 snake_case 线缆字段名（`plan_id` / `subagent_id` / `active_label` /
 * `blocked_by` / `markdown_content` / `file_path` / `turn_id` / `updated_unix_ms`），
 * 并对被 Proto3 JSON 省略的 `entries` 与 `blockedBy` 强制补齐空数组 `[]`。
 *
 * @param raw - 原始计划快照载荷
 * @returns 规范化的 {@link SessionPlanSnapshot__Output}；无效或空载荷返回 `null`
 */
export function normalizeSessionPlanSnapshot(raw: unknown): SessionPlanSnapshot__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawEntries = rec.entries;
  return {
    planId: String(rec.planId ?? rec.plan_id ?? ''),
    subagentId: String(rec.subagentId ?? rec.subagent_id ?? ''),
    kind: normalizePlanKind(rec.kind),
    title: String(rec.title ?? ''),
    explanation: String(rec.explanation ?? ''),
    entries: Array.isArray(rawEntries)
      ? rawEntries
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => normalizeSessionPlanEntry(item))
      : [],
    markdownContent: String(rec.markdownContent ?? rec.markdown_content ?? ''),
    filePath: String(rec.filePath ?? rec.file_path ?? ''),
    turnId: String(rec.turnId ?? rec.turn_id ?? ''),
    revision: String(rec.revision ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
  };
}

/**
 * 归一化会话计划快照列表（输入缺省或非数组时强制归为 `[]`，`design/0075`）。
 *
 * @param raw - 原始 `plans` 数组载荷
 * @returns 过滤无效项并完成字段归一化的 {@link SessionPlanSnapshot__Output} 数组
 */
export function normalizeSessionPlanSnapshots(raw: unknown): SessionPlanSnapshot__Output[] {
  if (!Array.isArray(raw)) return [];
  const out: SessionPlanSnapshot__Output[] = [];
  for (const item of raw) {
    const normalized = normalizeSessionPlanSnapshot(item);
    if (normalized) {
      out.push(normalized);
    }
  }
  return out;
}

/**
 * 归一化 `PlanUpdatedEvent__Output` 实时帧载荷（兼容 camelCase 与 snake_case，`design/0075`）。
 *
 * @param raw - 原始 `planUpdated` / `plan_updated` 载荷
 * @returns 规范化的 {@link PlanUpdatedEvent__Output}
 */
export function normalizePlanUpdatedEvent(raw: unknown): PlanUpdatedEvent__Output {
  if (!raw || typeof raw !== 'object') {
    return { plan: null, removed: false };
  }
  const rec = raw as Record<string, unknown>;
  return {
    plan: normalizeSessionPlanSnapshot(rec.plan),
    removed: rec.removed === true,
  };
}

// ==============================
// 上下文窗口与六大分类构成双运行时归一化（design/0095）
// ==============================

const CONTEXT_CATEGORY_BY_NUM: readonly ContextCategory__Output[] = [
  'CONTEXT_CATEGORY_UNSPECIFIED',
  'CONTEXT_CATEGORY_SYSTEM_INSTRUCTIONS',
  'CONTEXT_CATEGORY_SKILLS',
  'CONTEXT_CATEGORY_TOOLS_AND_MCP',
  'CONTEXT_CATEGORY_CONVERSATION',
  'CONTEXT_CATEGORY_TOOL_ACTIVITY',
  'CONTEXT_CATEGORY_HOST_AND_OTHER',
];

const CONTEXT_BREAKDOWN_MODE_BY_NUM: readonly ContextBreakdownMode__Output[] = [
  'CONTEXT_BREAKDOWN_MODE_UNSPECIFIED',
  'CONTEXT_BREAKDOWN_MODE_HYBRID_ANCHORED',
  'CONTEXT_BREAKDOWN_MODE_TRANSPARENT_CALIBRATED',
  'CONTEXT_BREAKDOWN_MODE_ESTIMATED_ONLY',
  'CONTEXT_BREAKDOWN_MODE_SCALED_TO_TOTAL',
];

const TOOL_SCHEMA_LOAD_MODE_BY_NUM: readonly ToolSchemaLoadMode__Output[] = [
  'TOOL_SCHEMA_LOAD_MODE_UNSPECIFIED',
  'TOOL_SCHEMA_LOAD_MODE_EAGER',
  'TOOL_SCHEMA_LOAD_MODE_LAZY',
];

function readContextUint64String(
  rec: Record<string, unknown>,
  camel: string,
  snake: string,
): string {
  const val = rec[camel] ?? rec[snake];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? String(Math.trunc(parsed)) : '0';
  }
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return String(Math.trunc(val));
  }
  if (typeof val === 'bigint' && val >= 0n) {
    return val.toString();
  }
  return '0';
}

function readContextUint32Number(
  rec: Record<string, unknown>,
  camel: string,
  snake: string,
): number {
  const val = rec[camel] ?? rec[snake];
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.floor(val));
  }
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }
  return 0;
}

function normalizeContextEnum<T extends string>(
  raw: unknown,
  byNum: readonly T[],
  fallback: T,
  prefix?: string,
): T {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < byNum.length) {
    return byNum[raw] ?? fallback;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (/^\d+$/.test(trimmed)) {
      const idx = Number.parseInt(trimmed, 10);
      return byNum[idx] ?? fallback;
    }
    const upper = trimmed.toUpperCase();
    if (byNum.includes(upper as T)) {
      return upper as T;
    }
    if (prefix) {
      const prefixed = `${prefix}${upper}` as T;
      if (byNum.includes(prefixed)) {
        return prefixed;
      }
    }
  }
  return fallback;
}

/**
 * 归一化协议级 `ContextCategory__Output`（兼容 Electron 字符串枚举、无前缀简写与 Connect-Web 数字枚举，`design/0095`）。
 */
export function normalizeContextCategory(raw: unknown): ContextCategory__Output {
  return normalizeContextEnum(
    raw,
    CONTEXT_CATEGORY_BY_NUM,
    'CONTEXT_CATEGORY_UNSPECIFIED',
    'CONTEXT_CATEGORY_',
  );
}

/**
 * 归一化协议级 `ContextBreakdownMode__Output`（兼容 Electron 字符串枚举、无前缀简写与 Connect-Web 数字枚举，`design/0095`）。
 */
export function normalizeContextBreakdownMode(raw: unknown): ContextBreakdownMode__Output {
  return normalizeContextEnum(
    raw,
    CONTEXT_BREAKDOWN_MODE_BY_NUM,
    'CONTEXT_BREAKDOWN_MODE_UNSPECIFIED',
    'CONTEXT_BREAKDOWN_MODE_',
  );
}

/**
 * 归一化协议级 `ToolSchemaLoadMode__Output`（兼容 Electron 字符串枚举、无前缀简写与 Connect-Web 数字枚举，`design/0095`）。
 */
export function normalizeToolSchemaLoadMode(raw: unknown): ToolSchemaLoadMode__Output {
  return normalizeContextEnum(
    raw,
    TOOL_SCHEMA_LOAD_MODE_BY_NUM,
    'TOOL_SCHEMA_LOAD_MODE_UNSPECIFIED',
    'TOOL_SCHEMA_LOAD_MODE_',
  );
}

/**
 * 归一化协议级会话 `UsageMetrics__Output`（兼容 camelCase 与 snake_case、`uint64` string/number，`design/0095`）。
 */
export function normalizeSessionUsageMetrics(raw: unknown): UsageMetrics__Output | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const rawCost = rec.costUsd ?? rec.cost_usd;
  const costUsd =
    typeof rawCost === 'number' && Number.isFinite(rawCost)
      ? rawCost
      : Number.isFinite(Number(rawCost))
        ? Number(rawCost)
        : 0;
  return {
    inputTokens: readContextUint64String(rec, 'inputTokens', 'input_tokens'),
    outputTokens: readContextUint64String(rec, 'outputTokens', 'output_tokens'),
    cacheReadTokens: readContextUint64String(rec, 'cacheReadTokens', 'cache_read_tokens'),
    cacheWriteTokens: readContextUint64String(rec, 'cacheWriteTokens', 'cache_write_tokens'),
    thoughtTokens: readContextUint64String(rec, 'thoughtTokens', 'thought_tokens'),
    costUsd,
  };
}

/**
 * 归一化单条上下文构成二级明细 `ContextBreakdownSubItem__Output`（`design/0095`）。
 */
export function normalizeContextBreakdownSubItem(raw: unknown): ContextBreakdownSubItem__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    key: String(rec.key ?? ''),
    label: String(rec.label ?? ''),
    kind: String(rec.kind ?? ''),
    tokens: readContextUint64String(rec, 'tokens', 'tokens'),
    itemCount: readContextUint32Number(rec, 'itemCount', 'item_count'),
    activeCount: readContextUint32Number(rec, 'activeCount', 'active_count'),
  };
}

/**
 * 归一化单条上下文一级分类构成 `ContextCategoryBreakdown__Output`（`design/0095`）。
 */
export function normalizeContextCategoryBreakdown(raw: unknown): ContextCategoryBreakdown__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawSubs = rec.subItems ?? rec.sub_items;
  return {
    category: normalizeContextCategory(rec.category),
    tokens: readContextUint64String(rec, 'tokens', 'tokens'),
    estimated: Boolean(rec.estimated),
    toolLoadMode: normalizeToolSchemaLoadMode(rec.toolLoadMode ?? rec.tool_load_mode),
    itemCount: readContextUint32Number(rec, 'itemCount', 'item_count'),
    activeCount: readContextUint32Number(rec, 'activeCount', 'active_count'),
    subItems: Array.isArray(rawSubs)
      ? rawSubs
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => normalizeContextBreakdownSubItem(item))
      : [],
  };
}

/**
 * 归一化协议级 `ContextCompositionBreakdown__Output`（兼容 Electron gRPC 与 Connect-Web Proto3 JSON，`design/0095`）。
 */
export function normalizeContextCompositionBreakdown(
  raw: unknown,
): ContextCompositionBreakdown__Output | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const rawCategories = rec.categories;
  const mode = normalizeContextBreakdownMode(rec.mode);
  const categories = Array.isArray(rawCategories)
    ? rawCategories
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => normalizeContextCategoryBreakdown(item))
    : [];
  const anchoredTotalTokens = readContextUint64String(
    rec,
    'anchoredTotalTokens',
    'anchored_total_tokens',
  );
  const rawEstimatedTokens = readContextUint64String(
    rec,
    'rawEstimatedTokens',
    'raw_estimated_tokens',
  );
  if (
    mode === 'CONTEXT_BREAKDOWN_MODE_UNSPECIFIED' &&
    categories.length === 0 &&
    anchoredTotalTokens === '0' &&
    rawEstimatedTokens === '0'
  ) {
    return null;
  }
  return {
    mode,
    anchoredTotalTokens,
    rawEstimatedTokens,
    categories,
  };
}

/**
 * 归一化协议级 `ContextWindowMetrics__Output`（兼容 Electron `@grpc/proto-loader` 与纯 Web SPA Connect-JSON，`design/0095`）。
 *
 * @param raw - 原始上下文窗口指标载荷（支持 camelCase / snake_case、字符串/数字枚举与 `uint64` string）
 * @returns 规范化的 {@link ContextWindowMetrics__Output}；输入为空或非对象时返回 `null`
 */
export function normalizeContextWindowMetrics(raw: unknown): ContextWindowMetrics__Output | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  return {
    usedTokens: readContextUint64String(rec, 'usedTokens', 'used_tokens'),
    maxTokens: readContextUint64String(rec, 'maxTokens', 'max_tokens'),
    inputTokens: readContextUint64String(rec, 'inputTokens', 'input_tokens'),
    outputTokens: readContextUint64String(rec, 'outputTokens', 'output_tokens'),
    thoughtTokens: readContextUint64String(rec, 'thoughtTokens', 'thought_tokens'),
    cacheReadTokens: readContextUint64String(rec, 'cacheReadTokens', 'cache_read_tokens'),
    cacheWriteTokens: readContextUint64String(rec, 'cacheWriteTokens', 'cache_write_tokens'),
    compacted: Boolean(rec.compacted),
    composition: normalizeContextCompositionBreakdown(rec.composition),
  };
}

/**
 * `[Renderer]` 纯 Web 适配器的核心守护进程服务（Node / Session / Background / Workspace / Config）RPC 封装模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部一元 RPC 辅助层（`@internal`），
 * 供 `WebConnectAdapter` 委托调用各核心 Protobuf 服务，确保适配器主类聚焦于
 * 状态管理与跨平台契约编排。对应设计见 `design/0001`、`design/0016`、`design/0030` 与 `design/0033`。
 */

import {
  DEFAULT_PROVIDER_PRESETS,
  PROJECT_LONG_RPC_TIMEOUT_MS,
  SESSION_RIGHT_SIDE_SCHEMA_VERSION,
  createUnimplementedResolveModelMetadataResponse,
  hasTempCloneMountSpec,
  normalizeCheckHarnessCatalogUpdatesResponse,
  archiveSettingsPatch,
  normalizeArchiveSnapshot,
  normalizeDiscoveredWorktreeItem,
  normalizeInspectTempCloneMountResult,
  normalizePreviewArchiveSessionResponse,
  normalizeProjectMount,
  normalizeSessionRuntimeState,
  toWireProjectMountSpec,
  type ArchiveRequest,
  type ArchiveResponse,
  type CreateDirectPairLinkResultDto,
  type DirectCredentialSummaryDto,
  type DirectEndpointHintDto,
  type DirectLinkKind,
  type TurnAttachmentInput,
  normalizeApprovalExecution,
  normalizeAutomationRunDetail,
  normalizeAutomationSchedule,
  normalizeBackgroundTaskSummary,
  normalizeBatchDeleteTagDefinitionsResult,
  normalizeBatchUpdateRepoTagsResult,
  normalizeBatchUpdateSessionTagsResult,
  normalizeCancelContinuationResponse,
  normalizeCommitContinuationResponse,
  normalizeConfigSummaryResponse,
  normalizeContinuationMarkerProto,
  normalizeContinuationOperationProto,
  normalizeCreateAutomationResult,
  normalizeCustomAcpProviderSummary,
  normalizeDeleteCustomAcpProviderResponse,
  normalizeDeleteModelProviderResponse,
  normalizeDeleteProviderAuthResponse,
  normalizeDetectedSystemProxySnapshot,
  normalizeDeliveryQueue,
  normalizeExternalSubagentSnapshots,
  normalizeFetchProviderModelsResponse,
  normalizeGetContinuationResponse,
  normalizeGetFileDiffContentsResponse,
  normalizeGetFileDiffResponse,
  normalizeGetGitCommitDetailResponse,
  normalizeGetSessionCommandResultResponse,
  normalizeHarnessCapabilities,
  normalizeHarnessConfigSummary,
  normalizeHarnessInfo,
  normalizeHarnessIsolationMode,
  normalizeImportSkillResponse,
  normalizeListAutomationRunsResult,
  normalizeListAutomationsResult,
  normalizeListGitCommitsResponse,
  normalizeLogoutHarnessResponse,
  normalizeMcpServerSummary,
  normalizeMergeTagDefinitionsResult,
  normalizeModelProviderSummary,
  normalizeNetworkProxySettingsSummary,
  normalizePendingApproval,
  normalizePrepareContinuationResponse,
  normalizePreviewAutomationScheduleResult,
  normalizeProviderPresetList,
  normalizeProviderUsageDetail,
  normalizeReadContinuationPreviewResponse,
  normalizeReadSkillContentResponse,
  normalizeRefreshProviderQuota,
  normalizeRegisteredRepo,
  normalizeResolveModelMetadataResponse,
  normalizeRotateAutomationWebhookSecretResult,
  normalizeRunAutomationResult,
  normalizeRuntimeMonitorSnapshot,
  normalizeScanLocalSkillsResponse,
  normalizeSendSessionCommandResponse,
  normalizeSessionForkPoint,
  normalizeSessionPlanSnapshots,
  normalizeSessionSummary,
  normalizeSessionTagDefinition,
  normalizeSetProviderAuthResponse,
  normalizeSkillInfo,
  normalizeSkillList,
  normalizeSlashCommands,
  normalizeStoredMessage,
  normalizeTaskTimelineEvent,
  normalizeTestNetworkProxyResponse,
  normalizeTestProviderConnectionResponse,
  normalizeTurnCheckpointSummary,
  normalizeUninstallHarnessResponse,
  normalizeUsageOverview,
  normalizeWarmupHarnessResponse,
  normalizeWorkspacePreset,
  toProtoAutomationScheduleInput,
  toProtoAutomationTimeRule,
  toProtoAutomationTriggerKind,
  toProtoGitCommitSortOrder,
  toProtoHarnessIsolationMode,
  toProtoUsageTimeRange,
  type AttachProjectMountInput,
  type AttachProjectMountResult,
  type AttachTempCloneMountInput,
  type AttachTempCloneMountOptions,
  type AttachTempCloneMountResult,
  type AttachmentContentBlock__Output,
  type AutomationRunDetailDto,
  type AutomationScheduleDto,
  type AutomationScheduleInputDto,
  type BackgroundTaskHistoryQuery,
  type BackgroundTaskSummary__Output,
  type BatchDeleteTagDefinitionsInput,
  type BatchDeleteTagDefinitionsResult,
  type BatchUpdateRepoTagsInput,
  type BatchUpdateRepoTagsResult,
  type BatchUpdateSessionTagsInput,
  type BatchUpdateSessionTagsResult,
  type CancelContinuationInput,
  type CancelContinuationResponse__Output,
  type CheckHarnessCatalogUpdatesInput,
  type CheckHarnessCatalogUpdatesResponse__Output,
  type CommitContinuationInput,
  type CommitContinuationResponse__Output,
  type ComposerDraftInput,
  type ComposerDraft__Output,
  type CommitWorkspaceChangesInput,
  type CommitWorkspaceChangesResponse__Output,
  type ControlBackgroundResponse__Output,
  type CreateAutomationResultDto,
  type CreateProjectInput,
  type CreateSessionInput,
  type CreateWorktreeInput,
  type CustomAcpProviderSummary__Output,
  type DeleteAutomationInputDto,
  type DeleteAutomationResultDto,
  type DeleteBackgroundTaskHistoryResponse__Output,
  type DeleteCustomAcpProviderInput,
  type DeleteCustomAcpProviderResponse__Output,
  type DeleteMcpServerInput,
  type DeleteMcpServerResult,
  type DeleteModelProviderInput,
  type DeleteModelProviderResponse__Output,
  type DeleteProjectInput,
  type InspectRegisteredRepoInput,
  type InspectRegisteredRepoResult,
  type DeleteProviderAuthInput,
  type DeleteProviderAuthResponse__Output,
  type DetectSystemProxyInput,
  type DetectSystemProxyResponseDto,
  type DeleteSessionResponse__Output,
  type DetachProjectMountInput,
  type DiscoverProjectWorktreesInput,
  type DiscoverProjectWorktreesResult,
  type DiscardWorkspaceFilesInput,
  type InspectTempCloneMountInput,
  type InspectTempCloneMountResult,
  type PromoteTempCloneMountInput,
  type PromoteTempCloneMountResult,
  type UpdateProjectMountOptionsInput,
  type UpdateProjectMountOptionsResult,
  type DiscardWorkspaceFilesResponse__Output,
  type ExportDiagnosticLogsRequest,
  type ExportDiagnosticLogsResponse__Output,
  type FetchProviderModelsInput,
  type FetchProviderModelsResponse__Output,
  type ForkSessionInput,
  type ForkSessionResponse__Output,
  type RedoSessionInput,
  type RedoSessionResponse__Output,
  type RollbackSessionInput,
  type RollbackSessionResponse__Output,
  type RunQuickShellInput,
  type RunQuickShellResponse__Output,
  type GetConfigSummaryResponse__Output,
  type GetContinuationInput,
  type GetContinuationResponse__Output,
  type GetDiagnosticsResponse__Output,
  type GetFileDiffContentsInput,
  type GetFileDiffContentsResponse__Output,
  type GetFileDiffInput,
  type GetFileDiffResponse__Output,
  type GetGitCommitDetailInput,
  type GetGitCommitDetailResponse__Output,
  type GetGitCommitFileDiffInput,
  type GetGitStatusResponse__Output,
  type GetIdentityResponse__Output,
  type GetProviderUsageDetailInput,
  type GetQuickShellTranscriptInput,
  type GetQuickShellTranscriptResponse__Output,
  type GetSessionCommandResultInput,
  type GetSessionCommandResultResponse__Output,
  type GetSessionSnapshotResponse__Output,
  type GetTurnCheckpointDetailInput,
  type GetTurnCheckpointDetailResponse__Output,
  type GetTurnCheckpointDiffInput,
  type GetTurnCheckpointDiffResponse__Output,
  type GetUsageOverviewInput,
  type HarnessCapabilities__Output,
  type HarnessConfigSummary__Output,
  type HarnessInfo__Output,
  type HarnessIsolationMode,
  type ImportSkillInput,
  type ImportSkillResult,
  type ListAutomationRunsInputDto,
  type ListAutomationRunsResultDto,
  type ListAutomationsInputDto,
  type ListAutomationsResultDto,
  type ListDirectoryInput,
  type ListDirectoryResponse__Output,
  type ListGitCommitsInput,
  type ListGitCommitsResponse__Output,
  type ListProjectsInput,
  type ListProjectsResult,
  type ListSessionForkPointsResponse__Output,
  type ListSessionMessagesResponse__Output,
  type ListSessionsInput,
  type ListSkillsInput,
  type ListTurnCheckpointsInput,
  type ListTurnCheckpointsResponse__Output,
  type LogoutHarnessInput,
  type LogoutHarnessResponse__Output,
  type McpServerSummaryDto,
  type MentionCandidate__Output,
  type ModelDefinitionInput,
  type ModelProviderSummary__Output,
  type NetworkProxySettingsPatchInput,
  type PendingApproval,
  type PendingApproval__Output,
  type PrepareContinuationInput,
  type PrepareContinuationResponse__Output,
  type PreviewAutomationScheduleInputDto,
  type PreviewAutomationScheduleResultDto,
  type ProjectMount__Output,
  type ProjectSummary__Output,
  type ProviderPreset__Output,
  type ProviderUsageDetailDto,
  type ProxyEndpointDto,
  type ReadContinuationPreviewInput,
  type ReadContinuationPreviewResponse__Output,
  type ReadExternalFileInput,
  type ReadExternalFileResult,
  type ReadSkillContentInput,
  type ReadSkillContentResponse__Output,
  type ReadWorkspaceFileInput,
  type ReadWorkspaceFileResult,
  type RefreshProviderQuotaInput,
  type RefreshProviderQuotaResult,
  type UsageOverviewDto,
  type WriteWorkspaceFileInput,
  type WriteWorkspaceFileResult,
  type RegisteredRepo__Output,
  type ApplyRepoNameInput,
  type AddWorkspaceToSessionInput,
  type AddWorkspaceToSessionResult,
  type DeleteWorkspacePresetInput,
  type SaveWorkspacePresetInput,
  type WorkspacePreset__Output,
  type RegisterRepoInput,
  type RegisterRepoResult,
  type RepoDescriptionSuggestion,
  type RepoNameSuggestion,
  type RemoveWorktreeInput,
  type ResolveModelMetadataInput,
  type ResolveModelMetadataResponse__Output,
  type RotateAutomationWebhookSecretInputDto,
  type RotateAutomationWebhookSecretResultDto,
  type RunAutomationInputDto,
  type RunAutomationResultDto,
  type RuntimeMonitorSnapshotDto,
  type ScanLocalSkillsInput,
  type ScanLocalSkillsResult,
  type SendSessionCommandInput,
  type SendSessionCommandResponse__Output,
  type SerializedBackgroundTaskHistory,
  type RefreshSessionRecapResponse__Output,
  type RegenerateSessionTitleResponse__Output,
  type SessionRecapState__Output,
  type SessionRecapStatus__Output,
  type SessionRightSideRecordDto,
  type SessionRightSideState__Output,
  type SessionSummary,
  type SessionSummary__Output,
  type SessionTagDefinition,
  type SessionTagDefinition__Output,
  type MergeTagDefinitionsInput,
  type MergeTagDefinitionsResult,
  type SessionTagSuggestion__Output,
  type SuggestSessionTagsResponse__Output,
  type SetMcpServerEnabledInput,
  type SetProviderAuthInput,
  type SetProviderAuthResponse__Output,
  type SkillInfo,
  type SkillInfo__Output,
  type SlashCommandInfo__Output,
  type StageWorkspaceFilesInput,
  type StageWorkspaceFilesResponse__Output,
  type SuggestCommitMessageInput,
  type SuggestCommitMessageResponse__Output,
  type SwitchMountWorktreeInput,
  type SwitchMountWorktreeResult,
  type TaskScope,
  type TestCapabilityModelInput,
  type TestCapabilityModelResponse__Output,
  type GetPlatformAICapabilityStatusResponse__Output,
  type PlatformAIActivityEntry__Output,
  type TestNetworkProxyInput,
  type TestNetworkProxyResponseDto,
  type TestProviderConnectionInput,
  type TestProviderConnectionResponse__Output,
  type TranslatedPathEntry__Output,
  type TranslateProjectPathsInput,
  type UninstallHarnessInput,
  type UninstallHarnessResponse__Output,
  type UpdateAutomationInputDto,
  type UpdateHarnessConfigInput,
  type UpdateRegisteredRepoInput,
  type UpdateSessionMetadataInput,
  type UpdateSessionSkillsInput,
  type UpdateSessionSkillsResult,
  type UpdateSettingsInput,
  type UpsertCustomAcpProviderInput,
  type UpsertMcpServerInput,
  type UpsertModelProviderInput,
  type UpsertSessionRightSideStateInput,
  type UpsertSessionRightSideStateResult,
  type UpsertTagDefinitionInput,
  type WarmupHarnessInput,
  type WarmupHarnessResponse__Output,
  type WatchWorkspaceDirsInput,
  type WatchWorkspaceDirsResponse__Output,
  type WorktreeInfo__Output,
} from '@shared/types/index';
import {
  getEndpointHostCacheKey,
  invokeConnectUnary,
  type ConnectEndpointConfig,
} from './rpc';
import {
  normalizeContextWindowMetrics,
  normalizeSessionServerFrame,
} from './streams';

// ==============================
// Connect-Web Proto3 JSON 归一化辅助（incidents/0004 防回归红线）
// ==============================

/**
 * 归一化单条 Connect-Web `SkillInfo`，显式补全被 Proto3 JSON 省略的布尔与字符串默认值。
 */
export function normalizeConnectSkillInfo(
  raw: Partial<SkillInfo> | Partial<SkillInfo__Output> | null | undefined,
): SkillInfo__Output {
  return normalizeSkillInfo(raw);
}

/**
 * 归一化 Connect-Web `repeated SkillInfo` 响应数组（省略时强制归为 `[]`）。
 */
export function normalizeConnectSkillList(
  rawList: ReadonlyArray<Partial<SkillInfo> | Partial<SkillInfo__Output>> | null | undefined,
): SkillInfo__Output[] {
  return normalizeSkillList(rawList);
}

/**
 * 归一化 Connect-Web `HarnessCapabilities`，确保 `supportsSkillIsolation` / `supportsMcpOverride` 等布尔字段显式齐备。
 */
export function normalizeConnectHarnessCapabilities(
  raw: Partial<HarnessCapabilities__Output> | null | undefined,
): HarnessCapabilities__Output | null {
  return normalizeHarnessCapabilities(raw);
}

/**
 * 归一化 Connect-Web `HarnessInfo`（含全部生态分组、安装态、认证态与 `authMethods ?? []`）。
 */
export function normalizeConnectHarnessInfo(
  raw: Partial<HarnessInfo__Output>,
): HarnessInfo__Output {
  return normalizeHarnessInfo(raw);
}

/**
 * 将前端 {@link HarnessIsolationMode} 编码为 Connect-Web ProtoJSON 枚举字符串。
 */
export function encodeHarnessIsolationModeToProto(
  mode?: HarnessIsolationMode | string | number | null,
): 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED' | 'HARNESS_ISOLATION_MODE_PASSTHROUGH' {
  return toProtoHarnessIsolationMode(mode);
}

/**
 * 将 Connect-Web ProtoJSON 枚举值解码为前端标准 {@link HarnessIsolationMode}（空值默认 `'verdor_managed'`）。
 */
export function decodeHarnessIsolationModeFromProto(
  raw?: string | number | null,
): HarnessIsolationMode {
  return normalizeHarnessIsolationMode(raw);
}

/**
 * 归一化 Connect-Web `HarnessConfigSummary`，保留后端返回的 `isolationMode`（含 `UNSPECIFIED`）并补齐 `options`。
 */
export function normalizeConnectHarnessConfigSummary(
  raw: Partial<HarnessConfigSummary__Output>,
): HarnessConfigSummary__Output {
  return normalizeHarnessConfigSummary(raw);
}

/**
 * 归一化 Connect-Web `GetConfigSummaryResponse`，补齐 Proto3 JSON 省略的空数组、映射与增量字段。
 */
export function normalizeConnectConfigSummary(
  raw: Partial<GetConfigSummaryResponse__Output>,
): GetConfigSummaryResponse__Output {
  const base = normalizeConfigSummaryResponse(raw);
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawProxy = rec.networkProxy ?? rec.network_proxy;
  return {
    ...base,
    networkProxy: rawProxy ? normalizeNetworkProxySettingsSummary(rawProxy) : null,
  };
}

/**
 * 归一化单条 Connect-Web `PendingApproval`，补齐被 Proto3 JSON 省略的 `syncProjectIds ?? []`、
 * `originSessionId` 与 `expandsParentScope`（严守 `incidents/0004` 红线）。
 */
export function normalizeConnectPendingApproval(
  raw: Partial<PendingApproval> | Partial<PendingApproval__Output> | null | undefined,
): PendingApproval__Output {
  return normalizePendingApproval(raw);
}

/**
 * 归一化单条 Connect-Web `SessionSummary`，补齐 `mountedRepos ?? []` 与单层 `SubSession` 谱系字段。
 */
export function normalizeConnectSessionSummary(
  raw: Partial<SessionSummary> | Partial<SessionSummary__Output> | null | undefined,
): SessionSummary__Output {
  return normalizeSessionSummary(raw);
}

function normalizeConnectSessionRecap(
  raw: unknown,
): GetSessionSnapshotResponse__Output['recap'] {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawNextActions = rec.nextActions ?? rec.next_actions;
  const rawTagChanges = rec.appliedTagChanges ?? rec.applied_tag_changes;
  return {
    throughTurnId: String(rec.throughTurnId ?? rec.through_turn_id ?? ''),
    throughSeq: String(rec.throughSeq ?? rec.through_seq ?? '0'),
    generatedUnixMs: String(rec.generatedUnixMs ?? rec.generated_unix_ms ?? '0'),
    partial: rec.partial === true,
    done: Array.isArray(rec.done) ? (rec.done as string[]) : [],
    next: Array.isArray(rec.next) ? (rec.next as string[]) : [],
    blockers: Array.isArray(rec.blockers) ? (rec.blockers as string[]) : [],
    nextActions: Array.isArray(rawNextActions) ? (rawNextActions as string[]) : [],
    appliedTagChanges: Array.isArray(rawTagChanges)
      ? (rawTagChanges as unknown[]).map((item) => {
          const c = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            tagId: String(c.tagId ?? c.tag_id ?? ''),
            name: String(c.name ?? ''),
            icon: String(c.icon ?? ''),
            colorToken: String(c.colorToken ?? c.color_token ?? ''),
            action: String(c.action ?? ''),
            reason: String(c.reason ?? ''),
          };
        })
      : [],
  };
}

/**
 * 归一化 Connect-Web `GetSessionSnapshotResponse`，补齐全部 `repeated` 字段与 `PendingApproval`。
 */
export function normalizeConnectSessionSnapshot(
  raw: Partial<GetSessionSnapshotResponse__Output> | null | undefined,
): GetSessionSnapshotResponse__Output {
  const res = raw ?? {};
  const rec = res as Record<string, unknown>;
  const recap = res.recap;
  const rawRecapStatus = res.recapStatus ?? rec.recap_status;
  const rawMarkers = res.continuationMarkers ?? rec.continuation_markers;
  const rawActiveContinuation = res.activeContinuation ?? rec.active_continuation;
  const rawRecentEvents = res.recentEvents ?? rec.recent_events;
  const rawPendingApprovals = res.pendingApprovals ?? rec.pending_approvals;
  return {
    recap: normalizeConnectSessionRecap(recap),
    recapStatus: normalizeConnectSessionRecapStatus(rawRecapStatus),
    session: res.session ? normalizeConnectSessionSummary(res.session) : null,
    messages: Array.isArray(res.messages) ? res.messages.map((msg) => normalizeStoredMessage(msg)) : [],
    deliveryQueue: normalizeDeliveryQueue(
      res.deliveryQueue ?? rec.delivery_queue,
    ),
    recentEvents: Array.isArray(rawRecentEvents)
      ? (rawRecentEvents as Record<string, unknown>[]).map((ev) => normalizeSessionServerFrame(ev))
      : [],
    pendingApprovals: Array.isArray(rawPendingApprovals)
      ? (rawPendingApprovals as Parameters<typeof normalizeConnectPendingApproval>[0][]).map(
          (item) => normalizeConnectPendingApproval(item),
        )
      : [],
    latestSeq: String(res.latestSeq ?? rec.latest_seq ?? '0'),
    hasMoreMessages: Boolean(res.hasMoreMessages ?? rec.has_more_messages),
    oldestMessageSeq: String(res.oldestMessageSeq ?? rec.oldest_message_seq ?? '0'),
    externalSubagents: normalizeExternalSubagentSnapshots(
      rec.externalSubagents ?? rec.external_subagents,
    ),
    availableCommands: normalizeSlashCommands(
      rec.availableCommands ?? rec.available_commands,
    ),
    continuationMarkers: Array.isArray(rawMarkers)
      ? rawMarkers.map((item) => normalizeContinuationMarkerProto(item))
      : [],
    activeContinuation: normalizeContinuationOperationProto(rawActiveContinuation),
    approvalExecutions: Array.isArray(rec.approvalExecutions ?? rec.approval_executions)
      ? ((rec.approvalExecutions ?? rec.approval_executions) as unknown[])
          .map((item) => normalizeApprovalExecution(item))
          .filter((item): item is NonNullable<typeof item> => item !== null)
      : [],
    runtimeState: normalizeSessionRuntimeState(rec.runtimeState ?? rec.runtime_state),
    composerDraft: normalizeConnectComposerDraft(rec.composerDraft ?? rec.composer_draft),
    rightSideState: normalizeConnectSessionRightSideProto(
      rec.rightSideState ?? rec.right_side_state,
    ),
    plans: normalizeSessionPlanSnapshots(rec.plans),
    sessionTasks: Array.isArray(rec.sessionTasks ?? rec.session_tasks)
      ? ((rec.sessionTasks ?? rec.session_tasks) as unknown[]).map((item) =>
          normalizeBackgroundTaskSummary(item),
        )
      : [],
    latestContextWindow: normalizeContextWindowMetrics(
      rec.latestContextWindow ?? rec.latest_context_window,
    ),
  };
}

function normalizeConnectSessionRecapStatus(raw: unknown): SessionRecapStatus__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawState = rec.state;
  const stateMap: Record<number, SessionRecapState__Output> = {
    0: 'SESSION_RECAP_STATE_UNSPECIFIED',
    1: 'SESSION_RECAP_STATE_IDLE',
    2: 'SESSION_RECAP_STATE_SCHEDULED',
    3: 'SESSION_RECAP_STATE_GENERATING',
    4: 'SESSION_RECAP_STATE_READY',
    5: 'SESSION_RECAP_STATE_FAILED',
  };
  let state: SessionRecapState__Output = 'SESSION_RECAP_STATE_UNSPECIFIED';
  if (typeof rawState === 'string' && rawState.startsWith('SESSION_RECAP_STATE_')) {
    state = rawState as SessionRecapState__Output;
  } else if (typeof rawState === 'number' && stateMap[rawState]) {
    state = stateMap[rawState];
  }
  return {
    state,
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    errorCode: String(rec.errorCode ?? rec.error_code ?? ''),
    errorMessage: String(rec.errorMessage ?? rec.error_message ?? ''),
  };
}

function normalizeConnectPlatformAIActivity(raw: unknown): PlatformAIActivityEntry__Output {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    id: String(rec.id ?? ''),
    feature: String(rec.feature ?? ''),
    status: String(rec.status ?? ''),
    trigger: String(rec.trigger ?? ''),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    latencyMs: String(rec.latencyMs ?? rec.latency_ms ?? '0'),
    inputTokens: String(rec.inputTokens ?? rec.input_tokens ?? '0'),
    outputTokens: String(rec.outputTokens ?? rec.output_tokens ?? '0'),
    errorCode: String(rec.errorCode ?? rec.error_code ?? ''),
    message: String(rec.message ?? ''),
    timestampUnixMs: String(rec.timestampUnixMs ?? rec.timestamp_unix_ms ?? '0'),
    includedFeatures: Array.isArray(rec.includedFeatures ?? rec.included_features)
      ? ((rec.includedFeatures ?? rec.included_features) as unknown[]).map((item) => String(item))
      : [],
  };
}

function decodeConnectBytes(raw: unknown): Buffer {
  if (raw instanceof Uint8Array) {
    return raw as unknown as Buffer;
  }
  if (typeof raw === 'string' && raw.length > 0 && typeof atob === 'function') {
    try {
      const bin = atob(raw);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out as unknown as Buffer;
    } catch {
      return new Uint8Array(0) as unknown as Buffer;
    }
  }
  return new Uint8Array(0) as unknown as Buffer;
}

function normalizeConnectComposerDraft(raw: unknown): ComposerDraft__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const draftKey = String(rec.draftKey ?? rec.draft_key ?? '').trim();
  const markup = String(rec.markup ?? '');
  const rawAtts = Array.isArray(rec.attachments) ? rec.attachments : [];
  const attachments = rawAtts
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((att) => ({
      name: String(att.name ?? ''),
      mimeType: String(att.mimeType ?? att.mime_type ?? ''),
      kind: String(att.kind ?? 'ATTACHMENT_KIND_UNSPECIFIED') as ComposerDraft__Output['attachments'][number]['kind'],
      data: decodeConnectBytes(att.data),
      localPath: String(att.localPath ?? att.local_path ?? ''),
      sizeBytes: String(att.sizeBytes ?? att.size_bytes ?? '0'),
      thumbnailData: decodeConnectBytes(att.thumbnailData ?? att.thumbnail_data),
    }));
  const payloadJson = String(rec.payloadJson ?? rec.payload_json ?? '');
  if (!draftKey && !markup && attachments.length === 0 && !payloadJson) return null;
  return {
    draftKey,
    sessionId: String(rec.sessionId ?? rec.session_id ?? ''),
    markup,
    attachments,
    payloadJson,
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
  };
}

function normalizeConnectSessionRightSideProto(raw: unknown): SessionRightSideState__Output | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const sessionId = String(rec.sessionId ?? rec.session_id ?? '').trim();
  const stateJson = String(rec.stateJson ?? rec.state_json ?? '');
  const revision = String(rec.revision ?? '0');
  if (!sessionId && !stateJson && revision === '0') return null;
  const rawSchemaVersion = Number(
    rec.schemaVersion ?? rec.schema_version ?? SESSION_RIGHT_SIDE_SCHEMA_VERSION,
  );
  return {
    sessionId,
    schemaVersion:
      Number.isFinite(rawSchemaVersion) && rawSchemaVersion > 0
        ? Math.round(rawSchemaVersion)
        : SESSION_RIGHT_SIDE_SCHEMA_VERSION,
    revision,
    stateJson,
    updatedByClientId: String(rec.updatedByClientId ?? rec.updated_by_client_id ?? ''),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
  };
}

function normalizeConnectSessionRightSideDto(raw: unknown): SessionRightSideRecordDto | null {
  const proto = normalizeConnectSessionRightSideProto(raw);
  if (!proto) return null;
  const revision = Number(proto.revision);
  const updatedUnixMs = Number(proto.updatedUnixMs);
  return {
    sessionId: proto.sessionId,
    schemaVersion: proto.schemaVersion,
    revision: Number.isFinite(revision) && revision >= 0 ? revision : 0,
    stateJson: proto.stateJson,
    updatedByClientId: proto.updatedByClientId,
    updatedUnixMs: Number.isFinite(updatedUnixMs) && updatedUnixMs >= 0 ? updatedUnixMs : 0,
  };
}

// ==============================
// NodeService 与 SessionService 一元 RPC（@internal）
// ==============================

/** 查询远端节点的可用 Harness 列表。 @internal */
export async function listHarnessesViaConnect(
  endpoint: ConnectEndpointConfig,
  forceProbe = false,
): Promise<HarnessInfo__Output[]> {
  const res = await invokeConnectUnary<
    { forceProbe: boolean },
    { harnesses?: Partial<HarnessInfo__Output>[] }
  >(endpoint, 'verdor.core.v1.NodeService', 'ListHarnesses', { forceProbe });
  return Array.isArray(res.harnesses)
    ? res.harnesses.map((item) => normalizeConnectHarnessInfo(item))
    : [];
}

/** 建会前对远端节点指定 Harness 触发无副作用预热探测；旧版节点返回未实现时静默降级。 @internal */
export async function warmupHarnessViaConnect(
  endpoint: ConnectEndpointConfig,
  req: WarmupHarnessInput,
): Promise<WarmupHarnessResponse__Output> {
  try {
    const res = await invokeConnectUnary<
      Record<string, unknown>,
      Partial<WarmupHarnessResponse__Output>
    >(endpoint, 'verdor.core.v1.NodeService', 'WarmupHarness', {
      harnessKind: String(req.harnessKind),
      forceRefresh: Boolean(req.forceRefresh),
      harnessOptions: req.harnessOptions ? { ...req.harnessOptions } : {},
      ...(req.providerId ? { providerId: req.providerId } : {}),
      ...(req.accountId ? { accountId: req.accountId } : {}),
    });
    return normalizeWarmupHarnessResponse(res, req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes('404') ||
      msg.includes('501') ||
      msg.toLowerCase().includes('unimplemented')
    ) {
      return normalizeWarmupHarnessResponse(undefined, req);
    }
    throw err;
  }
}

/** 卸载远端节点指定外部编码助手的托管版本。 @internal */
export async function uninstallHarnessViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UninstallHarnessInput,
): Promise<UninstallHarnessResponse__Output> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Partial<UninstallHarnessResponse__Output>
  >(endpoint, 'verdor.core.v1.NodeService', 'UninstallHarness', {
    providerId: req.providerId,
    ...(req.migrateConfigToSystem ? { migrateConfigToSystem: true } : {}),
  });
  return normalizeUninstallHarnessResponse(res);
}

/** 检查远端节点精选目录最新版本及可升级状态。 @internal */
export async function checkHarnessCatalogUpdatesViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CheckHarnessCatalogUpdatesInput = {},
): Promise<CheckHarnessCatalogUpdatesResponse__Output> {
  const res = await invokeConnectUnary<
    { forceRefresh: boolean },
    Partial<CheckHarnessCatalogUpdatesResponse__Output>
  >(endpoint, 'verdor.core.v1.NodeService', 'CheckHarnessCatalogUpdates', {
    forceRefresh: Boolean(req.forceRefresh),
  });
  return normalizeCheckHarnessCatalogUpdatesResponse(res);
}

/** 退出远端节点指定外部编码助手登录态。 @internal */
export async function logoutHarnessViaConnect(
  endpoint: ConnectEndpointConfig,
  req: LogoutHarnessInput,
): Promise<LogoutHarnessResponse__Output> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Partial<LogoutHarnessResponse__Output>
  >(endpoint, 'verdor.core.v1.NodeService', 'LogoutHarness', {
    providerId: req.providerId,
    ...(req.accountId ? { accountId: req.accountId } : {}),
  });
  return normalizeLogoutHarnessResponse(res);
}

/** 拉取远端节点的一次只读运行时观测快照（`NodeService/GetRuntimeMonitorSnapshot`，`design/0101`）。 @internal */
export async function getRuntimeMonitorSnapshotViaConnect(
  endpoint: ConnectEndpointConfig,
  opts: { readonly includeChildProcesses?: boolean } = {},
): Promise<RuntimeMonitorSnapshotDto> {
  const res = await invokeConnectUnary<
    { includeChildProcesses: boolean },
    { snapshot?: unknown }
  >(endpoint, 'verdor.core.v1.NodeService', 'GetRuntimeMonitorSnapshot', {
    includeChildProcesses: opts.includeChildProcesses ?? true,
  });
  return normalizeRuntimeMonitorSnapshot(res?.snapshot ?? res);
}

/** 在远端工作区创建新会话（支持 `parentSessionId`、`spawnPurpose`、`providerId` 与结构化 `initialMounts`）。 @internal */
export async function createSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateSessionInput,
): Promise<SessionSummary__Output> {
  const initialMounts =
    req.initialMounts && req.initialMounts.length > 0
      ? req.initialMounts.map(toWireProjectMountSpec)
      : undefined;
  const payload: Record<string, unknown> = {
    ...req,
    ...(req.parentSessionId ? { parentSessionId: req.parentSessionId } : {}),
    ...(req.spawnPurpose ? { spawnPurpose: req.spawnPurpose } : {}),
    ...(req.providerId ? { providerId: req.providerId } : {}),
    ...(req.accountId ? { accountId: req.accountId } : {}),
    ...(req.workspaceId ? { workspaceId: req.workspaceId } : {}),
    ...(req.deferHarnessOpen ? { deferHarnessOpen: true } : {}),
    ...(req.initialTagIds && req.initialTagIds.length > 0
      ? { initialTagIds: [...req.initialTagIds] }
      : {}),
    ...(initialMounts ? { initialMounts } : {}),
  };
  const timeoutMs = hasTempCloneMountSpec(req.initialMounts)
    ? PROJECT_LONG_RPC_TIMEOUT_MS
    : undefined;
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { session?: Partial<SessionSummary__Output> }
  >(
    endpoint,
    'verdor.core.v1.SessionService',
    'CreateSession',
    payload,
    timeoutMs ? { timeoutMs } : undefined,
  );
  if (!res.session) {
    throw new Error('CreateSession 返回空会话摘要');
  }
  return normalizeConnectSessionSummary(res.session);
}

/** 列出远端节点的会话摘要列表（默认 `includeSubsessions: false` 保持安静侧栏）。 @internal */
export async function listSessionsViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRootOrInput: string | ListSessionsInput = '',
  projectId = '',
): Promise<SessionSummary__Output[]> {
  return (await listSessionsPageViaConnect(endpoint, workspaceRootOrInput, projectId)).sessions;
}

/** 经 Connect-Web 分页查询远端会话列表并返回总数与归档能力标志。 @internal */
export async function listSessionsPageViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRootOrInput: string | ListSessionsInput,
  projectId = '',
): Promise<ArchiveResponse['list']> {
  const resolved =
    typeof workspaceRootOrInput === 'string'
      ? {
          workspaceRoot: workspaceRootOrInput,
          projectId,
          parentSessionId: '',
          includeSubsessions: false,
          query: undefined,
          limit: undefined,
          offset: undefined,
        }
      : {
          workspaceRoot: workspaceRootOrInput.workspaceRoot ?? '',
          projectId: workspaceRootOrInput.projectId ?? projectId ?? '',
          parentSessionId: workspaceRootOrInput.parentSessionId ?? '',
          includeSubsessions: Boolean(workspaceRootOrInput.includeSubsessions),
          query: workspaceRootOrInput.query,
          limit: workspaceRootOrInput.limit,
          offset: workspaceRootOrInput.offset,
        };

  const body: Record<string, unknown> = {
    workspaceRoot: resolved.workspaceRoot,
    ...(typeof workspaceRootOrInput !== 'string' && workspaceRootOrInput.archiveFilter !== undefined
      ? { archiveFilter: workspaceRootOrInput.archiveFilter } : {}),
    includeSubsessions: resolved.includeSubsessions,
    ...(resolved.projectId ? { projectId: resolved.projectId } : {}),
    ...(resolved.parentSessionId ? { parentSessionId: resolved.parentSessionId } : {}),
    ...(resolved.query ? { query: resolved.query } : {}),
    ...(resolved.limit !== undefined ? { limit: resolved.limit } : {}),
    ...(resolved.offset !== undefined ? { offset: resolved.offset } : {}),
  };

  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { sessions?: Partial<SessionSummary__Output>[]; total?: number; archiveSupported?: boolean; archive_supported?: boolean }
  >(endpoint, 'verdor.core.v1.SessionService', 'ListSessions', body);
  return {
    sessions: Array.isArray(res.sessions) ? res.sessions.map(normalizeConnectSessionSummary) : [],
    total: Number(res.total ?? 0),
    archiveSupported: (res.archiveSupported ?? res.archive_supported) === true,
  };
}

/** 四阶段归档只读预检（支持单条与批量会话）Connect RPC 超时预算（30s）。 */
export const ARCHIVE_PREVIEW_CONNECT_TIMEOUT_MS = 30_000;
/** 归档、恢复与工作树回收等涉及多仓库 Git 快照的 Connect RPC 超时预算（120s，BUG 0165）。 */
export const ARCHIVE_CONNECT_RPC_TIMEOUT_MS = 120_000;
/** 读取归档快照元数据与补丁内容（上限 16 MiB）的 Connect RPC 超时预算（60s，BUG 0165）。 */
export const ARCHIVE_SNAPSHOT_READ_CONNECT_TIMEOUT_MS = 60_000;

/** 只读预检单条或批量会话的四阶段归档风险与工作树处置建议（`design/0042`）。 @internal */
export async function previewArchiveSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ArchiveRequest['preview'],
): Promise<ArchiveResponse['preview']> {
  const res = await invokeConnectUnary<
    { sessionIds: string[] },
    Partial<ArchiveResponse['preview']>
  >(
    endpoint,
    'verdor.core.v1.SessionService',
    'PreviewArchiveSession',
    { sessionIds: Array.isArray(req.sessionIds) ? [...req.sessionIds] : [] },
    { timeoutMs: ARCHIVE_PREVIEW_CONNECT_TIMEOUT_MS },
  );
  return normalizePreviewArchiveSessionResponse(res);
}

/** 经 Connect-Web 归档指定会话并按需生成工作树 30 天快照（`design/0042`）。 @internal */
export async function archiveSessionViaConnect(
  endpoint: ConnectEndpointConfig, req: ArchiveRequest['archive'],
): Promise<ArchiveResponse['archive']> {
  const res = await invokeConnectUnary<typeof req, Partial<ArchiveResponse['archive']>>(
    endpoint, 'verdor.core.v1.SessionService', 'ArchiveSession', req,
    { timeoutMs: ARCHIVE_CONNECT_RPC_TIMEOUT_MS },
  );
  return {
    session: res.session ? normalizeSessionSummary(res.session) : null,
    snapshot: normalizeArchiveSnapshot(res.snapshot),
    worktreeReclaimed: res.worktreeReclaimed ?? false,
    archivedSubsessionCount: res.archivedSubsessionCount ?? 0,
  };
}

/** 经 Connect-Web 从归档箱恢复会话并按模式重建工作树（开启重克隆临时克隆时自动升至 210s 超时，`design/0042`、`design/0105`）。 @internal */
export async function unarchiveSessionViaConnect(
  endpoint: ConnectEndpointConfig, req: ArchiveRequest['unarchive'],
): Promise<ArchiveResponse['unarchive']> {
  const timeoutMs = req.recloneTempClones
    ? PROJECT_LONG_RPC_TIMEOUT_MS
    : ARCHIVE_CONNECT_RPC_TIMEOUT_MS;
  const res = await invokeConnectUnary<typeof req, Partial<ArchiveResponse['unarchive']>>(
    endpoint, 'verdor.core.v1.SessionService', 'UnarchiveSession', req,
    { timeoutMs },
  );
  return {
    session: res.session ? normalizeSessionSummary(res.session) : null,
    appliedRecoveryMode: res.appliedRecoveryMode ?? 'ARCHIVE_RECOVERY_MODE_UNSPECIFIED',
    recoveredWorktreePath: res.recoveredWorktreePath ?? '',
    conflictFiles: res.conflictFiles ?? [],
  };
}

/** 经 Connect-Web 读取已归档会话的 Git 快照元数据与补丁内容（`design/0042`）。 @internal */
export async function getSessionArchiveSnapshotViaConnect(
  endpoint: ConnectEndpointConfig, req: ArchiveRequest['snapshot'],
): Promise<ArchiveResponse['snapshot']> {
  const res = await invokeConnectUnary<typeof req, Partial<ArchiveResponse['snapshot']>>(
    endpoint, 'verdor.core.v1.SessionService', 'GetSessionArchiveSnapshot', req,
    { timeoutMs: ARCHIVE_SNAPSHOT_READ_CONNECT_TIMEOUT_MS },
  );
  return {
    snapshot: normalizeArchiveSnapshot(res.snapshot),
    reclaimSupported: res.reclaimSupported === true,
    committedPatches: res.committedPatches ?? {},
    uncommittedPatches: res.uncommittedPatches ?? {},
  };
}

/** 经 Connect-Web 主动回收已归档会话仍保留的受管工作树（`design/0042`）。 @internal */
export async function reclaimArchivedWorktreeViaConnect(
  endpoint: ConnectEndpointConfig, req: ArchiveRequest['reclaim'],
): Promise<ArchiveResponse['reclaim']> {
  const res = await invokeConnectUnary<typeof req, Partial<ArchiveResponse['reclaim']>>(
    endpoint, 'verdor.core.v1.SessionService', 'ReclaimArchivedWorktree', req,
    { timeoutMs: ARCHIVE_CONNECT_RPC_TIMEOUT_MS },
  );
  return {
    session: res.session ? normalizeSessionSummary(res.session) : null,
    reclaimed: res.reclaimed ?? false,
    freedWorktreeCount: String(res.freedWorktreeCount ?? 0),
  };
}

/** 拉取指定会话的近期消息历史窗口与近期流事件快照，并对全部 `repeated` 与 `PendingApproval` 归一化。 @internal */
export async function getSessionSnapshotViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
  recentEventLimit = 200,
  recentMessageLimit = 0,
): Promise<GetSessionSnapshotResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; recentEventLimit: number; recentMessageLimit?: number },
    Partial<GetSessionSnapshotResponse__Output>
  >(endpoint, 'verdor.core.v1.SessionService', 'GetSessionSnapshot', {
    sessionId,
    recentEventLimit,
    ...(recentMessageLimit > 0 ? { recentMessageLimit } : {}),
  });
  return normalizeConnectSessionSnapshot(res);
}

/** 仅清除回顾，不更改对话历史。 @internal */
export async function clearSessionRecapViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<void> {
  await invokeConnectUnary(endpoint, 'verdor.core.v1.SessionService', 'ClearSessionRecap', {
    sessionId,
  });
}

/** 按需立即生成或刷新指定主对话的回顾（`design/0067`）。 @internal */
export async function refreshSessionRecapViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<RefreshSessionRecapResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.SessionService', 'RefreshSessionRecap', { sessionId });
  return {
    recap: normalizeConnectSessionRecap(res?.recap),
    status: normalizeConnectSessionRecapStatus(res?.status),
  };
}

/** 按需重新生成指定主对话的候选标题，不直接写入（`design/0067`）。 @internal */
export async function regenerateSessionTitleViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<RegenerateSessionTitleResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string },
    { suggestedTitle?: string; suggested_title?: string }
  >(endpoint, 'verdor.core.v1.SessionService', 'RegenerateSessionTitle', { sessionId });
  return {
    suggestedTitle: String(res?.suggestedTitle ?? res?.suggested_title ?? ''),
  };
}

/** 按需生成指定主对话的智能标签候选，不直接写入（`design/0067`）。 @internal */
export async function suggestSessionTagsViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<SuggestSessionTagsResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string },
    { suggestions?: Array<Record<string, unknown>> }
  >(endpoint, 'verdor.core.v1.SessionService', 'SuggestSessionTags', { sessionId });
  const suggestions: SessionTagSuggestion__Output[] = Array.isArray(res?.suggestions)
    ? res.suggestions.map((item) => ({
        existingTagId: String(item.existingTagId ?? item.existing_tag_id ?? ''),
        name: String(item.name ?? ''),
        icon: String(item.icon ?? ''),
        colorToken: String(item.colorToken ?? item.color_token ?? ''),
        reason: String(item.reason ?? ''),
        action: String(item.action ?? ''),
      }))
    : [];
  return { suggestions };
}

/** 读取指定草稿键对应的持久化输入框草稿（BUG 0133）。 @internal */
export async function getComposerDraftViaConnect(
  endpoint: ConnectEndpointConfig,
  draftKey: string,
): Promise<ComposerDraft__Output | null> {
  const res = await invokeConnectUnary<{ draftKey: string }, { draft?: unknown }>(
    endpoint,
    'verdor.core.v1.SessionService',
    'GetComposerDraft',
    { draftKey },
  );
  return normalizeConnectComposerDraft(res?.draft);
}

/** 幂等写入或更新持久化输入框草稿（BUG 0133）。 @internal */
export async function upsertComposerDraftViaConnect(
  endpoint: ConnectEndpointConfig,
  draft: ComposerDraftInput,
): Promise<ComposerDraft__Output | null> {
  const attachments =
    draft.attachments && draft.attachments.length > 0
      ? draft.attachments.map((att) => ({
          name: att.name,
          mimeType: att.mimeType ?? '',
          kind: att.kind,
          ...(att.data && att.data.byteLength > 0 ? { data: bytesToBase64(att.data) } : {}),
          localPath: att.localPath ?? '',
          sizeBytes: String(att.sizeBytes ?? att.data?.byteLength ?? 0),
          ...(att.thumbnailData && att.thumbnailData.byteLength > 0
            ? { thumbnailData: bytesToBase64(att.thumbnailData) }
            : {}),
        }))
      : undefined;
  const res = await invokeConnectUnary<Record<string, unknown>, { draft?: unknown }>(
    endpoint,
    'verdor.core.v1.SessionService',
    'UpsertComposerDraft',
    {
      draft: {
        draftKey: draft.draftKey,
        sessionId: draft.sessionId ?? '',
        markup: draft.markup,
        ...(attachments ? { attachments } : {}),
        payloadJson: draft.payloadJson ?? '',
        ...(draft.updatedUnixMs !== undefined ? { updatedUnixMs: String(draft.updatedUnixMs) } : {}),
      },
    },
  );
  return normalizeConnectComposerDraft(res?.draft);
}

/** 幂等删除指定草稿键对应的持久化输入框草稿（BUG 0133）。 @internal */
export async function deleteComposerDraftViaConnect(
  endpoint: ConnectEndpointConfig,
  draftKey: string,
): Promise<void> {
  await invokeConnectUnary(endpoint, 'verdor.core.v1.SessionService', 'DeleteComposerDraft', {
    draftKey,
  });
}

/** 读取指定会话持久化的 Right Side 协作布局状态（`design/0063`）。 @internal */
export async function getSessionRightSideStateViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<SessionRightSideRecordDto | null> {
  const res = await invokeConnectUnary<{ sessionId: string }, { state?: unknown }>(
    endpoint,
    'verdor.core.v1.SessionService',
    'GetSessionRightSideState',
    { sessionId },
  );
  return normalizeConnectSessionRightSideDto(res?.state);
}

/** 幂等写入或更新指定会话的 Right Side 协作布局状态（`design/0063`）。 @internal */
export async function upsertSessionRightSideStateViaConnect(
  endpoint: ConnectEndpointConfig,
  input: UpsertSessionRightSideStateInput,
): Promise<UpsertSessionRightSideStateResult> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { state?: unknown; conflict?: boolean }
  >(endpoint, 'verdor.core.v1.SessionService', 'UpsertSessionRightSideState', {
    sessionId: input.sessionId,
    schemaVersion: input.schemaVersion ?? SESSION_RIGHT_SIDE_SCHEMA_VERSION,
    expectedRevision: String(input.expectedRevision ?? 0),
    stateJson: input.stateJson,
    clientId: input.clientId ?? '',
  });
  return {
    state: normalizeConnectSessionRightSideDto(res?.state),
    conflict: Boolean(res?.conflict),
  };
}

/** 幂等删除指定会话的 Right Side 持久化状态（`design/0063`）。 @internal */
export async function deleteSessionRightSideStateViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<void> {
  await invokeConnectUnary(
    endpoint,
    'verdor.core.v1.SessionService',
    'DeleteSessionRightSideState',
    { sessionId },
  );
}

/** 按游标向前分页懒加载指定会话更早期的结构化历史消息。 @internal */
export async function listSessionMessagesViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
  beforeSeq: string | number = 0,
  limit = 20,
): Promise<ListSessionMessagesResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; beforeSeq: string; limit: number },
    Partial<ListSessionMessagesResponse__Output>
  >(endpoint, 'verdor.core.v1.SessionService', 'ListSessionMessages', {
    sessionId,
    beforeSeq: String(beforeSeq || 0),
    limit,
  });
  const rec = (res ?? {}) as Record<string, unknown>;
  const rawMarkers = res.continuationMarkers ?? rec.continuation_markers;
  return {
    messages: Array.isArray(res.messages)
      ? res.messages.map((msg) => normalizeStoredMessage(msg))
      : [],
    hasMore: Boolean(res.hasMore ?? rec.has_more),
    oldestSeq: String(res.oldestSeq ?? rec.oldest_seq ?? '0'),
    continuationMarkers: Array.isArray(rawMarkers)
      ? rawMarkers.map((item) => normalizeContinuationMarkerProto(item))
      : [],
  };
}

/** 删除指定会话及可选 Worktree 清理。 @internal */
export async function deleteSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean },
): Promise<DeleteSessionResponse__Output> {
  const res = await invokeConnectUnary<typeof req, Partial<DeleteSessionResponse__Output>>(
    endpoint, 'verdor.core.v1.SessionService', 'DeleteSession', req,
  );
  return {
    deleted: res.deleted ?? false,
    worktreeRemoved: res.worktreeRemoved ?? false,
    killedTaskCount: res.killedTaskCount ?? 0,
    externalPurgeStatus: res.externalPurgeStatus ?? 'EXTERNAL_PURGE_STATUS_UNSPECIFIED',
    purgedExternalCount: res.purgedExternalCount ?? 0,
    queuedExternalCount: res.queuedExternalCount ?? 0,
  };
}

/** 向远端会话发送控制或对话指令。 @internal */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** 向远端会话投递控制指令（支持将附件二进制载荷按 Proto3 JSON 规范编码为 Base64）。 @internal */
export async function sendSessionCommandViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SendSessionCommandInput,
): Promise<SendSessionCommandResponse__Output> {
  const payload: Record<string, unknown> = {
    ...req,
    // 与 Electron 主进程对齐：若调用方未显式传入 clientCmdId，自动兜底 UUID，杜绝 Web SPA 端被 Daemon 报 InvalidArgument 硬拒（BUG 0097）。
    clientCmdId:
      req.clientCmdId && req.clientCmdId.trim() !== ''
        ? req.clientCmdId
        : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  };
  if (
    req.expectedSegmentId !== undefined &&
    String(req.expectedSegmentId).trim() !== '' &&
    String(req.expectedSegmentId).trim() !== '0'
  ) {
    payload.expectedSegmentId = String(req.expectedSegmentId).trim();
  } else {
    delete payload.expectedSegmentId;
  }
  const encodeAttachments = (attachments?: readonly TurnAttachmentInput[]) =>
    attachments && attachments.length > 0
      ? attachments.map((att) => ({
          name: att.name,
          mimeType: att.mimeType ?? '',
          kind: att.kind,
          ...(att.data && att.data.byteLength > 0 ? { data: bytesToBase64(att.data) } : {}),
          localPath: att.localPath ?? '',
          sizeBytes: String(att.sizeBytes ?? att.data?.byteLength ?? 0),
          ...(att.thumbnailData && att.thumbnailData.byteLength > 0
            ? { thumbnailData: bytesToBase64(att.thumbnailData) }
            : {}),
        }))
      : undefined;

  if (req.deliverTurn) {
    payload.deliverTurn = {
      ...req.deliverTurn,
      content: {
        ...req.deliverTurn.content,
        ...(req.deliverTurn.content.attachments && req.deliverTurn.content.attachments.length > 0
          ? { attachments: encodeAttachments(req.deliverTurn.content.attachments) }
          : {}),
      },
    };
  }
  if (req.manageDelivery) {
    const md = req.manageDelivery as Record<string, unknown>;
    payload.manageDelivery = {
      ...md,
      ...(md.expectedQueueRevision !== undefined
        ? { expectedQueueRevision: String(md.expectedQueueRevision) }
        : {}),
    };
  }
  if (req.submitTurn?.attachments && req.submitTurn.attachments.length > 0) {
    payload.submitTurn = {
      ...req.submitTurn,
      attachments: encodeAttachments(req.submitTurn.attachments),
    };
  }
  if (req.steer?.attachments && req.steer.attachments.length > 0) {
    payload.steer = {
      ...req.steer,
      attachments: encodeAttachments(req.steer.attachments),
    };
  }
  if (req.followUp?.attachments && req.followUp.attachments.length > 0) {
    payload.followUp = {
      ...req.followUp,
      attachments: encodeAttachments(req.followUp.attachments),
    };
  }
  if (req.cancelSubagent) {
    payload.cancelSubagent = {
      subagentId: req.cancelSubagent.subagentId,
    };
  }
  if (req.takeoverSession) {
    payload.takeoverSession = {
      interruptActiveTurn: Boolean(req.takeoverSession.interruptActiveTurn),
      reason: req.takeoverSession.reason ?? '',
    };
  }
  if (req.releaseSessionControl) {
    payload.releaseSessionControl = {
      interruptIfRunning: Boolean(req.releaseSessionControl.interruptIfRunning),
      handbackNote: req.releaseSessionControl.handbackNote ?? '',
    };
  }
  if (req.cancelPendingArchive) {
    payload.cancelPendingArchive = {};
  }
  if (req.runQuickShell) {
    payload.runQuickShell = {
      command: req.runQuickShell.command,
      ...(req.runQuickShell.workingDir ? { workingDir: req.runQuickShell.workingDir } : {}),
      ...(req.runQuickShell.shellHint ? { shellHint: req.runQuickShell.shellHint } : {}),
      ...(req.runQuickShell.source ? { source: req.runQuickShell.source } : {}),
      autoContinueAi: Boolean(req.runQuickShell.autoContinueAi),
      ...(req.runQuickShell.cols !== undefined ? { cols: req.runQuickShell.cols } : {}),
      ...(req.runQuickShell.rows !== undefined ? { rows: req.runQuickShell.rows } : {}),
      ...(req.runQuickShell.workspaceRoot
        ? { workspaceRoot: req.runQuickShell.workspaceRoot }
        : {}),
    };
  }
  if (req.continueQuickShell) {
    payload.continueQuickShell = {
      taskId: req.continueQuickShell.taskId,
      ...(req.continueQuickShell.userNote ? { userNote: req.continueQuickShell.userNote } : {}),
      detachIfRunning: Boolean(req.continueQuickShell.detachIfRunning),
      ...(req.continueQuickShell.modelProvider
        ? { modelProvider: req.continueQuickShell.modelProvider }
        : {}),
      ...(req.continueQuickShell.modelId ? { modelId: req.continueQuickShell.modelId } : {}),
    };
  }
  const res = await invokeConnectUnary<typeof payload, Partial<SendSessionCommandResponse__Output>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'SendSessionCommand',
    payload,
  );
  return normalizeSendSessionCommandResponse(res);
}

/** 按 clientCmdId 查询权威命令受理与执行状态（BUG 0106）。 @internal */
export async function getSessionCommandResultViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetSessionCommandResultInput,
): Promise<GetSessionCommandResultResponse__Output> {
  const res = await invokeConnectUnary<
    GetSessionCommandResultInput,
    Partial<GetSessionCommandResultResponse__Output>
  >(
    endpoint,
    'verdor.core.v1.SessionService',
    'GetSessionCommandResult',
    {
      sessionId: req.sessionId,
      clientCmdId: req.clientCmdId,
    },
  );
  return normalizeGetSessionCommandResultResponse(res);
}

/** 更新远端会话元数据（标题、多选关联项目、标签、置顶态与已读位点）。 @internal */
export async function updateSessionMetadataViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateSessionMetadataInput,
): Promise<SessionSummary__Output> {
  const payload: Record<string, unknown> = {
    sessionId: req.sessionId,
    updateMountedRepos: Boolean(req.updateMountedRepos),
    repoIds: req.repoIds ? [...req.repoIds] : [],
    updateTags: Boolean(req.updateTags),
    tagIds: req.tagIds ? [...req.tagIds] : [],
  };
  if (req.title !== undefined) payload.title = req.title;
  if (req.pinned !== undefined) payload.pinned = req.pinned;
  if (req.lastReadSeq !== undefined) payload.lastReadSeq = String(req.lastReadSeq);

  const res = await invokeConnectUnary<typeof payload, { session?: Partial<SessionSummary> }>(
    endpoint,
    'verdor.core.v1.SessionService',
    'UpdateSessionMetadata',
    payload,
  );
  return normalizeSessionSummary(res.session);
}

/** 列举远端全局会话标签定义。 @internal */
export async function listTagDefinitionsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<SessionTagDefinition__Output[]> {
  const res = await invokeConnectUnary<Record<string, never>, { tags?: Partial<SessionTagDefinition>[] }>(
    endpoint,
    'verdor.core.v1.SessionService',
    'ListTagDefinitions',
    {},
  );
  return Array.isArray(res.tags) ? res.tags.map((item) => normalizeSessionTagDefinition(item)) : [];
}

/** 新建或更新远端全局会话标签定义。 @internal */
export async function upsertTagDefinitionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpsertTagDefinitionInput,
): Promise<SessionTagDefinition__Output> {
  const res = await invokeConnectUnary<
    { tagId: string; name: string; icon: string; colorToken: string },
    { tag?: Partial<SessionTagDefinition> }
  >(endpoint, 'verdor.core.v1.SessionService', 'UpsertTagDefinition', {
    tagId: req.tagId ?? '',
    name: req.name,
    icon: req.icon ?? 'tag',
    colorToken: req.colorToken ?? 'neutral',
  });
  return normalizeSessionTagDefinition(res.tag);
}

/** 删除远端全局会话标签定义。 @internal */
export async function deleteTagDefinitionViaConnect(
  endpoint: ConnectEndpointConfig,
  tagId: string,
): Promise<void> {
  await invokeConnectUnary(endpoint, 'verdor.core.v1.SessionService', 'DeleteTagDefinition', {
    tagId,
  });
}

/** 单事务批量删除远端全局标签定义并级联解绑对话与项目（`design/0082`）。 @internal */
export async function batchDeleteTagDefinitionsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: BatchDeleteTagDefinitionsInput,
): Promise<BatchDeleteTagDefinitionsResult> {
  const res = await invokeConnectUnary<{ tagIds: string[] }, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'BatchDeleteTagDefinitions',
    { tagIds: req.tagIds ? [...req.tagIds] : [] },
  );
  return normalizeBatchDeleteTagDefinitionsResult(res);
}

/** 将一个或多个远端源全局标签原子合并至目标保留标签（`design/0082`）。 @internal */
export async function mergeTagDefinitionsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: MergeTagDefinitionsInput,
): Promise<MergeTagDefinitionsResult> {
  const res = await invokeConnectUnary<
    { sourceTagIds: string[]; targetTagId: string },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.SessionService', 'MergeTagDefinitions', {
    sourceTagIds: req.sourceTagIds ? [...req.sourceTagIds] : [],
    targetTagId: req.targetTagId,
  });
  return normalizeMergeTagDefinitionsResult(res);
}

/** 批量为远端多个会话追加或移除全局标签绑定（`design/0082`）。 @internal */
export async function batchUpdateSessionTagsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: BatchUpdateSessionTagsInput,
): Promise<BatchUpdateSessionTagsResult> {
  const res = await invokeConnectUnary<
    { sessionIds: string[]; addTagIds: string[]; removeTagIds: string[] },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.SessionService', 'BatchUpdateSessionTags', {
    sessionIds: req.sessionIds ? [...req.sessionIds] : [],
    addTagIds: req.addTagIds ? [...req.addTagIds] : [],
    removeTagIds: req.removeTagIds ? [...req.removeTagIds] : [],
  });
  return normalizeBatchUpdateSessionTagsResult(res);
}

/** 查询远端会话当前可分叉的历史消息锚点列表。 @internal */
export async function listSessionForkPointsViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<ListSessionForkPointsResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string },
    { points?: Array<Record<string, unknown>>; activeLeafId?: string; active_leaf_id?: string }
  >(endpoint, 'verdor.core.v1.SessionService', 'ListSessionForkPoints', { sessionId });
  return {
    points: Array.isArray(res.points) ? res.points.map((pt) => normalizeSessionForkPoint(pt)) : [],
    activeLeafId: String(res.activeLeafId ?? res.active_leaf_id ?? ''),
  };
}

/** 从指定历史锚点或分支末梢创建平行顶层分叉会话。 @internal */
export async function forkSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ForkSessionInput,
): Promise<ForkSessionResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; entryId: string; title: string },
    { session?: Partial<SessionSummary>; forkedPromptText?: string; forked_prompt_text?: string }
  >(endpoint, 'verdor.core.v1.SessionService', 'ForkSession', {
    sessionId: req.sessionId,
    entryId: req.entryId ?? '',
    title: req.title ?? '',
  });
  return {
    session: res.session ? normalizeSessionSummary(res.session) : null,
    forkedPromptText: String(res.forkedPromptText ?? res.forked_prompt_text ?? ''),
  };
}

/** 原位三模态回退指定会话轮次（对话 / 文件 / 对话与文件）并返回重编辑预填载荷。 @internal */
export async function rollbackSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RollbackSessionInput,
): Promise<RollbackSessionResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; targetTurnId: string; steps: number; mode: string; force: boolean },
    {
      session?: Partial<SessionSummary>;
      seq?: string | number;
      rolledBackTurns?: number;
      rolled_back_turns?: number;
      restoredPrompt?: string;
      restored_prompt?: string;
      restoredMentions?: string[];
      restored_mentions?: string[];
      restoredAttachments?: AttachmentContentBlock__Output[];
      restored_attachments?: AttachmentContentBlock__Output[];
      restoredFilesCount?: number;
      restored_files_count?: number;
      skippedLargeFiles?: string[];
      skipped_large_files?: string[];
    }
  >(endpoint, 'verdor.core.v1.SessionService', 'RollbackSession', {
    sessionId: req.sessionId,
    targetTurnId: req.targetTurnId ?? '',
    steps: req.steps ?? 0,
    mode: String(req.mode ?? 'ROLLBACK_MODE_UNSPECIFIED'),
    force: Boolean(req.force),
  });
  return {
    session: res.session ? normalizeSessionSummary(res.session) : null,
    seq: String(res.seq ?? '0'),
    rolledBackTurns: Number(res.rolledBackTurns ?? res.rolled_back_turns ?? 0),
    restoredPrompt: String(res.restoredPrompt ?? res.restored_prompt ?? ''),
    restoredMentions: Array.isArray(res.restoredMentions ?? res.restored_mentions)
      ? ((res.restoredMentions ?? res.restored_mentions) as string[])
      : [],
    restoredAttachments: Array.isArray(res.restoredAttachments ?? res.restored_attachments)
      ? ((res.restoredAttachments ?? res.restored_attachments) as AttachmentContentBlock__Output[])
      : [],
    restoredFilesCount: Number(res.restoredFilesCount ?? res.restored_files_count ?? 0) || 0,
    skippedLargeFiles: Array.isArray(res.skippedLargeFiles ?? res.skipped_large_files)
      ? ((res.skippedLargeFiles ?? res.skipped_large_files) as string[])
      : [],
  };
}

/** 原位对称恢复最近回退的会话轮次与/或工作区文件。 @internal */
export async function redoSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RedoSessionInput,
): Promise<RedoSessionResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; steps: number },
    {
      session?: Partial<SessionSummary>;
      seq?: string | number;
      redoneTurns?: number;
      redone_turns?: number;
      restoredFilesCount?: number;
      restored_files_count?: number;
      redoneMode?: RedoSessionResponse__Output['redoneMode'];
      redone_mode?: RedoSessionResponse__Output['redoneMode'];
    }
  >(endpoint, 'verdor.core.v1.SessionService', 'RedoSession', {
    sessionId: req.sessionId,
    steps: req.steps ?? 1,
  });
  return {
    session: res.session ? normalizeSessionSummary(res.session) : null,
    seq: String(res.seq ?? '0'),
    redoneTurns: Number(res.redoneTurns ?? res.redone_turns ?? 0),
    restoredFilesCount: Number(res.restoredFilesCount ?? res.restored_files_count ?? 0) || 0,
    redoneMode: (res.redoneMode ?? res.redone_mode ?? 'ROLLBACK_MODE_UNSPECIFIED') as RedoSessionResponse__Output['redoneMode'],
  };
}

/** 查询会话各轮次检查点摘要与外部手改漂移状态。 @internal */
export async function listTurnCheckpointsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListTurnCheckpointsInput,
): Promise<ListTurnCheckpointsResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; includeFileList: boolean; summaryOnly: boolean },
    {
      checkpoints?: unknown[];
      hasExternalUncommittedDrift?: boolean;
      has_external_uncommitted_drift?: boolean;
      externalDriftFiles?: string[];
      external_drift_files?: string[];
    }
  >(endpoint, 'verdor.core.v1.SessionService', 'ListTurnCheckpoints', {
    sessionId: req.sessionId,
    includeFileList: Boolean(req.includeFileList),
    summaryOnly: Boolean(req.summaryOnly),
  });
  const rawDrift = res.externalDriftFiles ?? res.external_drift_files;
  return {
    checkpoints: Array.isArray(res.checkpoints)
      ? res.checkpoints.map(normalizeTurnCheckpointSummary)
      : [],
    hasExternalUncommittedDrift: Boolean(
      res.hasExternalUncommittedDrift ?? res.has_external_uncommitted_drift ?? false,
    ),
    externalDriftFiles: Array.isArray(rawDrift)
      ? rawDrift.filter((v): v is string => typeof v === 'string')
      : [],
  };
}

/** 按需查询单个指定轮次检查点的累计变更统计、文件明细清单与外部手改漂移状态。 @internal */
export async function getTurnCheckpointDetailViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetTurnCheckpointDetailInput,
): Promise<GetTurnCheckpointDetailResponse__Output> {
  const res = await invokeConnectUnary<
    { sessionId: string; turnId: string },
    {
      checkpoint?: unknown;
      hasExternalUncommittedDrift?: boolean;
      has_external_uncommitted_drift?: boolean;
      externalDriftFiles?: string[];
      external_drift_files?: string[];
    }
  >(endpoint, 'verdor.core.v1.SessionService', 'GetTurnCheckpointDetail', {
    sessionId: req.sessionId,
    turnId: req.turnId,
  });
  const rawDrift = res.externalDriftFiles ?? res.external_drift_files;
  return {
    checkpoint: res.checkpoint ? normalizeTurnCheckpointSummary(res.checkpoint) : null,
    hasExternalUncommittedDrift: Boolean(
      res.hasExternalUncommittedDrift ?? res.has_external_uncommitted_drift ?? false,
    ),
    externalDriftFiles: Array.isArray(rawDrift)
      ? rawDrift.filter((v): v is string => typeof v === 'string')
      : [],
  };
}

/** 查询指定轮次检查点相对当前实时工作区文件的 Unified Diff 对比。 @internal */
export async function getTurnCheckpointDiffViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetTurnCheckpointDiffInput,
): Promise<GetTurnCheckpointDiffResponse__Output> {
  const res = await invokeConnectUnary<
    {
      sessionId: string;
      turnId: string;
      mountKey: string;
      relativePath: string;
      contextLines: number;
      maxBytes: number;
    },
    {
      unifiedDiff?: string;
      unified_diff?: string;
      truncated?: boolean;
      isBinary?: boolean;
      is_binary?: boolean;
      oldContent?: string;
      old_content?: string;
      newContent?: string;
      new_content?: string;
    }
  >(endpoint, 'verdor.core.v1.SessionService', 'GetTurnCheckpointDiff', {
    sessionId: req.sessionId,
    turnId: req.turnId,
    mountKey: req.mountKey ?? '',
    relativePath: req.relativePath ?? '',
    contextLines: req.contextLines ?? 3,
    maxBytes: req.maxBytes ?? 0,
  });
  return {
    unifiedDiff: String(res.unifiedDiff ?? res.unified_diff ?? ''),
    truncated: Boolean(res.truncated),
    isBinary: Boolean(res.isBinary ?? res.is_binary ?? false),
    oldContent: String(res.oldContent ?? res.old_content ?? ''),
    newContent: String(res.newContent ?? res.new_content ?? ''),
  };
}

/** 本机只读准备跨渠道对话接续预览、接收方披露与双侧预算评估。 @internal */
export async function prepareContinuationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: PrepareContinuationInput,
): Promise<PrepareContinuationResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'PrepareContinuation',
    {
      sessionId: req.sessionId,
      expectedSegmentId: String(req.expectedSegmentId ?? 0),
      target: {
        providerId: req.target.providerId ?? '',
        ...(req.target.accountId ? { accountId: req.target.accountId } : {}),
        harnessKind: String(req.target.harnessKind),
        modelProvider: req.target.modelProvider ?? '',
        modelId: req.target.modelId,
        harnessOptions: req.target.harnessOptions ? { ...req.target.harnessOptions } : {},
      },
      selectedHistoryAttachmentKeys: req.selectedHistoryAttachmentKeys
        ? [...req.selectedHistoryAttachmentKeys]
        : [],
      draftVersion: String(req.draftVersion ?? 0),
      draftCharCount: String(req.draftCharCount ?? 0),
      newAttachmentsBytes: String(req.newAttachmentsBytes ?? 0),
    },
  );
  return normalizePrepareContinuationResponse(res);
}

/** 按游标分页读取跨渠道对话接续净化后历史预览正文。 @internal */
export async function readContinuationPreviewViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadContinuationPreviewInput,
): Promise<ReadContinuationPreviewResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'ReadContinuationPreview',
    {
      previewId: req.previewId,
      cursor: req.cursor ?? '',
      pageSize: req.pageSize ?? 20,
    },
  );
  return normalizeReadContinuationPreviewResponse(res);
}

/** 最终显式确认后提交跨渠道对话接续（附件二进制载荷按 Proto3 JSON Base64 编码）。 @internal */
export async function commitContinuationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CommitContinuationInput,
): Promise<CommitContinuationResponse__Output> {
  const attachments = (req.attachments ?? []).map((att) => ({
    name: att.name,
    mimeType: att.mimeType ?? '',
    kind: att.kind,
    ...(att.data && att.data.byteLength > 0 ? { data: bytesToBase64(att.data) } : {}),
    localPath: att.localPath ?? '',
    sizeBytes: String(att.sizeBytes ?? att.data?.byteLength ?? 0),
    ...(att.thumbnailData && att.thumbnailData.byteLength > 0
      ? { thumbnailData: bytesToBase64(att.thumbnailData) }
      : {}),
  }));
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'CommitContinuation',
    {
      sessionId: req.sessionId,
      previewId: req.previewId,
      operationId: req.operationId,
      mode: String(req.mode),
      confirmedHistoryVersion: req.confirmedHistoryVersion,
      confirmedPurifiedContentSha256: req.confirmedPurifiedContentSha256,
      confirmedTargetRecipientFingerprint: req.confirmedTargetRecipientFingerprint,
      selectedHistoryAttachmentKeys: req.selectedHistoryAttachmentKeys
        ? [...req.selectedHistoryAttachmentKeys]
        : [],
      confirmedSummaryText: req.confirmedSummaryText ?? '',
      draftVersion: String(req.draftVersion ?? 0),
      prompt: req.prompt,
      mentions: req.mentions ? [...req.mentions] : [],
      ...(attachments.length > 0 ? { attachments } : {}),
    },
  );
  return normalizeCommitContinuationResponse(res);
}

/** 查询指定跨渠道接续操作实时状态。 @internal */
export async function getContinuationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetContinuationInput,
): Promise<GetContinuationResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'GetContinuation',
    {
      sessionId: req.sessionId,
      operationId: req.operationId,
    },
  );
  return normalizeGetContinuationResponse(res);
}

/** 取消未提交接续预览或由用户显式结束核对态释放发送权。 @internal */
export async function cancelContinuationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CancelContinuationInput,
): Promise<CancelContinuationResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.SessionService',
    'CancelContinuation',
    {
      sessionId: req.sessionId,
      previewId: req.previewId ?? '',
      operationId: req.operationId ?? '',
      abandonReconcile: Boolean(req.abandonReconcile),
    },
  );
  return normalizeCancelContinuationResponse(res);
}

// ==============================
// BackgroundService 一元 RPC（@internal）
// ==============================

/** 在远端工作区创建交互式 PTY 终端任务。 @internal */
export async function createUserTerminalViaConnect(
  endpoint: ConnectEndpointConfig,
  req: { workspaceRoot: string; shell?: string; cols: number; rows: number; title?: string },
): Promise<BackgroundTaskSummary__Output> {
  const res = await invokeConnectUnary<typeof req, { task: BackgroundTaskSummary__Output }>(
    endpoint,
    'verdor.core.v1.BackgroundService',
    'CreateUserTerminal',
    req,
  );
  return normalizeBackgroundTaskSummary(res.task);
}

/** 列出符合条件的受管后台任务与 PTY 终端（支持历史与自动化过滤）。 @internal */
export async function listBackgroundTasksViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
    includeHistorical?: boolean;
    includeAutomations?: boolean;
  },
): Promise<BackgroundTaskSummary__Output[]> {
  const body: Record<string, unknown> = {
    ...(req?.sessionId ? { sessionId: req.sessionId } : {}),
    ...(req?.workspaceRoot ? { workspaceRoot: req.workspaceRoot } : {}),
    ...(req?.scope ? { scope: req.scope } : {}),
    ...(req?.includeHistorical !== undefined ? { includeHistorical: Boolean(req.includeHistorical) } : {}),
    ...(req?.includeAutomations !== undefined ? { includeAutomations: Boolean(req.includeAutomations) } : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { tasks?: unknown[] }
  >(endpoint, 'verdor.core.v1.BackgroundService', 'ListBackgroundTasks', body);
  return Array.isArray(res.tasks)
    ? res.tasks.map((task) => normalizeBackgroundTaskSummary(task))
    : [];
}

/** 读取指定远端后台任务的历史日志分片与结构化时间线事件。 @internal */
export async function getBackgroundTaskHistoryViaConnect(
  endpoint: ConnectEndpointConfig,
  req: BackgroundTaskHistoryQuery,
): Promise<SerializedBackgroundTaskHistory> {
  const body: Record<string, unknown> = {
    taskId: req.taskId,
    ...(req.tailBytes !== undefined ? { tailBytes: String(req.tailBytes) } : {}),
    ...(req.beforeOffset !== undefined ? { beforeOffset: String(req.beforeOffset) } : {}),
    ...(req.afterOffset !== undefined ? { afterOffset: String(req.afterOffset) } : {}),
    ...(req.eventLimit !== undefined ? { eventLimit: req.eventLimit } : {}),
  };
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.BackgroundService',
    'GetBackgroundTaskHistory',
    body,
  );
  const decoded = decodeConnectBytes(res.logChunk ?? res.log_chunk);
  const logChunk = new Uint8Array(decoded.byteLength);
  if (decoded.byteLength > 0) {
    logChunk.set(decoded);
  }
  const rawEvents = res.events;
  return {
    task: res.task ? normalizeBackgroundTaskSummary(res.task) : null,
    logChunk,
    startOffset: String(res.startOffset ?? res.start_offset ?? '0'),
    endOffset: String(res.endOffset ?? res.end_offset ?? '0'),
    earliestAvailableOffset: String(
      res.earliestAvailableOffset ?? res.earliest_available_offset ?? '0',
    ),
    hasMoreBefore: Boolean(res.hasMoreBefore ?? res.has_more_before),
    events: Array.isArray(rawEvents)
      ? rawEvents.map((ev) => normalizeTaskTimelineEvent(ev))
      : [],
  };
}

/** 删除指定远端已结束后台任务的历史持久化记录与本地日志。 @internal */
export async function deleteBackgroundTaskHistoryViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
): Promise<DeleteBackgroundTaskHistoryResponse__Output> {
  const res = await invokeConnectUnary<
    { taskId: string },
    { deleted?: boolean; taskId?: string; task_id?: string }
  >(endpoint, 'verdor.core.v1.BackgroundService', 'DeleteBackgroundTaskHistory', { taskId });
  return {
    deleted: Boolean(res.deleted),
    taskId: String(res.taskId ?? res.task_id ?? taskId),
  };
}

/** 在远端会话或工作区目录中启动单命令 PTY 快捷终端（`design/0104`）。 @internal */
export async function runQuickShellViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RunQuickShellInput,
): Promise<RunQuickShellResponse__Output> {
  const body: Record<string, unknown> = {
    command: req.command,
    ...(req.sessionId ? { sessionId: req.sessionId } : {}),
    ...(req.workspaceRoot ? { workspaceRoot: req.workspaceRoot } : {}),
    ...(req.workingDir ? { workingDir: req.workingDir } : {}),
    ...(req.shellHint ? { shellHint: req.shellHint } : {}),
    ...(req.source ? { source: req.source } : {}),
    ...(req.sourceMessageId ? { sourceMessageId: req.sourceMessageId } : {}),
    ...(req.sourceBlockIndex !== undefined ? { sourceBlockIndex: req.sourceBlockIndex } : {}),
    ...(req.cols !== undefined ? { cols: req.cols } : {}),
    ...(req.rows !== undefined ? { rows: req.rows } : {}),
  };
  const res = await invokeConnectUnary<Record<string, unknown>, { task?: unknown }>(
    endpoint,
    'verdor.core.v1.BackgroundService',
    'RunQuickShell',
    body,
  );
  return {
    task: res.task ? normalizeBackgroundTaskSummary(res.task) : null,
  };
}

/** 按行窗或关键字读取远端快捷终端清洗后的完整输出文本（`design/0104`）。 @internal */
export async function getQuickShellTranscriptViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetQuickShellTranscriptInput,
): Promise<GetQuickShellTranscriptResponse__Output> {
  const hasStart = req.startLine !== undefined && req.startLine > 0;
  const hasLineCount = req.lineCount !== undefined && req.lineCount > 0;
  const body: Record<string, unknown> = {
    taskId: req.taskId,
    ...(hasStart ? { startLine: req.startLine } : {}),
    ...(hasStart && hasLineCount ? { endLine: req.startLine! + req.lineCount! - 1 } : {}),
    ...(!hasStart && hasLineCount ? { tailLines: req.lineCount } : {}),
    ...(req.grep ? { grep: req.grep } : {}),
    ...(req.maxBytes !== undefined ? { maxBytes: req.maxBytes } : {}),
  };
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.BackgroundService',
    'GetQuickShellTranscript',
    body,
  );
  return {
    taskId: String(res.taskId ?? res.task_id ?? req.taskId),
    content: String(res.content ?? ''),
    startLine: Number(res.startLine ?? res.start_line ?? 0) || 0,
    endLine: Number(res.endLine ?? res.end_line ?? 0) || 0,
    totalLines: Number(res.totalLines ?? res.total_lines ?? 0) || 0,
    totalBytes: String(res.totalBytes ?? res.total_bytes ?? '0'),
    truncated: Boolean(res.truncated),
    rawLogRolled: Boolean(res.rawLogRolled ?? res.raw_log_rolled),
    binaryOmitted: Boolean(res.binaryOmitted ?? res.binary_omitted),
    transcriptDisplayPath: String(res.transcriptDisplayPath ?? res.transcript_display_path ?? ''),
  };
}

/** 向远端 PTY 终端写入标准输入数据（UTF-8 文本或原始字节按 Proto JSON 编码）。 @internal */
export async function writePtyInputViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  data: string | Uint8Array,
): Promise<ControlBackgroundResponse__Output> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return invokeConnectUnary(endpoint, 'verdor.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    writePtyInput: { data: btoa(binary) },
  });
}

/** 调整远端 PTY 终端行列尺寸。 @internal */
export async function resizePtyViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  cols: number,
  rows: number,
): Promise<ControlBackgroundResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    resizePty: { cols, rows },
  });
}

/** 声明接管远端 PTY 视口所有权并同步视口尺寸。 @internal */
export async function claimViewportViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  cols: number,
  rows: number,
): Promise<ControlBackgroundResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    claimViewport: { cols, rows },
  });
}

/** 终止指定的远端后台任务或 PTY 终端进程。 @internal */
export async function killBackgroundTaskViaConnect(
  endpoint: ConnectEndpointConfig,
  taskId: string,
  force = false,
): Promise<ControlBackgroundResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.BackgroundService', 'ControlBackground', {
    taskId,
    killTask: { force },
  });
}

// ==============================
// WorkspaceService 与 ConfigService 一元 RPC（@internal）
// ==============================

/** 检索远端工作区中的 `@` 引用候选文件列表。 @internal */
export async function completeMentionViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
  query: string,
  limit = 20,
): Promise<MentionCandidate__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string; query: string; limit: number },
    { candidates?: MentionCandidate__Output[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'CompleteMention', {
    workspaceRoot,
    query,
    limit,
  });
  return res.candidates ?? [];
}

/** 查询远端工作区的 Git 状态摘要。 @internal */
export async function getGitStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
): Promise<GetGitStatusResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.WorkspaceService', 'GetGitStatus', {
    workspaceRoot,
  });
}

/** 列出远端工作区所属仓库的全部 Git Worktree。 @internal */
export async function listWorktreesViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
): Promise<WorktreeInfo__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string },
    { worktrees?: WorktreeInfo__Output[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ListWorktrees', { workspaceRoot });
  return res.worktrees ?? [];
}

/** 列出远端工作区、会话或虚拟项目可用的 Agent 技能清单。 @internal */
export async function listSkillsViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRootOrInput: string | ListSkillsInput,
): Promise<SkillInfo__Output[]> {
  const payload =
    typeof workspaceRootOrInput === 'string'
      ? { workspaceRoot: workspaceRootOrInput }
      : {
          workspaceRoot: workspaceRootOrInput.workspacePath ?? '',
          sessionId: workspaceRootOrInput.sessionId ?? '',
          projectId: workspaceRootOrInput.projectId ?? '',
        };
  const res = await invokeConnectUnary<
    { workspaceRoot: string; sessionId?: string; projectId?: string },
    { skills?: Partial<SkillInfo__Output>[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ListSkills', payload);
  return normalizeConnectSkillList(res.skills);
}

/** 只读预览指定已发现技能的 `SKILL.md` 正文与参考资料清单。 @internal */
export async function readSkillContentViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadSkillContentInput,
): Promise<ReadSkillContentResponse__Output> {
  const res = await invokeConnectUnary<
    {
      workspaceRoot: string;
      projectId?: string;
      sessionId?: string;
      name: string;
      scope?: string;
      resourcePath?: string;
    },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ReadSkillContent', {
    workspaceRoot: req.workspaceRoot ?? '',
    ...(req.projectId ? { projectId: req.projectId } : {}),
    ...(req.sessionId ? { sessionId: req.sessionId } : {}),
    name: req.name,
    ...(req.scope ? { scope: req.scope } : {}),
    ...(req.resourcePath ? { resourcePath: req.resourcePath } : {}),
  });
  return normalizeReadSkillContentResponse(res);
}

/** 只读扫描远端宿主机与工作区未托管的 `SKILL.md` 技能候选列表（旧版守护进程返回未实现时优雅降级）。 @internal */
export async function scanLocalSkillsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ScanLocalSkillsInput,
): Promise<ScanLocalSkillsResult> {
  if (!endpoint.baseUrl) {
    return { candidates: [] };
  }
  try {
    const res = await invokeConnectUnary<{ workspaceRoot: string }, Record<string, unknown>>(
      endpoint,
      'verdor.core.v1.WorkspaceService',
      'ScanLocalSkills',
      { workspaceRoot: req?.workspaceRoot ?? '' },
    );
    return normalizeScanLocalSkillsResponse(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err ?? '');
    if (/\bHTTP\s*(404|501)\b/i.test(message) || /\bunimplemented\b/i.test(message)) {
      return { candidates: [], unimplemented: true };
    }
    throw err;
  }
}

/** 从 Git 仓库或本地目录安全导入托管技能至远端节点。 @internal */
export async function importSkillViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ImportSkillInput,
): Promise<ImportSkillResult> {
  const res = await invokeConnectUnary<
    {
      sourceKind: string;
      sourceUri: string;
      targetScope: string;
      workspaceRoot: string;
      overwrite: boolean;
      slug: string;
    },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ImportSkill', {
    sourceKind: req.sourceKind,
    sourceUri: req.sourceUri.trim(),
    targetScope: req.targetScope ?? '',
    workspaceRoot: req.workspaceRoot ?? '',
    overwrite: Boolean(req.overwrite),
    slug: req.slug?.trim() ?? '',
  });
  return normalizeImportSkillResponse(res);
}

/** 更新远端会话动态技能开关并返回最新生效快照。 @internal */
export async function updateSessionSkillsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateSessionSkillsInput,
): Promise<UpdateSessionSkillsResult> {
  const res = await invokeConnectUnary<
    {
      sessionId: string;
      enabledSkillNames: string[];
      disabledSkillNames: string[];
    },
    { activeSkills?: Partial<SkillInfo__Output>[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'UpdateSessionSkills', {
    sessionId: req.sessionId,
    enabledSkillNames: req.enabledSkillNames ? [...req.enabledSkillNames] : [],
    disabledSkillNames: req.disabledSkillNames ? [...req.disabledSkillNames] : [],
  });
  return {
    activeSkills: normalizeConnectSkillList(res.activeSkills),
  };
}

/** 列出指定会话上下文内可用的斜杠命令清单。 @internal */
export async function listCommandsViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
): Promise<SlashCommandInfo__Output[]> {
  const res = await invokeConnectUnary<
    { sessionId: string },
    { commands?: Partial<SlashCommandInfo__Output>[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ListCommands', { sessionId });
  return Array.isArray(res.commands)
    ? res.commands.map((c) => ({
        name: String(c?.name ?? ''),
        description: String(c?.description ?? ''),
        usage: String(c?.usage ?? ''),
        available: Boolean(c?.available),
        unavailableReason: String(c?.unavailableReason ?? (c as Record<string, unknown>)?.unavailable_reason ?? ''),
        source: String(c?.source ?? ''),
      }))
    : [];
}

/** 创建隔离 Git Worktree。 @internal */
export async function createWorktreeViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateWorktreeInput,
): Promise<WorktreeInfo__Output> {
  const res = await invokeConnectUnary<CreateWorktreeInput, { worktree: WorktreeInfo__Output }>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'CreateWorktree',
    req,
  );
  return res.worktree;
}

/** 移除非主 Git Worktree。 @internal */
export async function removeWorktreeViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RemoveWorktreeInput,
): Promise<boolean> {
  const res = await invokeConnectUnary<RemoveWorktreeInput, { removed?: boolean }>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'RemoveWorktree',
    req,
  );
  return Boolean(res.removed);
}

/** 获取单个文件 Unified Diff。 @internal */
export async function getFileDiffViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetFileDiffInput,
): Promise<GetFileDiffResponse__Output> {
  return invokeConnectUnary<GetFileDiffInput, GetFileDiffResponse__Output>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'GetFileDiff',
    req,
  );
}

/** 获取单文件双侧（或未合并冲突三阶段）完整 UTF-8 原文与元信息（`design/0103`）。 @internal */
export async function getFileDiffContentsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetFileDiffContentsInput,
): Promise<GetFileDiffContentsResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'GetFileDiffContents',
    {
      workspaceRoot: req.workspaceRoot,
      relativePath: req.relativePath,
      staged: Boolean(req.staged),
      commitHash: req.commitHash ?? '',
      maxSideBytes: req.maxSideBytes ?? 0,
      parentIndex: req.parentIndex ?? 0,
      oldRelativePath: req.oldRelativePath ?? '',
    },
  );
  return normalizeGetFileDiffContentsResponse(res);
}

/** 分页查询远端工作区 Git 只读提交历史与可选引用候选（`design/0070`）。 @internal */
export async function listGitCommitsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListGitCommitsInput,
): Promise<ListGitCommitsResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'ListGitCommits',
    {
      workspaceRoot: req.workspaceRoot,
      refFilter: req.refFilter ?? '',
      searchQuery: req.searchQuery ?? '',
      pageSize: req.pageSize ?? 80,
      skip: req.skip ?? 0,
      sortOrder: toProtoGitCommitSortOrder(req.sortOrder),
    },
  );
  return normalizeListGitCommitsResponse(res);
}

/** 查询远端提交的完整元信息与变更文件清单（`design/0070`）。 @internal */
export async function getGitCommitDetailViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetGitCommitDetailInput,
): Promise<GetGitCommitDetailResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'GetGitCommitDetail',
    {
      workspaceRoot: req.workspaceRoot,
      commitHash: req.commitHash,
      parentIndex: req.parentIndex ?? 0,
    },
  );
  return normalizeGetGitCommitDetailResponse(res);
}

/** 获取远端提交内单个文件的 Unified Diff（`design/0070`）。 @internal */
export async function getGitCommitFileDiffViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetGitCommitFileDiffInput,
): Promise<GetFileDiffResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'GetGitCommitFileDiff',
    {
      workspaceRoot: req.workspaceRoot,
      commitHash: req.commitHash,
      relativePath: req.relativePath,
      parentIndex: req.parentIndex ?? 0,
      contextLines: req.contextLines ?? 3,
      maxBytes: req.maxBytes ?? 0,
      oldRelativePath: req.oldRelativePath ?? '',
    },
  );
  return normalizeGetFileDiffResponse(res);
}

/** 暂存或取消暂存工作区文件。 @internal */
export async function stageWorkspaceFilesViaConnect(
  endpoint: ConnectEndpointConfig,
  req: StageWorkspaceFilesInput,
): Promise<StageWorkspaceFilesResponse__Output> {
  return invokeConnectUnary<StageWorkspaceFilesInput, StageWorkspaceFilesResponse__Output>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'StageWorkspaceFiles',
    req,
  );
}

/** 丢弃/回滚指定工作区文件改动。 @internal */
export async function discardWorkspaceFilesViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DiscardWorkspaceFilesInput,
): Promise<DiscardWorkspaceFilesResponse__Output> {
  return invokeConnectUnary<DiscardWorkspaceFilesInput, DiscardWorkspaceFilesResponse__Output>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'DiscardWorkspaceFiles',
    req,
  );
}

/** 提交已暂存工作区变更。 @internal */
export async function commitWorkspaceChangesViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CommitWorkspaceChangesInput,
): Promise<CommitWorkspaceChangesResponse__Output> {
  return invokeConnectUnary<CommitWorkspaceChangesInput, CommitWorkspaceChangesResponse__Output>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'CommitWorkspaceChanges',
    req,
  );
}

/** 基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，`design/0067`）。 @internal */
export async function suggestCommitMessageViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SuggestCommitMessageInput,
): Promise<SuggestCommitMessageResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'SuggestCommitMessage',
    {
      workspaceRoot: req.workspaceRoot,
      projectId: req.projectId ?? '',
      mountId: req.mountId ?? '',
      locale: req.locale ?? 'zh-CN',
      preferSource: req.preferSource ?? 'auto',
    },
  );
  return {
    ok: Boolean(res?.ok),
    source: String(res?.source ?? ''),
    providerLabel: String(res?.providerLabel ?? res?.provider_label ?? ''),
    subject: String(res?.subject ?? ''),
    body: String(res?.body ?? ''),
    errorMessage: String(res?.errorMessage ?? res?.error_message ?? ''),
  };
}

/** 按层列出工作区目录内容。 @internal */
export async function listDirectoryViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListDirectoryInput,
): Promise<ListDirectoryResponse__Output> {
  const res = await invokeConnectUnary<ListDirectoryInput, Partial<ListDirectoryResponse__Output>>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'ListDirectory',
    req,
  );
  return {
    entries: res.entries ?? [],
    truncated: Boolean(res.truncated),
  };
}

interface ConnectReadFilePayload {
  textContent?: string;
  binaryData?: string | Uint8Array;
  truncated?: boolean;
  isBinary?: boolean;
  detectedMime?: string;
  totalBytes?: string | number;
  sha256?: string;
  resolvedPath?: string;
}

function normalizeConnectReadFilePayload(res: ConnectReadFilePayload): ReadWorkspaceFileResult {
  let binaryData: Uint8Array = new Uint8Array(0);
  if (res.binaryData instanceof Uint8Array) {
    binaryData = res.binaryData;
  } else if (typeof res.binaryData === 'string' && res.binaryData.length > 0) {
    const raw = globalThis.atob(res.binaryData);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    binaryData = bytes;
  }

  return {
    textContent: res.textContent ?? '',
    binaryData,
    truncated: Boolean(res.truncated),
    isBinary: Boolean(res.isBinary),
    detectedMime: res.detectedMime ?? '',
    totalBytes: Number(res.totalBytes ?? 0) || 0,
    sha256: res.sha256 ?? '',
  };
}

/** 读取工作区文件正文或白名单图像内容。 @internal */
export async function readWorkspaceFileViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadWorkspaceFileInput,
): Promise<ReadWorkspaceFileResult> {
  const res = await invokeConnectUnary<ReadWorkspaceFileInput, ConnectReadFilePayload>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'ReadWorkspaceFile',
    req,
  );
  return normalizeConnectReadFilePayload(res);
}

/** 在工作区边界内安全写回文本文件（支持乐观锁冲突检测、缺失创建与强制覆盖）。 @internal */
export async function writeWorkspaceFileViaConnect(
  endpoint: ConnectEndpointConfig,
  req: WriteWorkspaceFileInput,
): Promise<WriteWorkspaceFileResult> {
  const res = await invokeConnectUnary<
    {
      workspaceRoot: string;
      relativePath: string;
      textContent: string;
      expectedSha256?: string;
      createIfMissing?: boolean;
      forceOverwrite?: boolean;
    },
    {
      totalBytes?: string | number;
      total_bytes?: string | number;
      sha256?: string;
      modTimeUnixMs?: string | number;
      mod_time_unix_ms?: string | number;
      conflict?: boolean;
      latestTextContent?: string;
      latest_text_content?: string;
      latestSha256?: string;
      latest_sha256?: string;
    }
  >(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'WriteWorkspaceFile',
    {
      workspaceRoot: req.workspaceRoot,
      relativePath: req.relativePath,
      textContent: req.textContent,
      ...(req.expectedSha256 !== undefined ? { expectedSha256: req.expectedSha256 } : {}),
      ...(req.createIfMissing !== undefined ? { createIfMissing: Boolean(req.createIfMissing) } : {}),
      ...(req.forceOverwrite !== undefined ? { forceOverwrite: Boolean(req.forceOverwrite) } : {}),
    },
  );
  return {
    totalBytes: Number(res.totalBytes ?? res.total_bytes ?? 0) || 0,
    sha256: res.sha256 ?? '',
    modTimeUnixMs: Number(res.modTimeUnixMs ?? res.mod_time_unix_ms ?? 0) || 0,
    conflict: Boolean(res.conflict),
    latestTextContent: res.latestTextContent ?? res.latest_text_content ?? '',
    latestSha256: res.latestSha256 ?? res.latest_sha256 ?? '',
  };
}

/** 读取工作区之外受控常规外部文件的只读正文或白名单图像内容。 @internal */
export async function readExternalFileViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadExternalFileInput,
): Promise<ReadExternalFileResult> {
  const res = await invokeConnectUnary<ReadExternalFileInput, ConnectReadFilePayload>(
    endpoint,
    'verdor.core.v1.WorkspaceService',
    'ReadExternalFile',
    req,
  );
  return {
    ...normalizeConnectReadFilePayload(res),
    resolvedPath: res.resolvedPath ?? '',
  };
}

/** 注册工作区展开目录变更监听。 @internal */
export async function watchWorkspaceDirsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: WatchWorkspaceDirsInput,
): Promise<WatchWorkspaceDirsResponse__Output> {
  const res = await invokeConnectUnary<
    WatchWorkspaceDirsInput,
    Partial<WatchWorkspaceDirsResponse__Output>
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'WatchWorkspaceDirs', req);
  return {
    watchedCount: res.watchedCount ?? 0,
    truncated: Boolean(res.truncated),
    workspaceRoot: res.workspaceRoot ?? '',
  };
}

/** 获取脱敏后的远端守护进程配置摘要。 @internal */
export async function getConfigSummaryViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetConfigSummaryResponse__Output> {
  const res = await invokeConnectUnary<
    Record<string, never>,
    Partial<GetConfigSummaryResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'GetConfigSummary', {});
  return normalizeConnectConfigSummary(res);
}

function serializeConnectModelDefinition(model: ModelDefinitionInput): Record<string, unknown> {
  return {
    id: model.id,
    name: model.name ?? '',
    reasoning: Boolean(model.reasoning),
    input: model.input ? [...model.input] : [],
    contextWindow: model.contextWindow !== undefined ? String(model.contextWindow) : '0',
    maxTokens: model.maxTokens !== undefined ? String(model.maxTokens) : '0',
    ...(model.cost
      ? {
          cost: {
            input: model.cost.input ?? 0,
            output: model.cost.output ?? 0,
            cacheRead: model.cost.cacheRead ?? 0,
            cacheWrite: model.cost.cacheWrite ?? 0,
          },
        }
      : {}),
    api: model.api ?? '',
    baseUrl: model.baseUrl ?? '',
    output: model.output ? [...model.output] : [],
    attachment: Boolean(model.attachment),
    toolCall: Boolean(model.toolCall),
    structuredOutput: Boolean(model.structuredOutput),
    reasoningEfforts: model.reasoningEfforts ? [...model.reasoningEfforts] : [],
    inputLimit: model.inputLimit !== undefined ? String(model.inputLimit) : '0',
    status: model.status ?? '',
    canonicalId: model.canonicalId ?? '',
    catalogRef: model.catalogRef ?? '',
    matchSource: model.matchSource ?? '',
    cachedContextWindow:
      model.cachedContextWindow !== undefined ? String(model.cachedContextWindow) : '0',
  };
}

/** 更新远端全局默认模型、思考深度与 Bamboo 平台内置高阶能力配置。 @internal */
export async function updateSettingsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateSettingsInput,
): Promise<GetConfigSummaryResponse__Output> {
  const payload: Record<string, unknown> = {
    ...(req.defaultProvider !== undefined ? { defaultProvider: req.defaultProvider } : {}),
    ...(req.defaultModel !== undefined ? { defaultModel: req.defaultModel } : {}),
    ...(req.defaultThinkingLevel !== undefined
      ? { defaultThinkingLevel: req.defaultThinkingLevel }
      : {}),
    ...(req.locale !== undefined ? { locale: req.locale } : {}),
    ...(req.directListenAddr !== undefined ? { directListenAddr: req.directListenAddr } : {}),
    ...(req.directEnabled !== undefined ? { directEnabled: req.directEnabled } : {}),
    ...(req.directAutoEnabled !== undefined ? { directAutoEnabled: req.directAutoEnabled } : {}),
    ...(req.directAllowPublicWan !== undefined
      ? { directAllowPublicWan: req.directAllowPublicWan }
      : {}),
    ...(req.directAdvertiseEndpointsToHub !== undefined
      ? { directAdvertiseEndpointsToHub: req.directAdvertiseEndpointsToHub }
      : {}),
    ...(req.directLanBeaconEnabled !== undefined
      ? { directLanBeaconEnabled: req.directLanBeaconEnabled }
      : {}),
    ...(req.directAdvertiseAddrs !== undefined
      ? { directAdvertiseAddrs: { addrs: [...req.directAdvertiseAddrs] } }
      : {}),
    ...(req.hubEndpoint !== undefined ? { hubEndpoint: req.hubEndpoint } : {}),
    ...(req.socketPath !== undefined ? { socketPath: req.socketPath } : {}),
    ...(req.updateChannel !== undefined ? { updateChannel: req.updateChannel } : {}),
    ...(req.mergeSteering !== undefined ? { mergeSteering: req.mergeSteering } : {}),
    ...(req.mergeFollowUp !== undefined ? { mergeFollowUp: req.mergeFollowUp } : {}),
    ...archiveSettingsPatch(req),
    ...(req.maxRollbackCheckpoints !== undefined
      ? { maxRollbackCheckpoints: req.maxRollbackCheckpoints }
      : {}),
    ...(req.allowBrowserInternalCookies !== undefined
      ? { allowBrowserInternalCookies: req.allowBrowserInternalCookies }
      : {}),
    ...(req.browserUseEnabled !== undefined
      ? { browserUseEnabled: req.browserUseEnabled }
      : {}),
    ...(req.enableFullCdpAccess !== undefined
      ? { enableFullCdpAccess: req.enableFullCdpAccess }
      : {}),
    ...(req.browserUseAllowedDomains !== undefined
      ? { browserUseAllowedDomains: { hosts: [...req.browserUseAllowedDomains] } }
      : {}),
    ...(req.computerUseEnabled !== undefined
      ? { computerUseEnabled: req.computerUseEnabled }
      : {}),
    ...(req.computerUseImagesEnabled !== undefined
      ? { computerUseImagesEnabled: req.computerUseImagesEnabled }
      : {}),
    ...(req.computerUseAllowedApps !== undefined
      ? { computerUseAllowedApps: { appIds: [...req.computerUseAllowedApps] } }
      : {}),
    ...(req.bambooCapabilities !== undefined && req.bambooCapabilities !== null
      ? {
          bambooCapabilities: {
            enabled: Boolean(req.bambooCapabilities.enabled),
            providerId: req.bambooCapabilities.providerId ?? '',
            modelId: req.bambooCapabilities.modelId ?? '',
            thinkingLevel: req.bambooCapabilities.thinkingLevel ?? '',
            features: req.bambooCapabilities.features ? { ...req.bambooCapabilities.features } : {},
            ...(req.bambooCapabilities.outputLocale !== undefined
              ? { outputLocale: req.bambooCapabilities.outputLocale }
              : {}),
          },
        }
      : {}),
    ...(req.marketplace !== undefined
      ? {
          marketplace: {
            ...(req.marketplace.pluginsEnabled !== undefined
              ? { pluginsEnabled: req.marketplace.pluginsEnabled }
              : {}),
            ...(req.marketplace.autoUseGlobal !== undefined
              ? { autoUseGlobal: req.marketplace.autoUseGlobal }
              : {}),
            ...(req.marketplace.discoveryTrustMode !== undefined
              ? { discoveryTrustMode: req.marketplace.discoveryTrustMode }
              : {}),
            ...(req.marketplace.autoDiscoverWorkspace !== undefined
              ? { autoDiscoverWorkspace: req.marketplace.autoDiscoverWorkspace }
              : {}),
            ...(req.marketplace.builtinMarketEnabled !== undefined
              ? { builtinMarketEnabled: req.marketplace.builtinMarketEnabled }
              : {}),
            ...(req.marketplace.autoLocalMarkets !== undefined
              ? { autoLocalMarkets: req.marketplace.autoLocalMarkets }
              : {}),
            ...(req.marketplace.localMarketProviders !== undefined
              ? {
                  localMarketProviders: {
                    ...(req.marketplace.localMarketProviders.claudeCode !== undefined
                      ? { claudeCode: req.marketplace.localMarketProviders.claudeCode }
                      : {}),
                    ...(req.marketplace.localMarketProviders.codex !== undefined
                      ? { codex: req.marketplace.localMarketProviders.codex }
                      : {}),
                  },
                }
              : {}),
            ...(req.marketplace.autoCheckUpdates !== undefined
              ? { autoCheckUpdates: req.marketplace.autoCheckUpdates }
              : {}),
            ...(req.marketplace.agentsEcosystem !== undefined
              ? {
                  agentsEcosystem: {
                    ...(req.marketplace.agentsEcosystem.enabled !== undefined
                      ? { enabled: req.marketplace.agentsEcosystem.enabled }
                      : {}),
                    ...(req.marketplace.agentsEcosystem.skills !== undefined
                      ? { skills: req.marketplace.agentsEcosystem.skills }
                      : {}),
                    ...(req.marketplace.agentsEcosystem.plugins !== undefined
                      ? { plugins: req.marketplace.agentsEcosystem.plugins }
                      : {}),
                    ...(req.marketplace.agentsEcosystem.mcp !== undefined
                      ? { mcp: req.marketplace.agentsEcosystem.mcp }
                      : {}),
                  },
                }
              : {}),
            ...(req.marketplace.claudeEcosystem !== undefined
              ? {
                  claudeEcosystem: {
                    ...(req.marketplace.claudeEcosystem.enabled !== undefined
                      ? { enabled: req.marketplace.claudeEcosystem.enabled }
                      : {}),
                    ...(req.marketplace.claudeEcosystem.skills !== undefined
                      ? { skills: req.marketplace.claudeEcosystem.skills }
                      : {}),
                    ...(req.marketplace.claudeEcosystem.plugins !== undefined
                      ? { plugins: req.marketplace.claudeEcosystem.plugins }
                      : {}),
                    ...(req.marketplace.claudeEcosystem.mcp !== undefined
                      ? { mcp: req.marketplace.claudeEcosystem.mcp }
                      : {}),
                  },
                }
              : {}),
            ...(req.marketplace.codexEcosystem !== undefined
              ? {
                  codexEcosystem: {
                    ...(req.marketplace.codexEcosystem.enabled !== undefined
                      ? { enabled: req.marketplace.codexEcosystem.enabled }
                      : {}),
                    ...(req.marketplace.codexEcosystem.skills !== undefined
                      ? { skills: req.marketplace.codexEcosystem.skills }
                      : {}),
                    ...(req.marketplace.codexEcosystem.plugins !== undefined
                      ? { plugins: req.marketplace.codexEcosystem.plugins }
                      : {}),
                    ...(req.marketplace.codexEcosystem.mcp !== undefined
                      ? { mcp: req.marketplace.codexEcosystem.mcp }
                      : {}),
                  },
                }
              : {}),
            ...(req.marketplace.customDiscoveryDirs !== undefined
              ? { customDiscoveryDirs: { dirs: [...req.marketplace.customDiscoveryDirs] } }
              : {}),
          },
        }
      : {}),
    ...(req.networkProxy !== undefined
      ? { networkProxy: serializeConnectNetworkProxyPatch(req.networkProxy) }
      : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { summary?: Partial<GetConfigSummaryResponse__Output> }
  >(endpoint, 'verdor.core.v1.ConfigService', 'UpdateSettings', payload);
  if (!res.summary) {
    throw new Error('UpdateSettings 返回空配置摘要');
  }
  return normalizeConnectConfigSummary(res.summary);
}

/** 新增或更新远端模型服务商端点与模型列表配置。 @internal */
export async function upsertModelProviderViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpsertModelProviderInput,
): Promise<ModelProviderSummary__Output> {
  const payload: Record<string, unknown> = {
    providerId: req.providerId,
    baseUrl: req.baseUrl ?? '',
    api: req.api ?? '',
    headers: req.headers ? { ...req.headers } : {},
    models: (req.models ?? []).map(serializeConnectModelDefinition),
    displayName: req.displayName ?? '',
    presetId: req.presetId ?? '',
    authOptional: Boolean(req.authOptional),
    ...(req.inlineApiKey?.apiKey ? { inlineApiKey: { apiKey: req.inlineApiKey.apiKey } } : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { provider?: Partial<ModelProviderSummary__Output> }
  >(endpoint, 'verdor.core.v1.ConfigService', 'UpsertModelProvider', payload);
  if (!res.provider) {
    throw new Error('UpsertModelProvider 返回空服务商摘要');
  }
  return normalizeModelProviderSummary(res.provider);
}

/** 删除远端指定模型服务商及其关联凭据。 @internal */
export async function deleteModelProviderViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteModelProviderInput,
): Promise<DeleteModelProviderResponse__Output> {
  const res = await invokeConnectUnary<
    { providerId: string; deleteAuth: boolean },
    Partial<DeleteModelProviderResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'DeleteModelProvider', {
    providerId: req.providerId,
    deleteAuth: req.deleteAuth ?? true,
  });
  return normalizeDeleteModelProviderResponse(res);
}

/** Write-Only 单向写入远端模型服务商凭据（不落盘浏览器存储、仅返回脱敏掩码）。 @internal */
export async function setProviderAuthViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SetProviderAuthInput,
): Promise<SetProviderAuthResponse__Output> {
  const payload: Record<string, unknown> = {
    providerId: req.providerId,
    ...(req.apiKey !== undefined ? { apiKey: { apiKey: req.apiKey } } : {}),
    ...(req.oauth !== undefined
      ? {
          oauth: {
            accessToken: req.oauth.accessToken,
            refreshToken: req.oauth.refreshToken ?? '',
            expiresUnixMs:
              req.oauth.expiresUnixMs !== undefined ? String(req.oauth.expiresUnixMs) : '0',
            extra: req.oauth.extra ? { ...req.oauth.extra } : {},
          },
        }
      : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Partial<SetProviderAuthResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'SetProviderAuth', payload);
  return normalizeSetProviderAuthResponse(res);
}

/** 清除远端指定模型服务商已保存凭据。 @internal */
export async function deleteProviderAuthViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteProviderAuthInput,
): Promise<DeleteProviderAuthResponse__Output> {
  const res = await invokeConnectUnary<
    { providerId: string },
    Partial<DeleteProviderAuthResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'DeleteProviderAuth', {
    providerId: req.providerId,
  });
  return normalizeDeleteProviderAuthResponse(res);
}

/** 按协议方言发起远端服务商连通测速（支持草稿一次性试测）。 @internal */
export async function testProviderConnectionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: TestProviderConnectionInput,
): Promise<TestProviderConnectionResponse__Output> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Partial<TestProviderConnectionResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'TestProviderConnection', {
    providerId: req.providerId ?? '',
    modelId: req.modelId ?? '',
    baseUrl: req.baseUrl ?? '',
    api: req.api ?? '',
    headers: req.headers ? { ...req.headers } : {},
    ephemeralApiKey: req.ephemeralApiKey ?? '',
    authOptional: Boolean(req.authOptional),
  });
  return normalizeTestProviderConnectionResponse(res);
}

/** 对远端已配置高阶能力模型发起最小真实 Complete 试测（`design/0067`）。 @internal */
export async function testCapabilityModelViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: TestCapabilityModelInput,
): Promise<TestCapabilityModelResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'TestCapabilityModel',
    {
      providerId: req?.providerId ?? '',
      modelId: req?.modelId ?? '',
    },
  );
  return {
    ok: Boolean(res?.ok),
    latencyMs: String(res?.latencyMs ?? res?.latency_ms ?? '0'),
    providerId: String(res?.providerId ?? res?.provider_id ?? ''),
    modelId: String(res?.modelId ?? res?.model_id ?? ''),
    errorCode: String(res?.errorCode ?? res?.error_code ?? ''),
    message: String(res?.message ?? ''),
    detail: String(res?.detail ?? ''),
  };
}

/** 读取远端平台内置高阶能力实时状态与最近 20 条脱敏调用记录（`design/0067`）。 @internal */
export async function getPlatformAICapabilityStatusViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetPlatformAICapabilityStatusResponse__Output> {
  const res = await invokeConnectUnary<Record<string, never>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'GetPlatformAICapabilityStatus',
    {},
  );
  const rawFeatures = res?.supportedFeatures ?? res?.supported_features;
  const rawActivities = res?.recentActivities ?? res?.recent_activities;
  return {
    enabled: Boolean(res?.enabled),
    modelReady: Boolean(res?.modelReady ?? res?.model_ready),
    providerId: String(res?.providerId ?? res?.provider_id ?? ''),
    modelId: String(res?.modelId ?? res?.model_id ?? ''),
    supportedFeatures: Array.isArray(rawFeatures) ? rawFeatures.map(String) : [],
    recentActivities: Array.isArray(rawActivities)
      ? rawActivities.map(normalizeConnectPlatformAIActivity)
      : [],
  };
}

/** 按协议方言在线拉取远端服务商可用模型列表。 @internal */
export async function fetchProviderModelsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: FetchProviderModelsInput,
): Promise<FetchProviderModelsResponse__Output> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Partial<FetchProviderModelsResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'FetchProviderModels', {
    providerId: req.providerId ?? '',
    baseUrl: req.baseUrl ?? '',
    api: req.api ?? '',
    headers: req.headers ? { ...req.headers } : {},
    ephemeralApiKey: req.ephemeralApiKey ?? '',
    authOptional: Boolean(req.authOptional),
  });
  return normalizeFetchProviderModelsResponse(res);
}

/** 获取远端内置预置模型服务商模板清单；旧版服务未实现时自动回退内置默认模板。 @internal */
export async function listProviderPresetsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<ProviderPreset__Output[]> {
  try {
    const res = await invokeConnectUnary<
      Record<string, never>,
      { presets?: Partial<ProviderPreset__Output>[] }
    >(endpoint, 'verdor.core.v1.ConfigService', 'ListProviderPresets', {});
    const list = normalizeProviderPresetList(res.presets);
    return list.length > 0 ? list : [...DEFAULT_PROVIDER_PRESETS];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\bHTTP\s*(404|501)\b/i.test(message) || /unimplemented/i.test(message)) {
      return [...DEFAULT_PROVIDER_PRESETS];
    }
    throw err;
  }
}

/** 批量解析模型元信息；旧版守护进程返回 HTTP 404/501 或 `unimplemented` 时按主机缓存并安全降级。 @internal */
export async function resolveModelMetadataViaConnect(
  endpoint: ConnectEndpointConfig,
  unimplementedHosts: Set<string>,
  req: ResolveModelMetadataInput,
): Promise<ResolveModelMetadataResponse__Output> {
  const queries = (req?.queries ?? [])
    .filter((q) => Boolean(q?.modelId?.trim()))
    .map((q) => ({
      providerId: q.providerId?.trim() ?? '',
      modelId: q.modelId.trim(),
      accountId: q.accountId?.trim() ?? '',
    }));
  if (queries.length === 0 && !req?.refreshCatalog) {
    return normalizeResolveModelMetadataResponse(undefined);
  }
  const hostKey = getEndpointHostCacheKey(endpoint) || '__default__';
  if (unimplementedHosts.has(hostKey)) {
    return createUnimplementedResolveModelMetadataResponse();
  }
  try {
    const res = await invokeConnectUnary<
      Record<string, unknown>,
      Partial<ResolveModelMetadataResponse__Output>
    >(endpoint, 'verdor.core.v1.ConfigService', 'ResolveModelMetadata', {
      queries,
      ...(req.refreshCatalog !== undefined ? { refreshCatalog: req.refreshCatalog } : {}),
    });
    return normalizeResolveModelMetadataResponse(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\bHTTP\s*(404|501)\b/i.test(message) || /unimplemented/i.test(message)) {
      unimplementedHosts.add(hostKey);
      return createUnimplementedResolveModelMetadataResponse();
    }
    throw err;
  }
}

/** 更新远端节点指定执行引擎（Harness）的非敏感配置项（含隔离模式切换）。 @internal */
export async function updateHarnessConfigViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateHarnessConfigInput,
): Promise<HarnessConfigSummary__Output> {
  const payload: Record<string, unknown> = {
    kind: req.kind,
    ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
    ...(req.binaryPath !== undefined ? { binaryPath: req.binaryPath } : {}),
    ...(req.defaultPermissionMode !== undefined
      ? { defaultPermissionMode: req.defaultPermissionMode }
      : {}),
    ...(req.injectVerdorApi !== undefined ? { injectVerdorApi: req.injectVerdorApi } : {}),
    ...(req.options !== undefined ? { options: { ...req.options } } : {}),
    ...(req.isolationMode !== undefined
      ? { isolationMode: encodeHarnessIsolationModeToProto(req.isolationMode) }
      : {}),
    ...(req.providerId ? { providerId: req.providerId } : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { harness?: Partial<HarnessConfigSummary__Output> }
  >(endpoint, 'verdor.core.v1.ConfigService', 'UpdateHarnessConfig', payload);
  if (!res.harness) {
    throw new Error('UpdateHarnessConfig 返回空 Harness 配置摘要');
  }
  return normalizeConnectHarnessConfigSummary(res.harness);
}

/** 列举远端节点指定外部引擎全部多账号列表（`design/0068`）。 @internal */
export async function listHarnessAccountsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').ListHarnessAccountsInput,
): Promise<import('@shared/types/index').ListHarnessAccountsResponse__Output> {
  const { normalizeListHarnessAccountsResponse } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'ListHarnessAccounts',
    { providerId: req.providerId },
  );
  return normalizeListHarnessAccountsResponse(res);
}

/** 为远端节点外部引擎新建独立受管账号（`design/0068`）。 @internal */
export async function createHarnessAccountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').CreateHarnessAccountInput,
): Promise<import('@shared/types/index').CreateHarnessAccountResponse__Output> {
  const { normalizeHarnessAccountSummary } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, { account?: Record<string, unknown> }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'CreateHarnessAccount',
    {
      providerId: req.providerId,
      label: req.label,
      ...(req.kind ? { kind: req.kind } : {}),
      ...(req.authMode ? { authMode: req.authMode } : {}),
      ...(req.env ? { env: { ...req.env } } : {}),
      copyModelsTemplate: Boolean(req.copyModelsTemplate),
      setAsDefault: Boolean(req.setAsDefault),
    },
  );
  return {
    account: res.account ? normalizeHarnessAccountSummary(res.account) : null,
  };
}

/** 增量更新远端节点外部引擎账号配置（`design/0068`）。 @internal */
export async function updateHarnessAccountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').UpdateHarnessAccountInput,
): Promise<import('@shared/types/index').UpdateHarnessAccountResponse__Output> {
  const { normalizeHarnessAccountSummary } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, { account?: Record<string, unknown> }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'UpdateHarnessAccount',
    {
      providerId: req.providerId,
      accountId: req.accountId,
      ...(req.label !== undefined ? { label: req.label } : {}),
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.env ? { env: { ...req.env } } : {}),
      ...(req.clearEnvKeys ? { clearEnvKeys: [...req.clearEnvKeys] } : {}),
    },
  );
  return {
    account: res.account ? normalizeHarnessAccountSummary(res.account) : null,
  };
}

/** 删除远端节点外部引擎受管账号（`design/0068`）。 @internal */
export async function deleteHarnessAccountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').DeleteHarnessAccountInput,
): Promise<import('@shared/types/index').DeleteHarnessAccountResponse__Output> {
  const { normalizeDeleteHarnessAccountResponse } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'DeleteHarnessAccount',
    {
      providerId: req.providerId,
      accountId: req.accountId,
      acknowledgeHistorySessions: Boolean(req.acknowledgeHistorySessions),
    },
  );
  return normalizeDeleteHarnessAccountResponse(res);
}

/** 切换远端节点外部引擎默认建会账号（`design/0068`）。 @internal */
export async function setDefaultHarnessAccountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').SetDefaultHarnessAccountInput,
): Promise<import('@shared/types/index').SetDefaultHarnessAccountResponse__Output> {
  const { normalizeSetDefaultHarnessAccountResponse } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'SetDefaultHarnessAccount',
    {
      providerId: req.providerId,
      accountId: req.accountId,
    },
  );
  return normalizeSetDefaultHarnessAccountResponse(res);
}

/** 读取远端节点指定外部引擎与账号的原生第三方模型配置（BUG 0160）。 @internal */
export async function getHarnessThirdPartyModelsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').GetHarnessThirdPartyModelsInput,
): Promise<import('@shared/types/index').GetHarnessThirdPartyModelsResponse__Output> {
  const { normalizeHarnessThirdPartyModelsConfig } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, { config?: Record<string, unknown> }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'GetHarnessThirdPartyModels',
    {
      providerId: req.providerId,
      ...(req.accountId ? { accountId: req.accountId } : {}),
    },
  );
  return {
    config: res.config ? normalizeHarnessThirdPartyModelsConfig(res.config) : null,
  };
}

/** 双向同步写回远端节点外部引擎原生第三方模型配置（BUG 0160）。 @internal */
export async function saveHarnessThirdPartyModelsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').SaveHarnessThirdPartyModelsInput,
): Promise<import('@shared/types/index').SaveHarnessThirdPartyModelsResponse__Output> {
  const { normalizeHarnessThirdPartyModelsConfig } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, { config?: Record<string, unknown> }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'SaveHarnessThirdPartyModels',
    {
      providerId: req.providerId,
      ...(req.accountId ? { accountId: req.accountId } : {}),
      activeProviderId: req.activeProviderId ?? '',
      defaultModel: req.defaultModel ?? '',
      providers: (req.providers ?? []).map((p) => ({
        id: p.id,
        displayName: p.displayName ?? '',
        baseUrl: p.baseUrl ?? '',
        envKey: p.envKey ?? '',
        wireApi: p.wireApi ?? '',
        requiresOpenaiAuth: Boolean(p.requiresOpenaiAuth),
        inlineToken: p.inlineToken ?? '',
        clearInlineToken: Boolean(p.clearInlineToken),
      })),
      models: (req.models ?? []).map((m) => ({
        modelId: m.modelId,
        displayName: m.displayName ?? '',
        providerId: m.providerId ?? '',
        profileName: m.profileName ?? '',
        isDefault: Boolean(m.isDefault),
        reasoningEffort: m.reasoningEffort ?? '',
        description: m.description ?? '',
        contextWindow: m.contextWindow !== undefined ? String(m.contextWindow) : '0',
      })),
      ...(req.claudeSlots
        ? {
            claudeSlots: {
              sonnetModel: req.claudeSlots.sonnetModel ?? '',
              opusModel: req.claudeSlots.opusModel ?? '',
              haikuModel: req.claudeSlots.haikuModel ?? '',
              smallFastModel: req.claudeSlots.smallFastModel ?? '',
              customModelOption: req.claudeSlots.customModelOption ?? '',
              customModelOptionName: req.claudeSlots.customModelOptionName ?? '',
            },
          }
        : {}),
      authTokenEnvKey: req.authTokenEnvKey ?? '',
    },
  );
  return {
    config: res.config ? normalizeHarnessThirdPartyModelsConfig(res.config) : null,
  };
}

/** 在远端节点标准模型目录缓存中检索与计算推荐映射候选（`design/0069`）。 @internal */
export async function searchModelCatalogViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').SearchModelCatalogInput,
): Promise<import('@shared/types/index').SearchModelCatalogResponse__Output> {
  const { normalizeSearchModelCatalogResponse } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'SearchModelCatalog',
    {
      query: req?.query ?? '',
      hintProviderId: req?.hintProviderId ?? '',
      hintModelId: req?.hintModelId ?? '',
      ...(req?.limit !== undefined ? { limit: req.limit } : {}),
    },
  );
  return normalizeSearchModelCatalogResponse(res);
}

/** 聚合返回远端节点各引擎未识别上下文模型与已登记映射台账（`design/0069`）。 @internal */
export async function listModelRegistryOverviewViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<import('@shared/types/index').ListModelRegistryOverviewResponse__Output> {
  const { normalizeListModelRegistryOverviewResponse } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'ListModelRegistryOverview',
    {},
  );
  return normalizeListModelRegistryOverviewResponse(res);
}

/** 新增或更新远端节点模型上下文/标准目录映射绑定（`design/0069`）。 @internal */
export async function upsertModelCatalogBindingViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').UpsertModelCatalogBindingInput,
): Promise<import('@shared/types/index').UpsertModelCatalogBindingResponse__Output> {
  const { normalizeModelCatalogBinding } = await import('@shared/types/index');
  const res = await invokeConnectUnary<Record<string, unknown>, { binding?: Record<string, unknown> }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'UpsertModelCatalogBinding',
    {
      binding: {
        bindingId: req.bindingId ?? '',
        scopeProviderId: req.scopeProviderId ?? '',
        accountId: req.accountId ?? '',
        modelId: req.modelId,
        displayName: req.displayName ?? '',
        catalogRef: req.catalogRef ?? '',
        contextWindow: req.contextWindow !== undefined ? String(req.contextWindow) : '0',
      },
    },
  );
  return {
    binding: res.binding ? normalizeModelCatalogBinding(res.binding) : null,
  };
}

/** 移除远端节点指定模型上下文/标准目录映射绑定（`design/0069`）。 @internal */
export async function deleteModelCatalogBindingViaConnect(
  endpoint: ConnectEndpointConfig,
  req: import('@shared/types/index').DeleteModelCatalogBindingInput,
): Promise<import('@shared/types/index').DeleteModelCatalogBindingResponse__Output> {
  const res = await invokeConnectUnary<Record<string, unknown>, { deleted?: boolean }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'DeleteModelCatalogBinding',
    { bindingId: req.bindingId },
  );
  return { deleted: Boolean(res?.deleted) };
}

/** 新增或更新远端节点自定义外部编码助手（脱敏仅回传 `envKeys`）。 @internal */
export async function upsertCustomAcpProviderViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpsertCustomAcpProviderInput,
): Promise<CustomAcpProviderSummary__Output> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { provider?: Partial<CustomAcpProviderSummary__Output> }
  >(endpoint, 'verdor.core.v1.ConfigService', 'UpsertCustomAcpProvider', {
    slug: req.slug,
    displayName: req.displayName,
    command: req.command,
    args: req.args ? [...req.args] : [],
    env: req.env ? { ...req.env } : {},
    unsetEnvKeys: req.unsetEnvKeys ? [...req.unsetEnvKeys] : [],
    allowMultiplexing: Boolean(req.allowMultiplexing),
    enabled: req.enabled ?? true,
  });
  if (!res.provider) {
    throw new Error('UpsertCustomAcpProvider 返回空配置摘要');
  }
  return normalizeCustomAcpProviderSummary(res.provider);
}

/** 删除远端节点指定自定义外部编码助手。 @internal */
export async function deleteCustomAcpProviderViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteCustomAcpProviderInput,
): Promise<DeleteCustomAcpProviderResponse__Output> {
  const res = await invokeConnectUnary<
    { providerId: string },
    Partial<DeleteCustomAcpProviderResponse__Output>
  >(endpoint, 'verdor.core.v1.ConfigService', 'DeleteCustomAcpProvider', {
    providerId: req.providerId,
  });
  return normalizeDeleteCustomAcpProviderResponse(res);
}

/** 列举远端节点全部 MCP 服务器实时连通态与工具摘要。 @internal */
export async function listMcpServersViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<McpServerSummaryDto[]> {
  const res = await invokeConnectUnary<
    Record<string, never>,
    { servers?: unknown[] }
  >(endpoint, 'verdor.core.v1.ConfigService', 'ListMcpServers', {});
  return Array.isArray(res.servers) ? res.servers.map(normalizeMcpServerSummary) : [];
}

/** 新增或局部更新远端自定义 MCP 服务器配置。 @internal */
export async function upsertMcpServerViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpsertMcpServerInput,
): Promise<McpServerSummaryDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, { server?: unknown }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'UpsertMcpServer',
    {
      name: req.name.trim(),
      transport: req.transport,
      command: req.command ?? '',
      args: req.args ? [...req.args] : [],
      url: req.url ?? '',
      env: req.env ? { ...req.env } : {},
      unsetEnvKeys: req.unsetEnvKeys ? [...req.unsetEnvKeys] : [],
      headers: req.headers ? { ...req.headers } : {},
      unsetHeaderKeys: req.unsetHeaderKeys ? [...req.unsetHeaderKeys] : [],
      enabled: req.enabled ?? true,
    },
  );
  if (!res.server) {
    throw new Error('UpsertMcpServer 返回空服务摘要');
  }
  return normalizeMcpServerSummary(res.server);
}

/** 删除远端自定义 MCP 服务器配置。 @internal */
export async function deleteMcpServerViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteMcpServerInput,
): Promise<DeleteMcpServerResult> {
  const res = await invokeConnectUnary<
    { name: string },
    { deleted?: boolean; name?: string }
  >(endpoint, 'verdor.core.v1.ConfigService', 'DeleteMcpServer', {
    name: req.name.trim(),
  });
  return {
    deleted: Boolean(res.deleted),
    name: typeof res.name === 'string' && res.name ? res.name : req.name.trim(),
  };
}

/** 启停远端自定义 MCP 服务器。 @internal */
export async function setMcpServerEnabledViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SetMcpServerEnabledInput,
): Promise<McpServerSummaryDto> {
  const res = await invokeConnectUnary<
    { name: string; enabled: boolean },
    { server?: unknown }
  >(endpoint, 'verdor.core.v1.ConfigService', 'SetMcpServerEnabled', {
    name: req.name.trim(),
    enabled: Boolean(req.enabled),
  });
  if (!res.server) {
    throw new Error('SetMcpServerEnabled 返回空服务摘要');
  }
  return normalizeMcpServerSummary(res.server);
}

/** 触发远端指定 MCP 服务器强制重连与工具重载。 @internal */
export async function reconnectMcpServerViaConnect(
  endpoint: ConnectEndpointConfig,
  name: string,
): Promise<McpServerSummaryDto> {
  const res = await invokeConnectUnary<{ name: string }, { server?: unknown }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'ReconnectMcpServer',
    { name: name.trim() },
  );
  if (!res.server) {
    throw new Error('ReconnectMcpServer 返回空服务摘要');
  }
  return normalizeMcpServerSummary(res.server);
}

function serializeConnectProxyEndpoint(
  ep: ProxyEndpointDto | null | undefined,
): Record<string, unknown> {
  if (!ep) {
    return { protocol: '', host: '', port: 0 };
  }
  return {
    protocol: ep.protocol,
    host: ep.host,
    port: ep.port,
  };
}

function serializeConnectNetworkProxyPatch(
  patch: NetworkProxySettingsPatchInput,
): Record<string, unknown> {
  return {
    ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
    ...(patch.usePerProtocol !== undefined ? { usePerProtocol: patch.usePerProtocol } : {}),
    ...(patch.unified !== undefined ? { unified: serializeConnectProxyEndpoint(patch.unified) } : {}),
    ...(patch.http !== undefined ? { http: serializeConnectProxyEndpoint(patch.http) } : {}),
    ...(patch.https !== undefined ? { https: serializeConnectProxyEndpoint(patch.https) } : {}),
    ...(patch.socks5 !== undefined ? { socks5: serializeConnectProxyEndpoint(patch.socks5) } : {}),
    ...(patch.username !== undefined ? { username: patch.username } : {}),
    ...(patch.password !== undefined ? { password: patch.password } : {}),
    ...(patch.clearAuth !== undefined ? { clearAuth: patch.clearAuth } : {}),
    ...(patch.bypassPrivateRanges !== undefined
      ? { bypassPrivateRanges: patch.bypassPrivateRanges }
      : {}),
    ...(patch.bypassList !== undefined ? { bypassList: { entries: [...patch.bypassList] } } : {}),
    ...(patch.applyToHarnesses !== undefined
      ? { applyToHarnesses: patch.applyToHarnesses }
      : {}),
    ...(patch.applyToTerminal !== undefined ? { applyToTerminal: patch.applyToTerminal } : {}),
  };
}

/** 探测远端节点宿主机操作系统代理快照（`design/0089`）。 @internal */
export async function detectSystemProxyViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: DetectSystemProxyInput,
): Promise<DetectSystemProxyResponseDto> {
  const res = await invokeConnectUnary<{ forceRefresh: boolean }, { detected?: unknown }>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'DetectSystemProxy',
    { forceRefresh: Boolean(req?.forceRefresh) },
  );
  return {
    detected: normalizeDetectedSystemProxySnapshot(res?.detected),
  };
}

/** 通过远端节点网络栈验证代理或草稿连通性（`design/0089`）。 @internal */
export async function testNetworkProxyViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: TestNetworkProxyInput,
): Promise<TestNetworkProxyResponseDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ConfigService',
    'TestNetworkProxy',
    {
      targetUrl: req?.targetUrl ?? '',
      ...(req?.draftOverride
        ? { draftOverride: serializeConnectNetworkProxyPatch(req.draftOverride) }
        : {}),
      ...(req?.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
    },
  );
  return normalizeTestNetworkProxyResponse(res);
}

/** 获取远端节点身份与公钥指纹摘要。 @internal */
export async function getIdentityViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetIdentityResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.ConfigService', 'GetIdentity', {});
}

/** 获取远端节点诊断自检结果。 @internal */
export async function getDiagnosticsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<GetDiagnosticsResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.ConfigService', 'GetDiagnostics', {});
}

/** 拉取远端节点脱敏后的运行日志、近期插件日志与诊断摘要（design/0077）。 @internal */
export async function exportDiagnosticLogsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ExportDiagnosticLogsRequest = {},
): Promise<ExportDiagnosticLogsResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.ConfigService', 'ExportDiagnosticLogs', {
    sinceUnixMs: String(req.sinceUnixMs ?? 0),
    maxTotalBytes: req.maxTotalBytes ?? 0,
    includePluginLogs: Boolean(req.includePluginLogs),
    includeDiagnostics: Boolean(req.includeDiagnostics),
    maskHomeDir: Boolean(req.maskHomeDir),
  });
}

// ==============================
// ProjectService 一元 RPC（@internal）
// ==============================

function normalizeConnectRegisteredRepo(
  raw: Partial<RegisteredRepo__Output> | Record<string, unknown> | null | undefined,
  fallbackRepoId = '',
): RegisteredRepo__Output {
  return normalizeRegisteredRepo(raw, fallbackRepoId);
}

/** 向远端节点项目库登记合法本地仓库目录。 @internal */
export async function registerRepoViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RegisterRepoInput,
): Promise<RegisterRepoResult> {
  const res = await invokeConnectUnary<
    RegisterRepoInput,
    { repo?: Partial<RegisteredRepo__Output>; descriptionPending?: boolean }
  >(
    endpoint,
    'verdor.core.v1.ProjectService',
    'RegisterRepo',
    req.description?.trim() ? { ...req, generateDescription: undefined } : req,
  );
  if (!res.repo) throw new Error('RegisterRepo 返回空仓库信息');
  return { ...normalizeConnectRegisteredRepo(res.repo), descriptionPending: res.descriptionPending };
}

/** 请求项目名称建议，不写入。 @internal */
export function suggestRepoNameViaConnect(
  endpoint: ConnectEndpointConfig,
  repoId: string,
): Promise<RepoNameSuggestion> {
  return invokeConnectUnary<{ repoId: string }, RepoNameSuggestion>(
    endpoint, 'verdor.core.v1.ProjectService', 'SuggestRepoName', { repoId },
  );
}

/** 请求项目简介建议，不写入（`design/0067`）。 @internal */
export async function suggestRepoDescriptionViaConnect(
  endpoint: ConnectEndpointConfig,
  repoId: string,
): Promise<RepoDescriptionSuggestion> {
  const res = await invokeConnectUnary<{ repoId: string }, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'SuggestRepoDescription',
    { repoId },
  );
  return {
    suggestedDescription: String(res?.suggestedDescription ?? res?.suggested_description ?? ''),
    revision: String(res?.revision ?? '0'),
  };
}

/** 实时探测单项目 `.git`、路径可达性、规则文件与项目级技能（`design/0076`）。 @internal */
export async function inspectRegisteredRepoViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InspectRegisteredRepoInput,
): Promise<InspectRegisteredRepoResult> {
  const res = await invokeConnectUnary<
    { repoId: string; refreshIcon?: boolean },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.ProjectService', 'InspectRegisteredRepo', {
    repoId: req.repoId,
    refreshIcon: Boolean(req.refreshIcon),
  });
  const repo = normalizeConnectRegisteredRepo(
    res?.repo as Record<string, unknown> | undefined,
    req.repoId,
  );
  const rawRules = (res?.ruleFiles ?? res?.rule_files) as unknown;
  const ruleFiles = Array.isArray(rawRules)
    ? rawRules.map((item) => {
        const rec = (item ?? {}) as Record<string, unknown>;
        return {
          name: String(rec.name ?? ''),
          path: String(rec.path ?? ''),
          sizeBytes: String(rec.sizeBytes ?? rec.size_bytes ?? '0'),
        };
      })
    : [];
  const rawSkills = (res?.projectSkills ?? res?.project_skills) as unknown;
  const projectSkills = Array.isArray(rawSkills) ? rawSkills.map(String) : [];
  return {
    repo,
    pathExists: Boolean(res?.pathExists ?? res?.path_exists),
    ruleFiles,
    projectSkills,
  };
}

/** 只应用已确认的显示名称。 @internal */
export async function applyRepoNameViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ApplyRepoNameInput,
): Promise<RegisteredRepo__Output> {
  const res = await invokeConnectUnary<ApplyRepoNameInput, { repo?: Partial<RegisteredRepo__Output> }>(
    endpoint, 'verdor.core.v1.ProjectService', 'ApplyRepoName', req,
  );
  if (!res.repo) throw new Error('ApplyRepoName 返回空仓库信息');
  return normalizeConnectRegisteredRepo(res.repo, req.repoId);
}

/** 列举远端节点的工作区。 @internal */
export async function listWorkspacePresetsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<WorkspacePreset__Output[]> {
  const res = await invokeConnectUnary<Record<string, never>, { presets?: Partial<WorkspacePreset__Output>[] }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'ListWorkspacePresets',
    {},
  );
  return Array.isArray(res.presets) ? res.presets.map(normalizeWorkspacePreset) : [];
}

/** 按十进制字符串版本写入工作区（透传可选描述与置顶态）。 @internal */
export async function saveWorkspacePresetViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SaveWorkspacePresetInput,
): Promise<WorkspacePreset__Output> {
  const payload: SaveWorkspacePresetInput = {
    workspaceId: req.workspaceId,
    expectedRevision: req.expectedRevision,
    name: req.name,
    repoIds: req.repoIds ? [...req.repoIds] : [],
    ...(req.description !== undefined ? { description: req.description } : {}),
    ...(req.pinned !== undefined ? { pinned: req.pinned } : {}),
  };
  const res = await invokeConnectUnary<SaveWorkspacePresetInput, { preset?: Partial<WorkspacePreset__Output> }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'SaveWorkspacePreset',
    payload,
  );
  if (!res.preset) throw new Error('SaveWorkspacePreset 返回空工作区');
  return normalizeWorkspacePreset(res.preset);
}

/** 按版本删除工作区。 @internal */
export async function deleteWorkspacePresetViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteWorkspacePresetInput,
): Promise<boolean> {
  const res = await invokeConnectUnary<DeleteWorkspacePresetInput, { deleted?: boolean }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'DeleteWorkspacePreset',
    req,
  );
  return Boolean(res.deleted);
}

/** 一次加入工作区，保留新增与已有成员各自的顺序。 @internal */
export async function addWorkspaceToSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: AddWorkspaceToSessionInput,
): Promise<AddWorkspaceToSessionResult> {
  const res = await invokeConnectUnary<AddWorkspaceToSessionInput, Partial<AddWorkspaceToSessionResult>>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'AddWorkspaceToSession',
    req,
  );
  if (!res.project) throw new Error('AddWorkspaceToSession 返回空项目信息');
  return {
    project: normalizeConnectProjectSummary(res.project),
    addedRepoIds: res.addedRepoIds ?? [],
    existingRepoIds: res.existingRepoIds ?? [],
  };
}

/** 列举远端节点已登记项目库条目。 @internal */
export async function listRegisteredReposViaConnect(
  endpoint: ConnectEndpointConfig,
  query = '',
): Promise<RegisteredRepo__Output[]> {
  const res = await invokeConnectUnary<
    { query: string },
    { repos?: Partial<RegisteredRepo__Output>[] }
  >(endpoint, 'verdor.core.v1.ProjectService', 'ListRegisteredRepos', { query });
  return Array.isArray(res.repos)
    ? res.repos.map((item) => normalizeConnectRegisteredRepo(item))
    : [];
}

/** 更新远端节点已登记项目库元信息（物理路径不可修改）。 @internal */
export async function updateRegisteredRepoViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateRegisteredRepoInput,
): Promise<RegisteredRepo__Output> {
  const res = await invokeConnectUnary<
    UpdateRegisteredRepoInput,
    { repo?: Partial<RegisteredRepo__Output> }
  >(endpoint, 'verdor.core.v1.ProjectService', 'UpdateRegisteredRepo', req);
  if (!res.repo) throw new Error('UpdateRegisteredRepo 返回空仓库信息');
  return normalizeConnectRegisteredRepo(res.repo, req.repoId);
}

/** 批量为远端多个已登记项目追加或移除全局标签绑定（`design/0082`）。 @internal */
export async function batchUpdateRepoTagsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: BatchUpdateRepoTagsInput,
): Promise<BatchUpdateRepoTagsResult> {
  const res = await invokeConnectUnary<
    { repoIds: string[]; addTagIds: string[]; removeTagIds: string[] },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.ProjectService', 'BatchUpdateRepoTags', {
    repoIds: req.repoIds ? [...req.repoIds] : [],
    addTagIds: req.addTagIds ? [...req.addTagIds] : [],
    removeTagIds: req.removeTagIds ? [...req.removeTagIds] : [],
  });
  return normalizeBatchUpdateRepoTagsResult(res);
}

/** 从远端节点项目库移除登记条目。 @internal */
export async function unregisterRepoViaConnect(
  endpoint: ConnectEndpointConfig,
  repoId: string,
): Promise<boolean> {
  const res = await invokeConnectUnary<{ repoId: string }, { removed?: boolean }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'UnregisterRepo',
    { repoId },
  );
  return Boolean(res.removed);
}

/** 在远端节点创建虚拟项目空间（支持 0 挂载与结构化 `initialMounts`；含临时克隆时自动升至 210s 超时）。 @internal */
export async function createProjectViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateProjectInput = {},
): Promise<ProjectSummary__Output> {
  const initialMounts =
    req.initialMounts && req.initialMounts.length > 0
      ? req.initialMounts.map(toWireProjectMountSpec)
      : undefined;
  const payload: Record<string, unknown> = {
    displayName: req.displayName ?? '',
    initialRepoIds: req.initialRepoIds ? [...req.initialRepoIds] : [],
    ...(initialMounts ? { initialMounts } : {}),
  };
  const timeoutMs = hasTempCloneMountSpec(req.initialMounts)
    ? PROJECT_LONG_RPC_TIMEOUT_MS
    : undefined;
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { project?: ProjectSummary__Output }
  >(
    endpoint,
    'verdor.core.v1.ProjectService',
    'CreateProject',
    payload,
    timeoutMs ? { timeoutMs } : undefined,
  );
  if (!res.project) throw new Error('CreateProject 返回空项目信息');
  return normalizeConnectProjectSummary(res.project);
}

/** 分页列举远端节点虚拟项目摘要列表。 @internal */
export async function listProjectsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListProjectsInput = {},
): Promise<ListProjectsResult> {
  const res = await invokeConnectUnary<
    ListProjectsInput,
    { projects?: ProjectSummary__Output[]; total?: number }
  >(endpoint, 'verdor.core.v1.ProjectService', 'ListProjects', req);
  return {
    projects: (res.projects ?? []).map(normalizeConnectProjectSummary),
    total: res.total ?? 0,
  };
}

/** 获取远端节点指定虚拟项目的完整元数据与挂载列表。 @internal */
export async function getProjectViaConnect(
  endpoint: ConnectEndpointConfig,
  projectId: string,
): Promise<ProjectSummary__Output> {
  const res = await invokeConnectUnary<{ projectId: string }, { project?: ProjectSummary__Output }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'GetProject',
    { projectId },
  );
  if (!res.project) throw new Error(`GetProject 返回空项目信息 (${projectId})`);
  return normalizeConnectProjectSummary(res.project);
}

/** 经 Connect-Web 从归档态恢复指定虚拟项目。 @internal */
export async function unarchiveProjectViaConnect(
  endpoint: ConnectEndpointConfig,
  projectId: string,
): Promise<ProjectSummary__Output> {
  const res = await invokeConnectUnary<{ projectId: string }, { project?: ProjectSummary__Output }>(
    endpoint, 'verdor.core.v1.ProjectService', 'UnarchiveProject', { projectId },
  );
  if (!res.project) throw new Error(`UnarchiveProject 返回空项目信息 (${projectId})`);
  return normalizeConnectProjectSummary(res.project);
}

/** 归档或删除远端节点指定虚拟项目。 @internal */
export async function deleteProjectViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteProjectInput,
): Promise<boolean> {
  const res = await invokeConnectUnary<DeleteProjectInput, { deleted?: boolean }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'DeleteProject',
    req,
  );
  return Boolean(res.deleted);
}

/** 归一化 Connect-Web ProtoJSON 响应中的 ProjectSummary，补齐可能被省略的空 mounts 数组与 `design/0105` 新增挂载字段。 */
function normalizeConnectProjectSummary(
  project: ProjectSummary__Output | Record<string, unknown>,
): ProjectSummary__Output {
  const rec = project as Record<string, unknown>;
  const rawMounts = rec.mounts;
  return {
    ...(project as ProjectSummary__Output),
    archivedUnixMs: String(rec.archivedUnixMs ?? rec.archived_unix_ms ?? 0),
    mounts: Array.isArray(rawMounts)
      ? rawMounts.map((item) => normalizeProjectMount(item as Record<string, unknown>))
      : [],
  };
}

/** 向远端节点虚拟项目动态挂载项目库仓库（支持直选工作目录、新建分支与自动挂入新工作目录）。 @internal */
export async function attachProjectMountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: AttachProjectMountInput,
): Promise<AttachProjectMountResult> {
  const timeoutMs = req.createBranch?.trim() ? 60_000 : undefined;
  const res = await invokeConnectUnary<
    AttachProjectMountInput,
    { project?: ProjectSummary__Output; mount?: ProjectMount__Output }
  >(
    endpoint,
    'verdor.core.v1.ProjectService',
    'AttachProjectMount',
    req,
    timeoutMs ? { timeoutMs } : undefined,
  );
  if (!res.project) throw new Error('AttachProjectMount 返回空项目信息');
  return {
    project: normalizeConnectProjectSummary(res.project),
    mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
  };
}

/** 从远端节点虚拟项目安全卸载指定挂载点（支持 `confirmDiscardTempClone` 二次确认）。 @internal */
export async function detachProjectMountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DetachProjectMountInput,
): Promise<ProjectSummary__Output> {
  const res = await invokeConnectUnary<
    DetachProjectMountInput,
    { project?: ProjectSummary__Output }
  >(endpoint, 'verdor.core.v1.ProjectService', 'DetachProjectMount', req);
  if (!res.project) throw new Error('DetachProjectMount 返回空项目信息');
  return normalizeConnectProjectSummary(res.project);
}

/** 原子热切远端节点挂载仓库的 Git Worktree 或回切主仓。 @internal */
export async function switchMountWorktreeViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SwitchMountWorktreeInput,
): Promise<SwitchMountWorktreeResult> {
  const res = await invokeConnectUnary<
    SwitchMountWorktreeInput,
    { project?: ProjectSummary__Output; mount?: ProjectMount__Output }
  >(endpoint, 'verdor.core.v1.ProjectService', 'SwitchMountWorktree', req);
  if (!res.project) throw new Error('SwitchMountWorktree 返回空项目信息');
  return {
    project: normalizeConnectProjectSummary(res.project),
    mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
  };
}

/** 批量执行远端节点虚拟路径与真实物理路径的双向转义。 @internal */
export async function translateProjectPathsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: TranslateProjectPathsInput,
): Promise<TranslatedPathEntry__Output[]> {
  const res = await invokeConnectUnary<
    TranslateProjectPathsInput,
    { entries?: TranslatedPathEntry__Output[] }
  >(endpoint, 'verdor.core.v1.ProjectService', 'TranslateProjectPaths', req);
  return res.entries ?? [];
}

/** 向远端节点虚拟项目附加远端临时克隆挂载点（210s 长超时并透传 `AbortSignal`，`design/0105`）。 @internal */
export async function attachTempCloneMountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: AttachTempCloneMountInput,
  options?: AttachTempCloneMountOptions,
): Promise<AttachTempCloneMountResult> {
  const payload = {
    projectId: req.projectId,
    spec: {
      remoteUrl: req.spec.remoteUrl.trim(),
      ...(req.spec.cloneRef?.trim() ? { cloneRef: req.spec.cloneRef.trim() } : {}),
      ...(req.spec.depth !== undefined && req.spec.depth > 0
        ? { depth: Math.trunc(req.spec.depth) }
        : {}),
      ...(req.spec.fullClone ? { fullClone: true } : {}),
      ...(req.spec.mountAlias?.trim() ? { mountAlias: req.spec.mountAlias.trim() } : {}),
    },
    ...(req.clientOperationId?.trim() ? { clientOperationId: req.clientOperationId.trim() } : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    {
      project?: ProjectSummary__Output | Record<string, unknown>;
      mount?: ProjectMount__Output | Record<string, unknown>;
      headCommitSha?: string;
      head_commit_sha?: string;
      activeBranch?: string;
      active_branch?: string;
      insecureTransport?: boolean;
      insecure_transport?: boolean;
    }
  >(endpoint, 'verdor.core.v1.ProjectService', 'AttachTempCloneMount', payload, {
    timeoutMs: PROJECT_LONG_RPC_TIMEOUT_MS,
    signal: options?.signal,
  });
  if (!res.project) throw new Error('AttachTempCloneMount 返回空项目信息');
  return {
    project: normalizeConnectProjectSummary(res.project),
    mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
    headCommitSha: String(res.headCommitSha ?? res.head_commit_sha ?? ''),
    activeBranch: String(res.activeBranch ?? res.active_branch ?? ''),
    insecureTransport: Boolean(res.insecureTransport ?? res.insecure_transport),
  };
}

/** 只读探测远端节点指定临时克隆挂载点的未保存改动与磁盘占用（`design/0105`）。 @internal */
export async function inspectTempCloneMountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InspectTempCloneMountInput,
): Promise<InspectTempCloneMountResult> {
  const res = await invokeConnectUnary<InspectTempCloneMountInput, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'InspectTempCloneMount',
    {
      projectId: req.projectId,
      mountId: req.mountId,
    },
  );
  return normalizeInspectTempCloneMountResult(res);
}

/** 将远端节点临时克隆挂载点一键转正迁移至目标本机目录并登记入项目库（210s 长超时，`design/0105`）。 @internal */
export async function promoteTempCloneMountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: PromoteTempCloneMountInput,
): Promise<PromoteTempCloneMountResult> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    {
      repo?: Partial<RegisteredRepo__Output>;
      project?: ProjectSummary__Output | Record<string, unknown>;
      mount?: ProjectMount__Output | Record<string, unknown>;
    }
  >(
    endpoint,
    'verdor.core.v1.ProjectService',
    'PromoteTempCloneMount',
    {
      projectId: req.projectId,
      mountId: req.mountId,
      targetRootPath: req.targetRootPath,
      displayName: req.displayName ?? '',
      description: req.description ?? '',
      tagIds: req.tagIds ? [...req.tagIds] : [],
      force: Boolean(req.force),
    },
    { timeoutMs: PROJECT_LONG_RPC_TIMEOUT_MS },
  );
  if (!res.repo || !res.project) {
    throw new Error('PromoteTempCloneMount 返回不完整的项目信息');
  }
  return {
    repo: normalizeConnectRegisteredRepo(res.repo),
    project: normalizeConnectProjectSummary(res.project),
    mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
  };
}

/** 更新远端节点指定挂载点的运行时选项（`design/0105`）。 @internal */
export async function updateProjectMountOptionsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateProjectMountOptionsInput,
): Promise<UpdateProjectMountOptionsResult> {
  const res = await invokeConnectUnary<
    UpdateProjectMountOptionsInput,
    {
      project?: ProjectSummary__Output | Record<string, unknown>;
      mount?: ProjectMount__Output | Record<string, unknown>;
    }
  >(endpoint, 'verdor.core.v1.ProjectService', 'UpdateProjectMountOptions', {
    projectId: req.projectId,
    mountId: req.mountId,
    autoAttachNewWorktrees: Boolean(req.autoAttachNewWorktrees),
  });
  if (!res.project) throw new Error('UpdateProjectMountOptions 返回空项目信息');
  return {
    project: normalizeConnectProjectSummary(res.project),
    mount: res.mount ? normalizeProjectMount(res.mount) : undefined,
  };
}

/** 主动扫描远端节点虚拟项目已挂载主项目的新建独立工作目录候选（`design/0105`）。 @internal */
export async function discoverProjectWorktreesViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DiscoverProjectWorktreesInput,
): Promise<DiscoverProjectWorktreesResult> {
  const res = await invokeConnectUnary<
    DiscoverProjectWorktreesInput,
    { candidates?: Array<Record<string, unknown>> }
  >(endpoint, 'verdor.core.v1.ProjectService', 'DiscoverProjectWorktrees', {
    projectId: req.projectId,
  });
  return {
    candidates: Array.isArray(res.candidates)
      ? res.candidates.map((item) => normalizeDiscoveredWorktreeItem(item))
      : [],
  };
}

// ==============================
// UsageService（订阅配额与本地用量）Connect-Web RPC
// ==============================

/** 获取远端节点已登录助手的订阅配额与本地 SQLite 聚合用量总览。 @internal */
export async function getUsageOverviewViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: GetUsageOverviewInput,
): Promise<UsageOverviewDto> {
  const res = await invokeConnectUnary<
    {
      range: string;
      tzOffsetMinutes: number;
      includeUnsignedProviders: boolean;
    },
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.UsageService', 'GetUsageOverview', {
    range: toProtoUsageTimeRange(req?.range),
    tzOffsetMinutes: req?.tzOffsetMinutes ?? -new Date().getTimezoneOffset(),
    includeUnsignedProviders: Boolean(req?.includeUnsignedProviders),
  });
  return normalizeUsageOverview(res);
}

/** 按防抖冷却策略触发远端节点刷新单个或全部已登录助手的订阅配额。 @internal */
export async function refreshProviderQuotaViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: RefreshProviderQuotaInput,
): Promise<RefreshProviderQuotaResult> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.UsageService', 'RefreshProviderQuota', {
    providerId: req?.providerId?.trim() ?? '',
    ...(req?.accountId?.trim() ? { accountId: req.accountId.trim() } : {}),
    force: Boolean(req?.force),
  });
  return normalizeRefreshProviderQuota(res);
}

/** 获取远端节点指定助手的完整配额窗口、模型分布与高消耗会话明细。 @internal */
export async function getProviderUsageDetailViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetProviderUsageDetailInput,
): Promise<ProviderUsageDetailDto> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    Record<string, unknown>
  >(endpoint, 'verdor.core.v1.UsageService', 'GetProviderUsageDetail', {
    providerId: req.providerId.trim(),
    ...(req.accountId?.trim() ? { accountId: req.accountId.trim() } : {}),
    range: toProtoUsageTimeRange(req.range),
    tzOffsetMinutes: req.tzOffsetMinutes ?? -new Date().getTimezoneOffset(),
  });
  return normalizeProviderUsageDetail(res);
}

// ==============================
// AutomationService（常驻自动化调度与运行记录）Connect-Web RPC
// ==============================

/** 列出远端节点的全部自动化计划与节点级总控状态。 @internal */
export async function listAutomationsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListAutomationsInputDto,
): Promise<ListAutomationsResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'ListAutomations',
    {
      projectId: req?.projectId?.trim() ?? '',
      ...(req?.triggerKind
        ? { triggerKind: toProtoAutomationTriggerKind(req.triggerKind) }
        : {}),
    },
  );
  return normalizeListAutomationsResult(res);
}

/** 按计划标识读取单条自动化计划详情。 @internal */
export async function getAutomationViaConnect(
  endpoint: ConnectEndpointConfig,
  scheduleId: string,
): Promise<AutomationScheduleDto> {
  const res = await invokeConnectUnary<{ scheduleId: string }, { schedule?: unknown }>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'GetAutomation',
    { scheduleId: scheduleId.trim() },
  );
  if (!res.schedule) {
    throw new Error('GetAutomation 返回空计划详情');
  }
  return normalizeAutomationSchedule(res.schedule);
}

/** 在远端节点新建自动化计划（Webhook 计划仅此次返回明文密钥）。 @internal */
export async function createAutomationViaConnect(
  endpoint: ConnectEndpointConfig,
  input: AutomationScheduleInputDto,
): Promise<CreateAutomationResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'CreateAutomation',
    {
      input: toProtoAutomationScheduleInput(input),
    },
  );
  if (!res.schedule) {
    throw new Error('CreateAutomation 返回空计划结果');
  }
  return normalizeCreateAutomationResult(res);
}

/** 按乐观并发版本更新远端节点已有自动化计划。 @internal */
export async function updateAutomationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateAutomationInputDto,
): Promise<AutomationScheduleDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, { schedule?: unknown }>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'UpdateAutomation',
    {
      scheduleId: req.scheduleId.trim(),
      expectedRevision: String(req.expectedRevision ?? 0),
      input: toProtoAutomationScheduleInput(req.input),
    },
  );
  if (!res.schedule) {
    throw new Error('UpdateAutomation 返回空计划结果');
  }
  return normalizeAutomationSchedule(res.schedule);
}

/** 删除远端节点指定自动化计划。 @internal */
export async function deleteAutomationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteAutomationInputDto,
): Promise<DeleteAutomationResultDto> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { deleted?: boolean; scheduleId?: string; schedule_id?: string }
  >(endpoint, 'verdor.core.v1.AutomationService', 'DeleteAutomation', {
    scheduleId: req.scheduleId.trim(),
    expectedRevision: String(req.expectedRevision ?? 0),
  });
  return {
    deleted: Boolean(res.deleted),
    scheduleId: String(res.scheduleId ?? res.schedule_id ?? req.scheduleId),
  };
}

/** 由远端节点权威校验定时规则并预览未来 N 次触发时间。 @internal */
export async function previewAutomationScheduleViaConnect(
  endpoint: ConnectEndpointConfig,
  req: PreviewAutomationScheduleInputDto,
): Promise<PreviewAutomationScheduleResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'PreviewAutomationSchedule',
    {
      timeRule: toProtoAutomationTimeRule(req.timeRule),
      count: Math.max(1, Math.min(10, Math.round(req.count ?? 3))),
    },
  );
  return normalizePreviewAutomationScheduleResult(res);
}

/** 在远端节点立即手动触发一次自动化计划。 @internal */
export async function runAutomationViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RunAutomationInputDto,
): Promise<RunAutomationResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'RunAutomation',
    {
      scheduleId: req.scheduleId.trim(),
      requestId: req.requestId.trim(),
      expectedRevision: String(req.expectedRevision ?? 0),
    },
  );
  return normalizeRunAutomationResult(res);
}

/** 分页查询远端节点指定自动化计划的历史运行记录。 @internal */
export async function listAutomationRunsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListAutomationRunsInputDto,
): Promise<ListAutomationRunsResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'ListAutomationRuns',
    {
      scheduleId: req.scheduleId.trim(),
      limit: Math.max(1, Math.min(100, Math.round(req.limit ?? 30))),
      cursor: req.cursor?.trim() ?? '',
    },
  );
  return normalizeListAutomationRunsResult(res);
}

/** 读取远端节点单次自动化运行的完整尝试明细。 @internal */
export async function getAutomationRunViaConnect(
  endpoint: ConnectEndpointConfig,
  runId: string,
): Promise<AutomationRunDetailDto> {
  const res = await invokeConnectUnary<{ runId: string }, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'GetAutomationRun',
    { runId: runId.trim() },
  );
  return normalizeAutomationRunDetail(res);
}

/** 轮换远端节点外部回调计划的一次性密钥。 @internal */
export async function rotateAutomationWebhookSecretViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RotateAutomationWebhookSecretInputDto,
): Promise<RotateAutomationWebhookSecretResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.AutomationService',
    'RotateAutomationWebhookSecret',
    {
      scheduleId: req.scheduleId.trim(),
      expectedRevision: String(req.expectedRevision ?? 0),
    },
  );
  if (!res.schedule) {
    throw new Error('RotateAutomationWebhookSecret 返回空计划结果');
  }
  return normalizeRotateAutomationWebhookSecretResult(res);
}

// ==============================
// NodeService 直连客户端凭据与离线配对链接 RPC（design/0085）
// ==============================

function parseSafeUnixMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return 0;
}

function normalizeDirectEndpointHintsFromNode(raw: unknown): DirectEndpointHintDto[] {
  if (!Array.isArray(raw)) return [];
  const out: DirectEndpointHintDto[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { kind?: unknown; addr?: unknown };
    const kind = typeof rec.kind === 'string' ? rec.kind.trim().toLowerCase() : '';
    const addr = typeof rec.addr === 'string' ? rec.addr.trim() : '';
    if ((kind === 'lan' || kind === 'tailscale' || kind === 'custom') && addr) {
      out.push({ kind: kind as DirectLinkKind, addr });
    }
  }
  return out;
}

/** 列举目标节点已签发的脱敏客户端直连凭据摘要清单。 @internal */
export async function listDirectCredentialsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<DirectCredentialSummaryDto[]> {
  const raw = await invokeConnectUnary<
    Record<string, never>,
    { credentials?: Array<Record<string, unknown>> }
  >(endpoint, 'verdor.core.v1.NodeService', 'ListDirectCredentials', {});
  const list = Array.isArray(raw?.credentials) ? raw.credentials : [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      credentialId: String(item.credentialId ?? item.credential_id ?? ''),
      clientId: String(item.clientId ?? item.client_id ?? ''),
      deviceName: String(item.deviceName ?? item.device_name ?? ''),
      clientKind: String(item.clientKind ?? item.client_kind ?? ''),
      tokenPrefix: String(item.tokenPrefix ?? item.token_prefix ?? ''),
      createdUnixMs: parseSafeUnixMs(item.createdUnixMs ?? item.created_unix_ms),
      lastUsedUnixMs: parseSafeUnixMs(item.lastUsedUnixMs ?? item.last_used_unix_ms),
      expiresUnixMs: parseSafeUnixMs(item.expiresUnixMs ?? item.expires_unix_ms),
    }));
}

/** 吊销目标节点上的指定客户端直连凭据。 @internal */
export async function revokeDirectCredentialViaConnect(
  endpoint: ConnectEndpointConfig,
  credentialId: string,
): Promise<boolean> {
  const cleanId = credentialId.trim();
  if (!cleanId) return false;
  const raw = await invokeConnectUnary<
    { credentialId: string },
    { revoked?: unknown }
  >(endpoint, 'verdor.core.v1.NodeService', 'RevokeDirectCredential', {
    credentialId: cleanId,
  });
  return Boolean(raw?.revoked);
}

/** 在目标节点上签发一条一次性高熵离线直连配对链接。 @internal */
export async function createDirectPairLinkViaConnect(
  endpoint: ConnectEndpointConfig,
  ttlSec?: number,
): Promise<CreateDirectPairLinkResultDto> {
  const payload: Record<string, unknown> = {};
  if (typeof ttlSec === 'number' && Number.isFinite(ttlSec) && ttlSec > 0) {
    payload.ttlSec = Math.trunc(ttlSec);
  }
  const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.NodeService',
    'CreateDirectPairLink',
    payload,
  );
  return {
    pairUri: String(raw?.pairUri ?? raw?.pair_uri ?? ''),
    expiresUnixMs: parseSafeUnixMs(raw?.expiresUnixMs ?? raw?.expires_unix_ms),
    certSha256: String(raw?.certSha256 ?? raw?.cert_sha256 ?? '').trim().toLowerCase(),
    directEndpoints: normalizeDirectEndpointHintsFromNode(
      raw?.directEndpoints ?? raw?.direct_endpoints,
    ),
  };
}

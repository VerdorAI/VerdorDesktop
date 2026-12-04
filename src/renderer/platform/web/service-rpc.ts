/**
 * `[Renderer]` 纯 Web 适配器的核心守护进程服务（Node / Session / Background / Workspace / Config）RPC 封装模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部一元 RPC 辅助层（`@internal`），
 * 供 `WebConnectAdapter` 委托调用各核心 Protobuf 服务，确保适配器主类聚焦于
 * 状态管理与跨平台契约编排。
 */

import {
  normalizeHarnessIsolationMode,
  normalizePendingApproval,
  normalizeProtoHarnessIsolationMode,
  normalizeSessionSummary,
  normalizeSessionTagDefinition,
  normalizeSkillInfo,
  normalizeSkillList,
  toProtoHarnessIsolationMode,
  type AttachProjectMountInput,
  type AttachProjectMountResult,
  type BackgroundTaskSummary__Output,
  type CommitWorkspaceChangesInput,
  type CommitWorkspaceChangesResponse__Output,
  type ControlBackgroundResponse__Output,
  type CreateProjectInput,
  type CreateSessionInput,
  type CreateWorktreeInput,
  type DeleteProjectInput,
  type DeleteSessionResponse__Output,
  type DetachProjectMountInput,
  type DiscardWorkspaceFilesInput,
  type DiscardWorkspaceFilesResponse__Output,
  type GetConfigSummaryResponse__Output,
  type GetDiagnosticsResponse__Output,
  type GetFileDiffInput,
  type GetFileDiffResponse__Output,
  type GetGitStatusResponse__Output,
  type GetIdentityResponse__Output,
  type GetSessionSnapshotResponse__Output,
  type HarnessCapabilities__Output,
  type HarnessConfigSummary__Output,
  type HarnessInfo__Output,
  type HarnessIsolationMode,
  type ListDirectoryInput,
  type ListDirectoryResponse__Output,
  type ListProjectsInput,
  type ListProjectsResult,
  type ListSessionMessagesResponse__Output,
  type ListSessionsInput,
  type ListSkillsInput,
  type MentionCandidate__Output,
  type PendingApproval,
  type PendingApproval__Output,
  type ProjectMount__Output,
  type ProjectSummary__Output,
  type ReadWorkspaceFileInput,
  type ReadWorkspaceFileResult,
  type RegisteredRepo__Output,
  type RegisterRepoInput,
  type RemoveWorktreeInput,
  type SendSessionCommandInput,
  type SendSessionCommandResponse__Output,
  type SessionSummary,
  type SessionSummary__Output,
  type SessionTagDefinition,
  type SessionTagDefinition__Output,
  type SkillInfo,
  type SkillInfo__Output,
  type SlashCommandInfo__Output,
  type StageWorkspaceFilesInput,
  type StageWorkspaceFilesResponse__Output,
  type SwitchMountWorktreeInput,
  type SwitchMountWorktreeResult,
  type TaskScope,
  type TranslatedPathEntry__Output,
  type TranslateProjectPathsInput,
  type UpdateHarnessConfigInput,
  type UpdateRegisteredRepoInput,
  type UpdateSessionMetadataInput,
  type UpdateSessionSkillsInput,
  type UpdateSessionSkillsResult,
  type UpsertTagDefinitionInput,
  type WatchWorkspaceDirsInput,
  type WatchWorkspaceDirsResponse__Output,
  type WorktreeInfo__Output,
} from '@shared/types/index';
import { invokeConnectUnary, type ConnectEndpointConfig } from './rpc';
import { normalizeSessionServerFrame } from './streams';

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
  if (!raw) return null;
  return {
    supportsSteer: Boolean(raw.supportsSteer),
    supportsFollowUp: Boolean(raw.supportsFollowUp),
    supportsApprovalRewrite: Boolean(raw.supportsApprovalRewrite),
    supportsCheckpointUndo: Boolean(raw.supportsCheckpointUndo),
    usesCoreModelCatalog: Boolean(raw.usesCoreModelCatalog),
    supportsSessionResume: Boolean(raw.supportsSessionResume),
    supportsStreaming: Boolean(raw.supportsStreaming),
    supportsToolApproval: Boolean(raw.supportsToolApproval),
    supportsSkillIsolation: Boolean(raw.supportsSkillIsolation),
    supportsMcpOverride: Boolean(raw.supportsMcpOverride),
  };
}

/**
 * 归一化 Connect-Web `HarnessInfo`。
 */
export function normalizeConnectHarnessInfo(
  raw: Partial<HarnessInfo__Output>,
): HarnessInfo__Output {
  return {
    kind: raw.kind ?? 'HARNESS_KIND_UNSPECIFIED',
    id: raw.id ?? '',
    displayName: raw.displayName ?? '',
    available: Boolean(raw.available),
    version: raw.version ?? '',
    unavailableReason: raw.unavailableReason ?? '',
    protocol: raw.protocol ?? '',
    capabilities: normalizeConnectHarnessCapabilities(raw.capabilities),
  };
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
 * 归一化 Connect-Web `HarnessConfigSummary`，诚实保留后端返回的 `isolationMode`（含 `UNSPECIFIED`）并补齐 `options`。
 */
export function normalizeConnectHarnessConfigSummary(
  raw: Partial<HarnessConfigSummary__Output>,
): HarnessConfigSummary__Output {
  return {
    kind: raw.kind ?? 'HARNESS_KIND_UNSPECIFIED',
    enabled: Boolean(raw.enabled),
    binaryPath: raw.binaryPath ?? '',
    defaultPermissionMode: raw.defaultPermissionMode ?? '',
    injectVerdorApi: Boolean(raw.injectVerdorApi),
    options: raw.options && typeof raw.options === 'object' ? { ...raw.options } : {},
    isolationMode: normalizeProtoHarnessIsolationMode(raw.isolationMode),
  };
}

/**
 * 归一化 Connect-Web `GetConfigSummaryResponse`，防止 Proto3 JSON 省略空 `providers` / `harnesses` / `models`。
 */
export function normalizeConnectConfigSummary(
  raw: Partial<GetConfigSummaryResponse__Output>,
): GetConfigSummaryResponse__Output {
  return {
    defaultProvider: raw.defaultProvider ?? '',
    defaultModel: raw.defaultModel ?? '',
    defaultThinkingLevel: raw.defaultThinkingLevel ?? '',
    directListenAddr: raw.directListenAddr ?? '',
    directEnabled: Boolean(raw.directEnabled),
    directCertSha256: raw.directCertSha256 ?? '',
    directAuthConfigured: Boolean(raw.directAuthConfigured),
    hubEndpoint: raw.hubEndpoint ?? '',
    hubAuthConfigured: Boolean(raw.hubAuthConfigured),
    socketPath: raw.socketPath ?? '',
    providers: Array.isArray(raw.providers)
      ? raw.providers.map((p) => ({
          ...p,
          models: Array.isArray(p.models) ? p.models : [],
        }))
      : [],
    harnesses: Array.isArray(raw.harnesses)
      ? raw.harnesses.map((h) => normalizeConnectHarnessConfigSummary(h))
      : [],
    globalInstruction: raw.globalInstruction ?? null,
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

/**
 * 归一化 Connect-Web `GetSessionSnapshotResponse`，补齐全部 `repeated` 字段与 `PendingApproval`。
 */
export function normalizeConnectSessionSnapshot(
  raw: Partial<GetSessionSnapshotResponse__Output> | null | undefined,
): GetSessionSnapshotResponse__Output {
  const res = raw ?? {};
  return {
    session: res.session ? normalizeConnectSessionSummary(res.session) : null,
    messages: Array.isArray(res.messages) ? res.messages : [],
    recentEvents: Array.isArray(res.recentEvents)
      ? res.recentEvents.map((ev) => normalizeSessionServerFrame(ev))
      : [],
    pendingApprovals: Array.isArray(res.pendingApprovals)
      ? res.pendingApprovals.map((item) => normalizeConnectPendingApproval(item))
      : [],
    latestSeq: String(res.latestSeq ?? '0'),
    hasMoreMessages: Boolean(res.hasMoreMessages),
    oldestMessageSeq: String(res.oldestMessageSeq ?? '0'),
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

/** 在远端工作区创建新会话（支持 `parentSessionId` 与 `spawnPurpose`）。 @internal */
export async function createSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateSessionInput,
): Promise<SessionSummary__Output> {
  const payload: Record<string, unknown> = {
    ...req,
    ...(req.parentSessionId ? { parentSessionId: req.parentSessionId } : {}),
    ...(req.spawnPurpose ? { spawnPurpose: req.spawnPurpose } : {}),
  };
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { session?: Partial<SessionSummary__Output> }
  >(endpoint, 'verdor.core.v1.SessionService', 'CreateSession', payload);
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
  const resolved =
    typeof workspaceRootOrInput === 'string'
      ? {
          workspaceRoot: workspaceRootOrInput,
          projectId,
          parentSessionId: '',
          includeSubsessions: false,
          limit: undefined,
          offset: undefined,
        }
      : {
          workspaceRoot: workspaceRootOrInput.workspaceRoot ?? '',
          projectId: workspaceRootOrInput.projectId ?? projectId ?? '',
          parentSessionId: workspaceRootOrInput.parentSessionId ?? '',
          includeSubsessions: Boolean(workspaceRootOrInput.includeSubsessions),
          limit: workspaceRootOrInput.limit,
          offset: workspaceRootOrInput.offset,
        };

  const body: Record<string, unknown> = {
    workspaceRoot: resolved.workspaceRoot,
    includeSubsessions: resolved.includeSubsessions,
    ...(resolved.projectId ? { projectId: resolved.projectId } : {}),
    ...(resolved.parentSessionId ? { parentSessionId: resolved.parentSessionId } : {}),
    ...(resolved.limit !== undefined ? { limit: resolved.limit } : {}),
    ...(resolved.offset !== undefined ? { offset: resolved.offset } : {}),
  };

  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { sessions?: Partial<SessionSummary__Output>[] }
  >(endpoint, 'verdor.core.v1.SessionService', 'ListSessions', body);
  return Array.isArray(res.sessions)
    ? res.sessions.map((item) => normalizeConnectSessionSummary(item))
    : [];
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
  return {
    messages: Array.isArray(res.messages) ? res.messages : [],
    hasMore: Boolean(res.hasMore),
    oldestSeq: String(res.oldestSeq ?? '0'),
  };
}

/** 删除指定会话及可选 Worktree 清理。 @internal */
export async function deleteSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean },
): Promise<DeleteSessionResponse__Output> {
  return invokeConnectUnary(endpoint, 'verdor.core.v1.SessionService', 'DeleteSession', req);
}

/** 向远端会话发送控制或对话指令。 @internal */
export async function sendSessionCommandViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SendSessionCommandInput,
): Promise<SendSessionCommandResponse__Output> {
  return invokeConnectUnary(
    endpoint,
    'verdor.core.v1.SessionService',
    'SendSessionCommand',
    req,
  );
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
  return res.task;
}

/** 列出符合条件的受管后台任务与 PTY 终端。 @internal */
export async function listBackgroundTasksViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: { sessionId?: string; workspaceRoot?: string; scope?: TaskScope },
): Promise<BackgroundTaskSummary__Output[]> {
  const res = await invokeConnectUnary<
    Record<string, unknown>,
    { tasks?: BackgroundTaskSummary__Output[] }
  >(endpoint, 'verdor.core.v1.BackgroundService', 'ListBackgroundTasks', req ?? {});
  return res.tasks ?? [];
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
    { commands?: SlashCommandInfo__Output[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ListCommands', { sessionId });
  return res.commands ?? [];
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

/** 读取工作区文件正文或白名单图像内容。 @internal */
export async function readWorkspaceFileViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadWorkspaceFileInput,
): Promise<ReadWorkspaceFileResult> {
  const res = await invokeConnectUnary<
    ReadWorkspaceFileInput,
    {
      textContent?: string;
      binaryData?: string | Uint8Array;
      truncated?: boolean;
      isBinary?: boolean;
      detectedMime?: string;
      totalBytes?: string | number;
      sha256?: string;
    }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ReadWorkspaceFile', req);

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

// ==============================
// ProjectService 一元 RPC（@internal）
// ==============================

/** 向远端节点项目库登记合法本地仓库目录。 @internal */
export async function registerRepoViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RegisterRepoInput,
): Promise<RegisteredRepo__Output> {
  const res = await invokeConnectUnary<RegisterRepoInput, { repo?: RegisteredRepo__Output }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'RegisterRepo',
    req,
  );
  if (!res.repo) throw new Error('RegisterRepo 返回空仓库信息');
  return res.repo;
}

/** 列举远端节点已登记项目库条目。 @internal */
export async function listRegisteredReposViaConnect(
  endpoint: ConnectEndpointConfig,
  query = '',
): Promise<RegisteredRepo__Output[]> {
  const res = await invokeConnectUnary<
    { query: string },
    { repos?: RegisteredRepo__Output[] }
  >(endpoint, 'verdor.core.v1.ProjectService', 'ListRegisteredRepos', { query });
  return res.repos ?? [];
}

/** 更新远端节点已登记项目库元信息或重定位物理目录。 @internal */
export async function updateRegisteredRepoViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateRegisteredRepoInput,
): Promise<RegisteredRepo__Output> {
  const res = await invokeConnectUnary<
    UpdateRegisteredRepoInput,
    { repo?: RegisteredRepo__Output }
  >(endpoint, 'verdor.core.v1.ProjectService', 'UpdateRegisteredRepo', req);
  if (!res.repo) throw new Error('UpdateRegisteredRepo 返回空仓库信息');
  return res.repo;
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

/** 在远端节点创建虚拟项目空间（支持 0 挂载）。 @internal */
export async function createProjectViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateProjectInput = {},
): Promise<ProjectSummary__Output> {
  const res = await invokeConnectUnary<CreateProjectInput, { project?: ProjectSummary__Output }>(
    endpoint,
    'verdor.core.v1.ProjectService',
    'CreateProject',
    req,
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

/** 归一化 Connect-Web ProtoJSON 响应中的 ProjectSummary，补齐可能被省略的空 mounts 数组。 */
function normalizeConnectProjectSummary(project: ProjectSummary__Output): ProjectSummary__Output {
  return {
    ...project,
    mounts: Array.isArray(project.mounts) ? project.mounts : [],
  };
}

/** 向远端节点虚拟项目动态挂载项目库仓库。 @internal */
export async function attachProjectMountViaConnect(
  endpoint: ConnectEndpointConfig,
  req: AttachProjectMountInput,
): Promise<AttachProjectMountResult> {
  const res = await invokeConnectUnary<
    AttachProjectMountInput,
    { project?: ProjectSummary__Output; mount?: ProjectMount__Output }
  >(endpoint, 'verdor.core.v1.ProjectService', 'AttachProjectMount', req);
  if (!res.project) throw new Error('AttachProjectMount 返回空项目信息');
  return {
    project: normalizeConnectProjectSummary(res.project),
    mount: res.mount,
  };
}

/** 从远端节点虚拟项目安全卸载指定挂载点。 @internal */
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
    mount: res.mount,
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

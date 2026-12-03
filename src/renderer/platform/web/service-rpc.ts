/**
 * `[Renderer]` 纯 Web 适配器的核心守护进程服务（Node / Session / Background / Workspace / Config）RPC 封装模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部一元 RPC 辅助层（`@internal`），
 * 供 `WebConnectAdapter` 委托调用各核心 Protobuf 服务，确保适配器主类聚焦于
 * 状态管理与跨平台契约编排。
 */

import type {
  AttachProjectMountInput,
  AttachProjectMountResult,
  BackgroundTaskSummary__Output,
  CommitWorkspaceChangesInput,
  CommitWorkspaceChangesResponse__Output,
  ControlBackgroundResponse__Output,
  CreateProjectInput,
  CreateSessionInput,
  CreateWorktreeInput,
  DeleteProjectInput,
  DeleteSessionResponse__Output,
  DetachProjectMountInput,
  DiscardWorkspaceFilesInput,
  DiscardWorkspaceFilesResponse__Output,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetFileDiffInput,
  GetFileDiffResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetSessionSnapshotResponse__Output,
  HarnessInfo__Output,
  ListDirectoryInput,
  ListDirectoryResponse__Output,
  ListProjectsInput,
  ListProjectsResult,
  MentionCandidate__Output,
  ProjectMount__Output,
  ProjectSummary__Output,
  ReadWorkspaceFileInput,
  ReadWorkspaceFileResult,
  RegisteredRepo__Output,
  RegisterRepoInput,
  RemoveWorktreeInput,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SessionSummary__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  StageWorkspaceFilesInput,
  StageWorkspaceFilesResponse__Output,
  SwitchMountWorktreeInput,
  SwitchMountWorktreeResult,
  TaskScope,
  TranslatedPathEntry__Output,
  TranslateProjectPathsInput,
  UpdateRegisteredRepoInput,
  WatchWorkspaceDirsInput,
  WatchWorkspaceDirsResponse__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { invokeConnectUnary, type ConnectEndpointConfig } from './rpc';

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
    { harnesses?: HarnessInfo__Output[] }
  >(endpoint, 'verdor.core.v1.NodeService', 'ListHarnesses', { forceProbe });
  return res.harnesses ?? [];
}

/** 在远端工作区创建新会话。 @internal */
export async function createSessionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateSessionInput,
): Promise<SessionSummary__Output> {
  const res = await invokeConnectUnary<CreateSessionInput, { session: SessionSummary__Output }>(
    endpoint,
    'verdor.core.v1.SessionService',
    'CreateSession',
    req,
  );
  return res.session;
}

/** 列出远端节点的会话摘要列表。 @internal */
export async function listSessionsViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot = '',
  projectId = '',
): Promise<SessionSummary__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string; projectId?: string },
    { sessions?: SessionSummary__Output[] }
  >(endpoint, 'verdor.core.v1.SessionService', 'ListSessions', {
    workspaceRoot,
    ...(projectId ? { projectId } : {}),
  });
  return res.sessions ?? [];
}

/** 拉取指定会话的消息历史与近期流事件快照。 @internal */
export async function getSessionSnapshotViaConnect(
  endpoint: ConnectEndpointConfig,
  sessionId: string,
  recentEventLimit = 200,
): Promise<GetSessionSnapshotResponse__Output> {
  return invokeConnectUnary<
    { sessionId: string; recentEventLimit: number },
    GetSessionSnapshotResponse__Output
  >(endpoint, 'verdor.core.v1.SessionService', 'GetSessionSnapshot', {
    sessionId,
    recentEventLimit,
  });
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

/** 列出远端工作区可用的 Agent 技能清单。 @internal */
export async function listSkillsViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot: string,
): Promise<SkillInfo__Output[]> {
  const res = await invokeConnectUnary<
    { workspaceRoot: string },
    { skills?: SkillInfo__Output[] }
  >(endpoint, 'verdor.core.v1.WorkspaceService', 'ListSkills', { workspaceRoot });
  return res.skills ?? [];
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
  return invokeConnectUnary(endpoint, 'verdor.core.v1.ConfigService', 'GetConfigSummary', {});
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

/**
 * `[Shared]` Agent 会话生命周期与后台任务/交互式 PTY 终端控制接口契约。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口定义，运行于 `[Shared]` 共享层。
 */

import type { IPC_INVOKE } from '../channels';
import type {
  BackgroundTaskHistoryQuery,
  BackgroundTaskSummary__Output,
  BatchDeleteTagDefinitionsInput,
  BatchDeleteTagDefinitionsResult,
  BatchUpdateSessionTagsInput,
  BatchUpdateSessionTagsResult,
  CancelContinuationInput,
  CancelContinuationResponse__Output,
  CommitContinuationInput,
  CommitContinuationResponse__Output,
  ComposerDraftInput,
  ComposerDraft__Output,
  ContinuationSummaryStreamEnvelope,
  ControlBackgroundResponse__Output,
  CreateSessionInput,
  CreateSessionStreamEnvelope,
  DeleteBackgroundTaskHistoryResponse__Output,
  DeleteSessionResponse__Output,
  ForkSessionInput,
  ForkSessionResponse__Output,
  GenerateContinuationSummaryInput,
  GetContinuationInput,
  GetContinuationResponse__Output,
  GetQuickShellTranscriptInput,
  GetQuickShellTranscriptResponse__Output,
  GetSessionCommandResultInput,
  GetSessionCommandResultResponse__Output,
  GetSessionSnapshotResponse__Output,
  GetTurnCheckpointDetailInput,
  GetTurnCheckpointDetailResponse__Output,
  GetTurnCheckpointDiffInput,
  GetTurnCheckpointDiffResponse__Output,
  ListSessionForkPointsResponse__Output,
  ListSessionMessagesResponse__Output,
  ListSessionsInput,
  ArchiveRequest,
  ArchiveResponse,
  ListTurnCheckpointsInput,
  ListTurnCheckpointsResponse__Output,
  MergeTagDefinitionsInput,
  MergeTagDefinitionsResult,
  PrepareContinuationInput,
  PrepareContinuationResponse__Output,
  ReadContinuationPreviewInput,
  ReadContinuationPreviewResponse__Output,
  RedoSessionInput,
  RedoSessionResponse__Output,
  RefreshSessionRecapResponse__Output,
  RegenerateSessionTitleResponse__Output,
  RollbackSessionInput,
  RollbackSessionResponse__Output,
  RunQuickShellInput,
  RunQuickShellResponse__Output,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SerializedBackgroundTaskHistory,
  SessionRightSideRecordDto,
  SessionSummary__Output,
  SessionTagDefinition__Output,
  SuggestSessionTagsResponse__Output,
  TaskScope,
  UpdateSessionMetadataInput,
  UpsertSessionRightSideStateInput,
  UpsertSessionRightSideStateResult,
  UpsertTagDefinitionInput,
} from '../../types/index';
import type { DesktopEventSubscriptions } from './workspace-config';

// ==============================
// 会话生命周期与指令投递接口契约
// ==============================

/**
 * 对应 `verdor.core.v1.SessionService` 的会话创建、快照拉取、流控制与指令发送接口。
 */
export interface SessionDesktopApi {
  /**
   * 在指定工作区创建新的 Agent 会话。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionCreate}。
   * @param req - 创建会话参数（工作区、Harness 类型、可选 Worktree 与模型配置）
   * @returns 新建会话的摘要信息
   */
  createSession(req: CreateSessionInput): Promise<SessionSummary__Output>;

  /** 返回分页总数与当前设备归档能力。 */
  listSessionsPage(req: ListSessionsInput): Promise<ArchiveResponse['list']>;
  /** 只读预检单条或批量会话的四阶段归档风险与工作树处置建议（`design/0042`）。 */
  previewArchiveSession?(req: ArchiveRequest['preview']): Promise<ArchiveResponse['preview']>;
  archiveSession(req: ArchiveRequest['archive']): Promise<ArchiveResponse['archive']>;
  unarchiveSession(req: ArchiveRequest['unarchive']): Promise<ArchiveResponse['unarchive']>;
  getSessionArchiveSnapshot(req: ArchiveRequest['snapshot']): Promise<ArchiveResponse['snapshot']>;
  reclaimArchivedWorktree(req: ArchiveRequest['reclaim']): Promise<ArchiveResponse['reclaim']>;

  /**
   * 列出当前节点下的会话摘要列表。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.sessionList}；默认 `includeSubsessions: false` 仅返回顶层会话（保持安静侧栏）。
   * 兼容旧位置参数 `(workspaceRoot, projectId)` 与对象参数 {@link ListSessionsInput}。
   * @param workspaceRootOrInput - 工作区路径字符串或结构化查询条件
   * @param projectId - 旧版位置参数形式传入的虚拟项目 ID
   * @returns 会话摘要数组
   */
  listSessions(
    workspaceRootOrInput?: string | ListSessionsInput,
    projectId?: string,
  ): Promise<SessionSummary__Output[]>;

  /**
   * 拉取指定会话的近期消息历史窗口、待审批记录及近期流式事件快照。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionGetSnapshot}；更早期历史消息可通过 {@link listSessionMessages} 游标懒加载。
   * @param sessionId - 目标会话 ID
   * @param recentEventLimit - 附带返回的最近事件帧条数上限，主进程默认 `200`
   * @param recentMessageLimit - 附带返回的最近持久化消息条数上限，默认由服务端按窗口策略控制（`20` 条且受 2 MiB 预算约束）
   * @returns 会话快照响应对象
   */
  getSessionSnapshot(
    sessionId: string,
    recentEventLimit?: number,
    recentMessageLimit?: number,
  ): Promise<GetSessionSnapshotResponse__Output>;

  /** 仅清除指定对话的回顾，不修改消息历史。 */
  clearSessionRecap(sessionId: string): Promise<void>;

  /** 按需立即生成或刷新指定主对话的回顾（`design/0067`）。 */
  refreshSessionRecap?(sessionId: string): Promise<RefreshSessionRecapResponse__Output>;

  /** 按需重新生成指定主对话的候选标题，不直接写入（`design/0067`）。 */
  regenerateSessionTitle?(sessionId: string): Promise<RegenerateSessionTitleResponse__Output>;

  /** 按需生成指定主对话的智能标签候选，不直接写入（`design/0067`）。 */
  suggestSessionTags?(sessionId: string): Promise<SuggestSessionTagsResponse__Output>;

  /** 读取指定草稿键对应的持久化输入框草稿（不存在时返回 `null`）。 */
  getComposerDraft(draftKey: string): Promise<ComposerDraft__Output | null>;

  /** 幂等持久化输入框草稿；空内容自动删除并返回 `null`。 */
  upsertComposerDraft(draft: ComposerDraftInput): Promise<ComposerDraft__Output | null>;

  /** 幂等删除指定草稿键对应的持久化输入框草稿。 */
  deleteComposerDraft(draftKey: string): Promise<void>;

  /** 读取指定会话持久化的 Right Side 协作布局状态（不存在时返回 `null`，`design/0063`）。 */
  getSessionRightSideState?(sessionId: string): Promise<SessionRightSideRecordDto | null>;

  /** 幂等持久化指定会话的 Right Side 状态，支持可选乐观并发基线校验。 */
  upsertSessionRightSideState?(
    input: UpsertSessionRightSideStateInput,
  ): Promise<UpsertSessionRightSideStateResult>;

  /** 幂等删除指定会话的 Right Side 持久化状态。 */
  deleteSessionRightSideState?(sessionId: string): Promise<void>;

  /**
   * 按游标向前分页懒加载指定会话更早期的结构化消息。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionListMessages}。
   * @param sessionId - 目标会话 ID
   * @param beforeSeq - 游标上限（仅返回 `seq < beforeSeq` 的消息；`0` 表示从最新开始）
   * @param limit - 本页期望返回的最大消息条数（默认 `20`）
   * @returns 按 `seq` 升序排列的历史消息页与下一页游标信息
   */
  listSessionMessages(
    sessionId: string,
    beforeSeq?: string | number,
    limit?: number,
  ): Promise<ListSessionMessagesResponse__Output>;

  /**
   * 删除指定会话并按需清理关联 Git Worktree 与后台任务。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionDelete}；主进程在执行前会自动取消该会话的事件流监听。
   * @param req - 删除请求参数
   * @param req.sessionId - 目标会话 ID
   * @param req.cleanupWorktree - 是否同步移除会话独占的 Git Worktree（默认 `false`）
   * @param req.forceDirtyWorktree - 当 Worktree 存在未提交变更时是否强制删除（默认 `false`）
   * @returns 删除结果、Worktree 清理标记及已终止的后台任务数
   */
  deleteSession(req: {
    /** 目标会话 ID。 */
    sessionId: string;
    /** 是否同时删除关联的 Git Worktree。 */
    cleanupWorktree?: boolean;
    /** 存在未提交脏文件时是否强制移除 Worktree。 */
    forceDirtyWorktree?: boolean;
  }): Promise<DeleteSessionResponse__Output>;

  /**
   * 启动或重置指定会话的服务端流式事件订阅。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.sessionWatch}；增量事件通过
   * {@link DesktopEventSubscriptions.onSessionFrame} 推送，若服务端返回 `streamGap` 缺口帧，
   * 主进程将自动拉取快照并通过 {@link DesktopEventSubscriptions.onSessionSnapshotRefresh} 通知。
   *
   * @param sessionId - 目标会话 ID
   * @param afterSeq - 起始续传序号（不含），默认 `0` 表示从当前最新位置或可回放起点开始
   * @returns 订阅建立确认标记
   */
  watchSession(sessionId: string, afterSeq?: string | number): Promise<{ watching: boolean }>;

  /**
   * 停止指定会话的服务端流式事件订阅并释放本地微批缓存。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionUnwatch}。
   * @param sessionId - 目标会话 ID
   */
  unwatchSession(sessionId: string): Promise<void>;

  /**
   * 向指定会话发送一条控制或对话指令（如提交轮次、插话、审批决策、斜杠命令等）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.sessionSendCommand}；若省略 `clientCmdId`，主进程会自动生成 UUID
   * 以保障命令幂等去重。
   *
   * @param req - 会话指令请求载荷
   * @returns 守护进程受理确认状态及关联轮次序号
   */
  sendSessionCommand(req: SendSessionCommandInput): Promise<SendSessionCommandResponse__Output>;

  /** 按 `clientCmdId` 查询权威命令受理与执行状态（BUG 0106：弱网/超时对账）。 */
  getSessionCommandResult?(
    req: GetSessionCommandResultInput,
  ): Promise<GetSessionCommandResultResponse__Output>;

  /**
   * 统一更新指定会话的标题、多选关联项目、标签绑定、置顶状态或已读位点。
   */
  updateSessionMetadata(req: UpdateSessionMetadataInput): Promise<SessionSummary__Output>;

  /**
   * 列举全局可复用的会话标签定义清单。
   */
  listTagDefinitions(): Promise<SessionTagDefinition__Output[]>;

  /**
   * 新建或更新一条会话标签定义（名称、自选 Lucide 图标与语义色）。
   */
  upsertTagDefinition(req: UpsertTagDefinitionInput): Promise<SessionTagDefinition__Output>;

  /**
   * 删除一条全局会话标签定义并级联清理各会话绑定。
   */
  deleteTagDefinition(tagId: string): Promise<void>;

  /**
   * 单事务批量删除多条全局标签定义并级联解绑对话与项目（`design/0082`）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionBatchDeleteTagDefinitions}；兼容旧版预加载与守护进程缺省场景。
   */
  batchDeleteTagDefinitions?(
    req: BatchDeleteTagDefinitionsInput,
  ): Promise<BatchDeleteTagDefinitionsResult>;

  /**
   * 将一个或多个源全局标签原子合并至目标保留标签（`design/0082`）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionMergeTagDefinitions}；兼容旧版预加载与守护进程缺省场景。
   */
  mergeTagDefinitions?(req: MergeTagDefinitionsInput): Promise<MergeTagDefinitionsResult>;

  /**
   * 批量为多个会话追加或移除全局标签绑定（`design/0082`）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.sessionBatchUpdateSessionTags}；兼容旧版预加载与守护进程缺省场景。
   */
  batchUpdateSessionTags?(
    req: BatchUpdateSessionTagsInput,
  ): Promise<BatchUpdateSessionTagsResult>;
}

/**
 * `verdor.core.v1.SessionService` 增量扩展的流式冷启动建会桥接契约。
 *
 * @remarks
 * 在 {@link VerdorDesktopApi} 上以 `Partial` 形式向后兼容混入，由平台适配器层统一实现，
 * 当远端或旧版 Preload 缺省时由上层透明回退至一元 `createSession`。
 */
export interface SessionBootstrapBridge {
  /** 发起流式建会并返回本次订阅的客户端 `requestId`；事件通过 `onSessionBootstrapFrame` 推送。 */
  createSessionStreamStart(req: CreateSessionInput, requestId?: string): Promise<{ requestId: string }>;

  /** 主动中止指定 `requestId` 的流式建会请求并触发服务端回滚清理。 */
  createSessionStreamCancel(requestId: string): Promise<void>;

  /** 订阅流式建会冷启动事件帧。 */
  onSessionBootstrapFrame(cb: (envelope: CreateSessionStreamEnvelope) => void): () => void;
}

/**
 * `verdor.core.v1.SessionService` 增量扩展的会话历史分叉桥接契约。
 */
export interface SessionForkBridge {
  /** 查询指定会话当前可分叉的历史消息锚点列表。 */
  listSessionForkPoints(sessionId: string): Promise<ListSessionForkPointsResponse__Output>;

  /** 从指定历史锚点或分支末梢创建平行顶层分叉会话。 */
  forkSession(req: ForkSessionInput): Promise<ForkSessionResponse__Output>;

  /** 执行原位三模态回退（对话 / 文件 / 对话与文件，Inclusive 含目标轮次并按需返还重编辑输入）。 */
  rollbackSession(req: RollbackSessionInput): Promise<RollbackSessionResponse__Output>;

  /** 对称恢复最近回退的对话轮次与/或工作区文件（原位重做）。 */
  redoSession(req: RedoSessionInput): Promise<RedoSessionResponse__Output>;

  /** 查询指定会话各轮次的可回退检查点摘要、累计变更文件统计与外部手改状态。 */
  listTurnCheckpoints(req: ListTurnCheckpointsInput): Promise<ListTurnCheckpointsResponse__Output>;

  /** 按需查询单个指定轮次检查点的累计变更统计、详细文件清单与外部手改状态。 */
  getTurnCheckpointDetail(
    req: GetTurnCheckpointDetailInput,
  ): Promise<GetTurnCheckpointDetailResponse__Output>;

  /** 查询指定轮次检查点相对当前实时工作区文件的 Unified Diff 对比。 */
  getTurnCheckpointDiff(
    req: GetTurnCheckpointDiffInput,
  ): Promise<GetTurnCheckpointDiffResponse__Output>;
}

/**
 * `verdor.core.v1.SessionService` 增量扩展的跨渠道对话接续桥接契约（`design/0050`）。
 *
 * @remarks
 * 在 {@link VerdorDesktopApi} 上以 `Partial` 形式向后兼容混入，由 Electron 与纯 Web 双适配器
 * 完整实现，旧版 Preload / Daemon 缺省时由上层优雅降级。
 */
export interface SessionContinuationBridge {
  /** 本机只读提取净化历史、披露接收方并计算目标上下文窗口预算（无外发副作用）。 */
  prepareContinuation(req: PrepareContinuationInput): Promise<PrepareContinuationResponse__Output>;

  /** 按游标分页读取指定 `previewId` 的净化后待外发历史正文。 */
  readContinuationPreview(
    req: ReadContinuationPreviewInput,
  ): Promise<ReadContinuationPreviewResponse__Output>;

  /** 启动服务端流式摘要生成并返回本次订阅 `requestId`；事件经 `onContinuationSummaryFrame` 推送。 */
  generateContinuationSummaryStart(
    req: GenerateContinuationSummaryInput,
    requestId?: string,
  ): Promise<{ requestId: string }>;

  /** 主动中止指定 `requestId` 对应的接续摘要生成流。 */
  generateContinuationSummaryCancel(requestId: string): Promise<void>;

  /** 订阅接续摘要生成流的进度与最终草案事件信封，返回幂等注销函数。 */
  onContinuationSummaryFrame(cb: (envelope: ContinuationSummaryStreamEnvelope) => void): () => void;

  /** 最终显式确认后提交跨渠道对话接续（全文或已审阅摘要 + 本轮新指令）。 */
  commitContinuation(req: CommitContinuationInput): Promise<CommitContinuationResponse__Output>;

  /** 查询指定跨渠道接续操作的当前阶段与核对信息。 */
  getContinuation(req: GetContinuationInput): Promise<GetContinuationResponse__Output>;

  /** 取消未提交预览或由用户显式结束 `reconcile_required` 核对态释放发送权。 */
  cancelContinuation(req: CancelContinuationInput): Promise<CancelContinuationResponse__Output>;
}

// ==============================
// 后台任务与交互式 PTY 终端控制接口契约
// ==============================

/**
 * 对应 `verdor.core.v1.BackgroundService` 的后台任务查询与 PTY 终端控制接口。
 */
export interface BackgroundDesktopApi {
  /**
   * 在工作区作用域内启动一个新的用户交互式 PTY 终端任务。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundCreateTerminal}。
   * @param req - 终端创建参数（工作区路径、终端尺寸、可选 Shell 与标题）
   * @returns 新建后台终端任务摘要
   */
  createUserTerminal(req: {
    /** 终端启动工作目录绝对路径。 */
    workspaceRoot: string;
    /** 指定启动的 Shell 可执行文件路径；省略时使用守护进程默认 Shell。 */
    shell?: string;
    /** 初始终端列数。 */
    cols: number;
    /** 初始终端行数。 */
    rows: number;
    /** 可选终端标签显示标题。 */
    title?: string;
  }): Promise<BackgroundTaskSummary__Output>;

  /**
   * 列出符合过滤条件的受管后台任务与交互式终端。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundList}；省略 `req` 时返回全部任务。
   * @param req - 可选过滤条件（所属会话、工作区或任务作用域）
   * @returns 后台任务摘要列表
   */
  listBackgroundTasks(req?: {
    /** 按所属会话 ID 过滤。 */
    sessionId?: string;
    /** 按所属工作区根目录过滤。 */
    workspaceRoot?: string;
    /** 按任务作用域过滤（会话级或工作区级）。 */
    scope?: TaskScope;
    /** 是否包含已结束或历史持久化的任务记录。 */
    includeHistorical?: boolean;
    /** 是否包含与当前会话关联的自动化计划投影。 */
    includeAutomations?: boolean;
  }): Promise<BackgroundTaskSummary__Output[]>;

  /**
   * 读取指定后台任务或定时计划的历史日志分片与结构化时间线事件。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundGetHistory}；兼容旧版预加载与守护进程缺省场景。
   */
  getBackgroundTaskHistory?(
    req: BackgroundTaskHistoryQuery,
  ): Promise<SerializedBackgroundTaskHistory>;

  /**
   * 删除指定已结束后台任务的历史持久化记录与日志文件。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundDeleteHistory}；删除前会先停止流监听。
   */
  deleteBackgroundTaskHistory?(
    taskId: string,
  ): Promise<DeleteBackgroundTaskHistoryResponse__Output>;

  /**
   * 订阅指定后台任务或 PTY 终端的增量输出与状态流。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.backgroundWatch}；事件经
   * {@link DesktopEventSubscriptions.onBackgroundFrame} 分发。
   *
   * @param taskId - 目标后台任务 ID
   * @param afterOffset - 起始字节偏移量（不含），默认 `0`
   * @returns 订阅建立确认标记
   */
  watchBackground(taskId: string, afterOffset?: string | number): Promise<{ watching: boolean }>;

  /**
   * 取消订阅指定后台任务或 PTY 终端的输出流。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundUnwatch}。
   * @param taskId - 目标后台任务 ID
   */
  unwatchBackground(taskId: string): Promise<void>;

  /**
   * 向运行中的交互式 PTY 终端写入标准输入数据。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundWriteInput}；字符串按 UTF-8 编码传输。
   * @param taskId - 目标后台任务 ID
   * @param data - 待写入的文本或二进制字节数组
   * @returns 控制操作结果及最新任务摘要
   */
  writePtyInput(taskId: string, data: string | Uint8Array): Promise<ControlBackgroundResponse__Output>;

  /**
   * 调整指定 PTY 终端的行列尺寸。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundResize}。
   * @param taskId - 目标后台任务 ID
   * @param cols - 目标列数
   * @param rows - 目标行数
   * @returns 控制操作结果及最新任务摘要
   */
  resizePty(taskId: string, cols: number, rows: number): Promise<ControlBackgroundResponse__Output>;

  /**
   * 声明当前桌面客户端接管目标 PTY 终端视口所有权并同步终端尺寸。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundClaimViewport}；用于多端协同查看同一终端时防尺寸抖动。
   * @param taskId - 目标后台任务 ID
   * @param cols - 当前视口列数
   * @param rows - 当前视口行数
   * @returns 控制操作结果及最新任务摘要
   */
  claimViewport(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output>;

  /**
   * 终止指定的后台任务或交互式 PTY 终端进程。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.backgroundKill}；主进程调用前会先停止对该任务的流监听。
   *
   * @param taskId - 目标后台任务 ID
   * @param force - 是否强制杀死进程（如 `SIGKILL`），默认 `false`
   * @returns 控制操作结果及最新任务摘要
   */
  killBackgroundTask(taskId: string, force?: boolean): Promise<ControlBackgroundResponse__Output>;

  /**
   * 在指定会话或工作区目录启动单命令 PTY 快捷终端（`design/0104`）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundRunQuickShell}；兼容旧版预加载缺省场景。
   */
  runQuickShell?(req: RunQuickShellInput): Promise<RunQuickShellResponse__Output>;

  /**
   * 分页或按关键字检索快捷终端清洗后的完整输出文本（`design/0104`）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.backgroundGetQuickShellTranscript}；兼容旧版预加载缺省场景。
   */
  getQuickShellTranscript?(
    req: GetQuickShellTranscriptInput,
  ): Promise<GetQuickShellTranscriptResponse__Output>;
}

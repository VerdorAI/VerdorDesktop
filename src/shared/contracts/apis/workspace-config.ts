/**
 * `[Shared]` 工作区服务、脱敏配置服务与主进程推送事件订阅接口契约。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口定义，运行于 `[Shared]` 共享层。
 * 对应设计与规范见 `spec/0002`、`spec/0004`、`design/0001`、`design/0010` 与 `design/0030`
 * （Write-Only 凭据更新与严格脱敏摘要边界）。
 */

import type { IPC_EVENTS, IPC_INVOKE } from '../channels';
import type {
  CallbackFrame__Output,
  CommitWorkspaceChangesInput,
  CommitWorkspaceChangesResponse__Output,
  ConnectionState,
  CreateHarnessAccountInput,
  CreateHarnessAccountResponse__Output,
  CreateWorktreeInput,
  CustomAcpProviderSummary__Output,
  DeleteCustomAcpProviderInput,
  DeleteCustomAcpProviderResponse__Output,
  DeleteHarnessAccountInput,
  DeleteHarnessAccountResponse__Output,
  DeleteMcpServerInput,
  DeleteMcpServerResult,
  DeleteModelCatalogBindingInput,
  DeleteModelCatalogBindingResponse__Output,
  DeleteModelProviderInput,
  DeleteModelProviderResponse__Output,
  DeleteProviderAuthInput,
  DeleteProviderAuthResponse__Output,
  DetectSystemProxyInput,
  DetectSystemProxyResponseDto,
  DiscardWorkspaceFilesInput,
  DiscardWorkspaceFilesResponse__Output,
  FetchProviderModelsInput,
  FetchProviderModelsResponse__Output,
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetFileDiffContentsInput,
  GetFileDiffContentsResponse__Output,
  GetFileDiffInput,
  GetFileDiffResponse__Output,
  GetGitCommitDetailInput,
  GetGitCommitDetailResponse__Output,
  GetGitCommitFileDiffInput,
  GetGitStatusResponse__Output,
  GetHarnessThirdPartyModelsInput,
  GetHarnessThirdPartyModelsResponse__Output,
  GetIdentityResponse__Output,
  GetPlatformAICapabilityStatusResponse__Output,
  HarnessConfigSummary__Output,
  ImportSkillInput,
  ImportSkillResult,
  ListDirectoryInput,
  ListDirectoryResponse__Output,
  ListGitCommitsInput,
  ListGitCommitsResponse__Output,
  ListHarnessAccountsInput,
  ListHarnessAccountsResponse__Output,
  ListModelRegistryOverviewResponse__Output,
  ListSkillsInput,
  McpServerSummaryDto,
  MentionCandidate__Output,
  ModelProviderSummary__Output,
  NoticeFrame__Output,
  ProviderPreset__Output,
  ReadExternalFileInput,
  ReadExternalFileResult,
  ReadSkillContentInput,
  ReadSkillContentResponse__Output,
  ReadWorkspaceFileInput,
  ReadWorkspaceFileResult,
  WriteWorkspaceFileInput,
  WriteWorkspaceFileResult,
  RemoveWorktreeInput,
  ResolveModelMetadataInput,
  ResolveModelMetadataResponse__Output,
  SaveHarnessThirdPartyModelsInput,
  SaveHarnessThirdPartyModelsResponse__Output,
  ScanLocalSkillsInput,
  ScanLocalSkillsResult,
  SearchModelCatalogInput,
  SearchModelCatalogResponse__Output,
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SetDefaultHarnessAccountInput,
  SetDefaultHarnessAccountResponse__Output,
  SetMcpServerEnabledInput,
  SetProviderAuthInput,
  SetProviderAuthResponse__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  StageWorkspaceFilesInput,
  StageWorkspaceFilesResponse__Output,
  StreamErrorEvent,
  SuggestCommitMessageInput,
  SuggestCommitMessageResponse__Output,
  TestCapabilityModelInput,
  TestCapabilityModelResponse__Output,
  TestNetworkProxyInput,
  TestNetworkProxyResponseDto,
  TestProviderConnectionInput,
  TestProviderConnectionResponse__Output,
  UpdateHarnessAccountInput,
  UpdateHarnessAccountResponse__Output,
  UpdateHarnessConfigInput,
  UpdateSessionSkillsInput,
  UpdateSessionSkillsResult,
  UpdateSettingsInput,
  UpsertCustomAcpProviderInput,
  UpsertMcpServerInput,
  UpsertModelCatalogBindingInput,
  UpsertModelCatalogBindingResponse__Output,
  UpsertModelProviderInput,
  WatchWorkspaceDirsInput,
  WatchWorkspaceDirsResponse__Output,
  WithNodeId,
  WorktreeInfo__Output,
} from '../../types/index';

// ==============================
// 工作区查询接口契约
// ==============================

/**
 * 对应 `verdor.core.v1.WorkspaceService` 的工作区检索、Git 与命令列表接口。
 */
export interface WorkspaceDesktopApi {
  /**
   * 检索工作区中的文件或目录，为 `@` 引用输入提供候选项。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceCompleteMention}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @param query - 用户输入的匹配关键字
   * @param limit - 最大返回条数，主进程默认 `20`
   * @returns 按相关性排序的引用候选列表
   */
  completeMention(
    workspaceRoot: string,
    query: string,
    limit?: number,
  ): Promise<MentionCandidate__Output[]>;

  /**
   * 获取指定工作区的 Git 仓库分支、超前/落后提交与文件变更状态。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceGetGitStatus}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @returns Git 状态摘要及变更文件列表
   */
  getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output>;

  /**
   * 列出指定工作区所属仓库的全部 Git Worktree。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceListWorktrees}。
   * @param workspaceRoot - 工作区根目录绝对路径
   * @returns Worktree 描述信息列表
   */
  listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]>;

  /**
   * 列出指定工作区、会话或虚拟项目下可发现的 Agent 技能（Skill）清单。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceListSkills}。
   * @param workspaceRootOrInput - 工作区根目录路径或扩展查询参数 {@link ListSkillsInput}
   * @returns 技能元信息列表
   */
  listSkills(workspaceRootOrInput: string | ListSkillsInput): Promise<SkillInfo__Output[]>;

  /**
   * 列出指定会话上下文内可用的斜杠命令（Slash Command）清单。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.workspaceListCommands}。
   * @param sessionId - 目标会话 ID
   * @returns 斜杠命令元信息列表
   */
  listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]>;
}

/**
 * 对应 `verdor.core.v1.WorkspaceService` 增量扩展的 Worktree 写操作、直接 FS 与 Git 读写桥接契约。
 *
 * @remarks
 * 在 {@link VerdorDesktopApi} 上以 `Partial` 形式向后兼容混入，客户端适配器层（{@link VerdorClient}）
 * 统一提供完整方法，并在旧版预加载或守护进程缺口时抛出带 `UNIMPLEMENTED` 信息的异常供上层降级。
 */
export interface WorkspaceDirectBridge {
  /** 为工作区创建新的隔离 Git Worktree。 */
  createWorktree(req: CreateWorktreeInput): Promise<WorktreeInfo__Output>;

  /** 移除工作区关联的非主 Git Worktree。 */
  removeWorktree(req: RemoveWorktreeInput): Promise<boolean>;

  /** 拉取指定文件的 Unified Diff（含已暂存、未暂存及未跟踪新文件）。 */
  getFileDiff(req: GetFileDiffInput): Promise<GetFileDiffResponse__Output>;

  /** 拉取指定文件双侧（或未合并冲突三阶段）完整 UTF-8 原文与元信息（`design/0103`）。 */
  getFileDiffContents?(
    req: GetFileDiffContentsInput,
  ): Promise<GetFileDiffContentsResponse__Output>;

  /** 分页查询指定工作区 Git 只读提交历史与可选引用候选（`design/0070`）。 */
  listGitCommits?(req: ListGitCommitsInput): Promise<ListGitCommitsResponse__Output>;

  /** 查询指定提交的完整元信息与变更文件清单（`design/0070`）。 */
  getGitCommitDetail?(req: GetGitCommitDetailInput): Promise<GetGitCommitDetailResponse__Output>;

  /** 拉取指定提交中单个文件的 Unified Diff（`design/0070`）。 */
  getGitCommitFileDiff?(req: GetGitCommitFileDiffInput): Promise<GetFileDiffResponse__Output>;

  /** 暂存或取消暂存指定工作区文件并返回最新 Git 状态。 */
  stageWorkspaceFiles(req: StageWorkspaceFilesInput): Promise<StageWorkspaceFilesResponse__Output>;

  /** 丢弃/回滚指定工作区文件变更并返回最新 Git 状态。 */
  discardWorkspaceFiles(
    req: DiscardWorkspaceFilesInput,
  ): Promise<DiscardWorkspaceFilesResponse__Output>;

  /** 提交已暂存工作区变更并返回新提交哈希与最新 Git 状态。 */
  commitWorkspaceChanges(
    req: CommitWorkspaceChangesInput,
  ): Promise<CommitWorkspaceChangesResponse__Output>;

  /** 基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，`design/0067`）。 */
  suggestCommitMessage?(
    req: SuggestCommitMessageInput,
  ): Promise<SuggestCommitMessageResponse__Output>;

  /** 按层读取工作区受控目录内容（遵循 `os.Root` 沙箱与 `.gitignore` 规则）。 */
  listDirectory(req: ListDirectoryInput): Promise<ListDirectoryResponse__Output>;

  /** 安全读取工作区文本文件（硬上限 256 KiB）或白名单图像内容（上限 2 MiB）。 */
  readWorkspaceFile(req: ReadWorkspaceFileInput): Promise<ReadWorkspaceFileResult>;

  /** 在工作区边界内将 UTF-8 文本安全写回已有常规文件（支持可选 SHA-256 乐观锁）。 */
  writeWorkspaceFile?(req: WriteWorkspaceFileInput): Promise<WriteWorkspaceFileResult>;

  /** 读取工作区之外受控常规外部文件的只读正文或白名单图像内容。 */
  readExternalFile?(req: ReadExternalFileInput): Promise<ReadExternalFileResult>;

  /** 向守护进程注册当前展开目录的 `fsnotify` 变更监听（上限 256 目录）。 */
  watchWorkspaceDirs(req: WatchWorkspaceDirsInput): Promise<WatchWorkspaceDirsResponse__Output>;

  /**
   * 更新指定会话的动态技能启用/禁用开关并返回最新生效快照。
   * 对应通道 {@link IPC_INVOKE.workspaceUpdateSessionSkills}。
   */
  updateSessionSkills(req: UpdateSessionSkillsInput): Promise<UpdateSessionSkillsResult>;

  /**
   * 同步解析渲染层拖拽或文件选择器产生的本地 `File` 对象对应的真实本机磁盘路径。
   *
   * @remarks
   * 在 Electron 运行时通过 `webUtils.getPathForFile` 返回本机绝对路径；纯 Web 或内存剪贴板图像返回空串 `''`。
   */
  /** 同步解析渲染层拖拽或文件选择器产生的本地 `File` 对象对应的真实本机磁盘路径。 */
  getPathForFile?(file: unknown): string;

  /** 只读预览指定已发现技能的 `SKILL.md` 正文与参考资料清单（`design/0037`）。 */
  readSkillContent?(req: ReadSkillContentInput): Promise<ReadSkillContentResponse__Output>;

  /** 只读扫描本机与工作区未托管的 `SKILL.md` 技能候选清单（`design/0037`）。 */
  scanLocalSkills?(req?: ScanLocalSkillsInput): Promise<ScanLocalSkillsResult>;

  /** 从 Git 仓库或本地目录安全导入技能至全局或工作区托管目录（`design/0037`）。 */
  importSkill?(req: ImportSkillInput): Promise<ImportSkillResult>;
}

/**
 * 冻结的 `WorkspaceService` 增量扩展桌面桥接契约别名（与 {@link WorkspaceDirectBridge} 等价）。
 */
export type DesktopWorkspaceBridge = WorkspaceDirectBridge;

// ==============================
// 脱敏配置与诊断接口契约
// ==============================

/**
 * 对应 `verdor.core.v1.ConfigService` 的脱敏配置、节点身份与诊断检查接口。
 */
export interface ConfigDesktopApi {
  /**
   * 获取守护进程严格脱敏后的全局配置摘要（不含任何明文密钥或令牌）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configGetSummary}。
   * @returns 脱敏配置摘要响应
   */
  getConfigSummary(): Promise<GetConfigSummaryResponse__Output>;

  /**
   * 获取守护进程节点的身份标识、主机哈希与 TLS/Noise 公钥指纹。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configGetIdentity}。
   * @returns 节点身份与公钥指纹摘要
   */
  getIdentity(): Promise<GetIdentityResponse__Output>;

  /**
   * 获取守护进程运行路径、数据库连通性与全局指令文件加载诊断信息。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configGetDiagnostics}。
   * @returns 节点诊断检查响应
   */
  getDiagnostics(): Promise<GetDiagnosticsResponse__Output>;

  /**
   * 批量解析模型上下文窗口、模态与能力元信息（本地配置优先，回退至 models.dev 目录缓存）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.configResolveModelMetadata}；旧版 Preload 或旧版 Daemon 可能缺省。
   * @param req - 模型元信息批量查询载荷
   * @returns 匹配结果与目录元信息快照
   */
  resolveModelMetadata?(req: ResolveModelMetadataInput): Promise<ResolveModelMetadataResponse__Output>;

  /** 更新指定执行引擎（Harness）的非敏感配置项（含隔离模式切换）。 */
  updateHarnessConfig?(req: UpdateHarnessConfigInput): Promise<HarnessConfigSummary__Output>;

  /** 列举指定外部引擎的全部多账号列表（`design/0068`）。 */
  listHarnessAccounts?(req: ListHarnessAccountsInput): Promise<ListHarnessAccountsResponse__Output>;
  /** 为指定外部引擎新建受管隔离账号（`design/0068`）。 */
  createHarnessAccount?(
    req: CreateHarnessAccountInput,
  ): Promise<CreateHarnessAccountResponse__Output>;
  /** 增量更新指定外部引擎账号配置（`design/0068`）。 */
  updateHarnessAccount?(
    req: UpdateHarnessAccountInput,
  ): Promise<UpdateHarnessAccountResponse__Output>;
  /** 删除指定外部引擎受管账号（`design/0068`）。 */
  deleteHarnessAccount?(
    req: DeleteHarnessAccountInput,
  ): Promise<DeleteHarnessAccountResponse__Output>;
  /** 切换指定外部引擎的默认建会账号（`design/0068`）。 */
  setDefaultHarnessAccount?(
    req: SetDefaultHarnessAccountInput,
  ): Promise<SetDefaultHarnessAccountResponse__Output>;
  /** 读取指定外部引擎与账号的原生第三方模型与提供商配置（BUG 0160）。 */
  getHarnessThirdPartyModels?(
    req: GetHarnessThirdPartyModelsInput,
  ): Promise<GetHarnessThirdPartyModelsResponse__Output>;
  /** 双向同步写回外部引擎原生第三方模型与提供商配置（BUG 0160）。 */
  saveHarnessThirdPartyModels?(
    req: SaveHarnessThirdPartyModelsInput,
  ): Promise<SaveHarnessThirdPartyModelsResponse__Output>;
  /** 在本地标准模型目录缓存中检索与计算推荐映射候选（`design/0069`）。 */
  searchModelCatalog?(req: SearchModelCatalogInput): Promise<SearchModelCatalogResponse__Output>;
  /** 聚合返回各引擎未识别上下文模型与已登记映射台账（`design/0069`）。 */
  listModelRegistryOverview?(): Promise<ListModelRegistryOverviewResponse__Output>;
  /** 新增或更新模型上下文/标准目录映射绑定（`design/0069`）。 */
  upsertModelCatalogBinding?(
    req: UpsertModelCatalogBindingInput,
  ): Promise<UpsertModelCatalogBindingResponse__Output>;
  /** 移除指定模型上下文/标准目录映射绑定（`design/0069`）。 */
  deleteModelCatalogBinding?(
    req: DeleteModelCatalogBindingInput,
  ): Promise<DeleteModelCatalogBindingResponse__Output>;

  /** 更新全局默认模型、思考深度与 Bamboo 平台内置高阶能力配置。 */
  updateSettings?(req: UpdateSettingsInput): Promise<GetConfigSummaryResponse__Output>;

  /** 新增或更新模型服务商端点与模型列表配置。 */
  upsertModelProvider?(req: UpsertModelProviderInput): Promise<ModelProviderSummary__Output>;

  /** 删除指定模型服务商及其关联凭据。 */
  deleteModelProvider?(req: DeleteModelProviderInput): Promise<DeleteModelProviderResponse__Output>;

  /** Write-Only 单向写入服务商 API 密钥或环境变量引用（绝不落盘客户端、绝不回传明文）。 */
  setProviderAuth?(req: SetProviderAuthInput): Promise<SetProviderAuthResponse__Output>;

  /** 清除指定模型服务商已保存的凭据。 */
  deleteProviderAuth?(req: DeleteProviderAuthInput): Promise<DeleteProviderAuthResponse__Output>;

  /** 按协议方言执行服务商鉴权连通测速（支持草稿内存试测）。 */
  testProviderConnection?(
    req: TestProviderConnectionInput,
  ): Promise<TestProviderConnectionResponse__Output>;

  /** 对已配置高阶能力模型执行最小真实 Complete 试测（`design/0067`）。 */
  testCapabilityModel?(
    req?: TestCapabilityModelInput,
  ): Promise<TestCapabilityModelResponse__Output>;

  /** 读取平台内置高阶能力实时状态与最近 20 条脱敏调用记录（`design/0067`）。 */
  getPlatformAICapabilityStatus?(): Promise<GetPlatformAICapabilityStatusResponse__Output>;

  /** 按协议方言在线拉取服务商可用模型列表并富化元信息。 */
  fetchProviderModels?(
    req: FetchProviderModelsInput,
  ): Promise<FetchProviderModelsResponse__Output>;

  /** 获取守护进程权威内置的预置模型服务商模板清单。 */
  listProviderPresets?(): Promise<ProviderPreset__Output[]>;

  /** 新增或更新自定义外部编码助手（仅回传脱敏 `envKeys`）。 */
  upsertCustomAcpProvider?(
    req: UpsertCustomAcpProviderInput,
  ): Promise<CustomAcpProviderSummary__Output>;

  /** 删除指定自定义外部编码助手。 */
  deleteCustomAcpProvider?(
    req: DeleteCustomAcpProviderInput,
  ): Promise<DeleteCustomAcpProviderResponse__Output>;

  /** 列举当前节点全部 MCP 服务器实时连通态与工具摘要（含手工配置与插件托管）。 */
  listMcpServers?(): Promise<McpServerSummaryDto[]>;
  /** 新增或局部更新自定义 MCP 服务器配置。 */
  upsertMcpServer?(req: UpsertMcpServerInput): Promise<McpServerSummaryDto>;
  /** 删除自定义 MCP 服务器配置。 */
  deleteMcpServer?(req: DeleteMcpServerInput): Promise<DeleteMcpServerResult>;
  /** 启停指定自定义 MCP 服务器。 */
  setMcpServerEnabled?(req: SetMcpServerEnabledInput): Promise<McpServerSummaryDto>;
  /** 触发指定 MCP 服务器强制重连与工具重载。 */
  reconnectMcpServer?(name: string): Promise<McpServerSummaryDto>;
  /** 探测当前节点宿主机操作系统代理快照（`design/0089`）。 */
  detectSystemProxy?(req?: DetectSystemProxyInput): Promise<DetectSystemProxyResponseDto>;
  /** 通过当前节点网络栈执行代理连通性测试（`design/0089`）。 */
  testNetworkProxy?(req?: TestNetworkProxyInput): Promise<TestNetworkProxyResponseDto>;
}

/**
 * 对应 `verdor.core.v1.ConfigService` 的增量配置读写与 Write-Only 凭据托管桥接契约。
 */
export interface ConfigWriteBridge {
  /** 更新指定执行引擎（Harness）的非敏感配置项（含 `isolationMode` 隔离模式切换）。 */
  updateHarnessConfig(req: UpdateHarnessConfigInput): Promise<HarnessConfigSummary__Output>;
  /** 列举指定外部引擎的全部多账号列表（`design/0068`）。 */
  listHarnessAccounts?(req: ListHarnessAccountsInput): Promise<ListHarnessAccountsResponse__Output>;
  /** 为指定外部引擎新建受管隔离账号（`design/0068`）。 */
  createHarnessAccount?(
    req: CreateHarnessAccountInput,
  ): Promise<CreateHarnessAccountResponse__Output>;
  /** 增量更新指定外部引擎账号配置（`design/0068`）。 */
  updateHarnessAccount?(
    req: UpdateHarnessAccountInput,
  ): Promise<UpdateHarnessAccountResponse__Output>;
  /** 删除指定外部引擎受管账号（`design/0068`）。 */
  deleteHarnessAccount?(
    req: DeleteHarnessAccountInput,
  ): Promise<DeleteHarnessAccountResponse__Output>;
  /** 切换指定外部引擎的默认建会账号（`design/0068`）。 */
  setDefaultHarnessAccount?(
    req: SetDefaultHarnessAccountInput,
  ): Promise<SetDefaultHarnessAccountResponse__Output>;
  /** 读取指定外部引擎与账号的原生第三方模型与提供商配置（BUG 0160）。 */
  getHarnessThirdPartyModels?(
    req: GetHarnessThirdPartyModelsInput,
  ): Promise<GetHarnessThirdPartyModelsResponse__Output>;
  /** 双向同步写回外部引擎原生第三方模型与提供商配置（BUG 0160）。 */
  saveHarnessThirdPartyModels?(
    req: SaveHarnessThirdPartyModelsInput,
  ): Promise<SaveHarnessThirdPartyModelsResponse__Output>;
  /** 在本地标准模型目录缓存中检索与计算推荐映射候选（`design/0069`）。 */
  searchModelCatalog?(req: SearchModelCatalogInput): Promise<SearchModelCatalogResponse__Output>;
  /** 聚合返回各引擎未识别上下文模型与已登记映射台账（`design/0069`）。 */
  listModelRegistryOverview?(): Promise<ListModelRegistryOverviewResponse__Output>;
  /** 新增或更新模型上下文/标准目录映射绑定（`design/0069`）。 */
  upsertModelCatalogBinding?(
    req: UpsertModelCatalogBindingInput,
  ): Promise<UpsertModelCatalogBindingResponse__Output>;
  /** 移除指定模型上下文/标准目录映射绑定（`design/0069`）。 */
  deleteModelCatalogBinding?(
    req: DeleteModelCatalogBindingInput,
  ): Promise<DeleteModelCatalogBindingResponse__Output>;
  /** 更新全局默认模型、思考深度与 Bamboo 平台内置高阶能力配置。 */
  updateSettings(req: UpdateSettingsInput): Promise<GetConfigSummaryResponse__Output>;
  /** 新增或更新模型服务商端点与模型列表配置。 */
  upsertModelProvider(req: UpsertModelProviderInput): Promise<ModelProviderSummary__Output>;
  /** 删除指定模型服务商及其关联凭据。 */
  deleteModelProvider(req: DeleteModelProviderInput): Promise<DeleteModelProviderResponse__Output>;
  /** Write-Only 单向写入服务商 API 密钥或环境变量引用（响应仅返回脱敏掩码）。 */
  setProviderAuth(req: SetProviderAuthInput): Promise<SetProviderAuthResponse__Output>;
  /** 清除指定模型服务商已保存的凭据。 */
  deleteProviderAuth(req: DeleteProviderAuthInput): Promise<DeleteProviderAuthResponse__Output>;
  /** 按协议方言执行服务商鉴权连通测速（支持草稿内存试测）。 */
  testProviderConnection(
    req: TestProviderConnectionInput,
  ): Promise<TestProviderConnectionResponse__Output>;
  /** 对已配置高阶能力模型执行最小真实 Complete 试测（`design/0067`）。 */
  testCapabilityModel?(
    req?: TestCapabilityModelInput,
  ): Promise<TestCapabilityModelResponse__Output>;
  /** 读取平台内置高阶能力实时状态与最近 20 条脱敏调用记录（`design/0067`）。 */
  getPlatformAICapabilityStatus?(): Promise<GetPlatformAICapabilityStatusResponse__Output>;
  /** 按协议方言在线拉取服务商可用模型列表并富化元信息。 */
  fetchProviderModels(
    req: FetchProviderModelsInput,
  ): Promise<FetchProviderModelsResponse__Output>;
  /** 获取守护进程权威内置的预置模型服务商模板清单。 */
  listProviderPresets(): Promise<ProviderPreset__Output[]>;
  /** 新增或更新自定义外部编码助手（仅回传脱敏 `envKeys`）。 */
  upsertCustomAcpProvider(
    req: UpsertCustomAcpProviderInput,
  ): Promise<CustomAcpProviderSummary__Output>;
  /** 删除指定自定义外部编码助手。 */
  deleteCustomAcpProvider(
    req: DeleteCustomAcpProviderInput,
  ): Promise<DeleteCustomAcpProviderResponse__Output>;
  /** 列举当前节点全部 MCP 服务器实时连通态与工具摘要。 */
  listMcpServers(): Promise<McpServerSummaryDto[]>;
  /** 新增或局部更新自定义 MCP 服务器配置。 */
  upsertMcpServer(req: UpsertMcpServerInput): Promise<McpServerSummaryDto>;
  /** 删除自定义 MCP 服务器配置。 */
  deleteMcpServer(req: DeleteMcpServerInput): Promise<DeleteMcpServerResult>;
  /** 启停指定自定义 MCP 服务器。 */
  setMcpServerEnabled(req: SetMcpServerEnabledInput): Promise<McpServerSummaryDto>;
  /** 触发指定 MCP 服务器强制重连与工具重载。 */
  reconnectMcpServer(name: string): Promise<McpServerSummaryDto>;
  /** 探测当前节点宿主机操作系统代理快照（`design/0089`）。 */
  detectSystemProxy?(req?: DetectSystemProxyInput): Promise<DetectSystemProxyResponseDto>;
  /** 通过当前节点网络栈执行代理连通性测试（`design/0089`）。 */
  testNetworkProxy?(req?: TestNetworkProxyInput): Promise<TestNetworkProxyResponseDto>;
}

// ==============================
// 主进程推送事件订阅接口契约
// ==============================

/**
 * 主进程广播的窗口可靠可见性变更事件载荷（BUG 0087 主线 D，严格防回归 BUG 0025）。
 *
 * @remarks
 * 仅在窗口被系统级最小化或隐藏时下发 `visible: false`，绝不将失焦（`blur`）视作不可见；
 * 不确定时一律按 `visible: true` 处理。
 */
export interface WindowVisibilityEvent {
  /** 窗口当前是否对用户可见。 */
  readonly visible: boolean;
  /** 触发该可见性状态变更的来源事件。 */
  readonly reason: 'minimize' | 'hide' | 'restore' | 'show' | 'ready';
}

/**
 * 主进程广播的主窗口原生全屏态变更事件载荷。
 */
export interface WindowFullscreenEvent {
  /** 窗口当前是否处于系统原生全屏模式。 */
  readonly fullscreen: boolean;
}

/**
 * 主进程广播的主窗口最大化/还原态变更事件载荷。
 */
export interface WindowMaximizedEvent {
  /** 窗口当前是否处于最大化状态。 */
  readonly maximized: boolean;
}

/**
 * 渲染层订阅主进程单向广播事件的回调注册接口集合。
 *
 * @remarks
 * 所有方法均返回幂等注销函数 `() => void`，调用方必须在组件卸载或 `useEffect`
 * 清理阶段执行返回句柄以防止监听泄漏。
 */
export interface DesktopEventSubscriptions {
  /**
   * 订阅守护进程连接状态变化事件。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.connectionState}。
   * @param cb - 连接状态变更回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onConnectionState(cb: (state: ConnectionState) => void): () => void;

  /**
   * 订阅守护进程级轻量通知帧事件（心跳、会话/审批/后台任务及插件变更通知）。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.noticeFrame}。
   * @param cb - 收到通知帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onNotice(cb: (frame: WithNodeId<NoticeFrame__Output>) => void): () => void;

  /**
   * 订阅守护进程纯内存瞬时回调补充事件（`CallbackService.SubscribeCallbacks`）。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.callbackFrame}；用于长耗时编辑流式进度与片段预览等瞬时 UI 行为，旧版节点或 Preload 可缺省。
   * @param cb - 收到回调帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onCallbackFrame?(cb: (frame: WithNodeId<CallbackFrame__Output>) => void): () => void;

  /**
   * 订阅已监听会话的增量服务端事件帧。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.sessionFrame}；帧流在主进程或适配器层经过微批合并。
   * @param cb - 收到会话事件帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onSessionFrame(cb: (frame: WithNodeId<SessionServerFrame__Output>) => void): () => void;

  /**
   * 订阅因断流缺口或重连触发的会话全量快照刷新通知。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.sessionSnapshotRefresh}。
   * @param cb - 收到全量快照刷新载荷时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onSessionSnapshotRefresh(cb: (payload: WithNodeId<SessionSnapshotRefreshEvent>) => void): () => void;

  /**
   * 订阅后台任务与交互式 PTY 终端的状态及输出帧。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.backgroundFrame}。
   * @param cb - 收到序列化后台帧时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onBackgroundFrame(cb: (frame: WithNodeId<SerializedBackgroundFrame>) => void): () => void;

  /**
   * 订阅主进程流订阅中心或快照补偿阶段的流式异常通知。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.streamError}。
   * @param cb - 收到流异常事件时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onStreamError(cb: (info: WithNodeId<StreamErrorEvent>) => void): () => void;

  /**
   * 订阅主窗口可靠可见性变更事件（最小化/隐藏/恢复/展示；不含 `blur`）。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.windowVisibility}；旧版 Preload 或纯 Web 端可缺省。
   * @param cb - 收到窗口可见性状态变更时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onWindowVisibility?(cb: (event: WindowVisibilityEvent) => void): () => void;

  /**
   * 查询当前窗口是否处于系统原生全屏态。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.windowGetFullscreen}；旧版 Preload 或纯 Web 端可缺省。
   */
  getWindowFullscreen?(): Promise<boolean>;

  /**
   * 订阅主窗口原生全屏态进入/退出事件。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.windowFullscreen}；旧版 Preload 或纯 Web 端可缺省。
   * @param cb - 收到全屏态变更时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onWindowFullscreen?(cb: (event: WindowFullscreenEvent) => void): () => void;

  /**
   * 查询当前主窗口是否处于最大化态。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.windowGetMaximized}；旧版 Preload 或纯 Web 端可缺省。
   */
  getWindowMaximized?(): Promise<boolean>;

  /**
   * 订阅主窗口最大化/还原态变更事件。
   *
   * @remarks 对应通道 {@link IPC_EVENTS.windowMaximized}；旧版 Preload 或纯 Web 端可缺省。
   * @param cb - 收到最大化态变更时的回调函数
   * @returns 幂等的取消订阅函数；重复调用安全
   */
  onWindowMaximized?(cb: (event: WindowMaximizedEvent) => void): () => void;

  /** 最小化当前桌面主窗口至任务栏（Windows / Linux 自绘窗口控制键）。 */
  minimizeWindow?(): Promise<void>;

  /** 切换当前桌面主窗口最大化/还原态（Windows / Linux 自绘窗口控制键）。 */
  toggleMaximizeWindow?(): Promise<boolean>;

  /** 请求关闭当前桌面主窗口（Windows / Linux 下触发隐藏至托盘或降级最小化，非直接退出）。 */
  closeWindow?(): Promise<void>;
}

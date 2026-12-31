/**
 * `[Main]` VerdorDesktop 主进程统一 gRPC RPC 门面，整合连接池、流编排器与全部领域服务包装器（`design/0001`、`design/0085`、`design/0094`）。
 *
 * @remarks
 * 向 `ConnectionManager` 与 IPC 注册层暴露统一的节点级方法与 `forNode(nodeId)` 定向视图，
 * 屏蔽底层多设备通道池、单路代次切流与双向流事件桥接细节。
 */

import { EventEmitter } from 'node:events';
import type {
  ArtifactEventFrameDto,
  AttachProjectMountInput,
  AttachProjectMountResult,
  AttachTempCloneMountInput,
  AttachTempCloneMountResult,
  AutomationRunDetailDto,
  AutomationScheduleDto,
  AutomationScheduleInputDto,
  BackgroundTaskHistoryQuery,
  BackgroundTaskSummary__Output,
  BatchDeleteTagDefinitionsInput,
  BatchDeleteTagDefinitionsResult,
  BatchUpdateRepoTagsInput,
  BatchUpdateRepoTagsResult,
  BatchUpdateSessionTagsInput,
  BatchUpdateSessionTagsResult,
  CallbackFrame__Output,
  CancelContinuationInput,
  CancelContinuationResponse__Output,
  CheckDaemonUpdateResponse__Output,
  CheckHarnessCatalogUpdatesInput,
  CheckHarnessCatalogUpdatesResponse__Output,
  CheckMarketUpdatesInput,
  CheckMarketUpdatesResult,
  CompletePluginMentionInput,
  CompletePluginMentionResult,
  CommitContinuationInput,
  CommitContinuationResponse__Output,
  ComposerDraftInput,
  ComposerDraft__Output,
  ContinuationSummaryStreamEnvelope,
  ControlBackgroundResponse__Output,
  CreateAutomationResultDto,
  CreateDirectPairLinkResultDto,
  CreateProjectInput,
  CreateSessionInput,
  CreateSessionStreamEnvelope,
  CustomAcpProviderSummary__Output,
  DaemonBrowserCookieEntry,
  DaemonBrowserImportCookiesResult,
  DeleteAutomationInputDto,
  DeleteAutomationResultDto,
  DeleteBackgroundTaskHistoryResponse__Output,
  DeleteCustomAcpProviderInput,
  DeleteCustomAcpProviderResponse__Output,
  DeleteMcpServerInput,
  DeleteMcpServerResult,
  DeleteModelProviderInput,
  DeleteModelProviderResponse__Output,
  DeleteProjectInput,
  DeleteProviderAuthInput,
  DeleteProviderAuthResponse__Output,
  DetectSystemProxyInput,
  DetectSystemProxyResponseDto,
  DeleteSessionResponse__Output,
  DetachProjectMountInput,
  DirectCredentialSummaryDto,
  DiscoverProjectWorktreesInput,
  DiscoverProjectWorktreesResult,
  EvaluatePluginActivationsInput,
  EvaluatePluginActivationsResult,
  ExportDiagnosticLogsRequest,
  ExportDiagnosticLogsResponse__Output,
  ExternalPluginInspectionDto,
  FetchProviderModelsInput,
  FetchProviderModelsResponse__Output,
  ForkSessionInput,
  ForkSessionResponse__Output,
  GenerateContinuationSummaryInput,
  GetConfigSummaryResponse__Output,
  GetContinuationInput,
  GetContinuationResponse__Output,
  GetDiagnosticsResponse__Output,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetMarketItemInput,
  GetPluginSecretStatusInput,
  GetPluginSecretStatusResult,
  RescanMarketplaceCapabilitiesInput,
  RescanMarketplaceCapabilitiesResult,
  SetExternalCapabilityDecisionInput,
  SetExternalCapabilityDecisionResult,
  GetPluginViewInput,
  GetPluginViewResult,
  GetProviderUsageDetailInput,
  GetQuickShellTranscriptInput,
  GetQuickShellTranscriptResponse__Output,
  GetSessionCommandResultInput,
  GetSessionCommandResultResponse__Output,
  GetSessionSnapshotResponse__Output,
  GetTurnCheckpointDetailInput,
  GetTurnCheckpointDetailResponse__Output,
  GetTurnCheckpointDiffInput,
  GetTurnCheckpointDiffResponse__Output,
  GetPlatformAICapabilityStatusResponse__Output,
  GetUsageOverviewInput,
  HandshakeResponse__Output,
  HarnessConfigSummary__Output,
  HarnessInfo__Output,
  ImportSkillInput,
  ImportSkillResult,
  InstallHarnessInput,
  InstallHarnessStreamEnvelope,
  IssueDirectCredentialResponse__Output,
  LogoutHarnessInput,
  LogoutHarnessResponse__Output,
  StartHarnessAuthInput,
  StartHarnessAuthStreamEnvelope,
  UninstallHarnessInput,
  UninstallHarnessResponse__Output,
  WarmupHarnessInput,
  WarmupHarnessResponse__Output,
  InspectExternalPluginInput,
  InspectMarketItemInput,
  InspectRegisteredRepoInput,
  InspectRegisteredRepoResult,
  InspectTempCloneMountInput,
  InspectTempCloneMountResult,
  InstallExternalPluginInput,
  InstallExternalPluginResult,
  InstallMarketItemInput,
  InstallMarketItemResult,
  InvokePluginActionInput,
  InvokePluginActionResult,
  InvokePluginSlashCommandInput,
  InvokePluginSlashCommandResult,
  ListAutomationRunsInputDto,
  ListAutomationRunsResultDto,
  ListAutomationsInputDto,
  ListAutomationsResultDto,
  ListMarketSourcesInput,
  ListMarketSourcesResult,
  ListPendingPluginApprovalsInput,
  ListPendingPluginApprovalsResult,
  ListPluginBoardStatusInput,
  ListPluginSlashCommandsInput,
  ListPluginSlashCommandsResult,
  ListPluginsInput,
  ListPluginsResult,
  ListProjectsInput,
  ListProjectsResult,
  ListSessionForkPointsResponse__Output,
  ListSessionMessagesResponse__Output,
  ArchiveRequest,
  ListSessionsInput,
  ListSkillsInput,
  ListTurnCheckpointsInput,
  ListTurnCheckpointsResponse__Output,
  MarketInspectionDto,
  MarketListingDetailDto,
  MarketSourceInfoDto,
  McpServerSummaryDto,
  MentionCandidate__Output,
  MergeTagDefinitionsInput,
  MergeTagDefinitionsResult,
  ModelProviderSummary__Output,
  NoticeFrame__Output,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PrepareContinuationInput,
  PrepareContinuationResponse__Output,
  PreviewAutomationScheduleInputDto,
  PreviewAutomationScheduleResultDto,
  PreviewLinkInput,
  PreviewLinkResult,
  ProjectSummary__Output,
  PromoteTempCloneMountInput,
  PromoteTempCloneMountResult,
  ProviderPreset__Output,
  ProviderUsageDetailDto,
  QueryPluginDataInput,
  QueryPluginDataResult,
  ReadContinuationPreviewInput,
  ReadContinuationPreviewResponse__Output,
  ReadPluginAssetChunkInput,
  ReadPluginAssetChunkResult,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
  ReadPluginBundleFileInput,
  ReadPluginBundleFileResult,
  ReadSkillContentInput,
  ReadSkillContentResponse__Output,
  ReportPluginWindowStateInput,
  ReportPluginWindowStateResult,
  ResolvePluginApprovalInput,
  ResolvePluginApprovalResult,
  ResolvePluginMentionInput,
  ResolvePluginMentionResult,
  SuggestPluginCommitMessageInput,
  SuggestPluginCommitMessageResult,
  SuggestCommitMessageInput,
  SuggestCommitMessageResponse__Output,
  SuggestSessionTagsResponse__Output,
  TestCapabilityModelInput,
  TestCapabilityModelResponse__Output,
  TestNetworkProxyInput,
  TestNetworkProxyResponseDto,
  RedoSessionInput,
  RedoSessionResponse__Output,
  RefreshProviderQuotaInput,
  RefreshProviderQuotaResult,
  RefreshSessionRecapResponse__Output,
  RegenerateSessionTitleResponse__Output,
  RegisteredRepo__Output,
  RepoDescriptionSuggestion,
  ApplyRepoNameInput,
  AddWorkspaceToSessionInput,
  AddWorkspaceToSessionResult,
  DeleteWorkspacePresetInput,
  SaveWorkspacePresetInput,
  WorkspacePreset__Output,
  RegisterRepoInput,
  RegisterRepoResult,
  RepoNameSuggestion,
  RemoveMarketSourceInput,
  RemoveMarketSourceResult,
  ResolveModelMetadataInput,
  ResolveModelMetadataResponse__Output,
  RollbackSessionInput,
  RollbackSessionResponse__Output,
  RotateAutomationWebhookSecretInputDto,
  RotateAutomationWebhookSecretResultDto,
  RunAutomationInputDto,
  RunAutomationResultDto,
  RunQuickShellInput,
  RunQuickShellResponse__Output,
  RuntimeMonitorSnapshotDto,
  ScanLocalExternalPluginsInput,
  ScanLocalExternalPluginsResult,
  ScanLocalSkillsInput,
  ScanLocalSkillsResult,
  SearchMarketInput,
  SearchMarketResult,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SerializedBackgroundFrame,
  SerializedBackgroundTaskHistory,
  SessionRightSideRecordDto,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  SessionTagDefinition__Output,
  SetMcpServerEnabledInput,
  SetPluginSecretsInput,
  SetPluginSecretsResult,
  SetPluginTrustInput,
  SetProviderAuthInput,
  SetProviderAuthResponse__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  SwitchMountWorktreeInput,
  SwitchMountWorktreeResult,
  TaskScope,
  TestProviderConnectionInput,
  TestProviderConnectionResponse__Output,
  TrackPluginBoardStatusInput,
  TrackPluginBoardStatusResult,
  TranslatedPathEntry__Output,
  UninstallPluginInput,
  UninstallPluginResult,
  UntrackPluginBoardStatusInput,
  UntrackPluginBoardStatusResult,
  UpdateImportedPluginInput,
  UpdateImportedPluginResult,
  TranslateProjectPathsInput,
  UpdateAutomationInputDto,
  UpdateDaemonResponse__Output,
  UpdateSessionMetadataInput,
  UpdateSettingsInput,
  UpsertCustomAcpProviderInput,
  UpsertMarketSourceInput,
  UpsertMcpServerInput,
  UpsertModelProviderInput,
  UpsertSessionRightSideStateInput,
  UpsertSessionRightSideStateResult,
  UpsertTagDefinitionInput,
  UpdateHarnessConfigInput,
  UpdateProjectMountOptionsInput,
  UpdateProjectMountOptionsResult,
  UpdateRegisteredRepoInput,
  UpdateSessionSkillsInput,
  UpdateSessionSkillsResult,
  UsageOverviewDto,
  WorktreeInfo__Output,
  CommitWorkspaceChangesInput,
  CommitWorkspaceChangesResponse__Output,
  CreateWorktreeInput,
  DiscardWorkspaceFilesInput,
  DiscardWorkspaceFilesResponse__Output,
  GetFileDiffContentsInput,
  GetFileDiffContentsResponse__Output,
  GetFileDiffInput,
  GetFileDiffResponse__Output,
  GetGitCommitDetailInput,
  GetGitCommitDetailResponse__Output,
  GetGitCommitFileDiffInput,
  ListDirectoryInput,
  ListDirectoryResponse__Output,
  ListGitCommitsInput,
  ListGitCommitsResponse__Output,
  ReadExternalFileInput,
  ReadExternalFileResult,
  ReadWorkspaceFileInput,
  ReadWorkspaceFileResult,
  WriteWorkspaceFileInput,
  WriteWorkspaceFileResult,
  RemoveWorktreeInput,
  StageWorkspaceFilesInput,
  StageWorkspaceFilesResponse__Output,
  WatchArtifactEventsInputDto,
  WatchWorkspaceDirsInput,
  WatchWorkspaceDirsResponse__Output,
  WithNodeId,
} from '../../shared/types';
import type { TransportLifecycleHandlers, TransportTarget } from '../transport/types';
import {
  DEFAULT_NODE_ID,
  GrpcClientPool,
  type GrpcClientPoolOptions,
} from './client-pool';
import {
  ArtifactRpcService,
  AutomationRpcService,
  BackgroundRpcService,
  BrowserBridgeService,
  type BrowserTabNodeFilter,
  type NodeTaggedBrowserControlStateEvent,
  ComputerBridgeService,
  type ComputerBridgeDaemonHandler,
  ConfigRpcService,
  HubRpcService,
  NodeRpcService,
  PluginRpcService,
  ProjectRpcService,
  SessionRpcService,
  UsageRpcService,
  WorkspaceRpcService,
} from './services';
import type { BrowserAutomationController } from '../browser';
import type { BrowserControlStateEvent } from '../../shared/types/browser';
import { RpcStreamHub, type NodeNoticeLivenessEvent } from './stream-hub';

// ==============================
// 导出门面配置与事件契约
// ==============================

/**
 * `[Main]` {@link VerdorRpcFacade} 初始化选项，扩展 {@link GrpcClientPoolOptions} 并透传流合并参数。
 */
export interface VerdorRpcFacadeOptions extends GrpcClientPoolOptions {
  /**
   * 透传给会话流微批合并器的刷新窗口时长（毫秒，推荐 16–32ms）。
   * @defaultValue 24
   */
  coalesceWindowMs?: number;

  /**
   * 透传给会话流微批合并器的单桶即时刷新字节上限。
   * @defaultValue 65536 (64 KiB)
   */
  coalesceMaxBytes?: number;

  /**
   * 可选注入的主进程 {@link HubRpcService} 单例（与 `ConnectionManager` 共享凭证与 TOFU 状态）。
   */
  hubService?: HubRpcService;
}

/**
 * `[Main]` {@link VerdorRpcFacade} 转发的流推送与错误事件映射表。
 */
export interface VerdorRpcEvents {
  /** 守护进程全局通知帧到达（附带归属 `nodeId`）。 */
  notice: (frame: WithNodeId<NoticeFrame__Output>) => void;

  /** 守护进程瞬时回调帧到达（附带归属 `nodeId`）。 */
  callbackFrame: (frame: WithNodeId<CallbackFrame__Output>) => void;

  /** 经过微批合并器处理后的会话服务端推送帧（附带归属 `nodeId`）。 */
  sessionFrame: (frame: WithNodeId<SessionServerFrame__Output>) => void;

  /** 会话流发生 `STREAM_GAP` 后自动拉取的完整快照刷新载荷（附带归属 `nodeId`）。 */
  sessionSnapshotRefresh: (payload: WithNodeId<SessionSnapshotRefreshEvent>) => void;

  /** 已归一化为 IPC 安全结构的后台任务 / PTY 输出帧（附带归属 `nodeId`）。 */
  backgroundFrame: (frame: WithNodeId<SerializedBackgroundFrame>) => void;

  /** 产物实时变更事件帧（附带归属 `nodeId`）。 */
  artifactEvent: (frame: WithNodeId<ArtifactEventFrameDto>) => void;

  /** 底层非 `CANCELLED` 类流错误或 `STREAM_GAP` 快照恢复失败通知（附带归属 `nodeId`）。 */
  streamError: (info: { nodeId?: string; stream: string; key?: string; error: string }) => void;

  /** 节点级 `WatchNotices` 保活遥测事件（`alive` / `soft_timeout` / `stream_dropped`，`design/0094`）。 */
  nodeLiveness: (event: NodeNoticeLivenessEvent) => void;
}

// ==============================
// 导出统一 gRPC 门面类
// ==============================

/**
 * `[Main]` 统一组合 {@link GrpcClientPool}、{@link RpcStreamHub} 与 7 个领域服务的桌面主进程 RPC 门面。
 *
 * @remarks
 * - 继承 `EventEmitter` 并透传 {@link VerdorRpcEvents} 定义的全部推送与错误事件；
 * - {@link connect} 在拨号前先执行 {@link disconnect}，确保切换节点或连接模式时仅保留单一活跃会话通道，
 *   并在握手失败时自动回滚断开连接与底层传输资源；
 * - 应用退出或断开连接时务必调用 {@link disconnect} 停止全部流并销毁底层 gRPC 连接。
 */
export class VerdorRpcFacade extends EventEmitter {
  /** 底层多节点 gRPC 通道与 Stub 连接池。 */
  public readonly pool: GrpcClientPool;

  /** 服务端推送流订阅与 16–32ms 微批合并编排中心。 */
  public readonly streams: RpcStreamHub;

  /** `NodeService` 领域服务实例。 */
  public readonly nodeService: NodeRpcService;

  /** `SessionService` 领域服务实例。 */
  public readonly sessionService: SessionRpcService;

  /** `BackgroundService` 领域服务实例。 */
  public readonly backgroundService: BackgroundRpcService;

  /** `WorkspaceService` 领域服务实例。 */
  public readonly workspaceService: WorkspaceRpcService;

  /** `ConfigService` 领域服务实例。 */
  public readonly configService: ConfigRpcService;

  /** `HubService` 领域服务实例（支持 `verdor.hub.v1` 控制面认证、MFA、令牌与节点目录）。 */
  public readonly hubService: HubRpcService;

  /** `PluginService` 领域服务实例。 */
  public readonly pluginService: PluginRpcService;

  /** `ProjectService` 领域服务实例。 */
  public readonly projectService: ProjectRpcService;

  /** `UsageService` 领域服务实例。 */
  public readonly usageService: UsageRpcService;
  /** `AutomationService` 领域服务实例。 */
  public readonly automationService: AutomationRpcService;
  /** `ArtifactService` 领域服务实例（产物版本库、分块同步与统一评论）。 */
  public readonly artifactService: ArtifactRpcService;
  /** 默认/主节点内置浏览器双向控制流桥接（保留以向后兼容单节点调用方）。 */
  public readonly browserBridgeService: BrowserBridgeService;
  public readonly computerBridgeService: ComputerBridgeService;

  private readonly browserBridges = new Map<string, BrowserBridgeService>();
  private readonly sessionNodeOwners = new Map<string, string>();
  private browserAutomationController: BrowserAutomationController | null = null;
  private connected = false;
  private endpointAddress = '';
  private transportLabel = '';
  private stagingSeq = 0;

  private readonly browserTabNodeFilter: BrowserTabNodeFilter = (event, targetNodeId) => {
    const ownerSid = event.ownerSessionId?.trim();
    if (ownerSid) {
      const registeredNode = this.sessionNodeOwners.get(ownerSid);
      if (registeredNode) {
        return registeredNode === targetNodeId;
      }
    }
    return targetNodeId === this.pool.getActiveNodeId() || targetNodeId === DEFAULT_NODE_ID;
  };

  /**
   * 构造统一 RPC 门面并装配连接池、领域服务与 {@link RpcStreamHub} 事件桥接。
   *
   * @param options - 客户端标识、Proto 路径与流合并参数配置
   * @throws Error 当无法定位或加载 `verdor/core/v1/*.proto` 时同步抛出
   */
  constructor(options: VerdorRpcFacadeOptions) {
    super();
    this.pool = new GrpcClientPool(options);
    this.nodeService = new NodeRpcService(this.pool);
    this.workspaceService = new WorkspaceRpcService(this.pool);
    this.configService = new ConfigRpcService(this.pool);
    this.hubService = options.hubService ?? new HubRpcService();
    this.pluginService = new PluginRpcService(this.pool);
    this.projectService = new ProjectRpcService(this.pool);
    this.usageService = new UsageRpcService(this.pool);
    this.automationService = new AutomationRpcService(this.pool);
    this.artifactService = new ArtifactRpcService(this.pool);
    this.browserBridgeService = new BrowserBridgeService(this.pool, {
      tabFilter: this.browserTabNodeFilter,
    });
    this.browserBridges.set(DEFAULT_NODE_ID, this.browserBridgeService);
    this.computerBridgeService = new ComputerBridgeService(this.pool);

    // 注入快照拉取函数，供 StreamHub 在遇到 StreamGapEvent 时自动执行断点快照恢复。
    this.streams = new RpcStreamHub({
      pool: this.pool,
      fetchSessionSnapshot: (sessionId, recentEventLimit, nodeId) =>
        this.sessionService.getSessionSnapshot(sessionId, recentEventLimit, nodeId),
      coalesceWindowMs: options.coalesceWindowMs,
      coalesceMaxBytes: options.coalesceMaxBytes,
    });
    this.sessionService = new SessionRpcService(this.pool, this.streams);
    this.backgroundService = new BackgroundRpcService(this.pool, this.streams);

    this.streams.on('notice', (frame: WithNodeId<NoticeFrame__Output>) =>
      this.emit('notice', frame),
    );
    this.streams.on('callbackFrame', (frame: WithNodeId<CallbackFrame__Output>) =>
      this.emit('callbackFrame', frame),
    );
    this.streams.on('sessionFrame', (frame: WithNodeId<SessionServerFrame__Output>) =>
      this.emit('sessionFrame', frame),
    );
    this.streams.on('sessionSnapshotRefresh', (payload: WithNodeId<SessionSnapshotRefreshEvent>) =>
      this.emit('sessionSnapshotRefresh', payload),
    );
    this.streams.on('backgroundFrame', (frame: WithNodeId<SerializedBackgroundFrame>) =>
      this.emit('backgroundFrame', frame),
    );
    this.streams.on('artifactEvent', (frame: WithNodeId<ArtifactEventFrameDto>) =>
      this.emit('artifactEvent', frame),
    );
    this.streams.on(
      'streamError',
      (info: { nodeId?: string; stream: string; key?: string; error: string }) =>
        this.emit('streamError', info),
    );
    this.streams.on('nodeLiveness', (event: NodeNoticeLivenessEvent) =>
      this.emit('nodeLiveness', event),
    );
  }

  /** 是否存在至少一台已建立连接的节点。 */
  public get isConnected(): boolean {
    return this.connected || this.pool.listNodeIds().length > 0;
  }

  /** 当前已连接节点的端点地址文本；未连接时为空字符串。 */
  public get currentEndpoint(): string {
    return this.endpointAddress;
  }

  /** 当前连接使用的传输方式展示标签；未连接时为空字符串。 */
  public get currentTransportLabel(): string {
    return this.transportLabel;
  }

  /** 获取当前桌面端唯一标识（透传自 {@link GrpcClientPool.getClientId}）。 */
  public getClientId(): string {
    return this.pool.getClientId();
  }

  /** 动态更新底层连接池全部出站 gRPC 请求的 `x-verdor-locale` 语言头。 */
  public setClientLocale(rawLocale: string): string {
    return this.pool.setClientLocale(rawLocale);
  }

  /**
   * 断开既有连接后拨号新传输目标并执行节点协议握手。
   *
   * @remarks
   * 每次调用都会先执行 {@link disconnect} 清空所有活跃流和既有节点通道；若拨号或握手阶段
   * 发生异常，也会再次调用 {@link disconnect} 清理半开资源后再向外抛出错误。
   *
   * @param target - 传输层拨号目标（UDS、Direct TLS、SSH 隧道或预留 Hub 中继）
   * @param nodeId - 注册节点键名，默认 {@link DEFAULT_NODE_ID}
   * @returns 节点握手成功响应
   */
  public async connect(
    target: TransportTarget,
    nodeId = DEFAULT_NODE_ID,
  ): Promise<HandshakeResponse__Output> {
    await this.disconnect();

    try {
      const conn = await this.pool.connect(target, nodeId);
      this.endpointAddress = conn.dialed.endpointAddress;
      this.transportLabel = conn.dialed.transportLabel;

      const handshake = await this.nodeService.handshake(nodeId);
      this.connected = true;
      return handshake;
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  /**
   * 在不打断当前活跃连接与流订阅的前提下，对新传输目标执行暂存拨号与协议握手。
   *
   * @remarks
   * 握手成功后返回可提交/可丢弃的暂存句柄：
   * - 调用 `commit()` 会先停止旧流订阅，再将暂存连接原子晋升为目标节点并关闭旧通道；
   * - 调用 `discard()` 仅关闭暂存通道，原有连接与流订阅保持 100% 不受影响。
   */
  public async stageConnect(
    target: TransportTarget,
    targetNodeId = DEFAULT_NODE_ID,
    opts?: { readonly preserveOtherNodes?: boolean },
  ): Promise<{
    readonly stagingNodeId: string;
    readonly endpointAddress: string;
    readonly transportLabel: string;
    readonly handshake: HandshakeResponse__Output;
    listHarnesses: (forceProbe?: boolean) => Promise<HarnessInfo__Output[]>;
    commit: (resolvedTargetNodeId?: string, activate?: boolean) => Promise<void>;
    discard: () => Promise<void>;
  }> {
    const stagingNodeId = `__staging_${++this.stagingSeq}`;
    let settled = false;
    try {
      const conn = await this.pool.connectDetached(target, stagingNodeId);
      const handshake = await this.nodeService.handshake(stagingNodeId);
      const stagedEndpoint = conn.dialed.endpointAddress;
      const stagedLabel = conn.dialed.transportLabel;

      return {
        stagingNodeId,
        endpointAddress: stagedEndpoint,
        transportLabel: stagedLabel,
        handshake,
        listHarnesses: (forceProbe = false) =>
          this.nodeService.listHarnesses(forceProbe, stagingNodeId),
        commit: async (resolvedTargetNodeId?: string, activate = true) => {
          if (settled) {
            return;
          }
          settled = true;
          const finalNodeId = resolvedTargetNodeId?.trim() || targetNodeId;
          if (opts?.preserveOtherNodes) {
            this.streams.stopNode(finalNodeId);
            this.stopBrowserBridge(finalNodeId);
          } else {
            this.streams.stopAll();
            this.stopBrowserBridge(undefined, 'node_switched');
            this.computerBridgeService.stop('node_switched');
          }
          await this.pool.promoteNode(stagingNodeId, finalNodeId, activate);
          if (activate) {
            this.endpointAddress = stagedEndpoint;
            this.transportLabel = stagedLabel;
          }
          this.connected = true;
        },
        discard: async () => {
          if (settled) {
            return;
          }
          settled = true;
          await this.pool.disconnect(stagingNodeId);
        },
      };
    } catch (err) {
      await this.pool.disconnect(stagingNodeId).catch(() => {});
      throw err;
    }
  }

  /**
   * 幂等停止单个节点的所有流订阅、浏览器控制流与 gRPC 通道，绝不波及并行在线的其他设备。
   */
  public async disconnectNode(nodeId: string, revokeBrowserReason?: string): Promise<void> {
    const key = nodeId.trim();
    if (!key) return;
    this.streams.stopNode(key);
    this.stopBrowserBridge(key, revokeBrowserReason);
    for (const [sid, owner] of Array.from(this.sessionNodeOwners.entries())) {
      if (owner === key) {
        this.sessionNodeOwners.delete(sid);
      }
    }
    await this.pool.disconnect(key);
    if (this.pool.listNodeIds().length === 0) {
      this.connected = false;
      this.endpointAddress = '';
      this.transportLabel = '';
    }
  }

  /**
   * 幂等断开门面管理的全部流订阅、合并器定时器与 gRPC 连接通道，并重置连接状态。
   */
  public async disconnect(): Promise<void> {
    this.connected = false;
    this.streams.stopAll();
    this.stopBrowserBridge();
    this.computerBridgeService.stop('disconnected');
    this.sessionNodeOwners.clear();
    await this.pool.disconnectAll();
    this.endpointAddress = '';
    this.transportLabel = '';
  }

  /**
   * 返回锁定到目标 `nodeId` 的零拷贝路由视图代理，使该代理上所有 RPC 方法与子服务自动定向至 `nodeId`。
   */
  public forNode(nodeId: string): VerdorRpcFacade {
    const boundNodeId = nodeId.trim() || DEFAULT_NODE_ID;
    return createNodeScopedFacadeProxy(this, boundNodeId);
  }

  /** 登记会话 ID 的归属节点（用于内置浏览器标签心跳严格按 `nodeId` 过滤）。 */
  public registerSessionNode(sessionId: string, nodeId?: string): void {
    const sid = sessionId.trim();
    const resolved = nodeId?.trim() || this.pool.getActiveNodeId();
    if (sid && resolved) {
      this.sessionNodeOwners.set(sid, resolved);
    }
  }

  /** 注入主进程内置浏览器自动化控制器，同步绑定至所有节点槽位的 `BrowserBridgeService`。 */
  public setBrowserAutomationController(controller: BrowserAutomationController | null): void {
    this.browserAutomationController = controller;
    for (const bridge of this.browserBridges.values()) {
      bridge.setController(controller);
    }
  }

  /** 获取或创建指定节点专属的 `BrowserBridgeService` 实例。 */
  public getOrCreateBrowserBridge(nodeId = this.pool.getActiveNodeId()): BrowserBridgeService {
    const key = nodeId?.trim() || DEFAULT_NODE_ID;
    let bridge = this.browserBridges.get(key);
    if (!bridge) {
      bridge = new BrowserBridgeService(this.pool, {
        tabFilter: this.browserTabNodeFilter,
      });
      bridge.setController(this.browserAutomationController);
      this.browserBridges.set(key, bridge);
    }
    return bridge;
  }

  /** 启动指定节点 `BrowserService.AttachBrowserClient` 双向控制流。 */
  public startBrowserBridge(nodeId = this.pool.getActiveNodeId()): void {
    const key = nodeId?.trim() || DEFAULT_NODE_ID;
    const bridge = this.getOrCreateBrowserBridge(key);
    bridge.start(key);
  }

  /** 停止指定节点（或省略 `nodeId` 时全部节点）的 `AttachBrowserClient` 双向控制流。 */
  public stopBrowserBridge(nodeId?: string, revokeReason?: string): void {
    if (nodeId !== undefined) {
      const key = nodeId.trim();
      const bridge = this.browserBridges.get(key);
      if (bridge) {
        bridge.stop(revokeReason);
        if (bridge !== this.browserBridgeService) {
          this.browserBridges.delete(key);
        }
      }
      return;
    }
    for (const [key, bridge] of Array.from(this.browserBridges.entries())) {
      bridge.stop(revokeReason);
      if (bridge !== this.browserBridgeService) {
        this.browserBridges.delete(key);
      }
    }
  }

  /** 判断指定节点的内置浏览器控制流是否存在未回执的在途指令（供 `CutoverFenceController` 调用）。 */
  public hasInFlightBrowserCommand(nodeId: string): boolean {
    const bridge = this.browserBridges.get(nodeId.trim());
    return Boolean(bridge?.hasInFlightCommand());
  }

  /** 等待指定节点的内置浏览器在途指令完成（超时返回 `false`）。 */
  public waitForBrowserBridgeIdle(nodeId: string, timeoutMs = 5_000): Promise<boolean> {
    const bridge = this.browserBridges.get(nodeId.trim());
    return bridge ? bridge.waitForIdle(timeoutMs) : Promise.resolve(true);
  }

  /** 单路代次围栏切流前摘除指定节点的旧浏览器流（保留标签租约与代次计数）。 */
  public detachBrowserBridgeForCutover(nodeId: string): void {
    const bridge = this.browserBridges.get(nodeId.trim());
    bridge?.detachForCutover();
  }

  /** 单路代次围栏切流后在新通道上重挂指定节点的浏览器流并发送 `initialTabs`。 */
  public reattachBrowserBridgeAfterCutover(nodeId: string): void {
    const bridge = this.browserBridges.get(nodeId.trim());
    bridge?.reattachAfterCutover();
  }

  /** 上报桌面端当前激活会话 ID 给指定节点（或全部已连节点）的 Browser Use 路由仲裁器。 */
  public reportActiveBrowserSession(sessionId: string, nodeId?: string): void {
    if (nodeId?.trim()) {
      this.browserBridges.get(nodeId.trim())?.reportActiveSession(sessionId);
      return;
    }
    const owner = this.sessionNodeOwners.get(sessionId.trim());
    if (owner && this.browserBridges.has(owner)) {
      this.browserBridges.get(owner)?.reportActiveSession(sessionId);
      return;
    }
    for (const bridge of this.browserBridges.values()) {
      bridge.reportActiveSession(sessionId);
    }
  }

  /** 向对应归属节点 Daemon 推送单标签受控状态变更（跨节点自动过滤）。 */
  public publishBrowserTabState(
    event: NodeTaggedBrowserControlStateEvent,
    nodeId?: string,
  ): void {
    const targetNodeId = nodeId?.trim() || event.nodeId?.trim();
    if (targetNodeId) {
      this.browserBridges.get(targetNodeId)?.publishTabState(event);
      return;
    }
    for (const bridge of this.browserBridges.values()) {
      bridge.publishTabState(event);
    }
  }

  /** 当会话已打开标签页列表变更时触发防抖心跳同步给归属节点 Daemon。 */
  public notifyBrowserTabsChanged(nodeId?: string): void {
    if (nodeId?.trim()) {
      this.browserBridges.get(nodeId.trim())?.notifyTabsChanged();
      return;
    }
    for (const bridge of this.browserBridges.values()) {
      bridge.notifyTabsChanged();
    }
  }

  /** 判断指定（或当前活跃）节点的底层传输是否为本机直连 `uds` / Named Pipe。 */
  public isLocalUdsTransport(nodeId = this.pool.getActiveNodeId()): boolean {
    const conn = this.pool.get(nodeId);
    return Boolean(conn && conn.dialed.targetKind === 'uds');
  }

  /**
   * 绑定指定（或当前活跃）节点底层传输（如 VerdorHub E2EE 隧道）的延迟遥测、热重连与终态断开回调。
   */
  public bindActiveTransportLifecycle(
    handlers: TransportLifecycleHandlers,
    nodeId = this.pool.getActiveNodeId(),
  ): () => void {
    const conn = this.pool.get(nodeId);
    if (!conn?.dialed.bindLifecycle) {
      return () => undefined;
    }
    return conn.dialed.bindLifecycle(handlers);
  }

  /**
   * 立即唤醒指定节点底层传输（如退避中的 VerdorHub E2EE 中继隧道）执行下一轮重连尝试。
   */
  public wakeTransportReconnect(nodeId = this.pool.getActiveNodeId()): boolean {
    const conn = this.pool.get(nodeId);
    if (!conn?.dialed.wakeReconnect) {
      return false;
    }
    conn.dialed.wakeReconnect();
    return true;
  }

  /** 注入主进程电脑控制协调器，用于响应本机专用 `ComputerService` 控制流。 */
  public setComputerController(controller: ComputerBridgeDaemonHandler | null): void {
    this.computerBridgeService.setController(controller);
  }

  /** 仅当 `isLocalTransport === true` 且底层目标为 `uds` 时启动 `ComputerService` 控制流。 */
  public startComputerBridge(nodeId = DEFAULT_NODE_ID, isLocalTransport = false): void {
    this.computerBridgeService.start(nodeId, isLocalTransport);
  }

  /** 停止本机 `ComputerService` 双向控制流并按需通知协调器撤销活跃占用。 */
  public stopComputerBridge(revokeReason?: string): void {
    this.computerBridgeService.stop(revokeReason);
  }

  /** 在目标节点执行协议握手，详见 {@link NodeRpcService.handshake}。 */
  public handshake(nodeId?: string): Promise<HandshakeResponse__Output> {
    return this.nodeService.handshake(nodeId);
  }

  /** 对指定节点发起受控短超时 `Handshake` 主动探活（默认 `5000ms`，`design/0094`）。 */
  public probeNodeHandshake(
    nodeId?: string,
    timeoutMs = 5_000,
  ): Promise<HandshakeResponse__Output> {
    return this.nodeService.handshake(nodeId, timeoutMs);
  }

  /** 主动探活成功后确认该节点保活并重装看门狗，不覆写心跳间隔基线（`design/0094`）。 */
  public confirmNodeLivenessProbe(nodeId: string, gen?: number): boolean {
    return this.streams.confirmNodeLivenessProbe(nodeId, gen);
  }

  /** 在 `daemon_epoch` 变更恢复后对该节点全部活跃观察会话触发快照自愈校准（`design/0094`）。 */
  public refreshNodeSessionSnapshots(nodeId: string): void {
    this.streams.refreshNodeSessionSnapshots(nodeId);
  }

  /** 查询或强制探测可用 AI Harness 列表（`forceProbe` 默认 `false`），详见 {@link NodeRpcService.listHarnesses}。 */
  public listHarnesses(forceProbe = false, nodeId?: string): Promise<HarnessInfo__Output[]> {
    return this.nodeService.listHarnesses(forceProbe, nodeId);
  }

  /** 建会前对指定 Harness 执行无副作用预热探测，详见 {@link NodeRpcService.warmupHarness}。 */
  public warmupHarness(
    req: WarmupHarnessInput,
    nodeId?: string,
  ): Promise<WarmupHarnessResponse__Output> {
    return this.nodeService.warmupHarness(req, nodeId);
  }

  /** 发起外部编码助手托管安装/升级流，详见 {@link NodeRpcService.installHarnessStream}。 */
  public installHarnessStream(
    req: InstallHarnessInput,
    onEnvelope: (envelope: Omit<InstallHarnessStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    return this.nodeService.installHarnessStream(req, onEnvelope, nodeId);
  }

  /** 卸载指定外部编码助手托管版本，详见 {@link NodeRpcService.uninstallHarness}。 */
  public uninstallHarness(
    req: UninstallHarnessInput,
    nodeId?: string,
  ): Promise<UninstallHarnessResponse__Output> {
    return this.nodeService.uninstallHarness(req, nodeId);
  }

  /** 检查精选目录最新版本及可升级状态，详见 {@link NodeRpcService.checkHarnessCatalogUpdates}。 */
  public checkHarnessCatalogUpdates(
    req?: CheckHarnessCatalogUpdatesInput,
    nodeId?: string,
  ): Promise<CheckHarnessCatalogUpdatesResponse__Output> {
    return this.nodeService.checkHarnessCatalogUpdates(req, nodeId);
  }

  /** 发起外部编码助手流式认证，详见 {@link NodeRpcService.startHarnessAuthStream}。 */
  public startHarnessAuthStream(
    req: StartHarnessAuthInput,
    onEnvelope: (envelope: Omit<StartHarnessAuthStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    return this.nodeService.startHarnessAuthStream(req, onEnvelope, nodeId);
  }

  /** 退出指定外部编码助手登录态，详见 {@link NodeRpcService.logoutHarness}。 */
  public logoutHarness(
    req: LogoutHarnessInput,
    nodeId?: string,
  ): Promise<LogoutHarnessResponse__Output> {
    return this.nodeService.logoutHarness(req, nodeId);
  }

  /** 拉取目标节点的一次只读运行时观测快照，详见 {@link NodeRpcService.getRuntimeMonitorSnapshot}。 */
  public getRuntimeMonitorSnapshot(
    opts?: { readonly includeChildProcesses?: boolean },
    nodeId?: string,
  ): Promise<RuntimeMonitorSnapshotDto> {
    return this.nodeService.getRuntimeMonitorSnapshot(opts, nodeId);
  }

  /** 委托本机 Daemon 以原生口径采集桌面端及其原生辅助进程，详见 {@link NodeRpcService.sampleLocalClientProcesses}。 */
  public sampleLocalClientProcesses(
    pids: readonly number[],
    nodeId?: string,
  ): Promise<import('../../shared/types').SampleLocalClientProcessesResultDto> {
    return this.nodeService.sampleLocalClientProcesses(pids, nodeId);
  }

  /** 订阅目标节点的只读运行时观测实时流，详见 {@link NodeRpcService.watchRuntimeMonitor}。 */
  public watchRuntimeMonitor(
    opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
    onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
    onError?: (err: Error) => void,
    nodeId?: string,
  ): () => void {
    return this.nodeService.watchRuntimeMonitor(opts, onSnapshot, onError, nodeId);
  }

  /** 经由已连 Daemon 查询其自身可用版本更新，详见 {@link NodeRpcService.checkDaemonUpdate}。 */
  public checkDaemonUpdate(
    channel?: string,
    nodeId?: string,
  ): Promise<CheckDaemonUpdateResponse__Output> {
    return this.nodeService.checkDaemonUpdate(channel, nodeId);
  }

  /** 经由流式 RPC 触发已连 Daemon 自主验签升级与锁接力重启，详见 {@link NodeRpcService.updateDaemon}。 */
  public updateDaemon(
    req: { readonly channel?: string; readonly forceWhenBusy?: boolean; readonly restart?: boolean },
    onProgress: (frame: UpdateDaemonResponse__Output) => void,
    nodeId?: string,
  ): Promise<UpdateDaemonResponse__Output | null> {
    return this.nodeService.updateDaemon(req, onProgress, nodeId);
  }

  /** 经已授信通道签发或续期每端专属直连 `vdir_` 凭据，详见 {@link NodeRpcService.issueDirectCredential}。 */
  public issueDirectCredential(
    req?: {
      readonly clientId?: string;
      readonly deviceName?: string;
      readonly clientKind?: string;
      readonly renewCredentialId?: string;
    },
    nodeId?: string,
  ): Promise<IssueDirectCredentialResponse__Output> {
    return this.nodeService.issueDirectCredential(req, nodeId);
  }

  /** 列出目标设备上已签发的脱敏直连凭据摘要清单，详见 {@link NodeRpcService.listDirectCredentials}。 */
  public listDirectCredentials(nodeId?: string): Promise<DirectCredentialSummaryDto[]> {
    return this.nodeService.listDirectCredentials(nodeId);
  }

  /** 吊销目标设备上的某条客户端直连凭据，详见 {@link NodeRpcService.revokeDirectCredential}。 */
  public revokeDirectCredential(credentialId: string, nodeId?: string): Promise<boolean> {
    return this.nodeService.revokeDirectCredential(credentialId, nodeId);
  }

  /** 在目标设备上生成一次性高熵离线直连配对链接，详见 {@link NodeRpcService.createDirectPairLink}。 */
  public createDirectPairLink(
    ttlSec?: number,
    nodeId?: string,
  ): Promise<CreateDirectPairLinkResultDto> {
    return this.nodeService.createDirectPairLink(ttlSec, nodeId);
  }

  /** 启动全局通知流订阅（`afterNoticeId` 默认 `0`），详见 {@link RpcStreamHub.startWatchNotices}。 */
  public startWatchNotices(afterNoticeId: string | number = 0, nodeId?: string): void {
    this.streams.startWatchNotices(afterNoticeId, nodeId);
  }

  /** 停止指定节点的全局通知流订阅。 */
  public stopWatchNotices(nodeId?: string): void {
    this.streams.stopWatchNotices(nodeId);
  }

  /** 启动守护进程纯内存瞬时回调流订阅，详见 {@link RpcStreamHub.startSubscribeCallbacks}。 */
  public startSubscribeCallbacks(nodeId?: string): void {
    this.streams.startSubscribeCallbacks(nodeId);
  }

  /** 停止指定节点的瞬时回调流订阅。 */
  public stopSubscribeCallbacks(nodeId?: string): void {
    this.streams.stopSubscribeCallbacks(nodeId);
  }

  /** 订阅指定节点的产物实时事件流。 */
  public watchArtifactEvents(req?: WatchArtifactEventsInputDto, nodeId?: string): void {
    this.streams.startWatchArtifactEvents(req, nodeId);
  }

  /** 停止指定节点的产物实时事件流。 */
  public unwatchArtifactEvents(nodeId?: string): void {
    this.streams.stopWatchArtifactEvents(nodeId);
  }

  /** 创建新会话，详见 {@link SessionRpcService.createSession}。 */
  public createSession(req: CreateSessionInput, nodeId?: string): Promise<SessionSummary__Output> {
    return this.sessionService.createSession(req, nodeId).then((summary) => {
      if (summary?.sessionId) {
        this.registerSessionNode(summary.sessionId, nodeId);
      }
      return summary;
    });
  }

  /** 发起流式冷启动建会，详见 {@link SessionRpcService.createSessionStream}。 */
  public createSessionStream(
    req: CreateSessionInput,
    onEnvelope: (envelope: Omit<CreateSessionStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    return this.sessionService.createSessionStream(req, onEnvelope, nodeId);
  }

  /** 返回会话及设备归档能力，旧版数组接口保持不变。 */
  public listSessionsPage(req: ListSessionsInput, nodeId?: string) {
    return this.sessionService.listSessionsPage(req, nodeId);
  }

  /** 只读预检单条或批量会话的四阶段归档风险，详见 {@link SessionRpcService.previewArchiveSession}。 */
  public previewArchiveSession(req: ArchiveRequest['preview'], nodeId?: string) {
    return this.sessionService.previewArchiveSession(req, nodeId);
  }

  public archiveSession(req: ArchiveRequest['archive'], nodeId?: string) {
    return this.sessionService.archiveSession(req, nodeId);
  }

  public unarchiveSession(req: ArchiveRequest['unarchive'], nodeId?: string) {
    return this.sessionService.unarchiveSession(req, nodeId);
  }

  public getSessionArchiveSnapshot(req: ArchiveRequest['snapshot'], nodeId?: string) {
    return this.sessionService.getSessionArchiveSnapshot(req, nodeId);
  }

  public reclaimArchivedWorktree(req: ArchiveRequest['reclaim'], nodeId?: string) {
    return this.sessionService.reclaimArchivedWorktree(req, nodeId);
  }

  /** 列举指定工作区、虚拟项目或父会话（默认 `includeSubsessions: false`）的会话列表，详见 {@link SessionRpcService.listSessions}。 */
  public listSessions(
    workspaceRootOrInput: string | ListSessionsInput = '',
    nodeId?: string,
    projectId = '',
  ): Promise<SessionSummary__Output[]> {
    return this.sessionService.listSessions(workspaceRootOrInput, nodeId, projectId);
  }

  /** 获取会话近期快照（`recentEventLimit` 默认 `200`，`recentMessageLimit` 默认由服务端控制），详见 {@link SessionRpcService.getSessionSnapshot}。 */
  public getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
    nodeId?: string,
    recentMessageLimit = 0,
  ): Promise<GetSessionSnapshotResponse__Output> {
    return this.sessionService.getSessionSnapshot(
      sessionId,
      recentEventLimit,
      nodeId,
      recentMessageLimit,
    );
  }

  /** 清除会话回顾，保留原始消息。 */
  public clearSessionRecap(sessionId: string, nodeId?: string): Promise<void> {
    return this.sessionService.clearSessionRecap(sessionId, nodeId);
  }

  /** 按需立即生成或刷新会话回顾（`design/0067`）。 */
  public refreshSessionRecap(
    sessionId: string,
    nodeId?: string,
  ): Promise<RefreshSessionRecapResponse__Output> {
    return this.sessionService.refreshSessionRecap(sessionId, nodeId);
  }

  /** 按需重新生成会话候选标题，不直接写入（`design/0067`）。 */
  public regenerateSessionTitle(
    sessionId: string,
    nodeId?: string,
  ): Promise<RegenerateSessionTitleResponse__Output> {
    return this.sessionService.regenerateSessionTitle(sessionId, nodeId);
  }

  /** 按需生成会话智能标签候选，不直接写入（`design/0067`）。 */
  public suggestSessionTags(
    sessionId: string,
    nodeId?: string,
  ): Promise<SuggestSessionTagsResponse__Output> {
    return this.sessionService.suggestSessionTags(sessionId, nodeId);
  }

  /** 读取持久化输入框草稿（BUG 0133）。 */
  public getComposerDraft(draftKey: string, nodeId?: string): Promise<ComposerDraft__Output | null> {
    return this.sessionService.getComposerDraft(draftKey, nodeId);
  }

  /** 写入或更新持久化输入框草稿（BUG 0133）。 */
  public upsertComposerDraft(
    draft: ComposerDraftInput,
    nodeId?: string,
  ): Promise<ComposerDraft__Output | null> {
    return this.sessionService.upsertComposerDraft(draft, nodeId);
  }

  /** 删除持久化输入框草稿（BUG 0133）。 */
  public deleteComposerDraft(draftKey: string, nodeId?: string): Promise<void> {
    return this.sessionService.deleteComposerDraft(draftKey, nodeId);
  }

  /** 读取指定会话持久化的 Right Side 协作布局状态（`design/0063`）。 */
  public getSessionRightSideState(
    sessionId: string,
    nodeId?: string,
  ): Promise<SessionRightSideRecordDto | null> {
    return this.sessionService.getSessionRightSideState(sessionId, nodeId);
  }

  /** 幂等持久化指定会话的 Right Side 协作布局状态（`design/0063`）。 */
  public upsertSessionRightSideState(
    input: UpsertSessionRightSideStateInput,
    nodeId?: string,
  ): Promise<UpsertSessionRightSideStateResult> {
    return this.sessionService.upsertSessionRightSideState(input, nodeId);
  }

  /** 幂等删除指定会话持久化的 Right Side 协作布局状态（`design/0063`）。 */
  public deleteSessionRightSideState(sessionId: string, nodeId?: string): Promise<void> {
    return this.sessionService.deleteSessionRightSideState(sessionId, nodeId);
  }

  /** 按游标向前分页懒加载更早期历史消息，详见 {@link SessionRpcService.listSessionMessages}。 */
  public listSessionMessages(
    sessionId: string,
    beforeSeq: string | number = 0,
    limit = 20,
    nodeId?: string,
  ): Promise<ListSessionMessagesResponse__Output> {
    return this.sessionService.listSessionMessages(sessionId, beforeSeq, limit, nodeId);
  }

  /** 删除会话并同步注销流订阅，详见 {@link SessionRpcService.deleteSession}。 */
  public deleteSession(
    req: {
      sessionId: string;
      cleanupWorktree?: boolean;
      forceDirtyWorktree?: boolean;
    },
    nodeId?: string,
  ): Promise<DeleteSessionResponse__Output> {
    return this.sessionService.deleteSession(req, nodeId);
  }

  /** 订阅指定会话实时流（`afterSeq` 默认 `0`），详见 {@link RpcStreamHub.watchSession}。 */
  public watchSession(sessionId: string, afterSeq: string | number = 0, nodeId?: string): void {
    this.registerSessionNode(sessionId, nodeId);
    this.streams.watchSession(sessionId, afterSeq, nodeId);
  }

  /** 取消指定会话实时流订阅并清理缓冲，详见 {@link RpcStreamHub.unwatchSession}。 */
  public unwatchSession(sessionId: string, nodeId?: string): void {
    this.streams.unwatchSession(sessionId, nodeId);
  }

  /** 下发会话对话或控制命令，详见 {@link SessionRpcService.sendSessionCommand}。 */
  public sendSessionCommand(
    req: SendSessionCommandInput,
    nodeId?: string,
  ): Promise<SendSessionCommandResponse__Output> {
    return this.sessionService.sendSessionCommand(req, nodeId);
  }

  /** 查询指定 clientCmdId 的权威命令结果，详见 {@link SessionRpcService.getSessionCommandResult}。 */
  public getSessionCommandResult(
    req: GetSessionCommandResultInput,
    nodeId?: string,
  ): Promise<GetSessionCommandResultResponse__Output> {
    return this.sessionService.getSessionCommandResult(req, nodeId);
  }

  /** 更新会话元数据，详见 {@link SessionRpcService.updateSessionMetadata}。 */
  public updateSessionMetadata(
    req: UpdateSessionMetadataInput,
    nodeId?: string,
  ): Promise<SessionSummary__Output> {
    return this.sessionService.updateSessionMetadata(req, nodeId);
  }

  /** 列举全局会话标签定义，详见 {@link SessionRpcService.listTagDefinitions}。 */
  public listTagDefinitions(nodeId?: string): Promise<SessionTagDefinition__Output[]> {
    return this.sessionService.listTagDefinitions(nodeId);
  }

  /** 新建或更新全局会话标签定义，详见 {@link SessionRpcService.upsertTagDefinition}。 */
  public upsertTagDefinition(
    req: UpsertTagDefinitionInput,
    nodeId?: string,
  ): Promise<SessionTagDefinition__Output> {
    return this.sessionService.upsertTagDefinition(req, nodeId);
  }

  /** 删除全局会话标签定义，详见 {@link SessionRpcService.deleteTagDefinition}。 */
  public deleteTagDefinition(tagId: string, nodeId?: string): Promise<void> {
    return this.sessionService.deleteTagDefinition(tagId, nodeId);
  }

  /** 单事务批量删除全局标签定义，详见 {@link SessionRpcService.batchDeleteTagDefinitions}（`design/0082`）。 */
  public batchDeleteTagDefinitions(
    req: BatchDeleteTagDefinitionsInput,
    nodeId?: string,
  ): Promise<BatchDeleteTagDefinitionsResult> {
    return this.sessionService.batchDeleteTagDefinitions(req, nodeId);
  }

  /** 将源全局标签原子合并至目标标签，详见 {@link SessionRpcService.mergeTagDefinitions}（`design/0082`）。 */
  public mergeTagDefinitions(
    req: MergeTagDefinitionsInput,
    nodeId?: string,
  ): Promise<MergeTagDefinitionsResult> {
    return this.sessionService.mergeTagDefinitions(req, nodeId);
  }

  /** 批量更新多个会话的全局标签绑定，详见 {@link SessionRpcService.batchUpdateSessionTags}（`design/0082`）。 */
  public batchUpdateSessionTags(
    req: BatchUpdateSessionTagsInput,
    nodeId?: string,
  ): Promise<BatchUpdateSessionTagsResult> {
    return this.sessionService.batchUpdateSessionTags(req, nodeId);
  }

  /** 查询可分叉历史消息锚点列表，详见 {@link SessionRpcService.listSessionForkPoints}。 */
  public listSessionForkPoints(
    sessionId: string,
    nodeId?: string,
  ): Promise<ListSessionForkPointsResponse__Output> {
    return this.sessionService.listSessionForkPoints(sessionId, nodeId);
  }

  /** 分叉出平行顶层新会话，详见 {@link SessionRpcService.forkSession}。 */
  public forkSession(
    req: ForkSessionInput,
    nodeId?: string,
  ): Promise<ForkSessionResponse__Output> {
    return this.sessionService.forkSession(req, nodeId);
  }

  /** 原位无损回退对话轮次，详见 {@link SessionRpcService.rollbackSession}。 */
  public rollbackSession(
    req: RollbackSessionInput,
    nodeId?: string,
  ): Promise<RollbackSessionResponse__Output> {
    return this.sessionService.rollbackSession(req, nodeId);
  }

  /** 原位对称重做最近回退，详见 {@link SessionRpcService.redoSession}。 */
  public redoSession(
    req: RedoSessionInput,
    nodeId?: string,
  ): Promise<RedoSessionResponse__Output> {
    return this.sessionService.redoSession(req, nodeId);
  }

  /** 查询会话轮次检查点列表，详见 {@link SessionRpcService.listTurnCheckpoints}。 */
  public listTurnCheckpoints(
    req: ListTurnCheckpointsInput,
    nodeId?: string,
  ): Promise<ListTurnCheckpointsResponse__Output> {
    return this.sessionService.listTurnCheckpoints(req, nodeId);
  }

  /** 按需查询单个轮次检查点的详细文件变更清单，详见 {@link SessionRpcService.getTurnCheckpointDetail}。 */
  public getTurnCheckpointDetail(
    req: GetTurnCheckpointDetailInput,
    nodeId?: string,
  ): Promise<GetTurnCheckpointDetailResponse__Output> {
    return this.sessionService.getTurnCheckpointDetail(req, nodeId);
  }

  /** 查询指定轮次检查点相对当前实时工作区 Unified Diff，详见 {@link SessionRpcService.getTurnCheckpointDiff}。 */
  public getTurnCheckpointDiff(
    req: GetTurnCheckpointDiffInput,
    nodeId?: string,
  ): Promise<GetTurnCheckpointDiffResponse__Output> {
    return this.sessionService.getTurnCheckpointDiff(req, nodeId);
  }

  /** 准备跨渠道对话接续预览与预算评估，详见 {@link SessionRpcService.prepareContinuation}。 */
  public prepareContinuation(
    req: PrepareContinuationInput,
    nodeId?: string,
  ): Promise<PrepareContinuationResponse__Output> {
    return this.sessionService.prepareContinuation(req, nodeId);
  }

  /** 分页读取跨渠道对话接续净化预览正文，详见 {@link SessionRpcService.readContinuationPreview}。 */
  public readContinuationPreview(
    req: ReadContinuationPreviewInput,
    nodeId?: string,
  ): Promise<ReadContinuationPreviewResponse__Output> {
    return this.sessionService.readContinuationPreview(req, nodeId);
  }

  /** 发起跨渠道对话接续流式摘要生成，详见 {@link SessionRpcService.generateContinuationSummaryStream}。 */
  public generateContinuationSummaryStream(
    req: GenerateContinuationSummaryInput,
    onEnvelope: (envelope: Omit<ContinuationSummaryStreamEnvelope, 'requestId'>) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    return this.sessionService.generateContinuationSummaryStream(req, onEnvelope, nodeId);
  }

  /** 最终确认提交跨渠道对话接续，详见 {@link SessionRpcService.commitContinuation}。 */
  public commitContinuation(
    req: CommitContinuationInput,
    nodeId?: string,
  ): Promise<CommitContinuationResponse__Output> {
    return this.sessionService.commitContinuation(req, nodeId);
  }

  /** 查询指定跨渠道接续操作实时状态，详见 {@link SessionRpcService.getContinuation}。 */
  public getContinuation(
    req: GetContinuationInput,
    nodeId?: string,
  ): Promise<GetContinuationResponse__Output> {
    return this.sessionService.getContinuation(req, nodeId);
  }

  /** 取消未提交接续预览或结束核对态，详见 {@link SessionRpcService.cancelContinuation}。 */
  public cancelContinuation(
    req: CancelContinuationInput,
    nodeId?: string,
  ): Promise<CancelContinuationResponse__Output> {
    return this.sessionService.cancelContinuation(req, nodeId);
  }

  /** 创建用户交互式 PTY 终端任务，详见 {@link BackgroundRpcService.createUserTerminal}。 */
  public createUserTerminal(
    req: {
      workspaceRoot: string;
      shell?: string;
      cols: number;
      rows: number;
      title?: string;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output> {
    return this.backgroundService.createUserTerminal(req, nodeId);
  }

  /** 过滤列举后台任务列表，详见 {@link BackgroundRpcService.listBackgroundTasks}。 */
  public listBackgroundTasks(
    req?: {
      sessionId?: string;
      workspaceRoot?: string;
      scope?: TaskScope;
      includeHistorical?: boolean;
      includeAutomations?: boolean;
    },
    nodeId?: string,
  ): Promise<BackgroundTaskSummary__Output[]> {
    return this.backgroundService.listBackgroundTasks(req, nodeId);
  }

  /** 读取指定后台任务的历史日志分片与结构化事件，详见 {@link BackgroundRpcService.getBackgroundTaskHistory}。 */
  public getBackgroundTaskHistory(
    req: BackgroundTaskHistoryQuery,
    nodeId?: string,
  ): Promise<SerializedBackgroundTaskHistory> {
    return this.backgroundService.getBackgroundTaskHistory(req, nodeId);
  }

  /** 删除指定已结束后台任务的历史持久化记录，详见 {@link BackgroundRpcService.deleteBackgroundTaskHistory}。 */
  public deleteBackgroundTaskHistory(
    taskId: string,
    nodeId?: string,
  ): Promise<DeleteBackgroundTaskHistoryResponse__Output> {
    return this.backgroundService.deleteBackgroundTaskHistory(taskId, nodeId);
  }

  /** 启动单命令 PTY 快捷终端，详见 {@link BackgroundRpcService.runQuickShell}。 */
  public runQuickShell(
    req: RunQuickShellInput,
    nodeId?: string,
  ): Promise<RunQuickShellResponse__Output> {
    return this.backgroundService.runQuickShell(req, nodeId);
  }

  /** 按行窗或关键字读取快捷终端清洗后的输出文本，详见 {@link BackgroundRpcService.getQuickShellTranscript}。 */
  public getQuickShellTranscript(
    req: GetQuickShellTranscriptInput,
    nodeId?: string,
  ): Promise<GetQuickShellTranscriptResponse__Output> {
    return this.backgroundService.getQuickShellTranscript(req, nodeId);
  }

  /** 订阅指定后台任务输出流（`afterOffset` 默认 `0`），详见 {@link RpcStreamHub.watchBackground}。 */
  public watchBackground(taskId: string, afterOffset: string | number = 0, nodeId?: string): void {
    this.streams.watchBackground(taskId, afterOffset, nodeId);
  }

  /** 取消指定后台任务输出流订阅，详见 {@link RpcStreamHub.unwatchBackground}。 */
  public unwatchBackground(taskId: string, nodeId?: string): void {
    this.streams.unwatchBackground(taskId, nodeId);
  }

  /** 向后台 PTY 写入标准输入数据，详见 {@link BackgroundRpcService.writePtyInput}。 */
  public writePtyInput(
    taskId: string,
    data: string | Uint8Array,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.writePtyInput(taskId, data, nodeId);
  }

  /** 调整后台 PTY 终端尺寸，详见 {@link BackgroundRpcService.resizePty}。 */
  public resizePty(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.resizePty(taskId, cols, rows, nodeId);
  }

  /** 声明客户端接管后台 PTY 视口所有权，详见 {@link BackgroundRpcService.claimViewport}。 */
  public claimViewport(
    taskId: string,
    cols: number,
    rows: number,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.claimViewport(taskId, cols, rows, nodeId);
  }

  /** 终止后台任务并注销流订阅（`force` 默认 `false`），详见 {@link BackgroundRpcService.killBackgroundTask}。 */
  public killBackgroundTask(
    taskId: string,
    force = false,
    nodeId?: string,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.backgroundService.killBackgroundTask(taskId, force, nodeId);
  }

  /** 查询 `@` 引用补全候选（`limit` 默认 `20`），详见 {@link WorkspaceRpcService.completeMention}。 */
  public completeMention(
    workspaceRoot: string,
    query: string,
    limit = 20,
    nodeId?: string,
  ): Promise<MentionCandidate__Output[]> {
    return this.workspaceService.completeMention(workspaceRoot, query, limit, nodeId);
  }

  /** 获取工作区 Git 仓库状态，详见 {@link WorkspaceRpcService.getGitStatus}。 */
  public getGitStatus(workspaceRoot: string, nodeId?: string): Promise<GetGitStatusResponse__Output> {
    return this.workspaceService.getGitStatus(workspaceRoot, nodeId);
  }

  /** 列出工作区关联的所有 Git Worktree，详见 {@link WorkspaceRpcService.listWorktrees}。 */
  public listWorktrees(workspaceRoot: string, nodeId?: string): Promise<WorktreeInfo__Output[]> {
    return this.workspaceService.listWorktrees(workspaceRoot, nodeId);
  }

  /** 创建隔离 Git Worktree，详见 {@link WorkspaceRpcService.createWorktree}。 */
  public createWorktree(req: CreateWorktreeInput, nodeId?: string): Promise<WorktreeInfo__Output> {
    return this.workspaceService.createWorktree(req, nodeId);
  }

  /** 移除非主 Git Worktree，详见 {@link WorkspaceRpcService.removeWorktree}。 */
  public removeWorktree(req: RemoveWorktreeInput, nodeId?: string): Promise<boolean> {
    return this.workspaceService.removeWorktree(req, nodeId);
  }

  /** 读取指定文件的 Unified Diff，详见 {@link WorkspaceRpcService.getFileDiff}。 */
  public getFileDiff(req: GetFileDiffInput, nodeId?: string): Promise<GetFileDiffResponse__Output> {
    return this.workspaceService.getFileDiff(req, nodeId);
  }

  /** 读取单文件双侧（或冲突三阶段）完整 UTF-8 原文，详见 {@link WorkspaceRpcService.getFileDiffContents}。 */
  public getFileDiffContents(
    req: GetFileDiffContentsInput,
    nodeId?: string,
  ): Promise<GetFileDiffContentsResponse__Output> {
    return this.workspaceService.getFileDiffContents(req, nodeId);
  }

  /** 分页查询 Git 只读提交历史与可选引用候选，详见 {@link WorkspaceRpcService.listGitCommits}。 */
  public listGitCommits(
    req: ListGitCommitsInput,
    nodeId?: string,
  ): Promise<ListGitCommitsResponse__Output> {
    return this.workspaceService.listGitCommits(req, nodeId);
  }

  /** 查询单个提交的完整元信息与变更文件清单，详见 {@link WorkspaceRpcService.getGitCommitDetail}。 */
  public getGitCommitDetail(
    req: GetGitCommitDetailInput,
    nodeId?: string,
  ): Promise<GetGitCommitDetailResponse__Output> {
    return this.workspaceService.getGitCommitDetail(req, nodeId);
  }

  /** 读取指定提交内单个文件的 Unified Diff，详见 {@link WorkspaceRpcService.getGitCommitFileDiff}。 */
  public getGitCommitFileDiff(
    req: GetGitCommitFileDiffInput,
    nodeId?: string,
  ): Promise<GetFileDiffResponse__Output> {
    return this.workspaceService.getGitCommitFileDiff(req, nodeId);
  }

  /** 暂存或取消暂存工作区文件，详见 {@link WorkspaceRpcService.stageWorkspaceFiles}。 */
  public stageWorkspaceFiles(req: StageWorkspaceFilesInput, nodeId?: string): Promise<StageWorkspaceFilesResponse__Output> {
    return this.workspaceService.stageWorkspaceFiles(req, nodeId);
  }

  /** 丢弃指定工作区文件的改动，详见 {@link WorkspaceRpcService.discardWorkspaceFiles}。 */
  public discardWorkspaceFiles(req: DiscardWorkspaceFilesInput, nodeId?: string): Promise<DiscardWorkspaceFilesResponse__Output> {
    return this.workspaceService.discardWorkspaceFiles(req, nodeId);
  }

  /** 提交已暂存的工作区改动，详见 {@link WorkspaceRpcService.commitWorkspaceChanges}。 */
  public commitWorkspaceChanges(req: CommitWorkspaceChangesInput, nodeId?: string): Promise<CommitWorkspaceChangesResponse__Output> {
    return this.workspaceService.commitWorkspaceChanges(req, nodeId);
  }

  /** 基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，`design/0067`）。 */
  public suggestCommitMessage(
    req: SuggestCommitMessageInput,
    nodeId?: string,
  ): Promise<SuggestCommitMessageResponse__Output> {
    return this.workspaceService.suggestCommitMessage(req, nodeId);
  }

  /** 读取工作区目录内容，详见 {@link WorkspaceRpcService.listDirectory}。 */
  public listDirectory(req: ListDirectoryInput, nodeId?: string): Promise<ListDirectoryResponse__Output> {
    return this.workspaceService.listDirectory(req, nodeId);
  }

  /** 读取工作区文本或白名单图像，详见 {@link WorkspaceRpcService.readWorkspaceFile}。 */
  public readWorkspaceFile(req: ReadWorkspaceFileInput, nodeId?: string): Promise<ReadWorkspaceFileResult> {
    return this.workspaceService.readWorkspaceFile(req, nodeId);
  }

  /** 在工作区边界内安全写回文本文件，详见 {@link WorkspaceRpcService.writeWorkspaceFile}。 */
  public writeWorkspaceFile(req: WriteWorkspaceFileInput, nodeId?: string): Promise<WriteWorkspaceFileResult> {
    return this.workspaceService.writeWorkspaceFile(req, nodeId);
  }

  /** 读取工作区之外常规外部文件的受控只读预览，详见 {@link WorkspaceRpcService.readExternalFile}。 */
  public readExternalFile(req: ReadExternalFileInput, nodeId?: string): Promise<ReadExternalFileResult> {
    return this.workspaceService.readExternalFile(req, nodeId);
  }

  /** 注册工作区展开目录的变更监听，详见 {@link WorkspaceRpcService.watchWorkspaceDirs}。 */
  public watchWorkspaceDirs(req: WatchWorkspaceDirsInput, nodeId?: string): Promise<WatchWorkspaceDirsResponse__Output> {
    return this.workspaceService.watchWorkspaceDirs(req, nodeId);
  }

  /** 列出工作区可用 Skills，详见 {@link WorkspaceRpcService.listSkills}。 */
  public listSkills(
    workspaceRootOrInput: string | ListSkillsInput,
    nodeId?: string,
  ): Promise<SkillInfo__Output[]> {
    return this.workspaceService.listSkills(workspaceRootOrInput, nodeId);
  }

  /** 更新指定会话动态技能开关，详见 {@link WorkspaceRpcService.updateSessionSkills}。 */
  public updateSessionSkills(
    req: UpdateSessionSkillsInput,
    nodeId?: string,
  ): Promise<UpdateSessionSkillsResult> {
    return this.workspaceService.updateSessionSkills(req, nodeId);
  }

  /** 只读预览已发现技能正文与参考清单，详见 {@link WorkspaceRpcService.readSkillContent}。 */
  public readSkillContent(
    req: ReadSkillContentInput,
    nodeId?: string,
  ): Promise<ReadSkillContentResponse__Output> {
    return this.workspaceService.readSkillContent(req, nodeId);
  }

  /** 只读扫描本机与工作区未托管技能候选，详见 {@link WorkspaceRpcService.scanLocalSkills}。 */
  public scanLocalSkills(
    req?: ScanLocalSkillsInput,
    nodeId?: string,
  ): Promise<ScanLocalSkillsResult> {
    return this.workspaceService.scanLocalSkills(req, nodeId);
  }

  /** 从 Git 仓库或本地目录安全导入托管技能，详见 {@link WorkspaceRpcService.importSkill}。 */
  public importSkill(req: ImportSkillInput, nodeId?: string): Promise<ImportSkillResult> {
    return this.workspaceService.importSkill(req, nodeId);
  }

  /** 列出会话可用斜杠命令，详见 {@link WorkspaceRpcService.listCommands}。 */
  public listCommands(sessionId: string, nodeId?: string): Promise<SlashCommandInfo__Output[]> {
    return this.workspaceService.listCommands(sessionId, nodeId);
  }

  /** 获取脱敏配置摘要，详见 {@link ConfigRpcService.getConfigSummary}。 */
  public getConfigSummary(nodeId?: string): Promise<GetConfigSummaryResponse__Output> {
    return this.configService.getConfigSummary(nodeId);
  }

  /** 更新全局默认模型、思考深度与 Bamboo 内置高阶能力，详见 {@link ConfigRpcService.updateSettings}。 */
  public updateSettings(
    req: UpdateSettingsInput,
    nodeId?: string,
  ): Promise<GetConfigSummaryResponse__Output> {
    return this.configService.updateSettings(req, nodeId);
  }

  /** 新增或更新模型服务商，详见 {@link ConfigRpcService.upsertModelProvider}。 */
  public upsertModelProvider(
    req: UpsertModelProviderInput,
    nodeId?: string,
  ): Promise<ModelProviderSummary__Output> {
    return this.configService.upsertModelProvider(req, nodeId);
  }

  /** 新增或更新自定义外部编码助手，详见 {@link ConfigRpcService.upsertCustomAcpProvider}。 */
  public upsertCustomAcpProvider(
    req: UpsertCustomAcpProviderInput,
    nodeId?: string,
  ): Promise<CustomAcpProviderSummary__Output> {
    return this.configService.upsertCustomAcpProvider(req, nodeId);
  }

  /** 删除指定自定义外部编码助手，详见 {@link ConfigRpcService.deleteCustomAcpProvider}。 */
  public deleteCustomAcpProvider(
    req: DeleteCustomAcpProviderInput,
    nodeId?: string,
  ): Promise<DeleteCustomAcpProviderResponse__Output> {
    return this.configService.deleteCustomAcpProvider(req, nodeId);
  }

  /** 删除指定模型服务商及其关联凭据，详见 {@link ConfigRpcService.deleteModelProvider}。 */
  public deleteModelProvider(
    req: DeleteModelProviderInput,
    nodeId?: string,
  ): Promise<DeleteModelProviderResponse__Output> {
    return this.configService.deleteModelProvider(req, nodeId);
  }

  /** Write-Only 写入服务商凭据，详见 {@link ConfigRpcService.setProviderAuth}。 */
  public setProviderAuth(
    req: SetProviderAuthInput,
    nodeId?: string,
  ): Promise<SetProviderAuthResponse__Output> {
    return this.configService.setProviderAuth(req, nodeId);
  }

  /** 清除指定服务商凭据，详见 {@link ConfigRpcService.deleteProviderAuth}。 */
  public deleteProviderAuth(
    req: DeleteProviderAuthInput,
    nodeId?: string,
  ): Promise<DeleteProviderAuthResponse__Output> {
    return this.configService.deleteProviderAuth(req, nodeId);
  }

  /** 协议感知连通测速，详见 {@link ConfigRpcService.testProviderConnection}。 */
  public testProviderConnection(
    req: TestProviderConnectionInput,
    nodeId?: string,
  ): Promise<TestProviderConnectionResponse__Output> {
    return this.configService.testProviderConnection(req, nodeId);
  }

  /** 对已配置高阶能力模型发起最小真实 Complete 试测（`design/0067`）。 */
  public testCapabilityModel(
    req?: TestCapabilityModelInput,
    nodeId?: string,
  ): Promise<TestCapabilityModelResponse__Output> {
    return this.configService.testCapabilityModel(req, nodeId);
  }

  /** 查询平台内置高阶能力实时状态及最近 20 条脱敏后台调用记录（`design/0067`）。 */
  public getPlatformAICapabilityStatus(
    nodeId?: string,
  ): Promise<GetPlatformAICapabilityStatusResponse__Output> {
    return this.configService.getPlatformAICapabilityStatus(nodeId);
  }

  /** 在线拉取服务商可用模型列表，详见 {@link ConfigRpcService.fetchProviderModels}。 */
  public fetchProviderModels(
    req: FetchProviderModelsInput,
    nodeId?: string,
  ): Promise<FetchProviderModelsResponse__Output> {
    return this.configService.fetchProviderModels(req, nodeId);
  }

  /** 获取内置预置服务商模板清单，详见 {@link ConfigRpcService.listProviderPresets}。 */
  public listProviderPresets(nodeId?: string): Promise<ProviderPreset__Output[]> {
    return this.configService.listProviderPresets(nodeId);
  }

  /** 批量解析模型元信息，详见 {@link ConfigRpcService.resolveModelMetadata}。 */
  public resolveModelMetadata(
    req: ResolveModelMetadataInput,
    nodeId?: string,
  ): Promise<ResolveModelMetadataResponse__Output> {
    return this.configService.resolveModelMetadata(req, nodeId);
  }

  /** 更新指定执行引擎（Harness）的非敏感配置项（含隔离模式），详见 {@link ConfigRpcService.updateHarnessConfig}。 */
  public updateHarnessConfig(
    req: UpdateHarnessConfigInput,
    nodeId?: string,
  ): Promise<HarnessConfigSummary__Output> {
    return this.configService.updateHarnessConfig(req, nodeId);
  }

  /** 列举指定外部引擎全部多账号列表，详见 {@link ConfigRpcService.listHarnessAccounts}。 */
  public listHarnessAccounts(
    req: import('../../shared/types').ListHarnessAccountsInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').ListHarnessAccountsResponse__Output> {
    return this.configService.listHarnessAccounts(req, nodeId);
  }

  /** 新建外部引擎独立受管账号，详见 {@link ConfigRpcService.createHarnessAccount}。 */
  public createHarnessAccount(
    req: import('../../shared/types').CreateHarnessAccountInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').CreateHarnessAccountResponse__Output> {
    return this.configService.createHarnessAccount(req, nodeId);
  }

  /** 增量更新外部引擎账号配置，详见 {@link ConfigRpcService.updateHarnessAccount}。 */
  public updateHarnessAccount(
    req: import('../../shared/types').UpdateHarnessAccountInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').UpdateHarnessAccountResponse__Output> {
    return this.configService.updateHarnessAccount(req, nodeId);
  }

  /** 删除外部引擎受管账号，详见 {@link ConfigRpcService.deleteHarnessAccount}。 */
  public deleteHarnessAccount(
    req: import('../../shared/types').DeleteHarnessAccountInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').DeleteHarnessAccountResponse__Output> {
    return this.configService.deleteHarnessAccount(req, nodeId);
  }

  /** 切换外部引擎默认建会账号，详见 {@link ConfigRpcService.setDefaultHarnessAccount}。 */
  public setDefaultHarnessAccount(
    req: import('../../shared/types').SetDefaultHarnessAccountInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').SetDefaultHarnessAccountResponse__Output> {
    return this.configService.setDefaultHarnessAccount(req, nodeId);
  }

  /** 读取外部引擎原生第三方模型配置，详见 {@link ConfigRpcService.getHarnessThirdPartyModels}。 */
  public getHarnessThirdPartyModels(
    req: import('../../shared/types').GetHarnessThirdPartyModelsInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').GetHarnessThirdPartyModelsResponse__Output> {
    return this.configService.getHarnessThirdPartyModels(req, nodeId);
  }

  /** 双向写回外部引擎原生第三方模型配置，详见 {@link ConfigRpcService.saveHarnessThirdPartyModels}。 */
  public saveHarnessThirdPartyModels(
    req: import('../../shared/types').SaveHarnessThirdPartyModelsInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').SaveHarnessThirdPartyModelsResponse__Output> {
    return this.configService.saveHarnessThirdPartyModels(req, nodeId);
  }

  /** 在本地标准模型目录缓存中检索与计算推荐候选，详见 {@link ConfigRpcService.searchModelCatalog}。 */
  public searchModelCatalog(
    req: import('../../shared/types').SearchModelCatalogInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').SearchModelCatalogResponse__Output> {
    return this.configService.searchModelCatalog(req, nodeId);
  }

  /** 聚合返回各引擎未识别上下文模型与已登记映射台账，详见 {@link ConfigRpcService.listModelRegistryOverview}。 */
  public listModelRegistryOverview(
    nodeId?: string,
  ): Promise<import('../../shared/types').ListModelRegistryOverviewResponse__Output> {
    return this.configService.listModelRegistryOverview(nodeId);
  }

  /** 新增或更新模型上下文/标准目录映射绑定，详见 {@link ConfigRpcService.upsertModelCatalogBinding}。 */
  public upsertModelCatalogBinding(
    req: import('../../shared/types').UpsertModelCatalogBindingInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').UpsertModelCatalogBindingResponse__Output> {
    return this.configService.upsertModelCatalogBinding(req, nodeId);
  }

  /** 移除指定模型上下文/标准目录映射绑定，详见 {@link ConfigRpcService.deleteModelCatalogBinding}。 */
  public deleteModelCatalogBinding(
    req: import('../../shared/types').DeleteModelCatalogBindingInput,
    nodeId?: string,
  ): Promise<import('../../shared/types').DeleteModelCatalogBindingResponse__Output> {
    return this.configService.deleteModelCatalogBinding(req, nodeId);
  }

  /** 获取节点身份标识，详见 {@link ConfigRpcService.getIdentity}。 */
  public getIdentity(nodeId?: string): Promise<GetIdentityResponse__Output> {
    return this.configService.getIdentity(nodeId);
  }

  /** 获取守护进程运行诊断信息，详见 {@link ConfigRpcService.getDiagnostics}。 */
  public getDiagnostics(nodeId?: string): Promise<GetDiagnosticsResponse__Output> {
    return this.configService.getDiagnostics(nodeId);
  }

  /** 拉取守护进程脱敏运行日志与插件诊断记录，详见 {@link ConfigRpcService.exportDiagnosticLogs}。 */
  public exportDiagnosticLogs(
    req?: ExportDiagnosticLogsRequest,
    nodeId?: string,
  ): Promise<ExportDiagnosticLogsResponse__Output> {
    return this.configService.exportDiagnosticLogs(req, nodeId);
  }

  /** 列举当前节点全部 MCP 服务器实时运行态，详见 {@link ConfigRpcService.listMcpServers}。 */
  public listMcpServers(nodeId?: string): Promise<McpServerSummaryDto[]> {
    return this.configService.listMcpServers(nodeId);
  }

  /** 新增或更新自定义 MCP 服务器，详见 {@link ConfigRpcService.upsertMcpServer}。 */
  public upsertMcpServer(req: UpsertMcpServerInput, nodeId?: string): Promise<McpServerSummaryDto> {
    return this.configService.upsertMcpServer(req, nodeId);
  }

  /** 删除自定义 MCP 服务器，详见 {@link ConfigRpcService.deleteMcpServer}。 */
  public deleteMcpServer(
    req: DeleteMcpServerInput,
    nodeId?: string,
  ): Promise<DeleteMcpServerResult> {
    return this.configService.deleteMcpServer(req, nodeId);
  }

  /** 启停自定义 MCP 服务器，详见 {@link ConfigRpcService.setMcpServerEnabled}。 */
  public setMcpServerEnabled(
    req: SetMcpServerEnabledInput,
    nodeId?: string,
  ): Promise<McpServerSummaryDto> {
    return this.configService.setMcpServerEnabled(req, nodeId);
  }

  /** 强制重连指定 MCP 服务器，详见 {@link ConfigRpcService.reconnectMcpServer}。 */
  public reconnectMcpServer(name: string, nodeId?: string): Promise<McpServerSummaryDto> {
    return this.configService.reconnectMcpServer(name, nodeId);
  }

  /** 探测当前节点宿主机系统代理快照，详见 {@link ConfigRpcService.detectSystemProxy}。 */
  public detectSystemProxy(
    req?: DetectSystemProxyInput,
    nodeId?: string,
  ): Promise<DetectSystemProxyResponseDto> {
    return this.configService.detectSystemProxy(req, nodeId);
  }

  /** 通过当前节点网络栈验证代理或草稿连通性，详见 {@link ConfigRpcService.testNetworkProxy}。 */
  public testNetworkProxy(
    req?: TestNetworkProxyInput,
    nodeId?: string,
  ): Promise<TestNetworkProxyResponseDto> {
    return this.configService.testNetworkProxy(req, nodeId);
  }

  /** 预览链接悬停卡片（按端点缓存 `UNIMPLEMENTED`），详见 {@link PluginRpcService.previewLink}。 */
  public previewLink(req: PreviewLinkInput, nodeId?: string): Promise<PreviewLinkResult> {
    return this.pluginService.previewLink(req, nodeId);
  }

  /** 列举工作区或全局已发现插件，详见 {@link PluginRpcService.listPlugins}。 */
  public listPlugins(req?: ListPluginsInput, nodeId?: string): Promise<ListPluginsResult> {
    return this.pluginService.listPlugins(req, nodeId);
  }

  /** 批量评估需守护进程参与的插件激活态规则与可选动态检查，详见 {@link PluginRpcService.evaluatePluginActivations}。 */
  public evaluatePluginActivations(
    req: EvaluatePluginActivationsInput,
    nodeId?: string,
  ): Promise<EvaluatePluginActivationsResult> {
    return this.pluginService.evaluatePluginActivations(req, nodeId);
  }

  /** 更新插件信任状态、启用开关与授权权限，详见 {@link PluginRpcService.setPluginTrust}。 */
  public setPluginTrust(req: SetPluginTrustInput, nodeId?: string): Promise<PluginInfoDto> {
    return this.pluginService.setPluginTrust(req, nodeId);
  }

  /** 读取插件静态前端资产字节内容，详见 {@link PluginRpcService.readPluginAsset}。 */
  public readPluginAsset(req: ReadPluginAssetInput, nodeId?: string): Promise<ReadPluginAssetResult> {
    return this.pluginService.readPluginAsset(req, nodeId);
  }

  /** 安全只读预览已安装插件包内文档文件，详见 {@link PluginRpcService.readPluginBundleFile}。 */
  public readPluginBundleFile(
    req: ReadPluginBundleFileInput,
    nodeId?: string,
  ): Promise<ReadPluginBundleFileResult> {
    return this.pluginService.readPluginBundleFile(req, nodeId);
  }

  /** 拉取插件声明式 UI 视图文档或补丁，详见 {@link PluginRpcService.getPluginView}。 */
  public getPluginView(req: GetPluginViewInput, nodeId?: string): Promise<GetPluginViewResult> {
    return this.pluginService.getPluginView(req, nodeId);
  }

  /** 按需拉取插件大载荷切片数据并执行 ETag 协商，详见 {@link PluginRpcService.queryPluginData}。 */
  public queryPluginData(
    req: QueryPluginDataInput,
    nodeId?: string,
  ): Promise<QueryPluginDataResult> {
    return this.pluginService.queryPluginData(req, nodeId);
  }

  /** 触发插件声明式 UI 动作，详见 {@link PluginRpcService.invokePluginAction}。 */
  public invokePluginAction(
    req: InvokePluginActionInput,
    nodeId?: string,
  ): Promise<InvokePluginActionResult> {
    return this.pluginService.invokePluginAction(req, nodeId);
  }

  /** 聚合获取工作区或指定会话插件状态栏摘要列表，详见 {@link PluginRpcService.listPluginBoardStatus}。 */
  public listPluginBoardStatus(
    reqOrWorkspaceRoot?: ListPluginBoardStatusInput,
    nodeId?: string,
  ): Promise<PluginBoardStatusItemDto[]> {
    return this.pluginService.listPluginBoardStatus(reqOrWorkspaceRoot, nodeId);
  }

  /** 将插件实体登记或置顶至会话实况看板「状态」分组，详见 {@link PluginRpcService.trackPluginBoardStatus}。 */
  public trackPluginBoardStatus(
    req: TrackPluginBoardStatusInput,
    nodeId?: string,
  ): Promise<TrackPluginBoardStatusResult> {
    return this.pluginService.trackPluginBoardStatus(req, nodeId);
  }

  /** 从会话实况看板「状态」分组取消登记指定条目，详见 {@link PluginRpcService.untrackPluginBoardStatus}。 */
  public untrackPluginBoardStatus(
    req: UntrackPluginBoardStatusInput,
    nodeId?: string,
  ): Promise<UntrackPluginBoardStatusResult> {
    return this.pluginService.untrackPluginBoardStatus(req, nodeId);
  }

  /** 扫描本机 Claude Code / Codex 插件缓存候选列表，详见 {@link PluginRpcService.scanLocalExternalPlugins}。 */
  public scanLocalExternalPlugins(
    req?: ScanLocalExternalPluginsInput,
    nodeId?: string,
  ): Promise<ScanLocalExternalPluginsResult> {
    return this.pluginService.scanLocalExternalPlugins(req, nodeId);
  }

  /** 预审外部插件来源、兼容性分流与环境变量需求，详见 {@link PluginRpcService.inspectExternalPlugin}。 */
  public inspectExternalPlugin(
    req: InspectExternalPluginInput,
    nodeId?: string,
  ): Promise<ExternalPluginInspectionDto> {
    return this.pluginService.inspectExternalPlugin(req, nodeId);
  }

  /** 导入安装外部插件，详见 {@link PluginRpcService.installExternalPlugin}。 */
  public installExternalPlugin(
    req: InstallExternalPluginInput,
    nodeId?: string,
  ): Promise<InstallExternalPluginResult> {
    return this.pluginService.installExternalPlugin(req, nodeId);
  }

  /** 检查或执行已导入插件更新，详见 {@link PluginRpcService.updateImportedPlugin}。 */
  public updateImportedPlugin(
    req: UpdateImportedPluginInput,
    nodeId?: string,
  ): Promise<UpdateImportedPluginResult> {
    return this.pluginService.updateImportedPlugin(req, nodeId);
  }

  /** 卸载用户级插件，详见 {@link PluginRpcService.uninstallPlugin}。 */
  public uninstallPlugin(
    req: UninstallPluginInput,
    nodeId?: string,
  ): Promise<UninstallPluginResult> {
    return this.pluginService.uninstallPlugin(req, nodeId);
  }

  /** 同步桌面原生内置浏览器 Cookie 快照至 Daemon 共享 Cookie Store。 */
  public browserImportCookies(
    cookies: readonly DaemonBrowserCookieEntry[],
    source?: string,
    nodeId?: string,
  ): Promise<DaemonBrowserImportCookiesResult> {
    return this.pluginService.browserImportCookies(cookies, source, nodeId);
  }

  public listMarketSources(
    req?: ListMarketSourcesInput,
    nodeId?: string,
  ): Promise<ListMarketSourcesResult> {
    return this.pluginService.listMarketSources(req, nodeId);
  }

  public upsertMarketSource(
    req: UpsertMarketSourceInput,
    nodeId?: string,
  ): Promise<MarketSourceInfoDto> {
    return this.pluginService.upsertMarketSource(req, nodeId);
  }

  public removeMarketSource(
    req: RemoveMarketSourceInput,
    nodeId?: string,
  ): Promise<RemoveMarketSourceResult> {
    return this.pluginService.removeMarketSource(req, nodeId);
  }

  public searchMarket(req?: SearchMarketInput, nodeId?: string): Promise<SearchMarketResult> {
    return this.pluginService.searchMarket(req, nodeId);
  }

  public getMarketItem(req: GetMarketItemInput, nodeId?: string): Promise<MarketListingDetailDto> {
    return this.pluginService.getMarketItem(req, nodeId);
  }

  public inspectMarketItem(
    req: InspectMarketItemInput,
    nodeId?: string,
  ): Promise<MarketInspectionDto> {
    return this.pluginService.inspectMarketItem(req, nodeId);
  }

  public installMarketItem(
    req: InstallMarketItemInput,
    nodeId?: string,
  ): Promise<InstallMarketItemResult> {
    return this.pluginService.installMarketItem(req, nodeId);
  }

  public checkMarketUpdates(
    req?: CheckMarketUpdatesInput,
    nodeId?: string,
  ): Promise<CheckMarketUpdatesResult> {
    return this.pluginService.checkMarketUpdates(req, nodeId);
  }

  public listPendingPluginApprovals(
    req?: ListPendingPluginApprovalsInput,
    nodeId?: string,
  ): Promise<ListPendingPluginApprovalsResult> {
    return this.pluginService.listPendingPluginApprovals(req, nodeId);
  }

  public resolvePluginApproval(
    req: ResolvePluginApprovalInput,
    nodeId?: string,
  ): Promise<ResolvePluginApprovalResult> {
    return this.pluginService.resolvePluginApproval(req, nodeId);
  }

  public listPluginSlashCommands(
    req?: ListPluginSlashCommandsInput,
    nodeId?: string,
  ): Promise<ListPluginSlashCommandsResult> {
    return this.pluginService.listPluginSlashCommands(req, nodeId);
  }

  public invokePluginSlashCommand(
    req: InvokePluginSlashCommandInput,
    nodeId?: string,
  ): Promise<InvokePluginSlashCommandResult> {
    return this.pluginService.invokePluginSlashCommand(req, nodeId);
  }

  public completePluginMention(
    req: CompletePluginMentionInput,
    nodeId?: string,
  ): Promise<CompletePluginMentionResult> {
    return this.pluginService.completePluginMention(req, nodeId);
  }

  public resolvePluginMention(
    req: ResolvePluginMentionInput,
    nodeId?: string,
  ): Promise<ResolvePluginMentionResult> {
    return this.pluginService.resolvePluginMention(req, nodeId);
  }

  public suggestPluginCommitMessage(
    req: SuggestPluginCommitMessageInput,
    nodeId?: string,
  ): Promise<SuggestPluginCommitMessageResult> {
    return this.pluginService.suggestPluginCommitMessage(req, nodeId);
  }

  /** 查询插件声明的 `secret:<key>` 隔离凭据配置状态，详见 {@link PluginRpcService.getPluginSecretStatus}。 */
  public getPluginSecretStatus(
    req: GetPluginSecretStatusInput,
    nodeId?: string,
  ): Promise<GetPluginSecretStatusResult> {
    return this.pluginService.getPluginSecretStatus(req, nodeId);
  }

  /** 原子写入或清除插件隔离凭据，详见 {@link PluginRpcService.setPluginSecrets}。 */
  public setPluginSecrets(
    req: SetPluginSecretsInput,
    nodeId?: string,
  ): Promise<SetPluginSecretsResult> {
    return this.pluginService.setPluginSecrets(req, nodeId);
  }

  /** 触发市场源与标准文件夹立即重扫，详见 {@link PluginRpcService.rescanMarketplaceCapabilities}。 */
  public rescanMarketplaceCapabilities(
    req?: RescanMarketplaceCapabilitiesInput,
    nodeId?: string,
  ): Promise<RescanMarketplaceCapabilitiesResult> {
    return this.pluginService.rescanMarketplaceCapabilities(req, nodeId);
  }

  /** 持久化只读外部发现能力的确认启用或停用决策，详见 {@link PluginRpcService.setExternalCapabilityDecision}。 */
  public setExternalCapabilityDecision(
    req: SetExternalCapabilityDecisionInput,
    nodeId?: string,
  ): Promise<SetExternalCapabilityDecisionResult> {
    return this.pluginService.setExternalCapabilityDecision(req, nodeId);
  }

  /** 流式分片读取插件沙盒静态资产，详见 {@link PluginRpcService.readPluginAssetChunk}。 */
  public readPluginAssetChunk(
    req: ReadPluginAssetChunkInput,
    nodeId?: string,
  ): Promise<ReadPluginAssetChunkResult> {
    return this.pluginService.readPluginAssetChunk(req, nodeId);
  }

  /** 向归属守护进程上报插件独立窗口脱敏状态快照，详见 {@link PluginRpcService.reportPluginWindowState}。 */
  public reportPluginWindowState(
    req: ReportPluginWindowStateInput,
    nodeId?: string,
  ): Promise<ReportPluginWindowStateResult> {
    return this.pluginService.reportPluginWindowState(req, nodeId);
  }

  /** 向项目库登记本机目录，详见 {@link ProjectRpcService.registerRepo}。 */
  public registerRepo(req: RegisterRepoInput, nodeId?: string): Promise<RegisterRepoResult> {
    return this.projectService.registerRepo(req, nodeId);
  }

  /** 列举已登记项目库条目，详见 {@link ProjectRpcService.listRegisteredRepos}。 */
  public listRegisteredRepos(query?: string, nodeId?: string): Promise<RegisteredRepo__Output[]> {
    return this.projectService.listRegisteredRepos(query, nodeId);
  }

  /** 仅生成项目名称建议。 */
  public suggestRepoName(repoId: string, nodeId?: string): Promise<RepoNameSuggestion> {
    return this.projectService.suggestRepoName(repoId, nodeId);
  }

  /** 仅生成项目简介建议（`design/0067`）。 */
  public suggestRepoDescription(
    repoId: string,
    nodeId?: string,
  ): Promise<RepoDescriptionSuggestion> {
    return this.projectService.suggestRepoDescription(repoId, nodeId);
  }

  /** 实时探测单项目 `.git`、规则文件与技能（`design/0076`）。 */
  public inspectRegisteredRepo(
    req: InspectRegisteredRepoInput,
    nodeId?: string,
  ): Promise<InspectRegisteredRepoResult> {
    return this.projectService.inspectRegisteredRepo(req, nodeId);
  }

  /** 按用户确认的版本更新项目名称。 */
  public applyRepoName(req: ApplyRepoNameInput, nodeId?: string): Promise<RegisteredRepo__Output> {
    return this.projectService.applyRepoName(req, nodeId);
  }

  /** 更新已登记项目库元信息或重定位路径，详见 {@link ProjectRpcService.updateRegisteredRepo}。 */
  public updateRegisteredRepo(
    req: UpdateRegisteredRepoInput,
    nodeId?: string,
  ): Promise<RegisteredRepo__Output> {
    return this.projectService.updateRegisteredRepo(req, nodeId);
  }

  /** 批量更新已登记项目的全局标签绑定，详见 {@link ProjectRpcService.batchUpdateRepoTags}（`design/0082`）。 */
  public batchUpdateRepoTags(
    req: BatchUpdateRepoTagsInput,
    nodeId?: string,
  ): Promise<BatchUpdateRepoTagsResult> {
    return this.projectService.batchUpdateRepoTags(req, nodeId);
  }

  /** 从项目库移除登记条目，详见 {@link ProjectRpcService.unregisterRepo}。 */
  public unregisterRepo(repoId: string, nodeId?: string): Promise<boolean> {
    return this.projectService.unregisterRepo(repoId, nodeId);
  }

  /** 列举目标节点的工作区。 */
  public listWorkspacePresets(nodeId?: string): Promise<WorkspacePreset__Output[]> {
    return this.projectService.listWorkspacePresets(nodeId);
  }

  /** 新建或按版本更新工作区。 */
  public saveWorkspacePreset(
    req: SaveWorkspacePresetInput,
    nodeId?: string,
  ): Promise<WorkspacePreset__Output> {
    return this.projectService.saveWorkspacePreset(req, nodeId);
  }

  /** 按版本删除工作区。 */
  public deleteWorkspacePreset(req: DeleteWorkspacePresetInput, nodeId?: string): Promise<boolean> {
    return this.projectService.deleteWorkspacePreset(req, nodeId);
  }

  /** 将工作区缺失成员加入已有会话。 */
  public addWorkspaceToSession(
    req: AddWorkspaceToSessionInput,
    nodeId?: string,
  ): Promise<AddWorkspaceToSessionResult> {
    return this.projectService.addWorkspaceToSession(req, nodeId);
  }

  /** 创建虚拟项目空间，详见 {@link ProjectRpcService.createProject}。 */
  public createProject(req?: CreateProjectInput, nodeId?: string): Promise<ProjectSummary__Output> {
    return this.projectService.createProject(req, nodeId);
  }

  /** 分页列举虚拟项目列表，详见 {@link ProjectRpcService.listProjects}。 */
  public listProjects(req?: ListProjectsInput, nodeId?: string): Promise<ListProjectsResult> {
    return this.projectService.listProjects(req, nodeId);
  }

  /** 获取虚拟项目详情，详见 {@link ProjectRpcService.getProject}。 */
  public getProject(projectId: string, nodeId?: string): Promise<ProjectSummary__Output> {
    return this.projectService.getProject(projectId, nodeId);
  }

  public unarchiveProject(projectId: string, nodeId?: string): Promise<ProjectSummary__Output> {
    return this.projectService.unarchiveProject(projectId, nodeId);
  }

  /** 归档或删除虚拟项目，详见 {@link ProjectRpcService.deleteProject}。 */
  public deleteProject(req: DeleteProjectInput, nodeId?: string): Promise<boolean> {
    return this.projectService.deleteProject(req, nodeId);
  }

  /** 向虚拟项目动态挂载仓库，详见 {@link ProjectRpcService.attachProjectMount}。 */
  public attachProjectMount(
    req: AttachProjectMountInput,
    nodeId?: string,
  ): Promise<AttachProjectMountResult> {
    return this.projectService.attachProjectMount(req, nodeId);
  }

  /** 从虚拟项目卸载指定挂载点，详见 {@link ProjectRpcService.detachProjectMount}。 */
  public detachProjectMount(
    req: DetachProjectMountInput,
    nodeId?: string,
  ): Promise<ProjectSummary__Output> {
    return this.projectService.detachProjectMount(req, nodeId);
  }

  /** 原子热切已挂载仓库的 Worktree，详见 {@link ProjectRpcService.switchMountWorktree}。 */
  public switchMountWorktree(
    req: SwitchMountWorktreeInput,
    nodeId?: string,
  ): Promise<SwitchMountWorktreeResult> {
    return this.projectService.switchMountWorktree(req, nodeId);
  }

  /** 批量执行虚拟路径与真实物理路径双向转义，详见 {@link ProjectRpcService.translateProjectPaths}。 */
  public translateProjectPaths(
    req: TranslateProjectPathsInput,
    nodeId?: string,
  ): Promise<TranslatedPathEntry__Output[]> {
    return this.projectService.translateProjectPaths(req, nodeId);
  }

  /** 向虚拟项目附加远端临时克隆挂载点（210s 长超时与取消穿透），详见 {@link ProjectRpcService.attachTempCloneMount}。 */
  public attachTempCloneMount(
    req: AttachTempCloneMountInput,
    nodeId?: string,
  ): Promise<AttachTempCloneMountResult> {
    return this.projectService.attachTempCloneMount(req, nodeId);
  }

  /** 中止在途临时克隆一元 gRPC 调用，详见 {@link ProjectRpcService.cancelTempCloneOperation}。 */
  public cancelTempCloneOperation(clientOperationId: string, nodeId?: string): boolean {
    return this.projectService.cancelTempCloneOperation(clientOperationId, nodeId);
  }

  /** 只读检查临时克隆挂载点未保存改动与磁盘占用，详见 {@link ProjectRpcService.inspectTempCloneMount}。 */
  public inspectTempCloneMount(
    req: InspectTempCloneMountInput,
    nodeId?: string,
  ): Promise<InspectTempCloneMountResult> {
    return this.projectService.inspectTempCloneMount(req, nodeId);
  }

  /** 将临时克隆挂载点一键转正并登记入本地项目库（210s 长超时），详见 {@link ProjectRpcService.promoteTempCloneMount}。 */
  public promoteTempCloneMount(
    req: PromoteTempCloneMountInput,
    nodeId?: string,
  ): Promise<PromoteTempCloneMountResult> {
    return this.projectService.promoteTempCloneMount(req, nodeId);
  }

  /** 更新虚拟项目指定挂载点的运行时选项，详见 {@link ProjectRpcService.updateProjectMountOptions}。 */
  public updateProjectMountOptions(
    req: UpdateProjectMountOptionsInput,
    nodeId?: string,
  ): Promise<UpdateProjectMountOptionsResult> {
    return this.projectService.updateProjectMountOptions(req, nodeId);
  }

  /** 主动扫描虚拟项目已挂载主项目的新建独立工作目录候选，详见 {@link ProjectRpcService.discoverProjectWorktrees}。 */
  public discoverProjectWorktrees(
    req: DiscoverProjectWorktreesInput,
    nodeId?: string,
  ): Promise<DiscoverProjectWorktreesResult> {
    return this.projectService.discoverProjectWorktrees(req, nodeId);
  }

  /** 获取已登录助手的订阅配额与本地用量总览，详见 {@link UsageRpcService.getUsageOverview}。 */
  public getUsageOverview(
    req?: GetUsageOverviewInput,
    nodeId?: string,
  ): Promise<UsageOverviewDto> {
    return this.usageService.getUsageOverview(req, nodeId);
  }

  /** 按防抖冷却策略刷新单个或全部已登录助手配额，详见 {@link UsageRpcService.refreshProviderQuota}。 */
  public refreshProviderQuota(
    req?: RefreshProviderQuotaInput,
    nodeId?: string,
  ): Promise<RefreshProviderQuotaResult> {
    return this.usageService.refreshProviderQuota(req, nodeId);
  }

  /** 获取单个助手的完整配额窗口、模型分布与高消耗会话明细，详见 {@link UsageRpcService.getProviderUsageDetail}。 */
  public getProviderUsageDetail(
    req: GetProviderUsageDetailInput,
    nodeId?: string,
  ): Promise<ProviderUsageDetailDto> {
    return this.usageService.getProviderUsageDetail(req, nodeId);
  }

  /** 列出当前节点自动化计划与总控状态，详见 {@link AutomationRpcService.listAutomations}。 */
  public listAutomations(
    req?: ListAutomationsInputDto,
    nodeId?: string,
  ): Promise<ListAutomationsResultDto> {
    return this.automationService.listAutomations(req, nodeId);
  }

  /** 获取单条自动化计划详情，详见 {@link AutomationRpcService.getAutomation}。 */
  public getAutomation(scheduleId: string, nodeId?: string): Promise<AutomationScheduleDto> {
    return this.automationService.getAutomation(scheduleId, nodeId);
  }

  /** 新建自动化计划，详见 {@link AutomationRpcService.createAutomation}。 */
  public createAutomation(
    input: AutomationScheduleInputDto,
    nodeId?: string,
  ): Promise<CreateAutomationResultDto> {
    return this.automationService.createAutomation(input, nodeId);
  }

  /** 更新已有自动化计划，详见 {@link AutomationRpcService.updateAutomation}。 */
  public updateAutomation(
    req: UpdateAutomationInputDto,
    nodeId?: string,
  ): Promise<AutomationScheduleDto> {
    return this.automationService.updateAutomation(req, nodeId);
  }

  /** 删除指定自动化计划，详见 {@link AutomationRpcService.deleteAutomation}。 */
  public deleteAutomation(
    req: DeleteAutomationInputDto,
    nodeId?: string,
  ): Promise<DeleteAutomationResultDto> {
    return this.automationService.deleteAutomation(req, nodeId);
  }

  /** 预览定时规则未来触发时间，详见 {@link AutomationRpcService.previewAutomationSchedule}。 */
  public previewAutomationSchedule(
    req: PreviewAutomationScheduleInputDto,
    nodeId?: string,
  ): Promise<PreviewAutomationScheduleResultDto> {
    return this.automationService.previewAutomationSchedule(req, nodeId);
  }

  /** 立即手动触发一次自动化计划，详见 {@link AutomationRpcService.runAutomation}。 */
  public runAutomation(
    req: RunAutomationInputDto,
    nodeId?: string,
  ): Promise<RunAutomationResultDto> {
    return this.automationService.runAutomation(req, nodeId);
  }

  /** 分页列举指定自动化计划的运行记录，详见 {@link AutomationRpcService.listAutomationRuns}。 */
  public listAutomationRuns(
    req: ListAutomationRunsInputDto,
    nodeId?: string,
  ): Promise<ListAutomationRunsResultDto> {
    return this.automationService.listAutomationRuns(req, nodeId);
  }

  /** 读取单次自动化运行详情与尝试明细，详见 {@link AutomationRpcService.getAutomationRun}。 */
  public getAutomationRun(runId: string, nodeId?: string): Promise<AutomationRunDetailDto> {
    return this.automationService.getAutomationRun(runId, nodeId);
  }

  /** 轮换外部回调计划的一次性密钥，详见 {@link AutomationRpcService.rotateAutomationWebhookSecret}。 */
  public rotateAutomationWebhookSecret(
    req: RotateAutomationWebhookSecretInputDto,
    nodeId?: string,
  ): Promise<RotateAutomationWebhookSecretResultDto> {
    return this.automationService.rotateAutomationWebhookSecret(req, nodeId);
  }
}

// ==============================
// 私有 `forNode(nodeId)` 零拷贝节点作用域代理实现
// ==============================

const FACADE_PASSTHROUGH_METHODS = new Set<string>([
  'getClientId',
  'setClientLocale',
  'connect',
  'stageConnect',
  'disconnect',
  'disconnectNode',
  'forNode',
  'setBrowserAutomationController',
  'setComputerController',
  'stopComputerBridge',
  'on',
  'once',
  'off',
  'addListener',
  'removeListener',
  'removeAllListeners',
  'emit',
  'listeners',
  'rawListeners',
  'listenerCount',
  'eventNames',
  'setMaxListeners',
  'getMaxListeners',
  'prependListener',
  'prependOnceListener',
]);

const FACADE_NODE_ID_ARG_INDEX: Readonly<Record<string, number>> = {
  // 0 参（nodeId 在第 0 位）
  handshake: 0,
  getConfigSummary: 0,
  getPlatformAICapabilityStatus: 0,
  listProviderPresets: 0,
  listModelRegistryOverview: 0,
  getIdentity: 0,
  getDiagnostics: 0,
  listMcpServers: 0,
  listTagDefinitions: 0,
  listWorkspacePresets: 0,
  listDirectCredentials: 0,
  startSubscribeCallbacks: 0,
  stopWatchNotices: 0,
  stopSubscribeCallbacks: 0,
  unwatchArtifactEvents: 0,
  isLocalUdsTransport: 0,
  startBrowserBridge: 0,
  stopBrowserBridge: 0,
  notifyBrowserTabsChanged: 0,
  getOrCreateBrowserBridge: 0,
  hasInFlightBrowserCommand: 0,
  waitForBrowserBridgeIdle: 0,
  detachBrowserBridgeForCutover: 0,
  reattachBrowserBridgeAfterCutover: 0,
  startComputerBridge: 0,
  // 2 参（nodeId 在第 2 位）
  installHarnessStream: 2,
  startHarnessAuthStream: 2,
  updateDaemon: 2,
  createSessionStream: 2,
  getSessionSnapshot: 2,
  watchSession: 2,
  generateContinuationSummaryStream: 2,
  watchBackground: 2,
  writePtyInput: 2,
  killBackgroundTask: 2,
  browserImportCookies: 2,
  // 3 参（nodeId 在第 3 位）
  watchRuntimeMonitor: 3,
  listSessionMessages: 3,
  resizePty: 3,
  claimViewport: 3,
  completeMention: 3,
};

const SUBSERVICE_NODE_ID_ARG_INDEX: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  nodeService: {
    handshake: 0,
    listDirectCredentials: 0,
    installHarnessStream: 2,
    startHarnessAuthStream: 2,
    updateDaemon: 2,
    watchRuntimeMonitor: 3,
  },
  sessionService: {
    listTagDefinitions: 0,
    createSessionStream: 2,
    getSessionSnapshot: 2,
    generateContinuationSummaryStream: 2,
    listSessionMessages: 3,
  },
  backgroundService: {
    writePtyInput: 2,
    killBackgroundTask: 2,
    resizePty: 3,
    claimViewport: 3,
  },
  workspaceService: {
    completeMention: 3,
  },
  configService: {
    getConfigSummary: 0,
    getPlatformAICapabilityStatus: 0,
    listProviderPresets: 0,
    listModelRegistryOverview: 0,
    getIdentity: 0,
    getDiagnostics: 0,
    listMcpServers: 0,
    getHubRelayStatus: 0,
  },
  pluginService: {
    browserImportCookies: 2,
  },
  projectService: {
    listWorkspacePresets: 0,
  },
  usageService: {},
  automationService: {},
  artifactService: {
    pullArtifactBlob: 2,
  },
  streams: {
    startSubscribeCallbacks: 0,
    stopWatchNotices: 0,
    stopSubscribeCallbacks: 0,
    stopWatchArtifactEvents: 0,
    unwatchArtifactEvents: 0,
    stopNode: 0,
    getNodeStreamSnapshot: 0,
    detachNodeStreamsForCutover: 0,
    reattachNodeStreams: 0,
    watchSession: 2,
    watchBackground: 2,
  },
};

function invokeWithBoundNodeId(
  target: object,
  fn: (...args: unknown[]) => unknown,
  args: unknown[],
  nodeIdIndex: number,
  boundNodeId: string,
): unknown {
  const nextArgs = [...args];
  while (nextArgs.length < nodeIdIndex) {
    nextArgs.push(undefined);
  }
  if (nextArgs[nodeIdIndex] === undefined || nextArgs[nodeIdIndex] === '') {
    nextArgs[nodeIdIndex] = boundNodeId;
  }
  return fn.apply(target, nextArgs);
}

function createSubserviceProxy<T extends object>(
  service: T,
  argIndexMap: Readonly<Record<string, number>>,
  boundNodeId: string,
): T {
  return new Proxy(service, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string') {
        return value;
      }
      if (prop === 'getCoalescer' || prop === 'isEndpointUnimplemented' || prop === 'clearUnimplementedCache') {
        return value.bind(target);
      }
      const idx = Object.prototype.hasOwnProperty.call(argIndexMap, prop)
        ? argIndexMap[prop]!
        : 1;
      const fn = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) =>
        invokeWithBoundNodeId(target, fn, args, idx, boundNodeId);
    },
  });
}

function createNodeScopedFacadeProxy(
  facade: VerdorRpcFacade,
  boundNodeId: string,
): VerdorRpcFacade {
  const subserviceCache = new Map<string, object>();
  return new Proxy(facade, {
    get(target, prop, receiver) {
      if (prop === 'forNode') {
        return (nextNodeId: string) => target.forNode(nextNodeId);
      }
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(SUBSERVICE_NODE_ID_ARG_INDEX, prop)) {
        let cached = subserviceCache.get(prop);
        if (!cached) {
          const rawSub = Reflect.get(target, prop, target);
          if (rawSub && typeof rawSub === 'object') {
            cached = createSubserviceProxy(
              rawSub as object,
              SUBSERVICE_NODE_ID_ARG_INDEX[prop]!,
              boundNodeId,
            );
            subserviceCache.set(prop, cached);
          }
        }
        if (cached) {
          return cached;
        }
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string') {
        return value;
      }
      if (FACADE_PASSTHROUGH_METHODS.has(prop)) {
        return value.bind(target);
      }
      const idx = Object.prototype.hasOwnProperty.call(FACADE_NODE_ID_ARG_INDEX, prop)
        ? FACADE_NODE_ID_ARG_INDEX[prop]!
        : 1;
      const fn = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) =>
        invokeWithBoundNodeId(target, fn, args, idx, boundNodeId);
    },
  });
}

/**
 * `[Renderer]` Electron IPC 客户端适配器模块。
 *
 * @remarks
 * 将 Preload 通过 `contextBridge.exposeInMainWorld('verdor', ...)` 暴露的白名单桥接对象
 * {@link VerdorDesktopApi} 包装为标准 {@link VerdorClient} 实现，确保上层 Store 与 Feature
 * 始终与 Electron 全局变量解耦，并对可选的插件能力方法提供向后兼容降级。
 */

import type {
  AutomationAPI,
  DesktopArtifactBridge,
  DesktopAutomationBridge,
  DesktopBrowserBridge,
  DesktopComputerBridge,
  DesktopDeepLinkBridge,
  DesktopDevicesBridge,
  DesktopDiagnosticsBridge,
  DesktopNotificationsBridge,
  DesktopProjectBridge,
  DesktopProxyBridge,
  DesktopUpdaterBridge,
  DesktopUsageBridge,
  HubApi,
  QuitGuardState,
  VerdorClient,
  VerdorDesktopApi,
  VerdorNodeScopedClient,
  WindowFullscreenEvent,
  WindowMaximizedEvent,
  WindowVisibilityEvent,
} from '@shared/contracts/desktop-api';
import {
  DEFAULT_PROVIDER_PRESETS,
  DEFAULT_ROUTING_POLICY,
  computePluginOriginHash,
  createUnimplementedResolveModelMetadataResponse,
  deserializeStructuredIpcError,
  normalizeAutomationRunDetail,
  normalizeAutomationSchedule,
  normalizeCreateAutomationResult,
  normalizeGetFileDiffContentsResponse,
  normalizeGetFileDiffResponse,
  normalizeGetGitCommitDetailResponse,
  normalizeImportSkillResponse,
  normalizeListAutomationRunsResult,
  normalizeListAutomationsResult,
  normalizeListGitCommitsResponse,
  normalizePreviewAutomationScheduleResult,
  normalizeProviderUsageDetail,
  normalizeRefreshProviderQuota,
  normalizeRotateAutomationWebhookSecretResult,
  normalizeRunAutomationResult,
  normalizeScanLocalSkillsResponse,
  normalizeSkillList,
  normalizeUsageOverview,
  normalizeWarmupHarnessResponse,
  type AutomationRunDetailDto,
  type AutomationScheduleDto,
  type AutomationScheduleInputDto,
  type BackgroundTaskHistoryQuery,
  type BackgroundTaskSummary__Output,
  type BatchDeleteTagDefinitionsInput,
  type BatchDeleteTagDefinitionsResult,
  type BatchUpdateSessionTagsInput,
  type BatchUpdateSessionTagsResult,
  type BuildPluginAssetUrlInput,
  type BuildPluginAssetUrlResult,
  type CallbackFrame__Output,
  type CancelContinuationInput,
  type CancelContinuationResponse__Output,
  type CheckHarnessCatalogUpdatesInput,
  type CheckHarnessCatalogUpdatesResponse__Output,
  type CheckMarketUpdatesInput,
  type CheckMarketUpdatesResult,
  type ClosePluginWindowInput,
  type ClosePluginWindowResult,
  type DockPluginWindowInput,
  type DockPluginWindowResult,
  type ListPluginWindowsInput,
  type ListPluginWindowsResult,
  type OpenPluginWindowInput,
  type OpenPluginWindowResult,
  type PluginWindowCommandEvent,
  type PluginWindowDockedEvent,
  type PluginWindowListChangedEvent,
  type PopOutPluginTabInput,
  type PopOutPluginTabResult,
  type ReadPluginAssetChunkInput,
  type ReadPluginAssetChunkResult,
  type ReportPluginWindowStateInput,
  type ReportPluginWindowStateResult,
  type RescanMarketplaceCapabilitiesInput,
  type RescanMarketplaceCapabilitiesResult,
  type SetExternalCapabilityDecisionInput,
  type SetExternalCapabilityDecisionResult,
  type SetPluginAutoPopupSuppressedInput,
  type SetPluginAutoPopupSuppressedResult,
  type ToggleAllPluginOverlaysInput,
  type ToggleAllPluginOverlaysResult,
  type UpdatePluginWindowInput,
  type UpdatePluginWindowResult,
  type CompletePluginMentionInput,
  type CompletePluginMentionResult,
  type CommitContinuationInput,
  type CommitContinuationResponse__Output,
  type ComposerDraftInput,
  type ComposerDraft__Output,
  type ContinuationSummaryStreamEnvelope,
  type CustomAcpProviderSummary__Output,
  type DaemonBrowserCookieEntry,
  type DaemonBrowserImportCookiesResult,
  type EvaluatePluginActivationsInput,
  type EvaluatePluginActivationsResult,
  type CreateAutomationResultDto,
  type DeleteAutomationInputDto,
  type DeleteAutomationResultDto,
  type DeleteBackgroundTaskHistoryResponse__Output,
  type DeleteCustomAcpProviderInput,
  type DeleteCustomAcpProviderResponse__Output,
  type DeleteMcpServerInput,
  type DeleteMcpServerResult,
  type InstallHarnessInput,
  type InstallHarnessStreamEnvelope,
  type LogoutHarnessInput,
  type LogoutHarnessResponse__Output,
  type StartHarnessAuthInput,
  type StartHarnessAuthStreamEnvelope,
  type UninstallHarnessInput,
  type UninstallHarnessResponse__Output,
  type UpsertCustomAcpProviderInput,
  type WarmupHarnessInput,
  type WarmupHarnessResponse__Output,
  type InvokePluginSlashCommandInput,
  type InvokePluginSlashCommandResult,
  type ListPendingPluginApprovalsInput,
  type ListPendingPluginApprovalsResult,
  type ListPluginBoardStatusInput,
  type ListPluginSlashCommandsInput,
  type ListPluginSlashCommandsResult,
  type QueryPluginDataInput,
  type QueryPluginDataResult,
  type ResolvePluginApprovalInput,
  type ResolvePluginApprovalResult,
  type ResolvePluginMentionInput,
  type ResolvePluginMentionResult,
  type SuggestPluginCommitMessageInput,
  type SuggestPluginCommitMessageResult,
  type TrackPluginBoardStatusInput,
  type TrackPluginBoardStatusResult,
  type UntrackPluginBoardStatusInput,
  type UntrackPluginBoardStatusResult,
  type SuggestCommitMessageInput,
  type SuggestCommitMessageResponse__Output,
  type RefreshSessionRecapResponse__Output,
  type RegenerateSessionTitleResponse__Output,
  type SuggestSessionTagsResponse__Output,
  type TestCapabilityModelInput,
  type TestCapabilityModelResponse__Output,
  type GetPlatformAICapabilityStatusResponse__Output,
  CommitWorkspaceChangesInput,
  CommitWorkspaceChangesResponse__Output,
  ConnectionConfig,
  ConnectionState,
  ControlBackgroundResponse__Output,
  CreateSessionInput,
  CreateSessionStreamEnvelope,
  CreateWorktreeInput,
  DeleteModelProviderInput,
  DeleteModelProviderResponse__Output,
  DeleteProviderAuthInput,
  DeleteProviderAuthResponse__Output,
  DetectSystemProxyInput,
  DetectSystemProxyResponseDto,
  DeleteSessionResponse__Output,
  DesktopPreferences,
  DiscardWorkspaceFilesInput,
  DiscardWorkspaceFilesResponse__Output,
  FetchProviderModelsInput,
  FetchProviderModelsResponse__Output,
  ForkSessionInput,
  ForkSessionResponse__Output,
  GenerateContinuationSummaryInput,
  GetContinuationInput,
  GetContinuationResponse__Output,
  type GetQuickShellTranscriptInput,
  type GetQuickShellTranscriptResponse__Output,
  GetSessionCommandResultInput,
  GetSessionCommandResultResponse__Output,
  GetTurnCheckpointDetailInput,
  GetTurnCheckpointDetailResponse__Output,
  GetTurnCheckpointDiffInput,
  GetTurnCheckpointDiffResponse__Output,
  ListTurnCheckpointsInput,
  ListTurnCheckpointsResponse__Output,
  PrepareContinuationInput,
  PrepareContinuationResponse__Output,
  ReadContinuationPreviewInput,
  ReadContinuationPreviewResponse__Output,
  RedoSessionInput,
  RedoSessionResponse__Output,
  RollbackSessionInput,
  RollbackSessionResponse__Output,
  type RunQuickShellInput,
  type RunQuickShellResponse__Output,
  GetConfigSummaryResponse__Output,
  type ExternalPluginInspectionDto,
  type GetMarketItemInput,
  type ImportSkillInput,
  type ImportSkillResult,
  type InspectExternalPluginInput,
  type InspectMarketItemInput,
  type InstallExternalPluginInput,
  type InstallExternalPluginResult,
  type InstallMarketItemInput,
  type InstallMarketItemResult,
  type ListAutomationRunsInputDto,
  type ListAutomationRunsResultDto,
  type ListAutomationsInputDto,
  type ListAutomationsResultDto,
  type ListMarketSourcesInput,
  type ListMarketSourcesResult,
  type MarketInspectionDto,
  type MarketListingDetailDto,
  type MarketSourceInfoDto,
  type McpServerSummaryDto,
  type ReadSkillContentInput,
  type ReadSkillContentResponse__Output,
  type RemoveMarketSourceInput,
  type RemoveMarketSourceResult,
  type ScanLocalExternalPluginsInput,
  type ScanLocalExternalPluginsResult,
  type ScanLocalSkillsInput,
  type ScanLocalSkillsResult,
  type SearchMarketInput,
  type SearchMarketResult,
  type SetMcpServerEnabledInput,
  type UninstallPluginInput,
  type UninstallPluginResult,
  type UpdateImportedPluginInput,
  type UpdateImportedPluginResult,
  type UpsertMarketSourceInput,
  type UpsertMcpServerInput,
  GetDiagnosticsResponse__Output,
  GetFileDiffContentsInput,
  GetFileDiffContentsResponse__Output,
  GetFileDiffInput,
  GetFileDiffResponse__Output,
  GetGitCommitDetailInput,
  GetGitCommitDetailResponse__Output,
  GetGitCommitFileDiffInput,
  GetGitStatusResponse__Output,
  GetIdentityResponse__Output,
  GetPluginSecretStatusInput,
  GetPluginSecretStatusResult,
  GetPluginViewInput,
  GetPluginViewResult,
  GetSessionSnapshotResponse__Output,
  HarnessConfigSummary__Output,
  HarnessInfo__Output,
  InvokePluginActionInput,
  InvokePluginActionResult,
  ListDirectoryInput,
  ListDirectoryResponse__Output,
  ListGitCommitsInput,
  ListGitCommitsResponse__Output,
  ListPluginsInput,
  ListPluginsResult,
  ListSessionForkPointsResponse__Output,
  ListSessionMessagesResponse__Output,
  ArchiveRequest,
  ListSessionsInput,
  ListSkillsInput,
  LocalDaemonProbeResult,
  MentionCandidate__Output,
  MergeTagDefinitionsInput,
  MergeTagDefinitionsResult,
  ModelProviderSummary__Output,
  NoticeFrame__Output,
  PluginBoardStatusItemDto,
  PluginInfoDto,
  PreviewLinkInput,
  PreviewLinkResult,
  ProviderPreset__Output,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
  ReadPluginBundleFileInput,
  ReadPluginBundleFileResult,
  ReadExternalFileInput,
  ReadExternalFileResult,
  ReadWorkspaceFileInput,
  ReadWorkspaceFileResult,
  WriteWorkspaceFileInput,
  WriteWorkspaceFileResult,
  RemoteNodeProfile,
  RemoveWorktreeInput,
  ResolveModelMetadataInput,
  ResolveModelMetadataResponse__Output,
  RuntimeMonitorSnapshotDto,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SerializedBackgroundFrame,
  SerializedBackgroundTaskHistory,
  SessionRightSideRecordDto,
  SessionTagDefinition__Output,
  UpdateSessionMetadataInput,
  UpsertModelProviderInput,
  UpsertSessionRightSideStateInput,
  UpsertSessionRightSideStateResult,
  UpsertTagDefinitionInput,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  SetPluginSecretsInput,
  SetPluginSecretsResult,
  SetPluginTrustInput,
  SetProviderAuthInput,
  SetProviderAuthResponse__Output,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  StageWorkspaceFilesInput,
  StageWorkspaceFilesResponse__Output,
  StreamErrorEvent,
  TaskScope,
  TestNetworkProxyInput,
  TestNetworkProxyResponseDto,
  TestProviderConnectionInput,
  TestProviderConnectionResponse__Output,
  UpdateHarnessConfigInput,
  UpdateSessionSkillsInput,
  UpdateSessionSkillsResult,
  type PreviewAutomationScheduleInputDto,
  type PreviewAutomationScheduleResultDto,
  type RotateAutomationWebhookSecretInputDto,
  type RotateAutomationWebhookSecretResultDto,
  type RunAutomationInputDto,
  type RunAutomationResultDto,
  type UpdateAutomationInputDto,
  type UpdateSettingsInput,
  UsageOverviewDto,
  WatchWorkspaceDirsInput,
  WatchWorkspaceDirsResponse__Output,
  WorktreeInfo__Output,
  GetProviderUsageDetailInput,
  GetUsageOverviewInput,
  ProviderUsageDetailDto,
  RefreshProviderQuotaInput,
  RefreshProviderQuotaResult,
  type WithNodeId,
} from '@shared/types/index';

// ==============================
// Electron IPC 适配器类与工厂函数
// ==============================

/**
 * `[Renderer]` 封装 Electron Preload `window.verdor` 桥接对象的 {@link VerdorClient} 实现。
 *
 * @remarks
 * - **进程隔离边界**：本适配器运行在沙盒渲染进程，仅通过白名单 {@link VerdorDesktopApi}
 *   方法经由 IPC 与主进程通信，不直接接触 `ipcRenderer` 或 Node 模块；
 * - **旧版 Preload 兼容**：针对可选插件桥接方法，只读探查方法缺失时静默降级返回空结果或
 *   `unimplemented: true`，交互或信任变更方法缺失时显式 reject `Error`；
 * - **事件订阅清理**：所有 `on*` 方法均透传返回幂等的注销回调函数，调用方应在组件卸载时执行。
 */
export class ElectronIpcAdapter implements VerdorClient {
  private readonly bridge: VerdorDesktopApi;
  private readonly scopedAdapters = new Map<string, ElectronIpcAdapter>();
  private cachedRawBrowser: DesktopBrowserBridge | undefined;
  private cachedBrowserBridge: DesktopBrowserBridge | undefined;
  private cachedRawProject: DesktopProjectBridge | undefined;
  private cachedProjectBridge: DesktopProjectBridge | undefined;
  private readonly fallbackBootstrapListeners = new Set<
    (envelope: CreateSessionStreamEnvelope) => void
  >();
  private readonly fallbackInstallListeners = new Set<
    (envelope: InstallHarnessStreamEnvelope) => void
  >();
  private readonly fallbackAuthListeners = new Set<
    (envelope: StartHarnessAuthStreamEnvelope) => void
  >();
  private readonly fallbackContinuationSummaryListeners = new Set<
    (envelope: ContinuationSummaryStreamEnvelope) => void
  >();
  private readonly cancelledFallbackRequests = new Set<string>();

  /**
   * 构造 Electron IPC 适配器实例。
   *
   * @param bridge - Preload 注入的白名单桌面 API 对象（通常来自 `window.verdor`）
   */
  constructor(bridge: VerdorDesktopApi) {
    this.bridge = wrapBridgeWithIpcErrorDeserialization(bridge);
  }

  /** Electron 主进程原生内嵌浏览器桥接（透传 `window.verdor.browser`，并对新增多会话方法提供旧版预加载空实现兜底）。 */
  get browser(): DesktopBrowserBridge | undefined {
    const raw = this.bridge.browser;
    if (!raw) return undefined;
    if (this.cachedRawBrowser === raw && this.cachedBrowserBridge) {
      return this.cachedBrowserBridge;
    }
    const wrapped: DesktopBrowserBridge = {
      ...raw,
      navigate: raw.navigate.bind(raw),
      goBack: raw.goBack.bind(raw),
      goForward: raw.goForward.bind(raw),
      reload: raw.reload.bind(raw),
      openDevTools: raw.openDevTools.bind(raw),
      syncBounds: raw.syncBounds.bind(raw),
      setOccluded: raw.setOccluded.bind(raw),
      commitOccludedHidden:
        typeof raw.commitOccludedHidden === 'function'
          ? raw.commitOccludedHidden.bind(raw)
          : undefined,
      revealSurface:
        typeof raw.revealSurface === 'function' ? raw.revealSurface.bind(raw) : undefined,
      syncOverlayPortal:
        typeof raw.syncOverlayPortal === 'function' ? raw.syncOverlayPortal.bind(raw) : undefined,
      hideOverlayPortal:
        typeof raw.hideOverlayPortal === 'function' ? raw.hideOverlayPortal.bind(raw) : undefined,
      syncBrowserPillPortal:
        typeof raw.syncBrowserPillPortal === 'function'
          ? raw.syncBrowserPillPortal.bind(raw)
          : undefined,
      hideBrowserPillPortal:
        typeof raw.hideBrowserPillPortal === 'function'
          ? raw.hideBrowserPillPortal.bind(raw)
          : undefined,
      syncSessionTabs:
        typeof raw.syncSessionTabs === 'function'
          ? raw.syncSessionTabs.bind(raw)
          : () => Promise.resolve(),
      disposeView: raw.disposeView.bind(raw),
      onNavigationState: raw.onNavigationState.bind(raw),
      onSurfaceDisposed:
        typeof raw.onSurfaceDisposed === 'function' ? raw.onSurfaceDisposed.bind(raw) : undefined,
      onOpenLinkInTab:
        typeof raw.onOpenLinkInTab === 'function' ? raw.onOpenLinkInTab.bind(raw) : undefined,
      setActiveSession: (sessionId) =>
        typeof raw.setActiveSession === 'function'
          ? raw.setActiveSession(sessionId)
          : Promise.resolve(),
      suspendSessionSurfaces: (sessionId) =>
        typeof raw.suspendSessionSurfaces === 'function'
          ? raw.suspendSessionSurfaces(sessionId)
          : Promise.resolve(),
      disposeSessionSurfaces: (sessionId) =>
        typeof raw.disposeSessionSurfaces === 'function'
          ? raw.disposeSessionSurfaces(sessionId)
          : Promise.resolve(),
      rebindSessionSurfaces: (fromSessionKey, toSessionId) =>
        typeof raw.rebindSessionSurfaces === 'function'
          ? raw.rebindSessionSurfaces(fromSessionKey, toSessionId)
          : Promise.resolve({ reboundCount: 0 }),
    };
    this.cachedRawBrowser = raw;
    this.cachedBrowserBridge = wrapped;
    return wrapped;
  }

  /** Electron 主进程本地电脑控制桥接（透传 `window.verdor.computer`）。 */
  get computer(): DesktopComputerBridge | undefined {
    return this.bridge.computer;
  }

  /** 虚拟项目空间与项目库桥接（透传 `window.verdor.project`，并在渲染层隔离 `AbortSignal` 取消穿透，防跨 `contextBridge` 序列化报错）。 */
  get project(): DesktopProjectBridge | undefined {
    const raw = this.bridge.project;
    if (!raw) return undefined;
    if (this.cachedRawProject === raw && this.cachedProjectBridge) {
      return this.cachedProjectBridge;
    }
    const wrapped: DesktopProjectBridge = {
      ...raw,
      attachTempCloneMount: (req, options) => {
        if (typeof raw.attachTempCloneMount !== 'function') {
          return Promise.reject(new Error('UNIMPLEMENTED: ProjectService.AttachTempCloneMount'));
        }
        const clientOperationId =
          req.clientOperationId?.trim() ||
          (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `temp-clone-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
        const signal = options?.signal;
        if (signal?.aborted) {
          return Promise.reject(new Error('[gRPC CANCELLED] 临时克隆操作已取消'));
        }
        const onAbort = () => {
          if (typeof raw.cancelTempCloneOperation === 'function') {
            void raw.cancelTempCloneOperation(clientOperationId).catch(() => {});
          }
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        return raw
          .attachTempCloneMount({
            projectId: req.projectId,
            spec: req.spec,
            clientOperationId,
          })
          .finally(() => {
            signal?.removeEventListener('abort', onAbort);
          });
      },
      cancelTempCloneOperation: (clientOperationId) =>
        typeof raw.cancelTempCloneOperation === 'function'
          ? raw.cancelTempCloneOperation(clientOperationId)
          : Promise.resolve(false),
      inspectTempCloneMount: (req) =>
        typeof raw.inspectTempCloneMount === 'function'
          ? raw.inspectTempCloneMount(req)
          : Promise.reject(new Error('UNIMPLEMENTED: ProjectService.InspectTempCloneMount')),
      promoteTempCloneMount: (req) =>
        typeof raw.promoteTempCloneMount === 'function'
          ? raw.promoteTempCloneMount(req)
          : Promise.reject(new Error('UNIMPLEMENTED: ProjectService.PromoteTempCloneMount')),
      updateProjectMountOptions: (req) =>
        typeof raw.updateProjectMountOptions === 'function'
          ? raw.updateProjectMountOptions(req)
          : Promise.reject(new Error('UNIMPLEMENTED: ProjectService.UpdateProjectMountOptions')),
      discoverProjectWorktrees: (req) =>
        typeof raw.discoverProjectWorktrees === 'function'
          ? raw.discoverProjectWorktrees(req)
          : Promise.reject(new Error('UNIMPLEMENTED: ProjectService.DiscoverProjectWorktrees')),
    };
    this.cachedRawProject = raw;
    this.cachedProjectBridge = wrapped;
    return wrapped;
  }

  /** 桌面与外部服务联合更新桥接（透传 `window.verdor.updater`）。 */
  get updater(): DesktopUpdaterBridge | undefined {
    return this.bridge.updater;
  }

  /** VerdorHub 客户端配对、设备目录与零知识中继节点连接桥接（透传 `window.verdor.hub`）。 */
  get hub(): HubApi {
    return this.bridge.hub ?? FALLBACK_UNAVAILABLE_HUB_API;
  }

  /** 多设备并行连接池与智能选路桥接（透传 `window.verdor.devices`）。 */
  get devices(): DesktopDevicesBridge {
    return this.bridge.devices ?? FALLBACK_UNAVAILABLE_DEVICES_API;
  }

  /** 返回绑定目标设备 `nodeId` 的零拷贝定向路由客户端视图（缓存并包装 `window.verdor.forNode(nodeId)`）。 */
  forNode(nodeId: string): VerdorNodeScopedClient {
    const trimmed = typeof nodeId === 'string' ? nodeId.trim() : '';
    if (!trimmed || typeof this.bridge.forNode !== 'function') {
      return this;
    }
    const cached = this.scopedAdapters.get(trimmed);
    if (cached) {
      return cached;
    }
    const scopedBridge = this.bridge.forNode(trimmed);
    const adapter = new ElectronIpcAdapter(scopedBridge);
    this.scopedAdapters.set(trimmed, adapter);
    return adapter;
  }

  /** Electron 操作系统级 `verdor://` 魔术地址冷热唤醒与零明文确认桥接（透传 `window.verdor.deepLink`）。 */
  get deepLink(): DesktopDeepLinkBridge | undefined {
    return this.bridge.deepLink;
  }

  /** 智能体订阅配额与本地用量桥接（透传 `window.verdor.usage`）。 */
  get usage(): DesktopUsageBridge | undefined {
    return this.bridge.usage;
  }

  /** 常驻自动化计划与运行历史桥接（透传 `window.verdor.automation`）。 */
  get automation(): DesktopAutomationBridge | undefined {
    return this.bridge.automation;
  }

  /** 产物版本库、分块缓存、统一评论与安全沙箱桥接（透传 `window.verdor.artifact`）。 */
  get artifact(): DesktopArtifactBridge | undefined {
    return this.bridge.artifact;
  }

  /** 跨平台系统通知与 macOS 刘海灵动岛桥接（透传 `window.verdor.notifications`）。 */
  get notifications(): DesktopNotificationsBridge | undefined {
    return this.bridge.notifications;
  }

  /** 设置「关于与更新」诊断日志脱敏导出与本机日志目录定位桥接（透传 `window.verdor.diagnostics`）。 */
  get diagnostics(): DesktopDiagnosticsBridge | undefined {
    return this.bridge.diagnostics;
  }

  /** Electron 桌面端本机网络代理离线/在线一体化桥接（透传 `window.verdor.proxy`，`design/0089`）。 */
  get proxy(): DesktopProxyBridge | undefined {
    return this.bridge.proxy;
  }

  /** 获取当前守护进程连接状态快照。 */
  getConnectionState(): Promise<ConnectionState> {
    return this.bridge.getConnectionState();
  }

  /** 探测本机持久化守护进程端点文件并尝试握手验活。 */
  probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    return this.bridge.probeLocalDaemon();
  }

  /** 依据给定连接配置与守护进程建立连接并执行协议握手。 */
  connect(config: ConnectionConfig): Promise<ConnectionState> {
    return this.bridge.connect(config);
  }

  /** 断开当前守护进程连接并清理活动流与临时边车进程。 */
  disconnect(): Promise<ConnectionState> {
    return this.bridge.disconnect();
  }

  /** 列出已持久化的非敏感远程节点地址档案列表。 */
  listProfiles(): Promise<RemoteNodeProfile[]> {
    return this.bridge.listProfiles();
  }

  /** 保存或更新远程节点地址档案并刷新时间戳。 */
  saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): Promise<RemoteNodeProfile[]> {
    return this.bridge.saveProfile(profile);
  }

  /** 按 ID 删除指定的远程节点地址档案。 */
  deleteProfile(id: string): Promise<RemoteNodeProfile[]> {
    return this.bridge.deleteProfile(id);
  }

  /** 读取桌面本地 UI 偏好配置。 */
  getPreferences(): Promise<DesktopPreferences> {
    return this.bridge.getPreferences();
  }

  /** 按局部补丁更新并持久化桌面本地 UI 偏好配置。 */
  updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences> {
    return this.bridge.updatePreferences(patch);
  }

  /** 打开系统原生目录选择对话框；用户取消时返回 `null`。 */
  selectDirectory(): Promise<string | null> {
    return this.bridge.selectDirectory();
  }

  /** 打开系统原生单文件选择对话框以临时查看外部文件；用户取消时返回 `null`，旧版桥接缺口时抛出 `UNIMPLEMENTED` 错误。 */
  selectFile(): Promise<string | null> {
    if (typeof this.bridge.selectFile !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: dialogSelectFile'));
    }
    return this.bridge.selectFile();
  }

  /** Electron 宿主操作系统平台标识（供渲染层精准渲染文件管理器文案）。 */
  get hostPlatform() {
    return this.bridge.hostPlatform;
  }

  /** Preload 静态只读运行态档位快照（`'production' | 'isolated'`）。 */
  get runtimeProfile() {
    return this.bridge.runtimeProfile;
  }

  /** 同步更新主进程语言（重建原生菜单/托盘并更新 `GrpcClientPool` 出站 `x-verdor-locale`）。 */
  setAppLocale(locale: string): Promise<string> {
    if (typeof this.bridge.setAppLocale === 'function') {
      return this.bridge.setAppLocale(locale);
    }
    return Promise.resolve(locale);
  }

  /** 读取操作系统当前语言标识（Electron `app.getLocale()`）。 */
  getSystemLocale(): Promise<string> {
    if (typeof this.bridge.getSystemLocale === 'function') {
      return this.bridge.getSystemLocale();
    }
    return Promise.resolve('');
  }

  /** 使用操作系统默认关联应用打开指定本机物理文件（BUG 0172）。 */
  openPath(targetPath: string): Promise<void> {
    if (typeof this.bridge.openPath !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: shellOpenPath'));
    }
    return this.bridge.openPath(targetPath);
  }

  /** 在系统文件管理器中定位并高亮指定本机物理路径（BUG 0172）。 */
  showItemInFolder(targetPath: string): Promise<void> {
    if (typeof this.bridge.showItemInFolder !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: shellShowItemInFolder'));
    }
    return this.bridge.showItemInFolder(targetPath);
  }

  /** 列出当前节点可用的 Agent Harness；`forceProbe` 为 `true` 时强制重新探测。 */
  listHarnesses(forceProbe?: boolean): Promise<HarnessInfo__Output[]> {
    return this.bridge.listHarnesses(forceProbe);
  }

  /** 建会前无副作用预热指定 Harness，获取实时可用模型列表与可选 Effort。 */
  async warmupHarness(req: WarmupHarnessInput): Promise<WarmupHarnessResponse__Output> {
    if (typeof this.bridge.warmupHarness === 'function') {
      return this.bridge.warmupHarness(req);
    }
    return normalizeWarmupHarnessResponse(undefined, req);
  }

  /** 发起外部编码助手托管安装/升级流。 */
  async installHarnessStreamStart(
    req: InstallHarnessInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    if (typeof this.bridge.installHarnessStreamStart === 'function') {
      return this.bridge.installHarnessStreamStart(req, requestId);
    }
    const id = requestId?.trim() || `fallback-install-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queueMicrotask(() => {
      if (this.cancelledFallbackRequests.delete(id)) return;
      for (const listener of this.fallbackInstallListeners) {
        listener({
          requestId: id,
          done: true,
          errorCode: 'UNIMPLEMENTED',
          error: '当前桌面预加载桥接不支持托管安装外部助手',
        });
      }
    });
    return { requestId: id };
  }

  /** 中止指定托管安装流。 */
  async installHarnessStreamCancel(requestId: string): Promise<void> {
    if (typeof this.bridge.installHarnessStreamCancel === 'function') {
      await this.bridge.installHarnessStreamCancel(requestId);
      return;
    }
    this.cancelledFallbackRequests.add(requestId);
  }

  /** 卸载托管版外部编码助手。 */
  uninstallHarness(req: UninstallHarnessInput): Promise<UninstallHarnessResponse__Output> {
    if (typeof this.bridge.uninstallHarness !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: NodeService.UninstallHarness'));
    }
    return this.bridge.uninstallHarness(req);
  }

  /** 检查精选目录最新版本。 */
  checkHarnessCatalogUpdates(
    req?: CheckHarnessCatalogUpdatesInput,
  ): Promise<CheckHarnessCatalogUpdatesResponse__Output> {
    if (typeof this.bridge.checkHarnessCatalogUpdates !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: NodeService.CheckHarnessCatalogUpdates'));
    }
    return this.bridge.checkHarnessCatalogUpdates(req);
  }

  /** 发起外部编码助手流式认证。 */
  async startHarnessAuthStreamStart(
    req: StartHarnessAuthInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    if (typeof this.bridge.startHarnessAuthStreamStart === 'function') {
      return this.bridge.startHarnessAuthStreamStart(req, requestId);
    }
    const id = requestId?.trim() || `fallback-auth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queueMicrotask(() => {
      if (this.cancelledFallbackRequests.delete(id)) return;
      for (const listener of this.fallbackAuthListeners) {
        listener({
          requestId: id,
          done: true,
          errorCode: 'UNIMPLEMENTED',
          error: '当前桌面预加载桥接不支持外部助手流式认证',
        });
      }
    });
    return { requestId: id };
  }

  /** 中止指定外部编码助手认证流。 */
  async startHarnessAuthStreamCancel(requestId: string): Promise<void> {
    if (typeof this.bridge.startHarnessAuthStreamCancel === 'function') {
      await this.bridge.startHarnessAuthStreamCancel(requestId);
      return;
    }
    this.cancelledFallbackRequests.add(requestId);
  }

  /** 退出指定外部编码助手登录态。 */
  logoutHarness(req: LogoutHarnessInput): Promise<LogoutHarnessResponse__Output> {
    if (typeof this.bridge.logoutHarness !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: NodeService.LogoutHarness'));
    }
    return this.bridge.logoutHarness(req);
  }

  /** 单实例唤出或聚焦原生任务管理器独立面板窗口（`design/0101`）。 */
  openTaskManager(nodeId?: string): Promise<void> {
    if (typeof this.bridge.openTaskManager !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: taskManagerOpen'));
    }
    return this.bridge.openTaskManager(nodeId);
  }

  /** 拉取目标节点的一次只读运行时观测快照（`design/0101`）。 */
  getRuntimeMonitorSnapshot(opts?: {
    readonly includeChildProcesses?: boolean;
  }): Promise<RuntimeMonitorSnapshotDto> {
    if (typeof this.bridge.getRuntimeMonitorSnapshot !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: NodeService.GetRuntimeMonitorSnapshot'));
    }
    return this.bridge.getRuntimeMonitorSnapshot(opts);
  }

  /** 在指定工作区创建新的 Agent 会话。 */
  createSession(req: CreateSessionInput): Promise<SessionSummary__Output> {
    return this.bridge.createSession(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  /** 发起流式冷启动建会；旧版 Preload 缺少该桥接方法时发送 `UNIMPLEMENTED` 降级信号。 */
  async createSessionStreamStart(
    req: CreateSessionInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    if (typeof this.bridge.createSessionStreamStart === 'function') {
      return this.bridge.createSessionStreamStart(req, requestId);
    }
    const id = requestId?.trim() || `fallback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queueMicrotask(() => {
      if (this.cancelledFallbackRequests.delete(id)) return;
      for (const listener of this.fallbackBootstrapListeners) {
        listener({
          requestId: id,
          done: true,
          errorCode: 'UNIMPLEMENTED',
          error: 'UNIMPLEMENTED: SessionService.CreateSessionStream',
        });
      }
    });
    return { requestId: id };
  }

  /** 主动中止指定 `requestId` 对应的流式建会请求。 */
  async createSessionStreamCancel(requestId: string): Promise<void> {
    if (typeof this.bridge.createSessionStreamCancel === 'function') {
      await this.bridge.createSessionStreamCancel(requestId);
      return;
    }
    this.cancelledFallbackRequests.add(requestId);
  }

  /** 列出当前节点或指定工作区/虚拟项目/父会话下的会话摘要。 */
  listSessionsPage(req: ListSessionsInput) {
    return this.bridge.listSessionsPage(req);
  }

  previewArchiveSession(req: ArchiveRequest['preview']) {
    if (typeof this.bridge.previewArchiveSession !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.PreviewArchiveSession'));
    }
    return this.bridge.previewArchiveSession(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  archiveSession(req: ArchiveRequest['archive']) {
    return this.bridge.archiveSession(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  unarchiveSession(req: ArchiveRequest['unarchive']) {
    return this.bridge.unarchiveSession(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  getSessionArchiveSnapshot(req: ArchiveRequest['snapshot']) {
    return this.bridge.getSessionArchiveSnapshot(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  reclaimArchivedWorktree(req: ArchiveRequest['reclaim']) {
    return this.bridge.reclaimArchivedWorktree(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  listSessions(
    workspaceRootOrInput?: string | ListSessionsInput,
    projectId?: string,
  ): Promise<SessionSummary__Output[]> {
    return this.bridge.listSessions(workspaceRootOrInput, projectId);
  }

  clearSessionRecap(sessionId: string): Promise<void> {
    return this.bridge.clearSessionRecap(sessionId);
  }

  /** 按需立即生成或刷新指定主对话的回顾（`design/0067`）。 */
  refreshSessionRecap(sessionId: string): Promise<RefreshSessionRecapResponse__Output> {
    if (typeof this.bridge.refreshSessionRecap !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.RefreshSessionRecap'));
    }
    return this.bridge.refreshSessionRecap(sessionId);
  }

  /** 按需重新生成指定主对话的候选标题，不直接写入（`design/0067`）。 */
  regenerateSessionTitle(sessionId: string): Promise<RegenerateSessionTitleResponse__Output> {
    if (typeof this.bridge.regenerateSessionTitle !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.RegenerateSessionTitle'));
    }
    return this.bridge.regenerateSessionTitle(sessionId);
  }

  /** 按需生成指定主对话的智能标签候选，不直接写入（`design/0067`）。 */
  suggestSessionTags(sessionId: string): Promise<SuggestSessionTagsResponse__Output> {
    if (typeof this.bridge.suggestSessionTags !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.SuggestSessionTags'));
    }
    return this.bridge.suggestSessionTags(sessionId);
  }

  getComposerDraft(draftKey: string): Promise<ComposerDraft__Output | null> {
    if (typeof this.bridge.getComposerDraft === 'function') {
      return this.bridge.getComposerDraft(draftKey);
    }
    return Promise.resolve(null);
  }

  upsertComposerDraft(draft: ComposerDraftInput): Promise<ComposerDraft__Output | null> {
    if (typeof this.bridge.upsertComposerDraft === 'function') {
      return this.bridge.upsertComposerDraft(draft);
    }
    return Promise.resolve(null);
  }

  deleteComposerDraft(draftKey: string): Promise<void> {
    if (typeof this.bridge.deleteComposerDraft === 'function') {
      return this.bridge.deleteComposerDraft(draftKey);
    }
    return Promise.resolve();
  }

  /** 读取指定会话持久化的 Right Side 协作布局状态（旧版 Preload 缺口时返回 `UNIMPLEMENTED` 供协调器降级）。 */
  getSessionRightSideState(sessionId: string): Promise<SessionRightSideRecordDto | null> {
    if (typeof this.bridge.getSessionRightSideState === 'function') {
      return this.bridge.getSessionRightSideState(sessionId);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.GetSessionRightSideState'));
  }

  /** 幂等持久化指定会话的 Right Side 协作布局状态（旧版 Preload 缺口时返回 `UNIMPLEMENTED` 供协调器降级）。 */
  upsertSessionRightSideState(
    input: UpsertSessionRightSideStateInput,
  ): Promise<UpsertSessionRightSideStateResult> {
    if (typeof this.bridge.upsertSessionRightSideState === 'function') {
      return this.bridge.upsertSessionRightSideState(input);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.UpsertSessionRightSideState'));
  }

  /** 幂等删除指定会话的 Right Side 持久化状态。 */
  deleteSessionRightSideState(sessionId: string): Promise<void> {
    if (typeof this.bridge.deleteSessionRightSideState === 'function') {
      return this.bridge.deleteSessionRightSideState(sessionId);
    }
    return Promise.resolve();
  }

  /** 拉取指定会话的近期消息历史窗口、待审批列表与近期流式事件快照。 */
  getSessionSnapshot(
    sessionId: string,
    recentEventLimit?: number,
    recentMessageLimit?: number,
  ): Promise<GetSessionSnapshotResponse__Output> {
    return this.bridge.getSessionSnapshot(sessionId, recentEventLimit, recentMessageLimit);
  }

  /** 按游标向前分页懒加载指定会话更早期的历史消息切片。 */
  listSessionMessages(
    sessionId: string,
    beforeSeq?: string | number,
    limit?: number,
  ): Promise<ListSessionMessagesResponse__Output> {
    if (typeof this.bridge.listSessionMessages === 'function') {
      return this.bridge.listSessionMessages(sessionId, beforeSeq, limit);
    }
    return Promise.resolve({
      messages: [],
      hasMore: false,
      oldestSeq: '0',
      continuationMarkers: [],
    });
  }

  /** 删除指定会话并按需清理关联 Git Worktree 与后台任务。 */
  deleteSession(req: {
    sessionId: string;
    cleanupWorktree?: boolean;
    forceDirtyWorktree?: boolean;
  }): Promise<DeleteSessionResponse__Output> {
    return this.bridge.deleteSession(req);
  }

  /** 启动指定会话的事件流订阅（从 `afterSeq` 之后续传）。 */
  watchSession(sessionId: string, afterSeq?: string | number): Promise<{ watching: boolean }> {
    return this.bridge.watchSession(sessionId, afterSeq);
  }

  /** 停止指定会话的事件流订阅并释放主进程侧缓冲资源。 */
  unwatchSession(sessionId: string): Promise<void> {
    return this.bridge.unwatchSession(sessionId);
  }

  /** 向指定会话发送对话、插话、审批决策或斜杠命令。 */
  sendSessionCommand(req: SendSessionCommandInput): Promise<SendSessionCommandResponse__Output> {
    return this.bridge.sendSessionCommand(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  /** 按 clientCmdId 查询权威命令受理与执行状态（BUG 0106）。 */
  getSessionCommandResult(
    req: GetSessionCommandResultInput,
  ): Promise<GetSessionCommandResultResponse__Output> {
    if (typeof this.bridge.getSessionCommandResult === 'function') {
      return this.bridge.getSessionCommandResult(req);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.GetSessionCommandResult'));
  }

  /** 更新指定会话的标题、多选关联项目、标签、置顶态或已读位点。 */
  updateSessionMetadata(req: UpdateSessionMetadataInput): Promise<SessionSummary__Output> {
    if (typeof this.bridge.updateSessionMetadata === 'function') {
      return this.bridge.updateSessionMetadata(req);
    }
    return Promise.reject(new Error('当前连接暂不支持更新会话元数据'));
  }

  /** 列举全局可复用的会话标签定义清单。 */
  listTagDefinitions(): Promise<SessionTagDefinition__Output[]> {
    if (typeof this.bridge.listTagDefinitions === 'function') {
      return this.bridge.listTagDefinitions();
    }
    return Promise.resolve([]);
  }

  /** 新建或更新一条全局会话标签定义。 */
  upsertTagDefinition(req: UpsertTagDefinitionInput): Promise<SessionTagDefinition__Output> {
    if (typeof this.bridge.upsertTagDefinition === 'function') {
      return this.bridge.upsertTagDefinition(req);
    }
    return Promise.reject(new Error('当前连接暂不支持创建或修改标签'));
  }

  /** 删除一条全局会话标签定义。 */
  deleteTagDefinition(tagId: string): Promise<void> {
    if (typeof this.bridge.deleteTagDefinition === 'function') {
      return this.bridge.deleteTagDefinition(tagId);
    }
    return Promise.resolve();
  }

  /** 单事务批量删除多条全局标签定义并级联解绑对话与项目（`design/0082`）。 */
  batchDeleteTagDefinitions(
    req: BatchDeleteTagDefinitionsInput,
  ): Promise<BatchDeleteTagDefinitionsResult> {
    if (typeof this.bridge.batchDeleteTagDefinitions !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.BatchDeleteTagDefinitions'));
    }
    return this.bridge.batchDeleteTagDefinitions(req);
  }

  /** 将一个或多个源全局标签原子合并至目标保留标签（`design/0082`）。 */
  mergeTagDefinitions(req: MergeTagDefinitionsInput): Promise<MergeTagDefinitionsResult> {
    if (typeof this.bridge.mergeTagDefinitions !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.MergeTagDefinitions'));
    }
    return this.bridge.mergeTagDefinitions(req);
  }

  /** 批量为多个会话追加或移除全局标签绑定（`design/0082`）。 */
  batchUpdateSessionTags(
    req: BatchUpdateSessionTagsInput,
  ): Promise<BatchUpdateSessionTagsResult> {
    if (typeof this.bridge.batchUpdateSessionTags !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: SessionService.BatchUpdateSessionTags'));
    }
    return this.bridge.batchUpdateSessionTags(req);
  }

  /** 查询指定会话当前可分叉的历史消息锚点列表。 */
  listSessionForkPoints(sessionId: string): Promise<ListSessionForkPointsResponse__Output> {
    if (typeof this.bridge.listSessionForkPoints === 'function') {
      return this.bridge.listSessionForkPoints(sessionId);
    }
    return Promise.reject(new Error('当前连接暂不支持查询对话分叉点'));
  }

  /** 从指定历史锚点或分支末梢创建平行顶层分叉会话。 */
  forkSession(req: ForkSessionInput): Promise<ForkSessionResponse__Output> {
    if (typeof this.bridge.forkSession === 'function') {
      return this.bridge.forkSession(req).catch((err) => {
        throw deserializeStructuredIpcError(err);
      });
    }
    return Promise.reject(new Error('当前连接暂不支持从历史位置分叉对话'));
  }

  /** 原位无损回退指定会话轮次（Inclusive）并返回重编辑预填载荷。 */
  rollbackSession(req: RollbackSessionInput): Promise<RollbackSessionResponse__Output> {
    if (typeof this.bridge.rollbackSession === 'function') {
      return this.bridge.rollbackSession(req).catch((err) => {
        throw deserializeStructuredIpcError(err);
      });
    }
    return Promise.reject(new Error('当前连接暂不支持原位回退对话'));
  }

  /** 原位对称恢复最近一次回退的对话轮次与/或工作区文件。 */
  redoSession(req: RedoSessionInput): Promise<RedoSessionResponse__Output> {
    if (typeof this.bridge.redoSession === 'function') {
      return this.bridge.redoSession(req).catch((err) => {
        throw deserializeStructuredIpcError(err);
      });
    }
    return Promise.reject(new Error('当前连接暂不支持恢复已回退的对话'));
  }

  /** 查询指定会话各轮次检查点摘要、累计文件变更统计与外部手改状态。 */
  listTurnCheckpoints(req: ListTurnCheckpointsInput): Promise<ListTurnCheckpointsResponse__Output> {
    if (typeof this.bridge.listTurnCheckpoints === 'function') {
      return this.bridge.listTurnCheckpoints(req);
    }
    return Promise.resolve({
      checkpoints: [],
      hasExternalUncommittedDrift: false,
      externalDriftFiles: [],
    });
  }

  /** 按需查询单个指定轮次检查点的累计变更统计、文件明细清单与外部手改状态。 */
  getTurnCheckpointDetail(
    req: GetTurnCheckpointDetailInput,
  ): Promise<GetTurnCheckpointDetailResponse__Output> {
    if (typeof this.bridge.getTurnCheckpointDetail === 'function') {
      return this.bridge.getTurnCheckpointDetail(req);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.GetTurnCheckpointDetail'));
  }

  /** 查询指定轮次检查点相对当前实时工作区文件的 Unified Diff 对比。 */
  getTurnCheckpointDiff(
    req: GetTurnCheckpointDiffInput,
  ): Promise<GetTurnCheckpointDiffResponse__Output> {
    if (typeof this.bridge.getTurnCheckpointDiff === 'function') {
      return this.bridge.getTurnCheckpointDiff(req);
    }
    return Promise.reject(new Error('当前连接暂不支持查看检查点变更对比'));
  }

  /** 本机准备跨渠道对话接续预览、接收方披露与双侧预算评估。 */
  prepareContinuation(
    req: PrepareContinuationInput,
  ): Promise<PrepareContinuationResponse__Output> {
    if (typeof this.bridge.prepareContinuation === 'function') {
      return this.bridge.prepareContinuation(req).catch((err) => {
        throw deserializeStructuredIpcError(err);
      });
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.PrepareContinuation'));
  }

  /** 按游标分页读取跨渠道对话接续净化后历史预览正文。 */
  readContinuationPreview(
    req: ReadContinuationPreviewInput,
  ): Promise<ReadContinuationPreviewResponse__Output> {
    if (typeof this.bridge.readContinuationPreview === 'function') {
      return this.bridge.readContinuationPreview(req);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.ReadContinuationPreview'));
  }

  /** 发起跨渠道对话接续流式摘要生成；旧版 Preload 缺口时推送 `UNIMPLEMENTED` 降级信号。 */
  async generateContinuationSummaryStart(
    req: GenerateContinuationSummaryInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    if (typeof this.bridge.generateContinuationSummaryStart === 'function') {
      return this.bridge.generateContinuationSummaryStart(req, requestId);
    }
    const id =
      requestId?.trim() ||
      `fallback-cont-summary-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    queueMicrotask(() => {
      if (this.cancelledFallbackRequests.delete(id)) return;
      for (const listener of this.fallbackContinuationSummaryListeners) {
        listener({
          requestId: id,
          done: true,
          errorCode: 'UNIMPLEMENTED',
          error: 'UNIMPLEMENTED: SessionService.GenerateContinuationSummary',
        });
      }
    });
    return { requestId: id };
  }

  /** 主动中止指定 `requestId` 对应的接续摘要生成流。 */
  async generateContinuationSummaryCancel(requestId: string): Promise<void> {
    if (typeof this.bridge.generateContinuationSummaryCancel === 'function') {
      await this.bridge.generateContinuationSummaryCancel(requestId);
      return;
    }
    this.cancelledFallbackRequests.add(requestId);
  }

  /** 最终显式确认后提交跨渠道对话接续。 */
  commitContinuation(
    req: CommitContinuationInput,
  ): Promise<CommitContinuationResponse__Output> {
    if (typeof this.bridge.commitContinuation === 'function') {
      return this.bridge.commitContinuation(req).catch((err) => {
        throw deserializeStructuredIpcError(err);
      });
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.CommitContinuation'));
  }

  /** 查询指定跨渠道接续操作实时状态。 */
  getContinuation(req: GetContinuationInput): Promise<GetContinuationResponse__Output> {
    if (typeof this.bridge.getContinuation === 'function') {
      return this.bridge.getContinuation(req);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.GetContinuation'));
  }

  /** 取消未提交接续预览或由用户显式结束核对态释放发送权。 */
  cancelContinuation(
    req: CancelContinuationInput,
  ): Promise<CancelContinuationResponse__Output> {
    if (typeof this.bridge.cancelContinuation === 'function') {
      return this.bridge.cancelContinuation(req);
    }
    return Promise.reject(new Error('UNIMPLEMENTED: SessionService.CancelContinuation'));
  }

  /** 在指定工作区下创建交互式 PTY 用户终端任务。 */
  createUserTerminal(req: {
    workspaceRoot: string;
    shell?: string;
    cols: number;
    rows: number;
    title?: string;
  }): Promise<BackgroundTaskSummary__Output> {
    return this.bridge.createUserTerminal(req);
  }

  /** 列出受管的后台任务与交互式终端摘要。 */
  listBackgroundTasks(req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
    includeHistorical?: boolean;
    includeAutomations?: boolean;
  }): Promise<BackgroundTaskSummary__Output[]> {
    return this.bridge.listBackgroundTasks(req);
  }

  /** 读取指定后台任务的历史日志分片与结构化时间线事件。 */
  getBackgroundTaskHistory(
    req: BackgroundTaskHistoryQuery,
  ): Promise<SerializedBackgroundTaskHistory> {
    if (typeof this.bridge.getBackgroundTaskHistory !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: BackgroundService.GetBackgroundTaskHistory'));
    }
    return this.bridge.getBackgroundTaskHistory(req);
  }

  /** 删除指定已结束后台任务的历史持久化记录与本地日志。 */
  deleteBackgroundTaskHistory(
    taskId: string,
  ): Promise<DeleteBackgroundTaskHistoryResponse__Output> {
    if (typeof this.bridge.deleteBackgroundTaskHistory !== 'function') {
      return Promise.reject(
        new Error('UNIMPLEMENTED: BackgroundService.DeleteBackgroundTaskHistory'),
      );
    }
    return this.bridge.deleteBackgroundTaskHistory(taskId);
  }

  /** 订阅指定后台任务或 PTY 终端的输出字节流。 */
  watchBackground(taskId: string, afterOffset?: string | number): Promise<{ watching: boolean }> {
    return this.bridge.watchBackground(taskId, afterOffset);
  }

  /** 取消订阅指定后台任务的输出流。 */
  unwatchBackground(taskId: string): Promise<void> {
    return this.bridge.unwatchBackground(taskId);
  }

  /** 向交互式 PTY 终端写入标准输入文本或二进制字节流。 */
  writePtyInput(
    taskId: string,
    data: string | Uint8Array,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.writePtyInput(taskId, data);
  }

  /** 调整指定 PTY 终端的列数与行数。 */
  resizePty(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.resizePty(taskId, cols, rows);
  }

  /** 声明当前客户端接管目标 PTY 视口所有权并同步尺寸。 */
  claimViewport(
    taskId: string,
    cols: number,
    rows: number,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.claimViewport(taskId, cols, rows);
  }

  /** 终止指定的后台任务或 PTY 终端进程。 */
  killBackgroundTask(
    taskId: string,
    force?: boolean,
  ): Promise<ControlBackgroundResponse__Output> {
    return this.bridge.killBackgroundTask(taskId, force);
  }

  /** 在指定会话或工作区目录中启动单命令 PTY 快捷终端（`design/0104`）。 */
  runQuickShell(req: RunQuickShellInput): Promise<RunQuickShellResponse__Output> {
    if (typeof this.bridge.runQuickShell !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: BackgroundService.RunQuickShell'));
    }
    return this.bridge.runQuickShell(req);
  }

  /** 分页或按关键字检索快捷终端清洗后的完整输出文本（`design/0104`）。 */
  getQuickShellTranscript(
    req: GetQuickShellTranscriptInput,
  ): Promise<GetQuickShellTranscriptResponse__Output> {
    if (typeof this.bridge.getQuickShellTranscript !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: BackgroundService.GetQuickShellTranscript'));
    }
    return this.bridge.getQuickShellTranscript(req);
  }

  /** 检索工作区文件或目录以补全 `@` 引用候选。 */
  completeMention(
    workspaceRoot: string,
    query: string,
    limit?: number,
  ): Promise<MentionCandidate__Output[]> {
    return this.bridge.completeMention(workspaceRoot, query, limit);
  }

  /** 查询指定工作区目录的 Git 分支、差异文件与变更状态。 */
  getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output> {
    return this.bridge.getGitStatus(workspaceRoot);
  }

  /** 列出指定工作区关联的 Git Worktree 列表。 */
  listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]> {
    return this.bridge.listWorktrees(workspaceRoot);
  }

  /** 列出指定工作区、会话或虚拟项目可用 Agent 技能清单。 */
  async listSkills(workspaceRootOrInput: string | ListSkillsInput): Promise<SkillInfo__Output[]> {
    const list = await this.bridge.listSkills(workspaceRootOrInput);
    return normalizeSkillList(list);
  }

  /** 列出指定会话上下文内可用的斜杠命令清单。 */
  listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]> {
    return this.bridge.listCommands(sessionId);
  }

  /** 为工作区创建隔离 Git Worktree。 */
  createWorktree(req: CreateWorktreeInput): Promise<WorktreeInfo__Output> {
    if (typeof this.bridge.createWorktree !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.CreateWorktree'));
    }
    return this.bridge.createWorktree(req);
  }

  /** 移除工作区关联的非主 Git Worktree。 */
  removeWorktree(req: RemoveWorktreeInput): Promise<boolean> {
    if (typeof this.bridge.removeWorktree !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.RemoveWorktree'));
    }
    return this.bridge.removeWorktree(req);
  }

  /** 拉取指定文件的 Unified Diff。 */
  getFileDiff(req: GetFileDiffInput): Promise<GetFileDiffResponse__Output> {
    if (typeof this.bridge.getFileDiff !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.GetFileDiff'));
    }
    return this.bridge.getFileDiff(req);
  }

  /** 拉取指定文件双侧（或未合并冲突三阶段）完整 UTF-8 原文与元信息（`design/0103`）。 */
  async getFileDiffContents(
    req: GetFileDiffContentsInput,
  ): Promise<GetFileDiffContentsResponse__Output> {
    if (typeof this.bridge.getFileDiffContents !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.GetFileDiffContents'));
    }
    const res = await this.bridge.getFileDiffContents(req);
    return normalizeGetFileDiffContentsResponse(res);
  }

  /** 分页查询指定工作区 Git 只读提交历史与可选引用候选（`design/0070`）。 */
  async listGitCommits(req: ListGitCommitsInput): Promise<ListGitCommitsResponse__Output> {
    if (typeof this.bridge.listGitCommits !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ListGitCommits'));
    }
    const res = await this.bridge.listGitCommits(req);
    return normalizeListGitCommitsResponse(res);
  }

  /** 查询指定提交的完整元信息与变更文件清单（`design/0070`）。 */
  async getGitCommitDetail(
    req: GetGitCommitDetailInput,
  ): Promise<GetGitCommitDetailResponse__Output> {
    if (typeof this.bridge.getGitCommitDetail !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.GetGitCommitDetail'));
    }
    const res = await this.bridge.getGitCommitDetail(req);
    return normalizeGetGitCommitDetailResponse(res);
  }

  /** 拉取指定提交内单个文件的 Unified Diff（`design/0070`）。 */
  async getGitCommitFileDiff(
    req: GetGitCommitFileDiffInput,
  ): Promise<GetFileDiffResponse__Output> {
    if (typeof this.bridge.getGitCommitFileDiff !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.GetGitCommitFileDiff'));
    }
    const res = await this.bridge.getGitCommitFileDiff(req);
    return normalizeGetFileDiffResponse(res);
  }

  /** 暂存或取消暂存指定工作区文件。 */
  stageWorkspaceFiles(req: StageWorkspaceFilesInput): Promise<StageWorkspaceFilesResponse__Output> {
    if (typeof this.bridge.stageWorkspaceFiles !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.StageWorkspaceFiles'));
    }
    return this.bridge.stageWorkspaceFiles(req);
  }

  /** 丢弃/回滚指定工作区文件修改。 */
  discardWorkspaceFiles(
    req: DiscardWorkspaceFilesInput,
  ): Promise<DiscardWorkspaceFilesResponse__Output> {
    if (typeof this.bridge.discardWorkspaceFiles !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.DiscardWorkspaceFiles'));
    }
    return this.bridge.discardWorkspaceFiles(req);
  }

  /** 提交已暂存的工作区变更。 */
  commitWorkspaceChanges(
    req: CommitWorkspaceChangesInput,
  ): Promise<CommitWorkspaceChangesResponse__Output> {
    if (typeof this.bridge.commitWorkspaceChanges !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.CommitWorkspaceChanges'));
    }
    return this.bridge.commitWorkspaceChanges(req);
  }

  /** 基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，`design/0067`）。 */
  suggestCommitMessage(
    req: SuggestCommitMessageInput,
  ): Promise<SuggestCommitMessageResponse__Output> {
    if (typeof this.bridge.suggestCommitMessage !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.SuggestCommitMessage'));
    }
    return this.bridge.suggestCommitMessage(req);
  }

  /** 按层读取工作区目录条目。 */
  listDirectory(req: ListDirectoryInput): Promise<ListDirectoryResponse__Output> {
    if (typeof this.bridge.listDirectory !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ListDirectory'));
    }
    return this.bridge.listDirectory(req);
  }

  /** 安全读取工作区文件正文或白名单图片内容。 */
  readWorkspaceFile(req: ReadWorkspaceFileInput): Promise<ReadWorkspaceFileResult> {
    if (typeof this.bridge.readWorkspaceFile !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ReadWorkspaceFile'));
    }
    return this.bridge.readWorkspaceFile(req);
  }

  /** 在工作区边界内将 UTF-8 文本写回常规文件（支持乐观锁冲突检测、缺失创建与强制覆盖，并归一化响应字段）。 */
  async writeWorkspaceFile(req: WriteWorkspaceFileInput): Promise<WriteWorkspaceFileResult> {
    if (typeof this.bridge.writeWorkspaceFile !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.WriteWorkspaceFile'));
    }
    const res = await this.bridge.writeWorkspaceFile({
      workspaceRoot: req.workspaceRoot,
      relativePath: req.relativePath,
      textContent: req.textContent,
      ...(req.expectedSha256 !== undefined ? { expectedSha256: req.expectedSha256 } : {}),
      ...(req.createIfMissing !== undefined ? { createIfMissing: Boolean(req.createIfMissing) } : {}),
      ...(req.forceOverwrite !== undefined ? { forceOverwrite: Boolean(req.forceOverwrite) } : {}),
    });
    return {
      totalBytes: Number(res?.totalBytes ?? 0) || 0,
      sha256: res?.sha256 ?? '',
      modTimeUnixMs: Number(res?.modTimeUnixMs ?? 0) || 0,
      conflict: Boolean(res?.conflict),
      latestTextContent: res?.latestTextContent ?? '',
      latestSha256: res?.latestSha256 ?? '',
    };
  }

  /** 在受控只读预览语义下读取工作区之外的常规外部文件。 */
  readExternalFile(req: ReadExternalFileInput): Promise<ReadExternalFileResult> {
    if (typeof this.bridge.readExternalFile !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ReadExternalFile'));
    }
    return this.bridge.readExternalFile(req);
  }

  /** 注册工作区已展开目录的 `fsnotify` 变更监听。 */
  watchWorkspaceDirs(req: WatchWorkspaceDirsInput): Promise<WatchWorkspaceDirsResponse__Output> {
    if (typeof this.bridge.watchWorkspaceDirs !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.WatchWorkspaceDirs'));
    }
    return this.bridge.watchWorkspaceDirs(req);
  }

  /** 更新指定会话动态技能开关并返回最新生效快照。 */
  async updateSessionSkills(req: UpdateSessionSkillsInput): Promise<UpdateSessionSkillsResult> {
    if (typeof this.bridge.updateSessionSkills !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.UpdateSessionSkills'));
    }
    const res = await this.bridge.updateSessionSkills(req);
    return {
      activeSkills: normalizeSkillList(res?.activeSkills),
    };
  }

  /** 通过 Electron Preload `webUtils.getPathForFile` 解析本地 `File` 对应的真实磁盘路径。 */
  getPathForFile(file: unknown): string {
    if (typeof this.bridge.getPathForFile === 'function') {
      return this.bridge.getPathForFile(file) || '';
    }
    return '';
  }

  /** 只读预览指定已发现技能的 `SKILL.md` 正文与参考资料清单。 */
  readSkillContent(req: ReadSkillContentInput): Promise<ReadSkillContentResponse__Output> {
    if (typeof this.bridge.readSkillContent !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ReadSkillContent'));
    }
    return this.bridge.readSkillContent(req);
  }

  /** 只读扫描本机与工作区未托管的 `SKILL.md` 技能候选列表。 */
  async scanLocalSkills(req?: ScanLocalSkillsInput): Promise<ScanLocalSkillsResult> {
    if (typeof this.bridge.scanLocalSkills !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ScanLocalSkills'));
    }
    const res = await this.bridge.scanLocalSkills(req);
    return normalizeScanLocalSkillsResponse(res);
  }

  /** 从 Git 仓库或本地目录安全导入托管技能。 */
  async importSkill(req: ImportSkillInput): Promise<ImportSkillResult> {
    if (typeof this.bridge.importSkill !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ImportSkill'));
    }
    const res = await this.bridge.importSkill(req);
    return normalizeImportSkillResponse(res);
  }

  /** 获取严格脱敏后的守护进程全局配置摘要。 */
  getConfigSummary(): Promise<GetConfigSummaryResponse__Output> {
    return this.bridge.getConfigSummary();
  }

  /** 更新全局默认模型、思考深度与 Bamboo 平台内置高阶能力配置。 */
  updateSettings(req: UpdateSettingsInput): Promise<GetConfigSummaryResponse__Output> {
    if (typeof this.bridge.updateSettings !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpdateSettings'));
    }
    return this.bridge.updateSettings(req);
  }

  /** 新增或更新模型服务商端点与模型列表配置。 */
  upsertModelProvider(req: UpsertModelProviderInput): Promise<ModelProviderSummary__Output> {
    if (typeof this.bridge.upsertModelProvider !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpsertModelProvider'));
    }
    return this.bridge.upsertModelProvider(req);
  }

  /** 删除指定模型服务商及其关联凭据。 */
  deleteModelProvider(req: DeleteModelProviderInput): Promise<DeleteModelProviderResponse__Output> {
    if (typeof this.bridge.deleteModelProvider !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DeleteModelProvider'));
    }
    return this.bridge.deleteModelProvider(req);
  }

  /** Write-Only 单向写入服务商凭据（API Key 或环境变量引用）。 */
  setProviderAuth(req: SetProviderAuthInput): Promise<SetProviderAuthResponse__Output> {
    if (typeof this.bridge.setProviderAuth !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.SetProviderAuth'));
    }
    return this.bridge.setProviderAuth(req);
  }

  /** 清除指定服务商已保存凭据。 */
  deleteProviderAuth(req: DeleteProviderAuthInput): Promise<DeleteProviderAuthResponse__Output> {
    if (typeof this.bridge.deleteProviderAuth !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DeleteProviderAuth'));
    }
    return this.bridge.deleteProviderAuth(req);
  }

  /** 协议感知连通测速（支持已保存服务商或草稿内存试测）。 */
  testProviderConnection(
    req: TestProviderConnectionInput,
  ): Promise<TestProviderConnectionResponse__Output> {
    if (typeof this.bridge.testProviderConnection !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.TestProviderConnection'));
    }
    return this.bridge.testProviderConnection(req);
  }

  /** 对已配置高阶能力模型执行最小真实 Complete 试测（`design/0067`）。 */
  testCapabilityModel(
    req?: TestCapabilityModelInput,
  ): Promise<TestCapabilityModelResponse__Output> {
    if (typeof this.bridge.testCapabilityModel !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.TestCapabilityModel'));
    }
    return this.bridge.testCapabilityModel(req);
  }

  /** 读取平台内置高阶能力实时状态与最近 20 条脱敏调用记录（`design/0067`）。 */
  getPlatformAICapabilityStatus(): Promise<GetPlatformAICapabilityStatusResponse__Output> {
    if (typeof this.bridge.getPlatformAICapabilityStatus !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.GetPlatformAICapabilityStatus'));
    }
    return this.bridge.getPlatformAICapabilityStatus();
  }

  /** 在线拉取服务商可用模型列表并自动富化元信息。 */
  fetchProviderModels(
    req: FetchProviderModelsInput,
  ): Promise<FetchProviderModelsResponse__Output> {
    if (typeof this.bridge.fetchProviderModels !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.FetchProviderModels'));
    }
    return this.bridge.fetchProviderModels(req);
  }

  /** 获取内置预置服务商模板清单；旧版 Preload 缺省时降级返回内置默认列表。 */
  listProviderPresets(): Promise<ProviderPreset__Output[]> {
    if (typeof this.bridge.listProviderPresets !== 'function') {
      return Promise.resolve([...DEFAULT_PROVIDER_PRESETS]);
    }
    return this.bridge.listProviderPresets();
  }

  /** 批量解析模型上下文窗、模态与推理能力元信息；旧版 Preload 缺少该方法时安全降级为空响应。 */
  resolveModelMetadata(req: ResolveModelMetadataInput): Promise<ResolveModelMetadataResponse__Output> {
    if (typeof this.bridge.resolveModelMetadata !== 'function') {
      return Promise.resolve(createUnimplementedResolveModelMetadataResponse());
    }
    return this.bridge.resolveModelMetadata(req);
  }

  /** 更新指定执行引擎（Harness）的非敏感配置项（含隔离模式切换）。 */
  updateHarnessConfig(req: UpdateHarnessConfigInput): Promise<HarnessConfigSummary__Output> {
    if (typeof this.bridge.updateHarnessConfig !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpdateHarnessConfig'));
    }
    return this.bridge.updateHarnessConfig(req);
  }

  /** 列举指定外部引擎全部多账号列表（`design/0068`）。 */
  listHarnessAccounts(
    req: import('@shared/types/index').ListHarnessAccountsInput,
  ): Promise<import('@shared/types/index').ListHarnessAccountsResponse__Output> {
    if (typeof this.bridge.listHarnessAccounts !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.ListHarnessAccounts'));
    }
    return this.bridge.listHarnessAccounts(req);
  }

  /** 新建外部引擎独立受管账号（`design/0068`）。 */
  createHarnessAccount(
    req: import('@shared/types/index').CreateHarnessAccountInput,
  ): Promise<import('@shared/types/index').CreateHarnessAccountResponse__Output> {
    if (typeof this.bridge.createHarnessAccount !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.CreateHarnessAccount'));
    }
    return this.bridge.createHarnessAccount(req);
  }

  /** 增量更新外部引擎账号配置（`design/0068`）。 */
  updateHarnessAccount(
    req: import('@shared/types/index').UpdateHarnessAccountInput,
  ): Promise<import('@shared/types/index').UpdateHarnessAccountResponse__Output> {
    if (typeof this.bridge.updateHarnessAccount !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpdateHarnessAccount'));
    }
    return this.bridge.updateHarnessAccount(req);
  }

  /** 删除外部引擎受管账号（`design/0068`）。 */
  deleteHarnessAccount(
    req: import('@shared/types/index').DeleteHarnessAccountInput,
  ): Promise<import('@shared/types/index').DeleteHarnessAccountResponse__Output> {
    if (typeof this.bridge.deleteHarnessAccount !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DeleteHarnessAccount'));
    }
    return this.bridge.deleteHarnessAccount(req);
  }

  /** 切换外部引擎默认建会账号（`design/0068`）。 */
  setDefaultHarnessAccount(
    req: import('@shared/types/index').SetDefaultHarnessAccountInput,
  ): Promise<import('@shared/types/index').SetDefaultHarnessAccountResponse__Output> {
    if (typeof this.bridge.setDefaultHarnessAccount !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.SetDefaultHarnessAccount'));
    }
    return this.bridge.setDefaultHarnessAccount(req);
  }

  /** 读取指定外部引擎与账号的原生第三方模型配置（BUG 0160）。 */
  getHarnessThirdPartyModels(
    req: import('@shared/types/index').GetHarnessThirdPartyModelsInput,
  ): Promise<import('@shared/types/index').GetHarnessThirdPartyModelsResponse__Output> {
    if (typeof this.bridge.getHarnessThirdPartyModels !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.GetHarnessThirdPartyModels'));
    }
    return this.bridge.getHarnessThirdPartyModels(req);
  }

  /** 双向同步写回外部引擎原生第三方模型配置（BUG 0160）。 */
  saveHarnessThirdPartyModels(
    req: import('@shared/types/index').SaveHarnessThirdPartyModelsInput,
  ): Promise<import('@shared/types/index').SaveHarnessThirdPartyModelsResponse__Output> {
    if (typeof this.bridge.saveHarnessThirdPartyModels !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.SaveHarnessThirdPartyModels'));
    }
    return this.bridge.saveHarnessThirdPartyModels(req);
  }

  /** 在本地标准模型目录缓存中检索与计算推荐映射候选（`design/0069`）。 */
  searchModelCatalog(
    req: import('@shared/types/index').SearchModelCatalogInput,
  ): Promise<import('@shared/types/index').SearchModelCatalogResponse__Output> {
    if (typeof this.bridge.searchModelCatalog !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.SearchModelCatalog'));
    }
    return this.bridge.searchModelCatalog(req);
  }

  /** 聚合返回各引擎未识别上下文模型与已登记映射台账（`design/0069`）。 */
  listModelRegistryOverview(): Promise<
    import('@shared/types/index').ListModelRegistryOverviewResponse__Output
  > {
    if (typeof this.bridge.listModelRegistryOverview !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.ListModelRegistryOverview'));
    }
    return this.bridge.listModelRegistryOverview();
  }

  /** 新增或更新模型上下文/标准目录映射绑定（`design/0069`）。 */
  upsertModelCatalogBinding(
    req: import('@shared/types/index').UpsertModelCatalogBindingInput,
  ): Promise<import('@shared/types/index').UpsertModelCatalogBindingResponse__Output> {
    if (typeof this.bridge.upsertModelCatalogBinding !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpsertModelCatalogBinding'));
    }
    return this.bridge.upsertModelCatalogBinding(req);
  }

  /** 移除指定模型上下文/标准目录映射绑定（`design/0069`）。 */
  deleteModelCatalogBinding(
    req: import('@shared/types/index').DeleteModelCatalogBindingInput,
  ): Promise<import('@shared/types/index').DeleteModelCatalogBindingResponse__Output> {
    if (typeof this.bridge.deleteModelCatalogBinding !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DeleteModelCatalogBinding'));
    }
    return this.bridge.deleteModelCatalogBinding(req);
  }

  /** 新增或更新自定义外部编码助手（脱敏仅回传 envKeys）。 */
  upsertCustomAcpProvider(
    req: UpsertCustomAcpProviderInput,
  ): Promise<CustomAcpProviderSummary__Output> {
    if (typeof this.bridge.upsertCustomAcpProvider !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpsertCustomAcpProvider'));
    }
    return this.bridge.upsertCustomAcpProvider(req);
  }

  /** 删除指定自定义外部编码助手。 */
  deleteCustomAcpProvider(
    req: DeleteCustomAcpProviderInput,
  ): Promise<DeleteCustomAcpProviderResponse__Output> {
    if (typeof this.bridge.deleteCustomAcpProvider !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DeleteCustomAcpProvider'));
    }
    return this.bridge.deleteCustomAcpProvider(req);
  }

  /** 列举当前节点全部 MCP 服务器实时连通态与工具摘要。 */
  listMcpServers(): Promise<McpServerSummaryDto[]> {
    if (typeof this.bridge.listMcpServers !== 'function') {
      return Promise.resolve([]);
    }
    return this.bridge.listMcpServers();
  }

  /** 新增或局部更新自定义 MCP 服务器配置。 */
  upsertMcpServer(req: UpsertMcpServerInput): Promise<McpServerSummaryDto> {
    if (typeof this.bridge.upsertMcpServer !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.UpsertMcpServer'));
    }
    return this.bridge.upsertMcpServer(req);
  }

  /** 删除自定义 MCP 服务器配置。 */
  deleteMcpServer(req: DeleteMcpServerInput): Promise<DeleteMcpServerResult> {
    if (typeof this.bridge.deleteMcpServer !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DeleteMcpServer'));
    }
    return this.bridge.deleteMcpServer(req);
  }

  /** 启停自定义 MCP 服务器。 */
  setMcpServerEnabled(req: SetMcpServerEnabledInput): Promise<McpServerSummaryDto> {
    if (typeof this.bridge.setMcpServerEnabled !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.SetMcpServerEnabled'));
    }
    return this.bridge.setMcpServerEnabled(req);
  }

  /** 触发指定 MCP 服务器强制重连与工具重载。 */
  reconnectMcpServer(name: string): Promise<McpServerSummaryDto> {
    if (typeof this.bridge.reconnectMcpServer !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.ReconnectMcpServer'));
    }
    return this.bridge.reconnectMcpServer(name);
  }

  /** 探测当前节点宿主机操作系统代理快照（`design/0089`）。 */
  detectSystemProxy(req?: DetectSystemProxyInput): Promise<DetectSystemProxyResponseDto> {
    if (typeof this.bridge.detectSystemProxy !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.DetectSystemProxy'));
    }
    return this.bridge.detectSystemProxy(req);
  }

  /** 通过当前节点网络栈验证代理或草稿连通性（`design/0089`）。 */
  testNetworkProxy(req?: TestNetworkProxyInput): Promise<TestNetworkProxyResponseDto> {
    if (typeof this.bridge.testNetworkProxy !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: ConfigService.TestNetworkProxy'));
    }
    return this.bridge.testNetworkProxy(req);
  }

  /** 获取守护进程节点身份与证书/Noise 公钥指纹。 */
  getIdentity(): Promise<GetIdentityResponse__Output> {
    return this.bridge.getIdentity();
  }

  /** 获取守护进程运行诊断与指令加载状态。 */
  getDiagnostics(): Promise<GetDiagnosticsResponse__Output> {
    return this.bridge.getDiagnostics();
  }

  /**
   * 解析目标 URL 的结构化预览卡片；旧版 Preload 缺少该方法时降级返回 `unimplemented: true`。
   */
  previewLink(req: PreviewLinkInput): Promise<PreviewLinkResult> {
    if (typeof this.bridge.previewLink !== 'function') {
      return Promise.resolve({
        ok: false,
        source: 'unspecified',
        card: null,
        unimplemented: true,
        failureReason: 'UNIMPLEMENTED',
      });
    }
    return this.bridge.previewLink(req);
  }

  /**
   * 列出当前工作区发现的插件列表；旧版 Preload 缺少该方法时降级返回空列表与 `unimplemented: true`。
   */
  listPlugins(req?: ListPluginsInput): Promise<ListPluginsResult> {
    if (typeof this.bridge.listPlugins !== 'function') {
      return Promise.resolve({ plugins: [], pluginsEnabled: false, unimplemented: true });
    }
    return this.bridge.listPlugins(req);
  }

  /**
   * 批量评估需守护进程参与的插件激活态规则与可选动态检查（支持 `req.nodeId` 定向路由，`design/0102`）；
   * 旧版 Preload 缺少该方法时降级返回 `{ results: [], unimplemented: true }`。
   */
  evaluatePluginActivations(
    req: EvaluatePluginActivationsInput,
  ): Promise<EvaluatePluginActivationsResult> {
    const targetNode = req.nodeId?.trim();
    if (targetNode && typeof this.bridge.forNode === 'function') {
      const { nodeId: _ignored, ...rest } = req;
      const scoped = this.forNode(targetNode);
      if (typeof scoped.evaluatePluginActivations === 'function') {
        return scoped.evaluatePluginActivations(rest);
      }
    }
    if (typeof this.bridge.evaluatePluginActivations !== 'function') {
      return Promise.resolve({ results: [], unimplemented: true });
    }
    return this.bridge.evaluatePluginActivations(req);
  }

  /**
   * 更新插件的信任、启用开关与权限授权；桥接方法缺失时拒绝 Promise。
   */
  setPluginTrust(req: SetPluginTrustInput): Promise<PluginInfoDto> {
    if (typeof this.bridge.setPluginTrust !== 'function') {
      return Promise.reject(new Error('PluginService.SetPluginTrust is unavailable'));
    }
    return this.bridge.setPluginTrust(req);
  }

  /**
   * 读取受信任插件沙盒内的静态资源；桥接方法缺失时拒绝 Promise。
   */
  readPluginAsset(req: ReadPluginAssetInput): Promise<ReadPluginAssetResult> {
    if (typeof this.bridge.readPluginAsset !== 'function') {
      return Promise.reject(new Error('PluginService.ReadPluginAsset is unavailable'));
    }
    return this.bridge.readPluginAsset(req);
  }

  /**
   * 安全只读预览已安装完整插件包内的文档文件；桥接方法缺失时拒绝 Promise。
   */
  readPluginBundleFile(req: ReadPluginBundleFileInput): Promise<ReadPluginBundleFileResult> {
    if (typeof this.bridge.readPluginBundleFile !== 'function') {
      return Promise.reject(new Error('PluginService.ReadPluginBundleFile is unavailable'));
    }
    return this.bridge.readPluginBundleFile(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  /**
   * 为插件静态界面注册按 `(daemonId, pluginId)` 隔离的 `verdor-plugin://<originHash>/` 访问路径；
   * 若运行在旧版 Preload 下缺省该方法，则在本地兜底计算规范 `originHash` URL。
   */
  buildPluginAssetUrl(req: BuildPluginAssetUrlInput): Promise<BuildPluginAssetUrlResult> {
    if (typeof this.bridge.buildPluginAssetUrl === 'function') {
      return this.bridge.buildPluginAssetUrl(req);
    }
    const daemonId = (req.daemonId ?? '').trim() || (req.nodeId ?? '').trim() || 'local';
    const pluginId = (req.pluginId ?? '').trim().toLowerCase();
    const originHash = computePluginOriginHash(daemonId, pluginId);
    const cleanEntry =
      (req.entry ?? '')
        .trim()
        .replace(/^(?:\.\/)+/, '')
        .replace(/^\/+/, '') || 'index.html';
    const encodedEntry = cleanEntry
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const query = new URLSearchParams();
    query.set('pluginId', pluginId);
    if (req.workspaceRoot?.trim()) {
      query.set('workspaceRoot', req.workspaceRoot.trim());
    }
    const expectedOrigin = `verdor-plugin://${originHash}`;
    return Promise.resolve({
      url: `${expectedOrigin}/${encodedEntry || 'index.html'}?${query.toString()}`,
      expectedOrigin,
      originHash,
    });
  }

  /**
   * 拉取插件声明式 SDUI 视图文档或增量补丁；桥接方法缺失时拒绝 Promise。
   */
  getPluginView(req: GetPluginViewInput): Promise<GetPluginViewResult> {
    if (typeof this.bridge.getPluginView !== 'function') {
      return Promise.reject(new Error('PluginService.GetPluginView is unavailable'));
    }
    return this.bridge.getPluginView(req);
  }

  /**
   * 按需拉取插件大载荷切片数据并支持 `knownEtag` 304 零重传协商；旧版 Preload 缺少该方法时优雅降级。
   */
  queryPluginData(req: QueryPluginDataInput): Promise<QueryPluginDataResult> {
    const targetNode = req.nodeId?.trim();
    if (targetNode && typeof this.bridge.forNode === 'function') {
      const { nodeId: _ignored, ...rest } = req;
      const scoped = this.forNode(targetNode);
      if (typeof scoped.queryPluginData === 'function') {
        return scoped.queryPluginData(rest);
      }
    }
    if (typeof this.bridge.queryPluginData !== 'function') {
      return Promise.resolve({
        notModified: false,
        etag: '',
        payloadJson: '',
        staleAfterMs: 0,
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      });
    }
    return this.bridge.queryPluginData(req);
  }

  /**
   * 触发插件 SDUI 视图交互动作；桥接方法缺失时拒绝 Promise。
   */
  invokePluginAction(req: InvokePluginActionInput): Promise<InvokePluginActionResult> {
    if (typeof this.bridge.invokePluginAction !== 'function') {
      return Promise.reject(new Error('PluginService.InvokePluginAction is unavailable'));
    }
    return this.bridge.invokePluginAction(req);
  }

  /**
   * 聚合看板插件状态条目（兼容历史字符串与含 `sessionId` 的对象入参）；旧版 Preload 缺少该方法时降级返回空数组。
   */
  listPluginBoardStatus(
    reqOrWorkspaceRoot?: ListPluginBoardStatusInput,
  ): Promise<PluginBoardStatusItemDto[]> {
    if (
      reqOrWorkspaceRoot &&
      typeof reqOrWorkspaceRoot === 'object' &&
      reqOrWorkspaceRoot.nodeId?.trim() &&
      typeof this.bridge.forNode === 'function'
    ) {
      const { nodeId, ...rest } = reqOrWorkspaceRoot;
      const scoped = this.forNode(nodeId.trim());
      if (typeof scoped.listPluginBoardStatus === 'function') {
        return scoped.listPluginBoardStatus(rest);
      }
    }
    if (typeof this.bridge.listPluginBoardStatus !== 'function') {
      return Promise.resolve([]);
    }
    return this.bridge.listPluginBoardStatus(reqOrWorkspaceRoot);
  }

  /**
   * 将插件实体登记或置顶至会话实况看板「状态」分组；旧版 Preload 缺少该方法时降级返回 `UNSUPPORTED`。
   */
  trackPluginBoardStatus(
    req: TrackPluginBoardStatusInput,
  ): Promise<TrackPluginBoardStatusResult> {
    const targetNode = req.nodeId?.trim();
    if (targetNode && typeof this.bridge.forNode === 'function') {
      const { nodeId: _ignored, ...rest } = req;
      const scoped = this.forNode(targetNode);
      if (typeof scoped.trackPluginBoardStatus === 'function') {
        return scoped.trackPluginBoardStatus(rest);
      }
    }
    if (typeof this.bridge.trackPluginBoardStatus !== 'function') {
      return Promise.resolve({
        ok: false,
        item: null,
        items: [],
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      });
    }
    return this.bridge.trackPluginBoardStatus(req);
  }

  /**
   * 从会话实况看板「状态」分组取消登记指定条目；旧版 Preload 缺少该方法时降级返回 `UNSUPPORTED`。
   */
  untrackPluginBoardStatus(
    req: UntrackPluginBoardStatusInput,
  ): Promise<UntrackPluginBoardStatusResult> {
    const targetNode = req.nodeId?.trim();
    if (targetNode && typeof this.bridge.forNode === 'function') {
      const { nodeId: _ignored, ...rest } = req;
      const scoped = this.forNode(targetNode);
      if (typeof scoped.untrackPluginBoardStatus === 'function') {
        return scoped.untrackPluginBoardStatus(rest);
      }
    }
    if (typeof this.bridge.untrackPluginBoardStatus !== 'function') {
      return Promise.resolve({
        ok: false,
        items: [],
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      });
    }
    return this.bridge.untrackPluginBoardStatus(req);
  }

  scanLocalExternalPlugins(
    req?: ScanLocalExternalPluginsInput,
  ): Promise<ScanLocalExternalPluginsResult> {
    if (typeof this.bridge.scanLocalExternalPlugins !== 'function') {
      return Promise.resolve({ candidates: [], warnings: [] });
    }
    return this.bridge.scanLocalExternalPlugins(req);
  }

  inspectExternalPlugin(req: InspectExternalPluginInput): Promise<ExternalPluginInspectionDto> {
    if (typeof this.bridge.inspectExternalPlugin !== 'function') {
      return Promise.reject(new Error('PluginService.InspectExternalPlugin is unavailable'));
    }
    return this.bridge.inspectExternalPlugin(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  installExternalPlugin(req: InstallExternalPluginInput): Promise<InstallExternalPluginResult> {
    if (typeof this.bridge.installExternalPlugin !== 'function') {
      return Promise.reject(new Error('PluginService.InstallExternalPlugin is unavailable'));
    }
    return this.bridge.installExternalPlugin(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  updateImportedPlugin(req: UpdateImportedPluginInput): Promise<UpdateImportedPluginResult> {
    if (typeof this.bridge.updateImportedPlugin !== 'function') {
      return Promise.reject(new Error('PluginService.UpdateImportedPlugin is unavailable'));
    }
    return this.bridge.updateImportedPlugin(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  uninstallPlugin(req: UninstallPluginInput): Promise<UninstallPluginResult> {
    if (typeof this.bridge.uninstallPlugin !== 'function') {
      return Promise.reject(new Error('PluginService.UninstallPlugin is unavailable'));
    }
    return this.bridge.uninstallPlugin(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  browserImportCookies(
    cookies: readonly DaemonBrowserCookieEntry[],
    source?: string,
  ): Promise<DaemonBrowserImportCookiesResult> {
    if (typeof this.bridge.browserImportCookies !== 'function') {
      return Promise.reject(new Error('PluginService.BrowserImportCookies is unavailable'));
    }
    return this.bridge.browserImportCookies(cookies, source);
  }

  listMarketSources(req?: ListMarketSourcesInput): Promise<ListMarketSourcesResult> {
    if (typeof this.bridge.listMarketSources !== 'function') {
      return Promise.resolve({ sources: [], unimplemented: true });
    }
    return this.bridge.listMarketSources(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  upsertMarketSource(req: UpsertMarketSourceInput): Promise<MarketSourceInfoDto> {
    if (typeof this.bridge.upsertMarketSource !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.UpsertMarketSource'));
    }
    return this.bridge.upsertMarketSource(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  removeMarketSource(req: RemoveMarketSourceInput): Promise<RemoveMarketSourceResult> {
    if (typeof this.bridge.removeMarketSource !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.RemoveMarketSource'));
    }
    return this.bridge.removeMarketSource(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  searchMarket(req?: SearchMarketInput): Promise<SearchMarketResult> {
    if (typeof this.bridge.searchMarket !== 'function') {
      return Promise.resolve({
        items: [],
        nextCursor: '',
        totalEstimate: 0,
        warnings: [],
        unimplemented: true,
      });
    }
    return this.bridge.searchMarket(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  getMarketItem(req: GetMarketItemInput): Promise<MarketListingDetailDto> {
    if (typeof this.bridge.getMarketItem !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.GetMarketItem'));
    }
    return this.bridge.getMarketItem(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  inspectMarketItem(req: InspectMarketItemInput): Promise<MarketInspectionDto> {
    if (typeof this.bridge.inspectMarketItem !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.InspectMarketItem'));
    }
    return this.bridge.inspectMarketItem(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  installMarketItem(req: InstallMarketItemInput): Promise<InstallMarketItemResult> {
    if (typeof this.bridge.installMarketItem !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.InstallMarketItem'));
    }
    return this.bridge.installMarketItem(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  checkMarketUpdates(req?: CheckMarketUpdatesInput): Promise<CheckMarketUpdatesResult> {
    if (typeof this.bridge.checkMarketUpdates !== 'function') {
      return Promise.resolve({ updates: [], warnings: [], unimplemented: true });
    }
    return this.bridge.checkMarketUpdates(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  listPendingPluginApprovals(
    req?: ListPendingPluginApprovalsInput,
  ): Promise<ListPendingPluginApprovalsResult> {
    if (typeof this.bridge.listPendingPluginApprovals !== 'function') {
      return Promise.resolve({ approvals: [], unimplemented: true });
    }
    return this.bridge.listPendingPluginApprovals(req);
  }

  resolvePluginApproval(req: ResolvePluginApprovalInput): Promise<ResolvePluginApprovalResult> {
    if (typeof this.bridge.resolvePluginApproval !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.ResolvePluginApproval'));
    }
    return this.bridge.resolvePluginApproval(req);
  }

  listPluginSlashCommands(
    req?: ListPluginSlashCommandsInput,
  ): Promise<ListPluginSlashCommandsResult> {
    if (typeof this.bridge.listPluginSlashCommands !== 'function') {
      return Promise.resolve({ commands: [], unimplemented: true });
    }
    return this.bridge.listPluginSlashCommands(req);
  }

  invokePluginSlashCommand(
    req: InvokePluginSlashCommandInput,
  ): Promise<InvokePluginSlashCommandResult> {
    if (typeof this.bridge.invokePluginSlashCommand !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.InvokePluginSlashCommand'));
    }
    return this.bridge.invokePluginSlashCommand(req);
  }

  completePluginMention(req: CompletePluginMentionInput): Promise<CompletePluginMentionResult> {
    if (typeof this.bridge.completePluginMention !== 'function') {
      return Promise.resolve({ candidates: [], unimplemented: true });
    }
    return this.bridge.completePluginMention(req);
  }

  resolvePluginMention(req: ResolvePluginMentionInput): Promise<ResolvePluginMentionResult> {
    if (typeof this.bridge.resolvePluginMention !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.ResolvePluginMention'));
    }
    return this.bridge.resolvePluginMention(req);
  }

  suggestPluginCommitMessage(
    req: SuggestPluginCommitMessageInput,
  ): Promise<SuggestPluginCommitMessageResult> {
    if (typeof this.bridge.suggestPluginCommitMessage !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.SuggestPluginCommitMessage'));
    }
    return this.bridge.suggestPluginCommitMessage(req);
  }

  getPluginSecretStatus(req: GetPluginSecretStatusInput): Promise<GetPluginSecretStatusResult> {
    if (typeof this.bridge.getPluginSecretStatus !== 'function') {
      return Promise.resolve({ keys: [], unimplemented: true });
    }
    return this.bridge.getPluginSecretStatus(req);
  }

  setPluginSecrets(req: SetPluginSecretsInput): Promise<SetPluginSecretsResult> {
    if (typeof this.bridge.setPluginSecrets !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.SetPluginSecrets'));
    }
    return this.bridge.setPluginSecrets(req);
  }

  rescanMarketplaceCapabilities(
    req?: RescanMarketplaceCapabilitiesInput,
  ): Promise<RescanMarketplaceCapabilitiesResult> {
    if (typeof this.bridge.rescanMarketplaceCapabilities !== 'function') {
      return Promise.resolve({
        liveMetrics: {
          activePlugins: 0,
          activeMcps: 0,
          activeSkills: 0,
          activeMarkets: 0,
          pendingApprovals: 0,
          suppressedDuplicates: 0,
          lastScannedUnixMs: 0,
        },
        warnings: [],
        unimplemented: true,
      });
    }
    return this.bridge.rescanMarketplaceCapabilities(req);
  }

  setExternalCapabilityDecision(
    req: SetExternalCapabilityDecisionInput,
  ): Promise<SetExternalCapabilityDecisionResult> {
    if (typeof this.bridge.setExternalCapabilityDecision !== 'function') {
      return Promise.reject(
        new Error('UNIMPLEMENTED: PluginService.SetExternalCapabilityDecision'),
      );
    }
    return this.bridge.setExternalCapabilityDecision(req);
  }

  /** 流式分片读取受信任插件沙盒内的大体积静态资产（支持按 `req.nodeId` 定向路由）。 */
  readPluginAssetChunk(req: ReadPluginAssetChunkInput): Promise<ReadPluginAssetChunkResult> {
    const targetNode = req.nodeId?.trim();
    if (targetNode && typeof this.bridge.forNode === 'function') {
      const { nodeId: _ignored, ...rest } = req;
      const scoped = this.forNode(targetNode);
      if (typeof scoped.readPluginAssetChunk === 'function') {
        return scoped.readPluginAssetChunk(rest);
      }
    }
    if (typeof this.bridge.readPluginAssetChunk !== 'function') {
      return Promise.reject(new Error('UNIMPLEMENTED: PluginService.ReadPluginAssetChunk'));
    }
    return this.bridge.readPluginAssetChunk(req).catch((err) => {
      throw deserializeStructuredIpcError(err);
    });
  }

  /** 向归属守护进程上报插件独立窗口脱敏状态快照（旧版 Preload 静默降级）。 */
  reportPluginWindowState(
    req: ReportPluginWindowStateInput,
  ): Promise<ReportPluginWindowStateResult> {
    const targetNode = req.nodeId?.trim();
    if (targetNode && typeof this.bridge.forNode === 'function') {
      const { nodeId: _ignored, ...rest } = req;
      const scoped = this.forNode(targetNode);
      if (typeof scoped.reportPluginWindowState === 'function') {
        return scoped.reportPluginWindowState(rest);
      }
    }
    if (typeof this.bridge.reportPluginWindowState !== 'function') {
      return Promise.resolve({ ok: false, unimplemented: true });
    }
    return this.bridge.reportPluginWindowState(req);
  }

  /** 打开或激活插件独立窗口/悬浮挂件。 */
  openPluginWindow(req: OpenPluginWindowInput): Promise<OpenPluginWindowResult> {
    if (typeof this.bridge.openPluginWindow !== 'function') {
      return Promise.resolve({ ok: false, errorReason: 'UNSUPPORTED' });
    }
    return this.bridge.openPluginWindow(req);
  }

  /** 更新已打开插件独立窗口属性。 */
  updatePluginWindow(req: UpdatePluginWindowInput): Promise<UpdatePluginWindowResult> {
    if (typeof this.bridge.updatePluginWindow !== 'function') {
      return Promise.resolve({ ok: false, errorReason: 'UNSUPPORTED' });
    }
    return this.bridge.updatePluginWindow(req);
  }

  /** 关闭指定或全部插件独立窗口。 */
  closePluginWindow(req?: ClosePluginWindowInput): Promise<ClosePluginWindowResult> {
    if (typeof this.bridge.closePluginWindow !== 'function') {
      return Promise.resolve({ ok: false, closedCount: 0 });
    }
    return this.bridge.closePluginWindow(req);
  }

  /** 列举本机当前存活的插件独立窗口列表与全局悬浮显隐态。 */
  listPluginWindows(req?: ListPluginWindowsInput): Promise<ListPluginWindowsResult> {
    if (typeof this.bridge.listPluginWindows !== 'function') {
      return Promise.resolve({ windows: [], overlaysHidden: false });
    }
    return this.bridge.listPluginWindows(req);
  }

  /** 设置或取消指定插件后台自动弹出独立窗口的本机抑制开关。 */
  setPluginAutoPopupSuppressed(
    req: SetPluginAutoPopupSuppressedInput,
  ): Promise<SetPluginAutoPopupSuppressedResult> {
    if (typeof this.bridge.setPluginAutoPopupSuppressed !== 'function') {
      return Promise.resolve({
        ok: false,
        suppressed: Boolean(req.suppressed),
        suppressedAutoPopupPlugins: [],
      });
    }
    return this.bridge.setPluginAutoPopupSuppressed(req);
  }

  /** 一键隐藏或恢复全部插件悬浮挂件。 */
  toggleAllPluginOverlays(
    req?: ToggleAllPluginOverlaysInput,
  ): Promise<ToggleAllPluginOverlaysResult> {
    if (typeof this.bridge.toggleAllPluginOverlays !== 'function') {
      return Promise.resolve({ overlaysHidden: Boolean(req?.hidden), affectedCount: 0 });
    }
    return this.bridge.toggleAllPluginOverlays(req);
  }

  /** 将工作台右侧栏插件页签拆出为独立 `panel` 窗口。 */
  popOutPluginTab(req: PopOutPluginTabInput): Promise<PopOutPluginTabResult> {
    if (typeof this.bridge.popOutPluginTab !== 'function') {
      return Promise.resolve({ ok: false, errorReason: 'UNSUPPORTED' });
    }
    return this.bridge.popOutPluginTab(req);
  }

  /** 将独立 `panel` 窗口收拢回工作台右侧栏。 */
  dockPluginWindow(req: DockPluginWindowInput): Promise<DockPluginWindowResult> {
    if (typeof this.bridge.dockPluginWindow !== 'function') {
      return Promise.resolve({ ok: false, pluginId: req.pluginId, windowKey: req.windowKey });
    }
    return this.bridge.dockPluginWindow(req);
  }

  /** 订阅守护进程下发的 `PluginWindowCommandNotice` 事件（严格透传 `nodeId`）。 */
  onPluginWindowCommand(cb: (event: WithNodeId<PluginWindowCommandEvent>) => void): () => void {
    if (typeof this.bridge.onPluginWindowCommand === 'function') {
      return this.bridge.onPluginWindowCommand(cb);
    }
    return () => undefined;
  }

  /** 订阅主进程独立插件窗口列表变更事件。 */
  onPluginWindowListChanged(cb: (event: PluginWindowListChangedEvent) => void): () => void {
    if (typeof this.bridge.onPluginWindowListChanged === 'function') {
      return this.bridge.onPluginWindowListChanged(cb);
    }
    return () => undefined;
  }

  /** 订阅独立 `panel` 窗口请求收拢回主工作台右侧栏事件。 */
  onPluginWindowDocked(cb: (event: PluginWindowDockedEvent) => void): () => void {
    if (typeof this.bridge.onPluginWindowDocked === 'function') {
      return this.bridge.onPluginWindowDocked(cb);
    }
    return () => undefined;
  }

  /** 获取已登录智能体的订阅配额与本地用量总览。 */
  async getUsageOverview(req?: GetUsageOverviewInput): Promise<UsageOverviewDto> {
    if (typeof this.bridge.usage?.getOverview !== 'function') {
      throw new Error('UNIMPLEMENTED: UsageService.GetUsageOverview');
    }
    return normalizeUsageOverview(await this.bridge.usage.getOverview(req));
  }

  /** 按冷却策略刷新单个或全部已登录智能体的订阅配额。 */
  async refreshProviderQuota(
    req?: RefreshProviderQuotaInput,
  ): Promise<RefreshProviderQuotaResult> {
    if (typeof this.bridge.usage?.refreshQuota !== 'function') {
      throw new Error('UNIMPLEMENTED: UsageService.RefreshProviderQuota');
    }
    return normalizeRefreshProviderQuota(await this.bridge.usage.refreshQuota(req));
  }

  /** 获取单个智能体的完整配额窗口、模型分布与高消耗会话明细。 */
  async getProviderUsageDetail(
    req: GetProviderUsageDetailInput,
  ): Promise<ProviderUsageDetailDto> {
    if (typeof this.bridge.usage?.getProviderDetail !== 'function') {
      throw new Error('UNIMPLEMENTED: UsageService.GetProviderUsageDetail');
    }
    return normalizeProviderUsageDetail(await this.bridge.usage.getProviderDetail(req));
  }

  /** 列出当前节点已配置的自动化计划与总控状态。 */
  async listAutomations(req?: ListAutomationsInputDto): Promise<ListAutomationsResultDto> {
    const api: AutomationAPI | undefined = this.bridge.automation;
    if (typeof api?.listAutomations !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.ListAutomations');
    }
    return normalizeListAutomationsResult(await api.listAutomations(req));
  }

  /** 按计划标识读取单条自动化计划详情。 */
  async getAutomation(scheduleId: string): Promise<AutomationScheduleDto> {
    const api = this.bridge.automation;
    if (typeof api?.getAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.GetAutomation');
    }
    return normalizeAutomationSchedule(await api.getAutomation(scheduleId));
  }

  /** 新建自动化计划。 */
  async createAutomation(input: AutomationScheduleInputDto): Promise<CreateAutomationResultDto> {
    const api = this.bridge.automation;
    if (typeof api?.createAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.CreateAutomation');
    }
    return normalizeCreateAutomationResult(await api.createAutomation(input));
  }

  /** 更新已有自动化计划配置。 */
  async updateAutomation(req: UpdateAutomationInputDto): Promise<AutomationScheduleDto> {
    const api = this.bridge.automation;
    if (typeof api?.updateAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.UpdateAutomation');
    }
    return normalizeAutomationSchedule(await api.updateAutomation(req));
  }

  /** 删除指定自动化计划。 */
  async deleteAutomation(req: DeleteAutomationInputDto): Promise<DeleteAutomationResultDto> {
    const api = this.bridge.automation;
    if (typeof api?.deleteAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.DeleteAutomation');
    }
    return api.deleteAutomation(req);
  }

  /** 服务端权威预览定时规则的未来运行时间与时区偏移。 */
  async previewAutomationSchedule(
    req: PreviewAutomationScheduleInputDto,
  ): Promise<PreviewAutomationScheduleResultDto> {
    const api = this.bridge.automation;
    if (typeof api?.previewAutomationSchedule !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.PreviewAutomationSchedule');
    }
    return normalizePreviewAutomationScheduleResult(await api.previewAutomationSchedule(req));
  }

  /** 立即手动触发一次自动化计划。 */
  async runAutomation(req: RunAutomationInputDto): Promise<RunAutomationResultDto> {
    const api = this.bridge.automation;
    if (typeof api?.runAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.RunAutomation');
    }
    return normalizeRunAutomationResult(await api.runAutomation(req));
  }

  /** 分页列举指定自动化计划的历史运行记录。 */
  async listAutomationRuns(req: ListAutomationRunsInputDto): Promise<ListAutomationRunsResultDto> {
    const api = this.bridge.automation;
    if (typeof api?.listAutomationRuns !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.ListAutomationRuns');
    }
    return normalizeListAutomationRunsResult(await api.listAutomationRuns(req));
  }

  /** 读取单次自动化运行详情与尝试明细。 */
  async getAutomationRun(runId: string): Promise<AutomationRunDetailDto> {
    const api = this.bridge.automation;
    if (typeof api?.getAutomationRun !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.GetAutomationRun');
    }
    return normalizeAutomationRunDetail(await api.getAutomationRun(runId));
  }

  /** 轮换外部回调计划的一次性密钥。 */
  async rotateAutomationWebhookSecret(
    req: RotateAutomationWebhookSecretInputDto,
  ): Promise<RotateAutomationWebhookSecretResultDto> {
    const api = this.bridge.automation;
    if (typeof api?.rotateAutomationWebhookSecret !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.RotateAutomationWebhookSecret');
    }
    return normalizeRotateAutomationWebhookSecretResult(
      await api.rotateAutomationWebhookSecret(req),
    );
  }

  /** 订阅连接状态变更广播，返回幂等注销函数。 */
  onConnectionState(cb: (state: ConnectionState) => void): () => void {
    return this.bridge.onConnectionState(cb);
  }

  /** 订阅守护进程通知帧广播，返回幂等注销函数。 */
  onNotice(cb: (frame: WithNodeId<NoticeFrame__Output>) => void): () => void {
    return this.bridge.onNotice(cb);
  }

  /** 订阅守护进程纯内存瞬时回调流广播，返回幂等注销函数；旧版 Preload 缺省时静默降级。 */
  onCallbackFrame(cb: (frame: WithNodeId<CallbackFrame__Output>) => void): () => void {
    if (typeof this.bridge.onCallbackFrame === 'function') {
      return this.bridge.onCallbackFrame(cb);
    }
    return () => undefined;
  }

  /** 订阅会话流式事件帧推送，返回幂等注销函数。 */
  onSessionFrame(cb: (frame: WithNodeId<SessionServerFrame__Output>) => void): () => void {
    return this.bridge.onSessionFrame(cb);
  }

  /** 订阅流式冷启动建会事件帧推送，返回幂等注销函数。 */
  onSessionBootstrapFrame(cb: (envelope: CreateSessionStreamEnvelope) => void): () => void {
    if (typeof this.bridge.onSessionBootstrapFrame === 'function') {
      return this.bridge.onSessionBootstrapFrame(cb);
    }
    this.fallbackBootstrapListeners.add(cb);
    return () => {
      this.fallbackBootstrapListeners.delete(cb);
    };
  }

  /** 订阅跨渠道对话接续流式摘要进度与最终草案帧，返回幂等注销函数。 */
  onContinuationSummaryFrame(cb: (envelope: ContinuationSummaryStreamEnvelope) => void): () => void {
    if (typeof this.bridge.onContinuationSummaryFrame === 'function') {
      return this.bridge.onContinuationSummaryFrame(cb);
    }
    this.fallbackContinuationSummaryListeners.add(cb);
    return () => {
      this.fallbackContinuationSummaryListeners.delete(cb);
    };
  }

  /** 订阅外部编码助手托管安装进度流事件帧，返回幂等注销函数。 */
  onHarnessInstallFrame(cb: (envelope: InstallHarnessStreamEnvelope) => void): () => void {
    if (typeof this.bridge.onHarnessInstallFrame === 'function') {
      return this.bridge.onHarnessInstallFrame(cb);
    }
    this.fallbackInstallListeners.add(cb);
    return () => {
      this.fallbackInstallListeners.delete(cb);
    };
  }

  /** 订阅外部编码助手流式认证事件帧，返回幂等注销函数。 */
  onHarnessAuthFrame(cb: (envelope: StartHarnessAuthStreamEnvelope) => void): () => void {
    if (typeof this.bridge.onHarnessAuthFrame === 'function') {
      return this.bridge.onHarnessAuthFrame(cb);
    }
    this.fallbackAuthListeners.add(cb);
    return () => {
      this.fallbackAuthListeners.delete(cb);
    };
  }

  /** 订阅会话断流补齐后的快照刷新事件，返回幂等注销函数。 */
  onSessionSnapshotRefresh(
    cb: (payload: WithNodeId<SessionSnapshotRefreshEvent>) => void,
  ): () => void {
    return this.bridge.onSessionSnapshotRefresh(cb);
  }

  /** 订阅后台任务与 PTY 输出帧推送，返回幂等注销函数。 */
  onBackgroundFrame(cb: (frame: WithNodeId<SerializedBackgroundFrame>) => void): () => void {
    return this.bridge.onBackgroundFrame(cb);
  }

  /** 订阅主进程流订阅中心或快照补偿阶段的流式异常通知，返回幂等注销函数。 */
  onStreamError(cb: (info: WithNodeId<StreamErrorEvent>) => void): () => void {
    if (typeof this.bridge.onStreamError === 'function') {
      return this.bridge.onStreamError(cb);
    }
    return () => {};
  }

  /** 订阅主进程键盘退出防误触状态快照，返回幂等注销函数。 */
  onQuitGuardState(cb: (state: QuitGuardState) => void): () => void {
    if (typeof this.bridge.onQuitGuardState === 'function') {
      return this.bridge.onQuitGuardState(cb);
    }
    return () => {};
  }

  /** 订阅主窗口可靠可见性生命周期事件（最小化/隐藏/恢复/展示；不含 `blur`），返回幂等注销函数。 */
  onWindowVisibility(cb: (event: WindowVisibilityEvent) => void): () => void {
    if (typeof this.bridge.onWindowVisibility === 'function') {
      return this.bridge.onWindowVisibility(cb);
    }
    return () => {};
  }

  /** 查询当前桌面窗口是否处于系统原生全屏模式。 */
  async getWindowFullscreen(): Promise<boolean> {
    if (typeof this.bridge.getWindowFullscreen === 'function') {
      return Boolean(await this.bridge.getWindowFullscreen());
    }
    return false;
  }

  /** 订阅主窗口原生全屏态进入/退出事件，返回幂等注销函数。 */
  onWindowFullscreen(cb: (event: WindowFullscreenEvent) => void): () => void {
    if (typeof this.bridge.onWindowFullscreen === 'function') {
      return this.bridge.onWindowFullscreen(cb);
    }
    return () => {};
  }

  /** 查询当前桌面窗口是否处于最大化态。 */
  async getWindowMaximized(): Promise<boolean> {
    if (typeof this.bridge.getWindowMaximized === 'function') {
      return Boolean(await this.bridge.getWindowMaximized());
    }
    return false;
  }

  /** 订阅主窗口最大化/还原态变更事件，返回幂等注销函数。 */
  onWindowMaximized(cb: (event: WindowMaximizedEvent) => void): () => void {
    if (typeof this.bridge.onWindowMaximized === 'function') {
      return this.bridge.onWindowMaximized(cb);
    }
    return () => {};
  }

  /** 最小化当前桌面主窗口至任务栏。 */
  async minimizeWindow(): Promise<void> {
    if (typeof this.bridge.minimizeWindow === 'function') {
      await this.bridge.minimizeWindow();
    }
  }

  /** 切换当前桌面主窗口最大化/还原态，返回切换后的最大化布尔值。 */
  async toggleMaximizeWindow(): Promise<boolean> {
    if (typeof this.bridge.toggleMaximizeWindow === 'function') {
      return Boolean(await this.bridge.toggleMaximizeWindow());
    }
    return false;
  }

  /** 请求关闭当前桌面主窗口（Windows/Linux 下依托盘可用性隐藏至系统托盘或降级最小化）。 */
  async closeWindow(): Promise<void> {
    if (typeof this.bridge.closeWindow === 'function') {
      await this.bridge.closeWindow();
    }
  }
}

/**
 * 基于 Electron Preload 桥接对象创建 {@link VerdorClient} 实例。
 *
 * @param bridge - Preload 注入的 {@link VerdorDesktopApi} 对象
 * @returns 封装后的 {@link ElectronIpcAdapter} 客户端实例
 */
export function createElectronAdapter(bridge: VerdorDesktopApi): VerdorClient {
  return new ElectronIpcAdapter(bridge);
}

// ==============================
// 私有全量 IPC 统一错误信封反序列化代理
// ==============================

function isPlainSubBridge(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value) || value instanceof Date || value instanceof RegExp) return false;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false;
  return true;
}

/**
 * 递归包装 Preload 桥接对象及其全部领域子桥接（覆盖 `project` 等全部 18 个 IPC 模块），
 * 在渲染层统一对每个异步 IPC 拒绝错误执行 `deserializeStructuredIpcError`。
 *
 * @remarks
 * Electron `contextBridge.exposeInMainWorld` 会深度冻结（`Object.freeze`）所有暴露对象。
 * 必须以全新可扩展空对象 `{}` 作为 `Proxy` 的 shadow target 并将 `get`/`has`/`ownKeys`/
 * `getOwnPropertyDescriptor` 转发至底层冻结对象 `obj`，避免返回包装后的函数或子代理时
 * 触发 ECMAScript §10.5.8 `[[Get]]` 不变量 `TypeError`，同时保证 `{ ...raw }` 与 `Object.keys` 合法。
 */
function wrapBridgeWithIpcErrorDeserialization<T extends object>(target: T): T {
  const proxyCache = new WeakMap<object, object>();
  const fnCache = new WeakMap<object, Map<PropertyKey, unknown>>();

  const wrapObject = <O extends object>(obj: O): O => {
    const existing = proxyCache.get(obj);
    if (existing) return existing as O;

    const resolveWrappedProp = (prop: PropertyKey): unknown => {
      const value = Reflect.get(obj, prop, obj);
      if (typeof value === 'function') {
        let cacheForObj = fnCache.get(obj);
        if (!cacheForObj) {
          cacheForObj = new Map<PropertyKey, unknown>();
          fnCache.set(obj, cacheForObj);
        }
        if (cacheForObj.has(prop)) {
          return cacheForObj.get(prop);
        }
        const wrappedFn = (...args: unknown[]) => {
          const result = Reflect.apply(value, obj, args);
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            return (result as Promise<unknown>).then(undefined, (err: unknown) => {
              throw deserializeStructuredIpcError(err);
            });
          }
          return result;
        };
        cacheForObj.set(prop, wrappedFn);
        return wrappedFn;
      }
      if (isPlainSubBridge(value)) {
        return wrapObject(value);
      }
      return value;
    };

    const shadowTarget = {} as O;
    const proxy = new Proxy(shadowTarget, {
      get(_shadow, prop) {
        return resolveWrappedProp(prop);
      },
      has(_shadow, prop) {
        return Reflect.has(obj, prop);
      },
      ownKeys() {
        return Reflect.ownKeys(obj);
      },
      getOwnPropertyDescriptor(_shadow, prop) {
        const desc = Reflect.getOwnPropertyDescriptor(obj, prop);
        if (!desc) return undefined;
        return {
          configurable: true,
          enumerable: desc.enumerable,
          writable: true,
          value: resolveWrappedProp(prop),
        };
      },
      getPrototypeOf() {
        return Reflect.getPrototypeOf(obj);
      },
    });
    proxyCache.set(obj, proxy);
    return proxy;
  };

  return wrapObject(target);
}

// ==============================
// 私有旧版 Preload 缺省 Hub 降级桩
// ==============================

const rejectHubUnavailable = (method: string): Promise<never> =>
  Promise.reject(new Error(`UNIMPLEMENTED: HubApi.${method}（当前桌面预加载桥接未提供 Hub 能力）`));

const FALLBACK_UNAVAILABLE_HUB_API: HubApi = {
  getSession: () =>
    Promise.resolve({
      paired: false,
      status: 'unauthenticated',
      authMode: 'none',
      hubUrl: '',
      grantId: '',
      clientName: '',
      profile: null,
      expiredReason: null,
      persistedInSecureStorage: false,
      sessions: [],
    }),
  listSessions: () => Promise.resolve([]),
  pairWithLink: () => rejectHubUnavailable('pairWithLink'),
  loginWithOAuth: () => rejectHubUnavailable('loginWithOAuth'),
  unpair: () => Promise.resolve(),
  listMyNodes: () => rejectHubUnavailable('listMyNodes'),
  connectNode: () =>
    Promise.resolve({
      ok: false,
      error: '当前桌面预加载桥接未提供中继连接能力',
    }),
  getKnownDaemonTrust: () => Promise.resolve(null),
  trustDaemonPubKey: () => rejectHubUnavailable('trustDaemonPubKey'),
  forgetDaemonTrust: () => Promise.resolve(false),
};

const rejectDevicesUnavailable = (method: string): Promise<never> =>
  Promise.reject(
    new Error(`UNIMPLEMENTED: DevicesApi.${method}（当前桌面预加载桥接未提供多设备管理能力）`),
  );

const FALLBACK_UNAVAILABLE_DEVICES_API: DesktopDevicesBridge = {
  listDevices: () => Promise.resolve([]),
  getDevicesState: () =>
    Promise.resolve({
      devices: [],
      routingPolicy: DEFAULT_ROUTING_POLICY,
      localDeviceId: null,
      activeDeviceIds: [],
      maxSoftConcurrent: 6,
      maxHardConcurrent: 12,
    }),
  connectDevice: () => rejectDevicesUnavailable('connectDevice'),
  disconnectDevice: () => Promise.resolve(),
  updateDeviceMeta: () => rejectDevicesUnavailable('updateDeviceMeta'),
  setRoutingPolicy: () => Promise.resolve(DEFAULT_ROUTING_POLICY),
  probeDeviceRoutes: () => rejectDevicesUnavailable('probeDeviceRoutes'),
  listDirectCredentials: () => Promise.resolve([]),
  revokeDirectCredential: () => Promise.resolve(false),
  generateDirectPairLink: () => rejectDevicesUnavailable('generateDirectPairLink'),
  consumeDirectPairLink: () => rejectDevicesUnavailable('consumeDirectPairLink'),
  onDevicesStateChanged: () => () => {},
};

/**
 * `[Renderer]` 纯浏览器静态 Web 运行时的 `VerdorClient` 适配器实现模块。
 *
 * @remarks
 * 本模块提供 {@link WebConnectAdapter}、{@link WebAdapterOptions} 与工厂函数 {@link createWebAdapter}，
 * 委托同级 `web/` 子模块完成非敏感偏好存储、Connect-Web HTTPS 一元与流式通信、
 * 插件服务降级及 16–32ms 微批合并。
 */

import type { Transport } from '@connectrpc/connect';
import { normalizeUpdateChannel } from '@shared/contracts/apis/updater';
import type { HubNodeInfo } from '@shared/contracts/apis/hub';
import type {
  AutomationAPI,
  DesktopArtifactBridge,
  DesktopDevicesBridge,
  DesktopDiagnosticsBridge,
  DesktopNotificationsBridge,
  DesktopProjectBridge,
  DesktopUpdaterBridge,
  DesktopUsageBridge,
  HubApi,
  VerdorClient,
  VerdorNodeScopedClient,
} from '@shared/contracts/desktop-api';
import {
  DEFAULT_ROUTING_POLICY,
  sanitizeRoutingPolicy,
  type DeviceActiveLinkKind,
  type DeviceRecord,
  type DeviceRouteCandidateProbeDto,
  type DeviceRouteProbeResultDto,
  type DeviceUserMetadata,
  type DevicesStateSnapshot,
  type DirectEndpointHintDto,
  type DirectLinkKind,
  type RoutingPolicy,
  type WithNodeId,
} from '@shared/types/connection';
import type {
  AutomationRunDetailDto,
  AutomationScheduleDto,
  AutomationScheduleInputDto,
  BackgroundTaskHistoryQuery,
  BackgroundTaskSummary__Output,
  BatchDeleteTagDefinitionsInput,
  BatchDeleteTagDefinitionsResult,
  BatchUpdateSessionTagsInput,
  BatchUpdateSessionTagsResult,
  CallbackFrame__Output,
  CancelContinuationInput,
  CancelContinuationResponse__Output,
  CheckMarketUpdatesInput,
  CheckMarketUpdatesResult,
  ClosePluginWindowInput,
  ClosePluginWindowResult,
  DockPluginWindowInput,
  DockPluginWindowResult,
  ListPluginWindowsInput,
  ListPluginWindowsResult,
  OpenPluginWindowInput,
  OpenPluginWindowResult,
  PluginWindowCommandEvent,
  PluginWindowDockedEvent,
  PluginWindowListChangedEvent,
  PopOutPluginTabInput,
  PopOutPluginTabResult,
  ReadPluginAssetChunkInput,
  ReadPluginAssetChunkResult,
  ReportPluginWindowStateInput,
  ReportPluginWindowStateResult,
  RescanMarketplaceCapabilitiesInput,
  RescanMarketplaceCapabilitiesResult,
  SetExternalCapabilityDecisionInput,
  SetExternalCapabilityDecisionResult,
  SetPluginAutoPopupSuppressedInput,
  SetPluginAutoPopupSuppressedResult,
  ToggleAllPluginOverlaysInput,
  ToggleAllPluginOverlaysResult,
  UpdatePluginWindowInput,
  UpdatePluginWindowResult,
  CompletePluginMentionInput,
  CompletePluginMentionResult,
  CommitContinuationInput,
  CommitContinuationResponse__Output,
  ComposerDraftInput,
  ComposerDraft__Output,
  ContinuationSummaryStreamEnvelope,
  DaemonBrowserCookieEntry,
  DaemonBrowserImportCookiesResult,
  EvaluatePluginActivationsInput,
  EvaluatePluginActivationsResult,
  CommitWorkspaceChangesInput,
  CommitWorkspaceChangesResponse__Output,
  ConnectionConfig,
  ConnectionState,
  ControlBackgroundResponse__Output,
  CreateAutomationResultDto,
  CreateSessionInput,
  CreateSessionStreamEnvelope,
  CreateWorktreeInput,
  DeleteAutomationInputDto,
  DeleteAutomationResultDto,
  DeleteBackgroundTaskHistoryResponse__Output,
  DeleteMcpServerInput,
  DeleteMcpServerResult,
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
  GetQuickShellTranscriptInput,
  GetQuickShellTranscriptResponse__Output,
  GetSessionCommandResultInput,
  GetSessionCommandResultResponse__Output,
  GetProviderUsageDetailInput,
  GetUsageOverviewInput,
  ProviderUsageDetailDto,
  RefreshProviderQuotaInput,
  RefreshProviderQuotaResult,
  UsageOverviewDto,
  GetTurnCheckpointDetailInput,
  GetTurnCheckpointDetailResponse__Output,
  GetTurnCheckpointDiffInput,
  GetTurnCheckpointDiffResponse__Output,
  ListTurnCheckpointsInput,
  ListTurnCheckpointsResponse__Output,
  RedoSessionInput,
  RedoSessionResponse__Output,
  RollbackSessionInput,
  RollbackSessionResponse__Output,
  RunQuickShellInput,
  RunQuickShellResponse__Output,
  GetConfigSummaryResponse__Output,
  ExternalPluginInspectionDto,
  GetMarketItemInput,
  ImportSkillInput,
  ImportSkillResult,
  InspectExternalPluginInput,
  InspectMarketItemInput,
  InstallExternalPluginInput,
  InstallExternalPluginResult,
  InstallMarketItemInput,
  InstallMarketItemResult,
  ListMarketSourcesInput,
  ListMarketSourcesResult,
  MarketInspectionDto,
  MarketListingDetailDto,
  MarketSourceInfoDto,
  McpServerSummaryDto,
  ReadSkillContentInput,
  ReadSkillContentResponse__Output,
  RemoveMarketSourceInput,
  RemoveMarketSourceResult,
  ScanLocalExternalPluginsInput,
  ScanLocalExternalPluginsResult,
  ScanLocalSkillsInput,
  ScanLocalSkillsResult,
  SearchMarketInput,
  SearchMarketResult,
  SetMcpServerEnabledInput,
  UninstallPluginInput,
  UninstallPluginResult,
  UpdateImportedPluginInput,
  UpdateImportedPluginResult,
  UpsertMarketSourceInput,
  UpsertMcpServerInput,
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
  HandshakeResponse__Output,
  HarnessConfigSummary__Output,
  HarnessInfo__Output,
  HubZkRelayRemoteConfig,
  InvokePluginActionInput,
  InvokePluginActionResult,
  InvokePluginSlashCommandInput,
  InvokePluginSlashCommandResult,
  ListAutomationRunsInputDto,
  ListAutomationRunsResultDto,
  ListAutomationsInputDto,
  ListAutomationsResultDto,
  ListDirectoryInput,
  ListDirectoryResponse__Output,
  ListGitCommitsInput,
  ListGitCommitsResponse__Output,
  ListPendingPluginApprovalsInput,
  ListPendingPluginApprovalsResult,
  ListPluginBoardStatusInput,
  ListPluginSlashCommandsInput,
  ListPluginSlashCommandsResult,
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
  PrepareContinuationInput,
  PrepareContinuationResponse__Output,
  PreviewAutomationScheduleInputDto,
  PreviewAutomationScheduleResultDto,
  PreviewLinkInput,
  PreviewLinkResult,
  ProviderPreset__Output,
  QueryPluginDataInput,
  QueryPluginDataResult,
  ReadContinuationPreviewInput,
  ReadContinuationPreviewResponse__Output,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
  ReadPluginBundleFileInput,
  ReadPluginBundleFileResult,
  ResolvePluginApprovalInput,
  ResolvePluginApprovalResult,
  ResolvePluginMentionInput,
  ResolvePluginMentionResult,
  SuggestPluginCommitMessageInput,
  SuggestPluginCommitMessageResult,
  TrackPluginBoardStatusInput,
  TrackPluginBoardStatusResult,
  UntrackPluginBoardStatusInput,
  UntrackPluginBoardStatusResult,
  SuggestCommitMessageInput,
  SuggestCommitMessageResponse__Output,
  RefreshSessionRecapResponse__Output,
  RegenerateSessionTitleResponse__Output,
  SuggestSessionTagsResponse__Output,
  TestCapabilityModelInput,
  TestCapabilityModelResponse__Output,
  GetPlatformAICapabilityStatusResponse__Output,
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
  RotateAutomationWebhookSecretInputDto,
  RotateAutomationWebhookSecretResultDto,
  RunAutomationInputDto,
  RunAutomationResultDto,
  RuntimeMonitorSnapshotDto,
  SendSessionCommandInput,
  SendSessionCommandResponse__Output,
  SerializedBackgroundFrame,
  SerializedBackgroundTaskHistory,
  SessionRightSideRecordDto,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  SessionSummary__Output,
  SessionTagDefinition__Output,
  UpdateSessionMetadataInput,
  UpsertModelProviderInput,
  UpsertSessionRightSideStateInput,
  UpsertSessionRightSideStateResult,
  UpsertTagDefinitionInput,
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
  UpdateAutomationInputDto,
  UpdateHarnessConfigInput,
  UpdateSessionSkillsInput,
  UpdateSessionSkillsResult,
  UpdateSettingsInput,
  WatchWorkspaceDirsInput,
  WatchWorkspaceDirsResponse__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import {
  PubKeyMismatchError,
  type BinaryTransport,
  type TofuStore,
  type YamuxClientOptions,
} from '@shared/relay';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
} from '@shared/types/notifications';
import { normalizePluginWindowCommandNotice } from '@shared/types/plugin';
import {
  buildCanonicalArtifactRef,
  computeArtifactOriginHash,
  type ArtifactBlockedRequestReport,
} from '@shared/types/artifact';
import { pickDefaultDeviceColor } from '@/components/ui/device-color-registry';
import * as artifactRpc from './artifact-rpc';
import { WebArtifactBlobCache } from './artifact-rpc';
import { UnsupportedInWebRuntimeError } from '../capabilities';
import {
  establishWebConnection,
  normalizeHandshakeResponse,
  redialWebHubRelaySession,
} from './connection';
import { WebHubClient } from './hub-client';
import type { BrowserHubRelaySession, BrowserWebSocketFactory } from './hub-relay-fetch';
import { WebNotificationsBridge } from './notifications';
import { WebDiagnosticsBridge, type WebDiagnosticsNodeHandle } from './diagnostics';
import * as pluginRpc from './plugin-rpc';
import {
  invokeConnectUnary,
  isVirtualRelayUrl,
  normalizeBaseUrl,
  type ConnectEndpointConfig,
} from './rpc';
import * as serviceRpc from './service-rpc';
import {
  migrateDeviceMetadataInStorage,
  patchDeviceMetadataInStorage,
  patchPreferencesInStorage,
  readDevicesMetadataFromStorage,
  readPreferencesFromStorage,
  readProfilesFromStorage,
  removeProfileFromStorage,
  upsertProfileInStorage,
} from './storage';
import { WebStreamHub, type WebNodeNoticeLivenessEvent } from './streams';
import { WebUpdaterBridge } from './updater';

const MAX_WEB_SOFT_CONCURRENT = 6;
const MAX_WEB_HARD_CONCURRENT = 12;
const WEB_LIVENESS_PROBE_TIMEOUT_MS = 5_000;
const WEB_RECONNECT_MAX_WINDOW_MS = 60_000;
const WEB_VISIBILITY_RESUME_PROBE_THRESHOLD_MS = 15_000;

interface WebNodeSlot {
  nodeId: string;
  profileId?: string;
  hubUrl?: string;
  config: ConnectionConfig;
  connectionState: ConnectionState;
  connectTransport: Transport | null;
  connectBaseUrl: string | null;
  bearerToken: string | null;
  activeFetchImpl: typeof globalThis.fetch | null;
  activeRelaySession: BrowserHubRelaySession | null;
  relayReconnectPromise: Promise<void> | null;
  cancelRelayReconnect: (() => void) | null;
  smoothedRelayLatencyMs: number | null;
  lastHeartbeatUnixMs: number | null;
  reconnectSinceUnixMs: number | null;
  passiveDisconnect: boolean;
  reconnectBudgetTimer: ReturnType<typeof setTimeout> | null;
  livenessProbeInFlight: Promise<boolean> | null;
  epochRefreshInFlight: boolean;
  lastLivenessError: string | null;
  readonly dynamicRelayFetch: typeof globalThis.fetch;
  generation: number;
  hubRelayDialInFlight: boolean;
  directEndpoints: DirectEndpointHintDto[];
  directCertSha256?: string;
}

// ==============================
// 导出配置接口、Web 适配器类与工厂函数
// ==============================

/** 纯静态 `VerdorWeb` 触发工作台内同源任务管理器浮动面板的自定义浏览器事件名（`design/0101`）。 */
export const VERDOR_WEB_OPEN_TASK_MANAGER_EVENT = 'verdor:web:open-task-manager';

/** {@link VERDOR_WEB_OPEN_TASK_MANAGER_EVENT} 事件的强类型 `detail` 载荷。 */
export interface WebOpenTaskManagerEventDetail {
  readonly nodeId?: string;
}

/**
 * {@link WebConnectAdapter} 的构造配置项。
 */
export interface WebAdapterOptions {
  /** 可选自定义 `fetch` 实现，常用于单元测试 Mock 或注入浏览器认证凭据。 */
  fetchImpl?: typeof globalThis.fetch;
  /**
   * 入站会话增量帧的微批合并时间窗（毫秒，钳位在 `16`～`32`ms）。
   * @defaultValue 20
   */
  streamBatchWindowMs?: number;
  /** 可选外部覆写的 `hub_zk_relay` 中继隧道连接钩子（缺省使用内置浏览器 Noise NK + yamux 闭环）。 */
  hubZkRelayConnector?: (config: HubZkRelayRemoteConfig) => Promise<HandshakeResponse__Output>;
  /** 可选自定义浏览器端 TOFU 公钥信任库（缺省使用同源 `IndexedDB` + 内存回退）。 */
  tofuStore?: TofuStore;
  /** 可选自定义 `sessionStorage` 存储实现（仅用于 Hub 刷新凭据，缺省读取浏览器 `sessionStorage`）。 */
  hubSessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** 可选覆盖网页 OAuth2 跳转行为（默认使用 `window.location.assign`，便于测试拦截）。 */
  hubOpenAuthorizeUrl?: (authorizeUrl: string) => void;
  /** 可选覆盖网页 OAuth2 回调地址。 */
  hubOAuthRedirectUri?: string;
  /** 可选自定义浏览器 `WebSocket` 构造工厂（用于测试注入中继数据面连接）。 */
  webSocketFactory?: BrowserWebSocketFactory;
  /** 可选自定义 `BinaryTransport` 创建器（用于离线单元测试直接注入内存双工管道）。 */
  createRelayBinaryTransport?: (wsUrl: string, timeoutMs: number) => Promise<BinaryTransport>;
  /** 可选 `YamuxClient` 参数覆盖（例如测试调整保活间隔）。 */
  yamuxOptions?: YamuxClientOptions;
  /** 可选中继隧道意外断链后的自动换票重连最大尝试次数（默认 `5`；设为 `0` 时禁用自动重连）。 */
  maxRelayReconnectAttempts?: number;
  /** 可选中继隧道自动换票重连初始退避毫秒数（默认 `600`ms，指数退避上限 `8_000`ms）。 */
  relayReconnectInitialBackoffMs?: number;
  /** 可选时钟函数（用于测试 Hub 令牌过期与 TOFU 时间戳）。 */
  now?: () => number;
  /** 可选覆盖更新检查服务基地址（测试用）。 */
  updateOrigin?: string;
}

/**
 * `[Renderer]` 脱离 `window.verdor` 独立运行于纯静态浏览器环境的 {@link VerdorClient} 实现。
 *
 * @remarks
 * - **桌面独占能力诚实拒绝**：`probeLocalDaemon`、`selectDirectory` 与
 *   `persistent` / `ephemeral` / `ssh_tunnel` / `direct_tcp` 连接均显式抛出
 *   {@link UnsupportedInWebRuntimeError}；
 * - **双远端传输通道**：同时支持 Connect-Web HTTPS 直连与纯浏览器端 `VerdorHub` 零知识中继
 *   （`WSS → Noise NK → yamux → HTTP/1.1 fetchImpl`）；
 * - **微批帧合并**：内部集成 16–32ms / 64KB 微批合并器聚合 `textDelta` 与 `thinkingDelta`，
 *   审批与回合结束帧则零延迟同步直通；
 * - **资源释放**：组件或宿主会话销毁时应调用 {@link WebConnectAdapter.dispose} 中止流、关闭中继隧道并释放定时器。
 */
export class WebConnectAdapter implements VerdorClient {
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly hubZkRelayConnector?: WebAdapterOptions['hubZkRelayConnector'];
  private readonly webSocketFactory?: BrowserWebSocketFactory;
  private readonly createRelayBinaryTransport?: WebAdapterOptions['createRelayBinaryTransport'];
  private readonly yamuxOptions?: YamuxClientOptions;
  private readonly maxRelayReconnectAttempts: number;
  private readonly relayReconnectInitialBackoffMs: number;
  private readonly streamHub: WebStreamHub;
  private readonly hubClient: WebHubClient;
  private readonly unimplementedPreviewHosts = new Set<string>();
  private readonly unimplementedResolveMetadataHosts = new Set<string>();

  /** 虚拟项目空间与项目库 Connect-Web 桥接。 */
  readonly project: DesktopProjectBridge;

  /** 智能体订阅配额与本地用量 Connect-Web 桥接。 */
  readonly usage: DesktopUsageBridge;

  /** 常驻自动化计划与运行记录 Connect-Web 桥接。 */
  readonly automation: AutomationAPI;

  /** 产物版本库、分块缓存、统一评论与安全统计 Connect-Web 桥接（`design/0071`）。 */
  readonly artifact: DesktopArtifactBridge;

  /** 纯浏览器 VerdorHub 客户端配对、IndexedDB TOFU 与 E2EE 零知识中继客户端。 */
  readonly hub: HubApi;

  /** 纯 Web SPA 已连设备服务版本检测、频道持久化与已授权远端升级桥接。 */
  readonly updater: DesktopUpdaterBridge;

  /** 纯 Web SPA 浏览器原生通知桥接（零自动弹窗索权，仅在用户手势下申请权限）。 */
  readonly notifications: DesktopNotificationsBridge;

  /** 纯 Web SPA 诊断日志脱敏导出与浏览器原生 `.zip` 下载桥接（`design/0077`）。 */
  readonly diagnostics: DesktopDiagnosticsBridge;

  /** 纯 Web 多设备并行连接池与路由策略桥接（`design/0085`，自动跳过自签直连）。 */
  readonly devices: DesktopDevicesBridge;

  /** 返回绑定目标设备 `nodeId` 的零拷贝轻量定向视图（`design/0085`）。 */
  forNode(nodeId: string): VerdorNodeScopedClient {
    return this.root.getOrCreateScopedClient(nodeId);
  }

  /** 纯静态 Web 运行时不接管操作系统 `verdor://` 自定义协议，诚实降级为 `undefined`。 */
  readonly deepLink: undefined = undefined;

  /** 纯静态 Web 运行时不支持本地电脑控制，诚实降级为 `undefined`。 */
  readonly computer: undefined = undefined;

  /** 纯静态 Web 运行时无本机 Electron 网络栈代理，诚实降级为 `undefined`（`design/0089`）。 */
  readonly proxy: undefined = undefined;

  /**
   * 纯静态 Web 运行时不持有 Electron 原生 `WebContentsView`（`canEmbedNativeBrowser === false`），
   * 诚实降级为 `undefined`；多会话浏览器的 `setActiveSession` / `suspendSessionSurfaces` / `disposeSessionSurfaces` / `rebindSessionSurfaces`
   * 在 Web 端由 `useBrowserStore.bySession` 内存分桶与 `RightSideBrowserTab` 懒加载 `<iframe>` 无缝承接。
   */
  readonly browser: undefined = undefined;

  private readonly root: WebConnectAdapter;
  private scopedNodeId: string | null = null;
  private readonly scopedClientCache = new Map<string, VerdorNodeScopedClient>();
  private readonly activeTempCloneControllers = new Map<string, AbortController>();
  private readonly nodeSlots = new Map<string, WebNodeSlot>();
  private readonly knownHubNodes = new Map<string, HubNodeInfo>();
  private readonly inMemoryConnectHttpsTokens = new Map<string, string>();
  private readonly devicesStateListeners = new Set<(snapshot: DevicesStateSnapshot) => void>();
  private focusedNodeId: string | null = null;
  private deviceMetadata: Record<string, DeviceUserMetadata> = {};
  private readonly updaterBridge: WebUpdaterBridge;
  private readonly notificationsBridge: WebNotificationsBridge;
  private readonly artifactBlobCache = new WebArtifactBlobCache();
  private readonly artifactBlockedListeners = new Set<
    (report: ArtifactBlockedRequestReport) => void
  >();
  private readonly artifactBlockedByOrigin = new Map<string, number>();
  private artifactTotalBlocked = 0;
  private connectionState: ConnectionState;
  private memoryProfiles: RemoteNodeProfile[] = [];
  private memoryPreferences: DesktopPreferences;
  private readonly nowFn: () => number;
  private readonly onDocumentVisibilityChangeBound: () => void;

  /**
   * 构造纯 Web Connect 适配器实例并恢复 `localStorage` 中的非敏感偏好、设备元数据与节点档案。
   *
   * @param options - 可选传输、批处理窗口与中继扩展配置
   */
  constructor(options: WebAdapterOptions = {}) {
    this.root = this;
    this.fetchImpl = options.fetchImpl;
    this.hubZkRelayConnector = options.hubZkRelayConnector;
    this.webSocketFactory = options.webSocketFactory;
    this.createRelayBinaryTransport = options.createRelayBinaryTransport;
    this.yamuxOptions = options.yamuxOptions;
    this.maxRelayReconnectAttempts = Math.max(0, options.maxRelayReconnectAttempts ?? 5);
    this.relayReconnectInitialBackoffMs = Math.max(
      10,
      options.relayReconnectInitialBackoffMs ?? 600,
    );
    this.nowFn = options.now ?? (() => Date.now());
    this.memoryPreferences = readPreferencesFromStorage();
    this.memoryProfiles = readProfilesFromStorage([]);
    this.deviceMetadata = readDevicesMetadataFromStorage({});
    this.streamHub = new WebStreamHub(options.streamBatchWindowMs ?? 20, this.nowFn);
    this.streamHub.setNodeAlivePredicate((nodeId) => {
      const slot = this.nodeSlots.get(nodeId);
      return Boolean(slot && slot.connectionState.status === 'connected' && slot.connectBaseUrl);
    });
    this.streamHub.setNodeLivenessObserver((event) => {
      this.handleWebNodeNoticeLiveness(event);
    });
    this.onDocumentVisibilityChangeBound = () => {
      this.handleDocumentVisibilityChange();
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.onDocumentVisibilityChangeBound);
    }
    this.streamHub.setSessionSnapshotFetcher((sid, nodeId) =>
      nodeId ? this.forNode(nodeId).getSessionSnapshot(sid, 200) : this.getSessionSnapshot(sid, 200),
    );
    this.connectionState = this.createDisconnectedConnectionState();
    this.usage = this.buildUsageBridge(() => this.getEndpointConfig());
    this.automation = this.buildAutomationBridge(() => this.getEndpointConfig());
    this.artifact = this.buildArtifactBridge(
      () => this.getEndpointConfig(),
      () => this.resolveTargetNodeId(),
    );
    this.project = this.buildProjectBridge(
      () => this.getEndpointConfig(),
      () => this.resolveTargetNodeId(),
    );
    this.hubClient = new WebHubClient({
      tofuStore: options.tofuStore,
      fetchImpl: options.fetchImpl,
      now: options.now,
      sessionStorageImpl: options.hubSessionStorage,
      openAuthorizeUrl: options.hubOpenAuthorizeUrl,
      oauthRedirectUri: options.hubOAuthRedirectUri,
      connectViaRelay: (config) =>
        this.connectIntoPool(config, { preserveOtherSlots: true, focus: true }),
      onDisconnectTunnel: async (daemonIds) => {
        if (daemonIds && daemonIds.length > 0) {
          for (const dId of daemonIds) {
            if (dId === '__default__') {
              await this.disconnectAllHubRelaySlots();
            } else {
              await this.disconnectSlot(dId);
            }
          }
          return;
        }
        await this.disconnectAllHubRelaySlots();
      },
      onNodesListed: (nodes, scopedHubUrl) => {
        this.mergeKnownHubNodes(nodes, scopedHubUrl);
      },
      onUnpaired: (scopedHubUrl) => {
        this.pruneKnownHubNodes(scopedHubUrl);
      },
    });
    this.hub = this.hubClient;
    this.devices = this.buildDevicesBridge();
    this.updaterBridge = new WebUpdaterBridge({
      getConnectionState: (targetNodeId) =>
        targetNodeId
          ? this.getSlotConnectionState(targetNodeId)
          : this.getFocusedConnectionState(),
      getEndpointConfig: (targetNodeId) =>
        this.getEndpointConfigForNode(targetNodeId ?? this.focusedNodeId),
      listConnectedNodes: () =>
        Array.from(this.nodeSlots.values())
          .filter((slot) => slot.connectionState.status === 'connected')
          .map((slot) => ({ nodeId: slot.nodeId, state: slot.connectionState })),
      readChannel: () =>
        normalizeUpdateChannel(readPreferencesFromStorage().updateChannel) ??
        normalizeUpdateChannel(this.memoryPreferences.updateChannel) ??
        'stable',
      writeChannel: (channel) => {
        const next = patchPreferencesInStorage({ updateChannel: channel });
        this.memoryPreferences = { ...next, updateChannel: channel };
      },
      syncRemoteChannel: async (channel, targetNodeId) => {
        const targetClient = targetNodeId ? this.forNode(targetNodeId) : this;
        const summary = await targetClient.updateSettings({ updateChannel: channel });
        const effective = normalizeUpdateChannel(summary?.updateChannel) ?? channel;
        const resolvedId = targetNodeId?.trim() || this.focusedNodeId;
        const slot = resolvedId ? this.nodeSlots.get(resolvedId) : undefined;
        if (slot && slot.connectionState.status === 'connected' && slot.connectionState.handshake) {
          slot.connectionState = {
            ...slot.connectionState,
            handshake: {
              ...slot.connectionState.handshake,
              releaseChannel: effective,
            },
          };
          if (slot.nodeId === this.focusedNodeId) {
            this.connectionState = slot.connectionState;
            this.streamHub.emitConnectionState(slot.connectionState);
          }
          this.emitDevicesStateChanged();
        }
        return effective;
      },
      reconnectLastNode: async (targetNodeId) => this.reconnectSlotConfig(targetNodeId),
      publicFetchImpl: options.fetchImpl,
      updateOrigin: options.updateOrigin,
      now: options.now,
    });
    this.updater = this.updaterBridge;
    this.notificationsBridge = new WebNotificationsBridge({
      readPreferences: () =>
        sanitizeNotificationPreferences(
          this.memoryPreferences.notifications,
          DEFAULT_NOTIFICATION_PREFERENCES,
        ),
      now: options.now,
    });
    this.notifications = this.notificationsBridge;
    this.diagnostics = new WebDiagnosticsBridge({
      getConnectionState: () => this.cloneConnectionState(this.getFocusedConnectionState()),
      isConnected: () => {
        const focused = this.focusedNodeId ? this.nodeSlots.get(this.focusedNodeId) : undefined;
        return Boolean(focused && focused.connectionState.status === 'connected' && focused.connectBaseUrl);
      },
      exportDaemonLogsRpc: (req) =>
        serviceRpc.exportDiagnosticLogsViaConnect(this.getEndpointConfig(), req),
      getDaemonDiagnosticsRpc: () =>
        serviceRpc.getDiagnosticsViaConnect(this.getEndpointConfig()),
      getDaemonIdentityRpc: () => serviceRpc.getIdentityViaConnect(this.getEndpointConfig()),
      resolveTargetNodes: (targetNodeIds) => this.resolveDiagnosticHandles(targetNodeIds),
      now: options.now ? () => new Date(options.now!()) : undefined,
    });
    this.streamHub.setInternalNoticeObserver((frame) => {
      if (frame.daemonUpdate) {
        this.updaterBridge.handleNoticeFrame(frame);
      }
      if (frame.directEndpointsChanged && frame.nodeId) {
        const slot = this.nodeSlots.get(frame.nodeId);
        if (slot) {
          const nextEps: DirectEndpointHintDto[] = [];
          for (const ep of frame.directEndpointsChanged.directEndpoints ?? []) {
            const k = ep.kind?.trim().toLowerCase();
            const addr = ep.addr?.trim();
            if ((k === 'lan' || k === 'tailscale' || k === 'custom') && addr) {
              nextEps.push({ kind: k as DirectLinkKind, addr });
            }
          }
          slot.directEndpoints = nextEps;
          if (frame.directEndpointsChanged.certSha256?.trim()) {
            slot.directCertSha256 = frame.directEndpointsChanged.certSha256.trim().toLowerCase();
          }
          this.emitDevicesStateChanged();
        }
      }
      this.notificationsBridge.handleNoticeFrame(
        frame,
        frame.nodeId || this.getFocusedConnectionState().handshake?.daemonId || undefined,
      );
    });
  }

  /** 将一条通知帧喂入内置通知分发器（便于测试或手动桥接）。 */
  ingestNoticeFrame(frame: NoticeFrame__Output | Record<string, unknown>, nodeId?: string): void {
    this.root.streamHub.ingestNoticeFrame(frame, nodeId ?? this.resolveTargetNodeId());
  }

  /** 获取当前活跃的 Connect-Web {@link Transport} 实例，供诊断或测试校验。 */
  getConnectTransport(): Transport | null {
    return this.root.getSlotConnectTransport(this.resolveTargetNodeId());
  }

  /** 将一条原始会话帧喂入内置 16–32ms 微批器处理后通知订阅者。 */
  ingestSessionFrame(
    frame: WithNodeId<SessionServerFrame__Output>,
    nodeId?: string,
  ): void {
    this.root.streamHub.ingestSessionFrame(frame, nodeId ?? this.resolveTargetNodeId());
  }

  /** 立即冲刷微批队列中尚未派发的会话增量帧。 */
  flushPendingSessionFrames(nodeId?: string): void {
    this.root.streamHub.flushPendingSessionFrames(
      nodeId ?? (this.scopedNodeId ?? undefined),
    );
  }

  /** 获取当前（或定向节点）连接状态快照。 */
  async getConnectionState(): Promise<ConnectionState> {
    if (this.scopedNodeId !== null) {
      return this.root.getSlotConnectionState(this.scopedNodeId);
    }
    return this.root.getFocusedConnectionState();
  }

  /** 纯浏览器环境不支持探测本机 UDS，恒抛出 {@link UnsupportedInWebRuntimeError}。 */
  async probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    throw new UnsupportedInWebRuntimeError(
      'probeLocalDaemon',
      '纯浏览器环境无法探测本机 Unix Domain Socket 或读取 ~/.verdor/endpoint.json',
    );
  }

  /** 建立与远程 Connect HTTPS 或 Hub ZK Relay 守护进程节点的连接并完成握手（兼容单节点语义并同步入多活池）。 */
  async connect(config: ConnectionConfig): Promise<ConnectionState> {
    return this.root.connectIntoPool(config, {
      preserveOtherSlots: false,
      focus: true,
    });
  }

  /** 断开当前聚焦（或定向节点）远端连接、关闭中继加密隧道、中止活动流并清空内存态 Bearer 令牌。 */
  async disconnect(): Promise<ConnectionState> {
    if (this.scopedNodeId !== null) {
      await this.root.disconnectSlot(this.scopedNodeId);
      return this.root.createDisconnectedConnectionState();
    }
    return this.root.disconnectFocusedSlot();
  }

  /** 读取浏览器 `localStorage` 中保存的非敏感远程节点档案列表。 */
  async listProfiles(): Promise<RemoteNodeProfile[]> {
    return readProfilesFromStorage(this.root.memoryProfiles);
  }

  /** 清洗敏感字段后保存或更新远程节点地址档案至 `localStorage`。 */
  async saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): Promise<RemoteNodeProfile[]> {
    const next = upsertProfileInStorage(this.root.memoryProfiles, profile);
    this.root.memoryProfiles = next;
    this.root.emitDevicesStateChanged();
    return next;
  }

  /** 从 `localStorage` 删除指定 ID 的远程节点地址档案。 */
  async deleteProfile(id: string): Promise<RemoteNodeProfile[]> {
    const next = removeProfileFromStorage(this.root.memoryProfiles, id);
    this.root.memoryProfiles = next;
    this.root.inMemoryConnectHttpsTokens.delete(id);
    this.root.emitDevicesStateChanged();
    return next;
  }

  /** 读取桌面 UI 偏好配置（缺失时按默认布局与浏览器稳定 `clientId` 补齐）。 */
  async getPreferences(): Promise<DesktopPreferences> {
    return readPreferencesFromStorage();
  }

  /** 按局部补丁更新桌面 UI 偏好设置并写回 `localStorage`（保留既有 `clientId`）。 */
  async updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences> {
    const next = patchPreferencesInStorage(patch);
    this.root.memoryPreferences = next;
    if ('routing' in patch) {
      this.root.emitDevicesStateChanged();
    }
    return next;
  }

  /** 纯浏览器环境无法调起系统目录选择器，恒抛出 {@link UnsupportedInWebRuntimeError}。 */
  async selectDirectory(): Promise<string | null> {
    throw new UnsupportedInWebRuntimeError(
      'selectDirectory',
      '纯浏览器环境无法打开原生目录选择器，请手动输入远端工作区路径',
    );
  }

  /** 纯浏览器环境无法调起系统单文件选择器，恒抛出 {@link UnsupportedInWebRuntimeError}。 */
  async selectFile(): Promise<string | null> {
    throw new UnsupportedInWebRuntimeError(
      'selectFile',
      '纯浏览器环境无法打开原生文件选择器',
    );
  }

  /** 纯浏览器环境无 Electron 宿主平台注入。 */
  readonly hostPlatform = undefined;

  /** 纯浏览器环境无法使用系统默认应用打开本机文件，恒抛出 {@link UnsupportedInWebRuntimeError}。 */
  async openPath(_targetPath: string): Promise<void> {
    throw new UnsupportedInWebRuntimeError(
      'openPath',
      '纯浏览器环境无法调用操作系统默认应用打开本地文件',
    );
  }

  /** 纯浏览器环境无法调起本机文件管理器，恒抛出 {@link UnsupportedInWebRuntimeError}。 */
  async showItemInFolder(_targetPath: string): Promise<void> {
    throw new UnsupportedInWebRuntimeError(
      'showItemInFolder',
      '纯浏览器环境无法在系统文件管理器中显示本地文件',
    );
  }

  /** 查询远端节点的可用 Agent Harness 列表。 */
  listHarnesses(forceProbe = false): Promise<HarnessInfo__Output[]> {
    return serviceRpc.listHarnessesViaConnect(this.getEndpointConfig(), forceProbe);
  }

  /** 建会前无副作用预热远端指定 Harness，获取实时模型列表与可选 Effort。 */
  warmupHarness(
    req: import('@shared/types/index').WarmupHarnessInput,
  ): Promise<import('@shared/types/index').WarmupHarnessResponse__Output> {
    return serviceRpc.warmupHarnessViaConnect(this.getEndpointConfig(), req);
  }

  /** 发起远端外部编码助手托管安装/升级进度流。 */
  async installHarnessStreamStart(
    req: import('@shared/types/index').InstallHarnessInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    return this.root.streamHub.startInstallHarnessStream(
      req,
      this.getEndpointConfig(),
      requestId,
      this.resolveTargetNodeId(),
    );
  }

  /** 中止远端托管安装进度流。 */
  async installHarnessStreamCancel(requestId: string): Promise<void> {
    this.root.streamHub.cancelInstallHarnessStream(requestId);
  }

  /** 订阅远端托管安装进度流事件帧。 */
  onHarnessInstallFrame(
    cb: (envelope: import('@shared/types/index').InstallHarnessStreamEnvelope) => void,
  ): () => void {
    return this.root.streamHub.onHarnessInstallFrame(cb);
  }

  /** 卸载远端外部编码助手托管版本。 */
  uninstallHarness(
    req: import('@shared/types/index').UninstallHarnessInput,
  ): Promise<import('@shared/types/index').UninstallHarnessResponse__Output> {
    return serviceRpc.uninstallHarnessViaConnect(this.getEndpointConfig(), req);
  }

  /** 检查远端精选目录最新版本及可升级状态。 */
  checkHarnessCatalogUpdates(
    req?: import('@shared/types/index').CheckHarnessCatalogUpdatesInput,
  ): Promise<import('@shared/types/index').CheckHarnessCatalogUpdatesResponse__Output> {
    return serviceRpc.checkHarnessCatalogUpdatesViaConnect(this.getEndpointConfig(), req);
  }

  /** 发起远端外部编码助手流式认证。 */
  async startHarnessAuthStreamStart(
    req: import('@shared/types/index').StartHarnessAuthInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    return this.root.streamHub.startHarnessAuthStream(
      req,
      this.getEndpointConfig(),
      requestId,
      this.resolveTargetNodeId(),
    );
  }

  /** 中止远端外部编码助手流式认证。 */
  async startHarnessAuthStreamCancel(requestId: string): Promise<void> {
    this.root.streamHub.cancelHarnessAuthStream(requestId);
  }

  /** 订阅远端外部编码助手流式认证事件帧。 */
  onHarnessAuthFrame(
    cb: (envelope: import('@shared/types/index').StartHarnessAuthStreamEnvelope) => void,
  ): () => void {
    return this.root.streamHub.onHarnessAuthFrame(cb);
  }

  /** 退出远端外部编码助手登录态。 */
  logoutHarness(
    req: import('@shared/types/index').LogoutHarnessInput,
  ): Promise<import('@shared/types/index').LogoutHarnessResponse__Output> {
    return serviceRpc.logoutHarnessViaConnect(this.getEndpointConfig(), req);
  }

  /** 在纯静态 `VerdorWeb` 中派发类型化窗口事件，唤出/聚焦工作台顶层同源任务管理器浮动面板（`design/0101`）。 */
  async openTaskManager(nodeId?: string): Promise<void> {
    const explicit = typeof nodeId === 'string' && nodeId.trim() ? nodeId.trim() : undefined;
    const targetNodeId = explicit ?? this.resolveTargetNodeId();
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      const detail: WebOpenTaskManagerEventDetail = {
        ...(targetNodeId ? { nodeId: targetNodeId } : {}),
      };
      if (typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent(VERDOR_WEB_OPEN_TASK_MANAGER_EVENT, { detail }));
      }
    }
  }

  /** 拉取目标远端节点的一次只读运行时观测快照（经 Connect-Web 并归一化，`design/0101`）。 */
  getRuntimeMonitorSnapshot(opts?: {
    readonly includeChildProcesses?: boolean;
  }): Promise<RuntimeMonitorSnapshotDto> {
    return serviceRpc.getRuntimeMonitorSnapshotViaConnect(this.getEndpointConfig(), opts);
  }

  /** 订阅目标远端节点的只读运行时观测流（经 Connect-Web Envelope/NDJSON 流并归一化，`design/0101`）。 */
  watchRuntimeMonitor(
    opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
    onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
    onError?: (err: unknown) => void,
  ): () => void {
    return this.root.streamHub.startWatchRuntimeMonitor(
      this.getEndpointConfig(),
      opts,
      onSnapshot,
      onError,
      this.resolveTargetNodeId(),
    );
  }

  /** 在远端工作区创建新会话。 */
  createSession(req: CreateSessionInput): Promise<SessionSummary__Output> {
    return serviceRpc.createSessionViaConnect(this.getEndpointConfig(), req);
  }

  /** 发起远端流式冷启动建会请求。 */
  async createSessionStreamStart(
    req: CreateSessionInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    return this.root.streamHub.startCreateSessionStream(
      req,
      this.getEndpointConfig(),
      requestId,
      this.resolveTargetNodeId(),
    );
  }

  /** 中止指定 `requestId` 对应的远端流式冷启动建会请求。 */
  async createSessionStreamCancel(requestId: string): Promise<void> {
    this.root.streamHub.cancelCreateSessionStream(requestId);
  }

  /** 列出远端节点的会话摘要列表（默认 `includeSubsessions: false`）。 */
  listSessionsPage(req: ListSessionsInput) {
    return serviceRpc.listSessionsPageViaConnect(this.getEndpointConfig(), req);
  }

  /** 只读预检单条或批量会话的四阶段归档风险与工作树处置建议（`design/0042`）。 */
  previewArchiveSession(req: ArchiveRequest['preview']) {
    return serviceRpc.previewArchiveSessionViaConnect(this.getEndpointConfig(), req);
  }

  archiveSession(req: ArchiveRequest['archive']) {
    return serviceRpc.archiveSessionViaConnect(this.getEndpointConfig(), req);
  }

  unarchiveSession(req: ArchiveRequest['unarchive']) {
    return serviceRpc.unarchiveSessionViaConnect(this.getEndpointConfig(), req);
  }

  getSessionArchiveSnapshot(req: ArchiveRequest['snapshot']) {
    return serviceRpc.getSessionArchiveSnapshotViaConnect(this.getEndpointConfig(), req);
  }

  reclaimArchivedWorktree(req: ArchiveRequest['reclaim']) {
    return serviceRpc.reclaimArchivedWorktreeViaConnect(this.getEndpointConfig(), req);
  }

  listSessions(
    workspaceRootOrInput: string | ListSessionsInput = '',
    projectId = '',
  ): Promise<SessionSummary__Output[]> {
    return serviceRpc.listSessionsViaConnect(
      this.getEndpointConfig(),
      workspaceRootOrInput,
      projectId,
    );
  }

  /** 拉取指定会话的近期消息历史窗口与近期流事件快照。 */
  getSessionSnapshot(
    sessionId: string,
    recentEventLimit = 200,
    recentMessageLimit = 0,
  ): Promise<GetSessionSnapshotResponse__Output> {
    return serviceRpc.getSessionSnapshotViaConnect(
      this.getEndpointConfig(),
      sessionId,
      recentEventLimit,
      recentMessageLimit,
    );
  }

  clearSessionRecap(sessionId: string): Promise<void> {
    return serviceRpc.clearSessionRecapViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 按需立即生成或刷新指定主对话的回顾（`design/0067`）。 */
  refreshSessionRecap(sessionId: string): Promise<RefreshSessionRecapResponse__Output> {
    return serviceRpc.refreshSessionRecapViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 按需重新生成指定主对话的候选标题，不直接写入（`design/0067`）。 */
  regenerateSessionTitle(sessionId: string): Promise<RegenerateSessionTitleResponse__Output> {
    return serviceRpc.regenerateSessionTitleViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 按需生成指定主对话的智能标签候选，不直接写入（`design/0067`）。 */
  suggestSessionTags(sessionId: string): Promise<SuggestSessionTagsResponse__Output> {
    return serviceRpc.suggestSessionTagsViaConnect(this.getEndpointConfig(), sessionId);
  }

  getComposerDraft(draftKey: string): Promise<ComposerDraft__Output | null> {
    return serviceRpc.getComposerDraftViaConnect(this.getEndpointConfig(), draftKey);
  }

  upsertComposerDraft(draft: ComposerDraftInput): Promise<ComposerDraft__Output | null> {
    return serviceRpc.upsertComposerDraftViaConnect(this.getEndpointConfig(), draft);
  }

  deleteComposerDraft(draftKey: string): Promise<void> {
    return serviceRpc.deleteComposerDraftViaConnect(this.getEndpointConfig(), draftKey);
  }

  /** 读取指定会话持久化的 Right Side 协作布局状态（`design/0063`）。 */
  getSessionRightSideState(sessionId: string): Promise<SessionRightSideRecordDto | null> {
    return serviceRpc.getSessionRightSideStateViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 幂等写入或更新指定会话的 Right Side 协作布局状态（`design/0063`）。 */
  upsertSessionRightSideState(
    input: UpsertSessionRightSideStateInput,
  ): Promise<UpsertSessionRightSideStateResult> {
    return serviceRpc.upsertSessionRightSideStateViaConnect(this.getEndpointConfig(), input);
  }

  /** 幂等删除指定会话的 Right Side 持久化状态（`design/0063`）。 */
  deleteSessionRightSideState(sessionId: string): Promise<void> {
    return serviceRpc.deleteSessionRightSideStateViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 按游标向前分页懒加载指定会话更早期的结构化历史消息。 */
  listSessionMessages(
    sessionId: string,
    beforeSeq: string | number = 0,
    limit = 20,
  ): Promise<ListSessionMessagesResponse__Output> {
    return serviceRpc.listSessionMessagesViaConnect(
      this.getEndpointConfig(),
      sessionId,
      beforeSeq,
      limit,
    );
  }

  /** 删除指定会话及可选 Worktree 清理（删除前先注销对应流订阅避免并发报错）。 */
  deleteSession(req: { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean }): Promise<DeleteSessionResponse__Output> {
    this.root.streamHub.unwatchSession(req.sessionId, this.resolveTargetNodeId());
    return serviceRpc.deleteSessionViaConnect(this.getEndpointConfig(), req);
  }

  /** 启动指定会话的 Connect-Web NDJSON 流式事件消费循环。 */
  async watchSession(sessionId: string, afterSeq: string | number = 0): Promise<{ watching: boolean }> {
    return this.root.streamHub.watchSession(
      sessionId,
      afterSeq,
      this.getEndpointConfig(),
      this.resolveTargetNodeId(),
    );
  }

  /** 中止并清理指定会话的流式监听。 */
  async unwatchSession(sessionId: string): Promise<void> {
    this.root.streamHub.unwatchSession(sessionId, this.resolveTargetNodeId());
  }

  /** 向远端会话发送对话、插话、审批决策或斜杠命令。 */
  sendSessionCommand(req: SendSessionCommandInput): Promise<SendSessionCommandResponse__Output> {
    return serviceRpc.sendSessionCommandViaConnect(this.getEndpointConfig(), req);
  }

  /** 更新远端会话元数据（标题、多选关联项目、标签、置顶态与已读位点）。 */
  updateSessionMetadata(req: UpdateSessionMetadataInput): Promise<SessionSummary__Output> {
    return serviceRpc.updateSessionMetadataViaConnect(this.getEndpointConfig(), req);
  }

  /** 列举远端全局会话标签定义。 */
  listTagDefinitions(): Promise<SessionTagDefinition__Output[]> {
    return serviceRpc.listTagDefinitionsViaConnect(this.getEndpointConfig());
  }

  /** 新建或更新远端全局会话标签定义。 */
  upsertTagDefinition(req: UpsertTagDefinitionInput): Promise<SessionTagDefinition__Output> {
    return serviceRpc.upsertTagDefinitionViaConnect(this.getEndpointConfig(), req);
  }

  /** 删除远端全局会话标签定义。 */
  deleteTagDefinition(tagId: string): Promise<void> {
    return serviceRpc.deleteTagDefinitionViaConnect(this.getEndpointConfig(), tagId);
  }

  /** 单事务批量删除远端全局标签定义并级联解绑对话与项目（`design/0082`）。 */
  batchDeleteTagDefinitions(
    req: BatchDeleteTagDefinitionsInput,
  ): Promise<BatchDeleteTagDefinitionsResult> {
    return serviceRpc.batchDeleteTagDefinitionsViaConnect(this.getEndpointConfig(), req);
  }

  /** 将一个或多个远端源全局标签原子合并至目标保留标签（`design/0082`）。 */
  mergeTagDefinitions(req: MergeTagDefinitionsInput): Promise<MergeTagDefinitionsResult> {
    return serviceRpc.mergeTagDefinitionsViaConnect(this.getEndpointConfig(), req);
  }

  /** 批量为远端多个会话追加或移除全局标签绑定（`design/0082`）。 */
  batchUpdateSessionTags(
    req: BatchUpdateSessionTagsInput,
  ): Promise<BatchUpdateSessionTagsResult> {
    return serviceRpc.batchUpdateSessionTagsViaConnect(this.getEndpointConfig(), req);
  }

  /** 查询远端会话当前可分叉的历史消息锚点列表。 */
  listSessionForkPoints(sessionId: string): Promise<ListSessionForkPointsResponse__Output> {
    return serviceRpc.listSessionForkPointsViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 从指定历史锚点或分支末梢创建平行顶层分叉会话。 */
  forkSession(req: ForkSessionInput): Promise<ForkSessionResponse__Output> {
    return serviceRpc.forkSessionViaConnect(this.getEndpointConfig(), req);
  }

  /** 原位无损回退指定会话轮次（Inclusive）并返回重编辑预填载荷。 */
  rollbackSession(req: RollbackSessionInput): Promise<RollbackSessionResponse__Output> {
    return serviceRpc.rollbackSessionViaConnect(this.getEndpointConfig(), req);
  }

  /** 原位对称恢复最近一次回退的对话轮次与/或工作区文件。 */
  redoSession(req: RedoSessionInput): Promise<RedoSessionResponse__Output> {
    return serviceRpc.redoSessionViaConnect(this.getEndpointConfig(), req);
  }

  /** 查询会话各轮次检查点摘要与外部手改状态。 */
  listTurnCheckpoints(req: ListTurnCheckpointsInput): Promise<ListTurnCheckpointsResponse__Output> {
    return serviceRpc.listTurnCheckpointsViaConnect(this.getEndpointConfig(), req);
  }

  getTurnCheckpointDetail(
    req: GetTurnCheckpointDetailInput,
  ): Promise<GetTurnCheckpointDetailResponse__Output> {
    return serviceRpc.getTurnCheckpointDetailViaConnect(this.getEndpointConfig(), req);
  }

  /** 查询指定轮次检查点相对当前实时工作区文件的 Unified Diff 对比。 */
  getTurnCheckpointDiff(
    req: GetTurnCheckpointDiffInput,
  ): Promise<GetTurnCheckpointDiffResponse__Output> {
    return serviceRpc.getTurnCheckpointDiffViaConnect(this.getEndpointConfig(), req);
  }

  /** 准备跨渠道对话接续预览、接收方披露与双侧预算评估。 */
  prepareContinuation(
    req: PrepareContinuationInput,
  ): Promise<PrepareContinuationResponse__Output> {
    return serviceRpc.prepareContinuationViaConnect(this.getEndpointConfig(), req);
  }

  /** 分页读取跨渠道对话接续净化后历史预览正文。 */
  readContinuationPreview(
    req: ReadContinuationPreviewInput,
  ): Promise<ReadContinuationPreviewResponse__Output> {
    return serviceRpc.readContinuationPreviewViaConnect(this.getEndpointConfig(), req);
  }

  /** 发起远端跨渠道对话接续流式摘要生成请求。 */
  async generateContinuationSummaryStart(
    req: GenerateContinuationSummaryInput,
    requestId?: string,
  ): Promise<{ requestId: string }> {
    return this.root.streamHub.startGenerateContinuationSummaryStream(
      req,
      this.getEndpointConfig(),
      requestId,
      this.resolveTargetNodeId(),
    );
  }

  /** 中止指定 `requestId` 对应的远端流式摘要生成请求。 */
  async generateContinuationSummaryCancel(requestId: string): Promise<void> {
    this.root.streamHub.cancelGenerateContinuationSummaryStream(requestId);
  }

  /** 最终显式确认后提交跨渠道对话接续。 */
  commitContinuation(
    req: CommitContinuationInput,
  ): Promise<CommitContinuationResponse__Output> {
    return serviceRpc.commitContinuationViaConnect(this.getEndpointConfig(), req);
  }

  /** 查询指定跨渠道接续操作实时状态。 */
  getContinuation(req: GetContinuationInput): Promise<GetContinuationResponse__Output> {
    return serviceRpc.getContinuationViaConnect(this.getEndpointConfig(), req);
  }

  /** 取消未提交接续预览或由用户显式结束核对态释放发送权。 */
  cancelContinuation(
    req: CancelContinuationInput,
  ): Promise<CancelContinuationResponse__Output> {
    return serviceRpc.cancelContinuationViaConnect(this.getEndpointConfig(), req);
  }

  /** 按 clientCmdId 查询权威命令受理与执行状态（BUG 0106）。 */
  getSessionCommandResult(
    req: GetSessionCommandResultInput,
  ): Promise<GetSessionCommandResultResponse__Output> {
    return serviceRpc.getSessionCommandResultViaConnect(this.getEndpointConfig(), req);
  }

  /** 在远端工作区创建交互式 PTY 终端后台任务。 */
  createUserTerminal(req: { workspaceRoot: string; shell?: string; cols: number; rows: number; title?: string }): Promise<BackgroundTaskSummary__Output> {
    return serviceRpc.createUserTerminalViaConnect(this.getEndpointConfig(), req);
  }

  /** 列出符合条件的受管后台任务与 PTY 终端。 */
  listBackgroundTasks(req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
    includeHistorical?: boolean;
    includeAutomations?: boolean;
  }): Promise<BackgroundTaskSummary__Output[]> {
    return serviceRpc.listBackgroundTasksViaConnect(this.getEndpointConfig(), req);
  }

  /** 读取指定远端后台任务的历史日志分片与结构化时间线事件。 */
  getBackgroundTaskHistory(
    req: BackgroundTaskHistoryQuery,
  ): Promise<SerializedBackgroundTaskHistory> {
    return serviceRpc.getBackgroundTaskHistoryViaConnect(this.getEndpointConfig(), req);
  }

  /** 删除指定远端已结束后台任务的历史持久化记录与本地日志。 */
  deleteBackgroundTaskHistory(
    taskId: string,
  ): Promise<DeleteBackgroundTaskHistoryResponse__Output> {
    this.root.streamHub.unwatchBackground(taskId, this.resolveTargetNodeId());
    return serviceRpc.deleteBackgroundTaskHistoryViaConnect(this.getEndpointConfig(), taskId);
  }

  /** 在远端会话或工作区目录启动单命令 PTY 快捷终端（`design/0104`）。 */
  runQuickShell(req: RunQuickShellInput): Promise<RunQuickShellResponse__Output> {
    return serviceRpc.runQuickShellViaConnect(this.getEndpointConfig(), req);
  }

  /** 分页或按关键字检索远端快捷终端清洗后的完整输出文本（`design/0104`）。 */
  getQuickShellTranscript(
    req: GetQuickShellTranscriptInput,
  ): Promise<GetQuickShellTranscriptResponse__Output> {
    return serviceRpc.getQuickShellTranscriptViaConnect(this.getEndpointConfig(), req);
  }

  /** 注册指定后台任务流的中止控制句柄。 */
  async watchBackground(taskId: string, afterOffset: string | number = 0): Promise<{ watching: boolean }> {
    return this.root.streamHub.watchBackground(
      taskId,
      afterOffset,
      this.getEndpointConfig(),
      false,
      this.resolveTargetNodeId(),
    );
  }

  /** 取消并释放指定后台任务的中止控制句柄。 */
  async unwatchBackground(taskId: string): Promise<void> {
    this.root.streamHub.unwatchBackground(taskId, this.resolveTargetNodeId());
  }

  /** 向远端 PTY 终端写入标准输入数据（自动将二进制字节解码为 UTF-8）。 */
  writePtyInput(taskId: string, data: string | Uint8Array): Promise<ControlBackgroundResponse__Output> {
    return serviceRpc.writePtyInputViaConnect(this.getEndpointConfig(), taskId, data);
  }

  /** 调整远端 PTY 终端行列尺寸。 */
  resizePty(taskId: string, cols: number, rows: number): Promise<ControlBackgroundResponse__Output> {
    return serviceRpc.resizePtyViaConnect(this.getEndpointConfig(), taskId, cols, rows);
  }

  /** 声明接管远端 PTY 视口所有权并同步视口尺寸。 */
  claimViewport(taskId: string, cols: number, rows: number): Promise<ControlBackgroundResponse__Output> {
    return serviceRpc.claimViewportViaConnect(this.getEndpointConfig(), taskId, cols, rows);
  }

  /** 终止指定的远端后台任务或 PTY 终端进程。 */
  killBackgroundTask(taskId: string, force = false): Promise<ControlBackgroundResponse__Output> {
    return serviceRpc.killBackgroundTaskViaConnect(this.getEndpointConfig(), taskId, force);
  }

  /** 检索远端工作区中的 `@` 引用候选文件列表。 */
  completeMention(workspaceRoot: string, query: string, limit = 20): Promise<MentionCandidate__Output[]> {
    return serviceRpc.completeMentionViaConnect(this.getEndpointConfig(), workspaceRoot, query, limit);
  }

  /** 查询远端工作区的 Git 状态摘要。 */
  getGitStatus(workspaceRoot: string): Promise<GetGitStatusResponse__Output> {
    return serviceRpc.getGitStatusViaConnect(this.getEndpointConfig(), workspaceRoot);
  }

  /** 列出远端工作区所属仓库的全部 Git Worktree。 */
  listWorktrees(workspaceRoot: string): Promise<WorktreeInfo__Output[]> {
    return serviceRpc.listWorktreesViaConnect(this.getEndpointConfig(), workspaceRoot);
  }

  /** 列出远端工作区、会话或虚拟项目可用的 Agent 技能清单。 */
  listSkills(workspaceRootOrInput: string | ListSkillsInput): Promise<SkillInfo__Output[]> {
    return serviceRpc.listSkillsViaConnect(this.getEndpointConfig(), workspaceRootOrInput);
  }

  /** 列出指定会话上下文内可用的斜杠命令清单。 */
  listCommands(sessionId: string): Promise<SlashCommandInfo__Output[]> {
    return serviceRpc.listCommandsViaConnect(this.getEndpointConfig(), sessionId);
  }

  /** 为远端工作区创建隔离 Git Worktree。 */
  createWorktree(req: CreateWorktreeInput): Promise<WorktreeInfo__Output> {
    return serviceRpc.createWorktreeViaConnect(this.getEndpointConfig(), req);
  }

  /** 移除远端工作区关联的非主 Git Worktree。 */
  removeWorktree(req: RemoveWorktreeInput): Promise<boolean> {
    return serviceRpc.removeWorktreeViaConnect(this.getEndpointConfig(), req);
  }

  /** 拉取指定文件的 Unified Diff。 */
  getFileDiff(req: GetFileDiffInput): Promise<GetFileDiffResponse__Output> {
    return serviceRpc.getFileDiffViaConnect(this.getEndpointConfig(), req);
  }

  /** 拉取指定文件双侧（或未合并冲突三阶段）完整 UTF-8 原文与元信息（`design/0103`）。 */
  getFileDiffContents(
    req: GetFileDiffContentsInput,
  ): Promise<GetFileDiffContentsResponse__Output> {
    return serviceRpc.getFileDiffContentsViaConnect(this.getEndpointConfig(), req);
  }

  /** 分页查询远端工作区 Git 只读提交历史与可选引用候选（`design/0070`）。 */
  listGitCommits(req: ListGitCommitsInput): Promise<ListGitCommitsResponse__Output> {
    return serviceRpc.listGitCommitsViaConnect(this.getEndpointConfig(), req);
  }

  /** 查询远端提交的完整元信息与变更文件清单（`design/0070`）。 */
  getGitCommitDetail(
    req: GetGitCommitDetailInput,
  ): Promise<GetGitCommitDetailResponse__Output> {
    return serviceRpc.getGitCommitDetailViaConnect(this.getEndpointConfig(), req);
  }

  /** 拉取远端提交内单个文件的 Unified Diff（`design/0070`）。 */
  getGitCommitFileDiff(
    req: GetGitCommitFileDiffInput,
  ): Promise<GetFileDiffResponse__Output> {
    return serviceRpc.getGitCommitFileDiffViaConnect(this.getEndpointConfig(), req);
  }

  /** 暂存或取消暂存远端工作区文件。 */
  stageWorkspaceFiles(req: StageWorkspaceFilesInput): Promise<StageWorkspaceFilesResponse__Output> {
    return serviceRpc.stageWorkspaceFilesViaConnect(this.getEndpointConfig(), req);
  }

  /** 丢弃/回滚远端工作区指定文件修改。 */
  discardWorkspaceFiles(
    req: DiscardWorkspaceFilesInput,
  ): Promise<DiscardWorkspaceFilesResponse__Output> {
    return serviceRpc.discardWorkspaceFilesViaConnect(this.getEndpointConfig(), req);
  }

  /** 提交远端工作区已暂存变更。 */
  commitWorkspaceChanges(
    req: CommitWorkspaceChangesInput,
  ): Promise<CommitWorkspaceChangesResponse__Output> {
    return serviceRpc.commitWorkspaceChangesViaConnect(this.getEndpointConfig(), req);
  }

  /** 基于已暂存非敏感 Diff 生成提交说明草稿（内置高阶能力优先、插件协同，`design/0067`）。 */
  suggestCommitMessage(
    req: SuggestCommitMessageInput,
  ): Promise<SuggestCommitMessageResponse__Output> {
    return serviceRpc.suggestCommitMessageViaConnect(this.getEndpointConfig(), req);
  }

  /** 按层读取远端工作区目录条目。 */
  listDirectory(req: ListDirectoryInput): Promise<ListDirectoryResponse__Output> {
    return serviceRpc.listDirectoryViaConnect(this.getEndpointConfig(), req);
  }

  /** 安全读取远端工作区文件正文或白名单图片内容。 */
  readWorkspaceFile(req: ReadWorkspaceFileInput): Promise<ReadWorkspaceFileResult> {
    return serviceRpc.readWorkspaceFileViaConnect(this.getEndpointConfig(), req);
  }

  /** 在远端工作区边界内安全写回文本文件。 */
  writeWorkspaceFile(req: WriteWorkspaceFileInput): Promise<WriteWorkspaceFileResult> {
    return serviceRpc.writeWorkspaceFileViaConnect(this.getEndpointConfig(), req);
  }

  /** 在受控只读预览语义下读取远端工作区之外的常规外部文件。 */
  readExternalFile(req: ReadExternalFileInput): Promise<ReadExternalFileResult> {
    return serviceRpc.readExternalFileViaConnect(this.getEndpointConfig(), req);
  }

  /** 注册远端工作区展开目录变更监听。 */
  watchWorkspaceDirs(req: WatchWorkspaceDirsInput): Promise<WatchWorkspaceDirsResponse__Output> {
    return serviceRpc.watchWorkspaceDirsViaConnect(this.getEndpointConfig(), req);
  }

  /** 更新远端会话动态技能开关并返回最新生效快照。 */
  updateSessionSkills(req: UpdateSessionSkillsInput): Promise<UpdateSessionSkillsResult> {
    return serviceRpc.updateSessionSkillsViaConnect(this.getEndpointConfig(), req);
  }

  /** 纯 Web 运行时受浏览器沙盒限制无法获取本地磁盘绝对路径，始终返回空串。 */
  getPathForFile(_file: unknown): string {
    return '';
  }

  /** 只读预览指定已发现技能的 `SKILL.md` 正文与参考资料清单。 */
  readSkillContent(req: ReadSkillContentInput): Promise<ReadSkillContentResponse__Output> {
    return serviceRpc.readSkillContentViaConnect(this.getEndpointConfig(), req);
  }

  /** 只读扫描远端宿主机与工作区未托管的 `SKILL.md` 技能候选列表。 */
  scanLocalSkills(req?: ScanLocalSkillsInput): Promise<ScanLocalSkillsResult> {
    return serviceRpc.scanLocalSkillsViaConnect(this.getEndpointConfig(), req);
  }

  /** 从 Git 仓库或本地目录安全导入托管技能至远端节点。 */
  importSkill(req: ImportSkillInput): Promise<ImportSkillResult> {
    return serviceRpc.importSkillViaConnect(this.getEndpointConfig(), req);
  }

  /** 获取脱敏后的远端守护进程配置摘要。 */
  getConfigSummary(): Promise<GetConfigSummaryResponse__Output> {
    return serviceRpc.getConfigSummaryViaConnect(this.getEndpointConfig());
  }

  /** 更新远端全局默认模型、思考深度与 Bamboo 平台内置高阶能力配置。 */
  updateSettings(req: UpdateSettingsInput): Promise<GetConfigSummaryResponse__Output> {
    return serviceRpc.updateSettingsViaConnect(this.getEndpointConfig(), req);
  }

  /** 新增或更新远端模型服务商端点与模型列表配置。 */
  upsertModelProvider(req: UpsertModelProviderInput): Promise<ModelProviderSummary__Output> {
    return serviceRpc.upsertModelProviderViaConnect(this.getEndpointConfig(), req);
  }

  /** 删除远端指定模型服务商及其关联凭据。 */
  deleteModelProvider(req: DeleteModelProviderInput): Promise<DeleteModelProviderResponse__Output> {
    return serviceRpc.deleteModelProviderViaConnect(this.getEndpointConfig(), req);
  }

  /** Write-Only 单向写入远端模型服务商凭据。 */
  setProviderAuth(req: SetProviderAuthInput): Promise<SetProviderAuthResponse__Output> {
    return serviceRpc.setProviderAuthViaConnect(this.getEndpointConfig(), req);
  }

  /** 清除远端指定模型服务商已保存凭据。 */
  deleteProviderAuth(req: DeleteProviderAuthInput): Promise<DeleteProviderAuthResponse__Output> {
    return serviceRpc.deleteProviderAuthViaConnect(this.getEndpointConfig(), req);
  }

  /** 按协议方言发起远端服务商连通测速（支持草稿内存试测）。 */
  testProviderConnection(
    req: TestProviderConnectionInput,
  ): Promise<TestProviderConnectionResponse__Output> {
    return serviceRpc.testProviderConnectionViaConnect(this.getEndpointConfig(), req);
  }

  /** 对远端已配置高阶能力模型发起最小真实 Complete 试测（`design/0067`）。 */
  testCapabilityModel(
    req?: TestCapabilityModelInput,
  ): Promise<TestCapabilityModelResponse__Output> {
    return serviceRpc.testCapabilityModelViaConnect(this.getEndpointConfig(), req);
  }

  /** 读取远端平台内置高阶能力实时状态与最近 20 条脱敏调用记录（`design/0067`）。 */
  getPlatformAICapabilityStatus(): Promise<GetPlatformAICapabilityStatusResponse__Output> {
    return serviceRpc.getPlatformAICapabilityStatusViaConnect(this.getEndpointConfig());
  }

  /** 按协议方言在线拉取远端服务商可用模型列表。 */
  fetchProviderModels(
    req: FetchProviderModelsInput,
  ): Promise<FetchProviderModelsResponse__Output> {
    return serviceRpc.fetchProviderModelsViaConnect(this.getEndpointConfig(), req);
  }

  /** 获取远端内置预置服务商模板清单。 */
  listProviderPresets(): Promise<ProviderPreset__Output[]> {
    return serviceRpc.listProviderPresetsViaConnect(this.getEndpointConfig());
  }

  /** 批量解析模型上下文窗、模态与能力元信息；旧版守护进程不支持时安全降级为空结果。 */
  resolveModelMetadata(req: ResolveModelMetadataInput): Promise<ResolveModelMetadataResponse__Output> {
    return serviceRpc.resolveModelMetadataViaConnect(
      this.getEndpointConfig(),
      this.unimplementedResolveMetadataHosts,
      req,
    );
  }

  /** 更新远端节点指定执行引擎（Harness）的非敏感配置项（含隔离模式切换）。 */
  updateHarnessConfig(req: UpdateHarnessConfigInput): Promise<HarnessConfigSummary__Output> {
    return serviceRpc.updateHarnessConfigViaConnect(this.getEndpointConfig(), req);
  }

  /** 列举远端节点指定外部引擎全部多账号列表（`design/0068`）。 */
  listHarnessAccounts(
    req: import('@shared/types/index').ListHarnessAccountsInput,
  ): Promise<import('@shared/types/index').ListHarnessAccountsResponse__Output> {
    return serviceRpc.listHarnessAccountsViaConnect(this.getEndpointConfig(), req);
  }

  /** 为远端节点外部引擎新建独立受管账号（`design/0068`）。 */
  createHarnessAccount(
    req: import('@shared/types/index').CreateHarnessAccountInput,
  ): Promise<import('@shared/types/index').CreateHarnessAccountResponse__Output> {
    return serviceRpc.createHarnessAccountViaConnect(this.getEndpointConfig(), req);
  }

  /** 增量更新远端节点外部引擎账号配置（`design/0068`）。 */
  updateHarnessAccount(
    req: import('@shared/types/index').UpdateHarnessAccountInput,
  ): Promise<import('@shared/types/index').UpdateHarnessAccountResponse__Output> {
    return serviceRpc.updateHarnessAccountViaConnect(this.getEndpointConfig(), req);
  }

  /** 删除远端节点外部引擎受管账号（`design/0068`）。 */
  deleteHarnessAccount(
    req: import('@shared/types/index').DeleteHarnessAccountInput,
  ): Promise<import('@shared/types/index').DeleteHarnessAccountResponse__Output> {
    return serviceRpc.deleteHarnessAccountViaConnect(this.getEndpointConfig(), req);
  }

  /** 切换远端节点外部引擎默认建会账号（`design/0068`）。 */
  setDefaultHarnessAccount(
    req: import('@shared/types/index').SetDefaultHarnessAccountInput,
  ): Promise<import('@shared/types/index').SetDefaultHarnessAccountResponse__Output> {
    return serviceRpc.setDefaultHarnessAccountViaConnect(this.getEndpointConfig(), req);
  }

  /** 读取远端节点外部引擎原生第三方模型配置（BUG 0160）。 */
  getHarnessThirdPartyModels(
    req: import('@shared/types/index').GetHarnessThirdPartyModelsInput,
  ): Promise<import('@shared/types/index').GetHarnessThirdPartyModelsResponse__Output> {
    return serviceRpc.getHarnessThirdPartyModelsViaConnect(this.getEndpointConfig(), req);
  }

  /** 双向同步写回远端节点外部引擎原生第三方模型配置（BUG 0160）。 */
  saveHarnessThirdPartyModels(
    req: import('@shared/types/index').SaveHarnessThirdPartyModelsInput,
  ): Promise<import('@shared/types/index').SaveHarnessThirdPartyModelsResponse__Output> {
    return serviceRpc.saveHarnessThirdPartyModelsViaConnect(this.getEndpointConfig(), req);
  }

  /** 在远端节点标准模型目录缓存中检索与计算推荐映射候选（`design/0069`）。 */
  searchModelCatalog(
    req: import('@shared/types/index').SearchModelCatalogInput,
  ): Promise<import('@shared/types/index').SearchModelCatalogResponse__Output> {
    return serviceRpc.searchModelCatalogViaConnect(this.getEndpointConfig(), req);
  }

  /** 聚合返回远端节点各引擎未识别上下文模型与已登记映射台账（`design/0069`）。 */
  listModelRegistryOverview(): Promise<
    import('@shared/types/index').ListModelRegistryOverviewResponse__Output
  > {
    return serviceRpc.listModelRegistryOverviewViaConnect(this.getEndpointConfig());
  }

  /** 新增或更新远端节点模型上下文/标准目录映射绑定（`design/0069`）。 */
  upsertModelCatalogBinding(
    req: import('@shared/types/index').UpsertModelCatalogBindingInput,
  ): Promise<import('@shared/types/index').UpsertModelCatalogBindingResponse__Output> {
    return serviceRpc.upsertModelCatalogBindingViaConnect(this.getEndpointConfig(), req);
  }

  /** 移除远端节点指定模型上下文/标准目录映射绑定（`design/0069`）。 */
  deleteModelCatalogBinding(
    req: import('@shared/types/index').DeleteModelCatalogBindingInput,
  ): Promise<import('@shared/types/index').DeleteModelCatalogBindingResponse__Output> {
    return serviceRpc.deleteModelCatalogBindingViaConnect(this.getEndpointConfig(), req);
  }

  /** 新增或更新远端节点自定义外部编码助手（脱敏仅回传 envKeys）。 */
  upsertCustomAcpProvider(
    req: import('@shared/types/index').UpsertCustomAcpProviderInput,
  ): Promise<import('@shared/types/index').CustomAcpProviderSummary__Output> {
    return serviceRpc.upsertCustomAcpProviderViaConnect(this.getEndpointConfig(), req);
  }

  /** 删除远端节点指定自定义外部编码助手。 */
  deleteCustomAcpProvider(
    req: import('@shared/types/index').DeleteCustomAcpProviderInput,
  ): Promise<import('@shared/types/index').DeleteCustomAcpProviderResponse__Output> {
    return serviceRpc.deleteCustomAcpProviderViaConnect(this.getEndpointConfig(), req);
  }

  /** 列举远端节点全部 MCP 服务器实时连通态与工具摘要。 */
  listMcpServers(): Promise<McpServerSummaryDto[]> {
    return serviceRpc.listMcpServersViaConnect(this.getEndpointConfig());
  }

  /** 新增或局部更新远端自定义 MCP 服务器配置。 */
  upsertMcpServer(req: UpsertMcpServerInput): Promise<McpServerSummaryDto> {
    return serviceRpc.upsertMcpServerViaConnect(this.getEndpointConfig(), req);
  }

  /** 删除远端自定义 MCP 服务器配置。 */
  deleteMcpServer(req: DeleteMcpServerInput): Promise<DeleteMcpServerResult> {
    return serviceRpc.deleteMcpServerViaConnect(this.getEndpointConfig(), req);
  }

  /** 启停远端自定义 MCP 服务器。 */
  setMcpServerEnabled(req: SetMcpServerEnabledInput): Promise<McpServerSummaryDto> {
    return serviceRpc.setMcpServerEnabledViaConnect(this.getEndpointConfig(), req);
  }

  /** 触发远端指定 MCP 服务器强制重连与工具重载。 */
  reconnectMcpServer(name: string): Promise<McpServerSummaryDto> {
    return serviceRpc.reconnectMcpServerViaConnect(this.getEndpointConfig(), name);
  }

  /** 探测远端节点宿主机操作系统代理快照（`design/0089`）。 */
  detectSystemProxy(req?: DetectSystemProxyInput): Promise<DetectSystemProxyResponseDto> {
    return serviceRpc.detectSystemProxyViaConnect(this.getEndpointConfig(), req);
  }

  /** 通过远端节点网络栈验证代理或草稿连通性（`design/0089`）。 */
  testNetworkProxy(req?: TestNetworkProxyInput): Promise<TestNetworkProxyResponseDto> {
    return serviceRpc.testNetworkProxyViaConnect(this.getEndpointConfig(), req);
  }

  /** 获取远端节点身份与公钥指纹摘要。 */
  getIdentity(): Promise<GetIdentityResponse__Output> {
    return serviceRpc.getIdentityViaConnect(this.getEndpointConfig());
  }

  /** 获取远端节点诊断自检结果。 */
  getDiagnostics(): Promise<GetDiagnosticsResponse__Output> {
    return serviceRpc.getDiagnosticsViaConnect(this.getEndpointConfig());
  }

  /** 解析链接预览卡片；服务端返回 404/501 时按主机维度缓存降级标记。 */
  previewLink(req: PreviewLinkInput): Promise<PreviewLinkResult> {
    return pluginRpc.previewLinkViaConnect(this.getEndpointConfig(), this.unimplementedPreviewHosts, req);
  }

  /** 列出插件信息列表；未连接或未实现时安全降级为空结果。 */
  listPlugins(req?: ListPluginsInput): Promise<ListPluginsResult> {
    return pluginRpc.listPluginsViaConnect(this.getEndpointConfig(), req);
  }

  /** 批量评估需守护进程参与的插件激活态规则与可选动态检查（支持 `req.nodeId` 定向路由，`design/0102`）。 */
  evaluatePluginActivations(
    req: EvaluatePluginActivationsInput,
  ): Promise<EvaluatePluginActivationsResult> {
    const endpoint = req.nodeId?.trim()
      ? this.root.getEndpointConfigForNode(req.nodeId.trim())
      : this.getEndpointConfig();
    return pluginRpc.evaluatePluginActivationsViaConnect(endpoint, req);
  }

  /** 更新插件的信任、启用开关与已授予权限集合。 */
  setPluginTrust(req: SetPluginTrustInput): Promise<PluginInfoDto> {
    return pluginRpc.setPluginTrustViaConnect(this.getEndpointConfig(), req);
  }

  /** 读取受信任插件沙盒内的静态资源。 */
  readPluginAsset(req: ReadPluginAssetInput): Promise<ReadPluginAssetResult> {
    return pluginRpc.readPluginAssetViaConnect(this.getEndpointConfig(), req);
  }

  /** 安全只读预览已安装完整插件包内的文档文件。 */
  readPluginBundleFile(req: ReadPluginBundleFileInput): Promise<ReadPluginBundleFileResult> {
    return pluginRpc.readPluginBundleFileViaConnect(this.getEndpointConfig(), req);
  }

  /** 获取插件声明式 SDUI 视图文档或增量补丁。 */
  getPluginView(req: GetPluginViewInput): Promise<GetPluginViewResult> {
    return pluginRpc.getPluginViewViaConnect(this.getEndpointConfig(), req);
  }

  /** 按需拉取插件大载荷切片数据并支持 `knownEtag` 304 零重传协商。 */
  queryPluginData(req: QueryPluginDataInput): Promise<QueryPluginDataResult> {
    const endpoint = req.nodeId?.trim()
      ? this.root.getEndpointConfigForNode(req.nodeId.trim())
      : this.getEndpointConfig();
    return pluginRpc.queryPluginDataViaConnect(endpoint, req);
  }

  /** 执行插件 SDUI 视图中的显式交互动作。 */
  invokePluginAction(req: InvokePluginActionInput): Promise<InvokePluginActionResult> {
    return pluginRpc.invokePluginActionViaConnect(this.getEndpointConfig(), req);
  }

  /** 聚合工作区或会话已启用的看板插件状态条目；未连接或异常时返回空数组。 */
  listPluginBoardStatus(
    reqOrWorkspaceRoot?: ListPluginBoardStatusInput,
  ): Promise<PluginBoardStatusItemDto[]> {
    const explicitNodeId =
      reqOrWorkspaceRoot && typeof reqOrWorkspaceRoot === 'object'
        ? reqOrWorkspaceRoot.nodeId?.trim()
        : undefined;
    const endpoint = explicitNodeId
      ? this.root.getEndpointConfigForNode(explicitNodeId)
      : this.getEndpointConfig();
    return pluginRpc.listPluginBoardStatusViaConnect(endpoint, reqOrWorkspaceRoot);
  }

  /** 将插件实体登记或置顶至会话实况看板「状态」分组。 */
  trackPluginBoardStatus(
    req: TrackPluginBoardStatusInput,
  ): Promise<TrackPluginBoardStatusResult> {
    const endpoint = req.nodeId?.trim()
      ? this.root.getEndpointConfigForNode(req.nodeId.trim())
      : this.getEndpointConfig();
    return pluginRpc.trackPluginBoardStatusViaConnect(endpoint, req);
  }

  /** 从会话实况看板「状态」分组取消登记指定条目。 */
  untrackPluginBoardStatus(
    req: UntrackPluginBoardStatusInput,
  ): Promise<UntrackPluginBoardStatusResult> {
    const endpoint = req.nodeId?.trim()
      ? this.root.getEndpointConfigForNode(req.nodeId.trim())
      : this.getEndpointConfig();
    return pluginRpc.untrackPluginBoardStatusViaConnect(endpoint, req);
  }

  scanLocalExternalPlugins(
    req?: ScanLocalExternalPluginsInput,
  ): Promise<ScanLocalExternalPluginsResult> {
    return pluginRpc.scanLocalExternalPluginsViaConnect(this.getEndpointConfig(), req);
  }

  inspectExternalPlugin(req: InspectExternalPluginInput): Promise<ExternalPluginInspectionDto> {
    return pluginRpc.inspectExternalPluginViaConnect(this.getEndpointConfig(), req);
  }

  installExternalPlugin(req: InstallExternalPluginInput): Promise<InstallExternalPluginResult> {
    return pluginRpc.installExternalPluginViaConnect(this.getEndpointConfig(), req);
  }

  updateImportedPlugin(req: UpdateImportedPluginInput): Promise<UpdateImportedPluginResult> {
    return pluginRpc.updateImportedPluginViaConnect(this.getEndpointConfig(), req);
  }

  uninstallPlugin(req: UninstallPluginInput): Promise<UninstallPluginResult> {
    return pluginRpc.uninstallPluginViaConnect(this.getEndpointConfig(), req);
  }

  browserImportCookies(
    cookies: readonly DaemonBrowserCookieEntry[],
    source?: string,
  ): Promise<DaemonBrowserImportCookiesResult> {
    return pluginRpc.browserImportCookiesViaConnect(this.getEndpointConfig(), cookies, source);
  }

  listMarketSources(req?: ListMarketSourcesInput): Promise<ListMarketSourcesResult> {
    return pluginRpc.listMarketSourcesViaConnect(this.getEndpointConfig(), req);
  }

  upsertMarketSource(req: UpsertMarketSourceInput): Promise<MarketSourceInfoDto> {
    return pluginRpc.upsertMarketSourceViaConnect(this.getEndpointConfig(), req);
  }

  removeMarketSource(req: RemoveMarketSourceInput): Promise<RemoveMarketSourceResult> {
    return pluginRpc.removeMarketSourceViaConnect(this.getEndpointConfig(), req);
  }

  searchMarket(req?: SearchMarketInput): Promise<SearchMarketResult> {
    return pluginRpc.searchMarketViaConnect(this.getEndpointConfig(), req);
  }

  getMarketItem(req: GetMarketItemInput): Promise<MarketListingDetailDto> {
    return pluginRpc.getMarketItemViaConnect(this.getEndpointConfig(), req);
  }

  inspectMarketItem(req: InspectMarketItemInput): Promise<MarketInspectionDto> {
    return pluginRpc.inspectMarketItemViaConnect(this.getEndpointConfig(), req);
  }

  installMarketItem(req: InstallMarketItemInput): Promise<InstallMarketItemResult> {
    return pluginRpc.installMarketItemViaConnect(this.getEndpointConfig(), req);
  }

  checkMarketUpdates(req?: CheckMarketUpdatesInput): Promise<CheckMarketUpdatesResult> {
    return pluginRpc.checkMarketUpdatesViaConnect(this.getEndpointConfig(), req);
  }

  listPendingPluginApprovals(
    req?: ListPendingPluginApprovalsInput,
  ): Promise<ListPendingPluginApprovalsResult> {
    return pluginRpc.listPendingPluginApprovalsViaConnect(this.getEndpointConfig(), req);
  }

  resolvePluginApproval(req: ResolvePluginApprovalInput): Promise<ResolvePluginApprovalResult> {
    return pluginRpc.resolvePluginApprovalViaConnect(this.getEndpointConfig(), req);
  }

  listPluginSlashCommands(
    req?: ListPluginSlashCommandsInput,
  ): Promise<ListPluginSlashCommandsResult> {
    return pluginRpc.listPluginSlashCommandsViaConnect(this.getEndpointConfig(), req);
  }

  invokePluginSlashCommand(
    req: InvokePluginSlashCommandInput,
  ): Promise<InvokePluginSlashCommandResult> {
    return pluginRpc.invokePluginSlashCommandViaConnect(this.getEndpointConfig(), req);
  }

  completePluginMention(req: CompletePluginMentionInput): Promise<CompletePluginMentionResult> {
    return pluginRpc.completePluginMentionViaConnect(this.getEndpointConfig(), req);
  }

  resolvePluginMention(req: ResolvePluginMentionInput): Promise<ResolvePluginMentionResult> {
    return pluginRpc.resolvePluginMentionViaConnect(this.getEndpointConfig(), req);
  }

  suggestPluginCommitMessage(
    req: SuggestPluginCommitMessageInput,
  ): Promise<SuggestPluginCommitMessageResult> {
    return pluginRpc.suggestPluginCommitMessageViaConnect(this.getEndpointConfig(), req);
  }

  getPluginSecretStatus(req: GetPluginSecretStatusInput): Promise<GetPluginSecretStatusResult> {
    return pluginRpc.getPluginSecretStatusViaConnect(this.getEndpointConfig(), req);
  }

  setPluginSecrets(req: SetPluginSecretsInput): Promise<SetPluginSecretsResult> {
    return pluginRpc.setPluginSecretsViaConnect(this.getEndpointConfig(), req);
  }

  rescanMarketplaceCapabilities(
    req?: RescanMarketplaceCapabilitiesInput,
  ): Promise<RescanMarketplaceCapabilitiesResult> {
    return pluginRpc.rescanMarketplaceCapabilitiesViaConnect(this.getEndpointConfig(), req);
  }

  setExternalCapabilityDecision(
    req: SetExternalCapabilityDecisionInput,
  ): Promise<SetExternalCapabilityDecisionResult> {
    return pluginRpc.setExternalCapabilityDecisionViaConnect(this.getEndpointConfig(), req);
  }

  /** 流式分片读取受信任插件沙盒内的大体积静态资产（`design/0091`）。 */
  readPluginAssetChunk(req: ReadPluginAssetChunkInput): Promise<ReadPluginAssetChunkResult> {
    const endpoint = req.nodeId?.trim()
      ? this.root.getEndpointConfigForNode(req.nodeId.trim())
      : this.getEndpointConfig();
    return pluginRpc.readPluginAssetChunkViaConnect(endpoint, req);
  }

  /** 向归属守护进程上报插件独立窗口脱敏状态快照（`design/0091`）。 */
  reportPluginWindowState(
    req: ReportPluginWindowStateInput,
  ): Promise<ReportPluginWindowStateResult> {
    const endpoint = req.nodeId?.trim()
      ? this.root.getEndpointConfigForNode(req.nodeId.trim())
      : this.getEndpointConfig();
    const prefs = readPreferencesFromStorage();
    return pluginRpc.reportPluginWindowStateViaConnect(endpoint, {
      ...req,
      clientId: req.clientId?.trim() || prefs.clientId,
    });
  }

  openPluginWindow(_req: OpenPluginWindowInput): Promise<OpenPluginWindowResult> {
    return Promise.resolve({ ok: false, errorReason: 'UNSUPPORTED' });
  }

  updatePluginWindow(_req: UpdatePluginWindowInput): Promise<UpdatePluginWindowResult> {
    return Promise.resolve({ ok: false, errorReason: 'UNSUPPORTED' });
  }

  closePluginWindow(_req?: ClosePluginWindowInput): Promise<ClosePluginWindowResult> {
    return Promise.resolve({ ok: true, closedCount: 0 });
  }

  listPluginWindows(_req?: ListPluginWindowsInput): Promise<ListPluginWindowsResult> {
    const prefs = readPreferencesFromStorage();
    return Promise.resolve({
      windows: [],
      overlaysHidden: Boolean(prefs.pluginWindows?.overlaysHidden),
    });
  }

  async setPluginAutoPopupSuppressed(
    req: SetPluginAutoPopupSuppressedInput,
  ): Promise<SetPluginAutoPopupSuppressedResult> {
    const prefs = readPreferencesFromStorage();
    const key = req.daemonId?.trim()
      ? `${req.daemonId.trim()}::${req.pluginId.trim()}`
      : req.pluginId.trim();
    const current = new Set(prefs.pluginWindows?.suppressedAutoPopupPlugins ?? []);
    if (req.suppressed) {
      if (key) current.add(key);
    } else {
      current.delete(key);
      current.delete(req.pluginId.trim());
    }
    const nextList = Array.from(current);
    await this.updatePreferences({
      pluginWindows: {
        ...(prefs.pluginWindows ?? {}),
        suppressedAutoPopupPlugins: nextList,
      },
    });
    return {
      ok: true,
      suppressed: Boolean(req.suppressed),
      suppressedAutoPopupPlugins: nextList,
    };
  }

  async toggleAllPluginOverlays(
    req?: ToggleAllPluginOverlaysInput,
  ): Promise<ToggleAllPluginOverlaysResult> {
    const prefs = readPreferencesFromStorage();
    const nextHidden =
      typeof req?.hidden === 'boolean' ? req.hidden : !Boolean(prefs.pluginWindows?.overlaysHidden);
    await this.updatePreferences({
      pluginWindows: {
        ...(prefs.pluginWindows ?? {}),
        overlaysHidden: nextHidden,
      },
    });
    return { overlaysHidden: nextHidden, affectedCount: 0 };
  }

  popOutPluginTab(_req: PopOutPluginTabInput): Promise<PopOutPluginTabResult> {
    return Promise.resolve({ ok: false, errorReason: 'UNSUPPORTED' });
  }

  dockPluginWindow(req: DockPluginWindowInput): Promise<DockPluginWindowResult> {
    return Promise.resolve({ ok: false, pluginId: req.pluginId, windowKey: req.windowKey });
  }

  /** 订阅 Connect-Web 通知流中的 `PluginWindowCommandNotice` 事件（严格透传 `nodeId`）。 */
  onPluginWindowCommand(cb: (event: WithNodeId<PluginWindowCommandEvent>) => void): () => void {
    return this.onNotice((frame) => {
      if (frame.payload === 'pluginWindowCommand' && frame.pluginWindowCommand) {
        const normalized = normalizePluginWindowCommandNotice(
          frame.pluginWindowCommand,
          frame.nodeId,
        );
        cb({
          ...normalized,
          nodeId: frame.nodeId ?? '',
        });
      }
    });
  }

  onPluginWindowListChanged(_cb: (event: PluginWindowListChangedEvent) => void): () => void {
    return () => undefined;
  }

  onPluginWindowDocked(_cb: (event: PluginWindowDockedEvent) => void): () => void {
    return () => undefined;
  }

  /** 获取远端节点已登录助手的订阅配额与本地用量总览。 */
  getUsageOverview(req?: GetUsageOverviewInput): Promise<UsageOverviewDto> {
    return this.usage.getOverview(req);
  }

  /** 按防抖冷却策略刷新远端节点单个或全部已登录助手的订阅配额。 */
  refreshProviderQuota(req?: RefreshProviderQuotaInput): Promise<RefreshProviderQuotaResult> {
    return this.usage.refreshQuota(req);
  }

  /** 获取远端节点单个助手的完整配额窗口、模型分布与高消耗会话明细。 */
  getProviderUsageDetail(req: GetProviderUsageDetailInput): Promise<ProviderUsageDetailDto> {
    return this.usage.getProviderDetail(req);
  }

  /** 列出远端节点的自动化计划与节点级总控状态。 */
  listAutomations(req?: ListAutomationsInputDto): Promise<ListAutomationsResultDto> {
    return this.automation.listAutomations(req);
  }

  /** 按计划标识读取单条自动化计划详情。 */
  getAutomation(scheduleId: string): Promise<AutomationScheduleDto> {
    return this.automation.getAutomation(scheduleId);
  }

  /** 新建自动化计划。 */
  createAutomation(input: AutomationScheduleInputDto): Promise<CreateAutomationResultDto> {
    return this.automation.createAutomation(input);
  }

  /** 按乐观并发版本更新自动化计划。 */
  updateAutomation(req: UpdateAutomationInputDto): Promise<AutomationScheduleDto> {
    return this.automation.updateAutomation(req);
  }

  /** 删除指定自动化计划。 */
  deleteAutomation(req: DeleteAutomationInputDto): Promise<DeleteAutomationResultDto> {
    return this.automation.deleteAutomation(req);
  }

  /** 预览定时规则未来触发时间与时区偏移。 */
  previewAutomationSchedule(
    req: PreviewAutomationScheduleInputDto,
  ): Promise<PreviewAutomationScheduleResultDto> {
    return this.automation.previewAutomationSchedule(req);
  }

  /** 立即手动触发一次自动化计划。 */
  runAutomation(req: RunAutomationInputDto): Promise<RunAutomationResultDto> {
    return this.automation.runAutomation(req);
  }

  /** 分页列举指定自动化计划的历史运行记录。 */
  listAutomationRuns(req: ListAutomationRunsInputDto): Promise<ListAutomationRunsResultDto> {
    return this.automation.listAutomationRuns(req);
  }

  /** 读取单次自动化运行详情与尝试明细。 */
  getAutomationRun(runId: string): Promise<AutomationRunDetailDto> {
    return this.automation.getAutomationRun(runId);
  }

  /** 轮换外部回调计划的一次性密钥。 */
  rotateAutomationWebhookSecret(
    req: RotateAutomationWebhookSecretInputDto,
  ): Promise<RotateAutomationWebhookSecretResultDto> {
    return this.automation.rotateAutomationWebhookSecret(req);
  }

  /** 订阅连接状态变更通知，返回幂等注销函数。 */
  onConnectionState(cb: (state: ConnectionState) => void): () => void {
    return this.root.streamHub.onConnectionState(cb);
  }

  /** 订阅节点级轻量通知帧，返回幂等注销函数；已连接且尚未开启保活流的节点将自动补齐 `WatchNotices` 订阅。 */
  onNotice(cb: (frame: WithNodeId<NoticeFrame__Output>) => void): () => void {
    const unsub = this.root.streamHub.onNotice(cb);
    for (const slot of this.root.nodeSlots.values()) {
      if (
        slot.connectionState.status === 'connected' &&
        slot.connectBaseUrl &&
        !slot.relayReconnectPromise &&
        !this.root.streamHub.isWatchingNotices(slot.nodeId)
      ) {
        this.root.streamHub.startWatchNotices(
          this.root.getEndpointConfigForNode(slot.nodeId),
          0,
          0,
          slot.nodeId,
        );
      }
    }
    return unsub;
  }

  /** 订阅节点级纯内存瞬时回调流帧，返回幂等注销函数；已连接时自动为全部在线节点启动 `SubscribeCallbacks` 流。 */
  onCallbackFrame(cb: (frame: WithNodeId<CallbackFrame__Output>) => void): () => void {
    const hadListeners = this.root.streamHub.hasCallbackListeners();
    const unsub = this.root.streamHub.onCallbackFrame(cb);
    if (!hadListeners) {
      for (const slot of this.root.nodeSlots.values()) {
        if (slot.connectionState.status === 'connected' && slot.connectBaseUrl) {
          this.root.streamHub.startSubscribeCallbacks(
            this.root.getEndpointConfigForNode(slot.nodeId),
            0,
            slot.nodeId,
          );
        }
      }
    }
    return unsub;
  }

  /** 订阅经微批合并后的会话流式事件帧，返回幂等注销函数。 */
  onSessionFrame(cb: (frame: WithNodeId<SessionServerFrame__Output>) => void): () => void {
    return this.root.streamHub.onSessionFrame(cb);
  }

  /** 订阅流式冷启动建会事件帧，返回幂等注销函数。 */
  onSessionBootstrapFrame(cb: (envelope: CreateSessionStreamEnvelope) => void): () => void {
    return this.root.streamHub.onSessionBootstrapFrame(cb);
  }

  /** 订阅跨渠道对话接续流式摘要进度与最终草案帧，返回幂等注销函数。 */
  onContinuationSummaryFrame(cb: (envelope: ContinuationSummaryStreamEnvelope) => void): () => void {
    return this.root.streamHub.onContinuationSummaryFrame(cb);
  }

  /** 订阅会话断流补齐后的全量快照刷新通知，返回幂等注销函数。 */
  onSessionSnapshotRefresh(cb: (payload: WithNodeId<SessionSnapshotRefreshEvent>) => void): () => void {
    return this.root.streamHub.onSessionSnapshotRefresh(cb);
  }

  /** 订阅后台任务与 PTY 输出帧，返回幂等注销函数。 */
  onBackgroundFrame(cb: (frame: WithNodeId<SerializedBackgroundFrame>) => void): () => void {
    return this.root.streamHub.onBackgroundFrame(cb);
  }

  /** 订阅流异常事件，返回幂等注销函数。 */
  onStreamError(cb: (info: WithNodeId<StreamErrorEvent>) => void): () => void {
    return this.root.streamHub.onStreamError(cb);
  }

  /** 纯 Web 运行时不存在桌面级进程退出快捷键，返回幂等空注销函数。 */
  onQuitGuardState(): () => void {
    return () => {};
  }

  /** 纯 Web 运行时由浏览器原生 `document.visibilityState` 驱动可见性，返回幂等空注销函数。 */
  onWindowVisibility(): () => void {
    return () => {};
  }

  /** 纯 Web 运行时无 Electron 原生窗口全屏态，默认返回 `false`。 */
  async getWindowFullscreen(): Promise<boolean> {
    return false;
  }

  /** 纯 Web 运行时无 Electron 原生窗口全屏态事件，返回幂等空注销函数。 */
  onWindowFullscreen(): () => void {
    return () => {};
  }

  /** 纯 Web 运行时无桌面窗口最大化态，默认返回 `false`。 */
  async getWindowMaximized(): Promise<boolean> {
    return false;
  }

  /** 纯 Web 运行时无桌面窗口最大化事件，返回幂等空注销函数。 */
  onWindowMaximized(): () => void {
    return () => {};
  }

  /** 纯 Web 运行时不执行桌面窗口最小化。 */
  async minimizeWindow(): Promise<void> {}

  /** 纯 Web 运行时不执行桌面窗口最大化切换。 */
  async toggleMaximizeWindow(): Promise<boolean> {
    return false;
  }

  /** 纯 Web 运行时不执行桌面窗口关闭隐藏。 */
  async closeWindow(): Promise<void> {}

  /** 释放微批定时器、关闭全部中继加密隧道、清理 Hub 监听器并中止全部活动会话与后台流订阅（幂等）。 */
  dispose(): void {
    const root = this.root;
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', root.onDocumentVisibilityChangeBound);
    }
    const relaysToClose: BrowserHubRelaySession[] = [];
    for (const slot of root.nodeSlots.values()) {
      slot.generation += 1;
      slot.hubRelayDialInFlight = false;
      const relay = root.clearSlotEndpointState(slot);
      if (relay) relaysToClose.push(relay);
    }
    root.nodeSlots.clear();
    root.scopedClientCache.clear();
    for (const controller of root.activeTempCloneControllers.values()) {
      controller.abort(new Error('连接已关闭'));
    }
    root.activeTempCloneControllers.clear();
    root.inMemoryConnectHttpsTokens.clear();
    root.devicesStateListeners.clear();
    root.focusedNodeId = null;
    for (const relay of relaysToClose) {
      void relay.close().catch(() => undefined);
    }
    root.updaterBridge.dispose();
    root.notificationsBridge.dispose();
    root.hubClient.dispose();
    root.streamHub.dispose();
    root.artifactBlockedListeners.clear();
  }

  // ==============================
  // 私有定向代理、子桥接构造与多活节点槽管理
  // ==============================

  private resolveTargetNodeId(): string | undefined {
    if (this.scopedNodeId !== null) {
      return this.scopedNodeId;
    }
    return this.root.focusedNodeId ?? undefined;
  }

  private getOrCreateScopedClient(rawNodeId: string): VerdorNodeScopedClient {
    const cleanId = rawNodeId.trim();
    if (!cleanId) {
      return this;
    }
    const cached = this.scopedClientCache.get(cleanId);
    if (cached) {
      return cached;
    }
    const view = Object.create(this) as WebConnectAdapter;
    view.scopedNodeId = cleanId;
    Object.defineProperties(view, {
      usage: {
        value: this.buildUsageBridge(() => this.getEndpointConfigForNode(cleanId)),
        enumerable: true,
      },
      automation: {
        value: this.buildAutomationBridge(() => this.getEndpointConfigForNode(cleanId)),
        enumerable: true,
      },
      artifact: {
        value: this.buildArtifactBridge(
          () => this.getEndpointConfigForNode(cleanId),
          () => cleanId,
        ),
        enumerable: true,
      },
      project: {
        value: this.buildProjectBridge(
          () => this.getEndpointConfigForNode(cleanId),
          () => cleanId,
        ),
        enumerable: true,
      },
      updater: {
        value: this.buildScopedUpdaterBridge(cleanId),
        enumerable: true,
      },
      diagnostics: {
        value: this.buildScopedDiagnosticsBridge(cleanId),
        enumerable: true,
      },
    });
    this.scopedClientCache.set(cleanId, view);
    return view;
  }

  private buildUsageBridge(getEndpoint: () => ConnectEndpointConfig): DesktopUsageBridge {
    return {
      getOverview: (req) => serviceRpc.getUsageOverviewViaConnect(getEndpoint(), req),
      refreshQuota: (req) => serviceRpc.refreshProviderQuotaViaConnect(getEndpoint(), req),
      getProviderDetail: (req) => serviceRpc.getProviderUsageDetailViaConnect(getEndpoint(), req),
    };
  }

  private buildAutomationBridge(getEndpoint: () => ConnectEndpointConfig): AutomationAPI {
    return {
      listAutomations: (req) => serviceRpc.listAutomationsViaConnect(getEndpoint(), req),
      getAutomation: (scheduleId) => serviceRpc.getAutomationViaConnect(getEndpoint(), scheduleId),
      createAutomation: (input) => serviceRpc.createAutomationViaConnect(getEndpoint(), input),
      updateAutomation: (req) => serviceRpc.updateAutomationViaConnect(getEndpoint(), req),
      deleteAutomation: (req) => serviceRpc.deleteAutomationViaConnect(getEndpoint(), req),
      previewAutomationSchedule: (req) =>
        serviceRpc.previewAutomationScheduleViaConnect(getEndpoint(), req),
      runAutomation: (req) => serviceRpc.runAutomationViaConnect(getEndpoint(), req),
      listAutomationRuns: (req) => serviceRpc.listAutomationRunsViaConnect(getEndpoint(), req),
      getAutomationRun: (runId) => serviceRpc.getAutomationRunViaConnect(getEndpoint(), runId),
      rotateAutomationWebhookSecret: (req) =>
        serviceRpc.rotateAutomationWebhookSecretViaConnect(getEndpoint(), req),
    };
  }

  private buildArtifactBridge(
    getEndpoint: () => ConnectEndpointConfig,
    getNodeId: () => string | undefined,
  ): DesktopArtifactBridge {
    return {
      listArtifacts: (req) => artifactRpc.listArtifactsViaConnect(getEndpoint(), req),
      getArtifact: (req) => artifactRpc.getArtifactViaConnect(getEndpoint(), req),
      listArtifactVersions: (req) => artifactRpc.listArtifactVersionsViaConnect(getEndpoint(), req),
      getArtifactVersion: (req) => artifactRpc.getArtifactVersionViaConnect(getEndpoint(), req),
      getArtifactDiff: (req) => artifactRpc.getArtifactDiffViaConnect(getEndpoint(), req),
      uploadArtifactBlobChunk: (req) =>
        artifactRpc.uploadArtifactBlobChunkViaConnect(getEndpoint(), req),
      uploadArtifactBlob: (req) => artifactRpc.uploadArtifactBlobViaConnect(getEndpoint(), req),
      abortArtifactBlobUpload: (req) =>
        artifactRpc.abortArtifactBlobUploadViaConnect(getEndpoint(), req),
      pullArtifactBlob: (req) =>
        artifactRpc.pullArtifactBlobViaConnect(getEndpoint(), req, this.artifactBlobCache),
      createArtifact: (req) => artifactRpc.createArtifactViaConnect(getEndpoint(), req),
      updateArtifact: (req) => artifactRpc.updateArtifactViaConnect(getEndpoint(), req),
      restoreArtifactVersion: (req) =>
        artifactRpc.restoreArtifactVersionViaConnect(getEndpoint(), req),
      renameArtifact: (req) => artifactRpc.renameArtifactViaConnect(getEndpoint(), req),
      deleteArtifact: (req) => artifactRpc.deleteArtifactViaConnect(getEndpoint(), req),
      restoreDeletedArtifact: (req) =>
        artifactRpc.restoreDeletedArtifactViaConnect(getEndpoint(), req),
      eraseArtifact: (req) => artifactRpc.eraseArtifactViaConnect(getEndpoint(), req),
      purgeExpiredArtifacts: (req) =>
        artifactRpc.purgeExpiredArtifactsViaConnect(getEndpoint(), req),
      markArtifactSeen: (req) => artifactRpc.markArtifactSeenViaConnect(getEndpoint(), req),
      watchArtifactEvents: async (req) =>
        this.streamHub.startWatchArtifactEvents(req, getEndpoint(), 0, getNodeId()),
      unwatchArtifactEvents: async () => {
        this.streamHub.stopWatchArtifactEvents(getNodeId());
      },
      listCommentThreads: (req) => artifactRpc.listCommentThreadsViaConnect(getEndpoint(), req),
      createCommentThread: (req) => artifactRpc.createCommentThreadViaConnect(getEndpoint(), req),
      replyCommentThread: (req) => artifactRpc.replyCommentThreadViaConnect(getEndpoint(), req),
      setCommentThreadResolved: (req) =>
        artifactRpc.setCommentThreadResolvedViaConnect(getEndpoint(), req),
      deleteCommentThread: (req) => artifactRpc.deleteCommentThreadViaConnect(getEndpoint(), req),
      deleteUnsentComment: (req) => artifactRpc.deleteUnsentCommentViaConnect(getEndpoint(), req),
      markCommentsSent: (req) => artifactRpc.markCommentsSentViaConnect(getEndpoint(), req),
      listArtifactTypes: (req) => artifactRpc.listArtifactTypesViaConnect(getEndpoint(), req),
      getArtifactTypeGuidance: (req) =>
        artifactRpc.getArtifactTypeGuidanceViaConnect(getEndpoint(), req),
      buildPreviewUrl: async (req) => {
        const ref = buildCanonicalArtifactRef(req.artifactId, req.daemonId);
        return {
          url: '',
          originHash: computeArtifactOriginHash(ref),
        };
      },
      getSecurityStats: async () => {
        const stats = this.artifactBlobCache.getStats();
        return {
          offlineOnly: readPreferencesFromStorage().artifactWebOfflineOnly === true,
          totalBlockedCount: this.artifactTotalBlocked,
          blockedByOrigin: Object.fromEntries(this.artifactBlockedByOrigin.entries()),
          cacheEntryCount: stats.entryCount,
          cacheTotalBytes: stats.totalBytes,
          cacheMaxBytes: stats.maxBytes,
        };
      },
      clearCache: async () => this.artifactBlobCache.clear(),
      onArtifactEvent: (cb) => this.streamHub.onArtifactEvent(cb),
      onArtifactNetworkBlocked: (cb) => {
        this.artifactBlockedListeners.add(cb);
        return () => {
          this.artifactBlockedListeners.delete(cb);
        };
      },
    };
  }

  private buildProjectBridge(
    getEndpoint: () => ConnectEndpointConfig,
    getNodeId: () => string | undefined,
  ): DesktopProjectBridge {
    const toOpKey = (opId: string): string => `${(getNodeId() ?? '').trim() || 'default'}::${opId}`;
    return {
      registerRepo: (req) => serviceRpc.registerRepoViaConnect(getEndpoint(), req),
      listRegisteredRepos: (query) =>
        serviceRpc.listRegisteredReposViaConnect(getEndpoint(), query),
      suggestRepoName: (repoId) => serviceRpc.suggestRepoNameViaConnect(getEndpoint(), repoId),
      suggestRepoDescription: (repoId) =>
        serviceRpc.suggestRepoDescriptionViaConnect(getEndpoint(), repoId),
      inspectRegisteredRepo: (req) =>
        serviceRpc.inspectRegisteredRepoViaConnect(getEndpoint(), req),
      applyRepoName: (req) => serviceRpc.applyRepoNameViaConnect(getEndpoint(), req),
      updateRegisteredRepo: (req) => serviceRpc.updateRegisteredRepoViaConnect(getEndpoint(), req),
      batchUpdateRepoTags: (req) => serviceRpc.batchUpdateRepoTagsViaConnect(getEndpoint(), req),
      unregisterRepo: (repoId) => serviceRpc.unregisterRepoViaConnect(getEndpoint(), repoId),
      listWorkspacePresets: () => serviceRpc.listWorkspacePresetsViaConnect(getEndpoint()),
      saveWorkspacePreset: (req) => serviceRpc.saveWorkspacePresetViaConnect(getEndpoint(), req),
      deleteWorkspacePreset: (req) =>
        serviceRpc.deleteWorkspacePresetViaConnect(getEndpoint(), req),
      addWorkspaceToSession: (req) =>
        serviceRpc.addWorkspaceToSessionViaConnect(getEndpoint(), req),
      createProject: (req) => serviceRpc.createProjectViaConnect(getEndpoint(), req),
      listProjects: (req) => serviceRpc.listProjectsViaConnect(getEndpoint(), req),
      unarchiveProject: (projectId) =>
        serviceRpc.unarchiveProjectViaConnect(getEndpoint(), projectId),
      getProject: (projectId) => serviceRpc.getProjectViaConnect(getEndpoint(), projectId),
      deleteProject: (req) => serviceRpc.deleteProjectViaConnect(getEndpoint(), req),
      attachProjectMount: (req) => serviceRpc.attachProjectMountViaConnect(getEndpoint(), req),
      detachProjectMount: (req) => serviceRpc.detachProjectMountViaConnect(getEndpoint(), req),
      switchMountWorktree: (req) => serviceRpc.switchMountWorktreeViaConnect(getEndpoint(), req),
      translateProjectPaths: (req) =>
        serviceRpc.translateProjectPathsViaConnect(getEndpoint(), req),
      attachTempCloneMount: (req, options) => {
        const opId =
          req.clientOperationId?.trim() ||
          (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `temp-clone-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
        const opKey = toOpKey(opId);
        const externalSignal = options?.signal;
        if (externalSignal?.aborted) {
          return Promise.reject(new Error('[canceled] 临时克隆操作已取消'));
        }
        const controller = new AbortController();
        const onExternalAbort = () => {
          controller.abort(externalSignal?.reason ?? new Error('临时克隆操作已取消'));
        };
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
        this.root.activeTempCloneControllers.set(opKey, controller);
        return serviceRpc
          .attachTempCloneMountViaConnect(
            getEndpoint(),
            { ...req, clientOperationId: opId },
            { signal: controller.signal },
          )
          .finally(() => {
            if (this.root.activeTempCloneControllers.get(opKey) === controller) {
              this.root.activeTempCloneControllers.delete(opKey);
            }
            externalSignal?.removeEventListener('abort', onExternalAbort);
          });
      },
      cancelTempCloneOperation: (clientOperationId) => {
        const opId = (clientOperationId ?? '').trim();
        if (!opId) return Promise.resolve(false);
        const opKey = toOpKey(opId);
        const controller = this.root.activeTempCloneControllers.get(opKey);
        if (!controller) return Promise.resolve(false);
        this.root.activeTempCloneControllers.delete(opKey);
        controller.abort(new Error('临时克隆操作已取消'));
        return Promise.resolve(true);
      },
      inspectTempCloneMount: (req) =>
        serviceRpc.inspectTempCloneMountViaConnect(getEndpoint(), req),
      promoteTempCloneMount: (req) =>
        serviceRpc.promoteTempCloneMountViaConnect(getEndpoint(), req),
      updateProjectMountOptions: (req) =>
        serviceRpc.updateProjectMountOptionsViaConnect(getEndpoint(), req),
      discoverProjectWorktrees: (req) =>
        serviceRpc.discoverProjectWorktreesViaConnect(getEndpoint(), req),
    };
  }

  private buildScopedUpdaterBridge(nodeId: string): DesktopUpdaterBridge {
    return {
      getUpdateState: () => this.updaterBridge.getUpdateState(),
      checkForUpdates: (opts) =>
        this.updaterBridge.checkForUpdates({
          ...(opts ?? {}),
          targetNodeId: opts?.targetNodeId ?? nodeId,
        }),
      setUpdateChannel: (channel, opts) =>
        this.updaterBridge.setUpdateChannel(channel, {
          targetNodeId: opts?.targetNodeId ?? nodeId,
        }),
      downloadDesktopUpdate: () => this.updaterBridge.downloadDesktopUpdate(),
      quitAndInstallUpdate: (opts) => this.updaterBridge.quitAndInstallUpdate(opts),
      applyBundledDaemonUpdate: (opts) => this.updaterBridge.applyBundledDaemonUpdate(opts),
      updateLinkedService: (opts) =>
        this.updaterBridge.updateLinkedService({
          ...(opts ?? {}),
          targetNodeId: opts?.targetNodeId ?? nodeId,
        }),
      bootstrapLocalDaemon: (opts) => this.updaterBridge.bootstrapLocalDaemon(opts),
      selectLocalDaemonBinary: () => this.updaterBridge.selectLocalDaemonBinary(),
      onUpdateStateChanged: (cb) => this.updaterBridge.onUpdateStateChanged(cb),
    };
  }

  private buildScopedDiagnosticsBridge(nodeId: string): DesktopDiagnosticsBridge {
    return {
      exportLogs: (opts) =>
        this.diagnostics.exportLogs({
          ...opts,
          targetNodeIds: opts.targetNodeIds?.length ? opts.targetNodeIds : [nodeId],
        }),
      openLogsDir: () => this.diagnostics.openLogsDir(),
      revealLastExport: () => this.diagnostics.revealLastExport(),
    };
  }

  private buildDevicesBridge(): DesktopDevicesBridge {
    return {
      listDevices: async () => {
        await this.refreshKnownHubNodesBestEffort();
        return this.buildDevicesSnapshot().devices as DeviceRecord[];
      },
      getDevicesState: async () => {
        await this.refreshKnownHubNodesBestEffort();
        return this.buildDevicesSnapshot();
      },
      connectDevice: (deviceId) => this.connectDeviceById(deviceId),
      disconnectDevice: async (deviceId) => {
        const cleanId = deviceId.trim();
        if (!cleanId) return;
        await this.disconnectSlot(cleanId);
      },
      updateDeviceMeta: async (deviceId, patch) => {
        const cleanId = deviceId.trim();
        if (!cleanId) {
          throw new Error('设备 ID 不能为空');
        }
        const { all } = patchDeviceMetadataInStorage(this.deviceMetadata, cleanId, patch);
        this.deviceMetadata = all;
        this.emitDevicesStateChanged();
        const snap = this.buildDevicesSnapshot();
        return (
          snap.devices.find((d) => d.deviceId === cleanId) ??
          this.buildFallbackDeviceRecord(cleanId)
        );
      },
      setRoutingPolicy: async (policy) => {
        const current = this.getRoutingPolicy();
        const next = sanitizeRoutingPolicy(policy, current);
        const updatedPrefs = patchPreferencesInStorage({ routing: next });
        this.memoryPreferences = updatedPrefs;
        this.emitDevicesStateChanged();
        return next;
      },
      probeDeviceRoutes: async (deviceId) => this.probeDeviceRoutesInWeb(deviceId),
      listDirectCredentials: async (deviceId) => {
        const cleanId = deviceId.trim();
        if (!cleanId) return [];
        return serviceRpc.listDirectCredentialsViaConnect(this.getEndpointConfigForNode(cleanId));
      },
      revokeDirectCredential: async (deviceId, credentialId) => {
        const cleanId = deviceId.trim();
        if (!cleanId) return false;
        return serviceRpc.revokeDirectCredentialViaConnect(
          this.getEndpointConfigForNode(cleanId),
          credentialId,
        );
      },
      generateDirectPairLink: async (deviceId, ttlSec) => {
        const cleanId = deviceId.trim();
        if (!cleanId) {
          throw new Error('设备 ID 不能为空');
        }
        return serviceRpc.createDirectPairLinkViaConnect(
          this.getEndpointConfigForNode(cleanId),
          ttlSec,
        );
      },
      consumeDirectPairLink: async (_uri, _alias) => {
        throw new UnsupportedInWebRuntimeError(
          'devices.consumeDirectPairLink',
          '网页端暂不支持自签直连配对链接，请使用桌面端应用或在网页端通过中继加密连接接入设备。',
        );
      },
      onDevicesStateChanged: (cb) => {
        this.devicesStateListeners.add(cb);
        return () => {
          this.devicesStateListeners.delete(cb);
        };
      },
    };
  }

  private createDisconnectedConnectionState(): ConnectionState {
    return {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId: this.memoryPreferences.clientId,
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
      lastPingUnixMs: null,
      lastHeartbeatUnixMs: null,
      reconnectSinceUnixMs: null,
      passiveDisconnect: false,
    };
  }

  private cloneConnectionState(state: ConnectionState): ConnectionState {
    return {
      ...state,
      harnesses: [...state.harnesses],
    };
  }

  private getFocusedConnectionState(): ConnectionState {
    if (this.focusedNodeId) {
      const slot = this.nodeSlots.get(this.focusedNodeId);
      if (slot) {
        return slot.connectionState;
      }
    }
    return this.connectionState;
  }

  private getSlotConnectionState(nodeId: string): ConnectionState {
    const cleanId = nodeId.trim();
    const slot = cleanId ? this.nodeSlots.get(cleanId) : undefined;
    return slot ? slot.connectionState : this.createDisconnectedConnectionState();
  }

  private getSlotConnectTransport(nodeId?: string): Transport | null {
    const cleanId = nodeId?.trim();
    if (!cleanId) return null;
    return this.nodeSlots.get(cleanId)?.connectTransport ?? null;
  }

  private createSlotDynamicRelayFetch(getSlot: () => WebNodeSlot): typeof globalThis.fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const slot = getSlot();
      if (!slot.activeFetchImpl && slot.relayReconnectPromise) {
        await waitForPromiseOrAbortSignal(slot.relayReconnectPromise, init?.signal);
      }
      const fn = slot.activeFetchImpl;
      if (!fn) {
        throw new Error('中继加密隧道已关闭，请重新连接目标设备');
      }
      try {
        return await fn(input, init);
      } catch (err) {
        const isPreSendClosed =
          Boolean(
            err && typeof err === 'object' && (err as { relayPreSend?: boolean }).relayPreSend,
          ) && !init?.signal?.aborted;
        if (isPreSendClosed) {
          for (let tick = 0; tick < 4 && !slot.relayReconnectPromise; tick++) {
            await Promise.resolve();
          }
          if (slot.relayReconnectPromise) {
            await waitForPromiseOrAbortSignal(slot.relayReconnectPromise, init?.signal);
            const nextFn = slot.activeFetchImpl;
            if (nextFn && nextFn !== fn) {
              return nextFn(input, init);
            }
          }
        }
        throw err;
      }
    }) as typeof globalThis.fetch;
  }

  private resolveInitialSlotKey(config: ConnectionConfig, hint?: string): string {
    if (hint?.trim()) {
      return hint.trim();
    }
    if (config.mode === 'remote') {
      if (config.remote.transport === 'hub_zk_relay' && config.remote.nodeId?.trim()) {
        return config.remote.nodeId.trim();
      }
      const profiles = readProfilesFromStorage(this.memoryProfiles);
      if (config.profileId?.trim()) {
        const matched = profiles.find((p) => p.id === config.profileId);
        if (matched?.lastKnownDaemonId?.trim()) {
          return matched.lastKnownDaemonId.trim();
        }
        return `profile:${config.profileId.trim()}`;
      }
      if (config.remote.transport === 'connect_https') {
        const normalizedUrl = normalizeBaseUrl(config.remote.baseUrl);
        const matched = profiles.find(
          (p) =>
            p.transport === 'connect_https' &&
            p.address &&
            normalizeBaseUrl(p.address) === normalizedUrl,
        );
        if (matched) {
          return matched.lastKnownDaemonId?.trim() || `profile:${matched.id}`;
        }
        return normalizedUrl ? `https:${normalizedUrl}` : `https:slot-${this.nowFn()}`;
      }
    }
    return `slot-${this.nowFn()}`;
  }

  private countActiveSlots(excludeNodeId?: string): number {
    let count = 0;
    for (const slot of this.nodeSlots.values()) {
      if (excludeNodeId && slot.nodeId === excludeNodeId) continue;
      if (
        slot.connectionState.status === 'connected' ||
        slot.connectionState.status === 'connecting'
      ) {
        count += 1;
      }
    }
    return count;
  }

  private async connectIntoPool(
    config: ConnectionConfig,
    opts: {
      readonly preserveOtherSlots: boolean;
      readonly focus: boolean;
      readonly targetSlotKeyHint?: string;
    },
  ): Promise<ConnectionState> {
    // 前置拦截纯 Web 不支持的模式/传输，严禁波及池内健康连接
    if (config.mode === 'persistent') {
      throw new UnsupportedInWebRuntimeError(
        'connect(persistent)',
        '网页端暂不支持直接连接本机服务，请连接远端设备或使用桌面端应用',
      );
    }
    if (config.mode === 'ephemeral') {
      throw new UnsupportedInWebRuntimeError(
        'connect(ephemeral)',
        '网页端暂不支持直接启动本机服务，请连接远端设备或使用桌面端应用',
      );
    }
    if (config.remote.transport === 'ssh_tunnel') {
      throw new UnsupportedInWebRuntimeError(
        'connect(ssh_tunnel)',
        '网页端暂不支持通过本机 SSH 隧道转发连接，请改用 HTTPS 直连或中继加密连接',
      );
    }
    if (config.remote.transport === 'direct_tcp') {
      throw new UnsupportedInWebRuntimeError(
        'connect(direct_tcp)',
        '网页端暂不支持 TLS 直连方式，请改用 HTTPS 直连或中继加密连接',
      );
    }

    const initialKey = this.resolveInitialSlotKey(config, opts.targetSlotKeyHint);
    if (opts.preserveOtherSlots) {
      if (this.countActiveSlots(initialKey) >= MAX_WEB_HARD_CONCURRENT) {
        throw new Error(
          `同时在线设备数量已达上限（${MAX_WEB_HARD_CONCURRENT} 台），请先断开部分闲置设备后再接入。`,
        );
      }
    } else {
      // 兼容传统单节点 connect(config)：切入新目标前先清理旧的聚焦槽位
      if (this.focusedNodeId && this.focusedNodeId !== initialKey) {
        await this.disconnectSlot(this.focusedNodeId, { suppressFocusEmit: true });
      }
    }

    const existing = this.nodeSlots.get(initialKey);
    if (existing) {
      existing.generation += 1;
      const prevRelay = this.clearSlotEndpointState(existing);
      this.streamHub.abortNodeStreamsAndFlush(existing.nodeId);
      if (prevRelay) {
        await prevRelay.close().catch(() => undefined);
      }
    }

    let slotRef!: WebNodeSlot;
    const slot: WebNodeSlot = existing ?? {
      nodeId: initialKey,
      profileId: config.profileId,
      hubUrl: config.remote.transport === 'hub_zk_relay' ? config.remote.hubUrl : undefined,
      config,
      connectionState: this.createDisconnectedConnectionState(),
      connectTransport: null,
      connectBaseUrl: null,
      bearerToken: null,
      activeFetchImpl: null,
      activeRelaySession: null,
      relayReconnectPromise: null,
      cancelRelayReconnect: null,
      smoothedRelayLatencyMs: null,
      lastHeartbeatUnixMs: null,
      reconnectSinceUnixMs: null,
      passiveDisconnect: false,
      reconnectBudgetTimer: null,
      livenessProbeInFlight: null,
      epochRefreshInFlight: false,
      lastLivenessError: null,
      dynamicRelayFetch: this.createSlotDynamicRelayFetch(() => slotRef),
      generation: 0,
      hubRelayDialInFlight: false,
      directEndpoints: [],
    };
    slotRef = slot;
    slot.config = config;
    if (config.profileId) slot.profileId = config.profileId;
    if (config.remote.transport === 'hub_zk_relay' && config.remote.hubUrl) {
      slot.hubUrl = config.remote.hubUrl;
    }
    const gen = ++slot.generation;
    const isHubRelay = config.remote.transport === 'hub_zk_relay';
    if (isHubRelay) {
      slot.hubRelayDialInFlight = true;
    }
    if (config.remote.transport === 'connect_https' && config.remote.bearerToken) {
      const normalizedUrl = normalizeBaseUrl(config.remote.baseUrl);
      if (normalizedUrl) {
        this.inMemoryConnectHttpsTokens.set(normalizedUrl, config.remote.bearerToken);
      }
      if (config.profileId) {
        this.inMemoryConnectHttpsTokens.set(config.profileId, config.remote.bearerToken);
      }
    }

    this.nodeSlots.set(slot.nodeId, slot);
    if (opts.focus || !this.focusedNodeId) {
      this.focusedNodeId = slot.nodeId;
    }

    try {
      const state = await establishWebConnection(config, {
        clientId: this.memoryPreferences.clientId,
        fetchImpl: this.fetchImpl,
        hubZkRelayConnector: this.hubZkRelayConnector,
        hubRelayDeps: {
          tofuStore: this.hubClient.getTofuStore(),
          openRelaySession: (daemonId, hubUrl) => this.hubClient.openRelaySession(daemonId, hubUrl),
          webSocketFactory: this.webSocketFactory,
          createBinaryTransport: this.createRelayBinaryTransport,
          yamuxOptions: this.yamuxOptions,
          onRelayPingRtt: (session, rawRttMs) =>
            this.handleRelayPingRtt(slot, session, rawRttMs, gen),
          onRelaySessionClosed: (session, err) =>
            this.handleRelaySessionClosed(slot, session, err),
        },
        getConnectionState: () => slot.connectionState,
        emitConnectionState: (next) => {
          if (gen !== slot.generation) return;
          this.updateSlotConnectionState(slot, next);
        },
        onTransportReady: ({
          connectBaseUrl,
          bearerToken,
          connectTransport,
          activeFetchImpl,
          relaySession,
        }) => {
          if (gen !== slot.generation) {
            if (relaySession) {
              void relaySession.close().catch(() => undefined);
            }
            throw new Error('连接已取消：会话代际已变更');
          }
          slot.connectBaseUrl = connectBaseUrl;
          slot.bearerToken = bearerToken;
          slot.connectTransport = connectTransport;
          slot.activeFetchImpl = activeFetchImpl ?? null;
          slot.activeRelaySession = relaySession ?? null;
        },
        onTransportCleared: () => {
          if (gen !== slot.generation) return;
          this.clearSlotEndpointState(slot);
        },
      });

      if (gen !== slot.generation) {
        return slot.connectionState;
      }

      if (state.status === 'connected') {
        const realDaemonId = state.handshake?.daemonId?.trim() || '';
        if (realDaemonId && slot.nodeId !== realDaemonId) {
          await this.promoteSlotIdentity(slot, realDaemonId);
        }

        if (config.remote.transport === 'connect_https' && config.remote.bearerToken) {
          this.inMemoryConnectHttpsTokens.set(slot.nodeId, config.remote.bearerToken);
        }

        if (config.remote.transport === 'hub_zk_relay' && config.remote.hubUrl) {
          this.hubClient.registerActiveTunnel(slot.nodeId, config.remote.hubUrl);
        }

        const hostname = state.handshake?.hostname?.trim();
        if (hostname || state.connectedAtUnixMs) {
          const { all } = patchDeviceMetadataInStorage(this.deviceMetadata, slot.nodeId, {
            ...(hostname ? { lastKnownHostname: hostname } : {}),
            lastSeenUnixMs: state.connectedAtUnixMs ?? this.nowFn(),
          });
          this.deviceMetadata = all;
        }

        const connectedNow = this.nowFn();
        slot.lastHeartbeatUnixMs = connectedNow;
        slot.reconnectSinceUnixMs = null;
        slot.passiveDisconnect = false;
        slot.lastLivenessError = null;
        this.clearSlotLivenessBudgetTimer(slot);
        this.updateSlotConnectionState(slot, {
          ...slot.connectionState,
          lastHeartbeatUnixMs: connectedNow,
          reconnectSinceUnixMs: null,
          passiveDisconnect: false,
        });

        const endpoint = this.getEndpointConfigForNode(slot.nodeId);
        // 节点建连后无条件启动并维持 WatchNotices 保活流，不再受 hasNoticeListeners() 门控（design/0094）
        if (slot.connectBaseUrl) {
          this.streamHub.startWatchNotices(endpoint, 0, 0, slot.nodeId);
        }
        if (slot.connectBaseUrl && this.streamHub.hasCallbackListeners()) {
          this.streamHub.startSubscribeCallbacks(endpoint, 0, slot.nodeId);
        }
        this.emitDevicesStateChanged();
      }
      return state;
    } catch (err) {
      if (gen !== slot.generation) {
        return slot.connectionState;
      }
      this.emitDevicesStateChanged();
      throw err;
    } finally {
      if (isHubRelay && gen === slot.generation) {
        slot.hubRelayDialInFlight = false;
      }
    }
  }

  private async promoteSlotIdentity(slot: WebNodeSlot, realDaemonId: string): Promise<void> {
    const oldKey = slot.nodeId;
    if (!realDaemonId || oldKey === realDaemonId) {
      return;
    }
    const existingTarget = this.nodeSlots.get(realDaemonId);
    if (existingTarget && existingTarget !== slot) {
      existingTarget.generation += 1;
      const oldRelay = this.clearSlotEndpointState(existingTarget);
      this.streamHub.abortNodeStreamsAndFlush(realDaemonId);
      if (oldRelay) {
        await oldRelay.close().catch(() => undefined);
      }
    }
    this.nodeSlots.delete(oldKey);
    slot.nodeId = realDaemonId;
    this.nodeSlots.set(realDaemonId, slot);
    if (this.focusedNodeId === oldKey) {
      this.focusedNodeId = realDaemonId;
    }
    this.deviceMetadata = migrateDeviceMetadataInStorage(this.deviceMetadata, oldKey, realDaemonId);
    if (slot.profileId) {
      const profiles = readProfilesFromStorage(this.memoryProfiles);
      const matched = profiles.find((p) => p.id === slot.profileId);
      if (matched && matched.lastKnownDaemonId !== realDaemonId) {
        const nextProfiles = upsertProfileInStorage(this.memoryProfiles, {
          ...matched,
          lastKnownDaemonId: realDaemonId,
        });
        this.memoryProfiles = nextProfiles;
      }
    }
  }

  private async disconnectSlot(
    rawNodeId: string,
    options?: { readonly suppressFocusEmit?: boolean },
  ): Promise<void> {
    const cleanId = rawNodeId.trim();
    const slot = this.nodeSlots.get(cleanId);
    if (!slot) {
      return;
    }
    slot.generation += 1;
    slot.hubRelayDialInFlight = false;
    const prevRelay = this.clearSlotEndpointState(slot);
    this.streamHub.abortNodeStreamsAndFlush(slot.nodeId);
    this.nodeSlots.delete(slot.nodeId);
    this.hubClient.unregisterActiveTunnel(slot.nodeId);

    if (prevRelay) {
      await prevRelay.close().catch(() => undefined);
    }

    const disconnectedState = this.createDisconnectedConnectionState();
    this.updaterBridge.handleConnectionStateChanged(disconnectedState, slot.nodeId);

    if (this.focusedNodeId === slot.nodeId) {
      const nextConnected = Array.from(this.nodeSlots.values()).find(
        (s) => s.connectionState.status === 'connected',
      );
      this.focusedNodeId = nextConnected ? nextConnected.nodeId : null;
      if (!options?.suppressFocusEmit) {
        const nextFocusState = nextConnected ? nextConnected.connectionState : disconnectedState;
        this.connectionState = nextFocusState;
        this.streamHub.emitConnectionState(nextFocusState);
      }
    }
    this.emitDevicesStateChanged();
  }

  private async disconnectFocusedSlot(): Promise<ConnectionState> {
    if (this.focusedNodeId && this.nodeSlots.has(this.focusedNodeId)) {
      await this.disconnectSlot(this.focusedNodeId);
    } else {
      this.streamHub.abortAllStreamsAndFlush();
      const nextState = this.createDisconnectedConnectionState();
      this.connectionState = nextState;
      this.streamHub.emitConnectionState(nextState);
      this.updaterBridge.handleConnectionStateChanged(nextState);
      this.emitDevicesStateChanged();
    }
    return this.createDisconnectedConnectionState();
  }

  private async disconnectAllHubRelaySlots(): Promise<void> {
    const relayNodeIds: string[] = [];
    for (const slot of this.nodeSlots.values()) {
      const isRelay =
        slot.activeRelaySession !== null ||
        slot.hubRelayDialInFlight ||
        isVirtualRelayUrl(slot.connectBaseUrl) ||
        (slot.config.mode === 'remote' && slot.config.remote.transport === 'hub_zk_relay');
      if (isRelay) {
        relayNodeIds.push(slot.nodeId);
      }
    }
    for (const nodeId of relayNodeIds) {
      await this.disconnectSlot(nodeId);
    }
  }

  private async reconnectSlotConfig(targetNodeId?: string): Promise<ConnectionState> {
    const resolvedId = targetNodeId?.trim() || this.focusedNodeId;
    const slot = resolvedId ? this.nodeSlots.get(resolvedId) : undefined;
    if (!slot) {
      return this.getFocusedConnectionState();
    }
    const cfg = slot.config;
    const nextCfg: ConnectionConfig =
      cfg.mode === 'remote' && cfg.remote.transport === 'hub_zk_relay'
        ? {
            ...cfg,
            remote: {
              ...cfg.remote,
              relayToken: undefined,
            },
          }
        : cfg;
    return this.connectIntoPool(nextCfg, {
      preserveOtherSlots: true,
      focus: slot.nodeId === this.focusedNodeId,
      targetSlotKeyHint: slot.nodeId,
    });
  }

  private async connectDeviceById(rawDeviceId: string): Promise<DeviceRecord> {
    const deviceId = rawDeviceId.trim();
    if (!deviceId) {
      throw new Error('目标设备 ID 不能为空');
    }

    const existingSlot = this.nodeSlots.get(deviceId);
    if (
      existingSlot &&
      existingSlot.connectionState.status === 'connected' &&
      !existingSlot.connectionState.reconnecting
    ) {
      const existingRecord = this.buildDevicesSnapshot().devices.find(
        (d) => d.deviceId === deviceId,
      );
      if (existingRecord) return existingRecord;
    }

    if (this.countActiveSlots(deviceId) >= MAX_WEB_HARD_CONCURRENT) {
      throw new Error(
        `同时在线设备数量已达上限（${MAX_WEB_HARD_CONCURRENT} 台），请先断开部分闲置设备后再接入。`,
      );
    }

    // 1. 优先复用已有槽位的连接配置（如断连后重连）
    if (existingSlot) {
      const cfg = existingSlot.config;
      if (cfg.mode === 'remote' && cfg.remote.transport === 'hub_zk_relay') {
        const res = await this.hubClient.connectNode(cfg.remote.nodeId || deviceId, {
          hubUrl: cfg.remote.hubUrl || undefined,
        });
        if (!res.ok) {
          throw Object.assign(new Error(res.error), res.mismatch ? { mismatch: res.mismatch } : {});
        }
        return (
          this.buildDevicesSnapshot().devices.find((d) => d.deviceId === res.daemonId) ??
          this.buildFallbackDeviceRecord(res.daemonId)
        );
      }
      await this.connectIntoPool(cfg, {
        preserveOtherSlots: true,
        focus: !this.focusedNodeId,
        targetSlotKeyHint: deviceId,
      });
      const latestSnap = this.buildDevicesSnapshot();
      return (
        latestSnap.devices.find((d) => d.deviceId === deviceId || d.profileId === existingSlot.profileId) ??
        this.buildFallbackDeviceRecord(deviceId)
      );
    }

    // 2. 匹配已知或可拉取的 VerdorHub 节点目录
    let hubNode = this.findKnownHubNodeByDaemonId(deviceId);
    if (!hubNode) {
      await this.refreshKnownHubNodesBestEffort();
      hubNode = this.findKnownHubNodeByDaemonId(deviceId);
    }
    if (hubNode) {
      const res = await this.hubClient.connectNode(hubNode.daemonId, {
        hubUrl: hubNode.hubUrl,
      });
      if (!res.ok) {
        throw Object.assign(new Error(res.error), res.mismatch ? { mismatch: res.mismatch } : {});
      }
      return (
        this.buildDevicesSnapshot().devices.find((d) => d.deviceId === res.daemonId) ??
        this.buildFallbackDeviceRecord(res.daemonId)
      );
    }

    // 3. 匹配已保存的 RemoteNodeProfile（严格拒绝自签 direct_tcp / ssh_tunnel，支持 connect_https）
    const profiles = readProfilesFromStorage(this.memoryProfiles);
    const strippedProfileId = deviceId.startsWith('profile:') ? deviceId.slice('profile:'.length) : deviceId;
    const matchedProfile = profiles.find(
      (p) =>
        p.id === strippedProfileId ||
        p.lastKnownDaemonId === deviceId ||
        `profile:${p.id}` === deviceId,
    );
    if (matchedProfile) {
      if (matchedProfile.transport === 'direct_tcp' || matchedProfile.transport === 'ssh_tunnel') {
        throw new UnsupportedInWebRuntimeError(
          `devices.connectDevice(${matchedProfile.transport})`,
          '网页端暂不支持自签直连或 SSH 隧道，请改用 HTTPS 直连或中继加密连接',
        );
      }
      if (matchedProfile.transport === 'connect_https') {
        const baseUrl = normalizeBaseUrl(matchedProfile.address ?? '');
        if (!baseUrl) {
          throw new Error(`设备档案 ${matchedProfile.name || matchedProfile.id} 缺少有效的 HTTPS 服务地址`);
        }
        const bearerToken =
          this.inMemoryConnectHttpsTokens.get(deviceId) ??
          this.inMemoryConnectHttpsTokens.get(matchedProfile.id) ??
          this.inMemoryConnectHttpsTokens.get(baseUrl) ??
          '';
        const state = await this.connectIntoPool(
          {
            mode: 'remote',
            profileId: matchedProfile.id,
            profileName: matchedProfile.name,
            remote: {
              transport: 'connect_https',
              baseUrl,
              bearerToken,
            },
          },
          {
            preserveOtherSlots: true,
            focus: !this.focusedNodeId,
            targetSlotKeyHint: deviceId,
          },
        );
        const promotedId = state.handshake?.daemonId?.trim() || deviceId;
        return (
          this.buildDevicesSnapshot().devices.find((d) => d.deviceId === promotedId) ??
          this.buildFallbackDeviceRecord(promotedId)
        );
      }
    }

    // 4. 若当前已有已配对 Hub，尝试按 daemonId 直接经 Hub 建连
    const hasPaired = await this.hasPairedHubSession();
    if (hasPaired) {
      const res = await this.hubClient.connectNode(deviceId);
      if (!res.ok) {
        throw Object.assign(new Error(res.error), res.mismatch ? { mismatch: res.mismatch } : {});
      }
      return (
        this.buildDevicesSnapshot().devices.find((d) => d.deviceId === res.daemonId) ??
        this.buildFallbackDeviceRecord(res.daemonId)
      );
    }

    throw new Error(`未找到可连接的远端设备：${deviceId}`);
  }

  private async probeDeviceRoutesInWeb(rawDeviceId: string): Promise<DeviceRouteProbeResultDto> {
    const deviceId = rawDeviceId.trim();
    const slot = this.nodeSlots.get(deviceId);
    const hubNode = this.findKnownHubNodeByDaemonId(deviceId);
    const candidates: DeviceRouteCandidateProbeDto[] = [];

    if (slot && slot.connectionState.status === 'connected') {
      const isRelay = slot.config.mode === 'remote' && slot.config.remote.transport === 'hub_zk_relay';
      const activeLinkKind: DeviceActiveLinkKind = isRelay ? 'hub_zk_relay' : 'connect_https';
      candidates.push({
        kind: isRelay ? 'hub_zk_relay' : 'custom',
        addr: slot.connectionState.endpointAddress || slot.connectBaseUrl || '',
        reachable: true,
        latencyMs: slot.connectionState.latencyMs ?? null,
      });
      return {
        deviceId,
        promoted: false,
        activeLinkKind,
        endpointAddress: slot.connectionState.endpointAddress,
        latencyMs: slot.connectionState.latencyMs ?? null,
        candidates,
      };
    }

    if (hubNode) {
      candidates.push({
        kind: 'hub_zk_relay',
        addr: hubNode.hubUrl ? `hub://${safeExtractHost(hubNode.hubUrl)}/${hubNode.daemonId}` : hubNode.daemonId,
        reachable: hubNode.online,
        latencyMs: null,
        ...(hubNode.online ? {} : { error: '设备当前未在线' }),
      });
    }

    return {
      deviceId,
      promoted: false,
      activeLinkKind: 'disconnected',
      endpointAddress: slot?.connectionState.endpointAddress ?? '',
      latencyMs: null,
      candidates,
    };
  }

  private getRoutingPolicy(): RoutingPolicy {
    return sanitizeRoutingPolicy(
      readPreferencesFromStorage().routing ?? this.memoryPreferences.routing,
      DEFAULT_ROUTING_POLICY,
    );
  }

  private mergeKnownHubNodes(nodes: readonly HubNodeInfo[], scopedHubUrl?: string): void {
    if (scopedHubUrl) {
      const cleanScope = scopedHubUrl.replace(/\/+$/, '').toLowerCase();
      for (const [key, entry] of Array.from(this.knownHubNodes.entries())) {
        if ((entry.hubUrl ?? '').replace(/\/+$/, '').toLowerCase() === cleanScope) {
          this.knownHubNodes.delete(key);
        }
      }
    } else {
      this.knownHubNodes.clear();
    }
    for (const node of nodes) {
      if (!node.daemonId?.trim()) continue;
      const key = `${(node.hubUrl ?? '').replace(/\/+$/, '').toLowerCase()}::${node.daemonId.trim()}`;
      this.knownHubNodes.set(key, node);
    }
    this.emitDevicesStateChanged();
  }

  private pruneKnownHubNodes(scopedHubUrl?: string): void {
    if (!scopedHubUrl) {
      this.knownHubNodes.clear();
    } else {
      const cleanScope = scopedHubUrl.replace(/\/+$/, '').toLowerCase();
      for (const [key, entry] of Array.from(this.knownHubNodes.entries())) {
        if ((entry.hubUrl ?? '').replace(/\/+$/, '').toLowerCase() === cleanScope) {
          this.knownHubNodes.delete(key);
        }
      }
    }
    this.emitDevicesStateChanged();
  }

  private findKnownHubNodeByDaemonId(daemonId: string): HubNodeInfo | undefined {
    let fallback: HubNodeInfo | undefined;
    for (const node of this.knownHubNodes.values()) {
      if (node.daemonId !== daemonId) continue;
      if (node.online) return node;
      fallback ??= node;
    }
    return fallback;
  }

  private async refreshKnownHubNodesBestEffort(): Promise<void> {
    try {
      const paired = await this.hasPairedHubSession();
      if (!paired) return;
      await this.hubClient.listMyNodes();
    } catch {
      // Hub 离线或未授权时静默回退至已缓存目录与活跃槽位
    }
  }

  private buildDevicesSnapshot(): DevicesStateSnapshot {
    const metadataMap = readDevicesMetadataFromStorage(this.deviceMetadata);
    this.deviceMetadata = metadataMap;
    const profiles = readProfilesFromStorage(this.memoryProfiles);
    const merged = new Map<
      string,
      {
        deviceId: string;
        daemonId: string | null;
        profileId?: string;
        hostname: string;
        osArch?: string;
        hubUrls: Set<string>;
        onlineInHub: boolean;
        hubLastSeenUnixMs: number | null;
        directEndpoints: DirectEndpointHintDto[];
        directCertSha256?: string;
        profileAddress?: string;
        slot?: WebNodeSlot;
      }
    >();

    // 1. 融合已知 Hub 节点目录
    for (const hubNode of this.knownHubNodes.values()) {
      const id = hubNode.daemonId.trim();
      if (!id) continue;
      let acc = merged.get(id);
      if (!acc) {
        acc = {
          deviceId: id,
          daemonId: id,
          hostname: hubNode.hostname || id,
          osArch: hubNode.osArch || undefined,
          hubUrls: new Set<string>(),
          onlineInHub: false,
          hubLastSeenUnixMs: null,
          directEndpoints: [],
        };
        merged.set(id, acc);
      }
      if (hubNode.hubUrl) acc.hubUrls.add(hubNode.hubUrl);
      if (hubNode.online) acc.onlineInHub = true;
      if (hubNode.hostname && (!acc.hostname || acc.hostname === id)) {
        acc.hostname = hubNode.hostname;
      }
      if (hubNode.osArch && !acc.osArch) {
        acc.osArch = hubNode.osArch;
      }
      if (hubNode.lastSeenUnixMs > 0) {
        acc.hubLastSeenUnixMs = Math.max(acc.hubLastSeenUnixMs ?? 0, hubNode.lastSeenUnixMs);
      }
      if (hubNode.directEndpoints && hubNode.directEndpoints.length > 0 && acc.directEndpoints.length === 0) {
        acc.directEndpoints = [...hubNode.directEndpoints];
      }
      if (hubNode.directCertSha256 && !acc.directCertSha256) {
        acc.directCertSha256 = hubNode.directCertSha256;
      }
    }

    // 2. 融合已保存的 connect_https 档案（纯 Web 自动跳过自签 direct_tcp / ssh_tunnel）
    for (const profile of profiles) {
      if (profile.transport !== 'connect_https') continue;
      const key = profile.lastKnownDaemonId?.trim() || `profile:${profile.id}`;
      let acc = merged.get(key);
      if (!acc) {
        acc = {
          deviceId: key,
          daemonId: profile.lastKnownDaemonId?.trim() || null,
          profileId: profile.id,
          hostname: profile.name || key,
          hubUrls: new Set<string>(),
          onlineInHub: false,
          hubLastSeenUnixMs: null,
          directEndpoints: [],
          profileAddress: profile.address,
        };
        merged.set(key, acc);
      } else {
        acc.profileId ??= profile.id;
        acc.profileAddress ??= profile.address;
      }
    }

    // 3. 融合多活池活跃槽位
    for (const slot of this.nodeSlots.values()) {
      const key = slot.nodeId;
      let acc = merged.get(key);
      const hs = slot.connectionState.handshake;
      if (!acc) {
        acc = {
          deviceId: key,
          daemonId: hs?.daemonId?.trim() || (key.startsWith('profile:') || key.startsWith('https:') ? null : key),
          profileId: slot.profileId,
          hostname: hs?.hostname?.trim() || key,
          osArch:
            hs?.daemonOs && hs?.daemonArch ? `${hs.daemonOs}/${hs.daemonArch}` : undefined,
          hubUrls: new Set<string>(),
          onlineInHub: false,
          hubLastSeenUnixMs: null,
          directEndpoints: [],
        };
        merged.set(key, acc);
      }
      acc.slot = slot;
      if (hs?.daemonId?.trim()) acc.daemonId = hs.daemonId.trim();
      if (hs?.hostname?.trim()) acc.hostname = hs.hostname.trim();
      if (hs?.daemonOs && hs?.daemonArch) acc.osArch = `${hs.daemonOs}/${hs.daemonArch}`;
      if (slot.hubUrl) acc.hubUrls.add(slot.hubUrl);
      if (slot.profileId) acc.profileId = slot.profileId;
      if (slot.directEndpoints.length > 0) acc.directEndpoints = [...slot.directEndpoints];
      if (slot.directCertSha256) acc.directCertSha256 = slot.directCertSha256;
    }

    const devices: DeviceRecord[] = [];
    for (const acc of merged.values()) {
      const meta = metadataMap[acc.deviceId];
      const slot = acc.slot;
      const status = slot?.connectionState.status ?? 'disconnected';
      const activeLinkKind: DeviceActiveLinkKind =
        slot && (status === 'connected' || status === 'connecting')
          ? slot.config.mode === 'remote' && slot.config.remote.transport === 'hub_zk_relay'
            ? 'hub_zk_relay'
            : 'connect_https'
          : 'disconnected';
      const transportLabel =
        activeLinkKind === 'hub_zk_relay'
          ? '中继加密连接'
          : activeLinkKind === 'connect_https'
            ? 'HTTPS 直连'
            : '';
      const hubUrls = Array.from(acc.hubUrls);
      const endpointAddress =
        slot?.connectionState.endpointAddress ||
        acc.profileAddress ||
        (hubUrls[0] && acc.daemonId ? `hub://${safeExtractHost(hubUrls[0])}/${acc.daemonId}` : '');

      devices.push({
        deviceId: acc.deviceId,
        daemonId: acc.daemonId,
        ...(acc.profileId ? { profileId: acc.profileId } : {}),
        isLocal: false,
        hostname: acc.hostname || meta?.lastKnownHostname || acc.deviceId,
        ...(acc.osArch ? { osArch: acc.osArch } : {}),
        alias: meta?.alias ?? '',
        colorToken: meta?.colorToken ?? pickDefaultDeviceColor(acc.deviceId, false),
        autoConnect: meta?.autoConnect ?? false,
        routePolicy: meta?.routePolicy ?? 'inherit',
        allowBrowserCookieSync: meta?.allowBrowserCookieSync ?? false,
        status,
        mode: slot ? slot.connectionState.mode : null,
        isLocalTransport: false,
        activeLinkKind,
        transportLabel,
        endpointAddress,
        latencyMs: slot?.connectionState.latencyMs ?? null,
        reconnecting: Boolean(slot?.connectionState.reconnecting),
        reconnectAttempt: slot?.connectionState.reconnectAttempt ?? 0,
        ...(slot?.connectionState.lastHeartbeatUnixMs !== undefined
          ? { lastHeartbeatUnixMs: slot.connectionState.lastHeartbeatUnixMs }
          : {}),
        ...(slot?.connectionState.reconnectSinceUnixMs !== undefined
          ? { reconnectSinceUnixMs: slot.connectionState.reconnectSinceUnixMs }
          : {}),
        ...(slot?.connectionState.passiveDisconnect ? { passiveDisconnect: true } : {}),
        error: slot?.connectionState.error ?? null,
        connectedAtUnixMs: slot?.connectionState.connectedAtUnixMs ?? null,
        lastSeenUnixMs:
          slot?.connectionState.connectedAtUnixMs ??
          acc.hubLastSeenUnixMs ??
          meta?.lastSeenUnixMs ??
          null,
        hubUrls,
        onlineInHub: acc.onlineInHub,
        directEndpoints: acc.directEndpoints,
        ...(acc.directCertSha256 ? { directCertSha256: acc.directCertSha256 } : {}),
        directAuthReady: false,
        handshake: slot?.connectionState.handshake ?? null,
        harnesses: slot ? [...slot.connectionState.harnesses] : [],
      });
    }

    const activeDeviceIds = devices
      .filter((d) => d.status === 'connected' || d.status === 'connecting')
      .map((d) => d.deviceId);

    return {
      devices,
      routingPolicy: this.getRoutingPolicy(),
      localDeviceId: null,
      activeDeviceIds,
      maxSoftConcurrent: MAX_WEB_SOFT_CONCURRENT,
      maxHardConcurrent: MAX_WEB_HARD_CONCURRENT,
    };
  }

  private buildFallbackDeviceRecord(deviceId: string): DeviceRecord {
    const meta = this.deviceMetadata[deviceId];
    return {
      deviceId,
      daemonId: deviceId.startsWith('profile:') ? null : deviceId,
      isLocal: false,
      hostname: meta?.lastKnownHostname || deviceId,
      alias: meta?.alias ?? '',
      colorToken: meta?.colorToken ?? pickDefaultDeviceColor(deviceId, false),
      autoConnect: meta?.autoConnect ?? false,
      routePolicy: meta?.routePolicy ?? 'inherit',
      allowBrowserCookieSync: meta?.allowBrowserCookieSync ?? false,
      status: 'disconnected',
      mode: null,
      isLocalTransport: false,
      activeLinkKind: 'disconnected',
      transportLabel: '',
      endpointAddress: '',
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
      error: null,
      connectedAtUnixMs: null,
      lastSeenUnixMs: meta?.lastSeenUnixMs ?? null,
      hubUrls: [],
      onlineInHub: false,
      directEndpoints: [],
      directAuthReady: false,
      handshake: null,
      harnesses: [],
    };
  }

  private emitDevicesStateChanged(): void {
    if (this.devicesStateListeners.size === 0) return;
    const snapshot = this.buildDevicesSnapshot();
    for (const listener of this.devicesStateListeners) {
      listener(snapshot);
    }
  }

  private resolveDiagnosticHandles(
    targetNodeIds?: readonly string[],
  ): readonly WebDiagnosticsNodeHandle[] {
    const requested = (targetNodeIds ?? [])
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
    const ids =
      requested.length > 0
        ? requested
        : Array.from(this.nodeSlots.values())
            .filter((s) => s.connectionState.status === 'connected')
            .map((s) => s.nodeId);

    return ids.map((nodeId) => {
      const endpointFn = () => this.getEndpointConfigForNode(nodeId);
      return {
        nodeId,
        alias: this.deviceMetadata[nodeId]?.alias || undefined,
        getConnectionState: () => this.cloneConnectionState(this.getSlotConnectionState(nodeId)),
        isConnected: () => {
          const slot = this.nodeSlots.get(nodeId);
          return Boolean(slot && slot.connectionState.status === 'connected' && slot.connectBaseUrl);
        },
        exportDaemonLogsRpc: (req) => serviceRpc.exportDiagnosticLogsViaConnect(endpointFn(), req),
        getDaemonDiagnosticsRpc: () => serviceRpc.getDiagnosticsViaConnect(endpointFn()),
        getDaemonIdentityRpc: () => serviceRpc.getIdentityViaConnect(endpointFn()),
      };
    });
  }

  private clearSlotEndpointState(slot: WebNodeSlot): BrowserHubRelaySession | null {
    this.clearSlotLivenessBudgetTimer(slot);
    const previousRelay = slot.activeRelaySession;
    const cancelReconnect = slot.cancelRelayReconnect;
    slot.cancelRelayReconnect = null;
    slot.relayReconnectPromise = null;
    cancelReconnect?.();
    slot.activeRelaySession = null;
    slot.activeFetchImpl = null;
    slot.smoothedRelayLatencyMs = null;
    slot.connectTransport = null;
    slot.connectBaseUrl = null;
    slot.bearerToken = null;
    this.hubClient.unregisterActiveTunnel(slot.nodeId);
    return previousRelay;
  }

  private clearSlotLivenessBudgetTimer(slot: WebNodeSlot): void {
    if (slot.reconnectBudgetTimer !== null) {
      clearTimeout(slot.reconnectBudgetTimer);
      slot.reconnectBudgetTimer = null;
    }
  }

  private handleWebNodeNoticeLiveness(event: WebNodeNoticeLivenessEvent): void {
    const slot = this.nodeSlots.get(event.nodeId);
    if (!slot || slot.connectionState.status !== 'connected') {
      return;
    }
    const expectedGen = slot.generation;

    if (event.kind === 'alive') {
      slot.lastHeartbeatUnixMs = event.receivedAtUnixMs;
      if (!slot.relayReconnectPromise && (slot.connectionState.reconnecting || slot.reconnectSinceUnixMs !== null)) {
        this.clearSlotLivenessBudgetTimer(slot);
        slot.reconnectSinceUnixMs = null;
        slot.lastLivenessError = null;
        slot.passiveDisconnect = false;
        this.updateSlotConnectionState(slot, {
          ...slot.connectionState,
          reconnecting: false,
          reconnectAttempt: 0,
          reconnectSinceUnixMs: null,
          lastHeartbeatUnixMs: event.receivedAtUnixMs,
          passiveDisconnect: false,
          error: null,
        });
      } else {
        slot.connectionState = {
          ...slot.connectionState,
          lastHeartbeatUnixMs: event.receivedAtUnixMs,
        };
        if (this.focusedNodeId === slot.nodeId) {
          this.connectionState = slot.connectionState;
        }
      }
      const prevEpoch = slot.connectionState.handshake?.daemonEpoch ?? '';
      const epochChanged =
        event.epochChanged || Boolean(prevEpoch && event.daemonEpoch && prevEpoch !== event.daemonEpoch);
      if (epochChanged) {
        void this.refreshWebSlotAfterEpochChange(slot, expectedGen);
      }
      return;
    }

    // Web 端 hub_zk_relay 双源仲裁：隧道自动换票重连期间暂停 WatchNotices 独立探测与 60s 计时（design/0094）
    if (slot.relayReconnectPromise !== null) {
      return;
    }

    if (event.kind === 'soft_timeout') {
      void this.probeWebSlotHandshake(slot, event.gen);
      return;
    }

    if (event.fatal) {
      this.streamHub.stopWatchNotices(slot.nodeId);
      this.failWebSlotPassively(slot, event.error);
      return;
    }
    this.enterWebSlotReconnecting(slot, event.error, event.attempt);
  }

  private enterWebSlotReconnecting(slot: WebNodeSlot, errorMsg: string, attemptHint?: number): void {
    if (slot.connectionState.status !== 'connected' || slot.relayReconnectPromise !== null) {
      return;
    }
    const nowMs = this.nowFn();
    slot.lastLivenessError = errorMsg || slot.lastLivenessError;
    if (slot.reconnectSinceUnixMs === null) {
      slot.reconnectSinceUnixMs = nowMs;
      const attempt = Math.max(1, attemptHint ?? 1);
      this.armWebSlotReconnectBudgetTimer(slot);
      this.updateSlotConnectionState(slot, {
        ...slot.connectionState,
        reconnecting: true,
        reconnectAttempt: attempt,
        reconnectSinceUnixMs: nowMs,
      });
      return;
    }

    if (nowMs - slot.reconnectSinceUnixMs >= WEB_RECONNECT_MAX_WINDOW_MS) {
      this.streamHub.stopWatchNotices(slot.nodeId);
      this.failWebSlotPassively(slot, slot.lastLivenessError || errorMsg);
      return;
    }
    if (slot.reconnectBudgetTimer === null) {
      this.armWebSlotReconnectBudgetTimer(slot);
    }
    const nextAttempt = Math.max((slot.connectionState.reconnectAttempt ?? 0) + 1, attemptHint ?? 1);
    this.updateSlotConnectionState(slot, {
      ...slot.connectionState,
      reconnecting: true,
      reconnectAttempt: nextAttempt,
      reconnectSinceUnixMs: slot.reconnectSinceUnixMs,
    });
  }

  private armWebSlotReconnectBudgetTimer(slot: WebNodeSlot): void {
    this.clearSlotLivenessBudgetTimer(slot);
    const expectedGen = slot.generation;
    const since = slot.reconnectSinceUnixMs ?? this.nowFn();
    const remainMs = Math.max(0, WEB_RECONNECT_MAX_WINDOW_MS - (this.nowFn() - since));
    slot.reconnectBudgetTimer = setTimeout(() => {
      slot.reconnectBudgetTimer = null;
      if (
        slot.generation !== expectedGen ||
        slot.connectionState.status !== 'connected' ||
        slot.relayReconnectPromise !== null
      ) {
        return;
      }
      this.streamHub.stopWatchNotices(slot.nodeId);
      this.failWebSlotPassively(
        slot,
        slot.lastLivenessError || '服务连接已中断且重连超时，请点击重新连接',
      );
    }, remainMs);
  }

  private probeWebSlotHandshake(slot: WebNodeSlot, noticeGen?: number): Promise<boolean> {
    if (slot.livenessProbeInFlight) {
      return slot.livenessProbeInFlight;
    }
    const expectedGen = slot.generation;
    const prevEpoch = slot.connectionState.handshake?.daemonEpoch ?? '';
    const ep = this.getEndpointConfigForNode(slot.nodeId);
    if (!ep.baseUrl) {
      return Promise.resolve(false);
    }
    let task: Promise<boolean> | null = null;
    task = (async (): Promise<boolean> => {
      try {
        const rawFreshHs = await invokeConnectUnary<
          Record<string, unknown>,
          Partial<HandshakeResponse__Output>
        >(
          ep,
          'verdor.core.v1.NodeService',
          'Handshake',
          {
            clientKind: 'web',
            clientId: this.memoryPreferences.clientId,
            clientVersion: 'web',
            protocolVersion: 1,
          },
          { timeoutMs: WEB_LIVENESS_PROBE_TIMEOUT_MS },
        );
        const freshHs = normalizeHandshakeResponse(rawFreshHs);
        if (slot.generation !== expectedGen || slot.connectionState.status !== 'connected') {
          return false;
        }
        const nowMs = this.nowFn();
        slot.lastHeartbeatUnixMs = nowMs;
        const confirmed = this.streamHub.confirmNodeLivenessProbe(slot.nodeId, noticeGen);
        const wasReconnecting = Boolean(slot.connectionState.reconnecting || slot.reconnectSinceUnixMs !== null);
        if (wasReconnecting && !slot.relayReconnectPromise) {
          this.clearSlotLivenessBudgetTimer(slot);
          slot.reconnectSinceUnixMs = null;
          slot.lastLivenessError = null;
          slot.passiveDisconnect = false;
          this.updateSlotConnectionState(slot, {
            ...slot.connectionState,
            reconnecting: false,
            reconnectAttempt: 0,
            reconnectSinceUnixMs: null,
            lastHeartbeatUnixMs: nowMs,
            passiveDisconnect: false,
            error: null,
          });
        } else {
          slot.connectionState = {
            ...slot.connectionState,
            lastHeartbeatUnixMs: nowMs,
          };
          if (this.focusedNodeId === slot.nodeId) {
            this.connectionState = slot.connectionState;
          }
        }
        if ((!confirmed || wasReconnecting) && !slot.relayReconnectPromise && slot.connectBaseUrl) {
          this.streamHub.startWatchNotices(this.getEndpointConfigForNode(slot.nodeId), 0, 0, slot.nodeId);
        }
        if (prevEpoch && freshHs?.daemonEpoch && prevEpoch !== freshHs.daemonEpoch) {
          void this.refreshWebSlotAfterEpochChange(slot, expectedGen, freshHs);
        }
        return true;
      } catch (err) {
        if (
          slot.generation !== expectedGen ||
          slot.connectionState.status !== 'connected' ||
          slot.relayReconnectPromise !== null
        ) {
          return false;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        if (isFatalWebLivenessError(err, errMsg)) {
          this.streamHub.stopWatchNotices(slot.nodeId);
          this.failWebSlotPassively(slot, errMsg);
          return false;
        }
        this.enterWebSlotReconnecting(slot, errMsg);
        if (slot.connectBaseUrl && !this.streamHub.isWatchingNotices(slot.nodeId)) {
          this.streamHub.startWatchNotices(this.getEndpointConfigForNode(slot.nodeId), 0, 0, slot.nodeId);
        }
        return false;
      } finally {
        if (slot.livenessProbeInFlight === task) {
          slot.livenessProbeInFlight = null;
        }
      }
    })();

    slot.livenessProbeInFlight = task;
    return task;
  }

  private async refreshWebSlotAfterEpochChange(
    slot: WebNodeSlot,
    expectedGen: number,
    preFetchedHs?: HandshakeResponse__Output,
  ): Promise<void> {
    if (slot.epochRefreshInFlight) return;
    const ep = this.getEndpointConfigForNode(slot.nodeId);
    if (!ep.baseUrl) return;
    slot.epochRefreshInFlight = true;
    try {
      const [rawFreshHs, freshHarnesses] = await Promise.all([
        preFetchedHs
          ? Promise.resolve(preFetchedHs)
          : invokeConnectUnary<Record<string, unknown>, Partial<HandshakeResponse__Output>>(
              ep,
              'verdor.core.v1.NodeService',
              'Handshake',
              {
                clientKind: 'web',
                clientId: this.memoryPreferences.clientId,
                clientVersion: 'web',
                protocolVersion: 1,
              },
              { timeoutMs: WEB_LIVENESS_PROBE_TIMEOUT_MS },
            ),
        serviceRpc.listHarnessesViaConnect(ep, false).catch(() => slot.connectionState.harnesses),
      ]);
      const freshHs = normalizeHandshakeResponse(rawFreshHs);
      if (slot.generation !== expectedGen || slot.connectionState.status !== 'connected') {
        return;
      }
      this.updateSlotConnectionState(slot, {
        ...slot.connectionState,
        handshake: freshHs,
        harnesses: [...freshHarnesses],
      });
      this.streamHub.refreshNodeSessionSnapshots(slot.nodeId, ep);
    } catch {
      // 静默容忍短暂抖动，交由后续看门狗闭环
    } finally {
      slot.epochRefreshInFlight = false;
    }
  }

  private failWebSlotPassively(slot: WebNodeSlot, errorMessage: string): void {
    this.clearSlotLivenessBudgetTimer(slot);
    const prevRelay = this.clearSlotEndpointState(slot);
    if (prevRelay) {
      void prevRelay.close().catch(() => undefined);
    }
    this.streamHub.abortNodeStreamsAndFlush(slot.nodeId);
    slot.reconnectSinceUnixMs = null;
    slot.lastLivenessError = null;
    slot.passiveDisconnect = true;

    this.updateSlotConnectionState(slot, {
      ...slot.connectionState,
      status: 'error',
      error: errorMessage,
      connectedAtUnixMs: null,
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
      reconnectSinceUnixMs: null,
      passiveDisconnect: true,
      lastPingUnixMs: null,
    });
  }

  private handleDocumentVisibilityChange(): void {
    if (typeof document === 'undefined') return;
    const hidden = document.visibilityState === 'hidden';
    this.streamHub.setVisibilityWatchdogPaused(hidden);
    if (hidden) {
      return;
    }
    const nowMs = this.nowFn();
    for (const slot of this.nodeSlots.values()) {
      if (
        slot.connectionState.status !== 'connected' ||
        !slot.connectBaseUrl ||
        slot.relayReconnectPromise !== null
      ) {
        continue;
      }
      const baseline = slot.lastHeartbeatUnixMs ?? slot.connectionState.connectedAtUnixMs ?? 0;
      if (nowMs - baseline > WEB_VISIBILITY_RESUME_PROBE_THRESHOLD_MS) {
        void this.probeWebSlotHandshake(slot);
      }
    }
  }

  private getEndpointConfig(): ConnectEndpointConfig {
    const targetId = this.resolveTargetNodeId();
    return this.root.getEndpointConfigForNode(targetId ?? null);
  }

  private getEndpointConfigForNode(nodeId: string | null | undefined): ConnectEndpointConfig {
    const cleanId = nodeId?.trim();
    const slot = cleanId ? this.nodeSlots.get(cleanId) : undefined;
    if (!slot) {
      const legacySelf = this as unknown as {
        connectBaseUrl?: string | null;
        bearerToken?: string | null;
      };
      const legacyBaseUrl = typeof legacySelf.connectBaseUrl === 'string' && legacySelf.connectBaseUrl
        ? legacySelf.connectBaseUrl
        : null;
      return {
        baseUrl: legacyBaseUrl,
        bearerToken: typeof legacySelf.bearerToken === 'string' ? legacySelf.bearerToken : null,
        clientId: this.memoryPreferences.clientId,
        ...(cleanId ? { nodeId: cleanId } : {}),
        ...(legacyBaseUrl ? { fetchImpl: this.fetchImpl } : {}),
      };
    }
    const baseUrl = slot.connectBaseUrl;
    const relayFetchAvailable =
      slot.activeFetchImpl !== null || slot.relayReconnectPromise !== null;
    return {
      baseUrl,
      bearerToken: slot.bearerToken,
      clientId: this.memoryPreferences.clientId,
      nodeId: slot.nodeId,
      // 虚拟中继主机严禁回落至普通明网 fetchImpl（重连期间经 slot.dynamicRelayFetch 等待新隧道就绪）
      fetchImpl: isVirtualRelayUrl(baseUrl)
        ? relayFetchAvailable
          ? slot.dynamicRelayFetch
          : undefined
        : (slot.activeFetchImpl ?? this.fetchImpl),
    };
  }

  private handleRelayPingRtt(
    slot: WebNodeSlot,
    session: BrowserHubRelaySession,
    rawRttMs: number,
    expectedGen: number,
  ): void {
    if (
      expectedGen !== slot.generation ||
      slot.activeRelaySession !== session ||
      slot.connectionState.status !== 'connected'
    ) {
      return;
    }
    const clamped = Math.max(0, Math.round(rawRttMs));
    const smoothed =
      slot.smoothedRelayLatencyMs === null
        ? clamped
        : Math.max(0, Math.round(slot.smoothedRelayLatencyMs * 0.7 + clamped * 0.3));
    slot.smoothedRelayLatencyMs = smoothed;
    this.updateSlotConnectionState(slot, {
      ...slot.connectionState,
      latencyMs: smoothed,
      lastPingUnixMs: this.nowFn(),
    });
  }

  private handleRelaySessionClosed(
    slot: WebNodeSlot,
    session: BrowserHubRelaySession,
    err?: Error,
  ): void {
    if (slot.activeRelaySession !== session) {
      return;
    }
    slot.activeRelaySession = null;
    slot.activeFetchImpl = null;

    const cfg = slot.config;
    if (
      this.maxRelayReconnectAttempts > 0 &&
      !this.hubZkRelayConnector &&
      cfg.mode === 'remote' &&
      cfg.remote.transport === 'hub_zk_relay' &&
      cfg.remote.nodeId?.trim()
    ) {
      if (slot.relayReconnectPromise) {
        return;
      }
      // BUG 0184 (P0-2)：必须在同步栈内（任何 await 之前）立即挂载 slot.relayReconnectPromise，
      // 确保同一微任务轮次被唤醒的 WatchSession / 并发 Unary RPC 零空窗挂起等待新隧道就绪！
      let resolveGate!: () => void;
      let rejectGate!: (reason: Error) => void;
      let activeBackoffTimer: ReturnType<typeof setTimeout> | null = null;
      let wakeBackoffSleep: (() => void) | null = null;
      let settled = false;
      const gate = new Promise<void>((resolve, reject) => {
        resolveGate = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        rejectGate = (reason: Error) => {
          if (settled) return;
          settled = true;
          reject(reason);
        };
      });
      void gate.catch(() => undefined);
      slot.relayReconnectPromise = gate;
      // 双源仲裁：Web 中继隧道接管重连后立即暂停 WatchNotices 独立 60s 计时与流重试（design/0094）
      this.clearSlotLivenessBudgetTimer(slot);
      this.streamHub.stopWatchNotices(slot.nodeId);
      if (slot.reconnectSinceUnixMs === null) {
        slot.reconnectSinceUnixMs = this.nowFn();
      }
      slot.cancelRelayReconnect = () => {
        if (activeBackoffTimer !== null) {
          clearTimeout(activeBackoffTimer);
          activeBackoffTimer = null;
        }
        wakeBackoffSleep?.();
        wakeBackoffSleep = null;
        rejectGate(new Error('连接已取消'));
      };

      const sleepBackoff = (ms: number): Promise<void> =>
        new Promise<void>((resolve) => {
          wakeBackoffSleep = resolve;
          activeBackoffTimer = setTimeout(() => {
            activeBackoffTimer = null;
            wakeBackoffSleep = null;
            resolve();
          }, ms);
        });

      const gen = slot.generation;
      const daemonId = cfg.remote.nodeId.trim();
      const hubUrl = cfg.remote.hubUrl?.trim() || undefined;
      void this.startRelayAutoReconnect({
        slot,
        gen,
        daemonId,
        hubUrl,
        initialErr: err,
        resolveGate,
        rejectGate,
        sleepBackoff,
      });
      return;
    }

    this.failRelayConnectionTerminally(slot, err);
  }

  private async startRelayAutoReconnect(params: {
    readonly slot: WebNodeSlot;
    readonly gen: number;
    readonly daemonId: string;
    readonly hubUrl: string | undefined;
    readonly initialErr?: Error;
    readonly resolveGate: () => void;
    readonly rejectGate: (reason: Error) => void;
    readonly sleepBackoff: (ms: number) => Promise<void>;
  }): Promise<void> {
    const { slot, gen, daemonId, hubUrl, initialErr, resolveGate, rejectGate, sleepBackoff } = params;

    const hasPairedSession = await this.hasPairedHubSession(hubUrl);
    if (gen !== slot.generation) {
      rejectGate(new Error('连接已取消'));
      return;
    }
    if (!hasPairedSession) {
      slot.cancelRelayReconnect = null;
      slot.relayReconnectPromise = null;
      rejectGate(initialErr ?? new Error('中继加密隧道已断开'));
      this.failRelayConnectionTerminally(slot, initialErr);
      return;
    }

    let lastErr: Error | undefined = initialErr;
    for (let attempt = 1; attempt <= this.maxRelayReconnectAttempts; attempt++) {
      if (gen !== slot.generation) {
        rejectGate(new Error('连接已取消'));
        return;
      }

      this.updateSlotConnectionState(slot, {
        ...slot.connectionState,
        reconnecting: true,
        reconnectAttempt: attempt,
        reconnectSinceUnixMs: slot.reconnectSinceUnixMs,
      });

      const baseDelay = Math.min(
        8_000,
        this.relayReconnectInitialBackoffMs * 2 ** (attempt - 1),
      );
      const jitter = 0.85 + Math.random() * 0.3;
      await sleepBackoff(Math.max(10, Math.round(baseDelay * jitter)));

      if (gen !== slot.generation) {
        rejectGate(new Error('连接已取消'));
        return;
      }

      try {
        const redialed = await redialWebHubRelaySession({
          daemonId,
          hubUrl,
          clientId: this.memoryPreferences.clientId,
          deps: {
            tofuStore: this.hubClient.getTofuStore(),
            openRelaySession: (targetDaemonId, targetHubUrl) =>
              this.hubClient.openRelaySession(targetDaemonId, targetHubUrl),
            webSocketFactory: this.webSocketFactory,
            createBinaryTransport: this.createRelayBinaryTransport,
            yamuxOptions: this.yamuxOptions,
            onRelayPingRtt: (s, rttMs) => this.handleRelayPingRtt(slot, s, rttMs, gen),
            onRelaySessionClosed: (s, closeErr) => this.handleRelaySessionClosed(slot, s, closeErr),
          },
        });

        if (gen !== slot.generation) {
          await redialed.relaySession.close().catch(() => undefined);
          rejectGate(new Error('连接已取消'));
          return;
        }

        const prevEpoch = slot.connectionState.handshake?.daemonEpoch ?? '';
        const recoveredNow = this.nowFn();
        slot.connectBaseUrl = 'http://verdor-relay.internal';
        slot.bearerToken = null;
        slot.connectTransport = redialed.connectTransport;
        slot.activeFetchImpl = redialed.relaySession.fetch;
        slot.activeRelaySession = redialed.relaySession;
        slot.hubUrl = redialed.normalizedHubUrl;
        this.hubClient.registerActiveTunnel(slot.nodeId, redialed.normalizedHubUrl);
        slot.cancelRelayReconnect = null;
        slot.relayReconnectPromise = null;
        slot.lastHeartbeatUnixMs = recoveredNow;
        slot.reconnectSinceUnixMs = null;
        slot.passiveDisconnect = false;
        slot.lastLivenessError = null;
        this.clearSlotLivenessBudgetTimer(slot);

        this.updateSlotConnectionState(slot, {
          ...slot.connectionState,
          status: 'connected',
          handshake: redialed.handshake,
          reconnecting: false,
          reconnectAttempt: 0,
          reconnectSinceUnixMs: null,
          lastHeartbeatUnixMs: recoveredNow,
          passiveDisconnect: false,
          error: null,
        });

        resolveGate();

        const ep = this.getEndpointConfigForNode(slot.nodeId);
        // 隧道恢复后无条件重启节点级 WatchNotices 保活流
        this.streamHub.startWatchNotices(ep, 0, 0, slot.nodeId);
        if (this.streamHub.hasCallbackListeners()) {
          this.streamHub.startSubscribeCallbacks(ep, 0, slot.nodeId);
        }
        if (prevEpoch && redialed.handshake.daemonEpoch && prevEpoch !== redialed.handshake.daemonEpoch) {
          void this.refreshWebSlotAfterEpochChange(slot, gen, redialed.handshake);
        }
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (isTerminalWebRelayReconnectError(err)) {
          break;
        }
      }
    }

    if (gen !== slot.generation) {
      rejectGate(new Error('连接已取消'));
      return;
    }

    const terminalErr = lastErr ?? initialErr ?? new Error('中继自动重连失败');
    slot.cancelRelayReconnect = null;
    slot.relayReconnectPromise = null;
    rejectGate(terminalErr);
    this.failRelayConnectionTerminally(slot, terminalErr);
  }

  private async hasPairedHubSession(hubUrl?: string): Promise<boolean> {
    try {
      const list = await this.hubClient.listSessions();
      if (list.length === 0) {
        return false;
      }
      if (!hubUrl) {
        return list.some((item) => item.paired);
      }
      const cleanTarget = hubUrl.replace(/\/+$/, '').toLowerCase();
      return list.some(
        (item) => item.paired && item.hubUrl.replace(/\/+$/, '').toLowerCase() === cleanTarget,
      );
    } catch {
      return false;
    }
  }

  private failRelayConnectionTerminally(slot: WebNodeSlot, err?: Error): void {
    this.clearSlotLivenessBudgetTimer(slot);
    this.clearSlotEndpointState(slot);
    this.streamHub.abortNodeStreamsAndFlush(slot.nodeId);
    slot.reconnectSinceUnixMs = null;
    slot.passiveDisconnect = true;

    const message = err
      ? `中继加密隧道已断开：${err.message}`
      : '中继加密隧道已断开，请重新连接目标设备';

    this.updateSlotConnectionState(slot, {
      ...slot.connectionState,
      status: 'error',
      error: message,
      connectedAtUnixMs: null,
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
      reconnectSinceUnixMs: null,
      passiveDisconnect: true,
      lastPingUnixMs: null,
    });
  }

  /** 纯 Web 运行时同步更新客户端语言标识（无主进程菜单，直接返回规范语言）。 */
  setAppLocale(locale: string): Promise<string> {
    return Promise.resolve(locale);
  }

  /** 读取浏览器当前系统语言标识。 */
  getSystemLocale(): Promise<string> {
    if (typeof navigator !== 'undefined') {
      return Promise.resolve(navigator.languages?.[0] ?? navigator.language ?? '');
    }
    return Promise.resolve('');
  }

  private updateSlotConnectionState(slot: WebNodeSlot, next: ConnectionState): void {
    slot.connectionState = next;
    if (this.focusedNodeId === slot.nodeId) {
      this.connectionState = next;
      this.streamHub.emitConnectionState(next);
    }
    this.updaterBridge.handleConnectionStateChanged(next, slot.nodeId);
    this.emitDevicesStateChanged();
  }
}

function safeExtractHost(urlStr: string): string {
  try {
    return new URL(urlStr).host || urlStr;
  } catch {
    return urlStr;
  }
}

/**
 * 创建纯静态 Web 运行时使用的 {@link WebConnectAdapter} 实例。
 *
 * @param options - 可选传输、批处理窗口与中继扩展配置
 * @returns 新建的 {@link WebConnectAdapter} 实例（使用完毕后应调用 `.dispose()` 清理资源）
 */
export function createWebAdapter(options?: WebAdapterOptions): WebConnectAdapter {
  return new WebConnectAdapter(options);
}

// ==============================
// 私有重连分类与取消信号等待辅助
// ==============================

function isFatalWebLivenessError(err: unknown, message: string): boolean {
  if (isTerminalWebRelayReconnectError(err)) {
    return true;
  }
  return /\b(?:unauthenticated|permission_denied)\b|HTTP\s*(?:401|403)\b|cert(?:ificate)?[\s_-]*fingerprint|tofu[\s_-]*mismatch|pubkey[\s_-]*mismatch/i.test(
    message,
  );
}

function isTerminalWebRelayReconnectError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (err instanceof PubKeyMismatchError) {
    return true;
  }
  const name = 'name' in err && typeof err.name === 'string' ? err.name : '';
  if (name === 'PubKeyMismatchError') {
    return true;
  }
  const code = 'code' in err && typeof err.code === 'string' ? err.code.toLowerCase() : '';
  return (
    code === 'pubkey_mismatch' ||
    code === 'tofu_storage_error' ||
    code === 'insecure_hub_url' ||
    code === 'invalid_pubkey_length' ||
    code === 'invalid_fingerprint' ||
    code === 'unauthenticated' ||
    code === 'permission_denied' ||
    code === 'invalid_argument'
  );
}

function waitForPromiseOrAbortSignal(
  promise: Promise<void>,
  signal?: AbortSignal | null,
): Promise<void> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error('请求已中止'),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new Error('请求已中止'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

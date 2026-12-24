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
import type {
  AutomationAPI,
  DesktopArtifactBridge,
  DesktopDiagnosticsBridge,
  DesktopNotificationsBridge,
  DesktopProjectBridge,
  DesktopUpdaterBridge,
  DesktopUsageBridge,
  HubApi,
  VerdorClient,
} from '@shared/contracts/desktop-api';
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
  CompletePluginMentionInput,
  CompletePluginMentionResult,
  CommitContinuationInput,
  CommitContinuationResponse__Output,
  ComposerDraftInput,
  ComposerDraft__Output,
  ContinuationSummaryStreamEnvelope,
  DaemonBrowserCookieEntry,
  DaemonBrowserImportCookiesResult,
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
  GetSessionCommandResultInput,
  GetSessionCommandResultResponse__Output,
  GetProviderUsageDetailInput,
  GetUsageOverviewInput,
  ProviderUsageDetailDto,
  RefreshProviderQuotaInput,
  RefreshProviderQuotaResult,
  UsageOverviewDto,
  GetTurnCheckpointDiffInput,
  GetTurnCheckpointDiffResponse__Output,
  ListTurnCheckpointsInput,
  ListTurnCheckpointsResponse__Output,
  RedoSessionInput,
  RedoSessionResponse__Output,
  RollbackSessionInput,
  RollbackSessionResponse__Output,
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
import {
  buildCanonicalArtifactRef,
  computeArtifactOriginHash,
  type ArtifactBlockedRequestReport,
} from '@shared/types/artifact';
import * as artifactRpc from './artifact-rpc';
import { WebArtifactBlobCache } from './artifact-rpc';
import { UnsupportedInWebRuntimeError } from '../capabilities';
import { establishWebConnection, redialWebHubRelaySession } from './connection';
import { WebHubClient } from './hub-client';
import type { BrowserHubRelaySession, BrowserWebSocketFactory } from './hub-relay-fetch';
import { WebNotificationsBridge } from './notifications';
import { WebDiagnosticsBridge } from './diagnostics';
import * as pluginRpc from './plugin-rpc';
import { isVirtualRelayUrl, type ConnectEndpointConfig } from './rpc';
import * as serviceRpc from './service-rpc';
import {
  patchPreferencesInStorage,
  readPreferencesFromStorage,
  readProfilesFromStorage,
  removeProfileFromStorage,
  upsertProfileInStorage,
} from './storage';
import { WebStreamHub } from './streams';
import { WebUpdaterBridge } from './updater';

// ==============================
// 导出配置接口、Web 适配器类与工厂函数
// ==============================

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

  /** 纯静态 Web 运行时不接管操作系统 `verdor://` 自定义协议，诚实降级为 `undefined`。 */
  readonly deepLink: undefined = undefined;

  /** 纯静态 Web 运行时不支持本地电脑控制，诚实降级为 `undefined`。 */
  readonly computer: undefined = undefined;

  /**
   * 纯静态 Web 运行时不持有 Electron 原生 `WebContentsView`（`canEmbedNativeBrowser === false`），
   * 诚实降级为 `undefined`；多会话浏览器的 `setActiveSession` / `suspendSessionSurfaces` / `disposeSessionSurfaces`
   * 在 Web 端由 `useBrowserStore.bySession` 内存分桶与 `RightSideBrowserTab` 懒加载 `<iframe>` 无缝承接。
   */
  readonly browser: undefined = undefined;

  private readonly updaterBridge: WebUpdaterBridge;
  private readonly notificationsBridge: WebNotificationsBridge;
  private readonly artifactBlobCache = new WebArtifactBlobCache();
  private readonly artifactBlockedListeners = new Set<
    (report: ArtifactBlockedRequestReport) => void
  >();
  private readonly artifactBlockedByOrigin = new Map<string, number>();
  private artifactTotalBlocked = 0;
  private lastConnectConfig: ConnectionConfig | null = null;
  private connectionState: ConnectionState;
  private connectTransport: Transport | null = null;
  private connectBaseUrl: string | null = null;
  private bearerToken: string | null = null;
  private activeFetchImpl: typeof globalThis.fetch | null = null;
  private activeRelaySession: BrowserHubRelaySession | null = null;
  private relayReconnectPromise: Promise<void> | null = null;
  private cancelRelayReconnect: (() => void) | null = null;
  private smoothedRelayLatencyMs: number | null = null;
  private readonly dynamicRelayFetch: typeof globalThis.fetch;
  private connectGeneration = 0;
  private hubRelayDialInFlight = false;
  private memoryProfiles: RemoteNodeProfile[] = [];
  private memoryPreferences: DesktopPreferences;

  /**
   * 构造纯 Web Connect 适配器实例并恢复 `localStorage` 中的非敏感偏好与节点档案。
   *
   * @param options - 可选传输、批处理窗口与中继扩展配置
   */
  constructor(options: WebAdapterOptions = {}) {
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
    this.dynamicRelayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!this.activeFetchImpl && this.relayReconnectPromise) {
        await waitForPromiseOrAbortSignal(this.relayReconnectPromise, init?.signal);
      }
      const fn = this.activeFetchImpl;
      if (!fn) {
        throw new Error('中继加密隧道已关闭，请重新连接目标设备');
      }
      try {
        return await fn(input, init);
      } catch (err) {
        const isPreSendClosed =
          Boolean(err && typeof err === 'object' && (err as { relayPreSend?: boolean }).relayPreSend) &&
          !init?.signal?.aborted;
        if (isPreSendClosed) {
          for (let tick = 0; tick < 4 && !this.relayReconnectPromise; tick++) {
            await Promise.resolve();
          }
          if (this.relayReconnectPromise) {
            await waitForPromiseOrAbortSignal(this.relayReconnectPromise, init?.signal);
            const nextFn = this.activeFetchImpl;
            if (nextFn && nextFn !== fn) {
              return nextFn(input, init);
            }
          }
        }
        throw err;
      }
    }) as typeof globalThis.fetch;
    this.memoryPreferences = readPreferencesFromStorage();
    this.memoryProfiles = readProfilesFromStorage([]);
    this.streamHub = new WebStreamHub(options.streamBatchWindowMs ?? 20);
    this.streamHub.setSessionSnapshotFetcher((sid) => this.getSessionSnapshot(sid, 200));
    this.connectionState = {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId: this.memoryPreferences.clientId,
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    };
    this.usage = {
      getOverview: (req) => serviceRpc.getUsageOverviewViaConnect(this.getEndpointConfig(), req),
      refreshQuota: (req) =>
        serviceRpc.refreshProviderQuotaViaConnect(this.getEndpointConfig(), req),
      getProviderDetail: (req) =>
        serviceRpc.getProviderUsageDetailViaConnect(this.getEndpointConfig(), req),
    };
    this.automation = {
      listAutomations: (req) => serviceRpc.listAutomationsViaConnect(this.getEndpointConfig(), req),
      getAutomation: (scheduleId) =>
        serviceRpc.getAutomationViaConnect(this.getEndpointConfig(), scheduleId),
      createAutomation: (input) =>
        serviceRpc.createAutomationViaConnect(this.getEndpointConfig(), input),
      updateAutomation: (req) =>
        serviceRpc.updateAutomationViaConnect(this.getEndpointConfig(), req),
      deleteAutomation: (req) =>
        serviceRpc.deleteAutomationViaConnect(this.getEndpointConfig(), req),
      previewAutomationSchedule: (req) =>
        serviceRpc.previewAutomationScheduleViaConnect(this.getEndpointConfig(), req),
      runAutomation: (req) => serviceRpc.runAutomationViaConnect(this.getEndpointConfig(), req),
      listAutomationRuns: (req) =>
        serviceRpc.listAutomationRunsViaConnect(this.getEndpointConfig(), req),
      getAutomationRun: (runId) =>
        serviceRpc.getAutomationRunViaConnect(this.getEndpointConfig(), runId),
      rotateAutomationWebhookSecret: (req) =>
        serviceRpc.rotateAutomationWebhookSecretViaConnect(this.getEndpointConfig(), req),
    };
    this.artifact = {
      listArtifacts: (req) => artifactRpc.listArtifactsViaConnect(this.getEndpointConfig(), req),
      getArtifact: (req) => artifactRpc.getArtifactViaConnect(this.getEndpointConfig(), req),
      listArtifactVersions: (req) =>
        artifactRpc.listArtifactVersionsViaConnect(this.getEndpointConfig(), req),
      getArtifactVersion: (req) =>
        artifactRpc.getArtifactVersionViaConnect(this.getEndpointConfig(), req),
      getArtifactDiff: (req) => artifactRpc.getArtifactDiffViaConnect(this.getEndpointConfig(), req),
      uploadArtifactBlobChunk: (req) =>
        artifactRpc.uploadArtifactBlobChunkViaConnect(this.getEndpointConfig(), req),
      uploadArtifactBlob: (req) =>
        artifactRpc.uploadArtifactBlobViaConnect(this.getEndpointConfig(), req),
      abortArtifactBlobUpload: (req) =>
        artifactRpc.abortArtifactBlobUploadViaConnect(this.getEndpointConfig(), req),
      pullArtifactBlob: (req) =>
        artifactRpc.pullArtifactBlobViaConnect(
          this.getEndpointConfig(),
          req,
          this.artifactBlobCache,
        ),
      createArtifact: (req) => artifactRpc.createArtifactViaConnect(this.getEndpointConfig(), req),
      updateArtifact: (req) => artifactRpc.updateArtifactViaConnect(this.getEndpointConfig(), req),
      restoreArtifactVersion: (req) =>
        artifactRpc.restoreArtifactVersionViaConnect(this.getEndpointConfig(), req),
      renameArtifact: (req) => artifactRpc.renameArtifactViaConnect(this.getEndpointConfig(), req),
      deleteArtifact: (req) => artifactRpc.deleteArtifactViaConnect(this.getEndpointConfig(), req),
      restoreDeletedArtifact: (req) =>
        artifactRpc.restoreDeletedArtifactViaConnect(this.getEndpointConfig(), req),
      eraseArtifact: (req) => artifactRpc.eraseArtifactViaConnect(this.getEndpointConfig(), req),
      purgeExpiredArtifacts: (req) =>
        artifactRpc.purgeExpiredArtifactsViaConnect(this.getEndpointConfig(), req),
      markArtifactSeen: (req) =>
        artifactRpc.markArtifactSeenViaConnect(this.getEndpointConfig(), req),
      watchArtifactEvents: async (req) =>
        this.streamHub.startWatchArtifactEvents(req, this.getEndpointConfig()),
      unwatchArtifactEvents: async () => {
        this.streamHub.stopWatchArtifactEvents();
      },
      listCommentThreads: (req) =>
        artifactRpc.listCommentThreadsViaConnect(this.getEndpointConfig(), req),
      createCommentThread: (req) =>
        artifactRpc.createCommentThreadViaConnect(this.getEndpointConfig(), req),
      replyCommentThread: (req) =>
        artifactRpc.replyCommentThreadViaConnect(this.getEndpointConfig(), req),
      setCommentThreadResolved: (req) =>
        artifactRpc.setCommentThreadResolvedViaConnect(this.getEndpointConfig(), req),
      deleteCommentThread: (req) =>
        artifactRpc.deleteCommentThreadViaConnect(this.getEndpointConfig(), req),
      deleteUnsentComment: (req) =>
        artifactRpc.deleteUnsentCommentViaConnect(this.getEndpointConfig(), req),
      markCommentsSent: (req) =>
        artifactRpc.markCommentsSentViaConnect(this.getEndpointConfig(), req),
      listArtifactTypes: (req) =>
        artifactRpc.listArtifactTypesViaConnect(this.getEndpointConfig(), req),
      getArtifactTypeGuidance: (req) =>
        artifactRpc.getArtifactTypeGuidanceViaConnect(this.getEndpointConfig(), req),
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
    this.project = {
      registerRepo: (req) => serviceRpc.registerRepoViaConnect(this.getEndpointConfig(), req),
      listRegisteredRepos: (query) =>
        serviceRpc.listRegisteredReposViaConnect(this.getEndpointConfig(), query),
      suggestRepoName: (repoId) =>
        serviceRpc.suggestRepoNameViaConnect(this.getEndpointConfig(), repoId),
      suggestRepoDescription: (repoId) =>
        serviceRpc.suggestRepoDescriptionViaConnect(this.getEndpointConfig(), repoId),
      inspectRegisteredRepo: (req) =>
        serviceRpc.inspectRegisteredRepoViaConnect(this.getEndpointConfig(), req),
      applyRepoName: (req) =>
        serviceRpc.applyRepoNameViaConnect(this.getEndpointConfig(), req),
      updateRegisteredRepo: (req) =>
        serviceRpc.updateRegisteredRepoViaConnect(this.getEndpointConfig(), req),
      batchUpdateRepoTags: (req) =>
        serviceRpc.batchUpdateRepoTagsViaConnect(this.getEndpointConfig(), req),
      unregisterRepo: (repoId) =>
        serviceRpc.unregisterRepoViaConnect(this.getEndpointConfig(), repoId),
      listWorkspacePresets: () => serviceRpc.listWorkspacePresetsViaConnect(this.getEndpointConfig()),
      saveWorkspacePreset: (req) =>
        serviceRpc.saveWorkspacePresetViaConnect(this.getEndpointConfig(), req),
      deleteWorkspacePreset: (req) =>
        serviceRpc.deleteWorkspacePresetViaConnect(this.getEndpointConfig(), req),
      addWorkspaceToSession: (req) =>
        serviceRpc.addWorkspaceToSessionViaConnect(this.getEndpointConfig(), req),
      createProject: (req) => serviceRpc.createProjectViaConnect(this.getEndpointConfig(), req),
      listProjects: (req) => serviceRpc.listProjectsViaConnect(this.getEndpointConfig(), req),
      unarchiveProject: (projectId) => serviceRpc.unarchiveProjectViaConnect(this.getEndpointConfig(), projectId),
      getProject: (projectId) => serviceRpc.getProjectViaConnect(this.getEndpointConfig(), projectId),
      deleteProject: (req) => serviceRpc.deleteProjectViaConnect(this.getEndpointConfig(), req),
      attachProjectMount: (req) =>
        serviceRpc.attachProjectMountViaConnect(this.getEndpointConfig(), req),
      detachProjectMount: (req) =>
        serviceRpc.detachProjectMountViaConnect(this.getEndpointConfig(), req),
      switchMountWorktree: (req) =>
        serviceRpc.switchMountWorktreeViaConnect(this.getEndpointConfig(), req),
      translateProjectPaths: (req) =>
        serviceRpc.translateProjectPathsViaConnect(this.getEndpointConfig(), req),
    };
    this.hubClient = new WebHubClient({
      tofuStore: options.tofuStore,
      fetchImpl: options.fetchImpl,
      now: options.now,
      sessionStorageImpl: options.hubSessionStorage,
      openAuthorizeUrl: options.hubOpenAuthorizeUrl,
      oauthRedirectUri: options.hubOAuthRedirectUri,
      connectViaRelay: (config) => this.connect(config),
      onDisconnectTunnel: async () => {
        if (
          this.activeRelaySession ||
          this.hubRelayDialInFlight ||
          isVirtualRelayUrl(this.connectBaseUrl)
        ) {
          await this.disconnect();
        }
      },
    });
    this.hub = this.hubClient;
    this.updaterBridge = new WebUpdaterBridge({
      getConnectionState: () => this.connectionState,
      getEndpointConfig: () => this.getEndpointConfig(),
      readChannel: () =>
        normalizeUpdateChannel(readPreferencesFromStorage().updateChannel) ??
        normalizeUpdateChannel(this.memoryPreferences.updateChannel) ??
        'stable',
      writeChannel: (channel) => {
        const next = patchPreferencesInStorage({ updateChannel: channel });
        this.memoryPreferences = { ...next, updateChannel: channel };
      },
      syncRemoteChannel: async (channel) => {
        const summary = await this.updateSettings({ updateChannel: channel });
        const effective = normalizeUpdateChannel(summary?.updateChannel) ?? channel;
        if (this.connectionState.status === 'connected' && this.connectionState.handshake) {
          this.connectionState = {
            ...this.connectionState,
            handshake: {
              ...this.connectionState.handshake,
              releaseChannel: effective,
            },
          };
          this.streamHub.emitConnectionState(this.connectionState);
        }
        return effective;
      },
      reconnectLastNode: async () => this.reconnectLastConfig(),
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
      getConnectionState: () => ({
        ...this.connectionState,
        harnesses: [...this.connectionState.harnesses],
      }),
      isConnected: () =>
        this.connectionState.status === 'connected' && Boolean(this.connectBaseUrl),
      exportDaemonLogsRpc: (req) =>
        serviceRpc.exportDiagnosticLogsViaConnect(this.getEndpointConfig(), req),
      getDaemonDiagnosticsRpc: () =>
        serviceRpc.getDiagnosticsViaConnect(this.getEndpointConfig()),
      getDaemonIdentityRpc: () => serviceRpc.getIdentityViaConnect(this.getEndpointConfig()),
      now: options.now ? () => new Date(options.now!()) : undefined,
    });
    this.streamHub.setInternalNoticeObserver((frame) => {
      if (frame.daemonUpdate) {
        this.updaterBridge.handleNoticeFrame(frame);
      }
      this.notificationsBridge.handleNoticeFrame(
        frame,
        this.connectionState.handshake?.daemonId || undefined,
      );
    });
  }

  /** 将一条通知帧喂入内置通知分发器（便于测试或手动桥接）。 */
  ingestNoticeFrame(frame: NoticeFrame__Output | Record<string, unknown>): void {
    this.streamHub.ingestNoticeFrame(frame);
  }

  /** 获取当前活跃的 Connect-Web {@link Transport} 实例，供诊断或测试校验。 */
  getConnectTransport(): Transport | null {
    return this.connectTransport;
  }

  /** 将一条原始会话帧喂入内置 16–32ms 微批器处理后通知订阅者。 */
  ingestSessionFrame(frame: SessionServerFrame__Output): void {
    this.streamHub.ingestSessionFrame(frame);
  }

  /** 立即冲刷微批队列中尚未派发的会话增量帧。 */
  flushPendingSessionFrames(): void {
    this.streamHub.flushPendingSessionFrames();
  }

  /** 获取当前连接状态快照。 */
  async getConnectionState(): Promise<ConnectionState> {
    return this.connectionState;
  }

  /** 纯浏览器环境不支持探测本机 UDS，恒抛出 {@link UnsupportedInWebRuntimeError}。 */
  async probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    throw new UnsupportedInWebRuntimeError(
      'probeLocalDaemon',
      '纯浏览器环境无法探测本机 Unix Domain Socket 或读取 ~/.verdor/endpoint.json',
    );
  }

  /** 建立与远程 Connect HTTPS 或 Hub ZK Relay 守护进程节点的连接并完成握手。 */
  async connect(config: ConnectionConfig): Promise<ConnectionState> {
    const gen = ++this.connectGeneration;
    const isHubRelay = config.mode === 'remote' && config.remote.transport === 'hub_zk_relay';
    if (isHubRelay) {
      this.hubRelayDialInFlight = true;
    }

    // 切换目标节点前原子清空全部活动端点与加密 fetchImpl，严防切换窗口回落至明网 globalThis.fetch
    const previousRelay = this.clearActiveEndpointState();
    this.smoothedRelayLatencyMs = null;
    this.streamHub.abortAllStreamsAndFlush();
    if (previousRelay) {
      await previousRelay.close().catch(() => undefined);
    }

    if (gen !== this.connectGeneration) {
      return this.connectionState;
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
          onRelayPingRtt: (session, rawRttMs) => this.handleRelayPingRtt(session, rawRttMs, gen),
          onRelaySessionClosed: (session, err) => this.handleRelaySessionClosed(session, err),
        },
        getConnectionState: () => this.connectionState,
        emitConnectionState: (next) => {
          if (gen !== this.connectGeneration) {
            return;
          }
          this.emitConnectionState(next);
        },
        onTransportReady: ({
          connectBaseUrl,
          bearerToken,
          connectTransport,
          activeFetchImpl,
          relaySession,
        }) => {
          if (gen !== this.connectGeneration) {
            if (relaySession) {
              void relaySession.close().catch(() => undefined);
            }
            throw new Error('连接已取消：会话代际已变更');
          }
          this.connectBaseUrl = connectBaseUrl;
          this.bearerToken = bearerToken;
          this.connectTransport = connectTransport;
          this.activeFetchImpl = activeFetchImpl ?? null;
          this.activeRelaySession = relaySession ?? null;
        },
        onTransportCleared: () => {
          if (gen !== this.connectGeneration) {
            return;
          }
          this.clearActiveEndpointState();
        },
      });
      if (gen !== this.connectGeneration) {
        return this.connectionState;
      }
      if (state.status === 'connected') {
        this.lastConnectConfig = config;
        this.hubClient.setActiveTunnelHubUrl(
          config.mode === 'remote' && config.remote.transport === 'hub_zk_relay'
            ? config.remote.hubUrl
            : null,
        );
      }
      if (
        state.status === 'connected' &&
        this.connectBaseUrl &&
        this.streamHub.hasNoticeListeners()
      ) {
        this.streamHub.startWatchNotices(this.getEndpointConfig(), 0);
      }
      if (
        state.status === 'connected' &&
        this.connectBaseUrl &&
        this.streamHub.hasCallbackListeners()
      ) {
        this.streamHub.startSubscribeCallbacks(this.getEndpointConfig());
      }
      return state;
    } catch (err) {
      if (gen !== this.connectGeneration) {
        return this.connectionState;
      }
      throw err;
    } finally {
      if (isHubRelay && gen === this.connectGeneration) {
        this.hubRelayDialInFlight = false;
      }
    }
  }

  /** 断开当前远端节点连接、关闭中继加密隧道、中止活动流并清空内存态 Bearer 令牌。 */
  async disconnect(): Promise<ConnectionState> {
    this.connectGeneration += 1;
    this.hubRelayDialInFlight = false;
    const previousRelay = this.clearActiveEndpointState();
    this.streamHub.abortAllStreamsAndFlush();

    if (previousRelay) {
      await previousRelay.close().catch(() => undefined);
    }

    const nextState: ConnectionState = {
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
    };
    this.emitConnectionState(nextState);
    return nextState;
  }

  /** 读取浏览器 `localStorage` 中保存的非敏感远程节点档案列表。 */
  async listProfiles(): Promise<RemoteNodeProfile[]> {
    return readProfilesFromStorage(this.memoryProfiles);
  }

  /** 清洗敏感字段后保存或更新远程节点地址档案至 `localStorage`。 */
  async saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): Promise<RemoteNodeProfile[]> {
    const next = upsertProfileInStorage(this.memoryProfiles, profile);
    this.memoryProfiles = next;
    return next;
  }

  /** 从 `localStorage` 删除指定 ID 的远程节点地址档案。 */
  async deleteProfile(id: string): Promise<RemoteNodeProfile[]> {
    const next = removeProfileFromStorage(this.memoryProfiles, id);
    this.memoryProfiles = next;
    return next;
  }

  /** 读取桌面 UI 偏好配置（缺失时按默认布局与浏览器稳定 `clientId` 补齐）。 */
  async getPreferences(): Promise<DesktopPreferences> {
    return readPreferencesFromStorage();
  }

  /** 按局部补丁更新桌面 UI 偏好设置并写回 `localStorage`（保留既有 `clientId`）。 */
  async updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences> {
    const next = patchPreferencesInStorage(patch);
    this.memoryPreferences = next;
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
    return this.streamHub.startInstallHarnessStream(req, this.getEndpointConfig(), requestId);
  }

  /** 中止远端托管安装进度流。 */
  async installHarnessStreamCancel(requestId: string): Promise<void> {
    this.streamHub.cancelInstallHarnessStream(requestId);
  }

  /** 订阅远端托管安装进度流事件帧。 */
  onHarnessInstallFrame(
    cb: (envelope: import('@shared/types/index').InstallHarnessStreamEnvelope) => void,
  ): () => void {
    return this.streamHub.onHarnessInstallFrame(cb);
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
    return this.streamHub.startHarnessAuthStream(req, this.getEndpointConfig(), requestId);
  }

  /** 中止远端外部编码助手流式认证。 */
  async startHarnessAuthStreamCancel(requestId: string): Promise<void> {
    this.streamHub.cancelHarnessAuthStream(requestId);
  }

  /** 订阅远端外部编码助手流式认证事件帧。 */
  onHarnessAuthFrame(
    cb: (envelope: import('@shared/types/index').StartHarnessAuthStreamEnvelope) => void,
  ): () => void {
    return this.streamHub.onHarnessAuthFrame(cb);
  }

  /** 退出远端外部编码助手登录态。 */
  logoutHarness(
    req: import('@shared/types/index').LogoutHarnessInput,
  ): Promise<import('@shared/types/index').LogoutHarnessResponse__Output> {
    return serviceRpc.logoutHarnessViaConnect(this.getEndpointConfig(), req);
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
    return this.streamHub.startCreateSessionStream(req, this.getEndpointConfig(), requestId);
  }

  /** 中止指定 `requestId` 对应的远端流式冷启动建会请求。 */
  async createSessionStreamCancel(requestId: string): Promise<void> {
    this.streamHub.cancelCreateSessionStream(requestId);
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
    this.streamHub.unwatchSession(req.sessionId);
    return serviceRpc.deleteSessionViaConnect(this.getEndpointConfig(), req);
  }

  /** 启动指定会话的 Connect-Web NDJSON 流式事件消费循环。 */
  async watchSession(sessionId: string, afterSeq: string | number = 0): Promise<{ watching: boolean }> {
    return this.streamHub.watchSession(sessionId, afterSeq, this.getEndpointConfig());
  }

  /** 中止并清理指定会话的流式监听。 */
  async unwatchSession(sessionId: string): Promise<void> {
    this.streamHub.unwatchSession(sessionId);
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
    return this.streamHub.startGenerateContinuationSummaryStream(
      req,
      this.getEndpointConfig(),
      requestId,
    );
  }

  /** 中止指定 `requestId` 对应的远端流式摘要生成请求。 */
  async generateContinuationSummaryCancel(requestId: string): Promise<void> {
    this.streamHub.cancelGenerateContinuationSummaryStream(requestId);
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
    this.streamHub.unwatchBackground(taskId);
    return serviceRpc.deleteBackgroundTaskHistoryViaConnect(this.getEndpointConfig(), taskId);
  }

  /** 注册指定后台任务流的中止控制句柄。 */
  async watchBackground(taskId: string, afterOffset: string | number = 0): Promise<{ watching: boolean }> {
    return this.streamHub.watchBackground(taskId, afterOffset, this.getEndpointConfig());
  }

  /** 取消并释放指定后台任务的中止控制句柄。 */
  async unwatchBackground(taskId: string): Promise<void> {
    this.streamHub.unwatchBackground(taskId);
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

  /** 执行插件 SDUI 视图中的显式交互动作。 */
  invokePluginAction(req: InvokePluginActionInput): Promise<InvokePluginActionResult> {
    return pluginRpc.invokePluginActionViaConnect(this.getEndpointConfig(), req);
  }

  /** 聚合工作区已启用的看板插件状态条目；未连接或异常时返回空数组。 */
  listPluginBoardStatus(workspaceRoot?: string): Promise<PluginBoardStatusItemDto[]> {
    return pluginRpc.listPluginBoardStatusViaConnect(this.getEndpointConfig(), workspaceRoot);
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
    return this.streamHub.onConnectionState(cb);
  }

  /** 订阅节点级轻量通知帧，返回幂等注销函数；已连接时自动启动 `WatchNotices` 流。 */
  onNotice(cb: (frame: NoticeFrame__Output) => void): () => void {
    const hadListeners = this.streamHub.hasNoticeListeners();
    const unsub = this.streamHub.onNotice(cb);
    if (!hadListeners && this.connectionState.status === 'connected' && this.connectBaseUrl) {
      this.streamHub.startWatchNotices(this.getEndpointConfig(), 0);
    }
    return unsub;
  }

  /** 订阅节点级纯内存瞬时回调流帧，返回幂等注销函数；已连接时自动启动 `SubscribeCallbacks` 流。 */
  onCallbackFrame(cb: (frame: CallbackFrame__Output) => void): () => void {
    const hadListeners = this.streamHub.hasCallbackListeners();
    const unsub = this.streamHub.onCallbackFrame(cb);
    if (!hadListeners && this.connectionState.status === 'connected' && this.connectBaseUrl) {
      this.streamHub.startSubscribeCallbacks(this.getEndpointConfig());
    }
    return unsub;
  }

  /** 订阅经微批合并后的会话流式事件帧，返回幂等注销函数。 */
  onSessionFrame(cb: (frame: SessionServerFrame__Output) => void): () => void {
    return this.streamHub.onSessionFrame(cb);
  }

  /** 订阅流式冷启动建会事件帧，返回幂等注销函数。 */
  onSessionBootstrapFrame(cb: (envelope: CreateSessionStreamEnvelope) => void): () => void {
    return this.streamHub.onSessionBootstrapFrame(cb);
  }

  /** 订阅跨渠道对话接续流式摘要进度与最终草案帧，返回幂等注销函数。 */
  onContinuationSummaryFrame(cb: (envelope: ContinuationSummaryStreamEnvelope) => void): () => void {
    return this.streamHub.onContinuationSummaryFrame(cb);
  }

  /** 订阅会话断流补齐后的全量快照刷新通知，返回幂等注销函数。 */
  onSessionSnapshotRefresh(cb: (payload: SessionSnapshotRefreshEvent) => void): () => void {
    return this.streamHub.onSessionSnapshotRefresh(cb);
  }

  /** 订阅后台任务与 PTY 输出帧，返回幂等注销函数。 */
  onBackgroundFrame(cb: (frame: SerializedBackgroundFrame) => void): () => void {
    return this.streamHub.onBackgroundFrame(cb);
  }

  /** 订阅流异常事件，返回幂等注销函数。 */
  onStreamError(cb: (info: StreamErrorEvent) => void): () => void {
    return this.streamHub.onStreamError(cb);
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

  /** 释放微批定时器、关闭中继加密隧道、清理 Hub 监听器并中止全部活动会话与后台流订阅（幂等）。 */
  dispose(): void {
    this.connectGeneration += 1;
    this.hubRelayDialInFlight = false;
    const activeRelay = this.clearActiveEndpointState();
    if (activeRelay) {
      void activeRelay.close().catch(() => undefined);
    }
    this.updaterBridge.dispose();
    this.notificationsBridge.dispose();
    this.hubClient.dispose();
    this.streamHub.dispose();
    this.artifactBlockedListeners.clear();
  }

  private async reconnectLastConfig(): Promise<ConnectionState> {
    if (!this.lastConnectConfig) {
      return this.connectionState;
    }
    const cfg = this.lastConnectConfig;
    if (cfg.mode === 'remote' && cfg.remote.transport === 'hub_zk_relay') {
      // 清除已消费的一次性 relayToken，由 openRelaySession 重新申请
      return this.connect({
        ...cfg,
        remote: {
          ...cfg.remote,
          relayToken: undefined,
        },
      });
    }
    return this.connect(cfg);
  }

  private clearActiveEndpointState(): BrowserHubRelaySession | null {
    const previousRelay = this.activeRelaySession;
    const cancelReconnect = this.cancelRelayReconnect;
    this.cancelRelayReconnect = null;
    this.relayReconnectPromise = null;
    cancelReconnect?.();
    this.activeRelaySession = null;
    this.activeFetchImpl = null;
    this.smoothedRelayLatencyMs = null;
    this.connectTransport = null;
    this.connectBaseUrl = null;
    this.bearerToken = null;
    this.hubClient.setActiveTunnelHubUrl(null);
    return previousRelay;
  }

  private getEndpointConfig(): ConnectEndpointConfig {
    const baseUrl = this.connectBaseUrl;
    const relayFetchAvailable =
      this.activeFetchImpl !== null || this.relayReconnectPromise !== null;
    return {
      baseUrl,
      bearerToken: this.bearerToken,
      clientId: this.memoryPreferences.clientId,
      // 虚拟中继主机严禁回落至普通明网 fetchImpl（重连期间经 dynamicRelayFetch 等待新隧道就绪）
      fetchImpl: isVirtualRelayUrl(baseUrl)
        ? relayFetchAvailable
          ? this.dynamicRelayFetch
          : undefined
        : (this.activeFetchImpl ?? this.fetchImpl),
    };
  }

  private handleRelayPingRtt(
    session: BrowserHubRelaySession,
    rawRttMs: number,
    expectedGen: number,
  ): void {
    if (
      expectedGen !== this.connectGeneration ||
      this.activeRelaySession !== session ||
      this.connectionState.status !== 'connected'
    ) {
      return;
    }
    const clamped = Math.max(0, Math.round(rawRttMs));
    const smoothed =
      this.smoothedRelayLatencyMs === null
        ? clamped
        : Math.max(0, Math.round(this.smoothedRelayLatencyMs * 0.7 + clamped * 0.3));
    this.smoothedRelayLatencyMs = smoothed;
    this.emitConnectionState({
      ...this.connectionState,
      latencyMs: smoothed,
      lastPingUnixMs: Date.now(),
    });
  }

  private handleRelaySessionClosed(session: BrowserHubRelaySession, err?: Error): void {
    if (this.activeRelaySession !== session) {
      return;
    }
    this.activeRelaySession = null;
    this.activeFetchImpl = null;

    const cfg = this.lastConnectConfig;
    if (
      this.maxRelayReconnectAttempts > 0 &&
      !this.hubZkRelayConnector &&
      cfg?.mode === 'remote' &&
      cfg.remote.transport === 'hub_zk_relay' &&
      cfg.remote.nodeId?.trim()
    ) {
      if (this.relayReconnectPromise) {
        return;
      }
      // BUG 0184 (P0-2)：必须在同步栈内（任何 await 之前）立即挂载 relayReconnectPromise，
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
      this.relayReconnectPromise = gate;
      this.cancelRelayReconnect = () => {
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

      const gen = this.connectGeneration;
      const daemonId = cfg.remote.nodeId.trim();
      const hubUrl = cfg.remote.hubUrl?.trim() || undefined;
      void this.startRelayAutoReconnect({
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

    this.failRelayConnectionTerminally(err);
  }

  private async startRelayAutoReconnect(params: {
    readonly gen: number;
    readonly daemonId: string;
    readonly hubUrl: string | undefined;
    readonly initialErr?: Error;
    readonly resolveGate: () => void;
    readonly rejectGate: (reason: Error) => void;
    readonly sleepBackoff: (ms: number) => Promise<void>;
  }): Promise<void> {
    const { gen, daemonId, hubUrl, initialErr, resolveGate, rejectGate, sleepBackoff } = params;

    // 若浏览器当前未持有该 Hub 的已登录会话（例如外部注入一次性票据测试），立即解除重连门控并进入终态报错。
    const hasPairedSession = await this.hasPairedHubSession(hubUrl);
    if (gen !== this.connectGeneration) {
      rejectGate(new Error('连接已取消'));
      return;
    }
    if (!hasPairedSession) {
      this.cancelRelayReconnect = null;
      this.relayReconnectPromise = null;
      rejectGate(initialErr ?? new Error('中继加密隧道已断开'));
      this.failRelayConnectionTerminally(initialErr);
      return;
    }

    let lastErr: Error | undefined = initialErr;
    for (let attempt = 1; attempt <= this.maxRelayReconnectAttempts; attempt++) {
      if (gen !== this.connectGeneration) {
        rejectGate(new Error('连接已取消'));
        return;
      }

      this.emitConnectionState({
        ...this.connectionState,
        reconnecting: true,
        reconnectAttempt: attempt,
      });

      const baseDelay = Math.min(
        8_000,
        this.relayReconnectInitialBackoffMs * 2 ** (attempt - 1),
      );
      const jitter = 0.85 + Math.random() * 0.3;
      await sleepBackoff(Math.max(10, Math.round(baseDelay * jitter)));

      if (gen !== this.connectGeneration) {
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
            onRelayPingRtt: (s, rttMs) => this.handleRelayPingRtt(s, rttMs, gen),
            onRelaySessionClosed: (s, closeErr) => this.handleRelaySessionClosed(s, closeErr),
          },
        });

        if (gen !== this.connectGeneration) {
          await redialed.relaySession.close().catch(() => undefined);
          rejectGate(new Error('连接已取消'));
          return;
        }

        this.connectBaseUrl = 'http://verdor-relay.internal';
        this.bearerToken = null;
        this.connectTransport = redialed.connectTransport;
        this.activeFetchImpl = redialed.relaySession.fetch;
        this.activeRelaySession = redialed.relaySession;
        this.hubClient.setActiveTunnelHubUrl(redialed.normalizedHubUrl);
        this.cancelRelayReconnect = null;
        this.relayReconnectPromise = null;

        this.emitConnectionState({
          ...this.connectionState,
          status: 'connected',
          handshake: redialed.handshake,
          reconnecting: false,
          reconnectAttempt: 0,
          error: null,
        });

        resolveGate();

        if (this.streamHub.hasNoticeListeners()) {
          this.streamHub.startWatchNotices(this.getEndpointConfig(), 0);
        }
        if (this.streamHub.hasCallbackListeners()) {
          this.streamHub.startSubscribeCallbacks(this.getEndpointConfig());
        }
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (isTerminalWebRelayReconnectError(err)) {
          break;
        }
      }
    }

    if (gen !== this.connectGeneration) {
      rejectGate(new Error('连接已取消'));
      return;
    }

    const terminalErr = lastErr ?? initialErr ?? new Error('中继自动重连失败');
    this.cancelRelayReconnect = null;
    this.relayReconnectPromise = null;
    rejectGate(terminalErr);
    this.failRelayConnectionTerminally(terminalErr);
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

  private failRelayConnectionTerminally(err?: Error): void {
    this.clearActiveEndpointState();
    this.streamHub.abortAllStreamsAndFlush();

    const message = err
      ? `中继加密隧道已断开：${err.message}`
      : '中继加密隧道已断开，请重新连接目标设备';

    this.emitConnectionState({
      ...this.connectionState,
      status: 'error',
      handshake: null,
      harnesses: [],
      error: message,
      connectedAtUnixMs: null,
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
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

  private emitConnectionState(next: ConnectionState): void {
    this.connectionState = next;
    this.streamHub.emitConnectionState(next);
    this.updaterBridge.handleConnectionStateChanged(next);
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

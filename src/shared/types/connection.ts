/**
 * `[Shared]` 守护进程连接模式、传输通道配置、运行态状态机与本机探活模型。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义与 Proto 线缆类型重导出，可安全运行于
 * `main`、`preload` 与 `renderer`。其中任何连接配置均不得写入本地持久化明文密钥，
 * 远程 Bearer 令牌仅保留在内存会话中。
 */

import type { ApprovalPendingNotice__Output } from '../gen/verdor/core/v1/ApprovalPendingNotice';
import type { CheckDaemonUpdateResponse__Output } from '../gen/verdor/core/v1/CheckDaemonUpdateResponse';
import type { CreateDirectPairLinkRequest } from '../gen/verdor/core/v1/CreateDirectPairLinkRequest';
import type { CreateDirectPairLinkResponse__Output } from '../gen/verdor/core/v1/CreateDirectPairLinkResponse';
import type { DirectCredentialSummary__Output } from '../gen/verdor/core/v1/DirectCredentialSummary';
import type { DirectEndpointInfo__Output } from '../gen/verdor/core/v1/DirectEndpointInfo';
import type { DirectEndpointsChangedNotice__Output } from '../gen/verdor/core/v1/DirectEndpointsChangedNotice';
import type { IssueDirectCredentialRequest } from '../gen/verdor/core/v1/IssueDirectCredentialRequest';
import type { IssueDirectCredentialResponse__Output } from '../gen/verdor/core/v1/IssueDirectCredentialResponse';
import type { ListDirectCredentialsResponse__Output } from '../gen/verdor/core/v1/ListDirectCredentialsResponse';
import type { RevokeDirectCredentialRequest } from '../gen/verdor/core/v1/RevokeDirectCredentialRequest';
import type { RevokeDirectCredentialResponse__Output } from '../gen/verdor/core/v1/RevokeDirectCredentialResponse';
import type { CheckHarnessCatalogUpdatesRequest } from '../gen/verdor/core/v1/CheckHarnessCatalogUpdatesRequest';
import type { CheckHarnessCatalogUpdatesResponse__Output } from '../gen/verdor/core/v1/CheckHarnessCatalogUpdatesResponse';
import type { DaemonInstallKind__Output } from '../gen/verdor/core/v1/DaemonInstallKind';
import type { DaemonUpdateNotice__Output } from '../gen/verdor/core/v1/DaemonUpdateNotice';
import type { DaemonUpdateStage__Output } from '../gen/verdor/core/v1/DaemonUpdateStage';
import type { CreateHarnessAccountRequest } from '../gen/verdor/core/v1/CreateHarnessAccountRequest';
import type { CreateHarnessAccountResponse, CreateHarnessAccountResponse__Output } from '../gen/verdor/core/v1/CreateHarnessAccountResponse';
import type { DeleteHarnessAccountRequest } from '../gen/verdor/core/v1/DeleteHarnessAccountRequest';
import type { DeleteHarnessAccountResponse, DeleteHarnessAccountResponse__Output } from '../gen/verdor/core/v1/DeleteHarnessAccountResponse';
import type { HandshakeResponse__Output } from '../gen/verdor/core/v1/HandshakeResponse';
import type { HarnessAccountKind, HarnessAccountKind__Output } from '../gen/verdor/core/v1/HarnessAccountKind';
import type { HarnessAccountSummary, HarnessAccountSummary__Output } from '../gen/verdor/core/v1/HarnessAccountSummary';
import type { HarnessAuthMethod, HarnessAuthMethod__Output } from '../gen/verdor/core/v1/HarnessAuthMethod';
import type { HarnessAuthStage, HarnessAuthStage__Output } from '../gen/verdor/core/v1/HarnessAuthStage';
import type { HarnessAuthState, HarnessAuthState__Output } from '../gen/verdor/core/v1/HarnessAuthState';
import type { HarnessCapabilities__Output } from '../gen/verdor/core/v1/HarnessCapabilities';
import type { HarnessCatalogTier, HarnessCatalogTier__Output } from '../gen/verdor/core/v1/HarnessCatalogTier';
import type { HarnessCatalogVersionEntry, HarnessCatalogVersionEntry__Output } from '../gen/verdor/core/v1/HarnessCatalogVersionEntry';
import type { HarnessGroup, HarnessGroup__Output } from '../gen/verdor/core/v1/HarnessGroup';
import type { HarnessInfo, HarnessInfo__Output } from '../gen/verdor/core/v1/HarnessInfo';
import type { HarnessInstallStage, HarnessInstallStage__Output } from '../gen/verdor/core/v1/HarnessInstallStage';
import type { HarnessInstallState, HarnessInstallState__Output } from '../gen/verdor/core/v1/HarnessInstallState';
import type { HarnessKind, HarnessKind__Output } from '../gen/verdor/core/v1/HarnessKind';
import type { HarnessMultiAccountSupport, HarnessMultiAccountSupport__Output } from '../gen/verdor/core/v1/HarnessMultiAccountSupport';
import type { InstallHarnessRequest } from '../gen/verdor/core/v1/InstallHarnessRequest';
import type { InstallHarnessResponse, InstallHarnessResponse__Output } from '../gen/verdor/core/v1/InstallHarnessResponse';
import type { ListHarnessAccountsRequest } from '../gen/verdor/core/v1/ListHarnessAccountsRequest';
import type { ListHarnessAccountsResponse, ListHarnessAccountsResponse__Output } from '../gen/verdor/core/v1/ListHarnessAccountsResponse';
import type { ClaudeModelSlotOverrides, ClaudeModelSlotOverrides__Output } from '../gen/verdor/core/v1/ClaudeModelSlotOverrides';
import type { GetHarnessThirdPartyModelsRequest } from '../gen/verdor/core/v1/GetHarnessThirdPartyModelsRequest';
import type { GetHarnessThirdPartyModelsResponse, GetHarnessThirdPartyModelsResponse__Output } from '../gen/verdor/core/v1/GetHarnessThirdPartyModelsResponse';
import type { HarnessThirdPartyModelEntry, HarnessThirdPartyModelEntry__Output } from '../gen/verdor/core/v1/HarnessThirdPartyModelEntry';
import type { HarnessThirdPartyModelsConfig, HarnessThirdPartyModelsConfig__Output } from '../gen/verdor/core/v1/HarnessThirdPartyModelsConfig';
import type { HarnessThirdPartyProviderEntry, HarnessThirdPartyProviderEntry__Output } from '../gen/verdor/core/v1/HarnessThirdPartyProviderEntry';
import type { SaveHarnessThirdPartyModelsRequest } from '../gen/verdor/core/v1/SaveHarnessThirdPartyModelsRequest';
import type { SaveHarnessThirdPartyModelsResponse, SaveHarnessThirdPartyModelsResponse__Output } from '../gen/verdor/core/v1/SaveHarnessThirdPartyModelsResponse';
import type { LogoutHarnessRequest } from '../gen/verdor/core/v1/LogoutHarnessRequest';
import type { LogoutHarnessResponse, LogoutHarnessResponse__Output } from '../gen/verdor/core/v1/LogoutHarnessResponse';
import type { SetDefaultHarnessAccountRequest } from '../gen/verdor/core/v1/SetDefaultHarnessAccountRequest';
import type { SetDefaultHarnessAccountResponse, SetDefaultHarnessAccountResponse__Output } from '../gen/verdor/core/v1/SetDefaultHarnessAccountResponse';
import type { UpdateHarnessAccountRequest } from '../gen/verdor/core/v1/UpdateHarnessAccountRequest';
import type { UpdateHarnessAccountResponse, UpdateHarnessAccountResponse__Output } from '../gen/verdor/core/v1/UpdateHarnessAccountResponse';
import type { CallbackFrame__Output } from '../gen/verdor/core/v1/CallbackFrame';
import type { CallbackHeartbeat__Output } from '../gen/verdor/core/v1/CallbackHeartbeat';
import type { CallbackTopic__Output } from '../gen/verdor/core/v1/CallbackTopic';
import type { NoticeFrame__Output } from '../gen/verdor/core/v1/NoticeFrame';
import type { ToolEditProgressCallback__Output } from '../gen/verdor/core/v1/ToolEditProgressCallback';
import type { WorkspaceDiffChangedCallback__Output } from '../gen/verdor/core/v1/WorkspaceDiffChangedCallback';
import type { WorkspaceDiffFileUpdate__Output } from '../gen/verdor/core/v1/WorkspaceDiffFileUpdate';
import type { StartHarnessAuthRequest } from '../gen/verdor/core/v1/StartHarnessAuthRequest';
import type { StartHarnessAuthResponse, StartHarnessAuthResponse__Output } from '../gen/verdor/core/v1/StartHarnessAuthResponse';
import type { SubSessionChangedNotice__Output } from '../gen/verdor/core/v1/SubSessionChangedNotice';
import type { UninstallHarnessRequest } from '../gen/verdor/core/v1/UninstallHarnessRequest';
import type { UninstallHarnessResponse, UninstallHarnessResponse__Output } from '../gen/verdor/core/v1/UninstallHarnessResponse';
import type { UpdateDaemonResponse__Output } from '../gen/verdor/core/v1/UpdateDaemonResponse';
import type { WarmupHarnessRequest } from '../gen/verdor/core/v1/WarmupHarnessRequest';
import type { WarmupHarnessResponse__Output } from '../gen/verdor/core/v1/WarmupHarnessResponse';
import { normalizeHarnessCapabilities, normalizeSessionConfigOptions } from './session';

// ==============================
// Proto 线缆类型重导出
// ==============================

export type {
  ApprovalPendingNotice__Output,
  CheckDaemonUpdateResponse__Output,
  CreateDirectPairLinkRequest,
  CreateDirectPairLinkResponse__Output,
  DirectCredentialSummary__Output,
  DirectEndpointInfo__Output,
  DirectEndpointsChangedNotice__Output,
  IssueDirectCredentialRequest,
  IssueDirectCredentialResponse__Output,
  ListDirectCredentialsResponse__Output,
  RevokeDirectCredentialRequest,
  RevokeDirectCredentialResponse__Output,
  CheckHarnessCatalogUpdatesRequest,
  CheckHarnessCatalogUpdatesResponse__Output,
  CreateHarnessAccountRequest,
  CreateHarnessAccountResponse,
  CreateHarnessAccountResponse__Output,
  DaemonInstallKind__Output,
  DaemonUpdateNotice__Output,
  DaemonUpdateStage__Output,
  DeleteHarnessAccountRequest,
  DeleteHarnessAccountResponse,
  DeleteHarnessAccountResponse__Output,
  HandshakeResponse__Output,
  HarnessAccountKind,
  HarnessAccountKind__Output,
  HarnessAccountSummary,
  HarnessAccountSummary__Output,
  HarnessAuthMethod,
  HarnessAuthMethod__Output,
  HarnessAuthStage,
  HarnessAuthStage__Output,
  HarnessAuthState,
  HarnessAuthState__Output,
  HarnessCapabilities__Output,
  HarnessCatalogTier,
  HarnessCatalogTier__Output,
  HarnessCatalogVersionEntry,
  HarnessCatalogVersionEntry__Output,
  HarnessGroup,
  HarnessGroup__Output,
  HarnessInfo,
  HarnessInfo__Output,
  HarnessInstallStage,
  HarnessInstallStage__Output,
  HarnessInstallState,
  HarnessInstallState__Output,
  HarnessKind,
  HarnessKind__Output,
  HarnessMultiAccountSupport,
  HarnessMultiAccountSupport__Output,
  InstallHarnessRequest,
  InstallHarnessResponse,
  InstallHarnessResponse__Output,
  ListHarnessAccountsRequest,
  ListHarnessAccountsResponse,
  ListHarnessAccountsResponse__Output,
  ClaudeModelSlotOverrides,
  ClaudeModelSlotOverrides__Output,
  GetHarnessThirdPartyModelsRequest,
  GetHarnessThirdPartyModelsResponse,
  GetHarnessThirdPartyModelsResponse__Output,
  HarnessThirdPartyModelEntry,
  HarnessThirdPartyModelEntry__Output,
  HarnessThirdPartyModelsConfig,
  HarnessThirdPartyModelsConfig__Output,
  HarnessThirdPartyProviderEntry,
  HarnessThirdPartyProviderEntry__Output,
  SaveHarnessThirdPartyModelsRequest,
  SaveHarnessThirdPartyModelsResponse,
  SaveHarnessThirdPartyModelsResponse__Output,
  LogoutHarnessRequest,
  LogoutHarnessResponse,
  LogoutHarnessResponse__Output,
  SetDefaultHarnessAccountRequest,
  SetDefaultHarnessAccountResponse,
  SetDefaultHarnessAccountResponse__Output,
  UpdateHarnessAccountRequest,
  UpdateHarnessAccountResponse,
  UpdateHarnessAccountResponse__Output,
  CallbackFrame__Output,
  CallbackHeartbeat__Output,
  CallbackTopic__Output,
  NoticeFrame__Output,
  ToolEditProgressCallback__Output,
  WorkspaceDiffChangedCallback__Output,
  WorkspaceDiffFileUpdate__Output,
  StartHarnessAuthRequest,
  StartHarnessAuthResponse,
  StartHarnessAuthResponse__Output,
  SubSessionChangedNotice__Output,
  UninstallHarnessRequest,
  UninstallHarnessResponse,
  UninstallHarnessResponse__Output,
  UpdateDaemonResponse__Output,
  WarmupHarnessRequest,
  WarmupHarnessResponse__Output,
};

/** 外部智能体默认隐式宿主机账号 ID（`design/0068`）。 */
export const DEFAULT_HARNESS_ACCOUNT_ID = 'default';

/** 归一化外部智能体账号 ID：空串与 `default` 统一归为 `'default'`。 */
export function normalizeAccountId(raw?: string | null): string {
  const s = (raw ?? '').trim().toLowerCase();
  return !s || s === DEFAULT_HARNESS_ACCOUNT_ID ? DEFAULT_HARNESS_ACCOUNT_ID : s;
}

/** 构造正交二层作用域复合键：`default` 返回规范 `providerId`，其余返回 `${providerId}@${accountId}`。 */
export function accountScopeKey(providerId: string, accountId?: string | null): string {
  const pid = (providerId ?? '').trim().toLowerCase();
  const aid = normalizeAccountId(accountId);
  if (!pid) return aid;
  return aid === DEFAULT_HARNESS_ACCOUNT_ID ? pid : `${pid}@${aid}`;
}

/** 建会前预热探测请求输入参数。 */
export interface WarmupHarnessInput {
  readonly harnessKind: HarnessKind__Output;
  readonly forceRefresh?: boolean;
  readonly harnessOptions?: Readonly<Record<string, string>>;
  /** 目标规范助手标识（如 `'gemini'`、`'kimi-code'`、`'custom:my-agent'`）。 */
  readonly providerId?: string;
  /** 可选目标账号 ID（`design/0068`，省略时走该引擎默认账号）。 */
  readonly accountId?: string;
}

/** 托管安装或升级指定外部编码助手的流式请求参数（`NodeService.InstallHarness`）。 */
export interface InstallHarnessInput {
  readonly providerId: string;
  readonly forceReinstall?: boolean;
  readonly allowUnverified?: boolean;
}

/** 托管安装进度流向渲染层投递的事件信封。 */
export interface InstallHarnessStreamEnvelope {
  readonly requestId: string;
  readonly frame?: InstallHarnessResponse__Output;
  readonly done?: boolean;
  readonly error?: string;
  readonly errorCode?: string;
}

/** 卸载托管版外部编码助手请求参数（`NodeService.UninstallHarness`）。 */
export interface UninstallHarnessInput {
  readonly providerId: string;
  /** 是否在卸载托管副本前将引擎配置与多账号列表迁移保留给本机版（`design/0068`）。 */
  readonly migrateConfigToSystem?: boolean;
}

/** 检查精选目录最新版本请求参数（`NodeService.CheckHarnessCatalogUpdates`）。 */
export interface CheckHarnessCatalogUpdatesInput {
  readonly forceRefresh?: boolean;
}

/** 启动外部编码助手流式认证请求参数（`NodeService.StartHarnessAuth`）。 */
export interface StartHarnessAuthInput {
  readonly providerId: string;
  readonly methodId?: string;
  /** 可选目标账号 ID（`design/0068`，省略时默认认证 `default` 账号）。 */
  readonly accountId?: string;
}

/** 流式认证通道向渲染层投递的事件信封。 */
export interface StartHarnessAuthStreamEnvelope {
  readonly requestId: string;
  readonly frame?: StartHarnessAuthResponse__Output;
  readonly done?: boolean;
  readonly error?: string;
  readonly errorCode?: string;
}

/** 退出外部编码助手登录态请求参数（`NodeService.LogoutHarness`）。 */
export interface LogoutHarnessInput {
  readonly providerId: string;
  /** 可选目标账号 ID（`design/0068`，省略时默认登出 `default` 账号）。 */
  readonly accountId?: string;
}

/** 列举指定外部引擎全部多账号的请求参数（`ConfigService.ListHarnessAccounts`）。 */
export interface ListHarnessAccountsInput {
  readonly providerId: string;
}

/** 新建外部引擎独立账号的请求参数（`ConfigService.CreateHarnessAccount`）。 */
export interface CreateHarnessAccountInput {
  readonly providerId: string;
  readonly label: string;
  readonly kind?: HarnessAccountKind;
  readonly authMode?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly copyModelsTemplate?: boolean;
  readonly setAsDefault?: boolean;
}

/** 增量更新外部引擎账号配置的请求参数（`ConfigService.UpdateHarnessAccount`）。 */
export interface UpdateHarnessAccountInput {
  readonly providerId: string;
  readonly accountId: string;
  readonly label?: string;
  readonly enabled?: boolean;
  readonly env?: Readonly<Record<string, string>>;
  readonly clearEnvKeys?: readonly string[];
}

/** 删除指定外部引擎受管账号的请求参数（`ConfigService.DeleteHarnessAccount`）。 */
export interface DeleteHarnessAccountInput {
  readonly providerId: string;
  readonly accountId: string;
  readonly acknowledgeHistorySessions?: boolean;
}

/** 切换外部引擎默认建会账号的请求参数（`ConfigService.SetDefaultHarnessAccount`）。 */
export interface SetDefaultHarnessAccountInput {
  readonly providerId: string;
  readonly accountId: string;
}

/** 读取外部引擎原生第三方模型配置的请求参数（`ConfigService.GetHarnessThirdPartyModels`，BUG 0160）。 */
export interface GetHarnessThirdPartyModelsInput {
  readonly providerId: string;
  readonly accountId?: string;
}

/** 保存外部引擎第三方提供商的 Write-Only 请求项（BUG 0160）。 */
export interface SaveHarnessThirdPartyProviderInput {
  readonly id: string;
  readonly displayName?: string;
  readonly baseUrl?: string;
  readonly envKey?: string;
  readonly wireApi?: string;
  readonly requiresOpenaiAuth?: boolean;
  /** Write-Only：留空表示保留原值；非空则覆写内联令牌。 */
  readonly inlineToken?: string;
  /** Write-Only：显式清除已有内联令牌。 */
  readonly clearInlineToken?: boolean;
}

/** 保存外部引擎自定义模型的请求项（BUG 0160）。 */
export interface SaveHarnessThirdPartyModelInput {
  readonly modelId: string;
  readonly displayName?: string;
  readonly providerId?: string;
  readonly profileName?: string;
  readonly isDefault?: boolean;
  readonly reasoningEffort?: string;
  readonly description?: string;
  readonly contextWindow?: number | string;
}

/** Claude Code 别名槽位映射写回载荷（BUG 0160）。 */
export interface SaveClaudeModelSlotOverridesInput {
  readonly sonnetModel?: string;
  readonly opusModel?: string;
  readonly haikuModel?: string;
  readonly smallFastModel?: string;
  readonly customModelOption?: string;
  readonly customModelOptionName?: string;
}

/** 双向同步保存外部引擎原生第三方模型配置的请求参数（`ConfigService.SaveHarnessThirdPartyModels`，BUG 0160）。 */
export interface SaveHarnessThirdPartyModelsInput {
  readonly providerId: string;
  readonly accountId?: string;
  readonly activeProviderId?: string;
  readonly defaultModel?: string;
  readonly providers?: readonly SaveHarnessThirdPartyProviderInput[];
  readonly models?: readonly SaveHarnessThirdPartyModelInput[];
  readonly claudeSlots?: SaveClaudeModelSlotOverridesInput;
  readonly authTokenEnvKey?: string;
}

const HARNESS_GROUP_MAP: Record<string, HarnessGroup__Output> = {
  '0': 'HARNESS_GROUP_UNSPECIFIED',
  '1': 'HARNESS_GROUP_NATIVE',
  '2': 'HARNESS_GROUP_INTERNATIONAL',
  '3': 'HARNESS_GROUP_DOMESTIC',
  '4': 'HARNESS_GROUP_OPEN_SOURCE',
  '5': 'HARNESS_GROUP_CUSTOM',
  HARNESS_GROUP_UNSPECIFIED: 'HARNESS_GROUP_UNSPECIFIED',
  HARNESS_GROUP_NATIVE: 'HARNESS_GROUP_NATIVE',
  HARNESS_GROUP_INTERNATIONAL: 'HARNESS_GROUP_INTERNATIONAL',
  HARNESS_GROUP_DOMESTIC: 'HARNESS_GROUP_DOMESTIC',
  HARNESS_GROUP_OPEN_SOURCE: 'HARNESS_GROUP_OPEN_SOURCE',
  HARNESS_GROUP_CUSTOM: 'HARNESS_GROUP_CUSTOM',
};

const HARNESS_TIER_MAP: Record<string, HarnessCatalogTier__Output> = {
  '0': 'HARNESS_CATALOG_TIER_UNSPECIFIED',
  '1': 'HARNESS_CATALOG_TIER_FEATURED',
  '2': 'HARNESS_CATALOG_TIER_CURATED',
  HARNESS_CATALOG_TIER_UNSPECIFIED: 'HARNESS_CATALOG_TIER_UNSPECIFIED',
  HARNESS_CATALOG_TIER_FEATURED: 'HARNESS_CATALOG_TIER_FEATURED',
  HARNESS_CATALOG_TIER_CURATED: 'HARNESS_CATALOG_TIER_CURATED',
};

const HARNESS_INSTALL_STATE_MAP: Record<string, HarnessInstallState__Output> = {
  '0': 'HARNESS_INSTALL_STATE_UNSPECIFIED',
  '1': 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
  '2': 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED',
  '3': 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED',
  '4': 'HARNESS_INSTALL_STATE_NOT_INSTALLED',
  '5': 'HARNESS_INSTALL_STATE_DISABLED',
  HARNESS_INSTALL_STATE_UNSPECIFIED: 'HARNESS_INSTALL_STATE_UNSPECIFIED',
  HARNESS_INSTALL_STATE_SYSTEM_INSTALLED: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
  HARNESS_INSTALL_STATE_MANAGED_INSTALLED: 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED',
  HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED: 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED',
  HARNESS_INSTALL_STATE_NOT_INSTALLED: 'HARNESS_INSTALL_STATE_NOT_INSTALLED',
  HARNESS_INSTALL_STATE_DISABLED: 'HARNESS_INSTALL_STATE_DISABLED',
};

const HARNESS_AUTH_STATE_MAP: Record<string, HarnessAuthState__Output> = {
  '0': 'HARNESS_AUTH_STATE_UNSPECIFIED',
  '1': 'HARNESS_AUTH_STATE_UNKNOWN',
  '2': 'HARNESS_AUTH_STATE_AUTHENTICATED',
  '3': 'HARNESS_AUTH_STATE_REQUIRED',
  HARNESS_AUTH_STATE_UNSPECIFIED: 'HARNESS_AUTH_STATE_UNSPECIFIED',
  HARNESS_AUTH_STATE_UNKNOWN: 'HARNESS_AUTH_STATE_UNKNOWN',
  HARNESS_AUTH_STATE_AUTHENTICATED: 'HARNESS_AUTH_STATE_AUTHENTICATED',
  HARNESS_AUTH_STATE_REQUIRED: 'HARNESS_AUTH_STATE_REQUIRED',
};

const HARNESS_AUTH_STAGE_MAP: Record<string, HarnessAuthStage__Output> = {
  '0': 'HARNESS_AUTH_STAGE_UNSPECIFIED',
  '1': 'HARNESS_AUTH_STAGE_STARTING',
  '2': 'HARNESS_AUTH_STAGE_URL_REQUIRED',
  '3': 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED',
  '4': 'HARNESS_AUTH_STAGE_VERIFYING',
  '5': 'HARNESS_AUTH_STAGE_COMPLETED',
  '6': 'HARNESS_AUTH_STAGE_FAILED',
  HARNESS_AUTH_STAGE_UNSPECIFIED: 'HARNESS_AUTH_STAGE_UNSPECIFIED',
  HARNESS_AUTH_STAGE_STARTING: 'HARNESS_AUTH_STAGE_STARTING',
  HARNESS_AUTH_STAGE_URL_REQUIRED: 'HARNESS_AUTH_STAGE_URL_REQUIRED',
  HARNESS_AUTH_STAGE_TERMINAL_REQUIRED: 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED',
  HARNESS_AUTH_STAGE_VERIFYING: 'HARNESS_AUTH_STAGE_VERIFYING',
  HARNESS_AUTH_STAGE_COMPLETED: 'HARNESS_AUTH_STAGE_COMPLETED',
  HARNESS_AUTH_STAGE_FAILED: 'HARNESS_AUTH_STAGE_FAILED',
};

const HARNESS_INSTALL_STAGE_MAP: Record<string, HarnessInstallStage__Output> = {
  '0': 'HARNESS_INSTALL_STAGE_UNSPECIFIED',
  '1': 'HARNESS_INSTALL_STAGE_RESOLVING',
  '2': 'HARNESS_INSTALL_STAGE_DOWNLOADING',
  '3': 'HARNESS_INSTALL_STAGE_VERIFYING',
  '4': 'HARNESS_INSTALL_STAGE_EXTRACTING',
  '5': 'HARNESS_INSTALL_STAGE_INSTALLING_PACKAGES',
  '6': 'HARNESS_INSTALL_STAGE_READY',
  '7': 'HARNESS_INSTALL_STAGE_FAILED',
  HARNESS_INSTALL_STAGE_UNSPECIFIED: 'HARNESS_INSTALL_STAGE_UNSPECIFIED',
  HARNESS_INSTALL_STAGE_RESOLVING: 'HARNESS_INSTALL_STAGE_RESOLVING',
  HARNESS_INSTALL_STAGE_DOWNLOADING: 'HARNESS_INSTALL_STAGE_DOWNLOADING',
  HARNESS_INSTALL_STAGE_VERIFYING: 'HARNESS_INSTALL_STAGE_VERIFYING',
  HARNESS_INSTALL_STAGE_EXTRACTING: 'HARNESS_INSTALL_STAGE_EXTRACTING',
  HARNESS_INSTALL_STAGE_INSTALLING_PACKAGES: 'HARNESS_INSTALL_STAGE_INSTALLING_PACKAGES',
  HARNESS_INSTALL_STAGE_READY: 'HARNESS_INSTALL_STAGE_READY',
  HARNESS_INSTALL_STAGE_FAILED: 'HARNESS_INSTALL_STAGE_FAILED',
};

const HARNESS_ACCOUNT_KIND_MAP: Record<string, HarnessAccountKind__Output> = {
  '0': 'HARNESS_ACCOUNT_KIND_UNSPECIFIED',
  '1': 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT',
  '2': 'HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED',
  '3': 'HARNESS_ACCOUNT_KIND_ENV_PROFILE',
  HARNESS_ACCOUNT_KIND_UNSPECIFIED: 'HARNESS_ACCOUNT_KIND_UNSPECIFIED',
  HARNESS_ACCOUNT_KIND_HOST_DEFAULT: 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT',
  HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED: 'HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED',
  HARNESS_ACCOUNT_KIND_ENV_PROFILE: 'HARNESS_ACCOUNT_KIND_ENV_PROFILE',
};

const HARNESS_MULTI_ACCOUNT_SUPPORT_MAP: Record<string, HarnessMultiAccountSupport__Output> = {
  '0': 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSPECIFIED',
  '1': 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
  '2': 'HARNESS_MULTI_ACCOUNT_SUPPORT_NATIVE_ISOLATED_DIR',
  '3': 'HARNESS_MULTI_ACCOUNT_SUPPORT_ENV_OVERRIDE',
  HARNESS_MULTI_ACCOUNT_SUPPORT_UNSPECIFIED: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSPECIFIED',
  HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
  HARNESS_MULTI_ACCOUNT_SUPPORT_NATIVE_ISOLATED_DIR:
    'HARNESS_MULTI_ACCOUNT_SUPPORT_NATIVE_ISOLATED_DIR',
  HARNESS_MULTI_ACCOUNT_SUPPORT_ENV_OVERRIDE: 'HARNESS_MULTI_ACCOUNT_SUPPORT_ENV_OVERRIDE',
};

/** 归一化单条 `HarnessAccountSummary`。 */
export function normalizeHarnessAccountSummary(
  raw: Partial<HarnessAccountSummary> | Partial<HarnessAccountSummary__Output> | Record<string, unknown> | null | undefined,
): HarnessAccountSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawKind = String(rec.kind ?? 'HARNESS_ACCOUNT_KIND_UNSPECIFIED');
  const rawAuthState = String(
    rec.authState ?? rec.auth_state ?? 'HARNESS_AUTH_STATE_UNSPECIFIED',
  );
  const rawEnvKeys = rec.envKeys ?? rec.env_keys;
  return {
    accountId: normalizeAccountId(String(rec.accountId ?? rec.account_id ?? '')),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    label: String(rec.label ?? ''),
    kind: HARNESS_ACCOUNT_KIND_MAP[rawKind] ?? 'HARNESS_ACCOUNT_KIND_UNSPECIFIED',
    authMode: String(rec.authMode ?? rec.auth_mode ?? ''),
    enabled: rec.enabled === undefined ? true : Boolean(rec.enabled),
    isDefault: Boolean(rec.isDefault ?? rec.is_default),
    authState: HARNESS_AUTH_STATE_MAP[rawAuthState] ?? 'HARNESS_AUTH_STATE_UNSPECIFIED',
    maskedIdentity: String(rec.maskedIdentity ?? rec.masked_identity ?? ''),
    planLabel: String(rec.planLabel ?? rec.plan_label ?? ''),
    authMethods: normalizeHarnessAuthMethods(rec.authMethods ?? rec.auth_methods),
    supportsLogout: Boolean(rec.supportsLogout ?? rec.supports_logout),
    envKeys: Array.isArray(rawEnvKeys)
      ? rawEnvKeys.filter((k): k is string => typeof k === 'string')
      : [],
    authHint: String(rec.authHint ?? rec.auth_hint ?? ''),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    lastUsedUnixMs: String(rec.lastUsedUnixMs ?? rec.last_used_unix_ms ?? '0'),
  };
}

/** 归一化 `ListHarnessAccountsResponse`。 */
export function normalizeListHarnessAccountsResponse(
  raw: Partial<ListHarnessAccountsResponse__Output> | Record<string, unknown> | null | undefined,
): ListHarnessAccountsResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawAccounts = rec.accounts;
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    defaultAccountId: normalizeAccountId(
      String(rec.defaultAccountId ?? rec.default_account_id ?? ''),
    ),
    accounts: Array.isArray(rawAccounts)
      ? rawAccounts.map((item) => normalizeHarnessAccountSummary(item as Record<string, unknown>))
      : [],
  };
}

/** 归一化 `DeleteHarnessAccountResponse`。 */
export function normalizeDeleteHarnessAccountResponse(
  raw: Partial<DeleteHarnessAccountResponse__Output> | Record<string, unknown> | null | undefined,
): DeleteHarnessAccountResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    deleted: Boolean(rec.deleted),
    fallbackDefaultAccountId: normalizeAccountId(
      String(rec.fallbackDefaultAccountId ?? rec.fallback_default_account_id ?? ''),
    ),
    affectedHistorySessionCount:
      Number(rec.affectedHistorySessionCount ?? rec.affected_history_session_count ?? 0) || 0,
  };
}

/** 归一化 `SetDefaultHarnessAccountResponse`。 */
export function normalizeSetDefaultHarnessAccountResponse(
  raw: Partial<SetDefaultHarnessAccountResponse__Output> | Record<string, unknown> | null | undefined,
): SetDefaultHarnessAccountResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    defaultAccountId: normalizeAccountId(
      String(rec.defaultAccountId ?? rec.default_account_id ?? ''),
    ),
  };
}

/** 归一化 `HarnessThirdPartyModelsConfig`（兼容 gRPC 与 Connect-Web，确保零明文回显）。 */
export function normalizeHarnessThirdPartyModelsConfig(
  raw: Partial<HarnessThirdPartyModelsConfig__Output> | Record<string, unknown> | null | undefined,
): HarnessThirdPartyModelsConfig__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawProviders = Array.isArray(rec.providers) ? rec.providers : [];
  const rawModels = Array.isArray(rec.models) ? rec.models : [];
  const rawSlots = (rec.claudeSlots ?? rec.claude_slots) as Record<string, unknown> | null | undefined;

  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    accountId: normalizeAccountId(String(rec.accountId ?? rec.account_id ?? '')),
    supported: Boolean(rec.supported),
    configPath: String(rec.configPath ?? rec.config_path ?? ''),
    configExists: Boolean(rec.configExists ?? rec.config_exists),
    activeProviderId: String(rec.activeProviderId ?? rec.active_provider_id ?? ''),
    defaultModel: String(rec.defaultModel ?? rec.default_model ?? ''),
    providers: rawProviders
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        id: String(item.id ?? ''),
        displayName: String(item.displayName ?? item.display_name ?? ''),
        baseUrl: String(item.baseUrl ?? item.base_url ?? ''),
        envKey: String(item.envKey ?? item.env_key ?? ''),
        wireApi: String(item.wireApi ?? item.wire_api ?? ''),
        requiresOpenaiAuth: Boolean(item.requiresOpenaiAuth ?? item.requires_openai_auth),
        hasInlineToken: Boolean(item.hasInlineToken ?? item.has_inline_token),
        inlineTokenHint: String(item.inlineTokenHint ?? item.inline_token_hint ?? ''),
        inlineToken: '',
        clearInlineToken: false,
      })),
    models: rawModels
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        modelId: String(item.modelId ?? item.model_id ?? ''),
        displayName: String(item.displayName ?? item.display_name ?? ''),
        providerId: String(item.providerId ?? item.provider_id ?? ''),
        profileName: String(item.profileName ?? item.profile_name ?? ''),
        isDefault: Boolean(item.isDefault ?? item.is_default),
        reasoningEffort: String(item.reasoningEffort ?? item.reasoning_effort ?? ''),
        description: String(item.description ?? ''),
        contextWindow: String(item.contextWindow ?? item.context_window ?? '0'),
        catalogRef: String(item.catalogRef ?? item.catalog_ref ?? ''),
        matchSource: String(item.matchSource ?? item.match_source ?? ''),
        effectiveContextWindow: String(
          item.effectiveContextWindow ?? item.effective_context_window ?? '0',
        ),
        cachedDisplayName: String(item.cachedDisplayName ?? item.cached_display_name ?? ''),
      })),
    claudeSlots: rawSlots && typeof rawSlots === 'object'
      ? {
          sonnetModel: String(rawSlots.sonnetModel ?? rawSlots.sonnet_model ?? ''),
          opusModel: String(rawSlots.opusModel ?? rawSlots.opus_model ?? ''),
          haikuModel: String(rawSlots.haikuModel ?? rawSlots.haiku_model ?? ''),
          smallFastModel: String(rawSlots.smallFastModel ?? rawSlots.small_fast_model ?? ''),
          customModelOption: String(rawSlots.customModelOption ?? rawSlots.custom_model_option ?? ''),
          customModelOptionName: String(
            rawSlots.customModelOptionName ?? rawSlots.custom_model_option_name ?? '',
          ),
        }
      : {
          sonnetModel: '',
          opusModel: '',
          haikuModel: '',
          smallFastModel: '',
          customModelOption: '',
          customModelOptionName: '',
        },
    authTokenEnvKey: String(rec.authTokenEnvKey ?? rec.auth_token_env_key ?? ''),
    readOnly: Boolean(rec.readOnly ?? rec.read_only),
    warning: String(rec.warning ?? ''),
  };
}

/** 归一化 `HarnessAuthMethod[]`（兼容 Connect-Web 省略空数组）。 */
export function normalizeHarnessAuthMethods(raw: unknown): HarnessAuthMethod__Output[] {
  if (!Array.isArray(raw)) return [];
  const out: HarnessAuthMethod__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    out.push({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      description: String(item.description ?? ''),
      type: String(item.type ?? ''),
    });
  }
  return out;
}

/** 归一化 `HarnessInfo`（兼容 gRPC-JS 与 Connect-Web Proto3 JSON 缺省字段与 `repeated` 空数组）。 */
export function normalizeHarnessInfo(
  raw: Partial<HarnessInfo> | Partial<HarnessInfo__Output> | Record<string, unknown> | null | undefined,
): HarnessInfo__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawGroup = String(rec.group ?? 'HARNESS_GROUP_UNSPECIFIED');
  const rawTier = String(rec.tier ?? 'HARNESS_CATALOG_TIER_UNSPECIFIED');
  const rawInstallState = String(
    rec.installState ?? rec.install_state ?? 'HARNESS_INSTALL_STATE_UNSPECIFIED',
  );
  const rawAuthState = String(
    rec.authState ?? rec.auth_state ?? 'HARNESS_AUTH_STATE_UNSPECIFIED',
  );
  return {
    kind: (rec.kind ?? 'HARNESS_KIND_UNSPECIFIED') as HarnessKind__Output,
    id: String(rec.id ?? ''),
    displayName: String(rec.displayName ?? rec.display_name ?? ''),
    available: Boolean(rec.available),
    version: String(rec.version ?? ''),
    unavailableReason: String(rec.unavailableReason ?? rec.unavailable_reason ?? ''),
    capabilities: normalizeHarnessCapabilities(
      (rec.capabilities ?? null) as Partial<HarnessCapabilities__Output> | null,
    ),
    protocol: String(rec.protocol ?? ''),
    group: HARNESS_GROUP_MAP[rawGroup] ?? 'HARNESS_GROUP_UNSPECIFIED',
    tier: HARNESS_TIER_MAP[rawTier] ?? 'HARNESS_CATALOG_TIER_UNSPECIFIED',
    iconKey: String(rec.iconKey ?? rec.icon_key ?? ''),
    installState: HARNESS_INSTALL_STATE_MAP[rawInstallState] ?? 'HARNESS_INSTALL_STATE_UNSPECIFIED',
    authState: HARNESS_AUTH_STATE_MAP[rawAuthState] ?? 'HARNESS_AUTH_STATE_UNSPECIFIED',
    authMethods: normalizeHarnessAuthMethods(rec.authMethods ?? rec.auth_methods),
    supportsLogout: Boolean(rec.supportsLogout ?? rec.supports_logout),
    isCustom: Boolean(rec.isCustom ?? rec.is_custom),
    installHint: String(rec.installHint ?? rec.install_hint ?? ''),
    homepageUrl: String(rec.homepageUrl ?? rec.homepage_url ?? ''),
    supportsOnDemandLaunch: Boolean(rec.supportsOnDemandLaunch ?? rec.supports_on_demand_launch),
    onDemandRunner: String(rec.onDemandRunner ?? rec.on_demand_runner ?? ''),
    resolvedBinary: String(rec.resolvedBinary ?? rec.resolved_binary ?? ''),
    installedSource: String(rec.installedSource ?? rec.installed_source ?? ''),
    supportsManagedInstall: Boolean(rec.supportsManagedInstall ?? rec.supports_managed_install),
    managedVersion: String(rec.managedVersion ?? rec.managed_version ?? ''),
    latestRegistryVersion: String(rec.latestRegistryVersion ?? rec.latest_registry_version ?? ''),
    hasSystemBinary: Boolean(rec.hasSystemBinary ?? rec.has_system_binary),
    multiAccountSupport:
      HARNESS_MULTI_ACCOUNT_SUPPORT_MAP[
        String(
          rec.multiAccountSupport ??
            rec.multi_account_support ??
            'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSPECIFIED',
        )
      ] ?? 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSPECIFIED',
    defaultAccountId: normalizeAccountId(
      String(rec.defaultAccountId ?? rec.default_account_id ?? ''),
    ),
    accounts: Array.isArray(rec.accounts)
      ? rec.accounts.map((item) => normalizeHarnessAccountSummary(item as Record<string, unknown>))
      : [],
  };
}

/** 归一化 `WarmupHarnessResponse`（确保 `configOptions` 与 `authMethods` 永不为 `undefined`）。 */
export function normalizeWarmupHarnessResponse(
  raw: Partial<WarmupHarnessResponse__Output> | Record<string, unknown> | null | undefined,
  fallback?: Pick<WarmupHarnessInput, 'harnessKind' | 'providerId' | 'accountId'>,
): WarmupHarnessResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    harnessKind: (rec.harnessKind ??
      rec.harness_kind ??
      fallback?.harnessKind ??
      'HARNESS_KIND_UNSPECIFIED') as HarnessKind__Output,
    ready: Boolean(rec.ready),
    authRequired: Boolean(rec.authRequired ?? rec.auth_required),
    errorMessage: String(rec.errorMessage ?? rec.error_message ?? ''),
    configOptions: normalizeSessionConfigOptions(rec.configOptions ?? rec.config_options),
    fromCache: Boolean(rec.fromCache ?? rec.from_cache),
    providerId: String(rec.providerId ?? rec.provider_id ?? fallback?.providerId ?? ''),
    authMethods: normalizeHarnessAuthMethods(rec.authMethods ?? rec.auth_methods),
    accountId: normalizeAccountId(
      String(rec.accountId ?? rec.account_id ?? fallback?.accountId ?? ''),
    ),
    capabilities: normalizeHarnessCapabilities(
      (rec.capabilities ?? null) as Partial<HarnessCapabilities__Output> | null,
    ),
  };
}

/** 归一化单帧 `InstallHarnessResponse`。 */
export function normalizeInstallHarnessResponse(
  raw: Partial<InstallHarnessResponse> | Partial<InstallHarnessResponse__Output> | Record<string, unknown> | null | undefined,
): InstallHarnessResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawStage = String(rec.stage ?? 'HARNESS_INSTALL_STAGE_UNSPECIFIED');
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    stage: HARNESS_INSTALL_STAGE_MAP[rawStage] ?? 'HARNESS_INSTALL_STAGE_UNSPECIFIED',
    progressPercent: Number(rec.progressPercent ?? rec.progress_percent ?? 0) || 0,
    downloadedBytes: String(rec.downloadedBytes ?? rec.downloaded_bytes ?? '0'),
    totalBytes: String(rec.totalBytes ?? rec.total_bytes ?? '0'),
    targetVersion: String(rec.targetVersion ?? rec.target_version ?? ''),
    message: String(rec.message ?? ''),
    errorCode: String(rec.errorCode ?? rec.error_code ?? ''),
  };
}

/** 归一化 `UninstallHarnessResponse`。 */
export function normalizeUninstallHarnessResponse(
  raw: Partial<UninstallHarnessResponse> | Partial<UninstallHarnessResponse__Output> | Record<string, unknown> | null | undefined,
): UninstallHarnessResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawMigratedFields = rec.migratedFields ?? rec.migrated_fields;
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    uninstalled: Boolean(rec.uninstalled),
    fallbackSource: String(rec.fallbackSource ?? rec.fallback_source ?? ''),
    message: String(rec.message ?? ''),
    configMigrated: Boolean(rec.configMigrated ?? rec.config_migrated),
    migratedFields: Array.isArray(rawMigratedFields)
      ? rawMigratedFields.filter((f): f is string => typeof f === 'string')
      : [],
    requiresReauthHint: Boolean(rec.requiresReauthHint ?? rec.requires_reauth_hint),
  };
}

/** 归一化单帧 `StartHarnessAuthResponse`。 */
export function normalizeStartHarnessAuthResponse(
  raw: Partial<StartHarnessAuthResponse> | Partial<StartHarnessAuthResponse__Output> | Record<string, unknown> | null | undefined,
): StartHarnessAuthResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawStage = String(rec.stage ?? 'HARNESS_AUTH_STAGE_UNSPECIFIED');
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    stage: HARNESS_AUTH_STAGE_MAP[rawStage] ?? 'HARNESS_AUTH_STAGE_UNSPECIFIED',
    methodType: String(rec.methodType ?? rec.method_type ?? ''),
    completed: Boolean(rec.completed),
    authUrl: String(rec.authUrl ?? rec.auth_url ?? ''),
    ptyTaskId: String(rec.ptyTaskId ?? rec.pty_task_id ?? ''),
    message: String(rec.message ?? ''),
    errorCode: String(rec.errorCode ?? rec.error_code ?? ''),
    accountId: normalizeAccountId(String(rec.accountId ?? rec.account_id ?? '')),
    maskedIdentity: String(rec.maskedIdentity ?? rec.masked_identity ?? ''),
    planLabel: String(rec.planLabel ?? rec.plan_label ?? ''),
    duplicateOfAccountLabel: String(
      rec.duplicateOfAccountLabel ?? rec.duplicate_of_account_label ?? '',
    ),
  };
}

/** 归一化 `LogoutHarnessResponse`。 */
export function normalizeLogoutHarnessResponse(
  raw: Partial<LogoutHarnessResponse> | Partial<LogoutHarnessResponse__Output> | Record<string, unknown> | null | undefined,
): LogoutHarnessResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    loggedOut: Boolean(rec.loggedOut ?? rec.logged_out),
    message: String(rec.message ?? ''),
    accountId: normalizeAccountId(String(rec.accountId ?? rec.account_id ?? '')),
  };
}

/** 归一化 `CheckHarnessCatalogUpdatesResponse`（确保 `entries` 永不为 `undefined`）。 */
export function normalizeCheckHarnessCatalogUpdatesResponse(
  raw: Partial<CheckHarnessCatalogUpdatesResponse__Output> | Record<string, unknown> | null | undefined,
): CheckHarnessCatalogUpdatesResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawEntries = rec.entries;
  const entries: HarnessCatalogVersionEntry__Output[] = Array.isArray(rawEntries)
    ? rawEntries
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          providerId: String(item.providerId ?? item.provider_id ?? ''),
          registryId: String(item.registryId ?? item.registry_id ?? ''),
          latestVersion: String(item.latestVersion ?? item.latest_version ?? ''),
          managedVersion: String(item.managedVersion ?? item.managed_version ?? ''),
          hasUpdate: Boolean(item.hasUpdate ?? item.has_update),
          distributionKind: String(item.distributionKind ?? item.distribution_kind ?? ''),
        }))
    : [];
  return {
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    entries,
  };
}

/**
 * 桌面端轻量通知联合事件模型（供 Wave 2 消费 `subSessionChanged` 与联动审批通知）。
 */
export type NoticeEvent =
  | { kind: 'approvalPending'; payload: ApprovalPendingNotice__Output }
  | { kind: 'subSessionChanged'; payload: SubSessionChangedNotice__Output }
  | { kind: 'noticeFrame'; payload: NoticeFrame__Output };

/**
 * 跨进程与多设备下行事件统一传输信封泛型（`design/0085`）。
 *
 * @remarks
 * Stage 3A 起强制要求全部事件订阅回调载荷携带必填 `readonly nodeId: string`，
 * 基础单帧解码 DTO 仍保留可选 `nodeId?: string` 以兼容单帧解析与既有单测。
 */
export type WithNodeId<T> = T & { readonly nodeId: string };

/**
 * 主进程或流订阅中心转发的后台流异常事件。
 */
export interface StreamErrorEvent {
  /** 可选归属节点 ID（多设备并行连接池场景必填）。 */
  readonly nodeId?: string;
  /** 发生异常的流类别（如 `'session'`、`'notices'`、`'background'`）。 */
  readonly stream: string;
  /** 可选关联实体键（如 `sessionId` 或 `taskId`）。 */
  readonly key?: string;
  /** 可读错误描述文本。 */
  readonly error: string;
}

// ==============================
// 多设备身份、语义色标与智能选路策略契约（design/0085）
// ==============================

/** 幽篁 8 档设备语义色标识（全 4 套主题 100% 语义 Token 映射）。 */
export const DEVICE_COLOR_IDS = [
  'bamboo',
  'lapis',
  'amber',
  'vermilion',
  'wisteria',
  'moss',
  'indigo',
  'terracotta',
] as const;

/** 幽篁 8 档设备语义色联合类型。 */
export type DeviceColorId = (typeof DEVICE_COLOR_IDS)[number];

/** 判断字符串是否为合法的 8 档设备语义色 ID。 */
export function isDeviceColorId(value: unknown): value is DeviceColorId {
  return typeof value === 'string' && (DEVICE_COLOR_IDS as readonly string[]).includes(value);
}

/** 候选取向直连端点类别。 */
export type DirectLinkKind = 'lan' | 'tailscale' | 'custom';

/** 单台设备当前活跃承载的物理链路分类（供多机选路与 L0–L3 状态呈现）。 */
export type DeviceActiveLinkKind =
  | 'local_uds'
  | 'lan'
  | 'tailscale'
  | 'custom_direct'
  | 'ssh_tunnel'
  | 'connect_https'
  | 'hub_zk_relay'
  | 'disconnected';

/** 全局远程链路偏好顺序（内网不可达时在 Tailscale 与中继间的优先级）。 */
export type RemoteOrderPreference = 'tailscale_first' | 'relay_first';

/** 单设备路由策略覆写。 */
export type DeviceRoutePolicy =
  | 'inherit'
  | 'lan_tailscale_relay'
  | 'lan_relay_tailscale'
  | 'direct_only'
  | 'relay_only';

/** 全局连接路由策略（持久化于 `preferences.json`）。 */
export interface RoutingPolicy {
  /** 同局域网可达时优先内网直连（默认 `true`）。 */
  readonly lanFirst: boolean;
  /** 跨网段远程连接偏好顺序（默认 `'tailscale_first'`）。 */
  readonly remoteOrder: RemoteOrderPreference;
  /** 网络改善时自动后台探活并无感切回更优链路（默认 `true`）。 */
  readonly autoPromote: boolean;
}

/** 默认全局连接路由策略。 */
export const DEFAULT_ROUTING_POLICY: RoutingPolicy = Object.freeze({
  lanFirst: true,
  remoteOrder: 'tailscale_first',
  autoPromote: true,
});

/** 按白名单清洗全局连接路由策略。 */
export function sanitizeRoutingPolicy(
  input?: Partial<RoutingPolicy> | null,
  fallback: RoutingPolicy = DEFAULT_ROUTING_POLICY,
): RoutingPolicy {
  if (!input || typeof input !== 'object') return fallback;
  const remoteOrder: RemoteOrderPreference =
    input.remoteOrder === 'relay_first' || input.remoteOrder === 'tailscale_first'
      ? input.remoteOrder
      : fallback.remoteOrder;
  return {
    lanFirst: typeof input.lanFirst === 'boolean' ? input.lanFirst : fallback.lanFirst,
    remoteOrder,
    autoPromote: typeof input.autoPromote === 'boolean' ? input.autoPromote : fallback.autoPromote,
  };
}

/** 判断字符串是否为合法的单设备路由策略覆写值。 */
export function isDeviceRoutePolicy(value: unknown): value is DeviceRoutePolicy {
  return (
    value === 'inherit' ||
    value === 'lan_tailscale_relay' ||
    value === 'lan_relay_tailscale' ||
    value === 'direct_only' ||
    value === 'relay_only'
  );
}

/** 经 Hub 或 Daemon 宣告的单条直连候选端点提示。 */
export interface DirectEndpointHintDto {
  readonly kind: DirectLinkKind;
  readonly addr: string;
}

/** 持久化于 `~/.verdor/desktop/devices.json` 的非密设备个性化配置。 */
export interface DeviceUserMetadata {
  /** 用户自定义设备别名（空串表示跟随主机名）。 */
  readonly alias?: string;
  /** 用户选定的 8 档语义色标识。 */
  readonly colorToken?: DeviceColorId;
  /** 是否在桌面端启动时自动并行接入（默认本机 `true`，远端 `false`）。 */
  readonly autoConnect?: boolean;
  /** 单设备链路偏好覆写（默认 `'inherit'` 跟随全局）。 */
  readonly routePolicy?: DeviceRoutePolicy;
  /** 客户端本地显式授权：是否允许同步本机内置浏览器 Cookie 至该远端设备（默认 `false`）。 */
  readonly allowBrowserCookieSync?: boolean;
  /** 最近一次已知主机名（离线展示兜底）。 */
  readonly lastKnownHostname?: string;
  /** 最近一次在线时间戳（Unix 毫秒）。 */
  readonly lastSeenUnixMs?: number;
}

/** 单台已授信客户端直连凭据的脱敏元数据摘要。 */
export interface DirectCredentialSummaryDto {
  readonly credentialId: string;
  readonly clientId: string;
  readonly deviceName: string;
  readonly clientKind: string;
  readonly tokenPrefix: string;
  readonly createdUnixMs: number;
  readonly lastUsedUnixMs: number;
  readonly expiresUnixMs: number;
}

/** 离线高熵配对链接签发结果。 */
export interface CreateDirectPairLinkResultDto {
  readonly pairUri: string;
  readonly expiresUnixMs: number;
  readonly certSha256: string;
  readonly directEndpoints: readonly DirectEndpointHintDto[];
}

/** 单条候选直连路径探测诊断明细。 */
export interface DeviceRouteCandidateProbeDto {
  readonly kind: DirectLinkKind | 'hub_zk_relay';
  readonly addr: string;
  readonly reachable: boolean;
  readonly latencyMs: number | null;
  readonly error?: string;
}

/** 手动触发单设备链路探测与升迁的诊断结果。 */
export interface DeviceRouteProbeResultDto {
  readonly deviceId: string;
  readonly promoted: boolean;
  readonly activeLinkKind: DeviceActiveLinkKind;
  readonly endpointAddress: string;
  readonly latencyMs: number | null;
  readonly candidates: readonly DeviceRouteCandidateProbeDto[];
}

/** 统一归并后的设备实体与运行态连接快照（供多活池与混用工作台消费）。 */
export interface DeviceRecord {
  /** 唯一设备主键（已握手设备为 `daemon_id`，未握手手动档案暂以 `profile:<id>` 占位）。 */
  readonly deviceId: string;
  /** 权威守护进程 ID（未曾握手过的离线档案为 `null`）。 */
  readonly daemonId: string | null;
  /** 关联的手动远端档案 ID（如有）。 */
  readonly profileId?: string;
  /** 是否为当前桌面端所在的本机设备。 */
  readonly isLocal: boolean;
  /** 设备上报的主机名。 */
  readonly hostname: string;
  /** 操作系统与架构（如 `darwin/arm64`）。 */
  readonly osArch?: string;
  /** 用户自定义别名（未配置时为空字符串，UI 层回退 `hostname` 或本机默认名）。 */
  readonly alias: string;
  /** 8 档设备语义色标识。 */
  readonly colorToken: DeviceColorId;
  /** 启动时是否自动并行接入。 */
  readonly autoConnect: boolean;
  /** 单设备链路策略覆写。 */
  readonly routePolicy: DeviceRoutePolicy;
  /** 是否显式授权本机内置浏览器 Cookie 同步至该设备（远端默认 `false`）。 */
  readonly allowBrowserCookieSync: boolean;
  /** 当前连接状态。 */
  readonly status: ConnectionStatus;
  /** 当前活跃连接模式（未连接时为 `null`）。 */
  readonly mode: ConnectionMode | null;
  /** 是否为本机直接管道/套接字传输（仅本机 `local_uds` 为 `true`）。 */
  readonly isLocalTransport: boolean;
  /** 当前活跃物理链路分类。 */
  readonly activeLinkKind: DeviceActiveLinkKind;
  /** 面向展示的通道标签（L0–L2 使用自然语言，严禁工程代号）。 */
  readonly transportLabel: string;
  /** 当前连接目标端点地址（供 L3 诊断折叠区展示）。 */
  readonly endpointAddress: string;
  /** 实时往返延迟（毫秒）。 */
  readonly latencyMs: number | null;
  /** 是否正在后台自动重连。 */
  readonly reconnecting: boolean;
  /** 当前重连尝试次数。 */
  readonly reconnectAttempt: number;
  /** 最近一次收到节点级保活心跳（`NoticeHeartbeat` 或探活成功）的时间戳（Unix 毫秒，供 L3 诊断展示）。 */
  readonly lastHeartbeatUnixMs?: number | null;
  /** 本轮进入后台自动重连态的起始时间戳（Unix 毫秒，非重连态为 `null`）。 */
  readonly reconnectSinceUnixMs?: number | null;
  /** 是否因节点级保活超时或运行期意外故障被动断开（用于区分用户主动断开离场与被动断连保留当前对话只读现场）。 */
  readonly passiveDisconnect?: boolean;
  /** 最近一次错误消息。 */
  readonly error: string | null;
  /** 最近连接成功时间戳（Unix 毫秒）。 */
  readonly connectedAtUnixMs: number | null;
  /** 最近活跃在线时间戳（Unix 毫秒）。 */
  readonly lastSeenUnixMs: number | null;
  /** 该设备绑定的全部 VerdorHub 归一化地址。 */
  readonly hubUrls: readonly string[];
  /** 在任一已配对 Hub 中是否显示在线。 */
  readonly onlineInHub: boolean;
  /** 当前已知的直连候选端点列表（供 L3 诊断展示）。 */
  readonly directEndpoints: readonly DirectEndpointHintDto[];
  /** 已钉扎或最新获知的直连叶证书 SHA-256 指纹（供 L3 诊断展示）。 */
  readonly directCertSha256?: string;
  /** 本地安全存储是否已持有有效自动签发直连凭据。 */
  readonly directAuthReady: boolean;
  /** macOS 本次运行期是否检测到本地网络权限受限。 */
  readonly localNetworkPermissionDenied?: boolean;
  /** 协议握手响应摘要。 */
  readonly handshake: HandshakeResponse__Output | null;
  /** 已探测的可用执行引擎清单。 */
  readonly harnesses: readonly HarnessInfo__Output[];
  /** 最近一次自动或手动切链时间戳（Unix 毫秒）。 */
  readonly lastRouteSwitchAtUnixMs?: number | null;
  /** 最近一次切链原因（供 L3 诊断展示）。 */
  readonly lastRouteSwitchReason?: string | null;
}

/** 主进程向渲染层广播的全局多设备池与路由策略完整快照。 */
export interface DevicesStateSnapshot {
  readonly devices: readonly DeviceRecord[];
  readonly routingPolicy: RoutingPolicy;
  readonly localDeviceId: string | null;
  readonly activeDeviceIds: readonly string[];
  readonly maxSoftConcurrent: number;
  readonly maxHardConcurrent: number;
}

// ==============================
// 连接模式与远程传输配置模型
// ==============================

/**
 * VerdorDesktop 官方支持的三种守护进程运行连接模式（对应 `spec/0002` 与 `design/0003`）。
 *
 * @remarks
 * - `'persistent'`：连接本机常驻守护进程（按需分离式自启）；
 * - `'ephemeral'`：随桌面生命周期启停的隔离 `--ephemeral` 边车进程；
 * - `'remote'`：经安全传输隧道连接远程宿主节点。
 */
export type ConnectionMode = 'persistent' | 'ephemeral' | 'remote';

/**
 * 远程守护进程节点支持的传输通道类型。
 *
 * @remarks
 * - `'direct_tcp'`：直连 mTLS/钉扎叶证书指纹的 gRPC TCP 通道（仅 Electron 原生）；
 * - `'ssh_tunnel'`：通过本地 SSH 端口/UDS 转发连接远端 Socket（仅 Electron 原生）；
 * - `'connect_https'`：基于 Connect-Web HTTPS 的跨平台直连（Electron 与纯 Web 均支持）；
 * - `'hub_zk_relay'`：经 VerdorHub WSS + Noise NK + yamux 零知识端到端中继通道。
 */
export type RemoteTransportKind =
  | 'direct_tcp'
  | 'ssh_tunnel'
  | 'connect_https'
  | 'hub_zk_relay';

/**
 * 本机常驻持久化守护进程连接配置。
 */
export interface PersistentConnectionConfig {
  /** 固定判别字面量，标识常驻连接模式。 */
  mode: 'persistent';
  /** 未发现活跃常驻守护进程时，是否自动以分离后台进程方式拉起 `verdor daemon`。 */
  autoStart?: boolean;
  /** 可选显式 Unix Domain Socket 覆盖路径（主要用于测试或自定义 `socket_path`）。 */
  socketPathOverride?: string;
}

/**
 * 本机隔离临时边车（Ephemeral Sidecar）连接配置。
 */
export interface EphemeralConnectionConfig {
  /** 固定判别字面量，标识临时边车连接模式。 */
  mode: 'ephemeral';
  /** 可选短路径 Socket 覆盖地址（用于规避 Unix Socket 路径长度限制或隔离测试）。 */
  socketPathOverride?: string;
}

/**
 * 基于固定叶证书指纹钉扎（Certificate Pinning）的直连 TCP 远程配置。
 */
export interface DirectTcpRemoteConfig {
  /** 固定判别字面量，标识直连 TLS TCP 传输协议。 */
  transport: 'direct_tcp';
  /** 远程监听地址，格式为 `host:port`（如 `100.64.0.2:7443` 或 `127.0.0.1:7443`）。 */
  address: string;
  /** 必填的服务端叶证书 SHA-256 十六进制钉扎指纹（用于跳过 CA 强校验防中间人）。 */
  certSha256: string;
  /** 远端守护进程 `auth.json` 中配置的 Bearer 鉴权令牌（仅内存持有，不持久化）。 */
  bearerToken: string;
  /** 经由 IP 或端口转发连接时可选覆盖的 TLS SNI 主机名。 */
  serverName?: string;
}

/**
 * 基于本地 SSH 隧道转发远程 Unix Domain Socket 的连接配置。
 */
export interface SshTunnelRemoteConfig {
  /** 固定判别字面量，标识 SSH 隧道传输协议。 */
  transport: 'ssh_tunnel';
  /** SSH 目标主机标识，例如 `dev@my-server` 或 `~/.ssh/config` 主机别名。 */
  sshTarget: string;
  /** 目标主机上的远端 Unix Socket 路径，例如 `/home/dev/.verdor/daemon/d-<hash>.sock`。 */
  remoteSocketPath: string;
  /** 可选 SSH 服务端口（默认遵循 SSH 客户端配置 `22`）。 */
  sshPort?: number;
  /** 可选私钥认证文件路径（对应 `ssh -i` 参数）。 */
  identityFile?: string;
}

/**
 * 基于 Connect-Web HTTPS 协议的远程直连配置。
 */
export interface ConnectHttpsRemoteConfig {
  /** 固定判别字面量，标识 Connect HTTPS 传输协议。 */
  transport: 'connect_https';
  /** Connect HTTPS 服务端点基础 URL，例如 `https://daemon.example.com:7443`。 */
  baseUrl: string;
  /** 远端守护进程 `auth.json` 中配置的 Bearer 鉴权令牌。 */
  bearerToken: string;
}

/**
 * 基于 VerdorHub 零知识端到端中继的连接配置。
 */
export interface HubZkRelayRemoteConfig {
  /** 固定判别字面量，标识 Hub 零知识中继传输协议。 */
  transport: 'hub_zk_relay';
  /** VerdorHub WebSocket 服务端点 URL，例如 `wss://hub.example.com`。 */
  hubUrl: string;
  /** Hub 节点目录中注册的目标守护进程节点 ID。 */
  nodeId: string;
  /** 可选的中继票据或会话访问令牌。 */
  relayToken?: string;
  /** 预期匹配的远端守护进程 Noise NK 静态公钥（十六进制或 Base64 编码）。 */
  daemonStaticPubKey?: string;
  /** 可选的中继数据面 WebSocket 路径（如 `/bridge/v1/relay/client`，由 `OpenRelaySession` 下发）。 */
  relayWsPath?: string;
}

/**
 * 远程节点连接配置的统一外层包装。
 */
export interface RemoteConnectionConfig {
  /** 固定判别字面量，标识远程节点连接模式。 */
  mode: 'remote';
  /** 关联的本地已保存档案 ID（用于界面回显选中项）。 */
  profileId?: string;
  /** 关联的远程节点展示名称。 */
  profileName?: string;
  /** 具体远程传输通道配置（通过 `transport` 判别分支）。 */
  remote:
    | DirectTcpRemoteConfig
    | SshTunnelRemoteConfig
    | ConnectHttpsRemoteConfig
    | HubZkRelayRemoteConfig;
}

/**
 * 守护进程连接配置辨析联合类型。
 *
 * @remarks
 * 通过 `mode` 字段进行穷尽分支判断，覆盖常驻、临时边车与远程节点三种连接入口。
 */
export type ConnectionConfig =
  | PersistentConnectionConfig
  | EphemeralConnectionConfig
  | RemoteConnectionConfig;

// ==============================
// 连接运行态与本机端点探活结果
// ==============================

/**
 * 守护进程连接状态机枚举。
 *
 * @remarks
 * 合法状态迁移为：`disconnected -> connecting -> connected | error`；
 * 任一活跃状态调用断开连接后会归位至 `disconnected`。
 */
export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * 桌面客户端与当前守护进程节点的完整连接状态快照。
 */
export interface ConnectionState {
  /** 当前连接阶段状态。 */
  status: ConnectionStatus;
  /** 当前活动连接模式；未连接时为 `null`。 */
  mode: ConnectionMode | null;
  /** 当前是否通过本机直接管道/套接字直连（SSH 转发与中继均严格为 `false`）。 */
  isLocalTransport?: boolean;
  /** 面向 UI 展示的传输通道可读标签（如 `'Local UDS'`、`'Connect HTTPS'`）。 */
  transportLabel: string;
  /** 当前已连接或正在拨号的目标端点地址描述。 */
  endpointAddress: string;
  /** 桌面客户端持久化生成的稳定客户端唯一标识。 */
  clientId: string;
  /** 协议握手成功后的服务端响应载荷；未握手完成时为 `null`。 */
  handshake: HandshakeResponse__Output | null;
  /** 当前节点探测到的可用 Agent Harness 驱动与能力清单。 */
  harnesses: HarnessInfo__Output[];
  /** 最近一次连接或握手失败的错误消息；无异常时为 `null`。 */
  error: string | null;
  /** 成功建立连接时的 Unix 毫秒时间戳；未连接时为 `null`。 */
  connectedAtUnixMs: number | null;
  /** 当前远端/中继通道的 EWMA 平滑往返延迟（毫秒）；本机直连或尚未采样完成时为 `null` 或 `undefined`。 */
  latencyMs?: number | null;
  /** 底层中继隧道发生瞬时闪断、正在后台无感换票自动重连时为 `true`。 */
  reconnecting?: boolean;
  /** 当前后台自动重连尝试轮次（从 `1` 开始）；正常在线时为 `0` 或 `undefined`。 */
  reconnectAttempt?: number;
  /** 最近一次收到协议层保活 Pong 采样的 Unix 毫秒时间戳（供 L3 诊断视图与日志导出使用）。 */
  lastPingUnixMs?: number | null;
  /** 最近一次收到节点级保活心跳（`NoticeHeartbeat` 或探活成功）的时间戳（Unix 毫秒，供 L3 诊断展示）。 */
  readonly lastHeartbeatUnixMs?: number | null;
  /** 本轮进入后台自动重连态的起始时间戳（Unix 毫秒，非重连态为 `null`）。 */
  readonly reconnectSinceUnixMs?: number | null;
  /** 是否因节点级保活超时或运行期意外故障被动断开（用于区分用户主动断开离场与被动断连保留当前对话只读现场）。 */
  readonly passiveDisconnect?: boolean;
}

/**
 * 本机守护进程写入 `~/.verdor/daemon/hosts/<hosthash>/endpoint.json` 的端点元数据记录。
 *
 * @remarks
 * 主进程探活器在读取该文件时使用 `lstatSync` 校验并拒绝跟随符号链接，防止局部提权劫持。
 */
export interface EndpointRecord {
  /** 端点文件结构版本号。 */
  schema_version: number;
  /** 守护进程节点持久标识。 */
  daemon_id: string;
  /** 守护进程单次启动纪元标识（用于检测进程重启与流游标失效）。 */
  daemon_epoch: string;
  /** 守护进程操作系统进程号。 */
  pid: number;
  /** 监听传输类型（如 `'unix'`、`'named_pipe'`）。 */
  transport: 'unix' | 'named_pipe' | string;
  /** 监听端点路径或地址。 */
  address: string;
  /** 守护进程启动时的 Unix 毫秒时间戳。 */
  started_unix_ms: number;
}

/**
 * 本机常驻守护进程发现与握手探活的完整诊断结果。
 */
export interface LocalDaemonProbeResult {
  /** 当前宿主计算得到的 `hostHash` 目录片段。 */
  hostHash: string;
  /** 待检查的 `endpoint.json` 完整绝对路径。 */
  endpointFile: string;
  /** 端点元数据文件是否存在且校验通过。 */
  endpointFound: boolean;
  /** 成功解析出的端点元数据对象；缺失或校验失败时为 `null`。 */
  endpoint: EndpointRecord | null;
  /** 查找到的可执行 `verdor` 二进制路径；未找到时为 `null`。 */
  daemonBinaryPath: string | null;
  /** 命中的本地二进制是否位于桌面端托管路径 `~/.verdor/bin/verdor(.exe)`。 */
  daemonBinaryManaged?: boolean;
  /** 若命中托管路径且存在 `daemon-manifest.json`，记录其已安装版本号；缺失或非托管时为 `null`。 */
  managedDaemonVersion?: string | null;
  /** 若命中托管路径且存在 `daemon-manifest.json`，记录其安装频道；缺失或非托管时为 `null`。 */
  managedDaemonChannel?: string | null;
  /** 对端点完成快速 gRPC 握手测试是否存活可用。 */
  alive: boolean;
  /** 探活成功时取得的握手响应；不可达时为 `null`。 */
  handshake: HandshakeResponse__Output | null;
  /** 探活或解析文件过程中捕获的错误信息；成功或无文件时为 `null`。 */
  error: string | null;
}

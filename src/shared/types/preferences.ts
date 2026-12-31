/**
 * `[Shared]` 桌面本地非敏感 UI 偏好、远程节点档案与脱敏配置响应类型。
 *
 * @remarks
 * 严格遵循 `design/0002` 安全边界：所有本地持久化接口（{@link RemoteNodeProfile} 与
 * {@link DesktopPreferences}）绝不保存任何模型配置、API Key、OAuth Token 或 Bearer Token；
 * 主进程 `DesktopStore` 在写入磁盘前会对字段做白名单过滤与边界钳位。
 */

import type { BoardCardId } from '../board-preferences';
import type { UiLanguagePreference } from '../i18n/index';
import type { NotificationPreferences } from './notifications';
import type { BambooCapabilitiesConfig__Output } from '../gen/verdor/core/v1/BambooCapabilitiesConfig';
import type { CustomAcpProviderSummary, CustomAcpProviderSummary__Output } from '../gen/verdor/core/v1/CustomAcpProviderSummary';
import type { DeleteCustomAcpProviderResponse__Output } from '../gen/verdor/core/v1/DeleteCustomAcpProviderResponse';
import type { DeleteModelProviderResponse__Output } from '../gen/verdor/core/v1/DeleteModelProviderResponse';
import type { DeleteProviderAuthResponse__Output } from '../gen/verdor/core/v1/DeleteProviderAuthResponse';
import type { FetchProviderModelsResponse__Output } from '../gen/verdor/core/v1/FetchProviderModelsResponse';
import type { GetConfigSummaryResponse__Output as ProtoGetConfigSummaryResponse__Output } from '../gen/verdor/core/v1/GetConfigSummaryResponse';
import type { DiagnosticLogFile__Output } from '../gen/verdor/core/v1/DiagnosticLogFile';
import type { ExportDiagnosticLogsRequest } from '../gen/verdor/core/v1/ExportDiagnosticLogsRequest';
import type { ExportDiagnosticLogsResponse__Output } from '../gen/verdor/core/v1/ExportDiagnosticLogsResponse';
import type { GetDiagnosticsResponse__Output } from '../gen/verdor/core/v1/GetDiagnosticsResponse';
import type { GetIdentityResponse__Output } from '../gen/verdor/core/v1/GetIdentityResponse';
import type { GetPlatformAICapabilityStatusResponse__Output } from '../gen/verdor/core/v1/GetPlatformAICapabilityStatusResponse';
import type { PlatformAIActivityEntry__Output } from '../gen/verdor/core/v1/PlatformAIActivityEntry';
import type { TestCapabilityModelResponse__Output } from '../gen/verdor/core/v1/TestCapabilityModelResponse';
import type { HarnessConfigSummary__Output } from '../gen/verdor/core/v1/HarnessConfigSummary';
import type { HarnessIsolationMode__Output as ProtoHarnessIsolationMode__Output } from '../gen/verdor/core/v1/HarnessIsolationMode';
import type { HarnessKind } from '../gen/verdor/core/v1/HarnessKind';
import type { ModelCatalogBinding, ModelCatalogBinding__Output } from '../gen/verdor/core/v1/ModelCatalogBinding';
import type { ModelCatalogCandidate, ModelCatalogCandidate__Output } from '../gen/verdor/core/v1/ModelCatalogCandidate';
import type { ModelDefinition__Output } from '../gen/verdor/core/v1/ModelDefinition';
import type { ModelProviderSummary__Output } from '../gen/verdor/core/v1/ModelProviderSummary';
import type { ProviderPreset__Output } from '../gen/verdor/core/v1/ProviderPreset';
import type { ResolvedModelMetadata__Output } from '../gen/verdor/core/v1/ResolvedModelMetadata';
import type { ResolveModelMetadataResponse__Output } from '../gen/verdor/core/v1/ResolveModelMetadataResponse';
import type { DeleteModelCatalogBindingResponse__Output } from '../gen/verdor/core/v1/DeleteModelCatalogBindingResponse';
import type { ListModelRegistryOverviewResponse__Output } from '../gen/verdor/core/v1/ListModelRegistryOverviewResponse';
import type { SearchModelCatalogResponse__Output } from '../gen/verdor/core/v1/SearchModelCatalogResponse';
import type { UnregisteredModelEntry__Output } from '../gen/verdor/core/v1/UnregisteredModelEntry';
import type { UpsertModelCatalogBindingResponse__Output } from '../gen/verdor/core/v1/UpsertModelCatalogBindingResponse';
import type { SetProviderAuthResponse__Output } from '../gen/verdor/core/v1/SetProviderAuthResponse';
import type { TestProviderConnectionResponse__Output } from '../gen/verdor/core/v1/TestProviderConnectionResponse';
import type { UpdateChannel } from '../contracts/apis/updater';
import {
  normalizeMarketplaceLiveMetrics,
  type MarketplaceLiveMetricsDto,
} from './plugin/market';
import type { ConnectionMode, RemoteTransportKind, RoutingPolicy } from './connection';
import type {
  DesktopNetworkProxyPreferences,
  NetworkProxySettingsPatchInput,
  NetworkProxySettingsSummaryDto,
} from './proxy';
import type { PluginWindowDesktopPreferences } from './plugin/window';

// ==============================
// Proto 脱敏配置类型重导出
// ==============================

export type {
  BambooCapabilitiesConfig__Output,
  CustomAcpProviderSummary,
  CustomAcpProviderSummary__Output,
  DeleteCustomAcpProviderResponse__Output,
  DeleteModelProviderResponse__Output,
  DeleteProviderAuthResponse__Output,
  FetchProviderModelsResponse__Output,
  DiagnosticLogFile__Output,
  ExportDiagnosticLogsRequest,
  ExportDiagnosticLogsResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
  GetPlatformAICapabilityStatusResponse__Output,
  PlatformAIActivityEntry__Output,
  TestCapabilityModelResponse__Output,
  HarnessConfigSummary__Output,
  ModelCatalogBinding,
  ModelCatalogBinding__Output,
  ModelCatalogCandidate,
  ModelCatalogCandidate__Output,
  ModelDefinition__Output,
  ModelProviderSummary__Output,
  ProviderPreset__Output,
  ResolvedModelMetadata__Output,
  ResolveModelMetadataResponse__Output,
  DeleteModelCatalogBindingResponse__Output,
  ListModelRegistryOverviewResponse__Output,
  SearchModelCatalogResponse__Output,
  UnregisteredModelEntry__Output,
  UpsertModelCatalogBindingResponse__Output,
  SetProviderAuthResponse__Output,
  TestProviderConnectionResponse__Output,
};

/** 新发现外部扩展的安全确认策略（`design/0087`）。 */
export type MarketplaceDiscoveryTrustMode = 'safe_auto' | 'manual_all';

/** 本机外部助手市场源分生态自动接入开关摘要（`design/0087`）。 */
export interface LocalMarketProvidersSummaryDto {
  readonly claudeCode: boolean;
  readonly codex: boolean;
}

/** 本机外部助手市场源分生态自动接入局部更新载荷（`design/0087`）。 */
export interface LocalMarketProvidersPatchInput {
  readonly claudeCode?: boolean;
  readonly codex?: boolean;
}

/** 单一外部生态标准文件夹运行期能力自动识别开关摘要（`design/0087`）。 */
export interface EcosystemDiscoveryFlagsDto {
  readonly enabled: boolean;
  readonly skills: boolean;
  readonly plugins: boolean;
  readonly mcp: boolean;
}

/** 单一外部生态标准文件夹局部更新载荷（`design/0087`）。 */
export interface EcosystemDiscoveryFlagsPatchInput {
  readonly enabled?: boolean;
  readonly skills?: boolean;
  readonly plugins?: boolean;
  readonly mcp?: boolean;
}

/** 设置中心「应用市场」脱敏配置与实时发现汇总（`design/0087`）。 */
export interface MarketplaceSettingsSummaryDto {
  readonly pluginsEnabled: boolean;
  readonly autoUseGlobal: boolean;
  readonly discoveryTrustMode: MarketplaceDiscoveryTrustMode;
  readonly autoDiscoverWorkspace: boolean;
  readonly builtinMarketEnabled: boolean;
  readonly autoLocalMarkets: boolean;
  readonly localMarketProviders: LocalMarketProvidersSummaryDto;
  readonly autoCheckUpdates: boolean;
  readonly agentsEcosystem: EcosystemDiscoveryFlagsDto;
  readonly claudeEcosystem: EcosystemDiscoveryFlagsDto;
  readonly codexEcosystem: EcosystemDiscoveryFlagsDto;
  readonly customDiscoveryDirs: readonly string[];
  readonly liveMetrics: MarketplaceLiveMetricsDto;
}

/** 设置中心「应用市场」局部更新载荷（全字段可选，杜绝零值覆写，`design/0087`）。 */
export interface MarketplaceSettingsPatchInput {
  readonly pluginsEnabled?: boolean;
  readonly autoUseGlobal?: boolean;
  readonly discoveryTrustMode?: MarketplaceDiscoveryTrustMode;
  readonly autoDiscoverWorkspace?: boolean;
  readonly builtinMarketEnabled?: boolean;
  readonly autoLocalMarkets?: boolean;
  readonly localMarketProviders?: LocalMarketProvidersPatchInput;
  readonly autoCheckUpdates?: boolean;
  readonly agentsEcosystem?: EcosystemDiscoveryFlagsPatchInput;
  readonly claudeEcosystem?: EcosystemDiscoveryFlagsPatchInput;
  readonly codexEcosystem?: EcosystemDiscoveryFlagsPatchInput;
  /** 省略不改；传空数组显式清空全部自定义目录。 */
  readonly customDiscoveryDirs?: readonly string[];
}

/**
 * 全局脱敏配置摘要输出契约（对 `design/0085` 新增的直连控制字段与 `design/0087` 市场总控保留可选，兼容旧版 Daemon 与既有单测桩）。
 */
export type GetConfigSummaryResponse__Output = Omit<
  ProtoGetConfigSummaryResponse__Output,
  | 'directAutoEnabled'
  | 'directAllowPublicWan'
  | 'directAdvertiseEndpointsToHub'
  | 'directLanBeaconEnabled'
  | 'directAdvertiseAddrs'
  | 'directEffectiveListenAddr'
  | 'marketplace'
  | 'networkProxy'
> & {
  directAutoEnabled?: boolean;
  directAllowPublicWan?: boolean;
  directAdvertiseEndpointsToHub?: boolean;
  directLanBeaconEnabled?: boolean;
  directAdvertiseAddrs?: string[];
  directEffectiveListenAddr?: string;
  marketplace?: MarketplaceSettingsSummaryDto | null;
  networkProxy?: NetworkProxySettingsSummaryDto | null;
};

// ==============================
// 执行引擎（Harness）隔离与配置模型
// ==============================

/**
 * 外部执行引擎（Harness）配置隔离模式。
 *
 * - `'verdor_managed'`（默认）：屏蔽外部引擎宿主机全局 Skill 与 MCP，仅保留合法登录认证；
 * - `'passthrough'`：透传保留外部引擎原有宿主机全局配置。
 */
export type HarnessIsolationMode = 'verdor_managed' | 'passthrough';

/**
 * 解析服务端明确确认的外部执行引擎隔离模式；
 * 当后端省略该字段或返回 `UNSPECIFIED`（`0` / `''` / `'HARNESS_ISOLATION_MODE_UNSPECIFIED'`）时返回 `undefined`，
 * 用于区分「旧版 Daemon 忽略该字段」与「后端明确确认 `'verdor_managed' | 'passthrough'`」。
 */
export function parseConfirmedHarnessIsolationMode(
  mode?: string | number | null,
): HarnessIsolationMode | undefined {
  if (mode === 1) {
    return 'verdor_managed';
  }
  if (mode === 2) {
    return 'passthrough';
  }
  const normalized = String(mode ?? '')
    .trim()
    .toLowerCase();
  if (
    normalized === '1' ||
    normalized === 'verdor_managed' ||
    normalized === 'harness_isolation_mode_verdor_managed'
  ) {
    return 'verdor_managed';
  }
  if (
    normalized === '2' ||
    normalized === 'passthrough' ||
    normalized === 'harness_isolation_mode_passthrough'
  ) {
    return 'passthrough';
  }
  return undefined;
}

/**
 * 将字符串、数字或线协议枚举值归一化为前端标准 {@link HarnessIsolationMode}，空值默认回退 `'verdor_managed'`。
 */
export function normalizeHarnessIsolationMode(mode?: string | number | null): HarnessIsolationMode {
  return parseConfirmedHarnessIsolationMode(mode) ?? 'verdor_managed';
}

/**
 * 将服务端返回的线协议隔离模式归一化为 Proto 枚举字符串，并诚实保留 `HARNESS_ISOLATION_MODE_UNSPECIFIED`。
 *
 * @remarks
 * 绝不将缺失或 `UNSPECIFIED` 值伪造为 `HARNESS_ISOLATION_MODE_VERDOR_MANAGED`，
 * 以便调用方准确识别旧版 Daemon 忽略 `isolationMode` 字段的情形。
 */
export function normalizeProtoHarnessIsolationMode(
  mode?: string | number | null,
): ProtoHarnessIsolationMode__Output {
  const confirmed = parseConfirmedHarnessIsolationMode(mode);
  if (confirmed === 'passthrough') {
    return 'HARNESS_ISOLATION_MODE_PASSTHROUGH';
  }
  if (confirmed === 'verdor_managed') {
    return 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED';
  }
  return 'HARNESS_ISOLATION_MODE_UNSPECIFIED';
}

/**
 * 将前端 {@link HarnessIsolationMode}（或兼容字符串/数字）编码为 Proto 线协议枚举字符串。
 */
export function toProtoHarnessIsolationMode(
  mode?: HarnessIsolationMode | string | number | null,
): Exclude<ProtoHarnessIsolationMode__Output, 'HARNESS_ISOLATION_MODE_UNSPECIFIED'> {
  return normalizeHarnessIsolationMode(mode) === 'passthrough'
    ? 'HARNESS_ISOLATION_MODE_PASSTHROUGH'
    : 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED';
}

/**
 * 批量查询模型元信息的单条检索条件（`ConfigService.ResolveModelMetadata`）。
 */
export interface ModelMetadataQueryInput {
  /** 可选提供方或执行引擎标识（如 `'anthropic'`、`'bamboo'`、`'codex'`）。 */
  readonly providerId?: string;
  /** 模型标识（支持 `'provider/model'`、日期后缀或别名）。 */
  readonly modelId: string;
  /** 可选账号标识（多账号引擎按账号作用域解析，空串表示全账号通用）。 */
  readonly accountId?: string;
}

/**
 * 批量解析模型上下文窗、模态与推理能力元信息的请求载荷（`ConfigService.ResolveModelMetadata`）。
 */
export interface ResolveModelMetadataInput {
  /** 待匹配的模型查询列表。 */
  readonly queries: readonly ModelMetadataQueryInput[];
  /** 是否在缓存过期或缺失时触发后台刷新（同步仅读本地缓存以避免阻塞首屏）。 */
  readonly refreshCatalog?: boolean;
}

/** 检索本地标准模型目录的请求参数（`ConfigService.SearchModelCatalog`）。 */
export interface SearchModelCatalogInput {
  readonly query?: string;
  readonly hintProviderId?: string;
  readonly hintModelId?: string;
  readonly limit?: number;
}

/** 新增或更新模型上下文映射绑定的请求参数（`ConfigService.UpsertModelCatalogBinding`）。 */
export interface UpsertModelCatalogBindingInput {
  readonly bindingId?: string;
  readonly scopeProviderId?: string;
  readonly accountId?: string;
  readonly modelId: string;
  readonly displayName?: string;
  readonly catalogRef?: string;
  readonly contextWindow?: number | string;
}

/** 删除模型上下文映射绑定的请求参数（`ConfigService.DeleteModelCatalogBinding`）。 */
export interface DeleteModelCatalogBindingInput {
  readonly bindingId: string;
}

/**
 * 归一化单条 `ModelCatalogCandidate`（兼容 gRPC 与 Connect-Web Proto3 JSON）。
 */
export function normalizeModelCatalogCandidate(
  raw?: Partial<ModelCatalogCandidate__Output> | Record<string, unknown> | null,
): ModelCatalogCandidate__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    catalogRef: String(rec.catalogRef ?? rec.catalog_ref ?? ''),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    displayName: String(rec.displayName ?? rec.display_name ?? ''),
    contextWindow: String(rec.contextWindow ?? rec.context_window ?? '0'),
    maxTokens: String(rec.maxTokens ?? rec.max_tokens ?? '0'),
    reasoning: Boolean(rec.reasoning),
    attachment: Boolean(rec.attachment),
    input: Array.isArray(rec.input) ? rec.input.map((item) => String(item)) : [],
    canonicalId: String(rec.canonicalId ?? rec.canonical_id ?? ''),
    matchReason: String(rec.matchReason ?? rec.match_reason ?? ''),
  };
}

/**
 * 归一化单条 `ModelDefinition`，补齐 Proto3 JSON 省略的空数组、默认值与数值字符串字段。
 */
export function normalizeModelDefinition(
  raw?: Partial<ModelDefinition__Output> | Record<string, unknown> | null,
): ModelDefinition__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(rec.id ?? ''),
    name: String(rec.name ?? ''),
    reasoning: Boolean(rec.reasoning),
    input: Array.isArray(rec.input) ? rec.input.map((v) => String(v)) : [],
    contextWindow: String(rec.contextWindow ?? rec.context_window ?? '0'),
    maxTokens: String(rec.maxTokens ?? rec.max_tokens ?? '0'),
    cost: (rec.cost as ModelDefinition__Output['cost']) ?? null,
    api: String(rec.api ?? ''),
    baseUrl: String(rec.baseUrl ?? rec.base_url ?? ''),
    output: Array.isArray(rec.output) ? rec.output.map((v) => String(v)) : [],
    attachment: Boolean(rec.attachment),
    toolCall: Boolean(rec.toolCall ?? rec.tool_call),
    structuredOutput: Boolean(rec.structuredOutput ?? rec.structured_output),
    reasoningEfforts: Array.isArray(rec.reasoningEfforts ?? rec.reasoning_efforts)
      ? ((rec.reasoningEfforts ?? rec.reasoning_efforts) as unknown[]).map((v) => String(v))
      : [],
    inputLimit: String(rec.inputLimit ?? rec.input_limit ?? '0'),
    status: String(rec.status ?? ''),
    canonicalId: String(rec.canonicalId ?? rec.canonical_id ?? ''),
    catalogRef: String(rec.catalogRef ?? rec.catalog_ref ?? ''),
    matchSource: String(rec.matchSource ?? rec.match_source ?? ''),
    cachedContextWindow: String(rec.cachedContextWindow ?? rec.cached_context_window ?? '0'),
  };
}

/**
 * 归一化单条 `ModelCatalogBinding`（兼容 gRPC 与 Connect-Web Proto3 JSON）。
 */
export function normalizeModelCatalogBinding(
  raw?: Partial<ModelCatalogBinding__Output> | Record<string, unknown> | null,
): ModelCatalogBinding__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const previewRaw = rec.resolvedPreview ?? rec.resolved_preview;
  return {
    bindingId: String(rec.bindingId ?? rec.binding_id ?? ''),
    scopeProviderId: String(rec.scopeProviderId ?? rec.scope_provider_id ?? ''),
    accountId: String(rec.accountId ?? rec.account_id ?? ''),
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    displayName: String(rec.displayName ?? rec.display_name ?? ''),
    catalogRef: String(rec.catalogRef ?? rec.catalog_ref ?? ''),
    contextWindow: String(rec.contextWindow ?? rec.context_window ?? '0'),
    cachedContextWindow: String(rec.cachedContextWindow ?? rec.cached_context_window ?? '0'),
    cachedMaxTokens: String(rec.cachedMaxTokens ?? rec.cached_max_tokens ?? '0'),
    cachedDisplayName: String(rec.cachedDisplayName ?? rec.cached_display_name ?? ''),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    resolvedPreview: previewRaw && typeof previewRaw === 'object'
      ? normalizeModelDefinition(previewRaw as Record<string, unknown>)
      : null,
  };
}

/**
 * 归一化单条 `UnregisteredModelEntry`（兼容 gRPC 与 Connect-Web Proto3 JSON）。
 */
export function normalizeUnregisteredModelEntry(
  raw?: Partial<UnregisteredModelEntry__Output> | Record<string, unknown> | null,
): UnregisteredModelEntry__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawLabels = rec.sourceLabels ?? rec.source_labels;
  const rawRecs = rec.recommended;
  return {
    modelId: String(rec.modelId ?? rec.model_id ?? ''),
    scopeProviderId: String(rec.scopeProviderId ?? rec.scope_provider_id ?? ''),
    accountId: String(rec.accountId ?? rec.account_id ?? ''),
    sourceLabels: Array.isArray(rawLabels) ? rawLabels.map((v) => String(v)) : [],
    recommended: Array.isArray(rawRecs)
      ? rawRecs.map((c) => normalizeModelCatalogCandidate(c as Record<string, unknown>))
      : [],
    lastSeenUnixMs: String(rec.lastSeenUnixMs ?? rec.last_seen_unix_ms ?? '0'),
  };
}

/**
 * 归一化 `SearchModelCatalogResponse`（兼容 gRPC 与 Connect-Web Proto3 JSON）。
 */
export function normalizeSearchModelCatalogResponse(
  raw?: Partial<SearchModelCatalogResponse__Output> | Record<string, unknown> | null,
): SearchModelCatalogResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    recommended: Array.isArray(rec.recommended)
      ? rec.recommended.map((c) => normalizeModelCatalogCandidate(c as Record<string, unknown>))
      : [],
    items: Array.isArray(rec.items)
      ? rec.items.map((c) => normalizeModelCatalogCandidate(c as Record<string, unknown>))
      : [],
    totalCatalogModels: Number(rec.totalCatalogModels ?? rec.total_catalog_models ?? 0) || 0,
    catalogUpdatedUnixMs: String(rec.catalogUpdatedUnixMs ?? rec.catalog_updated_unix_ms ?? '0'),
    catalogReady: Boolean(rec.catalogReady ?? rec.catalog_ready),
  };
}

/**
 * 归一化 `ListModelRegistryOverviewResponse`（兼容 gRPC 与 Connect-Web Proto3 JSON）。
 */
export function normalizeListModelRegistryOverviewResponse(
  raw?: Partial<ListModelRegistryOverviewResponse__Output> | Record<string, unknown> | null,
): ListModelRegistryOverviewResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    unregistered: Array.isArray(rec.unregistered)
      ? rec.unregistered.map((u) => normalizeUnregisteredModelEntry(u as Record<string, unknown>))
      : [],
    registered: Array.isArray(rec.registered)
      ? rec.registered.map((b) => normalizeModelCatalogBinding(b as Record<string, unknown>))
      : [],
    totalCatalogModels: Number(rec.totalCatalogModels ?? rec.total_catalog_models ?? 0) || 0,
    catalogUpdatedUnixMs: String(rec.catalogUpdatedUnixMs ?? rec.catalog_updated_unix_ms ?? '0'),
    catalogReady: Boolean(rec.catalogReady ?? rec.catalog_ready),
  };
}

/**
 * 归一化 `ResolveModelMetadataResponse`，补齐 Proto3 JSON 省略的空结果数组与嵌套模型默认值。
 */
export function normalizeResolveModelMetadataResponse(
  raw?: Partial<ResolveModelMetadataResponse__Output> | Record<string, unknown> | null,
): ResolveModelMetadataResponse__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawResults = rec.results;
  return {
    results: Array.isArray(rawResults)
      ? rawResults.map((entry) => {
          const item = (entry ?? {}) as Record<string, unknown>;
          return {
            queryProviderId: String(item.queryProviderId ?? item.query_provider_id ?? ''),
            queryModelId: String(item.queryModelId ?? item.query_model_id ?? ''),
            matched: Boolean(item.matched),
            matchedProvider: String(item.matchedProvider ?? item.matched_provider ?? ''),
            model: item.model && typeof item.model === 'object'
              ? normalizeModelDefinition(item.model as Record<string, unknown>)
              : null,
            matchSource: String(item.matchSource ?? item.match_source ?? ''),
            catalogRef: String(item.catalogRef ?? item.catalog_ref ?? ''),
            candidates: Array.isArray(item.candidates)
              ? item.candidates.map((c) => normalizeModelCatalogCandidate(c as Record<string, unknown>))
              : [],
          };
        })
      : [],
    catalogUpdatedUnixMs: String(rec.catalogUpdatedUnixMs ?? rec.catalog_updated_unix_ms ?? '0'),
    catalogModelCount: Number(rec.catalogModelCount ?? rec.catalog_model_count ?? 0) || 0,
    catalogSource: String(rec.catalogSource ?? rec.catalog_source ?? ''),
  };
}

/**
 * 当远端守护进程或预加载尚未实现 `ResolveModelMetadata` 时返回的安全空响应。
 */
export function createUnimplementedResolveModelMetadataResponse(): ResolveModelMetadataResponse__Output {
  return {
    results: [],
    catalogUpdatedUnixMs: '0',
    catalogModelCount: 0,
    catalogSource: 'unimplemented',
  };
}

/**
 * 更新指定执行引擎（Harness）非敏感配置的请求载荷（`ConfigService.UpdateHarnessConfig`）。
 */
export interface UpdateHarnessConfigInput {
  /** 目标执行引擎类型枚举。 */
  readonly kind: HarnessKind;
  /** 可选：是否启用该执行引擎。 */
  readonly enabled?: boolean;
  /** 可选：外部驱动二进制路径覆盖项。 */
  readonly binaryPath?: string;
  /** 可选：该引擎的默认权限审批模式。 */
  readonly defaultPermissionMode?: string;
  /** 可选：是否向引擎注入 Verdor 托管 API 配置。 */
  readonly injectVerdorApi?: boolean;
  /** 可选：透传给执行引擎驱动的扩展键值选项。 */
  readonly options?: Record<string, string>;
  /** 可选：外部引擎配置隔离模式（`'verdor_managed'` 默认 | `'passthrough'` 透传）。 */
  readonly isolationMode?: HarnessIsolationMode;
  /** 可选：目标规范助手标识（如 `'gemini'`、`'kimi-code'`、`'custom:my-agent'`）。 */
  readonly providerId?: string;
}

/** 新增或更新自定义外部编码助手的请求载荷（`ConfigService.UpsertCustomAcpProvider`）。 */
export interface UpsertCustomAcpProviderInput {
  readonly slug: string;
  readonly displayName: string;
  readonly command: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly unsetEnvKeys?: readonly string[];
  readonly allowMultiplexing?: boolean;
  readonly enabled?: boolean;
}

/** 删除自定义外部编码助手的请求载荷（`ConfigService.DeleteCustomAcpProvider`）。 */
export interface DeleteCustomAcpProviderInput {
  readonly providerId: string;
}

/**
 * `settings.json` 中单个执行引擎的配置条目结构（与守护进程 `HarnessConfigEntry` 对齐）。
 */
export interface HarnessConfigEntry {
  /** 标识该执行引擎是否允许调度使用。 */
  enabled: boolean;
  /** 可选的外部驱动二进制绝对路径覆盖项。 */
  binaryPath?: string;
  /** 该引擎的默认权限审批模式。 */
  defaultPermissionMode?: string;
  /** 是否向引擎注入 Verdor 托管模型与 API 配置。 */
  injectVerdorApi?: boolean;
  /** 透传给具体执行引擎驱动的扩展键值对选项。 */
  options?: Record<string, string>;
  /** 外部引擎隔离模式（默认为 `'verdor_managed'`）。 */
  isolationMode?: HarnessIsolationMode;
}

// ==============================
// ConfigService Write-Only 配置读写与服务商模型发现契约
// ==============================

/**
 * 平台内置高阶 AI 能力配置输入（`ConfigService.UpdateSettings`）。
 */
export interface BambooCapabilitiesInput {
  /** 是否启用平台内置高阶能力。 */
  readonly enabled?: boolean;
  /** 专用轻量模型所属服务商 ID（留空则回退对话默认模型）。 */
  readonly providerId?: string;
  /** 专用轻量模型 ID。 */
  readonly modelId?: string;
  /** 思考深度挡位（`off` / `low` / `medium` / `high`）。 */
  readonly thinkingLevel?: string;
  /** 细粒度子能力开关映射（如 `auto_title` / `auto_tag` / `context_summary` / `commit_assist`）。 */
  readonly features?: Record<string, boolean>;
  /** 平台高阶能力 AI 输出语言覆盖（`'follow_ui' | 'zh-CN' | 'en-US'`）。 */
  readonly outputLocale?: string;
}

/** 测试平台高阶能力模型实时调用的请求载荷（`design/0067`）。 */
export interface TestCapabilityModelInput {
  readonly providerId?: string;
  readonly modelId?: string;
}

/** 局部更新仅发送显式指定的归档策略；0 表示关闭/暂不自动释放，不能按真值过滤。 */
export function archiveSettingsPatch(req: UpdateSettingsInput) {
  const {
    autoArchiveIdleDays,
    archivedWorktreeMaxCount,
    archivedWorktreeTtlDays,
    archiveSnapshotRetentionDays,
  } = req;
  return {
    ...(autoArchiveIdleDays !== undefined ? { autoArchiveIdleDays } : {}),
    ...(archivedWorktreeMaxCount !== undefined ? { archivedWorktreeMaxCount } : {}),
    ...(archivedWorktreeTtlDays !== undefined ? { archivedWorktreeTtlDays } : {}),
    ...(archiveSnapshotRetentionDays !== undefined ? { archiveSnapshotRetentionDays } : {}),
  };
}

/**
 * 更新守护进程全局设置的请求载荷（`ConfigService.UpdateSettings`）。
 */
export interface UpdateSettingsInput {
  /** 合并插队消息；省略时不修改。 */
  readonly mergeSteering?: boolean;
  /** 合并排队消息；省略时不修改。 */
  readonly mergeFollowUp?: boolean;
  readonly defaultProvider?: string;
  readonly defaultModel?: string;
  readonly defaultThinkingLevel?: string;
  /** 守护进程顶层默认界面/服务语言偏好（`'system' | 'zh-CN' | 'en-US'`）。 */
  readonly locale?: string;
  readonly directListenAddr?: string;
  readonly directEnabled?: boolean;
  /** 是否在满足 Hub/配对条件时自动按需开启安全直连监听（默认 `true`）。 */
  readonly directAutoEnabled?: boolean;
  /** 是否允许公网源 IP 接入直连端口（默认 `false`，公网源在 TLS 握手前丢弃）。 */
  readonly directAllowPublicWan?: boolean;
  /** 是否向已配对 VerdorHub 透传候选直连端点提示（默认 `true`）。 */
  readonly directAdvertiseEndpointsToHub?: boolean;
  /** 是否开启可选盲化局域网漂移信标（默认 `false`）。 */
  readonly directLanBeaconEnabled?: boolean;
  /** 自定义额外直连宣告地址列表（省略不改，空数组显式清空）。 */
  readonly directAdvertiseAddrs?: readonly string[];
  readonly hubEndpoint?: string;
  readonly socketPath?: string;
  readonly bambooCapabilities?: BambooCapabilitiesInput | null;
  readonly updateChannel?: string;
  /** 单会话回退检查点保留上限（0..50，不传时保留宿主机原值防 incidents/0008）。 */
  readonly autoArchiveIdleDays?: 0 | 7 | 14 | 30;
  readonly archivedWorktreeMaxCount?: number;
  readonly archivedWorktreeTtlDays?: number;
  /** 已归档受管工作树代码快照保留天数（`0` 表示暂不自动释放，`1..365` 为自动释放天数，默认 `30`）。 */
  readonly archiveSnapshotRetentionDays?: number;
  readonly maxRollbackCheckpoints?: number;
  /** 是否允许网页预览按精确域名复用内置浏览器 Cookie（默认 `false`）。 */
  readonly allowBrowserInternalCookies?: boolean;
  /** 是否允许智能体控制在线桌面端内置浏览器（默认 `true`）。 */
  readonly browserUseEnabled?: boolean;
  /** 开发者模式：是否开启高级浏览器调试能力（默认 `false`）。 */
  readonly enableFullCdpAccess?: boolean;
  /** 免域级审批的信任主机列表（省略不改；空数组清空）。 */
  readonly browserUseAllowedDomains?: readonly string[];
  /** 是否允许本机桌面端在软件首次授权后由智能体按需操作单一应用窗口（默认 `false`）。 */
  readonly computerUseEnabled?: boolean;
  /** 是否允许智能体在观察已授权应用窗口时附带单帧画面给当前模型（默认 `false`）。 */
  readonly computerUseImagesEnabled?: boolean;
  /** 已授权的本机桌面软件标识列表（省略不改；空数组清空）。 */
  readonly computerUseAllowedApps?: readonly string[];
  /** 应用市场设置与全局发现策略局部更新载荷（`design/0087`）。 */
  readonly marketplace?: MarketplaceSettingsPatchInput;
  /** 网络代理配置局部更新载荷（`design/0089`）。 */
  readonly networkProxy?: NetworkProxySettingsPatchInput;
}

/**
 * 单个模型定义写入载荷（`ConfigService.UpsertModelProvider`）。
 */
export interface ModelDefinitionInput {
  readonly id: string;
  readonly name?: string;
  readonly reasoning?: boolean;
  readonly input?: readonly string[];
  readonly contextWindow?: number | string;
  readonly maxTokens?: number | string;
  readonly cost?: {
    readonly input?: number;
    readonly output?: number;
    readonly cacheRead?: number;
    readonly cacheWrite?: number;
  } | null;
  readonly api?: string;
  readonly baseUrl?: string;
  readonly output?: readonly string[];
  readonly attachment?: boolean;
  readonly toolCall?: boolean;
  readonly structuredOutput?: boolean;
  readonly reasoningEfforts?: readonly string[];
  readonly inputLimit?: number | string;
  readonly status?: string;
  readonly canonicalId?: string;
  readonly catalogRef?: string;
  readonly matchSource?: string;
  readonly cachedContextWindow?: number | string;
}

/**
 * 新增或更新模型服务商的请求载荷（`ConfigService.UpsertModelProvider`）。
 */
export interface UpsertModelProviderInput {
  readonly providerId: string;
  readonly baseUrl?: string;
  readonly api?: string;
  readonly headers?: Record<string, string>;
  readonly models?: readonly ModelDefinitionInput[];
  readonly displayName?: string;
  readonly presetId?: string;
  readonly authOptional?: boolean;
  /** 可选内联 API 密钥，由 Daemon 在配置校验落盘成功后原子写入（BUG 0115）。 */
  readonly inlineApiKey?: { readonly apiKey: string };
}

/**
 * 删除模型服务商的请求载荷（`ConfigService.DeleteModelProvider`）。
 */
export interface DeleteModelProviderInput {
  readonly providerId: string;
  readonly deleteAuth?: boolean;
}

/**
 * Write-Only 设置服务商凭据的请求载荷（`ConfigService.SetProviderAuth`）。
 *
 * @remarks
 * 安全边界：本载荷包含明文 API Key 或环境变量表达式，仅经加密通道单向写入 VerdorDaemon，
 * 绝不持久化到本地存储、绝不记入日志、响应中永不回传明文。
 */
export interface SetProviderAuthInput {
  readonly providerId: string;
  readonly apiKey?: string;
  readonly oauth?: {
    readonly accessToken: string;
    readonly refreshToken?: string;
    readonly expiresUnixMs?: number | string;
    readonly extra?: Record<string, string>;
  };
}

/**
 * 删除指定服务商凭据的请求载荷（`ConfigService.DeleteProviderAuth`）。
 */
export interface DeleteProviderAuthInput {
  readonly providerId: string;
}

/**
 * 服务商协议感知连通测速请求载荷（支持已保存服务商或表单草稿临时试测）。
 */
export interface TestProviderConnectionInput {
  readonly providerId?: string;
  readonly modelId?: string;
  readonly baseUrl?: string;
  readonly api?: string;
  readonly headers?: Record<string, string>;
  readonly ephemeralApiKey?: string;
  readonly authOptional?: boolean;
}

/**
 * 在线拉取服务商可用模型列表的请求载荷（支持已保存服务商或草稿临时拉取）。
 */
export interface FetchProviderModelsInput {
  readonly providerId?: string;
  readonly baseUrl?: string;
  readonly api?: string;
  readonly headers?: Record<string, string>;
  readonly ephemeralApiKey?: string;
  readonly authOptional?: boolean;
}

/**
 * 归一化 `BambooCapabilitiesConfig`，防止 Connect-Web Proto3 JSON 省略空 `features` 或布尔默认值。
 */
export function normalizeBambooCapabilities(
  raw?: Partial<BambooCapabilitiesConfig__Output> | null,
): BambooCapabilitiesConfig__Output | null {
  if (!raw) return null;
  const features: Record<string, boolean> = {};
  if (raw.features && typeof raw.features === 'object') {
    for (const [k, v] of Object.entries(raw.features)) {
      features[k] = Boolean(v);
    }
  }
  const rawRecord = raw as Record<string, unknown>;
  return {
    enabled: Boolean(raw.enabled),
    providerId: raw.providerId ?? '',
    modelId: raw.modelId ?? '',
    thinkingLevel: raw.thinkingLevel ?? '',
    features,
    outputLocale: String(raw.outputLocale ?? rawRecord.output_locale ?? ''),
  };
}

/**
 * 归一化单条 `ModelProviderSummary`，补齐 Proto3 JSON 省略的数组与增量元字段。
 */
export function normalizeModelProviderSummary(
  raw?: Partial<ModelProviderSummary__Output> | null,
): ModelProviderSummary__Output {
  return {
    providerId: raw?.providerId ?? '',
    baseUrl: raw?.baseUrl ?? '',
    api: raw?.api ?? '',
    authConfigured: Boolean(raw?.authConfigured),
    authType: raw?.authType ?? '',
    authExpiresUnixMs: String(raw?.authExpiresUnixMs ?? '0'),
    models: Array.isArray(raw?.models) ? raw.models.map((m) => normalizeModelDefinition(m)) : [],
    displayName: raw?.displayName ?? '',
    presetId: raw?.presetId ?? '',
    authOptional: Boolean(raw?.authOptional),
    authHint: raw?.authHint ?? '',
    customHeaderKeys: Array.isArray(raw?.customHeaderKeys)
      ? raw.customHeaderKeys.map((k) => String(k))
      : [],
  };
}

/**
 * 归一化单条 `HarnessConfigSummary`，保留后端真实确认的 `isolationMode`（含 `UNSPECIFIED`）。
 */
export function normalizeHarnessConfigSummary(
  raw?: Partial<HarnessConfigSummary__Output> | null,
): HarnessConfigSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    kind: raw?.kind ?? 'HARNESS_KIND_UNSPECIFIED',
    enabled: Boolean(raw?.enabled),
    binaryPath: raw?.binaryPath ?? '',
    defaultPermissionMode: raw?.defaultPermissionMode ?? '',
    injectVerdorApi: Boolean(raw?.injectVerdorApi),
    options: raw?.options && typeof raw.options === 'object' ? { ...raw.options } : {},
    isolationMode: normalizeProtoHarnessIsolationMode(raw?.isolationMode),
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    defaultAccountId: String(rec.defaultAccountId ?? rec.default_account_id ?? ''),
    accountCount:
      typeof rec.accountCount === 'number'
        ? rec.accountCount
        : Number(rec.account_count ?? 0) || 0,
  };
}

/**
 * 归一化单条 `CustomAcpProviderSummary`（仅含脱敏 `envKeys`，绝不含明文值）。
 */
export function normalizeCustomAcpProviderSummary(
  raw?: Partial<CustomAcpProviderSummary> | Partial<CustomAcpProviderSummary__Output> | Record<string, unknown> | null,
): CustomAcpProviderSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawArgs = rec.args;
  const rawEnvKeys = rec.envKeys ?? rec.env_keys;
  return {
    providerId: String(rec.providerId ?? rec.provider_id ?? ''),
    slug: String(rec.slug ?? ''),
    displayName: String(rec.displayName ?? rec.display_name ?? ''),
    command: String(rec.command ?? ''),
    args: Array.isArray(rawArgs) ? rawArgs.map((a) => String(a)) : [],
    envKeys: Array.isArray(rawEnvKeys) ? rawEnvKeys.map((k) => String(k)) : [],
    allowMultiplexing: Boolean(rec.allowMultiplexing ?? rec.allow_multiplexing),
    enabled: Boolean(rec.enabled),
  };
}

/**
 * 归一化 `DeleteCustomAcpProviderResponse`。
 */
export function normalizeDeleteCustomAcpProviderResponse(
  raw?: Partial<DeleteCustomAcpProviderResponse__Output> | null,
): DeleteCustomAcpProviderResponse__Output {
  return {
    deleted: Boolean(raw?.deleted),
  };
}

/**
 * 归一化 `GetConfigSummaryResponse`，完整保留增量字段并防止 Connect-Web 省略空数组或映射。
 */
export function normalizeConfigSummaryResponse(
  raw?: Partial<GetConfigSummaryResponse__Output> | Partial<ProtoGetConfigSummaryResponse__Output> | null,
): GetConfigSummaryResponse__Output {
  const rawRecord = raw as Record<string, unknown> | undefined;
  const rawCustomProviders = raw?.customAcpProviders ?? rawRecord?.custom_acp_providers;
  return {
    defaultProvider: raw?.defaultProvider ?? '',
    defaultModel: raw?.defaultModel ?? '',
    defaultThinkingLevel: raw?.defaultThinkingLevel ?? '',
    locale: String(raw?.locale ?? rawRecord?.locale ?? ''),
    directListenAddr: raw?.directListenAddr ?? '',
    directEnabled: Boolean(raw?.directEnabled),
    directCertSha256: raw?.directCertSha256 ?? '',
    directAuthConfigured: Boolean(raw?.directAuthConfigured),
    directAutoEnabled: Boolean(
      raw?.directAutoEnabled ?? rawRecord?.direct_auto_enabled ?? true,
    ),
    directAllowPublicWan: Boolean(
      raw?.directAllowPublicWan ?? rawRecord?.direct_allow_public_wan ?? false,
    ),
    directAdvertiseEndpointsToHub: Boolean(
      raw?.directAdvertiseEndpointsToHub ?? rawRecord?.direct_advertise_endpoints_to_hub ?? true,
    ),
    directLanBeaconEnabled: Boolean(
      raw?.directLanBeaconEnabled ?? rawRecord?.direct_lan_beacon_enabled ?? false,
    ),
    directAdvertiseAddrs: (() => {
      const addrs = raw?.directAdvertiseAddrs ?? rawRecord?.direct_advertise_addrs;
      return Array.isArray(addrs) ? addrs.map((item) => String(item)) : [];
    })(),
    directEffectiveListenAddr: String(
      raw?.directEffectiveListenAddr ?? rawRecord?.direct_effective_listen_addr ?? '',
    ),
    hubEndpoint: raw?.hubEndpoint ?? '',
    hubAuthConfigured: Boolean(raw?.hubAuthConfigured),
    socketPath: raw?.socketPath ?? '',
    providers: Array.isArray(raw?.providers)
      ? raw.providers.map((p) => normalizeModelProviderSummary(p))
      : [],
    harnesses: Array.isArray(raw?.harnesses)
      ? raw.harnesses.map((h) => normalizeHarnessConfigSummary(h))
      : [],
    globalInstruction: raw?.globalInstruction ?? null,
    bambooAssistanceSupported: raw?.bambooAssistanceSupported === true,
    bambooCapabilities: normalizeBambooCapabilities(raw?.bambooCapabilities),
    updateChannel: raw?.updateChannel ?? '',
    allowRemoteUpdate: Boolean(raw?.allowRemoteUpdate),
    archiveSupported: (raw?.archiveSupported ?? rawRecord?.archive_supported) === true,
    archivePreviewSupported:
      (raw?.archivePreviewSupported ?? rawRecord?.archive_preview_supported) === true,
    archiveSnapshotRetentionDays: (() => {
      const previewSupported =
        (raw?.archivePreviewSupported ?? rawRecord?.archive_preview_supported) === true;
      const rawRetention =
        raw?.archiveSnapshotRetentionDays ?? rawRecord?.archive_snapshot_retention_days;
      if (rawRetention !== undefined && rawRetention !== null && rawRetention !== '') {
        return Number(rawRetention) || 0;
      }
      // 新版 Daemon 若经 Connect-Web Proto3 JSON 返回，uint32 零值（暂不自动释放）会被省略，此时应归一化为 0；旧版未知该字段时回退默认 30。
      return previewSupported ? 0 : 30;
    })(),
    autoArchiveIdleDays: Number(raw?.autoArchiveIdleDays ?? rawRecord?.auto_archive_idle_days ?? 0),
    archivedWorktreeMaxCount: Number(raw?.archivedWorktreeMaxCount ?? rawRecord?.archived_worktree_max_count ?? 0),
    archivedWorktreeTtlDays: Number(raw?.archivedWorktreeTtlDays ?? rawRecord?.archived_worktree_ttl_days ?? 0),
    maxRollbackCheckpoints:
      typeof raw?.maxRollbackCheckpoints === 'number'
        ? raw.maxRollbackCheckpoints
        : Number(rawRecord?.max_rollback_checkpoints ?? 20) || 0,
    mergeSteering: Boolean(raw?.mergeSteering ?? rawRecord?.merge_steering),
    mergeFollowUp: Boolean(raw?.mergeFollowUp ?? rawRecord?.merge_follow_up),
    allowBrowserInternalCookies: Boolean(
      raw?.allowBrowserInternalCookies ?? rawRecord?.allow_browser_internal_cookies,
    ),
    ...(raw?.browserUseEnabled !== undefined || rawRecord?.browser_use_enabled !== undefined
      ? {
          browserUseEnabled: Boolean(
            raw?.browserUseEnabled ?? rawRecord?.browser_use_enabled,
          ),
        }
      : {}),
    ...(raw?.enableFullCdpAccess !== undefined || rawRecord?.enable_full_cdp_access !== undefined
      ? {
          enableFullCdpAccess: Boolean(
            raw?.enableFullCdpAccess ?? rawRecord?.enable_full_cdp_access,
          ),
        }
      : {}),
    browserUseAllowedDomains: (() => {
      const domainObj =
        (raw?.browserUseAllowedDomains as { hosts?: unknown } | null | undefined) ??
        (rawRecord?.browser_use_allowed_domains as { hosts?: unknown } | null | undefined);
      if (domainObj === null || domainObj === undefined || typeof domainObj !== 'object') {
        return null;
      }
      return {
        hosts: Array.isArray(domainObj.hosts) ? domainObj.hosts.map((h) => String(h)) : [],
      };
    })(),
    computerUseEnabled: Boolean(
      raw?.computerUseEnabled ?? rawRecord?.computer_use_enabled ?? false,
    ),
    computerUseImagesEnabled: Boolean(
      raw?.computerUseImagesEnabled ?? rawRecord?.computer_use_images_enabled ?? false,
    ),
    computerUseAllowedApps: (() => {
      const appsObj =
        (raw?.computerUseAllowedApps as { appIds?: unknown; app_ids?: unknown } | null | undefined) ??
        (rawRecord?.computer_use_allowed_apps as { appIds?: unknown; app_ids?: unknown } | null | undefined);
      if (appsObj === null || appsObj === undefined || typeof appsObj !== 'object') {
        return null;
      }
      const rawIds = appsObj.appIds ?? appsObj.app_ids;
      return {
        appIds: Array.isArray(rawIds) ? rawIds.map((id) => String(id)) : [],
      };
    })(),
    customAcpProviders: Array.isArray(rawCustomProviders)
      ? rawCustomProviders.map((item) =>
          normalizeCustomAcpProviderSummary(item as Record<string, unknown>),
        )
      : [],
    supportedPlatformCapabilities: (() => {
      const rawSupported =
        raw?.supportedPlatformCapabilities ?? rawRecord?.supported_platform_capabilities;
      return Array.isArray(rawSupported) ? rawSupported.map((item) => String(item)) : [];
    })(),
    ...(raw?.automationEnabled !== undefined || rawRecord?.automation_enabled !== undefined
      ? { automationEnabled: Boolean(raw?.automationEnabled ?? rawRecord?.automation_enabled) }
      : {}),
    ...(raw?.automationWebhookEnabled !== undefined || rawRecord?.automation_webhook_enabled !== undefined
      ? {
          automationWebhookEnabled: Boolean(
            raw?.automationWebhookEnabled ?? rawRecord?.automation_webhook_enabled,
          ),
        }
      : {}),
    ...(raw?.automationWebhookListenAddr !== undefined || rawRecord?.automation_webhook_listen_addr !== undefined
      ? {
          automationWebhookListenAddr: String(
            raw?.automationWebhookListenAddr ?? rawRecord?.automation_webhook_listen_addr ?? '',
          ),
        }
      : {}),
    ...(raw?.automationMaxConcurrentRuns !== undefined || rawRecord?.automation_max_concurrent_runs !== undefined
      ? {
          automationMaxConcurrentRuns: Number(
            raw?.automationMaxConcurrentRuns ?? rawRecord?.automation_max_concurrent_runs ?? 2,
          ),
        }
      : {}),
    marketplace: normalizeMarketplaceSettingsSummary(raw?.marketplace ?? rawRecord?.marketplace),
  };
}

/** 归一化 `MarketplaceSettingsSummary`（旧版 Daemon 未返回该子消息时返回 `null` 以便前端识别能力降级）。 */
export function normalizeMarketplaceSettingsSummary(
  raw: unknown,
): MarketplaceSettingsSummaryDto | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const asBool = (primary: unknown, fallback: unknown, def: boolean): boolean => {
    if (primary !== undefined && primary !== null) return Boolean(primary);
    if (fallback !== undefined && fallback !== null) return Boolean(fallback);
    return def;
  };
  const parseEco = (
    obj: unknown,
    defaultMcp: boolean,
  ): EcosystemDiscoveryFlagsDto => {
    const e = (obj && typeof obj === 'object' ? obj : {}) as Record<string, unknown>;
    return {
      enabled: asBool(e.enabled, undefined, true),
      skills: asBool(e.skills, undefined, true),
      plugins: asBool(e.plugins, undefined, true),
      mcp: asBool(e.mcp, undefined, defaultMcp),
    };
  };
  const rawProviders = (r.localMarketProviders ?? r.local_market_providers) as
    | Record<string, unknown>
    | undefined;
  const rawMode = String(r.discoveryTrustMode ?? r.discovery_trust_mode ?? '').trim();
  const discoveryTrustMode: MarketplaceDiscoveryTrustMode =
    rawMode === 'manual_all' ? 'manual_all' : 'safe_auto';
  const rawDirs = r.customDiscoveryDirs ?? r.custom_discovery_dirs;
  return {
    pluginsEnabled: asBool(r.pluginsEnabled, r.plugins_enabled, true),
    autoUseGlobal: asBool(r.autoUseGlobal, r.auto_use_global, true),
    discoveryTrustMode,
    autoDiscoverWorkspace: asBool(r.autoDiscoverWorkspace, r.auto_discover_workspace, true),
    builtinMarketEnabled: asBool(r.builtinMarketEnabled, r.builtin_market_enabled, true),
    autoLocalMarkets: asBool(r.autoLocalMarkets, r.auto_local_markets, true),
    localMarketProviders: {
      claudeCode: asBool(rawProviders?.claudeCode, rawProviders?.claude_code, true),
      codex: asBool(rawProviders?.codex, undefined, true),
    },
    autoCheckUpdates: asBool(r.autoCheckUpdates, r.auto_check_updates, true),
    agentsEcosystem: parseEco(r.agentsEcosystem ?? r.agents_ecosystem, false),
    claudeEcosystem: parseEco(r.claudeEcosystem ?? r.claude_ecosystem, true),
    codexEcosystem: parseEco(r.codexEcosystem ?? r.codex_ecosystem, true),
    customDiscoveryDirs: Array.isArray(rawDirs)
      ? rawDirs.map((d) => String(d ?? '')).filter(Boolean)
      : [],
    liveMetrics: normalizeMarketplaceLiveMetrics(r.liveMetrics ?? r.live_metrics),
  };
}

/**
 * 归一化 `SetProviderAuthResponse`（仅含脱敏 `authHint`，绝不含明文）。
 */
export function normalizeSetProviderAuthResponse(
  raw?: Partial<SetProviderAuthResponse__Output> | null,
): SetProviderAuthResponse__Output {
  return {
    providerId: raw?.providerId ?? '',
    authConfigured: Boolean(raw?.authConfigured),
    authType: raw?.authType ?? '',
    authExpiresUnixMs: String(raw?.authExpiresUnixMs ?? '0'),
    authHint: raw?.authHint ?? '',
  };
}

/**
 * 归一化 `DeleteProviderAuthResponse`。
 */
export function normalizeDeleteProviderAuthResponse(
  raw?: Partial<DeleteProviderAuthResponse__Output> | null,
): DeleteProviderAuthResponse__Output {
  return {
    deleted: Boolean(raw?.deleted),
  };
}

/**
 * 归一化 `DeleteModelProviderResponse`。
 */
export function normalizeDeleteModelProviderResponse(
  raw?: Partial<DeleteModelProviderResponse__Output> | null,
): DeleteModelProviderResponse__Output {
  return {
    deleted: Boolean(raw?.deleted),
    authDeleted: Boolean(raw?.authDeleted),
    clearedDefaultChatModel: Boolean(raw?.clearedDefaultChatModel),
    clearedCapabilityModel: Boolean(raw?.clearedCapabilityModel),
  };
}

/**
 * 归一化 `TestProviderConnectionResponse`。
 */
export function normalizeTestProviderConnectionResponse(
  raw?: Partial<TestProviderConnectionResponse__Output> | null,
): TestProviderConnectionResponse__Output {
  return {
    ok: Boolean(raw?.ok),
    latencyMs: String(raw?.latencyMs ?? '0'),
    message: raw?.message ?? '',
  };
}

/**
 * 归一化 `FetchProviderModelsResponse`，确保 `models` 始终为归一化数组。
 */
export function normalizeFetchProviderModelsResponse(
  raw?: Partial<FetchProviderModelsResponse__Output> | null,
): FetchProviderModelsResponse__Output {
  return {
    ok: Boolean(raw?.ok),
    supportsModelListing: Boolean(raw?.supportsModelListing),
    message: raw?.message ?? '',
    models: Array.isArray(raw?.models) ? raw.models.map((m) => normalizeModelDefinition(m)) : [],
  };
}

/**
 * 归一化单条 `ProviderPreset`。
 */
export function normalizeProviderPreset(
  raw?: Partial<ProviderPreset__Output> | null,
): ProviderPreset__Output {
  return {
    presetId: raw?.presetId ?? '',
    displayName: raw?.displayName ?? '',
    defaultApi: raw?.defaultApi ?? '',
    supportedApis: Array.isArray(raw?.supportedApis)
      ? raw.supportedApis.map((api) => String(api))
      : [],
    defaultBaseUrl: raw?.defaultBaseUrl ?? '',
    suggestedEnvVar: raw?.suggestedEnvVar ?? '',
    authOptional: Boolean(raw?.authOptional),
    supportsModelListing: Boolean(raw?.supportsModelListing),
  };
}

/**
 * 归一化 `ProviderPreset[]` 列表。
 */
export function normalizeProviderPresetList(
  raw?: ReadonlyArray<Partial<ProviderPreset__Output>> | null,
): ProviderPreset__Output[] {
  return Array.isArray(raw) ? raw.map((item) => normalizeProviderPreset(item)) : [];
}

/**
 * 内置兜底预置服务商模板清单（当旧版设备服务未实现 `ListProviderPresets` 时无缝降级使用）。
 */
export const DEFAULT_PROVIDER_PRESETS: readonly ProviderPreset__Output[] = Object.freeze([
  {
    presetId: 'openai',
    displayName: 'OpenAI',
    defaultApi: 'openai-responses',
    supportedApis: ['openai-responses', 'openai-completions'],
    defaultBaseUrl: 'https://api.openai.com/v1',
    suggestedEnvVar: 'OPENAI_API_KEY',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'anthropic',
    displayName: 'Anthropic',
    defaultApi: 'anthropic-messages',
    supportedApis: ['anthropic-messages'],
    defaultBaseUrl: 'https://api.anthropic.com',
    suggestedEnvVar: 'ANTHROPIC_API_KEY',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'google',
    displayName: 'Google Gemini',
    defaultApi: 'google-generative-ai',
    supportedApis: ['google-generative-ai'],
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    suggestedEnvVar: 'GEMINI_API_KEY',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'deepseek',
    displayName: 'DeepSeek',
    defaultApi: 'openai-completions',
    supportedApis: ['openai-completions'],
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    suggestedEnvVar: 'DEEPSEEK_API_KEY',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'openrouter',
    displayName: 'OpenRouter',
    defaultApi: 'openai-completions',
    supportedApis: ['openai-completions'],
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    suggestedEnvVar: 'OPENROUTER_API_KEY',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'siliconflow',
    displayName: 'SiliconFlow（硅基流动）',
    defaultApi: 'openai-completions',
    supportedApis: ['openai-completions'],
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    suggestedEnvVar: 'SILICONFLOW_API_KEY',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'ollama',
    displayName: 'Ollama（本机）',
    defaultApi: 'openai-completions',
    supportedApis: ['openai-completions'],
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    suggestedEnvVar: '',
    authOptional: true,
    supportsModelListing: true,
  },
  {
    presetId: 'custom_openai',
    displayName: '自定义兼容接口（OpenAI 协议）',
    defaultApi: 'openai-completions',
    supportedApis: ['openai-completions', 'openai-responses'],
    defaultBaseUrl: '',
    suggestedEnvVar: '',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'custom_anthropic',
    displayName: '自定义兼容接口（Anthropic 协议）',
    defaultApi: 'anthropic-messages',
    supportedApis: ['anthropic-messages'],
    defaultBaseUrl: '',
    suggestedEnvVar: '',
    authOptional: false,
    supportsModelListing: true,
  },
  {
    presetId: 'custom_google',
    displayName: '自定义兼容接口（Gemini 协议）',
    defaultApi: 'google-generative-ai',
    supportedApis: ['google-generative-ai'],
    defaultBaseUrl: '',
    suggestedEnvVar: '',
    authOptional: false,
    supportsModelListing: true,
  },
]);

// ==============================
// 桌面本地 UI 偏好与远程节点档案
// ==============================

/**
 * 工作台右侧多标签扩展面板（Right Side）支持的内置模块标识。
 */
export type RightSideModuleId = 'git' | 'files' | 'artifacts' | 'board' | 'terminal' | 'browser';

/**
 * 右侧文件预览面板支持的视图展示模式（富内容、源码、Git 差异、渲染预览）。
 */
export type RightSideFsViewMode = 'content' | 'source' | 'diff' | 'render';

/**
 * 持久化保存的右侧单个分栏标签页与文件视图状态。
 */
export interface PersistedRightPaneState {
  /** 当前分栏内已打开的模块标签列表（持久化时会去重并校验白名单）。 */
  openTabs: RightSideModuleId[];
  /** 当前处于激活状态的标签标识；无激活标签时为 `null`。 */
  activeTab: RightSideModuleId | null;
  /** 文件面板当前的展示模式（持久化仅保留白名单有效值）。 */
  fsViewMode?: RightSideFsViewMode;
}

/**
 * 保存在 `~/.verdor/desktop/profiles.json`（纯 Web 模式下为 `localStorage`）的远程节点地址档案。
 *
 * @remarks
 * 依据 `design/0002` 约定，本结构仅存放网络地址、SSH 参数与叶证书指纹等非敏感连接元数据，
 * 绝不保存模型配置、API Key、OAuth Token 或 `direct_tcp` 的 Bearer Token（仅会话期内存持有）。
 * 主进程保存时会自动将 `certSha256` 规范化为去掉冒号的小写十六进制字符串。
 */
export interface RemoteNodeProfile {
  /** 档案唯一标识（新建时若为空由主进程生成 UUID）。 */
  id: string;
  /** 面向用户展示的远程节点备注名称。 */
  name: string;
  /** 该档案使用的远程传输协议类型。 */
  transport: RemoteTransportKind;
  /** `direct_tcp` 模式下的远程 `host:port` 地址。 */
  address?: string;
  /** `direct_tcp` 模式下钉扎的服务端叶证书 SHA-256 指纹。 */
  certSha256?: string;
  /** `direct_tcp` 模式下可选覆盖的 TLS SNI 主机名。 */
  serverName?: string;
  /** `ssh_tunnel` 模式下的 SSH 目标（`user@host` 或别名）。 */
  sshTarget?: string;
  /** `ssh_tunnel` 模式下远端守护进程 Unix Socket 绝对路径。 */
  remoteSocketPath?: string;
  /** `ssh_tunnel` 模式下可选 SSH 端口号（仅正整数有效）。 */
  sshPort?: number;
  /** `ssh_tunnel` 模式下可选 SSH 私钥文件路径（`-i`）。 */
  identityFile?: string;
  /** 首次握手完成后回写的权威 `daemon_id`（用于与多设备注册表原子归并晋升）。 */
  lastKnownDaemonId?: string;
  /** 档案最近一次保存或更新的 Unix 毫秒时间戳。 */
  updatedUnixMs: number;
}

/**
 * 本机守护进程运行时启动方式偏好。
 *
 * - `'ephemeral'`（默认，「直接启动」）：无运行中的本机常驻 Daemon 时启动隔离临时运行时（`--ephemeral`），关闭即回收；
 * - `'persistent'`（「后台运行」）：使用本机常驻 Daemon（未运行时在后台分离拉起，关闭桌面端后继续运行）。
 */
export type LocalRuntimeLaunchMode = 'ephemeral' | 'persistent';

/** 每轮回复的过程步骤展示方式，不影响正文。 */
export type TimelineDisplayMode = 'all' | 'recent' | 'collapsed';

/** 时间线 `'recent'` 展示模式允许保留的最近步骤最小条数（`design/0052`）。 */
export const TIMELINE_RECENT_COUNT_MIN = 5;
/** 时间线 `'recent'` 展示模式允许保留的最近步骤最大条数（`design/0052`）。 */
export const TIMELINE_RECENT_COUNT_MAX = 50;
/** 时间线步骤展示模式与最近条数的默认持久化偏好（`design/0052`）。 */
export const DEFAULT_TIMELINE_PREFERENCES = {
  timelineDisplayMode: 'all',
  timelineRecentCount: 10,
} as const;

/** 类型守卫：判断未知输入是否为合法的 {@link TimelineDisplayMode}。 */
export function isTimelineDisplayMode(value: unknown): value is TimelineDisplayMode {
  return value === 'all' || value === 'recent' || value === 'collapsed';
}

/** 类型守卫：判断未知输入是否为处于 `[TIMELINE_RECENT_COUNT_MIN, TIMELINE_RECENT_COUNT_MAX]` 的合法整数。 */
export function isTimelineRecentCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= TIMELINE_RECENT_COUNT_MIN && value <= TIMELINE_RECENT_COUNT_MAX;
}

/** 读取时逐字段回退默认值；合并补丁时传入已清洗的当前值，忽略非法更新。 */
export function resolveTimelinePreferences(
  input: Partial<DesktopPreferences>,
  current: Partial<DesktopPreferences> = DEFAULT_TIMELINE_PREFERENCES,
) {
  return {
    timelineDisplayMode: isTimelineDisplayMode(input.timelineDisplayMode)
      ? input.timelineDisplayMode
      : current.timelineDisplayMode ?? DEFAULT_TIMELINE_PREFERENCES.timelineDisplayMode,
    timelineRecentCount: isTimelineRecentCount(input.timelineRecentCount)
      ? input.timelineRecentCount
      : current.timelineRecentCount ?? DEFAULT_TIMELINE_PREFERENCES.timelineRecentCount,
  };
}

/**
 * 对话运行中提交新消息时的默认发送策略（BUG 0045，由设置直接控制）。
 *
 * - `'steer'`（默认，「插入发送」）：在助手当前轮次执行期间即时插队纠偏（引擎不支持时自动回退排队）；
 * - `'follow_up'`（「排队发送」）：将消息排入待发队列，待当前轮次结束后自动发出。
 */
export type RunningSendModePreference = 'steer' | 'follow_up';

/**
 * Markdown 阅读字号尺度（`design/0023`）：`'sm'`（紧凑 14px）/ `'md'`（标准 15px）/ `'lg'`（舒展 16px）。
 */
export type MarkdownReadingScale = 'sm' | 'md' | 'lg';

/**
 * 渲染帧率与动效品质档位（BUG 0105）：
 * - `'native'`（默认，「原生高刷」）：跟随显示器原生刷新率推进流式正文并保留完整流式显现与环境动态光影；
 * - `'balanced'`（「均衡节能」）：将流式文本提交节流在约 60Hz 并收拢流式过渡与环境航点漫游以降低功耗。
 */
export type RenderFrameRateMode = 'native' | 'balanced';

/**
 * 工作台全局背景光影模式：
 * - `'dynamic'`（默认，「动态光影」）：启用全视口双色氛围光晕及其常驻轻澜、对话四态流转与输入舱呼吸微光（仍受动效档位、渲染流畅度与窗口可见性约束）；
 * - `'static'`（「静态柔光」）：保留昼夜双色柔和底光静态停驻，停止全部背景飘动、流式涌浪与输入舱呼吸动画；
 * - `'off'`（「完全关闭」）：彻底隐藏工作台与启卷页背景双色光晕及输入舱呼吸光，呈现纯色底面。
 */
export type AmbientBackgroundMode = 'dynamic' | 'static' | 'off';

/** 判断输入值是否为合法的 {@link AmbientBackgroundMode} 枚举值。 */
export function isAmbientBackgroundMode(value: unknown): value is AmbientBackgroundMode {
  return value === 'dynamic' || value === 'static' || value === 'off';
}

/**
 * 界面配色方案（与浅色 / 深色 / 跟随系统的 `theme` 正交）：
 * - `'qinqi'`（默认，「琴漆朱批」）：浅色为「素笺」，深色为「漆夜」；
 * - `'moon'`（「月下竹影」）：浅色为「月白」，深色为「夜黛」。
 *
 * @remarks
 * 历史遗留或未知取值一律回落 {@link DEFAULT_COLOR_PALETTE}。
 */
export type ColorPalette = 'qinqi' | 'moon';

/** 默认界面配色方案：「琴漆朱批」。 */
export const DEFAULT_COLOR_PALETTE: ColorPalette = 'qinqi';

/** 判断输入值是否为合法的 {@link ColorPalette} 枚举值。 */
export function isColorPalette(value: unknown): value is ColorPalette {
  return value === 'qinqi' || value === 'moon';
}

/**
 * 单个字体槽位的持久化选择值（`design/0024`）：
 * - `'default'`：使用该域默认字体栈（代码域默认优先内置 `JetBrains Mono` 拉丁子集 + 系统 CJK）；
 * - `'inherit-ui'`：仅 `prose` 槽位有效，表示跟随「软件界面字体」；
 * - `'preset:<id>'`：使用内置跨平台精选字体预设；
 * - `'system:<family>'`：指定宿主机已安装字体族名（经严格白名单清洗）。
 */
export type FontPreferenceValue =
  | 'default'
  | 'inherit-ui'
  | `preset:${string}`
  | `system:${string}`;

/** 代码区域三档字号尺度（`design/0024`）：`'sm'`（11px）/ `'md'`（12px，默认）/ `'lg'`（13px）。 */
export type CodeFontScale = 'sm' | 'md' | 'lg';

/**
 * 三域字体与代码排版偏好配置（`design/0024`，非敏感客户端本地 UI 偏好）。
 */
export interface DesktopFontPreferences {
  /** 软件界面字体（默认 `'default'`；不支持 `'inherit-ui'`）。 */
  ui?: Exclude<FontPreferenceValue, 'inherit-ui'>;
  /** 对话输出内容与输入编辑区字体（默认 `'inherit-ui'`，跟随软件界面字体）。 */
  prose?: FontPreferenceValue;
  /** 代码字体，含 Right Side Git / 文件系统 / 终端 / Diff（默认 `'default'`）。 */
  code?: Exclude<FontPreferenceValue, 'inherit-ui'>;
  /** 软件界面像素字号（`11`–`16`，默认 `13`）。 */
  uiFontSizePx?: number;
  /** 阅读正文像素字号（`12`–`20`，默认 `15`）。 */
  proseFontSizePx?: number;
  /** 代码区域像素字号（`10`–`18`，默认 `12`）。 */
  codeFontSizePx?: number;
  /** 代码字号兼容三档尺度（默认 `'md'`，12px）。 */
  codeScale?: CodeFontScale;
  /** 是否启用代码连字（默认 `true`）。 */
  codeLigatures?: boolean;
}

/** 文件预览打开时右侧「工作区项目」文件树面板默认宽度（像素，见 `VerdorDesktop#25`）。 */
export const FILES_TREE_WIDTH_DEFAULT = 280;

/** 文件预览打开时右侧「工作区项目」文件树面板允许收缩的最小宽度（像素）。 */
export const FILES_TREE_WIDTH_MIN = 220;

/** 文件预览打开时右侧「工作区项目」文件树面板持久化与宽屏最大上限宽度（像素）。 */
export const FILES_TREE_WIDTH_MAX = 560;

/**
 * 保存在 `~/.verdor/desktop/preferences.json`（纯 Web 模式下为 `localStorage`）的非敏感桌面 UI 偏好设置。
 *
 * @remarks
 * 主进程 `DesktopStore` 会保留既有稳定 `clientId` 并在写入前按白名单清洗与钳位所有尺寸参数。
 */
export interface DesktopPreferences {
  /** 上次使用的守护进程连接模式；首次启动尚未连接时为 `null`。 */
  lastMode: ConnectionMode | null;
  /** 是否已完成首次启动欢迎引导并保存初始接入偏好（为 `true` 时后续打开直接自动连接进入工作台）。 */
  onboardingCompleted?: boolean;
  /** 本机运行时默认启动方式：`'ephemeral'`（直接启动，默认）或 `'persistent'`（后台运行）。 */
  localLaunchMode?: LocalRuntimeLaunchMode;
  /** 上次打开的工作区根目录绝对路径。 */
  lastWorkspaceRoot: string;
  /** 左侧边栏宽度（像素），写入时要求 `>= 200`。 */
  sidebarWidth: number;
  /** 底部终端面板高度（像素），写入时要求 `>= 140`。 */
  terminalHeight: number;
  /** 底部终端抽屉是否展开。 */
  terminalOpen: boolean;
  /** 桌面客户端持久化生成的稳定唯一标识（用于断流恢复、视口锁与命令归因）。 */
  clientId: string;
  /** 界面外观主题模式。 */
  theme?: 'dark' | 'light' | 'system';
  /** 界面显示语言偏好（`'system'` 跟随系统 / `'zh-CN'` / `'en-US'`）。 */
  uiLanguage?: UiLanguagePreference;
  /** 界面动效减弱与开关策略。 */
  motionMode?: 'system' | 'full' | 'reduced' | 'off';
  /**
   * 旧版 v1 检查器面板宽度（像素，范围 `240`–`800`）。
   * @deprecated 已迁移至 {@link DesktopPreferences.rightBaseWidth}（不小于 `340` 像素），新代码请勿继续写入。
   */
  inspectorWidth?: number;
  /**
   * 旧版 v1 检查器展开开关。
   * @deprecated 已迁移至 {@link DesktopPreferences.rightOpen}，新代码请勿继续依赖。
   */
  inspectorOpen?: boolean;
  /** 左侧边栏是否处于展开状态。 */
  sidebarOpen?: boolean;
  /** v2 工作台右侧扩展面板（Right Side）展开状态开关。 */
  rightOpen?: boolean;
  /** v2 工作台右侧面板基准宽度（像素），主进程会钳位至 `>= 340`（上限 `960`）。 */
  rightBaseWidth?: number;
  /** v2 工作台右侧面板是否启用上下分栏（1 分 2 模式）。 */
  rightSplit?: boolean;
  /** v2 右侧上下分栏顶部占比，主进程钳位至 `[0.28, 0.72]` 区间。 */
  splitRatio?: number;
  /** v2 右侧上下两个分栏（索引 `0` 为主/上方，索引 `1` 为下方）的标签持久化状态。 */
  rightPanes?: [PersistedRightPaneState, PersistedRightPaneState];
  /** v2 侧栏置顶会话 ID 列表（严格禁止置顶工作区目录/项目）。 */
  pinnedSessionIds?: string[];
  /** v2 本地会话标题别名映射（当远端守护进程未实现标题修改 RPC 时的本地兜底，单值截断至 160 字符）。 */
  localSessionAliases?: Record<string, string>;
  /** 各会话持久化已读事件序号映射表（与 Daemon `last_read_seq` 取最大值，根治重启后历史会话状态回跳）。 */
  sessionReadSeq?: Record<string, number>;
  /** 代码与 Diff 预览是否默认启用自动换行（`design/0015 v2`，默认 `true`）。 */
  codeWrap?: boolean;
  /** 是否允许对公网 HTTP/HTTPS 链接发起 OpenGraph 预览卡片抓取（`design/0015`，默认 `true`）。 */
  webPreviewEnabled?: boolean;
  /** 是否允许对公网 HTTP/HTTPS 链接发起 OpenGraph 预览卡片抓取（`webPreviewEnabled` 的兼容字段，默认 `true`）。 */
  webLinkPreviewEnabled?: boolean;
  /** 实况看板承载形态（`design/0011`）：内嵌右侧 Tab（`'embedded'`）或外部悬浮于对话区（`'floating'`）。 */
  boardPlacement?: 'embedded' | 'floating';
  /** 实况看板在窄对话宽度下外部覆盖悬浮的默认高度百分比（`20`–`85`，默认 `30`）。 */
  floatingOverlayHeightPct?: number;
  /** 实况看板外部悬浮态宽度像素值（`300`–`520`，默认 `356`，可拖动首张项目卡左右调节）。 */
  floatingBoardWidthPx?: number;
  /** 看板活动分组顺序，工作区首卡不参与。 */
  boardCardOrder?: readonly BoardCardId[];
  /** 看板中显示的活动状态上限，3–15 条。 */
  boardStatusLimit?: number;
  /** 侧边栏「分组」视图每个工作区分组默认展示的对话条数上限（`0` 表示不限，`3`–`20` 表示分批条数，缺省为 `5`）。 */
  sidebarWorkspaceGroupLimit?: number;
  /** 侧边栏「分组」视图用户自定义拖拽排列的工作区/项目分组 ID 顺序（含跨设备前缀 `ws:${nodeId}::${wsId}` 与兜底组 ID）。 */
  sidebarWorkspaceOrder?: string[];
  /** Markdown 阅读字号尺度（`design/0023`，默认 `'md'`）。 */
  markdownScale?: MarkdownReadingScale;
  /** 右侧文件面板可写 Markdown 编辑态是否开启 800ms 停顿自动保存（`design/0055`，默认 `true`）。 */
  markdownAutoSave?: boolean;
  /** 右侧文件面板可写普通源码编辑态是否开启 1000ms 停顿自动保存（`design/0059`，默认 `false`）。 */
  sourceAutoSave?: boolean;
  /** 文件预览打开时右侧文件树是否默认折叠收纳（`BUG 0178`，默认 `false`）。 */
  filesTreeCollapsed?: boolean;
  /** 文件预览打开时右侧「工作区项目」文件树面板持久化宽度（像素，限幅 `220`–`560`，默认 `280`，见 `VerdorDesktop#25`）。 */
  filesTreeWidthPx?: number;
  /** 渲染帧率与动效品质档位（BUG 0105）：`'native'`（原生高刷，默认）或 `'balanced'`（均衡节能）。 */
  renderFrameRateMode?: RenderFrameRateMode;
  /** 工作台背景光影模式：`'dynamic'`（动态光影，默认）、`'static'`（静态柔光）或 `'off'`（完全关闭）。 */
  ambientBackgroundMode?: AmbientBackgroundMode;
  /** 界面配色方案：`'qinqi'`（琴漆朱批，默认）或 `'moon'`（月下竹影），与 `theme` 正交组合。 */
  colorPalette?: ColorPalette;
  timelineDisplayMode?: TimelineDisplayMode;
  /** 上次有效的最近条数，切换展示方式时保留。 */
  timelineRecentCount?: number;
  /** 对话运行中提交新消息时的默认发送策略（`'steer'` 插入发送 / `'follow_up'` 排队发送）。 */
  runningSendMode?: RunningSendModePreference;
  /** 显式选择节点实时投递；未启用时沿用本机图文队列。 */
  realtimeDeliveryEnabled?: boolean;
  /** 主对话与输入区容器自定义最大宽度像素值（`560`–`1600`；`null` 或未设置时遵循默认 `740px` 基线）。 */
  chatContentMaxWidthPx?: number | null;
  /** 插件详情页（如 GitHub PR/Issue 讨论流与回复坞）自定义内容列最大宽度像素值（`560`–`1600`；`null` 时遵循默认 `840px` 基线）。 */
  pluginDetailContentMaxWidthPx?: number | null;
  /** 插件详情双栏展开态右侧语境导航轨自定义宽度像素值（`220`–`480`；缺省遵循默认 `280px` 基线）。 */
  pluginRailWidthPx?: number;
  /** 三域字体适配与代码排版偏好（`design/0024`，缺省时全部回退至各域默认值）。 */
  fonts?: DesktopFontPreferences;
  /** 持久化更新频道偏好（`'stable' | 'beta' | 'nightly'`；未保存时按版本号预发布段推导默认值）。 */
  updateChannel?: UpdateChannel;
  /** 用户通过首次引导手动选择的本机服务可执行文件绝对路径（非敏感路径元数据）。 */
  customDaemonBinPath?: string;
  /** 市场画布右侧详情悬浮面板（`Market RSide`）的持久化基础宽度（像素，最小 360，见 `design/0037`）。 */
  marketDetailWidthPx?: number;
  /** 跨平台系统通知与 macOS 刘海灵动岛非密偏好配置（`design/0073`）。 */
  notifications?: NotificationPreferences;
  /** 网页产物是否启用纯离线模式（开启后立即切断默认 7 个外部只读静态资源域名，默认 `false`，`design/0071`）。 */
  artifactWebOfflineOnly?: boolean;
  /** 全局多设备连接路由策略（内网优先、远程偏好顺序与自动升迁开关，`design/0085`）。 */
  routing?: RoutingPolicy;
  /** 全局工作台视角：`'all'` 表示全部已连接设备混排，其余值为聚焦的单台 `deviceId`（`design/0085`）。 */
  viewScope?: 'all' | string;
  /** 在「全部设备」视角下新建对话时默认预选的上次目标设备 ID（`design/0085`）。 */
  lastNewSessionDeviceId?: string;
  /** 本机客户端非密网络代理偏好设置（绝不含明文密码，`design/0089`）。 */
  networkProxy?: DesktopNetworkProxyPreferences;
  /** 插件独立窗口几何记忆、自动弹窗抑制名单与悬浮扩展全局显隐偏好（`design/0091`）。 */
  pluginWindows?: PluginWindowDesktopPreferences;
  /** 原生任务管理器自定义快捷键镜像（如 `'mod+shift+m'`），供主进程同步应用菜单加速键防劫持（`design/0101`）。 */
  taskManagerShortcut?: string;
}

// ==============================
// MCP 外部工具服务实时运行态与 CRUD 契约（design/0037）
// ==============================

/** 市场 `RSide` 展示的单个 MCP 工具摘要。 */
export interface McpToolSummaryDto {
  readonly name: string;
  readonly description: string;
}

/** 聚合自 `settings.json` 与插件托管的外部 MCP 服务器实时摘要（`design/0037`）。 */
export interface McpServerSummaryDto {
  readonly name: string;
  readonly transport: string;
  readonly target: string;
  readonly connected: boolean;
  readonly toolCount: number;
  readonly lastError: string;
  readonly enabled: boolean;
  readonly status: string;
  readonly originKind: 'settings' | 'plugin' | 'external';
  readonly sourcePluginId: string;
  readonly tools: readonly McpToolSummaryDto[];
  readonly originEcosystem?: string;
  readonly originScope?: string;
  readonly readonlyExternal?: boolean;
  readonly approvalState?: string;
  readonly originKey?: string;
  readonly sourceSha256?: string;
  readonly shadowedEcosystems?: readonly string[];
}

/** 新增或局部更新自定义 MCP 服务器的请求载荷（`ConfigService.UpsertMcpServer`）。 */
export interface UpsertMcpServerInput {
  readonly name: string;
  readonly transport: 'stdio' | 'http' | 'sse' | 'streamable_http';
  readonly command?: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly env?: Readonly<Record<string, string>>;
  readonly unsetEnvKeys?: readonly string[];
  readonly unsetHeaderKeys?: readonly string[];
  readonly startupTimeoutSec?: number;
  readonly toolTimeoutSec?: number;
  readonly enabled?: boolean;
}

/** 删除自定义 MCP 服务器的请求载荷（`ConfigService.DeleteMcpServer`）。 */
export interface DeleteMcpServerInput {
  readonly name: string;
}

/** 删除自定义 MCP 服务器的响应载荷。 */
export interface DeleteMcpServerResult {
  readonly deleted: boolean;
  readonly name: string;
}

/** 启停自定义 MCP 服务器的请求载荷（`ConfigService.SetMcpServerEnabled`）。 */
export interface SetMcpServerEnabledInput {
  readonly name: string;
  readonly enabled: boolean;
}

/** 归一化单条 `McpServerSummary`（兼容 Connect-Web 省略空数组与默认布尔值）。 */
export function normalizeMcpServerSummary(raw: unknown): McpServerSummaryDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const asStr = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const rawTools = Array.isArray(r.tools) ? r.tools : [];
  const tools: McpToolSummaryDto[] = rawTools.map((t) => {
    const item = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
    return {
      name: asStr(item.name),
      description: asStr(item.description),
    };
  });
  const enabled = r.enabled === undefined ? Boolean(r.connected) : Boolean(r.enabled);
  const connected = Boolean(r.connected);
  const rawStatus = asStr(r.status);
  const status = rawStatus || (connected ? 'connected' : enabled ? 'disconnected' : 'disabled');
  const rawOrigin = asStr(r.originKind ?? r.origin_kind);
  const originKind: 'settings' | 'plugin' | 'external' =
    rawOrigin === 'plugin' ? 'plugin' : rawOrigin === 'external' ? 'external' : 'settings';
  const toolCount =
    typeof r.toolCount === 'number' && Number.isFinite(r.toolCount)
      ? r.toolCount
      : Number(r.toolCount ?? r.tool_count ?? tools.length) || tools.length;
  const rawShadowed = r.shadowedEcosystems ?? r.shadowed_ecosystems;
  return {
    name: asStr(r.name),
    transport: asStr(r.transport),
    target: asStr(r.target),
    connected,
    toolCount,
    lastError: asStr(r.lastError ?? r.last_error),
    enabled,
    status,
    originKind,
    sourcePluginId: asStr(r.sourcePluginId ?? r.source_plugin_id),
    tools,
    originEcosystem: asStr(r.originEcosystem ?? r.origin_ecosystem),
    originScope: asStr(r.originScope ?? r.origin_scope),
    readonlyExternal: Boolean(r.readonlyExternal ?? r.readonly_external),
    approvalState: asStr(r.approvalState ?? r.approval_state),
    originKey: asStr(r.originKey ?? r.origin_key),
    sourceSha256: asStr(r.sourceSha256 ?? r.source_sha256),
    shadowedEcosystems: Array.isArray(rawShadowed)
      ? rawShadowed.map((v) => asStr(v)).filter(Boolean)
      : [],
  };
}

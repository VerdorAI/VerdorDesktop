/**
 * `[Main]` `ConfigService` 脱敏配置摘要、Write-Only 凭据更新、网络代理探测与诊断日志导出 gRPC 包装服务（`design/0030`、`design/0068`、`design/0069`、`design/0077`、`design/0089`、`design/0092`）。
 */

import * as grpc from '@grpc/grpc-js';
import type { FetchProviderModelsRequest } from '../../../shared/gen/verdor/core/v1/FetchProviderModelsRequest';
import type { GetHubRelayStatusResponse__Output } from '../../../shared/gen/verdor/core/v1/GetHubRelayStatusResponse';
import type { ModelDefinition } from '../../../shared/gen/verdor/core/v1/ModelDefinition';
import type { NetworkProxySettingsPatch } from '../../../shared/gen/verdor/core/v1/NetworkProxySettingsPatch';
import type { SetHubRelayConfigRequest } from '../../../shared/gen/verdor/core/v1/SetHubRelayConfigRequest';
import type { SetProviderAuthRequest } from '../../../shared/gen/verdor/core/v1/SetProviderAuthRequest';
import type { TestProviderConnectionRequest } from '../../../shared/gen/verdor/core/v1/TestProviderConnectionRequest';
import type { UpdateHarnessConfigRequest } from '../../../shared/gen/verdor/core/v1/UpdateHarnessConfigRequest';
import type { UpdateSettingsRequest } from '../../../shared/gen/verdor/core/v1/UpdateSettingsRequest';
import type { UpsertModelProviderRequest } from '../../../shared/gen/verdor/core/v1/UpsertModelProviderRequest';
import {
  DEFAULT_PROVIDER_PRESETS,
  createUnimplementedResolveModelMetadataResponse,
  archiveSettingsPatch,
  normalizeConfigSummaryResponse,
  normalizeCustomAcpProviderSummary,
  normalizeDeleteCustomAcpProviderResponse,
  normalizeDeleteHarnessAccountResponse,
  normalizeDeleteModelProviderResponse,
  normalizeDeleteProviderAuthResponse,
  normalizeDetectedSystemProxySnapshot,
  normalizeFetchProviderModelsResponse,
  normalizeHarnessAccountSummary,
  normalizeHarnessConfigSummary,
  normalizeHarnessThirdPartyModelsConfig,
  normalizeListHarnessAccountsResponse,
  normalizeListModelRegistryOverviewResponse,
  normalizeMcpServerSummary,
  normalizeModelCatalogBinding,
  normalizeModelProviderSummary,
  normalizeNetworkProxySettingsSummary,
  normalizeProviderPresetList,
  normalizeResolveModelMetadataResponse,
  normalizeSearchModelCatalogResponse,
  normalizeSetDefaultHarnessAccountResponse,
  normalizeSetProviderAuthResponse,
  normalizeTestNetworkProxyResponse,
  normalizeTestProviderConnectionResponse,
  toProtoHarnessIsolationMode,
  type CreateHarnessAccountInput,
  type CreateHarnessAccountResponse__Output,
  type CustomAcpProviderSummary__Output,
  type DeleteCustomAcpProviderInput,
  type DeleteCustomAcpProviderResponse__Output,
  type DeleteHarnessAccountInput,
  type DeleteHarnessAccountResponse__Output,
  type DeleteMcpServerInput,
  type DeleteMcpServerResult,
  type DeleteModelCatalogBindingInput,
  type DeleteModelCatalogBindingResponse__Output,
  type DeleteModelProviderInput,
  type DeleteModelProviderResponse__Output,
  type DeleteProviderAuthInput,
  type DeleteProviderAuthResponse__Output,
  type DetectSystemProxyInput,
  type DetectSystemProxyResponseDto,
  type ExportDiagnosticLogsRequest,
  type ExportDiagnosticLogsResponse__Output,
  type FetchProviderModelsInput,
  type FetchProviderModelsResponse__Output,
  type GetConfigSummaryResponse__Output,
  type GetDiagnosticsResponse__Output,
  type GetHarnessThirdPartyModelsInput,
  type GetHarnessThirdPartyModelsResponse__Output,
  type GetIdentityResponse__Output,
  type GetPlatformAICapabilityStatusResponse__Output,
  type HarnessConfigSummary__Output,
  type ListHarnessAccountsInput,
  type ListHarnessAccountsResponse__Output,
  type ListModelRegistryOverviewResponse__Output,
  type McpServerSummaryDto,
  type ModelDefinitionInput,
  type ModelProviderSummary__Output,
  type NetworkProxySettingsPatchInput,
  type ProviderPreset__Output,
  type ProxyEndpointDto,
  type ResolveModelMetadataInput,
  type ResolveModelMetadataResponse__Output,
  type SaveHarnessThirdPartyModelsInput,
  type SaveHarnessThirdPartyModelsResponse__Output,
  type SearchModelCatalogInput,
  type SearchModelCatalogResponse__Output,
  type SetDefaultHarnessAccountInput,
  type SetDefaultHarnessAccountResponse__Output,
  type SetMcpServerEnabledInput,
  type SetProviderAuthInput,
  type SetProviderAuthResponse__Output,
  type TestCapabilityModelInput,
  type TestCapabilityModelResponse__Output,
  type TestNetworkProxyInput,
  type TestNetworkProxyResponseDto,
  type TestProviderConnectionInput,
  type TestProviderConnectionResponse__Output,
  type UpdateHarnessAccountInput,
  type UpsertModelCatalogBindingInput,
  type UpsertModelCatalogBindingResponse__Output,
  type UpdateHarnessAccountResponse__Output,
  type UpdateHarnessConfigInput,
  type UpdateSettingsInput,
  type UpsertCustomAcpProviderInput,
  type UpsertMcpServerInput,
  type UpsertModelProviderInput,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

// ==============================
// 私有脱敏错误处理与载荷映射辅助
// ==============================

const ENV_PLACEHOLDER_PATTERN = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

/**
 * 对错误消息执行二次脱敏，确保任何一次性明文密钥或鉴权请求头绝不会经错误对象回流日志或渲染层。
 */
function redactGrpcError(
  err: grpc.ServiceError | Error,
  secrets: readonly (string | undefined)[] = [],
): Error {
  const formatted = formatGrpcError(err);
  let msg = formatted.message;

  for (const raw of secrets) {
    const trimmed = raw?.trim();
    if (!trimmed || trimmed.length < 4 || ENV_PLACEHOLDER_PATTERN.test(trimmed)) {
      continue;
    }
    if (msg.includes(trimmed)) {
      msg = msg.split(trimmed).join('[REDACTED]');
    }
  }

  msg = msg
    .replace(/(Authorization\s*:\s*Bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/((?:x-api-key|x-goog-api-key)\s*:\s*)[^\s,;]+/gi, '$1[REDACTED]');

  if (msg === formatted.message) {
    return formatted;
  }
  const wrapped = new Error(msg);
  const grpcCode = (formatted as Error & { grpcCode?: number }).grpcCode;
  if (grpcCode !== undefined) {
    (wrapped as Error & { grpcCode?: number }).grpcCode = grpcCode;
  }
  return wrapped;
}

function toProtoModelDefinition(model: ModelDefinitionInput): ModelDefinition {
  return {
    id: model.id,
    name: model.name ?? '',
    reasoning: Boolean(model.reasoning),
    input: model.input ? [...model.input] : [],
    contextWindow: model.contextWindow !== undefined ? String(model.contextWindow) : '0',
    maxTokens: model.maxTokens !== undefined ? String(model.maxTokens) : '0',
    ...(model.cost
      ? {
          cost: {
            input: model.cost.input ?? 0,
            output: model.cost.output ?? 0,
            cacheRead: model.cost.cacheRead ?? 0,
            cacheWrite: model.cost.cacheWrite ?? 0,
          },
        }
      : {}),
    api: model.api ?? '',
    baseUrl: model.baseUrl ?? '',
    output: model.output ? [...model.output] : [],
    attachment: Boolean(model.attachment),
    toolCall: Boolean(model.toolCall),
    structuredOutput: Boolean(model.structuredOutput),
    reasoningEfforts: model.reasoningEfforts ? [...model.reasoningEfforts] : [],
    inputLimit: model.inputLimit !== undefined ? String(model.inputLimit) : '0',
    status: model.status ?? '',
    canonicalId: model.canonicalId ?? '',
    catalogRef: model.catalogRef ?? '',
    matchSource: model.matchSource ?? '',
    cachedContextWindow:
      model.cachedContextWindow !== undefined ? String(model.cachedContextWindow) : '0',
  };
}

function toProtoProxyEndpoint(ep: ProxyEndpointDto | null | undefined) {
  if (!ep) {
    return { protocol: '', host: '', port: 0 };
  }
  return {
    protocol: ep.protocol,
    host: ep.host,
    port: ep.port,
  };
}

function toProtoNetworkProxyPatch(
  patch: NetworkProxySettingsPatchInput,
): NetworkProxySettingsPatch {
  return {
    ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
    ...(patch.usePerProtocol !== undefined ? { usePerProtocol: patch.usePerProtocol } : {}),
    ...(patch.unified !== undefined ? { unified: toProtoProxyEndpoint(patch.unified) } : {}),
    ...(patch.http !== undefined ? { http: toProtoProxyEndpoint(patch.http) } : {}),
    ...(patch.https !== undefined ? { https: toProtoProxyEndpoint(patch.https) } : {}),
    ...(patch.socks5 !== undefined ? { socks5: toProtoProxyEndpoint(patch.socks5) } : {}),
    ...(patch.username !== undefined ? { username: patch.username } : {}),
    ...(patch.password !== undefined ? { password: patch.password } : {}),
    ...(patch.clearAuth !== undefined ? { clearAuth: patch.clearAuth } : {}),
    ...(patch.bypassPrivateRanges !== undefined
      ? { bypassPrivateRanges: patch.bypassPrivateRanges }
      : {}),
    ...(patch.bypassList !== undefined ? { bypassList: { entries: [...patch.bypassList] } } : {}),
    ...(patch.applyToHarnesses !== undefined
      ? { applyToHarnesses: patch.applyToHarnesses }
      : {}),
    ...(patch.applyToTerminal !== undefined ? { applyToTerminal: patch.applyToTerminal } : {}),
  };
}

function normalizeConfigSummaryWithProxy(raw: unknown): GetConfigSummaryResponse__Output {
  const base = normalizeConfigSummaryResponse(
    raw as Partial<GetConfigSummaryResponse__Output> | null | undefined,
  );
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawProxy = rec.networkProxy ?? rec.network_proxy;
  return {
    ...base,
    networkProxy: rawProxy ? normalizeNetworkProxySettingsSummary(rawProxy) : null,
  };
}

// ==============================
// 导出 ConfigService 主进程 RPC 包装器
// ==============================

/**
 * `[Main]` 严格遵守 Write-Only 安全边界的 `verdor.core.v1.ConfigService` 主进程 RPC 包装器。
 *
 * @remarks
 * - 查询接口仅返回 VerdorDaemon 脱敏后的配置摘要与 `authHint` 掩码，绝不回传明文密钥；
 * - 凭据写入（`setProviderAuth`）与草稿探活/拉模型（`testProviderConnection` / `fetchProviderModels`）
 *   单向透传至受保护 gRPC 通道，主进程不落盘、不记日志，并对异常消息执行二次脱敏。
 */
export class ConfigRpcService {
  /** 已确认未实现 `ResolveModelMetadata` 的旧版守护进程端点缓存。 */
  private readonly unimplementedResolveEndpoints = new Set<string>();

  /**
   * 构造配置服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 获取远端守护进程的脱敏配置摘要（含服务商元字段、`authHint` 掩码与 `bambooCapabilities`）。
   */
  public getConfigSummary(nodeId?: string): Promise<GetConfigSummaryResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getConfigSummary(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetConfigSummaryResponse'));
            return;
          }
          resolve(normalizeConfigSummaryWithProxy(res));
        },
      );
    });
  }

  /**
   * 更新全局默认模型、思考深度或 Bamboo 平台内置高阶能力配置。
   */
  public updateSettings(
    req: UpdateSettingsInput,
    nodeId?: string,
  ): Promise<GetConfigSummaryResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: UpdateSettingsRequest = {
      ...archiveSettingsPatch(req),
      ...(req.defaultProvider !== undefined ? { defaultProvider: req.defaultProvider } : {}),
      ...(req.defaultModel !== undefined ? { defaultModel: req.defaultModel } : {}),
      ...(req.defaultThinkingLevel !== undefined
        ? { defaultThinkingLevel: req.defaultThinkingLevel }
        : {}),
      ...(req.locale !== undefined ? { locale: req.locale } : {}),
      ...(req.directListenAddr !== undefined ? { directListenAddr: req.directListenAddr } : {}),
      ...(req.directEnabled !== undefined ? { directEnabled: req.directEnabled } : {}),
      ...(req.directAutoEnabled !== undefined
        ? { directAutoEnabled: req.directAutoEnabled }
        : {}),
      ...(req.directAllowPublicWan !== undefined
        ? { directAllowPublicWan: req.directAllowPublicWan }
        : {}),
      ...(req.directAdvertiseEndpointsToHub !== undefined
        ? { directAdvertiseEndpointsToHub: req.directAdvertiseEndpointsToHub }
        : {}),
      ...(req.directLanBeaconEnabled !== undefined
        ? { directLanBeaconEnabled: req.directLanBeaconEnabled }
        : {}),
      ...(req.directAdvertiseAddrs !== undefined
        ? { directAdvertiseAddrs: { addrs: [...req.directAdvertiseAddrs] } }
        : {}),
      ...(req.hubEndpoint !== undefined ? { hubEndpoint: req.hubEndpoint } : {}),
      ...(req.socketPath !== undefined ? { socketPath: req.socketPath } : {}),
      ...(req.updateChannel !== undefined ? { updateChannel: req.updateChannel } : {}),
      ...(req.mergeSteering !== undefined ? { mergeSteering: req.mergeSteering } : {}),
      ...(req.mergeFollowUp !== undefined ? { mergeFollowUp: req.mergeFollowUp } : {}),
      ...(req.maxRollbackCheckpoints !== undefined
        ? { maxRollbackCheckpoints: req.maxRollbackCheckpoints }
        : {}),
      ...(req.allowBrowserInternalCookies !== undefined
        ? { allowBrowserInternalCookies: req.allowBrowserInternalCookies }
        : {}),
      ...(req.browserUseEnabled !== undefined
        ? { browserUseEnabled: req.browserUseEnabled }
        : {}),
      ...(req.enableFullCdpAccess !== undefined
        ? { enableFullCdpAccess: req.enableFullCdpAccess }
        : {}),
      ...(req.browserUseAllowedDomains !== undefined
        ? { browserUseAllowedDomains: { hosts: [...req.browserUseAllowedDomains] } }
        : {}),
      ...(req.computerUseEnabled !== undefined
        ? { computerUseEnabled: req.computerUseEnabled }
        : {}),
      ...(req.computerUseImagesEnabled !== undefined
        ? { computerUseImagesEnabled: req.computerUseImagesEnabled }
        : {}),
      ...(req.computerUseAllowedApps !== undefined
        ? { computerUseAllowedApps: { appIds: [...req.computerUseAllowedApps] } }
        : {}),
      ...(req.bambooCapabilities !== undefined && req.bambooCapabilities !== null
        ? {
            bambooCapabilities: {
              enabled: Boolean(req.bambooCapabilities.enabled),
              providerId: req.bambooCapabilities.providerId ?? '',
              modelId: req.bambooCapabilities.modelId ?? '',
              thinkingLevel: req.bambooCapabilities.thinkingLevel ?? '',
              features: req.bambooCapabilities.features
                ? { ...req.bambooCapabilities.features }
                : {},
              ...(req.bambooCapabilities.outputLocale !== undefined
                ? { outputLocale: req.bambooCapabilities.outputLocale }
                : {}),
            },
          }
        : {}),
      ...(req.marketplace !== undefined
        ? {
            marketplace: {
              ...(req.marketplace.pluginsEnabled !== undefined
                ? { pluginsEnabled: req.marketplace.pluginsEnabled }
                : {}),
              ...(req.marketplace.autoUseGlobal !== undefined
                ? { autoUseGlobal: req.marketplace.autoUseGlobal }
                : {}),
              ...(req.marketplace.discoveryTrustMode !== undefined
                ? { discoveryTrustMode: req.marketplace.discoveryTrustMode }
                : {}),
              ...(req.marketplace.autoDiscoverWorkspace !== undefined
                ? { autoDiscoverWorkspace: req.marketplace.autoDiscoverWorkspace }
                : {}),
              ...(req.marketplace.builtinMarketEnabled !== undefined
                ? { builtinMarketEnabled: req.marketplace.builtinMarketEnabled }
                : {}),
              ...(req.marketplace.autoLocalMarkets !== undefined
                ? { autoLocalMarkets: req.marketplace.autoLocalMarkets }
                : {}),
              ...(req.marketplace.localMarketProviders !== undefined
                ? {
                    localMarketProviders: {
                      ...(req.marketplace.localMarketProviders.claudeCode !== undefined
                        ? { claudeCode: req.marketplace.localMarketProviders.claudeCode }
                        : {}),
                      ...(req.marketplace.localMarketProviders.codex !== undefined
                        ? { codex: req.marketplace.localMarketProviders.codex }
                        : {}),
                    },
                  }
                : {}),
              ...(req.marketplace.autoCheckUpdates !== undefined
                ? { autoCheckUpdates: req.marketplace.autoCheckUpdates }
                : {}),
              ...(req.marketplace.agentsEcosystem !== undefined
                ? {
                    agentsEcosystem: {
                      ...(req.marketplace.agentsEcosystem.enabled !== undefined
                        ? { enabled: req.marketplace.agentsEcosystem.enabled }
                        : {}),
                      ...(req.marketplace.agentsEcosystem.skills !== undefined
                        ? { skills: req.marketplace.agentsEcosystem.skills }
                        : {}),
                      ...(req.marketplace.agentsEcosystem.plugins !== undefined
                        ? { plugins: req.marketplace.agentsEcosystem.plugins }
                        : {}),
                      ...(req.marketplace.agentsEcosystem.mcp !== undefined
                        ? { mcp: req.marketplace.agentsEcosystem.mcp }
                        : {}),
                    },
                  }
                : {}),
              ...(req.marketplace.claudeEcosystem !== undefined
                ? {
                    claudeEcosystem: {
                      ...(req.marketplace.claudeEcosystem.enabled !== undefined
                        ? { enabled: req.marketplace.claudeEcosystem.enabled }
                        : {}),
                      ...(req.marketplace.claudeEcosystem.skills !== undefined
                        ? { skills: req.marketplace.claudeEcosystem.skills }
                        : {}),
                      ...(req.marketplace.claudeEcosystem.plugins !== undefined
                        ? { plugins: req.marketplace.claudeEcosystem.plugins }
                        : {}),
                      ...(req.marketplace.claudeEcosystem.mcp !== undefined
                        ? { mcp: req.marketplace.claudeEcosystem.mcp }
                        : {}),
                    },
                  }
                : {}),
              ...(req.marketplace.codexEcosystem !== undefined
                ? {
                    codexEcosystem: {
                      ...(req.marketplace.codexEcosystem.enabled !== undefined
                        ? { enabled: req.marketplace.codexEcosystem.enabled }
                        : {}),
                      ...(req.marketplace.codexEcosystem.skills !== undefined
                        ? { skills: req.marketplace.codexEcosystem.skills }
                        : {}),
                      ...(req.marketplace.codexEcosystem.plugins !== undefined
                        ? { plugins: req.marketplace.codexEcosystem.plugins }
                        : {}),
                      ...(req.marketplace.codexEcosystem.mcp !== undefined
                        ? { mcp: req.marketplace.codexEcosystem.mcp }
                        : {}),
                    },
                  }
                : {}),
              ...(req.marketplace.customDiscoveryDirs !== undefined
                ? { customDiscoveryDirs: { dirs: [...req.marketplace.customDiscoveryDirs] } }
                : {}),
            },
          }
        : {}),
      ...(req.networkProxy !== undefined
        ? { networkProxy: toProtoNetworkProxyPatch(req.networkProxy) }
        : {}),
    };
    const secrets = [req.networkProxy?.password];

    return new Promise((resolve, reject) => {
      conn.config.updateSettings(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          if (!res?.summary) {
            reject(new Error('Empty UpdateSettingsResponse'));
            return;
          }
          resolve(normalizeConfigSummaryWithProxy(res.summary));
        },
      );
    });
  }

  /**
   * 新增或更新模型服务商端点与模型列表配置。
   */
  public upsertModelProvider(
    req: UpsertModelProviderInput,
    nodeId?: string,
  ): Promise<ModelProviderSummary__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: UpsertModelProviderRequest = {
      providerId: req.providerId,
      baseUrl: req.baseUrl ?? '',
      api: req.api ?? '',
      headers: req.headers ? { ...req.headers } : {},
      models: (req.models ?? []).map(toProtoModelDefinition),
      displayName: req.displayName ?? '',
      presetId: req.presetId ?? '',
      authOptional: Boolean(req.authOptional),
      ...(req.inlineApiKey?.apiKey ? { inlineApiKey: { apiKey: req.inlineApiKey.apiKey } } : {}),
    };

    return new Promise((resolve, reject) => {
      conn.config.upsertModelProvider(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.provider) {
            reject(new Error('Empty UpsertModelProviderResponse'));
            return;
          }
          resolve(normalizeModelProviderSummary(res.provider));
        },
      );
    });
  }

  /**
   * 删除指定模型服务商，默认同步清理关联凭据与悬空默认模型引用。
   */
  public deleteModelProvider(
    req: DeleteModelProviderInput,
    nodeId?: string,
  ): Promise<DeleteModelProviderResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.deleteModelProvider(
        {
          providerId: req.providerId,
          deleteAuth: req.deleteAuth ?? true,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDeleteModelProviderResponse(res));
        },
      );
    });
  }

  /**
   * Write-Only 单向写入模型服务商凭据（API Key 或环境变量引用），绝不记录明文且仅返回脱敏掩码。
   */
  public setProviderAuth(
    req: SetProviderAuthInput,
    nodeId?: string,
  ): Promise<SetProviderAuthResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: SetProviderAuthRequest = {
      providerId: req.providerId,
      ...(req.apiKey !== undefined ? { apiKey: { apiKey: req.apiKey } } : {}),
      ...(req.oauth !== undefined
        ? {
            oauth: {
              accessToken: req.oauth.accessToken,
              refreshToken: req.oauth.refreshToken ?? '',
              expiresUnixMs:
                req.oauth.expiresUnixMs !== undefined ? String(req.oauth.expiresUnixMs) : '0',
              extra: req.oauth.extra ? { ...req.oauth.extra } : {},
            },
          }
        : {}),
    };
    const secrets = [req.apiKey, req.oauth?.accessToken, req.oauth?.refreshToken];

    return new Promise((resolve, reject) => {
      conn.config.setProviderAuth(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          resolve(normalizeSetProviderAuthResponse(res));
        },
      );
    });
  }

  /**
   * 清除指定模型服务商在守护进程中保存的凭据。
   */
  public deleteProviderAuth(
    req: DeleteProviderAuthInput,
    nodeId?: string,
  ): Promise<DeleteProviderAuthResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.deleteProviderAuth(
        { providerId: req.providerId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDeleteProviderAuthResponse(res));
        },
      );
    });
  }

  /**
   * 对所选或已保存的高阶能力模型发起一次最小真实 Complete 试测（`design/0067`）。
   */
  public testCapabilityModel(
    req?: TestCapabilityModelInput,
    nodeId?: string,
  ): Promise<TestCapabilityModelResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.testCapabilityModel(
        {
          providerId: req?.providerId ?? '',
          modelId: req?.modelId ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            ok: Boolean(res?.ok),
            latencyMs: res?.latencyMs ?? '0',
            providerId: res?.providerId ?? '',
            modelId: res?.modelId ?? '',
            errorCode: res?.errorCode ?? '',
            message: res?.message ?? '',
            detail: res?.detail ?? '',
          });
        },
      );
    });
  }

  /**
   * 查询平台内置高阶能力实时状态与最近 20 条脱敏后台调用记录（`design/0067`）。
   */
  public getPlatformAICapabilityStatus(
    nodeId?: string,
  ): Promise<GetPlatformAICapabilityStatusResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getPlatformAiCapabilityStatus(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            enabled: Boolean(res?.enabled),
            modelReady: Boolean(res?.modelReady),
            providerId: res?.providerId ?? '',
            modelId: res?.modelId ?? '',
            supportedFeatures: Array.isArray(res?.supportedFeatures)
              ? res.supportedFeatures
              : [],
            recentActivities: Array.isArray(res?.recentActivities)
              ? res.recentActivities.map((entry) => ({
                  ...entry,
                  includedFeatures: Array.isArray(entry?.includedFeatures)
                    ? entry.includedFeatures
                    : [],
                }))
              : [],
          });
        },
      );
    });
  }

  /**
   * 按协议方言发起服务商鉴权连通测速（支持草稿一次性 `ephemeralApiKey` 内存试测）。
   */
  public testProviderConnection(
    req: TestProviderConnectionInput,
    nodeId?: string,
  ): Promise<TestProviderConnectionResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: TestProviderConnectionRequest = {
      providerId: req.providerId ?? '',
      modelId: req.modelId ?? '',
      baseUrl: req.baseUrl ?? '',
      api: req.api ?? '',
      headers: req.headers ? { ...req.headers } : {},
      ephemeralApiKey: req.ephemeralApiKey ?? '',
      authOptional: Boolean(req.authOptional),
    };
    const secrets = [req.ephemeralApiKey];

    return new Promise((resolve, reject) => {
      conn.config.testProviderConnection(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          resolve(normalizeTestProviderConnectionResponse(res));
        },
      );
    });
  }

  /**
   * 按协议方言在线拉取服务商可用模型列表并经服务端目录自动富化元信息。
   */
  public fetchProviderModels(
    req: FetchProviderModelsInput,
    nodeId?: string,
  ): Promise<FetchProviderModelsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: FetchProviderModelsRequest = {
      providerId: req.providerId ?? '',
      baseUrl: req.baseUrl ?? '',
      api: req.api ?? '',
      headers: req.headers ? { ...req.headers } : {},
      ephemeralApiKey: req.ephemeralApiKey ?? '',
      authOptional: Boolean(req.authOptional),
    };
    const secrets = [req.ephemeralApiKey];

    return new Promise((resolve, reject) => {
      conn.config.fetchProviderModels(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          resolve(normalizeFetchProviderModelsResponse(res));
        },
      );
    });
  }

  /**
   * 获取守护进程内置预置模型服务商模板清单；旧版守护进程返回 `UNIMPLEMENTED` 时无缝降级至内置默认清单。
   */
  public listProviderPresets(nodeId?: string): Promise<ProviderPreset__Output[]> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.listProviderPresets(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve([...DEFAULT_PROVIDER_PRESETS]);
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          const list = normalizeProviderPresetList(res?.presets);
          resolve(list.length > 0 ? list : [...DEFAULT_PROVIDER_PRESETS]);
        },
      );
    });
  }

  /**
   * 批量解析模型上下文窗口、模态与能力元信息；旧版守护进程返回 `UNIMPLEMENTED` 时缓存并降级返回空结果。
   */
  public resolveModelMetadata(
    req: ResolveModelMetadataInput,
    nodeId?: string,
  ): Promise<ResolveModelMetadataResponse__Output> {
    const queries = (req?.queries ?? [])
      .filter((q) => Boolean(q?.modelId?.trim()))
      .map((q) => ({
        providerId: q.providerId?.trim() ?? '',
        modelId: q.modelId.trim(),
        accountId: q.accountId?.trim() ?? '',
      }));
    if (queries.length === 0 && !req?.refreshCatalog) {
      return Promise.resolve(normalizeResolveModelMetadataResponse(undefined));
    }

    const conn = this.pool.require('ConfigService', nodeId);
    const endpointKey = conn.nodeId || nodeId || '__default__';
    if (this.unimplementedResolveEndpoints.has(endpointKey)) {
      return Promise.resolve(createUnimplementedResolveModelMetadataResponse());
    }

    return new Promise((resolve, reject) => {
      conn.config.resolveModelMetadata(
        {
          queries,
          ...(req.refreshCatalog !== undefined ? { refreshCatalog: req.refreshCatalog } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              this.unimplementedResolveEndpoints.add(endpointKey);
              resolve(createUnimplementedResolveModelMetadataResponse());
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeResolveModelMetadataResponse(res));
        },
      );
    });
  }

  /**
   * 更新指定执行引擎（Harness）的非敏感配置项（含 `isolationMode` 隔离模式切换）。
   */
  public updateHarnessConfig(
    req: UpdateHarnessConfigInput,
    nodeId?: string,
  ): Promise<HarnessConfigSummary__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: UpdateHarnessConfigRequest = {
      kind: req.kind,
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.binaryPath !== undefined ? { binaryPath: req.binaryPath } : {}),
      ...(req.defaultPermissionMode !== undefined
        ? { defaultPermissionMode: req.defaultPermissionMode }
        : {}),
      ...(req.injectVerdorApi !== undefined ? { injectVerdorApi: req.injectVerdorApi } : {}),
      ...(req.options !== undefined ? { options: { ...req.options } } : {}),
      ...(req.isolationMode !== undefined
        ? { isolationMode: toProtoHarnessIsolationMode(req.isolationMode) }
        : {}),
      ...(req.providerId ? { providerId: req.providerId } : {}),
    };
    return new Promise((resolve, reject) => {
      conn.config.updateHarnessConfig(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.harness) {
            reject(new Error('Empty UpdateHarnessConfigResponse'));
            return;
          }
          resolve(normalizeHarnessConfigSummary(res.harness));
        },
      );
    });
  }

  /**
   * 新增或更新自定义外部编码助手（仅单向传递 `env` 键值，错误二次脱敏，响应仅返回 `envKeys`）。
   */
  public upsertCustomAcpProvider(
    req: UpsertCustomAcpProviderInput,
    nodeId?: string,
  ): Promise<CustomAcpProviderSummary__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const secrets = req.env ? Object.values(req.env) : [];
    return new Promise((resolve, reject) => {
      conn.config.upsertCustomAcpProvider(
        {
          slug: req.slug,
          displayName: req.displayName,
          command: req.command,
          args: req.args ? [...req.args] : [],
          env: req.env ? { ...req.env } : {},
          unsetEnvKeys: req.unsetEnvKeys ? [...req.unsetEnvKeys] : [],
          allowMultiplexing: Boolean(req.allowMultiplexing),
          enabled: req.enabled ?? true,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          if (!res?.provider) {
            reject(new Error('Empty UpsertCustomAcpProviderResponse'));
            return;
          }
          resolve(normalizeCustomAcpProviderSummary(res.provider));
        },
      );
    });
  }

  /**
   * 删除指定自定义外部编码助手配置。
   */
  public deleteCustomAcpProvider(
    req: DeleteCustomAcpProviderInput,
    nodeId?: string,
  ): Promise<DeleteCustomAcpProviderResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.deleteCustomAcpProvider(
        { providerId: req.providerId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDeleteCustomAcpProviderResponse(res));
        },
      );
    });
  }

  /**
   * 获取远端守护进程的节点身份信息（如节点标识、主机名与指纹等）。
   */
  public getIdentity(nodeId?: string): Promise<GetIdentityResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getIdentity(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetIdentityResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 获取远端守护进程的运行期自检与诊断信息。
   */
  public getDiagnostics(nodeId?: string): Promise<GetDiagnosticsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getDiagnostics(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetDiagnosticsResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 拉取守护进程脱敏后的运行日志、近期插件日志与健康自检摘要（design/0077）。
   */
  public exportDiagnosticLogs(
    req: ExportDiagnosticLogsRequest = {},
    nodeId?: string,
  ): Promise<ExportDiagnosticLogsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.exportDiagnosticLogs(
        {
          sinceUnixMs: req.sinceUnixMs ?? 0,
          maxTotalBytes: req.maxTotalBytes ?? 0,
          includePluginLogs: Boolean(req.includePluginLogs),
          includeDiagnostics: Boolean(req.includeDiagnostics),
          maskHomeDir: Boolean(req.maskHomeDir),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(15_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty ExportDiagnosticLogsResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 查询本地常驻守护进程当前配置的 VerdorHub 中继连接与运行态（脱敏仅返回令牌前缀）。
   */
  public getHubRelayStatus(nodeId?: string): Promise<GetHubRelayStatusResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getHubRelayStatus(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetHubRelayStatusResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  /**
   * 原子更新（或清除）本地常驻守护进程的 VerdorHub 长期节点令牌与中继端点，并触发热重连。
   * 仅单向透传凭据，错误消息经二次脱敏绝不回显明文令牌。
   */
  public setHubRelayConfig(
    req: SetHubRelayConfigRequest,
    nodeId?: string,
  ): Promise<GetHubRelayStatusResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: SetHubRelayConfigRequest = {
      hubEndpoint: req.hubEndpoint ?? '',
      relayToken: req.relayToken ?? '',
      clear: Boolean(req.clear),
      replaceHubEndpoint: req.replaceHubEndpoint ?? '',
    };
    return new Promise((resolve, reject) => {
      conn.config.setHubRelayConfig(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, [req.relayToken]));
            return;
          }
          resolve(
            res?.status ?? {
              configured: !payload.clear,
              hubEndpoint: payload.clear ? '' : (payload.hubEndpoint ?? ''),
              state: '',
              lastReason: '',
              tokenPrefix: '',
              hubs: [],
            },
          );
        },
      );
    });
  }

  /** 列举当前节点全部 MCP 服务器（手工配置 + 插件托管）实时运行态与工具摘要。 */
  public listMcpServers(nodeId?: string): Promise<McpServerSummaryDto[]> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.listMcpServers(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve((res?.servers ?? []).map(normalizeMcpServerSummary));
        },
      );
    });
  }

  /** 新增或局部更新自定义 MCP 服务器配置（敏感 env/headers 单向透传，错误脱敏）。 */
  public upsertMcpServer(
    req: UpsertMcpServerInput,
    nodeId?: string,
  ): Promise<McpServerSummaryDto> {
    const conn = this.pool.require('ConfigService', nodeId);
    const secrets = [
      ...Object.values(req.env ?? {}),
      ...Object.values(req.headers ?? {}),
    ];
    return new Promise((resolve, reject) => {
      conn.config.upsertMcpServer(
        {
          name: req.name,
          transport: req.transport,
          command: req.command ?? '',
          args: req.args ? [...req.args] : [],
          cwd: req.cwd ?? '',
          url: req.url ?? '',
          headers: req.headers ? { ...req.headers } : {},
          env: req.env ? { ...req.env } : {},
          unsetEnvKeys: req.unsetEnvKeys ? [...req.unsetEnvKeys] : [],
          unsetHeaderKeys: req.unsetHeaderKeys ? [...req.unsetHeaderKeys] : [],
          startupTimeoutSec: req.startupTimeoutSec ?? 0,
          toolTimeoutSec: req.toolTimeoutSec ?? 0,
          enabled: req.enabled ?? true,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          resolve(normalizeMcpServerSummary(res?.server));
        },
      );
    });
  }

  /** 删除自定义 MCP 服务器配置。 */
  public deleteMcpServer(
    req: DeleteMcpServerInput,
    nodeId?: string,
  ): Promise<DeleteMcpServerResult> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.deleteMcpServer(
        { name: req.name },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            deleted: Boolean(res?.deleted),
            name: res?.name ?? req.name,
          });
        },
      );
    });
  }

  /** 启停自定义 MCP 服务器。 */
  public setMcpServerEnabled(
    req: SetMcpServerEnabledInput,
    nodeId?: string,
  ): Promise<McpServerSummaryDto> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.setMcpServerEnabled(
        { name: req.name, enabled: req.enabled },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeMcpServerSummary(res?.server));
        },
      );
    });
  }

  /** 强制重连指定 MCP 服务器并返回最新运行态快照。 */
  public reconnectMcpServer(name: string, nodeId?: string): Promise<McpServerSummaryDto> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.reconnectMcpServer(
        { name },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeMcpServerSummary(res?.server));
        },
      );
    });
  }

  /** 列举指定外部引擎的全部多账号列表与实时认证状态（`design/0068`）。 */
  public listHarnessAccounts(
    req: ListHarnessAccountsInput,
    nodeId?: string,
  ): Promise<ListHarnessAccountsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.listHarnessAccounts(
        { providerId: req.providerId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeListHarnessAccountsResponse(res));
        },
      );
    });
  }

  /** 为指定外部引擎新建独立受管账号（Write-Only 凭据边界，错误消息二次脱敏，`design/0068`）。 */
  public createHarnessAccount(
    req: CreateHarnessAccountInput,
    nodeId?: string,
  ): Promise<CreateHarnessAccountResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const secretValues = req.env ? Object.values(req.env) : [];
    return new Promise((resolve, reject) => {
      conn.config.createHarnessAccount(
        {
          providerId: req.providerId,
          label: req.label,
          ...(req.kind ? { kind: req.kind } : {}),
          ...(req.authMode ? { authMode: req.authMode } : {}),
          ...(req.env ? { env: { ...req.env } } : {}),
          copyModelsTemplate: Boolean(req.copyModelsTemplate),
          setAsDefault: Boolean(req.setAsDefault),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secretValues));
            return;
          }
          resolve({
            account: res?.account ? normalizeHarnessAccountSummary(res.account) : null,
          });
        },
      );
    });
  }

  /** 增量更新指定外部引擎账号配置（Write-Only 凭据边界，错误消息二次脱敏，`design/0068`）。 */
  public updateHarnessAccount(
    req: UpdateHarnessAccountInput,
    nodeId?: string,
  ): Promise<UpdateHarnessAccountResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const secretValues = req.env ? Object.values(req.env) : [];
    return new Promise((resolve, reject) => {
      conn.config.updateHarnessAccount(
        {
          providerId: req.providerId,
          accountId: req.accountId,
          ...(req.label !== undefined ? { label: req.label } : {}),
          ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
          ...(req.env ? { env: { ...req.env } } : {}),
          ...(req.clearEnvKeys ? { clearEnvKeys: [...req.clearEnvKeys] } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secretValues));
            return;
          }
          resolve({
            account: res?.account ? normalizeHarnessAccountSummary(res.account) : null,
          });
        },
      );
    });
  }

  /** 删除指定外部引擎受管账号并清理隔离目录（`design/0068`）。 */
  public deleteHarnessAccount(
    req: DeleteHarnessAccountInput,
    nodeId?: string,
  ): Promise<DeleteHarnessAccountResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.deleteHarnessAccount(
        {
          providerId: req.providerId,
          accountId: req.accountId,
          acknowledgeHistorySessions: Boolean(req.acknowledgeHistorySessions),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDeleteHarnessAccountResponse(res));
        },
      );
    });
  }

  /** 切换指定外部引擎默认建会账号（`design/0068`）。 */
  public setDefaultHarnessAccount(
    req: SetDefaultHarnessAccountInput,
    nodeId?: string,
  ): Promise<SetDefaultHarnessAccountResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.setDefaultHarnessAccount(
        {
          providerId: req.providerId,
          accountId: req.accountId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeSetDefaultHarnessAccountResponse(res));
        },
      );
    });
  }

  /** 读取指定外部引擎与账号的原生第三方模型与提供商配置（严格脱敏，BUG 0160）。 */
  public getHarnessThirdPartyModels(
    req: GetHarnessThirdPartyModelsInput,
    nodeId?: string,
  ): Promise<GetHarnessThirdPartyModelsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getHarnessThirdPartyModels(
        {
          providerId: req.providerId,
          ...(req.accountId ? { accountId: req.accountId } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            config: res?.config ? normalizeHarnessThirdPartyModelsConfig(res.config) : null,
          });
        },
      );
    });
  }

  /** 双向同步写回外部引擎原生第三方模型配置（Write-Only 凭据边界与错误二次脱敏，BUG 0160）。 */
  public saveHarnessThirdPartyModels(
    req: SaveHarnessThirdPartyModelsInput,
    nodeId?: string,
  ): Promise<SaveHarnessThirdPartyModelsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const secretValues = (req.providers ?? [])
      .map((p) => p.inlineToken ?? '')
      .filter((v) => v.trim().length > 0);
    return new Promise((resolve, reject) => {
      conn.config.saveHarnessThirdPartyModels(
        {
          providerId: req.providerId,
          ...(req.accountId ? { accountId: req.accountId } : {}),
          activeProviderId: req.activeProviderId ?? '',
          defaultModel: req.defaultModel ?? '',
          providers: (req.providers ?? []).map((p) => ({
            id: p.id,
            displayName: p.displayName ?? '',
            baseUrl: p.baseUrl ?? '',
            envKey: p.envKey ?? '',
            wireApi: p.wireApi ?? '',
            requiresOpenaiAuth: Boolean(p.requiresOpenaiAuth),
            inlineToken: p.inlineToken ?? '',
            clearInlineToken: Boolean(p.clearInlineToken),
          })),
          models: (req.models ?? []).map((m) => ({
            modelId: m.modelId,
            displayName: m.displayName ?? '',
            providerId: m.providerId ?? '',
            profileName: m.profileName ?? '',
            isDefault: Boolean(m.isDefault),
            reasoningEffort: m.reasoningEffort ?? '',
            description: m.description ?? '',
            contextWindow: m.contextWindow !== undefined ? String(m.contextWindow) : '0',
          })),
          ...(req.claudeSlots
            ? {
                claudeSlots: {
                  sonnetModel: req.claudeSlots.sonnetModel ?? '',
                  opusModel: req.claudeSlots.opusModel ?? '',
                  haikuModel: req.claudeSlots.haikuModel ?? '',
                  smallFastModel: req.claudeSlots.smallFastModel ?? '',
                  customModelOption: req.claudeSlots.customModelOption ?? '',
                  customModelOptionName: req.claudeSlots.customModelOptionName ?? '',
                },
              }
            : {}),
          authTokenEnvKey: req.authTokenEnvKey ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secretValues));
            return;
          }
          resolve({
            config: res?.config ? normalizeHarnessThirdPartyModelsConfig(res.config) : null,
          });
        },
      );
    });
  }

  /** 在本地标准模型目录缓存中检索与计算推荐映射候选（`design/0069`）。 */
  public searchModelCatalog(
    req: SearchModelCatalogInput,
    nodeId?: string,
  ): Promise<SearchModelCatalogResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.searchModelCatalog(
        {
          query: req?.query ?? '',
          hintProviderId: req?.hintProviderId ?? '',
          hintModelId: req?.hintModelId ?? '',
          ...(req?.limit !== undefined ? { limit: req.limit } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeSearchModelCatalogResponse(res));
        },
      );
    });
  }

  /** 聚合返回各引擎未识别上下文模型与已登记映射台账（`design/0069`）。 */
  public listModelRegistryOverview(
    nodeId?: string,
  ): Promise<ListModelRegistryOverviewResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.listModelRegistryOverview(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeListModelRegistryOverviewResponse(res));
        },
      );
    });
  }

  /** 新增或更新模型上下文/标准目录映射绑定（`design/0069`）。 */
  public upsertModelCatalogBinding(
    req: UpsertModelCatalogBindingInput,
    nodeId?: string,
  ): Promise<UpsertModelCatalogBindingResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.upsertModelCatalogBinding(
        {
          binding: {
            bindingId: req.bindingId ?? '',
            scopeProviderId: req.scopeProviderId ?? '',
            accountId: req.accountId ?? '',
            modelId: req.modelId,
            displayName: req.displayName ?? '',
            catalogRef: req.catalogRef ?? '',
            contextWindow: req.contextWindow !== undefined ? String(req.contextWindow) : '0',
          },
        },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            binding: res?.binding ? normalizeModelCatalogBinding(res.binding) : null,
          });
        },
      );
    });
  }

  /** 移除指定模型上下文/标准目录映射绑定（`design/0069`）。 */
  public deleteModelCatalogBinding(
    req: DeleteModelCatalogBindingInput,
    nodeId?: string,
  ): Promise<DeleteModelCatalogBindingResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.deleteModelCatalogBinding(
        { bindingId: req.bindingId },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({ deleted: Boolean(res?.deleted) });
        },
      );
    });
  }

  /** 探测当前节点宿主机操作系统/环境变量代理快照（`design/0089`）。 */
  public detectSystemProxy(
    req?: DetectSystemProxyInput,
    nodeId?: string,
  ): Promise<DetectSystemProxyResponseDto> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.detectSystemProxy(
        { forceRefresh: Boolean(req?.forceRefresh) },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            detected: normalizeDetectedSystemProxySnapshot(res?.detected),
          });
        },
      );
    });
  }

  /** 通过当前节点网络栈执行网络代理或草稿覆盖连通性测试（`design/0089`）。 */
  public testNetworkProxy(
    req?: TestNetworkProxyInput,
    nodeId?: string,
  ): Promise<TestNetworkProxyResponseDto> {
    const conn = this.pool.require('ConfigService', nodeId);
    const secrets = [req?.draftOverride?.password];
    const callTimeoutMs = Math.max(15_000, (req?.timeoutMs ?? 8_000) + 5_000);
    return new Promise((resolve, reject) => {
      conn.config.testNetworkProxy(
        {
          targetUrl: req?.targetUrl ?? '',
          ...(req?.draftOverride
            ? { draftOverride: toProtoNetworkProxyPatch(req.draftOverride) }
            : {}),
          ...(req?.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(callTimeoutMs),
        (err, res) => {
          if (err) {
            reject(redactGrpcError(err, secrets));
            return;
          }
          resolve(normalizeTestNetworkProxyResponse(res));
        },
      );
    });
  }
}

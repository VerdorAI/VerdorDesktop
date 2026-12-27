/**
 * `[Main]` 管理双自定义协议：`verdor-plugin://`（进程内插件静态资产特权协议）与 `verdor://`（操作系统公开魔术地址）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，严格保持双协议正交隔离：
 * - `verdor-plugin://` 仅注册为 Electron 进程内特权静态资产协议，严禁向操作系统注册为公开 URL Scheme；
 * - `verdor://` 为唯一向操作系统注册的公开自定义协议，经白名单解析与脱敏后安全分发。
 * 对应设计见 `spec/0005`、`design/0001` 与 `design/0047`。
 *
 * @packageDocumentation
 */

export {
  buildPluginSandboxCsp,
  clearAllPluginOriginBindings,
  clearPluginOriginBindingsForNode,
  DEFAULT_PLUGIN_ASSET_CHUNK_BYTES,
  parseVerdorPluginUrl,
  PLUGIN_PRIVILEGED_SCHEME,
  registerPluginOriginBinding,
  registerPluginProtocolHandler,
  registerPluginProtocolScheme,
  resolvePluginOriginBinding,
  SMALL_PLUGIN_ASSET_FAST_PATH_BYTES,
  updatePluginOriginPermissions,
  VERDOR_PLUGIN_SCHEME,
  type ParsedVerdorPluginUrl,
  type PluginOriginBinding,
  type RegisterPluginProtocolOptions,
} from './plugin-protocol';

export {
  DEFAULT_PLUGIN_ASSET_CACHE_MAX_BYTES,
  MAX_PLUGIN_ASSET_CHUNKED_BYTES,
  parseByteRangeHeader,
  PluginAssetDiskCache,
  type ParsedByteRangeResult,
  type PluginAssetCacheEntry,
  type PluginAssetDiskCacheOptions,
} from './plugin-asset-cache';

export {
  ARTIFACT_PRIVILEGED_SCHEME,
  buildArtifactCsp,
  buildVerdorArtifactUrl,
  createArtifactProtocolController,
  parseVerdorArtifactUrl,
  registerArtifactProtocolHandler,
  VERDOR_ARTIFACT_SCHEME,
  type ArtifactOriginBinding,
  type ArtifactProtocolController,
  type ArtifactProtocolDependencies,
  type ParsedVerdorArtifactUrl,
} from './artifact-protocol';

export {
  ArtifactDiskCache,
  DEFAULT_ARTIFACT_CACHE_MAX_BYTES,
  type ArtifactDiskCacheOptions,
  type ArtifactDiskCacheStats,
} from './artifact-cache';

export {
  registerVerdorPrivilegedSchemes,
  resetPrivilegedSchemesRegistrationForTest,
  VERDOR_PRIVILEGED_SCHEMES,
} from './register-schemes';

export {
  DeepLinkController,
  DEFAULT_PAIR_SECRET_TTL_MS,
  extractVerdorDeepLinkFromArgv,
  formatMaskedDirectPairCodePrefix,
  formatMaskedPairingCodePrefix,
  MAX_PENDING_DEEP_LINK_EVENTS,
  parseVerdorDeepLink,
  registerDeepLinkProtocolClient,
  VERDOR_DEEP_LINK_MAX_BYTES,
  VERDOR_DEEP_LINK_SCHEME,
  VERDOR_OAUTH_CALLBACK_URI,
  type DeepLinkControllerOptions,
  type DeepLinkLogger,
  type OAuthDeepLinkCallbackPayload,
  type ParsedVerdorDeepLink,
} from './deep-link';

/**
 * `[Main]` 多设备注册表、前置 SSRF 过滤与 ECDSA P-256 验签、智能选路编排器与单路代次切流围栏统一入口（`design/0082`）。
 *
 * @packageDocumentation
 */

export {
  BROWSER_SAFE_WINDOW_TIMEOUT_MS,
  CUTOVER_COOLDOWN_MS,
  CutoverFenceController,
  OLD_CHANNEL_DRAIN_CAP_MS,
  type CutoverFenceDeps,
  type CutoverResult,
  type ExecuteCutoverParams,
} from './cutover-fence';
export {
  computeDeterministicDeviceColor,
  DeviceRegistry,
  formatDeviceTransportLabel,
  LOCAL_DEFAULT_DEVICE_COLOR,
  PROFILE_TEMP_DEVICE_PREFIX,
  REMOTE_DEVICE_COLOR_IDS,
  type DeviceSlotRuntimeState,
  type LocalDeviceIdentity,
} from './device-registry';
export {
  buildDirectMetadataCanonicalPayload,
  classifyDirectEndpointKind,
  DEFAULT_DIRECT_META_MAX_CLOCK_SKEW_MS,
  DIRECT_META_SIGN_DOMAIN,
  DirectMetadataReplayGuard,
  DirectPairUriError,
  filterSafeDirectEndpoints,
  isSafeDirectEndpointAddr,
  MAX_SAFE_DIRECT_ENDPOINTS,
  MAX_SAFE_DIRECT_PORT,
  MIN_SAFE_DIRECT_PORT,
  parseAndCheckSafeDirectAddr,
  parseDirectPairUri,
  verifyDirectMetadataSignature,
  type FilterSafeDirectEndpointsOptions,
  type ParsedDirectPairUri,
  type VerifyDirectMetadataSignatureParams,
  type VerifyDirectMetadataSignatureResult,
} from './endpoint-verify';
export {
  CUSTOM_DIRECT_BUCKET_BUDGET_MS,
  dialOfflineDirectPair,
  isLocalNetworkPermissionError,
  isTlsCertFingerprintMismatchError,
  LAN_BUCKET_BUDGET_MS,
  LAN_STAGGER_GRACE_MS,
  PROMOTE_BACKOFF_SCHEDULE_MS,
  raceStaggeredRoutes,
  resolveRouteBucketOrder,
  RouteOrchestrator,
  TAILSCALE_BUCKET_BUDGET_MS,
  TAILSCALE_STAGGER_GRACE_MS,
  type DialedCandidateOutcome,
  type DialOfflineDirectPairParams,
  type DialOfflineDirectPairResult,
  type ManagedRouteContext,
  type ResolveRouteBucketOptions,
  type RouteBucketKind,
  type RouteOrchestratorDeps,
  type StaggeredRaceParams,
  type StaggeredRaceResult,
} from './route-orchestrator';

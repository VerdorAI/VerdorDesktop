/**
 * `[Main]` 提供本地 VerdorDaemon 路径解析、端点/二进制发现、首次按需下载验签及临时边车生命周期管理。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，依赖 `node:fs`、`node:os`、`node:crypto` 与
 * `node:child_process`，不得在 `preload` 或 `renderer` 进程导入。
 *
 * @packageDocumentation
 */

export {
  assertSocketPathWithinLimit,
  computeHostHash,
  detectMachineId,
  isSocketPathWithinLimit,
  MAX_SOCKET_PATH_BYTES,
  resolveVerdorPaths,
  type ResolvedVerdorPaths,
} from './paths';
export {
  findVerdorDaemonBinary,
  isRegularExecutableFile,
  readEndpointRecord,
  resolveManagedDaemonBinary,
  resolveProtoRootDir,
  type FindDaemonBinaryOptions,
} from './locator';
export {
  bootstrapLocalDaemon,
  commitStagedDaemonBinary,
  DEFAULT_ED25519_PUBKEY_B64,
  discardStagedDaemonBinary,
  normalizeHostArch,
  normalizeHostOs,
  parseEd25519PublicKey,
  stageManagedDaemonBinary,
  validateDaemonDownloadUrl,
  validateLocalDaemonBinaryCandidate,
  verifyPayloadIntegrity,
  type BootstrapLocalDaemonOptions,
  type DaemonCheckAsset,
  type DaemonCheckResponse,
  type DaemonDownloadProgress,
  type DaemonDownloadSource,
  type InstalledManagedDaemonResult,
  type ManagedDaemonManifest,
  type NormalizedDaemonArch,
  type NormalizedDaemonOs,
  type StagedManagedDaemonBinary,
} from './bootstrap';
export {
  createShortSidecarSocketDir,
  EphemeralSidecar,
  type EphemeralSidecarStartOptions,
} from './sidecar';

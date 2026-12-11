/**
 * `[Main]` 提供本地 VerdorDaemon 路径解析、端点/二进制发现、首次按需下载验签及临时边车生命周期管理。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，依赖 `node:fs`、`node:os`、`node:crypto` 与
 * `node:child_process`，不得在 `preload` 或 `renderer` 进程导入。
 * 对应设计见 `design/0001`、`design/0034`（本地托管 Daemon 引导安装与零依赖冷启动）、
 * `design/0036`、`spec/0002` 与 `research/0024`。
 *
 * ## 核心能力分组
 *
 * - **路径与 UDS 长度校验**：{@link resolveVerdorPaths}、{@link assertSocketPathWithinLimit}、
 *   {@link computeHostHash}、{@link detectMachineId}（遵循 UDS 104 字节上限与 `0700`/`0600` 权限）；
 * - **端点与二进制探测**：{@link findVerdorDaemonBinary}、{@link readEndpointRecord}、
 *   {@link resolveManagedDaemonBinary}、{@link resolveProtoRootDir}（拒绝符号链接）；
 * - **引导下载与 Ed25519 验签安装**：{@link bootstrapLocalDaemon}、{@link stageManagedDaemonBinary}、
 *   {@link commitStagedDaemonBinary}、{@link verifyPayloadIntegrity}；
 * - **临时边车生命周期**：{@link EphemeralSidecar}、{@link createShortSidecarSocketDir}
 *   （应用退出或切换节点时负责优雅停止与套接字目录回收）。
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
  isManagedDaemonBinaryPath,
  isRegularExecutableFile,
  readEndpointRecord,
  readManagedDaemonManifest,
  resolveManagedDaemonBinary,
  resolveProtoRootDir,
  type FindDaemonBinaryOptions,
  type ManagedDaemonManifestSummary,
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

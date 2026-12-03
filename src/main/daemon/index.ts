/**
 * `[Main]` 提供本地 ZephyrDaemon 路径解析、端点/二进制发现及临时边车子进程生命周期管理。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，依赖 `node:fs`、`node:os`、`node:crypto` 与
 * `node:child_process`，不得在 `preload` 或 `renderer` 进程导入。
 *
 * ## 核心能力分组
 *
 * - **路径与 UDS 安全长度校验**：{@link MAX_SOCKET_PATH_BYTES}、{@link ResolvedZephyrPaths}、
 *   {@link detectMachineId}、{@link computeHostHash}、{@link isSocketPathWithinLimit}、
 *   {@link assertSocketPathWithinLimit}、{@link resolveZephyrPaths}；
 * - **端点记录与资产发现**：{@link readEndpointRecord}、{@link findZephyrDaemonBinary}、
 *   {@link resolveProtoRootDir}；
 * - **隔离临时边车管理**：{@link createShortSidecarSocketDir}、{@link EphemeralSidecar}、
 *   {@link EphemeralSidecarStartOptions}。
 *
 * ## 安全与平台边界
 *
 * - {@link readEndpointRecord} 拒绝跟随任何符号链接（`lstatSync`），防止软链劫持；
 * - 所有 UDS 路径校验均按 UTF-8 字节数严格约束在 `< 100` 字节以内，以同时兼容 Linux
 *   （`108B`）与 macOS（`104B`）的 `sun_path` 内核长度限制；
 * - {@link EphemeralSidecar} 通过 `stdin` 管道生命周期绑定和 `SIGTERM`/`SIGKILL` 阶梯回收，
 *   保证测试与异常退出时不留孤儿边车进程或临时目录。
 *
 * @packageDocumentation
 */

export {
  assertSocketPathWithinLimit,
  computeHostHash,
  detectMachineId,
  isSocketPathWithinLimit,
  MAX_SOCKET_PATH_BYTES,
  resolveZephyrPaths,
  type ResolvedZephyrPaths,
} from './paths';
export {
  findZephyrDaemonBinary,
  readEndpointRecord,
  resolveProtoRootDir,
} from './locator';
export {
  createShortSidecarSocketDir,
  EphemeralSidecar,
  type EphemeralSidecarStartOptions,
} from './sidecar';

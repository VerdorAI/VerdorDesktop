/**
 * `[Main]` `~/.verdor` 路径解析、主机哈希计算与 UDS `sun_path` 安全上限校验模块。
 *
 * @remarks
 * 对应设计与规范见 `design/0001`、`design/0034` 与 `spec/0004`。
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ==============================
// 导出路径常量、类型与解析接口
// ==============================

/**
 * `[Main]` Unix Domain Socket `sun_path` 安全上限（UTF-8 字节数）。
 *
 * @remarks
 * 操作系统内核对 `sun_path` 长度限制严格（Linux 为 108 字节，macOS 为 104 字节，含结尾空字符）。
 * 为确保原子接管后缀（`.tmp.<pid>`）拼接后仍不会越界，Verdor 体系强制规定任何 UDS 路径
 * 必须严格小于 `100` UTF-8 字节。
 */
export const MAX_SOCKET_PATH_BYTES = 100;

/**
 * `[Main]` Windows Named Pipe 路径最大字符长度上限（Win32 API 规范上限为 256 字符）。
 */
export const MAX_NAMED_PIPE_PATH_CHARS = 256;

const WINDOWS_NAMED_PIPE_PREFIX = '\\\\.\\pipe\\';

/**
 * `[Main]` 判断路径是否为 Windows Named Pipe 格式（`\\.\pipe\...` 或 `//./pipe/...`）。
 */
export function isWindowsNamedPipePath(target: string): boolean {
  const trimmed = target.trim();
  return trimmed.startsWith(WINDOWS_NAMED_PIPE_PREFIX) || trimmed.startsWith('//./pipe/');
}

/**
 * `[Main]` 构造规范的 Windows Named Pipe 路径（`\\.\pipe\<name>`）。
 */
export function buildWindowsNamedPipePath(pipeName: string): string {
  return `${WINDOWS_NAMED_PIPE_PREFIX}${pipeName}`;
}

/**
 * `[Main]` 解析后的 `~/.verdor/daemon` 与 `~/.verdor/desktop` 目录及核心文件路径集合。
 */
export interface ResolvedVerdorPaths {
  /** 解析后的用户主目录绝对路径。 */
  homeDir: string;

  /** `~/.verdor` 根配置目录路径。 */
  verdorRootDir: string;

  /** `~/.verdor/bin` 本机统一托管的可执行内核目录路径（`0700`）。 */
  binDir: string;

  /** `~/.verdor/bin/verdor`（Windows 为 `verdor.exe`）托管本地内核二进制路径。 */
  managedDaemonBinFile: string;

  /** `~/.verdor/bin/daemon-manifest.json` 托管本地内核辅助元数据文件路径（`0600`）。 */
  managedDaemonManifestFile: string;

  /** `~/.verdor/daemon` 守护进程运行目录路径。 */
  daemonDir: string;

  /** 与 VerdorDaemon 对齐的 16 位小写十六进制主机哈希标识。 */
  hostHash: string;

  /** 当前主机专属运行目录（`~/.verdor/daemon/hosts/<hostHash>`）。 */
  hostDir: string;

  /** 常驻守护进程端点发现文件（`endpoint.json`）路径。 */
  endpointFile: string;

  /** 常驻守护进程实例锁文件（`daemon.lock`）路径。 */
  lockFile: string;

  /** 当前主机默认监听的本地 UDS 套接字路径（`d-<hostHash>.sock`）。 */
  defaultSocketPath: string;

  /** `~/.verdor/desktop` 桌面端非密持久化目录路径。 */
  desktopDir: string;

  /** 桌面端 UI 偏好设置文件（`preferences.json`）路径。 */
  desktopPreferencesFile: string;

  /** 桌面端远端节点地址配置列表文件（`profiles.json`）路径。 */
  desktopProfilesFile: string;

  /** 桌面端窗口几何状态文件（`window-state.json`）路径。 */
  desktopWindowStateFile: string;

  /** `~/.verdor/desktop/logs` 桌面主进程持久化日志目录路径（`0700`）。 */
  desktopLogsDir: string;

  /** `~/.verdor/desktop/logs/desktop.log` 桌面主进程日志文件绝对路径（`0600`）。 */
  desktopLogFile: string;
}

/**
 * `[Main]` 检测当前宿主的唯一机器标识，与 Go 侧 `detectMachineID` 算法保持一致。
 *
 * @remarks
 * 按以下优先级依次探测：
 * 1. Linux 系统依次读取 `/etc/machine-id` 与 `/var/lib/dbus/machine-id`；
 * 2. macOS（`darwin`）调用 `ioreg -rd1 -c IOPlatformExpertDevice` 提取 `IOPlatformUUID`；
 * 3. 若以上均不可用，回退为确定性格式 `${hostname}:${goos}:${goarch}`。
 *
 * @param hostnameOverride - 可选主机名覆盖值（仅在回退路径生效）；缺省或为空时读取 `os.hostname()`，最终回退为 `'localhost'`
 * @returns 规范化后的宿主机标识字符串
 */
export function detectMachineId(hostnameOverride?: string): string {
  // 1. Linux 平台优先读取 systemd / D-Bus machine-id 文件
  for (const candidate of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      const content = fs.readFileSync(candidate, 'utf8').trim();
      if (content.length > 0) {
        return content;
      }
    } catch {
      // 忽略缺失或无权限读取的候选文件
    }
  }

  // 2. macOS 通过 ioreg 提取硬件平台 UUID，确保跨重命名或网络切换的稳定性
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = IO_PLATFORM_UUID_RE.exec(out);
      if (match && match[1]) {
        const id = match[1].trim();
        if (id.length > 0) {
          return id;
        }
      }
    } catch {
      // ioreg 调用失败时降级至主机名回退策略
    }
  }

  // 3. 确定性兜底格式，对齐 Go runtime.GOOS / runtime.GOARCH 命名约定
  const hostname = (hostnameOverride ?? os.hostname() ?? 'localhost').trim() || 'localhost';
  const goos = mapNodePlatformToGoos(process.platform);
  const goarch = mapNodeArchToGoarch(process.arch);
  return `${hostname}:${goos}:${goarch}`;
}

/**
 * `[Main]` 计算 16 位小写十六进制 SHA-256 主机哈希（与 VerdorDaemon 的 `ComputeHostHash` 对齐）。
 *
 * @param machineId - 可选机器标识字符串；未传时调用 {@link detectMachineId} 自动探测，计算前会裁剪首尾空白
 * @returns 16 个字符的小写十六进制哈希摘要
 */
export function computeHostHash(machineId?: string): string {
  const effectiveId = (machineId ?? detectMachineId()).trim();
  return crypto.createHash('sha256').update(effectiveId, 'utf8').digest('hex').slice(0, 16);
}

/**
 * `[Main]` 检查指定 Unix Domain Socket 路径（连同可选接管后缀）是否严格小于 {@link MAX_SOCKET_PATH_BYTES}。
 *
 * @remarks
 * 按 UTF-8 字节数（`Buffer.byteLength`）而非 JavaScript UTF-16 字符数计算，以防止多字节中文用户名路径误判。
 *
 * @param socketPath - 待校验的 UDS 路径；空白字符串直接返回 `false`
 * @param reserveSuffix - 可选预留后缀（如 Daemon 原子接管后缀 `.tmp.9999999`），默认 `''`
 * @returns 路径非空且总 UTF-8 字节数严格小于 `100` 时返回 `true`，否则返回 `false`
 */
export function isSocketPathWithinLimit(socketPath: string, reserveSuffix = ''): boolean {
  const trimmed = socketPath.trim();
  if (!trimmed) {
    return false;
  }
  if (isWindowsNamedPipePath(trimmed)) {
    const pipeName = trimmed.startsWith(WINDOWS_NAMED_PIPE_PREFIX)
      ? trimmed.slice(WINDOWS_NAMED_PIPE_PREFIX.length)
      : trimmed.slice('//./pipe/'.length);
    return (
      pipeName.length > 0 &&
      !pipeName.includes('\\') &&
      !pipeName.includes('/') &&
      !pipeName.includes('..') &&
      trimmed.length <= MAX_NAMED_PIPE_PATH_CHARS
    );
  }
  return Buffer.byteLength(`${socketPath}${reserveSuffix}`, 'utf8') < MAX_SOCKET_PATH_BYTES;
}

/**
 * `[Main]` 断言 Unix Domain Socket 路径（含可选后缀）未达到或超过 {@link MAX_SOCKET_PATH_BYTES} 安全上限；
 * 若为 Windows Named Pipe 路径则按 {@link MAX_NAMED_PIPE_PATH_CHARS} 与合法管道名规则校验。
 *
 * @param socketPath - 待校验的 UDS 或 Windows Named Pipe 路径
 * @param reserveSuffix - 可选预留后缀，默认 `''`
 * @throws `Error` 当路径为空、格式非法或超出长度上限时抛出
 */
export function assertSocketPathWithinLimit(socketPath: string, reserveSuffix = ''): void {
  const trimmed = socketPath.trim();
  if (!trimmed) {
    throw new Error(`Unix socket path exceeds ${MAX_SOCKET_PATH_BYTES}-byte limit (0 bytes): ${socketPath}`);
  }
  if (isWindowsNamedPipePath(trimmed)) {
    if (!isSocketPathWithinLimit(trimmed)) {
      throw new Error(
        `Invalid Windows Named Pipe path (limit <= ${MAX_NAMED_PIPE_PATH_CHARS} chars): ${socketPath}`,
      );
    }
    return;
  }
  const effective = `${socketPath}${reserveSuffix}`;
  const byteLen = Buffer.byteLength(effective, 'utf8');
  if (byteLen >= MAX_SOCKET_PATH_BYTES) {
    throw new Error(
      `Unix socket path exceeds ${MAX_SOCKET_PATH_BYTES}-byte limit (${byteLen} bytes): ${socketPath}`,
    );
  }
}

/**
 * `[Main]` 纯内存计算并返回 `~/.verdor/daemon` 与 `~/.verdor/desktop` 相关完整路径集合。
 *
 * @remarks
 * 本函数仅执行路径拼接与哈希计算，**绝不会触碰或创建磁盘目录/文件**。
 *
 * @param options - 可选路径计算参数
 * @param options.homeDir - 覆盖主目录路径；缺省或空白时回退为 `os.homedir()`
 * @param options.machineId - 覆盖机器标识；缺省时由 {@link computeHostHash} 自动探测
 * @returns 完整解析后的路径映射对象 {@link ResolvedVerdorPaths}
 */
export function resolveVerdorPaths(options?: {
  homeDir?: string;
  machineId?: string;
}): ResolvedVerdorPaths {
  const homeDir = path.resolve(options?.homeDir?.trim() || os.homedir());
  const hostHash = computeHostHash(options?.machineId);
  const verdorRootDir = path.join(homeDir, '.verdor');
  const binDir = path.join(verdorRootDir, 'bin');
  const managedDaemonBinFile = path.join(
    binDir,
    process.platform === 'win32' ? 'verdor.exe' : 'verdor',
  );
  const managedDaemonManifestFile = path.join(binDir, 'daemon-manifest.json');
  const daemonDir = path.join(verdorRootDir, 'daemon');
  const hostDir = path.join(daemonDir, 'hosts', hostHash);
  const desktopDir = path.join(verdorRootDir, 'desktop');

  return {
    homeDir,
    verdorRootDir,
    binDir,
    managedDaemonBinFile,
    managedDaemonManifestFile,
    daemonDir,
    hostHash,
    hostDir,
    endpointFile: path.join(hostDir, 'endpoint.json'),
    lockFile: path.join(hostDir, 'daemon.lock'),
    defaultSocketPath:
      process.platform === 'win32'
        ? buildWindowsNamedPipePath(`verdor-d-${hostHash}`)
        : path.join(daemonDir, `d-${hostHash}.sock`),
    desktopDir,
    desktopPreferencesFile: path.join(desktopDir, 'preferences.json'),
    desktopProfilesFile: path.join(desktopDir, 'profiles.json'),
    desktopWindowStateFile: path.join(desktopDir, 'window-state.json'),
    desktopLogsDir: path.join(desktopDir, 'logs'),
    desktopLogFile: path.join(desktopDir, 'logs', 'desktop.log'),
  };
}

// ==============================
// 私有平台名与硬件 UUID 映射辅助
// ==============================

const IO_PLATFORM_UUID_RE = /"IOPlatformUUID"\s*=\s*"([^"]+)"/;

function mapNodePlatformToGoos(platform: NodeJS.Platform): string {
  switch (platform) {
    case 'win32':
      return 'windows';
    case 'darwin':
      return 'darwin';
    case 'linux':
      return 'linux';
    default:
      return platform;
  }
}

function mapNodeArchToGoarch(arch: string): string {
  switch (arch) {
    case 'x64':
      return 'amd64';
    case 'ia32':
      return '386';
    case 'arm64':
      return 'arm64';
    default:
      return arch;
  }
}

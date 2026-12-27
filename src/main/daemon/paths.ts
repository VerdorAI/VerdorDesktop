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
 * `[Main]` 解析后的 `~/.verdor/daemon`（或独立隔离根）与 `desktop` 目录及核心文件路径集合。
 */
export interface ResolvedVerdorPaths {
  /** 解析后的用户主目录绝对路径。 */
  homeDir: string;

  /** Verdor 根配置目录路径（生产态默认为 `~/.verdor`，隔离态为独立绝对路径）。 */
  verdorRootDir: string;

  /** 是否运行于非默认独立隔离根目录。 */
  readonly isIsolatedRoot: boolean;

  /** Unix 下因隔离根超长而派生的确定性短 UDS 目录；未触发短目录派生时为 `null`。 */
  readonly shortSocketDir: string | null;

  /** `<verdorRootDir>/bin` 本机统一托管的可执行内核目录路径（`0700`）。 */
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

  /** 桌面端非密多设备元数据文件（`devices.json`）路径。 */
  desktopDevicesFile: string;

  /** 桌面端 `safeStorage` 加密直连凭据文件（`direct_credentials.enc.json`）路径。 */
  desktopDirectCredentialsFile: string;

  /** 桌面端 `safeStorage` 加密代理认证凭据文件（`proxy_auth.enc.json`）路径（`design/0089`）。 */
  desktopProxyCredentialsFile: string;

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
 * `[Main]` 按 `design/0058 §二.4.2` 冻结的四步规范归一化路径，与 Go 侧 `CanonicalPathForHash` 字节级对齐。
 */
export function canonicalPathForHash(
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const trimmed = (rawPath ?? '').trim();
  if (!trimmed) {
    return '';
  }
  if (platform === 'win32') {
    if (process.platform === 'win32') {
      const resolved = resolveWithExistingAncestor(path.resolve(trimmed));
      return trimTrailingWindowsSep(resolved.replace(/\//g, '\\')).toLowerCase();
    }
    return trimTrailingWindowsSep(cleanWindowsPathCrossOs(trimmed)).toLowerCase();
  }
  let cleaned = path.resolve(trimmed);
  if (process.platform !== 'win32') {
    cleaned = resolveWithExistingAncestor(cleaned);
  }
  while (cleaned.length > 1 && cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

/**
 * `[Main]` 计算运行时根目录经 {@link canonicalPathForHash} 归一化后的 SHA-256 摘要，
 * 返回 8 字符（Windows Named Pipe 防撞）、12 字符（Unix 短 UDS）与 64 字符完整 hex。
 */
export function computeRootHash(
  rootDir: string,
  platform: NodeJS.Platform = process.platform,
): { readonly rootHash8: string; readonly rootHash12: string; readonly fullHex: string } {
  const canonical = canonicalPathForHash(rootDir, platform);
  const fullHex = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  return {
    rootHash8: fullHex.slice(0, 8),
    rootHash12: fullHex.slice(0, 12),
    fullHex,
  };
}

/**
 * `[Main]` 判断指定 Unix Domain Socket 路径是否同时满足原子接管与临时兄弟路径的 `< 100` UTF-8 字节预算：
 * - `utf8ByteLen(p + ".tmp.9999999") < 100`（即 `p <= 87` UTF-8 字节）；
 * - `utf8ByteLen(join(dirname(p), ".p01234567.s")) < 100`。
 */
export function fitsUnixSocketBudget(socketPath: string): boolean {
  const trimmed = (socketPath ?? '').trim();
  if (!trimmed) {
    return false;
  }
  const cleaned = path.posix.normalize(trimmed);
  if (Buffer.byteLength(cleaned, 'utf8') >= MAX_SOCKET_PATH_BYTES) {
    return false;
  }
  if (Buffer.byteLength(`${cleaned}.tmp.9999999`, 'utf8') >= MAX_SOCKET_PATH_BYTES) {
    return false;
  }
  const sibling = path.posix.join(path.posix.dirname(cleaned), '.p01234567.s');
  return Buffer.byteLength(sibling, 'utf8') < MAX_SOCKET_PATH_BYTES;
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
  verdorRootDir?: string;
  isolated?: boolean;
  machineId?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  uid?: number;
}): ResolvedVerdorPaths {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const rawHome = options?.homeDir?.trim() || os.homedir();
  const homeDir =
    platform === 'win32' && process.platform !== 'win32'
      ? cleanWindowsPathCrossOs(rawHome)
      : path.resolve(rawHome);
  const hostHash = computeHostHash(options?.machineId);
  const defaultRootDir = pathMod.join(homeDir, '.verdor');

  const explicitRoot = options?.verdorRootDir?.trim();
  const verdorRootDir = explicitRoot
    ? platform === 'win32' && process.platform !== 'win32'
      ? cleanWindowsPathCrossOs(explicitRoot)
      : path.resolve(explicitRoot)
    : defaultRootDir;

  const isDefaultRoot =
    canonicalPathForHash(verdorRootDir, platform) ===
    canonicalPathForHash(defaultRootDir, platform);
  const isIsolatedRoot = Boolean(options?.isolated) || !isDefaultRoot;
  const { rootHash8, rootHash12 } = computeRootHash(verdorRootDir, platform);

  const binDir = pathMod.join(verdorRootDir, 'bin');
  const managedDaemonBinFile = pathMod.join(
    binDir,
    platform === 'win32' ? 'verdor.exe' : 'verdor',
  );
  const managedDaemonManifestFile = pathMod.join(binDir, 'daemon-manifest.json');
  const daemonDir = pathMod.join(verdorRootDir, 'daemon');
  const hostDir = pathMod.join(daemonDir, 'hosts', hostHash);
  const desktopDir = pathMod.join(verdorRootDir, 'desktop');

  let defaultSocketPath: string;
  let shortSocketDir: string | null = null;
  if (platform === 'win32') {
    defaultSocketPath = isDefaultRoot
      ? buildWindowsNamedPipePath(`verdor-d-${hostHash}`)
      : buildWindowsNamedPipePath(`verdor-d-${hostHash}-${rootHash8}`);
  } else {
    const candidate = pathMod.join(daemonDir, `d-${hostHash}.sock`);
    if (!isIsolatedRoot || fitsUnixSocketBudget(candidate)) {
      defaultSocketPath = candidate;
    } else {
      const sockName = `d-${rootHash12}.sock`;
      shortSocketDir = resolveShortUnixRuntimeDir(platform, env, options?.uid, sockName);
      defaultSocketPath = pathMod.join(shortSocketDir, sockName);
    }
  }

  return {
    homeDir,
    verdorRootDir,
    isIsolatedRoot,
    shortSocketDir,
    binDir,
    managedDaemonBinFile,
    managedDaemonManifestFile,
    daemonDir,
    hostHash,
    hostDir,
    endpointFile: pathMod.join(hostDir, 'endpoint.json'),
    lockFile: pathMod.join(hostDir, 'daemon.lock'),
    defaultSocketPath,
    desktopDir,
    desktopPreferencesFile: pathMod.join(desktopDir, 'preferences.json'),
    desktopProfilesFile: pathMod.join(desktopDir, 'profiles.json'),
    desktopDevicesFile: pathMod.join(desktopDir, 'devices.json'),
    desktopDirectCredentialsFile: pathMod.join(desktopDir, 'direct_credentials.enc.json'),
    desktopProxyCredentialsFile: pathMod.join(desktopDir, 'proxy_auth.enc.json'),
    desktopWindowStateFile: pathMod.join(desktopDir, 'window-state.json'),
    desktopLogsDir: pathMod.join(desktopDir, 'logs'),
    desktopLogFile: pathMod.join(desktopDir, 'logs', 'desktop.log'),
  };
}

// ==============================
// 私有平台名、路径规范化与短 UDS 派生辅助
// ==============================

function resolveShortUnixRuntimeDir(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  uidOverride: number | undefined,
  sockName: string,
): string {
  const uid =
    typeof uidOverride === 'number' && Number.isInteger(uidOverride) && uidOverride >= 0
      ? uidOverride
      : typeof process.geteuid === 'function'
        ? process.geteuid()
        : typeof process.getuid === 'function'
          ? process.getuid()
          : 0;

  if (platform === 'linux') {
    const xdg = env.XDG_RUNTIME_DIR?.trim();
    if (xdg && xdg.startsWith('/')) {
      const xdgClean = path.posix.normalize(xdg);
      const vdDir = path.posix.join(xdgClean, 'vd');
      if (
        fitsUnixSocketBudget(path.posix.join(vdDir, sockName)) &&
        isValidExistingPrivateDir(xdgClean, uid) &&
        isMissingOrValidPrivateDir(vdDir, uid)
      ) {
        return vdDir;
      }
    }
  }

  const fallback = `/tmp/verdor-u${uid}`;
  if (!fitsUnixSocketBudget(path.posix.join(fallback, sockName))) {
    throw new Error(
      `Derived short Unix runtime dir ${fallback} cannot fit ${sockName} within <${MAX_SOCKET_PATH_BYTES} bytes`,
    );
  }
  return fallback;
}

function isValidExistingPrivateDir(dirPath: string, expectedUid: number): boolean {
  try {
    const st = fs.lstatSync(dirPath);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return false;
    }
    if (expectedUid !== 0 && st.uid !== expectedUid) {
      return false;
    }
    return (st.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function isMissingOrValidPrivateDir(dirPath: string, expectedUid: number): boolean {
  try {
    const st = fs.lstatSync(dirPath);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return false;
    }
    if (expectedUid !== 0 && st.uid !== expectedUid) {
      return false;
    }
    return (st.mode & 0o077) === 0;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

function resolveWithExistingAncestor(cleaned: string): string {
  try {
    return fs.realpathSync(cleaned);
  } catch {
    // 路径尚未创建，向上寻找最近已存在祖先再拼回尾部段
  }
  const tail: string[] = [];
  let cur = cleaned;
  while (true) {
    const parent = path.dirname(cur);
    if (parent === cur) {
      return cleaned;
    }
    tail.push(path.basename(cur));
    cur = parent;
    try {
      const resolvedAncestor = fs.realpathSync(cur);
      return path.join(resolvedAncestor, ...tail.reverse());
    } catch {
      // 继续向上查找
    }
  }
}

function cleanWindowsPathCrossOs(raw: string): string {
  const s = raw.trim().replace(/\//g, '\\');
  let prefix = '';
  let rest = s;
  if (/^[A-Za-z]:/.test(s)) {
    prefix = `${s.slice(0, 2)}\\`;
    rest = s.slice(2).replace(/^\\+/, '');
  } else if (s.startsWith('\\\\')) {
    prefix = '\\\\';
    rest = s.slice(2).replace(/^\\+/, '');
  }
  const stack: string[] = [];
  for (const seg of rest.split('\\')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return prefix ? `${prefix}${stack.join('\\')}` : stack.join('\\') || '.';
}

function trimTrailingWindowsSep(p: string): string {
  if (/^[A-Za-z]:\\?$/.test(p)) {
    return p.length === 2 ? `${p}\\` : p;
  }
  let out = p;
  while (out.length > 3 && out.endsWith('\\')) {
    out = out.slice(0, -1);
  }
  return out;
}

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

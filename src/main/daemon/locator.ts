/**
 * `[Main]` 本地 VerdorDaemon 端点记录读取（拒绝符号链接）与二进制/Proto 路径探测模块。
 *
 * @remarks
 * 对应设计与规范见 `design/0001`、`design/0034` 与 `spec/0004`。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EndpointRecord } from '../../shared/types';
import {
  IsolatedRuntimeGuardError,
  isPathInForbiddenRoots,
  resolveForbiddenLiveVerdorRoots,
} from '../app/runtime-isolation';
import { resolveVerdorPaths } from './paths';

// ==============================
// 导出端点读取、二进制定位与 Proto 路径解析
// ==============================

/**
 * `[Main]` 读取并校验 `daemon/hosts/<hostHash>/endpoint.json` 常驻守护进程端点记录。
 *
 * @remarks
 * 安全边界：内部使用 `fs.lstatSync` 检查文件类型，**明确拒绝跟随符号链接**，
 * 防止本地低权限符号链接劫持导致连接到非预期套接字。
 * - 若文件不存在（`ENOENT`），返回 `null`；
 * - 若路径为符号链接、非常规文件、JSON 非法或缺失 `daemon_id` / `daemon_epoch` / `transport` / `address`，抛出异常；
 * - 缺失 `schema_version` 时回退为 `1`，缺失 `pid` 或 `started_unix_ms` 时回退为 `0`。
 *
 * @param endpointFile - `endpoint.json` 文件绝对路径
 * @returns 解析并规范化后的 {@link EndpointRecord}，文件不存在时返回 `null`
 * @throws `Error` 当路径为符号链接、非常规文件、JSON 无效或核心字段缺失时抛出；系统 I/O 错误亦透传抛出
 */
export function readEndpointRecord(endpointFile: string): EndpointRecord | null {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(endpointFile);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return null;
    }
    throw err;
  }

  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing to follow symlink for endpoint file: ${endpointFile}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Endpoint path is not a regular file: ${endpointFile}`);
  }

  const raw = fs.readFileSync(endpointFile, 'utf8');
  const parsed = JSON.parse(raw) as Partial<EndpointRecord>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid endpoint.json payload in ${endpointFile}`);
  }
  if (!parsed.daemon_id || !parsed.daemon_epoch || !parsed.transport || !parsed.address) {
    throw new Error(`Incomplete endpoint.json record in ${endpointFile}`);
  }

  return {
    schema_version: typeof parsed.schema_version === 'number' ? parsed.schema_version : 1,
    daemon_id: String(parsed.daemon_id),
    daemon_epoch: String(parsed.daemon_epoch),
    pid: typeof parsed.pid === 'number' ? parsed.pid : 0,
    transport: String(parsed.transport),
    address: String(parsed.address),
    started_unix_ms: typeof parsed.started_unix_ms === 'number' ? parsed.started_unix_ms : 0,
  };
}

/**
 * `[Main]` {@link findVerdorDaemonBinary} 的可选定位参数。
 */
export interface FindDaemonBinaryOptions {
  /** 覆盖用户主目录（用于定位 `~/.verdor/bin/verdor(.exe)`，缺省取 `os.homedir()`）。 */
  readonly homeDir?: string;
  /** 显式指定 Verdor 运行时根目录（优先于 `homeDir/.verdor`）。 */
  readonly verdorRootDir?: string;
  /** 是否处于非打包开发/测试隔离态：隔离态下跳过系统 `PATH` 并屏蔽宿主机真实 `~/.verdor/bin/`。 */
  readonly isolated?: boolean;
  /** 宿主机真实线上 `~/.verdor` 规范路径黑名单（仅 `isolated === true` 时生效）。 */
  readonly forbiddenLiveVerdorRoots?: readonly string[];
  /** 隔离态下跳过探测同级开发源码仓 `../VerdorDaemon/bin/`（用于演练自动下载安装）。 */
  readonly skipDevRepoBinary?: boolean;
  /** 显式覆盖是否为打包运行态（打包态下不探测开发期同级仓 `../VerdorDaemon/bin`）。 */
  readonly isPackaged?: boolean;
  /** 覆盖环境变量（便于单元测试隔离 `VERDOR_DAEMON_BIN` 与 `PATH`）。 */
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * `[Main]` `~/.verdor/bin/daemon-manifest.json` 离线可读摘要。
 */
export interface ManagedDaemonManifestSummary {
  readonly version: string;
  readonly channel: string;
  readonly os: string;
  readonly arch: string;
  readonly sha256: string;
  readonly installedAt: string;
  readonly source?: 'online' | 'desktop_bundled';
  readonly binarySize?: number;
  readonly binaryMtimeMs?: number;
}

/**
 * `[Main]` 安全读取 `~/.verdor/bin/daemon-manifest.json` 托管内核清单摘要。
 *
 * @remarks
 * 严格使用 `fs.lstatSync` 拒绝符号链接与非常规文件；文件不存在、权限受限或 JSON 损坏时静默返回 `null`。
 */
export function readManagedDaemonManifest(
  manifestFile: string,
): ManagedDaemonManifestSummary | null {
  try {
    const stat = fs.lstatSync(manifestFile);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return null;
    }
    const raw = fs.readFileSync(manifestFile, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ManagedDaemonManifestSummary>;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const version = typeof parsed.version === 'string' ? parsed.version.trim() : '';
    if (!version) {
      return null;
    }
    return {
      version,
      channel: typeof parsed.channel === 'string' ? parsed.channel.trim() : '',
      os: typeof parsed.os === 'string' ? parsed.os.trim() : '',
      arch: typeof parsed.arch === 'string' ? parsed.arch.trim() : '',
      sha256: typeof parsed.sha256 === 'string' ? parsed.sha256.trim() : '',
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt.trim() : '',
      source:
        parsed.source === 'desktop_bundled' || parsed.source === 'online'
          ? parsed.source
          : undefined,
      binarySize: typeof parsed.binarySize === 'number' ? parsed.binarySize : undefined,
      binaryMtimeMs: typeof parsed.binaryMtimeMs === 'number' ? parsed.binaryMtimeMs : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * `[Main]` 判断候选可执行文件路径是否指向桌面端统一托管的 `~/.verdor/bin/verdor(.exe)`。
 */
export function isManagedDaemonBinaryPath(
  candidatePath: string,
  managedBinaryPath: string,
): boolean {
  const normCandidate = canonicalizePathForCompare(candidatePath);
  const normManaged = canonicalizePathForCompare(managedBinaryPath);
  return Boolean(normCandidate && normManaged && normCandidate === normManaged);
}

/**
 * `[Main]` 安全定位统一托管在 `~/.verdor/bin/verdor(.exe)` 的本地内核二进制。
 *
 * @remarks
 * 安全边界（`design/0036`）：
 * 依次对 `~/.verdor`、`~/.verdor/bin` 与目标文件执行 `fs.lstatSync`，**严格拒绝符号链接与非常规文件**，
 * 并在 Unix 平台校验 `X_OK` 执行权限位。
 *
 * @param homeDir - 可选主目录覆写，默认取 `os.homedir()`
 * @returns 校验为可执行常规文件的绝对路径；不存在或不安全时返回 `null`
 */
export function resolveManagedDaemonBinary(
  homeDir?: string,
  verdorRootDir?: string,
): string | null {
  const paths = resolveVerdorPaths({
    homeDir: homeDir?.trim() || os.homedir(),
    verdorRootDir: verdorRootDir?.trim() || undefined,
  });
  try {
    const rootStat = fs.lstatSync(paths.verdorRootDir);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      return null;
    }
    const dirStat = fs.lstatSync(paths.binDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return null;
    }
  } catch {
    return null;
  }
  return isRegularExecutableFile(paths.managedDaemonBinFile) ? paths.managedDaemonBinFile : null;
}

/**
 * `[Main]` 严格校验指定路径是否为非符号链接的可执行常规文件。
 */
export function isRegularExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.lstatSync(candidate);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return false;
    }
    if (process.platform === 'win32') {
      return true;
    }
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * `[Main]` 按固定优先级定位本地 `verdor` 守护进程可执行文件。
 *
 * @remarks
 * 查找优先级依次为（`design/0036`）：
 * 1. 环境变量 `VERDOR_DAEMON_BIN`；
 * 2. 调用方显式传入的 `extraCandidates`（如用户通过首次引导手选的本地程序）；
 * 3. 统一托管路径 `~/.verdor/bin/verdor(.exe)`（经 `fs.lstatSync` 严格拒绝符号链接与非常规文件）；
 * 4. 系统 `PATH` 环境变量目录（在 `win32` 下自动匹配 `verdor.exe`，其余平台校验 `X_OK` 执行权限）；
 * 5. 非打包开发态下的同级源码仓库 `../VerdorDaemon/bin/verdor(.exe)`。
 *
 * @param extraCandidates - 可选额外候选可执行文件路径列表，默认空数组
 * @param options - 可选主目录、打包态与环境变量覆写参数
 * @returns 首个校验为可执行常规文件的绝对路径；全部未命中时返回 `null`
 */
export function findVerdorDaemonBinary(
  extraCandidates: string[] = [],
  options: FindDaemonBinaryOptions = {},
): string | null {
  const env = options.env ?? process.env;
  const binName = process.platform === 'win32' ? 'verdor.exe' : 'verdor';
  const isolated = options.isolated === true;
  const allowLiveRuntime = (env.VERDOR_ALLOW_LIVE_RUNTIME || '').trim() === '1';
  // 若调用方显式传入 forbiddenLiveVerdorRoots（含由 runtime-isolation 裁决后的非空或空数组），严格以入参为准；
  // 防止宿主机终端残留 VERDOR_ALLOW_LIVE_RUNTIME=1 绕过隔离态护栏。
  const forbiddenRoots = isolated
    ? options.forbiddenLiveVerdorRoots !== undefined
      ? options.forbiddenLiveVerdorRoots
      : allowLiveRuntime
        ? []
        : resolveForbiddenLiveVerdorRoots()
    : [];

  const assertNotForbidden = (candidate: string, sourceLabel: string): void => {
    if (forbiddenRoots.length === 0) {
      return;
    }
    if (isPathInForbiddenRoots(candidate, forbiddenRoots)) {
      throw new IsolatedRuntimeGuardError(
        `开发/测试隔离态禁止复用宿主机线上 ~/.verdor 二进制（来源: ${sourceLabel}, 路径: ${candidate}）。请改为使用隔离目录或取消指向线上 ~/.verdor/bin。`,
      );
    }
  };

  const strictCandidates: string[] = [];
  const relaxedCandidates: string[] = [];

  if (env.VERDOR_DAEMON_BIN?.trim()) {
    const resolvedEnvBin = path.resolve(env.VERDOR_DAEMON_BIN.trim());
    assertNotForbidden(resolvedEnvBin, 'VERDOR_DAEMON_BIN');
    relaxedCandidates.push(resolvedEnvBin);
  }

  for (const extra of extraCandidates) {
    if (extra.trim()) {
      const resolvedExtra = path.resolve(extra.trim());
      assertNotForbidden(resolvedExtra, 'customDaemonBinPath');
      strictCandidates.push(resolvedExtra);
    }
  }

  // 1. 最高优先级：显式环境变量 VERDOR_DAEMON_BIN
  for (const candidate of relaxedCandidates) {
    if (isExecutableFile(candidate)) {
      assertNotForbidden(candidate, 'VERDOR_DAEMON_BIN');
      return candidate;
    }
  }

  // 2. 调用方显式候选（如用户手选文件，严格拒绝符号链接）
  const seen = new Set<string>(relaxedCandidates);
  for (const candidate of strictCandidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (isRegularExecutableFile(candidate)) {
      assertNotForbidden(candidate, 'customDaemonBinPath');
      return candidate;
    }
  }

  // 3. 统一托管路径 <verdorRootDir>/bin/verdor(.exe)（严格拒绝符号链接与非常规文件）
  const managed = resolveManagedDaemonBinary(options.homeDir, options.verdorRootDir);
  if (managed) {
    if (forbiddenRoots.length === 0 || !isPathInForbiddenRoots(managed, forbiddenRoots)) {
      return managed;
    }
  }

  // 4. 系统 PATH 环境变量目录（隔离态严格跳过系统 PATH，杜绝悄悄命中线上 ~/.verdor/bin 或全局旧版）
  const fallbackCandidates: string[] = [];
  if (!isolated) {
    const pathEnv = env.PATH || '';
    for (const segment of pathEnv.split(path.delimiter)) {
      if (segment.trim()) {
        fallbackCandidates.push(path.join(segment.trim(), binName));
      }
    }
  }

  // 5. 仅在非打包开发态下探测同级源码仓库 VerdorDaemon/bin（支持 VERDOR_ISOLATED_SKIP_DEV_REPO_BIN=1 跳过以演练下载）
  const packaged = options.isPackaged ?? detectElectronPackaged();
  const skipDevRepo =
    options.skipDevRepoBinary === true ||
    (isolated && (env.VERDOR_ISOLATED_SKIP_DEV_REPO_BIN || '').trim() === '1');
  if (!packaged && !skipDevRepo) {
    const baseDirs = [
      process.cwd(),
      path.resolve(__dirname, '../..'),
      path.resolve(__dirname, '../../..'),
      path.resolve(__dirname, '../../../..'),
    ];
    for (const base of baseDirs) {
      fallbackCandidates.push(path.resolve(base, '../VerdorDaemon/bin', binName));
      fallbackCandidates.push(path.resolve(base, 'VerdorDaemon/bin', binName));
    }
  }

  for (const candidate of fallbackCandidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (forbiddenRoots.length > 0 && isPathInForbiddenRoots(candidate, forbiddenRoots)) {
      continue;
    }
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * `[Main]` 解析包含 `verdor/core/v1/*.proto` 定义的 `proto/` 根目录。
 *
 * @remarks
 * 依次检查显式入参目录、各级向上相对路径、`process.cwd()/proto` 以及打包应用资源目录
 * `process.resourcesPath/proto`，并以 `verdor/core/v1/node.proto` 是否存在作为命中判据。
 *
 * @param explicitDir - 可选显式指定的 `proto/` 根目录
 * @returns 首个包含有效 `verdor/core/v1/node.proto` 的目录绝对路径
 * @throws `Error` 当全部候选路径均未找到 `verdor/core/v1/node.proto` 时抛出
 */
export function resolveProtoRootDir(explicitDir?: string): string {
  const candidates: string[] = [];
  if (explicitDir?.trim()) {
    candidates.push(path.resolve(explicitDir.trim()));
  }
  candidates.push(
    path.resolve(__dirname, '../../../proto'),
    path.resolve(__dirname, '../../proto'),
    path.resolve(__dirname, '../proto'),
    path.resolve(process.cwd(), 'proto'),
  );
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    candidates.push(path.join(process.resourcesPath, 'proto'));
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (fs.existsSync(path.join(candidate, 'verdor/core/v1/node.proto'))) {
      return candidate;
    }
  }
  throw new Error(
    `Unable to locate verdor.core.v1 proto directory (checked: ${candidates.join(', ')})`,
  );
}

// ==============================
// 私有可执行权限与打包态判定辅助
// ==============================

function detectElectronPackaged(): boolean {
  const proc = process as NodeJS.Process & { defaultApp?: boolean };
  if (proc.defaultApp) {
    return false;
  }
  const resPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  return resPath.length > 0 && fs.existsSync(path.join(resPath, 'app.asar'));
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) {
      return false;
    }
    // Windows 下文件可执行性由扩展名决定，不适用 POSIX X_OK 权限位校验
    if (process.platform === 'win32') {
      return true;
    }
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function canonicalizePathForCompare(rawPath: string): string {
  const trimmed = (rawPath ?? '').trim();
  if (!trimmed) {
    return '';
  }
  let resolved: string;
  try {
    resolved = fs.realpathSync(trimmed);
  } catch {
    resolved = path.resolve(trimmed);
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

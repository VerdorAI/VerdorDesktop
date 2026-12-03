import fs from 'node:fs';
import path from 'node:path';
import type { EndpointRecord } from '../../shared/types';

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
 * `[Main]` 按固定优先级定位本地 `zephyr` 守护进程可执行文件。
 *
 * @remarks
 * 查找优先级依次为：
 * 1. 环境变量 `VERDOR_DAEMON_BIN` 与 `ZEPHYR_DAEMON_BIN`；
 * 2. 调用方显式传入的 `extraCandidates`；
 * 3. 基于当前工作目录与源码/打包目录相对定位的同级仓库 `VerdorDaemon/bin` 或 `ZephyrDaemon/bin`；
 * 4. 系统 `PATH` 环境变量目录（在 `win32` 下自动匹配 `zephyr.exe`，其余平台校验 `X_OK` 执行权限）。
 *
 * @param extraCandidates - 可选额外候选可执行文件路径列表，默认空数组
 * @returns 首个校验为可执行常规文件的绝对路径；全部未命中时返回 `null`
 */
export function findZephyrDaemonBinary(extraCandidates: string[] = []): string | null {
  const binName = process.platform === 'win32' ? 'zephyr.exe' : 'zephyr';
  const candidates: string[] = [];

  if (process.env.VERDOR_DAEMON_BIN?.trim()) {
    candidates.push(path.resolve(process.env.VERDOR_DAEMON_BIN.trim()));
  }
  if (process.env.ZEPHYR_DAEMON_BIN?.trim()) {
    candidates.push(path.resolve(process.env.ZEPHYR_DAEMON_BIN.trim()));
  }

  for (const extra of extraCandidates) {
    if (extra.trim()) {
      candidates.push(path.resolve(extra.trim()));
    }
  }

  // 兼顾未打包源码态（src/main/daemon）与打包产物态（dist/main）的同级仓库二进制探测目录
  const baseDirs = [
    process.cwd(),
    path.resolve(__dirname, '../..'),
    path.resolve(__dirname, '../../..'),
    path.resolve(__dirname, '../../../..'),
  ];
  for (const base of baseDirs) {
    candidates.push(path.resolve(base, '../VerdorDaemon/bin', binName));
    candidates.push(path.resolve(base, 'VerdorDaemon/bin', binName));
    candidates.push(path.resolve(base, '../ZephyrDaemon/bin', binName));
    candidates.push(path.resolve(base, 'ZephyrDaemon/bin', binName));
  }

  // 遍历系统 PATH 环境变量中的可执行目录
  const pathEnv = process.env.PATH || '';
  for (const segment of pathEnv.split(path.delimiter)) {
    if (segment.trim()) {
      candidates.push(path.join(segment.trim(), binName));
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * `[Main]` 解析包含 `zephyr/core/v1/*.proto` 定义的 `proto/` 根目录。
 *
 * @remarks
 * 依次检查显式入参目录、各级向上相对路径、`process.cwd()/proto` 以及打包应用资源目录
 * `process.resourcesPath/proto`，并以 `zephyr/core/v1/node.proto` 是否存在作为命中判据。
 *
 * @param explicitDir - 可选显式指定的 `proto/` 根目录
 * @returns 首个包含有效 `zephyr/core/v1/node.proto` 的目录绝对路径
 * @throws `Error` 当全部候选路径均未找到 `zephyr/core/v1/node.proto` 时抛出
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
    if (fs.existsSync(path.join(candidate, 'zephyr/core/v1/node.proto'))) {
      return candidate;
    }
  }
  throw new Error(
    `Unable to locate zephyr.core.v1 proto directory (checked: ${candidates.join(', ')})`,
  );
}

// ==============================
// 私有可执行权限检查辅助
// ==============================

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

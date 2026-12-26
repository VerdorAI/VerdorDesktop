/**
 * `[Main]` 本地系统外壳（打开默认应用 / 文件管理器定位）安全 IPC 处理器（`BUG 0172`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，严守以下安全底线：
 * 1. **零命令注入 & 零应用列表枚举**：仅调用 Electron 原生 `shell.openPath` 与 `shell.showItemInFolder`，
 *    严禁调用 `child_process` 拼接命令，严禁枚举系统已安装应用列表；
 * 2. **严格物理路径白名单校验**：拒绝空串、NUL/控制字符、任意 URL Scheme、相对路径、Windows 网络 UNC 路径
 *    及守护进程虚拟投影目录（`~/.verdor/daemon/p/<hash>`），并在调用系统 API 前以 `lstat` 核实目标存在；
 * 3. **显式判错与远端隔离**：Electron `shell.openPath` 失败时返回非空错误字符串而非 reject，本层强制转为
 *    带稳定错误码前缀的异常抛回渲染层；连接远端节点时拒绝误操作本机路径。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { WindowManager } from '../app';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs } from './node-scope';

// ==============================
// 导出稳定错误码常量与依赖注入契约
// ==============================

/** 主进程本地外壳校验与调用抛出的稳定机器可读错误码前缀。 */
export const LOCAL_SHELL_ERROR_CODES = {
  invalidPath: 'LOCAL_PATH_INVALID',
  virtualProjection: 'LOCAL_PATH_VIRTUAL_PROJECTION',
  notFound: 'LOCAL_PATH_NOT_FOUND',
  permissionDenied: 'LOCAL_PATH_PERMISSION_DENIED',
  isDirectory: 'LOCAL_PATH_IS_DIRECTORY',
  noDefaultApp: 'LOCAL_PATH_NO_DEFAULT_APP',
  openFailed: 'LOCAL_PATH_OPEN_FAILED',
  remoteUnavailable: 'LOCAL_PATH_REMOTE_UNAVAILABLE',
} as const;

/** 可注入的本地路径校验上下文选项（便于跨平台单测覆盖 POSIX 与 Windows 规则）。 */
export interface LocalPathValidationOptions {
  /** 目标宿主平台（默认 `process.platform`）。 */
  readonly platform?: NodeJS.Platform;
  /** 用户主目录路径（默认 `os.homedir()`）。 */
  readonly homeDir?: string;
  /** 可选自定义幽篁数据目录（如 `VERDOR_DATA_DIR` / `VERDOR_HOME`）。 */
  readonly verdorDataDirs?: readonly string[];
}

/** 可注入的文件系统与 Electron `shell` 依赖契约。 */
export interface LocalShellActionDeps extends LocalPathValidationOptions {
  /** 查询当前是否已连接远端非本机节点（命中时阻断本机 Shell 动作）。 */
  readonly isRemoteConnected?: () => boolean;
  /** `fs.promises.lstat` 实现（默认 Node 原生实现）。 */
  readonly lstat?: (target: string) => Promise<Pick<fs.Stats, 'isDirectory' | 'isSymbolicLink'>>;
  /** `fs.promises.stat` 实现（用于解析软链目标，默认 Node 原生实现）。 */
  readonly stat?: (target: string) => Promise<Pick<fs.Stats, 'isDirectory'>>;
  /** Electron `shell.openPath` 实现（失败时返回非空错误字符串）。 */
  readonly openPath?: (target: string) => Promise<string>;
  /** Electron `shell.showItemInFolder` 实现。 */
  readonly showItemInFolder?: (target: string) => void;
}

// ==============================
// 私有安全校验辅助函数
// ==============================

const WINDOWS_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_EXTENDED_DRIVE_ABS_RE = /^\\\\\?\\[A-Za-z]:\\/;
const URL_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const EXPLICIT_SCHEME_RE =
  /^(?:file|http|https|smb|afp|ftp|sftp|verdor|javascript|data|mailto):/i;
const VIRTUAL_PROJECTION_GENERIC_RE =
  /(?:^|[\\/])\.verdor[\\/]daemon[\\/]p[\\/][^\\/]+(?:$|[\\/])/i;

function createShellError(code: string, message: string): Error {
  return new Error(`[${code}] ${message}`);
}

function getDefaultVerdorDataDirs(homeDir: string): string[] {
  const dirs: string[] = [];
  const envHome = process.env.VERDOR_HOME?.trim();
  const envDataDir = process.env.VERDOR_DATA_DIR?.trim();
  if (envHome) dirs.push(envHome);
  if (envDataDir) dirs.push(envDataDir);
  if (homeDir) dirs.push(path.join(homeDir, '.verdor'));
  return dirs;
}

function isInsideVirtualProjectionDir(
  normalizedPath: string,
  options: LocalPathValidationOptions,
): boolean {
  if (VIRTUAL_PROJECTION_GENERIC_RE.test(normalizedPath)) {
    return true;
  }

  const platform = options.platform ?? process.platform;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const homeDir = options.homeDir ?? os.homedir();
  const dataDirs = options.verdorDataDirs ?? getDefaultVerdorDataDirs(homeDir);
  const comparableTarget = platform === 'win32' ? normalizedPath.toLowerCase() : normalizedPath;

  for (const base of dataDirs) {
    if (!base.trim()) continue;
    const projRoot = pathMod.normalize(pathMod.join(base, 'daemon', 'p'));
    const comparableRoot = platform === 'win32' ? projRoot.toLowerCase() : projRoot;
    const sep = platform === 'win32' ? '\\' : '/';
    if (comparableTarget === comparableRoot || comparableTarget.startsWith(`${comparableRoot}${sep}`)) {
      return true;
    }
  }
  return false;
}

function classifyFsError(err: unknown): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return createShellError(LOCAL_SHELL_ERROR_CODES.notFound, '文件或文件夹已移动或不存在');
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return createShellError(LOCAL_SHELL_ERROR_CODES.permissionDenied, '当前没有访问该路径的权限');
  }
  return createShellError(LOCAL_SHELL_ERROR_CODES.openFailed, '无法访问目标本地路径');
}

// ==============================
// 导出路径校验、安全执行与 IPC 注册入口
// ==============================

/**
 * `[Main]` 严格校验并规范化待交由操作系统打开或定位的本机绝对物理路径。
 *
 * @param rawPath - 渲染层传入的原始路径字符串
 * @param options - 可选平台与数据目录覆盖项
 * @returns 规范化后的本机绝对物理路径（Windows 自动统一反斜杠以兼容资源管理器）
 */
export function validateAndNormalizeLocalPath(
  rawPath: unknown,
  options: LocalPathValidationOptions = {},
): string {
  if (typeof rawPath !== 'string') {
    throw createShellError(LOCAL_SHELL_ERROR_CODES.invalidPath, '路径参数不能为空');
  }

  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw createShellError(LOCAL_SHELL_ERROR_CODES.invalidPath, '路径参数不能为空');
  }
  if (trimmed.includes('\0') || trimmed.includes('\r') || trimmed.includes('\n')) {
    throw createShellError(LOCAL_SHELL_ERROR_CODES.invalidPath, '路径包含非法控制字符');
  }

  // 显式拒绝各类 URL Scheme（先排除 Windows 盘符，避免误杀 C:\ 或 D:/）
  const isWindowsDrive = WINDOWS_DRIVE_ABS_RE.test(trimmed) || WINDOWS_EXTENDED_DRIVE_ABS_RE.test(trimmed);
  if (!isWindowsDrive && (URL_SCHEME_RE.test(trimmed) || EXPLICIT_SCHEME_RE.test(trimmed))) {
    throw createShellError(LOCAL_SHELL_ERROR_CODES.invalidPath, '不允许通过本地文件通道打开 URL 协议');
  }

  const platform = options.platform ?? process.platform;
  let normalized: string;
  if (platform === 'win32') {
    // Windows 仅允许本机盘符绝对路径，拒绝普通网络 UNC 路径（\\host\share）防止 SMB/NTLM 凭据外泄
    if (!isWindowsDrive) {
      throw createShellError(LOCAL_SHELL_ERROR_CODES.invalidPath, '仅支持本机盘符绝对路径');
    }
    normalized = path.win32.normalize(trimmed);
  } else {
    if (!path.posix.isAbsolute(trimmed)) {
      throw createShellError(LOCAL_SHELL_ERROR_CODES.invalidPath, '仅支持本机绝对路径');
    }
    normalized = path.posix.normalize(trimmed);
  }

  if (isInsideVirtualProjectionDir(normalized, options)) {
    throw createShellError(
      LOCAL_SHELL_ERROR_CODES.virtualProjection,
      '不允许直接打开内部投影路径，请使用真实物理路径',
    );
  }

  return normalized;
}

/**
 * `[Main]` 安全使用操作系统默认关联应用打开指定本机物理文件。
 */
export async function openLocalPath(
  rawPath: unknown,
  deps: LocalShellActionDeps = {},
): Promise<void> {
  if (deps.isRemoteConnected?.()) {
    throw createShellError(
      LOCAL_SHELL_ERROR_CODES.remoteUnavailable,
      '当前连接的是远端设备，无法在本机打开文件',
    );
  }

  const normalized = validateAndNormalizeLocalPath(rawPath, deps);
  const lstatFn = deps.lstat ?? ((target: string) => fs.promises.lstat(target));
  const statFn = deps.stat ?? ((target: string) => fs.promises.stat(target));

  let info: Pick<fs.Stats, 'isDirectory' | 'isSymbolicLink'>;
  try {
    info = await lstatFn(normalized);
  } catch (err) {
    throw classifyFsError(err);
  }

  if (info.isSymbolicLink()) {
    try {
      const targetInfo = await statFn(normalized);
      if (targetInfo.isDirectory()) {
        throw createShellError(LOCAL_SHELL_ERROR_CODES.isDirectory, '目录请使用文件管理器显示');
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith(`[${LOCAL_SHELL_ERROR_CODES.isDirectory}]`)) {
        throw err;
      }
      throw classifyFsError(err);
    }
  } else if (info.isDirectory()) {
    throw createShellError(LOCAL_SHELL_ERROR_CODES.isDirectory, '目录请使用文件管理器显示');
  }

  const openPathFn = deps.openPath ?? ((target: string) => shell.openPath(target));
  const errMessage = await openPathFn(normalized);
  if (typeof errMessage === 'string' && errMessage.trim().length > 0) {
    const lower = errMessage.toLowerCase();
    if (
      lower.includes('no application') ||
      lower.includes('associated') ||
      lower.includes('not associated')
    ) {
      throw createShellError(
        LOCAL_SHELL_ERROR_CODES.noDefaultApp,
        '无法使用系统默认应用打开该文件，请确认已关联可用程序',
      );
    }
    throw createShellError(
      LOCAL_SHELL_ERROR_CODES.openFailed,
      '无法使用系统默认应用打开该文件，请确认已关联可用程序',
    );
  }
}

/**
 * `[Main]` 安全在系统文件管理器中显示并定位指定本机物理文件或文件夹。
 */
export async function showLocalItemInFolder(
  rawPath: unknown,
  deps: LocalShellActionDeps = {},
): Promise<void> {
  if (deps.isRemoteConnected?.()) {
    throw createShellError(
      LOCAL_SHELL_ERROR_CODES.remoteUnavailable,
      '当前连接的是远端设备，无法在本机文件管理器中显示',
    );
  }

  const normalized = validateAndNormalizeLocalPath(rawPath, deps);
  const lstatFn = deps.lstat ?? ((target: string) => fs.promises.lstat(target));

  try {
    await lstatFn(normalized);
  } catch (err) {
    throw classifyFsError(err);
  }

  const showFn = deps.showItemInFolder ?? ((target: string) => shell.showItemInFolder(target));
  showFn(normalized);
}

/**
 * `[Main]` 注册本地系统外壳打开与文件管理器定位 IPC 处理器（仅接受受管主窗口主帧调用，并支持按 `nodeId` 定向校验是否本机直连）。
 */
export function registerShellIpc(
  manager: ConnectionManager,
  windows?: WindowManager,
): readonly string[] {
  const assertMainWindowMainFrame = (event: IpcMainInvokeEvent): void => {
    if (!windows) return;
    const contents = windows.getMainWindow()?.webContents;
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) {
      throw createShellError(
        LOCAL_SHELL_ERROR_CODES.permissionDenied,
        '仅主窗口主帧可调用本地系统文件操作',
      );
    }
  };

  // 严格与前端 useCanOpenLocalFiles 保持一致：仅在目标节点为已连本机直连守护进程时放行，
  // 消除多设备跨节点与远端重连过渡期的 TOCTOU 窗口。
  const isRemoteOrNonLocal = (nodeId?: string): boolean => {
    const trimmed = (nodeId ?? '').trim();
    if (trimmed && trimmed !== 'default' && typeof manager.listDevices === 'function') {
      const devices = manager.listDevices();
      if (Array.isArray(devices) && devices.length > 0) {
        const matched = devices.find(
          (d) => d.deviceId === trimmed || d.daemonId === trimmed,
        );
        if (matched) {
          return matched.status !== 'connected' || matched.isLocalTransport !== true;
        }
        const state = manager.getState();
        if (state.handshake?.daemonId !== trimmed) {
          return true;
        }
      }
    }
    const state = manager.getState();
    return state.status !== 'connected' || state.isLocalTransport !== true;
  };

  ipcMain.handle(IPC_INVOKE.shellOpenPath, (event: IpcMainInvokeEvent, ...rawArgs: unknown[]) => {
    assertMainWindowMainFrame(event);
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    return openLocalPath(args[0], {
      isRemoteConnected: () => isRemoteOrNonLocal(nodeId),
    });
  });
  ipcMain.handle(
    IPC_INVOKE.shellShowItemInFolder,
    (event: IpcMainInvokeEvent, ...rawArgs: unknown[]) => {
      assertMainWindowMainFrame(event);
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return showLocalItemInFolder(args[0], {
        isRemoteConnected: () => isRemoteOrNonLocal(nodeId),
      });
    },
  );

  return [IPC_INVOKE.shellOpenPath, IPC_INVOKE.shellShowItemInFolder];
}

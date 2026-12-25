/**
 * `[Renderer]` 本地文件「使用系统默认应用打开」与「在文件管理器中显示」共享逻辑模块（`BUG 0172`）。
 *
 * @remarks
 * 本模块作为渲染层全部本地文件外壳操作的唯一真源：
 * - 严格通过 `@/platform`（{@link getVerdorClient} / {@link getPlatformCapabilities}）调用底层能力，
 *   绝不直接访问 `window.verdor`；
 * - 统一以 `capabilities.canOpenLocalPath && connection.isLocalTransport === true` 判定可见性，
 *   纯 Web SPA 与远端节点下自动返回 `false` 隐藏入口（遵守 `spec/0007` 零置灰死按钮红线）；
 * - 统一将工作区相对路径、`baseDir` 相对路径、多仓别名路径及外部绝对路径规范解析为真实物理路径，
 *   并在客户端侧提前拦阻非法/相对/虚拟投影路径（主进程 `shell.ipc.ts` 亦做二次兜底校验）。
 */

import type { HostPlatform } from '@shared/contracts/desktop-api';
import { getPlatformCapabilities, getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出平台检测与合规中文文案
// ==============================

const WINDOWS_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_EXTENDED_DRIVE_ABS_RE = /^\\\\\?\\[A-Za-z]:\\/;
const URL_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const VIRTUAL_PROJECTION_RE = /(?:^|[\\/])\.verdor[\\/]daemon[\\/]p[\\/][^\\/]+(?:$|[\\/])/i;

/**
 * 精准识别当前渲染器所处桌面宿主操作系统（优先读取 Preload 注入的 `hostPlatform`）。
 */
export function detectHostPlatform(): HostPlatform {
  const client = getVerdorClient();
  if (
    client.hostPlatform === 'darwin' ||
    client.hostPlatform === 'win32' ||
    client.hostPlatform === 'linux'
  ) {
    return client.hostPlatform;
  }

  if (typeof navigator === 'undefined') return 'unknown';
  const navPlatform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    '';
  if (/mac|iphone|ipad|ipod/i.test(navPlatform)) return 'darwin';
  if (/win/i.test(navPlatform)) return 'win32';
  if (/linux|x11/i.test(navPlatform)) return 'linux';
  return 'unknown';
}

/**
 * 按操作系统返回符合自然习惯的「在文件管理器中显示」菜单文案。
 */
export function getRevealInFileManagerLabel(platform: HostPlatform = detectHostPlatform()): string {
  switch (platform) {
    case 'darwin':
      return '在 Finder 中显示';
    case 'win32':
      return '在文件资源管理器中显示';
    default:
      return '在文件管理器中显示';
  }
}

/**
 * 订阅目标设备是否允许展示并执行本机文件打开/定位操作。
 *
 * @remarks
 * 仅在 Electron 桌面运行时（`canOpenLocalPath === true`）且目标节点（缺省为当前 `focusedNodeId`）
 * 归属于本机直接管道/套接字传输（`isLocalTransport === true`）时返回 `true`；
 * 多活池中即便本机也在线，传入远端设备 `nodeId` 时严格返回 `false`，彻底杜绝在远端文件上误露本机 Finder 入口。
 */
export function useCanOpenLocalFiles(nodeId?: string | null): boolean {
  const isLocalConnected = useConnectionStore((s) => {
    const explicit = (nodeId ?? '').trim();
    const targetId = explicit || (s.focusedNodeId ?? s.activeNodeId ?? '').trim();
    if (s.devices.length > 0) {
      if (!targetId) return false;
      const dev = s.devicesById[targetId];
      return Boolean(dev && dev.status === 'connected' && dev.isLocalTransport === true);
    }
    if (explicit && s.activeNodeId && explicit !== s.activeNodeId) {
      return false;
    }
    return s.connection.status === 'connected' && s.connection.isLocalTransport === true;
  });
  return getPlatformCapabilities().canOpenLocalPath && isLocalConnected;
}

/**
 * 非 Hook 场景下同步查询指定节点（缺省取当前 `focusedNodeId`）是否允许执行本机文件打开/定位操作。
 */
export function canOpenLocalFilesNow(nodeId?: string | null): boolean {
  if (!getPlatformCapabilities().canOpenLocalPath) return false;
  return useConnectionStore.getState().isNodeLocalTransport(nodeId);
}

// ==============================
// 导出物理路径规范解析纯函数
// ==============================

/** 已知多仓挂载条目精简结构（用于按 `mountAlias/...` 还原真实物理根）。 */
export interface PhysicalMountMapping {
  readonly mountAlias?: string;
  readonly activeTargetPath?: string;
  readonly originRootPath?: string;
}

/** 解析本机真实物理绝对路径所需的上下文参数。 */
export interface ResolvePhysicalLocalPathParams {
  /** 目标路径（可为绝对路径、工作区相对路径、或相对 `baseDir` 的路径）。 */
  readonly filePath: string | null | undefined;
  /** 可选所属工作区物理根目录。 */
  readonly workspaceRoot?: string | null;
  /** 可选文档基准目录（绝对路径或相对 `workspaceRoot` 的子目录）。 */
  readonly baseDir?: string | null;
  /** 可选会话多仓挂载列表，用于将 `mountAlias/sub/file` 精确还原为物理路径。 */
  readonly mounts?: readonly PhysicalMountMapping[];
}

function isAbsolutePhysicalPath(raw: string): boolean {
  if (!raw) return false;
  if (raw.startsWith('/')) return true;
  return WINDOWS_DRIVE_ABS_RE.test(raw) || WINDOWS_EXTENDED_DRIVE_ABS_RE.test(raw);
}

function normalizePosixSegments(input: string): string {
  const isAbs = input.startsWith('/');
  const parts = input.split('/');
  const stack: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!isAbs) {
        stack.push('..');
      }
      continue;
    }
    stack.push(seg);
  }
  return `${isAbs ? '/' : ''}${stack.join('/')}`;
}

function normalizeWindowsDrivePath(input: string): string {
  const normalizedSlash = input.replace(/\//g, '\\');
  const extendedPrefix = WINDOWS_EXTENDED_DRIVE_ABS_RE.test(normalizedSlash) ? '\\\\?\\' : '';
  const body = extendedPrefix ? normalizedSlash.slice(4) : normalizedSlash;
  const drive = body.slice(0, 2);
  const rest = body.slice(2);
  const parts = rest.split('\\');
  const stack: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(seg);
  }
  return `${extendedPrefix}${drive}\\${stack.join('\\')}`;
}

function normalizeAbsolutePath(absPath: string): string | null {
  const trimmed = absPath.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\r') || trimmed.includes('\n')) {
    return null;
  }
  if (WINDOWS_DRIVE_ABS_RE.test(trimmed) || WINDOWS_EXTENDED_DRIVE_ABS_RE.test(trimmed)) {
    const winNorm = normalizeWindowsDrivePath(trimmed);
    return VIRTUAL_PROJECTION_RE.test(winNorm) ? null : winNorm;
  }
  if (URL_SCHEME_RE.test(trimmed)) return null;
  if (!trimmed.startsWith('/')) return null;
  const posixNorm = normalizePosixSegments(trimmed.replace(/\\/g, '/'));
  return VIRTUAL_PROJECTION_RE.test(posixNorm) ? null : posixNorm;
}

function joinPhysicalRootAndRelative(root: string, rel: string): string | null {
  const cleanRoot = normalizeAbsolutePath(root);
  if (!cleanRoot) return null;
  const cleanRel = rel.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel) return cleanRoot;

  if (WINDOWS_DRIVE_ABS_RE.test(cleanRoot) || WINDOWS_EXTENDED_DRIVE_ABS_RE.test(cleanRoot)) {
    const combined = `${cleanRoot}\\${cleanRel.replace(/\//g, '\\')}`;
    return normalizeAbsolutePath(combined);
  }
  return normalizeAbsolutePath(`${cleanRoot}/${cleanRel}`);
}

/**
 * 将工作区相对路径、多仓别名路径或外部绝对路径解析为可安全传递给主进程的本机物理绝对路径。
 *
 * @returns 规范化后的真实物理绝对路径；若无法确定真实路径或落入内部虚拟投影目录则返回 `null`
 */
export function resolvePhysicalLocalPath(params: ResolvePhysicalLocalPathParams): string | null {
  const rawFile = params.filePath?.trim();
  if (!rawFile) return null;
  if (rawFile.includes('\0') || rawFile.includes('\r') || rawFile.includes('\n')) return null;

  // 1. 已经是绝对路径
  if (isAbsolutePhysicalPath(rawFile)) {
    return normalizeAbsolutePath(rawFile);
  }

  // 2. 排除 URL Scheme
  if (URL_SCHEME_RE.test(rawFile)) {
    return null;
  }

  const normalizedRel = rawFile.replace(/\\/g, '/').replace(/^\.\//, '');

  // 3. 若命中多仓挂载别名（如 `VerdorDesktop/src/a.ts`），优先还原为对应挂载仓库真实物理根
  if (params.mounts && params.mounts.length > 0) {
    for (const mount of params.mounts) {
      const alias = mount.mountAlias?.trim();
      const physicalRoot = (mount.activeTargetPath || mount.originRootPath || '').trim();
      if (!alias || !physicalRoot) continue;
      if (normalizedRel === alias) {
        return normalizeAbsolutePath(physicalRoot);
      }
      if (normalizedRel.startsWith(`${alias}/`)) {
        const subPath = normalizedRel.slice(alias.length + 1);
        return joinPhysicalRootAndRelative(physicalRoot, subPath);
      }
    }
  }

  // 4. 若 `baseDir` 本身是外部绝对目录（例如外部只读 Markdown 内相对链接 `./img.png`）
  const rawBaseDir = params.baseDir?.trim() ?? '';
  if (rawBaseDir && isAbsolutePhysicalPath(rawBaseDir)) {
    return joinPhysicalRootAndRelative(rawBaseDir, rawFile);
  }

  // 5. 结合 `workspaceRoot`（及可选相对 `baseDir`）拼合
  const rawRoot = params.workspaceRoot?.trim() ?? '';
  if (rawRoot && isAbsolutePhysicalPath(rawRoot)) {
    if (rawBaseDir && (rawFile.startsWith('./') || rawFile.startsWith('../'))) {
      const combinedRel = `${rawBaseDir.replace(/\\/g, '/').replace(/\/+$/, '')}/${rawFile.replace(/\\/g, '/')}`;
      return joinPhysicalRootAndRelative(rawRoot, combinedRel);
    }
    return joinPhysicalRootAndRelative(rawRoot, normalizedRel);
  }

  return null;
}

// ==============================
// 导出带合规中文轻提示的执行入口
// ==============================

/**
 * 将主进程本地外壳异常安全转换为符合 `spec/0007` 的自然中文提示。
 */
export function formatLocalFileActionError(error: unknown, action: 'open' | 'reveal'): string {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (msg.includes('[LOCAL_PATH_NOT_FOUND]')) {
    return '文件或文件夹已移动或不存在';
  }
  if (msg.includes('[LOCAL_PATH_PERMISSION_DENIED]')) {
    return '当前没有访问该文件的权限';
  }
  if (msg.includes('[LOCAL_PATH_IS_DIRECTORY]')) {
    return '文件夹无法使用默认应用打开，请在文件管理器中显示';
  }
  if (msg.includes('[LOCAL_PATH_REMOTE_UNAVAILABLE]')) {
    return '当前连接的是远端设备，无法在本机打开该文件';
  }
  if (msg.includes('[LOCAL_PATH_VIRTUAL_PROJECTION]') || msg.includes('[LOCAL_PATH_INVALID]')) {
    return '无法识别该文件的本地路径';
  }
  if (msg.includes('[LOCAL_PATH_NO_DEFAULT_APP]') || msg.includes('[LOCAL_PATH_OPEN_FAILED]')) {
    return action === 'open'
      ? '无法使用系统默认应用打开该文件，请确认已关联可用程序'
      : '无法在文件管理器中显示该位置';
  }
  return action === 'open'
    ? '无法使用系统默认应用打开该文件，请确认已关联可用程序'
    : '无法在文件管理器中显示该位置';
}

/**
 * 使用操作系统默认关联应用打开指定本机物理文件，失败时自动弹出合规中文轻提示。
 */
export async function openLocalFileWithFeedback(
  physicalPath: string,
  nodeId?: string | null,
): Promise<boolean> {
  if (!canOpenLocalFilesNow(nodeId)) {
    useUiStore.getState().pushToast('当前连接的是远端设备，无法在本机打开该文件', 'error');
    return false;
  }
  const client = getVerdorClient();
  if (typeof client.openPath !== 'function') {
    useUiStore.getState().pushToast('当前运行环境暂不支持使用系统默认应用打开', 'error');
    return false;
  }
  try {
    await client.openPath(physicalPath);
    return true;
  } catch (err) {
    useUiStore.getState().pushToast(formatLocalFileActionError(err, 'open'), 'error');
    return false;
  }
}

/**
 * 在系统文件管理器中显示并高亮指定本机物理路径，失败时自动弹出合规中文轻提示。
 */
export async function revealLocalPathWithFeedback(
  physicalPath: string,
  nodeId?: string | null,
): Promise<boolean> {
  if (!canOpenLocalFilesNow(nodeId)) {
    useUiStore.getState().pushToast('当前连接的是远端设备，无法在本机文件管理器中显示', 'error');
    return false;
  }
  const client = getVerdorClient();
  if (typeof client.showItemInFolder !== 'function') {
    useUiStore.getState().pushToast('当前运行环境暂不支持在文件管理器中显示', 'error');
    return false;
  }
  try {
    await client.showItemInFolder(physicalPath);
    return true;
  } catch (err) {
    useUiStore.getState().pushToast(formatLocalFileActionError(err, 'reveal'), 'error');
    return false;
  }
}

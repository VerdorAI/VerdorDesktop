/**
 * `[Main]` 桌面非密持久化存储的白名单字段清洗、`0700`/`0600` 权限收紧与原子写入辅助模块。
 *
 * @remarks
 * 对应设计与规范见 `design/0001`、`design/0024`、`spec/0004` 与 `incidents/0008`。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DesktopPreferences,
  DeviceUserMetadata,
  PersistedRightPaneState,
  RemoteTransportKind,
  RightSideModuleId,
} from '../../shared/types';
import {
  DEFAULT_ROUTING_POLICY,
  isDeviceColorId,
  isDeviceRoutePolicy,
  sanitizeRoutingPolicy,
} from '../../shared/types/connection';
import {
  DEFAULT_COLOR_PALETTE,
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
  isAmbientBackgroundMode,
  isColorPalette,
  resolveTimelinePreferences,
} from '../../shared/types/preferences';
import { isUiLanguagePreference } from '../../shared/i18n/index';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
} from '../../shared/types/notifications';
import {
  DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
  normalizeNetworkProxyMode,
  normalizeNetworkProxyProtocol,
  type DesktopNetworkProxyPreferences,
  type ProxyEndpointDto,
} from '../../shared/types/proxy';
import { normalizeBoardLimit, normalizeBoardOrder } from '../../shared/board-preferences';
import {
  normalizeSidebarGroupLimit,
  normalizeSidebarWorkspaceOrder,
} from '../../shared/sidebar-preferences';
import { sanitizeFontPreferences } from '../../shared/font-sanitize';
import { sanitizePluginWindowPreferences } from '../../shared/types/plugin/window';

// ==============================
// 导出内部白名单与原子落盘辅助函数
// ==============================

/**
 * `[Main]` 允许持久化在 `profiles.json` 中的远端传输协议白名单集合。
 *
 * @internal
 */
export const VALID_REMOTE_TRANSPORTS = new Set<RemoteTransportKind>([
  'direct_tcp',
  'ssh_tunnel',
  'connect_https',
  'hub_zk_relay',
]);

/**
 * `[Main]` 自受管根起逐级 `fs.lstatSync` 安全创建并加固私有目录（`0700`、属主校验、严禁符号链接）。
 *
 * @remarks
 * 绝不先 `existsSync` 或先 `chmodSync` 再校验，避免任何祖先软链或悬空软链被静默跟随写入或篡改目标权限。
 *
 * @internal
 * @param dirPath - 待创建或加固的目录路径
 * @param managedRoot - 可选受管根路径；传入时仅从该受管根起逐级强检（其父级缺失时先行创建）
 */
export function ensurePrivateDir(dirPath: string, managedRoot?: string): void {
  const target = path.resolve(dirPath);
  const root = managedRoot?.trim() ? path.resolve(managedRoot.trim()) : null;

  const isDarwinSystemSymlink = (segmentPath: string): boolean =>
    process.platform === 'darwin' &&
    (segmentPath === '/tmp' || segmentPath === '/var' || segmentPath === '/etc');

  const checkExistingDir = (cur: string, allowSystemSymlink: boolean): 'exists' | 'missing' => {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(cur);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return 'missing';
      }
      throw err;
    }
    if (st.isSymbolicLink()) {
      if (allowSystemSymlink && isDarwinSystemSymlink(cur)) {
        return 'exists';
      }
      throw new Error(`Refusing symlink in private directory path: ${cur}`);
    }
    if (!st.isDirectory()) {
      throw new Error(`Private directory path component is not a directory: ${cur}`);
    }
    return 'exists';
  };

  let segmentsToWalk: string[];
  if (root && (target === root || target.startsWith(`${root}${path.sep}`))) {
    const parentOfRoot = path.dirname(root);
    if (parentOfRoot && parentOfRoot !== root) {
      // 确保受管根的直接父级存在，但先检查路径链中是否存在非系统软链
      try {
        const pst = fs.lstatSync(parentOfRoot);
        if (pst.isSymbolicLink() && !isDarwinSystemSymlink(parentOfRoot)) {
          throw new Error(`Refusing symlink parent for managed root: ${parentOfRoot}`);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          fs.mkdirSync(parentOfRoot, { recursive: true, mode: 0o700 });
        } else {
          throw err;
        }
      }
    }
    const rel = path.relative(root, target);
    const parts = rel ? rel.split(path.sep).filter(Boolean) : [];
    segmentsToWalk = [root];
    let acc = root;
    for (const part of parts) {
      acc = path.join(acc, part);
      segmentsToWalk.push(acc);
    }
  } else {
    const parsed = path.parse(target);
    const rel = target.slice(parsed.root.length);
    const parts = rel.split(path.sep).filter(Boolean);
    segmentsToWalk = [];
    let acc = parsed.root;
    for (const part of parts) {
      acc = path.join(acc, part);
      segmentsToWalk.push(acc);
    }
  }

  let firstMissingIdx = segmentsToWalk.length;
  for (let i = 0; i < segmentsToWalk.length; i += 1) {
    const seg = segmentsToWalk[i]!;
    const state = checkExistingDir(seg, !root);
    if (state === 'missing') {
      firstMissingIdx = i;
      break;
    }
  }

  for (let i = firstMissingIdx; i < segmentsToWalk.length; i += 1) {
    const seg = segmentsToWalk[i]!;
    fs.mkdirSync(seg, { mode: 0o700 });
    const st = fs.lstatSync(seg);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`Refusing non-directory or symlink created at: ${seg}`);
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(seg, 0o700);
    }
  }

  // 最终校验目标目录为非软链真实目录、属主匹配并收紧为 0700（Windows NTFS 不适用 POSIX 八进制位）
  const finalStat = fs.lstatSync(target);
  if (finalStat.isSymbolicLink() || !finalStat.isDirectory()) {
    throw new Error(`Refusing non-directory or symlink private dir: ${target}`);
  }
  if (process.platform !== 'win32') {
    if (typeof process.geteuid === 'function') {
      const euid = process.geteuid();
      if (euid !== 0 && finalStat.uid !== euid) {
        throw new Error(
          `Private directory ${target} is owned by uid ${finalStat.uid}, expected euid ${euid}`,
        );
      }
    }
    fs.chmodSync(target, 0o700);
  }
}

/**
 * `[Main]` 通过同目录随机临时文件 + `0600` 权限 + `fs.renameSync` 原子写入 JSON 载荷。
 *
 * @internal
 * @param filePath - 目标落盘文件路径
 * @param payload - 待序列化的 JSON 数据对象
 */
export function writeJsonAtomically(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  ensurePrivateDir(dir);
  try {
    const targetStat = fs.lstatSync(filePath);
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
      throw new Error(`Refusing to overwrite symlink or non-regular file: ${filePath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
  const tmpPath = path.join(
    dir,
    `.verdor-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
      fs.chmodSync(tmpPath, 0o600);
    }
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    } catch {
      // 忽略清理临时文件时的次生异常，保留原始写入错误
    }
    throw err;
  }
}

/**
 * `[Main]` 异步原子写入配置项。
 *
 * @internal
 */
export interface WriteJsonAtomicallyAsyncOptions {
  /** 跳过同步 `ensurePrivateDir`（当调用方已完成私有目录一次性校验时，避免高频热路径阻塞主进程事件循环）。 */
  readonly skipEnsureDir?: boolean;
  /**
   * 在 `rename` 提交前执行的代次守卫回调；返回 `false` 时放弃覆盖目标文件并删除临时文件，
   * 彻底消除异步写盘反向覆写较新同步落盘的竞态。
   */
  readonly shouldCommit?: () => boolean;
}

/**
 * `[Main]` 通过异步写入随机临时文件 + `0600` 权限 + 同同步执行栈内 `fs.renameSync` 原子提交，
 * 避免高频偏好更新阻塞 Electron 主进程事件循环并彻底消除跨线程 `rename` 覆写窗口（`BUG 0198`）。
 *
 * @internal
 * @param filePath - 目标落盘文件路径
 * @param payload - 待序列化的 JSON 数据对象
 * @param preSerialized - 可选的预序列化 JSON 字符串，避免重复 `JSON.stringify`
 * @param options - 可选目录校验跳过与代次守卫配置
 * @returns 实际完成原子 `renameSync` 提交返回 `true`；因代次过期主动放弃返回 `false`
 */
export async function writeJsonAtomicallyAsync(
  filePath: string,
  payload: unknown,
  preSerialized?: string,
  options?: WriteJsonAtomicallyAsyncOptions,
): Promise<boolean> {
  if (options?.shouldCommit && !options.shouldCommit()) {
    return false;
  }
  const dir = path.dirname(filePath);
  if (!options?.skipEnsureDir) {
    ensurePrivateDir(dir);
  }
  try {
    const targetStat = await fs.promises.lstat(filePath);
    if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
      throw new Error(`Refusing to overwrite symlink or non-regular file: ${filePath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
  const tmpPath = path.join(
    dir,
    `.verdor-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );
  const serialized = preSerialized ?? `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await fs.promises.writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
      await fs.promises.chmod(tmpPath, 0o600);
    }
    if (options?.shouldCommit && !options.shouldCommit()) {
      await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
      return false;
    }
    // 在 shouldCommit() 返回 true 的同一同步执行栈内立即完成同目录元数据 renameSync，
    // 彻底关闭 shouldCommit() 到 libuv 线程池 uv_fs_rename 之间的跨线程竞态窗口。
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    try {
      await fs.promises.rm(tmpPath, { force: true });
    } catch {
      // 忽略清理临时文件时的次生异常，保留原始写入错误
    }
    throw err;
  }
}

/**
 * `[Main]` 严格按非密 UI 白名单字段清洗与回退 {@link DesktopPreferences} 对象。
 *
 * @remarks
 * 剔除任何未声明在白名单内的字段（包括恶意或误传入的 `apiKey`、`oauthToken` 等敏感键），
 * 并对侧栏宽度、终端高度、右栏宽度、分栏比例与会话别名长度执行边界钳制。
 *
 * @internal
 * @param input - 来自磁盘或调用方的部分偏好对象
 * @param defaults - 当必填字段缺失或越界时使用的默认回退值
 * @returns 经过完整白名单清洗的新 {@link DesktopPreferences} 对象
 */
export function sanitizePreferences(
  input: Partial<DesktopPreferences>,
  defaults: DesktopPreferences,
): DesktopPreferences {
  const sanitized: DesktopPreferences = {
    ...resolveTimelinePreferences(input),
    lastMode:
      input.lastMode === 'persistent' ||
      input.lastMode === 'ephemeral' ||
      input.lastMode === 'remote'
        ? input.lastMode
        : null,
    lastWorkspaceRoot:
      typeof input.lastWorkspaceRoot === 'string' && input.lastWorkspaceRoot.trim()
        ? input.lastWorkspaceRoot
        : defaults.lastWorkspaceRoot,
    sidebarWidth:
      typeof input.sidebarWidth === 'number' &&
      Number.isFinite(input.sidebarWidth) &&
      input.sidebarWidth >= 200
        ? Math.round(input.sidebarWidth)
        : defaults.sidebarWidth,
    terminalHeight:
      typeof input.terminalHeight === 'number' &&
      Number.isFinite(input.terminalHeight) &&
      input.terminalHeight >= 140
        ? Math.round(input.terminalHeight)
        : defaults.terminalHeight,
    terminalOpen: typeof input.terminalOpen === 'boolean' ? input.terminalOpen : false,
    markdownAutoSave:
      typeof input.markdownAutoSave === 'boolean'
        ? input.markdownAutoSave
        : typeof defaults.markdownAutoSave === 'boolean'
          ? defaults.markdownAutoSave
          : true,
    sourceAutoSave:
      typeof input.sourceAutoSave === 'boolean'
        ? input.sourceAutoSave
        : typeof defaults.sourceAutoSave === 'boolean'
          ? defaults.sourceAutoSave
          : false,
    filesTreeCollapsed:
      typeof input.filesTreeCollapsed === 'boolean'
        ? input.filesTreeCollapsed
        : typeof defaults.filesTreeCollapsed === 'boolean'
          ? defaults.filesTreeCollapsed
          : false,
    filesTreeWidthPx:
      typeof input.filesTreeWidthPx === 'number' && Number.isFinite(input.filesTreeWidthPx)
        ? Math.max(
            FILES_TREE_WIDTH_MIN,
            Math.min(FILES_TREE_WIDTH_MAX, Math.round(input.filesTreeWidthPx)),
          )
        : typeof defaults.filesTreeWidthPx === 'number' && Number.isFinite(defaults.filesTreeWidthPx)
          ? Math.max(
              FILES_TREE_WIDTH_MIN,
              Math.min(FILES_TREE_WIDTH_MAX, Math.round(defaults.filesTreeWidthPx)),
            )
          : FILES_TREE_WIDTH_DEFAULT,
    renderFrameRateMode:
      input.renderFrameRateMode === 'native' || input.renderFrameRateMode === 'balanced'
        ? input.renderFrameRateMode
        : defaults.renderFrameRateMode ?? 'native',
    ambientBackgroundMode: isAmbientBackgroundMode(input.ambientBackgroundMode)
      ? input.ambientBackgroundMode
      : defaults.ambientBackgroundMode ?? 'dynamic',
    colorPalette: isColorPalette(input.colorPalette)
      ? input.colorPalette
      : isColorPalette(defaults.colorPalette)
        ? defaults.colorPalette
        : DEFAULT_COLOR_PALETTE,
    clientId:
      typeof input.clientId === 'string' && input.clientId.trim().length > 0
        ? input.clientId.trim()
        : defaults.clientId,
  };

  if (typeof input.onboardingCompleted === 'boolean') {
    sanitized.onboardingCompleted = input.onboardingCompleted;
  }
  if (input.localLaunchMode === 'ephemeral' || input.localLaunchMode === 'persistent') {
    sanitized.localLaunchMode = input.localLaunchMode;
  }

  // Wave-1+ 可选 UI 偏好（严格白名单校验，禁止携带密钥）
  if (input.theme !== undefined && VALID_THEMES.has(input.theme)) {
    sanitized.theme = input.theme;
  }
  sanitized.uiLanguage = isUiLanguagePreference(input.uiLanguage)
    ? input.uiLanguage
    : (defaults.uiLanguage ?? 'system');
  if (input.motionMode !== undefined && VALID_MOTION_MODES.has(input.motionMode)) {
    sanitized.motionMode = input.motionMode;
  }
  if (
    typeof input.inspectorWidth === 'number' &&
    Number.isFinite(input.inspectorWidth) &&
    input.inspectorWidth >= 240 &&
    input.inspectorWidth <= 2400
  ) {
    sanitized.inspectorWidth = Math.round(input.inspectorWidth);
  }
  if (typeof input.inspectorOpen === 'boolean') {
    sanitized.inspectorOpen = input.inspectorOpen;
  }
  if (typeof input.sidebarOpen === 'boolean') {
    sanitized.sidebarOpen = input.sidebarOpen;
  }

  // v2 浮动工作台右栏偏好（严格白名单校验，禁止携带密钥）
  if (typeof input.rightOpen === 'boolean') {
    sanitized.rightOpen = input.rightOpen;
  }
  if (
    typeof input.rightBaseWidth === 'number' &&
    Number.isFinite(input.rightBaseWidth) &&
    input.rightBaseWidth >= 240 &&
    input.rightBaseWidth <= 2400
  ) {
    sanitized.rightBaseWidth = Math.max(340, Math.round(input.rightBaseWidth));
  }
  if (typeof input.rightSplit === 'boolean') {
    sanitized.rightSplit = input.rightSplit;
  }
  if (typeof input.splitRatio === 'number' && Number.isFinite(input.splitRatio)) {
    sanitized.splitRatio = Math.max(
      0.28,
      Math.min(0.72, Math.round(input.splitRatio * 1000) / 1000),
    );
  }
  if (Array.isArray(input.rightPanes) && input.rightPanes.length === 2) {
    const defaultPane0: PersistedRightPaneState = {
      openTabs: ['git', 'files'],
      activeTab: 'git',
    };
    const defaultPane1: PersistedRightPaneState = {
      openTabs: ['files'],
      activeTab: 'files',
    };
    sanitized.rightPanes = [
      sanitizeRightPane(input.rightPanes[0], defaultPane0),
      sanitizeRightPane(input.rightPanes[1], defaultPane1),
    ];
  }
  if (Array.isArray(input.pinnedSessionIds)) {
    const uniquePins: string[] = [];
    for (const id of input.pinnedSessionIds) {
      if (typeof id === 'string') {
        const trimmed = id.trim();
        if (trimmed.length > 0 && !uniquePins.includes(trimmed)) {
          uniquePins.push(trimmed);
        }
      }
    }
    sanitized.pinnedSessionIds = uniquePins;
  }
  if (
    input.localSessionAliases &&
    typeof input.localSessionAliases === 'object' &&
    !Array.isArray(input.localSessionAliases)
  ) {
    const aliases: Record<string, string> = {};
    for (const [key, value] of Object.entries(input.localSessionAliases)) {
      const k = key.trim();
      if (k.length > 0 && typeof value === 'string') {
        const v = value.trim().slice(0, 160);
        if (v.length > 0) {
          aliases[k] = v;
        }
      }
    }
    sanitized.localSessionAliases = aliases;
  }
  if (
    input.sessionReadSeq &&
    typeof input.sessionReadSeq === 'object' &&
    !Array.isArray(input.sessionReadSeq)
  ) {
    const validEntries: Array<[string, number]> = [];
    for (const [key, value] of Object.entries(input.sessionReadSeq)) {
      const k = key.trim();
      if (k.length > 0 && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        validEntries.push([k, Math.floor(value)]);
      }
    }
    // 超过 2000 条容量上限时保留最新写入的 2000 条，避免多年累积无界膨胀且不误裁近期会话。
    const recentEntries =
      validEntries.length > 2000
        ? validEntries.slice(validEntries.length - 2000)
        : validEntries;
    const readSeqMap: Record<string, number> = {};
    for (const [k, v] of recentEntries) {
      readSeqMap[k] = v;
    }
    sanitized.sessionReadSeq = readSeqMap;
  }
  if (typeof input.codeWrap === 'boolean') {
    sanitized.codeWrap = input.codeWrap;
  }
  if (typeof input.webPreviewEnabled === 'boolean') {
    sanitized.webPreviewEnabled = input.webPreviewEnabled;
  }
  if (typeof input.webLinkPreviewEnabled === 'boolean') {
    sanitized.webLinkPreviewEnabled = input.webLinkPreviewEnabled;
  }
  sanitized.artifactWebOfflineOnly =
    typeof input.artifactWebOfflineOnly === 'boolean'
      ? input.artifactWebOfflineOnly
      : typeof defaults.artifactWebOfflineOnly === 'boolean'
        ? defaults.artifactWebOfflineOnly
        : false;
  if (input.boardCardOrder !== undefined) sanitized.boardCardOrder = normalizeBoardOrder(input.boardCardOrder);
  if (input.boardStatusLimit !== undefined) sanitized.boardStatusLimit = normalizeBoardLimit(input.boardStatusLimit);
  if (input.sidebarWorkspaceGroupLimit !== undefined) {
    sanitized.sidebarWorkspaceGroupLimit = normalizeSidebarGroupLimit(
      input.sidebarWorkspaceGroupLimit,
    );
  }
  if (input.sidebarWorkspaceOrder !== undefined) {
    sanitized.sidebarWorkspaceOrder = normalizeSidebarWorkspaceOrder(input.sidebarWorkspaceOrder);
  }
  if (input.boardPlacement === 'embedded' || input.boardPlacement === 'floating') {
    sanitized.boardPlacement = input.boardPlacement;
  }
  if (
    typeof input.floatingOverlayHeightPct === 'number' &&
    Number.isFinite(input.floatingOverlayHeightPct)
  ) {
    sanitized.floatingOverlayHeightPct = Math.max(
      20,
      Math.min(85, Math.round(input.floatingOverlayHeightPct)),
    );
  }
  if (
    typeof input.floatingBoardWidthPx === 'number' &&
    Number.isFinite(input.floatingBoardWidthPx)
  ) {
    sanitized.floatingBoardWidthPx = Math.max(
      300,
      Math.min(520, Math.round(input.floatingBoardWidthPx)),
    );
  }
  if (input.markdownScale !== undefined && VALID_MARKDOWN_SCALES.has(input.markdownScale)) {
    sanitized.markdownScale = input.markdownScale;
  }
  if (typeof input.realtimeDeliveryEnabled === 'boolean') {
    sanitized.realtimeDeliveryEnabled = input.realtimeDeliveryEnabled;
  }
  if (input.runningSendMode === 'steer' || input.runningSendMode === 'follow_up') {
    sanitized.runningSendMode = input.runningSendMode;
  }
  if (
    typeof input.chatContentMaxWidthPx === 'number' &&
    Number.isFinite(input.chatContentMaxWidthPx)
  ) {
    sanitized.chatContentMaxWidthPx = Math.max(
      560,
      Math.min(1600, Math.round(input.chatContentMaxWidthPx)),
    );
  }
  if (
    typeof input.pluginDetailContentMaxWidthPx === 'number' &&
    Number.isFinite(input.pluginDetailContentMaxWidthPx)
  ) {
    sanitized.pluginDetailContentMaxWidthPx = Math.max(
      560,
      Math.min(1600, Math.round(input.pluginDetailContentMaxWidthPx)),
    );
  }
  if (
    typeof input.pluginRailWidthPx === 'number' &&
    Number.isFinite(input.pluginRailWidthPx)
  ) {
    sanitized.pluginRailWidthPx = Math.max(
      220,
      Math.min(480, Math.round(input.pluginRailWidthPx)),
    );
  }
  if (
    typeof input.marketDetailWidthPx === 'number' &&
    Number.isFinite(input.marketDetailWidthPx)
  ) {
    sanitized.marketDetailWidthPx = Math.max(
      360,
      Math.min(1200, Math.round(input.marketDetailWidthPx)),
    );
  }
  if (input.notifications !== undefined || defaults.notifications !== undefined) {
    sanitized.notifications = sanitizeNotificationPreferences(
      input.notifications,
      defaults.notifications ?? DEFAULT_NOTIFICATION_PREFERENCES,
    );
  }
  const sanitizedFonts = sanitizeFontPreferences(input.fonts);
  if (sanitizedFonts) {
    sanitized.fonts = sanitizedFonts;
  }
  if (
    input.updateChannel === 'stable' ||
    input.updateChannel === 'beta' ||
    input.updateChannel === 'nightly'
  ) {
    sanitized.updateChannel = input.updateChannel;
  }
  if (typeof input.customDaemonBinPath === 'string') {
    const trimmedBin = input.customDaemonBinPath.trim();
    if (trimmedBin.length > 0 && trimmedBin.length <= 1024 && !/[\r\n\0]/.test(trimmedBin)) {
      sanitized.customDaemonBinPath = trimmedBin;
    }
  }
  if (input.routing !== undefined || defaults.routing !== undefined) {
    sanitized.routing = sanitizeRoutingPolicy(
      input.routing,
      defaults.routing ?? DEFAULT_ROUTING_POLICY,
    );
  }
  if (typeof input.viewScope === 'string') {
    const trimmedScope = input.viewScope.trim();
    if (
      trimmedScope === 'all' ||
      (trimmedScope.length > 0 && trimmedScope.length <= 128 && !/[\r\n\0]/.test(trimmedScope))
    ) {
      sanitized.viewScope = trimmedScope;
    }
  }
  if (typeof input.lastNewSessionDeviceId === 'string') {
    const trimmedDeviceId = input.lastNewSessionDeviceId.trim();
    if (
      trimmedDeviceId.length > 0 &&
      trimmedDeviceId.length <= 128 &&
      !/[\r\n\0]/.test(trimmedDeviceId)
    ) {
      sanitized.lastNewSessionDeviceId = trimmedDeviceId;
    }
  }
  if (input.networkProxy !== undefined || defaults.networkProxy !== undefined) {
    sanitized.networkProxy = sanitizeNetworkProxyPreferences(
      input.networkProxy,
      defaults.networkProxy ?? DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
    );
  }
  if (input.pluginWindows !== undefined || defaults.pluginWindows !== undefined) {
    sanitized.pluginWindows = sanitizePluginWindowPreferences(
      input.pluginWindows,
      defaults.pluginWindows,
    );
  }
  if (typeof input.taskManagerShortcut === 'string') {
    const trimmedShortcut = input.taskManagerShortcut.trim();
    if (
      trimmedShortcut.length > 0 &&
      trimmedShortcut.length <= 64 &&
      !/[\r\n\0]/.test(trimmedShortcut)
    ) {
      sanitized.taskManagerShortcut = trimmedShortcut;
    }
  }

  return sanitized;
}

/**
 * `[Main]` 严格按非密白名单清洗桌面端网络代理偏好（`preferences.json` 的 `networkProxy` 分区，`design/0089`）。
 *
 * @remarks
 * - 严禁落盘任何 `password` 字段或含 `user:pass@` 的主机地址；
 * - 端口自动钳制至 `[1, 65535]`，自定义直连名单条数上限为 `128`；
 * - 完整保留 `updatedAtUnixMs`、`pendingSyncToLocalDaemon` 与桌面专属 `applyToBrowser`。
 *
 * @internal
 */
export function sanitizeNetworkProxyPreferences(
  input: Partial<DesktopNetworkProxyPreferences> | null | undefined,
  fallback: DesktopNetworkProxyPreferences = DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
): DesktopNetworkProxyPreferences {
  const src =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};

  const mode =
    src.mode !== undefined ? normalizeNetworkProxyMode(src.mode) : normalizeNetworkProxyMode(fallback.mode);
  const usePerProtocol =
    typeof src.usePerProtocol === 'boolean' ? src.usePerProtocol : Boolean(fallback.usePerProtocol);

  const unified =
    'unified' in src ? sanitizeProxyEndpoint(src.unified) : sanitizeProxyEndpoint(fallback.unified);
  const http =
    'http' in src ? sanitizeProxyEndpoint(src.http) : sanitizeProxyEndpoint(fallback.http);
  const https =
    'https' in src ? sanitizeProxyEndpoint(src.https) : sanitizeProxyEndpoint(fallback.https);
  const socks5 =
    'socks5' in src ? sanitizeProxyEndpoint(src.socks5) : sanitizeProxyEndpoint(fallback.socks5);

  const rawUsername =
    typeof src.username === 'string'
      ? src.username
      : typeof fallback.username === 'string'
        ? fallback.username
        : '';
  const username = rawUsername.replace(/[\r\n\0]/g, '').trim().slice(0, 128);

  const bypassPrivateRanges =
    typeof src.bypassPrivateRanges === 'boolean'
      ? src.bypassPrivateRanges
      : typeof fallback.bypassPrivateRanges === 'boolean'
        ? fallback.bypassPrivateRanges
        : true;

  const rawBypass = Array.isArray(src.bypassList) ? src.bypassList : fallback.bypassList;
  const bypassList: string[] = [];
  const seenBypass = new Set<string>();
  if (Array.isArray(rawBypass)) {
    for (const item of rawBypass) {
      if (bypassList.length >= MAX_PROXY_BYPASS_ENTRIES) {
        break;
      }
      if (typeof item !== 'string') {
        continue;
      }
      const cleaned = item.replace(/[\r\n\0]/g, '').trim().slice(0, 256);
      if (!cleaned) {
        continue;
      }
      const dedupeKey = cleaned.toLowerCase();
      if (seenBypass.has(dedupeKey)) {
        continue;
      }
      seenBypass.add(dedupeKey);
      bypassList.push(cleaned);
    }
  }

  const applyToHarnesses =
    typeof src.applyToHarnesses === 'boolean'
      ? src.applyToHarnesses
      : typeof fallback.applyToHarnesses === 'boolean'
        ? fallback.applyToHarnesses
        : true;
  const applyToTerminal =
    typeof src.applyToTerminal === 'boolean'
      ? src.applyToTerminal
      : typeof fallback.applyToTerminal === 'boolean'
        ? fallback.applyToTerminal
        : true;
  const applyToBrowser =
    typeof src.applyToBrowser === 'boolean'
      ? src.applyToBrowser
      : typeof fallback.applyToBrowser === 'boolean'
        ? fallback.applyToBrowser
        : true;

  const rawUpdatedAt =
    typeof src.updatedAtUnixMs === 'number' ? src.updatedAtUnixMs : fallback.updatedAtUnixMs;
  const updatedAtUnixMs =
    typeof rawUpdatedAt === 'number' && Number.isFinite(rawUpdatedAt) && rawUpdatedAt >= 0
      ? Math.floor(rawUpdatedAt)
      : 0;

  const pendingSyncToLocalDaemon =
    typeof src.pendingSyncToLocalDaemon === 'boolean'
      ? src.pendingSyncToLocalDaemon
      : Boolean(fallback.pendingSyncToLocalDaemon);

  return {
    mode,
    usePerProtocol,
    unified,
    http,
    https,
    socks5,
    username,
    bypassPrivateRanges,
    bypassList,
    applyToHarnesses,
    applyToTerminal,
    applyToBrowser,
    updatedAtUnixMs,
    pendingSyncToLocalDaemon,
  };
}

/**
 * `[Main]` 严格按非密白名单清洗单台设备的个性化元数据（`devices.json` 单条目）。
 *
 * @remarks
 * 绝不透传任何令牌、私钥、API Key 等敏感字段；`allowBrowserCookieSync` 默认强制收口为 `false`。
 *
 * @internal
 */
export function sanitizeDeviceUserMetadata(
  input: Partial<DeviceUserMetadata> | null | undefined,
  fallback?: DeviceUserMetadata,
): DeviceUserMetadata {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out: {
    alias?: string;
    colorToken?: DeviceUserMetadata['colorToken'];
    autoConnect?: boolean;
    routePolicy?: DeviceUserMetadata['routePolicy'];
    allowBrowserCookieSync?: boolean;
    lastKnownHostname?: string;
    lastSeenUnixMs?: number;
  } = {};

  if (typeof src.alias === 'string') {
    out.alias = src.alias.replace(/[\r\n\0]/g, '').trim().slice(0, 64);
  } else if (typeof fallback?.alias === 'string') {
    out.alias = fallback.alias.replace(/[\r\n\0]/g, '').trim().slice(0, 64);
  }

  if (isDeviceColorId(src.colorToken)) {
    out.colorToken = src.colorToken;
  } else if (isDeviceColorId(fallback?.colorToken)) {
    out.colorToken = fallback.colorToken;
  }

  if (typeof src.autoConnect === 'boolean') {
    out.autoConnect = src.autoConnect;
  } else if (typeof fallback?.autoConnect === 'boolean') {
    out.autoConnect = fallback.autoConnect;
  }

  if (isDeviceRoutePolicy(src.routePolicy)) {
    out.routePolicy = src.routePolicy;
  } else if (isDeviceRoutePolicy(fallback?.routePolicy)) {
    out.routePolicy = fallback.routePolicy;
  }

  if (typeof src.allowBrowserCookieSync === 'boolean') {
    out.allowBrowserCookieSync = src.allowBrowserCookieSync;
  } else if (typeof fallback?.allowBrowserCookieSync === 'boolean') {
    out.allowBrowserCookieSync = fallback.allowBrowserCookieSync;
  } else {
    out.allowBrowserCookieSync = false;
  }

  if (typeof src.lastKnownHostname === 'string') {
    const cleanedHost = src.lastKnownHostname.replace(/[\r\n\0]/g, '').trim().slice(0, 256);
    if (cleanedHost) {
      out.lastKnownHostname = cleanedHost;
    }
  } else if (typeof fallback?.lastKnownHostname === 'string') {
    const cleanedHost = fallback.lastKnownHostname.replace(/[\r\n\0]/g, '').trim().slice(0, 256);
    if (cleanedHost) {
      out.lastKnownHostname = cleanedHost;
    }
  }

  if (
    typeof src.lastSeenUnixMs === 'number' &&
    Number.isFinite(src.lastSeenUnixMs) &&
    src.lastSeenUnixMs >= 0
  ) {
    out.lastSeenUnixMs = Math.floor(src.lastSeenUnixMs);
  } else if (
    typeof fallback?.lastSeenUnixMs === 'number' &&
    Number.isFinite(fallback.lastSeenUnixMs) &&
    fallback.lastSeenUnixMs >= 0
  ) {
    out.lastSeenUnixMs = Math.floor(fallback.lastSeenUnixMs);
  }

  return out;
}

/**
 * `[Main]` 严格按非密白名单清洗整份 `devices.json` 设备元数据映射表（上限 500 条）。
 *
 * @internal
 */
export function sanitizeDevicesMetaMap(raw: unknown): Record<string, DeviceUserMetadata> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, DeviceUserMetadata> = {};
  let count = 0;
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 500) break;
    const key = rawKey.trim();
    if (!key || key.length > 128 || /[\r\n\0]/.test(key)) {
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    result[key] = sanitizeDeviceUserMetadata(value as Partial<DeviceUserMetadata>);
    count += 1;
  }
  return result;
}

// ==============================
// 私有枚举集合与右栏分片清洗辅助
// ==============================

const VALID_THEMES = new Set<NonNullable<DesktopPreferences['theme']>>([
  'dark',
  'light',
  'system',
]);
const VALID_MOTION_MODES = new Set<NonNullable<DesktopPreferences['motionMode']>>([
  'system',
  'full',
  'reduced',
  'off',
]);
const VALID_RIGHT_MODULES = new Set<RightSideModuleId>([
  'git',
  'files',
  'artifacts',
  'board',
  'terminal',
  'browser',
]);
const VALID_MARKDOWN_SCALES = new Set<NonNullable<DesktopPreferences['markdownScale']>>([
  'sm',
  'md',
  'lg',
]);
const MAX_PROXY_BYPASS_ENTRIES = 128;

function sanitizeProxyEndpoint(raw: unknown): ProxyEndpointDto | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.host !== 'string') {
    return null;
  }
  let host = r.host.replace(/[\r\n\0]/g, '').trim();
  if (!host) {
    return null;
  }
  // 防御性剥离误传入的 scheme/userinfo/path/port，确保 preferences.json 永不落盘凭据或脏主机
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      host = host.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
    }
  }
  if (host.includes('@')) {
    host = host.slice(host.lastIndexOf('@') + 1);
  }
  host = host.split(/[/?#]/, 1)[0] ?? '';
  if (host.startsWith('[')) {
    const closeIdx = host.indexOf(']');
    if (closeIdx > 1) {
      host = host.slice(1, closeIdx);
    }
  } else {
    const colonIdx = host.lastIndexOf(':');
    if (colonIdx > 0 && /^\d+$/.test(host.slice(colonIdx + 1)) && host.indexOf(':') === colonIdx) {
      host = host.slice(0, colonIdx);
    }
  }
  host = host.replace(/^\[|\]$/g, '').trim();
  if (!host || host.length > 255 || /[\s/@?#]/.test(host)) {
    return null;
  }

  const rawPort = typeof r.port === 'number' ? r.port : Number(r.port);
  if (!Number.isFinite(rawPort)) {
    return null;
  }
  const port = Math.min(65535, Math.max(1, Math.round(rawPort)));
  return {
    protocol: normalizeNetworkProxyProtocol(r.protocol),
    host,
    port,
  };
}

function sanitizeRightPane(
  pane: Partial<PersistedRightPaneState> | undefined,
  fallback: PersistedRightPaneState,
): PersistedRightPaneState {
  if (!pane || typeof pane !== 'object') {
    return {
      openTabs: [...fallback.openTabs],
      activeTab: fallback.activeTab,
      ...(fallback.fsViewMode ? { fsViewMode: fallback.fsViewMode } : {}),
    };
  }

  const openTabs: RightSideModuleId[] = [];
  if (Array.isArray(pane.openTabs)) {
    for (const tab of pane.openTabs) {
      if (VALID_RIGHT_MODULES.has(tab as RightSideModuleId) && !openTabs.includes(tab)) {
        openTabs.push(tab);
      }
    }
  }

  const activeTab: RightSideModuleId | null =
    pane.activeTab === null
      ? null
      : pane.activeTab && openTabs.includes(pane.activeTab)
        ? pane.activeTab
        : (openTabs[0] ?? null);

  const result: PersistedRightPaneState = {
    openTabs,
    activeTab,
  };
  if (
    pane.fsViewMode === 'content' ||
    pane.fsViewMode === 'source' ||
    pane.fsViewMode === 'diff' ||
    pane.fsViewMode === 'render'
  ) {
    result.fsViewMode = pane.fsViewMode === 'content' ? 'source' : pane.fsViewMode;
  }
  return result;
}

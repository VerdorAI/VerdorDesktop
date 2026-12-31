/**
 * `[Renderer]` 纯 Web 适配器的浏览器 `localStorage` 非敏感持久化与默认值回退模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部存储辅助层（`@internal`），严格遵守
 * `design/0002` 与 `design/0005` 安全规范：在写入 `localStorage` 前执行字段白名单清洗，
 * 绝不持久化 Bearer Token、API Key 或其他任何凭证。在隐私模式、存储配额耗尽或
 * Node 单元测试无 `window.localStorage` 环境中自动降级为内存态运行。
 */

import {
  DEFAULT_COLOR_PALETTE,
  DEFAULT_TIMELINE_PREFERENCES,
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
  isAmbientBackgroundMode,
  isColorPalette,
  resolveTimelinePreferences,
} from '@shared/types/preferences';
import {
  DEFAULT_ROUTING_POLICY,
  isDeviceColorId,
  isDeviceRoutePolicy,
  sanitizeRoutingPolicy,
  type DeviceUserMetadata,
  type RoutingPolicy,
} from '@shared/types/connection';
import { isUiLanguagePreference } from '@shared/i18n/index';
import { sanitizeFontPreferences } from '@shared/font-sanitize';
import { sanitizePluginWindowPreferences } from '@shared/types/plugin/window';
import {
  normalizeSidebarGroupLimit,
  normalizeSidebarWorkspaceOrder,
} from '@shared/sidebar-preferences';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
} from '@shared/types/notifications';
import type { DesktopPreferences, RemoteNodeProfile } from '@shared/types/index';

// ==============================
// 私有存储键与浏览器存储访问辅助
// ==============================

const STORAGE_PROFILES_KEY = 'verdor.web.profiles.v1';
const STORAGE_PREFERENCES_KEY = 'verdor.web.preferences.v1';
const STORAGE_DEVICES_KEY = 'verdor.web.devices.v1';

/** 纯 Web 端非密设备元数据持久化存储键（仅保存别名、语义色、路由偏好等非敏感字段）。 */
export const WEB_DEVICES_STORAGE_KEY = STORAGE_DEVICES_KEY;
/** 纯 Web 端偏好持久化存储键。 */
export const WEB_PREFERENCES_STORAGE_KEY = STORAGE_PREFERENCES_KEY;

// 浏览器局部存储最小接口抽象，便于兼容无 DOM 环境与受限沙盒。
interface StorageLike {
  getItem(key: string): string | null; // 读取指定键的持久化字符串
  setItem(key: string, value: string): void; // 写入指定键的持久化字符串
}

function getSafeLocalStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!storage || typeof storage.getItem !== 'function') return null;
    return storage;
  } catch {
    return null;
  }
}

function generateClientId(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') {
      return `web-${c.randomUUID().slice(0, 12)}`;
    }
  } catch {
    // 忽略无 WebCrypto 环境的异常并回退到伪随机标识
  }
  return `web-${Math.random().toString(36).slice(2, 10)}`;
}

// 禁写时优先使用尚未落盘的完整快照，避免后续无关补丁覆盖内存选择。
let pendingPreferences: DesktopPreferences | undefined;

function createDefaultPreferences(): DesktopPreferences {
  return {
    lastMode: 'remote',
    onboardingCompleted: false,
    localLaunchMode: 'ephemeral',
    lastWorkspaceRoot: '',
    sidebarWidth: 240,
    terminalHeight: 240,
    terminalOpen: false,
    clientId: generateClientId(),
    theme: 'dark',
    uiLanguage: 'system',
    motionMode: 'system',
    inspectorWidth: 340,
    inspectorOpen: false,
    rightOpen: false,
    rightBaseWidth: 340,
    rightSplit: false,
    splitRatio: 0.52,
    pinnedSessionIds: [],
    localSessionAliases: {},
    sidebarOpen: true,
    markdownScale: 'md',
    markdownAutoSave: true,
    sourceAutoSave: false,
    filesTreeCollapsed: false,
    filesTreeWidthPx: FILES_TREE_WIDTH_DEFAULT,
    artifactWebOfflineOnly: false,
    renderFrameRateMode: 'native',
    ambientBackgroundMode: 'dynamic',
    colorPalette: DEFAULT_COLOR_PALETTE,
    notifications: sanitizeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES),
    routing: DEFAULT_ROUTING_POLICY,
    ...DEFAULT_TIMELINE_PREFERENCES,
  };
}

function stripForbiddenSecretFields(prefs: DesktopPreferences): DesktopPreferences {
  const clone = { ...prefs } as Record<string, unknown>;
  delete clone.bearerToken;
  delete clone.refreshToken;
  delete clone.accessToken;
  delete clone.relayToken;
  delete clone.apiKey;
  delete clone.secret;
  return clone as unknown as DesktopPreferences;
}

/**
 * 按严格白名单清洗单条非密设备个性化元数据，绝不写入任何令牌或凭据字段（`design/0085`）。
 *
 * @internal
 */
export function sanitizeDeviceUserMetadata(
  input?: Partial<DeviceUserMetadata> | null,
  fallback?: DeviceUserMetadata,
): DeviceUserMetadata {
  const src = input && typeof input === 'object' ? input : {};
  const next: {
    alias?: string;
    colorToken?: DeviceUserMetadata['colorToken'];
    autoConnect?: boolean;
    routePolicy?: DeviceUserMetadata['routePolicy'];
    allowBrowserCookieSync?: boolean;
    lastKnownHostname?: string;
    lastSeenUnixMs?: number;
  } = {};

  const rawAlias = typeof src.alias === 'string' ? src.alias : fallback?.alias;
  if (typeof rawAlias === 'string') {
    const trimmed = rawAlias.trim().slice(0, 64);
    if (trimmed || typeof src.alias === 'string') {
      next.alias = trimmed;
    }
  }

  const candidateColor = src.colorToken ?? fallback?.colorToken;
  if (isDeviceColorId(candidateColor)) {
    next.colorToken = candidateColor;
  }

  if (typeof src.autoConnect === 'boolean') {
    next.autoConnect = src.autoConnect;
  } else if (typeof fallback?.autoConnect === 'boolean') {
    next.autoConnect = fallback.autoConnect;
  }

  const candidateRoutePolicy = src.routePolicy ?? fallback?.routePolicy;
  if (isDeviceRoutePolicy(candidateRoutePolicy)) {
    next.routePolicy = candidateRoutePolicy;
  }

  if (typeof src.allowBrowserCookieSync === 'boolean') {
    next.allowBrowserCookieSync = src.allowBrowserCookieSync;
  } else if (typeof fallback?.allowBrowserCookieSync === 'boolean') {
    next.allowBrowserCookieSync = fallback.allowBrowserCookieSync;
  }

  const rawHostname =
    typeof src.lastKnownHostname === 'string' ? src.lastKnownHostname : fallback?.lastKnownHostname;
  if (typeof rawHostname === 'string' && rawHostname.trim()) {
    next.lastKnownHostname = rawHostname.trim().slice(0, 128);
  }

  const rawLastSeen =
    typeof src.lastSeenUnixMs === 'number' ? src.lastSeenUnixMs : fallback?.lastSeenUnixMs;
  if (typeof rawLastSeen === 'number' && Number.isFinite(rawLastSeen) && rawLastSeen >= 0) {
    next.lastSeenUnixMs = Math.trunc(rawLastSeen);
  }

  return next;
}

/**
 * 从 `localStorage` 读取按设备 ID 索引的非密个性化元数据字典。
 *
 * @internal
 */
export function readDevicesMetadataFromStorage(
  memoryFallback: Readonly<Record<string, DeviceUserMetadata>> = {},
): Record<string, DeviceUserMetadata> {
  const storage = getSafeLocalStorage();
  if (!storage) {
    const out: Record<string, DeviceUserMetadata> = {};
    for (const [k, v] of Object.entries(memoryFallback)) {
      const key = k.trim();
      if (!key) continue;
      out[key] = sanitizeDeviceUserMetadata(v);
    }
    return out;
  }
  try {
    const raw = storage.getItem(STORAGE_DEVICES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, DeviceUserMetadata> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = k.trim();
      if (!key || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      out[key] = sanitizeDeviceUserMetadata(v as Partial<DeviceUserMetadata>);
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 将清洗后的非密设备元数据字典写入 `localStorage`（受限环境静默保留内存态）。
 *
 * @internal
 */
export function writeDevicesMetadataToStorage(
  devices: Readonly<Record<string, DeviceUserMetadata>>,
): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  const sanitized: Record<string, DeviceUserMetadata> = {};
  for (const [k, v] of Object.entries(devices)) {
    const key = k.trim();
    if (!key) continue;
    sanitized[key] = sanitizeDeviceUserMetadata(v);
  }
  try {
    storage.setItem(STORAGE_DEVICES_KEY, JSON.stringify(sanitized));
  } catch {
    // 浏览器存储受限时静默保留内存态
  }
}

/**
 * 增量更新指定设备的非密个性化元数据并写回 `localStorage`。
 *
 * @internal
 */
export function patchDeviceMetadataInStorage(
  memoryFallback: Readonly<Record<string, DeviceUserMetadata>>,
  deviceId: string,
  patch: Partial<DeviceUserMetadata>,
): { all: Record<string, DeviceUserMetadata>; entry: DeviceUserMetadata } {
  const cleanId = deviceId.trim();
  const currentAll = readDevicesMetadataFromStorage(memoryFallback);
  const entry = sanitizeDeviceUserMetadata(patch, currentAll[cleanId]);
  const nextAll: Record<string, DeviceUserMetadata> = {
    ...currentAll,
    [cleanId]: entry,
  };
  writeDevicesMetadataToStorage(nextAll);
  return { all: nextAll, entry };
}

/**
 * 未握手档案首次握手晋升时，将 `profile:<id>` 下的非密元数据无损迁移至真实 `daemonId`。
 *
 * @internal
 */
export function migrateDeviceMetadataInStorage(
  memoryFallback: Readonly<Record<string, DeviceUserMetadata>>,
  fromDeviceId: string,
  toDeviceId: string,
): Record<string, DeviceUserMetadata> {
  const fromKey = fromDeviceId.trim();
  const toKey = toDeviceId.trim();
  const currentAll = readDevicesMetadataFromStorage(memoryFallback);
  if (!fromKey || !toKey || fromKey === toKey || !currentAll[fromKey]) {
    return currentAll;
  }
  const merged = sanitizeDeviceUserMetadata(currentAll[toKey], currentAll[fromKey]);
  const nextAll: Record<string, DeviceUserMetadata> = { ...currentAll };
  delete nextAll[fromKey];
  nextAll[toKey] = merged;
  writeDevicesMetadataToStorage(nextAll);
  return nextAll;
}

// ==============================
// 内部档案清洗与偏好读写辅助（@internal）
// ==============================

/**
 * 写入 `localStorage` 前按白名单清洗远程节点档案，杜绝密钥或令牌泄露至浏览器存储。
 *
 * @internal
 * @param profile - 原始远程节点档案（不含更新时间）
 * @param updatedUnixMs - 本次写入的时间戳（Unix 毫秒）
 * @returns 仅保留地址、指纹与 SSH 非敏感字段的 {@link RemoteNodeProfile}
 */
export function sanitizeProfileForStorage(
  profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>,
  updatedUnixMs: number,
): RemoteNodeProfile {
  return {
    id: profile.id,
    name: profile.name,
    transport: profile.transport,
    ...(profile.address ? { address: profile.address } : {}),
    ...(profile.certSha256 ? { certSha256: profile.certSha256 } : {}),
    ...(profile.serverName ? { serverName: profile.serverName } : {}),
    ...(profile.sshTarget ? { sshTarget: profile.sshTarget } : {}),
    ...(profile.remoteSocketPath ? { remoteSocketPath: profile.remoteSocketPath } : {}),
    ...(profile.sshPort !== undefined ? { sshPort: profile.sshPort } : {}),
    ...(profile.identityFile ? { identityFile: profile.identityFile } : {}),
    ...(profile.lastKnownDaemonId?.trim()
      ? { lastKnownDaemonId: profile.lastKnownDaemonId.trim() }
      : {}),
    updatedUnixMs,
  };
}

/**
 * 从浏览器 `localStorage` 读取已保存的远程节点档案列表。
 *
 * @internal
 * @param memoryFallback - 当环境缺少 `localStorage` 时返回的内存档案副本
 * @returns 经过基本结构校验的 {@link RemoteNodeProfile} 数组
 */
export function readProfilesFromStorage(
  memoryFallback: readonly RemoteNodeProfile[],
): RemoteNodeProfile[] {
  const storage = getSafeLocalStorage();
  if (!storage) return [...memoryFallback];
  try {
    const raw = storage.getItem(STORAGE_PROFILES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RemoteNodeProfile =>
        Boolean(item) && typeof item === 'object' && typeof (item as RemoteNodeProfile).id === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * 将清洗后的远程节点档案列表写入浏览器 `localStorage`。
 *
 * @remarks
 * 若浏览器处于隐私模式或配额已满导致 `setItem` 抛出异常，将静默吞掉存储错误，
 * 由上层内存缓存继续维持会话内状态一致。
 *
 * @internal
 * @param profiles - 待持久化的远程节点档案数组
 */
export function writeProfilesToStorage(profiles: RemoteNodeProfile[]): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // 浏览器配额超限或隐私模式禁写时静默保留内存态，不阻断业务调用
  }
}

/**
 * 从浏览器 `localStorage` 读取桌面 UI 偏好设置，缺失字段按默认布局补齐。
 *
 * @internal
 * @returns 合并默认值且保证非空 `clientId` 的 {@link DesktopPreferences}
 */
export function readPreferencesFromStorage(): DesktopPreferences {
  if (pendingPreferences) return { ...pendingPreferences };
  const fallback = createDefaultPreferences();
  const storage = getSafeLocalStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(STORAGE_PREFERENCES_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const candidate = parsed as Partial<DesktopPreferences>;
    const sanitizedFonts = sanitizeFontPreferences(candidate.fonts);
    const result: DesktopPreferences = {
      ...fallback,
      ...candidate,
      ...resolveTimelinePreferences(candidate),
      markdownScale:
        candidate.markdownScale === 'sm' ||
        candidate.markdownScale === 'md' ||
        candidate.markdownScale === 'lg'
          ? candidate.markdownScale
          : fallback.markdownScale,
      markdownAutoSave:
        typeof candidate.markdownAutoSave === 'boolean'
          ? candidate.markdownAutoSave
          : (fallback.markdownAutoSave ?? true),
      sourceAutoSave:
        typeof candidate.sourceAutoSave === 'boolean'
          ? candidate.sourceAutoSave
          : (fallback.sourceAutoSave ?? false),
      filesTreeCollapsed:
        typeof candidate.filesTreeCollapsed === 'boolean'
          ? candidate.filesTreeCollapsed
          : (fallback.filesTreeCollapsed ?? false),
      filesTreeWidthPx:
        typeof candidate.filesTreeWidthPx === 'number' && Number.isFinite(candidate.filesTreeWidthPx)
          ? Math.max(
              FILES_TREE_WIDTH_MIN,
              Math.min(FILES_TREE_WIDTH_MAX, Math.round(candidate.filesTreeWidthPx)),
            )
          : typeof fallback.filesTreeWidthPx === 'number' && Number.isFinite(fallback.filesTreeWidthPx)
            ? Math.max(
                FILES_TREE_WIDTH_MIN,
                Math.min(FILES_TREE_WIDTH_MAX, Math.round(fallback.filesTreeWidthPx)),
              )
            : FILES_TREE_WIDTH_DEFAULT,
      artifactWebOfflineOnly:
        typeof candidate.artifactWebOfflineOnly === 'boolean'
          ? candidate.artifactWebOfflineOnly
          : (fallback.artifactWebOfflineOnly ?? false),
      renderFrameRateMode:
        candidate.renderFrameRateMode === 'native' || candidate.renderFrameRateMode === 'balanced'
          ? candidate.renderFrameRateMode
          : (fallback.renderFrameRateMode ?? 'native'),
      ambientBackgroundMode: isAmbientBackgroundMode(candidate.ambientBackgroundMode)
        ? candidate.ambientBackgroundMode
        : (fallback.ambientBackgroundMode ?? 'dynamic'),
      colorPalette: isColorPalette(candidate.colorPalette)
        ? candidate.colorPalette
        : isColorPalette(fallback.colorPalette)
          ? fallback.colorPalette
          : DEFAULT_COLOR_PALETTE,
      uiLanguage: isUiLanguagePreference(candidate.uiLanguage)
        ? candidate.uiLanguage
        : (fallback.uiLanguage ?? 'system'),
      notifications: sanitizeNotificationPreferences(
        candidate.notifications,
        DEFAULT_NOTIFICATION_PREFERENCES,
      ),
      routing: sanitizeRoutingPolicy(candidate.routing, DEFAULT_ROUTING_POLICY),
      realtimeDeliveryEnabled: candidate.realtimeDeliveryEnabled !== false,
      runningSendMode:
        candidate.runningSendMode === 'steer' || candidate.runningSendMode === 'follow_up'
          ? candidate.runningSendMode
          : fallback.runningSendMode,
      clientId:
        typeof candidate.clientId === 'string' && candidate.clientId.length > 0
          ? candidate.clientId
          : fallback.clientId,
    };
    if (
      typeof candidate.chatContentMaxWidthPx === 'number' &&
      Number.isFinite(candidate.chatContentMaxWidthPx)
    ) {
      result.chatContentMaxWidthPx = Math.max(
        560,
        Math.min(1600, Math.round(candidate.chatContentMaxWidthPx)),
      );
    } else {
      delete result.chatContentMaxWidthPx;
    }
    if (
      typeof candidate.pluginDetailContentMaxWidthPx === 'number' &&
      Number.isFinite(candidate.pluginDetailContentMaxWidthPx)
    ) {
      result.pluginDetailContentMaxWidthPx = Math.max(
        560,
        Math.min(1600, Math.round(candidate.pluginDetailContentMaxWidthPx)),
      );
    } else {
      delete result.pluginDetailContentMaxWidthPx;
    }
    if (
      typeof candidate.pluginRailWidthPx === 'number' &&
      Number.isFinite(candidate.pluginRailWidthPx)
    ) {
      result.pluginRailWidthPx = Math.max(
        220,
        Math.min(480, Math.round(candidate.pluginRailWidthPx)),
      );
    } else {
      delete result.pluginRailWidthPx;
    }
    if (
      typeof candidate.marketDetailWidthPx === 'number' &&
      Number.isFinite(candidate.marketDetailWidthPx)
    ) {
      result.marketDetailWidthPx = Math.max(
        360,
        Math.min(1200, Math.round(candidate.marketDetailWidthPx)),
      );
    } else {
      delete result.marketDetailWidthPx;
    }
    if (sanitizedFonts) {
      result.fonts = sanitizedFonts;
    } else {
      delete result.fonts;
    }
    if (
      candidate.updateChannel === 'stable' ||
      candidate.updateChannel === 'beta' ||
      candidate.updateChannel === 'nightly'
    ) {
      result.updateChannel = candidate.updateChannel;
    } else {
      delete result.updateChannel;
    }
    if (typeof candidate.viewScope === 'string' && candidate.viewScope.trim()) {
      result.viewScope = candidate.viewScope.trim();
    } else {
      delete result.viewScope;
    }
    if (
      typeof candidate.lastNewSessionDeviceId === 'string' &&
      candidate.lastNewSessionDeviceId.trim()
    ) {
      result.lastNewSessionDeviceId = candidate.lastNewSessionDeviceId.trim();
    } else {
      delete result.lastNewSessionDeviceId;
    }
    if (candidate.pluginWindows !== undefined) {
      result.pluginWindows = sanitizePluginWindowPreferences(candidate.pluginWindows);
    } else {
      delete result.pluginWindows;
    }
    if (
      typeof candidate.taskManagerShortcut === 'string' &&
      candidate.taskManagerShortcut.trim() &&
      candidate.taskManagerShortcut.trim().length <= 64
    ) {
      result.taskManagerShortcut = candidate.taskManagerShortcut.trim();
    } else {
      delete result.taskManagerShortcut;
    }
    if (candidate.sidebarWorkspaceOrder !== undefined) {
      result.sidebarWorkspaceOrder = normalizeSidebarWorkspaceOrder(
        candidate.sidebarWorkspaceOrder,
      );
    } else {
      delete result.sidebarWorkspaceOrder;
    }
    return stripForbiddenSecretFields(result);
  } catch {
    return fallback;
  }
}

/**
 * 将完整桌面 UI 偏好配置序列化写入浏览器 `localStorage`。
 *
 * @internal
 * @param prefs - 更新后的完整偏好对象
 */
export function writePreferencesToStorage(prefs: DesktopPreferences): void {
  const sanitized = stripForbiddenSecretFields({
    ...prefs,
    routing: sanitizeRoutingPolicy(prefs.routing, DEFAULT_ROUTING_POLICY),
    ...(prefs.pluginWindows !== undefined
      ? { pluginWindows: sanitizePluginWindowPreferences(prefs.pluginWindows) }
      : {}),
  });
  const storage = getSafeLocalStorage();
  pendingPreferences = { ...sanitized };
  if (!storage) return;
  try {
    storage.setItem(STORAGE_PREFERENCES_KEY, JSON.stringify(sanitized));
    pendingPreferences = undefined;
  } catch {
    // 受限 Web 上下文写入失败时静默降级为内存态
  }
}

/**
 * 清洗并新增或更新一条远程节点地址档案至 `localStorage`。
 *
 * @internal
 */
export function upsertProfileInStorage(
  memoryFallback: readonly RemoteNodeProfile[],
  profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>,
): RemoteNodeProfile[] {
  const existing = readProfilesFromStorage(memoryFallback);
  const sanitized = sanitizeProfileForStorage(profile, Date.now());
  const idx = existing.findIndex((p) => p.id === sanitized.id);
  const next =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? sanitized : item))
      : [...existing, sanitized];
  writeProfilesToStorage(next);
  return next;
}

/**
 * 从 `localStorage` 移除指定 ID 的远程节点档案并返回剩余档案列表。
 *
 * @internal
 */
export function removeProfileFromStorage(
  memoryFallback: readonly RemoteNodeProfile[],
  id: string,
): RemoteNodeProfile[] {
  const next = readProfilesFromStorage(memoryFallback).filter((p) => p.id !== id);
  writeProfilesToStorage(next);
  return next;
}

/**
 * 按局部补丁合并桌面偏好配置并写回 `localStorage`（严格保留既有稳定 `clientId`）。
 *
 * @internal
 */
export function patchPreferencesInStorage(
  patch: Partial<DesktopPreferences>,
): DesktopPreferences {
  const current = readPreferencesFromStorage();
  const merged: DesktopPreferences = {
    ...current,
    ...patch,
    ...resolveTimelinePreferences(patch, current),
    clientId: current.clientId,
  };
  if ('fonts' in patch) {
    if (patch.fonts === undefined) {
      delete merged.fonts;
    } else {
      const sanitizedPatchFonts = sanitizeFontPreferences(patch.fonts);
      const combined = sanitizeFontPreferences({
        ...(current.fonts ?? {}),
        ...(sanitizedPatchFonts ?? {}),
      });
      if (combined) {
        merged.fonts = combined;
      } else {
        delete merged.fonts;
      }
    }
  }
  if ('chatContentMaxWidthPx' in patch) {
    if (
      typeof patch.chatContentMaxWidthPx === 'number' &&
      Number.isFinite(patch.chatContentMaxWidthPx)
    ) {
      merged.chatContentMaxWidthPx = Math.max(
        560,
        Math.min(1600, Math.round(patch.chatContentMaxWidthPx)),
      );
    } else {
      delete merged.chatContentMaxWidthPx;
    }
  }
  if ('pluginDetailContentMaxWidthPx' in patch) {
    if (
      typeof patch.pluginDetailContentMaxWidthPx === 'number' &&
      Number.isFinite(patch.pluginDetailContentMaxWidthPx)
    ) {
      merged.pluginDetailContentMaxWidthPx = Math.max(
        560,
        Math.min(1600, Math.round(patch.pluginDetailContentMaxWidthPx)),
      );
    } else {
      delete merged.pluginDetailContentMaxWidthPx;
    }
  }
  if ('pluginRailWidthPx' in patch) {
    if (
      typeof patch.pluginRailWidthPx === 'number' &&
      Number.isFinite(patch.pluginRailWidthPx)
    ) {
      merged.pluginRailWidthPx = Math.max(
        220,
        Math.min(480, Math.round(patch.pluginRailWidthPx)),
      );
    } else {
      delete merged.pluginRailWidthPx;
    }
  }
  if ('marketDetailWidthPx' in patch) {
    if (
      typeof patch.marketDetailWidthPx === 'number' &&
      Number.isFinite(patch.marketDetailWidthPx)
    ) {
      merged.marketDetailWidthPx = Math.max(
        360,
        Math.min(1200, Math.round(patch.marketDetailWidthPx)),
      );
    } else {
      delete merged.marketDetailWidthPx;
    }
  }
  if ('sidebarWorkspaceGroupLimit' in patch) {
    merged.sidebarWorkspaceGroupLimit = normalizeSidebarGroupLimit(
      patch.sidebarWorkspaceGroupLimit,
    );
  }
  if ('sidebarWorkspaceOrder' in patch) {
    merged.sidebarWorkspaceOrder = normalizeSidebarWorkspaceOrder(patch.sidebarWorkspaceOrder);
  }
  if ('realtimeDeliveryEnabled' in patch) {
    merged.realtimeDeliveryEnabled = patch.realtimeDeliveryEnabled === true;
  }
  if ('markdownAutoSave' in patch) {
    merged.markdownAutoSave =
      typeof patch.markdownAutoSave === 'boolean'
        ? patch.markdownAutoSave
        : typeof current.markdownAutoSave === 'boolean'
          ? current.markdownAutoSave
          : true;
  }
  if ('sourceAutoSave' in patch) {
    merged.sourceAutoSave =
      typeof patch.sourceAutoSave === 'boolean'
        ? patch.sourceAutoSave
        : typeof current.sourceAutoSave === 'boolean'
          ? current.sourceAutoSave
          : false;
  }
  if ('filesTreeCollapsed' in patch) {
    merged.filesTreeCollapsed =
      typeof patch.filesTreeCollapsed === 'boolean'
        ? patch.filesTreeCollapsed
        : typeof current.filesTreeCollapsed === 'boolean'
          ? current.filesTreeCollapsed
          : false;
  }
  if ('filesTreeWidthPx' in patch) {
    merged.filesTreeWidthPx =
      typeof patch.filesTreeWidthPx === 'number' && Number.isFinite(patch.filesTreeWidthPx)
        ? Math.max(
            FILES_TREE_WIDTH_MIN,
            Math.min(FILES_TREE_WIDTH_MAX, Math.round(patch.filesTreeWidthPx)),
          )
        : typeof current.filesTreeWidthPx === 'number' && Number.isFinite(current.filesTreeWidthPx)
          ? Math.max(
              FILES_TREE_WIDTH_MIN,
              Math.min(FILES_TREE_WIDTH_MAX, Math.round(current.filesTreeWidthPx)),
            )
          : FILES_TREE_WIDTH_DEFAULT;
  }
  if ('artifactWebOfflineOnly' in patch) {
    merged.artifactWebOfflineOnly =
      typeof patch.artifactWebOfflineOnly === 'boolean'
        ? patch.artifactWebOfflineOnly
        : typeof current.artifactWebOfflineOnly === 'boolean'
          ? current.artifactWebOfflineOnly
          : false;
  }
  if ('renderFrameRateMode' in patch) {
    merged.renderFrameRateMode =
      patch.renderFrameRateMode === 'native' || patch.renderFrameRateMode === 'balanced'
        ? patch.renderFrameRateMode
        : (current.renderFrameRateMode ?? 'native');
  }
  if ('ambientBackgroundMode' in patch) {
    merged.ambientBackgroundMode = isAmbientBackgroundMode(patch.ambientBackgroundMode)
      ? patch.ambientBackgroundMode
      : (current.ambientBackgroundMode ?? 'dynamic');
  }
  if ('colorPalette' in patch) {
    merged.colorPalette = isColorPalette(patch.colorPalette)
      ? patch.colorPalette
      : isColorPalette(current.colorPalette)
        ? current.colorPalette
        : DEFAULT_COLOR_PALETTE;
  }
  if ('uiLanguage' in patch) {
    merged.uiLanguage = isUiLanguagePreference(patch.uiLanguage)
      ? patch.uiLanguage
      : (current.uiLanguage ?? 'system');
  }
  if ('runningSendMode' in patch) {
    if (patch.runningSendMode === 'steer' || patch.runningSendMode === 'follow_up') {
      merged.runningSendMode = patch.runningSendMode;
    } else {
      delete merged.runningSendMode;
    }
  }
  if ('notifications' in patch) {
    merged.notifications = sanitizeNotificationPreferences(
      patch.notifications,
      sanitizeNotificationPreferences(current.notifications, DEFAULT_NOTIFICATION_PREFERENCES),
    );
  }
  if ('routing' in patch) {
    merged.routing = sanitizeRoutingPolicy(
      patch.routing as Partial<RoutingPolicy> | null | undefined,
      sanitizeRoutingPolicy(current.routing, DEFAULT_ROUTING_POLICY),
    );
  } else {
    merged.routing = sanitizeRoutingPolicy(current.routing, DEFAULT_ROUTING_POLICY);
  }
  if ('viewScope' in patch) {
    if (typeof patch.viewScope === 'string' && patch.viewScope.trim()) {
      merged.viewScope = patch.viewScope.trim();
    } else {
      delete merged.viewScope;
    }
  }
  if ('lastNewSessionDeviceId' in patch) {
    if (
      typeof patch.lastNewSessionDeviceId === 'string' &&
      patch.lastNewSessionDeviceId.trim()
    ) {
      merged.lastNewSessionDeviceId = patch.lastNewSessionDeviceId.trim();
    } else {
      delete merged.lastNewSessionDeviceId;
    }
  }
  const cleanMerged = stripForbiddenSecretFields(merged);
  writePreferencesToStorage(cleanMerged);
  return cleanMerged;
}

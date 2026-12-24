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
  isAmbientBackgroundMode,
  isColorPalette,
  resolveTimelinePreferences,
} from '@shared/types/preferences';
import { isUiLanguagePreference } from '@shared/i18n/index';
import { sanitizeFontPreferences } from '@shared/font-sanitize';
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
    artifactWebOfflineOnly: false,
    renderFrameRateMode: 'native',
    ambientBackgroundMode: 'dynamic',
    colorPalette: DEFAULT_COLOR_PALETTE,
    notifications: sanitizeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES),
    ...DEFAULT_TIMELINE_PREFERENCES,
  };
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
    return result;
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
  const storage = getSafeLocalStorage();
  pendingPreferences = { ...prefs };
  if (!storage) return;
  try {
    storage.setItem(STORAGE_PREFERENCES_KEY, JSON.stringify(prefs));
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
  writePreferencesToStorage(merged);
  return merged;
}

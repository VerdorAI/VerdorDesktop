/**
 * `[Main]` 桌面端非敏感 UI 偏好、设备个性化元数据与远端节点档案本地持久化仓库（`design/0002`、`design/0085`、`incidents/0015`）。
 *
 * @remarks
 * 严格执行白名单清洗与私有目录权限约束（绝不落盘明文密钥或 Token）；
 * 维护内存缓存、异步原子写盘与单调 `writeGen` 代次守卫，防止过期异步 `rename` 反向覆盖退出前同步落盘（`incidents/0015`）。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DEFAULT_COLOR_PALETTE,
  DEFAULT_TIMELINE_PREFERENCES,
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
import { sanitizeFontPreferences } from '../../shared/font-sanitize';
import { sanitizePluginWindowPreferences } from '../../shared/types/plugin/window';
import type {
  DesktopPreferences,
  DeviceUserMetadata,
  RemoteNodeProfile,
  RemoteTransportKind,
} from '../../shared/types';
import { DEFAULT_ROUTING_POLICY, sanitizeRoutingPolicy } from '../../shared/types/connection';
import type { ResolvedVerdorPaths } from '../daemon/paths';
import {
  ensurePrivateDir,
  sanitizeDevicesMetaMap,
  sanitizeDeviceUserMetadata,
  sanitizeNetworkProxyPreferences,
  sanitizePreferences,
  VALID_REMOTE_TRANSPORTS,
  writeJsonAtomically,
  writeJsonAtomicallyAsync,
} from './store-sanitize';

// ==============================
// 导出窗口几何类型与桌面端存储类
// ==============================

/**
 * `[Main]` 持久化保存的主窗口尺寸、屏幕坐标与最大化状态。
 */
export interface WindowBoundsState {
  /** 窗口宽度（像素），读取与落盘时钳制为不小于 `1024`。 */
  width: number;

  /** 窗口高度（像素），读取与落盘时钳制为不小于 `680`。 */
  height: number;

  /** 可选窗口左上角横坐标（像素）；未设置或非有限数值时由系统决定居中位置。 */
  x?: number;

  /** 可选窗口左上角纵坐标（像素）；未设置或非有限数值时由系统决定居中位置。 */
  y?: number;

  /** 窗口上次退出或变更前是否处于最大化状态。 */
  isMaximized?: boolean;
}

/**
 * `[Main]` 在 `~/.verdor/desktop/`（权限 `0700`）下持久化严格非密桌面端状态的存储管理器。
 *
 * @remarks
 * 本存储层仅维护三类非密数据：`preferences.json`（UI 布局、主题、工作区路径与稳定 `clientId`）、
 * `profiles.json`（远端节点连接地址与钉扎指纹档案）及 `window-state.json`（窗口几何位置）。
 *
 * **安全红线**：遵循架构隔离规范，本类通过字段白名单清洗与重构，**绝不持久化任何模型配置、
 * 模型 API Key、OAuth 凭据或 Direct TLS Bearer Token**；即使外部传入包含上述字段的脏对象也会被剥离。
 */
export class DesktopStore {
  private readonly paths: ResolvedVerdorPaths;
  private cachedPreferences: DesktopPreferences | null = null;
  private cachedPreferencesJson: string | null = null;
  private lastWrittenPreferencesJson: string | null = null;
  private pendingAsyncPreferences: DesktopPreferences | null = null;
  private pendingAsyncSerialized: string | null = null;
  private pendingAsyncTimer: ReturnType<typeof setTimeout> | null = null;
  private asyncWriteChain: Promise<void> = Promise.resolve();
  private privateDirsReady = false;
  // 单调递增写盘代次：任何同步落盘或更新一轮异步写盘都会推进代次，确保过期异步落盘在 rename 前主动弃写防反向覆盖。
  private writeGen = 0;

  /**
   * 构造桌面端持久化存储实例。
   *
   * @param paths - 已解析的 Verdor 路径映射（不会在构造阶段创建磁盘目录）
   */
  constructor(paths: ResolvedVerdorPaths) {
    this.paths = paths;
  }

  /**
   * 获取当前存储绑定的只读路径配置对象。
   *
   * @returns 构造时注入的 {@link ResolvedVerdorPaths}
   */
  public getPaths(): ResolvedVerdorPaths {
    return this.paths;
  }

  private createDefaultPreferences(): DesktopPreferences {
    return {
      ...DEFAULT_TIMELINE_PREFERENCES,
      lastMode: null,
      lastWorkspaceRoot: this.paths.homeDir,
      sidebarWidth: 240,
      terminalHeight: 240,
      terminalOpen: false,
      markdownAutoSave: true,
      sourceAutoSave: false,
      filesTreeCollapsed: false,
      filesTreeWidthPx: FILES_TREE_WIDTH_DEFAULT,
      renderFrameRateMode: 'native',
      ambientBackgroundMode: 'dynamic',
      colorPalette: DEFAULT_COLOR_PALETTE,
      uiLanguage: 'system',
      artifactWebOfflineOnly: false,
      notifications: sanitizeNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES),
      clientId: `desktop-${crypto.randomUUID()}`,
    };
  }

  /**
   * 从磁盘读取并清洗桌面端 UI 偏好设置。
   *
   * @remarks
   * 若偏好文件不存在、JSON 解析失败或缺少有效的非空 `clientId`，则自动生成（或补全）
   * 稳定的 UUID `clientId` 并立即原子写回 `preferences.json`。
   *
   * @returns 经过严格白名单校验的 {@link DesktopPreferences}
   */
  public loadPreferences(): DesktopPreferences {
    if (this.cachedPreferences) {
      return { ...this.cachedPreferences };
    }
    const defaults = this.createDefaultPreferences();

    try {
      const raw = fs.readFileSync(this.paths.desktopPreferencesFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DesktopPreferences>;
      const merged = sanitizePreferences(parsed ?? {}, defaults);
      if (!parsed || typeof parsed.clientId !== 'string' || !parsed.clientId.trim()) {
        return this.savePreferences(merged);
      }
      const serialized = `${JSON.stringify(merged, null, 2)}\n`;
      this.cachedPreferences = merged;
      this.cachedPreferencesJson = serialized;
      this.lastWrittenPreferencesJson = serialized;
      return { ...merged };
    } catch {
      // 首次启动或偏好损坏时：生成并持久化稳定的 clientId 到 preferences.json
      return this.savePreferences(defaults);
    }
  }

  /**
   * 将桌面端偏好按白名单字段清洗后原子落盘至 `preferences.json`。
   *
   * @param prefs - 待保存的偏好对象（未知密钥字段会被剔除，越界数值会被钳制或回退默认）
   * @returns 实际写入磁盘的清洗后偏好副本
   */
  public savePreferences(prefs: DesktopPreferences): DesktopPreferences {
    this.cancelPendingAsyncTimer();
    const defaults = this.createDefaultPreferences();
    // 严格仅保留白名单内的非密 UI 偏好字段
    const sanitized = sanitizePreferences(prefs, defaults);
    const serialized = `${JSON.stringify(sanitized, null, 2)}\n`;
    this.writeGen += 1;
    this.cachedPreferences = sanitized;
    this.cachedPreferencesJson = serialized;
    this.pendingAsyncPreferences = null;
    this.pendingAsyncSerialized = null;
    if (this.lastWrittenPreferencesJson === serialized) {
      return { ...sanitized };
    }
    this.ensurePrivateDirsOnce();
    writeJsonAtomically(this.paths.desktopPreferencesFile, sanitized);
    this.lastWrittenPreferencesJson = serialized;
    return { ...sanitized };
  }

  private ensurePrivateDirsOnce(): void {
    if (this.privateDirsReady) return;
    ensurePrivateDir(this.paths.verdorRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    this.privateDirsReady = true;
  }

  private cancelPendingAsyncTimer(): void {
    if (this.pendingAsyncTimer !== null) {
      clearTimeout(this.pendingAsyncTimer);
      this.pendingAsyncTimer = null;
    }
  }

  private mergePreferencesPatch(patch: Partial<DesktopPreferences>): DesktopPreferences {
    const current = this.loadPreferences();
    const merged: DesktopPreferences = {
      ...current,
      ...patch,
      ...resolveTimelinePreferences(patch, current),
      clientId: current.clientId,
    };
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
    if ('artifactWebOfflineOnly' in patch) {
      merged.artifactWebOfflineOnly =
        typeof patch.artifactWebOfflineOnly === 'boolean'
          ? patch.artifactWebOfflineOnly
          : Boolean(current.artifactWebOfflineOnly);
    }
    if ('notifications' in patch) {
      merged.notifications = sanitizeNotificationPreferences(
        patch.notifications,
        sanitizeNotificationPreferences(current.notifications, DEFAULT_NOTIFICATION_PREFERENCES),
      );
    }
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
    if ('routing' in patch) {
      merged.routing = sanitizeRoutingPolicy(
        patch.routing,
        current.routing ?? DEFAULT_ROUTING_POLICY,
      );
    }
    if ('viewScope' in patch) {
      const trimmed = typeof patch.viewScope === 'string' ? patch.viewScope.trim() : '';
      if (trimmed) {
        merged.viewScope = trimmed;
      } else {
        delete merged.viewScope;
      }
    }
    if ('lastNewSessionDeviceId' in patch) {
      const trimmed =
        typeof patch.lastNewSessionDeviceId === 'string'
          ? patch.lastNewSessionDeviceId.trim()
          : '';
      if (trimmed) {
        merged.lastNewSessionDeviceId = trimmed;
      } else {
        delete merged.lastNewSessionDeviceId;
      }
    }
    if ('networkProxy' in patch) {
      merged.networkProxy = sanitizeNetworkProxyPreferences(
        patch.networkProxy,
        current.networkProxy,
      );
    }
    if ('pluginWindows' in patch) {
      merged.pluginWindows = sanitizePluginWindowPreferences(
        patch.pluginWindows,
        current.pluginWindows,
      );
    }
    if ('taskManagerShortcut' in patch) {
      const trimmed =
        typeof patch.taskManagerShortcut === 'string'
          ? patch.taskManagerShortcut.trim().slice(0, 64)
          : '';
      if (trimmed && !/[\r\n\0]/.test(trimmed)) {
        merged.taskManagerShortcut = trimmed;
      } else {
        delete merged.taskManagerShortcut;
      }
    }
    return merged;
  }

  /**
   * 增量合并并同步保存桌面端偏好补丁，同时锁定既有的稳定 `clientId` 不被篡改。
   *
   * @param patch - 需要局部更新的偏好字段集合
   * @returns 合并并清洗后落盘的完整 {@link DesktopPreferences}
   */
  public updatePreferences(patch: Partial<DesktopPreferences>): DesktopPreferences {
    return this.savePreferences(this.mergePreferencesPatch(patch));
  }

  /**
   * 增量合并偏好补丁并经由内存缓存 + 防抖异步原子写盘落库，避免 IPC 高频调用阻塞主进程事件循环（`BUG 0198`）。
   *
   * @remarks
   * 通过单调递增 `writeGen` 代次守卫确保：若异步写盘在途期间发生了同步 `savePreferences`/`updatePreferences`
   * 或更新一轮偏好写入，过期异步写入会在 `rename` 前主动删除临时文件放弃提交，绝不反向覆盖磁盘新状态。
   *
   * @param patch - 需要局部更新的偏好字段集合
   * @param debounceMs - 尾缘合并防抖时长（毫秒，默认 `150ms`）
   * @returns 合并并清洗后的最新 {@link DesktopPreferences} 浅拷贝（内存态即时生效）
   */
  public updatePreferencesAsync(
    patch: Partial<DesktopPreferences>,
    debounceMs = 150,
  ): DesktopPreferences {
    const defaults = this.createDefaultPreferences();
    const sanitized = sanitizePreferences(this.mergePreferencesPatch(patch), defaults);
    const serialized = `${JSON.stringify(sanitized, null, 2)}\n`;
    const prevCachedJson = this.cachedPreferencesJson;
    this.cachedPreferences = sanitized;
    this.cachedPreferencesJson = serialized;
    if (
      serialized === this.lastWrittenPreferencesJson &&
      this.pendingAsyncPreferences === null &&
      serialized === prevCachedJson
    ) {
      return { ...sanitized };
    }
    const gen = ++this.writeGen;
    this.pendingAsyncPreferences = sanitized;
    this.pendingAsyncSerialized = serialized;

    this.cancelPendingAsyncTimer();
    const flushAsync = () => {
      this.pendingAsyncTimer = null;
      const targetPrefs = this.pendingAsyncPreferences;
      const targetSerialized = this.pendingAsyncSerialized;
      this.pendingAsyncPreferences = null;
      this.pendingAsyncSerialized = null;
      if (!targetPrefs || !targetSerialized || gen !== this.writeGen) return;
      if (targetSerialized === this.lastWrittenPreferencesJson) {
        return;
      }
      this.asyncWriteChain = this.asyncWriteChain
        .then(async () => {
          if (gen !== this.writeGen) return;
          this.ensurePrivateDirsOnce();
          const committed = await writeJsonAtomicallyAsync(
            this.paths.desktopPreferencesFile,
            targetPrefs,
            targetSerialized,
            {
              skipEnsureDir: this.privateDirsReady,
              shouldCommit: () => gen === this.writeGen,
            },
          );
          if (committed) {
            if (gen === this.writeGen) {
              this.lastWrittenPreferencesJson = targetSerialized;
            } else {
              // 若提交后代次已推进，失效已落盘缓存快照确保后续同步或异步写盘绝不误跳过。
              this.lastWrittenPreferencesJson = null;
            }
          }
        })
        .catch(() => {
          // 异步写盘失败（如私有目录在运行期被外部删除）时复位目录自愈标记，不污染串行链。
          this.privateDirsReady = false;
        });
    };

    if (debounceMs <= 0) {
      flushAsync();
    } else {
      this.pendingAsyncTimer = setTimeout(flushAsync, debounceMs);
      this.pendingAsyncTimer.unref?.();
    }
    return { ...sanitized };
  }

  /**
   * 立即同步冲刷所有尚未确认落盘的偏好更新（涵盖待触发防抖与在途异步写盘），
   * 用于 Electron `before-quit` 关机保底与测试确定性验证。
   */
  public flushPendingPreferencesSync(): void {
    this.cancelPendingAsyncTimer();
    const targetPrefs = this.pendingAsyncPreferences ?? this.cachedPreferences;
    const targetSerialized = this.pendingAsyncSerialized ?? this.cachedPreferencesJson;
    this.pendingAsyncPreferences = null;
    this.pendingAsyncSerialized = null;
    if (!targetPrefs || !targetSerialized || targetSerialized === this.lastWrittenPreferencesJson) {
      return;
    }
    this.writeGen += 1;
    this.ensurePrivateDirsOnce();
    writeJsonAtomically(this.paths.desktopPreferencesFile, targetPrefs);
    this.lastWrittenPreferencesJson = targetSerialized;
  }

  /**
   * 等待当前串行链上所有在途的异步偏好写盘任务结束（供 `before-quit` 优雅退出收尾使用）。
   */
  public waitForAsyncPreferencesWrite(): Promise<void> {
    return this.asyncWriteChain;
  }

  /**
   * 读取 `~/.verdor/desktop/devices.json` 中的全部非密设备个性化配置。
   *
   * @remarks
   * 读取前校验非符号链接；文件缺失或损坏时安全回退为空对象 `{}`。
   */
  public loadDevicesMeta(): Record<string, DeviceUserMetadata> {
    try {
      const stat = fs.lstatSync(this.paths.desktopDevicesFile);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return {};
      }
      const raw = fs.readFileSync(this.paths.desktopDevicesFile, 'utf8');
      const parsed = JSON.parse(raw);
      return sanitizeDevicesMetaMap(parsed);
    } catch {
      return {};
    }
  }

  /**
   * 按严格非密白名单清洗并原子落盘整份 `devices.json`（目录 `0700`、文件 `0600`、拒软链）。
   */
  public saveDevicesMeta(
    map: Record<string, DeviceUserMetadata>,
  ): Record<string, DeviceUserMetadata> {
    const sanitized = sanitizeDevicesMetaMap(map);
    ensurePrivateDir(this.paths.verdorRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopDevicesFile, sanitized);
    return sanitized;
  }

  /**
   * 增量更新指定设备的非密个性化元数据并原子落盘。
   */
  public updateDeviceMeta(
    deviceId: string,
    patch: Partial<DeviceUserMetadata>,
  ): DeviceUserMetadata {
    const key = deviceId.trim();
    if (!key || key.length > 128 || /[\r\n\0]/.test(key)) {
      throw new Error(`Invalid deviceId for devices.json: "${deviceId}"`);
    }
    const all = this.loadDevicesMeta();
    const nextEntry = sanitizeDeviceUserMetadata(patch, all[key]);
    all[key] = nextEntry;
    this.saveDevicesMeta(all);
    return nextEntry;
  }

  /**
   * 从 `devices.json` 删除指定设备的持久化非密元数据条目。
   */
  public deleteDeviceMeta(deviceId: string): boolean {
    const key = deviceId.trim();
    if (!key) {
      return false;
    }
    const all = this.loadDevicesMeta();
    if (!Object.prototype.hasOwnProperty.call(all, key)) {
      return false;
    }
    delete all[key];
    this.saveDevicesMeta(all);
    return true;
  }

  /**
   * 读取所有已保存的远端节点连接档案。
   *
   * @remarks
   * 若 `profiles.json` 不存在、损坏或非数组格式，静默回退为空数组 `[]`；
   * 返回前会过滤掉缺少 `id`、`name` 或 `transport` 不在合法枚举集合中的条目。
   *
   * @returns 合法的 {@link RemoteNodeProfile} 数组
   */
  public listProfiles(): RemoteNodeProfile[] {
    try {
      const raw = fs.readFileSync(this.paths.desktopProfilesFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed
        .filter(
          (item): item is RemoteNodeProfile =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            typeof item.name === 'string' &&
            VALID_REMOTE_TRANSPORTS.has(item.transport as RemoteTransportKind),
        )
        .map((item) => {
          const lastKnownDaemonId =
            typeof item.lastKnownDaemonId === 'string' && item.lastKnownDaemonId.trim()
              ? item.lastKnownDaemonId.trim()
              : undefined;
          return lastKnownDaemonId !== undefined
            ? { ...item, lastKnownDaemonId }
            : item;
        });
    } catch {
      return [];
    }
  }

  /**
   * 新增或覆盖保存一条远端节点配置档案（置顶到列表首位）。
   *
   * @remarks
   * 仅保留地址、指纹、SSH 目标与端口等非密元信息，绝不写入 Bearer Token 等敏感字段；
   * - `id` 为空时自动生成 UUID；
   * - `name` 裁剪后为空时默认 `'Remote Node'`；
   * - `certSha256` 统一转为小写并剔除冒号。
   *
   * @param profile - 待保存的节点配置（不含由服务端生成的 `updatedUnixMs`）
   * @returns 更新并原子写入磁盘后的完整档案数组
   */
  public saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): RemoteNodeProfile[] {
    const existing = this.listProfiles();
    const prev = profile.id ? existing.find((item) => item.id === profile.id) : undefined;
    const explicitDaemonId =
      'lastKnownDaemonId' in profile
        ? profile.lastKnownDaemonId?.trim() || undefined
        : prev?.transport === profile.transport
          ? prev?.lastKnownDaemonId?.trim() || undefined
          : undefined;
    // 严格仅保留非密配置字段，严禁持久化 Bearer Token、OAuth 凭据或 API Key
    const sanitized: RemoteNodeProfile = {
      id: profile.id || crypto.randomUUID(),
      name: profile.name.trim() || 'Remote Node',
      transport: profile.transport,
      address: profile.address?.trim() || undefined,
      certSha256: profile.certSha256?.trim().toLowerCase().replace(/:/g, '') || undefined,
      serverName: profile.serverName?.trim() || undefined,
      sshTarget: profile.sshTarget?.trim() || undefined,
      remoteSocketPath: profile.remoteSocketPath?.trim() || undefined,
      sshPort:
        typeof profile.sshPort === 'number' && profile.sshPort > 0 ? profile.sshPort : undefined,
      identityFile: profile.identityFile?.trim() || undefined,
      ...(explicitDaemonId ? { lastKnownDaemonId: explicitDaemonId } : {}),
      updatedUnixMs: Date.now(),
    };

    const next = existing.filter((item) => item.id !== sanitized.id);
    next.unshift(sanitized);
    ensurePrivateDir(this.paths.verdorRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopProfilesFile, next);
    return next;
  }

  /**
   * 按 `id` 删除指定的远端节点档案并原子写回 `profiles.json`。
   *
   * @param id - 待删除节点的唯一标识（不存在时相当于幂等无操作并重写列表）
   * @returns 删除后剩余的 {@link RemoteNodeProfile} 数组
   */
  public deleteProfile(id: string): RemoteNodeProfile[] {
    const next = this.listProfiles().filter((item) => item.id !== id);
    ensurePrivateDir(this.paths.verdorRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopProfilesFile, next);
    return next;
  }

  /**
   * 读取上次保存的主窗口几何位置与最大化状态。
   *
   * @remarks
   * 当文件不存在、JSON 无效或宽高非有限数字时返回 `null`；有效读取的宽高会分别钳制至
   * `>= 1024` 与 `>= 680` 并取整。
   *
   * @returns 清洗后的 {@link WindowBoundsState}；缺失或无效时返回 `null`
   */
  public loadWindowBounds(): WindowBoundsState | null {
    try {
      const raw = fs.readFileSync(this.paths.desktopWindowStateFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<WindowBoundsState>;
      if (
        !parsed ||
        typeof parsed.width !== 'number' ||
        typeof parsed.height !== 'number' ||
        !Number.isFinite(parsed.width) ||
        !Number.isFinite(parsed.height)
      ) {
        return null;
      }
      return {
        width: Math.max(1024, Math.round(parsed.width)),
        height: Math.max(680, Math.round(parsed.height)),
        x: typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? Math.round(parsed.x) : undefined,
        y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? Math.round(parsed.y) : undefined,
        isMaximized: Boolean(parsed.isMaximized),
      };
    } catch {
      return null;
    }
  }

  /**
   * 清洗并原子写入当前主窗口几何状态至 `window-state.json`。
   *
   * @param bounds - 当前窗口尺寸、可选坐标与最大化标记
   */
  public saveWindowBounds(bounds: WindowBoundsState): void {
    const sanitized: WindowBoundsState = {
      width: Math.max(1024, Math.round(bounds.width)),
      height: Math.max(680, Math.round(bounds.height)),
      x: typeof bounds.x === 'number' && Number.isFinite(bounds.x) ? Math.round(bounds.x) : undefined,
      y: typeof bounds.y === 'number' && Number.isFinite(bounds.y) ? Math.round(bounds.y) : undefined,
      isMaximized: Boolean(bounds.isMaximized),
    };
    ensurePrivateDir(this.paths.verdorRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopWindowStateFile, sanitized);
  }
}

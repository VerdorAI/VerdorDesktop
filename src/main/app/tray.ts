/**
 * `[Main]` 跨平台系统托盘图标、连接态摘要、电脑控制接管与插件独立窗口总控菜单模块（`design/0080`、`design/0091`）。
 *
 * @remarks
 * 维护托盘图标与动态上下文菜单，支持界面语言热切换后原位重建托盘文案，
 * 并在退出阶段释放原生 `Tray` 句柄。
 */

import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import { tMain } from '../i18n';
import { resolveAppResourceIconPath } from './resource-icons';

// ==============================
// 导出托盘状态类型、配置接口与托盘管理器
// ==============================

/**
 * `[Main]` 系统托盘展示的当前 Daemon 连接状态枚举值。
 */
export type TrayConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * `[Main]` 系统托盘展示的电脑控制活跃状态摘要。
 */
export interface ComputerTrayStatus {
  readonly active: boolean;
  readonly appName: string;
  readonly stateLabel: string;
  readonly canTakeover: boolean;
}

/**
 * `[Main]` 系统托盘中列出的单个已开启插件独立窗口摘要项（`design/0091`）。
 */
export interface PluginWindowTrayItem {
  readonly nodeId: string;
  readonly pluginId: string;
  readonly windowKey: string;
  readonly preset: 'panel' | 'overlay';
  readonly title: string;
  readonly pluginDisplayName: string;
  readonly deviceAlias?: string;
  readonly visible: boolean;
}

/**
 * `[Main]` 系统托盘插件独立窗口与悬浮挂件总控快照（`design/0091`）。
 */
export interface PluginWindowsTraySnapshot {
  readonly overlaysHidden: boolean;
  readonly overlayCount: number;
  readonly multiDevice: boolean;
  readonly windows: readonly PluginWindowTrayItem[];
}

/**
 * `[Main]` 系统托盘管理器初始化选项。
 */
export interface TrayManagerOptions {
  /**
   * 可选托盘图标文件路径；省略时在 macOS 自动解析 `resources/icons/trayTemplate.png`，
   * 在 Windows / Linux 自动解析 `resources/icons/icon.png`。
   */
  iconPath?: string;

  /** 可选运行环境徽标（如开发隔离态 `'Dev Isolated'`），在每次托盘状态刷新时持久渲染。 */
  environmentLabel?: string;

  /** 用户点击托盘图标或「显示主窗口」菜单项时激活或新建主窗口的回调。 */
  onActivateMainWindow?: () => void;

  /** 用户通过托盘菜单触发退出应用时的回调。 */
  onQuitRequested?: () => void;

  /** 用户通过托盘菜单触发暂停电脑控制并由人工接管时的回调。 */
  onComputerTakeover?: () => void;

  /** 用户通过托盘菜单触发立即终止电脑控制时的回调。 */
  onComputerStop?: () => void;

  /** 用户通过托盘菜单切换「暂停提醒 1 小时 / 恢复提醒」时的回调。 */
  onToggleNotificationMute?: () => void;

  /** 用户通过托盘菜单一键切换「隐藏 / 恢复全部悬浮扩展」时的回调（`design/0091`）。 */
  onToggleAllPluginOverlays?: () => void;

  /** 用户通过托盘子菜单定位并聚焦某个已开启插件独立窗口时的回调（`design/0091`）。 */
  onFocusPluginWindow?: (item: PluginWindowTrayItem) => void;

  /** 用户通过托盘子菜单关闭某个已开启插件独立窗口时的回调（`design/0091`）。 */
  onClosePluginWindow?: (item: PluginWindowTrayItem) => void;

  /** 用户通过托盘子菜单一键关闭全部插件独立窗口时的回调（`design/0091`）。 */
  onCloseAllPluginWindows?: () => void;
}

/**
 * `[Main]` 跨平台系统托盘管理器（对应 `design/0005` `main/app/tray.ts`）。
 *
 * @remarks
 * - **macOS（`darwin`）**：优先加载 `resources/icons/trayTemplate.png`（自动匹配同目录 `@2x`
 *   Retina 模板图并跟随菜单栏深浅色反色渲染）；
 * - **Windows / Linux**：加载彩色圆角图标 `resources/icons/icon.png` 并绑定左键激活主窗口；
 * - 若运行于无头测试环境或图标文件尚未落盘，自动安全降级为空操作而不阻塞主进程启动。
 */
export class TrayManager {
  private status: TrayConnectionStatus = 'disconnected';
  private computerStatus: ComputerTrayStatus | null = null;
  private pluginWindowsSnapshot: PluginWindowsTraySnapshot | null = null;
  private notificationsMuted = false;
  private initialized = false;
  private tray: Tray | null = null;

  /**
   * 构造系统托盘管理器实例。
   *
   * @param options - 托盘图标路径与交互回调配置，默认为空对象
   */
  constructor(private readonly options: TrayManagerOptions = {}) {}

  /**
   * 初始化系统托盘实例并绑定右键菜单与激活回调。
   */
  public init(): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    const defaultIconName = process.platform === 'darwin' ? 'trayTemplate.png' : 'icon.png';
    const resolvedPath = this.options.iconPath ?? resolveAppResourceIconPath(defaultIconName);
    if (!resolvedPath || typeof Tray !== 'function' || typeof nativeImage?.createFromPath !== 'function') {
      return;
    }

    try {
      const iconImage = nativeImage.createFromPath(resolvedPath);
      if (iconImage.isEmpty()) {
        return;
      }

      if (process.platform === 'darwin' && path.basename(resolvedPath).includes('Template')) {
        iconImage.setTemplateImage(true);
      }

      const tray = new Tray(iconImage);
      if (process.platform !== 'darwin') {
        tray.on('click', () => {
          this.options.onActivateMainWindow?.();
        });
      }

      this.tray = tray;
      this.syncTrayPresentation();
    } catch {
      // 无头环境或 Electron 未就绪时保持安全降级，不影响主工作台生命周期
      this.tray = null;
    }
  }

  /**
   * 返回系统托盘是否已完成初始化且尚未释放。
   *
   * @returns 已初始化时返回 `true`，调用 {@link TrayManager.dispose} 后返回 `false`
   */
  public isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * 返回底层原生 Electron `Tray` 实例是否已成功挂载且尚未销毁。
   *
   * @returns 原生托盘图标活跃时返回 `true`
   */
  public hasNativeTray(): boolean {
    return this.tray !== null && !this.tray.isDestroyed();
  }

  /**
   * 获取当前记录在托盘上的连接状态。
   *
   * @returns 当前 {@link TrayConnectionStatus}
   */
  public getStatus(): TrayConnectionStatus {
    return this.status;
  }

  /**
   * 同步更新托盘关联的后端连接状态并刷新菜单提示文案。
   *
   * @param status - 最新的连接状态值
   */
  public setStatus(status: TrayConnectionStatus): void {
    this.status = status;
    this.syncTrayPresentation();
  }

  /**
   * 同步更新托盘中的电脑控制活跃状态；激活时提供兜底「暂停由你操作」与「立即停止电脑控制」入口。
   *
   * @param status - 当前电脑控制活跃状态；传 `null` 或 `active: false` 时清除菜单条目
   */
  public setComputerUseStatus(status: ComputerTrayStatus | null): void {
    this.computerStatus = status && status.active ? status : null;
    this.syncTrayPresentation();
  }

  /** 同步更新托盘中的通知静音状态标记。 */
  public setNotificationsMuted(mutedUntilUnixMs: number | null): void {
    const next = typeof mutedUntilUnixMs === 'number' && mutedUntilUnixMs > Date.now();
    if (this.notificationsMuted === next) return;
    this.notificationsMuted = next;
    this.syncTrayPresentation();
  }

  /**
   * 同步更新托盘中的插件独立窗口与悬浮扩展总控快照（`design/0091`）。
   */
  public setPluginWindowsSnapshot(snapshot: PluginWindowsTraySnapshot | null): void {
    this.pluginWindowsSnapshot = snapshot;
    this.syncTrayPresentation();
  }

  /** 语言切换后按最新主进程语言重建托盘菜单与悬停提示。 */
  public refreshLocale(): void {
    this.syncTrayPresentation();
  }

  /**
   * 幂等销毁原生托盘句柄并重置初始化状态标记。
   */
  public dispose(): void {
    if (this.tray && !this.tray.isDestroyed()) {
      try {
        this.tray.destroy();
      } catch {
        // 忽略退出阶段的托盘销毁异常
      }
    }
    this.tray = null;
    this.initialized = false;
  }

  private syncTrayPresentation(): void {
    if (!this.tray || this.tray.isDestroyed()) {
      return;
    }

    const statusLabel = tMain(`nav:tray.status.${this.status}`);
    const envLabel = this.options.environmentLabel?.trim();
    const baseAppTitle = tMain('common:app.windowTitle');
    const titlePrefix = envLabel ? `${baseAppTitle} [${envLabel}]` : baseAppTitle;
    const computerActive = this.computerStatus?.active ? this.computerStatus : null;
    const defaultApp = tMain('nav:tray.computerDefaultApp');
    const defaultState = tMain('nav:tray.computerDefaultState');
    const tooltip = computerActive
      ? `${titlePrefix} (${statusLabel} · ${tMain('nav:tray.computerControlTooltip', { appName: computerActive.appName || defaultApp })})`
      : `${titlePrefix} (${statusLabel})`;
    this.tray.setToolTip(tooltip);

    if (typeof Menu?.buildFromTemplate !== 'function') {
      return;
    }

    const computerItems: MenuItemConstructorOptions[] = computerActive
      ? [
          {
            label: tMain('nav:tray.computerControl', {
              appName: computerActive.appName || defaultApp,
              state: computerActive.stateLabel || defaultState,
            }),
            enabled: false,
          },
          {
            label: tMain('nav:tray.computerTakeover'),
            enabled: computerActive.canTakeover,
            click: () => {
              this.options.onComputerTakeover?.();
            },
          },
          {
            label: tMain('nav:tray.computerStop'),
            click: () => {
              this.options.onComputerStop?.();
            },
          },
          { type: 'separator' },
        ]
      : [];

    const pluginWindowItems: MenuItemConstructorOptions[] = [];
    const pwSnap = this.pluginWindowsSnapshot;
    if (pwSnap) {
      if (this.options.onToggleAllPluginOverlays && (pwSnap.overlayCount > 0 || pwSnap.overlaysHidden)) {
        pluginWindowItems.push({
          label: pwSnap.overlaysHidden
            ? tMain('nav:tray.restoreAllPluginOverlays')
            : tMain('nav:tray.hideAllPluginOverlays'),
          click: () => {
            this.options.onToggleAllPluginOverlays?.();
          },
        });
      }
      if (pwSnap.windows.length > 0) {
        const subItems: MenuItemConstructorOptions[] = pwSnap.windows.map((item) => {
          const baseTitle = item.title.trim() || item.pluginDisplayName || item.pluginId;
          const label =
            pwSnap.multiDevice && item.deviceAlias?.trim()
              ? `${baseTitle} · ${item.deviceAlias.trim()}`
              : baseTitle;
          return {
            label,
            submenu: [
              {
                label: tMain('nav:tray.pluginWindowFocus'),
                click: () => {
                  this.options.onFocusPluginWindow?.(item);
                },
              },
              {
                label: tMain('nav:tray.pluginWindowClose'),
                click: () => {
                  this.options.onClosePluginWindow?.(item);
                },
              },
            ],
          };
        });
        if (this.options.onCloseAllPluginWindows) {
          subItems.push(
            { type: 'separator' },
            {
              label: tMain('nav:tray.pluginWindowsCloseAll'),
              click: () => {
                this.options.onCloseAllPluginWindows?.();
              },
            },
          );
        }
        pluginWindowItems.push({
          label: tMain('nav:tray.pluginWindowsMenu', { count: pwSnap.windows.length }),
          submenu: subItems,
        });
      }
      if (pluginWindowItems.length > 0) {
        pluginWindowItems.push({ type: 'separator' });
      }
    }

    const menuTemplate: MenuItemConstructorOptions[] = [
      { label: titlePrefix, enabled: false },
      { label: tMain('nav:tray.nodeStatus', { status: statusLabel }), enabled: false },
      { type: 'separator' },
      ...computerItems,
      ...pluginWindowItems,
      {
        label: tMain('nav:tray.showMainWindow'),
        click: () => {
          this.options.onActivateMainWindow?.();
        },
      },
      ...(this.options.onToggleNotificationMute
        ? [
            {
              label: this.notificationsMuted
                ? tMain('nav:tray.resumeNotifications')
                : tMain('nav:tray.muteNotifications'),
              click: () => {
                this.options.onToggleNotificationMute?.();
              },
            },
          ]
        : []),
      { type: 'separator' },
      {
        label: tMain('nav:tray.quit'),
        click: () => {
          this.options.onQuitRequested?.();
        },
      },
    ];

    this.tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
  }
}

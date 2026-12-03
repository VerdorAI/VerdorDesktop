// ==============================
// 导出托盘状态类型、配置接口与骨架管理器
// ==============================

/**
 * `[Main]` 系统托盘展示的当前 Daemon 连接状态枚举值。
 */
export type TrayConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * `[Main]` 系统托盘管理器初始化选项。
 */
export interface TrayManagerOptions {
  /**
   * 可选托盘图标文件路径（预留对接 `resources/icons/trayTemplate.png` 等模板图标）。
   *
   * @defaultValue 由未落地的原生图标资源策略决定
   */
  iconPath?: string;

  /** 用户点击托盘主操作项时激活或新建主窗口的回调。 */
  onActivateMainWindow?: () => void;

  /** 用户通过托盘菜单触发退出应用时的回调。 */
  onQuitRequested?: () => void;
}

/**
 * `[Main]` 预留的跨平台系统托盘管理骨架（对应 `design/0005` `main/app/tray.ts`）。
 *
 * @remarks
 * 当前保持完整的生命周期与连接状态跟踪接口，待 `resources/icons/trayTemplate.png`
 * （macOS 深浅色菜单栏自动适配的 Template 图标）及 Windows/Linux 托盘图标资产就绪后，
 * 即可在 {@link TrayManager.init} 中挂载 Electron `Tray` 实例并同步状态徽标与右键菜单。
 */
export class TrayManager {
  private status: TrayConnectionStatus = 'disconnected';
  private initialized = false;

  /**
   * 构造系统托盘管理器实例。
   *
   * @param options - 托盘图标路径与交互回调配置，默认为空对象
   */
  constructor(private readonly options: TrayManagerOptions = {}) {}

  /**
   * 初始化系统托盘实例并标记就绪状态。
   *
   * @remarks
   * 在原生图标资产尚未随包发布前保留为空操作并置位内部初始化标记，保证调用时序兼容。
   */
  public init(): void {
    // 保留空操作直至 resources/icons/trayTemplate.png 原生托盘图标资源就绪
    void this.options;
    this.initialized = true;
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
   * 获取当前记录在托盘上的连接状态。
   *
   * @returns 当前 {@link TrayConnectionStatus}
   */
  public getStatus(): TrayConnectionStatus {
    return this.status;
  }

  /**
   * 同步更新托盘关联的后端连接状态。
   *
   * @param status - 最新的连接状态值
   */
  public setStatus(status: TrayConnectionStatus): void {
    this.status = status;
  }

  /**
   * 幂等销毁托盘句柄并重置初始化状态标记。
   */
  public dispose(): void {
    this.initialized = false;
  }
}

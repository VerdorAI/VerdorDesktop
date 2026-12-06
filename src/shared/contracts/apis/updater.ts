/**
 * `[Shared]` VerdorDesktop 桌面与外部/远端服务联合更新检查契约（零 Node/Electron/DOM 依赖）。
 */

// ==============================
// 导出更新状态快照与桌面更新桥接接口
// ==============================

/** 桌面端安装包下载与就绪状态。 */
export type DesktopPackageUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

/** 桌面端自身安装包的最新更新摘要。 */
export interface DesktopSelfUpdateInfo {
  readonly status: DesktopPackageUpdateStatus;
  readonly latestVersion: string;
  readonly mandatory: boolean;
  readonly progressPercent: number;
  readonly releaseNotes: string;
  readonly releaseUrl: string;
  readonly error: string;
}

/** 已连守护服务（内嵌同包或外置常驻/远端节点）的更新检测摘要。 */
export interface LinkedServiceUpdateInfo {
  readonly hasUpdate: boolean;
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly mandatory: boolean;
  readonly isExternalNode: boolean;
  readonly releaseUrl: string;
}

/** 渲染层通过 `@/platform` 订阅与消费的联合更新完整状态快照。 */
export interface DesktopUpdaterSnapshot {
  readonly desktopVersion: string;
  readonly checking: boolean;
  readonly checkedAt: string;
  readonly desktop: DesktopSelfUpdateInfo;
  readonly service: LinkedServiceUpdateInfo | null;
}

/** Electron Preload `window.verdor.updater` 与渲染层适配器共同实现的更新能力桥接。 */
export interface DesktopUpdaterBridge {
  /** 获取当前内存缓存的联合更新快照。 */
  getUpdateState(): Promise<DesktopUpdaterSnapshot>;
  /** 执行 `/update/api/v1/check-batch` 联合检查并同步探测 Electron 增量清单（5s 超时静默降级）。 */
  checkForUpdates(): Promise<DesktopUpdaterSnapshot>;
  /** 触发桌面端新安装包下载（`electron-updater` 或打开官方发版页）。 */
  downloadDesktopUpdate(): Promise<DesktopUpdaterSnapshot>;
  /** 当新安装包已就绪时立即退出并安装更新。 */
  quitAndInstallUpdate(): Promise<boolean>;
  /** 订阅主进程更新状态变更广播，返回幂等注销函数。 */
  onUpdateStateChanged(cb: (snapshot: DesktopUpdaterSnapshot) => void): () => void;
}

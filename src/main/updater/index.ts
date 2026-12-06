/**
 * `[Main]` `VerdorDesktop` 主进程联合检查更新与 `electron-updater` 增量升级协调器。
 */

import { app, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { EventEmitter } from 'node:events';
import type { DesktopUpdaterSnapshot } from '../../shared/contracts/apis/updater';
import type { ConnectionManager } from '../connection-manager';
import { compareSemver, fetchBatchUpdateCheck, resolveSafeUpdateOrigin } from './batch-check';

// ==============================
// 导出桌面端更新协调服务
// ==============================

/**
 * `[Main]` 协调 `electron-updater`（仅打包后可用）与 `/update/api/v1/check-batch` 联合检测的主进程服务。
 *
 * @remarks
 * - 默认配置 `autoDownload = false`，发现更新后由用户确认再触发下载与重启安装；
 * - 任何检查异常均静默回退，绝不阻塞窗口启动与正常使用。
 */
export class DesktopUpdaterService extends EventEmitter {
  private readonly manager: ConnectionManager;
  private snapshot: DesktopUpdaterSnapshot;
  private initializedAutoUpdater = false;

  constructor(manager: ConnectionManager) {
    super();
    this.manager = manager;
    this.snapshot = {
      desktopVersion: app.getVersion(),
      checking: false,
      checkedAt: '',
      desktop: {
        status: 'idle',
        latestVersion: app.getVersion(),
        mandatory: false,
        progressPercent: 0,
        releaseNotes: '',
        releaseUrl: 'https://verdor.dev/update',
        error: '',
      },
      service: null,
    };
  }

  /** 返回当前缓存快照的只读副本。 */
  getState(): DesktopUpdaterSnapshot {
    return this.snapshot;
  }

  /**
   * 发起 `/update/api/v1/check-batch` 联合检查；已打包态同步唤醒 `electron-updater`。
   */
  async checkAll(): Promise<DesktopUpdaterSnapshot> {
    if (this.snapshot.checking) {
      return this.snapshot;
    }

    this.ensureAutoUpdaterListeners();
    this.updateSnapshot({
      ...this.snapshot,
      checking: true,
      desktop: {
        ...this.snapshot.desktop,
        status: 'checking',
        error: '',
      },
    });

    const conn = this.manager.getState();
    const isConnected = conn.status === 'connected' && Boolean(conn.handshake?.daemonVersion);
    const serviceVersion = isConnected ? conn.handshake?.daemonVersion : undefined;
    const isExternalService = conn.mode !== 'ephemeral';
    const protoVersion = isConnected ? conn.handshake?.protocolVersion : undefined;

    const batchOutcome = await fetchBatchUpdateCheck({
      desktopVersion: app.getVersion(),
      serviceVersion,
      isExternalService,
      coreProtocolVersion: protoVersion,
    });

    let nextDesktop = batchOutcome.desktop;

    // 仅在打包安装包态调用 electron-updater 检查增量清单（附带 5s 超时保护与 SemVer 严格比较）
    if (app.isPackaged) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const updateOrigin = resolveSafeUpdateOrigin(process.env.VERDOR_UPDATE_BASE_URL);
        autoUpdater.setFeedURL({
          provider: 'generic',
          url: `${updateOrigin}/update/api/v1/dl/desktop/stable`,
        });
        const checkResult = await Promise.race([
          autoUpdater.checkForUpdates(),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 5000);
          }),
        ]);
        const remoteVer = checkResult?.updateInfo?.version;
        if (remoteVer && compareSemver(remoteVer, app.getVersion()) > 0) {
          nextDesktop = {
            ...nextDesktop,
            status: 'available',
            latestVersion: remoteVer,
          };
        }
      } catch {
        // 已由 batchOutcome 提供明确状态，静默忽略开发态或无签名清单时的 electron-updater 异常
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    }

    this.updateSnapshot({
      desktopVersion: app.getVersion(),
      checking: false,
      checkedAt: batchOutcome.checkedAt,
      desktop: nextDesktop,
      service: batchOutcome.service,
    });

    return this.snapshot;
  }

  /**
   * 下载可用桌面更新；若处于未打包开发态则改为打开官方发版页。
   */
  async downloadDesktopUpdate(): Promise<DesktopUpdaterSnapshot> {
    if (!app.isPackaged) {
      await shell.openExternal(this.snapshot.desktop.releaseUrl || 'https://verdor.dev/update');
      return this.snapshot;
    }

    this.ensureAutoUpdaterListeners();
    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        status: 'downloading',
        progressPercent: 0,
      },
    });

    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'error',
          error: err instanceof Error ? err.message : 'Download failed',
        },
      });
    }
    return this.snapshot;
  }

  /** 安装已下载完成的安装包并重启应用。 */
  quitAndInstall(): boolean {
    if (!app.isPackaged || this.snapshot.desktop.status !== 'downloaded') {
      return false;
    }
    autoUpdater.quitAndInstall();
    return true;
  }

  private ensureAutoUpdaterListeners(): void {
    if (this.initializedAutoUpdater) {
      return;
    }
    this.initializedAutoUpdater = true;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('download-progress', (progress) => {
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'downloading',
          progressPercent: Math.round(progress.percent),
        },
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'downloaded',
          latestVersion: info.version,
          progressPercent: 100,
        },
      });
    });

    autoUpdater.on('error', (err) => {
      if (this.snapshot.desktop.status === 'downloading') {
        this.updateSnapshot({
          ...this.snapshot,
          desktop: {
            ...this.snapshot.desktop,
            status: 'error',
            error: err.message,
          },
        });
      }
    });
  }

  private updateSnapshot(next: DesktopUpdaterSnapshot): void {
    this.snapshot = next;
    this.emit('stateChanged', next);
  }
}

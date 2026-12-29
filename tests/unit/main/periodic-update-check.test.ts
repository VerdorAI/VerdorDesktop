import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionState } from '../../../src/shared/types';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import {
  DesktopUpdaterService,
  INITIAL_PERIODIC_CHECK_DELAY_MS,
  PERIODIC_UPDATE_CHECK_INTERVAL_MS,
} from '../../../src/main/updater';
import type { ConnectionManager } from '../../../src/main/connection-manager';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-periodic-upd-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class MinimalMockConnectionManager extends EventEmitter {
  public readonly paths;
  public readonly store: DesktopStore;
  public state: ConnectionState;

  constructor(homeDir: string) {
    super();
    this.paths = resolveVerdorPaths({ homeDir, machineId: 'periodic-update-test' });
    this.store = new DesktopStore(this.paths);
    this.state = {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId: 'client-periodic',
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    };
  }

  getPaths() {
    return this.paths;
  }
  getStore() {
    return this.store;
  }
  getState() {
    return this.state;
  }
  resolveDaemonBinary() {
    return null;
  }
  getResolvedDaemonBinPath() {
    return null;
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('DesktopUpdaterService 每小时定时更新检查与休眠唤醒补检', () => {
  it('默认周期严格为 1 小时；启动兜底后每小时自动静默检查新版本，且 dispose 后彻底停止', async () => {
    expect(PERIODIC_UPDATE_CHECK_INTERVAL_MS).toBe(60 * 60 * 1000);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T00:00:00.000Z'));

    const mgr = new MinimalMockConnectionManager(makeTempDir());
    let callCount = 0;
    const fetcher = vi.fn(async () => {
      callCount += 1;
      const version = callCount >= 2 ? '0.2.4' : '0.2.2';
      return new Response(
        JSON.stringify({
          results: [
            {
              app: 'desktop',
              has_update: callCount >= 2,
              latest_version: version,
              html_url: 'https://verdor.dev/update',
            },
          ],
        }),
        { status: 200 },
      );
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.2',
      isPackaged: false,
      updateOrigin: 'https://verdor.dev',
      fetcher,
    });

    svc.startPeriodicChecks();
    // 幂等重入绝不产生重复定时器
    svc.startPeriodicChecks();

    // 15 秒首次启动兜底检查
    await vi.advanceTimersByTimeAsync(INITIAL_PERIODIC_CHECK_DELAY_MS);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(svc.getState().desktop.status).toBe('up-to-date');

    // 推进 1 小时后自动触发下一轮检查并识别新版本 0.2.4
    await vi.advanceTimersByTimeAsync(PERIODIC_UPDATE_CHECK_INTERVAL_MS);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(svc.getState().desktop.status).toBe('available');
    expect(svc.getState().desktop.latestVersion).toBe('0.2.4');

    // 再推进 1 小时继续按周期检查
    await vi.advanceTimersByTimeAsync(PERIODIC_UPDATE_CHECK_INTERVAL_MS);
    expect(fetcher).toHaveBeenCalledTimes(3);

    // dispose 后彻底停止定时检查
    svc.dispose();
    await vi.advanceTimersByTimeAsync(PERIODIC_UPDATE_CHECK_INTERVAL_MS * 2);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('系统休眠唤醒（onPowerResume）满 1 小时立即补检，不足 1 小时不重复打扰', async () => {
    vi.useFakeTimers();
    let clock = Date.UTC(2026, 11, 30, 0, 0, 0);
    vi.setSystemTime(clock);

    const mgr = new MinimalMockConnectionManager(makeTempDir());
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [{ app: 'desktop', has_update: false, latest_version: '0.2.2' }],
        }),
        { status: 200 },
      ),
    );

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.2',
      isPackaged: false,
      updateOrigin: 'https://verdor.dev',
      fetcher,
      now: () => clock,
    });

    svc.startPeriodicChecks();
    clock += INITIAL_PERIODIC_CHECK_DELAY_MS;
    await vi.advanceTimersByTimeAsync(INITIAL_PERIODIC_CHECK_DELAY_MS);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // 仅过 20 分钟唤醒：跳过补检
    clock += 20 * 60 * 1000;
    svc.onPowerResume();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);

    // 模拟笔记本休眠 90 分钟后唤醒（JS 定时器被挂起未触发，但墙钟已超过 1 小时）：立即补检
    clock += 70 * 60 * 1000;
    svc.onPowerResume();
    await vi.advanceTimersByTimeAsync(10);
    expect(fetcher).toHaveBeenCalledTimes(2);

    svc.dispose();
  });

  it('桌面端安装包已下载就绪（downloaded）期间跳过后台定时重检，绝不覆写就绪态', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T00:00:00.000Z'));

    const mgr = new MinimalMockConnectionManager(makeTempDir());
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [{ app: 'desktop', has_update: true, latest_version: '0.2.4' }],
        }),
        { status: 200 },
      ),
    );

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.2',
      isPackaged: false,
      updateOrigin: 'https://verdor.dev',
      fetcher,
    });

    // 手动将快照置为 downloaded 模拟用户已完成下载待重启安装
    const current = svc.getState();
    (svc as unknown as { snapshot: typeof current }).snapshot = {
      ...current,
      desktop: { ...current.desktop, status: 'downloaded', latestVersion: '0.2.4' },
    };

    svc.startPeriodicChecks();
    await vi.advanceTimersByTimeAsync(
      INITIAL_PERIODIC_CHECK_DELAY_MS + PERIODIC_UPDATE_CHECK_INTERVAL_MS * 2,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(svc.getState().desktop.status).toBe('downloaded');

    svc.dispose();
  });
});

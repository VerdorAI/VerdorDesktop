import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CheckDaemonUpdateResponse__Output,
  ConnectionState,
  HandshakeResponse__Output,
  UpdateDaemonResponse__Output,
} from '../../../src/shared/types';
import {
  findVerdorDaemonBinary,
  isManagedDaemonBinaryPath,
  readManagedDaemonManifest,
  resolveManagedDaemonBinary,
} from '../../../src/main/daemon/locator';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { fetchBatchUpdateCheck } from '../../../src/main/updater/batch-check';
import {
  DesktopUpdaterService,
  SILENT_CHECK_COOLDOWN_MS,
  type ElectronAutoUpdaterLike,
} from '../../../src/main/updater';
import type { ConnectionManager } from '../../../src/main/connection-manager';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-locator-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeHandshake(overrides: Partial<HandshakeResponse__Output> = {}): HandshakeResponse__Output {
  return {
    protocolVersion: 1,
    daemonId: 'daemon-01',
    daemonEpoch: 'epoch-1',
    hostname: 'dev-box',
    capabilities: ['daemon_update.v1'],
    ephemeral: false,
    daemonVersion: '0.2.0',
    daemonOs: 'linux',
    daemonArch: 'amd64',
    releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_STANDALONE',
    updatable: true,
    updateBlockedReason: '',
    remoteUpdateAllowed: false,
    activeTurnCount: 0,
    runningTaskCount: 0,
    homeDir: '',
    ...overrides,
  };
}

class MockConnectionManager extends EventEmitter {
  public readonly paths;
  public readonly store: DesktopStore;
  public state: ConnectionState;
  public resolvedBin: string | null = null;
  public activeEphemeralBin: string | null = null;
  public checkDaemonUpdateMock = vi.fn<
    (channel?: string) => Promise<CheckDaemonUpdateResponse__Output>
  >();
  public updateDaemonMock = vi.fn<
    (
      req: { readonly channel?: string; readonly forceWhenBusy?: boolean; readonly restart?: boolean },
      onProgress: (frame: UpdateDaemonResponse__Output) => void,
    ) => Promise<UpdateDaemonResponse__Output | null>
  >();
  public updateDaemonChannelMock = vi.fn<(channel: string) => Promise<string | void>>(async () => {});
  public stopEphemeralMock = vi.fn<() => Promise<void>>(async () => {});
  public connectMock = vi.fn<(cfg: unknown) => Promise<ConnectionState>>();
  public reconnectLastNodeMock = vi.fn<() => Promise<ConnectionState>>();
  public disconnectMock = vi.fn<() => Promise<ConnectionState>>();

  constructor(homeDir: string) {
    super();
    this.paths = resolveVerdorPaths({ homeDir, machineId: 'updater-test-machine' });
    this.store = new DesktopStore(this.paths);
    this.state = {
      status: 'disconnected',
      mode: null,
      transportLabel: '',
      endpointAddress: '',
      clientId: 'client-test',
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
    return this.resolvedBin;
  }
  getResolvedDaemonBinPath() {
    return this.activeEphemeralBin;
  }
  disconnect() {
    return this.disconnectMock();
  }
  checkDaemonUpdate(channel?: string) {
    return this.checkDaemonUpdateMock(channel);
  }
  updateDaemon(
    req: { readonly channel?: string; readonly forceWhenBusy?: boolean; readonly restart?: boolean },
    onProgress: (frame: UpdateDaemonResponse__Output) => void,
  ) {
    return this.updateDaemonMock(req, onProgress);
  }
  updateDaemonChannel(channel: string) {
    return this.updateDaemonChannelMock(channel);
  }
  stopEphemeralSidecarForUpgrade() {
    return this.stopEphemeralMock();
  }
  connect(cfg: unknown) {
    return this.connectMock(cfg);
  }
  reconnectLastNode() {
    return this.reconnectLastNodeMock();
  }
  setStateAndEmit(next: ConnectionState) {
    this.state = next;
    this.emit('stateChanged', next);
  }
}

function createFakeAutoUpdater() {
  const emitter = new EventEmitter();
  const feedCalls: Array<{ provider: 'generic'; url: string }> = [];
  const checkForUpdates = vi.fn(async () => null);
  const downloadUpdate = vi.fn(async () => undefined);
  const quitAndInstall = vi.fn();

  const impl: ElectronAutoUpdaterLike = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: false,
    setFeedURL(opts) {
      feedCalls.push(opts);
    },
    checkForUpdates,
    downloadUpdate,
    quitAndInstall,
    on(event, listener) {
      emitter.on(event, listener);
      return impl;
    },
  };
  return { impl, feedCalls, checkForUpdates, downloadUpdate, quitAndInstall, emitter };
}

afterEach(() => {
  delete process.env.VERDOR_DAEMON_BIN;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Managed daemon locator (~/.verdor/bin) & heterogeneous /check-batch', () => {
  it('prioritizes VERDOR_DAEMON_BIN -> extraCandidates -> ~/.verdor/bin/verdor and rejects symlinks', () => {
    const homeDir = makeTempDir();
    const binDir = path.join(homeDir, '.verdor', 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const binName = process.platform === 'win32' ? 'verdor.exe' : 'verdor';

    const realTarget = path.join(homeDir, 'actual-binary');
    fs.writeFileSync(realTarget, '#!/bin/sh\necho ok\n', { mode: 0o755 });

    const managedPath = path.join(binDir, binName);
    fs.symlinkSync(realTarget, managedPath);
    // 安全红线：~/.verdor/bin 中的符号链接必须被拒绝
    expect(resolveManagedDaemonBinary(homeDir)).toBeNull();
    expect(
      findVerdorDaemonBinary([], { homeDir, isPackaged: true, env: { PATH: '' } }),
    ).toBeNull();

    fs.unlinkSync(managedPath);
    fs.copyFileSync(realTarget, managedPath);
    fs.chmodSync(managedPath, 0o755);
    expect(resolveManagedDaemonBinary(homeDir)).toBe(managedPath);
    expect(
      findVerdorDaemonBinary([], { homeDir, isPackaged: true, env: { PATH: '' } }),
    ).toBe(managedPath);

    // extraCandidates 优先于 ~/.verdor/bin/verdor（但仍拒绝符号链接）
    const extraPath = path.join(homeDir, 'custom-verdor');
    fs.copyFileSync(realTarget, extraPath);
    fs.chmodSync(extraPath, 0o755);
    expect(
      findVerdorDaemonBinary([extraPath], { homeDir, isPackaged: true, env: { PATH: '' } }),
    ).toBe(extraPath);

    // 显式环境变量 VERDOR_DAEMON_BIN 拥有最高优先级
    expect(
      findVerdorDaemonBinary([extraPath], {
        homeDir,
        isPackaged: true,
        env: { VERDOR_DAEMON_BIN: realTarget, PATH: '' },
      }),
    ).toBe(realTarget);
  });

  it('sends per-app @os/arch and #channel in /check-batch and degrades silently on failure', async () => {
    let capturedUrl = '';
    const okOutcome = await fetchBatchUpdateCheck({
      desktopVersion: '0.2.0',
      serviceVersion: '0.1.9',
      isExternalService: true,
      coreProtocolVersion: 1,
      channel: 'beta',
      os: 'darwin',
      arch: 'arm64',
      serviceOs: 'linux',
      serviceArch: 'amd64',
      serviceChannel: 'stable',
      serviceMeta: {
        installKind: 'standalone',
        updatable: true,
        remoteUpdateAllowed: true,
        updateStrategy: 'daemon_rpc',
      },
      updateOrigin: 'https://verdor.dev',
      fetcher: async (input) => {
        capturedUrl = String(input);
        return new Response(
          JSON.stringify({
            results: [
              {
                app: 'desktop',
                os: 'darwin',
                arch: 'arm64',
                channel: 'beta',
                has_update: true,
                latest_version: '0.2.1-rc.3',
                mandatory: false,
                release_notes: 'Desktop RC3',
                html_url: 'https://verdor.dev/update',
              },
              {
                app: 'daemon',
                os: 'linux',
                arch: 'amd64',
                channel: 'stable',
                has_update: true,
                latest_version: '0.2.0',
                mandatory: true,
                release_notes: 'Daemon 0.2.0 notes',
                html_url: 'https://verdor.dev/update',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    const parsed = new URL(capturedUrl);
    expect(parsed.pathname).toBe('/update/api/v1/check-batch');
    expect(parsed.searchParams.get('apps')).toBe(
      'desktop:0.2.0@darwin/arm64#beta,daemon:0.1.9@linux/amd64#stable',
    );
    expect(parsed.searchParams.get('channel')).toBe('beta');

    expect(okOutcome.ok).toBe(true);
    expect(okOutcome.desktop.status).toBe('available');
    expect(okOutcome.desktop.latestVersion).toBe('0.2.1-rc.3');
    expect(okOutcome.service?.hasUpdate).toBe(true);
    expect(okOutcome.service?.os).toBe('linux');
    expect(okOutcome.service?.arch).toBe('amd64');
    expect(okOutcome.service?.channel).toBe('stable');
    expect(okOutcome.service?.releaseNotes).toBe('Daemon 0.2.0 notes');
    expect(okOutcome.service?.updateStrategy).toBe('daemon_rpc');

    const failOutcome = await fetchBatchUpdateCheck({
      desktopVersion: '0.2.0',
      serviceVersion: '0.1.9',
      isExternalService: false,
      fetcher: async () => {
        throw new Error('simulated timeout');
      },
    });
    expect(failOutcome.ok).toBe(false);
    expect(failOutcome.desktop.status).toBe('error');
    expect(failOutcome.service?.status).toBe('error');
  });
});

describe('DesktopUpdaterService channel persistence, no-auto-update & topology upgrades', () => {
  it('derives default beta channel for prerelease desktop versions, persists setUpdateChannel, and configures allowPrerelease', async () => {
    const homeDir = makeTempDir('verdor-upd-ch-');
    const mgr = new MockConnectionManager(homeDir);
    const fakeAuto = createFakeAutoUpdater();
    const seenUrls: string[] = [];

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.1-rc.2',
      isPackaged: true,
      autoUpdaterImpl: fakeAuto.impl,
      updateOrigin: 'https://verdor.dev',
      fetcher: async (input) => {
        seenUrls.push(String(input));
        return new Response(
          JSON.stringify({
            results: [{ app: 'desktop', has_update: false, latest_version: '0.2.1-rc.2' }],
          }),
          { status: 200 },
        );
      },
    });

    expect(svc.getState().channel).toBe('beta');

    // 连上本机常驻服务后切换频道到 stable
    mgr.state = {
      status: 'connected',
      mode: 'persistent',
      transportLabel: '本机后台运行',
      endpointAddress: '/tmp/d.sock',
      clientId: 'c1',
      handshake: makeHandshake({ daemonVersion: '0.2.1-rc.4' }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    const next = await svc.setUpdateChannel('stable');
    expect(next.channel).toBe('stable');
    expect(mgr.store.loadPreferences().updateChannel).toBe('stable');
    expect(mgr.updateDaemonChannelMock).toHaveBeenCalledWith('stable');
    expect(fakeAuto.impl.autoDownload).toBe(false);
    expect(fakeAuto.impl.autoInstallOnAppQuit).toBe(false);
    expect(fakeAuto.impl.allowPrerelease).toBe(false);
    expect(fakeAuto.feedCalls.at(-1)?.url).toBe('https://verdor.dev/update/api/v1/dl/desktop/stable');
    expect(seenUrls.some((u) => u.includes('channel=stable'))).toBe(true);

    // 切回 beta 后 allowPrerelease=true 且 URL 切换至 /beta
    await svc.setUpdateChannel('beta');
    expect(fakeAuto.impl.allowPrerelease).toBe(true);
    expect(fakeAuto.feedCalls.at(-1)?.url).toBe('https://verdor.dev/update/api/v1/dl/desktop/beta');

    // 绝不自动下载更新
    expect(fakeAuto.downloadUpdate).not.toHaveBeenCalled();
    svc.dispose();
  });

  it('throttles silent check on connect (30m cooldown), never auto-updates, and falls back to CheckDaemonUpdate RPC', async () => {
    const homeDir = makeTempDir('verdor-upd-silent-');
    const mgr = new MockConnectionManager(homeDir);
    const fakeAuto = createFakeAutoUpdater();
    let clock = 1_000_000;
    let fetchCount = 0;

    mgr.checkDaemonUpdateMock.mockResolvedValue({
      currentVersion: '0.2.0',
      latestVersion: '0.2.5',
      hasUpdate: true,
      mandatory: false,
      updateUrgency: 'recommended',
      releaseNotes: 'RPC fallback notes',
      htmlUrl: 'https://verdor.dev/update',
      publishedAt: '2026-12-08T00:00:00Z',
      daemonOs: 'linux',
      daemonArch: 'amd64',
      channel: 'stable',
      installKind: 'DAEMON_INSTALL_KIND_STANDALONE',
      updatable: true,
      updateBlockedReason: '',
      remoteUpdateAllowed: false,
      activeTurnCount: 0,
      runningTaskCount: 0,
      minCoreProtocol: 1,
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: true,
      autoUpdaterImpl: fakeAuto.impl,
      now: () => clock,
      fetcher: async () => {
        fetchCount += 1;
        throw new Error('offline intranet');
      },
    });

    // 连接建立触发一次静默检查 -> 直查失败自动回落 RPC
    mgr.setStateAndEmit({
      status: 'connected',
      mode: 'remote',
      transportLabel: 'TLS 直连',
      endpointAddress: '10.0.0.2:7443',
      clientId: 'c1',
      handshake: makeHandshake({ daemonVersion: '0.2.0', remoteUpdateAllowed: false }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: clock,
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(fetchCount).toBe(1);
    expect(mgr.checkDaemonUpdateMock).toHaveBeenCalledTimes(1);
    expect(svc.getState().service?.hasUpdate).toBe(true);
    expect(svc.getState().service?.latestVersion).toBe('0.2.5');
    expect(svc.getState().service?.releaseNotes).toBe('RPC fallback notes');
    expect(svc.getState().service?.updateStrategy).toBe('external_guide');
    expect(fakeAuto.downloadUpdate).not.toHaveBeenCalled();
    expect(mgr.updateDaemonMock).not.toHaveBeenCalled();

    // 30 分钟冷却期内再次静默检查被跳过
    clock += 5 * 60 * 1000;
    await svc.checkAll({ force: false });
    expect(fetchCount).toBe(1);

    // 超过 30 分钟后静默检查放行；或手动 force: true 绕过冷却
    clock += SILENT_CHECK_COOLDOWN_MS;
    await svc.checkAll({ force: false });
    expect(fetchCount).toBe(2);

    // 未授权远端调用 updateLinkedService 绝不越权执行
    const blocked = await svc.updateLinkedService();
    expect(blocked.service?.status).toBe('error');
    expect(mgr.updateDaemonMock).not.toHaveBeenCalled();
    svc.dispose();
  });

  it('upgrades local ephemeral managed binary with busy guard -> stage -> stop -> commit -> reconnect', async () => {
    const homeDir = makeTempDir('verdor-upd-eph-');
    const mgr = new MockConnectionManager(homeDir);
    mgr.resolvedBin = mgr.paths.managedDaemonBinFile;
    const callOrder: string[] = [];

    mgr.checkDaemonUpdateMock.mockResolvedValueOnce({
      currentVersion: '0.2.0',
      latestVersion: '0.2.1',
      hasUpdate: true,
      mandatory: false,
      updateUrgency: 'optional',
      releaseNotes: '',
      htmlUrl: '',
      publishedAt: '',
      daemonOs: 'darwin',
      daemonArch: 'arm64',
      channel: 'stable',
      installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
      updatable: false,
      updateBlockedReason: 'managed_by_desktop_ephemeral',
      remoteUpdateAllowed: false,
      activeTurnCount: 2,
      runningTaskCount: 0,
      minCoreProtocol: 1,
    });
    mgr.checkDaemonUpdateMock.mockResolvedValueOnce({
      currentVersion: '0.2.0',
      latestVersion: '0.2.1',
      hasUpdate: true,
      mandatory: false,
      updateUrgency: 'optional',
      releaseNotes: '',
      htmlUrl: '',
      publishedAt: '',
      daemonOs: 'darwin',
      daemonArch: 'arm64',
      channel: 'stable',
      installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
      updatable: false,
      updateBlockedReason: 'managed_by_desktop_ephemeral',
      remoteUpdateAllowed: false,
      activeTurnCount: 2,
      runningTaskCount: 0,
      minCoreProtocol: 1,
    });

    mgr.stopEphemeralMock.mockImplementation(async () => {
      callOrder.push('stopEphemeral');
    });
    mgr.connectMock.mockImplementation(async () => {
      callOrder.push('reconnectEphemeral');
      const next: ConnectionState = {
        status: 'connected',
        mode: 'ephemeral',
        transportLabel: '本机随应用运行',
        endpointAddress: '/tmp/s2.sock',
        clientId: 'c1',
        handshake: makeHandshake({
          ephemeral: true,
          daemonVersion: '0.2.1',
          installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
        }),
        harnesses: [],
        error: null,
        connectedAtUnixMs: Date.now(),
      };
      mgr.state = next;
      return next;
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      stageManagedDaemonFn: async () => {
        callOrder.push('stage');
        return {
          tmpFile: path.join(mgr.paths.binDir, '.tmp'),
          paths: mgr.paths,
          version: '0.2.1',
          channel: 'stable',
          os: 'darwin',
          arch: 'arm64',
          sha256: 'a'.repeat(64),
          sourceUrl: 'https://verdor.dev/bin',
          size: 100,
        };
      },
      commitStagedDaemonFn: () => {
        callOrder.push('commit');
        return {
          binaryPath: mgr.paths.managedDaemonBinFile,
          manifestPath: mgr.paths.managedDaemonManifestFile,
          version: '0.2.1',
          channel: 'stable',
          os: 'darwin',
          arch: 'arm64',
          sha256: 'a'.repeat(64),
          sourceUrl: 'https://verdor.dev/bin',
          size: 100,
          verifiedEd25519: true,
        };
      },
    });

    mgr.state = {
      status: 'connected',
      mode: 'ephemeral',
      transportLabel: '本机随应用运行',
      endpointAddress: '/tmp/s1.sock',
      clientId: 'c1',
      handshake: makeHandshake({
        ephemeral: true,
        daemonVersion: '0.2.0',
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
        activeTurnCount: 2,
      }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    // 存在活跃对话且未强制时进入 blocked_busy
    const busySnap = await svc.updateLinkedService();
    expect(busySnap.service?.status).toBe('blocked_busy');
    expect(busySnap.service?.activeTurnCount).toBe(2);
    expect(callOrder).toEqual([]);

    // 用户确认后强制执行：先下载验签 -> 停边车 -> 原子替换 -> 重连刷新版本
    const doneSnap = await svc.updateLinkedService({ forceWhenBusy: true });
    expect(callOrder).toEqual(['stage', 'stopEphemeral', 'commit', 'reconnectEphemeral']);
    expect(doneSnap.service?.status).toBe('up-to-date');
    expect(doneSnap.service?.currentVersion).toBe('0.2.1');
    svc.dispose();
  });

  it('upgrades persistent/authorized remote daemon via UpdateDaemon stream and reconnects after RESTARTING', async () => {
    const homeDir = makeTempDir('verdor-upd-rpc-');
    const mgr = new MockConnectionManager(homeDir);

    mgr.updateDaemonMock.mockImplementation(async (_req, onProgress) => {
      onProgress({
        stage: 'DAEMON_UPDATE_STAGE_DOWNLOADING',
        progressPercent: 55,
        currentVersion: '0.2.0',
        targetVersion: '0.2.2',
        message: 'downloading',
        activeTurnCount: 0,
        runningTaskCount: 0,
        restartScheduled: false,
        errorCode: '',
      });
      const finalFrame: UpdateDaemonResponse__Output = {
        stage: 'DAEMON_UPDATE_STAGE_RESTARTING',
        progressPercent: 100,
        currentVersion: '0.2.0',
        targetVersion: '0.2.2',
        message: 'restarting',
        activeTurnCount: 0,
        runningTaskCount: 0,
        restartScheduled: true,
        errorCode: '',
      };
      onProgress(finalFrame);
      return finalFrame;
    });

    mgr.reconnectLastNodeMock.mockImplementation(async () => {
      const next: ConnectionState = {
        status: 'connected',
        mode: 'persistent',
        transportLabel: '本机后台运行',
        endpointAddress: '/tmp/d.sock',
        clientId: 'c1',
        handshake: makeHandshake({ daemonVersion: '0.2.2', daemonEpoch: 'epoch-2' }),
        harnesses: [],
        error: null,
        connectedAtUnixMs: Date.now(),
      };
      mgr.state = next;
      return next;
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      reconnectPollIntervalMs: 10,
      reconnectTimeoutMs: 1000,
    });

    mgr.state = {
      status: 'connected',
      mode: 'persistent',
      transportLabel: '本机后台运行',
      endpointAddress: '/tmp/d.sock',
      clientId: 'c1',
      handshake: makeHandshake({ daemonVersion: '0.2.0', updatable: true }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    const done = await svc.updateLinkedService();
    expect(mgr.updateDaemonMock).toHaveBeenCalledTimes(1);
    expect(mgr.reconnectLastNodeMock).toHaveBeenCalledTimes(1);
    expect(done.service?.currentVersion).toBe('0.2.2');
    expect(done.service?.status).toBe('up-to-date');
    svc.dispose();
  });

  it('re-checks live busy load after staging ephemeral binary, fails closed on query error, and cleans up staged tmp file', async () => {
    const homeDir = makeTempDir('verdor-upd-recheck-');
    const mgr = new MockConnectionManager(homeDir);
    fs.mkdirSync(mgr.paths.binDir, { recursive: true });
    mgr.resolvedBin = mgr.paths.managedDaemonBinFile;
    mgr.activeEphemeralBin = mgr.paths.managedDaemonBinFile;

    mgr.state = {
      status: 'connected',
      mode: 'ephemeral',
      transportLabel: '本机随应用运行',
      endpointAddress: '/tmp/s1.sock',
      clientId: 'c1',
      handshake: makeHandshake({
        ephemeral: true,
        daemonVersion: '0.2.0',
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
      }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    const tmp1 = path.join(mgr.paths.binDir, '.verdor-staged-busy.tmp');
    const tmp2 = path.join(mgr.paths.binDir, '.verdor-staged-err.tmp');
    let stageCall = 0;

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      stageManagedDaemonFn: async () => {
        stageCall += 1;
        const tmpFile = stageCall === 1 ? tmp1 : tmp2;
        fs.writeFileSync(tmpFile, 'staged-binary');
        return {
          tmpFile,
          paths: mgr.paths,
          version: '0.2.1',
          channel: 'stable',
          os: 'darwin',
          arch: 'arm64',
          sha256: 'a'.repeat(64),
          sourceUrl: 'https://verdor.dev/bin',
          size: 13,
        };
      },
    });

    // 场景 A：下载前空闲，但下载验签期间出现活跃任务 -> 清理暂存文件、不停边车、置 blocked_busy
    mgr.checkDaemonUpdateMock
      .mockResolvedValueOnce({
        currentVersion: '0.2.0',
        latestVersion: '0.2.1',
        hasUpdate: true,
        mandatory: false,
        updateUrgency: 'optional',
        releaseNotes: '',
        htmlUrl: '',
        publishedAt: '',
        daemonOs: 'darwin',
        daemonArch: 'arm64',
        channel: 'stable',
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
        updatable: false,
        updateBlockedReason: '',
        remoteUpdateAllowed: false,
        activeTurnCount: 0,
        runningTaskCount: 0,
        minCoreProtocol: 1,
      })
      .mockResolvedValueOnce({
        currentVersion: '0.2.0',
        latestVersion: '0.2.1',
        hasUpdate: true,
        mandatory: false,
        updateUrgency: 'optional',
        releaseNotes: '',
        htmlUrl: '',
        publishedAt: '',
        daemonOs: 'darwin',
        daemonArch: 'arm64',
        channel: 'stable',
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
        updatable: false,
        updateBlockedReason: '',
        remoteUpdateAllowed: false,
        activeTurnCount: 1,
        runningTaskCount: 0,
        minCoreProtocol: 1,
      });

    const snapBusy = await svc.updateLinkedService();
    expect(snapBusy.service?.status).toBe('blocked_busy');
    expect(snapBusy.service?.activeTurnCount).toBe(1);
    expect(fs.existsSync(tmp1)).toBe(false);
    expect(mgr.stopEphemeralMock).not.toHaveBeenCalled();

    // 场景 B：下载后二次实时负载查询失败 -> 绝不回退为 0，清理暂存文件、不停边车、报错
    mgr.checkDaemonUpdateMock
      .mockResolvedValueOnce({
        currentVersion: '0.2.0',
        latestVersion: '0.2.1',
        hasUpdate: true,
        mandatory: false,
        updateUrgency: 'optional',
        releaseNotes: '',
        htmlUrl: '',
        publishedAt: '',
        daemonOs: 'darwin',
        daemonArch: 'arm64',
        channel: 'stable',
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
        updatable: false,
        updateBlockedReason: '',
        remoteUpdateAllowed: false,
        activeTurnCount: 0,
        runningTaskCount: 0,
        minCoreProtocol: 1,
      })
      .mockRejectedValueOnce(new Error('uds unavailable'));

    const snapErr = await svc.updateLinkedService();
    expect(snapErr.service?.status).toBe('error');
    expect(snapErr.service?.error).toContain('uds unavailable');
    expect(fs.existsSync(tmp2)).toBe(false);
    expect(mgr.stopEphemeralMock).not.toHaveBeenCalled();
    svc.dispose();
  });

  it('downgrades custom-path ephemeral sidecar (e.g. VERDOR_DAEMON_BIN) to external_guide and never overwrites ~/.verdor/bin', async () => {
    const homeDir = makeTempDir('verdor-upd-custom-bin-');
    const mgr = new MockConnectionManager(homeDir);
    const customBin = path.join(homeDir, 'custom-bin', 'verdor');
    fs.mkdirSync(path.dirname(customBin), { recursive: true });
    fs.writeFileSync(customBin, '#!/bin/sh\necho custom\n', { mode: 0o755 });
    mgr.resolvedBin = customBin;
    mgr.activeEphemeralBin = customBin;

    const stageMock = vi.fn();
    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      stageManagedDaemonFn: stageMock,
    });

    mgr.setStateAndEmit({
      status: 'connected',
      mode: 'ephemeral',
      transportLabel: '本机随应用运行',
      endpointAddress: '/tmp/s-custom.sock',
      clientId: 'c1',
      handshake: makeHandshake({
        ephemeral: true,
        daemonVersion: '0.2.0',
        // 即便 Daemon 自报 managed_local，实际启动路径不是 ~/.verdor/bin/verdor 也必须降级
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
      }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    });

    expect(svc.getState().service?.updateStrategy).toBe('external_guide');
    const res = await svc.updateLinkedService();
    expect(res.service?.status).toBe('error');
    expect(res.service?.error).toContain('自定义路径');
    expect(stageMock).not.toHaveBeenCalled();
    expect(mgr.stopEphemeralMock).not.toHaveBeenCalled();
    svc.dispose();
  });

  it('marks RPC upgrade as error when reconnect keeps old daemonEpoch or fails to reach targetVersion', async () => {
    const homeDir = makeTempDir('verdor-upd-epoch-');
    const mgr = new MockConnectionManager(homeDir);

    mgr.updateDaemonMock.mockImplementation(async (_req, onProgress) => {
      const frame: UpdateDaemonResponse__Output = {
        stage: 'DAEMON_UPDATE_STAGE_RESTARTING',
        progressPercent: 100,
        currentVersion: '0.2.0',
        targetVersion: '0.2.5',
        message: 'restarting',
        activeTurnCount: 0,
        runningTaskCount: 0,
        restartScheduled: true,
        errorCode: '',
      };
      onProgress(frame);
      return frame;
    });

    // 重连始终返回旧 epoch 与旧版本 0.2.0
    mgr.reconnectLastNodeMock.mockImplementation(async () => ({
      status: 'connected',
      mode: 'persistent',
      transportLabel: '本机后台运行',
      endpointAddress: '/tmp/d.sock',
      clientId: 'c1',
      handshake: makeHandshake({ daemonId: 'daemon-01', daemonEpoch: 'epoch-1', daemonVersion: '0.2.0' }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    }));

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      reconnectPollIntervalMs: 5,
      reconnectTimeoutMs: 30,
    });

    mgr.state = {
      status: 'connected',
      mode: 'persistent',
      transportLabel: '本机后台运行',
      endpointAddress: '/tmp/d.sock',
      clientId: 'c1',
      handshake: makeHandshake({
        daemonId: 'daemon-01',
        daemonEpoch: 'epoch-1',
        daemonVersion: '0.2.0',
        updatable: true,
      }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    const failed = await svc.updateLinkedService();
    expect(failed.service?.status).toBe('error');
    expect(failed.service?.currentVersion).toBe('0.2.0');
    expect(failed.service?.error).toContain('0.2.0');
    expect(failed.service?.error).toContain('重启未生效');
    svc.dispose();
  });

  it('refreshes effective channel after setUpdateChannel and prevents stale electron-updater cache download', async () => {
    const homeDir = makeTempDir('verdor-upd-cache-');
    const mgr = new MockConnectionManager(homeDir);
    const fakeAuto = createFakeAutoUpdater();
    const openedUrls: string[] = [];
    const seenBatchUrls: string[] = [];

    // stable 频道下 electron-updater 返回 0.2.5；切换至 beta 后 electron-updater 失败
    fakeAuto.checkForUpdates
      .mockResolvedValueOnce({ updateInfo: { version: '0.2.5' } } as never)
      .mockRejectedValueOnce(new Error('beta manifest timeout'));

    mgr.updateDaemonChannelMock.mockImplementation(async (ch) => {
      if (mgr.state.handshake) {
        mgr.state = {
          ...mgr.state,
          handshake: { ...mgr.state.handshake, releaseChannel: ch },
        };
      }
      return ch;
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: true,
      autoUpdaterImpl: fakeAuto.impl,
      openExternal: async (url) => {
        openedUrls.push(url);
      },
      updateOrigin: 'https://verdor.dev',
      fetcher: async (input) => {
        const u = String(input);
        seenBatchUrls.push(u);
        const isBeta = u.includes('channel=beta');
        return new Response(
          JSON.stringify({
            results: [
              {
                app: 'desktop',
                channel: isBeta ? 'beta' : 'stable',
                has_update: true,
                latest_version: isBeta ? '0.3.0-rc.1' : '0.2.5',
                html_url: isBeta ? 'https://verdor.dev/update/beta-0.3.0-rc.1' : 'https://verdor.dev/update',
              },
              {
                app: 'daemon',
                channel: isBeta ? 'beta' : 'stable',
                has_update: true,
                latest_version: isBeta ? '0.3.0-rc.1' : '0.2.5',
                html_url: 'https://verdor.dev/update',
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    mgr.state = {
      status: 'connected',
      mode: 'persistent',
      transportLabel: '本机后台运行',
      endpointAddress: '/tmp/d.sock',
      clientId: 'c1',
      handshake: makeHandshake({ daemonVersion: '0.2.0', releaseChannel: 'stable' }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    await svc.checkAll({ force: true });
    expect(svc.getState().desktop.latestVersion).toBe('0.2.5');

    // 切换频道到 beta：1) 同步后的重检必须携带 #beta（非旧握手 #stable）
    const betaSnap = await svc.setUpdateChannel('beta');
    expect(seenBatchUrls.at(-1)).toContain('daemon%3A0.2.0%40linux%2Famd64%23beta');
    expect(betaSnap.desktop.latestVersion).toBe('0.3.0-rc.1');

    // 2) 因 beta 频道 electron-updater 清单失败，点击下载绝不调旧缓存 downloadUpdate()，改开官方发布页
    await svc.downloadDesktopUpdate();
    expect(fakeAuto.downloadUpdate).not.toHaveBeenCalled();
    expect(openedUrls).toEqual(['https://verdor.dev/update/beta-0.3.0-rc.1']);

    // 3) 旧频道延迟到达的 update-downloaded 事件必须被丢弃
    fakeAuto.emitter.emit('update-downloaded', { version: '0.2.5' });
    expect(svc.getState().desktop.status).toBe('available');
    expect(svc.getState().desktop.latestVersion).toBe('0.3.0-rc.1');
    svc.dispose();
  });

  it('does not drop node B check or overwrite it with stale node A check when rapidly switching nodes', async () => {
    const homeDir = makeTempDir('verdor-upd-race-');
    const mgr = new MockConnectionManager(homeDir);

    let resolveNodeA!: (resp: Response) => void;
    const nodeAPromise = new Promise<Response>((resolve) => {
      resolveNodeA = resolve;
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      updateOrigin: 'https://verdor.dev',
      fetcher: async (input) => {
        const u = String(input);
        if (u.includes('daemon%3A0.1.0')) {
          return nodeAPromise;
        }
        return new Response(
          JSON.stringify({
            results: [
              { app: 'desktop', has_update: false, latest_version: '0.2.0' },
              { app: 'daemon', has_update: true, latest_version: '0.9.0' },
            ],
          }),
          { status: 200 },
        );
      },
    });

    // 连接节点 A，发起在途慢检查
    mgr.setStateAndEmit({
      status: 'connected',
      mode: 'remote',
      transportLabel: 'TLS 直连',
      endpointAddress: 'node-a:7443',
      clientId: 'c1',
      handshake: makeHandshake({ daemonId: 'node-A', daemonEpoch: 'ep-A', daemonVersion: '0.1.0' }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    });
    expect(svc.getState().checking).toBe(true);

    // 快速切换到节点 B（绝不因 A 仍在 checking 而丢弃 B 的检查）
    mgr.setStateAndEmit({
      status: 'connected',
      mode: 'remote',
      transportLabel: 'TLS 直连',
      endpointAddress: 'node-b:7443',
      clientId: 'c1',
      handshake: makeHandshake({ daemonId: 'node-B', daemonEpoch: 'ep-B', daemonVersion: '0.2.0' }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.getState().checking).toBe(false);
    expect(svc.getState().service?.currentVersion).toBe('0.2.0');
    expect(svc.getState().service?.latestVersion).toBe('0.9.0');

    // 节点 A 的陈旧慢检查终于返回，必须直接丢弃不得覆盖节点 B
    resolveNodeA(
      new Response(
        JSON.stringify({
          results: [
            { app: 'desktop', has_update: false, latest_version: '0.2.0' },
            { app: 'daemon', has_update: true, latest_version: '0.1.9' },
          ],
        }),
        { status: 200 },
      ),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.getState().service?.currentVersion).toBe('0.2.0');
    expect(svc.getState().service?.latestVersion).toBe('0.9.0');
    svc.dispose();
  });

  it('recovers or reflects disconnected state when ephemeral commit fails after stopping sidecar', async () => {
    const homeDir = makeTempDir('verdor-upd-recover-');
    const mgr = new MockConnectionManager(homeDir);
    mgr.resolvedBin = mgr.paths.managedDaemonBinFile;
    mgr.activeEphemeralBin = mgr.paths.managedDaemonBinFile;

    mgr.stopEphemeralMock.mockImplementation(async () => {
      mgr.setStateAndEmit({
        status: 'disconnected',
        mode: null,
        transportLabel: '',
        endpointAddress: '',
        clientId: 'c1',
        handshake: null,
        harnesses: [],
        error: null,
        connectedAtUnixMs: null,
      });
    });

    mgr.reconnectLastNodeMock.mockImplementation(async () => {
      const recovered: ConnectionState = {
        status: 'connected',
        mode: 'ephemeral',
        transportLabel: '本机随应用运行',
        endpointAddress: '/tmp/s-recovered.sock',
        clientId: 'c1',
        handshake: makeHandshake({
          ephemeral: true,
          daemonVersion: '0.2.0',
          installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
        }),
        harnesses: [],
        error: null,
        connectedAtUnixMs: Date.now(),
      };
      mgr.state = recovered;
      return recovered;
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
      stageManagedDaemonFn: async () => ({
        tmpFile: path.join(mgr.paths.binDir, '.tmp-commit-fail'),
        paths: mgr.paths,
        version: '0.2.1',
        channel: 'stable',
        os: 'darwin',
        arch: 'arm64',
        sha256: 'a'.repeat(64),
        sourceUrl: 'https://verdor.dev/bin',
        size: 100,
      }),
      commitStagedDaemonFn: () => {
        throw new Error('disk full while writing manifest');
      },
    });

    mgr.state = {
      status: 'connected',
      mode: 'ephemeral',
      transportLabel: '本机随应用运行',
      endpointAddress: '/tmp/s1.sock',
      clientId: 'c1',
      handshake: makeHandshake({
        ephemeral: true,
        daemonVersion: '0.2.0',
        installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
      }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };

    const res = await svc.updateLinkedService({ forceWhenBusy: true });
    expect(mgr.stopEphemeralMock).toHaveBeenCalledTimes(1);
    expect(mgr.reconnectLastNodeMock).toHaveBeenCalledTimes(1);
    expect(res.service?.status).toBe('error');
    expect(res.service?.error).toContain('disk full');
    expect(res.service?.error).toContain('自动恢复');
    svc.dispose();
  });

  it('converges observer DaemonUpdateNotice terminal states and ignores stale daemonEpoch notices', () => {
    const homeDir = makeTempDir('verdor-upd-notice-');
    const mgr = new MockConnectionManager(homeDir);
    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.0',
      isPackaged: false,
    });

    mgr.setStateAndEmit({
      status: 'connected',
      mode: 'persistent',
      transportLabel: '本机后台运行',
      endpointAddress: '/tmp/d.sock',
      clientId: 'c1',
      handshake: makeHandshake({ daemonEpoch: 'ep-current', daemonVersion: '0.2.0' }),
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    });

    mgr.emit('notice', {
      daemonUpdate: {
        daemonEpoch: 'ep-current',
        stage: 'DAEMON_UPDATE_STAGE_DOWNLOADING',
        targetVersion: '0.2.5',
        triggeredByClientId: 'other-client',
        message: 'downloading',
      },
    });
    expect(svc.getState().service?.status).toBe('downloading');

    // 旧 epoch 的迟到公告不得污染当前节点
    mgr.emit('notice', {
      daemonUpdate: {
        daemonEpoch: 'ep-old',
        stage: 'DAEMON_UPDATE_STAGE_FAILED',
        targetVersion: '0.2.5',
        triggeredByClientId: 'other-client',
        message: 'stale error',
      },
    });
    expect(svc.getState().service?.status).toBe('downloading');

    // 收到 STAGING / BLOCKED_BUSY / FAILED / UP_TO_DATE 终态均正确收敛
    mgr.emit('notice', {
      daemonUpdate: {
        daemonEpoch: 'ep-current',
        stage: 'DAEMON_UPDATE_STAGE_STAGING',
        targetVersion: '0.2.5',
        triggeredByClientId: 'other-client',
        message: 'staging',
      },
    });
    expect(svc.getState().service?.status).toBe('staging');

    mgr.emit('notice', {
      daemonUpdate: {
        daemonEpoch: 'ep-current',
        stage: 'DAEMON_UPDATE_STAGE_BLOCKED_BUSY',
        targetVersion: '0.2.5',
        triggeredByClientId: 'other-client',
        message: 'busy',
      },
    });
    expect(svc.getState().service?.status).toBe('blocked_busy');

    mgr.emit('notice', {
      daemonUpdate: {
        daemonEpoch: 'ep-current',
        stage: 'DAEMON_UPDATE_STAGE_FAILED',
        targetVersion: '0.2.5',
        triggeredByClientId: 'other-client',
        message: 'checksum mismatch',
      },
    });
    expect(svc.getState().service?.status).toBe('error');
    expect(svc.getState().service?.error).toBe('checksum mismatch');

    mgr.emit('notice', {
      daemonUpdate: {
        daemonEpoch: 'ep-current',
        stage: 'DAEMON_UPDATE_STAGE_UP_TO_DATE',
        targetVersion: '0.2.5',
        triggeredByClientId: 'other-client',
        message: '',
      },
    });
    expect(svc.getState().service?.status).toBe('up-to-date');
    expect(svc.getState().service?.hasUpdate).toBe(false);
    svc.dispose();
  });

  it('reads managed daemon manifest safely and forces reinstall override when bootstrapLocalDaemon({ force: true }) is called', async () => {
    const homeDir = makeTempDir('verdor-force-rebootstrap-');
    const mgr = new MockConnectionManager(homeDir);
    const paths = mgr.getPaths();
    fs.mkdirSync(paths.binDir, { recursive: true });
    fs.writeFileSync(paths.managedDaemonBinFile, '#!/bin/sh\necho old\n', { mode: 0o755 });
    fs.writeFileSync(
      paths.managedDaemonManifestFile,
      JSON.stringify({
        version: '0.2.2-rc.1',
        channel: 'beta',
        os: 'windows',
        arch: 'amd64',
        sha256: 'a'.repeat(64),
        installedAt: '2026-12-11T00:00:00.000Z',
      }),
    );

    // 1. manifest 读取校验与托管路径比对
    const manifest = readManagedDaemonManifest(paths.managedDaemonManifestFile);
    expect(manifest?.version).toBe('0.2.2-rc.1');
    expect(manifest?.channel).toBe('beta');
    expect(isManagedDaemonBinaryPath(paths.managedDaemonBinFile, paths.managedDaemonBinFile)).toBe(
      true,
    );

    // 符号链接 manifest 必须被拒绝
    if (process.platform !== 'win32') {
      const linkManifest = path.join(paths.binDir, 'link-manifest.json');
      fs.symlinkSync(paths.managedDaemonManifestFile, linkManifest);
      expect(readManagedDaemonManifest(linkManifest)).toBeNull();
    }

    // 模拟此前用户手选过其他路径，且当前正处于 ephemeral 态
    const customBin = path.join(homeDir, 'custom-old-verdor');
    fs.writeFileSync(customBin, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    mgr.store.updatePreferences({ customDaemonBinPath: customBin });
    mgr.resolvedBin = paths.managedDaemonBinFile;
    mgr.state = {
      ...mgr.state,
      status: 'connected',
      mode: 'ephemeral',
    };
    const disconnectSpy = vi.spyOn(mgr, 'disconnect');
    const bootstrapSpy = vi.fn(async () => ({
      binaryPath: paths.managedDaemonBinFile,
      manifestPath: paths.managedDaemonManifestFile,
      version: '0.2.2-rc.2',
      channel: 'beta' as const,
      os: 'windows' as const,
      arch: 'amd64' as const,
      sha256: 'b'.repeat(64),
      sourceUrl: 'https://verdor.dev/download/verdor.exe',
      size: 1024,
      verifiedEd25519: true as const,
    }));

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.2-rc.1',
      isPackaged: false,
      bootstrapLocalDaemonFn: bootstrapSpy,
    });

    // 2. 默认无 force 时保持短路返回 ready 且带出 manifest 版本
    const skipped = await svc.bootstrapLocalDaemon();
    expect(skipped.status).toBe('ready');
    expect(skipped.targetVersion).toBe('0.2.2-rc.1');
    expect(bootstrapSpy).not.toHaveBeenCalled();

    // 3. force: true 时必须断开旧 ephemeral、强制重下覆盖并清除旧 customDaemonBinPath
    const reinstalled = await svc.bootstrapLocalDaemon({ force: true });
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);
    expect(reinstalled.status).toBe('ready');
    expect(reinstalled.targetVersion).toBe('0.2.2-rc.2');
    expect(reinstalled.binaryPath).toBe(paths.managedDaemonBinFile);
    expect(mgr.store.loadPreferences().customDaemonBinPath).toBeUndefined();
    svc.dispose();
  });
});

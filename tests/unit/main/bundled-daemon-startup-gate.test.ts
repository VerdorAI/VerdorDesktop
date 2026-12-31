import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import { evaluateBundledDaemonPreDial } from '../../../src/main/daemon/bundled-sync';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { DesktopUpdaterService } from '../../../src/main/updater';
import type { BundledDaemonInfo } from '../../../src/shared/contracts/apis/updater';
import type { ConnectionState, HandshakeResponse__Output } from '../../../src/shared/types';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createBundledResources(
  rootDir: string,
  opts: {
    version: string;
    minRequiredDaemonVersion?: string;
    minCoreProtocol?: number;
    mandatorySync?: boolean;
  },
): { resourcesPath: string; payload: Buffer } {
  const resourcesPath = path.join(rootDir, 'resources');
  const binDir = path.join(resourcesPath, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const payload = Buffer.from(`#!/bin/sh\necho "verdor ${opts.version}"\n`);
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  fs.writeFileSync(path.join(binDir, 'verdor.gz'), zlib.gzipSync(payload));
  fs.writeFileSync(
    path.join(binDir, 'bundled-daemon.json'),
    JSON.stringify({
      version: opts.version,
      os: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux',
      arch: process.arch === 'arm64' ? 'arm64' : 'amd64',
      sha256,
      minRequiredDaemonVersion: opts.minRequiredDaemonVersion ?? opts.version,
      minCoreProtocol: opts.minCoreProtocol ?? 1,
      mandatorySync: Boolean(opts.mandatorySync),
      builtAt: '2026-12-18T00:00:00.000Z',
    }),
  );
  return { resourcesPath, payload };
}

function writeManagedBinary(
  paths: ReturnType<typeof resolveVerdorPaths>,
  version: string,
): void {
  fs.mkdirSync(paths.binDir, { recursive: true });
  const content = Buffer.from(`#!/bin/sh\necho "verdor ${version}"\n`);
  fs.writeFileSync(paths.managedDaemonBinFile, content, { mode: 0o755 });
  const stat = fs.lstatSync(paths.managedDaemonBinFile);
  fs.writeFileSync(
    paths.managedDaemonManifestFile,
    JSON.stringify({
      version,
      channel: 'stable',
      os: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux',
      arch: process.arch === 'arm64' ? 'arm64' : 'amd64',
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
      sourceUrl: 'https://verdor.dev/update',
      installedAt: '2026-12-18T00:00:00.000Z',
      verifiedEd25519: true,
      source: 'online',
      binarySize: stat.size,
      binaryMtimeMs: Math.trunc(stat.mtimeMs),
    }),
    { mode: 0o600 },
  );
}

function makeHandshake(overrides: Partial<HandshakeResponse__Output>): HandshakeResponse__Output {
  return {
    protocolVersion: 1,
    daemonId: 'daemon-local-1',
    daemonEpoch: 'epoch-1',
    hostname: 'macbook',
    capabilities: [],
    ephemeral: false,
    daemonVersion: '0.2.2',
    daemonOs: 'darwin',
    daemonArch: 'arm64',
    releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
    updatable: true,
    updateBlockedReason: '',
    remoteUpdateAllowed: false,
    activeTurnCount: 0,
    runningTaskCount: 0,
    homeDir: '',
    ...overrides,
  };
}

class StubConnManager extends EventEmitter {
  readonly paths;
  readonly store;
  state: ConnectionState;

  constructor(rootDir: string) {
    super();
    this.paths = resolveVerdorPaths({ verdorRootDir: path.join(rootDir, 'verdor-root') });
    this.store = new DesktopStore(this.paths);
    this.state = {
      status: 'connecting',
      mode: 'ephemeral',
      isLocalTransport: false,
      transportLabel: '',
      endpointAddress: '',
      clientId: 'client-1',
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
    return this.paths.managedDaemonBinFile;
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Bundled daemon startup sync gate (beforeLocalDial & afterLocalHandshake)', () => {
  it('evaluateBundledDaemonPreDial handles hard sync, optional skip, newer preserve, and custom binary guard', () => {
    const tmp = makeTempDir('verdor-predial-');
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(tmp, 'verdor-root') });
    const { resourcesPath } = createBundledResources(tmp, {
      version: '0.2.4',
      minRequiredDaemonVersion: '0.2.3',
      mandatorySync: false,
    });

    // S1: 托管二进制缺失时需预同步
    const initial = evaluateBundledDaemonPreDial({
      isPackaged: true,
      paths,
      resourcesPath,
      resolvedBinaryPath: null,
    });
    expect(initial.shouldSync).toBe(true);
    expect(initial.reason).toBe('initial');

    // S4: 低于 minRequiredDaemonVersion 时需预同步
    writeManagedBinary(paths, '0.2.2');
    const hardSync = evaluateBundledDaemonPreDial({
      isPackaged: true,
      paths,
      resourcesPath,
      resolvedBinaryPath: paths.managedDaemonBinFile,
    });
    expect(hardSync.shouldSync).toBe(true);
    expect(hardSync.reason).toBe('hard_sync');
    expect(hardSync.installedVersion).toBe('0.2.2');

    // 自定义外部路径严禁越权覆写
    const customGuard = evaluateBundledDaemonPreDial({
      isPackaged: true,
      paths,
      resourcesPath,
      resolvedBinaryPath: path.join(tmp, 'custom-verdor'),
    });
    expect(customGuard.shouldSync).toBe(false);

    // S5: 满足 minRequired 且非 mandatorySync 时不强制同步
    writeManagedBinary(paths, '0.2.3');
    const optional = evaluateBundledDaemonPreDial({
      isPackaged: true,
      paths,
      resourcesPath,
      resolvedBinaryPath: paths.managedDaemonBinFile,
    });
    expect(optional.shouldSync).toBe(false);

    // S3: 已装更高版本绝不降级
    writeManagedBinary(paths, '0.3.0');
    const newer = evaluateBundledDaemonPreDial({
      isPackaged: true,
      paths,
      resourcesPath,
      resolvedBinaryPath: paths.managedDaemonBinFile,
    });
    expect(newer.shouldSync).toBe(false);
  });

  it('beforeLocalDial extracts bundled binary before spawning local process and marks forced_synced after handshake', async () => {
    const tmp = makeTempDir('verdor-gate-predial-');
    const mgr = new StubConnManager(tmp);
    writeManagedBinary(mgr.paths, '0.2.2');
    const { resourcesPath, payload } = createBundledResources(tmp, {
      version: '0.2.4',
      minRequiredDaemonVersion: '0.2.4',
    });

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      isPackaged: true,
      resourcesPath,
      reconnectPollIntervalMs: 5,
    });
    const observed: Array<Pick<BundledDaemonInfo, 'syncStatus' | 'syncStage'>> = [];
    svc.on('stateChanged', (snap) => {
      if (snap.desktop.bundledDaemon) {
        observed.push({
          syncStatus: snap.desktop.bundledDaemon.syncStatus,
          syncStage: snap.desktop.bundledDaemon.syncStage,
        });
      }
    });

    const gate = svc.createConnectionSyncGate();
    await gate.beforeLocalDial!({
      mode: 'ephemeral',
      willSpawnLocalBinary: true,
      resolvedBinaryPath: mgr.paths.managedDaemonBinFile,
    });

    expect(fs.readFileSync(mgr.paths.managedDaemonBinFile)).toEqual(payload);
    expect(observed).toEqual([
      { syncStatus: 'syncing', syncStage: 'extracting' },
      { syncStatus: 'syncing', syncStage: 'reconnecting' },
    ]);

    await gate.afterLocalHandshake!({
      mode: 'ephemeral',
      handshake: makeHandshake({ ephemeral: true, daemonVersion: '0.2.4' }),
      isManagedLocalEphemeral: true,
      releaseStagedForSync: vi.fn(async () => undefined),
      redialAfterSync: vi.fn(async () => makeHandshake({ ephemeral: true, daemonVersion: '0.2.4' })),
      isCancelled: () => false,
    });

    expect(svc.getState().desktop.bundledDaemon?.syncStatus).toBe('forced_synced');
    svc.dispose();
  });

  it('afterLocalHandshake updates running persistent managed daemon before connected broadcast with stage transitions', async () => {
    const tmp = makeTempDir('verdor-gate-persistent-');
    const mgr = new StubConnManager(tmp);
    writeManagedBinary(mgr.paths, '0.2.2');
    const { resourcesPath, payload } = createBundledResources(tmp, {
      version: '0.2.4',
      minRequiredDaemonVersion: '0.2.4',
    });

    const restartMock = vi.fn(async () => undefined);
    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      isPackaged: true,
      resourcesPath,
      restartPersistentDaemonFn: restartMock,
      reconnectPollIntervalMs: 5,
      reconnectTimeoutMs: 500,
    });

    const stages: string[] = [];
    svc.on('stateChanged', (snap) => {
      const b = snap.desktop.bundledDaemon;
      if (b) {
        stages.push(b.syncStage ? `${b.syncStatus}:${b.syncStage}` : b.syncStatus);
      }
    });

    const releaseMock = vi.fn(async () => undefined);
    let redialCount = 0;
    const redialMock = vi.fn(async () => {
      redialCount += 1;
      if (redialCount === 1) {
        throw new Error('daemon restarting');
      }
      return makeHandshake({
        daemonId: 'daemon-local-1',
        daemonEpoch: 'epoch-2',
        daemonVersion: '0.2.4',
      });
    });

    const gate = svc.createConnectionSyncGate();
    const result = await gate.afterLocalHandshake!({
      mode: 'persistent',
      handshake: makeHandshake({
        daemonId: 'daemon-local-1',
        daemonEpoch: 'epoch-1',
        daemonVersion: '0.2.2',
      }),
      isManagedLocalEphemeral: false,
      releaseStagedForSync: releaseMock,
      redialAfterSync: redialMock,
      isCancelled: () => false,
    });

    expect(fs.readFileSync(mgr.paths.managedDaemonBinFile)).toEqual(payload);
    expect(releaseMock).toHaveBeenCalledTimes(1);
    expect(restartMock).toHaveBeenCalledWith(mgr.paths.managedDaemonBinFile);
    expect(result.updatedHandshake?.daemonVersion).toBe('0.2.4');
    expect(result.updatedHandshake?.daemonEpoch).toBe('epoch-2');
    expect(stages).toEqual([
      'syncing:extracting',
      'syncing:restarting',
      'syncing:reconnecting',
      'forced_synced',
    ]);
    svc.dispose();
  });

  it('afterLocalHandshake blocks with blocked_busy when running persistent daemon has active turns', async () => {
    const tmp = makeTempDir('verdor-gate-busy-');
    const mgr = new StubConnManager(tmp);
    writeManagedBinary(mgr.paths, '0.2.2');
    const { resourcesPath } = createBundledResources(tmp, {
      version: '0.2.4',
      minRequiredDaemonVersion: '0.2.4',
    });

    const restartMock = vi.fn(async () => undefined);
    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      isPackaged: true,
      resourcesPath,
      restartPersistentDaemonFn: restartMock,
    });

    const gate = svc.createConnectionSyncGate();
    const res = await gate.afterLocalHandshake!({
      mode: 'persistent',
      handshake: makeHandshake({
        daemonVersion: '0.2.2',
        activeTurnCount: 2,
        runningTaskCount: 1,
      }),
      isManagedLocalEphemeral: false,
      releaseStagedForSync: vi.fn(async () => undefined),
      redialAfterSync: vi.fn(async () => makeHandshake({ daemonVersion: '0.2.4' })),
      isCancelled: () => false,
    });

    expect(res.blockedBusy).toBe(true);
    expect(restartMock).not.toHaveBeenCalled();
    expect(svc.getState().desktop.bundledDaemon?.syncStatus).toBe('blocked_busy');
    expect(svc.getState().desktop.bundledDaemon?.activeTurnCount).toBe(2);
    expect(svc.getState().desktop.bundledDaemon?.runningTaskCount).toBe(1);
    svc.dispose();
  });
});

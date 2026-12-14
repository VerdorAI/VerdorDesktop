import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanupStaleUpdateResidue,
  evaluateBundledDaemonPostHandshake,
  syncBundledDaemonPreStart,
} from '../../../src/main/daemon/bundled-sync';
import { readManagedDaemonManifest } from '../../../src/main/daemon/locator';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';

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
    payload?: Buffer;
    corruptSha256?: boolean;
    osName?: 'darwin' | 'linux' | 'windows';
    archName?: 'arm64' | 'amd64';
  },
): { resourcesPath: string; payload: Buffer; sha256: string } {
  const resourcesPath = path.join(rootDir, 'resources');
  const binDir = path.join(resourcesPath, 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  const payload = opts.payload ?? Buffer.from(`#!/bin/sh\necho "verdor ${opts.version}"\n`);
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  fs.writeFileSync(path.join(binDir, 'verdor.gz'), zlib.gzipSync(payload));
  fs.writeFileSync(
    path.join(binDir, 'bundled-daemon.json'),
    JSON.stringify(
      {
        version: opts.version,
        os: opts.osName ?? (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux'),
        arch: opts.archName ?? (process.arch === 'arm64' ? 'arm64' : 'amd64'),
        sha256: opts.corruptSha256 ? '0'.repeat(64) : sha256,
        minRequiredDaemonVersion: opts.minRequiredDaemonVersion ?? '0.2.0',
        minCoreProtocol: opts.minCoreProtocol ?? 1,
        mandatorySync: Boolean(opts.mandatorySync),
        builtAt: '2026-12-14T12:00:00.000Z',
      },
      null,
      2,
    ),
  );
  return { resourcesPath, payload, sha256 };
}

function writeInstalledManagedDaemon(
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
      installedAt: '2026-12-14T00:00:00.000Z',
      verifiedEd25519: true,
      source: 'online',
      binarySize: stat.size,
      binaryMtimeMs: Math.trunc(stat.mtimeMs),
    }),
    { mode: 0o600 },
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Bundled baseline VerdorDaemon two-phase sync (S1–S5)', () => {
  it('skips completely in non-packaged mode without touching verdor root', async () => {
    const tmp = makeTempDir('verdor-bundled-dev-');
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(tmp, 'verdor-root') });
    const { resourcesPath } = createBundledResources(tmp, { version: '0.2.5' });

    const pre = await syncBundledDaemonPreStart({
      isPackaged: false,
      paths,
      resourcesPath,
    });
    expect(pre.bundled).toBeNull();
    expect(pre.extracted).toBe(false);
    expect(fs.existsSync(paths.managedDaemonBinFile)).toBe(false);

    const post = evaluateBundledDaemonPostHandshake({
      isPackaged: false,
      paths,
      resourcesPath,
      connectionMode: 'ephemeral',
      handshakeDaemonVersion: '0.1.0',
      handshakeProtocolVersion: 1,
      isManagedLocalEphemeral: true,
    });
    expect(post.bundled).toBeNull();
    expect(post.action).toBe('none');
  });

  it('S1: extracts verdor.gz on missing/empty managed binary, writes desktop_bundled manifest, and cleans stale residue', async () => {
    const tmp = makeTempDir('verdor-bundled-s1-');
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(tmp, 'verdor-root') });
    const { resourcesPath, payload, sha256 } = createBundledResources(tmp, { version: '0.2.3' });

    // 预埋陈旧更新暂存与 Windows .old-* 残留
    const staleStage = path.join(paths.desktopDir, 'updates', 'stage-0.2.1-deadbeef');
    fs.mkdirSync(staleStage, { recursive: true });
    fs.writeFileSync(path.join(staleStage, 'partial.zip'), 'stale');
    fs.mkdirSync(paths.binDir, { recursive: true });
    const oldBackup = path.join(paths.binDir, 'verdor.exe.old-9999-abcd');
    fs.writeFileSync(oldBackup, 'old-exe');

    const res = await syncBundledDaemonPreStart({
      isPackaged: true,
      paths,
      resourcesPath,
    });

    expect(res.extracted).toBe(true);
    expect(res.bundled?.syncStatus).toBe('installed_initial');
    expect(res.bundled?.version).toBe('0.2.3');
    expect(fs.readFileSync(paths.managedDaemonBinFile)).toEqual(payload);
    expect(fs.existsSync(staleStage)).toBe(false);
    expect(fs.existsSync(oldBackup)).toBe(false);

    const manifest = readManagedDaemonManifest(paths.managedDaemonManifestFile);
    expect(manifest?.version).toBe('0.2.3');
    expect(manifest?.sha256).toBe(sha256);
    expect(manifest?.source).toBe('desktop_bundled');
    expect(typeof manifest?.binarySize).toBe('number');
  });

  it('rejects corrupted verdor.gz sha256 without leaving partial target binary', async () => {
    const tmp = makeTempDir('verdor-bundled-corrupt-');
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(tmp, 'verdor-root') });
    const { resourcesPath } = createBundledResources(tmp, {
      version: '0.2.3',
      corruptSha256: true,
    });

    const res = await syncBundledDaemonPreStart({
      isPackaged: true,
      paths,
      resourcesPath,
    });
    expect(res.extracted).toBe(false);
    expect(res.bundled?.syncStatus).toBe('error');
    expect(fs.existsSync(paths.managedDaemonBinFile)).toBe(false);
  });

  it.each([
    {
      name: 'S2: same version skips cleanly (No-op)',
      installed: '0.2.4',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 1,
      mandatorySync: true,
      mode: 'ephemeral' as const,
      protocolVersion: 1,
      installKind: 'managed_local' as const,
      updatable: true,
      isManagedEphemeral: true,
      expectedStatus: 'skipped_same_version',
      expectedAction: 'none',
    },
    {
      name: 'S3: newer local version is preserved and never downgraded',
      installed: '0.3.0',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 1,
      mandatorySync: true,
      mode: 'ephemeral' as const,
      protocolVersion: 2,
      installKind: 'managed_local' as const,
      updatable: true,
      isManagedEphemeral: true,
      expectedStatus: 'kept_newer_installed',
      expectedAction: 'none',
    },
    {
      name: 'S3 edge: newer version with incompatible lower protocol reports error without downgrading',
      installed: '0.3.0',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 2,
      mandatorySync: false,
      mode: 'ephemeral' as const,
      protocolVersion: 1,
      installKind: 'managed_local' as const,
      updatable: true,
      isManagedEphemeral: true,
      expectedStatus: 'error',
      expectedAction: 'external_incompatible',
    },
    {
      name: 'S4 (ephemeral): mandatorySync triggers force_sync_ephemeral',
      installed: '0.2.1',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 1,
      mandatorySync: true,
      mode: 'ephemeral' as const,
      protocolVersion: 1,
      installKind: 'managed_local' as const,
      updatable: true,
      isManagedEphemeral: true,
      expectedStatus: 'forced_synced',
      expectedAction: 'force_sync_ephemeral',
    },
    {
      name: 'S4 (persistent managed_local + updatable): below minRequired triggers force_sync_persistent',
      installed: '0.1.9',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 1,
      mandatorySync: false,
      mode: 'persistent' as const,
      protocolVersion: 1,
      installKind: 'managed_local' as const,
      updatable: true,
      isManagedEphemeral: false,
      expectedStatus: 'forced_synced',
      expectedAction: 'force_sync_persistent',
    },
    {
      name: 'S4 guard: external persistent (package_managed) never gets overwritten or restarted',
      installed: '0.1.9',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 1,
      mandatorySync: true,
      mode: 'persistent' as const,
      protocolVersion: 1,
      installKind: 'package_managed' as const,
      updatable: false,
      isManagedEphemeral: false,
      expectedStatus: 'error',
      expectedAction: 'external_incompatible',
    },
    {
      name: 'S5: non-mandatory older local binary exposes optional_available without forcing overwrite',
      installed: '0.2.1',
      bundled: '0.2.4',
      minRequired: '0.2.0',
      minProtocol: 1,
      mandatorySync: false,
      mode: 'ephemeral' as const,
      protocolVersion: 1,
      installKind: 'managed_local' as const,
      updatable: true,
      isManagedEphemeral: true,
      expectedStatus: 'optional_available',
      expectedAction: 'optional',
    },
  ])('$name', (tc) => {
    const tmp = makeTempDir('verdor-bundled-matrix-');
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(tmp, 'verdor-root') });
    writeInstalledManagedDaemon(paths, tc.installed);
    const { resourcesPath } = createBundledResources(tmp, {
      version: tc.bundled,
      minRequiredDaemonVersion: tc.minRequired,
      minCoreProtocol: tc.minProtocol,
      mandatorySync: tc.mandatorySync,
    });

    const decision = evaluateBundledDaemonPostHandshake({
      isPackaged: true,
      paths,
      resourcesPath,
      connectionMode: tc.mode,
      handshakeDaemonVersion: tc.installed,
      handshakeProtocolVersion: tc.protocolVersion,
      handshakeInstallKind: tc.installKind,
      handshakeUpdatable: tc.updatable,
      isManagedLocalEphemeral: tc.isManagedEphemeral,
    });

    expect(decision.bundled?.syncStatus).toBe(tc.expectedStatus);
    expect(decision.action).toBe(tc.expectedAction);
  });

  it('cleans up macOS .verdor-bak-* and .verdor-stage-* sibling residues safely', () => {
    const tmp = makeTempDir('verdor-cleanup-mac-');
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(tmp, 'verdor-root') });
    const appDir = path.join(tmp, 'Apps');
    const appPath = path.join(appDir, 'Verdor.app');
    const bakPath = path.join(appDir, 'Verdor.app.verdor-bak-12345');
    const stagePath = path.join(appDir, '.Verdor.app.verdor-stage-12345-abcd');
    fs.mkdirSync(appPath, { recursive: true });
    fs.mkdirSync(bakPath, { recursive: true });
    fs.mkdirSync(stagePath, { recursive: true });

    cleanupStaleUpdateResidue(paths, { appBundlePath: appPath });
    expect(fs.existsSync(appPath)).toBe(true);
    expect(fs.existsSync(bakPath)).toBe(false);
    expect(fs.existsSync(stagePath)).toBe(false);
  });
});

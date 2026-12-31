import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isPreparedForUpdateQuit,
  markPreparedForUpdateQuit,
  resetPreparedForUpdateQuitForTest,
} from '../../../src/main/app/lifecycle';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import {
  DEFAULT_ED25519_PUBKEY_B64,
  validateOfficialReleaseUrl,
  validateSafeExternalReleaseUrl,
} from '../../../src/main/daemon/bootstrap';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { DesktopUpdaterService, type ElectronAutoUpdaterLike } from '../../../src/main/updater';
import {
  buildWindowsNsisSilentArgs,
  downloadAndStageSelfVerifiedUpdate,
  MAC_ATOMIC_SWAP_SCRIPT,
  probeDesktopUpdateCapability,
  resolveDesktopUpdatePublicKey,
} from '../../../src/main/updater/self-replace';
import type { ConnectionState } from '../../../src/shared/types';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function generateEd25519Pair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubDer = publicKey.export({ format: 'der', type: 'spki' });
  return { rawPubB64: Buffer.from(pubDer).subarray(-32).toString('base64'), privateKey };
}

class FakeConnManager extends EventEmitter {
  readonly paths;
  readonly store;
  state: ConnectionState;
  shutdownMock = vi.fn(async () => undefined);
  probeWorkloadMock = vi.fn(async () => ({
    ok: true,
    mode: this.state.mode,
    activeTurnCount: 0,
    runningTaskCount: 0,
  }));

  constructor(rootDir: string, mode: ConnectionState['mode'] = 'ephemeral') {
    super();
    this.paths = resolveVerdorPaths({ verdorRootDir: path.join(rootDir, 'verdor') });
    this.store = new DesktopStore(this.paths);
    this.state = {
      status: mode ? 'connected' : 'disconnected',
      mode,
      transportLabel: mode === 'ephemeral' ? '本机随用' : '本机后台',
      endpointAddress: '/tmp/v.sock',
      clientId: 'c1',
      handshake: mode
        ? {
            protocolVersion: 1,
            daemonId: 'd1',
            daemonEpoch: 'e1',
            hostname: 'mac',
            capabilities: [],
            ephemeral: mode === 'ephemeral',
            daemonVersion: '0.2.1',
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
          }
        : null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: Date.now(),
    };
  }
  getPaths() { return this.paths; }
  getStore() { return this.store; }
  getState() { return this.state; }
  resolveDaemonBinary() { return null; }
  shutdown() { return this.shutdownMock(); }
  probeLocalWorkload() { return this.probeWorkloadMock(); }
}

afterEach(() => {
  resetPreparedForUpdateQuitForTest();
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('probeDesktopUpdateCapability & URL / pubkey security gates', () => {
  it.each([
    ['unpackaged dev -> manual', { isPackaged: false, platform: 'darwin' as const }, 'manual_download', false, 'dev_unpackaged', undefined],
    ['env disabled -> manual', { isPackaged: true, platform: 'darwin' as const, env: { VERDOR_DISABLE_IN_APP_UPDATE: '1' } }, 'manual_download', false, 'disabled_by_env', undefined],
    ['macOS AppTranslocation -> manual', { isPackaged: true, platform: 'darwin' as const, exePath: '/private/var/folders/x/AppTranslocation/a/Verdor.app/Contents/MacOS/Verdor' }, 'manual_download', false, 'mac_translocated', undefined],
    ['macOS /Volumes/ DMG -> manual', { isPackaged: true, platform: 'darwin' as const, exePath: '/Volumes/Verdor/Verdor.app/Contents/MacOS/Verdor' }, 'manual_download', false, 'mac_volume_readonly', undefined],
    ['macOS Ad-hoc writable (Rosetta) -> self_verified', { isPackaged: true, platform: 'darwin' as const, arch: 'x64', runningUnderARM64Translation: true, exePath: '/Applications/Verdor.app/Contents/MacOS/Verdor', isPathWritableFn: (): boolean => true, probeCodeSignFn: () => ({ commercialSigned: false }) }, 'self_verified', true, '', 'arm64' as const],
    ['macOS Developer ID writable -> native_signed', { isPackaged: true, platform: 'darwin' as const, exePath: '/Applications/Verdor.app/Contents/MacOS/Verdor', isPathWritableFn: (): boolean => true, probeCodeSignFn: () => ({ commercialSigned: true }) }, 'native_signed', true, '', undefined],
    ['Windows unsigned NSIS -> self_verified', { isPackaged: true, platform: 'win32' as const, exePath: 'C:\\Program Files\\Verdor\\Verdor.exe', probeCodeSignFn: () => ({ commercialSigned: false }) }, 'self_verified', true, '', undefined],
    ['Windows Authenticode -> native_signed', { isPackaged: true, platform: 'win32' as const, exePath: 'C:\\Program Files\\Verdor\\Verdor.exe', probeCodeSignFn: () => ({ commercialSigned: true }) }, 'native_signed', true, '', undefined],
    ['Linux non-AppImage -> manual', { isPackaged: true, platform: 'linux' as const, env: {} }, 'manual_download', false, 'linux_not_appimage', undefined],
  ])('%s', (_name, input, track, supported, reason, expectedArch) => {
    const cap = probeDesktopUpdateCapability(input);
    expect(cap.track).toBe(track);
    expect(cap.inAppSupported).toBe(supported);
    expect(cap.blockedReason).toBe(reason);
    if (expectedArch) expect(cap.effectiveArch).toBe(expectedArch);
  });

  it('Linux AppImage defaults strictly to Track B (self_verified)', () => {
    const tmp = makeTempDir('verdor-appimage-');
    const appImage = path.join(tmp, 'Verdor-0.2.1-linux-x86_64.AppImage');
    fs.writeFileSync(appImage, 'elf-stub', { mode: 0o755 });
    const cap = probeDesktopUpdateCapability({
      isPackaged: true,
      platform: 'linux',
      arch: 'x64',
      env: { APPIMAGE: appImage },
    });
    expect(cap.track).toBe('self_verified');
    expect(cap.inAppSupported).toBe(true);
    expect(cap.appImagePath).toBe(appImage);
  });

  it('enforces dual-repo URL whitelist, safe external URLs, packaged Ed25519 pubkey lock, and NSIS args', () => {
    expect(() =>
      validateOfficialReleaseUrl(
        'https://github.com/VerdorAI/VerdorDesktop/releases/download/v0.2.2/Verdor-0.2.2-mac-arm64.zip',
        { allowedRepos: ['VerdorDesktop'] },
      ),
    ).not.toThrow();
    expect(() =>
      validateOfficialReleaseUrl(
        'https://github.com/VerdorAI/VerdorDaemon/releases/download/v0.2.2/verdor-daemon',
        { allowedRepos: ['VerdorDesktop'] },
      ),
    ).toThrow(/Disallowed GitHub/);
    expect(() =>
      validateOfficialReleaseUrl('http://127.0.0.1:8080/evil.zip', { allowLoopback: false }),
    ).toThrow(/Disallowed loopback/);

    expect(validateSafeExternalReleaseUrl('https://evil.example/phish')).toBe('https://verdor.dev/update');
    expect(
      validateSafeExternalReleaseUrl('https://github.com/VerdorAI/VerdorDesktop/releases/tag/v0.2.2'),
    ).toBe('https://github.com/VerdorAI/VerdorDesktop/releases/tag/v0.2.2');

    // 打包态锁定内置公钥，无视环境变量覆写
    expect(
      resolveDesktopUpdatePublicKey({
        isPackaged: true,
        env: { VERDOR_RELEASE_ED25519_PUBKEY_B64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
        explicitPublicKeyBase64: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
      }),
    ).toBe(DEFAULT_ED25519_PUBKEY_B64);

    // Windows NSIS Assisted Installer 参数：--force-run 与末位不带引号 /D=
    expect(buildWindowsNsisSilentArgs('C:\\Program Files\\Verdor')).toEqual([
      '--updated',
      '/S',
      '--force-run',
      '/D=C:\\Program Files\\Verdor',
    ]);
  });
});

describe('Track B Ed25519 verify, workload guard, split-track exit & macOS atomic swap', () => {
  it('downloads, verifies SHA-256 + async Ed25519, rejects tamper & downgrade, and cleans staging', async () => {
    const tmp = makeTempDir('verdor-trackb-dl-');
    const desktopDir = path.join(tmp, 'desktop');
    const payload = Buffer.from('fake-nsis-installer-payload-v0.2.2');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const { rawPubB64, privateKey } = generateEd25519Pair();
    const signature = crypto.sign(null, payload, privateKey).toString('base64');

    const asset = {
      filename: 'Verdor-Setup-0.2.2-win-x64.exe',
      os: 'windows',
      arch: 'amd64',
      url: 'http://127.0.0.1:8787/pkg/Verdor-Setup-0.2.2-win-x64.exe',
      size: payload.length,
      sha256,
      signature_alg: 'ed25519',
      signature,
    };
    const cap = {
      track: 'self_verified' as const,
      inAppSupported: true,
      blockedReason: '',
      effectiveArch: 'amd64' as const,
      installDir: 'C:\\Program Files\\Verdor',
    };

    const stages: string[] = [];
    const staged = await downloadAndStageSelfVerifiedUpdate({
      desktopDir,
      currentVersion: '0.2.1',
      targetVersion: '0.2.2',
      asset,
      capability: cap,
      isPackaged: false,
      allowLoopback: true,
      publicKeyBase64: rawPubB64,
      platform: 'win32',
      fetcher: async () => new Response(payload, { status: 200 }),
      onProgress: (ev) => stages.push(ev.stage),
    });
    expect(stages).toContain('verifying');
    expect(fs.existsSync(staged.packageFile)).toBe(true);

    await expect(
      downloadAndStageSelfVerifiedUpdate({
        desktopDir,
        currentVersion: '0.2.1',
        targetVersion: '0.2.2',
        asset: { ...asset, signature: Buffer.alloc(64, 1).toString('base64') },
        capability: cap,
        isPackaged: false,
        allowLoopback: true,
        publicKeyBase64: rawPubB64,
        platform: 'win32',
        fetcher: async () => new Response(payload, { status: 200 }),
      }),
    ).rejects.toThrow(/Ed25519/);

    await expect(
      downloadAndStageSelfVerifiedUpdate({
        desktopDir,
        currentVersion: '0.2.2',
        targetVersion: '0.2.2',
        asset,
        capability: cap,
        isPackaged: false,
        allowLoopback: true,
        publicKeyBase64: rawPubB64,
        platform: 'win32',
        fetcher: async () => new Response(payload, { status: 200 }),
      }),
    ).rejects.toThrow(/downgrade/i);
  });

  it('guards active ephemeral turns via probeLocalWorkload, marks before-quit, and splits Track A vs B exit', async () => {
    const tmp = makeTempDir('verdor-quit-guard-');
    const mgr = new FakeConnManager(tmp, 'ephemeral');
    const emitter = new EventEmitter();
    const quitAndInstallMock = vi.fn();
    const fakeAuto: ElectronAutoUpdaterLike = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      allowPrerelease: false,
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn(async () => ({ updateInfo: { version: '0.2.2' } })),
      downloadUpdate: vi.fn(async () => { emitter.emit('update-downloaded', { version: '0.2.2' }); }),
      quitAndInstall: quitAndInstallMock,
      on: (ev, cb) => emitter.on(ev, cb),
    };
    const exitMock = vi.fn();

    const svc = new DesktopUpdaterService(mgr as unknown as ConnectionManager, {
      appVersion: '0.2.1',
      isPackaged: true,
      platform: 'win32',
      autoUpdaterImpl: fakeAuto,
      exitForSelfReplaceFn: exitMock,
      markPreparedForUpdateQuitFn: markPreparedForUpdateQuit,
      fetcher: async () =>
        new Response(JSON.stringify({ results: [{ app: 'desktop', has_update: true, latest_version: '0.2.2' }] }), { status: 200 }),
    });

    await svc.checkAll({ force: true });
    await svc.downloadDesktopUpdate();
    expect(svc.getState().desktop.status).toBe('downloaded');

    mgr.probeWorkloadMock.mockResolvedValueOnce({ ok: false, mode: 'ephemeral', activeTurnCount: 0, runningTaskCount: 0 });
    expect(await svc.quitAndInstall()).toBe(false);
    expect(svc.getState().desktop.status).toBe('blocked_busy');
    expect(quitAndInstallMock).not.toHaveBeenCalled();

    expect(await svc.quitAndInstall({ forceWhenBusy: true })).toBe(true);
    expect(mgr.shutdownMock).toHaveBeenCalledTimes(1);
    expect(isPreparedForUpdateQuit()).toBe(true);
    expect(quitAndInstallMock).toHaveBeenCalledWith(true, true);
    expect(exitMock).not.toHaveBeenCalled();
    svc.dispose();
  });

  it('macOS MAC_ATOMIC_SWAP_SCRIPT swaps spaces-in-path .app atomically and rolls back on failure', () => {
    if (process.platform === 'win32') return;
    const tmp = makeTempDir('verdor-mac-swap-');
    const appsDir = path.join(tmp, 'My Apps Dir');
    const appPath = path.join(appsDir, 'Verdor.app');
    const stageParent = path.join(appsDir, '.Verdor.app.verdor-stage-test');
    const stagedApp = path.join(stageParent, 'Verdor.app');

    fs.mkdirSync(path.join(appPath, 'Contents'), { recursive: true });
    fs.writeFileSync(path.join(appPath, 'Contents', 'ver.txt'), 'old-0.2.1');
    fs.mkdirSync(path.join(stagedApp, 'Contents'), { recursive: true });
    fs.writeFileSync(path.join(stagedApp, 'Contents', 'ver.txt'), 'new-0.2.2');

    execFileSync('/bin/sh', ['-c', MAC_ATOMIC_SWAP_SCRIPT, '--', appPath, stagedApp, '999999', '1']);
    expect(fs.readFileSync(path.join(appPath, 'Contents', 'ver.txt'), 'utf8')).toBe('new-0.2.2');
    expect(fs.existsSync(`${appPath}.verdor-bak-999999`)).toBe(false);

    expect(() =>
      execFileSync('/bin/sh', ['-c', MAC_ATOMIC_SWAP_SCRIPT, '--', appPath, path.join(appsDir, 'Missing.app'), '999998', '1']),
    ).toThrow();
    expect(fs.readFileSync(path.join(appPath, 'Contents', 'ver.txt'), 'utf8')).toBe('new-0.2.2');
    expect(fs.existsSync(`${appPath}.verdor-bak-999998`)).toBe(false);
  });
});

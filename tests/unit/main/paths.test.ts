import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSocketPathWithinLimit,
  buildWindowsNamedPipePath,
  computeHostHash,
  isSocketPathWithinLimit,
  isWindowsNamedPipePath,
  MAX_SOCKET_PATH_BYTES,
  resolveVerdorPaths,
} from '../../../src/main/daemon/paths';
import {
  allocateSidecarEndpoint,
  createShortSidecarSocketDir,
} from '../../../src/main/daemon/sidecar';
import { DesktopStore } from '../../../src/main/storage/desktop-store';

describe('main/daemon/paths & storage/desktop-store', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('computes deterministic 16-char lowercase hex SHA-256 host_hash matching VerdorDaemon', () => {
    const machineId = 'verdor-test-machine-001';
    const expected = crypto.createHash('sha256').update(machineId, 'utf8').digest('hex').slice(0, 16);

    expect(computeHostHash(machineId)).toBe(expected);
    expect(computeHostHash(`  ${machineId}  `)).toBe(expected);
    expect(computeHostHash(machineId)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('resolves ~/.verdor/daemon and ~/.verdor/desktop paths consistently without touching disk', () => {
    const fakeHome = path.join(os.tmpdir(), 'verdor-paths-nonexistent-home');
    const paths = resolveVerdorPaths({
      homeDir: fakeHome,
      machineId: 'machine-alpha',
    });

    const expectedHash = computeHostHash('machine-alpha');
    expect(paths.hostHash).toBe(expectedHash);
    expect(paths.homeDir).toBe(path.resolve(fakeHome));
    expect(paths.verdorRootDir).toBe(path.join(path.resolve(fakeHome), '.verdor'));
    expect(paths.binDir).toBe(path.join(paths.verdorRootDir, 'bin'));
    expect(paths.managedDaemonBinFile).toBe(
      path.join(paths.binDir, process.platform === 'win32' ? 'verdor.exe' : 'verdor'),
    );
    expect(paths.managedDaemonManifestFile).toBe(path.join(paths.binDir, 'daemon-manifest.json'));
    expect(paths.daemonDir).toBe(path.join(paths.verdorRootDir, 'daemon'));
    expect(paths.hostDir).toBe(path.join(paths.daemonDir, 'hosts', expectedHash));
    expect(paths.endpointFile).toBe(path.join(paths.hostDir, 'endpoint.json'));
    expect(paths.lockFile).toBe(path.join(paths.hostDir, 'daemon.lock'));
    expect(paths.defaultSocketPath).toBe(
      process.platform === 'win32'
        ? buildWindowsNamedPipePath(`verdor-d-${expectedHash}`)
        : path.join(paths.daemonDir, `d-${expectedHash}.sock`),
    );
    expect(paths.desktopDir).toBe(path.join(paths.verdorRootDir, 'desktop'));
    expect(paths.desktopPreferencesFile).toBe(path.join(paths.desktopDir, 'preferences.json'));
    expect(paths.desktopProfilesFile).toBe(path.join(paths.desktopDir, 'profiles.json'));
    expect(paths.desktopWindowStateFile).toBe(path.join(paths.desktopDir, 'window-state.json'));
    expect(fs.existsSync(fakeHome)).toBe(false);
  });

  it('enforces Unix Domain Socket path limit strictly under 100 UTF-8 bytes', () => {
    expect(MAX_SOCKET_PATH_BYTES).toBe(100);

    const exact99 = `/${'a'.repeat(98)}`;
    const exact100 = `/${'a'.repeat(99)}`;
    expect(Buffer.byteLength(exact99, 'utf8')).toBe(99);
    expect(Buffer.byteLength(exact100, 'utf8')).toBe(100);

    expect(isSocketPathWithinLimit(exact99)).toBe(true);
    expect(isSocketPathWithinLimit(exact100)).toBe(false);
    expect(isSocketPathWithinLimit('')).toBe(false);
    expect(() => assertSocketPathWithinLimit(exact99)).not.toThrow();
    expect(() => assertSocketPathWithinLimit(exact100)).toThrow(/100-byte limit/i);

    // 需为守护进程原子替换套接字 `<socket>.tmp.<pid>` 预留后缀字节预算
    const base90 = `/${'b'.repeat(89)}`;
    expect(isSocketPathWithinLimit(base90)).toBe(true);
    expect(isSocketPathWithinLimit(base90, '.tmp.9999999')).toBe(false);
    expect(() => assertSocketPathWithinLimit(base90, '.tmp.9999999')).toThrow(/100-byte limit/i);

    // 多字节 UTF-8 字符（如中文占 3 字节）必须按 UTF-8 字节长度而非字符串 length 计算
    const cjkPath = `/${'幽'.repeat(34)}`; // 35 个字符，共 1 + 102 = 103 字节 UTF-8
    expect(cjkPath.length).toBeLessThan(100);
    expect(Buffer.byteLength(cjkPath, 'utf8')).toBe(103);
    expect(isSocketPathWithinLimit(cjkPath)).toBe(false);
  });

  it('allocates a short sidecar socket directory strictly under 100 bytes including takeover suffix', () => {
    const allocated = createShortSidecarSocketDir();
    tempDirs.push(allocated.dir);

    expect(fs.existsSync(allocated.dir)).toBe(true);
    expect(isSocketPathWithinLimit(allocated.socketPath, '.tmp.9999999')).toBe(true);
  });

  it('validates Windows Named Pipe paths and allocates diskless win32 sidecar endpoints', () => {
    const validPipe = buildWindowsNamedPipePath('verdor-d-0123456789abcdef');
    expect(validPipe).toBe('\\\\.\\pipe\\verdor-d-0123456789abcdef');
    expect(isWindowsNamedPipePath(validPipe)).toBe(true);
    expect(isWindowsNamedPipePath('/tmp/verdor.sock')).toBe(false);
    expect(isSocketPathWithinLimit(validPipe)).toBe(true);
    expect(() => assertSocketPathWithinLimit(validPipe)).not.toThrow();

    expect(isSocketPathWithinLimit('\\\\.\\pipe\\')).toBe(false);
    expect(isSocketPathWithinLimit('\\\\.\\pipe\\nested\\name')).toBe(false);
    expect(isSocketPathWithinLimit('\\\\.\\pipe\\..escape')).toBe(false);
    expect(() => assertSocketPathWithinLimit(`\\\\.\\pipe\\${'a'.repeat(260)}`)).toThrow(
      /Named Pipe/i,
    );

    const winSidecar = allocateSidecarEndpoint('win32');
    expect(winSidecar.dir).toBeNull();
    expect(winSidecar.isNamedPipe).toBe(true);
    expect(winSidecar.socketPath).toMatch(/^\\\\\.\\pipe\\verdor-eph-\d+-[0-9a-f]{12}$/);
  });

  it('DesktopStore persists new optional UI preferences while stripping secret keys', () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-store-'));
    tempDirs.push(tmpHome);

    const paths = resolveVerdorPaths({ homeDir: tmpHome, machineId: 'store-test' });
    const store = new DesktopStore(paths);

    const initial = store.loadPreferences();
    expect(initial.clientId).toMatch(/^desktop-/);
    expect(initial.sidebarWidth).toBe(280);
    expect(initial.terminalHeight).toBe(240);
    expect(initial.terminalOpen).toBe(false);

    const updated = store.updatePreferences({
      theme: 'light',
      motionMode: 'reduced',
      inspectorWidth: 420,
      inspectorOpen: true,
      sidebarOpen: false,
      onboardingCompleted: true,
      localLaunchMode: 'persistent',
      updateChannel: 'beta',
      customDaemonBinPath: '/opt/verdor/bin/verdor',
      // 模拟通过非安全类型转换强行注入密钥字段，验证落盘剥离边界
      ...({ apiKey: 'sk-forbidden', oauthToken: 'oauth-forbidden' } as Record<string, unknown>),
    });

    expect(updated.theme).toBe('light');
    expect(updated.motionMode).toBe('reduced');
    expect(updated.inspectorWidth).toBe(420);
    expect(updated.inspectorOpen).toBe(true);
    expect(updated.sidebarOpen).toBe(false);
    expect(updated.onboardingCompleted).toBe(true);
    expect(updated.localLaunchMode).toBe('persistent');
    expect(updated.updateChannel).toBe('beta');
    expect(updated.customDaemonBinPath).toBe('/opt/verdor/bin/verdor');
    expect(updated.clientId).toBe(initial.clientId);

    const reloaded = store.loadPreferences();
    expect(reloaded).toEqual(updated);

    const rawFile = fs.readFileSync(paths.desktopPreferencesFile, 'utf8');
    expect(rawFile).not.toContain('sk-forbidden');
    expect(rawFile).not.toContain('oauth-forbidden');
  });
});

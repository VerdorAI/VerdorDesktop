import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  IsolatedRuntimeGuardError,
  resolveDesktopRuntimeContext,
} from '../../../src/main/app/runtime-isolation';
import { validateLocalDaemonBinaryCandidate } from '../../../src/main/daemon/bootstrap';
import { findVerdorDaemonBinary } from '../../../src/main/daemon/locator';
import {
  computeRootHash,
  fitsUnixSocketBudget,
  resolveVerdorPaths,
} from '../../../src/main/daemon/paths';
import { ensurePrivateDir } from '../../../src/main/storage/store-sanitize';
import { DesktopUpdaterService } from '../../../src/main/updater';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('runtime-isolation · 上下文解析与线上根硬护栏', () => {
  it.each([
    {
      name: 'packaged default keeps production ~/.verdor and protocol registration',
      opts: { isPackaged: true, homeDir: '/Users/dev', currentUserDataDir: '/Users/dev/App/Verdor', env: {}, argv: [] },
      wantProfile: 'production',
      wantScope: null,
      wantRoot: '/Users/dev/.verdor',
      wantProtocol: true,
      wantUserDataOverride: null,
    },
    {
      name: 'unpackaged default isolates under <userData>/verdor-runtime and skips verdor://',
      opts: { isPackaged: false, homeDir: '/Users/dev', currentUserDataDir: '/tmp/ud-dev', env: {}, argv: [] },
      wantProfile: 'isolated',
      wantScope: 'userData',
      wantRoot: '/tmp/ud-dev/verdor-runtime',
      wantProtocol: false,
      wantUserDataOverride: null,
    },
    {
      name: 'project scope uses VERDOR_PROJECT_ROOT and aligns electron userData',
      opts: {
        isPackaged: false,
        homeDir: '/Users/dev',
        currentUserDataDir: '/tmp/ud-dev',
        env: { VERDOR_RUNTIME_SCOPE: 'project', VERDOR_PROJECT_ROOT: '/tmp/my-proj' },
        argv: [],
      },
      wantProfile: 'isolated',
      wantScope: 'project',
      wantRoot: '/tmp/my-proj/.verdor-runtime',
      wantProtocol: false,
      wantUserDataOverride: '/tmp/my-proj/.verdor-runtime/electron-user-data',
    },
    {
      name: 'E2E overriding HOME=/tmp/... is not false-positived against authoritative real home',
      opts: {
        isPackaged: false,
        homeDir: '/Users/dev',
        currentUserDataDir: '/tmp/zd-e2e-ud',
        env: { HOME: '/tmp/zd-e2e-home', VERDOR_HOME: '/tmp/zd-e2e-home/.verdor' },
        argv: ['--user-data-dir=/tmp/zd-e2e-ud'],
      },
      wantProfile: 'isolated',
      wantScope: 'custom',
      wantRoot: '/tmp/zd-e2e-home/.verdor',
      wantProtocol: false,
      wantUserDataOverride: null,
    },
    {
      name: 'explicit VERDOR_ALLOW_LIVE_RUNTIME=1 permits live ~/.verdor and VERDOR_REGISTER_PROTOCOL_IN_DEV=1 enables protocol',
      opts: {
        isPackaged: false,
        homeDir: '/Users/dev',
        currentUserDataDir: '/tmp/ud-dev',
        env: {
          VERDOR_HOME: '/Users/dev/.verdor',
          VERDOR_ALLOW_LIVE_RUNTIME: '1',
          VERDOR_REGISTER_PROTOCOL_IN_DEV: '1',
        },
        argv: ['--user-data-dir=/tmp/ud-dev'],
      },
      wantProfile: 'isolated',
      wantScope: 'custom',
      wantRoot: '/Users/dev/.verdor',
      wantProtocol: true,
      wantUserDataOverride: null,
    },
  ])('$name', ({ opts, wantProfile, wantScope, wantRoot, wantProtocol, wantUserDataOverride }) => {
    const ctx = resolveDesktopRuntimeContext({ ...opts, platform: 'darwin' });
    expect(ctx.profile).toBe(wantProfile);
    expect(ctx.scope).toBe(wantScope);
    expect(ctx.verdorRootDir).toBe(wantRoot);
    expect(ctx.allowDeepLinkProtocolRegistration).toBe(wantProtocol);
    expect(ctx.electronUserDataOverride).toBe(wantUserDataOverride);
  });

  it('rejects live ~/.verdor, symlink to live ~/.verdor, and dangerous roots in unpackaged mode', () => {
    const tmp = makeTempDir('verdor-guard-');
    const fakeRealHome = path.join(tmp, 'real-home');
    const fakeLiveRoot = path.join(fakeRealHome, '.verdor');
    fs.mkdirSync(fakeLiveRoot, { recursive: true, mode: 0o700 });
    const symlinkToLive = path.join(tmp, 'sneaky-link');
    fs.symlinkSync(fakeLiveRoot, symlinkToLive);

    for (const badRoot of [fakeLiveRoot, path.join(fakeLiveRoot, 'sub'), symlinkToLive, '/', fakeRealHome]) {
      expect(() =>
        resolveDesktopRuntimeContext({
          isPackaged: false,
          homeDir: fakeRealHome,
          currentUserDataDir: path.join(tmp, 'ud'),
          env: { VERDOR_HOME: badRoot },
          argv: [],
        }),
      ).toThrow(IsolatedRuntimeGuardError);
    }
  });
});

describe('paths.ts · 对称静态哈希向量、87/88 字节短 UDS 与 43 字符 Windows Pipe', () => {
  it.each([
    ['/private/tmp/verdor-dev/verdor-runtime', 'darwin' as const, 'd3240740', 'd32407408b43'],
    ['/private/tmp/幽篁测试/verdor-runtime', 'linux' as const, '1c489696', '1c489696fad2'],
    ['C:\\Users\\Dev\\AppData\\Roaming\\verdor-desktop\\verdor-runtime\\', 'win32' as const, 'a0cea7bf', 'a0cea7bf5301'],
  ])('matches Go static vector for %s', (input, platform, want8, want12) => {
    const res = computeRootHash(input, platform);
    expect(res.rootHash8).toBe(want8);
    expect(res.rootHash12).toBe(want12);
  });

  it('switches to deterministic short UDS at 87/88 byte boundary and produces 43-char Windows pipe', () => {
    const root87 = `/${'a'.repeat(55)}`;
    const p87 = resolveVerdorPaths({
      verdorRootDir: root87,
      machineId: 'unix-m',
      platform: 'darwin',
      uid: 501,
    });
    expect(Buffer.byteLength(p87.defaultSocketPath, 'utf8')).toBe(87);
    expect(p87.shortSocketDir).toBeNull();

    const root88A = `/${'a'.repeat(56)}`;
    const root88B = `/${'b'.repeat(56)}`;
    const p88A = resolveVerdorPaths({
      verdorRootDir: root88A,
      machineId: 'unix-m',
      platform: 'darwin',
      uid: 501,
    });
    const p88B = resolveVerdorPaths({
      verdorRootDir: root88B,
      machineId: 'unix-m',
      platform: 'darwin',
      uid: 501,
    });
    expect(p88A.shortSocketDir).toBe('/tmp/verdor-u501');
    expect(fitsUnixSocketBudget(p88A.defaultSocketPath)).toBe(true);
    expect(p88A.defaultSocketPath).not.toBe(p88B.defaultSocketPath);

    const winIso = resolveVerdorPaths({
      homeDir: 'C:\\Users\\Dev',
      verdorRootDir: 'C:\\Users\\Dev\\AppData\\Roaming\\verdor-desktop\\verdor-runtime',
      machineId: 'win-m',
      platform: 'win32',
    });
    expect(winIso.defaultSocketPath).toBe(`\\\\.\\pipe\\verdor-d-${winIso.hostHash}-a0cea7bf`);
    expect(winIso.defaultSocketPath.length).toBe(43);
  });
});

describe('locator / bootstrap / ensurePrivateDir · 隔离屏蔽、错误透传与逐级软链拦截', () => {
  it('skips PATH, blocks ~/.verdor/bin, and rethrows IsolatedRuntimeGuardError through safeResolveLocalBinary', () => {
    const tmp = makeTempDir('verdor-loc-');
    const liveHome = path.join(tmp, 'live-home');
    const liveBinDir = path.join(liveHome, '.verdor', 'bin');
    const pathDir = path.join(tmp, 'path-bin');
    const isoRoot = path.join(tmp, 'iso-runtime');
    fs.mkdirSync(liveBinDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(pathDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(isoRoot, { recursive: true, mode: 0o700 });

    const binName = process.platform === 'win32' ? 'verdor.exe' : 'verdor';
    const liveBin = path.join(liveBinDir, binName);
    const pathBin = path.join(pathDir, binName);
    fs.writeFileSync(liveBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(pathBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    const forbidden = [path.join(liveHome, '.verdor')];

    // 1. 隔离态跳过 PATH 与开发仓，绝不命中 pathBin 或 liveBin
    const missed = findVerdorDaemonBinary([], {
      homeDir: liveHome,
      verdorRootDir: isoRoot,
      isolated: true,
      forbiddenLiveVerdorRoots: forbidden,
      skipDevRepoBinary: true,
      env: { PATH: `${liveBinDir}${path.delimiter}${pathDir}` },
    });
    expect(missed).toBeNull();

    // 2. VERDOR_DAEMON_BIN 指向线上 ~/.verdor/bin -> 抛 IsolatedRuntimeGuardError
    expect(() =>
      findVerdorDaemonBinary([], {
        homeDir: liveHome,
        verdorRootDir: isoRoot,
        isolated: true,
        forbiddenLiveVerdorRoots: forbidden,
        env: { VERDOR_DAEMON_BIN: liveBin },
      }),
    ).toThrow(IsolatedRuntimeGuardError);

    // 3. 手选校验同样拦截线上二进制
    const picked = validateLocalDaemonBinaryCandidate(liveBin, {
      forbiddenLiveVerdorRoots: forbidden,
    });
    expect(picked.ok).toBe(false);
    expect(picked.error).toContain('隔离模式');

    // 4. DesktopUpdaterService.safeResolveLocalBinary 必须透传 IsolatedRuntimeGuardError 而非吞为 null
    const fakeManager = {
      getPaths: () => resolveVerdorPaths({ verdorRootDir: isoRoot, isolated: true }),
      getStore: () => ({ loadPreferences: () => ({}) }),
      getState: () => ({ status: 'disconnected', mode: null, handshake: null }),
      on: () => fakeManager,
      off: () => fakeManager,
      resolveDaemonBinary: () => {
        throw new IsolatedRuntimeGuardError('blocked live bin');
      },
    };
    expect(() => new DesktopUpdaterService(fakeManager as never)).toThrow(IsolatedRuntimeGuardError);
  });

  it('rejects ancestor and dangling symlinks in ensurePrivateDir with zero writes and zero chmod', () => {
    if (process.platform === 'win32') return;
    const tmp = makeTempDir('verdor-symlink-');
    const outsideTarget = path.join(tmp, 'outside-target');
    fs.mkdirSync(outsideTarget, { mode: 0o755 });
    fs.chmodSync(outsideTarget, 0o755);

    const ancestorLink = path.join(tmp, 'ancestor-link');
    fs.symlinkSync(outsideTarget, ancestorLink);

    expect(() => ensurePrivateDir(path.join(ancestorLink, 'child', 'logs'))).toThrow(/symlink/i);
    expect(fs.existsSync(path.join(outsideTarget, 'child'))).toBe(false);
    expect(fs.lstatSync(outsideTarget).mode & 0o777).toBe(0o755);

    const danglingLink = path.join(tmp, 'dangling-link');
    const missingTarget = path.join(tmp, 'does-not-exist');
    fs.symlinkSync(missingTarget, danglingLink);

    expect(() => ensurePrivateDir(path.join(danglingLink, 'sub'))).toThrow(/symlink/i);
    expect(fs.existsSync(missingTarget)).toBe(false);
  });
});

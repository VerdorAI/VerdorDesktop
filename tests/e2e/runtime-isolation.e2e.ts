import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConnectionManager } from '../../src/main/connection-manager';
import { findVerdorDaemonBinary, readEndpointRecord } from '../../src/main/daemon/locator';
import { resolveVerdorPaths } from '../../src/main/daemon/paths';
import {
  buildSanitizedChildEnv,
  launchElectronWithCdp,
  waitFor,
  type LaunchedElectronSession,
} from './helpers/cdp-electron';
import {
  startIsolatedPersistentDaemon,
  stopChildProcess,
  type IsolatedPersistentDaemon,
} from './helpers/smoke-actions';

describe('Runtime Isolation E2E · 双实例并发防抢占在线常驻 Daemon', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findVerdorDaemonBinary([path.resolve(desktopRoot, '../VerdorDaemon/bin/verdor')]) ?? '';

  let liveDaemon: IsolatedPersistentDaemon | null = null;
  let userDataDefaultDir = '';
  let userDataProjectDir = '';
  let projectRootDir = '';
  let defaultElectron: LaunchedElectronSession | null = null;
  let projectElectron: LaunchedElectronSession | null = null;
  const origEnvVerdorHome = process.env.VERDOR_HOME;

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error('VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor');
    }
    if (!fs.existsSync(distMainEntry)) {
      throw new Error('dist/main/index.cjs not found; run pnpm run build first');
    }

    // 1. 先在模拟“在线根”拉起常驻 VerdorDaemon，并种下线上 sentinel 文件用于验证零扰动
    liveDaemon = await startIsolatedPersistentDaemon(daemonBin, 'live-online-token-20261214');
    const livePaths = resolveVerdorPaths({ homeDir: liveDaemon.isolatedHome });
    fs.mkdirSync(livePaths.desktopDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(livePaths.binDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(livePaths.desktopDir, 'live-sentinel.txt'), 'untouched-live\n', {
      mode: 0o600,
    });
    fs.writeFileSync(path.join(livePaths.binDir, 'live-bin-sentinel.txt'), 'untouched-bin\n', {
      mode: 0o600,
    });

    userDataDefaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-iso-ud-'));
    userDataProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-iso-proj-ud-'));
    projectRootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-iso-proj-'));

    // 2. 故意在父进程导出污染性 VERDOR_HOME，验证测试基础设施净化与隔离防线
    process.env.VERDOR_HOME = liveDaemon.verdorHome;
  });

  afterAll(async () => {
    if (origEnvVerdorHome === undefined) {
      delete process.env.VERDOR_HOME;
    } else {
      process.env.VERDOR_HOME = origEnvVerdorHome;
    }

    await defaultElectron?.close();
    await projectElectron?.close();

    // 安全清理测试实例可能拉起的隔离常驻 Daemon
    for (const root of [
      defaultElectron?.verdorRootDir,
      projectElectron?.verdorRootDir,
      path.join(projectRootDir, '.verdor-runtime'),
    ]) {
      if (root && fs.existsSync(root)) {
        try {
          execFileSync(daemonBin, ['ctl', 'stop', '--verdor-home', root], {
            stdio: 'ignore',
            timeout: 5_000,
            env: buildSanitizedChildEnv(),
          });
        } catch {
          // 未运行或已退出时安全忽略
        }
      }
    }

    await stopChildProcess(liveDaemon?.proc ?? null);
    for (const dir of [
      userDataDefaultDir,
      userDataProjectDir,
      projectRootDir,
      liveDaemon?.isolatedHome ?? '',
    ]) {
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('runs default userData and project isolated Electron instances concurrently without perturbing live persistent daemon', async () => {
    expect(liveDaemon).not.toBeNull();
    const livePaths = resolveVerdorPaths({ homeDir: liveDaemon!.isolatedHome });
    const liveEndpointBefore = fs.readFileSync(livePaths.endpointFile, 'utf8');
    const liveDesktopBefore = fs.readdirSync(livePaths.desktopDir).sort();
    const liveBinBefore = fs.readdirSync(livePaths.binDir).sort();

    // 1. 并行启动默认隔离态（<userData>/verdor-runtime）与项目隔离态（<projectRoot>/.verdor-runtime）
    const [defApp, projApp] = await Promise.all([
      launchElectronWithCdp({
        entryPath: distMainEntry,
        userDataDir: userDataDefaultDir,
        env: {
          HOME: liveDaemon!.isolatedHome,
          VERDOR_DAEMON_BIN: daemonBin,
        },
        urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
      }),
      launchElectronWithCdp({
        entryPath: distMainEntry,
        userDataDir: userDataProjectDir,
        env: {
          HOME: liveDaemon!.isolatedHome,
          VERDOR_RUNTIME_SCOPE: 'project',
          VERDOR_PROJECT_ROOT: projectRootDir,
          VERDOR_DAEMON_BIN: daemonBin,
        },
        urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
      }),
    ]);
    defaultElectron = defApp;
    projectElectron = projApp;

    expect(defApp.verdorRootDir).toBe(path.join(userDataDefaultDir, 'verdor-runtime'));
    expect(projApp.verdorRootDir).toBe(path.join(projectRootDir, '.verdor-runtime'));

    await Promise.all([
      waitFor(
        () => defApp.page.evalJs<boolean>('return Boolean(window.verdor?.connect);'),
        15_000,
        80,
        'default isolated preload ready',
      ),
      waitFor(
        () => projApp.page.evalJs<boolean>('return Boolean(window.verdor?.connect);'),
        15_000,
        80,
        'project isolated preload ready',
      ),
    ]);

    // 2. 默认隔离态连接 ephemeral 与 persistent，项目隔离态连接 ephemeral
    const defEph = await defApp.page.evalJs<{ status: string; mode: string; ephemeral: boolean }>(
      `const st = await window.verdor.connect({ mode: 'ephemeral' });
       return { status: st.status, mode: st.mode, ephemeral: Boolean(st.handshake?.ephemeral) };`,
    );
    expect(defEph).toEqual({ status: 'connected', mode: 'ephemeral', ephemeral: true });

    const defPers = await defApp.page.evalJs<{
      status: string;
      mode: string;
      ephemeral: boolean;
      epoch: string;
    }>(
      `const st = await window.verdor.connect({ mode: 'persistent', autoStart: true });
       return {
         status: st.status,
         mode: st.mode,
         ephemeral: Boolean(st.handshake?.ephemeral),
         epoch: st.handshake?.daemonEpoch || '',
       };`,
    );
    expect(defPers.status).toBe('connected');
    expect(defPers.mode).toBe('persistent');
    expect(defPers.ephemeral).toBe(false);
    expect(defPers.epoch).toBeTruthy();
    expect(defPers.epoch).not.toBe(liveDaemon!.daemonEpoch);

    const projEph = await projApp.page.evalJs<{ status: string; mode: string; ephemeral: boolean }>(
      `const st = await window.verdor.connect({ mode: 'ephemeral' });
       return { status: st.status, mode: st.mode, ephemeral: Boolean(st.handshake?.ephemeral) };`,
    );
    expect(projEph).toEqual({ status: 'connected', mode: 'ephemeral', ephemeral: true });

    // 3. 退出两个测试 Electron 实例
    await defApp.close();
    await projApp.close();
    defaultElectron = null;
    projectElectron = null;

    // 4. 校验测试产物 100% 落盘各自 <isolatedRoot>
    expect(fs.existsSync(path.join(defApp.verdorRootDir, 'desktop', 'preferences.json'))).toBe(true);
    expect(fs.existsSync(path.join(defApp.verdorRootDir, 'daemon', 'database.sqlite3'))).toBe(true);
    expect(fs.existsSync(path.join(projApp.verdorRootDir, 'desktop', 'preferences.json'))).toBe(true);
    expect(fs.existsSync(path.join(projApp.verdorRootDir, 'daemon', 'database.sqlite3'))).toBe(true);

    // 5. 校验在线常驻 Daemon 的 PID、daemon_epoch、endpoint.json、desktop/、bin/ 与 gRPC 握手 100% 未受扰动
    const liveEndpointAfter = fs.readFileSync(livePaths.endpointFile, 'utf8');
    expect(liveEndpointAfter).toBe(liveEndpointBefore);
    const liveEpRec = readEndpointRecord(livePaths.endpointFile);
    expect(liveEpRec?.pid).toBe(liveDaemon!.pid);
    expect(liveEpRec?.daemon_epoch).toBe(liveDaemon!.daemonEpoch);
    expect(fs.readdirSync(livePaths.desktopDir).sort()).toEqual(liveDesktopBefore);
    expect(fs.readdirSync(livePaths.binDir).sort()).toEqual(liveBinBefore);

    const probeMgr = new ConnectionManager({
      homeDir: liveDaemon!.isolatedHome,
      daemonBinaryPath: daemonBin,
    });
    try {
      const probe = await probeMgr.probeLocalDaemon();
      expect(probe.alive).toBe(true);
      expect(probe.handshake?.daemonEpoch).toBe(liveDaemon!.daemonEpoch);
    } finally {
      await probeMgr.shutdown();
    }
  });
});

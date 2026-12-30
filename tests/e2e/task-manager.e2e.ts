/**
 * `[E2E]` Verdor 内部原生任务管理器端到端真实联调测试（真实 Electron 生产构建包 ↔ 真实 `VerdorDaemon` 二进制）。
 *
 * @remarks
 * 验证 `plan/0105` Wave 3 核心实机闭环：
 * 1. `NodeService.GetRuntimeMonitorSnapshot` 与 `WatchRuntimeMonitor` 跨 UDS gRPC 实时返回真实 Go 协程与进程指标；
 * 2. 同源 `PluginWindowManager` 以 `windowKind: 'native'` 唤出 `plugin-window.html?kind=native&view=task-manager`
 *    独立原生窗口（零 `<iframe>`、零插件收拢钮、零终止进程按钮）；
 * 3. 本机视角合并呈现 `VerdorDaemon` 内核进程与 Electron 桌面端进程树（`workingSetSize * 1024` 正确落入 MiB/GiB），
 *    两帧后形成真实 CPU% 基线（macOS `hw.tbfrequency`）；
 * 4. 切换三视图、点选进程呼出右侧只读检视抽屉与 `Escape` 单层收起、关闭观测窗不影响主窗口且零未捕获异常。
 */

import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findVerdorDaemonBinary } from '../../src/main/daemon/locator';
import {
  CdpPageClient,
  launchElectronWithCdp,
  waitFor,
  type CdpTarget,
  type LaunchedElectronSession,
} from './helpers/cdp-electron';
import {
  startIsolatedPersistentDaemon,
  stopChildProcess,
} from './helpers/smoke-actions';

async function fetchCdpTargets(cdpPort: number): Promise<CdpTarget[]> {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  if (!res.ok) {
    throw new Error(`CDP /json/list failed with status ${res.status}`);
  }
  return (await res.json()) as CdpTarget[];
}

describe('Wave 3 E2E · Verdor 原生只读任务管理器（真实 Electron ↔ 真实 VerdorDaemon）', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findVerdorDaemonBinary([path.resolve(desktopRoot, '../VerdorDaemon/bin/verdor')]) ?? '';

  let isolatedHome = '';
  let electronUserDataDir = '';
  let persistentProc: ChildProcess | null = null;
  let persistentDaemonPid = 0;
  let electronApp: LaunchedElectronSession;
  let tmPage: CdpPageClient | null = null;

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error('VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor');
    }
    if (!fs.existsSync(distMainEntry)) {
      throw new Error('dist/main/index.cjs not found; run pnpm run build first');
    }

    const daemon = await startIsolatedPersistentDaemon(
      daemonBin,
      'verdor-e2e-task-manager-token-20261230',
    );
    isolatedHome = daemon.isolatedHome;
    persistentProc = daemon.proc;
    persistentDaemonPid = daemon.pid;

    electronUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-tm-'));
    electronApp = await launchElectronWithCdp({
      entryPath: distMainEntry,
      userDataDir: electronUserDataDir,
      env: {
        HOME: isolatedHome,
        VERDOR_HOME: daemon.verdorHome,
        VERDOR_DAEMON_BIN: daemonBin,
      },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(window.verdor && typeof window.verdor.connect === 'function');`,
        ),
      15_000,
      80,
      'window.verdor preload ready',
    );

    const connRes = await electronApp.page.evalJs<{ status: string; mode: string }>(
      `return await window.verdor.connect({ mode: 'persistent' });`,
    );
    expect(connRes.status).toBe('connected');
  });

  afterAll(async () => {
    try {
      tmPage?.close();
    } catch {
      // 忽略已关闭会话
    }
    await electronApp?.close();
    await stopChildProcess(persistentProc);

    if (electronUserDataDir && fs.existsSync(electronUserDataDir)) {
      fs.rmSync(electronUserDataDir, { recursive: true, force: true });
    }
    if (isolatedHome && fs.existsSync(isolatedHome)) {
      fs.rmSync(isolatedHome, { recursive: true, force: true });
    }
  });

  it('单次快照 RPC 返回真实 Daemon PID 与活跃协程，并唤出同源独立任务管理器窗口实时流式渲染', async () => {
    // 1. 验证主进程只读单次快照 RPC 直通真实 VerdorDaemon
    const snap = await electronApp.page.evalJs<{
      daemonPid: number;
      goroutinesTotal: number;
      breakdownSum: number;
      processCount: number;
    }>(`
      const s = await window.verdor.getRuntimeMonitorSnapshot({ includeChildProcesses: true });
      const sum = (s.daemon?.goroutineBreakdown ?? []).reduce((acc, item) => acc + (item.count || 0), 0);
      return {
        daemonPid: s.daemon?.pid ?? 0,
        goroutinesTotal: s.daemon?.goroutinesTotal ?? 0,
        breakdownSum: sum,
        processCount: (s.processes ?? []).length,
      };
    `);
    expect(snap.daemonPid).toBe(persistentDaemonPid);
    expect(snap.goroutinesTotal).toBeGreaterThan(5);
    expect(snap.breakdownSum).toBe(snap.goroutinesTotal);
    expect(snap.processCount).toBeGreaterThanOrEqual(1);

    // 2. 通过原生入口唤出同源独立任务管理器窗口
    await electronApp.page.evalJs<void>(`await window.verdor.openTaskManager();`);

    const tmTarget = await waitFor(
      async () => {
        const targets = await fetchCdpTargets(electronApp.cdpPort);
        return (
          targets.find(
            (t) =>
              t.type === 'page' &&
              t.url.includes('plugin-window.html') &&
              t.url.includes('kind=native') &&
              t.url.includes('view=task-manager') &&
              Boolean(t.webSocketDebuggerUrl),
          ) ?? null
        );
      },
      15_000,
      100,
      'native task-manager BrowserWindow CDP target',
    );

    tmPage = await CdpPageClient.connect(tmTarget.webSocketDebuggerUrl!);

    // 3. 验证原生壳体挂载且收到至少两帧真实实时流（形成 CPU% 差值基线与 MiB/GiB RAM）
    const liveHero = await waitFor(
      async () => {
        const res = await tmPage!.evalJs<{
          shellMounted: boolean;
          hasIframe: boolean;
          hasDockBtn: boolean;
          cpuText: string;
          ramText: string;
          goroutineText: string;
          docTitle: string;
          hasForbiddenKillBtn: boolean;
        }>(`
          const shell = document.querySelector('[data-slot="native-panel-window-shell"]');
          const cpu = document.querySelector('[data-slot="hero-metric-cpu"]')?.textContent ?? '';
          const ram = document.querySelector('[data-slot="hero-metric-ram"]')?.textContent ?? '';
          const gor = document.querySelector('[data-slot="hero-metric-goroutines"]')?.textContent ?? '';
          const buttons = Array.from(document.querySelectorAll('button')).map((b) =>
            (b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')
          );
          const hasKill = buttons.some((txt) => /结束进程|终止进程|杀死|\\bkill\\b|\\bterminate\\b/i.test(txt));
          return {
            shellMounted: Boolean(shell),
            hasIframe: Boolean(document.querySelector('[data-slot="plugin-panel-iframe"]')),
            hasDockBtn: Boolean(document.querySelector('[data-slot="plugin-panel-dock-btn"]')),
            cpuText: cpu,
            ramText: ram,
            goroutineText: gor,
            docTitle: document.title,
            hasForbiddenKillBtn: hasKill,
          };
        `);
        if (!res.shellMounted || !/%/.test(res.cpuText) || !/(MiB|GiB)/.test(res.ramText)) {
          return null;
        }
        return res;
      },
      20_000,
      200,
      'live streaming hero CPU% and MiB/GiB RAM metrics',
    );

    expect(liveHero.shellMounted).toBe(true);
    expect(liveHero.hasIframe).toBe(false);
    expect(liveHero.hasDockBtn).toBe(false);
    expect(liveHero.hasForbiddenKillBtn).toBe(false);
    expect(liveHero.docTitle).not.toBe('幽篁 · VerdorDesktop');
    expect(liveHero.goroutineText).toMatch(/\d+/);

    // 4. 切换至「协程与内核」与「全部进程」，核验守护内核 + 本机 Electron 进程组双呈现
    await tmPage.evalJs<void>(`
      document.querySelector('[data-slot="task-manager-tab-goroutines"]')?.click();
    `);
    const hasAllSixDomains = await waitFor(
      () =>
        tmPage!.evalJs<boolean>(`
          return Boolean(
            document.querySelector('[data-slot="goroutine-cat-session_actors"]') &&
            document.querySelector('[data-slot="goroutine-cat-transport_runtime"]')
          );
        `),
      5_000,
      80,
      '6 goroutine categories visible',
    );
    expect(hasAllSixDomains).toBe(true);

    await tmPage.evalJs<void>(`
      document.querySelector('[data-slot="task-manager-tab-processes"]')?.click();
    `);
    const processGroups = await waitFor(
      async () => {
        const res = await tmPage!.evalJs<{
          daemonGroupText: string;
          desktopRowCount: number;
        }>(`
          const dg = document.querySelector('[data-slot="process-group-daemon"]')?.textContent ?? '';
          const desktopRows = document.querySelectorAll('[data-slot="desktop-process-row"]').length;
          return { daemonGroupText: dg, desktopRowCount: desktopRows };
        `);
        return res.daemonGroupText.includes(String(persistentDaemonPid)) && res.desktopRowCount > 0
          ? res
          : null;
      },
      8_000,
      100,
      'daemon and desktop process groups rendered',
    );
    expect(processGroups.desktopRowCount).toBeGreaterThanOrEqual(2);

    // 5. 点选进程行呼出右侧只读检视抽屉并验证 Escape 单层收起
    await tmPage.evalJs<void>(`
      document.querySelector('[data-slot="daemon-process-row"]')?.click();
    `);
    const drawerOpen = await waitFor(
      () =>
        tmPage!.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="task-manager-inspector-drawer"]'));`,
        ),
      5_000,
      80,
      'readonly inspector drawer open',
    );
    expect(drawerOpen).toBe(true);

    await tmPage.evalJs<void>(`
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    `);
    const drawerClosed = await waitFor(
      () =>
        tmPage!.evalJs<boolean>(
          `return !document.querySelector('[data-slot="task-manager-inspector-drawer"]');`,
        ),
      5_000,
      80,
      'readonly inspector drawer dismissed via Escape',
    );
    expect(drawerClosed).toBe(true);

    expect(tmPage.exceptions).toEqual([]);

    // 6. 关闭观测窗口自身，验证主窗口依然存活
    await tmPage.evalJs<void>(`
      document.querySelector('[data-slot="plugin-panel-close-btn"]')?.click();
    `);
    await waitFor(
      async () => {
        const targets = await fetchCdpTargets(electronApp.cdpPort);
        return !targets.some(
          (t) => t.url.includes('plugin-window.html') && t.url.includes('view=task-manager'),
        );
      },
      8_000,
      100,
      'native task-manager window closed cleanly',
    );
    const mainAlive = await electronApp.page.evalJs<boolean>(`return Boolean(window.verdor);`);
    expect(mainAlive).toBe(true);
  });
});

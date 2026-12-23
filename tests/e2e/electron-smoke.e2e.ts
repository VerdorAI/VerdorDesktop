import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findVerdorDaemonBinary } from '../../src/main/daemon/locator';
import {
  launchElectronWithCdp,
  sleep,
  startMockConnectServer,
  startStaticRendererServer,
  waitFor,
  type LaunchedElectronSession,
  type MockConnectServer,
  type StaticRendererServer,
} from './helpers/cdp-electron';
import {
  connectRemoteViaForm,
  installE2eMotionObserver,
  measureVirtualScrollSweep,
  startIsolatedPersistentDaemon,
  stopChildProcess,
} from './helpers/smoke-actions';
import {
  buildLiveGitTimelineFrames,
  buildLiveMotionEditFrames,
  buildPartBConnectFixtures,
} from './helpers/smoke-fixtures';

// ==============================
// Part A：真实 Electron 生产构建包与隔离守护进程连通冒烟
// ==============================

describe('Wave 4 E2E · Part A: Real Electron Production Bundle + Isolated $HOME VerdorDaemon', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findVerdorDaemonBinary([
      path.resolve(desktopRoot, '../VerdorDaemon/bin/verdor'),
    ]) ?? '';

  let isolatedHome = '';
  let electronUserDataDir = '';
  let directPort = 0;
  const directBearerToken = 'verdor-e2e-direct-token-20261202';

  let persistentProc: ChildProcess | null = null;
  let persistentDaemonPid = 0;
  let persistentDaemonEpoch = '';
  let directCertSha256 = '';

  let electronApp: LaunchedElectronSession;

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error(
        'VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor',
      );
    }
    if (!fs.existsSync(distMainEntry)) {
      throw new Error(`dist/main/index.cjs not found; run pnpm run build first`);
    }

    const daemon = await startIsolatedPersistentDaemon(daemonBin, directBearerToken);
    isolatedHome = daemon.isolatedHome;
    directPort = daemon.directPort;
    persistentProc = daemon.proc;
    persistentDaemonPid = daemon.pid;
    persistentDaemonEpoch = daemon.daemonEpoch;

    electronUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-ud-'));

    // 使用独立 HOME 与 VERDOR_HOME 拉起真实 Electron 主进程产物（dist/main/index.cjs）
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
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      15_000,
      80,
      'Electron main window ConnectionPage mount',
    );
  });

  afterAll(async () => {
    await electronApp?.close();
    await stopChildProcess(persistentProc);

    if (electronUserDataDir && fs.existsSync(electronUserDataDir)) {
      fs.rmSync(electronUserDataDir, { recursive: true, force: true });
    }
    if (isolatedHome && fs.existsSync(isolatedHome)) {
      fs.rmSync(isolatedHome, { recursive: true, force: true });
    }
  });

  it('enforces Electron security sandbox (window.verdor exposed, require/process/module strictly undefined) and loads file:// bundle cleanly', async () => {
    const sec = await electronApp.page.evalJs<{
      href: string;
      verdorType: string;
      verdorHasConnect: boolean;
      verdorHasProbe: boolean;
      requireType: string;
      processType: string;
      moduleType: string;
      globalBufferType: string;
    }>(`
      return {
        href: window.location.href,
        verdorType: typeof window.verdor,
        verdorHasConnect: typeof window.verdor?.connect === 'function',
        verdorHasProbe: typeof window.verdor?.probeLocalDaemon === 'function',
        requireType: typeof window.require,
        processType: typeof window.process,
        moduleType: typeof window.module,
        globalBufferType: typeof window.Buffer,
      };
    `);

    expect(sec.href).toMatch(/^file:\/\//);
    expect(sec.verdorType).toBe('object');
    expect(sec.verdorHasConnect).toBe(true);
    expect(sec.verdorHasProbe).toBe(true);
    expect(sec.requireType).toBe('undefined');
    expect(sec.processType).toBe('undefined');
    expect(sec.moduleType).toBe('undefined');
    expect(sec.globalBufferType).toBe('undefined');
    expect(electronApp.page.exceptions).toEqual([]);
  });

  it('probes local UDS daemon, connects persistent mode, verifies Hash navigation + reload without white-screen', async () => {
    // 等待 LocalDaemonCard 自动探测到隔离常驻守护进程处于活跃状态
    const probeSnapshot = await waitFor(
      async () => {
        const res = await electronApp.page.evalJs<{
          hasPersistentCard: boolean;
          hasEphemeralCard: boolean;
          hasConnectBtn: boolean;
          text: string;
        }>(`
          const persistent = document.querySelector('[data-slot="local-daemon-persistent-card"]');
          const ephemeral = document.querySelector('[data-slot="local-daemon-ephemeral-card"]');
          const connectBtn = document.querySelector('[data-slot="connect-local-persistent-btn"]');
          return {
            hasPersistentCard: Boolean(persistent),
            hasEphemeralCard: Boolean(ephemeral),
            hasConnectBtn: Boolean(connectBtn),
            text: document.body.innerText || '',
          };
        `);
        return res.hasPersistentCard &&
          res.hasConnectBtn &&
          res.text.includes('已检测到运行中的本机服务')
          ? res
          : null;
      },
      10_000,
      100,
      'LocalDaemonCard auto-probe ready',
    );
    expect(probeSnapshot.hasPersistentCard).toBe(true);
    expect(probeSnapshot.hasEphemeralCard).toBe(true);
    expect(probeSnapshot.text).toContain('本机服务');
    expect(probeSnapshot.text).toContain('随应用启动与退出');

    await electronApp.page.evalJs(`
      const btn = document.querySelector('[data-slot="connect-local-persistent-btn"]');
      if (!btn) throw new Error('Missing connect-local-persistent-btn');
      btn.click();
    `);

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
        ),
      10_000,
      80,
      'WorkbenchShell after persistent UDS connect',
    );

    const connInfo = await electronApp.page.evalJs<{
      mode: string | null;
      status: string;
      daemonEpoch: string | undefined;
      directCertSha256: string;
      hash: string;
    }>(`
      const state = await window.verdor.getConnectionState();
      const identity = await window.verdor.getIdentity();
      return {
        mode: state.mode,
        status: state.status,
        daemonEpoch: state.handshake?.daemonEpoch,
        directCertSha256: identity.directCertSha256 || '',
        hash: window.location.hash,
      };
    `);

    directCertSha256 = connInfo.directCertSha256;
    expect(connInfo.status).toBe('connected');
    expect(connInfo.mode).toBe('persistent');
    expect(connInfo.daemonEpoch).toBe(persistentDaemonEpoch);
    expect(connInfo.directCertSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(connInfo.hash).toMatch(/^#\/nodes\//);

    // 打开居中悬浮设置大卡片并在 file:// 协议下执行 location.reload() 验证无白屏
    await electronApp.page.evalJs(`
      const settingsBtn =
        document.querySelector('[data-slot="activity-settings"]') ||
        document.querySelector('button[aria-label="偏好与系统设置"]');
      if (!settingsBtn) throw new Error('Missing activity-settings button');
      settingsBtn.click();
    `);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-modal"]'));`,
        ),
      8_000,
      80,
      'SettingsModal mount in Electron',
    );

    await electronApp.page.reload(false);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="workbench-shell"]') || document.querySelector('[data-slot="connection-page"]'));`,
        ),
      15_000,
      80,
      'non-blank route after Electron file:// reload',
    );
    expect(electronApp.page.exceptions).toEqual([]);
  });

  it('launches and disconnects real --ephemeral sidecar and connects via pinned Direct TLS through UI', async () => {
    // 等待上一个用例 reload 后的首帧水合与自动重连收束，再切至 #/connect 并确认本机卡片按钮已挂载
    await waitFor(
      async () =>
        electronApp.page.evalJs<boolean>(`
          if (document.querySelector('[data-slot="connect-local-ephemeral-btn"]')) {
            return true;
          }
          if (document.querySelector('[data-slot="workbench-shell"]')) {
            if (window.location.hash !== '#/connect') {
              window.location.hash = '#/connect';
            }
            return false;
          }
          return false;
        `),
      12_000,
      80,
      'ConnectionPage LocalDaemonCard ephemeral button ready',
    );

    // 1. 拉起并连接随应用模式（ephemeral）实例
    await electronApp.page.evalJs(`
      const ephBtn = document.querySelector('[data-slot="connect-local-ephemeral-btn"]');
      if (!ephBtn) throw new Error('Missing connect-local-ephemeral-btn');
      ephBtn.click();
    `);

    const ephState = await waitFor(
      async () => {
        const s = await electronApp.page.evalJs<{
          status: string;
          mode: string | null;
          ephemeral: boolean;
          daemonEpoch: string;
        }>(`
          const st = await window.verdor.getConnectionState();
          return {
            status: st.status,
            mode: st.mode,
            ephemeral: Boolean(st.handshake?.ephemeral),
            daemonEpoch: st.handshake?.daemonEpoch || '',
          };
        `);
        return s.status === 'connected' && s.mode === 'ephemeral' ? s : null;
      },
      15_000,
      120,
      'ephemeral sidecar connected',
    );
    expect(ephState.ephemeral).toBe(true);
    expect(ephState.daemonEpoch).not.toBe(persistentDaemonEpoch);

    // 优雅断开临时边车并回到连接配置页
    await electronApp.page.evalJs(`await window.verdor.disconnect();`);
    await electronApp.page.evalJs(`window.location.hash = '#/connect';`);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]')) && Array.from(document.querySelectorAll('button')).some((b) => (b.textContent || '').includes('新建远端配置'));`,
        ),
      8_000,
      80,
      'ConnectionPage after ephemeral disconnect',
    );

    // 2. 通过界面表单填写固定 SHA-256 指纹与 Bearer 令牌以 Direct TLS 模式接入
    await electronApp.page.evalJs(`
      const openBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('新建远端配置'),
      );
      if (!openBtn) throw new Error('Missing 新建远端配置 button');
      openBtn.click();
    `);

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="remote-tab-direct_tcp"]'));`,
        ),
      5_000,
      60,
      'TLS 直连 tab button',
    );

    await electronApp.page.evalJs(`
      const tlsTab = document.querySelector('[data-slot="remote-tab-direct_tcp"]');
      if (!tlsTab) throw new Error('Missing remote-tab-direct_tcp tab');
      tlsTab.click();
    `);
    await sleep(80);

    const directAddr = `127.0.0.1:${directPort}`;
    await electronApp.page.evalJs(`
      const setNativeValue = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const addrInput = document.querySelector('input[placeholder="100.64.0.2:7443"]');
      const shaInput = document.querySelector('input[placeholder*="SHA-256"]');
      const tokenInput = document.querySelector('input[type="password"]');
      if (!addrInput || !shaInput || !tokenInput) {
        throw new Error('Missing Direct TLS inputs');
      }
      setNativeValue(addrInput, ${JSON.stringify(directAddr)});
      setNativeValue(shaInput, ${JSON.stringify(directCertSha256)});
      setNativeValue(tokenInput, ${JSON.stringify(directBearerToken)});
    `);

    await electronApp.page.evalJs(`
      const submit = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('保存并连接'),
      );
      if (!submit) throw new Error('Missing 保存并连接 button');
      submit.click();
    `);

    try {
      await waitFor(
        () =>
          electronApp.page.evalJs<boolean>(
            `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
          ),
        8_000,
        80,
        'WorkbenchShell after Direct TLS connect',
      );
    } catch (err) {
      const diag = await electronApp.page.evalJs<{
        hash: string;
        state: unknown;
        bodyText: string;
      }>(`
        return {
          hash: window.location.hash,
          state: await window.verdor.getConnectionState(),
          bodyText: (document.body.innerText || '').slice(0, 1000),
        };
      `);
      console.error('[E2E-DirectTLS-DIAG]', JSON.stringify(diag));
      throw err;
    }

    const tlsState = await electronApp.page.evalJs<{
      status: string;
      mode: string | null;
      daemonEpoch: string;
    }>(`
      const st = await window.verdor.getConnectionState();
      return {
        status: st.status,
        mode: st.mode,
        daemonEpoch: st.handshake?.daemonEpoch || '',
      };
    `);
    expect(tlsState.status).toBe('connected');
    expect(tlsState.mode).toBe('remote');
    expect(tlsState.daemonEpoch).toBe(persistentDaemonEpoch);
    expect(electronApp.page.exceptions).toEqual([]);
  });
});

// ==============================
// Part B：1,000 消息虚拟滚动、GPU 释放、DiffFlipCounter、Git 事件、审批收敛与分栏 Sheet
// ==============================

describe('Wave 4 E2E · Part B: Real Chromium 1,000-Msg Virtual Scroll, GPU Compositor Release, DiffFlipCounter, Git & Approval Convergence', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distRendererDir = path.join(desktopRoot, 'dist/renderer');
  const pureWebShellEntry = path.resolve(__dirname, 'helpers/pure-web-shell.cjs');
  const workspaceRoot = '/workspace/VerdorDesktop';

  const bigSessionId = 'sess-1000-virtual';
  const liveSessionId = 'sess-live-timeline';
  const coldSessionId = 'sess-cold-start-e2e';

  let staticServer: StaticRendererServer;
  let connectServer: MockConnectServer;
  let browser: LaunchedElectronSession;
  let userDataDir = '';
  const sentCommands: Array<Record<string, unknown>> = [];
  let coldStreamResolver: (() => void) | null = null;
  const coldStreamGate = {
    reached: false,
    reset: () => {
      coldStreamGate.reached = false;
      coldStreamResolver = null;
    },
    attach: (resolve: () => void) => {
      coldStreamResolver = resolve;
    },
    release: () => {
      coldStreamResolver?.();
      coldStreamResolver = null;
    },
  };

  beforeAll(async () => {
    staticServer = await startStaticRendererServer(distRendererDir);

    const { sessions, snapshots } = buildPartBConnectFixtures(
      bigSessionId,
      liveSessionId,
      workspaceRoot,
    );

    connectServer = await startMockConnectServer({
      daemonId: 'perf-node-01',
      nodeHostname: 'Perf-Verify-Node',
      workspaceRoot,
      sessions,
      snapshots,
      onSendCommand: (reqBody) => {
        sentCommands.push(reqBody);
        return { accepted: true, ok: true };
      },
      onCreateSessionStream: async (reqBody, res) => {
        const writeFrame = (frame: Record<string, unknown>) => {
          if (!res.writableEnded) {
            res.write(`${JSON.stringify(frame)}\n`);
          }
        };
        writeFrame({
          step: {
            phase: 'project_projection',
            status: 'BOOTSTRAP_STEP_STATUS_RUNNING',
            target: 'workspace',
            detail: '',
            durationMs: '0',
          },
        });
        writeFrame({
          step: {
            phase: 'project_projection',
            status: 'BOOTSTRAP_STEP_STATUS_COMPLETED',
            target: 'VerdorDesktop',
            detail: 'ready',
            durationMs: '18',
          },
        });
        writeFrame({
          step: {
            phase: 'harness_launch',
            status: 'BOOTSTRAP_STEP_STATUS_RUNNING',
            target: 'Bamboo',
            detail: '',
            durationMs: '0',
          },
        });

        coldStreamGate.reached = true;
        await new Promise<void>((resolve) => {
          coldStreamGate.attach(resolve);
        });

        writeFrame({
          step: {
            phase: 'harness_launch',
            status: 'BOOTSTRAP_STEP_STATUS_COMPLETED',
            target: 'Bamboo',
            detail: 'started',
            durationMs: '45',
          },
        });
        writeFrame({
          step: {
            phase: 'acp_handshake',
            status: 'BOOTSTRAP_STEP_STATUS_RUNNING',
            target: 'Bamboo',
            detail: '',
            durationMs: '0',
          },
        });
        writeFrame({
          step: {
            phase: 'acp_handshake',
            status: 'BOOTSTRAP_STEP_STATUS_COMPLETED',
            target: 'Bamboo',
            detail: 'connected',
            durationMs: '22',
          },
        });

        const nowMs = Date.now();
        const createdSession = {
          sessionId: coldSessionId,
          title: '冷启动平滑过渡验收',
          workspaceRoot: String(reqBody.workspaceRoot ?? workspaceRoot),
          effectiveCwd: String(reqBody.workspaceRoot ?? workspaceRoot),
          harnessKind: 'HARNESS_KIND_BAMBOO',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '0',
          createdUnixMs: String(nowMs),
          updatedUnixMs: String(nowMs),
        };
        sessions.push(createdSession);
        snapshots[coldSessionId] = {
          session: createdSession,
          latestSeq: '0',
          messages: [],
          pendingApprovals: [],
        };
        writeFrame({
          ready: {
            session: createdSession,
          },
        });
        if (!res.writableEnded) {
          res.end();
        }
      },
    });

    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-perf-'));
    browser = await launchElectronWithCdp({
      entryPath: pureWebShellEntry,
      userDataDir,
      extraArgs: [
        `--e2e-url=${staticServer.baseUrl}/#/connect`,
        '--e2e-width=1440',
        '--e2e-height=900',
      ],
      urlMatcher: (target) => target.url.startsWith(staticServer.baseUrl),
    });

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      15_000,
      80,
      'ConnectionPage mount for Part B',
    );

    await connectRemoteViaForm(
      browser.page,
      connectServer.baseUrl,
      'perf-token',
      'WorkbenchShell for Part B',
    );

    // 激活窗口焦点以开启完整动效档位，确保后续 GPU 模糊入场与翻牌动画测试生效
    await browser.page.evalJs(`window.dispatchEvent(new Event('focus'));`);
    await sleep(60);
  });

  afterAll(async () => {
    await browser?.close();
    await connectServer?.close();
    await staticServer?.close();
    if (userDataDir && fs.existsSync(userDataDir)) {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it('renders 1,000 history messages via @tanstack/react-virtual (DOM turns << 500), scrolls smoothly without sustained >50ms long tasks, and never replays entrance blur', async () => {
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Array.from(document.querySelectorAll('button')).some((b) => (b.textContent || '').includes('1000条虚拟滚动压测会话'));`,
        ),
      8_000,
      80,
      '1000-msg session in ProjectTree',
    );

    await browser.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('1000条虚拟滚动压测会话'),
      );
      btn?.click();
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="flow-timeline-viewport"][data-virtualized="true"]')) && document.querySelectorAll('[data-slot="flow-timeline-block"] [data-block-kind="user_message"]').length > 0;`,
        ),
      10_000,
      80,
      'FlowTimelineViewport with rendered turns',
    );

    const layoutAndVirtual = await browser.page.evalJs<{
      sessionPageHeight: number;
      timelineHeight: number;
      virtualClientHeight: number;
      virtualScrollHeight: number;
      renderedTurnCount: number;
      composerBottom: number;
      viewportHeight: number;
      enteringCountBeforeScroll: number;
    }>(`
      const sp = document.querySelector('[data-slot="session-chat-page"]');
      const tl = document.querySelector('[data-slot="chat-timeline"]');
      const vl = document.querySelector('[data-slot="flow-timeline-viewport"]');
      const composer = document.querySelector('[data-slot="composer-bar"]');
      return {
        sessionPageHeight: sp ? Math.round(sp.getBoundingClientRect().height) : 0,
        timelineHeight: tl ? Math.round(tl.getBoundingClientRect().height) : 0,
        virtualClientHeight: vl ? vl.clientHeight : 0,
        virtualScrollHeight: vl ? vl.scrollHeight : 0,
        renderedTurnCount: document.querySelectorAll('[data-slot="flow-timeline-block"] [data-block-kind="user_message"]').length,
        composerBottom: composer ? Math.round(composer.getBoundingClientRect().bottom) : 0,
        viewportHeight: window.innerHeight,
        enteringCountBeforeScroll: Array.from(
          document.querySelectorAll('[data-slot="timeline-step"], [data-slot="git-timeline-item"]'),
        ).filter((el) => {
          const cs = getComputedStyle(el);
          return cs.filter !== 'none' || Number.parseFloat(cs.opacity) < 0.99;
        }).length,
      };
    `);

    console.log('[E2E-1000-virtual]', JSON.stringify(layoutAndVirtual));

    // 布局边界：虚拟列表具有受约束可视高度与滚动余量，输入栏始终保持在视口内可见
    expect(layoutAndVirtual.virtualClientHeight).toBeGreaterThan(200);
    expect(layoutAndVirtual.virtualClientHeight).toBeLessThan(layoutAndVirtual.viewportHeight);
    expect(layoutAndVirtual.virtualScrollHeight).toBeGreaterThan(layoutAndVirtual.virtualClientHeight * 5);
    expect(layoutAndVirtual.composerBottom).toBeLessThanOrEqual(layoutAndVirtual.viewportHeight + 2);
    // 虚拟化窗口：500 个轮次（1,000 条消息）仅允许在 DOM 中渲染小窗口
    expect(layoutAndVirtual.renderedTurnCount).toBeGreaterThan(0);
    expect(layoutAndVirtual.renderedTurnCount).toBeLessThan(60);
    // 历史水合数据绝不能重放渐进模糊入场动效
    expect(layoutAndVirtual.enteringCountBeforeScroll).toBe(0);

    const scrollMetrics = await measureVirtualScrollSweep(browser.page);

    console.log('[E2E-1000-scroll]', JSON.stringify(scrollMetrics));

    expect(scrollMetrics.enteringDuringScroll).toBe(0);
    expect(scrollMetrics.maxRenderedTurnsDuringScroll).toBeLessThan(60);
    expect(scrollMetrics.distinctIndicesSeen).toBeGreaterThan(20);
    expect(scrollMetrics.sustainedLongTasksOver50ms).toBeLessThanOrEqual(1);
  });

  it('verifies ActivityTimeline blur entrance + GPU layer release (filter===none, willChange===auto), DiffFlipCounter +N up / -M down, Git events, Approval First-Decision-Wins convergence, and rounded Diff Inspector', async () => {
    await browser.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('实时流式动效与Git审批验收'),
      );
      if (!btn) throw new Error('Missing live session button');
      btn.click();
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return (document.body.innerText || '').includes('请重构传输层并提交推送变更');`,
        ),
      8_000,
      80,
      'live session loaded',
    );

    // 确认前端已建立 WatchSession NDJSON 长流后再推送实时帧
    await waitFor(() => connectServer.hasWatcher(liveSessionId), 8_000, 40, 'WatchSession stream attached');

    await browser.page.evalJs(`window.dispatchEvent(new Event('focus'));`);
    await sleep(120);

    await installE2eMotionObserver(browser.page);

    const now = Date.now();
    const turnId = 'live-turn-2';

    // 阶段 1：推送思考与 edit_file 初始增量（+12 / -3），触发渐进模糊入场
    for (const frame of buildLiveMotionEditFrames(liveSessionId, turnId, now)) {
      connectServer.pushSessionFrame(liveSessionId, frame);
    }

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `const el = document.querySelector('[data-slot="diff-flip-counter"]'); return Boolean(el && (el.textContent || '').includes('+12') && (el.textContent || '').includes('-3'));`,
        ),
      6_000,
      40,
      'initial DiffFlipCounter +12 -3',
    );

    // 等待 ~450ms 入场动画结束并校验合成层属性归位（filter=none, willChange=auto）
    await sleep(550);
    const afterEnterGpu = await browser.page.evalJs<{
      stepCount: number;
      remainingEntering: number;
      nonNoneFilters: string[];
      nonAutoWillChange: string[];
      idleDiffFilters: string[];
      idleDiffWillChange: string[];
    }>(`
      const steps = Array.from(document.querySelectorAll('[data-slot="timeline-step"], [data-slot="git-timeline-item"]'));
      const nonNoneFilters = [];
      const nonAutoWillChange = [];
      let unsettledCount = 0;
      for (const el of steps) {
        const cs = getComputedStyle(el);
        if (cs.filter !== 'none') nonNoneFilters.push(cs.filter);
        if (cs.willChange !== 'auto') nonAutoWillChange.push(cs.willChange);
        if (cs.filter !== 'none' || cs.willChange !== 'auto' || Number.parseFloat(cs.opacity) < 0.99) {
          unsettledCount += 1;
        }
      }
      const flipNums = Array.from(document.querySelectorAll('[data-slot="diff-flip-counter"] .flip-num'));
      return {
        stepCount: steps.length,
        remainingEntering: unsettledCount,
        nonNoneFilters,
        nonAutoWillChange,
        idleDiffFilters: flipNums.map((el) => getComputedStyle(el).filter),
        idleDiffWillChange: flipNums.map((el) => getComputedStyle(el).willChange),
      };
    `);

    expect(afterEnterGpu.stepCount).toBeGreaterThanOrEqual(2);
    expect(afterEnterGpu.remainingEntering).toBe(0);
    expect(afterEnterGpu.nonNoneFilters).toEqual([]);
    expect(afterEnterGpu.nonAutoWillChange).toEqual([]);
    expect(afterEnterGpu.idleDiffFilters.every((f) => f === 'none')).toBe(true);
    expect(afterEnterGpu.idleDiffWillChange.every((w) => w === 'auto')).toBe(true);

    // 阶段 2：推送 toolCallCompleted 更新变更统计至 +18 / -5，触发绿色向上与红色向下翻牌
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '15',
      timestampUnixMs: String(now + 600),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-edit-1',
        toolName: 'edit_file',
        output: '18 insertions(+), 5 deletions(-)',
        isError: false,
        durationMs: '210',
      },
    });

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `const el = document.querySelector('[data-slot="diff-flip-counter"]'); return Boolean(el && (el.textContent || '').includes('+18') && (el.textContent || '').includes('-5'));`,
        ),
      5_000,
      30,
      'updated DiffFlipCounter +18 -5',
    );

    // 等待超过 240ms 翻牌动效周期，确认瞬态节点全部卸载并释放 GPU 图层
    await sleep(420);
    const flipAfterSettle = await browser.page.evalJs<{
      motionLog: Record<string, boolean>;
      transientFlipSlots: number;
      settledFilters: string[];
      settledWillChange: string[];
    }>(`
      const flipSlots = Array.from(document.querySelectorAll('[data-slot="diff-flip-counter"] .flip-slot'));
      const flipNums = Array.from(document.querySelectorAll('[data-slot="diff-flip-counter"] .flip-num'));
      return {
        motionLog: window.__e2eMotionLog,
        transientFlipSlots: flipSlots.filter((slot) => slot.querySelectorAll('.flip-num').length > 1).length,
        settledFilters: flipNums.map((el) => getComputedStyle(el).filter),
        settledWillChange: flipNums.map((el) => getComputedStyle(el).willChange),
      };
    `);

    console.log('[E2E-motion-log]', JSON.stringify(flipAfterSettle));

    expect(flipAfterSettle.motionLog.sawDiffFlipTransition).toBe(true);
    expect(flipAfterSettle.transientFlipSlots).toBe(0);
    expect(flipAfterSettle.settledFilters.every((f) => f === 'none')).toBe(true);
    expect(flipAfterSettle.settledWillChange.every((w) => w === 'auto')).toBe(true);

    // 阶段 3：推送专用 Git 时间线事件（Commit / Push / Switch Repo）并确认动画后释放 GPU 层
    for (const frame of buildLiveGitTimelineFrames(liveSessionId, turnId, now)) {
      connectServer.pushSessionFrame(liveSessionId, frame);
    }

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return document.querySelectorAll('[data-slot="git-timeline-item"]').length === 3;`,
        ),
      6_000,
      60,
      '3 dedicated Git timeline items',
    );

    const gitCheck = await browser.page.evalJs<{
      commitText: string;
      pushText: string;
      switchText: string;
    }>(`
      return {
        commitText: document.querySelector('[data-git-kind="git_commit"]')?.textContent || '',
        pushText: document.querySelector('[data-git-kind="git_push"]')?.textContent || '',
        switchText: document.querySelector('[data-git-kind="git_switch_repo"]')?.textContent || '',
      };
    `);
    expect(gitCheck.commitText).toContain('已提交');
    expect(gitCheck.commitText).toContain('9f4c2a1');
    expect(gitCheck.pushText).toContain('已推送');
    expect(gitCheck.pushText).toContain('2 个提交至');
    expect(gitCheck.pushText).toContain('8c20b1f');
    expect(gitCheck.switchText).toContain('已切换仓库');
    expect(gitCheck.switchText).toContain('VerdorDesktop');
    expect(gitCheck.switchText).toContain('VerdorDocument');

    await sleep(500);
    const gitMotionCheck = await browser.page.evalJs<{
      gitGpuClean: boolean;
      sawTimelineEnter: boolean;
    }>(`
      const items = Array.from(document.querySelectorAll('[data-slot="git-timeline-item"]'));
      const gitGpuClean = items.every((el) => {
        const cs = getComputedStyle(el);
        return cs.filter === 'none' && cs.willChange === 'auto' && Number.parseFloat(cs.opacity) === 1;
      });
      return {
        gitGpuClean,
        sawTimelineEnter: Boolean(window.__e2eMotionLog?.sawTimelineEnter),
      };
    `);
    expect(gitMotionCheck.gitGpuClean).toBe(true);
    expect(gitMotionCheck.sawTimelineEnter).toBe(true);

    // 阶段 4：First-Decision-Wins 审批原位收敛验收
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '22',
      timestampUnixMs: String(now + 1800),
      turnId,
      event: 'approvalRequested',
      approvalRequested: {
        approval: {
          approvalId: 'appr-e2e-fdw',
          sessionId: liveSessionId,
          turnId,
          toolCallId: 'tc-rm-tmp',
          toolName: 'bash',
          inputJson: JSON.stringify({ command: 'pnpm run build' }),
          reason: '需要确认构建命令执行权限',
          supportsRewrite: false,
          createdUnixMs: String(now + 1800),
        },
      },
    });

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="approval-panel"]'));`,
        ),
      6_000,
      50,
      'pending ApprovalDock panel',
    );

    // 模拟远端 VerdorCLI 率先完成授权决策
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '23',
      timestampUnixMs: String(now + 1900),
      turnId,
      event: 'approvalResolved',
      approvalResolved: {
        approvalId: 'appr-e2e-fdw',
        toolCallId: 'tc-rm-tmp',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        updatedInputJson: '',
        reason: 'pnpm run build',
        resolvedByClientId: 'cli-remote-999',
      },
    });

    // 审批面板应在原位收拢为单行已裁决节点
    const resolvedText = await waitFor(
      async () => {
        const res = await browser.page.evalJs<{ hasPanel: boolean; nodeText: string }>(`
          const panel = document.querySelector('[data-slot="approval-panel"]');
          const node = document.querySelector('[data-slot="approval-resolved-node"]');
          return {
            hasPanel: Boolean(panel),
            nodeText: node?.textContent || '',
          };
        `);
        return !res.hasPanel && res.nodeText.includes('已由 VerdorCLI 批准') ? res.nodeText : null;
      },
      3_000,
      40,
      'First-Decision-Wins approval in-place convergence',
    );
    expect(resolvedText).toContain('已由 VerdorCLI 批准');

    // 阶段 5：v2 悬浮工作台纯图标顶栏、Sheet 展开与模糊收敛、点击外部收起与 1-to-2 垂直分栏
    const titleBarAudit = await browser.page.evalJs<{
      hasFilesBtn: boolean;
      hasRightToggleBtn: boolean;
      filesBtnText: string;
      rightToggleBtnText: string;
      darkClass: boolean;
      dataTheme: string | undefined;
    }>(`
      const filesBtn = document.querySelector('[data-slot="title-bar"] button[aria-label="打开文件"]');
      const rightToggleBtn = document.querySelector('[data-slot="title-bar"] button[aria-label="展开右侧面板"], [data-slot="title-bar"] button[aria-label="收起右侧面板"]');
      return {
        hasFilesBtn: Boolean(filesBtn),
        hasRightToggleBtn: Boolean(rightToggleBtn),
        filesBtnText: (filesBtn?.textContent || '').trim(),
        rightToggleBtnText: (rightToggleBtn?.textContent || '').trim(),
        darkClass: document.documentElement.classList.contains('dark'),
        dataTheme: document.documentElement.dataset.theme,
      };
    `);
    expect(titleBarAudit.darkClass).toBe(true);
    expect(titleBarAudit.dataTheme).toBe('dark');
    expect(titleBarAudit.hasFilesBtn).toBe(true);
    expect(titleBarAudit.hasRightToggleBtn).toBe(true);
    // 顶栏右侧操作按钮必须为纯图标呈现，不允许包含可见文字标签
    expect(titleBarAudit.filesBtnText).toBe('');
    expect(titleBarAudit.rightToggleBtnText).toBe('');

    // 点击 DiffFlipCounter 唤起右侧 Git 标签并展开对应文件 Sheet
    await browser.page.evalJs(`
      const counter = document.querySelector('[data-slot="diff-flip-counter"]');
      if (!counter) throw new Error('Missing DiffFlipCounter');
      counter.click();
    `);

    const sheetOpenInfo = await waitFor(
      async () => {
        const info = await browser.page.evalJs<{
          stackOpen: boolean;
          sheetOpen: boolean;
          borderRadius: string;
          width: number;
          viewportWidth: number;
          text: string;
        }>(`
          const stack = document.querySelector('[data-slot="right-side-stack"]');
          const card = document.querySelector('[data-pane-card="0"]');
          if (!stack || !card) {
            return { stackOpen: false, sheetOpen: false, borderRadius: '', width: 0, viewportWidth: window.innerWidth, text: '' };
          }
          return {
            stackOpen: stack.getAttribute('data-right-open') === 'true',
            sheetOpen: card.getAttribute('data-sheet-open') === 'true',
            borderRadius: getComputedStyle(card).borderRadius,
            width: Math.round(card.getBoundingClientRect().width),
            viewportWidth: window.innerWidth,
            text: card.textContent || '',
          };
        `);
        return info.stackOpen && info.sheetOpen && info.text.includes('ChatTimeline.tsx')
          ? info
          : null;
      },
      6_000,
      60,
      'Right Side v2 Sheet open via DiffFlipCounter',
    );
    expect(Number.parseFloat(sheetOpenInfo.borderRadius)).toBeGreaterThanOrEqual(12);
    expect(sheetOpenInfo.width).toBeGreaterThanOrEqual(340);

    // 等待 <= 3.5px 整卡瞬时高斯模糊与 .tx-sheet 展开过渡结束，确认 data-motion-settling 清除、filter 回归 'none' 且 Sheet 完成扩宽
    const settledRightBlur = await waitFor(
      async () => {
        const state = await browser.page.evalJs<{
          isSettling: boolean;
          sheetPhase: string | null;
          filter: string;
          cardWidth: number;
        }>(`
          const card = document.querySelector('[data-pane-card="0"]');
          const body = card?.querySelector('[data-pane-body="0"]');
          if (!card || !body) {
            return { isSettling: true, sheetPhase: null, filter: 'blur(3.5px)', cardWidth: 0 };
          }
          return {
            isSettling: body.getAttribute('data-motion-settling') === 'true',
            sheetPhase: card.getAttribute('data-sheet-phase'),
            filter: getComputedStyle(body).filter,
            cardWidth: Math.round(card.getBoundingClientRect().width),
          };
        `);
        return !state.isSettling &&
          state.filter === 'none' &&
          state.sheetPhase === 'ready' &&
          state.cardWidth > 340
          ? state
          : null;
      },
      3_000,
      50,
      'Right Side Sheet expand & blur convergence to filter === none',
    );
    expect(settledRightBlur.filter).toBe('none');
    expect(settledRightBlur.cardWidth).toBeGreaterThan(340);

    // 在左侧画布触发 mousedown 应自动折叠右侧 Sheet 至紧凑基宽（>= 340px）
    await browser.page.evalJs(`
      const main = document.querySelector('[data-slot="left-side"]');
      if (!main) throw new Error('Missing left-side');
      main.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    `);
    const collapsedSheet = await waitFor(
      async () => {
        const info = await browser.page.evalJs<{ sheetOpen: boolean; styleWidth: number }>(`
          const card = document.querySelector('[data-pane-card="0"]');
          if (!card) return { sheetOpen: true, styleWidth: 0 };
          return {
            sheetOpen: card.getAttribute('data-sheet-open') === 'true',
            styleWidth: Number.parseFloat(card.style.width || '0'),
          };
        `);
        return !info.sheetOpen ? info : null;
      },
      4_000,
      50,
      'Right Side Sheet auto-collapse on outside mousedown',
    );
    expect(collapsedSheet.sheetOpen).toBe(false);
    expect(collapsedSheet.styleWidth).toBeGreaterThanOrEqual(340);

    // 校验顶栏已移除 px 宽度角标与一分二点击按钮，直接展示关闭 RSide 按钮，并通过向下拖拽 Tab 触发上下分栏
    await browser.page.evalJs(`
      if (document.querySelector('[data-pane-card="0"] [data-pane-badge]')) {
        throw new Error('Unexpected data-pane-badge in RSide header');
      }
      if (document.querySelector('[data-pane-card="0"] button[aria-label="上下一分二"]')) {
        throw new Error('Unexpected Rows2 split toggle button in RSide header');
      }
      if (!document.querySelector('[data-pane-card="0"] [data-right-close="true"]')) {
        throw new Error('Missing top-right close RSide button');
      }
      const stack = document.querySelector('[data-slot="right-side-stack"]');
      const tab = document.querySelector('[data-pane-card="0"] [data-tab-id="files"]');
      if (!stack || !tab) throw new Error('Missing RSide stack or draggable files tab');
      const tabRect = tab.getBoundingClientRect();
      const stackRect = stack.getBoundingClientRect();
      const startX = tabRect.left + tabRect.width / 2;
      const startY = tabRect.top + tabRect.height / 2;
      const dropX = stackRect.left + stackRect.width / 2;
      const dropY = stackRect.top + stackRect.height * 0.72;
      tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: startX, clientY: startY }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: dropX, clientY: dropY }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: dropX, clientY: dropY }));
    `);
    const splitReady = await waitFor(
      async () => {
        const info = await browser.page.evalJs<{
          isSplit: boolean;
          hasPane0: boolean;
          hasPane1: boolean;
        }>(`
          const stack = document.querySelector('[data-slot="right-side-stack"]');
          return {
            isSplit: stack?.getAttribute('data-right-split') === 'true',
            hasPane0: Boolean(document.querySelector('[data-pane-card="0"]')),
            hasPane1: Boolean(document.querySelector('[data-pane-card="1"]')),
          };
        `);
        return info.isSplit && info.hasPane0 && info.hasPane1 ? info : null;
      },
      4_000,
      50,
      'Right Side 1-to-2 vertical split',
    );
    expect(splitReady.isSplit).toBe(true);
    expect(splitReady.hasPane0).toBe(true);
    expect(splitReady.hasPane1).toBe(true);

    // 点击下窗格内条目使其铺满全高后再通过纯图标顶栏收起右侧面板
    await browser.page.evalJs(`
      const pane1 = document.querySelector('[data-pane-card="1"]');
      const itemBtn = pane1?.querySelector('[data-pane-body="1"] button[data-file-path], [data-pane-body="1"] button');
      if (itemBtn) itemBtn.click();
    `);
    await sleep(80);

    await browser.page.evalJs(`
      const closeBtn = document.querySelector('[data-slot="title-bar"] button[aria-label="收起右侧面板"]');
      if (!closeBtn) throw new Error('Missing pure-icon PanelRightClose button');
      closeBtn.click();
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return document.querySelector('[data-slot="right-side-stack"]')?.getAttribute('data-right-open') === 'false';`,
        ),
      4_000,
      50,
      'Right Side collapsed via TitleBar toggle',
    );

    await browser.page.evalJs(`window.__e2eObserver?.disconnect();`);
    expect(browser.page.exceptions).toEqual([]);
  });

  it('transitions smoothly from WelcomeStage to ChatTimeline via CreateSessionStream with strict Ready-gate before submitTurn and GPU filter cleanup', async () => {
    sentCommands.length = 0;
    coldStreamGate.reset();

    // 1. 回到 WelcomeStage 新建会话舞台
    await browser.page.evalJs(`
      const newBtn = document.querySelector('[data-slot="sidebar-new-chat"]');
      if (!newBtn) throw new Error('Missing [data-slot="sidebar-new-chat"] button');
      newBtn.click();
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="welcome-stage"][data-bootstrap-phase="idle"]'));`,
        ),
      6_000,
      50,
      'WelcomeStage mounted in idle phase',
    );

    // 2. 录入首条提问并触发发送，使 WelcomeStage 进入 cold-start 流式冷启动态
    await browser.page.evalJs(`
      const editor = document.querySelector('[data-slot="welcome-composer-dock"] [contenteditable="true"]');
      if (!editor) throw new Error('Missing welcome composer editor');
      editor.focus();
      document.execCommand('insertText', false, 'Verify cold start E2E transition');
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `const btn = document.querySelector('[data-slot="composer-send-btn"]'); return Boolean(btn && !btn.hasAttribute('disabled'));`,
        ),
      4_000,
      40,
      'Welcome composer send enabled',
    );

    const beforeSendTop = await browser.page.evalJs<number>(`
      const dock = document.querySelector('[data-slot="welcome-composer-dock"]');
      if (!dock) throw new Error('Missing welcome-composer-dock');
      return dock.getBoundingClientRect().top;
    `);

    await browser.page.evalJs(`
      const btn = document.querySelector('[data-slot="composer-send-btn"]');
      if (!btn) throw new Error('Missing composer-send-btn');
      btn.click();
    `);

    // 3. 在 BootstrapReadyEvent 与 submitTurn 确认到达前，停留在欢迎页原位等待：
    //    不展示 BootstrapTimeline、不提前退场欢迎抬头/起手胶囊、输入舱不位移、保留输入文本、且严格 zero submitTurn 门控
    const duringBootstrap = await waitFor(
      async () => {
        if (!coldStreamGate.reached) return null;
        const state = await browser.page.evalJs<{
          stagePhase: string | null;
          hasCanvas: boolean;
          hasTimeline: boolean;
          hasHero: boolean;
          hasSuggestions: boolean;
          hasWaitingStatus: boolean;
          composerTop: number;
          editorText: string;
          sendDisabled: boolean;
        }>(`
          const stage = document.querySelector('[data-slot="welcome-stage"]');
          const canvas = document.querySelector('[data-slot="welcome-bootstrap-canvas"]');
          const timeline = document.querySelector('[data-slot="bootstrap-timeline"]');
          const hero = document.querySelector('[data-slot="welcome-brand-emblem"]');
          const suggestions = document.querySelector('[data-slot="welcome-suggestions"]');
          const waiting = document.querySelector('[data-slot="welcome-waiting-status"]');
          const dock = document.querySelector('[data-slot="welcome-composer-dock"]');
          const editor = document.querySelector('[data-slot="welcome-composer-dock"] [data-slot="composer-inline-editor"]');
          const sendBtn = document.querySelector('[data-slot="composer-send-btn"]');
          return {
            stagePhase: stage?.getAttribute('data-bootstrap-phase') || null,
            hasCanvas: Boolean(canvas),
            hasTimeline: Boolean(timeline),
            hasHero: Boolean(hero),
            hasSuggestions: Boolean(suggestions),
            hasWaitingStatus: Boolean(waiting),
            composerTop: dock ? dock.getBoundingClientRect().top : -1,
            editorText: (editor?.textContent || '').trim(),
            sendDisabled: Boolean(sendBtn?.hasAttribute('disabled')),
          };
        `);
        return state.stagePhase === 'bootstrapping' && state.hasWaitingStatus ? state : null;
      },
      6_000,
      40,
      'Welcome stage stays centered in waiting state without BootstrapTimeline',
    );

    expect(duringBootstrap.hasCanvas).toBe(false);
    expect(duringBootstrap.hasTimeline).toBe(false);
    expect(duringBootstrap.hasHero).toBe(true);
    expect(duringBootstrap.hasSuggestions).toBe(true);
    expect(Math.abs(duringBootstrap.composerTop - beforeSendTop)).toBeLessThanOrEqual(1);
    expect(duringBootstrap.editorText).toContain('Verify cold start E2E transition');
    expect(duringBootstrap.sendDisabled).toBe(true);
    const preReadySubmits = sentCommands.filter(
      (cmd) => cmd.sessionId === coldSessionId || Boolean(cmd.submitTurn) || cmd.command === 'submitTurn',
    );
    expect(preReadySubmits).toHaveLength(0);

    // 4. 放行 Ready 帧，确认先送达 submitTurn 并完成转场进入 SessionChatPage，且顶部不再展示初始化过程
    coldStreamGate.release();

    await waitFor(
      () =>
        sentCommands.some(
          (cmd) => cmd.sessionId === coldSessionId && (Boolean(cmd.submitTurn) || cmd.command === 'submitTurn'),
        ),
      4_000,
      40,
      'submitTurn delivered strictly after BootstrapReadyEvent',
    );

    const postReady = await waitFor(
      async () => {
        const info = await browser.page.evalJs<{
          hasChatPage: boolean;
          hasBootstrapTimeline: boolean;
          hasToggle: boolean;
          chatText: string;
          composerTop: number;
          composerFilter: string;
        }>(`
          const chatPage = document.querySelector('[data-slot="session-chat-page"]');
          const timeline = document.querySelector('[data-slot="bootstrap-timeline"]');
          const toggle = document.querySelector('[data-slot="bootstrap-summary-toggle"]');
          const composer = document.querySelector('[data-slot="composer-bar"]');
          const composerCs = composer ? getComputedStyle(composer) : null;
          return {
            hasChatPage: Boolean(chatPage),
            hasBootstrapTimeline: Boolean(timeline),
            hasToggle: Boolean(toggle),
            chatText: chatPage?.textContent || '',
            composerTop: composer ? composer.getBoundingClientRect().top : -1,
            composerFilter: composerCs?.filter || '',
          };
        `);
        return info.hasChatPage && info.composerFilter === 'none' ? info : null;
      },
      6_000,
      50,
      'SessionChatPage mounted after confirmed send without bootstrap summary header',
    );

    expect(postReady.hasBootstrapTimeline).toBe(false);
    expect(postReady.hasToggle).toBe(false);
    expect(postReady.chatText).not.toContain('会话初始化完成');
    expect(postReady.composerTop).toBeGreaterThan(beforeSendTop + 80);
    expect(postReady.composerFilter).toBe('none');
    expect(browser.page.exceptions).toEqual([]);
  });
});

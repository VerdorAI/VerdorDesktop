import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  findZephyrDaemonBinary,
  readEndpointRecord,
} from '../../src/main/daemon/locator';
import { resolveZephyrPaths } from '../../src/main/daemon/paths';
import {
  getFreePort,
  launchElectronWithCdp,
  sleep,
  startMockConnectServer,
  startStaticRendererServer,
  waitFor,
  type LaunchedElectronSession,
  type MockConnectServer,
  type StaticRendererServer,
} from './helpers/cdp-electron';

describe('Wave 4 E2E · Part A: Real Electron Production Bundle + Isolated $HOME ZephyrDaemon', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findZephyrDaemonBinary([
      path.resolve(desktopRoot, '../VerdorDaemon/bin/zephyr'),
      path.resolve(desktopRoot, '../ZephyrDaemon/bin/zephyr'),
    ]) ?? '';

  let isolatedHome = '';
  let electronUserDataDir = '';
  let directPort = 0;
  const directBearerToken = 'zephyr-e2e-direct-token-20261202';

  let persistentProc: ChildProcess | null = null;
  let persistentDaemonPid = 0;
  let persistentDaemonEpoch = '';
  let directCertSha256 = '';

  let electronApp: LaunchedElectronSession;

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error(
        'VerdorDaemon/ZephyrDaemon binary not found at ../VerdorDaemon/bin/zephyr or ../ZephyrDaemon/bin/zephyr',
      );
    }
    if (!fs.existsSync(distMainEntry)) {
      throw new Error(`dist/main/index.cjs not found; run pnpm run build first`);
    }

    // Keep isolatedHome under /tmp so <home>/.zephyr/daemon/d-<hosthash>.sock stays < 100 bytes
    isolatedHome = fs.mkdtempSync('/tmp/zd-e2e-');
    fs.chmodSync(isolatedHome, 0o700);
    electronUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-ud-'));

    directPort = await getFreePort();
    const paths = resolveZephyrPaths({ homeDir: isolatedHome });
    fs.mkdirSync(paths.daemonDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(paths.zephyrRootDir, 0o700);
    fs.chmodSync(paths.daemonDir, 0o700);

    const settingsFile = path.join(paths.daemonDir, 'settings.json');
    const authFile = path.join(paths.daemonDir, 'auth.json');
    fs.writeFileSync(
      settingsFile,
      `${JSON.stringify({ direct: { enabled: true, listen_addr: `127.0.0.1:${directPort}` } }, null, 2)}\n`,
      { mode: 0o600 },
    );
    fs.chmodSync(settingsFile, 0o600);

    fs.writeFileSync(
      authFile,
      `${JSON.stringify({ direct: { bearer_token: directBearerToken } }, null, 2)}\n`,
      { mode: 0o600 },
    );
    fs.chmodSync(authFile, 0o600);

    let daemonStderr = '';
    persistentProc = spawn(
      daemonBin,
      ['daemon', '--foreground', '--home', isolatedHome],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, HOME: isolatedHome },
      },
    );
    persistentProc.stderr?.on('data', (chunk: Buffer) => {
      daemonStderr += chunk.toString('utf8');
    });

    const endpoint = await waitFor(
      () => {
        if (persistentProc?.exitCode !== null) {
          throw new Error(
            `Persistent ZephyrDaemon exited early (code=${persistentProc?.exitCode}): ${daemonStderr}`,
          );
        }
        return readEndpointRecord(paths.endpointFile);
      },
      12_000,
      80,
      'isolated ZephyrDaemon endpoint.json',
    );
    persistentDaemonPid = endpoint.pid;
    persistentDaemonEpoch = endpoint.daemon_epoch;

    // Launch real production Electron main bundle (`dist/main/index.cjs`) with isolated HOME & userDataDir
    electronApp = await launchElectronWithCdp({
      entryPath: distMainEntry,
      userDataDir: electronUserDataDir,
      env: {
        HOME: isolatedHome,
        ZEPHYR_DAEMON_BIN: daemonBin,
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

    if (persistentProc && persistentProc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            persistentProc?.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 4_000);
        persistentProc?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          persistentProc?.kill('SIGTERM');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    if (electronUserDataDir && fs.existsSync(electronUserDataDir)) {
      fs.rmSync(electronUserDataDir, { recursive: true, force: true });
    }
    if (isolatedHome && fs.existsSync(isolatedHome)) {
      fs.rmSync(isolatedHome, { recursive: true, force: true });
    }
  });

  it('enforces Electron security sandbox (window.zephyr exposed, require/process/module strictly undefined) and loads file:// bundle cleanly', async () => {
    const sec = await electronApp.page.evalJs<{
      href: string;
      zephyrType: string;
      zephyrHasConnect: boolean;
      zephyrHasProbe: boolean;
      requireType: string;
      processType: string;
      moduleType: string;
      globalBufferType: string;
    }>(`
      return {
        href: window.location.href,
        zephyrType: typeof window.zephyr,
        zephyrHasConnect: typeof window.zephyr?.connect === 'function',
        zephyrHasProbe: typeof window.zephyr?.probeLocalDaemon === 'function',
        requireType: typeof window.require,
        processType: typeof window.process,
        moduleType: typeof window.module,
        globalBufferType: typeof window.Buffer,
      };
    `);

    expect(sec.href).toMatch(/^file:\/\//);
    expect(sec.zephyrType).toBe('object');
    expect(sec.zephyrHasConnect).toBe(true);
    expect(sec.zephyrHasProbe).toBe(true);
    expect(sec.requireType).toBe('undefined');
    expect(sec.processType).toBe('undefined');
    expect(sec.moduleType).toBe('undefined');
    expect(sec.globalBufferType).toBe('undefined');
    expect(electronApp.page.exceptions).toEqual([]);
  });

  it('probes local UDS daemon, connects persistent mode, verifies Hash navigation + reload without white-screen', async () => {
    // Wait until LocalDaemonCard auto-probe reports the isolated persistent daemon as alive
    const probeText = await waitFor(
      async () => {
        const txt = await electronApp.page.evalJs<string>('return document.body.innerText || "";');
        return txt.includes(`PID ${persistentDaemonPid}`) && txt.includes('连接本机') ? txt : null;
      },
      10_000,
      100,
      'LocalDaemonCard auto-probe ready',
    );
    expect(probeText).toContain('本机常驻');
    expect(probeText).toContain('临时试用边车（Ephemeral）');

    // Click 「连接本机」
    await electronApp.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('连接本机'),
      );
      if (!btn) throw new Error('Missing 连接本机 button');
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
      hasPetWidget: boolean;
    }>(`
      const state = await window.zephyr.getConnectionState();
      const identity = await window.zephyr.getIdentity();
      return {
        mode: state.mode,
        status: state.status,
        daemonEpoch: state.handshake?.daemonEpoch,
        directCertSha256: identity.directCertSha256 || '',
        hash: window.location.hash,
        hasPetWidget: Boolean(document.querySelector('button[aria-label^="幽篁灵"]')),
      };
    `);

    directCertSha256 = connInfo.directCertSha256;
    expect(connInfo.status).toBe('connected');
    expect(connInfo.mode).toBe('persistent');
    expect(connInfo.daemonEpoch).toBe(persistentDaemonEpoch);
    expect(connInfo.directCertSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(connInfo.hash).toMatch(/^#\/nodes\//);
    expect(connInfo.hasPetWidget).toBe(true);

    // Navigate to Settings via Hash route and execute location.reload() on file://
    await electronApp.page.evalJs(`
      const settingsBtn = document.querySelector('button[aria-label="偏好与系统设置"]');
      if (!settingsBtn) throw new Error('Missing 偏好与系统设置 button');
      settingsBtn.click();
    `);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-page"]'));`,
        ),
      8_000,
      80,
      'SettingsPage mount in Electron',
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
    // Navigate to #/connect
    await electronApp.page.evalJs(`window.location.hash = '#/connect';`);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      8_000,
      80,
      'ConnectionPage for ephemeral & Direct TLS',
    );

    // 1. Click 「拉起并连接」 on Ephemeral sidecar card
    await electronApp.page.evalJs(`
      const cards = Array.from(document.querySelectorAll('div'));
      const ephBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('拉起并连接'),
      );
      if (!ephBtn) throw new Error('Missing Ephemeral 拉起并连接 button');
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
          const st = await window.zephyr.getConnectionState();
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

    // Disconnect ephemeral sidecar cleanly
    await electronApp.page.evalJs(`await window.zephyr.disconnect();`);
    await electronApp.page.evalJs(`window.location.hash = '#/connect';`);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      8_000,
      80,
      'ConnectionPage after ephemeral disconnect',
    );

    // 2. Connect via Direct TLS (pinned SHA-256 fingerprint + Bearer token) through RemoteNodeCard UI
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
          `return Array.from(document.querySelectorAll('button')).some((b) => (b.textContent || '').includes('Direct TLS'));`,
        ),
      5_000,
      60,
      'Direct TLS tab button',
    );

    await electronApp.page.evalJs(`
      const tlsTab = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Direct TLS'),
      );
      if (!tlsTab) throw new Error('Missing Direct TLS tab');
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
          state: await window.zephyr.getConnectionState(),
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
      const st = await window.zephyr.getConnectionState();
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

// ============================================================================
// Part B: 1,000-Message Virtual Scroll, GPU Compositor Release, DiffFlipCounter,
// Dedicated Git Events, First-Decision-Wins Approval Convergence & Diff Panel
// ============================================================================

function buildThousandMessageSnapshot(sessionId: string, workspaceRoot: string) {
  // 500 turns * 2 messages = 1,000 history messages (including folded code & tool calls)
  const messages: Array<Record<string, unknown>> = [];
  const baseTs = Date.now() - 500 * 5_000;
  for (let i = 0; i < 500; i++) {
    const turnId = `hist-turn-${i + 1}`;
    const ts = String(baseTs + i * 5_000);
    messages.push({
      messageId: `u-msg-${i + 1}`,
      turnId,
      role: 'MESSAGE_ROLE_USER',
      createdUnixMs: ts,
      blocks: [{ block: 'text', text: { text: `历史用户提问 #${i + 1}：核查第 ${i + 1} 批模块变更` } }],
    });

    const assistantBlocks: Array<Record<string, unknown>> = [];
    if (i % 5 === 0) {
      assistantBlocks.push({
        block: 'toolUse',
        toolUse: {
          toolCallId: `hist-tc-${i + 1}`,
          toolName: 'read_file',
          inputJson: JSON.stringify({ file_path: `src/renderer/module_${i + 1}.ts` }),
        },
      });
      assistantBlocks.push({
        block: 'toolResult',
        toolResult: {
          toolCallId: `hist-tc-${i + 1}`,
          toolName: 'read_file',
          output: `export const mod${i + 1} = true;`,
          isError: false,
        },
      });
    }
    assistantBlocks.push({
      block: 'text',
      text: {
        text: `历史助手回复 #${i + 1}：已完成模块 ${i + 1} 核验，所有断言满足 design/0006 约束。`,
      },
    });

    messages.push({
      messageId: `a-msg-${i + 1}`,
      turnId,
      role: 'MESSAGE_ROLE_ASSISTANT',
      createdUnixMs: String(Number(ts) + 1_200),
      blocks: assistantBlocks,
    });
  }

  return {
    session: {
      sessionId,
      title: '1000条虚拟滚动压测会话',
      workspaceRoot,
      effectiveCwd: workspaceRoot,
      harnessKind: 'HARNESS_KIND_BAMBOO',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '1000',
      updatedUnixMs: String(Date.now()),
    },
    latestSeq: '1000',
    messages,
    pendingApprovals: [],
  };
}

describe('Wave 4 E2E · Part B: Real Chromium 1,000-Msg Virtual Scroll, GPU Compositor Release, DiffFlipCounter, Git & Approval Convergence', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distRendererDir = path.join(desktopRoot, 'dist/renderer');
  const pureWebShellEntry = path.resolve(__dirname, 'helpers/pure-web-shell.cjs');
  const workspaceRoot = '/workspace/ZephyrDesktop';

  const bigSessionId = 'sess-1000-virtual';
  const liveSessionId = 'sess-live-timeline';

  let staticServer: StaticRendererServer;
  let connectServer: MockConnectServer;
  let browser: LaunchedElectronSession;
  let userDataDir = '';

  beforeAll(async () => {
    staticServer = await startStaticRendererServer(distRendererDir);

    const sessions = [
      {
        sessionId: bigSessionId,
        title: '1000条虚拟滚动压测会话',
        workspaceRoot,
        effectiveCwd: workspaceRoot,
        harnessKind: 'HARNESS_KIND_BAMBOO',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '1000',
        updatedUnixMs: String(Date.now()),
      },
      {
        sessionId: liveSessionId,
        title: '实时流式动效与Git审批验收',
        workspaceRoot,
        effectiveCwd: workspaceRoot,
        harnessKind: 'HARNESS_KIND_BAMBOO',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '10',
        updatedUnixMs: String(Date.now() - 1_000),
      },
    ];

    const snapshots: Record<string, Record<string, unknown>> = {
      [bigSessionId]: buildThousandMessageSnapshot(bigSessionId, workspaceRoot),
      [liveSessionId]: {
        session: sessions[1],
        latestSeq: '10',
        messages: [
          {
            messageId: 'live-init-u',
            turnId: 'turn-init',
            role: 'MESSAGE_ROLE_USER',
            createdUnixMs: String(Date.now() - 5_000),
            blocks: [{ block: 'text', text: { text: '请重构传输层并提交推送变更' } }],
          },
          {
            messageId: 'live-init-a',
            turnId: 'turn-init',
            role: 'MESSAGE_ROLE_ASSISTANT',
            createdUnixMs: String(Date.now() - 4_000),
            blocks: [{ block: 'text', text: { text: '好的，我先梳理目录结构再逐步执行。' } }],
          },
        ],
        pendingApprovals: [],
      },
    };

    connectServer = await startMockConnectServer({
      daemonId: 'perf-node-01',
      nodeHostname: 'Perf-Verify-Node',
      workspaceRoot,
      sessions,
      snapshots,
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

    // Connect to local Connect server through UI
    await browser.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('新建远端配置'),
      );
      btn?.click();
    `);
    await waitFor(
      () => browser.page.evalJs<boolean>(`return Boolean(document.querySelector('input[type="url"]'));`),
      5_000,
      60,
      'url input',
    );
    await browser.page.evalJs(`
      const setNativeValue = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setNativeValue(document.querySelector('input[type="url"]'), ${JSON.stringify(connectServer.baseUrl)});
      setNativeValue(document.querySelector('input[type="password"]'), 'perf-token');
      const submit = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('保存并连接'),
      );
      submit?.click();
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
        ),
      10_000,
      80,
      'WorkbenchShell for Part B',
    );

    // Ensure window focus + full motion mode for GPU blur entrance & flip tests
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

  it('renders 1,000 history messages via @tanstack/react-virtual (DOM turns << 500), scrolls smoothly without sustained >50ms long tasks, and never replays .tl-entering', async () => {
    // Wait for sidebar project tree to show the 1000-message session and click it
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
          `return Boolean(document.querySelector('[data-slot="virtual-list"]')) && document.querySelectorAll('[data-slot="message-turn"]').length > 0;`,
        ),
      10_000,
      80,
      'VirtualList with rendered turns',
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
      const vl = document.querySelector('[data-slot="virtual-list"]');
      const composer = document.querySelector('[data-slot="composer-bar"]');
      return {
        sessionPageHeight: sp ? Math.round(sp.getBoundingClientRect().height) : 0,
        timelineHeight: tl ? Math.round(tl.getBoundingClientRect().height) : 0,
        virtualClientHeight: vl ? vl.clientHeight : 0,
        virtualScrollHeight: vl ? vl.scrollHeight : 0,
        renderedTurnCount: document.querySelectorAll('[data-slot="message-turn"]').length,
        composerBottom: composer ? Math.round(composer.getBoundingClientRect().bottom) : 0,
        viewportHeight: window.innerHeight,
        enteringCountBeforeScroll: document.querySelectorAll('.tl-entering').length,
      };
    `);

    console.log('[E2E-1000-virtual]', JSON.stringify(layoutAndVirtual));

    // Layout sanity: VirtualList must have a real constrained viewport height & scrollable overflow, Composer visible inside viewport
    expect(layoutAndVirtual.virtualClientHeight).toBeGreaterThan(200);
    expect(layoutAndVirtual.virtualClientHeight).toBeLessThan(layoutAndVirtual.viewportHeight);
    expect(layoutAndVirtual.virtualScrollHeight).toBeGreaterThan(layoutAndVirtual.virtualClientHeight * 5);
    expect(layoutAndVirtual.composerBottom).toBeLessThanOrEqual(layoutAndVirtual.viewportHeight + 2);
    // Virtualization: 500 turns (1,000 messages) must render only a small window in DOM
    expect(layoutAndVirtual.renderedTurnCount).toBeGreaterThan(0);
    expect(layoutAndVirtual.renderedTurnCount).toBeLessThan(60);
    // Hydrated history must never play progressive blur entrance
    expect(layoutAndVirtual.enteringCountBeforeScroll).toBe(0);

    // Perform multi-stop scroll sweep and measure long tasks (>50ms) + .tl-entering non-replay
    const scrollMetrics = await browser.page.evalJs<{
      maxFrameDeltaMs: number;
      sustainedLongTasksOver50ms: number;
      enteringDuringScroll: number;
      maxRenderedTurnsDuringScroll: number;
      distinctIndicesSeen: number;
    }>(`
      const vl = document.querySelector('[data-slot="virtual-list"]');
      const longTaskDurations = [];
      let observer = null;
      if (typeof PerformanceObserver !== 'undefined') {
        try {
          observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              longTaskDurations.push(entry.duration);
            }
          });
          observer.observe({ entryTypes: ['longtask'] });
        } catch {}
      }

      const maxScroll = Math.max(0, vl.scrollHeight - vl.clientHeight);
      const stops = [0, 0.15, 0.35, 0.55, 0.75, 0.9, 1.0, 0.4, 0.05];
      let maxDelta = 0;
      let enteringSeen = 0;
      let maxTurns = 0;
      const indicesSeen = new Set();

      for (const ratio of stops) {
        const t0 = performance.now();
        vl.scrollTop = Math.round(maxScroll * ratio);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const dt = performance.now() - t0;
        if (dt > maxDelta) maxDelta = dt;
        enteringSeen += document.querySelectorAll('.tl-entering').length;
        const turns = document.querySelectorAll('[data-slot="message-turn"]').length;
        if (turns > maxTurns) maxTurns = turns;
        document.querySelectorAll('[data-index]').forEach((el) => {
          indicesSeen.add(el.getAttribute('data-index'));
        });
      }

      observer?.disconnect();
      return {
        maxFrameDeltaMs: Math.round(maxDelta * 10) / 10,
        sustainedLongTasksOver50ms: longTaskDurations.filter((d) => d > 50).length,
        enteringDuringScroll: enteringSeen,
        maxRenderedTurnsDuringScroll: maxTurns,
        distinctIndicesSeen: indicesSeen.size,
      };
    `);

    console.log('[E2E-1000-scroll]', JSON.stringify(scrollMetrics));

    expect(scrollMetrics.enteringDuringScroll).toBe(0);
    expect(scrollMetrics.maxRenderedTurnsDuringScroll).toBeLessThan(60);
    expect(scrollMetrics.distinctIndicesSeen).toBeGreaterThan(20);
    expect(scrollMetrics.sustainedLongTasksOver50ms).toBeLessThanOrEqual(1);
  });

  it('verifies ActivityTimeline blur entrance + GPU layer release (filter===none, willChange===auto), DiffFlipCounter +N up / -M down, Git events, Approval First-Decision-Wins convergence, and rounded Diff Inspector', async () => {
    // Switch to the live streaming session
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

    // Wait until WebConnectAdapter establishes WatchSession stream with server
    await waitFor(() => connectServer.hasWatcher(liveSessionId), 8_000, 40, 'WatchSession stream attached');

    // Ensure full motion mode & focused window
    await browser.page.evalJs(`window.dispatchEvent(new Event('focus'));`);
    await sleep(120);

    // Install a MutationObserver inside Chromium to capture live transient classes (.tl-entering, .anim-up-in, .anim-down-in)
    await browser.page.evalJs(`
      window.__e2eMotionLog = {
        sawTlEntering: false,
        sawFlipUpIn: false,
        sawFlipUpOut: false,
        sawFlipDownIn: false,
        sawFlipDownOut: false,
      };
      const scanClasses = (node) => {
        if (!(node instanceof Element)) return;
        const all = [node, ...node.querySelectorAll('*')];
        for (const el of all) {
          const cl = el.classList;
          if (cl.contains('tl-entering')) window.__e2eMotionLog.sawTlEntering = true;
          if (cl.contains('anim-up-in')) window.__e2eMotionLog.sawFlipUpIn = true;
          if (cl.contains('anim-up-out')) window.__e2eMotionLog.sawFlipUpOut = true;
          if (cl.contains('anim-down-in')) window.__e2eMotionLog.sawFlipDownIn = true;
          if (cl.contains('anim-down-out')) window.__e2eMotionLog.sawFlipDownOut = true;
        }
      };
      window.__e2eObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'attributes' && m.target instanceof Element) {
            scanClasses(m.target);
          }
          for (const added of m.addedNodes) {
            scanClasses(added);
          }
        }
      });
      window.__e2eObserver.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    `);

    const now = Date.now();
    const turnId = 'live-turn-2';

    // 1. Push real-time streaming frames: thinking + edit_file (+12 / -3) -> triggers progressive blur entrance
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '11',
      timestampUnixMs: String(now),
      turnId,
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'u-live-2',
        prompt: '开始执行核心改动并提交推送',
        clientId: 'web-e2e',
        mentions: [],
      },
    });
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '12',
      timestampUnixMs: String(now + 10),
      turnId,
      event: 'thinkingDelta',
      thinkingDelta: { delta: '分析传输层与 Timeline 状态机边界，准备编辑核心文件。' },
    });
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '13',
      timestampUnixMs: String(now + 20),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-edit-1',
        toolName: 'edit_file',
        inputJson: JSON.stringify({
          file_path: 'src/renderer/features/chat-timeline/ChatTimeline.tsx',
        }),
      },
    });
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '14',
      timestampUnixMs: String(now + 30),
      turnId,
      event: 'toolCallDelta',
      toolCallDelta: {
        toolCallId: 'tc-edit-1',
        toolName: 'edit_file',
        outputDelta: '12 insertions(+), 3 deletions(-)\n',
        isStderr: false,
      },
    });

    // Wait for DiffFlipCounter to appear with +12 / -3
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `const el = document.querySelector('[data-slot="diff-flip-counter"]'); return Boolean(el && (el.textContent || '').includes('+12') && (el.textContent || '').includes('-3'));`,
        ),
      6_000,
      40,
      'initial DiffFlipCounter +12 -3',
    );

    // Wait for progressive blur entrance animationend (~450ms) and verify GPU layer release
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
      for (const el of steps) {
        const cs = getComputedStyle(el);
        if (cs.filter !== 'none') nonNoneFilters.push(cs.filter);
        if (cs.willChange !== 'auto') nonAutoWillChange.push(cs.willChange);
      }
      const flipNums = Array.from(document.querySelectorAll('[data-slot="diff-flip-counter"] .flip-num'));
      return {
        stepCount: steps.length,
        remainingEntering: document.querySelectorAll('.tl-entering').length,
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

    // 2. Push toolCallCompleted with updated diff stats (+18 / -5) -> triggers green +N up & red -M down flip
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

    // Wait past 240ms flip duration for crisp idle settlement
    await sleep(420);
    const flipAfterSettle = await browser.page.evalJs<{
      motionLog: Record<string, boolean>;
      activeAnimClasses: number;
      settledFilters: string[];
      settledWillChange: string[];
    }>(`
      const flipNums = Array.from(document.querySelectorAll('[data-slot="diff-flip-counter"] .flip-num'));
      return {
        motionLog: window.__e2eMotionLog,
        activeAnimClasses: document.querySelectorAll('.anim-up-in, .anim-up-out, .anim-down-in, .anim-down-out').length,
        settledFilters: flipNums.map((el) => getComputedStyle(el).filter),
        settledWillChange: flipNums.map((el) => getComputedStyle(el).willChange),
      };
    `);

    console.log('[E2E-motion-log]', JSON.stringify(flipAfterSettle));

    expect(flipAfterSettle.motionLog.sawTlEntering).toBe(true);
    expect(flipAfterSettle.motionLog.sawFlipUpIn).toBe(true);
    expect(flipAfterSettle.motionLog.sawFlipUpOut).toBe(true);
    expect(flipAfterSettle.motionLog.sawFlipDownIn).toBe(true);
    expect(flipAfterSettle.motionLog.sawFlipDownOut).toBe(true);
    expect(flipAfterSettle.activeAnimClasses).toBe(0);
    expect(flipAfterSettle.settledFilters.every((f) => f === 'none')).toBe(true);
    expect(flipAfterSettle.settledWillChange.every((w) => w === 'auto')).toBe(true);

    // 3. Push dedicated Git events: Commit, Push (2 commits), Switch Repo
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '16',
      timestampUnixMs: String(now + 1100),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-git-commit',
        toolName: 'bash',
        inputJson: JSON.stringify({ command: 'git commit -m "feat(desktop): split grpc transport"' }),
      },
    });
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '17',
      timestampUnixMs: String(now + 1120),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-git-commit',
        toolName: 'bash',
        output: '[main 9f4c2a1] feat(desktop): split grpc transport\n 3 files changed, 120 insertions(+), 18 deletions(-)',
        isError: false,
        durationMs: '95',
      },
    });

    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '18',
      timestampUnixMs: String(now + 1150),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-git-push',
        toolName: 'bash',
        inputJson: JSON.stringify({ command: 'git push origin main' }),
      },
    });
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '19',
      timestampUnixMs: String(now + 1170),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-git-push',
        toolName: 'bash',
        output: [
          'To github.com:zephyr/ZephyrDesktop.git',
          '   7d11a0e..9f4c2a1  main -> main',
          '8c20b1f refactor(main): isolate transport pool (4 files)',
          '9f4c2a1 feat(desktop): split grpc transport (3 files)',
        ].join('\n'),
        isError: false,
        durationMs: '320',
      },
    });

    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '20',
      timestampUnixMs: String(now + 1200),
      turnId,
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-git-switch',
        toolName: 'git_switch_repo',
        inputJson: JSON.stringify({
          fromRepo: 'ZephyrDesktop',
          toRepo: 'ZephyrDocument',
          toBranch: 'main',
        }),
      },
    });
    connectServer.pushSessionFrame(liveSessionId, {
      sessionId: liveSessionId,
      seq: '21',
      timestampUnixMs: String(now + 1220),
      turnId,
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-git-switch',
        toolName: 'git_switch_repo',
        output: "Switched to branch 'main'",
        isError: false,
        durationMs: '45',
      },
    });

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
    expect(gitCheck.switchText).toContain('ZephyrDesktop');
    expect(gitCheck.switchText).toContain('ZephyrDocument');

    // Wait for Git items entrance animationend and confirm GPU layer cleanup
    await sleep(500);
    const gitGpuClean = await browser.page.evalJs<boolean>(`
      const items = Array.from(document.querySelectorAll('[data-slot="git-timeline-item"]'));
      return items.every((el) => {
        const cs = getComputedStyle(el);
        return !el.classList.contains('tl-entering') && cs.filter === 'none' && cs.willChange === 'auto';
      });
    `);
    expect(gitGpuClean).toBe(true);

    // 4. Approval First-Decision-Wins in-place convergence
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

    // Remote ZephyrCLI wins First-Decision-Wins arbitration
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

    // Must converge in-place into single-line resolved node within ~250ms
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
        return !res.hasPanel && res.nodeText.includes('已由 ZephyrCLI 批准') ? res.nodeText : null;
      },
      3_000,
      40,
      'First-Decision-Wins approval in-place convergence',
    );
    expect(resolvedText).toContain('已由 ZephyrCLI 批准');

    // 5. v2 Floating Workbench: pure-icon TitleBar, Right Side Sheet expand via DiffFlipCounter,
    //    whole-body blur convergence (filter === 'none'), outside-click collapse, and 1-to-2 split full-height Sheet
    const titleBarAudit = await browser.page.evalJs<{
      hasFilesBtn: boolean;
      hasRightToggleBtn: boolean;
      filesBtnText: string;
      rightToggleBtnText: string;
      darkClass: boolean;
      dataTheme: string | undefined;
    }>(`
      const filesBtn = document.querySelector('[data-slot="title-bar"] button[aria-label="打开文件系统"]');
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
    // TitleBar right-side buttons must be pure Lucide icons with zero visible text labels
    expect(titleBarAudit.filesBtnText).toBe('');
    expect(titleBarAudit.rightToggleBtnText).toBe('');

    // Clicking DiffFlipCounter opens Right Side in Git tab and expands the Sheet for ChatTimeline.tsx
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
    expect(Number.parseFloat(sheetOpenInfo.borderRadius)).toBeGreaterThanOrEqual(16);
    expect(sheetOpenInfo.width).toBeGreaterThanOrEqual(340);

    // Wait for whole-body <= 3.5px Gaussian blur animation to settle to filter === 'none'
    const settledRightBlur = await waitFor(
      async () => {
        const state = await browser.page.evalJs<{
          hasBlurClass: boolean;
          filter: string;
          cardWidth: number;
        }>(`
          const card = document.querySelector('[data-pane-card="0"]');
          const body = card?.querySelector('[data-pane-body="0"]');
          if (!card || !body) return { hasBlurClass: true, filter: 'blur(3.5px)', cardWidth: 0 };
          return {
            hasBlurClass: body.classList.contains('right-blur-enter'),
            filter: getComputedStyle(body).filter,
            cardWidth: Math.round(card.getBoundingClientRect().width),
          };
        `);
        return !state.hasBlurClass && state.filter === 'none' ? state : null;
      },
      3_000,
      50,
      'Right Side blur convergence to filter === none',
    );
    expect(settledRightBlur.filter).toBe('none');
    expect(settledRightBlur.cardWidth).toBeGreaterThan(340);

    // Outside click (mousedown on Left Side canvas) automatically collapses Sheet back to base width (>= 340px)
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

    // Toggle 1-to-2 vertical split (Rows2) and verify 2 independent cards render
    await browser.page.evalJs(`
      const splitBtn = document.querySelector('[data-pane-card="0"] button[title*="一分二"], [data-pane-card="0"] button[aria-label*="一分二"]');
      if (!splitBtn) throw new Error('Missing Rows2 split toggle button');
      splitBtn.click();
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

    // Clicking a file in pane 1 expands pane 1 to full height (top: 0px, height: 100%, zIndex: 25)
    await browser.page.evalJs(`
      const pane1 = document.querySelector('[data-pane-card="1"]');
      const itemBtn = pane1?.querySelector('[data-pane-body="1"] button[data-file-path], [data-pane-body="1"] button');
      if (itemBtn) itemBtn.click();
    `);
    await sleep(80);
    // Collapse Right Side cleanly via pure-icon TitleBar PanelRightClose toggle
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
});

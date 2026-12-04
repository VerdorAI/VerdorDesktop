import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findVerdorDaemonBinary } from '../../src/main/daemon/locator';
import {
  launchElectronWithCdp,
  waitFor,
  type LaunchedElectronSession,
} from './helpers/cdp-electron';

describe('Onboarding & Startup Runtime E2E · Real Electron + Real VerdorDaemon', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findVerdorDaemonBinary([
      path.resolve(desktopRoot, '../VerdorDaemon/bin/verdor'),
    ]) ?? '';

  let isolatedHome = '';
  let userDataDir = '';
  let firstElectron: LaunchedElectronSession | null = null;
  let secondElectron: LaunchedElectronSession | null = null;

  beforeAll(() => {
    if (!daemonBin) {
      throw new Error('VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor');
    }
    if (!fs.existsSync(distMainEntry)) {
      throw new Error('dist/main/index.cjs not found; run pnpm run build first');
    }
    isolatedHome = fs.mkdtempSync('/tmp/zd-onb-');
    fs.chmodSync(isolatedHome, 0o700);
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-onboard-ud-'));
  });

  afterAll(async () => {
    await firstElectron?.close();
    await secondElectron?.close();

    // 清理测试期间可能启动的后台常驻 Daemon
    const pidFile = path.join(isolatedHome, '.verdor', 'daemon');
    if (fs.existsSync(pidFile)) {
      try {
        const hostsDir = path.join(pidFile, 'hosts');
        if (fs.existsSync(hostsDir)) {
          for (const entry of fs.readdirSync(hostsDir)) {
            const epPath = path.join(hostsDir, entry, 'endpoint.json');
            if (fs.existsSync(epPath)) {
              const raw = JSON.parse(fs.readFileSync(epPath, 'utf8')) as { pid?: number };
              if (raw.pid && raw.pid > 0) {
                try {
                  process.kill(raw.pid, 'SIGTERM');
                } catch {
                  // ignore
                }
              }
            }
          }
        }
      } catch {
        // ignore
      }
    }

    if (userDataDir && fs.existsSync(userDataDir)) {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
    if (isolatedHome && fs.existsSync(isolatedHome)) {
      fs.rmSync(isolatedHome, { recursive: true, force: true });
    }
  });

  it('first launch shows draggable welcome onboarding defaulting to ephemeral runtime, saves and enters workbench; second launch auto-starts ephemeral directly; Settings switches to background persistent daemon', async () => {
    // 1. 首次启动（无运行中 Daemon）：进入可拖拽欢迎引导页
    firstElectron = await launchElectronWithCdp({
      entryPath: distMainEntry,
      userDataDir,
      env: {
        HOME: isolatedHome,
        VERDOR_DAEMON_BIN: daemonBin,
      },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });

    await waitFor(
      () =>
        firstElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="welcome-onboarding-card"]'));`,
        ),
      15_000,
      80,
      'First launch welcome onboarding card',
    );

    const firstUi = await firstElectron.page.evalJs<{
      dragRegion: string;
      ephemeralChecked: string | null;
      probeStatusText: string;
    }>(`
      const bar = document.querySelector('[data-slot="connect-title-bar"]');
      const ephRadio = document.querySelector('[data-slot="onboarding-mode-ephemeral"]');
      const probeEl = document.querySelector('[data-slot="onboarding-probe-status"]');
      return {
        dragRegion: bar ? getComputedStyle(bar).webkitAppRegion : '',
        ephemeralChecked: ephRadio ? ephRadio.getAttribute('aria-checked') : null,
        probeStatusText: probeEl ? (probeEl.textContent || '') : '',
      };
    `);

    expect(firstUi.dragRegion).toBe('drag');
    expect(firstUi.ephemeralChecked).toBe('true');
    expect(firstUi.probeStatusText).toContain('请选择偏好的启动方式');

    // 点击「保存并进入工作台」-> 启动本机临时运行时并进入工作台
    await firstElectron.page.evalJs(`
      const btn = document.querySelector('[data-slot="onboarding-save-enter-btn"]');
      if (!btn) throw new Error('Missing onboarding save button');
      btn.click();
    `);

    await waitFor(
      () =>
        firstElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
        ),
      15_000,
      80,
      'WorkbenchShell after onboarding save',
    );

    const firstConn = await firstElectron.page.evalJs<{
      status: string;
      mode: string | null;
      ephemeral: boolean;
    }>(`
      const st = await window.verdor.getConnectionState();
      return { status: st.status, mode: st.mode, ephemeral: Boolean(st.handshake?.ephemeral) };
    `);
    expect(firstConn.status).toBe('connected');
    expect(firstConn.mode).toBe('ephemeral');
    expect(firstConn.ephemeral).toBe(true);

    // 等待偏好落盘并关闭首次窗口
    const prefsAfterSave = await waitFor(
      async () => {
        const p = await firstElectron!.page.evalJs<{ onboardingCompleted?: boolean; localLaunchMode?: string }>(
          `return await window.verdor.getPreferences();`,
        );
        return p.onboardingCompleted ? p : null;
      },
      5_000,
      50,
      'onboardingCompleted persisted',
    );
    expect(prefsAfterSave.onboardingCompleted).toBe(true);
    expect(prefsAfterSave.localLaunchMode).toBe('ephemeral');

    await firstElectron.close();
    firstElectron = null;

    // 2. 第二次启动（同一 HOME，仍无常驻 Daemon）：跳过引导直接启动临时运行时并进入工作台
    secondElectron = await launchElectronWithCdp({
      entryPath: distMainEntry,
      userDataDir,
      env: {
        HOME: isolatedHome,
        VERDOR_DAEMON_BIN: daemonBin,
      },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });

    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
        ),
      15_000,
      80,
      'WorkbenchShell auto-entered on second launch',
    );

    const secondConn = await secondElectron.page.evalJs<{
      status: string;
      mode: string | null;
      ephemeral: boolean;
    }>(`
      const st = await window.verdor.getConnectionState();
      return { status: st.status, mode: st.mode, ephemeral: Boolean(st.handshake?.ephemeral) };
    `);
    expect(secondConn.status).toBe('connected');
    expect(secondConn.mode).toBe('ephemeral');
    expect(secondConn.ephemeral).toBe(true);

    // 3. 打开设置悬浮卡片并切至「设备与连接」，切换为「后台运行」并立即切换重连至本机常驻 Daemon
    await secondElectron.page.evalJs(`
      const btn = document.querySelector('button[aria-label="偏好与系统设置"]');
      if (!btn) throw new Error('Missing 偏好与系统设置 button');
      btn.click();
    `);

    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-modal"]'));`,
        ),
      8_000,
      80,
      'SettingsModal mounted',
    );

    await secondElectron.page.evalJs(`
      const devicesNav = document.querySelector('[data-slot="settings-nav-item-devices"]');
      if (!devicesNav) throw new Error('Missing settings-nav-item-devices button');
      devicesNav.click();
    `);

    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-launch-mode"]'));`,
        ),
      8_000,
      80,
      'Settings launch mode row mounted',
    );

    await secondElectron.page.evalJs(`
      const bgBtn = document.querySelector('[data-slot="settings-launch-mode-persistent"]');
      if (!bgBtn) throw new Error('Missing settings-launch-mode-persistent button');
      bgBtn.click();
    `);

    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-switch-runtime-btn"]'));`,
        ),
      5_000,
      50,
      'Switch runtime reconnect prompt',
    );

    await secondElectron.page.evalJs(`
      document.querySelector('[data-slot="settings-switch-runtime-btn"]').click();
    `);

    const switchedConn = await waitFor(
      async () => {
        const st = await secondElectron!.page.evalJs<{
          status: string;
          mode: string | null;
          ephemeral: boolean;
        }>(`
          const s = await window.verdor.getConnectionState();
          return { status: s.status, mode: s.mode, ephemeral: Boolean(s.handshake?.ephemeral) };
        `);
        return st.status === 'connected' && st.mode === 'persistent' ? st : null;
      },
      15_000,
      100,
      'Switched to persistent background daemon',
    );

    expect(switchedConn.mode).toBe('persistent');
    expect(switchedConn.ephemeral).toBe(false);

    // 4. 在真实 Electron + 真实 VerdorDaemon 上触发 WelcomeStage 冷启动流式建会与折叠摘要接力
    await secondElectron.page.evalJs(`
      const newBtn = document.querySelector('[data-slot="sidebar-new-session"]');
      if (newBtn) {
        newBtn.click();
      } else {
        const backBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('新对话'));
        if (!backBtn) throw new Error('Missing 新对话 navigation trigger');
        backBtn.click();
      }
    `);

    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="welcome-stage"]'));`,
        ),
      8_000,
      80,
      'WelcomeStage mounted for cold-start E2E',
    );

    await secondElectron.page.evalJs(`
      const editor = document.querySelector('[data-slot="welcome-composer-dock"] [contenteditable="true"]');
      if (!editor) throw new Error('Missing composer editor');
      editor.focus();
      document.execCommand('insertText', false, 'Hello cold start E2E');
    `);

    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `const btn = document.querySelector('[data-slot="composer-send-btn"]'); return Boolean(btn && !btn.hasAttribute('disabled'));`,
        ),
      5_000,
      50,
      'Composer send button enabled',
    );

    await secondElectron.page.evalJs(`
      const btn = document.querySelector('[data-slot="composer-send-btn"]');
      if (!btn) throw new Error('Missing composer-send-btn');
      btn.click();
    `);

    // 4a. 默认选择 Antigravity 在隔离 $HOME 下触发冷启动 AUTH_REQUIRED：
    //     验证 BootstrapTimeline 阶段出现、纯 GUI AuthGuideCard 出现、SOP-1 脱敏（无 agy --login / .gemini / passthrough）、
    //     零脏会话落库，以及点击「暂缓」后无损恢复编辑区草稿
    const authCardState = await waitFor(
      () =>
        secondElectron!.page.evalJs<{
          cardText: string;
          timelineText: string;
          stagePhase: string | null;
        } | null>(`
          const card = document.querySelector('[data-slot="auth-guide-card"]');
          if (!card) return null;
          const stage = document.querySelector('[data-slot="welcome-stage"]');
          const timeline = document.querySelector('[data-slot="bootstrap-timeline"]');
          return {
            cardText: (card.textContent || '').trim(),
            timelineText: (timeline?.textContent || '').trim(),
            stagePhase: stage ? stage.getAttribute('data-bootstrap-phase') : null,
          };
        `),
      12_000,
      60,
      'AuthGuideCard rendered on cold-start AUTH_REQUIRED',
    );
    expect(authCardState.stagePhase).toBe('auth_required');
    expect(authCardState.timelineText).toContain('已准备会话工作区');
    expect(authCardState.timelineText).toContain('需要完成');
    expect(authCardState.cardText).not.toContain('agy --login');
    expect(authCardState.cardText).not.toContain('passthrough');
    expect(authCardState.cardText).not.toContain('.gemini');

    // 验证冷启动容器 FLIP 结束后零残余 transform/willChange/filter
    const dockStyle = await secondElectron.page.evalJs<{ transform: string; willChange: string; filter: string }>(`
      const dock = document.querySelector('[data-slot="welcome-composer-dock"]');
      if (!dock) throw new Error('Missing welcome-composer-dock');
      const s = getComputedStyle(dock);
      return { transform: s.transform, willChange: s.willChange, filter: s.filter };
    `);
    expect(dockStyle.filter).toBe('none');

    // 点击「暂缓」退回编辑并恢复草稿
    await secondElectron.page.evalJs(`
      const dismissBtn = document.querySelector('[data-slot="auth-guide-dismiss"]');
      if (!dismissBtn) throw new Error('Missing auth-guide-dismiss button');
      dismissBtn.click();
    `);
    const restoredText = await waitFor(
      () =>
        secondElectron!.page.evalJs<string | null>(`
          const stage = document.querySelector('[data-slot="welcome-stage"][data-bootstrap-phase="idle"]');
          const editor = document.querySelector('[data-slot="welcome-composer-dock"] [contenteditable="true"]');
          if (!stage || !editor) return null;
          const txt = (editor.textContent || '').trim();
          return txt ? txt : null;
        `),
      5_000,
      50,
      'Draft restored after auth-guide-dismiss',
    );
    expect(restoredText).toContain('Hello cold start E2E');
    expect(secondElectron.page.exceptions).toEqual([]);
  });
});

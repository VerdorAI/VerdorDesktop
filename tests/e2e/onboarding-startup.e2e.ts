import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findVerdorDaemonBinary } from '../../src/main/daemon/locator';
import {
  buildSanitizedChildEnv,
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

    // 通过经身份核验的 verdor ctl stop --verdor-home 安全回收测试期间启动的常驻 Daemon
    const targetVerdorRoot =
      secondElectron?.verdorRootDir ??
      firstElectron?.verdorRootDir ??
      (userDataDir ? path.join(userDataDir, 'verdor-runtime') : '');
    if (daemonBin && targetVerdorRoot && fs.existsSync(targetVerdorRoot)) {
      try {
        execFileSync(daemonBin, ['ctl', 'stop', '--verdor-home', targetVerdorRoot], {
          stdio: 'ignore',
          timeout: 5_000,
          env: buildSanitizedChildEnv({ HOME: isolatedHome }),
        });
      } catch {
        // 未运行或已退出时安全忽略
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

    // 3. 等待冷启动 T+560ms 侧栏入场完成后，打开设置悬浮卡片并切至「关于与更新」，切换为「后台运行」并立即切换重连至本机常驻 Daemon
    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="activity-settings"]') || document.querySelector('button[aria-label="偏好与系统设置"]'));`,
        ),
      8_000,
      80,
      'ActivityBar settings button mounted after welcome intro',
    );
    await secondElectron.page.evalJs(`
      const btn =
        document.querySelector('[data-slot="activity-settings"]') ||
        document.querySelector('button[aria-label="偏好与系统设置"]');
      if (!btn) throw new Error('Missing activity-settings button');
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
      const aboutNav = document.querySelector('[data-slot="settings-nav-item-about"]');
      if (!aboutNav) throw new Error('Missing settings-nav-item-about button');
      aboutNav.click();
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

    // 4. 关闭全屏设置弹窗释放焦点陷阱后，触发 WelcomeStage 冷启动流式建会与折叠摘要接力
    await secondElectron.page.evalJs(`
      const closeBtn =
        document.querySelector('[data-slot="settings-modal-close"]') ||
        document.querySelector('[data-slot="settings-modal"] [data-slot="activity-settings"]') ||
        document.querySelector('[data-slot="settings-modal"] [data-slot="activity-home"]');
      if (!closeBtn) throw new Error('Missing settings modal close trigger');
      closeBtn.click();
    `);
    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return !document.querySelector('[data-slot="settings-modal"]');`,
        ),
      5_000,
      50,
      'SettingsModal closed before WelcomeStage cold-start',
    );
    await secondElectron.page.evalJs(`
      const newBtn = document.querySelector('[data-slot="sidebar-new-chat"]');
      if (!newBtn) throw new Error('Missing [data-slot="sidebar-new-chat"] navigation trigger');
      newBtn.click();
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

    // 显式选择 Antigravity：避免宿主机已安装的其他 Harness（如 pi / claude / codex）被默认优先选中，确保稳定覆盖 Antigravity 冷启动 AUTH_REQUIRED 路径
    await waitFor(
      () =>
        secondElectron!.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="welcome-composer-dock"] [data-slot="model-config-trigger"]'));`,
        ),
      8_000,
      80,
      'WelcomeStage model-config-trigger mounted',
    );
    const currentProviderId = await secondElectron.page.evalJs<string | null>(`
      return document.querySelector('[data-slot="welcome-composer-dock"] [data-slot="model-config-trigger"]')?.getAttribute('data-provider-id') ?? null;
    `);
    if (currentProviderId !== 'antigravity') {
      await secondElectron.page.evalJs(`
        const trigger = document.querySelector('[data-slot="welcome-composer-dock"] [data-slot="model-config-trigger"]');
        if (!trigger) throw new Error('Missing model-config-trigger');
        trigger.click();
      `);
      await waitFor(
        () =>
          secondElectron!.page.evalJs<boolean>(
            `return Boolean(document.querySelector('[data-slot="model-config-popover"] [data-slot="provider-option"][data-provider-id="antigravity"]'));`,
          ),
        5_000,
        50,
        'Antigravity provider option in model-config-popover',
      );
      await secondElectron.page.evalJs(`
        const opt = document.querySelector('[data-slot="model-config-popover"] [data-slot="provider-option"][data-provider-id="antigravity"]');
        if (!opt) throw new Error('Missing antigravity provider option');
        opt.click();
      `);
      await waitFor(
        () =>
          secondElectron!.page.evalJs<boolean>(
            `return document.querySelector('[data-slot="welcome-composer-dock"] [data-slot="model-config-trigger"]')?.getAttribute('data-provider-id') === 'antigravity';`,
          ),
        5_000,
        50,
        'Antigravity selected as active provider',
      );
      await secondElectron.page.evalJs(`
        if (document.querySelector('[data-slot="model-config-popover"]')) {
          document.querySelector('[data-slot="welcome-composer-dock"] [data-slot="model-config-trigger"]')?.click();
        }
      `);
    }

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

    // 4a. 选择 Antigravity 在隔离 $HOME 下触发冷启动 AUTH_REQUIRED：
    //     随着 design/0060 启用 deferHarnessOpen 乐观秒入会话，冷启动可能留在欢迎页居中态或在进入 SessionChatPage 后
    //     由延迟激活触发原地 AuthGuideCard；两种路径均须满足无 BootstrapTimeline、SOP-1 脱敏（无 agy --login / .gemini / passthrough）、
    //     容器滤镜归零以及点击「暂缓」后无损保留首条消息内容
    let authCardState: {
      cardText: string;
      hasTimeline: boolean;
      hasHero: boolean;
      hasSessionChatPage: boolean;
      stagePhase: string | null;
    };
    try {
      authCardState = await waitFor(
        () =>
          secondElectron!.page.evalJs<{
            cardText: string;
            hasTimeline: boolean;
            hasHero: boolean;
            hasSessionChatPage: boolean;
            stagePhase: string | null;
          } | null>(`
            const card = document.querySelector('[data-slot="auth-guide-card"]');
            if (!card) return null;
            const stage = document.querySelector('[data-slot="welcome-stage"]');
            const timeline = document.querySelector('[data-slot="bootstrap-timeline"]');
            const hero = document.querySelector('[data-slot="welcome-brand-emblem"]');
            const sessionPage = document.querySelector('[data-slot="session-chat-page"]');
            return {
              cardText: (card.textContent || '').trim(),
              hasTimeline: Boolean(timeline),
              hasHero: Boolean(hero),
              hasSessionChatPage: Boolean(sessionPage),
              stagePhase: stage ? stage.getAttribute('data-bootstrap-phase') : null,
            };
          `),
        12_000,
        60,
        'AuthGuideCard rendered on cold-start AUTH_REQUIRED',
      );
    } catch (err) {
      const diag = await secondElectron.page.evalJs<unknown>(`
        const stage = document.querySelector('[data-slot="welcome-stage"]');
        const dock = document.querySelector('[data-slot="welcome-composer-dock"]');
        const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map((el) => (el.textContent || '').trim());
        return {
          hash: window.location.hash,
          stagePhase: stage ? stage.getAttribute('data-bootstrap-phase') : null,
          hasChatTimeline: Boolean(document.querySelector('[data-slot="chat-timeline"]')),
          dockText: dock ? (dock.textContent || '').trim().slice(0, 300) : '',
          alerts,
          bodySnippet: (document.body.innerText || '').trim().slice(0, 500),
        };
      `);
      throw new Error(`${err instanceof Error ? err.message : String(err)} | diag=${JSON.stringify(diag)}`);
    }
    expect(authCardState.hasTimeline).toBe(false);
    if (authCardState.stagePhase !== null) {
      expect(authCardState.stagePhase).toBe('auth_required');
      expect(authCardState.hasHero).toBe(true);
    } else {
      expect(authCardState.hasSessionChatPage).toBe(true);
    }
    expect(authCardState.cardText).not.toContain('agy --login');
    expect(authCardState.cardText).not.toContain('passthrough');
    expect(authCardState.cardText).not.toContain('.gemini');

    // 验证冷启动容器 FLIP 结束后零残余 transform/willChange/filter
    const dockStyle = await secondElectron.page.evalJs<{ transform: string; willChange: string; filter: string }>(`
      const dock =
        document.querySelector('[data-slot="welcome-composer-dock"]') ||
        document.querySelector('[data-slot="composer-bar"]');
      if (!dock) throw new Error('Missing welcome-composer-dock or composer-bar');
      const s = getComputedStyle(dock);
      return { transform: s.transform, willChange: s.willChange, filter: s.filter };
    `);
    expect(dockStyle.filter).toBe('none');

    // 点击「暂缓」收起授权引导卡，并验证草稿或乐观首轮内容完整保留
    await secondElectron.page.evalJs(`
      const dismissBtn = document.querySelector('[data-slot="auth-guide-dismiss"]');
      if (!dismissBtn) throw new Error('Missing auth-guide-dismiss button');
      dismissBtn.click();
    `);
    const preservedText = await waitFor(
      () =>
        secondElectron!.page.evalJs<string | null>(`
          if (document.querySelector('[data-slot="auth-guide-card"]')) return null;
          const welcomeStage = document.querySelector('[data-slot="welcome-stage"][data-bootstrap-phase="idle"]');
          if (welcomeStage) {
            const editor = document.querySelector('[data-slot="welcome-composer-dock"] [contenteditable="true"]');
            const txt = (editor?.textContent || '').trim();
            return txt ? txt : null;
          }
          if (document.querySelector('[data-slot="timeline-async-blank"]')) return null;
          const timeline = document.querySelector('[data-slot="chat-timeline"]');
          const chatText = (timeline?.textContent || '').trim();
          return chatText ? chatText : null;
        `),
      5_000,
      50,
      'AuthGuideCard dismissed and user prompt preserved',
    );
    expect(preservedText).toContain('Hello cold start E2E');
    expect(secondElectron.page.exceptions).toEqual([]);
  });
});

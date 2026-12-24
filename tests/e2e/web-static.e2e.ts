import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
import { chooseCommand, startBrowserFixture, submitBrowserUrl, waitInPage } from './helpers/right-side-actions';
import { connectRemoteViaForm } from './helpers/smoke-actions';

describe('Wave 4 E2E · Pure Static Web Dual-Mode Deployment (dist/renderer/)', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distRendererDir = path.join(desktopRoot, 'dist/renderer');
  const pureWebShellEntry = path.resolve(__dirname, 'helpers/pure-web-shell.cjs');

  let staticServer: StaticRendererServer;
  let connectServer: MockConnectServer;
  let browser: LaunchedElectronSession;
  let userDataDir = '';

  beforeAll(async () => {
    staticServer = await startStaticRendererServer(distRendererDir);
    connectServer = await startMockConnectServer({
      daemonId: 'web-static-node-01',
      nodeHostname: 'WebStatic-Connect-Node',
      workspaceRoot: '/workspace/VerdorDesktop',
    });

    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-web-'));
    browser = await launchElectronWithCdp({
      entryPath: pureWebShellEntry,
      userDataDir,
      extraArgs: [
        `--e2e-url=${staticServer.baseUrl}/#/connect`,
        '--e2e-width=1024',
        '--e2e-height=680',
      ],
      urlMatcher: (target) => target.url.startsWith(staticServer.baseUrl),
    });

    // 等待 ConnectionPage 在真实无 preload Chromium 中挂载完成
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      15_000,
      80,
      '[data-slot="connection-page"] mount',
    );
  });

  afterAll(async () => {
    await browser?.close();
    await connectServer?.close();
    await staticServer?.close();
    if (userDataDir && fs.existsSync(userDataDir)) {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it('serves index.html and all ./assets/* with HTTP 200 and zero root-absolute /assets/ references', () => {
    const indexHtml = fs.readFileSync(path.join(distRendererDir, 'index.html'), 'utf8');
    expect(indexHtml).toContain('./assets/');
    expect(indexHtml).not.toMatch(/(?:src|href)=["']\/assets\//);

    // 启动期间 Chromium 请求的每一个静态资源都必须返回 HTTP 200
    expect(staticServer.requests.length).toBeGreaterThanOrEqual(3);
    const failedRequests = staticServer.requests.filter((r) => r.statusCode !== 200);
    expect(failedRequests).toEqual([]);
    expect(staticServer.requests.some((r) => r.url === '/')).toBe(true);
    expect(staticServer.requests.some((r) => r.url.startsWith('/assets/'))).toBe(true);
  });

  it('boots cleanly with window.verdor === undefined, 0 uncaught errors, honest Web banner, and hidden local/sidecar cards', async () => {
    const snapshot = await browser.page.evalJs<{
      verdorType: string;
      requireType: string;
      processType: string;
      hash: string;
      bodyText: string;
      hasWebBanner: boolean;
      hasLocalUdsCard: boolean;
      hasEphemeralCard: boolean;
    }>(`
      const text = document.body.innerText || '';
      const notice = document.querySelector('[data-slot="web-runtime-notice"]');
      return {
        verdorType: typeof window.verdor,
        requireType: typeof window.require,
        processType: typeof window.process,
        hash: window.location.hash,
        bodyText: text,
        hasWebBanner: Boolean(notice && (notice.textContent || '').includes('网页端暂不支持直接启动本机服务')),
        hasLocalUdsCard: Boolean(document.querySelector('[data-slot="local-daemon-persistent-card"]')),
        hasEphemeralCard: Boolean(document.querySelector('[data-slot="local-daemon-ephemeral-card"]')),
      };
    `);

    expect(snapshot.verdorType).toBe('undefined');
    expect(snapshot.requireType).toBe('undefined');
    expect(snapshot.processType).toBe('undefined');
    expect(snapshot.hash).toBe('#/connect');
    expect(snapshot.hasWebBanner).toBe(true);
    expect(snapshot.hasLocalUdsCard).toBe(false);
    expect(snapshot.hasEphemeralCard).toBe(false);

    // 确认零未捕获异常且控制台无 window.verdor 相关报错
    expect(browser.page.exceptions).toEqual([]);
    const verdorUndefinedErrors = browser.page.consoleEntries.filter(
      (e) =>
        e.type === 'error' &&
        /verdor.*undefined|cannot read properties of undefined/i.test(e.text),
    );
    expect(verdorUndefinedErrors).toEqual([]);
  });

  it('enforces Web route guards (#/connect?mode=local -> remote, disconnected #/nodes/:id -> /connect) and has zero horizontal overflow at 1024x680', async () => {
    // 1. 校验最小桌面视口 1024x680 下连接页无横向溢出
    await browser.page.setViewport(1024, 680);
    await sleep(100);
    const overflowConnect = await browser.page.evalJs<{
      scrollWidth: number;
      innerWidth: number;
      innerHeight: number;
    }>(`
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      };
    `);
    expect(overflowConnect.innerWidth).toBe(1024);
    expect(overflowConnect.scrollWidth).toBeLessThanOrEqual(overflowConnect.innerWidth);

    // 2. 纯 Web 运行态下访问 #/connect?mode=local 必须自动回退为 mode=remote
    await browser.page.evalJs(`window.location.hash = '#/connect?mode=local';`);
    const fallbackHash = await waitFor(
      async () => {
        const h = await browser.page.evalJs<string>('return window.location.hash;');
        return h.includes('mode=remote') ? h : null;
      },
      6_000,
      80,
      'Web #/connect?mode=local fallback to remote',
    );
    expect(fallbackHash).toContain('mode=remote');

    // 3. 纯 Web 运行态下未连接时直接访问工作台节点路由 #/nodes/... 必须重定向回 /connect
    await browser.page.evalJs(`window.location.hash = '#/nodes/unconnected-web-node';`);
    const guardedRedirectHash = await waitFor(
      async () => {
        const h = await browser.page.evalJs<string>('return window.location.hash;');
        return h.startsWith('#/connect') ? h : null;
      },
      6_000,
      80,
      'Web disconnected #/nodes/:id redirect to /connect',
    );
    expect(guardedRedirectHash).toMatch(/^#\/connect/);

    // 4. 在 #/connect 路由执行硬刷新不得白屏
    await browser.page.reload(true);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      15_000,
      80,
      'connection-page after reload',
    );
    expect(browser.page.exceptions).toEqual([]);
  });

  it('connects over Connect-Web, navigates via Hash routes + reload without white-screen, switches Light/Dark themes and reduced/off motionMode', async () => {
    // 0. 显式复位至连接页，防止跨用例共享页面残留路由干扰
    await browser.page.evalJs(`window.location.hash = '#/connect';`);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        ),
      10_000,
      80,
      'connection-page before Connect-Web form',
    );

    // 1. 通过远端配置表单连接到本地模拟 Connect-Web 服务并进入工作台
    await connectRemoteViaForm(
      browser.page,
      connectServer.baseUrl,
      'web-e2e-bearer-token',
      'WorkbenchShell after Connect-Web handshake',
    );

    // 确认 1024x680 下的工作台无横向溢出，且 Web 态回收 macOS 红绿灯左侧留白
    const overflowWorkbench = await browser.page.evalJs<{
      scrollWidth: number;
      innerWidth: number;
      hash: string;
      sidebarHeaderPaddingLeft: string;
    }>(`
      const sidebar = document.querySelector('[data-slot="sidebar-panel"]');
      const brandWrap = sidebar ? sidebar.querySelector('[data-slot="sidebar-brand"]') : null;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        hash: window.location.hash,
        sidebarHeaderPaddingLeft: brandWrap ? getComputedStyle(brandWrap).paddingLeft : 'missing',
      };
    `);
    expect(overflowWorkbench.hash).toContain('#/nodes/web-static-node-01');
    expect(overflowWorkbench.scrollWidth).toBeLessThanOrEqual(overflowWorkbench.innerWidth);
    expect(overflowWorkbench.sidebarHeaderPaddingLeft).toBe('0px');

    // 2. 通过侧栏设置按钮打开居中悬浮设置大卡片
    await browser.page.evalJs(`
      const settingsBtn =
        document.querySelector('[data-slot="activity-settings"]') ||
        document.querySelector('button[aria-label="偏好与系统设置"]');
      if (!settingsBtn) throw new Error('Missing activity-settings button');
      settingsBtn.click();
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-modal"]'));`,
        ),
      8_000,
      80,
      'SettingsModal mount',
    );

    // 派发 focus 确保窗口可见状态活跃，使 html[data-motion] 准确反映用户动效档位
    await browser.page.evalJs(`window.dispatchEvent(new Event('focus'));`);
    await sleep(60);

    // 3. 切换「日和浅色」(#faf9f5) 与「墨竹暗色」(#141518) 主题并校验 CSS 变量
    await browser.page.evalJs(`
      const lightBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').trim() === '日和浅色',
      );
      if (!lightBtn) throw new Error('Missing 日和浅色 button');
      lightBtn.click();
    `);
    await sleep(60);
    const lightCheck = await browser.page.evalJs<{
      dataTheme: string | undefined;
      hasDarkClass: boolean;
      bgVar: string;
      bodyBg: string;
    }>(`
      const rootStyle = getComputedStyle(document.documentElement);
      return {
        dataTheme: document.documentElement.dataset.theme,
        hasDarkClass: document.documentElement.classList.contains('dark'),
        bgVar: rootStyle.getPropertyValue('--background').trim().toLowerCase(),
        bodyBg: getComputedStyle(document.body).backgroundColor,
      };
    `);
    expect(lightCheck.dataTheme).toBe('light');
    expect(lightCheck.hasDarkClass).toBe(false);
    expect(lightCheck.bgVar).toBe('#faf9f5');
    expect(lightCheck.bodyBg).toBe('rgb(250, 249, 245)');

    await browser.page.evalJs(`
      const darkBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').trim() === '墨竹暗色',
      );
      if (!darkBtn) throw new Error('Missing 墨竹暗色 button');
      darkBtn.click();
    `);
    await sleep(60);
    const darkCheck = await browser.page.evalJs<{
      dataTheme: string | undefined;
      hasDarkClass: boolean;
      bgVar: string;
      bodyBg: string;
    }>(`
      const rootStyle = getComputedStyle(document.documentElement);
      return {
        dataTheme: document.documentElement.dataset.theme,
        hasDarkClass: document.documentElement.classList.contains('dark'),
        bgVar: rootStyle.getPropertyValue('--background').trim().toLowerCase(),
        bodyBg: getComputedStyle(document.body).backgroundColor,
      };
    `);
    expect(darkCheck.dataTheme).toBe('dark');
    expect(darkCheck.hasDarkClass).toBe(true);
    expect(darkCheck.bgVar).toBe('#141518');
    expect(darkCheck.bodyBg).toBe('rgb(20, 21, 24)');

    // 4. 切换动效模式至 reduced 与 off，并校验实际计算样式收敛至无动画/无滤镜
    await browser.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').trim() === '精简',
      );
      if (!btn) throw new Error('Missing 精简 button');
      btn.click();
    `);
    await sleep(60);
    const reducedCheck = await browser.page.evalJs<{
      dataMotion: string | undefined;
      motionMs: string;
    }>(`
      return {
        dataMotion: document.documentElement.dataset.motion,
        motionMs: getComputedStyle(document.documentElement).getPropertyValue('--motion-ms').trim(),
      };
    `);
    expect(reducedCheck.dataMotion).toBe('reduced');
    expect(reducedCheck.motionMs).toBe('80ms');

    await browser.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').trim() === '关闭',
      );
      if (!btn) throw new Error('Missing 关闭 button');
      btn.click();
    `);
    await sleep(60);
    const offCheck = await browser.page.evalJs<{
      dataMotion: string | undefined;
      transitionDuration: string;
      animationDuration: string;
      opacity: string;
      filter: string;
    }>(`
      const probe = document.createElement('div');
      probe.className = 'tx-fast';
      probe.style.animation = 'verdor-spin 1s linear infinite';
      document.body.appendChild(probe);
      const cs = getComputedStyle(probe);
      const result = {
        dataMotion: document.documentElement.dataset.motion,
        transitionDuration: cs.transitionDuration,
        animationDuration: cs.animationDuration,
        opacity: cs.opacity,
        filter: cs.filter,
      };
      probe.remove();
      return result;
    `);
    expect(offCheck.dataMotion).toBe('off');
    const parsedDurationSec = Number.parseFloat(offCheck.transitionDuration);
    const parsedAnimDurationSec = Number.parseFloat(offCheck.animationDuration);
    expect(Number.isFinite(parsedDurationSec)).toBe(true);
    expect(Number.isFinite(parsedAnimDurationSec)).toBe(true);
    // 0.01ms 在 Chromium 中计算为 1e-05s
    expect(parsedDurationSec).toBeLessThanOrEqual(0.001);
    expect(parsedAnimDurationSec).toBeLessThanOrEqual(0.001);
    expect(offCheck.opacity).toBe('1');
    expect(offCheck.filter).toBe('none');

    // 5. Hash 路由刷新后由于 Web 内存令牌被重置，应平滑重定向至 #/connect 且不白屏
    await browser.page.reload(false);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]') || document.querySelector('[data-slot="workbench-shell"]'));`,
        ),
      15_000,
      80,
      'non-blank route after reload',
    );
    expect(browser.page.exceptions).toEqual([]);
  });
  it('loads a sandboxed iframe preview without accessing the Electron preload bridge', async () => {
    const fixture = await startBrowserFixture();
    try {
      await browser.page.evalJs("window.location.hash = '#/connect';");
      await waitInPage(browser.page, 'document.querySelector(\'[data-slot="connection-page"]\')', 'Web 连接页');
      await connectRemoteViaForm(browser.page, connectServer.baseUrl, 'web-e2e-bearer-token', 'Web 浏览器预览工作台');
      await browser.page.evalJs(`
        const base = window.location.hash.replace(/\\/?$/, '');
        window.location.hash = base.includes('/sessions/') ? base : (base + '/sessions/web-preview-session');
      `);
      await waitInPage(browser.page, 'window.location.hash.includes("/sessions/")', '进入对话路由以启用右侧协作面板');
      await chooseCommand(browser.page, '打开 浏览器');
      await submitBrowserUrl(browser.page, fixture.url);
      const iframe = 'document.querySelector(\'[data-slot="right-browser-iframe"]\')';
      await waitInPage(browser.page, iframe + ' && document.querySelector(\'[aria-label="刷新页面"]\')', 'iframe 加载完成');
      const preview = await browser.page.evalJs<{ src: string; sandboxed: boolean; verdor: string }>(
        'const frame = ' + iframe + '; return { src: frame.src, sandboxed: frame.hasAttribute("sandbox"), verdor: typeof window.verdor };',
      );
      expect(preview).toEqual({ src: fixture.url, sandboxed: true, verdor: 'undefined' });
      expect(browser.page.exceptions).toEqual([]);
      expect(browser.page.consoleEntries.filter(({ type, text }) =>
        type === 'error' && /verdor.*undefined|cannot read properties of undefined/i.test(text),
      )).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

});

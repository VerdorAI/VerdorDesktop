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
      workspaceRoot: '/workspace/ZephyrDesktop',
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

    // Wait for ConnectionPage to mount inside real Chromium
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

    // Every static asset requested by Chromium while booting dist/renderer/ must be HTTP 200
    expect(staticServer.requests.length).toBeGreaterThanOrEqual(3);
    const failedRequests = staticServer.requests.filter((r) => r.statusCode !== 200);
    expect(failedRequests).toEqual([]);
    expect(staticServer.requests.some((r) => r.url === '/')).toBe(true);
    expect(staticServer.requests.some((r) => r.url.startsWith('/assets/'))).toBe(true);
  });

  it('boots cleanly with window.zephyr === undefined, 0 uncaught errors, honest Web banner, and hidden local/sidecar cards', async () => {
    const snapshot = await browser.page.evalJs<{
      zephyrType: string;
      requireType: string;
      processType: string;
      hash: string;
      bodyText: string;
      hasWebBanner: boolean;
      hasLocalUdsCard: boolean;
      hasEphemeralCard: boolean;
    }>(`
      const text = document.body.innerText || '';
      const statusBanner = Array.from(document.querySelectorAll('[role="status"]'))
        .map((el) => el.textContent || '')
        .join('\\n');
      return {
        zephyrType: typeof window.zephyr,
        requireType: typeof window.require,
        processType: typeof window.process,
        hash: window.location.hash,
        bodyText: text,
        hasWebBanner: statusBanner.includes('纯静态 Web 运行态') && statusBanner.includes('PlatformCapabilities'),
        hasLocalUdsCard: text.includes('本机常驻') || text.includes('local_uds'),
        hasEphemeralCard: text.includes('临时试用边车（Ephemeral）') || text.includes('zephyr daemon --ephemeral'),
      };
    `);

    expect(snapshot.zephyrType).toBe('undefined');
    expect(snapshot.requireType).toBe('undefined');
    expect(snapshot.processType).toBe('undefined');
    expect(snapshot.hash).toBe('#/connect');
    expect(snapshot.hasWebBanner).toBe(true);
    expect(snapshot.hasLocalUdsCard).toBe(false);
    expect(snapshot.hasEphemeralCard).toBe(false);

    // Zero uncaught page exceptions and zero window.zephyr errors in console
    expect(browser.page.exceptions).toEqual([]);
    const zephyrUndefinedErrors = browser.page.consoleEntries.filter(
      (e) =>
        e.type === 'error' &&
        /zephyr.*undefined|cannot read properties of undefined/i.test(e.text),
    );
    expect(zephyrUndefinedErrors).toEqual([]);
  });

  it('enforces Web route guards (#/connect?mode=local -> remote, #/overlay/pet -> /connect) and has zero horizontal overflow at 1024x680', async () => {
    // 1. Check minimum viewport 1024x680 overflow on #/connect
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

    // 2. Navigating to #/connect?mode=local must fallback to mode=remote in Web runtime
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

    // 3. Navigating to #/overlay/pet in Web runtime must redirect back to /connect
    await browser.page.evalJs(`window.location.hash = '#/overlay/pet';`);
    const petRedirectHash = await waitFor(
      async () => {
        const h = await browser.page.evalJs<string>('return window.location.hash;');
        return h.startsWith('#/connect') ? h : null;
      },
      6_000,
      80,
      'Web #/overlay/pet redirect',
    );
    expect(petRedirectHash).toMatch(/^#\/connect/);

    // 4. Reload at #/connect must NOT white-screen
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
    // 1. Open remote form and connect to local mock Connect-Web endpoint
    await browser.page.evalJs(`
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('新建远端配置'),
      );
      if (!btn) throw new Error('Missing 新建远端配置 button');
      btn.click();
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('input[type="url"]'));`,
        ),
      5_000,
      60,
      'Connect HTTPS url input',
    );

    const connectUrl = connectServer.baseUrl;
    await browser.page.evalJs(`
      const setNativeValue = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const urlInput = document.querySelector('input[type="url"]');
      const tokenInput = document.querySelector('input[type="password"]');
      if (!urlInput || !tokenInput) throw new Error('Missing Connect form inputs');
      setNativeValue(urlInput, ${JSON.stringify(connectUrl)});
      setNativeValue(tokenInput, 'web-e2e-bearer-token');
    `);

    await browser.page.evalJs(`
      const submit = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('保存并连接'),
      );
      if (!submit) throw new Error('Missing 保存并连接 button');
      submit.click();
    `);

    // Wait for Hash navigation into WorkbenchShell (`/nodes/web-static-node-01`)
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="workbench-shell"]'));`,
        ),
      10_000,
      80,
      'WorkbenchShell after Connect-Web handshake',
    );

    // Ensure 1024x680 WorkbenchShell has zero horizontal overflow & macOS traffic-light spacer is reclaimed in Web
    const overflowWorkbench = await browser.page.evalJs<{
      scrollWidth: number;
      innerWidth: number;
      hash: string;
      sidebarHeaderPaddingLeft: string;
    }>(`
      const sidebar = document.querySelector('[data-slot="sidebar-panel"]');
      const brandWrap = sidebar ? sidebar.querySelector('button[title="回到幽篁首页"]')?.parentElement : null;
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

    // 2. Navigate to Settings via Sidebar button
    await browser.page.evalJs(`
      const settingsBtn = document.querySelector('button[aria-label="偏好与系统设置"]');
      if (!settingsBtn) throw new Error('Missing 偏好与系统设置 button');
      settingsBtn.click();
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="settings-page"]'));`,
        ),
      8_000,
      80,
      'SettingsPage mount',
    );

    // Ensure window visibility is active so html[data-motion] reflects user's chosen motionMode
    await browser.page.evalJs(`window.dispatchEvent(new Event('focus'));`);
    await sleep(60);

    // 3. Switch theme to Light (#faf9f5) and Dark (#1f1f1d)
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
    expect(darkCheck.bgVar).toBe('#1f1f1d');
    expect(darkCheck.bodyBg).toBe('rgb(31, 31, 29)');

    // 4. Switch motionMode -> reduced -> off and verify computed CSS convergence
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
      tlEnteringAnim: string;
      tlEnteringOpacity: string;
      tlEnteringFilter: string;
    }>(`
      const probe = document.createElement('div');
      probe.className = 'tx-fast tl-entering';
      document.body.appendChild(probe);
      const cs = getComputedStyle(probe);
      const result = {
        dataMotion: document.documentElement.dataset.motion,
        transitionDuration: cs.transitionDuration,
        tlEnteringAnim: cs.animationName,
        tlEnteringOpacity: cs.opacity,
        tlEnteringFilter: cs.filter,
      };
      probe.remove();
      return result;
    `);
    expect(offCheck.dataMotion).toBe('off');
    const parsedDurationSec = Number.parseFloat(offCheck.transitionDuration);
    expect(Number.isFinite(parsedDurationSec)).toBe(true);
    expect(parsedDurationSec).toBeLessThanOrEqual(0.001); // 0.01ms -> 1e-05s in Chromium
    expect(offCheck.tlEnteringAnim).toBe('none');
    expect(offCheck.tlEnteringOpacity).toBe('1');
    expect(offCheck.tlEnteringFilter).toBe('none');

    // 5. location.reload() from Hash route (after reload Web disconnects memory token -> cleanly redirects to #/connect without white screen)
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
});

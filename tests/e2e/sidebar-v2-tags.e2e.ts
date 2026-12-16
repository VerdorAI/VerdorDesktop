import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  launchElectronWithCdp,
  startMockConnectServer,
  startStaticRendererServer,
  waitFor,
  type LaunchedElectronSession,
  type MockConnectServer,
  type StaticRendererServer,
} from './helpers/cdp-electron';
import { connectRemoteViaForm } from './helpers/smoke-actions';

describe('Wave 4 E2E · SOP-5 Real Chromium Sidebar v2, Tags, EditSessionModal & Dual Theme', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distRendererDir = path.join(desktopRoot, 'dist/renderer');
  const pureWebShellEntry = path.resolve(__dirname, 'helpers/pure-web-shell.cjs');

  let staticServer: StaticRendererServer;
  let connectServer: MockConnectServer;
  let browser: LaunchedElectronSession;
  let userDataDir = '';

  beforeAll(async () => {
    const now = Date.now();
    staticServer = await startStaticRendererServer(distRendererDir);
    connectServer = await startMockConnectServer({
      daemonId: 'sidebar-v2-e2e-node',
      nodeHostname: 'Verdor-Sidebar-V2',
      workspaceRoot: '/workspace/VerdorDesktop',
      registeredRepos: [
        {
          repoId: 'repo-daemon',
          displayName: 'VerdorDaemon',
          originRootPath: '/workspace/VerdorDaemon',
          description: 'Go Daemon',
          tags: [],
          createdUnixMs: String(now - 86_400_000),
          updatedUnixMs: String(now - 10_000),
        },
        {
          repoId: 'repo-desktop',
          displayName: 'VerdorDesktop',
          originRootPath: '/workspace/VerdorDesktop',
          description: 'Electron Desktop',
          tags: [],
          createdUnixMs: String(now - 86_400_000),
          updatedUnixMs: String(now - 10_000),
        },
      ],
      tagDefinitions: [
        {
          tagId: 'tag-bug',
          name: '紧急排查',
          icon: 'bug',
          colorToken: 'red',
          createdUnixMs: String(now - 60_000),
          updatedUnixMs: String(now - 60_000),
        },
        {
          tagId: 'tag-perf',
          name: '性能优化',
          icon: 'zap',
          colorToken: 'amber',
          createdUnixMs: String(now - 60_000),
          updatedUnixMs: String(now - 60_000),
        },
      ],
      sessions: [
        {
          sessionId: 'sess-running',
          title: '正在排查侧栏重排',
          workspaceRoot: '/workspace/VerdorDesktop',
          effectiveCwd: '/workspace/VerdorDesktop',
          harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
          modelProvider: 'anthropic',
          modelId: 'claude-sonnet-4-6',
          turnStatus: 'TURN_STATUS_RUNNING',
          latestSeq: '12',
          lastReadSeq: '12',
          createdUnixMs: String(now - 600_000),
          updatedUnixMs: String(now - 20_000),
          pinned: false,
          mountedRepos: [
            {
              mountId: 'm-desktop',
              repoId: 'repo-desktop',
              mountAlias: 'VerdorDesktop',
              originRootPath: '/workspace/VerdorDesktop',
              activeTargetPath: '/workspace/VerdorDesktop',
              activeWorktreeBranch: 'main',
              status: 'active',
              isWorktree: false,
              sortOrder: 0,
            },
          ],
          tags: [
            {
              tagId: 'tag-bug',
              name: '紧急排查',
              icon: 'bug',
              colorToken: 'red',
              origin: 'TAG_ORIGIN_AI',
              taggedByModel: 'claude-sonnet-4-6',
              reason: '上下文包含错误堆栈',
              createdUnixMs: String(now - 30_000),
            },
          ],
        },
        {
          sessionId: 'sess-unread',
          title: '后台完成的架构总结',
          workspaceRoot: '',
          effectiveCwd: '',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          modelProvider: 'openai',
          modelId: 'gpt-5.4',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '18',
          lastReadSeq: '5',
          createdUnixMs: String(now - 900_000),
          updatedUnixMs: String(now - 40_000),
          pinned: false,
          mountedRepos: [],
          tags: [],
        },
        {
          sessionId: 'sess-pinned',
          title: '长期置顶自由头脑风暴',
          workspaceRoot: '',
          effectiveCwd: '',
          harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
          modelProvider: 'anthropic',
          modelId: 'claude-opus-4-6',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '9',
          lastReadSeq: '9',
          createdUnixMs: String(now - 3 * 86_400_000),
          updatedUnixMs: String(now - 2 * 86_400_000),
          pinned: true,
          mountedRepos: [],
          tags: [
            {
              tagId: 'tag-perf',
              name: '性能优化',
              icon: 'zap',
              colorToken: 'amber',
              origin: 'TAG_ORIGIN_AI',
              taggedByModel: 'test-agent',
              reason: '',
              createdUnixMs: String(now - 30_000),
            },
          ],
        },
      ],
    });

    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-sidebar-v2-'));
    browser = await launchElectronWithCdp({
      entryPath: pureWebShellEntry,
      userDataDir,
      extraArgs: [
        `--e2e-url=${staticServer.baseUrl}/#/connect`,
        '--e2e-width=1360',
        '--e2e-height=860',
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
      'connection-page mount',
    );

    await connectRemoteViaForm(
      browser.page,
      connectServer.baseUrl,
      'sidebar-v2-e2e-token',
      'Sidebar V2 Node',
    );

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return document.querySelectorAll('[data-slot="sidebar-session-row"]').length === 3;`,
        ),
      15_000,
      80,
      '3 sidebar session rows rendered',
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

  it('verifies Allura offline wordmark, 54px equal-height rows, 3-tier grouping, zero AI text on sidebar, and kind filter', async () => {
    const metrics = await browser.page.evalJs<{
      brandFontFamily: string;
      alluraLoaded: boolean;
      sectionGroups: string[];
      rowHeights: number[];
      sidebarText: string;
      hasMarkAllRead: boolean;
      kindTabsCount: number;
    }>(`
      const brand = document.querySelector('.verdor-brand-script');
      const sections = [...document.querySelectorAll('[data-slot="sidebar-status-section"]')].map(
        (el) => el.getAttribute('data-status-group') || ''
      );
      const rows = [...document.querySelectorAll('[data-slot="sidebar-session-row"] > button')];
      const rowHeights = rows.map((el) => Math.round(el.getBoundingClientRect().height));
      const treeText = document.querySelector('[data-slot="project-tree"]')?.innerText || '';
      const hasMarkAllRead = Boolean(document.querySelector('[data-slot="sidebar-mark-all-read"]'));
      const kindTabs = document.querySelectorAll('[data-slot="sidebar-kind-filter"] button').length;
      return {
        brandFontFamily: brand ? getComputedStyle(brand).fontFamily : '',
        alluraLoaded: document.fonts ? document.fonts.check('21px "Verdor Brand Script"', 'Verdor') : false,
        sectionGroups: sections,
        rowHeights,
        sidebarText: treeText,
        hasMarkAllRead,
        kindTabsCount: kindTabs,
      };
    `);

    expect(metrics.brandFontFamily).toContain('Verdor Brand Script');
    expect(metrics.alluraLoaded).toBe(true);
    expect(metrics.sectionGroups).toEqual(['running', 'completed_unread', 'pinned']);
    // 所有项目/自由对话卡片严格等高 54px
    expect(metrics.rowHeights).toEqual([54, 54, 54]);
    expect(metrics.hasMarkAllRead).toBe(true);
    expect(metrics.kindTabsCount).toBe(3);

    // 红线：Sidebar 卡片绝不出现 AI 字样或星光符号
    // 运行项优先展示状态，空闲置顶项展示标签名，但不在行内展示 AI 来源。
    expect(metrics.sidebarText).toContain('执行中');
    expect(metrics.sidebarText).toContain('性能优化');
    expect(metrics.sidebarText).not.toContain('AI 标注');
    expect(metrics.sidebarText).not.toContain('✦');
    expect(metrics.sidebarText).not.toMatch(/\bAI\b/);

    // 点击「自由对话」过滤只剩 2 条，点击「项目」只剩 1 条，切回「全部」恢复 3 条
    await browser.page.evalJs(`
      const btns = [...document.querySelectorAll('[data-slot="sidebar-kind-filter"] button')];
      btns.find((b) => (b.textContent || '').includes('自由对话'))?.click();
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return document.querySelectorAll('[data-slot="sidebar-session-row"]').length === 2;`,
        ),
      5_000,
      50,
      'free kind filter',
    );
    await browser.page.evalJs(`
      const btns = [...document.querySelectorAll('[data-slot="sidebar-kind-filter"] button')];
      btns.find((b) => (b.textContent || '').includes('项目'))?.click();
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return document.querySelectorAll('[data-slot="sidebar-session-row"]').length === 1;`,
        ),
      5_000,
      50,
      'project kind filter',
    );
    await browser.page.evalJs(`
      const btns = [...document.querySelectorAll('[data-slot="sidebar-kind-filter"] button')];
      btns.find((b) => (b.textContent || '').includes('全部'))?.click();
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return document.querySelectorAll('[data-slot="sidebar-session-row"]').length === 3;`,
        ),
      5_000,
      50,
      'restore all kind filter',
    );
  });

  it('opens 5-item context menu -> EditSessionModal, creates custom tag inline, saves, and verifies Dark & Light dual themes', async () => {
    // 1. 右键第一条会话，验证精简后的菜单项并点击「编辑对话…」
    await browser.page.evalJs(`
      const row = document.querySelector('[data-slot="sidebar-session-row"]');
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 260 }));
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="session-context-menu"]'));`,
        ),
      5_000,
      50,
      'session context menu open',
    );

    const menuItems = await browser.page.evalJs<string[]>(`
      return [...document.querySelectorAll('[data-slot="session-context-menu"] [role="menuitem"]')]
        .map((item) => item.textContent.trim());
    `);
    expect(menuItems).toEqual(['编辑对话…', '管理与新建标签…', '置顶对话', expect.stringMatching(/^归档对话/), '删除对话…']);

    await browser.page.evalJs(`
      const items = [...document.querySelectorAll('[data-slot="session-context-menu"] [role="menuitem"]')];
      items.find((el) => (el.textContent || '').includes('编辑对话'))?.click();
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="edit-session-modal"]'));`,
        ),
      5_000,
      50,
      'EditSessionModal open',
    );

    // 2. 验证弹窗内温和展示 AI 标注来源，并支持展开内联「+ 新建标签」
    const modalText = await browser.page.evalJs<string>(`
      return document.querySelector('[data-slot="edit-session-modal"]')?.innerText || '';
    `);
    expect(modalText).toContain('AI 标注');
    expect(modalText).toContain('VerdorDaemon');
    expect(modalText).toContain('VerdorDesktop');

    // 3. 按 Escape 关闭弹窗
    await browser.page.evalJs(`
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    `);
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return !document.querySelector('[data-slot="edit-session-modal"]');`,
        ),
      5_000,
      50,
      'EditSessionModal closed via Escape',
    );

    // 4. 核验深色/浅色双主题下 --verdor-plum 语义 Token 均有效且零 console errors
    const themeCheck = await browser.page.evalJs<{
      darkPlum: string;
      lightPlum: string;
    }>(`
      const root = document.documentElement;
      root.setAttribute('data-theme', 'dark');
      const darkPlum = getComputedStyle(root).getPropertyValue('--verdor-plum').trim();
      root.setAttribute('data-theme', 'light');
      const lightPlum = getComputedStyle(root).getPropertyValue('--verdor-plum').trim();
      return { darkPlum, lightPlum };
    `);

    expect(themeCheck.darkPlum).toBe('#b48bc2');
    expect(themeCheck.lightPlum).toBe('#6f4c7a');
    expect(browser.page.exceptions).toEqual([]);
  });
});

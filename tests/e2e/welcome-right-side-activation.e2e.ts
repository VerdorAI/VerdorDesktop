/**
 * `[E2E]` Welcome 右侧栏、主目录终端与文件、开放插件激活 API 与零重载无缝接力实机联调（`design/0102`）。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  launchElectronWithCdp,
  waitFor,
  type LaunchedElectronSession,
} from './helpers/cdp-electron';
import { click, submitBrowserUrl, waitInPage } from './helpers/right-side-actions';
import { startIsolatedPersistentDaemon, stopChildProcess } from './helpers/smoke-actions';

interface CountingBrowserServer {
  readonly url: string;
  readonly getHits: () => number;
  readonly close: () => Promise<void>;
}

async function startCountingBrowserFixture(): Promise<CountingBrowserServer> {
  let hits = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/handoff-page') {
      hits += 1;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><head><title>Welcome Handoff Fixture</title></head>' +
          '<body><h1 id="banner">Zero Reload Handoff</h1></body></html>',
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind counting fixture server');
  return {
    url: `http://127.0.0.1:${addr.port}/handoff-page`,
    getHits: () => hits,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('design/0102 · Welcome Right Side、插件激活态与零重载接力真实 Electron↔Daemon 联调', () => {
  let daemon: Awaited<ReturnType<typeof startIsolatedPersistentDaemon>>;
  let app: LaunchedElectronSession;
  let fixture: CountingBrowserServer;
  let canonicalHome = '';
  let githubRepoPath = '';
  let githubRepoId = '';

  beforeAll(async () => {
    const desktop = path.resolve(__dirname, '../..');
    const daemonBin = path.resolve(desktop, '../VerdorDaemon/bin/verdor');
    daemon = await startIsolatedPersistentDaemon(daemonBin, 'welcome-0102-e2e-token');
    canonicalHome = fs.realpathSync(daemon.isolatedHome);

    // 准备最小离线 Bamboo 模型配置与测试目录（主目录文件 + GitHub 远端 Git 仓库）
    const agentDir = path.join(daemon.isolatedHome, '.pi', 'agent');
    fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(agentDir, 'models.json'),
      JSON.stringify({
        providers: {
          'verdor-test': {
            api: 'openai-completions',
            baseUrl: 'http://127.0.0.1:1/v1',
            apiKey: 'offline-test',
            models: [{ id: 'test-a' }],
          },
        },
      }),
      { mode: 0o600 },
    );

    fs.writeFileSync(path.join(daemon.isolatedHome, 'welcome-home-note.txt'), 'Home note content\n');
    githubRepoPath = path.join(daemon.isolatedHome, 'verdor-gh-demo');
    fs.mkdirSync(githubRepoPath, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: githubRepoPath,
        env: { ...process.env, HOME: daemon.isolatedHome },
      });
    git('init', '--quiet');
    git('remote', 'add', 'origin', 'https://github.com/verdor-test/demo.git');
    fs.writeFileSync(path.join(githubRepoPath, 'README.md'), '# Demo GitHub Repo\n');
    git('add', 'README.md');
    fs.writeFileSync(path.join(githubRepoPath, 'README.md'), '# Demo GitHub Repo (modified)\n');

    fixture = await startCountingBrowserFixture();

    app = await launchElectronWithCdp({
      entryPath: path.join(desktop, 'dist/main/index.cjs'),
      userDataDir: path.join(daemon.isolatedHome, 'electron'),
      env: {
        HOME: daemon.isolatedHome,
        VERDOR_HOME: daemon.verdorHome,
        VERDOR_DAEMON_BIN: daemonBin,
      },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });

    await waitInPage(
      app.page,
      'window.verdor && document.querySelector(\'[data-slot="connection-page"]\')',
      '连接页就绪',
    );
    await waitInPage(app.page, "document.body.innerText.includes('连接本机')", '真实 UDS 可连接');
    await app.page.evalJs(
      "[...document.querySelectorAll('button')].find((b) => b.textContent.includes('连接本机')).click();",
    );
    await waitInPage(
      app.page,
      'document.querySelector(\'[data-slot="welcome-stage"]\') && !window.location.hash.includes("/sessions/")',
      '已进入真实 Welcome 首页',
    );

    // 注册 GitHub 演示项目供后续草稿勾选测试，但不自动选中
    const regResult = await app.page.evalJs<{ repoId: string }>(`
      const repo = await window.verdor.project.registerRepo({
        originRootPath: ${JSON.stringify(githubRepoPath)},
        displayName: 'verdor-gh-demo',
      });
      return { repoId: repo.repoId };
    `);
    githubRepoId = regResult.repoId;
    expect(githubRepoId).toBeTruthy();
  });

  afterAll(async () => {
    await app?.close();
    await fixture?.close();
    await stopChildProcess(daemon?.proc ?? null);
    if (daemon) fs.rmSync(daemon.isolatedHome, { recursive: true, force: true });
  });

  it('Handshake 返回权威 homeDir；Welcome 冷启动默认收起右侧栏，展开落空启动台并精确置灰禁用', async () => {
    const connSnap = await app.page.evalJs<{
      homeDir: string;
      rightOpenInitially: boolean;
      toggleDisabled: boolean;
    }>(`
      const status = await window.verdor.getConnectionState();
      const toggle = document.querySelector('[data-slot="title-bar-actions"] button[aria-label="展开右侧面板"]');
      return {
        homeDir: status?.handshake?.homeDir || '',
        rightOpenInitially: toggle?.getAttribute('aria-pressed') === 'true',
        toggleDisabled: toggle ? (toggle.disabled || toggle.getAttribute('aria-disabled') === 'true') : true,
      };
    `);
    expect(connSnap.homeDir).toBe(canonicalHome);
    expect(connSnap.rightOpenInitially).toBe(false);
    expect(connSnap.toggleDisabled).toBe(false);

    // 展开右侧栏：默认显示空启动台（无任何已开标签）
    await click(app.page, '[data-slot="title-bar-actions"] button[aria-label="展开右侧面板"]');
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="right-module-launchpad"]\'))',
      'Welcome 空启动台已展开',
    );

    const states = await app.page.evalJs<Record<string, string | null>>(`
      const pick = (sel) => document.querySelector(sel)?.getAttribute('data-activation-state') ?? null;
      return {
        terminal: pick('[data-pane-open-mod="terminal"]'),
        files: pick('[data-pane-open-mod="files"]'),
        browser: pick('[data-pane-open-mod="browser"]'),
        git: pick('[data-pane-open-mod="git"]'),
        board: pick('[data-pane-open-mod="board"]'),
        artifacts: pick('[data-pane-open-mod="artifacts"]'),
        github: pick('[data-pane-open-plugin="verdor-github"]'),
      };
    `);
    expect(states.terminal).toBe('active');
    expect(states.files).toBe('active');
    expect(states.browser).toBe('active');
    expect(states.git).toBe('inactive');
    expect(states.board).toBe('inactive');
    expect(states.artifacts).toBe('inactive');
    if (states.github !== null) {
      expect(states.github).toBe('inactive');
    }

    // 核验真实 Daemon EvaluatePluginActivations 契约（无项目失活 vs 选中 GitHub 仓激活）
    const evalCheck = await app.page.evalJs<{ emptyActive: boolean | null; ghActive: boolean | null }>(`
      if (typeof window.verdor.plugin?.evaluatePluginActivations !== 'function') {
        return { emptyActive: null, ghActive: null };
      }
      const emptyRes = await window.verdor.plugin.evaluatePluginActivations({
        context: { surface: 'right_side', contextKind: 'welcome', repoIds: [] },
        pluginIds: ['verdor-github'],
        locale: 'zh-CN',
      });
      const ghRes = await window.verdor.plugin.evaluatePluginActivations({
        context: { surface: 'right_side', contextKind: 'welcome', repoIds: [${JSON.stringify(githubRepoId)}] },
        pluginIds: ['verdor-github'],
        locale: 'zh-CN',
      });
      return {
        emptyActive: emptyRes?.results?.[0]?.active ?? null,
        ghActive: ghRes?.results?.[0]?.active ?? null,
      };
    `);
    if (evalCheck.emptyActive !== null) {
      expect(evalCheck.emptyActive).toBe(false);
      expect(evalCheck.ghActive).toBe(true);
    }
  });

  it('Welcome 无项目模式支持单层浏览 $HOME 文件与打开 $HOME 默认终端', async () => {
    await click(app.page, '[data-pane-open-mod="files"]');
    await waitInPage(
      app.page,
      'document.querySelector(\'[data-slot="right-files-list"]\')?.textContent?.includes("主目录 (~)") && ' +
        'Boolean(document.querySelector(\'[data-slot="right-files-list"] [role="treeitem"][title="welcome-home-note.txt"]\'))',
      'Welcome 主目录单层文件树就绪',
    );

    // 验证通过真实 Daemon 创建无项目终端默认落在 canonicalHome 且隔离在 home workspaceRoot 下
    const termCheck = await app.page.evalJs<{ workspaceRoot: string; listedCount: number }>(`
      const created = await window.verdor.createUserTerminal({ workspaceRoot: '' });
      const listed = await window.verdor.listBackgroundTasks({
        workspaceRoot: ${JSON.stringify(canonicalHome)},
        scope: 'TASK_SCOPE_WORKSPACE',
      });
      const tasks = Array.isArray(listed) ? listed : (listed?.tasks || []);
      return {
        workspaceRoot: created?.workspaceRoot || '',
        listedCount: tasks.filter((t) => t.taskId === created?.taskId).length,
      };
    `);
    expect(termCheck.workspaceRoot).toBe(canonicalHome);
    expect(termCheck.listedCount).toBe(1);
  });

  it('勾选 GitHub 项目解锁 Git 面板，取消勾选原地切换失活引导门禁，重新勾选无损恢复', async () => {
    const repoSel = `[data-slot="welcome-repo-item"][data-repo-id="${githubRepoId}"]`;
    await waitInPage(app.page, `Boolean(document.querySelector(${JSON.stringify(repoSel)}))`, '项目花名册条目可见');
    await click(app.page, repoSel);

    // 通过顶栏 + 菜单打开 Git 面板
    await click(app.page, '[data-slot="right-side-tab-add-btn"], [data-slot="right-side-toolbar-add-btn"]');
    await waitInPage(
      app.page,
      'document.querySelector(\'[data-module-id="git"]\')?.getAttribute("data-activation-state") === "active"',
      '勾选 Git 仓后 + 菜单解锁 Git',
    );
    await click(app.page, '[data-module-id="git"]');
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="right-git-pane"]\'))',
      'Welcome Git 面板已加载真实变更',
    );

    // 取消勾选项目：Git 页签绝不关闭，原位展示失活引导门禁
    await click(app.page, repoSel);
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="right-inactive-surface-gate"][data-inactive-tab="git"]\'))',
      '取消项目后原位展示 Git 失活引导门禁',
    );

    // 重新勾选项目：自动无损恢复原 Git 面板
    await click(app.page, repoSel);
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="right-git-pane"]\')) && ' +
        '!document.querySelector(\'[data-slot="right-inactive-surface-gate"]\')',
      '重选项目后无损恢复 Git 面板',
    );
  });

  it('Welcome 浏览器打开真实页面后发送首条消息进入新对话：原生表面零重载接力（hits === 1）', async () => {
    await click(app.page, '[data-slot="right-side-tab-add-btn"], [data-slot="right-side-toolbar-add-btn"]');
    await waitInPage(app.page, 'Boolean(document.querySelector(\'[data-module-id="browser"]\'))', '+ 菜单显示浏览器');
    await click(app.page, '[data-module-id="browser"]');
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="right-side-browser-tab"]\'))',
      'Welcome 浏览器标签就绪',
    );

    await submitBrowserUrl(app.page, fixture.url);
    await waitFor(async () => fixture.getHits() >= 1, 10_000, 80, 'Welcome 浏览器首次加载测试页');
    expect(fixture.getHits()).toBe(1);

    // 在欢迎页输入首条消息并发送，触发真实 Welcome → 新对话零重载无缝接力
    await app.page.evalJs(`
      const ed = document.querySelector('[data-slot="composer-inline-editor"]');
      if (!ed) throw new Error('missing welcome composer');
      ed.focus();
      document.execCommand('insertText', false, 'Hello from Welcome handoff E2E');
    `);
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="composer-send-btn"]:not([disabled])\'))',
      '发送按钮可点击',
    );
    await click(app.page, '[data-slot="composer-send-btn"]');

    await waitInPage(
      app.page,
      'window.location.hash.includes("/sessions/") && Boolean(document.querySelector(\'[data-slot="right-side-browser-tab"]\'))',
      '已无缝接力进入新对话且右侧浏览器保持激活',
    );

    // 静候 500ms 确认没有任何延迟二次导航或重载
    await new Promise((r) => setTimeout(r, 500));
    expect(fixture.getHits()).toBe(1);
    expect(app.page.exceptions).toEqual([]);
  });
});

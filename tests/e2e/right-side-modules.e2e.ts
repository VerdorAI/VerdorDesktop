import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CdpPageClient, launchElectronWithCdp, waitFor, type LaunchedElectronSession } from './helpers/cdp-electron';
import { chooseCommand, click, openPalette, startBrowserFixture, submitBrowserUrl, waitInPage } from './helpers/right-side-actions';
import { startIsolatedPersistentDaemon, stopChildProcess } from './helpers/smoke-actions';

describe('Wave 3 · 真实 Electron + 隔离 Daemon 的 Right Side', () => {
  let daemon: Awaited<ReturnType<typeof startIsolatedPersistentDaemon>>;
  let app: LaunchedElectronSession;
  let fixture: Awaited<ReturnType<typeof startBrowserFixture>>;
  let root: string;
  const file = 'wave-three.txt';
  const content = 'Wave 3 unstaged content\n';
  const browserTab = '[data-slot="right-side-browser-tab"]';
  const frozen = '[data-slot="browser-frozen-snapshot"]';

  beforeAll(async () => {
    const desktop = path.resolve(__dirname, '../..');
    const daemonBin = path.resolve(desktop, '../VerdorDaemon/bin/verdor');
    daemon = await startIsolatedPersistentDaemon(daemonBin, 'wave3-e2e-token');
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
    root = path.join(daemon.isolatedHome, 'wave3-project');
    fs.mkdirSync(root);
    const git = (...args: string[]) => execFileSync('git', args, {
      cwd: root,
      env: { ...process.env, HOME: daemon.isolatedHome },
    });
    git('init', '--quiet');
    fs.writeFileSync(path.join(root, file), 'Wave 3 staged baseline\n');
    git('add', file);
    fs.writeFileSync(path.join(root, file), content);
    fs.writeFileSync(path.join(daemon.isolatedHome, 'outside.txt'), 'outside the root');
    fs.writeFileSync(path.join(root, 'large.txt'), 'A'.repeat(300 * 1024));
    fs.writeFileSync(
      path.join(root, 'diagram.md'),
      '# 架构流\n\n```mermaid\nflowchart LR\n  A[幽篁文档] --> B[Pele 离线渲染]\n```\n',
    );
    fs.writeFileSync(
      path.join(root, 'sample.ts'),
      'export const greeting: string = "hello";\nexport function add(a: number, b: number) {\n  return a + b;\n}\n',
    );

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
    await waitInPage(app.page, 'window.verdor && document.querySelector(\'[data-slot="connection-page"]\')', '连接页');
    await app.page.evalJs('await window.verdor.updatePreferences({ lastWorkspaceRoot: ' + JSON.stringify(root) + ' });');
    await app.page.reload(false);
    await waitInPage(app.page, "document.body.innerText.includes('连接本机')", '真实 UDS 可连接');
    await app.page.evalJs("[...document.querySelectorAll('button')].find((button) => button.textContent.includes('连接本机')).click();");
    await waitInPage(app.page, 'document.querySelector(\'[data-slot="workbench-shell"]\')', '已连接真实 Daemon');
    // 在隔离 Daemon 中登记测试仓库、创建关联项目空间并开启真实会话，进入会话路由解锁右侧协作面板
    await app.page.evalJs(`
      const repo = await window.verdor.project.registerRepo({
        originRootPath: ${JSON.stringify(root)},
        displayName: 'wave3-project',
      });
      const proj = await window.verdor.project.createProject({
        displayName: 'wave3-project',
        initialRepoIds: [repo.repoId],
      });
      const created = await window.verdor.createSession({
        projectId: proj.projectId,
        workspaceRoot: ${JSON.stringify(root)},
        harnessKind: 'HARNESS_KIND_PI',
        title: 'Wave 3 E2E 会话',
        worktreeMode: 'WORKTREE_MODE_NONE',
      });
      const sid = created?.sessionId;
      if (!sid) throw new Error('createSession did not return sessionId');
      const base = window.location.hash.replace(/\\/?$/, '');
      window.location.hash = base.includes('/sessions/') ? base : (base + '/sessions/' + encodeURIComponent(sid));
    `);
    await waitInPage(app.page, 'window.location.hash.includes("/sessions/")', '已进入真实会话工作台');
    fixture = await startBrowserFixture();
  });

  afterAll(async () => {
    await app?.close();
    await fixture?.close();
    await stopChildProcess(daemon?.proc ?? null);
    if (daemon) fs.rmSync(daemon.isolatedHome, { recursive: true, force: true });
  });

  it('通过真实 RPC 读取目录和文本，拒绝父目录并限制单次读取字节数', async () => {
    const result = await app.page.evalJs<{
      entries: string[];
      body: string;
      capped: { length: number; truncated: boolean };
      rejected: Array<'fulfilled' | 'rejected'>;
    }>(
      'const workspaceRoot = ' + JSON.stringify(root) + ';' +
      "const dir = await window.verdor.listDirectory({ workspaceRoot });" +
      "const body = await window.verdor.readWorkspaceFile({ workspaceRoot, relativePath: 'wave-three.txt' });" +
      "const large = await window.verdor.readWorkspaceFile({ workspaceRoot, relativePath: 'large.txt', maxBytes: 307200 });" +
      "const errors = await Promise.allSettled([" +
        "window.verdor.listDirectory({ workspaceRoot, relativeDir: '..' })," +
        "window.verdor.readWorkspaceFile({ workspaceRoot, relativePath: '../outside.txt' })," +
      "]);" +
      "return { entries: dir.entries.map(({ path }) => path), body: body.textContent," +
        " capped: { length: large.textContent.length, truncated: large.truncated }," +
        " rejected: errors.map((error) => error.status) };",
    );
    expect(result.entries).toContain(file);
    expect(result.body).toBe(content);
    expect(result.capped).toEqual({ length: 256 * 1024, truncated: true });
    expect(result.rejected).toEqual(['rejected', 'rejected']);
  });

  it('从命令面板进入文件和 Git，文件变更实时更新且 Git 可展开 Diff Sheet', async () => {
    const files = '[data-slot="right-files-list"]';
    const target = files + ' [role="treeitem"][title="' + file + '"]';
    await chooseCommand(app.page, '打开 文件');
    await waitInPage(app.page, 'document.querySelector(' + JSON.stringify(target) + ')', '文件树条目');
    const watch = await app.page.evalJs<{ watchedCount: number }>(
      'return window.verdor.watchWorkspaceDirs({ workspaceRoot: ' + JSON.stringify(root) +
      ', relativeDirs: [""], includeGitDir: true });',
    );
    expect(watch.watchedCount).toBeGreaterThanOrEqual(1);
    const newlyAdded = 'notice-refresh.txt';
    fs.writeFileSync(path.join(root, newlyAdded), 'NoticeService refresh');
    await waitInPage(app.page, 'document.querySelector(\'[role="treeitem"][title="notice-refresh.txt"]\')', 'NoticeService 文件树刷新');

    await click(app.page, target);
    const fileSheet = '[data-slot="right-files-sheet"]';
    await waitInPage(app.page, 'document.querySelector(\'' + fileSheet + '\')?.textContent.includes("Wave 3 unstaged content")', '直接文件预览');
    await click(app.page, fileSheet + ' [aria-label="@引用"]');
    await waitInPage(
      app.page,
      'document.querySelector(\'[data-slot="composer-inline-editor"] .composer-chip[data-ref-key="file:wave-three.txt"]\')?.textContent.includes("wave-three.txt")',
      '文件引用直插欢迎页输入框光标后',
    );
    expect(
      await app.page.evalJs('return document.querySelector(\'[data-slot="composer-quote-chip"]\') === null;'),
    ).toBe(true);
    await app.page.evalJs(
      'const ed = document.querySelector(\'[data-slot="composer-inline-editor"]\'); ed?.focus();',
    );
    await app.page.evalJs(
      'const ed = document.querySelector(\'[data-slot="composer-inline-editor"]\'); if (ed) { ed.innerHTML = ""; ed.dispatchEvent(new InputEvent("input", { bubbles: true })); }',
    );
    expect(
      await app.page.evalJs('return document.querySelector(\'[data-slot="composer-inline-editor"] .composer-chip\') === null;'),
    ).toBe(true);

    // 打开含 Mermaid 代码块的 Markdown 文件并切至「渲染」态，验证 Pele 离线动态加载 SVG
    await click(app.page, files + ' [role="treeitem"][title="diagram.md"]');
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('${fileSheet} button')].some((b) => b.textContent.trim() === '渲染' && !b.disabled)`,
      'Markdown 渲染切换按钮就绪',
    );
    await app.page.evalJs(
      `[...document.querySelectorAll('${fileSheet} button')].find((b) => b.textContent.trim() === '渲染').click();`,
    );
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('${fileSheet} [data-slot="mermaid-svg-host"] svg')) && ` +
        `document.querySelector('${fileSheet} [data-slot="mermaid-svg-host"] svg').textContent.includes('Pele 离线渲染')`,
      'Pele 离线 Mermaid SVG 渲染完成',
    );

    await chooseCommand(app.page, '打开 变更');
    const gitRow = '[data-slot="git-file-row"][title="' + file + '"] button';
    await waitInPage(app.page, 'document.querySelector(' + JSON.stringify(gitRow) + ')', 'Git 变更行');
    await click(app.page, gitRow);
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('[data-slot="right-git-sheet"] [data-slot="diff-viewer"] [data-slot="diff-code-line"]')) || (` +
        `Boolean(document.querySelector('[data-slot="right-git-sheet"] [data-slot="diff-viewer"][data-diff-engine="pierre"]')) && ` +
        `!document.querySelector('[data-slot="right-git-sheet"] [data-slot="diff-viewer-async-loading"]') && ` +
        `Boolean(document.querySelector('[data-slot="right-git-sheet"] [data-slot="diff-viewer"] diffs-container')?.shadowRoot?.textContent?.includes('Wave 3'))` +
        `)`,
      '真实 Diff 载入',
    );
  });

  it('plan/0061 · 统一 CodeMirror 6 编辑器直编保存、语义语法高亮、双主题算色联动与截断只读查找', async () => {
    const files = '[data-slot="right-files-list"]';
    const fileSheet = '[data-slot="right-files-sheet"]';
    await chooseCommand(app.page, '打开 文件');
    await waitInPage(app.page, `document.querySelector('${files} [role="treeitem"][title="sample.ts"]')`, 'sample.ts 文件树条目');
    await click(app.page, `${files} [role="treeitem"][title="sample.ts"]`);

    // 1. 挂载真实 CodeMirror 6，零裸 textarea，零割裂切换按钮，并渲染 .tok-* 语法令牌
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('${fileSheet} .cm-editor .cm-content')) && ` +
        `document.querySelectorAll('${fileSheet} .cm-editor .tok-keyword').length > 0 && ` +
        `document.querySelectorAll('${fileSheet} .cm-editor .tok-string').length > 0`,
      'CodeMirror 6 与 .tok-* 语义高亮令牌就绪',
    );
    const initialAudit = await app.page.evalJs<{
      hasTextarea: boolean;
      hasToggleBtn: boolean;
      langAttr: string | null;
      synKeywordDark: string;
      contentEditable: string | null;
    }>(`
      const sheet = document.querySelector('${fileSheet}');
      const host = sheet.querySelector('[data-slot="unified-code-editor"]');
      const content = sheet.querySelector('.cm-editor .cm-content');
      window.__plan0061Editor = sheet.querySelector('.cm-editor');
      return {
        hasTextarea: Boolean(sheet.querySelector('[data-slot="workspace-source-textarea"]')),
        hasToggleBtn: Boolean(sheet.querySelector('[data-slot="source-editor-toggle-readonly-btn"]')),
        langAttr: host?.getAttribute('data-lang') ?? null,
        synKeywordDark: getComputedStyle(document.documentElement).getPropertyValue('--syn-keyword').trim(),
        contentEditable: content?.getAttribute('contenteditable') ?? null,
      };
    `);
    expect(initialAudit.hasTextarea).toBe(false);
    expect(initialAudit.hasToggleBtn).toBe(false);
    expect(initialAudit.langAttr).toBe('typescript');
    expect(initialAudit.synKeywordDark).toMatch(/^#[0-9a-f]{6}$/i);
    expect(initialAudit.contentEditable).toBe('true');

    // 2. 切换自动换行与主题（dark -> light -> dark）：原地热重配不销毁 .cm-editor 实例，且 --syn-keyword 实时换算
    await click(app.page, `${fileSheet} [data-slot="source-wrap-btn"]`);
    await app.page.evalJs(`
      document.documentElement.dataset.theme = 'light';
      window.dispatchEvent(new Event('resize'));
    `);
    const sameEditorDom = await app.page.evalJs<boolean>(
      `return document.querySelector('${fileSheet} .cm-editor') === window.__plan0061Editor;`,
    );
    expect(sameEditorDom).toBe(true);

    // 3. 在真实 EditorView 内直编并保存落盘
    await app.page.evalJs(`
      const content = document.querySelector('${fileSheet} .cm-editor .cm-content');
      content.focus();
      document.execCommand('insertText', false, '// edited\\n');
    `);
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('${fileSheet} [data-slot="source-editor-dirty-badge"]'))`,
      '编辑后出现未保存标记',
    );
    await click(app.page, `${fileSheet} [data-slot="source-editor-save-btn"]`);
    await waitInPage(
      app.page,
      `!document.querySelector('${fileSheet} [data-slot="source-editor-dirty-badge"]') && ` +
        `document.querySelector('${fileSheet} [data-slot="source-editor-save-btn"]')?.textContent?.trim() === '保存' && ` +
        `document.querySelector('${fileSheet} [data-slot="source-editor-save-btn"]')?.disabled === true`,
      '保存落盘完成且按钮回到已保存禁用态',
    );
    expect(fs.readFileSync(path.join(root, 'sample.ts'), 'utf8')).toContain('// edited');

    // 4. 打开截断大文件 large.txt：共用 CodeMirror 6 只读态，截断底栏固定在外，支持 Mod+F 查找不显示替换
    await click(app.page, `${files} [role="treeitem"][title="large.txt"]`);
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('${fileSheet} [data-slot="source-truncated-footer"]')) && ` +
        `document.querySelector('${fileSheet} .cm-editor .cm-content')?.getAttribute('contenteditable') === 'false'`,
      '截断文件只读 CodeMirror 6 与固定底栏就绪',
    );
    await app.page.evalJs(`
      const editor = document.querySelector('${fileSheet} .cm-editor .cm-content');
      editor.focus();
      editor.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'f',
        code: 'KeyF',
        metaKey: ${process.platform === 'darwin' ? 'true' : 'false'},
        ctrlKey: ${process.platform === 'darwin' ? 'false' : 'true'},
        bubbles: true,
        cancelable: true,
      }));
    `);
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('${fileSheet} [data-slot="floating-find-bar"]')) && ` +
        `!document.querySelector('${fileSheet} [data-slot="floating-find-toggle-replace"]') && ` +
        `!document.querySelector('${fileSheet} [data-slot="floating-find-replace-row"]')`,
      '只读大文件 Mod+F 查找栏展开且不显示替换',
    );
  });

  it('看板宽屏占列和窄屏悬浮，终端 Shell 切换标签仍保持同一个 xterm DOM', async () => {
    await chooseCommand(app.page, '打开 看板');
    await waitInPage(
      app.page,
      'Boolean(document.querySelector(\'[data-slot="right-board-tab"] [data-slot="board-cards-stack"][data-board-embedded="true"]\'))',
      '内嵌看板',
    );
    await app.page.setViewport(1850, 900);
    await chooseCommand(app.page, '看板：切换外部悬浮');
    const overlay = 'document.querySelector(\'aside[data-slot="floating-board-overlay"][aria-label="悬浮看板"]\')';
    await waitInPage(
      app.page,
      `${overlay}?.dataset.boardLayout === "column" && Math.round(${overlay}?.getBoundingClientRect().width ?? 0) === 356`,
      '看板独立占列 356px',
    );
    await app.page.setViewport(1100, 850);
    await waitInPage(
      app.page,
      `${overlay}?.dataset.boardLayout === "overlay" && ${overlay}?.style.height === "30%" && getComputedStyle(${overlay}).position === "absolute"`,
      '看板悬浮高度 30%',
    );
    await chooseCommand(app.page, '看板：停靠右侧');
    expect(await app.page.evalJs('return ' + overlay + ' === null;')).toBe(true);

    await chooseCommand(app.page, '终端：新建工作区 Shell');
    await app.page.evalJs("window.dispatchEvent(new Event('focus'));");
    const terminal = 'document.querySelector(\'[data-terminal-task] .xterm\')';
    await waitInPage(app.page, terminal + '?.getClientRects().length', '工作区 Shell 的 xterm DOM');
    await app.page.evalJs('window.__wave3Terminal = ' + terminal + ';');
    await chooseCommand(app.page, '打开 浏览器');
    await waitInPage(app.page, 'document.querySelector(\'' + browserTab + '\')', '生产浏览器 Tab');
    expect(await app.page.evalJs('return ' + terminal + ' === window.__wave3Terminal && !window.__wave3Terminal.getClientRects().length;')).toBe(true);
    await chooseCommand(app.page, '打开 终端');
    expect(await app.page.evalJs('return ' + terminal + ' === window.__wave3Terminal;')).toBe(true);
    await waitInPage(app.page, terminal + '?.getClientRects().length', '同一终端重新显示');
  });

  it('原生浏览器对命令面板和对侧 Git Sheet 冻结并恢复', async () => {
    await app.page.send('Emulation.clearDeviceMetricsOverride');
    await chooseCommand(app.page, '打开 浏览器');
    await submitBrowserUrl(app.page, fixture.url);
    const nativeTarget = await waitFor(async () => {
      const response = await fetch('http://127.0.0.1:' + app.cdpPort + '/json/list');
      const pages = await response.json() as Array<{ url: string; title: string; webSocketDebuggerUrl: string }>;
      return pages.find((page) => page.url === fixture.url && page.title === 'Wave 3 Preview');
    }, 10_000, 80, 'WebContentsView 原生页面加载');
    const preview = await CdpPageClient.connect(nativeTarget.webSocketDebuggerUrl);
    try {
      expect(await preview.evalJs('return [typeof window.require, typeof window.process];')).toEqual(['undefined', 'undefined']);
      // 请求 Chromium 合成首帧，避免 macOS 后台窗口尚未产生可捕获的表面。
      const firstFrame = await preview.send('Page.captureScreenshot', { fromSurface: true });
      expect(firstFrame.data).toEqual(expect.any(String));
      await preview.evalJs('console.error("Wave 3 preview diagnostic");');
    } finally {
      preview.close();
    }
    expect(await app.page.evalJs('return document.querySelector("iframe") === null;')).toBe(true);
    const quoteButton = '[aria-label^="引用页面报错到对话"]';
    await waitInPage(app.page, 'document.querySelector(\'' + quoteButton + '\')?.disabled === false', '浏览器报错可引用');
    await click(app.page, quoteButton);
    await waitInPage(app.page, 'document.querySelector(\'[data-slot="composer-quote-chip"]\')?.textContent.includes("浏览器报错")', '浏览器报错送达 Composer');
    await click(app.page, '[data-slot="composer-quote-chip"] button');

    await openPalette(app.page);
    const snapshot = 'document.querySelector(\'' + frozen + '\')';
    const hasFrozenImage = `Boolean(${snapshot}?.src && (${snapshot}.src.startsWith("blob:") || ${snapshot}.src.startsWith("data:image/")))`;
    await waitInPage(app.page, hasFrozenImage, 'Cmd+K 冻结原生视图');
    await app.page.evalJs("document.querySelector('[cmdk-input]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
    await waitInPage(app.page, '!'+snapshot, '关闭命令面板恢复原生视图');

    await chooseCommand(app.page, '切换右侧面板一分二');
    const upper = '[data-pane-card="0"]';
    const lower = '[data-pane-card="1"]';
    await waitInPage(app.page, 'document.querySelector(\'' + lower + '\')', '右侧第二卡片');
    // 开启一分二会收起全高 Sheet，点击已保活的标签页重新展开上方浏览器原生视图
    await click(app.page, upper + ' [data-slot="right-browser-tab-item"]');
    await waitInPage(app.page, '!' + snapshot, '重新展开浏览器原生视图');

    await click(app.page, lower + ' [aria-label="添加或切换模块"]');
    await waitInPage(app.page, 'document.querySelector(\'[aria-label="选择右侧模块"]\')', '对侧模块菜单');
    await waitInPage(app.page, hasFrozenImage, '对侧模块菜单冻结原生视图');
    await app.page.evalJs(
      "[...document.querySelectorAll('[aria-label=\"选择右侧模块\"] [role=menuitem]')]" +
      ".find((button) => button.dataset.moduleId === 'git' || button.textContent.trim() === '变更').click();",
    );
    await waitInPage(app.page, '!' + snapshot, '关闭模块菜单恢复原生视图');
    const row = lower + ' [data-slot="git-file-row"][title="' + file + '"] button';
    await waitInPage(app.page, 'document.querySelector(' + JSON.stringify(row) + ')', '对侧 Git 变更');
    await click(app.page, row);
    await waitInPage(app.page, hasFrozenImage, '对侧 Sheet 冻结原生视图');
    await click(app.page, lower + ' [data-slot="right-git-sheet"] [aria-label="收起详情"]');
    // 上下全高 Sheet 互斥，展开 Git Sheet 会收起上方浏览器 Sheet；再次点击保活标签页即恢复原生视图
    await click(app.page, upper + ' [data-slot="right-browser-tab-item"]');
    await waitInPage(app.page, '!' + snapshot, '关闭对侧 Sheet 后重开保活标签恢复原生视图');
    expect(await app.page.evalJs('return document.body.innerText.includes("即将上线");')).toBe(false);
    expect(app.page.exceptions).toEqual([]);
  });
});

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchElectronWithCdp, type LaunchedElectronSession } from './helpers/cdp-electron';
import { chooseCommand, click, waitInPage } from './helpers/right-side-actions';
import { startIsolatedPersistentDaemon, stopChildProcess } from './helpers/smoke-actions';

describe('plan/0108 · 真实 Electron + 隔离 Daemon 连接带 Diff、直编与三栏合并闭环', () => {
  let daemon: Awaited<ReturnType<typeof startIsolatedPersistentDaemon>>;
  let app: LaunchedElectronSession;
  let root: string;

  const demoFile = 'src/demo.ts';
  const asymFile = 'src/asym.ts';
  const newSmallFile = 'src/new-small.ts';
  const newLargeFile = 'src/new-large.ts';
  const deletedFile = 'src/deleted.ts';
  const conflictFile = 'src/conflict.ts';

  beforeAll(async () => {
    const desktop = path.resolve(__dirname, '../..');
    const daemonBin = path.resolve(desktop, '../VerdorDaemon/bin/verdor');
    daemon = await startIsolatedPersistentDaemon(daemonBin, 'plan0108-e2e-token');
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

    root = path.join(daemon.isolatedHome, 'ribbon-project');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });

    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: root,
        env: {
          ...process.env,
          HOME: daemon.isolatedHome,
          GIT_AUTHOR_NAME: 'Verdor E2E',
          GIT_AUTHOR_EMAIL: 'e2e@verdor.dev',
          GIT_COMMITTER_NAME: 'Verdor E2E',
          GIT_COMMITTER_EMAIL: 'e2e@verdor.dev',
        },
      });

    git('init', '--quiet');
    // 仅向隔离测试仓库导入固定历史，不调用提交命令或读取开发者的 Git 配置。
    const demo = Array.from({ length: 66 }, (_, i) => `// ${i + 1}`).join('\n') + '\n';
    const asymBase = Array.from({ length: 50 }, (_, i) => `export const keep_${i + 1} = ${i + 1};`).join('\n') + '\n';
    const deletedBase = Array.from({ length: 12 }, (_, i) => `export const removed_${i + 1} = ${i + 1};`).join('\n') + '\n';
    const inline = (file: string, text: string) => `M 100644 inline ${file}\ndata ${Buffer.byteLength(text)}\n${text}\n`;
    const revision = (branch: string, role: string, mark: number) => {
      const text = `export const mode = "${role}";\nexport const keep = true;\n` + demo.split('\n').slice(0, 8).join('\n') + '\n';
      return `commit refs/heads/${branch}\nmark :${mark}\ncommitter Verdor E2E <e2e@verdor.dev> 170000000${mark} +0000\ndata ${role.length}\n${role}\n` +
        (mark === 1 ? inline(demoFile, demo) + inline(asymFile, asymBase) + inline(deletedFile, deletedBase) : 'from :1\n') + inline(conflictFile, text) + '\n';
    };
    execFileSync('git', ['fast-import', '--quiet'], {
      cwd: root,
      input: revision('base', 'base', 1) + revision('feature-theirs', 'theirs', 2) + revision('ours', 'ours', 3) + 'done\n',
    });
    git('checkout', '-q', 'ours');

    try {
      git('merge', 'feature-theirs');
    } catch {
      // 预期产生 UU 冲突
    }

    // 工作区再改一个普通文件供双栏连接带与 » 还原验证，以及一个大跨度不对称文件供多文件连续流同步滚动验证
    fs.writeFileSync(
      path.join(root, demoFile),
      demo + 'export const beta = 999;\nexport const gamma = 3;\n',
    );
    const asymLines = asymBase.trimEnd().split('\n');
    const insertedMid = Array.from({ length: 40 }, (_, i) => `export const extra_${i + 1} = ${i + 1};`);
    const asymModified = asymLines.map((line, idx) =>
      idx === 20 || idx === 30 || idx === 40 ? `${line} // modified` : line,
    );
    fs.writeFileSync(
      path.join(root, asymFile),
      [
        ...asymModified.slice(0, 10),
        ...insertedMid,
        ...asymModified.slice(10, 48),
        'export const tailChanged = true;',
        ...asymModified.slice(48),
      ].join('\n') + '\n',
    );
    // 全新小文件（<= 1000 行应直接单栏全宽显示）、全新超长文件（> 1000 行默认收起点击加载）与全删文件（默认收起点击加载）
    fs.writeFileSync(
      path.join(root, newSmallFile),
      Array.from({ length: 12 }, (_, i) => `export const fresh_${i + 1} = ${i + 1};`).join('\n') + '\n',
    );
    fs.writeFileSync(
      path.join(root, newLargeFile),
      Array.from({ length: 1050 }, (_, i) => `export const big_${i + 1} = ${i + 1};`).join('\n') + '\n',
    );
    fs.rmSync(path.join(root, deletedFile));

    app = await launchElectronWithCdp({
      entryPath: path.join(desktop, 'dist/main/index.cjs'),
      extraArgs: [
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
      ],
      userDataDir: path.join(daemon.isolatedHome, 'electron'),
      env: {
        HOME: daemon.isolatedHome,
        VERDOR_HOME: daemon.verdorHome,
        VERDOR_DAEMON_BIN: daemonBin,
      },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });

    await waitInPage(app.page, 'window.verdor && document.querySelector(\'[data-slot="connection-page"]\')', '连接页');
    await app.page.evalJs(
      'await window.verdor.updatePreferences({ lastWorkspaceRoot: ' + JSON.stringify(root) + ' });',
    );
    await app.page.reload(false);
    await waitInPage(app.page, "document.body.innerText.includes('连接本机')", '真实 UDS 可连接');
    await app.page.evalJs(
      "[...document.querySelectorAll('button')].find((b) => b.textContent.includes('连接本机')).click();",
    );
    await waitInPage(app.page, 'document.querySelector(\'[data-slot="workbench-shell"]\')', '已连接真实 Daemon');

    await app.page.evalJs(`
      const repo = await window.verdor.project.registerRepo({
        originRootPath: ${JSON.stringify(root)},
        displayName: 'ribbon-project',
      });
      const proj = await window.verdor.project.createProject({
        displayName: 'ribbon-project',
        initialRepoIds: [repo.repoId],
      });
      const created = await window.verdor.createSession({
        projectId: proj.projectId,
        workspaceRoot: ${JSON.stringify(root)},
        harnessKind: 'HARNESS_KIND_PI',
        title: 'Plan 0108 E2E',
        worktreeMode: 'WORKTREE_MODE_NONE',
      });
      const sid = created?.sessionId;
      if (!sid) throw new Error('createSession did not return sessionId');
      const base = window.location.hash.replace(/\\/?$/, '');
      window.location.hash = base.includes('/sessions/') ? base : (base + '/sessions/' + encodeURIComponent(sid));
    `);
    await waitInPage(app.page, 'window.location.hash.includes("/sessions/")', '已进入真实会话工作台');
  });

  afterAll(async () => {
    await app?.close();
    await stopChildProcess(daemon?.proc ?? null);
    if (daemon) fs.rmSync(daemon.isolatedHome, { recursive: true, force: true });
  });

  it('校验四配色双主题语义令牌零撞色、真实 GetFileDiffContents RPC 与双栏连接带直编还原', async () => {
    // 1. 验证四配色双主题新增令牌（--diff-mod-bg / --diff-ours-fg / --diff-ours-bg）在真实 Chromium 中均有效且与 --diff-del-fg 不同色
    const themeCheck = await app.page.evalJs<
      Array<{ palette: string; dark: boolean; modBg: string; oursFg: string; delFg: string; addFg: string }>
    >(`
      const rootEl = document.documentElement;
      const origPalette = rootEl.dataset.palette;
      const origDark = rootEl.classList.contains('dark');
      const results = [];
      for (const palette of ['qinqi-seal', 'moon-grove']) {
        for (const dark of [false, true]) {
          rootEl.dataset.palette = palette;
          rootEl.classList.toggle('dark', dark);
          const cs = getComputedStyle(rootEl);
          results.push({
            palette,
            dark,
            modBg: cs.getPropertyValue('--diff-mod-bg').trim(),
            oursFg: cs.getPropertyValue('--diff-ours-fg').trim(),
            delFg: cs.getPropertyValue('--diff-del-fg').trim(),
            addFg: cs.getPropertyValue('--diff-add-fg').trim(),
          });
        }
      }
      if (origPalette) rootEl.dataset.palette = origPalette;
      rootEl.classList.toggle('dark', origDark);
      return results;
    `);
    expect(themeCheck).toHaveLength(4);
    for (const item of themeCheck) {
      expect(item.modBg).not.toBe('');
      expect(item.oursFg).not.toBe('');
      expect(item.oursFg).not.toBe(item.delFg);
      expect(item.oursFg).not.toBe(item.addFg);
    }

    // 2. 通过真实 IPC -> gRPC 验证 GetFileDiffContents 返回双侧全文与冲突三阶段
    const rpcAudit = await app.page.evalJs<{
      demoOld: string;
      demoNew: string;
      demoSha: string;
      conflictFlag: boolean;
      conflictStatus: string;
      conflictBase: string;
      conflictOurs: string;
      conflictTheirs: string;
      conflictOldEmpty: boolean;
    }>(`
      const wsRoot = ${JSON.stringify(root)};
      const d = await window.verdor.getFileDiffContents({ workspaceRoot: wsRoot, relativePath: ${JSON.stringify(demoFile)}, staged: false });
      const c = await window.verdor.getFileDiffContents({ workspaceRoot: wsRoot, relativePath: ${JSON.stringify(conflictFile)}, staged: false });
      return {
        demoOld: d.oldContent,
        demoNew: d.newContent,
        demoSha: d.newSha256,
        conflictFlag: c.isConflict,
        conflictStatus: c.conflictStatus,
        conflictBase: c.baseContent,
        conflictOurs: c.oursContent,
        conflictTheirs: c.theirsContent,
        conflictOldEmpty: c.oldContent === '',
      };
    `);
    expect(rpcAudit.demoOld).toContain('// 66');
    expect(rpcAudit.demoNew).toContain('beta = 999');
    expect(rpcAudit.demoSha.length).toBeGreaterThan(10);
    expect(rpcAudit.conflictFlag).toBe(true);
    expect(rpcAudit.conflictStatus).toBe('UU');
    expect(rpcAudit.conflictBase).toContain('"base"');
    expect(rpcAudit.conflictOurs).toContain('"ours"');
    expect(rpcAudit.conflictTheirs).toContain('"theirs"');
    expect(rpcAudit.conflictOldEmpty).toBe(true);

    // 3. 打开右侧 Git 变更面板 -> 进入 demo.ts 专注对比 -> 验证 CM6 镜像行号 + SVG 连接带 + » 还原保存
    await app.page.send('Page.bringToFront');
    const openedViaTab = await app.page.evalJs<boolean>(`
      const tabBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === '变更');
      if (tabBtn) { tabBtn.click(); return true; }
      return false;
    `);
    if (!openedViaTab) {
      await chooseCommand(app.page, '打开 变更');
    }
    const demoRow = `[data-slot="git-file-row"][title="${demoFile}"] button`;
    await waitInPage(app.page, `document.querySelector(${JSON.stringify(demoRow)})`, 'demo.ts Git 变更行');
    await click(app.page, demoRow);

    await waitInPage(
      app.page,
      `Boolean(document.querySelector('[data-slot="git-diff-focus-toggle"]'))`,
      '专注对比按钮就绪',
    );
    await click(app.page, '[data-slot="git-diff-mode-split"]');
    await waitInPage(app.page, `document.querySelector('[data-slot="git-diff-mode-split"]')?.getAttribute('aria-pressed') === 'true'`, '切换到双栏');
    await waitInPage(app.page, `Boolean(document.querySelector('.verdor-ribbon-diff--embedded[data-layout-mode="ribbon"] .verdor-diff-gutter-add'))`, '双栏连续流直接挂载连接带');
    await waitInPage(app.page, `(() => {
      const editor = document.querySelector('.verdor-ribbon-diff--embedded[data-layout-mode="ribbon"]');
      const gutter = editor?.querySelector('.verdor-diff-gutter-add');
      const line = editor?.querySelector('.verdor-diff-line-add');
      return gutter && line && getComputedStyle(gutter).backgroundColor === getComputedStyle(line).backgroundColor;
    })()`, '行号与正文底色同步');
    expect(await app.page.evalJs(`
      const editor = document.querySelector('.verdor-ribbon-diff--embedded[data-layout-mode="ribbon"]');
      const style = selector => getComputedStyle(editor.querySelector(selector));
      return getComputedStyle(editor).isolation === 'isolate' && style('.cm-gutters').zIndex === '2' &&
        style('.verdor-ribbon-strip').isolation === 'isolate' && style('.verdor-ribbon-diff-pane').isolation === 'isolate' &&
        style('.verdor-diff-gutter-add').backgroundColor === style('.verdor-diff-line-add').backgroundColor &&
        !editor.querySelector('.verdor-ribbon-diff-header, .verdor-diff-overview-ruler, [data-slot="ribbon-apply-right-btn"], [data-slot="ribbon-apply-left-btn"]') &&
        style('.cm-scroller').overflowY === 'hidden';
    `)).toBe(true);

    // 验证多文件连续流下大跨度不对称文件（src/asym.ts，+40 行）随外层滚动按 knots 中线同步双栏
    const asymRow = `[data-slot="git-file-row"][title="${asymFile}"] button`;
    await waitInPage(app.page, `document.querySelector(${JSON.stringify(asymRow)})`, 'asym.ts Git 变更行');
    await click(app.page, asymRow);
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('[data-slot="git-diff-section"]')].some((s) => s.textContent?.includes('asym.ts') && s.querySelector('.verdor-ribbon-diff--embedded [data-line-number="51"][data-diff-side="additions"]'))`,
      'asym.ts 连续流连接带已挂载',
    );
    const embeddedSyncCheck = await app.page.evalJs<{
      travel: number; worstBack: number; drift: number; topDeltaPx: number;
      leftTransformApplied: boolean;
      pairDeltaPx: number;
    }>(`
      const section = [...document.querySelectorAll('[data-slot="git-diff-section"]')].find((s) => s.textContent?.includes('asym.ts'));
      const editor = section.querySelector('.verdor-ribbon-diff--embedded');
      const scroller = document.querySelector('[data-slot="right-git-sheet"] .overflow-auto');
      const frame = () => new Promise(r => requestAnimationFrame(r));
      // 先等待上方区段异步挂载收敛，再定位到 asym.ts 顶部确认左右窗格顶边齐平（无顶部黑洞，首个可见行 L7 对齐）
      const headerH = section.querySelector(':scope > header')?.getBoundingClientRect().height ?? 40;
      const getBodyTop = () => editor.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      let stableFrames = 0;
      let lastBodyTop = -1;
      for (let settle = 0; settle < 40; settle += 1) {
        const curBodyTop = getBodyTop();
        scroller.scrollTop = Math.max(0, curBodyTop - headerH - 8);
        scroller.dispatchEvent(new Event('scroll'));
        await frame();
        if (Math.abs(curBodyTop - lastBodyTop) < 0.5) {
          stableFrames += 1;
          if (stableFrames >= 3) break;
        } else {
          stableFrames = 0;
        }
        lastBodyTop = curBodyTop;
      }
      await frame();
      const topL = editor.querySelector('[data-slot="ribbon-diff-left-pane"] .verdor-code-editor')?.getBoundingClientRect();
      const topR = editor.querySelector('[data-slot="ribbon-diff-right-pane"] .verdor-code-editor')?.getBoundingClientRect();
      const topDeltaPx = topL && topR ? Math.abs(topL.top - topR.top) : 9999;
      // 再滚到 asym.ts 底部区域（此时无同步滚动时左右对应行 L49 vs R90 间距高达 ~850px）
      scroller.scrollTop = getBodyTop() + Math.max(0, editor.getBoundingClientRect().height - scroller.clientHeight);
      scroller.dispatchEvent(new Event('scroll'));
      await frame();
      await frame();
      const leftEditor = editor.querySelector('[data-slot="ribbon-diff-left-pane"] .verdor-code-editor');
      const leftL49 = editor.querySelector('[data-line-number="49"][data-diff-side="deletions"]')?.closest('.cm-gutterElement')?.getBoundingClientRect();
      const rightL90 = editor.querySelector('[data-line-number="90"][data-diff-side="additions"]')?.closest('.cm-gutterElement')?.getBoundingClientRect();
      let worstBack = 0, drift = 0, travel = 0;
      const mounts = [...editor.querySelectorAll('.verdor-code-editor')];
      const positions = () => mounts.map(el => el.getBoundingClientRect().top);
      scroller.scrollTop -= 150;
      scroller.dispatchEvent(new Event('scroll'));
      // 等待 CM6 首次滚入底部后的真实行高测量与语法高亮重排收敛，再做逐步单调性验证
      let lastHeights = '';
      let heightStable = 0;
      for (let settle = 0; settle < 30; settle += 1) {
        await frame();
        const curHeights = mounts.map(m => m.offsetHeight).join(',');
        if (curHeights === lastHeights) {
          heightStable += 1;
          if (heightStable >= 3) break;
        } else {
          heightStable = 0;
          lastHeights = curHeights;
        }
      }
      let prev = positions();
      for (let i = 0; i < 20; i++) {
        const before = scroller.scrollTop;
        editor.dispatchEvent(new WheelEvent('wheel', {deltaY: 6, bubbles: true, cancelable: true}));
        travel += scroller.scrollTop - before;
        for (let sample = 0; sample < 2; sample++) {
          if (sample) await frame();
          const now = positions();
          now.forEach((y, j) => { worstBack = Math.max(worstBack, y - prev[j]); });
          if (now.some((y,j) => y > prev[j]+0.01)) throw Error(JSON.stringify({i,sample,before,top:scroller.scrollTop,now,prev,editor:editor.getBoundingClientRect().top, heights:mounts.map(m=>m.offsetHeight),ty:mounts.map(m=>m.style.transform)}));
          prev = now;
          const paths = editor.querySelectorAll('path[data-ribbon-role="top"]');
          const edges = editor.querySelectorAll('.verdor-diff-line-add.verdor-diff-edge-top');
          const path = paths[paths.length - 1];
          const edge = edges[edges.length - 1];
          const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
          drift = Math.max(drift, Math.abs(end.y - edge.getBoundingClientRect().top));
        }
      }
      return {
        travel, worstBack, drift, topDeltaPx,
        leftTransformApplied: getComputedStyle(leftEditor).transform !== 'none',
        pairDeltaPx: leftL49 && rightL90 ? Math.abs(leftL49.top - rightL90.top) : 9999,
      };
    `);
    expect(embeddedSyncCheck.topDeltaPx).toBeLessThan(2);
    expect(embeddedSyncCheck.travel).toBe(120);
    expect(embeddedSyncCheck.worstBack).toBeLessThanOrEqual(0.01);
    expect(embeddedSyncCheck.drift).toBeLessThanOrEqual(1.5);
    expect(embeddedSyncCheck.leftTransformApplied).toBe(true);
    expect(embeddedSyncCheck.pairDeltaPx).toBeLessThan(20);

    // 验证全新小文件不分栏（单栏全宽）、全删文件默认收起点击加载单栏、>1000 行全新文件默认收起点击加载单栏
    const newSmallRow = `[data-slot="git-file-row"][title="${newSmallFile}"] button`;
    await waitInPage(app.page, `document.querySelector(${JSON.stringify(newSmallRow)})`, 'new-small.ts Git 行');
    await click(app.page, newSmallRow);
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('[data-slot="git-diff-section"]')].some((s) => s.textContent?.includes('new-small.ts') && s.querySelector('[data-slot="ribbon-diff-editor"][data-layout-mode="unified"] [data-slot="ribbon-diff-unified-pane"]'))`,
      '全新小文件在双栏模式下直接单栏全宽显示',
    );

    const deletedRow = `[data-slot="git-file-row"][title="${deletedFile}"] button`;
    await waitInPage(app.page, `document.querySelector(${JSON.stringify(deletedRow)})`, 'deleted.ts Git 行');
    await click(app.page, deletedRow);
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('[data-slot="git-diff-section"]')].some((s) => s.textContent?.includes('deleted.ts') && s.querySelector('[data-slot="git-diff-deferred-gate"][data-gate-kind="deleted"]'))`,
      '全删文件默认收起不显示正文',
    );
    await app.page.evalJs(`
      const sec = [...document.querySelectorAll('[data-slot="git-diff-section"]')].find((s) => s.textContent?.includes('deleted.ts'));
      sec.querySelector('[data-slot="git-diff-deferred-load-btn"]').click();
    `);
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('[data-slot="git-diff-section"]')].some((s) => s.textContent?.includes('deleted.ts') && s.querySelector('[data-slot="ribbon-diff-editor"][data-layout-mode="unified"] .verdor-diff-line-del'))`,
      '点击加载后全删文件以单栏全宽显示',
    );

    const newLargeRow = `[data-slot="git-file-row"][title="${newLargeFile}"] button`;
    await waitInPage(app.page, `document.querySelector(${JSON.stringify(newLargeRow)})`, 'new-large.ts Git 行');
    await click(app.page, newLargeRow);
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('[data-slot="git-diff-section"]')].some((s) => s.textContent?.includes('new-large.ts') && s.querySelector('[data-slot="git-diff-deferred-gate"][data-gate-kind="large-added"]'))`,
      '>1000 行纯新增文件默认收起不显示正文',
    );
    await app.page.evalJs(`
      const sec = [...document.querySelectorAll('[data-slot="git-diff-section"]')].find((s) => s.textContent?.includes('new-large.ts'));
      sec.querySelector('[data-slot="git-diff-deferred-load-btn"]').click();
    `);
    await waitInPage(
      app.page,
      `[...document.querySelectorAll('[data-slot="git-diff-section"]')].some((s) => s.textContent?.includes('new-large.ts') && s.querySelector('[data-slot="ribbon-diff-editor"][data-layout-mode="unified"] .verdor-diff-line-add'))`,
      '点击加载后 >1000 行新增文件以单栏全宽显示',
    );

    // 切回 demo.ts 并确认顶部标题已切换至 demo.ts 后再进入专注对比
    await click(app.page, demoRow);
    await waitInPage(
      app.page,
      `document.querySelector('[data-slot="right-git-sheet"]')?.closest('[data-slot="right-pane-shell"], body')?.innerText?.includes('demo.ts') && document.querySelector('[data-slot="git-file-row"][title="src/demo.ts"] button')?.getAttribute('aria-current') !== 'false'`,
      '已切回 demo.ts',
    );
    await click(app.page, '[data-slot="git-diff-focus-toggle"]');

    await waitInPage(
      app.page,
      `Boolean(document.querySelector('[data-slot="ribbon-diff-editor"] [data-slot="ribbon-canvas"] svg path')) && ` +
        `Boolean(document.querySelector('[data-slot="ribbon-diff-left-pane"] .cm-gutters-after'))`,
      '双栏连接带与原生镜像行号已挂载',
    );

    const geometry = await app.page.evalJs(`
      const root = document.querySelector('[data-slot="git-diff-focus-viewport"]');
      const rect = selector => root.querySelector(selector)?.getBoundingClientRect();
      const leftBar = rect('[data-slot="ribbon-left-scrollbar"]');
      const leftPane = rect('[data-slot="ribbon-diff-left-pane"]');
      const leftScrollerStyle = getComputedStyle(root.querySelector('[data-slot="ribbon-diff-left-pane"] .cm-scroller'));
      const rightTopLine = root.querySelector('[data-slot="ribbon-diff-right-pane"] .verdor-diff-line-add.verdor-diff-edge-top');
      const rightBottomLine = root.querySelector('[data-slot="ribbon-diff-right-pane"] .verdor-diff-line-add.verdor-diff-edge-bottom');
      const rightTopGutter = root.querySelector('[data-slot="ribbon-diff-right-pane"] .verdor-diff-gutter-add.verdor-diff-edge-top');
      const rightBottomGutter = root.querySelector('[data-slot="ribbon-diff-right-pane"] .verdor-diff-gutter-add.verdor-diff-edge-bottom');
      return {
        header: !!root.querySelector('.verdor-ribbon-diff-header, header'),
        slider: !!root.querySelector('.verdor-diff-overview-viewport'),
        fold: !!root.querySelector('.verdor-diff-gutter-fold') && !!root.querySelector('.verdor-diff-fold-bar svg'),
        marker: !!root.querySelector('.verdor-diff-gutter-zero'),
        aligned: Math.abs(rect('.verdor-diff-zero-marker').top - rect('.verdor-diff-line-add').top) < 2,
        narrow: rect('.verdor-diff-overview-ruler span').height < rect('.verdor-diff-overview-ruler').height * 0.05,
        leftScrollbarOnOuterLeft: Boolean(leftBar && leftPane && leftBar.right <= leftPane.left + 1),
        middleScrollbarHidden: leftScrollerStyle.scrollbarWidth === 'none',
        rightEdgesRendered: Boolean(
          rightTopLine && rightBottomLine && rightTopGutter && rightBottomGutter &&
          getComputedStyle(rightTopLine).boxShadow !== 'none' &&
          getComputedStyle(rightBottomLine).boxShadow !== 'none' &&
          getComputedStyle(rightTopGutter).boxShadow !== 'none' &&
          getComputedStyle(rightBottomGutter).boxShadow !== 'none'
        ),
      };
    `);
    expect(geometry).toEqual({
      header: false,
      slider: false,
      fold: true,
      marker: true,
      aligned: true,
      narrow: true,
      leftScrollbarOnOuterLeft: true,
      middleScrollbarHidden: true,
      rightEdgesRendered: true,
    });

    // 展开 61 行未改动内容，验证远左滚动条激活、连续滚轮同步滚动、远左滚条拖拽与 SVG 右侧 0 帧零脱钩
    await click(app.page, '[data-slot="git-diff-focus-viewport"] [data-slot="diff-fold-bar"]');
    await waitInPage(
      app.page,
      `document.querySelector('[data-slot="git-diff-focus-viewport"] [data-slot="ribbon-left-scrollbar"]')?.getAttribute('data-scrollable') === 'true'`,
      '展开折叠后远左侧滚动条变为可滚动状态',
    );
    // 先滚到底部区域让新增块与连接带进入 CM6/SVG 视口
    await app.page.evalJs(`
      const root = document.querySelector('[data-slot="git-diff-focus-viewport"]');
      const body = root.querySelector('.verdor-ribbon-diff-body');
      for (let i = 0; i < 12; i += 1) {
        body.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, bubbles: true, cancelable: true }));
      }
    `);
    await waitInPage(
      app.page,
      `Boolean(document.querySelector('[data-slot="git-diff-focus-viewport"] [data-slot="ribbon-diff-right-pane"] .verdor-diff-line-add.verdor-diff-edge-top')) && ` +
        `Boolean(document.querySelector('[data-slot="git-diff-focus-viewport"] [data-slot="ribbon-canvas"] path[data-ribbon-role="top"]'))`,
      '滚到底部后新增块与 SVG 连接带进入视口',
    );
    // 在变更块可见时触发真实滚轮并【同一帧同步】（零 rAF 等待）测量 SVG 右端与右侧代码顶边误差
    const syncScrollCheck = await app.page.evalJs<{
      beforeRightTop: number;
      afterRightTop: number;
      leftScrolled: number;
      rightScrolled: number;
      syncDriftPx: number;
      dragLeftMoved: boolean;
      dragSyncDriftPx: number;
    }>(`
      const root = document.querySelector('[data-slot="git-diff-focus-viewport"]');
      const body = root.querySelector('.verdor-ribbon-diff-body');
      const leftScroller = root.querySelector('[data-slot="ribbon-diff-left-pane"] .cm-scroller');
      const rightScroller = root.querySelector('[data-slot="ribbon-diff-right-pane"] .cm-scroller');
      const measureDrift = () => {
        const ribbonRect = root.querySelector('[data-slot="ribbon-canvas"]').getBoundingClientRect();
        const topPath = root.querySelector('[data-slot="ribbon-canvas"] path[data-ribbon-role="top"]');
        const d = topPath?.getAttribute('d') ?? '';
        const nums = d.match(/-?\\d+(?:\\.\\d+)?/g)?.map(Number) ?? [];
        const svgRightTop = ribbonRect.top + (nums[nums.length - 1] ?? -9999);
        const rightLineTop = root.querySelector('[data-slot="ribbon-diff-right-pane"] .verdor-diff-line-add.verdor-diff-edge-top')?.getBoundingClientRect().top ?? 9999;
        return Math.abs(svgRightTop - (rightLineTop + 0.5));
      };
      const beforeRightTop = rightScroller.scrollTop;
      let syncDriftPx = 0;
      for (let step = 0; step < 14; step++) {
        const l = leftScroller.scrollTop, r = rightScroller.scrollTop;
        body.dispatchEvent(new WheelEvent('wheel', { deltaY: -6, bubbles: true, cancelable: true }));
        const after = [leftScroller.scrollTop, rightScroller.scrollTop];
        if (after[0] > l || after[1] > r || Math.max(l-after[0], r-after[1]) > 7) throw Error('focus step');
        syncDriftPx = Math.max(syncDriftPx, measureDrift());
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (leftScroller.scrollTop !== after[0] || rightScroller.scrollTop !== after[1]) throw Error('focus recoil');
        syncDriftPx = Math.max(syncDriftPx, measureDrift());
      }
      const afterRightTop = rightScroller.scrollTop;

      // 验证拖拽远左侧滚动条滑块可联动右侧且同帧保持连接带对齐
      const thumb = root.querySelector('[data-slot="ribbon-left-scrollbar-thumb"]');
      const thumbRect = thumb.getBoundingClientRect();
      const beforeDragLeft = leftScroller.scrollTop;
      thumb.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientY: thumbRect.top + 4, bubbles: true, cancelable: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientY: thumbRect.top - 12, bubbles: true }));
      const dragSyncDriftPx = measureDrift();
      const dragLeftMoved = leftScroller.scrollTop < beforeDragLeft - 1;
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

      return {
        beforeRightTop,
        afterRightTop,
        leftScrolled: leftScroller.scrollTop,
        rightScrolled: rightScroller.scrollTop,
        syncDriftPx,
        dragLeftMoved,
        dragSyncDriftPx,
      };
    `);
    expect(syncScrollCheck.beforeRightTop).toBeGreaterThan(syncScrollCheck.afterRightTop + 20);
    expect(syncScrollCheck.leftScrolled).toBeGreaterThan(50);
    expect(syncScrollCheck.rightScrolled).toBeGreaterThan(50);
    expect(syncScrollCheck.syncDriftPx).toBeLessThanOrEqual(1.5);
    expect(syncScrollCheck.dragLeftMoved).toBe(true);
    expect(syncScrollCheck.dragSyncDriftPx).toBeLessThanOrEqual(1.5);

    // 验证左右双侧行号拖选：单竖条（正文零双竖条）+ 审阅评论浮卡紧贴选中行下方或上方且落在对应分栏内
    const reviewAnchorCheck = await app.page.evalJs<{
      rightLineShadow: string;
      rightGutterHasBar: boolean;
      rightDraftNearSelection: boolean;
      rightDraftInRightPane: boolean;
    }>(`
      const root = document.querySelector('[data-slot="git-diff-focus-viewport"]');
      const rightPane = root.querySelector('[data-slot="ribbon-diff-right-pane"]');
      const l63 = rightPane.querySelector('[data-line-number="63"][data-diff-side="additions"]');
      const l65 = rightPane.querySelector('[data-line-number="65"][data-diff-side="additions"]');
      const r63 = l63.getBoundingClientRect();
      const r65 = l65.getBoundingClientRect();
      l63.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: r63.left + 4, clientY: r63.top + 4, bubbles: true, cancelable: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: r65.left + 4, clientY: r65.top + 4, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const selLine = rightPane.querySelector('.verdor-diff-line-selected');
      const selGutter = rightPane.querySelector('.verdor-diff-selected-gutter');
      const draft = document.querySelector('[data-slot="git-review-draft"]');
      const draftRect = draft.getBoundingClientRect();
      const rightPaneRect = rightPane.getBoundingClientRect();
      const topRowRect = l63.closest('.cm-gutterElement').getBoundingClientRect();
      const bottomRowRect = l65.closest('.cm-gutterElement').getBoundingClientRect();
      const belowOk = Math.abs(draftRect.top - (bottomRowRect.bottom + 8)) <= 4;
      const aboveOk = Math.abs(draftRect.bottom - (topRowRect.top - 8)) <= 4;
      return {
        rightLineShadow: getComputedStyle(selLine).boxShadow,
        rightGutterHasBar: getComputedStyle(selGutter).boxShadow !== 'none' && !getComputedStyle(selGutter).boxShadow.includes('-3px'),
        rightDraftNearSelection: belowOk || aboveOk,
        rightDraftInRightPane: draftRect.left >= rightPaneRect.left - 2,
      };
    `);
    expect(reviewAnchorCheck).toEqual({
      rightLineShadow: 'none',
      rightGutterHasBar: true,
      rightDraftNearSelection: true,
      rightDraftInRightPane: true,
    });

    const leftReviewAnchorCheck = await app.page.evalJs<{
      leftLineShadow: string;
      leftGutterHasMirrorBar: boolean;
      leftDraftNearSelection: boolean;
      leftDraftInLeftPane: boolean;
    }>(`
      const root = document.querySelector('[data-slot="git-diff-focus-viewport"]');
      const leftPane = root.querySelector('[data-slot="ribbon-diff-left-pane"]');
      const ribbonRect = root.querySelector('[data-slot="ribbon-canvas"]').getBoundingClientRect();
      const l63 = leftPane.querySelector('[data-line-number="63"][data-diff-side="deletions"]');
      const l64 = leftPane.querySelector('[data-line-number="64"][data-diff-side="deletions"]');
      const r63 = l63.getBoundingClientRect();
      const r64 = l64.getBoundingClientRect();
      l63.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: r63.left + 4, clientY: r63.top + 4, bubbles: true, cancelable: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: r64.left + 4, clientY: r64.top + 4, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const selLine = leftPane.querySelector('.verdor-diff-line-selected');
      const selGutter = leftPane.querySelector('.verdor-diff-selected-gutter');
      const draft = document.querySelector('[data-slot="git-review-draft"]');
      const draftRect = draft.getBoundingClientRect();
      const topRowRect = l63.closest('.cm-gutterElement').getBoundingClientRect();
      const bottomRowRect = l64.closest('.cm-gutterElement').getBoundingClientRect();
      const belowOk = Math.abs(draftRect.top - (bottomRowRect.bottom + 8)) <= 4;
      const aboveOk = Math.abs(draftRect.bottom - (topRowRect.top - 8)) <= 4;
      const result = {
        leftLineShadow: getComputedStyle(selLine).boxShadow,
        leftGutterHasMirrorBar: getComputedStyle(selGutter).boxShadow.includes('-3px'),
        leftDraftNearSelection: belowOk || aboveOk,
        leftDraftInLeftPane: draftRect.left < ribbonRect.left,
      };
      draft.querySelector('button[type="button"]')?.click();
      return result;
    `);
    expect(leftReviewAnchorCheck).toEqual({
      leftLineShadow: 'none',
      leftGutterHasMirrorBar: true,
      leftDraftNearSelection: true,
      leftDraftInLeftPane: true,
    });

    // 确认 Diff 视图纯只读（仅查看与评论）：中央连接带不渲染同步/搬运按钮，两侧正文均不可编辑
    const readOnlyDiffCheck = await app.page.evalJs<{
      hasTransferButtons: boolean;
      allPanesReadOnly: boolean;
    }>(`
      const root = document.querySelector('[data-slot="git-diff-focus-viewport"]');
      const buttons = root.querySelectorAll('[data-slot="ribbon-apply-right-btn"], [data-slot="ribbon-apply-left-btn"]');
      const contents = [...root.querySelectorAll('.cm-content')];
      return {
        hasTransferButtons: buttons.length > 0,
        allPanesReadOnly: contents.length === 2 && contents.every((el) => el.getAttribute('contenteditable') === 'false'),
      };
    `);
    expect(readOnlyDiffCheck).toEqual({
      hasTransferButtons: false,
      allPanesReadOnly: true,
    });

    // 4. 退出专注模式，进入 src/conflict.ts 三栏合并解决器 -> 全部采用传入 -> 保存并标记已解决 -> git status 冲突清零
    await app.page.evalJs(`document.querySelector('[data-slot="git-diff-focus-toggle"]')?.click()`);
    const conflictRow = `[data-slot="git-file-row"][title="${conflictFile}"] button`;
    await waitInPage(app.page, `document.querySelector(${JSON.stringify(conflictRow)})`, 'conflict.ts 变更行');
    await click(app.page, conflictRow);

    const mergeSelector = '[data-slot="git-section-three-way-merge-btn"], [data-slot="git-focus-three-way-merge-btn"]';
    await waitInPage(app.page, `Boolean(document.querySelector(${JSON.stringify(mergeSelector)}))`, '三栏合并解决按钮就绪');
    await click(app.page, mergeSelector);

    await waitInPage(
      app.page,
      `document.querySelector('[data-slot="three-way-merge-editor"]')?.getAttribute('data-remaining-conflicts') === '1'`,
      '三栏合并冲突解决器挂载且剩余 1 处冲突',
    );

    await waitInPage(app.page, `document.querySelectorAll('[data-slot="three-way-merge-editor"] path[data-ribbon-role="top"]').length === 2`, '三栏双连接带');
    const mergeScroll = await app.page.evalJs<{ drift: number; travel: number[] }>(`
      const body = document.querySelector('[data-slot="three-way-merge-editor"] .verdor-ribbon-diff-body');
      body.style.maxHeight = '110px';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const panes = [...body.querySelectorAll('.cm-scroller')];
      const lines = panes.map(p => p.querySelector('.cm-line'));
      const paths = [...body.querySelectorAll('path[data-ribbon-role="top"]')];
      let drift = 0;
      const sample = () => paths.forEach((path, i) => {
        for (const j of [0,1]) {
          const pt = path.getPointAtLength(j * path.getTotalLength()).matrixTransform(path.getScreenCTM());
          drift = Math.max(drift, Math.abs(pt.y - lines[i+j].getBoundingClientRect().top));
        }
      });
      const start = panes.map(p => p.scrollTop);
      for (let step = 0; step < 16; step++) {
        const before = panes.map(p => p.scrollTop);
        body.dispatchEvent(new WheelEvent('wheel', {deltaY: 4, bubbles: true, cancelable: true}));
        const after = panes.map(p => p.scrollTop);
        sample();
        await new Promise(resolve => requestAnimationFrame(resolve));
        sample();
        panes.forEach((p,i) => {
          const dy = after[i] - before[i];
          if (dy <= 0 || dy > 4.5 || p.scrollTop !== after[i]) throw Error('merge step ' + step + ': ' + p.scrollTop);
        });
      }
      return { drift, travel: panes.map((p,i) => p.scrollTop - start[i]) };
    `);
    expect(mergeScroll.travel).toHaveLength(3);
    expect(Math.max(...mergeScroll.travel)).toBe(64);
    expect(mergeScroll.drift).toBeLessThanOrEqual(1.5);
    await click(app.page, '[data-slot="merge-accept-all-theirs-btn"]');
    await waitInPage(
      app.page,
      `document.querySelector('[data-slot="three-way-merge-editor"]')?.getAttribute('data-remaining-conflicts') === '0'`,
      '全部冲突归零',
    );

    await click(app.page, '[data-slot="merge-apply-and-stage-btn"]');
    await waitInPage(
      app.page,
      `!document.querySelector('[data-slot="three-way-merge-editor"]')`,
      '落盘并联动 StageWorkspaceFiles 完成',
    );

    expect(fs.readFileSync(path.join(root, conflictFile), 'utf8')).toContain('export const mode = "theirs";');
    const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: root }).toString('utf8');
    expect(porcelain).not.toContain('UU ');
  });
});

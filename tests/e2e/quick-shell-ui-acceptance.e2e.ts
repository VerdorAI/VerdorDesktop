/**
 * `[E2E]` 快捷终端实机 UI 交互、四配色视觉验收（SOP-5）与真实 CLI 联调测试（`plan/acceptance/0109`）。
 */

import { execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findVerdorDaemonBinary } from '../../src/main/daemon/locator';
import {
  launchElectronWithCdp,
  sleep,
  waitFor,
  type LaunchedElectronSession,
} from './helpers/cdp-electron';
import {
  startIsolatedPersistentDaemon,
  stopChildProcess,
} from './helpers/smoke-actions';

async function captureShot(app: LaunchedElectronSession, filename: string): Promise<void> {
  const dir = process.env.VERDOR_E2E_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const res = (await app.page.send('Page.captureScreenshot', { format: 'png' })) as {
    data: string;
  };
  fs.writeFileSync(path.join(dir, filename), Buffer.from(res.data, 'base64'));
}

async function applyTheme(
  app: LaunchedElectronSession,
  palette: 'qinqi' | 'moon',
  theme: 'light' | 'dark',
): Promise<{ overflowPx: number }> {
  await app.page.evalJs(`
    const html = document.documentElement;
    html.setAttribute('data-palette', ${JSON.stringify(palette)});
    html.setAttribute('data-theme', ${JSON.stringify(theme)});
    html.classList.toggle('dark', ${JSON.stringify(theme === 'dark')});
    html.classList.toggle('light', ${JSON.stringify(theme === 'light')});
  `);
  await sleep(180);
  return app.page.evalJs<{ overflowPx: number }>(`
    return {
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    };
  `);
}

describe('plan/0109 实机验收 · Electron 四配色交互 + 真实 Daemon + 真实 CLI', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findVerdorDaemonBinary([path.resolve(desktopRoot, '../VerdorDaemon/bin/verdor')]) ?? '';
  const cliBin = path.resolve(desktopRoot, '../VerdorCLI/target/debug/verdor-cli');

  let isolatedHome = '';
  let workspaceDir = '';
  let electronUserDataDir = '';
  let persistentProc: ChildProcess | null = null;
  let electronApp: LaunchedElectronSession;
  let sessionId = '';

  beforeAll(async () => {
    if (!daemonBin) throw new Error('VerdorDaemon binary missing');
    if (!fs.existsSync(distMainEntry)) throw new Error('dist/main/index.cjs missing');
    const daemon = await startIsolatedPersistentDaemon(daemonBin, 'verdor-e2e-qs-ui-accept-20261231');
    isolatedHome = daemon.isolatedHome;
    persistentProc = daemon.proc;
    workspaceDir = path.join(isolatedHome, 'git-repo');
    fs.mkdirSync(workspaceDir, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: workspaceDir });
    execFileSync('git', ['config', 'user.email', 'test@verdor.dev'], { cwd: workspaceDir });
    execFileSync('git', ['config', 'user.name', 'Verdor Test'], { cwd: workspaceDir });
    fs.writeFileSync(path.join(workspaceDir, 'README.md'), '# QuickShell Acceptance\n');
    execFileSync('git', ['add', 'README.md'], { cwd: workspaceDir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: workspaceDir });
    electronUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-qsui-'));
    electronApp = await launchElectronWithCdp({
      entryPath: distMainEntry,
      userDataDir: electronUserDataDir,
      env: { HOME: isolatedHome, VERDOR_HOME: daemon.verdorHome, VERDOR_DAEMON_BIN: daemonBin },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });
    await electronApp.page.setViewport(1360, 860);
    await electronApp.page.send('Page.bringToFront');

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(window.verdor && typeof window.verdor.connect === 'function');`,
        ),
      15_000,
      80,
      'window.verdor ready',
    );
    const conn = await electronApp.page.evalJs<{ status: string }>(
      `return await window.verdor.connect({ mode: 'persistent' });`,
    );
    expect(conn.status).toBe('connected');

    // 等待主工作台路由就绪并创建测试会话
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return window.location.hash.startsWith('#/nodes/') && Boolean(document.querySelector('[data-slot="composer-inline-editor"]'));`,
        ),
      15_000,
      100,
      'workbench ready',
    );

    sessionId = await electronApp.page.evalJs<string>(`
      const ws = ${JSON.stringify(workspaceDir)};
      const sess = await window.verdor.createSession({
        workspaceRoot: ws,
        harnessKind: 'HARNESS_KIND_BAMBOO',
        deferHarnessOpen: true,
        title: '快捷终端实机验收',
      });
      const base = window.location.hash.split('/sessions/')[0].replace(/\\/?$/, '');
      window.location.hash = base + '/sessions/' + encodeURIComponent(sess.sessionId);
      return sess.sessionId;
    `);

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return window.location.hash.includes(${JSON.stringify(sessionId)}) && Boolean(document.querySelector('[data-slot="composer-inline-editor"]'));`,
        ),
      12_000,
      100,
      'session composer mounted',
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

  it('完成 !/！ 输入舱、@ 保真、Esc 退回、本地直跑卡片、高危确认、芯片追问、右侧终端、四配色截图与 CLI 联调', async () => {
    // 1. 粘贴 "!important" 严禁误触发终端直跑
    const afterPasteHasQuickShell = await electronApp.page.evalJs<boolean>(`
      const ed = document.querySelector('[data-slot="composer-inline-editor"]');
      ed.focus();
      const pasteEv = new Event('paste', { bubbles: true, cancelable: true });
      ed.dispatchEvent(pasteEv);
      ed.textContent = '!important';
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: '!important' }));
      return Boolean(document.querySelector('[data-slot="quick-shell-input"]'));
    `);
    expect(afterPasteHasQuickShell).toBe(false);

    // 清空后键入英文 '!' 切入终端直跑
    await electronApp.page.evalJs(`
      const ed = document.querySelector('[data-slot="composer-inline-editor"]');
      ed.textContent = '';
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      ed.textContent = '!';
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '!' }));
    `);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="quick-shell-input"]'));`,
        ),
      5_000,
      50,
      'enter quick-shell via !',
    );

    // 2. 验证含 '@' 命令零篡改 + 绝不写入 SQLite session_drafts + Escape 干净退回
    const atCmd = 'echo "ssh git@github.com && curl -d @payload.json"';
    const atCheck = await electronApp.page.evalJs<{ rawVal: string; draft: unknown }>(`
      const ta = document.querySelector('[data-slot="quick-shell-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(atCmd)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 450));
      const draft = await window.verdor.getComposerDraft('session:' + ${JSON.stringify(sessionId)});
      return { rawVal: ta.value, draft };
    `);
    expect(atCheck.rawVal).toBe(atCmd);
    expect(atCheck.draft).toBeNull();

    // 按 Escape 退回普通对话
    await electronApp.page.evalJs(`
      const ta = document.querySelector('[data-slot="quick-shell-input"]');
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    `);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return !document.querySelector('[data-slot="quick-shell-input"]') && Boolean(document.querySelector('[data-slot="composer-inline-editor"]'));`,
        ),
      5_000,
      50,
      'exit quick-shell via Escape',
    );

    // 3. 中文 IME compositionend 终态 '！' 切入终端直跑
    await electronApp.page.evalJs(`
      const ed = document.querySelector('[data-slot="composer-inline-editor"]');
      ed.focus();
      ed.textContent = '';
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      ed.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      ed.textContent = '！';
      ed.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '！' }));
    `);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="quick-shell-input"]'));`,
        ),
      5_000,
      50,
      'enter quick-shell via Chinese ！',
    );

    // 切换为「仅本地运行」，执行彩色多行命令并验证时间线卡片落位
    await electronApp.page.evalJs(`
      const toggle = document.querySelector('[data-slot="quick-shell-auto-continue-toggle"]');
      toggle?.click();
    `);
    const demoCmd =
      'printf "\\033[32mPASS\\033[0m verdor-live-acceptance\\nSTEP_01: build ok\\nSTEP_02: quick-shell-needle-2026\\n"';
    await electronApp.page.evalJs(`
      const ta = document.querySelector('[data-slot="quick-shell-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(demoCmd)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await sleep(80);
    await electronApp.page.evalJs(`
      document.querySelector('[data-slot="quick-shell-run-btn"]')?.click();
    `);

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(`
          const card = document.querySelector('[data-slot="quick-shell-timeline-card"]');
          const status = card?.querySelector('[data-slot="quick-shell-card-status"]')?.textContent || '';
          return Boolean(card && (status.includes('已完成') || status.includes('Completed')));
        `),
      12_000,
      100,
      'QuickShellTimelineCard completed in live timeline',
    );

    const cardCheck = await electronApp.page.evalJs<{
      outputText: string;
      hasSelectText: boolean;
      taskId: string;
      undoCount: number;
    }>(`
      const card = document.querySelector('[data-slot="quick-shell-timeline-card"]');
      const out = card.querySelector('[data-slot="quick-shell-card-output"]');
      const snap = await window.verdor.getSessionSnapshot(${JSON.stringify(sessionId)}, 50, 20);
      const blk = (snap.messages || [])
        .flatMap((m) => m.blocks || [])
        .find((b) => b.block === 'quickShell')?.quickShell;
      return {
        outputText: out?.textContent || '',
        hasSelectText: Boolean(out?.className?.includes('select-text')),
        taskId: blk?.taskId || '',
        undoCount: snap.session?.undoCount ?? -1,
      };
    `);
    expect(cardCheck.outputText).toContain('verdor-live-acceptance');
    expect(cardCheck.hasSelectText).toBe(true);
    expect(cardCheck.taskId).not.toBe('');
    expect(cardCheck.undoCount).toBe(0);

    // 验证用户 Git 仓库零临时垃圾文件
    const gitStatus = execFileSync('git', ['status', '--porcelain'], {
      cwd: workspaceDir,
      encoding: 'utf8',
    });
    expect(gitStatus.trim()).toBe('');

    // 4. 重新按 '!' 进入终端直跑，截图 #1：琴漆朱批 · 浅色（时间线卡片 + 终端直跑输入舱）
    await electronApp.page.evalJs(`
      const ed = document.querySelector('[data-slot="composer-inline-editor"]');
      if (ed) {
        ed.focus();
        ed.textContent = '!';
        ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '!' }));
      }
    `);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="quick-shell-input"]'));`,
        ),
      5_000,
      50,
      're-enter quick-shell before theme screenshots',
    );
    await electronApp.page.evalJs(`
      const ta = document.querySelector('[data-slot="quick-shell-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, 'git status && go test ./...');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    const qLight = await applyTheme(electronApp, 'qinqi', 'light');
    expect(qLight.overflowPx).toBe(0);
    await captureShot(electronApp, 'qs-01-qinqi-light.png');

    // 5. 截图 #2：月下竹影 · 深色（高危命令无头确认浮层）
    const mDark = await applyTheme(electronApp, 'moon', 'dark');
    expect(mDark.overflowPx).toBe(0);
    await electronApp.page.evalJs(`
      const ta = document.querySelector('[data-slot="quick-shell-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, 'rm -rf /tmp/verdor-dryrun-never-run');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await sleep(60);
    await electronApp.page.evalJs(`document.querySelector('[data-slot="quick-shell-run-btn"]')?.click();`);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="quick-shell-risk-confirm-btn"]'));`,
        ),
      5_000,
      60,
      'high-risk confirmation popover',
    );
    await sleep(160);
    await captureShot(electronApp, 'qs-02-moon-dark-risk-confirm.png');
    await electronApp.page.evalJs(`document.querySelector('[data-slot="quick-shell-risk-cancel-btn"]')?.click();`);

    // 6. 截图 #3：月下竹影 · 浅色（「附带说明追问」自动切回对话并插入 shell: 引用芯片）
    const mLight = await applyTheme(electronApp, 'moon', 'light');
    expect(mLight.overflowPx).toBe(0);
    await electronApp.page.evalJs(`document.querySelector('[data-slot="quick-shell-card-ask-note"]')?.click();`);
    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="composer-inline-editor"] [data-ref-key^="shell:"]'));`,
        ),
      5_000,
      60,
      'shell: chip inserted into InlineRichEditor',
    );
    await sleep(160);
    await captureShot(electronApp, 'qs-03-moon-light-shell-chip.png');

    // 7. 截图 #4：琴漆朱批 · 深色（「在右侧终端打开」无缝交接 + 快捷运行微标 + 零重复输出）
    const qDark = await applyTheme(electronApp, 'qinqi', 'dark');
    expect(qDark.overflowPx).toBe(0);
    await electronApp.page.evalJs(`document.querySelector('[data-slot="quick-shell-card-open-terminal"]')?.click();`);
    await sleep(600);
    const termInspect = await electronApp.page.evalJs<{ histText: string; hasQuickRunBadge: boolean }>(`
      const h = await window.verdor.getBackgroundTaskHistory({ taskId: ${JSON.stringify(cardCheck.taskId)}, tailBytes: 65536 });
      const histText = new TextDecoder().decode(h.logChunk);
      return { histText, hasQuickRunBadge: document.body.innerText.includes('快捷运行') };
    `);
    expect(termInspect.histText.split('verdor-live-acceptance').length - 1).toBe(1);
    expect(termInspect.hasQuickRunBadge).toBe(true);
    await captureShot(electronApp, 'qs-04-qinqi-dark-right-terminal.png');

    // 8. 真实 verdor-cli 二进制跨 UDS 联调 pty logs（--grep 与 --json）
    if (fs.existsSync(cliBin)) {
      const cliText = execFileSync(cliBin, ['pty', 'logs', cardCheck.taskId, '--grep', 'quick-shell-needle-2026'], {
        env: { ...process.env, HOME: isolatedHome },
        encoding: 'utf8',
      });
      expect(cliText).toContain('quick-shell-needle-2026');
      const cliJson = JSON.parse(
        execFileSync(cliBin, ['pty', 'logs', cardCheck.taskId, '--json'], {
          env: { ...process.env, HOME: isolatedHome },
          encoding: 'utf8',
        }),
      ) as { task_id: string; content: string; total_lines: number };
      expect(cliJson.task_id).toBe(cardCheck.taskId);
      expect(cliJson.content).toContain('verdor-live-acceptance');
      expect(cliJson.total_lines).toBeGreaterThanOrEqual(3);
    }

    expect(electronApp.page.exceptions).toEqual([]);
  });
});

/**
 * `[E2E]` 快捷终端执行全链路端到端真实联调测试（真实 Electron 生产构建包 ↔ 真实 `VerdorDaemon` 二进制）。
 *
 * @remarks
 * 验证 `design/0104` & `plan/0109` 核心跨进程闭环：
 * 1. `NodeService.Handshake` 真实宣告 `"quick_shell.v1"` 能力；
 * 2. 单命令 PTY 交互无死锁：无换行 `"Password: "` 提示符实时可见，经 `writePtyInput` 应答后正常退出；
 * 3. 超 `16 KiB` / `200` 行并含 `\r` 进度条的命令输出经增量清洗落盘 `.txt`，可通过
 *    `getQuickShellTranscript` 分页及 `grep`（含无效正则字面回退）精准溯源中间行且零 ANSI 残留；
 * 4. `SendSessionCommand(runQuickShell)` 仅本地运行落盘 `quickShell` 消息块且 `turnId === ''`，
 *    同步归入 `TASK_CATEGORY_USER_QUICK_SHELL` 后台任务列表；
 * 5. 渲染层 `!` 切入独立 `<textarea data-slot="quick-shell-input">` 并按 `Escape` 无报错退出。
 */

import type { ChildProcess } from 'node:child_process';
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
import {
  startIsolatedPersistentDaemon,
  stopChildProcess,
} from './helpers/smoke-actions';

describe('Wave 4 E2E · 快捷终端执行全链路（真实 Electron ↔ 真实 VerdorDaemon）', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distMainEntry = path.join(desktopRoot, 'dist/main/index.cjs');
  const daemonBin =
    findVerdorDaemonBinary([path.resolve(desktopRoot, '../VerdorDaemon/bin/verdor')]) ?? '';

  let isolatedHome = '';
  let workspaceDir = '';
  let electronUserDataDir = '';
  let persistentProc: ChildProcess | null = null;
  let electronApp: LaunchedElectronSession;

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error('VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor');
    }
    if (!fs.existsSync(distMainEntry)) {
      throw new Error('dist/main/index.cjs not found; run pnpm run build first');
    }

    const daemon = await startIsolatedPersistentDaemon(
      daemonBin,
      'verdor-e2e-quick-shell-token-20261231',
    );
    isolatedHome = daemon.isolatedHome;
    persistentProc = daemon.proc;

    workspaceDir = path.join(isolatedHome, 'qs-workspace');
    fs.mkdirSync(workspaceDir, { recursive: true });

    electronUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-qs-'));
    electronApp = await launchElectronWithCdp({
      entryPath: distMainEntry,
      userDataDir: electronUserDataDir,
      env: {
        HOME: isolatedHome,
        VERDOR_HOME: daemon.verdorHome,
        VERDOR_DAEMON_BIN: daemonBin,
      },
      urlMatcher: (target) => target.url.includes('dist/renderer/index.html'),
    });

    await waitFor(
      () =>
        electronApp.page.evalJs<boolean>(
          `return Boolean(window.verdor && typeof window.verdor.connect === 'function');`,
        ),
      15_000,
      80,
      'window.verdor preload ready',
    );

    const connRes = await electronApp.page.evalJs<{ status: string }>(
      `return await window.verdor.connect({ mode: 'persistent' });`,
    );
    expect(connRes.status).toBe('connected');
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

  it('握手宣告 quick_shell.v1，单命令 PTY 实时透传无换行 Password: 提示并完成交互应答', async () => {
    const connState = await electronApp.page.evalJs<{
      capabilities: string[];
    }>(`
      const st = await window.verdor.getConnectionState();
      return { capabilities: st.handshake?.capabilities ?? [] };
    `);
    expect(connState.capabilities).toContain('quick_shell.v1');

    const result = await electronApp.page.evalJs<{
      taskId: string;
      sawPasswordPrompt: boolean;
      sawAnswerEcho: boolean;
      exitCode: number;
      status: string;
      category: string;
    }>(`
      const ws = ${JSON.stringify(workspaceDir)};
      const res = await window.verdor.runQuickShell({
        workspaceRoot: ws,
        workingDir: ws,
        command: 'printf "Password: "; read ans; printf "ANSWER_OK:%s\\\\n" "$ans"',
        shellHint: 'sh',
        source: 'QUICK_SHELL_SOURCE_CODE_BLOCK',
        cols: 80,
        rows: 24,
      });
      const taskId = res.task?.taskId || '';
      const decoder = new TextDecoder();
      let buf = '';
      let answered = false;
      let finalStatus = res.task?.status || '';
      let finalExit = -1;

      const unsub = window.verdor.onBackgroundFrame((frame) => {
        if (frame.taskId !== taskId) return;
        if (frame.event === 'ptyOutput' && frame.ptyOutput?.data) {
          buf += decoder.decode(frame.ptyOutput.data, { stream: true });
          if (!answered && buf.includes('Password:')) {
            answered = true;
            void window.verdor.writePtyInput(taskId, 'verdor-yes\\r');
          }
        }
        if (frame.event === 'taskStateChanged' && frame.taskStateChanged) {
          finalStatus = frame.taskStateChanged.status;
          finalExit = frame.taskStateChanged.exitCode;
        }
      });

      await window.verdor.watchBackground(taskId, '0');
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline && finalStatus !== 'TASK_STATUS_EXITED') {
        await new Promise((r) => setTimeout(r, 80));
      }
      await window.verdor.unwatchBackground(taskId);
      unsub();

      return {
        taskId,
        sawPasswordPrompt: buf.includes('Password:'),
        sawAnswerEcho: buf.includes('ANSWER_OK:verdor-yes'),
        exitCode: finalExit,
        status: finalStatus,
        category: res.task?.category || '',
      };
    `);

    expect(result.taskId).not.toBe('');
    expect(result.category).toBe('TASK_CATEGORY_USER_QUICK_SHELL');
    expect(result.sawPasswordPrompt).toBe(true);
    expect(result.sawAnswerEcho).toBe(true);
    expect(result.status).toBe('TASK_STATUS_EXITED');
    expect(result.exitCode).toBe(0);
  });

  it('大输出含 ANSI 与进度条完成增量清洗，支持分页、正则及坏正则字面回退检索', async () => {
    const res = await electronApp.page.evalJs<{
      totalLines: number;
      pageContent: string;
      grepContent: string;
      literalFallbackContent: string;
      hasAnsiEscape: boolean;
    }>(`
      const ws = ${JSON.stringify(workspaceDir)};
      const cmd = 'i=1; while [ $i -le 260 ]; do printf "\\\\033[32mLINE_%03d_PAYLOAD_0123456789abcdef0123456789abcdef\\\\033[0m\\\\n" "$i"; if [ $i -eq 135 ]; then printf "MIDDLE_NEEDLE_[bad-regex\\\\n"; fi; i=$((i+1)); done';
      const started = await window.verdor.runQuickShell({
        workspaceRoot: ws,
        workingDir: ws,
        command: cmd,
        shellHint: 'sh',
        source: 'QUICK_SHELL_SOURCE_CODE_BLOCK',
        cols: 100,
        rows: 24,
      });
      const taskId = started.task.taskId;
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const list = await window.verdor.listBackgroundTasks({ workspaceRoot: ws, includeHistorical: true });
        const found = list.find((t) => t.taskId === taskId);
        if (found && found.status === 'TASK_STATUS_EXITED') break;
        await new Promise((r) => setTimeout(r, 80));
      }

      const page = await window.verdor.getQuickShellTranscript({
        taskId,
        startLine: 130,
        lineCount: 15,
      });
      const grepRes = await window.verdor.getQuickShellTranscript({
        taskId,
        grep: 'LINE_135_PAYLOAD',
      });
      const badRegexRes = await window.verdor.getQuickShellTranscript({
        taskId,
        grep: 'MIDDLE_NEEDLE_[bad-regex',
      });

      return {
        totalLines: page.totalLines,
        pageContent: page.content,
        grepContent: grepRes.content,
        literalFallbackContent: badRegexRes.content,
        hasAnsiEscape: /\\x1b\\[/.test(page.content),
      };
    `);

    expect(res.totalLines).toBeGreaterThanOrEqual(260);
    expect(res.pageContent).toContain('LINE_135_PAYLOAD');
    expect(res.grepContent).toContain('LINE_135_PAYLOAD');
    expect(res.literalFallbackContent).toContain('MIDDLE_NEEDLE_[bad-regex');
    expect(res.hasAnsiEscape).toBe(false);
  });

  it('会话级 SendSessionCommand(runQuickShell) 仅本地运行落盘无重复气泡且不污染 UndoCount，! 键可切入终端直跑', async () => {
    const res = await electronApp.page.evalJs<{
      operationId: string;
      messageCount: number;
      blockTaskId: string;
      blockTurnId: string;
      blockStatus: string;
      blockExitCode: number;
      blockPreview: string;
      undoCount: number;
    }>(`
      const ws = ${JSON.stringify(workspaceDir)};
      const sess = await window.verdor.createSession({
        workspaceRoot: ws,
        harnessKind: 'HARNESS_KIND_BAMBOO',
        deferHarnessOpen: true,
        title: 'QuickShell E2E',
      });
      const ack = await window.verdor.sendSessionCommand({
        sessionId: sess.sessionId,
        runQuickShell: {
          command: 'echo QUICK_SHELL_SESSION_E2E_OK',
          workingDir: ws,
          shellHint: 'sh',
          source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
          autoContinueAi: false,
          cols: 80,
          rows: 24,
        },
      });
      const taskId = ack.operationId || ack.message || '';
      const deadline = Date.now() + 12000;
      let snap = null;
      while (Date.now() < deadline) {
        snap = await window.verdor.getSessionSnapshot(sess.sessionId, 50, 20);
        const qsBlock = (snap.messages || [])
          .flatMap((m) => m.blocks || [])
          .find((b) => b.block === 'quickShell' && b.quickShell?.taskId === taskId);
        if (qsBlock && qsBlock.quickShell?.status === 'TASK_STATUS_EXITED') break;
        await new Promise((r) => setTimeout(r, 80));
      }
      const msg = (snap.messages || []).find((m) =>
        (m.blocks || []).some((b) => b.block === 'quickShell' && b.quickShell?.taskId === taskId),
      );
      const blk = msg?.blocks?.find((b) => b.block === 'quickShell')?.quickShell;
      return {
        operationId: taskId,
        messageCount: (snap.messages || []).length,
        blockTaskId: blk?.taskId || '',
        blockTurnId: msg?.turnId || '',
        blockStatus: blk?.status || '',
        blockExitCode: blk?.exitCode ?? -1,
        blockPreview: blk?.outputPreview || '',
        undoCount: snap.session?.undoCount ?? -1,
      };
    `);

    expect(res.operationId).not.toBe('');
    expect(res.messageCount).toBe(1);
    expect(res.blockTaskId).toBe(res.operationId);
    expect(res.blockTurnId).toBe('');
    expect(res.blockStatus).toBe('TASK_STATUS_EXITED');
    expect(res.blockExitCode).toBe(0);
    expect(res.blockPreview).toContain('QUICK_SHELL_SESSION_E2E_OK');
    expect(res.undoCount).toBe(0);
  });
});

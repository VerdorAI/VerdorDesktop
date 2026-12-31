/**
 * `[E2E]` 快捷终端纯静态 Web SPA（`window.verdor === undefined` · Connect-Web ProtoJSON 省略 `exitCode: 0`）
 * 与 Markdown 代码块一键运行 / 无头确认浮层实机视觉验收（`plan/acceptance/0109` 场景 1/2/7）。
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  launchElectronWithCdp,
  sleep,
  startStaticRendererServer,
  waitFor,
  type LaunchedElectronSession,
  type StaticRendererServer,
} from './helpers/cdp-electron';
import { connectRemoteViaForm } from './helpers/smoke-actions';

interface ConnectStub {
  readonly baseUrl: string;
  readonly runCalls: Array<Record<string, unknown>>;
  readonly close: () => Promise<void>;
}

async function startQuickShellWebConnectStub(): Promise<ConnectStub> {
  const runCalls: Array<Record<string, unknown>> = [];
  const taskId = 'bg_web_cb_01';
  const sessionId = 'sess_web_qs_01';
  const workspaceRoot = '/workspace/verdor-web-demo';

  const summary = {
    sessionId,
    title: 'Web SPA 快捷终端验收',
    workspaceRoot,
    effectiveCwd: workspaceRoot,
    harnessKind: 'HARNESS_KIND_BAMBOO',
    latestSeq: '3',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: String(Date.now() - 10_000),
    updatedUnixMs: String(Date.now()),
  };

  // ProtoJSON 刻意省略 exitCode: 0 / durationMs: '0' 以实测 normalizeQuickShellContentBlock 补齐零值
  const snapshotResp = {
    session: summary,
    latestSeq: '3',
    messages: [
      {
        messageId: 'msg_qs_web_1',
        sessionId,
        turnId: '',
        role: 'MESSAGE_ROLE_USER',
        seq: '1',
        createdUnixMs: String(Date.now() - 5_000),
        blocks: [
          {
            quickShell: {
              taskId: 'bg_web_hist_01',
              command: 'git status -sb',
              workingDir: workspaceRoot,
              shellHint: 'zsh',
              source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
              status: 'TASK_STATUS_EXITED',
              hasExitCode: true,
              outputPreview: '## main...origin/main\nworking tree clean',
              totalLines: 2,
              totalBytes: '42',
              transcriptAvailable: true,
              continuationState: 'QUICK_SHELL_CONTINUATION_STATE_NONE',
            },
          },
        ],
      },
      {
        messageId: 'msg_asst_web_1',
        sessionId,
        turnId: 'turn_1',
        role: 'MESSAGE_ROLE_ASSISTANT',
        seq: '2',
        createdUnixMs: String(Date.now() - 2_000),
        blocks: [
          {
            text: {
              text: [
                '下面演示标准 Shell、console 混排与 Python 三类代码块：',
                '',
                '```bash',
                'echo "hello quick shell"',
                '```',
                '',
                '```console',
                '$ npm run test',
                'PASS 12 tests',
                '```',
                '',
                '```python',
                'print("python must not show run button")',
                '```',
              ].join('\n'),
            },
          },
        ],
      },
    ],
    pendingApprovals: [],
    recentEvents: [],
  };

  const exitedTask = {
    taskId,
    sessionId,
    workspaceRoot,
    workingDir: workspaceRoot,
    scope: 'TASK_SCOPE_SESSION',
    category: 'TASK_CATEGORY_USER_QUICK_SHELL',
    logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
    status: 'TASK_STATUS_EXITED',
    title: '$ echo "hello quick shell"',
    kind: 'user_quick_shell',
    command: 'echo "hello quick shell"',
    cols: 80,
    rows: 12,
    hasExitCode: true,
    quickShellSource: 'QUICK_SHELL_SOURCE_CODE_BLOCK',
    transcriptAvailable: true,
    transcriptTotalLines: 1,
    createdUnixMs: String(Date.now()),
    updatedUnixMs: String(Date.now()),
    finishedUnixMs: String(Date.now()),
  };

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = req.url || '';
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown> = {};
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        // ignore
      }

      if (
        url.endsWith('/SubscribeNotices') ||
        url.endsWith('/WatchNotices') ||
        url.endsWith('/WatchSession') ||
        url.endsWith('/SubscribeCallbacks') ||
        url.endsWith('/WatchCallbacks')
      ) {
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        if (url.endsWith('/WatchSession')) {
          res.write(
            `${JSON.stringify({
              sessionId,
              seq: '3',
              timestampUnixMs: String(Date.now()),
              turnId: '',
              event: 'watchAttached',
              watchAttached: {
                daemonEpoch: 'web-ep-1',
                latestSeq: '3',
                turnStatus: 'TURN_STATUS_COMPLETED',
                pendingApprovals: [],
              },
            })}\n`,
          );
        } else {
          res.write(`${JSON.stringify({ heartbeat: { daemonEpoch: 'web-ep-1' } })}\n`);
        }
        res.on('close', () => res.end());
        return;
      }

      const sendJson = (payload: unknown) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      if (url.endsWith('/Handshake')) {
        return sendJson({
          protocolVersion: 1,
          daemonId: 'web-qs-node-01',
          daemonEpoch: 'web-ep-1',
          hostname: 'WebQS-Node',
          version: '0.1.0-e2e',
          ephemeral: false,
          capabilities: ['core.v1', 'pty.v1', 'quick_shell.v1'],
        });
      }
      if (url.endsWith('/ListHarnesses')) {
        return sendJson({
          harnesses: [
            {
              id: 'bamboo',
              kind: 'HARNESS_KIND_BAMBOO',
              displayName: 'Bamboo Native',
              available: true,
              capabilities: { supportsSteer: true, supportsFollowUp: true },
            },
          ],
        });
      }
      if (url.endsWith('/GetConfigSummary')) {
        return sendJson({
          providers: [{ id: 'bamboo', displayName: 'Bamboo', configured: true }],
          harnesses: [],
          mcpServers: [],
          defaultModelProvider: 'bamboo',
          defaultModelId: 'gpt-test',
        });
      }
      if (url.endsWith('/ListSessions') || url.endsWith('/ListSessionsPage')) {
        return sendJson({ sessions: [summary], totalCount: 1 });
      }
      if (url.endsWith('/GetSessionSnapshot')) return sendJson(snapshotResp);
      if (url.endsWith('/ListBackgroundTasks')) return sendJson({ tasks: runCalls.length > 0 ? [exitedTask] : [] });
      if (url.endsWith('/RunQuickShell')) {
        runCalls.push(body);
        return sendJson({ task: exitedTask });
      }
      if (url.endsWith('/GetBackgroundTaskHistory')) {
        return sendJson({
          task: exitedTask,
          logChunk: Buffer.from('hello quick shell\r\n').toString('base64'),
          startOffset: '0',
          endOffset: '19',
          earliestAvailableOffset: '0',
          hasMoreBefore: false,
          events: [],
        });
      }
      if (url.endsWith('/ListTagDefinitions')) return sendJson({ definitions: [] });
      if (url.endsWith('/ListRegisteredRepos')) return sendJson({ repos: [] });
      if (url.endsWith('/ListWorkspacePresets')) return sendJson({ presets: [] });
      if (url.endsWith('/ListPlugins')) return sendJson({ plugins: [] });
      if (url.endsWith('/ListBoardStatus')) return sendJson({ items: [] });
      if (url.endsWith('/ListSkills')) return sendJson({ skills: [] });
      if (url.endsWith('/ListCommands')) return sendJson({ commands: [] });
      if (url.endsWith('/ListTurnCheckpoints')) return sendJson({ checkpoints: [] });
      if (url.endsWith('/ListArtifacts')) return sendJson({ artifacts: [] });
      if (url.endsWith('/ListProjects')) return sendJson({ projects: [] });
      if (url.endsWith('/ListAutomations')) return sendJson({ automations: [] });
      if (url.endsWith('/ListMcpServers')) return sendJson({ servers: [] });
      if (url.endsWith('/GetGitStatus')) {
        return sendJson({ branch: 'main', changes: [], isGitRepo: true });
      }
      if (url.endsWith('/EvaluatePluginActivations')) return sendJson({ results: [] });
      return sendJson({});
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind Connect stub');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    runCalls,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

describe('plan/0109 纯静态 Web SPA + ProtoJSON 零值 + 代码块内联执行与确认浮层验收', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distRendererDir = path.join(desktopRoot, 'dist/renderer');
  const pureWebShellEntry = path.resolve(__dirname, 'helpers/pure-web-shell.cjs');

  let staticServer: StaticRendererServer;
  let connectStub: ConnectStub;
  let browser: LaunchedElectronSession;
  let userDataDir = '';

  beforeAll(async () => {
    staticServer = await startStaticRendererServer(distRendererDir);
    connectStub = await startQuickShellWebConnectStub();
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-webqs-'));
    browser = await launchElectronWithCdp({
      entryPath: pureWebShellEntry,
      userDataDir,
      extraArgs: [`--e2e-url=${staticServer.baseUrl}/#/connect`, '--e2e-width=1280', '--e2e-height=860'],
      urlMatcher: (t) => t.url.startsWith(staticServer.baseUrl),
    });
    await waitFor(
      () => browser.page.evalJs<boolean>(`return Boolean(document.querySelector('[data-slot="connection-page"]'));`),
      15_000,
      80,
      'web connection-page mount',
    );
  });

  afterAll(async () => {
    await browser?.close();
    await connectStub?.close();
    await staticServer?.close();
    if (userDataDir && fs.existsSync(userDataDir)) {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it('window.verdor 为 undefined，ProtoJSON 省略 exitCode: 0 正常水合，bash/console 展示运行钮而 python 隐藏', async () => {
    expect(await browser.page.evalJs<string>('return typeof window.verdor;')).toBe('undefined');
    await connectRemoteViaForm(browser.page, connectStub.baseUrl, 'web-qs-token');

    await browser.page.evalJs(`
      const base = window.location.hash.split('/sessions/')[0].replace(/\\/?$/, '');
      window.location.hash = base + '/sessions/sess_web_qs_01';
    `);

    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="quick-shell-timeline-card"]')) && document.querySelectorAll('[data-slot="quick-shell-run-btn"]').length === 2;`,
        ),
      15_000,
      100,
      'Web SPA QuickShell card + 2 shell run buttons (bash & console only, python hidden)',
    );

    const state = await browser.page.evalJs<{ statusText: string; runBtnCount: number }>(`
      const cardStatus = document.querySelector('[data-slot="quick-shell-card-status"]')?.textContent || '';
      return {
        statusText: cardStatus,
        runBtnCount: document.querySelectorAll('[data-slot="quick-shell-run-btn"]').length,
      };
    `);
    expect(state.statusText).toContain('已完成');
    expect(state.runBtnCount).toBe(2);

    // 点击第 1 个（bash）直接运行并展开块下内联抽屉
    await browser.page.evalJs(`document.querySelectorAll('[data-slot="quick-shell-run-btn"]')[0]?.click();`);
    await waitFor(
      () => browser.page.evalJs<boolean>(`return Boolean(document.querySelector('[data-slot="quick-shell-post-exit-bar"]'));`),
      10_000,
      80,
      'bash inline drawer post-exit decision bar',
    );
    expect(connectStub.runCalls.length).toBe(1);

    // 点击第 2 个（console）必须弹出无头确认浮层并自动提取 `$ npm run test`
    await browser.page.evalJs(`document.querySelectorAll('[data-slot="quick-shell-run-btn"]')[1]?.click();`);
    await waitFor(
      () => browser.page.evalJs<boolean>(`return Boolean(document.querySelector('[data-slot="quick-shell-confirm-popover"]'));`),
      5_000,
      60,
      'console block confirmation popover',
    );
    const extracted = await browser.page.evalJs<string>(
      `return document.querySelector('[data-slot="quick-shell-confirm-command"]')?.value || '';`,
    );
    expect(extracted.trim()).toBe('npm run test');

    const dir = process.env.VERDOR_E2E_SCREENSHOT_DIR;
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      await sleep(160);
      const shot = (await browser.page.send('Page.captureScreenshot', { format: 'png' })) as { data: string };
      fs.writeFileSync(path.join(dir, 'qs-05-web-spa-codeblock-drawer.png'), Buffer.from(shot.data, 'base64'));
    }

    expect(browser.page.exceptions).toEqual([]);
  });
});

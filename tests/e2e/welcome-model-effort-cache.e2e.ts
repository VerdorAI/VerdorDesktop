import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  getFreePort,
  launchElectronWithCdp,
  sleep,
  startStaticRendererServer,
  waitFor,
  type LaunchedElectronSession,
  type StaticRendererServer,
} from './helpers/cdp-electron';
import { connectRemoteViaForm } from './helpers/smoke-actions';

interface EffortTestConnectServer {
  readonly port: number;
  readonly baseUrl: string;
  readonly token: string;
  readonly warmupCalls: Array<Record<string, unknown>>;
  setBlockWarmup: (blocked: boolean) => void;
  close: () => Promise<void>;
}

const ANTIGRAVITY_CONFIG_OPTIONS = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    kind: 'select',
    currentValue: 'gemini-4-neon',
    choices: [
      {
        value: 'gemini-4-neon',
        label: 'Gemini Neon',
        defaultEffort: 'high',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'xhigh', label: 'Extra' },
        ],
      },
      {
        value: 'gemini-4-carbon',
        label: 'Gemini Carbon',
        defaultEffort: 'high',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
      {
        value: 'gemini-helium',
        label: 'Gemini Helium',
        defaultEffort: 'high',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'xhigh', label: 'Extra' },
        ],
      },
      {
        value: 'gemini-4-hydrogen',
        label: 'Gemini Hydrogen',
        defaultEffort: 'high',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'xhigh', label: 'Extra' },
        ],
      },
      {
        value: 'gemini-pro-orchestrator-neon',
        label: 'Orchestrator (Neon)',
        effortProbed: true,
        effortChoices: [],
      },
      {
        value: 'claude-opus-5-5',
        label: 'Claude Opus 5.5',
        defaultEffort: 'medium',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
    ],
  },
  {
    id: 'thought_level',
    name: 'Thinking depth',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'high',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'Extra' },
    ],
  },
];

const PI_CONFIG_OPTIONS = [
  {
    id: 'model',
    name: '模型',
    category: 'model',
    kind: 'select',
    currentValue: 'google-ai-ultra/gemini-4-neon',
    choices: [
      {
        value: 'google-ai-ultra/gemini-4-neon',
        label: 'Gemini 4 Neon',
        group: 'google-ai-ultra',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: '低 (Low)' },
          { value: 'medium', label: '中 (Medium)' },
          { value: 'high', label: '高 (High)' },
          { value: 'xhigh', label: '极高 (XHigh)' },
        ],
      },
      {
        value: 'google-ai-ultra/gemini-4-carbon',
        label: 'Gemini 4 Carbon',
        group: 'google-ai-ultra',
        effortProbed: true,
        effortChoices: [
          { value: 'low', label: '低 (Low)' },
          { value: 'medium', label: '中 (Medium)' },
          { value: 'high', label: '高 (High)' },
        ],
      },
      {
        value: 'xlf-openai/gpt-6.3-astra',
        label: 'GPT 6.3 Astra',
        group: 'xlf-openai',
        effortProbed: true,
        effortChoices: [
          { value: 'off', label: '关闭 (Off)' },
          { value: 'minimal', label: '极低 (Minimal)' },
          { value: 'low', label: '低 (Low)' },
          { value: 'medium', label: '中 (Medium)' },
          { value: 'high', label: '高 (High)' },
          { value: 'xhigh', label: '极高 (XHigh)' },
          { value: 'max', label: '最大 (Max)' },
        ],
      },
    ],
  },
  {
    id: 'thought_level',
    name: '思考深度',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'high',
    choices: [
      { value: 'low', label: '低 (Low)' },
      { value: 'medium', label: '中 (Medium)' },
      { value: 'high', label: '高 (High)' },
      { value: 'xhigh', label: '极高 (XHigh)' },
    ],
  },
];

async function startEffortTestConnectServer(): Promise<EffortTestConnectServer> {
  const port = await getFreePort();
  const token = 'e2e-effort-token-001';
  const warmupCalls: Array<Record<string, unknown>> = [];
  let blockWarmup = false;
  const pendingWarmups: Array<() => void> = [];

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Connect-Protocol-Version, Connect-Timeout-Ms, X-Verdor-Node-Id, X-Verdor-Client-Id, X-Verdor-Locale',
    );
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      let jsonSlice = rawBuf;
      const contentType = String(req.headers['content-type'] ?? '');
      if (
        rawBuf.length >= 5 &&
        (contentType.includes('application/connect+json') ||
          (rawBuf[0] <= 3 && rawBuf.readUInt32BE(1) === rawBuf.length - 5))
      ) {
        jsonSlice = rawBuf.subarray(5, 5 + rawBuf.readUInt32BE(1));
      }
      let body: Record<string, unknown> = {};
      try {
        body = jsonSlice.length > 0 ? (JSON.parse(jsonSlice.toString('utf8')) as Record<string, unknown>) : {};
      } catch {
        body = {};
      }

      const urlPath = (req.url || '').split('?')[0];
      const sendJson = (payload: unknown) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(payload));
      };

      switch (urlPath) {
        case '/verdor.core.v1.NodeService/Handshake':
          sendJson({
            daemonId: 'effort-e2e-node-01',
            daemonEpoch: 'epoch-effort-001',
            hostname: 'Effort-E2E-Node',
            version: '0.2.3-e2e',
            protocolVersion: 1,
            ephemeral: false,
          });
          return;

        case '/verdor.core.v1.NodeService/ListHarnesses':
          sendJson({
            harnesses: [
              {
                id: 'antigravity',
                kind: 'HARNESS_KIND_ANTIGRAVITY',
                displayName: 'Google Antigravity',
                available: true,
                authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
                capabilities: {
                  supportsDynamicConfig: true,
                  supportsMultimodalImage: true,
                  supportsSlashCommands: true,
                  supportsStreaming: true,
                  supportsToolApproval: true,
                },
              },
              {
                id: 'pi',
                kind: 'HARNESS_KIND_PI',
                displayName: 'Pi Coding Agent',
                available: true,
                authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
                capabilities: {
                  supportsDynamicConfig: true,
                  supportsMultimodalImage: true,
                  supportsSlashCommands: true,
                  supportsSteer: true,
                  supportsFollowUp: true,
                  supportsStreaming: true,
                  supportsToolApproval: true,
                },
              },
            ],
          });
          return;

        case '/verdor.core.v1.NodeService/WarmupHarness': {
          warmupCalls.push(body);
          const respond = () => {
            if (res.writableEnded) return;
            const kind = String(body.harnessKind ?? '');
            const pid = String(body.providerId ?? '').toLowerCase();
            if (pid === 'pi' || kind === 'HARNESS_KIND_PI') {
              sendJson({
                harnessKind: 'HARNESS_KIND_PI',
                providerId: 'pi',
                ready: true,
                configOptions: PI_CONFIG_OPTIONS,
              });
              return;
            }
            sendJson({
              harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
              providerId: 'antigravity',
              ready: true,
              configOptions: ANTIGRAVITY_CONFIG_OPTIONS,
            });
          };
          if (blockWarmup) {
            pendingWarmups.push(respond);
          } else {
            respond();
          }
          return;
        }

        case '/verdor.core.v1.ConfigService/ResolveModelMetadata': {
          const queries = Array.isArray(body.queries) ? (body.queries as Array<Record<string, unknown>>) : [];
          sendJson({
            results: queries.map((q) => {
              const mid = String(q.modelId ?? '');
              if (mid === 'gemini-helium') {
                return {
                  queryProviderId: String(q.providerId ?? ''),
                  queryModelId: mid,
                  matched: true,
                  matchedProvider: 'google',
                  matchSource: 'catalog_auto',
                  catalogRef: 'google/gemini-helium',
                  model: {
                    id: 'gemini-helium',
                    name: 'Gemini Helium',
                    contextWindow: '524288',
                    maxTokens: '65536',
                    reasoning: true,
                    // 故意注入 models.dev 的冲突档位 minimal，验证绝不覆盖 Harness 探测结果
                    reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
                    inputModalities: ['text', 'image'],
                    outputModalities: ['text'],
                    attachment: true,
                    toolCall: true,
                  },
                };
              }
              return {
                queryProviderId: String(q.providerId ?? ''),
                queryModelId: mid,
                matched: false,
                candidates: [],
              };
            }),
          });
          return;
        }

        case '/verdor.core.v1.ConfigService/GetConfigSummary':
          sendJson({ providers: [], defaultProvider: '', defaultModel: '' });
          return;

        case '/verdor.core.v1.SessionService/ListSessions':
          sendJson({
            sessions: [
              {
                sessionId: 'sess-carbon-1',
                title: 'Carbon Session',
                harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
                providerId: 'antigravity',
                accountId: 'default',
                modelId: 'gemini-4-carbon',
                state: 'SESSION_STATE_IDLE',
                createdUnixMs: String(Date.now() - 60_000),
                updatedUnixMs: String(Date.now() - 10_000),
                configOptions: [
                  {
                    id: 'model',
                    name: 'Model',
                    category: 'model',
                    kind: 'select',
                    currentValue: 'gemini-4-carbon',
                    choices: [
                      { value: 'gemini-4-neon', label: 'Gemini Neon' },
                      { value: 'gemini-4-carbon', label: 'Gemini Carbon' },
                    ],
                  },
                  {
                    id: 'thought_level',
                    name: 'Thinking depth',
                    category: 'thought_level',
                    kind: 'select',
                    currentValue: 'medium',
                    choices: [
                      { value: 'low', label: 'Low' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'high', label: 'High' },
                    ],
                  },
                ],
              },
            ],
          });
          return;

        case '/verdor.core.v1.SessionService/GetSession':
          sendJson({
            session: {
              sessionId: 'sess-carbon-1',
              title: 'Carbon Session',
              harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
              providerId: 'antigravity',
              accountId: 'default',
              modelId: 'gemini-4-carbon',
              state: 'SESSION_STATE_IDLE',
              createdUnixMs: String(Date.now() - 60_000),
              updatedUnixMs: String(Date.now() - 10_000),
              configOptions: [
                {
                  id: 'model',
                  name: 'Model',
                  category: 'model',
                  kind: 'select',
                  currentValue: 'gemini-4-carbon',
                  choices: [
                    { value: 'gemini-4-neon', label: 'Gemini Neon' },
                    { value: 'gemini-4-carbon', label: 'Gemini Carbon' },
                  ],
                },
                {
                  id: 'thought_level',
                  name: 'Thinking depth',
                  category: 'thought_level',
                  kind: 'select',
                  currentValue: 'medium',
                  choices: [
                    { value: 'low', label: 'Low' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ],
                },
              ],
            },
            turns: [],
            pendingApprovals: [],
            latestSeq: '1',
          });
          return;

        case '/verdor.core.v1.SessionService/WatchSession':
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(
            `${JSON.stringify({
              sessionId: 'sess-carbon-1',
              seq: '1',
              timestampUnixMs: String(Date.now()),
              turnId: '',
              event: 'watchAttached',
              watchAttached: {
                latestSeq: '1',
                harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
                providerId: 'antigravity',
                accountId: 'default',
                activeTurnId: '',
                turnStatus: 'TURN_STATUS_COMPLETED',
                pendingApprovals: [],
                configOptions: [
                  {
                    id: 'model',
                    name: 'Model',
                    category: 'model',
                    kind: 'select',
                    currentValue: 'gemini-4-carbon',
                    choices: [
                      { value: 'gemini-4-neon', label: 'Gemini Neon' },
                      { value: 'gemini-4-carbon', label: 'Gemini Carbon' },
                    ],
                  },
                  {
                    id: 'thought_level',
                    name: 'Thinking depth',
                    category: 'thought_level',
                    kind: 'select',
                    currentValue: 'medium',
                    choices: [
                      { value: 'low', label: 'Low' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'high', label: 'High' },
                    ],
                  },
                ],
              },
            })}\n`,
          );
          return;

        case '/verdor.core.v1.ProjectService/ListRegisteredRepos':
          sendJson({ repos: [] });
          return;

        case '/verdor.core.v1.SessionService/ListTagDefinitions':
          sendJson({ definitions: [] });
          return;

        case '/verdor.core.v1.PluginService/ListPlugins':
          sendJson({ plugins: [] });
          return;

        case '/verdor.core.v1.WorkspaceService/ListSkills':
          sendJson({ skills: [] });
          return;

        case '/verdor.core.v1.NoticeService/WatchNotices':
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          return;

        default:
          sendJson({});
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    token,
    warmupCalls,
    setBlockWarmup(blocked: boolean) {
      blockWarmup = blocked;
      if (!blocked) {
        while (pendingWarmups.length > 0) {
          const fn = pendingWarmups.shift();
          fn?.();
        }
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        blockWarmup = false;
        while (pendingWarmups.length > 0) {
          pendingWarmups.shift()?.();
        }
        server.close(() => resolve());
      }),
  };
}

describe('E2E · Welcome Page Per-Model Effort Cache, Restoration & Reload Fidelity', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const distRendererDir = path.join(desktopRoot, 'dist/renderer');
  const pureWebShellEntry = path.resolve(__dirname, 'helpers/pure-web-shell.cjs');

  let staticServer: StaticRendererServer;
  let connectServer: EffortTestConnectServer;
  let browser: LaunchedElectronSession;
  let userDataDir = '';

  async function readPopoverState() {
    return browser.page.evalJs<{
      triggerText: string;
      triggerMeta: string;
      popoverOpen: boolean;
      effortLabels: string[];
      selectedEffort: string | null;
      selectedModelText: string | null;
    }>(`
      const trigger = document.querySelector('[data-slot="model-config-trigger"]');
      const meta = document.querySelector('[data-slot="model-config-meta-badge"]');
      const popover = document.querySelector('[data-slot="model-config-popover"]');
      const effortBtns = Array.from(document.querySelectorAll('[data-slot="effort-choice-btn"]'));
      const selectedEff = effortBtns.find((el) => el.getAttribute('data-selected') === 'true');
      const selectedModel = Array.from(document.querySelectorAll('[data-slot="model-choice-row"]'))
        .find((el) => el.getAttribute('data-selected') === 'true');
      return {
        triggerText: (trigger?.textContent || '').trim(),
        triggerMeta: (meta?.textContent || '').trim(),
        popoverOpen: Boolean(popover),
        effortLabels: effortBtns.map((el) => (el.textContent || '').trim()),
        selectedEffort: selectedEff ? (selectedEff.textContent || '').trim() : null,
        selectedModelText: selectedModel ? (selectedModel.textContent || '').trim() : null,
      };
    `);
  }

  async function ensurePopoverOpen() {
    const open = await browser.page.evalJs<boolean>(
      `return Boolean(document.querySelector('[data-slot="model-config-popover"]'));`,
    );
    if (!open) {
      await browser.page.evalJs(
        `document.querySelector('[data-slot="model-config-trigger"]')?.click();`,
      );
      await waitFor(
        () =>
          browser.page.evalJs<boolean>(
            `return Boolean(document.querySelector('[data-slot="model-config-popover"]'));`,
          ),
        5_000,
        50,
        'popover open',
      );
    }
  }

  async function clickEffortByLabel(label: string) {
    const clicked = await browser.page.evalJs<boolean>(`
      const btns = Array.from(document.querySelectorAll('[data-slot="effort-choice-btn"]'));
      const target = btns.find((el) => (el.textContent || '').trim() === ${JSON.stringify(label)});
      if (!target) return false;
      target.click();
      return true;
    `);
    expect(clicked).toBe(true);
  }

  async function clickModelByText(text: string) {
    const clicked = await browser.page.evalJs<boolean>(`
      const rows = Array.from(document.querySelectorAll('[data-slot="model-choice-row"]'));
      const target = rows.find((el) => (el.textContent || '').includes(${JSON.stringify(text)}));
      if (!target) return false;
      target.click();
      return true;
    `);
    expect(clicked).toBe(true);
  }

  beforeAll(async () => {
    staticServer = await startStaticRendererServer(distRendererDir);
    connectServer = await startEffortTestConnectServer();
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-e2e-effort-'));
    browser = await launchElectronWithCdp({
      entryPath: pureWebShellEntry,
      userDataDir,
      extraArgs: [
        `--e2e-url=${staticServer.baseUrl}/#/connect`,
        '--e2e-width=1280',
        '--e2e-height=800',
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

    await connectRemoteViaForm(browser.page, connectServer.baseUrl, connectServer.token);

    // 等待欢迎页 ComposerBar 与 Antigravity 预热完成
    await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Neon') ? st : null;
      },
      15_000,
      80,
      'Antigravity warmup hydrated Gemini Neon on Welcome page',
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

  it('switches Antigravity models on Welcome with Extra fidelity, clamping, restoration, hiding, and models.dev immunity', async () => {
    await ensurePopoverOpen();

    // 1. Gemini Neon: [Low, Medium, High, Extra] (NO Max!)
    const initial = await readPopoverState();
    expect(initial.effortLabels).toEqual(['Low', 'Medium', 'High', 'Extra']);
    expect(initial.selectedEffort).toBe('High');

    // 2. Select Extra on Gemini Neon
    await clickEffortByLabel('Extra');
    await waitFor(
      async () => ((await readPopoverState()).selectedEffort === 'Extra' ? true : null),
      3_000,
      40,
      'Gemini Neon Extra selected',
    );
    expect((await readPopoverState()).triggerMeta).toBe('Extra');

    // 3. Switch Neon -> Carbon: immediately shows [Low, Medium, High] & clamps xhigh -> High
    await clickModelByText('Gemini Carbon');
    const carbonState = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Carbon') && st.effortLabels.length === 3 ? st : null;
      },
      3_000,
      40,
      'Gemini Carbon 3-level effort',
    );
    expect(carbonState.effortLabels).toEqual(['Low', 'Medium', 'High']);
    expect(carbonState.selectedEffort).toBe('High');
    expect(carbonState.triggerMeta).toBe('High');

    // 4. Switch Carbon -> Neon: immediately restores [Low, Medium, High, Extra] AND Extra selected!
    await clickModelByText('Gemini Neon');
    const neonRestored = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Neon') && st.selectedEffort === 'Extra' ? st : null;
      },
      3_000,
      40,
      'Gemini Neon Extra restored after Carbon',
    );
    expect(neonRestored.effortLabels).toEqual(['Low', 'Medium', 'High', 'Extra']);
    expect(neonRestored.triggerMeta).toBe('Extra');

    // 5. Switch to Orchestrator (Neon) via "更多模型" submenu -> hides effort bar completely
    await browser.page.evalJs(
      `document.querySelector('[data-slot="model-config-more-models-btn"]')?.click();`,
    );
    await waitFor(
      () =>
        browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="model-config-more-submenu"]'));`,
        ),
      3_000,
      40,
      'more models submenu open',
    );
    const clickedOrch = await browser.page.evalJs<boolean>(`
      const rows = Array.from(document.querySelectorAll('[data-slot="model-config-more-submenu"] [data-slot="model-choice-row"]'));
      const target = rows.find((el) => (el.textContent || '').includes('Orchestrator (Neon)'));
      if (!target) return false;
      target.click();
      return true;
    `);
    expect(clickedOrch).toBe(true);

    const orchState = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Orchestrator (Neon)') && st.effortLabels.length === 0 ? st : null;
      },
      3_000,
      40,
      'Orchestrator effort hidden',
    );
    expect(orchState.triggerMeta).toBe('');

    // 6. Switch Orchestrator -> Gemini Helium -> reappears with [Low, Medium, High, Extra] (NO minimal from models.dev!)
    await ensurePopoverOpen();
    await clickModelByText('Gemini Helium');
    const heliumState = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Helium') && st.effortLabels.length === 4 ? st : null;
      },
      3_000,
      40,
      'Gemini Helium effort reappeared',
    );
    expect(heliumState.effortLabels).toEqual(['Low', 'Medium', 'High', 'Extra']);
    expect(heliumState.selectedEffort).toBe('High');
    expect(heliumState.triggerMeta).toBe('High');

    // Switch back to Gemini Neon before reload test
    await clickModelByText('Gemini Neon');
    await waitFor(
      async () => ((await readPopoverState()).selectedEffort === 'Extra' ? true : null),
      3_000,
      40,
      'Gemini Neon Extra active before reload',
    );
  });

  it('recovers cached per-model effort immediately across a hard page reload BEFORE WarmupHarness returns', async () => {
    // 确认 localStorage 已落盘按模型隔离的缓存
    const rawCache = await browser.page.evalJs<string | null>(
      `return window.localStorage.getItem('verdor.composer.modelEffortCache.v1');`,
    );
    expect(rawCache).toBeTruthy();
    const parsedCache = JSON.parse(rawCache!) as Record<string, { preferredEffort?: string; choices?: unknown[] }>;
    const neonEntry = Object.entries(parsedCache).find(([k]) => k.endsWith('::gemini-4-neon'))?.[1];
    const carbonEntry = Object.entries(parsedCache).find(([k]) => k.endsWith('::gemini-4-carbon'))?.[1];
    expect(neonEntry?.preferredEffort).toBe('xhigh');
    expect(neonEntry?.choices?.length).toBe(4);
    expect(carbonEntry?.choices?.length).toBe(3);

    // 阻塞后续 WarmupHarness，硬刷新页面验证纯前端缓存恢复
    connectServer.setBlockWarmup(true);
    await browser.page.evalJs(`window.location.reload();`);
    await sleep(250);

    // 如果刷新后跳回连接页则重新连接（Web 端无持久凭据时可能需要点一次连接，但 localStorage 缓存仍在！）
    const landed = await waitFor(
      async () => {
        const hasConnect = await browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="connection-page"]'));`,
        );
        const hasTrigger = await browser.page.evalJs<boolean>(
          `return Boolean(document.querySelector('[data-slot="model-config-trigger"]'));`,
        );
        if (hasTrigger) return 'welcome';
        if (hasConnect) return 'connect';
        return null;
      },
      12_000,
      80,
      'post-reload route ready',
    );
    if (landed === 'connect') {
      await connectRemoteViaForm(browser.page, connectServer.baseUrl, connectServer.token);
    }

    // 在 WarmupHarness 仍处于挂起态时，欢迎页必须直接从缓存恢复 Gemini Neon Extra！
    const cachedTrigger = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Neon') && st.triggerMeta === 'Extra' ? st : null;
      },
      10_000,
      60,
      'cached Gemini Neon Extra restored while warmup is blocked',
    );
    expect(cachedTrigger.triggerMeta).toBe('Extra');

    await ensurePopoverOpen();
    expect((await readPopoverState()).effortLabels).toEqual(['Low', 'Medium', 'High', 'Extra']);

    // 在 Warmup 挂起期间切换 Neon -> Carbon -> Neon，依然全凭本地模型级缓存精准切换！
    await clickModelByText('Gemini Carbon');
    await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Carbon') && st.effortLabels.length === 3 ? st : null;
      },
      3_000,
      40,
      'offline-cached Carbon switch',
    );
    expect((await readPopoverState()).effortLabels).toEqual(['Low', 'Medium', 'High']);
    expect((await readPopoverState()).selectedEffort).toBe('High');

    await clickModelByText('Gemini Neon');
    await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Neon') && st.selectedEffort === 'Extra' ? st : null;
      },
      3_000,
      40,
      'offline-cached Neon Extra restore',
    );
    expect((await readPopoverState()).effortLabels).toEqual(['Low', 'Medium', 'High', 'Extra']);

    // 放行 WarmupHarness，确认无报错平稳收敛
    connectServer.setBlockWarmup(false);
    await sleep(150);
  });

  it('handles Pi provider per-model switching with distinct XHigh and Max levels and zero uncaught errors', async () => {
    await ensurePopoverOpen();

    // 切到 Pi Provider
    const clickedPi = await browser.page.evalJs<boolean>(`
      const btn = document.querySelector('[data-slot="provider-option"][data-provider-id="pi"]');
      if (!btn) return false;
      btn.click();
      return true;
    `);
    expect(clickedPi).toBe(true);

    // 等待 Pi 预热完成
    const piNeon = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini 4 Neon') && st.effortLabels.length === 4 ? st : null;
      },
      10_000,
      60,
      'Pi warmup hydrated Gemini 4 Neon',
    );
    expect(piNeon.effortLabels).toEqual(['Low', 'Medium', 'High', 'XHigh']);

    // 切到 GPT 6.3 Astra：展示全部 7 档，且 XHigh 与 Max 严格区分
    await clickModelByText('GPT 6.3 Astra');
    const astraState = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('GPT 6.3 Astra') && st.effortLabels.length === 7 ? st : null;
      },
      3_000,
      40,
      'Pi GPT 6.3 Astra 7 levels',
    );
    expect(astraState.effortLabels).toContain('XHigh');
    expect(astraState.effortLabels).toContain('Max');

    await clickEffortByLabel('Max');
    await waitFor(
      async () => ((await readPopoverState()).selectedEffort === 'Max' ? true : null),
      3_000,
      40,
      'GPT 6.3 Astra Max selected',
    );

    // 切到 Gemini 4 Carbon：降到 3 档并夹取为 High
    await clickModelByText('Gemini 4 Carbon');
    const piCarbon = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini 4 Carbon') && st.effortLabels.length === 3 ? st : null;
      },
      3_000,
      40,
      'Pi Gemini 4 Carbon 3 levels',
    );
    expect(piCarbon.effortLabels).toEqual(['Low', 'Medium', 'High']);
    expect(piCarbon.selectedEffort).toBe('High');

    // 切回 GPT 6.3 Astra：恢复 7 档且 Max 偏好完整还原！
    await clickModelByText('GPT 6.3 Astra');
    const astraRestored = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('GPT 6.3 Astra') && st.selectedEffort === 'Max' ? st : null;
      },
      3_000,
      40,
      'Pi GPT 6.3 Astra Max restored',
    );
    expect(astraRestored.effortLabels.length).toBe(7);
    expect(astraRestored.triggerMeta).toBe('Max');

    expect(browser.page.exceptions).toEqual([]);
  });

  it('preserves Antigravity Neon Extra on Welcome after opening a Carbon chat session and returning to Welcome', async () => {
    // 切回 Antigravity，确认 Welcome 当前为 Gemini Neon + Extra
    await ensurePopoverOpen();
    await browser.page.evalJs(
      `document.querySelector('[data-slot="provider-option"][data-provider-id="antigravity"]')?.click();`,
    );
    await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Neon') && st.triggerMeta === 'Extra' ? st : null;
      },
      5_000,
      50,
      'Antigravity Neon Extra active before entering Carbon chat',
    );

    // 点开已有的 Carbon 对话（服务端仅返回 Carbon 3 档配置且不含 effortProbed）
    const clickedSession = await browser.page.evalJs<boolean>(`
      const row = Array.from(document.querySelectorAll('[data-slot="sidebar-session-row"], a, button'))
        .find((el) => (el.textContent || '').includes('Carbon Session'));
      if (!row) return false;
      row.click();
      return true;
    `);
    expect(clickedSession).toBe(true);

    // 等待对话态渲染出 Gemini Carbon + Medium
    await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Carbon') && st.triggerMeta === 'Medium' ? st : null;
      },
      8_000,
      60,
      'Carbon chat session hydrated with Medium',
    );

    // 切回欢迎页（新对话）：必须仍为 Gemini Neon + Extra，绝不被 Carbon 会话污染丢失 Extra！
    await browser.page.evalJs(`
      const parts = window.location.hash.split('/sessions/');
      if (parts[0]) {
        window.location.hash = parts[0];
      }
    `);

    const backOnWelcome = await waitFor(
      async () => {
        const st = await readPopoverState();
        return st.triggerText.includes('Gemini Neon') && st.triggerMeta === 'Extra' ? st : null;
      },
      8_000,
      60,
      'Welcome page preserved Gemini Neon Extra after Carbon chat session',
    );
    expect(backOnWelcome.triggerMeta).toBe('Extra');

    await ensurePopoverOpen();
    const afterReturn = await readPopoverState();
    expect(afterReturn.effortLabels).toEqual(['Low', 'Medium', 'High', 'Extra']);
    expect(afterReturn.selectedEffort).toBe('Extra');
    expect(browser.page.exceptions).toEqual([]);
  });
});

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function resolveElectronBinary(): string {
  const electronBin = require('electron') as unknown;
  if (typeof electronBin !== 'string' || !fs.existsSync(electronBin)) {
    throw new Error(`Electron binary not found via require('electron'): ${String(electronBin)}`);
  }
  return electronBin;
}

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to allocate free TCP port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs: number,
  intervalMs = 80,
  label = 'condition',
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result !== null && result !== undefined && result !== false) {
        return result;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Timed out waiting for ${label} after ${timeoutMs}ms${lastErr ? `: ${(lastErr as Error).message}` : ''}`,
  );
}

// ---------------------------------------------------------------------------
// Static HTTP server hosting real `dist/renderer/`
// ---------------------------------------------------------------------------

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
};

export interface StaticRequestLog {
  method: string;
  url: string;
  statusCode: number;
}

export interface StaticRendererServer {
  port: number;
  baseUrl: string;
  requests: StaticRequestLog[];
  close: () => Promise<void>;
}

export async function startStaticRendererServer(
  distRendererDir: string,
): Promise<StaticRendererServer> {
  const absRoot = path.resolve(distRendererDir);
  if (!fs.existsSync(path.join(absRoot, 'index.html'))) {
    throw new Error(`dist/renderer/index.html not found in ${absRoot}`);
  }

  const requests: StaticRequestLog[] = [];
  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    const urlPath = rawUrl.split('?')[0] || '/';
    const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = path.resolve(absRoot, relPath);

    if (!filePath.startsWith(absRoot)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      requests.push({ method: req.method || 'GET', url: rawUrl, statusCode: 403 });
      return;
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Not Found: ${rawUrl}`);
      requests.push({ method: req.method || 'GET', url: rawUrl, statusCode: 404 });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const body = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    res.end(body);
    requests.push({ method: req.method || 'GET', url: rawUrl, statusCode: 200 });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to obtain static server port');
  }

  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// ---------------------------------------------------------------------------
// Minimal Chrome DevTools Protocol (CDP) client over Node 22+ WebSocket
// ---------------------------------------------------------------------------

interface CdpTarget {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

interface PendingCdpCommand {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

export interface ConsoleEntry {
  type: string;
  text: string;
}

export interface PageExceptionEntry {
  text: string;
  description: string;
}

export class CdpPageClient {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCdpCommand>();
  private readonly loadResolvers: Array<() => void> = [];
  public readonly consoleEntries: ConsoleEntry[] = [];
  public readonly exceptions: PageExceptionEntry[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error && typeof msg.error === 'object') {
          const errObj = msg.error as { message?: string };
          entry.reject(new Error(errObj.message || 'CDP command failed'));
        } else {
          entry.resolve((msg.result as Record<string, unknown>) ?? {});
        }
        return;
      }

      const method = msg.method;
      const params = (msg.params as Record<string, unknown>) ?? {};
      if (method === 'Page.loadEventFired') {
        const resolvers = this.loadResolvers.splice(0, this.loadResolvers.length);
        for (const r of resolvers) r();
      } else if (method === 'Runtime.exceptionThrown') {
        const details = (params.exceptionDetails as Record<string, unknown>) ?? {};
        const exc = (details.exception as Record<string, unknown>) ?? {};
        this.exceptions.push({
          text: String(details.text ?? 'Uncaught exception'),
          description: String(exc.description ?? exc.value ?? details.text ?? ''),
        });
      } else if (method === 'Runtime.consoleAPICalled') {
        const args = Array.isArray(params.args) ? params.args : [];
        const text = args
          .map((arg) => {
            const rec = arg as Record<string, unknown>;
            if (typeof rec.value === 'string') return rec.value;
            if (rec.value !== undefined) return JSON.stringify(rec.value);
            return String(rec.description ?? rec.type ?? '');
          })
          .join(' ');
        this.consoleEntries.push({
          type: String(params.type ?? 'log'),
          text,
        });
      }
    });
  }

  public static async connect(wsUrl: string): Promise<CdpPageClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP WebSocket timeout: ${wsUrl}`)), 10_000);
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        'error',
        (ev) => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket error: ${String(ev)}`));
        },
        { once: true },
      );
    });

    const client = new CdpPageClient(ws);
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('DOM.enable');
    return client;
  }

  public send(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  public async evalJs<T = unknown>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const details = res.exceptionDetails as Record<string, unknown>;
      const exc = (details.exception as Record<string, unknown>) ?? {};
      throw new Error(
        `Page evaluation threw: ${String(exc.description ?? exc.value ?? details.text ?? 'unknown')}`,
      );
    }
    const result = (res.result as Record<string, unknown>) ?? {};
    return result.value as T;
  }

  public async setViewport(width: number, height: number): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: false,
    });
  }

  public async reload(ignoreCache = false): Promise<void> {
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for Page.loadEventFired')), 15_000);
      this.loadResolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    await this.send('Page.reload', { ignoreCache });
    await loaded;
  }

  public close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

export interface LaunchedElectronSession {
  proc: ChildProcess;
  cdpPort: number;
  page: CdpPageClient;
  stderr: () => string;
  close: () => Promise<void>;
}

export async function launchElectronWithCdp(options: {
  entryPath: string;
  extraArgs?: string[];
  env?: NodeJS.ProcessEnv;
  userDataDir: string;
  urlMatcher?: (target: CdpTarget) => boolean;
}): Promise<LaunchedElectronSession> {
  const electronBin = resolveElectronBinary();
  const cdpPort = await getFreePort();
  fs.mkdirSync(options.userDataDir, { recursive: true });

  const args = [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${options.userDataDir}`,
    options.entryPath,
    ...(options.extraArgs ?? []),
  ];

  let stderrBuf = '';
  const proc = spawn(electronBin, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...(options.env ?? {}),
    },
  });
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderrBuf += chunk.toString('utf8');
  });

  const target = await waitFor(async () => {
    if (proc.exitCode !== null) {
      throw new Error(`Electron exited early (code=${proc.exitCode}): ${stderrBuf.slice(-1200)}`);
    }
    const resp = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).catch(() => null);
    if (!resp || !resp.ok) return null;
    const list = (await resp.json()) as CdpTarget[];
    const pages = list.filter((t) => t.type === 'page' && Boolean(t.webSocketDebuggerUrl));
    if (options.urlMatcher) {
      return pages.find(options.urlMatcher) ?? null;
    }
    return pages.find((t) => !t.url.startsWith('devtools://')) ?? null;
  }, 20_000, 120, 'Electron CDP page target');

  const page = await CdpPageClient.connect(target.webSocketDebuggerUrl!);

  // Wait for document readyState interactive/complete
  await waitFor(
    async () => {
      const state = await page.evalJs<string>('return document.readyState;');
      return state === 'interactive' || state === 'complete';
    },
    15_000,
    80,
    'document.readyState',
  );

  return {
    proc,
    cdpPort,
    page,
    stderr: () => stderrBuf,
    close: async () => {
      page.close();
      if (proc.exitCode === null) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
            resolve();
          }, 5_000);
          proc.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
          try {
            proc.kill('SIGTERM');
          } catch {
            clearTimeout(timer);
            resolve();
          }
        });
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Real local Connect-Web HTTP server (JSON unary + NDJSON WatchSession stream)
// ---------------------------------------------------------------------------

export interface MockConnectServerOptions {
  nodeHostname?: string;
  daemonId?: string;
  workspaceRoot?: string;
  sessions?: Array<Record<string, unknown>>;
  snapshots?: Record<string, Record<string, unknown>>;
  gitStatus?: Record<string, unknown>;
  worktrees?: Array<Record<string, unknown>>;
  onSendCommand?: (reqBody: Record<string, unknown>) => Record<string, unknown> | void;
}

export interface MockConnectServer {
  port: number;
  baseUrl: string;
  hasWatcher: (sessionId: string) => boolean;
  pushSessionFrame: (sessionId: string, frame: Record<string, unknown>) => void;
  close: () => Promise<void>;
}

export async function startMockConnectServer(
  options: MockConnectServerOptions = {},
): Promise<MockConnectServer> {
  const daemonId = options.daemonId ?? 'daemon-e2e-web-01';
  const nodeHostname = options.nodeHostname ?? 'E2E-Connect-Node';
  const workspaceRoot = options.workspaceRoot ?? '/workspace/ZephyrDesktop';
  const sessions = options.sessions ?? [];
  const snapshots = options.snapshots ?? {};
  const watchStreams = new Map<string, Set<http.ServerResponse>>();

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Connect-Protocol-Version',
    );

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown> = {};
      try {
        body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      } catch {
        body = {};
      }

      const urlPath = (req.url || '').split('?')[0];

      if (urlPath === '/zephyr.core.v1.SessionService/WatchSession') {
        const sessionId = String(body.sessionId ?? '');
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        let set = watchStreams.get(sessionId);
        if (!set) {
          set = new Set();
          watchStreams.set(sessionId, set);
        }
        set.add(res);
        res.write(
          `${JSON.stringify({
            sessionId,
            seq: '0',
            timestampUnixMs: String(Date.now()),
            turnId: '',
            event: 'watchAttached',
            watchAttached: {
              latestSeq: String(snapshots[sessionId]?.latestSeq ?? '0'),
              activeTurnId: '',
              turnStatus: 'TURN_STATUS_COMPLETED',
              pendingApprovals: snapshots[sessionId]?.pendingApprovals ?? [],
            },
          })}\n`,
        );
        res.on('close', () => {
          set?.delete(res);
        });
        return;
      }

      const sendJson = (payload: unknown) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(payload));
      };

      switch (urlPath) {
        case '/zephyr.core.v1.NodeService/Handshake':
          sendJson({
            daemonId,
            daemonEpoch: 'epoch-e2e-001',
            hostname: nodeHostname,
            version: '0.1.0-e2e',
            protocolVersion: 1,
            ephemeral: false,
          });
          return;

        case '/zephyr.core.v1.NodeService/ListHarnesses':
          sendJson({
            harnesses: [
              {
                id: 'bamboo',
                kind: 'HARNESS_KIND_BAMBOO',
                displayName: 'Bamboo Native',
                available: true,
                capabilities: {
                  supportsSteer: true,
                  supportsFollowUp: true,
                  supportsApproval: true,
                  supportsUndo: true,
                  supportsWorktree: true,
                  supportsSlashCommands: true,
                },
              },
              {
                id: 'claude',
                kind: 'HARNESS_KIND_CLAUDE',
                displayName: 'Claude Code',
                available: true,
                capabilities: {
                  supportsSteer: false,
                  supportsFollowUp: true,
                  supportsApproval: true,
                  supportsUndo: false,
                  supportsWorktree: false,
                  supportsSlashCommands: true,
                },
              },
            ],
          });
          return;

        case '/zephyr.core.v1.SessionService/ListSessions':
          sendJson({ sessions });
          return;

        case '/zephyr.core.v1.SessionService/GetSessionSnapshot': {
          const sid = String(body.sessionId ?? '');
          sendJson(
            snapshots[sid] ?? {
              session: sessions.find((s) => s.sessionId === sid) ?? {
                sessionId: sid,
                title: 'Empty Session',
                workspaceRoot,
                effectiveCwd: workspaceRoot,
                harnessKind: 'HARNESS_KIND_BAMBOO',
                turnStatus: 'TURN_STATUS_COMPLETED',
                latestSeq: '0',
              },
              latestSeq: '0',
              messages: [],
              pendingApprovals: [],
            },
          );
          return;
        }

        case '/zephyr.core.v1.SessionService/SendSessionCommand': {
          const custom = options.onSendCommand?.(body);
          sendJson(custom ?? { accepted: true, ok: true });
          return;
        }

        case '/zephyr.core.v1.BackgroundService/ListBackgroundTasks':
          sendJson({ tasks: [] });
          return;

        case '/zephyr.core.v1.WorkspaceService/GetGitStatus':
          sendJson(
            options.gitStatus ?? {
              isGitRepo: true,
              branch: 'main',
              headShortSha: 'a1b2c3d',
              changes: [
                {
                  path: 'src/renderer/features/chat-timeline/ChatTimeline.tsx',
                  status: 'M',
                  staged: false,
                  additions: 14,
                  deletions: 3,
                  diff: [
                    '@@ -10,4 +10,7 @@',
                    ' export function ChatTimeline() {',
                    '-  const legacy = true;',
                    '+  const virtualized = true;',
                    '+  const gpuReleased = true;',
                    ' }',
                  ].join('\n'),
                },
              ],
            },
          );
          return;

        case '/zephyr.core.v1.WorkspaceService/ListWorktrees':
          sendJson({
            worktrees: options.worktrees ?? [
              {
                path: workspaceRoot,
                branch: 'main',
                headSha: 'a1b2c3d4e5f6',
                isMain: true,
                isDirty: true,
              },
            ],
          });
          return;

        case '/zephyr.core.v1.WorkspaceService/ListSkills':
          sendJson({ skills: [] });
          return;

        case '/zephyr.core.v1.WorkspaceService/ListSlashCommands':
          sendJson({ commands: [] });
          return;

        case '/zephyr.core.v1.ConfigService/GetConfigSummary':
          sendJson({
            providers: [{ id: 'anthropic', displayName: 'Anthropic', configured: true }],
            defaultModel: 'claude-sonnet-4',
          });
          return;

        case '/zephyr.core.v1.ConfigService/GetDiagnostics':
          sendJson({
            daemonId,
            daemonEpoch: 'epoch-e2e-001',
            logPath: '/tmp/zephyr-daemon.log',
            uptimeSeconds: '42',
          });
          return;

        default:
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: `Unhandled Connect route: ${urlPath}` }));
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to obtain Connect server port');
  }

  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    hasWatcher: (sessionId) => {
      const clients = watchStreams.get(sessionId);
      return Boolean(clients && clients.size > 0);
    },
    pushSessionFrame: (sessionId, frame) => {
      const clients = watchStreams.get(sessionId);
      if (!clients) return;
      const line = `${JSON.stringify(frame)}\n`;
      for (const client of clients) {
        if (!client.writableEnded) {
          client.write(line);
        }
      }
    },
    close: async () => {
      for (const clients of watchStreams.values()) {
        for (const client of clients) {
          try {
            client.end();
          } catch {
            // ignore
          }
        }
      }
      watchStreams.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

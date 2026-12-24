/**
 * 提供 E2E 测试专用的静态产物托管 HTTP 服务与本地 Connect-Web 协议模拟服务端。
 *
 * @remarks
 * 本模块运行于 Node 测试进程（Vitest `e2e` 层），用于在纯静态 Web 与 Chromium 压测场景中
 * 提供真实 `dist/renderer/` 静态资源托管及可控的 Connect-Web Unary / NDJSON 流式响应。
 *
 * ## 核心导出
 *
 * - {@link startStaticRendererServer}：托管构建产出的静态前端资源并记录请求日志；
 * - {@link startMockConnectServer}：提供支持 `WatchSession` 流推送的本地 Connect-Web 桩服务；
 * - {@link StaticRequestLog}、{@link StaticRendererServer}、{@link MockConnectServerOptions}、
 *   {@link MockConnectServer}：服务端实例与配置类型定义。
 *
 * ## 资源清理
 *
 * 所有启动的服务端均返回异步 `close()` 方法，必须在测试 `afterAll` 阶段关闭以释放端口与长连接流。
 *
 * @packageDocumentation
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// ==============================
// 导出静态产物服务器类型与启动器
// ==============================

/**
 * 静态产物服务器记录的单条 HTTP 请求日志。
 */
export interface StaticRequestLog {
  /** HTTP 请求方法（如 `'GET'`）。 */
  method: string;

  /** 请求原始路径与查询串。 */
  url: string;

  /** 返回的 HTTP 状态码（如 `200`、`403`、`404`）。 */
  statusCode: number;
}

/**
 * 已启动的本地 `dist/renderer/` 静态资源服务器句柄。
 */
export interface StaticRendererServer {
  /** 实际绑定的本地监听端口号。 */
  port: number;

  /** 本地访问基址（形如 `http://127.0.0.1:<port>`）。 */
  baseUrl: string;

  /** 运行期间收到的全部静态文件请求日志数组。 */
  requests: StaticRequestLog[];

  /** 停止 HTTP 服务器并等待连接排空。 */
  close: () => Promise<void>;
}

/**
 * 启动托管真实 `dist/renderer/` 产物的本地 HTTP 静态文件服务器。
 *
 * @remarks
 * 强制限制路径必须解析在 `distRendererDir` 根目录内（越界返回 `403`），
 * 所有 `200` 响应均附带 `Cache-Control: no-store` 以防 E2E 复测命中陈旧资源。
 *
 * @param distRendererDir - 前端构建输出目录路径（必须包含 `index.html`）
 * @returns 已就绪的 {@link StaticRendererServer} 服务实例句柄
 * @throws 当 `index.html` 不存在或监听端口失败时抛出异常
 */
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

// ==============================
// 导出本地模拟 Connect-Web 服务类型与启动器
// ==============================

/**
 * 本地 Connect-Web 模拟服务端的初始化配置项。
 */
export interface MockConnectServerOptions {
  /** 模拟节点主机名。 @defaultValue `'E2E-Connect-Node'` */
  nodeHostname?: string;

  /** 模拟守护进程唯一标识。 @defaultValue `'daemon-e2e-web-01'` */
  daemonId?: string;

  /** 默认工作区根路径。 @defaultValue `'/workspace/VerdorDesktop'` */
  workspaceRoot?: string;

  /** 预置的会话摘要列表。 */
  sessions?: Array<Record<string, unknown>>;

  /** 按 `sessionId` 索引的会话快照响应字典。 */
  snapshots?: Record<string, Record<string, unknown>>;

  /** 自定义 `WorkspaceService/GetGitStatus` 响应对象。 */
  gitStatus?: Record<string, unknown>;

  /** 自定义 `WorkspaceService/ListWorktrees` 响应列表。 */
  worktrees?: Array<Record<string, unknown>>;

  /** 自定义 `ProjectService/ListRegisteredRepos` 响应列表。 */
  registeredRepos?: Array<Record<string, unknown>>;

  /** 自定义 `SessionService/ListTagDefinitions` 初始标签定义列表。 */
  tagDefinitions?: Array<Record<string, unknown>>;

  /** 拦截并自定义 `SessionService/SendSessionCommand` 响应的钩子。 */
  onSendCommand?: (reqBody: Record<string, unknown>) => Record<string, unknown> | void;

  /** 自定义 `SessionService/CreateSessionStream` 服务端流式冷启动的异步钩子。 */
  onCreateSessionStream?: (
    reqBody: Record<string, unknown>,
    res: http.ServerResponse,
  ) => void | Promise<void>;
}

/**
 * 已启动的本地 Connect-Web 协议模拟服务端句柄。
 */
export interface MockConnectServer {
  /** 实际绑定的本地监听端口号。 */
  port: number;

  /** Connect-Web 请求基址（形如 `http://127.0.0.1:<port>`）。 */
  baseUrl: string;

  /** 判断指定会话当前是否已有前端订阅建立 `WatchSession` 长流。 */
  hasWatcher: (sessionId: string) => boolean;

  /** 向订阅指定会话的所有在途 `WatchSession` 流主动推送单条 NDJSON 帧。 */
  pushSessionFrame: (sessionId: string, frame: Record<string, unknown>) => void;

  /** 主动关闭所有流式订阅句柄并停止 HTTP 服务器。 */
  close: () => Promise<void>;
}

/**
 * 启动本地 Connect-Web HTTP 模拟服务端，支持 JSON Unary 调用与 NDJSON `WatchSession` 流式推送。
 *
 * @param options - 可选的节点身份、会话快照及响应自定义配置
 * @returns 已就绪的 {@link MockConnectServer} 实例句柄
 */
export async function startMockConnectServer(
  options: MockConnectServerOptions = {},
): Promise<MockConnectServer> {
  const daemonId = options.daemonId ?? 'daemon-e2e-web-01';
  const nodeHostname = options.nodeHostname ?? 'E2E-Connect-Node';
  const workspaceRoot = options.workspaceRoot ?? '/workspace/VerdorDesktop';
  const sessions = options.sessions ?? [];
  const snapshots = options.snapshots ?? {};
  const watchStreams = new Map<string, Set<http.ServerResponse>>();

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Connect-Protocol-Version, X-Verdor-Client-Id, X-Verdor-Locale',
    );

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      let jsonSlice = rawBuf;
      if (
        rawBuf.length >= 5 &&
        (contentType.includes('application/connect+json') ||
          (rawBuf[0] <= 3 && rawBuf.readUInt32BE(1) === rawBuf.length - 5))
      ) {
        const frameLen = rawBuf.readUInt32BE(1);
        jsonSlice = rawBuf.subarray(5, 5 + frameLen);
      }
      const rawBody = jsonSlice.toString('utf8');
      let body: Record<string, unknown> = {};
      try {
        body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      } catch {
        body = {};
      }

      const urlPath = (req.url || '').split('?')[0];

      if (urlPath === '/verdor.core.v1.SessionService/WatchSession') {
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
        case '/verdor.core.v1.NodeService/Handshake':
          sendJson({
            daemonId,
            daemonEpoch: 'epoch-e2e-001',
            hostname: nodeHostname,
            version: '0.1.0-e2e',
            protocolVersion: 1,
            ephemeral: false,
          });
          return;

        case '/verdor.core.v1.NodeService/ListHarnesses':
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

        case '/verdor.core.v1.SessionService/ListSessions':
          sendJson({ sessions });
          return;

        case '/verdor.core.v1.ProjectService/ListRegisteredRepos':
          sendJson({ repos: options.registeredRepos ?? [] });
          return;

        case '/verdor.core.v1.SessionService/ListTagDefinitions':
          sendJson({ definitions: options.tagDefinitions ?? [] });
          return;

        case '/verdor.core.v1.SessionService/UpsertTagDefinition': {
          const defs = (options.tagDefinitions ??= []);
          const rawName = String(body.name ?? '').trim();
          const tagId = String(body.tagId ?? '').trim() || `tag-${defs.length + 1}`;
          const next = {
            tagId,
            name: rawName,
            icon: String(body.icon ?? 'tag') || 'tag',
            colorToken: String(body.colorToken ?? 'neutral') || 'neutral',
            createdUnixMs: String(Date.now()),
            updatedUnixMs: String(Date.now()),
          };
          const idx = defs.findIndex((d) => d.tagId === tagId);
          if (idx >= 0) defs[idx] = next;
          else defs.push(next);
          sendJson({ definition: next });
          return;
        }

        case '/verdor.core.v1.SessionService/DeleteTagDefinition': {
          const defs = (options.tagDefinitions ??= []);
          const tagId = String(body.tagId ?? '');
          const idx = defs.findIndex((d) => d.tagId === tagId);
          if (idx >= 0) defs.splice(idx, 1);
          sendJson({ deleted: idx >= 0 });
          return;
        }

        case '/verdor.core.v1.SessionService/UpdateSessionMetadata': {
          const sid = String(body.sessionId ?? '');
          const target = sessions.find((s) => s.sessionId === sid);
          if (target) {
            if (typeof body.title === 'string' && body.title.trim()) {
              target.title = body.title.trim();
            }
            if (typeof body.pinned === 'boolean') {
              target.pinned = body.pinned;
            }
            if (body.lastReadSeq !== undefined) {
              target.lastReadSeq = String(body.lastReadSeq);
            }
            if (body.updateTags && Array.isArray(body.tagIds)) {
              const defs = options.tagDefinitions ?? [];
              const existing = Array.isArray(target.tags)
                ? (target.tags as Array<Record<string, unknown>>)
                : [];
              target.tags = (body.tagIds as string[]).map((tid) => {
                const prev = existing.find((t) => t.tagId === tid);
                if (prev) return prev;
                const def = defs.find((d) => d.tagId === tid);
                return {
                  tagId: tid,
                  name: String(def?.name ?? tid),
                  icon: String(def?.icon ?? 'tag'),
                  colorToken: String(def?.colorToken ?? 'neutral'),
                  origin: 'TAG_ORIGIN_USER',
                  taggedByModel: '',
                  reason: '',
                  createdUnixMs: String(Date.now()),
                };
              });
            }
            if (body.updateMountedRepos && Array.isArray(body.repoIds)) {
              const repos = options.registeredRepos ?? [];
              target.mountedRepos = (body.repoIds as string[]).map((rid, idx) => {
                const repo = repos.find((r) => r.repoId === rid);
                return {
                  mountId: `m-${rid}`,
                  repoId: rid,
                  mountAlias: String(repo?.displayName ?? rid),
                  originRootPath: String(repo?.originRootPath ?? `/workspace/${rid}`),
                  activeTargetPath: String(repo?.originRootPath ?? `/workspace/${rid}`),
                  activeWorktreeBranch: 'main',
                  status: 'active',
                  isWorktree: false,
                  sortOrder: idx,
                };
              });
            }
          }
          sendJson({
            session: target ?? { sessionId: sid },
            pendingContextDeltaCount: 1,
          });
          return;
        }

        case '/verdor.core.v1.SessionService/GetSessionSnapshot': {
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

        case '/verdor.core.v1.SessionService/SendSessionCommand': {
          const custom = options.onSendCommand?.(body);
          sendJson(custom ?? { accepted: true, ok: true });
          return;
        }

        case '/verdor.core.v1.SessionService/CreateSessionStream': {
          if (!options.onCreateSessionStream) {
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ code: 'unimplemented', message: 'CreateSessionStream not mocked' }));
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          void Promise.resolve(options.onCreateSessionStream(body, res)).catch((err) => {
            if (!res.writableEnded) {
              res.end(`${JSON.stringify({ error: String(err) })}\n`);
            }
          });
          return;
        }

        case '/verdor.core.v1.BackgroundService/ListBackgroundTasks':
          sendJson({ tasks: [] });
          return;

        case '/verdor.core.v1.WorkspaceService/GetGitStatus':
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

        case '/verdor.core.v1.WorkspaceService/ListWorktrees':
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

        case '/verdor.core.v1.WorkspaceService/ListSkills':
          sendJson({ skills: [] });
          return;

        case '/verdor.core.v1.WorkspaceService/ListSlashCommands':
          sendJson({ commands: [] });
          return;

        case '/verdor.core.v1.ConfigService/GetConfigSummary':
          sendJson({
            providers: [{ id: 'anthropic', displayName: 'Anthropic', configured: true }],
            defaultModel: 'claude-sonnet-4',
          });
          return;

        case '/verdor.core.v1.ConfigService/GetDiagnostics':
          sendJson({
            daemonId,
            daemonEpoch: 'epoch-e2e-001',
            logPath: '/tmp/verdor-daemon.log',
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
            // 忽略客户端流已关闭导致的终止异常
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

// ==============================
// 私有静态文件 MIME 类型映射
// ==============================

// 仅覆盖 dist/renderer 前端构建产物可能包含的静态扩展名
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

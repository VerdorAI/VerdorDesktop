/**
 * 提供 E2E 测试启动 Electron 实例并建立 CDP 调试会话的统一入口，同时重导出底层原语与模拟服务端。
 *
 * @remarks
 * 本模块运行于 Node 测试进程（Vitest `e2e` 层），供 `tests/e2e/*.e2e.ts` 测试文件引入。
 *
 * ## 核心能力分组
 *
 * - Electron 启动与 CDP 附着：{@link resolveElectronBinary}、{@link launchElectronWithCdp}、
 *   {@link LaunchedElectronSession}；
 * - CDP 客户端与等待原语（重导出自 `./cdp-protocol`）：{@link CdpPageClient}、
 *   {@link getFreePort}、{@link sleep}、{@link waitFor}、{@link ConsoleEntry}、
 *   {@link PageExceptionEntry}；
 * - 静态产物与 Connect-Web 服务（重导出自 `./mock-servers`）：
 *   {@link startStaticRendererServer}、{@link startMockConnectServer} 及相关类型。
 *
 * ## 资源清理
 *
 * 调用 {@link launchElectronWithCdp} 后，必须在 `afterAll` 或 `finally` 中调用
 * `session.close()`，确保 CDP WebSocket 与 Electron 进程按先 `SIGTERM` 后 `SIGKILL` 回收。
 *
 * @packageDocumentation
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { VERDOR_ISOLATION_ENV_KEYS } from '../../../src/main/app/runtime-isolation';
import { CdpPageClient, getFreePort, waitFor } from './cdp-protocol';

/**
 * 剥离宿主机继承的 6 个 Verdor 隔离环境变量后再合并测试显式 `overrides`，防止宿主环境污染测试隔离态。
 */
export function buildSanitizedChildEnv(overrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {
    ...process.env,
    LANG: 'zh_CN.UTF-8',
    LC_ALL: 'zh_CN.UTF-8',
  };
  for (const key of VERDOR_ISOLATION_ENV_KEYS) {
    delete sanitized[key];
  }
  return {
    ...sanitized,
    ...(overrides ?? {}),
  };
}

// ==============================
// 重导出底层 CDP 原语与模拟服务端
// ==============================

export {
  CdpPageClient,
  getFreePort,
  sleep,
  waitFor,
  type ConsoleEntry,
  type PageExceptionEntry,
} from './cdp-protocol';

export {
  startMockConnectServer,
  startStaticRendererServer,
  type MockConnectServer,
  type MockConnectServerOptions,
  type StaticRendererServer,
  type StaticRequestLog,
} from './mock-servers';

// ==============================
// 导出 Electron 启动器与会话类型
// ==============================

/**
 * CDP `/json/list` 返回的调试目标描述对象。
 *
 * @internal
 */
export interface CdpTarget {
  /** 调试目标唯一 ID。 */
  id: string;

  /** 目标类型（例如 `'page'`、`'background_page'`）。 */
  type: string;

  /** 页面标题。 */
  title: string;

  /** 当前加载的页面 URL。 */
  url: string;

  /** 可供建立 CDP WebSocket 调试连接的地址。 */
  webSocketDebuggerUrl?: string;
}

/**
 * 已拉起并成功附着 CDP 会话的 Electron 测试实例句柄。
 */
export interface LaunchedElectronSession {
  /** Electron 主进程子进程实例。 */
  proc: ChildProcess;

  /** 分配给 `--remote-debugging-port` 的调试端口号。 */
  cdpPort: number;

  /** 已连接目标页签的 CDP 页面客户端。 */
  page: CdpPageClient;

  /** 本次非打包测试实例实际生效的隔离运行时根目录（默认 `<userDataDir>/verdor-runtime`）。 */
  verdorRootDir: string;

  /** 读取启动至今收集的 stderr 输出文本快照。 */
  stderr: () => string;

  /** 关闭 CDP 会话并优雅停止 Electron 进程（超时后发送 `SIGKILL`）。 */
  close: () => Promise<void>;
}

/**
 * 解析当前工作区 `electron` 依赖包对应的可执行二进制绝对路径。
 *
 * @returns Electron 可执行文件路径
 * @throws 当无法通过 `require('electron')` 找到有效可执行文件时抛出异常
 */
export function resolveElectronBinary(): string {
  const electronBin = require('electron') as unknown;
  if (typeof electronBin !== 'string' || !fs.existsSync(electronBin)) {
    throw new Error(`Electron binary not found via require('electron'): ${String(electronBin)}`);
  }
  return electronBin;
}

/**
 * 以隔离 `--user-data-dir` 与动态分配的 `--remote-debugging-port` 启动 Electron 并等待页面就绪。
 *
 * @remarks
 * 依次完成以下启动门槛：
 * 1. 轮询 `/json/list` 匹配目标页签（默认过滤 `devtools://` 页签，支持传入自定义 `urlMatcher`）；
 * 2. 通过 {@link CdpPageClient.connect} 建立 WebSocket 会话；
 * 3. 等待页面 `document.readyState` 进入 `'interactive'` 或 `'complete'`。
 *
 * @param options - Electron 启动参数配置
 * @returns 包含子进程句柄、CDP 客户端与清理函数的 {@link LaunchedElectronSession}
 * @throws 当子进程提前退出、目标页签超时未就绪或文档就绪超时时抛出异常
 */
export async function launchElectronWithCdp(options: {
  /** Electron 主进程入口路径（如 `dist/main/index.cjs` 或测试壳脚本）。 */
  entryPath: string;

  /** 追加传递给 Electron 可执行文件的命令行参数。 */
  extraArgs?: string[];

  /** 需要合并注入的子进程环境变量。 */
  env?: NodeJS.ProcessEnv;

  /** 独立的用户数据目录路径，避免污染宿主真实应用配置。 */
  userDataDir: string;

  /** 可选的目标调试页签匹配谓词。 */
  urlMatcher?: (target: CdpTarget) => boolean;
}): Promise<LaunchedElectronSession> {
  const electronBin = resolveElectronBinary();
  const cdpPort = await getFreePort();
  fs.mkdirSync(options.userDataDir, { recursive: true });

  const hasExplicitLangArg = (options.extraArgs ?? []).some((arg) => arg.startsWith('--lang='));
  const localeArgs = hasExplicitLangArg ? [] : ['--lang=zh-CN'];

  const args = [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${options.userDataDir}`,
    '--use-mock-keychain',
    ...localeArgs,
    options.entryPath,
    ...(options.extraArgs ?? []),
  ];

  const childEnv = buildSanitizedChildEnv(options.env);
  const verdorRootDir = childEnv.VERDOR_HOME?.trim()
    ? path.resolve(childEnv.VERDOR_HOME.trim())
    : childEnv.VERDOR_RUNTIME_SCOPE?.trim().toLowerCase() === 'project'
      ? path.join(path.resolve(childEnv.VERDOR_PROJECT_ROOT?.trim() || process.cwd()), '.verdor-runtime')
      : path.join(path.resolve(options.userDataDir), 'verdor-runtime');

  let stderrBuf = '';
  const proc = spawn(electronBin, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: childEnv,
  });
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderrBuf += chunk.toString('utf8');
  });

  const target = await waitFor(async () => {
    if (proc.exitCode !== null) {
      throw new Error(`Electron exited early (code=${proc.exitCode}): ${stderrBuf.slice(-1200)}`);
    }
    const resp = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
      signal: AbortSignal.timeout(3_000),
    }).catch(() => null);
    if (!resp || !resp.ok) return null;
    const list = (await resp.json()) as CdpTarget[];
    const pages = list.filter((t) => t.type === 'page' && Boolean(t.webSocketDebuggerUrl));
    if (options.urlMatcher) {
      return pages.find(options.urlMatcher) ?? null;
    }
    return pages.find((t) => !t.url.startsWith('devtools://')) ?? null;
  }, 20_000, 120, 'Electron CDP page target');

  const page = await CdpPageClient.connect(target.webSocketDebuggerUrl!);

  // 等待主文档进入 interactive 或 complete 状态后再交还控制权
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
    verdorRootDir,
    stderr: () => stderrBuf,
    close: async () => {
      page.close();
      if (proc.exitCode === null) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              // 忽略进程已退出的强制终止错误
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

// ==============================
// 私有 CommonJS 模块加载器
// ==============================

// 供 resolveElectronBinary 通过 CommonJS 入口解析 node_modules/electron 二进制路径
const require = createRequire(import.meta.url);

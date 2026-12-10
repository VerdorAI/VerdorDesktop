import { spawn } from 'node:child_process';

import type {
  ConnectionMode,
  EphemeralConnectionConfig,
  HandshakeResponse__Output,
  PersistentConnectionConfig,
  RemoteConnectionConfig,
} from '../shared/types';
import { logMainInfo, logMainWarn } from './app/logger';
import { readEndpointRecord } from './daemon/locator';
import type { ResolvedVerdorPaths } from './daemon/paths';
import type { EphemeralSidecar } from './daemon/sidecar';
import type { VerdorRpcFacade } from './rpc';
import type { TransportTarget } from './transport/types';

// ==============================
// 导出连接模式拨号辅助契约与实现
// ==============================

/**
 * `[Main]` 模式拨号器运行所需的只读上下文依赖。
 *
 * @internal
 */
export interface ConnectionDialContext {
  /** 主进程 gRPC 门面客户端，用于执行实际传输拨号与协议握手。 */
  readonly rpc: VerdorRpcFacade;

  /**
   * 可选覆盖的传输拨号与握手执行器（供 `ConnectionManager` 实现 Make-Before-Break 暂存拨号）；
   * 未提供时默认调用 `rpc.connect(target)`。
   */
  readonly dialTarget?: (target: TransportTarget) => Promise<HandshakeResponse__Output>;

  /** 当前解析后的本地 `~/.verdor` 路径集合。 */
  readonly paths: ResolvedVerdorPaths;

  /** 受管临时边车控制器（用于模式 2 隔离启动与停止）。 */
  readonly sidecar: EphemeralSidecar;

  /** 解析本地 `verdor` 可执行文件路径的回调；未找到时返回 `null`。 */
  readonly resolveDaemonBinary: () => string | null;

  /** 可选进程存活探测回调（供单元测试注入，默认使用 `process.kill(pid, 0)`）。 */
  readonly isProcessAlive?: (pid: number) => boolean;
}

function invokeDialTarget(
  ctx: ConnectionDialContext,
  target: TransportTarget,
): Promise<HandshakeResponse__Output> {
  if (ctx.dialTarget) {
    return ctx.dialTarget(target);
  }
  return ctx.rpc.connect(target);
}

/**
 * `[Main]` 检查目标操作系统 PID 是否仍存活（用于区分僵死占锁进程与残留陈旧 `endpoint.json`）。
 */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

/**
 * `[Main]` 按模式 1（`persistent`）连接本机常驻 VerdorDaemon。
 *
 * @remarks
 * 执行顺序如下：
 * 1. 若配置提供非空 `socketPathOverride`，直接通过 UDS 拨号该套接字路径；
 * 2. 否则读取 `endpoint.json` 并校验握手返回的 `ephemeral` 必须为 `false`；
 * 3. 若已有常驻端点握手失败，先探测 `endpoint.pid` 是否仍存活：
 *    - 若旧进程仍存活（僵死或死锁占着 `daemon.lock`），立即快速失败并给出明确排障提示，绝不盲目重复拉新进程撞锁空等 10s；
 *    - 若旧进程已退出且 `autoStart` 为真，则以 `detached: true`、`stdio: 'ignore'` + `child.unref()` 拉起常驻
 *      进程（**关闭桌面端不会终止该常驻守护进程**），并在 10 秒内每 120ms 轮询新的 `endpoint.json` 直至握手成功。
 *
 * @param ctx - 拨号上下文依赖
 * @param config - 常驻模式连接配置
 * @returns 常驻守护进程返回的 {@link HandshakeResponse__Output}
 * @throws `Error` 当端点不可达且未开启 `autoStart`、既有进程无响应、找不到可执行文件或拉起轮询超时时 reject
 */
export async function dialPersistentDaemon(
  ctx: ConnectionDialContext,
  config: PersistentConnectionConfig,
): Promise<HandshakeResponse__Output> {
  if (config.socketPathOverride?.trim()) {
    return invokeDialTarget(ctx, {
      kind: 'uds',
      socketPath: config.socketPathOverride.trim(),
    });
  }

  const checkAlive = ctx.isProcessAlive ?? isPidAlive;

  // 1. 优先探测并复用既有 endpoint.json 宣告的本机常驻 Daemon
  const existing = readEndpointRecord(ctx.paths.endpointFile);
  if (existing && existing.address) {
    try {
      const hs = await invokeDialTarget(ctx, {
        kind: 'uds',
        socketPath: existing.address,
      });
      if (hs.ephemeral) {
        throw new Error(
          'Discovered endpoint reports ephemeral=true; expected persistent daemon',
        );
      }
      return hs;
    } catch (err) {
      const errMsg = (err as Error).message;
      const existingAlive = existing.pid > 0 && checkAlive(existing.pid);
      logMainWarn('dialer', 'Failed to handshake existing persistent daemon endpoint', {
        address: existing.address,
        pid: existing.pid,
        existingAlive,
        autoStart: Boolean(config.autoStart),
        error: errMsg,
      });
      if (existingAlive) {
        throw new Error(
          `本机常驻服务进程 (PID ${existing.pid}) 仍在运行但握手无响应 (${existing.address}): ${errMsg}。请检查或重启本机服务后重试。`,
        );
      }
      if (!config.autoStart) {
        throw new Error(`本机常驻 Daemon 不可达 (${existing.address}): ${errMsg}`);
      }
    }
  } else if (!config.autoStart) {
    throw new Error(
      `未检测到运行中的本机常驻 Daemon (${ctx.paths.endpointFile} 不存在)。请先启动 verdor daemon 或勾选自动拉起。`,
    );
  }

  // 2. 以 detached + unref 拉起独立的常驻进程（关闭 Electron 时不会连带终止）
  const bin = ctx.resolveDaemonBinary();
  if (!bin) {
    throw new Error(
      '[DAEMON_BINARY_MISSING] 尚未准备本机运行服务程序，可自动下载安装或手动选择本地程序。',
    );
  }

  logMainInfo('dialer', 'Spawning detached persistent verdor daemon', {
    binaryPath: bin,
    homeDir: ctx.paths.homeDir,
  });

  let spawnError: Error | null = null;
  let earlyExitCode: number | null = null;
  let earlyExitSignal: NodeJS.Signals | null = null;

  const child = spawn(bin, ['daemon', '--foreground', '--home', ctx.paths.homeDir], {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      HOME: ctx.paths.homeDir,
    },
  });
  const onError = (err: Error) => {
    spawnError = err;
  };
  const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
    earlyExitCode = code;
    earlyExitSignal = signal;
  };
  child.once('error', onError);
  child.once('exit', onExit);
  child.unref();

  try {
    // 3. 在 10s 超时窗口内轮询 endpoint.json 并尝试 gRPC 握手直至就绪
    const deadline = Date.now() + 10_000;
    let lastError = '等待常驻 Daemon 发布 endpoint.json 超时';
    while (Date.now() < deadline) {
      if (spawnError) {
        throw new Error(`自动拉起常驻 Daemon 失败: ${(spawnError as Error).message}`);
      }
      try {
        const ep = readEndpointRecord(ctx.paths.endpointFile);
        const isStaleExistingRecord =
          Boolean(existing) &&
          ep !== null &&
          ep.daemon_epoch === existing?.daemon_epoch &&
          ep.pid === existing?.pid;
        if (ep && ep.address && !isStaleExistingRecord) {
          const hs = await invokeDialTarget(ctx, {
            kind: 'uds',
            socketPath: ep.address,
          });
          if (hs.ephemeral) {
            throw new Error(
              'Discovered endpoint reports ephemeral=true; expected persistent daemon',
            );
          }
          return hs;
        }
      } catch (err) {
        lastError = (err as Error).message;
      }
      if (earlyExitCode !== null || earlyExitSignal !== null) {
        throw new Error(
          `自动拉起常驻 Daemon 进程提前退出 (code=${earlyExitCode ?? 'null'}, signal=${earlyExitSignal ?? 'null'}): ${lastError}`,
        );
      }
      await sleep(120);
    }
    throw new Error(`自动拉起常驻 Daemon 失败: ${lastError}`);
  } finally {
    child.removeListener('error', onError);
    child.removeListener('exit', onExit);
  }
}

/**
 * `[Main]` 按模式 2（`ephemeral`）拉起并连接隔离的临时边车守护进程。
 *
 * @remarks
 * 通过 {@link EphemeralSidecar.start} 启动隔离的 `--ephemeral --socket <tmp.sock>` 子进程
 * （不触碰 `daemon.lock` 与 `endpoint.json`），并在握手后强制校验 `handshake.ephemeral === true`。
 *
 * @param ctx - 拨号上下文依赖
 * @param config - 临时边车连接配置（可选自定义短套接字路径）
 * @returns 临时边车返回的 {@link HandshakeResponse__Output}
 * @throws `Error` 当找不到二进制、边车启动超时或 `handshake.ephemeral` 不为 `true` 时 reject
 */
export async function dialEphemeralSidecar(
  ctx: ConnectionDialContext,
  config: EphemeralConnectionConfig,
): Promise<HandshakeResponse__Output> {
  const bin = ctx.resolveDaemonBinary();
  if (!bin) {
    throw new Error(
      '[DAEMON_BINARY_MISSING] 尚未准备本机运行服务程序，可自动下载安装或手动选择本地程序。',
    );
  }

  return ctx.sidecar.start(
    {
      binaryPath: bin,
      homeDir: ctx.paths.homeDir,
      socketPathOverride: config.socketPathOverride,
    },
    async (socketPath) => {
      const hs = await invokeDialTarget(ctx, {
        kind: 'uds',
        socketPath,
      });
      if (!hs.ephemeral) {
        throw new Error('临时边车握手校验失败: 期望 handshake.ephemeral === true');
      }
      return hs;
    },
  );
}

/**
 * `[Main]` 按模式 3（`remote`）根据远端传输类型分发 gRPC 连接。
 *
 * @remarks
 * 支持 `direct_tcp`（TLS 1.3 + SHA-256 指纹钉扎）、`ssh_tunnel`（受管 SSH UDS 本地转发）
 * 与 `hub_zk_relay`（VerdorHub 零知识中继）；其他未实现传输（如 `connect_https` 在主进程侧未直连时）
 * 将抛出显式错误。
 *
 * @param ctx - 拨号上下文依赖
 * @param config - 远端连接配置
 * @returns 远端节点返回的 {@link HandshakeResponse__Output}
 * @throws `Error` 当传输拨号、证书钉扎、SSH 隧道或握手失败，或传入未实现的传输类型时 reject
 */
export async function dialRemoteNode(
  ctx: ConnectionDialContext,
  config: RemoteConnectionConfig,
): Promise<HandshakeResponse__Output> {
  if (config.remote.transport === 'direct_tcp') {
    return invokeDialTarget(ctx, {
      kind: 'direct_tcp',
      config: config.remote,
    });
  }
  if (config.remote.transport === 'ssh_tunnel') {
    return invokeDialTarget(ctx, {
      kind: 'ssh_tunnel',
      config: config.remote,
    });
  }
  if (config.remote.transport === 'hub_zk_relay') {
    return invokeDialTarget(ctx, {
      kind: 'hub_zk_relay',
      config: config.remote,
    });
  }
  throw new Error(
    `Transport ${config.remote.transport} is not implemented in desktop main process yet`,
  );
}

/**
 * `[Main]` 将官方运行模式枚举值映射为中文展示名称。
 *
 * @param mode - 桌面端连接模式（`'persistent'` / `'ephemeral'` / `'remote'`）
 * @returns 对应模式的中文可读标签
 */
export function getConnectionModeDisplayName(mode: ConnectionMode): string {
  switch (mode) {
    case 'persistent':
      return '常驻 Daemon';
    case 'ephemeral':
      return '临时边车';
    case 'remote':
      return '纯远控节点';
  }
}

// ==============================
// 私有异步等待辅助
// ==============================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * `[Main]` 基于系统 `ssh` 子进程的本地端口/UDS 加密转发传输拨号器（`design/0001`、`design/0094`）。
 *
 * @remarks
 * 负责以安全参数数组拉起 `ssh -N -L` 转发进程、验证本地 UDS 路径长度 `< 100` UTF-8 字节，
 * 并在运行期监听子进程意外退出事件供 {@link NodeLivenessController} 立即触发传输重拨号。
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import type { SshTunnelRemoteConfig } from '../../shared/types';
import {
  assertSocketPathWithinLimit,
  isSocketPathWithinLimit,
  MAX_SOCKET_PATH_BYTES,
} from '../daemon/paths';
import {
  createBaseChannelOptions,
  type DialedTransport,
  type TransportLifecycleHandlers,
} from './types';

// ==============================
// 导出 SSH 隧道管理器与拨号函数
// ==============================

/**
 * `[Main]` 管理单个 `ssh -N -L <local.sock>:<remote.sock>` 本地转发子进程的生命周期。
 *
 * @remarks
 * 启动时在短临时目录创建本地监听套接字并启用 `ExitOnForwardFailure=yes`、
 * `BatchMode=yes` 与 `ServerAliveInterval=15`，避免阻塞密码输入或静默挂死；
 * 失败与关闭时负责终止子进程并递归清理临时套接字目录。
 */
export class ManagedSshTunnel {
  private proc: ChildProcess | null = null;
  private tmpDir: string | null = null;
  private localSock: string | null = null;
  private stopping = false;
  private exitedUnexpectedlyError: Error | null = null;
  private readonly lifecycleListeners = new Set<TransportLifecycleHandlers>();

  /**
   * 绑定 SSH 隧道运行期生命周期监听器（监听 `ssh` 子进程意外退出并通知上层触发传输级重拨号，`design/0094`）。
   */
  public bindLifecycle(handlers: TransportLifecycleHandlers): () => void {
    this.lifecycleListeners.add(handlers);
    if (this.exitedUnexpectedlyError && handlers.onTerminalDisconnect) {
      const captured = this.exitedUnexpectedlyError;
      queueMicrotask(() => {
        if (!this.lifecycleListeners.has(handlers)) return;
        try {
          handlers.onTerminalDisconnect?.(captured);
        } catch {
          // 忽略监听器异常
        }
      });
    }
    return () => {
      this.lifecycleListeners.delete(handlers);
    };
  }

  /**
   * 启动 SSH UDS 本地端口转发并等待本地套接字文件就绪。
   *
   * @remarks
   * 若当前实例已有运行中的旧隧道，会先幂等调用 {@link ManagedSshTunnel.stop} 回收资源；
   * 当启动超时或子进程提前退出时，会自动回收残余进程及临时目录后再 reject。
   *
   * @param config - SSH 目标主机、远端 UDS 路径及可选端口与私钥路径
   * @param timeoutMs - 等待本地套接字就绪的超时毫秒数，默认 `10000`
   * @returns 本地就绪的 UDS 文件路径（长度严格小于 {@link MAX_SOCKET_PATH_BYTES}）
   * @throws `Error` 当临时路径超出 UDS 字节上限、`ssh` 拉起失败、提前退出或超时时 reject
   */
  public async start(config: SshTunnelRemoteConfig, timeoutMs = 10_000): Promise<string> {
    await this.stop();
    this.stopping = false;
    this.exitedUnexpectedlyError = null;

    const { tmpDir, localSock } = allocateShortTunnelDir();
    assertSocketPathWithinLimit(localSock);

    const args = [
      '-N',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'BatchMode=yes',
      '-o',
      'ServerAliveInterval=15',
      '-L',
      `${localSock}:${config.remoteSocketPath}`,
    ];
    if (config.sshPort && config.sshPort > 0) {
      args.push('-p', String(config.sshPort));
    }
    if (config.identityFile?.trim()) {
      args.push('-i', config.identityFile.trim());
    }
    args.push(config.sshTarget.trim());

    this.tmpDir = tmpDir;
    this.localSock = localSock;
    const child = spawn('ssh', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.proc = child;

    let stderrBuf = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 2048) {
        stderrBuf = stderrBuf.slice(-2048);
      }
    });

    try {
      await new Promise<void>((resolve, reject) => {
        let done = false;
        const finish = (err?: Error) => {
          if (done) return;
          done = true;
          clearInterval(poll);
          clearTimeout(timeout);
          if (err) reject(err);
          else resolve();
        };

        child.once('error', (err) => {
          finish(new Error(`Failed to spawn ssh tunnel: ${err.message}`));
        });
        child.once('exit', (code, signal) => {
          finish(
            new Error(
              `SSH tunnel exited prematurely (code=${code ?? 'null'}, signal=${signal ?? 'null'}): ${stderrBuf.trim()}`,
            ),
          );
        });

        const poll = setInterval(() => {
          if (fs.existsSync(localSock)) {
            finish();
          }
        }, 50);

        const timeout = setTimeout(() => {
          finish(
            new Error(
              `Timed out waiting for SSH tunnel socket ${localSock}: ${stderrBuf.trim()}`,
            ),
          );
        }, timeoutMs);
      });

      // 启动就绪后挂载运行期意外退出监听，驱动 ConnectionManager 执行 SSH 传输级重拨号（design/0094）
      child.once('exit', (code, signal) => {
        if (this.stopping || this.proc !== child) {
          return;
        }
        this.proc = null;
        const exitErr = new Error(
          `SSH tunnel exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'}): ${stderrBuf.trim()}`,
        );
        this.exitedUnexpectedlyError = exitErr;
        for (const listener of Array.from(this.lifecycleListeners)) {
          try {
            listener.onTerminalDisconnect?.(exitErr);
          } catch {
            // 忽略单个监听器回调异常
          }
        }
      });

      return localSock;
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  /**
   * 幂等停止受管 SSH 转发子进程并删除临时套接字目录。
   *
   * @remarks
   * 先发送 `SIGTERM` 等待子进程正常退出，若 2 秒内未退出则强制发送 `SIGKILL` 兜底，
   * 随后清理临时目录以防泄漏孤儿套接字文件。
   */
  public async stop(): Promise<void> {
    this.stopping = true;
    this.exitedUnexpectedlyError = null;
    this.lifecycleListeners.clear();
    const proc = this.proc;
    this.proc = null;

    if (proc && !proc.killed && proc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // 忽略进程已退出时的异常
          }
          resolve();
        }, 2_000);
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

    this.localSock = null;
    const tmpDir = this.tmpDir;
    this.tmpDir = null;
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // 忽略清理临时目录失败
      }
    }
  }
}

/**
 * `[Main]` 启动受管 SSH UDS 本地转发隧道并返回携带清理钩子的 gRPC {@link DialedTransport}。
 *
 * @remarks
 * 返回对象的 `cleanup` 回调绑定了 {@link ManagedSshTunnel.stop}，供连接池在断开或替换节点时
 * 自动回收底层 `ssh` 子进程与临时套接字目录。
 *
 * @param config - SSH 远端隧道连接配置
 * @returns 已就绪的 UDS 转发传输描述对象
 * @throws `Error` 当隧道进程启动失败或等待本地转发套接字超时时 reject
 */
export async function dialSshTunnelTransport(
  config: SshTunnelRemoteConfig,
): Promise<DialedTransport> {
  const tunnel = new ManagedSshTunnel();
  const localSock = await tunnel.start(config);

  return {
    targetKind: 'ssh_tunnel',
    dialTarget: `unix://${localSock}`,
    credentials: grpc.credentials.createInsecure(),
    channelOptions: createBaseChannelOptions(),
    endpointAddress: `${config.sshTarget} -> ${config.remoteSocketPath}`,
    transportLabel: 'SSH UDS Tunnel',
    bindLifecycle: (handlers) => tunnel.bindLifecycle(handlers),
    cleanup: () => tunnel.stop(),
  };
}

// ==============================
// 私有短路径临时套接字目录分配
// ==============================

/**
 * 在系统临时目录与 `/tmp` 中挑选满足 UDS 100 字节上限的私有（`0700`）隧道目录。
 * macOS 的 `os.tmpdir()`（`/var/folders/...`）路径常超过 60+ 字节，叠加目录与文件名易逼近
 * `sun_path`（104B）限制，因此不可用时需回退到 `/tmp`。
 */
function allocateShortTunnelDir(): { tmpDir: string; localSock: string } {
  const candidates = [os.tmpdir(), '/tmp'];
  for (const base of candidates) {
    try {
      const tmpDir = fs.mkdtempSync(path.join(base, 'zssh-'));
      // 非 Windows 平台收紧目录权限，防止同机其他用户访问转发套接字
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpDir, 0o700);
      }
      const localSock = path.join(tmpDir, 't.sock');
      if (isSocketPathWithinLimit(localSock)) {
        return { tmpDir, localSock };
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // 尝试下一个候选根目录
    }
  }
  throw new Error(
    `SSH tunnel local socket path exceeds ${MAX_SOCKET_PATH_BYTES} bytes in all temp candidates`,
  );
}

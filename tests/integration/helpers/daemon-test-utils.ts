/**
 * 提供 VerdorDaemon 集成测试共用的端口分配、进程探测、轮询等待与隔离配置工具。
 *
 * @remarks
 * 本模块运行于 Node 测试进程（Vitest `integration` 层），用于在不污染宿主
 * `~/.verdor` 的前提下生成隔离配置并管理真实的 `verdor` 守护进程生命周期。
 * 命名不以 `.test.ts` 结尾，不会被 Vitest 收集为测试文件。
 *
 * ## 核心导出
 *
 * - {@link getFreeTcpPort}：动态申请本机空闲回环 TCP 端口；
 * - {@link sleep} 与 {@link waitFor}：异步延时与轮询等待条件满足；
 * - {@link isProcessAlive}：通过 `process.kill(pid, 0)` 非破坏性探测进程存活；
 * - {@link seedDirectTlsConfig}：向隔离守护进程目录写入 `0600` 权限的 Direct TLS 配置；
 * - {@link stopChildProcess}：先 `SIGTERM` 后兜底 `SIGKILL` 安全回收测试子进程。
 *
 * @packageDocumentation
 */

import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/**
 * 申请一个本机 `127.0.0.1` 临时可用的空闲 TCP 端口号。
 *
 * @remarks
 * 通过绑定内核分配端口 `0` 后立即关闭临时监听套接字获取可用端口，
 * 用于隔离测试环境绑定 Direct TLS 端口避免端口冲突。
 *
 * @returns 可用的回环 TCP 端口号
 * @throws 当系统无法分配或解析临时端口时拒绝并抛出错误
 */
export function getFreeTcpPort(): Promise<number> {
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

/**
 * 延迟指定的毫秒数后完成 Promise。
 *
 * @param ms - 等待时长（毫秒）
 * @returns 等待结束后兑现的空 Promise
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 检查给定 PID 的操作系统进程是否仍在运行。
 *
 * @remarks
 * 发送空信号 `0` 进行存在性探测：若返回 `EPERM` 仍视为进程存活；
 * 仅当进程不存在（如 `ESRCH`）时返回 `false`。
 *
 * @param pid - 目标进程 PID
 * @returns 进程存活时返回 `true`，否则返回 `false`
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * 在指定超时预算内周期性轮询断言条件，直至返回非空结果或超时抛出异常。
 *
 * @typeParam T - 条件满足时返回的结果类型
 * @param fn - 每次轮询执行的检查函数；返回 `null` 或 `undefined` 表示尚未就绪
 * @param timeoutMs - 最大等待超时时间（毫秒）
 * @param intervalMs - 轮询间隔（毫秒），默认 `80`
 * @returns 首个非 `null` 且非 `undefined` 的返回值
 * @throws 当超过 `timeoutMs` 仍未就绪时抛出包含末次异常信息的错误
 */
export async function waitFor<T>(
  fn: () => Promise<T | null | undefined> | T | null | undefined,
  timeoutMs: number,
  intervalMs = 80,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result !== null && result !== undefined) {
        return result;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Condition timed out after ${timeoutMs}ms${lastErr ? `: ${(lastErr as Error).message}` : ''}`,
  );
}

/**
 * 在隔离守护进程目录中写入启用 Direct TLS 的 `settings.json` 与 `auth.json`。
 *
 * @remarks
 * 严格设置两个配置文件权限为 `0o600`，以满足 `VerdorDaemon` 对密钥文件权限的安全校验。
 *
 * @param daemonDir - 隔离环境下的 `.verdor/daemon` 目录绝对路径
 * @param directPort - Direct TLS 监听的回环 TCP 端口
 * @param bearerToken - 预设的 Bearer 认证令牌
 */
export function seedDirectTlsConfig(
  daemonDir: string,
  directPort: number,
  bearerToken: string,
): void {
  const settingsFile = path.join(daemonDir, 'settings.json');
  const authFile = path.join(daemonDir, 'auth.json');

  fs.writeFileSync(
    settingsFile,
    `${JSON.stringify(
      {
        direct: {
          enabled: true,
          listen_addr: `127.0.0.1:${directPort}`,
        },
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  fs.chmodSync(settingsFile, 0o600);

  fs.writeFileSync(
    authFile,
    `${JSON.stringify(
      {
        direct: {
          bearer_token: bearerToken,
        },
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  fs.chmodSync(authFile, 0o600);
}

/**
 * 优雅停止测试子进程，超时未退出时强制发送 `SIGKILL` 兜底回收。
 *
 * @param proc - 待终止的 Node 子进程实例；为 `null` 或已退出时立即返回
 * @param timeoutMs - 发送 `SIGTERM` 后等待退出的宽限时间（毫秒），默认 `4000`
 */
export async function stopChildProcess(
  proc: ChildProcess | null,
  timeoutMs = 4_000,
): Promise<void> {
  if (!proc || proc.exitCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // 忽略已退出进程抛出的错误
      }
      resolve();
    }, timeoutMs);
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

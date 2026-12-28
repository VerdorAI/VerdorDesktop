/**
 * `[Main]` `--ephemeral` 隔离临时边车（Ephemeral Sidecar）子进程与短 UDS 目录管理器。
 *
 * @remarks
 * 对应设计与规范见 `design/0001`、`design/0034`、`design/0036` 与 `spec/0004`。
 */

import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertSocketPathWithinLimit,
  buildWindowsNamedPipePath,
  fitsUnixSocketBudget,
  isSocketPathWithinLimit,
  isWindowsNamedPipePath,
  MAX_SOCKET_PATH_BYTES,
} from './paths';

// ==============================
// 导出临时边车配置、目录分配与控制器
// ==============================

/**
 * `[Main]` 启动隔离临时边车（`--ephemeral`）的入参配置。
 */
export interface EphemeralSidecarStartOptions {
  /** 本地 `verdor` 可执行文件绝对路径。 */
  binaryPath: string;

  /** 传递给子进程 `--home` 及（在非隔离模式覆写时）`HOME` 环境变量的工作主目录路径。 */
  homeDir: string;

  /** 可选独立 Verdor 运行时根目录；非空时向子进程透传 `--verdor-home` 与 `VERDOR_HOME` 并保留真实 `HOME`。 */
  verdorRootDir?: string;

  /** 是否覆写子进程 `HOME` / `USERPROFILE`（透传 `verdorRootDir` 时默认 `false` 保留真实宿主用户目录）。 */
  overrideHomeEnv?: boolean;

  /**
   * 可选显式 UDS 路径覆盖值（主要用于隔离测试）；未传或为空时自动分配短临时路径。
   * 无论显式传入还是自动分配，路径均不得达到或超过 {@link MAX_SOCKET_PATH_BYTES}（100 字节）。
   */
  socketPathOverride?: string;

  /**
   * 等待临时边车创建监听套接字并完成就绪回调的最大毫秒数。
   *
   * @defaultValue 10000
   */
  readyTimeoutMs?: number;

  /** 可选附加到早退诊断尾部的二进制来源与版本摘要（如 ` [程序: ..., 托管版本: v...]`）。 */
  diagnosticLabel?: string;
}

/**
 * `[Main]` 在 `os.tmpdir()` 或 `/tmp` 下分配一个私有（`0700`）短路径临时套接字目录。
 *
 * @remarks
 * 校验时会额外预留 VerdorDaemon 原子接管后缀（`.tmp.9999999`）的长度空间，保证
 * `<tmpDir>/s.sock.tmp.<pid>` 严格小于 {@link MAX_SOCKET_PATH_BYTES}（100 UTF-8 字节）。
 * 在 macOS 上 `os.tmpdir()`（`/var/folders/...`）往往过长，因此失败时自动回退 `/tmp`。
 *
 * @returns 包含新建私有临时目录 `dir` 与套接字目标路径 `socketPath` 的对象
 * @throws `Error` 当所有候选临时根目录下均无法满足 UDS 字节长度上限时抛出
 */
export function createShortSidecarSocketDir(): { dir: string; socketPath: string } {
  const candidates = [os.tmpdir(), '/tmp'];
  for (const base of candidates) {
    try {
      const dir = fs.mkdtempSync(path.join(base, 'verdor-'));
      // 非 Windows 平台收紧为 0700 私有权限，防止其他本机用户访问边车套接字
      if (process.platform !== 'win32') {
        fs.chmodSync(dir, 0o700);
      }
      const socketPath = path.join(dir, 's.sock');
      if (isSocketPathWithinLimit(socketPath, TAKEOVER_SUFFIX_MARGIN)) {
        return { dir, socketPath };
      }
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 尝试下一个候选根目录
    }
  }
  throw new Error(
    `Unable to allocate a temporary Unix socket path under ${MAX_SOCKET_PATH_BYTES} bytes`,
  );
}

/**
 * `[Main]` 按宿主平台为临时边车分配本机隔离监听端点：
 * - Windows（`win32`）：直接生成受当前用户 SDDL 保护的 Named Pipe 路径（`\\.\pipe\verdor-eph-<pid>-<rand>`），不落盘临时目录；
 * - Unix（`darwin` / `linux`）：调用 {@link createShortSidecarSocketDir} 分配 `0700` 短临时目录与 `s.sock`。
 */
export function allocateSidecarEndpoint(
  platform: NodeJS.Platform = process.platform,
): { dir: string | null; socketPath: string; isNamedPipe: boolean } {
  if (platform === 'win32') {
    const randHex = crypto.randomBytes(6).toString('hex');
    return {
      dir: null,
      socketPath: buildWindowsNamedPipePath(`verdor-eph-${process.pid}-${randHex}`),
      isNamedPipe: true,
    };
  }
  const allocated = createShortSidecarSocketDir();
  return {
    dir: allocated.dir,
    socketPath: allocated.socketPath,
    isNamedPipe: false,
  };
}

/** `[Main]` 受管临时边车子进程意外退出时的诊断摘要载荷。 */
export interface EphemeralSidecarExitInfo {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly pid: number | null;
  readonly stderrTail: string;
}

/**
 * `[Main]` 管理隔离运行的 `verdor daemon --ephemeral --socket <tmp.sock>` 临时边车子进程（`design/0001`、`design/0094`）。
 *
 * @remarks
 * 该模式不触碰 `daemon.lock` 与 `endpoint.json`，不会与已运行的常驻守护进程产生锁竞争。
 * 子进程启动时以 `stdio: ['pipe', 'ignore', 'pipe']` 保持 `stdin` 管道打开：当桌面端调用
 * {@link EphemeralSidecar.stop} 主动关闭 `stdin` 或主进程异常退出时，VerdorDaemon 内部的
 * `watchEphemeralParent()` 会感知 EOF 并自动优雅退出。
 */
export class EphemeralSidecar {
  private proc: ChildProcess | null = null;
  private tmpDir: string | null = null;
  private socketPath: string | null = null;
  private binaryPath: string | null = null;
  private pid: number | null = null;
  private stopping = false;
  private ready = false;
  private onUnexpectedExit: ((info: EphemeralSidecarExitInfo) => void) | null = null;

  /**
   * 注册临时边车在运行期间意外退出的回调通知（BUG 0099），供连接管理器同步状态并提供恢复入口。
   */
  public setOnUnexpectedExit(cb: ((info: EphemeralSidecarExitInfo) => void) | null): void {
    this.onUnexpectedExit = cb;
  }

  /**
   * 获取当前运行中临时边车子进程的 PID。
   *
   * @returns 存活子进程的 PID；未运行或已退出时返回 `null`
   */
  public getPid(): number | null {
    return this.pid;
  }

  /**
   * 获取本次临时边车实际启动所使用的可执行文件绝对路径。
   *
   * @returns 当前运行中边车的二进制路径；未启动或已停止时返回 `null`
   */
  public getBinaryPath(): string | null {
    return this.binaryPath;
  }

  /**
   * 获取当前临时边车绑定的 UDS 套接字路径。
   *
   * @returns 当前套接字绝对路径；未启动或已停止时返回 `null`
   */
  public getSocketPath(): string | null {
    return this.socketPath;
  }

  /**
   * 判断临时边车子进程当前是否处于运行状态。
   *
   * @returns 进程存在、尚未退出且未被标记 `killed` 时返回 `true`
   */
  public isRunning(): boolean {
    return Boolean(this.proc && this.proc.exitCode === null && !this.proc.killed);
  }

  /**
   * 拉起隔离的临时边车进程，等待套接字就绪并执行握手回调。
   *
   * @remarks
   * 启动前会先调用 {@link EphemeralSidecar.stop} 清理任何遗留边车实例；
   * 若路径超出 UDS 100 字节上限、子进程提前退出、超时或 `onSocketReady` 校验失败，
   * 将在抛出错误前自动调用 `stop()` 彻底回收进程与临时目录。
   *
   * @typeParam T - `onSocketReady` 回调成功后的返回值类型
   * @param options - 二进制路径、主目录及可选超时/套接字覆写配置
   * @param onSocketReady - 当套接字文件出现后调用的异步校验与握手回调
   * @returns `onSocketReady` 首次成功返回的结果
   * @throws `Error` 当套接字超长、子进程启动/提前退出或超时未就绪时 reject
   */
  public async start<T>(
    options: EphemeralSidecarStartOptions,
    onSocketReady: (socketPath: string) => Promise<T>,
  ): Promise<T> {
    await this.stop();
    this.stopping = false;
    this.ready = false;

    let socketPath: string;
    let tmpDir: string | null = null;
    let isNamedPipe = false;
    if (options.socketPathOverride?.trim()) {
      const overrideTrimmed = options.socketPathOverride.trim();
      isNamedPipe = isWindowsNamedPipePath(overrideTrimmed);
      socketPath = isNamedPipe ? overrideTrimmed : path.resolve(overrideTrimmed);
    } else {
      const allocated = allocateSidecarEndpoint();
      tmpDir = allocated.dir;
      socketPath = allocated.socketPath;
      isNamedPipe = allocated.isNamedPipe;
    }

    try {
      assertSocketPathWithinLimit(socketPath, isNamedPipe ? '' : TAKEOVER_SUFFIX_MARGIN);
      if (!isNamedPipe && !fitsUnixSocketBudget(socketPath)) {
        throw new Error(`Unix socket path exceeds <${MAX_SOCKET_PATH_BYTES}-byte budget`);
      }
    } catch (err) {
      if (tmpDir) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      throw new Error(
        `临时边车 Socket 路径无效或超长: ${socketPath} (${(err as Error).message})`,
      );
    }

    const verdorRootDir = options.verdorRootDir?.trim();
    const spawnArgs = verdorRootDir
      ? ['daemon', '--ephemeral', '--socket', socketPath, '--verdor-home', verdorRootDir]
      : ['daemon', '--ephemeral', '--socket', socketPath, '--home', options.homeDir];

    const shouldOverrideHome =
      options.overrideHomeEnv !== undefined ? options.overrideHomeEnv : !verdorRootDir;
    const childEnv: NodeJS.ProcessEnv = { ...process.env };
    if (verdorRootDir) {
      childEnv.VERDOR_HOME = verdorRootDir;
    }
    if (shouldOverrideHome) {
      childEnv.HOME = options.homeDir;
      childEnv.USERPROFILE = options.homeDir;
    }

    const child = spawn(options.binaryPath, spawnArgs, {
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
      env: childEnv,
    });

    this.proc = child;
    this.tmpDir = tmpDir;
    this.socketPath = socketPath;
    this.binaryPath = path.resolve(options.binaryPath);
    this.pid = child.pid ?? null;

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 2048) {
        stderrTail = stderrTail.slice(-2048);
      }
    });

    let earlyExitErr: Error | null = null;
    let exitFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const diagnosticLabel = options.diagnosticLabel ?? '';
    const setEarlyExitErr = (code: number | null, signal: NodeJS.Signals | null) => {
      if (exitFallbackTimer) {
        clearTimeout(exitFallbackTimer);
        exitFallbackTimer = null;
      }
      const tail = stderrTail.trim();
      if (tail.includes('flag provided but not defined: -verdor-home')) {
        earlyExitErr = new Error(
          `当前 VerdorDaemon 二进制版本过旧，尚不支持 --verdor-home 隔离参数；请升级或重新编译 VerdorDaemon 后重试 (${tail})${diagnosticLabel}`,
        );
        return;
      }
      earlyExitErr = new Error(
        `临时边车提前退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'}): ${tail}${diagnosticLabel}`,
      );
    };

    let unexpectedExitNotified = false;
    const notifyUnexpectedExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (unexpectedExitNotified || this.stopping || !this.ready) {
        return;
      }
      unexpectedExitNotified = true;
      const exitedPid = child.pid ?? null;
      this.onUnexpectedExit?.({
        code,
        signal,
        pid: exitedPid,
        stderrTail: stderrTail.trim(),
      });
    };

    child.once('error', (err) => {
      earlyExitErr = new Error(`临时边车启动失败: ${err.message}`);
    });
    child.once('exit', (code, signal) => {
      if (this.proc === child) {
        this.proc = null;
        this.pid = null;
      }
      // 等待 stderr 流 'close' 事件自然排空全部错误文本；100ms 内若因继承句柄未 close 则兜底落定报错
      exitFallbackTimer = setTimeout(() => {
        setEarlyExitErr(code, signal);
        notifyUnexpectedExit(code, signal);
      }, 100);
    });
    child.once('close', (code, signal) => {
      if (this.proc === child) {
        this.proc = null;
        this.pid = null;
      }
      setEarlyExitErr(code, signal);
      notifyUnexpectedExit(code, signal);
    });

    const timeoutMs = options.readyTimeoutMs ?? 10_000;
    const deadline = Date.now() + timeoutMs;
    let lastError = '等待临时边车就绪超时';

    try {
      while (Date.now() < deadline) {
        if (earlyExitErr) {
          throw earlyExitErr;
        }
        // Windows Named Pipe 不在普通文件系统可见，跳过 fs.existsSync 直接探测握手；Unix UDS 先等文件落盘。
        if (isNamedPipe || fs.existsSync(socketPath)) {
          try {
            const result = await onSocketReady(socketPath);
            this.ready = true;
            return result;
          } catch (err) {
            lastError = (err as Error).message;
          }
        }
        if (earlyExitErr) {
          throw earlyExitErr;
        }
        await sleep(80);
      }
      throw new Error(`连接临时边车超时: ${lastError} ${stderrTail.trim()}`.trim());
    } catch (err) {
      await this.stop();
      throw err;
    } finally {
      if (exitFallbackTimer) {
        clearTimeout(exitFallbackTimer);
        exitFallbackTimer = null;
      }
    }
  }

  /**
   * 幂等停止临时边车进程并清理临时套接字或目录。
   *
   * @remarks
   * 分平台优雅停机与兜底回收策略：
   * - **Unix（`darwin` / `linux`）**：关闭 `stdin` 触发 `watchEphemeralParent()` 优雅退出 → 2.5 秒发送 `SIGTERM` → 5 秒 `SIGKILL`；
   * - **Windows（`win32`）**：Node.js `child.kill('SIGTERM')` 会直接调用 `TerminateProcess` 强杀，无法被 Go 捕获；
   *   因此给予 `stdin` EOF 优雅关机充足窗口（6.5 秒，覆盖 Daemon 5s `GraceTimeout` 与落盘收敛 `CloseForShutdown`），
   *   超时后再执行强制终止并在 8 秒硬兜底收敛，避免重启/升级强杀导致 SQLite 残留脏 `RUNNING` 回合。
   */
  public async stop(options?: {
    platform?: NodeJS.Platform;
    gracefulStopWaitMs?: number;
    hardKillWaitMs?: number;
  }): Promise<void> {
    this.stopping = true;
    this.ready = false;
    this.onUnexpectedExit = null;
    const proc = this.proc;
    this.proc = null;

    if (proc && proc.exitCode === null && !proc.killed) {
      const platform = options?.platform ?? process.platform;
      const isWin = platform === 'win32';
      const termDelayMs = options?.gracefulStopWaitMs ?? (isWin ? 6_500 : 2_500);
      const killDelayMs = options?.hardKillWaitMs ?? (isWin ? 8_000 : 5_000);

      await new Promise<void>((resolve) => {
        let resolved = false;
        let termTimer: ReturnType<typeof setTimeout> | null = null;
        let winKillTimer: ReturnType<typeof setTimeout> | null = null;
        let killTimer: ReturnType<typeof setTimeout> | null = null;
        const done = () => {
          if (resolved) return;
          resolved = true;
          if (termTimer) clearTimeout(termTimer);
          if (winKillTimer) clearTimeout(winKillTimer);
          if (killTimer) clearTimeout(killTimer);
          resolve();
        };

        proc.once('exit', done);

        // 阶段 1：关闭 stdin 管道 -> 触发 VerdorDaemon 的 watchEphemeralParent() 优雅退出
        try {
          proc.stdin?.end();
          proc.stdin?.destroy();
        } catch {
          // 忽略流已关闭导致的异常
        }

        // 阶段 2：Unix 2.5s 发送可捕获的 SIGTERM；Windows 无可捕获 SIGTERM，等待完整优雅窗口后再终止
        if (!isWin) {
          termTimer = setTimeout(() => {
            if (proc.exitCode === null) {
              try {
                proc.kill('SIGTERM');
              } catch {
                // 忽略
              }
            }
          }, termDelayMs);
        } else {
          winKillTimer = setTimeout(() => {
            if (proc.exitCode === null) {
              try {
                proc.kill('SIGKILL');
              } catch {
                // 忽略
              }
            }
          }, termDelayMs);
        }

        // 阶段 3：最终强制 SIGKILL 与 Promise 收口兜底
        killTimer = setTimeout(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGKILL');
            } catch {
              // 忽略
            }
          }
          done();
        }, Math.max(killDelayMs, termDelayMs));
      });
    }

    this.pid = null;
    this.binaryPath = null;

    const sockPath = this.socketPath;
    this.socketPath = null;
    const tmpDir = this.tmpDir;
    this.tmpDir = null;

    // 仅清理自身创建的私有 tmpDir；严禁盲删外部 socketPathOverride（由 Daemon UnlinkOwnOnClose 按 dev+inode 安全清理）
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // 忽略临时目录清理错误
      }
    }
  }
}

// ==============================
// 私有接管后缀与轮询等待辅助
// ==============================

const TAKEOVER_SUFFIX_MARGIN = '.tmp.9999999';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

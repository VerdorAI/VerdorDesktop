import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertSocketPathWithinLimit,
  isSocketPathWithinLimit,
  MAX_SOCKET_PATH_BYTES,
} from './paths';

const TAKEOVER_SUFFIX_MARGIN = '.tmp.9999999';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Allocates a short private temporary directory (`0700`) whose socket path
 * (including ZephyrDaemon's `<socket>.tmp.<pid>` takeover margin) stays strictly < 100 UTF-8 bytes.
 */
export function createShortSidecarSocketDir(): { dir: string; socketPath: string } {
  const candidates = [os.tmpdir(), '/tmp'];
  for (const base of candidates) {
    try {
      const dir = fs.mkdtempSync(path.join(base, 'zeph-'));
      if (process.platform !== 'win32') {
        fs.chmodSync(dir, 0o700);
      }
      const socketPath = path.join(dir, 's.sock');
      if (isSocketPathWithinLimit(socketPath, TAKEOVER_SUFFIX_MARGIN)) {
        return { dir, socketPath };
      }
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    `Unable to allocate a temporary Unix socket path under ${MAX_SOCKET_PATH_BYTES} bytes`,
  );
}

export interface EphemeralSidecarStartOptions {
  binaryPath: string;
  homeDir: string;
  socketPathOverride?: string;
  readyTimeoutMs?: number;
}

/**
 * Manages an isolated `zephyr daemon --ephemeral --socket <tmp.sock>` sidecar process
 * without touching `daemon.lock` or `endpoint.json`.
 *
 * Keeps stdin open as a pipe so ZephyrDaemon's `watchEphemeralParent()` exits automatically
 * when Desktop closes stdin or terminates.
 */
export class EphemeralSidecar {
  private proc: ChildProcess | null = null;
  private tmpDir: string | null = null;
  private socketPath: string | null = null;
  private pid: number | null = null;

  public getPid(): number | null {
    return this.pid;
  }

  public getSocketPath(): string | null {
    return this.socketPath;
  }

  public isRunning(): boolean {
    return Boolean(this.proc && this.proc.exitCode === null && !this.proc.killed);
  }

  public async start<T>(
    options: EphemeralSidecarStartOptions,
    onSocketReady: (socketPath: string) => Promise<T>,
  ): Promise<T> {
    await this.stop();

    let socketPath: string;
    let tmpDir: string | null = null;
    if (options.socketPathOverride?.trim()) {
      socketPath = path.resolve(options.socketPathOverride.trim());
    } else {
      const allocated = createShortSidecarSocketDir();
      tmpDir = allocated.dir;
      socketPath = allocated.socketPath;
    }

    try {
      assertSocketPathWithinLimit(socketPath);
    } catch (err) {
      if (tmpDir) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      throw new Error(
        `临时边车 Socket 路径超长 (>= ${MAX_SOCKET_PATH_BYTES} 字节): ${socketPath} (${(err as Error).message})`,
      );
    }

    const child = spawn(
      options.binaryPath,
      ['daemon', '--ephemeral', '--socket', socketPath, '--home', options.homeDir],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        env: {
          ...process.env,
          HOME: options.homeDir,
        },
      },
    );

    this.proc = child;
    this.tmpDir = tmpDir;
    this.socketPath = socketPath;
    this.pid = child.pid ?? null;

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 2048) {
        stderrTail = stderrTail.slice(-2048);
      }
    });

    let earlyExitErr: Error | null = null;
    child.once('error', (err) => {
      earlyExitErr = new Error(`临时边车启动失败: ${err.message}`);
    });
    child.once('exit', (code, signal) => {
      if (this.proc === child) {
        this.proc = null;
        this.pid = null;
      }
      earlyExitErr = new Error(
        `临时边车提前退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'}): ${stderrTail.trim()}`,
      );
    });

    const timeoutMs = options.readyTimeoutMs ?? 10_000;
    const deadline = Date.now() + timeoutMs;
    let lastError = '等待临时边车就绪超时';

    try {
      while (Date.now() < deadline) {
        if (earlyExitErr) {
          throw earlyExitErr;
        }
        if (fs.existsSync(socketPath)) {
          try {
            return await onSocketReady(socketPath);
          } catch (err) {
            lastError = (err as Error).message;
          }
        }
        await sleep(80);
      }
      throw new Error(`连接临时边车超时: ${lastError} ${stderrTail.trim()}`.trim());
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  public async stop(): Promise<void> {
    const proc = this.proc;
    this.proc = null;

    if (proc && proc.exitCode === null && !proc.killed) {
      await new Promise<void>((resolve) => {
        let resolved = false;
        const done = () => {
          if (resolved) return;
          resolved = true;
          clearTimeout(termTimer);
          clearTimeout(killTimer);
          resolve();
        };

        proc.once('exit', done);

        // Step 1: Close stdin pipe -> triggers ZephyrDaemon's watchEphemeralParent() graceful shutdown
        try {
          proc.stdin?.end();
          proc.stdin?.destroy();
        } catch {
          // ignore
        }

        // Step 2: Fallback SIGTERM after 2.5s if stdin EOF didn't finish teardown
        const termTimer = setTimeout(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGTERM');
            } catch {
              // ignore
            }
          }
        }, 2_500);

        // Step 3: Last-resort SIGKILL after 5s
        const killTimer = setTimeout(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
          done();
        }, 5_000);
      });
    }

    this.pid = null;

    const sockPath = this.socketPath;
    this.socketPath = null;
    const tmpDir = this.tmpDir;
    this.tmpDir = null;

    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    } else if (sockPath) {
      try {
        if (fs.existsSync(sockPath)) {
          fs.rmSync(sockPath, { force: true });
        }
      } catch {
        // ignore
      }
    }
  }
}

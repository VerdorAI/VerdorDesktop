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
import { createBaseChannelOptions, type DialedTransport } from './types';

function allocateShortTunnelDir(): { tmpDir: string; localSock: string } {
  const candidates = [os.tmpdir(), '/tmp'];
  for (const base of candidates) {
    try {
      const tmpDir = fs.mkdtempSync(path.join(base, 'zssh-'));
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpDir, 0o700);
      }
      const localSock = path.join(tmpDir, 't.sock');
      if (isSocketPathWithinLimit(localSock)) {
        return { tmpDir, localSock };
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    `SSH tunnel local socket path exceeds ${MAX_SOCKET_PATH_BYTES} bytes in all temp candidates`,
  );
}

/**
 * Manages a single `ssh -N -L <local.sock>:<remote.sock>` forwarding subprocess
 * and cleans up both process and temporary socket directory on teardown.
 */
export class ManagedSshTunnel {
  private proc: ChildProcess | null = null;
  private tmpDir: string | null = null;
  private localSock: string | null = null;

  public async start(config: SshTunnelRemoteConfig, timeoutMs = 10_000): Promise<string> {
    await this.stop();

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

      return localSock;
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  public async stop(): Promise<void> {
    const proc = this.proc;
    this.proc = null;

    if (proc && !proc.killed && proc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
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
        // ignore
      }
    }
  }
}

/**
 * Starts a managed SSH UDS forwarding tunnel and returns a gRPC DialedTransport with cleanup hook.
 */
export async function dialSshTunnelTransport(
  config: SshTunnelRemoteConfig,
): Promise<DialedTransport> {
  const tunnel = new ManagedSshTunnel();
  const localSock = await tunnel.start(config);

  return {
    dialTarget: `unix://${localSock}`,
    credentials: grpc.credentials.createInsecure(),
    channelOptions: createBaseChannelOptions(),
    endpointAddress: `${config.sshTarget} -> ${config.remoteSocketPath}`,
    transportLabel: 'SSH UDS Tunnel',
    cleanup: () => tunnel.stop(),
  };
}

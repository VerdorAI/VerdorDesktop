import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConnectionManager } from '../../src/main/connection-manager';
import {
  findZephyrDaemonBinary,
  readEndpointRecord,
} from '../../src/main/daemon/locator';
import { resolveZephyrPaths } from '../../src/main/daemon/paths';
import {
  applySessionFrame,
  createEmptySessionViewState,
} from '@/entities/timeline';
import type {
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
} from '../../src/shared/types';

function getFreeTcpPort(): Promise<number> {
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitFor<T>(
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

describe('ZephyrDesktop v1 real ZephyrDaemon 3-mode integration', () => {
  const daemonBin =
    findZephyrDaemonBinary([
      path.resolve(__dirname, '../../../VerdorDaemon/bin/zephyr'),
      path.resolve(__dirname, '../../../ZephyrDaemon/bin/zephyr'),
    ]) ?? '';

  let isolatedHome = '';
  let workspaceDir = '';
  let directPort = 0;
  const directBearerToken = 'zephyr-test-direct-secret-token-987654321';

  let persistentProc: ChildProcess | null = null;
  let persistentDaemonEpoch = '';
  let persistentDaemonId = '';
  let directCertSha256 = '';

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error(
        'VerdorDaemon/ZephyrDaemon binary not found at ../VerdorDaemon/bin/zephyr, ../ZephyrDaemon/bin/zephyr, or PATH',
      );
    }

    // Use /tmp short path so <home>/.zephyr/daemon/d-<hosthash>.sock.tmp.<pid> stays strictly < 100 bytes
    isolatedHome = fs.mkdtempSync('/tmp/zd-it-');
    fs.chmodSync(isolatedHome, 0o700);

    workspaceDir = path.join(isolatedHome, 'ws');
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, 'README.md'), '# Zephyr Integration Test\n');

    directPort = await getFreeTcpPort();

    // Seed daemon settings.json & auth.json (0600) in isolatedHome to enable Direct TLS TCP
    const paths = resolveZephyrPaths({ homeDir: isolatedHome });
    fs.mkdirSync(paths.daemonDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(paths.zephyrRootDir, 0o700);
    fs.chmodSync(paths.daemonDir, 0o700);

    const settingsFile = path.join(paths.daemonDir, 'settings.json');
    const authFile = path.join(paths.daemonDir, 'auth.json');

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
            bearer_token: directBearerToken,
          },
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    fs.chmodSync(authFile, 0o600);

    // Start real persistent ZephyrDaemon in isolatedHome
    let daemonStderr = '';
    persistentProc = spawn(
      daemonBin,
      ['daemon', '--foreground', '--home', isolatedHome],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...process.env,
          HOME: isolatedHome,
        },
      },
    );
    persistentProc.stderr?.on('data', (chunk: Buffer) => {
      daemonStderr += chunk.toString('utf8');
    });

    // Wait for endpoint.json written at identical <hosthash> path
    const endpoint = await waitFor(() => {
      if (persistentProc?.exitCode !== null) {
        throw new Error(
          `Persistent daemon exited early (code=${persistentProc?.exitCode}): ${daemonStderr}`,
        );
      }
      return readEndpointRecord(paths.endpointFile);
    }, 10_000);

    expect(endpoint.daemon_id).toBeTruthy();
    expect(endpoint.daemon_epoch).toBeTruthy();
    persistentDaemonId = endpoint.daemon_id;
    persistentDaemonEpoch = endpoint.daemon_epoch;
  });

  afterAll(async () => {
    if (persistentProc && persistentProc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            persistentProc?.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 4_000);
        persistentProc?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          persistentProc?.kill('SIGTERM');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    if (isolatedHome && fs.existsSync(isolatedHome)) {
      fs.rmSync(isolatedHome, { recursive: true, force: true });
    }
  });

  it('Mode 1 (persistent): discovers endpoint.json via matching hosthash, handshakes, lists harnesses, watches session, and echoes PTY input', async () => {
    const manager = new ConnectionManager({
      homeDir: isolatedHome,
      daemonBinaryPath: daemonBin,
    });

    try {
      const probe = await manager.probeLocalDaemon();
      expect(probe.endpointFound).toBe(true);
      expect(probe.alive).toBe(true);
      expect(probe.handshake?.ephemeral).toBe(false);

      const state = await manager.connect({ mode: 'persistent', autoStart: false });
      expect(state.status).toBe('connected');
      expect(state.mode).toBe('persistent');
      expect(state.handshake?.ephemeral).toBe(false);
      expect(state.handshake?.daemonId).toBe(persistentDaemonId);
      expect(state.handshake?.daemonEpoch).toBe(persistentDaemonEpoch);

      // ListHarnesses
      const bridge = manager.getBridge();
      const harnesses = await bridge.listHarnesses(false);
      expect(harnesses.length).toBeGreaterThan(0);
      const harnessIds = harnesses.map((h) => h.id);
      expect(harnessIds).toEqual(expect.arrayContaining(['acp', 'antigravity', 'pi']));

      // Retrieve Direct TLS certificate SHA-256 fingerprint for Mode 3 test
      const identity = await bridge.getIdentity();
      expect(identity.directCertSha256).toMatch(/^[0-9a-f]{64}$/);
      directCertSha256 = identity.directCertSha256;

      // CreateSession + WatchSession
      const created = await bridge.createSession({
        workspaceRoot: workspaceDir,
        harnessKind: 'HARNESS_KIND_PI',
        title: 'Desktop Persistent Smoke Session',
        worktreeMode: 'WORKTREE_MODE_NONE',
      });
      expect(created.sessionId).toBeTruthy();

      const frames: SessionServerFrame__Output[] = [];
      bridge.on('sessionFrame', (f: SessionServerFrame__Output) => {
        if (f.sessionId === created.sessionId) {
          frames.push(f);
        }
      });
      bridge.watchSession(created.sessionId, 0);

      await waitFor(
        () => frames.find((f) => f.event === 'watchAttached') ?? null,
        5_000,
      );

      // CreateUserTerminal + WatchBackground + WritePtyInput echo verification
      const term = await bridge.createUserTerminal({
        workspaceRoot: workspaceDir,
        cols: 80,
        rows: 24,
        title: 'Integration Shell',
      });
      expect(term.taskId).toBeTruthy();

      let ptyText = '';
      bridge.on('backgroundFrame', (frame: SerializedBackgroundFrame) => {
        if (frame.taskId === term.taskId && frame.event === 'ptyOutput' && frame.ptyOutput?.data) {
          ptyText += Buffer.from(frame.ptyOutput.data).toString('utf8');
        }
      });
      bridge.watchBackground(term.taskId, 0);

      // Claim viewport explicitly and echo marker
      const claimRes = await bridge.claimViewport(term.taskId, 96, 28);
      expect(claimRes.ok).toBe(true);

      const marker = `ZEPHYR_DESKTOP_PTY_${Date.now()}`;
      await bridge.writePtyInput(term.taskId, `echo ${marker}\n`);

      await waitFor(() => (ptyText.includes(marker) ? true : null), 8_000);
      expect(ptyText).toContain(marker);

      await bridge.killBackgroundTask(term.taskId, true);
      await bridge.deleteSession({ sessionId: created.sessionId });
    } finally {
      await manager.disconnect();
    }
  });

  it('Mode 2 (ephemeral): runs isolated --ephemeral sidecar alongside persistent daemon without lock contention and reclaims cleanly on disconnect', async () => {
    const ephemeralManager = new ConnectionManager({
      homeDir: isolatedHome,
      daemonBinaryPath: daemonBin,
    });

    const state = await ephemeralManager.connect({ mode: 'ephemeral' });
    expect(state.status).toBe('connected');
    expect(state.mode).toBe('ephemeral');
    expect(state.handshake?.ephemeral).toBe(true);
    expect(state.handshake?.daemonEpoch).not.toBe(persistentDaemonEpoch);

    const sidecarPid = ephemeralManager.getEphemeralSidecarPid();
    expect(sidecarPid).toBeTypeOf('number');
    expect(isProcessAlive(sidecarPid!)).toBe(true);

    // Persistent endpoint.json must remain untouched (no lock stealing / no overwrite)
    const epAfterSidecar = readEndpointRecord(ephemeralManager.getPaths().endpointFile);
    expect(epAfterSidecar?.daemon_epoch).toBe(persistentDaemonEpoch);

    // Disconnect ephemeral sidecar -> must gracefully exit and reclaim sidecar process
    await ephemeralManager.disconnect();
    await waitFor(() => (!isProcessAlive(sidecarPid!) ? true : null), 5_000);
    expect(isProcessAlive(sidecarPid!)).toBe(false);

    // Persistent daemon must still be completely healthy
    const verifyPersistent = new ConnectionManager({
      homeDir: isolatedHome,
      daemonBinaryPath: daemonBin,
    });
    try {
      const probe = await verifyPersistent.probeLocalDaemon();
      expect(probe.alive).toBe(true);
      expect(probe.handshake?.daemonEpoch).toBe(persistentDaemonEpoch);
    } finally {
      await verifyPersistent.disconnect();
    }
  });

  it('Mode 3 (remote direct_tcp): strictly rejects wrong certSha256 & wrong token, succeeds with pinned certSha256 + valid Bearer token', async () => {
    expect(directCertSha256).toMatch(/^[0-9a-f]{64}$/);

    const remoteManager = new ConnectionManager({
      homeDir: isolatedHome,
      daemonBinaryPath: daemonBin,
    });

    try {
      // 1. Wrong certSha256 MUST be rejected before handshake completes
      const badPinState = await remoteManager.connect({
        mode: 'remote',
        remote: {
          transport: 'direct_tcp',
          address: `127.0.0.1:${directPort}`,
          certSha256: '0'.repeat(64),
          bearerToken: directBearerToken,
        },
      });
      expect(badPinState.status).toBe('error');
      expect(badPinState.error).toMatch(/fingerprint mismatch/i);

      // 2. Correct certSha256 + wrong Bearer token MUST be rejected as UNAUTHENTICATED
      const badTokenState = await remoteManager.connect({
        mode: 'remote',
        remote: {
          transport: 'direct_tcp',
          address: `127.0.0.1:${directPort}`,
          certSha256: directCertSha256,
          bearerToken: 'wrong-bearer-token',
        },
      });
      expect(badTokenState.status).toBe('error');
      expect(badTokenState.error).toMatch(/UNAUTHENTICATED|invalid bearer token/i);

      // 3. Correct certSha256 + valid Bearer token MUST succeed Handshake + streaming RPCs
      const okState = await remoteManager.connect({
        mode: 'remote',
        remote: {
          transport: 'direct_tcp',
          address: `127.0.0.1:${directPort}`,
          certSha256: directCertSha256,
          bearerToken: directBearerToken,
        },
      });
      expect(okState.status).toBe('connected');
      expect(okState.mode).toBe('remote');
      expect(okState.handshake?.daemonId).toBe(persistentDaemonId);
      expect(okState.handshake?.daemonEpoch).toBe(persistentDaemonEpoch);

      const bridge = remoteManager.getBridge();
      const session = await bridge.createSession({
        workspaceRoot: workspaceDir,
        harnessKind: 'HARNESS_KIND_PI',
        title: 'Remote Direct TLS Session',
      });

      const frames: SessionServerFrame__Output[] = [];
      bridge.on('sessionFrame', (f: SessionServerFrame__Output) => {
        if (f.sessionId === session.sessionId) {
          frames.push(f);
        }
      });
      bridge.watchSession(session.sessionId, 0);

      await waitFor(
        () => frames.find((f) => f.event === 'watchAttached') ?? null,
        5_000,
      );

      await bridge.deleteSession({ sessionId: session.sessionId });
    } finally {
      await remoteManager.disconnect();
    }
  });

  it('~/.zephyr/desktop/ hygiene: stores only UI preferences & non-secret profiles, zero model configs or secrets', () => {
    const manager = new ConnectionManager({
      homeDir: isolatedHome,
      daemonBinaryPath: daemonBin,
    });
    const store = manager.getStore();
    store.updatePreferences({
      lastMode: 'remote',
      lastWorkspaceRoot: workspaceDir,
    });
    store.saveProfile({
      id: 'studio-node',
      name: 'Studio Remote',
      transport: 'direct_tcp',
      address: `127.0.0.1:${directPort}`,
      certSha256: directCertSha256,
    });

    const desktopDir = manager.getPaths().desktopDir;
    const entries = fs.readdirSync(desktopDir);
    expect(entries).not.toContain('models.json');
    expect(entries).not.toContain('auth.json');
    expect(entries).not.toContain('database.sqlite3');

    for (const entry of entries) {
      const content = fs.readFileSync(path.join(desktopDir, entry), 'utf8');
      expect(content).not.toContain(directBearerToken);
      expect(content).not.toContain('models_provider');
      expect(content).not.toContain('api_key');
      expect(content).not.toContain('refresh_token');
    }
  });

  it('Timeline reducer: ApprovalRequested shows pending card and ApprovalResolved from another client immediately dismisses it', () => {
    let view = createEmptySessionViewState();
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '1',
      timestampUnixMs: String(Date.now()),
      turnId: 'turn-1',
      event: 'approvalRequested',
      approvalRequested: {
        approval: {
          approvalId: 'appr-1',
          sessionId: 'sess-1',
          turnId: 'turn-1',
          toolCallId: 'tc-1',
          toolName: 'bash',
          inputJson: '{"cmd":"rm -rf tmp"}',
          reason: 'shell execution',
          supportsRewrite: false,
          createdUnixMs: String(Date.now()),
        },
      },
    });
    expect(view.pendingApprovals).toHaveLength(1);

    // Resolved by a CLI client -> must immediately remove pending card & record banner
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '2',
      timestampUnixMs: String(Date.now()),
      turnId: 'turn-1',
      event: 'approvalResolved',
      approvalResolved: {
        approvalId: 'appr-1',
        toolCallId: 'tc-1',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        updatedInputJson: '',
        reason: '',
        resolvedByClientId: 'cli-remote-999',
      },
    });
    expect(view.pendingApprovals).toHaveLength(0);
    const resolvedItem = view.items.find((i) => i.kind === 'approval_resolved');
    expect(resolvedItem).toBeDefined();
    if (resolvedItem?.kind === 'approval_resolved') {
      expect(resolvedItem.resolvedByClientId).toBe('cli-remote-999');
    }
  });
});

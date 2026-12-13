import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopMainLogger } from '../../../src/main/app/logger';
import { dialPersistentDaemon } from '../../../src/main/connection-dialers';
import { ConnectionManager } from '../../../src/main/connection-manager';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { EphemeralSidecar } from '../../../src/main/daemon/sidecar';
import type { ConnectionState, HandshakeResponse__Output } from '../../../src/shared/types';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('DesktopMainLogger', () => {
  it('writes redacted log lines with 0700/0600 permissions and rotates above maxFileBytes', () => {
    const root = createTempDir('verdor-desktop-log-');
    const logFile = path.join(root, 'logs', 'desktop.log');
    const logger = new DesktopMainLogger({ logFilePath: logFile, maxFileBytes: 220 });

    logger.info('connection', 'Connect Bearer secret-abc-123 and vhub_live_987654', {
      token: 'raw-secret-value',
    });

    const content = fs.readFileSync(logFile, 'utf8');
    expect(content).toContain('[INFO] [connection]');
    expect(content).not.toContain('secret-abc-123');
    expect(content).not.toContain('vhub_live_987654');
    expect(content).not.toContain('raw-secret-value');
    expect(content).toContain('[REDACTED]');

    if (process.platform !== 'win32') {
      const dirMode = fs.lstatSync(path.dirname(logFile)).mode & 0o777;
      const fileMode = fs.lstatSync(logFile).mode & 0o777;
      expect(dirMode).toBe(0o700);
      expect(fileMode).toBe(0o600);
    }

    // 再写入数行触发轮转，确保生成 .1 归档且主文件被重置滚动
    for (let i = 0; i < 6; i += 1) {
      logger.warn('connection', `rotation-line-${i}-padding-payload-to-exceed-threshold`);
    }
    expect(fs.existsSync(`${logFile}.1`)).toBe(true);
    expect(fs.existsSync(logFile)).toBe(true);
  });

  it('refuses symlink log file targets without throwing or modifying target', () => {
    const root = createTempDir('verdor-desktop-log-sym-');
    const logsDir = path.join(root, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const victimFile = path.join(root, 'victim.txt');
    fs.writeFileSync(victimFile, 'untouched', 'utf8');
    const symlinkLog = path.join(logsDir, 'desktop.log');
    fs.symlinkSync(victimFile, symlinkLog);

    const logger = new DesktopMainLogger({ logFilePath: symlinkLog });
    expect(() => logger.error('process', 'should not follow symlink')).not.toThrow();
    expect(fs.readFileSync(victimFile, 'utf8')).toBe('untouched');
  });
});

describe('dialPersistentDaemon alive-PID fast fail', () => {
  it('fails fast without spawning a duplicate daemon when existing endpoint PID is still alive', async () => {
    const homeDir = createTempDir('verdor-dialer-alive-');
    const paths = resolveVerdorPaths({ homeDir, machineId: 'test-machine-alive' });
    fs.mkdirSync(paths.hostDir, { recursive: true });
    fs.writeFileSync(
      paths.endpointFile,
      JSON.stringify({
        schema_version: 1,
        daemon_id: 'daemon-deadlocked',
        daemon_epoch: 'epoch-1',
        pid: 42424,
        transport: 'unix',
        address: paths.defaultSocketPath,
        started_unix_ms: Date.now(),
      }),
      'utf8',
    );

    const resolveDaemonBinary = vi.fn(() => '/fake/verdor');
    const dialTarget = vi.fn(async () => {
      throw new Error('[gRPC DEADLINE_EXCEEDED] Deadline exceeded');
    });

    const start = Date.now();
    await expect(
      dialPersistentDaemon(
        {
          rpc: {} as never,
          dialTarget,
          paths,
          sidecar: new EphemeralSidecar(),
          resolveDaemonBinary,
          isProcessAlive: (pid) => pid === 42424,
        },
        { mode: 'persistent', autoStart: true },
      ),
    ).rejects.toThrow(/PID 42424.*无响应/);

    expect(Date.now() - start).toBeLessThan(1500);
    expect(resolveDaemonBinary).not.toHaveBeenCalled();
  });

  it('captures real stderr from early-exiting persistent daemon instead of reporting a misleading timeout', async () => {
    if (process.platform === 'win32') {
      return;
    }
    const homeDir = createTempDir('verdor-dialer-early-exit-');
    const paths = resolveVerdorPaths({ homeDir, machineId: 'test-machine-early-exit' });
    const fakeBin = path.join(homeDir, 'fake-verdor.sh');
    fs.writeFileSync(
      fakeBin,
      '#!/bin/sh\necho "verdor: configuration is invalid: simulated boot failure" >&2\nexit 1\n',
      { mode: 0o700 },
    );

    let caughtMessage = '';
    try {
      await dialPersistentDaemon(
        {
          rpc: {} as never,
          paths,
          sidecar: new EphemeralSidecar(),
          resolveDaemonBinary: () => fakeBin,
        },
        { mode: 'persistent', autoStart: true },
      );
    } catch (err) {
      caughtMessage = (err as Error).message;
    }

    expect(caughtMessage).toContain('自动拉起常驻 Daemon 进程提前退出 (code=1');
    expect(caughtMessage).toContain('simulated boot failure');
    expect(caughtMessage).not.toContain('等待常驻 Daemon 发布 endpoint.json 超时');
  });
});

describe('ConnectionManager Make-Before-Break preservation', () => {
  it('preserves an existing healthy remote connection when switching to an unreachable local daemon fails', async () => {
    const homeDir = createTempDir('verdor-cm-preserve-');
    const manager = new ConnectionManager({
      homeDir,
      machineId: 'test-cm-preserve',
    });

    const remoteHandshake = {
      daemonId: 'remote-node-healthy',
      daemonEpoch: 'epoch-remote-1',
      daemonVersion: '0.2.1-rc.6',
      hostname: 'remote-box',
      ephemeral: false,
      protocolVersion: 1,
      serverUnixMs: String(Date.now()),
      activeTurnCount: 0,
      capabilities: [],
      supportedFeatures: [],
    } as unknown as HandshakeResponse__Output;

    const rpc = manager.getBridge();
    const disconnectSpy = vi.spyOn(rpc, 'disconnect');
    const startWatchSpy = vi.spyOn(rpc, 'startWatchNotices').mockImplementation(() => {});
    const stageConnectSpy = vi.spyOn(rpc, 'stageConnect');

    let isConnectedFlag = false;
    let currentEndpointVal = '';
    Object.defineProperty(rpc, 'isConnected', {
      get: () => isConnectedFlag,
      configurable: true,
    });
    Object.defineProperty(rpc, 'currentEndpoint', {
      get: () => currentEndpointVal,
      configurable: true,
    });

    const remoteCommit = vi.fn(async () => {
      isConnectedFlag = true;
      currentEndpointVal = 'hub://remote-node-healthy';
    });
    const remoteDiscard = vi.fn(async () => {});

    stageConnectSpy.mockResolvedValueOnce({
      stagingNodeId: '__staging_1',
      endpointAddress: 'hub://remote-node-healthy',
      transportLabel: '中继加密连接',
      handshake: remoteHandshake,
      listHarnesses: async () => [],
      commit: remoteCommit,
      discard: remoteDiscard,
    });

    // 1. 先成功建立健康远端连接
    const connectedState = await manager.connect({
      mode: 'remote',
      profileName: 'remote-box',
      remote: {
        transport: 'hub_zk_relay',
        hubUrl: 'https://hub.example.test',
        nodeId: 'remote-node-healthy',
        relayToken: 'ticket-1',
        daemonStaticPubKey: 'AAAA',
      },
    });
    expect(connectedState.status).toBe('connected');
    expect(connectedState.handshake?.daemonId).toBe('remote-node-healthy');
    expect(remoteCommit).toHaveBeenCalledTimes(1);
    expect(startWatchSpy).toHaveBeenCalledTimes(1);

    // 2. 尝试切换至不可达本机常驻 Daemon（endpoint.json 不存在且不开启 autoStart）
    const emittedStates: ConnectionState[] = [];
    manager.on('stateChanged', (s: ConnectionState) => emittedStates.push(s));
    disconnectSpy.mockClear();

    const switchResult = await manager.connect({
      mode: 'persistent',
      autoStart: false,
    });

    // 切换失败返回原连接快照并附带 error；绝不拆毁旧通道，也不广播 error/connecting 状态
    expect(switchResult.status).toBe('connected');
    expect(switchResult.mode).toBe('remote');
    expect(switchResult.handshake?.daemonId).toBe('remote-node-healthy');
    expect(switchResult.error).toBeTruthy();
    expect(disconnectSpy).not.toHaveBeenCalled();
    expect(emittedStates).toHaveLength(0);
    expect(manager.getState().status).toBe('connected');
    expect(manager.getState().error).toBeNull();
    expect(rpc.isConnected).toBe(true);

    await manager.shutdown();
  });

  it('transitions to error status on cold-start connection failure when no prior connection exists', async () => {
    const homeDir = createTempDir('verdor-cm-cold-fail-');
    const manager = new ConnectionManager({
      homeDir,
      machineId: 'test-cm-cold-fail',
    });

    const result = await manager.connect({
      mode: 'persistent',
      autoStart: false,
    });

    expect(result.status).toBe('error');
    expect(result.error).toBeTruthy();
    expect(manager.getState().status).toBe('error');

    await manager.shutdown();
  });
});

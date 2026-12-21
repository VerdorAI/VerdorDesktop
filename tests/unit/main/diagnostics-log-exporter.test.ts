import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopLogExporter, type DesktopLogExporterDeps } from '../../../src/main/diagnostics/log-exporter';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import type { ConnectionState } from '../../../src/shared/types';

function readZipMap(filePath: string): Record<string, string> {
  const zip = new Uint8Array(fs.readFileSync(filePath));
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const map: Record<string, string> = {};
  let offset = 0;
  while (offset + 4 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    const payload = zip.subarray(dataStart, dataStart + compSize);
    const raw = method === 8 ? new Uint8Array(zlib.inflateRawSync(payload)) : payload;
    map[name] = decoder.decode(raw);
    offset = dataStart + compSize;
  }
  return map;
}

const tempRoots: string[] = [];

function makeTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-log-exp-'));
  tempRoots.push(dir);
  return dir;
}

function makeConnectionState(overrides: Partial<ConnectionState> = {}): ConnectionState {
  return {
    status: 'connected',
    mode: 'persistent',
    isLocalTransport: true,
    transportLabel: '本机',
    endpointAddress: '/tmp/verdor.sock',
    clientId: 'client-test',
    handshake: {
      daemonId: 'dmn_1',
      daemonVersion: '0.2.3',
      daemonEpoch: 'epoch_1',
      protocolVersion: 1,
      hostname: 'macbook-pro',
      capabilities: [],
      goos: 'darwin',
      goarch: 'arm64',
      installKind: 'DAEMON_INSTALL_KIND_MANAGED_LOCAL',
      canSelfUpdate: true,
      allowRemoteUpdate: false,
      updateChannel: 'stable',
      binaryPath: '',
      managedByDesktop: true,
    } as unknown as ConnectionState['handshake'],
    harnesses: [],
    error: null,
    connectedAtUnixMs: Date.now() - 10_000,
    ...overrides,
  };
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('DesktopLogExporter', () => {
  it('exports full redacted archive from desktop logs, renderer logs and daemon RPC', async () => {
    const root = makeTempWorkspace();
    const homeDir = path.join(root, 'home-user');
    const verdorRoot = path.join(homeDir, '.verdor');
    const paths = resolveVerdorPaths({ homeDir, verdorRootDir: verdorRoot, machineId: 'm1' });
    fs.mkdirSync(paths.desktopLogsDir, { recursive: true });
    fs.writeFileSync(
      paths.desktopLogFile,
      `[${new Date().toISOString()}] [INFO] [app] boot path=${homeDir}/.verdor Bearer sk-ant-MAIN_SECRET\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(paths.desktopLogsDir, 'daemon-boot-123-abc.log'),
      'boot stderr with vhubn_bootsecret999\n',
      'utf8',
    );

    const outZip = path.join(root, 'exported.zip');
    const revealMock = vi.fn();
    const exporter = new DesktopLogExporter({
      getPaths: () => paths,
      getConnectionState: () => makeConnectionState(),
      isIsolatedRuntime: () => false,
      getForbiddenLiveVerdorRoots: () => [],
      getRecentSidecarExits: () => [
        {
          timestampUnixMs: Date.now(),
          pid: 42,
          code: 1,
          signal: null,
          stderrTail: 'sidecar crash access_token=sid_secret',
        },
      ],
      exportDaemonLogsRpc: async () => ({
        generatedAtUnixMs: String(Date.now()),
        daemonId: 'dmn_1',
        daemonVersion: '0.2.3',
        daemonEpoch: 'epoch_1',
        goos: 'darwin',
        goarch: 'arm64',
        files: [
          {
            name: 'daemon.log',
            content: 'time=2026-12-21T12:00:00Z level=INFO msg="ok" secret=RAW_SHOULD_REDACT\n',
            originalBytes: '64',
            truncated: false,
            redactionCount: 1,
            modifiedUnixMs: String(Date.now()),
          },
          {
            name: 'plugins.log',
            content: '[2026-12-21T12:00:00Z] [INFO] [plugin:demo] hello\n',
            originalBytes: '50',
            truncated: false,
            redactionCount: 0,
            modifiedUnixMs: String(Date.now()),
          },
        ],
        diagnostics: {
          daemonDir: '~/.verdor/daemon',
          socketPath: '~/.verdor/daemon/d.sock',
          databasePath: '~/.verdor/daemon/verdor.db',
          databaseOk: true,
          instructionSource: 'INSTRUCTION_SOURCE_NONE',
          instructionPath: '',
          instructionError: '',
          checks: [],
        },
        warnings: [],
        totalRedactionCount: 2,
      }),
      getDaemonDiagnosticsRpc: vi.fn(),
      getDaemonIdentityRpc: async () => ({
        daemonId: 'dmn_1',
        hostHash: paths.hostHash,
        hostname: 'macbook-pro',
        staticPublicKeyHex: 'pubhex',
        staticPublicKeyFingerprint: 'fp',
        directCertSha256: '',
      }),
      getDesktopVersion: () => '0.2.2',
      showSaveDialog: async () => outZip,
      showItemInFolder: revealMock,
    });

    const result = await exporter.exportLogs({
      timeRange: '24h',
      includeAppLogs: true,
      includeServiceLogs: true,
      includeDiagnostics: true,
      includePluginLogs: true,
      maskHomeDir: true,
      rendererLogs: [
        {
          timestampUnixMs: Date.now(),
          level: 'error',
          scope: 'console.error',
          message: `ui err email=dev@example.com path=${homeDir}/repo`,
        },
      ],
    });

    expect(result.status).toBe('exported');
    expect(result.partial).toBe(false);
    expect(result.fileName).toBe('exported.zip');
    expect(result.totalRedactionCount).toBeGreaterThan(0);

    const archive = readZipMap(outZip);
    expect(Object.keys(archive)).toEqual(
      expect.arrayContaining([
        'manifest.json',
        'diagnostics.json',
        'desktop/main.log',
        'desktop/daemon-boot.log',
        'desktop/renderer.log',
        'daemon/daemon.log',
        'daemon/plugins.log',
      ]),
    );
    const allContent = Object.values(archive).join('\n');
    for (const secret of [
      'MAIN_SECRET',
      'vhubn_bootsecret999',
      'sid_secret',
      'RAW_SHOULD_REDACT',
      'dev@example.com',
      homeDir,
    ]) {
      expect(allContent).not.toContain(secret);
    }

    await exporter.revealLastExport();
    expect(revealMock).toHaveBeenCalledWith(outZip);
  });

  it('returns cancelled immediately without calling RPC or writing files when user cancels dialog', async () => {
    const root = makeTempWorkspace();
    const paths = resolveVerdorPaths({ homeDir: root, verdorRootDir: path.join(root, '.verdor') });
    const rpcSpy = vi.fn();
    const exporter = new DesktopLogExporter({
      getPaths: () => paths,
      getConnectionState: () => makeConnectionState(),
      isIsolatedRuntime: () => false,
      getForbiddenLiveVerdorRoots: () => [],
      getRecentSidecarExits: () => [],
      exportDaemonLogsRpc: rpcSpy,
      getDaemonDiagnosticsRpc: vi.fn(),
      getDaemonIdentityRpc: vi.fn(),
      getDesktopVersion: () => '0.2.2',
      showSaveDialog: async () => null,
    });

    const res = await exporter.exportLogs({
      timeRange: '24h',
      includeAppLogs: true,
      includeServiceLogs: true,
      includeDiagnostics: true,
      includePluginLogs: true,
      maskHomeDir: true,
    });
    expect(res).toEqual({ status: 'cancelled' });
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('falls back to local daemon disk logs on UNIMPLEMENTED and blocks live ~/.verdor in isolated mode', async () => {
    const root = makeTempWorkspace();
    const verdorRoot = path.join(root, '.verdor');
    const paths = resolveVerdorPaths({ homeDir: root, verdorRootDir: verdorRoot, machineId: 'm2' });
    const daemonLogsDir = path.join(paths.hostDir, 'logs');
    fs.mkdirSync(daemonLogsDir, { recursive: true });
    fs.writeFileSync(
      path.join(daemonLogsDir, 'daemon.log'),
      `time=${new Date().toISOString()} level=INFO msg="fallback-disk-ok"\n`,
      'utf8',
    );

    // 1. 本机连接 + 旧版 UNIMPLEMENTED 自动回退直读本机日志。
    const out1 = path.join(root, 'fallback.zip');
    const baseDeps: DesktopLogExporterDeps = {
      getPaths: () => paths,
      getConnectionState: () => makeConnectionState({ isLocalTransport: true }),
      isIsolatedRuntime: () => false,
      getForbiddenLiveVerdorRoots: () => [],
      getRecentSidecarExits: () => [],
      exportDaemonLogsRpc: async () => {
        throw new Error('[gRPC UNIMPLEMENTED] method not found');
      },
      getDaemonDiagnosticsRpc: async () => ({
        daemonDir: '~/.verdor/daemon',
        socketPath: '',
        databasePath: '',
        databaseOk: true,
        instructionSource: 'INSTRUCTION_SOURCE_NONE',
        instructionPath: '',
        instructionError: '',
        checks: [],
      }),
      getDaemonIdentityRpc: async () => ({
        daemonId: 'dmn_old',
        hostHash: paths.hostHash,
        hostname: 'mac',
        staticPublicKeyHex: '',
        staticPublicKeyFingerprint: '',
        directCertSha256: '',
      }),
      getDesktopVersion: () => '0.2.2',
      showSaveDialog: async () => out1,
    };
    const res1 = await new DesktopLogExporter(baseDeps).exportLogs({
      timeRange: '24h',
      includeAppLogs: false,
      includeServiceLogs: true,
      includeDiagnostics: true,
      includePluginLogs: false,
      maskHomeDir: true,
    });
    expect(res1.status).toBe('exported');
    expect(res1.partial).toBe(false);
    const map1 = readZipMap(out1);
    expect(map1['daemon/daemon.log']).toContain('fallback-disk-ok');

    // 2. 非打包隔离态严禁读取命中 forbiddenLiveVerdorRoots 的线上目录（design/0058）。
    const out2 = path.join(root, 'isolated.zip');
    const res2 = await new DesktopLogExporter({
      ...baseDeps,
      getConnectionState: () => makeConnectionState({ status: 'disconnected', isLocalTransport: false }),
      isIsolatedRuntime: () => true,
      getForbiddenLiveVerdorRoots: () => [verdorRoot],
      showSaveDialog: async () => out2,
    }).exportLogs({
      timeRange: '24h',
      includeAppLogs: false,
      includeServiceLogs: true,
      includeDiagnostics: true,
      includePluginLogs: false,
      maskHomeDir: true,
    });
    expect(res2.partial).toBe(true);
    expect(res2.warnings).toContain('isolated_runtime_blocked_live_daemon_logs');
    const map2 = readZipMap(out2);
    expect(map2['daemon/daemon.log']).toBeUndefined();
  });

  it('produces partial archive when remote daemon is unreachable and rejects symlink output target', async () => {
    const root = makeTempWorkspace();
    const paths = resolveVerdorPaths({ homeDir: root, verdorRootDir: path.join(root, '.verdor') });
    const outRemote = path.join(root, 'remote-partial.zip');
    const exporter = new DesktopLogExporter({
      getPaths: () => paths,
      getConnectionState: () =>
        makeConnectionState({ mode: 'remote', isLocalTransport: false, transportLabel: 'Mac Studio' }),
      isIsolatedRuntime: () => false,
      getForbiddenLiveVerdorRoots: () => [],
      getRecentSidecarExits: () => [],
      exportDaemonLogsRpc: async () => {
        throw new Error('[gRPC UNAVAILABLE] remote unreachable');
      },
      getDaemonDiagnosticsRpc: async () => {
        throw new Error('[gRPC UNAVAILABLE] remote unreachable');
      },
      getDaemonIdentityRpc: async () => {
        throw new Error('[gRPC UNAVAILABLE] remote unreachable');
      },
      getDesktopVersion: () => '0.2.2',
      showSaveDialog: async () => outRemote,
    });

    const partialRes = await exporter.exportLogs({
      timeRange: '24h',
      includeAppLogs: true,
      includeServiceLogs: true,
      includeDiagnostics: true,
      includePluginLogs: true,
      maskHomeDir: true,
    });
    expect(partialRes.status).toBe('exported');
    expect(partialRes.partial).toBe(true);
    expect(partialRes.warnings).toContain('remote_daemon_logs_unavailable');

    // 符号链接目标文件必须拒绝覆盖。
    const realFile = path.join(root, 'keep.txt');
    const symlinkTarget = path.join(root, 'evil-link.zip');
    fs.writeFileSync(realFile, 'KEEP_ME', 'utf8');
    fs.symlinkSync(realFile, symlinkTarget);
    const symExporter = new DesktopLogExporter({
      getPaths: () => paths,
      getConnectionState: () => makeConnectionState({ status: 'disconnected' }),
      isIsolatedRuntime: () => false,
      getForbiddenLiveVerdorRoots: () => [],
      getRecentSidecarExits: () => [],
      exportDaemonLogsRpc: vi.fn(),
      getDaemonDiagnosticsRpc: vi.fn(),
      getDaemonIdentityRpc: vi.fn(),
      getDesktopVersion: () => '0.2.2',
      showSaveDialog: async () => symlinkTarget,
    });
    await expect(
      symExporter.exportLogs({
        timeRange: '24h',
        includeAppLogs: false,
        includeServiceLogs: false,
        includeDiagnostics: true,
        includePluginLogs: false,
        maskHomeDir: true,
      }),
    ).rejects.toThrow(/DIAGNOSTICS_TARGET_SYMLINK/);
    expect(fs.readFileSync(realFile, 'utf8')).toBe('KEEP_ME');
  });
});

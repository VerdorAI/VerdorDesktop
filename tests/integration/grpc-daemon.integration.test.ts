import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { VERDOR_ISOLATION_ENV_KEYS } from '../../src/main/app/runtime-isolation';
import { ConnectionManager } from '../../src/main/connection-manager';
import {
  findVerdorDaemonBinary,
  readEndpointRecord,
} from '../../src/main/daemon/locator';
import { resolveVerdorPaths } from '../../src/main/daemon/paths';
import {
  applySessionFrame,
  createEmptySessionViewState,
} from '@/entities/timeline';
import type {
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
} from '../../src/shared/types';
import {
  getFreeTcpPort,
  isProcessAlive,
  seedDirectTlsConfig,
  stopChildProcess,
  waitFor,
} from './helpers/daemon-test-utils';

describe('VerdorDesktop v1 real VerdorDaemon 3-mode integration', () => {
  const daemonBin =
    findVerdorDaemonBinary([
      path.resolve(__dirname, '../../../VerdorDaemon/bin/verdor'),
    ]) ?? '';

  let isolatedHome = '';
  let workspaceDir = '';
  let directPort = 0;
  const directBearerToken = 'verdor-test-direct-secret-token-987654321';

  let persistentProc: ChildProcess | null = null;
  let persistentDaemonEpoch = '';
  let persistentDaemonId = '';
  let directCertSha256 = '';

  beforeAll(async () => {
    if (!daemonBin) {
      throw new Error(
        'VerdorDaemon binary not found at ../VerdorDaemon/bin/verdor or PATH',
      );
    }

    // 必须基于 /tmp 短路径创建隔离 HOME，确保 <home>/.verdor/daemon/d-<hosthash>.sock.tmp.<pid> 严格低于 100 字节上限
    isolatedHome = fs.mkdtempSync('/tmp/zd-it-');
    fs.chmodSync(isolatedHome, 0o700);

    workspaceDir = path.join(isolatedHome, 'ws');
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, 'README.md'), '# Verdor Integration Test\n');

    // 离线 Pi 双模型目录，不读取开发机账号或向外部模型发送请求。
    const agentDir = path.join(isolatedHome, '.pi', 'agent');
    fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(agentDir, 'models.json'), JSON.stringify({
      providers: {
        'verdor-test': {
          api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'offline-test',
          models: [{ id: 'test-a' }, { id: 'test-b' }],
        },
      },
    }), { mode: 0o600 });

    directPort = await getFreeTcpPort();

    // 在隔离 HOME 下写入 0600 权限的 Direct TLS 配置以供 Mode 3 验证
    const paths = resolveVerdorPaths({ homeDir: isolatedHome });
    fs.mkdirSync(paths.daemonDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(paths.verdorRootDir, 0o700);
    fs.chmodSync(paths.daemonDir, 0o700);
    seedDirectTlsConfig(paths.daemonDir, directPort, directBearerToken);

    // 在隔离 HOME 下拉起真实常驻 VerdorDaemon（先剥离宿主机可能导出的 VERDOR_* 隔离变量）
    const sanitizedEnv: NodeJS.ProcessEnv = { ...process.env };
    for (const key of VERDOR_ISOLATION_ENV_KEYS) {
      delete sanitizedEnv[key];
    }
    let daemonStderr = '';
    persistentProc = spawn(
      daemonBin,
      ['daemon', '--foreground', '--home', isolatedHome],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...sanitizedEnv,
          HOME: isolatedHome,
        },
      },
    );
    persistentProc.stderr?.on('data', (chunk: Buffer) => {
      daemonStderr += chunk.toString('utf8');
    });

    // 等待同 hosthash 路径下的 endpoint.json 落盘就绪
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

    // 独立准备 TLS 指纹，避免 Mode 3 依赖 Mode 1 的执行顺序。
    const local = new ConnectionManager({ homeDir: isolatedHome, daemonBinaryPath: daemonBin });
    try {
      await local.connect({ mode: 'persistent', autoStart: false });
      const identity = await local.getBridge().getIdentity();
      expect(identity.directCertSha256).toMatch(/^[0-9a-f]{64}$/);
      directCertSha256 = identity.directCertSha256;
    } finally {
      await local.disconnect();
    }
  });

  afterAll(async () => {
    await stopChildProcess(persistentProc);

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

      const bridge = manager.getBridge();
      const harnesses = await bridge.listHarnesses(false);
      expect(harnesses.length).toBeGreaterThan(0);
      // ACP 是协议类型，目录以具体 provider ID 注册。
      expect(harnesses).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'HARNESS_KIND_ACP', id: expect.stringMatching(/\S/) }),
        expect.objectContaining({ id: 'antigravity' }),
        expect.objectContaining({ id: 'pi', kind: 'HARNESS_KIND_PI', available: true }),
      ]));

      const created = await bridge.createSession({
        workspaceRoot: workspaceDir,
        harnessKind: 'HARNESS_KIND_PI',
        providerId: 'pi',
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

      const initial = frames.find((f) => f.watchAttached)?.watchAttached?.configOptions ?? [];
      const model = initial.find((o) => o.category === 'model');
      const choices = model?.choices.filter((c) => c.group === 'verdor-test') ?? [];
      expect(choices.map((c) => c.value)).toEqual(expect.arrayContaining(['verdor-test/test-a', 'verdor-test/test-b']));
      const next = choices.find((c) => c.value !== model?.currentValue)!;
      await bridge.sendSessionCommand({
        sessionId: created.sessionId,
        setConfigOption: { optionId: 'model', value: next.value, isBool: false, boolValue: false },
      });
      const updated = await waitFor(() => frames
        .flatMap((f) => f.configOptionsUpdated?.configOptions ?? [])
        .find((o) => o.category === 'model' && o.currentValue === next.value) ?? null, 5_000);
      expect(updated.choices.map((c) => c.value)).toEqual(expect.arrayContaining(choices.map((c) => c.value)));

      // 创建交互式终端并通过 PTY 回显标记串验证输入输出双向通道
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

      const claimRes = await bridge.claimViewport(term.taskId, 96, 28);
      expect(claimRes.ok).toBe(true);

      const marker = `VERDOR_DESKTOP_PTY_${Date.now()}`;
      await bridge.writePtyInput(term.taskId, `echo ${marker}\n`);

      await waitFor(() => (ptyText.includes(marker) ? true : null), 8_000);
      expect(ptyText).toContain(marker);

      await bridge.killBackgroundTask(term.taskId, true);
      await bridge.deleteSession({ sessionId: created.sessionId });
    } finally {
      await manager.disconnect();
    }
  });

  it('archives a real Pi session and restores its original activity time', async () => {
    const manager = new ConnectionManager({ homeDir: isolatedHome, daemonBinaryPath: daemonBin });
    try {
      await manager.connect({ mode: 'persistent', autoStart: false });
      const bridge = manager.getBridge();
      const session = await bridge.createSession({
        harnessKind: 'HARNESS_KIND_PI', providerId: 'pi', workspaceRoot: workspaceDir,
      });
      const sessionId = session.sessionId;
      const archived = await bridge.archiveSession({ sessionId });
      expect(Number(archived.session?.archivedUnixMs)).toBeGreaterThan(0);
      expect(archived.worktreeReclaimed).toBe(false);
      expect((await bridge.listSessionsPage({})).sessions.some((s) => s.sessionId === sessionId)).toBe(false);
      const history = await bridge.listSessionsPage({ archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY' });
      expect(history.archiveSupported).toBe(true);
      expect(history.sessions.some((s) => s.sessionId === sessionId)).toBe(true);
      const snapshot = await bridge.getSessionArchiveSnapshot({ sessionId });
      expect(snapshot.snapshot?.sessionId).toBe(sessionId);
      const restored = await bridge.unarchiveSession({ sessionId });
      expect(restored.session?.updatedUnixMs).toBe(archived.session?.updatedUnixMs);
      expect(Number(restored.session?.archivedUnixMs)).toBe(0);
      await bridge.deleteSession({ sessionId });
    } finally {
      await manager.disconnect();
    }
  });

  it('workspace presets: mix overlapping groups and an outside project without changing existing mounts', async () => {
    const manager = new ConnectionManager({ homeDir: isolatedHome, daemonBinaryPath: daemonBin });
    try {
      await manager.connect({ mode: 'persistent', autoStart: false });
      const bridge = manager.getBridge();
      const ids: string[] = [];
      for (const displayName of ['Desktop', 'Daemon', 'Mobile', 'CLI']) {
        const originRootPath = path.join(isolatedHome, displayName);
        fs.mkdirSync(originRootPath);
        ids.push((await bridge.registerRepo({ displayName, originRootPath })).repoId);
      }
      const first = await bridge.saveWorkspacePreset({
        workspaceId: '', expectedRevision: '0', name: '桌面联调', repoIds: ids.slice(0, 2),
      });
      const second = await bridge.saveWorkspacePreset({
        workspaceId: '', expectedRevision: '0', name: '移动联调', repoIds: ids.slice(1, 3),
      });
      expect(await bridge.listWorkspacePresets()).toHaveLength(2);
      const session = await bridge.createSession({
        harnessKind: 'HARNESS_KIND_PI', providerId: 'pi', repoIds: [...first.repoIds, ids[3]],
      });
      const request = {
        sessionId: session.sessionId, expectedProjectId: session.projectId,
        workspaceId: second.workspaceId, expectedRevision: second.revision,
      };
      const result = await bridge.addWorkspaceToSession(request);
      expect(result.addedRepoIds).toEqual([ids[2]]);
      expect(result.existingRepoIds).toEqual([ids[1]]);
      expect((await bridge.addWorkspaceToSession(request)).addedRepoIds).toEqual([]);
      await bridge.deleteWorkspacePreset({ workspaceId: first.workspaceId, expectedRevision: first.revision });
      const project = await bridge.getProject(session.projectId);
      expect(project.mounts.map((m) => m.repoId)).toEqual([ids[0], ids[1], ids[3], ids[2]]);
      await bridge.deleteSession({ sessionId: session.sessionId });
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

    // 临时边车不得抢锁或覆盖常驻进程的 endpoint.json
    const epAfterSidecar = readEndpointRecord(ephemeralManager.getPaths().endpointFile);
    expect(epAfterSidecar?.daemon_epoch).toBe(persistentDaemonEpoch);

    // 断开临时边车连接后必须优雅退出并回收子进程
    await ephemeralManager.disconnect();
    await waitFor(() => (!isProcessAlive(sidecarPid!) ? true : null), 5_000);
    expect(isProcessAlive(sidecarPid!)).toBe(false);

    // 验证常驻守护进程未受任何干扰，仍保持健康可用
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
      // 1. 错误的证书 SHA-256 指纹必须在完成握手前被严格拦截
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

      // 2. 证书指纹正确但 Bearer 令牌错误时必须被服务端拒绝并返回 UNAUTHENTICATED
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

      // 3. 正确证书指纹配合有效 Bearer 令牌可成功握手并建流 watchSession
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
        providerId: 'pi',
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

  it('~/.verdor/desktop/ hygiene: stores only UI preferences & non-secret profiles, zero model configs or secrets', () => {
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
          originSessionId: '',
          syncProjectIds: [],
          expandsParentScope: false,
          interactionKind: '',
          options: [],
          placeholder: '',
          prefill: '',
          subagentId: '',
          subagentTitle: '',
          elicitationId: '',
          elicitationUrl: '',
          originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          originModelId: '',
          originTitle: '',
          decisionContext: '',
          toolMeta: null,
        },
      },
    });
    expect(view.pendingApprovals).toHaveLength(1);

    // 远端 CLI 客户端完成审批决议后，本地待审批卡片必须立即移除并记录决议横幅
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '2',
      timestampUnixMs: String(Date.now()),
      turnId: 'turn-1',
      event: 'approvalResolved',
      approvalResolved: {
        approvalId: 'appr-1',
        toolCallId: 'tc-1',
        toolName: '',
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

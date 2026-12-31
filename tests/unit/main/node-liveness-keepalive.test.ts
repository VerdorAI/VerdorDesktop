import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  HandshakeResponse__Output,
} from '@shared/types/index';
import { ConnectionManager } from '../../../src/main/connection-manager';
import {
  NODE_LIVENESS_PROBE_TIMEOUT_MS,
  NODE_RECONNECT_MAX_WINDOW_MS,
  NODE_RECONNECT_RETRY_DELAYS_MS,
  NodeLivenessController,
  type NodeLivenessSlotView,
} from '../../../src/main/node-liveness-controller';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import {
  NOTICE_WATCHDOG_HARD_MS,
  NOTICE_WATCHDOG_LEGACY_HARD_MS,
  NOTICE_WATCHDOG_LEGACY_SOFT_MS,
  NOTICE_WATCHDOG_SOFT_MS,
  RpcStreamHub,
  type NodeNoticeLivenessEvent,
} from '../../../src/main/rpc/stream-hub';
import { DEFAULT_GRPC_CHANNEL_OPTIONS } from '../../../src/main/transport/types';

function makeMockStream() {
  return Object.assign(new EventEmitter(), { cancel: vi.fn() });
}

function makeHandshake(daemonId: string, daemonEpoch = 'ep-1'): HandshakeResponse__Output {
  return {
    protocolVersion: 1,
    daemonId,
    daemonEpoch,
    hostname: `host-${daemonId}`,
    capabilities: [],
    ephemeral: false,
    daemonVersion: '0.5.0',
    daemonOs: 'darwin',
    daemonArch: 'arm64',
    releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_STANDALONE',
    updatable: false,
    updateBlockedReason: '',
    remoteUpdateAllowed: false,
    activeTurnCount: 0,
    runningTaskCount: 0,
    homeDir: '',
  };
}

describe('design/0094 · 主进程节点级独立保活（StreamHub 看门狗 + NodeLivenessController + ConnectionManager）', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('将 gRPC Keepalive 探测间隔收紧至 15s 基线', () => {
    expect(DEFAULT_GRPC_CHANNEL_OPTIONS['grpc.keepalive_time_ms']).toBe(15_000);
  });

  it('RpcStreamHub：双时间戳隔离兼容旧版 25s Daemon 升档至 32s/45s、硬超时拆流、切流期静默与 epoch 变更检测', () => {
    const noticeStreams: ReturnType<typeof makeMockStream>[] = [];
    const pool = {
      has: vi.fn(() => true),
      getClientId: () => 'cli-liveness',
      require: vi.fn(() => ({
        nodeId: 'node-legacy',
        notice: {
          watchNotices: vi.fn(() => {
            const s = makeMockStream();
            noticeStreams.push(s);
            return s;
          }),
        },
        session: { watchSession: vi.fn(() => makeMockStream()) },
        background: { watchBackground: vi.fn(() => makeMockStream()) },
        buildMetadata: () => new grpc.Metadata(),
      })),
    } as unknown as GrpcClientPool;

    const hub = new RpcStreamHub({
      pool,
      fetchSessionSnapshot: vi.fn(async () => ({ latestSeq: '1' }) as GetSessionSnapshotResponse__Output),
    });
    const events: NodeNoticeLivenessEvent[] = [];
    hub.on('nodeLiveness', (ev) => events.push(ev));

    hub.startWatchNotices('0', 'node-legacy');
    const s0 = noticeStreams[0];

    // t=0s 收到首帧旧版 heartbeat（epoch-1）
    s0.emit('data', { noticeId: 'n1', payload: 'heartbeat', heartbeat: { daemonEpoch: 'ep-1' } });
    expect(events.at(-1)).toMatchObject({ kind: 'alive', epochChanged: false });

    // t=22s 软看门狗触发；探活成功确认续活但绝不覆写 lastHeartbeatFrameAtMs
    vi.advanceTimersByTime(NOTICE_WATCHDOG_SOFT_MS);
    const soft1 = events.at(-1);
    expect(soft1).toMatchObject({ kind: 'soft_timeout' });
    expect(soft1?.kind === 'soft_timeout' ? soft1.silenceMs : 0).toBeGreaterThanOrEqual(
      NOTICE_WATCHDOG_SOFT_MS,
    );
    expect(hub.confirmNodeLivenessProbe('node-legacy', soft1?.kind === 'soft_timeout' ? soft1.gen : undefined)).toBe(true);

    // t=25s 旧版 Daemon 第 2 帧 heartbeat 到达（间隔 25s ∈ [22s, 35s]），自动升档至 32s/45s
    vi.advanceTimersByTime(3_000);
    s0.emit('data', { noticeId: 'n2', payload: 'heartbeat', heartbeat: { daemonEpoch: 'ep-2' } });
    expect(events.at(-1)).toMatchObject({ kind: 'alive', epochChanged: true, daemonEpoch: 'ep-2' });

    // 升档后静默 22s 零误报
    const countBefore22s = events.length;
    vi.advanceTimersByTime(NOTICE_WATCHDOG_SOFT_MS);
    expect(events.length).toBe(countBefore22s);

    // 推进至 32s 触发升档软看门狗，未确认再推 13s（累计 45s）强拆流并发射 stream_dropped
    vi.advanceTimersByTime(NOTICE_WATCHDOG_LEGACY_SOFT_MS - NOTICE_WATCHDOG_SOFT_MS);
    const soft2 = events.at(-1);
    expect(soft2).toMatchObject({ kind: 'soft_timeout' });
    expect(soft2?.kind === 'soft_timeout' ? soft2.silenceMs : 0).toBeGreaterThanOrEqual(
      NOTICE_WATCHDOG_LEGACY_SOFT_MS,
    );
    vi.advanceTimersByTime(NOTICE_WATCHDOG_LEGACY_HARD_MS - NOTICE_WATCHDOG_LEGACY_SOFT_MS);
    expect(s0.cancel).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ kind: 'stream_dropped', fatal: false });

    // 切流期（detachNodeStreamsForCutover）必须完全静默，不发射任何故障事件
    hub.startWatchNotices('0', 'node-legacy');
    const sCut = noticeStreams[noticeStreams.length - 1];
    const countBeforeCutover = events.length;
    const cutoverSnap = hub.detachNodeStreamsForCutover('node-legacy');
    sCut.emit('error', Object.assign(new Error('cutover reset'), { code: grpc.status.UNAVAILABLE }));
    sCut.emit('end');
    expect(events.length).toBe(countBeforeCutover);

    // 重新挂接后 UNAUTHENTICATED(16) 标记 fatal=true
    hub.reattachNodeStreams('node-legacy', cutoverSnap);
    const sFatal = noticeStreams[noticeStreams.length - 1];
    expect(sFatal).not.toBe(sCut);
    sFatal.emit('error', Object.assign(new Error('bad token'), { code: grpc.status.UNAUTHENTICATED }));
    expect(events.at(-1)).toMatchObject({
      kind: 'stream_dropped',
      grpcCode: grpc.status.UNAUTHENTICATED,
      fatal: true,
    });
    expect(NOTICE_WATCHDOG_HARD_MS).toBe(35_000);
    hub.stopAll();
  });

  it('NodeLivenessController：单飞探活、60s 收敛、致命/边车快败、Hub 双源仲裁、SSH 重拨与 powerMonitor 唤醒', async () => {
    const slots = new Map<string, NodeLivenessSlotView>([
      ['uds-1', { transportGen: 1, status: 'connected', mode: 'persistent', activeLinkKind: 'local_uds', daemonEpoch: 'ep-1', isEphemeralSidecarExited: false }],
      ['hub-1', { transportGen: 1, status: 'connected', mode: 'remote', activeLinkKind: 'hub_zk_relay', daemonEpoch: 'ep-1', isEphemeralSidecarExited: false }],
      ['ssh-1', { transportGen: 1, status: 'connected', mode: 'remote', activeLinkKind: 'ssh_tunnel', daemonEpoch: 'ep-1', isEphemeralSidecarExited: false }],
      ['eph-1', { transportGen: 1, status: 'connected', mode: 'ephemeral', activeLinkKind: 'local_uds', daemonEpoch: 'ep-1', isEphemeralSidecarExited: true }],
    ]);
    let resolveProbe!: (hs: HandshakeResponse__Output) => void;
    let probeShouldFail = false;
    const probeHandshake = vi.fn(async (deviceId: string) => {
      if (probeShouldFail) throw new Error('connect ECONNREFUSED');
      if (deviceId === 'uds-1') {
        return new Promise<HandshakeResponse__Output>((r) => {
          resolveProbe = r;
        });
      }
      return makeHandshake(deviceId, 'ep-1');
    });
    let sshRedialCount = 0;
    const redialSshTransport = vi.fn(async (deviceId: string) => {
      sshRedialCount += 1;
      if (sshRedialCount < 3) throw new Error('ssh still down');
      return makeHandshake(deviceId, 'ep-ssh-2');
    });
    const confirmLivenessProbe = vi.fn(() => true);
    const stopWatchNotices = vi.fn();
    const restartWatchNotices = vi.fn();
    const refreshAfterEpochChange = vi.fn(async () => {});
    const onHeartbeatConfirmed = vi.fn();
    const reconnectingUpdates: Array<{ id: string; reconnecting: boolean; attempt: number }> = [];
    const terminalFailures: Array<{ id: string; msg: string }> = [];

    const ctrl = new NodeLivenessController({
      getSlotView: (id) => slots.get(id) ?? null,
      probeHandshake,
      confirmLivenessProbe,
      stopWatchNotices,
      restartWatchNotices,
      redialSshTransport,
      refreshAfterEpochChange,
      onHeartbeatConfirmed,
      onReconnectingChanged: (id, u) =>
        reconnectingUpdates.push({ id, reconnecting: u.reconnecting, attempt: u.attempt }),
      onTerminalFailure: (id, msg) => {
        terminalFailures.push({ id, msg });
      },
    });
    for (const id of slots.keys()) ctrl.attachNode(id, 1);

    // 1. 软超时并发触发单飞 Handshake(5s)：仅发出 1 次 RPC，成功无感续活
    ctrl.handleNoticeLivenessEvent({ nodeId: 'uds-1', kind: 'soft_timeout', gen: 1, silenceMs: 22_000 });
    ctrl.handleNoticeLivenessEvent({ nodeId: 'uds-1', kind: 'soft_timeout', gen: 1, silenceMs: 22_500 });
    expect(probeHandshake).toHaveBeenCalledTimes(1);
    expect(probeHandshake).toHaveBeenCalledWith('uds-1', NODE_LIVENESS_PROBE_TIMEOUT_MS);
    resolveProbe(makeHandshake('uds-1', 'ep-1'));
    await vi.advanceTimersByTimeAsync(0);
    expect(confirmLivenessProbe).toHaveBeenCalledWith('uds-1', 1);
    expect(reconnectingUpdates.filter((u) => u.id === 'uds-1')).toHaveLength(0);

    // 2. 探活失败即转 reconnecting，并在 60s 窗口到期后收敛至单节点终态失败
    probeShouldFail = true;
    ctrl.handleNoticeLivenessEvent({ nodeId: 'uds-1', kind: 'soft_timeout', gen: 2, silenceMs: 22_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(reconnectingUpdates.at(-1)).toMatchObject({ id: 'uds-1', reconnecting: true });
    vi.advanceTimersByTime(NODE_RECONNECT_MAX_WINDOW_MS);
    expect(terminalFailures.some((f) => f.id === 'uds-1')).toBe(true);

    // 3. ephemeral 边车已退出时收到 stream_dropped 立即快败，不等 60s
    ctrl.handleNoticeLivenessEvent({ nodeId: 'eph-1', kind: 'stream_dropped', error: 'EOF', attempt: 1, fatal: false });
    expect(terminalFailures.some((f) => f.id === 'eph-1')).toBe(true);

    // 4. Hub E2EE 双源仲裁：隧道重连期暂停独立 60s 计时，超过 70s 不重复触发终态失败
    ctrl.handleTunnelReconnectStateChange('hub-1', { reconnecting: true, attempt: 1, lastError: 'ws closed' });
    expect(ctrl.isTunnelReconnecting('hub-1')).toBe(true);
    ctrl.handleNoticeLivenessEvent({ nodeId: 'hub-1', kind: 'stream_dropped', error: 'dropped', attempt: 1, fatal: false });
    vi.advanceTimersByTime(NODE_RECONNECT_MAX_WINDOW_MS + 15_000);
    expect(terminalFailures.some((f) => f.id === 'hub-1')).toBe(false);
    ctrl.handleTunnelReconnectStateChange('hub-1', { reconnecting: false, attempt: 0 });
    expect(ctrl.isTunnelReconnecting('hub-1')).toBe(false);

    // 5. SSH 子进程意外退出走退避序列 [500, 1000, 2000...] 重拨号，成功后若 epoch 变化触发刷新
    ctrl.handleSshTunnelExited('ssh-1', new Error('ssh exited 255'));
    await vi.advanceTimersByTimeAsync(NODE_RECONNECT_RETRY_DELAYS_MS[0]);
    expect(redialSshTransport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(NODE_RECONNECT_RETRY_DELAYS_MS[1]);
    expect(redialSshTransport).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(NODE_RECONNECT_RETRY_DELAYS_MS[2]);
    expect(redialSshTransport).toHaveBeenCalledTimes(3);
    expect(refreshAfterEpochChange).toHaveBeenCalledWith('ssh-1', expect.objectContaining({ daemonEpoch: 'ep-ssh-2' }));

    // 6. powerMonitor 唤醒：对全部健康非隧道重连槽位执行单飞 Handshake(5s)
    probeShouldFail = false;
    probeHandshake.mockClear();
    ctrl.handlePowerResume();
    expect(probeHandshake).toHaveBeenCalledWith('hub-1', NODE_LIVENESS_PROBE_TIMEOUT_MS);
    expect(probeHandshake).toHaveBeenCalledWith('ssh-1', NODE_LIVENESS_PROBE_TIMEOUT_MS);
    ctrl.dispose();
  });

  it('ConnectionManager：powerMonitor 挂卸、被动保活终态保留 focusedNodeId 与健康兄弟节点、reconnecting 不短路 connectDevice、epoch 变更刷新', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-cm-liveness-'));
    tempDirs.push(tmpDir);
    const pm = new EventEmitter();
    const cm = new ConnectionManager({
      homeDir: tmpDir,
      verdorRootDir: tmpDir,
      isolated: true,
      powerMonitor: pm,
    });
    expect(pm.listenerCount('resume')).toBe(1);

    const internal = cm as unknown as {
      slots: Map<string, Record<string, unknown>>;
      focusedNodeId: string | null;
      livenessController: NodeLivenessController;
      rpc: {
        disconnectNode: (id: string) => Promise<void>;
        probeNodeHandshake: (id: string, timeoutMs?: number) => Promise<HandshakeResponse__Output>;
        listHarnesses: (force?: boolean, id?: string) => Promise<unknown[]>;
        refreshNodeSessionSnapshots: (id: string) => Promise<void>;
        pool: { setActiveNodeId: (id: string) => void };
      };
      deviceRegistry: {
        setRuntimeState: (id: string, rt: Record<string, unknown>) => void;
        getDevice: (id: string) => Record<string, unknown> | null;
      };
      handleSlotTerminalFailure: (id: string, msg: string, opts?: { passiveLivenessFailure?: boolean }) => Promise<void>;
      refreshSlotAfterEpochChange: (id: string, hs?: HandshakeResponse__Output) => Promise<void>;
      syncRegistryRuntime: (slot: Record<string, unknown>) => void;
    };

    const mkSlot = (id: string, reconnecting = false) => ({
      deviceId: id,
      poolNodeId: id,
      isLocal: id === 'node-a',
      mode: id === 'node-a' ? 'persistent' : 'remote',
      activeLinkKind: id === 'node-a' ? 'local_uds' : 'custom_direct',
      transportLabel: id,
      endpointAddress: `addr-${id}`,
      handshake: makeHandshake(id, 'ep-1'),
      harnesses: [],
      status: 'connected' as const,
      error: null,
      connectedAtUnixMs: Date.now(),
      latencyMs: 5,
      reconnecting,
      reconnectAttempt: reconnecting ? 2 : 0,
      lastPingUnixMs: Date.now(),
      lastHeartbeatUnixMs: Date.now(),
      reconnectSinceUnixMs: reconnecting ? Date.now() - 2_000 : null,
      passiveDisconnect: false,
      hubUrl: null,
      lastRouteSwitchAtUnixMs: null,
      lastRouteSwitchReason: null,
      transportGen: 1,
      unbindTransportLifecycle: null,
    });

    const slotA = mkSlot('node-a', true);
    const slotB = mkSlot('node-b', false);
    internal.slots.set('node-a', slotA);
    internal.slots.set('node-b', slotB);
    internal.focusedNodeId = 'node-b';
    internal.syncRegistryRuntime(slotA);
    internal.syncRegistryRuntime(slotB);
    internal.livenessController.attachNode('node-a', 1);
    internal.livenessController.attachNode('node-b', 1);

    const wakeSpy = vi.spyOn(internal.livenessController, 'wakeProbeForNode').mockResolvedValue(true);
    const probeSpy = vi.spyOn(internal.rpc, 'probeNodeHandshake').mockResolvedValue(makeHandshake('node-b', 'ep-2'));
    const harnessesSpy = vi.spyOn(internal.rpc, 'listHarnesses').mockResolvedValue([]);
    const snapSpy = vi.spyOn(internal.rpc, 'refreshNodeSessionSnapshots').mockResolvedValue(undefined);
    vi.spyOn(internal.rpc, 'disconnectNode').mockResolvedValue(undefined);

    // 1. connectDevice 对 reconnecting 节点不短路且 preserveFocus 不抢切 focusedNodeId
    await cm.connectDevice('node-a', { preserveFocus: true });
    expect(wakeSpy).toHaveBeenCalledWith('node-a');
    expect(internal.focusedNodeId).toBe('node-b');

    // 2. daemon_epoch 变更后并发刷新 Handshake + ListHarnesses + sessionSnapshotRefresh
    await internal.refreshSlotAfterEpochChange('node-b');
    expect(probeSpy).toHaveBeenCalledWith('node-b', NODE_LIVENESS_PROBE_TIMEOUT_MS);
    expect(harnessesSpy).toHaveBeenCalledWith(false, 'node-b');
    expect(snapSpy).toHaveBeenCalledWith('node-b');

    // 3. 被动保活 60s 终态：标记 passiveDisconnect=true，保留 focusedNodeId 且不误伤兄弟节点 node-a
    await internal.handleSlotTerminalFailure('node-b', 'keepalive timeout', { passiveLivenessFailure: true });
    expect(internal.focusedNodeId).toBe('node-b');
    expect(cm.getState()).toMatchObject({ status: 'error', reconnecting: false, passiveDisconnect: true });
    expect(internal.slots.has('node-a')).toBe(true);
    expect(internal.slots.has('node-b')).toBe(false);

    // 4. dispose 彻底清理 powerMonitor 监听器
    await cm.dispose();
    expect(pm.listenerCount('resume')).toBe(0);
  });
});

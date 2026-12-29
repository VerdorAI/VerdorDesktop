import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type {
  BackgroundTaskSummary__Output,
  DeviceRecord,
  SessionSummary__Output,
} from '@shared/types/index';
import { StatusBar } from '@/app/layout/StatusBar';
import {
  createEmptySessionViewState,
  deriveLiveActivitySnapshot,
  type TimelineTurn,
} from '@/entities/timeline';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import { WorkRimBar } from '@/features/chat-timeline/WorkRimBar';
import { ComposerBar } from '@/features/composer/ComposerBar';
import {
  INITIAL_CONNECTION_STATE,
  isNodeLiveInStore,
  useConnectionStore,
} from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

function makeDevice(overrides: Partial<DeviceRecord> & { deviceId: string }): DeviceRecord {
  return {
    alias: overrides.deviceId,
    hostname: `host-${overrides.deviceId}`,
    colorToken: 'bamboo',
    isLocal: overrides.deviceId === 'node-a',
    isLocalTransport: overrides.deviceId === 'node-a',
    mode: overrides.deviceId === 'node-a' ? 'persistent' : 'remote',
    transportLabel: overrides.deviceId === 'node-a' ? '本机直连' : '远端直连',
    endpointAddress: `addr-${overrides.deviceId}`,
    activeLinkKind: overrides.deviceId === 'node-a' ? 'local_uds' : 'custom_direct',
    availableLinks: [],
    status: 'connected',
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: 1_000_000,
    latencyMs: 12,
    handshake: {
      protocolVersion: 1,
      daemonId: overrides.deviceId,
      daemonEpoch: 'ep-secret-987654',
      hostname: `host-${overrides.deviceId}`,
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
    },
    harnesses: [],
    autoConnect: true,
    passiveDisconnect: false,
    lastHeartbeatUnixMs: 1_000_000,
    reconnectSinceUnixMs: null,
    ...overrides,
  } as DeviceRecord;
}

function makeSessionSummary(sessionId: string, turnStatus: SessionSummary__Output['turnStatus'] = 'TURN_STATUS_RUNNING'): SessionSummary__Output {
  return {
    sessionId,
    title: `会话 ${sessionId}`,
    workspaceRoot: '/repo/demo',
    effectiveCwd: '/repo/demo',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '5',
    activeTurnId: turnStatus === 'TURN_STATUS_RUNNING' ? 'turn-1' : '',
    turnStatus,
    createdUnixMs: '1000000',
    updatedUnixMs: '1000000',
    modelProvider: '',
    modelId: 'bamboo-default',
    undoCount: 0,
    redoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '5',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: 'bamboo',
    controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

function makeRunningTurn(items: TimelineTurn['items']): TimelineTurn {
  return { turnId: 'turn-1', status: 'running', startedUnixMs: 1_000_000, items };
}

describe('design/0094 · 渲染层会话活跃态彻底解耦、多设备隔离、被动断连现场保留与 UI 适配', () => {
  afterEach(() => {
    useConnectionStore.setState({
      devices: [],
      devicesById: {},
      nodes: [],
      activeNodeId: null,
      focusedNodeId: null,
      connection: { ...INITIAL_CONNECTION_STATE },
    });
    useSessionStore.setState({
      sessions: [],
      activeSessionId: null,
      activeSessionKey: { nodeId: '', sessionId: '' },
      nodeIdBySessionId: {},
      activeTurn: null,
      committedTurns: [],
      view: createEmptySessionViewState(),
    });
  });

  it('wait_subsessions 运行 180s 与深度思考静默 90s 绝不误报 stalled；节点异常优先级覆盖 WAITING_ASYNC 与后台任务', () => {
    const waitTurn = makeRunningTurn([
      {
        id: 'tool-wait',
        kind: 'tool_call',
        turnId: 'turn-1',
        toolCallId: 'tc-wait',
        toolName: 'wait_subsessions',
        inputJson: '{}',
        output: '',
        isError: false,
        status: 'running',
        timestampUnixMs: 1_001_000,
        activity: { verb: 'exec', verbLabel: { active: '等待子任务', done: '已完成' }, target: 'worker-1' },
      },
    ]);
    const waitSnap = deriveLiveActivitySnapshot({
      activeTurn: waitTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_001_000,
      nowMs: 1_001_000 + 180_000,
    });
    expect(waitSnap.phase).toBe('running');
    expect(waitSnap.isStalled).toBe(false);

    const thinkTurn = makeRunningTurn([
      { id: 't-1', kind: 'thinking', turnId: 'turn-1', text: '长考中', timestampUnixMs: 1_001_000 },
    ]);
    const thinkSnap = deriveLiveActivitySnapshot({
      activeTurn: thinkTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_001_000,
      nowMs: 1_001_000 + 90_000,
    });
    expect(thinkSnap.phase).toBe('thinking');
    expect(thinkSnap.isStalled).toBe(false);

    // 节点重连 / 断连强制覆盖 WAITING_ASYNC 与 isBackgroundRunning
    const bgTask = {
      taskId: 'bg-1',
      sessionId: 'sess-1',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      scope: 'TASK_SCOPE_SESSION',
      status: 'TASK_STATUS_RUNNING',
      title: 'pnpm dev',
    } as unknown as BackgroundTaskSummary__Output;

    const reconnectOverride = deriveLiveActivitySnapshot({
      activeTurn: thinkTurn,
      pendingApprovals: [],
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      activeBackgroundTasks: [bgTask],
      nodeConnectionStatus: 'connected',
      nodeReconnecting: true,
      nodeReconnectAttempt: 3,
      nowMs: 1_010_000,
    });
    expect(reconnectOverride.phase).toBe('reconnecting');
    expect(reconnectOverride.isWaitingAsync).toBe(false);
    expect(reconnectOverride.isBackgroundRunning).toBe(false);

    const errorOverride = deriveLiveActivitySnapshot({
      activeTurn: thinkTurn,
      pendingApprovals: [],
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      activeBackgroundTasks: [bgTask],
      nodeConnectionStatus: 'error',
      nowMs: 1_010_000,
    });
    expect(errorOverride.phase).toBe('disconnected');
    expect(errorOverride.isWaitingAsync).toBe(false);
    expect(errorOverride.isBackgroundRunning).toBe(false);
  });

  it('ActiveTurnTail 在 WAITING_ASYNC 下放行节点异常态与详情，且 /nodes/all 下 A 节点不受 B 节点断连污染', () => {
    const devA = makeDevice({ deviceId: 'node-a', status: 'connected', reconnecting: false });
    const devB = makeDevice({ deviceId: 'node-b', status: 'connected', reconnecting: true, reconnectAttempt: 2 });
    const turn = makeRunningTurn([
      { id: 'a-1', kind: 'assistant', turnId: 'turn-1', text: '已派发子代理', timestampUnixMs: 1_002_000 },
    ]);

    useConnectionStore.setState({
      devices: [devA, devB],
      devicesById: { 'node-a': devA, 'node-b': devB },
      activeNodeId: 'node-a',
      focusedNodeId: 'node-a',
    });

    // 1. 属于 node-b（reconnecting）的会话，即使处于 WAITING_ASYNC 也不被静默吞掉，渲染 detail
    useSessionStore.setState({
      activeSessionId: 'sess-b',
      activeSessionKey: { nodeId: 'node-b', sessionId: 'sess-b' },
      nodeIdBySessionId: { 'sess-a': 'node-a', 'sess-b': 'node-b' },
      activeTurn: turn,
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary('sess-b'),
        activeTurn: turn,
        turnStatus: 'TURN_STATUS_RUNNING',
        runtimeState: {
          ...createEmptySessionViewState().runtimeState!,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        },
        lastFrameReceivedUnixMs: Date.now() - 1_000,
      },
    });
    const tailBHtml = renderToStaticMarkup(<ActiveTurnTail animatedStepIds={new Set()} />);
    expect(tailBHtml).toContain('data-phase="reconnecting"');
    expect(tailBHtml).toContain('连接暂时中断，正在尝试重新连接');

    // 2. 切到属于 node-a（健康在线）的会话，绝不受 node-b 重连污染
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-a',
      activeSessionKey: { nodeId: 'node-a', sessionId: 'sess-a' },
      view: {
        ...prev.view,
        session: makeSessionSummary('sess-a'),
        runtimeState: null,
      },
    }));
    const rimAHtml = renderToStaticMarkup(<WorkRimBar />);
    expect(rimAHtml).toContain('data-phase="writing"');
    expect(rimAHtml).not.toContain('data-phase="reconnecting"');
  });

  it('SessionChatPage 被动断连现场在运行态与空闲态均渲染顶沿托盘与原地重连按钮，且 isNodeLiveInStore 区分被动 vs 主动断开', () => {
    const passiveErrDev = makeDevice({
      deviceId: 'node-b',
      status: 'error',
      reconnecting: false,
      passiveDisconnect: true,
    });
    const activeDiscDev = makeDevice({
      deviceId: 'node-c',
      status: 'error',
      reconnecting: false,
      passiveDisconnect: false,
    });

    useConnectionStore.setState({
      devices: [passiveErrDev, activeDiscDev],
      devicesById: { 'node-b': passiveErrDev, 'node-c': activeDiscDev },
      activeNodeId: 'node-b',
      focusedNodeId: 'node-b',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-idle-b',
      activeSessionKey: { nodeId: 'node-b', sessionId: 'sess-idle-b' },
      nodeIdBySessionId: { 'sess-idle-b': 'node-b', 'sess-c': 'node-c' },
      activeTurn: null,
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary('sess-idle-b', 'TURN_STATUS_COMPLETED'),
        turnStatus: 'TURN_STATUS_COMPLETED',
      },
    });

    // 被动断连且正查看归属会话 -> 保留路由与焦点；非被动主动断开 -> 不保留
    expect(isNodeLiveInStore(useConnectionStore.getState(), 'node-b')).toBe(true);
    expect(isNodeLiveInStore(useConnectionStore.getState(), 'node-c')).toBe(false);
    useConnectionStore.getState().applyDevicesSnapshot({
      devices: [passiveErrDev, activeDiscDev],
      routingPolicy: useConnectionStore.getState().routingPolicy,
      localDeviceId: null,
      activeDeviceIds: [],
      maxSoftConcurrent: 6,
      maxHardConcurrent: 12,
    });
    expect(useConnectionStore.getState().focusedNodeId).toBe('node-b');

    // 空闲会话（activeTurn === null）照样显示节点已断开托盘与原地一键重连按钮
    const idlePageHtml = renderToStaticMarkup(<SessionChatPage sessionId="sess-idle-b" />);
    expect(idlePageHtml).toContain('data-slot="node-liveness-rim-dock"');
    expect(idlePageHtml).toContain('data-node-liveness="disconnected"');
    expect(idlePageHtml).toContain('data-slot="node-liveness-reconnect-btn"');

    // 运行态 + 节点重连中 -> 托盘切换为 reconnecting 且 ComposerBar 隐藏必败的中止回合按钮
    const reconnectingDev = makeDevice({
      deviceId: 'node-b',
      status: 'connected',
      reconnecting: true,
      reconnectAttempt: 1,
    });
    const runTurn = makeRunningTurn([]);
    useConnectionStore.setState({
      devices: [reconnectingDev],
      devicesById: { 'node-b': reconnectingDev },
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      activeTurn: runTurn,
      view: { ...prev.view, session: makeSessionSummary('sess-idle-b', 'TURN_STATUS_RUNNING'), activeTurn: runTurn, turnStatus: 'TURN_STATUS_RUNNING' },
    }));

    const runningPageHtml = renderToStaticMarkup(<SessionChatPage sessionId="sess-idle-b" />);
    expect(runningPageHtml).toContain('data-node-liveness="reconnecting"');
    expect(runningPageHtml).toContain('data-slot="node-liveness-reconnect-btn"');

    const composerHtml = renderToStaticMarkup(<ComposerBar mode="chat" sessionId="sess-idle-b" />);
    expect(composerHtml).not.toContain('data-slot="composer-interrupt-btn"');
  });

  it('StatusBar 映射 reconnecting 至 amber 连接态文案且彻底移除 L0 epoch 工程黑话（spec/0007）', () => {
    useConnectionStore.setState({
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        reconnecting: true,
        reconnectAttempt: 2,
        transportLabel: '本机直连',
        handshake: makeDevice({ deviceId: 'node-a' }).handshake,
      },
    });

    const html = renderToStaticMarkup(<StatusBar />);
    expect(html).toContain('data-slot="status-bar"');
    expect(html).toContain('data-reconnecting="true"');
    expect(html).toContain('data-status="connecting"');
    expect(html).toContain('正在重连服务');
    expect(html.toLowerCase()).not.toContain('epoch');
    expect(html).not.toContain('ep-secret');
  });
});

// @vitest-environment node
/**
 * Stage 3A 内置浏览器 Cookie 同步双门控、多设备路由守卫与单节点断连精准清理单元测试。
 */

import * as React from 'react';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  DeviceRecord,
  RegisteredRepo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  cleanupDisconnectedNodeStores,
  Providers,
  resetStoreForNode,
  shouldSyncBrowserCookiesToNode,
} from '@/app/Providers';
import { createVerdorRouter } from '@/app/routes';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';
import { mountHookHarness } from './helpers/settings-test-harness';

function makeDevice(overrides: Partial<DeviceRecord> & { readonly deviceId: string }): DeviceRecord {
  const isLocal = overrides.isLocal ?? false;
  return {
    deviceId: overrides.deviceId,
    daemonId: overrides.daemonId ?? overrides.deviceId,
    isLocal,
    hostname: overrides.hostname ?? overrides.deviceId,
    alias: overrides.alias ?? '',
    colorToken: overrides.colorToken ?? 'bamboo',
    autoConnect: overrides.autoConnect ?? true,
    routePolicy: overrides.routePolicy ?? 'inherit',
    allowBrowserCookieSync: overrides.allowBrowserCookieSync ?? false,
    status: overrides.status ?? 'connected',
    mode: overrides.mode ?? (isLocal ? 'persistent' : 'remote'),
    isLocalTransport: overrides.isLocalTransport ?? isLocal,
    activeLinkKind: overrides.activeLinkKind ?? (isLocal ? 'local_uds' : 'hub_zk_relay'),
    transportLabel: overrides.transportLabel ?? (isLocal ? '本机后台运行' : '中继安全连接'),
    endpointAddress: overrides.endpointAddress ?? `endpoint://${overrides.deviceId}`,
    latencyMs: overrides.latencyMs ?? 15,
    reconnecting: overrides.reconnecting ?? false,
    reconnectAttempt: overrides.reconnectAttempt ?? 0,
    error: overrides.error ?? null,
    connectedAtUnixMs: overrides.connectedAtUnixMs ?? Date.now(),
    lastSeenUnixMs: overrides.lastSeenUnixMs ?? Date.now(),
    hubUrls: overrides.hubUrls ?? [],
    onlineInHub: overrides.onlineInHub ?? true,
    directEndpoints: overrides.directEndpoints ?? [],
    directAuthReady: overrides.directAuthReady ?? false,
    handshake: overrides.handshake ?? null,
    harnesses: overrides.harnesses ?? [],
  };
}

function makeSessionSummary(sessionId: string): SessionSummary__Output {
  return {
    sessionId,
    title: `Session ${sessionId}`,
    workspaceRoot: '/workspace/app',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: 'bamboo',
    accountId: '',
    modelProvider: 'openai',
    modelId: 'gpt-5',
    turnStatus: 'TURN_STATUS_IDLE',
    latestSeq: '10',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000005000',
    archivedUnixMs: '0',
    archiveReason: '',
    archiveSnapshotExpiresUnixMs: '0',
    worktreeBranch: '',
    worktreeRoot: '',
    isWorktree: false,
    projectId: '',
    parentSessionId: '',
    subsessionState: '',
    controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnPurpose: '',
    tagIds: [],
    hasPendingApproval: false,
    waitingForDecision: false,
    runningTaskCount: 0,
    recapSummary: '',
    recapUpdatedUnixMs: '0',
    titleIsPreview: false,
    originClientId: '',
    activeTurnId: '',
    previewSummary: '',
    errorSummary: '',
    pendingApprovalCount: 0,
  } as unknown as SessionSummary__Output;
}

function makeRepo(repoId: string, rootPath: string): RegisteredRepo__Output {
  return {
    repoId,
    displayName: repoId,
    rootPath,
    defaultBranch: 'main',
    description: '',
    lastSeenUnixMs: '1700000000000',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
    isGitRepo: true,
    isMissing: false,
    tagIds: [],
  } as unknown as RegisteredRepo__Output;
}

async function flushTicks(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  hookBridge.current = null;
  setSimulatedRuntimeOverride(null);
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Stage 3A · Cookie 双门控、路由守卫与单节点断连清理', () => {
  it('shouldSyncBrowserCookiesToNode：远端设备未经本机显式授权一律禁止导出 Cookie', () => {
    expect(
      shouldSyncBrowserCookiesToNode(
        { isLocalTransport: false, allowBrowserCookieSync: false },
        true,
      ),
    ).toBe(false);
    expect(
      shouldSyncBrowserCookiesToNode(
        { isLocalTransport: false, allowBrowserCookieSync: true },
        true,
      ),
    ).toBe(true);
    expect(
      shouldSyncBrowserCookiesToNode(
        { isLocalTransport: false, allowBrowserCookieSync: true },
        false,
      ),
    ).toBe(false);
    expect(
      shouldSyncBrowserCookiesToNode(
        { isLocalTransport: true, allowBrowserCookieSync: false },
        true,
      ),
    ).toBe(true);
    expect(
      shouldSyncBrowserCookiesToNode(
        { isLocalTransport: true, allowBrowserCookieSync: true },
        false,
      ),
    ).toBe(false);
    expect(shouldSyncBrowserCookiesToNode(null, true)).toBe(false);
    expect(shouldSyncBrowserCookiesToNode(undefined, true)).toBe(false);
  });

  it('Providers：聚焦远端设备（allowBrowserCookieSync=false）即使服务端开启开关也 0 Cookie 导出', async () => {
    setSimulatedRuntimeOverride('electron');
    const exportLegacyCookies = vi.fn(async () => ({
      cookies: [{ name: 'sid', value: 'secret', domain: 'example.com' }],
    }));
    const browserImportCookies = vi.fn(async () => ({ importedCount: 1 }));
    const remoteDev = makeDevice({
      deviceId: 'remote-sec',
      isLocal: false,
      isLocalTransport: false,
      allowBrowserCookieSync: false,
      status: 'connected',
    });

    const noopUnsub = () => {};
    const mockClient = {
      getPreferences: vi.fn(async () => ({})),
      updatePreferences: vi.fn(async () => ({})),
      listProfiles: vi.fn(async () => []),
      getConnectionState: vi.fn(async () => useConnectionStore.getState().connection),
      getConfigSummary: vi.fn(async () => ({ allowBrowserInternalCookies: true })),
      browserImportCookies,
      listSessions: vi.fn(async () => ({ sessions: [] })),
      listHarnesses: vi.fn(async () => ({ harnesses: [] })),
      listBackgroundTasks: vi.fn(async () => ({ tasks: [] })),
      listPlugins: vi.fn(async () => ({ plugins: [] })),
      onConnectionState: vi.fn(() => noopUnsub),
      onSessionFrame: vi.fn(() => noopUnsub),
      onSessionSnapshotRefresh: vi.fn(() => noopUnsub),
      onBackgroundFrame: vi.fn(() => noopUnsub),
      onStreamError: vi.fn(() => noopUnsub),
      onNotice: vi.fn(() => noopUnsub),
      onCallbackFrame: vi.fn(() => noopUnsub),
      onQuitGuardState: vi.fn(() => noopUnsub),
      onWindowVisibility: vi.fn(() => noopUnsub),
      devices: {
        getDevicesState: vi.fn(async () => ({
          devices: [remoteDev],
          routingPolicy: useConnectionStore.getState().routingPolicy,
          localDeviceId: null,
          activeDeviceIds: ['remote-sec'],
          maxSoftConcurrent: 6,
          maxHardConcurrent: 12,
        })),
        onDevicesStateChanged: vi.fn(() => noopUnsub),
      },
      browser: {
        exportLegacyCookies,
        syncSessionTabs: vi.fn(async () => undefined),
        setActiveSession: vi.fn(async () => undefined),
        suspendSessionSurfaces: vi.fn(async () => undefined),
        disposeSessionSurfaces: vi.fn(async () => undefined),
      },
      forNode: vi.fn(() => mockClient),
    } as unknown as VerdorClient;

    setVerdorClientForTests(mockClient);
    useConnectionStore.getState().applyDevicesSnapshot({
      devices: [remoteDev],
      routingPolicy: useConnectionStore.getState().routingPolicy,
      localDeviceId: null,
      activeDeviceIds: ['remote-sec'],
      maxSoftConcurrent: 6,
      maxHardConcurrent: 12,
    });

    const harness = mountHookHarness(hookBridge, Providers, {
      children: React.createElement('div'),
    });
    await flushTicks();

    expect(exportLegacyCookies).not.toHaveBeenCalled();
    expect(browserImportCookies).not.toHaveBeenCalled();
    harness.unmount();
  });

  it('路由守卫：/nodes/all/{market,settings} 重定向至首选节点；进入具体会话同步 focusedNodeId 且保留 viewScope="all"', async () => {
    const localDev = makeDevice({ deviceId: 'local-1', isLocal: true, isLocalTransport: true });
    const remoteDev = makeDevice({ deviceId: 'node-B', isLocal: false, isLocalTransport: false });

    setVerdorClientForTests({
      updatePreferences: vi.fn(async () => ({})),
      getSessionSnapshot: vi.fn(async () => ({
        session: makeSessionSummary('s1'),
        messages: [],
        latestSeq: '10',
        pendingApprovals: [],
        sessionTasks: [],
      })),
      watchSession: vi.fn(async () => ({ watching: true })),
      unwatchSession: vi.fn(async () => undefined),
      listSessions: vi.fn(async () => ({ sessions: [makeSessionSummary('s1')] })),
      forNode: vi.fn(function (this: unknown) {
        return this;
      }),
    } as unknown as VerdorClient);

    useConnectionStore.getState().applyDevicesSnapshot({
      devices: [localDev, remoteDev],
      routingPolicy: useConnectionStore.getState().routingPolicy,
      localDeviceId: 'local-1',
      activeDeviceIds: ['local-1', 'node-B'],
      maxSoftConcurrent: 6,
      maxHardConcurrent: 12,
    });
    useConnectionStore.setState({ viewScope: 'all' });

    const marketRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/all/market'] }),
    });
    await marketRouter.load();
    expect(marketRouter.state.location.pathname).toBe('/nodes/local-1/market');

    const settingsRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/all/settings'] }),
    });
    await settingsRouter.load();
    expect(settingsRouter.state.location.pathname).toBe('/nodes/local-1/settings');

    const projectsRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/all/projects'] }),
    });
    await projectsRouter.load();
    expect(projectsRouter.state.location.pathname).toBe('/nodes/all/projects');

    const sessionRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/node-B/sessions/s1'] }),
    });
    await sessionRouter.load();
    expect(sessionRouter.state.location.pathname).toBe('/nodes/node-B/sessions/s1');
    expect(useConnectionStore.getState().focusedNodeId).toBe('node-B');
    expect(useConnectionStore.getState().activeNodeId).toBe('node-B');
    expect(useConnectionStore.getState().viewScope).toBe('all');
  });

  it('单节点断连清理：resetNode(droppedNodeId) 仅释放断连设备状态，保留健康兄弟节点数据', () => {
    const sA = makeSessionSummary('sess-a');
    const sB = makeSessionSummary('sess-b');
    useSessionStore.setState({
      sessionsByNode: { 'node-A': [sA], 'node-B': [sB] },
      nodeIdBySessionId: { 'sess-a': 'node-A', 'sess-b': 'node-B' },
      sessions: [sA, sB],
    });

    useProjectStore.getState().projectNode('node-A');
    useProjectStore.setState({ registeredRepos: [makeRepo('repo-a', '/ws/a')] });
    useProjectStore.getState().projectNode('node-B');
    useProjectStore.setState({ registeredRepos: [makeRepo('repo-b', '/ws/b')] });

    const rootKey = workspaceCacheKey('/workspace/app', '');
    useWorkspaceStore.getState().projectNode('node-A');
    useWorkspaceStore.setState({ workspaceRoot: '/workspace/app', directoryCache: { [rootKey]: [] } });
    useWorkspaceStore.getState().projectNode('node-B');
    useWorkspaceStore.setState({ workspaceRoot: '/workspace/app', directoryCache: { [rootKey]: [] } });

    cleanupDisconnectedNodeStores('node-B', 1, false);

    expect(useSessionStore.getState().sessionsByNode['node-B']).toBeUndefined();
    expect(useSessionStore.getState().sessionsByNode['node-A']?.map((s) => s.sessionId)).toEqual([
      'sess-a',
    ]);
    expect(useProjectStore.getState().byNode['node-B']).toBeUndefined();
    useProjectStore.getState().projectNode('node-A');
    expect(useProjectStore.getState().registeredRepos.map((r) => r.repoId)).toEqual(['repo-a']);
    expect(useWorkspaceStore.getState().byNode['node-B']).toBeUndefined();

    const legacyReset = vi.fn();
    resetStoreForNode({ reset: legacyReset }, 'node-B', 1);
    expect(legacyReset).not.toHaveBeenCalled();
    resetStoreForNode({ reset: legacyReset }, 'node-A', 0);
    expect(legacyReset).toHaveBeenCalledTimes(1);
  });
});

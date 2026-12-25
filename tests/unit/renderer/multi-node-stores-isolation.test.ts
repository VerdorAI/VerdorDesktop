// @vitest-environment node
/**
 * Stage 3A 多设备 Store 隔离、文件片段缓存隔离、本地文件入口门控与复合会话偏好键单元测试。
 */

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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DeviceRecord, DirectoryEntry__Output, GetGitStatusResponse__Output } from '@shared/types/index';
import {
  buildFileSnippetCacheKey,
  defaultSessionFileSnippetSource,
  FileSnippetCache,
} from '@/features/link-preview/fileSnippetCache';
import { canOpenLocalFilesNow, useCanOpenLocalFiles } from '@/lib/localFileActions';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  getLocalSessionAlias,
  getSessionReadSeq,
  isSessionPinned,
  makeScopedSessionKey,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

function makeDevice(overrides: Partial<DeviceRecord> & { readonly deviceId: string }): DeviceRecord {
  return {
    deviceId: overrides.deviceId,
    daemonId: overrides.daemonId ?? overrides.deviceId,
    isLocal: overrides.isLocal ?? false,
    hostname: overrides.hostname ?? overrides.deviceId,
    alias: overrides.alias ?? '',
    colorToken: overrides.colorToken ?? 'bamboo',
    autoConnect: overrides.autoConnect ?? true,
    routePolicy: overrides.routePolicy ?? 'inherit',
    allowBrowserCookieSync: overrides.allowBrowserCookieSync ?? false,
    status: overrides.status ?? 'connected',
    mode: overrides.mode ?? (overrides.isLocal ? 'persistent' : 'remote'),
    isLocalTransport: overrides.isLocalTransport ?? Boolean(overrides.isLocal),
    activeLinkKind: overrides.activeLinkKind ?? (overrides.isLocal ? 'local_uds' : 'hub_zk_relay'),
    transportLabel: overrides.transportLabel ?? (overrides.isLocal ? '本机后台运行' : '中继安全连接'),
    endpointAddress: overrides.endpointAddress ?? `endpoint://${overrides.deviceId}`,
    latencyMs: overrides.latencyMs ?? 12,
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

function makeGitStatus(branch: string, filePath: string): GetGitStatusResponse__Output {
  return {
    isGitRepo: true,
    branch,
    headCommit: `head-${branch}`,
    dirty: true,
    ahead: 0,
    behind: 0,
    unpushedCommits: [],
    changes: [
      {
        path: filePath,
        status: 'M',
        staged: false,
        oldPath: '',
        additions: 3,
        deletions: 1,
        hasStats: true,
        isBinary: false,
        stagedAdditions: 0,
        stagedDeletions: 0,
        hasStagedStats: false,
        stagedIsBinary: false,
      },
    ],
  };
}

function makeEntry(path: string, name: string): DirectoryEntry__Output {
  return {
    path,
    name,
    isDir: false,
    isIgnored: false,
    sizeBytes: '128',
    modTimeUnixMs: '1700000000000',
    gitStatus: 'M',
  };
}

afterEach(() => {
  setSimulatedRuntimeOverride(null);
  resetVerdorClientForTests();
  useWorkspaceStore.getState().reset();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Stage 3A · 多设备 Store 隔离、文件缓存隔离、本地门控与复合偏好键', () => {
  it('WorkspaceStore：两台设备拥有相同 /workspace/app 时在 byNode 中完全隔离且切换焦点原子投影', () => {
    const wsRoot = '/workspace/app';
    const rootKey = workspaceCacheKey(wsRoot, '');

    // 先激活 node-A 并写入目录树与 Git 状态
    useWorkspaceStore.getState().projectNode('node-A');
    useWorkspaceStore.setState({
      workspaceRoot: wsRoot,
      directoryCache: { [rootKey]: [makeEntry('src/alpha.ts', 'alpha.ts')] },
      gitStatusByRoot: { [wsRoot]: makeGitStatus('feat/alpha', 'src/alpha.ts') },
    });

    // 切至 node-B 并为相同物理路径写入独立目录树与 Git 状态
    useWorkspaceStore.getState().projectNode('node-B');
    expect(useWorkspaceStore.getState().directoryCache[rootKey]).toBeUndefined();
    expect(useWorkspaceStore.getState().gitStatusByRoot[wsRoot]).toBeUndefined();

    useWorkspaceStore.setState({
      workspaceRoot: wsRoot,
      directoryCache: { [rootKey]: [makeEntry('src/beta.ts', 'beta.ts')] },
      gitStatusByRoot: { [wsRoot]: makeGitStatus('fix/beta', 'src/beta.ts') },
    });

    // 切回 node-A：完整还原 node-A 视图，未受 node-B 污染
    useWorkspaceStore.getState().projectNode('node-A');
    expect(useWorkspaceStore.getState().directoryCache[rootKey]?.[0]?.name).toBe('alpha.ts');
    expect(useWorkspaceStore.getState().gitStatusByRoot[wsRoot]?.branch).toBe('feat/alpha');

    // 再次切到 node-B 并精准清理 node-B：不得影响 node-A
    useWorkspaceStore.getState().projectNode('node-B');
    expect(useWorkspaceStore.getState().directoryCache[rootKey]?.[0]?.name).toBe('beta.ts');
    expect(useWorkspaceStore.getState().gitStatusByRoot[wsRoot]?.branch).toBe('fix/beta');

    useWorkspaceStore.getState().resetNode('node-B');
    expect(useWorkspaceStore.getState().byNode['node-B']).toBeUndefined();

    useWorkspaceStore.getState().projectNode('node-A');
    expect(useWorkspaceStore.getState().directoryCache[rootKey]?.[0]?.name).toBe('alpha.ts');
    expect(useWorkspaceStore.getState().gitStatusByRoot[wsRoot]?.branch).toBe('feat/alpha');
  });

  it('fileSnippetCache：node-A 与 node-B 相同 (workspaceRoot, filePath) 永不碰撞且经 forNode 定向拉取', async () => {
    const keyA = buildFileSnippetCacheKey('node-A', '/workspace/app', 'src/index.ts');
    const keyB = buildFileSnippetCacheKey('node-B', '/workspace/app', 'src/index.ts');
    expect(keyA).not.toBe(keyB);
    expect(keyA).toBe('node-A::/workspace/app\nsrc/index.ts');
    expect(keyB).toBe('node-B::/workspace/app\nsrc/index.ts');

    const scopedCalls: string[] = [];
    const readForNode = (nodeId: string) =>
      vi.fn(async () => ({
        textContent: `// from ${nodeId}\nexport const host = '${nodeId}';`,
        detectedMime: 'text/typescript',
        truncated: false,
        isBinary: false,
        sizeBytes: '42',
        binaryData: new Uint8Array(),
        resolvedPath: '/workspace/app/src/index.ts',
      }));

    const baseClient = {
      readWorkspaceFile: readForNode('default'),
      forNode: vi.fn((nid: string) => {
        scopedCalls.push(nid);
        return { readWorkspaceFile: readForNode(nid) } as unknown as VerdorClient;
      }),
    } as unknown as VerdorClient;
    setVerdorClientForTests(baseClient);

    const cache = new FileSnippetCache({ autoEvict: false });
    const outA = await cache.load(keyA, defaultSessionFileSnippetSource, {
      nodeId: 'node-A',
      workspaceRoot: '/workspace/app',
      filePath: 'src/index.ts',
    });
    const outB = await cache.load(keyB, defaultSessionFileSnippetSource, {
      nodeId: 'node-B',
      workspaceRoot: '/workspace/app',
      filePath: 'src/index.ts',
    });

    expect(outA.kind).toBe('ok');
    expect(outB.kind).toBe('ok');
    if (outA.kind === 'ok' && outB.kind === 'ok') {
      expect(outA.snippet.content).toContain("host = 'node-A'");
      expect(outB.snippet.content).toContain("host = 'node-B'");
    }
    expect(cache.get(keyA)?.content).toContain('node-A');
    expect(cache.get(keyB)?.content).toContain('node-B');
    expect(scopedCalls).toEqual(['node-A', 'node-B']);
  });

  it('useCanOpenLocalFiles(remoteNodeId)：即使本机同时在线，对远端设备严格返回 false', () => {
    setSimulatedRuntimeOverride('electron');
    const localDev = makeDevice({
      deviceId: 'local-1',
      isLocal: true,
      isLocalTransport: true,
      status: 'connected',
    });
    const remoteDev = makeDevice({
      deviceId: 'remote-1',
      isLocal: false,
      isLocalTransport: false,
      status: 'connected',
    });

    useConnectionStore.getState().applyDevicesSnapshot({
      devices: [localDev, remoteDev],
      routingPolicy: useConnectionStore.getState().routingPolicy,
      localDeviceId: 'local-1',
      activeDeviceIds: ['local-1', 'remote-1'],
      maxSoftConcurrent: 6,
      maxHardConcurrent: 12,
    });

    expect(canOpenLocalFilesNow('local-1')).toBe(true);
    expect(canOpenLocalFilesNow('remote-1')).toBe(false);

    const Probe: React.FC<{ readonly nodeId: string }> = ({ nodeId }) => {
      const allowed = useCanOpenLocalFiles(nodeId);
      return React.createElement('span', { 'data-allowed': String(allowed) });
    };

    expect(renderToStaticMarkup(React.createElement(Probe, { nodeId: 'local-1' }))).toContain(
      'data-allowed="true"',
    );
    expect(renderToStaticMarkup(React.createElement(Probe, { nodeId: 'remote-1' }))).toContain(
      'data-allowed="false"',
    );
  });

  it('ui.store：pinnedSessionIds / localSessionAliases / sessionReadSeq 按 ${daemonId}::${sessionId} 隔离并兼容历史裸键', () => {
    setVerdorClientForTests({
      updatePreferences: vi.fn(async () => ({})),
    } as unknown as VerdorClient);

    // 1. 预置历史单节点裸键，验证透明读取兜底
    useUiStore.setState({
      pinnedSessionIds: ['s-legacy'],
      localSessionAliases: { 's-legacy': '历史命名' },
      sessionReadSeq: { 's-legacy': 42 },
    });

    expect(isSessionPinned(useUiStore.getState().pinnedSessionIds, 'daemon-A', 's-legacy')).toBe(
      true,
    );
    expect(
      getLocalSessionAlias(useUiStore.getState().localSessionAliases, 'daemon-A', 's-legacy'),
    ).toBe('历史命名');
    expect(getSessionReadSeq(useUiStore.getState().sessionReadSeq, 'daemon-A', 's-legacy')).toBe(
      42,
    );

    // 2. 两台设备存在相同 sessionId='s-shared'，写入均落盘为复合键且彼此严格隔离
    useUiStore.getState().togglePinSession('s-shared', 'daemon-A');
    useUiStore.getState().setLocalSessionAlias('s-shared', '设备 A 标题', 'daemon-A');
    useUiStore.getState().setLocalSessionAlias('s-shared', '设备 B 标题', 'daemon-B');
    useUiStore.getState().markSessionRead('s-shared', 15, 'daemon-A');
    useUiStore.getState().markSessionRead('s-shared', 88, 'daemon-B');

    const ui = useUiStore.getState();
    expect(ui.pinnedSessionIds).toContain(makeScopedSessionKey('daemon-A', 's-shared'));
    expect(isSessionPinned(ui.pinnedSessionIds, 'daemon-A', 's-shared')).toBe(true);
    expect(isSessionPinned(ui.pinnedSessionIds, 'daemon-B', 's-shared')).toBe(false);

    expect(getLocalSessionAlias(ui.localSessionAliases, 'daemon-A', 's-shared')).toBe('设备 A 标题');
    expect(getLocalSessionAlias(ui.localSessionAliases, 'daemon-B', 's-shared')).toBe('设备 B 标题');

    expect(getSessionReadSeq(ui.sessionReadSeq, 'daemon-A', 's-shared')).toBe(15);
    expect(getSessionReadSeq(ui.sessionReadSeq, 'daemon-B', 's-shared')).toBe(88);
  });
});

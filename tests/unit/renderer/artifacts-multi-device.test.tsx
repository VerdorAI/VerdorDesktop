// @vitest-environment node
/**
 * 幽篁「产物」多设备分桶存储、定向 RPC 路由、`resetNode` 隔离与全局画布/侧栏聚合单测（`plan/0086` Stage 4A · `design/0082 §7.2`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (inner: unknown) => createLive(inner as never);
    }
    const store = actual.create(initializer as never);
    const useLive = (sel?: (s: unknown) => unknown) =>
      sel ? sel(store.getState()) : store.getState();
    return Object.assign(useLive, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

const routerState = vi.hoisted(() => ({
  pathname: '/nodes/all/artifacts',
  search: {} as Record<string, unknown>,
  navigate: vi.fn(async () => {}),
}));

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
  return {
    ...actual,
    useLocation: () => ({ pathname: routerState.pathname, search: routerState.search }),
    useNavigate: () => routerState.navigate,
    useRouter: () => ({ navigate: routerState.navigate }),
  };
});

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-mock-popover': 'true' }, children),
  PopoverTrigger: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('button', rest, children as React.ReactNode),
  PopoverContent: ({ children, sideOffset: _s, align: _a, ...rest }: Record<string, unknown>) =>
    React.createElement('div', rest, children as React.ReactNode),
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-mock-dialog': 'true' }, children) : null,
  DialogContent: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('div', rest, children as React.ReactNode),
  DialogHeader: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('p', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
}));

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { ArtifactSummaryDto, CommentThreadDto } from '@shared/types/artifact';
import type { DeviceRecord } from '@shared/types/index';
import { ArtifactsCanvas } from '@/features/artifacts/ArtifactsCanvas';
import { ArtifactsSidebarPanel } from '@/features/artifacts/ArtifactsSidebarPanel';
import { ArtifactTargetDeviceSelector } from '@/features/right-side/artifacts/artifactDeviceHelpers';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

function makeDevice(
  deviceId: string,
  alias: string,
  colorToken: DeviceRecord['colorToken'],
  isLocal: boolean,
): DeviceRecord {
  return {
    deviceId,
    daemonId: deviceId,
    isLocal,
    hostname: `${alias}.local`,
    osArch: 'darwin/arm64',
    alias,
    colorToken,
    autoConnect: true,
    routePolicy: 'inherit',
    allowBrowserCookieSync: false,
    status: 'connected',
    mode: isLocal ? 'persistent' : 'remote',
    isLocalTransport: isLocal,
    activeLinkKind: isLocal ? 'local_uds' : 'lan',
    transportLabel: isLocal ? '本机' : '局域网直连',
    endpointAddress: isLocal ? 'uds://local' : '192.168.1.30:50051',
    latencyMs: isLocal ? 0 : 9,
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: 1_760_000_000_000,
    lastSeenUnixMs: 1_760_000_000_000,
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [],
    directAuthReady: true,
    handshake: {
      daemonId: deviceId,
      daemonVersion: '0.2.0',
      protocolVersion: 1,
      daemonOs: 'darwin',
      daemonArch: 'arm64',
      hostname: `${alias}.local`,
      capabilities: ['artifacts.v1'],
      daemonEpoch: '1',
      ephemeral: false,
      releaseChannel: 'beta',
      installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
      updatable: false,
      updateBlockedReason: '',
      remoteUpdateAllowed: false,
      activeTurnCount: 0,
      runningTaskCount: 0,
      homeDir: '',
    },
    harnesses: [],
  };
}

function makeArtifact(
  artifactId: string,
  title: string,
  daemonId: string,
  overrides: Partial<ArtifactSummaryDto> = {},
): ArtifactSummaryDto {
  return {
    artifactId,
    daemonId,
    projectId: '',
    creatorSessionId: `sess-${artifactId}`,
    latestSessionId: `sess-${artifactId}`,
    typeName: 'document',
    providerPluginId: '',
    title,
    headVersion: 2,
    seenVersion: 2,
    openCommentCount: 0,
    unsentCommentCount: 0,
    activeHold: null,
    linkedMountId: '',
    linkedRelativePath: '',
    createdUnixMs: 1_760_000_000_000,
    updatedUnixMs: 1_760_000_000_000,
    deletedUnixMs: 0,
    ...overrides,
  };
}

function seedTwoArtifactDevices(): [DeviceRecord, DeviceRecord] {
  const devA = makeDevice('node-A', '本机 Mac', 'bamboo', true);
  const devB = makeDevice('node-B', '炼丹炉 4090', 'wisteria', false);
  useConnectionStore.setState({
    devices: [devA, devB],
    devicesById: { 'node-A': devA, 'node-B': devB },
    localDeviceId: 'node-A',
    viewScope: 'all',
    focusedNodeId: 'node-A',
    activeNodeId: 'node-A',
  });
  return [devA, devB];
}

function makeMockArtifactApi(item: ArtifactSummaryDto, nodeId: string) {
  const thread: CommentThreadDto = {
    threadId: `th-${item.artifactId}`,
    targetKind: 'ARTIFACT',
    targetId: item.artifactId,
    creatorSessionId: item.creatorSessionId,
    sentSessionId: '',
    sentUnixMs: 0,
    status: 'OPEN',
    resolvedUnixMs: 0,
    anchor: {
      artifactId: item.artifactId,
      version: 2,
      path: 'document.md',
      blockIndex: 1,
      blockTextHash: 'b1',
      quoteText: '摘录',
      offset: 0,
      elementTag: 'p',
      missing: false,
      mountId: '',
      relativePath: 'document.md',
      contentSha256: '',
      anchorKind: 'paragraph',
      startLine: 0,
      endLine: 0,
      startBlock: 1,
      endBlock: 1,
    },
    entries: [],
    createdUnixMs: 1,
    updatedUnixMs: 1,
  };
  return {
    listArtifacts: vi.fn(async () => ({ artifacts: [item], nextCursor: '' })),
    listArtifactTypes: vi.fn(async () => ({ types: [] })),
    watchArtifactEvents: vi.fn(async () => ({ watching: true })),
    getArtifact: vi.fn(async () => ({ artifact: item, latestVersion: null })),
    listArtifactVersions: vi.fn(async () => ({ versions: [] })),
    getArtifactDiff: vi.fn(async () => ({
      artifactId: item.artifactId,
      fromVersion: 1,
      toVersion: 2,
      entries: [],
    })),
    renameArtifact: vi.fn(async (req: { artifactId: string; title: string }) => ({
      ...item,
      title: req.title,
    })),
    deleteArtifact: vi.fn(async () => ({ ...item, deletedUnixMs: 1_760_000_500_000 })),
    restoreDeletedArtifact: vi.fn(async () => ({ ...item, deletedUnixMs: 0 })),
    createCommentThread: vi.fn(async () => thread),
    buildPreviewUrl: vi.fn(async (req: { artifactId: string; version: number; nodeId?: string; daemonId?: string }) => ({
      previewUrl: `verdor-artifact://${req.nodeId ?? nodeId}-${req.artifactId}/index.html`,
      originHash: `hash-${req.daemonId ?? nodeId}`,
    })),
    createArtifact: vi.fn(async (req: { title: string; typeName: string }) => ({
      artifact: makeArtifact(`created-${nodeId}`, req.title, nodeId, { typeName: req.typeName }),
      versionMeta: null,
      files: [],
    })),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  routerState.pathname = '/nodes/all/artifacts';
  routerState.search = {};
  routerState.navigate.mockReset();
  resetVerdorClientForTests();
  useArtifactStore.getState().reset();
  useSessionStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('useArtifactStore 多设备分桶、定向路由、事件隔离与 resetNode', () => {
  it('loadForNode 分桶聚合、全部操作定向至属主节点、buildPreviewUrl 携带 nodeId/daemonId 并精准 resetNode', async () => {
    seedTwoArtifactDevices();

    const artA = makeArtifact('art-a', '本机方案书', 'node-A', { updatedUnixMs: 1_000_000 });
    const artB = makeArtifact('art-b', '远端实验报告', 'node-B', { updatedUnixMs: 2_000_000 });

    const apiA = makeMockArtifactApi(artA, 'node-A');
    const apiB = makeMockArtifactApi(artB, 'node-B');

    setVerdorClientForTests({
      forNode: vi.fn((nodeId: string) => ({ artifact: nodeId === 'node-B' ? apiB : apiA })),
    } as unknown as VerdorClient);

    await Promise.all([
      useArtifactStore.getState().loadForNode('node-A'),
      useArtifactStore.getState().loadForNode('node-B'),
    ]);

    const allItems = useArtifactStore.getState().getArtifactsForScope('all');
    expect(allItems.map((a) => `${a.nodeId}:${a.artifactId}`)).toEqual([
      'node-B:art-b',
      'node-A:art-a',
    ]);
    expect(
      useArtifactStore.getState().getArtifactsForScope('node-B').map((a) => a.artifactId),
    ).toEqual(['art-b']);

    // 所有产物读写、Diff、评论与预览 URL 均严格派发至归属设备 node-B，绝不触碰 node-A
    await useArtifactStore.getState().renameArtifact({ artifactId: 'art-b', title: '远端终稿' });
    await useArtifactStore.getState().loadArtifactDiff('art-b', 1, 2);
    await useArtifactStore.getState().createCommentThread(
      { targetKind: 'ARTIFACT', targetId: 'art-b', body: '核对指标', anchor: { anchorKind: 'paragraph', blockIndex: 1, blockTextHash: 'b1' } },
      'node-B',
    );
    const preview = await useArtifactStore
      .getState()
      .buildPreviewUrl({ artifactId: 'art-b', version: 2 });

    expect(apiB.renameArtifact).toHaveBeenCalledTimes(1);
    expect(apiA.renameArtifact).not.toHaveBeenCalled();
    expect(apiB.getArtifactDiff).toHaveBeenCalledTimes(1);
    expect(apiA.getArtifactDiff).not.toHaveBeenCalled();
    expect(apiB.createCommentThread).toHaveBeenCalledTimes(1);
    expect(apiA.createCommentThread).not.toHaveBeenCalled();
    expect(apiB.buildPreviewUrl).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: 'art-b', nodeId: 'node-B', daemonId: 'node-B' }),
    );
    expect(preview?.originHash).toBe('hash-node-B');

    // 新建产物显式指定 node-B 时路由至 apiB
    const created = await useArtifactStore.getState().createArtifact(
      { title: '远端新建笔记', typeName: 'document', files: [{ path: 'document.md', inlineContent: '# hi' }] },
      'node-B',
    );
    expect(created?.artifact?.artifactId).toBe('created-node-B');
    expect(apiB.createArtifact).toHaveBeenCalledTimes(1);
    expect(apiA.createArtifact).not.toHaveBeenCalled();

    // 事件按 frame.nodeId 精准落桶，不串写其他设备
    useArtifactStore.getState().applyArtifactEvent({
      nodeId: 'node-B',
      eventSeq: 1,
      timestampUnixMs: 10,
      event: 'writing',
      versionChanged: null,
      holdChanged: null,
      commentChanged: null,
      writing: {
        artifactId: 'art-b',
        sessionId: 'sess-art-b',
        turnId: 'turn-1',
        callId: 'call-1',
        path: 'document.md',
        live: true,
        place: '第 2 节',
        timestampUnixMs: 10,
      },
    });
    expect(useArtifactStore.getState().byNode['node-B']?.writingByArtifactId['art-b']?.live).toBe(true);
    expect(useArtifactStore.getState().byNode['node-A']?.writingByArtifactId['art-b']).toBeUndefined();

    // 选中 node-B 产物后执行 resetNode('node-B')：清理 node-B 与选中态，node-A 完整保留
    useArtifactStore.getState().selectArtifact('art-b', null, 'node-B');
    useArtifactStore.getState().resetNode('node-B');
    expect(useArtifactStore.getState().byNode['node-B']).toBeUndefined();
    expect(useArtifactStore.getState().selectedArtifactId).toBeNull();
    expect(useArtifactStore.getState().byNode['node-A']?.artifacts).toHaveLength(1);
  });
});

describe('ArtifactsCanvas 与 ArtifactsSidebarPanel「全部设备」混排与目标设备选择渲染', () => {
  it('all 视角画布挂载双模式设备胶囊、新建入口与详情设备徽标，侧栏同时混排双设备产物与设备微标', async () => {
    const [devA, devB] = seedTwoArtifactDevices();
    const artA = makeArtifact('art-a', '本机周报', 'node-A', { updatedUnixMs: 1_000_000 });
    const artB = makeArtifact('art-b', '远端训练日志', 'node-B', { updatedUnixMs: 2_000_000 });

    const apiA = makeMockArtifactApi(artA, 'node-A');
    const apiB = makeMockArtifactApi(artB, 'node-B');
    setVerdorClientForTests({
      forNode: vi.fn((nodeId: string) => ({ artifact: nodeId === 'node-B' ? apiB : apiA })),
    } as unknown as VerdorClient);

    await Promise.all([
      useArtifactStore.getState().loadForNode('node-A'),
      useArtifactStore.getState().loadForNode('node-B'),
    ]);
    useArtifactStore.getState().selectArtifact('art-b', null, 'node-B');

    const canvasHtml = renderToStaticMarkup(React.createElement(ArtifactsCanvas));
    expect(canvasHtml).toContain('data-slot="settings-device-scope-pill"');
    expect(canvasHtml).toContain('data-mode="scope"');
    expect(canvasHtml).toContain('data-slot="artifacts-topbar-create-btn"');
    expect(canvasHtml).toContain('data-slot="artifacts-detail-device-badge"');
    expect(canvasHtml).toContain('炼丹炉 4090');

    const sidebarHtml = renderToStaticMarkup(React.createElement(ArtifactsSidebarPanel));
    expect(sidebarHtml).toContain('本机周报');
    expect(sidebarHtml).toContain('远端训练日志');
    expect(sidebarHtml).toContain('data-slot="artifacts-sidebar-device-badge"');
    expect(sidebarHtml).toContain('本机 Mac');
    expect(sidebarHtml).toContain('炼丹炉 4090');

    const selectorHtml = renderToStaticMarkup(
      React.createElement(ArtifactTargetDeviceSelector, {
        devices: [devA, devB],
        value: 'node-B',
        onChange: () => {},
        label: '创建于设备',
      }),
    );
    expect(selectorHtml).toContain('data-slot="create-artifact-target-device"');
    expect(selectorHtml).toContain('aria-checked="true"');
  });
});

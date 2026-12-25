// @vitest-environment node
/**
 * 幽篁「项目」画板与 `workspace-canvas.store` 多设备隔离、归一化标签聚合与虚拟工作区单机边界单测（`plan/0086` Stage 4A · `design/0082 §7.2`）。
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

vi.mock('@/platform/runtime', async () => {
  const actual = await vi.importActual<typeof import('@/platform/runtime')>('@/platform/runtime');
  return {
    ...actual,
    getPlatformCapabilities: () => ({
      ...actual.getPlatformCapabilities(),
      runtime: 'electron' as const,
      canOpenLocalPath: true,
    }),
  };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
  return {
    ...actual,
    useNavigate: () => vi.fn(async () => {}),
    useRouter: () => ({ navigate: vi.fn(async () => {}) }),
  };
});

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
import type {
  DeviceRecord,
  RegisteredRepo__Output,
  SessionTagDefinition__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import {
  aggregateCrossDeviceTags,
  collectScopedProjectsData,
  makeNormalizedTagKey,
  repoRefsMatchNormalizedTagKey,
} from '@/features/projects/projectDeviceHelpers';
import { CreateWorkspaceDialog } from '@/features/projects/WorkspaceModals';
import { canOpenLocalFilesNow } from '@/lib/localFileActions';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import {
  lookupCanvasRepoGit,
  lookupCanvasRepoWorktrees,
  lookupSelectedWorkdir,
  makeCanvasRepoKey,
  useWorkspaceCanvasStore,
} from '@/stores/workspace-canvas.store';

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
    endpointAddress: isLocal ? 'uds://local' : '192.168.1.25:50051',
    latencyMs: isLocal ? 0 : 8,
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: 1_760_000_000_000,
    lastSeenUnixMs: 1_760_000_000_000,
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [],
    directAuthReady: true,
    handshake: null,
    harnesses: [],
  };
}

function makeRepo(
  repoId: string,
  displayName: string,
  originRootPath: string,
  tagRefs: RegisteredRepo__Output['tagRefs'] = [],
): RegisteredRepo__Output {
  return {
    repoId,
    displayName,
    originRootPath,
    description: '',
    tags: tagRefs.map((r) => r.name),
    tagRefs,
    createdUnixMs: '1760000000000',
    updatedUnixMs: '1760000000000',
    existsOnDisk: true,
    gitAvailable: true,
    pinned: false,
    icon: '',
  } as unknown as RegisteredRepo__Output;
}

function makePreset(
  workspaceId: string,
  name: string,
  repoIds: string[],
): WorkspacePreset__Output {
  return {
    workspaceId,
    name,
    description: '',
    repoIds,
    revision: '1',
    createdUnixMs: '1760000000000',
    updatedUnixMs: '1760000000000',
    pinned: false,
  } as unknown as WorkspacePreset__Output;
}

function seedTwoConnectedDevices(): [DeviceRecord, DeviceRecord] {
  const devA = makeDevice('node-A', '本机 Mac', 'bamboo', true);
  const devB = makeDevice('node-B', '工作室主机', 'lapis', false);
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

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useWorkspaceCanvasStore.getState().reset();
  useProjectStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('useWorkspaceCanvasStore 多设备同路径隔离、定向路由与 resetNode', () => {
  it('两台设备存在相同物理路径 /workspace/app 时严格按 nodeId::path 隔离，互不覆写且支持精准 resetNode', async () => {
    seedTwoConnectedDevices();

    const makeClient = (branch: string, changeCount: number, wtPath: string) => ({
      getGitStatus: vi.fn(async () => ({
        branch,
        isGitRepo: true,
        changes: Array.from({ length: changeCount }, (_, idx) => ({
          path: `src/f${idx}.ts`,
          status: 'M',
          staged: false,
        })),
      })),
      listWorktrees: vi.fn(async () => ({
        worktrees: [{ path: wtPath, branch, isMain: true, isDirty: changeCount > 0 }],
      })),
      createWorktree: vi.fn(async ({ branch: newBranch }: { branch: string }) => ({
        path: `${wtPath}-${newBranch}`,
        branch: newBranch,
        isMain: false,
        isDirty: false,
      })),
    });

    const clientA = makeClient('feat/local-a', 2, '/workspace/app');
    const clientB = makeClient('main', 0, '/workspace/app');

    setVerdorClientForTests({
      forNode: vi.fn((nodeId: string) => (nodeId === 'node-B' ? clientB : clientA)),
    } as unknown as VerdorClient);

    await useWorkspaceCanvasStore
      .getState()
      .refreshRepoPaths(['/workspace/app'], { force: true, nodeId: 'node-A' });
    await useWorkspaceCanvasStore
      .getState()
      .refreshRepoPaths(['/workspace/app'], { force: true, nodeId: 'node-B' });

    useWorkspaceCanvasStore.getState().setSelectedWorkdir('ws-a', 'repo-a', '/workspace/app', 'node-A');
    useWorkspaceCanvasStore.getState().setSelectedWorkdir('ws-b', 'repo-b', '/workspace/app', 'node-B');

    const stateAfterLoad = useWorkspaceCanvasStore.getState();
    expect(lookupCanvasRepoGit(stateAfterLoad.repoGitByPath, 'node-A', '/workspace/app')?.status?.branch).toBe(
      'feat/local-a',
    );
    expect(lookupCanvasRepoGit(stateAfterLoad.repoGitByPath, 'node-B', '/workspace/app')?.status?.branch).toBe(
      'main',
    );
    expect(stateAfterLoad.repoGitByPath[makeCanvasRepoKey('node-A', '/workspace/app')]).toBeDefined();
    expect(stateAfterLoad.repoGitByPath[makeCanvasRepoKey('node-B', '/workspace/app')]).toBeDefined();

    // 切活跃节点绝不清空其他在线节点的画板缓存
    useConnectionStore.setState({ activeNodeId: 'node-B', focusedNodeId: 'node-B' });
    expect(
      lookupCanvasRepoGit(useWorkspaceCanvasStore.getState().repoGitByPath, 'node-A', '/workspace/app')
        ?.status?.branch,
    ).toBe('feat/local-a');

    // createWorktreeForRepo 严格定向至目标设备 node-B，不触碰 node-A
    const created = await useWorkspaceCanvasStore
      .getState()
      .createWorktreeForRepo('/workspace/app', 'feat/remote-wt', undefined, 'node-B');
    expect(created.path).toBe('/workspace/app-feat/remote-wt');
    expect(clientB.createWorktree).toHaveBeenCalledTimes(1);
    expect(clientA.createWorktree).not.toHaveBeenCalled();

    // resetNode('node-B') 仅清理 node-B 缓存与选中目录，node-A 完整保留
    useWorkspaceCanvasStore.getState().resetNode('node-B');
    const stateAfterReset = useWorkspaceCanvasStore.getState();
    expect(
      lookupCanvasRepoGit(stateAfterReset.repoGitByPath, 'node-A', '/workspace/app')?.status?.branch,
    ).toBe('feat/local-a');
    expect(lookupCanvasRepoGit(stateAfterReset.repoGitByPath, 'node-B', '/workspace/app')).toBeUndefined();
    expect(lookupCanvasRepoWorktrees(stateAfterReset.repoWorktreesByPath, 'node-B', '/workspace/app')).toBeUndefined();
    expect(lookupSelectedWorkdir(stateAfterReset.selectedWorkdirByKey, 'ws-a', 'repo-a', 'node-A')).toBe(
      '/workspace/app',
    );
    expect(lookupSelectedWorkdir(stateAfterReset.selectedWorkdirByKey, 'ws-b', 'repo-b', 'node-B')).toBeUndefined();
  });
});

describe('项目多设备聚合、归一化标签合并、远端本地文件门控与虚拟工作区单机边界', () => {
  it('all 视角跨设备聚合项目与工作区，按归一化标签名合并，且远端项目禁用本机 Finder 打开', () => {
    const [devA, devB] = seedTwoConnectedDevices();

    const repoA = makeRepo('repo-a', 'Web Frontend', '/work/frontend', [
      { tagId: 'tag-a-1', name: 'Frontend', icon: 'globe', colorToken: 'lapis' },
    ]);
    const repoB = makeRepo('repo-b', 'Admin Portal', '/srv/admin', [
      { tagId: 'tag-b-1', name: ' frontend ', icon: 'code', colorToken: 'bamboo' },
    ]);
    const wsA = makePreset('ws-a', '本机工作区', ['repo-a']);
    const wsB = makePreset('ws-b', '远端工作区', ['repo-b']);

    const byNode = {
      'node-A': {
        workspacePresets: [wsA],
        registeredRepos: [repoA],
        projectsById: {},
        projectOrder: [],
        loaded: true,
        unsupported: false,
      },
      'node-B': {
        workspacePresets: [wsB],
        registeredRepos: [repoB],
        projectsById: {},
        projectOrder: [],
        loaded: true,
        unsupported: false,
      },
    };

    const allSnapshot = collectScopedProjectsData({
      effectiveScope: 'all',
      devices: [devA, devB],
      fallbackNodeId: 'node-A',
      projectActiveNodeId: 'node-A',
      byNode: byNode as unknown as Parameters<typeof collectScopedProjectsData>[0]['byNode'],
      topLevelRepos: [repoA],
      topLevelPresets: [wsA],
      topLevelProjectsById: {},
    });
    expect(allSnapshot.scopedRepos.map((e) => `${e.nodeId}:${e.repo.repoId}`)).toEqual([
      'node-A:repo-a',
      'node-B:repo-b',
    ]);
    expect(allSnapshot.scopedPresets.map((e) => `${e.nodeId}:${e.preset.workspaceId}`)).toEqual([
      'node-A:ws-a',
      'node-B:ws-b',
    ]);

    const singleSnapshot = collectScopedProjectsData({
      effectiveScope: 'node-B',
      devices: [devA, devB],
      fallbackNodeId: 'node-A',
      projectActiveNodeId: 'node-A',
      byNode: byNode as unknown as Parameters<typeof collectScopedProjectsData>[0]['byNode'],
      topLevelRepos: [repoA],
      topLevelPresets: [wsA],
      topLevelProjectsById: {},
    });
    expect(singleSnapshot.scopedRepos.map((e) => e.repo.repoId)).toEqual(['repo-b']);

    // 归一化标签名合并（"Frontend" 与 " frontend " 合并为一条 norm:frontend）
    const tagDefsByNode: Record<string, SessionTagDefinition__Output[]> = {
      'node-A': [
        { tagId: 'tag-a-1', name: 'Frontend', icon: 'globe', colorToken: 'lapis' } as SessionTagDefinition__Output,
      ],
      'node-B': [
        { tagId: 'tag-b-1', name: ' frontend ', icon: 'code', colorToken: 'bamboo' } as SessionTagDefinition__Output,
      ],
    };
    const aggregated = aggregateCrossDeviceTags({
      scopedRepos: allSnapshot.scopedRepos,
      tagDefsByNode,
    });
    expect(aggregated).toHaveLength(1);
    expect(aggregated[0]!.key).toBe(makeNormalizedTagKey('frontend'));
    expect(aggregated[0]!.repoCount).toBe(2);
    expect(aggregated[0]!.deviceIds).toEqual(['node-A', 'node-B']);
    expect(repoRefsMatchNormalizedTagKey(repoB.tagRefs ?? [], aggregated[0]!.key)).toBe(true);

    // 远端项目严禁暴露本机 Finder 能力（即使本机在线）
    expect(canOpenLocalFilesNow('node-A')).toBe(true);
    expect(canOpenLocalFilesNow('node-B')).toBe(false);
  });

  it('CreateWorkspaceDialog 严格锁定单设备仓库列表，绝不混入其他设备项目', () => {
    seedTwoConnectedDevices();
    const repoA = makeRepo('repo-a', '本机独有仓库', '/local/a');
    const repoB = makeRepo('repo-b', '远端独有仓库', '/remote/b');

    const html = renderToStaticMarkup(
      React.createElement(CreateWorkspaceDialog, {
        open: true,
        onOpenChange: () => {},
        registeredRepos: [repoA, repoB],
        reposByNode: {
          'node-A': [repoA],
          'node-B': [repoB],
        },
        targetNodeId: 'node-B',
        onSubmit: async () => {},
      }),
    );

    expect(html).toContain('data-slot="workspace-target-device-selector"');
    expect(html).toContain('data-slot="workspace-single-device-notice"');
    expect(html).toContain('远端独有仓库');
    expect(html).not.toContain('本机独有仓库');
  });
});

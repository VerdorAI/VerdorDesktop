import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import { isRightSideRouteVisible } from '@/app/layout/WorkbenchShell';
import { createVerdorRouter, validateProjectsSearch } from '@/app/routes';
import { ProjectsCanvas, WorkspaceSidebarPanel } from '@/features/projects';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';

// SSR 测试按客户端方式读取 Zustand 的当前快照（避免 React 19 getServerSnapshot 退回初始空状态）。
const { createClientSnapshotHook } = vi.hoisted(() => ({
  createClientSnapshotHook<TState>(store: { getState: () => TState }) {
    return Object.assign(
      (select?: (s: TState) => unknown) =>
        typeof select === 'function' ? select(store.getState()) : store.getState(),
      store,
    );
  },
}));

vi.mock('@/stores/connection.store', async (original) => {
  const mod = await original<typeof import('@/stores/connection.store')>();
  return { ...mod, useConnectionStore: createClientSnapshotHook(mod.useConnectionStore) };
});
vi.mock('@/stores/project.store', async (original) => {
  const mod = await original<typeof import('@/stores/project.store')>();
  return { ...mod, useProjectStore: createClientSnapshotHook(mod.useProjectStore) };
});
vi.mock('@/stores/session.store', async (original) => {
  const mod = await original<typeof import('@/stores/session.store')>();
  return { ...mod, useSessionStore: createClientSnapshotHook(mod.useSessionStore) };
});
vi.mock('@/stores/ui.store', async (original) => {
  const mod = await original<typeof import('@/stores/ui.store')>();
  return { ...mod, useUiStore: createClientSnapshotHook(mod.useUiStore) };
});
vi.mock('@/stores/workspace-canvas.store', async (original) => {
  const mod = await original<typeof import('@/stores/workspace-canvas.store')>();
  return { ...mod, useWorkspaceCanvasStore: createClientSnapshotHook(mod.useWorkspaceCanvasStore) };
});

// ==============================
// 私有测试夹具
// ==============================

function makeRepo(overrides: Partial<RegisteredRepo__Output> = {}): RegisteredRepo__Output {
  return {
    repoId: 'repo-desktop',
    displayName: 'VerdorDesktop',
    originRootPath: '/work/verdor-desktop',
    description: '桌面前端',
    tags: [],
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    revision: '1',
    ...overrides,
  };
}

function makeWorkspace(overrides: Partial<WorkspacePreset__Output> = {}): WorkspacePreset__Output {
  return {
    workspaceId: 'ws-pinned',
    name: '核心联调工作区',
    description: '桌面端与守护进程联调',
    pinned: true,
    repoIds: ['repo-desktop', 'repo-daemon'],
    revision: '1',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    ...overrides,
  };
}

function seedConnectedProjectStores(): void {
  const desktopRepo = makeRepo({
    repoId: 'repo-desktop',
    displayName: 'VerdorDesktop',
    originRootPath: '/work/verdor-desktop',
  });
  const daemonRepo = makeRepo({
    repoId: 'repo-daemon',
    displayName: 'VerdorDaemon',
    originRootPath: '/work/verdor-daemon',
  });

  useConnectionStore.setState((prev) => ({
    ...prev,
    activeNodeId: 'default',
    connection: {
      ...prev.connection,
      status: 'connected',
    },
    nodes: [
      {
        nodeId: 'default',
        label: '本机节点',
        mode: 'ephemeral',
        transportLabel: 'UDS',
        endpointAddress: '',
        status: 'connected',
        connectedAtUnixMs: 1000,
      },
    ],
  }));

  useProjectStore.setState({
    registeredRepos: [desktopRepo, daemonRepo],
    workspacePresets: [
      makeWorkspace({
        workspaceId: 'ws-pinned',
        name: '置顶联调',
        pinned: true,
        repoIds: ['repo-desktop', 'repo-daemon'],
      }),
      makeWorkspace({
        workspaceId: 'ws-active',
        name: '日常迭代',
        pinned: false,
        repoIds: ['repo-desktop'],
      }),
      makeWorkspace({
        workspaceId: 'ws-draft',
        name: '空草稿空间',
        pinned: false,
        repoIds: [],
      }),
    ],
    projectsById: {},
  });
  useSessionStore.setState({ sessions: [], activeSessionId: null, pendingApprovalBySession: {} });
  useWorkspaceCanvasStore.setState(useWorkspaceCanvasStore.getInitialState(), true);
}

async function createRouterAt(initialPath: string) {
  const router = createVerdorRouter(undefined, {
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });
  await router.load();
  return router;
}

afterEach(() => {
  vi.restoreAllMocks();
  useConnectionStore.setState(useConnectionStore.getInitialState(), true);
  useProjectStore.setState(useProjectStore.getInitialState(), true);
  useSessionStore.setState(useSessionStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
  useWorkspaceCanvasStore.setState(useWorkspaceCanvasStore.getInitialState(), true);
});

// ==============================
// 套件断言
// ==============================

describe('项目管理画板与原地直聊（plan/0073 Wave 4）', () => {
  it('validateProjectsSearch 仅保留白名单与合法长度参数并剔除非法值', () => {
    const overlong = 'a'.repeat(129);
    expect(
      validateProjectsSearch({
        ws: '  ws-core  ',
        repo: 'repo-1',
        tab: 'board',
        mode: 'chat',
        session: 'sess-42',
        evil: 'drop-me',
      }),
    ).toEqual({
      ws: 'ws-core',
      repo: 'repo-1',
      tab: 'board',
      mode: 'chat',
      session: 'sess-42',
    });

    expect(
      validateProjectsSearch({
        ws: overlong,
        repo: '   ',
        tab: 'invalid',
        mode: 'inspector',
        session: overlong,
      }),
    ).toEqual({});
  });

  it('项目管理路由严禁挂载 RightSide', () => {
    expect(isRightSideRouteVisible('/nodes/default/projects', false)).toBe(false);
  });

  it('ProjectsCanvas 渲染顶栏 Beta 徽标、工作区标题与内部左侧项目列', async () => {
    seedConnectedProjectStores();
    const router = await createRouterAt('/nodes/default/projects?ws=ws-pinned');
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <ProjectsCanvas />
      </RouterContextProvider>,
    );

    expect(html).toMatch(/data-slot="projects-beta-label"[^>]*>Beta</);
    expect(html).toContain('置顶联调');
    expect(html).toContain('data-slot="projects-inner-list"');
    expect(html).toContain('data-slot="projects-inner-overview-row"');
    expect(html).toContain('总览');
    expect(html).toContain('data-slot="projects-inner-repo-row"');
    expect(html).toContain('VerdorDesktop');
    expect(html).toContain('VerdorDaemon');
  });

  it('ProjectsCanvas 在 mode=chat 时原地挂载直聊舱与「本次带入」胶囊且零 RightSide 元素', async () => {
    seedConnectedProjectStores();
    const router = await createRouterAt('/nodes/default/projects?ws=ws-pinned&mode=chat');
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <ProjectsCanvas />
      </RouterContextProvider>,
    );

    expect(html).toContain('data-slot="workspace-inline-chat-pane"');
    expect(html).toContain('data-slot="workspace-chat-back-btn"');
    expect(html).toContain('返回');
    expect(html).toContain('data-slot="workspace-chat-scope-strip"');
    expect(html).toContain('本次带入');
    expect(html).toContain('data-slot="workspace-chat-scope-btn"');
    expect(html).not.toMatch(/data-slot="right-side|floating-board|inspector-panel"/);
  });

  it('WorkspaceSidebarPanel 渲染已置顶、全部工作区与草稿三组及新建按钮', async () => {
    seedConnectedProjectStores();
    const router = await createRouterAt('/nodes/default/projects?ws=ws-pinned');
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <WorkspaceSidebarPanel integrated />
      </RouterContextProvider>,
    );

    expect(html).toContain('data-slot="workspace-new-btn"');
    expect(html).toContain('已置顶');
    expect(html).toContain('置顶联调');
    expect(html).toContain('全部工作区');
    expect(html).toContain('日常迭代');
    expect(html).toContain('草稿');
    expect(html).toContain('空草稿空间');
  });
});

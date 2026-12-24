/**
 * `[Test]` 「项目」板块双置顶入口、统一标签胶囊、总览专属外链与旧服务兼容单测（`design/0082`、`plan/0086`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  RegisteredRepo__Output,
  SessionTagDefinition__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { createVerdorRouter, validateProjectsSearch } from '@/app/routes';
import { UnifiedTagPicker } from '@/components/ui/unified-tag-picker';
import { ProjectsLibraryView } from '@/features/projects/ProjectsLibraryView';
import { WorkspaceOverviewView } from '@/features/projects/WorkspaceOverviewView';
import { WorkspaceSidebarPanel } from '@/features/projects/WorkspaceSidebarPanel';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { resolveRepoTags, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';

const GLOBAL_TAGS: SessionTagDefinition__Output[] = [
  {
    tagId: 'tag-desktop',
    name: '桌面端',
    icon: 'laptop',
    colorToken: 'lapis',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    sessionCount: 3,
    repoCount: 1,
  },
  {
    tagId: 'tag-core',
    name: '核心后端',
    icon: 'server',
    colorToken: 'bamboo',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    sessionCount: 1,
    repoCount: 1,
  },
];

const MODERN_REPO: RegisteredRepo__Output = {
  repoId: 'repo-desktop',
  displayName: 'VerdorDesktop',
  originRootPath: '/Users/demo/VerdorAI/VerdorDesktop',
  description: '桌面客户端',
  tags: ['桌面端'],
  tagRefs: [{ tagId: 'tag-desktop', name: '桌面端', icon: 'laptop', colorToken: 'lapis' }],
  revision: '3',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
  gitMeta: {
    isGitRepo: true,
    hostKind: 'github',
    remoteOwner: 'VerdorAI',
    remoteRepo: 'VerdorDesktop',
    remoteWebUrl: 'https://github.com/VerdorAI/VerdorDesktop',
    currentBranch: 'main',
  },
};

const LEGACY_REPO: RegisteredRepo__Output = {
  repoId: 'repo-daemon',
  displayName: 'VerdorDaemon',
  originRootPath: '/Users/demo/VerdorAI/VerdorDaemon',
  description: '核心服务',
  tags: ['核心后端', '独立旧标'],
  revision: '1',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
};

const SAMPLE_WS: WorkspacePreset__Output = {
  workspaceId: 'ws-main',
  name: '全栈联调',
  description: '前后端协同工作区',
  pinned: true,
  repoIds: ['repo-desktop', 'repo-daemon'],
  revision: '2',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
};

async function createRouterAt(path: string) {
  const router = createVerdorRouter(undefined, {
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  return router;
}

beforeEach(() => {
  useConnectionStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
  useWorkspaceCanvasStore.getState().reset();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
});

describe('路由校验与统一项目标签新旧解析（design/0082）', () => {
  it('validateProjectsSearch 精确白名单校验 view=tags、tag、tagTab 与 tagFilter', () => {
    expect(
      validateProjectsSearch({
        view: 'tags',
        tag: 'tag-desktop',
        tagTab: 'projects',
        tagFilter: 'tag-core',
      }),
    ).toEqual({
      view: 'tags',
      tag: 'tag-desktop',
      tagTab: 'projects',
      tagFilter: 'tag-core',
    });

    expect(
      validateProjectsSearch({
        view: 'unknown',
        tag: '   ',
        tagTab: 'invalid',
        tagFilter: '',
      }),
    ).toEqual({});
  });

  it('resolveRepoTags 优先取结构化 tagRefs，并在旧服务模式下按同名匹配全局标签染色兜底', () => {
    const modernTags = resolveRepoTags(MODERN_REPO, GLOBAL_TAGS);
    expect(modernTags).toEqual([
      { tagId: 'tag-desktop', name: '桌面端', icon: 'laptop', colorToken: 'lapis' },
    ]);

    const legacyTags = resolveRepoTags(LEGACY_REPO, GLOBAL_TAGS);
    expect(legacyTags).toEqual([
      { tagId: 'tag-core', name: '核心后端', icon: 'server', colorToken: 'bamboo' },
      { tagId: '', name: '独立旧标', icon: 'tag', colorToken: 'neutral' },
    ]);
  });

  it('projectStore.batchUpdateRepoTags 成功后同步刷新项目库与全局标签定义计数', async () => {
    const batchMock = vi.fn(async () => ({ updatedCount: 1, skippedLimitCount: 0 }));
    const listReposMock = vi.fn(async () => [MODERN_REPO, LEGACY_REPO]);
    const listTagsMock = vi.fn(async () => GLOBAL_TAGS);

    setVerdorClientForTests({
      listTagDefinitions: listTagsMock,
      project: {
        batchUpdateRepoTags: batchMock,
        listRegisteredRepos: listReposMock,
      },
    } as unknown as VerdorClient);

    const res = await useProjectStore.getState().batchUpdateRepoTags({
      repoIds: ['repo-daemon'],
      addTagIds: ['tag-desktop'],
    });
    expect(res.updatedCount).toBe(1);
    expect(batchMock).toHaveBeenCalledWith({
      repoIds: ['repo-daemon'],
      addTagIds: ['tag-desktop'],
    });
    expect(listReposMock).toHaveBeenCalled();
    expect(listTagsMock).toHaveBeenCalled();
  });
});

describe('侧栏双置顶、「全部项目」批量打标开关、工作区总览外链与 UnifiedTagPicker', () => {
  it('WorkspaceSidebarPanel 顶层并列置顶「全部项目」与「标签管理」（均无 Beta）', async () => {
    useConnectionStore.setState({ activeNodeId: 'local' });
    useSessionStore.setState({ tagDefinitions: GLOBAL_TAGS });
    useProjectStore.setState({
      registeredRepos: [MODERN_REPO, LEGACY_REPO],
      workspacePresets: [SAMPLE_WS],
    });

    const router = await createRouterAt('/nodes/local/projects?view=tags');
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <WorkspaceSidebarPanel />
      </RouterContextProvider>,
    );

    expect(html).toContain('全部项目');
    expect(html).toContain('标签管理');
    expect(html).toContain('全栈联调');
    expect(html).toContain('data-slot="projects-sidebar-library-row"');
    expect(html).toContain('data-slot="projects-sidebar-tags-row"');
    expect(html).toContain('data-slot="workspace-new-btn"');
  });

  it('ProjectsLibraryView 渲染统一 TagPill 胶囊、按需「批量打标」开关且默认不露常驻复选框', () => {
    useSessionStore.setState({ tagDefinitions: GLOBAL_TAGS });

    const html = renderToStaticMarkup(
      React.createElement(ProjectsLibraryView, {
        repos: [MODERN_REPO, LEGACY_REPO],
        loading: false,
        unsupported: false,
        sidebarOpen: true,
        isElectron: true,
        hasMacTrafficLights: false,
        isNarrowViewport: false,
        onExpandSidebar: () => {},
        onRefresh: () => {},
        onOpenAddProject: () => {},
        onOpenDetail: () => {},
        onRequestRemove: () => {},
      }),
    );

    expect(html).toContain('verdor-tag-pill');
    expect(html).toContain('data-slot="projects-library-bulk-toggle-btn"');
    expect(html).toContain('data-slot="projects-library-tag-filter-bar"');
    expect(html).toContain('桌面端');
    expect(html).toContain('核心后端');
    // 默认态不渲染每行多选框
    expect(html).not.toContain('data-slot="registered-repo-select-checkbox"');
  });

  it('WorkspaceOverviewView 仅在总览态展示「全部项目」，单项目聚焦态展示「项目详情」而非「全部项目」', () => {
    useSessionStore.setState({ tagDefinitions: GLOBAL_TAGS });

    const commonProps = {
      workspace: SAMPLE_WS,
      repos: [MODERN_REPO, LEGACY_REPO],
      allRegisteredRepos: [MODERN_REPO, LEGACY_REPO],
      stats: { totalChanged: 0, totalPlus: 0, totalMinus: 0, totalWorkdirs: 2, diffItems: [] },
      sessions: [],
      pendingApprovalBySession: {},
      sessionReadSeq: {},
      repoGitByPath: {},
      repoWorktreesByPath: {},
      selectedWorkdirByKey: {},
      reposById: {
        [MODERN_REPO.repoId]: MODERN_REPO,
        [LEGACY_REPO.repoId]: LEGACY_REPO,
      },
      onQuickAttachRepo: () => {},
      onOpenManageRepos: () => {},
      onFocusRepo: () => {},
      onSwitchWorkdir: () => {},
      onOpenCreateWorkdir: () => {},
      onOpenNewChat: () => {},
      onOpenSession: () => {},
      onOpenAllProjects: () => {},
      onOpenProjectDetail: () => {},
    };

    const overviewHtml = renderToStaticMarkup(
      React.createElement(WorkspaceOverviewView, {
        ...commonProps,
        selectedRepo: null,
      }),
    );
    expect(overviewHtml).toContain('data-slot="workspace-overview-all-projects-link"');
    expect(overviewHtml).toContain('data-slot="workspace-overview-repo-tag"');

    const focusedHtml = renderToStaticMarkup(
      React.createElement(WorkspaceOverviewView, {
        ...commonProps,
        selectedRepo: MODERN_REPO,
      }),
    );
    expect(focusedHtml).toContain('data-slot="workspace-overview-project-detail-link"');
    expect(focusedHtml).not.toContain('data-slot="workspace-overview-all-projects-link"');
  });

  it('UnifiedTagPicker 渲染全局标签多选矩阵、已选胶囊与内联新建入口', () => {
    const html = renderToStaticMarkup(
      React.createElement(UnifiedTagPicker, {
        tagDefinitions: GLOBAL_TAGS,
        selectedTagIds: ['tag-desktop'],
        onChange: () => {},
        onCreateTag: async () => GLOBAL_TAGS[0],
        onManageAllTags: () => {},
      }),
    );

    expect(html).toContain('data-slot="unified-tag-picker"');
    expect(html).toContain('data-slot="unified-tag-picker-new-btn"');
    expect(html).toContain('data-slot="unified-tag-picker-manage-link"');
    expect(html).toContain('桌面端');
    expect(html).toContain('核心后端');
  });
});

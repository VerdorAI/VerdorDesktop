import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
  GetConfigSummaryResponse__Output,
  RegisteredRepo__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { validateProjectsSearch } from '@/app/routes';
import { TagChipsInput } from '@/components/ui/tag-chips-input';
import { ProjectDetailView } from '@/features/projects/ProjectDetailView';
import { ProjectsLibraryView } from '@/features/projects/ProjectsLibraryView';
import { RepoAvatar } from '@/features/projects/RepoAvatar';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const GITHUB_REPO: RegisteredRepo__Output = {
  repoId: 'repo-gh',
  displayName: 'VerdorDesktop',
  originRootPath: '/Users/demo/VerdorAI/VerdorDesktop',
  description: 'Electron + React 桌面客户端',
  tags: ['desktop', 'react'],
  revision: '2',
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
  iconDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  iconSource: 'github',
};

const LOCAL_GIT_REPO: RegisteredRepo__Output = {
  repoId: 'repo-git',
  displayName: 'LocalTools',
  originRootPath: '/Users/demo/LocalTools',
  description: '',
  tags: ['go'],
  revision: '1',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
  gitMeta: {
    isGitRepo: true,
    hostKind: 'local',
    remoteOwner: '',
    remoteRepo: '',
    remoteWebUrl: '',
    currentBranch: 'main',
  },
};

const PLAIN_REPO: RegisteredRepo__Output = {
  repoId: 'repo-plain',
  displayName: 'Notes',
  originRootPath: '/Users/demo/Notes',
  description: '纯文档目录',
  tags: [],
  revision: '1',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
};

const SAMPLE_WORKSPACES: WorkspacePreset__Output[] = [
  {
    workspaceId: 'ws-1',
    name: '核心联调',
    description: '',
    pinned: false,
    repoIds: ['repo-gh'],
    revision: '1',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
  },
];

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
});

describe('「项目」独立板块、设置同源详情页与直添标签组件（design/0076）', () => {
  it('validateProjectsSearch 精确校验 view / add / detailRepo / ws 参数', () => {
    expect(
      validateProjectsSearch({
        view: 'library',
        add: 'true',
        detailRepo: 'repo-gh',
        ws: 'ws-1',
      }),
    ).toEqual({
      view: 'library',
      add: true,
      detailRepo: 'repo-gh',
      ws: 'ws-1',
    });
    expect(validateProjectsSearch({ view: 'invalid', add: 'false', detailRepo: '   ' })).toEqual({});
  });

  it('ProjectsLibraryView 保持极简两操作行（详情/移出）、无 Beta 徽章并区分三态项目图标', () => {
    const html = renderToStaticMarkup(
      React.createElement(ProjectsLibraryView, {
        repos: [GITHUB_REPO, LOCAL_GIT_REPO, PLAIN_REPO],
        loading: false,
        unsupported: false,
        sidebarOpen: true,
        isElectron: true,
        hasMacTrafficLights: false,
        isNarrowViewport: false,
        onExpandSidebar: vi.fn(),
        onRefresh: vi.fn(),
        onOpenAddProject: vi.fn(),
        onOpenDetail: vi.fn(),
        onRequestRemove: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="projects-library-view"');
    expect(html).toContain('全部项目');
    expect(html).toContain('3 个已授权');
    expect(html).not.toContain('Beta');
    expect(html).toContain('data-slot="registered-repo-detail-btn"');
    expect(html).toContain('data-slot="registered-repo-remove-btn"');
    expect(html).not.toContain('加入工作区');

    // 三态项目图标：GitHub 缓存图 / 本地 Git / 普通目录
    const ghAvatar = renderToStaticMarkup(React.createElement(RepoAvatar, { repo: GITHUB_REPO }));
    expect(ghAvatar).toContain('data-git-host="github"');
    expect(ghAvatar).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(renderToStaticMarkup(React.createElement(RepoAvatar, { repo: LOCAL_GIT_REPO }))).toContain(
      'data-git-host="local"',
    );
    expect(renderToStaticMarkup(React.createElement(RepoAvatar, { repo: PLAIN_REPO }))).toContain(
      'data-git-host="none"',
    );
  });

  it('TagChipsInput 支持回车直添去重标签、空输入退格删尾与建议点击追加', () => {
    const onChange = vi.fn();
    const harness = mountHookHarness(hookBridge, TagChipsInput, {
      value: ['react'],
      onChange,
      suggestions: ['react', 'go', 'desktop'],
    });

    const input = findElement(harness.getTree(), (el) => el.type === 'input');
    expect(input).not.toBeNull();
    (input!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'rust' },
    });
    harness.rerender();

    const inputAfterType = findElement(harness.getTree(), (el) => el.type === 'input');
    (inputAfterType!.props.onKeyDown as (e: unknown) => void)({
      key: 'Enter',
      nativeEvent: { isComposing: false },
      preventDefault: vi.fn(),
    });
    expect(onChange).toHaveBeenLastCalledWith(['react', 'rust']);

    // 点击建议标签（已剔除已存在的 react）
    const suggestionBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'tag-chip-suggestion' && el.key === 'go',
    );
    expect(suggestionBtn).not.toBeNull();
    (suggestionBtn!.props.onClick as () => void)();
    expect(onChange).toHaveBeenLastCalledWith(['react', 'go']);

    // 空输入按 Backspace 移除末尾标签
    harness.rerender({ value: ['react', 'go'], onChange, suggestions: [] });
    const emptyInput = findElement(harness.getTree(), (el) => el.type === 'input');
    (emptyInput!.props.onKeyDown as (e: unknown) => void)({
      key: 'Backspace',
      nativeEvent: { isComposing: false },
      preventDefault: vi.fn(),
    });
    expect(onChange).toHaveBeenLastCalledWith(['react']);

    harness.unmount();
  });

  it('ProjectDetailView 锁定只读物理路径，支持一键生成简介与保存元数据（不改物理路径）', async () => {
    useConnectionStore.setState({ activeNodeId: 'node-1' });
    useConnectionStore.getState().setConfigSummary({
      providers: [
        {
          providerId: 'deepseek',
          displayName: 'DeepSeek',
          authConfigured: true,
          authOptional: false,
          models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
        },
      ],
      supportedPlatformCapabilities: ['project_description', 'project_rename'],
      bambooCapabilities: {
        enabled: true,
        providerId: 'deepseek',
        modelId: 'deepseek-chat',
        thinkingLevel: '',
        features: { project_description: true, project_rename: true },
      },
    } as unknown as GetConfigSummaryResponse__Output);

    const inspectRegisteredRepo = vi.fn(async () => ({
      repo: GITHUB_REPO,
      pathExists: true,
      ruleFiles: [
        { name: 'AGENTS.md', path: '/Users/demo/VerdorAI/VerdorDesktop/AGENTS.md', sizeBytes: '1024' },
      ],
      projectSkills: ['ts-doc'],
    }));
    const suggestRepoDescription = vi.fn(async () => ({
      suggestedDescription: '跨平台 Electron + React 桌面客户端与同源 Web 工作台。',
      revision: '2',
    }));
    const updateRegisteredRepo = vi.fn(async (input: Record<string, unknown>) => ({
      ...GITHUB_REPO,
      displayName: String(input.displayName ?? GITHUB_REPO.displayName),
      description: String(input.description ?? GITHUB_REPO.description),
      tags: (input.tags as string[]) ?? GITHUB_REPO.tags,
      revision: '3',
    }));

    setVerdorClientForTests({
      getConfigSummary: vi.fn(async () => useConnectionStore.getState().configSummary),
      getGitStatus: vi.fn(async () => ({ branch: 'main', entries: [] })),
      listWorktrees: vi.fn(async () => [{ path: GITHUB_REPO.originRootPath, branch: 'main', isMain: true, isDetached: false }]),
      project: {
        inspectRegisteredRepo,
        suggestRepoDescription,
        updateRegisteredRepo,
        listRegisteredRepos: vi.fn(async () => [GITHUB_REPO]),
      },
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, ProjectDetailView, {
      repo: GITHUB_REPO,
      existingTags: ['desktop', 'react', 'go'],
      workspaces: SAMPLE_WORKSPACES,
      sessions: [],
      projectsById: {},
      sidebarOpen: true,
      isElectron: true,
      hasMacTrafficLights: false,
      isNarrowViewport: false,
      onExpandSidebar: vi.fn(),
      onBackToLibrary: vi.fn(),
      onStartChatWithRepo: vi.fn(),
      onOpenSession: vi.fn(),
      onCreateWorkspaceWithRepo: vi.fn(),
      onOpenCreateWorkdir: vi.fn(),
      onRequestRemove: vi.fn(),
    });

    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();

    // 路径严格只读锁定：不存在指向 originRootPath 的可编辑 input
    const readonlyPath = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'project-detail-readonly-path',
    );
    expect(readonlyPath?.props.children).toBe(GITHUB_REPO.originRootPath);
    const editablePathInput = findElement(
      harness.getTree(),
      (el) => el.type === 'input' && el.props.value === GITHUB_REPO.originRootPath,
    );
    expect(editablePathInput).toBeNull();
    expect(inspectRegisteredRepo).toHaveBeenCalledWith({
      repoId: 'repo-gh',
      refreshIcon: false,
    });

    // 点击直接生成简介（挂在「项目简介」SettingsRow.headerAction 上）
    const descRow = findElement(
      harness.getTree(),
      (el) => el.props.title === '项目简介' && Boolean(el.props.headerAction),
    );
    const genBtn = descRow?.props.headerAction as React.ReactElement<{
      'data-slot'?: string;
      onClick?: () => Promise<void>;
    }> | null;
    expect(genBtn?.props['data-slot']).toBe('project-detail-gen-desc-btn');
    await genBtn!.props.onClick!();
    harness.rerender();
    expect(suggestRepoDescription).toHaveBeenCalledWith('repo-gh');

    // 保存变更严格不携带/修改物理路径，仅提交元数据与 updateTags
    const saveBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'project-detail-save-btn',
    );
    await (saveBtn!.props.onClick as () => Promise<void>)();
    expect(updateRegisteredRepo).toHaveBeenCalledWith({
      repoId: 'repo-gh',
      displayName: 'VerdorDesktop',
      description: '跨平台 Electron + React 桌面客户端与同源 Web 工作台。',
      tags: ['desktop', 'react'],
      updateTags: true,
      expectedRevision: '2',
    });

    harness.unmount();
  });
});

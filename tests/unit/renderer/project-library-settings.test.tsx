import * as React from 'react';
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
  RepoDescriptionSuggestion,
} from '@shared/types/index';
import { ProjectDetailView, type ProjectDetailViewProps } from '@/features/projects/ProjectDetailView';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';

const REPO_A: RegisteredRepo__Output = {
  repoId: 'repo-daemon',
  displayName: 'VerdorDaemon',
  originRootPath: '/Users/demo/Projects/VerdorDaemon',
  description: '旧版手写简介',
  tags: ['go', 'kernel'],
  revision: '3',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
};

const REPO_B: RegisteredRepo__Output = {
  repoId: 'repo-desktop',
  displayName: 'VerdorDesktop',
  originRootPath: '/Users/demo/Projects/VerdorDesktop',
  description: '桌面端壳体简介',
  tags: ['react', 'electron'],
  revision: '5',
  createdUnixMs: '1000',
  updatedUnixMs: '3000',
};

function configureCapabilities(features: Record<string, boolean>, enabled = true) {
  useConnectionStore.setState({ activeNodeId: 'node-main' });
  useConnectionStore.getState().setConfigSummary({
    providers: [
      {
        providerId: 'deepseek',
        displayName: 'DeepSeek',
        authConfigured: true,
        authOptional: false,
        models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
      },
    ],
    supportedPlatformCapabilities: ['project_description', 'project_rename'],
    bambooCapabilities: {
      enabled,
      providerId: 'deepseek',
      modelId: 'deepseek-flash',
      thinkingLevel: '',
      features,
    },
  } as unknown as GetConfigSummaryResponse__Output);
}

function makeProjectClient(overrides: Record<string, unknown> = {}) {
  const project = {
    listRegisteredRepos: vi.fn(async () => [REPO_A, REPO_B]),
    inspectRegisteredRepo: vi.fn(async ({ repoId }: { repoId: string }) => ({
      repo: repoId === REPO_B.repoId ? REPO_B : REPO_A,
      pathExists: true,
      ruleFiles: [],
      projectSkills: [],
    })),
    registerRepo: vi.fn(),
    updateRegisteredRepo: vi.fn(),
    unregisterRepo: vi.fn(),
    suggestRepoName: vi.fn(async () => ({ suggestedName: '幽篁内核服务', revision: '3' })),
    suggestRepoDescription: vi.fn(async () => ({
      suggestedDescription: '负责会话调度、存储与插件托管的常驻核心服务。',
      revision: '3',
    })),
    applyRepoName: vi.fn(),
    ...overrides,
  };
  setVerdorClientForTests({
    getConfigSummary: vi.fn(async () => useConnectionStore.getState().configSummary),
    getGitStatus: vi.fn(async () => ({ isGitRepo: false, branch: '', changes: [] })),
    listWorktrees: vi.fn(async () => []),
    project,
  } as unknown as VerdorClient);
  return project;
}

function makeProps(repo: RegisteredRepo__Output): ProjectDetailViewProps {
  return {
    repo,
    existingTags: ['go', 'react'],
    workspaces: [],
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
  };
}

function getGenDescBtn(tree: React.ReactNode) {
  const descRow = findElement(
    tree,
    (el) => el.props.title === '项目简介' && Boolean(el.props.headerAction),
  );
  return descRow?.props.headerAction as React.ReactElement<{
    disabled?: boolean;
    onClick?: () => Promise<void>;
  }> | null;
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('ProjectDetailView 平台高阶能力、跨项目切换防死锁与旧服务降级', () => {
  it('切换项目时丢弃在途迟到简介回包，且立即解除按钮禁用态防止永久死锁', async () => {
    configureCapabilities({ project_description: true });
    const deferred = createDeferred<RepoDescriptionSuggestion>();
    makeProjectClient({ suggestRepoDescription: vi.fn(() => deferred.promise) });

    const harness = mountHookHarness(hookBridge, ProjectDetailView, makeProps(REPO_A));
    const genBtnA = getGenDescBtn(harness.getTree());
    expect(genBtnA?.props.disabled).toBe(false);

    const inFlight = genBtnA!.props.onClick!();
    harness.rerender();
    expect(getGenDescBtn(harness.getTree())?.props.disabled).toBe(true);

    // 请求未返回时直接切换至 REPO_B：useEffect 重置后必须立即恢复按钮可用
    harness.rerender(makeProps(REPO_B));
    harness.rerender();
    expect(getGenDescBtn(harness.getTree())?.props.disabled).toBe(false);

    // A 的迟到响应到达：既不覆盖 B 的简介草稿，也不卡死按钮
    deferred.resolve({ suggestedDescription: '属于 A 的迟到简介', revision: '3' });
    await inFlight;
    harness.rerender(makeProps(REPO_B));

    const textarea = findElement(
      harness.getTree(),
      (el) => el.type === 'textarea' && el.props['aria-label'] === '项目简介',
    );
    expect(textarea?.props.value).toBe('桌面端壳体简介');
    expect(getGenDescBtn(harness.getTree())?.props.disabled).toBe(false);
    harness.unmount();
  });

  it('生成简介缺 README、建议名称或 InspectRegisteredRepo 遇旧服务 UNIMPLEMENTED 时优雅中文降级', async () => {
    configureCapabilities({ project_description: true, project_rename: true });
    makeProjectClient({
      inspectRegisteredRepo: vi.fn(async () => {
        throw new Error('UNIMPLEMENTED: ProjectService.InspectRegisteredRepo');
      }),
      suggestRepoDescription: vi.fn(async () => {
        throw new Error('[gRPC FAILED_PRECONDITION] 未找到可用于总结的 README 或项目说明，请手动填写');
      }),
      suggestRepoName: vi.fn(async () => {
        throw new Error('UNIMPLEMENTED: ProjectService.SuggestRepoName');
      }),
    });

    const harness = mountHookHarness(hookBridge, ProjectDetailView, makeProps(REPO_A));
    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();

    // 旧 Daemon InspectRegisteredRepo UNIMPLEMENTED：优雅展示升级提示而非崩溃
    const fallbackRow = findElement(
      harness.getTree(),
      (el) => el.props.title === '项目规则与自带技能探测',
    );
    expect(fallbackRow).not.toBeNull();

    // 1. 缺 README：保留旧草稿并展示温和中文提示
    await getGenDescBtn(harness.getTree())!.props.onClick!();
    harness.rerender();
    const textarea = findElement(
      harness.getTree(),
      (el) => el.type === 'textarea' && el.props['aria-label'] === '项目简介',
    );
    expect(textarea?.props.value).toBe('旧版手写简介');
    const alertAfterDesc = findElement(harness.getTree(), (el) => el.props.role === 'alert');
    expect(JSON.stringify(alertAfterDesc?.props.children)).toContain(
      '未找到可用于总结的 README 或项目说明，请手动填写。',
    );

    // 2. 建议名称遇 UNIMPLEMENTED：零工程黑话
    const nameRow = findElement(harness.getTree(), (el) => el.props.title === '显示名称');
    const suggestNameBtn = findElement(
      nameRow,
      (el) => el.type !== 'input' && typeof el.props.onClick === 'function',
    );
    expect(suggestNameBtn).not.toBeNull();
    await (suggestNameBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    const alertAfterName = findElement(harness.getTree(), (el) => el.props.role === 'alert');
    const alertText = JSON.stringify(alertAfterName?.props.children);
    expect(alertText).toContain('当前服务版本暂不支持建议名称，请更新后重试。');
    expect(alertText).not.toMatch(/gRPC|RPC|UNIMPLEMENTED|Proto/i);

    harness.unmount();
  });
});

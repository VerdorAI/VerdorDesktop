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
import { ProjectLibrarySettings } from '@/features/project-library/ProjectLibrarySettings';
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
    project,
  } as unknown as VerdorClient);
  return project;
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('ProjectLibrarySettings 编辑弹窗按需生成简介与建议名称（design/0067 Wave 4B）', () => {
  it('启用 project_description 且模型就绪时，点击「自动生成」仅回填 editDesc 并不自动保存，替换旧草稿时推送温和提示', async () => {
    configureCapabilities({ project_description: true });
    useProjectStore.setState({ registeredRepos: [REPO_A, REPO_B] });
    const project = makeProjectClient();

    const harness = mountHookHarness(hookBridge, ProjectLibrarySettings, {});
    const editBtn = findElement(
      harness.getTree(),
      (el) => el.props['aria-label'] === '编辑或重定位 VerdorDaemon',
    );
    expect(editBtn).not.toBeNull();
    (editBtn!.props.onClick as () => void)();
    harness.rerender();

    const suggestDescBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-suggest-desc-btn',
    );
    expect(suggestDescBtn).not.toBeNull();

    await (suggestDescBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(project.suggestRepoDescription).toHaveBeenCalledTimes(1);
    expect(project.suggestRepoDescription).toHaveBeenCalledWith('repo-daemon');
    expect(project.updateRegisteredRepo).not.toHaveBeenCalled();

    const descInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-desc-input',
    );
    expect(descInput?.props.value).toBe('负责会话调度、存储与插件托管的常驻核心服务。');

    const hintEl = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-desc-hint',
    );
    expect(hintEl).not.toBeNull();
    expect(useUiStore.getState().toasts.some((t) => t.message === '已生成项目简介草稿，核对后点击保存')).toBe(
      true,
    );

    harness.unmount();
  });

  it('未开启 project_description 时隐藏「自动生成」按钮；切换编辑项目后在途迟到简介回包被 descSuggestReqRef 拦截', async () => {
    configureCapabilities({ project_description: false });
    useProjectStore.setState({ registeredRepos: [REPO_A, REPO_B] });
    const deferred = createDeferred<RepoDescriptionSuggestion>();
    makeProjectClient({ suggestRepoDescription: vi.fn(() => deferred.promise) });

    const harness = mountHookHarness(hookBridge, ProjectLibrarySettings, {});
    const openRepoA = () =>
      (
        findElement(
          harness.getTree(),
          (el) => el.props['aria-label'] === '编辑或重定位 VerdorDaemon',
        )!.props.onClick as () => void
      )();
    openRepoA();
    harness.rerender();
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-repo-suggest-desc-btn'),
    ).toBeNull();

    // 开启能力后发起请求，在返回前切换为编辑 REPO_B
    configureCapabilities({ project_description: true });
    harness.rerender();
    const suggestDescBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-suggest-desc-btn',
    );
    expect(suggestDescBtn).not.toBeNull();

    const inFlight = (suggestDescBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    const openRepoB = findElement(
      harness.getTree(),
      (el) => el.props['aria-label'] === '编辑或重定位 VerdorDesktop',
    );
    (openRepoB!.props.onClick as () => void)();
    harness.rerender();

    deferred.resolve({ suggestedDescription: '属于 A 的迟到简介', revision: '3' });
    await inFlight;
    harness.rerender();

    const descInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-desc-input',
    );
    expect(descInput?.props.value).toBe('桌面端壳体简介');

    harness.unmount();
  });

  it('生成简介无可用 README 失败或建议名称遇旧服务 UNIMPLEMENTED 时展示友好中文提示且不覆盖草稿', async () => {
    configureCapabilities({ project_description: true, project_rename: true });
    useProjectStore.setState({ registeredRepos: [REPO_A] });
    makeProjectClient({
      suggestRepoDescription: vi.fn(async () => {
        throw new Error('[gRPC FAILED_PRECONDITION] 未找到可用于总结的 README 或项目说明，请手动填写');
      }),
      suggestRepoName: vi.fn(async () => {
        throw new Error('UNIMPLEMENTED: ProjectService.SuggestRepoName');
      }),
    });

    const harness = mountHookHarness(hookBridge, ProjectLibrarySettings, {});
    const editBtn = findElement(
      harness.getTree(),
      (el) => el.props['aria-label'] === '编辑或重定位 VerdorDaemon',
    );
    (editBtn!.props.onClick as () => void)();
    harness.rerender();

    // 1. 生成简介无 README：展示清晰中文原因且保留旧草稿
    const suggestDescBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-suggest-desc-btn',
    );
    await (suggestDescBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    const descInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-desc-input',
    );
    expect(descInput?.props.value).toBe('旧版手写简介');

    const alertAfterDesc = findElement(harness.getTree(), (el) => el.props.role === 'alert');
    const errorCompDesc = findElement(alertAfterDesc, (el) => typeof el.props.error === 'string');
    expect(errorCompDesc?.props.error).toBe('未找到可用于总结的 README 或项目说明，请手动填写。');

    // 2. 建议名称遇 UNIMPLEMENTED：展示友好中文升级提示（零工程黑话）
    const suggestNameBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-repo-suggest-name-btn',
    );
    expect(suggestNameBtn).not.toBeNull();
    await (suggestNameBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    const alertAfterName = findElement(harness.getTree(), (el) => el.props.role === 'alert');
    const errorCompName = findElement(alertAfterName, (el) => typeof el.props.error === 'string');
    expect(errorCompName?.props.error).toBe('当前服务版本暂不支持建议名称，请更新后重试。');
    expect(String(errorCompName?.props.error)).not.toMatch(/gRPC|RPC|UNIMPLEMENTED|Proto/i);

    harness.unmount();
  });
});

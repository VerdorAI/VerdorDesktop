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

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-slot': 'mock-dialog' }, children) : null,
  DialogContent: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('p', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
}));

import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import {
  CreateWorkspaceDialog,
  ManageWorkspaceReposDialog,
} from '@/features/projects/WorkspaceModals';
import { WorkspaceOverviewView } from '@/features/projects/WorkspaceOverviewView';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const GITHUB_REPO: RegisteredRepo__Output = {
  repoId: 'repo-gh',
  displayName: 'VerdorDesktop',
  originRootPath: '/Users/demo/VerdorAI/VerdorDesktop',
  description: 'Electron + React 桌面客户端',
  tags: ['desktop'],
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

const WORKSPACE: WorkspacePreset__Output = {
  workspaceId: 'ws-1',
  name: '核心联调',
  description: '跨仓协作',
  pinned: true,
  repoIds: ['repo-gh'],
  revision: '1',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
};

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
});

describe('工作区弹窗原位入库与概览项目图标（design/0076）', () => {
  it('WorkspaceOverviewView 在工作区项目状态列表渲染 RepoAvatar', () => {
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceOverviewView, {
        workspace: WORKSPACE,
        repos: [GITHUB_REPO],
        allRegisteredRepos: [GITHUB_REPO],
        selectedRepo: null,
        stats: {
          totalChanged: 0,
          totalPlus: 0,
          totalMinus: 0,
          totalWorkdirs: 1,
          diffItems: [],
        },
        sessions: [],
        pendingApprovalBySession: {},
        sessionReadSeq: {},
        repoGitByPath: {},
        repoWorktreesByPath: {},
        selectedWorkdirByKey: {},
        reposById: { [GITHUB_REPO.repoId]: GITHUB_REPO },
        onQuickAttachRepo: () => {},
        onOpenManageRepos: () => {},
        onFocusRepo: () => {},
        onSwitchWorkdir: () => {},
        onOpenCreateWorkdir: () => {},
        onOpenNewChat: () => {},
        onOpenSession: () => {},
      }),
    );

    expect(html).toContain('data-slot="repo-avatar"');
    expect(html).toContain('data-git-host="github"');
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
  });

  it('CreateWorkspaceDialog 支持通过 onRepoRegistered 回流并自动勾选新原位登记的项目', async () => {
    const onSubmit = vi.fn(async () => {});
    const createdRepo: RegisteredRepo__Output = {
      ...GITHUB_REPO,
      repoId: 'repo-new',
      displayName: 'NewService',
      originRootPath: '/Users/demo/NewService',
    };

    const harness = mountHookHarness(hookBridge, CreateWorkspaceDialog, {
      open: true,
      onOpenChange: vi.fn(),
      registeredRepos: [GITHUB_REPO],
      initialRepoIds: ['repo-gh'],
      onSubmit,
    });
    // 消化挂载后 useEffect 同步 initialRepoIds 的状态更新
    harness.rerender();

    // 定位内部的 RepoMultiSelectList 并模拟原位登记回调 onRepoRegistered
    const multiSelect = findElement(
      harness.getTree(),
      (el) => typeof el.props.onRepoRegistered === 'function',
    );
    expect(multiSelect).not.toBeNull();
    expect(Array.from(multiSelect!.props.selectedIds as ReadonlySet<string>)).toEqual(['repo-gh']);

    (multiSelect!.props.onRepoRegistered as (repo: RegisteredRepo__Output) => void)(createdRepo);
    harness.rerender({
      open: true,
      onOpenChange: vi.fn(),
      registeredRepos: [GITHUB_REPO, createdRepo],
      initialRepoIds: ['repo-gh'],
      onSubmit,
    });

    const updatedSelect = findElement(
      harness.getTree(),
      (el) => typeof el.props.onRepoRegistered === 'function',
    );
    expect(Array.from(updatedSelect!.props.selectedIds as ReadonlySet<string>)).toEqual([
      'repo-gh',
      'repo-new',
    ]);

    // 填写工作区名称并提交，验证新登记项目自动包含在提交的 repoIds 中
    const nameInput = findElement(
      harness.getTree(),
      (el) => el.type === 'input' && el.props.id === 'create-ws-name',
    );
    (nameInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '全栈新联调' },
    });
    harness.rerender();

    const form = findElement(harness.getTree(), (el) => el.type === 'form');
    await (form!.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: vi.fn(),
    });
    expect(onSubmit).toHaveBeenCalledWith({
      name: '全栈新联调',
      description: '',
      repoIds: ['repo-gh', 'repo-new'],
    });

    harness.unmount();
  });

  it('ManageWorkspaceReposDialog 渲染超长描述项目时列表容器与行节点具备防溢出约束', () => {
    const longDescRepo: RegisteredRepo__Output = {
      ...GITHUB_REPO,
      repoId: 'repo-long-desc',
      displayName: 'bamboo-base',
      description:
        'Bamboo Base Go 是面向 Web HTTP API 与 gRPC 服务的基础组件库，提供统一启动、生命周期编排、错误处理、日志、配置与上下文注入，并以14个独立模块涵盖应用内核、缓存、数据库、调度等能力。',
    };

    const html = renderToStaticMarkup(
      React.createElement(ManageWorkspaceReposDialog, {
        open: true,
        onOpenChange: () => {},
        workspace: WORKSPACE,
        registeredRepos: [GITHUB_REPO, longDescRepo],
        onSubmit: async () => {},
      }),
    );

    expect(html).toContain('管理工作区项目');
    expect(html).toContain('overflow-x-hidden overflow-y-auto');
    expect(html).toContain('data-slot="workspace-repo-pick-row"');
    expect(html).toContain('flex w-full min-w-0');
    expect(html).toContain('flex min-w-0 flex-1 items-center gap-2.5');
    expect(html).toContain('min-w-0 flex-1');
  });
});

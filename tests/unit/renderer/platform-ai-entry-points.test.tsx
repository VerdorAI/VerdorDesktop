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
    useReducer: ((...a: Parameters<typeof actual.useReducer>) =>
      hookBridge.current?.useReducer
        ? hookBridge.current.useReducer(...a)
        : actual.useReducer(...a)) as typeof actual.useReducer,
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
    useDeferredValue: ((v: unknown) =>
      hookBridge.current ? v : actual.useDeferredValue(v)) as typeof actual.useDeferredValue,
    useSyncExternalStore: ((sub, snap, sSnap) =>
      hookBridge.current
        ? (sSnap ? sSnap() : snap())
        : actual.useSyncExternalStore(sub, snap, sSnap)) as typeof actual.useSyncExternalStore,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('@tanstack/react-virtual', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-virtual')>('@tanstack/react-virtual');
  return {
    ...actual,
    useVirtualizer: (options: { count: number; estimateSize: () => number }) => {
      const size = options.estimateSize();
      return {
        getTotalSize: () => options.count * size,
        getVirtualItems: () =>
          Array.from({ length: options.count }, (_, index) => ({
            index,
            start: index * size,
            size,
            key: index,
          })),
        measure: () => {},
        measureElement: () => {},
        scrollToIndex: () => {},
      };
    },
  };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeSessionSummary,
  type GetConfigSummaryResponse__Output,
  type GetGitStatusResponse__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { EditSessionModal } from '@/features/sidebar/EditSessionModal';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function collectElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  return collectElements(el.props?.children as React.ReactNode, predicate, out);
}

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-main',
    title: '原对话标题',
    workspaceRoot: '/work/verdor',
    effectiveCwd: '/work/verdor',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    latestSeq: '12',
    turnStatus: 'TURN_STATUS_COMPLETED',
    projectId: 'proj-1',
    lastReadSeq: '12',
    ...overrides,
  });
}

function configurePlatformAI(features: Record<string, boolean>, enabled = true) {
  useConnectionStore.setState({ activeNodeId: 'node-1' });
  useConnectionStore.getState().setConfigSummary({
    providers: [{
      providerId: 'deepseek', displayName: 'DeepSeek', authConfigured: true, authOptional: false,
      models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
    }],
    supportedPlatformCapabilities: ['auto_title', 'auto_tag', 'commit_assist'],
    bambooCapabilities: { enabled, providerId: 'deepseek', modelId: 'deepseek-flash', thinkingLevel: '', features },
  } as unknown as GetConfigSummaryResponse__Output);
}

const DEFAULT_PANE: RightPaneState = {
  openTabs: ['git'], activeTab: 'git', openPluginTabs: [], activePluginTabId: null,
  openFileTabs: [], sheetOpen: false, customSheetWidth: null, selectedItemPath: null,
  fsViewMode: 'source', fsFilter: '',
};

function setupGitRepo(workspaceRoot = '/work/verdor') {
  const session = makeSession({
    workspaceRoot,
    effectiveCwd: workspaceRoot,
    mountedRepos: [{
      mountId: 'mount-1', repoId: 'repo-1', mountAlias: 'verdor', originRootPath: workspaceRoot,
      activeTargetPath: workspaceRoot, activeWorktreeBranch: 'feat/platform-ai', status: 'active', isWorktree: false, sortOrder: 0,
    }],
  });
  const status: GetGitStatusResponse__Output = {
    isGitRepo: true, branch: 'feat/platform-ai', ahead: 0, behind: 0, headCommit: 'abc1234', dirty: true, unpushedCommits: [],
    changes: [{
      path: 'src/app.ts', status: 'M', staged: true, oldPath: '',
      additions: 12, deletions: 2, hasStats: true, isBinary: false,
      stagedAdditions: 12, stagedDeletions: 2, hasStagedStats: true, stagedIsBinary: false,
    }],
  };
  useSessionStore.setState((prev) => ({ sessions: [session], view: { ...prev.view, session } }));
  useWorkspaceStore.setState({
    workspaceRoot, gitSubView: 'changes', gitStatusRoot: workspaceRoot, gitStatus: status, gitStatusByRoot: { [workspaceRoot]: status },
  });
  useUiStore.setState({ rightOpen: true, isWindowVisible: true });
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useWorkspaceStore.getState().reset();
  usePluginStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('EditSessionModal 平台高阶能力入口（生成标题 + 智能建议标签）', () => {
  it('按需生成标题仅填充草稿不直接保存；失败保留旧草稿；关窗作废在途请求且子会话隐藏入口', async () => {
    configurePlatformAI({ auto_title: true, auto_tag: true });
    const subSession = makeSession({ sessionId: 'sess-sub', parentSessionId: 'sess-main', subsessionDepth: 1 });
    const mainSession = makeSession({ title: '原始手工标题' });
    useSessionStore.setState({ sessions: [mainSession, subSession] });
    useUiStore.setState({ editSessionModalId: 'sess-sub' });

    const deferred = createDeferred<{ suggestedTitle: string }>();
    const regenerateSessionTitle = vi
      .fn()
      .mockResolvedValueOnce({ suggestedTitle: '梳理高阶能力接入方案' })
      .mockRejectedValueOnce(new Error('session has no visible conversation turns'))
      .mockImplementationOnce(() => deferred.promise);
    const updateSessionMetadata = vi.fn();
    setVerdorClientForTests({
      listTagDefinitions: vi.fn(async () => []),
      regenerateSessionTitle,
      suggestSessionTags: vi.fn(async () => ({ suggestions: [] })),
      updateSessionMetadata,
      project: { listRegisteredRepos: vi.fn(async () => []) },
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, EditSessionModal, {});
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-regenerate-title-btn')).toBeNull();
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-suggest-tags-btn')).toBeNull();

    // 切换至主会话并测试生成标题
    useUiStore.setState({ editSessionModalId: 'sess-main' });
    harness.rerender();
    const clickGen = async () => {
      const btn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-regenerate-title-btn');
      expect(btn).not.toBeNull();
      (btn!.props.onClick as () => void)();
      await flushAsync();
      harness.rerender();
    };

    await clickGen();
    expect(regenerateSessionTitle).toHaveBeenCalledWith('sess-main');
    expect(updateSessionMetadata).not.toHaveBeenCalled();
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-title-input')?.props.value).toBe(
      '梳理高阶能力接入方案',
    );

    // 失败时展示友好中文错误且不覆盖草稿
    await clickGen();
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-title-input')?.props.value).toBe(
      '梳理高阶能力接入方案',
    );
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-title-gen-error')?.props.children).toBe(
      '当前对话尚无可见消息，发送消息后可生成标题',
    );

    // 在途关窗后迟到回包被作废
    const btn3 = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-regenerate-title-btn');
    (btn3!.props.onClick as () => void)();
    useUiStore.setState({ editSessionModalId: null });
    harness.rerender();
    deferred.resolve({ suggestedTitle: '过期标题' });
    await flushAsync();
    expect(harness.getTree()).toBeNull();
    harness.unmount();
  });

  it('智能建议标签严格限定已有标签的添加/移除双态，过滤未知新标签且绝不调用 upsertTagDefinition（BUG 0157）', async () => {
    configurePlatformAI({ auto_title: false, auto_tag: true });
    useSessionStore.setState({
      sessions: [
        makeSession({
          tags: [
            {
              tagId: 'tag-old',
              name: '旧主题',
              icon: 'bookmark',
              colorToken: 'amber',
              origin: 'TAG_ORIGIN_AI',
              taggedByModel: 'deepseek-flash',
              reason: '历史主题',
              createdUnixMs: '1',
            },
          ],
        }),
      ],
      tagDefinitions: [
        { tagId: 'tag-bug', name: '排障', icon: 'bug', colorToken: 'vermilion', createdUnixMs: '1', updatedUnixMs: '1' },
        { tagId: 'tag-old', name: '旧主题', icon: 'bookmark', colorToken: 'amber', createdUnixMs: '1', updatedUnixMs: '1' },
      ],
    });
    useUiStore.setState({ editSessionModalId: 'sess-main' });

    const suggestSessionTags = vi.fn(async () => ({
      suggestions: [
        { existingTagId: 'tag-bug', name: '排障', icon: 'bug', colorToken: 'vermilion', reason: '定位并修复异常', action: 'add' },
        { existingTagId: 'tag-old', name: '旧主题', icon: 'bookmark', colorToken: 'amber', reason: '已偏离旧主题', action: 'remove' },
        { existingTagId: '', name: 'AI自造标签', icon: 'sparkles', colorToken: 'plum', reason: '必须被过滤', action: 'add' },
        { existingTagId: 'tag-old', name: '旧主题', icon: 'bookmark', colorToken: 'amber', reason: '非法删除动作', action: 'delete' },
      ],
    }));
    const upsertTagDefinition = vi.fn();
    setVerdorClientForTests({
      listTagDefinitions: vi.fn(async () => useSessionStore.getState().tagDefinitions),
      suggestSessionTags,
      upsertTagDefinition,
      project: { listRegisteredRepos: vi.fn(async () => []) },
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, EditSessionModal, {});
    const suggestBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-suggest-tags-btn');
    expect(suggestBtn).not.toBeNull();
    (suggestBtn!.props.onClick as () => void)();
    await flushAsync();
    harness.rerender();

    const chips = collectElements(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-tag-suggestion-chip');
    expect(chips).toHaveLength(2);
    expect(chips.map((c) => c.props['data-suggestion-kind'])).toEqual(['existing', 'existing']);
    expect(chips.map((c) => c.props['data-suggestion-action'])).toEqual(['add', 'remove']);

    // 点选「建议添加」已有标签 -> 仅本地勾选，绝不调用 upsertTagDefinition
    (chips[0]!.props.onClick as () => void)();
    await flushAsync();
    harness.rerender();
    expect(upsertTagDefinition).not.toHaveBeenCalled();

    // 点选「建议移除」已有标签 -> 仅本地取消勾选，绝不删除全局标签定义，弹窗保持打开
    const nextChips = collectElements(harness.getTree(), (el) => el.props['data-slot'] === 'edit-session-tag-suggestion-chip');
    expect(nextChips).toHaveLength(1);
    (nextChips[0]!.props.onClick as () => void)();
    await flushAsync();
    harness.rerender();

    expect(upsertTagDefinition).not.toHaveBeenCalled();
    expect(useUiStore.getState().editSessionModalId).toBe('sess-main');
    const selectedOpts = collectElements(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'edit-session-tag-option' && el.props['data-selected'] === 'true',
    );
    expect(selectedOpts).toHaveLength(1);
    expect(selectedOpts[0]?.props['data-tag-id']).toBe('tag-bug');
    harness.unmount();
  });
});

describe('RightGitPane 内置提交信息建议与旧版 Daemon 插件回退', () => {
  it('无插件仅启用内置 commit_assist 时展示按钮并调用 suggestCommitMessage，手改草稿时保护不覆盖', async () => {
    configurePlatformAI({ commit_assist: true });
    setupGitRepo();
    usePluginStore.setState({ plugins: [] });

    const deferred = createDeferred<{
      ok: boolean; source: string; providerLabel: string; subject: string; body: string; errorMessage: string;
    }>();
    const suggestCommitMessage = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true, source: 'builtin', providerLabel: 'DeepSeek · deepseek-flash',
        subject: 'feat(desktop): 接入内置提交说明草稿', body: '- 支持无插件直接生成提交草稿', errorMessage: '',
      })
      .mockImplementationOnce(() => deferred.promise);
    const commitWorkspaceChanges = vi.fn();
    setVerdorClientForTests({
      suggestCommitMessage, commitWorkspaceChanges,
      getGitStatus: vi.fn(async () => useWorkspaceStore.getState().gitStatus),
      watchWorkspaceDirs: vi.fn(async () => ({ watchedDirs: [], truncated: false })),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, RightGitPane, { paneIdx: 0, pane: DEFAULT_PANE });
    (findElement(harness.getTree(), (el) => el.type === 'button' && el.props['aria-expanded'] === false)!.props.onClick as () => void)();
    harness.rerender();

    // 未开启 commit_assist 且无插件时隐藏按钮；开启后展示
    configurePlatformAI({ commit_assist: false });
    harness.rerender();
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'git-suggest-commit-btn')).toBeNull();
    configurePlatformAI({ commit_assist: true });
    harness.rerender();
    const suggestBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'git-suggest-commit-btn');
    expect(suggestBtn).not.toBeNull();
    (suggestBtn!.props.onClick as () => void)();
    await flushAsync();
    harness.rerender();

    expect(suggestCommitMessage).toHaveBeenCalledWith({
      workspaceRoot: '/work/verdor', projectId: 'proj-1', mountId: 'mount-1', locale: 'zh-CN', preferSource: 'auto',
    });
    expect(commitWorkspaceChanges).not.toHaveBeenCalled();
    const textarea = findElement(harness.getTree(), (el) => el.type === 'textarea' && el.props['aria-label'] === '提交说明');
    expect(textarea?.props.value).toBe('feat(desktop): 接入内置提交说明草稿\n\n- 支持无插件直接生成提交草稿');

    // 在途期间用户手改提交说明时保护手稿不被覆盖
    (findElement(harness.getTree(), (el) => el.props['data-slot'] === 'git-suggest-commit-btn')!.props.onClick as () => void)();
    (textarea!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '我的手写提交说明' } });
    harness.rerender();
    deferred.resolve({ ok: true, source: 'builtin', providerLabel: 'DeepSeek', subject: '不应覆盖', body: '', errorMessage: '' });
    await flushAsync();
    harness.rerender();
    expect(findElement(harness.getTree(), (el) => el.type === 'textarea')?.props.value).toBe('我的手写提交说明');
    harness.unmount();
  });

  it('旧版 Daemon 返回 UNIMPLEMENTED 且存在受信任提交插件时，自动静默回退 suggestPluginCommitMessage', async () => {
    configurePlatformAI({ commit_assist: false }, false);
    setupGitRepo();
    usePluginStore.setState({
      plugins: [{ pluginId: 'git-commit-helper', name: 'Git Commit Helper', enabled: true, trusted: true, supportsCommitMessage: true } as never],
    });
    const suggestCommitMessage = vi.fn(async () => { throw new Error('UNIMPLEMENTED: WorkspaceService.SuggestCommitMessage'); });
    const suggestPluginCommitMessage = vi.fn(async () => ({
      ok: true, pluginId: 'git-commit-helper', subject: 'chore: 来自旧版插件回退的提交说明', body: '', errorMessage: '',
    }));
    setVerdorClientForTests({
      suggestCommitMessage, suggestPluginCommitMessage,
      getGitStatus: vi.fn(async () => useWorkspaceStore.getState().gitStatus),
      watchWorkspaceDirs: vi.fn(async () => ({ watchedDirs: [], truncated: false })),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, RightGitPane, { paneIdx: 0, pane: DEFAULT_PANE });
    (findElement(harness.getTree(), (el) => el.type === 'button' && el.props['aria-expanded'] === false)!.props.onClick as () => void)();
    harness.rerender();

    const suggestBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'git-suggest-commit-btn');
    expect(suggestBtn).not.toBeNull();
    (suggestBtn!.props.onClick as () => void)();
    await flushAsync();
    harness.rerender();

    expect(suggestCommitMessage).toHaveBeenCalledTimes(1);
    expect(suggestPluginCommitMessage).toHaveBeenCalledTimes(1);
    expect(findElement(harness.getTree(), (el) => el.type === 'textarea')?.props.value).toBe('chore: 来自旧版插件回退的提交说明');
    harness.unmount();
  });
});

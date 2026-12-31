// @vitest-environment node
/**
 * `[Test]` Welcome → 新会话零重载无缝接力、草稿插件隔离与原位失活门禁单测（`design/0102`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerNavigateSpy = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ navigate: routerNavigateSpy }),
}));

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
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { SessionSummary__Output } from '@shared/types/index';
import { formatWelcomeBrowserSessionId } from '@shared/types/browser';
import {
  beginConversationEntrance,
  cancelConversationEntrance,
  isRightSideDeferredForSession,
} from '@/app/layout/conversationEntranceGate';
import { onFocusWelcomeProjectPicker } from '@/app/layout/welcomeFocusBridge';
import { buildPluginWorkspaceScope } from '@/features/plugins/sdui/dataSliceCache';
import { RightInactiveSurfaceGate } from '@/features/right-side/RightInactiveSurfaceGate';
import { RightModuleLaunchpad } from '@/features/right-side/RightModuleLaunchpad';
import {
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { sessionSurfaceKey, useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useRightSideActivationStore } from '@/stores/right-side-activation';
import {
  buildSessionRightSideSanitizeContext,
  enterWelcomeStage,
  flushPendingRightSidePersistence,
  getCachedSessionRightSide,
  handoffWelcomeRightSideToSession,
  hydrateSessionFromServer,
  resetCoordinatorForTest,
  restoreWelcomeRightSideFromBackup,
  shouldHandoffWelcomeRightSide,
  snapshotWelcomeRightSideForRollback,
} from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore } from '@/stores/workspace.store';

function createMockBridge(): DesktopBrowserBridge {
  return {
    navigate: vi.fn().mockResolvedValue(undefined),
    goBack: vi.fn().mockResolvedValue(undefined),
    goForward: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn().mockResolvedValue(undefined),
    openDevTools: vi.fn().mockResolvedValue(undefined),
    syncBounds: vi.fn().mockResolvedValue(undefined),
    setOccluded: vi.fn().mockResolvedValue({}),
    disposeView: vi.fn().mockResolvedValue(undefined),
    onNavigationState: vi.fn(() => () => {}),
    setActiveSession: vi.fn().mockResolvedValue(undefined),
    suspendSessionSurfaces: vi.fn().mockResolvedValue(undefined),
    disposeSessionSurfaces: vi.fn().mockResolvedValue(undefined),
    rebindSessionSurfaces: vi.fn().mockResolvedValue({ reboundCount: 1 }),
  };
}

function makeCreatedSession(sessionId: string): SessionSummary__Output {
  return {
    sessionId,
    title: '新会话',
    projectId: 'proj-1',
    workspaceRoot: '/work/repo-a',
    worktreePath: '',
    effectiveCwd: '/work/repo-a',
    mountedRepos: [
      {
        mountId: 'mnt-real-a',
        repoId: 'repo-a',
        mountAlias: 'RepoA',
        originRootPath: '/work/repo-a',
        activeTargetPath: '/work/repo-a',
        activeWorktreeBranch: 'main',
        status: 'active',
        isWorktree: false,
        sortOrder: 0,
      },
    ],
    archivedUnixMs: '0',
  } as unknown as SessionSummary__Output;
}

afterEach(() => {
  hookBridge.current = null;
  resetCoordinatorForTest();
  useRightSideActivationStore.getState().reset();
  useBrowserStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({
    homeDirByNode: {},
    focusedNodeId: null,
    activeNodeId: null,
  });
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('Welcome → 新会话零重载无缝接力与草稿作用域隔离（design/0102）', () => {
  it('空启动台不触发接力；打开过有效标签后按 FIFO 零重载重绑并保留用户活跃页签', async () => {
    const callOrder: string[] = [];
    const bridge = createMockBridge();
    vi.mocked(bridge.rebindSessionSurfaces!).mockImplementation(async (fromSessionKey, toSessionId) => {
      callOrder.push(`rebind:${fromSessionKey}->${toSessionId}`);
      return { reboundCount: 1 };
    });
    setVerdorClientForTests({
      browser: bridge,
      upsertSessionRightSideState: vi.fn().mockResolvedValue({
        conflict: false,
        state: { sessionId: 'sess-new-1', revision: '1', stateJson: '{}' },
      }),
    } as unknown as VerdorClient);

    const nodeId = 'node-local';
    const welcomeBucketId = formatWelcomeBrowserSessionId(nodeId);
    useConnectionStore.setState({ focusedNodeId: nodeId, activeNodeId: nodeId });
    useConnectionStore.getState().rememberNodeHomeDir(nodeId, '/Users/tester');

    enterWelcomeStage(nodeId);
    expect(shouldHandoffWelcomeRightSide(nodeId)).toBe(false);

    useUiStore.getState().setRightOpen(true);
    expect(shouldHandoffWelcomeRightSide(nodeId)).toBe(false);

    useBrowserStore.getState().setActiveSession(welcomeBucketId);
    const createdTab = useBrowserStore.getState().createTab('pane-0', 'https://verdor.dev/docs', {
      openSheet: false,
    });
    expect(createdTab.surfaceKey).toBe(sessionSurfaceKey(welcomeBucketId, 'pane-0', createdTab.id));

    useUiStore.getState().openModuleInPane(0, 'files');
    useUiStore.setState((prev) => ({
      panes: [
        {
          ...prev.panes[0],
          openTabs: ['files', 'browser'],
          activeTab: 'browser',
          fsViewMode: 'diff',
          openFileTabs: [
            {
              root: '/Users/tester',
              path: 'notes.md',
              pinned: true,
              mode: 'diff',
              isExternal: false,
            },
          ],
        },
        prev.panes[1],
      ],
    }));
    useProjectStore.getState().setDraftRepoIds(['repo-a']);
    useProjectStore.getState().setActiveDraftMountId(nodeId, 'draft:repo-a');

    expect(shouldHandoffWelcomeRightSide(nodeId)).toBe(true);

    const backup = snapshotWelcomeRightSideForRollback(nodeId);
    expect(backup).not.toBeNull();

    // welcome-handoff 模式下右侧栏不得被入场门控延迟或隐藏（Carbon FE P0-1）。
    beginConversationEntrance('sess-new-1', {
      mode: 'welcome-handoff',
      forceInNonBrowser: true,
    });
    expect(isRightSideDeferredForSession('sess-new-1')).toBe(false);
    cancelConversationEntrance();
    beginConversationEntrance('sess-normal-1', {
      mode: 'new-session',
      forceInNonBrowser: true,
    });
    expect(isRightSideDeferredForSession('sess-normal-1')).toBe(true);
    cancelConversationEntrance();

    const createdSession = makeCreatedSession('sess-new-1');
    const handedOff = await handoffWelcomeRightSideToSession(nodeId, createdSession, ['repo-a']);
    expect(handedOff).toBe(true);

    expect(callOrder).toEqual([`rebind:${welcomeBucketId}->sess-new-1`]);
    expect(bridge.rebindSessionSurfaces).toHaveBeenCalledWith(welcomeBucketId, 'sess-new-1');

    const adoptedTabs = useBrowserStore.getState().bySession['sess-new-1']?.byPane['pane-0'].tabs ?? [];
    expect(adoptedTabs).toHaveLength(1);
    expect(adoptedTabs[0]?.id).toBe(createdTab.id);
    expect(adoptedTabs[0]?.surfaceKey).toBe(sessionSurfaceKey('sess-new-1', 'pane-0', createdTab.id));
    expect(useBrowserStore.getState().bySession[welcomeBucketId]).toBeUndefined();

    const cached = getCachedSessionRightSide('sess-new-1', nodeId);
    expect(cached).toBeDefined();
    expect(cached?.hydratedFromServer).toBe(true);
    expect(cached?.payload.right_open).toBe(true);
    expect(cached?.payload.panes[0].open_tabs[0]).toBe('board');
    expect(cached?.payload.panes[0].active_tab).toBe('browser');
    expect(cached?.payload.workspace_context.active_mount_id).toBe('mnt-real-a');
    expect(cached?.payload.panes[0].open_file_tabs[0]).toMatchObject({
      root: EXTERNAL_WORKSPACE_ROOT,
      path: '/Users/tester/notes.md',
      is_external: true,
      mode: 'source',
    });

    // 即使 400ms 持久化已先落盘（dirty=false, revision=1），随后空快照 hydrateSessionFromServer(..., null) 绝不得覆盖已接力状态。
    await flushPendingRightSidePersistence('sess-new-1', nodeId);
    const afterFlush = getCachedSessionRightSide('sess-new-1', nodeId);
    expect(afterFlush?.dirty).toBe(false);
    expect(afterFlush?.revision).toBe(1);
    const afterNullHydrate = hydrateSessionFromServer(
      'sess-new-1',
      null,
      buildSessionRightSideSanitizeContext(createdSession),
      { nodeId, isCurrentActive: true, persistIfDefaultCreated: true },
    );
    expect(afterNullHydrate.payload.panes[0].active_tab).toBe('browser');

    useProjectStore.getState().setDraftRepoIds([]);
    restoreWelcomeRightSideFromBackup(backup!);
    const restoredTabs =
      useBrowserStore.getState().bySession[welcomeBucketId]?.byPane['pane-0'].tabs ?? [];
    expect(restoredTabs).toHaveLength(1);
    expect(restoredTabs[0]?.url).toBe('https://verdor.dev/docs');
    expect(useProjectStore.getState().draftRepoIds).toEqual(['repo-a']);
  });

  it('buildPluginWorkspaceScope 严格隔离 Welcome 草稿多仓与会话缓存键', () => {
    expect(buildPluginWorkspaceScope('/work/a', '', ['repo-a', 'repo-b'])).toBe(
      'draft:repo-a,repo-b::/work/a',
    );
    expect(buildPluginWorkspaceScope('/work/a', 'sess-1', ['repo-a', 'repo-b'])).toBe('/work/a');
    expect(buildPluginWorkspaceScope('', '', [])).toBe('__global__');
  });
});

describe('RightModuleLaunchpad 置灰态与 RightInactiveSurfaceGate 原位引导交互', () => {
  it('Welcome 无项目时启动台对 git 置灰禁用，点击不触发 openModuleInPane，可用模块正常激活', () => {
    useUiStore.setState({ rightSideContextKind: 'welcome' });
    useConnectionStore.setState({ focusedNodeId: 'local-node', activeNodeId: 'local-node' });
    useProjectStore.setState({ registeredRepos: [], draftRepoIds: [] });
    useSessionStore.setState({ activeSessionId: null });

    const html = renderToStaticMarkup(<RightModuleLaunchpad paneIdx={0} />);
    expect(html).toContain('data-pane-open-mod="terminal"');
    expect(html).toContain('data-pane-open-mod="git"');
    expect(html).toContain('aria-disabled="true"');

    const openSpy = vi.spyOn(useUiStore.getState(), 'openModuleInPane');
    const harness = mountHookHarness(hookBridge, RightModuleLaunchpad, { paneIdx: 0 });
    const tree = harness.getTree();
    const gitBtn = findElement(
      tree,
      (el) => (el.props as Record<string, unknown>)['data-pane-open-mod'] === 'git',
    );
    expect(gitBtn).not.toBeNull();
    expect((gitBtn!.props as Record<string, unknown>)['aria-disabled']).toBe(true);
    (gitBtn!.props as { onClick?: () => void }).onClick?.();
    expect(openSpy).not.toHaveBeenCalled();

    const termBtn = findElement(
      tree,
      (el) => (el.props as Record<string, unknown>)['data-pane-open-mod'] === 'terminal',
    );
    expect(termBtn).not.toBeNull();
    (termBtn!.props as { onClick?: () => void }).onClick?.();
    expect(openSpy).toHaveBeenCalledWith(0, 'terminal');
  });

  it('RightInactiveSurfaceGate 渲染友好原因并响应 select_project 桥接回调', () => {
    const onFocusPicker = vi.fn();
    const unsub = onFocusWelcomeProjectPicker(onFocusPicker);
    try {
      const gateProps = {
        tabId: 'git' as const,
        decision: {
          active: false,
          reasonCode: 'workspace_required',
          reasonMessage: '请先选择项目目录',
          inactiveAction: 'select_project' as const,
        },
      };
      const html = renderToStaticMarkup(<RightInactiveSurfaceGate {...gateProps} />);
      expect(html).toContain('请先选择项目目录');
      expect(html).toContain('data-slot="right-inactive-gate-action"');

      const harness = mountHookHarness(hookBridge, RightInactiveSurfaceGate, gateProps);
      const tree = harness.getTree();
      const actionBtn = findElement(
        tree,
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'right-inactive-gate-action',
      );
      expect(actionBtn).not.toBeNull();
      (actionBtn!.props as { onClick?: () => void }).onClick?.();
      expect(onFocusPicker).toHaveBeenCalledTimes(1);

      // open_settings 带 pluginSlot 时应直达已安装插件详情页（Carbon FE P1-4）。
      routerNavigateSpy.mockClear();
      useConnectionStore.setState({ focusedNodeId: 'local-node', activeNodeId: 'local-node' });
      const settingsHarness = mountHookHarness(hookBridge, RightInactiveSurfaceGate, {
        tabId: 'plugin:verdor-github' as const,
        pluginSlot: {
          pluginId: 'verdor-github',
          tabId: 'plugin:verdor-github',
          title: 'GitHub',
          register: true,
        } as never,
        decision: {
          active: false,
          reasonCode: 'settings_required',
          reasonMessage: '请先配置插件设置',
          inactiveAction: 'open_settings' as const,
        },
      });
      const settingsBtn = findElement(
        settingsHarness.getTree(),
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'right-inactive-gate-action',
      );
      (settingsBtn!.props as { onClick?: () => void }).onClick?.();
      expect(routerNavigateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          to: '/nodes/$nodeId/market',
          params: { nodeId: 'local-node' },
          search: { view: 'installed', tab: 'plugins', plugin: 'verdor-github' },
        }),
      );
    } finally {
      unsub();
    }
  });
});

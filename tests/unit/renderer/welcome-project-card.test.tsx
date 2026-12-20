/**
 * `[Test]` 首页欢迎舞台「素笺双栏」快速工作区与项目选择卡及欢迎态顶栏收敛单元测试（`design/0074`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import { TitleBar } from '@/app/layout/TitleBar';
import { createVerdorRouter } from '@/app/routes';
import {
  WelcomeProjectCard,
  resolveWelcomeWorkspaceContext,
  toggleWelcomeWorkspaceSelection,
} from '@/features/project-library';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';

const sampleRepos: RegisteredRepo__Output[] = [
  {
    repoId: 'r-doc',
    displayName: 'VerdorDocument',
    originRootPath: '/Users/demo/VerdorDocument',
    description: '',
    tags: [],
    createdUnixMs: '1',
    updatedUnixMs: '1',
    revision: '1',
  },
  {
    repoId: 'r-desktop',
    displayName: 'VerdorDesktop',
    originRootPath: '/Users/demo/VerdorDesktop',
    description: '',
    tags: [],
    createdUnixMs: '1',
    updatedUnixMs: '1',
    revision: '1',
  },
  {
    repoId: 'r-daemon',
    displayName: 'VerdorDaemon',
    originRootPath: '/Users/demo/VerdorDaemon',
    description: '',
    tags: [],
    createdUnixMs: '1',
    updatedUnixMs: '1',
    revision: '1',
  },
  {
    repoId: 'r-cli',
    displayName: 'VerdorCLI',
    originRootPath: '/Users/demo/VerdorCLI',
    description: '',
    tags: [],
    createdUnixMs: '1',
    updatedUnixMs: '1',
    revision: '1',
  },
  {
    repoId: 'r-bamboo',
    displayName: 'bamboo-base',
    originRootPath: '/Users/demo/bamboo-base',
    description: '',
    tags: [],
    createdUnixMs: '1',
    updatedUnixMs: '1',
    revision: '1',
  },
];

const samplePresets: WorkspacePreset__Output[] = [
  {
    workspaceId: 'ws-desktop',
    name: '桌面联调',
    description: '',
    pinned: false,
    repoIds: ['r-desktop', 'r-daemon', 'r-doc'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    workspaceId: 'ws-all',
    name: '幽篁全仓',
    description: '',
    pinned: false,
    repoIds: ['r-desktop', 'r-daemon', 'r-doc', 'r-cli'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
  {
    workspaceId: 'ws-broken',
    name: '旧组合',
    description: '',
    pinned: false,
    repoIds: ['r-doc', 'r-missing'],
    revision: '1',
    createdUnixMs: '1',
    updatedUnixMs: '1',
  },
];

afterEach(() => {
  vi.restoreAllMocks();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useConnectionStore.setState({
    activeNodeId: null,
    connection: { ...useConnectionStore.getState().connection, status: 'disconnected' },
  });
});

describe('design/0074：欢迎舞台「素笺双栏」与欢迎态顶栏收敛', () => {
  it('resolveWelcomeWorkspaceContext 正确区分基准工作区成员、额外项目与失效预设', () => {
    const ctx = resolveWelcomeWorkspaceContext(
      ['r-desktop', 'r-daemon', 'r-doc', 'r-cli', 'r-bamboo'],
      samplePresets,
      sampleRepos,
      'ws-desktop',
    );
    expect(ctx.anchorPreset?.workspaceId).toBe('ws-desktop');
    expect([...ctx.memberSet]).toEqual(['r-desktop', 'r-daemon', 'r-doc']);
    expect(ctx.extraRepoIds).toEqual(['r-cli', 'r-bamboo']);
    expect(ctx.missingCountByWorkspaceId['ws-broken']).toBe(1);

    // 未显式指定基准时自动匹配被完整包含的精确工作区
    const exactCtx = resolveWelcomeWorkspaceContext(
      ['r-doc', 'r-desktop', 'r-daemon', 'r-cli'],
      samplePresets,
      sampleRepos,
    );
    expect(exactCtx.anchorPreset?.workspaceId).toBe('ws-all');
    expect(exactCtx.extraRepoIds).toEqual([]);
  });

  it('toggleWelcomeWorkspaceSelection 覆盖基准切换、精确取消与 Shift/⌘ 并集叠加', () => {
    const wsDesktop = samplePresets[0];
    const wsAll = samplePresets[1];

    // 普通点击切换到目标工作区
    const switched = toggleWelcomeWorkspaceSelection(['r-bamboo'], wsDesktop, { additive: false });
    expect(switched.nextRepoIds).toEqual(['r-desktop', 'r-daemon', 'r-doc']);
    expect(switched.nextAnchorId).toBe('ws-desktop');

    // 再次普通点击已精确命中的工作区则清空
    const cleared = toggleWelcomeWorkspaceSelection(
      ['r-desktop', 'r-daemon', 'r-doc'],
      wsDesktop,
      { additive: false },
    );
    expect(cleared.nextRepoIds).toEqual([]);
    expect(cleared.cleared).toBe(true);

    // 叠加点击按顺序追加缺失成员
    const merged = toggleWelcomeWorkspaceSelection(
      ['r-desktop', 'r-daemon', 'r-doc'],
      wsAll,
      { additive: true },
    );
    expect(merged.nextRepoIds).toEqual(['r-desktop', 'r-daemon', 'r-doc', 'r-cli']);
    expect(merged.addedCount).toBe(1);

    // 叠加点击已完整包含的工作区则剔除其成员
    const removed = toggleWelcomeWorkspaceSelection(
      ['r-desktop', 'r-daemon', 'r-doc', 'r-bamboo'],
      wsDesktop,
      { additive: true },
    );
    expect(removed.nextRepoIds).toEqual(['r-bamboo']);
  });

  it('TitleBar 在欢迎路由隐藏项目与技能胶囊，进入会话路由后恢复展示', async () => {
    useConnectionStore.setState({
      activeNodeId: 'local',
      connection: { ...useConnectionStore.getState().connection, status: 'connected' },
    });
    useProjectStore.setState({ registeredRepos: sampleRepos, draftRepoIds: ['r-doc'] });
    const welcomeRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local/'] }),
    });
    await welcomeRouter.load();
    const welcomeHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: welcomeRouter,
        children: React.createElement(TitleBar),
      }),
    );
    expect(welcomeHtml).toContain('data-slot="title-bar-draft-title"');
    expect(welcomeHtml).not.toContain('data-slot="project-mount-capsule"');
    expect(welcomeHtml).not.toContain('data-slot="session-skills-popover"');

    // 会话路由保留顶栏项目与技能胶囊
    const baseView = useSessionStore.getState().view;
    useSessionStore.setState({
      activeSessionId: 's-1',
      view: {
        ...baseView,
        session: {
          sessionId: 's-1',
          projectId: 'proj-1',
          title: '测试会话',
          workspaceRoot: '/Users/demo/VerdorDesktop',
          effectiveCwd: '',
          worktreePath: '',
          worktreeBranch: '',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          harnessCapabilities: null,
          externalSessionId: '',
          instructionMeta: null,
          status: 'SESSION_STATUS_IDLE',
          mountedRepos: [],
          parentSessionId: '',
          subsessionDepth: 0,
          createdAtUnixMs: '1',
          updatedAtUnixMs: '1',
          messageCount: 1,
          lastPromptPreview: '',
          activeSkills: [],
        } as never,
      },
    });
    const sessionRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local/sessions/s-1'] }),
    });
    await sessionRouter.load();
    const sessionHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: sessionRouter,
        children: React.createElement(TitleBar),
      }),
    );
    expect(sessionHtml).toContain('data-slot="project-mount-capsule"');
    expect(sessionHtml).toContain('data-slot="session-skills-popover"');
  });

  it('WelcomeProjectCard 正确渲染左右分栏组合态、折叠单行条、空库、无预设与旧版降级态', () => {
    // 1. 组合态：桌面联调（3 成员）+ 额外 2 项目（共 5 项）
    useProjectStore.setState({
      registeredRepos: sampleRepos,
      workspacePresets: samplePresets,
      draftRepoIds: ['r-desktop', 'r-daemon', 'r-doc', 'r-cli', 'r-bamboo'],
      presetsUnsupported: false,
      loadingRepos: false,
    });
    const comboHtml = renderToStaticMarkup(React.createElement(WelcomeProjectCard));
    expect(comboHtml).toContain('data-slot="welcome-workspace-rail"');
    expect(comboHtml).toContain('data-slot="welcome-repo-roster"');
    expect(comboHtml).toContain('data-state="included"');
    expect(comboHtml).toContain('含 2 额外');
    expect(comboHtml).toContain('data-repo-id="r-desktop" data-kind="member"');
    expect(comboHtml).toContain('data-repo-id="r-cli" data-kind="extra"');
    expect(comboHtml).toContain('data-slot="session-skills-popover"');
    expect(comboHtml).toContain('技能');

    // 2. 折叠态：单行书签条保留工作区、+2 角标与计数
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(WelcomeProjectCard, { defaultCollapsed: true }),
    );
    expect(collapsedHtml).toContain('data-collapsed="true"');
    expect(collapsedHtml).not.toContain('data-slot="welcome-repo-roster"');
    expect(collapsedHtml).toContain('桌面联调');
    expect(collapsedHtml).toContain('5 项');

    // 3. 空选态：显示温和提示「点选或直接提问」且无清空按钮
    useProjectStore.setState({ draftRepoIds: [] });
    const emptySelHtml = renderToStaticMarkup(React.createElement(WelcomeProjectCard));
    expect(emptySelHtml).toContain('点选或直接提问');
    expect(emptySelHtml).not.toContain('data-slot="welcome-project-clear"');

    // 4. 无预设态：自动隐藏左栏
    useProjectStore.setState({ workspacePresets: [], presetsUnsupported: true });
    const noPresetHtml = renderToStaticMarkup(React.createElement(WelcomeProjectCard));
    expect(noPresetHtml).not.toContain('data-slot="welcome-workspace-rail"');
    expect(noPresetHtml).toContain('data-slot="welcome-repo-roster"');

    // 5. 项目库为空：单行引导与添加项目按钮
    useProjectStore.setState({ registeredRepos: [], workspacePresets: [] });
    const emptyLibHtml = renderToStaticMarkup(React.createElement(WelcomeProjectCard));
    expect(emptyLibHtml).toContain('data-mode="empty-library"');
    expect(emptyLibHtml).toContain('添加项目');

    // 6. 旧版单目录降级态
    const legacyHtml = renderToStaticMarkup(
      React.createElement(WelcomeProjectCard, {
        legacyDaemonMode: true,
        legacyWorkspaceRoot: '/Users/demo/VerdorDesktop',
      }),
    );
    expect(legacyHtml).toContain('data-mode="legacy"');
    expect(legacyHtml).toContain('工作区：VerdorDesktop');
  });
});

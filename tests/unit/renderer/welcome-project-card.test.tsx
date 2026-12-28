/**
 * `[Test]` 首页欢迎舞台「素笺双栏」快速工作区与项目选择卡及欢迎态顶栏收敛单元测试（`design/0074`）。
 */

import fs from 'node:fs';
import path from 'node:path';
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
    workspaceId: 'ws-cli-daemon',
    name: '终端联调',
    description: '',
    pinned: false,
    repoIds: ['r-cli', 'r-daemon'],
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
  it('resolveWelcomeWorkspaceContext 支持同时命中多个虚拟工作区、区分部分命中与额外项目并隔离失效预设', () => {
    // 1. 同时包含「桌面联调」与「终端联调」（也因此覆盖「幽篁全仓」），再额外多选 bamboo-base
    const multiCtx = resolveWelcomeWorkspaceContext(
      ['r-desktop', 'r-daemon', 'r-doc', 'r-cli', 'r-bamboo'],
      samplePresets,
      sampleRepos,
    );
    expect([...multiCtx.includedWorkspaceIds]).toEqual(['ws-desktop', 'ws-cli-daemon', 'ws-all']);
    expect([...multiCtx.memberSet]).toEqual(['r-desktop', 'r-daemon', 'r-doc', 'r-cli']);
    expect(multiCtx.extraRepoIds).toEqual(['r-bamboo']);
    expect(multiCtx.missingCountByWorkspaceId['ws-broken']).toBe(1);

    // 2. 仅选中「桌面联调」时，「终端联调」与「幽篁全仓」因共享项目呈部分命中
    const partialCtx = resolveWelcomeWorkspaceContext(
      ['r-desktop', 'r-daemon', 'r-doc'],
      samplePresets,
      sampleRepos,
    );
    expect([...partialCtx.includedWorkspaceIds]).toEqual(['ws-desktop']);
    expect(partialCtx.matchedCountByWorkspaceId['ws-cli-daemon']).toBe(1);
    expect(partialCtx.matchedCountByWorkspaceId['ws-all']).toBe(3);
    expect(partialCtx.extraRepoIds).toEqual([]);
  });

  it('toggleWelcomeWorkspaceSelection 原生支持多选并集叠加、共享成员保护反选与超集/子集切换', () => {
    const wsDesktop = samplePresets[0]!;
    const wsCliDaemon = samplePresets[1]!;
    const wsAll = samplePresets[2]!;
    const validPresets = [wsDesktop, wsCliDaemon, wsAll];

    // 1. 已有手选项目时，直接点「桌面联调」按顺序并集追加（不清空既有选择）
    const addedDesktop = toggleWelcomeWorkspaceSelection(['r-bamboo'], wsDesktop, validPresets);
    expect(addedDesktop.nextRepoIds).toEqual(['r-bamboo', 'r-desktop', 'r-daemon', 'r-doc']);
    expect(addedDesktop.addedCount).toBe(3);

    // 2. 继续直接点「终端联调」，与「桌面联调」多选叠加，共享的 r-daemon 去重不重复
    const addedCli = toggleWelcomeWorkspaceSelection(
      ['r-desktop', 'r-daemon', 'r-doc'],
      wsCliDaemon,
      [wsDesktop, wsCliDaemon],
    );
    expect(addedCli.nextRepoIds).toEqual(['r-desktop', 'r-daemon', 'r-doc', 'r-cli']);
    expect(addedCli.addedCount).toBe(1);

    // 3. 再次点击「终端联调」取消：仅移除其独占成员 r-cli，保留仍归属「桌面联调」的共享成员 r-daemon
    const removedCli = toggleWelcomeWorkspaceSelection(
      ['r-desktop', 'r-daemon', 'r-doc', 'r-cli'],
      wsCliDaemon,
      [wsDesktop, wsCliDaemon],
    );
    expect(removedCli.nextRepoIds).toEqual(['r-desktop', 'r-daemon', 'r-doc']);
    expect(removedCli.removedCount).toBe(1);

    // 4. 点选超集「幽篁全仓」后再次点击它取消：不被被动命中的真子集卡住，直接清空整组（保留手选 r-bamboo）
    const removedSuperset = toggleWelcomeWorkspaceSelection(
      ['r-bamboo', 'r-desktop', 'r-daemon', 'r-doc', 'r-cli'],
      wsAll,
      validPresets,
    );
    expect(removedSuperset.nextRepoIds).toEqual(['r-bamboo']);
    expect(removedSuperset.removedCount).toBe(4);

    // 5. 超集选中时点击其真子集「桌面联调」：明确移除该子集的 3 个项目，绝不静默无响应
    const removedSubset = toggleWelcomeWorkspaceSelection(
      ['r-desktop', 'r-daemon', 'r-doc', 'r-cli'],
      wsDesktop,
      validPresets,
    );
    expect(removedSubset.nextRepoIds).toEqual(['r-cli']);
    expect(removedSubset.removedCount).toBe(3);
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

  it('WelcomeProjectCard 正确渲染多选工作区组合态、部分命中态、折叠单行条、空库、无预设与旧版降级态', () => {
    // 1. 多选组合态：同时命中「桌面联调」「终端联调」「幽篁全仓」（4 成员）+ 额外 1 项目 bamboo-base（共 5 项）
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
    expect(comboHtml).toContain('data-workspace-id="ws-desktop" data-state="included" aria-pressed="true"');
    expect(comboHtml).toContain('data-workspace-id="ws-cli-daemon" data-state="included" aria-pressed="true"');
    expect(comboHtml).toContain('data-workspace-id="ws-all" data-state="included" aria-pressed="true"');
    expect(comboHtml).toContain('含 1 额外');
    expect(comboHtml).toContain('data-repo-id="r-desktop" data-kind="member"');
    expect(comboHtml).toContain('data-repo-id="r-cli" data-kind="member"');
    expect(comboHtml).toContain('data-repo-id="r-bamboo" data-kind="extra"');
    expect(comboHtml).toContain('data-slot="session-skills-popover"');
    expect(comboHtml).toContain('技能');

    // 1b. 部分命中态：仅选「桌面联调」时，「终端联调」显示部分命中 1/2
    useProjectStore.setState({ draftRepoIds: ['r-desktop', 'r-daemon', 'r-doc'] });
    const partialHtml = renderToStaticMarkup(React.createElement(WelcomeProjectCard));
    expect(partialHtml).toContain('data-workspace-id="ws-desktop" data-state="included" aria-pressed="true"');
    expect(partialHtml).toContain('data-workspace-id="ws-cli-daemon" data-state="partial" aria-pressed="false"');
    expect(partialHtml).toContain('1/2');

    // 2. 折叠态：单行书签条同时高亮所有已选工作区并保留计数
    useProjectStore.setState({ draftRepoIds: ['r-desktop', 'r-daemon', 'r-doc', 'r-cli', 'r-bamboo'] });
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(WelcomeProjectCard, { defaultCollapsed: true }),
    );
    expect(collapsedHtml).toContain('data-collapsed="true"');
    expect(collapsedHtml).not.toContain('data-slot="welcome-repo-roster"');
    expect(collapsedHtml).toContain('data-workspace-id="ws-desktop" data-state="included"');
    expect(collapsedHtml).toContain('data-workspace-id="ws-cli-daemon" data-state="included"');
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

  it('花名册滚动视口锁定 overflow-x-hidden、子项零负外边距，并启用容器查询与透明滚动条角落', () => {
    useProjectStore.setState({
      registeredRepos: sampleRepos,
      workspacePresets: samplePresets,
      draftRepoIds: ['r-desktop', 'r-daemon', 'r-doc'],
      presetsUnsupported: false,
      loadingRepos: false,
    });
    const html = renderToStaticMarkup(React.createElement(WelcomeProjectCard));

    // 卡片与右侧花名册使用容器查询而非纯视口断点，且外框圆角与下方输入舱统一为 rounded-xl（12px）
    expect(html).toContain('@container/welcome-card');
    expect(html).toContain('@container/welcome-roster');
    expect(html).toContain('rounded-xl');
    expect(html).not.toContain('rounded-2xl');
    expect(html).not.toContain('rounded-t-2xl');
    expect(html).not.toContain('rounded-l-2xl');

    // 花名册滚动容器显式禁用横向滚动条，避免负外边距或纵轴滚动条连锁触发横向滚动条
    const rosterMatch = html.match(/<div[^>]*data-slot="welcome-repo-roster"[^>]*>/);
    expect(rosterMatch?.[0]).toBeTruthy();
    expect(rosterMatch?.[0]).toContain('overflow-x-hidden');
    expect(rosterMatch?.[0]).toContain('overflow-y-auto');

    // 顶栏顺序：原地向左展开的搜索框 → 添加项目 → 技能，且添加项目不再混入下方花名册网格
    const toolbarStart = html.indexOf('data-slot="welcome-project-toolbar"');
    const rosterStart = html.indexOf('data-slot="welcome-repo-roster"');
    expect(toolbarStart).toBeGreaterThan(-1);
    expect(rosterStart).toBeGreaterThan(toolbarStart);
    const toolbarSlice = html.slice(toolbarStart, rosterStart);
    const rosterSlice = html.slice(rosterStart);
    const searchIdx = toolbarSlice.indexOf('data-slot="welcome-project-search"');
    const addBtnIdx = toolbarSlice.indexOf('data-slot="welcome-add-repo-btn"');
    const skillsIdx = toolbarSlice.indexOf('data-slot="session-skills-popover"');
    expect(searchIdx).toBeGreaterThan(-1);
    expect(addBtnIdx).toBeGreaterThan(searchIdx);
    expect(skillsIdx).toBeGreaterThan(addBtnIdx);
    expect(rosterSlice).not.toContain('data-slot="welcome-add-repo-btn"');

    // 花名册内部按钮严禁使用 -mx-* / -ml-* / -mr-* 负水平外边距（否则会被滚动视口裁切并触发横向溢出）
    const repoButtons = html.match(/<button[^>]*data-slot="welcome-(?:repo-item|add-repo-btn)"[^>]*>/g) ?? [];
    expect(repoButtons.length).toBe(sampleRepos.length + 1);
    for (const btn of repoButtons) {
      expect(btn).not.toMatch(/\b-m[xlr]-/);
    }

    // 全局样式须定义透明 ::-webkit-scrollbar-corner，防止双轴滚动交汇时在暗色模式下出现白块
    const globalsCss = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(globalsCss).toMatch(/::-webkit-scrollbar-corner\s*\{[^}]*background:\s*transparent/);
    expect(globalsCss).toMatch(
      /\.verdor-floating-scrollbar::-webkit-scrollbar-corner\s*\{[^}]*background:\s*transparent/,
    );
  });
});

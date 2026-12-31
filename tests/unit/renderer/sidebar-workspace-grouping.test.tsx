import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectMount__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import {
  ProjectTree,
  SidebarPanel,
  buildSidebarStatusSections,
  buildSidebarWorkspaceSections,
  flattenSidebarSectionsToVirtualRows,
  formatSessionMountBadge,
  matchSessionWorkspacePresets,
} from '@/features/sidebar';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement } from './helpers/settings-test-harness';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
  useLocation: () => '/nodes/local-node',
  useRouter: () => undefined,
}));

vi.mock('@/stores/archive.store', async (original) => {
  const actual = await original<typeof import('@/stores/archive.store')>();
  const { useArchiveStore: store } = actual;
  return {
    ...actual,
    useArchiveStore: Object.assign(
      (select?: (s: ReturnType<typeof store.getState>) => unknown) =>
        select ? select(store.getState()) : store.getState(),
      store,
    ),
  };
});

vi.mock('@/stores/ui.store', async (original) => {
  const actual = await original<typeof import('@/stores/ui.store')>();
  const { useUiStore: store } = actual;
  return {
    ...actual,
    useUiStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

vi.mock('@/stores/project.store', async (original) => {
  const actual = await original<typeof import('@/stores/project.store')>();
  const { useProjectStore: store } = actual;
  return {
    ...actual,
    useProjectStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

vi.mock('@/stores/session.store', async (original) => {
  const actual = await original<typeof import('@/stores/session.store')>();
  const { useSessionStore: store } = actual;
  return {
    ...actual,
    useSessionStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

vi.mock('@/stores/connection.store', async (original) => {
  const actual = await original<typeof import('@/stores/connection.store')>();
  const { useConnectionStore: store } = actual;
  return {
    ...actual,
    useConnectionStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

function makeMount(repoId: string, alias: string, rootPath?: string): ProjectMount__Output {
  const path = rootPath ?? `/workspace/${alias}`;
  return {
    mountId: `m-${alias}`,
    repoId,
    mountAlias: alias,
    originRootPath: path,
    activeTargetPath: path,
    activeWorktreeBranch: 'main',
    status: 'active',
    isWorktree: false,
    sortOrder: 0,
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
  };
}

function makePreset(
  id: string,
  name: string,
  repoIds: string[],
  overrides: Partial<WorkspacePreset__Output> = {},
): WorkspacePreset__Output {
  return {
    workspaceId: id,
    name,
    repoIds,
    revision: '1',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
    description: '',
    pinned: false,
    ...overrides,
  };
}

function makeSession(
  sessionId: string,
  title: string,
  mounts: ProjectMount__Output[],
  overrides: Partial<SessionSummary__Output> = {},
): SessionSummary__Output {
  return {
    sessionId,
    title,
    projectId: mounts.length > 0 ? `proj-${sessionId}` : '',
    workspaceRoot: mounts[0]?.originRootPath ?? '',
    effectiveCwd: mounts[0]?.originRootPath ?? '',
    mountedRepos: mounts,
    harnessKind: 'HARNESS_KIND_BAMBOO',
    turnStatus: 'TURN_STATUS_COMPLETED',
    latestSeq: '10',
    lastReadSeq: '10',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
    pinned: false,
    tags: [],
    ...overrides,
  } as SessionSummary__Output;
}

function makeRepo(repoId: string, name: string, rootPath?: string): RegisteredRepo__Output {
  return {
    repoId,
    displayName: name,
    originRootPath: rootPath ?? `/workspace/${name}`,
    description: '',
    tags: [],
    tagRefs: [],
    revision: '1',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
  };
}

afterEach(() => {
  navigate.mockReset();
  useArchiveStore.setState(useArchiveStore.getInitialState(), true);
  useConnectionStore.setState(useConnectionStore.getInitialState(), true);
  useProjectStore.setState(useProjectStore.getInitialState(), true);
  useSessionStore.setState(useSessionStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
});

describe('侧栏虚拟工作区权重匹配与多对多分组视图', () => {
  it('单条卡片徽标按命中数 → 覆盖率 → 置顶优先选主工作区，区外额外项目追加 +N', () => {
    const wsFull = makePreset('ws-full', '幽篁全栈', ['r1', 'r2', 'r3', 'r4', 'r5']);
    const wsFocused = makePreset('ws-focused', '前端双仓', ['r1', 'r2']);
    const wsOps = makePreset('ws-ops', '运维配置', ['r6', 'r7']);
    const wsPinnedTie = makePreset('ws-pinned', '置顶精选', ['r1', 'r2'], { pinned: true });

    // 1. 仅选用工作区内的 3 个仓：直接显示「幽篁全栈」，不带 +N
    const sPartial = makeSession('s1', '部分挂仓', [
      makeMount('r1', 'VerdorDocument'),
      makeMount('r2', 'VerdorDesktop'),
      makeMount('r3', 'VerdorDaemon'),
    ]);
    const partialBadge = formatSessionMountBadge(sPartial, {}, [wsFull, wsOps]);
    expect(partialBadge?.kind).toBe('workspace');
    expect(partialBadge?.label).toBe('幽篁全栈');

    // 2. 跨两个工作区：命中 wsFull 3 仓 + wsOps 1 仓 → 权重最高为 wsFull，额外 1 仓显示 +1
    const sCross = makeSession('s2', '跨区排查', [
      makeMount('r1', 'VerdorDocument'),
      makeMount('r2', 'VerdorDesktop'),
      makeMount('r3', 'VerdorDaemon'),
      makeMount('r6', 'Infra'),
    ]);
    const crossMatches = matchSessionWorkspacePresets(sCross, {}, [wsOps, wsFull]);
    expect(crossMatches.map((m) => m.preset.workspaceId)).toEqual(['ws-full', 'ws-ops']);
    expect(crossMatches[0]?.matchedCount).toBe(3);
    expect(crossMatches[0]?.extraMountCount).toBe(1);
    const crossBadge = formatSessionMountBadge(sCross, {}, [wsOps, wsFull]);
    expect(crossBadge?.kind).toBe('workspace');
    expect(crossBadge?.label).toBe('幽篁全栈 +1');

    // 3. 命中数相同（均为 2）：覆盖率 2/2 (100%) 胜过 2/5 (40%)
    const sTieCount = makeSession('s3', '同命中比覆盖率', [
      makeMount('r1', 'VerdorDocument'),
      makeMount('r2', 'VerdorDesktop'),
    ]);
    expect(formatSessionMountBadge(sTieCount, {}, [wsFull, wsFocused])?.label).toBe('前端双仓');

    // 4. 命中数与覆盖率均相同：置顶工作区胜出
    expect(formatSessionMountBadge(sTieCount, {}, [wsFocused, wsPinnedTie])?.label).toBe('置顶精选');

    // 5. 缺 repoId 的老挂载通过路径反查 registeredRepos 命中虚拟工作区
    const sLegacyPath = makeSession('s4', '路径反查', [makeMount('', 'VerdorDesktop', '/workspace/VerdorDesktop/')]);
    const legacyBadge = formatSessionMountBadge(
      sLegacyPath,
      {},
      [wsFocused],
      [makeRepo('r2', 'VerdorDesktop', '/workspace/VerdorDesktop')],
    );
    expect(legacyBadge?.kind).toBe('workspace');
    expect(legacyBadge?.label).toBe('前端双仓');

    // 6. 未命中任何工作区的散装仓库仍走原有 RepoName +N（kind: 'project'）
    const sLoose = makeSession('s5', '散装多仓', [
      makeMount('r98', 'Foo'),
      makeMount('r99', 'Bar'),
    ]);
    const looseBadge = formatSessionMountBadge(sLoose, {}, [wsFull]);
    expect(looseBadge?.kind).toBe('project');
    expect(looseBadge?.label).toBe('Foo +1');
  });

  it('分组视图对所有命中工作区均展示（多对多不漏项），隐藏空工作区，置顶组内靠前并拆分兜底组', () => {
    const wsA = makePreset('ws-a', '幽篁全栈', ['r1', 'r2', 'r3']);
    const wsB = makePreset('ws-b', '运维配置', ['r4', 'r5'], { pinned: true });
    const wsEmpty = makePreset('ws-empty', '空工作区', ['r999']);

    const sCross = makeSession(
      's-cross',
      '跨工作区协作',
      [makeMount('r1', 'Desktop'), makeMount('r2', 'Daemon'), makeMount('r4', 'Infra')],
      { updatedUnixMs: '1700000005000' },
    );
    const sPinnedInA = makeSession(
      's-pin-a',
      '置顶架构讨论',
      [makeMount('r3', 'CLI')],
      { pinned: true, updatedUnixMs: '1700000001000' },
    );
    const sOtherProj = makeSession(
      's-other',
      '独立仓库排查',
      [makeMount('r88', 'Standalone')],
      { updatedUnixMs: '1700000004000' },
    );
    const sFree = makeSession('s-free', '闲聊设计思路', [], {
      updatedUnixMs: '1700000003000',
    });

    const sections = buildSidebarWorkspaceSections({
      sessions: [sCross, sPinnedInA, sOtherProj, sFree],
      activeSessionId: null,
      workspacePresets: [wsA, wsB, wsEmpty],
      pinnedSessionIds: ['s-pin-a'],
    });

    // 置顶工作区 wsB 在前，接着 wsA，再是「其他项目」与「自由对话」，空工作区 wsEmpty 不出现
    expect(sections.map((s) => s.id)).toEqual([
      'ws:ws-b',
      'ws:ws-a',
      'ungrouped_projects',
      'free_chats',
    ]);
    // 跨区会话 sCross 在 wsB（仅挂 1 仓）和 wsA（挂 2 仓）中都出现
    expect(sections[0]?.items.map((i) => i.session.sessionId)).toEqual(['s-cross']);
    // wsA 内置顶会话 s-pin-a 排在最前，即便更新时间更早
    expect(sections[1]?.items.map((i) => i.session.sessionId)).toEqual(['s-pin-a', 's-cross']);
    expect(sections[2]?.items.map((i) => i.session.sessionId)).toEqual(['s-other']);
    expect(sections[3]?.items.map((i) => i.session.sessionId)).toEqual(['s-free']);

    // 虚拟化拍平必须为跨多组的同一会话生成唯一行键并标记 hasDuplicateSessionRows；
    // 且工作区分组内左下角不再重复展示工作区名，仅在有区外额外项目时显示 +N
    const flat = flattenSidebarSectionsToVirtualRows(sections, {});
    expect(flat.hasDuplicateSessionRows).toBe(true);
    const sessionRows = flat.rows.filter((r) => r.kind === 'session');
    const sessionRowKeys = sessionRows.map((r) => r.key);
    expect(new Set(sessionRowKeys).size).toBe(sessionRowKeys.length);

    const crossInWsB = sessionRows.find(
      (r) => r.sectionId === 'ws:ws-b' && r.item.session.sessionId === 's-cross',
    );
    const crossInWsA = sessionRows.find(
      (r) => r.sectionId === 'ws:ws-a' && r.item.session.sessionId === 's-cross',
    );
    const pinInWsA = sessionRows.find(
      (r) => r.sectionId === 'ws:ws-a' && r.item.session.sessionId === 's-pin-a',
    );
    const otherInFallback = sessionRows.find(
      (r) => r.sectionId === 'ungrouped_projects' && r.item.session.sessionId === 's-other',
    );
    const freeInFallback = sessionRows.find(
      (r) => r.sectionId === 'free_chats' && r.item.session.sessionId === 's-free',
    );
    // s-cross 共 3 仓：在 wsB（命中 1 仓）显示额外 +2；在 wsA（命中 2 仓）显示额外 +1
    expect(crossInWsB?.rowMountBadgeKind).toBe('extra');
    expect(crossInWsB?.rowMountBadgeLabel).toBe('+2');
    expect(crossInWsA?.rowMountBadgeKind).toBe('extra');
    expect(crossInWsA?.rowMountBadgeLabel).toBe('+1');
    // s-pin-a 全部在 wsA 内（0 额外项目）：静默隐藏左下角徽标
    expect(pinInWsA?.rowMountBadgeKind).toBe('hidden');
    expect(pinInWsA?.rowMountBadgeLabel).toBeNull();
    // 兜底组「其他项目」保留具体仓库名，「自由对话」组不重复写自由对话
    expect(otherInFallback?.rowMountBadgeKind).toBe('project');
    expect(otherInFallback?.rowMountBadgeLabel).toBe('Standalone');
    expect(freeInFallback?.rowMountBadgeKind).toBe('hidden');
    expect(freeInFallback?.rowMountBadgeLabel).toBeNull();

    // 搜索虚拟工作区名可命中该工作区下的全部关联对话（状态视图与分组视图均生效）
    const searchedStatus = buildSidebarStatusSections({
      sessions: [sCross, sPinnedInA, sOtherProj, sFree],
      activeSessionId: null,
      workspacePresets: [wsA, wsB],
      query: '运维配置',
    });
    expect(searchedStatus.flatMap((s) => s.items.map((i) => i.session.sessionId))).toEqual([
      's-cross',
    ]);
  });

  it('SidebarPanel 渲染状态/分组/对话三段 ButtonGroup，对话模式仅保留纯自由对话，分组模式支持组头快捷新建', () => {
    const ws = makePreset('ws-verdor', '幽篁全栈', ['r1', 'r2']);
    const sess = makeSession('s-1', '优化侧栏', [
      makeMount('r1', 'VerdorDocument'),
      makeMount('r2', 'VerdorDesktop'),
    ]);
    const freeSess = makeSession('s-free-only', '纯粹自由闲聊', []);

    useConnectionStore.setState({ activeNodeId: 'local-node' });
    useProjectStore.setState({ workspacePresets: [ws] });
    useSessionStore.setState({ sessions: [sess, freeSess] });
    useUiStore.setState({ sidebarViewMode: 'status', sidebarQuery: '' });

    const statusHtml = renderToStaticMarkup(<SidebarPanel integrated />);
    expect(statusHtml).toContain('data-slot="sidebar-view-mode"');
    expect(statusHtml).toContain('data-slot="sidebar-view-mode-status"');
    expect(statusHtml).toContain('data-slot="sidebar-view-mode-workspace"');
    expect(statusHtml).toContain('data-slot="sidebar-view-mode-free"');
    expect(statusHtml).toContain('grid-cols-3');
    // 状态视图中卡片左下角即已升级为虚拟工作区微标
    expect(statusHtml).toContain('data-mount-kind="workspace"');
    expect(statusHtml).toContain('幽篁全栈');

    // 置顶会话：置顶图标位于时间最右侧并携带左滑样式类，操作按钮无深色 bg-background 底色
    const pinnedSess = makeSession('s-pin-visual', '置顶测试', [makeMount('r1', 'VerdorDocument')], {
      pinned: true,
    });
    useSessionStore.setState({ sessions: [pinnedSess, sess, freeSess] });
    useUiStore.setState({ sidebarViewMode: 'status', pinnedSessionIds: ['s-pin-visual'] });
    const pinnedHtml = renderToStaticMarkup(<SidebarPanel integrated />);
    const metaStart = pinnedHtml.indexOf('data-slot="session-meta-time"');
    const metaSlice = pinnedHtml.slice(metaStart, metaStart + 500);
    const timeIdx = metaSlice.indexOf('session-row-time');
    const pinIdx = metaSlice.indexOf('data-slot="session-pin-indicator"');
    expect(timeIdx).toBeGreaterThan(-1);
    expect(pinIdx).toBeGreaterThan(timeIdx);
    expect(metaSlice).toContain('session-row-pin');
    expect(pinnedHtml).not.toContain('bg-background/85');
    useSessionStore.setState({ sessions: [sess, freeSess] });
    useUiStore.setState({ pinnedSessionIds: [] });

    // 切到「对话」模式：仅保留纯自由对话，过滤掉所有工作区/项目对话
    useUiStore.setState({ sidebarViewMode: 'free' });
    const freeHtml = renderToStaticMarkup(<SidebarPanel integrated />);
    expect(freeHtml).toContain('data-view-mode="free-only"');
    expect(freeHtml).toContain('纯粹自由闲聊');
    expect(freeHtml).not.toContain('优化侧栏');
    expect(freeHtml).not.toContain('data-slot="session-mount-badge"');

    // 无纯自由对话时展示专属空态文案
    useSessionStore.setState({ sessions: [sess] });
    const emptyFreeHtml = renderToStaticMarkup(<SidebarPanel integrated />);
    expect(emptyFreeHtml).toContain('暂无自由对话');
    useSessionStore.setState({ sessions: [sess, freeSess] });

    // 切入归档视图时自动隐藏状态/分组/对话切换器
    useArchiveStore.setState({ supported: true, viewing: true });
    const archiveHtml = renderToStaticMarkup(<SidebarPanel integrated />);
    expect(archiveHtml).not.toContain('data-slot="sidebar-view-mode"');
    useArchiveStore.setState({ viewing: false });

    // 切换至分组视图：全部在工作区内的会话不再重复渲染工作区徽标，也不会错误回退为「自由对话」
    useUiStore.setState({ sidebarViewMode: 'workspace' });
    const groupHtml = renderToStaticMarkup(<SidebarPanel integrated />);
    expect(groupHtml).toContain('data-view-mode="workspace-grouped"');
    expect(groupHtml).toContain('data-section-kind="workspace"');
    expect(groupHtml).toContain('data-slot="sidebar-workspace-new-chat"');
    expect(groupHtml).not.toContain('data-slot="session-mount-badge"');
    expect(groupHtml).not.toContain('data-slot="session-free-badge"');

    // 模拟点击组头「+」快捷新建该工作区对话：通过虚拟视窗回调验证预填 draftRepoIds 与导航
    let viewportEl: React.ReactElement<Record<string, unknown>> | null = null;
    function CaptureTree() {
      const tree = ProjectTree({}) as React.ReactNode;
      viewportEl = findElement(
        tree,
        (el) => typeof el.props.onNewChatInWorkspace === 'function',
      );
      return tree;
    }
    renderToStaticMarkup(<CaptureTree />);
    expect(viewportEl).not.toBeNull();
    const onNewChatInWorkspace = (viewportEl as React.ReactElement | null)?.props as {
      onNewChatInWorkspace: (
        event: { stopPropagation: () => void },
        preset: WorkspacePreset__Output,
        nodeId?: string,
      ) => void;
    };
    onNewChatInWorkspace.onNewChatInWorkspace({ stopPropagation: () => {} }, ws, 'local-node');
    expect(useProjectStore.getState().draftRepoIds).toEqual(['r1', 'r2']);
    expect(navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId',
      params: { nodeId: 'local-node' },
    });
  });
});

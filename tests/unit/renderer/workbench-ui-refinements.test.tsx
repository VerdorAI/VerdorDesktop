import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@base-ui/react/popover', async () => {
  const ReactMod = await vi.importActual<typeof import('react')>('react');
  const OpenCtx = ReactMod.createContext(false);
  return {
    Popover: {
      Root: ({
        children,
        open,
        defaultOpen,
      }: {
        children?: React.ReactNode;
        open?: boolean;
        defaultOpen?: boolean;
      }) =>
        ReactMod.createElement(
          OpenCtx.Provider,
          { value: Boolean(open ?? defaultOpen) },
          children,
        ),
      Trigger: ({
        children,
        render: _render,
        ...rest
      }: { children?: React.ReactNode; render?: React.ReactNode } & Record<string, unknown>) =>
        ReactMod.createElement('button', rest, children),
      Portal: ({ children }: { children?: React.ReactNode }) => {
        const isOpen = ReactMod.useContext(OpenCtx);
        return isOpen ? ReactMod.createElement(ReactMod.Fragment, null, children) : null;
      },
      Positioner: ({ children }: { children?: React.ReactNode }) =>
        ReactMod.createElement(ReactMod.Fragment, null, children),
      Popup: ({
        children,
        ...rest
      }: { children?: React.ReactNode } & Record<string, unknown>) =>
        ReactMod.createElement('div', rest, children),
    },
  };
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
  return {
    ...actual,
    create: createLive,
  };
});

import type { PendingApproval__Output, SessionSummary__Output } from '@shared/types/index';
import {
  DiffFlipStat,
  DockedRim,
  DockedRimBody,
  DockedRimRow,
  DockedRimTrigger,
  FloatingShell,
  StatusMicroBadge,
  StatusSpine,
  TimelineCollapsibleGroup,
  TimelineRailItem,
  floatingShellVariants,
} from '@/components/ui';
import {
  classifyActivityStep,
  type ApprovalResolvedBannerItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline';
import { WelcomeStage } from '@/app/layout/WelcomeStage';
import { ApprovalDock, ElicitationDock, PendingFirstTurnDock } from '@/features/approval';
import {
  ActivityTimeline,
  BootstrapTimeline,
  DiffFlipCounter,
  DockedPlanRimBar,
  GitTimelineItem,
  WorkRimBar,
  partitionActivityTimelineNodes,
  type ActivityTimelineNode,
  type FloatingPlanEntry,
  type ThinkingTimelineItem,
} from '@/features/chat-timeline';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import {
  FileHoverCard,
  ImageHoverCard,
  UniversalLinkCard,
} from '@/features/link-preview';
import { RightModuleLaunchpad } from '@/features/right-side/RightModuleLaunchpad';
import { PendingReview } from '@/features/right-side/git/PendingReview';
import {
  type NamedProviderEntry,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import {
  DevicesConnectionSection,
  SettingsNav,
  ShortcutsAboutSection,
  ShortcutsSection,
} from '@/features/settings';
import { formatKeybindingTokens, serializeKeyboardEventCombo } from '@/lib/keybindings';
import { ProjectTree, SessionRowHoverActions, SidebarPanel } from '@/features/sidebar';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

async function createRouterAt(initialPath: string) {
  const rootRoute = createRootRoute({ component: () => null });
  const connectRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/connect',
    component: () => null,
  });
  const nodeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/nodes/$nodeId',
    component: () => null,
  });
  const sessionRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/nodes/$nodeId/sessions/$sessionId',
    component: () => null,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([connectRoute, nodeRoute, sessionRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });
  await router.load();
  return router;
}

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-default',
    title: '默认测试会话',
    workspaceRoot: '',
    effectiveCwd: '',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: String(Date.now() - 10_000),
    updatedUnixMs: String(Date.now() - 2_000),
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4-6',
    undoCount: 0,
    redoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '10',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: '',
    controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
    ...overrides,
  };
}

function makeThinkingNode(id: string, text = '分析权限流转路径'): ThinkingTimelineItem {
  return {
    id,
    kind: 'thinking',
    turnId: 'turn-1',
    timestampUnixMs: Date.now() - 4_000,
    text,
  };
}

function makeToolNode(
  id: string,
  toolName: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const inputJson = overrides.inputJson ?? '{}';
  const output = overrides.output ?? '';
  const activity = overrides.activity ?? classifyActivityStep(toolName, inputJson, output);
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
    timestampUnixMs: Date.now() - 3_000,
    toolCallId: id,
    toolName,
    inputJson,
    output,
    isError: overrides.isError ?? false,
    status: overrides.status ?? 'completed',
    activity,
    diffStats: overrides.diffStats,
    gitEvent: overrides.gitEvent,
  };
}

describe('DESIGN.md §8 workbench UI refinements', () => {
  beforeEach(() => {
    useUiStore.setState({
      sidebarQuery: '',
      sidebarKindFilter: 'all',
      pinnedSessionIds: [],
      localSessionAliases: {},
      sessionReadSeq: {},
      resolvedMotionMode: 'off',
      isWindowVisible: true,
    });
    useConnectionStore.setState({ activeNodeId: 'local-node' });
    useProjectStore.setState({
      registeredRepos: [],
      projectsById: {},
      selectedFilterRepoId: null,
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [],
      activeSessionId: null,
      activeTurn: null,
      pendingApprovalBySession: {},
      subSessionsByParentId: {},
      view: {
        ...prev.view,
        activeTurn: null,
        committedTurns: [],
        pendingApprovals: [],
      },
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('§8.1 + §8.5: SidebarPanel removes brand SVG icon, compacts shortcut hint, and uses rounded-xl floating shell', async () => {
    const router = await createRouterAt('/nodes/local-node');
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(SidebarPanel, { floating: true }),
      }),
    );

    expect(html).toContain('data-slot="sidebar-brand"');
    expect(html).toContain('data-slot="sidebar-brand-title"');
    expect(html).toContain('Verdor');

    const brandMatch = html.match(/data-slot="sidebar-brand"[\s\S]*?<\/div><\/div>/);
    expect(brandMatch?.[0] ?? '').not.toContain('<svg');

    expect(html).not.toContain('Command + K');
    expect(html).not.toContain('Ctrl + K');
    const shortcutBtn = html.match(
      /<button[^>]*data-slot="sidebar-search-shortcut"[^>]*>([\s\S]*?)<\/button>/,
    );
    expect(shortcutBtn).not.toBeNull();
    expect(
      (shortcutBtn?.[1] ?? '').includes('sidebar-search-shortcut-command-icon') ||
        (shortcutBtn?.[1] ?? '').includes('Ctrl+K'),
    ).toBe(true);

    expect(html).toContain('rounded-xl');
    expect(html).not.toContain('rounded-2xl');
  });

  it('§8.1: ProjectTree expresses approval/failed/running via left StatusSpine without redundant right-bottom badges so tags stay visible', async () => {
    const approvalSess = makeSession({
      sessionId: 's-approval',
      title: '重构权限审批仲裁',
      turnStatus: 'TURN_STATUS_COMPLETED',
      tags: [
        {
          tagId: 'tag-sec',
          name: '安全',
          icon: 'shield',
          colorToken: 'amber',
          origin: 'TAG_ORIGIN_USER',
          taggedByModel: '',
          reason: '',
          createdUnixMs: String(Date.now()),
        },
      ],
    });
    const failedSess = makeSession({
      sessionId: 's-failed',
      title: '修复编译失败',
      turnStatus: 'TURN_STATUS_FAILED',
      tags: [
        {
          tagId: 'tag-bug',
          name: '缺陷',
          icon: 'bug',
          colorToken: 'red',
          origin: 'TAG_ORIGIN_USER',
          taggedByModel: '',
          reason: '',
          createdUnixMs: String(Date.now()),
        },
      ],
    });
    const runningSess = makeSession({
      sessionId: 's-running',
      title: '实现工作台微调',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-running-1',
      tags: [
        {
          tagId: 'tag-ui',
          name: '界面',
          icon: 'sparkles',
          colorToken: 'green',
          origin: 'TAG_ORIGIN_USER',
          taggedByModel: '',
          reason: '',
          createdUnixMs: String(Date.now()),
        },
      ],
    });
    const unreadSess = makeSession({
      sessionId: 's-unread',
      title: '整理设计文档',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '15',
      lastReadSeq: '5',
      tags: [
        {
          tagId: 'tag-doc',
          name: '文档',
          icon: 'book',
          colorToken: 'blue',
          origin: 'TAG_ORIGIN_USER',
          taggedByModel: '',
          reason: '',
          createdUnixMs: String(Date.now()),
        },
      ],
    });

    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [approvalSess, failedSess, runningSess, unreadSess],
      activeSessionId: null,
      pendingApprovalBySession: { 's-approval': 1 },
    }));

    const router = await createRouterAt('/nodes/local-node');
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(ProjectTree),
      }),
    );

    // 左侧书脊竖线承担状态表达，右下角不再渲染冗余状态文字徽标，确保标签始终展示；按钮保留 aria-description 无障碍语义
    expect(html).toContain('data-slot="session-status-spine" data-indicator="approval_needed"');
    expect(html).toContain('data-slot="session-status-spine" data-indicator="failed"');
    expect(html).toContain('data-slot="session-status-spine" data-indicator="running"');
    expect(html).toContain('data-slot="session-status-spine" data-indicator="unread"');
    expect(html).toContain('aria-description="待审批 / 待决策"');
    expect(html).toContain('aria-description="已失败"');
    expect(html).toContain('aria-description="进行中"');
    expect(html).toContain('aria-description="已完成待查看"');
    expect(html).not.toContain('data-slot="session-status-badge"');
    expect(html).not.toContain('>待审批<');
    expect(html).not.toContain('>已失败<');
    expect(html).not.toContain('>执行中<');
    // BUG 0191：静态无悬停列表零预挂隐藏快捷操作按钮，仅悬停/聚焦/菜单态由 SessionRowHoverActions 单点按需挂载
    expect(html).not.toContain('data-slot="session-quick-read"');
    const unreadActionsHtml = renderToStaticMarkup(
      React.createElement(SessionRowHoverActions, {
        session: unreadSess,
        indicator: 'unread',
        isPinned: false,
        markReadLabel: '标记已读',
        pinLabel: '置顶对话',
        unpinLabel: '取消置顶',
        moreActionsLabel: '更多操作',
        onQuickMarkRead: () => {},
        onQuickPinToggle: () => {},
        onOpenContextMenuFromButton: () => {},
      }),
    );
    expect(unreadActionsHtml).toContain('data-slot="session-quick-read"');
    expect(html).toContain('data-slot="session-sidebar-tag"');
    expect(html).toContain('安全');
    expect(html).toContain('缺陷');
    expect(html).toContain('界面');
    expect(html).toContain('文档');
  });

  it('§8.2: partitionActivityTimelineNodes folds >=2 routine steps and NEVER folds Git, compact, or approval_resolved milestones', () => {
    const think = makeThinkingNode('n-think');
    const read1 = makeToolNode('n-read', 'read_file', {
      inputJson: '{"path":"SidebarPanel.tsx"}',
    });
    const edit1 = makeToolNode('n-edit', 'edit_file', {
      inputJson: '{"path":"SidebarPanel.tsx"}',
      diffStats: { added: 18, removed: 4 },
    });
    const gitCommit = makeToolNode('n-git', 'bash', {
      inputJson: '{"command":"git commit -m \\"feat: polish sidebar\\""}',
      gitEvent: {
        kind: 'git_commit',
        commit: {
          hash: 'a1b2c3d4e5f60708090a0b0c0d0e0f1011121314',
          shortHash: 'a1b2c3d',
          summary: 'feat: polish sidebar',
          repo: 'VerdorDesktop',
          branch: 'main',
          filesChanged: 2,
          insertions: 18,
          deletions: 4,
        },
      },
    });
    const approvalBanner: ApprovalResolvedBannerItem = {
      id: 'n-approved',
      kind: 'approval_resolved',
      turnId: 'turn-1',
      timestampUnixMs: Date.now() - 1_000,
      approvalId: 'ap-1',
      toolCallId: 'tc-ap-1',
      resolvedByClientId: 'desktop-local',
      decision: 'APPROVAL_DECISION_ALLOW_ONCE',
      reason: '已允许修改',
    };
    const loneRead = makeToolNode('n-lone', 'read_file');

    const nodes: ActivityTimelineNode[] = [
      think,
      read1,
      edit1,
      gitCommit,
      approvalBanner,
      loneRead,
    ];

    const segments = partitionActivityTimelineNodes(nodes);
    expect(segments.map((s) => s.kind)).toEqual(['tool_group', 'milestone', 'milestone', 'node']);
    expect(segments[0]?.kind === 'tool_group' ? segments[0].nodes.length : 0).toBe(3);
    expect(segments[0]?.kind === 'tool_group' ? segments[0].diffStats : null).toEqual({
      added: 18,
      removed: 4,
    });
    expect(segments[1]?.id).toBe('n-git');
    expect(segments[2]?.id).toBe('n-approved');
    expect(segments[3]?.id).toBe('n-lone');

    const timelineHtml = renderToStaticMarkup(
      <ActivityTimeline nodes={nodes} />,
    );
    expect(timelineHtml).toContain('data-slot="timeline-tool-group"');
    expect(timelineHtml).toContain('过程步骤');
    expect(timelineHtml).toContain('3 项');
    expect(timelineHtml).toContain('data-slot="git-timeline-item"');
    expect(timelineHtml).toContain('data-collapsible="false"');
    expect(timelineHtml).toContain('a1b2c3d');
    expect(timelineHtml).toContain('VerdorDesktop');
  });

  it('§8.2: GitTimelineItem renders commit metadata always-visible with zero collapse toggles', () => {
    const commitItem = makeToolNode('git-1', 'bash', {
      gitEvent: {
        kind: 'git_commit',
        commit: {
          hash: '1234567890abcdef1234567890abcdef12345678',
          shortHash: '1234567',
          summary: 'refine workbench layout',
          repo: 'VerdorDesktop',
          branch: 'feat/ui',
          filesChanged: 3,
          insertions: 48,
          deletions: 12,
        },
      },
    });

    const html = renderToStaticMarkup(
      <GitTimelineItem
        item={commitItem}
        gitEvent={commitItem.gitEvent!}
        showConnector={false}
        enterDelayMs={null}
      />,
    );

    expect(html).toContain('data-collapsible="false"');
    expect(html).not.toContain('aria-expanded=');
    expect(html).toContain('refine workbench layout');
    expect(html).toContain('1234567');
    expect(html).toContain('VerdorDesktop');
    expect(html).toContain('feat/ui');
    expect(html).toContain('3 个文件');
    expect(html).toContain('+48');
    expect(html).toContain('-12');
  });

  it('0074 · 附加输出默认只显示摘要，变更文件可展开，失败原因保持可见', () => {
    const item = makeToolNode('commit-details', 'bash', {
      output: ['action.yml | 7 +-', '## master...origin/master [ahead 3]', '934884b fix: 发布', '发布日志正文'].join('\n'),
      gitEvent: { kind: 'git_commit', commit: {
        summary: 'fix: 发布', hash: '934884b', shortHash: '934884b',
        changedFiles: ['a', 'b', 'c', 'd'].map((path) => ({ path, status: 'added' as const })),
      } },
    });
    const render = (isError: boolean) => renderToStaticMarkup(
      <GitTimelineItem item={{ ...item, isError }} gitEvent={item.gitEvent!} showConnector={false} enterDelayMs={null} />,
    );
    const html = render(false);
    expect(html).toContain('另有 1 个变更文件');
    expect(html).toContain('查看命令输出');
    expect(html).toContain('领先远端 3 个提交');
    expect(html).toContain('1 行文件统计');
    expect(html).toContain('1 条提交记录');
    expect(html).not.toContain('发布日志正文');
    expect(render(true)).toContain('发布日志正文');
  });

  it('§8.2b: GitTimelineItem renders textified inline push status without card wrapper, changed files and omits raw command wrapper noise', () => {
    const commitWithPush = makeToolNode('git-push-1', 'run_command', {
      status: 'completed',
      output: [
        'Command exited with code 0.',
        'Command output:',
        '[master a48117f] docs(bugs/0042): 归档记录',
        ' 2 files changed, 63 insertions(+), 1 deletion(-)',
        'Counting objects: 10% (1/10)Counting objects: 100% (10/10), done.',
        'Compressing objects: 100% (6/6), done.',
        'Writing objects: 100% (6/6), 5.56 KiB | 2.78 MiB/s, done.',
        'To github.com:VerdorAI/VerdorDocument.git',
        '   9955ef9..a48117f  master -> master',
        '## master...origin/master',
        'a48117f',
      ].join('\n'),
      gitEvent: {
        kind: 'git_commit',
        commit: {
          hash: 'a48117f',
          shortHash: 'a48117f',
          summary: 'docs(bugs/0042): 归档记录',
          repo: 'VerdorDocument',
          branch: 'master',
          filesChanged: 2,
          insertions: 63,
          deletions: 1,
          changedFiles: [
            { status: 'added', path: 'bugs/archive/0042-kernel-subsession-yolo-permission-not-inherited.md' },
          ],
          inlinePush: {
            remote: 'origin',
            branch: 'master',
            refRange: '9955ef9..a48117f',
            overallPercent: 100,
            transferSummary: '5.56 KiB · 2.78 MiB/s',
            progressStages: [
              { key: 'counting', label: '统计对象', current: 10, total: 10, percent: 100, done: true },
              { key: 'compressing', label: '压缩对象', current: 6, total: 6, percent: 100, done: true },
              { key: 'writing', label: '上传对象', current: 6, total: 6, percent: 100, done: true },
            ],
          },
        },
      },
    });

    const completedHtml = renderToStaticMarkup(
      <GitTimelineItem
        item={commitWithPush}
        gitEvent={commitWithPush.gitEvent!}
        showConnector={false}
        enterDelayMs={null}
      />,
    );

    expect(completedHtml).toContain('data-slot="git-progress-row"');
    expect(completedHtml).not.toContain('data-slot="git-progress-card"');
    expect(completedHtml).not.toContain('data-slot="git-progress-fill"');
    expect(completedHtml).not.toContain('role="progressbar"');
    expect(completedHtml).toContain('data-slot="git-changed-files"');
    expect(completedHtml).toContain('VerdorDocument');
    expect(completedHtml).toContain('已推送至 origin/master');
    expect(completedHtml).toContain('9955ef9..a48117f');
    expect(completedHtml).toContain('5.56 KiB · 2.78 MiB/s');
    expect(completedHtml).not.toContain('Command exited with code');
    expect(completedHtml).not.toContain('Counting objects:');
    expect(completedHtml).toContain('aria-expanded="false"');
    const [summary, details] = completedHtml.split('data-slot="git-progress-details"');
    expect(summary).toContain('已推送至 origin/master');
    expect(summary).not.toContain('git-extra-output');
    expect(details).toMatch(/^[^>]*hidden=""/);
    expect(details).toContain('data-slot="git-progress-stage"');
    expect(details).toContain('## master...origin/master');
    expect(completedHtml.match(/data-slot="git-extra-output"/g)).toHaveLength(1);

    const runningCommit = makeToolNode('git-push-run', 'run_command', {
      status: 'running',
      gitEvent: {
        kind: 'git_commit',
        commit: {
          hash: 'a48117f',
          shortHash: 'a48117f',
          summary: 'docs(bugs/0042): 归档记录',
          repo: 'VerdorDocument',
          branch: 'master',
          inlinePush: {
            remote: 'origin',
            branch: 'master',
            overallPercent: 33,
            progressStages: [
              { key: 'counting', label: '统计对象', current: 10, total: 10, percent: 100, done: true },
              { key: 'compressing', label: '压缩对象', current: 3, total: 6, percent: 50, done: false },
            ],
          },
        },
      },
    });
    const runningHtml = renderToStaticMarkup(
      <GitTimelineItem
        item={runningCommit}
        gitEvent={runningCommit.gitEvent!}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(runningHtml).toContain('正在推送至 origin/master');
    expect(runningHtml).toContain('压缩对象 3/6');
    expect(runningHtml).toContain('aria-valuenow="33"');
    expect(runningHtml).toContain('33%');
    expect(runningHtml).not.toContain('data-slot="git-progress-fill"');
  });

  it('0062 · 独立推送极简文本化，空完成态不渲染多余重复行，失败原因直接可见', () => {
    const renderPush = (output: string, isError: boolean) => {
      const item = makeToolNode('push', 'bash', {
        status: 'completed', isError, output,
        gitEvent: {
          kind: 'git_push',
          push: { remote: 'origin', branch: 'master', commits: [], commitCount: 1 },
        },
      });
      return renderToStaticMarkup(
        <GitTimelineItem item={item} gitEvent={item.gitEvent!} showConnector={false} enterDelayMs={null} />,
      );
    };
    const empty = renderPush('', false);
    expect(empty).not.toContain('data-slot="git-progress-card"');
    expect(empty).not.toContain('data-slot="git-progress-row"');
    expect(empty).not.toContain('aria-expanded');
    expect(empty).not.toContain('git-progress-details');

    const failed = renderPush('fatal: unable to push', true);
    const [summary, details] = failed.split('data-slot="git-progress-details"');
    expect(summary).toContain('推送至 origin/master 未完成');
    expect(details).not.toMatch(/^[^>]*hidden=""/);
    expect(details).toContain('fatal: unable to push');
  });

  it('§8.3: DockedPlanRimBar expands upward when open and WorkRimBar hides during pending approval to prevent duplication', () => {
    expect(renderToStaticMarkup(<DockedPlanRimBar entries={[]} />)).toBe('');

    const planEntries: FloatingPlanEntry[] = [
      { id: 'p1', content: '调整 Sidebar 品牌与圆角', status: 'completed' },
      { id: 'p2', content: '落地时间轴工具折叠组', status: 'in_progress' },
      { id: 'p3', content: '补齐单测并校验构建', status: 'pending' },
    ];

    const collapsedHtml = renderToStaticMarkup(<DockedPlanRimBar entries={planEntries} />);
    expect(collapsedHtml).toContain('data-slot="docked-plan-rim-bar"');
    expect(collapsedHtml).toContain('data-plan-open="false"');
    expect(collapsedHtml).toContain('计划');
    expect(collapsedHtml).toContain('落地时间轴工具折叠组');
    expect(collapsedHtml).toContain('1/3');
    expect(collapsedHtml).not.toContain('data-slot="docked-plan-body"');

    const expandedHtml = renderToStaticMarkup(<DockedPlanRimBar entries={planEntries} open />);
    expect(expandedHtml).toContain('data-plan-open="true"');
    expect(expandedHtml).toContain('data-slot="docked-plan-body"');
    expect(expandedHtml).toContain('data-slot="floating-plan-list-content"');

    const runningTurn: TimelineTurn = {
      turnId: 'turn-live',
      status: 'running',
      startedUnixMs: Date.now() - 2_000,
      items: [],
    };
    const pendingApproval = {
      approvalId: 'ap-dup',
      sessionId: 'sess-1',
      turnId: 'turn-live',
      toolName: 'edit_file',
      title: '修改组件',
      summary: '写入 switch.tsx',
      inputJson: '{}',
      createdUnixMs: String(Date.now()),
    } as unknown as PendingApproval__Output;

    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: { ...prev.connection, status: 'connected', reconnecting: false },
    }));
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-1',
      activeTurn: runningTurn,
      view: {
        ...prev.view,
        activeTurn: runningTurn,
        pendingApprovals: [pendingApproval],
        lastFrameReceivedUnixMs: Date.now() - 500,
      },
    }));

    expect(renderToStaticMarkup(<WorkRimBar />)).toBe('');
  });

  it('§8.4: DiffFlipCounter hideZero suppresses zero-side slots while keeping non-zero sides intact', () => {
    const addedOnly = renderToStaticMarkup(<DiffFlipCounter added={32} removed={0} hideZero />);
    expect(addedOnly).toContain('>+32<');
    expect(addedOnly).not.toContain('>-0<');

    const removedOnly = renderToStaticMarkup(<DiffFlipCounter added={0} removed={12} hideZero />);
    expect(removedOnly).toContain('>-12<');
    expect(removedOnly).not.toContain('>+0<');

    const bothZero = renderToStaticMarkup(<DiffFlipCounter added={0} removed={0} hideZero />);
    expect(bothZero).toBe('');

    const defaultZero = renderToStaticMarkup(<DiffFlipCounter added={32} removed={0} />);
    expect(defaultZero).toContain('>+32<');
    expect(defaultZero).toContain('>-0<');
  });

  it('components/ui: extracted primitives (DiffFlipStat, DockedRim, TimelineRail, StatusMicroBadge, StatusSpine, FloatingShell) render cleanly standalone', () => {
    const statHtml = renderToStaticMarkup(
      <DiffFlipStat added={14} removed={0} hideZero asSpan />,
    );
    expect(statHtml).toContain('<span');
    expect(statHtml).toContain('>+14<');
    expect(statHtml).not.toContain('>-0<');

    const rimHtml = renderToStaticMarkup(
      <DockedRim tone="amber">
        <DockedRimBody>展开内容</DockedRimBody>
        <DockedRimTrigger aria-expanded="true">触发条</DockedRimTrigger>
        <DockedRimRow>状态行</DockedRimRow>
      </DockedRim>,
    );
    expect(rimHtml).toContain('data-slot="docked-rim"');
    expect(rimHtml).toContain('data-slot="docked-rim-body"');
    expect(rimHtml).toContain('data-slot="docked-rim-trigger"');
    expect(rimHtml).toContain('data-slot="docked-rim-row"');
    expect(rimHtml).toContain('rounded-t-xl');

    const railHtml = renderToStaticMarkup(
      <TimelineCollapsibleGroup
        collapsed
        onToggle={() => {}}
        showTrailingConnector
        title="过程步骤"
        countLabel="2 项"
        summary="读取 · 编辑"
        collapsedMeta={<span>+5</span>}
      >
        <TimelineRailItem icon={<span>•</span>} showConnector>
          子步骤
        </TimelineRailItem>
      </TimelineCollapsibleGroup>,
    );
    expect(railHtml).toContain('data-slot="timeline-tool-group"');
    expect(railHtml).toContain('data-collapsed="true"');
    expect(railHtml).toContain('展开');
    expect(railHtml).toContain('+5');
    expect(railHtml).not.toContain('子步骤');

    const badgeHtml = renderToStaticMarkup(
      <>
        <StatusSpine tone="amber" />
        <StatusMicroBadge tone="primary" appearance="ghost" pulseDot>
          执行中
        </StatusMicroBadge>
        <FloatingShell surface="sidebar">壳体</FloatingShell>
      </>,
    );
    expect(badgeHtml).toContain('data-slot="status-spine"');
    expect(badgeHtml).toContain('data-slot="status-micro-badge"');
    expect(badgeHtml).toContain('animate-pulse');
    expect(badgeHtml).toContain('data-slot="floating-shell"');
    expect(floatingShellVariants({ surface: 'card' })).toContain('rounded-xl');
  });

  it('§9.1: WelcomeStage renders lightweight readiness status pill and 4 icon-prefixed starter pills', async () => {
    useConnectionStore.setState((prev) => ({
      ...prev,
      activeNodeId: 'local-node',
      nodes: [
        {
          nodeId: 'local-node',
          label: 'MacBook Pro 本机',
          mode: 'persistent',
          transportLabel: 'UDS',
          endpointAddress: '/tmp/verdor.sock',
          status: 'connected',
          connectedAtUnixMs: Date.now(),
        },
      ],
      connection: {
        ...prev.connection,
        status: 'connected',
        mode: 'persistent',
      },
    }));
    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [makeSession({ sessionId: 'sess-recent', title: '打磨工作台设计' })],
    }));

    const router = await createRouterAt('/nodes/local-node');
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(WelcomeStage),
      }),
    );

    expect(html).toContain('data-slot="welcome-status-pill"');
    expect(html).toContain('data-slot="welcome-brand-emblem"');
    expect(html).toContain('已就绪');
    expect(html).toContain('MacBook Pro 本机');
    expect(html).toContain('data-slot="welcome-suggestion-primary"');
    expect(html).toContain('继续「打磨工作台设计」');
    expect(html).toContain('data-slot="welcome-suggestion-troubleshoot"');
    expect(html).toContain('data-slot="welcome-suggestion-refactor"');
    expect(html).toContain('data-slot="welcome-suggestion-connect-remote"');
  });

  it('§9.2: ModelConfigPopover reuses StatusSpine, StatusMicroBadge, and tactile Fast switch track', () => {
    const provider: NamedProviderEntry = {
      providerId: 'claude-code',
      displayName: 'Claude Code',
      transportLabel: 'acp',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      available: true,
      authStatus: 'ready',
      usesCoreModelCatalog: false,
      summary: 'Claude Code',
      capabilities: {
        supportsDynamicConfig: true,
        supportsPlan: true,
        supportsElicitation: true,
        supportsMultimodalImage: true,
        supportsSlashCommands: true,
        supportsSteer: true,
        supportsFollowUp: true,
        supportsCheckpointUndo: true,
        supportsSessionResume: true,
        supportsStreaming: true,
        supportsToolApproval: true,
        supportsModelCatalog: true,
        supportsSkillIsolation: true,
        supportsMcpOverride: true,
      },
      configOptions: [],
    };
    const configOptions: SessionConfigOption[] = [
      {
        id: 'model',
        name: '模型',
        category: 'model',
        kind: 'select',
        currentValue: 'claude-sonnet-4-6',
        choices: [
          {
            value: 'claude-sonnet-4-6',
            label: 'Claude Sonnet 4.6',
            providerId: 'anthropic',
            meta: '200K · 日常编码与评审',
            reasoning: true,
          },
        ],
      },
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'high',
        choices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
      {
        id: 'speed',
        name: '响应速度',
        category: 'speed',
        kind: 'select',
        currentValue: 'fast',
        choices: [
          { value: 'standard', label: '标准' },
          { value: 'fast', label: '极速' },
        ],
      },
    ];

    const html = renderToStaticMarkup(
      <ModelConfigPopover
        mode="welcome"
        provider={provider}
        providers={[provider]}
        configOptions={configOptions}
        defaultOpen
      />,
    );

    expect(html).toContain('data-layout="rail-dual-pane"');
    expect(html).toContain('data-slot="provider-rail-active-bar"');
    expect(html).toContain('data-slot="model-config-header"');
    expect(html).not.toContain('data-slot="effort-cycle-trigger"');
    expect(html).toContain('data-slot="effort-choices-panel"');
    expect(html).toContain('data-slot="effort-choice-btn"');
    expect(html).toContain('data-slot="model-config-footer-bar"');
    expect(html).toContain('data-slot="status-micro-badge"');
    expect(html).toContain('已就绪');
    expect(html).toContain('data-slot="speed-choice-btn"');
    expect(html).toContain('data-slot="speed-switch-track"');
    expect(html).toContain('data-fast-active="true"');
  });

  it('§9.3: PendingFirstTurnDock reuses DockedRim tones and BootstrapTimeline reuses TimelineRailLayout + StatusMicroBadge', () => {
    const failedDockHtml = renderToStaticMarkup(
      <PendingFirstTurnDock
        promptPreview="帮我排查冷启动失败原因"
        tone="destructive"
        statusText="激活失败 · 首条消息尚未发出，草稿已保留"
        onCancelAndRestore={() => {}}
      />,
    );
    expect(failedDockHtml).toContain('data-slot="pending-first-turn-dock"');
    expect(failedDockHtml).toContain('data-tone="destructive"');
    expect(failedDockHtml).toContain('rounded-t-xl');
    expect(failedDockHtml).toContain('border-b-0');
    expect(failedDockHtml).toContain('data-slot="docked-rim-row"');
    expect(failedDockHtml).toContain('激活失败 · 首条消息尚未发出，草稿已保留');

    const timelineHtml = renderToStaticMarkup(
      <BootstrapTimeline
        providerName="Claude Code"
        isBootstrapping
        steps={[
          {
            id: 'bs-1',
            phase: 'project_projection',
            status: 'completed',
            target: 'VerdorDesktop',
            detail: '',
            durationMs: 36,
            startedAtMs: 1000,
          },
          {
            id: 'bs-2',
            phase: 'harness_launch',
            status: 'running',
            target: 'Claude Code',
            detail: '',
            durationMs: 0,
            startedAtMs: 1040,
          },
        ]}
      />,
    );
    expect(timelineHtml).toContain('data-slot="status-micro-badge"');
    expect(timelineHtml).toContain('激活中');
    expect(timelineHtml).toContain('data-slot="bootstrap-step"');
    expect(timelineHtml).toContain('bg-border');
  });

  it('§10: Settings splits editable ShortcutsSection, refines AboutUpdates & Devices roster, and strips VerdorHub explanations', () => {
    // 1. Keybinding helpers + live customKeybindings persistence in ui.store
    expect(formatKeybindingTokens('mod+shift+p', true)).toEqual(['⇧', '⌘', 'P']);
    expect(
      serializeKeyboardEventCombo(
        { key: 'p', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true },
        true,
      ),
    ).toBe('mod+shift+p');

    useUiStore.getState().setCustomKeybinding('command-palette', 'mod+shift+p');
    expect(useUiStore.getState().customKeybindings['command-palette']).toBe('mod+shift+p');

    // 2. SettingsNav renders 8 sections with StatusSpine on active item
    const navHtml = renderToStaticMarkup(
      <SettingsNav
        activeSection="shortcuts"
        onSelectSection={() => {}}
        searchQuery=""
        onSearchQueryChange={() => {}}
      />,
    );
    expect(navHtml).toContain('data-slot="settings-nav-item-shortcuts"');
    expect(navHtml).toContain('data-slot="settings-nav-item-about"');
    expect(navHtml).toContain('关于与更新');
    expect(navHtml).toContain('data-slot="settings-nav-scope-divider"');

    // 3. ShortcutsSection renders editable recorder, modified count, and conflict badge
    useUiStore.getState().setCustomKeybinding('open-settings', 'mod+shift+p');
    const shortcutsHtml = renderToStaticMarkup(<ShortcutsSection />);
    expect(shortcutsHtml).toContain('data-slot="settings-section-shortcuts"');
    expect(shortcutsHtml).toContain('data-slot="settings-shortcuts-modified-count"');
    expect(shortcutsHtml).toContain('data-slot="settings-shortcut-conflict"');
    expect(shortcutsHtml).toContain('data-slot="settings-shortcut-record-command-palette"');
    expect(shortcutsHtml).toContain('恢复全部默认');
    useUiStore.getState().resetAllCustomKeybindings();
    expect(useUiStore.getState().customKeybindings).toEqual({});

    // 4. Redesigned AboutUpdates section (Hero + dual track + 3-col utility strip)
    const aboutHtml = renderToStaticMarkup(<ShortcutsAboutSection />);
    expect(aboutHtml).toContain('data-slot="settings-about-version-card"');
    expect(aboutHtml).toContain('data-slot="settings-copy-env-btn"');
    expect(aboutHtml).toContain('data-slot="settings-jump-shortcuts-btn"');
    expect(aboutHtml).toContain('data-slot="settings-open-diagnostics-btn"');

    // 5. Redesigned DevicesConnectionSection & explanation-free VerdorHub
    const devicesHtml = renderToStaticMarkup(<DevicesConnectionSection />);
    expect(devicesHtml).toContain('data-slot="settings-device-nodes-card"');
    expect(devicesHtml).toContain('执行设备');
    expect(devicesHtml).toContain('data-slot="settings-verdorhub-card"');
    expect(devicesHtml).toContain('>VerdorHub<');
    expect(devicesHtml).not.toContain('VerdorHub 加密中继');
    expect(devicesHtml).not.toContain('中继节点不解密对话正文');
  });

  it('§11: ApprovalItem keeps bordered card spine-free, moves icon inside header, removes raw param buttons, and expands only long commands', () => {
    const shortApproval: PendingApproval__Output = {
      approvalId: 'ap-short-1',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      toolCallId: 'tc-1',
      toolName: 'bash',
      inputJson: JSON.stringify({ command: 'git status -s' }),
      reason: '检查当前工作区状态',
      createdUnixMs: String(Date.now()),
      supportsRewrite: true,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      originSessionId: '',
      expandsParentScope: false,
      syncProjectIds: [],
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };
    const shortHtml = renderToStaticMarkup(
      <ApprovalDock approvals={[shortApproval]} variant="rim" enableShortcuts={false} />,
    );
    expect(shortHtml).toContain('data-slot="approval-rim-dock"');
    expect(shortHtml).toContain('data-slot="approval-panel"');
    expect(shortHtml).toContain('rounded-t-xl');
    expect(shortHtml).not.toContain('backdrop-blur-sm');
    expect(shortHtml).toContain('申请执行终端命令');
    expect(shortHtml).toContain('data-slot="status-micro-badge"');
    expect(shortHtml).not.toContain('data-slot="status-spine"');
    expect(shortHtml).not.toContain('编辑参数');
    expect(shortHtml).not.toContain('查看参数');
    expect(shortHtml).not.toContain('data-slot="approval-cmd-expand-toggle"');

    const longApproval: PendingApproval__Output = {
      ...shortApproval,
      approvalId: 'ap-long-1',
      inputJson: JSON.stringify({
        command: 'cd VerdorDesktop\npnpm run check:ui-sop\npnpm run typecheck\npnpm test\npnpm run build',
      }),
    };
    const longHtml = renderToStaticMarkup(
      <ApprovalDock approvals={[longApproval]} variant="rim" enableShortcuts={false} />,
    );
    expect(longHtml).toContain('data-slot="approval-cmd-expand-toggle"');
    expect(longHtml).toContain('展开完整指令（共 5 行）');

    const elicitHtml = renderToStaticMarkup(
      <ElicitationDock
        requests={[
          {
            elicitationId: 'el-1',
            kind: 'form',
            title: '发布预检参数',
            description: '请确认发布频道',
            fields: [
              {
                name: 'channel',
                title: '发布频道',
                type: 'string',
                required: true,
              },
            ],
          },
        ]}
        onRespond={async () => {}}
      />,
    );
    expect(elicitHtml).toContain('data-slot="elicitation-dock"');
    expect(elicitHtml).toContain('rounded-xl');
    expect(elicitHtml).toContain('data-slot="status-micro-badge"');
    expect(elicitHtml).not.toContain('data-slot="status-spine"');
  });

  it('§12: HoverCard family enforces rounded-xl shell, select-none chrome, StatusMicroBadge, and zero spec-speak jargon', () => {
    const fileHtml = renderToStaticMarkup(
      <FileHoverCard
        target={{ filePath: 'src/renderer/features/approval/ApprovalItem.tsx', startLine: 214, endLine: 216 }}
        patch={`diff --git a/a.ts b/a.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n`}
      />,
    );
    expect(fileHtml).toContain('data-slot="file-hover-card"');
    expect(fileHtml).toContain('rounded-xl');
    expect(fileHtml).toContain('select-none');
    expect(fileHtml).toContain('data-slot="status-micro-badge"');
    expect(fileHtml).toContain('审阅变更');
    expect(fileHtml).toContain('代码变更');
    expect(fileHtml).not.toContain('@pierre/diffs');
    expect(fileHtml).not.toContain('Right Side');
    expect(fileHtml).not.toContain('Unified Diff');

    const linkHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={{
          template: 'custom-canvas',
          label: 'Sentry',
          title: '桌面渲染层异常',
          subtitle: '',
          body: '3 条未解决异常',
          end: '3 条',
          canonicalUrl: 'https://sentry.io/issues/1',
          badges: [{ text: '异常', tone: 'destructive' }],
          fields: [],
          footerText: 'Sentry 异常追踪',
          canvasSlot: {
            maxHeightPx: 220,
            fallbackSummary: '最近堆栈：ResizeObserver loop',
          },
        }}
        pluginId="verdor.sentry"
      />,
    );
    expect(linkHtml).toContain('data-slot="universal-link-card"');
    expect(linkHtml).toContain('rounded-xl');
    expect(linkHtml).toContain('select-none');
    expect(linkHtml).toContain('插件视图');
    expect(linkHtml).not.toContain('custom-canvas ·');

    const imgHtml = renderToStaticMarkup(
      <ImageHoverCard
        src="data:image/png;base64,iVBORw0KGgo="
        name="verdor-atelier-v4.png"
        filePath="assets/verdor-atelier-v4.png"
        width={1440}
        height={900}
        formatLabel="png"
      />,
    );
    expect(imgHtml).toContain('data-slot="image-hover-card"');
    expect(imgHtml).toContain('rounded-xl');
    expect(imgHtml).toContain('select-none');
    expect(imgHtml).not.toContain('Right Side');
  });

  it('§13: RightSide Launchpad and PendingReview enforce zero spec-speak, rounded-xl cards, and StatusMicroBadge', () => {
    const launchpadHtml = renderToStaticMarkup(<RightModuleLaunchpad paneIdx={0} />);
    expect(launchpadHtml).toContain('data-slot="right-module-launchpad"');
    expect(launchpadHtml).toContain('rounded-xl');
    expect(launchpadHtml).toContain('可展详情');
    expect(launchpadHtml).toContain('紧凑常驻');
    expect(launchpadHtml).not.toContain('弹出 Sheet');
    expect(launchpadHtml).not.toContain('锁定紧凑');

    const reviewHtml = renderToStaticMarkup(
      <PendingReview
        comments={[
          {
            id: 'rev-1',
            filePath: 'src/renderer/features/link-preview/FileHoverCard.tsx',
            startLine: 524,
            endLine: 526,
            comment: '语义底块图标与审批卡保持一致',
          },
        ]}
        onJump={() => {}}
        open
        setOpen={() => {}}
        sending={false}
        setSending={() => {}}
      />,
    );
    expect(reviewHtml).toContain('data-slot="pending-review-dock"');
    expect(reviewHtml).toContain('rounded-xl');
    expect(reviewHtml).toContain('待发送审阅批注');
    expect(reviewHtml).toContain('1 条');
    expect(reviewHtml).not.toContain('Pending Review');
  });
});

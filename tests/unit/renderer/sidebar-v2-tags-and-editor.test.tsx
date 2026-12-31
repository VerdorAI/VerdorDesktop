import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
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

import type { SessionSummary__Output } from '@shared/types/index';
import { createVerdorRouter } from '@/app/routes';
import type { TimelineTurn } from '@/entities/timeline/index';
import { MessageTurn, parseContextDeltaPrefix } from '@/features/chat-timeline';
import {
  buildSidebarStatusSections,
  computeStableNameHash,
  hasPendingTimelineDecision,
  ProjectTree,
} from '@/features/sidebar';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  resolveTagColorOption,
  resolveTagIcon,
  TAG_COLOR_OPTIONS,
  TAG_ICON_OPTIONS,
} from '@/features/sidebar/tagRegistry';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { deriveSidebarSessionIndicator, useUiStore } from '@/stores/ui.store';

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-1',
    title: '默认测试对话',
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
    createdUnixMs: '1765000000000',
    updatedUnixMs: '1765000000000',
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
    lastReadSeq: '0',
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

async function createRouterAt(path: string) {
  const router = createVerdorRouter(undefined, {
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  return router;
}

describe('Sidebar v2 (design/0007 + design/0027): 3-tier grouping, readSeq persistence, tags & context delta', () => {
  beforeEach(() => {
    useProjectStore.setState({
      registeredRepos: [],
      projectsById: {},
      selectedFilterRepoId: null,
    });
    useSessionStore.setState({
      sessions: [],
      activeSessionId: null,
      subSessionsByParentId: {},
      tagDefinitions: [],
    });
    useUiStore.setState({
      sidebarQuery: '',
      sidebarKindFilter: 'all',
      pinnedSessionIds: [],
      localSessionAliases: {},
      sessionReadSeq: {},
      editSessionModalId: null,
      editSessionModalFocusCreateTag: false,
    });
  });

  afterEach(() => {
    resetVerdorClientForTests();
  });

  it('separates attention (approval/decision/failed), running, completed_unread & timeline buckets', () => {
    const nowMs = Date.UTC(2026, 11, 4, 15, 0, 0);
    const sFailed = makeSession({
      sessionId: 's-failed',
      title: '失败对话',
      turnStatus: 'TURN_STATUS_FAILED',
      updatedUnixMs: String(nowMs - 1_000),
    });
    const sRunning = makeSession({
      sessionId: 's-running',
      title: '执行中对话',
      turnStatus: 'TURN_STATUS_RUNNING',
      updatedUnixMs: String(nowMs - 2_000),
    });
    const sApproval = makeSession({
      sessionId: 's-approval',
      title: '待审批对话',
      turnStatus: 'TURN_STATUS_RUNNING',
      updatedUnixMs: String(nowMs - 3_000),
    });
    const sDecision = makeSession({
      sessionId: 's-decision',
      title: '待用户选择问答对话',
      turnStatus: 'TURN_STATUS_RUNNING',
      updatedUnixMs: String(nowMs - 2_500),
    });
    const sUnread = makeSession({
      sessionId: 's-unread',
      title: '刚完成未读',
      latestSeq: '15',
      lastReadSeq: '8',
      updatedUnixMs: String(nowMs - 4_000),
    });
    const sWeek = makeSession({
      sessionId: 's-week',
      title: '三天前对话',
      latestSeq: '6',
      lastReadSeq: '6',
      updatedUnixMs: String(nowMs - 3 * 86_400_000),
    });
    const sEarlier = makeSession({
      sessionId: 's-earlier',
      title: '半月前对话',
      latestSeq: '6',
      lastReadSeq: '6',
      updatedUnixMs: String(nowMs - 14 * 86_400_000),
    });

    const sections = buildSidebarStatusSections({
      sessions: [sFailed, sEarlier, sUnread, sRunning, sDecision, sWeek, sApproval],
      activeSessionId: null,
      pendingApprovalBySession: { 's-approval': 1 },
      pendingDecisionBySession: { 's-decision': 1 },
      sessionReadSeq: {},
      nowUnixMs: nowMs,
    });

    expect(sections.map((s) => s.id)).toEqual([
      'attention',
      'running',
      'completed_unread',
      'week',
      'earlier',
    ]);
    expect(sections[0].label).toBe('需处理');
    expect(sections[0].items.map((i) => i.session.sessionId)).toEqual([
      's-decision',
      's-approval',
      's-failed',
    ]);
    expect(sections[1].label).toBe('进行中');
    expect(sections[1].items.map((i) => i.session.sessionId)).toEqual(['s-running']);
    expect(sections[2].items.map((i) => i.session.sessionId)).toEqual(['s-unread']);
    expect(sections[3].items.map((i) => i.session.sessionId)).toEqual(['s-week']);
    expect(sections[4].items.map((i) => i.session.sessionId)).toEqual(['s-earlier']);

    // 非审批通道时间线 ask_question 工具调用（包含流式运行中与非阻塞已暂停未作答两种中间态）均稳定识别为待决策
    const askTurn: TimelineTurn = {
      turnId: 'turn-ask',
      status: 'running',
      startedUnixMs: nowMs,
      items: [
        {
          id: 'tool-ask-1',
          kind: 'tool_call',
          turnId: 'turn-ask',
          toolCallId: 'tc-ask-1',
          toolName: 'ask_question',
          inputJson: JSON.stringify({
            questions: [{ question: '是否继续部署？', options: ['继续', '取消'] }],
          }),
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: nowMs,
          activity: {
            verb: 'tool',
            verbLabel: { active: '等待回答', done: '已回答' },
            target: 'ask_question',
          },
        },
      ],
    };
    expect(hasPendingTimelineDecision([], askTurn)).toBe(true);
    // 非阻塞 ask_question 回合暂停（status='completed' 但 output 为空未作答）仍属于等待用户处理的中间态
    expect(
      hasPendingTimelineDecision(
        [
          {
            ...askTurn,
            status: 'completed',
            items: [{ ...askTurn.items[0]!, status: 'completed', output: '' } as never],
          },
        ],
        null,
      ),
    ).toBe(true);
    // 一旦 output 包含已作答回执，则解除待决策态
    expect(
      hasPendingTimelineDecision(
        [
          {
            ...askTurn,
            status: 'completed',
            items: [
              {
                ...askTurn.items[0]!,
                status: 'completed',
                output: JSON.stringify({ answers: { '是否继续部署？': '继续' } }),
              } as never,
            ],
          },
        ],
        null,
      ),
    ).toBe(false);

    // 后台会话摘要携带 waitingForDecision=true（即使 turnStatus=TURN_STATUS_COMPLETED 且已读）仍必须进入「需处理」并亮黄色指示器
    const bgAskSections = buildSidebarStatusSections({
      sessions: [
        makeSession({
          sessionId: 's-bg-ask',
          title: '后台等待问答会话',
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '15',
          waitingForDecision: true,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          editDiff: null,
          updatedUnixMs: String(nowMs - 30_000),
        }),
      ],
      activeSessionId: 's-other',
      sessionReadSeq: { 's-bg-ask': 15 },
      nowUnixMs: nowMs,
    });
    expect(bgAskSections).toHaveLength(1);
    expect(bgAskSections[0].id).toBe('attention');
    expect(bgAskSections[0].items[0].indicator).toBe('approval_needed');
  });

  it('keeps read state stable across restarts via remote lastReadSeq and batch mark-all-read', () => {
    // 1. 冷启动时本地 sessionReadSeq 为空，但服务端会话已持久化 lastReadSeq === latestSeq -> 保持 idle（不乱跳未读）
    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's-persisted',
        activeSessionId: 'other',
        pendingApprovalCount: 0,
        isStreaming: false,
        latestSeq: 22,
        lastReadSeq: 22,
      }),
    ).toBe('idle');

    // 2. mergeRemoteReadSeqs 取本机与远端较大值，绝不回退
    useUiStore.setState({ sessionReadSeq: { 's-a': 10, 's-b': 4 } });
    useUiStore.getState().mergeRemoteReadSeqs([
      { sessionId: 's-a', seq: 6 },
      { sessionId: 's-b', seq: 9 },
      { sessionId: 's-c', seq: 3 },
    ]);
    expect(useUiStore.getState().sessionReadSeq).toEqual({
      's-a': 10,
      's-b': 9,
      's-c': 3,
    });

    // 3. markSessionsReadBatch 一次性清零多个「已完成待查看」
    useUiStore.getState().markSessionsReadBatch([
      { sessionId: 's-b', seq: 15 },
      { sessionId: 's-d', seq: 7 },
    ]);
    expect(useUiStore.getState().sessionReadSeq['s-b']).toBe(15);
    expect(useUiStore.getState().sessionReadSeq['s-d']).toBe(7);
  });

  it('filters sessions cleanly by kindFilter (all / free / project)', () => {
    const nowMs = Date.now();
    const mount = {
      mountId: 'm1',
      repoId: 'repo-1',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/work/VerdorDesktop',
      activeTargetPath: '/work/VerdorDesktop',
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
    const freeSess = makeSession({
      sessionId: 's-free',
      title: '纯对话头脑风暴',
      mountedRepos: [],
      lastReadSeq: '10',
      updatedUnixMs: String(nowMs - 1_000),
    });
    const projSess = makeSession({
      sessionId: 's-proj',
      title: '项目代码重构',
      mountedRepos: [mount],
      lastReadSeq: '10',
      updatedUnixMs: String(nowMs - 2_000),
    });

    const freeOnly = buildSidebarStatusSections({
      sessions: [freeSess, projSess],
      activeSessionId: null,
      kindFilter: 'free',
      nowUnixMs: nowMs,
    });
    expect(freeOnly.flatMap((s) => s.items.map((i) => i.session.sessionId))).toEqual(['s-free']);

    const projectOnly = buildSidebarStatusSections({
      sessions: [freeSess, projSess],
      activeSessionId: null,
      kindFilter: 'project',
      nowUnixMs: nowMs,
    });
    expect(projectOnly.flatMap((s) => s.items.map((i) => i.session.sessionId))).toEqual(['s-proj']);
  });

  it('renders pure custom icon + tag name on Sidebar rows with ZERO AI badge text (design/0027 hard rule)', async () => {
    const aiTaggedSession = makeSession({
      sessionId: 's-ai-tag',
      title: '排查内存泄漏问题',
      lastReadSeq: '10',
      updatedUnixMs: String(Date.now() - 5_000),
      tags: [
        {
          tagId: 'tag-bug',
          name: '紧急排查',
          icon: 'bug',
          colorToken: 'red',
          origin: 'TAG_ORIGIN_AI',
          taggedByModel: 'claude-sonnet-4-6',
          reason: '检测到堆栈与内存分析',
          createdUnixMs: String(Date.now()),
        },
        {
          tagId: 'tag-perf',
          name: '性能优化',
          icon: 'zap',
          colorToken: 'amber',
          origin: 'TAG_ORIGIN_USER',
          taggedByModel: '',
          reason: '',
          createdUnixMs: String(Date.now()),
        },
      ],
    });

    useSessionStore.setState({
      sessions: [aiTaggedSession],
      activeSessionId: null,
    });

    const router = await createRouterAt('/nodes/local-node/sessions/s-ai-tag');
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(ProjectTree),
      }),
    );

    // 第一行最前面渲染 Agent 品牌标（优先于对话标题），且不渲染模型名称
    const agentBadgeIdx = html.indexOf('data-slot="session-agent-badge"');
    const titleIdx = html.indexOf('排查内存泄漏问题');
    const freeBadgeIdx = html.indexOf('data-slot="session-free-badge"');
    const tagBadgeIdx = html.indexOf('data-slot="session-sidebar-tag"');
    expect(agentBadgeIdx).toBeGreaterThan(-1);
    expect(titleIdx).toBeGreaterThan(agentBadgeIdx);
    expect(html).not.toContain('data-slot="session-model-badge"');
    expect(html).not.toContain('Sonnet 4.6');

    // 侧栏第二行右下角渲染主标签名称与多标签实底堆叠层，不再展示 +x 计数
    expect(tagBadgeIdx).toBeGreaterThan(freeBadgeIdx);
    expect(html).toContain('data-slot="session-sidebar-tag-stack"');
    expect(html).toContain('data-slot="session-sidebar-tag-stack-layer"');
    expect(html).toContain('data-tag-count="2"');
    expect(html).toContain('紧急排查');
    expect(html).not.toContain('data-slot="session-sidebar-tag-stack-count"');
    expect(html).not.toContain('+1');
    // 硬红线：Sidebar 行内严禁展示 AI 字样或星光符号
    expect(html).not.toContain('AI 标注');
    expect(html).not.toContain('✦');
    expect(html).not.toMatch(/>AI</);
  });

  it('shows Agent icon (not model icon) before title for Bamboo/Antigravity sessions with mount badge', async () => {
    const bambooSession = makeSession({
      sessionId: 's-bamboo-gemini',
      title: '层级覆盖问题排查',
      harnessKind: 'HARNESS_KIND_BAMBOO',
      modelProvider: 'google',
      modelId: 'gemini-4-pro',
      lastReadSeq: '10',
      updatedUnixMs: String(Date.now() - 5_000),
      mountedRepos: [
        {
          mountId: 'm-1',
          repoId: 'repo-1',
          mountAlias: 'VerdorDesktop',
          originRootPath: '/work/VerdorDesktop',
          activeTargetPath: '/work/VerdorDesktop',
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
        },
      ],
      tags: [
        {
          tagId: 'tag-bug',
          name: '紧急排查',
          icon: 'bug',
          colorToken: 'red',
          origin: 'TAG_ORIGIN_USER',
          taggedByModel: '',
          reason: '',
          createdUnixMs: String(Date.now()),
        },
      ],
    });

    useSessionStore.setState({
      sessions: [bambooSession],
      activeSessionId: null,
    });

    const router = await createRouterAt('/nodes/local-node/sessions/s-bamboo-gemini');
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(ProjectTree),
      }),
    );

    expect(html).toContain('data-slot="session-agent-badge"');
    expect(html).toContain('data-brand-id="bamboo"');
    expect(html).not.toContain('data-brand-id="gemini"');
    expect(html).not.toContain('Gemini 4');
    expect(html).not.toContain('data-slot="session-model-badge"');

    const mountBadgeIdx = html.indexOf('data-slot="session-mount-badge"');
    const tagBadgeIdx = html.indexOf('data-slot="session-sidebar-tag"');
    expect(mountBadgeIdx).toBeGreaterThan(-1);
    expect(tagBadgeIdx).toBeGreaterThan(mountBadgeIdx);
  });

  it('parses context delta prefix cleanly and renders collapsible prefix bar in MessageTurn', () => {
    const raw =
      '【本轮上下文变更：用户添加了项目 VerdorDaemon、添加了标签「性能优化」】\n\n帮我检查一下今天的构建耗时。';
    const parsed = parseContextDeltaPrefix(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.count).toBe(2);
    expect(parsed?.summary).toBe('用户添加了项目 VerdorDaemon、添加了标签「性能优化」');
    expect(parsed?.body).toBe('帮我检查一下今天的构建耗时。');
    expect(parseContextDeltaPrefix('普通用户消息没有前置标记')).toBeNull();

    const turn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      startedUnixMs: Date.now(),
      items: [
        {
          id: 'msg-user-1',
          kind: 'user',
          turnId: 'turn-1',
          text: raw,
          timestampUnixMs: Date.now(),
        },
      ],
    };

    const html = renderToStaticMarkup(React.createElement(MessageTurn, { turn }));
    expect(html).toContain('data-slot="user-context-delta"');
    expect(html).toContain('已随本轮同步 2 项上下文变更');
    expect(html).toContain('帮我检查一下今天的构建耗时。');
  });

  it('provides 12 Lucide icons, 6 semantic colors, and graceful fallbacks for unknown icon/color', () => {
    expect(TAG_ICON_OPTIONS).toHaveLength(12);
    expect(TAG_COLOR_OPTIONS).toHaveLength(6);

    const fallbackIcon = resolveTagIcon('non-existent-icon');
    const defaultIcon = resolveTagIcon('tag');
    expect(fallbackIcon).toBe(defaultIcon);

    const fallbackColor = resolveTagColorOption('unknown-color');
    expect(fallbackColor.id).toBe('neutral');
  });

  it('keeps attention, running, and completed_unread stably ordered by display title hash regardless of updatedUnixMs jitter', () => {
    const nowMs = new Date(2026, 11, 6, 16, 0, 0).getTime();
    const buildSet = (flipTimestamps: boolean) => {
      const ts = (early: number, late: number) => String(nowMs - (flipTimestamps ? early : late));
      const sessions: SessionSummary__Output[] = [
        // 需处理（待审批）
        makeSession({
          sessionId: 'att-1',
          title: '架构评审',
          updatedUnixMs: ts(1_000, 9_000),
        }),
        makeSession({
          sessionId: 'att-2',
          title: '发布审批',
          updatedUnixMs: ts(9_000, 1_000),
        }),
        // 进行中（含重名碰撞回退验证）
        makeSession({
          sessionId: 'run-alpha',
          title: '新对话',
          turnStatus: 'TURN_STATUS_RUNNING',
          updatedUnixMs: ts(2_000, 8_000),
        }),
        makeSession({
          sessionId: 'run-beta',
          title: '新对话',
          turnStatus: 'TURN_STATUS_RUNNING',
          updatedUnixMs: ts(8_000, 2_000),
        }),
        makeSession({
          sessionId: 'run-gamma',
          title: '前端重构任务',
          turnStatus: 'TURN_STATUS_RUNNING',
          updatedUnixMs: ts(5_000, 4_000),
        }),
        // 已完成待查看
        makeSession({
          sessionId: 'done-1',
          title: '日志分析报告',
          latestSeq: '15',
          lastReadSeq: '3',
          updatedUnixMs: ts(3_000, 7_000),
        }),
        makeSession({
          sessionId: 'done-2',
          title: '接口联调总结',
          latestSeq: '18',
          lastReadSeq: '3',
          updatedUnixMs: ts(7_000, 3_000),
        }),
        // 时间轴（今天）仍按更新时间倒序
        makeSession({
          sessionId: 'today-1',
          title: '常规对话一',
          latestSeq: '5',
          lastReadSeq: '5',
          updatedUnixMs: ts(1_000, 9_000),
        }),
        makeSession({
          sessionId: 'today-2',
          title: '常规对话二',
          latestSeq: '5',
          lastReadSeq: '5',
          updatedUnixMs: ts(9_000, 1_000),
        }),
      ];
      return buildSidebarStatusSections({
        sessions: flipTimestamps ? [...sessions].reverse() : sessions,
        activeSessionId: null,
        pendingApprovalBySession: { 'att-1': 1, 'att-2': 1 },
        nowUnixMs: nowMs,
      });
    };

    const first = buildSet(false);
    const flipped = buildSet(true);

    const byId = (sections: ReturnType<typeof buildSet>, id: string) =>
      sections.find((s) => s.id === id)?.items.map((i) => i.session.sessionId) ?? [];

    // 1. 三个活跃状态分组的顺序在反转时间戳与反转输入数组后完全保持一致
    expect(byId(first, 'attention')).toEqual(byId(flipped, 'attention'));
    expect(byId(first, 'running')).toEqual(byId(flipped, 'running'));
    expect(byId(first, 'completed_unread')).toEqual(byId(flipped, 'completed_unread'));

    // 2. 验证精确符合名称 hash（同名回退 sessionId hash）升序
    const expectedRunning = [
      { id: 'run-alpha', title: '新对话' },
      { id: 'run-beta', title: '新对话' },
      { id: 'run-gamma', title: '前端重构任务' },
    ]
      .sort(
        (a, b) =>
          computeStableNameHash(a.title) - computeStableNameHash(b.title) ||
          computeStableNameHash(a.id) - computeStableNameHash(b.id) ||
          a.id.localeCompare(b.id),
      )
      .map((x) => x.id);
    expect(byId(first, 'running')).toEqual(expectedRunning);

    const expectedUnread = [
      { id: 'done-1', title: '日志分析报告' },
      { id: 'done-2', title: '接口联调总结' },
    ]
      .sort((a, b) => computeStableNameHash(a.title) - computeStableNameHash(b.title))
      .map((x) => x.id);
    expect(byId(first, 'completed_unread')).toEqual(expectedUnread);

    // 3. 时间轴分组（今天）仍按更新时间倒序
    expect(byId(first, 'today')).toEqual(['today-2', 'today-1']);
    expect(byId(flipped, 'today')).toEqual(['today-1', 'today-2']);
  });

  it('marks an actively open session as read before switching away or opening a new draft so it never becomes completed_unread', async () => {
    const nowMs = new Date(2026, 11, 6, 16, 5, 0).getTime();
    let sessionALatestSeq = '5';
    const sessionB = makeSession({
      sessionId: 's-b',
      title: '目标对话 B',
      latestSeq: '8',
      lastReadSeq: '8',
      updatedUnixMs: String(nowMs - 20_000),
    });
    const sessionC = makeSession({
      sessionId: 's-c',
      title: '后台完成未打开的对话 C',
      latestSeq: '20',
      lastReadSeq: '4',
      updatedUnixMs: String(nowMs - 10_000),
    });
    const makeSessionA = () =>
      makeSession({
        sessionId: 's-a',
        title: '一直打开的对话 A',
        latestSeq: sessionALatestSeq,
        lastReadSeq: '0',
        updatedUnixMs: String(nowMs - 5_000),
      });

    const updateSessionMetadata = vi.fn().mockResolvedValue({});
    const updatePreferences = vi.fn().mockResolvedValue({});
    setVerdorClientForTests({
      listSessions: vi.fn().mockImplementation(async () => [makeSessionA(), sessionB, sessionC]),
      getSessionSnapshot: vi.fn().mockImplementation(async (sid: string) => ({
        session: sid === 's-a' ? makeSessionA() : sessionB,
        latestSeq: sid === 's-a' ? sessionALatestSeq : sessionB.latestSeq,
        messages: [],
        pendingApprovals: [],
      })),
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      updatePreferences,
      updateSessionMetadata,
    } as unknown as VerdorClient);

    // 1. 打开对话 A，初始 latestSeq = 5 自动同步已读
    await useSessionStore.getState().selectSession('s-a');
    expect(useUiStore.getState().sessionReadSeq['s-a']).toBe(5);

    // 2. 用户一直停留在对话 A，期间收到流式完结帧（seq = 12），自动推进已读位点
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 's-a',
        seq: '12',
        turnId: 'turn-a-1',
        timestampUnixMs: String(nowMs - 6_000),
        event: 'turnCompleted',
        turnCompleted: {
          turnId: 'turn-a-1',
          status: 'TURN_STATUS_COMPLETED',
        },
      } as never,
    ]);
    expect(useUiStore.getState().sessionReadSeq['s-a']).toBe(12);

    // 3. 停留在对话 A 期间服务端刷新返回更高 latestSeq = 15，同样自动同步已读
    sessionALatestSeq = '15';
    await useSessionStore.getState().refreshSessions();
    expect(useUiStore.getState().sessionReadSeq['s-a']).toBe(15);

    // 4. 哪怕对话 A 在切走前本地 view 又收到了更新帧（seq = 18）并直接切换到对话 B
    useSessionStore.setState((prev) => ({
      sessions: prev.sessions.map((s) => (s.sessionId === 's-a' ? { ...s, latestSeq: '18' } : s)),
      view: {
        ...prev.view,
        latestSeq: '18',
        session: prev.view.session ? { ...prev.view.session, latestSeq: '18' } : null,
      },
    }));
    await useSessionStore.getState().selectSession('s-b');

    // 对话 A 离开前已同步已读至 18，切换到 B 后不会进入 completed_unread
    expect(useUiStore.getState().sessionReadSeq['s-a']).toBe(18);
    expect(updateSessionMetadata).toHaveBeenCalledWith({ sessionId: 's-a', lastReadSeq: 18 });

    const sectionsAfterSwitch = buildSidebarStatusSections({
      sessions: useSessionStore.getState().sessions,
      activeSessionId: useSessionStore.getState().activeSessionId,
      sessionReadSeq: useUiStore.getState().sessionReadSeq,
      nowUnixMs: nowMs,
    });
    const unreadIds =
      sectionsAfterSwitch.find((sec) => sec.id === 'completed_unread')?.items.map((i) => i.session.sessionId) ??
      [];
    expect(unreadIds).not.toContain('s-a');
    expect(unreadIds).toEqual(['s-c']);

    // 4. 在对话 B 推进后点击新建对话草稿，离开 B 时同样自动标记 B 已读
    useSessionStore.setState((prev) => ({
      sessions: prev.sessions.map((s) => (s.sessionId === 's-b' ? { ...s, latestSeq: '24' } : s)),
      view: {
        ...prev.view,
        latestSeq: '24',
        session: prev.view.session ? { ...prev.view.session, latestSeq: '24' } : null,
      },
    }));
    useSessionStore.getState().openNewSessionDraft();
    expect(useUiStore.getState().sessionReadSeq['s-b']).toBe(24);
  });

  it('tracks background ask_question waitingForDecision via sessionChanged notices without being cleared by title updates', () => {
    const nowMs = Date.now();
    const bgSession = makeSession({
      sessionId: 's-bg-question',
      title: '部署确认会话',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
      updatedUnixMs: String(nowMs - 5_000),
    });

    setVerdorClientForTests({
      listSessions: vi.fn(async () => [
        { ...bgSession, turnStatus: 'TURN_STATUS_COMPLETED', latestSeq: '12', waitingForDecision: true },
      ]),
    } as unknown as VerdorClient);

    useSessionStore.setState({
      sessions: [bgSession],
      activeSessionId: 's-other',
    });

    // 1. 后台会话触发非阻塞 ask_question 并结算：立刻亮起黄色「需处理」
    useSessionStore.getState().handleNotice({
      noticeId: 'n-ask-1',
      timestampUnixMs: String(nowMs),
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 's-bg-question',
        action: 'turn_settled',
        title: '部署确认会话',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '12',
        spawnedBySessionId: '',
        previewSummary: '请选择目标环境',
        errorSummary: '',
        waitingForDecision: true,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    });
    expect(useSessionStore.getState().pendingDecisionBySession['s-bg-question']).toBe(1);
    expect(useSessionStore.getState().sessions[0]?.waitingForDecision).toBe(true);

    const attentionSections = buildSidebarStatusSections({
      sessions: useSessionStore.getState().sessions,
      activeSessionId: 's-other',
      pendingDecisionBySession: useSessionStore.getState().pendingDecisionBySession,
      sessionReadSeq: { 's-bg-question': 12 },
      nowUnixMs: nowMs,
    });
    expect(attentionSections[0]?.id).toBe('attention');
    expect(attentionSections[0]?.items[0]?.indicator).toBe('approval_needed');

    // 2. 重命名广播 updated(waitingForDecision=false) 绝不可误清待回答状态
    useSessionStore.getState().handleNotice({
      noticeId: 'n-rename-1',
      timestampUnixMs: String(nowMs + 100),
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 's-bg-question',
        action: 'updated',
        title: '生产部署确认',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '12',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    });
    expect(useSessionStore.getState().sessions[0]?.title).toBe('生产部署确认');
    expect(useSessionStore.getState().pendingDecisionBySession['s-bg-question']).toBe(1);

    // 3. 用户直接打字回复开启新回合（turn_started）：立刻清零等待态
    useSessionStore.getState().handleNotice({
      noticeId: 'n-reply-1',
      timestampUnixMs: String(nowMs + 200),
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 's-bg-question',
        action: 'turn_started',
        title: '生产部署确认',
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '13',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    });
    expect(useSessionStore.getState().pendingDecisionBySession['s-bg-question']).toBeUndefined();
    expect(useSessionStore.getState().sessions[0]?.waitingForDecision).toBe(false);
  });
});

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  hasPendingTimelineDecision,
  ProjectTree,
} from '@/features/sidebar';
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
    forkedFromSessionId: '',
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

    // 非审批通道时间线未完成 ask_question 工具调用可稳定识别为待决策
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
    expect(
      hasPendingTimelineDecision(
        [
          {
            ...askTurn,
            status: 'completed',
            items: [{ ...askTurn.items[0]!, status: 'completed' } as never],
          },
        ],
        null,
      ),
    ).toBe(false);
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

    // 侧栏第二行右下角渲染主标签名称与 +1 折叠计数
    expect(tagBadgeIdx).toBeGreaterThan(freeBadgeIdx);
    expect(html).toContain('紧急排查');
    expect(html).toContain('+1');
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
});

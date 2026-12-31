import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (inner: unknown) => createLive(inner as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});
import type {
  HandshakeResponse__Output,
  SessionPlanEntry__Output,
  SessionPlanSnapshot__Output,
} from '@shared/types/index';
import {
  ACTIVITY_VERB_LABELS,
  createEmptySessionViewState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  ContextStripPlanPill,
  DockedPlanRimBar,
  FloatingPlanListContent,
  FloatingPlanPill,
  SessionChatPage,
  extractSessionPlanEntries,
  mapServerPlanToFloatingEntries,
  selectPrimaryChecklistPlan,
  type FloatingPlanEntry,
} from '@/features/chat-timeline/index';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makePlanEntry(
  overrides: Partial<SessionPlanEntry__Output> = {},
): SessionPlanEntry__Output {
  return {
    id: 'step-1',
    content: '实现计划胶囊升级',
    activeLabel: '',
    description: '',
    status: 'PLAN_ENTRY_STATUS_PENDING',
    priority: '',
    blockedBy: [],
    owner: '',
    ...overrides,
  };
}

function makePlanSnapshot(
  overrides: Partial<SessionPlanSnapshot__Output> = {},
): SessionPlanSnapshot__Output {
  return {
    planId: 'default',
    subagentId: '',
    kind: 'PLAN_KIND_CHECKLIST',
    title: '执行计划',
    explanation: '',
    entries: [makePlanEntry()],
    markdownContent: '',
    filePath: '',
    turnId: 'turn-1',
    revision: '1',
    updatedUnixMs: '1765000000000',
    ...overrides,
  };
}

function makeHandshake(capabilities: string[]): HandshakeResponse__Output {
  return {
    protocolVersion: 1,
    daemonId: 'daemon-test',
    daemonEpoch: '1',
    hostname: 'dev-host',
    capabilities,
    ephemeral: false,
    daemonVersion: '0.2.3',
    daemonOs: 'darwin',
    daemonArch: 'arm64',
    releaseChannel: 'stable',
    installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
    updatable: false,
    updateBlockedReason: '',
    remoteUpdateAllowed: false,
    activeTurnCount: 0,
    runningTaskCount: 0,
    homeDir: '',
  };
}

function makeLegacyPlanToolItem(toolName: string, payload: unknown): ToolCallTimelineItem {
  return {
    id: 'tool-legacy-plan',
    kind: 'tool_call',
    turnId: 'turn-legacy',
    toolCallId: 'tc-legacy-plan',
    toolName,
    inputJson: JSON.stringify(payload),
    output: '',
    isError: false,
    status: 'completed',
    timestampUnixMs: 1_765_000_000_000,
    activity: { verb: 'plan', verbLabel: ACTIVITY_VERB_LABELS.plan, target: '更新执行计划' },
  };
}

afterEach(() => {
  useSessionStore.setState({
    activeSessionId: null,
    activeSubagentId: null,
    committedTurns: [],
    activeTurn: null,
    view: createEmptySessionViewState(),
  });
  useConnectionStore.setState({ connection: INITIAL_CONNECTION_STATE });
  useUiStore.setState({ popoverOpenCount: 0 });
});

describe('Stage 4A · 权威计划筛选转换与 5 态执行计划胶囊（design/0075）', () => {
  it('selectPrimaryChecklistPlan 隔离外部子代理与 Markdown 提案，并按 updatedUnixMs DESC, revision DESC 使用 BigInt 确定性选取', () => {
    expect(selectPrimaryChecklistPlan([])).toBeNull();

    const subagentNewer = makePlanSnapshot({
      planId: 'default',
      subagentId: 'sub-worker-1',
      kind: 'PLAN_KIND_CHECKLIST',
      updatedUnixMs: '9999999999999',
      revision: '999',
    });
    const markdownNewer = makePlanSnapshot({
      planId: 'proposed:item-1',
      kind: 'PLAN_KIND_MARKDOWN',
      updatedUnixMs: '9999999999999',
      revision: '999',
      markdownContent: '# 设计提案',
    });
    const unspecifiedKind = makePlanSnapshot({
      planId: 'unknown',
      kind: 'PLAN_KIND_UNSPECIFIED',
      updatedUnixMs: '9999999999999',
      revision: '999',
    });
    expect(selectPrimaryChecklistPlan([subagentNewer, markdownNewer, unspecifiedKind])).toBeNull();

    // 使用超出 Number.MAX_SAFE_INTEGER 的 uint64 revision 校验 BigInt 精确比较
    const olderTime = makePlanSnapshot({
      planId: 'plan-old',
      updatedUnixMs: '1765000000100',
      revision: '9007199254740999',
    });
    const sameTimeLowerRev = makePlanSnapshot({
      planId: 'plan-rev-low',
      updatedUnixMs: '1765000000200',
      revision: '9007199254740992',
    });
    const sameTimeHigherRev = makePlanSnapshot({
      planId: 'plan-rev-high',
      updatedUnixMs: '1765000000200',
      revision: '9007199254740993',
    });

    const selected = selectPrimaryChecklistPlan([
      olderTime,
      subagentNewer,
      sameTimeLowerRev,
      markdownNewer,
      sameTimeHigherRev,
    ]);
    expect(selected?.planId).toBe('plan-rev-high');
  });

  it('mapServerPlanToFloatingEntries 完整映射 5 态与 activeLabel / description / blockedBy / owner / explanation / title', () => {
    const mapped = mapServerPlanToFloatingEntries(
      makePlanSnapshot({
        title: '重构计划',
        explanation: '先完成后端契约再升级桌面胶囊',
        entries: [
          makePlanEntry({ id: 't1', content: '步骤一', status: 'PLAN_ENTRY_STATUS_COMPLETED', priority: 'high' }),
          makePlanEntry({
            id: 't2',
            content: '步骤二',
            activeLabel: '正在执行步骤二',
            description: '覆盖五态样式',
            status: 'PLAN_ENTRY_STATUS_IN_PROGRESS',
            owner: 'worker-a',
          }),
          makePlanEntry({ id: 't3', content: '步骤三', status: 'PLAN_ENTRY_STATUS_PENDING', blockedBy: ['t2'] }),
          makePlanEntry({ id: 't4', content: '步骤四', status: 'PLAN_ENTRY_STATUS_SKIPPED' }),
          makePlanEntry({ id: 't5', content: '步骤五', status: 'PLAN_ENTRY_STATUS_FAILED' }),
        ],
      }),
    );

    expect(mapped.title).toBe('重构计划');
    expect(mapped.explanation).toBe('先完成后端契约再升级桌面胶囊');
    expect(mapped.entries).toEqual([
      { id: 't1', content: '步骤一', status: 'completed', priority: 'high' },
      {
        id: 't2',
        content: '步骤二',
        activeLabel: '正在执行步骤二',
        description: '覆盖五态样式',
        status: 'in_progress',
        owner: 'worker-a',
      },
      { id: 't3', content: '步骤三', status: 'pending', blockedBy: ['t2'] },
      { id: 't4', content: '步骤四', status: 'skipped' },
      { id: 't5', content: '步骤五', status: 'failed' },
    ]);
  });

  it('渲染 5 态图标、activeLabel 收起优先、多并行 in_progress 计数、explanation 与 blockedBy 依赖提示', () => {
    const entries: readonly FloatingPlanEntry[] = [
      { id: 's1', content: '准备数据结构', status: 'completed' },
      { id: 's2', content: '实现五态胶囊渲染', activeLabel: '正在升级五态胶囊', status: 'in_progress' },
      { id: 's3', content: '接入权威源开关', activeLabel: '正在接入权威源', status: 'in_progress' },
      { id: 's4', content: '等待前置验证', status: 'pending', blockedBy: ['s2'] },
      { id: 's5', content: '上游已完成的步骤', status: 'pending', blockedBy: ['s1'] },
      { id: 's6', content: '跳过旧版实验项', status: 'skipped' },
    ];

    const stripHtml = renderToStaticMarkup(
      <ContextStripPlanPill entries={entries} explanation="按阶段推进桌面端改造" />,
    );
    expect(stripHtml).toContain('正在升级五态胶囊 · 等 2 项进行中');
    expect(stripHtml).not.toContain('实现五态胶囊渲染');
    expect(stripHtml).toContain('1/5');

    const floatingHtml = renderToStaticMarkup(
      <FloatingPlanPill entries={entries} explanation="按阶段推进桌面端改造" />,
    );
    expect(floatingHtml).toContain('正在升级五态胶囊 · 等 2 项进行中');

    const dockedOpenHtml = renderToStaticMarkup(
      <DockedPlanRimBar entries={entries} explanation="按阶段推进桌面端改造" open />,
    );
    expect(dockedOpenHtml).toContain('data-slot="floating-plan-explanation"');
    expect(dockedOpenHtml).toContain('按阶段推进桌面端改造');
    expect(dockedOpenHtml).toContain('实现五态胶囊渲染');
    expect(dockedOpenHtml).toContain('data-step-status="completed"');
    expect(dockedOpenHtml).toContain('data-step-status="in_progress"');
    expect(dockedOpenHtml).toContain('data-step-status="pending"');
    expect(dockedOpenHtml).toContain('data-step-status="skipped"');
    expect(dockedOpenHtml).toContain('已跳过');
    // s4 依赖未完成的 s2 -> 展示等待前置提示；s5 仅依赖已完成的 s1 -> 不展示
    expect(dockedOpenHtml.match(/data-slot="floating-plan-step-blocked"/g) ?? []).toHaveLength(1);
    expect(dockedOpenHtml).toContain('等待前置步骤');
  });

  it('failed 态显式标红警示且绝不判为 allDone；全 skipped 态退化展示「已跳过」且绝不输出 0/0 或全部完成', () => {
    const failedEntries: readonly FloatingPlanEntry[] = [
      { id: 'f1', content: '步骤一', status: 'completed' },
      { id: 'f2', content: '运行集成校验', status: 'failed' },
    ];
    const failedStripHtml = renderToStaticMarkup(<ContextStripPlanPill entries={failedEntries} />);
    expect(failedStripHtml).toContain('data-plan-completed="false"');
    expect(failedStripHtml).toContain('data-plan-failed="true"');
    expect(failedStripHtml).toContain('data-slot="context-strip-plan-failed-icon"');
    expect(failedStripHtml).toContain('text-destructive');
    expect(failedStripHtml).toContain('1/2');

    const failedListHtml = renderToStaticMarkup(
      <FloatingPlanListContent entries={failedEntries} doneCount={1} totalCount={2} allDone={false} hasFailed />,
    );
    expect(failedListHtml).toContain('有失败项');
    expect(failedListHtml).toContain('data-step-status="failed"');
    expect(failedListHtml).toContain('text-destructive');
    expect(failedListHtml).not.toContain('全部完成');

    const allSkippedEntries: readonly FloatingPlanEntry[] = [
      { id: 'k1', content: '可选步骤一', status: 'skipped' },
      { id: 'k2', content: '可选步骤二', status: 'skipped' },
    ];
    const skippedStripHtml = renderToStaticMarkup(<ContextStripPlanPill entries={allSkippedEntries} />);
    expect(skippedStripHtml).toContain('data-plan-completed="false"');
    expect(skippedStripHtml).toContain('data-plan-skipped="true"');
    expect(skippedStripHtml).toContain('data-slot="context-strip-plan-skipped-icon"');
    expect(skippedStripHtml).toContain('已跳过');
    expect(skippedStripHtml).not.toContain('0/0');
    expect(skippedStripHtml).not.toContain('全部完成');

    const skippedListHtml = renderToStaticMarkup(
      <FloatingPlanListContent entries={allSkippedEntries} doneCount={0} totalCount={0} allDone={false} allSkipped />,
    );
    expect(skippedListHtml).toContain('已跳过');
    expect(skippedListHtml).not.toContain('0/0');
    expect(skippedListHtml).not.toContain('全部完成');
  });

  it('extractSessionPlanEntries 保留旧版兜底并支持 5 态与 activeForm / blockedBy 可选提取', () => {
    const legacyTool = makeLegacyPlanToolItem('TodoWrite', {
      todos: [
        { id: 'c1', content: '排查日志', activeForm: '正在排查日志', status: 'in_progress' },
        { id: 'c2', content: '验证修复', status: 'pending', blockedBy: ['c1'] },
        { id: 'c3', content: '跳过旧测试', status: 'skipped' },
        { id: 'c4', content: '构建异常', status: 'failed' },
      ],
    });
    expect(extractSessionPlanEntries([legacyTool])).toEqual([
      { id: 'c1', content: '排查日志', activeLabel: '正在排查日志', status: 'in_progress' },
      { id: 'c2', content: '验证修复', status: 'pending', blockedBy: ['c1'] },
      { id: 'c3', content: '跳过旧测试', status: 'skipped' },
      { id: 'c4', content: '构建异常', status: 'failed' },
    ]);
  });

  it('SessionChatPage 在新版 Daemon（session_plans.v1 或 hasServerPlans）下严格消费服务端计划且空态绝不回退旧消息，旧版节点平滑回退', () => {
    const legacyTool = makeLegacyPlanToolItem('update_steps', {
      steps: [{ title: '旧消息里已清空的历史步骤', status: 'in_progress' }],
    });
    const baseView = createEmptySessionViewState();

    // 1. 新版 Daemon 声明 session_plans.v1 且服务端 plans=[] -> 严格空态，绝不回退鞭尸旧工具块
    useConnectionStore.setState({
      connection: { ...INITIAL_CONNECTION_STATE, status: 'connected', handshake: makeHandshake(['session_plans.v1']) },
    });
    useSessionStore.setState({
      activeSessionId: 'sess-new-empty',
      view: { ...baseView, items: [legacyTool], plans: [], hasServerPlans: false },
    });
    const newEmptyHtml = renderToStaticMarkup(<SessionChatPage sessionId="sess-new-empty" />);
    expect(newEmptyHtml).not.toContain('data-slot="context-strip-plan-trigger"');
    expect(newEmptyHtml).not.toContain('旧消息里已清空的历史步骤');

    // 2. 新版 Daemon 提供主会话 checklist + 子代理计划 -> 仅渲染主会话 checklist（含 activeLabel）
    useSessionStore.setState({
      activeSessionId: 'sess-new-active',
      view: {
        ...baseView,
        items: [legacyTool],
        hasServerPlans: true,
        plans: [
          makePlanSnapshot({
            subagentId: 'sub-1',
            updatedUnixMs: '2000',
            entries: [makePlanEntry({ id: 'sub-e1', content: '子代理私有步骤', status: 'PLAN_ENTRY_STATUS_IN_PROGRESS' })],
          }),
          makePlanSnapshot({
            updatedUnixMs: '1500',
            revision: '12',
            explanation: '服务端权威计划说明',
            entries: [
              makePlanEntry({ id: 'm1', content: '步骤一', status: 'PLAN_ENTRY_STATUS_COMPLETED' }),
              makePlanEntry({
                id: 'm2',
                content: '步骤二',
                activeLabel: '正在同步服务端权威计划',
                status: 'PLAN_ENTRY_STATUS_IN_PROGRESS',
              }),
            ],
          }),
        ],
      },
    });
    const newActiveHtml = renderToStaticMarkup(<SessionChatPage sessionId="sess-new-active" />);
    expect(newActiveHtml).toContain('data-slot="context-strip-plan-trigger"');
    expect(newActiveHtml).toContain('正在同步服务端权威计划');
    expect(newActiveHtml).toContain('1/2');
    expect(newActiveHtml).not.toContain('子代理私有步骤');
    expect(newActiveHtml).not.toContain('旧消息里已清空的历史步骤');

    // 3. 握手未声明能力位但 view.hasServerPlans=true 且 plans=[] -> 依然严格空态，不回退旧消息
    useConnectionStore.setState({
      connection: { ...INITIAL_CONNECTION_STATE, status: 'connected', handshake: makeHandshake([]) },
    });
    useSessionStore.setState({
      activeSessionId: 'sess-has-server-cleared',
      view: { ...baseView, items: [legacyTool], plans: [], hasServerPlans: true },
    });
    const hasServerClearedHtml = renderToStaticMarkup(<SessionChatPage sessionId="sess-has-server-cleared" />);
    expect(hasServerClearedHtml).not.toContain('data-slot="context-strip-plan-trigger"');

    // 4. 旧版 Daemon（无 session_plans.v1 且 hasServerPlans=false） -> 平滑回退 extractSessionPlanEntries
    useSessionStore.setState({
      activeSessionId: 'sess-legacy',
      view: { ...baseView, items: [legacyTool], plans: [], hasServerPlans: false },
    });
    const legacyHtml = renderToStaticMarkup(<SessionChatPage sessionId="sess-legacy" />);
    expect(legacyHtml).toContain('data-slot="context-strip-plan-trigger"');
    expect(legacyHtml).toContain('旧消息里已清空的历史步骤');
    expect(legacyHtml).toContain('0/1');
  });
});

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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeSessionSummary,
  type GetSessionSnapshotResponse__Output,
  type SessionRecapStatus__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import type { TimelineTurn } from '@/entities/timeline/index';
import {
  SessionRecapBar,
  buildSessionRecapIdentityKey,
  computeRecapExitCompensateYPx,
  computeRevertedTagIds,
  hasSessionRecapContent,
  shouldShowTimelineSessionRecap,
} from '@/features/chat-timeline/SessionRecapBar';
import {
  SESSION_RECAP_EXIT_REDUCED_SETTLE_MS,
  SESSION_RECAP_EXIT_SETTLE_MS,
  SESSION_RECAP_EXIT_X_PX,
} from '@/lib/motion';
import { SessionRecapCard } from '@/features/sidebar/SessionRecapCard';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { beginRecapSelection, type SessionRecap } from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const SAMPLE_RECAP: SessionRecap = {
  throughTurnId: 'turn-3',
  throughSeq: '42',
  generatedUnixMs: '1734500000000',
  partial: false,
  done: ['完成底座参数净化', '打通 <b>自动标题</b>'],
  next: ['历史废弃下一步字段不应显示'],
  blockers: ['不应展示的历史阻塞项'],
  nextActions: ['补充后端单次合并单测', '双主题复核侧栏堆叠'],
  appliedTagChanges: [
    {
      tagId: 'tag-opt',
      name: '进阶优化',
      icon: 'sparkles',
      colorToken: 'bamboo',
      action: 'add',
      reason: '涉及架构优化',
    },
    {
      tagId: 'tag-bug',
      name: '缺陷排查',
      icon: 'bug',
      colorToken: 'vermilion',
      action: 'remove',
      reason: '已转为优化阶段',
    },
  ],
};

function makeCommittedTurn(turnId: string): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1734500000000,
    settledUnixMs: 1734500001000,
    items: [
      {
        id: `user-${turnId}`,
        kind: 'user',
        turnId,
        text: `提问 ${turnId}`,
        clientId: 'client-1',
        mentions: [],
        timestampUnixMs: 1734500000000,
      },
      {
        id: `asst-${turnId}`,
        kind: 'assistant',
        turnId,
        text: `回答 ${turnId}`,
        timestampUnixMs: 1734500001000,
      },
    ],
  };
}

function makeSnapshot(
  recap: SessionRecap | null,
  recapStatus: SessionRecapStatus__Output | null = null,
): GetSessionSnapshotResponse__Output {
  return {
    session: null,
    latestSeq: '42',
    messages: [],
    pendingApprovals: [],
    recentEvents: [],
    hasMoreMessages: false,
    oldestMessageSeq: '0',
    externalSubagents: [],
    availableCommands: [],
    recap,
    recapStatus,
    deliveryQueue: null,
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    composerDraft: null,
    rightSideState: null,
    plans: [],
    sessionTasks: [], latestContextWindow: null,
  };
}

function makeSessionSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: overrides.sessionId ?? 'sess-ext',
    title: overrides.title ?? '外部引擎对话',
    workspaceRoot: '/repo/demo',
    harnessKind: overrides.harnessKind ?? 'HARNESS_KIND_CLAUDE_CODE',
    turnStatus: 'TURN_STATUS_COMPLETED',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet',
    latestSeq: '42',
    parentSessionId: overrides.parentSessionId ?? '',
    subsessionDepth: overrides.parentSessionId ? 1 : 0,
    providerId: 'claude',
    ...overrides,
  });
}

afterEach(() => {
  vi.useRealTimers();
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('SessionRecapBar 单栏虚线回顾框、无边框标签轻反馈与下一步推荐直发按钮', () => {
  it('纯判定：忽略仅含废弃 next/blockers 的旧回顾，支持发送隐匿、运行态隐藏、跨轮防回闪与标签撤回还原', () => {
    expect(
      hasSessionRecapContent({
        ...SAMPLE_RECAP,
        done: [],
        next: ['旧版废弃下一步'],
        blockers: ['旧阻塞'],
        nextActions: [],
        appliedTagChanges: [],
      }),
    ).toBe(false);

    expect(
      computeRevertedTagIds(['tag-opt', 'tag-keep'], SAMPLE_RECAP.appliedTagChanges),
    ).toEqual(['tag-keep', 'tag-bug']);

    const readyKey = buildSessionRecapIdentityKey(SAMPLE_RECAP);

    // 1. 生成完成且对应最新回合 -> 可见
    expect(
      shouldShowTimelineSessionRecap({
        recap: SAMPLE_RECAP,
        status: { state: 'SESSION_RECAP_STATE_READY', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        lastCommittedTurnId: 'turn-3',
        dismissedRecapKey: null,
      }),
    ).toEqual({ visible: true, showRecapContent: true, showGenerating: false, showFailed: false });

    // 2. 用户发送下一句（命中 dismissedRecapKey 或回合运行中）或处于 ask_question 等待决策中间态 -> 立刻消失
    expect(
      shouldShowTimelineSessionRecap({
        recap: SAMPLE_RECAP,
        status: { state: 'SESSION_RECAP_STATE_READY', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        waitingForDecision: true,
        lastCommittedTurnId: 'turn-3',
        dismissedRecapKey: null,
      }),
    ).toEqual({ visible: false, showRecapContent: false, showGenerating: false, showFailed: false });

    expect(
      shouldShowTimelineSessionRecap({
        recap: SAMPLE_RECAP,
        status: { state: 'SESSION_RECAP_STATE_READY', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        lastCommittedTurnId: 'turn-3',
        dismissedRecapKey: readyKey,
      }).visible,
    ).toBe(false);

    expect(
      shouldShowTimelineSessionRecap({
        recap: SAMPLE_RECAP,
        status: { state: 'SESSION_RECAP_STATE_READY', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: true,
        lastCommittedTurnId: 'turn-3',
        dismissedRecapKey: null,
      }).visible,
    ).toBe(false);

    // 3. 新轮次 turn-4 已落入 committedTurns，旧 turn-3 回顾绝不回闪重现
    expect(
      shouldShowTimelineSessionRecap({
        recap: SAMPLE_RECAP,
        status: { state: 'SESSION_RECAP_STATE_READY', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        lastCommittedTurnId: 'turn-4',
        dismissedRecapKey: null,
      }).visible,
    ).toBe(false);

    // 4. 后台 SCHEDULED / 自动 GENERATING 期间尚无新回顾 -> 不提前弹空框
    expect(
      shouldShowTimelineSessionRecap({
        recap: null,
        status: { state: 'SESSION_RECAP_STATE_SCHEDULED', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        lastCommittedTurnId: 'turn-4',
        dismissedRecapKey: null,
      }).visible,
    ).toBe(false);
    expect(
      shouldShowTimelineSessionRecap({
        recap: null,
        status: { state: 'SESSION_RECAP_STATE_GENERATING', updatedUnixMs: '1', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        lastCommittedTurnId: 'turn-4',
        dismissedRecapKey: null,
      }).visible,
    ).toBe(false);

    // 5. 新轮次 turn-4 生成新回顾 -> 重新展示虚线框
    const nextRecap: SessionRecap = {
      ...SAMPLE_RECAP,
      throughTurnId: 'turn-4',
      generatedUnixMs: '1734500999000',
    };
    expect(
      shouldShowTimelineSessionRecap({
        recap: nextRecap,
        status: { state: 'SESSION_RECAP_STATE_READY', updatedUnixMs: '2', errorCode: '', errorMessage: '' },
        refreshing: false,
        refreshError: null,
        isTurnRunning: false,
        lastCommittedTurnId: 'turn-4',
        dismissedRecapKey: readyKey,
      }),
    ).toEqual({ visible: true, showRecapContent: true, showGenerating: false, showFailed: false });
  });

  it('无回顾且空闲态严格返回 null（零高度不占位）', () => {
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(null, null)),
    } as unknown as VerdorClient);
    beginRecapSelection('sess-empty')(null, {
      state: 'SESSION_RECAP_STATE_IDLE',
      updatedUnixMs: '0',
      errorCode: '',
      errorMessage: '',
    });

    const onVisibilityChange = vi.fn();
    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-empty',
      onVisibilityChange,
    });
    harness.rerender();

    expect(harness.getTree()).toBeNull();
    expect(onVisibilityChange).toHaveBeenCalledWith(false);
    harness.unmount();
  });

  it('生成后默认展开精简单栏回顾框（无下一步列、无当前状况小标题、框内无边框标签变更与下方直发按钮），支持收起、刷新、撤回标签、直发与清除', async () => {
    const refreshSessionRecap = vi.fn(async () => ({
      recap: {
        ...SAMPLE_RECAP,
        generatedUnixMs: '1734500100000',
        done: ['已完成全量回归'],
        nextActions: ['启动实机验收'],
      },
      status: {
        state: 'SESSION_RECAP_STATE_READY' as const,
        updatedUnixMs: '1734500100000',
        errorCode: '',
        errorMessage: '',
      },
    }));
    const clearSessionRecap = vi.fn(async () => undefined);
    const updateSessionMetadata = vi.fn(async () =>
      makeSessionSummary({
        sessionId: 'sess-ready',
        tags: [],
      }),
    );
    const onSendSuggestedPrompt = vi.fn(async () => true);

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(SAMPLE_RECAP, null)),
      refreshSessionRecap,
      clearSessionRecap,
      updateSessionMetadata,
    } as unknown as VerdorClient);
    useSessionStore.setState({
      activeSessionId: 'sess-ready',
      sessions: [
        makeSessionSummary({
          sessionId: 'sess-ready',
          tags: [
            {
              tagId: 'tag-opt',
              name: '进阶优化',
              icon: 'sparkles',
              colorToken: 'bamboo',
              origin: 'TAG_ORIGIN_AI',
              taggedByModel: 'openai/gpt-4o-mini',
              reason: '优化',
              createdUnixMs: '1',
            },
            {
              tagId: 'tag-keep',
              name: '架构',
              icon: 'layers',
              colorToken: 'lapis',
              origin: 'TAG_ORIGIN_USER',
              taggedByModel: '',
              reason: '',
              createdUnixMs: '1',
            },
          ],
        }),
      ],
      committedTurns: [makeCommittedTurn('turn-3')],
      activeTurn: null,
      userSendScrollNonce: 0,
    });
    beginRecapSelection('sess-ready')(SAMPLE_RECAP, {
      state: 'SESSION_RECAP_STATE_READY',
      updatedUnixMs: '1734500000000',
      errorCode: '',
      errorMessage: '',
    });

    const onVisibilityChange = vi.fn();
    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-ready',
      onVisibilityChange,
      onSendSuggestedPrompt,
    });
    const expandedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(onVisibilityChange).toHaveBeenCalledWith(true);
    expect(expandedHtml).toContain('data-slot="session-recap-bar"');
    expect(expandedHtml).toContain('data-presentation="timeline-footer-dashed"');
    expect(expandedHtml).toContain('border-dashed');
    expect(expandedHtml).toContain('data-expanded="true"');
    expect(expandedHtml).toContain('grid-rows-[1fr]');
    expect(expandedHtml).toContain('data-slot="session-recap-done-list"');
    expect(expandedHtml).not.toContain('当前状况');
    expect(expandedHtml).not.toContain('data-slot="session-recap-col-next"');
    expect(expandedHtml).not.toContain('历史废弃下一步字段不应显示');
    expect(expandedHtml).not.toContain('阻塞');
    expect(expandedHtml).not.toContain('不应展示的历史阻塞项');
    expect(expandedHtml).toContain('&lt;b&gt;自动标题&lt;/b&gt;');
    expect(expandedHtml).toContain('select-text');
    expect(expandedHtml).not.toContain('transition-all');
    expect(expandedHtml).not.toContain('ease-in');

    // 回顾框内包裹的标签轻反馈无外层 border/bg
    expect(expandedHtml).toContain('data-slot="session-recap-tag-changes"');
    expect(expandedHtml).toContain('data-standalone="false"');
    expect(expandedHtml).toContain('会话标签已同步');
    expect(expandedHtml).toContain('进阶优化');
    expect(expandedHtml).toContain('缺陷排查');

    // 下方渲染「下一步推荐」快捷直发按钮
    expect(expandedHtml).toContain('data-slot="session-next-actions"');
    expect(expandedHtml).toContain('补充后端单次合并单测');
    expect(expandedHtml).toContain('双主题复核侧栏堆叠');

    // 点击收起 -> CSS Grid 1fr -> 0fr，顶行仅显示首条预览，无计数
    const toggleBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-toggle-btn',
    );
    expect(toggleBtn).not.toBeNull();
    (toggleBtn!.props.onClick as () => void)();
    const collapsedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(collapsedHtml).toContain('data-expanded="false"');
    expect(collapsedHtml).toContain('grid-rows-[0fr]');
    expect(collapsedHtml).not.toContain('当前状况');

    // 点击撤回标签变更 -> 调用 updateSessionMetadata 原子还原标签并隐匿提示行
    const tagStripEl = findElement(
      harness.getTree(),
      (el) => typeof el.type === 'function' && typeof el.props.onUndo === 'function',
    );
    expect(tagStripEl).not.toBeNull();
    const renderedTagStrip = (
      tagStripEl!.type as (props: Record<string, unknown>) => React.ReactNode
    )(tagStripEl!.props);
    const undoTagsBtn = findElement(
      renderedTagStrip,
      (el) => el.props['data-slot'] === 'session-recap-undo-tags-btn',
    );
    expect(undoTagsBtn).not.toBeNull();
    (undoTagsBtn!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    expect(updateSessionMetadata).toHaveBeenCalledWith({
      sessionId: 'sess-ready',
      updateTags: true,
      tagIds: ['tag-keep', 'tag-bug'],
    });
    const afterUndoHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(afterUndoHtml).not.toContain('data-slot="session-recap-tag-changes"');

    // 点击刷新 -> 调 refreshSessionRecap 并更新摘要与推荐按钮
    const refreshBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-refresh-btn',
    );
    await (refreshBtn!.props.onClick as () => Promise<void>)();
    const refreshedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(refreshSessionRecap).toHaveBeenCalledWith('sess-ready');
    expect(refreshedHtml).toContain('已完成全量回归');
    expect(refreshedHtml).toContain('启动实机验收');

    // 点击清除 -> 调 clearSessionRecap，full 档先向左轻拂柔焦渐出，结束后回到 null 零占位态
    vi.useFakeTimers();
    const clearBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-clear-btn',
    );
    await (clearBtn!.props.onClick as () => Promise<void>)();
    expect(clearSessionRecap).toHaveBeenCalledWith('sess-ready');
    const clearExitingTree = harness.rerender();
    expect(clearExitingTree).not.toBeNull();
    const clearExitingBar = findElement(
      clearExitingTree,
      (el) => el.props['data-slot'] === 'session-recap-bar',
    );
    expect(clearExitingBar?.props['data-recap-state']).toBe('exiting');
    expect(clearExitingBar?.props['data-recap-exit-direction']).toBe('left');
    vi.advanceTimersByTime(SESSION_RECAP_EXIT_SETTLE_MS + 80);
    expect(harness.rerender()).toBeNull();

    harness.unmount();

    // 独立验证点击「下一步推荐」按钮 -> 直接发送并触发整块向左轻拂渐出，收敛后归 null
    beginRecapSelection('sess-ready-send')(SAMPLE_RECAP, {
      state: 'SESSION_RECAP_STATE_READY',
      updatedUnixMs: '1734500000000',
      errorCode: '',
      errorMessage: '',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-ready-send',
      committedTurns: [makeCommittedTurn('turn-3')],
      activeTurn: null,
      userSendScrollNonce: 0,
    });
    const sendHarness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-ready-send',
      onSendSuggestedPrompt,
    });
    sendHarness.rerender();
    const nextActionsGroup = findElement(
      sendHarness.getTree(),
      (el) => el.props['data-slot'] === 'session-next-actions',
    );
    expect(nextActionsGroup?.props.className).toContain('flex-col');
    expect(nextActionsGroup?.props.className).not.toContain('flex-wrap');
    const nextActionBtn = findElement(
      sendHarness.getTree(),
      (el) => el.props['data-slot'] === 'session-next-action-btn',
    );
    expect(nextActionBtn).not.toBeNull();
    expect(nextActionBtn!.props['data-recommended']).toBe('true');
    await (nextActionBtn!.props.onClick as () => Promise<void>)();
    expect(onSendSuggestedPrompt).toHaveBeenCalledWith('补充后端单次合并单测');
    const sendExitingTree = sendHarness.rerender();
    const sendExitingBar = findElement(
      sendExitingTree,
      (el) => el.props['data-slot'] === 'session-recap-bar',
    );
    expect(sendExitingBar?.props['data-recap-state']).toBe('exiting');
    expect(sendExitingBar?.props['data-recap-exit-direction']).toBe('left');
    expect((sendExitingBar?.props.animate as Record<string, unknown>)?.x).toBe(
      SESSION_RECAP_EXIT_X_PX,
    );
    expect(
      findElement(sendExitingTree, (el) => el.props['data-slot'] === 'session-next-action-btn')
        ?.props.disabled,
    ).toBe(true);
    vi.advanceTimersByTime(SESSION_RECAP_EXIT_SETTLE_MS + 80);
    expect(sendHarness.rerender()).toBeNull();
    sendHarness.unmount();
    vi.useRealTimers();
  });

  it('关闭自动回顾时支持独立展示下一步推荐按钮与带轻虚线外框的标签变更轻反馈', () => {
    const standaloneRecap: SessionRecap = {
      throughTurnId: 'turn-5',
      throughSeq: '50',
      generatedUnixMs: '1734500500000',
      partial: false,
      done: [],
      next: [],
      blockers: [],
      nextActions: ['只开下一步推荐时的直发按钮'],
      appliedTagChanges: [
        {
          tagId: 'tag-opt',
          name: '进阶优化',
          icon: 'sparkles',
          colorToken: 'bamboo',
          action: 'add',
          reason: '',
        },
      ],
    };
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(standaloneRecap, null)),
    } as unknown as VerdorClient);
    useSessionStore.setState({
      activeSessionId: 'sess-standalone',
      committedTurns: [makeCommittedTurn('turn-5')],
      activeTurn: null,
      userSendScrollNonce: 0,
    });
    beginRecapSelection('sess-standalone')(standaloneRecap, {
      state: 'SESSION_RECAP_STATE_READY',
      updatedUnixMs: '1734500500000',
      errorCode: '',
      errorMessage: '',
    });

    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-standalone',
      onSendSuggestedPrompt: vi.fn(async () => true),
    });
    const html = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(html).not.toContain('data-slot="session-recap-dashed-frame"');
    expect(html).toContain('data-slot="session-recap-tag-changes"');
    expect(html).toContain('data-standalone="true"');
    expect(html).toContain('border-dashed');
    expect(html).toContain('只开下一步推荐时的直发按钮');
    harness.unmount();
  });

  it('用户发送下一句内容时虚线回顾框整块向左轻拂渐出并归 null，新轮次落稳前不回闪旧回顾，且三档降级与短对话防下跳补偿正确', () => {
    vi.useFakeTimers();
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(SAMPLE_RECAP, null)),
    } as unknown as VerdorClient);
    useSessionStore.setState({
      activeSessionId: 'sess-dismiss',
      committedTurns: [makeCommittedTurn('turn-3')],
      activeTurn: null,
      userSendScrollNonce: 0,
    });
    beginRecapSelection('sess-dismiss')(SAMPLE_RECAP, {
      state: 'SESSION_RECAP_STATE_READY',
      updatedUnixMs: '1734500000000',
      errorCode: '',
      errorMessage: '',
    });

    const onVisibilityChange = vi.fn();
    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-dismiss',
      onVisibilityChange,
    });
    expect(harness.rerender()).not.toBeNull();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(true);

    // 1. 用户按下发送下一句：userSendScrollNonce 递增 -> 立即通知不可见，并保持快照整块向左轻拂柔焦退场
    useSessionStore.setState({ userSendScrollNonce: 1 });
    const exitingTree = harness.rerender();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
    const exitingShell = findElement(
      exitingTree,
      (el) => el.props['data-slot'] === 'session-recap-shell',
    );
    const exitingBar = findElement(
      exitingTree,
      (el) => el.props['data-slot'] === 'session-recap-bar',
    );
    expect(exitingShell?.props['data-recap-exiting']).toBe('true');
    expect(exitingShell?.props.className).toContain('pointer-events-none');
    expect(exitingBar?.props['data-recap-state']).toBe('exiting');
    expect(exitingBar?.props['data-recap-exit-direction']).toBe('left');
    expect(exitingBar?.props['aria-hidden']).toBe(true);
    expect((exitingBar?.props.animate as Record<string, unknown>)?.x).toBe(
      SESSION_RECAP_EXIT_X_PX,
    );
    expect((exitingBar?.props.animate as Record<string, unknown>)?.y).toBe(0);
    const exitingHtml = renderToStaticMarkup(exitingTree as React.ReactElement);
    expect(exitingHtml).toContain('完成底座参数净化');
    expect(exitingHtml).toContain('补充后端单次合并单测');

    // 退场完成后彻底卸载归 null
    vi.advanceTimersByTime(SESSION_RECAP_EXIT_SETTLE_MS + 80);
    expect(harness.rerender()).toBeNull();

    // 2. 新轮次 turn-4 结算落入 committedTurns，仍持有旧 turn-3 回顾 -> 绝不回闪
    useSessionStore.setState({
      committedTurns: [makeCommittedTurn('turn-3'), makeCommittedTurn('turn-4')],
      activeTurn: null,
    });
    expect(harness.rerender()).toBeNull();

    // 3. 新轮次 turn-4 的新一版回顾到达 -> 解除隐匿，虚线框重新展示新回顾
    beginRecapSelection('sess-dismiss')(
      {
        ...SAMPLE_RECAP,
        throughTurnId: 'turn-4',
        throughSeq: '42',
        generatedUnixMs: '1734500120000',
        done: ['已完成 turn-4 验证'],
        next: ['准备双主题实机复核'],
      },
      {
        state: 'SESSION_RECAP_STATE_READY',
        updatedUnixMs: '1734500120000',
        errorCode: '',
        errorMessage: '',
      },
    );
    const reappeared = harness.rerender();
    expect(reappeared).not.toBeNull();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
    const reappearedHtml = renderToStaticMarkup(reappeared as React.ReactElement);
    expect(reappearedHtml).toContain('border-dashed');
    expect(reappearedHtml).toContain('已完成 turn-4 验证');
    expect(reappearedHtml).not.toContain('准备双主题实机复核');

    // 4. reduced 档退场收敛为原地纯透明淡出（零左移），off 档瞬时归 null
    useUiStore.setState({ resolvedMotionMode: 'reduced' });
    harness.rerender();
    useSessionStore.setState({ userSendScrollNonce: 2 });
    const reducedExiting = harness.rerender();
    const reducedBar = findElement(
      reducedExiting,
      (el) => el.props['data-slot'] === 'session-recap-bar',
    );
    expect(reducedBar?.props['data-recap-state']).toBe('exiting');
    expect(reducedBar?.props['data-recap-exit-direction']).toBeUndefined();
    expect(reducedBar?.props.animate).toEqual({ opacity: 0 });
    vi.advanceTimersByTime(SESSION_RECAP_EXIT_REDUCED_SETTLE_MS + 80);
    expect(harness.rerender()).toBeNull();

    useUiStore.setState({ resolvedMotionMode: 'off' });
    beginRecapSelection('sess-dismiss')(
      {
        ...SAMPLE_RECAP,
        throughTurnId: 'turn-4',
        generatedUnixMs: '1734500240000',
      },
      {
        state: 'SESSION_RECAP_STATE_READY',
        updatedUnixMs: '1734500240000',
        errorCode: '',
        errorMessage: '',
      },
    );
    expect(harness.rerender()).not.toBeNull();
    useSessionStore.setState({ userSendScrollNonce: 3 });
    expect(harness.rerender()).toBeNull();

    // 5. 短对话/临界对话防下跳补偿与长对话/清除零补偿校验
    expect(
      computeRecapExitCompensateYPx({
        beforeTop: 220,
        afterTop: 220,
        scrollTop: 0,
        afterMaxScroll: 0,
        expectScrollToBottom: true,
      }),
    ).toBe(0);
    expect(
      computeRecapExitCompensateYPx({
        beforeTop: 520,
        afterTop: 568,
        scrollTop: 400,
        afterMaxScroll: 448,
        expectScrollToBottom: true,
      }),
    ).toBe(0);
    expect(
      computeRecapExitCompensateYPx({
        beforeTop: 220,
        afterTop: 268,
        scrollTop: 0,
        afterMaxScroll: 0,
        expectScrollToBottom: true,
      }),
    ).toBe(48);
    expect(
      computeRecapExitCompensateYPx({
        beforeTop: 520,
        afterTop: 568,
        scrollTop: 0,
        afterMaxScroll: 20,
        expectScrollToBottom: true,
      }),
    ).toBe(28);

    harness.unmount();
    vi.useRealTimers();
  });

  it('FAILED 态静默仅写日志：无回顾返回 null，有旧回顾保留旧内容且不渲染更新失败角标、错误文本或重试按钮', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refreshSessionRecap = vi.fn(async () => {
      throw Object.assign(new Error('[gRPC UNIMPLEMENTED] RefreshSessionRecap'), { grpcCode: 12 });
    });
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(null, null)),
      refreshSessionRecap,
    } as unknown as VerdorClient);
    useSessionStore.setState({
      activeSessionId: 'sess-fail-empty',
      committedTurns: [makeCommittedTurn('turn-3')],
      activeTurn: null,
      userSendScrollNonce: 0,
    });
    beginRecapSelection('sess-fail-empty')(null, {
      state: 'SESSION_RECAP_STATE_FAILED',
      updatedUnixMs: '1734500000000',
      errorCode: 'timeout',
      errorMessage: '模型响应超时，请稍后重试',
    });

    // 1. 无回顾且服务端 FAILED：严格返回 null，界面完全静默
    const emptyHarness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-fail-empty',
    });
    expect(emptyHarness.rerender()).toBeNull();
    emptyHarness.unmount();

    // 2. 有旧回顾且 FAILED（及手动刷新遇 UNIMPLEMENTED）：保留旧回顾、静默写日志，不渲染红条/重试按钮
    useSessionStore.setState({
      activeSessionId: 'sess-fail',
      committedTurns: [makeCommittedTurn('turn-3')],
      activeTurn: null,
      userSendScrollNonce: 0,
    });
    beginRecapSelection('sess-fail')(SAMPLE_RECAP, {
      state: 'SESSION_RECAP_STATE_FAILED',
      updatedUnixMs: '1734500000000',
      errorCode: 'timeout',
      errorMessage: '模型响应超时，请稍后重试',
    });

    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-fail',
    });
    const failedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(failedHtml).toContain('data-recap-state="ready"');
    expect(failedHtml).toContain('完成底座参数净化');
    expect(failedHtml).not.toContain('更新失败');
    expect(failedHtml).not.toContain('模型响应超时');
    expect(failedHtml).not.toContain('data-slot="session-recap-retry-btn"');

    const refreshBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-refresh-btn',
    );
    await (refreshBtn!.props.onClick as () => Promise<void>)();
    const afterRefreshHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(refreshSessionRecap).toHaveBeenCalledWith('sess-fail');
    expect(afterRefreshHtml).toContain('完成底座参数净化');
    expect(afterRefreshHtml).not.toContain('暂不支持手动生成回顾');
    expect(afterRefreshHtml).not.toContain('更新失败');
    expect(warnSpy).toHaveBeenCalledWith(
      '[session-recap] 对话回顾生成失败',
      expect.objectContaining({ sessionId: 'sess-fail', errorCode: 'unimplemented' }),
    );
    harness.unmount();
  });

  it('侧栏悬浮回顾卡同步仅渲染精简要点列表（无下一步与当前状况小标题），子会话保持隐藏', () => {
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(SAMPLE_RECAP, null)),
    } as unknown as VerdorClient);

    const claudeSession = makeSessionSummary({
      sessionId: 'sess-claude',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    });
    beginRecapSelection('sess-claude')(SAMPLE_RECAP, null);
    const claudeCard = SessionRecapCard({ session: claudeSession, preview: true });
    expect(claudeCard).not.toBeNull();
    const visibleRecapHarness = mountHookHarness(
      hookBridge,
      claudeCard!.type as React.FC<{ sessionId: string; preview: boolean }>,
      claudeCard!.props as { sessionId: string; preview: boolean },
    );
    const claudeHtml = renderToStaticMarkup(visibleRecapHarness.rerender() as React.ReactElement);
    expect(claudeHtml).toContain('data-slot="session-recap"');
    expect(claudeHtml).not.toContain('当前状况');
    expect(claudeHtml).not.toContain('下一步');
    expect(claudeHtml).toContain('完成底座参数净化');
    expect(claudeHtml).not.toContain('阻碍');
    expect(claudeHtml).not.toContain('不应展示的历史阻塞项');
    visibleRecapHarness.unmount();

    const subSession = makeSessionSummary({
      sessionId: 'sess-sub',
      parentSessionId: 'sess-claude',
    });
    expect(SessionRecapCard({ session: subSession, preview: true })).toBeNull();
  });

  it('ask_question 等待用户回答的中间态下隐藏高阶总结与下一步推荐，答复清零后恢复展示', () => {
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(SAMPLE_RECAP, null)),
    } as unknown as VerdorClient);

    useSessionStore.setState({
      activeSessionId: 'sess-ask-hide',
      committedTurns: [makeCommittedTurn('turn-3')],
      activeTurn: null,
      userSendScrollNonce: 0,
      pendingDecisionBySession: { 'sess-ask-hide': 1 },
    });
    beginRecapSelection('sess-ask-hide')(SAMPLE_RECAP, {
      state: 'SESSION_RECAP_STATE_READY',
      updatedUnixMs: '1734500000000',
      errorCode: '',
      errorMessage: '',
    });

    const onVisibilityChange = vi.fn();
    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: 'sess-ask-hide',
      onVisibilityChange,
    });
    expect(harness.rerender()).toBeNull();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);

    // 用户直接打字或选答完成并清零等待决策态后，恢复正常呈现
    useSessionStore.setState({
      pendingDecisionBySession: {},
    });
    const restoredHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(restoredHtml).toContain('data-slot="session-recap-bar"');
    expect(restoredHtml).toContain('完成底座参数净化');
    expect(restoredHtml).toContain('data-slot="session-next-actions"');
    harness.unmount();
  });
});

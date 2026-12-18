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
import { SessionRecapBar } from '@/features/chat-timeline/SessionRecapBar';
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
  next: ['验证全引擎回顾轻条'],
  blockers: ['待确认旧节点兼容行为'],
};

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
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('SessionRecapBar 对话顶栏回顾轻条四态与交互', () => {
  it('无回顾且状态空闲时严格返回 null（零高度不占位）', () => {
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

  it('默认渲染紧凑折叠单行摘要，点击展开三栏并支持刷新、定位与清除', async () => {
    const refreshSessionRecap = vi.fn(async () => ({
      recap: { ...SAMPLE_RECAP, next: ['已完成全量回归'] },
      status: {
        state: 'SESSION_RECAP_STATE_READY' as const,
        updatedUnixMs: '1734500100000',
        errorCode: '',
        errorMessage: '',
      },
    }));
    const clearSessionRecap = vi.fn(async () => undefined);
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(SAMPLE_RECAP, null)),
      refreshSessionRecap,
      clearSessionRecap,
    } as unknown as VerdorClient);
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
    });
    const collapsedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(onVisibilityChange).toHaveBeenCalledWith(true);
    expect(collapsedHtml).toContain('data-slot="session-recap-bar"');
    expect(collapsedHtml).toContain('对话回顾');
    expect(collapsedHtml).toContain('验证全引擎回顾轻条');
    expect(collapsedHtml).toContain('已完成 2');
    expect(collapsedHtml).toContain('下一步 1');
    expect(collapsedHtml).toContain('阻塞 1');
    expect(collapsedHtml).toContain('data-expanded="false"');
    expect(collapsedHtml).toContain('grid-rows-[0fr]');
    expect(collapsedHtml).not.toContain('transition-all');
    expect(collapsedHtml).not.toContain('ease-in');

    // 点击展开 -> CSS Grid 0fr -> 1fr 平滑展开三栏，正文字段标 select-text 且纯文本转义
    const toggleBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-toggle-btn',
    );
    expect(toggleBtn).not.toBeNull();
    (toggleBtn!.props.onClick as () => void)();
    const expandedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(expandedHtml).toContain('data-expanded="true"');
    expect(expandedHtml).toContain('grid-rows-[1fr]');
    expect(expandedHtml).toContain('已完成');
    expect(expandedHtml).toContain('下一步');
    expect(expandedHtml).toContain('阻塞/风险');
    expect(expandedHtml).toContain('&lt;b&gt;自动标题&lt;/b&gt;');
    expect(expandedHtml).toContain('select-text');
    expect(expandedHtml).toContain('定位到对应轮次');

    // 点击刷新 -> 调 refreshSessionRecap 并更新摘要
    const refreshBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-refresh-btn',
    );
    await (refreshBtn!.props.onClick as () => Promise<void>)();
    const refreshedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(refreshSessionRecap).toHaveBeenCalledWith('sess-ready');
    expect(refreshedHtml).toContain('已完成全量回归');

    // 点击清除 -> 调 clearSessionRecap 并回到 null 零占位态
    const clearBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-clear-btn',
    );
    await (clearBtn!.props.onClick as () => Promise<void>)();
    expect(clearSessionRecap).toHaveBeenCalledWith('sess-ready');
    expect(harness.rerender()).toBeNull();

    harness.unmount();
  });

  it.each([
    ['SESSION_RECAP_STATE_SCHEDULED' as const, '即将整理对话回顾…', 'scheduled'],
    ['SESSION_RECAP_STATE_GENERATING' as const, '正在整理对话回顾…', 'generating'],
  ])('无旧回顾时在 %s 态显示温和状态指示', (state, expectedText, expectedAttr) => {
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(null, null)),
    } as unknown as VerdorClient);
    beginRecapSelection(`sess-${expectedAttr}`)(null, {
      state,
      updatedUnixMs: '1734500000000',
      errorCode: '',
      errorMessage: '',
    });

    const harness = mountHookHarness(hookBridge, SessionRecapBar, {
      sessionId: `sess-${expectedAttr}`,
    });
    const html = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(html).toContain(`data-recap-state="${expectedAttr}"`);
    expect(html).toContain(expectedText);
    harness.unmount();
  });

  it('FAILED 态保留旧版回顾并展示友好错误提示与重试按钮；旧版服务 UNIMPLEMENTED 优雅降级不崩溃', async () => {
    const refreshSessionRecap = vi.fn(async () => {
      throw Object.assign(new Error('[gRPC UNIMPLEMENTED] RefreshSessionRecap'), { grpcCode: 12 });
    });
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async () => makeSnapshot(SAMPLE_RECAP, null)),
      refreshSessionRecap,
    } as unknown as VerdorClient);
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
    expect(failedHtml).toContain('data-recap-state="failed"');
    expect(failedHtml).toContain('更新失败');
    expect(failedHtml).toContain('验证全引擎回顾轻条');
    expect(failedHtml).toContain('data-slot="session-recap-retry-btn"');

    // 点击重试命中旧版节点 UNIMPLEMENTED：优雅展示中文升级提示且不清空既有回顾
    const retryBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-recap-retry-btn',
    );
    await (retryBtn!.props.onClick as () => Promise<void>)();
    const afterRetryHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(refreshSessionRecap).toHaveBeenCalledWith('sess-fail');
    expect(afterRetryHtml).toContain('验证全引擎回顾轻条');
    expect(afterRetryHtml).toContain('暂不支持手动生成回顾');
    harness.unmount();
  });

  it('解除 HARNESS_KIND_BAMBOO 限制：非 Bamboo 顶层主会话可渲染悬浮回顾卡，子会话保持隐藏', () => {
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
    expect(claudeHtml).toContain('完成底座参数净化');
    visibleRecapHarness.unmount();

    const subSession = makeSessionSummary({
      sessionId: 'sess-sub',
      harnessKind: 'HARNESS_KIND_BAMBOO',
      parentSessionId: 'sess-claude',
    });
    expect(SessionRecapCard({ session: subSession, preview: true })).toBeNull();
  });
});

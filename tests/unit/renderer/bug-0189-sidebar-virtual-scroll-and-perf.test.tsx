/**
 * `BUG 0189` 回归测试：Sidebar `@tanstack/react-virtual` 虚拟滚动、流式 `latestSeq` 止血、
 * 拖拽调宽松手单次持久化、`BlurSwapText` 常态 `0` 订阅、`useHoverPlate` 零回流与滚轮静音、
 * 及 `hasPendingAskQuestionDecision` 缓存。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Reducer|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [
        name,
        (...args: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
      ];
    }),
  );
  return { ...hooks, default: hooks };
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
      return typeof selector === 'function' ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/nodes/local/sessions/s-0' }),
}));

vi.mock('@/features/archive/ArchiveProvider', () => ({
  useArchiveActions: () => ({ archive: vi.fn() }),
}));

import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { useHoverPlate, type HoverPlateHandle } from '@/components/ui/useHoverPlate';
import { hasPendingAskQuestionDecision } from '@/features/approval/askQuestion';
import {
  ProjectTree,
  SIDEBAR_GROUP_HEADER_GAP_PX,
  SIDEBAR_GROUP_HEADER_HEIGHT_PX,
  SIDEBAR_LIST_PADDING_BOTTOM_PX,
  SIDEBAR_SECTION_GAP_PX,
  SIDEBAR_SESSION_ROW_GAP_PX,
  SIDEBAR_SESSION_ROW_HEIGHT_PX,
  SIDEBAR_ZONE_DIVIDER_GAP_PX,
  buildSidebarStatusSections,
  flattenSidebarSectionsToVirtualRows,
  useSidebarActivePlate,
} from '@/features/sidebar';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import type { TimelineTurn } from '@/entities/timeline';
import { makeSessionSummary } from './helpers/timeline-fixtures';

afterEach(() => {
  bridge.current = null;
  vi.useRealTimers();
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useUiStore.setState({
    sidebarWidth: 264,
    sidebarDragging: false,
    sessionReadSeq: {},
    pinnedSessionIds: [],
    localSessionAliases: {},
    resolvedMotionMode: 'full',
    isWindowVisible: true,
  });
  vi.restoreAllMocks();
});

describe('BUG 0189 · Sidebar 虚拟滚动与核心热路径回归守护', () => {
  it('R1：flattenSidebarSectionsToVirtualRows 精确编码空间栅格，150 条会话仅渲染视口+overscan 有限 DOM 行', () => {
    const nowMs = Date.now();
    const sessions = Array.from({ length: 150 }, (_, i) =>
      makeSessionSummary({ sessionId: `s-${i}`, title: `会话 ${i}`, updatedUnixMs: String(nowMs - i * 1_000), latestSeq: '5' }),
    );
    const sections = buildSidebarStatusSections({ sessions, activeSessionId: 's-0', pinnedSessionIds: ['s-0', 's-1'], nowUnixMs: nowMs });
    const layout = flattenSidebarSectionsToVirtualRows(sections, {});
    expect(layout.rows[0]).toMatchObject({ kind: 'header', top: 0, height: SIDEBAR_GROUP_HEADER_HEIGHT_PX + SIDEBAR_GROUP_HEADER_GAP_PX });
    expect(layout.rows[1]).toMatchObject({ kind: 'session', top: 26, height: SIDEBAR_SESSION_ROW_HEIGHT_PX + SIDEBAR_SESSION_ROW_GAP_PX });
    expect(layout.rows[2]).toMatchObject({ kind: 'session', top: 82, height: SIDEBAR_SESSION_ROW_HEIGHT_PX });
    expect(layout.rows[3]).toMatchObject({ kind: 'header', top: 136, hasLeadingDivider: true, dividerBetween: 'pinned:active', height: SIDEBAR_ZONE_DIVIDER_GAP_PX + SIDEBAR_GROUP_HEADER_HEIGHT_PX + SIDEBAR_GROUP_HEADER_GAP_PX });
    expect(layout.totalHeight).toBeGreaterThan(150 * 54 + SIDEBAR_LIST_PADDING_BOTTOM_PX);

    useSessionStore.setState({ sessions, activeSessionId: 's-0' });
    const html = renderToStaticMarkup(<ProjectTree />);
    const renderedRows = (html.match(/data-slot="sidebar-session-row"/g) ?? []).length;
    expect(renderedRows).toBeGreaterThanOrEqual(12);
    expect(renderedRows).toBeLessThan(45);
    expect(html).toContain('data-slot="sidebar-status-section"');
    // 虚拟槽位因 transform 创建层叠上下文，必须高于 sidebar-active-plate (z-[1])，防不透明选中底板遮盖行文案
    expect(html).toMatch(/data-slot="sidebar-virtual-slot"[^>]*class="[^"]*z-\[2\]/);
    expect(html).toMatch(/data-slot="sidebar-status-section"[^>]*class="[^"]*z-\[2\]/);
  });

  it('R1：useSidebarActivePlate 接收预计算 activeItemOffsetTop 时，活跃行滚出视口未挂载 DOM 仍精准定位', () => {
    const backingStyle: Record<string, string> = {};
    const fakeContainer = {
      clientWidth: 240,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 600 }),
      querySelectorAll: () => [],
    } as unknown as HTMLDivElement;
    const fakePlate = {
      style: backingStyle,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 54 }),
    } as unknown as HTMLDivElement;

    const containerRef = { current: fakeContainer };
    const liftedRef = { current: new Set<string>() };
    let handle!: ReturnType<typeof useSidebarActivePlate>;
    const Probe = (props: { offsetTop: number | null }) => {
      handle = useSidebarActivePlate({
        containerRef,
        activeSessionId: 's-120',
        suppressPlate: false,
        layoutSignature: 'today:s-0,s-120',
        resetKey: 'r1',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
        isDragging: false,
        lastLiftedIdsRef: liftedRef,
        activeItemOffsetTop: props.offsetTop,
        activeItemHeight: 54,
      });
      (handle.plateRef as { current: HTMLDivElement | null }).current = fakePlate;
      return null;
    };

    const mounted = mountHookHarness(bridge, Probe, { offsetTop: 6720 });
    mounted.rerender({ offsetTop: 6720 });
    expect(backingStyle.transform).toBe('translate3d(0px, 6720px, 0)');
    expect(backingStyle.width).toBe('240px');
    expect(backingStyle.height).toBe('54px');
    expect(backingStyle.opacity).toBe('1');
    mounted.unmount();
  });

  it('R6：真实 applyBatchedFrames 50 批流式增量期间 sessions 引用零变更、零同步写盘、零 metadata RPC，落定单次收口', () => {
    const updatePreferences = vi.fn().mockResolvedValue({});
    const updateSessionMetadata = vi.fn().mockResolvedValue({});
    setVerdorClientForTests({ updatePreferences, updateSessionMetadata } as unknown as VerdorClient);

    const runningSession = makeSessionSummary({
      sessionId: 'sess-live',
      title: '流式会话',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
    });
    const baseTurn: TimelineTurn = {
      turnId: 'turn-live',
      status: 'running',
      startedUnixMs: 1_000,
      items: [],
    };
    useSessionStore.setState({
      sessions: [runningSession],
      sessionsByNode: { local: [runningSession] },
      activeSessionId: 'sess-live',
      activeSessionKey: { nodeId: 'local', sessionId: 'sess-live' },
      loadingSnapshot: false,
      activeTurn: baseTurn,
      view: {
        ...useSessionStore.getState().view,
        session: runningSession,
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '10',
        activeTurn: baseTurn,
        committedTurns: [],
        pendingApprovals: [],
      },
    });
    useUiStore.setState({ sessionReadSeq: { 'local::sess-live': 10 } });

    const initialSessionsRef = useSessionStore.getState().sessions;
    const initialByNodeRef = useSessionStore.getState().sessionsByNode;
    updatePreferences.mockClear();
    updateSessionMetadata.mockClear();

    for (let i = 1; i <= 50; i += 1) {
      useSessionStore.getState().applyBatchedFrames([
        {
          sessionId: 'sess-live',
          seq: String(10 + i),
          turnId: 'turn-live',
          timestampUnixMs: String(1_000 + i * 10),
          event: 'textDelta',
          textDelta: { text: `分片${i}` },
        } as never,
      ]);
    }

    expect(useSessionStore.getState().sessions).toBe(initialSessionsRef);
    expect(useSessionStore.getState().sessionsByNode).toBe(initialByNodeRef);
    expect(updatePreferences).toHaveBeenCalledTimes(0);
    expect(updateSessionMetadata).toHaveBeenCalledTimes(0);

    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-live',
        seq: '61',
        turnId: 'turn-live',
        timestampUnixMs: '2000',
        event: 'turnSettled',
        turnSettled: { status: 'TURN_STATUS_COMPLETED' },
      } as never,
    ]);
    expect(useSessionStore.getState().sessions[0]?.latestSeq).toBe('61');
    expect(useUiStore.getState().sessionReadSeq['local::sess-live']).toBe(61);
    expect(updatePreferences).toHaveBeenCalledTimes(1);
    expect(updateSessionMetadata).toHaveBeenCalledTimes(1);
  });

  it('R7：拖拽调宽期间 30 次 setSidebarWidth 零写盘，松手 setSidebarDragging(false) 仅持久化 1 次且同值短路', () => {
    const updatePreferences = vi.fn().mockResolvedValue({});
    setVerdorClientForTests({ updatePreferences } as unknown as VerdorClient);

    useUiStore.getState().setSidebarDragging(true);
    for (let i = 0; i < 30; i += 1) {
      useUiStore.getState().setSidebarWidth(240 + i * 2);
    }
    expect(useUiStore.getState().sidebarWidth).toBe(298);
    expect(updatePreferences).toHaveBeenCalledTimes(0);

    useUiStore.getState().setSidebarDragging(false);
    expect(updatePreferences).toHaveBeenCalledTimes(1);
    expect(updatePreferences).toHaveBeenCalledWith({ sidebarWidth: 298 });

    useUiStore.getState().setSidebarWidth(298);
    expect(updatePreferences).toHaveBeenCalledTimes(1);
  });

  it('R3：BlurSwapText 常态零 useUiStore 订阅，仅动画在途临时订阅并在切 off 档时即时 cancel', () => {
    const subscribeSpy = vi.spyOn(useUiStore, 'subscribe');
    const html = renderToStaticMarkup(
      <>{Array.from({ length: 10 }, (_, i) => <BlurSwapText key={i} text={`标题 ${i}`} crossfade />)}</>,
    );
    expect(html).toContain('标题 9');
    expect(subscribeSpy).not.toHaveBeenCalled();

    const cancel = vi.fn();
    let resolveFinished!: () => void;
    const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });
    const fakeEl = { animate: vi.fn(() => ({ cancel, finished })) } as unknown as HTMLSpanElement;

    const Probe = (props: { text: string }) => {
      const node = (BlurSwapText as unknown as { type: React.FC<{ text: string; crossfade?: boolean }> }).type({
        text: props.text,
        crossfade: false,
      }) as React.ReactElement<{ ref?: React.RefObject<HTMLSpanElement | null> }>;
      if (node.props.ref) (node.props.ref as { current: HTMLSpanElement | null }).current = fakeEl;
      return node;
    };

    const mounted = mountHookHarness(bridge, Probe, { text: '初始标题' });
    expect(subscribeSpy).toHaveBeenCalledTimes(0);

    mounted.rerender({ text: '更新后标题' });
    expect(fakeEl.animate).toHaveBeenCalledTimes(1);
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    useUiStore.setState({ resolvedMotionMode: 'off' });
    expect(cancel).toHaveBeenCalledTimes(1);
    resolveFinished();
    mounted.unmount();
  });

  it('R4：useHoverPlate 首入零 plate.getBoundingClientRect() 强制回流，滚轮期静默不测量', () => {
    vi.useFakeTimers();
    let handle!: HoverPlateHandle;
    const mounted = mountHookHarness(bridge, () => {
      handle = useHoverPlate();
      return null;
    }, {});

    const docListeners = new Map<string, Set<EventListener>>();
    const fakeDoc = {
      addEventListener: (type: string, fn: EventListener) => {
        const set = docListeners.get(type) ?? new Set<EventListener>();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const fakeScrollParent = Object.create(
      typeof Node !== 'undefined' ? Node.prototype : Object.prototype,
    ) as Node;
    const fakeContainer = {
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      ownerDocument: fakeDoc,
      addEventListener: () => {},
      contains: () => true,
      getBoundingClientRect: vi.fn(() => ({ left: 0, top: 0, width: 240, height: 600 })),
    };
    (fakeScrollParent as unknown as { contains: (n: unknown) => boolean }).contains = (n) => n === fakeContainer;

    const plateGetRect = vi.fn(() => ({ left: 0, top: 0, width: 240, height: 54 }));
    const plateStyle: Record<string, string> = {};
    (handle.containerRef as { current: unknown }).current = fakeContainer;
    (handle.plateRef as { current: unknown }).current = { style: plateStyle, getBoundingClientRect: plateGetRect };

    const rowGetRect = vi.fn(() => ({ left: 0, top: 56, width: 240, height: 54 }));
    const fakeRow = { getBoundingClientRect: rowGetRect } as unknown as HTMLElement;

    handle.moveTo(fakeRow);
    expect(plateGetRect).toHaveBeenCalledTimes(0);
    expect(plateStyle.transitionProperty).toBe('opacity');
    expect(plateStyle.opacity).toBe('1');

    rowGetRect.mockClear();
    for (const fn of docListeners.get('scroll') ?? []) {
      fn({ target: fakeScrollParent } as unknown as Event);
    }
    expect(plateStyle.opacity).toBe('0');
    handle.moveTo(fakeRow);
    expect(rowGetRect).toHaveBeenCalledTimes(0);

    vi.advanceTimersByTime(150);
    handle.moveTo(fakeRow);
    expect(rowGetRect).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });

  it('R5：hasPendingAskQuestionDecision 同回合复用缓存且保全非阻塞提问识别语义', () => {
    const normalTurn: TimelineTurn = {
      turnId: 't-normal',
      status: 'running',
      startedUnixMs: 1_000,
      items: [
        { id: 'u1', kind: 'user', turnId: 't-normal', text: '帮我查一下', timestampUnixMs: 1_001 },
        { id: 'a1', kind: 'assistant', turnId: 't-normal', text: '正在输出', timestampUnixMs: 1_002 },
      ],
    };
    expect(hasPendingAskQuestionDecision([], normalTurn)).toBe(false);
    expect(hasPendingAskQuestionDecision([], normalTurn)).toBe(false);

    const askTurn: TimelineTurn = {
      turnId: 't-ask',
      status: 'completed',
      startedUnixMs: 2_000,
      items: [
        {
          id: 'tc-1',
          kind: 'tool_call',
          turnId: 't-ask',
          toolCallId: 'call-q1',
          toolName: 'ask_question',
          status: 'completed',
          isError: false,
          inputJson: '{"questions":[{"question":"选哪个"}]}',
          output: '',
          activity: { verb: 'question', verbLabel: { active: '提问中', done: '已提问' }, target: '' },
          timestampUnixMs: 2_001,
        },
      ],
    };
    expect(hasPendingAskQuestionDecision([askTurn], null, { runtimeWaitingForDecision: false })).toBe(true);
    expect(
      hasPendingAskQuestionDecision([askTurn], null, {
        runtimeWaitingForDecision: false,
        submittedQuestionIds: ['call-q1'],
      }),
    ).toBe(false);
  });
});

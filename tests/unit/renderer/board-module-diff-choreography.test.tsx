/**
 * 实况看板「模块级差量演进」三拍编排、交叉高斯模糊净化、首帧退场保活与防回退单测（plan/0107 · spec/0020）。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeBackgroundTaskSummary } from '@shared/types/index';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useDeferredValue') {
        return [name, (...args: unknown[]) => (bridge.current ? args[0] : Reflect.apply(original as (...a: unknown[]) => unknown, null, args))];
      }
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context|Reducer)$/.test(key)) {
        return [name, original];
      }
      return [name, (...args: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args)];
    }),
  );
  return { ...hooks, default: hooks };
});

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

const motionAnimateSpy = vi.hoisted(() => vi.fn(() => ({ cancel: vi.fn(), stop: vi.fn(), then: vi.fn() })));
vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    animate: motionAnimateSpy,
    releaseElement: vi.fn(),
    frame: { ...actual.frame, postRender: (cb: () => void) => cb() },
  };
});

vi.mock('zustand/react/shallow', () => ({ useShallow: <T,>(selector: T) => selector }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { sanitizeMorphClone } from '@/components/ui/blur-morph-surface';
import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { BoardCardsStack } from '@/features/right-side/board/BoardCardsStack';
import { PluginStatusCard } from '@/features/right-side/board/PluginStatusCard';
import {
  useBoardModuleDiffChoreography,
  type UseBoardModuleDiffChoreographyOptions,
} from '@/features/right-side/board/useBoardModuleDiffChoreography';
import { useBoardSort } from '@/features/right-side/board/useBoardSort';
import {
  CHOREO_BOARD_DIFF_EXIT_SLIDE_MS,
  CHOREO_BOARD_DIFF_MID_INSERT_WAIT_MS,
  MAX_TRANSIENT_BLUR_MS,
  MAX_TRANSIENT_BLUR_PX,
  REDUCED_FADE_MAX_MS,
  computeBoardDiffSchedule,
  createBoardCrossBlurKeyframes,
} from '@/lib/motion';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRect = (h: number): DOMRect => ({ height: h, top: 0, left: 0, right: 320, bottom: h, width: 320, x: 0, y: 0, toJSON: () => ({}) });

function createMockSlotElement(heightPx: number): HTMLDivElement {
  const inner = {
    dataset: {} as Record<string, string | undefined>,
    style: { height: '', marginTop: '', overflow: '', removeProperty: vi.fn() },
    getBoundingClientRect: () => makeRect(heightPx),
    querySelector: () => null,
    firstElementChild: null,
    animate: vi.fn(),
  };
  const outer = {
    dataset: {} as Record<string, string | undefined>,
    style: {
      height: '',
      marginTop: '',
      overflow: '',
      removeProperty(prop: string) {
        if (prop === 'height') this.height = '';
        else if (prop === 'margin-top') this.marginTop = '';
        else if (prop === 'overflow') this.overflow = '';
      },
    },
    getBoundingClientRect: () => makeRect(heightPx),
    querySelector: (sel: string) => (sel.includes('data-board-surface') ? inner : null),
    firstElementChild: inner,
    animate: vi.fn(),
  };
  return outer as unknown as HTMLDivElement;
}

function installBrowserRuntimeStub() {
  const g = globalThis as Record<string, unknown>;
  const prevWin = g.window;
  const prevDoc = g.document;
  g.window = {
    requestAnimationFrame: (cb: FrameRequestCallback) => (cb(0), 1),
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ marginTop: '10px', gridTemplateColumns: 'none' }),
  };
  g.document = {};
  return () => {
    if (prevWin === undefined) delete g.window;
    else g.window = prevWin;
    if (prevDoc === undefined) delete g.document;
    else g.document = prevDoc;
  };
}

let restoreRuntime: (() => void) | null = null;

afterEach(() => {
  restoreRuntime?.();
  restoreRuntime = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  motionAnimateSpy.mockClear();
  useSessionStore.getState().reset();
  useTerminalStore.getState().reset();
  useConnectionStore.getState().reset();
  usePluginStore.setState({ boardStatusItems: [], boardStatusBySession: {}, plugins: [] });
  useProjectStore.setState({ projectsById: {}, activeMountIdBySession: {} });
  useUiStore.getState().reset();
});

const makeTerm = (taskId: string, sessionId: string, workspaceRoot: string, title: string) =>
  normalizeBackgroundTaskSummary({
    taskId, sessionId, workspaceRoot, title,
    scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_RUNNING', command: 'pnpm dev',
    category: 'TASK_CATEGORY_USER_PTY', kind: 'user_pty', cols: 80, rows: 24, exitCode: 0,
    viewportOwnerClientId: '', createdUnixMs: '1000', updatedUnixMs: '2000',
  });

describe('实况看板模块级差量演进（plan/0107）', () => {
  it('computeBoardDiffSchedule 与 createBoardCrossBlurKeyframes 严守三级降级与模糊预算红线', () => {
    const mid = computeBoardDiffSchedule({ mode: 'full', hasExiting: true, hasEntering: true, hasMidInsert: true });
    expect(mid.layoutDelayMs).toBe(CHOREO_BOARD_DIFF_EXIT_SLIDE_MS);
    expect(mid.enterDelayMs).toBe(CHOREO_BOARD_DIFF_EXIT_SLIDE_MS + CHOREO_BOARD_DIFF_MID_INSERT_WAIT_MS);
    expect(mid.enterStaggerMs).toBe(45);

    const reduced = computeBoardDiffSchedule({ mode: 'reduced', hasExiting: true, hasEntering: true, hasMidInsert: true });
    expect(reduced.layoutDelayMs).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    expect(reduced.enterDelayMs).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
    expect(reduced.enterStaggerMs).toBe(0);
    expect(computeBoardDiffSchedule({ mode: 'off', hasExiting: true, hasEntering: true, hasMidInsert: true }).enterDelayMs).toBe(0);

    const fullBlur = createBoardCrossBlurKeyframes('full')!;
    expect(fullBlur.outgoingDurationMs).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_MS);
    expect(fullBlur.incomingDurationMs).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_MS);
    const radius = Number(String(fullBlur.incomingKeyframes[0].filter).match(/blur\(([\d.]+)px\)/)?.[1]);
    expect(radius).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_PX);
    expect(fullBlur.incomingKeyframes[1].filter).toBe('blur(0px)');
    expect('filter' in createBoardCrossBlurKeyframes('reduced')!.incomingKeyframes[0]).toBe(false);
    expect(createBoardCrossBlurKeyframes('off')).toBeNull();
  });

  it('sanitizeMorphClone 剥离敏感选择器与非 SVG id，同时保护 SVG defs 渐变引用并标记 aria-hidden/inert', () => {
    const makeNode = (attrs: Record<string, string>, inSvg: boolean, children: unknown[] = []) => {
      const map = new Map(Object.entries(attrs));
      const classSet = new Set<string>();
      const node: Record<string, unknown> = {
        classList: { add: (c: string) => classSet.add(c), has: (c: string) => classSet.has(c) },
        hasAttribute: (k: string) => map.has(k),
        getAttribute: (k: string) => map.get(k) ?? null,
        setAttribute: (k: string, v: string) => map.set(k, v),
        removeAttribute: (k: string) => map.delete(k),
        closest: (sel: string) => (sel === 'svg' && inSvg ? {} : null),
        querySelectorAll: () => children,
        tabIndex: 0,
        cloneNode: () => node,
      };
      return node;
    };

    const htmlChild = makeNode({ id: 'btn-1', 'data-slot': 'board-terminal-stop-btn', 'data-task-id': 't1' }, false);
    const svgGrad = makeNode({ id: 'brand-grad-1' }, true);
    const root = makeNode({ id: 'card-root', 'data-board-key': 'terminals', 'data-slot': 'board-terminals-card' }, false, [htmlChild, svgGrad]);

    const cleaned = sanitizeMorphClone(root as unknown as HTMLElement) as unknown as Record<string, unknown>;
    expect((cleaned.getAttribute as (k: string) => string | null)('aria-hidden')).toBe('true');
    expect(cleaned.inert).toBe(true);
    expect((cleaned.hasAttribute as (k: string) => boolean)('data-board-key')).toBe(false);
    expect((htmlChild.hasAttribute as (k: string) => boolean)('id')).toBe(false);
    expect((htmlChild.hasAttribute as (k: string) => boolean)('data-task-id')).toBe(false);
    expect(htmlChild.tabIndex).toBe(-1);
    expect((svgGrad.getAttribute as (k: string) => string | null)('id')).toBe('brand-grad-1');
  });

  it('useBoardModuleDiffChoreography 严格执行三拍接力、Beat 2 恢复 overflow:visible、连切续收不弹回与 0px 兜底', () => {
    vi.useFakeTimers();
    restoreRuntime = installBrowserRuntimeStub();

    const gridRef = { current: null };
    let latest!: ReturnType<typeof useBoardModuleDiffChoreography<string>>;
    const Harness = (props: UseBoardModuleDiffChoreographyOptions<string>) => ((latest = useBoardModuleDiffChoreography(props)), null);
    const baseOpts: UseBoardModuleDiffChoreographyOptions<string> = {
      visible: true, deferred: false, embedded: false, overlayCompact: false,
      displayIds: ['agents', 'terminals', 'deliverables'],
      snapshotByCard: { agents: 'A-agents', terminals: 'A-terms', deliverables: 'A-deliv' },
      slotGapPx: 10, motionMode: 'full', isWindowVisible: true, gridContainerRef: gridRef,
    };

    const mounted = mountHookHarness(bridge, Harness, baseOpts);
    const termEl = createMockSlotElement(132);
    const statusEl = createMockSlotElement(118);
    latest.registerSlotElement('terminals', termEl);
    latest.registerSlotElement('status', statusEl);

    // 1. 跨会话差量：terminals 退场 + status 中间插入（首帧同步水合 frozenSnapshot 防卸载坍缩，P0-1）
    mounted.rerender({ ...baseOpts, displayIds: ['agents', 'status', 'deliverables'], snapshotByCard: { agents: 'B-agents', status: 'B-status', deliverables: 'B-deliv' } });
    expect(latest.slots.find((s) => s.id === 'terminals')?.frozenSnapshot).toBe('A-terms');
    mounted.rerender();
    mounted.rerender();

    const beat0 = Object.fromEntries(latest.slots.map((s) => [s.id, s]));
    expect(beat0.terminals.phase).toBe('exiting-slide');
    expect(beat0.terminals.lockedHeightPx).toBe(132);
    expect(beat0.status.phase).toBe('entering-reserve');
    expect(beat0.status.reserveExpanding).toBe(false);
    expect(beat0.status.targetHeightPx).toBe(118);

    // Beat 1 (165ms): terminals 开始收缝，status 开始撑开占位（overflow: hidden）
    vi.advanceTimersByTime(CHOREO_BOARD_DIFF_EXIT_SLIDE_MS);
    mounted.rerender();
    expect(latest.slots.find((s) => s.id === 'terminals')?.phase).toBe('exiting-collapse');
    expect(statusEl.style.overflow).toBe('hidden');
    expect(motionAnimateSpy).toHaveBeenCalledWith(termEl, { height: [132, 0], marginTop: [10, 0] }, expect.anything());
    expect(motionAnimateSpy).toHaveBeenCalledWith(statusEl, { height: [0, 118], marginTop: [0, 10] }, expect.anything());

    // Beat 2 (+170ms): status 自右缘滑入，overflow 切回 visible 防右缘与底边裁切（P1-3）
    vi.advanceTimersByTime(CHOREO_BOARD_DIFF_MID_INSERT_WAIT_MS);
    mounted.rerender();
    expect(latest.slots.find((s) => s.id === 'status')?.phase).toBe('entering-slide');
    expect(statusEl.style.overflow).toBe('visible');

    // P1-1: 在 terminals 仍在 exiting-collapse 途中连切不含 terminals 的会话 C，不得重置 gen 弹回满高
    const collapseGenBefore = latest.slots.find((s) => s.id === 'terminals')!.gen;
    motionAnimateSpy.mockClear();
    mounted.rerender({ ...baseOpts, displayIds: ['agents', 'status'], snapshotByCard: { agents: 'C-agents', status: 'C-status' } });
    mounted.rerender();
    expect(latest.slots.find((s) => s.id === 'terminals')?.gen).toBe(collapseGenBefore);
    expect(motionAnimateSpy).not.toHaveBeenCalledWith(termEl, { height: [132, 0], marginTop: [10, 0] }, expect.anything());

    // 2. 快速连切折返救活（重新包含 terminals）+ 纯排序直通 + 0px 无布局降级 steady（P1-3）
    mounted.rerender({ ...baseOpts, displayIds: ['agents', 'terminals', 'status'], snapshotByCard: { agents: 'D-a', terminals: 'D-t', status: 'D-s' } });
    mounted.rerender();
    expect(latest.slots.find((s) => s.id === 'terminals')?.phase).toBe('steady');

    mounted.rerender({ ...baseOpts, displayIds: ['status', 'agents', 'terminals'], snapshotByCard: { agents: 'D-a', terminals: 'D-t', status: 'D-s' } });
    mounted.rerender();
    expect(latest.slots.map((s) => s.id)).toEqual(['status', 'agents', 'terminals']);

    mounted.rerender({ ...baseOpts, displayIds: ['agents'], snapshotByCard: { agents: 'E-a' } });
    vi.advanceTimersByTime(600);
    mounted.rerender();
    latest.registerSlotElement('terminals', createMockSlotElement(0));
    mounted.rerender({ ...baseOpts, displayIds: ['agents', 'terminals'], snapshotByCard: { agents: 'E-a', terminals: 'E-t' } });
    mounted.rerender();
    mounted.rerender();
    expect(latest.slots.find((s) => s.id === 'terminals')?.phase).toBe('steady');
    mounted.unmount();
  });

  it('BoardCardsStack 跨会话退场首帧保活不坍缩、deferred 原子冻结含 inert 隔离，且同会话更新零误播', () => {
    vi.useFakeTimers();
    restoreRuntime = installBrowserRuntimeStub();
    const sessA = makeSessionSummary({ sessionId: 'sess-a', title: '会话 A', workspaceRoot: '/repo-a' });
    const sessB = makeSessionSummary({ sessionId: 'sess-b', title: '会话 B', workspaceRoot: '/repo-b' });
    const sessC = makeSessionSummary({ sessionId: 'sess-c', title: '会话 C', workspaceRoot: '/repo-c' });

    useSessionStore.setState({
      activeSessionId: 'sess-a',
      view: {
        ...useSessionStore.getState().view,
        session: sessA,
        contextWindow: { usedTokens: 40_000, maxTokens: 200_000, inputTokens: 0, outputTokens: 0, thoughtTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, compacted: false },
      },
    });
    useTerminalStore.getState().hydrateSessionTasks('sess-a', [makeTerm('term-a', 'sess-a', '/repo-a', '构建 A')]);

    const stack = mountHookHarness(bridge, BoardCardsStack, { visible: true, deferred: false, floatingWidthPx: 356 });
    const findByMorphPrefix = (prefix: string) =>
      findElement(stack.getTree(), (el) => String(el.props?.morphKey ?? '').startsWith(prefix));
    const bindTerminalRef = () => {
      const slotEl = findElement(stack.getTree(), (el) => el.props?.['data-board-key'] === 'terminals');
      const refFn = (slotEl as unknown as { ref?: (el: HTMLDivElement | null) => void })?.ref;
      refFn?.(createMockSlotElement(120));
    };
    bindTerminalRef();

    // 同会话 1% 上下文推进：绝不触发高斯模糊（morphKey 保持 0）
    useSessionStore.setState((prev) => ({ view: { ...prev.view, contextWindow: { ...prev.view.contextWindow!, usedTokens: 42_000 } } }));
    stack.rerender({ visible: true, deferred: false, floatingWidthPx: 356 });
    expect(findByMorphPrefix('project:')?.props.morphKey).toBe('project:0');

    // 切向会话 B（deferred=true）：原子冻结旧快照 A，首卡透传 boardVisible/contentInert，活动槽加 inert（P1-4）
    useSessionStore.setState((prev) => ({ activeSessionId: 'sess-b', view: { ...prev.view, session: sessB } }));
    useTerminalStore.getState().hydrateSessionTasks('sess-b', [makeTerm('term-b', 'sess-b', '/repo-b', '构建 B')]);
    stack.rerender({ visible: true, deferred: true, floatingWidthPx: 356 });
    const frozenProject = findByMorphPrefix('project:');
    expect((frozenProject?.props.scope as { projectName?: string })?.projectName).toBe('会话 A');
    expect(frozenProject?.props.boardVisible).toBe(true);
    expect(frozenProject?.props.contentInert).toBe(true);
    expect(findElement(stack.getTree(), (el) => el.props?.['data-board-key'] === 'terminals')?.props.inert).toBe(true);

    // 门禁释放切至 B：跨会话 morphKey 递增至 :1
    stack.rerender({ visible: true, deferred: false, floatingWidthPx: 356 });
    expect(findByMorphPrefix('project:')?.props.morphKey).toBe('project:1');
    expect(findByMorphPrefix('terminals:')?.props.morphKey).toBe('terminals:1');

    // P0-1 真实退场回归：切至无终端的会话 C，首帧 TerminalsCard 仍凭 frozenSnapshot 保活并转入 exiting-slide
    useSessionStore.setState((prev) => ({ activeSessionId: 'sess-c', view: { ...prev.view, session: sessC } }));
    stack.rerender({ visible: true, deferred: false, floatingWidthPx: 356 });
    stack.rerender();
    const exitingSlot = findElement(stack.getTree(), (el) => el.props?.['data-board-key'] === 'terminals');
    expect(exitingSlot?.props['data-board-slot-phase']).toBe('exiting-slide');
    expect(exitingSlot?.props['data-board-exiting']).toBe('true');
    expect(exitingSlot?.props.inert).toBe(true);
    const exitingTermCard = findElement(exitingSlot, (el) => Array.isArray(el.props?.terminals));
    expect((exitingTermCard?.props.terminals as { taskId: string }[])?.[0]?.taskId).toBe('term-b');
    expect(exitingTermCard?.props.boardVisible).toBe(false);
    stack.unmount();
  });

  it('AgentsCard 切会话重置基线、PluginStatusCard 退场禁落槽，且 useBoardSort 忽略退场中槽位拖拽', () => {
    const makeAgents = (id: string) => ({
      totalCount: 1, hasLiveOrApproval: true, watchers: [],
      subAgents: [{ id, subagentId: id, kind: 'external_subagent' as const, role: `子代理 ${id}`, status: 'running' as const, hint: '执行中', elapsedLabel: '2s' }],
    });
    const card = mountHookHarness(bridge, AgentsCard, { sessionKey: 'sess-a', agents: makeAgents('ag-a'), boardVisible: true });
    card.rerender({ sessionKey: 'sess-b', agents: makeAgents('ag-b'), boardVisible: true });
    const rowEl = findElement(card.getTree(), (el) => el.key === 'sess-b::ag-b');
    expect((rowEl?.props.initialIds as Set<string>)?.has('ag-b')).toBe(true);
    card.unmount();

    const statusCard = mountHookHarness(bridge, PluginStatusCard, { items: [], workspaceRoot: '/repo', sessionId: 'sess-a', exiting: true });
    expect(statusCard.getTree()).toBeNull();
    statusCard.unmount();

    let sortResult!: ReturnType<typeof useBoardSort>;
    const SortHarness = () => ((sortResult = useBoardSort(['agents', 'terminals'])), null);
    const sortMount = mountHookHarness(bridge, SortHarness, {});
    const exitingSlotDom = { dataset: { boardKey: 'terminals', boardExiting: 'true' }, getBoundingClientRect: vi.fn() };
    const headBtn = { closest: (sel: string) => (sel === '[data-board-key]' ? exitingSlotDom : null) };
    sortResult.onPointerDown({
      isPrimary: true, button: 0, pointerId: 1, clientX: 10, clientY: 10,
      target: { closest: (sel: string) => (sel === '[data-board-toggle]' ? headBtn : null) },
      currentTarget: {},
    } as unknown as React.PointerEvent<HTMLDivElement>);
    expect(exitingSlotDom.getBoundingClientRect).not.toHaveBeenCalled();
    sortMount.unmount();
  });
});

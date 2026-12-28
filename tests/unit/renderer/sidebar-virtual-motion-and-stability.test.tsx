/**
 * Sidebar 虚拟滚动与动效稳定性专项回归测试（P0-01/02/03/04、P1-01/03/07、P2-01/03/04）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const animateCalls = vi.hoisted(
  () =>
    [] as Array<{
      readonly target: unknown;
      readonly keyframes: Record<string, unknown>;
      readonly options: Record<string, unknown>;
      readonly stop: ReturnType<typeof vi.fn>;
    }>,
);
const onAnimateStop = vi.hoisted(() => ({ current: null as ((target: unknown) => void) | null }));

vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    animate: vi.fn(
      (target: unknown, keyframes: Record<string, unknown>, options: Record<string, unknown> = {}) => {
        const stop = vi.fn(() => { onAnimateStop.current?.(target); });
        animateCalls.push({ target, keyframes, options, stop });
        return { stop };
      },
    ),
  };
});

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
        (...args: unknown[]) =>
          Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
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

import { useHoverPlate, type HoverPlateHandle } from '@/components/ui/useHoverPlate';
import {
  ProjectTree,
  buildSidebarStatusSections,
  flattenSidebarSectionsToVirtualRows,
  useSidebarActivePlate,
  useSidebarCardChoreography,
  type SidebarCardLayoutSnapshot,
} from '@/features/sidebar';
import { useSessionStore } from '@/stores/session.store';
import type { TimelineTurn } from '@/entities/timeline';
import { makeSessionSummary } from './helpers/timeline-fixtures';

interface MockRowNode {
  readonly dataset: Record<string, string>;
  readonly style: Record<string, string>;
  readonly classList: { add: (n: string) => void; remove: (n: string) => void; contains: (n: string) => boolean };
  readonly parentElement: null;
  getBoundingClientRect: () => DOMRect;
}

function makeMockRow(sessionKey: string, sessionId: string, top: number): MockRowNode {
  const classes = new Set<string>();
  return {
    dataset: { slot: 'sidebar-session-row', sessionKey, sessionId },
    style: {},
    classList: {
      add: (n) => classes.add(n),
      remove: (n) => classes.delete(n),
      contains: (n) => classes.has(n),
    },
    parentElement: null,
    getBoundingClientRect: () =>
      ({ top, left: 0, width: 240, height: 54, right: 240, bottom: top + 54, x: 0, y: top, toJSON: () => ({}) }) as DOMRect,
  };
}

afterEach(() => {
  bridge.current = null;
  animateCalls.length = 0;
  onAnimateStop.current = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useSessionStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Sidebar 虚拟滚动与动效稳定性回归守护', () => {
  it('P0-01 / P0-02：新增会话零 opacity:0 淡入，组头零 FLIP，中断后同帧 rAF 清除 Motion 异步回写残留', () => {
    const rafQueue: FrameRequestCallback[] = [];
    const scheduleRaf = (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
    vi.stubGlobal('requestAnimationFrame', scheduleRaf);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('window', {
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      requestAnimationFrame: scheduleRaf,
      cancelAnimationFrame: vi.fn(),
    });

    const rowOld = makeMockRow('local::s1', 's1', 26);
    const rowNew = makeMockRow('local::s2', 's2', 82);
    const headerNode = { dataset: { slot: 'sidebar-section-header' }, style: {} as Record<string, string> };
    const fakeContainer = {
      clientWidth: 240,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 600 }),
      querySelectorAll: (sel: string) => (sel.includes('sidebar-session-row') ? [rowOld, rowNew] : []),
    } as unknown as HTMLDivElement;
    const containerRef = { current: fakeContainer };

    onAnimateStop.current = (target) => {
      // 模拟 Motion 14.14.0 stop() -> MotionValueState.flush() 在下一帧写回半途脏值
      rafQueue.push(() => {
        const el = target as MockRowNode;
        el.style.opacity = '0.34';
        el.style.transform = 'translate3d(0px, -35px, 0)';
      });
    };

    const Probe = (props: { cards: readonly SidebarCardLayoutSnapshot[]; orderKey: string }) => {
      useSidebarCardChoreography({
        containerRef,
        sections: [],
        collapsedGroups: {},
        resetKey: 'local',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
        disabled: false,
        virtualCards: props.cards,
        layoutOrderKey: props.orderKey,
      });
      return null;
    };

    const cards1: SidebarCardLayoutSnapshot[] = [{ sessionId: 'local::s1', sectionId: 'today', index: 0, top: 26 }];
    const cards2: SidebarCardLayoutSnapshot[] = [
      { sessionId: 'local::s1', sectionId: 'running', index: 0, top: 26 },
      { sessionId: 'local::s2', sectionId: 'running', index: 1, top: 82 },
    ];
    const s1Moved: SidebarCardLayoutSnapshot[] = [
      { sessionId: 'local::s1', sectionId: 'today', index: 0, top: 136 },
      { sessionId: 'local::s2', sectionId: 'running', index: 0, top: 26 },
    ];

    const mounted = mountHookHarness(bridge, Probe, { cards: cards1, orderKey: 'today:local::s1' });
    mounted.rerender({ cards: cards2, orderKey: 'running:local::s1,local::s2' });

    // 新会话 s2 绝不被设为 opacity: 0 或触发透明度 enter；组头零 transform
    expect(rowNew.style.opacity ?? '').toBe('');
    expect(animateCalls.some((c) => c.target === rowNew)).toBe(false);
    expect(animateCalls.some((c) => c.target === headerNode)).toBe(false);

    // 场景 A：s1 跨组动画在途被中断并紧接着进入另一场位移 -> 独立 opacity 守卫确保绝不变灰
    mounted.rerender({ cards: s1Moved, orderKey: 'running:local::s2|today:local::s1' });
    expect(animateCalls.some((c) => c.target === rowOld)).toBe(true);
    mounted.rerender({ cards: cards2, orderKey: 'running:local::s1,local::s2|re-lifted' });
    while (rafQueue.length > 0) rafQueue.shift()!(16);
    expect(rowOld.style.opacity).toBe('');

    // 场景 B：s1 动画在途被中断并转入静止态（同坐标） -> opacity 与 transform 均彻底清零
    mounted.rerender({ cards: cards2, orderKey: 'running:local::s1,local::s2|static' });
    while (rafQueue.length > 0) rafQueue.shift()!(16);
    expect(rowOld.style.opacity).toBe('');
    expect(rowOld.style.transform).toBe('');
    mounted.unmount();
  });

  it('P0-03：虚拟窗口滚动后遇后台重排，已存在老会话绝不误判为 enter，且滚动期零动画', () => {
    const nowMs = Date.now();
    const sessions = Array.from({ length: 120 }, (_, i) =>
      makeSessionSummary({ sessionId: `s-${i}`, title: `历史会话 ${i}`, updatedUnixMs: String(nowMs - i * 1_000) }),
    );
    const layout1 = flattenSidebarSectionsToVirtualRows(
      buildSidebarStatusSections({ sessions, activeSessionId: null, nowUnixMs: nowMs }),
      {},
    );
    const mountedRows = Array.from({ length: 16 }, (_, idx) => {
      const sid = `s-${80 + idx}`;
      return makeMockRow(sid, sid, layout1.sessionRowTopById.get(sid) ?? 0);
    });
    const containerRef = {
      current: {
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 600 }),
        querySelectorAll: (sel: string) => (sel.includes('sidebar-session-row') ? mountedRows : []),
      } as unknown as HTMLDivElement,
    };
    const isScrollingRef = { current: false };
    const mounted = mountHookHarness(
      bridge,
      (props: { layout: ReturnType<typeof flattenSidebarSectionsToVirtualRows> }) => {
        useSidebarCardChoreography({
          containerRef,
          sections: [],
          collapsedGroups: {},
          resetKey: 'r1',
          resolvedMotionMode: 'full',
          isWindowVisible: true,
          disabled: false,
          virtualCards: props.layout.virtualCards,
          layoutOrderKey: props.layout.orderSignature,
          isScrollingRef,
        });
        return null;
      },
      { layout: layout1 },
    );

    const reordered = [sessions[1]!, sessions[0]!, ...sessions.slice(2)];
    const layout2 = flattenSidebarSectionsToVirtualRows(
      buildSidebarStatusSections({ sessions: reordered, activeSessionId: null, nowUnixMs: nowMs }),
      {},
    );
    mounted.rerender({ layout: layout2 });

    expect(animateCalls).toHaveLength(0);
    for (const r of mountedRows) expect(r.style.opacity ?? '').toBe('');
    mounted.unmount();
  });

  it('P0-04 / P1-01 / P2-04：多设备同 sessionId 严格隔离，同高换序不改 geometrySignature，输出 data-virtualized', () => {
    const nowMs = Date.now();
    const sA = makeSessionSummary({ sessionId: 'shared-1', title: 'A节点会话', projectId: 'proj-1', updatedUnixMs: String(nowMs) });
    const sB = makeSessionSummary({ sessionId: 'shared-1', title: 'B节点会话', projectId: 'proj-1', updatedUnixMs: String(nowMs - 5_000) });

    const sections = buildSidebarStatusSections({
      sessions: [sA, sB],
      sessionEntries: [
        { nodeId: 'node-a', session: sA },
        { nodeId: 'node-b', session: sB },
      ],
      activeSessionId: 'shared-1',
      activeSessionKey: { nodeId: 'node-b', sessionId: 'shared-1' },
      projectsByNode: {
        'node-a': { 'proj-1': { projectId: 'proj-1', displayName: 'RepoAlpha', mounts: [{ mountId: 'm1', mountAlias: 'RepoAlpha', status: 'active' }] } as never },
        'node-b': { 'proj-1': { projectId: 'proj-1', displayName: 'RepoBeta', mounts: [{ mountId: 'm2', mountAlias: 'RepoBeta', status: 'active' }] } as never },
      },
      nowUnixMs: nowMs,
    });
    const items = sections.flatMap((sec) => sec.items);
    expect(items).toHaveLength(2);
    const itemA = items.find((it) => it.nodeId === 'node-a');
    const itemB = items.find((it) => it.nodeId === 'node-b');
    expect(itemA?.mountBadge?.label).toBe('RepoAlpha');
    expect(itemB?.mountBadge?.label).toBe('RepoBeta');
    // activeSessionKey 仅命中 node-b::shared-1（归入 today），绝不误将 node-a::shared-1 置为活跃已读
    expect(itemA?.indicator).toBe('unread');
    expect(itemB?.indicator).toBe('idle');

    const layoutA = flattenSidebarSectionsToVirtualRows(sections, {});
    expect(layoutA.sessionRowTopByKey.get('node-a::shared-1')).toBe(26);
    expect(layoutA.sessionRowTopByKey.get('node-b::shared-1')).toBe(118);

    // 同组同高两张卡片互换顺序，geometrySignature 保持恒定（避免无谓 virtualizer.measure()）
    const s1 = makeSessionSummary({ sessionId: 'eq-1', title: '同组一', latestSeq: '1', lastReadSeq: '1', updatedUnixMs: String(nowMs) });
    const s2 = makeSessionSummary({ sessionId: 'eq-2', title: '同组二', latestSeq: '1', lastReadSeq: '1', updatedUnixMs: String(nowMs - 1_000) });
    const pairSecs = buildSidebarStatusSections({ sessions: [s1, s2], activeSessionId: null, nowUnixMs: nowMs });
    const layoutPair = flattenSidebarSectionsToVirtualRows(pairSecs, {});
    const layoutSwapped = flattenSidebarSectionsToVirtualRows(
      [{ ...pairSecs[0]!, items: [pairSecs[0]!.items[1]!, pairSecs[0]!.items[0]!] }],
      {},
    );
    expect(layoutSwapped.geometrySignature).toBe(layoutPair.geometrySignature);
    expect(layoutSwapped.orderSignature).not.toBe(layoutPair.orderSignature);

    useSessionStore.setState({ sessions: [sA], activeSessionId: 'shared-1' });
    const html = renderToStaticMarkup(<ProjectTree />);
    expect(html).toContain('data-virtualized="true"');
  });

  it('P2-01 / P2-03 / P1-07：HoverPlate 空态重建新 DOM 重写宽高、moveToRect 零测量', () => {
    vi.useFakeTimers();
    let handle!: HoverPlateHandle;
    const mounted = mountHookHarness(bridge, () => {
      handle = useHoverPlate();
      return null;
    }, {});

    const fakeContainer = {
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      contains: () => true,
      getBoundingClientRect: vi.fn(() => ({ left: 0, top: 0, width: 240, height: 600 })),
    };

    const styleA: Record<string, string> = {};
    (handle.containerRef as { current: unknown }).current = fakeContainer;
    (handle.plateRef as { current: unknown }).current = { style: styleA };

    handle.moveToRect(0, 56, 240, 54);
    expect(styleA.width).toBe('240px');
    expect(styleA.height).toBe('54px');
    expect(styleA.transform).toBe('translate3d(0px, 56px, 0)');
    expect(fakeContainer.getBoundingClientRect).toHaveBeenCalledTimes(0);

    // 模拟空态卸载后重新挂入全新 plate DOM（同宽高 240x54），必须重新写入宽高杜绝 0×0 隐身
    const styleB: Record<string, string> = {};
    (handle.plateRef as { current: unknown }).current = { style: styleB };
    handle.moveToRect(0, 112, 240, 54);
    expect(styleB.width).toBe('240px');
    expect(styleB.height).toBe('54px');
    expect(styleB.opacity).toBe('1');
    mounted.unmount();
  });

  it('P1-03：多节点 sessionsByNode 流式 30 批增量保持全节点分桶零重分配且 activePlate 同帧纠偏', () => {
    const sLive = makeSessionSummary({ sessionId: 'live-1', turnStatus: 'TURN_STATUS_RUNNING', latestSeq: '5' });
    const sRemote = makeSessionSummary({ sessionId: 'remote-1', turnStatus: 'TURN_STATUS_COMPLETED', latestSeq: '9' });
    const liveTurn: TimelineTurn = { turnId: 't-1', status: 'running', startedUnixMs: 1_000, items: [] };
    useSessionStore.setState({
      sessions: [sLive, sRemote],
      sessionsByNode: { local: [sLive], remote: [sRemote] },
      activeSessionId: 'live-1',
      activeSessionKey: { nodeId: 'local', sessionId: 'live-1' },
      loadingSnapshot: false,
      activeTurn: liveTurn,
      view: { ...useSessionStore.getState().view, session: sLive, turnStatus: 'TURN_STATUS_RUNNING', latestSeq: '5', activeTurn: liveTurn },
    });

    const refLocal = useSessionStore.getState().sessionsByNode.local;
    const refRemote = useSessionStore.getState().sessionsByNode.remote;
    const refByNode = useSessionStore.getState().sessionsByNode;
    for (let i = 1; i <= 30; i += 1) {
      useSessionStore.getState().applyBatchedFrames([
        { sessionId: 'live-1', seq: String(5 + i), turnId: 't-1', timestampUnixMs: String(1_000 + i), event: 'textDelta', textDelta: { text: `x${i}` } } as never,
      ]);
    }
    expect(useSessionStore.getState().sessionsByNode).toBe(refByNode);
    expect(useSessionStore.getState().sessionsByNode.local).toBe(refLocal);
    expect(useSessionStore.getState().sessionsByNode.remote).toBe(refRemote);

    const plateStyle: Record<string, string> = {};
    const fakeContainer = { clientWidth: 240, getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 600 }) } as unknown as HTMLDivElement;
    const fakePlate = { style: plateStyle, getBoundingClientRect: () => ({ left: 0, top: 26, width: 240, height: 54 }) } as unknown as HTMLDivElement;
    const lifted = { current: new Set<string>() };
    const mountedPlate = mountHookHarness(bridge, (p: { top: number | null }) => {
      const h = useSidebarActivePlate({
        containerRef: { current: fakeContainer },
        activeSessionId: 'live-1',
        activeSessionScopedKey: 'local::live-1',
        suppressPlate: false,
        layoutSignature: 'running:local::live-1',
        resetKey: 'r1',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
        isDragging: false,
        lastLiftedIdsRef: lifted,
        activeItemOffsetTop: p.top,
      });
      (h.plateRef as { current: HTMLDivElement | null }).current = fakePlate;
      return null;
    }, { top: 26 });
    mountedPlate.rerender({ top: 26 });
    expect(plateStyle.transform).toBe('translate3d(0px, 26px, 0)');
    expect(plateStyle.opacity).toBe('1');
    mountedPlate.unmount();
  });
});

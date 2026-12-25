import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const animateCalls = vi.hoisted(
  () =>
    [] as Array<{
      readonly target: unknown;
      readonly keyframes: Record<string, unknown>;
      readonly options: Record<string, unknown>;
    }>,
);

vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    animate: vi.fn((target: unknown, keyframes: Record<string, unknown>, options: Record<string, unknown> = {}) => {
      animateCalls.push({ target, keyframes, options });
      return { stop: vi.fn() };
    }),
  };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot) =>
      hookBridge.current ? getSnapshot() : actual.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
    useDeferredValue: <T,>(value: T) => (hookBridge.current ? value : actual.useDeferredValue(value)),
  };
  for (const key of ['useState', 'useMemo', 'useCallback', 'useRef', 'useEffect', 'useLayoutEffect', 'useContext'] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        if (key === 'useLayoutEffect' && hookBridge.current) {
          return hookBridge.current.useEffect(
            args[0] as React.EffectCallback,
            args[1] as React.DependencyList | undefined,
          );
        }
        const dispatcher = (hookBridge.current ?? actual) as unknown as Record<string, (...a: unknown[]) => unknown>;
        return Reflect.apply(dispatcher[key]!, dispatcher, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

import { StatusSpine, type StatusSpineProps } from '@/components/ui/status-badge';
import {
  classifySidebarCardMoves,
  resolveSpineFadeTone,
  useSidebarActivePlate,
  useSidebarCardChoreography,
  type SidebarCardLayoutSnapshot,
  type SidebarStatusSection,
} from '@/features/sidebar';
import { mountHookHarness } from './helpers/settings-test-harness';

interface FakeNode {
  readonly dataset: Record<string, string>;
  readonly style: Record<string, string>;
  readonly classList: { add: (n: string) => void; remove: (n: string) => void; contains: (n: string) => boolean };
  top: number;
  left: number;
  width: number;
  height: number;
  offsetTop: number;
  offsetLeft: number;
  offsetWidth: number;
  offsetHeight: number;
  offsetParent: unknown;
  getBoundingClientRect: () => DOMRect;
}

interface FakeSectionNode extends FakeNode {
  readonly querySelector: (sel: string) => FakeNode | null;
  readonly querySelectorAll: (sel: string) => FakeNode[];
}

function makeFakeNode(top: number, dataset: Record<string, string> = {}, parent: unknown = null): FakeNode {
  const classes = new Set<string>();
  const node: FakeNode = {
    dataset,
    style: {},
    classList: {
      add: (n) => classes.add(n),
      remove: (n) => classes.delete(n),
      contains: (n) => classes.has(n),
    },
    top,
    left: 0,
    width: 240,
    height: 54,
    offsetTop: top,
    offsetLeft: 0,
    offsetWidth: 240,
    offsetHeight: 54,
    offsetParent: parent,
    getBoundingClientRect: () => {
      const m = /translate3d\((-?\d+(?:\.\d+)?)px,\s*(-?\d+(?:\.\d+)?)px/.exec(node.style.transform || '');
      const tx = m ? Number(m[1]) : 0;
      const ty = m ? Number(m[2]) : 0;
      return {
        top: node.top + ty,
        left: node.left + tx,
        width: node.width,
        height: node.height,
        right: node.left + tx + node.width,
        bottom: node.top + ty + node.height,
        x: node.left + tx,
        y: node.top + ty,
        toJSON: () => ({}),
      } as DOMRect;
    },
  };
  return node;
}

function makeFakeContainer(
  sectionsSpec: ReadonlyArray<{
    readonly groupId: SidebarStatusSection['id'];
    readonly headerTop: number;
    readonly rows: ReadonlyArray<{ readonly sessionId: string; readonly top: number }>;
  }>,
) {
  const allRows: FakeNode[] = [];
  const sectionNodes: FakeSectionNode[] = [];
  const container = {
    getBoundingClientRect: () =>
      ({ top: 0, left: 0, width: 260, height: 600, right: 260, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    querySelectorAll: (selector: string) => {
      if (selector.includes('sidebar-status-section')) return sectionNodes;
      if (selector.includes('sidebar-session-row')) return allRows;
      return [];
    },
  };
  for (const spec of sectionsSpec) {
    const headerNode = makeFakeNode(spec.headerTop, { slot: 'sidebar-section-header' }, container);
    const secRows = spec.rows.map((r) =>
      makeFakeNode(r.top, { slot: 'sidebar-session-row', sessionId: r.sessionId }, container),
    );
    allRows.push(...secRows);
    sectionNodes.push(
      Object.assign(
        makeFakeNode(spec.headerTop, { slot: 'sidebar-status-section', statusGroup: spec.groupId }, container),
        {
          querySelector: (sel: string) => (sel.includes('sidebar-section-header') ? headerNode : null),
          querySelectorAll: (sel: string) => (sel.includes('sidebar-session-row') ? secRows : []),
        },
      ),
    );
  }
  return { container, allRows, sectionNodes };
}

function asElementProps(node: React.ReactNode): Record<string, unknown> {
  return (node as React.ReactElement<Record<string, unknown>>).props;
}

afterEach(() => {
  hookBridge.current = null;
  animateCalls.length = 0;
  vi.restoreAllMocks();
});

describe('StatusSpine · 完成态竖线平滑淡出与跨分组续淡', () => {
  it('同位由已完成绿线切换为 idle 时保留上一色阶并切换 data-spine-visible="false"，初始空态不闪色', () => {
    const SpineRender = (
      StatusSpine as unknown as { render: (p: StatusSpineProps, r: React.Ref<HTMLSpanElement>) => React.ReactElement }
    ).render;

    const initialIdleHtml = renderToStaticMarkup(<StatusSpine tone="none" />);
    expect(initialIdleHtml).toContain('bg-transparent');
    expect(initialIdleHtml).toContain('data-spine-visible="false"');

    const mounted = mountHookHarness(hookBridge, (p: StatusSpineProps) => SpineRender(p, null), {
      tone: 'done',
      pulse: false,
    });
    expect(asElementProps(mounted.getTree())['data-spine-visible']).toBe('true');
    expect(String(asElementProps(mounted.getTree()).className)).toContain('bg-[var(--verdor-done)]');

    mounted.rerender({ tone: 'none', pulse: false });
    expect(asElementProps(mounted.getTree())['data-spine-visible']).toBe('false');
    expect(String(asElementProps(mounted.getTree()).className)).toContain('bg-[var(--verdor-done)]');
    expect(String(asElementProps(mounted.getTree()).className)).not.toContain('bg-transparent');
    mounted.unmount();
  });

  it('跨分组重挂载传入 exitingTone 时首帧衔接有色竖线，经下一帧切换淡出', () => {
    const SpineRender = (
      StatusSpine as unknown as { render: (p: StatusSpineProps, r: React.Ref<HTMLSpanElement>) => React.ReactElement }
    ).render;
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('window', {
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      cancelAnimationFrame: vi.fn(),
    });

    const mounted = mountHookHarness(hookBridge, (p: StatusSpineProps) => SpineRender(p, null), {
      tone: 'none',
      exitingTone: 'done',
    });
    expect(asElementProps(mounted.getTree())['data-spine-visible']).toBe('true');
    expect(String(asElementProps(mounted.getTree()).className)).toContain('bg-[var(--verdor-done)]');

    while (rafQueue.length > 0) {
      rafQueue.shift()!(16);
    }
    mounted.rerender();
    expect(asElementProps(mounted.getTree())['data-spine-visible']).toBe('false');
    expect(String(asElementProps(mounted.getTree()).className)).toContain('bg-[var(--verdor-done)]');
    mounted.unmount();
  });

  it('resolveSpineFadeTone 准确映射有色状态转 idle 的淡出色阶并忽略非消失态', () => {
    expect(resolveSpineFadeTone('unread', 'idle')).toBe('done');
    expect(resolveSpineFadeTone('running', 'idle')).toBe('primary');
    expect(resolveSpineFadeTone('approval_needed', 'idle')).toBe('amber');
    expect(resolveSpineFadeTone('failed', 'idle')).toBe('destructive');
    expect(resolveSpineFadeTone('idle', 'idle')).toBeNull();
    expect(resolveSpineFadeTone('running', 'unread')).toBeNull();
  });
});

describe('classifySidebarCardMoves · 抽出卡片与排队让位角色精准识别', () => {
  it('跨分组迁移（已完成待查看 -> 今天）标记主角为 lifted-move，目标队列下方卡片为 queue-shift', () => {
    const prev = new Map<string, SidebarCardLayoutSnapshot>([
      ['s-unread', { sessionId: 's-unread', sectionId: 'completed_unread', index: 0, top: 24 }],
      ['s-t1', { sessionId: 's-t1', sectionId: 'today', index: 0, top: 110 }],
      ['s-t2', { sessionId: 's-t2', sectionId: 'today', index: 1, top: 166 }],
    ]);
    const crossNext: SidebarCardLayoutSnapshot[] = [
      { sessionId: 's-unread', sectionId: 'today', index: 0, top: 140 },
      { sessionId: 's-t1', sectionId: 'today', index: 1, top: 196 },
      { sessionId: 's-t2', sectionId: 'today', index: 2, top: 252 },
    ];
    expect(classifySidebarCardMoves(prev, crossNext)).toEqual([
      { sessionId: 's-unread', role: 'lifted-move', deltaY: -116 },
      { sessionId: 's-t1', role: 'queue-shift', deltaY: -86 },
      { sessionId: 's-t2', role: 'queue-shift', deltaY: -86 },
    ]);
  });

  it('同分组内第 3 名跃升至队首标记跃升卡为 lifted-move，原 1/2 名顺滑下移为 queue-shift；新增卡为 enter', () => {
    const prev = new Map<string, SidebarCardLayoutSnapshot>([
      ['s1', { sessionId: 's1', sectionId: 'today', index: 0, top: 24 }],
      ['s2', { sessionId: 's2', sectionId: 'today', index: 1, top: 80 }],
      ['s3', { sessionId: 's3', sectionId: 'today', index: 2, top: 136 }],
    ]);
    const next: SidebarCardLayoutSnapshot[] = [
      { sessionId: 's3', sectionId: 'today', index: 0, top: 24 },
      { sessionId: 's1', sectionId: 'today', index: 1, top: 80 },
      { sessionId: 's2', sectionId: 'today', index: 2, top: 136 },
      { sessionId: 's-new', sectionId: 'today', index: 3, top: 192 },
    ];
    expect(classifySidebarCardMoves(prev, next)).toEqual([
      { sessionId: 's3', role: 'lifted-move', deltaY: 112 },
      { sessionId: 's1', role: 'queue-shift', deltaY: -56 },
      { sessionId: 's2', role: 'queue-shift', deltaY: -56 },
      { sessionId: 's-new', role: 'enter', deltaY: 0 },
    ]);
  });
});

describe('useSidebarCardChoreography & useSidebarActivePlate · 丝绒弹簧驱动与降级验证', () => {
  it('选中滑板首次瞬时定位、切会话弹簧滑移；跨组迁移驱动主角抽出提浮与兄弟让位并自动清理', () => {
    vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn() });
    const fakePlate = makeFakeNode(0);
    const frame1 = makeFakeContainer([
      { groupId: 'completed_unread', headerTop: 0, rows: [{ sessionId: 's1', top: 24 }] },
      { groupId: 'today', headerTop: 90, rows: [{ sessionId: 's2', top: 114 }] },
    ]);
    const frame2 = makeFakeContainer([
      {
        groupId: 'today',
        headerTop: 96,
        rows: [
          { sessionId: 's1', top: 120 },
          { sessionId: 's2', top: 176 },
        ],
      },
    ]);

    const containerRef = { current: frame1.container as unknown as HTMLDivElement };
    const plateRef = { current: fakePlate as unknown as HTMLDivElement };
    const makeSections = (spec: typeof frame1): SidebarStatusSection[] =>
      spec.sectionNodes.map((secNode) => {
        const groupId = secNode.dataset.statusGroup as SidebarStatusSection['id'];
        return {
          id: groupId,
          label: groupId,
          items: secNode.querySelectorAll('sidebar-session-row').map((r) => ({
            session: { sessionId: r.dataset.sessionId! } as never,
            group: groupId,
            displayTitle: r.dataset.sessionId!,
            indicator: 'idle' as const,
            isPinned: false,
            mountBadge: null,
            activeSubSessionCount: 0,
            hasSubSessionWaitingApproval: false,
            modelLabel: '',
            relativeTimeLabel: '刚刚',
          })),
        };
      });

    function Harness(props: { readonly sections: SidebarStatusSection[]; readonly activeSessionId: string }) {
      const choreo = useSidebarCardChoreography({
        containerRef,
        sections: props.sections,
        collapsedGroups: {},
        resetKey: 'node-1',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
        disabled: false,
      });
      const plate = useSidebarActivePlate({
        containerRef,
        activeSessionId: props.activeSessionId,
        suppressPlate: false,
        layoutSignature: props.sections
          .map((s) => `${s.id}:${s.items.map((i) => i.session.sessionId).join(',')}`)
          .join('|'),
        resetKey: 'node-1',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
        isDragging: false,
        lastLiftedIdsRef: choreo.lastLiftedIdsRef,
      });
      (plate.plateRef as { current: HTMLDivElement | null }).current = plateRef.current;
      return React.createElement('div');
    }

    const mounted = mountHookHarness(hookBridge, Harness, {
      sections: makeSections(frame1),
      activeSessionId: 's2',
    });

    // 首次挂载：滑板瞬时定位，零飞行动画
    expect(animateCalls).toHaveLength(0);
    expect(fakePlate.style.transform).toBe('translate3d(0px, 114px, 0)');
    expect(fakePlate.style.opacity).toBe('1');

    // 跨组迁移 + 切换选中至 s1：触发主角抽出提浮、兄弟下移让位、选中滑板弹簧跟滑
    containerRef.current = frame2.container as unknown as HTMLDivElement;
    mounted.rerender({ sections: makeSections(frame2), activeSessionId: 's1' });

    expect(frame2.allRows[0]!.classList.contains('verdor-sidebar-card-lifted')).toBe(true);
    const s1Call = animateCalls.find((c) => c.target === frame2.allRows[0]);
    expect(s1Call?.keyframes).toEqual({
      y: [-96, 0],
      x: [0, 5, 0],
      scale: [1, 1.024, 1],
    });
    const s2ShiftCall = animateCalls.find((c) => c.target === frame2.allRows[1]);
    expect(s2ShiftCall?.keyframes).toEqual({ y: [-62, 0], x: 0, scale: 1 });
    // 主角卡片处于提浮迁移态时，底层选中滑板直接落位目标槽位并延后淡入，彻底消除双底板重影
    const plateCall = animateCalls.find((c) => c.target === fakePlate);
    expect(fakePlate.style.transform).toBe('translate3d(0px, 120px, 0)');
    expect(plateCall?.keyframes).toEqual({ opacity: [0, 1] });

    // 完成回调清理提浮类与内联样式
    (s1Call?.options.onComplete as (() => void) | undefined)?.();
    expect(frame2.allRows[0]!.classList.contains('verdor-sidebar-card-lifted')).toBe(false);
    expect(frame2.allRows[0]!.style.transform).toBe('');
    mounted.unmount();
  });
});

/**
 * 侧边栏分组头与跨语义域 `hr` 分隔线同步弹簧挤压位移及新出现轻柔展开动效测试。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

interface AnimateCall {
  readonly target: unknown;
  readonly keyframes: Record<string, unknown>;
  readonly options: Record<string, unknown>;
}

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const animateCalls = vi.hoisted(() => [] as AnimateCall[]);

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

vi.mock('motion/react', () => ({
  animate: (target: unknown, keyframes: Record<string, unknown>, options: Record<string, unknown> = {}) => {
    animateCalls.push({ target, keyframes, options });
    return {
      stop: vi.fn(),
      cancel: vi.fn(),
    };
  },
}));

import {
  useSidebarCardChoreography,
  type SidebarCardLayoutSnapshot,
  type SidebarHeaderLayoutSnapshot,
} from '@/features/sidebar';

interface MockEl {
  dataset: Record<string, string>;
  style: Record<string, string>;
  classList: { add: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
  parentElement: null;
  querySelector?: (sel: string) => MockEl | null;
}

function makeMockEl(dataset: Record<string, string>): MockEl {
  return {
    dataset,
    style: {},
    classList: { add: vi.fn(), remove: vi.fn() },
    parentElement: null,
  };
}

afterEach(() => {
  bridge.current = null;
  animateCalls.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Sidebar 分组头与 hr 分隔线同步挤压动效', () => {
  it('full 档：折叠/展开时分组头与下方卡片以相同 deltaY 同步弹簧推移，新出现 hr 轻柔展开且已有 hr 不重播淡入', () => {
    const rafQueue: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('window', {
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      requestAnimationFrame: (cb: () => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      cancelAnimationFrame: vi.fn(),
    });

    const todayRow = makeMockEl({
      slot: 'sidebar-session-row',
      sessionId: 't1',
      sessionKey: 'local::t1',
      rowKey: 'local::t1',
    });
    const todayMotion = makeMockEl({ slot: 'sidebar-section-motion' });
    const todayDividerLine = makeMockEl({ slot: 'sidebar-zone-divider-line' });
    const todaySection = makeMockEl({
      slot: 'sidebar-status-section',
      statusGroup: 'today',
    });
    todaySection.querySelector = (sel: string) => {
      if (sel.includes('sidebar-section-motion')) return todayMotion;
      if (sel.includes('sidebar-zone-divider-line')) return todayDividerLine;
      return null;
    };

    const fakeContainer = {
      clientWidth: 240,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 600 }),
      querySelectorAll: (sel: string) => {
        if (sel.includes('sidebar-session-row')) return [todayRow];
        if (sel.includes('sidebar-status-section')) return [todaySection];
        return [];
      },
    } as unknown as HTMLDivElement;
    const containerRef = { current: fakeContainer };

    const Probe = (props: {
      cards: readonly SidebarCardLayoutSnapshot[];
      headers: readonly SidebarHeaderLayoutSnapshot[];
      orderKey: string;
      mode?: 'full' | 'reduced' | 'off';
    }) => {
      useSidebarCardChoreography({
        containerRef,
        sections: [],
        collapsedGroups: {},
        resetKey: 'local',
        resolvedMotionMode: props.mode ?? 'full',
        isWindowVisible: true,
        disabled: false,
        virtualCards: props.cards,
        virtualHeaders: props.headers,
        layoutOrderKey: props.orderKey,
      });
      return null;
    };

    // 帧 1：初始仅 today（无 hr），headerTop = 0，卡片 t1 top = 26
    const mounted = mountHookHarness(bridge, Probe, {
      cards: [{ sessionId: 'local::t1', sectionId: 'today', index: 0, top: 26 }],
      headers: [{ sectionId: 'today', headerTop: 0, height: 26, hasLeadingDivider: false }],
      orderKey: 'today:local::t1',
    });
    expect(animateCalls).toHaveLength(0);

    // 帧 2：上方新出现「进行中」卡片，today 被向下挤压 98px 且首次出现跨语义域 hr
    mounted.rerender({
      cards: [
        { sessionId: 'local::r1', sectionId: 'running', index: 0, top: 26 },
        { sessionId: 'local::t1', sectionId: 'today', index: 0, top: 124 },
      ],
      headers: [
        { sectionId: 'running', headerTop: 0, height: 26, hasLeadingDivider: false },
        { sectionId: 'today', headerTop: 98, height: 44, hasLeadingDivider: true },
      ],
      orderKey: 'running:local::r1|today:local::t1',
    });

    const cardAnim = animateCalls.find((c) => c.target === todayRow);
    const headerAnim = animateCalls.find((c) => c.target === todayMotion);
    const lineRevealAnim = animateCalls.find((c) => c.target === todayDividerLine);
    expect(cardAnim?.keyframes.y).toEqual([-98, 0]);
    expect(headerAnim?.keyframes.y).toEqual([-98, 0]);
    expect(headerAnim?.options.stiffness).toBe(cardAnim?.options.stiffness);
    expect(headerAnim?.options.damping).toBe(cardAnim?.options.damping);
    expect(lineRevealAnim?.keyframes).toEqual({ opacity: [0, 1], scaleX: [0.35, 1] });

    // 帧 3：折叠「进行中」，today 与 t1 同步向上回弹 58px，但 hr 已存在故不再重播淡入展开
    animateCalls.length = 0;
    mounted.rerender({
      cards: [{ sessionId: 'local::t1', sectionId: 'today', index: 0, top: 66 }],
      headers: [
        { sectionId: 'running', headerTop: 0, height: 22, hasLeadingDivider: false },
        { sectionId: 'today', headerTop: 40, height: 44, hasLeadingDivider: true },
      ],
      orderKey: 'running:c|today:local::t1',
    });
    expect(animateCalls.find((c) => c.target === todayRow)?.keyframes.y).toEqual([58, 0]);
    expect(animateCalls.find((c) => c.target === todayMotion)?.keyframes.y).toEqual([58, 0]);
    expect(animateCalls.some((c) => c.target === todayDividerLine)).toBe(false);

    // 卸载清理后内联样式归零
    mounted.unmount();
    while (rafQueue.length > 0) rafQueue.shift()!();
    expect(todayMotion.style.transform).toBe('');
    expect(todayDividerLine.style.opacity).toBe('');
  });

  it('reduced 档：禁止分组头大幅位移，仅对新出现 hr 播放短时纯淡入', () => {
    vi.stubGlobal('window', {
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });

    const todayMotion = makeMockEl({ slot: 'sidebar-section-motion' });
    const todayDividerLine = makeMockEl({ slot: 'sidebar-zone-divider-line' });
    const todaySection = makeMockEl({
      slot: 'sidebar-status-section',
      statusGroup: 'today',
    });
    todaySection.querySelector = (sel: string) => {
      if (sel.includes('sidebar-section-motion')) return todayMotion;
      if (sel.includes('sidebar-zone-divider-line')) return todayDividerLine;
      return null;
    };

    const containerRef = {
      current: {
        clientWidth: 240,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 600 }),
        querySelectorAll: (sel: string) =>
          sel.includes('sidebar-status-section') ? [todaySection] : [],
      } as unknown as HTMLDivElement,
    };

    const Probe = (props: {
      headers: readonly SidebarHeaderLayoutSnapshot[];
      orderKey: string;
    }) => {
      useSidebarCardChoreography({
        containerRef,
        sections: [],
        collapsedGroups: {},
        resetKey: 'local',
        resolvedMotionMode: 'reduced',
        isWindowVisible: true,
        disabled: false,
        virtualCards: [],
        virtualHeaders: props.headers,
        layoutOrderKey: props.orderKey,
      });
      return null;
    };

    const mounted = mountHookHarness(bridge, Probe, {
      headers: [{ sectionId: 'today', headerTop: 0, height: 26, hasLeadingDivider: false }],
      orderKey: 'today:a',
    });
    mounted.rerender({
      headers: [
        { sectionId: 'pinned', headerTop: 0, height: 26, hasLeadingDivider: false },
        { sectionId: 'today', headerTop: 98, height: 44, hasLeadingDivider: true },
      ],
      orderKey: 'pinned:p|today:a',
    });

    expect(animateCalls.some((c) => c.target === todayMotion)).toBe(false);
    const lineAnim = animateCalls.find((c) => c.target === todayDividerLine);
    expect(lineAnim?.keyframes).toEqual({ opacity: [0, 1] });
    mounted.unmount();
  });
});

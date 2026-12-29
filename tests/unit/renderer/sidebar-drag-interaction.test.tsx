import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary__Output } from '@shared/types/index';
import {
  flattenSidebarSectionsToVirtualRows,
  sanitizeSidebarDragClone,
  type FlattenedSidebarVirtualLayout,
  type SidebarStatusSection,
} from '@/features/sidebar';
import {
  useSidebarDragReorder,
  type SidebarCrossZonePinCommit,
  type SidebarDragReorderHandle,
} from '@/features/sidebar/useSidebarDragReorder';
import { useUiStore } from '@/stores/ui.store';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted<{ current: HookDispatcher | null }>(() => ({ current: null }));

vi.mock('react', async (orig) => {
  const actual = await orig<typeof import('react')>();
  const wrap = <K extends keyof HookDispatcher>(key: K) =>
    ((...args: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current[key] as (...a: unknown[]) => unknown)(...args)
        : (actual[key] as (...a: unknown[]) => unknown)(...args)) as (typeof actual)[K];
  return {
    ...actual,
    useState: wrap('useState'),
    useMemo: wrap('useMemo'),
    useCallback: wrap('useCallback'),
    useRef: wrap('useRef'),
    useEffect: wrap('useEffect'),
  };
});

interface FakeEl {
  tagName: string;
  dataset: Record<string, string | undefined>;
  attrs: Map<string, string>;
  children: FakeEl[];
  parentElement: FakeEl | null;
  previousElementSibling: FakeEl | null;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  focused: boolean;
  scrolledIntoView: boolean;
  capturedPointerIds: Set<number>;
  closest: (selector: string) => FakeEl | null;
  querySelector: (selector: string) => FakeEl | null;
  querySelectorAll: (selector: string) => FakeEl[];
  cloneNode: (deep?: boolean) => FakeEl;
  removeAttribute: (name: string) => void;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  remove: () => void;
  getBoundingClientRect: () => FakeEl['rect'];
  setPointerCapture: (id: number) => void;
  hasPointerCapture: (id: number) => boolean;
  releasePointerCapture: (id: number) => void;
  focus: () => void;
  scrollIntoView: () => void;
}

function matchesSimple(el: FakeEl, sel: string): boolean {
  const s = sel.trim();
  if (!s) return false;
  if (s === 'button' || s === 'input' || s === 'textarea') return el.tagName.toLowerCase() === s;
  const attrMatches = [...s.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
  if (attrMatches.length === 0) return false;
  return attrMatches.every(([, name, val]) => {
    const actual = el.getAttribute(name!);
    return actual !== null && (val === undefined || actual === val);
  });
}

function makeEl(
  tagName: string,
  attrs: Record<string, string> = {},
  rect = { left: 0, top: 0, width: 220, height: 54 },
): FakeEl {
  const attrMap = new Map<string, string>(Object.entries(attrs));
  const toAttr = (p: string) => `data-${p.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
  const dataset = new Proxy<Record<string, string | undefined>>(
    {},
    {
      get: (_t, p: string) => attrMap.get(toAttr(p)),
      set: (_t, p: string, v: string | undefined) => { if (v === undefined) attrMap.delete(toAttr(p)); else attrMap.set(toAttr(p), v); return true; },
      deleteProperty: (_t, p: string) => { attrMap.delete(toAttr(p)); return true; },
    },
  );
  const el: FakeEl = {
    tagName, dataset, attrs: attrMap, children: [], parentElement: null,
    get previousElementSibling() {
      if (!el.parentElement) return null;
      const idx = el.parentElement.children.indexOf(el);
      return idx > 0 ? el.parentElement.children[idx - 1]! : null;
    },
    scrollTop: 0, scrollHeight: 600, clientHeight: 500,
    rect: { ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height },
    focused: false, scrolledIntoView: false, capturedPointerIds: new Set<number>(),
    getAttribute: (n) => attrMap.get(n) ?? null,
    setAttribute: (n, v) => void attrMap.set(n, v),
    removeAttribute: (n) => void attrMap.delete(n),
    remove: () => { if (!el.parentElement) return; el.parentElement.children = el.parentElement.children.filter((c) => c !== el); el.parentElement = null; },
    getBoundingClientRect: () => el.rect,
    setPointerCapture: (id) => void el.capturedPointerIds.add(id),
    hasPointerCapture: (id) => el.capturedPointerIds.has(id),
    releasePointerCapture: (id) => void el.capturedPointerIds.delete(id),
    focus: () => { el.focused = true; },
    scrollIntoView: () => { el.scrolledIntoView = true; },
    closest: (selector) => {
      const parts = selector.split(',');
      for (let cur: FakeEl | null = el; cur; cur = cur.parentElement) if (parts.some((p) => matchesSimple(cur, p))) return cur;
      return null;
    },
    querySelectorAll: (selector) => {
      const branches = selector.split(',');
      const hits: FakeEl[] = [];
      const matchesChain = (node: FakeEl, rawChain: string): boolean => {
        const tokens = rawChain.trim().split(/\s*>\s*|\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(node, tokens[tokens.length - 1]!)) return false;
        let cur = node.parentElement;
        for (let i = tokens.length - 2; i >= 0; i -= 1) {
          let found = false;
          while (cur) {
            if (matchesSimple(cur, tokens[i]!)) {
              found = true;
              cur = cur.parentElement;
              break;
            }
            cur = cur.parentElement;
          }
          if (!found) return false;
        }
        return true;
      };
      const walk = (node: FakeEl) => {
        for (const child of node.children) {
          if (branches.some((b) => matchesChain(child, b))) hits.push(child);
          walk(child);
        }
      };
      walk(el);
      return hits;
    },
    querySelector: (selector) => el.querySelectorAll(selector)[0] ?? null,
    cloneNode: (deep = true) => {
      const copy = makeEl(el.tagName, Object.fromEntries(el.attrs.entries()), el.rect);
      if (deep) {
        for (const child of el.children) {
          const c = child.cloneNode(true);
          c.parentElement = copy;
          copy.children.push(c);
        }
      }
      return copy;
    },
  };
  return el;
}

function append(parent: FakeEl, child: FakeEl): FakeEl {
  child.parentElement = parent;
  parent.children.push(child);
  return child;
}

function makeItem(id: string, group: 'pinned' | 'today' | 'ws:n1::alpha', pinned = true) {
  const session = {
    sessionId: id, title: id, workspaceRoot: '/w', projectId: '', mountedRepos: [],
    harnessKind: 'HARNESS_KIND_BAMBOO', providerId: 'bamboo', modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4-6', turnStatus: 'TURN_STATUS_IDLE', createdUnixMs: '1000',
    updatedUnixMs: '1000', latestSeq: '1', lastReadSeq: '1', pinned, parentSessionId: '',
    subsessionDepth: 0, subsessionState: '', subsessionKind: '', tags: [],
  } as unknown as SessionSummary__Output;
  return {
    session, nodeId: 'n1', scopedKey: `n1::${id}`, displayTitle: id, indicator: 'idle' as const,
    group, isPinned: pinned, mountBadge: null, activeSubSessionCount: 0,
    hasSubSessionWaitingApproval: false, modelLabel: '', relativeTimeLabel: '刚刚',
  };
}

describe('Sidebar 实体淡化拖拽 DOM 指针与键盘交互测试', () => {
  const listeners = new Map<string, Set<(e: Record<string, unknown>) => void>>();
  const rafQueue = new Map<number, () => void>();
  let rafSeq = 0;
  const saved: Record<string, unknown> = {};
  const dispatchWin = (type: string, event: Record<string, unknown>) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
  };
  const flushOneRafWave = () => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb();
  };

  beforeEach(() => {
    listeners.clear();
    rafQueue.clear();
    rafSeq = 0;
    const g = globalThis as Record<string, unknown>;
    for (const k of ['window', 'document', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
      saved[k] = g[k];
    }
    g.window = {
      addEventListener: (type: string, fn: (e: Record<string, unknown>) => void, opts?: { signal?: AbortSignal }) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
        opts?.signal?.addEventListener('abort', () => listeners.get(type)?.delete(fn));
      },
      removeEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => void listeners.get(type)?.delete(fn),
    };
    g.document = { body: makeEl('body') };
    g.getComputedStyle = () => ({ paddingTop: '0px' });
    g.requestAnimationFrame = (cb: () => void) => {
      const id = ++rafSeq;
      rafQueue.set(id, cb);
      return id;
    };
    g.cancelAnimationFrame = (id: number) => void rafQueue.delete(id);
    useUiStore.setState({ resolvedMotionMode: 'off', isWindowVisible: true });
  });

  afterEach(() => {
    const g = globalThis as Record<string, unknown>;
    for (const [k, v] of Object.entries(saved)) g[k] = v;
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('sanitizeSidebarDragClone 剥离 id、聚焦态、悬停属性与快捷操作区且保留实体按钮结构', () => {
    const row = makeEl('div', {
      id: 'row-1', 'data-slot': 'sidebar-session-row', 'data-kb-focus': 'true',
      'data-actions-active': 'true', 'data-hover-row-key': 'n1::s1',
      'data-sidebar-drag-source': 'true', 'data-sidebar-drag-unpinning': 'true',
    });
    const btn = append(row, makeEl('button', { id: 'btn-1', 'data-sid': 's1' }));
    append(row, makeEl('div', { 'data-slot': 'session-hover-actions' }));
    const clone = sanitizeSidebarDragClone(row as unknown as HTMLElement) as unknown as FakeEl;

    for (const attr of ['id', 'data-kb-focus', 'data-actions-active', 'data-hover-row-key', 'data-sidebar-drag-source', 'data-sidebar-drag-unpinning']) {
      expect(clone.getAttribute(attr)).toBeNull();
    }
    expect(clone.getAttribute('aria-hidden')).toBe('true');
    expect(clone.querySelector('[data-slot="session-hover-actions"]')).toBeNull();
    expect(clone.querySelector('button')?.getAttribute('tabindex')).toBe('-1');
    expect(btn.getAttribute('id')).toBe('btn-1');
  });

  it('真实指针拖拽：小于 5px 放行点击；越过 5px 重排/跨区取消置顶/吞点击；离线行拒拖、视图切换与 buttons=0 自愈中止', () => {
    const sections: SidebarStatusSection[] = [
      { id: 'pinned', kind: 'status', label: '已置顶', items: [makeItem('p1', 'pinned'), makeItem('p2', 'pinned')] },
    ];
    const flatLayout = flattenSidebarSectionsToVirtualRows(sections, {});
    const listEl = makeEl('div', {}, { left: 0, top: 0, width: 240, height: 500 });
    const rowP1 = append(listEl, makeEl('div', { 'data-slot': 'sidebar-session-row', 'data-session-id': 'p1', 'data-node-id': 'n1', 'data-session-key': 'n1::p1', 'data-row-key': 'n1::p1', 'data-status-group': 'pinned' }, { left: 10, top: 26, width: 220, height: 54 }));
    const btnP1 = append(rowP1, makeEl('button', { 'data-sid': 'p1', 'data-pinned': 'true' }));
    const rowOff = append(listEl, makeEl('div', { 'data-slot': 'sidebar-session-row', 'data-session-id': 'off', 'data-node-id': 'n2', 'data-session-key': 'n2::off', 'data-row-key': 'n2::off', 'data-status-group': 'pinned' }));
    const btnOff = append(rowOff, makeEl('button', { 'data-sid': 'off', 'data-pinned': 'true', 'data-device-offline': 'true' }));

    const onCommitPinnedReorder = vi.fn();
    const onCommitCrossZonePin = vi.fn<(p: SidebarCrossZonePinCommit) => void>();
    let handle!: SidebarDragReorderHandle;
    const Harness: React.FC<{ viewMode?: 'status' | 'workspace'; resetKey?: string }> = ({ viewMode = 'status', resetKey = 'k1' }) => {
      handle = useSidebarDragReorder({
        listRef: { current: listEl as unknown as HTMLDivElement },
        sectionsRef: { current: sections },
        flatLayoutRef: { current: flatLayout },
        sidebarViewMode: viewMode,
        contextResetKey: resetKey,
        pinnedSessionIds: ['n1::p1', 'n1::p2'],
        sidebarWorkspaceOrder: [],
        disabled: false,
        onCommitPinnedReorder,
        onCommitCrossZonePin,
        onCommitWorkspaceReorder: vi.fn(),
      });
      return null;
    };
    const mounted = mountHookHarness(hookBridge, Harness, {});

    // 1. 离线设备行禁止起拖
    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 1, clientX: 40, clientY: 40, target: btnOff } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: 40, clientY: 120 });
    dispatchWin('pointerup', { pointerId: 1 });
    expect(onCommitPinnedReorder).not.toHaveBeenCalled();

    // 2. 移动 < 5px 放行点击
    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 2, clientX: 40, clientY: 40, target: btnP1 } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 2, pointerType: 'mouse', buttons: 1, clientX: 42, clientY: 42 });
    dispatchWin('pointerup', { pointerId: 2 });
    const preventClick = vi.fn();
    handle.handleClickCapture({ preventDefault: preventClick, stopPropagation: vi.fn() } as unknown as React.MouseEvent<HTMLDivElement>);
    expect(preventClick).not.toHaveBeenCalled();

    // 3. 越过 5px 拖过 p2 中点：捕获指针、持久化重排并吞掉合成 click
    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 3, clientX: 40, clientY: 40, target: btnP1 } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 3, pointerType: 'mouse', buttons: 1, clientX: 40, clientY: 120 });
    expect(listEl.capturedPointerIds.has(3)).toBe(true);
    dispatchWin('pointerup', { pointerId: 3 });
    expect(listEl.capturedPointerIds.has(3)).toBe(false);
    expect(onCommitPinnedReorder).toHaveBeenCalledWith(['n1::p2', 'n1::p1']);
    handle.handleClickCapture({ preventDefault: preventClick, stopPropagation: vi.fn() } as unknown as React.MouseEvent<HTMLDivElement>);
    expect(preventClick).toHaveBeenCalledTimes(1);

    // 4. 拖出置顶区底沿 > 16px：触发跨区取消置顶
    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 4, clientX: 40, clientY: 40, target: btnP1 } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 4, pointerType: 'mouse', buttons: 1, clientX: 40, clientY: 170 });
    dispatchWin('pointerup', { pointerId: 4 });
    expect(onCommitCrossZonePin).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'p1', nodeId: 'n1', nextPinned: false, nextPinnedIds: ['n1::p2'] }),
    );

    // 5. buttons === 0 越窗自愈中止 + 视图切换中止
    onCommitPinnedReorder.mockClear();
    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 5, clientX: 40, clientY: 40, target: btnP1 } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 5, pointerType: 'mouse', buttons: 1, clientX: 40, clientY: 120 });
    dispatchWin('pointermove', { pointerId: 5, pointerType: 'mouse', buttons: 0, clientX: 300, clientY: 120 });
    expect(onCommitPinnedReorder).not.toHaveBeenCalled();

    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 6, clientX: 40, clientY: 40, target: btnP1 } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 6, pointerType: 'mouse', buttons: 1, clientX: 40, clientY: 120 });
    mounted.rerender({ viewMode: 'workspace', resetKey: 'k2' });
    dispatchWin('pointerup', { pointerId: 6 });
    expect(onCommitPinnedReorder).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('P0-1 防数据丢失与键盘重排：分组限条截断时重排可见置顶项保留「载入更多」后隐藏置顶并滚入视口', () => {
    const sections: SidebarStatusSection[] = [
      { id: 'ws:n1::alpha', kind: 'workspace', label: 'Alpha', items: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id) => makeItem(id, 'ws:n1::alpha')) },
    ];
    const flatLayout: FlattenedSidebarVirtualLayout = flattenSidebarSectionsToVirtualRows(
      sections, {}, undefined, { groupDisplayLimit: 3 },
    );
    const listEl = makeEl('div');
    const rowP1 = append(listEl, makeEl('div', { 'data-slot': 'sidebar-session-row', 'data-session-id': 'p1', 'data-node-id': 'n1', 'data-session-key': 'n1::p1', 'data-row-key': 'ws:n1::alpha::n1::p1', 'data-status-group': 'ws:n1::alpha' }));
    const btnP1 = append(rowP1, makeEl('button', { 'data-sid': 'p1', 'data-pinned': 'true' }));

    const onCommitPinnedReorder = vi.fn();
    let handle!: SidebarDragReorderHandle;
    const Harness: React.FC = () => {
      handle = useSidebarDragReorder({
        listRef: { current: listEl as unknown as HTMLDivElement },
        sectionsRef: { current: sections },
        flatLayoutRef: { current: flatLayout },
        sidebarViewMode: 'workspace',
        pinnedSessionIds: ['n1::p1', 'n1::p2', 'n1::p3', 'n1::p4', 'n1::p5', 'n1::p6'],
        sidebarWorkspaceOrder: [],
        disabled: false,
        onCommitPinnedReorder,
        onCommitCrossZonePin: vi.fn(),
        onCommitWorkspaceReorder: vi.fn(),
      });
      return null;
    };
    const mounted = mountHookHarness(hookBridge, Harness, {});

    handle.handleKeyDown({ altKey: true, key: 'ArrowDown', target: btnP1, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as React.KeyboardEvent<HTMLDivElement>);
    flushOneRafWave();
    expect(onCommitPinnedReorder).toHaveBeenCalledWith(['n1::p2', 'n1::p1', 'n1::p3', 'n1::p4', 'n1::p5', 'n1::p6']);
    expect(btnP1.scrolledIntoView).toBe(true);
    mounted.unmount();

    // 空置顶列表拖拽时展开顶部 VelvetCollapse 落槽，并在结算帧精准扣除其未收拢高度
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    const shell = makeEl('div', { 'data-slot': 'project-tree-shell' });
    const collapse = append(shell, makeEl('div', { 'data-slot': 'sidebar-pin-drop-collapse' }, { left: 0, top: 0, width: 240, height: 0 }));
    const unpinList = append(shell, makeEl('div', { 'data-slot': 'project-tree' }, { left: 0, top: 0, width: 240, height: 500 }));
    const rowU1 = append(unpinList, makeEl('div', { 'data-slot': 'sidebar-session-row', 'data-session-id': 'u1', 'data-node-id': 'n1', 'data-session-key': 'n1::u1', 'data-row-key': 'n1::u1', 'data-status-group': 'today' }, { left: 10, top: 80, width: 220, height: 54 }));
    const btnU1 = append(rowU1, makeEl('button', { 'data-sid': 'u1', 'data-pinned': 'false' }));
    const unpinSections: SidebarStatusSection[] = [{ id: 'today', kind: 'status', label: '今日', items: [makeItem('u1', 'today', false)] }];
    const unpinLayout = flattenSidebarSectionsToVirtualRows(unpinSections, {});
    const HarnessUnpin: React.FC = () => {
      handle = useSidebarDragReorder({ listRef: { current: unpinList as unknown as HTMLDivElement }, sectionsRef: { current: unpinSections }, flatLayoutRef: { current: unpinLayout }, sidebarViewMode: 'status', pinnedSessionIds: [], sidebarWorkspaceOrder: [], disabled: false, onCommitPinnedReorder: vi.fn(), onCommitCrossZonePin: vi.fn(), onCommitWorkspaceReorder: vi.fn() });
      return null;
    };
    const m2 = mountHookHarness(hookBridge, HarnessUnpin, {});
    handle.handlePointerDown({ isPrimary: true, button: 0, pointerId: 9, clientX: 40, clientY: 96, target: btnU1 } as unknown as React.PointerEvent<HTMLDivElement>);
    dispatchWin('pointermove', { pointerId: 9, pointerType: 'mouse', buttons: 1, clientX: 40, clientY: 112 });
    m2.rerender({});
    expect(handle.showEmptyPinDropZone).toBe(true);
    collapse.rect = { left: 0, top: 0, right: 240, bottom: 54, width: 240, height: 54 };
    rowU1.rect = { left: 10, top: 134, right: 230, bottom: 188, width: 220, height: 54 };
    dispatchWin('pointerup', { pointerId: 9 });
    flushOneRafWave();
    m2.rerender({});
    expect(handle.showEmptyPinDropZone).toBe(false);
    expect(handle.activeDrag?.settleTargetRect?.top).toBe(80);
    m2.unmount();
  });
});

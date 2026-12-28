/**
 * `BUG 0191` 回归测试：Sidebar 会话列表滚动热路径性能优化及 Carbon 复核收口（P0-1/2、P1-1/2/3/4）。
 */

import fs from 'node:fs';
import path from 'node:path';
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
import { ProjectTree, flattenSidebarSectionsToVirtualRows, buildSidebarStatusSections } from '@/features/sidebar';
import {
  SessionRowHoverActions,
  SidebarSessionRow,
  type SidebarSessionRowProps,
} from '@/features/sidebar/SidebarSessionRow';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const noopRowProps: Omit<SidebarSessionRowProps, 'session' | 'displayTitle' | 'indicator'> = {
  sectionId: 'today', isPinned: false, mountBadgeLabel: null, activeSubSessionCount: 0,
  relativeTimeLabel: '刚刚', isActive: false, isArchiving: false, isEditing: false,
  editingInitialTitle: '', isSavingRename: false, bgBrowserControlState: null, hoverCardDisabled: false,
  onHoverTarget: () => {}, onSelectSession: () => {}, onStartInlineRename: () => {},
  onCommitInlineRename: async () => {}, onCancelInlineRename: () => {}, onRowContextMenu: () => {},
  onQuickMarkRead: () => {}, onQuickPinToggle: () => {}, onOpenContextMenuFromButton: () => {},
};

function findViewportProps(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findViewportProps(item);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (el.props && 'exitingSpineToneByKey' in el.props && 'titleSwapFromByKey' in el.props) {
    return el.props;
  }
  return findViewportProps(el.props?.children);
}

afterEach(() => {
  bridge.current = null;
  vi.useRealTimers();
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useUiStore.setState({
    sessionReadSeq: {}, pinnedSessionIds: [], localSessionAliases: {},
    resolvedMotionMode: 'full', isWindowVisible: true,
  });
  vi.restoreAllMocks();
});

describe('BUG 0191 · Sidebar 会话列表滚动热路径性能优化守护', () => {
  it('P0-1 / P0-3 / P1-1：150 条会话静态渲染零空态 StatusSpine、零预挂操作按钮、零双层 BlurSwapText 且槽位用 translate3d', () => {
    const nowMs = Date.now();
    const sessions = Array.from({ length: 150 }, (_, i) =>
      makeSessionSummary({
        sessionId: `s-${i}`, title: `历史会话 ${i}`,
        turnStatus: i === 0 ? 'TURN_STATUS_RUNNING' : 'TURN_STATUS_COMPLETED',
        latestSeq: '5', lastReadSeq: i === 1 ? '1' : '5', updatedUnixMs: String(nowMs - i * 1_000),
      }),
    );

    const sections = buildSidebarStatusSections({ sessions, activeSessionId: null, nowUnixMs: nowMs });
    const layout = flattenSidebarSectionsToVirtualRows(sections, {});
    expect(layout.rows[0]?.slotStyle.transform).toBe('translate3d(0, 0px, 0)');
    expect(layout.rows[1]?.slotStyle.transform).toBe('translate3d(0, 26px, 0)');

    useSessionStore.setState({ sessions, activeSessionId: null });
    const html = renderToStaticMarkup(<ProjectTree />);

    const rowCount = (html.match(/data-slot="sidebar-session-row"/g) ?? []).length;
    expect(rowCount).toBeGreaterThanOrEqual(12);
    expect(rowCount).toBeLessThan(45);
    expect((html.match(/data-slot="session-status-spine"/g) ?? []).length).toBe(2);
    expect((html.match(/data-slot="session-hover-actions"/g) ?? []).length).toBe(0);
    expect(html).not.toContain('data-slot="session-quick-read"');
    expect(html).not.toContain('data-slot="blur-swap-outgoing"');
    expect(html).toContain('translate3d(0,');

    const actionsHtml = renderToStaticMarkup(
      <SessionRowHoverActions
        session={sessions[1]!} indicator="unread" isPinned={false} nodeId="local"
        markReadLabel="标记已读" pinLabel="置顶" unpinLabel="取消置顶" moreActionsLabel="更多"
        onQuickMarkRead={() => {}} onQuickPinToggle={() => {}} onOpenContextMenuFromButton={() => {}}
      />,
    );
    expect(actionsHtml).toContain('data-slot="session-quick-read"');
    expect(actionsHtml).toContain('data-node-id="local"');

    const rootDir = path.resolve(import.meta.dirname, '../../..');
    const projectTreeSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/features/sidebar/ProjectTree.tsx'), 'utf8');
    const rowSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/features/sidebar/SidebarSessionRow.tsx'), 'utf8');
    const globalsCss = fs.readFileSync(path.join(rootDir, 'src/renderer/styles/globals.css'), 'utf8');
    expect(projectTreeSrc).toContain('useFlushSync: false');
    expect(projectTreeSrc).toContain('overscan: 10');
    expect(projectTreeSrc).not.toContain('directDomUpdates: true');
    expect(rowSrc).not.toMatch(/import\s+\{\s*cn\s*\}\s+from\s+'@\/lib\/utils'/);
    expect(globalsCss).toContain('@starting-style');
  });

  it('P0-1 / P0-2 / P1-1：BlurSwapText StrictMode 双调用不吞动画、行内改名批处理退出不闪旧名、常态空 Map 引用恒定', async () => {
    // 1) StrictMode 模拟：首次 useLayoutEffect 启动未完结动画 -> cleanup 取消回滚 prevTextRef -> 二次重放仍启动动画
    const cancel = vi.fn();
    let resolvePending!: () => void;
    const pendingFinished = new Promise<void>((r) => { resolvePending = r; });
    const fakeEl = { animate: vi.fn(() => ({ cancel, finished: pendingFinished })) } as unknown as HTMLSpanElement;

    const SwapProbe = (props: { text: string; initialPreviousText?: string }) => {
      const node = (
        BlurSwapText as unknown as {
          type: React.FC<{ text: string; initialPreviousText?: string; crossfade?: boolean }>;
        }
      ).type({ text: props.text, initialPreviousText: props.initialPreviousText, crossfade: false }) as React.ReactElement<{
        ref?: React.RefObject<HTMLSpanElement | null>;
      }>;
      if (node.props.ref) (node.props.ref as { current: HTMLSpanElement | null }).current = fakeEl;
      return node;
    };

    // 捕获原始 effect 清理回调，精准模拟 React.StrictMode 的 mount -> cleanup -> remount 周期
    const capturedEffects: Array<{ fn: () => void | (() => void); cleanup?: () => void }> = [];
    const strictMounted = mountHookHarness(bridge, (p: { text: string; initialPreviousText?: string }) => {
      const origBridge = bridge.current!;
      const origUseEffect = origBridge.useEffect;
      origBridge.useEffect = (effect, deps) => {
        origUseEffect(() => {
          const cleanup = effect();
          capturedEffects.push({ fn: effect, cleanup: typeof cleanup === 'function' ? cleanup : undefined });
          return cleanup;
        }, deps);
      };
      return SwapProbe(p);
    }, { text: 'AI 自动生成的新标题', initialPreviousText: '新对话' });

    expect(fakeEl.animate).toHaveBeenCalledTimes(1);
    // StrictMode 模拟卸载并立即重放 mount effect：prevTextRef 回滚后第 2 次挂载仍正常启动动画
    capturedEffects[0]?.cleanup?.();
    expect(cancel).toHaveBeenCalledTimes(1);
    const secondCleanup = capturedEffects[0]?.fn();
    expect(fakeEl.animate).toHaveBeenCalledTimes(2);
    if (typeof secondCleanup === 'function') secondCleanup();
    resolvePending();
    strictMounted.unmount();

    // 2) SidebarSessionRow 0 Hook 纯组件与 ProjectTree 行内双击提交退出零回闪 + 空 Map 引用恒定
    const sess = makeSessionSummary({ sessionId: 's-auto', title: '旧标题', updatedUnixMs: String(Date.now()) });
    const renderRowInner = (SidebarSessionRow as unknown as { type: React.FC<SidebarSessionRowProps> }).type;
    const containsBlurSwap = (node: unknown): { found: boolean; initialPreviousText?: string } => {
      if (!node || typeof node !== 'object') return { found: false };
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = containsBlurSwap(item);
          if (hit.found) return hit;
        }
        return { found: false };
      }
      const el = node as React.ReactElement<{ children?: unknown; initialPreviousText?: string }>;
      return el.type === BlurSwapText
        ? { found: true, initialPreviousText: el.props.initialPreviousText }
        : containsBlurSwap(el.props?.children);
    };
    expect(containsBlurSwap(renderRowInner({ ...noopRowProps, session: sess, displayTitle: '旧标题', indicator: 'idle', hoverActionsMounted: false })).found).toBe(false);
    expect(containsBlurSwap(renderRowInner({ ...noopRowProps, session: sess, displayTitle: '新标题', titleSwapFrom: '旧标题', indicator: 'idle', hoverActionsMounted: false }))).toEqual({
      found: true, initialPreviousText: '旧标题',
    });

    vi.useFakeTimers();
    const renamedSess = makeSessionSummary({ sessionId: 's-auto', title: '手改新标题', updatedUnixMs: String(Date.now()) });
    setVerdorClientForTests({
      updateSessionMetadata: vi.fn().mockResolvedValue(renamedSess),
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as unknown as VerdorClient);
    useSessionStore.setState({ sessions: [sess], activeSessionId: null });
    let treeSnapshot: React.ReactElement | null = null;
    const mountedTree = mountHookHarness(bridge, (p: { tick: number }) => {
      void p.tick;
      treeSnapshot = (ProjectTree as React.FC)({}) as React.ReactElement;
      return treeSnapshot;
    }, { tick: 0 });

    // 验证常态空闲重渲染下空 Map 引用严格恒定（绝不击穿 SidebarVirtualViewport.React.memo）
    const vp0 = findViewportProps(treeSnapshot)!;
    mountedTree.rerender({ tick: 1 });
    const vp1 = findViewportProps(treeSnapshot)!;
    expect(vp1.exitingSpineToneByKey).toBe(vp0.exitingSpineToneByKey);
    expect(vp1.titleSwapFromByKey).toBe(vp0.titleSwapFromByKey);

    // 模拟双击开始行内编辑 -> 提交重命名（store 标题更新 + editingSession/savingRenameSessionId 同帧归 null）
    (vp1.onStartInlineRename as (e: { preventDefault: () => void; stopPropagation: () => void; currentTarget: null }, s: typeof sess) => void)(
      { preventDefault: () => {}, stopPropagation: () => {}, currentTarget: null },
      sess,
    );
    mountedTree.rerender({ tick: 2 });
    await (findViewportProps(treeSnapshot)!.onCommitInlineRename as (id: string, prev: string, next: string) => Promise<void>)(
      's-auto', '旧标题', '手改新标题',
    );
    mountedTree.rerender({ tick: 3 });
    // 行内编辑提交退出当帧绝不闪回旧标题
    expect((findViewportProps(treeSnapshot)!.titleSwapFromByKey as ReadonlyMap<string, string>).get('s-auto')).toBeUndefined();

    // 随后后台 AI 自动改名（非行内编辑）正常触发 340ms BlurSwapText 切换并按时回收
    useSessionStore.setState({
      sessions: [makeSessionSummary({ sessionId: 's-auto', title: 'AI 自动摘要标题', updatedUnixMs: String(Date.now()) })],
    });
    mountedTree.rerender({ tick: 4 });
    expect((findViewportProps(treeSnapshot)!.titleSwapFromByKey as ReadonlyMap<string, string>).get('s-auto')).toBe('手改新标题');
    vi.advanceTimersByTime(360);
    mountedTree.rerender({ tick: 5 });
    expect((findViewportProps(treeSnapshot)!.titleSwapFromByKey as ReadonlyMap<string, string>).get('s-auto')).toBeUndefined();
    mountedTree.unmount();
  });

  it('P0-2 / P1-2：useHoverPlate 句柄稳定、冷启动空容器后 ensureBound 即刻接管滚动静默、首点微抖不误唤醒且恢复零测量', () => {
    vi.useFakeTimers();
    const seenHandles: HoverPlateHandle[] = [];
    const mounted = mountHookHarness(bridge, (props: { tick: number }) => {
      void props.tick;
      const h = useHoverPlate();
      seenHandles.push(h);
      return null;
    }, { tick: 0 });
    mounted.rerender({ tick: 1 });
    expect(seenHandles[1]).toBe(seenHandles[0]);

    const handle = seenHandles[0]!;
    const docListeners = new Map<string, Set<EventListener>>();
    const dataset: Record<string, string | undefined> = {};
    const fakeRow = {
      isConnected: true,
      contains: (node: unknown) => node === fakeRow,
      getBoundingClientRect: vi.fn(() => ({ left: 0, top: 112, width: 240, height: 54 })),
    } as unknown as HTMLElement;
    const fakeDoc = {
      addEventListener: (type: string, fn: EventListener) => {
        const set = docListeners.get(type) ?? new Set<EventListener>();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => { docListeners.get(type)?.delete(fn); },
      elementFromPoint: vi.fn(() => fakeRow),
    };
    const fakeScrollParent = { contains: (n: unknown) => n === fakeContainer };
    const fakeContainer = {
      dataset, clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0,
      ownerDocument: fakeDoc, addEventListener: () => {},
      contains: (n: unknown) => n === fakeRow || n === fakeContainer,
      getBoundingClientRect: vi.fn(() => ({ left: 0, top: 0, width: 240, height: 600 })),
    };
    const plateStyle: Record<string, string> = {};

    // 冷启动场景：挂好异步容器 DOM 后无需先触发 mouseenter，调用 ensureBound() 即刻接管首次滚动
    (handle.containerRef as { current: unknown }).current = fakeContainer;
    (handle.plateRef as { current: unknown }).current = { style: plateStyle };
    handle.ensureBound();

    for (const fn of docListeners.get('scroll') ?? []) {
      fn({ target: fakeScrollParent } as unknown as Event);
    }
    expect(dataset.scrolling).toBe('true');
    expect(handle.isScrolling()).toBe(true);

    // 滚动前无基准指针坐标（prev === null）：首个微抖 pointermove 仅记录基准点，绝不误解除静默（P1-2）
    for (const fn of docListeners.get('pointermove') ?? []) {
      fn({ pointerType: 'mouse', clientX: 80, clientY: 120, target: fakeRow } as unknown as Event);
    }
    expect(handle.isScrolling()).toBe(true);
    expect(dataset.scrolling).toBe('true');

    // 滚动期间调用 moveToRect(..., fakeRow)：零测量记录抑制目标，停稳 140ms 走 applyRect 零测量恢复
    handle.moveToRect(0, 112, 240, 54, fakeRow);
    expect(fakeContainer.getBoundingClientRect).toHaveBeenCalledTimes(0);
    expect(fakeRow.getBoundingClientRect).toHaveBeenCalledTimes(0);

    vi.advanceTimersByTime(145);
    expect(dataset.scrolling).toBeUndefined();
    expect(handle.isScrolling()).toBe(false);
    expect(plateStyle.transform).toBe('translate3d(0px, 112px, 0)');
    expect(plateStyle.opacity).toBe('1');
    expect(fakeContainer.getBoundingClientRect).toHaveBeenCalledTimes(0);
    expect(fakeRow.getBoundingClientRect).toHaveBeenCalledTimes(0);
    mounted.unmount();
  });

  it('P0-3：StatusSpine 在 running -> idle 后 320ms 窗口内保活淡出书脊不被重渲染硬拔，超时后静默卸载', () => {
    vi.useFakeTimers();
    const nowMs = Date.now();
    const runningSess = makeSessionSummary({
      sessionId: 's-fade', title: '淡出测试会话', turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '5', lastReadSeq: '5', updatedUnixMs: String(nowMs),
    });
    const idleSess = makeSessionSummary({
      sessionId: 's-fade', title: '淡出测试会话', turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '5', lastReadSeq: '5', updatedUnixMs: String(nowMs),
    });

    let lastTree: React.ReactElement | null = null;
    useSessionStore.setState({ sessions: [runningSess], activeSessionId: null });
    const mounted = mountHookHarness(bridge, (props: { tick: number }) => {
      void props.tick;
      lastTree = (ProjectTree as React.FC)({}) as React.ReactElement;
      return lastTree;
    }, { tick: 0 });
    expect((findViewportProps(lastTree)!.exitingSpineToneByKey as ReadonlyMap<string, string>).get('s-fade')).toBeUndefined();

    useSessionStore.setState({ sessions: [idleSess], activeSessionId: null });
    mounted.rerender({ tick: 1 });
    expect((findViewportProps(lastTree)!.exitingSpineToneByKey as ReadonlyMap<string, string>).get('s-fade')).toBe('primary');

    vi.advanceTimersByTime(150);
    mounted.rerender({ tick: 2 });
    expect((findViewportProps(lastTree)!.exitingSpineToneByKey as ReadonlyMap<string, string>).get('s-fade')).toBe('primary');

    vi.advanceTimersByTime(200);
    mounted.rerender({ tick: 3 });
    expect((findViewportProps(lastTree)!.exitingSpineToneByKey as ReadonlyMap<string, string>).get('s-fade')).toBeUndefined();
    mounted.unmount();
  });
});

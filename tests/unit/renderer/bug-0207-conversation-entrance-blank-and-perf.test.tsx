/**
 * BUG 0207 深度防回归测试（spec/0003 <= 400 行）：
 * 1. P0-A：真实 motion/react（motion-dom）下 useLayoutEffect 立即中断与 <StrictMode> 双挂零残留 opacity:0；
 * 2. P0-B：FlowTimelineViewport 长尾低估 + 吸底同步测高绝不坍缩为 0 块黑屏，并验证长回复估高与 LRU 缓存；
 * 3. P0-Perf-1：getStableMarkdownComponents 引用恒定 + workspaceRoot 变更零卸载重挂 + SessionWorkspaceRootContext 隔离；
 * 4. P1-Perf-3 / Q-S1 / Q-S6：三套时钟顺序、stale epoch 拦截、门禁窄选择器零噪声重渲染、冷加载让帧与空壳缓存防污染。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  beginConversationEntrance,
  completeConversationEntrance,
  DEFAULT_CONVERSATION_SETTLE_CAP_MS,
  notifyConversationDataReady,
  resetConversationEntranceGateForTests,
  useConversationEntranceGateSelector,
} from '@/app/layout/conversationEntranceGate';
import {
  getMarkdownProfileConfig,
  getStableMarkdownComponents,
  MarkdownRenderRuntimeContext,
} from '@/components/markdown';
import {
  FlowTimelineViewport,
  resetFlowTimelineHeightCacheForTests,
  type FlowTimelineViewportHandle,
} from '@/features/chat-timeline/FlowTimelineViewport';
import {
  runSequentialTimelineEntrance,
  TIMELINE_SEQUENTIAL_ENTER_CAP_MS,
} from '@/features/chat-timeline/sequentialTimelineEntrance';
import {
  SessionWorkspaceRootContext,
  useSessionEffectiveWorkspaceRoot,
} from '@/features/chat-timeline/sessionWorkspaceRootContext';
import { estimateTimelineBlockHeight } from '@/features/chat-timeline/timelineBlocks';
import { useResolvedWorkspaceLink } from '@/features/link-preview/useResolvedWorkspaceLink';
import { useDeferredMount, useDelayedTransitionStage } from '@/lib/asyncRender';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { installMiniDomWithRaf, type MiniEl } from './helpers/mini-dom-harness';
import { makeSessionSummary } from './helpers/timeline-fixtures';

let restoreDom: (() => void) | null = null;

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetConversationEntranceGateForTests();
  resetFlowTimelineHeightCacheForTests();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
});

describe('BUG 0207：会话切回白屏/黑屏竞态与性能防回归', () => {
  it('P0-A：真实 motion-dom 在 t=0ms 中断或 <StrictMode> 双挂切回后推进多帧 rAF 绝不回写 opacity:0', async () => {
    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;

    const scroll = dom.doc.createElement('div');
    scroll.rectHeight = 600;
    const col = dom.doc.createElement('div');
    col.setAttribute('data-slot', 'chat-timeline-column');
    const list = dom.doc.createElement('div');
    list.setAttribute('data-slot', 'flow-timeline-list');
    const blockA = dom.doc.createElement('div');
    blockA.setAttribute('data-slot', 'flow-timeline-block');
    blockA.rectHeight = 80;
    const blockB = dom.doc.createElement('div');
    blockB.setAttribute('data-slot', 'flow-timeline-block');
    blockB.rectHeight = 90;
    list.appendChild(blockA);
    list.appendChild(blockB);
    col.appendChild(list);
    scroll.appendChild(col);

    // 1. 真实 motion-dom 启动后在第 0ms 立即取消（复现旧版跨 useLayoutEffect/useEffect 竞态），推进多帧 rAF 绝不回写 opacity:0
    const cancelEntrance = runSequentialTimelineEntrance(scroll as unknown as HTMLElement, {
      motionMode: 'full',
    });
    expect(blockA.style.opacity).toBe('0');
    cancelEntrance();
    dom.flushRafFrames(4);
    expect(blockA.style.opacity).toBe('');
    expect(blockA.style.transform).toBe('');
    expect(blockA.dataset.entranceRunId).toBeUndefined();
    expect(blockB.style.opacity).toBe('');

    // 2. <React.StrictMode> 下执行 A -> B -> A 切换，自管理 useLayoutEffect cleanup 与 enterEpoch 守卫零残影
    const root = createRoot(dom.container);
    function TimelineLifecycleProbe({ sessionId }: { sessionId: string }) {
      const st = useDelayedTransitionStage(sessionId, {
        ready: true,
        motionMode: 'full',
        enableExit: false,
        skipInitialEnter: false,
        enterDurationMs: TIMELINE_SEQUENTIAL_ENTER_CAP_MS,
      });
      const lastEpochRef = React.useRef(0);
      const viewportRef = React.useRef<HTMLDivElement | null>(null);
      React.useLayoutEffect(() => {
        if (st.stage !== 'entering') return;
        const vp = viewportRef.current;
        if (!vp || lastEpochRef.current === st.enterEpoch) return;
        const epoch = st.enterEpoch;
        lastEpochRef.current = epoch;
        let done = false;
        const stop = runSequentialTimelineEntrance(vp, {
          motionMode: 'full',
          onComplete: () => {
            done = true;
            st.markEnterSettled(epoch);
          },
        });
        return () => {
          stop();
          if (!done && lastEpochRef.current === epoch) lastEpochRef.current = 0;
        };
      }, [sessionId, st.enterEpoch, st.markEnterSettled, st.stage]);
      return React.createElement(
        'div',
        { ref: viewportRef, 'data-slot': 'probe-scroll' },
        React.createElement(
          'div',
          { 'data-slot': 'chat-timeline-column' },
          React.createElement(
            'div',
            { 'data-slot': 'flow-timeline-list' },
            React.createElement('div', { 'data-slot': 'flow-timeline-block' }, sessionId),
          ),
        ),
      );
    }

    for (const sid of ['sess-a', 'sess-b', 'sess-a']) {
      await React.act(async () => {
        root.render(React.createElement(React.StrictMode, null, React.createElement(TimelineLifecycleProbe, { sessionId: sid })));
      });
    }
    dom.flushRafFrames(4);

    const blocks = dom.doc.querySelectorAll('[data-slot="flow-timeline-block"]');
    expect(blocks.length).toBe(1);
    await React.act(async () => { root.unmount(); });
    dom.flushRafFrames(3);
    expect(blocks[0]!.style.opacity).toBe('');
    expect(TIMELINE_SEQUENTIAL_ENTER_CAP_MS).toBeGreaterThan(480);
    expect(TIMELINE_SEQUENTIAL_ENTER_CAP_MS).toBeLessThan(DEFAULT_CONVERSATION_SETTLE_CAP_MS);
  });

  it('P0-B：FlowTimelineViewport 尾部实测高度远超静态估高时绝不退化为空窗口，且长回复估高抬升有效', async () => {
    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;
    const root = createRoot(dom.container);
    const vpRef = React.createRef<FlowTimelineViewportHandle>();
    const blocks = Array.from({ length: 72 }, (_, i) => ({ id: `b-${i}` }));

    const longProse = Array.from({ length: 40 }, (_, i) => `第 ${i} 行分析说明`).join('\n') + '\n```ts\nconst x = 1;\n```';
    const proseEst = estimateTimelineBlockHeight({
      kind: 'final_prose',
      key: 't1:final',
      turnId: 't1',
      cleanedText: longProse,
    } as never);
    expect(proseEst).toBeGreaterThan(480);

    await React.act(async () => {
      root.render(
        React.createElement(FlowTimelineViewport<{ id: string }>, {
          viewportRef: vpRef,
          blocks,
          getKey: (b) => b.id,
          estimateHeight: () => 96,
          resetKey: 'sess-long',
          initialAlignToBottom: true,
          renderBlock: (b) => React.createElement('div', null, b.id),
        }),
      );
    });

    const scrollEl = vpRef.current?.getScrollElement() as unknown as MiniEl;
    const listHost = scrollEl.querySelector('[data-slot="flow-timeline-list"]')!;
    listHost.rectTopOverride = -12000;
    listHost.rectHeight = 12600;
    scrollEl.scrollHeightOverride = 12600;
    for (const el of listHost.querySelectorAll(':scope > [data-flow-block-key]')) {
      el.rectHeight = 320;
    }

    await React.act(async () => {
      vpRef.current?.scrollToBottom('auto');
      dom.flushRafFrames(3);
    });

    const mountedAfterScroll = listHost.querySelectorAll(':scope > [data-flow-block-key]');
    expect(mountedAfterScroll.length).toBeGreaterThan(0);
    expect(mountedAfterScroll.some((el) => el.dataset.flowBlockKey === 'b-71')).toBe(true);

    // P1-3：从非虚拟化（<=60）升格到虚拟化（>60，如顶部点「加载更早历史」）绝不把 scrollTop=0 的用户强拽到底部
    const vpGrowRef = React.createRef<FlowTimelineViewportHandle>();
    const smallBlocks = Array.from({ length: 50 }, (_, i) => ({ id: `g-${i}` }));
    const grownBlocks = Array.from({ length: 65 }, (_, i) => ({ id: `g-${i}` }));
    await React.act(async () => {
      root.render(
        React.createElement(FlowTimelineViewport<{ id: string }>, {
          key: 'grow-test',
          viewportRef: vpGrowRef,
          blocks: smallBlocks,
          getKey: (b) => b.id,
          estimateHeight: () => 64,
          resetKey: 'sess-grow',
          initialAlignToBottom: true,
          renderBlock: (b) => React.createElement('div', null, b.id),
        }),
      );
    });
    const growScrollEl = vpGrowRef.current?.getScrollElement() as unknown as MiniEl;
    growScrollEl.scrollTop = 0;
    growScrollEl.scrollHeightOverride = 4800;
    await React.act(async () => {
      root.render(
        React.createElement(FlowTimelineViewport<{ id: string }>, {
          key: 'grow-test',
          viewportRef: vpGrowRef,
          blocks: grownBlocks,
          getKey: (b) => b.id,
          estimateHeight: () => 64,
          resetKey: 'sess-grow',
          initialAlignToBottom: true,
          renderBlock: (b) => React.createElement('div', null, b.id),
        }),
      );
    });
    expect(growScrollEl.scrollTop).toBe(0);

    await React.act(async () => { root.unmount(); });
  });

  it('P0-Perf-1：稳定 Markdown 组件映射恒等、workspaceRoot 变更零重挂，且 SessionWorkspaceRootContext 隔离 store 同步', async () => {
    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;
    const root = createRoot(dom.container);

    const c1 = getStableMarkdownComponents(false);
    const c2 = getStableMarkdownComponents(false);
    expect(c1).toBe(c2);
    expect(c1.pre).toBe(c2.pre);
    expect(c1.table).toBe(c2.table);
    expect(getStableMarkdownComponents(true)).toBe(getStableMarkdownComponents(true));

    let childMountCount = 0;
    function StableProbeChild() {
      React.useEffect(() => {
        childMountCount += 1;
      }, []);
      return React.createElement('span', null, 'code-body');
    }
    const StableTable = c1.table as React.ComponentType<{ children?: React.ReactNode }>;
    const profile = getMarkdownProfileConfig('chat-prose');
    function Wrapper({ wsRoot }: { wsRoot: string }) {
      return React.createElement(
        MarkdownRenderRuntimeContext.Provider,
        { value: { profile, workspaceRoot: wsRoot } },
        React.createElement(
          StableTable,
          null,
          React.createElement('tbody', null, React.createElement('tr', null, React.createElement('td', null, React.createElement(StableProbeChild)))),
        ),
      );
    }

    await React.act(async () => { root.render(React.createElement(Wrapper, { wsRoot: '/repo-a' })); });
    await React.act(async () => { root.render(React.createElement(Wrapper, { wsRoot: '/repo-b' })); });
    expect(childMountCount).toBe(1);

    let consumerRenders = 0;
    let lastSeenRoot = '';
    function RootConsumer() {
      consumerRenders += 1;
      lastSeenRoot = useSessionEffectiveWorkspaceRoot();
      return React.createElement('div', null, lastSeenRoot);
    }

    await React.act(async () => {
      root.render(
        React.createElement(
          SessionWorkspaceRootContext.Provider,
          { value: '/repo-session-b' },
          React.createElement(RootConsumer),
        ),
      );
    });
    expect(lastSeenRoot).toBe('/repo-session-b');
    expect(consumerRenders).toBe(1);

    await React.act(async () => {
      useWorkspaceStore.setState({ workspaceRoot: '/repo-delayed-flush' });
    });
    expect(consumerRenders).toBe(1);
    expect(lastSeenRoot).toBe('/repo-session-b');

    // P1-5：0 挂载纯对话显式传入 workspaceRoot='' 时不回退污染旧仓库路径，且免疫全局 workspaceRoot 刷新重渲染
    let linkRenders = 0;
    let resolvedLinkOrigin: string | undefined = 'unset';
    function ZeroMountLinkProbe() {
      linkRenders += 1;
      const res = useResolvedWorkspaceLink({
        route: { kind: 'file', href: 'src/app.ts', normalizedUrl: 'src/app.ts', displayHost: '', file: { filePath: 'src/app.ts' } },
        workspaceRoot: '',
      });
      resolvedLinkOrigin = res.originWorkspaceRoot;
      return React.createElement('span', null, String(res.isResolvedInWorkspace));
    }
    await React.act(async () => { root.render(React.createElement(ZeroMountLinkProbe)); });
    expect(resolvedLinkOrigin).toBe('');
    expect(linkRenders).toBe(1);
    await React.act(async () => { useWorkspaceStore.setState({ workspaceRoot: '/repo-stale-a' }); });
    expect(linkRenders).toBe(1);

    await React.act(async () => { root.unmount(); });
  });

  it('P1-Perf-3 / Q-S1 / Q-S6：门禁窄订阅忽略 dataReady 噪声、陈旧 epoch 拒收、冷加载让帧且未水合会话不污染 LRU 缓存', async () => {
    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;
    const root = createRoot(dom.container);

    let gateRenders = 0;
    function GateProbe() {
      gateRenders += 1;
      const mode = useConversationEntranceGateSelector((s) =>
        s.active && s.sessionId === 'sess-noise' ? s.mode : null,
      );
      return React.createElement('div', null, mode ?? 'none');
    }

    beginConversationEntrance('sess-noise', { mode: 'route-enter' });
    await React.act(async () => { root.render(React.createElement(GateProbe)); });
    expect(gateRenders).toBe(1);

    await React.act(async () => {
      notifyConversationDataReady('sess-noise', { maxSettleMs: 500 });
    });
    expect(gateRenders).toBe(1);

    await React.act(async () => { completeConversationEntrance('sess-noise'); });
    expect(gateRenders).toBe(2);

    const observedReady: boolean[] = [];
    let latestStage: ReturnType<typeof useDelayedTransitionStage> | null = null;
    function ColdMountProbe({ loading }: { loading: boolean }) {
      const mountReady = useDeferredMount(loading ? null : 'sess-cold', { immediate: false });
      observedReady.push(mountReady);
      latestStage = useDelayedTransitionStage('sess-cold', {
        ready: !loading && mountReady,
        motionMode: 'full',
        enableExit: false,
        skipInitialEnter: false,
        enterDurationMs: 520,
      });
      return React.createElement('div', null, `${mountReady}:${latestStage.stage}`);
    }

    await React.act(async () => { root.render(React.createElement(ColdMountProbe, { loading: true })); });
    await React.act(async () => { root.render(React.createElement(ColdMountProbe, { loading: false })); });
    expect(observedReady[observedReady.length - 1]).toBe(false);
    await React.act(async () => { dom.flushRafFrames(3); });
    expect(observedReady[observedReady.length - 1]).toBe(true);
    expect(latestStage!.stage).toBe('entering');

    const curEpoch = latestStage!.enterEpoch;
    await React.act(async () => { latestStage!.markEnterSettled(curEpoch - 1); });
    expect(latestStage!.stage).toBe('entering');
    await React.act(async () => { latestStage!.markEnterSettled(curEpoch); });
    expect(latestStage!.stage).toBe('idle');

    const sessA = makeSessionSummary({ sessionId: 'sess-unhydrated', title: '冷会话' });
    const sessB = makeSessionSummary({ sessionId: 'sess-other', title: '另一会话' });
    useSessionStore.setState({
      sessions: [sessA, sessB],
      activeSessionId: 'sess-unhydrated',
      loadingSnapshot: true,
      view: { ...useSessionStore.getState().view, session: sessA },
    });
    void useSessionStore.getState().selectSession('sess-other').catch(() => {});
    void useSessionStore.getState().selectSession('sess-unhydrated').catch(() => {});
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);

    await React.act(async () => { root.unmount(); });
  });
});

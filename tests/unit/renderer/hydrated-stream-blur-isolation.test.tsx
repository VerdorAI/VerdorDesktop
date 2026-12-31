/**
 * 快照水合已有正文/步骤与实时流式高斯模糊隔离回归测试（spec/0020 · spec/0003 <= 400 行）：
 * 1. createBlockStreamBlurPlugin 预水合首帧静默播种零 data-sd-animate，后续实时追加增量精准高斯模糊；
 * 2. VerdorMarkdown 在 skipInitialStreamingMotion=true 时多段正文与富块（代码/表格）零模糊静态直出；
 * 3. MessageTurn 按 hydratedItemIds 精准透传 isHydrated 与 hydratedSyncEpoch；
 * 4. ActiveTurnTail 基于权威 snapshotHydrationEpoch 根治「热缓存空锁死后快照带回 activeTurn 误播模糊」
 *    及「waiting_async 恢复前台活跃态整轮旧内容重播模糊」。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (
        typeof original !== 'function' ||
        !/^use(State|Effect|Ref|Callback|Memo|Context|Reducer)$/.test(key)
      ) {
        return [name, original];
      }
      if (key === 'useReducer') {
        return [
          name,
          (reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
            if (!bridge.current) {
              return Reflect.apply(original as (...x: unknown[]) => unknown, null, [reducer, init]);
            }
            const [val, setVal] = bridge.current.useState(init);
            return [val, (action: unknown) => setVal((prev: unknown) => reducer(prev, action))];
          },
        ];
      }
      return [
        name,
        (...a: unknown[]) =>
          Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, a),
      ];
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

import { VerdorMarkdown } from '@/components/markdown';
import {
  createBlockStreamBlurPlugin,
  createStreamBlurTimeline,
} from '@/components/markdown/streamBlurPlugin';
import type { TimelineTurn } from '@/entities/timeline';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { MotionFeatureBoundary } from '@/lib/motion';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

interface TestHastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TestHastNode[];
}

function readDurationMs(node: TestHastNode): number {
  const style = node.properties?.style as Record<string, string> | undefined;
  const raw = style?.['--sd-duration'];
  return raw ? Number.parseInt(raw, 10) : 0;
}

function installFakeWindowTimers(): () => void {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  g.window = {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return () => {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  };
}

let restoreWindow: (() => void) | null = null;

afterEach(() => {
  restoreWindow?.();
  restoreWindow = null;
  bridge.current = null;
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('快照水合与实时流式高斯模糊边界隔离回归', () => {
  it('createBlockStreamBlurPlugin 预水合静默播种后零 data-sd-animate，后续增量仅对新词元播高斯模糊', () => {
    let fakeNow = 1000;
    let seeding = true;
    const timeline = createStreamBlurTimeline(() => fakeNow);
    const config = {
      animation: 'blurIn' as const,
      durationMs: 200,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      staggerMs: 12,
      maxBacklogMs: 200,
    };
    const plugin = createBlockStreamBlurPlugin(() => config, timeline, () => seeding)();

    // 1. 快照首帧静默播种：整段已有正文与行内胶囊零改写、不消耗波纹时间线
    const hydratedTree: TestHastNode = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: {},
          children: [
            { type: 'text', value: '已有正文 ' },
            {
              type: 'element',
              tagName: 'code',
              properties: {},
              children: [{ type: 'text', value: 'init()' }],
            },
          ],
        },
      ],
    };
    plugin(hydratedTree);
    const hydratedP = hydratedTree.children![0]!;
    expect(hydratedP.children![0]).toEqual({ type: 'text', value: '已有正文 ' });
    expect(hydratedP.children![1]?.properties?.['data-sd-animate']).toBeUndefined();

    // 2. 切回实时流式并在末尾追加新增量：旧词元恒 0ms 静默，仅新增词元获 200ms blurIn
    seeding = false;
    fakeNow = 1050;
    const deltaTree: TestHastNode = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: {},
          children: [
            { type: 'text', value: '已有正文 ' },
            {
              type: 'element',
              tagName: 'code',
              properties: {},
              children: [{ type: 'text', value: 'init()' }],
            },
            { type: 'text', value: ' 新增流式' },
          ],
        },
      ],
    };
    plugin(deltaTree);
    const deltaChildren = deltaTree.children![0]!.children!;
    // 第一段纯旧文本全部 0ms 坍缩回纯文本节点
    expect(deltaChildren[0]).toEqual({ type: 'text', value: '已有正文 ' });
    // 旧行内代码胶囊 0ms 静默不重播
    expect(readDurationMs(deltaChildren[1]!)).toBe(0);
    // 末尾新增词元全部按 200ms blurIn 揭示
    const animatedSpans = deltaChildren.filter((n) => n.tagName === 'span' && n.properties?.['data-sd-animate']);
    expect(animatedSpans.length).toBeGreaterThanOrEqual(4);
    for (const span of animatedSpans) {
      expect(readDurationMs(span)).toBe(200);
    }
  });

  it('VerdorMarkdown 在 skipInitialStreamingMotion=true 时多段正文与富块零模糊直出，实时新消息仍正常模糊', () => {
    useUiStore.setState({ resolvedMotionMode: 'full', renderFrameRateMode: 'native', isWindowVisible: true });
    const sampleMd = [
      '第一段已有说明内容。',
      '',
      '```ts',
      'const ready = true;',
      '```',
      '',
      '| 列A | 列B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '第二段已有总结。',
    ].join('\n');

    const hydratedHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <VerdorMarkdown
          profile="chat-prose"
          content={sampleMd}
          isStreaming
          skipInitialStreamingMotion
          hydratedSyncEpoch={2}
        />
      </MotionFeatureBoundary>,
    );
    expect(hydratedHtml).toContain('第一段已有说明内容');
    expect(hydratedHtml).toContain('第二段已有总结');
    expect(hydratedHtml).not.toContain('data-sd-animate');
    expect(hydratedHtml).not.toContain('data-slot="markdown-block-reveal"');

    const liveHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <VerdorMarkdown profile="chat-prose" content={sampleMd} isStreaming />
      </MotionFeatureBoundary>,
    );
    expect(liveHtml).toContain('data-sd-animate');
    expect(liveHtml).toContain('data-slot="markdown-block-reveal"');
  });

  it('MessageTurn 对快照水合正文块透传 isHydrated=true 与 hydratedSyncEpoch，对实时新正文保留流式动画', () => {
    restoreWindow = installFakeWindowTimers();
    const turn: TimelineTurn = {
      turnId: 'turn-live-1',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-live-1', text: '分析架构', timestampUnixMs: 1001 },
        { id: 'a-hydrated', kind: 'assistant', turnId: 'turn-live-1', text: '已存在的历史正文', timestampUnixMs: 1002 },
      ],
    };

    const hydratedHarness = mountHookHarness(bridge, MessageTurn, {
      turn,
      isActiveTurn: true,
      isLatestTurn: true,
      isHydrated: false,
      hydratedItemIds: new Set(['u1', 'a-hydrated']),
      hydratedSyncEpoch: 5,
    });
    const hydratedBlock = findElement(
      hydratedHarness.getTree(),
      (el) => el.type === FlowTimelineBlockView && (el.props.block as { kind?: string })?.kind === 'final_prose',
    );
    expect(hydratedBlock?.props.isStreamingTail).toBe(true);
    expect(hydratedBlock?.props.isHydrated).toBe(true);
    expect(hydratedBlock?.props.hydratedSyncEpoch).toBe(5);
    hydratedHarness.unmount();

    const freshHarness = mountHookHarness(bridge, MessageTurn, {
      turn: {
        ...turn,
        items: [
          ...turn.items,
          { id: 'a-fresh', kind: 'assistant', turnId: 'turn-live-1', text: '刚流出的新正文', timestampUnixMs: 1003 },
        ],
      },
      isActiveTurn: true,
      isLatestTurn: true,
      isHydrated: false,
      hydratedItemIds: new Set(['u1', 'a-hydrated']),
      hydratedSyncEpoch: 5,
    });
    const freshBlock = findElement(
      freshHarness.getTree(),
      (el) =>
        el.type === FlowTimelineBlockView &&
        (el.props.block as { kind?: string; item?: { id?: string } })?.kind === 'final_prose' &&
        (el.props.block as { item?: { id?: string } })?.item?.id === 'a-fresh',
    );
    expect(freshBlock?.props.isStreamingTail).toBe(true);
    expect(freshBlock?.props.isHydrated).toBe(false);
    expect(freshBlock?.props.hydratedSyncEpoch).toBeUndefined();
    freshHarness.unmount();
  });

  it('ActiveTurnTail 在热缓存空首帧后快照带回 activeTurn 及 waiting_async 恢复前台时均捕获已有条目，不误锁空集', () => {
    restoreWindow = installFakeWindowTimers();
    const sess = makeSessionSummary({ sessionId: 'sess-cache-race', title: '热缓存竞争会话' });
    const animatedStepIds = new Set<string>();

    // 阶段 1：切会话命中空闲热缓存（loadingSnapshot=false, activeTurn=null, snapshotHydrationEpoch=1）
    useSessionStore.setState({
      activeSessionId: 'sess-cache-race',
      loadingSnapshot: false,
      snapshotHydrationEpoch: 1,
      activeTurn: null,
      view: { ...useSessionStore.getState().view, session: sess, activeTurn: null },
    });
    const tail = mountHookHarness(bridge, ActiveTurnTail, { animatedStepIds });
    expect(tail.getTree()).toBeNull();

    // 阶段 2：远端快照返回，发现后台已有运行中 activeTurn（snapshotHydrationEpoch 递增为 2）
    const snapshotActiveTurn: TimelineTurn = {
      turnId: 'turn-bg-1',
      status: 'running',
      startedUnixMs: 2000,
      items: [
        { id: 'u-bg', kind: 'user', turnId: 'turn-bg-1', text: '继续执行', timestampUnixMs: 2001 },
        {
          id: 't-bg-1',
          kind: 'tool_call',
          turnId: 'turn-bg-1',
          toolCallId: 'tc-bg-1',
          toolName: 'read_file',
          inputJson: '{}',
          output: '',
          isError: false,
          status: 'completed',
          timestampUnixMs: 2002,
          activity: { verb: 'read', verbLabel: { active: '读取', done: '已读取' }, target: 'a.ts' },
        },
        { id: 'a-bg-1', kind: 'assistant', turnId: 'turn-bg-1', text: '已生成的一段文字', timestampUnixMs: 2003 },
      ],
    };
    useSessionStore.setState({
      snapshotHydrationEpoch: 2,
      activeTurn: snapshotActiveTurn,
      view: { ...useSessionStore.getState().view, session: sess, activeTurn: snapshotActiveTurn },
    });
    const afterSnapshotTree = tail.rerender();
    const turnAfterSnapshot = findElement(afterSnapshotTree, (el) => el.type === MessageTurn);
    const hydratedAfterSnapshot = turnAfterSnapshot?.props.hydratedItemIds as ReadonlySet<string>;
    expect(hydratedAfterSnapshot?.has('t-bg-1')).toBe(true);
    expect(hydratedAfterSnapshot?.has('a-bg-1')).toBe(true);
    expect(animatedStepIds.has('t-bg-1')).toBe(true);
    expect(turnAfterSnapshot?.props.hydratedSyncEpoch).toBe(2);

    // 阶段 3：同代次实时追加新条目（snapshotHydrationEpoch 不变仍为 2）-> 保留实时动画，不误入水合集
    const withLiveDelta: TimelineTurn = {
      ...snapshotActiveTurn,
      items: [
        ...snapshotActiveTurn.items,
        { id: 'a-live-new', kind: 'assistant', turnId: 'turn-bg-1', text: '实时新到正文', timestampUnixMs: 2004 },
      ],
    };
    useSessionStore.setState({
      activeTurn: withLiveDelta,
      view: { ...useSessionStore.getState().view, session: sess, activeTurn: withLiveDelta },
    });
    const afterLiveTree = tail.rerender();
    const hydratedAfterLive = findElement(afterLiveTree, (el) => el.type === MessageTurn)?.props
      .hydratedItemIds as ReadonlySet<string>;
    expect(hydratedAfterLive?.has('a-live-new')).toBe(false);

    // 阶段 4：进入 waiting_async 静默后台态后再恢复前台活跃态 -> 此时已上屏的 a-live-new 自动被保护不重播模糊
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        runtimeState: { foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' } as never,
      },
    });
    tail.rerender();
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        runtimeState: { foregroundPhase: 'SESSION_FOREGROUND_PHASE_RUNNING' } as never,
      },
    });
    const afterResumeTree = tail.rerender();
    const hydratedAfterResume = findElement(afterResumeTree, (el) => el.type === MessageTurn)?.props
      .hydratedItemIds as ReadonlySet<string>;
    expect(hydratedAfterResume?.has('a-live-new')).toBe(true);

    tail.unmount();
  });
});

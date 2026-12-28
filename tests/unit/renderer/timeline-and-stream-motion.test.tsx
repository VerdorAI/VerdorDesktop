import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// SSR 渲染环境下实时读取 Zustand 最新状态，验证 full / reduced / off 与折叠模式分支。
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
  return {
    ...actual,
    create: createLive,
  };
});

import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline';
import { VerdorMarkdown } from '@/components/markdown';
import {
  createBlockStreamBlurPlugin,
  createStreamBlurTimeline,
  splitStreamTokens,
} from '@/components/markdown/streamBlurPlugin';
import { ActivityTimeline } from '@/features/chat-timeline/ActivityTimeline';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import {
  MAX_TRANSIENT_BLUR_MS,
  MAX_TRANSIENT_BLUR_PX,
  MARKDOWN_BLOCK_REVEAL_BLUR_PX,
  MARKDOWN_BLOCK_REVEAL_DURATION_MS,
  MARKDOWN_BLOCK_REVEAL_Y_PX,
  TIMELINE_ENTER_BLUR_PX,
  TIMELINE_ENTER_DURATION_MS,
  TIMELINE_ENTER_Y_PX,
  TIMELINE_SUCTION_BLUR_PX,
  TIMELINE_SUCTION_Y_PX,
  createMarkdownBlockRevealPreset,
  createTimelineNodeMotionPreset,
  createTimelineSuctionCollapsePreset,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

afterEach(() => {
  useUiStore.getState().reset();
});

function makeSteps(count: number): ToolCallTimelineItem[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `step-${idx + 1}`,
    turnId: 'turn-motion',
    timestampUnixMs: idx + 1,
    kind: 'tool_call',
    toolName: 'read_file',
    toolCallId: `call-${idx + 1}`,
    inputJson: '{}',
    output: '',
    status: 'completed',
    isError: false,
    activity: {
      verb: 'read',
      verbLabel: { active: '读取中', done: '已读取' },
      target: `src/file-${idx + 1}.ts`,
    },
  }));
}

describe('spec/0020 时间轴高斯模糊入场与部分折叠吸入退场', () => {
  it('中心 Preset 严守模糊半径 <= 3.5px、时长 <= 300ms 及三档降级契约', () => {
    expect(TIMELINE_ENTER_BLUR_PX).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_PX);
    expect(TIMELINE_ENTER_DURATION_MS).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_MS);
    expect(TIMELINE_SUCTION_BLUR_PX).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_PX);
    expect(TIMELINE_ENTER_Y_PX).toBeGreaterThan(0);
    expect(TIMELINE_SUCTION_Y_PX).toBeLessThan(0);

    const fullEnterAndSuction = createTimelineNodeMotionPreset('full', {
      animateEnter: true,
      suctionExit: true,
      delayMs: 55,
    });
    expect(fullEnterAndSuction.initial).toEqual({
      opacity: 0,
      y: TIMELINE_ENTER_Y_PX,
      filter: `blur(${TIMELINE_ENTER_BLUR_PX}px)`,
    });
    expect(fullEnterAndSuction.animate).toMatchObject({ opacity: 1, y: 0, filter: 'none' });
    expect(fullEnterAndSuction.exit).toMatchObject({
      opacity: 0,
      y: TIMELINE_SUCTION_Y_PX,
      height: 0,
      filter: `blur(${TIMELINE_SUCTION_BLUR_PX}px)`,
    });
    expect(fullEnterAndSuction.style).toEqual({ transformOrigin: 'top center' });

    const hydrated = createTimelineNodeMotionPreset('full', {
      animateEnter: false,
      suctionExit: true,
    });
    expect(hydrated.initial).toBe(false);

    const reduced = createTimelineNodeMotionPreset('reduced', {
      animateEnter: true,
      suctionExit: true,
    });
    expect(reduced.initial).toEqual({ opacity: 0 });
    expect(reduced.exit).toMatchObject({ opacity: 0, height: 0 });
    expect((reduced.exit as Record<string, unknown>).filter).toBeUndefined();

    const off = createTimelineNodeMotionPreset('off', {
      animateEnter: true,
      suctionExit: true,
    });
    expect(off.initial).toBe(false);
    expect(off.enabled).toBe(false);
    expect(off.exit).toBeUndefined();

    const collapseFull = createTimelineSuctionCollapsePreset('full', true);
    expect(collapseFull.style).toEqual({ transformOrigin: 'top center' });
    expect(collapseFull.exit).toMatchObject({ opacity: 0, height: 0 });
    expect(createTimelineSuctionCollapsePreset('off', true).enabled).toBe(false);
  });

  it('活跃时间轴启用声明式自下而上入场与 recent 吸入折叠标记，历史水合轮次零入场重播', () => {
    useUiStore.setState({ resolvedMotionMode: 'full', timelineDisplayMode: 'recent', timelineRecentCount: 3 });

    const liveHtml = renderToStaticMarkup(
      <ActivityTimeline nodes={makeSteps(3)} isTurnActive suctionFold />,
    );
    expect(liveHtml).toContain('data-timeline-declarative-motion="true"');
    expect(liveHtml).toContain('data-timeline-suction="true"');
    expect(liveHtml).toContain(`blur(${TIMELINE_ENTER_BLUR_PX}px)`);

    const hydratedHtml = renderToStaticMarkup(
      <ActivityTimeline nodes={makeSteps(3)} isTurnActive isHydrated suctionFold />,
    );
    expect(hydratedHtml).toContain('data-timeline-suction="true"');
    expect(hydratedHtml).not.toContain(`blur(${TIMELINE_ENTER_BLUR_PX}px)`);

    const turn: TimelineTurn = {
      turnId: 'turn-recent',
      startedUnixMs: 1,
      status: 'running',
      items: makeSteps(6),
    };
    const turnHtml = renderToStaticMarkup(<MessageTurn turn={turn} isActiveTurn />);
    expect(turnHtml).toContain('data-slot="timeline-fold-count-pill"');
    expect(turnHtml).toContain('展开更早的 3 条');
    expect(turnHtml).toContain('data-timeline-suction="true"');
  });
});

describe('spec/0020 流式连续高斯模糊文本与结构化富块快速入场', () => {
  it('CJK 逐字切分、拉丁逐词切分，避免中文整句作为一个整体弹出', () => {
    expect(splitStreamTokens('幽篁流式输出')).toEqual(['幽', '篁', '流', '式', '输', '出']);
    expect(splitStreamTokens('Hello world 幽篁')).toEqual(['Hello ', 'world ', '幽', '篁']);
  });

  it('在途词元保护窗口：高频帧更新不腰斩仍在播放的模糊动画，完成后才转 0ms 静默态', () => {
    let fakeNow = 1000;
    const timeline = createStreamBlurTimeline(() => fakeNow);
    const config = {
      animation: 'blurIn' as const,
      durationMs: 240,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      staggerMs: 16,
      maxBacklogMs: 260,
    };
    const plugin = createBlockStreamBlurPlugin(() => config, timeline)();

    type SpanNode = { properties: { style: Record<string, string> } };
    const makeParagraph = (text: string) => ({
      type: 'root',
      children: [{ type: 'element', tagName: 'p', properties: {}, children: [{ type: 'text', value: text }] }],
    });

    // 帧 1（t=1000ms）：到达 3 个汉字，按 16ms 错拍生成 blurIn
    const tree1 = makeParagraph('幽篁流');
    plugin(tree1);
    const spans1 = tree1.children[0].children as unknown as SpanNode[];
    expect(spans1).toHaveLength(3);
    expect(spans1[0].properties.style['--sd-duration']).toBe('240ms');
    expect(spans1[1].properties.style['--sd-delay']).toBe('16ms');
    expect(spans1[2].properties.style['--sd-delay']).toBe('32ms');

    // 帧 2（t=1016ms，16ms 后新字到达）：前 3 字仍在途，duration 必须保持 240ms 不被清零！
    fakeNow = 1016;
    const tree2 = makeParagraph('幽篁流式');
    plugin(tree2);
    const spans2 = tree2.children[0].children as unknown as SpanNode[];
    expect(spans2).toHaveLength(4);
    expect(spans2[0].properties.style['--sd-duration']).toBe('240ms');
    expect(spans2[1].properties.style['--sd-duration']).toBe('240ms');
    expect(spans2[1].properties.style['--sd-delay']).toBe('16ms');
    expect(spans2[3].properties.style['--sd-duration']).toBe('240ms');
    expect(Number.parseInt(spans2[3].properties.style['--sd-delay'], 10)).toBeGreaterThan(0);

    // 帧 3（t=1500ms，前 4 字早已完成 240ms + delay + 60ms 窗口）：
    // 已落定前缀合并为单一纯文本节点（零 data-sd-animate span、防重播且避免 DOM 爆炸，BUG 0198），新字仍走 240ms blurIn
    fakeNow = 1500;
    const tree3 = makeParagraph('幽篁流式输出');
    plugin(tree3);
    const nodes3 = tree3.children[0].children as unknown as Array<{
      type?: string;
      value?: string;
      properties?: { style?: Record<string, string> };
    }>;
    expect(nodes3).toHaveLength(3);
    expect(nodes3[0]).toEqual({ type: 'text', value: '幽篁流式' });
    expect(nodes3[1].properties?.style?.['--sd-duration']).toBe('240ms');
    expect(nodes3[2].properties?.style?.['--sd-duration']).toBe('240ms');
  });

  it('流式渲染产出逐字 sd-blurIn 波纹，同时表格/代码块/提示块走独立快速自下而上入场且静态消息零包裹', () => {
    useUiStore.setState({
      resolvedMotionMode: 'full',
      renderFrameRateMode: 'native',
    });

    const md = [
      '幽篁正在平滑流式输出正文。',
      '',
      '| 模块 | 状态 |',
      '| --- | --- |',
      '| 表格 | 独立快入 |',
      '',
      '> [!TIP] 提示',
      '> 富块拥有专属入场动效。',
    ].join('\n');

    const streamingHtml = renderToStaticMarkup(
      <VerdorMarkdown profile="chat-prose" content={md} isStreaming />,
    );
    expect(streamingHtml).toContain('data-sd-animate="true"');
    expect(streamingHtml).toContain('--sd-animation:sd-blurIn');
    expect(streamingHtml).toContain('--sd-duration:200ms');
    expect(streamingHtml).toContain('--sd-delay:12ms');
    expect(streamingHtml).toContain('data-slot="markdown-block-reveal"');
    expect(streamingHtml).toContain('data-block-kind="table"');
    expect(streamingHtml).toContain('data-block-kind="alert"');

    // 历史静态消息：零流式词元 span，零富块入场包装层
    const staticHtml = renderToStaticMarkup(
      <VerdorMarkdown profile="chat-prose" content={md} isStreaming={false} />,
    );
    expect(staticHtml).not.toContain('data-sd-animate');
    expect(staticHtml).not.toContain('data-slot="markdown-block-reveal"');

    // 富块入场 Preset 预算与降级校验
    const blockPreset = createMarkdownBlockRevealPreset('full', true, true);
    expect(blockPreset.initial).toEqual({
      opacity: 0,
      y: MARKDOWN_BLOCK_REVEAL_Y_PX,
      filter: `blur(${MARKDOWN_BLOCK_REVEAL_BLUR_PX}px)`,
    });
    expect(MARKDOWN_BLOCK_REVEAL_DURATION_MS).toBeLessThanOrEqual(MAX_TRANSIENT_BLUR_MS);
    expect(createMarkdownBlockRevealPreset('reduced', true, true).initial).toEqual({ opacity: 0 });
    expect(createMarkdownBlockRevealPreset('full', false, true).enabled).toBe(false);
  });
});

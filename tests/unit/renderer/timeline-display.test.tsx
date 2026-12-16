import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline';
import { FlowTimelineViewport } from '@/features/chat-timeline/FlowTimelineViewport';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { estimateTimelineBlockHeight, flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';
import { projectActivities } from '@/features/chat-timeline/timelineDisplay';
import { timelineMotionSlots } from '@/features/chat-timeline/useTimelineMotionBudget';
import { useUiStore } from '@/stores/ui.store';

// 服务端静态渲染时 Zustand 默认读取初始快照，这里改用每个用例设置的偏好。
vi.mock('@/stores/ui.store', async original => {
  const actual = await original<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  return { ...actual, useUiStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()), store,
  ) };
});

afterEach(() => useUiStore.getState().reset());

function steps(length: number): ToolCallTimelineItem[] {
  return Array.from({ length }, (_, index) => ({
    id: `step-${index + 1}`, turnId: 'turn', timestampUnixMs: index + 1,
    kind: 'tool_call', toolName: 'read_file', toolCallId: String(index), inputJson: '{}',
    output: '', status: 'completed', isError: false,
    activity: { verb: 'read', verbLabel: { active: '读取中', done: '已读取' }, target: `file-${index}` },
  }));
}

it('折叠思考在标题和耗时之间保留单行，追加时展示最新文本，展开后不重复渲染', () => {
  const text = '旧内容'.repeat(500) + '\n最新进展';
  const render = (isActive: boolean, expanded = false) => renderToStaticMarkup(
    <TimelineStep
      step={{ kind: 'thinking', isActive, item: { kind: 'thinking', turnId: 'turn', id: 'thought', text, timestampUnixMs: 1 } }}
      expandedDetails={expanded ? new Set(['details:thought']) : undefined}
      enterDelayMs={null}
      showConnector={false}
    />,
  );
  const live = render(true);
  expect(live).toMatch(/data-slot="timeline-thinking-preview"[^>]*flex-1/);
  expect(live).toContain('最新进展');
  expect(live).not.toContain('旧内容'.repeat(500));
  expect(render(false)).toContain('最新进展');
  expect(render(true, true)).not.toContain('data-slot="timeline-thinking-preview"');
});

function splitTurn(): TimelineTurn {
  const nodes = steps(12);
  return {
    turnId: 'turn', startedUnixMs: 1, status: 'completed',
    items: [
      { ...nodes[0], isError: true }, { ...nodes[1], status: 'running' }, ...nodes.slice(2, 4),
      { kind: 'assistant', turnId: 'turn', id: 'body', text: '中段正文', timestampUnixMs: 5 },
      ...nodes.slice(4),
      { kind: 'system', turnId: 'turn', id: 'notice', text: '系统提示', timestampUnixMs: 20 },
    ],
  };
}

it.each([0, 1, 5, 6, 40, 41, 50, 120, 1000])('最近条数、临时展开及恢复：%i 条', length => {
  const nodes = Object.freeze(steps(length));
  const input = [{ kind: 'activity' as const, nodes }];
  const recent = projectActivities(input, 'recent', 5, false);
  expect(recent.hidden).toBe(Math.max(0, length - 5));
  expect(recent.slices.get(nodes)?.nodes).toEqual(nodes.slice(-5));
  expect(projectActivities(input, 'collapsed', 5, false).count).toBe(0);
  expect(projectActivities(input, 'collapsed', 5, true).slices.get(nodes)?.nodes).toBe(nodes);
  expect(projectActivities(input, 'all', 5, false).slices.get(nodes)?.nodes).toBe(nodes);
});

it('流式更新不移动窗口，临时展开后按最新总数恢复', () => {
  for (const [total, expanded, first] of [[18, false, 14], [19, false, 15], [20, true, 1], [20, false, 16]] as const) {
    const nodes = steps(total);
    nodes[total - 1] = { ...nodes[total - 1], output: '追加内容' };
    const result = projectActivities([{ kind: 'activity', nodes }], 'recent', 5, expanded);
    expect(result.slices.get(nodes)?.nodes[0].id).toBe(`step-${first}`);
  }
});

it('0104：按被对话正文隔开的各过程段独立投影，单段展开不影响其他段', () => {
  const seg1 = Object.freeze(steps(4));
  const seg2 = Object.freeze(steps(8).map((s, i) => ({ ...s, id: `step-${i + 5}` })));
  const input = [
    { kind: 'activity' as const, id: 'seg-1', nodes: seg1 },
    { kind: 'assistant' as const },
    { kind: 'activity' as const, id: 'seg-2', nodes: seg2 },
  ];

  // 完全折叠：两段各自原位保留折叠摘要，单段展开 seg-2 不影响 seg-1
  const collapsed = projectActivities(input, 'collapsed', 5, new Set(['seg-2']));
  expect(collapsed.slices.get(seg1)?.nodes).toHaveLength(0);
  expect(collapsed.slices.get(seg1)?.hidden).toBe(4);
  expect(collapsed.slices.get(seg2)?.nodes).toBe(seg2);
  expect(collapsed.slices.get(seg2)?.expanded).toBe(true);

  // 最近 5 条：段 1 共 4 条直接完整展示（hidden=0），段 2 共 8 条独立裁出最近 5 条（hidden=3）
  const recent = projectActivities(input, 'recent', 5, new Set());
  expect(recent.slices.get(seg1)?.hidden).toBe(0);
  expect(recent.slices.get(seg1)?.nodes).toBe(seg1);
  expect(recent.slices.get(seg2)?.hidden).toBe(3);
  expect(recent.slices.get(seg2)?.nodes.map((n) => n.id)).toEqual(['step-8', 'step-9', 'step-10', 'step-11', 'step-12']);
});

it('半折叠摘要只统计隐藏的成功工具，保留其中最近三个图标，工具滑入后更新', () => {
  useUiStore.setState({ timelineDisplayMode: 'recent', timelineRecentCount: 5 });
  const nodes = steps(12);
  nodes[3] = { ...nodes[3], isError: true };
  nodes[4] = { ...nodes[4], activity: { verb: 'edit', verbLabel: { active: '编辑中', done: '已编辑' }, target: 'file-4' } };
  nodes[5] = { ...nodes[5], status: 'running' };
  const renderHead = (length: number) => {
    const turn: TimelineTurn = { turnId: 'turn', startedUnixMs: 1, status: 'running', items: nodes.slice(0, length) };
    const html = renderToStaticMarkup(<MessageTurn turn={turn} isActiveTurn />);
    return html.match(/data-slot="activity-segment-toggle-rail"[\s\S]*?<\/button>/)?.[0] ?? '';
  };
  const folded = renderHead(10);
  expect(folded).toContain('已读取 3 次 · 已编辑 1 次');
  expect(folded).not.toContain('running-spin');
  expect(folded.match(/data-tool-id="step-\d+"/g)).toEqual([
    'data-tool-id="step-3"', 'data-tool-id="step-4"', 'data-tool-id="step-5"',
  ]);
  const next = renderHead(11);
  expect(next).toContain('data-kind="running-spin" data-tone="bamboo"');
  expect(next.match(/data-tool-id="step-\d+"/g)).toEqual([
    'data-tool-id="step-4"', 'data-tool-id="step-5"', 'data-tool-id="step-6"',
  ]);
  expect(next).toContain('已读取 3 次 · 已编辑 1 次');
});

describe.each(['quiet-tactile', 'editorial-study', 'precision-workbench'] as const)('%s', style => {
  it.each(['all', 'collapsed', 'recent'] as const)('%s 按过程正文自然隔离各过程段（BUG 0104）', mode => {
    useUiStore.setState({ timelineDisplayMode: mode, timelineRecentCount: 5 });
    const html = renderToStaticMarkup(<MessageTurn turn={splitTurn()} chatStageStyle={style} isHydrated />);
    const ids = [...html.matchAll(/data-timeline-node="step-(\d+)"/g)].map(([, id]) => Number(id));
    // 段 1（1–4 条）<= 5 条在 recent 模式完整显示；段 2（5–12 条）共 8 条在 recent 模式保留最近 5 条（8–12）
    expect(ids).toEqual(
      mode === 'collapsed'
        ? []
        : mode === 'recent'
          ? [1, 2, 3, 4, 8, 9, 10, 11, 12]
          : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    );
    // collapsed：两段各有原位摘要入口（2 个）；recent：仅超限的段 2 有控制栏（1 个且位于中段正文之后）；all：0 个
    expect(html.match(/data-slot="timeline-display-toggle"/g) ?? []).toHaveLength(
      mode === 'collapsed' ? 2 : mode === 'recent' ? 1 : 0,
    );
    expect(html).toContain('中段正文');
    expect(html).toContain('系统提示');
    if (mode === 'collapsed') {
      expect(html).toContain('共 4 条');
      expect(html).toContain('共 8 条');
      expect(html).toContain('有 1 条失败');
      expect(html).toContain('执行中');
      expect(html.indexOf('共 4 条')).toBeLessThan(html.indexOf('中段正文'));
      expect(html.indexOf('中段正文')).toBeLessThan(html.indexOf('共 8 条'));
    }
    if (mode === 'recent') {
      expect(html).toContain('展开更早的 3 条');
      expect(html.indexOf('data-timeline-node="step-4"')).toBeLessThan(html.indexOf('中段正文'));
      expect(html.indexOf('中段正文')).toBeLessThan(html.indexOf('展开更早的 3 条'));
      expect(html.indexOf('展开更早的 3 条')).toBeLessThan(html.indexOf('data-timeline-node="step-8"'));
    }
    if (style === 'quiet-tactile') {
      // BUG 0089 + 0104：被控制栏接管的段不再叠加双层「过程步骤」组头；未被裁剪的段照常保留分组
      expect(html.match(/data-slot="timeline-tool-group"/g) ?? []).toHaveLength(
        mode === 'all' ? 2 : mode === 'recent' ? 1 : 0,
      );
    }
  });

  it('大轮次在单层 FlowTimelineViewport 中按视口裁剪，不预建 1000 个步骤组件', () => {
    const blocks = flattenTurnToBlocks(
      { ...splitTurn(), items: steps(1000) },
      { mode: 'all', recentCount: 10 },
    );
    const html = renderToStaticMarkup(
      <FlowTimelineViewport
        blocks={blocks}
        getKey={(b) => b.key}
        estimateHeight={estimateTimelineBlockHeight}
        renderBlock={(b) => <div data-slot="timeline-step" data-key={b.key} />}
      />,
    );
    const mountedCount = (html.match(/data-slot="timeline-step"/g) ?? []).length;
    expect(mountedCount).toBeGreaterThan(0);
    expect(mountedCount).toBeLessThan(60);
    expect(html).toContain('data-virtualized="true"');
    expect(html).toContain('data-slot="flow-timeline-spacer"');
  });
});

it('0063：跨正文的历史思考不重新激活，只有当前轮末项可显示思考中', () => {
  const thought = { kind: 'thinking', id: 'old', turnId: 'turn', text: '检查', timestampUnixMs: 1 } as const;
  const body = { ...thought, kind: 'assistant', id: 'reply', text: '回复' } as const;
  const input = { ...splitTurn(), items: [thought, body, { ...thought, id: 'new' }] };
  const render = (turn: TimelineTurn) => renderToStaticMarkup(<MessageTurn turn={turn} isActiveTurn />);
  expect(render(input).match(/思考中/g)).toHaveLength(1);
  expect(render({ ...input, items: [...input.items, { ...body, id: 'end' }] })).not.toContain('思考中');
});

it('同视口并发名额优先给末尾新步骤，降级时不会积压', () => {
  expect(timelineMotionSlots(20, 12, 2, 'full')).toBe(3);
  expect(timelineMotionSlots(100, 40, 0, 'full')).toBe(10);
  expect(timelineMotionSlots(20, 1, 0, 'full')).toBe(1);
  expect(timelineMotionSlots(20, 12, 1, 'reduced')).toBe(0);
  expect(timelineMotionSlots(20, 12, 0, 'reduced')).toBe(1);
  expect(timelineMotionSlots(20, 12, 0, 'off')).toBe(0);
  expect(timelineMotionSlots(0, 12, 0, 'full')).toBe(0);
});

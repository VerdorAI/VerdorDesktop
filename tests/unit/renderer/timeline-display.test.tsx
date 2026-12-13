import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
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

function splitTurn(): TimelineTurn {
  const nodes = steps(8);
  return {
    turnId: 'turn', startedUnixMs: 1, status: 'completed',
    items: [
      { ...nodes[0], isError: true }, { ...nodes[1], status: 'running' }, ...nodes.slice(2, 4),
      { kind: 'assistant', turnId: 'turn', id: 'body', text: '中段正文', timestampUnixMs: 5 },
      ...nodes.slice(4),
      { kind: 'system', turnId: 'turn', id: 'notice', text: '系统提示', timestampUnixMs: 10 },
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

describe.each(['quiet-tactile', 'editorial-study', 'precision-workbench'] as const)('%s', style => {
  it.each(['all', 'collapsed', 'recent'] as const)('%s 仅隐藏过程，全轮只有一个入口', mode => {
    useUiStore.setState({ timelineDisplayMode: mode, timelineRecentCount: 5 });
    const html = renderToStaticMarkup(<MessageTurn turn={splitTurn()} chatStageStyle={style} isHydrated />);
    const ids = [...html.matchAll(/data-timeline-node="step-(\d+)"/g)].map(([, id]) => Number(id));
    expect(ids).toEqual(mode === 'collapsed' ? [] : mode === 'recent' ? [4, 5, 6, 7, 8] : [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(html.match(/data-slot="timeline-display-toggle"/g) ?? []).toHaveLength(mode === 'all' ? 0 : 1);
    expect(html).toContain('中段正文');
    expect(html).toContain('系统提示');
    if (mode !== 'all') {
      expect(html).toContain('有 1 条失败');
      expect(html).toContain('执行中');
    }
    if (mode === 'recent') {
      expect(html).toContain('展开更早的 3 条');
      expect(html.indexOf('data-timeline-node="step-4"')).toBeLessThan(html.indexOf('中段正文'));
      expect(html.indexOf('中段正文')).toBeLessThan(html.indexOf('data-timeline-node="step-5"'));
    }
    if (style === 'quiet-tactile') {
      // BUG 0089：recent / collapsed 有轮级控制栏时不再叠加第二层「过程步骤」组头；all 模式照常保留手动分组
      expect(html.match(/data-slot="timeline-tool-group"/g) ?? []).toHaveLength(mode === 'all' ? 2 : 0);
    }
  });

  it('大轮次首次渲染不预建完整步骤组件', () => {
    const html = renderToStaticMarkup(<MessageTurn turn={{ ...splitTurn(), items: steps(1000) }} chatStageStyle={style} />);
    expect(html).not.toContain('data-slot="timeline-step"');
    expect(html).toContain('data-timeline-window');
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

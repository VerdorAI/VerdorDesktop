import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FlowTimelineViewport } from '@/features/chat-timeline/FlowTimelineViewport';
import {
  computeFlowViewportBuffer,
  mountedRows,
  TimelineHeightIndex,
} from '@/features/chat-timeline/timelineHeightIndex';

function sample(count: number) {
  return new TimelineHeightIndex(
    Array.from({ length: count }, (_, i) => String(i)),
    30,
  );
}

describe('单层文档流高度索引与 FlowTimelineViewport 视口裁剪（design/0052）', () => {
  it('computeFlowViewportBuffer 严守 max(480, ceil(height * 0.75))', () => {
    expect(computeFlowViewportBuffer(0)).toBe(480);
    expect(computeFlowViewportBuffer(400)).toBe(480);
    expect(computeFlowViewportBuffer(800)).toBe(600);
    expect(computeFlowViewportBuffer(1000)).toBe(750);
  });

  it.each([120, 1000])('%i 条在相同视口只挂载首尾 30 行、中间 40 行', (count) => {
    const index = sample(count);
    expect(index.range(0, 600)).toEqual({ start: 0, end: 30 });
    expect(index.range(1200, 600)).toEqual({ start: 30, end: 70 });
    expect(index.range(index.total - 600, 600)).toEqual({ start: count - 30, end: count });
    expect(index.range(1200.5, 600)).toEqual({ start: 30, end: 71 });
    expect(index.range(1199.5, 600)).toEqual({ start: 29, end: 70 });
  });

  it('混合高度与奇数视口逐像素求交，和朴素扫描一致', () => {
    const keys = sample(120).keys;
    const sizes = [18.5, 48, 1350, 24, 65];
    const index = new TimelineHeightIndex(
      keys,
      30,
      new Map(keys.map((key, i) => [key, sizes[i % sizes.length]!])),
    );
    for (let top = -903; top < index.total + 400; top += 97) {
      const expected = keys
        .map((_, i) => i)
        .filter((i) => index.offsets[i + 1]! > top - 301 && index.offsets[i]! < top + 902);
      expect(mountedRows(index.range(top, 601))).toEqual(expected);
    }
  });

  it('支持按块动态估高与锚点上方单次滚动补偿', () => {
    const before = new TimelineHeightIndex(
      ['u0', 's1', 's2', 's3'],
      (key) => (key.startsWith('u') ? 80 : 30),
    );
    expect(before.total).toBe(170);
    const after = new TimelineHeightIndex(
      before.keys,
      (key) => (key.startsWith('u') ? 80 : 30),
      new Map([
        ['u0', 120],
        ['s1', 20],
        ['s2', 400],
      ]),
    );
    expect(before.adjustment(after, 0)).toBe(0);
    expect(before.adjustment(after, 90)).toBe(40);
    expect(before.adjustment(after, 120)).toBe(30);
    expect(before.adjustment(after, 170)).toBe(400);
  });

  it('FlowTimelineViewport 短会话快路径直出文档流，长会话按单层窗口裁剪且零 position: absolute', () => {
    const shortBlocks = Array.from({ length: 12 }, (_, i) => `b-${i}`);
    const shortHtml = renderToStaticMarkup(
      React.createElement(FlowTimelineViewport<string>, {
        blocks: shortBlocks,
        getKey: (k) => k,
        estimateHeight: () => 32,
        renderBlock: (k) => React.createElement('span', null, k),
      }),
    );
    expect(shortHtml).toContain('data-virtualized="false"');
    expect(shortHtml).not.toContain('data-slot="flow-timeline-spacer"');
    expect(shortHtml).not.toContain('position:absolute');

    const renderLong = vi.fn((k: string) => React.createElement('span', null, k));
    const longBlocks = Array.from({ length: 1000 }, (_, i) => `b-${i}`);
    const longHtml = renderToStaticMarkup(
      React.createElement(FlowTimelineViewport<string>, {
        blocks: longBlocks,
        getKey: (k) => k,
        estimateHeight: () => 32,
        renderBlock: renderLong,
      }),
    );
    expect(longHtml).toContain('data-virtualized="true"');
    expect(longHtml).toContain('data-slot="flow-timeline-spacer"');
    expect(longHtml).not.toContain('position:absolute');
    expect(longHtml).not.toContain('translateY(');
    // 1000 块首屏仅挂载尾部 32 块，绝不预建 1000 个块组件
    expect(renderLong.mock.calls.length).toBeLessThanOrEqual(40);
  });
});

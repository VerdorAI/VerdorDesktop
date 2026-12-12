import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TimelineWindow, timelineViewport } from '@/features/chat-timeline/TimelineWindow';
import { mountedRows, TimelineHeightIndex } from '@/features/chat-timeline/timelineHeightIndex';

function sample(count: number) {
  return new TimelineHeightIndex(Array.from({ length: count }, (_, i) => String(i)), 30);
}

describe('步骤窗口', () => {
  it('W3：只扣除贴顶控制栏的实际遮挡，普通组、未贴顶组不扣，重叠不重复扣', () => {
    const header = { position: 'static', getBoundingClientRect: () => ({ top: 100, bottom: 132 }) };
    const toggle = { ...header };
    const root = {
      clientTop: 0, clientHeight: 632, getBoundingClientRect: () => ({ top: 100 }), querySelector: () => toggle,
    } as unknown as HTMLElement;
    const segment = {
      closest: (selector: string) => selector.includes('tool-group') ? { firstElementChild: header } : null,
      getBoundingClientRect: () => ({ top: -1068 }),
    } as unknown as HTMLElement;
    vi.stubGlobal('getComputedStyle', (element: unknown) => element);
    try {
      expect(timelineViewport(root, segment)).toEqual({ top: 1168, height: 632 });
      header.position = 'sticky';
      expect(timelineViewport(root, segment)).toEqual({ top: 1200, height: 600 });
      toggle.position = 'sticky';
      expect(timelineViewport(root, segment)).toEqual({ top: 1200, height: 600 });
      toggle.position = 'static';
      header.getBoundingClientRect = () => ({ top: 180, bottom: 212 });
      expect(timelineViewport(root, segment)).toEqual({ top: 1168, height: 632 });
      header.getBoundingClientRect = () => ({ top: 84, bottom: 116 });
      expect(timelineViewport(root, segment)).toEqual({ top: 1184, height: 616 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([120, 1000])('%i 条在相同视口只挂载首尾 30 行、中间 40 行', count => {
    const index = sample(count);
    expect(index.range(0, 600)).toEqual({ start: 0, end: 30 });
    expect(index.range(1200, 600)).toEqual({ start: 30, end: 70 });
    expect(index.range(index.total - 600, 600)).toEqual({ start: count - 30, end: count });
    expect(index.range(1200.5, 600)).toEqual({ start: 30, end: 71 });
    expect(index.range(1199.5, 600)).toEqual({ start: 29, end: 70 });
  });

  it('共用外层坐标，包含段间正文，预渲染区外和零高视口只占位', () => {
    const index = sample(40);
    const starts = [0, 1350, 2700];
    const windows = (top: number) => starts.map(start => index.range(top - start, 600));
    expect(windows(450)).toEqual([{ start: 5, end: 40 }, { start: 0, end: 0 }, { start: 0, end: 0 }]);
    expect(windows(1050)).toEqual([{ start: 25, end: 40 }, { start: 0, end: 20 }, { start: 0, end: 0 }]);
    expect(windows(1500)[0]).toEqual({ start: 0, end: 0 });
    expect(index.range(1, 0)).toEqual({ start: 0, end: 0 });
    expect(index.total).toBe(1200);
  });

  it('混合高度与奇数视口逐像素求交，和朴素扫描一致', () => {
    const keys = sample(120).keys;
    const sizes = [18.5, 48, 1350, 24, 65];
    const index = new TimelineHeightIndex(keys, 30, new Map(keys.map((key, i) => [key, sizes[i % sizes.length]])));
    for (let top = -903; top < index.total + 400; top += 97) {
      const expected = keys.map((_, i) => i).filter(i => index.offsets[i + 1] > top - 301 && index.offsets[i] < top + 902);
      expect(mountedRows(index.range(top, 601))).toEqual(expected);
    }
  });

  it('快速跳滚只产生目标行和独立焦点行，失焦后回收', () => {
    const index = sample(1000);
    const tail = index.range(29400, 600);
    expect(mountedRows(tail, 4)).toEqual([4, ...mountedRows(tail)]);
    expect(mountedRows(tail)).toHaveLength(30);
    expect(mountedRows(index.range(0, 600), 985)).toHaveLength(31);
    expect(mountedRows(tail, 980)).toHaveLength(30);
    expect(mountedRows(index.range(-900, 600), 980)).toEqual([980]);
  });

  it('重测只补偿锚点之前的变化，失效后可恢复估算', () => {
    const before = sample(41);
    const after = new TimelineHeightIndex(before.keys, 30, new Map([['0', 80], ['1', 20], ['2', 400], ['3', NaN]]));
    expect(before.adjustment(after, 0)).toBe(0);
    expect(before.adjustment(after, 60)).toBe(40);
    expect(before.adjustment(after, 85)).toBe(40);
    expect(before.adjustment(after, 1230)).toBe(410);
    expect(after.adjustment(before, 115)).toBe(-40);
    expect(after.adjustment(sample(0), 115)).toBe(0);
  });

  it.each([0, 40, 41, 1000])('SSR 不自行判断 %i 行阈值，不提前创建行组件', count => {
    const renderRow = vi.fn(() => 'row');
    const html = renderToStaticMarkup(React.createElement(TimelineWindow<string>, {
      rows: sample(count).keys, getKey: key => key, renderRow, estimateSize: 30,
    }));
    expect(renderRow).not.toHaveBeenCalled();
    expect(html).toContain('data-timeline-window=""');
    expect(html).toContain('data-estimate-size="30"');
    if (count) expect(html).toContain(`height:${count * 30}px`);
  });
});

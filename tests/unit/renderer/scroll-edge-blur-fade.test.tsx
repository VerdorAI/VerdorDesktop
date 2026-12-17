import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  computeScrollEdgeHeights,
  computeScrollEdgeOverflow,
  ScrollEdgeBlurFade,
} from '@/components/common/ScrollEdgeBlurFade';

describe('ScrollEdgeBlurFade 视口上下沿纯渐入渐出', () => {
  const viewport = { scrollHeight: 1200, clientHeight: 500 };

  it.each([
    [-10, false, true], [0, false, true], [4, false, true], [5, true, true],
    [260, true, true], [695, true, true], [696, true, false], [710, true, false],
  ] as const)('scrollTop=%i 时正确处理阈值与回弹', (scrollTop, top, bottom) => {
    expect(computeScrollEdgeOverflow({ ...viewport, scrollTop })).toEqual({ top, bottom });
  });

  it('从阈值连续展开，无溢出时不遮挡，短视口保留清晰中段', () => {
    const heights = (scrollTop: number) =>
      computeScrollEdgeHeights({ ...viewport, scrollTop }, 4, 52, 44);
    expect(heights(4.5)).toEqual({ top: 0.5, bottom: 44 });
    expect(heights(56)).toEqual({ top: 52, bottom: 44 });
    expect(heights(695)).toEqual({ top: 52, bottom: 1 });
    expect(heights(700)).toEqual({ top: 52, bottom: 0 });
    expect(computeScrollEdgeHeights({ scrollTop: 0, scrollHeight: 400, clientHeight: 400 }))
      .toEqual({ top: 0, bottom: 0 });
    expect(computeScrollEdgeHeights({ scrollTop: 90, scrollHeight: 400, clientHeight: 75 }))
      .toEqual({ top: 25, bottom: 25 });
  });

  it('仅通过视口 mask-image 控制渐入渐出，不挂载任何覆盖装饰层', () => {
    expect(renderToStaticMarkup(<ScrollEdgeBlurFade rightInsetPx={10} />)).toBe('');
  });

  it('globals.css 仅保留纯 Alpha 渐隐与右侧 6px 滚动条豁免，零 backdrop-filter 与色罩', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/styles/globals.css'),
      'utf8',
    );
    const rules = css.slice(css.indexOf('[data-scroll-edge-viewport]'), css.indexOf('.popover-glass {'));
    expect(rules).toContain('mask-image:');
    expect(rules).toContain('mask-size: 100% 100%, 6px 100%');
    expect(rules).not.toMatch(/backdrop-filter|background|color-mix|verdor-scroll-edge-layer/);
  });
});

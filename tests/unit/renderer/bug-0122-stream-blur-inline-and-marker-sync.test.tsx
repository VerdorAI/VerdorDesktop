import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VerdorMarkdown } from '@/components/markdown';
import {
  createBlockStreamBlurPlugin,
  createStreamBlurTimeline,
} from '@/components/markdown/streamBlurPlugin';
import { SmartThreadLink } from '@/features/link-preview';
import { useUiStore } from '@/stores/ui.store';

interface TestHastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TestHastNode[];
}

function readDelayMs(node: TestHastNode, prop = '--sd-delay'): number {
  const style = node.properties?.style as Record<string, string> | undefined;
  const raw = style?.[prop];
  return raw ? Number.parseInt(raw, 10) : 0;
}

function readDurationMs(node: TestHastNode, prop = '--sd-duration'): number {
  const style = node.properties?.style as Record<string, string> | undefined;
  const raw = style?.[prop];
  return raw ? Number.parseInt(raw, 10) : 0;
}

describe('BUG 0122 · 流式高斯模糊行内胶囊、verdor-ref 与列表标点同步揭示', () => {
  const config = {
    animation: 'blurIn' as const,
    durationMs: 220,
    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
    staggerMs: 16,
    maxBacklogMs: 400,
  };

  it('行内 <code>、<a> 与 <verdor-ref> 整体原子同步 blurIn，按全局波纹单调递增且不拆内部文字', () => {
    let fakeNow = 1000;
    const timeline = createStreamBlurTimeline(() => fakeNow);
    const plugin = createBlockStreamBlurPlugin(() => config, timeline)();

    const makeTree = (): TestHastNode => ({
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: {},
          children: [
            { type: 'text', value: '调用 ' },
            {
              type: 'element',
              tagName: 'code',
              properties: {},
              children: [{ type: 'text', value: 'startAsyncReopen' }],
            },
            { type: 'text', value: ' 并查看 ' },
            {
              type: 'element',
              tagName: 'a',
              properties: { href: 'src/app.ts' },
              children: [{ type: 'text', value: 'app.ts' }],
            },
            { type: 'text', value: ' 与 ' },
            {
              type: 'element',
              tagName: 'verdor-ref',
              properties: { 'data-key': 'file:src/main.ts', 'data-label': 'main.ts' },
              children: [],
            },
            { type: 'text', value: ' 完成' },
          ],
        },
      ],
    });

    const tree1 = makeTree();
    plugin(tree1);
    const pChildren = tree1.children![0]!.children!;

    const firstTextSpan = pChildren[0]!;
    const codeEl = pChildren.find((n) => n.tagName === 'code')!;
    const linkEl = pChildren.find((n) => n.tagName === 'a')!;
    const refEl = pChildren.find((n) => n.tagName === 'verdor-ref')!;
    const trailingTextSpan = pChildren[pChildren.length - 1]!;

    expect(codeEl.properties?.['data-sd-animate']).toBe(true);
    expect(linkEl.properties?.['data-sd-animate']).toBe(true);
    expect(refEl.properties?.['data-sd-animate']).toBe(true);

    // 原子容器内部不再拆分出延迟 span，杜绝空灰壳抢跑
    expect(codeEl.children).toEqual([{ type: 'text', value: 'startAsyncReopen' }]);
    expect(linkEl.children).toEqual([{ type: 'text', value: 'app.ts' }]);

    // 延迟严格跟随波纹顺序单调递增，且 <verdor-ref> 后的正文不撞 key
    const d0 = readDelayMs(firstTextSpan);
    const dCode = readDelayMs(codeEl);
    const dLink = readDelayMs(linkEl);
    const dRef = readDelayMs(refEl);
    const dTrail = readDelayMs(trailingTextSpan);
    expect(dCode).toBeGreaterThan(d0);
    expect(dLink).toBeGreaterThan(dCode);
    expect(dRef).toBeGreaterThan(dLink);
    expect(dTrail).toBeGreaterThan(dRef);

    // 落定窗口结束后所有节点归 0ms 静默态，不重播
    fakeNow = 2000;
    const tree2 = makeTree();
    plugin(tree2);
    const p2 = tree2.children![0]!.children!;
    expect(readDurationMs(p2.find((n) => n.tagName === 'code')!)).toBe(0);
    expect(readDurationMs(p2.find((n) => n.tagName === 'a')!)).toBe(0);
    expect(readDurationMs(p2.find((n) => n.tagName === 'verdor-ref')!)).toBe(0);
  });

  it('超长行内 <code>（>48 字）外层随首词元同步 fadeIn 显现，内部词元继续逐词 blurIn', () => {
    const timeline = createStreamBlurTimeline(() => 1000);
    const plugin = createBlockStreamBlurPlugin(() => config, timeline)();

    const longIdentifier =
      'very_long_streaming_identifier_segment_one_two_three_four_five_six_seven';
    const tree: TestHastNode = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: {},
          children: [
            { type: 'text', value: '前缀' },
            {
              type: 'element',
              tagName: 'code',
              properties: {},
              children: [{ type: 'text', value: longIdentifier }],
            },
          ],
        },
      ],
    };

    plugin(tree);
    const codeEl = tree.children![0]!.children!.find((n) => n.tagName === 'code')!;
    const codeStyle = codeEl.properties?.style as Record<string, string>;
    const firstInnerSpan = codeEl.children![0]!;

    expect(codeEl.properties?.['data-sd-animate']).toBe(true);
    expect(codeStyle['--sd-animation']).toBe('sd-fadeIn');
    expect(readDelayMs(codeEl)).toBe(readDelayMs(firstInnerSpan));
    expect(readDelayMs(codeEl)).toBeGreaterThan(0);
    expect(firstInnerSpan.tagName).toBe('span');
  });

  it('嵌套列表项 <li>::marker 与任务复选框严格对齐本项首词元节拍，落定后归 0ms', () => {
    let fakeNow = 1000;
    const timeline = createStreamBlurTimeline(() => fakeNow);
    const plugin = createBlockStreamBlurPlugin(() => config, timeline)();

    const makeListTree = (): TestHastNode => ({
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'ul',
          properties: {},
          children: [
            {
              type: 'element',
              tagName: 'li',
              properties: {},
              children: [
                { type: 'text', value: '父项一' },
                {
                  type: 'element',
                  tagName: 'ul',
                  properties: {},
                  children: [
                    {
                      type: 'element',
                      tagName: 'li',
                      properties: {},
                      children: [
                        {
                          type: 'element',
                          tagName: 'code',
                          properties: {},
                          children: [{ type: 'text', value: 'EnsureHarness' }],
                        },
                        { type: 'text', value: ' 说明' },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              type: 'element',
              tagName: 'li',
              properties: { className: ['task-list-item'] },
              children: [
                { type: 'element', tagName: 'input', properties: { type: 'checkbox' }, children: [] },
                { type: 'text', value: '任务项二' },
              ],
            },
          ],
        },
      ],
    });

    const tree1 = makeListTree();
    plugin(tree1);
    const topUl = tree1.children![0]!;
    const li1 = topUl.children![0]!;
    const nestedLi = li1.children!.find((n) => n.tagName === 'ul')!.children![0]!;
    const nestedCode = nestedLi.children!.find((n) => n.tagName === 'code')!;
    const li2 = topUl.children![1]!;
    const checkbox = li2.children!.find((n) => n.tagName === 'input')!;

    expect(li1.properties?.['data-sd-animate-marker']).toBe(true);
    expect(readDelayMs(li1, '--sd-marker-delay')).toBe(0);
    expect(readDurationMs(li1, '--sd-marker-duration')).toBe(220);

    // 嵌套子项以 `EnsureHarness` 开头，其 marker 延迟必须严格等于该行内代码胶囊延迟
    expect(nestedLi.properties?.['data-sd-animate-marker']).toBe(true);
    expect(readDelayMs(nestedLi, '--sd-marker-delay')).toBe(readDelayMs(nestedCode));
    expect(readDelayMs(nestedLi, '--sd-marker-delay')).toBeGreaterThan(
      readDelayMs(li1, '--sd-marker-delay'),
    );

    // 任务复选框同步任务项首字延迟
    expect(checkbox.properties?.['data-sd-animate']).toBe(true);
    expect(readDelayMs(checkbox)).toBe(readDelayMs(li2, '--sd-marker-delay'));
    expect(readDelayMs(li2, '--sd-marker-delay')).toBeGreaterThan(
      readDelayMs(nestedLi, '--sd-marker-delay'),
    );

    // 落定后 marker 时长与延迟归零
    fakeNow = 2000;
    const tree2 = makeListTree();
    plugin(tree2);
    const settledLi1 = tree2.children![0]!.children![0]!;
    expect(readDurationMs(settledLi1, '--sd-marker-duration')).toBe(0);
    expect(readDelayMs(settledLi1, '--sd-marker-delay')).toBe(0);
  });

  it('VerdorMarkdown 流式输出将 data-sd-animate / data-sd-animate-marker 完整透传至 DOM，静态态零残留', () => {
    useUiStore.setState({
      resolvedMotionMode: 'full',
      markdownStreamingStyle: 'smooth',
      renderFrameRateMode: 'native',
    });

    const md = [
      '- 先看 `startAsyncReopen` 与 [session.store.ts](src/renderer/stores/session.store.ts)',
      '  - 子项 `ACCEPTED` 状态说明',
    ].join('\n');

    const streamingHtml = renderToStaticMarkup(
      <VerdorMarkdown profile="chat-prose" content={md} isStreaming />,
    );

    expect(streamingHtml).toContain('data-sd-animate-marker="true"');
    expect(streamingHtml).toContain('--sd-marker-delay:');
    // 行内代码外层直接带 data-sd-animate，且文字本身原样留在 code 内无多余内层 span
    expect(streamingHtml).toMatch(
      /<code[^>]*data-streamdown="inline-code"[^>]*data-sd-animate="true"[^>]*>startAsyncReopen<\/code>/,
    );
    // 文件链接触发器外层携带 data-sd-animate 与 --sd-delay
    expect(streamingHtml).toMatch(
      /<a[^>]*data-sd-animate="true"[^>]*--sd-delay:/,
    );

    const staticHtml = renderToStaticMarkup(
      <VerdorMarkdown profile="chat-prose" content={md} isStreaming={false} />,
    );
    expect(staticHtml).not.toContain('data-sd-animate');
    expect(staticHtml).not.toContain('data-sd-animate-marker');
  });

  it('流式未闭合文件链接直接预判为同尺 InlineLabel 骨架，消除右括号到达时的蓝字下划线跳变', () => {
    const fileIncompleteHtml = renderToStaticMarkup(
      <SmartThreadLink
        href="streamdown:incomplete-link"
        data-sd-animate="true"
        style={{ '--sd-delay': '32ms' } as React.CSSProperties}
      >
        streamBlurPlugin.ts
      </SmartThreadLink>,
    );
    expect(fileIncompleteHtml).toContain('data-slot="incomplete-thread-link"');
    expect(fileIncompleteHtml).toContain('data-predicted-label="true"');
    expect(fileIncompleteHtml).toContain('data-slot="inline-label"');
    expect(fileIncompleteHtml).toContain('data-sd-animate="true"');

    const genericIncompleteHtml = renderToStaticMarkup(
      <SmartThreadLink href="streamdown:incomplete-link">
        查看说明文档
      </SmartThreadLink>,
    );
    expect(genericIncompleteHtml).toContain('data-slot="incomplete-thread-link"');
    expect(genericIncompleteHtml).not.toContain('data-predicted-label="true"');
  });
});

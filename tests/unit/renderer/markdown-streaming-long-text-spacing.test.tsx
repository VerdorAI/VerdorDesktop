import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VerdorMarkdown } from '@/components/markdown';

function buildUltraLongStreamingMarkdown(blockCount: number): string {
  const paragraphs: string[] = [];
  for (let i = 1; i <= blockCount; i += 1) {
    paragraphs.push(
      `第 ${i} 段详细调研结论：这是 SubSession / SubAgent 正在流式输出的超长分析正文内容，用于触发超过 60 块的延迟块封装路径并验证垂直间距一致性。`,
    );
  }
  return paragraphs.join('\n\n');
}

describe('流式超长文本（SubSession / SubAgent 切入）块间距一致性回归', () => {
  it('Streamdown 根容器必须以 space-y-0 覆盖默认 space-y-4，超 60 块流式输出不叠加 16px 壳体间距', () => {
    const ultraLongMd = buildUltraLongStreamingMarkdown(72);
    expect(ultraLongMd.length).toBeGreaterThan(2400);

    const streamingHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: ultraLongMd,
        isStreaming: true,
      }),
    );

    expect(streamingHtml).toContain('verdor-md-block-deferred');
    expect(streamingHtml).toContain('space-y-0');
    expect(streamingHtml).not.toContain('space-y-4');

    const staticHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: ultraLongMd,
        isStreaming: false,
      }),
    );

    expect(staticHtml).toContain('space-y-0');
    expect(staticHtml).not.toContain('space-y-4');
    expect(staticHtml).not.toContain('verdor-md-block-deferred');
  });

  it('markdown.css 对 .verdor-md-block-deferred 强制清零壳体外边距、收紧离屏估高并消除 BFC 双倍底边距', () => {
    const cssPath = path.resolve(__dirname, '../../../src/renderer/styles/markdown.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    const deferredBlockRule = css.match(/\.verdor-markdown\s+\.verdor-md-block-deferred\s*\{[^}]*\}/);
    expect(deferredBlockRule).not.toBeNull();
    expect(deferredBlockRule![0]).toContain('content-visibility: auto;');
    expect(deferredBlockRule![0]).toContain('margin: 0;');
    expect(deferredBlockRule![0]).toContain('contain-intrinsic-size: auto 40px;');
    expect(deferredBlockRule![0]).not.toContain('120px');

    expect(css).toMatch(
      /\.verdor-markdown\s+\.verdor-md-block-deferred\s*>\s*:last-child[\s\S]*?margin-bottom:\s*0;/,
    );
  });
});

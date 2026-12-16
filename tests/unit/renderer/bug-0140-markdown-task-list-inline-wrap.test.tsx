import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VerdorMarkdown } from '@/components/markdown';

const MARKDOWN_CSS_PATH = resolve(process.cwd(), 'src/renderer/styles/markdown.css');

function extractCssRuleBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
}

describe('BUG 0140 · Markdown 任务列表行内富文本连续排版（禁止分列换行）', () => {
  it('markdown.css 对 li.task-list-item 使用块级悬挂缩进与绝对定位复选框，严禁 display: flex', () => {
    const css = readFileSync(MARKDOWN_CSS_PATH, 'utf8');
    const liRule = extractCssRuleBlock(css, '.verdor-markdown li.task-list-item');

    expect(liRule).toContain('display: block');
    expect(liRule).toContain('position: relative');
    expect(liRule).toContain('padding-inline-start:');
    expect(liRule).not.toMatch(/display:\s*(inline-)?(flex|grid)/);
    expect(liRule).not.toMatch(/white-space:\s*nowrap/);
    expect(liRule).not.toMatch(/overflow-x:\s*(auto|scroll|hidden)/);

    // 复选框规则同时覆盖紧密列表与宽松列表（p:first-child），并绝对定位在悬挂缩进槽内
    expect(css).toContain('.verdor-markdown li.task-list-item > input[type="checkbox"]');
    expect(css).toContain(
      '.verdor-markdown li.task-list-item > p:first-child > input[type="checkbox"]',
    );
    expect(css).toContain('position: absolute');
    expect(css).toContain('inset-inline-start: 0');
    expect(css).toContain(
      '.verdor-markdown li.task-list-item:has(> p:first-child > input[type="checkbox"]:checked)',
    );
  });

  it('VerdorMarkdown 正确渲染未勾选、已勾选、纯文本及含加粗/斜体/代码/链接的任务项', () => {
    const sample = [
      '- [ ] 文件名、目录名和相对路径均可匹配。**目录本身可独立命中**，即使没有同名子文件或目录为空，也能找到并定位。点击目录可以展开、收起和浏览子项，点击文件打开对应文件。',
      '- [x] 已完成任务含 *斜体*、`code` 与 [文档](https://verdor.dev) 连续排版。',
      '- [ ] 纯文本任务项保持一致悬挂缩进。',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        content: sample,
        profile: 'file-reader',
      }),
    );

    expect(html).toContain('contains-task-list');
    expect(html).toContain('task-list-item');
    expect(html).toContain('data-streamdown="strong"');
    expect(html).toContain('目录本身可独立命中');
    expect(html).toContain('<em');
    expect(html).toContain('<code');
    expect(html).toContain('https://verdor.dev');
    // 未勾选与已勾选复选框共存
    expect(html).toMatch(/type="checkbox"/);
    expect(html).toMatch(/type="checkbox"[^>]*checked|checked[^>]*type="checkbox"/);

    // 按源码顺序验证文本在 HTML 中连续出现，无顺序错乱
    const idxBefore = html.indexOf('文件名、目录名和相对路径均可匹配。');
    const idxStrong = html.indexOf('目录本身可独立命中');
    const idxAfter = html.indexOf('点击文件打开对应文件。');
    expect(idxBefore).toBeGreaterThan(-1);
    expect(idxStrong).toBeGreaterThan(idxBefore);
    expect(idxAfter).toBeGreaterThan(idxStrong);
  });
});

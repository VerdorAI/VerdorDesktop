import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssistantProse } from '@/features/chat-timeline/AssistantProse';

describe('Streamdown Markdown rendering & plugin configuration', () => {
  it('renders CJK emphasis, GFM tables with Chinese controls, task lists, and KaTeX math', () => {
    const md = [
      '# 幽篁排版验证',
      '',
      '**中文加粗：**紧接正文测试，以及 ~~删除线~~ 与 `行内代码`。',
      '',
      '- [x] 已启用 CJK 与 Math 插件',
      '- [ ] 待验证流式表格控件',
      '',
      '| 模块 | 状态 |',
      '| --- | --- |',
      '| Streamdown | 已接全 |',
      '',
      '$$',
      'E = mc^2',
      '$$',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(AssistantProse, { text: md, isStreaming: false }),
    );

    expect(html).toContain('verdor-markdown');
    expect(html).toContain('data-streamdown="heading-1"');
    expect(html).toContain('data-streamdown="strong"');
    expect(html).toContain('中文加粗：');
    expect(html).toContain('data-streamdown="inline-code"');
    expect(html).toContain('contains-task-list');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('data-streamdown="table-wrapper"');
    expect(html).toContain('title="复制表格"');
    expect(html).toContain('title="导出表格"');
    expect(html).toContain('title="全屏查看"');
    expect(html).toContain('class="katex"');
  });
});

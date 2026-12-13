import { describe, expect, it } from 'vitest';
import { draftMarkdownSpans, highlightDraftMarkdown } from '@/features/composer/draftMarkdown';
import { serializeEditorToMarkup } from '@/features/composer/InlineRichEditor';

function styles(source: string) {
  return draftMarkdownSpans(source).map(({ style, start, end }) => [style, source.slice(start, end)]);
}

describe('0070 · 输入框正文 Markdown', () => {
  it('识别中文标题、列表、强调、删除线和引用，保护转义与标识符', () => {
    expect(styles('## 中文🙂\n- [x] **粗体**\n1. _强调_ ~~删~~\n> 引用\nfoo_bar_baz \\*原文*')).toEqual([
      ['heading', '## 中文🙂'], ['marker', '##'], ['marker', '- [x]'], ['strong', '**粗体**'],
      ['marker', '1.'], ['emphasis', '_强调_'], ['strike', '~~删~~'], ['quote', '> 引用'], ['marker', '>'],
    ]);
  });

  it('行内代码、未闭合围栏、不同长度围栏均隔离 Markdown 标记', () => {
    expect(styles('``a`**b**``\n````ts\n```\n# 不是标题\n````\n**正文**\n~~~\n- a')).toEqual([
      ['code', '``a`**b**``'], ['block', '````ts'], ['block', '```'], ['block', '# 不是标题'],
      ['block', '````'], ['strong', '**正文**'], ['block', '~~~'], ['block', '- a'],
    ]);
    expect(styles('**删除末尾*')).toEqual([]);
  });

  it('粘贴的空段落和恢复的末尾换行不丢失，芯片显示名不写回原文', () => {
    const br = { nodeType: 1, tagName: 'BR', dataset: {} };
    const block = (...childNodes: unknown[]) => ({ nodeType: 1, tagName: 'DIV', dataset: {}, childNodes });
    const chip = { nodeType: 1, dataset: { refKey: 'file:a', refLabel: 'a', draftToken: '{{ref:file:a}}' } };
    const editor = { childNodes: [
      block({ nodeType: 3, textContent: '# 标题' }), block(br),
      block(chip, { ...br, dataset: { draftBreak: 'true' } }),
    ] } as unknown as HTMLElement;
    expect(serializeEditorToMarkup(editor)).toBe('# 标题\n\n{{ref:file:a}}\n');
  });

  it('跨文本节点与芯片只读绘制，重新输入、清空和卸载不影响其他实例', () => {
    const highlights = new Map<string, Set<StaticRangeInit>>();
    const defaultView = {
      CSS: { highlights }, Highlight: Set,
      StaticRange: class { constructor(init: StaticRangeInit) { Object.assign(this, init); } },
    };
    const text = (textContent: string) => ({ nodeType: 3, textContent });
    const left = text('🙂**中');
    const right = text('文**');
    const chip = { nodeType: 1, dataset: { refKey: 'file:a', refLabel: '**a**' } };
    const editor = {
      ownerDocument: { defaultView },
      childNodes: [left, chip, right, { nodeType: 1, dataset: {}, tagName: 'BR' }, text('# 标题')],
    } as unknown as HTMLElement;
    const clear = highlightDraftMarkdown(editor);
    expect([...highlights.get('composer-md-strong')!]).toEqual([
      { startContainer: left, endContainer: left, startOffset: 2, endOffset: 5 },
      { startContainer: right, endContainer: right, startOffset: 0, endOffset: 3 },
    ]);
    expect(serializeEditorToMarkup(editor)).toBe('🙂**中{{ref:file:a|**a**}}文**\n# 标题');
    right.textContent = '文';
    const clearOther = highlightDraftMarkdown(editor);
    clear();
    expect(highlights.has('composer-md-strong')).toBe(false);
    expect(highlights.get('composer-md-heading')?.size).toBe(1);
    clearOther();
    expect(highlights.size).toBe(0);
  });
});

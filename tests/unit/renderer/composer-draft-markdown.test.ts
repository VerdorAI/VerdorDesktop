import { describe, expect, it } from 'vitest';
import { draftMarkdownSpans, highlightDraftMarkdown } from '@/features/composer/draftMarkdown';
import {
  bindPlainAtMentionsToMarkup,
  resolveAtMentionTarget,
} from '@/features/composer/composerTriggers';
import { renderMarkupIntoEditor, serializeEditorToMarkup } from '@/features/composer/InlineRichEditor';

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

  it('支持链接与水平分割线着色，并保护行内代码中的链接原文', () => {
    expect(styles('查看 [文档](https://verdor.dev) 与 `[忽略](https://a.test)`\n---')).toEqual([
      ['code', '`[忽略](https://a.test)`'],
      ['link', '[文档]'],
      ['link-meta', '(https://verdor.dev)'],
      ['hr', '---'],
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

  it('自动绑定明确 @ 文件/目录/图片/会话为 Label 芯片，且不误伤邮箱、npm scope 与代码块', () => {
    expect(resolveAtMentionTarget('src/App.tsx')).toEqual({
      targetKey: 'file:src/App.tsx',
      displayName: 'App.tsx',
    });
    expect(resolveAtMentionTarget('src/renderer/')).toEqual({
      targetKey: 'folder:src/renderer/',
      displayName: 'renderer',
    });
    expect(resolveAtMentionTarget('assets/logo.png')).toEqual({
      targetKey: 'img:assets/logo.png',
      displayName: 'logo.png',
    });
    expect(resolveAtMentionTarget('base-ui/react')).toBeNull();
    expect(resolveAtMentionTarget('scripts/deploy', new Set(['scripts/deploy']))).toEqual({
      targetKey: 'file:scripts/deploy',
      displayName: 'deploy',
    });

    const bound = bindPlainAtMentionsToMarkup(
      '请检查 @src/App.tsx，以及 @docs/ 和 @assets/logo.png。不要改 user@example.com、@base-ui/react 或 `@src/ignored.ts`',
    );
    expect(bound).toBe(
      '请检查 {{ref:file:src/App.tsx|App.tsx}}，以及 {{ref:folder:docs/|docs}} 和 {{ref:img:assets/logo.png|logo.png}}。不要改 user@example.com、@base-ui/react 或 `@src/ignored.ts`',
    );
  });

  it('renderMarkupIntoEditor 回填含 @文件路径 的草稿时直接构建原子 Label 芯片', () => {
    const createNode = (tagName: string) => {
      const el: Record<string, unknown> = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        className: '',
        contentEditable: '',
        dataset: {} as Record<string, string>,
        childNodes: [] as unknown[],
        setAttribute() {},
        appendChild(child: unknown) {
          (this.childNodes as unknown[]).push(child);
          return child;
        },
      };
      return el;
    };
    const fakeDoc = {
      createElement: (tag: string) => createNode(tag),
      createTextNode: (textContent: string) => ({ nodeType: 3, textContent }),
    };
    const editor = createNode('div');
    editor.ownerDocument = fakeDoc;
    Object.defineProperty(editor, 'innerHTML', {
      set() {
        editor.childNodes = [];
      },
      get() {
        return '';
      },
    });

    renderMarkupIntoEditor(editor as unknown as HTMLElement, '修改 @src/App.tsx 后验证');
    expect(serializeEditorToMarkup(editor as unknown as HTMLElement)).toBe(
      '修改 {{ref:file:src/App.tsx|App.tsx}} 后验证',
    );
  });
});

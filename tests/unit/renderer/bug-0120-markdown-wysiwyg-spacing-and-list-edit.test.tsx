import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  MarkdownWysiwygEditor,
  assembleListItemsToRaw,
  buildListSlicePreviewMarkdown,
  detectEditingBlockVisualMeta,
  detectListStyle,
  parseMarkdownToBlocks,
  replaceBlockRawInDoc,
  replaceListItemInRaw,
  splitListBlockIntoTopItems,
} from '@/components/markdown-editor';

const MARKDOWN_CSS_PATH = path.resolve(
  __dirname,
  '../../../src/renderer/styles/markdown.css',
);

describe('BUG 0120 · Markdown 所见即所得块外壳空白收口、阅读/编辑几何对齐与列表单项原位编辑', () => {
  it('splitListBlockIntoTopItems 支持多级嵌套有序/无序/任务与松散列表，且往返重组 100% 字节保真', () => {
    const nestedOrdered = [
      '1. **改为真正悬浮顶部弹出**：',
      '   - 第一条二级子项',
      '   - 第二条二级子项',
      '     ```ts',
      '     const a = 1;',
      '     ```',
      '2. **锁定底层滚动**：',
      '   - 禁止滚轮与触控穿透',
      '',
      '3. **磨砂玻璃质感**：',
      '   - 兼容双主题高对比度',
    ].join('\n');

    const items = splitListBlockIntoTopItems(nestedOrdered);
    expect(items).toHaveLength(3);
    expect(items[0]?.listStyle).toBe('ordered');
    expect(items[0]?.displayNumber).toBe(1);
    expect(items[0]?.raw).toContain('const a = 1;');
    expect(items[1]?.displayNumber).toBe(2);
    expect(items[1]?.separatorAfter).toBe('\n\n');
    expect(items[2]?.displayNumber).toBe(3);
    expect(items[2]?.separatorAfter).toBe('');

    // 100% 逐字节往返无损
    expect(assembleListItemsToRaw(items)).toBe(nestedOrdered);

    // 未改动提交严格等于原文，不产生任何多余 Diff
    expect(replaceListItemInRaw(nestedOrdered, 1, items[1]!.raw)).toBe(nestedOrdered);

    // 仅改动第 2 项时，第 1 项与第 3 项（及空行分隔符）逐字节原样保留
    const updated = replaceListItemInRaw(
      nestedOrdered,
      1,
      '2. **锁定底层滚动（已确认）**：\n   - 禁止滚轮与触控穿透',
    );
    expect(updated).toContain(items[0]!.raw);
    expect(updated).toContain('2. **锁定底层滚动（已确认）**：');
    expect(updated).toContain(`\n\n${items[2]!.raw}`);

    // 清空第 2 项时安全移除并保留其余项
    const removed = replaceListItemInRaw(nestedOrdered, 1, '   ');
    expect(splitListBlockIntoTopItems(removed)).toHaveLength(2);
    expect(removed).not.toContain('锁定底层滚动');
  });

  it('有序列表同序号写法（1. / 1. / 1.）切片预览自动校准后续起始序号而不污染原文', () => {
    const sameNumberList = ['1. 第一项', '1. 第二项', '1. 第三项', '1. 第四项'].join('\n');
    const items = splitListBlockIntoTopItems(sameNumberList);
    expect(items.map((it) => it.displayNumber)).toEqual([1, 2, 3, 4]);

    // 模拟正在编辑第 2 项（索引 1），后续兄弟片段预览应从 3. 开始
    const afterPreview = buildListSlicePreviewMarkdown(items.slice(2));
    expect(afterPreview.startsWith('3. 第三项')).toBe(true);
    // 原始源码保持逐字节未变
    expect(assembleListItemsToRaw(items)).toBe(sameNumberList);
  });

  it('detectListStyle 与 detectEditingBlockVisualMeta 准确区分有序/无序/任务列表子类型', () => {
    expect(detectListStyle('1. 有序条目')).toBe('ordered');
    expect(detectListStyle('2) 括号有序条目')).toBe('ordered');
    expect(detectListStyle('- 无序条目')).toBe('unordered');
    expect(detectListStyle('- [x] 已完成任务')).toBe('task');
    expect(detectListStyle('- [ ] 待办任务')).toBe('task');

    expect(detectEditingBlockVisualMeta('1. 建议修复方向\n   - 子项', 'list')).toEqual({
      kind: 'list',
      listStyle: 'ordered',
    });
    expect(detectEditingBlockVisualMeta('- 普通列表', 'list')).toEqual({
      kind: 'list',
      listStyle: 'unordered',
    });
    expect(detectEditingBlockVisualMeta('- [ ] 核验双主题', 'list')).toEqual({
      kind: 'list',
      listStyle: 'task',
    });
  });

  it('markdown.css 穿透 Streamdown 包裹层清零首尾外边距并 1:1 对齐列表与引用块编辑态几何', () => {
    const css = fs.readFileSync(MARKDOWN_CSS_PATH, 'utf8');

    // 1. 穿透匿名包裹 div 清零块内首尾元素 margin，且遇到 data-slot / data-streamdown 语义根即止
    expect(css).toContain(
      '[data-verdor-md-body] > div:not([data-slot]):not([data-streamdown]):first-child > :first-child',
    );
    expect(css).toContain(
      '[data-verdor-md-body] > div:not([data-slot]):not([data-streamdown]):last-child > :last-child',
    );

    // 2. 块外壳统一控制块间韵律（标题层级 / 引出段落紧跟列表 / 分割线节制留白）
    expect(css).toContain('[data-block-kind="paragraph"] + .verdor-md-block-shell[data-block-kind="list"]');
    expect(css).toContain('[data-block-kind="heading"][data-heading-level="2"]');
    expect(css).toContain('.verdor-md-block-shell[data-block-kind="hr"]');

    // 3. 列表编辑态缩进与项呼吸距规则完整存在
    expect(css).toContain('.verdor-md-edit-surface[data-edit-kind="list"]');
    expect(css).toContain('[data-edit-kind="list"][data-list-style="ordered"]');
    expect(css).toContain('[data-edit-kind="list"][data-list-style="unordered"]');
    expect(css).toContain('[data-edit-kind="list"][data-list-style="task"]');
    expect(css).toContain('.verdor-md-list-item-editing');

    // 4. blockquote / alert 编辑态 padding 与渲染态 0.72em 1.05em（editorial 0.82em 1.18em）1:1 一致
    const editQuoteStart = css.indexOf('.verdor-md-edit-surface[data-edit-kind="blockquote"]');
    expect(editQuoteStart).toBeGreaterThan(-1);
    const editQuoteSection = css.slice(editQuoteStart, editQuoteStart + 800);
    expect(editQuoteSection).toContain('padding: 0.72em 1.05em;');
    expect(editQuoteSection).toContain('padding: 0.82em 1.18em;');
  });

  it('MarkdownWysiwygEditor 渲染含标题、分割线与多级列表的文档零 onChange 且块替换保持原文无损', () => {
    const sample = [
      '## 建议修复方向',
      '',
      '---',
      '',
      '以下为执行步骤：',
      '',
      '1. **第一步**：',
      '   - 子步骤 A',
      '   - 子步骤 B',
      '2. **第二步**：',
      '   - 子步骤 C',
      '',
    ].join('\n');

    const onChangeSpy = vi.fn();
    const html = renderToStaticMarkup(
      <MarkdownWysiwygEditor
        value={sample}
        filePath="docs/spec.md"
        workspaceRoot="/repo/demo"
        preset="crisp"
        scale="md"
        comments={[]}
        onChange={onChangeSpy}
        onSave={() => {}}
        onAddComment={() => {}}
        onRemoveComment={() => {}}
      />,
    );

    expect(html).toContain('data-block-kind="heading"');
    expect(html).toContain('data-heading-level="2"');
    expect(html).toContain('data-block-kind="hr"');
    expect(html).toContain('data-block-kind="list"');
    expect(onChangeSpy).not.toHaveBeenCalled();

    // 未修改列表项重组回整篇文档严格逐字节相等
    const doc = parseMarkdownToBlocks(sample);
    const listBlock = doc.blocks.find((b) => b.kind === 'list')!;
    const items = splitListBlockIntoTopItems(listBlock.raw);
    const noopListRaw = replaceListItemInRaw(listBlock.raw, 0, items[0]!.raw);
    expect(replaceBlockRawInDoc(doc, listBlock.blockIndex, noopListRaw)).toBe(sample);
  });
});

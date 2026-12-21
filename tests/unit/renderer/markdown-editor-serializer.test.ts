import { describe, expect, it } from 'vitest';
import {
  computeBlockTextHash,
  extractHeadingsFromDoc,
  matchCommentsToBlocks,
  parseMarkdownToEditorDoc,
  serializeEditorDocToMarkdown,
} from '@/components/markdown-editor/serializer';

describe('markdown-editor serializer (design/0055 / plan/0056)', () => {
  it('无损往返 Frontmatter、GFM 5 类 Alerts、代码块 meta、表格、数学公式（含 $100 金额保护）与工作区图片', () => {
    const sample = [
      '---',
      '# 保留注释',
      'title: 幽篁架构设计',
      'status: rfc',
      'tags: [desktop, markdown]',
      '---',
      '',
      '# 总体概览',
      '',
      '单价为 $100 或 $50-$80，环境变量 $HOME 不应被误判为公式，而行内公式 $E = mc^2$ 应正确识别。',
      '',
      '> [!WARNING] 关键注意事项',
      '> 请勿在渲染态注入任何 HTML 注释。',
      '',
      '```ts title="demo.ts" startLine=10',
      'const cost = 100;',
      '```',
      '',
      '$$',
      '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
      '$$',
      '',
      '| 模块 | 状态 |',
      '| :--- | ---: |',
      '| 编辑器 | 完成 |',
      '',
      '- [x] 支持任务列表',
      '- [ ] 支持段落评论',
      '',
      '![示意图](./assets/flow.png)',
      '',
    ].join('\n');

    const parsed = parseMarkdownToEditorDoc(sample);
    expect(parsed.frontmatter).not.toBeNull();
    expect(parsed.frontmatter?.entries.map((e) => e.key)).toEqual(['title', 'status', 'tags']);
    expect(parsed.headings).toEqual([{ id: '总体概览', level: 1, text: '总体概览' }]);

    // 检查段落里的 $100/$HOME 没被误判成 verdorInlineMath，而 E = mc^2 被识别为 verdorInlineMath
    const paraNode = parsed.doc.content?.[1];
    expect(paraNode?.type).toBe('paragraph');
    const inlineMaths = (paraNode?.content ?? []).filter((n) => n.type === 'verdorInlineMath');
    expect(inlineMaths).toHaveLength(1);
    expect(inlineMaths[0]?.attrs?.latex).toBe('E = mc^2');

    const alertNode = parsed.doc.content?.[2];
    expect(alertNode?.type).toBe('verdorAlert');
    expect(alertNode?.attrs?.kind).toBe('warning');
    expect(alertNode?.attrs?.title).toBe('关键注意事项');

    const roundTrip = serializeEditorDocToMarkdown(parsed.doc, parsed.frontmatter, {
      trailingNewline: parsed.trailingNewline,
      lineEnding: parsed.lineEnding,
    });
    expect(roundTrip).toBe(sample);
  });

  it('T21: 编辑相邻段落时，复杂 MDX/HTML 原始块与未修改块字节级原样保真', () => {
    const rawMdx = [
      'import { Callout } from "./Callout";',
      '',
      '<Callout tone="amber" data-id={42}>',
      '  <CustomWidget prop="keep-exact" />',
      '</Callout>',
      '',
      '第一段正文内容。',
      '',
      '* 保留星号无序列表',
      '* 第二项',
      '',
    ].join('\n');

    const parsed = parseMarkdownToEditorDoc(rawMdx);
    expect(parsed.doc.content?.[0]?.type).toBe('verdorRawBlock');
    expect(parsed.doc.content?.[1]?.type).toBe('verdorRawBlock');
    expect(parsed.doc.content?.[2]?.type).toBe('paragraph');

    // 仅修改第 3 个顶级块（第一段正文内容），其余 MDX 与星号列表未触碰
    const editedDoc = {
      ...parsed.doc,
      content: (parsed.doc.content ?? []).map((node, idx) =>
        idx === 2
          ? {
              ...node,
              content: [{ type: 'text', text: '第一段正文已修改。' }],
            }
          : node,
      ),
    };

    const output = serializeEditorDocToMarkdown(editedDoc, parsed.frontmatter, {
      trailingNewline: parsed.trailingNewline,
    });

    expect(output).toContain('import { Callout } from "./Callout";');
    expect(output).toContain('<Callout tone="amber" data-id={42}>\n  <CustomWidget prop="keep-exact" />\n</Callout>');
    expect(output).toContain('* 保留星号无序列表\n* 第二项');
    expect(output).toContain('第一段正文已修改。');
  });

  it('按 blockTextHash / quoteText 在上方插入段落后自动防漂移重匹配，整段删除后归入 orphaned', () => {
    const v1 = '# 标题\n\n第一段文字。\n\n需要审阅的目标段落。\n';
    const parsedV1 = parseMarkdownToEditorDoc(v1);
    const targetBlockV1 = parsedV1.topBlocks[2]!;
    expect(targetBlockV1.blockIndex).toBe(3);

    const comment = {
      id: 'c1',
      workspaceRoot: '/repo',
      filePath: 'README.md',
      startLine: targetBlockV1.approxStartLine,
      endLine: targetBlockV1.approxEndLine,
      comment: '这里表述可以更精炼',
      anchorKind: 'paragraph' as const,
      startBlock: 3,
      endBlock: 3,
      blockTextHash: computeBlockTextHash('需要审阅的目标段落。'),
      quoteText: '目标段落',
    };

    // 上方插入新段落，目标段落漂移至第 4 段
    const v2 = '# 标题\n\n新增前置说明。\n\n第一段文字。\n\n需要审阅的目标段落。\n';
    const parsedV2 = parseMarkdownToEditorDoc(v2);
    const matchedV2 = matchCommentsToBlocks([comment], parsedV2.topBlocks);
    expect(matchedV2.orphaned).toHaveLength(0);
    expect(matchedV2.byBlockIndex.get(4)?.[0]?.id).toBe('c1');

    // 目标段落被整段删除 -> 归入 orphaned（不丢底部队列）
    const v3 = '# 标题\n\n第一段文字。\n';
    const parsedV3 = parseMarkdownToEditorDoc(v3);
    const matchedV3 = matchCommentsToBlocks([comment], parsedV3.topBlocks);
    expect(matchedV3.byBlockIndex.size).toBe(0);
    expect(matchedV3.orphaned).toHaveLength(1);
    expect(extractHeadingsFromDoc(parsedV3.doc)).toHaveLength(1);
  });

  it('无损往返含对象数组、嵌套映射、块标量与 TOML +++ 的复杂 Frontmatter（BUG 0171）', () => {
    const complexYamlDoc = [
      '---',
      'title: 知识图谱卡片',
      'relations:',
      '  - type: related_to',
      '    target: docs/spec.md',
      'metadata:',
      '  version: 3',
      'description: |-',
      '  多行摘要第一行',
      '  多行摘要第二行',
      '---',
      '',
      '# 正文主标题',
      '',
      '第一段正文。',
      '',
    ].join('\n');

    const parsedYaml = parseMarkdownToEditorDoc(complexYamlDoc);
    expect(parsedYaml.frontmatter).not.toBeNull();
    expect(parsedYaml.frontmatter?.entries.map((e) => e.key)).toEqual([
      'title',
      'relations',
      'metadata',
      'description',
    ]);
    expect(parsedYaml.headings).toEqual([{ id: '正文主标题', level: 1, text: '正文主标题' }]);
    const yamlRoundTrip = serializeEditorDocToMarkdown(parsedYaml.doc, parsedYaml.frontmatter, {
      trailingNewline: parsedYaml.trailingNewline,
      lineEnding: parsedYaml.lineEnding,
    });
    expect(yamlRoundTrip).toBe(complexYamlDoc);

    const tomlDoc = [
      '+++',
      'title = "TOML 笔记"',
      'draft = false',
      '+++',
      '',
      '# TOML 标题',
      '',
    ].join('\n');
    const parsedToml = parseMarkdownToEditorDoc(tomlDoc);
    expect(parsedToml.frontmatter?.format).toBe('toml');
    expect(parsedToml.frontmatter?.entries.map((e) => e.key)).toEqual(['title', 'draft']);
    const tomlRoundTrip = serializeEditorDocToMarkdown(parsedToml.doc, parsedToml.frontmatter, {
      trailingNewline: parsedToml.trailingNewline,
      lineEnding: parsedToml.lineEnding,
    });
    expect(tomlRoundTrip).toBe(tomlDoc);
  });
});

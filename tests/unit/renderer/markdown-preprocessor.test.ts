import { describe, expect, it } from 'vitest';
import {
  VERDOR_FENCE_META_DELIMITER,
  decodeFenceMetaPayload,
  preprocessMarkdown,
  slugifyHeading,
} from '@/components/markdown/preprocessor';
import { getMarkdownProfileConfig } from '@/components/markdown/profiles';

describe('Markdown 预处理器（preprocessor）', () => {
  const fileReader = getMarkdownProfileConfig('file-reader');
  const chatProse = getMarkdownProfileConfig('chat-prose');
  const chatUser = getMarkdownProfileConfig('chat-user');

  it('无损剥离顶部合法 YAML Frontmatter，非法或未闭合时原样回退', () => {
    const valid = [
      '---',
      'title: 幽篁渲染架构',
      'status: rfc',
      'tags: [desktop, markdown]',
      'authors:',
      '  - xiao_lfeng',
      '  - verdor',
      '---',
      '',
      '# 正文标题',
    ].join('\n');

    const res = preprocessMarkdown(valid, fileReader);
    expect(res.meta.frontmatter).not.toBeNull();
    expect(res.meta.frontmatter?.entries).toEqual([
      { key: 'title', value: '幽篁渲染架构' },
      { key: 'status', value: 'rfc' },
      { key: 'tags', value: ['desktop', 'markdown'] },
      { key: 'authors', value: ['xiao_lfeng', 'verdor'] },
    ]);
    expect(res.markdown.trim()).toBe('# 正文标题');

    // 未闭合流式 Frontmatter 绝不吞字
    const unclosed = '---\ntitle: 流式草稿\nstatus: draft';
    const unclosedRes = preprocessMarkdown(unclosed, chatProse, { isStreaming: true });
    expect(unclosedRes.meta.frontmatter).toBeNull();
    expect(unclosedRes.markdown).toBe(unclosed);

    // 含普通非键值文本的横线区块不误判为 Frontmatter
    const nonYaml = '---\n这是一段普通文本不是 YAML\n---\n\n正文';
    const nonYamlRes = preprocessMarkdown(nonYaml, fileReader);
    expect(nonYamlRes.meta.frontmatter).toBeNull();
    expect(nonYamlRes.markdown).toContain('这是一段普通文本不是 YAML');

    // 仅含 Markdown 标题夹在两条分割线之间不得误判为注释空 Frontmatter 而吞掉标题
    const hrHeading = '---\n# 这是被分割线夹住的一级标题\n---\n\n正文';
    const hrHeadingRes = preprocessMarkdown(hrHeading, fileReader);
    expect(hrHeadingRes.meta.frontmatter).toBeNull();
    expect(hrHeadingRes.markdown).toContain('# 这是被分割线夹住的一级标题');
  });

  it('兼容对象数组、嵌套映射、多行块标量、零缩进列表、UTF-8 BOM、超过 40 行与 TOML +++（BUG 0171）', () => {
    const complexYaml = [
      '\uFEFF---  ',
      'id: doc-0171',
      'title: "知识库：复杂 Frontmatter 验证"',
      '作者: 筱锋',
      'tags:',
      '- desktop',
      '- hover-card',
      'relations:',
      '  - type: related_to',
      '    target: docs/design/0015.md',
      '    note: 悬浮预览设计',
      '  - type: supersedes',
      '    target: docs/design/0001.md',
      'metadata:',
      '  version: 2',
      '  owner:',
      '    team: core',
      'description: |',
      '  第一行说明文字',
      '  第二行保留换行',
      'summary: >-',
      '  折叠段第一句',
      '  折叠段第二句',
      'keywords: [',
      '  "markdown, yaml",',
      '  "frontmatter"',
      ']',
      '...',
      '',
      '# 文档真正标题',
      '',
      '正文内容。',
    ].join('\r\n');

    const res = preprocessMarkdown(complexYaml, getMarkdownProfileConfig('file-hover'));
    expect(res.meta.frontmatter).not.toBeNull();
    expect(res.meta.frontmatter?.format).toBe('yaml');
    const byKey = new Map(res.meta.frontmatter!.entries.map((e) => [e.key, e]));
    expect(byKey.get('id')?.value).toBe('doc-0171');
    expect(byKey.get('作者')?.value).toBe('筱锋');
    expect(byKey.get('tags')?.value).toEqual(['desktop', 'hover-card']);
    expect(byKey.get('relations')?.rawValue).toContain('type: related_to');
    expect(byKey.get('relations')?.rawValue).toContain('target: docs/design/0015.md');
    expect(byKey.get('metadata')?.rawValue).toContain('team: core');
    expect(byKey.get('description')?.value).toBe('第一行说明文字\n第二行保留换行');
    expect(byKey.get('summary')?.value).toBe('折叠段第一句 折叠段第二句');
    expect(byKey.get('keywords')?.value).toEqual(['markdown, yaml', 'frontmatter']);
    expect(res.markdown.trim()).toBe('# 文档真正标题\n\n正文内容。');

    // 超过 40 行（如 55 行）的 Frontmatter 依然稳定识别
    const largeLines = ['---'];
    for (let idx = 1; idx <= 55; idx += 1) {
      largeLines.push(`field_${idx}: value_${idx}`);
    }
    largeLines.push('---', '', '# 大属性文档');
    const largeRes = preprocessMarkdown(largeLines.join('\n'), fileReader);
    expect(largeRes.meta.frontmatter?.entries).toHaveLength(55);
    expect(largeRes.markdown.trim()).toBe('# 大属性文档');

    // TOML +++ Frontmatter 支持
    const tomlDoc = [
      '+++',
      'title = "Hugo TOML 文档"',
      'tags = ["toml", "preview"]',
      '[extra]',
      'toc = true',
      '+++',
      '',
      '# TOML 正文',
    ].join('\n');
    const tomlRes = preprocessMarkdown(tomlDoc, fileReader);
    expect(tomlRes.meta.frontmatter?.format).toBe('toml');
    expect(tomlRes.meta.frontmatter?.entries.map((e) => e.key)).toEqual(['title', 'tags', 'extra']);
    expect(tomlRes.markdown.trim()).toBe('# TOML 正文');

    // 空 Frontmatter 块剥离且不残留 <hr>
    const emptyFm = '---\n---\n\n# 空头文档';
    const emptyRes = preprocessMarkdown(emptyFm, fileReader);
    expect(emptyRes.meta.frontmatter).not.toBeNull();
    expect(emptyRes.meta.frontmatter?.entries).toEqual([]);
    expect(emptyRes.markdown.trim()).toBe('# 空头文档');
  });

  it('正确转译 5 类 GFM Alerts 与自定义标题，并严格隔离围栏代码块内部示例', () => {
    const md = [
      '> [!TIP] 性能小贴士',
      '> 开启块级冻结与 `StreamPacer` 可显著降低重排。',
      '>',
      '> - 支持嵌套列表',
      '',
      '```markdown',
      '> [!WARNING]',
      '> 代码示例中的 Alert 不得被预处理器篡改！',
      '```',
    ].join('\n');

    const res = preprocessMarkdown(md, chatProse);
    expect(res.markdown).toContain('<verdor-alert data-kind="tip" data-title="性能小贴士">');
    expect(res.markdown).toContain('- 支持嵌套列表');
    expect(res.markdown).toContain('</verdor-alert>');
    // 围栏代码区内容保持原样
    expect(res.markdown).toContain('> [!WARNING]\n> 代码示例中的 Alert 不得被预处理器篡改！');
  });

  it('无损编码围栏首行附加元数据并支持 Base64URL 解码还原', () => {
    const md = '```ts title="src/renderer/a.ts" startLine=42 {2-4,7}\nconst x = 1;\n```';
    const res = preprocessMarkdown(md, chatProse);
    const match = res.markdown.match(new RegExp(`\`\`\`ts${VERDOR_FENCE_META_DELIMITER}([A-Za-z0-9_-]+)`));
    expect(match).not.toBeNull();
    expect(decodeFenceMetaPayload(match![1])).toBe('title="src/renderer/a.ts" startLine=42 {2-4,7}');
  });

  it('chat-user 场景将 {{ref:...}} 转译为安全白名单 <verdor-ref>，同时保护行内代码并自动感知块级语法', () => {
    const inlineOnly = '请看 {{ref:file:src/a.ts|a.ts}} 和行内 `{{ref:file:ignored.ts}}`\n第二行说明';
    const inlineRes = preprocessMarkdown(inlineOnly, chatUser);
    expect(inlineRes.hasBlockSyntax).toBe(false);
    expect(inlineRes.markdown).toContain('<verdor-ref data-key="file:src/a.ts" data-label="a.ts"></verdor-ref>');
    expect(inlineRes.markdown).toContain('`{{ref:file:ignored.ts}}`');
    // 纯行内多行消息保留硬换行
    expect(inlineRes.markdown).toContain('  \n第二行说明');

    const withCodeFence = '帮我看这段报错：\n```ts\nthrow new Error("boom");\n```';
    const blockRes = preprocessMarkdown(withCodeFence, chatUser);
    expect(blockRes.hasBlockSyntax).toBe(true);
  });

  it('chat-user 自动将发送后的 @ 文件/目录/图片/会话与权威 mentions 转译为 <verdor-ref> Label，并保护代码与非文件提及', () => {
    const prompt =
      '请检查 @src/App.tsx、@docs/、@assets/hero.png 与 @scripts/deploy；保留 @base-ui/react、user@example.com 与 `@src/code.ts`';
    const userRes = preprocessMarkdown(prompt, chatUser, {
      mentions: ['src/App.tsx', 'scripts/deploy'],
    });
    expect(userRes.markdown).toContain('<verdor-ref data-key="file:src/App.tsx" data-label="App.tsx"></verdor-ref>');
    expect(userRes.markdown).toContain('<verdor-ref data-key="folder:docs/" data-label="docs"></verdor-ref>');
    expect(userRes.markdown).toContain('<verdor-ref data-key="img:assets/hero.png" data-label="hero.png"></verdor-ref>');
    expect(userRes.markdown).toContain('<verdor-ref data-key="file:scripts/deploy" data-label="deploy"></verdor-ref>');
    expect(userRes.markdown).toContain('@base-ui/react');
    expect(userRes.markdown).toContain('user@example.com');
    expect(userRes.markdown).toContain('`@src/code.ts`');

    // chat-prose 不启用 parseInlineRefs，绝不误转助手正文中的 @ 文本
    const proseRes = preprocessMarkdown('请参考 @src/App.tsx', chatProse);
    expect(proseRes.markdown).not.toContain('<verdor-ref');
  });

  it('保护单 $ 货币金额与环境变量不被 KaTeX 误判，同时完整保留合法公式与代码块', () => {
    const md = [
      '本月预算在 $100 到 $250 之间，使用 $HOME 目录配置。',
      '行内公式：$E = mc^2$，块级公式：',
      '$$',
      '\\sum_{i=1}^n i = \\frac{n(n+1)}{2}',
      '$$',
      '```bash',
      'echo $HOME $100',
      '```',
    ].join('\n');

    const res = preprocessMarkdown(md, chatProse);
    expect(res.markdown).toContain('\\$100 到 \\$250');
    expect(res.markdown).toContain('\\$HOME');
    expect(res.markdown).toContain('$E = mc^2$');
    expect(res.markdown).toContain('$$');
    // 围栏代码内部 $ 不被加反斜杠转义
    expect(res.markdown).toContain('echo $HOME $100');
  });

  it('file-reader 精确提取 H1–H4 TOC 并对重名标题去重，跳过围栏内伪标题', () => {
    const md = [
      '# 架构总览',
      '## 核心设计',
      '```bash',
      '# 这是注释不是标题',
      '```',
      '## 核心设计',
      '### 实现 `StreamPacer`',
      '##### 五级标题不入大纲',
    ].join('\n');

    const res = preprocessMarkdown(md, fileReader);
    expect(res.meta.headings).toEqual([
      { id: slugifyHeading('架构总览'), level: 1, text: '架构总览' },
      { id: slugifyHeading('核心设计'), level: 2, text: '核心设计' },
      { id: `${slugifyHeading('核心设计')}-2`, level: 2, text: '核心设计' },
      { id: slugifyHeading('实现 StreamPacer'), level: 3, text: '实现 StreamPacer' },
    ]);
  });
});

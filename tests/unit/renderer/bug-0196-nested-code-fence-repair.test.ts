import { describe, expect, it } from 'vitest';
import {
  VERDOR_FENCE_META_DELIMITER,
  decodeFenceMetaPayload,
  preprocessMarkdown,
  splitMarkdownByCodeFences,
} from '@/components/markdown';
import { getMarkdownProfileConfig } from '@/components/markdown/profiles';

describe('BUG 0196 · 嵌套代码围栏容错升格状态机（fenceRepair + preprocessor）', () => {
  const chatProse = getMarkdownProfileConfig('chat-prose');
  const chatThinking = getMarkdownProfileConfig('chat-thinking');
  const chatUser = getMarkdownProfileConfig('chat-user');
  const pluginSdui = getMarkdownProfileConfig('plugin-sdui');
  const fileReader = getMarkdownProfileConfig('file-reader');
  const fileHover = getMarkdownProfileConfig('file-hover');

  it('Tier 1：markdown / md / mdx / gfm 与带空格开围栏嵌套单个或多个子代码块自动升格且保持内部正文无损', () => {
    const md = [
      '以下是模板：',
      '',
      '```markdown',
      '# 组件说明',
      '',
      '```text',
      'hello world',
      '```',
      '',
      '``` tsx',
      'export const A = () => <div />;',
      '```',
      '',
      '``` c++',
      'int main() { return 0; }',
      '```',
      '',
      '```src/main.go',
      'package main',
      '```',
      '',
      '尾部说明。',
      '```',
      '',
      '希望这份模板对你有帮助！',
    ].join('\n');

    const res = preprocessMarkdown(md, chatProse);
    expect(res.markdown).toContain('````markdown\n# 组件说明');
    expect(res.markdown).toContain('尾部说明。\n````\n\n希望这份模板对你有帮助！');
    // 内部子围栏（含无语言裸文件路径首词）保持原始 3 反引号不被篡改
    expect(res.markdown).toContain('\n```text\nhello world\n```\n');
    expect(res.markdown).toContain('\n``` tsx\nexport const A = () => <div />;\n```\n');
    expect(res.markdown).toContain('\n``` c++\nint main() { return 0; }\n```\n');
    expect(res.markdown).toContain('\n```src/main.go\npackage main\n```\n');
  });

  it('Tier 1：支持 3 层嵌套、内嵌 4 反引号升格至 5 反引号、4 空格列表子围栏升格及 ~~~markdown 对称嵌套', () => {
    const threeRes = preprocessMarkdown(
      '```markdown\n外层\n```md\n中层\n```ts\nconst x = 1;\n```\n```\n```',
      chatProse,
    );
    expect(threeRes.markdown.startsWith('````markdown\n')).toBe(true);
    expect(threeRes.markdown.endsWith('\n````')).toBe(true);

    const fiveRes = preprocessMarkdown(
      '```markdown\n````md\n```ts\nconst y = 2;\n```\n````\n```',
      chatProse,
    );
    expect(fiveRes.markdown.startsWith('`````markdown\n')).toBe(true);
    expect(fiveRes.markdown.endsWith('\n`````')).toBe(true);

    // 列表下 4 空格缩进子围栏：不入栈、不误闭合，但仍纳入 maxInnerRun 升格以保护 streamdown Fr()
    const fourSpaceRes = preprocessMarkdown(
      '```markdown\n1. 示例：\n    ```ts\n    const z = 3;\n    ```\n```',
      chatProse,
    );
    expect(fourSpaceRes.markdown.startsWith('````markdown\n')).toBe(true);
    expect(fourSpaceRes.markdown.endsWith('\n````')).toBe(true);

    const tildeRes = preprocessMarkdown(
      '~~~markdown\n# 标题\n~~~bash\necho ok\n~~~\n~~~',
      chatProse,
    );
    expect(tildeRes.markdown.startsWith('~~~~markdown\n')).toBe(true);
    expect(tildeRes.markdown.endsWith('\n~~~~')).toBe(true);
  });

  it('无语言首词 meta（title="SKILL.md" / title="My Skill.md" / SKILL.md / text SKILL.md）支持嵌套升格且不回退 text 劫持', () => {
    const cases = [
      { header: '``` title="SKILL.md"', expectedMeta: 'title="SKILL.md"', langPrefix: '' },
      { header: '``` title="My Skill.md"', expectedMeta: 'title="My Skill.md"', langPrefix: '' },
      { header: '``` SKILL.md', expectedMeta: 'SKILL.md', langPrefix: '' },
      { header: '```text SKILL.md', expectedMeta: 'SKILL.md', langPrefix: 'text' },
    ];

    for (const item of cases) {
      const md = [
        item.header,
        '# 技能文档',
        '```bash',
        'echo hi',
        '```',
        '收尾',
        '```',
      ].join('\n');
      const res = preprocessMarkdown(md, chatProse);
      const firstLine = res.markdown.split('\n')[0]!;
      expect(firstLine.startsWith(`\`\`\`\`${item.langPrefix}${VERDOR_FENCE_META_DELIMITER}`)).toBe(true);
      const encoded = firstLine.slice(
        `\`\`\`\`${item.langPrefix}${VERDOR_FENCE_META_DELIMITER}`.length,
      );
      expect(decodeFenceMetaPayload(encoded)).toBe(item.expectedMeta);
      expect(res.markdown.endsWith('\n````')).toBe(true);
    }
  });

  it('Tier 2A：diff / patch 修改 .md 时完整 Hunk、仅有闭合行的半截 Hunk 与仅有开围栏的半截 Hunk 均不腰斩亦不误吞', () => {
    // 1. 仅有闭合上下文行 `' ```'` 的半截 Hunk
    const halfCloseRes = preprocessMarkdown(
      '```diff title="README.md"\n@@ -20,3 +20,4 @@\n-const oldVal = 1;\n+const newVal = 2;\n ```\n ## 下一节\n```\n\n补丁外正常段落。',
      chatProse,
    );
    expect(halfCloseRes.markdown).toMatch(/^````diff__vmeta_/);
    expect(halfCloseRes.markdown).toContain(' ## 下一节\n````\n\n补丁外正常段落。');

    // 2. 仅有开围栏 `' ```ts'` 与 `+```ts` / `-``` ` 的半截 Hunk，外层 0 缩进闭合后不吞后续正文
    const halfOpenRes = preprocessMarkdown(
      '```diff\n@@ -1,3 +1,4 @@\n # 文档\n-```\n+```ts\n ```ts\n```\n\n后续正文不能被吞！',
      chatProse,
    );
    expect(halfOpenRes.markdown.startsWith('````diff\n')).toBe(true);
    expect(halfOpenRes.markdown).toContain(' ```ts\n````\n\n后续正文不能被吞！');

    // 3. 补丁末尾误带 1 空格闭合且后接普通自然语言段时，不误吞后续正文
    const trailingRes = preprocessMarkdown(
      '```diff\n@@ -1,1 +1,1 @@\n-a\n+b\n ```\n\n这是普通中文说明，不是补丁行。',
      chatProse,
    );
    expect(trailingRes.markdown.startsWith('```diff\n')).toBe(true);
    expect(trailingRes.markdown).toContain(' ```\n\n这是普通中文说明，不是补丁行。');

    // 4. 列表内 2 空格缩进的 `  ```diff` 正确剥离外层缩进解析 Hunk 并保护 `'   ```'` 上下文行
    const listDiffRes = preprocessMarkdown(
      '- 修改 README.md 补丁：\n  ```diff\n  @@ -1,3 +1,4 @@\n  -old\n  +new\n   ```\n   ## 下一节\n  ```\n\n- 应用补丁即可。',
      chatProse,
    );
    expect(listDiffRes.markdown).toContain('  ````diff\n  @@ -1,3 +1,4 @@');
    expect(listDiffRes.markdown).toContain('   ## 下一节\n  ````\n\n- 应用补丁即可。');
  });

  it('Tier 2B & Pass 2 防跨块吞噬：text/prompt 流式不动结算零悬挂修复，跨块中断反例零误吞且严格 O(N)', () => {
    const promptTemplate = [
      '```prompt',
      '请始终返回 JSON：',
      '```json',
      '{"ok": true}',
      '```',
      '不要解释。',
      '```',
    ].join('\n');

    // 流式态保持严格 CommonMark（避免吞字），结算态零悬挂精准升格
    const streamRes = preprocessMarkdown(promptTemplate, chatProse, { isStreaming: true });
    expect(streamRes.markdown.startsWith('```prompt\n')).toBe(true);

    const settledRes = preprocessMarkdown(promptTemplate, chatProse, { isStreaming: false });
    expect(settledRes.markdown.startsWith('````prompt\n')).toBe(true);
    expect(settledRes.markdown.endsWith('\n````')).toBe(true);

    // Carbon 跨块反例：[open(md), bare, open(python), bare, bare] 末尾中断块绝不可让块 1 跨块吞噬 Python 块
    const crossBlockAdversarial = [
      '```markdown',
      '# 第一块',
      '```',
      '',
      '说明段落。',
      '',
      '```python',
      'print("ok")',
      '```',
      '',
      '```',
      '被中断的末尾输出',
    ].join('\n');
    const crossRes = preprocessMarkdown(crossBlockAdversarial, chatProse, { isStreaming: false });
    expect(crossRes.markdown.startsWith('```markdown\n# 第一块\n```\n')).toBe(true);
    expect(crossRes.markdown).not.toContain('````markdown');

    // Tier 2B 反例：前面无子块的普通 text 块绝不因后文末尾悬挂块而越界吞噬
    const textCrossBlock = [
      '```text',
      '纯文本块',
      '```',
      '',
      '```json',
      '{}',
      '```',
      '',
      '```',
      '未闭合尾块',
    ].join('\n');
    const textCrossRes = preprocessMarkdown(textCrossBlock, chatProse, { isStreaming: false });
    expect(textCrossRes.markdown.startsWith('```text\n纯文本块\n```\n')).toBe(true);

    // 极端重复未闭合块在步数预算内快速完成（防 O(K^2) 卡死）
    const repeatedUnclosed = Array.from(
      { length: 80 },
      () => '```markdown\n```ts\n```ts\n```',
    ).join('\n');
    const startMs = Date.now();
    const budgetChunks = splitMarkdownByCodeFences(repeatedUnclosed, {
      repairNestedFences: true,
      isStreaming: false,
    });
    expect(Date.now() - startMs).toBeLessThan(200);
    expect(budgetChunks.length).toBeGreaterThan(0);
  });

  it('裸内层围栏消歧与词法防误伤：列表缩进与混合零悬挂修复、同缩进双独立块不误合并、英文句子与行内代码不入栈', () => {
    // 1. 列表内 2 空格缩进裸围栏（ASCII 树）及前瞻/弹栈缩进一致性
    const listRes = preprocessMarkdown(
      '```markdown\n- 目录结构：\n  ```\n  src/\n  └── main.ts\n  ```\n- 完成\n```',
      chatProse,
    );
    expect(listRes.markdown.startsWith('````markdown\n')).toBe(true);
    expect(listRes.markdown.endsWith('\n````')).toBe(true);

    // 2. 混合场景 [open(md), bare, bare, open(tsx), bare, bare] 零悬挂唯一配对
    const mixedRes = preprocessMarkdown(
      '```markdown\n# 架构\n```\na/\n```\n示例：\n```tsx\nconst x = 1;\n```\n完\n```',
      chatProse,
    );
    expect(mixedRes.markdown.startsWith('````markdown\n')).toBe(true);
    expect(mixedRes.markdown.endsWith('\n````')).toBe(true);

    // 3. 同缩进双独立代码块与 2 空格闭合外层块后接独立代码块均绝不误合并（防缩进裸围栏前瞻跨块吞噬与缩进分裂）
    const twoIndependent = '```markdown\n# 标题\n```\n\n运行输出如下：\n\n```\nhello world\n```';
    expect(preprocessMarkdown(twoIndependent, chatProse).markdown).toBe(twoIndependent);

    const indentedOuterClose =
      '```markdown\n# 第一段\n  ```\n\n普通段落：\n\n```ts\nconst a = 1;\n  ```\n\n```\necho ok\n```';
    expect(preprocessMarkdown(indentedOuterClose, chatProse).markdown).toBe(indentedOuterClose);

    const shallowerMidClose = '```markdown\n- 列表：\n  ```\n  tree\n ```\n  ```\n  more\n```';
    const shallowRes = preprocessMarkdown(shallowerMidClose, chatProse);
    expect(shallowRes.markdown.startsWith('```markdown\n- 列表：\n  ```\n')).toBe(true);

    // 4. 行首英文句子、行首行内代码、装饰波浪线、> 引用内围栏均不误入栈（绝不吞掉后续独立裸块；外层反引号因内部含行首 ``` 保护 tn() 正常升格）
    const lexicalGuards = [
      '```markdown',
      '``` is forbidden in titles.',
      '```foo``` 是行内代码',
      '> ```ts',
      '```',
      '',
      '```',
      '独立裸块',
      '```',
    ].join('\n');
    const lexRes = preprocessMarkdown(lexicalGuards, chatProse);
    expect(lexRes.markdown).toContain('````markdown\n``` is forbidden in titles.');
    expect(lexRes.markdown).toContain('> ```ts\n````\n\n```\n独立裸块\n```');

    const tildeDecor = ['~~~markdown', '~~~ 章节标题 ~~~', '~~~', '', '~~~', '独立波浪块', '~~~'].join('\n');
    const tildeDecorRes = preprocessMarkdown(tildeDecor, chatProse);
    expect(tildeDecorRes.markdown).toContain('~~~~markdown\n~~~ 章节标题 ~~~\n~~~~\n\n~~~\n独立波浪块\n~~~');

    // 5. 合法 4 反引号、异符号 ~~~、普通编程语言 bash/ts/python 100% 原样保留且满足拼接恒等不变量
    const validFour = '````markdown\n```tsx\nconst a = 1;\n```\n````\n\n正文';
    expect(preprocessMarkdown(validFour, chatProse).markdown).toBe(validFour);
    const bashCode = '```bash\ncat <<EOF\n```json\n{}\nEOF\n```\n正文';
    const bashChunks = splitMarkdownByCodeFences(bashCode, {
      repairNestedFences: true,
      isStreaming: false,
    });
    expect(bashChunks.map((c) => c.content).join('')).toBe(bashCode);
  });

  it('流式单调不减防闪烁护栏、结算未闭合回退护栏与 6 大 Profile 开关严格隔离', () => {
    const full = '```markdown\n# 标题\n\n```tsx\nconst x = 1;\n```\n收尾\n```\n\n正文';
    // 逐字符推进经过 \n -> \n` -> \n`` -> \n``` -> \n```t -> \n```tsx\n，长度严格单调不减且不提前闭合
    const prefixUpToNewline = '```markdown\n# 标题\n\n';
    const frames = [
      prefixUpToNewline,
      `${prefixUpToNewline} `,
      `${prefixUpToNewline}  `,
      `${prefixUpToNewline}  \``,
      `${prefixUpToNewline}  \`\``,
      `${prefixUpToNewline}  \`\`\``,
      `${prefixUpToNewline}  \`\`\`t`,
      `${prefixUpToNewline}  \`\`\`tsx\n`,
    ];
    let prevLen = 0;
    for (const frame of frames) {
      const out = preprocessMarkdown(frame, chatProse, { isStreaming: true }).markdown;
      expect(out.length).toBeGreaterThanOrEqual(prevLen);
      prevLen = out.length;
    }
    // 带前导缩进的 \n  ``` 仅裁掉反引号、保留已上屏缩进空格与前置换行，不触发提前闭合亦不回缩长度
    expect(
      preprocessMarkdown(`${prefixUpToNewline}  \`\`\``, chatProse, { isStreaming: true }).markdown,
    ).toBe(`${prefixUpToNewline}  `);
    expect(
      preprocessMarkdown(`${prefixUpToNewline}  \`\`\`tsx\n`, chatProse, { isStreaming: true }).markdown.startsWith('````markdown\n'),
    ).toBe(true);

    // 完整结算闭合
    const settled = preprocessMarkdown(full, chatProse, { isStreaming: false }).markdown;
    expect(settled.startsWith('````markdown\n')).toBe(true);
    expect(settled).toContain('收尾\n````\n\n正文');

    // 结算未闭合回退护栏：教学示例只写开围栏没写闭合，结算态不吞后续正常回答
    const tutorialUnclosed = [
      '```markdown',
      '输入：',
      '```ts',
      '即可开始代码。',
      '```',
      '',
      '后续正常回答。',
    ].join('\n');
    const tutorialRes = preprocessMarkdown(tutorialUnclosed, chatProse, { isStreaming: false });
    expect(tutorialRes.markdown).toBe(tutorialUnclosed);

    // Profile 策略开关矩阵验证
    expect(chatProse.repairNestedCodeFences).toBe(true);
    expect(chatThinking.repairNestedCodeFences).toBe(true);
    expect(chatUser.repairNestedCodeFences).toBe(true);
    expect(pluginSdui.repairNestedCodeFences).toBe(true);
    expect(fileReader.repairNestedCodeFences).toBe(false);
    expect(fileHover.repairNestedCodeFences).toBe(false);

    const nestedSample = '```markdown\n```ts\nconst a = 1;\n```\n后文\n```';
    expect(preprocessMarkdown(nestedSample, chatThinking).markdown).toContain('````markdown');
    expect(preprocessMarkdown(nestedSample, chatUser).markdown).toContain('````markdown');
    expect(preprocessMarkdown(nestedSample, pluginSdui).markdown).toContain('````markdown');
    expect(preprocessMarkdown(nestedSample, fileReader).markdown).toBe(nestedSample);
    expect(preprocessMarkdown(nestedSample, fileHover).markdown).toBe(nestedSample);
  });
});

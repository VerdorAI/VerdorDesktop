import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 渲染环境下直接读取最新 Zustand store 状态，避免 getServerSnapshot 停留在初始快照
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import type { DesktopPreferences } from '@shared/types/index';
import {
  VerdorMarkdown,
  isUnifiedDiffContent,
  measureTableVisualWidth,
  parseCodeFenceMeta,
  resolveDefaultTableMode,
  resolveSafeMarkdownImageTarget,
  resolveSafeWorkspaceImagePath,
} from '@/components/markdown';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import { useUiStore } from '@/stores/ui.store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';

afterEach(() => {
  useUiStore.getState().reset();
});

describe('VerdorMarkdown 统一渲染引擎与五大场景 Profile', () => {
  it('chat-prose 支持 Frontmatter、GFM Alert、diff 直通 DiffViewer、代码块 meta 与 Mermaid', () => {
    const md = [
      '---',
      'title: 设计评审',
      'status: rfc',
      '---',
      '',
      '> [!WARNING] 关键注意',
      '> 请确保 `codeWrap` 开关同步生效。',
      '',
      '```diff title="src/a.ts"',
      '@@ -1,2 +1,2 @@',
      '-const oldVal = 1;',
      '+const newVal = 2;',
      '```',
      '',
      '```ts title="src/demo.ts" startLine=10 {11}',
      'const a = 1;',
      'const b = 2;',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: md,
      }),
    );

    expect(html).toContain('data-slot="verdor-markdown"');
    expect(html).toContain('data-md-profile="chat-prose"');
    expect(html).toContain('data-slot="markdown-frontmatter"');
    expect(html).toContain('data-slot="markdown-alert"');
    expect(html).toContain('data-alert-kind="warning"');
    expect(html).toContain('关键注意');
    expect(html).toContain('data-slot="diff-viewer"');
    expect(html).toContain('data-slot="code-block"');
    expect(html).toContain('src/demo.ts');
    expect(html).toContain('whitespace-nowrap');
    expect(html).toContain('data-slot="mermaid-diagram"');
  });

  it('chat-user 统一渲染 {{ref:...}} 芯片，并自动感知纯行内与粘贴多行代码块', () => {
    const inlineHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-user',
        content: '请帮我查一下 {{ref:file:src/main.ts|main.ts}} 中的 **重要** 函数',
      }),
    );
    expect(inlineHtml).toContain('data-md-profile="chat-user"');
    expect(inlineHtml).toContain('data-md-has-blocks="false"');
    expect(inlineHtml).toContain('main.ts');
    expect(inlineHtml).toContain('data-streamdown="strong"');

    const blockHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-user',
        content: '这是报错日志：\n```ts\nconst err = new Error("fail");\n```',
      }),
    );
    expect(blockHtml).toContain('data-md-has-blocks="true"');
    expect(blockHtml).toContain('data-slot="code-block"');
  });

  it('chat-thinking 与 plugin-sdui 均完整解析 Markdown（不再是裸文本）并严格隔离本地资源', () => {
    const thinkingHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-thinking',
        content: '1. 先检查 `store-sanitize.ts`\n2. 再验证 **白名单** 落盘',
      }),
    );
    expect(thinkingHtml).toContain('data-md-profile="chat-thinking"');
    expect(thinkingHtml).toContain('<ol');
    expect(thinkingHtml).toContain('data-streamdown="strong"');
    expect(thinkingHtml).toContain('<code');

    const sduiHtml = renderToStaticMarkup(
      React.createElement(SduiNode, {
        node: {
          id: 'md-1',
          kind: 'markdown',
          text: '> [!TIP]\n> **插件说明**：含 `列表`、[本地文件](file:///etc/passwd)、<verdor-ref data-key="file:src/secret.ts" data-label="secret.ts"></verdor-ref> 和 ![本地图](./secret.png)',
        } as never,
        state: {},
        onStateChange: () => {},
        onAction: () => {},
      }),
    );
    expect(sduiHtml).toContain('data-md-profile="plugin-sdui"');
    expect(sduiHtml).toContain('data-slot="markdown-alert"');
    expect(sduiHtml).toContain('data-streamdown="strong"');
    // plugin-sdui 严禁将 file:// 或手写 <verdor-ref> 渲染为宿主文件预览入口或加载工作区本地图片
    expect(sduiHtml).not.toContain('href="file:///etc/passwd"');
    expect(sduiHtml).not.toContain('secret.ts');
    expect(sduiHtml).not.toContain('<img');

    const hoverHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-hover',
        content: '---\nstatus: rfc\n---\n\n> [!NOTE]\n> 详见 [设计稿](./0015.md) 与 $E = mc^2$。',
      }),
    );
    expect(hoverHtml).toContain('data-md-profile="file-hover"');
    expect(hoverHtml).not.toContain('data-md-preset=');
    expect(hoverHtml).toContain('data-md-scale="sm"');
    expect(hoverHtml).toContain('data-slot="markdown-frontmatter"');
    expect(hoverHtml).toContain('data-slot="markdown-alert"');
    expect(hoverHtml).toContain('class="katex"');
  });

  it('file-reader 精确区分同级同名标题 ID，保留 GFM 脚注回跳目标，并正确渲染单 $ 公式且不误判货币', () => {
    const md = [
      '# 架构总览',
      '',
      '## 摘要',
      '',
      '正文公式 $E = mc^2$，预算 $100 到 $250，附带脚注[^1]。',
      '',
      '## 摘要',
      '',
      '第二处同名章节内容。',
      '',
      '[^1]: 脚注说明内容。',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-reader',
        content: md,
      }),
    );

    // 同级同名标题分别拿到去重唯一 ID
    expect(html).toContain('id="摘要"');
    expect(html).toContain('id="摘要-2"');
    // 单 $ 合法公式渲染为 KaTeX，货币金额保持纯文本
    expect(html).toContain('class="katex"');
    expect(html).toContain('$100 到 $250');
    // 脚注保留原始 data-footnote-ref / data-footnote-backref 与回跳目标 ID
    expect(html).toContain('data-footnote-ref');
    expect(html).toContain('data-footnote-backref');
    expect(html).toContain('id="user-content-fnref-1"');
  });

  it('严格执行 XSS 净化、外链图片 webPreviewEnabled 守卫与工作区路径穿越拦截', () => {
    const xssMd = [
      '<script>window.__pwned=1</script>',
      '<img src="x" onerror="alert(1)" />',
      '[恶意链接](javascript:alert(1))',
    ].join('\n\n');
    const safeHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: xssMd,
      }),
    );
    expect(safeHtml).not.toContain('<script');
    expect(safeHtml).not.toContain('onerror=');
    expect(safeHtml).not.toContain('javascript:');

    // webPreviewEnabled = false 时外链图片被守卫为占位胶囊
    useUiStore.setState({ webPreviewEnabled: false, webLinkPreviewEnabled: false });
    const blockedImgHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: '![封面](https://example.com/cover.png)',
      }),
    );
    expect(blockedImgHtml).toContain('外部图片已隐藏');
    expect(blockedImgHtml).not.toContain('<img');

    // webPreviewEnabled = true 时允许加载并强制 no-referrer
    useUiStore.setState({ webPreviewEnabled: true, webLinkPreviewEnabled: true });
    const allowedImgHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: '![封面](https://example.com/cover.png)',
      }),
    );
    expect(allowedImgHtml).toContain('<img');
    expect(allowedImgHtml).toContain('referrerPolicy="no-referrer"');

    // 工作区路径词法越界校验
    expect(resolveSafeWorkspaceImagePath('./assets/a.png', 'docs/guide', '/repo')).toBe(
      'docs/guide/assets/a.png',
    );
    expect(resolveSafeWorkspaceImagePath('../img/flow.svg', 'docs/guide', '/repo')).toBe(
      'docs/img/flow.svg',
    );
    expect(resolveSafeWorkspaceImagePath('../../../etc/passwd', 'docs/guide', '/repo')).toBeNull();
    expect(resolveSafeWorkspaceImagePath('/etc/passwd', 'docs', '/repo')).toBeNull();
    expect(resolveSafeWorkspaceImagePath('javascript:alert(1)', 'docs', '/repo')).toBeNull();
    expect(resolveSafeWorkspaceImagePath('data:image/svg+xml,<svg/>', 'docs', '/repo')).toBeNull();
    expect(resolveSafeWorkspaceImagePath('//evil.example/x.png', 'docs', '/repo')).toBeNull();
    // 卷根工作区兼容
    expect(resolveSafeWorkspaceImagePath('/docs/a.png', '', '/')).toBe('docs/a.png');
    expect(resolveSafeWorkspaceImagePath('C:/docs/a.png', '', 'C:/')).toBe('docs/a.png');

    // BUG 0026 · 受控外部 Markdown 本地图片解析（支持绝对、file://、~/ 与外部 baseDir 相对路径），仍严格阻断危险协议
    expect(resolveSafeMarkdownImageTarget('/tmp/diagram.png', '', '/repo')).toEqual({
      kind: 'external',
      externalPath: '/tmp/diagram.png',
    });
    expect(resolveSafeMarkdownImageTarget('file:///tmp/screenshot.webp#w=400', '', '/repo')).toEqual({
      kind: 'external',
      externalPath: '/tmp/screenshot.webp',
    });
    expect(resolveSafeMarkdownImageTarget('file:///tmp/a%2520b.png', '', '/repo')).toEqual({
      kind: 'external',
      externalPath: '/tmp/a%20b.png',
    });
    expect(resolveSafeMarkdownImageTarget('file://attacker.com/share/a.png', '', '/repo')).toBeNull();
    expect(resolveSafeMarkdownImageTarget('~/Pictures/shot.png', '', '')).toEqual({
      kind: 'external',
      externalPath: '~/Pictures/shot.png',
    });
    expect(resolveSafeMarkdownImageTarget('./assets/chart.svg', '/Users/demo/notes', '')).toEqual({
      kind: 'external',
      externalPath: '/Users/demo/notes/assets/chart.svg',
    });
    expect(resolveSafeMarkdownImageTarget('javascript:alert(1)', '/Users/demo/notes', '')).toBeNull();
    expect(resolveSafeMarkdownImageTarget('data:image/svg+xml,<svg/>', '/Users/demo/notes', '')).toBeNull();
    expect(resolveSafeMarkdownImageTarget('//evil.example/x.png', '/Users/demo/notes', '')).toBeNull();

    // Streamdown rehype-sanitize 允许 file:// img src 抵达 SafeMarkdownImage（不静默被 strip 成空地址）
    const fileUriImgMdHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-reader',
        content: '![外部截图](file:///tmp/ext-badge.png)',
      }),
    );
    expect(fileUriImgMdHtml).toContain('data-slot="markdown-image-loading"');
    expect(fileUriImgMdHtml).not.toContain('data-slot="markdown-image-fallback"');
  });

  it('正确解析 CodeFenceMeta（防御超大整数死循环）、识别 Unified Diff，并保证三项阅读偏好通过主进程白名单清洗', () => {
    const meta = parseCodeFenceMeta('ts title="src/app.tsx" startLine=18 {2-4,9}');
    expect(meta).toEqual({
      language: 'ts',
      title: 'src/app.tsx',
      startLine: 18,
      highlightLines: [2, 3, 4, 9],
    });
    // 超大非安全整数区间瞬间安全忽略，绝不死循环
    const unsafeMeta = parseCodeFenceMeta('ts {9007199254740992-9007199254740992,1-50000}');
    expect(unsafeMeta.highlightLines).toBeUndefined();
    expect(isUnifiedDiffContent('@@ -1,1 +1,1 @@\n-old\n+new')).toBe(true);
    expect(isUnifiedDiffContent('plain text without markers')).toBe(false);

    const defaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: '/workspace',
      sidebarWidth: 264,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'client-1',
    };

    const validPrefs = sanitizePreferences(
      {
        markdownScale: 'lg',
        ...({ apiKey: 'sk-secret-must-drop' } as unknown as Partial<DesktopPreferences>),
      },
      defaults,
    );
    expect(validPrefs.markdownScale).toBe('lg');
    expect((validPrefs as unknown as Record<string, unknown>).apiKey).toBeUndefined();

    const invalidPrefs = sanitizePreferences(
      {
        markdownScale: 'xl' as never,
      },
      defaults,
    );
    expect(invalidPrefs.markdownScale).toBeUndefined();
  });

  it('支持双模式自适应表格（短文本精简表 vs 长文本建筑账本分块表）与分场景代码块限高滚动边界', () => {
    expect(measureTableVisualWidth('src/markdown/pacer.ts')).toBe(21);
    expect(measureTableVisualWidth('中文说明')).toBe(8);
    // 常规短表与含英文文件路径的对照表保持 compact，不被误切长文分块
    expect(resolveDefaultTableMode(10, 24, 3, 0)).toBe('compact');
    expect(resolveDefaultTableMode(38, 72, 2, 0)).toBe('compact');
    // 真正长段落单元格或宽行多长格才自动进入 stacked 建筑账本分块
    expect(resolveDefaultTableMode(82, 110, 3, 1)).toBe('stacked');
    expect(resolveDefaultTableMode(56, 146, 3, 2)).toBe('stacked');

    const tablesMd = [
      '| 场景 | 读什么 |',
      '| :--- | :--- |',
      '| 找某篇文档在哪 | `engineering/design/0023-desktop-markdown.md` |',
      '| 推进实施计划 | `plan/INITDEEP.md` |',
      '',
      '| 渲染机制 | 核心策略说明 | 降级与边界保障 |',
      '| :--- | :--- | :--- |',
      '| 自适应流速缓冲 | 当上游大模型突发输出百余汉字时，按积压字符数动态调整每帧释放步长，确保视觉滞后始终封顶在 320ms 以内。 | 回合结束或中止时立即同步落字，绝不残留尾字。 |',
    ].join('\n');

    const tablesHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: tablesMd,
      }),
    );
    expect(tablesHtml).toContain('data-slot="markdown-table"');
    expect(tablesHtml).toContain('data-table-mode="compact"');
    expect(tablesHtml).toContain('data-table-mode="stacked"');
    expect(tablesHtml).toContain('data-label="核心策略说明"');
    expect(tablesHtml).toContain('verdor-table-cell-body');
    expect(tablesHtml).toContain('精简表');
    expect(tablesHtml).toContain('长文分块');

    const longCode = Array.from({ length: 18 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n');
    const codeMd = `\`\`\`ts title="src/markdown/pacer.ts"\n${longCode}\n\`\`\``;

    // chat-prose 下超长代码默认开启自动换行、限高可滚动并提供底部显眼展开胶囊
    const chatCodeHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: codeMd,
      }),
    );
    expect(chatCodeHtml).toContain('data-code-wrap="true"');
    expect(chatCodeHtml).toContain('data-bounded-scroll="true"');
    expect(chatCodeHtml).toContain('data-slot="code-block-scroll-viewport"');
    expect(chatCodeHtml).toContain('verdor-code-scroll-cap');
    expect(chatCodeHtml).toContain('data-slot="code-block-expand-toggle"');
    expect(chatCodeHtml).toContain('展开全部（共 18 行）');

    // file-reader 下代码块零内部滚动、完整摊开
    const readerCodeHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-reader',
        content: codeMd,
      }),
    );
    expect(readerCodeHtml).toContain('data-code-wrap="true"');
    expect(readerCodeHtml).not.toContain('data-bounded-scroll="true"');
    expect(readerCodeHtml).not.toContain('data-slot="code-block-scroll-viewport"');

    // markdown.css 表格样式必须排除内嵌代码块与 Diff 表格，且默认精简表与长文分块正文严格与正常正文同字号（1em，零嵌套 em 缩水）
    const mdCss = readFileSync(resolve(__dirname, '../../../src/renderer/styles/markdown.css'), 'utf8');
    expect(mdCss).not.toMatch(/\.verdor-markdown\s+td\s*\{/);
    expect(mdCss).toContain('.verdor-markdown td:not([data-slot="code-block"] td, [data-slot="diff-viewer"] td, .verdor-code-editor td)');
    expect(mdCss).toMatch(/\[data-streamdown="table-cell"\],[\s\S]*?font-size:\s*1em;/);
    expect(mdCss).toMatch(/\.verdor-table-cell-body\s*\{[^}]*font-size:\s*1em;/s);
    expect(mdCss).not.toMatch(/nth-child\(n \+ 3\)\s*>\s*\.verdor-table-cell-body\s*\{[^}]*font-size:/s);
  });
});

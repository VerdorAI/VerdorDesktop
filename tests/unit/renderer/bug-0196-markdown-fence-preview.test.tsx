import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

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
  return { ...actual, create: createLive };
});

import {
  FencedMarkdownBlock,
  MarkdownPreviewContext,
  VerdorMarkdown,
  type MarkdownDocumentMeta,
} from '@/components/markdown';
import {
  InsideMarkdownLinkContext,
  InsideMarkdownPreContext,
} from '@/components/markdown/streamdownConfig';
import { useUiStore } from '@/stores/ui.store';

afterEach(() => {
  hookBridge.current = null;
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('BUG 0196 · 嵌套 Markdown 围栏端到端渲染与「源码 / 预览」双模组件', () => {
  it('chat-prose 将嵌套 ```tsx 的 ```markdown 及无语言 title="SKILL.md" / text SKILL.md 完整渲染在单个双模代码块中，不吞后续正文', () => {
    const nestedMd = [
      '```markdown',
      '# 组件说明',
      '',
      '```tsx',
      'export const Hello = () => <span>Hi</span>;',
      '```',
      '',
      '模板尾部说明。',
      '```',
      '',
      '这是代码块之外的后续正常正文。',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: nestedMd,
        isStreaming: false,
      }),
    );

    // 仅渲染 1 个双模 Markdown 代码块，且内部含 data-slot="code-block" 与完整内层代码与尾部说明
    expect((html.match(/data-slot="markdown-fenced-preview-block"/g) ?? []).length).toBe(1);
    expect((html.match(/data-slot="code-block"/g) ?? []).length).toBe(1);
    expect(html).toContain('data-view-mode="source"');
    expect(html).toContain('data-slot="markdown-fence-tab-source"');
    expect(html).toContain('data-slot="markdown-fence-tab-preview"');
    expect(html).toContain('export const Hello');
    expect(html).toContain('模板尾部说明。');
    // 后续正常正文正常留在代码块之外
    expect(html).toContain('<p>这是代码块之外的后续正常正文。</p>');

    // 无语言 title="SKILL.md" 与 text SKILL.md 同样不被 RAW_TEXT_LANGUAGES 劫持，正常渲染双模代码块与文件名
    for (const opener of ['``` title="SKILL.md"', '```text SKILL.md']) {
      const metaMd = `${opener}\n# 技能\n\`\`\`bash\necho ok\n\`\`\`\n\`\`\``;
      const metaHtml = renderToStaticMarkup(
        React.createElement(VerdorMarkdown, {
          profile: 'chat-prose',
          content: metaMd,
          isStreaming: false,
        }),
      );
      expect(metaHtml).toContain('data-slot="markdown-fenced-preview-block"');
      expect(metaHtml).not.toContain('data-slot="markdown-raw-code-block"');
      expect(metaHtml).toContain('SKILL.md');
    }

    // 纯 ```text 无元信息仍走裸 <pre data-slot="markdown-raw-code-block">
    const rawTextHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: '```text\nplain ascii\n```',
        isStreaming: false,
      }),
    );
    expect(rawTextHtml).toContain('data-slot="markdown-raw-code-block"');
  });

  it('FencedMarkdownBlock 支持流式到闭合原位保状态、源码/预览切换、复制纯原始源码（零升格反引号）与底部渐隐 from-card 遮罩', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const innerMarkdown = [
      '# 预览标题',
      '',
      '正文包含 **加粗** 与子代码块：',
      '',
      '```ts',
      'const count = 42;',
      '```',
      '',
      ...Array.from({ length: 12 }, (_, idx) => `第 ${idx + 1} 行说明`),
    ].join('\n');

    const renderPreview = (snippet: string) =>
      React.createElement(
        MarkdownPreviewContext.Provider,
        { value: { depth: 1, maxDepth: 1, renderPreview: null } },
        React.createElement(VerdorMarkdown, {
          content: snippet,
          profile: 'chat-prose',
          isStreaming: false,
        }),
      );

    // 1. 同一实例自流式未闭合态起挂载：锁源码态、展示 generating 脉冲标、隐藏预览切换钮，并在流式期切换自动换行
    const baseProps = {
      code: innerMarkdown,
      language: 'markdown',
      filename: 'README.md',
      scrollableMaxHeight: 240,
      renderPreview,
    };
    const blockHarness = mountHookHarness(hookBridge, FencedMarkdownBlock, {
      ...baseProps,
      isStreamingIncomplete: true,
    });
    const streamingHtml = renderToStaticMarkup(blockHarness.getTree() as React.ReactElement);
    expect(streamingHtml).toContain('data-view-mode="source"');
    expect(streamingHtml).toContain('data-slot="code-block-streaming-badge"');
    expect(streamingHtml).not.toContain('data-slot="markdown-fence-tab-preview"');
    // 确认内嵌 CodeBlock 使用 surface="card" 保留 from-card 渐隐而非隐形 from-transparent
    expect(streamingHtml).toContain('from-card');
    expect(streamingHtml).not.toContain('from-transparent');

    // 流式期关闭自动换行，随后原位闭合为 isStreamingIncomplete: false 验证 localWrap 100% 保留
    const wrapBtn = findElement(
      blockHarness.getTree(),
      (el) => el.type === 'button' && el.props['aria-pressed'] === true,
    );
    expect(wrapBtn).not.toBeNull();
    (wrapBtn!.props.onClick as () => void)();

    // 2. 原位闭合后交互：保留 localWrap=false -> 复制原始文本 -> 切预览 -> 再复制仍是纯源码 -> 切回源码仍保留 localWrap=false
    const closedTree = blockHarness.rerender({
      ...baseProps,
      isStreamingIncomplete: false,
    }) as React.ReactElement;
    expect(renderToStaticMarkup(closedTree)).toContain('data-code-wrap="false"');

    const sourceCopyBtn = findElement(
      closedTree,
      (el) => el.props['data-slot'] === 'markdown-fence-copy-button',
    );
    expect(sourceCopyBtn).not.toBeNull();
    await (sourceCopyBtn!.props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenLastCalledWith(innerMarkdown);
    expect(writeText.mock.calls[0]?.[0]).not.toContain('````');

    const previewTabBtn = findElement(
      closedTree,
      (el) => el.props['data-slot'] === 'markdown-fence-tab-preview',
    );
    expect(previewTabBtn).not.toBeNull();
    (previewTabBtn!.props.onClick as () => void)();
    const previewTree = blockHarness.rerender() as React.ReactElement;
    const previewHtml = renderToStaticMarkup(previewTree);
    expect(previewHtml).toContain('data-view-mode="preview"');
    expect(previewHtml).toContain('role="region"');
    expect(previewHtml).toContain('data-slot="markdown-fenced-preview-body"');
    expect(previewHtml).toContain('max-h-[480px]');
    expect(previewHtml).toContain('data-streamdown="heading-1"');
    expect(previewHtml).toContain('预览标题');
    expect(previewHtml).toContain('data-streamdown="strong"');

    // 预览态点击复制仍得到原始纯 Markdown 源码
    const previewCopyBtn = findElement(
      previewTree,
      (el) => el.props['data-slot'] === 'markdown-fence-copy-button',
    );
    await (previewCopyBtn!.props.onClick as () => Promise<void>)();
    expect(writeText).toHaveBeenLastCalledWith(innerMarkdown);

    // 切回源码态恢复 CodeBlock 且原自动换行偏好不丢失
    const sourceTabBtn = findElement(
      previewTree,
      (el) => el.props['data-slot'] === 'markdown-fence-tab-source',
    );
    (sourceTabBtn!.props.onClick as () => void)();
    const backToSourceHtml = renderToStaticMarkup(blockHarness.rerender() as React.ReactElement);
    expect(backToSourceHtml).toContain('data-view-mode="source"');
    expect(backToSourceHtml).toContain('data-code-wrap="false"');
    blockHarness.unmount();
  });

  it('防无限递归、TOC 隔离与 6 大 Profile 安全边界：嵌套预览深度限 1，plugin-sdui 禁越权，chat-thinking/file-hover/inert 关预览', () => {
    // 1. 深度限幅 maxDepth = 1：当外层已经位于 depth=1 时，内部再遇 ```markdown 仅回落纯 CodeBlock
    const nestedAgain = '```markdown\n# 二层嵌套\n```';
    const depthLimitedHtml = renderToStaticMarkup(
      React.createElement(
        MarkdownPreviewContext.Provider,
        { value: { depth: 1, maxDepth: 1, renderPreview: null } },
        React.createElement(VerdorMarkdown, {
          profile: 'chat-prose',
          content: nestedAgain,
          isStreaming: false,
        }),
      ),
    );
    expect(depthLimitedHtml).toContain('data-slot="code-block"');
    expect(depthLimitedHtml).not.toContain('data-slot="markdown-fenced-preview-block"');
    expect(depthLimitedHtml).not.toContain('data-slot="markdown-fence-tab-preview"');

    // 2. 通过 VerdorMarkdown 真实注入的 MarkdownPreviewContext.Provider 验证深度限 1 与 file-reader TOC 隔离
    const metas: MarkdownDocumentMeta[] = [];
    const readerHarness = mountHookHarness(hookBridge, VerdorMarkdown, {
      profile: 'file-reader',
      content: '# 文档真标题\n\n````markdown\n# 二级预览标题\n\n```markdown\n# 三级代码\n```\n````',
      onDocumentMetaChange: (m) => metas.push(m),
      isStreaming: false,
    });
    expect(metas).toHaveLength(1);
    expect(metas[0]?.headings.map((h) => h.text)).toEqual(['文档真标题']);

    const readerProviderEl = findElement(
      readerHarness.getTree(),
      (el) => el.type === MarkdownPreviewContext.Provider,
    );
    const readerPreviewVal = readerProviderEl?.props.value as {
      depth: number;
      maxDepth: number;
      renderPreview: ((md: string) => React.ReactNode) | null;
    };
    expect(readerPreviewVal.depth).toBe(0);
    expect(readerPreviewVal.maxDepth).toBe(1);
    expect(readerPreviewVal.renderPreview).toBeTypeOf('function');

    const nestedPreviewEl = readerPreviewVal.renderPreview!(
      '# 二级预览标题\n\n```markdown\n# 三级代码\n```',
    ) as React.ReactElement;
    // 验证预览外层已显式复位 InsideMarkdownPreContext 与 InsideMarkdownLinkContext 为 false，防止外层 <pre> 上下文穿透
    const resetPreProvider = findElement(
      nestedPreviewEl,
      (el) => el.type === InsideMarkdownPreContext.Provider && el.props.value === false,
    );
    const resetLinkProvider = findElement(
      nestedPreviewEl,
      (el) => el.type === InsideMarkdownLinkContext.Provider && el.props.value === false,
    );
    expect(resetPreProvider).not.toBeNull();
    expect(resetLinkProvider).not.toBeNull();

    const nestedPreviewHtml = renderToStaticMarkup(
      React.createElement(
        InsideMarkdownPreContext.Provider,
        { value: true },
        React.createElement(InsideMarkdownLinkContext.Provider, { value: true }, nestedPreviewEl),
      ),
    );
    expect(nestedPreviewHtml).toContain('二级预览标题');
    // file-reader 预览派生 chat-prose（extractToc: false），绝不向 DOM 注入 #二级预览标题 锚点亦不二次触发外层 onDocumentMetaChange
    expect(nestedPreviewHtml).not.toContain('id="二级预览标题"');
    expect(metas).toHaveLength(1);
    // 内部再遇 ```markdown 严格命中 maxDepth=1 回落纯 CodeBlock，绝不再渲染二级双模预览
    expect(nestedPreviewHtml).toContain('data-slot="code-block"');
    expect(nestedPreviewHtml).not.toContain('data-slot="markdown-fenced-preview-block"');
    readerHarness.unmount();

    // 3. chat-thinking / file-hover / inert 关闭预览切换，file-reader 保持严格 CommonMark 且开放合法 4 反引号块预览
    const validFourMd = '````markdown\n# 合法四反引号\n```ts\nconst x = 1;\n```\n````';
    for (const profile of ['chat-thinking', 'file-hover'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(VerdorMarkdown, {
          profile,
          content: validFourMd,
          isStreaming: false,
        }),
      );
      expect(html).toContain('data-slot="code-block"');
      expect(html).not.toContain('data-slot="markdown-fenced-preview-block"');
    }

    const inertHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'chat-prose',
        content: validFourMd,
        inert: true,
        isStreaming: false,
      }),
    );
    expect(inertHtml).not.toContain('data-slot="markdown-fenced-preview-block"');

    const readerHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-reader',
        content: `# 文档真标题\n\n${validFourMd}`,
        isStreaming: false,
      }),
    );
    expect(readerHtml).toContain('data-slot="markdown-fenced-preview-block"');
    expect(readerHtml).toContain('id="文档真标题"');
    expect(readerHtml).not.toContain('id="合法四反引号"');

    // 4. 通过 VerdorMarkdown(profile="plugin-sdui") 真实注入的 renderPreview 验证预览态锁死安全隔离（阻断 file:// 与 <verdor-ref>）
    const sduiHarness = mountHookHarness(hookBridge, VerdorMarkdown, {
      profile: 'plugin-sdui',
      content: validFourMd,
      baseDir: '/tmp/secret',
      workspaceRoot: '/tmp/secret',
      isStreaming: false,
    });
    const sduiProviderEl = findElement(
      sduiHarness.getTree(),
      (el) => el.type === MarkdownPreviewContext.Provider,
    );
    const sduiRenderPreview = (
      sduiProviderEl?.props.value as { renderPreview: ((md: string) => React.ReactNode) | null }
    ).renderPreview;
    expect(sduiRenderPreview).toBeTypeOf('function');
    const sduiMaliciousPreview = renderToStaticMarkup(
      sduiRenderPreview!(
        '[本地](file:///etc/passwd) <verdor-ref data-key="file:secret.ts" data-label="secret.ts"></verdor-ref> ![图](./secret.png)',
      ) as React.ReactElement,
    );
    expect(sduiMaliciousPreview).toContain('data-md-profile="plugin-sdui"');
    expect(sduiMaliciousPreview).not.toContain('href="file:///etc/passwd"');
    expect(sduiMaliciousPreview).not.toContain('secret.ts');
    expect(sduiMaliciousPreview).not.toContain('<img');
    sduiHarness.unmount();
  });
});

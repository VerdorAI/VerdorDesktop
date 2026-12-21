// @vitest-environment node
/**
 * BUG 0171 回归测试：复杂 YAML/TOML Frontmatter 悬浮预览紧凑收拢、点击展开保留缩进、`inert` 态降级、
 * 底部原始总行数统计以及跨模块共享提取一致性。
 */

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
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...args) : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...args) : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...args) : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...args) : actual.useEffect(...args)) as typeof actual.useEffect,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...args) : actual.useContext(...args)) as typeof actual.useContext,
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

import { extractMarkdownDocumentTitle } from '@/components/label-drag/editorDrop';
import {
  FrontmatterCard,
  VerdorMarkdown,
  extractFrontmatterDocument,
} from '@/components/markdown';
import {
  FileHoverCard,
  FileSnippetCache,
  type FileSnippetResult,
  type FileSnippetSource,
} from '@/features/link-preview';
import { useUiStore } from '@/stores/ui.store';

const SAMPLE_COMPLEX_MD = [
  '\uFEFF---',
  'id: kb-2026-0171',
  'title: 幽篁知识库规范',
  'status: rfc',
  'tags:',
  '- architecture',
  '- markdown',
  'relations:',
  '  - type: related_to',
  '    target: docs/design/0015-desktop-link-hover-card-design.md',
  '  - type: depends_on',
  '    target: docs/design/0023-desktop-markdown-rendering-mechanism-design.md',
  'metadata:',
  '  version: 2',
  '  reviewer: xiao_lfeng',
  'description: |',
  '  用于校验悬浮预览首屏展示正文',
  '  且展开后保留原始缩进与换行结构',
  '---',
  '',
  '# 正文首屏主标题',
  '',
  '这是悬浮预览首屏应当直接呈现的正文段落。',
].join('\n');

function collectText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (typeof node === 'object' && 'props' in node) {
    const props = (node as React.ReactElement<{ children?: React.ReactNode }>).props;
    return collectText(props?.children);
  }
  return '';
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  useUiStore.getState().reset();
});

describe('BUG 0171 · Markdown 悬浮预览复杂 Frontmatter 识别与紧凑收拢', () => {
  it('VerdorMarkdown(profile="file-hover") 默认单行紧凑收拢，首屏直出正文且 inert 态隐藏伪交互按钮', () => {
    const interactiveHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-hover',
        content: SAMPLE_COMPLEX_MD,
      }),
    );

    expect(interactiveHtml).toContain('data-slot="markdown-frontmatter"');
    expect(interactiveHtml).toContain('data-variant="compact"');
    expect(interactiveHtml).toContain('data-expanded="false"');
    expect(interactiveHtml).toContain('元数据 · 7 项');
    expect(interactiveHtml).toContain('data-slot="markdown-frontmatter-toggle"');
    expect(interactiveHtml).toContain('正文首屏主标题');
    // 默认收拢态不将复杂对象数组压平塞进首屏正文
    expect(interactiveHtml).not.toContain('target: docs/design/0015');

    const inertHtml = renderToStaticMarkup(
      React.createElement(VerdorMarkdown, {
        profile: 'file-hover',
        content: SAMPLE_COMPLEX_MD,
        inert: true,
      }),
    );

    expect(inertHtml).toContain('data-slot="markdown-frontmatter-count"');
    expect(inertHtml).not.toContain('data-slot="markdown-frontmatter-toggle"');
  });

  it('FrontmatterCard 紧凑态点击展开后以保留缩进换行的等宽只读块展示对象数组与嵌套映射', () => {
    const extracted = extractFrontmatterDocument(SAMPLE_COMPLEX_MD);
    expect(extracted).not.toBeNull();

    const FrontmatterCardInner = (FrontmatterCard as unknown as { type: React.FC<React.ComponentProps<typeof FrontmatterCard>> }).type;
    const harness = mountHookHarness(hookBridge, FrontmatterCardInner, {
      frontmatter: extracted!.frontmatter,
      variant: 'compact',
    });

    try {
      expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'markdown-frontmatter-body')).toBeNull();
      const toggle = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'markdown-frontmatter-toggle',
      );
      expect(toggle).not.toBeNull();

      const stopPropagation = vi.fn();
      (toggle!.props.onClick as (event: { stopPropagation: () => void }) => void)({
        stopPropagation,
      });
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      const expandedTree = harness.rerender();
      const body = findElement(
        expandedTree,
        (el) => el.props['data-slot'] === 'markdown-frontmatter-body',
      );
      expect(body).not.toBeNull();
      const bodyText = collectText(body);
      expect(bodyText).toContain('- type: related_to\n  target: docs/design/0015');
      expect(bodyText).toContain('version: 2\nreviewer: xiao_lfeng');
    } finally {
      harness.unmount();
    }
  });

  it('FileHoverCard 端到端渲染复杂 Frontmatter 文档时收拢元数据并保留原始总行数与收拢提示', async () => {
    const totalLines = SAMPLE_COMPLEX_MD.split('\n').length;
    const cache = new FileSnippetCache({ ttlMs: 15_000 });
    const snippet: FileSnippetResult = {
      filePath: 'docs/kb.md',
      resolvedPath: 'docs/kb.md',
      content: SAMPLE_COMPLEX_MD,
      language: 'markdown',
      sourceKind: 'workspace_rpc',
    };
    const source: FileSnippetSource = {
      readFileSnippet: vi.fn(async () => snippet),
    };

    const harness = mountHookHarness(hookBridge, FileHoverCard, {
      target: { filePath: 'docs/kb.md' },
      workspaceRoot: '/repo',
      cache,
      snippetSource: source,
    });

    try {
      await flushMicrotasks();
      const readyTree = harness.rerender();
      const text = collectText(readyTree);
      expect(text).toContain(`共 ${totalLines} 行 · 已直出排版`);
      expect(text).toContain('已收拢元数据');

      const mdEl = findElement(readyTree, (el) => el.type === VerdorMarkdown);
      expect(mdEl).not.toBeNull();
      expect(mdEl!.props.profile).toBe('file-hover');
      expect(mdEl!.props.inert).toBe(false);
    } finally {
      harness.unmount();
      cache.dispose();
    }
  });

  it('editorDrop.extractMarkdownDocumentTitle 共用共享解析器，兼容 UTF-8 BOM、复杂 YAML 与 TOML', () => {
    expect(extractMarkdownDocumentTitle(SAMPLE_COMPLEX_MD)).toBe('幽篁知识库规范');
    expect(
      extractMarkdownDocumentTitle('+++\ntitle = "TOML 标题"\n+++\n\n# 备选标题'),
    ).toBe('TOML 标题');
    expect(
      extractMarkdownDocumentTitle('---\nrelations:\n  - type: ref\n    target: a.md\n---\n\n# 回退一级标题'),
    ).toBe('回退一级标题');
  });
});

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import { SAMPLE_PNG_DATA_URL } from './helpers/link-preview-fixtures';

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

import {
  FileHoverCard,
  FileSnippetCache,
  classifySnippetReadError,
  defaultSessionFileSnippetSource,
} from '@/features/link-preview';
import * as runtimeModule from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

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
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

describe('FileHoverCard 图片预览与无权限双居中展示', () => {
  afterEach(() => {
    hookBridge.current = null;
    useWorkspaceStore.getState().reset();
    useSessionStore.getState().reset();
    useProjectStore.getState().reset();
    useUiStore.getState().reset();
    runtimeModule.resetVerdorClientForTests();
    vi.restoreAllMocks();
  });

  it('工作区与外部图片自动开启 allowBinaryImage 并渲染预览画布、隐藏换行按钮且卸载回收 ObjectURL', async () => {
    const cache = new FileSnippetCache({ ttlMs: 15_000 });
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const next = `blob:verdor-test/${createdUrls.length + 1}`;
      createdUrls.push(next);
      return next;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revokedUrls.push(url);
    });

    const readExternalSpy = vi.fn().mockResolvedValue({
      isBinary: true,
      textContent: '',
      binaryData: PNG_BYTES,
      detectedMime: 'image/png',
      truncated: false,
      totalBytes: 4096,
      resolvedPath: '/Users/dev/shots/preview.png',
    });
    vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
      readExternalFile: readExternalSpy,
    } as never);

    try {
      const harness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: '/Users/dev/shots/preview.png' },
        workspaceRoot: '/repo/demo',
        snippetSource: defaultSessionFileSnippetSource,
        cache,
      });

      await flushMicrotasks();
      harness.rerender();
      const tree = harness.rerender();

      expect(readExternalSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          path: '/Users/dev/shots/preview.png',
          allowBinaryImage: true,
        }),
      );
      const card = findElement(tree, (el) => el.props['data-slot'] === 'file-hover-card');
      expect(card?.props['data-mode']).toBe('image');
      expect(findElement(tree, (el) => el.props['data-slot'] === 'file-hover-wrap-toggle')).toBeNull();
      const img = findElement(tree, (el) => el.props['data-slot'] === 'file-hover-image-preview');
      expect(img?.props.src).toBe('blob:verdor-test/1');
      expect(collectText(tree)).toContain('PNG 图片');
      expect(collectText(tree)).toContain('4.0 KB');
      expect(findElement(tree, (el) => el.props['data-slot'] === 'file-hover-external-badge')).not.toBeNull();

      harness.unmount();
      expect(revokedUrls).toEqual(['blob:verdor-test/1']);
    } finally {
      cache.dispose();
    }
  });

  it('超过 2 MiB 的图片映射为 too_large；因权限不足（含 EPERM）无法读取时绝不回退工具日志且双居中呈现', async () => {
    const cache = new FileSnippetCache({ ttlMs: 15_000 });
    expect(classifySnippetReadError(new Error('EPERM: operation not permitted'))).toEqual({
      kind: 'unavailable',
      reason: 'permission_denied',
      retryable: false,
    });

    // 即使会话工具上下文存在同路径的文本输出，权限不足也绝不误显示旧日志
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        items: [
          {
            id: 'tool-1',
            kind: 'tool_call',
            toolName: 'read_file',
            inputJson: JSON.stringify({ path: '/Users/dev/private/secret.png' }),
            output: 'Showing binary file of type image/png',
            isError: false,
          } as never,
        ],
      },
    });

    const readExternalSpy = vi
      .fn()
      .mockRejectedValueOnce(new Error('PERMISSION_DENIED: EPERM operation not permitted'))
      .mockResolvedValueOnce({
        isBinary: true,
        textContent: '',
        binaryData: new Uint8Array(),
        detectedMime: 'image/png',
        truncated: true,
        totalBytes: 3 * 1024 * 1024,
        resolvedPath: '/Users/dev/shots/huge.png',
      });
    vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
      readExternalFile: readExternalSpy,
    } as never);

    try {
      const permHarness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: '/Users/dev/private/secret.png' },
        workspaceRoot: '/repo/demo',
        snippetSource: defaultSessionFileSnippetSource,
        cache,
      });
      await flushMicrotasks();
      const permTree = permHarness.rerender();

      const unavailable = findElement(
        permTree,
        (el) => el.props['data-slot'] === 'file-hover-unavailable',
      );
      expect(unavailable?.props['data-reason']).toBe('permission_denied');
      expect(unavailable?.props.className).toContain('items-center');
      expect(unavailable?.props.className).toContain('justify-center');
      expect(unavailable?.props.className).toContain('text-center');
      expect(collectText(permTree)).toContain('暂无权限读取该图片内容');
      expect(collectText(permTree)).not.toContain('Showing binary file');
      expect(findElement(permTree, (el) => el.props['data-slot'] === 'file-hover-wrap-toggle')).toBeNull();
      permHarness.unmount();

      const hugeHarness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: '/Users/dev/shots/huge.png' },
        workspaceRoot: '/repo/demo',
        snippetSource: defaultSessionFileSnippetSource,
        cache,
      });
      await flushMicrotasks();
      const hugeTree = hugeHarness.rerender();
      const hugeUnavailable = findElement(
        hugeTree,
        (el) => el.props['data-slot'] === 'file-hover-unavailable',
      );
      expect(hugeUnavailable?.props['data-reason']).toBe('too_large');
      expect(collectText(hugeTree)).toContain('图片体积超出悬浮预览上限');
      hugeHarness.unmount();
    } finally {
      cache.dispose();
    }
  });

  it('静态缓存注入图片 data URL 与 SVG 预览/源码模式切换正常渲染', () => {
    const cache = new FileSnippetCache();
    cache.set('/repo\nassets/diagram.png', {
      filePath: 'assets/diagram.png',
      content: '',
      imageDataUrl: SAMPLE_PNG_DATA_URL,
      imageMime: 'image/png',
      totalBytes: 12_800,
      sourceKind: 'custom',
    });

    const pngHtml = renderToStaticMarkup(
      <FileHoverCard
        target={{ filePath: 'assets/diagram.png' }}
        workspaceRoot="/repo"
        cache={cache}
      />,
    );
    expect(pngHtml).toContain('data-mode="image"');
    expect(pngHtml).toContain('data-slot="file-hover-image-stage"');
    expect(pngHtml).toContain('data-slot="file-hover-image-preview"');
    expect(pngHtml).toContain('PNG 图片');
    expect(pngHtml).not.toContain('data-slot="file-hover-wrap-toggle"');

    // SVG 默认预览图片且提供源码切换按钮
    const svgCache = new FileSnippetCache();
    svgCache.set('/repo\nassets/logo.svg', {
      filePath: 'assets/logo.svg',
      content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>',
      imageMime: 'image/svg+xml',
      sourceKind: 'custom',
    });
    const svgHarness = mountHookHarness(hookBridge, FileHoverCard, {
      target: { filePath: 'assets/logo.svg' },
      workspaceRoot: '/repo',
      cache: svgCache,
    });
    const svgTree = svgHarness.getTree();
    const toggleBtn = findElement(svgTree, (el) => el.props['data-slot'] === 'file-hover-svg-mode');
    expect(toggleBtn).not.toBeNull();
    (toggleBtn!.props.onClick as () => void)();
    const sourceTree = svgHarness.rerender();
    const card = findElement(sourceTree, (el) => el.props['data-slot'] === 'file-hover-card');
    expect(card?.props['data-mode']).toBe('file');
    expect(findElement(sourceTree, (el) => el.props['data-slot'] === 'file-hover-wrap-toggle')).not.toBeNull();
    svgHarness.unmount();
    cache.dispose();
    svgCache.dispose();
  });
});

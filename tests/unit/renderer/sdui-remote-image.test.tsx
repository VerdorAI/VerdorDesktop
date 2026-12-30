// @vitest-environment node
/**
 * GitHub SDUI 正文图片零 CSP 放宽代理渲染、宽度保真、行内徽章与灯箱预览单元测试
 * （严守 `spec/0003` 单文件 <= 400 行、零跳过、零模拟假数据）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x)) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x)) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x)) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x)) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x)) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x)) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x)) as typeof a.useContext,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  RemoteImageResolverContext,
  SafeMarkdownImage,
  type RemoteImageResolverContextValue,
  type SafeMarkdownImageProps,
} from '@/components/markdown';
import { useMediaLightboxStore } from '@/components/common/mediaLightbox.store';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import {
  extractImageResolveDataKey,
  isSafeSduiMediaDataUrl,
  resetSduiRemoteImageResolverForTests,
  useSduiRemoteImageResolverValue,
} from '@/features/plugins/sdui/primitives/SduiRemoteImageResolver';
import { usePluginStore } from '@/stores/plugin.store';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
const TINY_SVG_DATA_URL =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==';

const RawSafeMarkdownImage = (
  SafeMarkdownImage as unknown as { type: React.FC<SafeMarkdownImageProps> }
).type;

function withHostAndResolver<T>(
  resolver: RemoteImageResolverContextValue | null,
  fn: () => T,
): T {
  const hostCtx = sduiContext.SduiHostContext as unknown as {
    _currentValue: sduiContext.SduiHostContextValue;
  };
  const remoteCtx = RemoteImageResolverContext as unknown as {
    _currentValue: RemoteImageResolverContextValue | null;
  };
  const prevHost = hostCtx._currentValue;
  const prevRemote = remoteCtx._currentValue;
  hostCtx._currentValue = {
    pluginId: 'verdor-github',
    workspaceRoot: '/ws/repo',
    sessionId: 'sess-1',
    viewId: 'pr-VerdorAI/VerdorDesktop#42',
    slot: 'sheet',
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
  };
  remoteCtx._currentValue = resolver;
  try {
    return fn();
  } finally {
    hostCtx._currentValue = prevHost;
    remoteCtx._currentValue = prevRemote;
  }
}

describe('SDUI remote image resolver & SafeMarkdownImage zero-CSP-relaxation rendering', () => {
  const origQueryPluginData = usePluginStore.getState().queryPluginData;

  beforeEach(() => {
    resetSduiRemoteImageResolverForTests();
    useMediaLightboxStore.getState().close();
  });

  afterEach(() => {
    hookBridge.current = null;
    usePluginStore.setState({ queryPluginData: origQueryPluginData });
    resetSduiRemoteImageResolverForTests();
  });

  it('validates allowed data URLs, extracts imageResolveDataKey, deduplicates in-flight RPCs, and caches results', async () => {
    expect(isSafeSduiMediaDataUrl(TINY_PNG_DATA_URL)).toBe(true);
    expect(isSafeSduiMediaDataUrl(TINY_SVG_DATA_URL)).toBe(true);
    expect(isSafeSduiMediaDataUrl('https://github.com/user-attachments/assets/abc')).toBe(false);
    expect(isSafeSduiMediaDataUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(extractImageResolveDataKey('{"imageResolveDataKey":"images:resolve"}')).toBe('images:resolve');
    expect(extractImageResolveDataKey('not-json')).toBe('');

    const calls: Array<{ dataKey: string; paramsJson?: string }> = [];
    usePluginStore.setState({
      queryPluginData: vi.fn(async (req) => {
        calls.push({ dataKey: req.dataKey, paramsJson: req.paramsJson });
        return {
          notModified: false,
          etag: 'etag-img-1',
          payloadJson: JSON.stringify({
            ok: true,
            url: 'https://github.com/user-attachments/assets/51f57613-7218-4b78-b6a5-3c1a2e4f0e1a',
            dataUrl: TINY_PNG_DATA_URL,
            mimeType: 'image/png',
          }),
          staleAfterMs: 1800000,
          errorMessage: '',
          errorReason: '',
        };
      }),
    });

    let resolverValue: RemoteImageResolverContextValue | null = null;
    const Probe: React.FC = () => {
      resolverValue = useSduiRemoteImageResolverValue('images:resolve');
      return null;
    };
    const harness = withHostAndResolver(null, () => mountHookHarness(hookBridge, Probe, {}));
    expect(resolverValue).toBeTruthy();

    const targetUrl = 'https://github.com/user-attachments/assets/51f57613-7218-4b78-b6a5-3c1a2e4f0e1a';
    const [r1, r2] = await Promise.all([
      resolverValue!.resolveRemoteImage(targetUrl),
      resolverValue!.resolveRemoteImage(targetUrl),
    ]);
    expect(r1?.dataUrl).toBe(TINY_PNG_DATA_URL);
    expect(r2?.dataUrl).toBe(TINY_PNG_DATA_URL);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.dataKey).toBe('images:resolve');

    // 命中同步窥探缓存（零微任务闪屏）且再次 resolve 不发 RPC
    expect(resolverValue!.peekRemoteImage?.(targetUrl)?.dataUrl).toBe(TINY_PNG_DATA_URL);
    const r3 = await resolverValue!.resolveRemoteImage(targetUrl);
    expect(r3?.dataUrl).toBe(TINY_PNG_DATA_URL);
    expect(calls).toHaveLength(1);
    harness.unmount();
  });

  it('resolves GitHub images to CSP-safe data URLs, honors width, opens lightbox, and keeps linked badges inline', async () => {
    const githubShotUrl = 'https://github.com/user-attachments/assets/51f57613-7218-4b78-b6a5-3c1a2e4f0e1a';
    const resolver: RemoteImageResolverContextValue = {
      autoLoad: true,
      resolveRemoteImage: vi.fn(async (url: string) =>
        url === githubShotUrl ? { dataUrl: TINY_PNG_DATA_URL, mimeType: 'image/png' } : null,
      ),
    };

    const harness = withHostAndResolver(resolver, () =>
      mountHookHarness(hookBridge, RawSafeMarkdownImage, {
        src: githubShotUrl,
        alt: 'PR Screenshot',
        width: '480',
        imagePolicy: 'guarded-remote',
      }),
    );

    // 等待异步解析完成并重渲染
    await Promise.resolve();
    await Promise.resolve();
    const rawTree = withHostAndResolver(resolver, () => harness.rerender());
    // 展开无状态内部子组件 RenderImageWithLightbox 以核验真实 button / img 节点
    const renderedTree =
      React.isValidElement(rawTree) && typeof rawTree.type === 'function'
        ? (rawTree.type as (p: unknown) => React.ReactNode)(rawTree.props)
        : rawTree;

    const triggerBtn = findElement(
      renderedTree,
      (el) => el.props['data-slot'] === 'markdown-image-trigger',
    );
    const imgEl = findElement(renderedTree, (el) => el.type === 'img');
    expect(triggerBtn).toBeTruthy();
    expect(imgEl?.props.src).toBe(TINY_PNG_DATA_URL);
    expect((imgEl?.props.style as { width?: string } | undefined)?.width).toBe('480px');

    // 点击图片进入全局灯箱查看器
    (triggerBtn!.props.onClick as () => void)();
    expect(useMediaLightboxStore.getState().open).toBe(true);
    expect(useMediaLightboxStore.getState().items[0]).toMatchObject({
      kind: 'image',
      name: 'PR Screenshot',
      src: TINY_PNG_DATA_URL,
    });
    harness.unmount();

    // 链接内徽章（insideLink=true）+ 同步缓存命中：直出裸 <img>（无嵌套 <button>），绝不直出 https://
    const cachedResolver: RemoteImageResolverContextValue = {
      autoLoad: true,
      peekRemoteImage: () => ({ dataUrl: TINY_SVG_DATA_URL, mimeType: 'image/svg+xml' }),
      resolveRemoteImage: async () => ({ dataUrl: TINY_SVG_DATA_URL, mimeType: 'image/svg+xml' }),
    };
    const badgeHtml = renderToStaticMarkup(
      React.createElement(
        RemoteImageResolverContext.Provider,
        { value: cachedResolver },
        React.createElement(SafeMarkdownImage, {
          src: 'https://img.shields.io/badge/build-passing-green',
          alt: 'build',
          insideLink: true,
          imagePolicy: 'guarded-remote',
        }),
      ),
    );
    expect(badgeHtml).toContain(`src="${TINY_SVG_DATA_URL}"`);
    expect(badgeHtml).not.toContain('data-slot="markdown-image-trigger"');
    expect(badgeHtml).not.toContain('https://img.shields.io');

    // 解析失败时安全降级，绝不向 DOM 透出 https:// <img> 触发 CSP 报错
    const failResolver: RemoteImageResolverContextValue = {
      autoLoad: true,
      resolveRemoteImage: async () => null,
    };
    const failHarness = withHostAndResolver(failResolver, () =>
      mountHookHarness(hookBridge, RawSafeMarkdownImage, {
        src: 'https://unknown.example.com/broken.png',
        alt: 'Broken',
        imagePolicy: 'guarded-remote',
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    const failTree = withHostAndResolver(failResolver, () => failHarness.rerender());
    expect(findElement(failTree, (el) => el.props['data-slot'] === 'markdown-image-fallback')).toBeTruthy();
    expect(findElement(failTree, (el) => el.type === 'img')).toBeNull();
    failHarness.unmount();
  });
});

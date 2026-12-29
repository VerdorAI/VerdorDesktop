// @vitest-environment node
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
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
    useSyncExternalStore: ((...a: Parameters<typeof actual.useSyncExternalStore>) =>
      hookBridge.current ? a[1]() : actual.useSyncExternalStore(...a)) as typeof actual.useSyncExternalStore,
    useId: (() => (hookBridge.current ? 'test-id' : actual.useId())) as typeof actual.useId,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { extractValidDiffLineRanges, sanitizeDiffSelectedLines } from '@/components/common/DiffViewer';
import {
  isImageFilePath,
  useResolvedImageAsset,
  type ResolvedImageAssetState,
} from '@/components/common/mediaAssetLoader';
import { openMediaLightbox, useMediaLightboxStore } from '@/components/common/mediaLightbox.store';
import { SafeMarkdownImage, type SafeMarkdownImageProps } from '@/components/markdown';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import {
  COMPOSER_STACK_GRID_THRESHOLD,
  ComposerAttachments,
  type ExternalAttachmentItem,
} from '@/features/composer/ComposerAttachments';
import { classifyLinkTarget, linkPreviewCache } from '@/features/link-preview';
import { ResolvedSmartThreadLink } from '@/features/link-preview/SmartThreadLink';
import { MotionFeatureBoundary } from '@/lib/motion';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import {
  buildReviewQuoteUpdate,
  useWorkspaceStore,
  type ComposerQuote,
  type PendingReviewComment,
} from '@/stores/workspace.store';

function makeExternalImage(idx: number): ExternalAttachmentItem {
  return {
    id: `img-${idx}`,
    kind: 'image',
    name: `screenshot-${idx}.png`,
    sizeLabel: '128 KB',
    previewUrl: 'data:image/png;base64,iVBORw0KGgo=',
  };
}

function makeReviewBatchQuote(id: string, comments: readonly PendingReviewComment[]): ComposerQuote {
  return { id, kind: 'review_comments', sourceSessionId: 'sess-media', ...buildReviewQuoteUpdate(comments) };
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

describe('Unified Composer Right Stack, Timeline Above-Bubble Media & Lightbox', () => {
  afterEach(() => {
    useMediaLightboxStore.getState().close();
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
    resetVerdorClientForTests();
    vi.restoreAllMocks();
  });

  it('彻底废弃顶栏，并将多次发布的审阅批次与图片统一收口右侧堆叠（<=8 扇形，>8 网格）', () => {
    const batch1 = makeReviewBatchQuote('q-batch-1', [
      { id: 'r1', workspaceRoot: '/repo', filePath: 'a.ts', startLine: 1, endLine: 3, comment: '修复边界' },
      { id: 'r2', workspaceRoot: '/repo', filePath: 'b.ts', startLine: 8, endLine: 8, comment: '补充类型' },
    ]);
    const batch2 = makeReviewBatchQuote('q-batch-2', [
      { id: 'r3', workspaceRoot: '/repo', filePath: 'c.ts', startLine: 12, endLine: 15, comment: '清理日志' },
    ]);

    const fanHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ComposerAttachments externalFiles={[makeExternalImage(1), makeExternalImage(2)]} quotes={[batch1, batch2]} />
      </MotionFeatureBoundary>,
    );
    expect(fanHtml).not.toContain('composer-attachments-tray');
    expect(fanHtml).toContain('data-slot="composer-attachment-stack"');
    expect(fanHtml).toContain('data-stack-mode="fan"');
    expect(fanHtml).toMatch(/data-slot="composer-attachment-stack-count"[^>]*>4</);

    const manyFiles = Array.from({ length: COMPOSER_STACK_GRID_THRESHOLD + 1 }, (_, i) => makeExternalImage(i + 1));
    const gridHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ComposerAttachments externalFiles={manyFiles} />
      </MotionFeatureBoundary>,
    );
    expect(gridHtml).toContain('data-stack-mode="grid"');
    expect(gridHtml).toMatch(
      new RegExp(`data-slot="composer-attachment-stack-count"[^>]*>${COMPOSER_STACK_GRID_THRESHOLD + 1}<`),
    );
  });

  it('时间轴用户消息把多媒体置于气泡上方（图片不设 data-open-file，多图默认横向堆叠）', () => {
    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <MessageTurn
          turn={{
            turnId: 't-media-1',
            status: 'completed',
            startedUnixMs: 1,
            items: [
              {
                id: 'm-media-1',
                kind: 'user',
                turnId: 't-media-1',
                text: '看看这两张截图',
                timestampUnixMs: 1,
                attachments: [
                  { name: 'shot-a.png', mimeType: 'image/png', kind: 'ATTACHMENT_KIND_IMAGE', localPath: '/tmp/shot-a.png', sizeBytes: 2048, thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
                  { name: 'shot-b.png', mimeType: 'image/png', kind: 'ATTACHMENT_KIND_IMAGE', localPath: '/tmp/shot-b.png', sizeBytes: 4096, thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
                ],
              },
            ],
          }}
        />
      </MotionFeatureBoundary>,
    );
    const mediaPos = html.indexOf('data-slot="user-message-attachments"');
    const bubblePos = html.indexOf('data-slot="user-message"');
    expect(mediaPos).toBeGreaterThan(-1);
    expect(bubblePos).toBeGreaterThan(mediaPos);
    expect(html).toContain('data-timeline-media-mode="collapsed-stack"');
    expect(html).not.toContain('data-open-file="true"');
    expect(html).toContain('看看这两张截图');
  });

  it('isImageFilePath 收敛至前后端完整解码格式，且 removeItem 正确钳位与收口', () => {
    for (const ok of ['a.png', 'b.JPG', 'c.jpeg', 'd.gif', 'e.webp?v=1', 'f.ico', 'g.svg#id']) {
      expect(isImageFilePath(ok), ok).toBe(true);
    }
    for (const reject of ['raw.heic', 'raw.heif', 'scan.tiff', 'scan.tif', 'hero.avif', 'old.bmp', 'src/App.tsx']) {
      expect(isImageFilePath(reject), reject).toBe(false);
    }

    openMediaLightbox(
      [
        { id: 'i1', kind: 'image', name: 'a.png', src: 'data:image/png;base64,AA==' },
        { id: 'i2', kind: 'image', name: 'b.png', src: 'data:image/png;base64,BB==' },
        { id: 'i3', kind: 'image', name: 'c.png', src: 'data:image/png;base64,CC==' },
      ],
      2,
    );
    useMediaLightboxStore.getState().removeItem('non-existent');
    expect(useMediaLightboxStore.getState().items).toHaveLength(3);
    useMediaLightboxStore.getState().removeItem('i1');
    expect(useMediaLightboxStore.getState().items.map((x) => x.id)).toEqual(['i2', 'i3']);
    expect(useMediaLightboxStore.getState().activeIndex).toBe(1);
    useMediaLightboxStore.getState().removeItem('i3');
    expect(useMediaLightboxStore.getState().open).toBe(true);
    expect(useMediaLightboxStore.getState().activeIndex).toBe(0);
    useMediaLightboxStore.getState().removeItem('i2');
    expect(useMediaLightboxStore.getState().open).toBe(false);
    expect(useMediaLightboxStore.getState().items).toEqual([]);
  });

  it('extractValidDiffLineRanges 与 sanitizeDiffSelectedLines 彻底拦断 Hunk 外行号崩溃', () => {
    const patch = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -50,3 +52,4 @@',
      ' const keep = 1;',
      '-const oldVal = 2;',
      '+const nextVal = 2;',
      '+const extra = 3;',
      ' const tail = 4;',
    ].join('\n');
    const ranges = extractValidDiffLineRanges(patch);
    expect(ranges.deletions).toEqual([{ start: 50, end: 52 }]);
    expect(ranges.additions).toEqual([{ start: 52, end: 55 }]);
    expect(ranges.firstValidLine).toEqual({ line: 52, side: 'additions' });
    expect(sanitizeDiffSelectedLines({ start: 1, end: 1 }, ranges)).toBeNull();
    expect(sanitizeDiffSelectedLines({ start: 52, end: 99, side: 'additions' }, ranges)).toBeNull();
    expect(sanitizeDiffSelectedLines({ start: 52, end: 55, side: 'additions' }, ranges)).toEqual({
      start: 52,
      end: 55,
      side: 'additions',
    });

    const delOnly = extractValidDiffLineRanges('@@ -5,2 +5,0 @@\n-a\n-b\n');
    expect(delOnly.firstValidLine).toEqual({ line: 5, side: 'deletions' });
    expect(sanitizeDiffSelectedLines({ start: 5, end: 6 }, delOnly)).toEqual({
      start: 5,
      end: 6,
      side: 'deletions',
      endSide: 'deletions',
    });
    expect(sanitizeDiffSelectedLines({ start: 5, end: 6, side: 'additions' }, delOnly)).toBeNull();

    const truncated = extractValidDiffLineRanges('@@ -10,50 +10,50 @@\n line10\n+line11\n');
    expect(truncated.additions).toEqual([{ start: 10, end: 11 }]);
    expect(sanitizeDiffSelectedLines({ start: 10, end: 30, side: 'additions' }, truncated)).toBeNull();
  });

  it('useResolvedImageAsset 切图竞态立即清陈旧 blob URL，并透传 2 MiB truncated 状态', async () => {
    let seq = 0;
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:file:///asset-${++seq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
      revoked.push(u);
    });

    let resolveSecond!: (value: unknown) => void;
    const readWorkspaceFile = vi
      .fn()
      .mockResolvedValueOnce({
        detectedMime: 'image/png',
        binaryData: new Uint8Array([137, 80, 78, 71]),
        textContent: '',
        truncated: false,
      })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    setVerdorClientForTests({ readWorkspaceFile } as unknown as VerdorClient);

    let latest!: ResolvedImageAssetState;
    function AssetProbe(props: { readonly localPath: string }) {
      latest = useResolvedImageAsset({
        enabled: true,
        localPath: props.localPath,
        workspaceRoot: '/repo',
        preferFullResolution: true,
      });
      return null;
    }

    const harness = mountHookHarness(hookBridge, AssetProbe, { localPath: 'a.png' });
    try {
      await flushMicrotasks(6);
      harness.rerender();
      expect(latest.src).toBe('blob:file:///asset-1');

      // 切换至 b.png：渲染当下立即清空陈旧 asset-1，不出现已 revoke 裂图，随后进入 loading
      harness.rerender({ localPath: 'b.png' });
      expect(revoked).toContain('blob:file:///asset-1');
      expect(latest.src).toBeNull();
      harness.rerender({ localPath: 'b.png' });
      expect(latest.loading).toBe(true);

      resolveSecond({ detectedMime: 'image/png', binaryData: new Uint8Array(), textContent: '', truncated: true });
      await flushMicrotasks(6);
      harness.rerender({ localPath: 'b.png' });
      expect(latest.src).toBeNull();
      expect(latest.truncated).toBe(true);
      expect(latest.error).toBe(true);
    } finally {
      harness.unmount();
    }
  });

  it('SafeMarkdownImage 与 SmartThreadLink 图片直达全屏灯箱，且 ComposerAttachments Escape 不劫持灯箱/批注编辑', () => {
    useUiStore.setState({ webPreviewEnabled: true });
    const RawSafeImg = (SafeMarkdownImage as unknown as { type: React.FC<SafeMarkdownImageProps> }).type;
    const imgHarness = mountHookHarness(hookBridge, RawSafeImg, {
      src: 'https://cdn.example/photo.png',
      alt: '架构总览',
      imagePolicy: 'workspace-and-guarded-remote',
    });
    try {
      const html = renderToStaticMarkup(imgHarness.getTree() as React.ReactElement);
      expect(html).not.toContain('markdown-image-lightbox');
      expect(html).toContain('data-slot="markdown-image-trigger"');
      (imgHarness.getTree() as React.ReactElement<{ onOpenLightbox?: () => void }>).props.onOpenLightbox?.();
      expect(useMediaLightboxStore.getState().open).toBe(true);
      expect(useMediaLightboxStore.getState().items[0]).toMatchObject({ kind: 'image', name: '架构总览', src: 'https://cdn.example/photo.png' });
    } finally {
      imgHarness.unmount();
      useMediaLightboxStore.getState().close();
    }

    const openRightSpy = vi.spyOn(useWorkspaceStore.getState(), 'openRightSideForFile');
    const route = classifyLinkTarget('docs/diagram.png');
    if (route.kind !== 'file') throw new Error('expected file route');
    const linkHarness = mountHookHarness(hookBridge, ResolvedSmartThreadLink, {
      href: 'docs/diagram.png',
      route,
      rawFilePath: 'docs/diagram.png',
      hostId: 'local',
      workspaceRoot: '/repo',
      webPreviewEnabled: true,
      cache: linkPreviewCache,
      children: 'diagram.png',
    });
    try {
      const hoverEl = findElement(linkHarness.getTree(), (el) => typeof el.props.onLinkClick === 'function')!;
      const preventDefault = vi.fn();
      (hoverEl.props.onLinkClick as (ev: { defaultPrevented: boolean; preventDefault: () => void }) => void)({
        defaultPrevented: false,
        preventDefault,
      });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(openRightSpy).not.toHaveBeenCalled();
      expect(useMediaLightboxStore.getState().items[0]).toMatchObject({ id: 'md-smart-img:docs/diagram.png', kind: 'image', localPath: 'docs/diagram.png' });
    } finally {
      linkHarness.unmount();
      useMediaLightboxStore.getState().close();
    }

    const keyListeners: Array<(ev: KeyboardEvent) => void> = [];
    const prevWindow = globalThis.window;
    const prevDoc = globalThis.document;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        innerWidth: 1280,
        innerHeight: 800,
        setTimeout,
        clearTimeout,
        addEventListener: (t: string, fn: (ev: KeyboardEvent) => void) => { if (t === 'keydown') keyListeners.push(fn); },
        removeEventListener: vi.fn(),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn(), body: { nodeType: 1 } },
    });
    try {
      const stackHarness = mountHookHarness(hookBridge, ComposerAttachments, { externalFiles: [makeExternalImage(1), makeExternalImage(2)] });
      try {
        const trigger = findElement(stackHarness.getTree(), (el) => el.props['data-slot'] === 'composer-attachment-stack')!;
        const refObj = (trigger as unknown as { props: { ref?: { current: unknown } } }).props.ref;
        if (refObj) refObj.current = { getBoundingClientRect: () => ({ left: 1144, right: 1200, top: 700, bottom: 750, width: 56, height: 50 }) };
        (trigger.props.onClick as (ev: { preventDefault: () => void; stopPropagation: () => void }) => void)({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
        stackHarness.rerender();
        stackHarness.rerender();
        const rootChildren = (stackHarness.getTree() as React.ReactElement<{ children?: unknown[] }>).props.children ?? [];
        const fanEl = (rootChildren.find((c) => Boolean(c && typeof c === 'object' && 'children' in (c as object))) as { children?: React.ReactElement<{ 'data-slot'?: string; className?: string; style?: React.CSSProperties }> } | undefined)?.children;
        expect(fanEl?.props['data-slot']).toBe('composer-media-fan');
        expect(fanEl?.props.className).toContain('overflow-visible');
        expect(fanEl?.props.className).not.toContain('overflow-y-auto');
        expect(fanEl?.props.style?.maxHeight).toBeUndefined();

        const escPrevent = vi.fn();
        const escStop = vi.fn();
        openMediaLightbox([{ id: 'm1', kind: 'image', name: 'x.png' }]);
        keyListeners.forEach((fn) => fn({ key: 'Escape', preventDefault: escPrevent, stopPropagation: escStop } as unknown as KeyboardEvent));
        expect(escPrevent).not.toHaveBeenCalled();

        useMediaLightboxStore.getState().close();
        keyListeners.forEach((fn) => fn({
          key: 'Escape',
          target: { closest: (sel: string) => (sel.includes('inline-review-comment-textarea') ? {} : null) },
          preventDefault: escPrevent,
          stopPropagation: escStop,
        } as unknown as KeyboardEvent));
        expect(escPrevent).not.toHaveBeenCalled();
        expect(escStop).not.toHaveBeenCalled();
      } finally {
        stackHarness.unmount();
      }
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: prevWindow });
      Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: prevDoc });
    }
  });
});

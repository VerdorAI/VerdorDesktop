import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizePreviewLinkResponse,
  type LinkCardData,
  type PluginLinkPatternRule,
  type PreviewLinkResult,
} from '@shared/types/index';
import type { ZephyrDesktopApi } from '@shared/contracts/desktop-api';
import { PluginRpcService } from '../../../src/main/rpc/services/plugin.service';
import type { GrpcClientPool, NodeRpcConnection } from '../../../src/main/rpc/client-pool';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import {
  FILE_PREVIEW_CONTEXT_BEFORE_LINES,
  FILE_PREVIEW_MAX_CHARS,
  FILE_PREVIEW_MAX_LINES,
  FILE_PREVIEW_MAX_LINE_CHARS,
  FileSnippetCache,
  LINK_PREVIEW_CACHE_CAPACITY,
  LinkPreviewCache,
  SmartThreadLink,
  UniversalLinkCard,
  buildLinkPreviewCacheKey,
  classifyLinkTarget,
  clusterClientRectsByLine,
  createInlineVirtualAnchor,
  deriveLinkCitationText,
  getLinkCardToneStyle,
  isPreviewablePublicWebUrl,
  matchPluginLinkRules,
  parseLocalFileHref,
  resolveInlineAnchorRect,
  sliceFilePreviewWindow,
  type RectLike,
} from '@/features/link-preview';
import { createElectronAdapter } from '@/platform/electron-adapter';
import { createWebAdapter } from '@/platform/web-adapter';
import { useUiStore } from '@/stores/ui.store';
import type { TimelineTurn } from '@/entities/timeline/index';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeCard(overrides: Partial<LinkCardData> = {}): LinkCardData {
  return {
    template: 'summary',
    label: 'verdor.dev',
    end: '#142',
    title: 'Verdor HoverCard Design',
    subtitle: 'Unified 5-template LinkCard',
    body: 'Preview card rendered across Electron and static Web adapters.',
    badges: [
      { text: 'Open', tone: 'primary' },
      { text: 'Pending', tone: 'amber' },
    ],
    fields: [
      { label: 'Author', value: 'xiao_lfeng', mono: true },
      { label: 'Diff', value: '+120 -18', mono: true },
    ],
    footerText: 'verdor.dev',
    footerIconDataUrl: SAMPLE_PNG_DATA_URL,
    ...overrides,
  };
}

describe('HoverCard / LinkCard (design/0015) full-stack suite', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  describe('Five-way link router & SSRF pre-filter', () => {
    const pluginRules: PluginLinkPatternRule[] = [
      {
        pluginId: 'linear-plugin',
        ruleId: 'linear-issue',
        patterns: ['https://linear.app/{team}/issue/{issueId}'],
        icon: 'hash',
      },
    ];

    it('guards streamdown:incomplete-link and empty hrefs into incomplete route', () => {
      expect(classifyLinkTarget('streamdown:incomplete-link').kind).toBe('incomplete');
      expect(classifyLinkTarget('').kind).toBe('incomplete');
      expect(classifyLinkTarget('   ').kind).toBe('incomplete');
      expect(classifyLinkTarget(undefined).kind).toBe('incomplete');
    });

    it('parses local workspace file paths and line ranges across colon, hash, and file:// forms', () => {
      expect(parseLocalFileHref('src/a.ts:42')).toEqual({
        filePath: 'src/a.ts',
        startLine: 42,
      });
      expect(parseLocalFileHref('src/a.ts:42-60')).toEqual({
        filePath: 'src/a.ts',
        startLine: 42,
        endLine: 60,
      });
      expect(parseLocalFileHref('./foo/bar.go#L12-L20')).toEqual({
        filePath: './foo/bar.go',
        startLine: 12,
        endLine: 20,
      });
      expect(parseLocalFileHref('file:///Users/dev/project/main.rs#L10-L25')).toEqual({
        filePath: '/Users/dev/project/main.rs',
        startLine: 10,
        endLine: 25,
      });
      expect(parseLocalFileHref('README.md:12')).toEqual({
        filePath: 'README.md',
        startLine: 12,
      });

      const routed = classifyLinkTarget('src/renderer/app.tsx:18-36');
      expect(routed.kind).toBe('file');
      if (routed.kind === 'file') {
        expect(routed.file).toEqual({
          filePath: 'src/renderer/app.tsx',
          startLine: 18,
          endLine: 36,
        });
        expect(deriveLinkCitationText(routed)).toBe('src/renderer/app.tsx:18-36');
      }
    });

    it('matches declarative pluginLinkRules purely on data with parameter extraction', () => {
      const matched = matchPluginLinkRules(
        'https://linear.app/verdor/issue/VER-142?tab=comments',
        pluginRules,
      );
      expect(matched).not.toBeNull();
      expect(matched?.pluginId).toBe('linear-plugin');
      expect(matched?.params).toEqual({ team: 'verdor', issueId: 'VER-142' });

      const routed = classifyLinkTarget('https://linear.app/verdor/issue/VER-142', {
        pluginLinkRules: pluginRules,
      });
      expect(routed.kind).toBe('plugin');
    });

    it('routes built-in GitHub PR/Issue and verdor/zephyr session/artifact links', () => {
      const pr = classifyLinkTarget('https://github.com/verdor-dev/desktop/pull/142/files');
      expect(pr.kind).toBe('builtin');
      if (pr.kind === 'builtin') {
        expect(pr.builtin.kind).toBe('github_pr');
        expect(pr.builtin.refLabel).toBe('verdor-dev/desktop#142');
      }

      const issue = classifyLinkTarget('https://github.com/verdor-dev/daemon/issues/88');
      expect(issue.kind).toBe('builtin');
      if (issue.kind === 'builtin') {
        expect(issue.builtin.kind).toBe('github_issue');
        expect(issue.builtin.refLabel).toBe('verdor-dev/daemon#88');
      }

      const session = classifyLinkTarget('verdor://session/sess-01');
      expect(session.kind).toBe('builtin');
      if (session.kind === 'builtin') {
        expect(session.builtin).toEqual({
          kind: 'session',
          entityId: 'sess-01',
          refLabel: 'session:sess-01',
        });
      }

      const artifact = classifyLinkTarget('zephyr://artifact/art-99');
      expect(artifact.kind).toBe('builtin');
      if (artifact.kind === 'builtin') {
        expect(artifact.builtin.kind).toBe('artifact');
      }
    });

    it('enforces frontend SSRF pre-filter and webLinkPreviewEnabled toggle', () => {
      expect(isPreviewablePublicWebUrl('https://verdor.dev/docs')).toBe(true);
      expect(isPreviewablePublicWebUrl('http://example.com:80/path')).toBe(true);
      expect(isPreviewablePublicWebUrl('https://example.com:443/path')).toBe(true);

      // SSRF / non-public rejections
      expect(isPreviewablePublicWebUrl('https://user:pass@example.com/a')).toBe(false);
      expect(isPreviewablePublicWebUrl('https://example.com:8443/a')).toBe(false);
      expect(isPreviewablePublicWebUrl('http://127.0.0.1/admin')).toBe(false);
      expect(isPreviewablePublicWebUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
      expect(isPreviewablePublicWebUrl('http://[::1]/')).toBe(false);
      expect(isPreviewablePublicWebUrl('http://localhost/api')).toBe(false);
      expect(isPreviewablePublicWebUrl('http://printer.local/status')).toBe(false);
      expect(isPreviewablePublicWebUrl('https://db.corp.internal/metrics')).toBe(false);

      expect(classifyLinkTarget('https://verdor.dev/docs', { webLinkPreviewEnabled: true }).kind).toBe(
        'web_og',
      );
      const disabled = classifyLinkTarget('https://verdor.dev/docs', {
        webLinkPreviewEnabled: false,
      });
      expect(disabled.kind).toBe('fallback_tooltip');
      if (disabled.kind === 'fallback_tooltip') {
        expect(disabled.reason).toBe('web_preview_disabled');
      }

      const intranet = classifyLinkTarget('http://127.0.0.1:8080/health');
      expect(intranet.kind).toBe('fallback_tooltip');
      if (intranet.kind === 'fallback_tooltip') {
        expect(intranet.reason).toBe('intranet_or_non_public');
      }
    });
  });

  describe('Wrapped multi-line inlineAnchor clustering & pointer hit-testing', () => {
    // Simulated 3-line wrapped link (line 1 fragmented into 2 inline spans)
    const wrappedRects: RectLike[] = [
      { left: 320, top: 100, right: 440, bottom: 120, width: 120, height: 20 },
      { left: 440, top: 101, right: 560, bottom: 121, width: 120, height: 20 },
      { left: 40, top: 128, right: 560, bottom: 148, width: 520, height: 20 },
      { left: 40, top: 156, right: 210, bottom: 176, width: 170, height: 20 },
    ];

    it('merges same-line fragments into per-line bounding boxes', () => {
      const lines = clusterClientRectsByLine(wrappedRects, 4);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toEqual({
        left: 320,
        top: 100,
        right: 560,
        bottom: 121,
        width: 240,
        height: 21,
      });
      expect(lines[1].top).toBe(128);
      expect(lines[2].top).toBe(156);
    });

    it('anchors precisely to the hovered wrapped line and falls back to first line without pointer', () => {
      // Hovering line 1 tail
      const hit1 = resolveInlineAnchorRect(wrappedRects, { x: 520, y: 110 });
      expect(hit1?.top).toBe(100);
      expect(hit1?.right).toBe(560);

      // Hovering line 2 middle
      const hit2 = resolveInlineAnchorRect(wrappedRects, { x: 260, y: 138 });
      expect(hit2?.top).toBe(128);
      expect(hit2?.left).toBe(40);

      // Hovering line 3 start
      const hit3 = resolveInlineAnchorRect(wrappedRects, { x: 60, y: 165 });
      expect(hit3?.top).toBe(156);
      expect(hit3?.right).toBe(210);

      // Keyboard focus / no pointer -> falls back to first line
      const fallback = resolveInlineAnchorRect(wrappedRects, null);
      expect(fallback?.top).toBe(100);
      expect(fallback?.left).toBe(320);
    });

    it('exposes a Floating UI virtual anchor tracking live pointer coordinates', () => {
      let currentPointer = { x: 65, y: 166 };
      const fakeEl = {
        getClientRects: () => wrappedRects,
        getBoundingClientRect: () => ({
          left: 40,
          top: 100,
          right: 560,
          bottom: 176,
          width: 520,
          height: 76,
        }),
      } as unknown as Element;

      const virtualAnchor = createInlineVirtualAnchor(
        () => fakeEl,
        () => currentPointer,
      );
      const rectLine3 = virtualAnchor.getBoundingClientRect();
      expect(rectLine3.top).toBe(156);
      expect(rectLine3.right).toBe(210);

      currentPointer = { x: 350, y: 108 };
      const rectLine1 = virtualAnchor.getBoundingClientRect();
      expect(rectLine1.top).toBe(100);
      expect(rectLine1.left).toBe(320);
    });
  });

  describe('LinkPreviewCache (250 LRU, hash stripping, inFlight dedupe, host UNIMPLEMENTED)', () => {
    it('strips #hash in cache key and deduplicates concurrent in-flight requests', async () => {
      const cache = new LinkPreviewCache(250);
      expect(buildLinkPreviewCacheKey('node-a', 'https://verdor.dev/doc#intro')).toBe(
        buildLinkPreviewCacheKey('node-a', 'https://verdor.dev/doc#summary'),
      );

      let resolveFetch!: (val: PreviewLinkResult) => void;
      const fetcher = vi.fn(
        () =>
          new Promise<PreviewLinkResult>((resolve) => {
            resolveFetch = resolve;
          }),
      );

      const p1 = cache.fetch({
        hostId: 'node-a',
        url: 'https://verdor.dev/doc#first',
        fetcher,
      });
      const p2 = cache.fetch({
        hostId: 'node-a',
        url: 'https://verdor.dev/doc#second',
        fetcher,
      });

      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.inFlightCount).toBe(1);

      resolveFetch({
        ok: true,
        source: 'web_og',
        card: makeCard({ title: 'Verdor Docs' }),
      });

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1.ok).toBe(true);
      expect(r2.card?.title).toBe('Verdor Docs');
      expect(cache.inFlightCount).toBe(0);
    });

    it('enforces 250-entry LRU capacity eviction accurately', async () => {
      const cache = new LinkPreviewCache(LINK_PREVIEW_CACHE_CAPACITY);
      const fetcher = vi.fn(async ({ url }: { url: string }) => ({
        ok: true,
        source: 'web_og' as const,
        card: makeCard({ title: url }),
      }));

      for (let i = 0; i < 250; i++) {
        await cache.fetch({ hostId: 'h1', url: `https://example.com/${i}`, fetcher });
      }
      expect(cache.size).toBe(250);

      // Touch item 0 so item 1 becomes least recently used
      expect(cache.get('h1', 'https://example.com/0')?.status).toBe('ready');

      await cache.fetch({ hostId: 'h1', url: 'https://example.com/250', fetcher });
      expect(cache.size).toBe(250);
      expect(cache.has('h1', 'https://example.com/0')).toBe(true);
      expect(cache.has('h1', 'https://example.com/1')).toBe(false);
      expect(cache.has('h1', 'https://example.com/250')).toBe(true);
    });

    it('caches UNIMPLEMENTED per host and suppresses subsequent RPC calls to that host', async () => {
      const cache = new LinkPreviewCache();
      const fetcher = vi.fn(async () => ({
        ok: false,
        source: 'unspecified' as const,
        card: null,
        unimplemented: true,
        failureReason: 'UNIMPLEMENTED',
      }));

      const first = await cache.fetch({
        hostId: 'legacy-host',
        url: 'https://verdor.dev/a',
        fetcher,
      });
      expect(first.unimplemented).toBe(true);
      expect(cache.isHostUnimplemented('legacy-host')).toBe(true);

      const second = await cache.fetch({
        hostId: 'legacy-host',
        url: 'https://verdor.dev/b',
        fetcher,
      });
      expect(second.unimplemented).toBe(true);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });

  describe('UniversalLinkCard 5 templates, tone tokens, and inert rendering', () => {
    it('maps semantic tones onto Biyori / Ink Bamboo CSS variables', () => {
      expect(getLinkCardToneStyle('primary').color).toBe('var(--primary)');
      expect(getLinkCardToneStyle('amber').color).toBe('var(--verdor-amber)');
      expect(getLinkCardToneStyle('destructive').color).toBe('var(--destructive)');
      expect(getLinkCardToneStyle('muted').backgroundColor).toBe('var(--muted)');
    });

    it('renders all 5 templates cleanly and supports inert read-only embedding', () => {
      const templates: Array<LinkCardData['template']> = [
        'summary',
        'reference',
        'media-row',
        'media-banner',
        'grid',
      ];

      for (const template of templates) {
        const html = renderToStaticMarkup(
          React.createElement(UniversalLinkCard, {
            card: makeCard({
              template,
              mediaDataUrl:
                template === 'media-row' || template === 'media-banner'
                  ? SAMPLE_PNG_DATA_URL
                  : undefined,
            }),
            source: 'builtin',
            inert: template === 'reference',
          }),
        );
        expect(html).toContain(`data-template="${template}"`);
        expect(html).toContain('Verdor HoverCard Design');
        if (template === 'reference') {
          expect(html).toContain('data-inert="true"');
        }
        if (template === 'grid') {
          expect(html).toContain('data-slot="link-card-grid"');
        }
      }

      // Media template without mediaDataUrl gracefully downgrades to summary
      const downgraded = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({ template: 'media-banner', mediaDataUrl: undefined }),
        }),
      );
      expect(downgraded).toContain('data-template="summary"');
    });
  });

  describe('FileHoverCard window slicing & 15s / 64 / 1MiB cache', () => {
    it('enforces 400 lines, 120 leading context lines, 2000-char line cap, and 40,000-char total cap', () => {
      const longFile = Array.from({ length: 700 }, (_, i) => `const line_${i + 1} = ${i + 1};`).join(
        '\n',
      );
      const win = sliceFilePreviewWindow(longFile, 300, 305);
      expect(win.startLine).toBe(300 - FILE_PREVIEW_CONTEXT_BEFORE_LINES);
      expect(win.lines).toHaveLength(FILE_PREVIEW_MAX_LINES);
      expect(win.endLine).toBe(win.startLine + FILE_PREVIEW_MAX_LINES - 1);
      expect(win.lines.filter((l) => l.highlighted).map((l) => l.lineNumber)).toEqual([
        300, 301, 302, 303, 304, 305,
      ]);

      // Single-line 2000-char truncation & total 40,000-char budget
      const wideLines = Array.from({ length: 60 }, () => 'x'.repeat(2500)).join('\n');
      const capped = sliceFilePreviewWindow(wideLines, 1);
      expect(capped.lines[0].text.length).toBe(FILE_PREVIEW_MAX_LINE_CHARS);
      expect(capped.lines[0].truncated).toBe(true);
      expect(capped.totalChars).toBeLessThanOrEqual(FILE_PREVIEW_MAX_CHARS);
      expect(capped.truncatedByChars).toBe(true);
    });

    it('evicts expired TTL entries and enforces max entry & byte limits', () => {
      const cache = new FileSnippetCache({ ttlMs: 15_000, maxEntries: 3, maxBytes: 500 });
      cache.set('k1', { filePath: 'a.ts', content: 'a'.repeat(50), sourceKind: 'custom' }, 1_000);
      cache.set('k2', { filePath: 'b.ts', content: 'b'.repeat(50), sourceKind: 'custom' }, 1_000);
      cache.set('k3', { filePath: 'c.ts', content: 'c'.repeat(50), sourceKind: 'custom' }, 1_000);
      expect(cache.size).toBe(3);

      // 4th entry evicts oldest (k1)
      cache.set('k4', { filePath: 'd.ts', content: 'd'.repeat(50), sourceKind: 'custom' }, 2_000);
      expect(cache.size).toBe(3);
      expect(cache.get('k1', 2_500)).toBeUndefined();
      expect(cache.get('k4', 2_500)?.filePath).toBe('d.ts');

      // After 15s TTL, entries expire
      expect(cache.get('k4', 18_000)).toBeUndefined();
    });
  });

  describe('Streamdown + MessageTurn integration & RPC/Dual-Adapter previewLink', () => {
    it('renders incomplete streaming links as static .thread-link with zero RPC calls', () => {
      const fetcher = vi.fn(async () => ({
        ok: true,
        source: 'web_og' as const,
        card: makeCard(),
      }));

      const staticIncomplete = renderToStaticMarkup(
        React.createElement(
          SmartThreadLink,
          { href: 'streamdown:incomplete-link', fetcher },
          'Streaming link',
        ),
      );
      expect(staticIncomplete).toContain('data-slot="incomplete-thread-link"');
      expect(staticIncomplete).toContain('thread-link');
      expect(staticIncomplete).not.toContain('<a ');
      expect(fetcher).not.toHaveBeenCalled();

      const streamingTurn: TimelineTurn = {
        turnId: 't-stream',
        status: 'running',
        startedUnixMs: 1,
        items: [
          {
            id: 'msg-1',
            kind: 'assistant',
            turnId: 't-stream',
            text: [
              'Check [Docs](https://verdor.dev/docs), [Code](src/a.ts:42), [Session](verdor://session/s1), [Bad](javascript:alert(1)) and [Unfinished](https://incomp',
              '',
              '```ts',
              'export const ok = true;',
              '```',
            ].join('\n'),
            timestampUnixMs: 1,
          },
        ],
      };

      const html = renderToStaticMarkup(
        React.createElement(MessageTurn, { turn: streamingTurn, isActiveTurn: true }),
      );
      expect(html).toContain('data-slot="incomplete-thread-link"');
      expect(html).toContain('href="https://verdor.dev/docs"');
      expect(html).toContain('href="src/a.ts:42"');
      expect(html).toContain('href="verdor://session/s1"');
      expect(html).not.toContain('javascript:alert');
      expect(html).toContain('data-slot="code-block"');
    });

    it('handles ElectronIpcAdapter & WebConnectAdapter previewLink with UNIMPLEMENTED caching', async () => {
      // 1. Electron adapter without bridge.previewLink degrades cleanly
      const minimalBridge = {} as unknown as ZephyrDesktopApi;
      const electronFallback = createElectronAdapter(minimalBridge);
      const fallbackRes = await electronFallback.previewLink?.({ url: 'https://verdor.dev' });
      expect(fallbackRes?.unimplemented).toBe(true);

      // 2. Electron adapter with bridge.previewLink forwards request
      const mockPreview = vi.fn(async () => ({
        ok: true,
        source: 'builtin' as const,
        card: makeCard({ title: 'PR #142' }),
      }));
      const electronAdapter = createElectronAdapter({
        previewLink: mockPreview,
      } as unknown as ZephyrDesktopApi);
      const okRes = await electronAdapter.previewLink?.({ url: 'https://github.com/a/b/pull/142' });
      expect(okRes?.ok).toBe(true);
      expect(okRes?.card?.title).toBe('PR #142');

      // 3. Web adapter calls ConnectRPC unary & caches HTTP 501 UNIMPLEMENTED per connectBaseUrl
      let previewCalls = 0;
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/Handshake')) {
          return new Response(
            JSON.stringify({ daemonId: 'd-1', hostname: 'remote', protocolVersion: 1 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/ListHarnesses')) {
          return new Response(JSON.stringify({ harnesses: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('zephyr.core.v1.PluginService/PreviewLink')) {
          previewCalls += 1;
          return new Response('unimplemented', { status: 501 });
        }
        return new Response('{}', { status: 200 });
      }) as unknown as typeof globalThis.fetch;

      const webAdapter = createWebAdapter({ fetchImpl: fetchMock });
      await webAdapter.connect({
        mode: 'remote',
        remote: {
          transport: 'connect_https',
          baseUrl: 'https://daemon.verdor.dev',
          bearerToken: 'tok',
        },
      });

      const webFirst = await webAdapter.previewLink({ url: 'https://verdor.dev/1' });
      const webSecond = await webAdapter.previewLink({ url: 'https://verdor.dev/2' });
      expect(webFirst.unimplemented).toBe(true);
      expect(webSecond.unimplemented).toBe(true);
      expect(previewCalls).toBe(1);
      webAdapter.dispose();
    });

    it('caches gRPC UNIMPLEMENTED (code 12) per endpoint in main-process PluginRpcService', async () => {
      let rpcInvocations = 0;
      const fakeConn = {
        nodeId: 'default',
        dialed: { endpointAddress: 'unix:///tmp/test-daemon.sock' },
        plugin: {
          previewLink: (
            _req: unknown,
            _md: unknown,
            _opts: unknown,
            cb: (err: grpc.ServiceError | null, res?: unknown) => void,
          ) => {
            rpcInvocations += 1;
            const err = Object.assign(new Error('method not implemented'), {
              code: grpc.status.UNIMPLEMENTED,
              details: 'PluginService not registered',
              metadata: new grpc.Metadata(),
            }) as grpc.ServiceError;
            cb(err);
          },
        },
        buildMetadata: () => new grpc.Metadata(),
        buildCallOptions: () => ({}),
      } as unknown as NodeRpcConnection;

      const fakePool = {
        get: () => fakeConn,
      } as unknown as GrpcClientPool;

      const service = new PluginRpcService(fakePool);
      const r1 = await service.previewLink({ url: 'https://verdor.dev/a' });
      const r2 = await service.previewLink({ url: 'https://verdor.dev/b' });
      expect(r1.unimplemented).toBe(true);
      expect(r2.unimplemented).toBe(true);
      expect(rpcInvocations).toBe(1);

      // Verify response normalization helper preserves safe fields
      const normalized = normalizePreviewLinkResponse({
        ok: true,
        source: 'PREVIEW_LINK_SOURCE_WEB_OG',
        card: {
          template: 'LINK_CARD_TEMPLATE_SUMMARY',
          label: 'verdor.dev',
          end: '',
          title: 'Verdor',
          subtitle: '',
          body: 'Hello',
          badges: [],
          fields: [],
          mediaDataUrl: 'javascript:evil',
          mediaWidth: 0,
          mediaHeight: 0,
          footerText: 'verdor.dev',
          footerIconDataUrl: SAMPLE_PNG_DATA_URL,
          canonicalUrl: 'https://verdor.dev',
        },
      });
      expect(normalized.ok).toBe(true);
      expect(normalized.card?.mediaDataUrl).toBeUndefined();
      expect(normalized.card?.footerIconDataUrl).toBe(SAMPLE_PNG_DATA_URL);
    });
  });
});

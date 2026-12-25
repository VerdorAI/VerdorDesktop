import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizePreviewLinkResponse, type LinkCardData } from '@shared/types/index';
import type { VerdorDesktopApi } from '@shared/contracts/desktop-api';
import { PluginRpcService } from '../../../src/main/rpc/services/plugin.service';
import type { GrpcClientPool, NodeRpcConnection } from '../../../src/main/rpc/client-pool';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import {
  FILE_PREVIEW_CONTEXT_BEFORE_LINES,
  FILE_PREVIEW_MAX_CHARS,
  FILE_PREVIEW_MAX_LINES,
  FILE_PREVIEW_MAX_LINE_CHARS,
  FileSnippetCache,
  closeDanglingMarkdownFences,
  getFileSnippetSource,
  SmartThreadLink,
  UniversalLinkCard,
  getLinkCardToneStyle,
  sliceFilePreviewWindow,
} from '@/features/link-preview';
import { createElectronAdapter } from '@/platform/electron-adapter';
import { createWebAdapter } from '@/platform/web-adapter';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ACTIVITY_VERB_LABELS, type TimelineTurn } from '@/entities/timeline/index';
import { SAMPLE_PNG_DATA_URL, makeCard } from './helpers/link-preview-fixtures';

describe('HoverCard / LinkCard (design/0015) rendering & full-stack previewLink', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  describe('UniversalLinkCard 5 templates, tone tokens, and inert rendering', () => {
    it('maps semantic tones onto Biyori / Ink Bamboo CSS variables', () => {
      expect(getLinkCardToneStyle('primary').color).toBe('var(--emphasis)');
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

      // media 模板缺少 mediaDataUrl 时应平滑降级为 summary 布局
      const downgraded = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({ template: 'media-banner', mediaDataUrl: undefined }),
        }),
      );
      expect(downgraded).toContain('data-template="summary"');
    });
  });

  describe('FileHoverCard window slicing & 15s / 64 / 1MiB cache', () => {
    it('prefers workspace text and remembers UNIMPLEMENTED for the affected workspace', async () => {
      const filePath = '/repo/preview/src/config.ts';
      const workspaceRoot = '/repo/preview';
      const requests: unknown[] = [];
      const adapter = createWebAdapter({
        fetchImpl: async (input, init) => {
          const request = new Request(input, init);
          if (request.url.endsWith('/Handshake')) return Response.json({ daemonId: 'snippet-node' });
          if (request.url.endsWith('/ListHarnesses')) return Response.json({ harnesses: [] });
          expect(request.url).toContain('/verdor.core.v1.WorkspaceService/ReadWorkspaceFile');
          const body = await request.json() as { workspaceRoot: string; relativePath: string };
          requests.push(body);
          return body.workspaceRoot === workspaceRoot
            ? Response.json({ textContent: 'export const live = 42;', totalBytes: '23' })
            : Response.json({ code: 'unimplemented' }, { status: 501 });
        },
      });
      const session = useSessionStore.getState();
      useSessionStore.setState({ view: {
        ...session.view,
        items: [{
          kind: 'tool_call', id: 'tool-read', turnId: 'turn-3', toolCallId: 'read-7',
          toolName: 'read_file', inputJson: JSON.stringify({ path: 'src/config.ts' }),
          output: 'export const cached = 17;', status: 'completed', isError: false,
          timestampUnixMs: 1880000012345,
          activity: { verb: 'read', verbLabel: ACTIVITY_VERB_LABELS.read, target: 'src/config.ts' },
        }],
      } });
      setVerdorClientForTests(adapter);

      try {
        await adapter.connect({
          mode: 'remote',
          remote: { transport: 'connect_https', baseUrl: 'https://snippet.example.test', bearerToken: 'snippet-token' },
        });
        const source = getFileSnippetSource();
        await expect(source.readFileSnippet({ workspaceRoot, filePath })).resolves.toEqual({
          filePath, content: 'export const live = 42;', sourceKind: 'workspace_rpc', language: 'typescript',
        });
        const legacy = { workspaceRoot: '/repo/legacy', filePath: 'src/config.ts' };
        for (const path of ['src/config.ts', './src/config.ts']) {
          await expect(source.readFileSnippet({ ...legacy, filePath: path })).resolves.toMatchObject({
            content: 'export const cached = 17;', sourceKind: 'session_context',
          });
        }
        expect(requests).toEqual([
          { workspaceRoot, relativePath: 'src/config.ts', maxBytes: 262144, allowBinaryImage: false },
          { workspaceRoot: '/repo/legacy', relativePath: 'src/config.ts', maxBytes: 262144, allowBinaryImage: false },
        ]);
      } finally {
        adapter.dispose();
        resetVerdorClientForTests();
        useSessionStore.setState({ view: session.view });
      }
    });

    it('enforces 999 lines, 120 leading context lines, 2000-char line cap, 100,000-char total cap & MD fence closure', () => {
      expect(FILE_PREVIEW_MAX_LINES).toBe(999);
      expect(FILE_PREVIEW_MAX_CHARS).toBe(100_000);

      const longFile = Array.from({ length: 1400 }, (_, i) => `const line_${i + 1} = ${i + 1};`).join(
        '\n',
      );
      // 默认首窗最多截取至第 999 行，避免 4 位千位行号槽多占一格
      const defaultWin = sliceFilePreviewWindow(longFile);
      expect(defaultWin.startLine).toBe(1);
      expect(defaultWin.endLine).toBe(999);
      expect(defaultWin.lines).toHaveLength(999);
      expect(defaultWin.truncatedByLines).toBe(true);

      const win = sliceFilePreviewWindow(longFile, 300, 305);
      expect(win.startLine).toBe(300 - FILE_PREVIEW_CONTEXT_BEFORE_LINES);
      expect(win.lines).toHaveLength(FILE_PREVIEW_MAX_LINES);
      expect(win.endLine).toBe(win.startLine + FILE_PREVIEW_MAX_LINES - 1);
      expect(win.lines.filter((l) => l.highlighted).map((l) => l.lineNumber)).toEqual([
        300, 301, 302, 303, 304, 305,
      ]);

      // Markdown 首窗保留：targetLine <= 999 时从第 1 行起截取
      const mdWin = sliceFilePreviewWindow(longFile, 300, 305, {
        preserveFromStartWithinMaxLines: true,
      });
      expect(mdWin.startLine).toBe(1);
      expect(mdWin.endLine).toBe(999);

      // 截断末尾未闭合围栏自动补齐闭合，已闭合内容原样返回
      expect(closeDanglingMarkdownFences('# 标题\n```ts\nconst a = 1;')).toBe(
        '# 标题\n```ts\nconst a = 1;\n```',
      );
      expect(closeDanglingMarkdownFences('```ts\nconst a = 1;\n```')).toBe(
        '```ts\nconst a = 1;\n```',
      );

      // 验证单行 2000 字符截断与总字符数 100,000 上限
      const wideLines = Array.from({ length: 80 }, () => 'x'.repeat(2500)).join('\n');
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

      // 写入第 4 项淘汰最早写入的 k1
      cache.set('k4', { filePath: 'd.ts', content: 'd'.repeat(50), sourceKind: 'custom' }, 2_000);
      expect(cache.size).toBe(3);
      expect(cache.get('k1', 2_500)).toBeUndefined();
      expect(cache.get('k4', 2_500)?.filePath).toBe('d.ts');

      // 超过 15s TTL 后缓存项自动过期失效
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
      // 1. 桥接对象缺失 previewLink 时应平稳回退为 unimplemented
      const minimalBridge = {} as unknown as VerdorDesktopApi;
      const electronFallback = createElectronAdapter(minimalBridge);
      const fallbackRes = await electronFallback.previewLink?.({ url: 'https://verdor.dev' });
      expect(fallbackRes?.unimplemented).toBe(true);

      // 2. 桥接对象提供 previewLink 时正常透传响应
      const mockPreview = vi.fn(async () => ({
        ok: true,
        source: 'builtin' as const,
        card: makeCard({ title: 'PR #142' }),
      }));
      const electronAdapter = createElectronAdapter({
        previewLink: mockPreview,
      } as unknown as VerdorDesktopApi);
      const okRes = await electronAdapter.previewLink?.({ url: 'https://github.com/a/b/pull/142' });
      expect(okRes?.ok).toBe(true);
      expect(okRes?.card?.title).toBe('PR #142');

      // 3. Web 适配器调用 ConnectRPC unary 接口，并按 connectBaseUrl 缓存 HTTP 501 UNIMPLEMENTED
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
        if (url.endsWith('verdor.core.v1.PluginService/PreviewLink')) {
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

      // 验证响应标准化辅助函数会剥离不安全媒体协议并保留合法 Data URL 图标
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

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginLinkPatternRule, PreviewLinkResult } from '@shared/types/index';
import {
  LINK_PREVIEW_CACHE_CAPACITY,
  LinkPreviewCache,
  buildLinkPreviewCacheKey,
  classifyLinkTarget,
  clusterClientRectsByLine,
  createInlineVirtualAnchor,
  deriveLinkCitationText,
  isPreviewablePublicWebUrl,
  matchPluginLinkRules,
  parseLocalFileHref,
  parseLocalFolderHref,
  resolveInlineAnchorRect,
  type RectLike,
} from '@/features/link-preview';
import { useUiStore } from '@/stores/ui.store';
import { makeCard } from './helpers/link-preview-fixtures';

describe('HoverCard / LinkCard (design/0015) router, anchor & LRU cache', () => {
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
      expect(parseLocalFileHref('src/a.ts:L10-25')).toEqual({
        filePath: 'src/a.ts',
        startLine: 10,
        endLine: 25,
      });
      expect(parseLocalFileHref('src/a.ts:L10-L25')).toEqual({
        filePath: 'src/a.ts',
        startLine: 10,
        endLine: 25,
      });
      expect(parseLocalFileHref('App.tsx:L7–L15')).toEqual({
        filePath: 'App.tsx',
        startLine: 7,
        endLine: 15,
      });
      expect(parseLocalFileHref('file:///Users/dev/project/main.rs#L10–L25')).toEqual({
        filePath: '/Users/dev/project/main.rs',
        startLine: 10,
        endLine: 25,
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

    it('classifies explicit directory paths into folder route while keeping bare slash non-folder', () => {
      expect(parseLocalFolderHref('src/renderer/')).toEqual({ folderPath: 'src/renderer' });
      expect(parseLocalFolderHref('./docs/')).toEqual({ folderPath: './docs' });
      expect(parseLocalFolderHref('file:///Users/dev/project/src/')).toEqual({
        folderPath: '/Users/dev/project/src',
      });
      expect(parseLocalFolderHref('.')).toEqual({ folderPath: '.' });
      expect(parseLocalFolderHref('..')).toEqual({ folderPath: '..' });

      expect(parseLocalFileHref('src/renderer/')).toBeNull();
      expect(parseLocalFileHref('./docs/')).toBeNull();

      const folderRoute = classifyLinkTarget('src/renderer/');
      expect(folderRoute.kind).toBe('folder');
      if (folderRoute.kind === 'folder') {
        expect(folderRoute.folder.folderPath).toBe('src/renderer');
        expect(deriveLinkCitationText(folderRoute)).toBe('src/renderer');
      }

      expect(classifyLinkTarget('/').kind).toBe('fallback_tooltip');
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

    it('routes built-in verdor session/artifact links and leaves GitHub URLs to plugins (design/0078)', () => {
      // 未启用 GitHub 插件规则时，GitHub PR/Issue 不再硬编码为 builtin，退回普通公网 web_og
      const prWithoutPlugin = classifyLinkTarget('https://github.com/verdor-dev/desktop/pull/142/files');
      expect(prWithoutPlugin.kind).toBe('web_og');

      const issueWithoutPlugin = classifyLinkTarget('https://github.com/verdor-dev/daemon/issues/88');
      expect(issueWithoutPlugin.kind).toBe('web_og');

      // 启用 verdor-github 插件规则后，经声明式 pluginLinkRules 路由为 plugin
      const githubRules: PluginLinkPatternRule[] = [
        {
          pluginId: 'verdor-github',
          ruleId: 'verdor-github-pr',
          patterns: [
            'https://github.com/{owner}/{repo}/pull/{number}',
            'https://github.com/{owner}/{repo}/pull/{number}/*',
            'http://github.com/{owner}/{repo}/pull/{number}',
            'http://github.com/{owner}/{repo}/pull/{number}/*',
          ],
          icon: 'GitPullRequest',
        },
        {
          pluginId: 'verdor-github',
          ruleId: 'verdor-github-issue',
          patterns: ['https://github.com/{owner}/{repo}/issues/{number}'],
          icon: 'CircleDot',
        },
      ];
      for (const prHref of [
        'https://github.com/verdor-dev/desktop/pull/142',
        'https://github.com/verdor-dev/desktop/pull/142/files',
        'http://github.com/verdor-dev/desktop/pull/142',
        'https://github.com/verdor-dev/desktop/pull/142#issuecomment-9001',
      ]) {
        const prWithPlugin = classifyLinkTarget(prHref, { pluginLinkRules: githubRules });
        expect(prWithPlugin.kind).toBe('plugin');
        if (prWithPlugin.kind === 'plugin') {
          expect(prWithPlugin.plugin.pluginId).toBe('verdor-github');
          expect(prWithPlugin.plugin.params).toEqual({
            owner: 'verdor-dev',
            repo: 'desktop',
            number: '142',
          });
        }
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

      const artifact = classifyLinkTarget('verdor://artifact/art-99');
      expect(artifact.kind).toBe('builtin');
      if (artifact.kind === 'builtin') {
        expect(artifact.builtin.kind).toBe('artifact');
      }
    });

    it('enforces frontend SSRF pre-filter and webLinkPreviewEnabled toggle', () => {
      expect(isPreviewablePublicWebUrl('https://verdor.dev/docs')).toBe(true);
      expect(isPreviewablePublicWebUrl('http://example.com:80/path')).toBe(true);
      expect(isPreviewablePublicWebUrl('https://example.com:443/path')).toBe(true);

      // 拦截含凭证、非标端口、回环/链路本地与内网域名的 SSRF 风险目标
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
    // 模拟折行三行的内联链接矩形碎片（其中第一行被拆分为 2 个 span 碎片）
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
      const hit1 = resolveInlineAnchorRect(wrappedRects, { x: 520, y: 110 });
      expect(hit1?.top).toBe(100);
      expect(hit1?.right).toBe(560);

      const hit2 = resolveInlineAnchorRect(wrappedRects, { x: 260, y: 138 });
      expect(hit2?.top).toBe(128);
      expect(hit2?.left).toBe(40);

      const hit3 = resolveInlineAnchorRect(wrappedRects, { x: 60, y: 165 });
      expect(hit3?.top).toBe(156);
      expect(hit3?.right).toBe(210);

      // 键盘聚焦等无指针坐标场景，稳定回退至首行锚点框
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

      // 命中第 0 项以刷新其最近访问序，使第 1 项成为最久未用淘汰目标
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
});

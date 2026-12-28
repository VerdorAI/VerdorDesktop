import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computePluginOriginHash, type InlineLabelPresentation, type LinkCardData } from '@shared/types/index';
import {
  CUSTOM_CANVAS_IFRAME_TIMEOUT_MS,
  FileHoverCard,
  FileSnippetCache,
  ImageHoverCard,
  InlineLabel,
  LinkHoverCard,
  LinkPreviewCache,
  SmartThreadLink,
  UniversalLinkCard,
  buildSafePluginCanvasIframeSrc,
  classifyLinkTarget,
  createInlineLabelPresentation,
  deriveAuthorInitials,
  enforceInlineLabelTrailingPolicy,
  isHoverCardDisabledEnvironment,
  isLocalImageFilePath,
  isSafeImagePreviewSrc,
  parseCustomCanvasSduiDocument,
  resolveLabelPresentation,
} from '@/features/link-preview';
import { InlineRefChipLink } from '@/components/markdown/streamdownConfig';
import { VerdorMarkdown } from '@/components/markdown';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SAMPLE_PNG_DATA_URL, makeCard } from './helpers/link-preview-fixtures';

const SAMPLE_PATCH = [
  '--- a/src/renderer/features/composer/ComposerBar.tsx',
  '+++ b/src/renderer/features/composer/ComposerBar.tsx',
  '@@ -115,4 +115,4 @@ export function ComposerToolbar() {',
  '-  <LegacyThreeIcons />',
  '+  <UnifiedPlusAttachMenu />',
].join('\n');

function stubWindow(overrides: {
  innerWidth?: number;
  matchMediaMatches?: (query: string) => boolean;
}): () => void {
  const prevWindow = globalThis.window;
  const fakeWindow = {
    innerWidth: overrides.innerWidth ?? 1280,
    matchMedia: (query: string) => ({
      matches: overrides.matchMediaMatches ? overrides.matchMediaMatches(query) : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as Window & typeof globalThis;

  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });

  return () => {
    if (prevWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  };
}

describe('LinkPreview v2 (design/0015 rfc)', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  describe('1. FileHoverCard 自动换行开关与 Diff 模式', () => {
    it('默认绑定 useUiStore.codeWrap 并在切换全局或局部覆写时实时更新 wrap/scroll 状态', () => {
      const target = { filePath: 'src/app/WelcomeStage.tsx', startLine: 7 };

      // 初始状态：ui.store 默认 INITIAL_CODE_WRAP = true -> wrap
      expect(useUiStore.getState().codeWrap).toBe(true);
      const defaultWrapHtml = renderToStaticMarkup(
        React.createElement(FileHoverCard, { target, patch: SAMPLE_PATCH }),
      );
      expect(defaultWrapHtml).toContain('data-slot="file-hover-card"');
      expect(defaultWrapHtml).toContain('data-mode="diff"');
      expect(defaultWrapHtml).toContain('data-code-wrap="wrap"');
      expect(defaultWrapHtml).toContain('data-slot="file-hover-wrap-toggle"');
      expect(defaultWrapHtml).toContain('aria-pressed="true"');
      expect(defaultWrapHtml).toContain('换行');
      expect(defaultWrapHtml).toContain('代码变更');
      expect(defaultWrapHtml).toContain('自动换行');
      expect(defaultWrapHtml).not.toContain('@pierre/diffs');

      // 切换全局 toggleCodeWrap -> false，验证状态同步与受控渲染切换至 scroll
      useUiStore.getState().toggleCodeWrap();
      expect(useUiStore.getState().codeWrap).toBe(false);
      const scrollHtml = renderToStaticMarkup(
        React.createElement(FileHoverCard, {
          target,
          patch: SAMPLE_PATCH,
          codeWrap: useUiStore.getState().codeWrap,
        }),
      );
      expect(scrollHtml).toContain('data-code-wrap="scroll"');
      expect(scrollHtml).toContain('aria-pressed="false"');
      expect(scrollHtml).toContain('不换行');
      expect(scrollHtml).toContain('横向滚动');
      expect(scrollHtml).not.toContain('@pierre/diffs');
      expect(scrollHtml).toContain('whitespace-pre ');

      // 再次切换回 true 并验证局部覆写 codeWrap={false}
      useUiStore.getState().toggleCodeWrap();
      expect(useUiStore.getState().codeWrap).toBe(true);
      const localOverrideHtml = renderToStaticMarkup(
        React.createElement(FileHoverCard, { target, patch: SAMPLE_PATCH, codeWrap: false }),
      );
      expect(localOverrideHtml).toContain('data-code-wrap="scroll"');
      expect(localOverrideHtml).toContain('aria-pressed="false"');

      // inert 惰性态不渲染交互按钮
      const inertHtml = renderToStaticMarkup(
        React.createElement(FileHoverCard, { target, patch: SAMPLE_PATCH, inert: true }),
      );
      expect(inertHtml).toContain('data-inert="true"');
      expect(inertHtml).not.toContain('data-slot="file-hover-wrap-toggle"');
    });

    it('Markdown 文件非 Diff 态直出 VerdorMarkdown 排版并隐藏换行按钮，Diff 态仍走 PatchDiff', () => {
      const mdCache = new FileSnippetCache();
      const workspaceRoot = '/repo/docs';
      const filePath = 'engineering/design/0010.md';
      const mdLines = [
        '# 设计总览',
        '',
        '请参考 [设计 0008](./0008.md) 与 **关键结论**。',
        '',
        ...Array.from({ length: 1050 }, (_, idx) => `- 列表项 ${idx + 1}`),
      ].join('\n');
      mdCache.set(`${workspaceRoot}\n${filePath}`, {
        filePath,
        content: mdLines,
        language: 'markdown',
        sourceKind: 'custom',
      });

      const mdHtml = renderToStaticMarkup(
        React.createElement(FileHoverCard, {
          target: { filePath },
          workspaceRoot,
          cache: mdCache,
        }),
      );
      expect(mdHtml).toContain('data-mode="markdown"');
      expect(mdHtml).toContain('data-md-profile="file-hover"');
      expect(mdHtml).toContain('data-slot="file-hover-markdown-scroll"');
      expect(mdHtml).toContain('Markdown 文档');
      expect(mdHtml).not.toContain('VerdorMarkdown');
      expect(mdHtml).toContain('已渲染第 1–999 行 / 共 1054 行');
      expect(mdHtml).toContain('设计总览');
      expect(mdHtml).not.toContain('data-slot="file-hover-wrap-toggle"');
      expect(mdHtml).not.toContain('data-slot="file-hover-pierre-host"');
      // 内部链接走 smart-no-prefetch，严禁嵌套二次 HoverCard
      expect(mdHtml).not.toContain('data-link-hover-card="true"');

      // 同一 .md 文件传入 patch 时仍走 Diff 视图且保留换行切换按钮
      const mdDiffHtml = renderToStaticMarkup(
        React.createElement(FileHoverCard, {
          target: { filePath },
          workspaceRoot,
          patch: SAMPLE_PATCH,
        }),
      );
      expect(mdDiffHtml).toContain('data-mode="diff"');
      expect(mdDiffHtml).toContain('data-slot="file-hover-wrap-toggle"');
    });
  });

  describe('2. ImageHoverCard 单层无嵌套图片预览', () => {
    it('直接在外层卡片容器内全幅铺展 <img>（无嵌套画框）并渲染单行底栏元信息', () => {
      expect(isLocalImageFilePath('assets/composer-sketch.png')).toBe(true);
      expect(isLocalImageFilePath('src/index.ts')).toBe(false);

      const html = renderToStaticMarkup(
        React.createElement(ImageHoverCard, {
          src: SAMPLE_PNG_DATA_URL,
          name: 'composer-sketch.png',
          filePath: 'assets/composer-sketch.png',
          width: 1440,
          height: 900,
          formatLabel: 'png',
          fileSizeBytes: 184 * 1024,
        }),
      );

      // 关键断言：外层卡片容器 <div data-slot="image-hover-card"...> 直接紧跟 <img data-slot="image-hover-preview"，无中间嵌套画框
      expect(html).toMatch(/<div[^>]*data-slot="image-hover-card"[^>]*><img[^>]*data-slot="image-hover-preview"/);
      expect(html).toContain('data-slot="image-hover-meta"');
      expect(html).toContain('composer-sketch.png');
      expect(html).toContain('1440×900 · PNG · 184 KB');
      expect(html).toContain('data-slot="image-hover-open"');
    });

    it('拦截不安全协议、任意 .svg 路径与未校验外部来源，仅放行安全位图白名单（M10）', () => {
      expect(isSafeImagePreviewSrc(SAMPLE_PNG_DATA_URL)).toBe(true);
      expect(isSafeImagePreviewSrc('data:image/gif;base64,R0lGODlhAQABAAAAACw=')).toBe(true);
      expect(isSafeImagePreviewSrc('data:image/x-icon;base64,AAABAAE=')).toBe(true);
      expect(isSafeImagePreviewSrc('blob:file:///a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true);
      expect(isSafeImagePreviewSrc('blob:app://verdor/a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true);
      expect(isSafeImagePreviewSrc('blob:null/a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true);
      expect(isSafeImagePreviewSrc('assets/composer-sketch.webp')).toBe(true);
      expect(isSafeImagePreviewSrc('verdor-plugin://demo/assets/thumb.png')).toBe(true);

      // M10 严格拒绝 SVG（含相对路径、插件路径与 .svg blob:）、跨域 blob:、裸 file://、编码路径穿越与 javascript:
      expect(isSafeImagePreviewSrc('data:image/svg+xml;base64,PHN2Zy8+')).toBe(false);
      expect(isSafeImagePreviewSrc('assets/icon.svg')).toBe(false);
      expect(isSafeImagePreviewSrc('assets/icon.svg?v=1')).toBe(false);
      expect(isSafeImagePreviewSrc('verdor-plugin://demo/assets/icon.svg')).toBe(false);
      expect(isSafeImagePreviewSrc('https://evil.example/a.png')).toBe(false);
      expect(isSafeImagePreviewSrc('blob:https://evil.example/a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(false);
      expect(isSafeImagePreviewSrc('file:///tmp/secret.png')).toBe(false);
      expect(isSafeImagePreviewSrc('javascript:alert(1)')).toBe(false);
      expect(isSafeImagePreviewSrc('../secret.png')).toBe(false);
      expect(isSafeImagePreviewSrc('..%2fsecret.png')).toBe(false);
      expect(isSafeImagePreviewSrc('.%2e/secret.png')).toBe(false);
      expect(isSafeImagePreviewSrc('%2e./secret.png')).toBe(false);
      expect(isSafeImagePreviewSrc('verdor-plugin://demo/..%2fsecret.png')).toBe(false);
      expect(isSafeImagePreviewSrc('assets/%E0%A4%A.png')).toBe(false);
      expect(isLocalImageFilePath('assets/icon.svg')).toBe(false);

      const svgPathHtml = renderToStaticMarkup(
        React.createElement(ImageHoverCard, {
          src: 'assets/evil.svg',
          name: 'evil.svg',
        }),
      );
      expect(svgPathHtml).toContain('data-slot="image-hover-fallback"');
      expect(svgPathHtml).not.toContain('<img');

      const svgBlobHtml = renderToStaticMarkup(
        React.createElement(ImageHoverCard, {
          src: 'blob:file:///a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          name: 'evil.svg',
          filePath: 'assets/evil.svg',
        }),
      );
      expect(svgBlobHtml).toContain('data-slot="image-hover-fallback"');
      expect(svgBlobHtml).not.toContain('<img');
    });
  });

  describe('3. UniversalLinkCard reference 头像/彩色 Diff 组与 custom-canvas 双轨渲染', () => {
    it('reference 模板渲染作者头像/首字母圆徽、彩色 +additions / -deletions 与分块评审字段', () => {
      expect(deriveAuthorInitials('xiao_lfeng')).toBe('XL');
      expect(deriveAuthorInitials('Alice Chen')).toBe('AC');

      const withAvatar = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({
            template: 'reference',
            author: { name: 'xiao_lfeng', avatarDataUrl: SAMPLE_PNG_DATA_URL },
            diffStats: { additions: 186, deletions: 42 },
            fields: [{ label: '评审状态', value: 'Approved', mono: false }],
          }),
          source: 'builtin',
        }),
      );
      expect(withAvatar).toContain('data-template="reference"');
      expect(withAvatar).toContain('data-slot="reference-meta-blocks"');
      expect(withAvatar).toContain('data-slot="reference-author-avatar"');
      expect(withAvatar).toContain('xiao_lfeng');
      expect(withAvatar).toContain('data-slot="diff-additions"');
      expect(withAvatar).toContain('+186');
      expect(withAvatar).toContain('data-slot="diff-deletions"');
      expect(withAvatar).toContain('-42');
      expect(withAvatar).toContain('data-slot="reference-field-block"');
      expect(withAvatar).toContain('Approved');

      // 无头像时渲染干净首字母圆徽
      const withInitials = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({
            template: 'reference',
            author: { name: 'xiao_lfeng' },
            diffStats: { additions: 12, deletions: 3 },
          }),
        }),
      );
      expect(withInitials).toContain('data-slot="reference-author-initials"');
      expect(withInitials).toContain('>XL<');
    });

    it('custom-canvas 模板优先渲染声明式 SDUI 视图，支持宿主统一头尾壳层与受控最大高度', () => {
      const sduiJson = JSON.stringify({
        id: 'root-stack',
        kind: 'stack',
        children: [
          { id: 'stat-1', kind: 'stat', label: '覆盖率', text: '98.4%', tone: 'primary' },
        ],
      });

      const parsedDoc = parseCustomCanvasSduiDocument(sduiJson);
      expect(parsedDoc?.root?.kind).toBe('stack');

      const card: LinkCardData = makeCard({
        template: 'custom-canvas',
        label: 'metrics-plugin',
        end: 'v1.2',
        footerText: 'metrics-plugin · v1.2.0',
        canvasSlot: {
          sduiViewJson: sduiJson,
          iframePath: 'widgets/chart.html',
          fallbackSummary: '静态指标回退摘要',
          maxHeightPx: 240,
        },
      });

      const html = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card,
          source: 'plugin',
          pluginId: 'metrics-plugin',
        }),
      );
      expect(html).toContain('data-template="custom-canvas"');
      expect(html).toContain('data-slot="custom-canvas-header"');
      expect(html).toContain('data-slot="custom-canvas-footer"');
      expect(html).toContain('data-canvas-track="sdui"');
      expect(html).toContain('data-slot="sdui-renderer"');
      expect(html).toContain('98.4%');
      expect(html).toContain('max-height:240px');
      // 优先走 SDUI 通道，不额外挂载 iframe
      expect(html).not.toContain('data-slot="custom-canvas-iframe"');
    });

    it('custom-canvas 无 SDUI 且具备安全 pluginId + iframePath 时挂载受控 <iframe sandbox="allow-scripts">', () => {
      const expectedChartHash = computePluginOriginHash('local', 'chart-plugin');
      expect(buildSafePluginCanvasIframeSrc('chart-plugin', 'widgets/preview.html')).toBe(
        `verdor-plugin://${expectedChartHash}/widgets/preview.html`,
      );
      expect(buildSafePluginCanvasIframeSrc('chart-plugin', '../etc/passwd')).toBeNull();
      expect(buildSafePluginCanvasIframeSrc('chart-plugin', 'https://evil.test/x.html')).toBeNull();
      expect(buildSafePluginCanvasIframeSrc('', 'widgets/preview.html')).toBeNull();

      const html = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({
            template: 'custom-canvas',
            label: 'chart-plugin',
            canvasSlot: {
              iframePath: 'widgets/preview.html',
              fallbackSummary: '图表预览回退摘要',
              maxHeightPx: 260,
            },
          }),
          source: 'plugin',
          pluginId: 'chart-plugin',
        }),
      );

      expect(html).toContain('data-canvas-track="iframe"');
      expect(html).toContain('data-slot="custom-canvas-iframe"');
      expect(html).toContain(`data-iframe-timeout-ms="${CUSTOM_CANVAS_IFRAME_TIMEOUT_MS}"`);
      expect(CUSTOM_CANVAS_IFRAME_TIMEOUT_MS).toBe(2500);
      expect(html).toContain('sandbox="allow-scripts"');
      expect(html).toContain(`src="verdor-plugin://${expectedChartHash}/widgets/preview.html"`);
    });

    it('custom-canvas 在 SDUI 非法且无合法 iframe 源时安全回退展示 fallbackSummary', () => {
      const html = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({
            template: 'custom-canvas',
            label: 'broken-plugin',
            canvasSlot: {
              sduiViewJson: '{invalid-json',
              iframePath: '../escape.html',
              fallbackSummary: '离线静态回退摘要：构建成功 167/167',
              maxHeightPx: 200,
            },
          }),
          source: 'plugin',
          pluginId: 'broken-plugin',
        }),
      );

      expect(html).toContain('data-canvas-track="fallback"');
      expect(html).toContain('data-slot="custom-canvas-fallback"');
      expect(html).toContain('离线静态回退摘要：构建成功 167/167');
      expect(html).not.toContain('<iframe');
    });
  });

  describe('4. InlineLabel 三段式结构、色系分离与本地文件禁尾标硬规则', () => {
    it('本地 file / diff / image 严禁渲染尾部外跳箭头，外链 / session / plugin 保留尾标', () => {
      const fileRoute = classifyLinkTarget('src/renderer/app/WelcomeStage.tsx:7');
      const imgRoute = classifyLinkTarget('assets/composer-sketch.png');
      const webRoute = classifyLinkTarget('https://verdor.dev/docs');
      const sessionRoute = classifyLinkTarget('verdor://session/sess-42');
      const prRoute = classifyLinkTarget('https://github.com/VerdorAI/VerdorDesktop/pull/142', {
        pluginLinkRules: [
          {
            pluginId: 'verdor-github',
            ruleId: 'verdor-github-pr',
            patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
            icon: 'GitPullRequest',
          },
        ],
      });

      expect(fileRoute.kind).toBe('file');
      expect(imgRoute.kind).toBe('file');
      expect(webRoute.kind).toBe('web_og');
      expect(sessionRoute.kind).toBe('builtin');
      expect(prRoute.kind).toBe('plugin');

      if (
        fileRoute.kind === 'incomplete' ||
        imgRoute.kind === 'incomplete' ||
        webRoute.kind === 'incomplete' ||
        sessionRoute.kind === 'incomplete' ||
        prRoute.kind === 'incomplete'
      ) {
        throw new Error('Unexpected incomplete route');
      }

      // 1. 本地文件与 Diff：即使强行覆写 trailing 仍被硬规则置为 null
      const filePres = resolveLabelPresentation({
        route: fileRoute,
        pluginOverride: { trailing: { kind: 'icon', icon: 'external-link' } },
      });
      expect(filePres.kind).toBe('file');
      expect(filePres.tone).toBe('file');
      expect(filePres.displayName).toBe('WelcomeStage.tsx:L7');
      expect(filePres.trailing).toBeNull();

      const diffPres = resolveLabelPresentation({
        route: fileRoute,
        isDiff: true,
        markdownText: 'WelcomeStage.tsx (Diff)',
      });
      expect(diffPres.kind).toBe('diff');
      expect(diffPres.tone).toBe('file');
      expect(diffPres.displayName).toBe('WelcomeStage.tsx (Diff)');
      expect(diffPres.trailing).toBeNull();

      // 2. 本地图片：鸢尾紫色系，无尾标
      const imgPres = resolveLabelPresentation({ route: imgRoute });
      expect(imgPres.kind).toBe('image');
      expect(imgPres.tone).toBe('image');
      expect(imgPres.trailing).toBeNull();

      // 3. 强塞尾标直接传给 InlineLabel，渲染层仍强制剥离
      const tamperedFile: InlineLabelPresentation = {
        ...filePres,
        trailing: { kind: 'icon', icon: 'external-link' },
      };
      const fileHtml = renderToStaticMarkup(
        React.createElement(InlineLabel, { presentation: tamperedFile }),
      );
      expect(fileHtml).toContain('verdor-inline-label--file');
      expect(fileHtml).toContain('data-slot="inline-label-leading"');
      expect(fileHtml).toContain('>WelcomeStage.tsx<');
      expect(fileHtml).toContain('class="verdor-inline-label__line-range">:L7<');
      expect(fileHtml).not.toContain('data-slot="inline-label-trailing"');

      // 4. 外链：幽篁竹绿 + 外部跳转图标
      const webPres = resolveLabelPresentation({
        route: webRoute,
        markdownText: 'ACP Session Config Options',
      });
      expect(webPres.kind).toBe('link');
      expect(webPres.tone).toBe('link');
      expect(webPres.displayName).toBe('ACP Session Config Options');
      expect(webPres.trailing).toEqual({ kind: 'icon', icon: 'external-link' });

      const webHtml = renderToStaticMarkup(
        React.createElement(InlineLabel, { presentation: webPres }),
      );
      expect(webHtml).toContain('verdor-inline-label--link');
      expect(webHtml).toContain('data-slot="inline-label-trailing"');
      expect(webHtml).toContain('ACP Session Config Options');

      // 5. 跨会话：琥珀砂 + 跳转箭头；插件 PR 实体：绛梅紫棠胶囊 + 前置状态彩色图标（禁止 Label 嵌套 Label）
      const sessionPres = resolveLabelPresentation({ route: sessionRoute });
      expect(sessionPres.kind).toBe('session');
      expect(sessionPres.tone).toBe('session');
      expect(sessionPres.trailing).toEqual({ kind: 'icon', icon: 'arrow-up-right' });

      const prPres = resolveLabelPresentation({
        route: prRoute,
        card: makeCard({
          badges: [{ text: 'Open', tone: 'primary', icon: 'git-pull-request' }],
          openViewId: 'pr-VerdorAI/VerdorDesktop#142',
          openSheet: true,
        }),
      });
      expect(prPres.kind).toBe('plugin');
      expect(prPres.tone).toBe('plugin');
      expect(prPres.leadingIcon).toBe('git-pull-request');
      expect(prPres.leadingIconTone).toBe('success');
      expect(prPres.trailing).toBeNull();

      const prHtml = renderToStaticMarkup(
        React.createElement(InlineLabel, { presentation: prPres }),
      );
      expect(prHtml).toContain('data-leading-icon="git-pull-request"');
      expect(prHtml).toContain('data-leading-icon-tone="success"');
      expect(prHtml).not.toContain('data-slot="inline-label-trailing-badge"');
      expect(prHtml).not.toContain('>Open<');

      // 6. 校验 createInlineLabelPresentation 与 enforceInlineLabelTrailingPolicy
      expect(
        enforceInlineLabelTrailingPolicy('image', { kind: 'icon', icon: 'arrow-up-right' }),
      ).toBeNull();
      const created = createInlineLabelPresentation({
        kind: 'diff',
        displayName: 'ComposerBar.tsx',
        targetKey: 'src/ComposerBar.tsx',
        trailing: { kind: 'icon', icon: 'external-link' },
      });
      expect(created.trailing).toBeNull();
    });

    it('SmartThreadLink 普通外链默认走下划线+Icon基线，插件/内置实体与本地资源走三段式 InlineLabel（bugs/0091）', () => {
      const fileLinkHtml = renderToStaticMarkup(
        React.createElement(SmartThreadLink, { href: 'src/a.ts:12' }, 'src/a.ts:L12'),
      );
      expect(fileLinkHtml).toContain('data-slot="inline-label"');
      expect(fileLinkHtml).toContain('data-label-kind="file"');
      expect(fileLinkHtml).not.toContain('data-slot="inline-label-trailing"');

      // 普通公网外链：不套胶囊 InlineLabel，改为下划线 + Icon 基线，保留 HoverCard 触发器
      const extLinkHtml = renderToStaticMarkup(
        React.createElement(SmartThreadLink, { href: 'https://verdor.dev/docs' }, '幽篁文档'),
      );
      expect(extLinkHtml).toContain('data-slot="external-link-inline"');
      expect(extLinkHtml).toContain('verdor-external-link');
      expect(extLinkHtml).toContain('data-slot="external-link-icon"');
      expect(extLinkHtml).not.toContain('data-slot="inline-label"');
      expect(extLinkHtml).toContain('幽篁文档');

      // 插件规则匹配的外链：按需升级为胶囊 InlineLabel
      const pluginLinkHtml = renderToStaticMarkup(
        React.createElement(
          SmartThreadLink,
          {
            href: 'https://linear.app/verdor/issue/VER-91',
            pluginLinkRules: [
              {
                pluginId: 'linear-plugin',
                ruleId: 'linear-issue',
                patterns: ['https://linear.app/{team}/issue/{issueId}'],
                icon: 'sparkles',
              },
            ],
          },
          'VER-91',
        ),
      );
      expect(pluginLinkHtml).toContain('data-slot="inline-label"');
      expect(pluginLinkHtml).toContain('data-label-kind="plugin"');
      expect(pluginLinkHtml).not.toContain('data-slot="external-link-inline"');

      // 插件 labelOverride 显式覆盖普通外链：升级为胶囊 InlineLabel
      const overrideLinkHtml = renderToStaticMarkup(
        React.createElement(
          SmartThreadLink,
          {
            href: 'https://verdor.dev/docs',
            labelOverride: { kind: 'plugin', tone: 'plugin-indigo', leadingIcon: 'sparkles' },
          },
          '定制外链',
        ),
      );
      expect(overrideLinkHtml).toContain('data-slot="inline-label"');
      expect(overrideLinkHtml).not.toContain('data-slot="external-link-inline"');

      // 未启用插件规则的 GitHub PR 链接退回普通下划线外链基线；启用 verdor-github 规则后升级为胶囊 InlineLabel
      const unconfiguredGithubHtml = renderToStaticMarkup(
        React.createElement(
          SmartThreadLink,
          { href: 'https://github.com/VerdorAI/VerdorDesktop/pull/142' },
          'VerdorDesktop#142',
        ),
      );
      expect(unconfiguredGithubHtml).toContain('data-slot="external-link-inline"');
      expect(unconfiguredGithubHtml).not.toContain('data-slot="inline-label"');

      // 内置 verdor://session 实体仍保留专属胶囊 InlineLabel
      const builtinSessionHtml = renderToStaticMarkup(
        React.createElement(
          SmartThreadLink,
          { href: 'verdor://session/sess-142' },
          '历史对话',
        ),
      );
      expect(builtinSessionHtml).toContain('data-slot="inline-label"');
      expect(builtinSessionHtml).toContain('data-label-kind="session"');
      expect(builtinSessionHtml).not.toContain('data-slot="external-link-inline"');

      const incompleteHtml = renderToStaticMarkup(
        React.createElement(SmartThreadLink, { href: 'streamdown:incomplete-link' }, 'loading…'),
      );
      expect(incompleteHtml).toContain('data-slot="incomplete-thread-link"');
      expect(incompleteHtml).not.toContain('data-slot="inline-label"');
      expect(incompleteHtml).not.toContain('data-slot="external-link-inline"');
    });
  });

  describe('5. LinkHoverCard 方位透传、手机端/粗指针禁显与 webPreviewEnabled 联动', () => {
    it('0061 · 自定义预览触发器及内部标签不再重复提供原生路径提示', () => {
      const restore = stubWindow({ innerWidth: 1440 });
      try {
        const href = 'VerdorDocument/bugs/README.md';
        const html = renderToStaticMarkup(
          React.createElement(SmartThreadLink, { href, title: href }, 'BUG 记录池'),
        );
        expect(html).toContain('data-label-kind="file"');
        expect(html).toContain(`href="${href}"`);
        expect(html).not.toContain(' title=');
      } finally {
        restore();
      }
    });

    it('桌面端支持透传 defaultSide="right" 与 defaultAlign="start"', () => {
      const restore = stubWindow({ innerWidth: 1440 });
      try {
        expect(isHoverCardDisabledEnvironment()).toBe(false);
        const route = classifyLinkTarget('src/a.ts:42');
        const html = renderToStaticMarkup(
          React.createElement(LinkHoverCard, {
            href: 'src/a.ts:42',
            route,
            defaultSide: 'right',
            defaultAlign: 'start',
            children: 'src/a.ts:42',
          }),
        );
        expect(html).toContain('data-default-side="right"');
        expect(html).toContain('data-default-align="start"');
        expect(html).not.toContain('data-hover-disabled="true"');
      } finally {
        restore();
      }
    });

    it('手机端 (<768px) 与粗指针触摸环境严格不挂载 HoverCard，同时保留链接点击渲染', () => {
      const route = classifyLinkTarget('https://verdor.dev/docs');

      // 场景 A：手机端视口 390px
      const restoreMobile = stubWindow({ innerWidth: 390 });
      try {
        expect(isHoverCardDisabledEnvironment()).toBe(true);
        const mobileHtml = renderToStaticMarkup(
          React.createElement(LinkHoverCard, {
            href: 'https://verdor.dev/docs',
            route,
            children: 'Verdor Docs',
          }),
        );
        expect(mobileHtml).toContain('<a ');
        expect(mobileHtml).toContain('href="https://verdor.dev/docs"');
        expect(mobileHtml).toContain('data-hover-disabled="true"');
        expect(mobileHtml).not.toContain('data-link-hover-card="true"');
        expect(mobileHtml).not.toContain('data-default-side=');
      } finally {
        restoreMobile();
      }

      // 场景 B：宽屏但命中粗指针 (pointer: coarse)
      const restoreCoarse = stubWindow({
        innerWidth: 1280,
        matchMediaMatches: (q) => q.includes('pointer: coarse'),
      });
      try {
        expect(isHoverCardDisabledEnvironment()).toBe(true);
        const coarseHtml = renderToStaticMarkup(
          React.createElement(LinkHoverCard, {
            href: 'https://verdor.dev/docs',
            route,
            children: 'Verdor Docs',
          }),
        );
        expect(coarseHtml).toContain('data-hover-disabled="true"');
        expect(coarseHtml).not.toContain('data-link-hover-card="true"');
      } finally {
        restoreCoarse();
      }
    });

    it('LinkPreviewCache 读取 ui.store.webPreviewEnabled 透传 allowWebPreview，关闭时公网 URL 零抓取', async () => {
      const cache = new LinkPreviewCache();
      const fetcher = vi.fn(async () => ({
        ok: true,
        source: 'web_og' as const,
        card: makeCard({ title: 'Verdor' }),
      }));

      // 1. 开启状态（默认 true）：透传 allowWebPreview: true
      useUiStore.getState().setWebPreviewEnabled(true);
      await cache.fetch({
        hostId: 'node-1',
        url: 'https://verdor.dev/open',
        routeKind: 'web_og',
        fetcher,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://verdor.dev/open',
          allowWebPreview: true,
        }),
      );

      // 2. 关闭 webPreviewEnabled：公网 web_og 直接降级零抓取
      useUiStore.getState().setWebPreviewEnabled(false);
      const disabledRes = await cache.fetch({
        hostId: 'node-1',
        url: 'https://verdor.dev/disabled',
        routeKind: 'web_og',
        fetcher,
      });
      expect(disabledRes.ok).toBe(false);
      expect(disabledRes.failureReason).toBe('web_preview_disabled');
      expect(fetcher).toHaveBeenCalledTimes(1);

      // 3. 插件/内置路由仍可透传 allowWebPreview: false 给后端由后端按策略决策
      await cache.fetch({
        hostId: 'node-1',
        url: 'https://github.com/VerdorAI/VerdorDesktop/pull/142',
        routeKind: 'builtin',
        fetcher,
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(fetcher).toHaveBeenLastCalledWith(
        expect.objectContaining({
          url: 'https://github.com/VerdorAI/VerdorDesktop/pull/142',
          allowWebPreview: false,
        }),
      );
    });
  });

  describe('7. 网页链接与 HoverCard 默认收口进右侧协作浏览器（bugs/0004）', () => {
    it('UniversalLinkCard 非惰性态提供右侧打开按钮，惰性菜单头隐藏该按钮', () => {
      const card = makeCard({
        template: 'summary',
        title: 'Verdor 架构文档',
        footerText: 'verdor.dev',
      });

      const activeHtml = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card,
          source: 'web_og',
          onOpenInRightSide: () => {},
        }),
      );
      expect(activeHtml).toContain('data-slot="link-card-open-right-side"');
      expect(activeHtml).toContain('data-open-browser="true"');
      expect(activeHtml).toContain('右侧打开');

      const inertHtml = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card,
          source: 'web_og',
          inert: true,
          onOpenInRightSide: () => {},
        }),
      );
      expect(inertHtml).not.toContain('data-slot="link-card-open-right-side"');
    });
  });

  describe('8. 文件夹行内渲染与禁尾标规范（bugs/0010）', () => {
    it('目录路由解析为 folder 类型与文件夹图标，并严格剥离尾部外跳箭头', () => {
      const folderRoute = classifyLinkTarget('src/renderer/components/');
      expect(folderRoute.kind).toBe('folder');
      if (folderRoute.kind !== 'folder') {
        throw new Error('Unexpected non-folder route');
      }

      const pres = resolveLabelPresentation({
        route: folderRoute,
        pluginOverride: { trailing: { kind: 'icon', icon: 'external-link' } },
      });
      expect(pres.kind).toBe('folder');
      expect(pres.tone).toBe('folder');
      expect(pres.leadingIcon).toBe('folder');
      expect(pres.displayName).toBe('components');
      expect(pres.trailing).toBeNull();

      const html = renderToStaticMarkup(
        React.createElement(InlineLabel, { presentation: pres }),
      );
      expect(html).toContain('verdor-inline-label--folder');
      expect(html).toContain('data-label-kind="folder"');
      expect(html).toContain('components');
      expect(html).not.toContain('data-slot="inline-label-trailing"');

      const aliasedPres = resolveLabelPresentation({
        route: folderRoute,
        markdownText: 'UI 组件目录',
      });
      expect(aliasedPres.displayName).toBe('UI 组件目录');
    });
  });

  describe('9. 文件行内 Label 补显选定代码行范围与防重复策略', () => {
    it('当文件链接携带起止行号而显示文本仅含文件名或别名时，InlineLabel 补显 Lstart–Lend 范围且仍无外跳尾标', () => {
      const rangeHref =
        'file:///Users/dev/VerdorDesktop/src/renderer/features/composer/BrowserUseRimContent.tsx#L304-L315';
      const rangeRoute = classifyLinkTarget(rangeHref);
      expect(rangeRoute.kind).toBe('file');
      if (rangeRoute.kind !== 'file') {
        throw new Error('Unexpected non-file route');
      }

      // 1. 仅文件名文本：补显 L304–L315
      const fileOnlyPres = resolveLabelPresentation({
        route: rangeRoute,
        markdownText: 'BrowserUseRimContent.tsx',
      });
      expect(fileOnlyPres.displayName).toBe('BrowserUseRimContent.tsx');
      expect(fileOnlyPres.lineRange).toBe('L304–L315');
      expect(fileOnlyPres.trailing).toBeNull();

      const smartHtml = renderToStaticMarkup(
        React.createElement(SmartThreadLink, { href: rangeHref }, 'BrowserUseRimContent.tsx'),
      );
      expect(smartHtml).toContain('data-slot="inline-label-name"');
      expect(smartHtml).toContain('>BrowserUseRimContent.tsx<');
      expect(smartHtml).toContain('data-slot="inline-label-line-range"');
      expect(smartHtml).toContain('>:L304–L315<');
      expect(smartHtml).not.toContain('data-slot="inline-label-trailing"');

      // 2. 嵌套行内代码子节点（如 [`BrowserUseRimContent.tsx`](...#L304-L315)）同样保留子节点并补显灰化冒号行号后缀
      const codeChildHtml = renderToStaticMarkup(
        React.createElement(
          SmartThreadLink,
          { href: rangeHref },
          React.createElement('code', null, 'BrowserUseRimContent.tsx'),
        ),
      );
      expect(codeChildHtml).toContain('<code>BrowserUseRimContent.tsx</code>');
      expect(codeChildHtml).toContain('data-slot="inline-label-line-range"');
      expect(codeChildHtml).toContain('>:L304–L315<');

      // 3. 单行或起止同行仅显示 L304，不出现 L304–L304
      const singleLineRoute = classifyLinkTarget('src/App.tsx#L304-L304');
      if (singleLineRoute.kind !== 'file') throw new Error('Expected file route');
      expect(
        resolveLabelPresentation({ route: singleLineRoute, markdownText: 'App.tsx' }).lineRange,
      ).toBe('L304');

      // 4. 规避误判：文件名编号、时钟时间、无关层级编号均不阻断真实行号显示
      const numberedFileRoute = classifyLinkTarget('docs/0015-design.md#L15-L20');
      const cacheDocRoute = classifyLinkTarget('docs/cache.md#L50-L80');
      const meetingRoute = classifyLinkTarget('docs/meeting.md#L15-L25');
      if (
        numberedFileRoute.kind !== 'file' ||
        cacheDocRoute.kind !== 'file' ||
        meetingRoute.kind !== 'file'
      ) {
        throw new Error('Expected file routes');
      }
      expect(
        resolveLabelPresentation({ route: numberedFileRoute, markdownText: '0015-design.md' })
          .lineRange,
      ).toBe('L15–L20');
      expect(
        resolveLabelPresentation({ route: cacheDocRoute, markdownText: 'L1 缓存设计' }).lineRange,
      ).toBe('L50–L80');
      expect(
        resolveLabelPresentation({ route: meetingRoute, markdownText: '10:20 会议纪要' }).lineRange,
      ).toBe('L15–L25');

      // 5. 图片路径即使带锚点也不渲染代码行号范围
      const imgWithHashRoute = classifyLinkTarget('assets/preview.png#L10-L20');
      if (imgWithHashRoute.kind !== 'file') throw new Error('Expected file route');
      expect(
        resolveLabelPresentation({ route: imgWithHashRoute, markdownText: 'preview.png' }).lineRange,
      ).toBeUndefined();
    });

    it('当显示文本已显式包含行号范围或未提供别名时，不重复渲染行号微标', () => {
      const rangeHref = 'src/renderer/features/composer/BrowserUseRimContent.tsx#L304-L315';
      const rangeRoute = classifyLinkTarget(rangeHref);
      if (rangeRoute.kind !== 'file') throw new Error('Expected file route');

      const explicitVariants = [
        'BrowserUseRimContent.tsx:304-315',
        'BrowserUseRimContent.tsx:L304-L315',
        'BrowserUseRimContent.tsx:L304–L315',
        'BrowserUseRimContent.tsx#L304-L315',
        'BrowserUseRimContent.tsx (L304–L315)',
        'BrowserUseRimContent.tsx · L304–L315',
        '第 304-315 行',
        'lines 304-315',
      ];

      for (const text of explicitVariants) {
        const pres = resolveLabelPresentation({ route: rangeRoute, markdownText: text });
        expect(pres.lineRange, `文本「${text}」不应重复渲染 lineRange`).toBeUndefined();

        const html = renderToStaticMarkup(
          React.createElement(SmartThreadLink, { href: rangeHref }, text),
        );
        expect(html, `文本「${text}」不应输出 inline-label-line-range`).not.toContain(
          'data-slot="inline-label-line-range"',
        );
      }

      // 显式 file.tsx:L304-L315 文本虽不重复追加 inline-label-line-range，但仍将尾部 :L304-L315 灰化染色
      const explicitColonHtml = renderToStaticMarkup(
        React.createElement(SmartThreadLink, { href: rangeHref }, 'BrowserUseRimContent.tsx:L304-L315'),
      );
      expect(explicitColonHtml).toContain('>BrowserUseRimContent.tsx<');
      expect(explicitColonHtml).toContain('class="verdor-inline-label__line-range">:L304-L315<');

      // 空别名回退 formatShortFileDisplayName 已含 :L304-315，不重复输出 lineRange
      const fallbackPres = resolveLabelPresentation({ route: rangeRoute });
      expect(fallbackPres.displayName).toBe('BrowserUseRimContent.tsx:L304-315');
      expect(fallbackPres.lineRange).toBeUndefined();

      // 已发送用户消息中的 {{ref:file:...:L304-315|文件名}} 芯片同样补显冒号灰化行号且无外跳尾标
      const sentChipHtml = renderToStaticMarkup(
        React.createElement(InlineRefChipLink, {
          targetKey: 'file:src/renderer/features/composer/BrowserUseRimContent.tsx:L304-315',
          displayName: 'BrowserUseRimContent.tsx',
        }),
      );
      expect(sentChipHtml).toContain('BrowserUseRimContent.tsx');
      expect(sentChipHtml).toContain('data-slot="inline-label-line-range"');
      expect(sentChipHtml).toContain('>:L304–L315<');
      expect(sentChipHtml).not.toContain('data-slot="inline-label-trailing"');

      // chat-thinking / file-hover（smart-no-prefetch）场景的文件链接同样补充去套娃冒号灰化行号后缀
      const thinkingHtml = renderToStaticMarkup(
        React.createElement(VerdorMarkdown, {
          profile: 'chat-thinking',
          content: '检查 [BrowserUseRimContent.tsx](src/renderer/features/composer/BrowserUseRimContent.tsx#L304-L315) 的收回按钮。',
        }),
      );
      expect(thinkingHtml).toContain('BrowserUseRimContent.tsx');
      expect(thinkingHtml).toContain('data-slot="inline-label-line-range"');
      expect(thinkingHtml).toContain('>:L304–L315<');
      expect(thinkingHtml).not.toContain('bg-primary/12');

      // openRightSideForFile 自动剥离路径行号后缀并下发源码行定位请求
      useWorkspaceStore.getState().openRightSideForFile(
        'src/renderer/features/composer/BrowserUseRimContent.tsx:L304-L315',
        0,
      );
      const revealReq = useWorkspaceStore.getState().revealSourceLineRequest;
      expect(revealReq?.filePath).toBe('src/renderer/features/composer/BrowserUseRimContent.tsx');
      expect(revealReq?.line).toBe(304);
    });
  });
});

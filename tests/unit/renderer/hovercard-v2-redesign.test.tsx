import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FileHoverCard,
  FileSnippetCache,
  ImageHoverCard,
  UniversalLinkCard,
} from '@/features/link-preview';
import { GitCommitInfoCard } from '@/features/right-side/git/GitCommitInfoCard';
import { SAMPLE_PNG_DATA_URL, makeCard } from './helpers/link-preview-fixtures';

describe('HoverCard v2 光学壳体、四角等距与 spec/0015 克制圆角回归守护', () => {
  it('UniversalLinkCard 统一使用 popover-glass、消除 shadow-menu 覆写、去重站点名且不泄漏 pluginId', () => {
    const refHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'reference',
          label: 'verdor-ai/verdor-desktop',
          end: '#142',
          badges: [
            { text: '已批准', tone: 'primary', icon: 'GitPullRequest' },
            { text: '设计系统', tone: 'amber' },
          ],
          author: { name: 'xiao_lfeng' },
          diffStats: { additions: 184, deletions: 42 },
          fields: [{ label: '检查', value: '3/3 通过' }],
          footerText: '3/3 项检查通过',
        })}
        source="plugin"
        pluginId="verdor-github"
        onOpenInRightSide={vi.fn()}
      />,
    );

    expect(refHtml).toContain('popover-glass');
    expect(refHtml).not.toContain('shadow-[var(--shadow-menu)]');
    expect(refHtml).not.toContain('verdor-github');
    expect(refHtml).toContain('p-4');
    // 去灰盒套娃：不再使用旧版 2x2 bg-muted/45 小灰盒
    expect(refHtml).not.toContain('bg-muted/45');
    // 方形微点标签严格遵循 spec/0015 rounded-sm（无胶囊 full 滥用）
    expect(refHtml).toMatch(/data-slot="link-card-badge"[^>]*rounded-sm/);
    expect(refHtml).toContain('data-slot="link-card-open-right-side"');

    // summary 模板：footerText 与 label 一致时避免顶底重复渲染站点名
    const dupHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'summary',
          label: 'verdor.dev',
          footerText: 'verdor.dev',
          badges: [],
          fields: [],
        })}
        source="web_og"
      />,
    );
    expect(dupHtml.match(/verdor\.dev/g)).toHaveLength(1);
    expect(dupHtml).not.toContain('data-slot="link-card-footer"');

    // media-banner 满幅顶图无 p-1.5 外垫框
    const bannerHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'media-banner',
          mediaDataUrl: SAMPLE_PNG_DATA_URL,
        })}
      />,
    );
    expect(bannerHtml).toContain('aspect-video');
    expect(bannerHtml).not.toContain('p-1.5 pb-0');

    // grid 指标卡统一收拢为整块 hovercard-well 内凹井
    const gridHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'grid',
          fields: [
            { label: '单元测试', value: '597 / 597', mono: true },
            { label: '工艺巡检', value: '0 违规', mono: true },
          ],
        })}
      />,
    );
    expect(gridHtml).toContain('data-slot="link-card-grid"');
    expect(gridHtml).toContain('hovercard-well');
  });

  it('ImageHoverCard 与 FileHoverCard 严守光学阴影、12px 四边基准轨与同心内凹槽', () => {
    const imgHtml = renderToStaticMarkup(
      <ImageHoverCard
        src={SAMPLE_PNG_DATA_URL}
        name="verdor-atelier-v4.png"
        filePath="assets/verdor-atelier-v4.png"
        width={1440}
        height={900}
      />,
    );
    expect(imgHtml).toContain('popover-glass');
    expect(imgHtml).not.toContain('shadow-[var(--shadow-menu)]');
    expect(imgHtml).not.toMatch(/\bp-1\.5\b/);
    expect(imgHtml).toMatch(/data-slot="image-hover-meta"[^>]*\bp-3\b/);

    const cache = new FileSnippetCache();
    cache.set('/repo\nsrc/features/link-preview/LinkHoverCard.tsx', {
      filePath: 'src/features/link-preview/LinkHoverCard.tsx',
      content: 'line 1\nline 2\nline 3\n',
      language: 'typescript',
      sourceKind: 'custom',
    });
    const fileHtml = renderToStaticMarkup(
      <FileHoverCard
        target={{ filePath: 'src/features/link-preview/LinkHoverCard.tsx', startLine: 2 }}
        workspaceRoot="/repo"
        cache={cache}
      />,
    );
    expect(fileHtml).toContain('popover-glass');
    expect(fileHtml).not.toContain('shadow-[var(--shadow-menu)]');
    expect(fileHtml).toContain('hovercard-well mx-3');
    expect(fileHtml).toContain('hovercard-target-ln');
    expect(fileHtml).toContain('src/features/link-preview/');
    expect(fileHtml).toContain('LinkHoverCard.tsx');
    cache.dispose();
  });

  it('GitCommitInfoCard 使用 16px 四边等距与无灰盒作者流式排版', () => {
    const html = renderToStaticMarkup(
      <GitCommitInfoCard
        root="/repo"
        commitHash="5b24574e9a1c0000"
        summaryHint={{
          hash: '5b24574e9a1c0000',
          shortHash: '5b24574',
          parentHashes: ['1111111aaaaaaa'],
          subject: 'refactor(ui): 统一全族 HoverCard 光学壳体',
          authorName: 'xiao_lfeng',
          authorEmail: 'dev@verdor.dev',
          authorTimeUnix: '1766500000',
          refs: [{ name: 'HEAD', fullRef: 'HEAD', kind: 'head', isCurrent: true }],
          isHead: true,
        }}
        onClose={vi.fn()}
        onSelectParentCommit={vi.fn()}
        onQuoteToComposer={vi.fn()}
      />,
    );
    expect(html).toContain('popover-glass');
    expect(html).toContain('p-4');
    expect(html).not.toContain('bg-muted/45');
    expect(html).not.toMatch(/\bborder-[tb](?:\/|\b)/);
  });
});

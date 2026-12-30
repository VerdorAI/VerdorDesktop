import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FileHoverCard,
  FileSnippetCache,
  ImageHoverCard,
  UniversalLinkCard,
  classifyLinkTarget,
  deriveAuthorInitials,
  resolveLabelPresentation,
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

  it('PR / Issue / Actions Grid 三类标准 HoverCard 对齐规范（插件图标去 GH、眉栏居中、标题下分支流与四格凹槽）', () => {
    expect(deriveAuthorInitials('@xiao_lfeng')).toBe('XL');

    const prCard = makeCard({
      template: 'reference',
      label: 'verdor-ai/verdor-desktop · #142',
      end: '2 小时前',
      title: 'feat(hovercard): 重构光学悬浮壳体与流式元信息排版',
      subtitle: '',
      body: '',
      author: { name: '@xiao_lfeng' },
      diffStats: { additions: 184, deletions: 42 },
      badges: [
        { text: '开放中', tone: 'primary', icon: 'git-pull-request' },
        { text: '已批准', tone: 'primary' },
        { text: '设计系统', tone: 'default' },
      ],
      fields: [{ label: '分支', value: 'feat/hover-v2 → main', mono: true }],
      footerText: '3/3 项检查通过',
      footerIconDataUrl: undefined,
      canonicalUrl: 'https://github.com/verdor-ai/verdor-desktop/pull/142',
      openViewId: 'pr-verdor-ai/verdor-desktop#142',
      openSheet: true,
    });
    const prHtml = renderToStaticMarkup(
      <UniversalLinkCard card={prCard} source="plugin" pluginId="verdor-github" onOpenPlugin={vi.fn()} />,
    );
    expect(prHtml).toContain('data-slot="link-card-plugin-icon"');
    expect(prHtml).toContain('data-plugin-icon-key="github"');
    expect(prHtml).not.toContain('>GH<');
    expect(prHtml).toContain('data-slot="link-card-eyebrow"');
    expect(prHtml).toContain('data-slot="reference-branch-flow"');
    expect(prHtml).toContain('feat/hover-v2');
    expect(prHtml).toContain('→');
    expect(prHtml).toContain('main');
    expect(prHtml).toContain('>XL<');
    expect(prHtml).not.toContain('>@xiao_lfeng<');
    expect(prHtml).toContain('已批准');
    expect(prHtml).toContain('设计系统');
    expect(prHtml).not.toContain('>开放中<');
    expect(prHtml).toContain('title="开放中"');
    expect(prHtml).toContain('data-slot="link-card-footer-status-icon"');
    expect(prHtml).toContain('3/3 项检查通过');
    expect(prHtml).toContain('右侧打开');

    // 无真实标签的 PR（无论开放/已关闭/已合并）绝不把状态当成假标签渲染到标签行，仅由标题状态图标表达
    const noLabelOpenPrHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'reference',
          label: 'momentstream/engineering-docs · #973',
          end: '4 天前',
          title: 'docs(designs): 明确共用 Langfuse 的生产网络隔离边界',
          subtitle: '',
          body: '',
          author: { name: '@zhiyue' },
          diffStats: { additions: 10, deletions: 1 },
          badges: [{ text: '开放中', tone: 'primary', icon: 'git-pull-request' }],
          fields: [{ label: '分支', value: 'zhiyue/docs-prod-langfuse-boundary → main', mono: true }],
          footerText: '1/1 项检查通过',
          footerIconDataUrl: undefined,
          canonicalUrl: 'https://github.com/momentstream/engineering-docs/pull/973',
        })}
        source="plugin"
        pluginId="verdor-github"
        onOpenPlugin={vi.fn()}
      />,
    );
    expect(noLabelOpenPrHtml).not.toContain('data-slot="link-card-badge"');
    expect(noLabelOpenPrHtml).toContain('title="开放中"');

    // 行内 Label 展示不把相对时间 end 误拼到芯片名称里
    const prRoute = classifyLinkTarget('https://github.com/verdor-ai/verdor-desktop/pull/142', {
      pluginLinkRules: [
        {
          pluginId: 'verdor-github',
          ruleId: 'pr',
          patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
          icon: 'git-pull-request',
          openViewIdTemplate: 'pr-{owner}/{repo}#{number}',
          openSheet: true,
        },
      ],
    });
    expect(prRoute.kind).toBe('plugin');
    if (prRoute.kind === 'plugin') {
      const labelPres = resolveLabelPresentation({
        route: prRoute,
        card: prCard,
      });
      expect(labelPres.displayName).toBe('verdor-ai/verdor-desktop #142');
      expect(labelPres.displayName).not.toContain('2 小时前');
    }

    // Issue 卡：右侧行内状态文字 + 标签微点不重复状态胶囊
    const issueHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'reference',
          label: 'verdor-ai/verdor-desktop · #208',
          end: '5 小时前',
          title: '统一全仓 HoverCard 光学壳体',
          subtitle: '',
          author: { name: '@xiao_lfeng' },
          badges: [
            { text: '开放中', tone: 'primary', icon: 'circle-dot' },
            { text: '设计系统', tone: 'default' },
            { text: '视觉工艺', tone: 'amber' },
          ],
          fields: [],
          footerText: '4 条评论',
          canonicalUrl: 'https://github.com/verdor-ai/verdor-desktop/issues/208',
          openViewId: 'issue-verdor-ai/verdor-desktop#208',
        })}
        source="plugin"
        pluginId="verdor-github"
        onOpenPlugin={vi.fn()}
      />,
    );
    expect(issueHtml).toContain('data-slot="reference-state-inline"');
    expect(issueHtml).toContain('设计系统');
    expect(issueHtml).toContain('视觉工艺');

    // Actions Grid 卡：顶栏状态点 + 单凹槽四格 + 绿/红指标高亮 + 查看详情
    const actionHtml = renderToStaticMarkup(
      <UniversalLinkCard
        card={makeCard({
          template: 'grid',
          label: 'release-desktop',
          end: 'v0.9.4',
          title: 'VerdorDesktop 四重门禁与公证签名构建',
          subtitle: '',
          badges: [{ text: '全部通过', tone: 'primary', icon: 'play' }],
          fields: [
            { label: '作业检查', value: '6 / 6 通过', mono: true },
            { label: '构建耗时', value: '1m 42s', mono: true },
            { label: '触发方式', value: 'push · xiao_lfeng', mono: false },
            { label: '目标提交', value: 'VerdorDesktop · 8a96102', mono: true },
          ],
          footerText: 'GitHub Actions · 3 分钟前',
          canonicalUrl: 'https://github.com/verdor-ai/verdor-desktop/actions/runs/9001',
          openViewId: 'run-verdor-ai/verdor-desktop#9001',
        })}
        source="plugin"
        pluginId="verdor-github"
        onOpenPlugin={vi.fn()}
      />,
    );
    expect(actionHtml).toContain('data-template="grid"');
    expect(actionHtml).toContain('全部通过');
    expect(actionHtml).toContain('data-slot="link-card-grid"');
    expect(actionHtml).toContain('text-[var(--verdor-done)]');
    expect(actionHtml).toContain('GitHub Actions · 3 分钟前');
    expect(actionHtml).toContain('查看详情');
  });
});

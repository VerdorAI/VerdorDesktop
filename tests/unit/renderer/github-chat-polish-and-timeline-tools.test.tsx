// @vitest-environment node
/**
 * GitHub 对话体验全链路回归测试（Track 1–6）：
 * - Track 1：HoverCard 插件按钮直开面板（`link-card-open-plugin`）与 Author / DiffStats 展示；
 * - Track 2：InlineLabel `#编号` / `@短SHA` 等宽灰化尾号拆分（零嵌套胶囊）；
 * - Track 3：`#` 引用卡片真实状态图标与 `openViewId` 推导；
 * - Track 4：时间线 `plugin__verdor-github__*` / `gh` 代理 / 通用插件步骤双语动词与中性图标；
 * - Track 5：行内短代码 `` `owner/repo#1111` `` / `` `owner/repo@8a96102` `` 渲染与防嵌套 `<a>` 守护；
 * - Track 6：缺省 `` `#1234` `` Open 优先排序、多仓 HoverCard 切换器与未命中静默回退。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  splitTrailingPluginRefSuffix,
  type PluginLinkPatternRule,
} from '@shared/types/index';
import { VerdorMarkdown } from '@/components/markdown';
import { MediaStackThumbCard } from '@/components/common/MediaStackThumbCard';
import { derivePluginMentionOpenViewId } from '@/components/common/pluginMentionVisual';
import {
  InlineLabel,
  PluginLinkRulesContext,
  UniversalLinkCard,
  parseBareRefLookupPayload,
  sortBareRefCandidates,
} from '@/features/link-preview';
import {
  parseBareIssueOrPrNumber,
  resolveInlineCodePluginLink,
} from '@/features/link-preview/linkPatterns';
import {
  classifyActivityStep,
  resolveLocalizedVerbLabel,
} from '@/entities/timeline';
import { renderVerbIcon } from '@/features/chat-timeline/TimelineStep';
import { changeRendererLanguage } from '@/i18n';
import { makeCard } from './helpers/link-preview-fixtures';

const GITHUB_RULES: readonly PluginLinkPatternRule[] = [
  {
    pluginId: 'verdor-github',
    ruleId: 'verdor-github-pr',
    patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
    icon: 'git-pull-request',
    openViewIdTemplate: 'pr-{{owner}}/{{repo}}#{{number}}',
    openSheet: true,
  },
  {
    pluginId: 'verdor-github',
    ruleId: 'verdor-github-issue',
    patterns: ['https://github.com/{owner}/{repo}/issues/{number}'],
    icon: 'circle-dot',
    openViewIdTemplate: 'issue-{{owner}}/{{repo}}#{{number}}',
    openSheet: true,
  },
  {
    pluginId: 'verdor-github',
    ruleId: 'verdor-github-commit',
    patterns: ['https://github.com/{owner}/{repo}/commit/{sha}'],
    icon: 'git-commit-horizontal',
    openViewIdTemplate: 'commit-{{owner}}/{{repo}}@{{sha}}',
    openSheet: true,
  },
];

describe('GitHub 对话细节优化、短代码渲染与时间线工具步骤美化', () => {
  afterEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  it('Track 1 & 6：UniversalLinkCard 渲染插件直开按钮、Author/DiffStats 与多仓切换条（零原生 select）', () => {
    const onSelect = vi.fn();
    const card = makeCard({
      template: 'reference',
      label: 'VerdorAI/VerdorDaemon',
      end: '#251',
      title: 'Daemon active open PR',
      badges: [{ text: '开放中', tone: 'primary', icon: 'git-pull-request' }],
      author: { name: '@xiao_lfeng' },
      diffStats: { additions: 88, deletions: 12 },
      openViewId: 'pr-VerdorAI/VerdorDaemon#251',
      openSheet: true,
    });
    const html = renderToStaticMarkup(
      React.createElement(UniversalLinkCard, {
        card,
        source: 'plugin',
        pluginId: 'verdor-github',
        onOpenPlugin: vi.fn(),
        onOpenInRightSide: vi.fn(),
        candidateSwitcher: {
          activeId: 'VerdorAI/VerdorDaemon',
          onSelect,
          items: [
            {
              id: 'VerdorAI/VerdorDaemon',
              label: 'VerdorDaemon',
              icon: 'git-pull-request',
              iconTone: 'success',
            },
            {
              id: 'VerdorAI/VerdorDesktop',
              label: 'VerdorDesktop',
              icon: 'git-merge',
              iconTone: 'purple',
            },
          ],
        },
      }),
    );

    expect(html).toContain('data-slot="link-card-open-plugin"');
    expect(html).not.toContain('data-slot="link-card-open-right-side"');
    expect(html).toContain('data-slot="reference-author-block"');
    expect(html).toContain('xiao_lfeng');
    expect(html).toContain('>XL<');
    expect(html).toContain('data-slot="reference-diff-block"');
    expect(html).toContain('+88');
    expect(html).toContain('-12');
    expect(html).toContain('data-slot="link-card-candidate-switcher"');
    expect(html).toContain('VerdorDaemon');
    expect(html).toContain('VerdorDesktop');
    expect(html).not.toContain('<select');
  });

  it('Track 2：插件 InlineLabel 将末尾 #编号 与 @短SHA 拆分为等宽灰化尾号（零嵌套胶囊）', () => {
    expect(splitTrailingPluginRefSuffix('VerdorAI/VerdorDesktop #251')).toEqual({
      base: 'VerdorAI/VerdorDesktop',
      suffix: '#251',
    });
    expect(splitTrailingPluginRefSuffix('VerdorAI/VerdorDesktop @8a96102')).toEqual({
      base: 'VerdorAI/VerdorDesktop',
      suffix: '@8a96102',
    });
    expect(splitTrailingPluginRefSuffix('计价重构 PR')).toBeNull();

    const html = renderToStaticMarkup(
      React.createElement(InlineLabel, {
        presentation: {
          kind: 'plugin',
          leadingIcon: 'git-merge',
          leadingIconTone: 'purple',
          displayName: 'VerdorAI/VerdorDesktop #251',
          trailing: null,
          tone: 'plugin',
          targetKey: 'https://github.com/VerdorAI/VerdorDesktop/pull/251',
        },
      }),
    );
    expect(html).toContain('data-slot="inline-label-name"');
    expect(html).toContain('VerdorAI/VerdorDesktop');
    expect(html).toContain('data-slot="inline-label-ref-suffix"');
    expect(html).toContain('#251');
    expect(html).not.toContain('data-slot="inline-label-badge"');
  });

  it('Track 3：# 引用推导直开 viewId，且略缩卡片按语义图标类型展示真实状态', () => {
    expect(derivePluginMentionOpenViewId('pr:VerdorAI/VerdorDesktop:251')).toBe(
      'pr-VerdorAI/VerdorDesktop#251',
    );
    expect(derivePluginMentionOpenViewId('issue:VerdorAI/VerdorDaemon:77')).toBe(
      'issue-VerdorAI/VerdorDaemon#77',
    );
    expect(derivePluginMentionOpenViewId('commit:VerdorAI/VerdorDesktop:8a96102d')).toBe(
      'commit-VerdorAI/VerdorDesktop@8a96102d',
    );

    const html = renderToStaticMarkup(
      React.createElement(MediaStackThumbCard, {
        item: {
          id: 'pm-1',
          kind: 'plugin_mention',
          name: 'Merged PR #251',
          quote: {
            id: 'q-1',
            kind: 'plugin_mention',
            pluginId: 'verdor-github',
            pluginDisplayName: 'GitHub',
            mentionId: 'pr:VerdorAI/VerdorDesktop:251',
            insertToken: 'VerdorAI/VerdorDesktop#251',
            sourceSessionId: 's-1',
            label: 'VerdorAI/VerdorDesktop #251',
            title: '#251 Fix i18n keys',
            previewMarkdown: '',
            resolvedContext: '',
            status: 'ready',
            filePath: 'VerdorAI/VerdorDesktop#251',
            icon: 'git-merge',
            openViewId: 'pr-VerdorAI/VerdorDesktop#251',
          },
        },
      }),
    );
    expect(html).toContain('data-slot="plugin-mention-status-icon"');
    expect(html).toContain('data-icon-kind="git-merge"');
    expect(html).toContain('#251');
  });

  it('Track 4：时间线以 100% 平台中立方式美化插件工具调用（零 verdor-github 特判），支持中英文热切与中性图标', async () => {
    await changeRendererLanguage('zh-CN');
    const prMeta = classifyActivityStep(
      'plugin__verdor-github__get_pull_request',
      JSON.stringify({ owner: 'VerdorAI', repo: 'VerdorDesktop', number: 251 }),
    );
    expect(prMeta.verb).toBe('tool');
    expect(prMeta.verbI18nKey).toBe('activity.pluginVerbs.generic');
    expect(prMeta.pluginToolIcon).toBe('puzzle');
    expect(prMeta.target).toContain('Github');
    expect(prMeta.target).toContain('get pull request');
    expect(prMeta.target).not.toContain('plugin__');
    expect(resolveLocalizedVerbLabel(prMeta.verb, prMeta.verbLabel, prMeta.verbI18nKey).done).toBe(
      '已运行插件操作',
    );

    await changeRendererLanguage('en-US');
    expect(resolveLocalizedVerbLabel(prMeta.verb, prMeta.verbLabel, prMeta.verbI18nKey).done).toBe(
      'Ran plugin action',
    );

    const wrappedReview = classifyActivityStep(
      'call_mcp_tool',
      JSON.stringify({
        ServerName: 'verdor-core',
        ToolName: 'plugin__verdor-github__review_pull_request_line',
        Arguments: {
          owner: 'VerdorAI',
          repo: 'VerdorDesktop',
          number: 251,
          path: 'src/app.tsx',
          line: 42,
        },
      }),
    );
    expect(wrappedReview.verbI18nKey).toBe('activity.pluginVerbs.generic');
    expect(wrappedReview.pluginToolIcon).toBe('puzzle');
    expect(wrappedReview.target).toContain('src/app.tsx');
    expect(wrappedReview.target).not.toContain('plugin__');

    const ghChecks = classifyActivityStep(
      'mcp__verdor-core__plugin__verdor-github__gh',
      JSON.stringify({ command: 'pr checks 251', owner: 'VerdorAI', repo: 'VerdorDesktop' }),
    );
    expect(ghChecks.verbI18nKey).toBe('activity.pluginVerbs.generic');
    expect(ghChecks.pluginToolIcon).toBe('puzzle');
    expect(ghChecks.target).toContain('VerdorDesktop');
    expect(ghChecks.target).not.toContain('plugin__');

    const genericPlugin = classifyActivityStep(
      'plugin__verdor-linear__list_issues',
      JSON.stringify({ query: 'urgent' }),
    );
    expect(genericPlugin.verbI18nKey).toBe('activity.pluginVerbs.generic');
    expect(genericPlugin.pluginToolIcon).toBe('puzzle');
    expect(genericPlugin.target).toContain('Linear');
    expect(genericPlugin.target).not.toContain('plugin__');

    // design/0052 ADR：插件图标在时间线内保持中性 text-muted-foreground
    const iconHtml = renderToStaticMarkup(
      React.createElement('span', null, renderVerbIcon('tool', false, false, 'git-pull-request')),
    );
    expect(iconHtml).toContain('lucide-git-pull-request');
    expect(iconHtml).toContain('text-muted-foreground');
  });

  it('Track 5：行内短代码 `owner/repo#1111` 与 `owner/repo@sha` 升级为胶囊，且防嵌套链接与源码文件误伤', () => {
    expect(resolveInlineCodePluginLink('VerdorAI/VerdorDesktop#1111', GITHUB_RULES)).toEqual({
      href: 'https://github.com/VerdorAI/VerdorDesktop/issues/1111',
      displayText: 'VerdorAI/VerdorDesktop #1111',
    });
    expect(resolveInlineCodePluginLink('vercel/next.js #42', GITHUB_RULES)).toEqual({
      href: 'https://github.com/vercel/next.js/issues/42',
      displayText: 'vercel/next.js #42',
    });
    expect(resolveInlineCodePluginLink('VerdorAI/VerdorDesktop@8a96102d', GITHUB_RULES)).toEqual({
      href: 'https://github.com/VerdorAI/VerdorDesktop/commit/8a96102d',
      displayText: 'VerdorAI/VerdorDesktop @8a96102',
    });
    expect(resolveInlineCodePluginLink('src/app.tsx#12', GITHUB_RULES)).toBeNull();
    expect(resolveInlineCodePluginLink('VerdorAI/VerdorDesktop#1111', [])).toBeNull();

    // 在 chat-prose Markdown 中：独立短代码升级为 InlineLabel，链接内短代码严禁二次嵌套 <a>
    const mdHtml = renderToStaticMarkup(
      React.createElement(
        PluginLinkRulesContext.Provider,
        { value: GITHUB_RULES },
        React.createElement(VerdorMarkdown, {
          profile: 'chat-prose',
          content:
            '参考 `VerdorAI/VerdorDesktop#1111` 以及 [`VerdorAI/VerdorDesktop#2222`](https://github.com/VerdorAI/VerdorDesktop/pull/2222)。',
        }),
      ),
    );
    expect(mdHtml).toContain('href="https://github.com/VerdorAI/VerdorDesktop/issues/1111"');
    expect(mdHtml).toContain('data-slot="inline-label-ref-suffix"');
    expect(mdHtml).toContain('#1111');
    // 外层已为 <a> 时，内部 `VerdorAI/VerdorDesktop#2222` 保持普通 <code>，绝不嵌套第二个 <a>
    expect(mdHtml.match(/href="https:\/\/github\.com\/VerdorAI\/VerdorDesktop\/issues\/2222"/g)).toBeNull();
  });

  it('Track 6：缺省编号 `#xxxx` 词法校验与多仓候选 Open 优先稳定排序', () => {
    expect(parseBareIssueOrPrNumber('#251')).toBe(251);
    expect(parseBareIssueOrPrNumber(' #42 ')).toBe(42);
    expect(parseBareIssueOrPrNumber('#0')).toBeNull();
    expect(parseBareIssueOrPrNumber('#fff')).toBeNull();
    expect(parseBareIssueOrPrNumber('#1a2b3c')).toBeNull();
    expect(parseBareIssueOrPrNumber('#12345678')).toBeNull();

    const parsed = parseBareRefLookupPayload(
      JSON.stringify({
        number: 251,
        candidates: [
          {
            repo: 'VerdorAI/VerdorCLI',
            shortRepo: 'VerdorCLI',
            kind: 'issue',
            state: 'closed',
            icon: 'circle-slash',
            canonicalUrl: 'https://github.com/VerdorAI/VerdorCLI/issues/251',
            openViewId: 'issue-VerdorAI/VerdorCLI#251',
            card: { template: 'reference', label: 'VerdorAI/VerdorCLI', end: '#251', title: 'CLI closed' },
          },
          {
            repo: 'VerdorAI/VerdorDesktop',
            shortRepo: 'VerdorDesktop',
            kind: 'pr',
            state: 'merged',
            icon: 'git-merge',
            canonicalUrl: 'https://github.com/VerdorAI/VerdorDesktop/pull/251',
            openViewId: 'pr-VerdorAI/VerdorDesktop#251',
            card: { template: 'reference', label: 'VerdorAI/VerdorDesktop', end: '#251', title: 'Desktop merged' },
          },
          {
            repo: 'VerdorAI/VerdorDaemon',
            shortRepo: 'VerdorDaemon',
            kind: 'pr',
            state: 'open',
            icon: 'git-pull-request',
            canonicalUrl: 'https://github.com/VerdorAI/VerdorDaemon/pull/251',
            openViewId: 'pr-VerdorAI/VerdorDaemon#251',
            card: { template: 'reference', label: 'VerdorAI/VerdorDaemon', end: '#251', title: 'Daemon open' },
          },
        ],
      }),
    );

    const ordered = sortBareRefCandidates(parsed);
    expect(ordered.map((c) => `${c.shortRepo}:${c.state}`)).toEqual([
      'VerdorDaemon:open',
      'VerdorDesktop:merged',
      'VerdorCLI:closed',
    ]);
  });
});

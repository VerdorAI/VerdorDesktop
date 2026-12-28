// @vitest-environment node
/**
 * GitHub 对话内行内 Label 视觉与语义回归测试：
 * - 严格禁止 Label 嵌套 Label（彻底杜绝尾部 `Open` / `Merged` / `Closed` / `Draft` 嵌套小标签）；
 * - 前置图标直接通过图标类型 + 语义色表达 PR / Issue / Commit 当前状态；
 * - 兼容旧版守护进程泛化图标回退、防御运行期非法 `{ kind: 'badge' }` 注入，并同步校验 HoverCard、拖拽与 SDUI 原语。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { InlineLabelPresentation, PluginLinkPatternRule } from '@shared/types/index';
import {
  InlineLabel,
  LinkPreviewCache,
  SmartThreadLink,
  UniversalLinkCard,
  classifyLinkTarget,
  enforceInlineLabelTrailingPolicy,
  resolveLabelPresentation,
  resolvePluginLeadingIconState,
} from '@/features/link-preview';
import {
  SduiCommentThreadNode,
  EntityStatePill,
} from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import { SduiCompactListNode } from '@/features/plugins/sdui/primitives/SduiCompactListNode';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import { resolveInlineChipPresentation } from '@/features/composer/composerTriggers';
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

describe('GitHub 对话行内 Label：前置状态图标着色与禁止 Label 嵌套 Label', () => {
  it('PR 四种状态（Open 绿 / Merged 紫 / Closed 红 / Draft 灰）与离线占位均由前置图标表达且零嵌套尾标', () => {
    const prUrl = 'https://github.com/VerdorAI/VerdorDesktop/pull/251';
    const route = classifyLinkTarget(prUrl, { pluginLinkRules: GITHUB_RULES });
    expect(route.kind).toBe('plugin');
    if (route.kind !== 'plugin') throw new Error('Expected plugin route');

    const cases: Array<{
      readonly name: string;
      readonly badge: { text: string; tone: 'primary' | 'default' | 'destructive' | 'muted'; icon: string };
      readonly expectedIcon: string;
      readonly expectedTone: string | undefined;
    }> = [
      {
        name: 'PR Open',
        badge: { text: '开放中', tone: 'primary', icon: 'git-pull-request' },
        expectedIcon: 'git-pull-request',
        expectedTone: 'success',
      },
      {
        name: 'PR Merged',
        badge: { text: '已合并', tone: 'default', icon: 'git-merge' },
        expectedIcon: 'git-merge',
        expectedTone: 'purple',
      },
      {
        name: 'PR Closed',
        badge: { text: '已关闭', tone: 'destructive', icon: 'git-pull-request-closed' },
        expectedIcon: 'git-pull-request-closed',
        expectedTone: 'danger',
      },
      {
        name: 'PR Draft',
        badge: { text: '草稿', tone: 'muted', icon: 'git-pull-request-draft' },
        expectedIcon: 'git-pull-request-draft',
        expectedTone: 'muted',
      },
      {
        name: 'PR Offline Fallback',
        badge: { text: 'PR', tone: 'muted', icon: 'git-pull-request' },
        expectedIcon: 'git-pull-request',
        expectedTone: undefined,
      },
    ];

    for (const tc of cases) {
      const pres = resolveLabelPresentation({
        route,
        markdownText: prUrl,
        canDirectOpenPlugin: true,
        card: makeCard({
          label: 'VerdorAI/VerdorDesktop',
          end: '#251',
          badges: [tc.badge],
          openViewId: 'pr-VerdorAI/VerdorDesktop#251',
          openSheet: true,
        }),
      });
      expect(pres.leadingIcon, tc.name).toBe(tc.expectedIcon);
      expect(pres.leadingIconTone, tc.name).toBe(tc.expectedTone);
      expect(pres.trailing, `${tc.name} 严禁尾部嵌套 Badge`).toBeNull();

      const html = renderToStaticMarkup(React.createElement(InlineLabel, { presentation: pres }));
      expect(html, tc.name).toContain(`data-leading-icon="${tc.expectedIcon}"`);
      if (tc.expectedTone) {
        expect(html, tc.name).toContain(`data-leading-icon-tone="${tc.expectedTone}"`);
      } else {
        expect(html, tc.name).not.toContain('data-leading-icon-tone=');
      }
      expect(html, tc.name).not.toContain('inline-label-trailing-badge');
      expect(html, tc.name).not.toContain('verdor-inline-label__badge');
      expect(html, tc.name).not.toContain(`>${tc.badge.text}<`);
    }
  });

  it('Issue 三种状态（Open 绿 / Completed 紫 / Not Planned 灰）与 Commit 中性图标均正确映射且零嵌套尾标', () => {
    const issueUrl = 'https://github.com/VerdorAI/VerdorDesktop/issues/42';
    const commitUrl = 'https://github.com/VerdorAI/VerdorDesktop/commit/8a96102d1234';
    const issueRoute = classifyLinkTarget(issueUrl, { pluginLinkRules: GITHUB_RULES });
    const commitRoute = classifyLinkTarget(commitUrl, { pluginLinkRules: GITHUB_RULES });
    if (issueRoute.kind !== 'plugin' || commitRoute.kind !== 'plugin') {
      throw new Error('Expected plugin routes');
    }

    const openIssue = resolveLabelPresentation({
      route: issueRoute,
      canDirectOpenPlugin: true,
      card: makeCard({ badges: [{ text: 'Open', tone: 'primary', icon: 'circle-dot' }] }),
    });
    expect(openIssue.leadingIcon).toBe('circle-dot');
    expect(openIssue.leadingIconTone).toBe('success');
    expect(openIssue.trailing).toBeNull();

    const completedIssue = resolveLabelPresentation({
      route: issueRoute,
      canDirectOpenPlugin: true,
      card: makeCard({ badges: [{ text: 'Closed', tone: 'default', icon: 'circle-check' }] }),
    });
    expect(completedIssue.leadingIcon).toBe('circle-check');
    expect(completedIssue.leadingIconTone).toBe('purple');
    expect(completedIssue.trailing).toBeNull();

    const notPlannedIssue = resolveLabelPresentation({
      route: issueRoute,
      canDirectOpenPlugin: true,
      card: makeCard({ badges: [{ text: 'Closed', tone: 'muted', icon: 'circle-slash' }] }),
    });
    expect(notPlannedIssue.leadingIcon).toBe('circle-slash');
    expect(notPlannedIssue.leadingIconTone).toBe('muted');
    expect(notPlannedIssue.trailing).toBeNull();

    const commitPres = resolveLabelPresentation({
      route: commitRoute,
      canDirectOpenPlugin: true,
      card: makeCard({ badges: [{ text: 'Commit', tone: 'muted', icon: 'git-commit-horizontal' }] }),
    });
    expect(commitPres.leadingIcon).toBe('git-commit-horizontal');
    expect(commitPres.leadingIconTone).toBeUndefined();
    expect(commitPres.trailing).toBeNull();
  });

  it('向后兼容旧版守护进程泛化图标，并在运行期硬拦任意嵌套 badge 尾标注入', () => {
    expect(
      resolvePluginLeadingIconState({
        badge: { text: 'Merged', tone: 'default', icon: 'git-pull-request' },
      }),
    ).toEqual({ leadingIcon: 'git-merge', leadingIconTone: 'purple' });

    expect(
      resolvePluginLeadingIconState({
        badge: { text: 'Closed', tone: 'destructive', icon: 'git-pull-request' },
      }),
    ).toEqual({ leadingIcon: 'git-pull-request-closed', leadingIconTone: 'danger' });

    expect(
      resolvePluginLeadingIconState({
        badge: { text: 'Draft', tone: 'muted', icon: 'git-pull-request' },
      }),
    ).toEqual({ leadingIcon: 'git-pull-request-draft', leadingIconTone: 'muted' });

    // 防御性运行期拦截：强塞非法 { kind: 'badge' } 到 InlineLabel 仍被剥离
    const legacyBadgeTrailing = {
      kind: 'badge',
      text: 'Open',
      tone: 'primary',
    } as unknown as InlineLabelPresentation['trailing'];
    expect(enforceInlineLabelTrailingPolicy('plugin', legacyBadgeTrailing)).toBeNull();

    const tampered: InlineLabelPresentation = {
      kind: 'plugin',
      leadingIcon: 'git-pull-request-closed',
      leadingIconTone: 'danger',
      displayName: 'VerdorDesktop #251',
      trailing: legacyBadgeTrailing,
      tone: 'plugin',
      targetKey: 'https://github.com/VerdorAI/VerdorDesktop/pull/251',
    };
    const html = renderToStaticMarkup(React.createElement(InlineLabel, { presentation: tampered }));
    expect(html).toContain('data-leading-icon="git-pull-request-closed"');
    expect(html).toContain('data-leading-icon-tone="danger"');
    expect(html).not.toContain('data-slot="inline-label-trailing"');
    expect(html).not.toContain('Open');

    // 输入舱插件芯片解析同样绝不产出嵌套 badge
    const chip = resolveInlineChipPresentation('pr:251', '#251', {
      tone: 'plugin',
      leadingIcon: 'git-pull-request',
      badgeText: 'Closed',
    });
    expect(chip.leadingIcon).toBe('git-pull-request-closed');
    expect(chip.leadingIconTone).toBe('danger');
    expect(chip.trailing).toBeNull();
  });

  it('SmartThreadLink、UniversalLinkCard、SduiCompactListNode 与 EntityStatePill 状态图标与色调全链路统一', async () => {
    const cache = new LinkPreviewCache(16);
    const prUrl = 'https://github.com/VerdorAI/VerdorDesktop/pull/251';
    await cache.fetch({
      hostId: 'default',
      url: prUrl,
      routeKind: 'plugin',
      fetcher: async () => ({
        ok: true,
        source: 'plugin',
        pluginId: 'verdor-github',
        card: makeCard({
          template: 'reference',
          label: 'VerdorAI/VerdorDesktop',
          end: '#251',
          title: 'Refactor inline label icons',
          badges: [{ text: '已关闭', tone: 'destructive', icon: 'git-pull-request-closed' }],
          openViewId: 'pr-VerdorAI/VerdorDesktop#251',
          openSheet: true,
        }),
      }),
    });

    const smartHtml = renderToStaticMarkup(
      React.createElement(
        SmartThreadLink,
        { href: prUrl, pluginLinkRules: GITHUB_RULES, cache },
        prUrl,
      ),
    );
    expect(smartHtml).toContain('data-leading-icon="git-pull-request-closed"');
    expect(smartHtml).toContain('data-leading-icon-tone="danger"');
    expect(smartHtml).not.toContain('inline-label-trailing-badge');
    expect(smartHtml).not.toContain('已关闭');

    // HoverCard（UniversalLinkCard）对 Merged PR 使用绛紫而非砖红/竹黄 --verdor-lapis
    const mergedCardHtml = renderToStaticMarkup(
      React.createElement(UniversalLinkCard, {
        card: makeCard({
          template: 'reference',
          label: 'VerdorAI/VerdorDesktop',
          end: '#250',
          title: 'Shipped PR',
          badges: [{ text: '已合并', tone: 'default', icon: 'git-merge' }],
        }),
        source: 'plugin',
      }),
    );
    expect(mergedCardHtml).toContain('var(--label-plugin-indigo, var(--verdor-plum))');

    // EntityStatePill：PR Closed 用 --destructive 红色，不再误染紫色
    const closedPrPillHtml = renderToStaticMarkup(
      React.createElement(EntityStatePill, { state: 'closed', entityKind: 'pull_request' }),
    );
    expect(closedPrPillHtml).toContain('var(--destructive)');

    // SduiCompactListNode：pr-closed 渲染 text-destructive 红色图标
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockReturnValue({
      data: { items: [{ id: 'pr-1', title: 'Closed PR', icon: 'pr-closed', number: 12 }] },
      loading: false,
      errorReason: '',
      errorDetail: '',
      reload: vi.fn(),
    });
    const listHtml = renderToStaticMarkup(
      React.createElement(SduiCompactListNode, {
        node: {
          id: 'gh-pr-list',
          kind: 'compact_list',
          label: '',
          text: '',
          stateKey: '',
          visibleWhen: '',
          disabledWhen: '',
          actionId: '',
          actionKind: '',
          actionPayloadJson: '',
          propsJson: '{}',
          children: [],
          clientOnly: true,
          linkTargetId: '',
          optimisticSheetJson: '',
          dataKey: 'repo:prs',
        },
        props: {},
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      }),
    );
    expect(listHtml).toContain('text-destructive');
    expect(SduiCommentThreadNode).toBeDefined();
  });
});

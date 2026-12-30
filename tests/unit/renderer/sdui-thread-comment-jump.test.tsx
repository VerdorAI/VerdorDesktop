// @vitest-environment node
/**
 * GitHub 携带评论/审查/行级批注锚点链接（`#issuecomment-*` / `#pullrequestreview-*` / `#discussion_r*`）
 * 精准定位跳转协调器、Markdown/短代码入口解析与审阅行内批注自动展开高亮单元测试
 * （严守 `spec/0003` 单文件 <= 400 行、零跳过、零模拟假数据）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PluginLinkPatternRule } from '@shared/types/index';
import { getMarkdownProfileConfig, preprocessMarkdown } from '@/components/markdown';
import { resolveInlineCodePluginLink } from '@/features/link-preview/linkPatterns';
import { resolveTimelineJumpTarget } from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import {
  SduiThreadReviewCard,
  type NormalizedTimelineEntry,
} from '@/features/plugins/sdui/primitives/SduiThreadTimelineParts';
import {
  clearPendingSduiThreadJumpsForTests,
  consumePendingSduiThreadJump,
  isMatchingJumpView,
  parseGitHubEntityUrlWithAnchor,
  parseThreadAnchorFromUrl,
  peekPendingSduiThreadJump,
  scheduleSduiThreadJump,
} from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import { changeRendererLanguage, rendererI18n } from '@/i18n';

const GITHUB_RULES: readonly PluginLinkPatternRule[] = [
  {
    pluginId: 'verdor-github',
    ruleId: 'gh-issue',
    patterns: ['https://github.com/{owner}/{repo}/issues/{number}'],
    icon: 'circle-dot',
    openViewIdTemplate: 'issue-{owner}/{repo}#{number}',
    openSheet: true,
  },
  {
    pluginId: 'verdor-github',
    ruleId: 'gh-pr',
    patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
    icon: 'git-pull-request',
    openViewIdTemplate: 'pr-{owner}/{repo}#{number}',
    openSheet: true,
  },
];

describe('GitHub comment / review / inline-review anchor jump coordination', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
    clearPendingSduiThreadJumpsForTests();
  });

  afterEach(() => {
    clearPendingSduiThreadJumpsForTests();
  });

  it('parses issuecomment, pullrequestreview, discussion_r, r, event, and root fragments from URLs', () => {
    expect(
      parseThreadAnchorFromUrl(
        'https://github.com/momentstream/engineering-docs/issues/969#issuecomment-8212821909',
      ),
    ).toEqual({
      anchorId: '8212821909',
      rawFragment: 'issuecomment-8212821909',
      kind: 'comment',
      numericId: '8212821909',
    });

    expect(
      parseThreadAnchorFromUrl(
        'https://github.com/momentstream/engineering-docs/pull/971#pullrequestreview-30299',
      ),
    ).toEqual({
      anchorId: 'review-30299',
      rawFragment: 'pullrequestreview-30299',
      kind: 'review',
      numericId: '30299',
    });

    expect(
      parseThreadAnchorFromUrl(
        'https://github.com/momentstream/engineering-docs/pull/971#discussion_r7001',
      ),
    ).toEqual({
      anchorId: 'inline-comment-7001',
      rawFragment: 'discussion_r7001',
      kind: 'inline_comment',
      numericId: '7001',
    });

    expect(
      parseThreadAnchorFromUrl('https://github.com/momentstream/engineering-docs/pull/971#r7002'),
    ).toEqual({
      anchorId: 'inline-comment-7002',
      rawFragment: 'r7002',
      kind: 'inline_comment',
      numericId: '7002',
    });

    expect(
      parseThreadAnchorFromUrl('https://github.com/momentstream/engineering-docs/issues/969#event-55'),
    ).toEqual({
      anchorId: 'event-55',
      rawFragment: 'event-55',
      kind: 'event',
      numericId: '55',
    });

    expect(
      parseThreadAnchorFromUrl('https://github.com/momentstream/engineering-docs/issues/969#issue-10'),
    ).toEqual({
      anchorId: 'root',
      rawFragment: 'issue-10',
      kind: 'root',
    });

    expect(
      parseThreadAnchorFromUrl('https://github.com/momentstream/engineering-docs/issues/969'),
    ).toBeNull();

    const parsedEntity = parseGitHubEntityUrlWithAnchor(
      'https://github.com/momentstream/engineering-docs/issues/969#issuecomment-8212821909',
    );
    expect(parsedEntity).toEqual({
      repo: 'momentstream/engineering-docs',
      number: 969,
      entityKind: 'issue',
      openViewId: 'issue-momentstream/engineering-docs#969',
      anchor: {
        anchorId: '8212821909',
        rawFragment: 'issuecomment-8212821909',
        kind: 'comment',
        numericId: '8212821909',
      },
    });
  });

  it('matches pending jump across issue-to-pr upgrade and clears cleanly after consume', () => {
    const pending = scheduleSduiThreadJump({
      viewId: 'issue-momentstream/engineering-docs#969',
      anchorId: '8212821909',
      rawFragment: 'issuecomment-8212821909',
      kind: 'comment',
      numericId: '8212821909',
    });
    expect(pending).toBeTruthy();

    // GitHub /issues/969 实际为 PR 升格为 pr-momentstream/engineering-docs#969 时仍能命中待定位队列
    expect(
      isMatchingJumpView(
        'issue-momentstream/engineering-docs#969',
        'pr-momentstream/engineering-docs#969',
      ),
    ).toBe(true);
    expect(
      isMatchingJumpView(
        'issue-momentstream/engineering-docs#969',
        'pr-momentstream/engineering-docs#970',
      ),
    ).toBe(false);

    const peeked = peekPendingSduiThreadJump('pr-momentstream/engineering-docs#969');
    expect(peeked?.anchorId).toBe('8212821909');
    expect(peekPendingSduiThreadJump('pr-momentstream/engineering-docs#970')).toBeNull();

    consumePendingSduiThreadJump(pending!.seq);
    expect(peekPendingSduiThreadJump('pr-momentstream/engineering-docs#969')).toBeNull();
    expect(peekPendingSduiThreadJump('issue-momentstream/engineering-docs#969')).toBeNull();
  });

  it('resolves comment, review, inline discussion_r comment (with expandReviewId), and URL-fragment fallback in timeline', () => {
    const timeline: readonly NormalizedTimelineEntry[] = [
      {
        id: '8212821909',
        entryKind: 'comment',
        author: 'xiaolfeng',
        body: '补记确认',
        url: 'https://github.com/momentstream/engineering-docs/issues/969#issuecomment-8212821909',
      },
      {
        id: 'review-302',
        entryKind: 'review',
        author: 'alice',
        state: 'changes_requested',
        body: '请补齐异常处理',
        url: 'https://github.com/momentstream/engineering-docs/pull/969#pullrequestreview-302',
        inlineComments: [
          {
            id: '7001',
            path: 'internal/billing/calc.go',
            line: 42,
            body: '这里需要检查除零',
            url: 'https://github.com/momentstream/engineering-docs/pull/969#discussion_r7001',
          },
        ],
      },
      {
        id: 'IC_kwDO_graph_id',
        entryKind: 'comment',
        author: 'bob',
        body: '按 URL fragment 兜底匹配',
        url: 'https://github.com/momentstream/engineering-docs/issues/969#issuecomment-55555',
      },
      {
        id: 'event-55',
        entryKind: 'event',
        actor: 'bob',
        eventType: 'labeled',
      },
    ];

    expect(
      resolveTimelineJumpTarget(
        {
          anchorId: '8212821909',
          rawFragment: 'issuecomment-8212821909',
          kind: 'comment',
          numericId: '8212821909',
        },
        timeline,
      ),
    ).toEqual({ domAnchorId: '8212821909', entryId: '8212821909' });

    expect(
      resolveTimelineJumpTarget(
        {
          anchorId: 'review-302',
          rawFragment: 'pullrequestreview-302',
          kind: 'review',
          numericId: '302',
        },
        timeline,
      ),
    ).toEqual({ domAnchorId: 'review-302', entryId: 'review-302' });

    expect(
      resolveTimelineJumpTarget(
        {
          anchorId: 'inline-comment-7001',
          rawFragment: 'discussion_r7001',
          kind: 'inline_comment',
          numericId: '7001',
        },
        timeline,
      ),
    ).toEqual({
      domAnchorId: 'inline-comment-7001',
      entryId: 'review-302',
      expandReviewId: 'review-302',
    });

    expect(
      resolveTimelineJumpTarget(
        {
          anchorId: '55555',
          rawFragment: 'issuecomment-55555',
          kind: 'comment',
          numericId: '55555',
        },
        timeline,
      ),
    ).toEqual({ domAnchorId: 'IC_kwDO_graph_id', entryId: 'IC_kwDO_graph_id' });

    expect(
      resolveTimelineJumpTarget(
        {
          anchorId: 'event-55',
          rawFragment: 'event-55',
          kind: 'event',
          numericId: '55',
        },
        timeline,
      ),
    ).toEqual({ domAnchorId: 'event-55', entryId: 'event-55' });
  });

  it('preserves comment/review fragments in inline code plugin links and plugin-sdui entity refs, and expands highlighted inline review comments', () => {
    const inlineCode = resolveInlineCodePluginLink(
      'momentstream/engineering-docs#969#issuecomment-8212821909',
      GITHUB_RULES,
    );
    expect(inlineCode).toEqual({
      href: 'https://github.com/momentstream/engineering-docs/issues/969#issuecomment-8212821909',
      displayText: 'momentstream/engineering-docs#969#issuecomment-8212821909',
    });

    const preprocessed = preprocessMarkdown(
      '详见 #969#issuecomment-8212821909 与 momentstream/engineering-docs#971#pullrequestreview-302',
      getMarkdownProfileConfig('plugin-sdui'),
    );
    expect(preprocessed.markdown).toContain('data-target="#969#issuecomment-8212821909"');
    expect(preprocessed.markdown).toContain(
      'data-target="momentstream/engineering-docs#971#pullrequestreview-302"',
    );

    const reviewHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiThreadReviewCard, {
          entry: {
            id: 'review-302',
            entryKind: 'review',
            author: 'alice',
            state: 'changes_requested',
            body: 'Review summary',
            inlineComments: [
              {
                id: '7001',
                path: 'internal/billing/calc.go',
                line: 42,
                body: 'Fix divide by zero',
              },
            ],
          },
          highlighted: false,
          forceExpandInline: true,
          highlightedInlineAnchorId: 'inline-comment-7001',
          canJumpToDiff: true,
          onJumpToDiffFile: () => {},
        }),
      ),
    );
    expect(reviewHtml).toContain('data-sdui-thread-anchor="inline-comment-7001"');
    expect(reviewHtml).toContain('data-sdui-inline-highlighted="true"');
    expect(reviewHtml).toContain('Fix divide by zero');
  });
});

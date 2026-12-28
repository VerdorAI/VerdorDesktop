// @vitest-environment node
/**
 * `BUG 0194` 回归测试：
 * - 验证 `scripts/check-i18n.mjs` 零依赖重复键扫描器能捕获顶层/嵌套/数组/转义重复 JSON 键，且全仓 22 份双语词典零重复键；
 * - 验证 `zh-CN` / `en-US` `rightSide.json` 完整保留全部 7 组 `sdui.*` 翻译（共 93 键），源码全部静态 `sdui.*` 引用均可解析；
 * - 验证 GitHub 插件高频复用的 SDUI 原语组件在真实双语 `rendererI18n` 渲染下绝不暴露 `sdui.*` 原始键名。
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18N_NAMESPACES, SUPPORTED_LOCALES } from '@shared/i18n/index';
import type { PluginViewNodeDto } from '@shared/types/index';
import { changeRendererLanguage, rendererI18n } from '@/i18n';
import { SduiCommentThreadNode } from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import { SduiCompactListNode } from '@/features/plugins/sdui/primitives/SduiCompactListNode';
import { SduiPendingReviewDock } from '@/features/plugins/sdui/primitives/SduiDiffReviewParts';
import { SduiDiffViewerNode } from '@/features/plugins/sdui/primitives/SduiDiffViewerNode';
import { SduiEntitySidebarNode } from '@/features/plugins/sdui/primitives/SduiEntitySidebarNode';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';

interface DuplicateJsonKeyIssue {
  readonly path: string;
  readonly firstLine: number;
  readonly duplicateLine: number;
}

interface CheckI18nGateModule {
  readonly findDuplicateJsonKeys: (source: string) => DuplicateJsonKeyIssue[];
  readonly runI18nGate: () => {
    readonly errors: string[];
    readonly totalKeys: number;
    readonly namespaceCount: number;
  };
}

let cachedGateModule: CheckI18nGateModule | null = null;

async function loadCheckI18nGate(): Promise<CheckI18nGateModule> {
  if (cachedGateModule) return cachedGateModule;
  const scriptUrl = pathToFileURL(path.resolve(process.cwd(), 'scripts/check-i18n.mjs')).href;
  cachedGateModule = (await import(scriptUrl)) as CheckI18nGateModule;
  return cachedGateModule;
}

function makeNode(
  partial: Partial<PluginViewNodeDto> & Pick<PluginViewNodeDto, 'id' | 'kind'>,
): PluginViewNodeDto {
  return {
    label: '',
    text: '',
    tone: 'default',
    surface: 'base',
    visibleWhen: '',
    disabledWhen: '',
    stateKey: '',
    actionId: '',
    actionKind: '',
    actionPayloadJson: '',
    propsJson: '{}',
    children: [],
    clientOnly: false,
    linkTargetId: '',
    optimisticSheetJson: '',
    dataKey: '',
    ...partial,
  };
}

function collectLeafCount(obj: Record<string, unknown>): number {
  let count = 0;
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      count += collectLeafCount(val as Record<string, unknown>);
    } else {
      count += 1;
    }
  }
  return count;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await changeRendererLanguage('zh-CN', 'zh-CN');
});

describe('BUG 0194 · rightSide.json 重复键门禁与 SDUI 双语完整渲染', () => {
  it('findDuplicateJsonKeys 检出顶层、嵌套、数组对象与 Unicode 转义重复键且不误报异枝同名键', async () => {
    const { findDuplicateJsonKeys } = await loadCheckI18nGate();

    const bug0194Sample = [
      '{',
      '  "sdui": { "sidebar": { "author": "发起人" } },',
      '  "sdui": { "compactList": { "empty": "暂无条目" } }',
      '}',
    ].join('\n');
    expect(findDuplicateJsonKeys(bug0194Sample)).toEqual([
      { path: 'sdui', firstLine: 2, duplicateLine: 3 },
    ]);

    const complexSample = [
      '{',
      '  "groupA": { "label": "A" },',
      '  "groupB": { "label": "B" },',
      '  "nested": {',
      '    "sdui": 1,',
      '    "\\u0073dui": 2',
      '  },',
      '  "arr": [{ "id": 1, "id": 2 }]',
      '}',
    ].join('\n');
    expect(findDuplicateJsonKeys(complexSample)).toEqual([
      { path: 'nested.sdui', firstLine: 5, duplicateLine: 6 },
      { path: 'arr[0].id', firstLine: 8, duplicateLine: 8 },
    ]);
  });

  it('全仓 22 份双语词典零重复键，rightSide.json 完整保留 7 组共 93 条 sdui.* 键且全部静态引用可解析', async () => {
    const { findDuplicateJsonKeys, runI18nGate } = await loadCheckI18nGate();
    const localesRoot = path.resolve(process.cwd(), 'src/shared/i18n/locales');

    for (const locale of SUPPORTED_LOCALES) {
      for (const ns of I18N_NAMESPACES) {
        const raw = fs.readFileSync(path.join(localesRoot, locale, `${ns}.json`), 'utf8');
        expect(findDuplicateJsonKeys(raw), `${locale}/${ns}.json duplicate keys`).toEqual([]);
      }

      const rightSide = JSON.parse(
        fs.readFileSync(path.join(localesRoot, locale, 'rightSide.json'), 'utf8'),
      ) as { sdui?: Record<string, unknown> };
      expect(Object.keys(rightSide.sdui ?? {})).toEqual(
        expect.arrayContaining([
          'compactList',
          'diff',
          'entityState',
          'review',
          'roles',
          'sidebar',
          'thread',
        ]),
      );
      expect(collectLeafCount(rightSide.sdui ?? {})).toBeGreaterThanOrEqual(93);
    }

    const gate = runI18nGate();
    expect(gate.errors).toEqual([]);
    expect(gate.namespaceCount).toBe(11);

    // 扫描 SDUI 原语源码中全部静态 sdui.* 键，确认双语下均能翻译且不退回裸键
    const primitivesDir = path.resolve(process.cwd(), 'src/renderer/features/plugins/sdui/primitives');
    const staticKeys = new Set<string>();
    for (const entry of fs.readdirSync(primitivesDir)) {
      if (!entry.endsWith('.tsx') && !entry.endsWith('.ts')) continue;
      const src = fs.readFileSync(path.join(primitivesDir, entry), 'utf8');
      for (const match of src.matchAll(/['"](sdui\.[a-zA-Z0-9_.]+)['"]/g)) {
        staticKeys.add(match[1]);
      }
    }
    expect(staticKeys.size).toBeGreaterThanOrEqual(80);

    for (const locale of SUPPORTED_LOCALES) {
      await changeRendererLanguage(locale, locale);
      for (const key of staticKeys) {
        const translated = rendererI18n.t(key, {
          ns: 'rightSide',
          lng: locale,
          count: 2,
          time: '2026-12-28',
          shortcut: '⌘Enter',
        });
        expect(translated, `${locale} rightSide:${key}`).not.toBe(key);
        expect(translated.trim().length, `${locale} rightSide:${key} non-empty`).toBeGreaterThan(0);
      }
    }
  });

  it('真实双语渲染 GitHub 插件核心 SDUI 原语（评论/侧栏/Diff/审阅坞/列表）零裸露 sdui.* 键名', async () => {
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockReturnValue({
      data: null,
      loading: false,
      errorReason: '',
      errorDetail: '',
      reload: vi.fn(),
    });

    const onAction = vi.fn(async () => true);
    const onStateChange = vi.fn();

    const renderBundle = () =>
      renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n: rendererI18n },
          React.createElement(
            'div',
            null,
            React.createElement(SduiCommentThreadNode, {
              node: makeNode({ id: 'gh-thread', kind: 'comment_thread' }),
              props: {
                entityKind: 'pull_request',
                repo: 'VerdorAI/VerdorDesktop',
                number: 194,
                title: 'Fix duplicate sdui key',
                state: 'open',
                bodyAuthor: 'xiaolfeng',
                bodyAuthorRole: 'OWNER',
                bodyCreatedAt: '2026-12-28',
                bodyMarkdown: 'Merge duplicate sdui blocks.',
                replyActionId: 'post_comment',
              },
              state: {},
              onStateChange,
              onAction,
            }),
            React.createElement(SduiEntitySidebarNode, {
              node: makeNode({ id: 'gh-sidebar', kind: 'entity_sidebar' }),
              props: {
                entityKind: 'pull_request',
                repo: 'VerdorAI/VerdorDesktop',
                number: 194,
                state: 'open',
                reviewDecision: 'REVIEW_REQUIRED',
                bodyAuthor: 'xiaolfeng',
                branchFlow: 'fix/i18n -> master',
                additions: 12,
                deletions: 3,
                changedFiles: 2,
                bodyCreatedAt: '2026-12-28',
                bodyUpdatedAt: '2026-12-28',
                reviewSubmitActionId: 'submit_review',
                url: 'https://github.com/VerdorAI/VerdorDesktop/pull/194',
              },
              state: {},
              onStateChange,
              onAction,
            }),
            React.createElement(SduiDiffViewerNode, {
              node: makeNode({ id: 'gh-diff', kind: 'diff_viewer' }),
              props: {
                repo: 'VerdorAI/VerdorDesktop',
                targetNumber: 194,
                reviewSubmitActionId: 'submit_review',
                files: [
                  {
                    path: 'src/shared/i18n/locales/zh-CN/rightSide.json',
                    status: 'modified',
                    additions: 1,
                    deletions: 3,
                    patch: '@@ -1,2 +1,2 @@\n-old\n+new',
                  },
                ],
              },
              state: {},
              onStateChange,
              onAction,
            }),
            React.createElement(SduiPendingReviewDock, {
              drafts: [
                {
                  id: 'draft-1',
                  path: 'src/shared/i18n/locales/zh-CN/rightSide.json',
                  line: 1290,
                  side: 'additions',
                  body: 'Check merged sdui block',
                },
              ],
              reviewSubmitActionId: 'submit_review',
              repo: 'VerdorAI/VerdorDesktop',
              targetNumber: 194,
              onClearDrafts: vi.fn(),
              onAction,
            }),
            React.createElement(SduiCompactListNode, {
              node: makeNode({ id: 'gh-list', kind: 'compact_list' }),
              props: { items: [] },
              state: {},
              onStateChange,
              onAction,
            }),
          ),
        ),
      );

    await changeRendererLanguage('zh-CN', 'zh-CN');
    const zhHtml = renderBundle();
    expect(zhHtml).not.toMatch(/\bsdui\.[a-zA-Z0-9_.]+\b/);
    expect(zhHtml).toContain('开放中');
    expect(zhHtml).toContain('所有者');
    expect(zhHtml).toContain('发起人');
    expect(zhHtml).toContain('分支');
    expect(zhHtml).toContain('审阅与审批');
    expect(zhHtml).toContain('1 个变更文件');
    expect(zhHtml).toContain('条待发审阅批注');
    expect(zhHtml).toContain('暂无条目');

    await changeRendererLanguage('en-US', 'en-US');
    const enHtml = renderBundle();
    expect(enHtml).not.toMatch(/\bsdui\.[a-zA-Z0-9_.]+\b/);
    expect(enHtml).toContain('Open');
    expect(enHtml).toContain('Owner');
    expect(enHtml).toContain('Author');
    expect(enHtml).toContain('Branch');
    expect(enHtml).toContain('Review &amp; Approve');
    expect(enHtml).toContain('1 changed files');
    expect(enHtml).toContain('pending review comments');
    expect(enHtml).toContain('No items');
  });
});

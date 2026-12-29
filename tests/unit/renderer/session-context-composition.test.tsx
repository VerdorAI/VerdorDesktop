/**
 * @vitest-environment node
 *
 * 右下角上下文构成浮卡与 `deriveEffectiveContextWindowUsage` 单元测试（`design/0095`、`plan/0100` Wave 1B）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
    useSyncExternalStore: ((
      sub: Parameters<typeof actual.useSyncExternalStore>[0],
      snap: Parameters<typeof actual.useSyncExternalStore>[1],
      srv?: Parameters<typeof actual.useSyncExternalStore>[2],
    ) => (hookBridge.current ? snap() : actual.useSyncExternalStore(sub, snap, srv))) as typeof actual.useSyncExternalStore,
  };
  return { ...wrapped, default: wrapped };
});

import type {
  ContextBreakdownSubItemSummary,
  ContextCategoryBreakdownSummary,
  ContextCategoryKey,
  ContextCompositionSummary,
  ContextWindowSummary,
} from '@/entities/timeline';
import { deriveEffectiveContextWindowUsage } from '@/features/composer/SessionContextStrip';
import {
  SessionUsageContextCard,
  type SessionUsageContextCardProps,
} from '@/features/composer/SessionUsageContextCard';
import { changeRendererLanguage, initRendererI18n } from '@/i18n';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const makeSub = (
  key: string,
  kind: string,
  tokens: number,
  label = '',
  itemCount = 1,
  activeCount = 1,
): ContextBreakdownSubItemSummary => ({ key, label, kind, tokens, itemCount, activeCount });

const makeCat = (
  category: ContextCategoryKey,
  tokens: number,
  extra: Partial<ContextCategoryBreakdownSummary> = {},
): ContextCategoryBreakdownSummary => ({
  category,
  tokens,
  estimated: true,
  toolLoadMode: 'unspecified',
  itemCount: 0,
  activeCount: 0,
  subItems: [],
  ...extra,
});

const FULL_COMPOSITION: ContextCompositionSummary = {
  mode: 'hybrid_anchored',
  anchoredTotalTokens: 100_000,
  rawEstimatedTokens: 78_000,
  categories: [
    makeCat('system_instructions', 8_000, {
      itemCount: 2,
      activeCount: 2,
      subItems: [makeSub('sys:inst', 'instruction', 5_000), makeSub('sys:repos', 'repos', 3_000)],
    }),
    makeCat('skills', 12_000, {
      itemCount: 59,
      activeCount: 1,
      subItems: [
        makeSub('skill:idx', 'skill_index', 4_000, '', 59, 1),
        makeSub('skill:gh', 'skill_body', 8_000, 'verdor-github-help', 1, 1),
      ],
    }),
    makeCat('tools_and_mcp', 10_000, {
      toolLoadMode: 'lazy',
      itemCount: 82,
      activeCount: 0,
      subItems: [
        makeSub('t:builtin', 'builtin_tools', 3_000, '', 24, 2),
        makeSub('p:gh', 'plugin_tools', 4_000, 'GitHub', 12, 1),
        makeSub('m:stitch', 'external_mcp', 3_000, 'stitch', 46, 0),
      ],
    }),
    makeCat('conversation', 30_000, {
      itemCount: 6,
      activeCount: 6,
      subItems: [makeSub('c:msg', 'messages', 24_000, '', 5, 5), makeSub('c:sum', 'summary', 6_000)],
    }),
    makeCat('tool_activity', 18_000, {
      itemCount: 4,
      activeCount: 4,
      subItems: [makeSub('a:out', 'tool_output', 12_000, 'read_file', 3, 3), makeSub('a:reason', 'reasoning', 6_000)],
    }),
    makeCat('host_and_other', 22_000),
  ],
};

function makeCardProps(overrides: Partial<SessionUsageContextCardProps> = {}): SessionUsageContextCardProps {
  return {
    showContext: true,
    showQuota: false,
    effectiveContextUsage: {
      usedTokens: 100_000,
      maxTokens: 524_288,
      inputTokens: 70_000,
      outputTokens: 10_000,
      thoughtTokens: 5_000,
      cacheReadTokens: 15_000,
      cacheWriteTokens: 0,
      modelDisplayName: 'Gemini Neon',
      composition: FULL_COMPOSITION,
    },
    sessionUsage: { inputTokens: 200_000, outputTokens: 30_000, cacheReadTokens: 180_000, cacheWriteTokens: 0, thoughtTokens: 12_000, costUsd: 0.42 },
    latestTurnUsage: { inputTokens: 70_000, outputTokens: 10_000, cacheReadTokens: 15_000, cacheWriteTokens: 0, thoughtTokens: 5_000, costUsd: 0.14 },
    isCtxUnmatched: false,
    ctxPct: 19,
    ctxNearLimit: false,
    effectiveProviderId: 'antigravity',
    effectiveModelId: 'gemini-4-neon',
    resolvedModelMeta: null,
    bindingModelId: 'gemini-4-neon',
    bindingScopeProviderId: 'antigravity',
    savingBinding: false,
    bindingError: null,
    manualFillOpen: false,
    onSetManualFillOpen: () => {},
    onBindCatalogCandidate: async () => {},
    onSaveManualContextWindow: async () => {},
    engineSettingsLabel: '前往 Antigravity 设置',
    onOpenEngineSettings: () => {},
    onClose: () => {},
    providerSnapshot: null,
    displayName: 'Google Antigravity',
    effectiveAccountLabel: '本机默认账号',
    enabledAccountCount: 1,
    quotaSummary: { kind: 'none' },
    applicableQuota: { groups: [], matchedCurrentModel: false, filteredOutGroupCount: 0 },
    otherCachedAccounts: [],
    onRefreshAccount: () => {},
    isRefreshingProvider: false,
    isCoolingDown: false,
    compactCooldownText: '',
    fullCooldownText: '',
    onManualRefreshQuota: () => {},
    nowMs: Date.now(),
    ...overrides,
  };
}

describe('SessionUsageContextCard 六色上下文构成与手风琴交互（design/0095）', () => {
  beforeEach(async () => {
    await initRendererI18n({ preference: 'zh-CN' });
  });

  afterEach(async () => {
    hookBridge.current = null;
    await changeRendererLanguage('zh-CN');
  });

  it('渲染四主题零撞色六色内容构成条（带 gap-[1px]）、全部 6 类名称、计数后缀与口径注记', () => {
    const html = renderToStaticMarkup(React.createElement(SessionUsageContextCard, makeCardProps()));

    expect(html).toContain('data-slot="context-strip-segmented-bar" data-bar-mode="composition"');
    expect(html).toContain('gap-[1px]');
    for (const token of [
      'bg-[var(--verdor-plum)]', 'bg-[var(--verdor-done)]', 'bg-[var(--verdor-amber)]',
      'bg-primary', 'bg-[var(--verdor-lapis)]', 'bg-muted-foreground/45',
    ]) {
      expect(html).toContain(token);
    }
    for (const label of [
      '系统指令', '技能注入', '59 项 · 已读 1', '工具与 MCP', '82 项 · 按需',
      '对话消息', '工具执行与思考', '引擎内置及其他',
      '总占用取自当前引擎实时读数，分类占比由本地估算对齐',
      'data-slot="context-strip-usage-summary"',
    ]) {
      expect(html).toContain(label);
    }
  });

  it('占用非零但 < 0.5%（ctxPct === 0）时给予 min-w-[6px] 光学保底并保留六色色带', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        SessionUsageContextCard,
        makeCardProps({
          ctxPct: 0,
          effectiveContextUsage: {
            usedTokens: 1_200,
            maxTokens: 524_288,
            composition: {
              mode: 'hybrid_anchored',
              anchoredTotalTokens: 1_200,
              rawEstimatedTokens: 1_200,
              categories: [makeCat('system_instructions', 700), makeCat('skills', 500)],
            },
          },
        }),
      ),
    );
    expect(html).toContain('data-optical-floor="true"');
    expect(html).toContain('min-w-[6px]');
    expect(html).toContain('width:0%');
    expect(html).not.toContain('gap-[1px]');
    expect(html).toContain('data-slot="context-strip-composition-segment" data-category="system_instructions"');
    expect(html).toContain('data-slot="context-strip-composition-segment" data-category="skills"');
  });

  it('未识别上限且 usedTokens > 0（isCtxUnmatched）保留六色条与 6 类构成清单（百分比按 usedTokens 计）', () => {
    const derived = deriveEffectiveContextWindowUsage({
      contextWindow: {
        usedTokens: 20_000, maxTokens: 0, inputTokens: 15_000, outputTokens: 5_000,
        thoughtTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, compacted: false,
        composition: {
          mode: 'scaled_to_total',
          anchoredTotalTokens: 20_000,
          rawEstimatedTokens: 26_000,
          categories: [makeCat('conversation', 15_000), makeCat('skills', 5_000)],
        },
      },
      resolvedModelMeta: null,
    });
    expect(derived.isUnmatched).toBe(true);
    expect(derived.composition?.mode).toBe('scaled_to_total');

    const html = renderToStaticMarkup(
      React.createElement(
        SessionUsageContextCard,
        makeCardProps({ isCtxUnmatched: true, ctxPct: 0, effectiveContextUsage: derived }),
      ),
    );
    expect(html).toContain('data-slot="context-strip-unmatched-used"');
    expect(html).toContain('data-slot="context-strip-composition-list"');
    expect(html).toContain('75%');
    expect(html).toContain('25%');
    expect(html).toContain('分类估算总和高于引擎读数，已按比例对齐至当前总占用');
  });

  it('手风琴单开：互斥展开二级明细与「引擎内置及其他」L1 说明，切英文即时重译全部结构性 kind', async () => {
    const harness = mountHookHarness(hookBridge, SessionUsageContextCard, makeCardProps());
    const findBySlotAndCat = (slot: string, category: string) =>
      findElement(harness.getTree(), (el) => el.props['data-slot'] === slot && el.props['data-category'] === category);
    const findSubPanel = (cat: string) => findBySlotAndCat('context-strip-composition-subpanel', cat);
    const clickRow = (cat: string) => {
      (findBySlotAndCat('context-strip-composition-row', cat)!.props.onClick as () => void)();
      harness.rerender();
    };

    expect(findSubPanel('skills')?.props['data-expanded']).toBe('false');
    clickRow('skills');
    expect(findSubPanel('skills')?.props['data-expanded']).toBe('true');
    const skillsHtmlZh = renderToStaticMarkup(findSubPanel('skills') as React.ReactElement);
    expect(skillsHtmlZh).toContain('技能索引');
    expect(skillsHtmlZh).toContain('已读 1/59');
    expect(skillsHtmlZh).toContain('verdor-github-help · 正文');

    clickRow('tools_and_mcp');
    expect(findSubPanel('skills')?.props['data-expanded']).toBe('false');
    expect(findSubPanel('tools_and_mcp')?.props['data-expanded']).toBe('true');
    const toolsHtmlZh = renderToStaticMarkup(findSubPanel('tools_and_mcp') as React.ReactElement);
    expect(toolsHtmlZh).toContain('幽篁内置工具');
    expect(toolsHtmlZh).toContain('GitHub 插件工具');
    expect(toolsHtmlZh).toContain('stitch MCP 服务');

    clickRow('host_and_other');
    expect(findSubPanel('tools_and_mcp')?.props['data-expanded']).toBe('false');
    expect(findSubPanel('host_and_other')?.props['data-expanded']).toBe('true');
    expect(renderToStaticMarkup(findSubPanel('host_and_other') as React.ReactElement)).toContain(
      'data-slot="context-strip-host-other-hint"',
    );

    await changeRendererLanguage('en-US');
    harness.rerender();
    const enHtml = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    for (const text of [
      'System Instructions', '59 items · 1 read', '82 items · on demand',
      'verdor-github-help · guide', 'GitHub plugin tools', 'stitch MCP server', 'Runtime &amp; Other',
    ]) {
      expect(enHtml).toContain(text);
    }
    expect(enHtml).not.toContain('系统指令');
    harness.unmount();
  });

  it('消耗与缓存明细：更名「本轮累计」，首轮相等自动去重，多轮同时展示两行', () => {
    const identical = { inputTokens: 50_000, outputTokens: 8_000, cacheReadTokens: 12_000, cacheWriteTokens: 0, thoughtTokens: 2_000, costUsd: 0.1 };

    const first = mountHookHarness(hookBridge, SessionUsageContextCard, makeCardProps({ sessionUsage: identical, latestTurnUsage: { ...identical } }));
    (findElement(first.getTree(), (el) => el.props['data-slot'] === 'context-strip-details-toggle')!.props.onClick as () => void)();
    first.rerender();
    const firstHtml = renderToStaticMarkup(first.getTree() as React.ReactElement);
    expect(firstHtml).toContain('data-slot="context-strip-session-usage-row"');
    expect(firstHtml).not.toContain('data-slot="context-strip-turn-usage-row"');
    expect(firstHtml).not.toContain('上次请求');
    expect(firstHtml).toContain('data-slot="context-strip-token-breakdown"');
    first.unmount();

    const multi = mountHookHarness(hookBridge, SessionUsageContextCard, makeCardProps());
    (findElement(multi.getTree(), (el) => el.props['data-slot'] === 'context-strip-details-toggle')!.props.onClick as () => void)();
    multi.rerender();
    const multiHtml = renderToStaticMarkup(multi.getTree() as React.ReactElement);
    expect(multiHtml).toContain('data-slot="context-strip-session-usage-row"');
    expect(multiHtml).toContain('data-slot="context-strip-turn-usage-row"');
    expect(multiHtml).toContain('本轮累计');
    expect(multiHtml).not.toContain('上次请求');
    multi.unmount();
  });

  it('旧 Daemon（无 composition）回退 4 色传输条；新会话 ESTIMATED_ONLY（usedTokens=0）保留预估构成', () => {
    const legacyHtml = renderToStaticMarkup(
      React.createElement(
        SessionUsageContextCard,
        makeCardProps({
          effectiveContextUsage: {
            usedTokens: 100_000, maxTokens: 524_288, inputTokens: 60_000, outputTokens: 10_000,
            thoughtTokens: 5_000, cacheReadTokens: 25_000, cacheWriteTokens: 0, composition: null,
          },
        }),
      ),
    );
    expect(legacyHtml).toContain('data-slot="context-strip-segmented-bar" data-bar-mode="legacy"');
    expect(legacyHtml).toContain('data-slot="context-strip-legacy-segment"');
    expect(legacyHtml).not.toContain('data-slot="context-strip-composition-list"');

    const estWindow: ContextWindowSummary = {
      usedTokens: 0, maxTokens: 200_000, inputTokens: 0, outputTokens: 0,
      thoughtTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, compacted: false,
      composition: {
        mode: 'estimated_only',
        anchoredTotalTokens: 0,
        rawEstimatedTokens: 3_600,
        categories: [makeCat('system_instructions', 2_000), makeCat('skills', 1_600)],
      },
    };
    const derivedEst = deriveEffectiveContextWindowUsage({ contextWindow: estWindow, resolvedModelMeta: null });
    expect(derivedEst.usedTokens).toBe(0);
    expect(derivedEst.composition?.mode).toBe('estimated_only');

    const estHtml = renderToStaticMarkup(
      React.createElement(
        SessionUsageContextCard,
        makeCardProps({ ctxPct: 0, effectiveContextUsage: derivedEst, sessionUsage: null, latestTurnUsage: null }),
      ),
    );
    expect(estHtml).toContain('data-slot="context-strip-estimated-badge"');
    expect(estHtml).toContain('data-composition-mode="estimated_only"');
    expect(estHtml).toContain('尚未发起对话，以下为开局将载入内容的预估占用');
  });
});

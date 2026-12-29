/**
 * @vitest-environment node
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node 环境下直接读取最新 Zustand store 状态，避免 SSR getServerSnapshot 读回初始空视图
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import { normalizeSessionSummary, type SessionSummary__Output } from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  type SessionViewState,
} from '@/entities/timeline';
import {
  ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW,
  collectModelMetadataQueries,
  enrichConfigOptionsWithResolvedMetadata,
  formatContextBadgeText,
  isAntigravityGoogleModel,
  resolveActiveModelMetadata,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import {
  SessionContextStrip,
  deriveEffectiveContextWindowUsage,
} from '@/features/composer/SessionContextStrip';
import { resetModelMetadataCatalogCacheForTests } from '@/features/composer/useModelMetadataCatalog';
import { resolveModelMetadataViaConnect } from '@/platform/web/service-rpc';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';

function makeSessionSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-model-1',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    workspaceRoot: '/Users/demo/project',
    effectiveCwd: '/Users/demo/project',
    title: '模型元数据测试会话',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    latestSeq: '10',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4-6',
    ...overrides,
  });
}

describe('Model Catalog Resolution & Context Window Accuracy', () => {
  beforeEach(() => {
    resetModelMetadataCatalogCacheForTests();
    useConnectionStore.setState({
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        endpointAddress: 'unix:///tmp/verdor-test.sock',
        harnesses: [],
      },
      activeNodeId: 'local-node',
    });
    useProjectStore.setState({
      registeredRepos: [],
      projectsById: {},
      activeMountIdBySession: {},
      draftRepoIds: [],
      unsupportedByNode: {},
    });
  });

  afterEach(() => {
    resetModelMetadataCatalogCacheForTests();
  });

  it('tracks cumulative sessionUsage separately from single-turn latestTurnUsage across turns', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ activeTurnId: 'turn-2', turnStatus: 'TURN_STATUS_RUNNING' }),
      activeTurnId: 'turn-2',
      turnStatus: 'TURN_STATUS_RUNNING',
    };

    state = applySessionFrame(state, {
      sessionId: 'sess-model-1',
      seq: '11',
      turnId: 'turn-2',
      timestampUnixMs: '1000',
      event: 'usageUpdated',
      usageUpdated: {
        sessionTotal: {
          inputTokens: '350000',
          outputTokens: '45000',
          cacheReadTokens: '120000',
          cacheWriteTokens: '0',
          thoughtTokens: '9000',
          costUsd: 0.92,
        },
        turnUsage: {
          inputTokens: '80000',
          outputTokens: '12000',
          cacheReadTokens: '8000',
          cacheWriteTokens: '0',
          thoughtTokens: '2000',
          costUsd: 0.21,
        },
        contextWindow: null,
      },
    });

    expect(state.sessionUsage?.inputTokens).toBe(350_000);
    expect(state.latestTurnUsage?.inputTokens).toBe(80_000);

    state = applySessionFrame(state, {
      sessionId: 'sess-model-1',
      seq: '12',
      turnId: 'turn-2',
      timestampUnixMs: '2000',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_COMPLETED',
        errorMessage: '',
        errorReason: '',
        errorMetadata: {},
        undoCount: 0,
        contextWindow: null,
        turnUsage: {
          inputTokens: '82000',
          outputTokens: '13000',
          cacheReadTokens: '5000',
          cacheWriteTokens: '0',
          thoughtTokens: '2100',
          costUsd: 0.22,
        },
      },
    });

    // Cumulative session total must stay at 350k instead of dropping back to single turn 82k
    expect(state.sessionUsage?.inputTokens).toBe(350_000);
    expect(state.sessionUsage?.costUsd).toBe(0.92);
    // latestTurnUsage updates to the final turn settled usage (82k + 13k + 5k = 100k)
    expect(state.latestTurnUsage?.inputTokens).toBe(82_000);
    expect(state.latestTurnUsage?.outputTokens).toBe(13_000);
  });

  it('collects queries, enriches external harness configOptions, and preserves explicit contextWindow', () => {
    const baseOptions: SessionConfigOption[] = [
      {
        id: 'model',
        name: '模型',
        category: 'model',
        kind: 'select',
        currentValue: 'claude-sonnet-4-6',
        choices: [
          {
            value: 'claude-sonnet-4-6',
            label: 'Claude Sonnet 4.6',
          },
          {
            value: 'custom/local-model',
            label: 'Local Custom',
            providerId: 'custom',
            contextWindow: 512_000,
          },
        ],
      },
    ];

    const queries = collectModelMetadataQueries(baseOptions, 'claude-code', {
      providerId: 'anthropic',
      modelId: 'claude-sonnet-4-6',
    });
    expect(queries.length).toBeGreaterThanOrEqual(2);

    const resolvedMap = new Map([
      [
        'claude-code::claude-sonnet-4-6',
        {
          queryProviderId: 'claude-code',
          queryModelId: 'claude-sonnet-4-6',
          matched: true,
          matchedProvider: 'anthropic',
          model: {
            id: 'claude-sonnet-4-6',
            name: 'Claude Sonnet 4.6',
            reasoning: true,
            input: ['text', 'image', 'pdf'],
            output: ['text'],
            contextWindow: '1000000',
            maxTokens: '64000',
            inputLimit: '1000000',
            attachment: true,
            toolCall: true,
            structuredOutput: true,
            reasoningEfforts: ['low', 'medium', 'high'],
            status: '',
            canonicalId: 'claude-sonnet-4-6',
            catalogRef: '',
            matchSource: 'catalog_auto',
            cachedContextWindow: '0',
            cost: null,
            api: '',
            baseUrl: '',
          },
          matchSource: 'catalog_auto',
          catalogRef: '',
          candidates: [],
        },
      ],
      [
        'custom::local-model',
        {
          queryProviderId: 'custom',
          queryModelId: 'local-model',
          matched: true,
          matchedProvider: 'custom',
          model: {
            id: 'local-model',
            name: 'Remote Fallback Name',
            reasoning: false,
            input: ['text'],
            output: ['text'],
            contextWindow: '128000',
            maxTokens: '8192',
            inputLimit: '0',
            attachment: false,
            toolCall: false,
            structuredOutput: false,
            reasoningEfforts: [],
            status: '',
            canonicalId: '',
            catalogRef: '',
            matchSource: 'explicit',
            cachedContextWindow: '0',
            cost: null,
            api: '',
            baseUrl: '',
          },
          matchSource: 'explicit',
          catalogRef: '',
          candidates: [],
        },
      ],
    ]);

    const enriched = enrichConfigOptionsWithResolvedMetadata(baseOptions, resolvedMap, 'claude-code');
    const choices = enriched[0]?.choices ?? [];
    expect(choices[0]?.contextWindow).toBe(1_000_000);
    expect(choices[0]?.maxOutputTokens).toBe(64_000);
    expect(choices[0]?.attachment).toBe(true);
    expect(choices[0]?.meta).toContain('1M 上下文');
    // Local explicit contextWindow must remain 512_000 rather than being overwritten by 128_000
    expect(choices[1]?.contextWindow).toBe(512_000);

    const activeMeta = resolveActiveModelMetadata({
      configOptions: enriched,
      modelProvider: 'anthropic',
      modelId: 'claude-sonnet-4-6',
      resolvedByKey: resolvedMap,
    });
    expect(activeMeta?.contextWindow).toBe(1_000_000);
    expect(activeMeta?.maxOutputTokens).toBe(64_000);
    expect(activeMeta?.reasoning).toBe(true);
    expect(formatContextBadgeText(1_048_576)).toBe('1M');
  });

  it('uses latestTurnUsage and matched model contextWindow (1M) in SessionContextStrip', () => {
    useSessionStore.setState({
      activeSessionId: 'sess-model-1',
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary(),
        // Cumulative session tokens would exceed 200k if mistakenly used for context window!
        sessionUsage: {
          inputTokens: 450_000,
          outputTokens: 60_000,
          cacheReadTokens: 150_000,
          cacheWriteTokens: 0,
          thoughtTokens: 12_000,
          costUsd: 1.45,
        },
        latestTurnUsage: {
          inputTokens: 82_000,
          outputTokens: 13_000,
          cacheReadTokens: 5_000,
          cacheWriteTokens: 0,
          thoughtTokens: 2_100,
          costUsd: 0.22,
        },
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'chat',
        sessionId: 'sess-model-1',
        modelMetadata: {
          modelId: 'claude-sonnet-4-6',
          providerId: 'anthropic',
          displayName: 'Claude Sonnet 4.6',
          contextWindow: 1_000_000,
          maxOutputTokens: 64_000,
          reasoning: true,
          reasoningEfforts: ['low', 'medium', 'high'],
          attachment: true,
          toolCall: true,
          structuredOutput: true,
          inputModalities: ['text', 'image', 'pdf'],
          outputModalities: ['text'],
        },
      }),
    );

    // 100k / 1M = 10% (instead of cumulative 660k / 200k = 100%)；底栏圆环居左 + 百分比居右，摘要保留在 title
    expect(html).toContain('>10%<');
    expect(html).toContain('title="上下文 10% · 100k / 1M · 思考 2.1k"');
    expect(html.indexOf('data-slot="context-strip-window-ring"')).toBeLessThan(
      html.indexOf('data-slot="context-strip-window-percent"'),
    );
  });

  it('gracefully degrades resolveModelMetadataViaConnect on HTTP 404/501 unimplemented daemons', async () => {
    const fetchMock = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const unimplementedHosts = new Set<string>();
    const endpoint = {
      baseUrl: 'https://legacy-daemon.local:7443',
      bearerToken: 'token',
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
    };

    const first = await resolveModelMetadataViaConnect(endpoint, unimplementedHosts, {
      queries: [{ providerId: 'anthropic', modelId: 'claude-sonnet-4-6' }],
    });
    expect(first.catalogSource).toBe('unimplemented');
    expect(first.results).toEqual([]);
    expect(unimplementedHosts.has('https://legacy-daemon.local:7443')).toBe(true);

    // Second call skips network round-trip thanks to cached host key
    const second = await resolveModelMetadataViaConnect(endpoint, unimplementedHosts, {
      queries: [{ providerId: 'openai', modelId: 'gpt-5' }],
    });
    expect(second.catalogSource).toBe('unimplemented');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('BUG 0016: decouples contextWindow from cumulative sessionUsage, resets on compact, and clamps legacy multi-step overcounts', () => {
    let state = createEmptySessionViewState();

    // 1. 仅收到 sessionTotal 与实时 contextWindow 时，绝不把 sessionTotal 误写进 latestTurnUsage
    state = applySessionFrame(state, {
      sessionId: 's-ctx-16',
      seq: '1',
      timestampUnixMs: '1000',
      turnId: 't1',
      event: 'usageUpdated',
      usageUpdated: {
        turnUsage: null,
        sessionTotal: {
          inputTokens: '500000',
          outputTokens: '40000',
          cacheReadTokens: '2027462',
          cacheWriteTokens: '0',
          thoughtTokens: '2031',
          costUsd: 1.85,
        },
        contextWindow: {
          usedTokens: '142000',
          maxTokens: '1048576',
          inputTokens: '12000',
          outputTokens: '4000',
          thoughtTokens: '2031',
          cacheReadTokens: '126000',
          cacheWriteTokens: '0',
          compacted: false, composition: null,
        },
      },
    });
    expect(state.latestTurnUsage).toBeNull();
    expect(state.contextWindow?.usedTokens).toBe(142_000);
    expect(state.contextWindow?.maxTokens).toBe(1_048_576);

    const effectiveBeforeCompact = deriveEffectiveContextWindowUsage({
      contextWindow: state.contextWindow,
      latestTurnUsage: state.latestTurnUsage,
      sessionUsage: state.sessionUsage,
    });
    expect(effectiveBeforeCompact.usedTokens).toBe(142_000);
    expect(effectiveBeforeCompact.maxTokens).toBe(1_048_576);
    expect(effectiveBeforeCompact.costUsd).toBe(1.85);

    // 2. 自动或手动 Compact 发生后，contextWindow 回落至压缩后真实值且标记 compacted
    state = applySessionFrame(state, {
      sessionId: 's-ctx-16',
      seq: '2',
      timestampUnixMs: '2000',
      turnId: 't1',
      event: 'usageUpdated',
      usageUpdated: {
        turnUsage: null,
        sessionTotal: {
          inputTokens: '500000',
          outputTokens: '40000',
          cacheReadTokens: '2027462',
          cacheWriteTokens: '0',
          thoughtTokens: '2031',
          costUsd: 1.85,
        },
        contextWindow: {
          usedTokens: '28500',
          maxTokens: '1048576',
          inputTokens: '0',
          outputTokens: '0',
          thoughtTokens: '0',
          cacheReadTokens: '0',
          cacheWriteTokens: '0',
          compacted: true, composition: null,
        },
      },
    });
    const effectiveAfterCompact = deriveEffectiveContextWindowUsage({
      contextWindow: state.contextWindow,
      latestTurnUsage: state.latestTurnUsage,
      sessionUsage: state.sessionUsage,
    });
    expect(effectiveAfterCompact.usedTokens).toBe(28_500);
    expect(effectiveAfterCompact.compacted).toBe(true);
    // 仅总水位无单步明细时，不拿累计缓存命中误导弹窗四格
    expect(effectiveAfterCompact.cacheReadTokens).toBeUndefined();

    // 3. 当 contextWindow 与 latestTurnUsage 均为空时，绝不回退全会话累计 sessionUsage，也不伪造 200k 假分母
    const noFallbackToCumulative = deriveEffectiveContextWindowUsage({
      contextWindow: null,
      latestTurnUsage: null,
      sessionUsage: {
        inputTokens: 27_968,
        outputTokens: 7_727,
        cacheReadTokens: 2_027_462,
        cacheWriteTokens: 0,
        thoughtTokens: 2_031,
        costUsd: 2.1,
      },
    });
    expect(noFallbackToCumulative.usedTokens).toBe(0);
    expect(noFallbackToCumulative.maxTokens).toBe(0);
    expect(noFallbackToCumulative.isUnmatched).toBe(true);
    expect(noFallbackToCumulative.costUsd).toBe(2.1);

    // 4. 兼容旧版守护进程多步叠加超过窗口上限时，夹紧至物理上限且不突破 1,048,576
    const clampedLegacy = deriveEffectiveContextWindowUsage({
      contextWindow: null,
      latestTurnUsage: {
        inputTokens: 27_968,
        outputTokens: 7_727,
        cacheReadTokens: 2_027_462,
        cacheWriteTokens: 0,
        thoughtTokens: 2_031,
        costUsd: 1.5,
      },
      resolvedModelMeta: {
        providerId: 'google',
        modelId: 'gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen',
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        reasoning: true,
        reasoningEfforts: ['low', 'medium', 'high'],
        attachment: true,
        toolCall: true,
        structuredOutput: true,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      },
    });
    expect(clampedLegacy.usedTokens).toBe(1_048_576);
    expect(clampedLegacy.usedTokens).toBeLessThanOrEqual(clampedLegacy.maxTokens);

    // 5. 当实时 contextWindow 仅有总水位与思考 Token（缺失输入/输出/缓存明细）且未压缩时，
    // 若存在 latestTurnUsage，按实时水位等比推导四维明细而非全部显示为 0。
    const derivedBreakdown = deriveEffectiveContextWindowUsage({
      contextWindow: {
        usedTokens: 277_698,
        maxTokens: 1_048_576,
        inputTokens: 0,
        outputTokens: 0,
        thoughtTokens: 42_281,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        compacted: false,
      },
      latestTurnUsage: {
        inputTokens: 50_000,
        outputTokens: 10_000,
        cacheReadTokens: 2_000_000,
        cacheWriteTokens: 0,
        thoughtTokens: 42_281,
        costUsd: 0.45,
      },
    });
    expect(derivedBreakdown.usedTokens).toBe(277_698);
    expect(derivedBreakdown.thoughtTokens).toBe(42_281);
    expect(derivedBreakdown.inputTokens).toBeGreaterThan(0);
    expect(derivedBreakdown.outputTokens).toBeGreaterThan(0);
    expect(derivedBreakdown.cacheReadTokens).toBeGreaterThan(0);
    expect(
      (derivedBreakdown.inputTokens ?? 0) +
        (derivedBreakdown.outputTokens ?? 0) +
        (derivedBreakdown.cacheReadTokens ?? 0),
    ).toBeLessThanOrEqual(277_699);
  });

  it('design/0069: collects account-scoped queries and retains unmatched candidates in resolveActiveModelMetadata', () => {
    const queries = collectModelMetadataQueries(
      [
        {
          id: 'model',
          name: '模型',
          category: 'model',
          kind: 'select',
          currentValue: 'grok-DeepSeekflash',
          choices: [{ value: 'grok-DeepSeekflash', label: 'grok-DeepSeekflash' }],
        },
      ],
      'codex',
      { providerId: 'codex', modelId: 'grok-DeepSeekflash', accountId: 'acct-work' },
    );
    expect(queries).toEqual([
      { providerId: 'codex', modelId: 'grok-DeepSeekflash', accountId: 'acct-work' },
    ]);

    const candidate = {
      catalogRef: 'deepseek/deepseek-chat',
      providerId: 'deepseek',
      modelId: 'deepseek-chat',
      displayName: 'DeepSeek Chat',
      contextWindow: '131072',
      maxTokens: '8192',
      reasoning: false,
      attachment: false,
      input: ['text'],
      canonicalId: 'deepseek-chat',
      matchReason: 'recommended',
    };
    const resolvedByKey = new Map([
      [
        'codex::grok-deepseekflash@@acct-work',
        {
          queryProviderId: 'codex',
          queryModelId: 'grok-DeepSeekflash',
          matched: false,
          matchedProvider: '',
          model: null,
          matchSource: '',
          catalogRef: '',
          candidates: [candidate],
        },
      ],
    ]);

    const unmatchedMeta = resolveActiveModelMetadata({
      modelProvider: 'codex',
      modelId: 'grok-DeepSeekflash',
      accountId: 'acct-work',
      resolvedByKey,
    });
    expect(unmatchedMeta).not.toBeNull();
    expect(unmatchedMeta?.contextWindow).toBe(0);
    expect(unmatchedMeta?.matchSource).toBe('');
    expect(unmatchedMeta?.candidates).toEqual([candidate]);
  });

  it('caps Antigravity Google models to 512K (524,288) while keeping Claude and direct Google at 1M', () => {
    expect(isAntigravityGoogleModel('antigravity', 'gemini-4-neon', 'google')).toBe(true);
    expect(isAntigravityGoogleModel('antigravity', 'Orchestrator (Neon)', '')).toBe(true);
    expect(isAntigravityGoogleModel('antigravity', 'claude-sonnet-4-6', 'anthropic')).toBe(false);
    expect(isAntigravityGoogleModel('antigravity', 'claude-sonnet-5@default', 'google-vertex')).toBe(false);
    expect(isAntigravityGoogleModel('google', 'gemini-4-neon', 'google')).toBe(false);

    // 1. 历史快照残留 1,048,576 时，Antigravity Google 模型立即可收敛为 524,288
    const agyGoogleUsage = deriveEffectiveContextWindowUsage({
      providerId: 'antigravity',
      modelId: 'gemini-4-neon',
      contextWindow: {
        usedTokens: 128_848,
        maxTokens: 1_048_576,
        inputTokens: 27_056,
        outputTokens: 2_713,
        thoughtTokens: 2_070,
        cacheReadTokens: 99_079,
        cacheWriteTokens: 0,
        compacted: false,
      },
      resolvedModelMeta: {
        providerId: 'antigravity',
        modelId: 'gemini-4-neon',
        displayName: 'Gemini Neon',
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        reasoning: true,
        reasoningEfforts: ['low', 'medium', 'high'],
        attachment: true,
        toolCall: true,
        structuredOutput: true,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        matchedProvider: 'google',
        matchSource: 'catalog_auto',
      },
    });
    expect(agyGoogleUsage.maxTokens).toBe(ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW);
    expect(agyGoogleUsage.usedTokens).toBe(128_848);

    // 2. Antigravity 下的 Claude 保持 1M 不被 512K 误限
    const agyClaudeUsage = deriveEffectiveContextWindowUsage({
      providerId: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      contextWindow: {
        usedTokens: 128_848,
        maxTokens: 1_000_000,
        inputTokens: 27_056,
        outputTokens: 2_713,
        thoughtTokens: 0,
        cacheReadTokens: 99_079,
        cacheWriteTokens: 0,
        compacted: false,
      },
      resolvedModelMeta: {
        providerId: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        displayName: 'Claude Sonnet 4.6',
        contextWindow: 1_000_000,
        maxOutputTokens: 64_000,
        reasoning: true,
        reasoningEfforts: ['low', 'medium', 'high'],
        attachment: true,
        toolCall: true,
        structuredOutput: true,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        matchedProvider: 'anthropic',
        matchSource: 'catalog_auto',
      },
    });
    expect(agyClaudeUsage.maxTokens).toBe(1_000_000);

    // 3. enrichConfigOptionsWithResolvedMetadata 与 resolveActiveModelMetadata 同步收敛 Antigravity Google 为 524,288
    const resolvedByKey = new Map([
      [
        'antigravity::gemini-4-neon',
        {
          queryProviderId: 'antigravity',
          queryModelId: 'gemini-4-neon',
          matched: true,
          matchedProvider: 'google',
          matchSource: 'catalog_auto',
          catalogRef: 'google/gemini-4-neon',
          candidates: [],
          model: {
            id: 'gemini-4-neon',
            name: 'Gemini Neon',
            contextWindow: '1048576',
            maxTokens: '65536',
            inputLimit: '1048576',
            reasoning: true,
            reasoningEfforts: ['low', 'medium', 'high'],
            attachment: true,
            toolCall: true,
            structuredOutput: true,
            input: ['text', 'image'],
            output: ['text'],
            canonicalId: 'google/gemini-4-neon',
            api: '',
            baseUrl: '',
            cost: null,
            catalogRef: 'google/gemini-4-neon',
            matchSource: 'catalog_auto',
            cachedContextWindow: '0',
            status: '',
          },
        },
      ],
    ]);
    const enrichedOpts = enrichConfigOptionsWithResolvedMetadata(
      [
        {
          id: 'model',
          name: '模型',
          category: 'model',
          kind: 'select',
          currentValue: 'gemini-4-neon',
          choices: [{ value: 'gemini-4-neon', label: 'Gemini Neon' }],
        },
      ],
      resolvedByKey,
      'antigravity',
    );
    expect(enrichedOpts[0]?.choices?.[0]?.contextWindow).toBe(ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW);
    expect(enrichedOpts[0]?.choices?.[0]?.meta).not.toContain('1M');

    const activeMeta = resolveActiveModelMetadata({
      configOptions: enrichedOpts,
      fallbackProviderId: 'antigravity',
      modelId: 'gemini-4-neon',
      resolvedByKey,
    });
    expect(activeMeta?.contextWindow).toBe(ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW);
    expect(activeMeta?.inputLimit).toBe(ANTIGRAVITY_GOOGLE_MAX_CONTEXT_WINDOW);
  });
});

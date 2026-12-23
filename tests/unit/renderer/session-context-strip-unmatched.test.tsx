/**
 * @vitest-environment node
 *
 * `SessionContextStrip` 未识别上限态、优先级倒挂修复、原地标准目录绑定与直达引擎设置单元测试（`design/0069`、`plan/0071` Wave 3B）。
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

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (inner: unknown) => createLive(inner as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

const invalidateMocks = vi.hoisted(() => ({ metadata: vi.fn(), overview: vi.fn() }));

vi.mock('@/features/composer/useModelMetadataCatalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/composer/useModelMetadataCatalog')>();
  return {
    ...actual,
    invalidateModelMetadataCatalog: (nodeKey?: string) => {
      invalidateMocks.metadata(nodeKey);
      return actual.invalidateModelMetadataCatalog(nodeKey);
    },
  };
});

vi.mock('@/features/settings/hooks/useModelRegistryOverview', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/settings/hooks/useModelRegistryOverview')>();
  return {
    ...actual,
    invalidateModelRegistryOverview: (nodeKey?: string) => {
      invalidateMocks.overview(nodeKey);
      return actual.invalidateModelRegistryOverview(nodeKey);
    },
  };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeSessionSummary,
  type ModelCatalogCandidate__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { createEmptySessionViewState, type ContextWindowSummary } from '@/entities/timeline';
import type { ResolvedModelDisplayMeta } from '@/features/composer/providerCatalog';
import {
  SessionContextStrip,
  deriveEffectiveContextWindowUsage,
} from '@/features/composer/SessionContextStrip';
import {
  SessionUsageContextCard,
  type SessionUsageContextCardProps,
} from '@/features/composer/SessionUsageContextCard';
import { resetModelMetadataCatalogCacheForTests } from '@/features/composer/useModelMetadataCatalog';
import { InlineContextWindowEditor } from '@/features/settings/components/InlineContextWindowEditor';
import { ModelCatalogMatchPopover } from '@/features/settings/components/ModelCatalogMatchPopover';
import { resetModelRegistryOverviewCacheForTests } from '@/features/settings/hooks/useModelRegistryOverview';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const DEEPSEEK_CANDIDATE: ModelCatalogCandidate__Output = {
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

function makeModelMeta(overrides: Partial<ResolvedModelDisplayMeta> = {}): ResolvedModelDisplayMeta {
  return {
    modelId: 'grok-DeepSeekflash',
    providerId: 'codex',
    displayName: 'grok-DeepSeekflash',
    contextWindow: 0,
    reasoning: false,
    reasoningEfforts: [],
    attachment: false,
    toolCall: false,
    structuredOutput: false,
    inputModalities: [],
    outputModalities: [],
    matchSource: '',
    candidates: [DEEPSEEK_CANDIDATE],
    ...overrides,
  };
}

function makeCtx(overrides: Partial<ContextWindowSummary> = {}): ContextWindowSummary {
  return {
    usedTokens: 12_400,
    maxTokens: 0,
    inputTokens: 8_200,
    outputTokens: 2_100,
    thoughtTokens: 400,
    cacheReadTokens: 2_100,
    cacheWriteTokens: 0,
    compacted: false,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-unmatched-1',
    harnessKind: 'HARNESS_KIND_CODEX',
    providerId: 'codex',
    accountId: 'acct-work',
    workspaceRoot: '/Users/demo/project',
    effectiveCwd: '/Users/demo/project',
    title: '未识别模型测试',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    latestSeq: '8',
    modelProvider: 'my-relay',
    modelId: 'grok-DeepSeekflash',
    ...overrides,
  });
}

describe('SessionContextStrip 未识别上限态与原地选配闭环（design/0069 · Wave 3B）', () => {
  beforeEach(() => {
    invalidateMocks.metadata.mockClear();
    invalidateMocks.overview.mockClear();
    resetModelMetadataCatalogCacheForTests();
    resetModelRegistryOverviewCacheForTests();
    useConnectionStore.setState({
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        endpointAddress: 'unix:///tmp/verdor-test.sock',
        harnesses: [],
      },
      activeNodeId: 'node-local-1',
    });
    useUsageStore.setState({ unsupportedByOldDaemon: true });
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
    resetVerdorClientForTests();
    resetModelMetadataCatalogCacheForTests();
    resetModelRegistryOverviewCacheForTests();
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
    useUsageStore.getState().reset();
    useConnectionStore.getState().reset();
  });

  it('未匹配模型（usedTokens=12400, maxTokens=0）底栏仅显 12.4k，绝不伪造 200k 或百分比圆环且已用 Token 不归零', () => {
    const derived = deriveEffectiveContextWindowUsage({
      contextWindow: makeCtx(),
      resolvedModelMeta: makeModelMeta(),
    });
    expect(derived).toMatchObject({
      usedTokens: 12_400,
      maxTokens: 0,
      isUnmatched: true,
      inputTokens: 8_200,
      outputTokens: 2_100,
      cacheReadTokens: 2_100,
    });

    const fromTurnOnly = deriveEffectiveContextWindowUsage({
      contextWindow: null,
      latestTurnUsage: {
        inputTokens: 9_000,
        outputTokens: 3_400,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        thoughtTokens: 0,
        costUsd: 0.02,
      },
      resolvedModelMeta: null,
    });
    expect(fromTurnOnly).toMatchObject({ usedTokens: 12_400, maxTokens: 0, isUnmatched: true });

    useSessionStore.setState({
      activeSessionId: 'sess-unmatched-1',
      view: { ...createEmptySessionViewState(), session: makeSession(), contextWindow: makeCtx() },
    });

    const html = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'chat',
        sessionId: 'sess-unmatched-1',
        providerId: 'codex',
        modelId: 'grok-DeepSeekflash',
        modelMetadata: makeModelMeta(),
      }),
    );
    expect(html).toContain('data-slot="context-strip-window-used"');
    expect(html).toContain('>12.4k<');
    expect(html).not.toContain('200k');
    expect(html).not.toContain('data-slot="context-strip-window-percent"');
    expect(html).not.toContain('data-slot="context-strip-window-ring"');
    expect(html).toContain('未识别上限');
  });

  it('对话中途快照残留 reportedMax=200000 时，高优 catalog_ref (1M) 立即压过 200000 切回 1M 分母', () => {
    const staleCtx = makeCtx({ usedTokens: 50_000, maxTokens: 200_000, thoughtTokens: 0 });
    const boundMeta = makeModelMeta({
      displayName: 'Grok 4 Fast',
      contextWindow: 1_000_000,
      matchSource: 'catalog_ref',
      catalogRef: 'xai/grok-4-fast',
      candidates: [],
    });

    const overridden = deriveEffectiveContextWindowUsage({
      contextWindow: staleCtx,
      resolvedModelMeta: boundMeta,
    });
    expect(overridden).toMatchObject({ usedTokens: 50_000, maxTokens: 1_000_000, isUnmatched: false });

    // 反向验证：优先级 4 catalog_auto 不压过原生模型权威实报的 reportedMax (1M)
    const nativePreserved = deriveEffectiveContextWindowUsage({
      contextWindow: makeCtx({ usedTokens: 100_000, maxTokens: 1_000_000, thoughtTokens: 0 }),
      resolvedModelMeta: makeModelMeta({
        modelId: 'claude-sonnet-4-5',
        providerId: 'claude-code',
        contextWindow: 200_000,
        matchSource: 'catalog_auto',
      }),
    });
    expect(nativePreserved.maxTokens).toBe(1_000_000);

    useSessionStore.setState({
      activeSessionId: 'sess-unmatched-1',
      view: { ...createEmptySessionViewState(), session: makeSession(), contextWindow: staleCtx },
    });

    const html = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'chat',
        sessionId: 'sess-unmatched-1',
        providerId: 'codex',
        modelId: 'grok-DeepSeekflash',
        modelMetadata: boundMeta,
      }),
    );
    expect(html).toContain('>5%<');
    expect(html).toContain('title="上下文 5% · 50.0k / 1M"');
    expect(html).toContain('data-slot="context-strip-window-ring"');
  });

  it('浮卡原地选配触发 upsertModelCatalogBinding（保留 this 绑定）并失效缓存，点击「前往 Codex 设置」直达目标行', async () => {
    class MockClientInstance {
      public readonly marker = 'bound-client';
      public readonly calls: unknown[] = [];

      public async upsertModelCatalogBinding(req: unknown) {
        if (this.marker !== 'bound-client') throw new Error('Lost this binding');
        this.calls.push(req);
        return { binding: null };
      }
    }

    const client = new MockClientInstance();
    setVerdorClientForTests(client as unknown as VerdorClient);

    useSessionStore.setState({
      activeSessionId: 'sess-unmatched-1',
      view: {
        ...createEmptySessionViewState(),
        session: makeSession({ providerId: 'codex', accountId: 'acct-work' }),
        contextWindow: makeCtx({ thoughtTokens: 0 }),
      },
    });

    const openSettingsSpy = vi.spyOn(useUiStore.getState(), 'openSettingsModal');
    const harness = mountHookHarness(hookBridge, SessionContextStrip, {
      mode: 'chat',
      sessionId: 'sess-unmatched-1',
      providerId: 'codex',
      accountId: 'acct-work',
      modelId: 'grok-DeepSeekflash',
      modelMetadata: makeModelMeta(),
    });

    const getCardTree = () => {
      const cardEl = findElement(harness.getTree(), (el) => el.type === SessionUsageContextCard);
      expect(cardEl).not.toBeNull();
      const cardHarness = mountHookHarness(
        hookBridge,
        SessionUsageContextCard,
        cardEl!.props as unknown as SessionUsageContextCardProps,
      );
      const tree = cardHarness.getTree();
      cardHarness.unmount();
      return tree;
    };

    const matchPopover = findElement(getCardTree(), (el) => el.type === ModelCatalogMatchPopover);
    expect(matchPopover).not.toBeNull();
    expect(matchPopover!.props.modelId).toBe('grok-DeepSeekflash');
    expect(matchPopover!.props.providerId).toBe('codex');
    expect(matchPopover!.props.initialCandidates).toEqual([DEEPSEEK_CANDIDATE]);

    // 1. 原地选定标准目录候选并校验缓存失效
    await (
      matchPopover!.props.onSelectCandidate as (c: ModelCatalogCandidate__Output) => Promise<void>
    )(DEEPSEEK_CANDIDATE);
    expect(client.calls[0]).toEqual({
      scopeProviderId: 'codex',
      accountId: 'acct-work',
      modelId: 'grok-DeepSeekflash',
      catalogRef: 'deepseek/deepseek-chat',
      contextWindow: 0,
    });
    expect(invalidateMocks.metadata).toHaveBeenCalledWith('node-local-1');
    expect(invalidateMocks.overview).toHaveBeenCalledWith('node-local-1');

    // 2. 切换至行内手填上下文上限并提交
    (matchPopover!.props.onRequestManualFill as () => void)();
    harness.rerender();
    const inlineEditor = findElement(getCardTree(), (el) => el.type === InlineContextWindowEditor);
    expect(inlineEditor).not.toBeNull();
    await (inlineEditor!.props.onConfirm as (tokens: number) => Promise<void>)(262_144);
    expect(client.calls[1]).toEqual({
      scopeProviderId: 'codex',
      accountId: 'acct-work',
      modelId: 'grok-DeepSeekflash',
      catalogRef: '',
      contextWindow: 262_144,
    });

    // 3. 点击「前往 Codex 设置」直达引擎详情页聚焦行
    const openEngineBtn = findElement(
      getCardTree(),
      (el) => el.props['data-slot'] === 'context-strip-open-engine-settings-btn',
    );
    expect(renderToStaticMarkup(openEngineBtn as React.ReactElement)).toContain('前往 Codex 设置');
    (openEngineBtn!.props.onClick as () => void)();
    expect(openSettingsSpy).toHaveBeenCalledWith('agents', 'engine:codex::grok-DeepSeekflash');

    // 4. Bamboo 场景跳转模型与服务商设置
    openSettingsSpy.mockClear();
    harness.rerender({
      mode: 'chat',
      sessionId: 'sess-unmatched-1',
      providerId: 'bamboo',
      modelId: 'my-relay::grok-DeepSeekflash',
      modelMetadata: makeModelMeta({ providerId: 'my-relay' }),
    });
    const openBambooBtn = findElement(
      getCardTree(),
      (el) => el.props['data-slot'] === 'context-strip-open-engine-settings-btn',
    );
    expect(renderToStaticMarkup(openBambooBtn as React.ReactElement)).toContain('前往模型与服务商设置');
    (openBambooBtn!.props.onClick as () => void)();
    expect(openSettingsSpy).toHaveBeenCalledWith('models', 'settings-row-model-providers');

    harness.unmount();
  });
});

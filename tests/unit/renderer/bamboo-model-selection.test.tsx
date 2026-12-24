/**
 * @vitest-environment node
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node SSR 环境下直接读取最新 Zustand store 状态，避免 getServerSnapshot 读回初始空视图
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

import {
  normalizeHarnessInfo,
  normalizeSessionSummary,
  type GetConfigSummaryResponse__Output,
  type HarnessInfo__Output,
  type ModelDefinition__Output,
  type ModelProviderSummary__Output,
} from '@shared/types/index';
import { createEmptySessionViewState } from '@/entities/timeline';
import { ComposerBar } from '@/features/composer/ComposerBar';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import {
  applyPartialConfigOptionChange,
  buildBambooConfigOptionsFromSummary,
  buildProviderCatalog,
  extractDraftCreateOptions,
  mergeBambooChatConfigOptions,
  protoConfigOptionsToSessionConfigOptions,
  saveCachedProviderConfigOptions,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeModel(id: string, name: string): ModelDefinition__Output {
  return {
    id,
    name,
    reasoning: true,
    input: ['text'],
    output: ['text'],
    contextWindow: '200000',
    maxTokens: '16384',
    inputLimit: '0',
    attachment: false,
    toolCall: true,
    structuredOutput: false,
    reasoningEfforts: ['low', 'medium', 'high'],
    status: '',
    canonicalId: '',
    catalogRef: '',
    matchSource: '',
    cachedContextWindow: '0',
    cost: null,
    api: '',
    baseUrl: '',
  };
}

function makeProviderSummary(
  overrides: Partial<ModelProviderSummary__Output> & { providerId: string },
): ModelProviderSummary__Output {
  return {
    displayName: overrides.providerId,
    presetId: overrides.providerId,
    authOptional: false,
    authHint: 'sk-••••1234',
    customHeaderKeys: [],
    baseUrl: 'https://api.example.com/v1',
    api: 'openai-completions',
    authConfigured: true,
    authType: 'api_key',
    authExpiresUnixMs: '0',
    models: [],
    ...overrides,
  };
}

function makeConfigSummary(
  overrides: Partial<GetConfigSummaryResponse__Output> = {},
): GetConfigSummaryResponse__Output {
  return {
    defaultProvider: '',
    defaultModel: '',
    defaultThinkingLevel: 'medium',
    locale: '',
    directListenAddr: '',
    directEnabled: false,
    directCertSha256: '',
    directAuthConfigured: false,
    hubEndpoint: '',
    hubAuthConfigured: false,
    socketPath: '',
    globalInstruction: null,
    bambooAssistanceSupported: false,
    supportedPlatformCapabilities: [],
    bambooCapabilities: null,
    updateChannel: '',
    allowRemoteUpdate: false,
    mergeSteering: false,
    mergeFollowUp: false,
    archiveSupported: false,
    archivePreviewSupported: false,
    archiveSnapshotRetentionDays: 30,
    autoArchiveIdleDays: 0,
    archivedWorktreeMaxCount: 0,
    archivedWorktreeTtlDays: 0,
    maxRollbackCheckpoints: 20,
    allowBrowserInternalCookies: false,
    browserUseAllowedDomains: null,
    computerUseAllowedApps: null,
    harnesses: [],
    customAcpProviders: [],
    providers: [],
    ...overrides,
  };
}

function makeBambooHarness(available = true): HarnessInfo__Output {
  return normalizeHarnessInfo({
    kind: 'HARNESS_KIND_BAMBOO',
    id: 'bamboo',
    displayName: 'Bamboo',
    available,
    version: 'builtin',
    protocol: 'native',
    capabilities: {
      usesCoreModelCatalog: true,
      supportsSteer: true,
      supportsFollowUp: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSessionResume: true,
    },
    unavailableReason: '',
    group: 'HARNESS_GROUP_NATIVE',
    tier: 'HARNESS_CATALOG_TIER_FEATURED',
    installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    iconKey: 'bamboo',
  });
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('BUG 0039: Bamboo 模型自由选型、设置即时同步与对话热切回归', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    useConnectionStore.getState().reset();
    useSessionStore.setState({
      activeSessionId: null,
      draftWorkspaceRoot: '',
      view: createEmptySessionViewState(),
      sendingCommand: false,
      activeBootstrapHeader: null,
    });
    useProjectStore.setState({
      registeredRepos: [],
      projectsById: {},
      activeMountIdBySession: {},
      draftRepoIds: [],
      unsupportedByNode: {},
    });
    useWorkspaceStore.setState({
      workspaceRoot: '',
      slashCommands: [],
      skills: [],
      composerQuotes: [],
    });
  });

  afterEach(() => {
    resetVerdorClientForTests();
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('本地旧缓存绝不遮蔽设置中新增的多服务商模型，无全局默认模型时仍全部可选且保留合法偏好', () => {
    const staleCachedOptions: SessionConfigOption[] = [
      {
        id: 'model',
        name: '主模型',
        category: 'model',
        kind: 'select',
        currentValue: 'openai::gpt-4.1',
        choices: [{ value: 'openai::gpt-4.1', label: 'GPT-4.1', providerId: 'openai' }],
      },
    ];

    const updatedSummary = makeConfigSummary({
      // 刻意不设置 defaultProvider / defaultModel
      defaultProvider: '',
      defaultModel: '',
      providers: [
        makeProviderSummary({
          providerId: 'openai',
          displayName: 'OpenAI',
          models: [makeModel('gpt-4.1', 'GPT-4.1'), makeModel('gpt-4.1-mini', 'GPT-4.1 Mini')],
        }),
        makeProviderSummary({
          providerId: 'anthropic',
          displayName: 'Anthropic',
          api: 'anthropic-messages',
          models: [makeModel('claude-sonnet-4-5', 'Claude Sonnet 4.5')],
        }),
        makeProviderSummary({
          providerId: 'ollama',
          displayName: 'Ollama',
          authConfigured: false,
          authOptional: true,
          authHint: '',
          models: [makeModel('qwen2.5-coder:32b', 'Qwen 2.5 Coder 32B')],
        }),
        // 未配置密钥且非免鉴权的服务商应被过滤
        makeProviderSummary({
          providerId: 'unconfigured',
          displayName: 'Unconfigured',
          authConfigured: false,
          authOptional: false,
          models: [makeModel('hidden-model', 'Hidden Model')],
        }),
      ],
    });

    const catalog = buildProviderCatalog([makeBambooHarness(true)], {
      configSummary: updatedSummary,
      hydratedOptionsByProvider: { bamboo: staleCachedOptions },
    });

    const bamboo = catalog.find((p) => p.providerId === 'bamboo');
    expect(bamboo).toBeDefined();
    const modelOpt = bamboo?.configOptions.find((o) => o.category === 'model');
    expect(modelOpt?.choices?.map((c) => c.value)).toEqual([
      'openai::gpt-4.1',
      'openai::gpt-4.1-mini',
      'anthropic::claude-sonnet-4-5',
      'ollama::qwen2.5-coder:32b',
    ]);
    // 保留旧缓存中依然合法的选中项，不遮蔽新增模型
    expect(modelOpt?.currentValue).toBe('openai::gpt-4.1');

    // 用户切换选型为 ollama::qwen2.5-coder:32b 后，extractDraftCreateOptions 应精确透传 (modelProvider, modelId)
    const afterPick = applyPartialConfigOptionChange(
      bamboo!.configOptions,
      'model',
      'ollama::qwen2.5-coder:32b',
    );
    const createMeta = extractDraftCreateOptions(afterPick);
    expect(createMeta.modelProvider).toBe('ollama');
    expect(createMeta.modelId).toBe('qwen2.5-coder:32b');

    // 若用户在设置中删除了所有可用服务商，严禁从旧缓存复活幽灵模型
    const emptyCatalog = buildProviderCatalog([makeBambooHarness(false)], {
      configSummary: makeConfigSummary({ providers: [] }),
      hydratedOptionsByProvider: { bamboo: staleCachedOptions },
    });
    expect(emptyCatalog[0]?.configOptions).toEqual([]);
  });

  it('useConnectionStore 全局同步 configSummary 并在设置变更后立即驱动 ComposerBar 显示新模型而非默认占位', async () => {
    // 预先写入只含 1 个旧模型的 localStorage 缓存
    saveCachedProviderConfigOptions('bamboo', [
      {
        id: 'model',
        name: '主模型',
        category: 'model',
        kind: 'select',
        currentValue: 'legacy::old-model',
        choices: [{ value: 'legacy::old-model', label: 'Old Model', providerId: 'legacy' }],
      },
    ]);

    const refreshedSummary = makeConfigSummary({
      defaultProvider: '',
      defaultModel: '',
      providers: [
        makeProviderSummary({
          providerId: 'deepseek',
          displayName: 'DeepSeek',
          models: [
            makeModel('deepseek-reasoner', 'DeepSeek R1'),
            makeModel('deepseek-chat', 'DeepSeek V3'),
          ],
        }),
      ],
    });

    setVerdorClientForTests({
      getConfigSummary: vi.fn(async () => refreshedSummary),
    } as never);

    useConnectionStore.setState({
      activeNodeId: 'local-node',
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        mode: 'persistent',
        endpointAddress: 'unix:///tmp/verdor.sock',
        harnesses: [makeBambooHarness(true)],
      },
    });

    // 模拟设置页保存新增服务商后刷新全局 configSummary
    await useConnectionStore.getState().refreshConfigSummary();
    expect(useConnectionStore.getState().configSummary?.providers).toHaveLength(1);

    const html = renderToStaticMarkup(
      React.createElement(ComposerBar, {
        mode: 'welcome',
        sessionId: null,
        selectedProviderId: 'bamboo',
        selectedHarnessKind: 'HARNESS_KIND_BAMBOO',
      }),
    );

    // 触发胶囊应展示真实模型名，绝不退回「默认模型」占位或旧缓存模型
    expect(html).toContain('DeepSeek R1');
    expect(html).not.toContain('默认模型');
    expect(html).not.toContain('Old Model');

    // 切换节点或断开连接时清空旧节点 configSummary，防止跨节点串台
    useConnectionStore.getState().applyConnectionState({
      ...INITIAL_CONNECTION_STATE,
      status: 'disconnected',
    });
    expect(useConnectionStore.getState().configSummary).toBeNull();
  });

  it('Bamboo 按服务商和模型原值匹配，不截断同名斜杠前缀或改选同名模型', () => {
    const live = buildBambooConfigOptionsFromSummary(makeConfigSummary({
      providers: ['other', 'foo'].map((providerId) => makeProviderSummary({
        providerId,
        models: [makeModel('bar', '短名'), makeModel('foo/bar::v2', '完整名称')],
      })),
    }));
    const selected = mergeBambooChatConfigOptions(live, live, 'foo', 'foo/bar::v2');
    expect(extractDraftCreateOptions(selected)).toMatchObject({
      modelProvider: 'foo', modelId: 'foo/bar::v2',
    });
    const missing = mergeBambooChatConfigOptions(selected, live, 'removed', 'foo/bar::v2');
    expect(missing[0].currentValue).toBe('removed::foo/bar::v2');
    expect(missing[0].choices?.[0].label).toContain('不可用');
    expect(mergeBambooChatConfigOptions([], [], 'foo', 'foo/bar')[0].currentValue)
      .toBe('foo::foo/bar');
  });

  it('对话态 mergeBambooChatConfigOptions 合并设置新增模型并保留会话已绑定模型，绝不被全局默认覆盖', () => {
    const liveSummary = makeConfigSummary({
      defaultProvider: 'openai',
      defaultModel: 'gpt-4.1',
      providers: [
        makeProviderSummary({
          providerId: 'openai',
          displayName: 'OpenAI',
          models: [makeModel('gpt-4.1', 'GPT-4.1'), makeModel('gpt-4.1-mini', 'GPT-4.1 Mini')],
        }),
        makeProviderSummary({
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          models: [makeModel('anthropic/claude-3.5-sonnet', 'Claude 3.5 Sonnet')],
        }),
      ],
    });

    const liveCatalogOpts = buildBambooConfigOptionsFromSummary(liveSummary);

    // 已有 Bamboo 会话在新增 openrouter 之前创建，仅含旧的 1 个候选项，且当前绑定 openai::gpt-4.1-mini
    const staleSessionOpts = protoConfigOptionsToSessionConfigOptions([
      {
        id: 'model',
        name: '主模型',
        description: '',
        category: 'model',
        kind: 'select',
        currentValue: 'openai::gpt-4.1-mini',
        currentBool: false,
        choices: [
          {
            value: 'openai::gpt-4.1-mini',
            label: 'GPT-4.1 Mini',
            description: 'OpenAI',
            group: 'OpenAI',
            effortChoices: [],
            defaultEffort: '',
            effortProbed: false,
          },
        ],
      },
    ]);

    // protoConfigOptionsToSessionConfigOptions 应从 provider::modelId 解析出 providerId 供分组展示
    expect(staleSessionOpts[0]?.choices?.[0]?.providerId).toBe('openai');

    const merged = mergeBambooChatConfigOptions(
      staleSessionOpts,
      liveCatalogOpts,
      'openai',
      'gpt-4.1-mini',
    );
    const mergedModel = merged.find((o) => o.category === 'model');
    expect(mergedModel?.currentValue).toBe('openai::gpt-4.1-mini');
    expect(mergedModel?.choices?.map((c) => c.value)).toEqual([
      'openai::gpt-4.1',
      'openai::gpt-4.1-mini',
      'openrouter::anthropic/claude-3.5-sonnet',
    ]);

    // 验证 ModelConfigPopover 渲染时展示全部新增模型，而非「Bamboo · 默认模型」
    const catalog = buildProviderCatalog([makeBambooHarness(true)], {
      configSummary: liveSummary,
    });
    const bamboo = catalog[0]!;
    const popoverHtml = renderToStaticMarkup(
      React.createElement(ModelConfigPopover, {
        mode: 'chat',
        sessionId: 'sess-bamboo-1',
        provider: bamboo,
        providers: catalog,
        configOptions: merged,
        defaultOpen: true,
      }),
    );
    expect(popoverHtml).toContain('GPT-4.1 Mini');
    expect(popoverHtml).not.toContain('Bamboo · 默认模型');

    // 验证对话态 ComposerBar 在会话已绑定 openai/gpt-4.1-mini 且存在新模型时渲染绑定模型而非全局默认
    useConnectionStore.setState({
      activeNodeId: 'local-node',
      configSummary: liveSummary,
      configSummaryNodeId: 'local-node',
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        mode: 'persistent',
        endpointAddress: 'unix:///tmp/verdor.sock',
        harnesses: [makeBambooHarness(true)],
      },
    });
    useSessionStore.setState({
      activeSessionId: 'sess-bamboo-1',
      view: {
        ...createEmptySessionViewState(),
        session: normalizeSessionSummary({
          sessionId: 'sess-bamboo-1',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          providerId: 'bamboo',
          modelProvider: 'openai',
          modelId: 'gpt-4.1-mini',
          title: 'Bamboo 测试会话',
        }),
      },
    });

    const chatComposerHtml = renderToStaticMarkup(
      React.createElement(ComposerBar, {
        mode: 'chat',
        sessionId: 'sess-bamboo-1',
      }),
    );
    expect(chatComposerHtml).toContain('GPT-4.1 Mini');
  });
});

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  };
  return { ...wrapped, default: wrapped };
});

// Node SSR 渲染环境下直读最新 Zustand 状态快照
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
  return { ...actual, create: createLive };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  DEFAULT_PROVIDER_PRESETS,
  type GetConfigSummaryResponse__Output,
  type GetPlatformAICapabilityStatusResponse__Output,
  type ModelCatalogCandidate__Output,
  type ModelProviderSummary__Output,
  type TestCapabilityModelResponse__Output,
  type TestProviderConnectionResponse__Output,
} from '@shared/types/index';
import { buildBambooConfigOptionsFromSummary } from '@/features/composer/providerCatalog';
import {
  BambooControlCard,
  HarnessesModelsSection,
  ModelProvidersCard,
  ProviderEditorPanel,
  SettingsCheckbox,
  searchSettingsItems,
} from '@/features/settings';
import { InlineContextWindowEditor } from '@/features/settings/components/InlineContextWindowEditor';
import { ModelCatalogMatchPopover } from '@/features/settings/components/ModelCatalogMatchPopover';
import { createPlatformCapabilities } from '@/platform/capabilities';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeProvider(
  overrides: Partial<ModelProviderSummary__Output> & { providerId: string },
): ModelProviderSummary__Output {
  return {
    providerId: overrides.providerId,
    displayName: overrides.displayName ?? overrides.providerId,
    presetId: overrides.presetId ?? overrides.providerId,
    authOptional: overrides.authOptional ?? false,
    authHint: overrides.authHint ?? 'sk-••••4f2a',
    customHeaderKeys: overrides.customHeaderKeys ?? [],
    baseUrl: overrides.baseUrl ?? 'https://api.openai.com/v1',
    api: overrides.api ?? 'openai-responses',
    authConfigured: overrides.authConfigured ?? true,
    authType: overrides.authType ?? 'api_key',
    authExpiresUnixMs: overrides.authExpiresUnixMs ?? '0',
    models: overrides.models ?? [
      {
        id: 'gpt-4o-mini',
        name: 'GPT-4o mini',
        reasoning: false,
        input: ['text', 'image'],
        contextWindow: '128000',
        maxTokens: '16384',
        cost: null,
        api: '',
        baseUrl: '',
        output: ['text'],
        attachment: true,
        toolCall: true,
        structuredOutput: true,
        reasoningEfforts: [],
        inputLimit: '0',
        status: '',
        canonicalId: '',
        catalogRef: '',
        matchSource: '',
        cachedContextWindow: '0',
      },
    ],
  };
}

function makeSummary(
  overrides: Partial<GetConfigSummaryResponse__Output> = {},
): GetConfigSummaryResponse__Output {
  return {
    defaultProvider: overrides.defaultProvider ?? '',
    defaultModel: overrides.defaultModel ?? '',
    defaultThinkingLevel: overrides.defaultThinkingLevel ?? 'medium',
    locale: overrides.locale ?? '',
    directListenAddr: '',
    directEnabled: false,
    directCertSha256: '',
    directAuthConfigured: false,
    hubEndpoint: '',
    hubAuthConfigured: false,
    socketPath: '',
    providers: overrides.providers ?? [],
    harnesses: overrides.harnesses ?? [],
    globalInstruction: null,
    bambooAssistanceSupported: overrides.bambooAssistanceSupported ?? false,
    supportedPlatformCapabilities: overrides.supportedPlatformCapabilities ?? [],
    bambooCapabilities: overrides.bambooCapabilities ?? {
      enabled: false,
      providerId: '',
      modelId: '',
      thinkingLevel: 'off',
      outputLocale: '',
      features: {
        auto_title: true,
        auto_tag: false,
        context_summary: false,
        commit_assist: false,
      },
    },
    updateChannel: overrides.updateChannel ?? '',
    allowRemoteUpdate: overrides.allowRemoteUpdate ?? false,
    mergeSteering: false,
    mergeFollowUp: false,
    archiveSupported: false,
    archivePreviewSupported: false,
    archiveSnapshotRetentionDays: 30,
    autoArchiveIdleDays: 0,
    archivedWorktreeMaxCount: 0,
    archivedWorktreeTtlDays: 0,
    maxRollbackCheckpoints: 20,
    allowBrowserInternalCookies: overrides.allowBrowserInternalCookies ?? false,
    browserUseAllowedDomains: overrides.browserUseAllowedDomains ?? null,
    computerUseAllowedApps: overrides.computerUseAllowedApps ?? null,
    customAcpProviders: overrides.customAcpProviders ?? [],
  };
}

afterEach(() => {
  hookBridge.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('ProviderEditorPanel Write-Only 安全边界与表单行为', () => {
  it('BUG 0115：新建服务商通过单次原子 upsertModelProvider(inlineApiKey) 提交，零前置孤儿凭据写入，成功后清空密钥状态且零 localStorage 落盘', async () => {
    const callOrder: string[] = [];
    const setItemSpy = vi.fn();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: setItemSpy,
      removeItem: vi.fn(),
      clear: vi.fn(),
    });

    const setProviderAuth = vi.fn(async (req) => {
      callOrder.push(`setProviderAuth:${req.providerId}`);
      return {
        providerId: req.providerId,
        authConfigured: true,
        authType: 'api_key',
        authExpiresUnixMs: '0',
        authHint: 'sk-••••9999',
      };
    });
    const upsertModelProvider = vi.fn(async (req) => {
      callOrder.push(`upsertModelProvider:${req.providerId}`);
      return makeProvider({ providerId: req.providerId, displayName: req.displayName });
    });
    setVerdorClientForTests({
      listProviderPresets: vi.fn(async () => [...DEFAULT_PROVIDER_PRESETS]),
      setProviderAuth,
      upsertModelProvider,
    } as unknown as VerdorClient);

    const onSaved = vi.fn();
    const harness = mountHookHarness(hookBridge, ProviderEditorPanel, {
      nodeKey: 'node-1',
      editingProvider: null,
      initialPresetId: 'openai',
      existingProviderIds: new Set<string>(),
      onCancel: vi.fn(),
      onSaved,
      onUnimplemented: vi.fn(),
    });

    const keyInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-api-key-input',
    );
    expect(keyInput).not.toBeNull();
    expect(keyInput!.props.type).toBe('password');

    (keyInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'sk-secret-value-9999' },
    });
    harness.rerender();

    const saveBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'editor-save-btn',
    );
    expect(saveBtn).not.toBeNull();
    await (saveBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(callOrder).toEqual(['upsertModelProvider:openai']);
    expect(setProviderAuth).not.toHaveBeenCalled();
    expect(upsertModelProvider).toHaveBeenCalledTimes(1);
    expect(upsertModelProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'openai',
        inlineApiKey: { apiKey: 'sk-secret-value-9999' },
      }),
    );
    expect(onSaved).toHaveBeenCalledWith('openai');

    // 提交后输入框密钥状态立即清零，且绝不落盘 localStorage
    const keyInputAfter = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-api-key-input',
    );
    expect(keyInputAfter?.props.value).toBe('');
    expect(setItemSpy).not.toHaveBeenCalled();

    harness.unmount();
  });

  it('编辑已有服务商且密钥留空时跳过 setProviderAuth，仅调用 upsertModelProvider', async () => {
    const setProviderAuth = vi.fn();
    const upsertModelProvider = vi.fn(async (req) =>
      makeProvider({ providerId: req.providerId, displayName: req.displayName }),
    );
    setVerdorClientForTests({
      setProviderAuth,
      upsertModelProvider,
    } as unknown as VerdorClient);

    const existing = makeProvider({
      providerId: 'anthropic',
      displayName: 'Anthropic',
      presetId: 'anthropic',
      api: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      authConfigured: true,
      authHint: 'sk-••••abcd',
    });

    const onSaved = vi.fn();
    const harness = mountHookHarness(hookBridge, ProviderEditorPanel, {
      nodeKey: 'node-1',
      editingProvider: existing,
      existingProviderIds: new Set(['anthropic']),
      onCancel: vi.fn(),
      onSaved,
      onUnimplemented: vi.fn(),
    });

    const keyInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-api-key-input',
    );
    expect(String(keyInput?.props.placeholder)).toContain('sk-••••abcd');
    expect(keyInput?.props.value).toBe('');

    const nameInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-name-input',
    );
    (nameInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Anthropic 官方' },
    });
    harness.rerender();

    const saveBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'editor-save-btn',
    );
    await (saveBtn!.props.onClick as () => Promise<void>)();

    expect(setProviderAuth).not.toHaveBeenCalled();
    expect(upsertModelProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'anthropic',
        displayName: 'Anthropic 官方',
      }),
    );
    expect(onSaved).toHaveBeenCalledWith('anthropic');

    harness.unmount();
  });

  it('非本机 http:// 地址展示琥珀明文传输警示，且不支持 /models 时温和提示手动添加', async () => {
    setVerdorClientForTests({
      listProviderPresets: vi.fn(async () => [...DEFAULT_PROVIDER_PRESETS]),
      fetchProviderModels: vi.fn(async () => ({
        ok: false,
        supportsModelListing: false,
        message: '该接口不支持自动获取模型列表，请手动添加模型 ID',
        models: [],
      })),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, ProviderEditorPanel, {
      nodeKey: 'node-1',
      editingProvider: null,
      initialPresetId: 'custom_openai',
      existingProviderIds: new Set<string>(),
      onCancel: vi.fn(),
      onSaved: vi.fn(),
      onUnimplemented: vi.fn(),
    });

    const urlInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-base-url-input',
    );
    (urlInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'http://10.0.0.18:8000/v1' },
    });
    harness.rerender();

    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'insecure-http-warning'),
    ).not.toBeNull();

    const fetchBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'fetch-models-btn',
    );
    await (fetchBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    const feedback = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'fetch-models-feedback',
    );
    expect(String(feedback?.props.children)).toContain('手动添加模型 ID');

    harness.unmount();
  });

  it('design/0069 防固化：catalog_auto 富化值保存不固化为 contextWindow，选择标准映射透传 catalogRef+cachedContextWindow+contextWindow:0', async () => {
    const upsertModelProvider = vi.fn(async (req) =>
      makeProvider({ providerId: req.providerId, displayName: req.displayName }),
    );
    const resolveModelMetadata = vi.fn(async () => ({
      results: [
        {
          queryProviderId: 'my-relay',
          queryModelId: 'gpt-4o',
          matched: true,
          matchedProvider: 'openai',
          model: {
            id: 'gpt-4o',
            name: 'GPT-4o',
            reasoning: false,
            input: ['text', 'image'],
            output: ['text'],
            contextWindow: '128000',
            maxTokens: '16384',
            cost: null,
            api: '',
            baseUrl: '',
            attachment: true,
            toolCall: true,
            structuredOutput: true,
            reasoningEfforts: [],
            inputLimit: '0',
            status: '',
            canonicalId: 'gpt-4o',
            catalogRef: '',
            matchSource: 'catalog_auto',
            cachedContextWindow: '0',
          },
          matchSource: 'catalog_auto',
          catalogRef: '',
          candidates: [],
        },
      ],
      catalogUpdatedUnixMs: '0',
      catalogModelCount: 100,
      catalogSource: 'local',
    }));
    setVerdorClientForTests({
      upsertModelProvider,
      resolveModelMetadata,
    } as unknown as VerdorClient);

    const existing = makeProvider({
      providerId: 'my-relay',
      displayName: '中转站',
      presetId: 'custom_openai',
      api: 'openai-completions',
      baseUrl: 'https://relay.example.com/v1',
      models: [
        {
          id: 'deepseek-chat',
          name: 'DeepSeek Chat',
          reasoning: false,
          input: ['text'],
          contextWindow: '128000',
          maxTokens: '8192',
          cost: null,
          api: '',
          baseUrl: '',
          output: ['text'],
          attachment: false,
          toolCall: true,
          structuredOutput: false,
          reasoningEfforts: [],
          inputLimit: '0',
          status: '',
          canonicalId: '',
          catalogRef: '',
          matchSource: 'catalog_auto',
          cachedContextWindow: '0',
        },
        {
          id: 'grok-DeepSeekflash',
          name: 'Grok DeepSeek Flash',
          reasoning: false,
          input: ['text'],
          contextWindow: '0',
          maxTokens: '0',
          cost: null,
          api: '',
          baseUrl: '',
          output: ['text'],
          attachment: false,
          toolCall: false,
          structuredOutput: false,
          reasoningEfforts: [],
          inputLimit: '0',
          status: '',
          canonicalId: '',
          catalogRef: '',
          matchSource: '',
          cachedContextWindow: '0',
        },
      ],
    });

    const harness = mountHookHarness(hookBridge, ProviderEditorPanel, {
      nodeKey: 'node-1',
      editingProvider: existing,
      existingProviderIds: new Set(['my-relay']),
      onCancel: vi.fn(),
      onSaved: vi.fn(),
      onUnimplemented: vi.fn(),
    });

    // 1. 仅修改服务商名称并保存 -> catalog_auto 模型的持久化 contextWindow 必须保持 0（严禁固化为 128000）
    const nameInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-name-input',
    );
    (nameInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '中转站（已改名）' },
    });
    harness.rerender();

    const saveBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'editor-save-btn',
    );
    await (saveBtn!.props.onClick as () => Promise<void>)();

    expect(upsertModelProvider).toHaveBeenCalledTimes(1);
    const firstSubmitModels = upsertModelProvider.mock.calls[0]?.[0]?.models as Array<
      Record<string, unknown>
    >;
    const submittedDeepseek = firstSubmitModels.find((m) => m.id === 'deepseek-chat');
    expect(submittedDeepseek?.contextWindow).toBe(0);
    expect(submittedDeepseek?.matchSource).toBe('catalog_auto');

    // 2. 为未识别模型选择标准目录映射 -> 透传 catalogRef + cachedContextWindow + contextWindow: 0
    const unmatchedPopover = findElement(
      harness.getTree(),
      (el) => el.type === ModelCatalogMatchPopover && el.props.modelId === 'grok-DeepSeekflash',
    );
    expect(unmatchedPopover).not.toBeNull();
    const candidate: ModelCatalogCandidate__Output = {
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
    (unmatchedPopover!.props.onSelectCandidate as (c: ModelCatalogCandidate__Output) => void)(
      candidate,
    );
    harness.rerender();

    // 3. 手动添加新模型即时触发 resolveModelMetadata 探测且不固化持久化 contextWindow
    const manualIdInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'manual-model-id-input',
    );
    (manualIdInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'gpt-4o' },
    });
    harness.rerender();
    const addBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'manual-add-model-btn',
    );
    (addBtn!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    harness.rerender();
    expect(resolveModelMetadata).toHaveBeenCalledWith({
      queries: [{ providerId: 'my-relay', modelId: 'gpt-4o' }],
      refreshCatalog: true,
    });

    // 4. 为 deepseek-chat 行内手动填写上限 -> 提交 explicit 65536
    const fillBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'model-fill-ctx-btn-deepseek-chat',
    );
    (fillBtn!.props.onClick as () => void)();
    harness.rerender();
    const inlineEditor = findElement(
      harness.getTree(),
      (el) => el.type === InlineContextWindowEditor,
    );
    expect(inlineEditor).not.toBeNull();
    (inlineEditor!.props.onConfirm as (tokens: number) => void)(65_536);
    harness.rerender();

    const saveBtn2 = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'editor-save-btn',
    );
    await (saveBtn2!.props.onClick as () => Promise<void>)();

    const secondSubmitModels = upsertModelProvider.mock.calls[1]?.[0]?.models as Array<
      Record<string, unknown>
    >;
    const mappedGrok = secondSubmitModels.find((m) => m.id === 'grok-DeepSeekflash');
    expect(mappedGrok).toMatchObject({
      id: 'grok-DeepSeekflash',
      catalogRef: 'deepseek/deepseek-chat',
      cachedContextWindow: 131_072,
      contextWindow: 0,
      matchSource: 'catalog_ref',
    });
    const explicitDeepseek = secondSubmitModels.find((m) => m.id === 'deepseek-chat');
    expect(explicitDeepseek).toMatchObject({
      id: 'deepseek-chat',
      contextWindow: 65_536,
      matchSource: 'explicit',
      catalogRef: '',
      cachedContextWindow: 0,
    });
    const autoDetectedGpt = secondSubmitModels.find((m) => m.id === 'gpt-4o');
    expect(autoDetectedGpt).toMatchObject({
      id: 'gpt-4o',
      contextWindow: 0,
      matchSource: 'catalog_auto',
    });

    harness.unmount();
  });
});

describe('ModelProvidersCard 切节点竞态守卫与旧版 Daemon 降级', () => {
  it('切换节点时立即关闭内联编辑器并丢弃旧节点迟到的测速回包（incidents/0008）', async () => {
    const nodeAProbe = createDeferred<TestProviderConnectionResponse__Output>();
    setVerdorClientForTests({
      listProviderPresets: vi.fn(async () => [...DEFAULT_PROVIDER_PRESETS]),
      testProviderConnection: vi.fn(() => nodeAProbe.promise),
    } as unknown as VerdorClient);

    const summaryA = makeSummary({
      providers: [makeProvider({ providerId: 'openai', displayName: 'OpenAI' })],
    });
    const summaryB = makeSummary({
      providers: [makeProvider({ providerId: 'openai', displayName: 'OpenAI Node B' })],
    });

    const harness = mountHookHarness(hookBridge, ModelProvidersCard, {
      nodeKey: 'node-a',
      summary: summaryA,
      onRetryLoad: vi.fn(),
      onConfigMutated: vi.fn(),
    });

    // 打开编辑面板并发起 node-a 测速
    const editBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-edit-btn',
    );
    (editBtn!.props.onClick as () => void)();
    harness.rerender();
    expect(findElement(harness.getTree(), (el) => el.type === ProviderEditorPanel)).not.toBeNull();

    const testBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-test-btn',
    );
    const probePromise = (testBtn!.props.onClick as () => Promise<void>)();

    // 在测速未完成时切换到 node-b
    harness.rerender({
      nodeKey: 'node-b',
      summary: summaryB,
      onRetryLoad: vi.fn(),
      onConfigMutated: vi.fn(),
    });

    // node-a 测速迟到回包
    nodeAProbe.resolve({ ok: true, latencyMs: '188', message: 'ok' });
    await probePromise;
    harness.rerender();

    // 编辑器应已关闭，且 node-b 页面绝不渲染 node-a 的测速结果
    expect(findElement(harness.getTree(), (el) => el.type === ProviderEditorPanel)).toBeNull();
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'provider-test-ok'),
    ).toBeNull();

    harness.unmount();
  });

  it('旧版 Daemon 返回 UNIMPLEMENTED 时降级渲染 ModelSummaryView 只读兜底且移除过时 CLI 提示', async () => {
    setVerdorClientForTests({
      getConfigSummary: vi.fn(async () => makeSummary()),
      testProviderConnection: vi.fn(async () => {
        throw Object.assign(new Error('[gRPC UNIMPLEMENTED] TestProviderConnection'), {
          grpcCode: 12,
        });
      }),
    } as unknown as VerdorClient);

    const summary = makeSummary({
      providers: [makeProvider({ providerId: 'openai', displayName: 'OpenAI' })],
    });
    const harness = mountHookHarness(hookBridge, ModelProvidersCard, {
      nodeKey: 'node-legacy',
      summary,
      onRetryLoad: vi.fn(),
      onConfigMutated: vi.fn(),
    });

    const testBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'provider-test-btn',
    );
    await (testBtn!.props.onClick as () => Promise<void>)();
    const html = renderToStaticMarkup(harness.rerender() as React.ReactElement);

    expect(html).toContain('data-slot="model-providers-legacy-fallback"');
    expect(html).toContain('当前设备服务版本暂不支持在线编辑服务商');
    expect(html).not.toContain('verdor config');

    harness.unmount();
  });
});

describe('BambooControlCard 双角色总控与搜索/目录联动', () => {
  it('无可用服务商时展示待配置徽标与温和引导条，且隐藏不可用模型下拉（spec/0007 条款 7）', () => {
    const onOpenAddProvider = vi.fn();
    const summary = makeSummary({
      providers: [
        makeProvider({
          providerId: 'openai',
          authConfigured: false,
          authOptional: false,
        }),
      ],
    });

    const html = renderToStaticMarkup(
      React.createElement(BambooControlCard, {
        nodeKey: 'node-1',
        summary,
        onOpenAddProvider,
        onConfigMutated: vi.fn(),
      }),
    );

    expect(html).toContain('待配置服务商');
    expect(html).toContain('尚未配置可用的模型服务商，添加后即可开启。');
    expect(html).toContain('data-slot="bamboo-add-provider-cta"');
    expect(html).not.toContain('data-slot="bamboo-chat-model-select"');
    expect(html).not.toContain('data-slot="bamboo-capabilities-model-select"');
  });

  it('按 supportedPlatformCapabilities 渲染全部 7 项能力，旧节点平滑回退，缺少高阶模型时禁用新建勾选并引导配置', () => {
    const render = (
      supported?: boolean,
      configured = false,
      ready = true,
      declaredCapabilities: string[] = [],
    ) => {
      const summary = makeSummary({
        bambooAssistanceSupported: supported ?? false,
        supportedPlatformCapabilities: declaredCapabilities,
        providers: ready ? [makeProvider({ providerId: 'openai' })] : [],
        bambooCapabilities: {
          enabled: true,
          providerId: configured ? 'openai' : '',
          modelId: configured ? 'gpt-4o-mini' : '',
          thinkingLevel: '',
          outputLocale: '',
          features: { session_recap: true },
        },
      });
      return renderToStaticMarkup(
        React.createElement(BambooControlCard, {
          nodeKey: 'here', summary, onOpenAddProvider: vi.fn(), onConfigMutated: vi.fn(),
        }),
      );
    };
    expect(render()).not.toContain('session_recap');
    expect(render(false)).not.toContain('project_description');
    const unconfiguredHtml = render(true);
    expect(unconfiguredHtml).toContain('请先选择可用的高阶能力模型');
    expect(unconfiguredHtml).toContain('请选择轻量模型（全部高阶能力需显式指定）');
    expect(unconfiguredHtml).not.toContain('未指定（旧能力跟随对话默认模型）');
    expect(unconfiguredHtml).not.toContain('data-slot="bamboo-capability-test-btn"');

    const allSeven = [
      'auto_title',
      'session_recap',
      'auto_tag',
      'context_summary',
      'commit_assist',
      'project_rename',
      'project_description',
    ];
    const fullHtml = render(true, true, true, allSeven);
    const noProvider = render(true, false, false);
    for (const key of allSeven) {
      expect(fullHtml).toContain(`bamboo-capability-feature-${key}`);
    }
    for (const key of ['project_rename', 'project_description', 'session_recap']) {
      expect(noProvider).toContain(`bamboo-capability-feature-${key}`);
    }
    expect(fullHtml).toContain('openai / gpt-4o-mini');
    expect(fullHtml).toContain('所有主对话');
    expect(fullHtml).toContain('额外费用');
    expect(fullHtml).toContain('README');
    expect(fullHtml).toContain('data-slot="bamboo-capability-test-btn"');
    expect(fullHtml).toContain('data-slot="bamboo-capability-activity-toggle"');
  });

  it('有可用服务商时独立控制双角色开关，未选高阶模型时禁用新建勾选，保存不强覆 thinkingLevel: off', async () => {
    const updateHarnessConfig = vi.fn(async () => ({
      kind: 'HARNESS_KIND_BAMBOO' as const,
      enabled: false,
      binaryPath: '',
      defaultPermissionMode: '',
      injectVerdorApi: false,
      options: {},
      isolationMode: 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED' as const,
    }));
    const updatedSummary = makeSummary({
      defaultProvider: 'openai',
      defaultModel: 'gpt-4o-mini',
      defaultThinkingLevel: 'high',
      providers: [makeProvider({ providerId: 'openai', displayName: 'OpenAI' })],
      supportedPlatformCapabilities: ['auto_title', 'session_recap', 'auto_tag'],
      bambooCapabilities: {
        enabled: true,
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        thinkingLevel: '',
        outputLocale: '',
        features: { auto_title: true, auto_tag: true },
      },
    });
    const updateSettings = vi.fn(async () => updatedSummary);
    setVerdorClientForTests({
      updateHarnessConfig,
      updateSettings,
    } as unknown as VerdorClient);

    const onConfigMutated = vi.fn();
    const initialSummary = makeSummary({
      defaultProvider: 'openai',
      defaultModel: 'gpt-4o-mini',
      defaultThinkingLevel: 'medium',
      providers: [makeProvider({ providerId: 'openai', displayName: 'OpenAI' })],
      supportedPlatformCapabilities: ['auto_title', 'session_recap', 'auto_tag'],
      harnesses: [
        {
          kind: 'HARNESS_KIND_BAMBOO',
          enabled: true,
          binaryPath: '',
          defaultPermissionMode: '',
          injectVerdorApi: false,
          options: {},
          isolationMode: 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED',
          providerId: 'bamboo',
          defaultAccountId: '',
          accountCount: 0,
        },
      ],
      bambooCapabilities: {
        enabled: false,
        providerId: '',
        modelId: '',
        thinkingLevel: '',
        outputLocale: '',
        features: { auto_title: true, auto_tag: false },
      },
    });

    const harness = mountHookHarness(hookBridge, BambooControlCard, {
      nodeKey: 'node-1',
      summary: initialSummary,
      onOpenAddProvider: vi.fn(),
      onConfigMutated,
    });

    // 未选高阶能力模型时，未勾选的子能力复选框应禁用
    const disabledAutoTag = findElement(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'bamboo-capability-feature-auto_tag'),
      (el) => el.type === 'input' || el.type === SettingsCheckbox,
    );
    expect(disabledAutoTag?.props.disabled).toBe(true);

    const chatSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'bamboo-chat-enabled-switch',
    );
    expect(chatSwitch).not.toBeNull();
    await (chatSwitch!.props.onCheckedChange as (next: boolean) => Promise<void>)(false);
    expect(updateHarnessConfig).toHaveBeenCalledWith({
      kind: 'HARNESS_KIND_BAMBOO',
      enabled: false,
    });

    const capSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'bamboo-capabilities-enabled-switch',
    );
    expect(capSwitch).not.toBeNull();
    await (capSwitch!.props.onCheckedChange as (next: boolean) => Promise<void>)(true);
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        bambooCapabilities: expect.objectContaining({
          enabled: true,
          thinkingLevel: '',
        }),
      }),
    );

    // 显式选定就绪轻量模型后，复选框解锁并可正常提交
    harness.rerender({
      nodeKey: 'node-1',
      summary: makeSummary({
        ...initialSummary,
        bambooCapabilities: {
          enabled: true,
          providerId: 'openai',
          modelId: 'gpt-4o-mini',
          thinkingLevel: '',
          outputLocale: '',
          features: { auto_title: true, auto_tag: false },
        },
      }),
      onOpenAddProvider: vi.fn(),
      onConfigMutated,
    });

    const autoTagLabel = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-feature-auto_tag',
    );
    const autoTagCheckbox = findElement(
      autoTagLabel,
      (el) => el.type === 'input' || el.type === SettingsCheckbox,
    );
    expect(autoTagCheckbox?.props.disabled).toBe(false);
    (autoTagCheckbox!.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        bambooCapabilities: expect.objectContaining({
          thinkingLevel: '',
          features: expect.objectContaining({ auto_tag: true }),
        }),
      }),
    );
    expect(onConfigMutated).toHaveBeenCalled();

    harness.unmount();
  });

  it('测试调用按钮具备竞态守卫与失败折叠详情，最近后台调用记录按需展开拉取并在旧版 UNIMPLEMENTED 时温和隐藏', async () => {
    const staleProbe = createDeferred<TestCapabilityModelResponse__Output>();
    const testCapabilityModel = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        latencyMs: '420',
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        errorCode: '',
        message: '调用正常',
        detail: '',
      })
      .mockResolvedValueOnce({
        ok: false,
        latencyMs: '180',
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        errorCode: 'auth_failed',
        message: '密钥校验未通过或无访问权限',
        detail: 'HTTP 401 unauthorized',
      })
      .mockImplementationOnce(() => staleProbe.promise);
    const statusPayload: GetPlatformAICapabilityStatusResponse__Output = {
      enabled: true,
      modelReady: true,
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
      supportedFeatures: ['auto_title', 'session_recap'],
      recentActivities: [
        {
          id: 'act-1',
          feature: 'auto_title',
          status: 'ok',
          trigger: 'auto',
          providerId: 'openai',
          modelId: 'gpt-4o-mini',
          latencyMs: '350',
          inputTokens: '120',
          outputTokens: '24',
          errorCode: '',
          message: '',
          timestampUnixMs: String(Date.now() - 30_000),
          includedFeatures: [],
        },
        {
          id: 'act-2',
          feature: 'session_recap',
          status: 'failed',
          trigger: 'manual',
          providerId: 'openai',
          modelId: 'gpt-4o-mini',
          latencyMs: '900',
          inputTokens: '0',
          outputTokens: '0',
          errorCode: 'timeout',
          message: '高阶能力模型响应超时',
          timestampUnixMs: String(Date.now() - 120_000),
          includedFeatures: [],
        },
      ],
    };
    const getPlatformAICapabilityStatus = vi
      .fn()
      .mockResolvedValueOnce(statusPayload)
      .mockRejectedValueOnce(Object.assign(new Error('[gRPC UNIMPLEMENTED]'), { grpcCode: 12 }));

    setVerdorClientForTests({
      testCapabilityModel,
      getPlatformAICapabilityStatus,
    } as unknown as VerdorClient);

    const readySummary = makeSummary({
      providers: [makeProvider({ providerId: 'openai', displayName: 'OpenAI' })],
      supportedPlatformCapabilities: ['auto_title', 'session_recap'],
      bambooCapabilities: {
        enabled: true,
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        thinkingLevel: '',
        outputLocale: '',
        features: { auto_title: true, session_recap: true },
      },
    });

    const harness = mountHookHarness(hookBridge, BambooControlCard, {
      nodeKey: 'node-a',
      summary: readySummary,
      onOpenAddProvider: vi.fn(),
      onConfigMutated: vi.fn(),
    });

    // 1. 成功试测
    const testBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-test-btn',
    );
    await (testBtn!.props.onClick as () => Promise<void>)();
    const okHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(testCapabilityModel).toHaveBeenCalledWith({
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
    });
    expect(okHtml).toContain('data-slot="bamboo-capability-test-ok"');
    expect(okHtml).toContain('调用成功 · 420ms');

    // 2. 失败试测展示友好提示与可折叠详情
    const testBtn2 = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-test-btn',
    );
    await (testBtn2!.props.onClick as () => Promise<void>)();
    const errHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(errHtml).toContain('data-slot="bamboo-capability-test-error"');
    expect(errHtml).toContain('密钥校验未通过或无访问权限');
    expect(errHtml).toContain('HTTP 401 unauthorized');

    // 3. 展开最近后台调用记录，校验脱敏条目字段
    const toggleBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-activity-toggle',
    );
    (toggleBtn!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    const activityHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(getPlatformAICapabilityStatus).toHaveBeenCalledTimes(1);
    expect(activityHtml).toContain('自动生成会话标题');
    expect(activityHtml).toContain('自动触发');
    expect(activityHtml).toContain('输入 120 · 输出 24 Token');
    expect(activityHtml).toContain('自动回顾');
    expect(activityHtml).toContain('高阶能力模型响应超时');

    // 4. 发起试测后切节点 -> 迟到回包被丢弃
    const testBtn3 = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-test-btn',
    );
    const pendingProbe = (testBtn3!.props.onClick as () => Promise<void>)();
    harness.rerender({
      nodeKey: 'node-b',
      summary: readySummary,
      onOpenAddProvider: vi.fn(),
      onConfigMutated: vi.fn(),
    });
    staleProbe.resolve({
      ok: true,
      latencyMs: '999',
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
      errorCode: '',
      message: 'ok',
      detail: '',
    });
    await pendingProbe;
    const nodeBHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(nodeBHtml).not.toContain('999ms');

    // 5. 旧节点 UNIMPLEMENTED 时温和隐藏最近调用记录折叠区
    const nodeBToggle = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-activity-toggle',
    );
    (nodeBToggle!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    const degradedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(degradedHtml).not.toContain('data-slot="bamboo-capability-activity-section"');

    harness.unmount();
  });

  it('HarnessesModelsSection 呈现四卡顺序，searchIndex 覆盖新检索词，providerCatalog 过滤未鉴权服务商', () => {
    const html = renderToStaticMarkup(React.createElement(HarnessesModelsSection));
    const idxBamboo = html.indexOf('data-slot="settings-bamboo-control-card"');
    const idxProviders = html.indexOf('data-slot="settings-model-providers-card"');
    const idxIsolation = html.indexOf('data-slot="settings-harnesses-isolation-card"');
    const idxMatrix = html.indexOf('data-slot="settings-harnesses-matrix-card"');
    expect(idxBamboo).toBeGreaterThan(-1);
    expect(idxProviders).toBeGreaterThan(idxBamboo);
    expect(idxIsolation).toBeGreaterThan(idxProviders);
    expect(idxMatrix).toBeGreaterThan(idxIsolation);

    const caps = createPlatformCapabilities('electron');
    expect(searchSettingsItems('API 密钥', caps).map((i) => i.rowId)).toContain(
      'settings-row-model-providers',
    );
    expect(searchSettingsItems('内置高阶能力', caps).map((i) => i.rowId)).toContain(
      'settings-row-bamboo-control',
    );
    expect(searchSettingsItems('测试调用', caps).map((i) => i.rowId)).toContain(
      'settings-row-bamboo-control',
    );
    expect(searchSettingsItems('自动回顾', caps).map((i) => i.rowId)).toContain(
      'settings-row-bamboo-control',
    );
    expect(searchSettingsItems('Ollama', caps).map((i) => i.rowId)).toContain(
      'settings-row-model-providers',
    );

    // buildBambooConfigOptionsFromSummary 过滤无密钥且非 authOptional 服务商，保留本机免密钥服务商与 displayName
    const catalogOpts = buildBambooConfigOptionsFromSummary(
      makeSummary({
        providers: [
          makeProvider({
            providerId: 'unconfigured',
            displayName: '未配置服务商',
            authConfigured: false,
            authOptional: false,
          }),
          makeProvider({
            providerId: 'ollama',
            displayName: 'Ollama（本机）',
            authConfigured: false,
            authOptional: true,
            models: [
              {
                id: 'qwen2.5-coder:7b',
                name: 'Qwen 2.5 Coder 7B',
                reasoning: false,
                input: ['text'],
                contextWindow: '32768',
                maxTokens: '4096',
                cost: null,
                api: '',
                baseUrl: '',
                output: ['text'],
                attachment: false,
                toolCall: true,
                structuredOutput: false,
                reasoningEfforts: [],
                inputLimit: '0',
                status: '',
                canonicalId: '',
                catalogRef: '',
                matchSource: '',
                cachedContextWindow: '0',
              },
            ],
          }),
        ],
      }),
    );

    const modelOpt = catalogOpts.find((o) => o.id === 'model');
    expect(modelOpt?.choices?.map((c) => c.value)).toEqual(['ollama::qwen2.5-coder:7b']);
    expect(modelOpt?.choices?.[0]?.meta).toContain('Ollama（本机）');
  });
});

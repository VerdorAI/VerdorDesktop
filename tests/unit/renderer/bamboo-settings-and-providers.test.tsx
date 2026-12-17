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
  type ModelProviderSummary__Output,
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
    bambooCapabilities: overrides.bambooCapabilities ?? {
      enabled: false,
      providerId: '',
      modelId: '',
      thinkingLevel: 'off',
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

  it('新节点展示三个开关，旧节点隐藏，缺少高阶模型时引导配置', () => {
    const render = (supported?: boolean, configured = false, ready = true) => {
      const summary = makeSummary({
        bambooAssistanceSupported: supported ?? false,
        providers: ready ? [makeProvider({ providerId: 'openai' })] : [],
        bambooCapabilities: {
          enabled: true,
          providerId: configured ? 'openai' : '',
          modelId: configured ? 'gpt-4o-mini' : '',
          thinkingLevel: 'off',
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
    expect(render(true)).toContain('请先选择可用的高阶能力模型');
    const html = render(true, true);
    const noProvider = render(true, false, false);
    for (const key of ['project_rename', 'project_description', 'session_recap']) {
      expect(html).toContain(`bamboo-capability-feature-${key}`);
      expect(noProvider).toContain(`bamboo-capability-feature-${key}`);
    }
    expect(html).toContain('openai / gpt-4o-mini');
    expect(html).toContain('额外费用');
    expect(html).toContain('README');
  });

  it('有可用服务商时独立控制对话智能体与平台内置高阶能力双角色开关及子项', async () => {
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
      bambooCapabilities: {
        enabled: true,
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        thinkingLevel: 'off',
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
        },
      ],
      bambooCapabilities: {
        enabled: false,
        providerId: '',
        modelId: '',
        thinkingLevel: 'off',
        features: { auto_title: true, auto_tag: false },
      },
    });

    const harness = mountHookHarness(hookBridge, BambooControlCard, {
      nodeKey: 'node-1',
      summary: initialSummary,
      onOpenAddProvider: vi.fn(),
      onConfigMutated,
    });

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
        }),
      }),
    );

    const autoTagLabel = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'bamboo-capability-feature-auto_tag',
    );
    const autoTagCheckbox = findElement(
      autoTagLabel,
      (el) => el.type === 'input' || el.type === SettingsCheckbox,
    );
    expect(autoTagCheckbox).not.toBeNull();
    (autoTagCheckbox!.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        bambooCapabilities: expect.objectContaining({
          features: expect.objectContaining({ auto_tag: true }),
        }),
      }),
    );
    expect(onConfigMutated).toHaveBeenCalled();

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

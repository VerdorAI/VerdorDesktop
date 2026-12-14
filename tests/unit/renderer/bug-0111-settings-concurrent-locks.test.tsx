import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  GetConfigSummaryResponse__Output,
  ModelProviderSummary__Output,
} from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import {
  createDeferred,
  findElement,
  mountHookHarness,
  type HookDispatcher,
} from './helpers/settings-test-harness';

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

import { BambooControlCard } from '@/features/settings/components/BambooControlCard';
import { ModelProvidersCard } from '@/features/settings/components/ModelProvidersCard';
import { ProviderEditorPanel } from '@/features/settings/components/ProviderEditorPanel';

const sampleProviderA = {
  providerId: 'openai',
  displayName: 'OpenAI',
  presetId: 'openai',
  api: 'openai-completions',
  baseUrl: 'https://api.openai.com/v1',
  authOptional: false,
  authConfigured: true,
  authHint: 'sk-***',
  models: [
    {
      id: 'gpt-5',
      name: 'GPT-5',
      reasoning: true,
      input: ['text'],
      contextWindow: '128000',
      maxTokens: '8192',
    },
  ],
} as unknown as ModelProviderSummary__Output;

const sampleProviderB: ModelProviderSummary__Output = {
  ...sampleProviderA,
  providerId: 'anthropic',
  displayName: 'Anthropic',
  presetId: 'anthropic',
};

const sampleSummary = {
  defaultProvider: 'openai',
  defaultModel: 'gpt-5',
  defaultThinkingLevel: 'medium',
  providers: [sampleProviderA, sampleProviderB],
  harnesses: [
    {
      kind: 'HARNESS_KIND_BAMBOO',
      enabled: true,
      defaultModel: 'gpt-5',
      defaultProvider: 'openai',
      defaultPermissionMode: 'PERMISSION_MODE_DEFAULT',
      binaryPath: '',
      extraArgs: [],
    },
  ],
  bambooCapabilities: {
    enabled: true,
    providerId: 'openai',
    modelId: 'gpt-5',
    thinkingLevel: 'off',
    features: { title: true },
  },
  bambooAssistanceSupported: true,
  mcpServers: [],
  configPath: '/tmp/config.toml',
  authPath: '/tmp/auth.json',
} as unknown as GetConfigSummaryResponse__Output;

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('BUG 0111: settings components isolate per-slot action tokens from nodeEpochRef', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    hookBridge.current = null;
  });

  it('ProviderEditorPanel: concurrent save + test connection + fetch models all settle without stranding saving/cancel', async () => {
    const saveDeferred = createDeferred<unknown>();
    const testDeferred = createDeferred<{ ok: boolean; latencyMs: string; message: string }>();
    const fetchDeferred = createDeferred<{ ok: boolean; supportsModelListing: boolean; models: []; message: string }>();

    setVerdorClientForTests({
      listProviderPresets: vi.fn(async () => []),
      upsertModelProvider: vi.fn(() => saveDeferred.promise),
      testProviderConnection: vi.fn(() => testDeferred.promise),
      fetchProviderModels: vi.fn(() => fetchDeferred.promise),
    } as unknown as VerdorClient);

    const onSaved = vi.fn();
    const harness = mountHookHarness(hookBridge, ProviderEditorPanel, {
      mode: 'edit',
      nodeKey: 'node-1',
      editingProvider: sampleProviderA,
      existingProviderIds: new Set(['openai']),
      onSaved,
      onCancel: vi.fn(),
      onUnimplemented: vi.fn(),
    });

    const saveBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-save-btn');
    const testBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-test-connection-btn');
    const fetchBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'fetch-models-btn');
    expect(saveBtn).toBeTruthy();
    expect(testBtn).toBeTruthy();
    expect(fetchBtn).toBeTruthy();

    // 并发触发：先保存 -> 尚未返回时点测速与拉模型
    const pSave = (saveBtn!.props.onClick as () => Promise<void>)();
    const pTest = (testBtn!.props.onClick as () => Promise<void>)();
    const pFetch = (fetchBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-save-btn')?.props.loading).toBe(true);
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-cancel-btn')?.props.disabled).toBe(true);
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-test-connection-btn')?.props.loading).toBe(true);

    // 乱序返回：测速先完成 -> 保存失败 -> 拉模型完成
    testDeferred.resolve({ ok: true, latencyMs: '42', message: 'OK' });
    await pTest;
    saveDeferred.reject(new Error('network blip'));
    await pSave;
    fetchDeferred.resolve({ ok: true, supportsModelListing: true, models: [], message: '' });
    await pFetch;
    await flushMicrotasks();
    harness.rerender();

    // 三个槽位锁必须 100% 归位，取消按钮必须恢复可点击！
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-save-btn')?.props.loading).toBe(false);
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-cancel-btn')?.props.disabled).toBe(false);
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'editor-test-connection-btn')?.props.loading).toBe(false);
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'fetch-models-btn')?.props.loading).toBe(false);

    harness.unmount();
  });

  it('ModelProvidersCard: concurrent probes on provider A and B settle independently', async () => {
    const probeA = createDeferred<{ ok: boolean; latencyMs: string; message: string }>();
    const probeB = createDeferred<{ ok: boolean; latencyMs: string; message: string }>();

    setVerdorClientForTests({
      testProviderConnection: vi.fn(({ providerId }: { providerId: string }) =>
        providerId === 'openai' ? probeA.promise : probeB.promise,
      ),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, ModelProvidersCard, {
      nodeKey: 'node-1',
      summary: sampleSummary,
      focused: false,
      openCreateSignal: 0,
      onConfigMutated: vi.fn(),
      onRetryLoad: vi.fn(),
    });

    const findAllTestBtns = () => {
      const results: Array<React.ReactElement<Record<string, unknown>>> = [];
      const walk = (node: React.ReactNode) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        const el = node as React.ReactElement<Record<string, unknown>>;
        if (el.props?.['data-slot'] === 'provider-test-btn') {
          results.push(el);
        }
        walk(el.props?.children as React.ReactNode);
      };
      walk(harness.getTree());
      return results;
    };

    const [btnA, btnB] = findAllTestBtns();
    expect(btnA).toBeTruthy();
    expect(btnB).toBeTruthy();

    const pA = (btnA.props.onClick as () => Promise<void>)();
    const pB = (btnB.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(findAllTestBtns()[0]?.props.loading).toBe(true);
    expect(findAllTestBtns()[1]?.props.loading).toBe(true);

    // B 先回，A 后回：A 不能因为 B 递增 token 而卡死在 testing！
    probeB.resolve({ ok: true, latencyMs: '18', message: 'ok-b' });
    await pB;
    harness.rerender();
    expect(findAllTestBtns()[1]?.props.loading).toBe(false);
    expect(findAllTestBtns()[0]?.props.loading).toBe(true);

    probeA.resolve({ ok: true, latencyMs: '25', message: 'ok-a' });
    await pA;
    harness.rerender();
    expect(findAllTestBtns()[0]?.props.loading).toBe(false);

    harness.unmount();
  });

  it('BambooControlCard: concurrent chat toggle and thinking level updates settle without cross-slot stranding', async () => {
    const toggleDeferred = createDeferred<unknown>();
    const thinkingDeferred = createDeferred<GetConfigSummaryResponse__Output>();

    setVerdorClientForTests({
      updateHarnessConfig: vi.fn(() => toggleDeferred.promise),
      updateSettings: vi.fn(() => thinkingDeferred.promise),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, BambooControlCard, {
      nodeKey: 'node-1',
      summary: sampleSummary,
      focused: false,
      onConfigMutated: vi.fn(),
      onOpenAddProvider: vi.fn(),
    });

    const toggleSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'bamboo-chat-enabled-switch',
    );
    const thinkingControl = findElement(
      harness.getTree(),
      (el) => el.props.ariaLabel === '默认思考深度',
    );
    expect(toggleSwitch).toBeTruthy();
    expect(thinkingControl).toBeTruthy();

    const pToggle = (toggleSwitch!.props.onCheckedChange as (v: boolean) => Promise<void>)(false);
    const pThinking = (thinkingControl!.props.onChange as (v: string) => Promise<void>)('high');
    harness.rerender();

    expect(
      findElement(harness.getTree(), (el) => el.props.dataSlot === 'bamboo-chat-enabled-switch')?.props.disabled,
    ).toBe(true);
    expect(
      findElement(harness.getTree(), (el) => el.props.ariaLabel === '默认思考深度')?.props.disabled,
    ).toBe(true);

    thinkingDeferred.resolve(sampleSummary);
    await pThinking;
    toggleDeferred.resolve({});
    await pToggle;
    await flushMicrotasks();
    harness.rerender();

    expect(
      findElement(harness.getTree(), (el) => el.props.dataSlot === 'bamboo-chat-enabled-switch')?.props.disabled,
    ).toBe(false);
    expect(
      findElement(harness.getTree(), (el) => el.props.ariaLabel === '默认思考深度')?.props.disabled,
    ).toBe(false);

    harness.unmount();
  });
});

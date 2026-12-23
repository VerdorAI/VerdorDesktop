import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

// Node SSR 环境下直接读取最新 Zustand store 状态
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
  ModelConfigPopover,
  type ContinuationTargetSelection,
} from '@/features/composer/ModelConfigPopover';
import { ProviderBrandBadge } from '@/features/composer/ProviderSelectorPopover';
import {
  buildProviderCatalog,
  extractDraftCreateOptions,
  rememberDraftModelPreference,
  rememberModelSelection,
  rememberProviderSelection,
  restoreDraftModel,
  restoreDraftProvider,
  saveCachedProviderConfigOptions,
  type NamedProviderEntry,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { useConnectionStore } from '@/stores/connection.store';

const provider = { ...buildProviderCatalog([])[0]!, providerId: 'codex', displayName: 'Codex' };
const model: SessionConfigOption = {
  id: 'model', name: 'Model', category: 'model', kind: 'select', currentValue: 'x::M1',
  choices: ['M1', 'M2'].map((label) => ({ label, value: `x::${label}`, providerId: 'x' })),
};
const effort: SessionConfigOption = {
  id: 'effort', name: 'Effort', category: 'thought_level', kind: 'select', currentValue: 'medium',
  choices: ['Low', 'Medium', 'High', 'XHigh', 'Max', 'Ultra', 'Persistent'].map((label) => ({
    label, value: label.toLowerCase(),
  })),
};

afterEach(() => vi.unstubAllGlobals());

it('0051: uses the monochrome lobe Pi asset across picker and brand badges while keeping Bamboo native', () => {
  const badge = (id: string) => renderToStaticMarkup(<ProviderBrandBadge providerId={id} displayName={id} />);
  expect(decodeURIComponent(badge('pi'))).toMatch(/pi\.svg|<title>Pi<\/title>/);
  expect(badge('pi')).toContain('data-render-mode="mask"');
  expect(badge('pi')).toContain('background-color:currentColor');
  expect(badge('bamboo')).toContain('data-render-mode="native"');
});

// Node SSR 不挂载 Portal，直接检查弹层元素及其交互回调。
function visit(node: React.ReactNode, inspect: (props: Record<string, any>) => void) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Record<string, any>>(child)) return;
    inspect(child.props);
    visit(child.props.children, inspect);
  });
}

it('0052/0053: separates the read-only preview from the current model and effort', () => {
  const onChangeOption = vi.fn();
  const pi = { ...provider, providerId: 'pi', displayName: 'Pi', configOptions: [{
    ...model, currentValue: 'P1', choices: [{ label: 'P1', value: 'P1' }, { label: 'P2', value: 'P2' }],
  }] };
  let step = 0;
  function Probe() {
    const tree = ModelConfigPopover({
      mode: 'chat', provider, providers: [provider, pi], configOptions: [model, effort],
      defaultOpen: true, onChangeOption,
    });
    const slots = new Map<string, Record<string, any>[]>();
    visit(tree as React.ReactNode, (props) => {
      const key = props['data-slot'] ?? props.dataSlot;
      if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
    });
    const rows = slots.get('model-choice-row')!;
    const effortTrigger = slots.get('effort-cycle-trigger')?.[0];
    const effortPanel = slots.get('effort-choices-panel')?.[0];
    const rail = slots.get('provider-option')!;
    if (step === 0) {
      expect(rows.map((row) => row['data-selected'])).toEqual(['true', 'false']);
      expect(effortTrigger).toBeUndefined();
      expect(effortPanel).toBeDefined();
      expect(effortPanel!.value).toBe('medium');
      expect(effortPanel!.activeIndicatorClassName).toContain('bg-primary');
      expect(effortPanel!.options).toHaveLength(7);
      expect(effortPanel!.options[6]!.label).toBe('Persistent');
      expect(effortPanel!.itemClassName ?? '').not.toMatch(/truncate|flex-1/);
      rail.find((p) => p['data-provider-id'] === 'pi')!.onClick();
    } else if (step === 1) {
      expect(slots.has('provider-readonly-card')).toBe(true);
      expect(effortPanel).toBeUndefined();
      expect(rows.every((row) => row.disabled && row['data-selected'] === 'false')).toBe(true);
      const ids: string[] = [];
      visit(rows[1]!.children, (props) => { if (props.modelId) ids.push(props.modelId); });
      expect(ids).toEqual(['P2']);
      rows[1]!.onClick();
      rail.find((p) => p['data-provider-id'] === 'codex')!.onClick();
    } else {
      expect(rows.map((row) => row['data-selected'])).toEqual(['true', 'false']);
      expect(effortPanel).toBeDefined();
    }
    step++;
    return null;
  }
  renderToStaticMarkup(<Probe />);
  expect(step).toBe(3);
  expect(onChangeOption).not.toHaveBeenCalled();
});

it('always expands full-width effort group and routes overflow models into a submenu without growing main list', () => {
  const onChangeOption = vi.fn();
  const manyModels: SessionConfigOption = {
    id: 'model',
    name: 'Model',
    category: 'model',
    kind: 'select',
    currentValue: 'x::M1',
    choices: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'].map((label) => ({
      label,
      value: `x::${label}`,
      providerId: 'x',
    })),
  };
  const standardEffort: SessionConfigOption = {
    id: 'effort',
    name: 'Effort',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'high',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'max', label: 'Max' },
    ],
  };

  let step = 0;
  function Probe() {
    const tree = ModelConfigPopover({
      mode: 'chat',
      provider,
      providers: [provider],
      configOptions: [manyModels, standardEffort],
      defaultOpen: true,
      onChangeOption,
    });
    const slots = new Map<string, Record<string, any>[]>();
    visit(tree as React.ReactNode, (props) => {
      const key = props['data-slot'] ?? props.dataSlot;
      if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
    });

    if (step === 0) {
      const layout = slots.get('model-config-layout')?.[0];
      expect(layout?.className).toContain('h-[min(420px,calc(100vh-120px))]');

      // Effort 不可折叠，常驻全宽适中高度分段按钮组（h-7 / 28px）
      expect(slots.get('effort-cycle-trigger')).toBeUndefined();
      const effortPanel = slots.get('effort-choices-panel')?.[0];
      expect(effortPanel).toBeDefined();
      expect(effortPanel!.className).toContain('w-full');
      expect(effortPanel!.itemClassName).toContain('h-7');
      expect(effortPanel!.itemClassName).toContain('flex-1');
      expect(effortPanel!.options.map((o: { label: string }) => o.label)).toEqual([
        'Low',
        'Medium',
        'High',
        'Max',
      ]);

      // 主列表仅保留 4 项主力模型，剩余 2 项放入「更多模型」二级菜单
      const allRows = slots.get('model-choice-row') ?? [];
      const mainRows = allRows.filter((row) => !row['data-in-submenu']);
      const submenuRows = allRows.filter((row) => row['data-in-submenu'] === 'true');
      expect(mainRows).toHaveLength(4);
      expect(submenuRows).toHaveLength(2);
      expect(slots.get('model-config-more-models-btn')).toHaveLength(1);
      expect(slots.get('model-config-more-submenu')).toHaveLength(1);

      // 点击二级菜单中的第 1 项（M5）应触发单项局部补丁
      submenuRows[0]!.onClick();
    }
    step += 1;
    return null;
  }

  renderToStaticMarkup(<Probe />);
  expect(onChangeOption).toHaveBeenCalledTimes(1);
  expect(onChangeOption).toHaveBeenCalledWith({
    providerId: 'codex',
    optionId: 'model',
    category: 'model',
    value: 'x::M5',
    modelProvider: 'x',
  });
});

it('0057: restores the last explicit choice for the next draft and its create payload only if available', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key), setItem: data.set.bind(data) });
  const select = (value: string) => rememberModelSelection({
    providerId: 'codex', category: 'model', optionId: 'model', value,
  });
  select('x::M2');
  saveCachedProviderConfigOptions('codex', [model]);
  const draft = restoreDraftModel('codex', [model]);
  expect(extractDraftCreateOptions(draft)).toMatchObject({ modelProvider: 'x', modelId: 'M2' });
  expect(model.currentValue).toBe('x::M1');
  expect(restoreDraftModel('pi', [model])[0]).toBe(model);
  const removed = { ...model, choices: model.choices!.slice(0, 1) };
  expect(restoreDraftModel('codex', [removed])[0]).toBe(removed);
  select('x::M1');
  expect(restoreDraftModel('codex', draft)[0]!.currentValue).toBe('x::M1');
});

it('0050: selects target model for cross-provider continuation without mutating session config or preferences', () => {
  const onChangeOption = vi.fn();
  const onSelectContinuationTarget = vi.fn<(target: ContinuationTargetSelection) => void>();
  const storageSet = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: storageSet });

  const pi: NamedProviderEntry = {
    ...provider,
    providerId: 'pi',
    displayName: 'Pi',
    configOptions: [
      {
        ...model,
        currentValue: 'anthropic::claude-sonnet-4',
        choices: [
          { label: 'Claude Sonnet 4', value: 'anthropic::claude-sonnet-4', providerId: 'anthropic' },
          { label: 'Claude Opus 4', value: 'anthropic::claude-opus-4', providerId: 'anthropic' },
        ],
      },
    ],
  };

  let step = 0;
  function Probe() {
    const tree = ModelConfigPopover({
      mode: 'chat',
      sessionId: 'sess-cont-1',
      provider,
      providers: [provider, pi],
      configOptions: [model, effort],
      defaultOpen: true,
      continuationEnabled: true,
      onChangeOption,
      onSelectContinuationTarget,
    });
    const slots = new Map<string, Record<string, any>[]>();
    visit(tree as React.ReactNode, (props) => {
      const key = props['data-slot'];
      if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
    });
    if (step === 0) {
      const rail = slots.get('provider-option')!;
      rail.find((p) => p['data-provider-id'] === 'pi')!.onClick();
    } else if (step === 1) {
      expect(slots.has('provider-continuation-card')).toBe(true);
      const rows = slots.get('model-choice-row')!;
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => !r.disabled && r['data-continuation-selectable'] === 'true')).toBe(true);
      rows[0]!.onClick();
    }
    step += 1;
    return null;
  }

  renderToStaticMarkup(<Probe />);
  expect(onSelectContinuationTarget).toHaveBeenCalledTimes(1);
  expect(onSelectContinuationTarget).toHaveBeenCalledWith({
    provider: pi,
    modelValue: 'anthropic::claude-sonnet-4',
    modelLabel: 'Claude Sonnet 4',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4',
  });
  expect(onChangeOption).not.toHaveBeenCalled();
  expect(storageSet).not.toHaveBeenCalled();
});

it('0050: falls back to BUG 0053 read-only preview when target driver disables continuation', () => {
  const onChangeOption = vi.fn();
  const onSelectContinuationTarget = vi.fn();
  const unsupportedTarget = {
    ...provider,
    providerId: 'custom-acp',
    displayName: '自定义助手',
    capabilities: {
      ...provider.capabilities,
      supportsCrossProviderContinuation: false,
    },
    configOptions: [
      {
        ...model,
        currentValue: 'm-1',
        choices: [{ label: 'M-1', value: 'm-1' }],
      },
    ],
  } as NamedProviderEntry;

  let step = 0;
  function Probe() {
    const tree = ModelConfigPopover({
      mode: 'chat',
      sessionId: 'sess-cont-2',
      provider,
      providers: [provider, unsupportedTarget],
      configOptions: [model],
      defaultOpen: true,
      continuationEnabled: true,
      onChangeOption,
      onSelectContinuationTarget,
    });
    const slots = new Map<string, Record<string, any>[]>();
    visit(tree as React.ReactNode, (props) => {
      const key = props['data-slot'];
      if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
    });
    if (step === 0) {
      slots.get('provider-option')!.find((p) => p['data-provider-id'] === 'custom-acp')!.onClick();
    } else if (step === 1) {
      expect(slots.has('provider-readonly-card')).toBe(true);
      const rows = slots.get('model-choice-row')!;
      expect(rows[0]!.disabled).toBe(true);
      rows[0]!.onClick();
    }
    step += 1;
    return null;
  }

  renderToStaticMarkup(<Probe />);
  expect(onSelectContinuationTarget).not.toHaveBeenCalled();
  expect(onChangeOption).not.toHaveBeenCalled();
});

it('0050: shows exact preview status copy for auth_required, loading, and retry states', () => {
  const prevConn = useConnectionStore.getState();
  useConnectionStore.setState({
    connection: { ...prevConn.connection, status: 'connected' },
  });
  try {
    const authPi: NamedProviderEntry = {
      ...provider,
      providerId: 'pi-auth',
      displayName: 'Pi 需登录',
      authStatus: 'auth_required',
      configOptions: [],
    };
    const loadingPi: NamedProviderEntry = {
      ...provider,
      providerId: 'pi-loading',
      displayName: 'Pi',
      authStatus: 'ready',
      configOptions: [],
    };

    const collectedTexts: string[] = [];
    const extractText = (node: React.ReactNode): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(extractText).join('');
      if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
        return extractText(node.props.children);
      }
      return '';
    };

    let step = 0;
    function Probe() {
      const tree = ModelConfigPopover({
        mode: 'chat',
        provider,
        providers: [provider, authPi, loadingPi],
        configOptions: [model],
        defaultOpen: true,
        continuationEnabled: true,
      });
      const slots = new Map<string, Record<string, any>[]>();
      visit(tree as React.ReactNode, (props) => {
        const key = props['data-slot'];
        if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
      });
      const statusEl = slots.get('preview-catalog-status')?.[0];
      if (statusEl) {
        collectedTexts.push(extractText(statusEl.children));
      }
      const rail = slots.get('provider-option')!;
      if (step === 0) {
        rail.find((p) => p['data-provider-id'] === 'pi-auth')!.onClick();
      } else if (step === 1) {
        rail.find((p) => p['data-provider-id'] === 'pi-loading')!.onClick();
      }
      step += 1;
      return null;
    }

    renderToStaticMarkup(<Probe />);
    expect(collectedTexts).toEqual(['登录后查看模型', '正在获取 Pi 的模型…']);

    // 断连无目录时展示「暂时无法获取模型 · 重试」
    useConnectionStore.setState({
      connection: { ...prevConn.connection, status: 'disconnected' },
    });
    const retryTexts: string[] = [];
    let retryStep = 0;
    function RetryProbe() {
      const tree = ModelConfigPopover({
        mode: 'chat',
        provider,
        providers: [provider, loadingPi],
        configOptions: [model],
        defaultOpen: true,
        continuationEnabled: true,
      });
      const slots = new Map<string, Record<string, any>[]>();
      visit(tree as React.ReactNode, (props) => {
        const key = props['data-slot'];
        if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
      });
      const statusEl = slots.get('preview-catalog-status')?.[0];
      if (statusEl) retryTexts.push(extractText(statusEl.children));
      if (retryStep === 0) {
        slots.get('provider-option')!.find((p) => p['data-provider-id'] === 'pi-loading')!.onClick();
      }
      retryStep += 1;
      return null;
    }
    renderToStaticMarkup(<RetryProbe />);
    expect(retryTexts).toContain('暂时无法获取模型 · 重试');
  } finally {
    useConnectionStore.setState(prevConn);
  }
});

it('0050: re-clicking current model clears pending continuation target without invoking onChangeOption', () => {
  const onChangeOption = vi.fn();
  const onCancelPendingContinuation = vi.fn();

  let step = 0;
  function Probe() {
    const tree = ModelConfigPopover({
      mode: 'chat',
      provider,
      providers: [provider],
      configOptions: [model],
      defaultOpen: true,
      continuationEnabled: true,
      pendingContinuationTarget: { providerId: 'pi', modelId: 'claude-sonnet' },
      onCancelPendingContinuation,
      onChangeOption,
    });
    const slots = new Map<string, Record<string, any>[]>();
    visit(tree as React.ReactNode, (props) => {
      const key = props['data-slot'];
      if (key) slots.set(key, [...(slots.get(key) ?? []), props]);
    });
    if (step === 0) {
      const rows = slots.get('model-choice-row')!;
      rows[0]!.onClick();
    }
    step += 1;
    return null;
  }

  renderToStaticMarkup(<Probe />);
  expect(onCancelPendingContinuation).toHaveBeenCalledTimes(1);
  expect(onChangeOption).not.toHaveBeenCalled();
});

it('0102: persists last provider & model per node, bridges bare vs composite ids, and unblocks settings default updates', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, val: string) => { data.set(key, val); },
    removeItem: (key: string) => { data.delete(key); },
  });

  const bamboo: NamedProviderEntry = { ...provider, providerId: 'bamboo', displayName: 'Bamboo', available: true, authStatus: 'ready' };
  const codex: NamedProviderEntry = { ...provider, providerId: 'codex', displayName: 'Codex', available: true, authStatus: 'ready' };
  const catalog = [bamboo, codex];

  // 1. 节点 A 选择 codex 的裸模型名 M2 -> 重挂欢迎页应恢复 codex 并匹配 composite 选项 x::M2
  rememberModelSelection({ providerId: 'Codex', category: 'model', optionId: 'model', value: 'M2' }, 'node-a');
  expect(restoreDraftProvider(catalog, bamboo, 'node-a')?.providerId).toBe('codex');
  const restoredCodex = restoreDraftModel('codex', [model], 'node-a');
  expect(extractDraftCreateOptions(restoredCodex)).toMatchObject({ modelProvider: 'x', modelId: 'M2' });

  // 2. 节点 B 切回 bamboo 的 M1 -> 节点隔离不覆盖节点 A 的模型偏好
  rememberDraftModelPreference('bamboo', 'x::M1', 'node-b');
  expect(restoreDraftProvider(catalog, codex, 'node-b')?.providerId).toBe('bamboo');
  expect(restoreDraftProvider(catalog, bamboo, 'node-a')?.providerId).toBe('codex');

  // 3. Bamboo 原先选择的模型失效/被设置页移除后，不强行锁死在旧值，而是回退当前目录默认模型
  rememberDraftModelPreference('bamboo', 'stale::removed-model', 'node-b', { rememberProvider: false });
  const bambooDraft = restoreDraftModel('bamboo', [model], 'node-b');
  expect(bambooDraft[0]!.currentValue).toBe('x::M1');

  // 4. 设置页更新 Bamboo 主力模型后立即同步新对话偏好
  rememberDraftModelPreference('bamboo', 'x::M2', 'node-b', { rememberProvider: false });
  expect(restoreDraftModel('bamboo', [model], 'node-b')[0]!.currentValue).toBe('x::M2');
  rememberProviderSelection('codex', 'node-b');
  expect(restoreDraftProvider(catalog, bamboo, 'node-b')?.providerId).toBe('codex');
});

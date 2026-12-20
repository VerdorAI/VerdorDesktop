/**
 * @vitest-environment node
 * `[Test]` Wave 3A：智能体引擎微标、深链直达下钻、Codex 原位写回与防遮蔽、
 * Claude/Pi 幽篁落盘、旧版 Daemon 降级与切节点防串写回归测试（`design/0069`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeHarnessInfo,
  normalizeHarnessThirdPartyModelsConfig,
  normalizeListModelRegistryOverviewResponse,
  type HarnessInfo__Output,
  type ModelCatalogCandidate__Output,
  type SaveHarnessThirdPartyModelsInput,
  type UpsertModelCatalogBindingInput,
} from '@shared/types/index';

const hookDriver = vi.hoisted(() => {
  let active = false;
  let states: unknown[] = [];
  let refs: Array<{ current: unknown }> = [];
  let effects: Array<{ deps?: unknown[]; cleanup?: () => void }> = [];
  let pending: Array<() => void> = [];
  let sIdx = 0, rIdx = 0, eIdx = 0;
  const diff = (a?: unknown[], b?: unknown[]) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  return {
    active: () => active,
    mount() { active = true; states = []; refs = []; effects = []; pending = []; },
    begin() { sIdx = rIdx = eIdx = 0; pending = []; },
    flush() { for (const fn of pending.splice(0)) fn(); },
    unmount() { for (const e of effects) e.cleanup?.(); active = false; },
    useState<T>(init: T | (() => T)): [T, (next: T | ((p: T) => T)) => void] {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => T)() : init;
      return [states[i] as T, (next) => { states[i] = typeof next === 'function' ? (next as (p: T) => T)(states[i] as T) : next; }];
    },
    useRef<T>(init: T): { current: T } { const i = rIdx++; return (refs[i] ??= { current: init }) as { current: T }; },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const i = eIdx++;
      const prev = effects[i];
      if (!prev || diff(prev.deps, deps)) {
        pending.push(() => {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps: deps ? [...deps] : undefined, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
        });
      }
    },
  };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const mod = {
    ...actual,
    useState: ((init: unknown) => (hookDriver.active() ? hookDriver.useState(init) : actual.useState(init))) as typeof actual.useState,
    useRef: ((init: unknown) => (hookDriver.active() ? hookDriver.useRef(init) : actual.useRef(init))) as typeof actual.useRef,
    useEffect: ((fn: () => void | (() => void), deps?: React.DependencyList) =>
      hookDriver.active() ? hookDriver.useEffect(fn, deps as unknown[] | undefined) : actual.useEffect(fn, deps)) as typeof actual.useEffect,
    useMemo: (<T,>(f: () => T, deps: React.DependencyList): T => (hookDriver.active() ? f() : actual.useMemo(f, deps))) as typeof actual.useMemo,
    useCallback: (<T extends (...a: never[]) => unknown>(fn: T, deps: React.DependencyList): T =>
      hookDriver.active() ? fn : actual.useCallback(fn, deps)) as typeof actual.useCallback,
    useSyncExternalStore: (<T,>(sub: (cb: () => void) => () => void, snap: () => T, srv?: () => T): T =>
      hookDriver.active() ? snap() : actual.useSyncExternalStore(sub, snap, srv)) as typeof actual.useSyncExternalStore,
  };
  return { ...mod, default: mod };
});

import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { SettingsNav } from '@/features/settings/SettingsNav';
import { SETTINGS_NAV_SECTIONS } from '@/features/settings/searchIndex';
import { AcpProviderCard } from '@/features/settings/components/AcpProviderCard';
import { AgentsEnginesSection } from '@/features/settings/sections/AgentsEnginesSection';
import {
  EngineThirdPartyModelsSection,
  deriveObservedEngineModels,
} from '@/features/settings/components/EngineThirdPartyModelsSection';
import {
  PiModelsContextSection,
  matchesPiFocusModelId,
  mergePiModelsWithOverview,
} from '@/features/settings/components/PiModelsContextSection';
import {
  resetModelRegistryOverviewCacheForTests,
  useModelRegistryOverview,
} from '@/features/settings/hooks/useModelRegistryOverview';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

type El = React.ReactElement<Record<string, unknown>>;
function findEl(node: React.ReactNode, pred: (el: El) => boolean): El | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findEl(item, pred);
      if (hit) return hit;
    }
    return null;
  }
  if (!React.isValidElement(node)) return null;
  const el = node as El;
  if (pred(el)) return el;
  for (const key of ['children', 'headerRight', 'trigger']) {
    const hit = findEl(el.props[key] as React.ReactNode, pred);
    if (hit) return hit;
  }
  return null;
}

function mountFn<P>(Comp: React.FC<P>, initialProps: P) {
  let props = initialProps;
  let tree: React.ReactNode = null;
  const rerender = (next?: P) => {
    if (next !== undefined) props = next;
    hookDriver.begin();
    tree = Comp(props) as React.ReactNode;
    hookDriver.flush();
    return tree;
  };
  hookDriver.mount();
  rerender();
  return { getTree: () => tree, rerender, unmount: () => hookDriver.unmount() };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

class MockClassClient {
  private readonly tag = 'bound';
  readonly saveCalls: SaveHarnessThirdPartyModelsInput[] = [];
  readonly upsertCalls: UpsertModelCatalogBindingInput[] = [];
  readonly deleteCalls: string[] = [];
  overview = normalizeListModelRegistryOverviewResponse({});
  thirdPartyImpl: (req: { providerId: string; accountId?: string }) => Promise<{
    config: ReturnType<typeof normalizeHarnessThirdPartyModelsConfig> | null;
  }> = async () => ({ config: null });

  private check() {
    if (this.tag !== 'bound') throw new Error('lost this binding');
  }
  async listModelRegistryOverview() { this.check(); return this.overview; }
  async getHarnessThirdPartyModels(req: { providerId: string; accountId?: string }) { this.check(); return this.thirdPartyImpl(req); }
  async saveHarnessThirdPartyModels(req: SaveHarnessThirdPartyModelsInput) {
    this.check();
    this.saveCalls.push(req);
    return {
      config: normalizeHarnessThirdPartyModelsConfig({
        provider_id: req.providerId,
        account_id: req.accountId || 'default',
        supported: true,
        config_path: '/Users/dev/.codex/config.toml',
        config_exists: true,
        models: (req.models ?? []).map((m) => ({
          model_id: m.modelId,
          display_name: m.displayName || m.modelId,
          provider_id: m.providerId || '',
          context_window: String(m.contextWindow ?? 0),
          effective_context_window: String(m.contextWindow ?? 0),
          match_source: Number(m.contextWindow ?? 0) > 0 ? 'native_codex' : '',
        })),
      }),
    };
  }
  async upsertModelCatalogBinding(req: UpsertModelCatalogBindingInput) { this.check(); this.upsertCalls.push(req); return { binding: null }; }
  async deleteModelCatalogBinding(req: { bindingId: string }) { this.check(); this.deleteCalls.push(req.bindingId); return { deleted: true }; }
  async getConfigSummary() { return { harnesses: [], customAcpProviders: [], providers: [] }; }
  async listHarnessAccounts() { return { providerId: 'codex', defaultAccountId: 'default', accounts: [] }; }
}

const makeHarness = (id: string, kind: HarnessInfo__Output['kind'], displayName: string) =>
  normalizeHarnessInfo({ id, kind, displayName, available: true, hasSystemBinary: true, installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED', authState: 'HARNESS_AUTH_STATE_AUTHENTICATED' });

const DEEPSEEK: ModelCatalogCandidate__Output = {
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

let client: MockClassClient;

beforeEach(() => {
  resetModelRegistryOverviewCacheForTests();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
  client = new MockClassClient();
  setVerdorClientForTests(client as unknown as Parameters<typeof setVerdorClientForTests>[0]);
});

afterEach(() => {
  hookDriver.unmount();
  resetModelRegistryOverviewCacheForTests();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('Wave 3A · 智能体引擎微标、深链直达与四引擎上下文映射闭环', () => {
  it('SettingsNav 保持 14 项并展示外部引擎未识别微标，AcpProviderCard 按需展示琥珀微标', async () => {
    expect(SETTINGS_NAV_SECTIONS).toHaveLength(14);
    client.overview = normalizeListModelRegistryOverviewResponse({
      unregistered: [
        { model_id: 'grok-DeepSeekflash', scope_provider_id: 'codex', source_labels: ['Codex 本机配置'] },
        { model_id: 'my-claude-alias', scope_provider_id: 'claude_code', source_labels: ['近期会话'] },
        { model_id: 'bamboo-only', scope_provider_id: 'my-relay', source_labels: ['Bamboo'] },
      ],
    });
    const probe = mountFn(() => { useModelRegistryOverview('default'); return null; }, {});
    await flush();
    probe.unmount();

    const navHtml = renderToStaticMarkup(
      <SettingsNav activeSection="agents" onSelectSection={() => {}} searchQuery="" onSearchQueryChange={() => {}} />,
    );
    expect(navHtml).toContain('data-slot="settings-nav-agents-unmatched-badge"');
    expect(navHtml).toContain('待配 2');

    const cardWith = renderToStaticMarkup(
      <AcpProviderCard harness={makeHarness('codex', 'HARNESS_KIND_CODEX', 'Codex')} unmatchedModelCount={2} onOpenAuth={() => {}} onOpenDetail={() => {}} onMutated={() => {}} />,
    );
    expect(cardWith).toContain('acp-provider-unmatched-models-badge');
    expect(cardWith).toContain('2 个模型未识别上限');
    expect(renderToStaticMarkup(
      <AcpProviderCard harness={makeHarness('codex', 'HARNESS_KIND_CODEX', 'Codex')} unmatchedModelCount={0} onOpenAuth={() => {}} onOpenDetail={() => {}} onMutated={() => {}} />,
    )).not.toContain('acp-provider-unmatched-models-badge');
  });

  it('AgentsEnginesSection 解析 engine:<pid>::<mid>（含 claude_code）自动直达引擎详情页', () => {
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: {
        ...prev.connection,
        harnesses: [
          makeHarness('codex', 'HARNESS_KIND_CODEX', 'OpenAI Codex'),
          makeHarness('claude-code', 'HARNESS_KIND_CLAUDE_CODE', 'Claude Code'),
          makeHarness('pi', 'HARNESS_KIND_PI', 'Pi'),
        ],
      },
    }));
    expect(renderToStaticMarkup(<AgentsEnginesSection focusRowId="engine:codex::grok-DeepSeekflash" />)).toContain('data-engine-id="codex"');
    expect(renderToStaticMarkup(<AgentsEnginesSection focusRowId="engine:claude_code::alias" />)).toContain('data-engine-id="claude-code"');
    const piHtml = renderToStaticMarkup(<AgentsEnginesSection focusRowId="engine:pi::relay/grok-DeepSeekflash" />);
    expect(piHtml).toContain('data-engine-id="pi"');
    expect(piHtml).toContain('pi-models-context-section');
  });

  it('Codex 手填上限随保存并同步写回 config.toml；选标准映射触发防遮蔽清零与温和提示', async () => {
    client.thirdPartyImpl = async () => ({
      config: normalizeHarnessThirdPartyModelsConfig({
        provider_id: 'codex', account_id: 'default', supported: true, config_path: '/Users/dev/.codex/config.toml', config_exists: true,
        models: [
          { model_id: 'grok-DeepSeekflash', provider_id: 'relay', context_window: '0', effective_context_window: '0' },
          { model_id: 'custom-codex', provider_id: 'relay', context_window: '65536', effective_context_window: '65536', match_source: 'native_codex' },
        ],
      }),
    });
    const m = mountFn(EngineThirdPartyModelsSection, {
      providerId: 'codex', displayName: 'Codex', accounts: [], defaultAccountId: 'default', focusModelId: 'grok-DeepSeekflash', onMutated: vi.fn(),
    });
    await flush();
    m.rerender();

    expect(findEl(m.getTree(), (e) => e.props['data-settings-row-id'] === 'engine:codex::grok-DeepSeekflash')).not.toBeNull();
    (findEl(m.getTree(), (e) => e.props['data-slot'] === 'codex-model-manual-btn-grok-DeepSeekflash')!.props.onClick as () => void)();
    m.rerender();
    const editor = findEl(m.getTree(), (e) => typeof e.props.onConfirm === 'function' && typeof e.props.saveModeHint === 'string')!;
    expect(String(editor.props.saveModeHint)).toContain('config.toml');
    (editor.props.onConfirm as (n: number) => void)(131072);
    m.rerender();
    expect(client.upsertCalls).toHaveLength(0);

    await (findEl(m.getTree(), (e) => e.props['data-slot'] === 'engine-third-party-save-btn')!.props.onClick as () => Promise<void>)();
    await flush();
    m.rerender();
    expect(client.saveCalls[0]?.models?.find((x) => x.modelId === 'grok-DeepSeekflash')?.contextWindow).toBe(131072);

    const pop = findEl(m.getTree(), (e) => e.props.modelId === 'custom-codex' && typeof e.props.onSelectCandidate === 'function')!;
    await (pop.props.onSelectCandidate as (c: ModelCatalogCandidate__Output) => Promise<void>)(DEEPSEEK);
    await flush();
    m.rerender();
    expect(client.upsertCalls[0]).toMatchObject({ scopeProviderId: 'codex', accountId: '', modelId: 'custom-codex', catalogRef: 'deepseek/deepseek-chat', contextWindow: 0 });
    expect(findEl(m.getTree(), (e) => e.props['data-slot'] === 'codex-context-shadow-hint')).not.toBeNull();
  });

  it('Claude Code 合并近期会话模型、手填上限与清除关联均走幽篁绑定且不写原生文件', async () => {
    client.overview = normalizeListModelRegistryOverviewResponse({
      unregistered: [{ model_id: 'grok-DeepSeekflash', scope_provider_id: 'claude-code', source_labels: ['近期会话'] }],
      registered: [{ binding_id: 'bnd_claude_1', scope_provider_id: 'claude-code', account_id: '', model_id: 'claude-x', catalog_ref: 'deepseek/deepseek-chat' }],
    });
    client.thirdPartyImpl = async () => ({
      config: normalizeHarnessThirdPartyModelsConfig({
        provider_id: 'claude-code', account_id: 'default', supported: true, config_path: '/Users/dev/.claude/settings.json', config_exists: true,
        models: [{ model_id: 'claude-x', provider_id: 'anthropic', catalog_ref: 'deepseek/deepseek-chat', match_source: 'catalog_ref', effective_context_window: '131072' }],
      }),
    });
    expect(deriveObservedEngineModels('claude-code', 'default', [{ modelId: 'claude-x' }], client.overview.unregistered, client.overview.registered).map((o) => o.modelId)).toEqual(['grok-DeepSeekflash']);

    const m = mountFn(EngineThirdPartyModelsSection, {
      providerId: 'claude-code', displayName: 'Claude Code', accounts: [], defaultAccountId: 'default', onMutated: vi.fn(),
    });
    await flush();
    m.rerender();

    (findEl(m.getTree(), (e) => e.props['data-slot'] === 'claude-code-observed-manual-btn-grok-DeepSeekflash')!.props.onClick as () => void)();
    m.rerender();
    await (findEl(m.getTree(), (e) => typeof e.props.onConfirm === 'function')!.props.onConfirm as (n: number) => Promise<void>)(200000);
    await flush();
    expect(client.saveCalls).toHaveLength(0);
    expect(client.upsertCalls[0]).toMatchObject({ scopeProviderId: 'claude-code', accountId: '', modelId: 'grok-DeepSeekflash', catalogRef: '', contextWindow: 200000 });

    const pop = findEl(m.getTree(), (e) => e.props.modelId === 'claude-x' && typeof e.props.onClearBinding === 'function')!;
    await (pop.props.onClearBinding as () => Promise<void>)();
    await flush();
    expect(client.deleteCalls).toEqual(['bnd_claude_1']);
  });

  it('Pi 只读模型区块支持扫描去重、深链匹配、幽篁落盘、UNIMPLEMENTED 降级与切节点防串写', async () => {
    expect(matchesPiFocusModelId({ modelId: 'grok-DeepSeekflash', subProviderId: 'relay' }, 'relay/grok-DeepSeekflash')).toBe(true);
    const merged = mergePiModelsWithOverview(
      normalizeHarnessThirdPartyModelsConfig({ provider_id: 'pi', supported: true, read_only: true, models: [{ model_id: 'grok-DeepSeekflash', provider_id: 'relay' }] }),
      [{ modelId: 'relay/grok-DeepSeekflash', scopeProviderId: 'pi', accountId: '', sourceLabels: ['近期会话'], recommended: [], lastSeenUnixMs: '1' }],
      [],
    );
    expect(merged.nativeItems).toHaveLength(1);
    expect(merged.observedItems).toHaveLength(0);

    let resolveNodeA!: (v: { config: ReturnType<typeof normalizeHarnessThirdPartyModelsConfig> | null }) => void;
    useConnectionStore.setState({ activeNodeId: 'node-a' });
    client.thirdPartyImpl = () => new Promise((r) => { resolveNodeA = r; });
    const m = mountFn(PiModelsContextSection, { focusModelId: null, onMutated: vi.fn() });
    await flush();

    useConnectionStore.setState({ activeNodeId: 'node-b' });
    client.thirdPartyImpl = async () => { throw Object.assign(new Error('UNIMPLEMENTED'), { code: 'unimplemented' }); };
    m.rerender();
    await flush();
    m.rerender();

    resolveNodeA({ config: normalizeHarnessThirdPartyModelsConfig({ provider_id: 'pi', supported: true, read_only: true, models: [{ model_id: 'stale-a', provider_id: 'relay' }] }) });
    await flush();
    m.rerender();
    expect(findEl(m.getTree(), (e) => e.props['data-slot'] === 'pi-models-unsupported')).not.toBeNull();
    expect(findEl(m.getTree(), (e) => e.props['data-slot'] === 'pi-model-item-stale-a')).toBeNull();

    useConnectionStore.setState({ activeNodeId: 'node-c' });
    client.thirdPartyImpl = async () => ({
      config: normalizeHarnessThirdPartyModelsConfig({ provider_id: 'pi', supported: true, read_only: true, config_path: '/Users/dev/.pi/agent/models.json', config_exists: true, models: [{ model_id: 'grok-DeepSeekflash', provider_id: 'relay' }] }),
    });
    m.rerender();
    await flush();
    m.rerender();

    const pop = findEl(m.getTree(), (e) => e.props.modelId === 'grok-DeepSeekflash' && typeof e.props.onSelectCandidate === 'function')!;
    await (pop.props.onSelectCandidate as (c: ModelCatalogCandidate__Output) => Promise<void>)(DEEPSEEK);
    await flush();
    expect(client.upsertCalls.at(-1)).toMatchObject({ scopeProviderId: 'pi', accountId: '', modelId: 'grok-DeepSeekflash', catalogRef: 'deepseek/deepseek-chat', contextWindow: 0 });
    expect(client.saveCalls).toHaveLength(0);
  });
});

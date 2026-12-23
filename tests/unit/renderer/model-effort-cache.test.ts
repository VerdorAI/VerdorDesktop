import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSessionConfigOptions } from '@shared/types/session';
import type { ResolvedModelMetadata__Output } from '@shared/types/index';
import {
  applyPartialConfigOptionChange,
  enrichConfigOptionsWithResolvedMetadata,
  formatEffortTriggerLabel,
  formatModelTriggerSummary,
  loadCachedProviderConfigOptions,
  lookupCachedModelEffortSpec,
  protoConfigOptionsToSessionConfigOptions,
  recordModelEffortCacheFromOptions,
  rememberModelEffortPreference,
  resolveEffectiveEffortOption,
  saveCachedProviderConfigOptions,
  syncEffortOptionForActiveModel,
  type ModelEffortCacheScope,
  type NamedProviderEntry,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import { buildScopedModelCacheKey } from '@/features/composer/useModelMetadataCatalog';

vi.mock('@base-ui/react/popover', () => ({
  Popover: {
    Root: ({
      children,
      defaultOpen,
    }: {
      children?: React.ReactNode;
      defaultOpen?: boolean;
    }) =>
      React.createElement(
        'div',
        { 'data-popover-open': defaultOpen ? 'true' : 'false' },
        children,
      ),
    Trigger: ({
      children,
      render: _render,
      ...rest
    }: { children?: React.ReactNode; render?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('button', rest, children),
    Portal: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Positioner: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Popup: ({
      children,
      ...rest
    }: { children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('div', rest, children),
  },
}));

const ANTIGRAVITY_SCOPE: ModelEffortCacheScope = {
  nodeKey: 'local-node',
  providerId: 'antigravity',
  accountId: 'default',
};

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
}

function buildAntigravityWarmedProtoRaw() {
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      kind: 'select',
      current_value: 'gemini-4-neon',
      choices: [
        {
          value: 'gemini-4-neon',
          label: 'Gemini Neon',
          default_effort: 'high',
          effort_probed: true,
          effort_choices: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
            { value: 'xhigh', label: 'Extra' },
          ],
        },
        {
          value: 'gemini-4-carbon',
          label: 'Gemini Carbon',
          default_effort: 'high',
          effort_probed: true,
          effort_choices: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
        },
        {
          value: 'gemini-helium',
          label: 'Gemini Helium',
          default_effort: 'high',
          effort_probed: true,
          effort_choices: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
            { value: 'xhigh', label: 'Extra' },
          ],
        },
        {
          value: 'gemini-pro-orchestrator-neon',
          label: 'Orchestrator (Neon)',
          effort_probed: true,
          effort_choices: [],
        },
        {
          value: 'claude-opus-5-5',
          label: 'Claude Opus 5.5',
          default_effort: 'medium',
          effort_probed: true,
          effort_choices: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
        },
      ],
    },
    {
      id: 'thought_level',
      name: 'Thinking depth',
      category: 'thought_level',
      kind: 'select',
      current_value: 'high',
      choices: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
        { value: 'xhigh', label: 'Extra' },
      ],
    },
  ];
}

describe('Per-model effort cache & Harness label fidelity', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  afterEach(() => {
    globalThis.localStorage?.clear();
  });

  it('preserves Antigravity Extra label instead of rewriting xhigh to Max, while keeping Pi XHigh and Max distinct', () => {
    expect(formatEffortTriggerLabel('xhigh', 'Extra')).toBe('Extra');
    expect(formatEffortTriggerLabel('xhigh', '极高 (XHigh)')).toBe('XHigh');
    expect(formatEffortTriggerLabel('xhigh', 'Extra High')).toBe('XHigh');
    expect(formatEffortTriggerLabel('max', '最大 (Max)')).toBe('Max');

    const normalized = normalizeSessionConfigOptions(buildAntigravityWarmedProtoRaw());
    const options = protoConfigOptionsToSessionConfigOptions(normalized);
    const withExtra = applyPartialConfigOptionChange(options, 'thought_level', 'xhigh');

    expect(formatModelTriggerSummary(withExtra)).toEqual({
      model: 'Gemini Neon',
      meta: 'Extra',
      fast: false,
      hydrated: true,
    });
  });

  it('switches real effort choices per model on Welcome, clamps Neon->Carbon, restores Neon Extra, and hides Orchestrator effort', () => {
    const normalized = normalizeSessionConfigOptions(buildAntigravityWarmedProtoRaw());
    const warmed = protoConfigOptionsToSessionConfigOptions(normalized);
    recordModelEffortCacheFromOptions(warmed, ANTIGRAVITY_SCOPE);

    // 1. 在 Neon 上选中 Extra (`xhigh`) 并记录该模型的偏好。
    let current = applyPartialConfigOptionChange(warmed, 'thought_level', 'xhigh');
    rememberModelEffortPreference(ANTIGRAVITY_SCOPE, 'gemini-4-neon', 'xhigh');
    expect(formatModelTriggerSummary(current).meta).toBe('Extra');

    // 2. 切到 Carbon：立刻切换为 [Low, Medium, High]，并将不合法的 xhigh 夹取为 high。
    current = syncEffortOptionForActiveModel(
      applyPartialConfigOptionChange(current, 'model', 'gemini-4-carbon'),
      ANTIGRAVITY_SCOPE,
    );
    const carbonEff = current.find((o) => o.category === 'thought_level');
    expect(carbonEff?.choices?.map((c) => c.value)).toEqual(['low', 'medium', 'high']);
    expect(carbonEff?.currentValue).toBe('high');

    // 3. 切回 Neon：重新恢复 [Low, Medium, High, Extra] 以及用户的 Extra (`xhigh`) 偏好。
    current = syncEffortOptionForActiveModel(
      applyPartialConfigOptionChange(current, 'model', 'gemini-4-neon'),
      ANTIGRAVITY_SCOPE,
    );
    const neonEff = current.find((o) => o.category === 'thought_level');
    expect(neonEff?.choices?.map((c) => `${c.value}:${c.label}`)).toEqual([
      'low:Low',
      'medium:Medium',
      'high:High',
      'xhigh:Extra',
    ]);
    expect(neonEff?.currentValue).toBe('xhigh');

    // 4. 切到 Orchestrator (Neon)：无可用思考深度，移除 thought_level 隐藏底栏。
    current = syncEffortOptionForActiveModel(
      applyPartialConfigOptionChange(current, 'model', 'gemini-pro-orchestrator-neon'),
      ANTIGRAVITY_SCOPE,
    );
    expect(current.find((o) => o.category === 'thought_level')).toBeUndefined();
    expect(formatModelTriggerSummary(current).meta).toBe('');

    // 5. 从 Orchestrator 切到 Gemini Helium：重新插回 thought_level，带真实 Extra 档位。
    current = syncEffortOptionForActiveModel(
      applyPartialConfigOptionChange(current, 'model', 'gemini-helium'),
      ANTIGRAVITY_SCOPE,
    );
    const heliumEff = current.find((o) => o.category === 'thought_level');
    expect(heliumEff?.choices?.map((c) => `${c.value}:${c.label}`)).toEqual([
      'low:Low',
      'medium:Medium',
      'high:High',
      'xhigh:Extra',
    ]);
    expect(heliumEff?.currentValue).toBe('high');
  });

  it('does not clobber Neon Extra cache when a chat session on Carbon saves its snapshot', () => {
    const normalized = normalizeSessionConfigOptions(buildAntigravityWarmedProtoRaw());
    const warmed = protoConfigOptionsToSessionConfigOptions(normalized);
    recordModelEffortCacheFromOptions(warmed, ANTIGRAVITY_SCOPE);
    saveCachedProviderConfigOptions('antigravity', warmed);

    // 模拟已建会的 Carbon 对话快照（model choice 上无 effortProbed，顶层 thought_level 仅含 Carbon 三档）。
    const carbonChatSnapshot: SessionConfigOption[] = [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        kind: 'select',
        currentValue: 'gemini-4-carbon',
        choices: [
          { value: 'gemini-4-neon', label: 'Gemini Neon' },
          { value: 'gemini-4-carbon', label: 'Gemini Carbon' },
        ],
      },
      {
        id: 'thought_level',
        name: 'Thinking depth',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'medium',
        choices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
    ];

    recordModelEffortCacheFromOptions(carbonChatSnapshot, ANTIGRAVITY_SCOPE);
    saveCachedProviderConfigOptions('antigravity', carbonChatSnapshot);

    // 模型级缓存中 Neon 仍完整保留 4 档（含 Extra）。
    const neonCached = lookupCachedModelEffortSpec(ANTIGRAVITY_SCOPE, 'gemini-4-neon');
    expect(neonCached?.probed).toBe(true);
    expect(neonCached?.choices.map((c) => `${c.value}:${c.label}`)).toEqual([
      'low:Low',
      'medium:Medium',
      'high:High',
      'xhigh:Extra',
    ]);

    // Provider 快照中 Neon 的 effortChoices 也未被 Carbon 会话抹除。
    const providerSnap = loadCachedProviderConfigOptions().antigravity ?? [];
    const neonInSnap = providerSnap
      .find((o) => o.category === 'model')
      ?.choices?.find((c) => c.value === 'gemini-4-neon');
    expect(neonInSnap?.effortProbed).toBe(true);
    expect(neonInSnap?.effortChoices?.map((c) => c.value)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ]);
  });

  it('prevents models.dev catalog metadata from overriding Harness-probed efforts on Helium and Opus 5.5', () => {
    const normalized = normalizeSessionConfigOptions(buildAntigravityWarmedProtoRaw());
    let options = protoConfigOptionsToSessionConfigOptions(normalized);
    options = syncEffortOptionForActiveModel(
      applyPartialConfigOptionChange(options, 'model', 'gemini-helium'),
      ANTIGRAVITY_SCOPE,
    );

    const resolvedByKey = new Map<string, ResolvedModelMetadata__Output>();
    resolvedByKey.set(
      buildScopedModelCacheKey('antigravity', 'gemini-helium', 'default'),
      {
        queryProviderId: 'antigravity',
        queryModelId: 'gemini-helium',
        matched: true,
        matchedProvider: 'google',
        matchSource: 'catalog_auto',
        catalogRef: 'google/gemini-helium',
        candidates: [],
        model: {
          id: 'gemini-helium',
          name: 'Gemini Helium',
          contextWindow: '524288',
          maxTokens: '65536',
          inputLimit: '0',
          reasoning: true,
          reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
          attachment: true,
          toolCall: true,
          structuredOutput: true,
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
          canonicalId: 'google/gemini-helium',
          matchSource: 'catalog_auto',
          catalogRef: 'google/gemini-helium',
        },
      } as unknown as ResolvedModelMetadata__Output,
    );

    const enriched = enrichConfigOptionsWithResolvedMetadata(
      options,
      resolvedByKey,
      'antigravity',
      'default',
    );
    const heliumChoice = enriched
      .find((o) => o.category === 'model')
      ?.choices?.find((c) => c.value === 'gemini-helium');
    expect(heliumChoice?.reasoningEfforts).toEqual(['low', 'medium', 'high', 'xhigh']);
    const eff = resolveEffectiveEffortOption(enriched);
    expect(eff?.choices?.map((c) => `${c.value}:${c.label}`)).toEqual([
      'low:Low',
      'medium:Medium',
      'high:High',
      'xhigh:Extra',
    ]);
  });

  it('renders Extra (never Max) in ModelConfigPopover segmented buttons and trigger pill for Antigravity', () => {
    const normalized = normalizeSessionConfigOptions(buildAntigravityWarmedProtoRaw());
    const options = applyPartialConfigOptionChange(
      protoConfigOptionsToSessionConfigOptions(normalized),
      'thought_level',
      'xhigh',
    );

    const antigravityProvider: NamedProviderEntry = {
      providerId: 'antigravity',
      displayName: 'Google Antigravity',
      transportLabel: 'acp',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      available: true,
      authStatus: 'ready',
      usesCoreModelCatalog: false,
      summary: 'Antigravity',
      capabilities: {
        supportsDynamicConfig: true,
        supportsPlan: false,
        supportsElicitation: false,
        supportsMultimodalImage: true,
        supportsSlashCommands: true,
        supportsSteer: false,
        supportsFollowUp: false,
        supportsCheckpointUndo: false,
        supportsSessionResume: true,
        supportsStreaming: true,
        supportsToolApproval: true,
        supportsModelCatalog: false,
        supportsSkillIsolation: false,
        supportsMcpOverride: false,
      },
      configOptions: options,
    };

    const html = renderToStaticMarkup(
      React.createElement(ModelConfigPopover, {
        mode: 'welcome',
        provider: antigravityProvider,
        providers: [antigravityProvider],
        configOptions: options,
        defaultOpen: true,
        onChangeOption: () => {},
      }),
    );

    expect(html).toContain('data-slot="effort-choice-btn"');
    expect(html).toContain('>Low<');
    expect(html).toContain('>Medium<');
    expect(html).toContain('>High<');
    expect(html).toContain('>Extra<');
    expect(html).not.toContain('>Max<');
  });
});

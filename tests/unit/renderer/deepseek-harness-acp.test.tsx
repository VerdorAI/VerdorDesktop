import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeHarnessInfo,
  normalizeSessionConfigOptions,
  type HarnessInfo__Output,
} from '@shared/types/index';
import {
  applyPartialConfigOptionChange,
  bindSessionModelToConfigOptions,
  buildProviderCatalog,
  collectModelMetadataQueries,
  extractDraftCreateOptions,
  formatModelTriggerSummary,
  lookupCachedModelEffortSpec,
  mergeWarmedConfigOptions,
  protoConfigOptionsToSessionConfigOptions,
  recordModelEffortCacheFromOptions,
  rememberModelEffortPreference,
  resolveEffectiveEffortOption,
  resolveKnownProviderAuthMode,
  splitCompositeModelValue,
  syncEffortOptionForActiveModel,
  type ModelEffortCacheScope,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import {
  AcpProviderCard,
  isExternalEnvAuthHarness,
  supportsUnifiedAcpAuth,
} from '@/features/settings/components/AcpProviderCard';
import { EngineDetailView } from '@/features/settings/components/EngineDetailView';

vi.mock('@/platform/runtime', () => ({
  getVerdorClient: () => ({
    listHarnessAccounts: vi.fn(async () => ({
      providerId: 'deepseek-harness',
      defaultAccountId: 'default',
      accounts: [],
    })),
    updateHarnessConfig: vi.fn(),
    uninstallHarness: vi.fn(),
    logoutHarness: vi.fn(),
    getUsageOverview: vi.fn(),
    refreshProviderQuota: vi.fn(),
    getProviderUsageDetail: vi.fn(),
  }),
  getPlatformCapabilities: () => ({ runtime: 'electron' }),
}));

const DSH_SCOPE: ModelEffortCacheScope = {
  nodeKey: 'local-node',
  providerId: 'deepseek-harness',
  accountId: 'default',
};

const OFFICIAL_FLASH = '["deepseek-official","deepseek-v4-flash"]';
const ACCOUNT_FLASH = '["deepseek-account","deepseek-v4-flash"]';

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
}

function makeDeepSeekHarness(
  overrides: Partial<HarnessInfo__Output> = {},
): HarnessInfo__Output {
  return normalizeHarnessInfo({
    kind: 'HARNESS_KIND_ACP',
    id: 'deepseek-harness',
    displayName: 'DeepSeek Harness',
    available: true,
    version: '0.4.0-rc.1',
    protocol: 'acp',
    group: 'HARNESS_GROUP_DOMESTIC',
    tier: 'HARNESS_CATALOG_TIER_FEATURED',
    installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    authState: 'HARNESS_AUTH_STATE_UNKNOWN',
    hasSystemBinary: true,
    managedVersion: '',
    supportsManagedInstall: true,
    supportsOnDemandLaunch: true,
    onDemandRunner: 'npx',
    supportsLogout: false,
    iconKey: 'deepseek',
    ...overrides,
  });
}

function buildDshWarmedRawProto() {
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      kind: 'select',
      current_value: OFFICIAL_FLASH,
      choices: [
        {
          value: OFFICIAL_FLASH,
          label: 'DeepSeek V4 Flash',
          group: 'deepseek-official',
          default_effort: '',
          effort_probed: true,
          effort_choices: [
            { value: '', label: 'Provider default' },
            { value: 'low', label: 'Low' },
            { value: 'high', label: 'High' },
          ],
        },
        {
          value: ACCOUNT_FLASH,
          label: 'DeepSeek V4 Flash',
          group: 'deepseek-account',
          default_effort: '',
          effort_probed: true,
          effort_choices: [
            { value: '', label: 'Provider default' },
            { value: 'high', label: 'High' },
          ],
        },
      ],
    },
    {
      id: 'reasoning_effort',
      name: 'Reasoning effort',
      category: 'thought_level',
      kind: 'select',
      current_value: '',
      choices: [
        { value: '', label: 'Provider default' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
    },
  ];
}

describe('DeepSeek Harness 目录预设、空值推理档位、JSON 二元组与外部凭据 UI', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  afterEach(() => {
    globalThis.localStorage?.clear();
  });

  it('注册 deepseek-harness 国内精选目录项、别名与 external-env 认证模式', () => {
    const catalog = buildProviderCatalog([makeDeepSeekHarness()]);
    expect(catalog).toHaveLength(1);
    const entry = catalog[0]!;
    expect(entry.providerId).toBe('deepseek-harness');
    expect(entry.displayName).toBe('DeepSeek Harness');
    expect(entry.iconKey).toBe('deepseek');
    expect(entry.authMode).toBe('external-env');
    expect(entry.usesCoreModelCatalog).toBe(false);
    expect(entry.capabilities.supportsDynamicConfig).toBe(true);
    expect(entry.capabilities.supportsPlan).toBe(false);
    expect(entry.capabilities.supportsStreaming).toBe(false);

    expect(resolveKnownProviderAuthMode('deepseek-harness')).toBe('external-env');
    expect(resolveKnownProviderAuthMode('dsh')).toBe('external-env');
    expect(resolveKnownProviderAuthMode('deepseek-dsh')).toBe('external-env');
    expect(resolveKnownProviderAuthMode('opencode')).toBeUndefined();
  });

  it('空值 reasoning_effort: "" 全部 5 条路径保真且不回弹旧档位', () => {
    // 1. protoConfigOptionsToSessionConfigOptions 保留显式空值候选项与 currentValue: ""
    const normalized = normalizeSessionConfigOptions(buildDshWarmedRawProto());
    const options = protoConfigOptionsToSessionConfigOptions(normalized);
    const effortOpt = options.find((o) => o.category === 'thought_level');
    expect(effortOpt?.currentValue).toBe('');
    expect(effortOpt?.choices?.map((c) => `${c.value}:${c.label}`)).toEqual([
      ':Provider default',
      'low:Low',
      'high:High',
    ]);
    const modelChoices = options.find((o) => o.category === 'model')?.choices ?? [];
    expect(modelChoices[0]?.defaultEffort).toBe('');
    expect(modelChoices[0]?.effortChoices?.map((c) => c.value)).toEqual(['', 'low', 'high']);

    // 无空值候选项时，空 currentValue 仍转为 undefined（向后兼容）
    const withoutEmpty = protoConfigOptionsToSessionConfigOptions(
      normalizeSessionConfigOptions([
        {
          id: 'thought_level',
          category: 'thought_level',
          kind: 'select',
          current_value: '',
          choices: [{ value: 'low', label: 'Low' }],
        },
      ]),
    );
    expect(withoutEmpty[0]?.currentValue).toBeUndefined();

    // 2. sanitizeLeafEffortChoices（经 recordModelEffortCacheFromOptions）保留合法空值项并清洗纯空白项
    recordModelEffortCacheFromOptions(options, DSH_SCOPE);
    const cachedInit = lookupCachedModelEffortSpec(DSH_SCOPE, OFFICIAL_FLASH);
    expect(cachedInit?.choices.map((c) => c.value)).toEqual(['', 'low', 'high']);

    // 3 & 4. rememberModelEffortPreference 记住 "" 覆盖旧偏好 "high"，pickEffortValueForModel 精确命中 "" 不误入 clamp
    rememberModelEffortPreference(DSH_SCOPE, OFFICIAL_FLASH, 'high');
    expect(lookupCachedModelEffortSpec(DSH_SCOPE, OFFICIAL_FLASH)?.preferredEffort).toBe('high');
    rememberModelEffortPreference(DSH_SCOPE, OFFICIAL_FLASH, '');
    expect(lookupCachedModelEffortSpec(DSH_SCOPE, OFFICIAL_FLASH)?.preferredEffort).toBe('');

    const afterHigh = applyPartialConfigOptionChange(options, 'reasoning_effort', 'high');
    const syncedOfficial = syncEffortOptionForActiveModel(afterHigh, DSH_SCOPE);
    expect(syncedOfficial.find((o) => o.category === 'thought_level')?.currentValue).toBe('');
    expect(formatModelTriggerSummary(syncedOfficial).meta).toBe('Provider default');

    // 5. mergeWarmedConfigOptions 保留用户已选的 ""，不重置回 fresh 默认值
    const freshWithHighDefault: SessionConfigOption[] = options.map((opt) =>
      opt.category === 'thought_level' ? { ...opt, currentValue: 'high' } : opt,
    );
    const merged = mergeWarmedConfigOptions(freshWithHighDefault, syncedOfficial);
    expect(merged.find((o) => o.category === 'thought_level')?.currentValue).toBe('');

    // 若新选项表不含合法空值候选项，则安全退回 fresh 默认值
    const freshNoEmpty: SessionConfigOption[] = [
      {
        id: 'reasoning_effort',
        name: 'Reasoning effort',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'medium',
        choices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
        ],
      },
    ];
    expect(mergeWarmedConfigOptions(freshNoEmpty, syncedOfficial)[0]?.currentValue).toBe('medium');

    // resolveEffectiveEffortOption 保留 "" 当前值
    expect(resolveEffectiveEffortOption(syncedOfficial)?.currentValue).toBe('');
  });

  it('JSON 二元组模型值全链路拆解并写入 harnessOptions.model 确保同名多路由建会零歧义', () => {
    expect(splitCompositeModelValue(OFFICIAL_FLASH)).toEqual({
      modelProvider: 'deepseek-official',
      modelId: 'deepseek-v4-flash',
    });
    expect(splitCompositeModelValue('["deepseek-account", "deepseek-v4-pro"]')).toEqual({
      modelProvider: 'deepseek-account',
      modelId: 'deepseek-v4-pro',
    });
    // 非法 JSON 数组或单元素不误拆
    expect(splitCompositeModelValue('["only-one"]')).toEqual({ modelId: '["only-one"]' });
    expect(splitCompositeModelValue('["","deepseek-v4-flash"]')).toEqual({
      modelId: '["","deepseek-v4-flash"]',
    });
    expect(splitCompositeModelValue('[123,"deepseek-v4-flash"]')).toEqual({
      modelId: '[123,"deepseek-v4-flash"]',
    });

    const warmed = protoConfigOptionsToSessionConfigOptions(
      normalizeSessionConfigOptions(buildDshWarmedRawProto()),
    );
    const pickedAccount = applyPartialConfigOptionChange(warmed, 'model', ACCOUNT_FLASH);
    const extracted = extractDraftCreateOptions(pickedAccount);
    expect(extracted).toEqual({
      modelProvider: 'deepseek-account',
      modelId: 'deepseek-v4-flash',
      harnessOptions: {
        model: ACCOUNT_FLASH,
      },
    });

    // 常规 provider::model 不污染 harnessOptions.model
    const bambooExtract = extractDraftCreateOptions([
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        kind: 'select',
        currentValue: 'openai::gpt-4.1',
      },
    ]);
    expect(bambooExtract).toEqual({
      modelProvider: 'openai',
      modelId: 'gpt-4.1',
      harnessOptions: {},
    });

    // 同名模型按 provider 精准绑定与元数据查询
    const bound = bindSessionModelToConfigOptions(warmed, 'deepseek-account', 'deepseek-v4-flash');
    expect(bound.find((o) => o.category === 'model')?.currentValue).toBe(ACCOUNT_FLASH);
    const queries = collectModelMetadataQueries(warmed, 'deepseek-harness');
    expect(queries).toEqual([
      { providerId: 'deepseek-official', modelId: 'deepseek-v4-flash' },
      { providerId: 'deepseek-account', modelId: 'deepseek-v4-flash' },
    ]);
  });

  it('deepseek-harness 隐藏伪造登录按钮与认证徽标，并在 EngineDetailView 展示真实外部凭据引导卡片', () => {
    const harness = makeDeepSeekHarness({
      authState: 'HARNESS_AUTH_STATE_REQUIRED',
      supportsLogout: true,
    });
    expect(isExternalEnvAuthHarness(harness)).toBe(true);
    expect(supportsUnifiedAcpAuth(harness)).toBe(false);
    expect(
      isExternalEnvAuthHarness(makeDeepSeekHarness({ id: 'dsh', displayName: 'DeepSeek Harness' })),
    ).toBe(true);

    // 1. AcpProviderCard 一级概览行与内联态均不展示认证状态徽标与登录/退出按钮
    const detailRowHtml = renderToStaticMarkup(
      <AcpProviderCard
        harness={harness}
        onOpenAuth={() => {}}
        onOpenDetail={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(detailRowHtml).toContain('DeepSeek Harness');
    expect(detailRowHtml).not.toContain('data-slot="acp-provider-auth-badge"');
    expect(detailRowHtml).not.toContain('data-slot="acp-provider-auth-btn"');

    const inlineCardHtml = renderToStaticMarkup(
      <AcpProviderCard
        harness={harness}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(inlineCardHtml).not.toContain('data-slot="acp-provider-auth-badge"');
    expect(inlineCardHtml).not.toContain('data-slot="acp-provider-auth-btn"');
    expect(inlineCardHtml).not.toContain('data-slot="acp-provider-logout-btn"');

    // 2. EngineDetailView 隐藏伪造账号登录区块，展示清晰外部凭据配置提示与 Node.js >= 24.22.3 要求
    const detailHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={harness}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(detailHtml).not.toContain('data-slot="engine-detail-accounts-section"');
    expect(detailHtml).not.toContain('data-slot="engine-account-auth-btn-default"');
    expect(detailHtml).toContain('data-slot="engine-detail-external-credentials-section"');
    expect(detailHtml).toContain('data-slot="engine-detail-external-credentials-card"');
    expect(detailHtml).toContain('DEEPSEEK_API_KEY');
    expect(detailHtml).toContain('dsh web');
    expect(detailHtml).toContain('Node.js &gt;= 24.22.3');
  });
});

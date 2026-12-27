import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Node SSR 环境下直接读取最新 Zustand store 状态，避免 getServerSnapshot 回退到初始空态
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
  type HarnessInfo__Output,
} from '@shared/types/index';
import {
  getAiBrandAsset,
  resolveAiBrandId,
} from '@/components/icons/index';
import {
  buildProviderCatalog,
  partitionProvidersByReadiness,
} from '@/features/composer/providerCatalog';
import { formatAgentDisplayLabel } from '@/features/sidebar/projectTreeHelpers';
import { AcpProviderCard, supportsUnifiedAcpAuth } from '@/features/settings/components/AcpProviderCard';
import { AdvancedCapabilitiesSection } from '@/features/settings/sections/AdvancedCapabilitiesSection';
import { AgentsEnginesSection } from '@/features/settings/sections/AgentsEnginesSection';
import {
  INITIAL_CONNECTION_STATE,
  useConnectionStore,
} from '@/stores/connection.store';

function makeHarness(overrides: Partial<HarnessInfo__Output>): HarnessInfo__Output {
  return normalizeHarnessInfo({
    kind: 'HARNESS_KIND_ACP',
    id: 'opencode',
    displayName: 'OpenCode',
    available: true,
    version: '1.2.3',
    protocol: 'acp',
    capabilities: {
      supportsModelOverride: true,
      supportsEffort: false,
      supportsThinking: false,
      supportsCompact: false,
      supportsFork: false,
      supportsSessionResume: false,
      supportsSteer: false,
      supportsFollowUp: false,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
      supportsPermissionModes: false,
      supportsTurnCancellation: true,
    },
    unavailableReason: '',
    supportedModels: [],
    supportedEfforts: [],
    group: 'HARNESS_GROUP_OPEN_SOURCE',
    tier: 'HARNESS_CATALOG_TIER_FEATURED',
    installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    authMethods: [],
    iconKey: 'opencode',
    managedVersion: '',
    latestRegistryVersion: '',
    supportsManagedInstall: true,
    supportsOnDemandLaunch: false,
    supportsLogout: false,
    isCustom: false,
    ...overrides,
  });
}

describe('W3.2 品牌图标注册表与 25 款精选助手目录解析', () => {
  const CURATED_25_PROVIDERS = [
    // 国际 12 款
    { id: 'antigravity', expectedIcon: 'antigravity' },
    { id: 'gemini', expectedIcon: 'gemini' },
    { id: 'cursor', expectedIcon: 'cursor' },
    { id: 'copilot', expectedIcon: 'githubcopilot' },
    { id: 'kiro', expectedIcon: 'kiro' },
    { id: 'junie', expectedIcon: 'jetbrains' },
    { id: 'devin', expectedIcon: 'devin' },
    { id: 'grok', expectedIcon: 'grok' },
    { id: 'mistral-vibe', expectedIcon: 'mistral' },
    { id: 'factory-droid', expectedIcon: 'factory' },
    { id: 'auggie', expectedIcon: 'augment' },
    { id: 'gitlab-duo', expectedIcon: 'gitlab' },
    // 国内 7 款
    { id: 'kimi-code', expectedIcon: 'kimi' },
    { id: 'qwen-code', expectedIcon: 'qwen' },
    { id: 'codebuddy-code', expectedIcon: 'tencentcloud' },
    { id: 'minimax-code', expectedIcon: 'minimax' },
    { id: 'qoder', expectedIcon: 'qoder' },
    { id: 'dimcode', expectedIcon: 'dimcode' },
    { id: 'deepseek-harness', expectedIcon: 'deepseek' },
    // 开源 6 款
    { id: 'opencode', expectedIcon: 'opencode' },
    { id: 'cline', expectedIcon: 'cline' },
    { id: 'kilo', expectedIcon: 'kilocode' },
    { id: 'goose', expectedIcon: 'goose' },
    { id: 'deepagents', expectedIcon: 'langchain' },
    { id: 'fast-agent', expectedIcon: 'fastagent' },
  ] as const;

  it('25 款精选 providerId 均能映射到有效品牌图标资产（19 lobe-icons + 6 内联单色 SVG）', () => {
    for (const item of CURATED_25_PROVIDERS) {
      const resolved = resolveAiBrandId({ providerId: item.id });
      expect(resolved, `providerId=${item.id} 应解析到预期品牌`).toBe(item.expectedIcon);
      const asset = resolved ? getAiBrandAsset(resolved) : null;
      expect(asset, `brandId=${String(resolved)} 必须在注册表中存在`).not.toBeNull();
      const hasRenderableAsset = Boolean(
        asset &&
          (asset.tier === 0 ||
            (asset.tier === 1 && (asset.monoUrl || asset.colorUrl)) ||
            (asset.tier === 2 && (asset.loadMono || asset.loadColor))),
      );
      expect(hasRenderableAsset, `brandId=${String(resolved)} 必须有有效矢量资产`).toBe(true);
    }
  });

  it('缺失 lobe-icons 的 6 款品牌均以精简单色 16x16 currentColor SVG 内联注册', () => {
    const inlineBrands = [
      'jetbrains',
      'factory',
      'augment',
      'gitlab',
      'dimcode',
      'fastagent',
    ] as const;
    for (const brand of inlineBrands) {
      const asset = getAiBrandAsset(brand);
      expect(asset.tier).toBe(1);
      if (asset.tier === 1) {
        expect(asset.monoUrl).toMatch(/^data:image\/svg\+xml;utf8,/);
        expect(decodeURIComponent(asset.monoUrl ?? '')).toContain('viewBox="0 0 16 16"');
        expect(decodeURIComponent(asset.monoUrl ?? '')).toContain('currentColor');
      }
    }
  });

  it('修复历史 bug：枚举值 "5"（HARNESS_KIND_CLAUDE_CODE）不再被误判为裸 ACP', () => {
    const catalog = buildProviderCatalog([
      makeHarness({
        kind: '5' as unknown as HarnessInfo__Output['kind'],
        id: 'claude-code',
        displayName: 'Claude Code',
        group: 'HARNESS_GROUP_NATIVE',
        installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
        authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
        iconKey: 'claudecode',
      }),
    ]);
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.providerId).toBe('claude-code');
    expect(catalog[0]?.displayName).toBe('Claude Code');
  });

  it('保留 custom:<slug> 冒号并按 installState/authState 正确划分就绪态与未安装态', () => {
    const catalog = buildProviderCatalog([
      makeHarness({
        id: 'opencode',
        displayName: 'OpenCode',
        available: true,
        installState: 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED',
        authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
      }),
      makeHarness({
        id: 'cursor',
        displayName: 'Cursor',
        available: true,
        group: 'HARNESS_GROUP_INTERNATIONAL',
        installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
        authState: 'HARNESS_AUTH_STATE_REQUIRED',
      }),
      makeHarness({
        id: 'junie',
        displayName: 'JetBrains Junie',
        available: false,
        group: 'HARNESS_GROUP_INTERNATIONAL',
        installState: 'HARNESS_INSTALL_STATE_NOT_INSTALLED',
        authState: 'HARNESS_AUTH_STATE_UNSPECIFIED',
      }),
      makeHarness({
        id: 'custom:my-agent',
        displayName: '内部助手',
        available: true,
        group: 'HARNESS_GROUP_CUSTOM',
        installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
        authState: 'HARNESS_AUTH_STATE_UNKNOWN',
        isCustom: true,
      }),
    ]);

    expect(catalog.find((p) => p.providerId === 'custom:my-agent')?.isCustom).toBe(true);
    const partitioned = partitionProvidersByReadiness(catalog);
    expect(partitioned.ready.map((p) => p.providerId)).toEqual(['opencode', 'custom:my-agent']);
    expect(partitioned.authRequired.map((p) => p.providerId)).toEqual(['cursor']);
    expect(partitioned.unavailable.map((p) => p.providerId)).toEqual(['junie']);
  });

  it('侧边栏 formatAgentDisplayLabel 优先按 providerId 展示具名品牌而非裸 ACP', () => {
    const harnesses = [
      makeHarness({ id: 'opencode', displayName: 'OpenCode' }),
      makeHarness({ id: 'kimi-code', displayName: 'Kimi Code CLI' }),
      makeHarness({ id: 'custom:internal-bot', displayName: '内部机器人', isCustom: true }),
    ];
    expect(formatAgentDisplayLabel('HARNESS_KIND_ACP', harnesses, 'opencode')).toBe('OpenCode');
    expect(formatAgentDisplayLabel('HARNESS_KIND_ACP', harnesses, 'kimi-code')).toBe(
      'Kimi Code CLI',
    );
    expect(formatAgentDisplayLabel('HARNESS_KIND_ACP', harnesses, 'custom:internal-bot')).toBe(
      '内部机器人',
    );
    expect(formatAgentDisplayLabel('HARNESS_KIND_ACP', [], 'custom:unknown-slug')).toBe(
      'unknown-slug',
    );
  });
});

describe('W3.2 设置页生态分区与 AcpProviderCard 渲染校验', () => {
  it('AcpProviderCard 展示来源/版本/升级/认证状态且无边框双竖线冲突', () => {
    const html = renderToStaticMarkup(
      React.createElement(AcpProviderCard, {
        harness: makeHarness({
          id: 'kimi-code',
          displayName: 'Kimi Code CLI',
          group: 'HARNESS_GROUP_DOMESTIC',
          installState: 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED',
          authState: 'HARNESS_AUTH_STATE_REQUIRED',
          version: '1.0.0',
          managedVersion: '1.0.0',
          latestRegistryVersion: '1.1.0',
          supportsManagedInstall: true,
          supportsLogout: true,
          iconKey: 'kimi',
        }),
        catalogUpdate: {
          providerId: 'kimi-code',
          registryId: 'kimi-code',
          managedVersion: '1.0.0',
          latestVersion: '1.1.0',
          hasUpdate: true,
          distributionKind: 'npx',
        },
        onOpenAuth: vi.fn(),
        onMutated: vi.fn(),
      }),
    );

    expect(html).toContain('Kimi Code CLI');
    expect(html).toContain('幽篁托管');
    expect(html).toContain('1.0.0');
    expect(html).toContain('可升级 1.1.0');
    expect(html).toContain('需登录');
    expect(html).toContain('升级');
    expect(html).toContain('卸载托管版');
    expect(html).toContain('登录');
    expect(html).not.toContain('status-spine');
  });

  it('AcpProviderCard 对自定义助手仅展示脱敏 envKeys 永不回显密文', () => {
    const html = renderToStaticMarkup(
      React.createElement(AcpProviderCard, {
        harness: makeHarness({
          id: 'custom:corp-bot',
          displayName: '企业自研助手',
          group: 'HARNESS_GROUP_CUSTOM',
          installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
          authState: 'HARNESS_AUTH_STATE_UNKNOWN',
          isCustom: true,
        }),
        customMeta: {
          slug: 'corp-bot',
          providerId: 'custom:corp-bot',
          displayName: '企业自研助手',
          command: '/usr/local/bin/corp-agent',
          args: ['--stdio'],
          envKeys: ['CORP_API_TOKEN'],
          allowMultiplexing: false,
          enabled: true,
        },
        onOpenAuth: vi.fn(),
        onEditCustom: vi.fn(),
        onMutated: vi.fn(),
      }),
    );

    expect(html).toContain('企业自研助手');
    expect(html).toContain('CORP_API_TOKEN');
  });

  it('AgentsEnginesSection 保留幽篁原生适配引擎、合并其他助手与自定义助手，并移除高阶能力与对比矩阵', () => {
    useConnectionStore.setState({
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        harnesses: [
          makeHarness({
            kind: 'HARNESS_KIND_BAMBOO',
            id: 'bamboo',
            displayName: 'Bamboo',
            group: 'HARNESS_GROUP_NATIVE',
            installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
            authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
            iconKey: 'bamboo',
          }),
          makeHarness({
            kind: 'HARNESS_KIND_CLAUDE_CODE',
            id: 'claude-code',
            displayName: 'Claude Code',
            group: 'HARNESS_GROUP_NATIVE',
            installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
            authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
            iconKey: 'claudecode',
          }),
          makeHarness({
            id: 'cursor',
            displayName: 'Cursor',
            group: 'HARNESS_GROUP_INTERNATIONAL',
            tier: 'HARNESS_CATALOG_TIER_FEATURED',
            iconKey: 'cursor',
          }),
          makeHarness({
            id: 'kimi-code',
            displayName: 'Kimi Code CLI',
            group: 'HARNESS_GROUP_DOMESTIC',
            tier: 'HARNESS_CATALOG_TIER_FEATURED',
            iconKey: 'kimi',
          }),
          makeHarness({
            id: 'opencode',
            displayName: 'OpenCode',
            group: 'HARNESS_GROUP_OPEN_SOURCE',
            tier: 'HARNESS_CATALOG_TIER_FEATURED',
            iconKey: 'opencode',
          }),
        ],
      },
    });

    const html = renderToStaticMarkup(React.createElement(AgentsEnginesSection));
    expect(html).toContain('检查更新');
    expect(html).toContain('幽篁原生适配引擎');
    expect(html).toContain('Claude Code');
    expect(html).toContain('其他助手');
    expect(html).toContain('Cursor');
    expect(html).toContain('Kimi Code CLI');
    expect(html).toContain('OpenCode');
    expect(html).not.toContain('国际编码助手');
    expect(html).not.toContain('国内编码助手');
    expect(html).not.toContain('开源编码助手');
    expect(html).not.toContain('data-slot="settings-bamboo-control-card"');
    expect(html).not.toContain('data-slot="settings-harnesses-isolation-card"');
    expect(html).not.toContain('data-slot="settings-harnesses-matrix-card"');
    expect(html).toContain('自定义外部助手');
    expect(html).toContain('添加自定义助手');

    const advancedHtml = renderToStaticMarkup(React.createElement(AdvancedCapabilitiesSection));
    expect(advancedHtml).toContain('data-slot="settings-section-advanced"');
    expect(advancedHtml).toContain('data-slot="settings-bamboo-control-card"');
    expect(advancedHtml).toContain('data-slot="settings-harnesses-isolation-card"');
    expect(advancedHtml).not.toContain('data-slot="settings-harnesses-matrix-card"');
  });

  it('P1-11 (design/0068): 本机已安装且无托管版时隐藏托管安装入口，未安装时展示安装按钮，共存时展示来源切换控件', () => {
    const sysOnlyHtml = renderToStaticMarkup(
      React.createElement(AcpProviderCard, {
        harness: makeHarness({
          id: 'opencode',
          displayName: 'OpenCode',
          installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
          hasSystemBinary: true,
          managedVersion: '',
          supportsManagedInstall: true,
        }),
        onOpenAuth: vi.fn(),
        onMutated: vi.fn(),
      }),
    );
    expect(sysOnlyHtml).not.toContain('data-slot="acp-provider-install-btn"');
    expect(sysOnlyHtml).not.toContain('安装托管版');
    expect(sysOnlyHtml).not.toContain('data-slot="acp-provider-source-switch"');

    const uninstalledHtml = renderToStaticMarkup(
      React.createElement(AcpProviderCard, {
        harness: makeHarness({
          id: 'opencode',
          displayName: 'OpenCode',
          installState: 'HARNESS_INSTALL_STATE_NOT_INSTALLED',
          hasSystemBinary: false,
          managedVersion: '',
          supportsManagedInstall: true,
        }),
        onOpenAuth: vi.fn(),
        onMutated: vi.fn(),
      }),
    );
    expect(uninstalledHtml).toContain('data-slot="acp-provider-install-btn"');

    const dualHtml = renderToStaticMarkup(
      React.createElement(AcpProviderCard, {
        harness: makeHarness({
          id: 'opencode',
          displayName: 'OpenCode',
          installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
          hasSystemBinary: true,
          managedVersion: '1.2.3',
          supportsManagedInstall: true,
        }),
        configEntry: {
          kind: 'HARNESS_KIND_ACP',
          providerId: 'opencode',
          enabled: true,
          binaryPath: '',
          defaultPermissionMode: '',
          injectVerdorApi: false,
          isolationMode: 'HARNESS_ISOLATION_MODE_UNSPECIFIED',
          options: { prefer_source: 'system' },
          defaultAccountId: '',
          accountCount: 0,
        },
        onOpenAuth: vi.fn(),
        onMutated: vi.fn(),
      }),
    );
    expect(dualHtml).not.toContain('data-slot="acp-provider-install-btn"');
    expect(dualHtml).toContain('data-slot="acp-provider-source-switch"');
    expect(dualHtml).toContain('本机系统版');
    expect(dualHtml).toContain('幽篁托管版');
  });

  it('P1-14: 原生引擎（bamboo/pi/claude-code/codex）隐藏统一登录与退出按钮，antigravity/ACP/custom 正常展示', () => {
    const unsupportedNative = [
      makeHarness({ kind: 'HARNESS_KIND_BAMBOO', id: 'bamboo', displayName: 'Bamboo', supportsLogout: true }),
      makeHarness({ kind: 'HARNESS_KIND_PI', id: 'pi', displayName: 'Pi', supportsLogout: true }),
      makeHarness({ kind: 'HARNESS_KIND_CLAUDE_CODE', id: 'claude-code', displayName: 'Claude Code', supportsLogout: true }),
      makeHarness({ kind: 'HARNESS_KIND_CODEX', id: 'codex', displayName: 'Codex', supportsLogout: true }),
    ];
    for (const h of unsupportedNative) {
      expect(supportsUnifiedAcpAuth(h)).toBe(false);
      const html = renderToStaticMarkup(
        React.createElement(AcpProviderCard, {
          harness: h,
          onOpenAuth: vi.fn(),
          onMutated: vi.fn(),
        }),
      );
      expect(html).not.toContain('data-slot="acp-provider-auth-btn"');
      expect(html).not.toContain('data-slot="acp-provider-logout-btn"');
    }

    const supported = [
      makeHarness({
        kind: 'HARNESS_KIND_ANTIGRAVITY',
        id: 'antigravity',
        displayName: 'Antigravity',
        supportsLogout: true,
      }),
      makeHarness({
        kind: 'HARNESS_KIND_ACP',
        id: 'opencode',
        displayName: 'OpenCode',
        supportsLogout: true,
      }),
      makeHarness({
        kind: 'HARNESS_KIND_ACP',
        id: 'custom:my-agent',
        displayName: '自定义助手',
        isCustom: true,
        supportsLogout: true,
      }),
    ];
    for (const h of supported) {
      expect(supportsUnifiedAcpAuth(h)).toBe(true);
      const html = renderToStaticMarkup(
        React.createElement(AcpProviderCard, {
          harness: h,
          onOpenAuth: vi.fn(),
          onMutated: vi.fn(),
        }),
      );
      expect(html).toContain('data-slot="acp-provider-auth-btn"');
      expect(html).toContain('data-slot="acp-provider-logout-btn"');
    }
  });

  it('P2-7: 已安装的 curated 助手默认提升到可见区展示，并从折叠计数中剔除', () => {
    useConnectionStore.setState({
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        harnesses: [
          makeHarness({
            id: 'cursor',
            displayName: 'Cursor',
            group: 'HARNESS_GROUP_INTERNATIONAL',
            tier: 'HARNESS_CATALOG_TIER_FEATURED',
            installState: 'HARNESS_INSTALL_STATE_NOT_INSTALLED',
            available: false,
          }),
          makeHarness({
            id: 'devin',
            displayName: 'Devin CLI',
            group: 'HARNESS_GROUP_INTERNATIONAL',
            tier: 'HARNESS_CATALOG_TIER_CURATED',
            installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
            available: true,
          }),
          makeHarness({
            id: 'kiro',
            displayName: 'Kiro CLI',
            group: 'HARNESS_GROUP_INTERNATIONAL',
            tier: 'HARNESS_CATALOG_TIER_CURATED',
            installState: 'HARNESS_INSTALL_STATE_MANAGED_INSTALLED',
            managedVersion: '0.9.0',
            available: true,
          }),
          makeHarness({
            id: 'junie',
            displayName: 'JetBrains Junie',
            group: 'HARNESS_GROUP_INTERNATIONAL',
            tier: 'HARNESS_CATALOG_TIER_CURATED',
            installState: 'HARNESS_INSTALL_STATE_ON_DEMAND_ENABLED',
            available: true,
          }),
          makeHarness({
            id: 'grok',
            displayName: 'Grok CLI',
            group: 'HARNESS_GROUP_INTERNATIONAL',
            tier: 'HARNESS_CATALOG_TIER_CURATED',
            installState: 'HARNESS_INSTALL_STATE_NOT_INSTALLED',
            available: false,
          }),
        ],
      },
    });

    const html = renderToStaticMarkup(React.createElement(AgentsEnginesSection));
    // 三款已安装 curated 助手应直接可见
    expect(html).toContain('Devin CLI');
    expect(html).toContain('Kiro CLI');
    expect(html).toContain('JetBrains Junie');
    // 未安装的 curated 助手仍在折叠区，且折叠计数为 1（剔除已提升的 3 款）
    expect(html).not.toContain('Grok CLI');
    expect(html).toContain('展开更多其他助手 (1)');
  });
});

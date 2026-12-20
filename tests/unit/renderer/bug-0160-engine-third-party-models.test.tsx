/**
 * `[Test]` `BUG 0160` 引擎详情页第三方模型配置区块、脱敏归一化与 Write-Only 草稿水合回归测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeHarnessInfo,
  normalizeHarnessThirdPartyModelsConfig,
  type HarnessAccountSummary__Output,
  type HarnessInfo__Output,
} from '@shared/types/index';

vi.mock('@/platform/runtime', () => ({
  getVerdorClient: () => ({
    listHarnessAccounts: vi.fn(async () => ({
      providerId: 'codex',
      defaultAccountId: 'default',
      accounts: [],
    })),
    getHarnessThirdPartyModels: vi.fn(async () => ({ config: null })),
    saveHarnessThirdPartyModels: vi.fn(async () => ({ config: null })),
    updateHarnessConfig: vi.fn(),
    uninstallHarness: vi.fn(),
    logoutHarness: vi.fn(),
    getUsageOverview: vi.fn(),
    refreshProviderQuota: vi.fn(),
    getProviderUsageDetail: vi.fn(),
  }),
  getPlatformCapabilities: () => ({ runtime: 'electron' }),
}));

import { EngineDetailView } from '@/features/settings/components/EngineDetailView';
import {
  EngineThirdPartyModelsSection,
  hydrateThirdPartyModelsDraft,
  supportsEngineThirdPartyModels,
} from '@/features/settings/components/EngineThirdPartyModelsSection';

function makeHarness(overrides: Partial<HarnessInfo__Output>): HarnessInfo__Output {
  return normalizeHarnessInfo({
    kind: 'HARNESS_KIND_CODEX',
    id: 'codex',
    displayName: 'OpenAI Codex',
    available: true,
    hasSystemBinary: true,
    installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_NATIVE_ISOLATED_DIR',
    ...overrides,
  });
}

function makeAccount(
  providerId: string,
  accountId: string,
  label: string,
  isDefault: boolean,
): HarnessAccountSummary__Output {
  return {
    providerId,
    accountId,
    label,
    kind: isDefault
      ? 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT'
      : 'HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED',
    authMode: 'oauth',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    maskedIdentity: '',
    planLabel: '',
    isDefault,
    enabled: true,
    envKeys: [],
    authHint: '',
    createdUnixMs: '0',
    lastUsedUnixMs: '0',
    supportsLogout: true,
    authMethods: [],
  };
}

describe('BUG 0160 · 引擎详情页第三方模型配置读取、编辑与 Write-Only 脱敏', () => {
  it('normalizeHarnessThirdPartyModelsConfig 兼容 snake_case / camelCase 且始终清零内联明文令牌', () => {
    const normalized = normalizeHarnessThirdPartyModelsConfig({
      provider_id: 'codex',
      account_id: '',
      supported: true,
      config_path: '/Users/dev/.codex/config.toml',
      config_exists: true,
      active_provider_id: 'my_relay',
      default_model: 'deepseek-chat',
      providers: [
        {
          id: 'my_relay',
          display_name: 'DeepSeek 中转',
          base_url: 'https://relay.example.invalid/v1',
          env_key: 'DEEPSEEK_API_KEY',
          wire_api: 'responses',
          requires_openai_auth: false,
          has_inline_token: true,
          inline_token_hint: 'sk-****9999',
          inline_token: 'SHOULD_BE_STRIPPED',
        },
      ],
      models: [
        {
          model_id: 'deepseek-chat',
          display_name: 'deepseek-chat',
          provider_id: 'my_relay',
          is_default: true,
          reasoning_effort: 'high',
          context_window: '131072',
          catalog_ref: 'deepseek/deepseek-chat',
          match_source: 'native_codex',
          effective_context_window: '131072',
          cached_display_name: 'DeepSeek Chat',
        },
      ],
      claude_slots: {
        sonnet_model: 'kimi-k2',
      },
      auth_token_env_key: 'ANTHROPIC_AUTH_TOKEN',
    });

    expect(normalized.providerId).toBe('codex');
    expect(normalized.accountId).toBe('default');
    expect(normalized.activeProviderId).toBe('my_relay');
    expect(normalized.defaultModel).toBe('deepseek-chat');
    expect(normalized.providers).toHaveLength(1);
    expect(normalized.providers[0].hasInlineToken).toBe(true);
    expect(normalized.providers[0].inlineTokenHint).toBe('sk-****9999');
    expect(normalized.providers[0].inlineToken).toBe('');
    expect(normalized.models[0].modelId).toBe('deepseek-chat');
    expect(normalized.models[0].contextWindow).toBe('131072');
    expect(normalized.models[0].catalogRef).toBe('deepseek/deepseek-chat');
    expect(normalized.models[0].matchSource).toBe('native_codex');
    expect(normalized.models[0].effectiveContextWindow).toBe('131072');
    expect(normalized.models[0].cachedDisplayName).toBe('DeepSeek Chat');
    expect(normalized.claudeSlots?.sonnetModel).toBe('kimi-k2');

    const draft = hydrateThirdPartyModelsDraft(normalized);
    expect(draft.activeProviderId).toBe('my_relay');
    expect(draft.defaultModel).toBe('deepseek-chat');
    expect(draft.providers[0].inlineToken).toBe('');
    expect(draft.providers[0].clearInlineToken).toBe(false);
    expect(draft.models[0].contextWindow).toBe(131072);
    expect(draft.models[0].catalogRef).toBe('deepseek/deepseek-chat');
    expect(draft.models[0].matchSource).toBe('native_codex');
    expect(draft.models[0].effectiveContextWindow).toBe(131072);
    expect(draft.models[0].cachedDisplayName).toBe('DeepSeek Chat');
  });

  it('仅在 Codex 与 Claude Code 引擎详情页挂载第三方模型配置区块，保持 Antigravity/Pi 清爽', () => {
    expect(supportsEngineThirdPartyModels('codex')).toBe(true);
    expect(supportsEngineThirdPartyModels('claude-code')).toBe(true);
    expect(supportsEngineThirdPartyModels('claude_code')).toBe(true);
    expect(supportsEngineThirdPartyModels('antigravity')).toBe(false);

    const codexHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={makeHarness({ id: 'codex', kind: 'HARNESS_KIND_CODEX', displayName: 'Codex' })}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(codexHtml).toContain('engine-third-party-models-codex');
    expect(codexHtml).toContain('第三方模型与接口配置');
    expect(codexHtml).toContain('codex-add-provider-btn');
    expect(codexHtml).toContain('codex-new-model-input');
    expect(codexHtml).toContain('保留账号登录态与第三方模型配置');
    expect(codexHtml).not.toContain('默认模型');

    const claudeHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={makeHarness({
          id: 'claude-code',
          kind: 'HARNESS_KIND_CLAUDE_CODE',
          displayName: 'Claude Code',
        })}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(claudeHtml).toContain('engine-third-party-models-claude-code');
    expect(claudeHtml).toContain('claude-base-url-input');
    expect(claudeHtml).toContain('claude-token-input');
    expect(claudeHtml).toContain('claude-new-model-input');
    expect(claudeHtml).toContain('claude-slots-toggle');
    expect(claudeHtml).not.toContain('默认模型');

    const piHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={makeHarness({
          id: 'pi',
          kind: 'HARNESS_KIND_PI',
          displayName: 'Pi',
          multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
        })}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(piHtml).not.toContain('engine-third-party-models-');
    expect(piHtml).toContain('pi-models-context-section');
    expect(piHtml).toContain('本机模型与上下文映射');
    expect(piHtml).not.toContain('默认模型');

    const agyHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={makeHarness({
          id: 'antigravity',
          kind: 'HARNESS_KIND_ANTIGRAVITY',
          displayName: 'Antigravity',
        })}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(agyHtml).not.toContain('engine-third-party-models-');
    expect(agyHtml).not.toContain('pi-models-context-section');
  });

  it('多账号模式下渲染账号切换选择器，单账号零额外噪音', () => {
    const singleHtml = renderToStaticMarkup(
      <EngineThirdPartyModelsSection
        providerId="codex"
        displayName="Codex"
        accounts={[makeAccount('codex', 'default', '本机默认账号', true)]}
        defaultAccountId="default"
        onMutated={() => {}}
      />,
    );
    expect(singleHtml).not.toContain('engine-third-party-account-select');

    const multiHtml = renderToStaticMarkup(
      <EngineThirdPartyModelsSection
        providerId="codex"
        displayName="Codex"
        accounts={[
          makeAccount('codex', 'default', '本机默认账号', true),
          makeAccount('codex', 'acct_work01', '工作独立账号', false),
        ]}
        defaultAccountId="default"
        onMutated={() => {}}
      />,
    );
    expect(multiHtml).toContain('engine-third-party-account-select');
  });
});

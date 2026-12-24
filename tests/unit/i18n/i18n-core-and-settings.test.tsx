import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  I18N_NAMESPACES,
  resolveEffectiveLocale,
  resolveLocale,
} from '@shared/i18n/index';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import {
  changeRendererLanguage,
  getActiveRendererLocale,
  rendererI18n,
  setTestSystemLocaleOverride,
} from '@/i18n';
import {
  formatCompactNumberIntl,
  formatDateTimeIntl,
  formatNumberIntl,
  formatRelativeTimeIntl,
} from '@/lib/formatIntl';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
import { BambooControlCard } from '@/features/settings/components/BambooControlCard';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { getMainLocale, setMainLocale, tMain } from '../../../src/main/i18n';

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

const origConn = useConnectionStore.getState();

afterEach(async () => {
  resetVerdorClientForTests();
  useConnectionStore.setState(origConn);
  setTestSystemLocaleOverride('zh-CN');
  setMainLocale('zh-CN');
  await changeRendererLanguage('zh-CN', 'zh-CN');
  useUiStore.getState().reset();
});

describe('Stage 1B · i18n 语言归一化、11 命名空间对称性与双语热切渲染', () => {
  it('resolveLocale 与 resolveEffectiveLocale 按 BCP-47 规范映射并兜底 en-US', () => {
    expect(resolveEffectiveLocale('system', 'en-US')).toBe('en-US');
    expect(resolveLocale('fr-FR')).toBe('en-US');
    expect(resolveLocale('ja-JP')).toBe('en-US');
    expect(resolveLocale('zh-TW')).toBe('zh-CN');
    expect(resolveLocale('zh-Hans-SG')).toBe('zh-CN');
    expect(resolveLocale('zh_HK')).toBe('zh-CN');
    expect(resolveLocale('en-GB')).toBe('en-US');
    expect(resolveLocale('')).toBe('en-US');
    expect(resolveLocale(null)).toBe('en-US');
    expect(resolveEffectiveLocale('zh-CN', 'en-US')).toBe('zh-CN');
    expect(resolveEffectiveLocale('en-US', 'zh-CN')).toBe('en-US');
  });

  it('zh-CN 与 en-US 全部 11 个命名空间 JSON 键集合严格 1:1 对称且无空值', () => {
    const localesRoot = path.resolve(process.cwd(), 'src/shared/i18n/locales');
    expect(I18N_NAMESPACES).toHaveLength(11);

    for (const ns of I18N_NAMESPACES) {
      const zhRaw = JSON.parse(
        fs.readFileSync(path.join(localesRoot, 'zh-CN', `${ns}.json`), 'utf8'),
      ) as Record<string, unknown>;
      const enRaw = JSON.parse(
        fs.readFileSync(path.join(localesRoot, 'en-US', `${ns}.json`), 'utf8'),
      ) as Record<string, unknown>;
      const zhKeys = collectLeafKeys(zhRaw);
      const enKeys = collectLeafKeys(enRaw);
      expect(enKeys, `namespace ${ns} keys mismatch`).toEqual(zhKeys);
      expect(zhKeys.length, `namespace ${ns} should not be empty`).toBeGreaterThan(0);
    }
  });

  it('热切 en-US 后设置页「界面语言」与「AI 输出语言」立即渲染英文且不含原型演示块', async () => {
    await changeRendererLanguage('en-US');
    expect(getActiveRendererLocale()).toBe('en-US');

    const appearanceHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(AppearanceSection, {}),
      ),
    );
    expect(appearanceHtml).toContain('Interface Language');
    expect(appearanceHtml).toContain('Follow system');
    expect(appearanceHtml).toContain('settings-ui-language-select');
    expect(appearanceHtml).not.toMatch(/tag-new|sub-callout|err-preview|ai-preview-box|<select\b/);

    const mockSummary: GetConfigSummaryResponse__Output = {
      defaultProvider: 'openai',
      defaultModel: 'gpt-4o-mini',
      defaultThinkingLevel: 'medium',
      locale: 'en-US',
      directListenAddr: '',
      directEnabled: false,
      directCertSha256: '',
      directAuthConfigured: false,
      hubEndpoint: '',
      hubAuthConfigured: false,
      socketPath: '',
      providers: [
        {
          providerId: 'openai',
          displayName: 'OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          api: 'openai-responses',
          authConfigured: true,
          authType: 'api_key',
          authExpiresUnixMs: '0',
          presetId: 'openai',
          authOptional: false,
          authHint: 'sk-***',
          customHeaderKeys: [],
          models: [
            {
              id: 'gpt-4o-mini',
              name: 'GPT-4o mini',
              reasoning: false,
              input: ['text'],
              contextWindow: '128000',
              maxTokens: '4096',
              cost: null,
              api: '',
              baseUrl: '',
              output: ['text'],
              attachment: false,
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
        },
      ],
      harnesses: [],
      globalInstruction: null,
      bambooAssistanceSupported: true,
      bambooCapabilities: {
        enabled: true,
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        thinkingLevel: 'off',
        features: { auto_title: true },
        outputLocale: 'follow_ui',
      },
      updateChannel: 'stable',
      allowRemoteUpdate: false,
      archiveSupported: false,
      archivePreviewSupported: false,
      archiveSnapshotRetentionDays: 30,
      autoArchiveIdleDays: 0,
      archivedWorktreeMaxCount: 0,
      archivedWorktreeTtlDays: 0,
      maxRollbackCheckpoints: 20,
      mergeSteering: false,
      mergeFollowUp: false,
      allowBrowserInternalCookies: false,
      browserUseAllowedDomains: null,
      computerUseEnabled: false,
      computerUseImagesEnabled: false,
      computerUseAllowedApps: null,
      customAcpProviders: [],
      supportedPlatformCapabilities: ['auto_title'],
    };

    const bambooHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(BambooControlCard, {
          nodeKey: 'node-1',
          summary: mockSummary,
          onOpenAddProvider: () => {},
          onConfigMutated: () => {},
        }),
      ),
    );
    expect(bambooHtml).toContain('AI Output Language');
    expect(bambooHtml).toContain('Follow interface language');
    expect(bambooHtml).toContain('bamboo-capabilities-output-locale-select');
    expect(bambooHtml).not.toMatch(/tag-new|sub-callout|err-preview|ai-preview-box|<select\b/);
  });

  it('setUiLanguage 仅在本机受管连接时同步 Daemon locale，远端连接绝不越界写回', async () => {
    const updatePreferences = vi.fn(async () => ({}) as never);
    const setAppLocale = vi.fn(async (l: string) => l);
    const updateSettings = vi.fn(async () => ({}) as never);
    setVerdorClientForTests({
      updatePreferences,
      setAppLocale,
      getSystemLocale: vi.fn(async () => 'en-US'),
      updateSettings,
    } as unknown as VerdorClient);

    // 1. 本机受管服务（persistent）：必须写回 Daemon locale
    useConnectionStore.setState({
      connection: {
        ...origConn.connection,
        status: 'connected',
        mode: 'persistent',
      },
    });
    const seqBefore = useUiStore.getState().localeChangeSeq;
    await useUiStore.getState().setUiLanguage('en-US');
    expect(useUiStore.getState().uiLanguage).toBe('en-US');
    expect(useUiStore.getState().resolvedLocale).toBe('en-US');
    expect(useUiStore.getState().localeChangeSeq).toBe(seqBefore + 1);
    expect(updatePreferences).toHaveBeenCalledWith({ uiLanguage: 'en-US' });
    expect(setAppLocale).toHaveBeenCalledWith('en-US');
    expect(updateSettings).toHaveBeenCalledWith({ locale: 'en-US' });

    // 2. 远端节点（remote）：严禁写回 Daemon settings.locale
    updateSettings.mockClear();
    useConnectionStore.setState({
      connection: {
        ...origConn.connection,
        status: 'connected',
        mode: 'remote',
      },
    });
    await useUiStore.getState().setUiLanguage('zh-CN');
    expect(useUiStore.getState().resolvedLocale).toBe('zh-CN');
    expect(setAppLocale).toHaveBeenCalledWith('zh-CN');
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('formatIntl 与主进程 tMain 随语种切换输出对应本地化文案', () => {
    const now = Date.UTC(2026, 11, 22, 12, 0, 0);
    const fiveMinAgo = now - 5 * 60 * 1000;
    expect(formatRelativeTimeIntl(fiveMinAgo, { locale: 'en-US', nowMs: now })).toMatch(/5 minutes ago/i);
    expect(formatRelativeTimeIntl(fiveMinAgo, { locale: 'zh-CN', nowMs: now })).toContain('5分钟前');
    expect(formatNumberIntl(12345, { locale: 'en-US' })).toBe('12,345');
    expect(formatCompactNumberIntl(1500, 'en-US')).toMatch(/1\.5K/i);
    expect(formatDateTimeIntl(now, { locale: 'en-US', timeZone: 'UTC' })).toContain('2026');

    expect(setMainLocale('en-US')).toBe('en-US');
    expect(getMainLocale()).toBe('en-US');
    expect(tMain('nav:tray.showMainWindow')).toBe('Show Main Window');
    expect(setMainLocale('zh-TW')).toBe('zh-CN');
    expect(tMain('nav:tray.showMainWindow')).toBe('显示主窗口');
  });
});

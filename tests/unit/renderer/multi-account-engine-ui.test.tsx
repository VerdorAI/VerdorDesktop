/**
 * `[Test]` `design/0068` 前端多账号作用域、Usage Store 隔离、本机优先零托管噪音、
 * 二级引擎详情页（零引擎级默认模型）与同引擎换号标记回归测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountScopeKey,
  normalizeAccountId,
  normalizeHarnessInfo,
  normalizeProviderQuotaSnapshot,
  type HarnessInfo__Output,
} from '@shared/types/index';
import { ContinuationMarkerRow } from '@/features/chat-timeline/ContinuationMarkerRow';
import { AcpProviderCard } from '@/features/settings/components/AcpProviderCard';
import { EngineDetailView } from '@/features/settings/components/EngineDetailView';
import { parseUsageScopeKey, useUsageStore } from '@/stores/usage.store';

vi.mock('@/platform/runtime', () => ({
  getVerdorClient: () => ({
    listHarnessAccounts: vi.fn(async () => ({
      providerId: 'antigravity',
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

function makeMultiAccountHarness(
  overrides: Partial<HarnessInfo__Output> = {},
): HarnessInfo__Output {
  return normalizeHarnessInfo({
    kind: 'HARNESS_KIND_ANTIGRAVITY',
    id: 'antigravity',
    displayName: 'Antigravity',
    available: true,
    version: '2.1.0',
    protocol: 'acp',
    group: 'HARNESS_GROUP_NATIVE',
    tier: 'HARNESS_CATALOG_TIER_FEATURED',
    installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    hasSystemBinary: true,
    managedVersion: '',
    supportsManagedInstall: true,
    multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_NATIVE_ISOLATED_DIR',
    defaultAccountId: 'default',
    accounts: [
      {
        accountId: 'default',
        providerId: 'antigravity',
        label: '本机默认账号',
        kind: 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT',
        enabled: true,
        isDefault: true,
        authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
        maskedIdentity: 'me@example.com',
        planLabel: 'Pro',
      },
      {
        accountId: 'acct_work',
        providerId: 'antigravity',
        label: '工作账号',
        kind: 'HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED',
        enabled: true,
        isDefault: false,
        authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
        maskedIdentity: 'work@company.com',
        planLabel: 'Team',
      },
    ],
    ...overrides,
  });
}

describe('design/0068 多账号核心契约与 UI 渲染守卫', () => {
  beforeEach(() => {
    useUsageStore.getState().reset();
  });

  it('正交二层作用域键对 default 保持向后兼容，对非默认账号严格隔离', () => {
    expect(normalizeAccountId('')).toBe('default');
    expect(normalizeAccountId('DEFAULT')).toBe('default');
    expect(normalizeAccountId('acct_work')).toBe('acct_work');

    expect(accountScopeKey('antigravity', 'default')).toBe('antigravity');
    expect(accountScopeKey('antigravity', '')).toBe('antigravity');
    expect(accountScopeKey('antigravity', 'acct_work')).toBe('antigravity@acct_work');

    expect(parseUsageScopeKey('antigravity')).toEqual({
      providerId: 'antigravity',
      accountId: 'default',
    });
    expect(parseUsageScopeKey('antigravity@acct_work')).toEqual({
      providerId: 'antigravity',
      accountId: 'acct_work',
    });
  });

  it('useUsageStore 独立隔离同引擎多账号快照并支持单账号精准清理', () => {
    const snapDefault = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      accountId: 'default',
      accountLabel: '本机默认账号',
      displayName: 'Codex',
      supportKind: 'live_plan',
      fetchStatus: 'ok',
      windows: [{ windowId: '5h', usedPercent: 20, isPrimary: true }],
    });
    const snapWork = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      accountId: 'acct_work',
      accountLabel: '工作号',
      displayName: 'Codex',
      supportKind: 'live_plan',
      fetchStatus: 'ok',
      windows: [{ windowId: '5h', usedPercent: 90, isPrimary: true }],
    });

    useUsageStore.setState({
      snapshotsByProvider: {
        codex: snapDefault,
        'codex@acct_work': snapWork,
      },
      quotaAlertsByProvider: {
        'codex@acct_work': {
          providerId: 'codex',
          accountId: 'acct_work',
          accountLabel: '工作号',
          displayName: 'Codex',
          windowId: '5h',
          usedPercent: 90,
          resetsAtUnixMs: 0,
          level: 'warning',
        },
      },
    });

    // 仅清除 acct_work，不得波及 default 账号
    useUsageStore.getState().invalidateProvider('codex', 'acct_work');
    const afterSingle = useUsageStore.getState();
    expect(afterSingle.snapshotsByProvider['codex']).toBeDefined();
    expect(afterSingle.snapshotsByProvider['codex@acct_work']).toBeUndefined();
    expect(afterSingle.quotaAlertsByProvider['codex@acct_work']).toBeUndefined();
  });

  it('一级概览行遵守本机优先零托管噪音与双态可迁移徽章规则', () => {
    const systemOnlyHarness = makeMultiAccountHarness({
      hasSystemBinary: true,
      managedVersion: '',
    });
    const htmlSystemOnly = renderToStaticMarkup(
      <AcpProviderCard
        harness={systemOnlyHarness}
        onOpenAuth={() => {}}
        onOpenDetail={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(htmlSystemOnly).toContain('2 个账号');
    expect(htmlSystemOnly).toContain('详情设置');
    expect(htmlSystemOnly).not.toContain('安装托管版');
    expect(htmlSystemOnly).not.toContain('可迁移至本机');

    const dualHarness = makeMultiAccountHarness({
      hasSystemBinary: true,
      managedVersion: '2.0.9',
    });
    const htmlDual = renderToStaticMarkup(
      <AcpProviderCard
        harness={dualHarness}
        onOpenAuth={() => {}}
        onOpenDetail={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(htmlDual).toContain('可迁移至本机');
  });

  it('二级引擎详情页不含任何引擎级默认模型配置，并严格区分本机单态与双态迁移横幅', () => {
    const engines: readonly HarnessInfo__Output[] = [
      makeMultiAccountHarness({ id: 'antigravity', kind: 'HARNESS_KIND_ANTIGRAVITY' }),
      makeMultiAccountHarness({ id: 'codex', kind: 'HARNESS_KIND_CODEX', displayName: 'Codex' }),
      makeMultiAccountHarness({
        id: 'claude-code',
        kind: 'HARNESS_KIND_CLAUDE_CODE',
        displayName: 'Claude Code',
      }),
      makeMultiAccountHarness({
        id: 'pi',
        kind: 'HARNESS_KIND_PI',
        displayName: 'Pi',
        multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
        accounts: [
          {
            accountId: 'default',
            providerId: 'pi',
            label: '本机默认账号',
            kind: 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT',
            enabled: true,
            isDefault: true,
            authState: 'HARNESS_AUTH_STATE_UNKNOWN',
            maskedIdentity: '',
            planLabel: '',
            authMode: 'oauth',
            authMethods: [],
            supportsLogout: false,
            envKeys: [],
            authHint: '',
            createdUnixMs: '0',
            lastUsedUnixMs: '0',
          },
        ],
      }),
    ];

    for (const h of engines) {
      const html = renderToStaticMarkup(
        <EngineDetailView
          harness={h}
          configEntry={null}
          onBack={() => {}}
          onOpenAuth={() => {}}
          onMutated={() => {}}
        />,
      );
      // 严禁出现引擎级默认模型配置项（遵循用户要求：模型选择归口桌面端本地记忆）
      expect(html).not.toContain('默认模型');
      expect(html).not.toContain('engine-detail-migrate-banner');
      expect(html).not.toContain('下载幽篁托管版');
      expect(html).toContain('返回智能体引擎');
      if (h.id === 'antigravity') {
        expect(html).not.toContain('默认思考深度');
        expect(html).not.toContain('启用内置沙箱');
        expect(html).not.toContain('默认子代理');
      }
      if (h.id === 'pi') {
        // Pi 直接读取本机配置与模型列表，严禁展示登录与账号添加面板
        expect(html).not.toContain('engine-detail-accounts-section');
        expect(html).not.toContain('engine-detail-add-account-btn');
        expect(html).not.toContain('engine-account-auth-btn-default');
      }
    }

    const piCardHtml = renderToStaticMarkup(
      <AcpProviderCard
        harness={makeMultiAccountHarness({
          id: 'pi',
          kind: 'HARNESS_KIND_PI',
          displayName: 'Pi',
          authState: 'HARNESS_AUTH_STATE_REQUIRED',
          multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
        })}
        onOpenAuth={() => {}}
        onOpenDetail={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(piCardHtml).not.toContain('acp-provider-auth-badge');
    expect(piCardHtml).not.toContain('acp-provider-auth-btn');

    const dualHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={makeMultiAccountHarness({ hasSystemBinary: true, managedVersion: '2.0.5' })}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(dualHtml).toContain('engine-detail-migrate-banner');
    expect(dualHtml).toContain('迁移配置并移除托管版');
  });

  it('当后端明确声明 Antigravity 不支持多账号隔离时隐藏添加账号但保留遗留副号可删', () => {
    const unsupportedHtml = renderToStaticMarkup(
      <EngineDetailView
        harness={makeMultiAccountHarness({
          multiAccountSupport: 'HARNESS_MULTI_ACCOUNT_SUPPORT_UNSUPPORTED',
          accounts: [
            {
              accountId: 'default',
              providerId: 'antigravity',
              label: '本机默认账号',
              kind: 'HARNESS_ACCOUNT_KIND_HOST_DEFAULT',
              enabled: true,
              isDefault: true,
              authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
              maskedIdentity: '',
              planLabel: '',
              authMode: 'oauth',
              authMethods: [],
              supportsLogout: false,
              envKeys: [],
              authHint: '',
              createdUnixMs: '0',
              lastUsedUnixMs: '0',
            },
            {
              accountId: 'acct_secondary',
              providerId: 'antigravity',
              label: '我的副号',
              kind: 'HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED',
              enabled: true,
              isDefault: false,
              authState: 'HARNESS_AUTH_STATE_REQUIRED',
              maskedIdentity: '',
              planLabel: '',
              authMode: 'oauth',
              authMethods: [],
              supportsLogout: false,
              envKeys: [],
              authHint: '',
              createdUnixMs: '0',
              lastUsedUnixMs: '0',
            },
          ],
        })}
        configEntry={null}
        onBack={() => {}}
        onOpenAuth={() => {}}
        onMutated={() => {}}
      />,
    );
    expect(unsupportedHtml).not.toContain('engine-detail-add-account-btn');
    expect(unsupportedHtml).toContain('engine-antigravity-single-account-note');
    expect(unsupportedHtml).toContain('engine-account-auth-btn-default');
    expect(unsupportedHtml).not.toContain('engine-account-auth-btn-acct_secondary');
    expect(unsupportedHtml).toContain('engine-account-delete-acct_secondary');
  });

  it('同引擎跨账号续接标记渲染清晰的「已切换账号」标题', () => {
    const html = renderToStaticMarkup(
      <ContinuationMarkerRow
        marker={{
          operationId: 'op-acct-1',
          firstTurnId: 'turn-2',
          markerSeq: '10',
          sourceSegmentId: '1',
          targetSegmentId: '2',
          reason: 'CONTINUATION_REASON_RECIPIENT_CHANGED',
          mode: 'CONTINUATION_MODE_FULL',
          sourceProviderId: 'antigravity',
          sourceAccountId: 'default',
          sourceAccountLabel: '本机默认账号',
          sourceHarnessKind: 'HARNESS_KIND_ANTIGRAVITY',
          sourceModelProvider: '',
          sourceModelId: 'gemini-3-pro',
          targetProviderId: 'antigravity',
          targetAccountId: 'acct_work',
          targetAccountLabel: '工作账号',
          targetHarnessKind: 'HARNESS_KIND_ANTIGRAVITY',
          targetModelProvider: '',
          targetModelId: 'gemini-3-pro',
          targetRecipientLabel: 'Antigravity · 工作账号',
          includedTurnCount: 4,
          throughTurnId: 'turn-1',
          firstSourceMessageId: 'm1',
          lastSourceMessageId: 'm8',
          includedAttachmentNames: [],
          omittedAttachmentNames: [],
          confirmedSummaryText: '',
          createdUnixMs: '1700000000000',
        }}
      />,
    );
    expect(html).toContain('已切换账号 · Antigravity（本机默认账号 → 工作账号）');
  });
});

/**
 * Stage 4D 双语切换与词典对称性单测（右侧协作面板、插件市场、SDUI 壳层、自动化、用量页与通用组件）。
 *
 * @remarks
 * 覆盖 `design/0080` 与 `plan/0080` Batch 4D 交付验收标准：
 * 1. `common.json`、`rightSide.json`、`market.json` 在 `zh-CN` 与 `en-US` 之间键集合 100% 对称、
 *    `{{param}}` 占位符 100% 一致、零空字符串、`en-US` 零中文字符残留；
 * 2. 切换至 `en-US` 后，右侧协作面板、插件壳层/SDUI、插件市场、自动化、用量页与通用组件均正确渲染英文文案且无硬编码中文泄漏。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import zhCommon from '@shared/i18n/locales/zh-CN/common.json';
import enCommon from '@shared/i18n/locales/en-US/common.json';
import zhRightSide from '@shared/i18n/locales/zh-CN/rightSide.json';
import enRightSide from '@shared/i18n/locales/en-US/rightSide.json';
import zhMarket from '@shared/i18n/locales/zh-CN/market.json';
import enMarket from '@shared/i18n/locales/en-US/market.json';
import type {
  MarketListingSummaryDto,
  PluginActionApprovalDto,
  PluginInfoDto,
  PluginViewDocumentDto,
  ProviderQuotaSnapshotDto,
} from '@shared/types/index';

import { changeRendererLanguage } from '@/i18n';
import { QuitGuardHud } from '@/components/common/QuitGuardHud';
import { RightModuleLaunchpad } from '@/features/right-side/RightModuleLaunchpad';
import { FileLoadError } from '@/features/right-side/FileLoadError';
import {
  FILE_GIT_STATUS_META,
  FileGitStatusBadge,
} from '@/features/right-side/files/FileGitStatusBadge';
import { GIT_STATUS_BADGE_MAP } from '@/features/right-side/rightPaneUtils';
import { PluginTrustCard } from '@/features/plugins/PluginTrustCard';
import { PluginActionApprovalBanner } from '@/features/plugins/PluginActionApprovalBanner';
import { SduiRenderer } from '@/features/plugins/sdui/SduiRenderer';
import { MarketDiscoverView } from '@/features/market/MarketDiscoverView';
import { formatListingBundleMeta } from '@/features/market/marketHelpers';
import { AutomationRunHistoryList } from '@/features/automation/AutomationRunHistoryList';
import {
  TRIGGER_KIND_LABEL,
  formatAutomationDuration,
} from '@/features/automation/automationHelpers';
import { QuotaRingCard } from '@/features/usage/QuotaRingCard';
import { UsageRankings } from '@/features/usage/UsageRankings';
import { formatFreshness } from '@/features/usage/usageHelpers';
import { useMarketStore } from '@/stores/market.store';
import { useUiStore } from '@/stores/ui.store';

const CJK_RE = /[\u4e00-\u9fff]/;
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

function flattenLeaves(obj: unknown, prefix = ''): Record<string, string> {
  const result: Record<string, string> = {};
  if (!obj || typeof obj !== 'object') return result;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(result, flattenLeaves(v, key));
    } else if (typeof v === 'string') {
      result[key] = v;
    }
  }
  return result;
}

function extractPlaceholders(value: string): string[] {
  const vars = new Set<string>();
  for (const match of value.matchAll(PLACEHOLDER_RE)) {
    if (match[1]) vars.add(match[1]);
  }
  return [...vars].sort();
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

describe('Stage 4D · 专属双语词典对称性与质量校验', () => {
  const namespaces = [
    { name: 'common', zh: zhCommon, en: enCommon },
    { name: 'rightSide', zh: zhRightSide, en: enRightSide },
    { name: 'market', zh: zhMarket, en: enMarket },
  ] as const;

  for (const { name, zh, en } of namespaces) {
    it(`${name}.json 在 zh-CN 与 en-US 间键集合、占位符 100% 对称且无空值/英文中文泄漏`, () => {
      const zhFlat = flattenLeaves(zh);
      const enFlat = flattenLeaves(en);

      expect(Object.keys(enFlat).sort()).toEqual(Object.keys(zhFlat).sort());
      expect(Object.keys(zhFlat).length).toBeGreaterThan(0);

      for (const [key, zhVal] of Object.entries(zhFlat)) {
        const enVal = enFlat[key] ?? '';
        expect(zhVal.trim(), `zh-CN empty key: ${key}`).not.toBe('');
        expect(enVal.trim(), `en-US empty key: ${key}`).not.toBe('');
        expect(extractPlaceholders(enVal), `placeholder mismatch: ${key}`).toEqual(
          extractPlaceholders(zhVal),
        );
        expect(CJK_RE.test(enVal), `en-US contains CJK at ${key}: ${enVal}`).toBe(false);
      }
    });
  }
});

describe('Stage 4D · en-US 渲染与动态词条切换验证', () => {
  afterEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  it('右侧协作面板（Launchpad / FileLoadError / FileGitStatusBadge / 动态状态表）在 en-US 下无中文泄漏', async () => {
    await changeRendererLanguage('en-US');
    useUiStore.setState({ rightSidePluginSlots: {} });

    const launchpadHtml = renderToStaticMarkup(<RightModuleLaunchpad paneIdx={0} />);
    const launchpadText = stripTags(launchpadHtml);
    expect(launchpadText).toContain('Open Workspace Tool');
    expect(launchpadText).toContain('Changes');
    expect(launchpadText).toContain('Files');
    expect(launchpadText).toContain('Terminal');
    expect(launchpadText).toContain('Browser');
    expect(CJK_RE.test(launchpadText)).toBe(false);

    const errorHtml = renderToStaticMarkup(
      <FileLoadError
        operation="preview"
        message="EACCES permission denied"
        onRetry={vi.fn()}
      />,
    );
    const errorText = stripTags(errorHtml);
    expect(errorText).toContain('Unable to preview file');
    expect(errorText).toContain('Retry');
    expect(CJK_RE.test(errorText)).toBe(false);

    const badgeHtml = renderToStaticMarkup(
      <FileGitStatusBadge status="M" filePath="src/app.ts" onClick={vi.fn()} />,
    );
    expect(badgeHtml).toContain('Modified');
    expect(CJK_RE.test(badgeHtml)).toBe(false);

    expect(FILE_GIT_STATUS_META.M.label).toBe('Modified');
    expect(GIT_STATUS_BADGE_MAP.M.label).toBe('Modified');
  });

  it('通用组件 QuitGuardHud 在 en-US 下渲染英文退出确认提示', async () => {
    await changeRendererLanguage('en-US');

    const html = renderToStaticMarkup(
      <QuitGuardHud
        stateOverride={{
          phase: 'holding',
          sequence: 1,
          holdDurationMs: 800,
          doubleTapWindowMs: 1200,
          startedAt: Date.now() - 320,
          expiresAt: Date.now() + 800,
          holdProgress: 0.4,
          platform: 'darwin',
          confirmReason: null,
        }}
      />,
    );
    const text = stripTags(html);
    expect(text).toContain('Hold');
    expect(text).toContain('⌘');
    expect(text).toContain('Q');
    expect(CJK_RE.test(text)).toBe(false);
  });

  it('插件信任审批卡片、写操作审批横幅与 SDUI 壳层在 en-US 下渲染英文文案', async () => {
    await changeRendererLanguage('en-US');

    const plugin: PluginInfoDto = {
      pluginId: 'acme-review',
      displayName: 'Acme Review',
      version: '1.2.0',
      description: 'Code review assistant',
      source: 'workspace',
      workspaceRoot: '/repo',
      runtimeKind: 'wasm',
      state: 'stopped',
      trusted: false,
      enabled: false,
      manifestHash: 'abc123def456',
      lastError: '',
      abilitiesProvides: [],
      abilitiesUses: [],
      permissions: ['workspace:read', 'workspace:write'],
      grantedPermissions: ['workspace:read'],
      grantRevision: 1,
      pendingSensitivePermissions: ['workspace:write'],
      requiresPermissionReview: false,
      slashCommands: [],
      supportsMention: false,
      supportsCommitMessage: false,
      tools: [],
      links: [],
    };

    const trustHtml = renderToStaticMarkup(<PluginTrustCard plugin={plugin} />);
    const trustText = stripTags(trustHtml);
    expect(trustText).toContain('Acme Review');
    expect(trustText).toContain('Read files in the current project');
    expect(trustText).toMatch(/Trust|Approve/i);
    expect(CJK_RE.test(trustText)).toBe(false);

    const approval: PluginActionApprovalDto = {
      approvalId: 'appr-1',
      pluginId: 'acme-review',
      pluginDisplayName: 'Acme Review',
      actionKind: 'git_stage',
      targetSummary: 'Stage src/index.ts',
      previewDiff: '',
      contentSha256: 'sha256',
      reason: 'Ready to stage',
      projectId: 'proj-1',
      sessionId: 'sess-1',
      mountId: 'mount-1',
      state: 'pending',
      createdUnixMs: Date.now(),
      expiresUnixMs: Date.now() + 60_000,
      resolvedUnixMs: 0,
    };

    const bannerHtml = renderToStaticMarkup(
      <PluginActionApprovalBanner approvals={[approval]} />,
    );
    const bannerText = stripTags(bannerHtml);
    expect(bannerText).toContain('Acme Review');
    expect(bannerText).toContain('Stage src/index.ts');
    expect(bannerText).toContain('Approve');
    expect(CJK_RE.test(bannerText)).toBe(false);

    const sduiDoc: PluginViewDocumentDto = {
      viewId: 'main',
      layoutHash: 'hash-1',
      dataRev: 1,
      title: 'Demo Panel',
      subtitle: '',
      stateJson: '{}',
      root: {
        id: 'empty-root',
        kind: 'empty',
        text: 'No items found',
        children: [],
      },
      footerActions: [],
    };
    const sduiHtml = renderToStaticMarkup(
      <SduiRenderer
        document={sduiDoc}
        state={{}}
        onStateChange={vi.fn()}
        onAction={vi.fn()}
      />,
    );
    const sduiText = stripTags(sduiHtml);
    expect(sduiText).toContain('No items found');
    expect(CJK_RE.test(sduiText)).toBe(false);
  });

  it('插件市场发现页、自动化运行记录与用量页在 en-US 下无硬编码中文泄漏', async () => {
    await changeRendererLanguage('en-US');

    useMarketStore.setState({
      items: [],
      sources: [],
      sourcesLoading: false,
      sourcesError: null,
    });

    const marketHtml = renderToStaticMarkup(
      <MarketDiscoverView
        marketMode="verdor"
        selection={null}
        workspaceRoot=""
        onSelectListing={vi.fn()}
        onGoInstalled={vi.fn()}
        onOpenAddWizard={vi.fn()}
        onOpenSources={vi.fn()}
      />,
    );
    expect(CJK_RE.test(stripTags(marketHtml))).toBe(false);

    const bundleMeta = formatListingBundleMeta({
      skillCount: 2,
      commandCount: 1,
      mcpCount: 1,
      agentCount: 0,
    } as MarketListingSummaryDto);
    expect(bundleMeta).toContain('2');
    expect(CJK_RE.test(bundleMeta)).toBe(false);

    const runsHtml = renderToStaticMarkup(
      <AutomationRunHistoryList
        runs={[]}
        loading={false}
        hasMore={false}
        runDetailById={{}}
        runDetailLoadingId={null}
        onLoadDetail={vi.fn()}
        onLoadMore={vi.fn()}
        onOpenSession={vi.fn()}
      />,
    );
    const runsText = stripTags(runsHtml);
    expect(runsText.length).toBeGreaterThan(0);
    expect(CJK_RE.test(runsText)).toBe(false);
    expect(CJK_RE.test(TRIGGER_KIND_LABEL.manual)).toBe(false);
    expect(CJK_RE.test(formatAutomationDuration(65_000))).toBe(false);

    const snapshot: ProviderQuotaSnapshotDto = {
      providerId: 'claude',
      accountId: 'default',
      accountLabel: '',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      displayName: 'Claude',
      iconKey: 'claude',
      authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
      supportKind: 'live_plan',
      fetchStatus: 'ok',
      planLabel: 'Pro',
      maskedAccount: 'user@example.com',
      windows: [
        {
          windowId: '5h',
          label: '5h window',
          scopeModel: '',
          usedPercent: 35,
          windowDurationMins: 300,
          resetsAtUnixMs: Date.now() + 3_600_000,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 35,
          limitValue: 100,
          unit: 'percent',
          groupId: '',
          applicableModelIds: [],
          observedAtUnixMs: Date.now() - 120_000,
        },
      ],
      extraUsage: null,
      dataSource: 'oauth',
      fetchedAtUnixMs: Date.now() - 120_000,
      cooldownUntilUnixMs: 0,
      statusMessage: '',
      diagnosticCode: '',
      rangeLocalUsage: {
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 200,
        cacheWriteTokens: 0,
        costUsd: 0.12,
        thoughtTokens: 0,
      },
      rangeTurnCount: 3,
      rangeSessionCount: 1,
      windowsComplete: true,
    };

    const quotaHtml = renderToStaticMarkup(
      <QuotaRingCard
        snapshot={snapshot}
        activeRange="7d"
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    const quotaText = stripTags(quotaHtml);
    expect(quotaText).toContain('Claude');
    expect(CJK_RE.test(quotaText)).toBe(false);

    const rankingsHtml = renderToStaticMarkup(
      <UsageRankings
        topModels={[]}
        topProjects={[]}
        selectedProviderId={null}
        onSelectProvider={vi.fn()}
      />,
    );
    const rankingsText = stripTags(rankingsHtml);
    expect(rankingsText.length).toBeGreaterThan(0);
    expect(CJK_RE.test(rankingsText)).toBe(false);

    const freshness = formatFreshness(Date.now() - 120_000, Date.now());
    expect(CJK_RE.test(freshness)).toBe(false);
  });
});

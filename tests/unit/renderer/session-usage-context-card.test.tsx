import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProviderQuotaSnapshotDto } from '@shared/types/index';
import { SessionContextStrip } from '@/features/composer/SessionContextStrip';
import { SessionUsageContextCard } from '@/features/composer/SessionUsageContextCard';
import { ProjectContextCard } from '@/features/right-side/board/ProjectContextCard';
import {
  CONTEXT_USAGE_CRITICAL_PERCENT,
  CONTEXT_USAGE_WARNING_PERCENT,
  resolveContextUsageSeverity,
} from '@/lib/contextUsageSeverity';
import {
  selectApplicableQuotaWindowGroups,
  selectRepresentativeQuotaSummary,
} from '@/features/usage/usageHelpers';

function buildSnapshot(overrides: Partial<ProviderQuotaSnapshotDto> = {}): ProviderQuotaSnapshotDto {
  const now = Date.now();
  return {
    providerId: 'antigravity',
    accountId: 'default',
    accountLabel: '',
    displayName: 'Google Antigravity',
    iconKey: 'antigravity',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    supportKind: 'live_plan',
    planLabel: 'Google AI Ultra',
    maskedAccount: 'u***@verdor.dev',
    fetchStatus: 'ok',
    statusMessage: '',
    diagnosticCode: '',
    extraUsage: null,
    dataSource: 'oauth_api',
    fetchedAtUnixMs: now - 15_000,
    cooldownUntilUnixMs: 0,
    windowsComplete: true,
    windows: [
      {
        windowId: 'gemini_7d',
        label: '每周',
        scopeModel: 'Gemini Models',
        usedPercent: 77,
        windowDurationMins: 10080,
        resetsAtUnixMs: now + 26 * 3600_000,
        pacing: 'fast',
        isPrimary: false,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: 'gemini_models',
        applicableModelIds: [],
        observedAtUnixMs: now - 15_000,
      },
      {
        windowId: 'gemini_5h',
        label: '5 小时',
        scopeModel: 'Gemini Models',
        usedPercent: 12,
        windowDurationMins: 300,
        resetsAtUnixMs: now + 90 * 60_000,
        pacing: 'steady',
        isPrimary: true,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: 'gemini_models',
        applicableModelIds: [],
        observedAtUnixMs: now - 15_000,
      },
      {
        windowId: 'claude_7d',
        label: '每周',
        scopeModel: 'Claude and GPT models',
        usedPercent: 0,
        windowDurationMins: 10080,
        resetsAtUnixMs: now + 5 * 86400_000,
        pacing: 'steady',
        isPrimary: false,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: 'claude_and_gpt_models',
        applicableModelIds: [],
        observedAtUnixMs: now - 15_000,
      },
    ],
    rangeLocalUsage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      thoughtTokens: 0,
      costUsd: 0,
    },
    rangeTurnCount: 0,
    rangeSessionCount: 0,
    ...overrides,
  };
}

describe('SessionUsageContextCard 合并浮卡与当前模型额度精准过滤', () => {
  it('Antigravity 使用 Gemini 时仅展示 Gemini 额度组，隐藏 Claude/GPT 组；切至 Claude 时仅展示 Claude/GPT 组', () => {
    const snap = buildSnapshot();
    const now = Date.now();

    const geminiSelection = selectApplicableQuotaWindowGroups({
      snapshot: snap,
      modelId: 'gemini-4-neon',
    });
    expect(geminiSelection.matchedCurrentModel).toBe(true);
    expect(geminiSelection.filteredOutGroupCount).toBe(1);
    expect(geminiSelection.groups).toHaveLength(1);
    expect(geminiSelection.groups[0]?.groupName).toBe('Gemini Models');
    expect(geminiSelection.groups[0]?.windows).toHaveLength(2);

    const claudeSelection = selectApplicableQuotaWindowGroups({
      snapshot: snap,
      modelId: 'claude-opus-4-6',
    });
    expect(claudeSelection.matchedCurrentModel).toBe(true);
    expect(claudeSelection.filteredOutGroupCount).toBe(1);
    expect(claudeSelection.groups).toHaveLength(1);
    expect(claudeSelection.groups[0]?.groupName).toBe('Claude and GPT models');

    const html = renderToStaticMarkup(
      React.createElement(SessionUsageContextCard, {
        showContext: true,
        showQuota: true,
        effectiveContextUsage: {
          usedTokens: 132_000,
          maxTokens: 512_000,
          inputTokens: 120_000,
          outputTokens: 3_000,
          cacheReadTokens: 9_000,
          modelDisplayName: 'Gemini Neon',
        },
        sessionUsage: {
          inputTokens: 600_000,
          outputTokens: 20_000,
          cacheReadTokens: 180_000,
          cacheWriteTokens: 0,
          thoughtTokens: 0,
          costUsd: 0,
        },
        latestTurnUsage: null,
        isCtxUnmatched: false,
        ctxPct: 26,
        ctxNearLimit: false,
        effectiveProviderId: 'antigravity',
        effectiveModelId: 'gemini-4-neon',
        resolvedModelMeta: null,
        bindingModelId: 'gemini-4-neon',
        bindingScopeProviderId: 'antigravity',
        savingBinding: false,
        bindingError: null,
        manualFillOpen: false,
        onSetManualFillOpen: () => {},
        onBindCatalogCandidate: async () => {},
        onSaveManualContextWindow: async () => {},
        engineSettingsLabel: '前往 Antigravity 设置',
        onOpenEngineSettings: () => {},
        onClose: () => {},
        providerSnapshot: snap,
        displayName: 'Google Antigravity',
        effectiveAccountLabel: '本机默认账号',
        enabledAccountCount: 1,
        quotaSummary: selectRepresentativeQuotaSummary({
          snapshot: snap,
          modelId: 'gemini-4-neon',
          nowMs: now,
        }),
        applicableQuota: geminiSelection,
        otherCachedAccounts: [],
        onRefreshAccount: () => {},
        isRefreshingProvider: false,
        isCoolingDown: false,
        compactCooldownText: '',
        fullCooldownText: '',
        onManualRefreshQuota: () => {},
        nowMs: now,
      }),
    );

    expect(html).toContain('data-slot="context-strip-window-section"');
    expect(html).toContain('data-slot="context-strip-segmented-bar"');
    expect(html).toContain('data-slot="context-strip-usage-summary"');
    expect(html).toContain('data-slot="context-strip-quota-section"');
    expect(html).toContain('data-slot="context-strip-quota-mode-toggle"');
    expect(html).toContain('data-slot="context-strip-quota-current-badge"');
    expect(html).toContain('Google AI Ultra');
    expect(html).toContain('Gemini Models');
    expect(html).toContain('23%');
    expect(html).toContain('88%');
    expect(html).not.toContain('Claude and GPT models');
  });

  it('Claude Code 同时存在公共窗口与 Sonnet/Opus 专属窗口时，仅保留公共窗口与当前模型对应窗口', () => {
    const now = Date.now();
    const ccSnap = buildSnapshot({
      providerId: 'claude-code',
      displayName: 'Claude Code',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      planLabel: 'Max',
      windows: [
        {
          windowId: 'five_hour',
          label: '5 小时',
          scopeModel: '',
          usedPercent: 20,
          windowDurationMins: 300,
          resetsAtUnixMs: now + 3600_000,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: '',
          applicableModelIds: [],
          observedAtUnixMs: now - 5_000,
        },
        {
          windowId: 'seven_day_sonnet',
          label: 'Sonnet 7 天',
          scopeModel: 'Sonnet',
          usedPercent: 35,
          windowDurationMins: 10080,
          resetsAtUnixMs: now + 86400_000,
          pacing: 'steady',
          isPrimary: false,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: 'sonnet',
          applicableModelIds: [],
          observedAtUnixMs: now - 5_000,
        },
        {
          windowId: 'seven_day_opus',
          label: 'Opus 7 天',
          scopeModel: 'Opus',
          usedPercent: 90,
          windowDurationMins: 10080,
          resetsAtUnixMs: now + 86400_000,
          pacing: 'critical',
          isPrimary: false,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: 'opus',
          applicableModelIds: [],
          observedAtUnixMs: now - 5_000,
        },
      ],
    });

    const sonnetSel = selectApplicableQuotaWindowGroups({
      snapshot: ccSnap,
      modelId: 'anthropic::claude-sonnet-4-6',
    });
    const sonnetIds = sonnetSel.groups.flatMap((g) => g.windows.map((w) => w.windowId));
    expect(sonnetIds).toEqual(['five_hour', 'seven_day_sonnet']);

    const opusSel = selectApplicableQuotaWindowGroups({
      snapshot: ccSnap,
      modelId: 'claude-opus-4-6',
    });
    const opusIds = opusSel.groups.flatMap((g) => g.windows.map((w) => w.windowId));
    expect(opusIds).toEqual(['five_hour', 'seven_day_opus']);
  });

  it('看板与输入舱底栏/浮卡共享统一上下文变色阈值（<75% 主色 / 75%–89% 琥珀 / >=90% 红色）', () => {
    expect(CONTEXT_USAGE_WARNING_PERCENT).toBe(75);
    expect(CONTEXT_USAGE_CRITICAL_PERCENT).toBe(90);

    expect(resolveContextUsageSeverity(74)).toBe('normal');
    expect(resolveContextUsageSeverity(75)).toBe('warning');
    expect(resolveContextUsageSeverity(89)).toBe('warning');
    expect(resolveContextUsageSeverity(90)).toBe('critical');
    expect(resolveContextUsageSeverity(100)).toBe('critical');
    expect(resolveContextUsageSeverity(95, true)).toBe('normal');

    const renderBoard = (contextPercent: number) =>
      renderToStaticMarkup(
        React.createElement(ProjectContextCard, {
          project: {
            name: 'VerdorDesktop',
            nodeLabel: '本机',
            workspaceRoleLabel: '独立工作区',
            branch: 'master',
            effectiveCwd: '/repo/VerdorDesktop',
            contextPercent,
            harnessLabel: 'Bamboo',
            modelLabel: 'Sonnet 4.6',
            instructionFiles: [],
            tokensLabel: '',
            costLabel: '',
            pendingApprovalCount: 0,
          },
        }),
      );

    const renderStrip = (usedTokens: number) =>
      renderToStaticMarkup(
        React.createElement(SessionContextStrip, {
          mode: 'chat',
          contextUsage: {
            usedTokens,
            maxTokens: 100_000,
          },
        }),
      );

    // 74%：两处均为 normal（主色）
    expect(renderBoard(74)).toContain('data-context-severity="normal"');
    const strip74 = renderStrip(74_000);
    expect(strip74).toContain('data-context-severity="normal"');
    expect(strip74).toContain('stroke="var(--primary)"');

    // 75%：两处同步进入 warning（熟琥珀）
    const board75 = renderBoard(75);
    expect(board75).toContain('data-context-severity="warning"');
    expect(board75).toContain('text-amber');
    const strip75 = renderStrip(75_000);
    expect(strip75).toContain('data-context-severity="warning"');
    expect(strip75).toContain('stroke="var(--verdor-amber)"');

    // 90%：两处同步进入 critical（朱砂红）
    const board90 = renderBoard(90);
    expect(board90).toContain('data-context-severity="critical"');
    expect(board90).toContain('text-destructive');
    const strip90 = renderStrip(90_000);
    expect(strip90).toContain('data-context-severity="critical"');
    expect(strip90).toContain('stroke="var(--destructive)"');
    expect(strip90).toContain('text-destructive');
    expect(strip90).toContain('bg-destructive/10');

    // 合并详情浮卡在 90% 时同样切至红色
    const card90 = renderToStaticMarkup(
      React.createElement(SessionUsageContextCard, {
        showContext: true,
        showQuota: false,
        effectiveContextUsage: { usedTokens: 90_000, maxTokens: 100_000 },
        sessionUsage: null,
        latestTurnUsage: null,
        isCtxUnmatched: false,
        ctxPct: 90,
        ctxNearLimit: true,
        effectiveProviderId: 'bamboo',
        effectiveModelId: 'claude-sonnet-4-6',
        resolvedModelMeta: null,
        bindingModelId: 'claude-sonnet-4-6',
        bindingScopeProviderId: 'bamboo',
        savingBinding: false,
        bindingError: null,
        manualFillOpen: false,
        onSetManualFillOpen: () => {},
        onBindCatalogCandidate: async () => {},
        onSaveManualContextWindow: async () => {},
        engineSettingsLabel: '前往设置',
        onOpenEngineSettings: () => {},
        onClose: () => {},
        providerSnapshot: null,
        displayName: 'Bamboo',
        effectiveAccountLabel: '默认',
        enabledAccountCount: 1,
        quotaSummary: { kind: 'none' },
        applicableQuota: {
          groups: [],
          matchedCurrentModel: false,
          filteredOutGroupCount: 0,
        },
        otherCachedAccounts: [],
        onRefreshAccount: () => {},
        isRefreshingProvider: false,
        isCoolingDown: false,
        compactCooldownText: '',
        fullCooldownText: '',
        onManualRefreshQuota: () => {},
        nowMs: Date.now(),
      }),
    );
    expect(card90).toContain('data-slot="context-strip-card-percent" data-context-severity="critical"');
    expect(card90).toContain('text-destructive');
    expect(card90).toContain('bg-destructive');
  });
});

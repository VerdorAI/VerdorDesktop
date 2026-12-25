/**
 * 幽篁「用量与订阅额度」（Usage）双栏工作台、路由参数校验、语义色阶、配额环卡片、
 * 右侧详情抽屉与旧版节点优雅降级单元测试（`design/0056`、`plan/0059`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domAnimation } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 渲染环境下直读最新 Zustand 状态快照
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
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useLocation: () => ({ pathname: '/nodes/local/usage', search: {} }),
    useNavigate: () => vi.fn(),
  };
});

import {
  normalizeUsageTimeRange,
  toProtoUsageTimeRange,
  type ProviderQuotaSnapshotDto,
  type ProviderUsageDetailDto,
  type UsageOverviewDto,
} from '@shared/types/index';
import { validateUsageSearch } from '@/app/routes';
import {
  CompactLocalUsageCard,
  QuotaRingCard,
  UsageCanvas,
  UsageRSide,
  buildRateLimitNotice,
  buildTokenComposition,
  computeWindowExpectedRemainingPercent,
  formatDayKeyFull,
  formatDayKeyShort,
  formatFreshness,
  formatQuotaWindowLabel,
  formatResetCountdown,
  formatUsageRangeLabel,
  formatUsageTokens,
  formatUsageUsd,
  getQuotaPacingMeta,
  getQuotaSeverityMeta,
} from '@/features/usage';
import { UsageSidebarPanel } from '@/features/usage/UsageSidebarPanel';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { clearUsageLocalCache, useUsageStore } from '@/stores/usage.store';

const FIXED_NOW_MS = Date.UTC(2026, 11, 13, 10, 0, 0);

function makeClaudeSnapshot(
  overrides?: Partial<ProviderQuotaSnapshotDto>,
): ProviderQuotaSnapshotDto {
  return {
    providerId: 'claude-code',
    accountId: 'default',
    accountLabel: '',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    displayName: 'Claude Code',
    iconKey: 'claude',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    supportKind: 'live_plan',
    fetchStatus: 'ok',
    planLabel: 'Max 5x',
    maskedAccount: 'x***@verdor.dev',
    windows: [
      {
        windowId: 'five_hour',
        label: 'five_hour',
        scopeModel: '',
        usedPercent: 78,
        windowDurationMins: 300,
        resetsAtUnixMs: FIXED_NOW_MS + (2 * 60 + 14) * 60_000,
        pacing: 'fast',
        isPrimary: true,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: '',
        applicableModelIds: [],
        observedAtUnixMs: FIXED_NOW_MS - 120_000,
      },
      {
        windowId: 'seven_day',
        label: 'seven_day',
        scopeModel: '',
        usedPercent: 46,
        windowDurationMins: 10080,
        resetsAtUnixMs: FIXED_NOW_MS + 4 * 24 * 60 * 60_000,
        pacing: 'steady',
        isPrimary: true,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: '',
        applicableModelIds: [],
        observedAtUnixMs: FIXED_NOW_MS - 120_000,
      },
      {
        windowId: 'seven_day_sonnet',
        label: 'seven_day_sonnet',
        scopeModel: 'Sonnet',
        usedPercent: 32,
        windowDurationMins: 10080,
        resetsAtUnixMs: FIXED_NOW_MS + 4 * 24 * 60 * 60_000,
        pacing: 'steady',
        isPrimary: false,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: 'sonnet',
        applicableModelIds: ['claude-sonnet-4-6'],
        observedAtUnixMs: FIXED_NOW_MS - 120_000,
      },
    ],
    extraUsage: {
      enabled: true,
      usedAmount: 12.5,
      limitAmount: 50,
      currency: 'USD',
      remainingCredits: 37.5,
    },
    dataSource: 'live_stream',
    fetchedAtUnixMs: FIXED_NOW_MS - 120_000,
    cooldownUntilUnixMs: 0,
    statusMessage: '',
    diagnosticCode: '',
    rangeLocalUsage: {
      inputTokens: 6_200_000,
      outputTokens: 1_800_000,
      cacheReadTokens: 14_500_000,
      cacheWriteTokens: 0,
      costUsd: 70.2,
      thoughtTokens: 0,
    },
    rangeTurnCount: 84,
    rangeSessionCount: 11,
    windowsComplete: true,
    ...overrides,
  };
}

function makeBambooByokSnapshot(): ProviderQuotaSnapshotDto {
  return {
    providerId: 'bamboo',
    accountId: 'default',
    accountLabel: '',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    displayName: 'Bamboo',
    iconKey: 'bamboo',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    supportKind: 'pay_as_you_go',
    fetchStatus: 'unsupported',
    planLabel: 'API Key',
    maskedAccount: '',
    windows: [],
    extraUsage: null,
    dataSource: 'local',
    fetchedAtUnixMs: FIXED_NOW_MS - 60_000,
    cooldownUntilUnixMs: 0,
    statusMessage: '',
    diagnosticCode: '',
    rangeLocalUsage: {
      inputTokens: 2_400_000,
      outputTokens: 800_000,
      cacheReadTokens: 1_200_000,
      cacheWriteTokens: 0,
      costUsd: 16.4,
      thoughtTokens: 100_000,
    },
    rangeTurnCount: 38,
    rangeSessionCount: 5,
    windowsComplete: null,
  };
}

function makeLocalOnlySnapshot(): ProviderQuotaSnapshotDto {
  return {
    providerId: 'pi',
    accountId: 'default',
    accountLabel: '',
    harnessKind: 'HARNESS_KIND_PI',
    displayName: 'Pi',
    iconKey: 'pi',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    supportKind: 'local_only',
    fetchStatus: 'unsupported',
    planLabel: '',
    maskedAccount: '',
    windows: [],
    extraUsage: null,
    dataSource: 'local',
    fetchedAtUnixMs: FIXED_NOW_MS - 60_000,
    cooldownUntilUnixMs: 0,
    statusMessage: '',
    diagnosticCode: '',
    rangeLocalUsage: {
      inputTokens: 420_000,
      outputTokens: 110_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
      thoughtTokens: 0,
    },
    rangeTurnCount: 20,
    rangeSessionCount: 2,
    windowsComplete: null,
  };
}

function makeOverview(): UsageOverviewDto {
  return {
    providers: [makeClaudeSnapshot(), makeBambooByokSnapshot(), makeLocalOnlySnapshot()],
    unsignedProviderCount: 3,
    localSummary: {
      total: {
        inputTokens: 11_200_000,
        outputTokens: 3_400_000,
        cacheReadTokens: 32_000_000,
        cacheWriteTokens: 2_000_000,
        costUsd: 96.4,
        thoughtTokens: 0,
      },
      cacheHitRate: 0.742,
      totalTurns: 142,
      activeSessions: 18,
      activeProviders: 3,
      hasEstimatedCost: true,
    },
    dailyBuckets: [
      {
        dayKey: '2026-12-12',
        total: {
          inputTokens: 3_000_000,
          outputTokens: 900_000,
          cacheReadTokens: 8_000_000,
          cacheWriteTokens: 0,
          costUsd: 24.1,
          thoughtTokens: 0,
        },
        turnCount: 35,
        byProvider: {
          'claude-code': {
            inputTokens: 2_000_000,
            outputTokens: 600_000,
            cacheReadTokens: 6_000_000,
            cacheWriteTokens: 0,
            costUsd: 18.5,
            thoughtTokens: 0,
          },
          bamboo: {
            inputTokens: 1_000_000,
            outputTokens: 300_000,
            cacheReadTokens: 2_000_000,
            cacheWriteTokens: 0,
            costUsd: 5.6,
            thoughtTokens: 0,
          },
        },
      },
    ],
    topModels: [
      {
        providerId: 'claude-code',
        providerDisplayName: 'Claude Code',
        iconKey: 'claude',
        modelId: 'claude-opus-4-6',
        usage: {
          inputTokens: 6_200_000,
          outputTokens: 1_800_000,
          cacheReadTokens: 14_500_000,
          cacheWriteTokens: 0,
          costUsd: 70.2,
          thoughtTokens: 0,
        },
        turnCount: 84,
        costEstimated: true,
      },
    ],
    topProjects: [
      {
        projectId: 'proj-verdor',
        displayName: 'VerdorDesktop',
        usage: {
          inputTokens: 8_000_000,
          outputTokens: 2_100_000,
          cacheReadTokens: 20_000_000,
          cacheWriteTokens: 0,
          costUsd: 64.0,
          thoughtTokens: 0,
        },
        sessionCount: 12,
        turnCount: 98,
      },
      {
        projectId: '',
        displayName: '',
        usage: {
          inputTokens: 1_200_000,
          outputTokens: 400_000,
          cacheReadTokens: 2_000_000,
          cacheWriteTokens: 0,
          costUsd: 8.5,
          thoughtTokens: 0,
        },
        sessionCount: 6,
        turnCount: 44,
      },
    ],
    generatedAtUnixMs: FIXED_NOW_MS - 30_000,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useUsageStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({ activeNodeId: 'local' });
});

describe('Usage 路由校验与纯辅助语义映射（design/0056）', () => {
  it('validateUsageSearch 与 Proto 五档有界时间范围双向转换放行合法 range/provider 并剔除无界 all 及脏参数', () => {
    for (const r of ['today', 'yesterday', '24h', '7d', '30d'] as const) {
      expect(validateUsageSearch({ range: r, provider: 'claude-code' })).toEqual({
        range: r,
        provider: 'claude-code',
      });
      expect(normalizeUsageTimeRange(toProtoUsageTimeRange(r))).toBe(r);
    }
    expect(formatUsageRangeLabel('today')).toBe('今天');
    expect(formatUsageRangeLabel('yesterday')).toBe('昨天');
    expect(formatUsageRangeLabel('24h')).toBe('近 24 小时');
    expect(formatDayKeyShort('2026-12-25T14:00')).toBe('14:00');
    expect(formatDayKeyFull('2026-12-25T14:00')).toBe('12 月 25 日 14:00');
    expect(formatDayKeyShort('2026-12-25')).toBe('12/25');
    expect(formatDayKeyFull('2026-12-25')).toBe('12 月 25 日');

    expect(validateUsageSearch({ range: '30d' })).toEqual({ range: '30d' });
    // 无界 all 已移除以杜绝 SQLite 全表扫描，URL 传入 range=all 时被安全剔除
    expect(validateUsageSearch({ range: 'all', provider: ' codex ' })).toEqual({
      provider: 'codex',
    });
    expect(
      validateUsageSearch({
        range: '90d',
        provider: '   ',
      }),
    ).toEqual({});
    expect(
      validateUsageSearch({
        provider: 'x'.repeat(200),
      }),
    ).toEqual({});
  });

  it('三段语义色阶、节奏微标、窗口名映射与倒计时格式化准确且零原始键泄漏', () => {
    expect(getQuotaSeverityMeta(42)).toMatchObject({
      tier: 'normal',
      strokeVar: 'var(--primary)',
    });
    expect(getQuotaSeverityMeta(78)).toMatchObject({
      tier: 'warning',
      strokeVar: 'var(--verdor-amber)',
    });
    expect(getQuotaSeverityMeta(95)).toMatchObject({
      tier: 'critical',
      strokeVar: 'var(--destructive)',
    });

    expect(getQuotaPacingMeta('steady', 40).label).toBe('节奏平稳');
    expect(getQuotaPacingMeta('fast', 75).label).toBe('消耗偏快');
    expect(getQuotaPacingMeta('critical', 92).label).toBe('接近上限');
    expect(getQuotaPacingMeta('critical', 100).label).toBe('已达上限');

    const rawCases: ReadonlyArray<[string, string]> = [
      ['five_hour', '5 小时'],
      ['seven_day', '7 天'],
      ['seven_day_sonnet', 'Sonnet 7 天'],
      ['seven_day_opus', 'Opus 7 天'],
      ['monthly_premium', '本月优质请求'],
      ['primary', '额度窗口'],
      ['secondary', '额度窗口'],
      ['unknown_custom_bucket', '额度窗口'],
    ];
    for (const [windowId, expected] of rawCases) {
      const mapped = formatQuotaWindowLabel({ windowId, label: windowId, scopeModel: '' });
      expect(mapped).toBe(expected);
      expect(mapped).not.toMatch(/five_hour|seven_day|primary|secondary|monthly_premium/);
    }

    expect(formatUsageTokens(48_600_000)).toBe('48.6M');
    expect(formatUsageTokens(84_200)).toBe('84.2k');
    expect(formatUsageTokens(320)).toBe('320');
    expect(formatUsageUsd(96.4)).toBe('$96.40');
    expect(formatUsageUsd(0)).toBe('—');
    expect(formatResetCountdown(FIXED_NOW_MS + (2 * 60 + 14) * 60_000, FIXED_NOW_MS)).toBe(
      '2 小时 14 分后重置',
    );
    expect(formatFreshness(FIXED_NOW_MS - 20_000, FIXED_NOW_MS)).toBe('刚刚更新');
    expect(formatFreshness(FIXED_NOW_MS - 5 * 60_000, FIXED_NOW_MS)).toBe('更新于 5 分钟前');
    expect(buildRateLimitNotice(FIXED_NOW_MS + 12 * 60_000, FIXED_NOW_MS)).toBe(
      '查询过于频繁，已保留上次记录，将于 12 分钟后可再次刷新',
    );

    // 窗口时间流逝预期剩余百分比边界与四色 Token 构成归集
    const halfElapsed = computeWindowExpectedRemainingPercent(
      { windowDurationMins: 300, resetsAtUnixMs: FIXED_NOW_MS + 150 * 60_000 },
      FIXED_NOW_MS,
    );
    expect(halfElapsed).toBeCloseTo(50, 1);
    expect(
      computeWindowExpectedRemainingPercent(
        { windowDurationMins: 0, resetsAtUnixMs: FIXED_NOW_MS + 60_000 },
        FIXED_NOW_MS,
      ),
    ).toBeNull();
    expect(
      computeWindowExpectedRemainingPercent(
        { windowDurationMins: 300, resetsAtUnixMs: FIXED_NOW_MS - 1_000 },
        FIXED_NOW_MS,
      ),
    ).toBeNull();

    const comp = buildTokenComposition({
      inputTokens: 20,
      outputTokens: 10,
      cacheReadTokens: 60,
      cacheWriteTokens: 0,
      thoughtTokens: 10,
      costUsd: 1,
    });
    expect(comp.map((s) => [s.key, Math.round(s.percent)])).toEqual([
      ['cacheRead', 60],
      ['input', 20],
      ['output', 10],
      ['thought', 10],
    ]);
  });
});

describe('QuotaRingCard 与 CompactLocalUsageCard 渲染契约', () => {
  it('双窗口订阅卡渲染 2 枚环形仪、白话窗口名与节奏微标，且不暴露原始协议键', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuotaRingCard, {
        snapshot: makeClaudeSnapshot(),
        activeRange: '7d',
        selected: true,
        nowMs: FIXED_NOW_MS,
        onSelect: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="quota-ring-card"');
    expect(html).toContain('Claude Code');
    expect(html).toContain('Max 5x');
    expect(html).toContain('x***@verdor.dev');
    expect(html).toContain('5 小时');
    expect(html).toContain('7 天');
    expect(html).toContain('Sonnet');
    // 多组订阅卡（默认 + Sonnet）渲染完整分组进度条，绝不截断第 3 个窗口
    expect(html).toContain('data-slot="quota-grouped-bars"');
    expect(html).toContain('剩余 22%');
    expect(html).toContain('剩余 54%');
    expect(html).toContain('剩余 68%');
    // 单组主环显示剩余百分比（78% 已用 -> 22% 剩余；46% 已用 -> 54% 剩余）
    const singleGroupClaude = makeClaudeSnapshot({
      windows: makeClaudeSnapshot().windows.slice(0, 2),
    });
    const ringHtml = renderToStaticMarkup(
      React.createElement(QuotaRingCard, {
        snapshot: singleGroupClaude,
        activeRange: '7d',
        selected: false,
        nowMs: FIXED_NOW_MS,
        onSelect: vi.fn(),
      }),
    );
    expect(ringHtml).toContain('22%');
    expect(ringHtml).toContain('54%');
    expect(ringHtml).toContain('剩余');
    expect(ringHtml).toContain('消耗偏快');
    expect(ringHtml).toContain('节奏平稳');
    expect(ringHtml).toContain('2 小时 14 分后重置');
    expect(ringHtml).not.toContain('five_hour');
    expect(ringHtml).not.toContain('seven_day');
  });

  it('多模型组四窗卡片完整渲染全部 4 个窗口（零截断）与未知重置时间', () => {
    const agyGrouped = makeClaudeSnapshot({
      providerId: 'antigravity',
      displayName: 'Google Antigravity',
      planLabel: 'Google AI',
      windows: [
        {
          windowId: 'gemini:5h',
          label: '5 小时',
          scopeModel: 'Gemini Models',
          usedPercent: 28,
          windowDurationMins: 300,
          resetsAtUnixMs: FIXED_NOW_MS + 68 * 60_000,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: 'gemini_models',
          applicableModelIds: [],
          observedAtUnixMs: FIXED_NOW_MS - 60_000,
        },
        {
          windowId: 'gemini:7d',
          label: '7 天',
          scopeModel: 'Gemini Models',
          usedPercent: 19,
          windowDurationMins: 10080,
          resetsAtUnixMs: FIXED_NOW_MS + 3 * 24 * 60 * 60_000,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: 'gemini_models',
          applicableModelIds: [],
          observedAtUnixMs: FIXED_NOW_MS - 60_000,
        },
        {
          windowId: '3p:5h',
          label: '5 小时',
          scopeModel: 'Claude and GPT models',
          usedPercent: 96,
          windowDurationMins: 300,
          resetsAtUnixMs: 0,
          pacing: 'critical',
          isPrimary: true,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: 'claude_and_gpt_models',
          applicableModelIds: [],
          observedAtUnixMs: FIXED_NOW_MS - 60_000,
        },
        {
          windowId: '3p:7d',
          label: '7 天',
          scopeModel: 'Claude and GPT models',
          usedPercent: 44,
          windowDurationMins: 10080,
          resetsAtUnixMs: 0,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 0,
          limitValue: 0,
          unit: 'percent',
          groupId: 'claude_and_gpt_models',
          applicableModelIds: [],
          observedAtUnixMs: FIXED_NOW_MS - 60_000,
        },
      ],
    });

    const html = renderToStaticMarkup(
      React.createElement(QuotaRingCard, {
        snapshot: agyGrouped,
        activeRange: '7d',
        selected: false,
        nowMs: FIXED_NOW_MS,
        onSelect: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="quota-grouped-bars"');
    expect(html).toContain('Gemini Models');
    expect(html).toContain('Claude and GPT models');
    expect(html).toContain('剩余 72%');
    expect(html).toContain('剩余 81%');
    expect(html).toContain('即将用尽');
    expect(html).toContain('剩余 4%');
    expect(html).toContain('剩余 56%');
    expect(html).toContain('重置时间未知');
  });

  it('BYOK 与本地记录卡绝不渲染伪造配额环，并展示准确白话副文', () => {
    const byokHtml = renderToStaticMarkup(
      React.createElement(CompactLocalUsageCard, {
        snapshot: makeBambooByokSnapshot(),
        activeRange: '7d',
        selected: false,
        onSelect: vi.fn(),
      }),
    );
    expect(byokHtml).toContain('data-slot="compact-local-usage-card"');
    expect(byokHtml).toContain('按量计费');
    expect(byokHtml).toContain('该助手按量计费，无周期限额');
    expect(byokHtml).not.toContain('quota-ring-gauge');
    expect(byokHtml).not.toContain('verdor-trend-echart');

    const localHtml = renderToStaticMarkup(
      React.createElement(CompactLocalUsageCard, {
        snapshot: makeLocalOnlySnapshot(),
        activeRange: '7d',
        selected: false,
        onSelect: vi.fn(),
      }),
    );
    expect(localHtml).toContain('本地记录');
    expect(localHtml).toContain('暂未开放实时额度，仅统计本地消耗');
    expect(localHtml).not.toContain('quota-ring-gauge');
  });
});

describe('UsageRSide 右侧详情抽屉与三段式异常反馈', () => {
  it('展示全部配额窗口、模型明细、Top 5 高消耗对话，以及限流三段式折叠技术详情', () => {
    const rateLimitedSnap = makeClaudeSnapshot({
      fetchStatus: 'rate_limited',
      cooldownUntilUnixMs: FIXED_NOW_MS + 8 * 60_000,
      diagnosticCode: 'UPSTREAM_429',
    });

    const detail: ProviderUsageDetailDto = {
      snapshot: rateLimitedSnap,
      models: [
        {
          providerId: 'claude-code',
          providerDisplayName: 'Claude Code',
          iconKey: 'claude',
          modelId: 'claude-opus-4-6',
          usage: {
            inputTokens: 4_000_000,
            outputTokens: 1_200_000,
            cacheReadTokens: 10_000_000,
            cacheWriteTokens: 0,
            costUsd: 48.5,
            thoughtTokens: 300_000,
          },
          turnCount: 42,
          costEstimated: true,
        },
      ],
      topSessions: [
        {
          sessionId: 'sess-1',
          title: '实现用量与订阅额度画布',
          projectName: 'VerdorDesktop',
          modelId: 'claude-opus-4-6',
          usage: {
            inputTokens: 1_500_000,
            outputTokens: 450_000,
            cacheReadTokens: 3_000_000,
            cacheWriteTokens: 0,
            costUsd: 16.2,
            thoughtTokens: 0,
          },
          updatedUnixMs: FIXED_NOW_MS - 15 * 60_000,
        },
      ],
      dailyBuckets: [],
    };

    const html = renderToStaticMarkup(
      React.createElement(UsageRSide, {
        providerId: 'claude-code',
        snapshot: rateLimitedSnap,
        detail,
        activeRange: '7d',
        loading: false,
        error: null,
        refreshing: false,
        nowMs: FIXED_NOW_MS,
        onClose: vi.fn(),
        onRefreshProvider: vi.fn(),
        onOpenSession: vi.fn(),
        onManageAuth: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="usage-rside"');
    expect(html).toContain('5 小时');
    expect(html).toContain('7 天');
    expect(html).toContain('剩余 22%');
    expect(html).toContain('已用 78%');
    expect(html).toContain('套餐外用量与余额');
    expect(html).toContain('data-slot="usage-rside-degraded-notice"');
    expect(html).toContain('查询过于频繁，已保留上次记录，将于 8 分钟后可再次刷新');
    expect(html).toContain('data-slot="usage-rside-diagnostic-details"');
    expect(html).toContain('技术详情');
    expect(html).toContain('UPSTREAM_429');
    expect(html).toContain('claude-opus-4-6');
    expect(html).toContain('实现用量与订阅额度画布');
    expect(html).toContain('管理登录与配置');
  });

  it('鉴权失效态呈现前往登录入口与折叠技术详情', () => {
    const authExpiredSnap = makeClaudeSnapshot({
      fetchStatus: 'auth_expired',
      diagnosticCode: 'AUTH_EXPIRED',
    });

    const html = renderToStaticMarkup(
      React.createElement(UsageRSide, {
        providerId: 'claude-code',
        snapshot: authExpiredSnap,
        detail: null,
        activeRange: '7d',
        loading: false,
        error: null,
        refreshing: false,
        nowMs: FIXED_NOW_MS,
        onClose: vi.fn(),
        onRefreshProvider: vi.fn(),
        onOpenSession: vi.fn(),
        onManageAuth: vi.fn(),
      }),
    );

    expect(html).toContain('登录状态已失效，请重新登录后查看额度');
    expect(html).toContain('前往登录');
    expect(html).toContain('技术详情');
    expect(html).toContain('AUTH_EXPIRED');
  });
});

describe('UsageCanvas 无框总账、专属导览侧栏、单智能体详单与旧版节点降级', () => {
  it('全局总览与专属 UsageSidebarPanel 完整渲染六档周期、无框英雄指标、双模趋势、订阅余量横表与双栏对账，且点击智能体原位切换宽轴详单', () => {
    useConnectionStore.setState({ activeNodeId: 'local' });
    useUsageStore.setState({
      overview: makeOverview(),
      activeRange: '7d',
      chartMetric: 'tokens',
      selectedProviderId: null,
      unsupportedByOldDaemon: false,
      loading: false,
      error: null,
    });

    const sidebarHtml = renderToStaticMarkup(
      React.createElement(UsageSidebarPanel, { integrated: true }),
    );
    expect(sidebarHtml).toContain('data-slot="usage-sidebar-panel"');
    expect(sidebarHtml).toContain('全局总览');
    expect(sidebarHtml).toContain('订阅额度');
    expect(sidebarHtml).toContain('按量与本地记录');
    expect(sidebarHtml).toContain('Claude Code');
    expect(sidebarHtml).toContain('22%');
    expect(sidebarHtml).toContain('Bamboo');

    const overviewHtml = renderToStaticMarkup(
      React.createElement(
        LazyMotion,
        { features: domAnimation },
        React.createElement(UsageCanvas),
      ),
    );

    expect(overviewHtml).toContain('data-slot="usage-canvas"');
    expect(overviewHtml).toContain('用量总览');
    expect(overviewHtml).toContain('今天');
    expect(overviewHtml).toContain('昨天');
    expect(overviewHtml).toContain('近 24 小时');
    expect(overviewHtml).toContain('7 天');
    expect(overviewHtml).toContain('30 天');
    expect(overviewHtml).not.toContain('data-slot="usage-range-tab-all"');
    expect(overviewHtml).toContain('刷新额度');
    expect(overviewHtml).toContain('订阅剩余额度');
    expect(overviewHtml).toContain('按量与本地记录');
    expect(overviewHtml).toContain('还有 3 个助手未登录 · 前往设置');
    expect(overviewHtml).toContain('总消耗 Token');
    expect(overviewHtml).toContain('48.6M');
    expect(overviewHtml).toContain('缓存命中率');
    expect(overviewHtml).toContain('74.2%');
    expect(overviewHtml).toContain('估算费用');
    expect(overviewHtml).toContain('$96.40');
    expect(overviewHtml).toContain('按公开单价估算，订阅内不另扣费');
    expect(overviewHtml).toContain('活跃回合');
    expect(overviewHtml).toContain('142 轮');
    expect(overviewHtml).toContain('按智能体与模型');
    expect(overviewHtml).toContain('按项目分布');
    expect(overviewHtml).toContain('自由对话');
    expect(overviewHtml).toContain('data-slot="usage-token-composition"');
    expect(overviewHtml).toContain('Token 构成分布');
    expect(overviewHtml).toContain('面积趋势');
    expect(overviewHtml).toContain('堆叠柱图');
    expect(overviewHtml).not.toContain('data-slot="usage-rside"');

    // 选中具体智能体时，顶栏展示面包屑返回「全局总览」，主舞台原位渲染单智能体宽轴详单
    useUsageStore.setState({ selectedProviderId: 'claude-code' });
    const detailStageHtml = renderToStaticMarkup(
      React.createElement(
        LazyMotion,
        { features: domAnimation },
        React.createElement(UsageCanvas),
      ),
    );
    expect(detailStageHtml).toContain('data-slot="usage-back-overview-btn"');
    expect(detailStageHtml).toContain('全局总览');
    expect(detailStageHtml).toContain('Claude Code');
    expect(detailStageHtml).toContain('data-slot="usage-rside"');
  });

  it('UsageRSide 在 detail.dailyBuckets 存在有效消耗时渲染单助手趋势微图区块', () => {
    const snap = makeClaudeSnapshot();
    const detailWithTrend: ProviderUsageDetailDto = {
      snapshot: snap,
      models: [],
      topSessions: [],
      dailyBuckets: makeOverview().dailyBuckets,
    };
    const html = renderToStaticMarkup(
      React.createElement(UsageRSide, {
        providerId: 'claude-code',
        snapshot: snap,
        detail: detailWithTrend,
        activeRange: '7d',
        loading: false,
        error: null,
        refreshing: false,
        nowMs: FIXED_NOW_MS,
        onClose: vi.fn(),
        onRefreshProvider: vi.fn(),
        onOpenSession: vi.fn(),
        onManageAuth: vi.fn(),
      }),
    );
    expect(html).toContain('data-slot="usage-rside-trend-section"');
    expect(html).toContain('Claude Code 趋势');
  });

  it('旧版节点返回 UNIMPLEMENTED 时呈现温和升级引导且无红屏报错', () => {
    useConnectionStore.setState({ activeNodeId: 'legacy-node' });
    useUsageStore.setState({
      overview: null,
      unsupportedByOldDaemon: true,
      loading: false,
      error: null,
    });

    const html = renderToStaticMarkup(
      React.createElement(
        LazyMotion,
        { features: domAnimation },
        React.createElement(UsageCanvas),
      ),
    );

    expect(html).toContain('data-slot="usage-unsupported-card"');
    expect(html).toContain('当前节点版本暂不支持用量总览，升级节点后即可查看');
    expect(html).not.toContain('data-slot="usage-error-card"');
  });

  it('首帧冷启动加载且无本地缓存时渲染加载骨架而非误报「暂无消耗记录」；命中前端缓存时首帧直出缓存卡片并伴随后台同步指示', () => {
    useConnectionStore.setState({ activeNodeId: 'local-cold' });
    useUsageStore.setState({
      overview: null,
      activeRange: '7d',
      unsupportedByOldDaemon: false,
      loading: true,
      error: null,
    });

    const uncachedHtml = renderToStaticMarkup(
      React.createElement(
        LazyMotion,
        { features: domAnimation },
        React.createElement(UsageCanvas),
      ),
    );
    expect(uncachedHtml).toContain('data-slot="usage-quota-loading-skeleton"');
    expect(uncachedHtml).toContain('data-slot="usage-local-loading-skeleton"');
    expect(uncachedHtml).not.toContain('所选时间范围内暂无每日消耗记录');
    expect(uncachedHtml).not.toContain('所选时间范围内暂无模型消耗记录');

    // 注入本地缓存后，即便内存 store.overview 仍为 null 且正在 loading，首帧也直接渲染缓存卡片与图表
    const storageMap = new Map<string, string>();
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        get length() {
          return storageMap.size;
        },
        clear: () => storageMap.clear(),
        getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
        key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
        removeItem: (k: string) => storageMap.delete(k),
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
      },
    });
    try {
      storageMap.set(
        'verdor.usage.cache.v1',
        JSON.stringify({
          'local-cold': {
            overviewsByRange: { '7d': makeOverview() },
            snapshotsByProvider: {},
            detailsByKey: {},
            updatedAtUnixMs: FIXED_NOW_MS,
          },
        }),
      );

      const cachedHtml = renderToStaticMarkup(
        React.createElement(
          LazyMotion,
          { features: domAnimation },
          React.createElement(UsageCanvas),
        ),
      );
      expect(cachedHtml).toContain('data-slot="usage-syncing-spinner"');
      expect(cachedHtml).toContain('Claude Code');
      expect(cachedHtml).toContain('48.6M');
      expect(cachedHtml).toContain('VerdorDesktop');
      expect(cachedHtml).not.toContain('data-slot="usage-quota-loading-skeleton"');
      expect(cachedHtml).not.toContain('所选时间范围内暂无每日消耗记录');
    } finally {
      clearUsageLocalCache();
      if (prevStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevStorage);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }
  });
});

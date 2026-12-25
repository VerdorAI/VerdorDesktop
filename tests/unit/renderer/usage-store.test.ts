/**
 * 幽篁「用量与订阅额度」双运行时归一化、防切节点串包、旧版守护进程降级与实时预警状态库单测（`plan/0059` Wave 2A）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeProviderQuotaSnapshot,
  normalizeProviderUsageDetail,
  normalizeQuotaThresholdNotice,
  normalizeRefreshProviderQuota,
  normalizeUsageOverview,
  normalizeUsageTimeRange,
  toProtoUsageTimeRange,
  type NoticeFrame__Output,
  type ProviderQuotaSnapshotDto,
  type UsageOverviewDto,
} from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import {
  getProviderUsageDetailViaConnect,
  getUsageOverviewViaConnect,
  refreshProviderQuotaViaConnect,
} from '@/platform/web/service-rpc';
import { normalizeNoticeFrame } from '@/platform/web/streams';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import {
  clearUsageLocalCache,
  deriveQuotaAlertLevel,
  readCachedUsageOverview,
  useUsageStore,
} from '@/stores/usage.store';

function makeSnapshot(
  overrides: Partial<ProviderQuotaSnapshotDto> = {},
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
    planLabel: 'Max',
    maskedAccount: 'x***@example.com',
    windows: [
      {
        windowId: '5h',
        label: '5 小时窗口',
        scopeModel: '',
        usedPercent: 42,
        windowDurationMins: 300,
        resetsAtUnixMs: 1_750_000_000_000,
        pacing: 'steady',
        isPrimary: true,
        usedValue: 42,
        limitValue: 100,
        unit: '%',
        groupId: '',
        applicableModelIds: [],
        observedAtUnixMs: 1_749_990_000_000,
      },
    ],
    extraUsage: null,
    dataSource: 'oauth_usage_api',
    fetchedAtUnixMs: 1_749_990_000_000,
    cooldownUntilUnixMs: 1_749_990_180_000,
    statusMessage: '',
    diagnosticCode: '',
    rangeLocalUsage: {
      inputTokens: 120_000,
      outputTokens: 30_000,
      cacheReadTokens: 80_000,
      cacheWriteTokens: 10_000,
      costUsd: 1.45,
      thoughtTokens: 5_000,
    },
    rangeTurnCount: 18,
    rangeSessionCount: 4,
    windowsComplete: true,
    ...overrides,
  };
}

function makeOverview(overrides: Partial<UsageOverviewDto> = {}): UsageOverviewDto {
  return {
    providers: [makeSnapshot()],
    unsignedProviderCount: 1,
    localSummary: {
      total: {
        inputTokens: 120_000,
        outputTokens: 30_000,
        cacheReadTokens: 80_000,
        cacheWriteTokens: 10_000,
        costUsd: 1.45,
        thoughtTokens: 5_000,
      },
      cacheHitRate: 0.4,
      totalTurns: 18,
      activeSessions: 4,
      activeProviders: 1,
      hasEstimatedCost: true,
    },
    dailyBuckets: [
      {
        dayKey: '2026-12-13',
        total: {
          inputTokens: 120_000,
          outputTokens: 30_000,
          cacheReadTokens: 80_000,
          cacheWriteTokens: 10_000,
          costUsd: 1.45,
          thoughtTokens: 5_000,
        },
        turnCount: 18,
        byProvider: {
          'claude-code': {
            inputTokens: 120_000,
            outputTokens: 30_000,
            cacheReadTokens: 80_000,
            cacheWriteTokens: 10_000,
            costUsd: 1.45,
            thoughtTokens: 5_000,
          },
        },
      },
    ],
    topModels: [],
    topProjects: [],
    generatedAtUnixMs: 1_749_990_000_000,
    ...overrides,
  };
}

function setActiveNode(nodeId: string): void {
  useConnectionStore.setState({
    activeNodeId: nodeId,
    connection: {
      ...INITIAL_CONNECTION_STATE,
      status: 'connected',
      endpointAddress: `https://${nodeId}.local`,
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  setVerdorClientForTests(null);
  useUsageStore.getState().reset();
  useSessionStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('Usage DTO 与 Connect-Web 协议归一化（incidents/0004）', () => {
  it('对 Connect-Web 省略空 repeated 字段、默认标量值与 null 安全补齐默认值', () => {
    const emptyOverview = normalizeUsageOverview({});
    expect(emptyOverview).toEqual({
      providers: [],
      unsignedProviderCount: 0,
      localSummary: {
        total: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0,
          thoughtTokens: 0,
        },
        cacheHitRate: 0,
        totalTurns: 0,
        activeSessions: 0,
        activeProviders: 0,
        hasEstimatedCost: false,
      },
      dailyBuckets: [],
      topModels: [],
      topProjects: [],
      generatedAtUnixMs: 0,
    });
    expect(normalizeUsageOverview(null)).toEqual(emptyOverview);

    expect(normalizeRefreshProviderQuota({})).toEqual({
      providers: [],
      refreshedCount: 0,
      skippedCooldownCount: 0,
    });

    expect(normalizeProviderUsageDetail({})).toEqual({
      snapshot: null,
      models: [],
      topSessions: [],
      dailyBuckets: [],
    });
  });

  it('同时兼容 Proto 枚举字符串名称、数字枚举值与字符串化 64 位整数', () => {
    const byNames = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      harnessKind: 'HARNESS_KIND_CODEX',
      displayName: 'Codex',
      authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
      supportKind: 'QUOTA_SUPPORT_KIND_LIVE_PLAN',
      fetchStatus: 'QUOTA_FETCH_STATUS_RATE_LIMITED',
      fetchedAtUnixMs: '1750000123000',
      cooldownUntilUnixMs: '1750000303000',
      windows: [
        {
          windowId: 'primary',
          label: '5h',
          usedPercent: '88.5',
          resetsAtUnixMs: '1750010000000',
          pacing: 'QUOTA_PACING_STATE_FAST',
          isPrimary: true,
        },
      ],
      rangeLocalUsage: {
        inputTokens: '987654',
        outputTokens: '12345',
        cacheReadTokens: '456789',
        costUsd: '3.25',
      },
    });

    expect(byNames.harnessKind).toBe('HARNESS_KIND_CODEX');
    expect(byNames.authState).toBe('HARNESS_AUTH_STATE_AUTHENTICATED');
    expect(byNames.supportKind).toBe('live_plan');
    expect(byNames.fetchStatus).toBe('rate_limited');
    expect(byNames.fetchedAtUnixMs).toBe(1_750_000_123_000);
    expect(byNames.cooldownUntilUnixMs).toBe(1_750_000_303_000);
    expect(byNames.windows[0]?.usedPercent).toBe(88.5);
    expect(byNames.windows[0]?.pacing).toBe('fast');
    expect(byNames.windows[0]?.resetsAtUnixMs).toBe(1_750_010_000_000);
    expect(byNames.rangeLocalUsage.inputTokens).toBe(987_654);
    expect(byNames.rangeLocalUsage.costUsd).toBe(3.25);

    const byNumbers = normalizeProviderQuotaSnapshot({
      provider_id: 'claude-code',
      harness_kind: 5,
      auth_state: 2,
      support_kind: 2,
      fetch_status: 4,
      windows: [{ window_id: '7d', used_percent: 96, pacing: 3 }],
    });

    expect(byNumbers.providerId).toBe('claude-code');
    expect(byNumbers.harnessKind).toBe('HARNESS_KIND_CLAUDE_CODE');
    expect(byNumbers.authState).toBe('HARNESS_AUTH_STATE_AUTHENTICATED');
    expect(byNumbers.supportKind).toBe('pay_as_you_go');
    expect(byNumbers.fetchStatus).toBe('auth_expired');
    expect(byNumbers.windows[0]?.pacing).toBe('critical');
    expect(toProtoUsageTimeRange('today')).toBe('USAGE_TIME_RANGE_TODAY');
    expect(toProtoUsageTimeRange('yesterday')).toBe('USAGE_TIME_RANGE_YESTERDAY');
    expect(toProtoUsageTimeRange('24h')).toBe('USAGE_TIME_RANGE_24H');
    expect(toProtoUsageTimeRange('7d')).toBe('USAGE_TIME_RANGE_7D');
    expect(toProtoUsageTimeRange('30d')).toBe('USAGE_TIME_RANGE_30D');
    expect(normalizeUsageTimeRange('USAGE_TIME_RANGE_ALL')).toBe('30d');
    expect(normalizeUsageTimeRange(3)).toBe('30d');
  });

  it('Connect-Web RPC 包装正确映射 UsageService 路径、枚举参数与空响应', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof globalThis.fetch;

    const endpoint = {
      baseUrl: 'https://daemon.test',
      bearerToken: 'tok_test',
      fetchImpl: mockFetch,
    };

    const overview = await getUsageOverviewViaConnect(endpoint, { range: '30d', tzOffsetMinutes: 480 });
    expect(overview.providers).toEqual([]);
    expect(calls[0]).toEqual({
      url: 'https://daemon.test/verdor.core.v1.UsageService/GetUsageOverview',
      body: {
        range: 'USAGE_TIME_RANGE_30D',
        tzOffsetMinutes: 480,
        includeUnsignedProviders: false,
      },
    });

    const refreshed = await refreshProviderQuotaViaConnect(endpoint, {
      providerId: 'codex',
      force: true,
    });
    expect(refreshed.providers).toEqual([]);
    expect(calls[1]).toEqual({
      url: 'https://daemon.test/verdor.core.v1.UsageService/RefreshProviderQuota',
      body: { providerId: 'codex', force: true },
    });

    const detail = await getProviderUsageDetailViaConnect(endpoint, {
      providerId: 'claude-code',
      range: '24h',
      tzOffsetMinutes: 480,
    });
    expect(detail.snapshot).toBeNull();
    expect(detail.models).toEqual([]);
    expect(calls[2]).toEqual({
      url: 'https://daemon.test/verdor.core.v1.UsageService/GetProviderUsageDetail',
      body: {
        providerId: 'claude-code',
        range: 'USAGE_TIME_RANGE_24H',
        tzOffsetMinutes: 480,
      },
    });
  });

  it('Connect-Web normalizeNoticeFrame 正确识别 snake_case quota_threshold 并补齐 payload', () => {
    const frame = normalizeNoticeFrame({
      notice_id: '99',
      timestamp_unix_ms: '1750000999000',
      quota_threshold: {
        provider_id: 'codex',
        display_name: 'Codex',
        window_id: '5h',
        used_percent: 87.4,
        resets_at_unix_ms: '1750010000000',
        level: 'warning',
      },
    });

    expect(frame.payload).toBe('quotaThreshold');
    expect(frame.quotaThreshold).toEqual({
      providerId: 'codex',
      displayName: 'Codex',
      windowId: '5h',
      usedPercent: 87.4,
      resetsAtUnixMs: '1750010000000',
      level: 'warning',
    });
  });
});

describe('useUsageStore 状态守卫、降级与实时预警', () => {
  it('切节点在途回包被 (nodeKey, requestGen) 守卫严格丢弃（incidents/0008）', async () => {
    setActiveNode('node-a');

    let resolveNodeA!: (value: UsageOverviewDto) => void;
    const nodeAPromise = new Promise<UsageOverviewDto>((resolve) => {
      resolveNodeA = resolve;
    });

    setVerdorClientForTests({
      getUsageOverview: vi.fn(() => nodeAPromise),
    } as unknown as VerdorClient);

    const inflight = useUsageStore.getState().loadOverview('7d');
    expect(useUsageStore.getState().loading).toBe(true);

    // 请求尚未返回前切换节点至 node-b
    setActiveNode('node-b');

    resolveNodeA(makeOverview({ unsignedProviderCount: 9 }));
    const res = await inflight;

    expect(res).toBeNull();
    expect(useUsageStore.getState().overview).toBeNull();
    expect(useUsageStore.getState().quotaAlertsByProvider).toEqual({});
  });

  it('高频切换时间窗时旧代次慢回包不会覆盖新代次结果', async () => {
    setActiveNode('node-a');

    let resolve7d!: (v: UsageOverviewDto) => void;
    let resolve30d!: (v: UsageOverviewDto) => void;
    const getUsageOverview = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<UsageOverviewDto>((r) => {
            resolve7d = r;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<UsageOverviewDto>((r) => {
            resolve30d = r;
          }),
      );

    setVerdorClientForTests({ getUsageOverview } as unknown as VerdorClient);

    const p7 = useUsageStore.getState().loadOverview('7d');
    const p30 = useUsageStore.getState().loadOverview('30d');

    resolve30d(makeOverview({ unsignedProviderCount: 30 }));
    await p30;
    expect(useUsageStore.getState().overview?.unsignedProviderCount).toBe(30);

    // 后返回的旧代次 7d 结果必须被丢弃
    resolve7d(makeOverview({ unsignedProviderCount: 7 }));
    await p7;
    expect(useUsageStore.getState().overview?.unsignedProviderCount).toBe(30);
    expect(useUsageStore.getState().activeRange).toBe('30d');
  });

  it('连接旧版 Daemon 遇到 UNIMPLEMENTED 时优雅降级且不崩溃', async () => {
    setActiveNode('legacy-node');
    setVerdorClientForTests({
      getUsageOverview: vi.fn(async () => {
        throw new Error('[gRPC UNIMPLEMENTED] unknown service verdor.core.v1.UsageService');
      }),
    } as unknown as VerdorClient);

    const res = await useUsageStore.getState().loadOverview();
    expect(res).toBeNull();
    expect(useUsageStore.getState().unsupportedByOldDaemon).toBe(true);
    expect(useUsageStore.getState().error).toBeNull();
    expect(useUsageStore.getState().loading).toBe(false);
    expect(useUsageStore.getState().overview).toBeNull();

    // HTTP 404（Connect-Web 旧版节点）同样优雅降级
    useUsageStore.getState().reset();
    setVerdorClientForTests({
      getUsageOverview: vi.fn(async () => {
        throw new Error('Connect RPC verdor.core.v1.UsageService/GetUsageOverview 失败 (HTTP 404)');
      }),
    } as unknown as VerdorClient);

    await useUsageStore.getState().loadOverview();
    expect(useUsageStore.getState().unsupportedByOldDaemon).toBe(true);
    expect(useUsageStore.getState().error).toBeNull();
  });

  it('从 overview.providers 与实时 WatchNotices 准确推导 >=75%/85%/95% 水位预警', async () => {
    expect(deriveQuotaAlertLevel(74.9)).toBeNull();
    expect(deriveQuotaAlertLevel(75)).toBe('elevated');
    expect(deriveQuotaAlertLevel(85)).toBe('warning');
    expect(deriveQuotaAlertLevel(95)).toBe('critical');

    setActiveNode('node-a');
    setVerdorClientForTests({
      getUsageOverview: vi.fn(async () =>
        makeOverview({
          providers: [
            makeSnapshot({
              providerId: 'calm',
              displayName: 'Calm',
              windows: [
                {
                  windowId: '5h',
                  label: '5h',
                  scopeModel: '',
                  usedPercent: 40,
                  windowDurationMins: 300,
                  resetsAtUnixMs: 1000,
                  pacing: 'steady',
                  isPrimary: true,
                  usedValue: 40,
                  limitValue: 100,
                  unit: '%',
                  groupId: '',
                  applicableModelIds: [],
                  observedAtUnixMs: 0,
                },
              ],
            }),
            makeSnapshot({
              providerId: 'elevated-p',
              displayName: 'Elevated',
              windows: [
                {
                  windowId: '5h',
                  label: '5h',
                  scopeModel: '',
                  usedPercent: 78,
                  windowDurationMins: 300,
                  resetsAtUnixMs: 2000,
                  pacing: 'steady',
                  isPrimary: true,
                  usedValue: 78,
                  limitValue: 100,
                  unit: '%',
                  groupId: '',
                  applicableModelIds: [],
                  observedAtUnixMs: 0,
                },
              ],
            }),
            makeSnapshot({
              providerId: 'warn-p',
              displayName: 'Warning',
              windows: [
                {
                  windowId: '5h',
                  label: '5h',
                  scopeModel: '',
                  usedPercent: 88,
                  windowDurationMins: 300,
                  resetsAtUnixMs: 3000,
                  pacing: 'fast',
                  isPrimary: true,
                  usedValue: 88,
                  limitValue: 100,
                  unit: '%',
                  groupId: '',
                  applicableModelIds: [],
                  observedAtUnixMs: 0,
                },
              ],
            }),
            makeSnapshot({
              providerId: 'crit-p',
              displayName: 'Critical',
              windows: [
                {
                  windowId: '7d',
                  label: '7d',
                  scopeModel: '',
                  usedPercent: 97,
                  windowDurationMins: 10080,
                  resetsAtUnixMs: 4000,
                  pacing: 'critical',
                  isPrimary: false,
                  usedValue: 97,
                  limitValue: 100,
                  unit: '%',
                  groupId: '',
                  applicableModelIds: [],
                  observedAtUnixMs: 0,
                },
              ],
            }),
          ],
        }),
      ),
    } as unknown as VerdorClient);

    await useUsageStore.getState().loadOverview();
    const alerts = useUsageStore.getState().quotaAlertsByProvider;
    expect(alerts.calm).toBeUndefined();
    expect(alerts['elevated-p']?.level).toBe('elevated');
    expect(alerts['warn-p']?.level).toBe('warning');
    expect(alerts['crit-p']?.level).toBe('critical');

    // 验证通过 WatchNotices 路径（useSessionStore.handleNotice）实时更新预警
    const noticeFrame: NoticeFrame__Output = {
      noticeId: '42',
      timestampUnixMs: '1750001000000',
      payload: 'quotaThreshold',
      quotaThreshold: {
        providerId: 'codex',
        accountId: 'default',
        accountLabel: '',
        displayName: 'Codex',
        windowId: '5h',
        usedPercent: 96,
        resetsAtUnixMs: '1750015000000',
        level: 'critical',
      },
    };
    useSessionStore.getState().handleNotice(noticeFrame);

    expect(useUsageStore.getState().quotaAlertsByProvider.codex).toEqual({
      providerId: 'codex',
      accountId: 'default',
      accountLabel: '',
      displayName: 'Codex',
      windowId: '5h',
      usedPercent: 96,
      resetsAtUnixMs: 1_750_015_000_000,
      level: 'critical',
    });

    // 直接调用 applyQuotaThresholdNotice 归一化缺省 level
    useUsageStore
      .getState()
      .applyQuotaThresholdNotice(
        normalizeQuotaThresholdNotice({
          providerId: 'gemini',
          displayName: 'Gemini',
          windowId: 'daily',
          usedPercent: 86,
          resetsAtUnixMs: '1750020000000',
        }),
      );
    expect(useUsageStore.getState().quotaAlertsByProvider.gemini?.level).toBe('warning');
  });

  it('refreshQuota 将刷新后的快照精准合并回 overview、detailByProvider 与 quotaAlertsByProvider', async () => {
    setActiveNode('node-a');
    const initialClaude = makeSnapshot({
      providerId: 'claude-code',
      displayName: 'Claude Code',
      windows: [
        {
          windowId: '5h',
          label: '5h',
          scopeModel: '',
          usedPercent: 88,
          windowDurationMins: 300,
          resetsAtUnixMs: 1000,
          pacing: 'fast',
          isPrimary: true,
          usedValue: 88,
          limitValue: 100,
          unit: '%',
          groupId: '',
          applicableModelIds: [],
          observedAtUnixMs: 0,
        },
      ],
    });
    const initialCodex = makeSnapshot({
      providerId: 'codex',
      harnessKind: 'HARNESS_KIND_CODEX',
      displayName: 'Codex',
      windows: [
        {
          windowId: '5h',
          label: '5h',
          scopeModel: '',
          usedPercent: 25,
          windowDurationMins: 300,
          resetsAtUnixMs: 2000,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 25,
          limitValue: 100,
          unit: '%',
          groupId: '',
          applicableModelIds: [],
          observedAtUnixMs: 0,
        },
      ],
    });

    const refreshedClaude = makeSnapshot({
      providerId: 'claude-code',
      displayName: 'Claude Code',
      fetchedAtUnixMs: 1_750_005_000_000,
      windows: [
        {
          windowId: '5h',
          label: '5h',
          scopeModel: '',
          usedPercent: 12, // 窗口已重置，低于 75%
          windowDurationMins: 300,
          resetsAtUnixMs: 9999,
          pacing: 'steady',
          isPrimary: true,
          usedValue: 12,
          limitValue: 100,
          unit: '%',
          groupId: '',
          applicableModelIds: [],
          observedAtUnixMs: 0,
        },
      ],
    });

    setVerdorClientForTests({
      getUsageOverview: vi.fn(async () =>
        makeOverview({ providers: [initialClaude, initialCodex] }),
      ),
      getProviderUsageDetail: vi.fn(async () => ({
        snapshot: initialClaude,
        models: [],
        topSessions: [],
        dailyBuckets: [],
      })),
      refreshProviderQuota: vi.fn(async () => ({
        providers: [refreshedClaude],
        refreshedCount: 1,
        skippedCooldownCount: 0,
      })),
    } as unknown as VerdorClient);

    await useUsageStore.getState().loadOverview();
    await useUsageStore.getState().loadProviderDetail('claude-code');
    expect(useUsageStore.getState().quotaAlertsByProvider['claude-code']?.level).toBe('warning');

    const refreshed = await useUsageStore.getState().refreshQuota('claude-code', true);
    expect(refreshed?.refreshedCount).toBe(1);

    const state = useUsageStore.getState();
    expect(state.refreshingIds).toEqual([]);
    expect(state.overview?.providers).toHaveLength(2);
    expect(
      state.overview?.providers.find((p) => p.providerId === 'claude-code')?.windows[0]
        ?.usedPercent,
    ).toBe(12);
    expect(
      state.overview?.providers.find((p) => p.providerId === 'codex')?.windows[0]?.usedPercent,
    ).toBe(25);
    expect(state.detailByProvider['claude-code']?.snapshot?.windows[0]?.usedPercent).toBe(12);
    // 重置后低于 75% 自动清除预警
    expect(state.quotaAlertsByProvider['claude-code']).toBeUndefined();
  });

  it('setActiveRange 联动重载总览与当前打开的单助手详情', async () => {
    setActiveNode('node-a');
    const getUsageOverview = vi.fn(async () => makeOverview());
    const getProviderUsageDetail = vi.fn(async () => ({
      snapshot: makeSnapshot(),
      models: [],
      topSessions: [],
      dailyBuckets: [],
    }));
    setVerdorClientForTests({
      getUsageOverview,
      getProviderUsageDetail,
    } as unknown as VerdorClient);

    useUsageStore.getState().setSelectedProviderId('claude-code');
    useUsageStore.getState().setActiveRange('30d');

    await vi.waitFor(() => {
      expect(getUsageOverview).toHaveBeenCalledWith(
        expect.objectContaining({ range: '30d' }),
      );
      expect(getProviderUsageDetail).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'claude-code', range: '30d' }),
      );
    });
  });

  it('前端本地 SWR 缓存：重置/重开后立即回显上次缓存数据，新回包到达后无缝同步更新且按节点与时间窗隔离', async () => {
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
      setActiveNode('node-a');
      const initial7d = makeOverview({
        unsignedProviderCount: 2,
        providers: [
          makeSnapshot({
            providerId: 'antigravity',
            displayName: 'Google Antigravity',
            windows: [
              {
                windowId: 'gemini:5h',
                label: '5 小时',
                scopeModel: 'Gemini',
                usedPercent: 35,
                windowDurationMins: 300,
                resetsAtUnixMs: 1_750_000_000_000,
                pacing: 'steady',
                isPrimary: true,
                usedValue: 35,
                limitValue: 100,
                unit: '%',
                groupId: 'gemini',
                applicableModelIds: [],
                observedAtUnixMs: 1_749_990_000_000,
              },
            ],
          }),
        ],
      });
      const initial30d = makeOverview({ unsignedProviderCount: 5 });

      setVerdorClientForTests({
        getUsageOverview: vi.fn(async ({ range }: { range: string }) =>
          range === '30d' ? initial30d : initial7d,
        ),
      } as unknown as VerdorClient);

      await useUsageStore.getState().loadOverview('7d');
      await useUsageStore.getState().loadOverview('30d');
      expect(readCachedUsageOverview('node-a', '7d')?.unsignedProviderCount).toBe(2);
      expect(readCachedUsageOverview('node-a', '30d')?.unsignedProviderCount).toBe(5);

      // 模拟应用重开 / 重连导致内存态 reset，重新进入用量页发起异步刷新
      useUsageStore.getState().reset();
      expect(useUsageStore.getState().overview).toBeNull();

      let resolveFresh!: (val: UsageOverviewDto) => void;
      setVerdorClientForTests({
        getUsageOverview: vi.fn(
          () =>
            new Promise<UsageOverviewDto>((resolve) => {
              resolveFresh = resolve;
            }),
        ),
      } as unknown as VerdorClient);

      const inflight = useUsageStore.getState().loadOverview('7d');
      // RPC 尚未返回时，已立即同步回显上次缓存的 overview 与 snapshotsByProvider，绝不闪空
      expect(useUsageStore.getState().loading).toBe(true);
      expect(useUsageStore.getState().overview?.unsignedProviderCount).toBe(2);
      expect(useUsageStore.getState().snapshotsByProvider['antigravity']?.windows[0]?.usedPercent).toBe(35);

      // 新回包到达后无缝替换为最新数据并更新本地缓存
      const fresh7d = makeOverview({
        unsignedProviderCount: 0,
        providers: [
          makeSnapshot({
            providerId: 'antigravity',
            displayName: 'Google Antigravity',
            windows: [
              {
                windowId: 'gemini:5h',
                label: '5 小时',
                scopeModel: 'Gemini',
                usedPercent: 48,
                windowDurationMins: 300,
                resetsAtUnixMs: 1_750_000_000_000,
                pacing: 'steady',
                isPrimary: true,
                usedValue: 48,
                limitValue: 100,
                unit: '%',
                groupId: 'gemini',
                applicableModelIds: [],
                observedAtUnixMs: 1_749_995_000_000,
              },
            ],
          }),
        ],
      });
      resolveFresh(fresh7d);
      await inflight;

      expect(useUsageStore.getState().loading).toBe(false);
      expect(useUsageStore.getState().overview?.unsignedProviderCount).toBe(0);
      expect(useUsageStore.getState().snapshotsByProvider['antigravity']?.windows[0]?.usedPercent).toBe(48);
      expect(readCachedUsageOverview('node-a', '7d')?.providers[0]?.windows[0]?.usedPercent).toBe(48);

      // 切换到尚未缓存的 node-b 时，绝不串用 node-a 的缓存数据
      setActiveNode('node-b');
      useUsageStore.getState().reset();
      const pendingNodeB = useUsageStore.getState().loadOverview('7d');
      expect(useUsageStore.getState().overview).toBeNull();
      expect(useUsageStore.getState().snapshotsByProvider).toEqual({});
      resolveFresh(makeOverview({ unsignedProviderCount: 9 }));
      await pendingNodeB;

      // 登出或账号切换 invalidateProvider 同步清除对应本地缓存，防止旧数字回显
      setActiveNode('node-a');
      useUsageStore.getState().invalidateProvider('antigravity');
      expect(readCachedUsageOverview('node-a', '7d')?.providers).toEqual([]);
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

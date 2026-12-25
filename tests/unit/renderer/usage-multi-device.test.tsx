// @vitest-environment node
/**
 * 幽篁「用量与订阅额度」（Usage）多设备聚合与精确去重单元测试（`plan/0086` Stage 4B、`design/0082 §7.3`）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  DeviceRecord,
  ProviderQuotaSnapshotDto,
  UsageMetricsDto,
  UsageOverviewDto,
} from '@shared/types/index';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  aggregateUsageOverviews,
  isValidQuotaIdentityHash,
  useUsageStore,
} from '@/stores/usage.store';

function makeMetrics(patch: Partial<UsageMetricsDto> = {}): UsageMetricsDto {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    thoughtTokens: 0,
    ...patch,
  };
}

function makeDevice(
  deviceId: string,
  alias: string,
  colorToken: DeviceRecord['colorToken'],
  isLocal = false,
): DeviceRecord {
  return {
    deviceId,
    daemonId: deviceId,
    isLocal,
    hostname: `${alias}.local`,
    osArch: 'darwin/arm64',
    alias,
    colorToken,
    autoConnect: true,
    routePolicy: 'inherit',
    allowBrowserCookieSync: false,
    status: 'connected',
    mode: isLocal ? 'persistent' : 'remote',
    isLocalTransport: isLocal,
    activeLinkKind: isLocal ? 'local_uds' : 'lan',
    transportLabel: isLocal ? '本机' : '局域网直连',
    endpointAddress: isLocal ? 'uds://local' : '192.168.1.10:50051',
    latencyMs: isLocal ? 0 : 14,
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: 1_760_000_000_000,
    lastSeenUnixMs: 1_760_000_000_000,
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [],
    directAuthReady: true,
    handshake: null,
    harnesses: [],
  };
}

function makeQuotaSnapshot(
  overrides: Partial<ProviderQuotaSnapshotDto>,
): ProviderQuotaSnapshotDto {
  return {
    providerId: 'codex',
    accountId: 'default',
    accountLabel: '',
    harnessKind: 'HARNESS_KIND_CODEX',
    displayName: 'Codex',
    iconKey: 'codex',
    authState: 'HARNESS_AUTH_STATE_AUTHENTICATED',
    supportKind: 'live_plan',
    fetchStatus: 'ok',
    planLabel: 'Plus',
    maskedAccount: 'a***@example.com',
    accountIdentityHash: '',
    windows: [
      {
        windowId: 'five_hour',
        label: '5 小时窗口',
        scopeModel: '',
        usedPercent: 40,
        windowDurationMins: 300,
        resetsAtUnixMs: 1_760_000_000_000,
        pacing: 'steady',
        isPrimary: true,
        usedValue: 40,
        limitValue: 100,
        unit: '%',
        groupId: '',
        applicableModelIds: [],
        observedAtUnixMs: 1_760_000_000_000,
      },
    ],
    extraUsage: null,
    dataSource: 'oauth_api',
    fetchedAtUnixMs: 1_760_000_000_000,
    cooldownUntilUnixMs: 0,
    statusMessage: '',
    diagnosticCode: '',
    rangeLocalUsage: makeMetrics({ inputTokens: 1000, outputTokens: 500, costUsd: 0.25 }),
    rangeTurnCount: 4,
    rangeSessionCount: 2,
    windowsComplete: true,
    ...overrides,
  };
}

function makeOverview(overrides: Partial<UsageOverviewDto> = {}): UsageOverviewDto {
  return {
    providers: [],
    unsignedProviderCount: 0,
    localSummary: {
      total: makeMetrics(),
      cacheHitRate: 0,
      totalTurns: 0,
      activeSessions: 0,
      activeProviders: 0,
      hasEstimatedCost: false,
    },
    dailyBuckets: [],
    topModels: [],
    topProjects: [],
    generatedAtUnixMs: 1_760_000_000_000,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useUsageStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('Usage 多设备聚合纯函数与精确去重契约', () => {
  it('isValidQuotaIdentityHash 严格校验 32 位小写十六进制哈希', () => {
    expect(isValidQuotaIdentityHash('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isValidQuotaIdentityHash('')).toBe(false);
    expect(isValidQuotaIdentityHash(undefined)).toBe(false);
    expect(isValidQuotaIdentityHash(null)).toBe(false);
    expect(isValidQuotaIdentityHash('0123456789ABCDEF0123456789ABCDEF')).toBe(false);
    expect(isValidQuotaIdentityHash('0123456789abcdef')).toBe(false);
    expect(isValidQuotaIdentityHash('0123456789abcdef0123456789abcdeg')).toBe(false);
  });

  it('aggregateUsageOverviews 跨 node-A 与 node-B 精确累加本地台账、日趋势、模型、项目与按设备拆解', () => {
    const usageA = makeMetrics({
      inputTokens: 3000,
      outputTokens: 1000,
      cacheReadTokens: 1000,
      cacheWriteTokens: 200,
      costUsd: 0.4,
      thoughtTokens: 150,
    });
    const usageB = makeMetrics({
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 3000,
      cacheWriteTokens: 100,
      costUsd: 0.6,
      thoughtTokens: 50,
    });

    const overviewA = makeOverview({
      localSummary: {
        total: usageA,
        cacheHitRate: 0.25,
        totalTurns: 10,
        activeSessions: 3,
        activeProviders: 1,
        hasEstimatedCost: true,
      },
      dailyBuckets: [
        { dayKey: '2026-12-20', total: usageA, byProvider: { claude: usageA }, turnCount: 10 },
      ],
      topModels: [
        {
          providerId: 'claude',
          providerDisplayName: 'Claude',
          iconKey: 'claude',
          modelId: 'claude-sonnet-4-5',
          usage: usageA,
          turnCount: 10,
          costEstimated: true,
        },
      ],
      topProjects: [
        { projectId: 'proj-a', displayName: 'Verdor', usage: usageA, sessionCount: 3, turnCount: 10 },
      ],
    });

    const overviewB = makeOverview({
      localSummary: {
        total: usageB,
        cacheHitRate: 0.75,
        totalTurns: 5,
        activeSessions: 2,
        activeProviders: 1,
        hasEstimatedCost: false,
      },
      dailyBuckets: [
        { dayKey: '2026-12-20', total: usageB, byProvider: { claude: usageB }, turnCount: 5 },
      ],
      topModels: [
        {
          providerId: 'claude',
          providerDisplayName: 'Claude',
          iconKey: 'claude',
          modelId: 'claude-sonnet-4-5',
          usage: usageB,
          turnCount: 5,
          costEstimated: false,
        },
      ],
      topProjects: [
        { projectId: 'proj-b', displayName: 'GPU Train', usage: usageB, sessionCount: 2, turnCount: 5 },
      ],
    });

    const result = aggregateUsageOverviews([
      { nodeId: 'node-A', alias: '本机 Mac', colorToken: 'bamboo', overview: overviewA },
      { nodeId: 'node-B', alias: 'GPU 服务器', colorToken: 'lapis', overview: overviewB },
    ]);

    expect(result.aggregatedDeviceCount).toBe(2);
    expect(result.localSummary.total.inputTokens).toBe(4000);
    expect(result.localSummary.total.outputTokens).toBe(1500);
    expect(result.localSummary.total.cacheReadTokens).toBe(4000);
    expect(result.localSummary.total.cacheWriteTokens).toBe(300);
    expect(result.localSummary.total.thoughtTokens).toBe(200);
    expect(result.localSummary.total.costUsd).toBeCloseTo(1.0, 6);
    expect(result.localSummary.cacheHitRate).toBeCloseTo(0.5, 6);
    expect(result.localSummary.totalTurns).toBe(15);
    expect(result.localSummary.activeSessions).toBe(5);
    expect(result.localSummary.hasEstimatedCost).toBe(true);

    expect(result.dailyBuckets).toHaveLength(1);
    expect(result.dailyBuckets[0]?.total.inputTokens).toBe(4000);
    expect(result.dailyBuckets[0]?.turnCount).toBe(15);
    expect(result.dailyBuckets[0]?.byProvider.claude?.outputTokens).toBe(1500);
    expect(result.byDeviceByDay['2026-12-20']?.['node-A']?.inputTokens).toBe(3000);
    expect(result.byDeviceByDay['2026-12-20']?.['node-B']?.inputTokens).toBe(1000);
    expect(result.deviceTotals).toHaveLength(2);

    expect(result.topModels).toHaveLength(1);
    expect(result.topModels[0]?.turnCount).toBe(15);
    expect(result.topModels[0]?.usage.inputTokens).toBe(4000);
    expect(result.topProjects.map((p) => p.nodeId)).toEqual(['node-A', 'node-B']);
  });

  it('相同 providerId 且持有合法相同 32-hex accountIdentityHash 的订阅配额环精准合并，取较新 fetchedAtUnixMs 并列出 sharedDevices', () => {
    const sharedHash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const baseWindow = makeQuotaSnapshot({}).windows[0]!;
    const olderSnap = makeQuotaSnapshot({
      providerId: 'codex',
      accountIdentityHash: sharedHash,
      fetchedAtUnixMs: 1_760_000_010_000,
      windows: [{ ...baseWindow, usedPercent: 32 }],
      rangeLocalUsage: makeMetrics({ inputTokens: 1200, outputTokens: 300, costUsd: 0.2 }),
      rangeTurnCount: 3,
      rangeSessionCount: 1,
    });
    const newerSnap = makeQuotaSnapshot({
      providerId: 'CODEX',
      accountIdentityHash: sharedHash,
      fetchedAtUnixMs: 1_760_000_090_000,
      windows: [{ ...baseWindow, usedPercent: 58 }],
      rangeLocalUsage: makeMetrics({ inputTokens: 800, outputTokens: 700, costUsd: 0.3 }),
      rangeTurnCount: 5,
      rangeSessionCount: 2,
    });

    const result = aggregateUsageOverviews([
      { nodeId: 'node-A', alias: '本机 Mac', colorToken: 'bamboo', overview: makeOverview({ providers: [olderSnap] }) },
      { nodeId: 'node-B', alias: '开发服务器', colorToken: 'lapis', overview: makeOverview({ providers: [newerSnap] }) },
    ]);

    expect(result.providers).toHaveLength(1);
    const merged = result.providers[0]!;
    expect(merged.fetchedAtUnixMs).toBe(1_760_000_090_000);
    expect(merged.windows[0]?.usedPercent).toBe(58);
    expect(merged.ownerNodeId).toBe('node-B');
    expect(merged.rangeLocalUsage.inputTokens).toBe(2000);
    expect(merged.rangeLocalUsage.outputTokens).toBe(1000);
    expect(merged.rangeLocalUsage.costUsd).toBeCloseTo(0.5, 6);
    expect(merged.rangeTurnCount).toBe(8);
    expect(merged.rangeSessionCount).toBe(3);
    expect(merged.sharedDevices?.map((d) => d.nodeId)).toEqual(['node-A', 'node-B']);
  });

  it('accountIdentityHash 缺失或为空时，即使 maskedAccount 与 accountId 完全相同也绝不合并', () => {
    const snapA = makeQuotaSnapshot({
      providerId: 'claude',
      accountId: 'default',
      maskedAccount: 'a***@example.com',
      accountIdentityHash: '',
      fetchedAtUnixMs: 1_760_000_010_000,
    });
    const snapB = makeQuotaSnapshot({
      providerId: 'claude',
      accountId: 'default',
      maskedAccount: 'a***@example.com',
      accountIdentityHash: undefined,
      fetchedAtUnixMs: 1_760_000_090_000,
    });

    const result = aggregateUsageOverviews([
      { nodeId: 'node-A', alias: '本机 Mac', colorToken: 'bamboo', overview: makeOverview({ providers: [snapA] }) },
      { nodeId: 'node-B', alias: '远端工作站', colorToken: 'amber', overview: makeOverview({ providers: [snapB] }) },
    ]);

    expect(result.providers).toHaveLength(2);
    expect(result.providers.map((p) => p.ownerNodeId)).toEqual(['node-A', 'node-B']);
    expect(result.providers[0]?.sharedDevices).toBeUndefined();
    expect(result.providers[1]?.sharedDevices).toBeUndefined();
  });
});

describe('useUsageStore 多设备分桶隔离、定向路由与 resetNode', () => {
  it('loadForScope(all) 隔离双节点，refreshQuotaForScope(all) 扇出，resetNode(node-A) 保留 node-B', async () => {
    const devA = makeDevice('node-A', '本机 Mac', 'bamboo', true);
    const devB = makeDevice('node-B', 'GPU 服务器', 'lapis', false);
    useConnectionStore.setState({
      devices: [devA, devB],
      devicesById: { 'node-A': devA, 'node-B': devB },
      localDeviceId: 'node-A',
      viewScope: 'all',
      focusedNodeId: 'node-A',
      activeNodeId: 'node-A',
    });

    const overviewA = makeOverview({
      localSummary: {
        total: makeMetrics({ inputTokens: 111, outputTokens: 22, costUsd: 0.1 }),
        cacheHitRate: 0,
        totalTurns: 2,
        activeSessions: 1,
        activeProviders: 1,
        hasEstimatedCost: false,
      },
    });
    const overviewB = makeOverview({
      localSummary: {
        total: makeMetrics({ inputTokens: 222, outputTokens: 33, costUsd: 0.2 }),
        cacheHitRate: 0,
        totalTurns: 3,
        activeSessions: 2,
        activeProviders: 1,
        hasEstimatedCost: false,
      },
    });

    const getOverviewA = vi.fn(async () => overviewA);
    const getOverviewB = vi.fn(async () => overviewB);
    const refreshA = vi.fn(async () => ({ snapshots: [], refreshedAtUnixMs: 1, rateLimited: false, retryAfterSeconds: 0 }));
    const refreshB = vi.fn(async () => ({ snapshots: [], refreshedAtUnixMs: 2, rateLimited: false, retryAfterSeconds: 0 }));

    setVerdorClientForTests({
      forNode: vi.fn((nodeId: string) =>
        nodeId === 'node-B'
          ? { getUsageOverview: getOverviewB, refreshProviderQuota: refreshB }
          : { getUsageOverview: getOverviewA, refreshProviderQuota: refreshA },
      ),
    } as unknown as VerdorClient);

    await useUsageStore.getState().loadForScope('all');

    expect(getOverviewA).toHaveBeenCalledTimes(1);
    expect(getOverviewB).toHaveBeenCalledTimes(1);
    expect(useUsageStore.getState().byNode['node-A']?.overview?.localSummary.total.inputTokens).toBe(111);
    expect(useUsageStore.getState().byNode['node-B']?.overview?.localSummary.total.inputTokens).toBe(222);
    expect(useUsageStore.getState().getAggregatedOverviewForScope('all')?.localSummary.total.inputTokens).toBe(333);

    await useUsageStore.getState().refreshQuotaForScope('all', { force: true });
    expect(refreshA).toHaveBeenCalledTimes(1);
    expect(refreshB).toHaveBeenCalledTimes(1);

    useUsageStore.getState().resetNode('node-A');
    expect(useUsageStore.getState().byNode['node-A']).toBeUndefined();
    expect(useUsageStore.getState().byNode['node-B']?.overview?.localSummary.total.inputTokens).toBe(222);
  });
});

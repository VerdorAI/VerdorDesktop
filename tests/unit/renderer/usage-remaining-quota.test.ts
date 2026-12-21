/**
 * 幽篁「剩余额度」契约归一化、窗口分组/边界展示与 `useUsageStore` 按需冷启动/账号变更失效单测（`plan/0069` Wave 3）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeProviderQuotaSnapshot,
  type NoticeFrame__Output,
  type ProviderQuotaSnapshotDto,
  type QuotaWindowDto,
} from '@shared/types/index';
import {
  computeRemainingPercent,
  formatCooldownRemaining,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  groupQuotaWindows,
  QUOTA_AUTO_POLL_INTERVAL_MS,
  QUOTA_MANUAL_REFRESH_COOLDOWN_MS,
  QUOTA_OPEN_AUTO_REFRESH_AGE_MS,
  resolveManualRefreshCooldownMs,
  selectRepresentativeQuotaSummary,
} from '@/features/usage/usageHelpers';
import { setVerdorClientForTests } from '@/platform/runtime';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { useUsageStore } from '@/stores/usage.store';

function makeWindow(overrides: Partial<QuotaWindowDto> = {}): QuotaWindowDto {
  return {
    windowId: 'five_hour',
    label: '',
    scopeModel: '',
    usedPercent: 32,
    windowDurationMins: 300,
    resetsAtUnixMs: Date.now() + 3_600_000,
    pacing: 'steady',
    isPrimary: true,
    usedValue: 32,
    limitValue: 100,
    unit: '%',
    groupId: '',
    applicableModelIds: [],
    observedAtUnixMs: Date.now(),
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<ProviderQuotaSnapshotDto> = {},
): ProviderQuotaSnapshotDto {
  const now = Date.now();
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
    maskedAccount: 'u***@example.com',
    windows: [makeWindow()],
    extraUsage: null,
    dataSource: 'rpc',
    fetchedAtUnixMs: now,
    cooldownUntilUnixMs: now + 180_000,
    statusMessage: '',
    diagnosticCode: '',
    rangeLocalUsage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
      thoughtTokens: 0,
    },
    rangeTurnCount: 0,
    rangeSessionCount: 0,
    windowsComplete: true,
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
  useConnectionStore.getState().reset();
});

describe('Usage 剩余额度契约归一化与边界格式化（plan/0069）', () => {
  it('正确归一化 windowsComplete 三态（Electron synthetic oneof / Web JSON / 缺失）并剔除非有限 usedPercent 窗口', () => {
    const electronFalse = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      windowsComplete: false,
      _windowsComplete: 'windowsComplete',
      windows: [
        {
          windowId: 'seven_day',
          usedPercent: 25,
          windowDurationMins: 10080,
          groupId: 'Codex',
          applicableModelIds: ['gpt-5-codex'],
          observedAtUnixMs: '1750000100000',
        },
        {
          windowId: 'corrupted',
          usedPercent: Number.NaN,
        },
      ],
    });
    expect(electronFalse.windowsComplete).toBe(false);
    expect(electronFalse.windows).toHaveLength(1);
    expect(electronFalse.windows[0]).toMatchObject({
      windowId: 'seven_day',
      groupId: 'Codex',
      applicableModelIds: ['gpt-5-codex'],
      observedAtUnixMs: 1_750_000_100_000,
    });

    const electronUnset = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      windowsComplete: false,
      _windowsComplete: undefined,
    });
    expect(electronUnset.windowsComplete).toBeNull();

    const webTrue = normalizeProviderQuotaSnapshot({
      providerId: 'antigravity',
      windows_complete: true,
    });
    expect(webTrue.windowsComplete).toBe(true);
  });

  it('精确计算并格式化边界剩余百分比，时长优先命名杜绝 7 天窗口误标 5 小时', () => {
    expect(computeRemainingPercent(0)).toBe(100);
    expect(computeRemainingPercent(100)).toBe(0);
    expect(computeRemainingPercent(105)).toBe(0);
    expect(computeRemainingPercent(-5)).toBe(100);

    expect(formatRemainingPercent(100)).toBe('0%');
    expect(formatRemainingPercent(99.6)).toBe('<1%');
    expect(formatRemainingPercent(95.2)).toBe('4.8%');
    expect(formatRemainingPercent(85.2)).toBe('14.8%');
    expect(formatRemainingPercent(75.4)).toBe('24.6%');
    expect(formatRemainingPercent(0.4)).toBe('>99%');
    expect(formatRemainingPercent(0)).toBe('100%');
    expect(formatRemainingPercent(23.6)).toBe('76%');

    // 7 天主窗口（即使 windowId 为历史 primary）也必须按真实 windowDurationMins 命名
    expect(
      formatQuotaWindowLabel(
        makeWindow({
          windowId: 'primary',
          label: '',
          windowDurationMins: 10080,
        }),
      ),
    ).toBe('7 天');
  });

  it('Antigravity 2 组 4 窗完整分组，且按当前 modelId 选出代表性最紧窗口', () => {
    const windows: QuotaWindowDto[] = [
      makeWindow({
        windowId: 'gemini_models:pro',
        label: 'Pro',
        usedPercent: 10,
        groupId: 'Gemini Models',
        applicableModelIds: ['gemini-2.5-pro'],
      }),
      makeWindow({
        windowId: 'gemini_models:flash',
        label: 'Flash',
        usedPercent: 20,
        groupId: 'Gemini Models',
        applicableModelIds: ['gemini-2.5-flash'],
      }),
      makeWindow({
        windowId: 'claude_gpt:claude',
        label: 'Claude',
        usedPercent: 72,
        groupId: 'Claude and GPT models',
        applicableModelIds: ['claude-sonnet-4-5'],
      }),
      makeWindow({
        windowId: 'claude_gpt:gpt',
        label: 'GPT',
        usedPercent: 40,
        groupId: 'Claude and GPT models',
        applicableModelIds: ['gpt-5'],
      }),
    ];

    const groups = groupQuotaWindows(windows);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.groupName).toBe('Gemini Models');
    expect(groups[0]?.windows).toHaveLength(2);
    expect(groups[1]?.groupName).toBe('Claude and GPT models');
    expect(groups[1]?.windows).toHaveLength(2);

    const snapshot = makeSnapshot({
      providerId: 'antigravity',
      displayName: 'Antigravity',
      windows,
    });

    const flashSummary = selectRepresentativeQuotaSummary({
      snapshot,
      modelId: 'gemini-2.5-flash',
    });
    expect(flashSummary.kind).toBe('window');
    if (flashSummary.kind === 'window') {
      expect(flashSummary.remainingPercent).toBe(80);
      expect(flashSummary.window.windowId).toBe('gemini_models:flash');
    }

    // 存在模型分组但未指定/未精确命中模型时，绝不按子串猜组，必须回落 inspect_groups（「查看额度」）
    const unmatchedSummary = selectRepresentativeQuotaSummary({ snapshot });
    expect(unmatchedSummary).toMatchObject({
      kind: 'inspect_groups',
      label: '查看额度',
    });

    // 旧版 Daemon 缺失 windowsComplete（null）时同样回落 inspect_groups
    const legacySummary = selectRepresentativeQuotaSummary({
      snapshot: makeSnapshot({ windowsComplete: null }),
    });
    expect(legacySummary).toMatchObject({
      kind: 'inspect_groups',
      label: '查看额度',
    });
  });

  it('Antigravity 无 applicableModelIds 时：匹配 Claude 走 Claude 额度组，其余一律走 Gemini 额度组', () => {
    const unmappedWindows: QuotaWindowDto[] = [
      makeWindow({
        windowId: 'gemini_models:7d',
        label: '7 天',
        scopeModel: 'Gemini Models',
        groupId: 'gemini_models',
        usedPercent: 49,
        windowDurationMins: 10080,
        applicableModelIds: [],
      }),
      makeWindow({
        windowId: 'gemini_models:5h',
        label: '5 小时',
        scopeModel: 'Gemini Models',
        groupId: 'gemini_models',
        usedPercent: 0,
        windowDurationMins: 300,
        applicableModelIds: [],
      }),
      makeWindow({
        windowId: 'claude_and_gpt_models:7d',
        label: '7 天',
        scopeModel: 'Claude and GPT models',
        groupId: 'claude_and_gpt_models',
        usedPercent: 15,
        windowDurationMins: 10080,
        applicableModelIds: [],
      }),
      makeWindow({
        windowId: 'claude_and_gpt_models:5h',
        label: '5 小时',
        scopeModel: 'Claude and GPT models',
        groupId: 'claude_and_gpt_models',
        usedPercent: 0,
        windowDurationMins: 300,
        applicableModelIds: [],
      }),
    ];
    const agySnap = makeSnapshot({
      providerId: 'antigravity',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      displayName: 'Google Antigravity',
      planLabel: 'Google AI Ultra',
      windows: unmappedWindows,
    });

    // 1. Gemini Neon / 非 Claude 模型 -> 命中 Gemini Models 组最紧窗口（7 天剩余 51%）
    const neonSummary = selectRepresentativeQuotaSummary({
      snapshot: agySnap,
      modelId: 'Gemini Neon',
    });
    expect(neonSummary.kind).toBe('window');
    if (neonSummary.kind === 'window') {
      expect(neonSummary.window.windowId).toBe('gemini_models:7d');
      expect(neonSummary.remainingPercent).toBe(51);
      expect(neonSummary.windowLabel).toBe('7 天');
    }

    // 2. 匹配 Claude -> 命中 Claude and GPT models 组最紧窗口（7 天剩余 85%）
    const claudeSummary = selectRepresentativeQuotaSummary({
      snapshot: agySnap,
      modelId: 'claude-opus-4-6',
    });
    expect(claudeSummary.kind).toBe('window');
    if (claudeSummary.kind === 'window') {
      expect(claudeSummary.window.windowId).toBe('claude_and_gpt_models:7d');
      expect(claudeSummary.remainingPercent).toBe(85);
    }

    // 3. 未知模型名称（非 Claude）或未传 modelId -> 兜底 Gemini Models 组
    const fallbackSummary = selectRepresentativeQuotaSummary({
      snapshot: agySnap,
      modelId: 'orchestrator-neon',
    });
    expect(fallbackSummary.kind).toBe('window');
    if (fallbackSummary.kind === 'window') {
      expect(fallbackSummary.window.windowId).toBe('gemini_models:7d');
      expect(fallbackSummary.remainingPercent).toBe(51);
    }
  });
});

describe('useUsageStore 首条消息前按需拉取与账号变更立即失效（plan/0069）', () => {
  it('overview 为空时 ensureProviderQuota 独立拉取单 provider，并在冷却期内避免重复触发', async () => {
    setActiveNode('node-a');
    const freshSnap = makeSnapshot({
      providerId: 'codex',
      fetchedAtUnixMs: Date.now(),
      cooldownUntilUnixMs: Date.now() + 180_000,
    });
    const refreshProviderQuota = vi.fn(async () => ({
      providers: [freshSnap],
      refreshedCount: 1,
      skippedCooldownCount: 0,
    }));
    setVerdorClientForTests({ refreshProviderQuota } as unknown as VerdorClient);

    expect(useUsageStore.getState().overview).toBeNull();

    const first = await useUsageStore.getState().ensureProviderQuota('codex');
    expect(first?.providerId).toBe('codex');
    expect(useUsageStore.getState().snapshotsByProvider['codex']?.planLabel).toBe('Plus');
    expect(refreshProviderQuota).toHaveBeenCalledTimes(1);
    expect(refreshProviderQuota).toHaveBeenCalledWith({ providerId: 'codex', force: false });

    // 快照仍在冷却期且无窗口跨过重置时间时，直接命中缓存，不再请求 RPC
    const second = await useUsageStore.getState().ensureProviderQuota('codex');
    expect(second?.providerId).toBe('codex');
    expect(refreshProviderQuota).toHaveBeenCalledTimes(1);
  });

  it('窗口跨过 resetsAtUnixMs 时 ensureProviderQuota 自动发起静默重拉', async () => {
    setActiveNode('node-a');
    const now = Date.now();
    const expiredSnap = makeSnapshot({
      providerId: 'codex',
      fetchedAtUnixMs: now - 5_000,
      cooldownUntilUnixMs: now + 120_000,
      windows: [
        makeWindow({
          windowId: 'five_hour',
          usedPercent: 90,
          resetsAtUnixMs: now - 1_000,
        }),
      ],
    });
    const renewedSnap = makeSnapshot({
      providerId: 'codex',
      fetchedAtUnixMs: now,
      cooldownUntilUnixMs: now + 180_000,
      windows: [
        makeWindow({
          windowId: 'five_hour',
          usedPercent: 0,
          resetsAtUnixMs: now + 18_000_000,
        }),
      ],
    });
    useUsageStore.setState({
      snapshotsByProvider: { codex: expiredSnap },
    });

    const refreshProviderQuota = vi.fn(async () => ({
      providers: [renewedSnap],
      refreshedCount: 1,
      skippedCooldownCount: 0,
    }));
    setVerdorClientForTests({ refreshProviderQuota } as unknown as VerdorClient);

    const updated = await useUsageStore.getState().ensureProviderQuota('codex');
    expect(refreshProviderQuota).toHaveBeenCalledTimes(1);
    expect(updated?.windows[0]?.usedPercent).toBe(0);
  });

  it('收到 harnessCatalogChanged(auth_updated / logged_out) 后立即失效对应 provider 缓存与预警', () => {
    setActiveNode('node-a');
    const codexSnap = makeSnapshot({
      providerId: 'codex',
      windows: [makeWindow({ usedPercent: 92 })],
    });
    const agySnap = makeSnapshot({
      providerId: 'antigravity',
      displayName: 'Antigravity',
      windows: [makeWindow({ usedPercent: 30 })],
    });

    useUsageStore.setState({
      snapshotsByProvider: { codex: codexSnap, antigravity: agySnap },
      quotaAlertsByProvider: {
        codex: {
          providerId: 'codex',
          accountId: 'default',
          accountLabel: '',
          displayName: 'Codex',
          windowId: 'five_hour',
          usedPercent: 92,
          resetsAtUnixMs: Date.now() + 60_000,
          level: 'warning',
        },
      },
    });

    const notice = {
      noticeId: '101',
      timestampUnixMs: String(Date.now()),
      payload: 'harnessCatalogChanged',
      harnessCatalogChanged: {
        providerId: 'codex',
        action: 'auth_updated',
      },
    } as unknown as NoticeFrame__Output;

    useUsageStore.getState().handleNotice(notice);

    const state = useUsageStore.getState();
    expect(state.snapshotsByProvider['codex']).toBeUndefined();
    expect(state.quotaAlertsByProvider['codex']).toBeUndefined();
    expect(state.snapshotsByProvider['antigravity']?.providerId).toBe('antigravity');
  });

  it('缓存超过 5 分钟后 ensureProviderQuota 自动刷新，5 分钟内直接命中缓存；1 分钟手动刷新冷却与 429 退避准确生效', async () => {
    setActiveNode('node-a');
    expect(QUOTA_AUTO_POLL_INTERVAL_MS).toBe(30 * 60 * 1000);
    expect(QUOTA_OPEN_AUTO_REFRESH_AGE_MS).toBe(5 * 60 * 1000);
    expect(QUOTA_MANUAL_REFRESH_COOLDOWN_MS).toBe(60 * 1000);

    const now = Date.now();
    // 1. 距上次拉取 3 分钟（未满 5 分钟，且无冷却）：自动检查命中缓存，不发 RPC
    const freshSnap = makeSnapshot({
      providerId: 'antigravity',
      fetchedAtUnixMs: now - 3 * 60_000,
      cooldownUntilUnixMs: now - 2 * 60_000,
    });
    useUsageStore.setState({ snapshotsByProvider: { antigravity: freshSnap } });

    const refreshProviderQuota = vi.fn(async () => ({
      providers: [
        makeSnapshot({
          providerId: 'antigravity',
          fetchedAtUnixMs: now,
          cooldownUntilUnixMs: now + 60_000,
          windows: [makeWindow({ usedPercent: 18, resetsAtUnixMs: now + 3_600_000 })],
        }),
      ],
      refreshedCount: 1,
      skippedCooldownCount: 0,
    }));
    setVerdorClientForTests({ refreshProviderQuota } as unknown as VerdorClient);

    await useUsageStore.getState().ensureProviderQuota('antigravity');
    expect(refreshProviderQuota).toHaveBeenCalledTimes(0);

    // 2. 距上次拉取超过 5 分钟：打开浮卡或页面时自动触发非强制刷新
    const staleSnap = makeSnapshot({
      providerId: 'antigravity',
      fetchedAtUnixMs: now - 5 * 60_000 - 1_000,
      cooldownUntilUnixMs: now - 4 * 60_000,
    });
    useUsageStore.setState({ snapshotsByProvider: { antigravity: staleSnap } });

    const updated = await useUsageStore.getState().ensureProviderQuota('antigravity');
    expect(refreshProviderQuota).toHaveBeenCalledTimes(1);
    expect(refreshProviderQuota).toHaveBeenCalledWith({ providerId: 'antigravity', force: false });
    expect(updated?.windows[0]?.usedPercent).toBe(18);

    // 3. 1 分钟内禁止手动刷新并给出秒级倒计时；超过 1 分钟且无 429 退避立即解锁
    const rem30s = resolveManualRefreshCooldownMs(
      { fetchedAtUnixMs: now - 30_000, cooldownUntilUnixMs: now - 10_000 },
      now,
    );
    expect(rem30s).toBe(30_000);
    expect(formatCooldownRemaining(rem30s, true)).toBe('30s');
    expect(formatCooldownRemaining(rem30s, false)).toBe('30 秒');

    expect(
      resolveManualRefreshCooldownMs(
        { fetchedAtUnixMs: now - 61_000, cooldownUntilUnixMs: now - 1_000 },
        now,
      ),
    ).toBe(0);

    // 4. 服务端 429 退避（5 分钟）优先于 1 分钟手动冷却
    const rem429 = resolveManualRefreshCooldownMs(
      { fetchedAtUnixMs: now - 90_000, cooldownUntilUnixMs: now + 4 * 60_000 },
      now,
    );
    expect(rem429).toBe(4 * 60_000);
    expect(formatCooldownRemaining(rem429, true)).toBe('4m');
    expect(formatCooldownRemaining(rem429, false)).toBe('4 分钟');
  });
});

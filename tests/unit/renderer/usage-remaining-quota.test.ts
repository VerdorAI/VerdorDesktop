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
  formatQuotaWindowLabel,
  formatRemainingPercent,
  groupQuotaWindows,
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
});

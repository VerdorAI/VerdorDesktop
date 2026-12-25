/**
 * 幽篁「剩余额度与对话底栏」微入口（⌘K 命令项、首条消息前底栏左端剩余额度、无项目/Skill 重复控件与首屏零 recharts 红线）单元测试（`design/0066`、`plan/0069`）。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { normalizeProviderQuotaSnapshot, type ProviderQuotaSnapshotDto } from '@shared/types/index';
import { buildCommandPaletteActionGroups } from '@/components/common/commandPaletteItems';
import { SessionContextStrip } from '@/features/composer/SessionContextStrip';
import {
  formatRemainingPercent,
  selectRepresentativeQuotaSummary,
} from '@/features/usage/usageHelpers';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUsageStore } from '@/stores/usage.store';

afterEach(() => {
  vi.restoreAllMocks();
  useUsageStore.getState().reset();
  useSessionStore.getState().reset();
});

function buildSnapshot(overrides: Partial<ProviderQuotaSnapshotDto> = {}): ProviderQuotaSnapshotDto {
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
    maskedAccount: 'u***@verdor.dev',
    windows: [
      {
        windowId: 'seven_day',
        label: '7 天',
        scopeModel: '',
        usedPercent: 82,
        windowDurationMins: 10080,
        resetsAtUnixMs: now + 3 * 24 * 60 * 60_000,
        pacing: 'fast',
        isPrimary: true,
        usedValue: 0,
        limitValue: 0,
        unit: 'percent',
        groupId: '',
        applicableModelIds: [],
        observedAtUnixMs: now - 30_000,
      },
    ],
    extraUsage: null,
    dataSource: 'rpc',
    fetchedAtUnixMs: now - 30_000,
    cooldownUntilUnixMs: 0,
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

describe('剩余额度与极简对话底栏（design/0066 · plan/0069）', () => {
  it('⌘K 命令面板注册「查看用量与订阅额度」并直达 /nodes/$nodeId/usage', () => {
    const navigateTo = vi.fn();
    const groups = buildCommandPaletteActionGroups({
      effectiveNodeId: 'local-1',
      activeNodeId: 'local-1',
      nodes: [],
      resolvedTheme: 'light',
      sidebarOpen: true,
      rightOpen: false,
      rightSplit: false,
      boardPlacement: 'embedded',
      setBoardPlacement: vi.fn(),
      motionMode: 'system',
      resolvedMotionMode: 'full',
      shortcutSidebar: '⌘\\',
      shortcutRight: '⌘.',
      runAndClose: (fn) => fn(),
      openModuleInPane: vi.fn(),
      setRightOpen: vi.fn(),
      toggleRightSplit: vi.fn(),
      toggleRight: vi.fn(),
      setTheme: vi.fn(),
      toggleSidebar: vi.fn(),
      setMotionMode: vi.fn(),
      pushToast: vi.fn(),
      openDiagnosticsModal: vi.fn(),
      navigateTo,
    });

    const usageItem = groups.workbenchItems.find((item) => item.key === 'open-usage');
    expect(usageItem?.label).toBe('查看用量与订阅额度');
    usageItem?.onSelect();
    expect(navigateTo).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/usage',
      params: { nodeId: 'local-1' },
    });
  });

  it('首条消息前（无上下文、未打开用量页）底栏左端独立呈现套餐剩余额度，且零项目/Skill 重复入口', () => {
    useConnectionStore.setState({ activeNodeId: 'node-1' });
    useUsageStore.setState({
      overview: null,
      unsupportedByOldDaemon: false,
      snapshotsByProvider: {
        codex: buildSnapshot(),
      },
    });

    const welcomeHtml = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'welcome',
        providerId: 'codex',
        contextUsage: null,
      }),
    );

    expect(welcomeHtml).toContain('data-slot="context-strip-quota-trigger"');
    expect(welcomeHtml).toContain('data-slot="context-strip-quota-mini-bar"');
    expect(welcomeHtml).toContain('data-slot="context-strip-quota-window-label"');
    expect(welcomeHtml).toContain('>7 天<');
    expect(welcomeHtml).toContain('data-slot="context-strip-quota-percent"');
    expect(welcomeHtml).toContain('>18%<');
    expect(welcomeHtml).toContain('Codex · Plus · 7 天剩余 18%');
    // 右侧无上下文时留空，且绝不渲染旧版项目或技能选择器
    expect(welcomeHtml).not.toContain('data-slot="context-strip-window-trigger"');
    expect(welcomeHtml).not.toContain('data-slot="session-skills-popover"');
    expect(welcomeHtml).not.toContain('添加项目');

    // 对话态右端合并触发器：剩余额度与上下文同处最右，且圆环在百分比左侧（匹配新设计）
    const chatHtml = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'chat',
        sessionId: 'sess-strip-1',
        providerId: 'codex',
        contextUsage: {
          usedTokens: 116_000,
          maxTokens: 1_000_000,
          thoughtTokens: 7_000,
        },
      }),
    );
    expect(chatHtml).toContain('data-slot="context-strip-right"');
    expect(chatHtml).toContain('ml-auto');
    expect(chatHtml).toContain('data-slot="context-strip-unified-trigger"');
    expect(chatHtml).toContain('data-slot="context-strip-quota-trigger"');
    expect(chatHtml).toContain('data-slot="context-strip-window-trigger"');
    const quotaIdx = chatHtml.indexOf('data-slot="context-strip-quota-trigger"');
    const ringIdx = chatHtml.indexOf('data-slot="context-strip-window-ring"');
    const percentIdx = chatHtml.indexOf('data-slot="context-strip-window-percent"');
    expect(quotaIdx).toBeGreaterThan(-1);
    expect(ringIdx).toBeGreaterThan(quotaIdx);
    expect(percentIdx).toBeGreaterThan(ringIdx);
    expect(chatHtml).toContain('>12%<');
    // 行内不再显示“· 116k / 1M · 思考 7.0k”，完整摘要保留在悬停 title 中
    expect(chatHtml).not.toContain('>· 116k / 1M');
    expect(chatHtml).toContain('title="上下文 12% · 116k / 1M · 思考 7.0k"');

    // 未识别上限态（maxTokens=0）：不伪造 200k 假分母与百分比圆环，仅显紧凑已用 Token
    const unmatchedChatHtml = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'chat',
        sessionId: 'sess-strip-unmatched',
        providerId: 'codex',
        modelId: 'grok-DeepSeekflash',
        contextUsage: {
          usedTokens: 12_400,
          maxTokens: 0,
          isUnmatched: true,
        },
      }),
    );
    expect(unmatchedChatHtml).toContain('data-slot="context-strip-window-used"');
    expect(unmatchedChatHtml).toContain('>12.4k<');
    expect(unmatchedChatHtml).not.toContain('200k');
    expect(unmatchedChatHtml).not.toContain('data-slot="context-strip-window-percent"');
    expect(unmatchedChatHtml).not.toContain('data-slot="context-strip-window-ring"');

    // Antigravity 分组按「匹配 Claude 归 Claude，其余一律归 Gemini」精准归属额度组
    const now = Date.now();
    useUsageStore.setState({
      snapshotsByProvider: {
        antigravity: buildSnapshot({
          providerId: 'antigravity',
          displayName: 'Google Antigravity',
          planLabel: 'Google AI',
          windows: [
            {
              windowId: 'g1:5h',
              label: '5 小时',
              scopeModel: 'Gemini Models',
              usedPercent: 28,
              windowDurationMins: 300,
              resetsAtUnixMs: now + 3600_000,
              pacing: 'steady',
              isPrimary: true,
              usedValue: 0,
              limitValue: 0,
              unit: 'percent',
              groupId: 'gemini_models',
              applicableModelIds: [],
              observedAtUnixMs: now - 10_000,
            },
            {
              windowId: 'g2:5h',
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
              observedAtUnixMs: now - 10_000,
            },
          ],
        }),
      },
    });
    const agyGeminiHtml = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'welcome',
        providerId: 'antigravity',
        modelId: 'gemini-4-neon',
      }),
    );
    expect(agyGeminiHtml).toContain('72%');
    expect(agyGeminiHtml).not.toContain('查看额度');
    expect(agyGeminiHtml).not.toContain('剩余 4%');

    const agyClaudeHtml = renderToStaticMarkup(
      React.createElement(SessionContextStrip, {
        mode: 'welcome',
        providerId: 'antigravity',
        modelId: 'claude-opus-4-6',
      }),
    );
    expect(agyClaudeHtml).toContain('4%');
    expect(agyClaudeHtml).not.toContain('查看额度');

    // 旧版 Daemon 降级时隐藏入口
    useUsageStore.setState({ unsupportedByOldDaemon: true });
    expect(
      renderToStaticMarkup(
        React.createElement(SessionContextStrip, { mode: 'welcome', providerId: 'codex' }),
      ),
    ).not.toContain('data-slot="context-strip-quota-trigger"');
  });

  it('余量格式化与三态 windowsComplete 归一化严格覆盖全部边界向量', () => {
    expect(formatRemainingPercent(100)).toBe('0%');
    expect(formatRemainingPercent(99.6)).toBe('<1%');
    expect(formatRemainingPercent(95)).toBe('5%');
    expect(formatRemainingPercent(85)).toBe('15%');
    expect(formatRemainingPercent(75)).toBe('25%');
    expect(formatRemainingPercent(0.4)).toBe('>99%');
    expect(formatRemainingPercent(0)).toBe('100%');

    // Electron --defaults --oneofs 三态分辨：缺席=null / false=false / true=true
    const legacySnap = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      windowsComplete: false,
      _windowsComplete: undefined,
    });
    expect(legacySnap.windowsComplete).toBeNull();
    const partialSnap = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      windowsComplete: false,
      _windowsComplete: 'windowsComplete',
    });
    expect(partialSnap.windowsComplete).toBe(false);
    const fullSnap = normalizeProviderQuotaSnapshot({
      providerId: 'codex',
      windowsComplete: true,
      _windowsComplete: 'windowsComplete',
    });
    expect(fullSnap.windowsComplete).toBe(true);

    // 旧版 Daemon (windowsComplete === null) 不擅自下单一模型余量结论
    const legacySummary = selectRepresentativeQuotaSummary({
      snapshot: buildSnapshot({ windowsComplete: null }),
    });
    expect(legacySummary.kind).toBe('inspect_groups');
  });

  it('首屏零图表引擎红线：SidebarPanel、UsageSidebarPanel 与 SessionContextStrip 严禁导入 echarts、recharts 或 ui/chart', () => {
    const repoRoot = path.resolve(__dirname, '../../..');
    for (const rel of [
      'src/renderer/features/sidebar/SidebarPanel.tsx',
      'src/renderer/features/usage/UsageSidebarPanel.tsx',
      'src/renderer/features/composer/SessionContextStrip.tsx',
      'src/renderer/components/common/commandPaletteItems.ts',
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(src).not.toMatch(/from\s+['"]echarts(?:\/[^'"]*)?['"]/);
      expect(src).not.toMatch(/from\s+['"]recharts['"]/);
      expect(src).not.toMatch(/components\/ui\/chart/);
    }
  });
});

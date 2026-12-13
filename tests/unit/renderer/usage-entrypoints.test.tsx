/**
 * 幽篁「用量」微入口（Sidebar 导航微点、SessionContextStrip 高水位微胶囊、⌘K 命令项与首屏零 recharts 红线）单元测试（`design/0056`、`plan/0059`）。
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

import { buildCommandPaletteActionGroups } from '@/components/common/commandPaletteItems';
import { SessionContextStrip } from '@/features/composer/SessionContextStrip';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUsageStore } from '@/stores/usage.store';

afterEach(() => {
  vi.restoreAllMocks();
  useUsageStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('Usage 微入口（⌘K 命令面板、底栏高水位微胶囊与首屏零 recharts 红线）', () => {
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
    expect(usageItem).toBeDefined();
    expect(usageItem?.label).toBe('查看用量与订阅额度');
    usageItem?.onSelect();
    expect(navigateTo).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/usage',
      params: { nodeId: 'local-1' },
    });
  });

  it('SessionContextStrip 仅在当前会话助手额度 >= 75% 且非旧版降级时渲染紧凑微胶囊', () => {
    useConnectionStore.setState({ activeNodeId: 'node-1' });
    useSessionStore.setState((prev) => ({
      ...prev,
      view: {
        ...prev.view,
        session: {
          sessionId: 'sess-1',
          providerId: 'claude-code',
          harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
          workspaceRoot: '/tmp/repo',
          effectiveCwd: '/tmp/repo',
          projectId: '',
        } as never,
      },
    }));

    const renderStrip = () =>
      renderToStaticMarkup(
        React.createElement(SessionContextStrip, {
          mode: 'chat',
          sessionId: 'sess-1',
          contextUsage: { usedTokens: 12000, maxTokens: 200000 },
        }),
      );

    // 常态（无告警或 < 75%）不渲染微胶囊
    expect(renderStrip()).not.toContain('data-slot="context-strip-quota-pill"');

    // >= 75% 浮现琥珀微胶囊
    useUsageStore.setState({
      unsupportedByOldDaemon: false,
      quotaAlertsByProvider: {
        'claude-code': {
          providerId: 'claude-code',
          displayName: 'Claude Code',
          windowId: 'five_hour',
          usedPercent: 82,
          resetsAtUnixMs: Date.now() + 3600_000,
          level: 'elevated',
        },
      },
    });
    const elevatedHtml = renderStrip();
    expect(elevatedHtml).toContain('data-slot="context-strip-quota-pill"');
    expect(elevatedHtml).toContain('5h 额度 82%');

    // >= 90% 呈现朱砂危险语义色
    useUsageStore.setState({
      quotaAlertsByProvider: {
        'claude-code': {
          providerId: 'claude-code',
          displayName: 'Claude Code',
          windowId: 'five_hour',
          usedPercent: 94,
          resetsAtUnixMs: Date.now() + 3600_000,
          level: 'warning',
        },
      },
    });
    const criticalHtml = renderStrip();
    expect(criticalHtml).toContain('5h 额度 94%');
    expect(criticalHtml).toContain('text-destructive');

    // 旧版 Daemon 降级时自动隐藏微胶囊
    useUsageStore.setState({ unsupportedByOldDaemon: true });
    expect(renderStrip()).not.toContain('data-slot="context-strip-quota-pill"');
  });

  it('首屏零 recharts 红线：SidebarPanel 与 SessionContextStrip 严禁导入 recharts 或 ui/chart', () => {
    const repoRoot = path.resolve(__dirname, '../../..');
    for (const rel of [
      'src/renderer/features/sidebar/SidebarPanel.tsx',
      'src/renderer/features/composer/SessionContextStrip.tsx',
      'src/renderer/components/common/commandPaletteItems.ts',
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(src).not.toMatch(/from\s+['"]recharts['"]/);
      expect(src).not.toMatch(/components\/ui\/chart/);
    }
  });
});

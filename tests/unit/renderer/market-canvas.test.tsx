/**
 * 幽篁「市场」（Market）独立画布、设置迁移、偏好持久化与市场状态库单元测试（`design/0037`、`plan/0049`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { validateMarketSearch } from '@/app/routes';
import { MarketDiscoverView } from '@/features/market/MarketDiscoverView';
import { MarketInstalledView } from '@/features/market/MarketInstalledView';
import { MarketSourcesView } from '@/features/market/MarketSourcesView';
import {
  getMcpStatusMeta,
  getTrustTierMeta,
  groupSkillsByOrigin,
} from '@/features/market/marketHelpers';
import { SETTINGS_NAV_SECTIONS, searchSettingsItems } from '@/features/settings/searchIndex';
import { getPlatformCapabilities, setVerdorClientForTests } from '@/platform/runtime';
import { useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { MARKET_DETAIL_WIDTH_DEFAULT, useUiStore } from '@/stores/ui.store';

afterEach(() => {
  vi.restoreAllMocks();
  useMarketStore.getState().reset();
  usePluginStore.getState().reset();
  useUiStore.getState().reset();
});

describe('Market 路由参数、偏好清洗与设置迁移基线', () => {
  it('validateMarketSearch 仅放行合法枚举并过滤脏值', () => {
    expect(
      validateMarketSearch({
        view: 'installed',
        tab: 'mcp',
        section: 'mcp_skills',
        item: 'official/verdor/hello',
      }),
    ).toEqual({
      view: 'installed',
      tab: 'mcp',
      section: 'mcp_skills',
      item: 'official/verdor/hello',
    });

    expect(
      validateMarketSearch({
        view: 'invalid',
        tab: 'evil',
        section: 'other',
        item: '',
      }),
    ).toEqual({});
  });

  it('sanitizePreferences 放行并钳制 marketDetailWidthPx 至 [360, 1200]', () => {
    const defaults = {
      lastMode: null,
      lastWorkspaceRoot: '',
      sidebarWidth: 264,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'client-1',
    };
    expect(sanitizePreferences({ marketDetailWidthPx: 200 }, defaults).marketDetailWidthPx).toBe(
      360,
    );
    expect(sanitizePreferences({ marketDetailWidthPx: 480 }, defaults).marketDetailWidthPx).toBe(
      480,
    );
    expect(sanitizePreferences({ marketDetailWidthPx: 2400 }, defaults).marketDetailWidthPx).toBe(
      1200,
    );
  });

  it('Settings 保持 4 组 × 10 项，extensions 迁出且保留全局指令与市场直达搜索项', () => {
    expect(SETTINGS_NAV_SECTIONS).toHaveLength(10);
    const ids = SETTINGS_NAV_SECTIONS.map((s) => s.id);
    expect(ids).toContain('instructions');
    expect(ids).not.toContain('extensions');

    const caps = getPlatformCapabilities();
    const mcpHits = searchSettingsItems('mcp', caps);
    expect(mcpHits.some((hit) => hit.marketTarget?.view === 'installed' && hit.marketTarget.tab === 'mcp')).toBe(
      true,
    );

    const runningSendHits = searchSettingsItems('排队发送', caps);
    expect(runningSendHits.some((hit) => hit.id === 'conversations-running-send-mode')).toBe(true);

    expect(useUiStore.getState().marketDetailWidthPx).toBe(MARKET_DETAIL_WIDTH_DEFAULT);
  });
});

describe('Market 辅助语义映射与 Store 行为', () => {
  it('正确推导 T0–T3 风险等级、MCP 实时状态与技能来源分组', () => {
    expect(getTrustTierMeta('T0').shortLabel).toBe('T0 文档');
    expect(getTrustTierMeta('T1').shortLabel).toBe('T1 远程');
    expect(getTrustTierMeta('T2').shortLabel).toBe('T2 沙箱');
    expect(getTrustTierMeta('T3').shortLabel).toBe('T3 本机执行');

    expect(
      getMcpStatusMeta({
        name: 'github',
        transport: 'stdio',
        target: 'npx -y @modelcontextprotocol/server-github',
        connected: true,
        toolCount: 4,
        lastError: '',
        enabled: true,
        status: 'connected',
        originKind: 'settings',
        sourcePluginId: '',
        tools: [],
      }).label,
    ).toBe('已连接');

    const grouped = groupSkillsByOrigin([
      {
        name: 'market-skill',
        description: 'from market',
        scope: 'plugin',
        path: '/p/SKILL.md',
        enabled: true,
        hasReferences: false,
        sourcePluginId: 'demo-plugin',
        sourceMarketId: 'official/demo/skill',
      },
      {
        name: 'ws-skill',
        description: 'from workspace',
        scope: 'project',
        path: '/repo/SKILL.md',
        enabled: true,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
      },
    ]);
    expect(grouped.map((g) => g.id)).toEqual(['plugin', 'workspace']);
  });

  it('useMarketStore 在旧版服务返回 unimplemented 时温和降级而不抛错', async () => {
    setVerdorClientForTests({
      listMarketSources: vi.fn(async () => ({ sources: [], unimplemented: true })),
      searchMarket: vi.fn(async () => ({
        items: [],
        nextCursor: '',
        totalEstimate: 0,
        warnings: [],
        unimplemented: true,
      })),
    } as unknown as VerdorClient);

    await useMarketStore.getState().loadSources();
    await useMarketStore.getState().searchCatalog();

    expect(useMarketStore.getState().sourcesUnimplemented).toBe(true);
    expect(useMarketStore.getState().searchUnimplemented).toBe(true);

    const html = renderToStaticMarkup(
      React.createElement(MarketDiscoverView, {
        selection: null,
        onSelectListing: vi.fn(),
        onGoInstalled: vi.fn(),
        onOpenExternalImport: vi.fn(),
      }),
    );
    expect(html).toContain('data-slot="market-discover-unimplemented"');
  });

  function renderInstalledTab(activeTab: 'mcp' | 'skills') {
    return renderToStaticMarkup(
      React.createElement(MarketInstalledView, {
        activeTab,
        onChangeTab: vi.fn(),
        selection: null,
        onSelect: vi.fn(),
        onOpenExternalImport: vi.fn(),
        workspaceRoot: '',
      }),
    );
  }

  it.each(['mcp', 'skills'] as const)('%s 空列表仍可从 Git 或本地导入', (activeTab) => {
    const html = renderInstalledTab(activeTab);
    expect(html).toContain('data-slot="market-installed-import-source"');
    expect(html).toContain('从 Git 或本地导入');
    if (activeTab === 'mcp') expect(html).toContain('data-slot="market-empty-add-mcp-btn"');
  });

  it('MarketDiscoverView / MarketInstalledView / MarketSourcesView 正常渲染真实列表数据', () => {
    useMarketStore.setState({
      sources: [
        {
          id: 'official',
          name: 'Verdor 官方市场',
          kind: 'http_api',
          url: 'https://plugins.verdor.dev',
          enabled: true,
          builtin: true,
          pinnedPubkeys: [],
          authConfigured: false,
          itemCount: 12,
          lastSyncedUnixMs: Date.now(),
          lastError: '',
        },
      ],
      items: [
        {
          sourceId: 'official',
          listingId: 'verdor/git-lens',
          section: 'plugins',
          kind: 'verdor_plugin',
          displayName: 'Git 洞察扩展',
          summary: '在对话侧栏快速查看提交历史与热力图',
          author: 'Verdor',
          categories: ['git'],
          tags: ['git'],
          trustTier: 'T1',
          verificationBadge: 'official',
          latestVersion: '1.2.0',
          iconUrl: '',
          installed: false,
          installedPluginId: '',
          installedVersion: '',
          updateAvailable: false,
          yanked: false,
          compatOk: true,
          compatNote: '',
          updatedAt: '2026-12-12T00:00:00Z',
        },
      ],
      mcpServers: [
        {
          name: 'linear-mcp',
          transport: 'streamable_http',
          target: 'https://mcp.linear.app/sse',
          connected: true,
          toolCount: 6,
          lastError: '',
          enabled: true,
          status: 'connected',
          originKind: 'plugin',
          sourcePluginId: 'linear-plugin',
          tools: [{ name: 'list_issues', description: '列出议题' }],
        },
      ],
      skills: [
        {
          name: 'go-doc',
          description: 'GoDoc 注释规范',
          scope: 'plugin',
          path: '/plugins/doc/skills/go-doc/SKILL.md',
          enabled: true,
          hasReferences: true,
          sourcePluginId: 'doc-pack',
          sourceMarketId: 'official/verdor/doc-pack',
        },
      ],
    });

    const discoverHtml = renderToStaticMarkup(
      React.createElement(MarketDiscoverView, {
        selection: null,
        onSelectListing: vi.fn(),
        onGoInstalled: vi.fn(),
        onOpenExternalImport: vi.fn(),
      }),
    );
    expect(discoverHtml).toContain('Git 洞察扩展');
    expect(discoverHtml).toContain('官方');
    expect(discoverHtml).toContain('T1 远程');

    const installedMcpHtml = renderInstalledTab('mcp');
    expect(installedMcpHtml).toContain('linear-mcp');
    expect(installedMcpHtml).toContain('已连接');
    expect(installedMcpHtml).toContain('6 个可用工具');
    expect(installedMcpHtml).toContain('data-slot="market-installed-import-source"');

    const installedSkillsHtml = renderInstalledTab('skills');
    expect(installedSkillsHtml).toContain('go-doc');
    expect(installedSkillsHtml).toContain('data-slot="market-installed-import-source"');

    const sourcesHtml = renderToStaticMarkup(
      React.createElement(MarketSourcesView, {
        selection: null,
        onSelect: vi.fn(),
      }),
    );
    expect(sourcesHtml).toContain('Verdor 官方市场');
    expect(sourcesHtml).toContain('内置官方源');
  });
});

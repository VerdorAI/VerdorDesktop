/**
 * 幽篁「市场」（Market）v2 双体系画布、添加双轨向导、设置迁移、偏好持久化与市场状态库单元测试（`design/0037`、`plan/0057`）。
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
import { MarketAddWizard } from '@/features/market/MarketAddWizard';
import { MarketDiscoverView } from '@/features/market/MarketDiscoverView';
import { MarketInstalledView } from '@/features/market/MarketInstalledView';
import { MarketRSide } from '@/features/market/MarketRSide';
import { MarketSourcesView } from '@/features/market/MarketSourcesView';
import {
  formatListingCapabilitySummary,
  getMarketScopeMeta,
  getMcpStatusMeta,
  getTrustTierMeta,
  groupSkillsByOrigin,
  parseMcpServersJsonSnippet,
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
  it('validateMarketSearch 放行合法枚举（含 all 与旧深链 sources）并过滤脏值', () => {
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

    expect(validateMarketSearch({ view: 'sources', tab: 'all' })).toEqual({
      view: 'sources',
      tab: 'all',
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

  it('Settings 保持 4 组 × 14 项，extensions 迁出且保留通知、全局指令、高阶能力、电脑操作与市场直达搜索项', () => {
    expect(SETTINGS_NAV_SECTIONS).toHaveLength(14);
    const ids = SETTINGS_NAV_SECTIONS.map((s) => s.id);
    expect(ids).toContain('notifications');
    expect(ids).toContain('instructions');
    expect(ids).toContain('advanced');
    expect(ids).toContain('computer');
    expect(ids).not.toContain('extensions');

    const caps = getPlatformCapabilities();
    const mcpHits = searchSettingsItems('mcp', caps);
    expect(
      mcpHits.some((hit) => hit.marketTarget?.view === 'installed' && hit.marketTarget.tab === 'mcp'),
    ).toBe(true);

    const runningSendHits = searchSettingsItems('排队发送', caps);
    expect(runningSendHits.some((hit) => hit.id === 'conversations-running-send-mode')).toBe(true);

    expect(useUiStore.getState().marketDetailWidthPx).toBe(MARKET_DETAIL_WIDTH_DEFAULT);
  });
});

describe('Market v2 辅助语义映射、JSON 解析与 Store 行为', () => {
  it('L0–L2 权限等级使用白话摘要（零 T0–T3 术语），并正确解析市场源 scope 与技能分组', () => {
    expect(getTrustTierMeta('T0').shortLabel).toBe('纯规则文档');
    expect(getTrustTierMeta('T1').shortLabel).toBe('联网访问');
    expect(getTrustTierMeta('T2').shortLabel).toBe('沙箱隔离');
    expect(getTrustTierMeta('T3').shortLabel).toBe('本机运行命令');
    for (const tier of ['T0', 'T1', 'T2', 'T3']) {
      expect(getTrustTierMeta(tier).label).not.toMatch(/\bT[0-3]\b/);
      expect(getTrustTierMeta(tier).shortLabel).not.toMatch(/\bT[0-3]\b/);
    }

    expect(getMarketScopeMeta('verdor_plugin').label).toBe('Verdor 插件源');
    expect(getMarketScopeMeta('agent_hub').label).toBe('MCP / Skill 生态源');
    expect(getMarketScopeMeta('hybrid').shortLabel).toBe('双区聚合源');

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

  it('parseMcpServersJsonSnippet 支持标准 mcpServers、远程 SSE 及异常校验', () => {
    const std = parseMcpServersJsonSnippet(
      JSON.stringify({
        mcpServers: {
          github: {
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-github'],
            env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'secret-placeholder' },
          },
        },
      }),
    );
    expect(std.ok).toBe(true);
    if (std.ok) {
      expect(std.entries).toHaveLength(1);
      expect(std.entries[0]?.name).toBe('github');
      expect(std.entries[0]?.transport).toBe('stdio');
      expect(std.entries[0]?.command).toBe('npx');
      expect(std.entries[0]?.args).toEqual(['-y', '@modelcontextprotocol/server-github']);
      expect(std.entries[0]?.env.GITHUB_PERSONAL_ACCESS_TOKEN).toBe('secret-placeholder');
    }

    const remote = parseMcpServersJsonSnippet(
      JSON.stringify({
        linear: {
          url: 'https://mcp.linear.app/sse',
          headers: { Authorization: 'Bearer tok' },
        },
      }),
    );
    expect(remote.ok).toBe(true);
    if (remote.ok) {
      expect(remote.entries[0]?.transport).toBe('sse');
      expect(remote.entries[0]?.url).toBe('https://mcp.linear.app/sse');
      expect(remote.entries[0]?.headers.Authorization).toBe('Bearer tok');
    }

    const bad = parseMcpServersJsonSnippet('{invalid');
    expect(bad.ok).toBe(false);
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
        workspaceRoot: '',
        onSelectListing: vi.fn(),
        onGoInstalled: vi.fn(),
        onOpenAddWizard: vi.fn(),
        onOpenSources: vi.fn(),
      }),
    );
    expect(html).toContain('data-slot="market-discover-unimplemented"');
  });

  function renderInstalledTab(activeTab: 'all' | 'plugins' | 'mcp' | 'skills') {
    return renderToStaticMarkup(
      React.createElement(MarketInstalledView, {
        activeTab,
        onChangeTab: vi.fn(),
        selection: null,
        onSelect: vi.fn(),
        onOpenAddWizard: vi.fn(),
        workspaceRoot: '',
      }),
    );
  }

  it.each(['mcp', 'skills'] as const)('%s 空列表展示引导按钮唤起统一添加向导', (activeTab) => {
    const html = renderInstalledTab(activeTab);
    if (activeTab === 'mcp') {
      expect(html).toContain('data-slot="market-empty-add-mcp-btn"');
      expect(html).toContain('接入 MCP 服务');
    } else {
      expect(html).toContain('导入 Agent 技能');
    }
  });

  it('MarketDiscoverView 渲染 3 卡双体系分流器、免配直装 vs 配置安装按钮与零 T0–T3 术语', () => {
    const quickItem = {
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
      quickInstallable: true,
      providesSummary: '右侧视图 · 2 个工具',
    };
    const configItem = {
      ...quickItem,
      listingId: 'community/docker-mcp',
      section: 'mcp_skills',
      kind: 'mcp_server',
      displayName: '本机 Docker MCP',
      trustTier: 'T3',
      verificationBadge: 'community',
      quickInstallable: false,
      providesSummary: '',
    };

    expect(formatListingCapabilitySummary(quickItem)).toBe('右侧视图 · 2 个工具');
    expect(formatListingCapabilitySummary(configItem)).toBe('本机运行命令');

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
          scope: 'hybrid',
        },
      ],
      items: [quickItem, configItem],
    });

    const discoverHtml = renderToStaticMarkup(
      React.createElement(MarketDiscoverView, {
        selection: null,
        workspaceRoot: '',
        onSelectListing: vi.fn(),
        onGoInstalled: vi.fn(),
        onOpenAddWizard: vi.fn(),
        onOpenSources: vi.fn(),
      }),
    );

    expect(discoverHtml).toContain('data-slot="market-ecosystem-switcher"');
    expect(discoverHtml).toContain('Verdor 插件体系');
    expect(discoverHtml).toContain('Agent MCP &amp; 技能体系');
    expect(discoverHtml).toContain('data-slot="market-card-quick-install"');
    expect(discoverHtml).toContain('data-slot="market-card-configure-install"');
    expect(discoverHtml).toContain('右侧视图 · 2 个工具');
    expect(discoverHtml).toContain('本机运行命令');
    expect(discoverHtml).not.toMatch(/T[0-3]\s*(文档|远程|沙箱|本机执行)/);
  });

  it('MarketInstalledView、MarketSourcesView、MarketAddWizard 与 MarketRSide 伴生跳转渲染正确', () => {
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
          scope: 'verdor_plugin',
        },
      ],
      updates: [
        {
          pluginId: 'git-lens',
          sourceId: 'official',
          listingId: 'verdor/git-lens',
          installedVersion: '1.0.0',
          latestVersion: '1.2.0',
          updateAvailable: true,
          yanked: false,
          advisorySeverity: '',
          advisoryReason: '',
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

    const installedAllHtml = renderInstalledTab('all');
    expect(installedAllHtml).toContain('data-slot="market-installed-tab-all"');
    expect(installedAllHtml).toContain('data-slot="market-update-all-btn"');
    expect(installedAllHtml).toContain('全部更新 (1)');
    expect(installedAllHtml).toContain('linear-mcp');
    expect(installedAllHtml).toContain('由插件 linear-plugin 注入');
    expect(installedAllHtml).toContain('go-doc');

    const sourcesHtml = renderToStaticMarkup(
      React.createElement(MarketSourcesView, {
        selection: null,
        onSelect: vi.fn(),
      }),
    );
    expect(sourcesHtml).toContain('Verdor 官方市场');
    expect(sourcesHtml).toContain('Verdor 插件源');

    const wizardHtml = renderToStaticMarkup(
      React.createElement(MarketAddWizard, {
        initialTrack: 'agent_capability',
        initialAgentSubTab: 'mcp',
        workspaceRoot: '/tmp/ws',
        onSelect: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(wizardHtml).toContain('data-slot="market-add-track-verdor_plugin"');
    expect(wizardHtml).toContain('data-slot="market-add-track-agent_capability"');
    expect(wizardHtml).toContain('data-slot="market-mcp-json-paste-box"');
    expect(wizardHtml).toContain('粘贴 JSON 配置快速填充');

    const mcpRsideHtml = renderToStaticMarkup(
      React.createElement(MarketRSide, {
        selection: { kind: 'mcp', name: 'linear-mcp' },
        workspaceRoot: '',
        wideRead: false,
        isMobile: false,
        onToggleWideRead: vi.fn(),
        onClose: vi.fn(),
        onSelect: vi.fn(),
      }),
    );
    expect(mcpRsideHtml).toContain('data-slot="market-mcp-goto-plugin"');
    expect(mcpRsideHtml).toContain('查看所属插件');
  });
});

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityBar, SidebarPanel, SidebarSearchInput } from '@/features/sidebar';
import { setSimulatedRuntimeOverride } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import { useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { ACTIVITY_BAR_WIDTH, useUiStore } from '@/stores/ui.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUsageStore } from '@/stores/usage.store';
import { findElement } from './helpers/settings-test-harness';

const navigate = vi.hoisted(() => vi.fn());
const mockPathname = vi.hoisted(() => ({ value: '/nodes/demo' }));
vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  useNavigate: () => navigate,
  useLocation: () => mockPathname.value,
  useRouter: () => undefined,
}));

function clickActivity(action: string, settings: boolean) {
  useUiStore.setState({ settingsModalOpen: settings });
  let button: React.ReactElement<Record<string, unknown>> | null = null;
  function Capture() {
    const tree = ActivityBar({ settings });
    button = findElement(tree, (el) => el.props['data-slot'] === `activity-${action}`);
    return tree;
  }
  renderToStaticMarkup(<Capture />);
  expect(button).not.toBeNull();
  const click = (button as React.ReactElement | null)?.props as { onClick: () => void };
  click.onClick();
  expect(useUiStore.getState().settingsModalOpen).toBe(settings && action === 'theme');
}

function clickInSettings(action: string) {
  clickActivity(action, true);
}

// SSR 测试按客户端方式读取 Zustand 的当前快照。
vi.mock('@/stores/connection.store', async (original) => {
  const actual = await original<typeof import('@/stores/connection.store')>();
  const { useConnectionStore: store } = actual;
  return {
    ...actual,
    useConnectionStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});
vi.mock('@/stores/usage.store', async (original) => {
  const { useUsageStore: store } = await original<typeof import('@/stores/usage.store')>();
  return { useUsageStore: Object.assign((select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()), store) };
});
vi.mock('@/stores/artifact.store', async (original) => {
  const { useArtifactStore: store } = await original<typeof import('@/stores/artifact.store')>();
  return { useArtifactStore: Object.assign((select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()), store) };
});
vi.mock('@/stores/ui.store', async (original) => {
  const actual = await original<typeof import('@/stores/ui.store')>();
  const { useUiStore: store } = actual;
  return {
    ...actual,
    useUiStore: Object.assign(
      (select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()),
      store,
    ),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mockPathname.value = '/nodes/demo';
  useArchiveStore.setState(useArchiveStore.getInitialState(), true);
  useArtifactStore.setState(useArtifactStore.getInitialState(), true);
  useProjectStore.setState(useProjectStore.getInitialState(), true);
  useSessionStore.setState(useSessionStore.getInitialState(), true);
  navigate.mockReset();
  useUiStore.setState(useUiStore.getInitialState(), true);
  useConnectionStore.setState(useConnectionStore.getInitialState(), true);
  useUsageStore.setState(useUsageStore.getInitialState(), true);
});

describe('桌面活动栏与会话栏', () => {
  it.each(['home', 'settings'])('设置页 %s 仅返回原工作台', (action) => {
    useUiStore.setState({ sidebarQuery: '原筛选' });
    clickInSettings(action);
    expect(navigate).not.toHaveBeenCalled();
    expect(useUiStore.getState().sidebarQuery).toBe('原筛选');
  });

  it.each(['projects', 'artifacts', 'automations', 'market', 'usage'])('先关闭设置再打开 %s', (action) => {
    useConnectionStore.setState({ activeNodeId: 'demo' });
    navigate.mockImplementation(() => expect(useUiStore.getState().settingsModalOpen).toBe(false));
    clickInSettings(action);
    expect(navigate).toHaveBeenCalledWith({ to: `/nodes/$nodeId/${action}`, params: { nodeId: 'demo' } });
  });

  it('切换主题时保持设置打开', () => {
    const setTheme = vi.fn();
    useUiStore.setState({ setTheme });
    clickInSettings('theme');
    expect(setTheme).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('移除独立对话图标，左侧依次为首页、项目、产物、自动化、市场、用量', () => {
    const bar = renderToStaticMarkup(<ActivityBar settings={false} />);
    const slots = [
      ...bar.matchAll(/data-slot="(activity-(?:home|chats|projects|artifacts|automations|market|usage))"/g),
    ].map((m) => m[1]);
    expect(slots).toEqual([
      'activity-home',
      'activity-projects',
      'activity-artifacts',
      'activity-automations',
      'activity-market',
      'activity-usage',
    ]);
    expect(bar).not.toContain('activity-chats');
    expect(bar).toContain('aria-label="项目"');
    expect(bar).toContain('aria-label="产物"');

    // 活跃会话下高亮仍归属首页（Home）
    useSessionStore.setState({ activeSessionId: 's-1' });
    useUiStore.setState({ sidebarOpen: true, sidebarKindFilter: 'all' });
    const activeBar = renderToStaticMarkup(<ActivityBar settings={false} />);
    expect(activeBar).toMatch(/data-slot="activity-home"[^>]*aria-current="page"/);
  });

  it('点击首页显示全部对话，离开独立画布时回到活跃会话或欢迎页', () => {
    useConnectionStore.setState({ activeNodeId: 'demo' });
    useUiStore.setState({ sidebarOpen: false, sidebarKindFilter: 'project', sidebarRepoFilter: 'demo' });
    useProjectStore.setState({ selectedFilterRepoId: 'demo' });
    clickActivity('home', false);
    expect(useUiStore.getState()).toMatchObject({
      sidebarOpen: true,
      sidebarKindFilter: 'all',
      sidebarRepoFilter: null,
    });
    expect(useProjectStore.getState().selectedFilterRepoId).toBeNull();
    expect(navigate).not.toHaveBeenCalled();

    mockPathname.value = '/nodes/demo/market';
    useSessionStore.setState({ activeSessionId: 's-42' });
    clickActivity('home', false);
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/sessions/$sessionId',
      params: { nodeId: 'demo', sessionId: 's-42' },
    });

    useSessionStore.setState({ activeSessionId: null });
    clickActivity('home', false);
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId',
      params: { nodeId: 'demo' },
    });

    mockPathname.value = '/nodes/demo/projects';
    useSessionStore.setState({ activeSessionId: 's-99' });
    clickActivity('home', false);
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/sessions/$sessionId',
      params: { nodeId: 'demo', sessionId: 's-99' },
    });

    mockPathname.value = '/nodes/demo/artifacts';
    useSessionStore.setState({ activeSessionId: 's-77' });
    clickActivity('home', false);
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/sessions/$sessionId',
      params: { nodeId: 'demo', sessionId: 's-77' },
    });
  });

  it('产物入口关闭归档视图并跳转至 /nodes/$nodeId/artifacts，未读版本亮起微标且路由匹配时高亮', () => {
    useConnectionStore.setState({
      activeNodeId: 'demo',
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        handshake: {
          daemonId: 'd-1',
          daemonEpoch: 'e-1',
          daemonVersion: '0.2.3',
          protocolVersion: 1,
          ephemeral: false,
          capabilities: ['artifacts.v1'],
        } as never,
      },
    });
    useArtifactStore.setState({
      artifacts: [
        {
          artifactId: 'art_unread_1',
          daemonId: 'd-1',
          projectId: 'proj-1',
          creatorSessionId: 's-1',
          latestSessionId: 's-1',
          title: '架构设计文档',
          typeName: 'document',
          providerPluginId: '',
          headVersion: 2,
          seenVersion: 1,
          linkedMountId: '',
          linkedRelativePath: '',
          createdUnixMs: 1_700_000_000_000,
          updatedUnixMs: 1_700_000_005_000,
          deletedUnixMs: 0,
          openCommentCount: 0,
          unsentCommentCount: 0,
          activeHold: null,
        },
      ],
    });
    useArchiveStore.setState({ viewing: true });
    clickActivity('artifacts', false);
    expect(useArchiveStore.getState().viewing).toBe(false);
    expect(navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/artifacts',
      params: { nodeId: 'demo' },
    });

    mockPathname.value = '/nodes/demo/artifacts';
    const artifactsBar = renderToStaticMarkup(<ActivityBar settings={false} />);
    expect(artifactsBar).toMatch(/data-slot="activity-artifacts"[^>]*aria-current="page"/);
    expect(artifactsBar).not.toMatch(/data-slot="activity-home"[^>]*aria-current="page"/);
    expect(artifactsBar).toContain('data-slot="sidebar-artifacts-dot-unread"');
  });

  it('项目入口关闭归档视图并跳转至 /nodes/$nodeId/projects，路由匹配时高亮', () => {
    useConnectionStore.setState({ activeNodeId: 'demo' });
    useArchiveStore.setState({ viewing: true });
    clickActivity('projects', false);
    expect(useArchiveStore.getState().viewing).toBe(false);
    expect(navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: 'demo' },
    });

    mockPathname.value = '/nodes/demo/projects';
    const projectsBar = renderToStaticMarkup(<ActivityBar settings={false} />);
    expect(projectsBar).toMatch(/data-slot="activity-projects"[^>]*aria-current="page"/);
    expect(projectsBar).not.toMatch(/data-slot="activity-home"[^>]*aria-current="page"/);
  });

  it('新对话按钮位于顶栏 Logo 右侧，筛选条已移除，抽屉与预览保留全局入口', () => {
    const base = { windowId: 'day', resetsAtUnixMs: 0, displayName: '', accountId: 'default', accountLabel: '' };
    useUsageStore.setState({ quotaAlertsByProvider: {
      a: { ...base, providerId: 'a', level: 'warning', usedPercent: 99 },
      b: { ...base, providerId: 'b', level: 'critical', usedPercent: 95 },
    } });
    const panel = renderToStaticMarkup(<SidebarPanel integrated />);
    const asideOpenEnd = panel.indexOf('>', panel.indexOf('data-slot="sidebar-panel"')) + 1;
    const headerStart = panel.indexOf('<div data-slot="sidebar-header"');
    expect(panel.slice(asideOpenEnd, headerStart).trim()).toBe('');
    const headerSlice = panel.slice(headerStart, panel.indexOf('data-slot="sidebar-search"'));
    const searchSlice = panel.slice(panel.indexOf('data-slot="sidebar-search"'), panel.indexOf('data-slot="project-tree"'));
    expect(headerSlice).toContain('data-slot="sidebar-brand"');
    expect(headerSlice).toContain('data-slot="sidebar-new-chat"');
    expect(searchSlice).not.toContain('data-slot="sidebar-new-chat"');
    expect(panel).not.toMatch(/sidebar-shortcuts|sidebar-kind-filter|sidebar-repo-filter|全部项目|自由对话/);
    expect(panel).toContain('node-switcher-trigger');
    expect(panel).toContain('data-sidebar-resize="true"');
    expect(panel).not.toMatch(/sidebar-market-nav|sidebar-usage-nav|切换明暗主题|偏好与系统设置/);
    const bar = renderToStaticMarkup(<ActivityBar settings />);
    expect(bar).toContain(`width:${ACTIVITY_BAR_WIDTH}px`);
    expect(bar).toMatch(/activity-footer[^>]*shrink-0[^>]*>.*activity-theme.*activity-settings/);
    for (const view of [<ActivityBar settings={false} />, <SidebarPanel inDrawer />, <SidebarPanel floating isPeek />]) {
      const html = renderToStaticMarkup(view);
      expect(html).toContain('b 额度已用 95%');
      expect(html).toContain('切换明暗主题');
      expect(html).not.toContain('data-sidebar-resize');
      expect(html).toContain('市场');
    }
  });

  it('集成态顶栏按平台避让红绿灯与折叠键，并让搜索框按输入状态互斥展示清除键或 Lucide 图标快捷键', () => {
    setSimulatedRuntimeOverride('electron');
    try {
      vi.stubGlobal('navigator', { platform: 'MacIntel' });
      useUiStore.setState({ isWindowFullscreen: false, sidebarQuery: '' });
      const macHtml = renderToStaticMarkup(<SidebarPanel integrated />);
      const macHeader = macHtml.slice(
        macHtml.indexOf('data-slot="sidebar-header"'),
        macHtml.indexOf('data-slot="sidebar-search"'),
      );
      expect(macHeader).toContain('h-[52px]');
      expect(macHeader).toContain('pl-[80px]');
      // 空态展示 Lucide Command 图标 + K，不直接渲染 Unicode ⌘ 字符
      const macShortcutBtn = macHtml.match(
        /<button[^>]*data-slot="sidebar-search-shortcut"[^>]*>([\s\S]*?)<\/button>/,
      );
      expect(macShortcutBtn?.[1]).toContain('data-slot="sidebar-search-shortcut-command-icon"');
      expect(macShortcutBtn?.[1]).toContain('<svg');
      expect(macShortcutBtn?.[1]).toContain('>K<');
      expect(macShortcutBtn?.[1]).not.toContain('⌘');
      expect(macHtml).not.toContain('data-slot="sidebar-search-clear"');

      // 全屏下不再预留红绿灯与折叠键宽度
      useUiStore.setState({ isWindowFullscreen: true });
      const macFullscreenHtml = renderToStaticMarkup(<SidebarPanel integrated />);
      const macFullscreenHeader = macFullscreenHtml.slice(
        macFullscreenHtml.indexOf('data-slot="sidebar-header"'),
        macFullscreenHtml.indexOf('data-slot="sidebar-search"'),
      );
      expect(macFullscreenHeader).not.toContain('pl-[80px]');
      expect(macFullscreenHeader).toContain('pl-1');

      // Windows 平台下渲染标准 Ctrl+K
      vi.stubGlobal('navigator', { platform: 'Win32' });
      useUiStore.setState({ isWindowFullscreen: false, sidebarQuery: '' });
      const winHtml = renderToStaticMarkup(<SidebarPanel integrated />);
      const winShortcutBtn = winHtml.match(
        /<button[^>]*data-slot="sidebar-search-shortcut"[^>]*>([\s\S]*?)<\/button>/,
      );
      expect(winShortcutBtn?.[1]).toContain('Ctrl+K');
      expect(winShortcutBtn?.[1]).not.toContain('sidebar-search-shortcut-command-icon');

      // 侧栏搜索词非空时，SidebarPanel 自动隐藏快捷键并渲染清空按钮
      useUiStore.setState({ isWindowFullscreen: false, sidebarQuery: 'verdor' });
      const withQueryHtml = renderToStaticMarkup(<SidebarPanel integrated />);
      expect(withQueryHtml).toContain('data-slot="sidebar-search-clear"');
      expect(withQueryHtml).not.toContain('data-slot="sidebar-search-shortcut"');

      // 点击清空按钮立即调用 onChange('') 清空内容
      const onChange = vi.fn();
      const onOpenCommandPalette = vi.fn();
      let clearButton: React.ReactElement<Record<string, unknown>> | null = null;
      function CaptureSearch() {
        const tree = SidebarSearchInput({
          value: 'hello',
          onChange,
          placeholder: '搜索',
          ariaLabel: '搜索',
          integrated: true,
          commandPaletteAriaLabel: '打开命令面板',
          onOpenCommandPalette,
        });
        clearButton = findElement(tree, (el) => el.props['data-slot'] === 'sidebar-search-clear');
        expect(findElement(tree, (el) => el.props['data-slot'] === 'sidebar-search-shortcut')).toBeNull();
        return tree;
      }
      renderToStaticMarkup(<CaptureSearch />);
      expect(clearButton).not.toBeNull();
      ((clearButton as React.ReactElement | null)?.props as { onClick: () => void }).onClick();
      expect(onChange).toHaveBeenCalledWith('');
      expect(onOpenCommandPalette).not.toHaveBeenCalled();
    } finally {
      setSimulatedRuntimeOverride(null);
    }
  });
});

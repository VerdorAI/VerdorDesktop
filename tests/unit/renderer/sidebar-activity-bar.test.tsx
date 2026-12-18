import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityBar, SidebarPanel } from '@/features/sidebar';
import { useConnectionStore } from '@/stores/connection.store';
import { ACTIVITY_BAR_WIDTH, useUiStore } from '@/stores/ui.store';
import { useProjectStore } from '@/stores/project.store';
import { useUsageStore } from '@/stores/usage.store';
import { findElement } from './helpers/settings-test-harness';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  useNavigate: () => navigate,
  useLocation: () => '/nodes/demo',
  useRouter: () => undefined,
}));

function clickInSettings(action: string) {
  useUiStore.setState({ settingsModalOpen: true });
  let button: React.ReactElement<Record<string, unknown>> | null = null;
  function Capture() {
    const tree = ActivityBar({ settings: true });
    button = findElement(tree, (el) => el.props['data-slot'] === `activity-${action}`);
    return tree;
  }
  renderToStaticMarkup(<Capture />);
  const click = (button as React.ReactElement | null)?.props as { onClick: () => void };
  click.onClick();
  expect(useUiStore.getState().settingsModalOpen).toBe(action === 'theme');
}

// SSR 测试按客户端方式读取 Zustand 的当前快照。
vi.mock('@/stores/connection.store', async (original) => {
  const { useConnectionStore: store } = await original<typeof import('@/stores/connection.store')>();
  return { useConnectionStore: Object.assign((select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()), store) };
});
vi.mock('@/stores/usage.store', async (original) => {
  const { useUsageStore: store } = await original<typeof import('@/stores/usage.store')>();
  return { useUsageStore: Object.assign((select: (s: ReturnType<typeof store.getState>) => unknown) => select(store.getState()), store) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useProjectStore.setState(useProjectStore.getInitialState(), true);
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

  it.each(['market', 'usage'])('先关闭设置再打开 %s', (action) => {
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

  it('从项目返回对话时取消类型与仓库筛选', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    useUiStore.setState({ sidebarOpen: true, sidebarKindFilter: 'project', sidebarRepoFilter: 'demo' });
    useProjectStore.setState({ selectedFilterRepoId: 'demo' });
    clickInSettings('chats');
    expect(useUiStore.getState()).toMatchObject({ sidebarKindFilter: 'all', sidebarRepoFilter: null });
    expect(useProjectStore.getState().selectedFilterRepoId).toBeNull();
  });

  it('项目入口清空搜索并切换筛选', () => {
    useUiStore.setState({ sidebarOpen: true, sidebarQuery: '原筛选', sidebarKindFilter: 'free' });
    clickInSettings('projects');
    expect(useUiStore.getState()).toMatchObject({ sidebarKindFilter: 'project', sidebarQuery: '' });
  });

  it('桌面不重复全局入口，抽屉与预览保留入口，额度优先展示严重预警', () => {
    const base = { windowId: 'day', resetsAtUnixMs: 0, displayName: '', accountId: 'default', accountLabel: '' };
    useUsageStore.setState({ quotaAlertsByProvider: {
      a: { ...base, providerId: 'a', level: 'warning', usedPercent: 99 },
      b: { ...base, providerId: 'b', level: 'critical', usedPercent: 95 },
    } });
    const panel = renderToStaticMarkup(<SidebarPanel integrated />);
    expect(panel).toContain('node-switcher-trigger');
    expect(panel).toContain('sidebar-new-chat');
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
});

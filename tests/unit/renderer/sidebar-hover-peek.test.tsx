import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { SidebarHoverPeek } from '@/features/sidebar/SidebarHoverPeek';
import { useUiStore } from '@/stores/ui.store';
import { findElement } from './helpers/settings-test-harness';

vi.mock('@/features/sidebar/SidebarPanel', () => ({
  SidebarPanel: ({ className }: { className: string }) => <aside className={className} />,
}));

// SSR 下也读取定时器更新后的当前快照。
vi.mock('@/stores/ui.store', async (original) => {
  const ui = await original<typeof import('@/stores/ui.store')>();
  const store = ui.useUiStore;
  const selectCurrent = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...ui, useUiStore: Object.assign(selectCurrent, store) };
});

afterEach(() => {
  vi.useRealTimers();
  useUiStore.setState(useUiStore.getInitialState(), true);
});

it('折叠和短暂经过不挂载预览面板，持续悬停才挂载，进入抽屉取消延迟关闭', () => {
  vi.useFakeTimers();
  let tree: React.ReactNode;
  function Capture() {
    tree = SidebarHoverPeek({ enabled: true, onPinSidebar: vi.fn() }) as React.ReactElement;
    return tree;
  }
  const render = () => renderToStaticMarkup(<Capture />);
  const pointer = (slot: string) => findElement(tree, (el) => el.props['data-slot'] === slot)!.props as {
    onMouseEnter: () => void;
    onMouseLeave: () => void;
  };

  expect(render()).not.toContain('<aside');
  const hotspot = pointer('sidebar-peek-hotspot');
  hotspot.onMouseEnter();
  vi.advanceTimersByTime(119);
  hotspot.onMouseLeave();
  vi.advanceTimersByTime(220);
  expect(render()).not.toContain('<aside');

  pointer('sidebar-peek-hotspot').onMouseEnter();
  vi.advanceTimersByTime(120);
  expect(render()).toContain('<aside');
  pointer('sidebar-peek-hotspot').onMouseLeave();
  const drawer = pointer('sidebar-hover-peek');
  drawer.onMouseEnter();
  vi.advanceTimersByTime(220);
  expect(useUiStore.getState().sidebarPeekOpen).toBe(true);
  drawer.onMouseLeave();
  vi.advanceTimersByTime(220);
  expect(useUiStore.getState().sidebarPeekOpen).toBe(false);
});

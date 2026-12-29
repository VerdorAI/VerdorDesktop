import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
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
  return {
    ...actual,
    create: createLive,
  };
});

import {
  RightModuleIcon,
  RightModuleLaunchpad,
  RightPluginIcon,
  RightSideCard,
  RightSideStack,
  computeKeepAliveKeys,
} from '@/features/right-side';
import { RIGHT_SIDE_MODULES, useUiStore } from '@/stores/ui.store';

describe('Right Side shell Keep-Alive, occlusion & plugin tabs (design/0008)', () => {
  afterEach(() => {
    useUiStore.getState().reset();
  });

  describe('4. Keep-Alive offscreen host & global overlay occlusion aggregation', () => {
    it('preserves terminal and registered plugin keys across tab switches via computeKeepAliveKeys', () => {
      const store = useUiStore.getState();
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual([]);

      // 打开终端再切回 Git 时，终端实例保留在离屏 Keep-Alive 宿主中
      store.openModuleInPane(0, 'terminal');
      store.openModuleInPane(0, 'git');
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual(['pane:0:terminal']);

      // 在第 2 窗格注册并打开插件后切回文件，插件槽位仍保留在 Keep-Alive 宿主中
      store.registerRightSidePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.65 },
      });
      store.openPluginInPane(1, 'linear-workbench');
      store.openModuleInPane(1, 'files');
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual([
        'pane:0:terminal',
        'pane:1:plugin:linear-workbench',
      ]);

      const html = renderToStaticMarkup(
        React.createElement(RightSideStack, {
          visible: true,
          viewportWidth: 1440,
        }),
      );
      expect(html).toContain('data-keep-alive-host="true"');
      expect(html).toContain('data-keep-alive-slot="pane:0:terminal"');
      expect(html).toContain('data-keep-alive-slot="pane:1:plugin:linear-workbench"');

      // 显式关闭终端标签页后释放其 Keep-Alive 槽位
      store.closeTabInPane(0, 'terminal');
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual([
        'pane:1:plugin:linear-workbench',
      ]);
    });

    it('exposes global overlay and per-pane browser occlusion attributes on RightSideStack', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);

      let html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="false"');
      expect(html).toContain('data-pane0-browser-occluded="false"');
      expect(html).toContain('data-pane1-browser-occluded="false"');

      // 轻量 HoverCard（bugs/0156）绝不触发原生浏览器冻结遮挡，且内部引用计数防多卡踩踏
      store.setHoverCardOpen(true);
      store.setHoverCardOpen(true);
      expect(useUiStore.getState().hoverCardOpen).toBe(true);
      expect(useUiStore.getState().hoverCardOpenCount).toBe(2);
      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="false"');
      expect(html).toContain('data-pane0-browser-occluded="false"');
      expect(html).toContain('data-pane1-browser-occluded="false"');
      store.setHoverCardOpen(false);
      expect(useUiStore.getState().hoverCardOpen).toBe(true);
      store.setHoverCardOpen(false);
      expect(useUiStore.getState().hoverCardOpen).toBe(false);

      // 重遮挡浮层态（拖拽调整 / 弹出层 / 命令面板）触发全窗格 WebContentsView 遮挡

      store.setRightDragging(true);
      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="true"');
      store.setRightDragging(false);

      store.adjustPopoverOpenCount(1);
      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="true"');
      store.adjustPopoverOpenCount(-1);

      // 分栏模式下，上窗格展开全高 Sheet 仅遮挡下窗格浏览器视图
      store.setRightSplit(true);
      store.openModuleInPane(0, 'git');
      store.openModuleInPane(1, 'browser');
      store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');

      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="false"');
      expect(html).toContain('data-pane0-browser-occluded="false"');
      expect(html).toContain('data-pane1-browser-occluded="true"');
    });
  });

  describe('5. Plugin ui.right_side@v1 slots & authoritative module naming/icon sync', () => {
    it('syncs module labels (变更/文件/看板/终端/浏览器) & Activity icon and maps RightPluginIcon with Puzzle fallback', () => {
      expect(RIGHT_SIDE_MODULES.find((m) => m.id === 'git')?.label).toBe('变更');
      expect(RIGHT_SIDE_MODULES.find((m) => m.id === 'files')?.label).toBe('文件');
      const boardMeta = RIGHT_SIDE_MODULES.find((m) => m.id === 'board');
      expect(boardMeta?.label).toBe('看板');
      expect(boardMeta?.lucideIcon).toBe('activity');
      const terminalMeta = RIGHT_SIDE_MODULES.find((m) => m.id === 'terminal');
      expect(terminalMeta?.label).toBe('终端');
      expect(terminalMeta?.policy).toBe('sheet-on-select');

      const boardSvg = renderToStaticMarkup(
        React.createElement(RightModuleIcon, { moduleId: 'board' }),
      );
      expect(boardSvg).toContain('lucide-activity');
      expect(boardSvg).toContain('stroke-width="1.75"');

      const kanbanSvg = renderToStaticMarkup(
        React.createElement(RightPluginIcon, { icon: 'Kanban' }),
      );
      expect(kanbanSvg).toContain('lucide-kanban');
      expect(kanbanSvg).toContain('stroke-width="1.75"');

      const dbSvg = renderToStaticMarkup(
        React.createElement(RightPluginIcon, { icon: 'database' }),
      );
      expect(dbSvg).toContain('lucide-database');

      const fallbackSvg = renderToStaticMarkup(
        React.createElement(RightPluginIcon, { icon: 'NonExistentCustomIcon' }),
      );
      expect(fallbackSvg).toContain('lucide-puzzle');
    });

    it('renders extensions in Launchpad only when registered plugins exist (omits register=false)', () => {
      const store = useUiStore.getState();

      // 无插件注册时不渲染空「扩展」分区
      let html = renderToStaticMarkup(
        React.createElement(RightModuleLaunchpad, { paneIdx: 0 }),
      );
      expect(html).toContain('变更');
      expect(html).toContain('文件');
      expect(html).toContain('看板');
      expect(html).toContain('终端');
      expect(html).toContain('可展详情');
      expect(html).not.toContain('data-slot="right-launchpad-extensions"');

      // register=false 的插件禁止暴露在启动台
      store.registerRightSidePluginSlot({
        pluginId: 'silent-tools',
        register: false,
        title: 'Silent Tools',
      });
      html = renderToStaticMarkup(
        React.createElement(RightModuleLaunchpad, { paneIdx: 0 }),
      );
      expect(html).not.toContain('data-slot="right-launchpad-extensions"');
      expect(html).not.toContain('Silent Tools');

      // register=true 的插件出现在「扩展」分组下
      store.registerRightSidePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        description: 'Linear Issue 协作看板',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.65 },
      });
      html = renderToStaticMarkup(
        React.createElement(RightModuleLaunchpad, { paneIdx: 0 }),
      );
      expect(html).toContain('data-slot="right-launchpad-extensions"');
      expect(html).toContain('扩展');
      expect(html).toContain('Linear');
      expect(html).toContain('data-pane-open-plugin="linear-workbench"');
    });

    it('renders plugin tabs with Sheet vs locked-compact enforcement and hides list on mobile Sheet', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);

      // 1) sheet-on-open 策略在激活插件标签时自动展开 Sheet
      store.registerRightSidePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-open', defaultWidthRatio: 0.65 },
      });
      expect(store.openPluginInPane(0, 'linear-workbench')).toBe(true);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      const desktopPluginHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 1440,
          isMobileViewport: false,
        }),
      );
      expect(desktopPluginHtml).toContain('data-plugin-tab="linear-workbench"');
      expect(desktopPluginHtml).toContain('data-slot="right-plugin-pane"');
      expect(desktopPluginHtml).toContain('data-slot="right-plugin-sheet"');
      expect(desktopPluginHtml).toContain('data-slot="right-plugin-list"');
      // 卡片宽度按 0.65 * 1440 = 936px 应用到容器样式，且顶栏不渲染像素角标
      expect(desktopPluginHtml).toContain('width:936px');
      expect(desktopPluginHtml).not.toContain('data-pane-badge');

      // 移动端全屏 Sheet 下隐藏插件紧凑列表，仅展示详情区
      const mobilePluginHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 390,
          isNarrowViewport: true,
          isMobileViewport: true,
        }),
      );
      expect(mobilePluginHtml).toContain('data-slot="right-plugin-sheet"');
      expect(mobilePluginHtml).not.toContain('data-slot="right-plugin-list"');

      // 2) locked-compact 插件（sheet.enabled === false）锁定紧凑态并拒绝展开 Sheet
      store.registerRightSidePluginSlot({
        pluginId: 'metrics-compact',
        register: true,
        title: 'Metrics',
        icon: 'Database',
        sheet: { enabled: false, policy: 'locked-compact' },
      });
      expect(store.openPluginInPane(0, 'metrics-compact')).toBe(true);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      expect(store.requestPluginSheetOpen(0, 'metrics-compact', 'item/1')).toBe(false);

      const lockedHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 1440,
          isMobileViewport: false,
        }),
      );
      expect(lockedHtml).toContain('data-plugin-locked-compact="true"');
      expect(lockedHtml).not.toContain('data-slot="right-plugin-sheet"');
      expect(lockedHtml).not.toContain('data-plugin-open-sheet-trigger');
      expect(lockedHtml).not.toContain('锁定紧凑');
    });
  });
});

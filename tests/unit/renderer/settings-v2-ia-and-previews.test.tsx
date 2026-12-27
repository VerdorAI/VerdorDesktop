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
import {
  AppearanceSection,
  ContextualDeviceScopePill,
  ConversationsPrivacySection,
  LiveAtelierDeskPreview,
  MotionMicroDemo,
  SETTINGS_NAV_SECTIONS,
  SettingsNav,
  SettingsSelect,
  TypographySection,
} from '@/features/settings';
import { getPlatformCapabilities } from '@/platform/runtime';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

afterEach(() => {
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Settings V2 信息架构、作用域语义与可视化预览编排', () => {
  it('SETTINGS_NAV_SECTIONS 精确维护 4 组 · 15 项扁平菜单与 6 app / 9 device 作用域划分', () => {
    expect(SETTINGS_NAV_SECTIONS).toHaveLength(15);
    const appSections = SETTINGS_NAV_SECTIONS.filter((s) => s.scope === 'app').map((s) => s.id);
    const deviceSections = SETTINGS_NAV_SECTIONS.filter((s) => s.scope === 'device').map(
      (s) => s.id,
    );
    expect(appSections).toEqual([
      'appearance',
      'typography',
      'shortcuts',
      'notifications',
      'devices',
      'about',
    ]);
    expect(deviceSections).toEqual([
      'models',
      'agents',
      'advanced',
      'marketplace',
      'instructions',
      'conversations',
      'browser',
      'computer',
      'proxy',
    ]);
  });

  it('浏览器分类可直接切换，原生控制按能力检索，预览可跨平台跳转', () => {
    const capabilities = getPlatformCapabilities();
    const web = { ...capabilities, canEmbedNativeBrowser: false };
    const desktop = { ...capabilities, canEmbedNativeBrowser: true };
    const ui = useUiStore.getState();
    ui.openSettingsModal('conversations');
    ui.setSettingsSection('browser');
    expect(useUiStore.getState().settingsActiveSection).toBe('browser');
    expect(searchSettingsItems('受信任的主机', web)).toHaveLength(0);
    expect(searchSettingsItems('高级调试', web)).toHaveLength(0);
    expect(searchSettingsItems('受信任的主机', desktop)[0]?.sectionId).toBe('browser');
    expect(searchSettingsItems('公网链接', web)[0]?.sectionId).toBe('browser');
    const cookie = searchSettingsItems('cookie', web)[0];
    ui.setSettingsSection('appearance');
    ui.openSettingsModal(cookie.sectionId, cookie.rowId);
    expect(useUiStore.getState()).toMatchObject({
      settingsActiveSection: 'browser',
      settingsFocusRowId: 'settings-row-browser-internal-cookies',
    });
  });

  it('SettingsNav V2 移除顶部设备卡片、置顶搜索框，并渲染全部 4 组 11 项菜单', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsNav, {
        activeSection: 'appearance',
        onSelectSection: () => {},
        searchQuery: '',
        onSearchQueryChange: () => {},
      }),
    );

    expect(html).not.toContain('data-slot="settings-nav-device-head"');
    expect(html).toContain('data-slot="settings-nav-search"');
    expect(html).toContain('data-slot="settings-nav-scope-divider"');
    expect(html).toContain('设置对象');
    expect(html).toContain('偏好与视觉');
    expect(html).toContain('模型与能力');
    expect(html).toContain('工作区与数据');
    expect(html).toContain('系统与设备');
    for (const sec of SETTINGS_NAV_SECTIONS) {
      expect(html).toContain(`data-slot="settings-nav-item-${sec.id}"`);
    }
  });

  it('ContextualDeviceScopePill 在已连接本机/远端设备时呈现清晰角色标签', () => {
    useConnectionStore.setState((prev) => ({
      ...prev,
      activeNodeId: 'local-daemon',
      connection: {
        ...prev.connection,
        status: 'connected',
        mode: 'persistent',
        handshake: {
          daemonId: 'local-daemon',
          hostname: 'MacBook-Pro',
          daemonVersion: '0.1.0',
          protocolVersion: '1',
        } as unknown as NonNullable<typeof prev.connection.handshake>,
      },
    }));

    const html = renderToStaticMarkup(React.createElement(ContextualDeviceScopePill));
    expect(html).toContain('data-slot="settings-device-scope-pill"');
    expect(html).toContain('MacBook-Pro');
    expect(html).toContain('本机');
  });

  it('AppearanceSection 挂载可视化图卡与 MotionMicroDemo，且仅在悬浮看板模式展开尺寸滑块', () => {
    useUiStore.setState({ boardPlacement: 'embedded' });
    const embeddedHtml = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(embeddedHtml).toContain('data-slot="settings-theme-picker-grid"');
    expect(embeddedHtml).not.toContain('data-slot="settings-chat-stage-picker-grid"');
    expect(embeddedHtml).toContain('data-slot="settings-board-picker-grid"');
    expect(embeddedHtml).toContain('data-slot="settings-motion-micro-demo"');
    expect(embeddedHtml).toContain('data-slot="settings-ambient-background"');
    expect(embeddedHtml).toContain('data-slot="settings-ambient-background-dynamic"');
    expect(embeddedHtml).toContain('data-slot="settings-ambient-background-static"');
    expect(embeddedHtml).toContain('data-slot="settings-ambient-background-off"');
    expect(embeddedHtml).toContain('背景光影');
    expect(embeddedHtml).toContain('动态光影');
    expect(embeddedHtml).toContain('静态柔光');
    expect(embeddedHtml).toContain('完全关闭');
    expect(
      searchSettingsItems('背景动画', getPlatformCapabilities()).some(
        (item) => item.rowId === 'settings-row-ambient-background',
      ),
    ).toBe(true);
    expect(embeddedHtml).not.toContain('data-slot="live-atelier-desk-preview"');
    expect(embeddedHtml).not.toContain('data-slot="settings-board-floating-sizing"');

    useUiStore.setState({ boardPlacement: 'floating' });
    const floatingHtml = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(floatingHtml).toContain('data-slot="settings-board-floating-sizing"');
    expect(floatingHtml).toContain('data-slot="settings-board-height-range"');
    expect(floatingHtml).toContain('data-slot="settings-board-width-range"');

    useUiStore.setState({
      ambientBackgroundMode: 'dynamic',
      renderFrameRateMode: 'balanced',
    });
    const balancedHintHtml = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(balancedHintHtml).toContain('当前受动效档位或均衡节能模式限制，背景光晕已自动收拢为静态柔光');
  });

  it('TypographySection 独家承载 LiveAtelierDeskPreview 双向定位沙盒与完整排版/字体配置', () => {
    const html = renderToStaticMarkup(React.createElement(TypographySection));
    expect(html).toContain('data-slot="settings-typography-section"');
    expect(html).toContain('data-slot="live-atelier-desk-preview"');
    expect(html).toContain('data-slot="atelier-inspect-hint"');
    expect(html).toContain('data-slot="settings-ui-font-size"');
    expect(html).toContain('data-slot="settings-ui-font-size-stepper"');
    expect(html).toContain('data-slot="settings-markdown-scale"');
    expect(html).toContain('data-slot="settings-prose-font-size-stepper"');
    expect(html).toContain('data-slot="settings-font-code-scale"');
    expect(html).toContain('data-slot="settings-code-font-size-stepper"');
    expect(html).not.toContain('data-slot="settings-markdown-preset"');
    expect(html).not.toContain('data-slot="settings-markdown-streaming"');
    expect(html).toContain('data-slot="settings-font-ui"');
    expect(html).toContain('data-slot="settings-font-code-ligatures"');
  });

  it('LiveAtelierDeskPreview 与 MotionMicroDemo 分别响应双向检查回调和动效档位', () => {
    const onInspectRow = vi.fn();
    const previewHtml = renderToStaticMarkup(
      React.createElement(LiveAtelierDeskPreview, {
        host: 'typography',
        onInspectRow,
      }),
    );
    expect(previewHtml).toContain('data-slot="atelier-region-ui"');
    expect(previewHtml).toContain('data-slot="atelier-region-git"');
    expect(previewHtml).toContain('点击区域定位设置');

    useUiStore.setState({ motionMode: 'off', resolvedMotionMode: 'off' });
    const motionHtml = renderToStaticMarkup(
      React.createElement(MotionMicroDemo, { motionMode: 'off' }),
    );
    expect(motionHtml).toContain('data-resolved-motion="off"');
    expect(motionHtml).toContain('试演一次');
  });

  it('设置页无原生 <select>/<details> 控件回退，且自动归档锚点与搜索索引一致', () => {
    const appearanceHtml = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(appearanceHtml).not.toContain('<details');
    expect(appearanceHtml).not.toContain('data-slot="settings-chat-stage-style-toggle"');
    expect(appearanceHtml).toContain('data-slot="settings-board-preview-toggle"');

    const conversationsHtml = renderToStaticMarkup(
      React.createElement(ConversationsPrivacySection),
    );
    expect(conversationsHtml).not.toContain('<select');
    expect(conversationsHtml).toContain('data-settings-row-id="settings-row-archiving"');
    expect(conversationsHtml).toContain('data-settings-row-id="settings-row-worktree-retention"');
    expect(conversationsHtml).toContain('data-slot="settings-auto-archive-status"');

    const selectHtml = renderToStaticMarkup(
      React.createElement(SettingsSelect, {
        ariaLabel: '测试下拉',
        dataSlot: 'test-settings-select',
        value: '7',
        options: [
          { value: '0', label: '关闭' },
          { value: '7', label: '闲置 7 天' },
        ],
        onValueChange: () => {},
      }),
    );
    expect(selectHtml).toContain('role="combobox"');
    expect(selectHtml).toContain('data-slot="test-settings-select"');
    expect(selectHtml).toContain('闲置 7 天');
  });
});

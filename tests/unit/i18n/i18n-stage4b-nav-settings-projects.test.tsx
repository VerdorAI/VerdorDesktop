import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

const routerState = vi.hoisted(() => ({ navigate: vi.fn(async () => {}) }));

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useNavigate: () => routerState.navigate,
    useRouter: () => ({
      state: { location: { pathname: '/nodes/node-main' } },
      navigate: routerState.navigate,
    }),
    useLocation: (opts?: { select?: (loc: { pathname: string }) => unknown }) => {
      const loc = { pathname: '/nodes/node-main' };
      return opts?.select ? opts.select(loc) : loc;
    },
  };
});

import {
  buildCommandPaletteActionGroups,
  resolveCommandSessionMeta,
} from '@/components/common/commandPaletteItems';
import {
  SettingsNav,
  ShortcutsSection,
  getEditableShortcuts,
  getSettingsNavSections,
  getSettingsSearchIndex,
  getShortcutGroups,
  searchSettingsItems,
} from '@/features/settings';
import { ProjectsLibraryView } from '@/features/projects/ProjectsLibraryView';
import { ActivityBar } from '@/features/sidebar/ActivityBar';
import { SidebarPanel } from '@/features/sidebar/SidebarPanel';
import {
  changeRendererLanguage,
  getActiveRendererLocale,
  rendererI18n,
  setTestSystemLocaleOverride,
} from '@/i18n';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

function collectLeafEntries(
  obj: Record<string, unknown>,
  prefix = '',
): Map<string, unknown> {
  const entries = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [ck, cv] of collectLeafEntries(v as Record<string, unknown>, next)) {
        entries.set(ck, cv);
      }
    } else {
      entries.set(next, v);
    }
  }
  return entries;
}

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)].map((m) => m[1]).sort();
}

function renderWithI18n(element: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(I18nextProvider, { i18n: rendererI18n }, element),
  );
}

afterEach(async () => {
  setTestSystemLocaleOverride('zh-CN');
  await changeRendererLanguage('zh-CN', 'zh-CN');
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  routerState.navigate.mockReset();
});

describe('Stage 4B · 导航、设置动态索引、快捷键、命令面板与项目库双语验证', () => {
  it('nav / settings / projects 词典键集合、非空字符串与 {{param}} 占位符 100% 对称且零工程黑话', () => {
    const localesRoot = path.resolve(process.cwd(), 'src/shared/i18n/locales');
    const forbiddenEn = /\b(hydration|honest degradation|locked-compact|local_uds|spec-speak)\b/i;

    for (const ns of ['nav', 'settings', 'projects'] as const) {
      const zhJson = JSON.parse(
        fs.readFileSync(path.join(localesRoot, 'zh-CN', `${ns}.json`), 'utf8'),
      ) as Record<string, unknown>;
      const enJson = JSON.parse(
        fs.readFileSync(path.join(localesRoot, 'en-US', `${ns}.json`), 'utf8'),
      ) as Record<string, unknown>;

      const zhLeaves = collectLeafEntries(zhJson);
      const enLeaves = collectLeafEntries(enJson);
      expect([...enLeaves.keys()].sort(), `${ns} keys mismatch`).toEqual([...zhLeaves.keys()].sort());

      for (const [key, zhVal] of zhLeaves) {
        const enVal = enLeaves.get(key);
        expect(typeof zhVal, `zh-CN/${ns}.${key} must be string`).toBe('string');
        expect(typeof enVal, `en-US/${ns}.${key} must be string`).toBe('string');
        expect((zhVal as string).trim().length, `zh-CN/${ns}.${key} empty`).toBeGreaterThan(0);
        expect((enVal as string).trim().length, `en-US/${ns}.${key} empty`).toBeGreaterThan(0);
        expect(extractPlaceholders(enVal as string), `${ns}.${key} placeholder mismatch`).toEqual(
          extractPlaceholders(zhVal as string),
        );
        expect(enVal as string, `en-US/${ns}.${key} forbidden jargon`).not.toMatch(forbiddenEn);
      }
    }
  });

  it('en-US 下设置导航与跨分区搜索动态切换英文，且中英双语关键词双向互搜全命中', async () => {
    await changeRendererLanguage('en-US');
    expect(getActiveRendererLocale()).toBe('en-US');

    const enSections = getSettingsNavSections();
    expect(enSections).toHaveLength(15);
    expect(enSections.some((s) => s.id === 'marketplace')).toBe(true);
    expect(enSections.some((s) => s.id === 'proxy')).toBe(true);
    expect(enSections[0].title).toBe('Appearance & Layout');
    expect(enSections[0].groupLabel).toBe('Preferences');

    const caps = getPlatformCapabilities();
    const navHtml = renderWithI18n(
      React.createElement(SettingsNav, {
        activeSection: 'appearance',
        onSelectSection: () => {},
        searchQuery: '',
        onSearchQueryChange: () => {},
      }),
    );
    expect(navHtml).toContain('Appearance &amp; Layout');
    expect(navHtml).toContain('Shortcuts');
    expect(navHtml).toContain('Devices &amp; Connection');
    expect(navHtml).toContain('About &amp; Updates');
    expect(navHtml).not.toMatch(/[\u4e00-\u9fff]/);

    // 英文界面输入中文关键词也能命中，并返回英文标题
    const zhQueryInEnUi = searchSettingsItems('主题', caps);
    expect(zhQueryInEnUi.some((item) => item.id === 'appearance-theme')).toBe(true);
    const themeItemEn = zhQueryInEnUi.find((item) => item.id === 'appearance-theme');
    expect(themeItemEn?.title).not.toMatch(/[\u4e00-\u9fff]/);

    // 英文界面输入中文「快捷键」也能命中
    expect(searchSettingsItems('快捷键', caps).some((item) => item.sectionId === 'shortcuts')).toBe(true);

    // 切回中文界面，输入英文关键词也能命中，并返回中文标题
    await changeRendererLanguage('zh-CN');
    const enQueryInZhUi = searchSettingsItems('theme', caps);
    expect(enQueryInZhUi.some((item) => item.id === 'appearance-theme')).toBe(true);
    const themeItemZh = enQueryInZhUi.find((item) => item.id === 'appearance-theme');
    expect(themeItemZh?.title).toMatch(/[\u4e00-\u9fff]/);
    expect(getSettingsSearchIndex().length).toBeGreaterThan(20);
  });

  it('en-US 下 ShortcutsSection 动态生成英文分组与快捷键说明', async () => {
    await changeRendererLanguage('en-US');

    const groups = getShortcutGroups();
    expect(groups.map((g) => g.title)).toEqual([
      'Workspace Navigation',
      'Chat & Editing',
      'System Controls',
    ]);
    const shortcuts = getEditableShortcuts();
    expect(shortcuts.find((s) => s.id === 'command-palette')?.label).toBe('Open Command Palette');

    const html = renderWithI18n(React.createElement(ShortcutsSection, {}));
    expect(html).toContain('Workspace Navigation');
    expect(html).toContain('Open Command Palette');
    expect(html).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('en-US 下命令面板动作条目与会话元信息动态切换英文并保留中英双语检索词', async () => {
    await changeRendererLanguage('en-US');

    const groups = buildCommandPaletteActionGroups({
      effectiveNodeId: 'node-main',
      activeNodeId: 'node-main',
      nodes: [],
      resolvedTheme: 'dark',
      sidebarOpen: true,
      rightOpen: false,
      rightSplit: false,
      boardPlacement: 'embedded',
      setBoardPlacement: () => {},
      motionMode: 'full',
      resolvedMotionMode: 'full',
      shortcutSidebar: '⌘\\',
      shortcutRight: '⌘.',
      runAndClose: (fn) => fn(),
      openModuleInPane: () => {},
      setRightOpen: () => {},
      toggleRightSplit: () => {},
      toggleRight: () => {},
      setTheme: () => {},
      toggleSidebar: () => {},
      setMotionMode: () => {},
      pushToast: () => {},
      openDiagnosticsModal: () => {},
      navigateTo: () => {},
    });

    const settingsItem = groups.nodeItems.find((item) => item.key === 'open-settings');
    expect(settingsItem).toBeDefined();
    expect(settingsItem!.label).not.toMatch(/[\u4e00-\u9fff]/);
    // value 保留中英双语检索词，支持双语互搜
    expect(settingsItem!.value).toMatch(/settings/i);
    expect(settingsItem!.value).toMatch(/设置/);

    const sidebarToggle = groups.workbenchItems.find((item) => item.key === 'toggle-sidebar');
    expect(sidebarToggle?.label).not.toMatch(/[\u4e00-\u9fff]/);
    expect(sidebarToggle?.value).toMatch(/sidebar/i);
    expect(sidebarToggle?.value).toMatch(/侧边栏/);

    const meta = resolveCommandSessionMeta(
      { sessionId: 'sess-1' },
      {},
      [],
      null,
    );
    expect(meta.title).not.toMatch(/[\u4e00-\u9fff]/);
    expect(meta.projectName).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('en-US 下侧边栏与项目库主视图正确渲染英文文案且无残留硬编码中文', async () => {
    await changeRendererLanguage('en-US');
    useConnectionStore.setState({
      activeNodeId: 'node-main',
      connection: { ...useConnectionStore.getState().connection, status: 'connected' },
    });
    const sidebarHtml = renderWithI18n(React.createElement(SidebarPanel, { integrated: true }));
    expect(sidebarHtml).toContain('aria-label="New Chat"');
    expect(sidebarHtml).toContain('aria-label="Open Command Palette"');
    expect(sidebarHtml).toContain('aria-label="Drag to resize sidebar"');
    expect(sidebarHtml).not.toMatch(/[\u4e00-\u9fff]/);

    const activityBarHtml = renderWithI18n(React.createElement(ActivityBar));
    expect(activityBarHtml).toContain('Settings');
    expect(activityBarHtml).not.toMatch(/[\u4e00-\u9fff]/);

    const libraryHtml = renderWithI18n(
      React.createElement(ProjectsLibraryView, {
        repos: [],
        loading: false,
        unsupported: false,
        sidebarOpen: true,
        isElectron: true,
        hasMacTrafficLights: true,
        isNarrowViewport: false,
        onExpandSidebar: () => {},
        onRefresh: () => {},
        onOpenAddProject: () => {},
        onOpenDetail: () => {},
        onRequestRemove: () => {},
      }),
    );
    expect(libraryHtml).toContain('All Projects');
    expect(libraryHtml).toContain('Add Project Folder');
    expect(libraryHtml).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

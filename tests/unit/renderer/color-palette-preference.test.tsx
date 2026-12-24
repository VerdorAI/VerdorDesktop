import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_COLOR_PALETTE,
  isColorPalette,
  type DesktopPreferences,
} from '@shared/types/preferences';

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

const client = vi.hoisted(() => ({ getPreferences: vi.fn(), updatePreferences: vi.fn() }));
vi.mock('@/platform/runtime', async (original) => ({
  ...(await original<typeof import('@/platform/runtime')>()),
  getVerdorClient: () => client,
}));

/** 记录每次代码高亮色板同步时 `html[data-palette]` 的取值，用于校验写入顺序。 */
const syntaxSync = vi.hoisted(() => ({ paletteAtCall: [] as Array<string | undefined> }));
vi.mock('@/lib/syntax-palette', async (original) => ({
  ...(await original<typeof import('@/lib/syntax-palette')>()),
  syncSyntaxPalette: (_theme: string, root: { dataset: Record<string, string | undefined> }) => {
    syntaxSync.paletteAtCall.push(root.dataset.palette);
  },
}));

import { AppearanceSection } from '@/features/settings';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { getPlatformCapabilities } from '@/platform/runtime';
import { patchPreferencesInStorage, readPreferencesFromStorage } from '@/platform/web/storage';
import { useUiStore } from '@/stores/ui.store';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';

const ui = useUiStore.getState;

function stubDocument(): { dataset: Record<string, string | undefined> } {
  const root = {
    dataset: {} as Record<string, string | undefined>,
    classList: { toggle: vi.fn() },
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
  };
  vi.stubGlobal('document', { documentElement: root });
  return root;
}

beforeEach(() => {
  client.getPreferences.mockReset();
  client.updatePreferences.mockReset().mockResolvedValue(undefined);
  syntaxSync.paletteAtCall.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  ui().reset();
});

describe('配色方案枚举校验', () => {
  it('仅接受 qinqi 与 moon，默认琴漆朱批，拒绝已移除的旧配色与大小写变体', () => {
    expect(DEFAULT_COLOR_PALETTE).toBe('qinqi');
    expect(isColorPalette('moon')).toBe(true);
    expect(isColorPalette('qinqi')).toBe(true);
    for (const legacy of ['paper', 'biyori', 'ink-bamboo', 'MOON', '', null, undefined, 1]) {
      expect(isColorPalette(legacy)).toBe(false);
    }
  });
});

describe.each(['Electron', 'Web'])('%s 配色偏好持久化', (platform) => {
  it('首次默认琴漆朱批，旧值回落，合法补丁落盘，非法补丁保留上次选择', ({ onTestFinished }) => {
    let read: () => DesktopPreferences;
    let patch: (value: Partial<DesktopPreferences>) => DesktopPreferences;
    let seed: (raw: object) => void;
    if (platform === 'Electron') {
      const homeDir = mkdtempSync(join(tmpdir(), 'color-palette-prefs-'));
      onTestFinished(() => rmSync(homeDir, { recursive: true, force: true }));
      const paths = resolveVerdorPaths({ homeDir, machineId: 'test' });
      read = () => new DesktopStore(paths).loadPreferences();
      patch = (value) => new DesktopStore(paths).updatePreferences(value);
      seed = (raw) => writeFileSync(paths.desktopPreferencesFile, JSON.stringify(raw));
    } else {
      let json: string | null = null;
      vi.stubGlobal('window', {
        localStorage: {
          getItem: () => json,
          setItem: (_key: string, value: string) => {
            json = value;
          },
        },
      });
      read = readPreferencesFromStorage;
      patch = patchPreferencesInStorage;
      seed = (raw) => {
        json = JSON.stringify(raw);
      };
    }

    expect(read().colorPalette).toBe('qinqi');
    seed({ clientId: 'fixed', theme: 'light', colorPalette: 'paper' });
    expect(read()).toMatchObject({ theme: 'light', colorPalette: 'qinqi' });

    patch({ colorPalette: 'moon' });
    expect(read()).toMatchObject({ theme: 'light', colorPalette: 'moon' });
    patch({ colorPalette: 'biyori' as never });
    expect(read().colorPalette).toBe('moon');
    patch({ theme: 'dark' });
    expect(read()).toMatchObject({ theme: 'dark', colorPalette: 'moon' });
  });
});

it('主进程偏好清洗：缺失或非法配色回落默认值，合法值原样保留', () => {
  const defaults = { clientId: 'desktop-fixed', colorPalette: 'qinqi' } as DesktopPreferences;
  expect(sanitizePreferences({ colorPalette: 'moon' }, defaults).colorPalette).toBe('moon');
  expect(sanitizePreferences({ colorPalette: 'green' as never }, defaults).colorPalette).toBe('qinqi');
  expect(sanitizePreferences({}, { clientId: 'desktop-fixed' } as DesktopPreferences).colorPalette).toBe(
    'qinqi',
  );
});

describe('UI Store 配色切换与 DOM 同步', () => {
  it('setColorPalette 即时写入 data-palette（先于高亮色板同步）并保存偏好', () => {
    const root = stubDocument();
    ui().setColorPalette('moon');
    expect(ui().colorPalette).toBe('moon');
    expect(root.dataset.palette).toBe('moon');
    expect(syntaxSync.paletteAtCall.at(-1)).toBe('moon');
    expect(client.updatePreferences).toHaveBeenCalledWith({ colorPalette: 'moon' });

    ui().setTheme('light');
    expect(root.dataset.theme).toBe('light');
    expect(root.dataset.palette).toBe('moon');
  });

  it('非法配色被忽略且不触发保存', () => {
    const root = stubDocument();
    ui().setColorPalette('paper' as never);
    expect(ui().colorPalette).toBe('qinqi');
    expect(root.dataset.palette).toBeUndefined();
    expect(client.updatePreferences).not.toHaveBeenCalled();
  });

  it('水合读取已保存配色，旧值回落琴漆朱批，重置恢复默认', async () => {
    const root = stubDocument();
    client.getPreferences
      .mockResolvedValueOnce({ theme: 'dark', colorPalette: 'moon' })
      .mockResolvedValueOnce({ theme: 'dark', colorPalette: 'paper' });
    await ui().hydrateFromPreferences();
    expect(ui().colorPalette).toBe('moon');
    expect(root.dataset.palette).toBe('moon');
    expect(syntaxSync.paletteAtCall.at(-1)).toBe('moon');

    await ui().hydrateFromPreferences();
    expect(ui().colorPalette).toBe('qinqi');
    expect(root.dataset.palette).toBe('qinqi');

    ui().setColorPalette('moon');
    ui().reset();
    expect(ui().colorPalette).toBe('qinqi');
    expect(root.dataset.palette).toBe('qinqi');
  });
});

describe('外观设置配色选择', () => {
  it('配色双卡按当前深浅基调预览各自配色，主题三卡跟随当前配色', () => {
    useUiStore.setState({ theme: 'light', resolvedTheme: 'light', colorPalette: 'qinqi' });
    const html = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(html).toContain('data-slot="settings-color-palette-picker-grid"');
    expect(html).toContain('data-settings-row-id="settings-row-color-palette"');
    expect(html).toContain('月下竹影');
    expect(html).toContain('琴漆朱批');
    expect(html).toMatch(/data-slot="settings-color-palette-qinqi" aria-pressed="true"/);
    expect(html).toMatch(/data-slot="settings-color-palette-moon" aria-pressed="false"/);
    // 琴漆朱批为默认第一配色，卡片排在月下竹影之前
    expect(html.indexOf('settings-color-palette-qinqi')).toBeLessThan(html.indexOf('settings-color-palette-moon'));

    const paletteGrid = html.slice(html.indexOf('settings-color-palette-picker-grid'));
    expect(paletteGrid).toMatch(/data-palette-preview="moon" class="[^"]*theme-preview-light/);
    expect(paletteGrid).toMatch(/data-palette-preview="qinqi" class="[^"]*theme-preview-light/);

    const themeGrid = html.slice(
      html.indexOf('settings-theme-picker-grid'),
      html.indexOf('settings-color-palette-picker-grid'),
    );
    expect(themeGrid).toMatch(/data-palette-preview="qinqi" class="[^"]*theme-preview-dark/);
    expect(themeGrid).not.toContain('data-palette-preview="moon"');
    expect(themeGrid).toContain('浅色');
    expect(themeGrid).not.toContain('日和');
  });

  it('设置搜索可通过配色名称定位到配色行', () => {
    const hits = searchSettingsItems('琴漆朱批', getPlatformCapabilities());
    expect(hits.some((item) => item.rowId === 'settings-row-color-palette')).toBe(true);
  });
});

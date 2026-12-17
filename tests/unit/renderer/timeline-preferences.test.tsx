import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopPreferences } from '@shared/types/preferences';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { TimelinePreferencesRow } from '@/features/settings/sections/AppearanceSection';
import { createPlatformCapabilities } from '@/platform/capabilities';
import { patchPreferencesInStorage, readPreferencesFromStorage } from '@/platform/web/storage';
import { useUiStore } from '@/stores/ui.store';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import { createDeferred, findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const client = vi.hoisted(() => ({ getPreferences: vi.fn(), updatePreferences: vi.fn() }));
vi.mock('@/platform/runtime', async (original) => ({
  ...await original<typeof import('@/platform/runtime')>(),
  getVerdorClient: () => client,
}));

vi.mock('@/stores/ui.store', async (original) => {
  const actual = await original<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  const select = (selector: (state: ReturnType<typeof store.getState>) => unknown) =>
    selector(store.getState());
  return { ...actual, useUiStore: Object.assign(select, store) };
});

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>();
  const hooks: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      bridge.current ? bridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      bridge.current ? bridge.current.useContext(...args) : actual.useContext(...args)) as typeof actual.useContext,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      bridge.current ? bridge.current.useEffect(...args) : actual.useEffect(...args)) as typeof actual.useEffect,
    useLayoutEffect: ((...args: Parameters<typeof actual.useLayoutEffect>) =>
      bridge.current ? bridge.current.useEffect(...args) : actual.useLayoutEffect(...args)) as typeof actual.useLayoutEffect,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      bridge.current ? bridge.current.useRef(...args) : actual.useRef(...args)) as typeof actual.useRef,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      bridge.current ? bridge.current.useCallback(...args) : actual.useCallback(...args)) as typeof actual.useCallback,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      bridge.current ? bridge.current.useMemo(...args) : actual.useMemo(...args)) as typeof actual.useMemo,
  };
  return { ...hooks, default: hooks };
});

const defaults = { timelineDisplayMode: 'all', timelineRecentCount: 10 };
const recent = { timelineDisplayMode: 'recent', timelineRecentCount: 17 } as const;
const ui = useUiStore.getState;

beforeEach(() => {
  vi.resetAllMocks();
  ui().reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  ui().reset();
});

describe.each(['Electron', 'Web'])('%s 时间线偏好', (platform) => {
  it('首次、旧配置、单字段损坏、部分更新和重读均独立校验，保留其他偏好', ({ onTestFinished }) => {
    let read: () => DesktopPreferences;
    let patch: (value: Partial<DesktopPreferences>) => DesktopPreferences;
    let seed: (raw: object) => void;
    if (platform === 'Electron') {
      const homeDir = mkdtempSync(join(tmpdir(), 'timeline-prefs-'));
      onTestFinished(() => rmSync(homeDir, { recursive: true, force: true }));
      const paths = resolveVerdorPaths({ homeDir, machineId: 'test' });
      read = () => new DesktopStore(paths).loadPreferences();
      patch = (value) => new DesktopStore(paths).updatePreferences(value);
      seed = (raw) => writeFileSync(paths.desktopPreferencesFile, JSON.stringify(raw));
    } else {
      let json: string | null = null;
      vi.stubGlobal('window', { localStorage: {
        getItem: () => json,
        setItem: (_key: string, value: string) => { json = value; },
      } });
      read = readPreferencesFromStorage;
      patch = patchPreferencesInStorage;
      seed = (raw) => { json = JSON.stringify(raw); };
    }
    expect(read()).toMatchObject(defaults);
    const legacy = { clientId: 'fixed', theme: 'light', sidebarWidth: 310 };
    seed(legacy);
    expect(read()).toMatchObject({ ...legacy, ...defaults });
    seed({ ...legacy, ...recent, timelineDisplayMode: 'unknown' });
    expect(read()).toMatchObject({ ...recent, timelineDisplayMode: 'all' });
    seed({ ...legacy, ...recent, timelineRecentCount: '17' });
    expect(read()).toMatchObject({ ...recent, timelineRecentCount: 10 });
    patch({ timelineRecentCount: 17, timelineDisplayMode: 'invalid' as never });
    expect(read()).toMatchObject({ ...legacy, ...recent });
    patch({ timelineDisplayMode: 'collapsed', timelineRecentCount: 5.5 });
    patch({ terminalOpen: true, clientId: 'other' });
    expect(read()).toMatchObject({ ...legacy, terminalOpen: true, timelineDisplayMode: 'collapsed', timelineRecentCount: 17 });
  });
});

it('Web 禁写时继续使用内存选择，恢复后随下次补丁保存', () => {
  let json: string | null = null;
  const setItem = vi.fn((_key: string, value: string) => { json = value; });
  setItem.mockImplementationOnce(() => { throw new Error('quota'); });
  vi.stubGlobal('window', { localStorage: { getItem: () => json, setItem } });
  const first = patchPreferencesInStorage(recent);
  expect(readPreferencesFromStorage()).toMatchObject(recent);
  patchPreferencesInStorage({ theme: 'light' });
  expect(readPreferencesFromStorage()).toMatchObject({ ...recent, theme: 'light', clientId: first.clientId });
});

it('UI 加载、非法字段回退与重置均不触发保存', async () => {
  client.getPreferences.mockResolvedValueOnce(recent).mockResolvedValueOnce({ ...recent, timelineRecentCount: 51 });
  await ui().hydrateFromPreferences();
  expect(ui()).toMatchObject(recent);
  await ui().hydrateFromPreferences();
  expect(ui()).toMatchObject({ ...recent, timelineRecentCount: 10 });
  ui().reset();
  expect(ui()).toMatchObject(defaults);
  ui().setTimelineRecentCount(4);
  ui().setTimelineDisplayMode('bad' as never);
  expect(client.updatePreferences).not.toHaveBeenCalled();
});

it('连续切换即时生效、按顺序写完整快照，拒绝不回滚且下次有效修改重试', async () => {
  const first = createDeferred<void>();
  client.updatePreferences.mockReturnValueOnce(first.promise);
  ui().setTimelineDisplayMode('recent');
  ui().setTimelineRecentCount(17);
  ui().setTimelineDisplayMode('collapsed');
  expect(ui()).toMatchObject({ ...recent, timelineDisplayMode: 'collapsed' });
  await Promise.resolve();
  expect(client.updatePreferences.mock.calls).toEqual([[{ ...recent, timelineRecentCount: 10 }]]);
  first.reject(new Error('disk full'));
  await vi.waitFor(() => expect(client.updatePreferences).toHaveBeenCalledTimes(3));
  expect(client.updatePreferences.mock.calls.slice(1)).toEqual([[recent], [{ ...recent, timelineDisplayMode: 'collapsed' }]]);
  expect(ui().toasts.at(-1)?.message).toBe('本次已生效，未能保存到本机');
  expect(ui()).toMatchObject({ ...recent, timelineDisplayMode: 'collapsed' });
});

function mountRow() {
  const row = mountHookHarness(bridge, TimelinePreferencesRow, { focused: true });
  const segmented = () =>
    findElement(row.rerender(), ({ props }) => props.dataSlot === 'settings-timeline-display-mode')
      ?.props as {
      readonly value: string;
      readonly radioName?: string;
      readonly onChange: (next: string) => void;
    } | undefined;
  const field = () =>
    findElement(row.rerender(), ({ props }) => props.type === 'text')
      ?.props as React.InputHTMLAttributes<HTMLInputElement> | undefined;
  const stepButton = (slot: 'settings-timeline-count-decrement' | 'settings-timeline-count-increment') =>
    findElement(row.rerender(), ({ props }) => props['data-slot'] === slot)
      ?.props as React.ButtonHTMLAttributes<HTMLButtonElement> | undefined;
  const change = (value: string) => field()!.onChange!({ currentTarget: { value } } as React.ChangeEvent<HTMLInputElement>);
  const key = (key: string) => field()!.onKeyDown!({ key, nativeEvent: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as React.KeyboardEvent<HTMLInputElement>);
  const select = (mode: string) => segmented()!.onChange(mode);
  const html = () => renderToStaticMarkup(row.rerender());
  return { ...row, segmented, field, stepButton, change, key, select, html };
}

it('搜索指向同一行，使用支持原生方向键导航的同名单选组，非 recent 模式不展示子参数', () => {
  const row = mountRow();
  const markup = row.html();
  expect(markup).toContain('data-settings-row-id="settings-row-chat-timeline"');
  expect(markup).toContain('data-slot="segmented-hover-plate"');
  for (const query of ['时间线', '时间轴', 'Timeline', '过程步骤', '折叠', '最近']) {
    for (const platform of ['electron', 'web'] as const) {
      expect(searchSettingsItems(query, createPlatformCapabilities(platform))).toContainEqual(
        expect.objectContaining({ sectionId: 'appearance', rowId: 'settings-row-chat-timeline' }),
      );
    }
  }
  expect(row.segmented()).toMatchObject({ radioName: 'timeline-display-mode', value: 'all' });
  expect(markup).toContain('name="timeline-display-mode" checked="" value="all"');
  for (const mode of ['collapsed', 'recent']) {
    expect(markup).toContain(`name="timeline-display-mode" value="${mode}"`);
  }
  // 非 recent 模式不展示右侧步进框与示例文案
  expect(row.field()).toBeUndefined();
  expect(markup).not.toContain('data-slot="settings-timeline-recent-subrow"');
  expect(markup).not.toContain('示例：共 18 条');
  row.unmount();
});

it('Enter、失焦与步进按钮提交合法值；错误关联、Esc、切换模式与关闭均不泄露草稿', async () => {
  const row = mountRow();
  row.select('recent');
  expect(row.field()?.value).toBe('10');
  expect(row.html()).toContain('data-slot="settings-timeline-count-stepper"');
  expect(row.html()).toContain('收起前 8 条，显示最近 10 条');
  row.stepButton('settings-timeline-count-increment')!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  expect(ui().timelineRecentCount).toBe(11);
  row.stepButton('settings-timeline-count-decrement')!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  expect(ui().timelineRecentCount).toBe(10);
  row.change('1');
  expect(ui().timelineRecentCount).toBe(10);
  row.change(' 5 ');
  row.key('Enter');
  expect(ui().timelineRecentCount).toBe(5);
  row.change('17');
  row.field()!.onBlur!({} as React.FocusEvent<HTMLInputElement>);
  expect(row.html()).toContain('收起前 1 条，显示最近 17 条');
  row.change('50');
  row.key('Enter');
  expect(row.html()).toContain('共 18 条，全部显示');
  for (const value of ['', '4', '51', '5.5', '1e1']) {
    row.change(value);
    row.key('Enter');
    expect(row.field()).toMatchObject({ value, 'aria-invalid': true, 'aria-describedby': 'timeline-count-error' });
    expect(row.html()).toContain('id="timeline-count-error"');
    expect(row.html()).toContain('请输入 5 到 50 之间的整数');
    expect(ui().timelineRecentCount).toBe(50);
  }
  row.key('Escape');
  expect(row.field()).toMatchObject({ value: '50', 'aria-invalid': false });
  row.change('4');
  row.field()!.onBlur!({} as React.FocusEvent<HTMLInputElement>);
  expect(row.field()?.['aria-invalid']).toBe(true);
  row.select('collapsed');
  expect(row.field()).toBeUndefined();
  expect(row.html()).not.toContain('data-slot="settings-timeline-recent-subrow"');
  expect(row.html()).not.toContain('示例：共 18 条');
  row.select('recent');
  expect(row.field()?.value).toBe('50');
  row.change('');
  row.key('Enter');
  row.unmount();
  const reopened = mountRow();
  expect(reopened.field()).toMatchObject({ value: '50', 'aria-invalid': false });
  reopened.unmount();
  await vi.waitFor(() => expect(client.updatePreferences).toHaveBeenCalledTimes(8));
});

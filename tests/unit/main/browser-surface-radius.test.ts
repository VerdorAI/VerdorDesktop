import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, WebContentsView } from 'electron';

vi.mock('electron', () => ({
  BaseWindow: class {},
  nativeImage: { createEmpty: () => ({ isEmpty: () => true }) },
  session: { fromPartition: () => ({}) },
  shell: { openExternal: vi.fn() },
  WebContentsView: class {},
}));
vi.mock('electron-context-menu', () => ({ default: () => () => {} }));

import { BrowserSurfaceManager } from '../../../src/main/browser/browser-surface-manager';

class MockWebContents extends EventEmitter {
  private destroyed = false;
  private url = '';
  public session = {};
  public isDestroyed() { return this.destroyed; }
  public destroy() { this.destroyed = true; }
  public close() { this.destroyed = true; }
  public getURL() { return this.url; }
  public getTitle() { return 'Demo'; }
  public isLoading() { return false; }
  public navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  public setWindowOpenHandler = vi.fn();
  public setBackgroundThrottling = vi.fn();
  public async loadURL(url: string) { this.url = url; }
}

function createHarness() {
  const created: Array<{ radiusCalls: number[]; bounds?: unknown; view: WebContentsView }> = [];
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    on: vi.fn(),
    removeListener: vi.fn(),
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  } as unknown as BrowserWindow;

  const manager = new BrowserSurfaceManager(() => win, () => {}, {
    createView: () => {
      const wc = new MockWebContents();
      const rec = { radiusCalls: [] as number[], bounds: undefined as unknown, view: null as unknown as WebContentsView };
      const view = {
        webContents: wc,
        setBounds: (b: unknown) => { rec.bounds = b; },
        setVisible: vi.fn(),
        setBorderRadius: (r: number) => { rec.radiusCalls.push(r); },
      } as unknown as WebContentsView;
      rec.view = view;
      created.push(rec);
      return view;
    },
    openExternal: vi.fn(),
    installContextMenu: () => () => {},
  });
  return { manager, created };
}

describe('Q-08: BrowserSurfaceManager 同心 8px 圆角基线与动态 cornerRadiusPx 同步', () => {
  it('默认采用 8px 同心圆角贴合无内边框呼吸边，支持动态切换 0px/12px 并在非法值时抛出校验错误', async () => {
    const { manager, created } = createHarness();
    await manager.navigate('pane-0', 'https://verdor.dev', { x: 0, y: 40, width: 800, height: 600, insetPx: 0 });
    expect(created[0].radiusCalls.at(-1)).toBe(8);
    expect(created[0].radiusCalls.every((r) => r === 8)).toBe(true);

    manager.syncBounds('pane-0', { x: 0, y: 40, width: 800, height: 600, insetPx: 0, cornerRadiusPx: 0 });
    expect(created[0].radiusCalls.at(-1)).toBe(0);

    manager.syncBounds('pane-0', { x: 200, y: 40, width: 390, height: 600, insetPx: 0, cornerRadiusPx: 8 });
    expect(created[0].radiusCalls.at(-1)).toBe(8);

    await manager.setOccluded('pane-0', true);
    await manager.setOccluded('pane-0', false, {
      bounds: { x: 200, y: 40, width: 390, height: 600, insetPx: 0, cornerRadiusPx: 12 },
    });
    expect(created[0].radiusCalls.at(-1)).toBe(12);

    expect(() =>
      manager.syncBounds('pane-0', { x: 0, y: 40, width: 800, height: 600, insetPx: 0, cornerRadiusPx: 99 }),
    ).toThrow();
    manager.disposeAll();
  });
});

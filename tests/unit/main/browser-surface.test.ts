import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContentsView, WindowOpenHandlerResponse } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  BrowserSurfaceManager,
  computeInsetBrowserBounds,
  validateAllowedBrowserUrl,
  type BrowserSurfaceHost,
} from '../../../src/main/browser';
import type {
  BrowserNavigationState,
  BrowserViewportBounds,
} from '../../../src/shared/types/browser';

vi.mock('electron', () => ({ shell: {}, WebContentsView: class {} }));
vi.mock('electron-context-menu', () => ({ default: () => () => undefined }));

// ==============================
// Electron 宿主替身
// ==============================

const bounds = { x: 50, y: 70, width: 300, height: 200 };
const snapshotDataUrl = 'data:image/png;base64,cHJldmlldy1mcmFtZQ==';

class PreviewContents extends EventEmitter {
  url = 'about:blank';
  title = '预览文档';
  loading = false;
  destroyed = false;
  windowOpen?: (details: { url: string }) => WindowOpenHandlerResponse;
  readonly capturePage = vi.fn(async () => ({
    isEmpty: () => false,
    toDataURL: () => snapshotDataUrl,
  }));
  readonly getURL = () => this.url;
  readonly getTitle = () => this.title;
  readonly isLoading = () => this.loading;
  readonly isDestroyed = () => this.destroyed;
  readonly navigationHistory = {
    canGoBack: () => true,
    canGoForward: () => false,
  };

  async loadURL(url: string): Promise<void> {
    this.loading = true;
    this.emit('did-start-loading');
    this.url = url;
    this.emit('did-navigate');
    this.loading = false;
    this.emit('did-stop-loading');
  }

  setWindowOpenHandler(handler: NonNullable<PreviewContents['windowOpen']>): void {
    this.windowOpen = handler;
  }

  close(): void {
    this.destroyed = true;
    this.removeAllListeners();
  }
}

class PreviewView {
  readonly webContents = new PreviewContents();
  bounds?: BrowserViewportBounds;
  visible = true;
  menuDisposed = false;

  setBounds(next: BrowserViewportBounds): void {
    this.bounds = next;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
  }
}

function createHarness() {
  const attached = new Set<PreviewView>();
  const created: PreviewView[] = [];
  const states: BrowserNavigationState[] = [];
  const external: string[] = [];
  const win = {
    isDestroyed: () => false,
    contentView: {
      addChildView: (view: PreviewView) => attached.add(view),
      removeChildView: (view: PreviewView) => attached.delete(view),
    },
  } as unknown as BrowserWindow;
  const createView: BrowserSurfaceHost['createView'] = vi.fn((options) => {
    expect(options?.webPreferences).toEqual({
      partition: 'persist:verdor-preview',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    });
    const view = new PreviewView();
    created.push(view);
    return view as unknown as WebContentsView;
  });
  const manager = new BrowserSurfaceManager(() => win, (state) => states.push(state), {
    createView,
    openExternal: async (url) => { external.push(url); },
    installContextMenu: (options) => {
      const view = created.find((candidate) => candidate.webContents === options?.window as unknown);
      if (!view) throw new Error('菜单应绑定至预览 WebContents');
      return () => { view.menuDisposed = true; };
    },
  });
  return { manager, attached, created, states, external };
}

// ==============================
// 浏览器导航安全与原生资源生命周期
// ==============================

describe('BrowserSurfaceManager', () => {
  it('仅允许 HTTP(S) 并阻止页面弹窗及非法重定向', async () => {
    for (const url of ['file:///tmp/secret', 'javascript:alert(1)', 'data:text/html,hi', 'electron://settings']) {
      expect(() => validateAllowedBrowserUrl(url)).toThrow(/不允许使用/);
    }
    expect(validateAllowedBrowserUrl(' http://localhost:5173 ')).toBe('http://localhost:5173/');
    expect(validateAllowedBrowserUrl('https://example.test/docs')).toBe('https://example.test/docs');

    const { manager, created, states, external } = createHarness();
    await expect(manager.navigate('pane-0', 'file:///tmp/secret', bounds)).rejects.toThrow(/file:/);
    expect(created).toHaveLength(0);
    await manager.navigate('pane-0', 'https://example.test/docs', bounds);
    const contents = created[0].webContents;

    expect(contents.windowOpen?.({ url: 'file:///tmp/secret' })).toEqual({ action: 'deny' });
    expect(contents.windowOpen?.({ url: 'https://docs.example.test' })).toEqual({ action: 'deny' });
    expect(external).toEqual(['https://docs.example.test/']);

    const preventDefault = vi.fn();
    contents.emit('will-redirect', { url: 'data:text/html,hi', isMainFrame: true, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(states.at(-1)?.lastError).toMatch(/data:/);
  });

  it('应用 8px 内缩，截取末帧并在解除遮挡时恢复到最新边界', async () => {
    expect(computeInsetBrowserBounds({ x: 10, y: 20, width: 6, height: 10 })).toEqual({
      x: 18, y: 28, width: 1, height: 1,
    });
    const { manager, created } = createHarness();
    await manager.navigate('pane-0', 'https://example.test/docs', bounds);
    const view = created[0];
    expect(view.bounds).toEqual({ x: 58, y: 78, width: 284, height: 184 });

    const freeze = manager.setOccluded('pane-0', true);
    expect(view.visible).toBe(false);
    manager.syncBounds('pane-0', { x: 80, y: 90, width: 210, height: 180 });
    expect(view.bounds).toEqual({ x: 58, y: 78, width: 284, height: 184 });
    await expect(freeze).resolves.toEqual({ snapshotDataUrl });
    await expect(manager.setOccluded('pane-0', true)).resolves.toEqual({ snapshotDataUrl });
    expect(view.webContents.capturePage).toHaveBeenCalledOnce();

    await manager.setOccluded('pane-0', false);
    expect(view.visible).toBe(true);
    expect(view.bounds).toEqual({ x: 88, y: 98, width: 194, height: 164 });

    const outdated = manager.setOccluded('pane-0', true);
    await manager.setOccluded('pane-0', false);
    await expect(outdated).resolves.toEqual({});
    expect(view.visible).toBe(true);
  });

  it('广播导航、主帧错误及最近 20 条控制台告警和错误', async () => {
    const { manager, created, states } = createHarness();
    await manager.navigate('pane-1', 'https://example.test/docs', bounds);
    expect(states.at(-1)).toMatchObject({
      paneKey: 'pane-1', url: 'https://example.test/docs', title: '预览文档',
      isLoading: false, canGoBack: true,
    });
    expect(states.some((state) => state.isLoading)).toBe(true);

    const contents = created[0].webContents;
    contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', contents.url, true);
    for (let lineNumber = 1; lineNumber <= 23; lineNumber += 1) {
      contents.emit('console-message', {
        level: lineNumber === 23 ? 'error' : 'warning', lineNumber,
        message: `issue at ${lineNumber}`, sourceId: 'https://example.test/runtime.js',
      });
    }
    const last = states.at(-1);
    contents.emit('console-message', { level: 'info', message: '正常输出' });
    expect(states.at(-1)).toBe(last);
    expect(last?.lastError).toBe('ERR_NAME_NOT_RESOLVED');
    expect(last?.recentConsoleErrors.map((issue) => issue.line)).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    ]);
    expect(last?.recentConsoleErrors.at(-1)).toMatchObject({
      level: 'error', message: 'issue at 23', sourceId: 'https://example.test/runtime.js',
    });
  });

  it('复用两个合法槽位并完整回收单个和全部窗口资源', async () => {
    const { manager, created, attached } = createHarness();
    await manager.navigate('pane-0', 'https://example.test/first', bounds);
    await manager.navigate('pane-0', 'https://example.test/next', bounds);
    await manager.navigate('pane-1', 'http://localhost:5173', bounds);
    await expect(manager.navigate('pane-2' as 'pane-0', 'https://example.test', bounds))
      .rejects.toThrow(/槽位/);
    expect(created).toHaveLength(2);

    manager.disposeView('pane-0');
    expect([...attached]).toEqual([created[1]]);
    expect(created[0].menuDisposed).toBe(true);
    expect(created[0].webContents.isDestroyed()).toBe(true);

    manager.disposeAll();
    manager.disposeAll();
    expect(attached.size).toBe(0);
    expect(created[1].menuDisposed).toBe(true);
    expect(created[1].webContents.isDestroyed()).toBe(true);
  });
});

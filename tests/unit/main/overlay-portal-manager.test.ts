import { EventEmitter } from 'node:events';
import type { BrowserWindow, Rectangle } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  OverlayPortalManager,
  computeOverlayPortalScreenRect,
  isOverlayPortalWindowOpen,
} from '../../../src/main/browser/overlay-portal-manager';
import {
  OVERLAY_PORTAL_SHADOW_MARGIN_PX,
  OVERLAY_PORTAL_WINDOW_NAME,
} from '../../../src/shared/types/browser';

class MockParentWindow extends EventEmitter {
  destroyed = false;
  visible = true;
  minimized = false;
  contentBounds: Rectangle = { x: 100, y: 60, width: 1440, height: 900 };
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  isMinimized = () => this.minimized;
  getContentBounds = () => ({ ...this.contentBounds });
}

class MockPortalWindow extends EventEmitter {
  destroyed = false;
  visible = false;
  parent: unknown = null;
  bounds: Rectangle = { x: 0, y: 0, width: 1, height: 1 };
  clampMinX?: number;
  windowOpenHandler?: (details: { url: string }) => { action: string };
  readonly webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => this.destroyed,
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: string }) => {
      this.windowOpenHandler = handler;
    },
  });
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  getParentWindow = () => this.parent;
  setParentWindow = vi.fn((p: unknown) => {
    this.parent = p;
  });
  setBounds = vi.fn((next: Rectangle) => {
    const clampedX =
      this.clampMinX !== undefined ? Math.max(this.clampMinX, next.x) : next.x;
    this.bounds = { ...next, x: clampedX };
  });
  getBounds = () => ({ ...this.bounds });
  showInactive = vi.fn(() => {
    this.visible = true;
  });
  show = vi.fn(() => {
    this.visible = true;
  });
  focus = vi.fn();
  hide = vi.fn(() => {
    this.visible = false;
  });
  destroy = vi.fn(() => {
    this.destroyed = true;
    this.visible = false;
    this.emit('closed');
  });
}

describe('OverlayPortalManager (bugs/0156)', () => {
  it('严格按精确 frameName 与空白/about:blank URL 白名单放行透明子窗口并锁死沙盒选项', () => {
    expect(isOverlayPortalWindowOpen({ frameName: OVERLAY_PORTAL_WINDOW_NAME, url: '' })).toBe(true);
    expect(
      isOverlayPortalWindowOpen({ frameName: OVERLAY_PORTAL_WINDOW_NAME, url: 'about:blank' }),
    ).toBe(true);
    expect(
      isOverlayPortalWindowOpen({ frameName: OVERLAY_PORTAL_WINDOW_NAME, url: 'https://evil.test' }),
    ).toBe(false);
    expect(
      isOverlayPortalWindowOpen({ frameName: OVERLAY_PORTAL_WINDOW_NAME, url: 'file:///etc/passwd' }),
    ).toBe(false);
    expect(isOverlayPortalWindowOpen({ frameName: '_blank', url: '' })).toBe(false);
    expect(isOverlayPortalWindowOpen({ frameName: 'other', url: 'about:blank' })).toBe(false);

    const parent = new MockParentWindow();
    const manager = new OverlayPortalManager();

    expect(
      manager.handleWindowOpen(parent as unknown as BrowserWindow, {
        frameName: '_blank',
        url: 'https://verdor.dev',
      }),
    ).toBeNull();

    const allowed = manager.handleWindowOpen(parent as unknown as BrowserWindow, {
      frameName: OVERLAY_PORTAL_WINDOW_NAME,
      url: 'about:blank',
    });
    expect(allowed).toMatchObject({
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent,
        transparent: true,
        frame: false,
        hasShadow: false,
        focusable: false,
        skipTaskbar: true,
        resizable: false,
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      },
    });
  });

  it('精确换算客户区坐标为含阴影边距的屏幕 DIP 坐标，并在 OS 推回屏内时校准内容偏移', () => {
    const computed = computeOverlayPortalScreenRect(
      { x: 100, y: 60, width: 1440, height: 900 },
      { x: 520, y: 140, width: 320, height: 240 },
    );
    expect(computed).toEqual({
      rect: {
        x: 100 + 520 - OVERLAY_PORTAL_SHADOW_MARGIN_PX,
        y: 60 + 140 - OVERLAY_PORTAL_SHADOW_MARGIN_PX,
        width: 320 + OVERLAY_PORTAL_SHADOW_MARGIN_PX * 2,
        height: 240 + OVERLAY_PORTAL_SHADOW_MARGIN_PX * 2,
      },
      paddingPx: OVERLAY_PORTAL_SHADOW_MARGIN_PX,
      contentScreenX: 620,
      contentScreenY: 200,
    });
    expect(
      computeOverlayPortalScreenRect(
        { x: 0, y: 0, width: 1000, height: 800 },
        { x: 10, y: 10, width: 0, height: 100 },
      ),
    ).toBeNull();

    const parent = new MockParentWindow();
    const portal = new MockPortalWindow();
    portal.parent = parent;
    portal.clampMinX = 100;
    const manager = new OverlayPortalManager();
    manager.attachPortalWindow(
      parent as unknown as BrowserWindow,
      portal as unknown as BrowserWindow,
    );

    // 标记为辅助窗口，不干扰 IPC 广播与退出守卫
    expect((portal as unknown as { __verdorAuxiliary?: boolean }).__verdorAuxiliary).toBe(true);

    // 正常位置：offsetX/Y 等于阴影安全边距且仅调用 showInactive（绝不抢主窗焦点）
    const normalRes = manager.syncBounds({ x: 520, y: 140, width: 320, height: 240, paddingPx: 16 });
    expect(normalRes).toEqual({ visible: true, offsetX: 16, offsetY: 16 });
    expect(portal.showInactive).toHaveBeenCalledOnce();
    expect(portal.show).not.toHaveBeenCalled();
    expect(portal.focus).not.toHaveBeenCalled();

    // 贴近屏幕左边缘被 OS 推回时自动计算补偿偏移，保证卡片视觉 1:1 重合
    const edgeRes = manager.syncBounds({ x: 4, y: 140, width: 320, height: 240, paddingPx: 16 });
    expect(edgeRes).toEqual({ visible: true, offsetX: 4, offsetY: 16 });
  });

  it('锁定子窗口导航与外链安全，并自动跟随父窗口移动/失焦/最小化/关闭', () => {
    const openedExternal: string[] = [];
    const parent = new MockParentWindow();
    const portal = new MockPortalWindow();
    portal.parent = parent;
    const manager = new OverlayPortalManager({
      openExternal: async (url) => {
        openedExternal.push(url);
      },
    });
    manager.attachPortalWindow(
      parent as unknown as BrowserWindow,
      portal as unknown as BrowserWindow,
    );

    // 1. 阻断子窗口自身顶层导航，外链仅放行 HTTP(S) 转交系统浏览器
    const preventDefault = vi.fn();
    portal.webContents.emit('will-navigate', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(portal.windowOpenHandler?.({ url: 'file:///tmp/secret' })).toEqual({ action: 'deny' });
    expect(portal.windowOpenHandler?.({ url: 'https://verdor.dev/docs' })).toEqual({
      action: 'deny',
    });
    expect(openedExternal).toEqual(['https://verdor.dev/docs']);

    // 2. 父窗口移动时实时跟随同步屏幕坐标
    manager.syncBounds({ x: 400, y: 200, width: 300, height: 200, paddingPx: 16 });
    parent.contentBounds = { x: 250, y: 110, width: 1440, height: 900 };
    parent.emit('move');
    expect(portal.bounds).toEqual({
      x: 250 + 400 - 16,
      y: 110 + 200 - 16,
      width: 332,
      height: 232,
    });

    // 3. 父窗口失焦/最小化立即隐藏子窗口，防止浮卡残留在其他应用上方
    parent.emit('blur');
    expect(portal.visible).toBe(false);
    expect(portal.hide).toHaveBeenCalledOnce();

    // 4. 父窗口关闭时彻底销毁子窗口
    parent.emit('closed');
    expect(portal.destroy).toHaveBeenCalledOnce();
    expect(manager.hasPortalWindow()).toBe(false);
  });
});

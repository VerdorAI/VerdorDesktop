import { BrowserWindow, screen, type BrowserWindowConstructorOptions } from 'electron';
import path from 'node:path';
import type { DesktopStore, WindowBoundsState } from '../storage/desktop-store';

export interface WindowManagerOptions {
  store: DesktopStore;
  preloadPath?: string;
  rendererIndexPath?: string;
  devRendererUrl?: string;
}

export interface PetOverlayOptions {
  width?: number;
  height?: number;
  alwaysOnTop?: boolean;
}

const DEFAULT_MAIN_WIDTH = 1440;
const DEFAULT_MAIN_HEIGHT = 920;
const MIN_MAIN_WIDTH = 1024;
const MIN_MAIN_HEIGHT = 680;
const DEFAULT_PET_WIDTH = 220;
const DEFAULT_PET_HEIGHT = 220;

function isBoundsVisibleOnAnyDisplay(bounds: WindowBoundsState): boolean {
  if (bounds.x === undefined || bounds.y === undefined) {
    return false;
  }
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const area = display.workArea;
    return (
      bounds.x! >= area.x - bounds.width + 64 &&
      bounds.x! <= area.x + area.width - 64 &&
      bounds.y! >= area.y &&
      bounds.y! <= area.y + area.height - 64
    );
  });
}

/**
 * Manages the Electron main workbench window (with bounds persistence and strict sandbox
 * webPreferences) and provides the reserved `#/overlay/pet` floating pet window hook.
 */
export class WindowManager {
  private readonly store: DesktopStore;
  private readonly preloadPath: string;
  private readonly rendererIndexPath: string;
  private readonly devRendererUrl: string | null;

  private mainWindow: BrowserWindow | null = null;
  private petOverlayWindow: BrowserWindow | null = null;
  private saveBoundsTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WindowManagerOptions) {
    this.store = options.store;
    this.preloadPath = options.preloadPath ?? path.join(__dirname, '../preload/index.cjs');
    this.rendererIndexPath =
      options.rendererIndexPath ?? path.join(__dirname, '../renderer/index.html');
    const url = (options.devRendererUrl ?? process.env.ZEPHYR_RENDERER_URL ?? '').trim();
    this.devRendererUrl = url.length > 0 ? url : null;
  }

  public getMainWindow(): BrowserWindow | null {
    return this.mainWindow && !this.mainWindow.isDestroyed() ? this.mainWindow : null;
  }

  public getPetOverlayWindow(): BrowserWindow | null {
    return this.petOverlayWindow && !this.petOverlayWindow.isDestroyed()
      ? this.petOverlayWindow
      : null;
  }

  private createStrictWebPreferences(): NonNullable<BrowserWindowConstructorOptions['webPreferences']> {
    return {
      preload: this.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    };
  }

  private loadRouteIntoWindow(win: BrowserWindow, hashRoute?: string): void {
    const normalizedHash = hashRoute
      ? hashRoute.startsWith('#')
        ? hashRoute
        : `#${hashRoute}`
      : '';

    if (this.devRendererUrl) {
      const targetUrl = normalizedHash
        ? `${this.devRendererUrl.replace(/#.*$/, '')}${normalizedHash}`
        : this.devRendererUrl;
      void win.loadURL(targetUrl);
      return;
    }

    if (normalizedHash) {
      void win.loadFile(this.rendererIndexPath, {
        hash: normalizedHash.slice(1),
      });
    } else {
      void win.loadFile(this.rendererIndexPath);
    }
  }

  private schedulePersistBounds(win: BrowserWindow): void {
    if (this.saveBoundsTimer) {
      clearTimeout(this.saveBoundsTimer);
    }
    this.saveBoundsTimer = setTimeout(() => {
      this.saveBoundsTimer = null;
      this.persistBoundsNow(win);
    }, 250);
  }

  private persistBoundsNow(win: BrowserWindow): void {
    if (win.isDestroyed()) {
      return;
    }
    try {
      const isMaximized = win.isMaximized();
      const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
      this.store.saveWindowBounds({
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
        isMaximized,
      });
    } catch {
      // ignore non-fatal window bounds persistence errors
    }
  }

  public createMainWindow(): BrowserWindow {
    const existing = this.getMainWindow();
    if (existing) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      existing.show();
      existing.focus();
      return existing;
    }

    const saved = this.store.loadWindowBounds();
    const usePosition = saved && isBoundsVisibleOnAnyDisplay(saved);

    const win = new BrowserWindow({
      width: saved?.width ?? DEFAULT_MAIN_WIDTH,
      height: saved?.height ?? DEFAULT_MAIN_HEIGHT,
      x: usePosition ? saved.x : undefined,
      y: usePosition ? saved.y : undefined,
      minWidth: MIN_MAIN_WIDTH,
      minHeight: MIN_MAIN_HEIGHT,
      title: '幽篁 · Zephyr',
      backgroundColor: '#21211f',
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
      webPreferences: this.createStrictWebPreferences(),
    });

    if (saved?.isMaximized) {
      win.maximize();
    }

    this.loadRouteIntoWindow(win);

    win.on('resize', () => this.schedulePersistBounds(win));
    win.on('move', () => this.schedulePersistBounds(win));
    win.on('close', () => {
      if (this.saveBoundsTimer) {
        clearTimeout(this.saveBoundsTimer);
        this.saveBoundsTimer = null;
      }
      this.persistBoundsNow(win);
    });
    win.on('closed', () => {
      if (this.mainWindow === win) {
        this.mainWindow = null;
      }
    });

    this.mainWindow = win;
    return win;
  }

  public focusOrCreateMainWindow(): BrowserWindow {
    return this.createMainWindow();
  }

  /**
   * Reserved entry point for opening the optional transparent floating pet overlay window
   * rendered via the shared `#/overlay/pet` Hash route.
   */
  public openPetOverlayWindow(options: PetOverlayOptions = {}): BrowserWindow {
    const existing = this.getPetOverlayWindow();
    if (existing) {
      existing.show();
      return existing;
    }

    const overlay = new BrowserWindow({
      width: options.width ?? DEFAULT_PET_WIDTH,
      height: options.height ?? DEFAULT_PET_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: options.alwaysOnTop ?? true,
      webPreferences: this.createStrictWebPreferences(),
    });

    this.loadRouteIntoWindow(overlay, '#/overlay/pet');

    overlay.on('closed', () => {
      if (this.petOverlayWindow === overlay) {
        this.petOverlayWindow = null;
      }
    });

    this.petOverlayWindow = overlay;
    return overlay;
  }

  public closePetOverlayWindow(): void {
    const overlay = this.getPetOverlayWindow();
    if (overlay) {
      overlay.close();
      this.petOverlayWindow = null;
    }
  }

  public closeAllWindows(): void {
    if (this.saveBoundsTimer) {
      clearTimeout(this.saveBoundsTimer);
      this.saveBoundsTimer = null;
    }
    this.closePetOverlayWindow();
    const main = this.getMainWindow();
    if (main) {
      main.close();
      this.mainWindow = null;
    }
  }
}

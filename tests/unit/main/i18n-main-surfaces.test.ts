import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockSetApplicationMenu,
  mockBuildFromTemplate,
  mockShowMessageBox,
  mockShowSaveDialog,
  mockShowOpenDialog,
  mockCreateFromPath,
  trayRecords,
  browserWindowInstances,
} = vi.hoisted(() => ({
  mockSetApplicationMenu: vi.fn(),
  mockBuildFromTemplate: vi.fn((template: unknown[]) => ({ template })),
  mockShowMessageBox: vi.fn(async () => ({ response: 1 })),
  mockShowSaveDialog: vi.fn(async () => ({ canceled: true, filePath: undefined as string | undefined })),
  mockShowOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })),
  mockCreateFromPath: vi.fn((filePath: string) => ({
    filePath,
    isEmpty: () => false,
    setTemplateImage: vi.fn(),
  })),
  trayRecords: [] as Array<{ tooltip: string; template: unknown[] }>,
  browserWindowInstances: [] as Array<{
    title: string;
    sent: Array<{ channel: string; payload: unknown }>;
    webContents: EventEmitter & { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean };
  }>,
}));

vi.mock('electron-context-menu', () => ({ default: vi.fn(() => vi.fn()) }));

vi.mock('electron', async () => {
  const { EventEmitter: EE } = await import('node:events');
  const nodePath = await import('node:path');

  class MockTray extends EE {
    public destroyed = false;
    constructor() { super(); trayRecords.push({ tooltip: '', template: [] }); }
    public setToolTip = (text: string) => { const l = trayRecords.at(-1); if (l) l.tooltip = text; };
    public setContextMenu = (m: { template?: unknown[] }) => { const l = trayRecords.at(-1); if (l) l.template = m?.template ?? []; };
    public isDestroyed = () => this.destroyed;
    public destroy = () => { this.destroyed = true; };
  }

  class MockBrowserWindow extends EE {
    public title: string;
    public readonly sent: Array<{ channel: string; payload: unknown }> = [];
    public readonly webContents = Object.assign(new EE(), {
      send: vi.fn((channel: string, payload: unknown) => { this.sent.push({ channel, payload }); }),
      isDestroyed: () => false,
      setWindowOpenHandler: vi.fn(),
    });
    public destroyed = false;
    constructor(options: Record<string, unknown>) {
      super();
      this.title = String(options.title ?? '');
      browserWindowInstances.push(this);
    }
    public setTitle(next: string): void { this.title = next; }
    public isDestroyed = () => this.destroyed;
    public isMinimized = () => false;
    public isVisible = () => true;
    public isFocused = () => false;
    public isMaximized = () => false;
    public setFocusable = vi.fn();
    public setBounds = vi.fn();
    public setAlwaysOnTop = vi.fn();
    public setVisibleOnAllWorkspaces = vi.fn();
    public setMenuBarVisibility = vi.fn();
    public showInactive = vi.fn();
    public hide = vi.fn();
    public getBounds = () => ({ x: 0, y: 0, width: 1200, height: 800 });
    public loadFile = vi.fn(async () => undefined);
    public loadURL = vi.fn(async () => undefined);
    public destroy = () => { this.destroyed = true; };
    public static getFocusedWindow = () => null;
    public static getAllWindows = () => [];
  }

  return {
    app: { name: '', getAppPath: () => nodePath.resolve(__dirname, '../../..'), getVersion: () => '0.2.3', getPath: () => os.tmpdir(), quit: vi.fn() },
    BrowserWindow: MockBrowserWindow,
    Menu: { buildFromTemplate: mockBuildFromTemplate, setApplicationMenu: mockSetApplicationMenu },
    Tray: MockTray,
    nativeImage: { createFromPath: mockCreateFromPath },
    nativeTheme: { shouldUseDarkColors: false },
    dialog: { showMessageBox: mockShowMessageBox, showSaveDialog: mockShowSaveDialog, showOpenDialog: mockShowOpenDialog },
    ipcMain: { on: vi.fn(), removeListener: vi.fn(), handle: vi.fn() },
    screen: {
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    },
    shell: { openExternal: vi.fn(async () => undefined), openPath: vi.fn(async () => '') },
  };
});

import { setMainLocale } from '../../../src/main/i18n';
import { setupApplicationMenu } from '../../../src/main/app/menu';
import { TrayManager } from '../../../src/main/app/tray';
import { WindowManager } from '../../../src/main/app/window-manager';
import { formatQuitGuardPrompt } from '../../../src/main/app/quit-guard';
import { BrowserSurfaceManager, type BrowserSurfaceHost } from '../../../src/main/browser/browser-surface-manager';
import { ComputerControlWindowManager } from '../../../src/main/computer/control-window';
import { DesktopLogExporter } from '../../../src/main/diagnostics/log-exporter';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { NotificationOrchestrator } from '../../../src/main/notifications/orchestrator';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../../src/shared/types/notifications';
import type { DesktopStore } from '../../../src/main/storage/desktop-store';
import type { ConnectionState } from '../../../src/shared/types';
import { WebDiagnosticsBridge } from '@/platform/web/diagnostics';
import { changeRendererLanguage, syncDocumentLocale } from '@/i18n';

function collectLeafEntries(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [ck, cv] of collectLeafEntries(v as Record<string, unknown>, key)) out.set(ck, cv);
    } else {
      out.set(key, String(v ?? ''));
    }
  }
  return out;
}

const extractPlaceholders = (text: string) =>
  [...text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]!).sort();

function readZipBytes(zip: Uint8Array): Record<string, string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const map: Record<string, string> = {};
  for (let offset = 0; offset + 4 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50; ) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const payload = zip.subarray(dataStart, dataStart + compSize);
    map[decoder.decode(zip.subarray(nameStart, nameStart + nameLen))] = decoder.decode(
      method === 8 ? new Uint8Array(zlib.inflateRawSync(payload)) : payload,
    );
    offset = dataStart + compSize;
  }
  return map;
}

const tempDirs: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  trayRecords.length = 0;
  browserWindowInstances.length = 0;
  setMainLocale('zh-CN');
});

afterEach(async () => {
  setMainLocale('zh-CN');
  await changeRendererLanguage('zh-CN', 'zh-CN');
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('Stage 4A · 主进程多表面双语、诊断摘要与 Web DOM 语言同步', () => {
  it('diagnostics.json 与 notifications.json 键集合、占位符 100% 对称且零空值', () => {
    const localesRoot = path.resolve(process.cwd(), 'src/shared/i18n/locales');
    for (const ns of ['diagnostics', 'notifications'] as const) {
      const zhMap = collectLeafEntries(
        JSON.parse(fs.readFileSync(path.join(localesRoot, 'zh-CN', `${ns}.json`), 'utf8')),
      );
      const enMap = collectLeafEntries(
        JSON.parse(fs.readFileSync(path.join(localesRoot, 'en-US', `${ns}.json`), 'utf8')),
      );
      expect([...enMap.keys()].sort(), `${ns} keys mismatch`).toEqual([...zhMap.keys()].sort());
      for (const [k, zhVal] of zhMap.entries()) {
        const enVal = enMap.get(k)!;
        expect(zhVal.trim().length, `${ns} zh-CN empty: ${k}`).toBeGreaterThan(0);
        expect(enVal.trim().length, `${ns} en-US empty: ${k}`).toBeGreaterThan(0);
        expect(extractPlaceholders(enVal), `${ns} placeholders mismatch: ${k}`).toEqual(
          extractPlaceholders(zhVal),
        );
      }
    }
  });

  it('菜单、托盘、主窗口标题、崩溃弹窗与退出提示随 locale 热切换', () => {
    const fakeStore = { loadWindowBounds: () => null, saveWindowBounds: vi.fn() } as unknown as DesktopStore;
    const wm = new WindowManager({ store: fakeStore });
    const win = wm.createMainWindow();
    const tray = new TrayManager();
    tray.init();

    expect((win as unknown as { title: string }).title).toBe('幽篁 · VerdorDesktop');
    expect(trayRecords.at(-1)?.tooltip).toContain('未连接节点');
    expect(formatQuitGuardPrompt('holding', 'darwin')).toContain('⌘Q');
    expect(formatQuitGuardPrompt('armed', 'win32')).toContain('Ctrl+Q');

    setMainLocale('en-US');
    setupApplicationMenu({ windowManager: wm });
    wm.refreshLocale();
    tray.refreshLocale();

    expect((win as unknown as { title: string }).title).toBe('VerdorDesktop');
    const menuTemplate = mockBuildFromTemplate.mock.calls.find(
      (call) =>
        Array.isArray(call[0]) &&
        (call[0] as Array<{ label?: string }>).some((i) => i.label === 'File'),
    )?.[0] as Array<{ label?: string }>;
    expect(menuTemplate?.map((i) => i.label)).toEqual(expect.arrayContaining(['File', 'Edit', 'View', 'Window']));
    expect(trayRecords.at(-1)?.tooltip).toContain('Disconnected');
    expect(formatQuitGuardPrompt('holding', 'darwin')).toBe('Keep holding ⌘Q to quit Verdor');
    expect(formatQuitGuardPrompt('armed', 'linux')).toBe('Press Ctrl+Q again to confirm quit');

    const wc = (win as unknown as { webContents: EventEmitter }).webContents;
    wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 });
    wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 });
    expect(mockShowMessageBox).toHaveBeenCalledWith(
      win,
      expect.objectContaining({
        title: 'Interface Process Exited Unexpectedly',
        buttons: ['Reload', 'Close'],
      }),
    );
    tray.dispose();
  });

  it('内置浏览器右键菜单在 refreshLocale() 后卸载旧菜单并按新语言重建', async () => {
    const capturedLabels: Array<Record<string, string | undefined>> = [];
    const disposedFlags: boolean[] = [];
    const fakeContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      loadURL: vi.fn(async () => undefined),
      setWindowOpenHandler: vi.fn(),
      getURL: () => 'https://example.test',
      getTitle: () => 'Example',
      isLoading: () => false,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      close: vi.fn(),
    });
    const host: BrowserSurfaceHost = {
      createView: () => ({ webContents: fakeContents, setBounds: vi.fn(), setVisible: vi.fn() }) as never,
      openExternal: vi.fn(async () => undefined),
      installContextMenu: (opts) => {
        capturedLabels.push({ ...(opts?.labels ?? {}) });
        const idx = disposedFlags.length;
        disposedFlags.push(false);
        return () => { disposedFlags[idx] = true; };
      },
    };
    const fakeWin = {
      isDestroyed: () => false,
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    };
    const manager = new BrowserSurfaceManager(() => fakeWin as never, vi.fn(), host);
    await manager.navigate('pane-1', 'https://example.test', { x: 0, y: 0, width: 800, height: 600 });
    expect(capturedLabels[0]).toMatchObject({ cut: '剪切', copy: '复制', inspect: '检查元素' });

    setMainLocale('en-US');
    manager.refreshLocale();
    expect(disposedFlags[0]).toBe(true);
    expect(capturedLabels[1]).toMatchObject({ cut: 'Cut', copy: 'Copy', inspect: 'Inspect Element' });
    manager.disposeAll();
  });

  it('独立非激活电脑控制辅助浮窗在 refreshLocale() 后同步推送双语载荷', async () => {
    const controlWindow = new ComputerControlWindowManager();
    controlWindow.updateState({
      visible: true,
      themePolarity: 'light',
      reducedMotion: false,
      state: 'active',
      appName: 'Notes',
      statusText: '正在操作「Notes」',
      canTakeover: true,
      canHandback: false,
      canStop: true,
      pendingConfirm: null,
    });
    await Promise.resolve();
    const auxWin = browserWindowInstances.at(-1)!;
    expect(auxWin.title).toBe('电脑控制浮窗');
    expect(auxWin.sent.at(-1)?.payload).toMatchObject({
      locale: 'zh-CN',
      i18n: { btnTakeover: '接管', btnStop: '停止' },
    });

    setMainLocale('en-US');
    controlWindow.refreshLocale();
    expect(auxWin.title).toBe('Computer Control Overlay');
    expect(auxWin.sent.at(-1)?.payload).toMatchObject({
      locale: 'en-US',
      i18n: { btnTakeover: 'Take over', btnStop: 'Stop' },
    });
    controlWindow.destroy();
  });

  it('系统通知、Electron/Web 诊断导出 SUMMARY.txt 与 Web DOM lang/title 双语同步', async () => {
    setMainLocale('en-US');
    const shownPayloads: Array<{ title: string; body: string }> = [];
    const orchestrator = new NotificationOrchestrator({
      platform: 'linux',
      loadPreferences: () => ({
        lastMode: 'ephemeral', onboardingCompleted: true, localLaunchMode: 'ephemeral',
        lastWorkspaceRoot: '', sidebarWidth: 240, terminalHeight: 240, terminalOpen: false,
        clientId: 'c1', theme: 'light', motionMode: 'full',
        notifications: DEFAULT_NOTIFICATION_PREFERENCES,
      }),
      isMainWindowForeground: () => false,
      focusMainWindow: vi.fn(),
      getActiveNodeId: () => 'n1',
      systemChannel: {
        isSupported: () => true,
        getLastFailureReason: () => null,
        show: (p: { title: string; body: string }) => { shownPayloads.push(p); return true; },
        dismiss: vi.fn(), dismissBySession: vi.fn(), dismissAll: vi.fn(),
        setBadgeCount: vi.fn(), clearWindowFlash: vi.fn(),
      } as never,
      submitQuickApproval: vi.fn(async () => undefined),
      onNavigate: vi.fn(),
      onStatusChanged: vi.fn(),
    });
    await orchestrator.sendTest({ channel: 'system' });
    expect(shownPayloads[0]?.title).toBe('Verdor Notifications Ready');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-i18n-diag-'));
    tempDirs.push(dir);
    const paths = resolveVerdorPaths({ homeDir: dir, verdorRootDir: path.join(dir, '.verdor') });
    const outZip = path.join(dir, 'diag-en.zip');
    const connState: ConnectionState = {
      status: 'disconnected', mode: null, isLocalTransport: false, transportLabel: '',
      endpointAddress: '', clientId: 'c1', handshake: null, harnesses: [], error: null,
      connectedAtUnixMs: null,
    };
    const exporter = new DesktopLogExporter({
      getPaths: () => paths,
      getConnectionState: () => connState,
      isIsolatedRuntime: () => false,
      getForbiddenLiveVerdorRoots: () => [],
      getRecentSidecarExits: () => [],
      exportDaemonLogsRpc: vi.fn(),
      getDaemonDiagnosticsRpc: vi.fn(),
      getDaemonIdentityRpc: vi.fn(),
      getDesktopVersion: () => '0.2.3',
      showSaveDialog: async () => outZip,
    });
    await exporter.exportLogs({
      timeRange: '24h', includeAppLogs: false, includeServiceLogs: false,
      includeDiagnostics: true, includePluginLogs: false, maskHomeDir: true,
    });
    const electronArchive = readZipBytes(new Uint8Array(fs.readFileSync(outZip)));
    expect(electronArchive['SUMMARY.txt']).toContain('Verdor Diagnostic Log Summary');
    expect(electronArchive['SUMMARY.txt']).toContain('Desktop App (Electron)');

    let capturedFileName = '';
    let capturedZip: Uint8Array | null = null;
    await changeRendererLanguage('en-US', 'en-US');
    syncDocumentLocale('en-US');
    if (typeof document !== 'undefined') {
      expect(document.documentElement.lang).toBe('en-US');
      expect(document.title).toBe('VerdorDesktop');
    }

    const webBridge = new WebDiagnosticsBridge({
      getConnectionState: () => connState,
      isConnected: () => false,
      exportDaemonLogsRpc: vi.fn(),
      getDaemonDiagnosticsRpc: vi.fn(),
      getDaemonIdentityRpc: vi.fn(),
      triggerDownload: (fileName, bytes) => { capturedFileName = fileName; capturedZip = bytes; },
    });
    await webBridge.exportLogs({
      timeRange: '1h', includeAppLogs: false, includeServiceLogs: false,
      includeDiagnostics: true, includePluginLogs: false, maskHomeDir: true,
    });
    expect(capturedFileName).toMatch(/^verdor-logs-\d{8}-\d{6}\.zip$/);
    const webArchive = readZipBytes(capturedZip!);
    expect(webArchive['SUMMARY.txt']).toContain('Verdor Diagnostic Log Summary');
    expect(webArchive['SUMMARY.txt']).toContain('Web Client (Web)');

    await changeRendererLanguage('zh-CN', 'zh-CN');
    if (typeof document !== 'undefined') {
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(document.title).toBe('幽篁 · VerdorDesktop');
    }
  });
});

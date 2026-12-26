// @vitest-environment node
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserWindow, WebContentsView } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ipcHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, fn);
    }),
    removeHandler: vi.fn((channel: string) => {
      ipcHandlers.delete(channel);
    }),
  },
  shell: {
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
    openExternal: vi.fn(async () => {}),
  },
  WebContentsView: class {},
  BrowserWindow: class {
    destroyed = false;
    readonly webContents = {
      isDestroyed: () => this.destroyed,
      executeJavaScript: vi.fn(async () => undefined),
    };
    setIgnoreMouseEvents = vi.fn();
    setBounds = vi.fn();
    getParentWindow = () => null;
    setParentWindow = vi.fn();
    showInactive = vi.fn();
    hide = vi.fn();
    loadURL = vi.fn(async () => undefined);
    isVisible = () => false;
    isDestroyed = () => this.destroyed;
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
  },
}));
vi.mock('electron-context-menu', () => ({ default: () => () => undefined }));

import { IPC_INVOKE } from '../../../src/shared/contracts/channels';
import { BrowserSurfaceManager, type BrowserSurfaceHost } from '../../../src/main/browser';
import {
  LOCAL_SHELL_ERROR_CODES,
  registerShellIpc,
} from '../../../src/main/ipc/shell.ipc';

interface PrepareDaemonModule {
  prepareDaemonSidecar: (options?: Record<string, unknown>) => Promise<{
    gzPath: string;
    manifestPath: string;
    manifest: { version: string; sha256: string };
  }>;
}

const PREPARE_DAEMON_SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), 'scripts', 'prepare-daemon-sidecar.mjs'),
).href;

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class MockWebContents extends EventEmitter {
  destroyed = false;
  url = 'https://verdor.dev';
  title = 'Verdor';
  isDestroyed = () => this.destroyed;
  getURL = () => this.url;
  getTitle = () => this.title;
  isLoading = () => false;
  setWindowOpenHandler = vi.fn();
  loadURL = vi.fn(async (nextUrl: string) => {
    if (this.destroyed) throw new TypeError('Object has been destroyed');
    this.url = nextUrl;
  });
  reload = vi.fn(() => {
    if (this.destroyed) throw new TypeError('Object has been destroyed');
  });
  openDevTools = vi.fn(() => {
    if (this.destroyed) throw new TypeError('Object has been destroyed');
  });
  close = vi.fn(() => {
    this.destroyed = true;
    this.emit('destroyed');
  });
  capturePage = vi.fn(async () => {
    if (this.destroyed) throw new TypeError('Object has been destroyed');
    return { isEmpty: () => true };
  });
  readonly navigationHistory = {
    canGoBack: () => {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      return true;
    },
    goBack: vi.fn(),
    canGoForward: () => {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      return true;
    },
    goForward: vi.fn(),
  };
}

afterEach(() => {
  ipcHandlers.clear();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('DSK-03 · BrowserSurfaceManager 已销毁 WebContents 防崩溃守卫', () => {
  it('WebContents 意外销毁后自动回收槽位，且 goBack/goForward/reload/openDevTools/setOccluded/navigate 零崩溃', async () => {
    const createdContents: MockWebContents[] = [];
    const mainWin = {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    } as unknown as BrowserWindow;

    const host: BrowserSurfaceHost = {
      createView: () => {
        const wc = new MockWebContents();
        createdContents.push(wc);
        return {
          webContents: wc,
          setBounds: vi.fn(() => {
            if (wc.destroyed) throw new TypeError('Object has been destroyed');
          }),
          setVisible: vi.fn(() => {
            if (wc.destroyed) throw new TypeError('Object has been destroyed');
          }),
          setBorderRadius: vi.fn(),
        } as unknown as WebContentsView;
      },
      openExternal: vi.fn(async () => {}),
      installContextMenu: (() => () => {}) as never,
    };

    const disposedKeys: string[] = [];
    const manager = new BrowserSurfaceManager(
      () => mainWin,
      () => {},
      host,
      undefined,
      { onSurfaceDisposed: (key) => disposedKeys.push(key) },
    );

    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    await manager.navigate('pane-0', 'https://verdor.dev', bounds);
    expect(manager.hasSurface('pane-0')).toBe(true);

    createdContents[0]!.destroyed = true;
    expect(() => manager.goBack('pane-0')).not.toThrow();
    expect(() => manager.goForward('pane-0')).not.toThrow();
    expect(() => manager.reload('pane-0')).not.toThrow();
    expect(() => manager.openDevTools('pane-0')).not.toThrow();
    expect(() => manager.syncBounds('pane-0', bounds)).not.toThrow();
    await expect(manager.setOccluded('pane-0', true)).resolves.toEqual({});
    expect(manager.hasSurface('pane-0')).toBe(false);
    expect(disposedKeys).toContain('pane-0');

    await manager.navigate('pane-0', 'https://verdor.dev/docs', bounds);
    expect(createdContents).toHaveLength(2);
    createdContents[1]!.destroyed = true;
    createdContents[1]!.emit('destroyed');
    expect(manager.hasSurface('pane-0')).toBe(false);
  });
});

describe('DSK-07 / CI-02 · shell.ipc 主帧与多节点本机传输校验 + sidecar daemon-v 标签回退', () => {
  it('registerShellIpc 拦截非主窗口主帧调用，并按传入 nodeId 校验对应设备是否为本机直连', async () => {
    const tmpDir = makeTempDir('verdor-shell-ipc-');
    const filePath = path.join(tmpDir, 'note.md');
    fs.writeFileSync(filePath, '# hello\n', 'utf8');

    const mainFrame = { id: 'main-frame' };
    const mainContents = { id: 1, mainFrame };
    const windows = {
      getMainWindow: () => ({ webContents: mainContents }),
    };
    const manager = {
      getState: () => ({ status: 'connected', isLocalTransport: true }),
      listDevices: () => [
        { deviceId: 'node-local', status: 'connected', isLocalTransport: true },
        { deviceId: 'node-remote', status: 'connected', isLocalTransport: false },
      ],
    };

    registerShellIpc(manager as never, windows as never);
    const openHandler = ipcHandlers.get(IPC_INVOKE.shellOpenPath)!;

    expect(() =>
      openHandler({ sender: mainContents, senderFrame: { id: 'iframe-evil' } }, filePath),
    ).toThrow(LOCAL_SHELL_ERROR_CODES.permissionDenied);

    await expect(
      openHandler(
        { sender: mainContents, senderFrame: mainFrame },
        filePath,
        { __verdorNodeId: 'node-remote' },
      ),
    ).rejects.toThrow(LOCAL_SHELL_ERROR_CODES.remoteUnavailable);

    await expect(
      openHandler(
        { sender: mainContents, senderFrame: mainFrame },
        filePath,
        { __verdorNodeId: 'node-local' },
      ),
    ).resolves.toBeUndefined();
  });

  it('prepareDaemonSidecar 在 v<ver> 标签 404 时自动回退至 daemon-v<ver>', async () => {
    const { prepareDaemonSidecar } = (await import(
      PREPARE_DAEMON_SCRIPT_URL
    )) as PrepareDaemonModule;
    const outDir = makeTempDir('verdor-sidecar-test-');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const rawPub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');

    const payload = Buffer.from('#!/bin/sh\necho daemon 0.4.2\n', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const sigB64 = crypto.sign(null, payload, privateKey).toString('base64');
    const assetName = 'verdor-daemon-0.4.2-darwin-arm64';

    const requestedUrls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      requestedUrls.push(url);
      if (url.includes('/v0.4.2/')) {
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      }
      if (url.endsWith(`/daemon-v0.4.2/${assetName}`)) {
        return { ok: true, status: 200, arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) };
      }
      if (url.endsWith('/daemon-v0.4.2/checksums.txt')) {
        const txt = Buffer.from(`${sha256}  ${assetName}\n`, 'utf8');
        return { ok: true, status: 200, arrayBuffer: async () => txt.buffer.slice(txt.byteOffset, txt.byteOffset + txt.byteLength) };
      }
      if (url.endsWith(`/daemon-v0.4.2/${assetName}.sig`)) {
        const sig = Buffer.from(`${sigB64}\n`, 'utf8');
        return { ok: true, status: 200, arrayBuffer: async () => sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength) };
      }
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    });

    const result = await prepareDaemonSidecar({
      daemonVersion: '0.4.2',
      platform: 'mac',
      arch: 'arm64',
      outputDir: outDir,
      publicKeyBase64: rawPub,
      fetcher,
      logger: { log: () => {} },
    });

    expect(requestedUrls.some((u) => u.includes('/v0.4.2/'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('/daemon-v0.4.2/'))).toBe(true);
    expect(result.manifest.version).toBe('0.4.2');
    expect(result.manifest.sha256).toBe(sha256);
    expect(fs.existsSync(result.gzPath)).toBe(true);
  });
});

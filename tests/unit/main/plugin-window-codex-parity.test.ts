/**
 * Carbon 复核回归单测：验证 `resolveDaemonIdForNode` 跨窗口 `originHash` 一致性、
 * `PluginWindowManager` 蓝图目录回填（P0-4）与 `refreshView` / `viewRefreshSeq` 推送（P0-6）。
 */

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  Menu: { buildFromTemplate: vi.fn((t) => ({ popup: vi.fn(), template: t })) },
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  nativeTheme: { shouldUseDarkColors: true },
  screen: {
    getAllDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }),
    getCursorScreenPoint: () => ({ x: 500, y: 500 }),
    on: vi.fn(),
    off: vi.fn(),
  },
}));

import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import { resolveDaemonIdForNode } from '../../../src/main/ipc/node-scope';
import { PluginWindowManager } from '../../../src/main/plugin-window';
import { IPC_PLUGIN_WINDOW } from '../../../src/shared/contracts/channels';

function makeStubWindow(options: BrowserWindowConstructorOptions, wcId: number) {
  const emitter = new EventEmitter();
  const wc = Object.assign(new EventEmitter(), {
    id: wcId,
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    isDestroyed: vi.fn(() => false),
  });
  let destroyed = false;
  return Object.assign(emitter, {
    options,
    webContents: wc,
    bounds: { x: options.x ?? 0, y: options.y ?? 0, width: options.width ?? 520, height: options.height ?? 600 },
    show: vi.fn(),
    showInactive: vi.fn(),
    focus: vi.fn(),
    hide: vi.fn(),
    setTitle: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    setContentProtection: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    loadURL: vi.fn(async () => {}),
    loadFile: vi.fn(async () => {}),
    setPosition: vi.fn(),
    setContentSize: vi.fn(),
    setBounds: vi.fn(),
    getBounds: vi.fn(function (this: { bounds: { x: number; y: number; width: number; height: number } }) {
      return { ...this.bounds };
    }),
    getContentSize: vi.fn(function (this: { bounds: { width: number; height: number } }) {
      return [this.bounds.width, this.bounds.height];
    }),
    isDestroyed: vi.fn(() => destroyed),
    destroy: vi.fn(() => {
      destroyed = true;
      emitter.emit('closed');
    }),
  });
}

describe('P0-4 / P0-5 / P0-6 跨窗口一致性与蓝图目录回归', () => {
  let tmpRoot: string;
  let store: DesktopStore;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-codex-parity-'));
    store = new DesktopStore(resolveVerdorPaths({ verdorRootDir: tmpRoot, isolated: true }));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('resolveDaemonIdForNode 在单机直连或聚焦节点下统一返回权威 handshake.daemonId，并隔离远端多机节点', () => {
    const singleMgr = {
      listDevices: () => [],
      getFocusedNodeId: () => 'local',
      getState: () => ({ handshake: { daemonId: 'dmn_authority_01' } }),
    } as unknown as ConnectionManager;
    expect(resolveDaemonIdForNode(singleMgr, 'local')).toBe('dmn_authority_01');
    expect(resolveDaemonIdForNode(singleMgr, '')).toBe('dmn_authority_01');

    const multiMgr = {
      listDevices: () => [
        { deviceId: 'dev-a', daemonId: 'dmn_a' },
        { deviceId: 'dev-b', daemonId: '' },
      ],
      getFocusedNodeId: () => 'dev-a',
      getState: () => ({ handshake: { daemonId: 'dmn_a' } }),
    } as unknown as ConnectionManager;
    expect(resolveDaemonIdForNode(multiMgr, 'dev-a')).toBe('dmn_a');
    expect(resolveDaemonIdForNode(multiMgr, 'local')).toBe('dmn_a');
    // 未填 daemonId 的远端设备绝不串味到聚焦设备 dmn_a
    expect(resolveDaemonIdForNode(multiMgr, 'dev-b')).toBe('dev-b');
  });

  it('syncPluginCatalog 缓存蓝图后，仅凭 blueprintKey 打开 wardrobe 还原 html 模式且 refreshView 递增 viewRefreshSeq', () => {
    const wins: Array<ReturnType<typeof makeStubWindow>> = [];
    const manager = {
      getStore: () => store,
      getFocusedNodeId: () => 'node-A',
      getState: () => ({ handshake: { daemonId: 'dmn_A' } }),
      getDevicesState: () => ({ activeDeviceIds: ['node-A'] }),
      listDevices: () => [{ deviceId: 'node-A', daemonId: 'dmn_A', alias: '本机' }],
      getBridge: () => ({
        forNode: () => ({ reportPluginWindowState: vi.fn(async () => ({ ok: true })) }),
      }),
    } as unknown as ConnectionManager;

    const pwm = new PluginWindowManager({
      connectionManager: manager,
      store,
      registerIpc: false,
      placementDebounceMs: 0,
      createBrowserWindow: (opts) => {
        const w = makeStubWindow(opts, 500 + wins.length);
        wins.push(w);
        return w as unknown as BrowserWindow;
      },
    });

    pwm.syncPluginCatalog('node-A', [
      {
        pluginId: 'verdor-pet',
        displayName: '幽篁灵',
        version: '0.1.0',
        description: '',
        runtimeKind: 'builtin',
        source: 'builtin',
        state: 'ready',
        workspaceRoot: '',
        trusted: true,
        enabled: true,
        manifestHash: 'h1',
        grantRevision: 1,
        requiresPermissionReview: false,
        pendingSensitivePermissions: [],
        slashCommands: [],
        supportsMention: false,
        supportsCommitMessage: false,
        tools: [],
        links: [],
        permissions: ['window:manage', 'window:pointer_vector'],
        grantedPermissions: ['window:manage', 'window:pointer_vector'],
        abilitiesProvides: ['ui.window@v1'],
        abilitiesUses: ['host.window@v1'],
        lastError: '',
        windows: [
          {
            windowKey: 'wardrobe',
            preset: 'panel',
            title: '幽篁灵 · 装扮与动作',
            icon: 'Palette',
            autoOpenOnEnable: false,
            allowPopOutFromTab: false,
            uiMode: 'html',
            entry: 'wardrobe.html',
            viewId: 'wardrobe',
            staticViewPath: '',
            chromeMode: 'standard',
            defaultWidth: 540,
            defaultHeight: 620,
            minWidth: 320,
            minHeight: 280,
            maxWidth: 0,
            maxHeight: 0,
            resizable: true,
            alwaysOnTop: false,
            transparent: false,
            clickThrough: 'none',
            snapToEdge: false,
            showOnAllWorkspaces: false,
          },
        ],
      },
    ]);

    // 仅凭 blueprintKey（不传 entry/uiMode）打开 wardrobe -> 必须自动还原为 html + wardrobe.html
    const opened = pwm.openWindow({
      nodeId: 'node-A',
      pluginId: 'verdor-pet',
      windowKey: 'wardrobe',
      blueprintKey: 'wardrobe',
      preset: 'panel',
      userInitiated: true,
    });
    expect(opened.ok).toBe(true);
    expect(wins).toHaveLength(1);
    expect(wins[0]!.loadFile).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        query: expect.objectContaining({ mode: 'html', preset: 'panel' }),
      }),
    );

    // 就绪后触发 refreshView -> 递增 viewRefreshSeq 并推送上下文
    wins[0]!.webContents.emit('did-finish-load');
    pwm.updateWindow({
      nodeId: 'node-A',
      pluginId: 'verdor-pet',
      windowKey: 'wardrobe',
      refreshView: true,
    });
    const contextCalls = wins[0]!.webContents.send.mock.calls.filter(
      (c: unknown[]) => c[0] === IPC_PLUGIN_WINDOW.context,
    );
    expect(contextCalls.length).toBeGreaterThanOrEqual(2);
    const lastPayload = contextCalls.at(-1)?.[1] as { viewRefreshSeq?: number };
    expect(lastPayload.viewRefreshSeq).toBe(1);
    pwm.dispose();
  });
});

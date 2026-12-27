import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { protocolHandleMock, protocolUnhandleMock } = vi.hoisted(() => ({
  protocolHandleMock: vi.fn(),
  protocolUnhandleMock: vi.fn(),
}));

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: protocolHandleMock,
    unhandle: protocolUnhandleMock,
  },
  session: {
    defaultSession: {
      webRequest: { onBeforeRequest: vi.fn() },
    },
  },
}));

import type { ConnectionManager } from '../../../src/main/connection-manager';
import {
  MainNetworkGuard,
  type BeforeRequestDetailsLike,
  type NetworkGuardFrameLike,
  type NetworkGuardSessionLike,
} from '../../../src/main/app/network-guard';
import {
  clearAllPluginOriginBindings,
  registerPluginOriginBinding,
  registerPluginProtocolHandler,
} from '../../../src/main/protocol/plugin-protocol';
import { PluginAssetDiskCache } from '../../../src/main/protocol/plugin-asset-cache';
import {
  buildHostWindowContextPayload,
  createPluginWindowIframeMessageHandler,
  PLUGIN_WINDOW_BRIDGE_CHANNEL,
} from '../../../src/renderer/plugin-window-host/windowBridge';
import type { PluginWindowBootstrapPayload, PluginWindowPreloadApi } from '../../../src/shared/types/plugin';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

describe('Stage 4.2 · 二期独立 Live2D 市场插件沙箱样板验证（零核心仓改动、零闭源入仓）', () => {
  let tmpDir: string;

  beforeEach(() => {
    clearAllPluginOriginBindings();
    protocolHandleMock.mockReset();
    protocolUnhandleMock.mockReset();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-live2d-sample-'));
  });

  afterEach(() => {
    clearAllPluginOriginBindings();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('经 verdor-plugin:// 分片缓存加载模拟 .moc3/.model3.json，按 window:wasm_eval 门控 wasm-unsafe-eval 并 100% 阻断外联与跨插件探测', async () => {
    const mocPayload = Buffer.alloc(192 * 1024);
    for (let i = 0; i < mocPayload.length; i += 1) {
      mocPayload[i] = (i * 13) % 251;
    }
    const mocSha = sha256Hex(mocPayload);

    const live2dBound = registerPluginOriginBinding({
      nodeId: 'node-local',
      daemonId: 'daemon-local',
      pluginId: 'community-live2d-sample',
      entry: 'models/sample.moc3',
      grantedPermissions: ['window:wasm_eval', 'window:pointer_vector'],
    });
    const otherBound = registerPluginOriginBinding({
      nodeId: 'node-local',
      daemonId: 'daemon-local',
      pluginId: 'other-plugin',
      entry: 'index.html',
      grantedPermissions: [],
    });

    const readChunk = vi.fn(async (req: { offset?: number; maxBytes?: number }) => {
      const start = req.offset ?? 0;
      const maxBytes = req.maxBytes ?? 64 * 1024;
      const end = Math.min(mocPayload.length, start + maxBytes);
      return {
        notModified: false,
        contentType: 'application/octet-stream',
        etag: '"moc3-v1"',
        fileSha256: mocSha,
        totalBytes: mocPayload.length,
        chunk: new Uint8Array(mocPayload.subarray(start, end)),
        eof: end >= mocPayload.length,
      };
    });

    const fakeManager = {
      getBridge: () => ({
        forNode: () => ({
          readPluginAsset: async () => {
            throw new Error('PLUGIN_ASSET_TOO_LARGE');
          },
          readPluginAssetChunk: readChunk,
        }),
      }),
    } as unknown as ConnectionManager;

    let handler!: (request: Request) => Promise<Response>;
    protocolHandleMock.mockImplementation((_scheme: string, fn: typeof handler) => {
      handler = fn;
    });

    const cache = new PluginAssetDiskCache({ cacheDir: path.join(tmpDir, 'cache') });
    const unregister = registerPluginProtocolHandler(fakeManager, {
      cache,
      chunkSizeBytes: 64 * 1024,
    });

    const full = await handler(
      new Request(live2dBound.url, { headers: { Origin: live2dBound.expectedOrigin } }),
    );
    expect(full.status).toBe(200);
    expect(readChunk).toHaveBeenCalledTimes(3);
    expect(full.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(full.headers.get('Access-Control-Allow-Origin')).toBe(live2dBound.expectedOrigin);
    expect(full.headers.get('Content-Security-Policy')).toContain("'wasm-unsafe-eval'");
    expect(full.headers.get('Content-Security-Policy')).toContain("connect-src 'self'");

    const range = await handler(
      new Request(live2dBound.url, {
        headers: { Origin: live2dBound.expectedOrigin, Range: 'bytes=0-1023' },
      }),
    );
    expect(range.status).toBe(206);
    expect(readChunk).toHaveBeenCalledTimes(3); // 命中磁盘缓存，零二次 RPC
    unregister();

    // 验证 MainNetworkGuard 阻断 Live2D CDN 外联及套嵌 srcdoc(Origin: "null") 跨插件探测。
    let beforeReqListener:
      | ((details: BeforeRequestDetailsLike, callback: (res: { cancel?: boolean }) => void) => void)
      | null = null;
    const fakeSession: NetworkGuardSessionLike = {
      webRequest: {
        onBeforeRequest: (fn) => {
          beforeReqListener = fn;
        },
      },
    };
    const guard = new MainNetworkGuard({
      isArtifactOfflineOnly: () => false,
      targetSession: fakeSession,
    });
    guard.install();

    const srcdocFrame: NetworkGuardFrameLike = {
      url: 'about:srcdoc',
      origin: 'null',
      parent: {
        url: `${live2dBound.expectedOrigin}/overlay.html`,
        origin: live2dBound.expectedOrigin,
      },
    };
    const check = (url: string): boolean => {
      let canceled = false;
      beforeReqListener!({ url, method: 'GET', frame: srcdocFrame, initiator: 'null' }, (res) => {
        canceled = Boolean(res.cancel);
      });
      return canceled;
    };

    expect(check(`${live2dBound.expectedOrigin}/models/sample.model3.json`)).toBe(false);
    expect(check('https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js')).toBe(true);
    expect(check(`${otherBound.expectedOrigin}/index.html`)).toBe(true);
  });

  it('WindowHostBridge 支持 powerState 调频上下文、极角追踪与打开独立 panel 动作映射调试窗', async () => {
    const openWindow = vi.fn(async () => ({ ok: true }));
    const subscribePointerVector = vi.fn(async () => ({ granted: true }));
    const api = {
      openWindow,
      subscribePointerVector,
    } as unknown as PluginWindowPreloadApi;

    const bootstrap: PluginWindowBootstrapPayload = {
      windowId: 'node-local::community-live2d-sample::stage',
      role: 'window',
      nodeId: 'node-local',
      daemonId: 'daemon-local',
      pluginId: 'community-live2d-sample',
      pluginDisplayName: 'Community Live2D Sample',
      pluginIcon: '',
      windowKey: 'stage',
      preset: 'overlay',
      uiMode: 'html',
      chromeMode: 'frameless',
      title: 'Live2D 舞台',
      viewId: '',
      entry: 'overlay.html',
      resizable: false,
      iframeUrl: 'verdor-plugin://0123456789abcdef0123456789/overlay.html',
      expectedOrigin: 'verdor-plugin://0123456789abcdef0123456789',
      workspaceRoot: '/ws/live2d',
      sessionId: 'sess-1',
      theme: 'dark',
      palette: 'moon',
      motionMode: 'full',
      reducedMotion: false,
      locale: 'zh-CN',
      powerState: 'battery',
      focused: false,
      alwaysOnTop: true,
      allowDockToRightSide: false,
      autoOpenedNotice: false,
      autoPopupSuppressed: false,
      connectedDeviceCount: 1,
      deviceAlias: '本地',
      deviceColorToken: 'bamboo',
      capabilities: {
        independentOsWindow: true,
        pixelClickThrough: true,
        pointerVectorGranted: true,
      },
    };

    const ctxPayload = buildHostWindowContextPayload(bootstrap, { '--background': '#0f1419' });
    expect(ctxPayload.powerState).toBe('battery');
    expect(ctxPayload.capabilities.independentOsWindow).toBe(true);
    expect(ctxPayload.capabilities.pointerVectorGranted).toBe(true);

    const posted: Array<{ msg: unknown; origin: string }> = [];
    const fakeIframeWin = {
      postMessage: (msg: unknown, origin: string) => {
        posted.push({ msg, origin });
      },
    } as unknown as Window;

    const handler = createPluginWindowIframeMessageHandler({
      getIframeWindow: () => fakeIframeWin,
      expectedOrigin: bootstrap.expectedOrigin,
      bootstrap,
      api,
    });

    handler({
      source: fakeIframeWin,
      origin: bootstrap.expectedOrigin,
      data: {
        channel: PLUGIN_WINDOW_BRIDGE_CHANNEL,
        id: 'l2d-open-1',
        type: 'window:open',
        payload: { windowKey: 'motion-lab', blueprintKey: 'motion-lab', preset: 'panel' },
      },
    } as unknown as MessageEvent);

    await vi.waitFor(() => {
      expect(openWindow).toHaveBeenCalledWith({
        windowKey: 'motion-lab',
        blueprintKey: 'motion-lab',
        preset: 'panel',
      });
    });
    expect(posted.some((p) => p.origin === bootstrap.expectedOrigin)).toBe(true);
  });

  it('MIT 核心源码仓零闭源 Live2D / Cubism 依赖污染审计', () => {
    const repoRoot = path.resolve(__dirname, '../../../..');
    const manifests = [
      path.join(repoRoot, 'VerdorDesktop/package.json'),
      path.join(repoRoot, 'VerdorDaemon/go.mod'),
      path.join(repoRoot, 'VerdorMobile/pubspec.yaml'),
      path.join(repoRoot, 'VerdorCLI/Cargo.toml'),
    ];
    for (const filePath of manifests) {
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf8').toLowerCase();
      expect(content).not.toMatch(/live2d|cubism/);
    }
  });
});

import crypto from 'node:crypto';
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
}));

import type { ConnectionManager } from '../../../src/main/connection-manager';
import { extractScopedIpcArgs } from '../../../src/main/ipc/node-scope';
import { createArtifactProtocolController } from '../../../src/main/protocol/artifact-protocol';
import {
  clearAllPluginOriginBindings,
  clearPluginOriginBindingsForNode,
  parseVerdorPluginUrl,
  registerPluginOriginBinding,
  registerPluginProtocolHandler,
  resolvePluginOriginBinding,
} from '../../../src/main/protocol/plugin-protocol';

function sha256(content: string | Uint8Array): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('verdor-plugin:// 多设备 Origin 隔离与定向路由', () => {
  beforeEach(() => {
    clearAllPluginOriginBindings();
    protocolHandleMock.mockReset();
    protocolUnhandleMock.mockReset();
  });

  afterEach(() => {
    clearAllPluginOriginBindings();
  });

  it('不同设备同名插件生成互异 26-hex originHash 并路由至各自 forNode(nodeId)', async () => {
    const boundA = registerPluginOriginBinding({
      nodeId: 'node-A',
      daemonId: 'daemon-A',
      pluginId: 'demo-panel',
      entry: './ui/index.html',
      workspaceRoot: '/ws/a',
    });
    const boundB = registerPluginOriginBinding({
      nodeId: 'node-B',
      daemonId: 'daemon-B',
      pluginId: 'demo-panel',
      entry: 'ui/index.html',
      workspaceRoot: '/ws/b',
    });

    expect(boundA.originHash).toMatch(/^[a-f0-9]{26}$/);
    expect(boundB.originHash).toMatch(/^[a-f0-9]{26}$/);
    expect(boundA.originHash).not.toBe(boundB.originHash);
    expect(boundA.expectedOrigin).toBe(`verdor-plugin://${boundA.originHash}`);
    expect(boundB.expectedOrigin).toBe(`verdor-plugin://${boundB.originHash}`);

    const readA = vi.fn(async () => ({
      notModified: false,
      contentType: 'text/html; charset=utf-8',
      etag: '"etag-a"',
      content: new TextEncoder().encode('<h1>From Node A</h1>'),
    }));
    const readB = vi.fn(async () => ({
      notModified: false,
      contentType: 'text/html; charset=utf-8',
      etag: '"etag-b"',
      content: new TextEncoder().encode('<h1>From Node B</h1>'),
    }));
    const readDefault = vi.fn(async () => ({
      notModified: false,
      contentType: 'text/html; charset=utf-8',
      etag: '"etag-default"',
      content: new TextEncoder().encode('<h1>Legacy</h1>'),
    }));

    const forNodeMock = vi.fn((nodeId: string) => ({
      readPluginAsset: nodeId === 'node-A' ? readA : readB,
    }));
    const fakeManager = {
      getBridge: () => ({
        forNode: forNodeMock,
        readPluginAsset: readDefault,
      }),
    } as unknown as ConnectionManager;

    let handler!: (request: Request) => Promise<Response>;
    protocolHandleMock.mockImplementation((_scheme: string, fn: typeof handler) => {
      handler = fn;
    });

    const unregister = registerPluginProtocolHandler(fakeManager);

    const resA = await handler(new Request(boundA.url));
    expect(resA.status).toBe(200);
    expect(await resA.text()).toBe('<h1>From Node A</h1>');
    expect(forNodeMock).toHaveBeenCalledWith('node-A');
    expect(readA).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'demo-panel',
        workspaceRoot: '/ws/a',
        assetPath: 'ui/index.html',
      }),
    );

    const resB = await handler(new Request(boundB.url));
    expect(resB.status).toBe(200);
    expect(await resB.text()).toBe('<h1>From Node B</h1>');
    expect(forNodeMock).toHaveBeenCalledWith('node-B');
    expect(readB).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'demo-panel',
        workspaceRoot: '/ws/b',
        assetPath: 'ui/index.html',
      }),
    );

    // 跨插件伪造 pluginId 必须返回 403
    const spoofedRes = await handler(
      new Request(`verdor-plugin://${boundA.originHash}/ui/index.html?pluginId=evil-plugin`),
    );
    expect(spoofedRes.status).toBe(403);

    // 单节点清理仅移除 node-A，node-B 保持可用
    clearPluginOriginBindingsForNode('node-A');
    expect(resolvePluginOriginBinding(boundA.originHash)).toBeNull();
    expect(resolvePluginOriginBinding(boundB.originHash)).not.toBeNull();

    const afterClearA = await handler(new Request(boundA.url));
    expect(afterClearA.status).toBe(404);
    const afterClearB = await handler(new Request(boundB.url));
    expect(afterClearB.status).toBe(200);

    // 向后兼容旧版 verdor-plugin://<plugin-id>/...
    const legacyRes = await handler(new Request('verdor-plugin://demo-panel/index.html'));
    expect(legacyRes.status).toBe(200);
    expect(readDefault).toHaveBeenCalledTimes(1);

    unregister();
    expect(protocolUnhandleMock).toHaveBeenCalledWith('verdor-plugin');
  });

  it('在 WHATWG URL 标准化前拦截路径穿越并兼容新版/旧版 URL 解析', () => {
    const bound = registerPluginOriginBinding({
      nodeId: 'node-A',
      daemonId: 'daemon-A',
      pluginId: 'demo-panel',
      entry: 'index.html',
    });

    expect(parseVerdorPluginUrl(bound.url)).toEqual({
      pluginId: 'demo-panel',
      assetPath: 'index.html',
      workspaceRoot: '',
      originHash: bound.originHash,
      nodeId: 'node-A',
    });

    const malicious = [
      `verdor-plugin://${bound.originHash}/../secret.json?pluginId=demo-panel`,
      `verdor-plugin://${bound.originHash}/%2e%2e/secret.json?pluginId=demo-panel`,
      `verdor-plugin://${bound.originHash}/a\\..\\b?pluginId=demo-panel`,
      `verdor-plugin://${bound.originHash}/index.html\0.js?pluginId=demo-panel`,
      `verdor-plugin://${bound.originHash}/index.html%00.js?pluginId=demo-panel`,
    ];
    for (const url of malicious) {
      expect(parseVerdorPluginUrl(url)).toBeNull();
    }
  });
});

describe('verdor-artifact:// 多设备缓存键隔离与单节点断连清理', () => {
  it('按 daemonId 隔离 versionFilesCache、按 nodeId 路由且 clearBindingsForNode 绝不误删其他节点', async () => {
    const htmlA = new TextEncoder().encode('<h1>Artifact A</h1>');
    const jsA = new TextEncoder().encode('export const node = "A";');
    const htmlB = new TextEncoder().encode('<h1>Artifact B</h1>');
    const jsB = new TextEncoder().encode('export const node = "B";');

    const shaHtmlA = sha256(htmlA);
    const shaJsA = sha256(jsA);
    const shaHtmlB = sha256(htmlB);
    const shaJsB = sha256(jsB);

    const getArtifactVersion = vi.fn(
      async (req: { artifactId: string; version: number; nodeId?: string }) => {
        const isA = req.nodeId === 'node-A';
        return {
          versionMeta: {
            artifactId: req.artifactId,
            version: req.version,
            typeName: 'web',
            formatVersion: 1,
            authorSessionId: 'sess-1',
            note: '',
            fileCount: 2,
            totalBytes: 100,
            createdUnixMs: 1700000000000,
          },
          files: isA
            ? [
                { path: 'index.html', blobSha256: shaHtmlA, sizeBytes: htmlA.byteLength, mimeType: 'text/html' },
                { path: 'app.js', blobSha256: shaJsA, sizeBytes: jsA.byteLength, mimeType: 'application/javascript' },
              ]
            : [
                { path: 'index.html', blobSha256: shaHtmlB, sizeBytes: htmlB.byteLength, mimeType: 'text/html' },
                { path: 'app.js', blobSha256: shaJsB, sizeBytes: jsB.byteLength, mimeType: 'application/javascript' },
              ],
        };
      },
    );

    const blobMap = new Map<string, Uint8Array>([
      [shaHtmlA, htmlA],
      [shaJsA, jsA],
      [shaHtmlB, htmlB],
      [shaJsB, jsB],
    ]);
    const pullArtifactBlob = vi.fn(async (req: { blobSha256: string; nodeId?: string }) => {
      const bytes = blobMap.get(req.blobSha256) ?? new Uint8Array();
      return { blobSha256: req.blobSha256, bytes, totalBytes: bytes.byteLength, fromCache: false };
    });

    const controller = createArtifactProtocolController({
      isOfflineOnly: () => true,
      getDaemonId: () => 'daemon-A',
      getNodeId: () => 'node-A',
      getArtifactVersion,
      pullArtifactBlob,
    });

    const previewA = controller.bindPreviewUrl({
      artifactId: 'art-same',
      version: 1,
      nodeId: 'node-A',
      daemonId: 'daemon-A',
    });
    const previewB = controller.bindPreviewUrl({
      artifactId: 'art-same',
      version: 1,
      nodeId: 'node-B',
      daemonId: 'daemon-B',
    });

    expect(previewA.originHash).not.toBe(previewB.originHash);

    const resA = await controller.handleRequest(new Request(previewA.url));
    expect(resA.status).toBe(200);
    expect(await resA.text()).toBe('<h1>Artifact A</h1>');

    const resB = await controller.handleRequest(new Request(previewB.url));
    expect(resB.status).toBe(200);
    expect(await resB.text()).toBe('<h1>Artifact B</h1>');

    expect(getArtifactVersion).toHaveBeenCalledTimes(2);
    expect(getArtifactVersion).toHaveBeenNthCalledWith(1, {
      artifactId: 'art-same',
      version: 1,
      nodeId: 'node-A',
    });
    expect(getArtifactVersion).toHaveBeenNthCalledWith(2, {
      artifactId: 'art-same',
      version: 1,
      nodeId: 'node-B',
    });
    expect(pullArtifactBlob).toHaveBeenNthCalledWith(1, {
      blobSha256: shaHtmlA,
      nodeId: 'node-A',
    });
    expect(pullArtifactBlob).toHaveBeenNthCalledWith(2, {
      blobSha256: shaHtmlB,
      nodeId: 'node-B',
    });

    // 仅断开 node-A：清除 node-A 绑定与缓存，node-B 子资源仍命中缓存且可正常访问
    controller.clearBindingsForNode('node-A');
    expect(controller.resolveOriginBinding(previewA.originHash)).toBeNull();
    expect(controller.resolveOriginBinding(previewB.originHash)).not.toBeNull();

    const subA = await controller.handleRequest(
      new Request(`verdor-artifact://${previewA.originHash}/app.js`),
    );
    expect(subA.status).toBe(404);

    const subB = await controller.handleRequest(
      new Request(`verdor-artifact://${previewB.originHash}/app.js`),
    );
    expect(subB.status).toBe(200);
    expect(await subB.text()).toBe('export const node = "B";');
    // node-B 版本清单命中 daemon-B::art-same@v1 缓存，未再次触发 getArtifactVersion
    expect(getArtifactVersion).toHaveBeenCalledTimes(2);
  });
});

describe('IPC node-scope 哨兵参数解析', () => {
  it('安全剥离末尾 { __verdorNodeId } 哨兵并放行普通业务对象', () => {
    expect(extractScopedIpcArgs(['sess-1', 200, { __verdorNodeId: 'node-B' }])).toEqual({
      nodeId: 'node-B',
      args: ['sess-1', 200],
    });
    expect(extractScopedIpcArgs([{ __verdorNodeId: 'node-A' }])).toEqual({
      nodeId: 'node-A',
      args: [],
    });
    // 含额外属性或非哨兵参数原样透传
    const payload = { __verdorNodeId: 'node-A', extra: 1 };
    expect(extractScopedIpcArgs([payload])).toEqual({
      nodeId: undefined,
      args: [payload],
    });
  });
});

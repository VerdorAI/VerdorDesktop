import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { registerSchemesAsPrivilegedMock } = vi.hoisted(() => ({
  registerSchemesAsPrivilegedMock: vi.fn(),
}));

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: registerSchemesAsPrivilegedMock,
    handle: vi.fn(),
    unhandle: vi.fn(),
  },
  session: {
    defaultSession: {
      webRequest: { onBeforeRequest: vi.fn() },
    },
  },
}));

import {
  ARTIFACT_ALLOWED_CDN_HOSTS,
  computeArtifactOriginHash,
} from '../../../src/shared/types/artifact';
import {
  ARTIFACT_PRIVILEGED_SCHEME,
  buildArtifactCsp,
  buildVerdorArtifactUrl,
  createArtifactProtocolController,
  parseVerdorArtifactUrl,
} from '../../../src/main/protocol/artifact-protocol';
import { ArtifactDiskCache } from '../../../src/main/protocol/artifact-cache';
import { PLUGIN_PRIVILEGED_SCHEME } from '../../../src/main/protocol/plugin-protocol';
import {
  registerVerdorPrivilegedSchemes,
  resetPrivilegedSchemesRegistrationForTest,
} from '../../../src/main/protocol/register-schemes';
import { isTrustedAppOrigin } from '../../../src/main/app/permissions';

function sha256(content: string | Uint8Array): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('registerVerdorPrivilegedSchemes 单次合并特权协议注册', () => {
  beforeEach(() => {
    registerSchemesAsPrivilegedMock.mockReset();
    resetPrivilegedSchemesRegistrationForTest();
  });

  it('在 app.whenReady 前仅调用一次 protocol.registerSchemesAsPrivileged 并同时注册 plugin 与 artifact', () => {
    registerVerdorPrivilegedSchemes();
    registerVerdorPrivilegedSchemes();

    expect(registerSchemesAsPrivilegedMock).toHaveBeenCalledTimes(1);
    expect(registerSchemesAsPrivilegedMock).toHaveBeenCalledWith([
      PLUGIN_PRIVILEGED_SCHEME,
      ARTIFACT_PRIVILEGED_SCHEME,
    ]);
  });

  it('permissions.isTrustedAppOrigin 拒绝 verdor-artifact:// 沙箱源提权', () => {
    const hash = computeArtifactOriginHash('art_01');
    expect(isTrustedAppOrigin(`verdor-artifact://${hash}/index.html`)).toBe(false);
    expect(isTrustedAppOrigin(`VERDOR-ARTIFACT://${hash}/index.html`)).toBe(false);
  });
});

describe('verdor-artifact:// URL 预拦截与独占 Origin', () => {
  const validOrigin = computeArtifactOriginHash('art_alpha');

  it('在 WHATWG new URL() 标准化折叠之前预拦截 .. / %2e%2e / \\ / \\0 路径穿越', () => {
    const maliciousUrls = [
      `verdor-artifact://${validOrigin}/../secret.txt?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/sub/../../etc/passwd?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/%2e%2e/secret.txt?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/%2E%2E%2fsecret.txt?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/assets\\..\\secret.txt?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/assets%5csecret.txt?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/index.html\0.png?artifactId=art_alpha&version=1`,
      `verdor-artifact://${validOrigin}/index.html%00.png?artifactId=art_alpha&version=1`,
      `verdor-artifact://not-a-valid-hash/index.html?artifactId=art_alpha&version=1`,
      `http://${validOrigin}/index.html?artifactId=art_alpha&version=1`,
    ];

    for (const url of maliciousUrls) {
      expect(parseVerdorArtifactUrl(url), `应拦截恶意 URL: ${url}`).toBeNull();
    }
  });

  it('为不同产物及不同属主节点生成互不相同的 26 位独占 Origin 哈希', () => {
    const builtA = buildVerdorArtifactUrl({ artifactId: 'art_alpha', version: 1 });
    const builtB = buildVerdorArtifactUrl({ artifactId: 'art_beta', version: 1 });
    const builtRemoteA = buildVerdorArtifactUrl({
      artifactId: 'art_alpha',
      version: 1,
      daemonId: 'daemon-remote-01',
    });

    expect(builtA.originHash).toMatch(/^[a-f0-9]{26}$/);
    expect(builtA.originHash).not.toBe(builtB.originHash);
    expect(builtA.originHash).not.toBe(builtRemoteA.originHash);

    const parsed = parseVerdorArtifactUrl(builtA.url);
    expect(parsed).toEqual({
      originHash: builtA.originHash,
      assetPath: 'index.html',
      artifactId: 'art_alpha',
      version: 1,
    });
  });
});

describe('verdor-artifact:// 协议处理器 CSP、缓存与跨产物 Origin 隔离', () => {
  it('在线模式放行固定 7 个只读 HTTPS CDN，纯离线模式切换 Strict CSP 切断全部 7 CDN，且 HTML 强制 no-store', async () => {
    let offlineOnly = false;
    const htmlBytes = new TextEncoder().encode('<!doctype html><h1>Hello Artifact</h1>');
    const jsBytes = new TextEncoder().encode('export const ok = true;');
    const htmlSha = sha256(htmlBytes);
    const jsSha = sha256(jsBytes);

    const controller = createArtifactProtocolController({
      isOfflineOnly: () => offlineOnly,
      getArtifactVersion: async ({ artifactId, version }) => ({
        versionMeta: {
          artifactId,
          version,
          typeName: 'web',
          formatVersion: 1,
          authorSessionId: 'sess-1',
          note: '',
          fileCount: 2,
          totalBytes: htmlBytes.byteLength + jsBytes.byteLength,
          createdUnixMs: 1700000000000,
        },
        files: [
          {
            path: 'index.html',
            blobSha256: htmlSha,
            sizeBytes: htmlBytes.byteLength,
            mimeType: 'text/html; charset=utf-8',
          },
          {
            path: 'app.js',
            blobSha256: jsSha,
            sizeBytes: jsBytes.byteLength,
            mimeType: 'application/javascript; charset=utf-8',
          },
        ],
      }),
      pullArtifactBlob: async ({ blobSha256 }) => {
        if (blobSha256 === htmlSha) {
          return {
            blobSha256,
            bytes: htmlBytes,
            totalBytes: htmlBytes.byteLength,
            fromCache: false,
          };
        }
        return {
          blobSha256,
          bytes: jsBytes,
          totalBytes: jsBytes.byteLength,
          fromCache: false,
        };
      },
    });

    const { url, originHash } = controller.bindPreviewUrl({
      artifactId: 'art_web_01',
      version: 2,
    });

    // 1. 在线模式请求 HTML
    const onlineHtmlRes = await controller.handleRequest(new Request(url));
    expect(onlineHtmlRes.status).toBe(200);
    expect(onlineHtmlRes.headers.get('Cache-Control')).toBe('no-store');
    expect(onlineHtmlRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const onlineCsp = onlineHtmlRes.headers.get('Content-Security-Policy') ?? '';
    expect(onlineCsp).toContain("frame-src 'none'");
    expect(onlineCsp).toContain("child-src 'none'");
    expect(onlineCsp).toContain("object-src 'none'");
    expect(onlineCsp).toContain("base-uri 'none'");
    expect(onlineCsp).toContain("form-action 'none'");
    expect(onlineCsp).toContain("worker-src 'self' blob:");
    for (const host of ARTIFACT_ALLOWED_CDN_HOSTS) {
      expect(onlineCsp).toContain(`https://${host}`);
    }

    // 2. 切换纯离线模式后刷新 HTML 立即下发 Strict CSP（切断全部 7 个 CDN）
    offlineOnly = true;
    const offlineHtmlRes = await controller.handleRequest(new Request(url));
    expect(offlineHtmlRes.status).toBe(200);
    expect(offlineHtmlRes.headers.get('Cache-Control')).toBe('no-store');
    const offlineCsp = offlineHtmlRes.headers.get('Content-Security-Policy') ?? '';
    expect(offlineCsp).toBe(buildArtifactCsp(true));
    for (const host of ARTIFACT_ALLOWED_CDN_HOSTS) {
      expect(offlineCsp).not.toContain(host);
    }

    // 3. 子资源 app.js 通过已绑定 Origin 解析并支持 ETag / immutable 缓存
    const jsRes = await controller.handleRequest(
      new Request(`verdor-artifact://${originHash}/app.js`),
    );
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('Cache-Control')).toContain('immutable');
    expect(jsRes.headers.get('ETag')).toBe(`"${jsSha}"`);

    const jsNotModified = await controller.handleRequest(
      new Request(`verdor-artifact://${originHash}/app.js`, {
        headers: { 'if-none-match': `"${jsSha}"` },
      }),
    );
    expect(jsNotModified.status).toBe(304);

    // 4. 跨产物 Origin 伪造 artifactId 返回 403
    const spoofedRes = await controller.handleRequest(
      new Request(`verdor-artifact://${originHash}/index.html?artifactId=art_other&version=1`),
    );
    expect(spoofedRes.status).toBe(403);
  });
});

describe('ArtifactDiskCache SHA-256 校验、防符号链接与 LRU 容量淘汰', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-artifact-cache-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('校验写入/读取 SHA-256，发现磁盘篡改立即丢弃并拒绝符号链接', () => {
    const cache = new ArtifactDiskCache({ cacheDir: tmpDir, maxBytes: 1024 * 1024 });
    const data = new TextEncoder().encode('verified-artifact-blob');
    const digest = sha256(data);

    // 写入哈希不匹配直接拒绝
    expect(() => cache.put('a'.repeat(64), data)).toThrow(/CHECKSUM_MISMATCH/);

    // 合法写入与读取
    cache.put(digest, data);
    expect(cache.has(digest)).toBe(true);
    const readBack = cache.get(digest);
    expect(readBack).not.toBeNull();
    expect(new TextDecoder().decode(readBack!)).toBe('verified-artifact-blob');

    // 模拟磁盘内容被外部篡改：get 应检测到失配并自动清理
    const blobPath = path.join(tmpDir, 'blobs', digest.slice(0, 2), digest);
    fs.writeFileSync(blobPath, 'tampered-bytes');
    expect(cache.get(digest)).toBeNull();
    expect(fs.existsSync(blobPath)).toBe(false);

    // 模拟符号链接攻击：拒绝读取与写入
    const secretFile = path.join(tmpDir, 'outside-secret.txt');
    fs.writeFileSync(secretFile, 'top-secret');
    const linkTargetData = new TextEncoder().encode('top-secret');
    const linkDigest = sha256(linkTargetData);
    const shardDir = path.join(tmpDir, 'blobs', linkDigest.slice(0, 2));
    fs.mkdirSync(shardDir, { recursive: true });
    fs.symlinkSync(secretFile, path.join(shardDir, linkDigest));
    expect(cache.has(linkDigest)).toBe(false);
    expect(cache.get(linkDigest)).toBeNull();
    expect(() => cache.put(linkDigest, linkTargetData)).toThrow(/symlink/i);
  });

  it('超出容量上限时按 LRU 淘汰最久未访问分块', () => {
    const cache = new ArtifactDiskCache({ cacheDir: tmpDir, maxBytes: 150 });
    const blobA = new Uint8Array(70).fill(1);
    const blobB = new Uint8Array(70).fill(2);
    const blobC = new Uint8Array(70).fill(3);
    const shaA = sha256(blobA);
    const shaB = sha256(blobB);
    const shaC = sha256(blobC);

    cache.put(shaA, blobA);
    cache.put(shaB, blobB);
    expect(cache.getStats().totalBytes).toBe(140);

    // 触发 LRU 淘汰：写入 C（总量 210 > 150），至少淘汰最老的 A
    cache.put(shaC, blobC);
    expect(cache.getStats().totalBytes).toBeLessThanOrEqual(150);
    expect(cache.has(shaC)).toBe(true);
    expect(cache.has(shaA)).toBe(false);
  });
});

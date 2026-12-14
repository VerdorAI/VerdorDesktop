import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

interface PrepareDaemonModule {
  DEFAULT_ED25519_PUBKEY_B64: string;
  prepareDaemonSidecar: (options?: Record<string, unknown>) => Promise<{
    gzPath: string;
    manifestPath: string;
    manifest: Record<string, unknown>;
  }>;
}

const SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), 'scripts', 'prepare-daemon-sidecar.mjs'),
).href;

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-prep-daemon-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('plan/0062 Wave 1 · prepare-daemon-sidecar.mjs & 打包配置契约', () => {
  it('package.json、electron-builder.yml 与 release.yml 声明内嵌基线 Daemon 与 macOS zip 产线', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      verdor?: { daemonVersion?: string; minRequiredDaemonVersion?: string; minCoreProtocol?: number };
    };
    expect(pkg.verdor?.daemonVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(pkg.verdor?.minRequiredDaemonVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(pkg.verdor?.minCoreProtocol).toBeGreaterThanOrEqual(1);

    const ebYml = fs.readFileSync(path.resolve(process.cwd(), 'electron-builder.yml'), 'utf8');
    expect(ebYml).toContain('resources/bin');
    expect(ebYml).toContain('verdor.gz');
    expect(ebYml).toContain('- zip');
    expect(ebYml).toContain('runAfterFinish: true');

    const releaseYml = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/release.yml'),
      'utf8',
    );
    expect(releaseYml).toContain('prepare-daemon-sidecar.mjs');
    expect(releaseYml).toContain('generate-updater-manifests.mjs');
    expect(releaseYml).toContain("'.zip'");
  });

  it('校验 SHA-256 + Ed25519 后压缩落盘 verdor.gz 与 bundled-daemon.json（不含不可靠 protocolVersion）', async () => {
    const mod = (await import(SCRIPT_URL)) as PrepareDaemonModule;
    expect(mod.DEFAULT_ED25519_PUBKEY_B64).toBe('kgKB2NJ0Ue+V+4LeuSY1qygPvE0Us91iQGr3jLF8KUI=');

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const rawBin = Buffer.from('#!/bin/sh\necho "verdor-daemon-fixture"\n', 'utf8');
    const rawSha = crypto.createHash('sha256').update(rawBin).digest('hex');
    const sigB64 = crypto.sign(null, rawBin, privateKey).toString('base64');
    const assetName = 'verdor-daemon-0.2.5-darwin-arm64';

    const fetcher = async (url: string) => {
      if (url.endsWith(`/${assetName}`)) return new Response(rawBin, { status: 200 });
      if (url.endsWith('/checksums.txt')) return new Response(`${rawSha}  ${assetName}\n`, { status: 200 });
      if (url.endsWith(`/${assetName}.sig`)) return new Response(`${sigB64}\n`, { status: 200 });
      return new Response('not found', { status: 404 });
    };

    const outDir = makeTmpDir();
    const res = await mod.prepareDaemonSidecar({
      platform: 'mac',
      arch: 'arm64',
      daemonVersion: '0.2.5',
      minRequiredDaemonVersion: '0.2.0',
      minCoreProtocol: 1,
      mandatorySync: true,
      outputDir: outDir,
      publicKeyBase64: pubPem,
      fetcher,
      logger: { log: () => {}, warn: () => {} },
    });

    expect(fs.existsSync(res.gzPath)).toBe(true);
    expect(zlib.gunzipSync(fs.readFileSync(res.gzPath)).equals(rawBin)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(res.manifestPath, 'utf8')) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      version: '0.2.5',
      os: 'darwin',
      arch: 'arm64',
      sha256: rawSha,
      minRequiredDaemonVersion: '0.2.0',
      minCoreProtocol: 1,
      mandatorySync: true,
    });
    expect(manifest.protocolVersion).toBeUndefined();
  });

  it.each([
    { name: '篡改 1 字节触发 SHA-256 阻断', tamperByte: true, wrongSig: false, minReq: '0.2.0', expectedErr: /SHA-256 mismatch/ },
    { name: '伪造签名触发 Ed25519 阻断', tamperByte: false, wrongSig: true, minReq: '0.2.0', expectedErr: /Ed25519 signature verification failed/ },
    { name: 'daemonVersion < minRequiredDaemonVersion 阻断', tamperByte: false, wrongSig: false, minReq: '0.3.0', expectedErr: /lower than minRequiredDaemonVersion/ },
  ])('$name', async ({ tamperByte, wrongSig, minReq, expectedErr }) => {
    const mod = (await import(SCRIPT_URL)) as PrepareDaemonModule;
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const rawBin = Buffer.from('original-daemon-binary-bytes', 'utf8');
    const rawSha = crypto.createHash('sha256').update(rawBin).digest('hex');
    const sigB64 = crypto
      .sign(null, wrongSig ? Buffer.from('different-payload') : rawBin, privateKey)
      .toString('base64');
    const servedBytes = tamperByte ? Buffer.from('Original-daemon-binary-bytes', 'utf8') : rawBin;
    const assetName = 'verdor-daemon-0.2.5-linux-amd64';

    const fetcher = async (url: string) => {
      if (url.endsWith(`/${assetName}`)) return new Response(servedBytes, { status: 200 });
      if (url.endsWith('/checksums.txt')) return new Response(`${rawSha}  ${assetName}\n`, { status: 200 });
      if (url.endsWith(`/${assetName}.sig`)) return new Response(`${sigB64}\n`, { status: 200 });
      return new Response('not found', { status: 404 });
    };

    const outDir = makeTmpDir();
    await expect(
      mod.prepareDaemonSidecar({
        platform: 'linux',
        arch: 'x64',
        daemonVersion: '0.2.5',
        minRequiredDaemonVersion: minReq,
        outputDir: outDir,
        publicKeyBase64: pubPem,
        fetcher,
        logger: { log: () => {}, warn: () => {} },
      }),
    ).rejects.toThrow(expectedErr);
    expect(fs.existsSync(path.join(outDir, 'verdor.gz'))).toBe(false);
  });
});

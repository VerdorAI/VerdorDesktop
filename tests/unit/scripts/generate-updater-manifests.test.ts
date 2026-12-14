import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

interface GenerateManifestsModule {
  extractAppImageBlockMapSize: (filePath: string) => number;
  generateUpdaterManifests: (options?: Record<string, unknown>) => {
    version: string;
    manifests: Record<string, string>;
    writtenFiles: string[];
  };
}

const SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), 'scripts', 'generate-updater-manifests.mjs'),
).href;

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-gen-manifests-'));
  tempDirs.push(dir);
  return dir;
}

function writeFakeAppImage(filePath: string, bodyText: string): number {
  const body = Buffer.from(bodyText, 'utf8');
  const blockMapJson = JSON.stringify({
    version: '2',
    files: [{ name: 'file', offset: 0, sizes: [body.length], checksums: ['abc'] }],
  });
  const compressed = zlib.deflateRawSync(Buffer.from(blockMapJson, 'utf8'));
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(compressed.length, 0);
  fs.writeFileSync(filePath, Buffer.concat([body, compressed, tail]));
  return compressed.length;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('plan/0062 Wave 1 · generate-updater-manifests.mjs 6 架构集中合成与门禁', () => {
  it('6 架构全齐时合成 4 份多架构 YAML（含 AppImage 尾 4 字节精确 blockMapSize）并签发 .sha256/.sig', async () => {
    const mod = (await import(SCRIPT_URL)) as GenerateManifestsModule;
    const dir = makeTmpDir();
    const ver = '0.2.5';
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    fs.writeFileSync(path.join(dir, `Verdor-${ver}-mac-arm64.zip`), 'mac-arm64-zip');
    fs.writeFileSync(path.join(dir, `Verdor-${ver}-mac-x64.zip`), 'mac-x64-zip');
    fs.writeFileSync(path.join(dir, `Verdor-Setup-${ver}-win-x64.exe`), 'win-x64-exe');
    fs.writeFileSync(path.join(dir, `Verdor-Setup-${ver}-win-arm64.exe`), 'win-arm64-exe');
    const x64BmSize = writeFakeAppImage(path.join(dir, `Verdor-${ver}-linux-x86_64.AppImage`), 'linux-x64');
    const arm64BmSize = writeFakeAppImage(path.join(dir, `Verdor-${ver}-linux-arm64.AppImage`), 'linux-arm64');

    const res = mod.generateUpdaterManifests({
      inputDir: dir,
      version: ver,
      releaseDate: '2026-12-14T00:00:00.000Z',
      privateKeyPem: privPem,
    });

    expect(res.writtenFiles).toEqual([
      'latest-mac.yml',
      'latest.yml',
      'latest-linux.yml',
      'latest-linux-arm64.yml',
    ]);

    // macOS / Windows 包含双架构且不伪造 blockMapSize
    expect(res.manifests['latest-mac.yml']).toContain(`Verdor-${ver}-mac-arm64.zip`);
    expect(res.manifests['latest-mac.yml']).toContain(`Verdor-${ver}-mac-x64.zip`);
    expect(res.manifests['latest-mac.yml']).not.toContain('blockMapSize');
    expect(res.manifests['latest.yml']).toContain(`Verdor-Setup-${ver}-win-x64.exe`);
    expect(res.manifests['latest.yml']).toContain(`Verdor-Setup-${ver}-win-arm64.exe`);
    expect(res.manifests['latest.yml']).not.toContain('blockMapSize');

    // Linux 精确写入内嵌 blockMapSize 且两架构清单严格互斥，禁止混排
    expect(res.manifests['latest-linux.yml']).toContain(`blockMapSize: ${x64BmSize}`);
    expect(res.manifests['latest-linux.yml']).not.toContain('arm64');
    expect(res.manifests['latest-linux-arm64.yml']).toContain(`blockMapSize: ${arm64BmSize}`);
    expect(res.manifests['latest-linux-arm64.yml']).not.toContain('x86_64');
    expect(res.manifests['latest-linux-arm64.yml']).not.toContain('-x64.');

    // 验证每份 YAML 均有对应 .sha256 与可验签的 .sig
    for (const name of res.writtenFiles) {
      const ymlBytes = fs.readFileSync(path.join(dir, name));
      const sigBytes = Buffer.from(fs.readFileSync(path.join(dir, `${name}.sig`), 'utf8').trim(), 'base64');
      expect(crypto.verify(null, ymlBytes, publicKey, sigBytes)).toBe(true);
      expect(fs.readFileSync(path.join(dir, `${name}.sha256`), 'utf8')).toContain(name);
    }
  });

  it('缺任一架构资产或 AppImage 内嵌 blockmap 损坏时必须硬失败阻断', async () => {
    const mod = (await import(SCRIPT_URL)) as GenerateManifestsModule;
    const dir = makeTmpDir();
    const ver = '0.2.5';

    // 缺少 mac-x64.zip
    fs.writeFileSync(path.join(dir, `Verdor-${ver}-mac-arm64.zip`), 'mac-arm64-zip');
    fs.writeFileSync(path.join(dir, `Verdor-Setup-${ver}-win-x64.exe`), 'win-x64-exe');
    fs.writeFileSync(path.join(dir, `Verdor-Setup-${ver}-win-arm64.exe`), 'win-arm64-exe');
    writeFakeAppImage(path.join(dir, `Verdor-${ver}-linux-x64.AppImage`), 'linux-x64');
    writeFakeAppImage(path.join(dir, `Verdor-${ver}-linux-arm64.AppImage`), 'linux-arm64');

    expect(() => mod.generateUpdaterManifests({ inputDir: dir, version: ver })).toThrow(
      /missing required update assets: Verdor-0\.2\.5-mac-x64\.zip/,
    );

    // 补齐 mac-x64.zip 但损坏 linux-arm64.AppImage 尾字节
    fs.writeFileSync(path.join(dir, `Verdor-${ver}-mac-x64.zip`), 'mac-x64-zip');
    fs.writeFileSync(path.join(dir, `Verdor-${ver}-linux-arm64.AppImage`), Buffer.from('corrupt-appimage-bytes'));
    expect(() => mod.generateUpdaterManifests({ inputDir: dir, version: ver })).toThrow(
      /Invalid embedded blockMapSize|Failed to inflate/,
    );
  });
});

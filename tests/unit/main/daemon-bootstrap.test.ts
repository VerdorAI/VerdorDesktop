import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bootstrapLocalDaemon,
  commitStagedDaemonBinary,
  DEFAULT_ED25519_PUBKEY_B64,
  parseEd25519PublicKey,
  validateDaemonDownloadUrl,
  validateLocalDaemonBinaryCandidate,
  type DaemonDownloadProgress,
} from '../../../src/main/daemon/bootstrap';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { writeJsonAtomically } from '../../../src/main/storage/store-sanitize';

function createEd25519TestPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const rawPubKeyB64 = spkiDer.subarray(spkiDer.length - 32).toString('base64');
  return { publicKey, privateKey, rawPubKeyB64 };
}

interface FixtureServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startFixtureServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<FixtureServer> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('main/daemon/bootstrap (on-demand download, SHA-256 + Ed25519 verification, ~/.verdor/bin)', () => {
  const tempDirs: string[] = [];
  const servers: FixtureServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempHome(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-bootstrap-home-'));
    tempDirs.push(dir);
    return dir;
  }

  it('falls back across sources, verifies SHA-256 + Ed25519, writes 0755 binary & 0600 manifest', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const payload = Buffer.from('#!/bin/sh\necho "verdor-daemon 0.2.5"\n', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const sigB64 = crypto.sign(null, payload, privateKey).toString('base64');

    let source1Hits = 0;
    let source2Hits = 0;
    let capturedCheckQuery = '';

    const srv = await startFixtureServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/update/api/v1/check') {
        capturedCheckQuery = url.search;
        const body = JSON.stringify({
          app: 'daemon',
          channel: 'beta',
          has_update: true,
          latest_version: '0.2.5-rc.1',
          asset: {
            filename: 'verdor-daemon-0.2.5-rc.1-darwin-arm64',
            os: 'darwin',
            arch: 'arm64',
            size: payload.length,
            sha256,
            signature_alg: 'ed25519',
            signature: sigB64,
            sources: [
              { kind: 'mirror', label: 'bad-mirror', priority: 1, url: `${srv.baseUrl}/dl-fail` },
              { kind: 'primary', label: 'ok-primary', priority: 2, url: `${srv.baseUrl}/dl-ok` },
            ],
          },
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(body);
        return;
      }
      if (url.pathname === '/dl-fail') {
        source1Hits += 1;
        res.writeHead(502);
        res.end('upstream error');
        return;
      }
      if (url.pathname === '/dl-ok') {
        source2Hits += 1;
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(payload.length),
        });
        res.end(payload);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    servers.push(srv);

    const homeDir = makeTempHome();
    const progressStages: string[] = [];

    const result = await bootstrapLocalDaemon({
      homeDir,
      channel: 'beta',
      platform: 'darwin',
      arch: 'arm64',
      updateOrigin: srv.baseUrl,
      publicKeyBase64: rawPubKeyB64,
      onProgress: (p: DaemonDownloadProgress) => {
        if (!progressStages.includes(p.stage)) {
          progressStages.push(p.stage);
        }
      },
    });

    expect(capturedCheckQuery).toContain('app=daemon');
    expect(capturedCheckQuery).toContain('channel=beta');
    expect(capturedCheckQuery).toContain('os=darwin');
    expect(capturedCheckQuery).toContain('arch=arm64');
    expect(capturedCheckQuery).toContain('current=0.0.0');
    expect(capturedCheckQuery).toContain('core_protocol=1');
    expect(source1Hits).toBe(1);
    expect(source2Hits).toBe(1);
    expect(progressStages).toEqual(['checking', 'downloading', 'verifying', 'staging']);

    expect(result.version).toBe('0.2.5-rc.1');
    expect(result.verifiedEd25519).toBe(true);
    expect(result.sha256).toBe(sha256);
    expect(fs.readFileSync(result.binaryPath)).toEqual(payload);

    const binStat = fs.lstatSync(result.binaryPath);
    expect(binStat.isFile()).toBe(true);
    expect(binStat.isSymbolicLink()).toBe(false);
    if (process.platform !== 'win32') {
      expect(binStat.mode & 0o777).toBe(0o755);
      expect(fs.lstatSync(path.dirname(result.binaryPath)).mode & 0o777).toBe(0o700);
      expect(fs.lstatSync(result.manifestPath).mode & 0o777).toBe(0o600);
    }

    const manifest = JSON.parse(fs.readFileSync(result.manifestPath, 'utf8')) as {
      version: string;
      channel: string;
      verifiedEd25519: boolean;
    };
    expect(manifest.version).toBe('0.2.5-rc.1');
    expect(manifest.channel).toBe('beta');
    expect(manifest.verifiedEd25519).toBe(true);

    // 确认未残留 .tmp 文件
    const binEntries = fs.readdirSync(path.dirname(result.binaryPath));
    expect(binEntries.some((name) => name.includes('.tmp'))).toBe(false);
  });

  it('rejects tampered binary (SHA-256 mismatch) and cleans up temporary file immediately', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const original = Buffer.from('original-verdor-daemon-payload', 'utf8');
    const tampered = Buffer.from(original);
    tampered[0]! ^= 0x01;
    const sha256 = crypto.createHash('sha256').update(original).digest('hex');
    const sigB64 = crypto.sign(null, original, privateKey).toString('base64');

    const srv = await startFixtureServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/update/api/v1/check') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            latest_version: '0.2.5',
            asset: {
              sha256,
              signature: sigB64,
              sources: [{ kind: 'primary', priority: 1, url: `${srv.baseUrl}/bin` }],
            },
          }),
        );
        return;
      }
      res.writeHead(200);
      res.end(tampered);
    });
    servers.push(srv);

    const homeDir = makeTempHome();
    await expect(
      bootstrapLocalDaemon({
        homeDir,
        platform: 'linux',
        arch: 'amd64',
        updateOrigin: srv.baseUrl,
        publicKeyBase64: rawPubKeyB64,
      }),
    ).rejects.toThrow(/SHA-256 checksum mismatch/i);

    const binDir = path.join(homeDir, '.verdor', 'bin');
    expect(fs.readdirSync(binDir)).toEqual([]);
  });

  it('rejects tampered Ed25519 signature and cleans up temporary file immediately', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const payload = Buffer.from('legit-verdor-daemon-payload', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const badSig = Buffer.from(crypto.sign(null, payload, privateKey));
    badSig[0]! ^= 0xff;

    const srv = await startFixtureServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/update/api/v1/check') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            latest_version: '0.2.5',
            asset: {
              sha256,
              signature: badSig.toString('base64'),
              sources: [{ kind: 'primary', priority: 1, url: `${srv.baseUrl}/bin` }],
            },
          }),
        );
        return;
      }
      res.writeHead(200);
      res.end(payload);
    });
    servers.push(srv);

    const homeDir = makeTempHome();
    await expect(
      bootstrapLocalDaemon({
        homeDir,
        platform: 'linux',
        arch: 'amd64',
        updateOrigin: srv.baseUrl,
        publicKeyBase64: rawPubKeyB64,
      }),
    ).rejects.toThrow(/Ed25519 signature verification failed/i);

    const binDir = path.join(homeDir, '.verdor', 'bin');
    expect(fs.readdirSync(binDir)).toEqual([]);
  });

  it('enforces download URL whitelist, official Ed25519 public key parsing, and manual binary validation', () => {
    const officialKey = parseEd25519PublicKey(DEFAULT_ED25519_PUBKEY_B64);
    expect(officialKey.asymmetricKeyType).toBe('ed25519');

    expect(() =>
      validateDaemonDownloadUrl(
        'https://github.com/VerdorAI/VerdorDaemon/releases/download/v0.2.5/verdor-daemon-0.2.5-darwin-arm64',
      ),
    ).not.toThrow();
    expect(() => validateDaemonDownloadUrl('https://dl.verdor.dev/daemon/verdor')).not.toThrow();
    // 生产默认公网基址（allowLoopback=false）强制拒绝 loopback 下载 URL
    expect(() => validateDaemonDownloadUrl('http://127.0.0.1:8787/bin')).toThrow(
      /Disallowed loopback/i,
    );
    expect(() => validateDaemonDownloadUrl('https://localhost:8787/bin')).toThrow(
      /Disallowed loopback/i,
    );
    // 仅显式 allowLoopback=true（本地测试/联调 loopback 基址）才允许 loopback HTTP
    expect(() =>
      validateDaemonDownloadUrl('http://127.0.0.1:8787/bin', { allowLoopback: true }),
    ).not.toThrow();
    expect(() => validateDaemonDownloadUrl('https://evil.example.com/verdor')).toThrow(
      /Disallowed daemon download host/i,
    );
    expect(() =>
      validateDaemonDownloadUrl('https://github.com/OtherOrg/OtherRepo/releases/download/v1/bin'),
    ).toThrow(/Disallowed GitHub release download path/i);
    expect(() => validateDaemonDownloadUrl('http://verdor.dev/bin')).toThrow(
      /Disallowed non-HTTPS/i,
    );

    const homeDir = makeTempHome();
    const realBin = path.join(homeDir, 'verdor-manual');
    const linkBin = path.join(homeDir, 'verdor-link');
    fs.writeFileSync(realBin, '#!/bin/sh\necho ok\n', { mode: 0o755 });
    fs.symlinkSync(realBin, linkBin);

    expect(validateLocalDaemonBinaryCandidate(linkBin).ok).toBe(false);
    expect(validateLocalDaemonBinaryCandidate(realBin).ok).toBe(true);
  });

  it('rejects loopback initial download URL and loopback redirect under public https updateOrigin', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const payload = Buffer.from('binary-payload', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const sigB64 = crypto.sign(null, payload, privateKey).toString('base64');

    const homeDir = makeTempHome();
    // 1. 公网 updateOrigin 下返回 loopback 初始下载源，必须直接拒绝
    await expect(
      bootstrapLocalDaemon({
        homeDir,
        platform: 'linux',
        arch: 'amd64',
        updateOrigin: 'https://verdor.dev',
        publicKeyBase64: rawPubKeyB64,
        fetcher: async (input) => {
          const url = String(input);
          if (url.includes('/update/api/v1/check')) {
            return new Response(
              JSON.stringify({
                latest_version: '0.2.6',
                asset: {
                  sha256,
                  signature: sigB64,
                  sources: [{ kind: 'primary', priority: 1, url: 'http://127.0.0.1:9999/verdor' }],
                },
              }),
              { status: 200 },
            );
          }
          throw new Error(`unexpected fetch to ${url}`);
        },
      }),
    ).rejects.toThrow(/Disallowed loopback/i);

    // 2. 公网 updateOrigin 下公网源重定向到 loopback，必须拒绝
    await expect(
      bootstrapLocalDaemon({
        homeDir,
        platform: 'linux',
        arch: 'amd64',
        updateOrigin: 'https://verdor.dev',
        publicKeyBase64: rawPubKeyB64,
        fetcher: async (input) => {
          const url = String(input);
          if (url.includes('/update/api/v1/check')) {
            return new Response(
              JSON.stringify({
                latest_version: '0.2.6',
                asset: {
                  sha256,
                  signature: sigB64,
                  sources: [{ kind: 'primary', priority: 1, url: 'https://dl.verdor.dev/verdor' }],
                },
              }),
              { status: 200 },
            );
          }
          return new Response(null, {
            status: 302,
            headers: { location: 'http://127.0.0.1:9999/evil' },
          });
        },
      }),
    ).rejects.toThrow(/Disallowed loopback/i);
  });

  it('cleans up temporary files when commitStagedDaemonBinary or writeJsonAtomically throws', () => {
    const homeDir = makeTempHome();
    const paths = resolveVerdorPaths({ homeDir, machineId: 'tmp-cleanup-test' });
    fs.mkdirSync(paths.binDir, { recursive: true });

    // 1. 目标路径为符号链接时 assertTargetNotSymlink 抛错，commitStagedDaemonBinary 必须清理 tmpFile
    const decoy = path.join(homeDir, 'decoy');
    fs.writeFileSync(decoy, 'decoy');
    fs.symlinkSync(decoy, paths.managedDaemonBinFile);

    const stagedTmp = path.join(paths.binDir, '.verdor-bootstrap-leak-test.tmp');
    fs.writeFileSync(stagedTmp, 'staged-bytes');

    expect(() =>
      commitStagedDaemonBinary({
        tmpFile: stagedTmp,
        paths,
        version: '0.2.6',
        channel: 'stable',
        os: 'linux',
        arch: 'amd64',
        sha256: 'a'.repeat(64),
        sourceUrl: 'https://dl.verdor.dev/verdor',
        size: 12,
      }),
    ).toThrow(/symlink/i);
    expect(fs.existsSync(stagedTmp)).toBe(false);

    // 2. writeJsonAtomically 在 renameSync 目标为已存在非空目录抛错时，必须清理残留 .verdor-tmp-*
    const dirTarget = path.join(homeDir, 'target-is-dir');
    fs.mkdirSync(dirTarget, { recursive: true });
    fs.writeFileSync(path.join(dirTarget, 'keep'), 'x');

    expect(() => writeJsonAtomically(dirTarget, { ok: true })).toThrow();
    const leftovers = fs.readdirSync(homeDir).filter((name) => name.startsWith('.verdor-tmp-'));
    expect(leftovers).toEqual([]);
  });
});

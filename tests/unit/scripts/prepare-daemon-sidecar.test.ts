import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

interface SidecarPlan {
  mode: 'release' | 'source';
  desktopRoot: string;
  daemonRoot: string;
  targetOs: 'darwin' | 'linux' | 'windows';
  targetArch: string;
  binName: string;
  outDir: string;
  outFile: string;
  version: string;
  daemonRef: string;
  assetName: string;
  releaseBaseUrl: string;
  publicKeyBase64: string;
}

interface PrepareOutcome {
  mode: 'release' | 'source';
  outFile: string;
  size: number;
  version: string;
  assetName: string;
  sha256?: string;
  verifiedEd25519: boolean;
}

interface PrepareDaemonSidecarModule {
  DEFAULT_ED25519_PUBKEY_B64: string;
  normalizeVersion: (raw: string | undefined) => string;
  isStrictSemver: (value: string) => boolean;
  parseEd25519PublicKey: (rawKey: string) => crypto.KeyObject;
  resolveDaemonSidecarPlan: (options?: {
    env?: NodeJS.ProcessEnv;
    desktopRoot?: string;
    daemonRoot?: string;
    outDir?: string;
    platform?: string;
    arch?: string;
  }) => SidecarPlan;
  prepareDaemonSidecar: (options?: {
    env?: NodeJS.ProcessEnv;
    desktopRoot?: string;
    daemonRoot?: string;
    outDir?: string;
    platform?: string;
    arch?: string;
    logger?: Pick<Console, 'log'>;
  }) => Promise<PrepareOutcome>;
}

const SCRIPT_URL = pathToFileURL(
  path.resolve(process.cwd(), 'scripts', 'prepare-daemon-sidecar.mjs'),
).href;

let sidecarMod: PrepareDaemonSidecarModule;

beforeAll(async () => {
  sidecarMod = (await import(SCRIPT_URL)) as PrepareDaemonSidecarModule;
});

interface FixtureServer {
  baseUrl: string;
  close: () => Promise<void>;
}

function createEd25519TestPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const rawPubKeyB64 = spkiDer.subarray(spkiDer.length - 32).toString('base64');
  return { publicKey, privateKey, rawPubKeyB64 };
}

async function startFixtureServer(routes: Record<string, Buffer | string>): Promise<FixtureServer> {
  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (Object.prototype.hasOwnProperty.call(routes, reqPath)) {
      const payload = routes[reqPath];
      const body = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(body.length),
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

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

const silentLogger: Pick<Console, 'log'> = { log: () => {} };

describe('prepare-daemon-sidecar', () => {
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

  function makeTempOutDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-sidecar-test-'));
    tempDirs.push(dir);
    return path.join(dir, 'resources', 'bin');
  }

  it('downloads signed raw binary, verifies SHA-256 + Ed25519, and writes 0755 regular file', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const version = '0.2.0';
    const assetName = `verdor-daemon-${version}-linux-amd64`;
    const payload = Buffer.from('#!/bin/sh\necho "verdor-daemon 0.2.0"\n', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const sigB64 = crypto.sign(null, payload, privateKey).toString('base64');

    const srv = await startFixtureServer({
      [`/${assetName}`]: payload,
      [`/${assetName}.sha256`]: `${sha256}  ${assetName}\n`,
      [`/${assetName}.sig`]: `${sigB64}\n`,
    });
    servers.push(srv);

    const outDir = makeTempOutDir();
    const outcome = await sidecarMod.prepareDaemonSidecar({
      env: {
        VERDOR_DAEMON_VERSION: version,
        VERDOR_DAEMON_RELEASE_BASE_URL: srv.baseUrl,
        VERDOR_RELEASE_ED25519_PUBKEY_B64: rawPubKeyB64,
      },
      outDir,
      platform: 'linux',
      arch: 'x64',
      logger: silentLogger,
    });

    expect(outcome.mode).toBe('release');
    expect(outcome.verifiedEd25519).toBe(true);
    expect(outcome.sha256).toBe(sha256);
    expect(outcome.outFile).toBe(path.join(outDir, 'verdor'));
    expect(fs.readFileSync(outcome.outFile)).toEqual(payload);

    const stat = fs.lstatSync(outcome.outFile);
    expect(stat.isFile()).toBe(true);
    expect(stat.isSymbolicLink()).toBe(false);
    if (process.platform !== 'win32') {
      expect(stat.mode & 0o777).toBe(0o755);
    }
  });

  it('falls back to checksums.txt when per-asset .sha256 is 404', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const version = '0.2.1';
    const assetName = `verdor-daemon-${version}-darwin-arm64`;
    const payload = Buffer.from('macho-signed-binary-fixture', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const sigB64 = crypto.sign(null, payload, privateKey).toString('base64');

    const srv = await startFixtureServer({
      [`/${assetName}`]: payload,
      '/checksums.txt': `${'0'.repeat(64)}  verdor-daemon-${version}-linux-amd64\n${sha256}  ${assetName}\n`,
      [`/${assetName}.sig`]: `${sigB64}\n`,
    });
    servers.push(srv);

    const outDir = makeTempOutDir();
    const outcome = await sidecarMod.prepareDaemonSidecar({
      env: {
        VERDOR_DAEMON_VERSION: version,
        VERDOR_DAEMON_RELEASE_BASE_URL: srv.baseUrl,
        VERDOR_RELEASE_ED25519_PUBKEY_B64: rawPubKeyB64,
      },
      outDir,
      platform: 'darwin',
      arch: 'arm64',
      logger: silentLogger,
    });

    expect(outcome.verifiedEd25519).toBe(true);
    expect(fs.readFileSync(outcome.outFile)).toEqual(payload);
  });

  it('rejects immediately when binary payload is tampered by 1 byte (SHA-256 mismatch)', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const version = '0.2.0';
    const assetName = `verdor-daemon-${version}-linux-amd64`;
    const originalPayload = Buffer.from('original-verdor-daemon-binary-bytes', 'utf8');
    const tamperedPayload = Buffer.from(originalPayload);
    tamperedPayload[0] ^= 0x01;

    const sha256 = crypto.createHash('sha256').update(originalPayload).digest('hex');
    const sigB64 = crypto.sign(null, originalPayload, privateKey).toString('base64');

    const srv = await startFixtureServer({
      [`/${assetName}`]: tamperedPayload,
      [`/${assetName}.sha256`]: `${sha256}  ${assetName}\n`,
      [`/${assetName}.sig`]: `${sigB64}\n`,
    });
    servers.push(srv);

    const outDir = makeTempOutDir();
    await expect(
      sidecarMod.prepareDaemonSidecar({
        env: {
          VERDOR_DAEMON_VERSION: version,
          VERDOR_DAEMON_RELEASE_BASE_URL: srv.baseUrl,
          VERDOR_RELEASE_ED25519_PUBKEY_B64: rawPubKeyB64,
        },
        outDir,
        platform: 'linux',
        arch: 'amd64',
        logger: silentLogger,
      }),
    ).rejects.toThrow(/SHA-256 checksum mismatch/i);

    expect(fs.existsSync(path.join(outDir, 'verdor'))).toBe(false);
  });

  it('rejects immediately when .sig is tampered (Ed25519 verification failure)', async () => {
    const { privateKey, rawPubKeyB64 } = createEd25519TestPair();
    const version = '0.2.0';
    const assetName = `verdor-daemon-${version}-linux-amd64`;
    const payload = Buffer.from('legit-verdor-daemon-binary-bytes', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const validSig = crypto.sign(null, payload, privateKey);
    const tamperedSig = Buffer.from(validSig);
    tamperedSig[0] ^= 0xff;

    const srv = await startFixtureServer({
      [`/${assetName}`]: payload,
      [`/${assetName}.sha256`]: `${sha256}  ${assetName}\n`,
      [`/${assetName}.sig`]: `${tamperedSig.toString('base64')}\n`,
    });
    servers.push(srv);

    const outDir = makeTempOutDir();
    await expect(
      sidecarMod.prepareDaemonSidecar({
        env: {
          VERDOR_DAEMON_VERSION: version,
          VERDOR_DAEMON_RELEASE_BASE_URL: srv.baseUrl,
          VERDOR_RELEASE_ED25519_PUBKEY_B64: rawPubKeyB64,
        },
        outDir,
        platform: 'linux',
        arch: 'amd64',
        logger: silentLogger,
      }),
    ).rejects.toThrow(/Ed25519 signature verification failed/i);

    expect(fs.existsSync(path.join(outDir, 'verdor'))).toBe(false);
  });

  it('rejects immediately when .sig file is missing (never skips verification silently)', async () => {
    const { rawPubKeyB64 } = createEd25519TestPair();
    const version = '0.2.0';
    const assetName = `verdor-daemon-${version}-linux-amd64`;
    const payload = Buffer.from('unsigned-verdor-daemon-binary', 'utf8');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');

    const srv = await startFixtureServer({
      [`/${assetName}`]: payload,
      [`/${assetName}.sha256`]: `${sha256}  ${assetName}\n`,
    });
    servers.push(srv);

    const outDir = makeTempOutDir();
    await expect(
      sidecarMod.prepareDaemonSidecar({
        env: {
          VERDOR_DAEMON_VERSION: version,
          VERDOR_DAEMON_RELEASE_BASE_URL: srv.baseUrl,
          VERDOR_RELEASE_ED25519_PUBKEY_B64: rawPubKeyB64,
        },
        outDir,
        platform: 'linux',
        arch: 'amd64',
        logger: silentLogger,
      }),
    ).rejects.toThrow(/required Ed25519 signature.*HTTP 404/i);

    expect(fs.existsSync(path.join(outDir, 'verdor'))).toBe(false);
  });

  it('resolves version priority, source-build fallback triggers, and embedded official public key', () => {
    const pkgRaw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const pkgDaemonVersion = sidecarMod.normalizeVersion(
      (JSON.parse(pkgRaw) as { verdor?: { daemonVersion?: string } }).verdor?.daemonVersion,
    );
    expect(sidecarMod.isStrictSemver(pkgDaemonVersion)).toBe(true);

    const repoDefaultPlan = sidecarMod.resolveDaemonSidecarPlan({
      env: {},
      platform: 'win32',
      arch: 'x64',
    });
    expect(repoDefaultPlan.mode).toBe('release');
    expect(repoDefaultPlan.version).toBe(pkgDaemonVersion);
    expect(repoDefaultPlan.assetName).toBe(`verdor-daemon-${pkgDaemonVersion}-windows-amd64.exe`);
    expect(repoDefaultPlan.binName).toBe('verdor.exe');
    expect(repoDefaultPlan.releaseBaseUrl).toBe(
      `https://github.com/VerdorAI/VerdorDaemon/releases/download/v${pkgDaemonVersion}`,
    );

    const customRoot = path.dirname(path.dirname(makeTempOutDir()));
    fs.writeFileSync(
      path.join(customRoot, 'package.json'),
      JSON.stringify({ name: 'fixture-desktop', version: '0.1.0', verdor: { daemonVersion: '0.1.0' } }),
    );
    const defaultPlan = sidecarMod.resolveDaemonSidecarPlan({
      env: {},
      desktopRoot: customRoot,
      platform: 'win32',
      arch: 'x64',
    });
    expect(defaultPlan.mode).toBe('release');
    expect(defaultPlan.version).toBe('0.1.0');
    expect(defaultPlan.assetName).toBe('verdor-daemon-0.1.0-windows-amd64.exe');
    expect(defaultPlan.binName).toBe('verdor.exe');
    expect(defaultPlan.releaseBaseUrl).toBe(
      'https://github.com/VerdorAI/VerdorDaemon/releases/download/v0.1.0',
    );

    const envOverridePlan = sidecarMod.resolveDaemonSidecarPlan({
      env: { VERDOR_DAEMON_VERSION: 'v0.3.0-rc.1' },
      platform: 'darwin',
      arch: 'arm64',
    });
    expect(envOverridePlan.mode).toBe('release');
    expect(envOverridePlan.version).toBe('0.3.0-rc.1');
    expect(envOverridePlan.assetName).toBe('verdor-daemon-0.3.0-rc.1-darwin-arm64');

    const refFallbackPlan = sidecarMod.resolveDaemonSidecarPlan({
      env: { VERDOR_DAEMON_REF: 'master' },
      platform: 'linux',
      arch: 'x64',
    });
    expect(refFallbackPlan.mode).toBe('source');

    const flagFallbackPlan = sidecarMod.resolveDaemonSidecarPlan({
      env: { VERDOR_DAEMON_SOURCE_BUILD: '1' },
      platform: 'linux',
      arch: 'x64',
    });
    expect(flagFallbackPlan.mode).toBe('source');

    const officialKey = sidecarMod.parseEd25519PublicKey(sidecarMod.DEFAULT_ED25519_PUBKEY_B64);
    expect(officialKey.asymmetricKeyType).toBe('ed25519');
  });
});

/**
 * `[Script]` 为 `VerdorDesktop` 打包准备随包内嵌基线 `VerdorDaemon` 只读压缩种子（`design/0060`）。
 *
 * @remarks
 * 从 `VerdorAI/VerdorDaemon` 官方 Release 按冻结的 `daemonVersion` 与目标平台/架构拉取原生裸二进制、
 * `checksums.txt` 与 `.sig` 签名文件，本地强制复验 SHA-256 + Ed25519 官方离线公钥，
 * 随后以 gzip 压缩为 `resources/bin/verdor.gz` 并写入 `resources/bin/bundled-daemon.json`。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_ROOT = path.resolve(__dirname, '..');

/** 与 `src/main/daemon/bootstrap.ts` 及 `VerdorDaemon/internal/updater/updater.go` 一致的官方 Ed25519 公钥。 */
export const DEFAULT_ED25519_PUBKEY_B64 = 'kgKB2NJ0Ue+V+4LeuSY1qygPvE0Us91iQGr3jLF8KUI=';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const DEFAULT_RELEASE_BASE_URL = 'https://github.com/VerdorAI/VerdorDaemon/releases/download';

export function stripLeadingV(ver) {
  return String(ver ?? '').trim().replace(/^v/i, '');
}

export function compareSemver(a, b) {
  const clean = (v) => stripLeadingV(v).split('+')[0] ?? '';
  const [aMain = '0.0.0', aPre = ''] = clean(a).split('-', 2);
  const [bMain = '0.0.0', bPre = ''] = clean(b).split('-', 2);
  const aNums = aMain.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const bNums = bMain.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const da = aNums[i] ?? 0;
    const db = bNums[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre === bPre) return 0;
  const ap = aPre.split('.');
  const bp = bPre.split('.');
  const len = Math.max(ap.length, bp.length);
  for (let i = 0; i < len; i += 1) {
    if (ap[i] === undefined) return -1;
    if (bp[i] === undefined) return 1;
    if (ap[i] === bp[i]) continue;
    const an = /^\d+$/.test(ap[i]);
    const bn = /^\d+$/.test(bp[i]);
    if (an && bn) return Number(ap[i]) - Number(bp[i]) > 0 ? 1 : -1;
    if (an && !bn) return -1;
    if (!an && bn) return 1;
    return ap[i] > bp[i] ? 1 : -1;
  }
  return 0;
}

export function mapElectronTargetToGoTarget(ebPlatform, ebArch) {
  const p = String(ebPlatform ?? process.platform).trim().toLowerCase();
  const a = String(ebArch ?? process.arch).trim().toLowerCase();
  const goOs =
    p === 'mac' || p === 'darwin'
      ? 'darwin'
      : p === 'win' || p === 'win32' || p === 'windows'
        ? 'windows'
        : p === 'linux'
          ? 'linux'
          : null;
  if (!goOs) {
    throw new Error(`Unsupported target platform for bundled daemon: ${ebPlatform}`);
  }
  const goArch =
    a === 'arm64' || a === 'aarch64'
      ? 'arm64'
      : a === 'x64' || a === 'amd64' || a === 'x86_64'
        ? 'amd64'
        : null;
  if (!goArch) {
    throw new Error(`Unsupported target arch for bundled daemon: ${ebArch}`);
  }
  return { goOs, goArch };
}

export function parseEd25519PublicKey(rawKey) {
  const trimmed = String(rawKey ?? '').trim();
  if (!trimmed) {
    throw new Error('Missing Ed25519 public key.');
  }
  if (trimmed.startsWith('-----BEGIN ')) {
    const keyObj = crypto.createPublicKey(trimmed);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error(`Expected Ed25519 PEM key, got ${keyObj.asymmetricKeyType ?? 'unknown'}`);
    }
    return keyObj;
  }
  const rawBytes = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64');
  if (rawBytes.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawBytes]),
      format: 'der',
      type: 'spki',
    });
  }
  if (rawBytes.length === 44) {
    return crypto.createPublicKey({ key: rawBytes, format: 'der', type: 'spki' });
  }
  throw new Error(`Invalid Ed25519 public key byte length: ${rawBytes.length}`);
}

export function parseChecksumsFile(text) {
  const map = new Map();
  const re = /^([0-9a-fA-F]{64})\s+[*]?(.+)$/;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = re.exec(line);
    if (!m) continue;
    const name = m[2].trim().replace(/^\.\//, '').split('/').pop();
    if (name) map.set(name, m[1].toLowerCase());
  }
  return map;
}

export function verifyRawDaemonPayload(rawBytes, expectedSha256Hex, signatureBase64, publicKeyInput) {
  const cleanHex = String(expectedSha256Hex ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    throw new Error(`Invalid expected SHA-256 digest: "${expectedSha256Hex ?? ''}"`);
  }
  const actualDigest = crypto.createHash('sha256').update(rawBytes).digest();
  const expectedDigest = Buffer.from(cleanHex, 'hex');
  if (!crypto.timingSafeEqual(actualDigest, expectedDigest)) {
    throw new Error(
      `SHA-256 mismatch for bundled daemon: expected ${cleanHex}, got ${actualDigest.toString('hex')}`,
    );
  }
  const cleanSig = String(signatureBase64 ?? '').trim().replace(/\s+/g, '');
  if (!cleanSig) {
    throw new Error('Missing Ed25519 signature for bundled daemon.');
  }
  const sigBytes = Buffer.from(cleanSig, 'base64');
  if (sigBytes.length !== 64) {
    throw new Error(`Invalid Ed25519 signature length: ${sigBytes.length}`);
  }
  const pubKey = parseEd25519PublicKey(publicKeyInput);
  if (!crypto.verify(null, rawBytes, pubKey, sigBytes)) {
    throw new Error('Ed25519 signature verification failed for bundled daemon.');
  }
}

function readPackageVerdorMeta(pkgPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg?.verdor ?? {};
  } catch {
    return {};
  }
}

async function fetchBuffer(fetcher, url, label) {
  const resp = await fetcher(url, { redirect: 'follow' });
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${label} (${url}): HTTP ${resp.status}`);
  }
  return Buffer.from(await resp.arrayBuffer());
}

/**
 * 下载、双重验签并压缩落盘 `resources/bin/verdor.gz` 与 `resources/bin/bundled-daemon.json`。
 */
export async function prepareDaemonSidecar(options = {}) {
  const logger = options.logger ?? console;
  const pkgMeta = readPackageVerdorMeta(
    options.packageJsonPath ?? path.join(DESKTOP_ROOT, 'package.json'),
  );

  const daemonVersion = stripLeadingV(
    options.daemonVersion ?? process.env.VERDOR_DAEMON_VERSION ?? pkgMeta.daemonVersion ?? '',
  );
  const minRequiredDaemonVersion = stripLeadingV(
    options.minRequiredDaemonVersion ??
      process.env.VERDOR_MIN_REQUIRED_DAEMON_VERSION ??
      pkgMeta.minRequiredDaemonVersion ??
      '',
  );
  const minCoreProtocol = Number(
    options.minCoreProtocol ?? process.env.VERDOR_MIN_CORE_PROTOCOL ?? pkgMeta.minCoreProtocol ?? 1,
  );
  const mandatorySync =
    typeof options.mandatorySync === 'boolean'
      ? options.mandatorySync
      : String(process.env.VERDOR_MANDATORY_DAEMON_SYNC ?? '').trim().toLowerCase() === 'true';

  if (!daemonVersion) {
    throw new Error('Missing daemonVersion (set package.json#verdor.daemonVersion or --daemon-version).');
  }
  if (minRequiredDaemonVersion && compareSemver(daemonVersion, minRequiredDaemonVersion) < 0) {
    throw new Error(
      `Bundled daemonVersion (${daemonVersion}) is lower than minRequiredDaemonVersion (${minRequiredDaemonVersion}).`,
    );
  }

  const { goOs, goArch } = mapElectronTargetToGoTarget(
    options.platform ?? process.env.EB_PLATFORM ?? process.platform,
    options.arch ?? process.env.EB_ARCH ?? process.arch,
  );

  const assetName = `verdor-daemon-${daemonVersion}-${goOs}-${goArch}${goOs === 'windows' ? '.exe' : ''}`;
  const releaseBase = String(
    options.releaseBaseUrl ?? process.env.VERDOR_DAEMON_RELEASE_BASE_URL ?? DEFAULT_RELEASE_BASE_URL,
  ).replace(/\/+$/, '');
  const fetcher = options.fetcher ?? fetch;
  const pubKeyInput =
    String(
      options.publicKeyBase64 ??
        process.env.VERDOR_RELEASE_ED25519_PUBKEY_B64 ??
        '',
    ).trim() || DEFAULT_ED25519_PUBKEY_B64;

  const candidateTags = [`v${daemonVersion}`, `daemon-v${daemonVersion}`];
  let resolvedTag = candidateTags[0];
  let rawBytes;
  let checksumsBytes;
  let sigBytes;
  let lastFetchError = null;

  for (const candidateTag of candidateTags) {
    const assetUrl = `${releaseBase}/${candidateTag}/${assetName}`;
    const checksumsUrl = `${releaseBase}/${candidateTag}/checksums.txt`;
    const sigUrl = `${releaseBase}/${candidateTag}/${assetName}.sig`;
    logger.log?.(`[prepare-daemon] Fetching ${assetName} (${candidateTag})...`);
    try {
      [rawBytes, checksumsBytes, sigBytes] = await Promise.all([
        fetchBuffer(fetcher, assetUrl, assetName),
        fetchBuffer(fetcher, checksumsUrl, 'checksums.txt'),
        fetchBuffer(fetcher, sigUrl, `${assetName}.sig`),
      ]);
      resolvedTag = candidateTag;
      lastFetchError = null;
      break;
    } catch (err) {
      lastFetchError = err;
    }
  }
  if (lastFetchError) {
    throw lastFetchError;
  }

  const checksums = parseChecksumsFile(checksumsBytes.toString('utf8'));
  const expectedSha256 = checksums.get(assetName);
  if (!expectedSha256) {
    throw new Error(`Asset ${assetName} not found in checksums.txt for ${resolvedTag}.`);
  }
  const sigBase64 = sigBytes.toString('utf8').trim();
  verifyRawDaemonPayload(rawBytes, expectedSha256, sigBase64, pubKeyInput);

  const gzBytes = zlib.gzipSync(rawBytes, { level: 9 });
  const gzipSha256 = crypto.createHash('sha256').update(gzBytes).digest('hex');

  const outputDir = path.resolve(options.outputDir ?? path.join(DESKTOP_ROOT, 'resources', 'bin'));
  fs.mkdirSync(outputDir, { recursive: true });

  const gzPath = path.join(outputDir, 'verdor.gz');
  const manifestPath = path.join(outputDir, 'bundled-daemon.json');

  const tmpGz = path.join(outputDir, `.verdor.gz.tmp-${process.pid}`);
  fs.writeFileSync(tmpGz, gzBytes);
  fs.renameSync(tmpGz, gzPath);

  const manifest = {
    version: daemonVersion,
    os: goOs,
    arch: goArch,
    sha256: expectedSha256,
    gzipSha256,
    rawSize: rawBytes.length,
    gzipSize: gzBytes.length,
    minRequiredDaemonVersion: minRequiredDaemonVersion || daemonVersion,
    minCoreProtocol: Number.isFinite(minCoreProtocol) && minCoreProtocol > 0 ? minCoreProtocol : 1,
    mandatorySync,
    builtAt: options.builtAt ?? new Date().toISOString(),
  };

  const tmpManifest = path.join(outputDir, `.bundled-daemon.json.tmp-${process.pid}`);
  fs.writeFileSync(tmpManifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpManifest, manifestPath);

  logger.log?.(
    `[prepare-daemon] Bundled ${assetName} -> ${gzPath} (${rawBytes.length} -> ${gzBytes.length} bytes, sha256=${expectedSha256.slice(0, 12)}...)`,
  );
  return { gzPath, manifestPath, manifest };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--platform=')) out.platform = arg.slice('--platform='.length);
    else if (arg === '--platform' && argv[i + 1]) out.platform = argv[++i];
    else if (arg.startsWith('--arch=')) out.arch = arg.slice('--arch='.length);
    else if (arg === '--arch' && argv[i + 1]) out.arch = argv[++i];
    else if (arg.startsWith('--daemon-version=')) out.daemonVersion = arg.slice('--daemon-version='.length);
    else if (arg === '--daemon-version' && argv[i + 1]) out.daemonVersion = argv[++i];
    else if (arg.startsWith('--min-required=')) out.minRequiredDaemonVersion = arg.slice('--min-required='.length);
    else if (arg.startsWith('--mandatory-sync=')) out.mandatorySync = arg.slice('--mandatory-sync='.length) === 'true';
    else if (arg === '--mandatory-sync') out.mandatorySync = true;
    else if (arg.startsWith('--output-dir=')) out.outputDir = arg.slice('--output-dir='.length);
  }
  return out;
}

export function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(__filename);
  }
}

if (isDirectExecution()) {
  prepareDaemonSidecar(parseCliArgs(process.argv.slice(2))).catch((err) => {
    console.error(`[prepare-daemon] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

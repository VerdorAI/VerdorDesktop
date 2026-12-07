/**
 * `[Build]` 为 `VerdorDesktop` 安装包准备内嵌同架构 `VerdorDaemon` 可执行文件（`resources/bin/verdor(.exe)`）。
 *
 * @remarks
 * 采用「版本锁定 + 优先拉取已签名原生裸二进制 + 源码编译兜底」双通道机制：
 * - 版本锁定优先级：`VERDOR_DAEMON_VERSION` 环境变量 > `package.json` 中的 `verdor.daemonVersion`；
 * - 默认快速路径（正式 SemVer 且未强制源码构建）：从 `VerdorAI/VerdorDaemon` GitHub Releases 下载
 *   对应架构原生裸二进制、`.sha256`（或 `checksums.txt`）与 Ed25519 `.sig`，使用 Node 内置
 *   `node:crypto` 强制复验 SHA-256 与官方发布公钥签名（任一失败立即中止，严禁静默降级跳过）；
 * - 源码编译回退路径：当 `VERDOR_DAEMON_SOURCE_BUILD=1` 或传入非正式 SemVer 的 `VERDOR_DAEMON_REF`
 *   时，使用同级 `../VerdorDaemon` 执行 `CGO_ENABLED=0 go build` 交叉编译；
 * - 校验通过后通过同目录临时文件原子落盘，校验非常规文件/符号链接并在 Unix 下赋 `0o755` 权限。
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DESKTOP_ROOT = path.resolve(__dirname, '..');

/**
 * 与 `VerdorDaemon/internal/updater/updater.go` 中 `DefaultEd25519PublicKeyBase64` 保持逐字节一致的
 * 幽篁 2026 发行离线验签公钥（32 字节原始 Ed25519 公钥的 Standard Base64 编码）。
 */
export const DEFAULT_ED25519_PUBKEY_B64 = 'kgKB2NJ0Ue+V+4LeuSY1qygPvE0Us91iQGr3jLF8KUI=';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_MAX_BINARY_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_META_BYTES = 1 * 1024 * 1024;
const DEFAULT_RELEASE_BASE_URL_PREFIX = 'https://github.com/VerdorAI/VerdorDaemon/releases/download';

/**
 * 将 Node 平台标识或 GOOS 归一化为 Go 风格的操作系统标识。
 *
 * @param {string} rawPlatform
 * @returns {'darwin' | 'linux' | 'windows'}
 */
export function mapNodePlatform(rawPlatform) {
  if (rawPlatform === 'win32' || rawPlatform === 'windows') return 'windows';
  if (rawPlatform === 'darwin') return 'darwin';
  return 'linux';
}

/**
 * 将 Node 架构标识或 GOARCH 归一化为 Go 风格的架构标识。
 *
 * @param {string} rawArch
 * @returns {string}
 */
export function mapNodeArch(rawArch) {
  if (rawArch === 'arm64' || rawArch === 'aarch64') return 'arm64';
  if (rawArch === 'x64' || rawArch === 'amd64' || rawArch === 'x86_64') return 'amd64';
  return rawArch;
}

/**
 * 清理版本号前导 `v` 与首尾空白。
 *
 * @param {string | undefined} raw
 * @returns {string}
 */
export function normalizeVersion(raw) {
  return (raw ?? '').trim().replace(/^v/i, '');
}

/**
 * 校验字符串是否为标准 SemVer 版本号（不含前导 `v`）。
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isStrictSemver(value) {
  return SEMVER_RE.test((value ?? '').trim());
}

/**
 * 从 `package.json` 读取锁定的 `verdor.daemonVersion`。
 *
 * @param {string} desktopRoot
 * @returns {string}
 */
export function readLockedDaemonVersion(desktopRoot = DEFAULT_DESKTOP_ROOT) {
  const pkgPath = path.join(desktopRoot, 'package.json');
  const raw = fs.readFileSync(pkgPath, 'utf8');
  const pkg = JSON.parse(raw);
  return normalizeVersion(pkg?.verdor?.daemonVersion);
}

/**
 * 解析本次 Sidecar 准备计划（模式、目标平台/架构、资产名、下载地址、输出路径与公钥）。
 *
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string} [options.desktopRoot]
 * @param {string} [options.daemonRoot]
 * @param {string} [options.outDir]
 * @param {string} [options.platform]
 * @param {string} [options.arch]
 */
export function resolveDaemonSidecarPlan(options = {}) {
  const env = options.env ?? process.env;
  const desktopRoot = options.desktopRoot ?? DEFAULT_DESKTOP_ROOT;
  const daemonRoot = options.daemonRoot ?? path.resolve(desktopRoot, '../VerdorDaemon');
  const targetOs = mapNodePlatform(options.platform ?? env.VERDOR_TARGET_OS ?? process.platform);
  const targetArch = mapNodeArch(options.arch ?? env.VERDOR_TARGET_ARCH ?? process.arch);
  const binName = targetOs === 'windows' ? 'verdor.exe' : 'verdor';
  const outDir = options.outDir ?? path.join(desktopRoot, 'resources', 'bin');
  const outFile = path.join(outDir, binName);

  const envVersion = normalizeVersion(env.VERDOR_DAEMON_VERSION);
  const lockedVersion = envVersion || readLockedDaemonVersion(desktopRoot);
  const daemonRef = (env.VERDOR_DAEMON_REF ?? '').trim();
  const forceSourceBuild =
    env.VERDOR_DAEMON_SOURCE_BUILD === '1' ||
    (env.VERDOR_DAEMON_SOURCE_BUILD ?? '').trim().toLowerCase() === 'true';

  const refIsNonSemver = daemonRef !== '' && !isStrictSemver(normalizeVersion(daemonRef));
  const mode = forceSourceBuild || refIsNonSemver ? 'source' : 'release';

  const effectiveVersion =
    mode === 'release'
      ? lockedVersion || normalizeVersion(daemonRef)
      : lockedVersion || normalizeVersion(daemonRef);

  if (mode === 'release' && !isStrictSemver(effectiveVersion)) {
    throw new Error(
      `Invalid VerdorDaemon release version "${effectiveVersion || '(empty)'}": expected SemVer (e.g. 0.2.0) or enable source build via VERDOR_DAEMON_SOURCE_BUILD=1 / VERDOR_DAEMON_REF.`,
    );
  }

  const assetExt = targetOs === 'windows' ? '.exe' : '';
  const assetName = `verdor-daemon-${effectiveVersion}-${targetOs}-${targetArch}${assetExt}`;

  const overrideBaseUrl = (env.VERDOR_DAEMON_RELEASE_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const releaseBaseUrl = overrideBaseUrl || `${DEFAULT_RELEASE_BASE_URL_PREFIX}/v${effectiveVersion}`;

  const publicKeyBase64 = (env.VERDOR_RELEASE_ED25519_PUBKEY_B64 ?? '').trim() || DEFAULT_ED25519_PUBKEY_B64;

  return {
    mode,
    desktopRoot,
    daemonRoot,
    targetOs,
    targetArch,
    binName,
    outDir,
    outFile,
    version: effectiveVersion,
    daemonRef,
    assetName,
    releaseBaseUrl,
    publicKeyBase64,
  };
}

/**
 * 解析 Ed25519 公钥（支持 32 字节 raw Base64、44 字节 SPKI DER Base64 或 PEM 格式）。
 *
 * @param {string} rawKey
 * @returns {crypto.KeyObject}
 */
export function parseEd25519PublicKey(rawKey) {
  const trimmed = (rawKey ?? '').trim();
  if (!trimmed) {
    throw new Error('Missing Ed25519 public key for VerdorDaemon sidecar verification.');
  }

  if (trimmed.startsWith('-----BEGIN ')) {
    const keyObj = crypto.createPublicKey(trimmed);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error(`Expected Ed25519 PEM public key, got ${keyObj.asymmetricKeyType ?? 'unknown'}.`);
    }
    return keyObj;
  }

  const normalized = trimmed.replace(/\s+/g, '');
  const rawBytes = Buffer.from(normalized, 'base64');
  if (rawBytes.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawBytes]),
      format: 'der',
      type: 'spki',
    });
  }
  if (rawBytes.length === 44) {
    const keyObj = crypto.createPublicKey({
      key: rawBytes,
      format: 'der',
      type: 'spki',
    });
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error(`Expected Ed25519 SPKI public key, got ${keyObj.asymmetricKeyType ?? 'unknown'}.`);
    }
    return keyObj;
  }

  throw new Error(`Invalid Ed25519 public key length: expected 32 raw bytes or 44 SPKI bytes, got ${rawBytes.length}.`);
}

/**
 * 从 `.sha256` 或 `checksums.txt` 内容中提取指定资产的 64 位 SHA-256 十六进制摘要。
 *
 * @param {string} checksumText
 * @param {string} assetName
 * @param {boolean} [allowBareDigest]
 * @returns {string}
 */
export function parseChecksumForAsset(checksumText, assetName, allowBareDigest = false) {
  const lines = (checksumText ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  for (const line of lines) {
    const match = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (match) {
      const digest = match[1].toLowerCase();
      const listedName = path.posix.basename(match[2].trim().replace(/\\/g, '/'));
      if (listedName === assetName) {
        return digest;
      }
      continue;
    }

    if (allowBareDigest && lines.length === 1 && SHA256_HEX_RE.test(line)) {
      return line.toLowerCase();
    }
  }

  throw new Error(`Unable to find matching SHA-256 checksum entry for "${assetName}".`);
}

/**
 * 对二进制载荷执行严格的本地 SHA-256 + Ed25519 离线公钥双重校验。
 *
 * @param {Buffer} payloadBytes
 * @param {string} expectedSha256Hex
 * @param {string} signatureBase64
 * @param {string} publicKeyInput
 */
export function verifyPayloadIntegrity(payloadBytes, expectedSha256Hex, signatureBase64, publicKeyInput) {
  const cleanHex = (expectedSha256Hex ?? '').trim().toLowerCase();
  if (!SHA256_HEX_RE.test(cleanHex)) {
    throw new Error(`Invalid expected SHA-256 hex digest: "${expectedSha256Hex ?? ''}".`);
  }

  const expectedDigest = Buffer.from(cleanHex, 'hex');
  const actualDigest = crypto.createHash('sha256').update(payloadBytes).digest();
  if (!crypto.timingSafeEqual(actualDigest, expectedDigest)) {
    throw new Error(
      `SHA-256 checksum mismatch for VerdorDaemon sidecar: expected ${cleanHex}, got ${actualDigest.toString('hex')}.`,
    );
  }

  const cleanSig = (signatureBase64 ?? '').trim().replace(/\s+/g, '');
  if (!cleanSig) {
    throw new Error('Missing required Ed25519 signature for VerdorDaemon sidecar.');
  }
  if (!/^[A-Za-z0-9+/]+=*$/.test(cleanSig)) {
    throw new Error('Malformed base64 encoding in Ed25519 signature.');
  }

  const sigBytes = Buffer.from(cleanSig, 'base64');
  if (sigBytes.length !== 64) {
    throw new Error(`Invalid Ed25519 signature length: expected 64 bytes, got ${sigBytes.length}.`);
  }

  const publicKey = parseEd25519PublicKey(publicKeyInput);
  const verified = crypto.verify(null, payloadBytes, publicKey, sigBytes);
  if (!verified) {
    throw new Error('Ed25519 signature verification failed for VerdorDaemon sidecar.');
  }
}

/**
 * 通过 fetch 下载内容并强制实施响应体体积上限保护。
 *
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @param {number} maxBytes
 */
async function fetchBufferWithLimit(url, fetchImpl, maxBytes) {
  const response = await fetchImpl(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'VerdorDesktop-Sidecar-Builder/1.0',
    },
  });

  if (!response.ok) {
    return { ok: false, status: response.status, buffer: Buffer.alloc(0) };
  }

  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Response from ${url} exceeds safety size budget (${contentLength} > ${maxBytes} bytes).`);
  }

  if (!response.body) {
    const arrBuf = await response.arrayBuffer();
    if (arrBuf.byteLength > maxBytes) {
      throw new Error(`Response from ${url} exceeds safety size budget (${arrBuf.byteLength} > ${maxBytes} bytes).`);
    }
    return { ok: true, status: response.status, buffer: Buffer.from(arrBuf) };
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Response from ${url} exceeds safety size budget (${total} > ${maxBytes} bytes).`);
    }
    chunks.push(buf);
  }

  return { ok: true, status: response.status, buffer: Buffer.concat(chunks, total) };
}

/**
 * 校验并原子落盘已验证的 Sidecar 二进制文件。
 *
 * @param {string} outDir
 * @param {string} outFile
 * @param {Buffer} payloadBytes
 * @param {'darwin' | 'linux' | 'windows'} targetOs
 * @returns {fs.Stats}
 */
function writeVerifiedSidecarAtomically(outDir, outFile, payloadBytes, targetOs) {
  fs.mkdirSync(outDir, { recursive: true });
  const dirStat = fs.lstatSync(outDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Sidecar output directory must be a real directory (not symlink): ${outDir}`);
  }

  const tmpFile = path.join(
    outDir,
    `.${path.basename(outFile)}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );
  try {
    fs.writeFileSync(tmpFile, payloadBytes, {
      mode: targetOs === 'windows' ? 0o644 : 0o755,
    });
    if (targetOs !== 'windows') {
      fs.chmodSync(tmpFile, 0o755);
    }
    fs.renameSync(tmpFile, outFile);
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.rmSync(tmpFile, { force: true });
    }
  }

  const stat = fs.lstatSync(outFile);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Bundled VerdorDaemon output must be a regular file: ${outFile}`);
  }
  if (targetOs !== 'windows') {
    fs.chmodSync(outFile, 0o755);
  }
  return stat;
}

/**
 * 从 `VerdorDaemon` Release 下载裸二进制、`.sha256`（或 `checksums.txt`）与 `.sig`，强制验签后落盘。
 *
 * @param {ReturnType<typeof resolveDaemonSidecarPlan>} plan
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {Pick<Console, 'log'>} [options.logger]
 */
async function prepareFromSignedRelease(plan, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const logger = options.logger ?? console;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch API is unavailable; Node.js >= 20 is required.');
  }

  const binaryUrl = `${plan.releaseBaseUrl}/${plan.assetName}`;
  const sha256Url = `${plan.releaseBaseUrl}/${plan.assetName}.sha256`;
  const checksumsUrl = `${plan.releaseBaseUrl}/checksums.txt`;
  const sigUrl = `${plan.releaseBaseUrl}/${plan.assetName}.sig`;

  logger.log(
    `[verdor-desktop] Downloading signed VerdorDaemon v${plan.version} (${plan.targetOs}/${plan.targetArch}) from ${binaryUrl}`,
  );

  const binaryRes = await fetchBufferWithLimit(binaryUrl, fetchImpl, DEFAULT_MAX_BINARY_BYTES);
  if (!binaryRes.ok) {
    throw new Error(`Failed to download VerdorDaemon binary (${binaryUrl}): HTTP ${binaryRes.status}`);
  }
  if (binaryRes.buffer.length === 0) {
    throw new Error(`Downloaded VerdorDaemon binary is empty (${binaryUrl}).`);
  }

  let checksumText = '';
  let allowBareDigest = false;
  const shaRes = await fetchBufferWithLimit(sha256Url, fetchImpl, DEFAULT_MAX_META_BYTES);
  if (shaRes.ok) {
    checksumText = shaRes.buffer.toString('utf8');
    allowBareDigest = true;
  } else if (shaRes.status === 404) {
    const manifestRes = await fetchBufferWithLimit(checksumsUrl, fetchImpl, DEFAULT_MAX_META_BYTES);
    if (!manifestRes.ok) {
      throw new Error(
        `Failed to download SHA-256 checksum (${sha256Url}: HTTP ${shaRes.status}; ${checksumsUrl}: HTTP ${manifestRes.status}).`,
      );
    }
    checksumText = manifestRes.buffer.toString('utf8');
  } else {
    throw new Error(`Failed to download SHA-256 file (${sha256Url}): HTTP ${shaRes.status}`);
  }

  const sigRes = await fetchBufferWithLimit(sigUrl, fetchImpl, DEFAULT_MAX_META_BYTES);
  if (!sigRes.ok) {
    throw new Error(
      `Failed to download required Ed25519 signature (${sigUrl}): HTTP ${sigRes.status}. Refusing to skip verification.`,
    );
  }

  const expectedSha256 = parseChecksumForAsset(checksumText, plan.assetName, allowBareDigest);
  const signatureBase64 = sigRes.buffer.toString('utf8');
  verifyPayloadIntegrity(binaryRes.buffer, expectedSha256, signatureBase64, plan.publicKeyBase64);

  const stat = writeVerifiedSidecarAtomically(plan.outDir, plan.outFile, binaryRes.buffer, plan.targetOs);
  logger.log(
    `[verdor-desktop] Verified (SHA-256 + Ed25519) and staged VerdorDaemon sidecar (${stat.size} bytes) -> ${plan.outFile}`,
  );

  return {
    mode: 'release',
    outFile: plan.outFile,
    size: stat.size,
    version: plan.version,
    assetName: plan.assetName,
    sha256: expectedSha256,
    verifiedEd25519: true,
  };
}

/**
 * 源码编译回退路径：在同级 `../VerdorDaemon` 仓执行 `CGO_ENABLED=0 go build`。
 *
 * @param {ReturnType<typeof resolveDaemonSidecarPlan>} plan
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof execFileSync} [options.execFileSyncImpl]
 * @param {Pick<Console, 'log'>} [options.logger]
 */
function prepareFromSourceBuild(plan, options = {}) {
  const env = options.env ?? process.env;
  const execImpl = options.execFileSyncImpl ?? execFileSync;
  const logger = options.logger ?? console;

  const goModFile = path.join(plan.daemonRoot, 'go.mod');
  if (!fs.existsSync(goModFile)) {
    throw new Error(`Unable to locate sibling VerdorDaemon repository at ${plan.daemonRoot}`);
  }

  fs.mkdirSync(plan.outDir, { recursive: true });
  const dirStat = fs.lstatSync(plan.outDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Sidecar output directory must be a real directory (not symlink): ${plan.outDir}`);
  }

  const tmpFile = path.join(
    plan.outDir,
    `.${path.basename(plan.outFile)}.build-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );

  logger.log(
    `[verdor-desktop] Building bundled VerdorDaemon from source (${plan.targetOs}/${plan.targetArch}) -> ${plan.outFile}`,
  );

  const ldflagsParts = ['-s', '-w'];
  if (plan.version) {
    ldflagsParts.push(`-X main.daemonVersion=${plan.version}`);
  }
  if (env.VERDOR_RELEASE_ED25519_PUBKEY_B64?.trim()) {
    ldflagsParts.push(
      `-X github.com/VerdorAI/VerdorDaemon/internal/updater.DefaultEd25519PublicKeyBase64=${env.VERDOR_RELEASE_ED25519_PUBKEY_B64.trim()}`,
    );
  }

  try {
    execImpl(
      'go',
      ['build', '-trimpath', '-ldflags', ldflagsParts.join(' '), '-o', tmpFile, './cmd/verdor'],
      {
        cwd: plan.daemonRoot,
        stdio: 'inherit',
        env: {
          ...env,
          CGO_ENABLED: '0',
          GOOS: plan.targetOs,
          GOARCH: plan.targetArch,
        },
      },
    );
    if (plan.targetOs !== 'windows') {
      fs.chmodSync(tmpFile, 0o755);
    }
    fs.renameSync(tmpFile, plan.outFile);
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.rmSync(tmpFile, { force: true });
    }
  }

  const stat = fs.lstatSync(plan.outFile);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Bundled VerdorDaemon output must be a regular file: ${plan.outFile}`);
  }
  if (plan.targetOs !== 'windows') {
    fs.chmodSync(plan.outFile, 0o755);
  }

  logger.log(`[verdor-desktop] Prepared bundled VerdorDaemon sidecar from source (${stat.size} bytes)`);

  return {
    mode: 'source',
    outFile: plan.outFile,
    size: stat.size,
    version: plan.version,
    assetName: plan.assetName,
    verifiedEd25519: false,
  };
}

/**
 * 执行完整的 Sidecar 准备工作（优先已签名 Release 裸二进制，按需回退源码编译）。
 *
 * @param {object} [options]
 */
export async function prepareDaemonSidecar(options = {}) {
  const plan = resolveDaemonSidecarPlan(options);
  if (plan.mode === 'source') {
    return prepareFromSourceBuild(plan, options);
  }
  return prepareFromSignedRelease(plan, options);
}

/**
 * 判断当前模块是否作为 CLI 入口直接被 `node` 执行。
 *
 * @returns {boolean}
 */
export function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(__filename);
  }
}

if (isDirectExecution()) {
  prepareDaemonSidecar().catch((err) => {
    console.error(`[verdor-desktop] Failed to prepare VerdorDaemon sidecar: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

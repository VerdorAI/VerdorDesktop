/**
 * `[Script]` 在 CI `publish` 阶段集中合成多架构 `electron-updater` 清单（`design/0060`）。
 *
 * @remarks
 * 强校验 6 架构更新主包全齐后，生成 4 份多架构清单（`latest-mac.yml`、`latest.yml`、
 * `latest-linux.yml`、`latest-linux-arm64.yml`），并对 `.AppImage` 尾部 4 字节 UInt32BE
 * 内嵌 blockmap 长度执行 `inflateRawSync` JSON 校验；若提供 Ed25519 私钥，同步签发 `.sha256` / `.sig`。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

/**
 * 从 `.AppImage` 文件尾 4 字节 UInt32BE 读取精确内嵌 `blockMapSize`，
 * 并对 `[size - 4 - blockMapSize, size - 4]` 执行 `inflateRawSync` + JSON 合法性校验。
 */
export function extractAppImageBlockMapSize(filePath) {
  const stat = fs.statSync(filePath);
  if (stat.size < 8) {
    throw new Error(`AppImage file too small to contain embedded blockmap: ${filePath}`);
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const tail = Buffer.alloc(4);
    fs.readSync(fd, tail, 0, 4, stat.size - 4);
    const blockMapSize = tail.readUInt32BE(0);
    if (blockMapSize <= 0 || blockMapSize >= stat.size - 4 || blockMapSize > 64 * 1024 * 1024) {
      throw new Error(
        `Invalid embedded blockMapSize (${blockMapSize}) in AppImage: ${path.basename(filePath)}`,
      );
    }
    const compressed = Buffer.alloc(blockMapSize);
    fs.readSync(fd, compressed, 0, blockMapSize, stat.size - 4 - blockMapSize);
    let inflated;
    try {
      inflated = zlib.inflateRawSync(compressed);
    } catch (err) {
      throw new Error(
        `Failed to inflate embedded AppImage blockmap (${path.basename(filePath)}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(inflated.toString('utf8'));
    } catch (err) {
      throw new Error(
        `Embedded AppImage blockmap is not valid JSON (${path.basename(filePath)}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.files)) {
      throw new Error(
        `Embedded AppImage blockmap missing required "files" array: ${path.basename(filePath)}`,
      );
    }
    return blockMapSize;
  } finally {
    fs.closeSync(fd);
  }
}

function hashFile(filePath) {
  const bytes = fs.readFileSync(filePath);
  return {
    size: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    sha512: crypto.createHash('sha512').update(bytes).digest('base64'),
  };
}

function renderElectronManifestYaml(version, releaseDate, entries) {
  const primary = entries[0];
  const lines = [`version: ${version}`, `files:`];
  for (const entry of entries) {
    lines.push(`  - url: ${entry.filename}`);
    lines.push(`    sha512: ${entry.sha512}`);
    lines.push(`    size: ${entry.size}`);
    if (typeof entry.blockMapSize === 'number') {
      lines.push(`    blockMapSize: ${entry.blockMapSize}`);
    }
  }
  lines.push(`path: ${primary.filename}`);
  lines.push(`sha512: ${primary.sha512}`);
  lines.push(`releaseDate: '${releaseDate}'`);
  return `${lines.join('\n')}\n`;
}

/**
 * 扫描 `inputDir`、强制校验 6 架构更新包全齐，合成 4 份多架构 `latest*.yml` 并按需签发 `.sha256`/`.sig`。
 */
export function generateUpdaterManifests(options = {}) {
  const inputDir = path.resolve(options.inputDir ?? 'collected');
  const version = String(options.version ?? '').trim().replace(/^v/i, '');
  if (!version) {
    throw new Error('Missing release version for updater manifest synthesis.');
  }
  const releaseDate = options.releaseDate ?? new Date().toISOString();
  const privateKeyPem = String(
    options.privateKeyPem ?? process.env.VERDOR_RELEASE_ED25519_PRIVATE_KEY ?? '',
  ).trim();
  const privKey = privateKeyPem ? crypto.createPrivateKey(privateKeyPem) : null;

  const resolveAsset = (candidates) => {
    for (const filename of candidates) {
      const full = path.join(inputDir, filename);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return filename;
      }
    }
    return null;
  };

  // electron-builder 在 Linux AppImage 上将 x64 自动规范为 x86_64（兼容 x86_64 与 x64 两种命名）
  const requiredAssetCandidates = {
    macArm64: [`Verdor-${version}-mac-arm64.zip`],
    macX64: [`Verdor-${version}-mac-x64.zip`],
    winX64: [`Verdor-Setup-${version}-win-x64.exe`],
    winArm64: [`Verdor-Setup-${version}-win-arm64.exe`],
    linuxX64: [`Verdor-${version}-linux-x86_64.AppImage`, `Verdor-${version}-linux-x64.AppImage`],
    linuxArm64: [`Verdor-${version}-linux-arm64.AppImage`],
  };

  const resolvedAssets = {};
  const missing = [];
  for (const [key, candidates] of Object.entries(requiredAssetCandidates)) {
    const matched = resolveAsset(candidates);
    if (!matched) {
      missing.push(candidates[0]);
    } else {
      resolvedAssets[key] = matched;
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Incomplete 6-arch release matrix: missing required update assets: ${missing.join(', ')}`,
    );
  }

  const statAsset = (filename, isAppImage = false) => {
    const full = path.join(inputDir, filename);
    const meta = hashFile(full);
    return {
      filename,
      ...meta,
      ...(isAppImage ? { blockMapSize: extractAppImageBlockMapSize(full) } : {}),
    };
  };

  const macArm64 = statAsset(resolvedAssets.macArm64);
  const macX64 = statAsset(resolvedAssets.macX64);
  const winX64 = statAsset(resolvedAssets.winX64);
  const winArm64 = statAsset(resolvedAssets.winArm64);
  const linuxX64 = statAsset(resolvedAssets.linuxX64, true);
  const linuxArm64 = statAsset(resolvedAssets.linuxArm64, true);

  const manifests = {
    'latest-mac.yml': renderElectronManifestYaml(version, releaseDate, [macArm64, macX64]),
    'latest.yml': renderElectronManifestYaml(version, releaseDate, [winX64, winArm64]),
    'latest-linux.yml': renderElectronManifestYaml(version, releaseDate, [linuxX64]),
    'latest-linux-arm64.yml': renderElectronManifestYaml(version, releaseDate, [linuxArm64]),
  };

  const writtenFiles = [];
  for (const [name, content] of Object.entries(manifests)) {
    const fullPath = path.join(inputDir, name);
    const bytes = Buffer.from(content, 'utf8');
    fs.writeFileSync(fullPath, bytes);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(`${fullPath}.sha256`, `${sha256}  ${name}\n`, 'utf8');
    if (privKey) {
      const sig = crypto.sign(null, bytes, privKey).toString('base64');
      fs.writeFileSync(`${fullPath}.sig`, `${sig}\n`, 'utf8');
    }
    writtenFiles.push(name);
  }

  return {
    version,
    releaseDate,
    manifests,
    writtenFiles,
  };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--dir=')) out.inputDir = arg.slice('--dir='.length);
    else if (arg === '--dir' && argv[i + 1]) out.inputDir = argv[++i];
    else if (arg.startsWith('--version=')) out.version = arg.slice('--version='.length);
    else if (arg === '--version' && argv[i + 1]) out.version = argv[++i];
    else if (arg.startsWith('--release-date=')) out.releaseDate = arg.slice('--release-date='.length);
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
  const result = generateUpdaterManifests(parseCliArgs(process.argv.slice(2)));
  console.log(
    `[generate-updater-manifests] Synthesized ${result.writtenFiles.join(', ')} for v${result.version}`,
  );
}

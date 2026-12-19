/**
 * `[Build]` 编译、架构校验并清单化封装 macOS 原生刘海灵动岛辅助程序 `verdor-notch-helper`（`design/0073` / `plan/0075`）。
 *
 * @remarks
 * 100% 独立于 `verdor-computer-helper` 与 `resources/bin/verdor.gz`：
 * - 仅在 macOS 构建（Swift 5.9 / macOS 14+，零第三方 SPM 依赖、零敏感系统权限）；
 * - 按单架构（`arm64` / `x64`）编译产出至 `resources/notch-helper/mac-<arch>/verdor-notch-helper`；
 * - 强校验 64 位单架构 Mach-O 魔数与 CPU 类型，并原子写入 `resources/notch-helper/notch-helper-manifest.json`。
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyBinaryArchitecture } from './build-computer-helper.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_ROOT = path.resolve(__dirname, '..');

export const NOTCH_HELPER_PROTOCOL_VERSION = 1;
export const NOTCH_HELPER_VERSION = '0.1.0';

export function normalizeNotchArch(archInput) {
  const aRaw = String(archInput ?? process.arch).trim().toLowerCase();
  if (aRaw === 'arm64' || aRaw === 'aarch64') return 'arm64';
  if (aRaw === 'x64' || aRaw === 'amd64' || aRaw === 'x86_64') return 'x64';
  throw new Error(`Unsupported macOS notch helper arch: ${archInput}`);
}

export function computeFileSha256(filePath) {
  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { sha256, size: buf.byteLength };
}

export function verifyPackagedNotchHelperAgainstManifest({ helperPath, manifestPath, arch }) {
  const normalizedArch = normalizeNotchArch(arch);
  const targetKey = `mac-${normalizedArch}`;

  let binStat;
  try {
    binStat = fs.lstatSync(helperPath);
  } catch {
    throw new Error(`Missing packaged notch helper binary: ${helperPath}`);
  }
  if (binStat.isSymbolicLink() || !binStat.isFile()) {
    throw new Error(`Refusing symlink or non-regular notch helper binary: ${helperPath}`);
  }

  verifyBinaryArchitecture(helperPath, 'mac', normalizedArch);

  let manifestStat;
  try {
    manifestStat = fs.lstatSync(manifestPath);
  } catch {
    throw new Error(`Missing notch helper manifest: ${manifestPath}`);
  }
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    throw new Error(`Refusing symlink or non-regular notch helper manifest: ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const expected = manifest?.targets?.[targetKey]?.sha256?.trim().toLowerCase();
  if (!expected) {
    throw new Error(`Notch helper manifest missing entry for ${targetKey}`);
  }
  const { sha256, size } = computeFileSha256(helperPath);
  if (sha256 !== expected) {
    throw new Error(
      `Notch helper SHA-256 mismatch for ${targetKey}: expected ${expected}, got ${sha256}`,
    );
  }
  return { targetKey, sha256, size };
}

function writeManifestAtomically(manifestPath, manifestObj) {
  const tmpPath = `${manifestPath}.tmp-${process.pid}`;
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(tmpPath, `${JSON.stringify(manifestObj, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, manifestPath);
}

export function buildMacNotchHelper({ arch = process.arch, desktopRoot = DESKTOP_ROOT } = {}) {
  if (process.platform !== 'darwin') {
    throw new Error('verdor-notch-helper can only be built on macOS');
  }
  const normalizedArch = normalizeNotchArch(arch);
  const swiftArch = normalizedArch === 'arm64' ? 'arm64' : 'x86_64';
  const targetKey = `mac-${normalizedArch}`;
  const pkgDir = path.join(desktopRoot, 'native', 'notch-helper', 'macos');
  const buildDir = path.join(pkgDir, '.build', `release-${swiftArch}`);
  const outDir = path.join(desktopRoot, 'resources', 'notch-helper', targetKey);
  const outBin = path.join(outDir, 'verdor-notch-helper');
  const manifestPath = path.join(
    desktopRoot,
    'resources',
    'notch-helper',
    'notch-helper-manifest.json',
  );

  console.log(`[build-notch-helper] Building verdor-notch-helper (${targetKey}) via SwiftPM...`);
  execFileSync(
    'swift',
    [
      'build',
      '-c',
      'release',
      '--arch',
      swiftArch,
      '--scratch-path',
      buildDir,
      '--package-path',
      pkgDir,
    ],
    { stdio: 'inherit' },
  );

  const binDir = execFileSync(
    'swift',
    [
      'build',
      '-c',
      'release',
      '--arch',
      swiftArch,
      '--scratch-path',
      buildDir,
      '--package-path',
      pkgDir,
      '--show-bin-path',
    ],
    { encoding: 'utf8' },
  ).trim();

  const builtBin = path.join(binDir, 'verdor-notch-helper');
  if (!fs.existsSync(builtBin)) {
    throw new Error(`Built notch helper binary not found at ${builtBin}`);
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(builtBin, outBin);
  fs.chmodSync(outBin, 0o755);

  verifyBinaryArchitecture(outBin, 'mac', normalizedArch);
  const { sha256, size } = computeFileSha256(outBin);

  let manifest = {
    protocolVersion: NOTCH_HELPER_PROTOCOL_VERSION,
    helperVersion: NOTCH_HELPER_VERSION,
    updatedAt: new Date().toISOString(),
    targets: {},
  };
  if (fs.existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (prev && typeof prev === 'object' && prev.targets && typeof prev.targets === 'object') {
        manifest = { ...prev, updatedAt: new Date().toISOString() };
      }
    } catch {
      // 清单损坏时重建
    }
  }
  manifest.targets[targetKey] = {
    relativePath: `${targetKey}/verdor-notch-helper`,
    sha256,
    size,
  };
  writeManifestAtomically(manifestPath, manifest);

  console.log(
    `[build-notch-helper] Ready ${targetKey} -> ${outBin} (${size} bytes, sha256=${sha256.slice(0, 12)}...)`,
  );
  return { targetKey, outBin, manifestPath, sha256, size };
}

function parseCliArgs(argv) {
  let arch = process.arch;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--arch' && argv[i + 1]) {
      arch = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--arch=')) {
      arch = arg.slice('--arch='.length);
    }
  }
  return { arch };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { arch } = parseCliArgs(process.argv.slice(2));
  buildMacNotchHelper({ arch });
}

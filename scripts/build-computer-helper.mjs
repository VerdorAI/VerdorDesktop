/**
 * `[Build]` 编译、架构校验并清单化封装三端 Computer Use 原生辅助程序（`design/0062` / `plan/0066`）。
 *
 * @remarks
 * 100% 独立于 `resources/bin/verdor.gz` 与 `bundled-daemon.json`（由 `prepare-daemon-sidecar.mjs` 管理）：
 * - macOS：通过 SwiftPM 分别编译 `arm64` / `x64`（macOS 14+），产出 `resources/computer-helper/mac-<arch>/verdor-computer-helper`；
 * - Windows：通过 CMake + MSVC 静态 CRT 编译 `x64` / `ARM64`，产出 `resources/computer-helper/win-<arch>/verdor-computer-helper.exe`；
 * - Linux：编译 C++17 `libatspi` 客户端（零 `xdotool`），核验 `ldd` 动态库与 `objdump -T` glibc 符号上限（`<= GLIBC_2.36` Debian 12 基线），
 *   产出 `resources/computer-helper/linux-<arch>/verdor-computer-helper`；
 * - 全平台强制校验 Mach-O / PE / ELF 魔数与目标架构，写入独立清单 `resources/computer-helper/computer-helper-manifest.json`。
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_ROOT = path.resolve(__dirname, '..');

export const HELPER_PROTOCOL_VERSION = 1;
export const HELPER_VERSION = '0.1.0';
export const DEBIAN12_MAX_GLIBC = { major: 2, minor: 36 };

export function normalizeTarget(platformInput, archInput) {
  const pRaw = String(platformInput ?? '').trim().toLowerCase();
  const aRaw = String(archInput ?? '').trim().toLowerCase();

  let platform;
  if (pRaw === 'mac' || pRaw === 'darwin' || pRaw === 'macos') {
    platform = 'mac';
  } else if (pRaw === 'win' || pRaw === 'win32' || pRaw === 'windows') {
    platform = 'win';
  } else if (pRaw === 'linux') {
    platform = 'linux';
  } else {
    throw new Error(`Unsupported Computer Use helper platform: ${platformInput}`);
  }

  let arch;
  if (aRaw === 'arm64' || aRaw === 'aarch64') {
    arch = 'arm64';
  } else if (aRaw === 'x64' || aRaw === 'amd64' || aRaw === 'x86_64') {
    arch = 'x64';
  } else {
    throw new Error(`Unsupported Computer Use helper arch: ${archInput}`);
  }

  const targetKey = `${platform}-${arch}`;
  const binaryName = platform === 'win' ? 'verdor-computer-helper.exe' : 'verdor-computer-helper';
  const format = platform === 'mac' ? 'macho' : platform === 'win' ? 'pe' : 'elf';

  return {
    platform,
    arch,
    targetKey,
    binaryName,
    relativePath: `${targetKey}/${binaryName}`,
    format,
  };
}

/**
 * 校验原生二进制魔数与精确目标架构（支持传入文件路径或 Buffer）。
 */
export function verifyBinaryArchitecture(fileOrBytes, platformInput, archInput) {
  const target = normalizeTarget(platformInput, archInput);
  const buf = Buffer.isBuffer(fileOrBytes) ? fileOrBytes : fs.readFileSync(fileOrBytes);

  if (target.format === 'macho') {
    if (buf.length < 32) {
      throw new Error(`Mach-O binary too small (${buf.length} bytes)`);
    }
    const magicLE = buf.readUInt32LE(0);
    // Reject universal/fat headers (0xcafebabe BE = 0xbebafeca LE) so each slice is single-arch verified
    if (magicLE === 0xbebafeca || magicLE === 0xcafebabe) {
      throw new Error('Expected single-arch Mach-O binary, found universal/fat binary');
    }
    if (magicLE !== 0xfeedfacf) {
      throw new Error(`Invalid Mach-O 64-bit magic: 0x${magicLE.toString(16)}`);
    }
    const cpuType = buf.readUInt32LE(4);
    const expectedCpu = target.arch === 'arm64' ? 0x0100000c : 0x01000007;
    if (cpuType !== expectedCpu) {
      throw new Error(
        `Mach-O CPU mismatch for ${target.targetKey}: expected 0x${expectedCpu.toString(16)}, got 0x${cpuType.toString(16)}`,
      );
    }
    return { format: 'macho', arch: target.arch, cpuType };
  }

  if (target.format === 'pe') {
    if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) {
      throw new Error('Invalid PE binary: missing MZ header');
    }
    const peOffset = buf.readUInt32LE(0x3c);
    if (peOffset + 6 > buf.length) {
      throw new Error('Invalid PE binary: e_lfanew out of bounds');
    }
    if (
      buf[peOffset] !== 0x50 ||
      buf[peOffset + 1] !== 0x45 ||
      buf[peOffset + 2] !== 0x00 ||
      buf[peOffset + 3] !== 0x00
    ) {
      throw new Error('Invalid PE binary: missing PE\\0\\0 signature');
    }
    const machine = buf.readUInt16LE(peOffset + 4);
    const expectedMachine = target.arch === 'arm64' ? 0xaa64 : 0x8664;
    if (machine !== expectedMachine) {
      throw new Error(
        `PE machine mismatch for ${target.targetKey}: expected 0x${expectedMachine.toString(16)}, got 0x${machine.toString(16)}`,
      );
    }
    return { format: 'pe', arch: target.arch, machine };
  }

  // ELF
  if (buf.length < 24) {
    throw new Error(`ELF binary too small (${buf.length} bytes)`);
  }
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    throw new Error('Invalid ELF binary: missing \\x7fELF magic');
  }
  if (buf[4] !== 2 || buf[5] !== 1) {
    throw new Error(`Unsupported ELF class/endianness (EI_CLASS=${buf[4]}, EI_DATA=${buf[5]})`);
  }
  const eMachine = buf.readUInt16LE(18);
  const expectedMachine = target.arch === 'arm64' ? 0x00b7 : 0x003e;
  if (eMachine !== expectedMachine) {
    throw new Error(
      `ELF e_machine mismatch for ${target.targetKey}: expected 0x${expectedMachine.toString(16)}, got 0x${eMachine.toString(16)}`,
    );
  }
  return { format: 'elf', arch: target.arch, eMachine };
}

export function parseMaxGlibcVersion(objdumpText) {
  const regex = /GLIBC_(\d+)\.(\d+)(?:\.(\d+))?/g;
  let maxMajor = 0;
  let maxMinor = 0;
  let match;
  while ((match = regex.exec(String(objdumpText ?? ''))) !== null) {
    const major = Number.parseInt(match[1], 10);
    const minor = Number.parseInt(match[2], 10);
    if (major > maxMajor || (major === maxMajor && minor > maxMinor)) {
      maxMajor = major;
      maxMinor = minor;
    }
  }
  return { major: maxMajor, minor: maxMinor };
}

export function assertLinuxLddAndGlibc(lddText, objdumpText, maxGlibc = DEBIAN12_MAX_GLIBC) {
  const lddStr = String(lddText ?? '');
  for (const line of lddStr.split(/\r?\n/)) {
    if (/not found/i.test(line)) {
      throw new Error(`Linux helper missing dynamic library dependency: ${line.trim()}`);
    }
    if (/libxdo/i.test(line)) {
      throw new Error(`Linux helper must not link libxdo/xdotool: ${line.trim()}`);
    }
  }
  const maxFound = parseMaxGlibcVersion(objdumpText);
  if (
    maxFound.major > maxGlibc.major ||
    (maxFound.major === maxGlibc.major && maxFound.minor > maxGlibc.minor)
  ) {
    throw new Error(
      `Linux helper requires GLIBC_${maxFound.major}.${maxFound.minor}, exceeding Debian 12 baseline GLIBC_${maxGlibc.major}.${maxGlibc.minor}`,
    );
  }
  return maxFound;
}

export function computeFileSha256(filePath) {
  const bytes = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
  };
}

export function writeComputerHelperManifest(outputDir, targetEntry, options = {}) {
  const manifestPath = path.join(outputDir, 'computer-helper-manifest.json');
  let existing = {};
  if (fs.existsSync(manifestPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      existing = {};
    }
  }

  const prevTargets = existing && typeof existing.targets === 'object' && existing.targets !== null ? existing.targets : {};
  const nextManifest = {
    schemaVersion: 1,
    protocolVersion: HELPER_PROTOCOL_VERSION,
    helperVersion: HELPER_VERSION,
    updatedAt: options.builtAt ?? new Date().toISOString(),
    targets: {
      ...prevTargets,
      [targetEntry.targetKey]: targetEntry,
    },
  };

  const tmpPath = path.join(outputDir, `.computer-helper-manifest.json.tmp-${process.pid}`);
  fs.writeFileSync(tmpPath, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, manifestPath);
  return { manifestPath, manifest: nextManifest };
}

export function verifyPackagedHelperAgainstManifest({ helperPath, manifestPath, platform, arch }) {
  const target = normalizeTarget(platform, arch);

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing Computer Use helper manifest: ${manifestPath}`);
  }
  const manifestStat = fs.lstatSync(manifestPath);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    throw new Error(`Invalid Computer Use helper manifest file: ${manifestPath}`);
  }

  if (!fs.existsSync(helperPath)) {
    throw new Error(`Missing packaged Computer Use helper binary: ${helperPath}`);
  }
  const helperStat = fs.lstatSync(helperPath);
  if (helperStat.isSymbolicLink() || !helperStat.isFile()) {
    throw new Error(`Packaged Computer Use helper must be a regular non-symlink file: ${helperPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entry = manifest?.targets?.[target.targetKey];
  if (!entry || typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
    throw new Error(`computer-helper-manifest.json missing valid entry for ${target.targetKey}`);
  }

  const archInfo = verifyBinaryArchitecture(helperPath, target.platform, target.arch);
  const actual = computeFileSha256(helperPath);
  const expectedBuf = Buffer.from(entry.sha256.toLowerCase(), 'hex');
  const actualBuf = Buffer.from(actual.sha256.toLowerCase(), 'hex');
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new Error(
      `Computer Use helper SHA-256 mismatch for ${target.targetKey}: expected ${entry.sha256}, got ${actual.sha256}`,
    );
  }

  return {
    targetKey: target.targetKey,
    archInfo,
    sha256: actual.sha256,
    size: actual.size,
  };
}

function installBinaryAtomically(srcPath, destPath, executable = true) {
  const resolvedSrc = path.resolve(srcPath);
  const resolvedDest = path.resolve(destPath);
  if (resolvedSrc === resolvedDest) {
    if (executable) fs.chmodSync(resolvedDest, 0o755);
    return;
  }
  const tmpPath = `${resolvedDest}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.copyFileSync(resolvedSrc, tmpPath);
    if (executable) fs.chmodSync(tmpPath, 0o755);
    // 原子 rename 分配全新 inode，避免 Apple Silicon 原地覆写导致内核 vnode cs_blob 缓存失效触发 SIGKILL (137)
    fs.renameSync(tmpPath, resolvedDest);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // 忽略清理失败
    }
    throw err;
  }
}

function buildMacHelper(target, outBinPath, logger) {
  const packageDir = path.join(DESKTOP_ROOT, 'native', 'computer-helper', 'macos');
  const swiftArch = target.arch === 'arm64' ? 'arm64' : 'x86_64';
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), `verdor-swift-${target.arch}-`));

  try {
    logger.log?.(`[build-computer-helper] Building macOS Swift helper (${swiftArch})...`);
    execFileSync('swift', ['build', '-c', 'release', '--arch', swiftArch, '--scratch-path', scratchDir], {
      cwd: packageDir,
      stdio: 'inherit',
    });

    const binDir = execFileSync(
      'swift',
      ['build', '-c', 'release', '--arch', swiftArch, '--scratch-path', scratchDir, '--show-bin-path'],
      {
        cwd: packageDir,
        encoding: 'utf8',
      },
    ).trim();

    const candidates = [
      path.join(binDir, 'verdor-computer-helper'),
      path.join(scratchDir, 'release', 'verdor-computer-helper'),
    ];
    const builtBin = candidates.find((candidate) => fs.existsSync(candidate));
    if (!builtBin) {
      throw new Error(
        `Swift build succeeded but binary missing; checked: ${candidates.join(', ')}`,
      );
    }
    installBinaryAtomically(builtBin, outBinPath, true);
  } finally {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
}

function buildWindowsHelper(target, outBinPath, logger) {
  const srcDir = path.join(DESKTOP_ROOT, 'native', 'computer-helper', 'windows');
  const cmakeArch = target.arch === 'arm64' ? 'ARM64' : 'x64';
  const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), `verdor-win-${target.arch}-`));

  try {
    logger.log?.(`[build-computer-helper] Configuring & building Windows helper (${cmakeArch})...`);
    execFileSync('cmake', ['-S', srcDir, '-B', buildDir, '-A', cmakeArch], {
      cwd: DESKTOP_ROOT,
      stdio: 'inherit',
    });
    execFileSync('cmake', ['--build', buildDir, '--config', 'Release'], {
      cwd: DESKTOP_ROOT,
      stdio: 'inherit',
    });

    const candidates = [
      path.join(buildDir, 'Release', 'verdor-computer-helper.exe'),
      path.join(buildDir, 'verdor-computer-helper.exe'),
    ];
    const builtBin = candidates.find((p) => fs.existsSync(p));
    if (!builtBin) {
      throw new Error(`Windows CMake build did not produce verdor-computer-helper.exe in ${buildDir}`);
    }
    installBinaryAtomically(builtBin, outBinPath, false);
  } finally {
    fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

function buildLinuxHelper(target, outBinPath, options, logger) {
  if (options.prebuilt) {
    const prebuiltPath = path.resolve(options.prebuilt);
    if (!fs.existsSync(prebuiltPath)) {
      throw new Error(`Prebuilt Linux helper not found: ${prebuiltPath}`);
    }
    installBinaryAtomically(prebuiltPath, outBinPath, true);
  } else {
    const srcDir = path.join(DESKTOP_ROOT, 'native', 'computer-helper', 'linux');
    const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), `verdor-linux-${target.arch}-`));
    try {
      logger.log?.(`[build-computer-helper] Building Linux AT-SPI helper (${target.arch})...`);
      execFileSync('cmake', ['-S', srcDir, '-B', buildDir, '-DCMAKE_BUILD_TYPE=Release'], {
        cwd: DESKTOP_ROOT,
        stdio: 'inherit',
      });
      execFileSync('cmake', ['--build', buildDir, '--parallel'], {
        cwd: DESKTOP_ROOT,
        stdio: 'inherit',
      });
      const builtBin = path.join(buildDir, 'verdor-computer-helper');
      if (!fs.existsSync(builtBin)) {
        throw new Error(`Linux CMake build did not produce verdor-computer-helper in ${buildDir}`);
      }
      installBinaryAtomically(builtBin, outBinPath, true);
    } finally {
      fs.rmSync(buildDir, { recursive: true, force: true });
    }
  }

  if (!options.skipLinuxAbiCheck) {
    const objdumpDyn = execFileSync('objdump', ['-p', outBinPath], { encoding: 'utf8' });
    if (/libxdo/i.test(objdumpDyn)) {
      throw new Error('Linux helper must not link libxdo/xdotool');
    }
    const objdumpOut = execFileSync('objdump', ['-T', outBinPath], { encoding: 'utf8' });
    const lddOut = options.skipHostLdd
      ? ''
      : execFileSync('ldd', [outBinPath], { encoding: 'utf8' });
    const maxGlibc = assertLinuxLddAndGlibc(lddOut, objdumpOut);
    logger.log?.(
      `[build-computer-helper] Linux ABI verified: max GLIBC_${maxGlibc.major}.${maxGlibc.minor}`,
    );
  }
}

export async function buildComputerHelper(options = {}) {
  const logger = options.logger ?? console;
  const target = normalizeTarget(options.platform ?? process.platform, options.arch ?? process.arch);
  const outputDir = path.resolve(options.outputDir ?? path.join(DESKTOP_ROOT, 'resources', 'computer-helper'));
  const targetDir = path.join(outputDir, target.targetKey);
  const outBinPath = path.join(targetDir, target.binaryName);

  fs.mkdirSync(targetDir, { recursive: true });

  if (options.prebuilt && target.platform !== 'linux') {
    installBinaryAtomically(path.resolve(options.prebuilt), outBinPath, target.platform !== 'win');
  } else if (target.platform === 'mac') {
    buildMacHelper(target, outBinPath, logger);
  } else if (target.platform === 'win') {
    buildWindowsHelper(target, outBinPath, logger);
  } else {
    buildLinuxHelper(target, outBinPath, options, logger);
  }

  const archInfo = verifyBinaryArchitecture(outBinPath, target.platform, target.arch);
  const { sha256, size } = computeFileSha256(outBinPath);
  const builtAt = options.builtAt ?? new Date().toISOString();

  const targetEntry = {
    platform: target.platform,
    arch: target.arch,
    targetKey: target.targetKey,
    relativePath: target.relativePath,
    binaryName: target.binaryName,
    format: archInfo.format,
    sha256,
    size,
    builtAt,
  };

  const { manifestPath, manifest } = writeComputerHelperManifest(outputDir, targetEntry, { builtAt });
  logger.log?.(
    `[build-computer-helper] Built & verified ${target.relativePath} (${size} bytes, sha256=${sha256.slice(0, 12)}...)`,
  );

  return { outBinPath, manifestPath, manifest, targetEntry };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--platform=')) out.platform = arg.slice('--platform='.length);
    else if (arg === '--platform' && argv[i + 1]) out.platform = argv[++i];
    else if (arg.startsWith('--arch=')) out.arch = arg.slice('--arch='.length);
    else if (arg === '--arch' && argv[i + 1]) out.arch = argv[++i];
    else if (arg.startsWith('--output-dir=')) out.outputDir = arg.slice('--output-dir='.length);
    else if (arg === '--output-dir' && argv[i + 1]) out.outputDir = argv[++i];
    else if (arg.startsWith('--prebuilt=')) out.prebuilt = arg.slice('--prebuilt='.length);
    else if (arg === '--prebuilt' && argv[i + 1]) out.prebuilt = argv[++i];
    else if (arg === '--skip-linux-abi-check') out.skipLinuxAbiCheck = true;
    else if (arg === '--skip-host-ldd') out.skipHostLdd = true;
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
  buildComputerHelper(parseCliArgs(process.argv.slice(2))).catch((err) => {
    console.error(`[build-computer-helper] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

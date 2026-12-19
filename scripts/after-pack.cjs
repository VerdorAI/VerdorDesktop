const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * 将 `electron-builder` 传入的 `context.arch` 数值枚举或字符串规范化为 `'arm64' | 'x64'`。
 */
function resolveTargetArch(rawArch) {
  if (rawArch === 3 || rawArch === 'arm64' || rawArch === 'aarch64') return 'arm64';
  if (rawArch === 1 || rawArch === 'x64' || rawArch === 'amd64' || rawArch === 'x86_64') return 'x64';
  throw new Error(`[afterPack] Unsupported target arch for Computer Use helper: ${String(rawArch)}`);
}

/**
 * 在存在 `CSC_LINK` 商业签名上下文时，解析实际签名身份与临时钥匙串路径。
 */
async function resolveDarwinSigningContext(context) {
  const explicitName = (process.env.CSC_NAME || '').trim();
  let keychainFile;
  if (context.packager && context.packager.codeSigningInfo && context.packager.codeSigningInfo.value) {
    const info = await context.packager.codeSigningInfo.value;
    if (info && info.keychainFile) {
      keychainFile = info.keychainFile;
    }
  }
  if (explicitName) {
    return { identity: explicitName, keychainFile };
  }
  if (context.packager && context.packager.helper && typeof context.packager.helper.findSigningIdentity === 'function') {
    const opts = context.packager.platformSpecificBuildOptions || {};
    const found = await context.packager.helper.findSigningIdentity(
      false,
      false,
      opts.identity,
      keychainFile,
      opts,
    );
    if (found && (found.name || found.hash)) {
      return { identity: found.name || found.hash, keychainFile };
    }
  }
  throw new Error('[afterPack] CSC_LINK is configured, but no valid macOS codesigning identity could be resolved.');
}

/**
 * 在 macOS 签名改写辅助程序二进制后，重算包内实际 SHA-256 与体积并原子回写清单。
 */
function syncPackagedManifestDigest(manifestPath, targetKey, helperPath, computeFileSha256) {
  const { sha256, size } = computeFileSha256(helperPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest || typeof manifest !== 'object' || !manifest.targets || !manifest.targets[targetKey]) {
    throw new Error(`[afterPack] Missing target entry ${targetKey} in ${manifestPath}`);
  }
  manifest.targets[targetKey] = {
    ...manifest.targets[targetKey],
    sha256,
    size,
  };
  manifest.updatedAt = new Date().toISOString();

  const tmpPath = `${manifestPath}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, manifestPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // 忽略清理失败
    }
    throw err;
  }
  return { sha256, size };
}

/**
 * 校验并签署随包封装的 Computer Use 辅助程序，保持与 `resources/bin/verdor.gz` 完全隔离：
 *
 * 1. 全平台强校验打包输出目录中的辅助程序二进制存在、架构头匹配且 SHA-256 与
 *    `computer-helper-manifest.json` 严格一致；
 * 2. macOS 端先签内层 `Contents/Helpers/verdor-computer-helper`（有 `CSC_LINK` 时使用正式证书并启用
 *    `--options runtime`，无 `CSC_LINK` 时先 `--deep` 签内置框架再单独重签辅助程序），
 *    随后原子回写包内 `computer-helper-manifest.json` 的签后 SHA-256，再签外层 `.app` 封口并自检；
 * 3. 随包基线 Daemon 仍以 `resources/bin/verdor.gz` 只读压缩数据文件存放，不受 `codesign` 改写（`design/0060`）。
 */
exports.default = async function afterPack(context, options = {}) {
  const execFn = options.execFileSync ?? execFileSync;
  const { computeFileSha256, verifyPackagedHelperAgainstManifest } = await import(
    './build-computer-helper.mjs'
  );
  const { verifyPackagedNotchHelperAgainstManifest } = await import('./build-notch-helper.mjs');

  const platformName = context.electronPlatformName;
  const targetArch = resolveTargetArch(context.arch);
  const productFilename = context.packager.appInfo.productFilename;

  let helperPlatform;
  let helperPath;
  let manifestPath;
  let appPath;

  if (platformName === 'darwin') {
    helperPlatform = 'mac';
    appPath = path.join(context.appOutDir, `${productFilename}.app`);
    helperPath = path.join(appPath, 'Contents', 'Helpers', 'verdor-computer-helper');
    manifestPath = path.join(appPath, 'Contents', 'Resources', 'computer-helper', 'computer-helper-manifest.json');
  } else if (platformName === 'win32') {
    helperPlatform = 'win';
    helperPath = path.join(context.appOutDir, 'resources', 'computer-helper', 'verdor-computer-helper.exe');
    manifestPath = path.join(context.appOutDir, 'resources', 'computer-helper', 'computer-helper-manifest.json');
  } else if (platformName === 'linux') {
    helperPlatform = 'linux';
    helperPath = path.join(context.appOutDir, 'resources', 'computer-helper', 'verdor-computer-helper');
    manifestPath = path.join(context.appOutDir, 'resources', 'computer-helper', 'computer-helper-manifest.json');
  } else {
    throw new Error(`[afterPack] Unsupported electronPlatformName: ${platformName}`);
  }

  const verified = verifyPackagedHelperAgainstManifest({
    helperPath,
    manifestPath,
    platform: helperPlatform,
    arch: targetArch,
  });
  console.log(
    `[afterPack] Verified Computer Use helper ${verified.targetKey} (sha256=${verified.sha256.slice(0, 12)}...)`,
  );

  if (platformName !== 'darwin') {
    return;
  }

  const notchHelperPath = path.join(appPath, 'Contents', 'Helpers', 'verdor-notch-helper');
  const notchManifestPath = path.join(
    appPath,
    'Contents',
    'Resources',
    'notch-helper',
    'notch-helper-manifest.json',
  );
  const hasNotchHelper = fs.existsSync(notchHelperPath) && fs.existsSync(notchManifestPath);
  if (hasNotchHelper) {
    const verifiedNotch = verifyPackagedNotchHelperAgainstManifest({
      helperPath: notchHelperPath,
      manifestPath: notchManifestPath,
      arch: targetArch,
    });
    console.log(
      `[afterPack] Verified macOS Notch helper ${verifiedNotch.targetKey} (sha256=${verifiedNotch.sha256.slice(0, 12)}...)`,
    );
  }

  const hasCscLink = Boolean(process.env.CSC_LINK && process.env.CSC_LINK.trim() !== '');
  if (hasCscLink) {
    const { identity, keychainFile } = options.signingContext ?? (await resolveDarwinSigningContext(context));
    const keychainArgs = keychainFile ? ['--keychain', keychainFile] : [];
    console.log(`[afterPack] Signing Computer Use helper first with identity (${identity}) and hardened runtime`);
    execFn(
      'codesign',
      ['--force', '--sign', identity, '--options', 'runtime', '--timestamp', ...keychainArgs, helperPath],
      { stdio: 'inherit' },
    );
    const synced = syncPackagedManifestDigest(
      manifestPath,
      verified.targetKey,
      helperPath,
      computeFileSha256,
    );
    console.log(
      `[afterPack] Synced post-sign manifest digest for ${verified.targetKey} (sha256=${synced.sha256.slice(0, 12)}...)`,
    );
    if (hasNotchHelper) {
      console.log(`[afterPack] Signing macOS Notch helper with identity (${identity}) and hardened runtime`);
      execFn(
        'codesign',
        ['--force', '--sign', identity, '--options', 'runtime', '--timestamp', ...keychainArgs, notchHelperPath],
        { stdio: 'inherit' },
      );
      const syncedNotch = syncPackagedManifestDigest(
        notchManifestPath,
        verified.targetKey,
        notchHelperPath,
        computeFileSha256,
      );
      console.log(
        `[afterPack] Synced post-sign notch manifest digest for ${verified.targetKey} (sha256=${syncedNotch.sha256.slice(0, 12)}...)`,
      );
    }
    console.log(`[afterPack] Sealing outer macOS app bundle (${appPath})`);
    execFn(
      'codesign',
      ['--force', '--sign', identity, '--options', 'runtime', '--timestamp', ...keychainArgs, appPath],
      { stdio: 'inherit' },
    );
    verifyPackagedHelperAgainstManifest({
      helperPath,
      manifestPath,
      platform: helperPlatform,
      arch: targetArch,
    });
    if (hasNotchHelper) {
      verifyPackagedNotchHelperAgainstManifest({
        helperPath: notchHelperPath,
        manifestPath: notchManifestPath,
        arch: targetArch,
      });
    }
    return;
  }

  console.log(`[afterPack] Ad-hoc deep-signing inner macOS app components (${appPath}, no CSC_LINK configured)`);
  execFn('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });

  console.log(`[afterPack] Ad-hoc signing Computer Use helper (${helperPath})`);
  execFn('codesign', ['--force', '--sign', '-', helperPath], { stdio: 'inherit' });

  const synced = syncPackagedManifestDigest(
    manifestPath,
    verified.targetKey,
    helperPath,
    computeFileSha256,
  );
  console.log(
    `[afterPack] Synced post-sign manifest digest for ${verified.targetKey} (sha256=${synced.sha256.slice(0, 12)}...)`,
  );

  if (hasNotchHelper) {
    console.log(`[afterPack] Ad-hoc signing macOS Notch helper (${notchHelperPath})`);
    execFn('codesign', ['--force', '--sign', '-', notchHelperPath], { stdio: 'inherit' });
    const syncedNotch = syncPackagedManifestDigest(
      notchManifestPath,
      verified.targetKey,
      notchHelperPath,
      computeFileSha256,
    );
    console.log(
      `[afterPack] Synced post-sign notch manifest digest for ${verified.targetKey} (sha256=${syncedNotch.sha256.slice(0, 12)}...)`,
    );
  }

  console.log(`[afterPack] Sealing outer macOS app bundle (${appPath})`);
  execFn('codesign', ['--force', '--sign', '-', appPath], { stdio: 'inherit' });

  verifyPackagedHelperAgainstManifest({
    helperPath,
    manifestPath,
    platform: helperPlatform,
    arch: targetArch,
  });
  if (hasNotchHelper) {
    verifyPackagedNotchHelperAgainstManifest({
      helperPath: notchHelperPath,
      manifestPath: notchManifestPath,
      arch: targetArch,
    });
  }
};

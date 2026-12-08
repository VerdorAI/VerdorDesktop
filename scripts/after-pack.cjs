const { execFileSync } = require('node:child_process');
const path = require('node:path');

/**
 * 在未提供 Apple 开发者签名证书（无 CSC_LINK）时，于封装 DMG/ZIP 前为 macOS `.app`
 * 执行一次完整的 ad-hoc 深度重签名，确保应用主体、Framework 与 Info.plist
 * 资源哈希在 Apple Silicon 上保持自洽闭合（安装包不再内嵌 VerdorDaemon 二进制）。
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }
  if (process.env.CSC_LINK && process.env.CSC_LINK.trim() !== '') {
    return;
  }

  const productFilename = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${productFilename}.app`);
  console.log(`[afterPack] Ad-hoc signing ${appPath} (no CSC_LINK configured)`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit',
  });
};

/**
 * `[Deprecated]` 桌面安装包内嵌 `VerdorDaemon` 边车预备脚本已按 `design/0036` 正式弃用。
 *
 * @remarks
 * 自 `design/0034` 与 `design/0036` 起，`VerdorDesktop` 安装包不再内嵌 `resources/bin/verdor(.exe)`。
 * 本机运行时二进制已统一由主进程 `src/main/daemon/bootstrap.ts` 在首次启动缺失本地内核时
 * 按当前宿主 `(os, arch)` 自动从 `VerdorIndex` 拉取、强制执行 SHA-256 + Ed25519 双重验签，
 * 并原子落盘至 `~/.verdor/bin/verdor(.exe)`，与 `install.sh` / `install.ps1` 及 `VerdorCLI`
 * 共享同一份用户空间内核。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

/**
 * 与 `src/main/daemon/bootstrap.ts` 及 `VerdorDaemon/internal/updater/updater.go` 保持一致的
 * 官方 Ed25519 离线验签公钥常量（保留导出仅用于向后参考，业务验签请直接调用 `bootstrap.ts`）。
 */
export const DEFAULT_ED25519_PUBKEY_B64 = 'kgKB2NJ0Ue+V+4LeuSY1qygPvE0Us91iQGr3jLF8KUI=';

export const DEPRECATION_NOTICE =
  '[verdor-desktop] prepare-daemon-sidecar.mjs is deprecated (design/0036): ' +
  'VerdorDesktop no longer bundles resources/bin/verdor(.exe). ' +
  'Local daemon binaries are downloaded and verified on demand into ~/.verdor/bin/ at first launch.';

/**
 * 返回弃用提示结果而不写入 `resources/bin/`。
 */
export async function prepareDaemonSidecar(options = {}) {
  const logger = options.logger ?? console;
  logger.warn?.(DEPRECATION_NOTICE) ?? logger.log?.(DEPRECATION_NOTICE);
  return {
    deprecated: true,
    notice: DEPRECATION_NOTICE,
  };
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
  console.warn(DEPRECATION_NOTICE);
}

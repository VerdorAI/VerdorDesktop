/**
 * `[Build]` 为 `VerdorDesktop` 安装包准备默认内嵌的同版本 `VerdorDaemon` 可执行文件（`resources/bin/verdor`）。
 *
 * @remarks
 * 打包阶段通过 `CGO_ENABLED=0 go build` 从同级仓 `../VerdorDaemon` 编译或复制匹配目标平台架构的
 * 守护内核单二进制至 `resources/bin/`，并校验其为常规文件而非符号链接。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const daemonRoot = path.resolve(desktopRoot, '../VerdorDaemon');
const targetOs = mapNodePlatform(process.env.VERDOR_TARGET_OS || process.platform);
const targetArch = mapNodeArch(process.env.VERDOR_TARGET_ARCH || process.arch);
const binName = targetOs === 'windows' ? 'verdor.exe' : 'verdor';
const outDir = path.join(desktopRoot, 'resources', 'bin');
const outFile = path.join(outDir, binName);

fs.mkdirSync(outDir, { recursive: true });

const goModFile = path.join(daemonRoot, 'go.mod');
if (!fs.existsSync(goModFile)) {
  throw new Error(`Unable to locate sibling VerdorDaemon repository at ${daemonRoot}`);
}

console.log(`[verdor-desktop] Building bundled VerdorDaemon (${targetOs}/${targetArch}) -> ${outFile}`);
const ldflagsParts = ['-s', '-w'];
if (process.env.VERDOR_DAEMON_VERSION?.trim()) {
  ldflagsParts.push(`-X main.daemonVersion=${process.env.VERDOR_DAEMON_VERSION.trim()}`);
}
if (process.env.VERDOR_RELEASE_ED25519_PUBKEY_B64?.trim()) {
  ldflagsParts.push(
    `-X github.com/VerdorAI/VerdorDaemon/internal/updater.DefaultEd25519PublicKeyBase64=${process.env.VERDOR_RELEASE_ED25519_PUBKEY_B64.trim()}`,
  );
}
execFileSync(
  'go',
  ['build', '-trimpath', '-ldflags', ldflagsParts.join(' '), '-o', outFile, './cmd/verdor'],
  {
    cwd: daemonRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      CGO_ENABLED: '0',
      GOOS: targetOs,
      GOARCH: targetArch,
    },
  },
);

const stat = fs.lstatSync(outFile);
if (stat.isSymbolicLink() || !stat.isFile()) {
  throw new Error(`Bundled VerdorDaemon output must be a regular file: ${outFile}`);
}
if (targetOs !== 'windows') {
  fs.chmodSync(outFile, 0o755);
}

console.log(`[verdor-desktop] Prepared bundled VerdorDaemon sidecar (${stat.size} bytes)`);

function mapNodePlatform(p) {
  if (p === 'win32' || p === 'windows') return 'windows';
  if (p === 'darwin') return 'darwin';
  return 'linux';
}

function mapNodeArch(a) {
  if (a === 'arm64' || a === 'aarch64') return 'arm64';
  if (a === 'x64' || a === 'amd64' || a === 'x86_64') return 'amd64';
  return a;
}

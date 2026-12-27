/**
 * `[Build]` 使用 `esbuild` 并行构建 Electron 主进程与预加载脚手架产物的打包脚本。
 *
 * @remarks
 * 由 `package.json` 中的 `pnpm run build:electron`（或 `pnpm run build`）直接通过 Node 执行，
 * 并行完成以下两个运行目标的 CommonJS 打包并生成对应 `.map` SourceMap：
 *
 * ## 构建入口与输出产物
 *
 * - **主进程入口**：`src/main/index.ts` -> `dist/main/index.cjs`
 *   - 构建目标：`platform: 'node'`、`format: 'cjs'`、`target: 'node22'`、`bundle: true`；
 *   - 外部依赖（`external`）：排除 `electron`、`@grpc/grpc-js`、`@grpc/proto-loader`，避免原生
 *     Electron 绑定与动态 `.proto` 文件加载器被静态内联导致运行期路径或原生模块解析失败。
 * - **主预加载入口**：`src/preload/index.ts` -> `dist/preload/index.cjs`
 *   - 构建目标：`platform: 'node'`、`format: 'cjs'`、`target: 'node22'`、`bundle: true`；
 *   - 外部依赖（`external`）：排除 `electron`，仅从宿主 Electron 运行时解析 `contextBridge` 与 `ipcRenderer`。
 * - **电脑控制浮窗预加载入口**：`src/preload/computer-control.ts` -> `dist/preload/computer-control.cjs`
 *   - 构建目标与主预加载一致，仅注入独立非激活浮窗的极简控制桥接。
 * - **插件独立窗口预加载入口**：`src/preload/plugin-window.ts` -> `dist/preload/plugin-window.cjs`
 *   - 仅供 `panel` / `overlay` / `popoverWin` 独立窗口宿主壳挂载，仅暴露受限 `window.verdorPluginWindow`。
 */

import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

await Promise.all([
  build({
    entryPoints: [path.join(rootDir, 'src/main/index.ts')],
    outfile: path.join(rootDir, 'dist/main/index.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron', 'electron-updater', '@grpc/grpc-js', '@grpc/proto-loader'],
  }),
  build({
    entryPoints: [path.join(rootDir, 'src/preload/index.ts')],
    outfile: path.join(rootDir, 'dist/preload/index.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron'],
  }),
  build({
    entryPoints: [path.join(rootDir, 'src/preload/computer-control.ts')],
    outfile: path.join(rootDir, 'dist/preload/computer-control.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron'],
  }),
  build({
    entryPoints: [path.join(rootDir, 'src/preload/plugin-window.ts')],
    outfile: path.join(rootDir, 'dist/preload/plugin-window.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron'],
  }),
]);

console.log('[verdor-desktop] Built main and preload bundles -> dist/');

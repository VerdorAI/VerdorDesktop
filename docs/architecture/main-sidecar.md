# Electron 主进程与边车连接层

## 职责与入口

承担 Electron 桌面应用启动引导（`src/main/index.ts`）、窗口/托盘/优雅退出（`src/main/app/`）、三模式守护进程接入与临时边车（`src/main/connection-manager.ts`、`src/main/connection-dialers.ts`、`src/main/daemon/`、`src/main/transport/`）、gRPC 客户端池与流合并门面（`src/main/rpc/`）、IPC 分发（`src/main/ipc/`）、原生浏览器槽位（`src/main/browser/`）、自定义安全协议（`src/main/protocol/`）及非密本地配置存储（`src/main/storage/`）。

## 依赖与数据流

- 允许依赖方向：`src/main/` → `src/shared/`（契约与生成的 Proto 类型）、`electron`、Node 内置模块、`@grpc/grpc-js`、`@grpc/proto-loader`。
- 禁止反向依赖：主进程模块严禁被 `src/preload/`、`src/shared/` 或 `src/renderer/` 引入。
- 数据流：渲染进程经 `window.verdor` 发起 IPC → `src/main/ipc/*.ipc.ts` → `ConnectionManager` / `VerdorRpcFacade` / `BrowserSurfaceManager` / `DesktopStore` → 通过 UDS、Direct TLS 或受管 SSH 隧道调用 `VerdorDaemon` `verdor.core.v1` gRPC，高频帧经 `stream-coalescer.ts` 与 `stream-hub.ts` 汇聚后经 `broadcastToWindows` 广播回渲染层。

## 边界约束

- **受管窗口安全属性**：`WindowManager` 创建的所有窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，防止渲染页直接接触 Node/Electron；违反可在 `src/main/app/window-manager.ts` 检出。
- **协议注册时机与防穿越校验**：`registerPluginProtocolScheme()` 必须在 `app.whenReady()` 之前同步调用；`parseVerdorPluginUrl` 在 `new URL()` 路径折叠前即拦截 `..`、`%2e%2e`、`\` 与 `\0` 并校验 `pluginId` 格式 `/^[a-z][a-z0-9-]{1,47}$/`；违反会在启动期抛出 Electron 生命周期异常或在 `verdor-plugin://` 资源读取测试中失效。
- **边车 UDS 短路径限制**：`EphemeralSidecar` 在 macOS `/var/folders/...` 过长时自动回退 `/tmp`，并预留 `.tmp.<pid>` 后缀确保整体小于 `MAX_SOCKET_PATH_BYTES`（100 字节）；违反会导致 `VerdorDaemon --ephemeral` 监听失败（可用 `tests/unit/main/paths.test.ts` 验证）。
- **非密本地持久化**：`DesktopStore`（`~/.verdor/desktop/`，权限 `0700`）仅保存 `preferences.json`、`profiles.json` 与 `window-state.json` 非密字段，所有落盘经 `store-sanitize.ts` 清洗；禁止写入密钥或 Auth Token，避免明文泄露。
- **Native 打包外部化**：`scripts/build-electron.mjs` 打包 `dist/main/index.cjs` 时必须将 `electron`、`@grpc/grpc-js`、`@grpc/proto-loader` 标记为 `external`；内联会导致原生绑定与 `.proto` 路径解析失效。

## 验证

- 执行 `pnpm run typecheck && pnpm run build:electron && pnpm test`（覆盖 `tests/unit/main/*.test.ts`），预期全部通过。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [main 知识索引](../../src/main/INITDEEP.md)

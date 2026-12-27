<!-- init-deep:synced@f703a5ea -->

# main · 知识索引

## 概述

`VerdorDesktop` 的 Electron 主进程后端（打包产物 `dist/main/index.cjs`），按冻结 7 步启动序完成开发/测试态运行时硬隔离、单次合并注册 `verdor-plugin://` 与 `verdor-artifact://` 特权协议、单实例锁定、`verdor://` 公开深链冷热捕获、打包态随包基线守护服务同步、多设备并行路由与切流、gRPC 门面与流合流、Browser Use 原生浏览器槽位、本机电脑控制与原生辅助程序编排、跨平台通知与 macOS 刘海灵动岛、集中网络守卫、双轨自替换更新及加密/非密本地存储。

## 目录结构

```text
src/main/
├── index.ts                # 冻结 7 步启动入口：运行时隔离 → userData 对齐 → 特权协议合并注册 → 单实例锁 → 日志 → 深链 → whenReady 服务装配
├── connection-manager.ts   # ConnectionManager：多设备连接池与 persistent / ephemeral / remote 状态协调
├── connection-dialers.ts   # 多模式拨号协调器与失败回滚
├── app/                    # runtime-isolation（开发态硬隔离）、network-guard（唯一 onBeforeRequest + will-download + plugin-sandbox-egress 守卫）、auxiliary-window（Computer Use 与插件独立窗通用辅助窗隔离）、window-manager、tray、menu、permissions、quit-guard、logger、resource-icons、lifecycle
├── browser/                # BrowserSurfaceManager（WebContentsView 多标签槽位）、BrowserAutomationController（Browser Use 人机共驾 + CDP 白名单）、ax-snapshot、annotation-injector、dof-overlay-injector、overlay-portal-manager
├── computer/               # ComputerController、ComputerHelperClient（对接 verdor-computer-helper NDJSON 管道）、ComputerControlWindowManager（独立非激活浮窗）、DesktopAppLauncher
├── daemon/                 # bundled-sync（打包态 resources/bin/verdor.gz 两阶段五态同步）、bootstrap（按需下载 SHA-256+Ed25519 验签）、locator、paths、sidecar（--ephemeral）
├── diagnostics/            # log-exporter（采集脱敏日志与纯 JS ZIP 导出）
├── i18n/                   # 主进程轻量双语词典加载与菜单/托盘/通知语言切换（零 React 依赖）
├── ipc/                    # index.ts、node-scope.ts（多设备 __verdorNodeId 路由）与 19 个领域 *.ipc.ts 处理器及 broadcastToWindows 广播
├── notifications/          # NotificationOrchestrator、policy、SystemNotificationChannel、NotchIslandChannel、NotchHelperClient（macOS 刘海灵动岛）
├── plugin-window/          # PluginWindowManager（多设备 (nodeId, pluginId, windowKey) 独立 panel×overlay 引擎）、drag-controller（混合 DPI 锁尺寸）、pointer-tracker、popover-window（四象限无头次级窗）、placement-store
├── protocol/               # register-schemes（单次合并特权注册）、plugin-protocol（按 daemonId+pluginId 26 位哈希隔离 + 分片缓存 + 单源 CSP/CORP）、plugin-asset-cache（0700/0600 本地分片 CAS）、artifact-protocol（独立 Origin + 双态 CSP）、artifact-cache（本地 CAS）、deep-link（verdor:// 零明文暂存槽）
├── routing/                # DeviceRegistry、endpoint-verify（SSRF 过滤 + ECDSA P-256 验签 + 重放保护）、RouteOrchestrator（交错竞速与退避晋升）、CutoverFenceController（单路代次切流围栏）
├── rpc/                    # proto-loader、client-pool、facade、stream-coalescer（16–32ms 微批合流）、stream-hub（STREAM_GAP 自愈）、services/（13 个领域 gRPC 服务）
├── storage/                # DesktopStore（~/.verdor/desktop/ 非密 JSON）、store-sanitize、HubSessionStore（safeStorage 加密）、DirectCredentialsStore（safeStorage 加密 vdir_ 凭据）、KnownDaemonsStore（0600 TOFU）
├── transport/              # uds、direct-tls（SHA-256 证书钉扎）、ssh-tunnel、hub-e2ee（WSS → Noise NK → yamux → 0600 UDS）
└── updater/                # DesktopUpdaterService、batch-check（/update/api/v1/check-batch）与 self-replace（双轨 native_signed / self_verified 三端原子自替换）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改启动顺序、运行时隔离或优雅退出 | `index.ts` / `app/runtime-isolation.ts` / `app/lifecycle.ts` | 非打包开发/测试态默认隔离至 `<userData>/verdor-runtime/`，严禁触碰线上 `~/.verdor/` |
| 修改特权协议、产物沙箱、深链或外联守卫 | `protocol/` / `app/network-guard.ts` | `registerVerdorPrivilegedSchemes()` 须在 `whenReady()` 前单次调用；`network-guard.ts` 持有唯一 `onBeforeRequest` 与 `will-download` 规则链 |
| 调整窗口安全属性、权限隔离、托盘或退出防误触 | `app/window-manager.ts` / `app/permissions.ts` / `app/tray.ts` / `app/quit-guard.ts` | 强制 `contextIsolation`/`sandbox`；仅放行主窗口同源 `local-fonts` 与 `clipboard-sanitized-write` |
| 修改随包基线守护服务同步、首次下载或 `--ephemeral` 边车 | `daemon/bundled-sync.ts` / `daemon/bootstrap.ts` / `daemon/sidecar.ts` | 打包态经 `resources/bin/verdor.gz` 零网提取基线内核；UDS 路径 `< 100` 字节 |
| 修改多设备并行连接、智能选路或切流围栏 | `connection-manager.ts` / `routing/` / `transport/` | 涵盖 `DeviceRegistry`、SSRF 过滤与 ECDSA P-256 验签、`RouteOrchestrator` 与 `CutoverFenceController` |
| 修改双轨自动更新、频道持久化或三端自替换 | `updater/index.ts` / `updater/batch-check.ts` / `updater/self-replace.ts` | `autoUpdater.autoDownload = false`，打包态锁定内置 Ed25519 公钥并防降级 |
| 修改 Browser Use 原生浏览器槽位与自动化控制 | `browser/browser-surface-manager.ts` / `browser/automation-controller.ts` | 独立 `persist:verdor-preview` 分区、HTTP/HTTPS 白名单、遮挡静帧与 CDP 受限白名单 |
| 修改本机电脑控制或跨平台通知/灵动岛 | `computer/` / `notifications/` | 分别通过 `stdin`/`stdout` NDJSON 管道对接 [`../../native/INITDEEP.md`](../../native/INITDEEP.md) 原生辅助程序 |
| 修改插件独立多窗口（`panel` / `overlay`）、穿透或附属气泡 | `plugin-window/` / `app/auxiliary-window.ts` / `protocol/plugin-asset-cache.ts` | 按 `(nodeId, pluginId, windowKey)` 隔离、配额/冷却/`showInactive` 防弹窗轰炸、`QuitGuard` 与托盘总控联动 |
| 增改主进程 gRPC 门面、流合并或 IPC 通道 | `rpc/facade.ts` / `rpc/services/` / `ipc/*.ipc.ts` | 新增通道须同步更新 `../shared/contracts/` 与 `../preload/namespaces/`；支持 `ipc/node-scope.ts` 定向节点路由 |
| 调整本地非密存储、加密凭据库或 TOFU 公钥库 | `storage/` | `DesktopStore` 仅存非密字段；`HubSessionStore` 与 `DirectCredentialsStore` 走 `safeStorage` 加密，无密钥链时仅驻留内存 |

## 约定

- **安全启动与窗口红线**：受管窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`registerVerdorPrivilegedSchemes()` 与 `open-url` 监听必须在 `app.whenReady()` 前同步完成；非打包运行态未显式声明 `VERDOR_ALLOW_LIVE_RUNTIME=1` 时绝不触碰宿主机真实 `~/.verdor/`；
- **集中网络守卫与路径穿越预拦截**：全主进程仅由 `app/network-guard.ts` 持有 `session.defaultSession.webRequest.onBeforeRequest`，通过祖先帧链阻断 `<iframe srcdoc>`/`data:` 外联绕过；`verdor-plugin://` 与 `verdor-artifact://` 均在 `new URL()` 折叠前预拦截 `..`、`%2e%2e`、`\` 与 `\0`；
- **本地安全存储纪律**：私有目录 `0700`、敏感文件 `0600`、一律经 `lstatSync` 拒绝符号链接；`DesktopStore` 绝不持久化密钥或 Token，`hub_session.enc.json` 与 `direct_credentials.enc.json` 仅在 `safeStorage.isEncryptionAvailable()` 时加密写盘，否则显式内存降级；
- **多设备广播过滤与打包外部化**：`broadcastToWindows` 自动跳过 `app/auxiliary-window.ts` 登记的全部辅助窗口（`computer` / `plugin-panel` / `plugin-overlay` / `plugin-popover`）；`scripts/build-electron.mjs` 打包 `dist/main/index.cjs` 时必须将 `electron`、`electron-updater`、`@grpc/grpc-js`、`@grpc/proto-loader` 保持为 `external`。

## 反模式

- 在 `app.whenReady()` 之后才调用 `registerVerdorPrivilegedSchemes()`，或在主进程其他模块二次注册 `session.defaultSession.webRequest.onBeforeRequest` 覆盖 `network-guard.ts`；
- 在无系统密钥链时将 Hub 刷新令牌或直连 `vdir_` 令牌明文写盘，或在 `KnownDaemonsStore` 损坏时静默回落空表；
- 在 `sidecar.ts` 或 `hub-e2ee.ts` 使用超长目录导致 UDS 套接字路径超出 100 字节上限；
- 让 `src/preload/`、`src/shared/` 或 `src/renderer/` 引入 `src/main/` 模块。

## 调试路径

1. **开发态误报隔离护栏或边车启动失败** → 检查 `app/runtime-isolation.ts` 的 6 个 `VERDOR_*` 隔离环境变量、`daemon/bundled-sync.ts` 与 `daemon/sidecar.ts` 短套接字路径；
2. **原生浏览器、电脑控制或刘海灵动岛异常** → 分别排查 `browser/browser-surface-manager.ts`、`computer/helper-client.ts` 与 `notifications/notch-helper-client.ts`（可用 `native/*/fake/` 测试替身复现）；
3. **主进程单元测试验证** → 运行 `pnpm exec vitest run tests/unit/main`（覆盖 55 份主进程单测）并执行 `pnpm run build:electron`。

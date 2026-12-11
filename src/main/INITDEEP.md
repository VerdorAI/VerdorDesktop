<!-- init-deep:synced@0315bd3 -->

# main · 知识索引

## 概述

`VerdorDesktop` 的 Electron 主进程后端（打包产物 `dist/main/index.cjs`），负责单实例锁定、`verdor://` 公开系统魔术地址注册与零明文确认分发、`verdor-plugin://` 进程内特权协议与同源权限隔离、`⌘Q`/`Ctrl+Q` 退出防误触、三种连接模式（常驻 / `--ephemeral` 临时边车 / 远端 TLS・SSH・VerdorHub 零知识 E2EE 中继）、首次按需下载与双栖检查更新、gRPC 连接池与事件流合并、原生 `WebContentsView` 浏览器槽位及加密/非密本地存储。

## 目录结构

```text
src/main/
├── index.ts                     # 启动入口：注册 verdor-plugin:// 与 verdor://、关停后台节流、抢单实例锁、捕获冷热深链、装配服务链
├── connection-manager.ts        # ConnectionManager：persistent / ephemeral / remote 状态机与服务协调
├── connection-dialers.ts        # 三模式拨号协调器与错误回滚
├── app/                         # WindowManager / TrayManager / 菜单 / permissions（local-fonts 隔离）/ quit-guard（双击或长按退出）/ resource-icons / lifecycle
├── daemon/                      # bootstrap（首次按需下载至 ~/.verdor/bin 含 SHA-256+Ed25519 验签）、locator、paths、sidecar（--ephemeral）
├── transport/                   # uds、direct-tls（SHA-256 钉扎）、ssh-tunnel、hub-e2ee（WSS → Noise NK → yamux → 0600 UDS）
├── updater/                     # DesktopUpdaterService（绝不自动更新）与 batch-check（/update/api/v1/check-batch）
├── rpc/                         # proto-loader、client-pool、facade、stream-hub/coalescer、services/（node/session/background/workspace/config/project/plugin/hub）
├── ipc/                         # 领域 ipcMain.handle 注册（含 hub/deep-link/plugin/updater/project/browser）与 broadcastToWindows 广播
├── browser/                     # BrowserSurfaceManager：主窗口多标签原生 WebContentsView（persist:verdor-preview 分区）与遮挡冻结
├── protocol/                    # verdor-plugin:// 进程内资产特权协议 + verdor:// 系统魔术地址白名单解析与 DeepLinkController 零明文暂存槽
└── storage/                     # DesktopStore（~/.verdor/desktop/ 非密 JSON）、hub-session（safeStorage 加密）、known-daemons（0600 TOFU）、store-sanitize
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改应用启动顺序或优雅退出 | `index.ts` / `app/lifecycle.ts` | `registerPluginProtocolScheme()` 与 `verdor://` 协议注册、`open-url` 监听必须在 `app.whenReady()` 前同步完成 |
| 修改 `verdor://` 魔术地址解析或零明文暂存槽 | `protocol/deep-link.ts` / `ipc/deep-link.ipc.ts` | 严禁向 OS 注册 `verdor-plugin`；`vhubn_` 暂存主进程内存槽凭 `requestId` 单次消费即销毁，日志严格脱敏 |
| 调整窗口安全属性、权限隔离或退出防误触 | `app/window-manager.ts` / `app/permissions.ts` / `app/quit-guard.ts` | 仅放行主窗口同源 `local-fonts` 与 `clipboard-sanitized-write`；`QuitGuardController` 护航 `⌘Q`/`Ctrl+Q` |
| 修改本地 Daemon 首次下载、定位或 `--ephemeral` 边车 | `daemon/bootstrap.ts` / `daemon/locator.ts` / `daemon/sidecar.ts` | 不再内嵌边车；托管内核统一落盘 `~/.verdor/bin/verdor(.exe)`，UDS 路径 `< 100` 字节 |
| 修改 VerdorHub 零知识中继、OAuth2 或配对兑换 | `transport/hub-e2ee.ts` / `rpc/services/hub.service.ts` | 多 Hub 并行接入、`safeStorage` 加密凭证、TOFU 公钥钉扎；支持 `verdor://oauth/callback` 自定义协议回调与 loopback 失败回退 |
| 修改联合检查更新、频道持久化或服务升级 | `updater/index.ts` / `updater/batch-check.ts` | `autoUpdater.autoDownload = false`，按 `ephemeral` / `persistent` / 远端分流升级 |
| 增改主进程 gRPC 调用、流汇聚或 IPC 通道 | `rpc/facade.ts` / `rpc/services/` / `ipc/*.ipc.ts` | `stream-coalescer.ts` 合并高频流帧，通道契约见 `../shared/contracts/` |
| 修改原生浏览器嵌入视图或遮挡 | `browser/browser-surface-manager.ts` | 使用独立 `persist:verdor-preview` 分区，仅放行 HTTP/HTTPS，默认内缩 8px |
| 调整本地非密偏好、TOFU 信任库或加密 Hub 凭证 | `storage/desktop-store.ts` / `known-daemons.ts` / `hub-session.ts` | 私有目录 `0700`、敏感文件 `0600`、一律 `lstatSync` 拒绝符号链接 |

## 约定

- 所有受管窗口强制启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`app/permissions.ts` 严格拦截插件与预览分区的 `local-fonts` 请求；
- `ConnectionManager.connect` 捕获全部拨号与握手异常，回滚资源后返回 `status: 'error'` 状态对象而非直接 reject；
- `verdor-plugin://` 解析在 `new URL()` 折叠前即拦截 `..`、`%2e%2e`、`\` 与 `\0`，`pluginId` 严格校验 `/^[a-z][a-z0-9-]{1,47}$/`；
- `DesktopStore` 严禁存储任何密钥或凭据（仅存 `preferences.json`、`profiles.json` 与 `window-state.json`）；Hub 凭证由 `HubSessionStore` 经 `safeStorage` 加密存 `hub_session.enc.json`（无密钥链时内存降级），TOFU 公钥由 `KnownDaemonsStore` 存 `0600` `known_daemons.json`；
- 构建打包由 `scripts/build-electron.mjs` 执行，必须将 `electron`、`electron-updater`、`@grpc/grpc-js`、`@grpc/proto-loader` 保留为 `external`。

## 反模式

- 在 `app.whenReady()` 之后才调用 `registerPluginProtocolScheme()`——会触发 Electron 生命周期异常；
- 在 `sidecar.ts` 或 `hub-e2ee.ts` 使用过长临时目录导致 `<socket>.tmp.<pid>` 超过 100 字节；
- 在 `HubSessionStore` 无系统密钥链时将刷新令牌明文写盘，或在 `KnownDaemonsStore` 文件损坏时静默回落空表；
- 把主进程模块（`node:*` / `electron`）被 `preload` 或 `renderer` 间接引入。

## 调试路径

1. **临时边车或首次内核引导失败** → 核查 `daemon/locator.ts`（`~/.verdor/bin` 与符号链接拒检）、`daemon/bootstrap.ts` Ed25519 验签与 `daemon/sidecar.ts` `/tmp` 短套接字路径；
2. **原生浏览器槽位白屏或未显示** → 检查 `browser-surface-manager.ts` 的 `occludedPanes` 遮挡状态与 HTTP/HTTPS 校验；
3. **主进程单元测试** → 运行 `pnpm test` 覆盖 `tests/unit/main/*.test.ts`。

<!-- init-deep:synced@ba89e3b -->

# main · 知识索引

## 概述

`VerdorDesktop` 的 Electron 主进程后端（打包产物 `dist/main/index.cjs`），负责单实例锁定、`verdor-plugin://` 特权协议注册、三种连接模式（常驻 / `--ephemeral` 临时边车 / 远端 TLS 与 SSH）、gRPC 连接池与事件流合并、原生 `WebContentsView` 浏览器槽位管理、IPC 通道注册及非密本地存储。

## 目录结构

```text
src/main/
├── index.ts                     # 启动入口：注册 verdor-plugin://、抢单实例锁、装配服务链
├── connection-manager.ts        # ConnectionManager：persistent / ephemeral / remote 状态机
├── connection-dialers.ts        # 三模式拨号协调器与错误回滚
├── app/                         # WindowManager / TrayManager / 菜单 / 单实例锁 / lifecycle
├── daemon/                      # locator、paths（对齐 Daemon/CLI）、sidecar（--ephemeral）
├── transport/                   # direct-tls（SHA-256 钉扎）、ssh-tunnel、hub-e2ee 预留
├── rpc/                         # proto-loader、client-pool、facade、stream-hub/coalescer、services/
├── ipc/                         # 领域 ipcMain.handle 注册与 broadcastToWindows 广播
├── browser/                     # BrowserSurfaceManager：主窗口原生 WebContentsView 槽位管理
├── protocol/                    # verdor-plugin:// 自定义安全协议与路径穿越拦截
└── storage/                     # DesktopStore（~/.verdor/desktop/ 非密 JSON 持久化与清洗）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改应用启动顺序或优雅退出 | `index.ts` / `app/lifecycle.ts` | 协议 Scheme 必须在 `app.whenReady()` 前注册 |
| 调整窗口安全属性或尺寸恢复 | `app/window-manager.ts` | 强制 `contextIsolation`、`sandbox`、禁 `nodeIntegration` |
| 修改 `--ephemeral` 边车拉起或路径 | `daemon/sidecar.ts` / `daemon/paths.ts` | UDS 路径严格 `< 100` 字节，macOS 自动回退 `/tmp` |
| 增改主进程 gRPC 调用或流汇聚 | `rpc/facade.ts` / `rpc/services/` | `stream-coalescer.ts` 合并高频流帧 |
| 增改 IPC 通道处理或广播 | `ipc/*.ipc.ts` | 通道名与契约见 `../shared/contracts/` |
| 修改原生浏览器嵌入视图或遮挡 | `browser/browser-surface-manager.ts` | 仅放行 HTTP/HTTPS，默认内缩 8px |
| 调整非密偏好或远端档案落盘 | `storage/desktop-store.ts` / `store-sanitize.ts` | 仅存非密数据，权限 `0700` |

## 约定

- 所有受管窗口强制启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；
- `ConnectionManager.connect` 捕获全部拨号与握手异常，回滚资源后返回 `status: 'error'` 状态对象而非直接 reject；
- `verdor-plugin://` 解析在 `new URL()` 折叠前即拦截 `..`、`%2e%2e`、`\` 与 `\0`，`pluginId` 严格校验 `/^[a-z][a-z0-9-]{1,47}$/`；
- `DesktopStore` 严禁存储任何密钥或凭据，仅存 `preferences.json`、`profiles.json` 与 `window-state.json`；
- 构建打包由 `scripts/build-electron.mjs` 执行，必须将 `electron`、`@grpc/grpc-js`、`@grpc/proto-loader` 保留为 `external`。

## 反模式

- 在 `app.whenReady()` 之后才调用 `registerPluginProtocolScheme()`——会触发 Electron 生命周期异常；
- 在 `sidecar.ts` 使用过长临时目录导致 `<socket>.tmp.<pid>` 超过 100 字节；
- 把主进程模块（`node:*` / `electron`）被 `preload` 或 `renderer` 间接引入。

## 调试路径

1. **临时边车启动超时** → 核查 `daemon/locator.ts` 找到的 `verdor` 二进制路径与 `daemon/sidecar.ts` 分配的 `/tmp` 短套接字路径；
2. **原生浏览器槽位白屏或未显示** → 检查 `browser-surface-manager.ts` 的 `occludedPanes` 遮挡状态与 HTTP/HTTPS 校验；
3. **主进程单元测试** → 运行 `pnpm test` 覆盖 `tests/unit/main/*.test.ts`。

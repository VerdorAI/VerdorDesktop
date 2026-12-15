# VerdorDesktop · 架构总览

## 系统边界

以 React 19 + TanStack Router + Zustand 5 渲染层承接用户交互，分别运行在 Electron 45 桌面壳（经 `preload` 白名单 IPC 与主进程 gRPC 连接池接入 `VerdorDaemon`）或纯浏览器 Web SPA（经 Connect-Web 接入），同时集成原生 `WebContentsView` 浏览器槽与插件沙盒。

## 层级与依赖方向

| 层级 | 职责 | 依赖方向 | 详细约束 |
| --- | --- | --- | --- |
| 渲染层（`src/renderer/`） | UI 路由、Zustand 状态树、双运行时平台适配与 13 个业务 Feature | → 平台适配层 → 共享契约层（禁直访 `window.verdor` / Node / Electron） | [渲染层与双运行时平台适配](./docs/architecture/renderer-runtime.md) |
| 预加载层（`src/preload/`） | 通过 `contextBridge` 暴露白名单 `window.verdor` 并返回事件注销函数 | → 共享契约层、`electron`（禁裸露 `ipcRenderer`） | [预加载桥接与共享契约层](./docs/architecture/preload-shared.md) |
| 主进程层（`src/main/`） | 单实例锁、三模式 Daemon 接入、gRPC 门面、IPC、原生浏览器与非密存储 | → 共享契约层、`electron`、Node / `@grpc/*` | [Electron 主进程与边车连接层](./docs/architecture/main-sidecar.md) |
| 共享契约层（`src/shared/`） | 同构 API 接口、IPC 通道常量、`proto:gen` 生成类型与领域 DTO | 无外部运行时依赖（禁 Node / Electron / DOM） | [预加载桥接与共享契约层](./docs/architecture/preload-shared.md) |
| 协议生成源（`proto/`） | 11 份 `verdor.core.v1` `.proto` 契约文件 | 被 `proto:gen` 与主进程加载器读取 | — |

## 跨层不变量

- **四层隔离铁律**：`renderer` 统一走 `@/platform`（严禁业务层直访 `window.verdor`）；`preload` 严禁暴露裸 `ipcRenderer` 或动态通道发送器；`shared` 零 Node/Electron/DOM 依赖；主进程窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- **协议生成单一真源**：禁止手改 `src/shared/gen/`；修改 `proto/verdor/core/v1/*.proto` 后须运行 `pnpm run proto:gen`（并与 `VerdorDaemon` 保持对齐）。
- **Web 运行时诚实能力边界**：纯 Web 环境下对 `probeLocalDaemon`、`selectDirectory` 与桌面独占传输模式统一抛出 `UnsupportedInWebRuntimeError`（`UNSUPPORTED_IN_WEB_RUNTIME`），不伪造桌面行为。
- **非密桌面存储**：`DesktopStore`（`~/.verdor/desktop/`）经 `store-sanitize.ts` 仅存储 UI 偏好、非密远端连接档案与窗口几何，绝不持久化密钥。

## 修改导航

- 改 Electron 窗口、三模式连接、`--ephemeral` 边车、`verdor-plugin://` 或原生浏览器：先读 [Electron 主进程与边车连接层](./docs/architecture/main-sidecar.md)。
- 改 IPC 通道、Preload 命名空间、`VerdorDesktopApi`/`VerdorClient` 接口或 Proto 类型：先读 [预加载桥接与共享契约层](./docs/architecture/preload-shared.md)。
- 改前端路由、双运行时能力矩阵、Zustand Store 或业务 Feature：先读 [渲染层与双运行时平台适配](./docs/architecture/renderer-runtime.md)。

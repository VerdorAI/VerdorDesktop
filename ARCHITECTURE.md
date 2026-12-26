# VerdorDesktop · 架构总览

## 系统边界

以 React 19 + TanStack Router + Zustand 5 渲染层承接工作台交互，分别运行在 Electron 45 桌面壳（经双预加载白名单 IPC、主进程多设备路由与 `verdor.core.v1` gRPC 池接入多台 `VerdorDaemon`）或纯浏览器 Web SPA（经 Connect-Web 与浏览器端 `VerdorHub` 零知识 E2EE 中继接入）；桌面壳同时集成随包基线守护服务同步、双轨自替换更新、原生 `WebContentsView` 浏览器槽、特权协议沙箱，以及跨三端电脑控制与 macOS 刘海灵动岛两类原生辅助子进程。

## 层级与依赖方向

| 层级 | 职责 | 依赖方向 | 详细约束 |
| --- | --- | --- | --- |
| 渲染层（`src/renderer/`） | 路由、15 域 Zustand 状态库、双运行时平台适配、组件/编辑器基建、双语与 20 个垂直业务 Feature | → `@/platform` → 共享契约层（禁直访 `window.verdor` / Node / Electron / `src/main` / `src/preload`） | [渲染层与双运行时平台适配](./docs/architecture/renderer-runtime.md) |
| 预加载层（`src/preload/`） | 双独立预加载入口：主工作台 `window.verdor`（18 领域命名空间 + `forNode`）与电脑控制浮窗 `window.verdorComputerControl` | → 共享契约层、`electron`（禁裸露 `ipcRenderer` / Node / `src/main` / `src/renderer`） | [预加载桥接与共享契约层](./docs/architecture/preload-shared.md) |
| 主进程层（`src/main/`） | 冻结 7 步启动序、开发态硬隔离、随包边车同步、双轨自替换、多设备选路与切流、13 域 gRPC / 19 域 IPC、特权协议、网络守卫、原生浏览器、电脑控制/通知编排与分层本地存储 | → 共享契约层、`electron`、`electron-updater`、Node / `@grpc/*`；经 `stdin`/`stdout` 管道编排原生辅助进程层 | [Electron 主进程与边车连接层](./docs/architecture/main-sidecar.md) |
| 原生辅助进程层（`native/`） | 三端本机电脑控制（`verdor-computer-helper`，Swift/C++）与 macOS 刘海灵动岛（`verdor-notch-helper`，SwiftUI）独立原生子进程 | 零网络监听，仅通过继承的 `stdin`/`stdout` NDJSON 管道与主进程通信；独立构建与 SHA-256 清单验签 | [原生辅助进程层](./docs/architecture/native-helpers.md) |
| 共享契约层（`src/shared/`） | 17 份分域桥接 API、IPC 通道常量、Noise NK + Yamux E2EE 底座、11 命名空间双语词典、诊断脱敏/ZIP、领域 DTO 与 `proto:gen` 产物 | 零 Node / Electron / DOM / React 依赖（中继密码学仅依赖 `@noble/*`） | [预加载桥接与共享契约层](./docs/architecture/preload-shared.md) |
| 协议生成源（`proto/`） | 15 份 `proto/verdor/core/v1/*.proto` 核心契约与 1 份 `proto/verdor/hub/v1/hub.proto` Hub 对齐契约 | `core/v1/*.proto` 被 `pnpm run proto:gen` 与主进程 `@grpc/proto-loader` 读取；`hub.proto` 作跨仓协议对齐源（客户端经 HTTPS REST + WSS 与 Hub 通信） | — |

## 跨层不变量

- **四层进程与渲染隔离铁律**：`renderer` 统一经 `@/platform` 访问宿主能力（除 `src/renderer/platform/` 外零 `window.verdor` 引用）；`preload` 禁暴露裸 `ipcRenderer` 且主窗口与电脑控制浮窗预加载完全隔离；`shared` 零 Node / Electron / DOM / React 运行时依赖；主进程受管窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。检查位置：`src/main/app/window-manager.ts`、`src/preload/`、`rg` 跨层导入巡检。
- **协议生成单一真源与消费分层**：严禁手改 `src/shared/gen/`（由 15 份 `core/v1/*.proto` 生成 15 份顶层 `.ts`、共 832 份文件）；修改 `.proto` 后须运行 `pnpm run proto:gen` 并与 `VerdorDaemon` 保持对齐；仅限 `src/main/`（`import type`）与 `src/shared/` 内部消费 `src/shared/gen/`，`src/preload/` 与 `src/renderer/` 须经 `src/shared/contracts/` 与 `src/shared/types/` 解耦。
- **开发态硬隔离与本地安全存储分层**：非打包开发/测试运行态由 `src/main/app/runtime-isolation.ts` 隔离至 `<userData>/verdor-runtime/`，未显式声明 `VERDOR_ALLOW_LIVE_RUNTIME=1` 时禁止触碰宿主机真实 `~/.verdor/`；本地存储严格区分三层——`DesktopStore`（`0700`）经 `store-sanitize.ts` 仅落盘非密偏好/档案/窗口几何、`HubSessionStore` / `DirectCredentialsStore` 仅在 Electron `safeStorage` 可用时以 `0600` 密文落盘（不可用时显式内存降级，严禁明文写盘）、`KnownDaemonsStore` 以 `0600` 落盘 TOFU 公钥（拒绝符号链接且损坏即阻断）。
- **单点特权协议与集中网络守卫**：主进程须在 `app.whenReady()` 前单次调用 `registerVerdorPrivilegedSchemes()` 合并注册 `verdor-plugin://` 与 `verdor-artifact://`（绝不向操作系统注册），并由 `src/main/app/network-guard.ts` 独占 `session.defaultSession.webRequest.onBeforeRequest` 与 `will-download` 规则链。
- **原生辅助进程零端口监听与打包独立**：`verdor-computer-helper` 与 `verdor-notch-helper` 严禁监听任何网络或命名端口，父进程断管即终止释放锁；其构建与 SHA-256 清单管线 100% 独立于随包守护服务 `resources/bin/verdor.gz`。
- **Web 运行时诚实能力边界**：纯浏览器模式下对本机探活、边车、SSH 隧道、直连 TCP、目录选择、本机文件/日志打开、原生浏览器、电脑控制、本机字体静默枚举与原生通知统一经 `PlatformCapabilities` 门控并抛出 `UnsupportedInWebRuntimeError`（`UNSUPPORTED_IN_WEB_RUNTIME`）；浏览器端 Hub 访问令牌仅驻留内存、刷新凭证仅存同源 `sessionStorage`（禁写 `localStorage`）。
- **UI SOP、双语与依赖治理门禁**：全仓受 `pnpm run check:ui-sop`（规则 A–I）与 `pnpm run check:i18n`（11 命名空间双语对称 + `ErrorReason` 跨仓对账）守卫；无头原语统一 `@base-ui/react`（清零 `@radix-ui/*`），动效统一 `motion/react` `m.*` + `<LazyMotion strict>` + `@/lib/motion` `SPRING_VELVET_*`（禁 `framer-motion`）。

## 修改导航

- 改 Electron 引导启动序、运行时隔离、随包基线同步、双轨自替换、多设备选路/切流、gRPC/IPC、协议沙箱、网络守卫、原生浏览器、电脑控制/通知编排或本地存储：先读 [Electron 主进程与边车连接层](./docs/architecture/main-sidecar.md)。
- 改三端电脑控制或 macOS 刘海灵动岛原生 Swift/C++ 代码、NDJSON 管道协议或单架构 ABI/清单一校脚本：先读 [原生辅助进程层](./docs/architecture/native-helpers.md)。
- 改双预加载入口、IPC 通道常量、`VerdorDesktopApi`/`VerdorClient` 契约、Noise NK + Yamux 中继、11 命名空间双语词典、诊断脱敏/ZIP 或 Proto 生成物：先读 [预加载桥接与共享契约层](./docs/architecture/preload-shared.md)。
- 改前端路由、双运行时适配、15 域 Zustand Store、编辑器/组件基础设施、20 个业务 Feature、主题 Token 或 UI SOP 门禁：先读 [渲染层与双运行时平台适配](./docs/architecture/renderer-runtime.md)。
- 查全仓目录地图与常用调试命令：见 [项目知识索引](./INITDEEP.md)。

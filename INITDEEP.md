<!-- init-deep:synced@f703a5ea -->

# VerdorDesktop · 知识索引

## 概述

幽篁（Verdor，`verdor.dev`）的 Electron 45 + React 19 + TypeScript 桌面壳与纯 Web SPA 双运行时前端，通过 `verdor.core.v1` gRPC（Electron 主进程）或 Connect-Web（纯浏览器）接入多台本地/远端 `VerdorDaemon`，支持打包态随包基线守护服务同步（`resources/bin/verdor.gz`）、按需下载验签、`--ephemeral` 隔离边车、Direct TLS / SSH / 多 `VerdorHub` 零知识 E2EE 中继、Browser Use 原生浏览器槽位、跨三端本机电脑控制与 macOS 刘海灵动岛原生辅助程序。

## 目录结构

```text
VerdorDesktop/
├── package.json             # pnpm 脚本（check:i18n / check:ui-sop / typecheck / build / prepare:daemon / pack:dir / proto:gen / test）
├── tsconfig.json            # TypeScript 严格模式配置与 @/*、@shared/* 别名
├── vite.config.mts          # Vite 8 渲染进程打包（dist/renderer，dev 端口 5173，Tier 2 图标虚拟拆包）
├── vitest.config.mts        # 单元与集成测试配置（node 环境，挂载 tests/setup/vitest.setup.ts）
├── electron-builder.yml     # 跨平台桌面安装包配置（打包 resources/bin/verdor.gz、computer-helper、notch-helper 与 proto）
├── index.html               # 渲染进程 HTML 入口与顶层 CSP 声明
├── ARCHITECTURE.md          # 四层依赖约束与跨层架构总览
├── docs/architecture/       # 分层架构约束文档（main-sidecar / preload-shared / renderer-runtime）
├── .github/workflows/       # ci.yml（i18n / UI SOP / typecheck / build / unit）与 release.yml（多平台发版流水线）
├── proto/verdor/            # core/v1/（15 份 gRPC 契约）与 hub/v1/（hub.proto）
├── native/                  # 原生辅助程序源码（computer-helper 三端 Swift/C++ 与 notch-helper macOS SwiftUI）
├── scripts/
│   ├── build-electron.mjs             # esbuild 并行构建 main + preload + computer-control preload -> dist/
│   ├── build-computer-helper.mjs      # 编译、魔数/ABI 校验并生成 computer-helper-manifest.json
│   ├── build-notch-helper.mjs         # 编译 macOS 刘海灵动岛助手并生成 notch-helper-manifest.json
│   ├── prepare-daemon-sidecar.mjs     # 下载、SHA-256+Ed25519 验签并压缩生成 resources/bin/verdor.gz 与 bundled-daemon.json
│   ├── generate-updater-manifests.mjs # CI 校验 6 架构更新包并合成 latest*.yml 与签名
│   ├── check-ui-sop.mjs               # UI/UX 文案、Z-index、Hex、动效、依赖、圆角、无头浮层与弹簧唯一源门禁（规则 A–I）
│   ├── check-i18n.mjs                 # zh-CN / en-US 11 命名空间对称性与跨仓 ErrorReason 对账门禁
│   └── after-pack.cjs                 # macOS 无证书 ad-hoc 深度重签名与清理钩子
├── resources/               # 跨平台图标、随包基线 verdor.gz 及原生助手预编译产物与清单
├── public/                  # 静态资源（含纯 Web SPA 产物 Opaque 沙箱壳 artifact-sandbox.{html,js} 与字体协议）
├── src/
│   ├── main/                # Electron 主进程（7 步隔离引导、多设备路由、随包同步、更新器、gRPC、IPC、协议、网络守卫、浏览器、电脑控制、通知/灵动岛）
│   ├── preload/             # contextBridge 受控预加载（主窗口 index.ts + 电脑控制浮窗 computer-control.ts + 18 个命名空间）
│   ├── shared/              # 同构契约（17 份分域 API、channels、relay E2EE、i18n 11 命名空间、diagnostics 脱敏/ZIP、proto:gen 产物、21 份 DTO）
│   └── renderer/            # React 19 前端应用（TanStack Router / Zustand 5 15 域 Store / Tailwind v4 / Motion / i18next / 20 个业务 Feature）
└── tests/                   # 分层测试（setup / unit 377 份 / integration 2 份 / e2e 15 份）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改 Electron 主进程、多设备路由、随包同步、更新器或 gRPC 门面 | [`src/main/INITDEEP.md`](./src/main/INITDEEP.md) | 冻结 7 步启动序、隔离护栏、网络守卫、电脑控制、通知/灵动岛与双轨自替换 |
| 修改 `window.verdor` 或电脑控制浮窗预加载桥接 | [`src/preload/INITDEEP.md`](./src/preload/INITDEEP.md) | 双预加载入口、18 领域命名空间与 `forNode(nodeId)` 定向路由 |
| 修改 IPC 通道、Proto 契约、E2EE 中继、双语词典或诊断脱敏 | [`src/shared/INITDEEP.md`](./src/shared/INITDEEP.md) | 零 Node/Electron/DOM/React 依赖；`pnpm run proto:gen` 与 `pnpm run check:i18n` |
| 修改前端路由、平台适配、Store、编辑器/原语或业务面板 | [`src/renderer/INITDEEP.md`](./src/renderer/INITDEEP.md) | React 19 + 15 个 Zustand Store + `@base-ui/react` + 20 个业务 Feature |
| 修改跨三端电脑控制或 macOS 刘海灵动岛原生辅助程序 | [`native/INITDEEP.md`](./native/INITDEEP.md) | SwiftPM / CMake 源码、NDJSON 协议、架构/ABI 验签脚本与测试替身 |
| 运行或补充单元/集成/E2E 测试 | [`tests/INITDEEP.md`](./tests/INITDEEP.md) | `vitest.config.mts`、`tests/unit`、`vitest.e2e.config.mts` 与固定 `zh-CN` 语言基线 |
| 查看跨层依赖铁律与架构边界 | [`ARCHITECTURE.md`](./ARCHITECTURE.md) | 四层隔离、协议生成单一真源与双运行时能力边界 |
| 调整打包、发版清单或静态门禁脚本 | [`scripts/build-electron.mjs`](./scripts/build-electron.mjs) · [`scripts/check-ui-sop.mjs`](./scripts/check-ui-sop.mjs) · [`scripts/check-i18n.mjs`](./scripts/check-i18n.mjs) · [`scripts/prepare-daemon-sidecar.mjs`](./scripts/prepare-daemon-sidecar.mjs) · [`scripts/generate-updater-manifests.mjs`](./scripts/generate-updater-manifests.mjs) | 含主进程外部化配置、规则 A–I 静态巡检、双语对账、随包基线压制与 6 架构更新清单合成 |

## 代码地图

| 符号 | 类型 | 位置 | 作用 |
| --- | --- | --- | --- |
| `resolveDesktopRuntimeContext` | 函数 | `src/main/app/runtime-isolation.ts` | 解析开发/测试态硬隔离根，阻断非打包实例触碰线上 `~/.verdor/` |
| `ConnectionManager` | 类 | `src/main/connection-manager.ts` | 协调多设备并行连接、`persistent` / `ephemeral` / `remote` 状态机 |
| `RouteOrchestrator` / `CutoverFenceController` | 类 | `src/main/routing/` | 多路径交错竞速选路、ECDSA P-256 验签与单路代次切流围栏 |
| `DesktopUpdaterService` / `probeDesktopUpdateCapability` | 类/函数 | `src/main/updater/index.ts` · `src/main/updater/self-replace.ts` | 联合检查更新、随包基线两阶段同步与双轨三端原子自替换 |
| `VerdorRpcFacade` | 类 | `src/main/rpc/facade.ts` | 主进程 13 域 gRPC 服务门面与 16–32ms Delta 帧汇聚 |
| `BrowserSurfaceManager` / `BrowserAutomationController` | 类 | `src/main/browser/` | 主窗口原生 `WebContentsView` 多标签槽位与 Browser Use 人机共驾 |
| `ComputerController` / `NotificationOrchestrator` | 类 | `src/main/computer/` · `src/main/notifications/` | 编排本机单窗口电脑控制与跨平台通知 / macOS 刘海灵动岛原生助手 |
| `registerVerdorPrivilegedSchemes` / `installMainNetworkGuard` | 函数 | `src/main/protocol/register-schemes.ts` · `src/main/app/network-guard.ts` | 单次合并注册 `verdor-plugin://` 与 `verdor-artifact://`，集中守卫祖先帧外联与产物下载 |
| `verdorApi` / `computerControlApi` | 对象 | `src/preload/index.ts` · `src/preload/computer-control.ts` | 主窗口白名单 `window.verdor`（含 `forNode`）与电脑控制浮窗独立极简桥接 |
| `VerdorDesktopApi` / `VerdorClient` | 接口 | `src/shared/contracts/desktop-api.ts` | 跨进程与双运行时同构客户端抽象契约 |
| `NoiseNKInitiator` / `YamuxClient` | 类 | `src/shared/relay/index.ts` | 跨运行时零知识 E2EE 中继加密与多路复用底座 |
| `getVerdorClient` / `getPlatformCapabilities` | 函数 | `src/renderer/platform/index.ts` | 渲染层唯一推荐的客户端、定向节点视图与宿主能力入口 |
| `VerdorMarkdown` / `UnifiedCodeEditor` / `MarkdownWysiwygEditor` | 组件 | `src/renderer/components/` | 四层 Markdown 渲染引擎、CodeMirror 6 统一编辑器与 Tiptap v3 所见即所得编辑器 |

## 模块架构

本仓采用严格的单向四层隔离架构（另设独立原生辅助进程层 `native/` 仅经主进程 `stdin`/`stdout` NDJSON 管道编排）：

- **渲染层（`src/renderer/`）** → 仅通过平台适配层（`@/platform`）依赖共享契约层（`src/shared/`），兼容 Electron 桌面壳与纯浏览器 Web SPA；
- **预加载层（`src/preload/`）** → 仅依赖 `electron`（`contextBridge` / `ipcRenderer`）与 `src/shared/`，分别为主工作台与电脑控制浮窗暴露最小白名单；
- **主进程层（`src/main/`）** → 依赖 `src/shared/`、`electron`、Node 与 `@grpc/*`，托管连接池、本地安全存储、协议沙箱、原生浏览器与原生辅助子进程；
- **共享契约层（`src/shared/`）** → 纯 TypeScript 契约、E2EE 原语、双语常量与 `proto:gen` 产物，零 Node / Electron / DOM / React 运行时依赖。

详细层级约束与跨层不变量请参阅 [架构总览](./ARCHITECTURE.md) 及其 `docs/architecture/` 分层文档。

## 常用命令

```bash
pnpm run check:i18n                                       # 双语 11 命名空间对称性与跨仓 ErrorReason 门禁
pnpm run check:ui-sop                                     # UI/UX 文案、层级、色值、动效、依赖、圆角与弹簧门禁（规则 A–I）
pnpm run typecheck                                        # 全仓 TypeScript 类型检查
pnpm run build                                            # 构建 Electron (dist/main & preload) 与渲染层 (dist/renderer)
pnpm exec vitest run tests/unit                           # 运行独立单元测试（377 份，不依赖外部 VerdorDaemon 二进制）
pnpm test                                                 # 运行 unit 与 integration 全部测试
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts   # 运行 E2E 端到端套件（需先 build）
pnpm run proto:gen                                        # 从 15 份 proto/verdor/core/v1/*.proto 重建 src/shared/gen
pnpm run prepare:daemon                                   # 下载验签并压制随包基线 resources/bin/verdor.gz
pnpm run pack:dir                                         # 本地试打未签名目录包
```

## 约定

- **严格四层安全隔离**：受管窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`preload` 严禁暴露裸 `ipcRenderer`；`renderer` 严禁直访 `window.verdor`，统一走 `@/platform`；
- **同构与生成物边界**：`src/shared/` 严禁导入 Electron、Node、DOM 或 React；`src/shared/gen/` 仅由 `pnpm run proto:gen` 自动生成，严禁手改；
- **运行时隔离与本地安全存储**：非打包开发/测试运行态默认落盘 `<userData>/verdor-runtime/`，严禁污染线上 `~/.verdor/`；`DesktopStore` 仅存非密偏好/档案/窗口几何，Hub 与直连 `vdir_` 凭据走 Electron `safeStorage` 加密（无密钥链时内存降级），TOFU 公钥以 `0600` 落盘 `known_daemons.json`；
- **UI SOP、双语与依赖治理**：严格遵守 `scripts/check-ui-sop.mjs` 规则 A–I 与 `scripts/check-i18n.mjs`，Headless UI 统一 `@base-ui/react`（禁止 `@radix-ui/*`），动效统一 `motion/react` `m.*` + `@/lib/motion` `SPRING_VELVET_*`（禁止 `framer-motion` 与私写弹簧常量）；包管理器锁定 `pnpm`，改完 `src/main/` 或 `src/preload/` 须重跑 `pnpm run build:electron`。

## 反模式

- 手工编辑 `src/shared/gen/` 下由 `proto:gen` 生成的文件，或在 `src/shared/` 引入 Node / Electron / DOM / React 依赖；
- 在 `app.whenReady()` 之后注册特权协议、在主进程其他位置重复注册 `onBeforeRequest` 覆盖 `network-guard.ts`，或在 `renderer/` 直访 `window.verdor`；
- 绕过 `aiBrandRegistry.ts` / `fileTypeIconRegistry.ts` 导入第三方图标包，或在渲染层引入 `@radix-ui/*`、`framer-motion`、`transition-all`、废止 `--popover-*` 令牌或私写 `stiffness:`/`damping:`；
- E2E 辅助文件以 `.e2e.ts` 结尾，或测试中未隔离 `$HOME` / 未恢复 `zh-CN` 语言基线。

## 调试路径

1. **主进程/预加载改完未生效** → 确认已运行 `pnpm run build:electron` 更新 `dist/main/index.cjs`、`dist/preload/index.cjs` 与 `dist/preload/computer-control.cjs`；
2. **Proto 字段或 ErrorReason 漂移** → 核对 `proto/verdor/core/v1/*.proto` 与 `VerdorDaemon`，依次执行 `pnpm run proto:gen && pnpm run check:i18n && pnpm run typecheck`；
3. **UI 静态门禁、单测或原生助手排障** → 依次执行 `pnpm run check:ui-sop`、`pnpm run typecheck` 与 `pnpm exec vitest run tests/unit`；跑 E2E 前先 `pnpm run build`。

## 引用

- [main 知识索引](./src/main/INITDEEP.md) — Electron 主进程 7 步启动、多设备路由、随包同步、更新器、gRPC、IPC、协议、网络守卫、浏览器、电脑控制与通知/灵动岛
- [preload 知识索引](./src/preload/INITDEEP.md) — 双预加载入口、`contextBridge` 白名单与 18 个命名空间桥接
- [shared 知识索引](./src/shared/INITDEEP.md) — 跨端同构契约、17 份分域 API、E2EE 中继、11 命名空间双语词典、诊断脱敏与 Proto 生成
- [renderer 知识索引](./src/renderer/INITDEEP.md) — React 19 前端应用、双端平台适配、15 域 Store、组件/编辑器基础设施与 20 个业务 Feature
- [native 知识索引](./native/INITDEEP.md) — 三端电脑控制辅助程序与 macOS 刘海灵动岛原生源码、NDJSON 协议与编译验签脚本
- [tests 知识索引](./tests/INITDEEP.md) — 全局语言基线、377 份单元测试、集成测试与 15 份 E2E 套件分层与配置

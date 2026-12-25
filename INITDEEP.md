<!-- init-deep:synced@0315bd3 -->

# VerdorDesktop · 知识索引

## 概述

幽篁（Verdor，`verdor.dev`）的 Electron 45 + React 19 + TypeScript 桌面壳与纯 Web SPA 双运行时前端，通过 `verdor.core.v1` gRPC（Electron 主进程）或 Connect-Web（纯浏览器）接入 `VerdorDaemon`，支持常驻节点、`--ephemeral` 隔离边车（首次按需下载验签至 `~/.verdor/bin/`）以及 Direct TLS / SSH / VerdorHub 零知识 E2EE 中继连接。

## 目录结构

```text
VerdorDesktop/
├── package.json             # pnpm 脚本（check:ui-sop / typecheck / build / proto:gen / test）
├── tsconfig.json            # TypeScript 严格模式配置与 @/*、@shared/* 别名
├── vite.config.mts          # Vite 8 渲染进程打包（dist/renderer，dev 端口 5173，Tier 2 图标虚拟拆包）
├── vitest.config.mts        # 单元与集成测试配置（node 环境）
├── electron-builder.yml     # 跨平台桌面安装包配置（macOS/Windows/Linux，不再内嵌边车）
├── index.html               # 渲染进程 HTML 入口
├── ARCHITECTURE.md          # 四层依赖约束与跨层架构总览
├── docs/architecture/       # 分层架构约束文档（main-sidecar / preload-shared / renderer-runtime）
├── .github/workflows/       # ci.yml（SOP/类型/构建/unit）与 release.yml（多平台发版流水线）
├── proto/verdor/            # core/v1/（9 份 gRPC 契约）与 hub/v1/（hub.proto）
├── scripts/
│   ├── build-electron.mjs   # esbuild 并行构建 main + preload -> dist/
│   ├── check-ui-sop.mjs     # UI/UX 文案、Z-index、Hex、动效、依赖与圆角静态门禁
│   ├── after-pack.cjs       # macOS 无证书 ad-hoc 深度重签名钩子
│   └── prepare-daemon-sidecar.mjs # [已弃用] 边车改为首次启动按需下载至 ~/.verdor/bin/
├── resources/               # 桌面端打包图标静态资源
├── public/                  # 静态资源（含纯 Web SPA 产物沙箱 Opaque 壳 artifact-sandbox.{html,js}）
├── src/
│   ├── main/                # Electron 主进程（连接、首次下载引导、更新器、gRPC、IPC、协议、浏览器槽位、存储）
│   ├── preload/             # contextBridge 受控预加载脚本，暴露白名单 window.verdor
│   ├── shared/              # 同构契约（desktop-api / channels / relay E2EE / font-sanitize / proto:gen / DTO）
│   └── renderer/            # React 19 前端应用（TanStack Router / Zustand 5 / Tailwind v4 / Motion）
└── tests/                   # 分层测试（unit / integration / e2e）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改 Electron 主进程、引导下载、更新器或 gRPC 门面 | [`src/main/INITDEEP.md`](./src/main/INITDEEP.md) | 启动管线、三模式连接、Hub E2EE、`QuitGuardController`、`BrowserSurfaceManager` |
| 修改 `window.verdor` 预加载桥接 | [`src/preload/INITDEEP.md`](./src/preload/INITDEEP.md) | `contextBridge` 白名单（含 `updater` / `hub`）与事件注销函数 |
| 修改 IPC 通道、Proto 契约、E2EE 中继或同构类型 | [`src/shared/INITDEEP.md`](./src/shared/INITDEEP.md) | 零 Node/DOM 依赖；`relay/` 与 `pnpm run proto:gen` |
| 修改前端路由、平台适配、Store、基础组件或业务 UI | [`src/renderer/INITDEEP.md`](./src/renderer/INITDEEP.md) | React 19 + Zustand 5 + `@base-ui/react` + 14 个业务 Feature |
| 运行或补充单元/集成/E2E 测试 | [`tests/INITDEEP.md`](./tests/INITDEEP.md) | 区分 `vitest.config.mts`、`tests/unit` 与 `vitest.e2e.config.mts` |
| 查看或维护跨层依赖红线 | [`ARCHITECTURE.md`](./ARCHITECTURE.md) | 四层隔离铁律与分层约束链接 |
| 调整主进程/预加载 esbuild 打包或 UI SOP 门禁 | [`scripts/build-electron.mjs`](./scripts/build-electron.mjs) · [`scripts/check-ui-sop.mjs`](./scripts/check-ui-sop.mjs) | `build-electron.mjs` 外部化 `electron` / `electron-updater` / `@grpc/*` |

## 代码地图

| 符号 | 类型 | 位置 | 作用 |
| --- | --- | --- | --- |
| `ConnectionManager` | 类 | `src/main/connection-manager.ts` | 协调 `persistent` / `ephemeral` / `remote` 连接状态机 |
| `DesktopUpdaterService` | 类 | `src/main/updater/index.ts` | 联合检查更新、频道持久化、本地下载引导与分拓扑安全升级 |
| `QuitGuardController` | 类 | `src/main/app/quit-guard.ts` | `⌘Q`/`Ctrl+Q` 双击或长按退出防误触状态机 |
| `VerdorRpcFacade` | 类 | `src/main/rpc/facade.ts` | 主进程 gRPC 服务调用门面与事件流汇聚 |
| `HubRpcService` | 类 | `src/main/rpc/services/hub.service.ts` | 多 VerdorHub 并行接入、OAuth2 PKCE、配对兑换与状态融合 |
| `BrowserSurfaceManager` | 类 | `src/main/browser/browser-surface-manager.ts` | 托管主窗口原生 `WebContentsView` 多标签槽位与遮挡控制 |
| `registerVerdorPrivilegedSchemes` / `network-guard` | 模块 | `src/main/protocol/` · `src/main/app/network-guard.ts` | 单次合并注册 `verdor-plugin://` 与 `verdor-artifact://` 特权协议、本地 CAS 缓存及祖先链 7 CDN / 纯离线守卫 |
| `verdorApi` (`window.verdor`) | 对象 | `src/preload/index.ts` | `contextBridge` 白名单聚合导出 |
| `VerdorDesktopApi` / `VerdorClient` | 接口 | `src/shared/contracts/desktop-api.ts` | 跨进程与双运行时同构客户端抽象契约 |
| `NoiseNKInitiator` / `YamuxClient` | 类 | `src/shared/relay/index.ts` | 跨运行时零知识 E2EE 中继加密与多路复用底座 |
| `getVerdorClient` / `getPlatformCapabilities` | 函数 | `src/renderer/platform/index.ts` | 渲染层唯一推荐的客户端与宿主能力入口 |
| `VerdorMarkdown` / `SduiRenderer` / `LabelTrashDropDock` | 组件 | `src/renderer/components/` · `src/renderer/features/plugins/sdui/` | 统一四层 Markdown 渲染、10 项开放 SDUI 代码审阅与无框原语、对话顶部悬浮拖拽回收坞（`design/0078` · `design/0084`） |

## 常用命令

```bash
pnpm run check:ui-sop                                     # UI/UX 文案、Z-index、Hex、动效与圆角静态门禁
pnpm run typecheck                                        # 全仓 TypeScript 类型检查
pnpm run build                                            # 构建 Electron (dist/main & preload) 与渲染层 (dist/renderer)
pnpm exec vitest run tests/unit                           # 运行独立单元测试（不依赖外部 VerdorDaemon 二进制）
pnpm test                                                 # 运行 unit 与 integration 全部测试
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts   # 运行 E2E 端到端套件（需先 build）
pnpm run proto:gen                                        # 从 proto/ 重新生成 src/shared/gen 类型
```

## 约定

- **严格四层安全隔离**：受管窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`preload` 严禁暴露裸 `ipcRenderer`；`renderer` 严禁直访 `window.verdor`，统一走 `@/platform`。
- **同构与生成物边界**：`src/shared/` 严禁导入 Electron、Node 或 DOM API；`src/shared/gen/` 由 `pnpm run proto:gen` 自动生成，禁止手改。
- **本地安全存储与二进制托管**：`DesktopStore`（`~/.verdor/desktop/`）仅保存非密偏好/档案/窗口状态；Hub 凭证经 `safeStorage` 加密存 `hub_session.enc.json`（无密钥链时内存降级），TOFU 公钥存 `0600` `known_daemons.json`；本机内核由 `bootstrap.ts` 按需验签下载至 `~/.verdor/bin/`，安装包不再内嵌边车。
- **UI SOP 与依赖治理**：严格遵守 `scripts/check-ui-sop.mjs` 规则 A–G，Headless UI 统一 `@base-ui/react`（禁止 `@radix-ui/*`），动效统一 `motion/react` `m.*`（禁止 `framer-motion`）；包管理器固定 `pnpm`（`pnpm-lock.yaml`），修改 `src/main/` 或 `src/preload/` 后须重跑 `pnpm run build:electron`。

## 反模式

- 手工编辑 `src/shared/gen/` 下由 `proto:gen` 生成的文件；
- 在 `app.whenReady()` 之后注册 `verdor-plugin://` 特权协议，或在 `renderer/` 直接读取 `window.verdor`；
- 绕过 `aiBrandRegistry.ts` / `fileTypeIconRegistry.ts` 导入第三方图标资产，或在渲染层使用 `transition-all` / `@radix-ui/*` / `framer-motion`；
- E2E 辅助文件以 `.e2e.ts` 结尾，或测试中不隔离 `$HOME` 直接污染宿主 `~/.verdor/` 目录。

## 调试路径

1. **主进程/预加载改完未生效** → 确认已运行 `pnpm run build:electron` 更新 `dist/main/index.cjs` 与 `dist/preload/index.cjs`；
2. **Proto 字段不匹配** → 核对 `proto/verdor/core/v1/*.proto` 与 `VerdorDaemon`，执行 `pnpm run proto:gen` 后运行 `pnpm run typecheck`；
3. **UI 静态门禁或测试排障** → 依次执行 `pnpm run check:ui-sop`、`pnpm run typecheck` 与 `pnpm exec vitest run tests/unit`；跑 E2E 前先 `pnpm run build`。

## 引用

- [main 知识索引](./src/main/INITDEEP.md) — Electron 主进程启动、引导下载、更新器、连接、RPC、IPC、协议与原生浏览器
- [preload 知识索引](./src/preload/INITDEEP.md) — `contextBridge` 白名单与 10 个命名空间桥接
- [shared 知识索引](./src/shared/INITDEEP.md) — 跨端同构契约、IPC 通道、E2EE 中继底座与 Proto 类型生成
- [renderer 知识索引](./src/renderer/INITDEEP.md) — React 19 前端应用、双端平台适配、Store、基础组件与业务 Feature
- [tests 知识索引](./tests/INITDEEP.md) — 单元、集成与 E2E 测试分层与独立配置

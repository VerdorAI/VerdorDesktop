<!-- init-deep:synced@ba89e3b -->

# VerdorDesktop · 知识索引

## 概述

幽篁（Verdor，`verdor.dev`）的 Electron 45 + React 19 + TypeScript 桌面壳与纯 Web SPA 双运行时前端，通过 `verdor.core.v1` gRPC（Electron 主进程）或 Connect-Web（纯浏览器）接入 `VerdorDaemon`，支持常驻节点、`--ephemeral` 隔离边车与远端加密节点连接。

## 目录结构

```text
VerdorDesktop/
├── package.json             # pnpm 工作区脚本（typecheck / build / proto:gen / test）
├── tsconfig.json            # TypeScript 严格模式配置与 @/*、@shared/* 别名
├── vite.config.mts          # Vite 8 渲染进程打包（输出 dist/renderer，dev 端口 5173）
├── vitest.config.mts        # 单元与集成测试配置（node 环境）
├── index.html               # 渲染进程 HTML 入口
├── proto/verdor/core/v1/    # 9 份 gRPC 契约文件（与 VerdorDaemon 保持一致）
├── scripts/
│   └── build-electron.mjs   # esbuild 并行构建 main + preload -> dist/
├── resources/               # 桌面端打包静态资源
├── src/
│   ├── main/                # Electron 主进程（连接管理、gRPC 门面、IPC、协议与原生浏览器槽位）
│   ├── preload/             # contextBridge 受控预加载脚本，暴露白名单 window.verdor
│   ├── shared/              # 同构契约（desktop-api / channels / proto:gen 产物 / 领域 DTO）
│   └── renderer/            # React 19 前端应用（TanStack Router / Zustand 5 / Tailwind v4）
└── tests/                   # 分层测试（unit / integration / e2e）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改 Electron 主进程、边车或 gRPC 门面 | [`src/main/INITDEEP.md`](./src/main/INITDEEP.md) | 启动管线、三模式连接、`BrowserSurfaceManager` |
| 修改 `window.verdor` 预加载桥接 | [`src/preload/INITDEEP.md`](./src/preload/INITDEEP.md) | `contextBridge` 白名单与事件注销函数 |
| 修改 IPC 通道、Proto 契约或同构类型 | [`src/shared/INITDEEP.md`](./src/shared/INITDEEP.md) | 零 Node/DOM 依赖；`pnpm run proto:gen` |
| 修改前端路由、平台适配、Store 或 UI | [`src/renderer/INITDEEP.md`](./src/renderer/INITDEEP.md) | React 19 + Zustand 5 + 双运行时能力矩阵 |
| 运行或补充单元/集成/E2E 测试 | [`tests/INITDEEP.md`](./tests/INITDEEP.md) | 区分 `vitest.config.mts` 与 `vitest.e2e.config.mts` |
| 调整主进程/预加载 esbuild 打包 | [`scripts/build-electron.mjs`](./scripts/build-electron.mjs) | 保留 `electron`、`@grpc/*` 为 external |

## 代码地图

| 符号 | 类型 | 位置 | 作用 |
| --- | --- | --- | --- |
| `ConnectionManager` | 类 | `src/main/connection-manager.ts` | 协调 `persistent` / `ephemeral` / `remote` 连接状态机 |
| `VerdorRpcFacade` | 类 | `src/main/rpc/facade.ts` | 主进程 gRPC 服务调用门面与事件流汇聚 |
| `BrowserSurfaceManager` | 类 | `src/main/browser/browser-surface-manager.ts` | 托管主窗口原生 `WebContentsView` 槽位与遮挡控制 |
| `verdorApi` (`window.verdor`) | 对象 | `src/preload/index.ts` | `contextBridge` 白名单聚合导出 |
| `VerdorDesktopApi` / `VerdorClient` | 接口 | `src/shared/contracts/desktop-api.ts` | 跨进程与双运行时同构客户端抽象契约 |
| `getVerdorClient` / `getPlatformCapabilities` | 函数 | `src/renderer/platform/index.ts` | 渲染层唯一推荐的客户端与宿主能力入口 |

## 常用命令

```bash
pnpm run typecheck                                        # 全仓 TypeScript 类型检查
pnpm run build                                            # 构建 Electron (dist/main & preload) 与渲染层 (dist/renderer)
pnpm test                                                 # 运行 unit 与 integration 全部测试
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts   # 运行 E2E 端到端套件（需先 build）
pnpm run proto:gen                                        # 从 proto/ 重新生成 src/shared/gen 类型
```

## 约定

- **严格三层安全隔离**：受管窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`preload` 严禁暴露裸 `ipcRenderer`；`renderer` 严禁直访 `window.verdor`，统一走 `@/platform`。
- **同构与生成物边界**：`src/shared/` 严禁导入 Electron、Node 或 DOM API；`src/shared/gen/` 由 `pnpm run proto:gen` 自动生成，禁止手改。
- **非密本地持久化**：主进程 `DesktopStore`（`~/.verdor/desktop/`）仅保存 `preferences.json`、`profiles.json` 与 `window-state.json`，严禁保存密钥或认证令牌。
- **包管理器与构建**：仓库使用 `pnpm`（`pnpm-lock.yaml`）；修改 `src/main/` 或 `src/preload/` 后须重跑 `pnpm run build:electron` 再启动 Electron 或 E2E。

## 反模式

- 手工编辑 `src/shared/gen/` 下由 `proto:gen` 生成的文件；
- 在 `app.whenReady()` 之后注册 `verdor-plugin://` 特权协议，或在 `renderer/` 直接读取 `window.verdor`；
- E2E 辅助文件以 `.e2e.ts` 结尾，或测试中不隔离 `$HOME` 直接污染宿主 `~/.verdor/` 目录。

## 调试路径

1. **主进程/预加载改完未生效** → 确认已运行 `pnpm run build:electron` 更新 `dist/main/index.cjs` 与 `dist/preload/index.cjs`；
2. **Proto 字段不匹配** → 核对 `proto/verdor/core/v1/*.proto` 与 `VerdorDaemon`，执行 `pnpm run proto:gen` 后运行 `pnpm run typecheck`；
3. **测试排障** → 单元/集成跑 `pnpm test`，E2E 先 `pnpm run build` 再执行 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts`。

## 引用

- [main 知识索引](./src/main/INITDEEP.md) — Electron 主进程启动、连接、RPC、IPC、协议与原生浏览器
- [preload 知识索引](./src/preload/INITDEEP.md) — `contextBridge` 白名单与命名空间桥接
- [shared 知识索引](./src/shared/INITDEEP.md) — 跨端同构契约、IPC 通道与 Proto 类型生成
- [renderer 知识索引](./src/renderer/INITDEEP.md) — React 19 前端应用、双端平台适配、Store 与 Feature
- [tests 知识索引](./tests/INITDEEP.md) — 单元、集成与 E2E 测试分层与独立配置

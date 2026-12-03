# 渲染层与双运行时平台适配

## 职责与入口

承担前端界面渲染、路由守卫、状态归约与桌面/Web 双宿主适配，主要入口为 `src/renderer/app/`（`App.tsx`、`Providers.tsx`、`routes.tsx`）、`src/renderer/platform/`（`getVerdorClient`、`getPlatformCapabilities`、`ElectronIpcAdapter`、`WebConnectAdapter`）、`src/renderer/stores/`（Zustand 5 切片与纯归约器）及 `src/renderer/features/`（13 个业务特性模块）。

## 依赖与数据流

- 允许依赖方向：`features/` → `entities/` / `components/` / `stores/` / `platform/` / `shared/`；`stores/` → `platform/` / `shared/`；`platform/` → `shared/`（及在 `electron-adapter.ts` / `runtime.ts` 受控探测 `window.verdor`）。
- 禁止反向依赖：`platform/`、`stores/`、`entities/`、`components/` 不得反向依赖 `features/`；`renderer/` 任何代码严禁导入 `src/main/`、`electron` 或 Node 内置模块。
- 数据流：用户交互（`features/`）→ 触发 Zustand `stores/` action → 调用 `getVerdorClient()`（`ElectronIpcAdapter` 走 `window.verdor` IPC，或 `WebConnectAdapter` 走 Connect-Web + 16–32ms 微批流合并）→ 帧事件驱动 `session/` 等纯归约器更新 Store → 响应式刷新 React 视图。

## 边界约束

- **禁止上层直访 `window.verdor`**：除 `src/renderer/platform/` 探测与适配实现外，所有 Store、Hook 与 Feature 必须经 `@/platform` 的 `getVerdorClient()` 与 `getPlatformCapabilities()` 获取宿主能力，保证桌面与纯 Web 静态 SPA 双端无缝运行；违反可通过 `rg -n "window\.verdor" src/renderer/` 核对代码引用检出。
- **Web 运行时诚实拒绝桌面独占能力**：在纯浏览器模式下调用 `probeLocalDaemon`、`selectDirectory` 或请求 `persistent`/`ephemeral`/`ssh_tunnel`/`direct_tcp` 连接时，必须明确抛出 `UnsupportedInWebRuntimeError`（错误码 `UNSUPPORTED_IN_WEB_RUNTIME`），不伪造成功结果；违反可在 `tests/unit/renderer/platform-capabilities.test.ts` 检出。
- **Feature 垂直隔离与路由守卫**：TanStack Router Hash 路由树集中在 `src/renderer/app/routes.tsx` 校验 Search 参数与连接状态；第三方插件 `PluginIframeHost` 与主应用共享状态严格隔离，通过 `postMessage` 验证 `event.source` 与 `event.origin`。
- **双配置测试与构建一致性**：常规单测/集成跑 `vitest.config.mts`（`pnpm test`），E2E 跑 `tests/e2e/vitest.e2e.config.mts`，渲染打包前需确保 `@/*` 与 `@shared/*` 别名在 `tsconfig.json`、`vite.config.mts` 与两份 Vitest 配置保持一致。

## 验证

- 执行 `pnpm run typecheck && pnpm run build:renderer && pnpm test`（覆盖 `tests/unit/renderer/*.test.ts`），预期全部通过。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [renderer 知识索引](../../src/renderer/INITDEEP.md)
- [platform 知识索引](../../src/renderer/platform/INITDEEP.md)
- [stores 知识索引](../../src/renderer/stores/INITDEEP.md)
- [features 知识索引](../../src/renderer/features/INITDEEP.md)

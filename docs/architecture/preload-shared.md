# 预加载桥接与共享契约层

## 职责与入口

承担 Electron 主进程与渲染进程之间的最小白名单跨进程桥梁（`src/preload/index.ts` 及 `src/preload/namespaces/`）以及跨 `main` / `preload` / `renderer` 三端同构的接口契约、IPC 通道常量、Protobuf 类型与领域 DTO（`src/shared/contracts/`、`src/shared/proto-loader.ts`、`src/shared/gen/`、`src/shared/types/`）。

## 依赖与数据流

- 允许依赖方向：`src/preload/` → `electron`（仅 `contextBridge` / `ipcRenderer`）与 `src/shared/`；`src/shared/` 仅包含纯 TypeScript 类型与字面量常量，零外部运行时环境依赖。
- 禁止反向依赖：`src/shared/` 严禁导入 `electron`、Node 内置模块（如 `node:fs` / `node:path`）或浏览器 `window`/`document`；`src/preload/` 严禁引入 `src/main/` 或 `src/renderer/`。
- 数据流：`src/preload/namespaces/*.api.ts` 通过 `ipcRenderer.invoke(IPC_INVOKE.*, ...)` 与 `ipcRenderer.on(IPC_EVENTS.*, ...)` 封装为严格满足 `VerdorDesktopApi` 的对象，并经 `contextBridge.exposeInMainWorld('verdor', verdorApi)` 注入渲染进程。

## 边界约束

- **禁止暴露裸 `ipcRenderer`**：`preload` 严禁将 `ipcRenderer`、`ipcRenderer.send` 或接收任意动态通道字符串的函数暴露给 `window`，所有通道必须在 `src/shared/contracts/channels.ts` 显式枚举；违反可通过检查 `src/preload/` 导出对象检出。
- **事件订阅必须返回注销函数**：所有 `on*` 事件监听桥接必须返回幂等清理回调 `() => void`，防止长驻窗口反复注册监听器泄漏；违反可通过核对 `src/preload/namespaces/*.api.ts` 与 `DesktopEventSubscriptions` 接口检出。
- **`src/shared/` 纯净同构**：保持 `proto-loader.ts` 为纯常量与 `import type` 导出（如 `VERDOR_METADATA_KEYS`、`PROTO_LOADER_OPTIONS`），确保 Vite 浏览器打包与 Vitest `node` 测试均可无错加载；违反会在 `pnpm run build:renderer` 或 `rg` 检查时立即暴露。
- **生成类型单一真源**：`src/shared/gen/`（10 份生成 `.ts`）由 `pnpm run proto:gen` 从 `proto/verdor/core/v1/*.proto` 生成，禁止手改；同步后端协议时需先更新 `.proto` 文件并重跑 `proto:gen`。

## 验证

- 执行 `pnpm run typecheck && pnpm run build:electron` 与 `rg -n "from ['\"](node:|electron|fs|path|os|child_process)" src/shared/`（应无匹配），并跑 `pnpm test` 覆盖 `tests/unit/renderer/contract-proto-v2.test.ts`。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [preload 知识索引](../../src/preload/INITDEEP.md)
- [shared 知识索引](../../src/shared/INITDEEP.md)

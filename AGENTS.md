<!-- init-deep:synced@ba89e3b -->

# VerdorDesktop

幽篁（Verdor）的 Electron 45 + React 19 + TypeScript 桌面壳与纯 Web SPA 双运行时前端，使用 `pnpm` 管理依赖与构建。

## 工作前

- 严格保持 `main` / `preload` / `shared` / `renderer` 隔离：`renderer` 统一走 `@/platform`（禁直访 `window.verdor`），`preload` 禁暴露裸 `ipcRenderer`，`shared` 零 Node/Electron/DOM 依赖，禁止手改 `src/shared/gen/`（改 `proto/` 后跑 `pnpm run proto:gen`）。
- 常用校验：`pnpm run typecheck`、`pnpm run build`、`pnpm test`、`pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts`。

## 按需阅读

- 初次了解目录、代码地图与修改入口：[项目知识索引](./INITDEEP.md)。进入各层时按需读取对应 `INITDEEP.md`（`main` / `preload` / `shared` / `renderer` / `tests`）。
- 改变进程隔离、IPC 契约或双运行时边界：[架构总览](./ARCHITECTURE.md)；依主题沿文中链接读取具体层级文件。

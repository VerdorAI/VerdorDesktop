<!-- init-deep:synced@f703a5ea -->

# VerdorDesktop

幽篁（Verdor）的 Electron 45 + React 19 + TypeScript 桌面壳与纯 Web SPA 双运行时前端，使用 `pnpm` 管理依赖与构建。

## 工作前

- 严格保持 `main` / `preload` / `shared` / `renderer` 隔离：`renderer` 统一走 `@/platform`（禁直访 `window.verdor`），`preload` 禁暴露裸 `ipcRenderer`，`shared` 零 Node/Electron/DOM 依赖，禁止手改 `src/shared/gen/`（改 `proto/` 后跑 `pnpm run proto:gen`）。
- UI 改动硬门禁：须遵守 `../VerdorDocument/engineering/spec/0007-product-user-facing-interface-and-ux-writing.md`（L0–L2 零工程黑话/Spec-Speak/原型模拟开关，底层排障下沉 L3 命令面板诊断弹窗或错误折叠区，测试用 `data-slot`/合规文案）与 `../VerdorDocument/engineering/spec/0008-product-ui-ux-motion-and-philosophy-sop.md`（100% 语义 Token、6 级 `--z-*`、全局壳体与 UI 控件默认 `user-select: none` 仅内容/输入域显式 `select-text`、未另行说明的视图/内容切换默认采用纯原地高斯模糊 `radiusPx <= 3.5px` / `yPx = 0` 且不无故变动已有稳定模块、零 `transition-all` 与入场 `ease-in`、实机双主题复核）。
- 依赖库治理硬门禁：须遵守 `../VerdorDocument/engineering/spec/0009-stack-dependency-governance-and-oss-reuse.md` 与 `../VerdorDocument/engineering/spec/0011-stack-desktop-library-registry.md`（优先复用已登记开源底座、严禁擅自 `pnpm add`/改 `package.json` 引入未评审依赖；Headless UI 原语统一 `@base-ui/react`（`package.json` 直接依赖与 `src/` 源码已完成 `@radix-ui/*` 清零，严禁重新引入，仅锁定的 `cmdk` 在锁文件中保留传递依赖），动效统一 `motion/react`（`m.*` + `<LazyMotion strict>`，严禁 `framer-motion` 与渲染层导入未裁剪 `motion`））。
- 常用校验：`pnpm run check:i18n`、`pnpm run check:ui-sop`、`pnpm run typecheck`、`pnpm run build`、`pnpm exec vitest run tests/unit`、`pnpm test`、`pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts`。

## 按需阅读

- 初次了解目录、代码地图与修改入口：[项目知识索引](./INITDEEP.md)。进入各层时按需读取对应 `INITDEEP.md`（`main` / `preload` / `shared` / `renderer` / `native` / `tests`）。
- 改变进程隔离、IPC 契约或双运行时边界：[架构总览](./ARCHITECTURE.md)；依主题沿文中链接读取具体层级文件。

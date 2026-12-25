<!-- init-deep:synced@0315bd3 -->

# renderer · 知识索引

## 概述

`VerdorDesktop` 的前端单页应用（React 19 + TanStack Router Hash 路由 + Zustand 5 + Tailwind CSS v4 + Motion），打包产物为 `dist/renderer/`，同时运行于 Electron 沙盒渲染窗口与纯浏览器 Web SPA 两种宿主环境。

## 目录结构

```text
src/renderer/
├── main.tsx        # React 19 客户端挂载入口
├── app/            # App.tsx、Providers.tsx（LazyMotion/流订阅/状态水合）、ErrorBoundary.tsx、routes.tsx、layout/（WorkbenchShell / WelcomeStage）
├── platform/       # 双运行时适配（ElectronIpcAdapter / WebConnectAdapter / WebHubClient）与能力矩阵
├── stores/         # Zustand 5 八域全局状态树（connection / session / workspace / ui / project / plugin / browser / terminal）
├── entities/       # 跨 Feature 领域实体（harness / live-overview / timeline 归约与 60fps 批处理）
├── components/     # 跨业务基础组件（含 label-drag 顶部悬浮拖拽回收坞 LabelTrashDropDock）、四层 Markdown 引擎、多色图标网关与 @base-ui/react 原语
├── features/       # 垂直业务特性模块（connection / chat-timeline / composer / right-side / plugins 10 项开放 SDUI 原语 / settings / hub ...）
├── lib/            # 纯前端工具库（motion.ts 动效预算、fonts/ 三域字体适配、keybindings.ts 快捷键、format.ts、utils.ts）
├── styles/         # Tailwind v4 globals.css、markdown.css、fonts.css 与双配色四主题（themes/ 琴漆朱批 & 月下竹影 × 明暗，含绛梅紫棠插件胶囊色）
└── assets/         # 内嵌字体（JetBrainsMono / allura-verdor）与静态矢量图标（icons/）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改根路由、工作台壳层或冷启动舞台 | `app/` (`routes.tsx` / `Providers.tsx` / `layout/`) | Hash 路由守卫、双侧弹簧滑移安全走廊与流式建会欢迎页 |
| 切换双端能力或接入新接口 | [`platform/INITDEEP.md`](./platform/INITDEEP.md) | 统一经 `getVerdorClient()` 与 `getPlatformCapabilities()` |
| 修改前端状态切片或帧归约 | [`stores/INITDEEP.md`](./stores/INITDEEP.md) | 8 个 Zustand Store 切片与纯函数辅助 |
| 修改基础原语、Markdown 引擎或图标网关 | [`components/INITDEEP.md`](./components/INITDEEP.md) | `@base-ui/react`、`VerdorMarkdown`、`aiBrandRegistry` / `fileTypeIconRegistry` |
| 开发或修改业务功能面板 | [`features/INITDEEP.md`](./features/INITDEEP.md) | 按 14 个业务领域垂直隔离 |
| 调整时间线归约器、实况看板选择器或 Harness 矩阵 | `entities/` (`timeline/` / `live-overview/` / `harness/`) | 纯函数领域逻辑，支持 Node 环境单测直接验证 |
| 调整字体适配、快捷键栈或动效预算 | `lib/` (`fonts/` / `keybindings.ts` / `motion.ts`) | 三域字体解析、单层 `Escape` 栈与高斯模糊上限守卫 |
| 调整双主题配色、排版样式或 Z-index 阶梯 | `styles/` (`globals.css` / `markdown.css` / `themes/`) | 6 级 `--z-*` 变量与 `--verdor-radius-*` 七档圆角唯一真源 |

## 约定

- **零原生直连**：渲染层任何代码严禁直接访问 `window.verdor`（仅 `platform/` 适配实现除外）、Node 内置模块或 `electron`，统一经 `@/platform` 调用；
- **UI 与写作 SOP 硬门禁**：遵守 `scripts/check-ui-sop.mjs` 规则 A–G（L0–L2 禁用工程黑话、6 级 `--z-*`、禁止未豁免硬编码 Hex、禁 `transition-all`/入场 `ease-in`、严禁 `@radix-ui/*` 与 `framer-motion`、全局 `user-select: none` 仅内容/输入域放行、七档 `--verdor-radius-*` 圆角）；
- **路径别名与同构构建**：内部使用 `@/*` 指向 `src/renderer/*`，共享契约使用 `@shared/*` 指向 `src/shared/*`，所有 `features/` / `stores/` / `entities/` 必须兼容 `vite build`（`chrome130` 目标）与 Vitest `node` 单测环境。

## 反模式

- 在 `renderer/` 中直接访问 `window.verdor` 绕过 `getVerdorClient()`，或绕过 `<LazyMotion strict>` 直接导入未裁剪 `motion`；
- 在通用组件 `components/` 或 `entities/` 中反向耦合具体业务 `features/`；
- 在 `styles/` 之外直接硬编码十六进制色值或组件局部覆写 `--radius`。

## 调试路径

1. **路由跳转或连接重定向异常** → 查 `app/routes.tsx` 中的连接守卫与 Search 校验器；
2. **UI 规范门禁或构建异常** → 运行 `pnpm run check:ui-sop && pnpm run typecheck && pnpm run build:renderer`（开发端口 `5173`，见 `../../vite.config.mts`）；
3. **测试验证** → 运行 `pnpm test` 覆盖 `tests/unit/renderer/*.test.{ts,tsx}`。

## 引用

- [components 知识索引](./components/INITDEEP.md) — 基础 UI 原语、四层 Markdown 引擎与分层多色图标网关
- [platform 知识索引](./platform/INITDEEP.md) — 双运行时平台适配、Web Hub E2EE 中继与能力矩阵
- [stores 知识索引](./stores/INITDEEP.md) — 8 个 Zustand 状态域、会话帧批处理与切片约定
- [features 知识索引](./features/INITDEEP.md) — 14 个垂直业务特性模块与跨组件协作边界

<!-- init-deep:synced@f703a5ea -->

# renderer · 知识索引

## 概述

`VerdorDesktop` 的前端单页应用（React 19 + TanStack Router Hash 路由 + Zustand 5 + Tailwind CSS v4 + Motion + i18next），打包产物为 `dist/renderer/`，同时运行于 Electron 沙盒渲染窗口与纯浏览器 Web SPA 两种宿主环境。

## 目录结构

```text
src/renderer/
├── main.tsx        # React 19 主工作台挂载入口（先初始化双语 i18n，再挂载根应用）
├── plugin-window-host/ # 独立多页轻壳入口（plugin-window.html）：PanelWindowShell / OverlayWindowShell / PopoverWindowShell / WindowHostBridge / 零重型依赖 SDUI 轻壳渲染器
├── app/            # App.tsx、Providers.tsx（LazyMotion/流订阅/状态水合）、NotificationsCoordinator.tsx、ErrorBoundary.tsx、routes.tsx、layout/（WorkbenchShell / WelcomeStage / WorkbenchAmbientCanvas / CorridorMotion）
├── platform/       # 双运行时适配（ElectronIpcAdapter / WebConnectAdapter / WebHubClient）与能力矩阵
├── stores/         # Zustand 5 十五域状态库（connection / session / workspace / ui / project / workspace-canvas / plugin / market / browser / terminal / computer / artifact / archive / automation / usage）与跨库协调器
├── entities/       # 跨 Feature 领域实体（harness / live-overview / timeline 归约与 60fps 批处理）
├── components/     # 跨业务基础组件（ui / common / code-editor / markdown / markdown-editor / find-bar / icons / label-drag / layout）
├── features/       # 20 个垂直业务特性模块（connection / chat-timeline / composer / approval / right-side / projects / artifacts / automation / market / usage / archive / plugins / settings / sidebar / terminal ...）
├── i18n/           # index.ts（i18next + react-i18next 按语种懒加载 11 个命名空间 JSON）与 useAppTranslation.ts
├── lib/            # 纯前端工具库（motion.ts 唯一弹簧真源、fonts/ 三域字体、syntax-palette/ OKLCH 语法色盘、keybindings.ts、presentError.ts、formatIntl.ts、electronOverlayPortal.ts、notchThemeSampler.ts、rendererLogBuffer.ts）
├── styles/         # Tailwind v4 globals.css、markdown.css、fonts.css 与双配色四主题（themes/ 月下竹影 moon-grove & 琴漆朱批 qinqi-seal × 明暗）
└── assets/         # 内嵌字体（fonts/）与静态矢量图标（icons/）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改根路由、一级板块入口或工作台壳层 | `app/` (`routes.tsx` / `Providers.tsx` / `NotificationsCoordinator.tsx` / `layout/`) | Hash 路由守卫、`/nodes/$nodeId/{projects,artifacts,automations,market,usage,settings,workspace}` 与双侧弹簧安全走廊 |
| 切换双端能力、定向节点调用或接入新接口 | [`platform/INITDEEP.md`](./platform/INITDEEP.md) | 统一经 `getVerdorClient()`、`forNode(nodeId)` 与 `getPlatformCapabilities()` |
| 修改前端状态切片、多设备分桶或帧归约 | [`stores/INITDEEP.md`](./stores/INITDEEP.md) | 15 个 Zustand Store 切片与无循环协调桥接 |
| 修改无头原语、代码/Markdown 编辑器或图标网关 | [`components/INITDEEP.md`](./components/INITDEEP.md) | `@base-ui/react`、CodeMirror 6、Tiptap v3、`VerdorMarkdown`、`FloatingFindBar` 与多色图标网关 |
| 开发或修改业务功能面板 | [`features/INITDEEP.md`](./features/INITDEEP.md) | 按 20 个垂直业务域隔离组织（含 `plugins/` `SduiSpriteSheetNode` 与纯 Web `PluginFloatingPanelLayer`） |
| 修改插件独立窗口轻壳与 `WindowHostBridge` | `plugin-window-host/` (`PanelWindowShell` / `OverlayWindowShell` / `PopoverWindowShell` / `windowBridge.ts`) | 经 `vite.config.mts` 双多页入口打包至 `dist/renderer/plugin-window.html`，零编辑器/图表/终端重型 chunk 混入 |
| 修改前端双语切换或报错文案映射 | `i18n/` (`index.ts` / `useAppTranslation.ts`) · `lib/presentError.ts` | 消费 `@shared/i18n/locales/{zh-CN,en-US}/*.json`，`react-i18next` 仅限本层导入 |
| 调整时间线归约器、实况看板选择器或 Harness 矩阵 | `entities/` (`timeline/` / `live-overview/` / `harness/`) | 纯函数领域逻辑，支持 Node 环境单测直接验证 |
| 调整弹簧真源、OKLCH 语法色盘、字体或快捷键栈 | `lib/` (`motion.ts` / `syntax-palette/` / `fonts/` / `keybindings.ts`) | `motion.ts` 为全仓唯一物理弹簧参数真源（`SPRING_VELVET_*`） |
| 调整双配色四主题、排版样式或 Z-index 阶梯 | `styles/` (`globals.css` / `markdown.css` / `themes/`) | 6 级 `--z-*` 变量与 `--verdor-radius-*` 七档圆角唯一真源 |

## 约定

- **零原生直连**：渲染层任何代码严禁直接访问 `window.verdor`（仅 `platform/` 适配实现除外）、Node 内置模块或 `electron`，统一经 `@/platform` 调用；
- **UI SOP 规则 A–I 与双语门禁**：遵守 `scripts/check-ui-sop.mjs` 规则 A–I（L0–L2 禁用工程黑话、6 级 `--z-*`、禁止未豁免硬编码 Hex、禁 `transition-all`/独立 `ease-in`、严禁 `@radix-ui/*` 与 `framer-motion`、全局 `user-select: none` 仅内容/输入域放行、七档 `--verdor-radius-*` 圆角、严禁废止的 `--popover-footer/rail/hairline/subsurface`、严禁业务组件私写 `stiffness:`/`damping:`）；用户可见文案须纳入 `zh-CN`/`en-US` 对称词典并通过 `pnpm run check:i18n`；
- **路径别名与同构构建**：内部使用 `@/*` 指向 `src/renderer/*`，共享契约使用 `@shared/*` 指向 `src/shared/*`，所有 `features/` / `stores/` / `entities/` 必须兼容 `vite build`（`chrome130` 目标，含 Tier 2 图标虚拟拆包）与 Vitest `node` 单测环境。

## 反模式

- 在 `renderer/` 中直接访问 `window.verdor` 绕过 `getVerdorClient()`，或绕过 `<LazyMotion strict>` 导入未裁剪 `motion`；
- 在通用组件 `components/` 或 `entities/` 中反向耦合具体业务 `features/`；
- 在 `styles/` 之外硬编码十六进制色值、局部覆写 `--radius`，或在 `lib/motion.ts` 之外硬编码物理弹簧参数。

## 调试路径

1. **路由跳转、多设备视角或连接重定向异常** → 查 `app/routes.tsx` 的连接守卫、`Search` 校验器与 `useConnectionStore`；
2. **UI 规范、双语或构建异常** → 依次执行 `pnpm run check:i18n && pnpm run check:ui-sop && pnpm run typecheck && pnpm run build:renderer`（开发端口 `5173`，见 `../../vite.config.mts`）；
3. **测试验证** → 运行 `pnpm exec vitest run tests/unit/renderer tests/unit/i18n`。

## 引用

- [components 知识索引](./components/INITDEEP.md) — `@base-ui/react` 原语、代码/Markdown 编辑器、查找栏、标签拖拽与图标网关
- [platform 知识索引](./platform/INITDEEP.md) — 双运行时平台适配、多设备 `forNode`、Web Hub E2EE 中继与能力矩阵
- [stores 知识索引](./stores/INITDEEP.md) — 15 个 Zustand 状态域、多设备分桶与跨库协调器
- [features 知识索引](./features/INITDEEP.md) — 20 个垂直业务特性模块与跨组件协作边界

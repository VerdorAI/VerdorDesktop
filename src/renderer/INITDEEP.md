<!-- init-deep:synced@ba89e3b -->

# renderer · 知识索引

## 概述

`VerdorDesktop` 的前端单页应用（React 19 + TanStack Router Hash 路由 + Zustand 5 + Tailwind CSS v4），打包产物为 `dist/renderer/`，同时运行于 Electron 沙盒渲染窗口与纯浏览器 Web SPA 两种宿主环境。

## 目录结构

```text
src/renderer/
├── app/            # App.tsx、Providers.tsx、ErrorBoundary.tsx、routes.tsx、layout/
├── platform/       # 双运行时适配（ElectronIpcAdapter / WebConnectAdapter）与能力矩阵
├── stores/         # Zustand 5 全局状态树（connection / session / workspace / ui / project / plugin ...）
├── entities/       # 跨 Feature 领域展示实体（harness / live-overview / timeline）
├── features/       # 13 个垂直业务特性模块（connection / chat-timeline / composer / right-side ...）
├── components/     # 跨业务基础组件（common / icons / layout / ui）
├── lib/            # 纯前端工具函数
├── styles/         # Tailwind v4 globals.css 与双主题（themes/）
└── assets/         # 静态图标资源（icons/）
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改根路由、布局壳或连接守卫 | `app/` (`routes.tsx` / `Providers.tsx` / `layout/`) | Hash 路由树与 Search 参数校验 |
| 切换双端能力或接入新接口 | [`platform/INITDEEP.md`](./platform/INITDEEP.md) | 统一经 `getVerdorClient()` 与 `getPlatformCapabilities()` |
| 修改前端状态切片或帧归约 | [`stores/INITDEEP.md`](./stores/INITDEEP.md) | Zustand 切片与纯函数归约器 |
| 开发或修改业务功能面板 | [`features/INITDEEP.md`](./features/INITDEEP.md) | 按 13 个业务领域垂直隔离 |
| 调整双主题配色或全局样式 | `styles/globals.css` + `styles/themes/` | Tailwind CSS v4 入口 |

## 约定

- **零原生直连**：渲染层任何代码严禁直接访问 `window.verdor`、Node 内置模块或 `electron`，统一经 `@/platform` 调用；
- **路径别名**：渲染层内部使用 `@/*` 指向 `src/renderer/*`，共享契约与生成类型使用 `@shared/*` 指向 `src/shared/*`；
- **同构构建边界**：所有 `features/` / `stores/` 必须兼容 `vite build`（`chrome130` 目标）与 Vitest `node` 单测环境。

## 反模式

- 在 `renderer/` 中使用 `window.verdor` 绕过 `getVerdorClient()`；
- 在通用组件 `components/` 或 `entities/` 中反向耦合具体业务 `features/`。

## 调试路径

1. **路由跳转或连接重定向异常** → 查 `app/routes.tsx` 中的连接守卫与 Search 校验器；
2. **UI 构建与分包异常** → 核查 `../../vite.config.mts`（开发端口 `5173`）并运行 `pnpm run typecheck && pnpm run build:renderer`；
3. **测试验证** → 运行 `pnpm test` 覆盖 `tests/unit/renderer/*.test.ts`。

## 引用

- [platform 知识索引](./platform/INITDEEP.md) — 双运行时平台适配、能力矩阵与 Web 诚实降级
- [stores 知识索引](./stores/INITDEEP.md) — Zustand 状态树、会话时间线归约与切片约定
- [features 知识索引](./features/INITDEEP.md) — 13 个垂直业务特性模块与跨组件协作边界

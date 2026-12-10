<!-- init-deep:synced@0315bd3 -->

# stores · 知识索引

## 概述

`VerdorDesktop` 的 Zustand 5 前端状态管理中心，按连接、会话时间线、工作区、UI 偏好与布局、项目库、终端、浏览器与插件共 8 个域拆分，负责消费平台适配层流事件并驱动响应式 UI 刷新。

## 目录结构

```text
src/renderer/stores/
├── index.ts             # 8 个 Store 的统一导出汇总
├── connection.store.ts  # 节点连接状态、本地探测、三模式拨号调度与 Hub 多槽位接入
├── session.store.ts     # 会话列表、流式帧合并与历史分页（核心逻辑拆分至 session/）
├── session/             # bootstrap.ts（流式建会）、helpers.ts（20ms 批处理与分组）、types.ts
├── workspace.store.ts   # 工作区文件树、Git/Worktree、Diff LRU 调度与跨栏打开（拆分至 workspace/）
├── workspace/           # diffScheduler.ts（并发调度）、helpers.ts、pathResolver.ts（跨挂载路径解析）
├── project.store.ts     # 虚拟项目空间与 ProjectMount 状态
├── ui.store.ts          # 侧栏、右侧双分栏/悬浮看板、设置大卡片、字体/主题/快捷键偏好（拆分至 ui/）
├── ui/                  # constants.ts、geometry-helpers.ts、pane-helpers.ts、preferences-sidebar.slice.ts、right-panes.slice.ts、store.ts、types.ts
├── plugin.store.ts      # 插件列表、视图缓存与信任状态（拆分至 plugin/）
├── plugin/              # helpers.ts、types.ts
├── browser.store.ts     # 多标签 WebContentsView / Web 降级浏览导航态同步
└── terminal.store.ts    # xterm 交互终端会话与背景任务绑定
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改连接生命周期、重连或 Hub 切换 | `connection.store.ts` | 对接 `../platform/INITDEEP.md` 的 `getVerdorClient()` |
| 调整会话时间线帧归约或流式建会 | `session.store.ts` + `session/` | 重点关注 `bootstrap.ts`、增量流帧、历史懒加载与子会话隔离 |
| 修改工作区文件树、Diff 调度或跨挂载路径 | `workspace.store.ts` + `workspace/` | `diffScheduler.ts` 控制并发与取消，`pathResolver.ts` 解析虚拟项目路径 |
| 调整侧栏、右栏分屏/Sheet 几何或偏好切片 | `ui.store.ts` + `ui/` | 持久化偏好字段须与 `shared/types/preferences.ts` 及主进程 `store-sanitize.ts` 对齐 |
| 修改多标签浏览器导航与保活状态 | `browser.store.ts` | 对应 `tests/unit/renderer/right-browser-tab.test.ts` |
| 修改虚拟项目与挂载操作 | `project.store.ts` | 对应 `tests/unit/renderer/project.store.test.ts` |

## 约定

- 所有 Store 仅通过 `../platform/INITDEEP.md` 暴露的 `getVerdorClient()` 与平台交互，不直接接触 `window.verdor` 或 Node API；
- 复杂 Store（`session`、`workspace`、`ui`、`plugin`）按切片与纯辅助函数拆分到同名子目录，保证单测可在 `node` 环境下脱离 DOM 直接验证；
- React 组件订阅 Store 时必须选取细粒度基础字段或稳定引用切片，流式期间保持 `committedTurns` 原数组引用不变；
- 订阅型 `on*` 监听器须妥善保存返回的注销函数并在断开/重连时清理，避免重复挂载产生重复帧。

## 反模式

- 在 UI 组件中直接 `mutate` Zustand 内部数组/对象引用绕过切片 action，或在 Selector 中每次返回新建对象/数组字面量；
- 修改持久化偏好字段（含主题、字体、快捷键、看板放置等）却不同步 `shared/types/preferences.ts` 与主进程 `store-sanitize.ts` 白名单。

## 调试路径

1. **流式回复卡顿或顺序错乱** → 检查 `session/`、`../entities/timeline/` 及 `tests/unit/renderer/timeline-reducer-*.test.ts`；
2. **偏好刷新后丢失** → 核查 `ui/preferences-sidebar.slice.ts`、`shared/types/preferences.ts` 与 `main/storage/store-sanitize.ts` 三处字段一致性；
3. **跨挂载或工作区外文件打开异常** → 检查 `workspace/pathResolver.ts` 与 `tests/unit/renderer/workspace-relative-link-resolver.test.ts`。

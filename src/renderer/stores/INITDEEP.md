<!-- init-deep:synced@ba89e3b -->

# stores · 知识索引

## 概述

`VerdorDesktop` 的 Zustand 5 前端状态管理中心，按连接、会话时间线、工作区、UI 偏好与布局、项目库、终端、浏览器、插件与桌面宠物等域拆分，负责消费平台适配层流事件并驱动响应式 UI 刷新。

## 目录结构

```text
src/renderer/stores/
├── index.ts             # Store 统一导出汇总
├── connection.store.ts  # 节点连接状态、本地探测与三模式拨号调度
├── session.store.ts     # 会话列表与当前流调度（核心归约拆分至 session/）
├── session/             # 会话帧归约器、子会话与流式状态切片
├── workspace.store.ts   # 工作区文件树、Git/Worktree 与检视器页签（拆分至 workspace/）
├── workspace/           # 工作区与文件状态子模块
├── project.store.ts     # 虚拟项目空间与 ProjectMount 状态
├── ui.store.ts          # 侧栏、浮层、主题与偏好状态（切片拆分至 ui/）
├── ui/                  # constants.ts、preferences-sidebar.slice.ts、store.ts、types.ts
├── plugin.store.ts      # 插件列表、视图缓存与信任状态（拆分至 plugin/）
├── plugin/              # 插件视图与实况状态子模块
├── browser.store.ts     # 主窗口原生 WebContentsView 槽位与导航态同步
├── terminal.store.ts    # xterm 交互终端会话与背景任务绑定
└── pet.store.ts         # 桌面宠物浮窗状态
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改连接生命周期与重连状态 | `connection.store.ts` | 对接 `../platform/INITDEEP.md` 的 `getVerdorClient()` |
| 调整会话时间线帧归约逻辑 | `session.store.ts` + `session/` | 重点关注增量流帧、断流重同步与子会话 |
| 修改工作区面板与 Git 状态 | `workspace.store.ts` + `workspace/` | 包含右栏变化、工作树与检查器页签 |
| 调整侧栏偏好或界面切片 | `ui.store.ts` + `ui/` | 持久化偏好字段须与主进程 `store-sanitize.ts` 对齐 |
| 修改虚拟项目与挂载操作 | `project.store.ts` | 对应测试 `tests/unit/renderer/project.store.test.ts` |

## 约定

- 所有 Store 仅通过 `../platform/INITDEEP.md` 暴露的 `getVerdorClient()` 与平台交互，不直接接触 `window.verdor` 或 Node API；
- 复杂 Store（`session`、`workspace`、`ui`、`plugin`）按切片与纯归约器拆分到同名子目录，保证单测可在 `node` 环境下脱离 DOM 直接验证；
- 订阅型 `on*` 监听器须妥善保存返回的注销函数并在断开/重连时清理，避免重复挂载产生重复帧。

## 反模式

- 在 UI 组件中直接 `mutate` Zustand 内部数组/对象引用绕过切片 action；
- 修改持久化偏好字段却不更新 `shared/types/preferences.ts` 与主进程 `store-sanitize.ts` 白名单。

## 调试路径

1. **流式回复卡顿或顺序错乱** → 检查 `session/` 下时间线归约器及对应的 `timeline-reducer-*.test.ts`；
2. **偏好刷新后丢失** → 核查 `ui/preferences-sidebar.slice.ts`、`shared/types/preferences.ts` 与 `main/storage/store-sanitize.ts` 三处字段一致性。

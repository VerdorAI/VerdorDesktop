<!-- init-deep:synced@f703a5ea -->

# stores · 知识索引

## 概述

`VerdorDesktop` 的 Zustand 5 前端状态管理中心，按连接、会话、工作区、UI 壳层、项目库、项目管理画板、插件、市场、终端、内置浏览器、电脑控制、产物版本库、归档箱、自动化与用量共 15 个业务状态库组织，辅以跨库无循环协调模块，负责消费平台适配层事件流并驱动多设备协同界面更新。

## 目录结构

```text
src/renderer/stores/
├── index.ts                         # 核心 Store 聚合导出（archive/artifact/market/workspace-canvas 等新库支持按子路径直引）
├── connection.store.ts              # 多设备并行连接池、本地探活、智能选路策略、视角/焦点不变量与 Harness 矩阵
├── session.store.ts                 # 会话树、20ms 窗口流式帧合流、历史水合、续话与审批队列（拆分至 session/）
├── session/                         # bootstrap.ts（流式建会）、helpers.ts（批处理与分组）、types.ts
├── workspace.store.ts               # Git 变更、Worktree、Skills/Slash 补全、Diff 调度与批注队列（拆分至 workspace/）
├── workspace/                       # diffScheduler.ts（并发调度）、diffSync.ts（增量同步）、helpers.ts、pathResolver.ts
├── ui.store.ts                      # 主题/双配色、三域字体、动效、侧栏、右侧双分栏、Sheet 几何与浮层遮挡（拆分至 ui/）
├── ui/                              # boardVisibility.ts、constants.ts、geometry-helpers.ts、pane-helpers.ts、preferences-sidebar.slice.ts、right-panes.slice.ts、store.ts、types.ts
├── project.store.ts                 # 虚拟项目空间（p/<hash>）、已登记仓库库与多挂载聚焦（辅以 project.presets.ts）
├── workspace-canvas.store.ts        # 「项目」板块（/nodes/$nodeId/projects）多设备聚合画板状态库
├── plugin.store.ts                  # 插件清单治理、SDUI 增量视图缓存与 UI Effect 协调（拆分至 plugin/）
├── plugin/                          # helpers.ts、types.ts
├── market.store.ts                  # 「市场」单机目标操作状态库（按所选设备浏览/安装/管理源）
├── browser.store.ts                 # 右侧内嵌浏览器多标签导航、按会话分桶与懒加载状态机
├── terminal.store.ts                # 后台任务分桶列表、只读历史日志分片与交互式 PTY 终端实例
├── computer.store.ts                # 本地电脑控制窗口预锁定、活跃租约与 120s 交还提醒状态库
├── artifact.store.ts                # 产物多设备分桶版本库、本地缓存降级、占用锁与统一评论线程状态库
├── archive.store.ts                 # 当前设备归档箱（仅采信服务端响应，绝不本地持久化归档标记）
├── automation.store.ts              # 常驻自动化计划与运行记录多设备聚合状态库
├── usage.store.ts                   # 订阅配额与本地 SQLite 用量多设备聚合状态库
├── activeSessionBridge.ts           # 零依赖活跃会话复合键读取桥接（阻断 plugin/connection ↔ session 循环导入）
├── right-side-sanitizer.ts          # 会话级 Right Side 默认模板生成与跨会话兼容净化引擎
├── right-side-session.coordinator.ts # 会话级 Right Side 协作状态协调器
├── session-recap.ts                 # 会话回顾状态资源管理器（独立于消息历史，仅顶栏与悬浮详情订阅）
└── session-title.ts                 # 会话标题就地重命名与校验协调工具
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 修改多设备连接池、聚焦切换或智能选路状态 | `connection.store.ts` | 对接 [`../platform/INITDEEP.md`](../platform/INITDEEP.md) 的 `getVerdorClient()` 与 `devices` 命名空间 |
| 调整会话流式归约、流式建会或续话状态 | `session.store.ts` + `session/` | 重点关注 `bootstrap.ts`、20ms 批处理、`committedTurns`/`activeTurn` 隔离与子会话归属 |
| 修改文件树、Diff 同步调度或跨挂载路径解析 | `workspace.store.ts` + `workspace/` | `diffScheduler.ts` 控并发，`diffSync.ts` 做增量对比，`pathResolver.ts` 解析跨挂载路径 |
| 调整侧栏、右栏分屏/会话模板或 UI 偏好切片 | `ui.store.ts` + `ui/` + `right-side-session.coordinator.ts` | 持久化字段须与 `shared/types/preferences.ts` 及主进程 `store-sanitize.ts` 白名单同步 |
| 修改产物版本库、归档箱、市场、自动化或用量状态 | `artifact.store.ts` / `archive.store.ts` / `market.store.ts` / `automation.store.ts` / `usage.store.ts` | 多设备聚合库按 `nodeId` 分桶，调用 `client.forNode(nodeId)` 隔离请求 |
| 修改电脑控制租约或浏览器多标签状态 | `computer.store.ts` / `browser.store.ts` | 对应主进程 `computer` 与 `browser` IPC 事件流 |

## 约定

- 所有 Store 仅通过 [`../platform/INITDEEP.md`](../platform/INITDEEP.md) 的 `getVerdorClient()` 与平台交互，严禁直访 `window.verdor` 或 Node API；多设备异步请求必须经 `client.forNode(nodeId)` 锁定目标节点；
- 复杂 Store（`session`、`workspace`、`ui`、`plugin`）按切片与纯辅助函数拆至同名子目录，确保可在 Vitest `node` 环境下脱离 DOM 独立单测；
- React 组件订阅 Store 时须选取细粒度基础字段或稳定引用切片，禁止在 Selector 中返回每次新建的对象/数组字面量，流式期间保持 `committedTurns` 原引用不变；
- 跨 Store 轻量读取当前会话标识时须经 `activeSessionBridge.ts` 阻断循环依赖；连接断开时须在 `Providers.tsx` 中统一触发各库 `reset()` 与订阅注销。

## 反模式

- 在组件渲染函数体内直接调用 Store 写 action 或原地 `mutate` 状态数组/对象引用；
- 新增持久化 UI 偏好字段（如语言、双配色、字体、通知策略、看板位置）却遗漏 `shared/types/preferences.ts` 与 `main/storage/store-sanitize.ts` 清洗白名单；
- 在 `archive.store.ts` 中本地缓存归档状态替代服务端真源，或在断连切换设备时未清理旧 `on*` 注销函数导致重复帧。

## 调试路径

1. **流式回复卡顿、丢帧或错序** → 检查 `session/`、`../entities/timeline/` 及 `tests/unit/renderer/timeline-reducer-*.test.ts`；
2. **多设备切换后状态串扰** → 检查对应 Store 是否按 `nodeId` 分桶、使用 `client.forNode(nodeId)` 以及 `Providers.tsx` 断连重置链路；
3. **偏好重启后丢失** → 核对 `ui/preferences-sidebar.slice.ts`、`shared/types/preferences.ts`、`main/storage/store-sanitize.ts` 与 `platform/web/storage.ts` 四处白名单一致性。

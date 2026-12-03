/**
 * `[Renderer]` 幽篁桌面端渲染进程 Zustand 全局状态管理统一导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程（浏览器 / Electron 沙盒视图），依托 Zustand v5 按业务域
 * 划分为七个高内聚状态库，与路由层及平台适配器（Electron IPC / 纯 Web Connect-Web）解耦协作。
 *
 * ## 状态域职责划分
 *
 * - 连接域（`./connection.store`）：{@link useConnectionStore}、{@link deriveNodeIdFromConnection}，
 *   维护多节点条目、当前激活节点、本地探活、远程配置档案与可用 Harness 列表；
 * - 会话域（`./session.store`）：{@link useSessionStore}、{@link groupSessionsByProject}，
 *   管理会话摘要树、20ms 窗口流式帧合流、`committedTurns`/`activeTurn` 隔离及审批队列；
 * - 工作区域（`./workspace.store`）：{@link useWorkspaceStore}，
 *   维护 Git 变更状态、Worktree、`@` 路径补全缓存、代码引用胶囊及跨侧栏联动打开动作；
 * - 终端域（`./terminal.store`）：{@link useTerminalStore}，
 *   管理后台任务与交互式 PTY 终端实例、抽屉尺寸及视口占用同步；
 * - 壳层界面域（`./ui.store`）：{@link useUiStore}、{@link computeCorridorInsets}、
 *   {@link selectPaneOccludedForBrowser}，维护主题/动效、左侧边栏、右侧双分栏、Sheet 几何与全局浮层遮挡；
 * - 桌宠域（`./pet.store`）：{@link usePetStore}、{@link derivePetMoodFromAppState}，
 *   以零轮询事件驱动方式推导桌宠六态心情与气泡提示；
 * - 插件域（`./plugin.store`）：{@link usePluginStore}，
 *   管理插件清单、信任审批、SDUI 视图缓存增量协商与 `ui.right_side@v1` 槽位同步。
 *
 * ## 订阅稳定性与渲染外调用约束
 *
 * - **Selector 引用稳定性**：React 组件订阅 Store 时必须选取细粒度基础字段或保持稳定引用的切片
 *   （例如 `useSessionStore((s) => s.committedTurns)`），禁止在 Selector 中每次返回新创建的对象或数组字面量；
 * - **渲染外读写规则**：严禁在 React 组件渲染函数体内直接调用 Store 修改动作；但在全局事件监听、
 *   `Providers` 推送流回调、快捷键处理器以及路由 `beforeLoad` 守卫中，应通过
 *   `store.getState()` 直接读取最新快照或派发动作。
 *
 * ## 断连重置与生命周期清理
 *
 * 当主连接状态迁移至 `'disconnected'` 时，`Providers` 会依次调用
 * {@link useSessionStore}、{@link useWorkspaceStore}、{@link useTerminalStore} 与 {@link usePluginStore}
 * 的 `reset()` 方法，清理流式批处理器定时任务、注销右侧栏插件槽位并清空会话与缓存数据。
 *
 * @packageDocumentation
 */

export * from './connection.store';
export * from './session.store';
export * from './workspace.store';
export * from './terminal.store';
export * from './ui.store';
export * from './pet.store';
export * from './plugin.store';
export * from './project.store';
export * from './browser.store';

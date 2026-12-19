/**
 * `[Renderer]` 幽篁桌面端渲染进程 Zustand 全局状态管理统一导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程（浏览器 / Electron 沙盒视图），依托 Zustand v5 按业务域
 * 划分为八个高内聚状态库，与路由层及平台适配器（Electron IPC / 纯 Web Connect-Web）解耦协作。
 * 对应设计与规范见 `design/0006`、`design/0007`、`design/0008`、`design/0011`、`design/0013`、
 * `design/0016`、`design/0020`、`design/0022`、`design/0024`、`design/0038`、`spec/0005`、
 * `incidents/0004` 与 `incidents/0011`。
 *
 * ## 状态域职责划分
 *
 * - 连接域（`./connection.store`）：{@link useConnectionStore}、{@link deriveNodeIdFromConnection}，
 *   维护多节点条目、当前激活节点、本地探活、远程配置档案与可用 Harness 列表；
 * - 会话域（`./session.store`）：{@link useSessionStore}、{@link groupSessionsByProject}，
 *   管理会话摘要树、20ms 窗口流式帧合流、`committedTurns`/`activeTurn` 隔离、子代理关联与审批队列；
 * - 工作区域（`./workspace.store`）：{@link useWorkspaceStore}，
 *   维护 Git 变更状态、Worktree、`@` 路径补全缓存、代码引用胶囊及跨侧栏联动打开动作；
 * - 虚拟项目库域（`./project.store`）：{@link useProjectStore}，
 *   管理全局授权项目库、虚拟项目投影（`p/<hash>`）、多挂载聚焦状态与旧版节点降级；
 * - 终端域（`./terminal.store`）：{@link useTerminalStore}，
 *   管理后台任务与交互式 PTY 终端实例、抽屉尺寸及视口占用同步；
 * - 内置浏览器域（`./browser.store`）：{@link useBrowserStore}，
 *   管理右侧内置原生浏览器标签状态同步、页面导航与视口绑定（`design/0013`）；
 * - 壳层界面域（`./ui.store`）：{@link useUiStore}、{@link computeCorridorInsets}、
 *   {@link selectPaneOccludedForBrowser}，维护主题/字体/动效、左侧边栏、右侧双分栏、Sheet 几何与全局浮层遮挡；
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
 * {@link useSessionStore}、{@link useWorkspaceStore}、{@link useTerminalStore}、
 * {@link usePluginStore} 与 {@link useBrowserStore} 的 `reset()` 方法，清理流式批处理器定时任务、
 * 注销右侧栏插件槽位并清空会话、浏览器与缓存数据。
 *
 * @packageDocumentation
 */

export * from './connection.store';
export * from './session.store';
export * from './session-title';
export * from './workspace.store';
export * from './terminal.store';
export * from './ui.store';
export * from './plugin.store';
export * from './project.store';
export * from './browser.store';
export * from './right-side-sanitizer';
export * from './right-side-session.coordinator';
export * from './computer.store';
export * from './usage.store';
export * from './automation.store';

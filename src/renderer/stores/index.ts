/**
 * `[Renderer]` 幽篁桌面端渲染进程 Zustand 全局状态管理统一导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程（浏览器 / Electron 沙盒视图），依托 Zustand v5 按业务域
 * 划分为多组高内聚、按 `nodeId` 分桶隔离的状态库，与路由层及平台适配器（Electron IPC / 纯 Web Connect-Web）解耦协作。
 * 对应设计与规范见 `design/0006`、`design/0007`、`design/0008`、`design/0011`、`design/0013`、
 * `design/0016`、`design/0020`、`design/0022`、`design/0024`、`design/0038`、`design/0056`、
 * `design/0062`、`design/0063`、`design/0065`、`design/0085`、`design/0094`、`spec/0005`、
 * `incidents/0004`、`incidents/0011`、`incidents/0015`、`incidents/0016`、`incidents/0017` 与 `incidents/0018`。
 *
 * ## 状态域职责划分
 *
 * - 连接域（`./connection.store`）：{@link useConnectionStore}、{@link deriveNodeIdFromConnection}，
 *   维护多设备并行连接池、智能选路策略、节点级独立保活态与全局视角 `viewScope`；
 * - 会话域（`./session.store`）：{@link useSessionStore}、{@link groupSessionsByProject}，
 *   管理多设备会话摘要树、20ms 窗口流式帧合流、空闲稳态切会话 LRU、50Hz 审批引用恒等与子代理关联；
 * - 工作区域（`./workspace.store`）：{@link useWorkspaceStore}，
 *   维护按节点分桶的 Git 变更状态、Worktree、`@` 路径补全/目录/文件预览 LRU 缓存与跨侧栏联动动作；
 * - 虚拟项目库域（`./project.store`）：{@link useProjectStore}，
 *   管理全局授权项目库、虚拟项目投影（`p/<hash>`）、多挂载聚焦状态与虚拟工作区预设；
 * - 终端域（`./terminal.store`）：{@link useTerminalStore}，
 *   管理后台任务、异步调度只读历史与交互式 PTY 终端实例及视口占用同步；
 * - 内置浏览器域（`./browser.store`）：{@link useBrowserStore}，
 *   管理右侧内置原生浏览器多会话标签状态同步、空闲回收兜底与视口绑定（`design/0013`、`design/0063`）；
 * - 壳层界面与右侧协调域（`./ui.store`、`./right-side-session.coordinator`）：{@link useUiStore}、
 *   {@link computeCorridorInsets}、{@link selectPaneOccludedForBrowser}，维护主题/字体/动效、
 *   左侧边栏、右侧双分栏、Sheet 几何与会话级右侧持久化协调；
 * - 插件域（`./plugin.store`）：{@link usePluginStore}，
 *   管理按节点分桶的插件清单、信任审批、SDUI 视图缓存增量协商、右侧栏槽位与独立窗口；
 * - 电脑控制 / 用量 / 自动化域（`./computer.store`、`./usage.store`、`./automation.store`）：
 *   {@link useComputerStore}、{@link useUsageStore} 与 {@link useAutomationStore}。
 *
 * ## 订阅稳定性与渲染外调用约束
 *
 * - **Selector 引用稳定性**：React 组件订阅 Store 时必须选取细粒度基础字段或保持稳定引用的切片
 *   （例如 `useSessionStore((s) => s.committedTurns)`），禁止在 Selector 中每次返回新创建的对象或数组字面量；
 * - **渲染外读写规则**：严禁在 React 组件渲染函数体内直接调用 Store 修改动作；但在全局事件监听、
 *   `Providers` 推送流回调、快捷键处理器以及路由 `beforeLoad` 守卫中，应通过
 *   `store.getState()` 直接读取最新快照或派发动作。
 *
 * ## 单节点断连清理与生命周期重置
 *
 * 多设备池中单台设备主动断连时，`Providers` 通过 `cleanupDisconnectedNodeStores` 优先调用各 Store 的
 * `resetNode(nodeId)` 精准释放该节点分桶、流式批处理器与缓存（`design/0085`），绝不波及其他在线设备；
 * 仅在全池清空时回退各 Store 的全量 `reset()`。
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
export * from './plugin-tool-progress.store';
export * from './project.store';
export * from './browser.store';
export * from './right-side-sanitizer';
export * from './right-side-session.coordinator';
export * from './computer.store';
export * from './usage.store';
export * from './automation.store';

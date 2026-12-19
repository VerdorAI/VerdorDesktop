/**
 * `[Renderer]` 幽篁工作台应用级布局壳层组件统一出口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，提供双全高浮动壳层（Floating Shell v2）的核心骨架组件，
 * 负责左侧 `Left Side` 主画布走廊计算、顶部 macOS 红绿灯安全让位、空态欢迎页以及底部可选状态栏。
 * 所有内部子视图拆分（如 `WelcomeStageParts`）均严格收口于本模块内部，外部统一从此入口导入。
 * 对应设计与规范见 `design/0006`、`design/0007`、`design/0008`、`spec/0007` 与 `spec/0008`。
 *
 * ## 核心壳层组件
 *
 * - {@link WorkbenchShell}（{@link WorkbenchShellProps}）：工作台主壳层，调度安全走廊、`SidebarPanel`/Drawer、
 *   `RightSideStack`（含 Keep-Alive 与 `WebContentsView` 遮挡事件协调）以及全局快捷键栈；
 * - {@link TitleBar}（{@link TitleBarProps}）：48px 极简上下文栏，Electron 下自动管理拖曳区域与
 *   76px 红绿灯安全留白，纯 Web 运行时自动回收；
 * - {@link WelcomeStage}（{@link WelcomeStageProps}）：`/nodes/$nodeId/` 默认新对话欢迎空态，
 *   支持跨平台工作区选择降级与直接发起首轮会话；
 * - {@link StatusBar}（{@link StatusBarProps}）：底部 28px 低噪状态栏，展示当前节点、连接状态、Harness 与权限态指标。
 *
 * @packageDocumentation
 */

export { WorkbenchShell, type WorkbenchShellProps } from './WorkbenchShell';
export {
  RootAmbientCanvasProvider,
  WorkbenchAmbientCanvas,
  AMBIENT_COMPLETED_SETTLE_MS,
  AMBIENT_STARTING_MIN_MS,
  AMBIENT_STREAM_STEP_MS,
  createAmbientOrbMotion,
  resolveAmbientLifecyclePhase,
  useHasRootAmbientCanvas,
  type AmbientLifecycleInput,
  type AmbientLifecyclePhase,
  type AmbientOrbMotionSpec,
  type WorkbenchAmbientCanvasProps,
} from './WorkbenchAmbientCanvas';
export { TitleBar, type TitleBarProps } from './TitleBar';
export { WelcomeStage, type WelcomeStageProps } from './WelcomeStage';
export { StatusBar, type StatusBarProps } from './StatusBar';
export {
  WorkbenchCorridorContext,
  useWorkbenchCorridor,
  type WorkbenchCorridorValue,
} from './corridorContext';
export {
  ChatStageResizeHandles,
  computeSymmetricDragWidth,
  useChatStageWidth,
  useDesktopStageResize,
  type ChatStageResizeHandlesProps,
  type ChatStageWidthState,
  type UseChatStageWidthOptions,
} from './chatStageWidth';

/**
 * `[Renderer]` 会话实时总览（Live Overview）状态派生选择器与交付物识别入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，纯内存派生计算，无 Node、Electron 或 DOM 依赖。
 * 对应设计与规范见 `design/0006`、`design/0011`、`design/0019`、`design/0022` 与 `design/0038`。
 *
 * ## 核心能力分组
 *
 * - {@link selectLiveOverviewSnapshot}：从会话摘要、时间线、后台终端、Git 状态与插件看板派生实时概览快照；
 * - {@link extractPreviewPortFromCommand}、{@link isDeliverableArtifactPath}：预览端口嗅探与可交付产物分类；
 * - 视图快照类型：{@link LiveOverviewSnapshot}、{@link LiveOverviewInput}、{@link LiveDeliverableItem}、
 *   {@link LiveTerminalItem}、{@link LiveSubAgentItem}、{@link WatchMonitorSummary}、{@link LiveBoardStatusItem}。
 *
 * @packageDocumentation
 */

export {
  durationLabel,
  extractPreviewPortFromCommand,
  isDeliverableArtifactPath,
  selectLiveOverviewSnapshot,
} from './selectors';
export type {
  LiveBoardStatusItem,
  LiveDeliverableItem,
  LiveOverviewInput,
  LiveOverviewSnapshot,
  LiveSubAgentItem,
  LiveTerminalItem,
  LiveTerminalOutcome,
  WatchMonitorSummary,
} from './selectors';

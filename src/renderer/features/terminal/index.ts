/**
 * `[Renderer]` 幽篁内置交互式终端视图（`xterm.js`）、只读观测视口与 Keep-Alive 挂载管理入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，集成 `@xterm/xterm`、WebGL/Canvas 单槽位渲染回退、搜索插件与
 * 文件路径/本地端口链接识别，协同 `@/features/right-side` Keep-Alive 容器保留离屏终端实例与卷动缓冲，
 * 并承接 `design/0081` 异步后台任务只读字节流重放与结构化定时调度视口。
 * 组件卸载时自动释放 `Terminal` 实例、事件订阅、WebGL 上下文与 `ResizeObserver`（防泄漏防线见 `incidents/0017`）。
 * 对应设计与规范见 `design/0007`、`design/0008`、`design/0012`、`design/0081`、`research/0007`、
 * `spec/0007` 与 `spec/0008`。
 *
 * ## 核心导出分组
 *
 * - **终端视口与归属控制**：{@link XtermViewport}、{@link XtermViewportProps}、{@link ViewportClaimBar}；
 * - **保活实例与换行策略**：{@link useKeepAliveXterm}、{@link shouldConvertTerminalEol}；
 * - **双配色主题与视口动作**：{@link VERDOR_XTERM_THEMES}、{@link VERDOR_XTERM_SEARCH}、
 *   {@link classifyTerminalLink}、{@link safeFit}。
 *
 * @packageDocumentation
 */

export { XtermViewport, type XtermViewportProps } from './XtermViewport';
export { ViewportClaimBar } from './ViewportClaimBar';
export { useKeepAliveXterm, shouldConvertTerminalEol } from './useKeepAliveXterm';
export { VERDOR_XTERM_SEARCH, VERDOR_XTERM_THEMES } from './xtermThemes';
export { classifyTerminalLink, safeFit } from './xtermViewportActions';

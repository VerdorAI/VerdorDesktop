/**
 * `[Renderer]` 幽篁内置交互式终端视图（`xterm.js`）与 Keep-Alive 挂载管理入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，集成 `@xterm/xterm`、WebGL/Canvas 渲染回退、搜索插件与
 * 文件路径链接识别，协同 `@/features/right-side` Keep-Alive 容器保留离屏终端实例与卷动缓冲。
 * 组件卸载时需自动释放 `Terminal` 实例、事件订阅与 `ResizeObserver`。
 * 对应设计与规范见 `design/0007`、`design/0008`、`design/0011` 与 `spec/0008`。
 *
 * @packageDocumentation
 */

export { XtermViewport, type XtermViewportProps } from './XtermViewport';
export { ViewportClaimBar } from './ViewportClaimBar';
export { useKeepAliveXterm, shouldConvertTerminalEol } from './useKeepAliveXterm';
export { VERDOR_XTERM_SEARCH, VERDOR_XTERM_THEMES } from './xtermThemes';
export { classifyTerminalLink, safeFit } from './xtermViewportActions';

/**
 * `[Renderer]` 零循环依赖 Markdown 围栏预览注入与嵌套深度限幅上下文（`design/0023 §4.3.2` · `BUG 0196`）。
 *
 * @remarks
 * 本文件为纯叶子模块（仅依赖 `react`），由 `<VerdorMarkdown />` 向下注入受限静态预览渲染回调与
 * 当前嵌套深度，并由 `<FencedCodeRouter />` / `<FencedMarkdownBlock />` 消费，从而：
 * 1. 彻底规避 `VerdorMarkdown -> streamdownConfig -> FencedCodeRouter -> VerdorMarkdown` ESM 循环导入；
 * 2. 硬性限制嵌套预览最大深度为 `maxDepth = 1`，防止套娃 Markdown 引发无限递归渲染；
 * 3. 在 `chat-thinking`、`file-hover`、`inert` 或达深度上限时将 `renderPreview` 置为 `null`，自动回落纯 `CodeBlock`。
 */

import * as React from 'react';

// ==============================
// 导出预览上下文契约、Provider 与读取 Hook
// ==============================

/** Markdown 围栏代码块预览注入上下文值。 */
export interface MarkdownPreviewContextValue {
  /** 当前所处的嵌套预览深度（顶层正文中为 `0`）。 */
  readonly depth: number;
  /** 允许开启「预览」切换的最大嵌套深度上限（默认 `1`，即最多展开一层预览）。 */
  readonly maxDepth: number;
  /**
   * 渲染静态受限 Markdown 预览的注入回调；为 `null` 时表示当前场景或深度不允许切换预览，
   * 下游路由器直接回落纯 `<CodeBlock />`。
   */
  readonly renderPreview: ((markdown: string) => React.ReactNode) | null;
}

/** 顶层默认只读上下文值（未包 Provider 时不提供预览回调）。 */
export const DEFAULT_MARKDOWN_PREVIEW_CONTEXT: MarkdownPreviewContextValue = Object.freeze({
  depth: 0,
  maxDepth: 1,
  renderPreview: null,
});

/** Markdown 围栏预览深度与渲染回调上下文。 */
export const MarkdownPreviewContext = React.createContext<MarkdownPreviewContextValue>(
  DEFAULT_MARKDOWN_PREVIEW_CONTEXT,
);

/**
 * 读取当前渲染层级的 Markdown 围栏预览上下文。
 */
export function useMarkdownPreviewContext(): MarkdownPreviewContextValue {
  return React.useContext(MarkdownPreviewContext);
}

// ==============================
// 导出 Markdown 宿主运行态只读上下文（快捷终端与虚拟化布局同步，`design/0104`）
// ==============================

/**
 * 由对话时间线或文件精读视图向下透传给 `<VerdorMarkdown />` 的纯数据宿主运行态上下文（P0-12）。
 *
 * @remarks
 * 仅携带纯数据标识、工作目录与只读能力位，不破坏 `getStableMarkdownComponents` 的模块级引用稳定；
 * `<VerdorMarkdown />` 支持通过直接 Props 显式覆写本上下文中的同名字段。
 */
export interface MarkdownHostRuntimeContextValue {
  /** 目标节点 ID（多设备定向路由）。 */
  readonly nodeId?: string;
  /** 关联会话 ID（存在时允许将快捷运行结果接续或引用至对话）。 */
  readonly sessionId?: string;
  /** 关联消息 ID（用于在聊天消息内标识代码围栏来源）。 */
  readonly sourceMessageId?: string;
  /** 执行命令时的工作目录（外部文件须为文件所在父目录，严禁传入 `EXTERNAL_WORKSPACE_ROOT` 哨兵）。 */
  readonly workingDir?: string;
  /** 当前文档或消息块的确定性作用域键（用于拼接抗虚拟列表卸载的 `blockKey`）。 */
  readonly scopeDocKey?: string;
  /** 当前会话是否处于可写状态（归档、托管中或待核对态时为 `false`）。 */
  readonly isSessionWritable?: boolean;
  /** 当前已连接节点是否支持 `quick_shell.v1` 能力位；缺省时由 `<VerdorMarkdown />` 查连接状态推导。 */
  readonly supportsQuickShell?: boolean;
  /** 内联抽屉展开或高度落定后通知外层虚拟列表刷新测高的回调。 */
  readonly onBlockLayoutSettled?: () => void;
}

/** 默认空宿主运行态上下文值。 */
export const DEFAULT_MARKDOWN_HOST_RUNTIME_CONTEXT: MarkdownHostRuntimeContextValue =
  Object.freeze({});

/** Markdown 宿主运行态上下文。 */
export const MarkdownHostRuntimeContext = React.createContext<MarkdownHostRuntimeContextValue>(
  DEFAULT_MARKDOWN_HOST_RUNTIME_CONTEXT,
);

/**
 * 读取当前 Markdown 宿主运行态上下文。
 */
export function useMarkdownHostRuntimeContext(): MarkdownHostRuntimeContextValue {
  return React.useContext(MarkdownHostRuntimeContext);
}

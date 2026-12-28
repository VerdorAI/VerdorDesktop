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

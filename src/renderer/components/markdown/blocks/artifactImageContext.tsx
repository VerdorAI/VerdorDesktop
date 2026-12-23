/**
 * `[Renderer]` 内置文档产物（`document`）随包静态图片解析上下文（`design/0071`）。
 *
 * @remarks
 * 由 {@link DocumentArtifactViewer} 在渲染 `<MarkdownWysiwygEditor>` 与 `<VerdorMarkdown>` 时提供，
 * 使 `<SafeMarkdownImage>` 优先从当前产物版本的只读文件清单解析随包相对路径图片（如 `images/a.png`），
 * 并在 `blockRemoteImages === true` 时阻止外链 `http(s)://` 图片直连。
 */

import * as React from 'react';

// ==============================
// 导出上下文契约与 React Context
// ==============================

/** 内置文档产物随包图片解析结果。 */
export interface ResolvedArtifactImageAsset {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
}

/** 内置文档产物图片解析上下文值契约。 */
export interface ArtifactImageResolverContextValue {
  /** 根据 Markdown 相对图片路径异步解析产物版本内对应文件字节与 MIME 类型；未命中时返回 `null`。 */
  readonly resolveArtifactImage: (
    src: string,
  ) => Promise<ResolvedArtifactImageAsset | null>;
  /** 是否禁止外链 `http(s)://` 图片直接发起网络请求。 */
  readonly blockRemoteImages: boolean;
}

/** 内置文档产物图片解析上下文；非文档产物场景下为 `null`。 */
export const ArtifactImageResolverContext =
  React.createContext<ArtifactImageResolverContextValue | null>(null);

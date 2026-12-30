/**
 * `[Renderer]` 零 CSP 放宽的远程图片宿主安全代理上下文（`design/0023`、`design/0078`、`spec/0005`）。
 *
 * @remarks
 * 本文件为纯叶子模块（仅依赖 `react`），由开放插件 SDUI 视图（如 `SduiRenderer` / `SduiCommentThreadNode`）
 * 向下注入远程图片解析能力，使 `<SafeMarkdownImage>` 在严格维持 Electron CSP `img-src 'self' data: blob:`
 * 的前提下，经由 Daemon 受控网络白名单代理拉取 GitHub 私有仓附件、Camo 徽章与正文截图并转为本地安全 Data URL。
 */

import * as React from 'react';

// ==============================
// 导出远程图片安全代理上下文契约
// ==============================

/** 经宿主安全代理校验并解码后的远程图片结果。 */
export interface ResolvedRemoteImageAsset {
  /** 经魔数与安全白名单校验的 `data:image/*;base64,...` 地址。 */
  readonly dataUrl: string;
  /** 可选图片 MIME 类型（如 `image/png`、`image/gif`、`image/svg+xml`）。 */
  readonly mimeType?: string;
}

/** 远程图片安全代理上下文值契约。 */
export interface RemoteImageResolverContextValue {
  /**
   * 通过宿主/插件代理将远程 `http(s)://` 图片地址解析为满足本地 CSP 的安全 Data URL；
   * 无法解析或被拒绝时返回 `null`。
   */
  readonly resolveRemoteImage: (
    url: string,
    signal?: AbortSignal,
  ) => Promise<ResolvedRemoteImageAsset | null>;
  /**
   * 可选同步缓存窥探：命中已缓存的安全 Data URL 时零微任务直出，避免切换标签页/重渲染时的加载闪屏与 CLS。
   */
  readonly peekRemoteImage?: (url: string) => ResolvedRemoteImageAsset | null;
  /**
   * 是否自动加载通过宿主白名单代理的远程图片（默认 `true`，跳过浏览器直连守卫提示）。
   */
  readonly autoLoad?: boolean;
}

/** 远程图片安全代理上下文；非受控代理场景下为 `null`。 */
export const RemoteImageResolverContext =
  React.createContext<RemoteImageResolverContextValue | null>(null);

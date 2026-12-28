/**
 * `[Renderer]` 媒体缩略图、全屏大屏预览与轻量文本文件的统一安全资产加载器（`design/0086`）。
 *
 * @remarks
 * 供 `QuickLookPreviewBubble` 与 `MediaLightboxModal` 共享复用：
 * - 图片优先即时呈现内存 `previewUrl` / `thumbnailUrl`，若存在 `localPath` 且需高清原图则通过
 *   `readWorkspaceFile` / `readExternalFile` 受控异步升级为 `blob:` URL，卸载严格 `revokeObjectURL`；
 * - 常规轻量文本/代码文件按需读取前 64 KiB 供 Quick Look 与大屏预览阅读，绝不自动跳转右侧文件面板。
 */

import * as React from 'react';
import { getVerdorClient } from '@/platform/runtime';
import { resolveSafeMarkdownImageTarget } from '@/components/markdown/blocks/SafeMarkdownImage';
import { createPreviewUrl } from '@/stores/workspace/helpers';
import { isArchiveAttachment } from '@/features/composer/attachmentTransfer';

// ==============================
// 导出图片路径识别与通用尺寸辅助
// ==============================

/** 与前后端 `IMAGE_TYPES` 及 `image/svg+xml` 完整解码契约对齐的可预览图片扩展名。 */
const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|ico|svg)$/i;
const TEXT_PREVIEW_EXT_RE =
  /\.(?:txt|md|markdown|json|jsonl|ts|tsx|js|jsx|mjs|cjs|go|rs|py|rb|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|zsh|bash|css|scss|less|html|htm|xml|svg|yaml|yml|toml|ini|conf|env|sql|tf|tfvars|hcl|graphql|proto|log|csv|tsv|dockerfile|makefile)$/i;

/** 与 Daemon `maxImageBytes = 2 MiB` 契约对齐的本地图片预览读取上限。 */
const MAX_LIGHTBOX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_TEXT_BYTES = 64 * 1024;

/**
 * 判断文件路径或文件名是否为常见图片类型。
 */
export function isImageFilePath(pathOrName: string | null | undefined): boolean {
  if (!pathOrName) return false;
  const clean = pathOrName.trim().split(/[?#]/, 1)[0] ?? '';
  return IMAGE_FILE_EXT_RE.test(clean);
}

/**
 * 判断文件是否适合在 Quick Look / 大屏查看器中直接读取纯文本预览。
 */
export function isPreviewableTextFile(name: string, mimeType = ''): boolean {
  if (isArchiveAttachment(name, mimeType)) return false;
  const mime = mimeType.trim().toLowerCase();
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  ) {
    return true;
  }
  const base = name.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (base === 'dockerfile' || base === 'makefile' || base === 'readme' || base === 'license') {
    return true;
  }
  return TEXT_PREVIEW_EXT_RE.test(base);
}

/**
 * 从路径或文件名提取简短大写扩展名徽标（如 `'PDF'`、`'TSX'`、`'ZIP'`）。
 */
export function extractFileExtBadge(nameOrPath: string): string {
  const base = nameOrPath.trim().split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot >= base.length - 1) return 'FILE';
  return base.slice(dot + 1, dot + 6).toUpperCase();
}

// ==============================
// 导出图片与文本资产异步解析 Hook
// ==============================

/** {@link useResolvedImageAsset} 返回的图片加载状态与可用预览地址。 */
export interface ResolvedImageAssetState {
  /** 可直接渲染的图片 URL（`blob:`、`data:` 或安全同源地址），未就绪时为 `null`。 */
  readonly src: string | null;
  /** 是否正在异步读取本地或远端高清图片。 */
  readonly loading: boolean;
  /** 图片读取失败且无可用初始缩略图时为 `true`。 */
  readonly error: boolean;
  /** 文件超过预览体积上限（`2 MiB`）被服务端截断时为 `true`。 */
  readonly truncated?: boolean;
}

/**
 * 解析并托管图片预览 URL（优先直出 `initialSrc`，按需从本地工作区/外部路径加载全分辨率图）。
 */
export function useResolvedImageAsset(options: {
  readonly enabled: boolean;
  readonly initialSrc?: string;
  readonly localPath?: string;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  /** 是否在已有缩略图时仍尝试通过 `localPath` 升级至全分辨率原图（大屏查看器开启）。 */
  readonly preferFullResolution?: boolean;
}): ResolvedImageAssetState {
  const { enabled, initialSrc, localPath, baseDir, workspaceRoot, preferFullResolution = false } =
    options;
  const [loadedAsset, setLoadedAsset] = React.useState<{
    readonly key: string;
    readonly url: string;
  } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [truncated, setTruncated] = React.useState(false);

  const cleanInitial = (initialSrc ?? '').trim();
  const cleanPath = (localPath ?? '').trim();
  const currentKey = `${workspaceRoot ?? ''}::${baseDir ?? ''}::${cleanPath}`;
  const isAlreadyFullBlobOrRemote =
    cleanInitial.startsWith('blob:') || /^https?:\/\//i.test(cleanInitial);
  const shouldFetchFromPath =
    enabled &&
    Boolean(cleanPath) &&
    (!cleanInitial || (preferFullResolution && !isAlreadyFullBlobOrRemote));

  React.useEffect(() => {
    if (!shouldFetchFromPath) {
      setLoadedAsset(null);
      setLoading(false);
      setError(false);
      setTruncated(false);
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setLoadedAsset(null);
    setLoading(true);
    setError(false);
    setTruncated(false);

    const target = resolveSafeMarkdownImageTarget(cleanPath, baseDir, workspaceRoot);
    const client = getVerdorClient();
    const readPromise =
      target?.kind === 'workspace'
        ? client.readWorkspaceFile({
            workspaceRoot: target.workspaceRoot,
            relativePath: target.relativePath,
            offsetBytes: 0,
            maxBytes: MAX_LIGHTBOX_IMAGE_BYTES,
            allowBinaryImage: true,
          })
        : typeof client.readExternalFile === 'function'
          ? client.readExternalFile({
              path: target?.kind === 'external' ? target.externalPath : cleanPath,
              offsetBytes: 0,
              maxBytes: MAX_LIGHTBOX_IMAGE_BYTES,
              allowBinaryImage: true,
            })
          : Promise.reject(new Error('UNAVAILABLE'));

    void readPromise
      .then((res) => {
        if (res.truncated) {
          if (!cancelled) {
            setLoadedAsset(null);
            setTruncated(true);
            setError(true);
          }
          return;
        }
        const url = createPreviewUrl(
          res.detectedMime,
          res.binaryData ?? new Uint8Array(),
          res.textContent ?? '',
          Boolean(res.truncated),
        );
        if (!url) {
          if (!cancelled) {
            setLoadedAsset(null);
            setError(true);
          }
          return;
        }
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdObjectUrl = url;
        setLoadedAsset({ key: currentKey, url });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedAsset(null);
          setError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [baseDir, cleanPath, currentKey, shouldFetchFromPath, workspaceRoot]);

  const matchedLoadedUrl = loadedAsset?.key === currentKey ? loadedAsset.url : null;
  const resolvedSrc = matchedLoadedUrl || cleanInitial || null;
  return {
    src: resolvedSrc,
    loading: loading && !resolvedSrc,
    error: error && !resolvedSrc,
    truncated: truncated && !resolvedSrc,
  };
}

/** {@link useResolvedTextFilePreview} 返回的纯文本预览加载状态与内容。 */
export interface ResolvedTextPreviewState {
  /** 已读取的文本正文片段（上限 `64 KiB`）；不可预览或未加载完成时为 `null`。 */
  readonly text: string | null;
  /** 原文件超出预览读取上限被截断时为 `true`。 */
  readonly truncated: boolean;
  /** 是否正在异步读取文本内容。 */
  readonly loading: boolean;
}

/**
 * 按需为常规文本/代码文件加载前 64 KiB 纯文本预览内容（仅限 Quick Look 与大屏查看器）。
 */
export function useResolvedTextFilePreview(options: {
  readonly enabled: boolean;
  readonly name: string;
  readonly mimeType?: string;
  readonly localPath?: string;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  readonly file?: File;
}): ResolvedTextPreviewState {
  const { enabled, name, mimeType, localPath, baseDir, workspaceRoot, file } = options;
  const [text, setText] = React.useState<string | null>(null);
  const [truncated, setTruncated] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const canPreview = enabled && isPreviewableTextFile(name, mimeType);
  const cleanPath = (localPath ?? '').trim();

  React.useEffect(() => {
    if (!canPreview) {
      setText(null);
      setTruncated(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setText(null);
    setTruncated(false);

    if (file) {
      const slice = file.size > MAX_PREVIEW_TEXT_BYTES ? file.slice(0, MAX_PREVIEW_TEXT_BYTES) : file;
      void slice
        .text()
        .then((content) => {
          if (cancelled) return;
          setText(content);
          setTruncated(file.size > MAX_PREVIEW_TEXT_BYTES);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (!cleanPath) {
      setLoading(false);
      return;
    }

    const target = resolveSafeMarkdownImageTarget(cleanPath, baseDir, workspaceRoot);
    const client = getVerdorClient();
    const readPromise =
      target?.kind === 'workspace'
        ? client.readWorkspaceFile({
            workspaceRoot: target.workspaceRoot,
            relativePath: target.relativePath,
            offsetBytes: 0,
            maxBytes: MAX_PREVIEW_TEXT_BYTES,
            allowBinaryImage: false,
          })
        : typeof client.readExternalFile === 'function'
          ? client.readExternalFile({
              path: target?.kind === 'external' ? target.externalPath : cleanPath,
              offsetBytes: 0,
              maxBytes: MAX_PREVIEW_TEXT_BYTES,
              allowBinaryImage: false,
            })
          : Promise.reject(new Error('UNAVAILABLE'));

    void readPromise
      .then((res) => {
        if (cancelled) return;
        if (!res.isBinary && typeof res.textContent === 'string' && res.textContent.length > 0) {
          setText(res.textContent);
          setTruncated(Boolean(res.truncated));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [baseDir, canPreview, cleanPath, file, workspaceRoot]);

  return { text, truncated, loading };
}

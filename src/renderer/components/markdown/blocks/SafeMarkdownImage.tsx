/**
 * `[Renderer]` 零信任安全 Markdown 图片加载器与全屏灯箱预览组件。
 */

import * as React from 'react';
import { Image as ImageIcon, ImageOff } from 'lucide-react';
import { openMediaLightbox } from '@/components/common/mediaLightbox.store';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import { createPreviewUrl } from '@/stores/workspace/helpers';
import {
  getProjectPathContextSnapshot,
  normalizePosixAbsolutePath,
  normalizeRelativeSegments,
  resolveWorkspaceOrExternalTarget,
} from '@/stores/workspace/pathResolver';
import { useSessionStore } from '@/stores/session.store';
import type { MarkdownProfileConfig } from '../types';
import {
  ArtifactImageResolverContext,
  type ArtifactImageResolverContextValue,
  type ResolvedArtifactImageAsset,
} from './artifactImageContext';
import {
  RemoteImageResolverContext,
  type RemoteImageResolverContextValue,
  type ResolvedRemoteImageAsset,
} from './remoteImageContext';

export {
  ArtifactImageResolverContext,
  RemoteImageResolverContext,
  type ArtifactImageResolverContextValue,
  type RemoteImageResolverContextValue,
  type ResolvedArtifactImageAsset,
  type ResolvedRemoteImageAsset,
};

// ==============================
// 导出 Props 类型与工作区路径安全校验纯函数
// ==============================

/**
 * `[Renderer]` {@link SafeMarkdownImage} 属性契约。
 */
export interface SafeMarkdownImageProps {
  /** 原始图片地址（远程 HTTP/HTTPS URL 或工作区相对路径）。 */
  readonly src?: string;
  /** 替代说明文本。 */
  readonly alt?: string;
  /** 可选悬停标题。 */
  readonly title?: string;
  /** 可选 HTML `width` 属性（例如 GitHub Retina 截图导出的逻辑像素宽度）。 */
  readonly width?: number | string;
  /** 当前图片是否位于 `<a>` 链接内部（为 `true` 时不包外层 `<button>`，避免非法嵌套并保持徽章行内排布）。 */
  readonly insideLink?: boolean;
  /** 当前业务场景的图片安全策略。 */
  readonly imagePolicy: MarkdownProfileConfig['imagePolicy'];
  /** 文档基准目录（相对 `workspaceRoot` 或其子路径）。 */
  readonly baseDir?: string;
  /** 当前工作区根目录，用于校验本地相对图片不越界。 */
  readonly workspaceRoot?: string;
}

const MAX_WORKSPACE_IMAGE_BYTES = 4 * 1024 * 1024;
const REMOTE_HTTP_URL_RE = /^https?:\/\//i;
const FORBIDDEN_SCHEME_RE = /^(?:javascript|data|vbscript|blob|about):/i;
const GENERIC_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:\//;

/**
 * 解析后的安全本地图片加载目标（区分工作区内与受控外部文件）。
 */
export type SafeMarkdownImageTarget =
  | { readonly kind: 'workspace'; readonly workspaceRoot: string; readonly relativePath: string }
  | { readonly kind: 'external'; readonly externalPath: string };

/**
 * 纯词法校验并解析本地 Markdown 图片路径（兼容工作区相对路径与受控外部 `file://` / 绝对 / `~/` 路径）。
 *
 * @remarks
 * 严格拦截 `javascript:` / `data:` / `vbscript:` / `blob:` / `about:` / 协议相对 `//` 及远程 URL。
 */
export function resolveSafeMarkdownImageTarget(
  rawSrc: string,
  baseDir?: string,
  workspaceRoot?: string,
): SafeMarkdownImageTarget | null {
  if (!rawSrc || rawSrc.includes('\0')) return null;
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('\\\\') ||
    FORBIDDEN_SCHEME_RE.test(trimmed) ||
    REMOTE_HTTP_URL_RE.test(trimmed)
  ) {
    return null;
  }

  const stripped = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!stripped) return null;

  const session = useSessionStore.getState().view.session;
  const projectCtx = getProjectPathContextSnapshot(session, workspaceRoot);
  const effectiveRoot = workspaceRoot?.trim() || projectCtx.focusWorkspaceRoot;
  const resolution = resolveWorkspaceOrExternalTarget({
    rawPath: stripped,
    workspaceRoot: effectiveRoot,
    baseDir,
    mounts: projectCtx.mounts,
    activeMount: projectCtx.activeMount,
    projectionDirs: projectCtx.projectionDirs,
    registeredRepos: projectCtx.registeredRepos,
  });

  if (resolution.kind === 'workspace') {
    return {
      kind: 'workspace',
      workspaceRoot: resolution.workspaceRoot,
      relativePath: resolution.relativePath,
    };
  }
  if (resolution.kind === 'external' && !resolution.matchedRegisteredRepoIsRoot) {
    return {
      kind: 'external',
      externalPath: resolution.externalPath,
    };
  }
  return null;
}

function normalizeRelativeStack(baseSegments: readonly string[], relPath: string): string | null {
  const { segments, escapedLevels } = normalizeRelativeSegments(baseSegments, relPath);
  if (escapedLevels > 0 || segments.length === 0) return null;
  return segments.join('/');
}

/**
 * 纯词法校验并解析工作区本地图片相对路径，严格拦截危险协议、绝对越界与 `..` 路径穿越。
 *
 * @param rawSrc - Markdown 中的原始图片 `src`
 * @param baseDir - 当前文档所在基准目录（相对于 `workspaceRoot` 或位于 `workspaceRoot` 内）
 * @param workspaceRoot - 工作区根目录绝对路径
 * @returns 严格限定在工作区内的规范化 POSIX 相对路径；非法或越界时返回 `null`
 */
export function resolveSafeWorkspaceImagePath(
  rawSrc: string,
  baseDir?: string,
  workspaceRoot?: string,
): string | null {
  if (!rawSrc || rawSrc.includes('\0')) return null;

  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  // 拒绝协议相对 `//` 及任何明确危险协议、file: 或远程 URL（纯工作区校验器保持严格隔离）
  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('\\\\') ||
    /^file:/i.test(trimmed) ||
    FORBIDDEN_SCHEME_RE.test(trimmed) ||
    REMOTE_HTTP_URL_RE.test(trimmed)
  ) {
    return null;
  }

  // 剥离查询参数与锚点片段
  const stripped = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!stripped) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    return null;
  }

  if (!decoded || decoded.includes('\0')) return null;
  const normalized = decoded.replace(/\\/g, '/');

  if (
    normalized.startsWith('//') ||
    FORBIDDEN_SCHEME_RE.test(normalized) ||
    REMOTE_HTTP_URL_RE.test(normalized)
  ) {
    return null;
  }

  // 拦截未知协议（允许 Windows 盘符绝对路径进入后续工作区包含判定）
  if (GENERIC_SCHEME_RE.test(normalized) && !WINDOWS_DRIVE_RE.test(normalized)) {
    return null;
  }

  const trimmedRoot = workspaceRoot?.trim() ?? '';
  const rootCandidate =
    trimmedRoot === '/' || /^[A-Za-z]:[\\/]*$/.test(trimmedRoot)
      ? trimmedRoot.replace(/\\/g, '/').replace(/\/+$/, '/')
      : trimmedRoot.replace(/[\\/]+$/, '');
  const normalizedRoot = rootCandidate ? normalizePosixAbsolutePath(rootCandidate) : null;

  // 1. 若入参为绝对路径：仅当严格落在 workspaceRoot 之内时放行
  if (normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    if (!normalizedRoot) return null;
    const normalizedAbs = normalizePosixAbsolutePath(normalized);
    if (!normalizedAbs) return null;
    const rootPrefix =
      normalizedRoot === '/' || /^[A-Za-z]:\/$/.test(normalizedRoot)
        ? normalizedRoot
        : `${normalizedRoot}/`;
    if (!normalizedAbs.startsWith(rootPrefix)) return null;
    const relative = normalizedAbs.slice(rootPrefix.length);
    return relative.length > 0 ? relative : null;
  }

  // 2. 规范化基准目录 baseDir（相对于 workspaceRoot）
  let baseSegments: string[] = [];
  if (baseDir && baseDir.trim()) {
    const cleanBase = baseDir.trim().replace(/\\/g, '/');
    if (cleanBase.includes('\0')) return null;

    if (cleanBase.startsWith('/') || WINDOWS_DRIVE_RE.test(cleanBase)) {
      if (!normalizedRoot) return null;
      const absBase = normalizePosixAbsolutePath(cleanBase);
      if (!absBase) return null;
      if (absBase !== normalizedRoot) {
        const rootPrefix =
          normalizedRoot === '/' || /^[A-Za-z]:\/$/.test(normalizedRoot)
            ? normalizedRoot
            : `${normalizedRoot}/`;
        if (!absBase.startsWith(rootPrefix)) return null;
        baseSegments = absBase.slice(rootPrefix.length).split('/').filter(Boolean);
      }
    } else {
      const resolvedBase = normalizeRelativeStack([], cleanBase);
      if (resolvedBase === null) {
        // 仅允许纯 '.' 或空基准目录；向上越界直接拒绝
        const hasTraversal = cleanBase.split('/').some((seg) => seg === '..');
        if (hasTraversal) return null;
      } else {
        baseSegments = resolvedBase.split('/');
      }
    }
  }

  return normalizeRelativeStack(baseSegments, normalized);
}

// ==============================
// 私有辅助函数
// ==============================

function extractHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '外部来源';
  }
}

function parsePositivePixelWidth(raw: number | string | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return undefined;
    const n = Math.round(raw);
    return n >= 16 && n <= 1600 ? n : undefined;
  }
  const clean = raw.trim();
  if (!/^\d+(?:\.\d+)?(?:px)?$/i.test(clean)) return undefined;
  const n = Math.round(Number.parseFloat(clean));
  return n >= 16 && n <= 1600 ? n : undefined;
}

// ==============================
// 导出安全图片与灯箱预览组件
// ==============================

/**
 * `[Renderer]` 严格执行工作区越界防护、外部图默认隐私守卫与灯箱大图的 Markdown 图片组件。
 */
export const SafeMarkdownImage = React.memo(function SafeMarkdownImage({
  src,
  alt,
  title,
  width,
  insideLink = false,
  imagePolicy,
  baseDir,
  workspaceRoot,
}: SafeMarkdownImageProps) {
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const artifactImageResolver = React.useContext(ArtifactImageResolverContext);
  const remoteImageResolver = React.useContext(RemoteImageResolverContext);
  const [remoteAllowedByUser, setRemoteAllowedByUser] = React.useState(false);
  const [remoteError, setRemoteError] = React.useState(false);
  const [proxiedRemoteUrl, setProxiedRemoteUrl] = React.useState<string | null>(null);
  const [proxiedRemoteStatus, setProxiedRemoteStatus] = React.useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');
  const [artifactImageUrl, setArtifactImageUrl] = React.useState<string | null>(null);
  const [artifactImageStatus, setArtifactImageStatus] = React.useState<
    'idle' | 'loading' | 'loaded' | 'miss' | 'error'
  >('idle');
  const [workspaceUrl, setWorkspaceUrl] = React.useState<string | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = React.useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');

  const parsedWidth = React.useMemo(() => parsePositivePixelWidth(width), [width]);

  const trimmedSrc = (src ?? '').trim();
  const isRemoteHttp = REMOTE_HTTP_URL_RE.test(trimmedSrc);
  const isFileUri = /^file:\/\//i.test(trimmedSrc);
  const isForbiddenProtocol =
    !isRemoteHttp &&
    (trimmedSrc.startsWith('//') ||
      FORBIDDEN_SCHEME_RE.test(trimmedSrc) ||
      (GENERIC_SCHEME_RE.test(trimmedSrc) &&
        !isFileUri &&
        !WINDOWS_DRIVE_RE.test(trimmedSrc.replace(/\\/g, '/'))));

  const safeImageTarget = React.useMemo(() => {
    if (!trimmedSrc || isRemoteHttp || isForbiddenProtocol) return null;
    return resolveSafeMarkdownImageTarget(trimmedSrc, baseDir, workspaceRoot);
  }, [trimmedSrc, isRemoteHttp, isForbiddenProtocol, baseDir, workspaceRoot]);

  // 地址变化时重置远程临时放行与错误状态
  React.useEffect(() => {
    setRemoteAllowedByUser(false);
    setRemoteError(false);
  }, [trimmedSrc]);

  const blockRemoteInArtifact = Boolean(artifactImageResolver?.blockRemoteImages);
  const canLoadProxiedRemote = Boolean(
    remoteImageResolver &&
      !blockRemoteInArtifact &&
      imagePolicy !== 'alt-only' &&
      isRemoteHttp &&
      trimmedSrc &&
      (remoteImageResolver.autoLoad !== false || webPreviewEnabled || remoteAllowedByUser),
  );
  const syncPeekedRemoteUrl = React.useMemo(() => {
    if (!canLoadProxiedRemote || !remoteImageResolver?.peekRemoteImage) return null;
    const hit = remoteImageResolver.peekRemoteImage(trimmedSrc);
    return hit?.dataUrl?.trim() || null;
  }, [canLoadProxiedRemote, remoteImageResolver, trimmedSrc]);

  // 通过宿主安全代理（如开放插件 `images:resolve`）拉取远程图片为本地 `data:image/*`，严守 CSP 零放宽
  React.useEffect(() => {
    if (!canLoadProxiedRemote || !remoteImageResolver) {
      setProxiedRemoteUrl(null);
      setProxiedRemoteStatus('idle');
      return;
    }
    if (syncPeekedRemoteUrl) {
      setProxiedRemoteUrl(syncPeekedRemoteUrl);
      setProxiedRemoteStatus('loaded');
      return;
    }

    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    setProxiedRemoteStatus('loading');
    setProxiedRemoteUrl(null);

    void remoteImageResolver
      .resolveRemoteImage(trimmedSrc, controller?.signal)
      .then((asset) => {
        if (cancelled) return;
        const resolved = asset?.dataUrl?.trim();
        if (!resolved) {
          setProxiedRemoteStatus('error');
          return;
        }
        setProxiedRemoteUrl(resolved);
        setProxiedRemoteStatus('loaded');
      })
      .catch(() => {
        if (!cancelled) {
          setProxiedRemoteStatus('error');
        }
      });

    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [canLoadProxiedRemote, remoteImageResolver, syncPeekedRemoteUrl, trimmedSrc]);

  const openInlineImageLightbox = React.useCallback(
    (resolvedSrc: string, isRemoteImage: boolean) => {
      const pathStem = trimmedSrc.split(/[?#]/, 1)[0]?.split(/[\\/]/).pop() ?? '';
      const name = alt?.trim() || title?.trim() || pathStem || '图片预览';
      openMediaLightbox([
        {
          id: `md-inline-img:${trimmedSrc || resolvedSrc}`,
          kind: 'image',
          name,
          src: resolvedSrc,
          localPath: !isRemoteImage && !artifactImageResolver ? trimmedSrc || undefined : undefined,
          baseDir: !isRemoteImage && !artifactImageResolver ? baseDir : undefined,
          workspaceRoot: !isRemoteImage && !artifactImageResolver ? workspaceRoot : undefined,
        },
      ]);
    },
    [alt, artifactImageResolver, baseDir, title, trimmedSrc, workspaceRoot],
  );

  // 优先解析内置文档产物随包相对路径图片（如 `images/a.png`），卸载或切换地址时必 revokeObjectURL
  React.useEffect(() => {
    if (
      !artifactImageResolver ||
      imagePolicy === 'alt-only' ||
      !trimmedSrc ||
      isRemoteHttp ||
      isForbiddenProtocol
    ) {
      setArtifactImageUrl(null);
      setArtifactImageStatus('idle');
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setArtifactImageStatus('loading');
    setArtifactImageUrl(null);

    void artifactImageResolver
      .resolveArtifactImage(trimmedSrc)
      .then((asset) => {
        if (!asset || asset.bytes.byteLength === 0) {
          if (!cancelled) {
            setArtifactImageStatus('miss');
          }
          return;
        }
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
          if (!cancelled) {
            setArtifactImageStatus('error');
          }
          return;
        }
        const blob = new Blob([new Uint8Array(asset.bytes)], {
          type: asset.mimeType || 'application/octet-stream',
        });
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdObjectUrl = url;
        setArtifactImageUrl(url);
        setArtifactImageStatus('loaded');
      })
      .catch(() => {
        if (!cancelled) {
          setArtifactImageStatus('error');
        }
      });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [artifactImageResolver, imagePolicy, isForbiddenProtocol, isRemoteHttp, trimmedSrc]);

  // 工作区相对路径或受控外部本地图片异步读取与 blob: URL 生命周期托管（卸载/切换必 revokeObjectURL）
  React.useEffect(() => {
    if (
      artifactImageResolver ||
      imagePolicy !== 'workspace-and-guarded-remote' ||
      isRemoteHttp ||
      isForbiddenProtocol ||
      !safeImageTarget
    ) {
      setWorkspaceUrl(null);
      setWorkspaceStatus('idle');
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setWorkspaceStatus('loading');
    setWorkspaceUrl(null);

    const client = getVerdorClient();
    const readPromise =
      safeImageTarget.kind === 'workspace'
        ? client.readWorkspaceFile({
            workspaceRoot: safeImageTarget.workspaceRoot,
            relativePath: safeImageTarget.relativePath,
            offsetBytes: 0,
            maxBytes: MAX_WORKSPACE_IMAGE_BYTES,
            allowBinaryImage: true,
          })
        : typeof client.readExternalFile === 'function'
          ? client.readExternalFile({
              path: safeImageTarget.externalPath,
              offsetBytes: 0,
              maxBytes: MAX_WORKSPACE_IMAGE_BYTES,
              allowBinaryImage: true,
            })
          : Promise.reject(new Error('UNIMPLEMENTED: WorkspaceService.ReadExternalFile'));

    void readPromise
      .then((res) => {
        const url = createPreviewUrl(
          res.detectedMime,
          res.binaryData ?? new Uint8Array(),
          res.textContent ?? '',
          Boolean(res.truncated),
        );
        if (!url) {
          if (!cancelled) {
            setWorkspaceStatus('error');
          }
          return;
        }
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdObjectUrl = url;
        setWorkspaceUrl(url);
        setWorkspaceStatus('loaded');
      })
      .catch(() => {
        if (!cancelled) {
          setWorkspaceStatus('error');
        }
      });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [artifactImageResolver, imagePolicy, isRemoteHttp, isForbiddenProtocol, safeImageTarget]);

  // 1. alt-only 策略：仅呈现克制行内占位胶囊
  if (imagePolicy === 'alt-only') {
    const cleanAlt = alt?.trim();
    if (!cleanAlt) return null;
    return (
      <span
        data-slot="markdown-image-placeholder"
        className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-muted/50 px-2 py-0.5 text-[12px] text-muted-foreground"
      >
        <ImageIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>[图片: {cleanAlt}]</span>
      </span>
    );
  }

  // 2. 空地址或危险协议直接降级
  if (!trimmedSrc || isForbiddenProtocol) {
    return (
      <span
        data-slot="markdown-image-fallback"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
      >
        <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
      </span>
    );
  }

  // 3. 远程 HTTP/HTTPS 图片：文档产物隔离模式下严格拦截外链直连，其余场景受 webPreviewEnabled 隐私守卫保护
  if (isRemoteHttp) {
    if (blockRemoteInArtifact) {
      return (
        <span
          data-slot="markdown-artifact-remote-image-blocked"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
        >
          <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>外部图片已拦截{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
        </span>
      );
    }
    if (remoteImageResolver) {
      const canLoadRemote =
        remoteImageResolver.autoLoad !== false || webPreviewEnabled || remoteAllowedByUser;
      if (!canLoadRemote) {
        const host = extractHostname(trimmedSrc);
        return (
          <span
            data-slot="markdown-remote-image-guard"
            className="my-2 inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-[12px] text-muted-foreground"
          >
            <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>外部图片已隐藏</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground/85">{host}</span>
            <button
              type="button"
              onClick={() => setRemoteAllowedByUser(true)}
              className="rounded-sm border border-border bg-card px-2 py-0.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            >
              显示图片
            </button>
          </span>
        );
      }
      const effectiveProxiedUrl =
        proxiedRemoteStatus === 'error' ? null : (proxiedRemoteUrl ?? syncPeekedRemoteUrl);
      if (effectiveProxiedUrl) {
        return (
          <RenderImageWithLightbox
            resolvedSrc={effectiveProxiedUrl}
            alt={alt}
            title={title}
            width={parsedWidth}
            insideLink={insideLink}
            isRemote={false}
            onOpenLightbox={() => openInlineImageLightbox(effectiveProxiedUrl, true)}
            onError={() => {
              setProxiedRemoteStatus('error');
            }}
          />
        );
      }
      if (proxiedRemoteStatus === 'loading' || proxiedRemoteStatus === 'idle') {
        return (
          <span
            data-slot="markdown-image-loading"
            className="my-1 inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1 text-[12px] text-muted-foreground"
          >
            <ImageIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>正在加载图片…</span>
          </span>
        );
      }
      return (
        <span
          data-slot="markdown-image-fallback"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
        >
          <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
        </span>
      );
    }

    const canLoadRemote = webPreviewEnabled || remoteAllowedByUser;
    if (!canLoadRemote) {
      const host = extractHostname(trimmedSrc);
      return (
        <span
          data-slot="markdown-remote-image-guard"
          className="my-2 inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-[12px] text-muted-foreground"
        >
          <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>外部图片已隐藏</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground/85">{host}</span>
          <button
            type="button"
            onClick={() => setRemoteAllowedByUser(true)}
            className="rounded-sm border border-border bg-card px-2 py-0.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            显示图片
          </button>
        </span>
      );
    }

    if (remoteError) {
      return (
        <span
          data-slot="markdown-image-fallback"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
        >
          <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
        </span>
      );
    }

    return (
      <RenderImageWithLightbox
        resolvedSrc={trimmedSrc}
        alt={alt}
        title={title}
        width={parsedWidth}
        insideLink={insideLink}
        isRemote
        onOpenLightbox={() => openInlineImageLightbox(trimmedSrc, true)}
        onError={() => {
          setRemoteError(true);
        }}
      />
    );
  }

  // 3.5 内置文档产物随包相对路径图片优先通过 ArtifactImageResolverContext 解析渲染
  if (artifactImageResolver) {
    if (artifactImageStatus === 'loading' || artifactImageStatus === 'idle') {
      return (
        <span
          data-slot="markdown-image-loading"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1 text-[12px] text-muted-foreground"
        >
          <ImageIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>正在加载图片…</span>
        </span>
      );
    }
    if (artifactImageStatus === 'loaded' && artifactImageUrl) {
      return (
        <RenderImageWithLightbox
          resolvedSrc={artifactImageUrl}
          alt={alt}
          title={title}
          isRemote={false}
          onOpenLightbox={() => openInlineImageLightbox(artifactImageUrl, false)}
          onError={() => {
            setArtifactImageStatus('error');
          }}
        />
      );
    }
    return (
      <span
        data-slot="markdown-image-fallback"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
      >
        <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
      </span>
    );
  }

  // 4. 工作区相对路径或受控外部本地图片
  if (imagePolicy !== 'workspace-and-guarded-remote') {
    return (
      <span
        data-slot="markdown-image-fallback"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
      >
        <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
      </span>
    );
  }

  if (!safeImageTarget) {
    if (!workspaceRoot && !baseDir) {
      return (
        <span
          data-slot="markdown-image-fallback"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
        >
          <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
        </span>
      );
    }
    return (
      <span
        data-slot="markdown-image-out-of-bounds"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
      >
        <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>图片路径超出可用范围</span>
      </span>
    );
  }

  if (workspaceStatus === 'loading' || workspaceStatus === 'idle') {
    return (
      <span
        data-slot="markdown-image-loading"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-1 text-[12px] text-muted-foreground"
      >
        <ImageIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>正在加载图片…</span>
      </span>
    );
  }

  if (workspaceStatus === 'error' || !workspaceUrl) {
    return (
      <span
        data-slot="markdown-image-fallback"
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
      >
        <ImageOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>图片不可用{alt?.trim() ? `（${alt.trim()}）` : ''}</span>
      </span>
    );
  }

  return (
    <RenderImageWithLightbox
      resolvedSrc={workspaceUrl}
      alt={alt}
      title={title}
      isRemote={false}
      onOpenLightbox={() => openInlineImageLightbox(workspaceUrl, false)}
      onError={() => {
        setWorkspaceStatus('error');
      }}
    />
  );
});

// ==============================
// 私有内联图片触发器（点击统一进入全局无框 MediaLightboxModal）
// ==============================

interface RenderImageWithLightboxProps {
  readonly resolvedSrc: string;
  readonly alt?: string;
  readonly title?: string;
  readonly width?: number;
  readonly insideLink?: boolean;
  readonly isRemote: boolean;
  readonly onOpenLightbox: () => void;
  readonly onError: () => void;
}

function RenderImageWithLightbox({
  resolvedSrc,
  alt,
  title,
  width,
  insideLink = false,
  isRemote,
  onOpenLightbox,
  onError,
}: RenderImageWithLightboxProps) {
  const caption = alt?.trim() || title?.trim() || '图片预览';
  const imgStyle = width ? ({ width: `${width}px` } as React.CSSProperties) : undefined;

  if (insideLink) {
    return (
      <img
        src={resolvedSrc}
        alt={alt ?? ''}
        title={title}
        style={imgStyle}
        referrerPolicy={isRemote ? 'no-referrer' : undefined}
        loading="lazy"
        onError={onError}
        className="inline-block max-h-[420px] max-w-full align-middle object-contain"
      />
    );
  }

  return (
    <button
      type="button"
      data-slot="markdown-image-trigger"
      onClick={onOpenLightbox}
      className="group my-2 inline-block max-w-full overflow-hidden rounded-md border border-border/80 bg-muted/20 p-0 text-left tx-fast cursor-zoom-in hover:border-emphasis/45"
      aria-label={`放大查看图片：${caption}`}
    >
      <img
        src={resolvedSrc}
        alt={alt ?? ''}
        title={title}
        style={imgStyle}
        referrerPolicy={isRemote ? 'no-referrer' : undefined}
        loading="lazy"
        onError={onError}
        className="block max-h-[420px] max-w-full h-auto object-contain"
      />
    </button>
  );
}

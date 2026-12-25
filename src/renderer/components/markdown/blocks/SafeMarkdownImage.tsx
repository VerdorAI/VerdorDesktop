/**
 * `[Renderer]` 零信任安全 Markdown 图片加载器与全屏灯箱预览组件。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Image as ImageIcon, ImageOff, Maximize2, Minimize2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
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

export {
  ArtifactImageResolverContext,
  type ArtifactImageResolverContextValue,
  type ResolvedArtifactImageAsset,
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
  imagePolicy,
  baseDir,
  workspaceRoot,
}: SafeMarkdownImageProps) {
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const artifactImageResolver = React.useContext(ArtifactImageResolverContext);
  const [remoteAllowedByUser, setRemoteAllowedByUser] = React.useState(false);
  const [remoteError, setRemoteError] = React.useState(false);
  const [artifactImageUrl, setArtifactImageUrl] = React.useState<string | null>(null);
  const [artifactImageStatus, setArtifactImageStatus] = React.useState<
    'idle' | 'loading' | 'loaded' | 'miss' | 'error'
  >('idle');
  const [workspaceUrl, setWorkspaceUrl] = React.useState<string | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = React.useState<
    'idle' | 'loading' | 'loaded' | 'error'
  >('idle');
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const [actualSizeMode, setActualSizeMode] = React.useState(false);
  const [naturalSize, setNaturalSize] = React.useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const modalWasOpenRef = React.useRef(false);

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

  const syncModalOcclusion = React.useCallback((nextOpen: boolean) => {
    if (modalWasOpenRef.current !== nextOpen) {
      modalWasOpenRef.current = nextOpen;
      useUiStore.getState().adjustModalOpenCount(nextOpen ? 1 : -1);
    }
  }, []);

  const handleLightboxChange = React.useCallback(
    (nextOpen: boolean) => {
      setLightboxOpen(nextOpen);
      syncModalOcclusion(nextOpen);
      if (nextOpen) {
        setActualSizeMode(false);
      }
    },
    [syncModalOcclusion],
  );

  React.useEffect(() => {
    return () => {
      if (modalWasOpenRef.current) {
        modalWasOpenRef.current = false;
        useUiStore.getState().adjustModalOpenCount(-1);
      }
    };
  }, []);

  // 地址变化时重置远程临时放行、错误状态并收起可能已打开的灯箱
  React.useEffect(() => {
    setRemoteAllowedByUser(false);
    setRemoteError(false);
    setNaturalSize(null);
    handleLightboxChange(false);
  }, [trimmedSrc, handleLightboxChange]);

  const blockRemoteInArtifact = Boolean(artifactImageResolver?.blockRemoteImages);

  const canRenderRemoteLightbox =
    imagePolicy !== 'alt-only' &&
    Boolean(trimmedSrc) &&
    !isForbiddenProtocol &&
    isRemoteHttp &&
    !blockRemoteInArtifact &&
    (webPreviewEnabled || remoteAllowedByUser) &&
    !remoteError;
  const canRenderArtifactLightbox =
    imagePolicy !== 'alt-only' &&
    Boolean(artifactImageResolver) &&
    Boolean(trimmedSrc) &&
    !isForbiddenProtocol &&
    !isRemoteHttp &&
    artifactImageStatus === 'loaded' &&
    Boolean(artifactImageUrl);
  const canRenderWorkspaceLightbox =
    !artifactImageResolver &&
    imagePolicy === 'workspace-and-guarded-remote' &&
    Boolean(trimmedSrc) &&
    !isForbiddenProtocol &&
    !isRemoteHttp &&
    Boolean(safeImageTarget) &&
    workspaceStatus === 'loaded' &&
    Boolean(workspaceUrl);
  const canRenderLightbox =
    canRenderRemoteLightbox || canRenderArtifactLightbox || canRenderWorkspaceLightbox;

  // 若灯箱在打开状态下因错误/权限/策略切换消失，立即归还模态遮挡计数防泄漏
  React.useEffect(() => {
    if (!canRenderLightbox && (lightboxOpen || modalWasOpenRef.current)) {
      handleLightboxChange(false);
    }
  }, [canRenderLightbox, lightboxOpen, handleLightboxChange]);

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

  const handleImageLoad = React.useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    }
  }, []);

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
        isRemote
        naturalSize={naturalSize}
        lightboxOpen={lightboxOpen}
        actualSizeMode={actualSizeMode}
        onOpenLightbox={() => handleLightboxChange(true)}
        onLightboxChange={handleLightboxChange}
        onToggleActualSize={() => setActualSizeMode((prev) => !prev)}
        onLoad={handleImageLoad}
        onError={() => {
          handleLightboxChange(false);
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
          naturalSize={naturalSize}
          lightboxOpen={lightboxOpen}
          actualSizeMode={actualSizeMode}
          onOpenLightbox={() => handleLightboxChange(true)}
          onLightboxChange={handleLightboxChange}
          onToggleActualSize={() => setActualSizeMode((prev) => !prev)}
          onLoad={handleImageLoad}
          onError={() => {
            handleLightboxChange(false);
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
      naturalSize={naturalSize}
      lightboxOpen={lightboxOpen}
      actualSizeMode={actualSizeMode}
      onOpenLightbox={() => handleLightboxChange(true)}
      onLightboxChange={handleLightboxChange}
      onToggleActualSize={() => setActualSizeMode((prev) => !prev)}
      onLoad={handleImageLoad}
      onError={() => {
        handleLightboxChange(false);
        setWorkspaceStatus('error');
      }}
    />
  );
});

// ==============================
// 私有图片与灯箱呈现子组件
// ==============================

interface RenderImageWithLightboxProps {
  readonly resolvedSrc: string;
  readonly alt?: string;
  readonly title?: string;
  readonly isRemote: boolean;
  readonly naturalSize: { readonly width: number; readonly height: number } | null;
  readonly lightboxOpen: boolean;
  readonly actualSizeMode: boolean;
  readonly onOpenLightbox: () => void;
  readonly onLightboxChange: (open: boolean) => void;
  readonly onToggleActualSize: () => void;
  readonly onLoad: (event: React.SyntheticEvent<HTMLImageElement>) => void;
  readonly onError: () => void;
}

function RenderImageWithLightbox({
  resolvedSrc,
  alt,
  title,
  isRemote,
  naturalSize,
  lightboxOpen,
  actualSizeMode,
  onOpenLightbox,
  onLightboxChange,
  onToggleActualSize,
  onLoad,
  onError,
}: RenderImageWithLightboxProps) {
  const caption = alt?.trim() || title?.trim() || '图片预览';

  return (
    <>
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
          referrerPolicy={isRemote ? 'no-referrer' : undefined}
          loading="lazy"
          onLoad={onLoad}
          onError={onError}
          className="block max-h-[420px] max-w-full object-contain"
        />
      </button>

      <Dialog.Root open={lightboxOpen} onOpenChange={onLightboxChange}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/85 transition-opacity duration-150 ease-out" />
          <Dialog.Popup
            data-slot="markdown-image-lightbox"
            className="fixed inset-4 z-[var(--z-modal)] flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-lg outline-none"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/50 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <ImageIcon
                  className="size-4 shrink-0 text-emphasis"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <Dialog.Title className="truncate text-[13px] font-medium text-foreground">
                  {caption}
                </Dialog.Title>
                {naturalSize ? (
                  <span
                    data-slot="markdown-image-dimensions"
                    className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular"
                  >
                    {naturalSize.width} × {naturalSize.height}
                  </span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleActualSize}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  aria-pressed={actualSizeMode}
                >
                  {actualSizeMode ? (
                    <>
                      <Minimize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>适应窗口</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>1:1 原尺寸</span>
                    </>
                  )}
                </button>

                <Dialog.Close
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  aria-label="关闭图片预览"
                >
                  <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </Dialog.Close>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background/60 p-6">
              <img
                src={resolvedSrc}
                alt={alt ?? ''}
                title={title}
                referrerPolicy={isRemote ? 'no-referrer' : undefined}
                className={cn(
                  'block',
                  actualSizeMode
                    ? 'max-h-none max-w-none'
                    : 'max-h-[calc(100vh-140px)] max-w-full object-contain',
                )}
              />
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

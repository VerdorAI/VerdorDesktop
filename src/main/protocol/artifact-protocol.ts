/**
 * `[Main]` `verdor-artifact://` 产物独立 Origin 沙箱静态协议处理器（`design/0071`）。
 *
 * @remarks
 * 安全与缓存硬红线：
 * 1. **每产物独占 Origin**：主机名固定为 `sha256(artifact_ref)[:26]`（26 位小写十六进制），
 *    不同产物的 `localStorage` / `IndexedDB` / Cookie 天然隔离；
 * 2. **WHATWG `new URL()` 之前预拦截路径穿越**：在标准化折叠 `/../` 前拦截 `..`、`%2e%2e`、`\`、`%5c`、`\0` 与 `%00`；
 * 3. **双态 CSP 与 HTML 禁强缓存**：
 *    - 恒定注入 `frame-src 'none'; child-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'self' blob:;`；
 *    - 非纯离线模式默认放行固定 7 个只读 HTTPS CDN；开启 `artifactWebOfflineOnly` 后立即切 Strict CSP 切断全部 7 个外部 CDN；
 *    - HTML 响应强制 `Cache-Control: no-store`，确保切换纯离线开关后刷新 iframe 立即生效；非 HTML 静态资源按内容哈希启用 `immutable` 缓存；
 * 4. **本地 CAS 分块缓存 + SHA-256 校验**：优先命中 `<userData>/artifact-cache/`，未命中时从 Daemon `PullArtifactBlob` 拉取并校验哈希后原子落盘。
 */

import { protocol } from 'electron';
import {
  ARTIFACT_ALLOWED_CDN_HOSTS,
  buildCanonicalArtifactRef,
  computeArtifactOriginHash,
  type ArtifactVersionFileDto,
  type GetArtifactVersionResultDto,
  type PullArtifactBlobResultDto,
} from '../../shared/types/artifact';
import type { ConnectionManager } from '../connection-manager';
import type { ArtifactDiskCache } from './artifact-cache';

// ==============================
// 导出协议常量与描述符
// ==============================

/** `[Main]` 幽篁产物独立 Origin 静态资产自定义协议 Scheme 名称。 */
export const VERDOR_ARTIFACT_SCHEME = 'verdor-artifact';

/**
 * `[Main]` `verdor-artifact://` 特权协议配置描述符，供 `registerVerdorPrivilegedSchemes()` 单次合并注册。
 */
export const ARTIFACT_PRIVILEGED_SCHEME = {
  scheme: VERDOR_ARTIFACT_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: false,
  },
} as const;

/** 合法 26 位小写十六进制产物 Origin 哈希正则。 */
const ORIGIN_HASH_RE = /^[a-f0-9]{26}$/;

/** 合法产物 ID 正则（兼容 `art_<ULID>` 及测试夹具简短 ID，拒绝特殊字符）。 */
const ARTIFACT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/;

// ==============================
// 导出解析、URL 构造与 CSP 策略纯函数
// ==============================

/** `[Main]` 已解析并通过安全校验的 `verdor-artifact://` URL 结构。 */
export interface ParsedVerdorArtifactUrl {
  readonly originHash: string;
  readonly assetPath: string;
  readonly artifactId: string;
  readonly version: number;
}

/**
 * 构造带有独占 Origin 哈希的标准 `verdor-artifact://` 访问地址。
 */
export function buildVerdorArtifactUrl(params: {
  readonly artifactId: string;
  readonly version: number;
  readonly assetPath?: string;
  readonly daemonId?: string | null;
}): { readonly url: string; readonly originHash: string } {
  const artifactId = params.artifactId.trim();
  const ref = buildCanonicalArtifactRef(artifactId, params.daemonId);
  const originHash = computeArtifactOriginHash(ref);
  const cleanAsset = (params.assetPath ?? 'index.html')
    .replace(/^\/+/, '')
    .trim() || 'index.html';
  const encodedPath = cleanAsset
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const query = new URLSearchParams();
  query.set('artifactId', artifactId);
  if (Number.isFinite(params.version) && params.version > 0) {
    query.set('version', String(Math.floor(params.version)));
  }
  return {
    url: `${VERDOR_ARTIFACT_SCHEME}://${originHash}/${encodedPath}?${query.toString()}`,
    originHash,
  };
}

/**
 * `[Main]` 解析并强检 `verdor-artifact://<originHash>/<path>?artifactId=...&version=...` URL。
 *
 * @remarks
 * 在调用 WHATWG `new URL()` 折叠路径之前，先对原始路径片段预拦截 `..`、`%2e%2e`、`\`、`%5c`、`\0` 与 `%00`。
 */
export function parseVerdorArtifactUrl(rawUrl: string): ParsedVerdorArtifactUrl | null {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return null;
  }
  // 在 WHATWG new URL() 标准化折叠 `/../` 之前预拦截全部路径穿越与空字节载荷
  if (/[\0]|%00/i.test(rawUrl)) {
    return null;
  }
  const rawPathPart = rawUrl.split('?')[0]?.split('#')[0] ?? '';
  if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e|\\|%5c|\0/i.test(rawPathPart)) {
    return null;
  }

  try {
    const u = new URL(rawUrl);
    if (u.protocol !== `${VERDOR_ARTIFACT_SCHEME}:`) {
      return null;
    }
    const originHash = decodeURIComponent(u.hostname).trim().toLowerCase();
    if (!ORIGIN_HASH_RE.test(originHash)) {
      return null;
    }

    const decodedPath = decodeURIComponent(u.pathname || '/');
    if (
      decodedPath.includes('..') ||
      decodedPath.includes('\\') ||
      decodedPath.includes('\0')
    ) {
      return null;
    }
    const segments = decodedPath.split('/').filter(Boolean);
    for (const seg of segments) {
      if (seg === '.' || seg === '..' || seg.includes('\\') || seg.includes('\0')) {
        return null;
      }
    }
    const assetPath = segments.length > 0 ? segments.join('/') : 'index.html';

    const artifactId = (u.searchParams.get('artifactId') ?? '').trim();
    if (artifactId && !ARTIFACT_ID_RE.test(artifactId)) {
      return null;
    }

    const rawVersion = (u.searchParams.get('version') ?? '').trim();
    let version = 0;
    if (rawVersion) {
      if (!/^\d+$/.test(rawVersion)) return null;
      const parsedVer = Number.parseInt(rawVersion, 10);
      if (!Number.isSafeInteger(parsedVer) || parsedVer < 0) return null;
      version = parsedVer;
    }

    return {
      originHash,
      assetPath,
      artifactId,
      version,
    };
  } catch {
    return null;
  }
}

/**
 * 依据当前是否启用纯离线模式构造 `verdor-artifact://` 响应的强制 Content-Security-Policy 头。
 */
export function buildArtifactCsp(offlineOnly: boolean): string {
  const cdnOrigins = ARTIFACT_ALLOWED_CDN_HOSTS.map((host) => `https://${host}`).join(' ');
  if (offlineOnly) {
    return [
      "default-src 'self' data: blob:",
      "script-src 'self' 'unsafe-inline' blob:",
      "style-src 'self' 'unsafe-inline' blob:",
      "img-src 'self' data: blob:",
      "font-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "connect-src 'self' data: blob:",
      "frame-src 'none'",
      "child-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "worker-src 'self' blob:",
    ].join('; ');
  }

  return [
    `default-src 'self' data: blob: ${cdnOrigins}`,
    `script-src 'self' 'unsafe-inline' blob: ${cdnOrigins}`,
    `style-src 'self' 'unsafe-inline' blob: ${cdnOrigins}`,
    `img-src 'self' data: blob: ${cdnOrigins}`,
    `font-src 'self' data: blob: ${cdnOrigins}`,
    "media-src 'self' data: blob:",
    `connect-src 'self' data: blob: ${cdnOrigins}`,
    "frame-src 'none'",
    "child-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "worker-src 'self' blob:",
  ].join('; ');
}

// ==============================
// 导出可测试协议请求处理器与注册入口
// ==============================

/** `[Main]` 多设备隔离下按 `originHash` 登记的产物预览 Origin 归属绑定记录（`design/0071`、`design/0085`）。 */
export interface ArtifactOriginBinding {
  readonly originHash: string;
  readonly artifactId: string;
  readonly version: number;
  readonly nodeId?: string;
  readonly daemonId: string;
  readonly updatedUnixMs: number;
}

/** `[Main]` 构造 `verdor-artifact://` 特权协议控制器所需的外部 RPC 与状态查询依赖。 */
export interface ArtifactProtocolDependencies {
  /** 查询当前是否启用纯离线模式（切换后 HTML 刷新即时生效）。 */
  readonly isOfflineOnly: () => boolean;
  /** 读取当前已连接节点 `daemonId`（用于校验跨机 Origin 归属）。 */
  readonly getDaemonId?: () => string;
  /** 读取当前聚焦节点 `nodeId`（多设备并行池定向路由兜底）。 */
  readonly getNodeId?: () => string;
  /** 从归属节点 Daemon 获取产物指定版本文件清单。 */
  readonly getArtifactVersion: (req: {
    readonly artifactId: string;
    readonly version: number;
    readonly nodeId?: string;
  }) => Promise<GetArtifactVersionResultDto>;
  /** 经本地缓存优先 + 归属节点 Daemon `PullArtifactBlob` 拉取并校验 SHA-256。 */
  readonly pullArtifactBlob: (req: {
    readonly blobSha256: string;
    readonly nodeId?: string;
  }) => Promise<PullArtifactBlobResultDto>;
}

/** `[Main]` `verdor-artifact://` 特权协议请求分发、Origin 绑定与单节点清理控制器契约（`design/0071`、`design/0085`）。 */
export interface ArtifactProtocolController {
  /** 处理单次 `verdor-artifact://` 请求（可直接用于单测无 Electron 环境验证）。 */
  readonly handleRequest: (request: Request) => Promise<Response>;
  /** 显式将 `(artifactId, version, daemonId, nodeId)` 绑定至对应专属 Origin 并返回安全预览 URL。 */
  readonly bindPreviewUrl: (params: {
    readonly artifactId: string;
    readonly version: number;
    readonly assetPath?: string;
    readonly nodeId?: string | null;
    readonly daemonId?: string | null;
  }) => { readonly url: string; readonly originHash: string };
  /** 查询当前已绑定的产物 Origin 归属（供网络守卫反查 `artifactId`）。 */
  readonly resolveOriginBinding: (originHash: string) => ArtifactOriginBinding | null;
  /** 单节点断连时仅清理归属该 `nodeId` 的内存清单缓存与 Origin 绑定，绝不波及其他在线设备。 */
  readonly clearBindingsForNode: (nodeId: string) => void;
  /** 清空全部内存清单与 Origin 绑定（全量断连或退出时调用）。 */
  readonly clearBindings: () => void;
}

const MAX_MANIFEST_CACHE_ENTRIES = 128;

/**
 * 构造无 Electron 运行时依赖的 `verdor-artifact://` 请求处理器控制器。
 */
export function createArtifactProtocolController(
  deps: ArtifactProtocolDependencies,
): ArtifactProtocolController {
  const originBindings = new Map<string, ArtifactOriginBinding>();
  const versionFilesCache = new Map<string, readonly ArtifactVersionFileDto[]>();

  const verifyOriginMatchesArtifact = (
    originHash: string,
    artifactId: string,
    daemonId: string,
  ): boolean => {
    if (computeArtifactOriginHash(artifactId) === originHash) return true;
    if (daemonId && computeArtifactOriginHash(`${daemonId}:${artifactId}`) === originHash) {
      return true;
    }
    const existing = originBindings.get(originHash);
    if (existing && existing.artifactId === artifactId) {
      return true;
    }
    return false;
  };

  const bindPreviewUrl: ArtifactProtocolController['bindPreviewUrl'] = (params) => {
    const effectiveDaemonId = (params.daemonId ?? deps.getDaemonId?.() ?? '').trim();
    const effectiveNodeId = (params.nodeId ?? deps.getNodeId?.() ?? '').trim() || undefined;
    const built = buildVerdorArtifactUrl({
      artifactId: params.artifactId,
      version: params.version,
      assetPath: params.assetPath,
      daemonId: effectiveDaemonId,
    });
    originBindings.set(built.originHash, {
      originHash: built.originHash,
      artifactId: params.artifactId.trim(),
      version: Math.max(0, Math.floor(params.version)),
      ...(effectiveNodeId ? { nodeId: effectiveNodeId } : {}),
      daemonId: effectiveDaemonId,
      updatedUnixMs: Date.now(),
    });
    return built;
  };

  const resolveOriginBinding = (originHash: string): ArtifactOriginBinding | null =>
    originBindings.get(originHash.trim().toLowerCase()) ?? null;

  const clearBindingsForNode = (nodeId: string): void => {
    const target = (nodeId ?? '').trim();
    if (!target) return;
    const scopesToClear = new Set<string>([target]);
    for (const [originHash, binding] of originBindings.entries()) {
      const matchesNode =
        binding.nodeId === target ||
        (!binding.nodeId && binding.daemonId === target) ||
        binding.daemonId === target;
      if (matchesNode) {
        if (binding.daemonId) scopesToClear.add(binding.daemonId);
        if (binding.nodeId) scopesToClear.add(binding.nodeId);
        originBindings.delete(originHash);
      }
    }
    for (const cacheKey of Array.from(versionFilesCache.keys())) {
      const sepIdx = cacheKey.indexOf('::');
      if (sepIdx > 0 && scopesToClear.has(cacheKey.slice(0, sepIdx))) {
        versionFilesCache.delete(cacheKey);
      }
    }
  };

  const clearBindings = (): void => {
    originBindings.clear();
    versionFilesCache.clear();
  };

  const loadVersionFiles = async (
    artifactId: string,
    version: number,
    cacheScope: string,
    nodeId?: string,
  ): Promise<readonly ArtifactVersionFileDto[]> => {
    const normalizedScope = cacheScope.trim() || 'default';
    const cacheKey = `${normalizedScope}::${artifactId}@v${version}`;
    if (version > 0) {
      const cached = versionFilesCache.get(cacheKey);
      if (cached) return cached;
    }
    const res = await deps.getArtifactVersion({
      artifactId,
      version,
      ...(nodeId ? { nodeId } : {}),
    });
    const files = res.files ?? [];
    if (version > 0 && files.length > 0) {
      if (versionFilesCache.size >= MAX_MANIFEST_CACHE_ENTRIES) {
        const oldestKey = versionFilesCache.keys().next().value;
        if (oldestKey) versionFilesCache.delete(oldestKey);
      }
      versionFilesCache.set(cacheKey, files);
    }
    return files;
  };

  const handleRequest = async (request: Request): Promise<Response> => {
    const method = (request.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const parsed = parseVerdorArtifactUrl(request.url);
    if (!parsed) {
      return new Response('Forbidden artifact asset URL', { status: 400 });
    }

    const currentDaemonId = (deps.getDaemonId?.() ?? '').trim();
    const currentNodeId = (deps.getNodeId?.() ?? '').trim() || undefined;
    const existingBinding = originBindings.get(parsed.originHash);
    let artifactId = parsed.artifactId;
    let version = parsed.version;
    let resolvedDaemonId = existingBinding?.daemonId ?? currentDaemonId;
    let resolvedNodeId = existingBinding?.nodeId ?? currentNodeId;

    if (artifactId) {
      if (existingBinding && existingBinding.artifactId !== artifactId) {
        return new Response('Artifact origin mismatch', { status: 403 });
      }
      if (!verifyOriginMatchesArtifact(parsed.originHash, artifactId, resolvedDaemonId)) {
        return new Response('Artifact origin mismatch', { status: 403 });
      }
      originBindings.set(parsed.originHash, {
        originHash: parsed.originHash,
        artifactId,
        version: version > 0 ? version : (existingBinding?.version ?? 0),
        ...(resolvedNodeId ? { nodeId: resolvedNodeId } : {}),
        daemonId: resolvedDaemonId,
        updatedUnixMs: Date.now(),
      });
    } else {
      if (!existingBinding) {
        return new Response('Unknown artifact origin', { status: 404 });
      }
      artifactId = existingBinding.artifactId;
      version = version > 0 ? version : existingBinding.version;
      resolvedDaemonId = existingBinding.daemonId;
      resolvedNodeId = existingBinding.nodeId;
    }

    try {
      const cacheScope = resolvedDaemonId || resolvedNodeId || 'default';
      const files = await loadVersionFiles(artifactId, version, cacheScope, resolvedNodeId);
      const targetFile = files.find((f) => normalizeAssetPath(f.path) === parsed.assetPath);
      if (!targetFile) {
        return new Response('Artifact asset not found', { status: 404 });
      }

      const offlineOnly = Boolean(deps.isOfflineOnly());
      const contentType = inferContentType(parsed.assetPath, targetFile.mimeType);
      const isHtml = isHtmlResource(parsed.assetPath, contentType);
      const etag = `"${targetFile.blobSha256}"`;

      const headers = new Headers();
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Referrer-Policy', 'no-referrer');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      headers.set('Content-Security-Policy', buildArtifactCsp(offlineOnly));
      headers.set('Content-Type', contentType);

      if (isHtml) {
        // HTML 响应强制 no-store，保证用户切换「纯离线模式」后刷新即可应用最新 CSP，杜绝强缓存锁死
        headers.set('Cache-Control', 'no-store');
      } else {
        headers.set('ETag', etag);
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        const ifNoneMatch = request.headers.get('if-none-match')?.trim() ?? '';
        if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === targetFile.blobSha256)) {
          return new Response(null, { status: 304, headers });
        }
      }

      if (method === 'HEAD') {
        headers.set('Content-Length', String(targetFile.sizeBytes));
        return new Response(null, { status: 200, headers });
      }

      const blob = await deps.pullArtifactBlob({
        blobSha256: targetFile.blobSha256,
        ...(resolvedNodeId ? { nodeId: resolvedNodeId } : {}),
      });
      return new Response(Buffer.from(blob.bytes), { status: 200, headers });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /NOT_FOUND|ENOENT/i.test(message)
        ? 404
        : /CHECKSUM_MISMATCH|PERMISSION_DENIED/i.test(message)
          ? 403
          : 502;
      return new Response(message, { status });
    }
  };

  return {
    handleRequest,
    bindPreviewUrl,
    resolveOriginBinding,
    clearBindingsForNode,
    clearBindings,
  };
}

/**
 * `[Main]` 向 Electron 注册 `verdor-artifact://` 协议请求处理器并返回控制器与逆序注销函数。
 */
export function registerArtifactProtocolHandler(
  manager: ConnectionManager,
  cache: ArtifactDiskCache,
  options?: { readonly isOfflineOnly?: () => boolean },
): {
  readonly controller: ArtifactProtocolController;
  readonly unregister: () => void;
} {
  const bridge = manager.getBridge();
  const isOfflineOnly =
    options?.isOfflineOnly ??
    (() => Boolean(manager.getStore().loadPreferences().artifactWebOfflineOnly));

  const controller = createArtifactProtocolController({
    isOfflineOnly,
    getDaemonId: () => manager.getState().handshake?.daemonId ?? '',
    getNodeId: () =>
      (typeof manager.getFocusedNodeId === 'function' ? manager.getFocusedNodeId() : null) ??
      manager.getState().handshake?.daemonId ??
      '',
    getArtifactVersion: (req) => {
      const scoped = req.nodeId ? bridge.forNode(req.nodeId) : bridge;
      return scoped.artifactService.getArtifactVersion({
        artifactId: req.artifactId,
        version: req.version,
      });
    },
    pullArtifactBlob: (req) => {
      const scoped = req.nodeId ? bridge.forNode(req.nodeId) : bridge;
      return scoped.artifactService.pullArtifactBlob({ blobSha256: req.blobSha256 }, cache);
    },
  });

  const onConnState = (state: { status?: string }) => {
    if (state.status === 'disconnected') {
      const activeCount =
        typeof manager.getDevicesState === 'function'
          ? manager.getDevicesState().activeDeviceIds.length
          : 0;
      if (activeCount === 0) {
        controller.clearBindings();
      }
    }
  };
  manager.on('stateChanged', onConnState);

  protocol.handle(VERDOR_ARTIFACT_SCHEME, (request) => controller.handleRequest(request));

  return {
    controller,
    unregister: () => {
      manager.off('stateChanged', onConnState);
      controller.clearBindings();
      protocol.unhandle(VERDOR_ARTIFACT_SCHEME);
    },
  };
}

// ==============================
// 私有路径与 MIME 推断辅助
// ==============================

function normalizeAssetPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '');
}

function isHtmlResource(assetPath: string, contentType: string): boolean {
  const lowerType = contentType.toLowerCase();
  if (lowerType.startsWith('text/html') || lowerType.startsWith('application/xhtml+xml')) {
    return true;
  }
  const lowerPath = assetPath.toLowerCase();
  return lowerPath.endsWith('.html') || lowerPath.endsWith('.htm');
}

function inferContentType(assetPath: string, declaredMime?: string): string {
  const trimmed = (declaredMime ?? '').trim();
  if (trimmed && trimmed !== 'application/octet-stream') {
    return trimmed;
  }
  const lower = assetPath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return trimmed || 'application/octet-stream';
}

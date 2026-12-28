/**
 * `[Main]` `verdor-plugin://` 进程内特权插件静态资产协议、单源安全头与 64 MiB 分片缓存代理（`design/0085`、`design/0091`）。
 *
 * @remarks
 * 安全纵深防线：
 * 1. `PLUGIN_PRIVILEGED_SCHEME` 启用 `corsEnabled: true`，供隔离 `verdor-plugin://<26-hex>` 沙箱内同源 `fetch` / ES Module / Canvas / WebGL2；
 * 2. `parseVerdorPluginUrl` 对 26-hex 主机名强制要求命中 `pluginOriginRegistry` 已登记绑定，严禁未登记 `?pluginId=` 直通；
 * 3. 响应头恒定注入 `Cross-Origin-Resource-Policy: same-origin`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`，
 *    **绝不返回 `Access-Control-Allow-Origin: *` 或 `null`**（仅当请求 `Origin === 'verdor-plugin://' + originHash` 时单源回显），
 *    HTML 文档强制 `Cache-Control: no-store`，收紧 CSP 为单源 `'self' data: blob:` + `frame-src 'none'; child-src 'none'`；
 * 4. 小文件快速直读，大文件或带 `Range` 请求自动经 `forNode(binding.nodeId).readPluginAssetChunk` 流式拉片、
 *    校验 `fileSha256` 并原子落盘 `<userData>/plugin-asset-cache/<originHash>/<etag>/`（`0700`/`0600` 拒软链），支持 HTTP `Range 206`。
 *
 * @packageDocumentation
 */

import crypto from 'node:crypto';
import { protocol } from 'electron';
import {
  computePluginOriginHash,
  type BuildPluginAssetUrlInput,
  type BuildPluginAssetUrlResult,
  type ReadPluginAssetChunkResult,
} from '../../shared/types/plugin';
import type { ConnectionManager } from '../connection-manager';
import {
  MAX_PLUGIN_ASSET_CHUNKED_BYTES,
  parseByteRangeHeader,
  PluginAssetDiskCache,
} from './plugin-asset-cache';

// ==============================
// 导出协议常量、Scheme 注册、Origin 绑定、URL 解析与处理器
// ==============================

/** `[Main]` 幽篁插件静态资源自定义协议 Scheme 名称。 */
export const VERDOR_PLUGIN_SCHEME = 'verdor-plugin';

/** 默认单片拉取大小（1 MiB，对齐 `PluginService.ReadPluginAssetChunk`）。 */
export const DEFAULT_PLUGIN_ASSET_CHUNK_BYTES = 1_048_576;

/** 小文件直读阈值（4 MiB）；超出或服务端返回过大错误时自动切换分片流式缓存。 */
export const SMALL_PLUGIN_ASSET_FAST_PATH_BYTES = 4 * 1024 * 1024;

/**
 * `[Main]` `verdor-plugin://` 特权协议配置描述符，供 `registerVerdorPrivilegedSchemes` 合并单次注册。
 *
 * @remarks
 * 依据 `design/0091 §3.2` 开启 `corsEnabled: true`，同时配合单源回显 ACAO（禁止 `*`/`null`）、
 * `Cross-Origin-Resource-Policy: same-origin` 与 `MainNetworkGuard` 的 `'plugin-sandbox-egress'`
 * 实现同源资源畅通且跨插件与公网 100% 零外联。
 */
export const PLUGIN_PRIVILEGED_SCHEME = {
  scheme: VERDOR_PLUGIN_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
  },
} as const;

/**
 * `[Main]` 多设备隔离下按 `originHash` 登记的插件静态资源路由绑定记录（`design/0085`、`design/0091`）。
 */
export interface PluginOriginBinding {
  readonly originHash: string;
  readonly nodeId: string;
  readonly daemonId: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
  readonly grantedPermissions?: readonly string[];
}

/**
 * `[Main]` {@link parseVerdorPluginUrl} 解析后的插件资源路径载荷。
 */
export interface ParsedVerdorPluginUrl {
  readonly pluginId: string;
  readonly assetPath: string;
  readonly workspaceRoot: string;
  readonly originHash?: string;
  readonly nodeId?: string;
}

/**
 * `[Main]` 注册 `verdor-plugin://` 协议处理器时的可选配置项。
 */
export interface RegisterPluginProtocolOptions {
  /** 可选本地磁盘 CAS 分片缓存实例（遵循 `design/0058` 隔离目录）。 */
  readonly cache?: PluginAssetDiskCache;
  /** 可选分片大小（默认 `1 MiB`）。 */
  readonly chunkSizeBytes?: number;
}

const ORIGIN_HASH_RE = /^[a-f0-9]{26}$/;
const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{1,47}$/;

const pluginOriginRegistry = new Map<string, PluginOriginBinding>();
const latestEtagByAssetKey = new Map<string, string>();

/**
 * `[Main]` 构造 `verdor-plugin://<originHash>` 单源收紧的 Content-Security-Policy 头（`design/0091 §3.2`）。
 *
 * @remarks
 * 严禁放行整 Scheme `verdor-plugin:`；默认禁用 `frame-src`、`child-src`、`object-src`、
 * `base-uri` 与 `form-action`；仅当插件声明并获批 `window:wasm_eval` 标记时，才对本源
 * `script-src` 追加 `'wasm-unsafe-eval'`。
 */
export function buildPluginSandboxCsp(options: { readonly allowWasmEval?: boolean } = {}): string {
  const scriptSrc = options.allowWasmEval
    ? "script-src 'self' 'unsafe-inline' blob: 'wasm-unsafe-eval'"
    : "script-src 'self' 'unsafe-inline' blob:";
  return [
    "default-src 'self' data: blob:",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "child-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/**
 * `[Main]` 在 `app.whenReady()` 之前将 `verdor-plugin://` 注册为受信任的特权标准安全协议。
 */
export function registerPluginProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([PLUGIN_PRIVILEGED_SCHEME]);
}

/**
 * `[Main]` 为 `(daemonId, pluginId)` 注册独占 Origin 哈希绑定并构造安全的 `verdor-plugin://<originHash>/<entry>` URL（`design/0085`、`design/0091`）。
 */
export function registerPluginOriginBinding(
  input: BuildPluginAssetUrlInput & { readonly grantedPermissions?: readonly string[] },
): BuildPluginAssetUrlResult {
  const pluginId = (input.pluginId ?? '').trim().toLowerCase();
  if (!PLUGIN_ID_RE.test(pluginId)) {
    throw new Error(`Invalid pluginId for verdor-plugin origin binding: ${String(input.pluginId)}`);
  }

  const daemonId = (input.daemonId ?? '').trim() || (input.nodeId ?? '').trim() || 'local';
  const nodeId = (input.nodeId ?? '').trim() || daemonId;
  const workspaceRoot = (input.workspaceRoot ?? '').trim();

  const rawEntry = (input.entry ?? '').trim();
  if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e|\\|%5c|\0|%00/i.test(rawEntry)) {
    throw new Error('Forbidden path traversal in plugin entry path');
  }
  const cleanEntry =
    rawEntry
      .replace(/^(?:\.\/)+/, '')
      .replace(/^\/+/, '')
      .trim() || 'index.html';
  const entrySegments = cleanEntry.split('/').filter(Boolean);
  for (const seg of entrySegments) {
    if (seg === '.' || seg === '..' || seg.includes('\\') || seg.includes('\0')) {
      throw new Error('Forbidden path segment in plugin entry path');
    }
  }
  const encodedEntry = (entrySegments.length > 0 ? entrySegments : ['index.html'])
    .map((seg) => encodeURIComponent(seg))
    .join('/');

  const originHash = computePluginOriginHash(daemonId, pluginId);
  const existing = pluginOriginRegistry.get(originHash);
  const grantedPermissions =
    input.grantedPermissions !== undefined
      ? [...input.grantedPermissions]
      : existing?.grantedPermissions;

  pluginOriginRegistry.set(originHash, {
    originHash,
    nodeId,
    daemonId,
    pluginId,
    workspaceRoot,
    ...(grantedPermissions ? { grantedPermissions } : {}),
  });

  const query = new URLSearchParams();
  query.set('pluginId', pluginId);
  if (workspaceRoot) {
    query.set('workspaceRoot', workspaceRoot);
  }
  const expectedOrigin = `${VERDOR_PLUGIN_SCHEME}://${originHash}`;
  return {
    url: `${expectedOrigin}/${encodedEntry}?${query.toString()}`,
    expectedOrigin,
    originHash,
  };
}

/**
 * `[Main]` 更新指定已登记 `originHash` 的最新授权权限列表（用于即时切换 `window:wasm_eval` CSP）。
 */
export function updatePluginOriginPermissions(
  originHash: string,
  grantedPermissions: readonly string[],
): boolean {
  const key = (originHash ?? '').trim().toLowerCase();
  const existing = pluginOriginRegistry.get(key);
  if (!existing) return false;
  pluginOriginRegistry.set(key, {
    ...existing,
    grantedPermissions: [...grantedPermissions],
  });
  return true;
}

/**
 * `[Main]` 按 26 位 `originHash` 反查已登记的插件多设备路由绑定。
 */
export function resolvePluginOriginBinding(originHash: string): PluginOriginBinding | null {
  return pluginOriginRegistry.get((originHash ?? '').trim().toLowerCase()) ?? null;
}

/**
 * `[Main]` 单节点断连时仅清除归属该 `nodeId` 的插件 Origin 绑定与 ETag 索引，绝不影响其他在线设备。
 */
export function clearPluginOriginBindingsForNode(nodeId: string): void {
  const target = (nodeId ?? '').trim();
  if (!target) return;
  for (const [originHash, binding] of pluginOriginRegistry.entries()) {
    if (binding.nodeId === target) {
      pluginOriginRegistry.delete(originHash);
      deleteEtagIndexForOrigin(originHash);
    }
  }
}

/**
 * `[Main]` 清空内存中的全部插件 Origin 绑定（应用退出或单元测试清理用）。
 */
export function clearAllPluginOriginBindings(): void {
  pluginOriginRegistry.clear();
  latestEtagByAssetKey.clear();
}

/**
 * `[Main]` 解析并校验 `verdor-plugin://<originHash|plugin-id>/<asset-path>` URL。
 *
 * @remarks
 * 安全防御规则（`design/0091 §3.2`）：
 * 1. 在 WHATWG `new URL()` 标准化折叠 `/../` 之前，预先对原始路径分段拦截 `..`、`%2e%2e`、
 *    反斜杠 `\`、`%5c` 及空字节 `\0` / `%00`；
 * 2. 对 26 位小写十六进制 `<originHash>` 主机名**强制要求命中 `pluginOriginRegistry` 已登记绑定**，
 *    禁止未登记主机名凭 `?pluginId=` 直通；
 * 3. 若 `?pluginId=` 存在但与已登记绑定不同，仍返回 `originHash` + `pluginId` 供协议处理器识别并返回 `403`；
 * 4. 向后兼容旧版非 26-hex 的 `<plugin-id>` 主机名格式。
 */
export function parseVerdorPluginUrl(rawUrl: string): ParsedVerdorPluginUrl | null {
  try {
    if (typeof rawUrl !== 'string' || !rawUrl || /[\0]|%00/i.test(rawUrl)) {
      return null;
    }
    const rawPathPart = rawUrl.split('?')[0]?.split('#')[0] ?? '';
    if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e|\\|%5c|\0/i.test(rawPathPart)) {
      return null;
    }
    const u = new URL(rawUrl);
    if (u.protocol !== `${VERDOR_PLUGIN_SCHEME}:`) {
      return null;
    }
    const host = decodeURIComponent(u.hostname).trim().toLowerCase();
    if (!host) {
      return null;
    }

    const decodedPath = decodeURIComponent(u.pathname || '/');
    if (decodedPath.includes('..') || decodedPath.includes('\\') || decodedPath.includes('\0')) {
      return null;
    }
    const trimmedPath = decodedPath.replace(/^\/+/, '') || 'index.html';

    // 1. 26-hex 跨设备隔离 originHash 格式：强制命中已登记绑定（禁止未登记 ?pluginId= 直通）
    if (ORIGIN_HASH_RE.test(host)) {
      const binding = pluginOriginRegistry.get(host);
      if (!binding) {
        return null;
      }
      const rawQueryPluginId = u.searchParams.get('pluginId');
      const queryPluginId = rawQueryPluginId !== null ? rawQueryPluginId.trim().toLowerCase() : '';
      if (queryPluginId && !PLUGIN_ID_RE.test(queryPluginId)) {
        return null;
      }
      const pluginId = queryPluginId || binding.pluginId;
      if (!pluginId || !PLUGIN_ID_RE.test(pluginId)) {
        return null;
      }
      const workspaceRoot = u.searchParams.get('workspaceRoot') ?? binding.workspaceRoot ?? '';
      return {
        pluginId,
        assetPath: trimmedPath,
        workspaceRoot,
        originHash: host,
        ...(binding.nodeId ? { nodeId: binding.nodeId } : {}),
      };
    }

    // 2. 向后兼容旧版 verdor-plugin://<plugin-id>/<asset-path>
    if (!PLUGIN_ID_RE.test(host)) {
      return null;
    }
    const workspaceRoot = u.searchParams.get('workspaceRoot') ?? '';
    return { pluginId: host, assetPath: trimmedPath, workspaceRoot };
  } catch {
    return null;
  }
}

/**
 * `[Main]` 注册 `verdor-plugin://` 协议请求处理器，支持小文件直读、大文件 64 MiB 分片缓存与 HTTP `Range 206`。
 */
export function registerPluginProtocolHandler(
  manager: ConnectionManager,
  options: RegisterPluginProtocolOptions = {},
): () => void {
  const chunkSizeBytes = Math.min(
    DEFAULT_PLUGIN_ASSET_CHUNK_BYTES,
    Math.max(64 * 1024, Math.floor(options.chunkSizeBytes ?? DEFAULT_PLUGIN_ASSET_CHUNK_BYTES)),
  );
  const cache = options.cache;

  protocol.handle(VERDOR_PLUGIN_SCHEME, async (request) => {
    const parsed = parseVerdorPluginUrl(request.url);
    if (!parsed) {
      if (isWellFormedUnregisteredOriginUrl(request.url)) {
        return new Response('Unknown plugin origin', { status: 404 });
      }
      return new Response('Forbidden plugin asset URL', { status: 400 });
    }

    const rootBridge = manager.getBridge();
    let targetBridge = rootBridge;
    let workspaceRoot = parsed.workspaceRoot;
    let allowWasmEval = false;

    if (parsed.originHash) {
      const binding = pluginOriginRegistry.get(parsed.originHash);
      if (!binding) {
        return new Response('Unknown plugin origin', { status: 404 });
      }
      if (parsed.pluginId !== binding.pluginId) {
        return new Response('Plugin origin mismatch', { status: 403 });
      }
      targetBridge = binding.nodeId ? rootBridge.forNode(binding.nodeId) : rootBridge;
      workspaceRoot = parsed.workspaceRoot || binding.workspaceRoot;
      allowWasmEval = Boolean(
        binding.grantedPermissions?.some((p) => p.trim().toLowerCase() === 'window:wasm_eval'),
      );
    }

    const ifNoneMatch = request.headers.get('if-none-match') ?? '';
    const rangeHeader = request.headers.get('range');
    const requestOrigin = (request.headers.get('origin') ?? '').trim();
    const hasChunkRpc = typeof targetBridge.readPluginAssetChunk === 'function';
    const hasSmallRpc = typeof targetBridge.readPluginAsset === 'function';

    try {
      let bytes: Uint8Array;
      let contentType = 'application/octet-stream';
      let etag = '';
      let notModified = false;

      // 优先检查：若存在本地磁盘 CAS 缓存且为 Range 请求或已有 ETag 记录，可复用本地缓存并执行条件协商
      const assetIndexKey = parsed.originHash
        ? `${parsed.originHash}::${parsed.assetPath}`
        : '';
      const cachedEtag = assetIndexKey ? latestEtagByAssetKey.get(assetIndexKey) : undefined;
      const cachedEntry =
        cache && parsed.originHash && cachedEtag
          ? cache.get(parsed.originHash, cachedEtag, parsed.assetPath)
          : null;

      if (rangeHeader && cachedEntry) {
        bytes = cachedEntry.bytes;
        contentType = cachedEntry.contentType;
        etag = cachedEntry.etag;
      } else if (!rangeHeader && hasSmallRpc) {
        try {
          const smallRes = await targetBridge.readPluginAsset({
            pluginId: parsed.pluginId,
            workspaceRoot,
            assetPath: parsed.assetPath,
            ifNoneMatch,
          });
          contentType = smallRes.contentType || 'application/octet-stream';
          etag = smallRes.etag || '';
          notModified = Boolean(smallRes.notModified);
          bytes =
            smallRes.content instanceof Uint8Array
              ? smallRes.content
              : new Uint8Array(smallRes.content ?? []);
          // 若服务端意外返回超过快速阈值且支持分片读取，可选写入缓存；否则直接走响应构建
          if (!notModified && bytes.byteLength > SMALL_PLUGIN_ASSET_FAST_PATH_BYTES && hasChunkRpc) {
            const chunked = await fetchChunkedAssetWithCache({
              bridge: targetBridge,
              cache,
              originHash: parsed.originHash,
              pluginId: parsed.pluginId,
              workspaceRoot,
              assetPath: parsed.assetPath,
              ifNoneMatch,
              chunkSizeBytes,
              cachedEntry,
            });
            bytes = chunked.bytes;
            contentType = chunked.contentType;
            etag = chunked.etag;
            notModified = chunked.notModified;
          }
        } catch (smallErr) {
          if (hasChunkRpc && shouldFallbackToChunkedRead(smallErr)) {
            const chunked = await fetchChunkedAssetWithCache({
              bridge: targetBridge,
              cache,
              originHash: parsed.originHash,
              pluginId: parsed.pluginId,
              workspaceRoot,
              assetPath: parsed.assetPath,
              ifNoneMatch,
              chunkSizeBytes,
              cachedEntry,
            });
            bytes = chunked.bytes;
            contentType = chunked.contentType;
            etag = chunked.etag;
            notModified = chunked.notModified;
          } else {
            throw smallErr;
          }
        }
      } else if (hasChunkRpc) {
        const chunked = await fetchChunkedAssetWithCache({
          bridge: targetBridge,
          cache,
          originHash: parsed.originHash,
          pluginId: parsed.pluginId,
          workspaceRoot,
          assetPath: parsed.assetPath,
          ifNoneMatch: rangeHeader ? '' : ifNoneMatch,
          chunkSizeBytes,
          cachedEntry,
        });
        bytes = chunked.bytes;
        contentType = chunked.contentType;
        etag = chunked.etag;
        notModified = chunked.notModified;
      } else if (hasSmallRpc) {
        const smallRes = await targetBridge.readPluginAsset({
          pluginId: parsed.pluginId,
          workspaceRoot,
          assetPath: parsed.assetPath,
          ifNoneMatch: rangeHeader ? '' : ifNoneMatch,
        });
        contentType = smallRes.contentType || 'application/octet-stream';
        etag = smallRes.etag || '';
        notModified = Boolean(smallRes.notModified);
        bytes =
          smallRes.content instanceof Uint8Array
            ? smallRes.content
            : new Uint8Array(smallRes.content ?? []);
      } else {
        return new Response('Plugin asset reader unavailable', { status: 502 });
      }

      if (assetIndexKey && etag) {
        latestEtagByAssetKey.set(assetIndexKey, etag);
      }

      const headers = buildPluginAssetResponseHeaders({
        originHash: parsed.originHash,
        requestOrigin,
        assetPath: parsed.assetPath,
        contentType,
        etag,
        allowWasmEval,
      });

      if (notModified && !rangeHeader) {
        return new Response(null, { status: 304, headers });
      }

      headers.set('Content-Type', contentType);
      headers.set('Accept-Ranges', 'bytes');

      if (rangeHeader) {
        const range = parseByteRangeHeader(rangeHeader, bytes.byteLength);
        if (range.kind === 'invalid') {
          headers.set('Content-Range', `bytes */${bytes.byteLength}`);
          return new Response(null, { status: 416, headers });
        }
        if (range.kind === 'range') {
          const slice = bytes.subarray(range.start, range.end + 1);
          headers.set('Content-Range', `bytes ${range.start}-${range.end}/${bytes.byteLength}`);
          headers.set('Content-Length', String(slice.byteLength));
          return new Response(Buffer.from(slice), { status: 206, headers });
        }
      }

      headers.set('Content-Length', String(bytes.byteLength));
      return new Response(Buffer.from(bytes), { status: 200, headers });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /NOT_FOUND|ENOENT/i.test(message)
        ? 404
        : /PERMISSION_DENIED|untrusted/i.test(message)
          ? 403
          : /PLUGIN_ASSET_TOO_LARGE/i.test(message)
            ? 413
            : 502;
      return new Response(message, { status });
    }
  });

  return () => {
    protocol.unhandle(VERDOR_PLUGIN_SCHEME);
  };
}

// ==============================
// 私有分片拉取、响应头加固与 URL 辅助函数
// ==============================

function deleteEtagIndexForOrigin(originHash: string): void {
  const prefix = `${originHash}::`;
  for (const key of Array.from(latestEtagByAssetKey.keys())) {
    if (key.startsWith(prefix)) {
      latestEtagByAssetKey.delete(key);
    }
  }
}

function isWellFormedUnregisteredOriginUrl(rawUrl: string): boolean {
  try {
    if (typeof rawUrl !== 'string' || !rawUrl || /[\0]|%00/i.test(rawUrl)) {
      return false;
    }
    const rawPathPart = rawUrl.split('?')[0]?.split('#')[0] ?? '';
    if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e|\\|%5c|\0/i.test(rawPathPart)) {
      return false;
    }
    const u = new URL(rawUrl);
    if (u.protocol !== `${VERDOR_PLUGIN_SCHEME}:`) {
      return false;
    }
    const host = decodeURIComponent(u.hostname).trim().toLowerCase();
    return ORIGIN_HASH_RE.test(host) && !pluginOriginRegistry.has(host);
  } catch {
    return false;
  }
}

function isHtmlAsset(contentType: string, assetPath: string): boolean {
  const lowerCt = (contentType || '').toLowerCase();
  if (lowerCt.includes('text/html') || lowerCt.includes('application/xhtml+xml')) {
    return true;
  }
  const lowerPath = (assetPath || '').toLowerCase();
  return lowerPath.endsWith('.html') || lowerPath.endsWith('.htm');
}

function buildPluginAssetResponseHeaders(params: {
  readonly originHash?: string;
  readonly requestOrigin: string;
  readonly assetPath: string;
  readonly contentType: string;
  readonly etag: string;
  readonly allowWasmEval: boolean;
}): Headers {
  const headers = new Headers();
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Content-Security-Policy', buildPluginSandboxCsp({ allowWasmEval: params.allowWasmEval }));

  // 严禁返回 Access-Control-Allow-Origin: * 或 null；仅单源精确回显同一 originHash
  if (params.originHash) {
    const expectedOrigin = `${VERDOR_PLUGIN_SCHEME}://${params.originHash}`;
    if (params.requestOrigin === expectedOrigin) {
      headers.set('Access-Control-Allow-Origin', expectedOrigin);
      headers.set('Vary', 'Origin');
    }
  }

  if (params.etag) {
    headers.set('ETag', params.etag);
  }

  if (isHtmlAsset(params.contentType, params.assetPath)) {
    headers.set('Cache-Control', 'no-store');
  } else if (params.etag) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }

  return headers;
}

function shouldFallbackToChunkedRead(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /PLUGIN_ASSET_TOO_LARGE|too\s+large|exceeds\s+\d+|5\s*MiB|chunk/i.test(message);
}

async function fetchChunkedAssetWithCache(params: {
  readonly bridge: ReturnType<ConnectionManager['getBridge']>;
  readonly cache?: PluginAssetDiskCache;
  readonly originHash?: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
  readonly assetPath: string;
  readonly ifNoneMatch: string;
  readonly chunkSizeBytes: number;
  readonly cachedEntry: ReturnType<PluginAssetDiskCache['get']>;
}): Promise<{
  readonly notModified: boolean;
  readonly contentType: string;
  readonly etag: string;
  readonly bytes: Uint8Array;
}> {
  const firstRes: ReadPluginAssetChunkResult = await params.bridge.readPluginAssetChunk({
    pluginId: params.pluginId,
    workspaceRoot: params.workspaceRoot,
    assetPath: params.assetPath,
    offset: 0,
    maxBytes: params.chunkSizeBytes,
    ifNoneMatch: params.ifNoneMatch || params.cachedEntry?.etag || '',
  });

  if (firstRes.notModified) {
    // 若是客户端自己携带的 ifNoneMatch 命中，直接 304；若是由本地缓存触发的协商命中，回传缓存字节
    if (params.ifNoneMatch && (!params.cachedEntry || params.ifNoneMatch === params.cachedEntry.etag)) {
      return {
        notModified: true,
        contentType: firstRes.contentType || params.cachedEntry?.contentType || 'application/octet-stream',
        etag: firstRes.etag || params.cachedEntry?.etag || params.ifNoneMatch,
        bytes: new Uint8Array(0),
      };
    }
    if (params.cachedEntry) {
      return {
        notModified: false,
        contentType: params.cachedEntry.contentType,
        etag: params.cachedEntry.etag,
        bytes: params.cachedEntry.bytes,
      };
    }
  }

  const contentType = firstRes.contentType || 'application/octet-stream';
  const etag = firstRes.etag || '';
  const expectedSha = (firstRes.fileSha256 || '').trim().toLowerCase();
  const totalBytes = firstRes.totalBytes;

  if (totalBytes > MAX_PLUGIN_ASSET_CHUNKED_BYTES) {
    throw new Error('PLUGIN_ASSET_TOO_LARGE: asset exceeds 64 MiB maximum');
  }

  // 若服务端返回的新 ETag 在磁盘缓存中已有完整校验副本，直接复用零后续分片拉取
  if (params.cache && params.originHash && etag) {
    const hit = params.cache.get(params.originHash, etag, params.assetPath);
    if (hit && (!expectedSha || hit.fileSha256 === expectedSha)) {
      return {
        notModified: false,
        contentType: hit.contentType,
        etag: hit.etag,
        bytes: hit.bytes,
      };
    }
  }

  const chunks: Uint8Array[] = [];
  let collected = 0;
  const firstChunk =
    firstRes.chunk instanceof Uint8Array ? firstRes.chunk : new Uint8Array(firstRes.chunk ?? []);
  if (firstChunk.byteLength > 0) {
    chunks.push(firstChunk);
    collected += firstChunk.byteLength;
  }

  let eof = Boolean(firstRes.eof);
  while (!eof) {
    if (collected > MAX_PLUGIN_ASSET_CHUNKED_BYTES) {
      throw new Error('PLUGIN_ASSET_TOO_LARGE: streamed chunks exceeded 64 MiB');
    }
    const nextRes = await params.bridge.readPluginAssetChunk({
      pluginId: params.pluginId,
      workspaceRoot: params.workspaceRoot,
      assetPath: params.assetPath,
      offset: collected,
      maxBytes: params.chunkSizeBytes,
    });
    const part =
      nextRes.chunk instanceof Uint8Array ? nextRes.chunk : new Uint8Array(nextRes.chunk ?? []);
    if (part.byteLength === 0 && !nextRes.eof) {
      throw new Error('PLUGIN_ASSET_CHUNK_STALLED: empty non-eof chunk');
    }
    if (part.byteLength > 0) {
      chunks.push(part);
      collected += part.byteLength;
    }
    eof = Boolean(nextRes.eof);
  }

  if (collected > MAX_PLUGIN_ASSET_CHUNKED_BYTES) {
    throw new Error('PLUGIN_ASSET_TOO_LARGE: assembled asset exceeded 64 MiB');
  }
  if (totalBytes > 0 && collected !== totalBytes) {
    throw new Error(
      `PLUGIN_ASSET_SIZE_MISMATCH: expected ${totalBytes} bytes, received ${collected}`,
    );
  }

  const assembled = new Uint8Array(collected);
  let cursor = 0;
  for (const part of chunks) {
    assembled.set(part, cursor);
    cursor += part.byteLength;
  }

  const actualSha = crypto.createHash('sha256').update(assembled).digest('hex');
  if (expectedSha && actualSha !== expectedSha) {
    throw new Error(
      `PLUGIN_ASSET_CHECKSUM_MISMATCH: expected ${expectedSha}, got ${actualSha}`,
    );
  }

  if (params.cache && params.originHash && etag) {
    try {
      params.cache.put({
        originHash: params.originHash,
        etag,
        assetPath: params.assetPath,
        contentType,
        fileSha256: expectedSha || actualSha,
        bytes: assembled,
      });
    } catch {
      // 磁盘缓存写失败不阻断单次正常内存响应
    }
  }

  return {
    notModified: false,
    contentType,
    etag,
    bytes: assembled,
  };
}

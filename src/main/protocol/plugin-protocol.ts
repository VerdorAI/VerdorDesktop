import { protocol } from 'electron';
import {
  computePluginOriginHash,
  type BuildPluginAssetUrlInput,
  type BuildPluginAssetUrlResult,
} from '../../shared/types/plugin';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出协议常量、Scheme 注册、Origin 绑定、URL 解析与处理器
// ==============================

/**
 * `[Main]` 幽篁插件静态资源自定义协议 Scheme 名称。
 */
export const VERDOR_PLUGIN_SCHEME = 'verdor-plugin';

/**
 * `[Main]` `verdor-plugin://` 特权协议配置描述符，供 {@link ./register-schemes#registerVerdorPrivilegedSchemes | registerVerdorPrivilegedSchemes} 合并单次注册。
 */
export const PLUGIN_PRIVILEGED_SCHEME = {
  scheme: VERDOR_PLUGIN_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: false,
  },
} as const;

/**
 * `[Main]` 多设备隔离下按 `originHash` 登记的插件静态资源路由绑定记录（`design/0082`）。
 */
export interface PluginOriginBinding {
  readonly originHash: string;
  readonly nodeId: string;
  readonly daemonId: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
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

const ORIGIN_HASH_RE = /^[a-f0-9]{26}$/;
const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{1,47}$/;

const pluginOriginRegistry = new Map<string, PluginOriginBinding>();

/**
 * `[Main]` 在 `app.whenReady()` 之前将 `verdor-plugin://` 注册为受信任的特权标准安全协议。
 *
 * @remarks
 * 主进程实际引导请优先调用合并入口 `registerVerdorPrivilegedSchemes()` 避免二次调用
 * `protocol.registerSchemesAsPrivileged`；保留本函数兼容历史单元测试引用。
 */
export function registerPluginProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([PLUGIN_PRIVILEGED_SCHEME]);
}

/**
 * `[Main]` 为 `(daemonId, pluginId)` 注册独占 Origin 哈希绑定并构造安全的 `verdor-plugin://<originHash>/<entry>` URL（`design/0082`）。
 *
 * @remarks
 * 同名插件在不同设备（不同 `daemonId`）上生成截然不同的 26 位十六进制 `originHash`，
 * 从而实现浏览器 `localStorage` / `IndexedDB` 与 1 年 `immutable` HTTP 缓存的彻底隔离。
 */
export function registerPluginOriginBinding(
  input: BuildPluginAssetUrlInput,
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
  pluginOriginRegistry.set(originHash, {
    originHash,
    nodeId,
    daemonId,
    pluginId,
    workspaceRoot,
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
 * `[Main]` 按 26 位 `originHash` 反查已登记的插件多设备路由绑定。
 */
export function resolvePluginOriginBinding(originHash: string): PluginOriginBinding | null {
  return pluginOriginRegistry.get((originHash ?? '').trim().toLowerCase()) ?? null;
}

/**
 * `[Main]` 单节点断连时仅清除归属该 `nodeId` 的插件 Origin 绑定，绝不影响其他在线设备。
 */
export function clearPluginOriginBindingsForNode(nodeId: string): void {
  const target = (nodeId ?? '').trim();
  if (!target) return;
  for (const [originHash, binding] of pluginOriginRegistry.entries()) {
    if (binding.nodeId === target) {
      pluginOriginRegistry.delete(originHash);
    }
  }
}

/**
 * `[Main]` 清空内存中的全部插件 Origin 绑定（应用退出或单元测试清理用）。
 */
export function clearAllPluginOriginBindings(): void {
  pluginOriginRegistry.clear();
}

/**
 * `[Main]` 解析并校验 `verdor-plugin://<originHash|plugin-id>/<asset-path>?pluginId=...&workspaceRoot=...` URL。
 *
 * @remarks
 * 安全防御规则：
 * 1. 在 WHATWG `new URL()` 标准化折叠 `/../` 之前，预先对原始路径分段拦截 `..`、`%2e%2e`、
 *    反斜杠 `\`、`%5c` 及空字节 `\0` / `%00`；
 * 2. 校验协议必须为 `verdor-plugin:`；优先支持 26 位小写十六进制 `<originHash>`（经注册表或
 *    `?pluginId=` 解析插件 ID），同时向后兼容未注册的旧版 `<plugin-id>` 主机名格式；
 * 3. 对解码后的路径再次检查不得包含 `..`、`\` 或 `\0`，移除前导斜杠后空路径默认回退为 `'index.html'`；
 * 4. 提取查询参数 `workspaceRoot`（缺省时回退绑定工作区或 `''`）。
 *
 * @param rawUrl - 待解析的完整插件资源 URL
 * @returns 解析成功的 {@link ParsedVerdorPluginUrl}；任意格式非法或存在路径穿越嫌疑时返回 `null`
 */
export function parseVerdorPluginUrl(rawUrl: string): ParsedVerdorPluginUrl | null {
  try {
    if (typeof rawUrl !== 'string' || !rawUrl || /[\0]|%00/i.test(rawUrl)) {
      return null;
    }
    // 必须在 WHATWG URL 标准化折叠 `/../` 之前拦截原始路径穿越字符或编码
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

    // 1. 新版 26-hex 跨设备隔离 originHash 格式（已登记或携带 pluginId 查询参数）
    if (ORIGIN_HASH_RE.test(host) && (pluginOriginRegistry.has(host) || u.searchParams.has('pluginId'))) {
      const binding = pluginOriginRegistry.get(host);
      const rawQueryPluginId = u.searchParams.get('pluginId');
      const queryPluginId = rawQueryPluginId !== null ? rawQueryPluginId.trim().toLowerCase() : '';
      if (queryPluginId && !PLUGIN_ID_RE.test(queryPluginId)) {
        return null;
      }
      const pluginId = queryPluginId || binding?.pluginId || '';
      if (!pluginId || !PLUGIN_ID_RE.test(pluginId)) {
        return null;
      }
      const workspaceRoot = u.searchParams.get('workspaceRoot') ?? binding?.workspaceRoot ?? '';
      return {
        pluginId,
        assetPath: trimmedPath,
        workspaceRoot,
        originHash: host,
        ...(binding?.nodeId ? { nodeId: binding.nodeId } : {}),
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
 * `[Main]` 注册 `verdor-plugin://` 协议请求处理器，将插件资产读取严格代理至归属节点 Daemon。
 *
 * @remarks
 * 安全与缓存契约：
 * - Electron 主进程**绝不直接从本地磁盘读取插件文件**，全部请求经 `manager.getBridge().forNode(nodeId).readPluginAsset`
 *   转发至归属 VerdorDaemon 执行信任校验与沙盒读取；
 * - 对携带 26 位 `originHash` 的新版 URL，强制核验绑定存在且 `pluginId` 与登记值完全一致，防范跨插件/跨节点伪造；
 * - 响应强制注入 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 与严格沙盒 CSP
 *   （禁用 `connect-src`、`object-src` 与 `base-uri`）；
 * - 支持通过请求头 `if-none-match` 透传 `ETag` 协商并返回 `304`，附带 ETag 时启用长期 `immutable` 缓存；
 * - URL 非法返回 `400`，未登记 Origin 返回 `404`，跨插件伪造返回 `403`，Daemon 报错映射为 `404`/`403`/`502`。
 *
 * 应在 `app.whenReady()` 之后调用，并在应用退出清理阶段执行返回的卸载函数。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例，用于获取 RPC 桥接门面
 * @returns 用于注销 `verdor-plugin://` 协议处理的回调函数（调用 `protocol.unhandle`）
 */
export function registerPluginProtocolHandler(manager: ConnectionManager): () => void {
  protocol.handle(VERDOR_PLUGIN_SCHEME, async (request) => {
    const parsed = parseVerdorPluginUrl(request.url);
    if (!parsed) {
      return new Response('Forbidden plugin asset URL', { status: 400 });
    }

    const rootBridge = manager.getBridge();
    let targetBridge = rootBridge;
    let workspaceRoot = parsed.workspaceRoot;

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
    }

    const ifNoneMatch = request.headers.get('if-none-match') ?? '';
    try {
      const res = await targetBridge.readPluginAsset({
        pluginId: parsed.pluginId,
        workspaceRoot,
        assetPath: parsed.assetPath,
        ifNoneMatch,
      });

      const headers = new Headers();
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Content-Security-Policy', PLUGIN_IFRAME_CSP);
      headers.set('Referrer-Policy', 'no-referrer');
      if (res.etag) {
        headers.set('ETag', res.etag);
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      }

      if (res.notModified) {
        return new Response(null, { status: 304, headers });
      }

      headers.set('Content-Type', res.contentType || 'application/octet-stream');
      return new Response(Buffer.from(res.content), { status: 200, headers });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /NOT_FOUND|ENOENT/i.test(message)
        ? 404
        : /PERMISSION_DENIED|untrusted/i.test(message)
          ? 403
          : 502;
      return new Response(message, { status });
    }
  });

  return () => {
    protocol.unhandle(VERDOR_PLUGIN_SCHEME);
  };
}

// ==============================
// 私有插件沙盒 CSP 策略常量
// ==============================

const PLUGIN_IFRAME_CSP = [
  "default-src 'self' verdor-plugin: data: blob:",
  "script-src 'self' verdor-plugin: 'unsafe-inline'",
  "style-src 'self' verdor-plugin: 'unsafe-inline'",
  "img-src 'self' verdor-plugin: data: blob:",
  "font-src 'self' verdor-plugin: data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

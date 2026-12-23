import { protocol } from 'electron';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出协议常量、Scheme 注册、URL 解析与处理器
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
 * `[Main]` 解析并校验 `verdor-plugin://<plugin-id>/<asset-path>?workspaceRoot=...` URL。
 *
 * @remarks
 * 安全防御规则：
 * 1. 在 WHATWG `new URL()` 标准化折叠 `/../` 之前，预先对原始路径分段拦截 `..`、`%2e%2e`、
 *    反斜杠 `\` 及空字节 `\0`；
 * 2. 校验协议必须为 `verdor-plugin:`，且 `pluginId`（经解码并转小写）必须满足
 *    `/^[a-z][a-z0-9-]{1,47}$/`；
 * 3. 对解码后的路径再次检查不得包含 `..`、`\` 或 `\0`，移除前导斜杠后空路径默认回退为 `'index.html'`；
 * 4. 提取查询参数 `workspaceRoot`（缺省时返回 `''`）。
 *
 * @param rawUrl - 待解析的完整插件资源 URL
 * @returns 解析成功的 `{ pluginId, assetPath, workspaceRoot }`；任意格式非法或存在路径穿越嫌疑时返回 `null`
 */
export function parseVerdorPluginUrl(rawUrl: string): {
  pluginId: string;
  assetPath: string;
  workspaceRoot: string;
} | null {
  try {
    // 必须在 WHATWG URL 标准化折叠 `/../` 之前拦截原始路径穿越字符或编码
    const rawPathPart = rawUrl.split('?')[0]?.split('#')[0] ?? '';
    if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e|\\|\0/i.test(rawPathPart)) {
      return null;
    }
    const u = new URL(rawUrl);
    if (u.protocol !== `${VERDOR_PLUGIN_SCHEME}:`) {
      return null;
    }
    const pluginId = decodeURIComponent(u.hostname).trim().toLowerCase();
    if (!pluginId || !/^[a-z][a-z0-9-]{1,47}$/.test(pluginId)) {
      return null;
    }
    const decodedPath = decodeURIComponent(u.pathname || '/');
    if (decodedPath.includes('..') || decodedPath.includes('\\') || decodedPath.includes('\0')) {
      return null;
    }
    const trimmedPath = decodedPath.replace(/^\/+/, '') || 'index.html';
    const workspaceRoot = u.searchParams.get('workspaceRoot') ?? '';
    return { pluginId, assetPath: trimmedPath, workspaceRoot };
  } catch {
    return null;
  }
}

/**
 * `[Main]` 注册 `verdor-plugin://` 协议请求处理器，将插件资产读取严格代理至后端 Daemon。
 *
 * @remarks
 * 安全与缓存契约：
 * - Electron 主进程**绝不直接从本地磁盘读取插件文件**，全部请求经 `manager.getBridge().readPluginAsset`
 *   转发至已连接的 VerdorDaemon 执行信任校验与沙盒读取；
 * - 响应强制注入 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 与严格沙盒 CSP
 *   （禁用 `connect-src`、`object-src` 与 `base-uri`）；
 * - 支持通过请求头 `if-none-match` 透传 `ETag` 协商并返回 `304`，附带 ETag 时启用长期 `immutable` 缓存；
 * - URL 非法返回 `400`，Daemon 报错按消息映射为 `404`（未找到）、`403`（未受信任或无权）或 `502`。
 *
 * 应在 `app.whenReady()` 之后调用，并在应用退出清理阶段执行返回的卸载函数。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例，用于获取 RPC 桥接门面
 * @returns 用于注销 `verdor-plugin://` 协议处理的回调函数（调用 `protocol.unhandle`）
 */
export function registerPluginProtocolHandler(manager: ConnectionManager): () => void {
  const bridge = manager.getBridge();

  protocol.handle(VERDOR_PLUGIN_SCHEME, async (request) => {
    const parsed = parseVerdorPluginUrl(request.url);
    if (!parsed) {
      return new Response('Forbidden plugin asset URL', { status: 400 });
    }

    const ifNoneMatch = request.headers.get('if-none-match') ?? '';
    try {
      const res = await bridge.readPluginAsset({
        pluginId: parsed.pluginId,
        workspaceRoot: parsed.workspaceRoot,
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

import { protocol } from 'electron';
import type { ConnectionManager } from '../connection-manager';

export const VERDOR_PLUGIN_SCHEME = 'verdor-plugin';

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

/**
 * Registers `verdor-plugin://` as a privileged standard secure scheme BEFORE `app.whenReady()`.
 */
export function registerPluginProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: VERDOR_PLUGIN_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: false,
      },
    },
  ]);
}

/**
 * Parses a `verdor-plugin://<plugin-id>/<asset-path>` URL into pluginId, assetPath, and optional workspaceRoot.
 * Rejects any path containing raw traversal tokens (`..`) before forwarding to Daemon.
 */
export function parseVerdorPluginUrl(rawUrl: string): {
  pluginId: string;
  assetPath: string;
  workspaceRoot: string;
} | null {
  try {
    // Reject raw traversal tokens before WHATWG URL normalization collapses `/../`.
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
 * Handles `verdor-plugin://<plugin-id>/<asset>` by proxying strictly through
 * `DaemonClient.readPluginAsset` (never touching local disk directly in Electron main),
 * honoring `If-None-Match` ETag revalidation and returning strong immutable cache headers.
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

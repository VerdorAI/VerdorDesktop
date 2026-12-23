/**
 * `[Main]` Electron 主进程同源 `'local-fonts'` 权限隔离模块（`design/0024`）。
 *
 * @remarks
 * 本模块仅运行于 Electron 主进程，对应设计与规范见 `design/0024`、`design/0013` 与 `spec/0004`，同时覆盖两类 Chromium 会话分区：
 * 1. **默认会话（`session.defaultSession`）**：
 *    - 仅放行主窗口顶层帧同源页面的 `'local-fonts'`（静默枚举本机字体）与
 *      `'clipboard-sanitized-write'`（保障代码/消息/路径复制按钮正常工作）；
 *    - 严格拒绝插件 `iframe`（`verdor-plugin://`）、第三方网页及全部其他权限；
 * 2. **右侧嵌入式浏览视图独立分区（`persist:verdor-preview`）**：
 *    - 严厉拒绝 `'local-fonts'`（防止内嵌外部网页静默采集用户全机字体指纹）。
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { session, type Session, type WebContents } from 'electron';

// ==============================
// 导出常量、类型与权限守卫装配函数
// ==============================

/** 右侧原生 `WebContentsView` 浏览预览使用的独立 Electron 会话分区标识。 */
export const PREVIEW_BROWSER_PARTITION = 'persist:verdor-preview';

/** 主窗口自身同源顶层页面允许放行的最小权限白名单。 */
const MAIN_APP_ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  'local-fonts',
  'clipboard-sanitized-write',
]);

/** 最小可测试的 WebContents 视图切片。 */
export interface PermissionWebContentsLike {
  /** 查询当前 `webContents` 是否已销毁。 */
  isDestroyed(): boolean;
  /** 获取当前 `webContents` 顶层页面 URL。 */
  getURL(): string;
}

/** 最小可测试的 Electron Session 权限接口切片。 */
export interface PermissionSessionLike {
  setPermissionCheckHandler(
    handler:
      | ((
          webContents: WebContents | null,
          permission: string,
          requestingOrigin: string,
          details: { requestingUrl?: string; securityOrigin?: string; isMainFrame?: boolean },
        ) => boolean)
      | null,
  ): void;
  setPermissionRequestHandler(
    handler:
      | ((
          webContents: WebContents,
          permission: string,
          callback: (permissionGranted: boolean) => void,
          details: { requestingUrl?: string; securityOrigin?: string; isMainFrame?: boolean },
        ) => void)
      | null,
  ): void;
}

/**
 * `[Main]` {@link installAppSessionPermissions} 装配参数。
 */
export interface InstallAppSessionPermissionsOptions {
  /** 获取当前存活的主工作台窗口 `webContents`（未就绪或已销毁时返回 `null`）。 */
  readonly getMainWebContents: () => PermissionWebContentsLike | null;
  /** 开发模式 Vite Dev Server 地址（省略时默认读取 `process.env.VERDOR_RENDERER_URL`）。 */
  readonly devRendererUrl?: string | null;
  /** 生产打包态主渲染入口 HTML 文件绝对路径（用于精确收敛 `file://` 信任边界）。 */
  readonly rendererIndexPath?: string;
  /** 可选自定义默认 Session（测试注入用；默认绑定 `session.defaultSession`）。 */
  readonly targetSession?: PermissionSessionLike | Session;
  /** 可选自定义右侧浏览预览分区 Session（测试注入用；默认绑定 `session.fromPartition(PREVIEW_BROWSER_PARTITION)`）。 */
  readonly previewSession?: PermissionSessionLike | Session;
}

/**
 * 判断权限请求来源是否严格属于 VerdorDesktop 应用自身受信任主渲染源。
 *
 * @remarks
 * - 明确拒绝 `verdor-plugin:` 插件协议及任意第三方 `http:` / `https:` 源；
 * - 明确拒绝非顶层帧（`isMainFrame === false`）；
 * - 开发模式下仅接受与 `devRendererUrl` 严格同源的请求；
 * - 打包生产模式下仅接受匹配 `rendererIndexPath`（若提供）的本地 `file://` 应用入口请求。
 */
export function isTrustedAppOrigin(
  requestingOrigin: string,
  options: {
    readonly devRendererUrl?: string | null;
    readonly rendererIndexPath?: string;
    readonly requestingUrl?: string;
    readonly mainWebContentsUrl?: string;
    readonly isMainFrame?: boolean;
  } = {},
): boolean {
  if (options.isMainFrame === false) {
    return false;
  }

  const normalizedOrigin = (requestingOrigin ?? '').trim();
  const normalizedUrl = (options.requestingUrl ?? '').trim();
  const normalizedMainUrl = (options.mainWebContentsUrl ?? '').trim();

  if (
    isUntrustedScheme(normalizedOrigin) ||
    (normalizedUrl && isUntrustedScheme(normalizedUrl))
  ) {
    return false;
  }

  const devOrigin = parseHttpOrigin(options.devRendererUrl);
  if (devOrigin) {
    const originMatches = parseHttpOrigin(normalizedOrigin) === devOrigin;
    if (!originMatches) {
      return false;
    }
    if (normalizedUrl) {
      return parseHttpOrigin(normalizedUrl) === devOrigin;
    }
    return true;
  }

  // 生产打包模式：仅允许主应用本地 file:// 入口（严禁第三方 http/https 与非入口本地文档）
  if (normalizedOrigin.startsWith('http://') || normalizedOrigin.startsWith('https://')) {
    return false;
  }

  const expectedFileUrl = options.rendererIndexPath
    ? normalizeFileUrlWithoutQueryOrHash(pathToFileURL(path.resolve(options.rendererIndexPath)).href)
    : null;

  const matchesExpectedFile = (candidateUrl: string): boolean => {
    if (!candidateUrl.startsWith('file://')) return false;
    if (!expectedFileUrl) return true;
    return normalizeFileUrlWithoutQueryOrHash(candidateUrl) === expectedFileUrl;
  };

  if (normalizedUrl) {
    if (!matchesExpectedFile(normalizedUrl)) {
      return false;
    }
    return (
      normalizedOrigin === 'file://' ||
      normalizedOrigin === 'null' ||
      normalizedOrigin.startsWith('file://')
    );
  }

  if (normalizedOrigin === 'file://' || normalizedOrigin.startsWith('file://')) {
    return normalizedMainUrl ? matchesExpectedFile(normalizedMainUrl) : !expectedFileUrl;
  }

  if (normalizedOrigin === 'null') {
    return Boolean(normalizedMainUrl && matchesExpectedFile(normalizedMainUrl));
  }

  return false;
}

/**
 * 为主应用默认会话与右侧 `persist:verdor-preview` 预览分区安装最小权限守卫。
 *
 * @param options - 主窗口获取器、开发渲染源、入口文件路径与可选测试 Session 实例
 * @returns 清理/卸载全部权限处理器的函数
 */
export function installAppSessionPermissions(
  options: InstallAppSessionPermissionsOptions,
): () => void {
  const targetSession = options.targetSession ?? session.defaultSession;
  const previewSession =
    options.previewSession ?? session.fromPartition(PREVIEW_BROWSER_PARTITION);
  const resolvedDevUrl =
    options.devRendererUrl !== undefined
      ? options.devRendererUrl
      : (process.env.VERDOR_RENDERER_URL ?? '').trim() || null;
  const resolvedRendererIndexPath =
    options.rendererIndexPath ?? path.join(__dirname, '../renderer/index.html');

  const isAllowedOnDefaultSession = (
    webContents: PermissionWebContentsLike | null | undefined,
    permission: string,
    requestingOrigin: string,
    requestingUrl?: string,
    isMainFrame?: boolean,
  ): boolean => {
    if (!MAIN_APP_ALLOWED_PERMISSIONS.has(permission)) {
      return false;
    }
    const mainWebContents = options.getMainWebContents();
    if (!mainWebContents || mainWebContents.isDestroyed()) {
      return false;
    }
    if (!webContents || webContents !== mainWebContents) {
      return false;
    }
    return isTrustedAppOrigin(requestingOrigin, {
      devRendererUrl: resolvedDevUrl,
      rendererIndexPath: resolvedRendererIndexPath,
      requestingUrl,
      mainWebContentsUrl: mainWebContents.getURL(),
      isMainFrame,
    });
  };

  targetSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const requestingUrl = extractRequestingUrl(details);
    const origin = extractOriginFromDetails(details, requestingOrigin, requestingUrl);
    const isMainFrame = extractIsMainFrame(details);
    return isAllowedOnDefaultSession(webContents, permission, origin, requestingUrl, isMainFrame);
  });

  targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingUrl = extractRequestingUrl(details);
    const origin = extractOriginFromDetails(details, '', requestingUrl);
    const isMainFrame = extractIsMainFrame(details);
    const allowed = isAllowedOnDefaultSession(
      webContents,
      permission,
      origin,
      requestingUrl,
      isMainFrame,
    );
    callback(allowed);
  });

  // 右侧 WebContentsView 预览分区：严格拒绝 local-fonts（及其他敏感指纹/设备权限）
  previewSession.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'local-fonts') return false;
    return false;
  });

  previewSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'local-fonts') {
      callback(false);
      return;
    }
    callback(false);
  });

  return () => {
    targetSession.setPermissionCheckHandler(null);
    targetSession.setPermissionRequestHandler(null);
    previewSession.setPermissionCheckHandler(null);
    previewSession.setPermissionRequestHandler(null);
  };
}

// ==============================
// 私有来源解析辅助函数
// ==============================

function extractRequestingUrl(details: unknown): string | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const value = (details as { requestingUrl?: unknown }).requestingUrl;
  return typeof value === 'string' ? value : undefined;
}

function extractIsMainFrame(details: unknown): boolean | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const value = (details as { isMainFrame?: unknown }).isMainFrame;
  return typeof value === 'boolean' ? value : undefined;
}

function extractOriginFromDetails(
  details: unknown,
  fallbackOrigin: string,
  requestingUrl?: string,
): string {
  const trimmedFallback = (fallbackOrigin ?? '').trim();
  if (trimmedFallback) return trimmedFallback;
  if (details && typeof details === 'object') {
    const secOrigin = (details as { securityOrigin?: unknown }).securityOrigin;
    if (typeof secOrigin === 'string' && secOrigin.trim()) {
      return secOrigin.trim();
    }
  }
  const trimmedUrl = (requestingUrl ?? '').trim();
  if (!trimmedUrl) return '';
  if (trimmedUrl.startsWith('file://')) return 'file://';
  if (isUntrustedScheme(trimmedUrl)) return trimmedUrl;
  try {
    return new URL(trimmedUrl).origin;
  } catch {
    return trimmedUrl;
  }
}

function normalizeFileUrlWithoutQueryOrHash(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'file:') return '';
    return `file://${decodeURIComponent(parsed.pathname)}`;
  } catch {
    return '';
  }
}

function parseHttpOrigin(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function isUntrustedScheme(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.startsWith('verdor-plugin:') ||
    lower.startsWith('verdor-artifact:') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('about:')
  );
}

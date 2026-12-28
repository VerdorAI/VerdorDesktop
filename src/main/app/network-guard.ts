/**
 * `[Main]` Electron 默认会话集中式网络守卫与产物下载安全门控（`design/0071`、`design/0091`）。
 *
 * @remarks
 * 本模块是主进程 `session.defaultSession.webRequest.onBeforeRequest` 的**唯一集中持有者**，
 * 通过命名规则链避免多个子系统后注册监听覆盖彼此的安全规则，同时承载：
 * 1. **祖先链帧溯源**：遍历 `details.frame` 及其所有 `parent` 祖先节点的 `url` 与 `origin`，
 *    彻底封死 `<iframe srcdoc>` / `data:` 子帧因 `details.initiator === "null"` 绕过外联拦截的漏洞；
 * 2. **7 个只读 CDN 白名单与纯离线切换**：
 *    - 仅当 `!isArtifactOfflineOnly()`、协议为 `https:`（无非标端口）、方法为 `GET` 或 `HEAD` 且主机名位于
 *      固定 7 个只读 CDN 集合时放行；
 *    - 阻断一切 `POST`/`PUT`/`PATCH`/`DELETE`、非白名单域名、跨产物 `verdor-artifact://` Origin 互访与非 HTTPS 协议，
 *      并按产物 Origin 累计被拦截计数，供前端柔和展示；
 * 3. **产物下载强弹窗防静默轰炸**：拦截源自 `verdor-artifact:` 的 `will-download` 事件，
 *    强制通过系统「另存为」确认对话框（禁止后台静默落盘与并发下载轰炸）。
 */

import path from 'node:path';
import { session, type Session } from 'electron';
import {
  ARTIFACT_ALLOWED_CDN_HOST_SET,
  type ArtifactBlockedRequestReport,
} from '../../shared/types/artifact';
import { VERDOR_ARTIFACT_SCHEME } from '../protocol/artifact-protocol';
import { VERDOR_PLUGIN_SCHEME } from '../protocol/plugin-protocol';

// ==============================
// 导出可测试接口与规则契约
// ==============================

/** 最小可测试的 Chromium `WebFrameMain` 祖先节点与子帧视图。 */
export interface NetworkGuardFrameLike {
  readonly url?: string;
  readonly origin?: string;
  readonly parent?: NetworkGuardFrameLike | null;
  readonly top?: NetworkGuardFrameLike | null;
  readonly frames?: readonly NetworkGuardFrameLike[] | null;
  readonly framesInSubtree?: readonly NetworkGuardFrameLike[] | null;
}

/** 最小可测试的 `onBeforeRequest` 详情对象。 */
export interface BeforeRequestDetailsLike {
  readonly url: string;
  readonly method?: string;
  readonly resourceType?: string;
  readonly frame?: NetworkGuardFrameLike | null;
  readonly initiator?: string;
  readonly referrer?: string;
}

/** 最小可测试的 `DownloadItem` 切片。 */
export interface DownloadItemLike {
  getURL(): string;
  getURLChain?(): string[];
  getFilename?(): string;
  setSaveDialogOptions?(options: { title?: string; defaultPath?: string }): void;
  cancel(): void;
  once?(event: string, listener: (...args: unknown[]) => void): void;
}

/** 最小可测试的 Electron `Session` 网络守卫接口切片。 */
export interface NetworkGuardSessionLike {
  readonly webRequest: {
    onBeforeRequest(
      listener:
        | ((
            details: BeforeRequestDetailsLike,
            callback: (response: { cancel?: boolean }) => void,
          ) => void)
        | null,
    ): void;
  };
  on?(
    event: 'will-download',
    listener: (
      event: unknown,
      item: DownloadItemLike,
      webContents?: { getURL?: () => string; mainFrame?: NetworkGuardFrameLike | null },
    ) => void,
  ): void;
  off?(
    event: 'will-download',
    listener: (
      event: unknown,
      item: DownloadItemLike,
      webContents?: { getURL?: () => string; mainFrame?: NetworkGuardFrameLike | null },
    ) => void,
  ): void;
  removeListener?(
    event: 'will-download',
    listener: (
      event: unknown,
      item: DownloadItemLike,
      webContents?: { getURL?: () => string; mainFrame?: NetworkGuardFrameLike | null },
    ) => void,
  ): void;
}

/** 集中式 `onBeforeRequest` 命名规则条目。 */
export interface NamedNetworkGuardRule {
  readonly name: string;
  /** 返回 `{ cancel: true | false }` 立即终结判定；返回 `null` 移交规则链下一项。 */
  readonly evaluate: (details: BeforeRequestDetailsLike) => { readonly cancel: boolean } | null;
}

/** 祖先链溯源结果（产物沙箱）。 */
export interface ArtifactFrameOriginMatch {
  readonly isArtifactContext: true;
  readonly originHash: string;
  readonly matchedUrl: string;
}

/** 祖先链溯源结果（插件沙箱，`design/0091`）。 */
export interface PluginFrameOriginMatch {
  readonly isPluginContext: true;
  readonly originHash: string;
  readonly matchedUrl: string;
}

/** 插件沙箱出站请求被拦截时的上报记录（`design/0091`）。 */
export interface PluginBlockedRequestReport {
  readonly originHash: string;
  readonly url: string;
  readonly method: string;
  readonly reason: 'cross_plugin_origin' | 'disallowed_egress';
  readonly timestampUnixMs: number;
}

/**
 * `[Main]` {@link MainNetworkGuard} 构造选项。
 *
 * @remarks
 * 用于注入产物纯离线判定回调、Origin 反查回调、被拦截外联事件回调及单元测试用 Mock Session。
 */
export interface MainNetworkGuardOptions {
  /** 读取当前是否启用网页产物纯离线模式。 */
  readonly isArtifactOfflineOnly: () => boolean;
  /** 可选：根据 `originHash` 反查产物 `artifactId`。 */
  readonly resolveArtifactId?: (originHash: string) => string | undefined;
  /** 可选：每次拦截源自产物沙箱的外联请求时触发的通知回调。 */
  readonly onBlockedRequest?: (report: ArtifactBlockedRequestReport) => void;
  /** 可选：每次拦截源自 `verdor-plugin://` 沙箱的跨插件或公网外联请求时触发的回调（`design/0091`）。 */
  readonly onPluginBlockedRequest?: (report: PluginBlockedRequestReport) => void;
  /** 可选：保存对话框标题提供器。 */
  readonly getSaveDialogTitle?: () => string;
  /** 可选自定义 Session（默认绑定 `session.defaultSession`，单测可注入 Mock）。 */
  readonly targetSession?: NetworkGuardSessionLike | Session;
}

// ==============================
// 导出祖先链帧溯源纯函数
// ==============================

const ARTIFACT_SCHEME_PREFIX = `${VERDOR_ARTIFACT_SCHEME}:`;
const PLUGIN_SCHEME_PREFIX = `${VERDOR_PLUGIN_SCHEME}:`;
const PLUGIN_ORIGIN_HASH_RE = /^[a-f0-9]{26}$/;
const MAX_FRAME_ANCESTOR_DEPTH = 32;
const MAX_SUBTREE_FRAME_NODES = 256;

function isArtifactDownloadCandidateUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('blob:')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol.toLowerCase() === 'https:' &&
      ARTIFACT_ALLOWED_CDN_HOST_SET.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/**
 * 广度优先遍历 `mainFrame` 的 `framesInSubtree`（兼容递归 `frames`），检测是否存在活跃 `verdor-artifact://` 子帧。
 */
export function hasArtifactFrameInSubtree(
  rootFrame: NetworkGuardFrameLike | null | undefined,
): boolean {
  if (!rootFrame) return false;
  const visited = new Set<NetworkGuardFrameLike>();
  const queue: NetworkGuardFrameLike[] = [rootFrame];
  let cursorIdx = 0;

  while (cursorIdx < queue.length && visited.size < MAX_SUBTREE_FRAME_NODES) {
    const frame = queue[cursorIdx]!;
    cursorIdx += 1;
    if (visited.has(frame)) continue;
    visited.add(frame);

    if (
      extractArtifactOriginFromValue(frame.url) !== null ||
      extractArtifactOriginFromValue(frame.origin) !== null
    ) {
      return true;
    }

    if (Array.isArray(frame.framesInSubtree)) {
      for (const child of frame.framesInSubtree) {
        if (child && !visited.has(child)) {
          queue.push(child);
        }
      }
    }
    if (Array.isArray(frame.frames)) {
      for (const child of frame.frames) {
        if (child && !visited.has(child)) {
          queue.push(child);
        }
      }
    }
  }

  return false;
}

function extractArtifactOriginFromValue(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith(ARTIFACT_SCHEME_PREFIX)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.hostname.toLowerCase() || null;
    } catch {
      const match = /^verdor-artifact:\/\/([^/?#]+)/i.exec(trimmed);
      return match ? match[1]!.toLowerCase() : null;
    }
  }
  if (lower.startsWith(`blob:${ARTIFACT_SCHEME_PREFIX}`)) {
    const inner = trimmed.slice('blob:'.length);
    return extractArtifactOriginFromValue(inner);
  }
  return null;
}

/**
 * 沿 `details.frame` 及其全部 `parent` 祖先节点逐级溯源，判断是否处于 `verdor-artifact://` 沙箱上下文。
 *
 * @remarks
 * 即使子帧为 `<iframe srcdoc>` 或 `data:` URL（导致 Chromium 上报 `details.initiator === "null"`
 * 且子帧自身 `origin === "null"`），遍历 `frame.parent` 祖先链仍会精准命中顶层产物 `verdor-artifact:` 源。
 */
export function findArtifactOriginInFrameAncestors(
  details: Pick<BeforeRequestDetailsLike, 'frame' | 'initiator' | 'referrer'>,
): ArtifactFrameOriginMatch | null {
  const visited = new Set<NetworkGuardFrameLike>();
  let cursor: NetworkGuardFrameLike | null | undefined = details.frame;
  let depth = 0;

  while (cursor && depth < MAX_FRAME_ANCESTOR_DEPTH && !visited.has(cursor)) {
    visited.add(cursor);
    depth += 1;

    const fromUrl = extractArtifactOriginFromValue(cursor.url);
    if (fromUrl) {
      return {
        isArtifactContext: true,
        originHash: fromUrl,
        matchedUrl: cursor.url ?? '',
      };
    }

    const fromOrigin = extractArtifactOriginFromValue(cursor.origin);
    if (fromOrigin) {
      return {
        isArtifactContext: true,
        originHash: fromOrigin,
        matchedUrl: cursor.origin ?? '',
      };
    }

    cursor = cursor.parent;
  }

  // 检查 frame.top 兜底
  const topFrame = details.frame?.top;
  if (topFrame && !visited.has(topFrame)) {
    const fromTopUrl = extractArtifactOriginFromValue(topFrame.url);
    if (fromTopUrl) {
      return {
        isArtifactContext: true,
        originHash: fromTopUrl,
        matchedUrl: topFrame.url ?? '',
      };
    }
    const fromTopOrigin = extractArtifactOriginFromValue(topFrame.origin);
    if (fromTopOrigin) {
      return {
        isArtifactContext: true,
        originHash: fromTopOrigin,
        matchedUrl: topFrame.origin ?? '',
      };
    }
  }

  // 当框架树缺失（例如 ServiceWorker 或非标准上下文）时再回退检查 initiator 与 referrer
  const fromInitiator = extractArtifactOriginFromValue(details.initiator);
  if (fromInitiator) {
    return {
      isArtifactContext: true,
      originHash: fromInitiator,
      matchedUrl: details.initiator ?? '',
    };
  }
  const fromReferrer = extractArtifactOriginFromValue(details.referrer);
  if (fromReferrer) {
    return {
      isArtifactContext: true,
      originHash: fromReferrer,
      matchedUrl: details.referrer ?? '',
    };
  }

  return null;
}

function extractPluginOriginFromValue(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith(PLUGIN_SCHEME_PREFIX)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      return host || null;
    } catch {
      const match = /^verdor-plugin:\/\/([^/?#]+)/i.exec(trimmed);
      return match ? match[1]!.toLowerCase() : null;
    }
  }
  if (lower.startsWith(`blob:${PLUGIN_SCHEME_PREFIX}`)) {
    return extractPluginOriginFromValue(trimmed.slice('blob:'.length));
  }
  return null;
}

/**
 * 沿 `details.frame` 及其全部 `parent` / `top` 祖先节点（上限 32 层）同时校验 `url` 与 `origin`，
 * 判断请求是否源自 `verdor-plugin://` 插件沙箱上下文（`design/0091 §3.2`）。
 *
 * @remarks
 * 即便插件内部套嵌 `<iframe srcdoc>` 或 `data:` 子帧（导致子帧 `origin === "null"` 且 `initiator === "null"`），
 * 祖先链 `cursor.url` 与 `cursor.origin` 仍精确锁定所属 26 位 `<originHash>`，杜绝跨插件互访与一切公网外联。
 */
export function findPluginOriginInFrameAncestors(
  details: Pick<BeforeRequestDetailsLike, 'frame' | 'initiator' | 'referrer'>,
): PluginFrameOriginMatch | null {
  const visited = new Set<NetworkGuardFrameLike>();
  let cursor: NetworkGuardFrameLike | null | undefined = details.frame;
  let depth = 0;

  while (cursor && depth < MAX_FRAME_ANCESTOR_DEPTH && !visited.has(cursor)) {
    visited.add(cursor);
    depth += 1;

    const fromUrl = extractPluginOriginFromValue(cursor.url);
    if (fromUrl) {
      return {
        isPluginContext: true,
        originHash: fromUrl,
        matchedUrl: cursor.url ?? '',
      };
    }

    const fromOrigin = extractPluginOriginFromValue(cursor.origin);
    if (fromOrigin) {
      return {
        isPluginContext: true,
        originHash: fromOrigin,
        matchedUrl: cursor.origin ?? '',
      };
    }

    cursor = cursor.parent;
  }

  const topFrame = details.frame?.top;
  if (topFrame && !visited.has(topFrame)) {
    const fromTopUrl = extractPluginOriginFromValue(topFrame.url);
    if (fromTopUrl) {
      return {
        isPluginContext: true,
        originHash: fromTopUrl,
        matchedUrl: topFrame.url ?? '',
      };
    }
    const fromTopOrigin = extractPluginOriginFromValue(topFrame.origin);
    if (fromTopOrigin) {
      return {
        isPluginContext: true,
        originHash: fromTopOrigin,
        matchedUrl: topFrame.origin ?? '',
      };
    }
  }

  const fromInitiator = extractPluginOriginFromValue(details.initiator);
  if (fromInitiator) {
    return {
      isPluginContext: true,
      originHash: fromInitiator,
      matchedUrl: details.initiator ?? '',
    };
  }
  const fromReferrer = extractPluginOriginFromValue(details.referrer);
  if (fromReferrer) {
    return {
      isPluginContext: true,
      originHash: fromReferrer,
      matchedUrl: details.referrer ?? '',
    };
  }

  return null;
}

// ==============================
// 导出集中式网络守卫类与安装入口
// ==============================

/**
 * `[Main]` Electron 默认会话的集中式出站网络请求守卫与产物下载门控控制器（`design/0071`、`design/0091`）。
 *
 * @remarks
 * 作为 `session.defaultSession.webRequest.onBeforeRequest` 与 `will-download` 的唯一注册方，
 * 依次执行命名规则链（内置产物沙箱 7 CDN 白名单/纯离线守卫与 `verdor-plugin://` 零外联守卫），
 * 并在退出或重置时通过 `uninstall()` 幂等释放监听。
 */
export class MainNetworkGuard {
  private readonly rules = new Map<string, NamedNetworkGuardRule>();
  private readonly blockedByOrigin = new Map<string, number>();
  private totalBlockedCount = 0;
  private activeArtifactDownloads = 0;
  private readonly targetSession: NetworkGuardSessionLike;
  private readonly options: MainNetworkGuardOptions;
  private installed = false;
  private readonly boundWillDownload: (
    event: unknown,
    item: DownloadItemLike,
    webContents?: { getURL?: () => string; mainFrame?: NetworkGuardFrameLike | null },
  ) => void;

  constructor(options: MainNetworkGuardOptions) {
    this.options = options;
    this.targetSession = (options.targetSession ?? session.defaultSession) as NetworkGuardSessionLike;
    this.boundWillDownload = (event, item, webContents) => {
      this.handleWillDownload(event, item, webContents);
    };

    // 注册内置第一优先级规则：产物沙箱出站网络守卫
    this.registerRule({
      name: 'artifact-sandbox-egress',
      evaluate: (details) => this.evaluateArtifactEgress(details),
    });

    // 注册内置第二优先级规则：插件沙箱零外联与跨插件隔离守卫（design/0091 §3.2）
    this.registerRule({
      name: 'plugin-sandbox-egress',
      evaluate: (details) => this.evaluatePluginEgress(details),
    });
  }

  /** 注册或替换一条命名 `onBeforeRequest` 规则（按注册顺序依次求值）。 */
  public registerRule(rule: NamedNetworkGuardRule): void {
    this.rules.set(rule.name, rule);
  }

  /** 移除指定名称的规则。 */
  public unregisterRule(name: string): boolean {
    return this.rules.delete(name);
  }

  /** 返回当前已注册的命名规则清单（供诊断与单测验证）。 */
  public listRuleNames(): string[] {
    return Array.from(this.rules.keys());
  }

  /** 将集中式守卫挂载至目标 Session（幂等）。 */
  public install(): void {
    if (this.installed) return;
    this.installed = true;

    this.targetSession.webRequest.onBeforeRequest((details, callback) => {
      const verdict = this.evaluateRequest(details);
      callback(verdict);
    });
    this.targetSession.on?.('will-download', this.boundWillDownload);
  }

  /** 卸载集中式守卫监听（幂等）。 */
  public dispose(): void {
    if (!this.installed) return;
    this.installed = false;
    this.targetSession.webRequest.onBeforeRequest(null);
    if (typeof this.targetSession.off === 'function') {
      this.targetSession.off('will-download', this.boundWillDownload);
    } else if (typeof this.targetSession.removeListener === 'function') {
      this.targetSession.removeListener('will-download', this.boundWillDownload);
    }
  }

  /** 同步求值一条请求在全部命名规则链下的放行/阻断决策（可直接供单元测试调用）。 */
  public evaluateRequest(details: BeforeRequestDetailsLike): { cancel: boolean } {
    for (const rule of this.rules.values()) {
      const result = rule.evaluate(details);
      if (result !== null) {
        return { cancel: result.cancel };
      }
    }
    return { cancel: false };
  }

  /** 获取当前累计的外联拦截统计快照。 */
  public getBlockedStats(): {
    readonly offlineOnly: boolean;
    readonly totalBlockedCount: number;
    readonly blockedByOrigin: Record<string, number>;
  } {
    const mapObj: Record<string, number> = {};
    for (const [origin, count] of this.blockedByOrigin.entries()) {
      mapObj[origin] = count;
    }
    return {
      offlineOnly: Boolean(this.options.isArtifactOfflineOnly()),
      totalBlockedCount: this.totalBlockedCount,
      blockedByOrigin: mapObj,
    };
  }

  /** 重置指定 Origin 或全部拦截计数。 */
  public resetBlockedStats(originHash?: string): void {
    if (originHash) {
      this.blockedByOrigin.delete(originHash.toLowerCase());
      return;
    }
    this.blockedByOrigin.clear();
    this.totalBlockedCount = 0;
  }

  /**
   * 处理 `will-download` 事件：源自 `verdor-artifact:` 的下载一律强制走系统「另存为」对话框，
   * 并阻止并发后台静默下载轰炸。
   */
  public handleWillDownload(
    _event: unknown,
    item: DownloadItemLike,
    webContents?: { getURL?: () => string; mainFrame?: NetworkGuardFrameLike | null },
  ): boolean {
    const downloadUrls: string[] = [item.getURL()];
    if (typeof item.getURLChain === 'function') {
      for (const u of item.getURLChain()) {
        if (u && !downloadUrls.includes(u)) downloadUrls.push(u);
      }
    }
    const urls: string[] = [...downloadUrls];
    const wcUrl = typeof webContents?.getURL === 'function' ? webContents.getURL() : '';
    if (wcUrl && !urls.includes(wcUrl)) {
      urls.push(wcUrl);
    }
    const directArtifactMatch =
      urls.some((u) => extractArtifactOriginFromValue(u) !== null) ||
      Boolean(
        webContents?.mainFrame &&
          findArtifactOriginInFrameAncestors({ frame: webContents.mainFrame }),
      );
    // 顶层窗口为应用主页面、内嵌 verdor-artifact:// 子帧触发 data: / blob: / 7 白名单 CDN 下载时，
    // 同样纳入单并发下载限流与系统「另存为」对话框强确认保护，封死子帧静默下载轰炸。
    const subframeArtifactMatch =
      !directArtifactMatch &&
      downloadUrls.some((u) => isArtifactDownloadCandidateUrl(u)) &&
      hasArtifactFrameInSubtree(webContents?.mainFrame);

    const isFromArtifact = directArtifactMatch || subframeArtifactMatch;
    if (!isFromArtifact) {
      return false;
    }

    // 防止恶意脚本在循环内触发静默下载轰炸：同一时刻仅允许 1 个产物「另存为」确认对话
    if (this.activeArtifactDownloads >= 1) {
      item.cancel();
      return true;
    }

    this.activeArtifactDownloads += 1;
    const rawName = typeof item.getFilename === 'function' ? item.getFilename() : '';
    const safeBaseName = sanitizeDownloadFilename(rawName);
    item.setSaveDialogOptions?.({
      title: this.options.getSaveDialogTitle?.() || '另存为',
      ...(safeBaseName ? { defaultPath: safeBaseName } : {}),
    });

    if (typeof item.once === 'function') {
      item.once('done', () => {
        this.activeArtifactDownloads = Math.max(0, this.activeArtifactDownloads - 1);
      });
    } else {
      this.activeArtifactDownloads = Math.max(0, this.activeArtifactDownloads - 1);
    }

    return true;
  }

  private evaluatePluginEgress(
    details: BeforeRequestDetailsLike,
  ): { readonly cancel: boolean } | null {
    const match = findPluginOriginInFrameAncestors(details);
    if (!match) {
      return null;
    }

    const method = (details.method || 'GET').trim().toUpperCase();
    const rawUrl = (details.url || '').trim();
    if (!rawUrl) {
      return this.recordPluginBlock(match.originHash, rawUrl, method, 'disallowed_egress');
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return this.recordPluginBlock(match.originHash, rawUrl, method, 'disallowed_egress');
    }

    const protocolLower = parsed.protocol.toLowerCase();

    // 1. 仅放行与祖先帧完全同一 26 位 <originHash> 的 verdor-plugin:// 资源，100% 拦截跨插件访问
    if (protocolLower === PLUGIN_SCHEME_PREFIX) {
      const targetOrigin = parsed.hostname.toLowerCase();
      if (
        PLUGIN_ORIGIN_HASH_RE.test(match.originHash) &&
        targetOrigin === match.originHash
      ) {
        return { cancel: false };
      }
      if (!PLUGIN_ORIGIN_HASH_RE.test(match.originHash) && targetOrigin === match.originHash) {
        return { cancel: false };
      }
      return this.recordPluginBlock(match.originHash, rawUrl, method, 'cross_plugin_origin');
    }

    // 2. 允许 data:、about: 与同源 blob:（严禁跨插件 blob: 或其他协议 blob:）
    if (protocolLower === 'data:' || protocolLower === 'about:') {
      return { cancel: false };
    }
    if (protocolLower === 'blob:') {
      const innerLower = rawUrl.slice('blob:'.length).trim().toLowerCase();
      if (innerLower.startsWith(PLUGIN_SCHEME_PREFIX)) {
        const innerOrigin = extractPluginOriginFromValue(rawUrl);
        if (innerOrigin && innerOrigin === match.originHash) {
          return { cancel: false };
        }
        return this.recordPluginBlock(match.originHash, rawUrl, method, 'cross_plugin_origin');
      }
      if (innerLower.startsWith('null/')) {
        // 允许不透明帧内创建的本地对象 URL，但绝不放行 blob:http/https/file/verdor-artifact
        return { cancel: false };
      }
      return this.recordPluginBlock(match.originHash, rawUrl, method, 'disallowed_egress');
    }

    // 3. 100% 阻断一切 http(s)/ws(s)/file/verdor-artifact 等外部与跨协议出站请求
    return this.recordPluginBlock(match.originHash, rawUrl, method, 'disallowed_egress');
  }

  private recordPluginBlock(
    originHash: string,
    url: string,
    method: string,
    reason: PluginBlockedRequestReport['reason'],
  ): { readonly cancel: true } {
    this.options.onPluginBlockedRequest?.({
      originHash,
      url,
      method,
      reason,
      timestampUnixMs: Date.now(),
    });
    return { cancel: true };
  }

  private evaluateArtifactEgress(
    details: BeforeRequestDetailsLike,
  ): { readonly cancel: boolean } | null {
    const match = findArtifactOriginInFrameAncestors(details);
    if (!match) {
      return null;
    }

    const method = (details.method || 'GET').trim().toUpperCase();
    const rawUrl = (details.url || '').trim();
    if (!rawUrl) {
      return this.recordBlock(match.originHash, rawUrl, method, 'disallowed_scheme');
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return this.recordBlock(match.originHash, rawUrl, method, 'disallowed_scheme');
    }

    const protocolLower = parsed.protocol.toLowerCase();

    // 1. 允许同 Origin 的 verdor-artifact:// 内部资产，严禁跨产物 Origin 互访
    if (protocolLower === ARTIFACT_SCHEME_PREFIX) {
      const targetOrigin = parsed.hostname.toLowerCase();
      if (targetOrigin === match.originHash) {
        return { cancel: false };
      }
      return this.recordBlock(match.originHash, rawUrl, method, 'cross_artifact_origin');
    }

    // 2. 允许内联 data:、blob: 与空白文档
    if (protocolLower === 'data:' || protocolLower === 'blob:' || protocolLower === 'about:') {
      if (protocolLower === 'blob:') {
        const innerOrigin = extractArtifactOriginFromValue(rawUrl);
        if (innerOrigin && innerOrigin !== match.originHash) {
          return this.recordBlock(match.originHash, rawUrl, method, 'cross_artifact_origin');
        }
      }
      return { cancel: false };
    }

    // 3. 其余一律仅允许 HTTPS 7 个只读 CDN 白名单的 GET / HEAD 请求，且受纯离线开关硬门控
    if (protocolLower !== 'https:') {
      return this.recordBlock(match.originHash, rawUrl, method, 'disallowed_scheme');
    }

    if (this.options.isArtifactOfflineOnly()) {
      return this.recordBlock(match.originHash, rawUrl, method, 'offline_only');
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return this.recordBlock(match.originHash, rawUrl, method, 'non_readonly_method');
    }

    const host = parsed.hostname.toLowerCase();
    const port = parsed.port;
    if (
      !ARTIFACT_ALLOWED_CDN_HOST_SET.has(host) ||
      (port !== '' && port !== '443')
    ) {
      return this.recordBlock(match.originHash, rawUrl, method, 'disallowed_host');
    }

    return { cancel: false };
  }

  private recordBlock(
    originHash: string,
    url: string,
    method: string,
    reason: ArtifactBlockedRequestReport['reason'],
  ): { readonly cancel: true } {
    const nextOriginCount = (this.blockedByOrigin.get(originHash) ?? 0) + 1;
    this.blockedByOrigin.set(originHash, nextOriginCount);
    this.totalBlockedCount += 1;

    this.options.onBlockedRequest?.({
      originHash,
      artifactId: this.options.resolveArtifactId?.(originHash),
      url,
      method,
      reason,
      blockedCount: nextOriginCount,
      totalBlockedCount: this.totalBlockedCount,
      timestampUnixMs: Date.now(),
    });

    return { cancel: true };
  }
}

/**
 * `[Main]` 安装集中式网络守卫并返回实例与卸载函数。
 */
export function installMainNetworkGuard(options: MainNetworkGuardOptions): {
  readonly guard: MainNetworkGuard;
  readonly dispose: () => void;
} {
  const guard = new MainNetworkGuard(options);
  guard.install();
  return {
    guard,
    dispose: () => guard.dispose(),
  };
}

function sanitizeDownloadFilename(rawName: string): string {
  const base = path.basename(rawName.trim());
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 128);
  return cleaned || 'artifact-export';
}

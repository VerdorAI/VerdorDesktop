/**
 * `[Shared]` 右侧内嵌浏览器（`design/0013`）视口预设、几何边界、控制台错误与导航状态共享类型。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义，运行于 `[Shared]` 共享层，零 Node/Electron/DOM 依赖。
 */

// ==============================
// 浏览器面板键与视口预设类型
// ==============================

/**
 * 右侧栏内嵌浏览器宿主槽位键（与 `RightSideStack` 的 `paneIdx: 0 | 1` 一一对应）。
 */
export type BrowserPaneKey = 'pane-0' | 'pane-1';

/**
 * 原生浏览器表面标识键：
 * - 会话隔离命名空间格式（`design/0063`）：`'s:<safeSessionKey>::pane-0'` 或 `'s:<safeSessionKey>::pane-0::tab-1'`；
 * - 向后兼容旧格式：`'pane-0' | 'pane-1'` 或 `'pane-0::tab-1'`。
 */
export type BrowserSurfaceKey =
  | BrowserPaneKey
  | `${BrowserPaneKey}::${string}`
  | `s:${string}::${BrowserPaneKey}`
  | `s:${string}::${BrowserPaneKey}::${string}`;

/** 解析 {@link BrowserSurfaceKey} 后得到的结构化坐标。 */
export interface ParsedBrowserSurfaceKey {
  /** 会话安全命名空间键（旧格式表面键为 `null`）。 */
  readonly sessionKey: string | null;
  /** 所属右侧分栏槽位键。 */
  readonly paneKey: BrowserPaneKey;
  /** 可选标签页 ID（单表面模式为 `null`）。 */
  readonly tabId: string | null;
}

/** 合法浏览器表面键白名单正则（同时兼容会话命名空间与旧版格式）。 */
export const VALID_BROWSER_SURFACE_KEY_RE =
  /^(?:s:([a-zA-Z0-9_-]{1,64})::)?(pane-[01])(?:::([a-zA-Z0-9_-]{1,64}))?$/;

/** 欢迎态独立浏览器会话桶前缀（绝不透传至 AI Browser Use 或持久化会话表，design/0102）。 */
export const WELCOME_BROWSER_SESSION_PREFIX = '__welcome__::' as const;

/** 构造指定节点欢迎态专用浏览器会话桶标识。 */
export function formatWelcomeBrowserSessionId(nodeId: string): string {
  const cleanNode = nodeId.trim() || 'local';
  return `${WELCOME_BROWSER_SESSION_PREFIX}${cleanNode}`;
}

/** 判断浏览器会话桶标识是否为欢迎态专用桶（用于主进程自动化隔离与心跳过滤）。 */
export function isWelcomeBrowserSessionId(sessionId: string | null | undefined): boolean {
  return typeof sessionId === 'string' && sessionId.startsWith(WELCOME_BROWSER_SESSION_PREFIX);
}

const SAFE_SESSION_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * 将任意 `sessionId` 确定性地映射为符合表面键白名单的 `<safeSessionKey>`（`^[a-zA-Z0-9_-]{1,64}$`）。
 *
 * @remarks
 * 当 `sessionId` 本身已满足白名单时直接原样返回；若超长或包含特殊字符，则采用零依赖双路 FNV-1a 64-bit
 * 确定性哈希生成 32 位小写十六进制标识，确保 `[Main]` 与 `[Renderer]` 零差异一致。
 */
export function toSafeBrowserSessionKey(sessionId: string): string {
  const trimmed = sessionId.trim();
  if (!trimmed) {
    return 'default';
  }
  if (SAFE_SESSION_KEY_RE.test(trimmed)) {
    return trimmed;
  }
  return hashToHex32(trimmed);
}

/** 构造带会话命名空间的规范浏览器表面键 `s:<safeSessionKey>::<paneKey>[::<tabId>]`。 */
export function formatSessionBrowserSurfaceKey(
  sessionId: string,
  paneKey: BrowserPaneKey,
  tabId?: string | null,
): BrowserSurfaceKey {
  const safeSession = toSafeBrowserSessionKey(sessionId);
  const safeTab = tabId?.trim();
  if (safeTab) {
    return `s:${safeSession}::${paneKey}::${safeTab}`;
  }
  return `s:${safeSession}::${paneKey}`;
}

/** 校验给定字符串是否为合法的 {@link BrowserSurfaceKey}。 */
export function isValidBrowserSurfaceKey(surfaceKey: string): surfaceKey is BrowserSurfaceKey {
  return VALID_BROWSER_SURFACE_KEY_RE.test(surfaceKey);
}

/** 解析浏览器表面键（支持会话命名空间格式与旧格式兼容），非法键返回 `null`。 */
export function parseBrowserSurfaceKey(surfaceKey: string): ParsedBrowserSurfaceKey | null {
  const match = VALID_BROWSER_SURFACE_KEY_RE.exec(surfaceKey);
  if (!match) {
    return null;
  }
  return {
    sessionKey: match[1] ?? null,
    paneKey: match[2] as BrowserPaneKey,
    tabId: match[3] ?? null,
  };
}

function hashToHex32(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (c * 31 + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((c << 3) ^ i), 0x27d4eb2f) >>> 0;
  }
  return (
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0')
  );
}

/**
 * 内嵌浏览器视口预设模式：自适应填充容器（`'fill'`）或 390×844 居中手机预览（`'mobile_390'`）。
 */
export type BrowserViewportPreset = 'fill' | 'mobile_390';

/**
 * 相对主窗口客户区坐标系的原生 `WebContentsView` 矩形边界（像素整数）。
 */
export interface BrowserViewportBounds {
  /** 左上角 X 坐标（像素）。 */
  readonly x: number;
  /** 左上角 Y 坐标（像素）。 */
  readonly y: number;
  /** 视口宽度（像素）。 */
  readonly width: number;
  /** 视口高度（像素）。 */
  readonly height: number;
  /** 可选内缩像素；省略时沿用默认 8px，由外层景深框架自行测量内槽时传 `0`。 */
  readonly insetPx?: number;
  /** 可选原生圆角半径（像素，0..48）；省略时默认 `8`（与无内边框 `p-1` + `rounded-lg` 同心视口对齐）。 */
  readonly cornerRadiusPx?: number;
}

/**
 * 内嵌浏览器捕获的控制台告警或错误摘要条目（主进程环形缓冲保留最近 20 条）。
 */
export interface BrowserConsoleIssue {
  /** 日志严重级别（仅收集 `warning` 与 `error`）。 */
  readonly level: 'warning' | 'error';
  /** 控制台输出正文。 */
  readonly message: string;
  /** 来源脚本或页面 URL。 */
  readonly sourceId: string;
  /** 报错所在行号（1 基，未知时为 `0`）。 */
  readonly line: number;
}

/**
 * 主进程 `BrowserSurfaceManager` 推送给渲染层的导航与错误状态快照。
 */
export interface BrowserNavigationState {
  /** 归属的右侧面板或标签页表面标识键。 */
  readonly paneKey: BrowserSurfaceKey;
  /** 当前页面完整 URL。 */
  readonly url: string;
  /** 当前页面标题。 */
  readonly title: string;
  /** 当前页面经主进程安全抓取并压缩后的网站图标 Data URL（`data:image/*`），未获取或跨源重置时省略。 */
  readonly faviconUrl?: string;
  /** 页面是否处于加载中。 */
  readonly isLoading: boolean;
  /** 历史栈是否可后退。 */
  readonly canGoBack: boolean;
  /** 历史栈是否可前进。 */
  readonly canGoForward: boolean;
  /** 最近一次导航或页面加载失败的错误摘要。 */
  readonly lastError?: string;
  /** 最近捕获的控制台警告与错误队列（最多 20 条）。 */
  readonly recentConsoleErrors: readonly BrowserConsoleIssue[];
}

/**
 * 渲染层同步至主进程的会话级已打开浏览器标签页摘要（供智能体自动列举与按需接管，无需手动移交）。
 */
export interface BrowserSessionTabSummary {
  /** 标签页唯一 ID。 */
  readonly tabId: string;
  /** 对应的原生浏览器表面标识键。 */
  readonly surfaceKey: BrowserSurfaceKey;
  /** 所属右侧分栏槽位键。 */
  readonly paneKey: BrowserPaneKey;
  /** 标签页当前 URL（新建空白页可为空串）。 */
  readonly url: string;
  /** 标签页可读标题。 */
  readonly title: string;
  /** 标签页视口预设。 */
  readonly preset: BrowserViewportPreset;
  /** 是否为当前分栏选中的活跃标签页。 */
  readonly active: boolean;
  /** 是否处于尚未创建原生 `WebContentsView` 的持久化懒加载态。 */
  readonly hydratedLazy?: boolean;
}

/**
 * 调用 `setOccluded` 冻结或恢复原生浏览器视图时的可选行为参数。
 */
export interface BrowserOccludedOptions {
  /**
   * 为 `true` 时采用两阶段双缓冲冻结：在原生 `WebContentsView` 仍保持可见时先截取末帧并返回，
   * 待渲染层将快照解码并落屏后再由 `commitOccludedHidden` 隐藏原生层，彻底消除进场空底闪帧。
   */
  readonly deferHide?: boolean;
  /**
   * 解除遮挡（`occluded === false`）时附带的最新视口矩形，用于单跳原子同步边界并恢复显示。
   */
  readonly bounds?: BrowserViewportBounds;
}

/**
 * 调用 `setOccluded` 冻结或恢复原生浏览器视图时的返回结果。
 */
export interface BrowserOccludedResult {
  /** 遮挡冻结时生成的末帧 PNG Data URL（向后兼容旧桥接与测试替身）。 */
  readonly snapshotDataUrl?: string;
  /** 遮挡冻结时由 `capturePage()` 编码的二进制图像字节（优先 JPEG，避免 Base64 膨胀与主进程慢编码）。 */
  readonly snapshotBytes?: Uint8Array;
  /** {@link snapshotBytes} 对应的图像 MIME 类型。 */
  readonly snapshotMimeType?: 'image/jpeg' | 'image/png';
  /** 两阶段双缓冲冻结（`deferHide: true`）签发的单调递增令牌，供渲染层回执隐藏时校验防竞态。 */
  readonly freezeToken?: number;
  /** 解除遮挡（`occluded === false` / `revealSurface`）时目标原生视图已被空闲驱逐或销毁（`BUG 0201 / 0163`），渲染层应按需回退重新导航加载。 */
  readonly surfaceMissing?: boolean;
  /** 解除遮挡（`occluded === false` / `revealSurface`）时目标表面不属于当前活跃会话而被主进程拒绝恢复，渲染层应回滚本地可见状态并保留快照，允许后续重试重显。 */
  readonly rejectedInactiveSession?: boolean;
}

/**
 * 原生内嵌浏览器表面被销毁或驱逐时由主进程广播至渲染层的事件载荷。
 */
export interface BrowserSurfaceDisposedEvent {
  /** 被销毁或驱逐的表面键。 */
  readonly paneKey: BrowserSurfaceKey;
  /** 销毁原因（如 `'lru'` 10 分钟空闲或 16 槽容量驱逐、`'session_disposed'` 或 `'manual'`）。 */
  readonly reason: 'manual' | 'lru' | 'session_disposed';
}

// ==============================
// 同进程透明子窗口 Overlay Portal 契约（bugs/0156）
// ==============================

/** 主窗口 `window.open` 白名单放行的同进程透明子窗口名称（HoverCard / 通用浮层）。 */
export const OVERLAY_PORTAL_WINDOW_NAME = 'verdor-overlay-portal';

/** 主窗口 `window.open` 白名单放行的内嵌浏览器悬浮控制条专用透明子窗口名称。 */
export const BROWSER_PILL_PORTAL_WINDOW_NAME = 'verdor-browser-pill-portal';

/** 透明子窗口四周为投影扩散预留的默认外扩安全边距（CSS 像素）。 */
export const OVERLAY_PORTAL_SHADOW_MARGIN_PX = 16;

/**
 * 渲染层同步同进程透明子窗口 Portal 位置与尺寸的客户区矩形载荷。
 */
export interface OverlayPortalBounds {
  /** 卡片内容矩形相对主窗口客户区左上角的 X 坐标（CSS 像素）。 */
  readonly x: number;
  /** 卡片内容矩形相对主窗口客户区左上角的 Y 坐标（CSS 像素）。 */
  readonly y: number;
  /** 卡片内容矩形宽度（CSS 像素）。 */
  readonly width: number;
  /** 卡片内容矩形高度（CSS 像素）。 */
  readonly height: number;
  /** 可选四周阴影安全外扩边距（CSS 像素，默认 {@link OVERLAY_PORTAL_SHADOW_MARGIN_PX}）。 */
  readonly paddingPx?: number;
}

/**
 * 主进程应用透明子窗口屏幕坐标后回传给渲染层的实际内偏移。
 */
export interface OverlayPortalSyncResult {
  /** 透明子窗口当前是否处于有效可见态。 */
  readonly visible: boolean;
  /** 卡片内容在透明子窗口坐标系内的 X 偏移（通常等于 `paddingPx`，窗口被 OS 推回屏内时自动补偿）。 */
  readonly offsetX: number;
  /** 卡片内容在透明子窗口坐标系内的 Y 偏移（通常等于 `paddingPx`，窗口被 OS 推回屏内时自动补偿）。 */
  readonly offsetY: number;
}

// ==============================
// 内置浏览器共享 Cookie 同步类型
// ==============================

/** 桌面原生内置浏览器同步至 Daemon 共享 Cookie Store 的单条记录。 */
export interface DaemonBrowserCookieEntry {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite?: string;
  readonly expirationUnixSec?: number;
}

/** 一次性 Cookie 导入结果计数。 */
export interface DaemonBrowserImportCookiesResult {
  readonly importedCount: number;
  readonly skippedCount: number;
}

// ==============================
// Browser Use 控制态、物化协议与元素圈选标注类型（design/0061）
// ==============================

/** 内置浏览器标签页的人机共驾控制状态。 */
export type BrowserControlState =
  | 'idle'
  | 'agent_controlled'
  | 'agent_standby'
  | 'paused_by_human'
  | 'paused_by_devtools';

/** 用户针对浏览器标签页发起的控制权转换动作。 */
export type BrowserTabControlAction = 'handoff' | 'pause' | 'resume' | 'reclaim';

/** 智能体主动调用 `verdor_browser_temporary_release` 临时释放控制权时的 `pauseReason` 协议前缀（`design/0090`）。 */
export const BROWSER_TEMP_RELEASE_PAUSE_PREFIX = 'temp_release:';

/** 对话回合已结束后用户在内置浏览器点击完成恢复时上报给 Daemon 的一次性边缘信号前缀（`design/0090`）。 */
export const BROWSER_TEMP_RELEASE_COMPLETED_PREFIX = 'temp_release_completed:';

/**
 * 若 `pauseReason` 表示智能体主动发起的临时释放等待态，提取并返回面向用户展示的协助说明；否则返回 `null`。
 */
export function extractBrowserTempReleaseReason(pauseReason?: string | null): string | null {
  if (typeof pauseReason !== 'string') return null;
  if (!pauseReason.startsWith(BROWSER_TEMP_RELEASE_PAUSE_PREFIX)) return null;
  const reason = pauseReason.slice(BROWSER_TEMP_RELEASE_PAUSE_PREFIX.length).trim();
  return reason || '';
}

/** 主进程向渲染层推送的浏览器受控状态变更快照。 */
export interface BrowserControlStateEvent {
  readonly surfaceKey: BrowserSurfaceKey;
  readonly tabId: string;
  readonly ownerSessionId: string;
  readonly handedOffFromUser: boolean;
  readonly controlState: BrowserControlState;
  readonly controlEpoch: number;
  readonly stateRevision: number;
  readonly displayHost: string;
  readonly title?: string;
  readonly pauseReason?: string;
  readonly devtoolsOpened?: boolean;
  readonly surfaceDestroyed?: boolean;
}

/** 主进程请求渲染层原子创建或聚焦会话专属受控标签页的物化载荷。 */
export interface BrowserTabMaterializeEvent {
  readonly requestId: string;
  readonly sessionId: string;
  readonly tabId: string;
  readonly surfaceKey: BrowserSurfaceKey;
  readonly url: string;
  readonly viewport?: BrowserViewportPreset;
  /** 为 `false` 时仅为用户打开普通未受控预览标签页（不挂载调试器、不启用受控锁定）；省略或 `true` 表示启动即受控。 */
  readonly controlled?: boolean;
  /** 为 `true` 表示主进程已以离屏视口完成后台物化，渲染层仅写入后台会话桶且不得改动前台 UI 或回执。 */
  readonly background?: boolean;
  /** 为 `true` 表示复用并聚焦已有用户标签页，不得覆写其当前 URL 或重新触发导航。 */
  readonly preserveExistingUrl?: boolean;
}

/** 页面元素可视化圈选标注采集的结构化上下文（回填左侧输入舱 `BrowserAnnotationQuote`）。 */
export interface BrowserElementAnnotation {
  readonly annotationId: string;
  readonly surfaceKey: BrowserSurfaceKey;
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly selector: string;
  readonly role?: string;
  readonly accessibleName?: string;
  readonly textPreview?: string;
  readonly outerHtmlPreview?: string;
  readonly computedStyles?: Readonly<Record<string, string>>;
  readonly boundingBox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly note: string;
  readonly elementSnapshotDataUrl?: string;
  /** 为 `true` 表示标注模式因按 Esc、页面导航或外部关闭而结束（渲染层据此复位高亮态）。 */
  readonly cancelled?: boolean;
}

/** 内嵌原生浏览器内触发中键点击/新标签页打开链接时由主进程推送给渲染层的载荷。 */
export interface BrowserOpenLinkInTabEvent {
  /** 触发该请求的源浏览器表面标识键（用于确定目标会话、分栏与插入位置）。 */
  readonly sourceSurfaceKey: BrowserSurfaceKey;
  /** 经 HTTP(S) 白名单校验的规范目标 URL。 */
  readonly url: string;
  /** 为 `false` 表示中键/后台新建标签页不打断当前阅读；为 `true` 表示新建并立即切换激活。 */
  readonly activate: boolean;
}

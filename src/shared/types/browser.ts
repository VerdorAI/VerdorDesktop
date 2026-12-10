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
 * 原生浏览器表面标识键：支持按分栏单表面（`'pane-0' | 'pane-1'`）或多标签页表面（`'pane-0::tab-1'`）。
 */
export type BrowserSurfaceKey = BrowserPaneKey | `${BrowserPaneKey}::${string}`;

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
 * 调用 `setOccluded` 冻结或恢复原生浏览器视图时的返回结果。
 */
export interface BrowserOccludedResult {
  /** 遮挡冻结时由 `capturePage()` 生成的末帧 PNG Data URL；恢复可见或无页面时为空。 */
  readonly snapshotDataUrl?: string;
}

// ==============================
// Daemon 统一内置浏览器（verdor-browser）与 Cookie 迁移类型
// ==============================

/** Daemon 四级浏览器内核探测来源标识。 */
export type DaemonBrowserRuntimeSource = 'custom' | 'system' | 'managed' | 'missing';

/** Daemon 统一内置浏览器的内核探测状态与策略摘要。 */
export interface DaemonBrowserRuntimeInfo {
  readonly available: boolean;
  readonly source: DaemonBrowserRuntimeSource | string;
  readonly browserName: string;
  readonly executablePath: string;
  readonly managedRevision: string;
  readonly persistenceMode: string;
  readonly allowInternalCookies: boolean;
  readonly errorMessage: string;
  /** 连接旧版不支持统一浏览器的 Daemon 时为 `true`。 */
  readonly unimplemented?: boolean;
}

/** 流式下载并校验托管轻量浏览器内核的进度快照。 */
export interface DaemonBrowserInstallProgress {
  readonly stage: string;
  readonly percent: number;
  readonly downloadedBytes: number;
  readonly totalBytes: number;
  readonly message: string;
  readonly done: boolean;
  readonly runtime?: DaemonBrowserRuntimeInfo | null;
  readonly error?: string;
}

/** Daemon 统一内置浏览器的单个标签页状态快照。 */
export interface DaemonBrowserTabInfo {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly isLoading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly viewportPreset: BrowserViewportPreset | string;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly lastError: string;
  readonly recentConsoleErrors: readonly BrowserConsoleIssue[];
}

/** Daemon 推送的统一浏览器单帧画面与标签页状态包。 */
export interface DaemonBrowserFrameEvent {
  readonly tab: DaemonBrowserTabInfo;
  readonly frameDataUrl: string;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly timestampUnixMs: number;
}

/** 前端向 Daemon 统一浏览器转发的指针、滚轮或键盘事件载荷。 */
export interface DaemonBrowserInputPayload {
  readonly tabId: string;
  readonly kind: 'click' | 'mouse_down' | 'mouse_up' | 'mouse_move' | 'wheel' | 'key_down' | 'key_up' | 'insert_text';
  readonly x?: number;
  readonly y?: number;
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly button?: 'left' | 'right' | 'middle' | 'none';
  readonly clickCount?: number;
  readonly key?: string;
  readonly code?: string;
  readonly text?: string;
  readonly modifiers?: number;
}

/** 一次性迁移旧版 Electron 分区 Cookie 至 Daemon 唯一 Cookie Store 的单条记录。 */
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

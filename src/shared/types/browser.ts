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
  /** 可选内缩像素；省略时沿用默认 8px，由外层景深框架自行测量内槽时传 `0`。 */
  readonly insetPx?: number;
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
  | 'paused_by_human'
  | 'paused_by_devtools';

/** 用户针对浏览器标签页发起的控制权转换动作。 */
export type BrowserTabControlAction = 'handoff' | 'pause' | 'resume' | 'reclaim';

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

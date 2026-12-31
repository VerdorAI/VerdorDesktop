/**
 * `[Renderer]` 右侧内嵌浏览器面板状态库（`design/0013`、`design/0063`、`design/0085`、`design/0093`、`incidents/0017`、`incidents/0018`）。
 *
 * @remarks
 * 按 `${nodeId}::${sessionId}` 严格隔离每个对话的上下双分栏（`pane-0` / `pane-1`）多标签页列表、视口预设、
 * 遮挡期 `capturePage()` 静帧快照（离场主动释放且 `bySession` 上限 16 槽跳过活跃/存活手动标签，`incidents/0017`）、
 * 主进程视图空闲销毁联动清理（`incidents/0018`）、导航状态与本地开发地址，并将当前活跃会话
 * 桶实时镜像至顶层 `byPane` 与 `detectedLocalUrls`，保证既有组件与存量单测 100% 向后兼容。
 */

import { create } from 'zustand';
import {
  formatSessionBrowserSurfaceKey,
  parseBrowserSurfaceKey as parseSharedBrowserSurfaceKey,
  toSafeBrowserSessionKey,
  type BrowserConsoleIssue,
  type BrowserControlState,
  type BrowserControlStateEvent,
  type BrowserElementAnnotation,
  type BrowserNavigationState,
  type BrowserPaneKey,
  type BrowserSurfaceKey,
  type BrowserTabMaterializeEvent,
  type BrowserViewportPreset,
} from '@shared/types/browser';
import {
  MAX_PERSISTED_BROWSER_TABS_PER_PANE,
  isPersistableBrowserFaviconUrl,
  isPersistableBrowserUrl,
  type PersistedBrowserPaneState,
  type PersistedBrowserTabEntry,
} from '@shared/types/right-side';
import { releaseConversationEntranceImmediately } from '@/app/layout/conversationEntranceGate';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from './ui.store';
import type { EnqueueComposerQuoteInput } from './workspace.store';

// ==============================
// 导出浏览器标签页、会话分桶与 Store 契约
// ==============================

/** 未绑定具体会话（欢迎页或单测兼容态）使用的默认会话桶键。 */
export const DEFAULT_BROWSER_SESSION_ID = '__default__';

/**
 * 单个内嵌浏览器标签页的状态记录（Electron 端绑定独立 `surfaceKey`，Web 端对应保活 `iframe`）。
 */
export interface BrowserTabRecord {
  /** 标签页唯一 ID（例如 `tab-1`）。 */
  readonly id: string;
  /** 绑定至主进程 `BrowserSurfaceManager` 的原生表面标识（`s:<safeSessionKey>::<paneKey>::<id>` 或默认桶兼容格式）。 */
  readonly surfaceKey: BrowserSurfaceKey;
  /** 当前已提交导航的目标 URL（为空表示新标签页选址态）。 */
  readonly url: string;
  /** 地址栏当前输入草稿文本。 */
  readonly inputValue: string;
  /** 标签页可读标题（优先取页面标题，缺省时由主机名/路径推导）。 */
  readonly title: string;
  /** 最近已知的合规网站图标 Data URL（`data:image/*`），用于单行垂直标签与图标轨显示。 */
  readonly faviconUrl?: string;
  /** 视口尺寸预设（自适应填充或 390×844 手机预览）。 */
  readonly preset: BrowserViewportPreset;
  /** 遮挡冻结期由主进程 `capturePage()` 生成的末帧 PNG Data URL；活跃态为 `null`。 */
  readonly snapshotDataUrl: string | null;
  /** 主进程推送的导航状态与最近控制台错误快照；纯 Web 模式或空闲态为 `null`。 */
  readonly navState: BrowserNavigationState | null;
  /** 每次显式提交的导航请求，独立于 Chromium 推送的实际页面地址。 */
  readonly navigationRequest?: { readonly url: string; readonly token: number };
  /** 显式刷新计数，仅在用户主动点击刷新时递增，避免折叠/切换导致 Web `iframe` 重建。 */
  readonly reloadToken: number;
  /** 是否处于持久化恢复或 LRU 驱逐后的懒加载态（未激活展示前绝不创建原生视图或 Web `iframe`）。 */
  readonly hydratedLazy?: boolean;
  /** 若该标签页由智能体受控或用户移交，记录归属的会话 ID。 */
  readonly ownerSessionId?: string;
  /** 是否由用户手工打开后显式移交给智能体（用于收回时保留手动浏览分组提示与落盘还原）。 */
  readonly handedOffFromUser?: boolean;
  /** 当前 Browser Use 控制状态（默认 `'idle'`）。 */
  readonly controlState?: BrowserControlState;
  /** 单调递增控制代次号。 */
  readonly controlEpoch?: number;
  /** 单调状态修订号，防止乱序覆盖。 */
  readonly stateRevision?: number;
  /** 暂停或收回原因说明。 */
  readonly pauseReason?: string;
  /** 关联的 DevTools 窗口当前是否仍处于打开状态。 */
  readonly devtoolsOpened?: boolean;
  /** 是否由主进程自动化控制器直接创建并驱动导航（AI 专属隔离标签，绝不落盘）。 */
  readonly managedByAgent?: boolean;
  /** 是否由主进程在 `open(control=false)` 物化时完成了首次导航（避免渲染层首帧重复 `loadURL`）。 */
  readonly initialNavHandledByMain?: boolean;
}

/**
 * 单个右侧分栏内嵌浏览器槽位的状态记录。
 */
export interface BrowserPaneRecord {
  /** 该分栏下已打开的浏览器标签页列表（保持打开顺序，折叠或切换时常驻保活）。 */
  readonly tabs: readonly BrowserTabRecord[];
  /** 当前选中的标签页 ID；列表为空时为 `null`。 */
  readonly activeTabId: string | null;
  /** 当前活跃标签页已提交导航的目标 URL（为空表示空闲选址态）。 */
  readonly url: string;
  /** 当前活跃标签页地址栏输入草稿文本。 */
  readonly inputValue: string;
  /** 当前活跃标签页视口尺寸预设（自适应填充或 390×844 手机预览）。 */
  readonly preset: BrowserViewportPreset;
  /** 当前活跃标签页遮挡冻结期静帧 PNG Data URL；活跃态为 `null`。 */
  readonly snapshotDataUrl: string | null;
  /** 当前活跃标签页主进程导航状态与控制台报错快照。 */
  readonly navState: BrowserNavigationState | null;
  /** 当前活跃标签页显式提交的导航请求。 */
  readonly navigationRequest?: { readonly url: string; readonly token: number };
}

/**
 * 单个会话独占的浏览器状态桶（彻底按 `sessionId` 隔离）。
 */
export interface SessionBrowserState {
  /** 该会话的双分栏浏览器标签页记录。 */
  readonly byPane: Record<BrowserPaneKey, BrowserPaneRecord>;
  /** 该会话在终端或导航中探测到的本地回环开发 URL 列表（去重，最新在前）。 */
  readonly detectedLocalUrls: string[];
}

/**
 * 在右侧浏览器打开链接时的可选行为参数。
 */
export interface OpenRightBrowserOptions {
  /** 是否自动展开左侧网页 Sheet；默认为 `true`。 */
  readonly openSheet?: boolean;
  /** 可选初始标题（页面标题返回前用于标签列表友好展示）。 */
  readonly title?: string;
}

/**
 * 多机跨分栏精准聚焦或优雅回退打开浏览器标签的入参（`design/0093` §6.2）。
 */
export interface FocusOrOpenSessionTabInput {
  /** 目标设备节点 ID（缺省时保持当前活跃节点）。 */
  readonly nodeId?: string | null;
  /** 目标会话 ID（缺省时保持当前活跃会话）。 */
  readonly sessionId?: string | null;
  /** 目标浏览器标签页 ID（同时检索 `'pane-0'` 与 `'pane-1'`）。 */
  readonly tabId?: string | null;
  /** 当目标标签已关闭或纯 Web SPA 端不存在时回退打开的合法 HTTP(S) URL。 */
  readonly fallbackUrl?: string | null;
  /** 回退打开新标签时的可选展示标题。 */
  readonly title?: string | null;
}

/**
 * {@link BrowserStoreState.focusOrOpenSessionTab} 的执行结果描述。
 */
export interface FocusOrOpenSessionTabResult {
  /** 是否命中并切回了既有浏览器标签页。 */
  readonly focused: boolean;
  /** 是否因目标标签缺失而走 `fallbackUrl` 回退新开标签页。 */
  readonly openedFallback: boolean;
  /** 最终聚焦或新开标签页所在的右侧分栏键。 */
  readonly paneKey: BrowserPaneKey;
  /** 最终选中的标签页 ID（无可用标签时为 `null`）。 */
  readonly tabId: string | null;
}

/**
 * 单节点内嵌浏览器状态隔离分桶。
 */
export interface BrowserNodeBucket {
  readonly activeSessionId: string;
  readonly bySession: Record<string, SessionBrowserState>;
  readonly byPane: Record<BrowserPaneKey, BrowserPaneRecord>;
  readonly detectedLocalUrls: string[];
  readonly annotatingSurfaceKey: BrowserSurfaceKey | null;
  readonly pendingAnnotation: BrowserElementAnnotation | null;
  readonly pendingMaterializations: BrowserTabMaterializeEvent[];
  readonly remoteControlBySession: Record<string, Record<string, BrowserControlState>>;
}

/**
 * 内嵌浏览器状态库（{@link useBrowserStore}）的状态字段与动作契约。
 */
export interface BrowserStoreState {
  /** 当前投影到前台的活跃节点标识。 */
  activeNodeId: string;
  /** 按节点 ID 严格隔离的浏览器状态分桶映射表。 */
  byNode: Record<string, BrowserNodeBucket>;
  /** 当前投影到前台的活跃会话 ID（默认 {@link DEFAULT_BROWSER_SESSION_ID}）。 */
  activeSessionId: string;
  /** 按 `sessionId` 严格隔离的浏览器状态分桶映射表。 */
  bySession: Record<string, SessionBrowserState>;
  /** 当前 `activeSessionId` 桶的实时镜像：按右侧分栏槽位键（`'pane-0'` / `'pane-1'`）索引的记录。 */
  byPane: Record<BrowserPaneKey, BrowserPaneRecord>;
  /** 当前 `activeSessionId` 桶的实时镜像：本地回环开发 URL 列表（去重，最新在前）。 */
  detectedLocalUrls: string[];
  /** 当前正处于独立元素圈选标注模式的表面键（为空表示未开启）。 */
  annotatingSurfaceKey: BrowserSurfaceKey | null;
  /** 最近一次圈选完成等待用户补充说明并回填输入舱的元素标注载荷。 */
  pendingAnnotation: BrowserElementAnnotation | null;
  /** 待渲染层测量边界并回执 `ackTabMaterialized` 的前台物化请求队列。 */
  pendingMaterializations: BrowserTabMaterializeEvent[];
  /** 来自守护进程 `BrowserControlStateNotice` 的按会话远程受控态摘要（供侧边栏后台微感知）。 */
  remoteControlBySession: Record<string, Record<string, BrowserControlState>>;

  /** 切换当前活跃会话桶并实时更新顶层 `byPane` 与 `detectedLocalUrls` 镜像（传 `null` 回默认桶）。 */
  setActiveSession: (sessionId: string | null) => void;
  /** 从服务端持久化记录水合指定会话的手动标签（默认 `hydratedLazy: true`），同时无损保留内存中存活的 AI 受控标签。 */
  hydrateSessionManualTabs: (
    sessionId: string,
    persistedBrowser: Readonly<Record<BrowserPaneKey, PersistedBrowserPaneState>> | null | undefined,
  ) => void;
  /** 导出指定会话可持久化的手动标签快照（严格排除 `managedByAgent === true` 的 AI 专属隔离标签，并剥离移交标签的受控态）。 */
  exportPersistableBrowserState: (
    sessionId?: string | null,
  ) => Record<BrowserPaneKey, PersistedBrowserPaneState>;
  /** 主进程 LRU 驱逐空闲手动表面时，仅将该标签复位为 `hydratedLazy: true` 而保留列表条目。 */
  markSurfaceEvicted: (surfaceKey: BrowserSurfaceKey) => void;
  /** 首次激活并展示某个懒加载标签时清除其 `hydratedLazy` 标志。 */
  markTabActivated: (paneKey: BrowserPaneKey, tabId: string, sessionId?: string | null) => void;
  /** 彻底清理指定会话的浏览器分桶与导航缓存（仅在删除会话时调用）。 */
  clearSessionBucket: (sessionId: string) => void;
  /**
   * 欢迎态无缝接力至新会话时，将源会话桶（如 `__welcome__::<nodeId>`）完整过户至目标会话，
   * 原地重写全部 `surfaceKey` / `navState.paneKey` 并迁移导航问题缓存（`design/0102`）。
   */
  adoptSessionBucket: (
    fromSessionId: string,
    toSessionId: string,
  ) => ReadonlyMap<BrowserSurfaceKey, BrowserSurfaceKey>;
  /** 归档会话时清理该会话的 AI 专属隔离标签，并将已移交手动标签复位为 `idle` 只读查看态。 */
  clearSessionControlledTabs: (sessionId: string) => void;
  /** 返回指定会话当前处于活跃受控态（`controlState !== 'idle'`）的标签总数。 */
  getSessionControlledTabCount: (sessionId: string) => number;
  /** 消费来自守护进程的 `BrowserControlStateNotice`（同步路由至目标会话桶并更新侧边栏微感知表）。 */
  recordRemoteControlStateNotice: (notice: {
    readonly sessionId: string;
    readonly tabId: string;
    readonly controlState: BrowserControlState;
    readonly controlEpoch?: number;
    readonly stateRevision?: number;
    readonly displayHost?: string;
    readonly pauseReason?: string;
  }) => void;

  /** 新建一个浏览器标签页（可带初始 URL），并按需展开网页 Sheet。 */
  createTab: (
    paneKey: BrowserPaneKey,
    initialUrl?: string,
    options?: OpenRightBrowserOptions,
  ) => BrowserTabRecord;
  /** 在指定下标插入并新建一个浏览器标签页（用于拖拽链接定向插入或后台新建），默认激活并展开。 */
  insertTabAt: (
    paneKey: BrowserPaneKey,
    initialUrl?: string,
    insertIndex?: number,
    options?: OpenRightBrowserOptions & { readonly activate?: boolean },
  ) => BrowserTabRecord;
  /** 响应原生浏览器页面内鼠标中键或新标签页打开链接，在源标签紧邻下方新建标签（绝不刷新源页面）。 */
  openLinkInNewTabFromSurface: (
    sourceSurfaceKey: BrowserSurfaceKey,
    url: string,
    options?: { readonly activate?: boolean },
  ) => BrowserTabRecord | null;
  /** 同分栏内拖拽重排标签顺序（保持各标签 `surfaceKey` 与活跃态不变，零重载）。 */
  reorderTab: (paneKey: BrowserPaneKey, tabId: string, targetInsertIndex: number) => void;
  /** 选中并激活已有标签页（保留其页面状态与滚动定位，不触发重新加载），按需展开网页 Sheet。 */
  selectTab: (
    paneKey: BrowserPaneKey,
    tabId: string,
    options?: { readonly openSheet?: boolean },
  ) => void;
  /** 关闭指定标签页并触发底层原生视图回收；若无剩余标签页则自动收起 Sheet。 */
  closeTab: (paneKey: BrowserPaneKey, tabId: string) => void;
  /** 递增当前活跃标签页的显式刷新计数（供工具栏刷新按钮使用）。 */
  reloadActiveTab: (paneKey: BrowserPaneKey) => void;
  /** 设置指定分栏当前活跃标签页的地址栏输入草稿。 */
  setInputValue: (paneKey: BrowserPaneKey, value: string) => void;
  /** 更新指定分栏当前活跃标签页的已导航 URL（若尚无标签页则自动新建），并同步地址栏草稿。 */
  setPaneUrl: (paneKey: BrowserPaneKey, url: string) => void;
  /** 切换指定分栏当前活跃标签页的视口尺寸预设（`'fill'` / `'mobile_390'`）。 */
  setPreset: (paneKey: BrowserPaneKey, preset: BrowserViewportPreset) => void;
  /** 写入或清空指定表面（分栏或具体标签页）遮挡期冻结的静帧 PNG Data URL。 */
  setSnapshotDataUrl: (surfaceKey: BrowserSurfaceKey, snapshotDataUrl: string | null) => void;
  /** 应用主进程推送的导航状态与控制台报错快照。 */
  applyNavigationState: (state: BrowserNavigationState) => void;
  /** 清除指定分栏当前活跃标签页已捕获的加载错误与控制台报错。 */
  clearRecentErrors: (paneKey: BrowserPaneKey) => void;
  /** 记录一个 HTTP/HTTPS 本地回环地址（上限 12 条）。 */
  recordDetectedLocalUrl: (url: string) => void;
  /**
   * 跨模块联动：在右侧栏目标分栏打开 `browser` Tab、复用或新建目标 URL 标签页并默认展开 Sheet。
   */
  openUrlInRightBrowser: (
    url: string,
    targetPane?: BrowserPaneKey,
    options?: OpenRightBrowserOptions,
  ) => void;
  /**
   * 多机跨分栏精准聚焦：对齐 `(nodeId, sessionId)` 后同时检索 `'pane-0'` 与 `'pane-1'` 已有标签切回前台；
   * 若目标标签已关闭或纯 Web SPA 端找不到，则优雅回退 `openUrlInRightBrowser`（带 `fallbackUrl`/`title`）。
   */
  focusOrOpenSessionTab: (params: FocusOrOpenSessionTabInput) => FocusOrOpenSessionTabResult;
  /** 跨分栏迁移全部浏览器标签页与视口偏好（Tab 拖拽上下分栏或合并时调用）。 */
  transferPane: (fromPaneKey: BrowserPaneKey, toPaneKey: BrowserPaneKey) => void;
  /** 清空当前活跃会话指定分栏的全部标签页与导航静帧状态（关闭浏览器模块时调用）。 */
  clearPane: (paneKey: BrowserPaneKey) => void;
  /** 应用主进程推送的受控状态变更（按 `ownerSessionId` / `surfaceKey` 路由至目标会话桶，绝不串会话）。 */
  applyControlStateEvent: (event: BrowserControlStateEvent) => void;
  /** 响应主进程物化请求：后台会话静默写桶不抢屏、不回执；前台会话维持既有物化与展开行为。 */
  materializeControlledTab: (event: BrowserTabMaterializeEvent) => void;
  /** 完成指定物化请求回执后清除挂起标记。 */
  clearPendingMaterialize: (requestId: string) => void;
  /** 更新当前正在执行元素圈选标注的表面键。 */
  setAnnotatingSurface: (surfaceKey: BrowserSurfaceKey | null) => void;
  /** 设置或清空待确认回填的元素标注载荷。 */
  setPendingAnnotation: (annotation: BrowserElementAnnotation | null) => void;
  /** 将顶层字段原子切换投影至目标节点分桶（无损保留其他节点状态）。 */
  projectNode: (nodeId: string) => void;
  /** 单节点断连时仅清理该节点的浏览器标签与受控态（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;
  /** 重置全部会话浏览器分桶与探测地址记录（仅在断开连接或测试清理时调用）。 */
  reset: () => void;
}

// ==============================
// 导出表面键、会话同步守卫与 URL 辅助函数
// ==============================

let nextTabSequence = 1;
let nextNavRequestToken = 1;
let uiSyncSuppressDepth = 0;

/**
 * 在执行跨会话 UI 投影期间临时屏蔽 `useUiStore -> useBrowserStore` 的关闭清空联动，
 * 防止切离含浏览器页签的会话时误清目标或来源会话的浏览器标签。
 */
export function runWithBrowserUiSyncSuppressed<T>(fn: () => T): T {
  uiSyncSuppressDepth += 1;
  try {
    return fn();
  } finally {
    uiSyncSuppressDepth = Math.max(0, uiSyncSuppressDepth - 1);
  }
}

/** 查询当前是否正处于跨会话 UI 投影静默窗口内（供协调器自动同步监听器防回环）。 */
export function isBrowserUiSyncSuppressed(): boolean {
  return uiSyncSuppressDepth > 0;
}

/**
 * 推导指定会话在侧边栏展示的后台浏览器受控微感知状态（优先 `'paused_by_human'` > `'agent_controlled'` > `'agent_standby'`）。
 */
export function resolveSessionBackgroundBrowserControlState(
  state: Pick<BrowserStoreState, 'bySession' | 'remoteControlBySession'>,
  sessionId: string,
): 'agent_controlled' | 'agent_standby' | 'paused_by_human' | null {
  const sid = sessionId.trim();
  if (!sid) return null;
  let hasControlled = false;
  let hasStandby = false;
  const inspect = (ctrl?: BrowserControlState) => {
    if (ctrl === 'paused_by_human') return 'paused_by_human' as const;
    if (ctrl === 'agent_controlled') {
      hasControlled = true;
    } else if (ctrl === 'agent_standby') {
      hasStandby = true;
    }
    return null;
  };
  const bucket = state.bySession[sid];
  if (bucket) {
    for (const paneKey of ['pane-0', 'pane-1'] as const) {
      for (const tab of bucket.byPane[paneKey].tabs) {
        const hit = inspect(tab.controlState);
        if (hit) return hit;
      }
    }
  }
  const remote = state.remoteControlBySession[sid];
  if (remote) {
    for (const ctrl of Object.values(remote)) {
      const hit = inspect(ctrl);
      if (hit) return hit;
    }
  }
  if (hasControlled) return 'agent_controlled';
  if (hasStandby) return 'agent_standby';
  return null;
}

function allocateTabId(): string {
  const id = `tab-${nextTabSequence}`;
  nextTabSequence += 1;
  return id;
}

function allocateNavToken(): number {
  const token = nextNavRequestToken;
  nextNavRequestToken += 1;
  return token;
}

/**
 * 将表面键（支持 `s:<safeSessionKey>::pane-0::tab-1` 与旧格式 `pane-0::tab-1` / `pane-0`）
 * 解析为会话命名空间键、分栏键与可选标签 ID。
 */
export function parseBrowserSurfaceKey(
  surfaceKey: BrowserSurfaceKey,
): {
  readonly sessionKey: string | null;
  readonly paneKey: BrowserPaneKey;
  readonly tabId: string | null;
} {
  const parsed = parseSharedBrowserSurfaceKey(surfaceKey);
  if (parsed) {
    return parsed;
  }
  const sep = surfaceKey.indexOf('::');
  if (sep === -1) {
    return {
      sessionKey: null,
      paneKey: surfaceKey === 'pane-1' ? 'pane-1' : 'pane-0',
      tabId: null,
    };
  }
  const panePart = surfaceKey.slice(0, sep);
  const tabPart = surfaceKey.slice(sep + 2);
  return {
    sessionKey: null,
    paneKey: panePart === 'pane-1' ? 'pane-1' : 'pane-0',
    tabId: tabPart || null,
  };
}

/**
 * 构造按会话隔离的规范浏览器表面键：
 * - 真实 `sessionId` 下返回 `s:<safeSessionKey>::<paneKey>::<tabId>`；
 * - 未绑定会话或默认兼容桶（`__default__`）下回退旧格式 `<paneKey>::<tabId>`。
 */
export function sessionSurfaceKey(
  sessionId: string | null | undefined,
  paneKey: BrowserPaneKey,
  tabId: string,
): BrowserSurfaceKey {
  const trimmed = sessionId?.trim();
  if (!trimmed || trimmed === DEFAULT_BROWSER_SESSION_ID) {
    return `${paneKey}::${tabId}`;
  }
  return formatSessionBrowserSurfaceKey(trimmed, paneKey, tabId);
}

/** 计算欢迎态过户至新会话时所有标签页的旧表面键 → 新表面键映射（不修改 Store，供 FIFO 重绑前置使用）。 */
export function computeReboundSurfaceKeyMap(
  fromSessionId: string,
  toSessionId: string,
): Map<BrowserSurfaceKey, BrowserSurfaceKey> {
  const map = new Map<BrowserSurfaceKey, BrowserSurfaceKey>();
  const from = fromSessionId.trim();
  const to = toSessionId.trim();
  if (!from || !to || from === to) return map;
  const bucket = useBrowserStore.getState().bySession[from];
  if (!bucket) return map;
  for (const paneKey of ['pane-0', 'pane-1'] as const) {
    for (const tab of bucket.byPane[paneKey].tabs) {
      const nextKey = sessionSurfaceKey(to, paneKey, tab.id);
      if (tab.surfaceKey !== nextKey) {
        map.set(tab.surfaceKey, nextKey);
      }
    }
  }
  return map;
}

/** 构造标签页绑定的主进程原生表面键（可选传入 `sessionId` 生成会话命名空间键）。 */
export function makeBrowserTabSurfaceKey(
  paneKey: BrowserPaneKey,
  tabId: string,
  sessionId?: string | null,
): BrowserSurfaceKey {
  return sessionSurfaceKey(sessionId, paneKey, tabId);
}

/** 由 URL 推导简洁可读的默认标签标题。 */
export function deriveBrowserTabTitle(url: string, fallbackTitle?: string): string {
  const custom = fallbackTitle?.trim();
  if (custom) return custom;
  if (!url) return '新标签页';
  try {
    const parsed = new URL(url);
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.host}${pathPart}`;
  } catch {
    return url;
  }
}

/**
 * 校验并规范化浏览器允许访问的 URL（严格仅放行 `http:` 与 `https:` 协议）。
 */
export function normalizeAllowedBrowserUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const hasHostPort = /^(?:localhost|[\w-]+(?:\.[\w-]+)+):\d+(?:[/?#]|$)/i.test(trimmed);
  const candidate = hasScheme && !hasHostPort ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 端口快选按常见开发环境排序，已探测地址在展示时优先。 */
export const BROWSER_LOCAL_URL_PRESETS = [
  'http://localhost:5173/',
  'http://localhost:3000/',
  'http://127.0.0.1:8080/',
  'http://localhost:4173/',
] as const;

/** 将页面加载失败和最近的控制台问题整理为输入舱可直接入队的代码引用。 */
export function formatBrowserIssuesForQuote(
  url: string,
  issues: readonly BrowserConsoleIssue[],
  lastError?: string,
): EnqueueComposerQuoteInput {
  const pageUrl = normalizeAllowedBrowserUrl(url);
  const page = pageUrl ? new URL(pageUrl) : null;
  const lines = [`页面：${page?.href ?? url}`];
  if (lastError) lines.push(`加载失败：${compactIssueText(lastError)}`);
  for (const issue of issues.slice(-20)) {
    const level = issue.level === 'warning' ? '警告' : '错误';
    const location = issue.sourceId
      ? `（${compactIssueText(issue.sourceId, 240)}${issue.line > 0 ? `:${issue.line}` : ''}）`
      : '';
    lines.push(`[${level}] ${compactIssueText(issue.message)}${location}`);
  }
  return {
    filePath: page?.href ?? url,
    label: page ? `浏览器报错 · ${page.host}` : '浏览器报错',
    snippet: lines.join('\n'),
    kind: 'code',
  };
}

// ==============================
// 私有分桶、路由与错误去重辅助
// ==============================

function createTabRecord(
  sessionId: string,
  paneKey: BrowserPaneKey,
  url = '',
  fallbackTitle?: string,
  preset: BrowserViewportPreset = 'fill',
): BrowserTabRecord {
  const id = allocateTabId();
  return {
    id,
    surfaceKey: sessionSurfaceKey(sessionId, paneKey, id),
    url,
    inputValue: url,
    title: deriveBrowserTabTitle(url, fallbackTitle),
    preset,
    snapshotDataUrl: null,
    navState: null,
    ...(url ? { navigationRequest: { url, token: allocateNavToken() } } : {}),
    reloadToken: 0,
    hydratedLazy: false,
  };
}

function buildPaneRecord(
  tabs: readonly BrowserTabRecord[],
  activeTabId: string | null,
  fallbackPreset: BrowserViewportPreset = 'fill',
): BrowserPaneRecord {
  const active =
    (activeTabId ? tabs.find((tab) => tab.id === activeTabId) : null) ?? tabs[0] ?? null;
  const resolvedActiveId = active?.id ?? null;
  return {
    tabs,
    activeTabId: resolvedActiveId,
    url: active?.url ?? '',
    inputValue: active?.inputValue ?? '',
    preset: active?.preset ?? fallbackPreset,
    snapshotDataUrl: active?.snapshotDataUrl ?? null,
    navState: active?.navState ?? null,
    navigationRequest: active?.navigationRequest,
  };
}

function createEmptyPaneRecord(): BrowserPaneRecord {
  return buildPaneRecord([], null, 'fill');
}

function createEmptySessionBrowserState(): SessionBrowserState {
  return {
    byPane: {
      'pane-0': createEmptyPaneRecord(),
      'pane-1': createEmptyPaneRecord(),
    },
    detectedLocalUrls: [],
  };
}

function getSessionBucket(
  bySession: Readonly<Record<string, SessionBrowserState>>,
  sessionId: string,
): SessionBrowserState {
  return bySession[sessionId] ?? createEmptySessionBrowserState();
}

function commitSessionBucket(
  prev: BrowserStoreState,
  sessionId: string,
  nextBucket: SessionBrowserState,
  extra?: Partial<BrowserStoreState>,
): Partial<BrowserStoreState> {
  const nextBySession = { ...prev.bySession };
  delete nextBySession[sessionId];
  nextBySession[sessionId] = nextBucket;
  if (sessionId === prev.activeSessionId) {
    return {
      ...extra,
      bySession: nextBySession,
      byPane: nextBucket.byPane,
      detectedLocalUrls: nextBucket.detectedLocalUrls,
    };
  }
  return {
    ...extra,
    bySession: nextBySession,
  };
}

function resolveSessionIdForSurfaceKey(
  state: BrowserStoreState,
  surfaceKey: BrowserSurfaceKey,
  explicitOwnerSessionId?: string,
): string | null {
  const parsed = parseBrowserSurfaceKey(surfaceKey);

  // 1. 显式会话命名空间键最高优先级匹配
  if (parsed.sessionKey) {
    if (
      state.activeSessionId !== DEFAULT_BROWSER_SESSION_ID &&
      toSafeBrowserSessionKey(state.activeSessionId) === parsed.sessionKey
    ) {
      return state.activeSessionId;
    }
    if (explicitOwnerSessionId && toSafeBrowserSessionKey(explicitOwnerSessionId) === parsed.sessionKey) {
      return explicitOwnerSessionId;
    }
    for (const sid of Object.keys(state.bySession)) {
      if (sid !== DEFAULT_BROWSER_SESSION_ID && toSafeBrowserSessionKey(sid) === parsed.sessionKey) {
        return sid;
      }
    }
    return explicitOwnerSessionId || parsed.sessionKey;
  }

  // 2. 无命名空间前缀（旧格式）时按 ownerSessionId 精确路由，避免跨真实会话串味
  const owner = explicitOwnerSessionId?.trim();
  if (owner) {
    const ownerBucket = state.bySession[owner];
    if (
      ownerBucket &&
      ownerBucket.byPane[parsed.paneKey].tabs.some(
        (t) => t.surfaceKey === surfaceKey || (parsed.tabId && t.id === parsed.tabId),
      )
    ) {
      return owner;
    }
    if (state.activeSessionId !== DEFAULT_BROWSER_SESSION_ID) {
      return owner;
    }
    // 兼容未设置真实活跃会话的单测（activeSessionId === '__default__'）
    return DEFAULT_BROWSER_SESSION_ID;
  }

  return state.activeSessionId;
}

function compactIssueText(text: string, limit = 500): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

// 主进程发来的是完整环形缓冲，清除后跳过仍在缓冲中的已读前缀。
const clearedNavigationIssues = new Map<BrowserSurfaceKey, BrowserNavigationState>();
const latestNavigationIssues = new Map<BrowserSurfaceKey, BrowserNavigationState>();

function discardClearedIssues(state: BrowserNavigationState): BrowserNavigationState {
  const cleared = clearedNavigationIssues.get(state.paneKey);
  if (!cleared) return state;
  const previous = cleared.recentConsoleErrors;
  const incoming = state.recentConsoleErrors;
  let overlap = Math.min(previous.length, incoming.length);
  for (; overlap > 0; overlap -= 1) {
    if (
      previous.slice(-overlap).every((issue, index) => {
        const next = incoming[index];
        return (
          issue.level === next.level &&
          issue.message === next.message &&
          issue.sourceId === next.sourceId &&
          issue.line === next.line
        );
      })
    ) {
      break;
    }
  }
  const lastError = state.lastError === cleared.lastError ? undefined : state.lastError;
  if (!overlap && !lastError && !state.lastError) clearedNavigationIssues.delete(state.paneKey);
  else {
    clearedNavigationIssues.set(state.paneKey, {
      ...cleared,
      lastError: state.lastError === cleared.lastError ? cleared.lastError : undefined,
      recentConsoleErrors: incoming.slice(0, overlap),
    });
  }
  return { ...state, lastError, recentConsoleErrors: incoming.slice(overlap) };
}

function extractOriginSafe(rawUrl: string): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

function updateTabNavigation(tab: BrowserTabRecord, url: string): BrowserTabRecord {
  const prevOrigin = extractOriginSafe(tab.url);
  const nextOrigin = extractOriginSafe(url);
  const keepFavicon = Boolean(url && prevOrigin && nextOrigin && prevOrigin === nextOrigin);
  return {
    ...tab,
    url,
    inputValue: url,
    title: deriveBrowserTabTitle(url),
    faviconUrl: keepFavicon ? tab.faviconUrl : undefined,
    snapshotDataUrl: url ? tab.snapshotDataUrl : null,
    navState: null,
    hydratedLazy: false,
    navigationRequest: { url, token: allocateNavToken() },
  };
}

function isLocalBrowserUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    (hostname.startsWith('127.') && /^127(?:\.\d+){3}$/.test(hostname)) ||
    hostname === '[::1]'
  );
}

function clearIssuesForSessionPane(sessionId: string, paneKey: BrowserPaneKey): void {
  const isDefault = !sessionId || sessionId === DEFAULT_BROWSER_SESSION_ID;
  const sessionKey = isDefault ? null : toSafeBrowserSessionKey(sessionId);
  const matches = (key: BrowserSurfaceKey) => {
    const parsed = parseBrowserSurfaceKey(key);
    return parsed.paneKey === paneKey && parsed.sessionKey === sessionKey;
  };
  for (const key of [...clearedNavigationIssues.keys()]) {
    if (matches(key)) clearedNavigationIssues.delete(key);
  }
  for (const key of [...latestNavigationIssues.keys()]) {
    if (matches(key)) latestNavigationIssues.delete(key);
  }
}

function clearIssuesForSession(sessionId: string): void {
  const isDefault = !sessionId || sessionId === DEFAULT_BROWSER_SESSION_ID;
  const sessionKey = isDefault ? null : toSafeBrowserSessionKey(sessionId);
  const matches = (key: BrowserSurfaceKey) => parseBrowserSurfaceKey(key).sessionKey === sessionKey;
  for (const key of [...clearedNavigationIssues.keys()]) {
    if (matches(key)) clearedNavigationIssues.delete(key);
  }
  for (const key of [...latestNavigationIssues.keys()]) {
    if (matches(key)) latestNavigationIssues.delete(key);
  }
}

function isLiveControlledTab(tab: BrowserTabRecord): boolean {
  return Boolean(tab.managedByAgent || (tab.controlState && tab.controlState !== 'idle'));
}

// ==============================
// 导出浏览器 Zustand Store 实例
// ==============================

function createEmptyBrowserNodeBucket(): BrowserNodeBucket {
  const empty = createEmptySessionBrowserState();
  return {
    activeSessionId: DEFAULT_BROWSER_SESSION_ID,
    bySession: {
      [DEFAULT_BROWSER_SESSION_ID]: empty,
    },
    byPane: empty.byPane,
    detectedLocalUrls: empty.detectedLocalUrls,
    annotatingSurfaceKey: null,
    pendingAnnotation: null,
    pendingMaterializations: [],
    remoteControlBySession: {},
  };
}

function snapshotBrowserNodeBucket(state: BrowserStoreState): BrowserNodeBucket {
  return {
    activeSessionId: state.activeSessionId,
    bySession: state.bySession,
    byPane: state.byPane,
    detectedLocalUrls: state.detectedLocalUrls,
    annotatingSurfaceKey: state.annotatingSurfaceKey,
    pendingAnnotation: state.pendingAnnotation,
    pendingMaterializations: state.pendingMaterializations,
    remoteControlBySession: state.remoteControlBySession,
  };
}

const initialDefaultBucket = createEmptySessionBrowserState();

/**
 * 管理右侧栏内嵌浏览器（`design/0013` · `design/0063`）多会话分桶、懒加载恢复、冻结快照与受控共驾的状态库。
 */
export const useBrowserStore = create<BrowserStoreState>((set, get) => ({
  activeNodeId: 'default',
  byNode: {},
  activeSessionId: DEFAULT_BROWSER_SESSION_ID,
  bySession: {
    [DEFAULT_BROWSER_SESSION_ID]: initialDefaultBucket,
  },
  byPane: initialDefaultBucket.byPane,
  detectedLocalUrls: initialDefaultBucket.detectedLocalUrls,
  annotatingSurfaceKey: null,
  pendingAnnotation: null,
  pendingMaterializations: [],
  remoteControlBySession: {},

  setActiveSession: (sessionId) => {
    const target = sessionId?.trim() || DEFAULT_BROWSER_SESSION_ID;
    const revokeIfBlobUrl = (url: string | null | undefined): void => {
      if (
        url &&
        url.startsWith('blob:') &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        URL.revokeObjectURL(url);
      }
    };
    set((prev) => {
      if (prev.activeSessionId === target && prev.bySession[target]) {
        return prev;
      }
      const prevSessionId = prev.activeSessionId;
      let nextBySession = prev.bySession;

      // BUG 0200: 切离会话时释放旧会话滞留的高分 snapshotDataUrl（若为 blob: 同步回收），
      // 并将 bySession 桶收敛到有界上限（16），同时保护存活 AI 受控标签与已物化手动标签（BUG 0163 / 0175）。
      if (prevSessionId && prevSessionId !== target && nextBySession[prevSessionId]) {
        const prevBucket = nextBySession[prevSessionId];
        let clearedAny = false;
        const nextByPane: Record<BrowserPaneKey, BrowserPaneRecord> = {
          'pane-0': prevBucket.byPane['pane-0'],
          'pane-1': prevBucket.byPane['pane-1'],
        };
        for (const paneKey of ['pane-0', 'pane-1'] as const) {
          const pane = prevBucket.byPane[paneKey];
          const hasSnap = Boolean(pane.snapshotDataUrl) || pane.tabs.some((t) => Boolean(t.snapshotDataUrl));
          if (!hasSnap) continue;
          clearedAny = true;
          revokeIfBlobUrl(pane.snapshotDataUrl);
          const nextTabs = pane.tabs.map((t) => {
            if (!t.snapshotDataUrl) return t;
            revokeIfBlobUrl(t.snapshotDataUrl);
            return { ...t, snapshotDataUrl: null };
          });
          nextByPane[paneKey] = {
            ...pane,
            snapshotDataUrl: null,
            tabs: nextTabs,
          };
        }
        if (clearedAny) {
          nextBySession = {
            ...nextBySession,
            [prevSessionId]: { ...prevBucket, byPane: nextByPane },
          };
        }
      }

      const bucket = getSessionBucket(nextBySession, target);
      // 真 LRU 键序刷新：将当前切入目标会话移至对象键末尾，防止高频会话因 FIFO 退化被误驱逐。
      const refreshedBySession = { ...nextBySession };
      delete refreshedBySession[target];
      refreshedBySession[target] = bucket;
      nextBySession = refreshedBySession;

      const MAX_BROWSER_SESSIONS = 16;
      const sessionKeys = Object.keys(nextBySession);
      if (sessionKeys.length > MAX_BROWSER_SESSIONS) {
        const trimmed = { ...nextBySession };
        let count = sessionKeys.length;
        for (const key of sessionKeys) {
          if (count <= MAX_BROWSER_SESSIONS) break;
          if (key === target || key === DEFAULT_BROWSER_SESSION_ID) continue;
          const candidate = trimmed[key];
          const hasProtectedLiveTab =
            Boolean(candidate) &&
            (['pane-0', 'pane-1'] as const).some((pk) =>
              candidate.byPane[pk].tabs.some((tab) => isLiveControlledTab(tab) || !tab.hydratedLazy),
            );
          if (hasProtectedLiveTab) continue;
          if (candidate) {
            for (const pk of ['pane-0', 'pane-1'] as const) {
              revokeIfBlobUrl(candidate.byPane[pk].snapshotDataUrl);
              for (const tab of candidate.byPane[pk].tabs) {
                revokeIfBlobUrl(tab.snapshotDataUrl);
              }
            }
          }
          delete trimmed[key];
          count -= 1;
        }
        nextBySession = trimmed;
      }

      return {
        activeSessionId: target,
        bySession: nextBySession,
        byPane: bucket.byPane,
        detectedLocalUrls: bucket.detectedLocalUrls,
        annotatingSurfaceKey: null,
        pendingAnnotation: null,
      };
    });
  },

  hydrateSessionManualTabs: (sessionId, persistedBrowser) => {
    const sid = sessionId.trim();
    if (!sid) return;
    set((prev) => {
      const existingBucket = getSessionBucket(prev.bySession, sid);
      const nextByPane: Record<BrowserPaneKey, BrowserPaneRecord> = {
        'pane-0': existingBucket.byPane['pane-0'],
        'pane-1': existingBucket.byPane['pane-1'],
      };

      let anyPaneChanged = false;
      for (const paneKey of ['pane-0', 'pane-1'] as const) {
        const existingPane = existingBucket.byPane[paneKey];
        const persistedPane = persistedBrowser?.[paneKey];
        // 1. 无损保留内存中正在运行的 AI 受控标签（包括 AI 专属隔离标签与移交中标签）
        const liveControlledTabs = existingPane.tabs.filter((t) => isLiveControlledTab(t));
        const liveById = new Map<string, BrowserTabRecord>();
        for (const t of existingPane.tabs) {
          liveById.set(t.id, t);
        }

        const mergedTabs: BrowserTabRecord[] = [...liveControlledTabs];
        const seenIds = new Set<string>(liveControlledTabs.map((t) => t.id));

        if (persistedPane && Array.isArray(persistedPane.tabs)) {
          let manualCount = 0;
          for (const entry of persistedPane.tabs) {
            if (manualCount >= MAX_PERSISTED_BROWSER_TABS_PER_PANE) break;
            const id = entry.id?.trim();
            const url = entry.url?.trim();
            if (!id || seenIds.has(id) || !url || !isPersistableBrowserUrl(url)) {
              continue;
            }
            seenIds.add(id);
            manualCount += 1;
            const existingLive = liveById.get(id);
            // BUG 0175：内存中已物化存活的手动标签（!hydratedLazy）严禁因站内跳转/重定向导致 URL 变化
            // 而被服务端旧快照重置为 hydratedLazy:true 触发整页 loadURL 刷新与滚动回顶。
            if (existingLive && !existingLive.hydratedLazy) {
              mergedTabs.push(existingLive);
            } else {
              mergedTabs.push({
                id,
                surfaceKey: sessionSurfaceKey(sid, paneKey, id),
                url,
                inputValue: url,
                title: deriveBrowserTabTitle(url, entry.title),
                ...(isPersistableBrowserFaviconUrl(entry.favicon_url)
                  ? { faviconUrl: entry.favicon_url.trim() }
                  : {}),
                preset: entry.preset === 'mobile_390' ? 'mobile_390' : 'fill',
                snapshotDataUrl: null,
                navState: null,
                reloadToken: 0,
                hydratedLazy: true,
                controlState: 'idle',
                handedOffFromUser: false,
                managedByAgent: false,
              });
            }
          }
        }

        // BUG 0175：保留尚未冲刷落盘的本地存活手动标签，避免快照回包误删并触发 disposeView 销毁正在浏览的页面。
        for (const tab of existingPane.tabs) {
          if (seenIds.has(tab.id) || tab.hydratedLazy) continue;
          seenIds.add(tab.id);
          mergedTabs.push(tab);
        }

        // 若内存中当前激活的是任意已物化存活标签（受控或手动）则优先保持，否则还原持久化 active_tab_id
        const existingActive = existingPane.activeTabId
          ? mergedTabs.find((t) => t.id === existingPane.activeTabId)
          : undefined;
        let nextActiveId: string | null = null;
        if (existingActive && (isLiveControlledTab(existingActive) || !existingActive.hydratedLazy)) {
          nextActiveId = existingActive.id;
        } else if (persistedPane?.active_tab_id && seenIds.has(persistedPane.active_tab_id)) {
          nextActiveId = persistedPane.active_tab_id;
        } else {
          nextActiveId = mergedTabs[0]?.id ?? null;
        }

        const nextPreset: BrowserViewportPreset =
          persistedPane?.preset === 'mobile_390' ? 'mobile_390' : existingPane.preset;
        const paneUnchanged =
          existingPane.activeTabId === nextActiveId &&
          existingPane.preset === nextPreset &&
          existingPane.tabs.length === mergedTabs.length &&
          existingPane.tabs.every((t, idx) => t === mergedTabs[idx]);
        if (!paneUnchanged) {
          anyPaneChanged = true;
          nextByPane[paneKey] = buildPaneRecord(mergedTabs, nextActiveId, nextPreset);
        }
      }

      if (!anyPaneChanged) {
        return prev;
      }

      const nextBucket: SessionBrowserState = {
        ...existingBucket,
        byPane: nextByPane,
      };
      return commitSessionBucket(prev, sid, nextBucket);
    });
  },

  exportPersistableBrowserState: (sessionId) => {
    const state = get();
    const sid = sessionId?.trim() || state.activeSessionId;
    const bucket = state.bySession[sid];

    const exportPane = (paneKey: BrowserPaneKey): PersistedBrowserPaneState => {
      const pane = bucket?.byPane[paneKey];
      if (!pane) {
        return { active_tab_id: '', preset: 'fill', tabs: [] };
      }
      const tabs: PersistedBrowserTabEntry[] = [];
      const seenIds = new Set<string>();
      for (const tab of pane.tabs) {
        if (tabs.length >= MAX_PERSISTED_BROWSER_TABS_PER_PANE) break;
        // 严禁落盘 AI 专属隔离标签（managedByAgent === true）
        if (tab.managedByAgent === true) continue;
        // 过滤空 URL 与非法协议
        const url = tab.url.trim();
        if (!url || !isPersistableBrowserUrl(url) || seenIds.has(tab.id)) continue;
        seenIds.add(tab.id);
        // 移交过的手动标签自动剥离所有受控态字段，仅保留稳定手动元数据
        const candidateFavicon = tab.navState?.faviconUrl ?? tab.faviconUrl;
        const persistableFavicon = isPersistableBrowserFaviconUrl(candidateFavicon)
          ? candidateFavicon.trim()
          : undefined;
        tabs.push({
          id: tab.id,
          url,
          title: (tab.navState?.title || tab.title || '').slice(0, 256),
          preset: tab.preset === 'mobile_390' ? 'mobile_390' : 'fill',
          ...(persistableFavicon ? { favicon_url: persistableFavicon } : {}),
        });
      }
      const activeTabId =
        pane.activeTabId && seenIds.has(pane.activeTabId)
          ? pane.activeTabId
          : (tabs[0]?.id ?? '');
      return {
        active_tab_id: activeTabId,
        preset: pane.preset === 'mobile_390' ? 'mobile_390' : 'fill',
        tabs,
      };
    };

    return {
      'pane-0': exportPane('pane-0'),
      'pane-1': exportPane('pane-1'),
    };
  },

  markSurfaceEvicted: (surfaceKey) => {
    const parsed = parseBrowserSurfaceKey(surfaceKey);
    set((prev) => {
      const targetSessionId = resolveSessionIdForSurfaceKey(prev, surfaceKey);
      if (!targetSessionId) return prev;
      const bucket = prev.bySession[targetSessionId];
      if (!bucket) return prev;
      const pane = bucket.byPane[parsed.paneKey];
      let changed = false;
      const nextTabs = pane.tabs.map((tab) => {
        if (tab.surfaceKey !== surfaceKey && (!parsed.tabId || tab.id !== parsed.tabId)) {
          return tab;
        }
        // 受控运行中的 AI 专属标签不降级为懒加载态；空闲手动标签无损复位为 hydratedLazy 保留条目
        if (tab.managedByAgent && tab.controlState && tab.controlState !== 'idle') {
          return tab;
        }
        changed = true;
        return {
          ...tab,
          hydratedLazy: true,
          initialNavHandledByMain: false,
          snapshotDataUrl: null,
          navigationRequest: undefined,
        };
      });
      if (!changed) return prev;
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [parsed.paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
      return commitSessionBucket(prev, targetSessionId, nextBucket);
    });
  },

  markTabActivated: (paneKey, tabId, sessionId) => {
    set((prev) => {
      const sid = sessionId?.trim() || prev.activeSessionId;
      const bucket = prev.bySession[sid];
      if (!bucket) return prev;
      const pane = bucket.byPane[paneKey];
      let changed = false;
      const nextTabs = pane.tabs.map((tab) => {
        if (tab.id !== tabId || !tab.hydratedLazy) return tab;
        changed = true;
        return { ...tab, hydratedLazy: false };
      });
      if (!changed) return prev;
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
      return commitSessionBucket(prev, sid, nextBucket);
    });
  },

  clearSessionBucket: (sessionId) => {
    const sid = sessionId.trim();
    if (!sid) return;
    clearIssuesForSession(sid);
    set((prev) => {
      const nextBySession = { ...prev.bySession };
      delete nextBySession[sid];
      const nextRemote = { ...prev.remoteControlBySession };
      delete nextRemote[sid];
      const nextPending = prev.pendingMaterializations.filter((item) => item.sessionId !== sid);
      if (prev.activeSessionId === sid) {
        const empty = createEmptySessionBrowserState();
        nextBySession[sid] = empty;
        return {
          bySession: nextBySession,
          byPane: empty.byPane,
          detectedLocalUrls: empty.detectedLocalUrls,
          annotatingSurfaceKey: null,
          pendingAnnotation: null,
          pendingMaterializations: nextPending,
          remoteControlBySession: nextRemote,
        };
      }
      return {
        bySession: nextBySession,
        pendingMaterializations: nextPending,
        remoteControlBySession: nextRemote,
      };
    });
  },

  adoptSessionBucket: (fromSessionId, toSessionId) => {
    const from = fromSessionId.trim();
    const to = toSessionId.trim();
    const keyMap = new Map<BrowserSurfaceKey, BrowserSurfaceKey>();
    if (!from || !to || from === to) return keyMap;

    set((prev) => {
      const source = prev.bySession[from];
      if (!source) {
        const empty = prev.bySession[to] ?? createEmptySessionBrowserState();
        return {
          activeSessionId: to,
          bySession: { ...prev.bySession, [to]: empty },
          byPane: empty.byPane,
          detectedLocalUrls: empty.detectedLocalUrls,
        };
      }

      const rebindPane = (paneKey: BrowserPaneKey): BrowserPaneRecord => {
        const pane = source.byPane[paneKey];
        const nextTabs = pane.tabs.map((tab) => {
          const nextSurfaceKey = sessionSurfaceKey(to, paneKey, tab.id);
          if (tab.surfaceKey !== nextSurfaceKey) {
            keyMap.set(tab.surfaceKey, nextSurfaceKey);
            const prevCleared = clearedNavigationIssues.get(tab.surfaceKey);
            if (prevCleared) {
              clearedNavigationIssues.delete(tab.surfaceKey);
              clearedNavigationIssues.set(nextSurfaceKey, {
                ...prevCleared,
                paneKey: nextSurfaceKey,
              });
            }
            const prevLatest = latestNavigationIssues.get(tab.surfaceKey);
            if (prevLatest) {
              latestNavigationIssues.delete(tab.surfaceKey);
              latestNavigationIssues.set(nextSurfaceKey, {
                ...prevLatest,
                paneKey: nextSurfaceKey,
              });
            }
          }
          return {
            ...tab,
            surfaceKey: nextSurfaceKey,
            ...(tab.navState ? { navState: { ...tab.navState, paneKey: nextSurfaceKey } } : {}),
            ...(tab.ownerSessionId === from ? { ownerSessionId: to } : {}),
          };
        });
        return buildPaneRecord(nextTabs, pane.activeTabId, pane.preset);
      };

      const nextBucket: SessionBrowserState = {
        byPane: {
          'pane-0': rebindPane('pane-0'),
          'pane-1': rebindPane('pane-1'),
        },
        detectedLocalUrls: [...source.detectedLocalUrls],
      };

      const nextBySession = { ...prev.bySession };
      delete nextBySession[from];
      nextBySession[to] = nextBucket;

      const nextAnnotating = prev.annotatingSurfaceKey
        ? (keyMap.get(prev.annotatingSurfaceKey) ?? prev.annotatingSurfaceKey)
        : null;

      return {
        activeSessionId: to,
        bySession: nextBySession,
        byPane: nextBucket.byPane,
        detectedLocalUrls: nextBucket.detectedLocalUrls,
        annotatingSurfaceKey: nextAnnotating,
      };
    });

    return keyMap;
  },

  clearSessionControlledTabs: (sessionId) => {
    const sid = sessionId.trim();
    if (!sid) return;
    set((prev) => {
      const bucket = prev.bySession[sid];
      const nextPending = prev.pendingMaterializations.filter((item) => item.sessionId !== sid);
      const nextRemote = { ...prev.remoteControlBySession };
      delete nextRemote[sid];
      if (!bucket) {
        return {
          pendingMaterializations: nextPending,
          remoteControlBySession: nextRemote,
        };
      }
      const cleanPane = (paneKey: BrowserPaneKey): BrowserPaneRecord => {
        const pane = bucket.byPane[paneKey];
        const nextTabs: BrowserTabRecord[] = [];
        for (const tab of pane.tabs) {
          if (tab.managedByAgent === true) {
            clearedNavigationIssues.delete(tab.surfaceKey);
            latestNavigationIssues.delete(tab.surfaceKey);
            continue;
          }
          if (tab.controlState && tab.controlState !== 'idle') {
            nextTabs.push({
              ...tab,
              hydratedLazy: true,
              controlState: 'idle',
              ownerSessionId: undefined,
              handedOffFromUser: false,
              pauseReason: undefined,
              devtoolsOpened: false,
            });
          } else {
            nextTabs.push({
              ...tab,
              hydratedLazy: true,
            });
          }
        }
        const nextActiveId =
          pane.activeTabId && nextTabs.some((t) => t.id === pane.activeTabId)
            ? pane.activeTabId
            : (nextTabs[0]?.id ?? null);
        return buildPaneRecord(nextTabs, nextActiveId, pane.preset);
      };
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          'pane-0': cleanPane('pane-0'),
          'pane-1': cleanPane('pane-1'),
        },
      };
      return commitSessionBucket(prev, sid, nextBucket, {
        pendingMaterializations: nextPending,
        remoteControlBySession: nextRemote,
      });
    });
  },

  getSessionControlledTabCount: (sessionId) => {
    const sid = sessionId.trim();
    if (!sid) return 0;
    const state = get();
    const activeIds = new Set<string>();
    const bucket = state.bySession[sid];
    if (bucket) {
      for (const paneKey of ['pane-0', 'pane-1'] as const) {
        for (const tab of bucket.byPane[paneKey].tabs) {
          if (tab.controlState && tab.controlState !== 'idle') {
            activeIds.add(tab.id);
          }
        }
      }
    }
    const remote = state.remoteControlBySession[sid];
    if (remote) {
      for (const [tabId, controlState] of Object.entries(remote)) {
        if (controlState !== 'idle') {
          activeIds.add(tabId);
        }
      }
    }
    return activeIds.size;
  },

  recordRemoteControlStateNotice: (notice) => {
    const sid = notice.sessionId.trim();
    const tabId = notice.tabId.trim();
    if (!sid || !tabId) return;

    const bucket = get().bySession[sid];
    if (bucket) {
      for (const paneKey of ['pane-0', 'pane-1'] as const) {
        const tab = bucket.byPane[paneKey].tabs.find((t) => t.id === tabId);
        if (tab) {
          get().applyControlStateEvent({
            surfaceKey: tab.surfaceKey,
            tabId: tab.id,
            ownerSessionId: sid,
            handedOffFromUser: Boolean(tab.handedOffFromUser),
            controlState: notice.controlState,
            controlEpoch: Number(notice.controlEpoch ?? 0),
            stateRevision: Number(notice.stateRevision ?? 0),
            displayHost: notice.displayHost ?? '',
            pauseReason: notice.pauseReason || undefined,
          });
        }
      }
    }

    set((prev) => {
      const existing = prev.remoteControlBySession[sid] ?? {};
      if (notice.controlState === 'idle') {
        if (!(tabId in existing)) return prev;
        const nextForSession = { ...existing };
        delete nextForSession[tabId];
        const nextRemote = { ...prev.remoteControlBySession };
        if (Object.keys(nextForSession).length === 0) {
          delete nextRemote[sid];
        } else {
          nextRemote[sid] = nextForSession;
        }
        return { remoteControlBySession: nextRemote };
      }
      if (existing[tabId] === notice.controlState) {
        return prev;
      }
      return {
        remoteControlBySession: {
          ...prev.remoteControlBySession,
          [sid]: {
            ...existing,
            [tabId]: notice.controlState,
          },
        },
      };
    });
  },

  createTab: (paneKey, initialUrl = '', options) => {
    return get().insertTabAt(paneKey, initialUrl, undefined, { ...options, activate: true });
  },

  insertTabAt: (paneKey, initialUrl = '', insertIndex, options) => {
    const normalized = initialUrl ? normalizeAllowedBrowserUrl(initialUrl) ?? '' : '';
    const state = get();
    const sid = state.activeSessionId;
    const currentPane = state.byPane[paneKey];
    const newTab = createTabRecord(sid, paneKey, normalized, options?.title, currentPane.preset);
    const shouldActivate = options?.activate !== false;

    set((prev) => {
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      const clampedIndex =
        typeof insertIndex === 'number' && Number.isFinite(insertIndex)
          ? Math.max(0, Math.min(pane.tabs.length, Math.round(insertIndex)))
          : pane.tabs.length;
      const nextTabs = [
        ...pane.tabs.slice(0, clampedIndex),
        newTab,
        ...pane.tabs.slice(clampedIndex),
      ];
      const nextActiveId = shouldActivate || !pane.activeTabId ? newTab.id : pane.activeTabId;
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, nextActiveId, pane.preset),
        },
      };
      return commitSessionBucket(prev, sid, nextBucket);
    });

    if (normalized) {
      get().recordDetectedLocalUrl(normalized);
    }

    if (shouldActivate && options?.openSheet !== false) {
      const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
      const ui = useUiStore.getState();
      if (ui.panes[paneIdx].activeTab === 'browser' && !ui.panes[paneIdx].activePluginTabId) {
        ui.selectItemForSheet(paneIdx, newTab.id);
      }
    }
    return newTab;
  },

  openLinkInNewTabFromSurface: (sourceSurfaceKey, rawUrl, options) => {
    const normalized = normalizeAllowedBrowserUrl(rawUrl);
    if (!normalized) return null;
    const parsed = parseBrowserSurfaceKey(sourceSurfaceKey);
    const state = get();
    const targetSessionId =
      resolveSessionIdForSurfaceKey(state, sourceSurfaceKey) ?? state.activeSessionId;
    const paneKey = parsed.paneKey;
    const targetBucket = getSessionBucket(state.bySession, targetSessionId);
    const currentPane = targetBucket.byPane[paneKey];
    const newTab = createTabRecord(targetSessionId, paneKey, normalized, undefined, currentPane.preset);
    const shouldActivate = Boolean(options?.activate);

    set((prev) => {
      const bucket = getSessionBucket(prev.bySession, targetSessionId);
      const pane = bucket.byPane[paneKey];
      const sourceIdx = pane.tabs.findIndex(
        (tab) => tab.surfaceKey === sourceSurfaceKey || (parsed.tabId && tab.id === parsed.tabId),
      );
      const insertIdx = sourceIdx >= 0 ? sourceIdx + 1 : pane.tabs.length;
      const nextTabs = [
        ...pane.tabs.slice(0, insertIdx),
        newTab,
        ...pane.tabs.slice(insertIdx),
      ];
      const nextActiveId = shouldActivate || !pane.activeTabId ? newTab.id : pane.activeTabId;
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, nextActiveId, pane.preset),
        },
      };
      return commitSessionBucket(prev, targetSessionId, nextBucket);
    });

    if (shouldActivate && targetSessionId === get().activeSessionId) {
      const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
      const ui = useUiStore.getState();
      if (ui.panes[paneIdx].activeTab !== 'browser' || ui.panes[paneIdx].activePluginTabId) {
        ui.openModuleInPane(paneIdx, 'browser');
      }
      ui.selectItemForSheet(paneIdx, newTab.id);
    }
    return newTab;
  },

  reorderTab: (paneKey, tabId, targetInsertIndex) => {
    if (!tabId) return;
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      const fromIdx = pane.tabs.findIndex((tab) => tab.id === tabId);
      if (fromIdx < 0) return prev;
      const clampedInsert = Math.max(
        0,
        Math.min(pane.tabs.length, Math.round(targetInsertIndex)),
      );
      const destIdx = fromIdx < clampedInsert ? clampedInsert - 1 : clampedInsert;
      if (destIdx === fromIdx) return prev;

      const nextTabs = [...pane.tabs];
      const [moved] = nextTabs.splice(fromIdx, 1);
      if (!moved) return prev;
      nextTabs.splice(destIdx, 0, moved);

      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
      return commitSessionBucket(prev, sid, nextBucket);
    });
  },

  selectTab: (paneKey, tabId, options) => {
    const state = get();
    const sid = state.activeSessionId;
    const pane = state.byPane[paneKey];
    const target = pane.tabs.find((tab) => tab.id === tabId);
    if (!target) return;
    if (pane.activeTabId !== tabId || target.hydratedLazy) {
      set((prev) => {
        const bucket = getSessionBucket(prev.bySession, sid);
        const current = bucket.byPane[paneKey];
        if (!current.tabs.some((tab) => tab.id === tabId)) return prev;
        const nextTabs = current.tabs.map((tab) =>
          tab.id === tabId && tab.hydratedLazy ? { ...tab, hydratedLazy: false } : tab,
        );
        const nextBucket: SessionBrowserState = {
          ...bucket,
          byPane: {
            ...bucket.byPane,
            [paneKey]: buildPaneRecord(nextTabs, tabId, current.preset),
          },
        };
        return commitSessionBucket(prev, sid, nextBucket);
      });
    }
    if (options?.openSheet !== false) {
      const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
      const ui = useUiStore.getState();
      if (ui.panes[paneIdx].activeTab !== 'browser' || ui.panes[paneIdx].activePluginTabId) {
        ui.openModuleInPane(paneIdx, 'browser');
      }
      ui.selectItemForSheet(paneIdx, tabId);
    }
  },

  closeTab: (paneKey, tabId) => {
    const state = get();
    const sid = state.activeSessionId;
    const pane = state.byPane[paneKey];
    const idx = pane.tabs.findIndex((tab) => tab.id === tabId);
    if (idx === -1) return;
    const removed = pane.tabs[idx];
    clearedNavigationIssues.delete(removed.surfaceKey);
    latestNavigationIssues.delete(removed.surfaceKey);

    const nextTabs = pane.tabs.filter((tab) => tab.id !== tabId);
    let nextActiveId = pane.activeTabId;
    if (pane.activeTabId === tabId) {
      nextActiveId = nextTabs[idx]?.id ?? nextTabs[idx - 1]?.id ?? null;
    }

    set((prev) => {
      const bucket = getSessionBucket(prev.bySession, sid);
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, nextActiveId, bucket.byPane[paneKey].preset),
        },
      };
      return commitSessionBucket(prev, sid, nextBucket);
    });

    const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
    const ui = useUiStore.getState();
    const uiPane = ui.panes[paneIdx];
    if (uiPane.activeTab === 'browser' && !uiPane.activePluginTabId) {
      if (!nextActiveId) {
        ui.collapsePaneSheet(paneIdx);
      } else if (uiPane.sheetOpen && uiPane.selectedItemPath === tabId) {
        ui.selectItemForSheet(paneIdx, nextActiveId);
      }
    }
  },

  reloadActiveTab: (paneKey) => {
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      if (!pane.activeTabId) return prev;
      const nextTabs = pane.tabs.map((tab) =>
        tab.id === pane.activeTabId
          ? { ...tab, reloadToken: tab.reloadToken + 1, hydratedLazy: false }
          : tab,
      );
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
      return commitSessionBucket(prev, sid, nextBucket);
    });
  },

  setInputValue: (paneKey, inputValue) => {
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      const nextPane = !pane.activeTabId
        ? { ...pane, inputValue }
        : buildPaneRecord(
            pane.tabs.map((tab) => (tab.id === pane.activeTabId ? { ...tab, inputValue } : tab)),
            pane.activeTabId,
            pane.preset,
          );
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: { ...bucket.byPane, [paneKey]: nextPane },
      });
    });
  },

  setPaneUrl: (paneKey, rawUrl) => {
    const url = rawUrl ? normalizeAllowedBrowserUrl(rawUrl) : '';
    if (url === null) return;
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      let nextPane: BrowserPaneRecord;
      if (!url) {
        if (!pane.activeTabId) {
          nextPane = createEmptyPaneRecord();
        } else {
          const nextTabs = pane.tabs.map((tab) =>
            tab.id === pane.activeTabId ? updateTabNavigation(tab, '') : tab,
          );
          nextPane = buildPaneRecord(nextTabs, pane.activeTabId, pane.preset);
        }
      } else if (!pane.activeTabId) {
        const created = createTabRecord(sid, paneKey, url, undefined, pane.preset);
        nextPane = buildPaneRecord([...pane.tabs, created], created.id, pane.preset);
      } else {
        const nextTabs = pane.tabs.map((tab) =>
          tab.id === pane.activeTabId ? updateTabNavigation(tab, url) : tab,
        );
        nextPane = buildPaneRecord(nextTabs, pane.activeTabId, pane.preset);
      }
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: { ...bucket.byPane, [paneKey]: nextPane },
      });
    });
  },

  setPreset: (paneKey, preset) => {
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      const nextPane = !pane.activeTabId
        ? { ...pane, preset }
        : buildPaneRecord(
            pane.tabs.map((tab) => (tab.id === pane.activeTabId ? { ...tab, preset } : tab)),
            pane.activeTabId,
            preset,
          );
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: { ...bucket.byPane, [paneKey]: nextPane },
      });
    });
  },

  setSnapshotDataUrl: (surfaceKey, snapshotDataUrl) => {
    const { paneKey, tabId } = parseBrowserSurfaceKey(surfaceKey);
    set((prev) => {
      const sid = resolveSessionIdForSurfaceKey(prev, surfaceKey);
      if (!sid) return prev;
      const bucket = getSessionBucket(prev.bySession, sid);
      const pane = bucket.byPane[paneKey];
      const targetTabId = tabId ?? pane.activeTabId;
      if (!targetTabId) {
        if (pane.snapshotDataUrl === snapshotDataUrl) return prev;
        return commitSessionBucket(prev, sid, {
          ...bucket,
          byPane: { ...bucket.byPane, [paneKey]: { ...pane, snapshotDataUrl } },
        });
      }
      let changed = false;
      const nextTabs = pane.tabs.map((tab) => {
        if (tab.id !== targetTabId && tab.surfaceKey !== surfaceKey) return tab;
        if (tab.snapshotDataUrl === snapshotDataUrl) return tab;
        changed = true;
        return { ...tab, snapshotDataUrl };
      });
      if (!changed) return prev;
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      });
    });
  },

  applyNavigationState: (incoming) => {
    const { paneKey, tabId } = parseBrowserSurfaceKey(incoming.paneKey);
    set((prev) => {
      const sid = resolveSessionIdForSurfaceKey(prev, incoming.paneKey);
      if (!sid) return prev;
      const bucket = getSessionBucket(prev.bySession, sid);
      const current = bucket.byPane[paneKey];
      latestNavigationIssues.set(incoming.paneKey, incoming);
      const navState = discardClearedIssues(incoming);
      const targetTabId = tabId ?? current.activeTabId;

      if (!targetTabId) {
        const url = (!incoming.lastError && normalizeAllowedBrowserUrl(incoming.url)) || current.url;
        return commitSessionBucket(prev, sid, {
          ...bucket,
          byPane: {
            ...bucket.byPane,
            [paneKey]: {
              ...current,
              url,
              inputValue: current.inputValue === current.url ? url : current.inputValue,
              navState,
            },
          },
        });
      }

      const nextTabs = current.tabs.map((tab) => {
        if (tab.id !== targetTabId && tab.surfaceKey !== incoming.paneKey) return tab;
        const url = (!incoming.lastError && normalizeAllowedBrowserUrl(incoming.url)) || tab.url;
        const title =
          incoming.title?.trim() ||
          deriveBrowserTabTitle(url, tab.title !== '新标签页' ? tab.title : undefined);
        const prevOrigin = extractOriginSafe(tab.url);
        const nextOrigin = extractOriginSafe(url);
        const sameOrigin = Boolean(prevOrigin && nextOrigin && prevOrigin === nextOrigin);
        const nextFaviconUrl =
          incoming.faviconUrl !== undefined
            ? incoming.faviconUrl
            : sameOrigin
              ? tab.faviconUrl
              : undefined;
        return {
          ...tab,
          url,
          title,
          faviconUrl: nextFaviconUrl,
          inputValue: tab.inputValue === tab.url ? url : tab.inputValue,
          navState,
        };
      });
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, current.activeTabId, current.preset),
        },
      });
    });
  },

  clearRecentErrors: (paneKey) => {
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const current = bucket.byPane[paneKey];
      const activeTab = current.activeTabId
        ? current.tabs.find((tab) => tab.id === current.activeTabId) ?? null
        : null;
      const targetNav = activeTab?.navState ?? current.navState;
      if (!targetNav) return prev;
      const issueKey: BrowserSurfaceKey = targetNav.paneKey ?? activeTab?.surfaceKey ?? paneKey;
      clearedNavigationIssues.set(issueKey, latestNavigationIssues.get(issueKey) ?? targetNav);

      if (!activeTab) {
        return commitSessionBucket(prev, sid, {
          ...bucket,
          byPane: {
            ...bucket.byPane,
            [paneKey]: {
              ...current,
              navState: { ...targetNav, lastError: undefined, recentConsoleErrors: [] },
            },
          },
        });
      }

      const nextTabs = current.tabs.map((tab) =>
        tab.id === activeTab.id && tab.navState
          ? {
              ...tab,
              navState: { ...tab.navState, lastError: undefined, recentConsoleErrors: [] },
            }
          : tab,
      );
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, current.activeTabId, current.preset),
        },
      });
    });
  },

  recordDetectedLocalUrl: (rawUrl) => {
    const normalized = normalizeAllowedBrowserUrl(rawUrl);
    if (!normalized || !isLocalBrowserUrl(normalized)) return;
    set((prev) => {
      const sid = prev.activeSessionId;
      const bucket = getSessionBucket(prev.bySession, sid);
      const nextUrls = [
        normalized,
        ...bucket.detectedLocalUrls.filter((item) => item !== normalized),
      ].slice(0, 12);
      return commitSessionBucket(prev, sid, {
        ...bucket,
        detectedLocalUrls: nextUrls,
      });
    });
  },

  openUrlInRightBrowser: (rawUrl, targetPane, options) => {
    const normalized = normalizeAllowedBrowserUrl(rawUrl);
    if (!normalized) return;
    releaseConversationEntranceImmediately();
    const ui = useUiStore.getState();
    let paneKey: BrowserPaneKey = targetPane ?? 'pane-0';
    if (!targetPane && ui.rightSplit) {
      if (
        ui.panes[0].activeTab === 'terminal' &&
        !ui.panes[0].activePluginTabId &&
        (ui.panes[1].activeTab !== 'terminal' || ui.panes[1].activePluginTabId)
      ) {
        paneKey = 'pane-1';
      }
    }
    const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;

    const state = get();
    const sid = state.activeSessionId;
    const currentPane = state.byPane[paneKey];
    const existing = currentPane.tabs.find((tab) => tab.url === normalized);
    let activeTabId: string;
    if (existing) {
      activeTabId = existing.id;
      if (currentPane.activeTabId !== existing.id || existing.hydratedLazy) {
        set((prev) => {
          const bucket = getSessionBucket(prev.bySession, sid);
          const pane = bucket.byPane[paneKey];
          const nextTabs = pane.tabs.map((t) =>
            t.id === existing.id && t.hydratedLazy ? { ...t, hydratedLazy: false } : t,
          );
          return commitSessionBucket(prev, sid, {
            ...bucket,
            byPane: {
              ...bucket.byPane,
              [paneKey]: buildPaneRecord(nextTabs, existing.id, pane.preset),
            },
          });
        });
      }
    } else {
      const created = createTabRecord(sid, paneKey, normalized, options?.title, currentPane.preset);
      activeTabId = created.id;
      set((prev) => {
        const bucket = getSessionBucket(prev.bySession, sid);
        const pane = bucket.byPane[paneKey];
        return commitSessionBucket(prev, sid, {
          ...bucket,
          byPane: {
            ...bucket.byPane,
            [paneKey]: buildPaneRecord([...pane.tabs, created], created.id, pane.preset),
          },
        });
      });
    }

    get().recordDetectedLocalUrl(normalized);
    ui.openModuleInPane(paneIdx, 'browser');
    if (options?.openSheet !== false) {
      ui.selectItemForSheet(paneIdx, activeTabId);
    }
  },

  focusOrOpenSessionTab: (params) => {
    const cleanNodeId = params.nodeId?.trim();
    if (cleanNodeId && cleanNodeId !== get().activeNodeId) {
      get().projectNode(cleanNodeId);
    }
    const cleanSessionId = params.sessionId?.trim();
    if (cleanSessionId && cleanSessionId !== get().activeSessionId) {
      const client = getVerdorClient();
      const scoped =
        cleanNodeId && cleanNodeId !== 'default' && typeof client.forNode === 'function'
          ? client.forNode(cleanNodeId)
          : client;
      void scoped.browser?.setActiveSession?.(cleanSessionId)?.catch(() => {});
      get().setActiveSession(cleanSessionId);
    }

    const state = get();
    const bucket = getSessionBucket(state.bySession, state.activeSessionId);
    const cleanTabId = params.tabId?.trim() || '';

    if (cleanTabId) {
      for (const paneKey of ['pane-0', 'pane-1'] as const) {
        const matched = bucket.byPane[paneKey].tabs.find(
          (tab) =>
            tab.id === cleanTabId ||
            parseBrowserSurfaceKey(tab.surfaceKey).tabId === cleanTabId,
        );
        if (matched) {
          get().selectTab(paneKey, matched.id, { openSheet: true });
          return { focused: true, openedFallback: false, paneKey, tabId: matched.id };
        }
      }
    }

    const safeFallback = params.fallbackUrl
      ? normalizeAllowedBrowserUrl(params.fallbackUrl)
      : null;
    if (safeFallback) {
      get().openUrlInRightBrowser(safeFallback, undefined, {
        openSheet: true,
        title: params.title?.trim() || undefined,
      });
      const after = get();
      for (const paneKey of ['pane-0', 'pane-1'] as const) {
        const activeId = after.byPane[paneKey].activeTabId;
        const matched = after.byPane[paneKey].tabs.find(
          (tab) => tab.id === activeId && tab.url === safeFallback,
        );
        if (matched) {
          return { focused: false, openedFallback: true, paneKey, tabId: matched.id };
        }
      }
      return { focused: false, openedFallback: true, paneKey: 'pane-0', tabId: null };
    }

    for (const paneKey of ['pane-0', 'pane-1'] as const) {
      const pane = bucket.byPane[paneKey];
      const preferred =
        pane.tabs.find((t) => isLiveControlledTab(t)) ??
        (pane.activeTabId ? pane.tabs.find((t) => t.id === pane.activeTabId) : pane.tabs[0]);
      if (preferred) {
        get().selectTab(paneKey, preferred.id, { openSheet: true });
        return { focused: true, openedFallback: false, paneKey, tabId: preferred.id };
      }
    }

    const ui = useUiStore.getState();
    const targetPaneIdx: 0 | 1 =
      ui.rightSplit &&
      ui.panes[1].openTabs.includes('browser') &&
      !ui.panes[0].openTabs.includes('browser')
        ? 1
        : 0;
    ui.openModuleInPane(targetPaneIdx, 'browser');
    return {
      focused: false,
      openedFallback: false,
      paneKey: targetPaneIdx === 1 ? 'pane-1' : 'pane-0',
      tabId: null,
    };
  },

  transferPane: (fromPaneKey, toPaneKey) => {
    if (fromPaneKey === toPaneKey) return;
    const sid = get().activeSessionId;
    clearIssuesForSessionPane(sid, fromPaneKey);
    set((prev) => {
      const bucket = getSessionBucket(prev.bySession, sid);
      const fromPane = bucket.byPane[fromPaneKey];
      const toPane = bucket.byPane[toPaneKey];
      if (!fromPane.tabs.length && !fromPane.url && !fromPane.inputValue) {
        return prev;
      }
      const reboundTabs = fromPane.tabs.map((tab) => ({
        ...tab,
        surfaceKey: sessionSurfaceKey(sid, toPaneKey, tab.id),
        snapshotDataUrl: null,
      }));
      const mergedTabs = [...toPane.tabs];
      for (const tab of reboundTabs) {
        if (!mergedTabs.some((existing) => existing.id === tab.id)) {
          mergedTabs.push(tab);
        }
      }
      const nextActiveId = toPane.activeTabId ?? fromPane.activeTabId ?? mergedTabs[0]?.id ?? null;
      const nextPreset = toPane.tabs.length > 0 ? toPane.preset : fromPane.preset;
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [fromPaneKey]: createEmptyPaneRecord(),
          [toPaneKey]: buildPaneRecord(mergedTabs, nextActiveId, nextPreset),
        },
      });
    });
  },

  clearPane: (paneKey) => {
    const sid = get().activeSessionId;
    clearIssuesForSessionPane(sid, paneKey);
    set((prev) => {
      const bucket = getSessionBucket(prev.bySession, sid);
      return commitSessionBucket(prev, sid, {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: createEmptyPaneRecord(),
        },
      });
    });
  },

  applyControlStateEvent: (event) => {
    const parsed = parseBrowserSurfaceKey(event.surfaceKey);
    set((prev) => {
      const targetSessionId = resolveSessionIdForSurfaceKey(
        prev,
        event.surfaceKey,
        event.ownerSessionId,
      );
      if (!targetSessionId) return prev;
      const bucket = prev.bySession[targetSessionId];
      if (!bucket) return prev;
      const pane = bucket.byPane[parsed.paneKey];
      const targetIdx = pane.tabs.findIndex(
        (t) => t.surfaceKey === event.surfaceKey || t.id === event.tabId,
      );
      if (targetIdx < 0) return prev;
      const current = pane.tabs[targetIdx];
      if (
        typeof current.stateRevision === 'number' &&
        event.stateRevision > 0 &&
        event.stateRevision < current.stateRevision
      ) {
        return prev;
      }

      // 空闲手动表面被 LRU 驱逐时，保留标签条目并复位为懒加载态（同时复位 initialNavHandledByMain 以便后续重建导航）
      if (event.surfaceDestroyed && !current.managedByAgent) {
        const nextTab: BrowserTabRecord = {
          ...current,
          ownerSessionId: undefined,
          controlState: 'idle',
          controlEpoch: event.controlEpoch,
          stateRevision: event.stateRevision,
          pauseReason: event.pauseReason,
          devtoolsOpened: false,
          hydratedLazy: true,
          initialNavHandledByMain: false,
          snapshotDataUrl: null,
          navigationRequest: undefined,
        };
        const nextTabs = pane.tabs.map((tab, idx) => (idx === targetIdx ? nextTab : tab));
        return commitSessionBucket(prev, targetSessionId, {
          ...bucket,
          byPane: {
            ...bucket.byPane,
            [parsed.paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
          },
        });
      }

      const nextTab: BrowserTabRecord = {
        ...current,
        ownerSessionId: event.controlState === 'idle' ? undefined : event.ownerSessionId,
        handedOffFromUser: event.handedOffFromUser,
        controlState: event.controlState,
        controlEpoch: event.controlEpoch,
        stateRevision: event.stateRevision,
        pauseReason: event.pauseReason,
        devtoolsOpened: event.devtoolsOpened,
        ...(event.controlState === 'idle' ? { managedByAgent: false } : {}),
      };
      const nextTabs = pane.tabs.map((tab, idx) => (idx === targetIdx ? nextTab : tab));
      return commitSessionBucket(prev, targetSessionId, {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [parsed.paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      });
    });
  },

  materializeControlledTab: (event) => {
    const currentActive = get().activeSessionId;
    const hasRealActiveSession = currentActive !== DEFAULT_BROWSER_SESSION_ID;
    const isBackground =
      Boolean(event.background) || (hasRealActiveSession && event.sessionId !== currentActive);

    const targetSessionId = isBackground
      ? event.sessionId.trim() || DEFAULT_BROWSER_SESSION_ID
      : hasRealActiveSession
        ? event.sessionId.trim() || currentActive
        : DEFAULT_BROWSER_SESSION_ID;

    const parsedIncoming = parseBrowserSurfaceKey(event.surfaceKey);
    let paneKey: BrowserPaneKey = parsedIncoming.paneKey;

    if (!isBackground) {
      const uiState = useUiStore.getState();
      if (
        uiState.rightSplit &&
        uiState.panes[1].openTabs.includes('browser') &&
        !uiState.panes[0].openTabs.includes('browser')
      ) {
        paneKey = 'pane-1';
      }
    }

    const tabId = event.tabId;
    const effectiveSurfaceKey: BrowserSurfaceKey =
      parsedIncoming.sessionKey && parsedIncoming.paneKey === paneKey
        ? event.surfaceKey
        : sessionSurfaceKey(targetSessionId, paneKey, tabId);

    const resolvedEvent: BrowserTabMaterializeEvent = {
      ...event,
      surfaceKey: effectiveSurfaceKey,
    };

    const isControlled = event.controlled !== false;
    const preserveExistingUrl = Boolean(event.preserveExistingUrl);
    set((prev) => {
      const bucket = getSessionBucket(prev.bySession, targetSessionId);
      const pane = bucket.byPane[paneKey];
      const existing = pane.tabs.find(
        (t) => t.id === tabId || t.surfaceKey === effectiveSurfaceKey,
      );
      const nextTab: BrowserTabRecord = existing
        ? preserveExistingUrl
          ? {
              ...existing,
              surfaceKey: effectiveSurfaceKey,
              ownerSessionId: isControlled ? event.sessionId : existing.ownerSessionId,
              handedOffFromUser: existing.managedByAgent ? false : true,
              controlState: isControlled ? 'agent_controlled' : (existing.controlState ?? 'idle'),
              controlEpoch: isControlled ? Math.max(1, existing.controlEpoch ?? 0) : existing.controlEpoch,
              hydratedLazy: isBackground ? existing.hydratedLazy : false,
              ...(existing.hydratedLazy
                ? { initialNavHandledByMain: true, navigationRequest: undefined }
                : {}),
            }
          : {
              ...existing,
              surfaceKey: effectiveSurfaceKey,
              url: event.url,
              inputValue: event.url,
              ownerSessionId: isControlled ? event.sessionId : undefined,
              controlState: isControlled ? 'agent_controlled' : 'idle',
              managedByAgent: isControlled,
              initialNavHandledByMain: !isControlled && !isBackground,
              hydratedLazy: !isControlled && isBackground,
            }
        : {
            id: tabId,
            surfaceKey: effectiveSurfaceKey,
            url: event.url,
            inputValue: event.url,
            title: deriveBrowserTabTitle(event.url),
            preset: event.viewport ?? 'fill',
            snapshotDataUrl: null,
            navState: null,
            reloadToken: 0,
            hydratedLazy: !isControlled && isBackground,
            ownerSessionId: isControlled ? event.sessionId : undefined,
            handedOffFromUser: false,
            controlState: isControlled ? 'agent_controlled' : 'idle',
            controlEpoch: isControlled ? 1 : 0,
            managedByAgent: isControlled,
            initialNavHandledByMain: !isControlled && !isBackground,
          };
      const nextTabs = existing
        ? pane.tabs.map((t) => (t.id === existing.id ? nextTab : t))
        : [...pane.tabs, nextTab];
      const nextBucket: SessionBrowserState = {
        ...bucket,
        byPane: {
          ...bucket.byPane,
          [paneKey]: buildPaneRecord(nextTabs, nextTab.id, nextTab.preset),
        },
      };

      // 后台物化严禁写入 pendingMaterializations 或触发前台 UI 变更
      if (isBackground) {
        return commitSessionBucket(prev, targetSessionId, nextBucket);
      }

      return commitSessionBucket(prev, targetSessionId, nextBucket, {
        pendingMaterializations: [
          ...prev.pendingMaterializations.filter((item) => item.requestId !== event.requestId),
          resolvedEvent,
        ],
      });
    });

    if (isBackground) {
      return;
    }

    const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
    const ui = useUiStore.getState();
    ui.openModuleInPane(paneIdx, 'browser');
    ui.selectItemForSheet(paneIdx, tabId);
  },

  clearPendingMaterialize: (requestId) => {
    set((prev) => ({
      pendingMaterializations: prev.pendingMaterializations.filter(
        (item) => item.requestId !== requestId,
      ),
    }));
  },

  setAnnotatingSurface: (surfaceKey) => {
    set({ annotatingSurfaceKey: surfaceKey });
  },

  setPendingAnnotation: (annotation) => {
    set({ pendingAnnotation: annotation });
  },

  projectNode: (nodeId) => {
    const nextNode = nodeId.trim() || 'default';
    set((prev) => {
      if (prev.activeNodeId === nextNode) return prev;
      const savedPrev = snapshotBrowserNodeBucket(prev);
      const nextByNode = {
        ...prev.byNode,
        [prev.activeNodeId]: savedPrev,
      };
      const targetBucket = nextByNode[nextNode] ?? createEmptyBrowserNodeBucket();
      return {
        activeNodeId: nextNode,
        byNode: nextByNode,
        ...targetBucket,
      };
    });
  },

  resetNode: (nodeId) => {
    const clean = nodeId.trim();
    if (!clean) return;
    const state = get();
    const bucket = state.activeNodeId === clean ? snapshotBrowserNodeBucket(state) : state.byNode[clean];
    if (bucket) {
      for (const sid of Object.keys(bucket.bySession)) {
        clearIssuesForSession(sid);
      }
    }
    set((prev) => {
      const nextByNode = { ...prev.byNode };
      delete nextByNode[clean];
      if (prev.activeNodeId === clean) {
        return {
          byNode: nextByNode,
          ...createEmptyBrowserNodeBucket(),
        };
      }
      return { byNode: nextByNode };
    });
  },

  reset: () => {
    clearedNavigationIssues.clear();
    latestNavigationIssues.clear();
    set({
      activeNodeId: 'default',
      byNode: {},
      ...createEmptyBrowserNodeBucket(),
    });
  },
}));

// 关闭或跨栏迁移当前活跃会话的浏览器标签页模块时同步维护对应分栏的标签与表面状态。
// 注意：已彻底移除旧版 workspaceRoot 变更 reset()（design/0063 §3.1），且跨会话投影期间通过
// runWithBrowserUiSyncSuppressed 跳过联动，避免误清会话浏览器分桶。
if (typeof useUiStore.subscribe === 'function') {
useUiStore.subscribe((state, previous) => {
  if (uiSyncSuppressDepth > 0) return;

  const transfer =
    state.lastTabTransfer && state.lastTabTransfer !== previous.lastTabTransfer
      ? state.lastTabTransfer
      : null;

  if (transfer) {
    if (transfer.kind === 'close-collapse') {
      if (previous.panes[0].openTabs.includes('browser')) {
        useBrowserStore.getState().clearPane('pane-0');
      }
      if (
        previous.panes[1].openTabs.includes('browser') &&
        state.panes[0].openTabs.includes('browser')
      ) {
        useBrowserStore.getState().transferPane('pane-1', 'pane-0');
      }
      return;
    }

    if (transfer.tabId === 'browser') {
      const effectiveToIdx: 0 | 1 = transfer.promotedFromSplit ? 0 : transfer.to;
      if (transfer.from !== effectiveToIdx) {
        useBrowserStore
          .getState()
          .transferPane(
            transfer.from === 0 ? 'pane-0' : 'pane-1',
            effectiveToIdx === 0 ? 'pane-0' : 'pane-1',
          );
      }
      return;
    }

    // 若因拖走 pane 0 的最后一个非浏览器页签而将原 pane 1 提升为 pane 0，需迁移原 pane 1 的浏览器状态。
    if (
      transfer.promotedFromSplit &&
      previous.panes[1].openTabs.includes('browser') &&
      !state.panes[1].openTabs.includes('browser') &&
      state.panes[0].openTabs.includes('browser')
    ) {
      useBrowserStore.getState().transferPane('pane-1', 'pane-0');
      return;
    }
  }

  for (const paneIdx of [0, 1] as const) {
    if (
      previous.panes[paneIdx].openTabs.includes('browser') &&
      !state.panes[paneIdx].openTabs.includes('browser')
    ) {
      useBrowserStore.getState().clearPane(paneIdx === 0 ? 'pane-0' : 'pane-1');
    }
  }
});
}

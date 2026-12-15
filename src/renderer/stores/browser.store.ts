/**
 * `[Renderer]` 右侧内嵌浏览器面板状态库（`design/0013` · `sheet-on-select` 多标签与折叠保活版）。
 *
 * @remarks
 * 维护上下双分栏（`pane-0` / `pane-1`）的多标签页列表、活跃标签页、设备视口预设、
 * 遮挡期 `capturePage()` 静帧快照、主进程导航状态快照以及从终端/看板捕获的本地开发地址。
 * 同时将当前活跃标签页字段镜像至分栏顶层，保持与既有调用方及单元测试的向后兼容。
 */

import { create } from 'zustand';
import type {
  BrowserConsoleIssue,
  BrowserControlState,
  BrowserControlStateEvent,
  BrowserElementAnnotation,
  BrowserNavigationState,
  BrowserPaneKey,
  BrowserSurfaceKey,
  BrowserTabMaterializeEvent,
  BrowserViewportPreset,
} from '@shared/types/browser';
import { useUiStore } from './ui.store';
import {
  useWorkspaceStore,
  type EnqueueComposerQuoteInput,
} from './workspace.store';

// ==============================
// 导出浏览器标签页、槽位记录与 Store 契约
// ==============================

/**
 * 单个内嵌浏览器标签页的状态记录（Electron 端绑定独立 `surfaceKey`，Web 端对应保活 `iframe`）。
 */
export interface BrowserTabRecord {
  /** 标签页唯一 ID（例如 `tab-1`）。 */
  readonly id: string;
  /** 绑定至主进程 `BrowserSurfaceManager` 的原生表面标识（`${paneKey}::${id}`）。 */
  readonly surfaceKey: BrowserSurfaceKey;
  /** 当前已提交导航的目标 URL（为空表示新标签页选址态）。 */
  readonly url: string;
  /** 地址栏当前输入草稿文本。 */
  readonly inputValue: string;
  /** 标签页可读标题（优先取页面标题，缺省时由主机名/路径推导）。 */
  readonly title: string;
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
  /** 若该标签页由智能体受控或用户移交，记录归属的会话 ID。 */
  readonly ownerSessionId?: string;
  /** 是否由用户手工打开后显式移交给智能体（用于收回时保留手动浏览分组提示）。 */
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
  /** 是否由主进程自动化控制器直接创建并驱动导航（避免渲染层重复发起 `loadURL`）。 */
  readonly managedByAgent?: boolean;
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
 * 在右侧浏览器打开链接时的可选行为参数。
 */
export interface OpenRightBrowserOptions {
  /** 是否自动展开左侧网页 Sheet；默认为 `true`。 */
  readonly openSheet?: boolean;
  /** 可选初始标题（页面标题返回前用于标签列表友好展示）。 */
  readonly title?: string;
}

/**
 * 内嵌浏览器状态库（{@link useBrowserStore}）的状态字段与动作契约。
 */
export interface BrowserStoreState {
  /** 按右侧分栏槽位键（`'pane-0'` / `'pane-1'`）隔离存储的浏览器记录。 */
  byPane: Record<BrowserPaneKey, BrowserPaneRecord>;
  /** 从终端 `@xterm/addon-web-links` 或后台任务探测到的本地回环开发 URL 列表（去重，最新在前）。 */
  detectedLocalUrls: string[];
  /** 当前正处于独立元素圈选标注模式的表面键（为空表示未开启）。 */
  annotatingSurfaceKey: BrowserSurfaceKey | null;
  /** 最近一次圈选完成等待用户补充说明并回填输入舱的元素标注载荷。 */
  pendingAnnotation: BrowserElementAnnotation | null;
  /** 待渲染层测量边界并回执 `ackTabMaterialized` 的物化请求队列（支持并发新建标签页）。 */
  pendingMaterializations: BrowserTabMaterializeEvent[];

  /** 新建一个浏览器标签页（可带初始 URL），并按需展开网页 Sheet。 */
  createTab: (
    paneKey: BrowserPaneKey,
    initialUrl?: string,
    options?: OpenRightBrowserOptions,
  ) => BrowserTabRecord;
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
  /** 跨分栏迁移全部浏览器标签页与视口偏好（Tab 拖拽上下分栏或合并时调用）。 */
  transferPane: (fromPaneKey: BrowserPaneKey, toPaneKey: BrowserPaneKey) => void;
  /** 清空指定分栏的全部标签页与导航静帧状态（关闭浏览器模块或切换工作区时调用）。 */
  clearPane: (paneKey: BrowserPaneKey) => void;
  /** 应用主进程推送的受控状态变更（含 `stateRevision` 乱序防覆盖）。 */
  applyControlStateEvent: (event: BrowserControlStateEvent) => void;
  /** 响应主进程物化请求：原子创建并聚焦会话专属受控标签页，展开网页视口等待边界回执。 */
  materializeControlledTab: (event: BrowserTabMaterializeEvent) => void;
  /** 完成指定物化请求回执后清除挂起标记。 */
  clearPendingMaterialize: (requestId: string) => void;
  /** 更新当前正在执行元素圈选标注的表面键。 */
  setAnnotatingSurface: (surfaceKey: BrowserSurfaceKey | null) => void;
  /** 设置或清空待确认回填的元素标注载荷。 */
  setPendingAnnotation: (annotation: BrowserElementAnnotation | null) => void;
  /** 重置全部浏览器槽位与探测地址记录。 */
  reset: () => void;
}

// ==============================
// 私有工厂、表面键解析与 URL 规范化
// ==============================

let nextTabSequence = 1;
let nextNavRequestToken = 1;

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

/** 将表面键（`'pane-0'` 或 `'pane-0::tab-1'`）解析为分栏键与可选标签 ID。 */
export function parseBrowserSurfaceKey(
  surfaceKey: BrowserSurfaceKey,
): { readonly paneKey: BrowserPaneKey; readonly tabId: string | null } {
  const sep = surfaceKey.indexOf('::');
  if (sep === -1) {
    return { paneKey: surfaceKey as BrowserPaneKey, tabId: null };
  }
  const panePart = surfaceKey.slice(0, sep);
  const tabPart = surfaceKey.slice(sep + 2);
  return {
    paneKey: panePart === 'pane-1' ? 'pane-1' : 'pane-0',
    tabId: tabPart || null,
  };
}

/** 构造标签页绑定的主进程原生表面键。 */
export function makeBrowserTabSurfaceKey(
  paneKey: BrowserPaneKey,
  tabId: string,
): BrowserSurfaceKey {
  return `${paneKey}::${tabId}`;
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

function createTabRecord(
  paneKey: BrowserPaneKey,
  url = '',
  fallbackTitle?: string,
  preset: BrowserViewportPreset = 'fill',
): BrowserTabRecord {
  const id = allocateTabId();
  return {
    id,
    surfaceKey: makeBrowserTabSurfaceKey(paneKey, id),
    url,
    inputValue: url,
    title: deriveBrowserTabTitle(url, fallbackTitle),
    preset,
    snapshotDataUrl: null,
    navState: null,
    ...(url ? { navigationRequest: { url, token: allocateNavToken() } } : {}),
    reloadToken: 0,
  };
}

function buildPaneRecord(
  tabs: readonly BrowserTabRecord[],
  activeTabId: string | null,
  fallbackPreset: BrowserViewportPreset = 'fill',
): BrowserPaneRecord {
  const active = (activeTabId ? tabs.find((tab) => tab.id === activeTabId) : null) ?? tabs[0] ?? null;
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
    if (previous.slice(-overlap).every((issue, index) => {
      const next = incoming[index];
      return issue.level === next.level && issue.message === next.message
        && issue.sourceId === next.sourceId && issue.line === next.line;
    })) break;
  }
  const lastError = state.lastError === cleared.lastError ? undefined : state.lastError;
  if (!overlap && !lastError && !state.lastError) clearedNavigationIssues.delete(state.paneKey);
  else clearedNavigationIssues.set(state.paneKey, {
    ...cleared,
    lastError: state.lastError === cleared.lastError ? cleared.lastError : undefined,
    recentConsoleErrors: incoming.slice(0, overlap),
  });
  return { ...state, lastError, recentConsoleErrors: incoming.slice(overlap) };
}

function updateTabNavigation(tab: BrowserTabRecord, url: string): BrowserTabRecord {
  return {
    ...tab,
    url,
    inputValue: url,
    title: deriveBrowserTabTitle(url),
    snapshotDataUrl: url ? tab.snapshotDataUrl : null,
    navState: null,
    navigationRequest: { url, token: allocateNavToken() },
  };
}

/** 终端联动及快选只保留本机开发地址。 */
function isLocalBrowserUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === 'localhost' || hostname.endsWith('.localhost')
    || hostname.startsWith('127.') && /^127(?:\.\d+){3}$/.test(hostname)
    || hostname === '[::1]';
}

function clearIssuesForPane(paneKey: BrowserPaneKey): void {
  const prefix = `${paneKey}::`;
  for (const key of [...clearedNavigationIssues.keys()]) {
    if (key === paneKey || key.startsWith(prefix)) clearedNavigationIssues.delete(key);
  }
  for (const key of [...latestNavigationIssues.keys()]) {
    if (key === paneKey || key.startsWith(prefix)) latestNavigationIssues.delete(key);
  }
}

// ==============================
// 导出浏览器 Zustand Store 实例
// ==============================

/**
 * 管理右侧栏内嵌浏览器（`design/0013`）双分栏多标签、折叠保活、冻结快照与本地端口快选的状态库。
 */
export const useBrowserStore = create<BrowserStoreState>((set, get) => ({
  byPane: {
    'pane-0': createEmptyPaneRecord(),
    'pane-1': createEmptyPaneRecord(),
  },
  detectedLocalUrls: [],
  annotatingSurfaceKey: null,
  pendingAnnotation: null,
  pendingMaterializations: [],

  createTab: (paneKey, initialUrl = '', options) => {
    const normalized = initialUrl ? normalizeAllowedBrowserUrl(initialUrl) ?? '' : '';
    const currentPane = get().byPane[paneKey];
    const newTab = createTabRecord(paneKey, normalized, options?.title, currentPane.preset);
    set((prev) => {
      const pane = prev.byPane[paneKey];
      const nextTabs = [...pane.tabs, newTab];
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, newTab.id, pane.preset),
        },
      };
    });
    if (options?.openSheet !== false) {
      const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
      const ui = useUiStore.getState();
      if (ui.panes[paneIdx].activeTab === 'browser' && !ui.panes[paneIdx].activePluginTabId) {
        ui.selectItemForSheet(paneIdx, newTab.id);
      }
    }
    return newTab;
  },

  selectTab: (paneKey, tabId, options) => {
    const pane = get().byPane[paneKey];
    const target = pane.tabs.find((tab) => tab.id === tabId);
    if (!target) return;
    if (pane.activeTabId !== tabId) {
      set((prev) => {
        const current = prev.byPane[paneKey];
        if (!current.tabs.some((tab) => tab.id === tabId)) return prev;
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: buildPaneRecord(current.tabs, tabId, current.preset),
          },
        };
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
    const pane = get().byPane[paneKey];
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

    set((prev) => ({
      byPane: {
        ...prev.byPane,
        [paneKey]: buildPaneRecord(nextTabs, nextActiveId, prev.byPane[paneKey].preset),
      },
    }));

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
      const pane = prev.byPane[paneKey];
      if (!pane.activeTabId) return prev;
      const nextTabs = pane.tabs.map((tab) =>
        tab.id === pane.activeTabId ? { ...tab, reloadToken: tab.reloadToken + 1 } : tab,
      );
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
    });
  },

  setInputValue: (paneKey, inputValue) => {
    set((prev) => {
      const pane = prev.byPane[paneKey];
      if (!pane.activeTabId) {
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: { ...pane, inputValue },
          },
        };
      }
      const nextTabs = pane.tabs.map((tab) =>
        tab.id === pane.activeTabId ? { ...tab, inputValue } : tab,
      );
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
    });
  },

  setPaneUrl: (paneKey, rawUrl) => {
    const url = rawUrl ? normalizeAllowedBrowserUrl(rawUrl) : '';
    if (url === null) return;
    set((prev) => {
      const pane = prev.byPane[paneKey];
      if (!url) {
        if (!pane.activeTabId) {
          return {
            byPane: {
              ...prev.byPane,
              [paneKey]: createEmptyPaneRecord(),
            },
          };
        }
        const nextTabs = pane.tabs.map((tab) =>
          tab.id === pane.activeTabId ? updateTabNavigation(tab, '') : tab,
        );
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
          },
        };
      }

      if (!pane.activeTabId) {
        const created = createTabRecord(paneKey, url, undefined, pane.preset);
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: buildPaneRecord([...pane.tabs, created], created.id, pane.preset),
          },
        };
      }

      const nextTabs = pane.tabs.map((tab) =>
        tab.id === pane.activeTabId ? updateTabNavigation(tab, url) : tab,
      );
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
    });
  },

  setPreset: (paneKey, preset) => {
    set((prev) => {
      const pane = prev.byPane[paneKey];
      if (!pane.activeTabId) {
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: { ...pane, preset },
          },
        };
      }
      const nextTabs = pane.tabs.map((tab) =>
        tab.id === pane.activeTabId ? { ...tab, preset } : tab,
      );
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, preset),
        },
      };
    });
  },

  setSnapshotDataUrl: (surfaceKey, snapshotDataUrl) => {
    const { paneKey, tabId } = parseBrowserSurfaceKey(surfaceKey);
    set((prev) => {
      const pane = prev.byPane[paneKey];
      const targetTabId = tabId ?? pane.activeTabId;
      if (!targetTabId) {
        return pane.snapshotDataUrl === snapshotDataUrl
          ? prev
          : { byPane: { ...prev.byPane, [paneKey]: { ...pane, snapshotDataUrl } } };
      }
      let changed = false;
      const nextTabs = pane.tabs.map((tab) => {
        if (tab.id !== targetTabId) return tab;
        if (tab.snapshotDataUrl === snapshotDataUrl) return tab;
        changed = true;
        return { ...tab, snapshotDataUrl };
      });
      if (!changed) return prev;
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
    });
  },

  applyNavigationState: (incoming) => {
    const { paneKey, tabId } = parseBrowserSurfaceKey(incoming.paneKey);
    set((prev) => {
      const current = prev.byPane[paneKey];
      latestNavigationIssues.set(incoming.paneKey, incoming);
      const navState = discardClearedIssues(incoming);
      const targetTabId = tabId ?? current.activeTabId;

      if (!targetTabId) {
        const url = (!incoming.lastError && normalizeAllowedBrowserUrl(incoming.url)) || current.url;
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: {
              ...current,
              url,
              inputValue: current.inputValue === current.url ? url : current.inputValue,
              navState,
            },
          },
        };
      }

      const nextTabs = current.tabs.map((tab) => {
        if (tab.id !== targetTabId) return tab;
        const url = (!incoming.lastError && normalizeAllowedBrowserUrl(incoming.url)) || tab.url;
        const title = incoming.title?.trim() || deriveBrowserTabTitle(url, tab.title !== '新标签页' ? tab.title : undefined);
        return {
          ...tab,
          url,
          title,
          inputValue: tab.inputValue === tab.url ? url : tab.inputValue,
          navState,
        };
      });
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, current.activeTabId, current.preset),
        },
      };
    });
  },

  clearRecentErrors: (paneKey) => {
    set((prev) => {
      const current = prev.byPane[paneKey];
      const activeTab = current.activeTabId
        ? current.tabs.find((tab) => tab.id === current.activeTabId) ?? null
        : null;
      const targetNav = activeTab?.navState ?? current.navState;
      if (!targetNav) return prev;
      const issueKey: BrowserSurfaceKey = targetNav.paneKey ?? activeTab?.surfaceKey ?? paneKey;
      clearedNavigationIssues.set(issueKey, latestNavigationIssues.get(issueKey) ?? targetNav);

      if (!activeTab) {
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: {
              ...current,
              navState: { ...targetNav, lastError: undefined, recentConsoleErrors: [] },
            },
          },
        };
      }

      const nextTabs = current.tabs.map((tab) =>
        tab.id === activeTab.id && tab.navState
          ? { ...tab, navState: { ...tab.navState, lastError: undefined, recentConsoleErrors: [] } }
          : tab,
      );
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, current.activeTabId, current.preset),
        },
      };
    });
  },

  recordDetectedLocalUrl: (rawUrl) => {
    const normalized = normalizeAllowedBrowserUrl(rawUrl);
    if (!normalized || !isLocalBrowserUrl(normalized)) return;
    set((prev) => ({
      detectedLocalUrls: [
        normalized,
        ...prev.detectedLocalUrls.filter((item) => item !== normalized),
      ].slice(0, 12),
    }));
  },

  openUrlInRightBrowser: (rawUrl, targetPane, options) => {
    const normalized = normalizeAllowedBrowserUrl(rawUrl);
    if (!normalized) return;
    const ui = useUiStore.getState();
    let paneKey: BrowserPaneKey = targetPane ?? 'pane-0';
    if (!targetPane && ui.rightSplit) {
      if (ui.panes[0].activeTab === 'terminal' && !ui.panes[0].activePluginTabId
        && (ui.panes[1].activeTab !== 'terminal' || ui.panes[1].activePluginTabId)) {
        paneKey = 'pane-1';
      }
    }
    const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;

    // 复用同 URL 的已有标签页以保留滚动位置与页面状态；否则新建一个标签页。
    const currentPane = get().byPane[paneKey];
    const existing = currentPane.tabs.find((tab) => tab.url === normalized);
    let activeTabId: string;
    if (existing) {
      activeTabId = existing.id;
      if (currentPane.activeTabId !== existing.id) {
        set((prev) => ({
          byPane: {
            ...prev.byPane,
            [paneKey]: buildPaneRecord(prev.byPane[paneKey].tabs, existing.id, prev.byPane[paneKey].preset),
          },
        }));
      }
    } else {
      const created = createTabRecord(paneKey, normalized, options?.title, currentPane.preset);
      activeTabId = created.id;
      set((prev) => {
        const pane = prev.byPane[paneKey];
        return {
          byPane: {
            ...prev.byPane,
            [paneKey]: buildPaneRecord([...pane.tabs, created], created.id, pane.preset),
          },
        };
      });
    }

    get().recordDetectedLocalUrl(normalized);
    ui.openModuleInPane(paneIdx, 'browser');
    if (options?.openSheet !== false) {
      ui.selectItemForSheet(paneIdx, activeTabId);
    }
  },

  transferPane: (fromPaneKey, toPaneKey) => {
    if (fromPaneKey === toPaneKey) return;
    clearIssuesForPane(fromPaneKey);
    set((prev) => {
      const fromPane = prev.byPane[fromPaneKey];
      const toPane = prev.byPane[toPaneKey];
      if (!fromPane.tabs.length && !fromPane.url && !fromPane.inputValue) {
        return prev;
      }
      const reboundTabs = fromPane.tabs.map((tab) => ({
        ...tab,
        surfaceKey: makeBrowserTabSurfaceKey(toPaneKey, tab.id),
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
      return {
        byPane: {
          ...prev.byPane,
          [fromPaneKey]: createEmptyPaneRecord(),
          [toPaneKey]: buildPaneRecord(mergedTabs, nextActiveId, nextPreset),
        },
      };
    });
  },

  clearPane: (paneKey) => {
    clearIssuesForPane(paneKey);
    set((prev) => ({
      byPane: {
        ...prev.byPane,
        [paneKey]: createEmptyPaneRecord(),
      },
    }));
  },

  applyControlStateEvent: (event) => {
    const parsed = parseBrowserSurfaceKey(event.surfaceKey);
    set((prev) => {
      const pane = prev.byPane[parsed.paneKey];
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
      return {
        byPane: {
          ...prev.byPane,
          [parsed.paneKey]: buildPaneRecord(nextTabs, pane.activeTabId, pane.preset),
        },
      };
    });
  },

  materializeControlledTab: (event) => {
    const uiState = useUiStore.getState();
    // 动态适配用户当前已打开浏览器模块的分栏（例如拖入 pane-1 时优先复用 pane-1）。
    let paneKey: BrowserPaneKey = parseBrowserSurfaceKey(event.surfaceKey).paneKey;
    if (
      uiState.rightSplit &&
      uiState.panes[1].openTabs.includes('browser') &&
      !uiState.panes[0].openTabs.includes('browser')
    ) {
      paneKey = 'pane-1';
    }
    const paneIdx: 0 | 1 = paneKey === 'pane-1' ? 1 : 0;
    const tabId = event.tabId;
    const effectiveSurfaceKey = makeBrowserTabSurfaceKey(paneKey, tabId);
    const resolvedEvent: BrowserTabMaterializeEvent = {
      ...event,
      surfaceKey: effectiveSurfaceKey,
    };
    set((prev) => {
      const pane = prev.byPane[paneKey];
      const existing = pane.tabs.find((t) => t.id === tabId || t.surfaceKey === effectiveSurfaceKey);
      const nextTab: BrowserTabRecord = existing
        ? {
            ...existing,
            url: event.url,
            inputValue: event.url,
            ownerSessionId: event.sessionId,
            controlState: 'agent_controlled',
            managedByAgent: true,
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
            ownerSessionId: event.sessionId,
            handedOffFromUser: false,
            controlState: 'agent_controlled',
            controlEpoch: 1,
            managedByAgent: true,
          };
      const nextTabs = existing
        ? pane.tabs.map((t) => (t.id === existing.id ? nextTab : t))
        : [...pane.tabs, nextTab];
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: buildPaneRecord(nextTabs, nextTab.id, nextTab.preset),
        },
        pendingMaterializations: [
          ...prev.pendingMaterializations.filter((item) => item.requestId !== event.requestId),
          resolvedEvent,
        ],
      };
    });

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

  reset: () => {
    clearedNavigationIssues.clear();
    latestNavigationIssues.clear();
    set({
      byPane: {
        'pane-0': createEmptyPaneRecord(),
        'pane-1': createEmptyPaneRecord(),
      },
      detectedLocalUrls: [],
      annotatingSurfaceKey: null,
      pendingAnnotation: null,
      pendingMaterializations: [],
    });
  },
}));

// 关闭或跨栏迁移浏览器标签页模块时同步维护对应分栏的标签与表面状态。
useUiStore.subscribe((state, previous) => {
  const transfer =
    state.lastTabTransfer && state.lastTabTransfer !== previous.lastTabTransfer
      ? state.lastTabTransfer
      : null;

  if (transfer) {
    if (transfer.kind === 'close-collapse') {
      if (previous.panes[0].openTabs.includes('browser')) {
        useBrowserStore.getState().clearPane('pane-0');
      }
      if (previous.panes[1].openTabs.includes('browser') && state.panes[0].openTabs.includes('browser')) {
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
    if (previous.panes[paneIdx].openTabs.includes('browser')
      && !state.panes[paneIdx].openTabs.includes('browser')) {
      useBrowserStore.getState().clearPane(paneIdx === 0 ? 'pane-0' : 'pane-1');
    }
  }
});

useWorkspaceStore.subscribe((state, previous) => {
  if (state.workspaceRoot !== previous.workspaceRoot) useBrowserStore.getState().reset();
});

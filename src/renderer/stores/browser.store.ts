/**
 * `[Renderer]` 右侧内嵌浏览器面板状态库（`design/0013`）。
 *
 * @remarks
 * 维护上下双分栏（`pane-0` / `pane-1`）的浏览器 URL、输入栏草稿、设备视口预设、
 * 遮挡期 `capturePage()` 静帧快照、主进程导航状态快照以及从终端/看板捕获的本地开发地址。
 */

import { create } from 'zustand';
import type {
  BrowserConsoleIssue,
  BrowserNavigationState,
  BrowserPaneKey,
  BrowserViewportPreset,
} from '@shared/types/browser';
import { useUiStore } from './ui.store';
import { useWorkspaceStore, type ComposerQuote } from './workspace.store';

// ==============================
// 导出浏览器槽位记录与 Store 契约
// ==============================

/**
 * 单个右侧分栏内嵌浏览器槽位的状态记录。
 */
export interface BrowserPaneRecord {
  /** 当前已提交导航的目标 URL（为空表示空闲选址态）。 */
  readonly url: string;
  /** 地址栏当前输入草稿文本。 */
  readonly inputValue: string;
  /** 视口尺寸预设（自适应填充或 390×844 手机预览）。 */
  readonly preset: BrowserViewportPreset;
  /** 遮挡冻结期由主进程 `capturePage()` 生成的末帧 PNG Data URL；活跃态为 `null`。 */
  readonly snapshotDataUrl: string | null;
  /** 主进程推送的导航状态与最近控制台错误快照；纯 Web 模式或空闲态为 `null`。 */
  readonly navState: BrowserNavigationState | null;
  /** 每次显式提交的导航请求，独立于 Chromium 推送的实际页面地址。 */
  readonly navigationRequest?: { readonly url: string };
}

/**
 * 内嵌浏览器状态库（{@link useBrowserStore}）的状态字段与动作契约。
 */
export interface BrowserStoreState {
  /** 按右侧分栏槽位键（`'pane-0'` / `'pane-1'`）隔离存储的浏览器记录。 */
  byPane: Record<BrowserPaneKey, BrowserPaneRecord>;
  /** 从终端 `@xterm/addon-web-links` 或后台任务探测到的本地回环开发 URL 列表（去重，最新在前）。 */
  detectedLocalUrls: string[];

  /** 设置指定分栏地址栏输入草稿。 */
  setInputValue: (paneKey: BrowserPaneKey, value: string) => void;
  /** 更新指定分栏的已导航 URL，并同步地址栏草稿。 */
  setPaneUrl: (paneKey: BrowserPaneKey, url: string) => void;
  /** 切换指定分栏的视口尺寸预设（`'fill'` / `'mobile_390'`）。 */
  setPreset: (paneKey: BrowserPaneKey, preset: BrowserViewportPreset) => void;
  /** 写入或清空指定分栏遮挡期冻结的静帧 PNG Data URL。 */
  setSnapshotDataUrl: (paneKey: BrowserPaneKey, snapshotDataUrl: string | null) => void;
  /** 应用主进程推送的导航状态与控制台报错快照。 */
  applyNavigationState: (state: BrowserNavigationState) => void;
  /** 清除当前槽位已捕获的加载错误与控制台报错。 */
  clearRecentErrors: (paneKey: BrowserPaneKey) => void;
  /** 记录一个 HTTP/HTTPS 本地回环地址（上限 12 条）。 */
  recordDetectedLocalUrl: (url: string) => void;
  /**
   * 跨模块联动：在右侧栏目标分栏打开 `browser` Tab 并载入指定 `http:` / `https:` URL。
   *
   * @param url - 目标 HTTP/HTTPS 地址
   * @param targetPane - 目标右侧分栏键，缺省时若已分栏优先择优打开至非当前终端槽位或 `pane-0`
   */
  openUrlInRightBrowser: (url: string, targetPane?: BrowserPaneKey) => void;
  /** 清空指定分栏的导航与静帧状态（关闭浏览器 Tab 或切换工作区时调用）。 */
  clearPane: (paneKey: BrowserPaneKey) => void;
  /** 重置全部浏览器槽位与探测地址记录。 */
  reset: () => void;
}

// ==============================
// 私有默认槽位工厂与 URL 规范化
// ==============================

function createEmptyPaneRecord(): BrowserPaneRecord {
  return {
    url: '',
    inputValue: '',
    preset: 'fill',
    snapshotDataUrl: null,
    navState: null,
  };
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
): Omit<ComposerQuote, 'id'> {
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
const clearedNavigationIssues = new Map<BrowserPaneKey, BrowserNavigationState>();
const latestNavigationIssues = new Map<BrowserPaneKey, BrowserNavigationState>();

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

function withNavigationRequest(record: BrowserPaneRecord, url: string): BrowserPaneRecord {
  return {
    ...record,
    url,
    inputValue: url,
    snapshotDataUrl: url ? record.snapshotDataUrl : null,
    navState: null,
    navigationRequest: { url },
  };
}

/** 终端联动及快选只保留本机开发地址。 */
function isLocalBrowserUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === 'localhost' || hostname.endsWith('.localhost')
    || hostname.startsWith('127.') && /^127(?:\.\d+){3}$/.test(hostname)
    || hostname === '[::1]';
}

// ==============================
// 导出浏览器 Zustand Store 实例
// ==============================

/**
 * 管理右侧栏内嵌浏览器（`design/0013`）双分栏导航、冻结快照与本地端口快选的状态库。
 */
export const useBrowserStore = create<BrowserStoreState>((set) => ({
  byPane: {
    'pane-0': createEmptyPaneRecord(),
    'pane-1': createEmptyPaneRecord(),
  },
  detectedLocalUrls: [],

  setInputValue: (paneKey, inputValue) => {
    set((prev) => ({
      byPane: {
        ...prev.byPane,
        [paneKey]: { ...prev.byPane[paneKey], inputValue },
      },
    }));
  },

  setPaneUrl: (paneKey, rawUrl) => {
    const url = rawUrl ? normalizeAllowedBrowserUrl(rawUrl) : '';
    if (url === null) return;
    set((prev) => ({
      byPane: {
        ...prev.byPane,
        [paneKey]: withNavigationRequest(prev.byPane[paneKey], url),
      },
    }));
  },

  setPreset: (paneKey, preset) => {
    set((prev) => ({
      byPane: {
        ...prev.byPane,
        [paneKey]: { ...prev.byPane[paneKey], preset },
      },
    }));
  },

  setSnapshotDataUrl: (paneKey, snapshotDataUrl) => {
    set((prev) => prev.byPane[paneKey].snapshotDataUrl === snapshotDataUrl ? prev : ({
      byPane: {
        ...prev.byPane,
        [paneKey]: { ...prev.byPane[paneKey], snapshotDataUrl },
      },
    }));
  },

  applyNavigationState: (incoming) => {
    set((prev) => {
      const { paneKey } = incoming;
      const current = prev.byPane[paneKey];
      latestNavigationIssues.set(paneKey, incoming);
      const navState = discardClearedIssues(incoming);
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
    });
  },

  clearRecentErrors: (paneKey) => {
    set((prev) => {
      const current = prev.byPane[paneKey];
      if (!current.navState) return prev;
      clearedNavigationIssues.set(paneKey, latestNavigationIssues.get(paneKey) ?? current.navState);
      return {
        byPane: {
          ...prev.byPane,
          [paneKey]: {
            ...current,
            navState: { ...current.navState, lastError: undefined, recentConsoleErrors: [] },
          },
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

  openUrlInRightBrowser: (rawUrl, targetPane) => {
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
    useBrowserStore.getState().setPaneUrl(paneKey, normalized);
    useBrowserStore.getState().recordDetectedLocalUrl(normalized);
    ui.openModuleInPane(paneIdx, 'browser');
  },

  clearPane: (paneKey) => {
    clearedNavigationIssues.delete(paneKey);
    latestNavigationIssues.delete(paneKey);
    set((prev) => ({
      byPane: {
        ...prev.byPane,
        [paneKey]: createEmptyPaneRecord(),
      },
    }));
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
    });
  },
}));

// RightSideCard 会卸载非活跃内容。关闭已离屏的标签也须清除其导航记录。
useUiStore.subscribe((state, previous) => {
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

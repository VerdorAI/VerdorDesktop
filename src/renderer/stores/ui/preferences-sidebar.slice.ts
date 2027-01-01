/**
 * `[Renderer]` 偏好水合、主题动效、左侧边栏、全局遮挡与系统状态动作切片。
 */

import { normalizeBoardLimit, normalizeBoardOrder } from '@shared/board-preferences';
import {
  normalizeSidebarGroupLimit,
  normalizeSidebarWorkspaceOrder,
} from '@shared/sidebar-preferences';
import type { StateCreator } from 'zustand';
import {
  isAmbientBackgroundMode,
  isColorPalette,
  isTimelineDisplayMode,
  isTimelineRecentCount,
  resolveTimelinePreferences,
} from '@shared/types/preferences';
import {
  clampFontSizePx,
  CODE_FONT_SIZE_DEFAULT,
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  codeScaleToPx,
  markdownScaleToPx,
  normalizeFontPreferences,
  PROSE_FONT_SIZE_DEFAULT,
  PROSE_FONT_SIZE_MAX,
  PROSE_FONT_SIZE_MIN,
  pxToCodeScale,
  pxToMarkdownScale,
  sanitizeFontPreferenceValue,
  UI_FONT_SIZE_DEFAULT,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
  VALID_CODE_FONT_SCALES,
} from '@shared/font-sanitize';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
} from '@shared/types/notifications';
import { isUiLanguagePreference } from '@shared/i18n/index';
import { changeRendererLanguage, getActiveRendererLocale, rendererI18n } from '@/i18n';
import { resolveFontState, syncDocumentFonts } from '@/lib/fonts';
import { hasActiveRightSideSession } from './right-panes.slice';
import {
  DEFAULT_OPEN_TASK_MANAGER_COMBO,
  OPEN_TASK_MANAGER_SHORTCUT_ID,
} from '@/lib/keybindings';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '../connection.store';
import { isSessionRecentlyDeleted } from '../session/helpers';
import {
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
  INITIAL_AMBIENT_BACKGROUND_MODE,
  INITIAL_ARTIFACT_WEB_OFFLINE_ONLY,
  INITIAL_CODE_WRAP,
  INITIAL_COLOR_PALETTE,
  INITIAL_FILES_TREE_COLLAPSED,
  INITIAL_FONT_PREFERENCES,
  INITIAL_LOCAL_LAUNCH_MODE,
  INITIAL_MARKDOWN_AUTO_SAVE,
  INITIAL_MARKDOWN_SCALE,
  INITIAL_RENDER_FRAME_RATE_MODE,
  INITIAL_RUNNING_SEND_MODE,
  INITIAL_SOURCE_AUTO_SAVE,
  INITIAL_UI_LANGUAGE,
  INITIAL_WEB_PREVIEW_ENABLED,
  MARKET_DETAIL_WIDTH_DEFAULT,
  MARKET_DETAIL_WIDTH_MAX,
  MARKET_DETAIL_WIDTH_MIN,
  PLUGIN_DETAIL_CONTENT_WIDTH_MAX,
  PLUGIN_DETAIL_CONTENT_WIDTH_MIN,
  PLUGIN_RAIL_WIDTH_DEFAULT,
  PLUGIN_RAIL_WIDTH_MAX,
  PLUGIN_RAIL_WIDTH_MIN,
  RIGHT_BASE_WIDTH_DEFAULT,
  RIGHT_BASE_WIDTH_MAX,
  RIGHT_MIN_WIDTH,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
} from './constants';
import {
  clamp,
  clampRatio,
  resolveMotionMode,
  resolveTheme,
  syncDocumentThemeAndMotion,
} from './geometry-helpers';
import { createInitialRightPanes, hydratePaneFromPersisted } from './pane-helpers';
import { flushRightDragPersistence } from './right-panes.slice';
import type {
  ExtensionsSubTabId,
  MotionMode,
  PushToastOptions,
  RightPaneState,
  SettingsSectionId,
  SettingsSectionInput,
  ThemeMode,
  UiStoreState,
  UiToast,
  UiToastAction,
  UiToastLevel,
  UpdateToastPatch,
} from './types';

// ==============================
// 导出 Toast 队列容量与默认时长规则（design/0099）
// ==============================

/** 全局 Toast 状态队列保留上限（按时间尾插；视口最多同时展示最新 3 条叠笺，超出汇总 `+N`）。 */
export const MAX_TOAST_QUEUE_LENGTH = 10;

/**
 * 按严重级别与是否存在快捷动作推导 Toast 默认自动关闭时长（毫秒，严格对齐 `design/0099`）。
 *
 * @remarks
 * - `loading`：返回 `0`（不自动关闭，等待调用方通过 `updateToast` 原位结算或 `dismissToast` 移除）；
 * - 带 `action` 按钮（撤销/重试等）：`6500ms`；
 * - `error`：`6000ms`；`warning`：`4800ms`；`info` / `success`：`3600ms`。
 */
export function resolveDefaultToastDurationMs(
  level: UiToastLevel,
  hasAction = false,
): number {
  if (level === 'loading') return 0;
  if (hasAction) return 6500;
  if (level === 'error') return 6000;
  if (level === 'warning') return 4800;
  return 3600;
}

// ==============================
// 导出多设备复合会话偏好键工具（design/0085、incidents/0015）
// ==============================

const SCOPED_SESSION_KEY_SEP = '::';

/**
 * 构造 `${nodeId}::${sessionId}` 多设备隔离复合会话键；未提供有效 `nodeId` 时回退裸 `sessionId`。
 */
export function makeScopedSessionKey(
  nodeId: string | null | undefined,
  sessionId: string,
): string {
  const sid = (sessionId ?? '').trim();
  if (!sid) return '';
  if (sid.includes(SCOPED_SESSION_KEY_SEP)) return sid;
  const nid = (nodeId ?? '').trim();
  if (!nid || nid === 'default' || nid === 'default-node') return sid;
  return `${nid}${SCOPED_SESSION_KEY_SEP}${sid}`;
}

/**
 * 解析复合会话键为 `{ nodeId, sessionId }`（无前缀旧键返回 `{ nodeId: null, sessionId }`）。
 */
export function parseScopedSessionKey(key: string): {
  readonly nodeId: string | null;
  readonly sessionId: string;
} {
  const trimmed = (key ?? '').trim();
  const sep = trimmed.indexOf(SCOPED_SESSION_KEY_SEP);
  if (sep <= 0) {
    return { nodeId: null, sessionId: trimmed };
  }
  return {
    nodeId: trimmed.slice(0, sep),
    sessionId: trimmed.slice(sep + SCOPED_SESSION_KEY_SEP.length),
  };
}

/**
 * 查询指定设备上的对话是否已置顶：优先命中 `${nodeId}::${sessionId}`，并向后兼容回退旧版无前缀键。
 */
export function isSessionPinned(
  pinnedSessionIds: readonly string[],
  nodeId: string | null | undefined,
  sessionId: string,
): boolean {
  const sid = (sessionId ?? '').trim();
  if (!sid || !pinnedSessionIds.length) return false;
  const scoped = makeScopedSessionKey(nodeId, sid);
  if (pinnedSessionIds.includes(scoped)) return true;
  if (scoped !== sid && pinnedSessionIds.includes(sid)) return true;
  return false;
}

/**
 * 查询指定设备上的对话本地别名：优先命中 `${nodeId}::${sessionId}`，并向后兼容回退旧版无前缀键。
 */
export function getLocalSessionAlias(
  localSessionAliases: Readonly<Record<string, string>> | null | undefined,
  nodeId: string | null | undefined,
  sessionId: string,
): string {
  if (!localSessionAliases) return '';
  const sid = (sessionId ?? '').trim();
  if (!sid) return '';
  const scoped = makeScopedSessionKey(nodeId, sid);
  const direct = localSessionAliases[scoped]?.trim();
  if (direct) return direct;
  if (scoped !== sid) {
    return localSessionAliases[sid]?.trim() ?? '';
  }
  return '';
}

/**
 * 查询指定设备上的对话本地已读序号：优先命中 `${nodeId}::${sessionId}`，并向后兼容回退旧版无前缀键。
 */
export function getSessionReadSeq(
  sessionReadSeq: Readonly<Record<string, number>> | null | undefined,
  nodeId: string | null | undefined,
  sessionId: string,
): number {
  if (!sessionReadSeq) return 0;
  const sid = (sessionId ?? '').trim();
  if (!sid) return 0;
  const scoped = makeScopedSessionKey(nodeId, sid);
  const direct = sessionReadSeq[scoped];
  if (typeof direct === 'number' && Number.isFinite(direct)) {
    return direct;
  }
  if (scoped !== sid) {
    const legacy = sessionReadSeq[sid];
    if (typeof legacy === 'number' && Number.isFinite(legacy)) {
      return legacy;
    }
  }
  return 0;
}

function resolveScopedPreferenceNodeId(explicitNodeId?: string | null): string | null {
  const explicit = (explicitNodeId ?? '').trim();
  if (explicit && explicit !== 'default' && explicit !== 'default-node') return explicit;
  const conn = useConnectionStore.getState();
  if (conn.devices.length === 0) return null;
  const resolved = (conn.focusedNodeId ?? conn.activeNodeId ?? '').trim();
  return resolved && resolved !== 'default' && resolved !== 'default-node' ? resolved : null;
}

function getScopedPreferenceClient(nodeId: string | null) {
  const client = getVerdorClient();
  if (nodeId && typeof client.forNode === 'function') {
    return client.forNode(nodeId);
  }
  return client;
}

// ==============================
// 内部切片类型与构造工厂
// ==============================

const CUSTOM_KEYBINDINGS_STORAGE_KEY = 'verdor.customKeybindings.v1';

/**
 * 从浏览器 `localStorage` 读取已持久化的自定义快捷键覆盖映射（SSR 或无存储环境返回空对象）。
 *
 * @internal
 */
export function loadPersistedCustomKeybindings(): Record<string, string> {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(CUSTOM_KEYBINDINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

function savePersistedCustomKeybindings(next: Record<string, string>): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    if (Object.keys(next).length === 0) {
      window.localStorage.removeItem(CUSTOM_KEYBINDINGS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_KEYBINDINGS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

const VALID_SETTINGS_SECTIONS = new Set<SettingsSectionId>([
  'appearance',
  'typography',
  'shortcuts',
  'notifications',
  'models',
  'agents',
  'advanced',
  'marketplace',
  'instructions',
  'conversations',
  'browser',
  'computer',
  'proxy',
  'devices',
  'about',
]);

const VALID_EXTENSIONS_TABS = new Set<ExtensionsSubTabId>([
  'plugins',
  'mcp',
  'skills',
  'instructions',
]);

/**
 * 将历史或标准设置分类标识归一化为 10 项标准 {@link SettingsSectionId}。
 *
 * @internal
 */
export function normalizeSettingsSectionId(
  section?: SettingsSectionInput | null,
  focusRowId?: string | null,
): SettingsSectionId | null {
  if (!section) return null;
  if (section === 'fonts') return 'typography';
  if (section === 'extensions') return 'marketplace';
  if (section === 'projects') return 'conversations';
  if (section === 'harnesses') {
    if (
      focusRowId === 'settings-row-providers' ||
      focusRowId === 'settings-row-model-providers' ||
      focusRowId === 'settings-row-default-model'
    ) {
      return 'models';
    }
    if (
      focusRowId === 'settings-row-bamboo-control' ||
      focusRowId === 'settings-row-harnesses-isolation'
    ) {
      return 'advanced';
    }
    return 'agents';
  }
  return VALID_SETTINGS_SECTIONS.has(section) ? section : null;
}

function inferExtensionsTabFromFocusRow(
  focusRowId?: string | null,
): ExtensionsSubTabId | null {
  if (!focusRowId) return null;
  if (focusRowId.includes('mcp')) return 'mcp';
  if (focusRowId.includes('skill')) return 'skills';
  if (focusRowId.includes('instruction')) return 'instructions';
  if (focusRowId.includes('plugin')) return 'plugins';
  return null;
}

// 偏好、侧栏、全局遮挡及系统动作集合。
// 每次排队的是提交时的完整快照；失败后仍继续保存下一次有效选择。
let timelineWrites = Promise.resolve();

// BUG 0198: 将高频已读位点同步收敛为 1000ms 尾缘节流批量落盘（离开会话/回合结算/失焦/关窗支持立即 flush），
// 并严格以 `${nodeId}::${sessionId}` 复合键分节点路由，杜绝流式输出期 50Hz 写盘与跨设备串写。
const SESSION_READ_PERSIST_THROTTLE_MS = 1000;
const MAX_SESSION_READ_SEQ_ENTRIES = 2000;

interface PendingSessionReadEntry {
  readonly sessionId: string;
  readonly nodeId: string | null;
  readonly seq: number;
}

const pendingReadSeqBySession = new Map<string, PendingSessionReadEntry>();
let pendingPreferencesReadSeqDirty = false;
let pendingReadSeqTimer: ReturnType<typeof setTimeout> | null = null;
let sessionReadLifecycleFlushBound = false;
let latestSessionReadStateGetter: (() => UiStoreState) | null = null;

function capSessionReadSeqMap(
  map: Record<string, number>,
  maxEntries = MAX_SESSION_READ_SEQ_ENTRIES,
): Record<string, number> {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) return map;
  const next = { ...map };
  const overflow = keys.length - maxEntries;
  for (let i = 0; i < overflow; i += 1) {
    delete next[keys[i]!];
  }
  return next;
}

function ensureSessionReadLifecycleFlushListeners(get: () => UiStoreState): void {
  latestSessionReadStateGetter = get;
  if (
    sessionReadLifecycleFlushBound ||
    typeof window === 'undefined' ||
    typeof window.addEventListener !== 'function'
  ) {
    return;
  }
  sessionReadLifecycleFlushBound = true;
  const handlePageExit = () => {
    if (latestSessionReadStateGetter) {
      flushSessionReadPersistence(latestSessionReadStateGetter);
    }
  };
  window.addEventListener('pagehide', handlePageExit);
  window.addEventListener('beforeunload', handlePageExit);
}

/**
 * 丢弃并取消尚未冲刷的已读位点节流定时器（仅供 `useUiStore.reset()` 与单元测试清理）。
 */
export function clearPendingSessionReadPersistence(): void {
  if (pendingReadSeqTimer !== null) {
    clearTimeout(pendingReadSeqTimer);
    pendingReadSeqTimer = null;
  }
  pendingReadSeqBySession.clear();
  pendingPreferencesReadSeqDirty = false;
}

/**
 * 清理指定节点（或单节点模式 `null`）尚未发出的已读位点待发队列，
 * 防止单节点断连切服或设备下线时将旧节点的待发序号串写到新连接的 Daemon。
 */
export function clearPendingSessionReadForNode(nodeId: string | null): void {
  const normalizedTarget = nodeId === null ? null : nodeId.trim() || null;
  for (const [key, entry] of [...pendingReadSeqBySession.entries()]) {
    if (entry.nodeId === normalizedTarget) {
      pendingReadSeqBySession.delete(key);
    }
  }
  if (
    pendingReadSeqBySession.size === 0 &&
    !pendingPreferencesReadSeqDirty &&
    pendingReadSeqTimer !== null
  ) {
    clearTimeout(pendingReadSeqTimer);
    pendingReadSeqTimer = null;
  }
}

function flushSessionReadPersistence(get: () => UiStoreState): void {
  if (pendingReadSeqTimer !== null) {
    clearTimeout(pendingReadSeqTimer);
    pendingReadSeqTimer = null;
  }
  if (!pendingPreferencesReadSeqDirty && pendingReadSeqBySession.size === 0) {
    return;
  }
  const client = getVerdorClient();
  const shouldWritePreferences = pendingPreferencesReadSeqDirty;
  const entries = Array.from(pendingReadSeqBySession.values());
  pendingPreferencesReadSeqDirty = false;
  pendingReadSeqBySession.clear();

  const latestMap = get().sessionReadSeq;
  if (shouldWritePreferences && typeof client.updatePreferences === 'function') {
    void Promise.resolve(client.updatePreferences({ sessionReadSeq: latestMap })).catch(() => {});
  }
  for (const entry of entries) {
    if (isSessionRecentlyDeleted(entry.sessionId)) continue;
    const latestSeq = Math.max(
      entry.seq,
      getSessionReadSeq(latestMap, entry.nodeId, entry.sessionId),
    );
    const scopedClient = getScopedPreferenceClient(entry.nodeId);
    if (typeof scopedClient.updateSessionMetadata === 'function') {
      void Promise.resolve(
        scopedClient.updateSessionMetadata({
          sessionId: entry.sessionId,
          lastReadSeq: latestSeq,
        }),
      ).catch(() => {});
    }
  }
}

function scheduleSessionReadFlush(get: () => UiStoreState): void {
  ensureSessionReadLifecycleFlushListeners(get);
  if (pendingReadSeqTimer !== null) return;
  pendingReadSeqTimer = setTimeout(() => {
    pendingReadSeqTimer = null;
    flushSessionReadPersistence(get);
  }, SESSION_READ_PERSIST_THROTTLE_MS);
}

function queueSessionReadPersistence(
  scopedKey: string,
  bareSessionId: string,
  effectiveNodeId: string | null,
  seq: number,
  get: () => UiStoreState,
  immediate: boolean,
): void {
  ensureSessionReadLifecycleFlushListeners(get);
  const prevQueued = pendingReadSeqBySession.get(scopedKey);
  if (!prevQueued || seq > prevQueued.seq) {
    pendingReadSeqBySession.set(scopedKey, {
      sessionId: bareSessionId,
      nodeId: effectiveNodeId,
      seq,
    });
  }
  pendingPreferencesReadSeqDirty = true;
  if (immediate) {
    flushSessionReadPersistence(get);
  } else {
    scheduleSessionReadFlush(get);
  }
}

function persistTimelinePreferences(state: UiStoreState): void {
  const { timelineDisplayMode, timelineRecentCount, pushToast } = state;
  timelineWrites = timelineWrites.then(async () => {
    try {
      await getVerdorClient().updatePreferences({ timelineDisplayMode, timelineRecentCount });
    } catch {
      pushToast(
        String(
          rendererI18n.t('notifications:toast.timelineSaveFailed', {
            lng: getActiveRendererLocale(),
          }),
        ),
        'warning',
      );
    }
  });
}

type PreferencesSidebarActions = Pick<
  UiStoreState,
  | 'hydrateFromPreferences'
  | 'setTheme'
  | 'setColorPalette'
  | 'setUiLanguage'
  | 'setMotionMode'
  | 'setCodeWrap'
  | 'toggleCodeWrap'
  | 'setWebPreviewEnabled'
  | 'setWebLinkPreviewEnabled'
  | 'setMarkdownScale'
  | 'setMarkdownAutoSave'
  | 'setSourceAutoSave'
  | 'setFilesTreeCollapsed'
  | 'toggleFilesTreeCollapsed'
  | 'setFilesTreeWidthPx'
  | 'resetFilesTreeWidthPx'
  | 'setArtifactWebOfflineOnly'
  | 'setRenderFrameRateMode'
  | 'setAmbientBackgroundMode'
  | 'setTimelineDisplayMode'
  | 'setTimelineRecentCount'
  | 'setRunningSendMode'
  | 'setRealtimeDeliveryEnabled'
  | 'setChatContentMaxWidthPx'
  | 'resetChatContentMaxWidthPx'
  | 'setChatContentWidthDraftPx'
  | 'setPluginDetailContentMaxWidthPx'
  | 'resetPluginDetailContentMaxWidthPx'
  | 'setPluginDetailContentWidthDraftPx'
  | 'setPluginRailWidthPx'
  | 'resetPluginRailWidthPx'
  | 'setMarketDetailWidthPx'
  | 'setFontPreference'
  | 'setUiFontSizePx'
  | 'setProseFontSizePx'
  | 'setCodeFontSizePx'
  | 'resetFontSizes'
  | 'setCodeFontScale'
  | 'setCodeLigatures'
  | 'bumpCodeFontRevision'
  | 'resetFontPreferences'
  | 'setOnboardingCompleted'
  | 'setLocalLaunchMode'
  | 'updateNotificationPreferences'
  | 'setSidebarOpen'
  | 'toggleSidebar'
  | 'setSidebarWidth'
  | 'setSidebarPeekOpen'
  | 'setSidebarQuery'
  | 'setSidebarViewMode'
  | 'setGitChangesViewMode'
  | 'setSidebarWorkspaceGroupLimit'
  | 'setSidebarWorkspaceOrder'
  | 'setSidebarKindFilter'
  | 'setSidebarRepoFilter'
  | 'togglePinSession'
  | 'setPinnedSessionIds'
  | 'setLocalSessionAlias'
  | 'markSessionRead'
  | 'flushPendingSessionReadSync'
  | 'removeSessionReadSeq'
  | 'pruneSessionReadSeq'
  | 'markSessionsReadBatch'
  | 'mergeRemoteReadSeqs'
  | 'openEditSessionModal'
  | 'closeEditSessionModal'
  | 'setCommandPaletteOpen'
  | 'toggleCommandPalette'
  | 'setDiagnosticsModalOpen'
  | 'setExportLogsModalOpen'
  | 'openSettingsModal'
  | 'setSettingsSection'
  | 'setSettingsExtensionsTab'
  | 'closeSettingsModal'
  | 'setCustomKeybinding'
  | 'resetCustomKeybinding'
  | 'resetAllCustomKeybindings'
  | 'adjustPopoverOpenCount'
  | 'setPopoverOpen'
  | 'adjustModalOpenCount'
  | 'setModalOpen'
  | 'setSidebarDragging'
  | 'setRightDragging'
  | 'setHoverCardOpen'
  | 'setWindowVisible'
  | 'setWindowFullscreen'
  | 'setWindowMaximized'
  | 'syncSystemMediaQueries'
  | 'pushToast'
  | 'updateToast'
  | 'dismissToast'
  | 'dismissAllToasts'
>;

/**
 * 构建偏好水合、主题与动效控制、左侧栏、遮挡计数及系统 Toast 状态动作切片。
 *
 * @internal
 */
export const createPreferencesSidebarSlice: StateCreator<
  UiStoreState,
  [],
  [],
  PreferencesSidebarActions
> = (set, get) => {
  // 拖拽调宽期间仅内存态更新宽度，松手 setSidebarDragging(false) 时单次持久化，消除 120–240Hz 同步写盘风暴（BUG 0189 R7）。
  let sidebarWidthDirtyDuringDrag = false;

  return {
  hydrateFromPreferences: async () => {
    try {
      const prefs = await getVerdorClient().getPreferences();
      const theme: ThemeMode = prefs.theme ?? get().theme;
      const uiLanguage = isUiLanguagePreference(prefs.uiLanguage)
        ? prefs.uiLanguage
        : INITIAL_UI_LANGUAGE;
      const motionMode: MotionMode = prefs.motionMode ?? get().motionMode;
      const resolvedTheme = resolveTheme(theme);
      const colorPalette = isColorPalette(prefs.colorPalette)
        ? prefs.colorPalette
        : INITIAL_COLOR_PALETTE;
      const resolvedMotionMode = resolveMotionMode(motionMode);
      const client = getVerdorClient();
      const systemLocale =
        uiLanguage === 'system'
          ? await client.getSystemLocale?.().catch(() => undefined)
          : undefined;
      const resolvedLocale = await changeRendererLanguage(
        uiLanguage,
        systemLocale && systemLocale.trim() ? systemLocale : undefined,
      );
      void client.setAppLocale?.(resolvedLocale).catch(() => {});

      // design/0102：冷启动无活跃会话（欢迎页）强制保持收起且不从 desktop-store 恢复历史 rightPanes，
      // 仅保留几何基础宽度偏好，确保首次手动展开进入干净的空启动台。
      const hasSession = hasActiveRightSideSession();
      const rightOpen = hasSession ? (prefs.rightOpen ?? prefs.inspectorOpen ?? false) : false;
      const rawRightWidth =
        prefs.rightBaseWidth ?? prefs.inspectorWidth ?? RIGHT_BASE_WIDTH_DEFAULT;
      const rightBaseWidth = clamp(rawRightWidth, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
      const defaultPanes = createInitialRightPanes();
      const panes: [RightPaneState, RightPaneState] =
        hasSession && prefs.rightPanes
          ? [
              hydratePaneFromPersisted(prefs.rightPanes[0], defaultPanes[0]),
              hydratePaneFromPersisted(prefs.rightPanes[1], defaultPanes[1]),
            ]
          : defaultPanes;

      const webPreviewEnabled =
        prefs.webPreviewEnabled ?? prefs.webLinkPreviewEnabled ?? INITIAL_WEB_PREVIEW_ENABLED;
      const localLaunchMode =
        prefs.localLaunchMode === 'persistent' || prefs.localLaunchMode === 'ephemeral'
          ? prefs.localLaunchMode
          : INITIAL_LOCAL_LAUNCH_MODE;
      const rawMarkdownScale =
        prefs.markdownScale === 'sm' ||
        prefs.markdownScale === 'md' ||
        prefs.markdownScale === 'lg'
          ? prefs.markdownScale
          : INITIAL_MARKDOWN_SCALE;
      const markdownAutoSave =
        typeof prefs.markdownAutoSave === 'boolean'
          ? prefs.markdownAutoSave
          : INITIAL_MARKDOWN_AUTO_SAVE;
      const sourceAutoSave =
        typeof prefs.sourceAutoSave === 'boolean'
          ? prefs.sourceAutoSave
          : INITIAL_SOURCE_AUTO_SAVE;
      const filesTreeCollapsed =
        typeof prefs.filesTreeCollapsed === 'boolean'
          ? prefs.filesTreeCollapsed
          : INITIAL_FILES_TREE_COLLAPSED;
      const filesTreeWidthPx =
        typeof prefs.filesTreeWidthPx === 'number' && Number.isFinite(prefs.filesTreeWidthPx)
          ? Math.round(clamp(prefs.filesTreeWidthPx, FILES_TREE_WIDTH_MIN, FILES_TREE_WIDTH_MAX))
          : FILES_TREE_WIDTH_DEFAULT;
      const artifactWebOfflineOnly =
        typeof prefs.artifactWebOfflineOnly === 'boolean'
          ? prefs.artifactWebOfflineOnly
          : INITIAL_ARTIFACT_WEB_OFFLINE_ONLY;
      const renderFrameRateMode =
        prefs.renderFrameRateMode === 'native' || prefs.renderFrameRateMode === 'balanced'
          ? prefs.renderFrameRateMode
          : INITIAL_RENDER_FRAME_RATE_MODE;
      const ambientBackgroundMode = isAmbientBackgroundMode(prefs.ambientBackgroundMode)
        ? prefs.ambientBackgroundMode
        : INITIAL_AMBIENT_BACKGROUND_MODE;
      const runningSendMode =
        prefs.runningSendMode === 'steer' || prefs.runningSendMode === 'follow_up'
          ? prefs.runningSendMode
          : INITIAL_RUNNING_SEND_MODE;
      const fontPreferences = normalizeFontPreferences(prefs.fonts, rawMarkdownScale);
      const markdownScale = pxToMarkdownScale(fontPreferences.proseFontSizePx);
      const resolvedFonts = resolveFontState(fontPreferences, get().resolvedFonts);
      const nextState = {
        theme,
        resolvedTheme,
        colorPalette,
        uiLanguage,
        resolvedLocale,
        motionMode,
        resolvedMotionMode,
        codeWrap: prefs.codeWrap ?? INITIAL_CODE_WRAP,
        webPreviewEnabled,
        webLinkPreviewEnabled: webPreviewEnabled,
        markdownScale,
        markdownAutoSave,
        sourceAutoSave,
        filesTreeCollapsed,
        filesTreeWidthPx,
        artifactWebOfflineOnly,
        renderFrameRateMode,
        ambientBackgroundMode,
        ...resolveTimelinePreferences(prefs),
        runningSendMode,
        realtimeDeliveryEnabled: prefs.realtimeDeliveryEnabled !== false,
        chatContentMaxWidthPx:
          typeof prefs.chatContentMaxWidthPx === 'number' &&
          Number.isFinite(prefs.chatContentMaxWidthPx)
            ? Math.round(
                clamp(prefs.chatContentMaxWidthPx, CHAT_CONTENT_WIDTH_MIN, CHAT_CONTENT_WIDTH_MAX),
              )
            : null,
        chatContentWidthDraftPx: null,
        pluginDetailContentMaxWidthPx:
          typeof prefs.pluginDetailContentMaxWidthPx === 'number' &&
          Number.isFinite(prefs.pluginDetailContentMaxWidthPx)
            ? Math.round(
                clamp(
                  prefs.pluginDetailContentMaxWidthPx,
                  PLUGIN_DETAIL_CONTENT_WIDTH_MIN,
                  PLUGIN_DETAIL_CONTENT_WIDTH_MAX,
                ),
              )
            : null,
        pluginDetailContentWidthDraftPx: null,
        pluginRailWidthPx:
          typeof prefs.pluginRailWidthPx === 'number' && Number.isFinite(prefs.pluginRailWidthPx)
            ? Math.round(clamp(prefs.pluginRailWidthPx, PLUGIN_RAIL_WIDTH_MIN, PLUGIN_RAIL_WIDTH_MAX))
            : PLUGIN_RAIL_WIDTH_DEFAULT,
        marketDetailWidthPx:
          typeof prefs.marketDetailWidthPx === 'number' &&
          Number.isFinite(prefs.marketDetailWidthPx)
            ? Math.round(
                clamp(prefs.marketDetailWidthPx, MARKET_DETAIL_WIDTH_MIN, MARKET_DETAIL_WIDTH_MAX),
              )
            : MARKET_DETAIL_WIDTH_DEFAULT,
        fontPreferences,
        resolvedFonts,
        onboardingCompleted: Boolean(prefs.onboardingCompleted),
        localLaunchMode,
        notifications: sanitizeNotificationPreferences(
          prefs.notifications,
          DEFAULT_NOTIFICATION_PREFERENCES,
        ),
        sidebarOpen: prefs.sidebarOpen ?? true,
        sidebarWidth: clamp(
          prefs.sidebarWidth || SIDEBAR_WIDTH_DEFAULT,
          SIDEBAR_WIDTH_MIN,
          SIDEBAR_WIDTH_MAX,
        ),
        rightOpen,
        rightBaseWidth,
        rightSplit: prefs.rightSplit ?? false,
        splitRatio: clampRatio(
          prefs.splitRatio ?? SPLIT_RATIO_DEFAULT,
          SPLIT_RATIO_MIN,
          SPLIT_RATIO_MAX,
        ),
        boardPlacement:
          prefs.boardPlacement === 'floating' || prefs.boardPlacement === 'embedded'
            ? prefs.boardPlacement
            : 'embedded',
        floatingOverlayHeightPct: clamp(prefs.floatingOverlayHeightPct ?? 30, 20, 85),
        boardCardOrder: normalizeBoardOrder(prefs.boardCardOrder),
        boardStatusLimit: normalizeBoardLimit(prefs.boardStatusLimit),
        sidebarWorkspaceGroupLimit: normalizeSidebarGroupLimit(prefs.sidebarWorkspaceGroupLimit),
        sidebarWorkspaceOrder: normalizeSidebarWorkspaceOrder(prefs.sidebarWorkspaceOrder),
        floatingBoardWidthPx: Math.round(clamp(prefs.floatingBoardWidthPx ?? 356, 300, 520)),
        panes,
        inspectorOpen: rightOpen,
        inspectorWidth: rightBaseWidth,
        pinnedSessionIds: Array.isArray(prefs.pinnedSessionIds)
          ? [...prefs.pinnedSessionIds]
          : [],
        localSessionAliases:
          prefs.localSessionAliases && typeof prefs.localSessionAliases === 'object'
            ? { ...prefs.localSessionAliases }
            : {},
        sessionReadSeq: (() => {
          const merged = { ...get().sessionReadSeq };
          if (prefs.sessionReadSeq && typeof prefs.sessionReadSeq === 'object') {
            for (const [sid, val] of Object.entries(prefs.sessionReadSeq)) {
              if (typeof val === 'number' && Number.isFinite(val) && val > (merged[sid] ?? 0)) {
                delete merged[sid];
                merged[sid] = Math.floor(val);
              }
            }
          }
          return capSessionReadSeqMap(merged);
        })(),
      };

      set(nextState);
      useConnectionStore.getState().hydratePreferences(prefs);
      // 启动水合时若本地 localStorage 已自定义任务管理器快捷键且与主进程偏好不同步，立即镜像回主进程菜单（Carbon P2-1）
      const persistedTaskManagerCombo = get().customKeybindings[OPEN_TASK_MANAGER_SHORTCUT_ID];
      if (
        typeof persistedTaskManagerCombo === 'string' &&
        persistedTaskManagerCombo.trim() &&
        persistedTaskManagerCombo.trim() !== (prefs.taskManagerShortcut ?? DEFAULT_OPEN_TASK_MANAGER_COMBO)
      ) {
        void getVerdorClient()
          .updatePreferences({ taskManagerShortcut: persistedTaskManagerCombo.trim() })
          .catch(() => {});
      }
      syncDocumentThemeAndMotion({
        resolvedTheme,
        colorPalette,
        resolvedMotionMode,
        isWindowVisible: get().isWindowVisible,
      });
      syncDocumentFonts(resolvedFonts);
      return prefs;
    } catch {
      syncDocumentThemeAndMotion({
        resolvedTheme: get().resolvedTheme,
        colorPalette: get().colorPalette,
        resolvedMotionMode: get().resolvedMotionMode,
        isWindowVisible: get().isWindowVisible,
      });
      syncDocumentFonts(get().resolvedFonts);
      return null;
    }
  },

  setTheme: (theme) => {
    const resolvedTheme = resolveTheme(theme);
    set({ theme, resolvedTheme });
    syncDocumentThemeAndMotion({
      resolvedTheme,
      colorPalette: get().colorPalette,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible: get().isWindowVisible,
    });
    void getVerdorClient()
      .updatePreferences({ theme })
      .catch(() => {});
  },

  setColorPalette: (colorPalette) => {
    if (!isColorPalette(colorPalette)) return;
    set({ colorPalette });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
      colorPalette,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible: get().isWindowVisible,
    });
    void getVerdorClient()
      .updatePreferences({ colorPalette })
      .catch(() => {});
  },

  setUiLanguage: async (next) => {
    if (!isUiLanguagePreference(next)) return;
    set({ uiLanguage: next });
    const client = getVerdorClient();
    void client.updatePreferences({ uiLanguage: next }).catch(() => {});

    const systemLocale =
      next === 'system'
        ? await client.getSystemLocale?.().catch(() => undefined)
        : undefined;
    const resolvedLocale = await changeRendererLanguage(
      next,
      systemLocale && systemLocale.trim() ? systemLocale : undefined,
    );

    set((state) => ({
      uiLanguage: next,
      resolvedLocale,
      localeChangeSeq: state.localeChangeSeq + 1,
    }));

    await client.setAppLocale?.(resolvedLocale).catch(() => {});

    // 作用域隔离铁律（design/0080 §3.1）：仅当连接本机受管服务（persistent / ephemeral）时
    // 异步写回 Daemon settings.locale，远端共享节点绝不越界篡改其全局设置。
    const conn = useConnectionStore.getState().connection;
    if (
      conn.status === 'connected' &&
      (conn.mode === 'persistent' || conn.mode === 'ephemeral')
    ) {
      void client.updateSettings({ locale: next }).catch(() => {});
    }
  },

  setMotionMode: (motionMode) => {
    const resolvedMotionMode = resolveMotionMode(motionMode);
    set({ motionMode, resolvedMotionMode });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
      colorPalette: get().colorPalette,
      resolvedMotionMode,
      isWindowVisible: get().isWindowVisible,
    });
    void getVerdorClient()
      .updatePreferences({ motionMode })
      .catch(() => {});
  },

  setCodeWrap: (codeWrap) => {
    set({ codeWrap });
    void getVerdorClient()
      .updatePreferences({ codeWrap })
      .catch(() => {});
  },

  toggleCodeWrap: () => {
    get().setCodeWrap(!get().codeWrap);
  },

  setWebPreviewEnabled: (webPreviewEnabled) => {
    set({ webPreviewEnabled, webLinkPreviewEnabled: webPreviewEnabled });
    void getVerdorClient()
      .updatePreferences({ webPreviewEnabled, webLinkPreviewEnabled: webPreviewEnabled })
      .catch(() => {});
  },

  setWebLinkPreviewEnabled: (webLinkPreviewEnabled) => {
    set({ webLinkPreviewEnabled, webPreviewEnabled: webLinkPreviewEnabled });
    void getVerdorClient()
      .updatePreferences({ webLinkPreviewEnabled, webPreviewEnabled: webLinkPreviewEnabled })
      .catch(() => {});
  },

  setMarkdownScale: (markdownScale) => {
    const proseFontSizePx = markdownScaleToPx(markdownScale);
    const nextPrefs = { ...get().fontPreferences, proseFontSizePx };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ markdownScale, fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ markdownScale, fonts: nextPrefs })
      .catch(() => {});
  },

  setRealtimeDeliveryEnabled: (realtimeDeliveryEnabled) => {
    set({ realtimeDeliveryEnabled });
    void getVerdorClient().updatePreferences({ realtimeDeliveryEnabled }).catch(() => {});
  },

  setRunningSendMode: (runningSendMode) => {
    set({ runningSendMode });
    void getVerdorClient()
      .updatePreferences({ runningSendMode })
      .catch(() => {});
  },

  setMarkdownAutoSave: (enabled) => {
    if (typeof enabled !== 'boolean') return;
    set({ markdownAutoSave: enabled });
    void getVerdorClient()
      .updatePreferences({ markdownAutoSave: enabled })
      .catch(() => {});
  },

  setSourceAutoSave: (enabled) => {
    if (typeof enabled !== 'boolean') return;
    set({ sourceAutoSave: enabled });
    void getVerdorClient()
      .updatePreferences({ sourceAutoSave: enabled })
      .catch(() => {});
  },

  setFilesTreeCollapsed: (collapsed) => {
    if (typeof collapsed !== 'boolean') return;
    set({ filesTreeCollapsed: collapsed });
    void getVerdorClient()
      .updatePreferences({ filesTreeCollapsed: collapsed })
      .catch(() => {});
  },

  toggleFilesTreeCollapsed: () => {
    get().setFilesTreeCollapsed(!get().filesTreeCollapsed);
  },

  setFilesTreeWidthPx: (widthPx, options) => {
    if (!Number.isFinite(widthPx)) return;
    const filesTreeWidthPx = Math.round(
      clamp(widthPx, FILES_TREE_WIDTH_MIN, FILES_TREE_WIDTH_MAX),
    );
    set({ filesTreeWidthPx });
    if (options?.persist !== false) {
      void getVerdorClient()
        .updatePreferences({ filesTreeWidthPx })
        .catch(() => {});
    }
  },

  resetFilesTreeWidthPx: () => {
    get().setFilesTreeWidthPx(FILES_TREE_WIDTH_DEFAULT, { persist: true });
  },

  setArtifactWebOfflineOnly: (offlineOnly) => {
    if (typeof offlineOnly !== 'boolean') return;
    set({ artifactWebOfflineOnly: offlineOnly });
    void getVerdorClient()
      .updatePreferences({ artifactWebOfflineOnly: offlineOnly })
      .catch(() => {});
  },

  setRenderFrameRateMode: (renderFrameRateMode) => {
    if (renderFrameRateMode !== 'native' && renderFrameRateMode !== 'balanced') return;
    set({ renderFrameRateMode });
    void getVerdorClient()
      .updatePreferences({ renderFrameRateMode })
      .catch(() => {});
  },

  setAmbientBackgroundMode: (ambientBackgroundMode) => {
    if (!isAmbientBackgroundMode(ambientBackgroundMode)) return;
    set({ ambientBackgroundMode });
    void getVerdorClient()
      .updatePreferences({ ambientBackgroundMode })
      .catch(() => {});
  },

  setTimelineDisplayMode: (timelineDisplayMode) => {
    if (!isTimelineDisplayMode(timelineDisplayMode) || get().timelineDisplayMode === timelineDisplayMode) return;
    set({ timelineDisplayMode });
    persistTimelinePreferences(get());
  },

  setTimelineRecentCount: (timelineRecentCount) => {
    if (!isTimelineRecentCount(timelineRecentCount) || get().timelineRecentCount === timelineRecentCount) return;
    set({ timelineRecentCount });
    persistTimelinePreferences(get());
  },

  setChatContentMaxWidthPx: (widthPx) => {
    if (widthPx === null || !Number.isFinite(widthPx)) {
      set({ chatContentMaxWidthPx: null, chatContentWidthDraftPx: null });
      void getVerdorClient()
        .updatePreferences({ chatContentMaxWidthPx: null })
        .catch(() => {});
      return;
    }
    const chatContentMaxWidthPx = Math.round(
      clamp(widthPx, CHAT_CONTENT_WIDTH_MIN, CHAT_CONTENT_WIDTH_MAX),
    );
    set({ chatContentMaxWidthPx, chatContentWidthDraftPx: null });
    void getVerdorClient()
      .updatePreferences({ chatContentMaxWidthPx })
      .catch(() => {});
  },

  resetChatContentMaxWidthPx: () => {
    get().setChatContentMaxWidthPx(null);
  },

  setChatContentWidthDraftPx: (widthPx) => {
    if (widthPx === null || !Number.isFinite(widthPx)) {
      if (get().chatContentWidthDraftPx !== null) {
        set({ chatContentWidthDraftPx: null });
      }
      return;
    }
    set({ chatContentWidthDraftPx: Math.round(widthPx) });
  },

  setPluginDetailContentMaxWidthPx: (widthPx) => {
    if (widthPx === null || !Number.isFinite(widthPx)) {
      set({ pluginDetailContentMaxWidthPx: null, pluginDetailContentWidthDraftPx: null });
      void getVerdorClient()
        .updatePreferences({ pluginDetailContentMaxWidthPx: null })
        .catch(() => {});
      return;
    }
    const pluginDetailContentMaxWidthPx = Math.round(
      clamp(widthPx, PLUGIN_DETAIL_CONTENT_WIDTH_MIN, PLUGIN_DETAIL_CONTENT_WIDTH_MAX),
    );
    set({ pluginDetailContentMaxWidthPx, pluginDetailContentWidthDraftPx: null });
    void getVerdorClient()
      .updatePreferences({ pluginDetailContentMaxWidthPx })
      .catch(() => {});
  },

  resetPluginDetailContentMaxWidthPx: () => {
    get().setPluginDetailContentMaxWidthPx(null);
  },

  setPluginDetailContentWidthDraftPx: (widthPx) => {
    if (widthPx === null || !Number.isFinite(widthPx)) {
      if (get().pluginDetailContentWidthDraftPx !== null) {
        set({ pluginDetailContentWidthDraftPx: null });
      }
      return;
    }
    set({ pluginDetailContentWidthDraftPx: Math.round(widthPx) });
  },

  setPluginRailWidthPx: (widthPx, options) => {
    if (!Number.isFinite(widthPx)) return;
    const pluginRailWidthPx = Math.round(
      clamp(widthPx, PLUGIN_RAIL_WIDTH_MIN, PLUGIN_RAIL_WIDTH_MAX),
    );
    set({ pluginRailWidthPx });
    if (options?.persist !== false) {
      void getVerdorClient()
        .updatePreferences({ pluginRailWidthPx })
        .catch(() => {});
    }
  },

  resetPluginRailWidthPx: () => {
    get().setPluginRailWidthPx(PLUGIN_RAIL_WIDTH_DEFAULT, { persist: true });
  },

  setMarketDetailWidthPx: (widthPx) => {
    if (!Number.isFinite(widthPx)) return;
    const marketDetailWidthPx = Math.round(
      clamp(widthPx, MARKET_DETAIL_WIDTH_MIN, MARKET_DETAIL_WIDTH_MAX),
    );
    set({ marketDetailWidthPx });
    void getVerdorClient()
      .updatePreferences({ marketDetailWidthPx })
      .catch(() => {});
  },

  setFontPreference: (domain, value) => {
    const sanitized = sanitizeFontPreferenceValue(domain, value);
    if (sanitized === undefined) return;
    const prevPrefs = get().fontPreferences;
    const nextPrefs =
      domain === 'prose'
        ? { ...prevPrefs, prose: sanitized }
        : domain === 'ui'
          ? { ...prevPrefs, ui: sanitized as typeof prevPrefs.ui }
          : { ...prevPrefs, code: sanitized as typeof prevPrefs.code };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ fonts: nextPrefs })
      .catch(() => {});
  },

  setUiFontSizePx: (px) => {
    if (!Number.isFinite(px)) return;
    const uiFontSizePx = clampFontSizePx(px, UI_FONT_SIZE_MIN, UI_FONT_SIZE_MAX);
    const nextPrefs = { ...get().fontPreferences, uiFontSizePx };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ fonts: nextPrefs })
      .catch(() => {});
  },

  setProseFontSizePx: (px) => {
    if (!Number.isFinite(px)) return;
    const proseFontSizePx = clampFontSizePx(px, PROSE_FONT_SIZE_MIN, PROSE_FONT_SIZE_MAX);
    const markdownScale = pxToMarkdownScale(proseFontSizePx);
    const nextPrefs = { ...get().fontPreferences, proseFontSizePx };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ markdownScale, fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ markdownScale, fonts: nextPrefs })
      .catch(() => {});
  },

  setCodeFontSizePx: (px) => {
    if (!Number.isFinite(px)) return;
    const codeFontSizePx = clampFontSizePx(px, CODE_FONT_SIZE_MIN, CODE_FONT_SIZE_MAX);
    const codeScale = pxToCodeScale(codeFontSizePx);
    const nextPrefs = { ...get().fontPreferences, codeFontSizePx, codeScale };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ fonts: nextPrefs })
      .catch(() => {});
  },

  resetFontSizes: () => {
    const nextPrefs = {
      ...get().fontPreferences,
      uiFontSizePx: UI_FONT_SIZE_DEFAULT,
      proseFontSizePx: PROSE_FONT_SIZE_DEFAULT,
      codeFontSizePx: CODE_FONT_SIZE_DEFAULT,
      codeScale: 'md' as const,
    };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ markdownScale: INITIAL_MARKDOWN_SCALE, fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ markdownScale: INITIAL_MARKDOWN_SCALE, fonts: nextPrefs })
      .catch(() => {});
  },

  setCodeFontScale: (codeScale) => {
    if (!VALID_CODE_FONT_SCALES.has(codeScale)) return;
    const codeFontSizePx = codeScaleToPx(codeScale);
    const nextPrefs = { ...get().fontPreferences, codeScale, codeFontSizePx };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ fonts: nextPrefs })
      .catch(() => {});
  },

  setCodeLigatures: (codeLigatures) => {
    const nextPrefs = { ...get().fontPreferences, codeLigatures: Boolean(codeLigatures) };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({ fontPreferences: nextPrefs, resolvedFonts });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ fonts: nextPrefs })
      .catch(() => {});
  },

  bumpCodeFontRevision: () => {
    const prev = get().resolvedFonts;
    if (!prev.usesBundledCodeFont) return;
    set({
      resolvedFonts: Object.freeze({
        ...prev,
        codeRevision: prev.codeRevision + 1,
      }),
    });
  },

  resetFontPreferences: () => {
    const nextPrefs = { ...INITIAL_FONT_PREFERENCES };
    const resolvedFonts = resolveFontState(nextPrefs, get().resolvedFonts);
    set({
      markdownScale: INITIAL_MARKDOWN_SCALE,
      fontPreferences: nextPrefs,
      resolvedFonts,
    });
    syncDocumentFonts(resolvedFonts);
    void getVerdorClient()
      .updatePreferences({ markdownScale: INITIAL_MARKDOWN_SCALE, fonts: nextPrefs })
      .catch(() => {});
  },

  setOnboardingCompleted: (onboardingCompleted) => {
    set({ onboardingCompleted });
    void getVerdorClient()
      .updatePreferences({ onboardingCompleted })
      .catch(() => {});
  },

  setLocalLaunchMode: (localLaunchMode) => {
    set({ localLaunchMode });
    void getVerdorClient()
      .updatePreferences({ localLaunchMode, lastMode: localLaunchMode })
      .catch(() => {});
  },

  updateNotificationPreferences: (patch) => {
    const next = sanitizeNotificationPreferences(patch, get().notifications);
    set({ notifications: next });
    void getVerdorClient()
      .updatePreferences({ notifications: next })
      .catch(() => {});
  },

  setSidebarOpen: (sidebarOpen) => {
    set((prev) => ({
      sidebarOpen,
      sidebarPeekOpen: sidebarOpen ? false : prev.sidebarPeekOpen,
    }));
    void getVerdorClient()
      .updatePreferences({ sidebarOpen })
      .catch(() => {});
  },

  toggleSidebar: () => {
    get().setSidebarOpen(!get().sidebarOpen);
  },

  setSidebarWidth: (width) => {
    const sidebarWidth = clamp(width, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX);
    if (get().sidebarWidth === sidebarWidth) return;
    set({ sidebarWidth });
    if (get().sidebarDragging) {
      sidebarWidthDirtyDuringDrag = true;
      return;
    }
    sidebarWidthDirtyDuringDrag = false;
    void getVerdorClient()
      .updatePreferences({ sidebarWidth })
      .catch(() => {});
  },

  setSidebarPeekOpen: (sidebarPeekOpen) => {
    set({ sidebarPeekOpen });
  },

  setSidebarQuery: (sidebarQuery) => {
    set({ sidebarQuery });
  },

  setSidebarViewMode: (sidebarViewMode) => {
    set({ sidebarViewMode });
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem('verdor.sidebarViewMode', sidebarViewMode);
      } catch {
        // 忽略隐私浏览或受限存储写入失败
      }
    }
  },

  setGitChangesViewMode: (gitChangesViewMode) => {
    set({ gitChangesViewMode });
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem('verdor.gitChangesViewMode', gitChangesViewMode);
      } catch {
        // 忽略隐私浏览或受限存储写入失败
      }
    }
  },

  setSidebarWorkspaceGroupLimit: (limit) => {
    const sidebarWorkspaceGroupLimit = normalizeSidebarGroupLimit(limit);
    if (get().sidebarWorkspaceGroupLimit === sidebarWorkspaceGroupLimit) return;
    set({ sidebarWorkspaceGroupLimit });
    void getVerdorClient()
      .updatePreferences({ sidebarWorkspaceGroupLimit })
      .catch(() => {});
  },

  setSidebarWorkspaceOrder: (order) => {
    const sidebarWorkspaceOrder = normalizeSidebarWorkspaceOrder(order);
    const prev = get().sidebarWorkspaceOrder;
    if (
      prev.length === sidebarWorkspaceOrder.length &&
      prev.every((item, idx) => item === sidebarWorkspaceOrder[idx])
    ) {
      return;
    }
    set({ sidebarWorkspaceOrder });
    void getVerdorClient()
      .updatePreferences({ sidebarWorkspaceOrder })
      .catch(() => {});
  },

  setSidebarKindFilter: (sidebarKindFilter) => {
    set((prev) => ({
      sidebarKindFilter,
      sidebarRepoFilter: sidebarKindFilter === 'free' ? null : prev.sidebarRepoFilter,
    }));
  },

  setSidebarRepoFilter: (sidebarRepoFilter) => {
    set((prev) => ({
      sidebarRepoFilter,
      sidebarKindFilter: sidebarRepoFilter ? 'project' : prev.sidebarKindFilter,
    }));
  },

  togglePinSession: (sessionId, nodeId) => {
    const id = sessionId.trim();
    if (!id) return;
    const parsed = parseScopedSessionKey(id);
    const bareSessionId = parsed.sessionId;
    const effectiveNodeId = parsed.nodeId ?? resolveScopedPreferenceNodeId(nodeId);
    const scopedKey = makeScopedSessionKey(effectiveNodeId, bareSessionId);

    const current = get().pinnedSessionIds;
    const currentlyPinned = isSessionPinned(current, effectiveNodeId, bareSessionId);
    const nextPinned = !currentlyPinned;
    const cleaned = current.filter((item) => item !== scopedKey && item !== bareSessionId);
    const pinnedSessionIds = nextPinned ? [scopedKey, ...cleaned] : cleaned;
    set({ pinnedSessionIds });
    const client = getVerdorClient();
    void client.updatePreferences({ pinnedSessionIds }).catch(() => {});
    const scopedClient = getScopedPreferenceClient(effectiveNodeId);
    if (
      typeof scopedClient.updateSessionMetadata === 'function' &&
      !isSessionRecentlyDeleted(bareSessionId)
    ) {
      void scopedClient
        .updateSessionMetadata({ sessionId: bareSessionId, pinned: nextPinned })
        .catch(() => {});
    }
  },

  setPinnedSessionIds: (rawIds) => {
    const seen = new Set<string>();
    const pinnedSessionIds: string[] = [];
    for (const raw of rawIds) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      pinnedSessionIds.push(trimmed);
    }
    const prev = get().pinnedSessionIds;
    if (
      prev.length === pinnedSessionIds.length &&
      prev.every((item, idx) => item === pinnedSessionIds[idx])
    ) {
      return;
    }
    set({ pinnedSessionIds });
    void getVerdorClient().updatePreferences({ pinnedSessionIds }).catch(() => {});
  },

  setLocalSessionAlias: (sessionId, alias, nodeId) => {
    const id = sessionId.trim();
    if (!id) return;
    const parsed = parseScopedSessionKey(id);
    const bareSessionId = parsed.sessionId;
    const effectiveNodeId = parsed.nodeId ?? resolveScopedPreferenceNodeId(nodeId);
    const scopedKey = makeScopedSessionKey(effectiveNodeId, bareSessionId);

    const trimmed = alias.trim().slice(0, 160);
    const nextAliases = { ...get().localSessionAliases };
    if (scopedKey !== bareSessionId) {
      delete nextAliases[bareSessionId];
    }
    if (trimmed) {
      nextAliases[scopedKey] = trimmed;
    } else {
      delete nextAliases[scopedKey];
    }
    set({ localSessionAliases: nextAliases });
    void getVerdorClient()
      .updatePreferences({ localSessionAliases: nextAliases })
      .catch(() => {});
  },

  markSessionRead: (sessionId, seq, nodeId, options) => {
    if (!sessionId || !Number.isFinite(seq)) return;
    const parsed = parseScopedSessionKey(sessionId);
    const bareSessionId = parsed.sessionId;
    const effectiveNodeId = parsed.nodeId ?? resolveScopedPreferenceNodeId(nodeId);
    const scopedKey = makeScopedSessionKey(effectiveNodeId, bareSessionId);

    const normalized = Math.floor(seq);
    const prevSeq = getSessionReadSeq(get().sessionReadSeq, effectiveNodeId, bareSessionId);
    if (normalized <= prevSeq && scopedKey in get().sessionReadSeq) {
      if (options?.immediate) {
        flushSessionReadPersistence(get);
      }
      return;
    }
    const nextSeq = Math.max(normalized, prevSeq);
    const nextMap = { ...get().sessionReadSeq };
    delete nextMap[scopedKey];
    nextMap[scopedKey] = nextSeq;
    set({ sessionReadSeq: capSessionReadSeqMap(nextMap) });
    queueSessionReadPersistence(
      scopedKey,
      bareSessionId,
      effectiveNodeId,
      nextSeq,
      get,
      Boolean(options?.immediate),
    );
  },

  flushPendingSessionReadSync: () => {
    flushSessionReadPersistence(get);
  },

  removeSessionReadSeq: (sessionId, nodeId) => {
    const raw = (sessionId ?? '').trim();
    if (!raw) return;
    const parsed = parseScopedSessionKey(raw);
    const bareSessionId = parsed.sessionId;
    if (!bareSessionId) return;
    const effectiveNodeId = parsed.nodeId ?? resolveScopedPreferenceNodeId(nodeId);
    const scopedKey = makeScopedSessionKey(effectiveNodeId, bareSessionId);
    pendingReadSeqBySession.delete(scopedKey);
    if (scopedKey !== bareSessionId && effectiveNodeId === null) {
      pendingReadSeqBySession.delete(bareSessionId);
    }

    const current = get().sessionReadSeq;
    const hasScoped = Object.prototype.hasOwnProperty.call(current, scopedKey);
    const hasBare =
      effectiveNodeId === null && Object.prototype.hasOwnProperty.call(current, bareSessionId);
    if (!hasScoped && !hasBare) return;

    const nextMap = { ...current };
    if (hasScoped) delete nextMap[scopedKey];
    if (hasBare) delete nextMap[bareSessionId];
    set({ sessionReadSeq: nextMap });
    pendingPreferencesReadSeqDirty = true;
    scheduleSessionReadFlush(get);
  },

  pruneSessionReadSeq: (validSessionIds, nodeId) => {
    if (validSessionIds.size === 0) return;
    const current = get().sessionReadSeq;
    const keys = Object.keys(current);
    if (keys.length === 0) return;
    const effectiveNodeId = resolveScopedPreferenceNodeId(nodeId);
    let removed = false;
    const nextMap: Record<string, number> = {};
    for (const key of keys) {
      const parsed = parseScopedSessionKey(key);
      // 严格按节点隔离裁剪：仅裁剪归属当前节点的键，绝不触碰其他在线或离线设备的 sessionReadSeq 条目。
      const belongsToTargetNode =
        effectiveNodeId !== null ? parsed.nodeId === effectiveNodeId : parsed.nodeId === null;
      if (
        !belongsToTargetNode ||
        validSessionIds.has(parsed.sessionId) ||
        validSessionIds.has(key) ||
        pendingReadSeqBySession.has(key)
      ) {
        nextMap[key] = current[key]!;
      } else {
        removed = true;
      }
    }
    if (!removed) return;
    set({ sessionReadSeq: nextMap });
    pendingPreferencesReadSeqDirty = true;
    scheduleSessionReadFlush(get);
  },

  markSessionsReadBatch: (entries) => {
    if (!entries.length) return;
    const current = get().sessionReadSeq;
    let changed = false;
    const nextMap = { ...current };
    const changedItems: Array<{ sessionId: string; seq: number; nodeId: string | null }> = [];
    for (const item of entries) {
      if (!item.sessionId || !Number.isFinite(item.seq)) continue;
      const parsed = parseScopedSessionKey(item.sessionId);
      const bareSessionId = parsed.sessionId;
      const effectiveNodeId = parsed.nodeId ?? resolveScopedPreferenceNodeId(item.nodeId);
      const scopedKey = makeScopedSessionKey(effectiveNodeId, bareSessionId);
      const normalized = Math.floor(item.seq);
      const prevSeq = getSessionReadSeq(nextMap, effectiveNodeId, bareSessionId);
      if (normalized > prevSeq || !(scopedKey in nextMap)) {
        const nextSeq = Math.max(normalized, prevSeq);
        delete nextMap[scopedKey];
        nextMap[scopedKey] = nextSeq;
        const prevQueued = pendingReadSeqBySession.get(scopedKey);
        if (prevQueued && prevQueued.seq <= nextSeq) {
          pendingReadSeqBySession.delete(scopedKey);
        }
        if (normalized > prevSeq) {
          changedItems.push({ sessionId: bareSessionId, seq: normalized, nodeId: effectiveNodeId });
        }
        changed = true;
      }
    }
    if (!changed) return;
    const boundedMap = capSessionReadSeqMap(nextMap);
    set({ sessionReadSeq: boundedMap });
    const client = getVerdorClient();
    if (typeof client.updatePreferences === 'function') {
      void Promise.resolve(client.updatePreferences({ sessionReadSeq: boundedMap })).catch(() => {});
    }
    for (const item of changedItems) {
      if (isSessionRecentlyDeleted(item.sessionId)) continue;
      const scopedClient = getScopedPreferenceClient(item.nodeId);
      if (typeof scopedClient.updateSessionMetadata === 'function') {
        void Promise.resolve(
          scopedClient.updateSessionMetadata({ sessionId: item.sessionId, lastReadSeq: item.seq }),
        ).catch(() => {});
      }
    }
  },

  mergeRemoteReadSeqs: (entries) => {
    if (!entries.length) return;
    const current = get().sessionReadSeq;
    let changed = false;
    const nextMap = { ...current };
    for (const item of entries) {
      if (!item.sessionId || !Number.isFinite(item.seq)) continue;
      const parsed = parseScopedSessionKey(item.sessionId);
      const bareSessionId = parsed.sessionId;
      const effectiveNodeId = parsed.nodeId ?? resolveScopedPreferenceNodeId(item.nodeId);
      const scopedKey = makeScopedSessionKey(effectiveNodeId, bareSessionId);
      const normalized = Math.floor(item.seq);
      const prevQueued = pendingReadSeqBySession.get(scopedKey);
      if (prevQueued && prevQueued.seq <= normalized) {
        pendingReadSeqBySession.delete(scopedKey);
      }
      const prevSeq = getSessionReadSeq(nextMap, effectiveNodeId, bareSessionId);
      if (normalized > prevSeq) {
        delete nextMap[scopedKey];
        nextMap[scopedKey] = normalized;
        changed = true;
      }
    }
    if (changed) {
      set({ sessionReadSeq: capSessionReadSeqMap(nextMap) });
      pendingPreferencesReadSeqDirty = true;
      scheduleSessionReadFlush(get);
    }
  },

  openEditSessionModal: (sessionId, focusCreateTag = false) => {
    const id = sessionId.trim();
    if (!id) return;
    set({
      editSessionModalId: id,
      editSessionModalFocusCreateTag: Boolean(focusCreateTag),
    });
  },

  closeEditSessionModal: () => {
    set({
      editSessionModalId: null,
      editSessionModalFocusCreateTag: false,
    });
  },

  setCommandPaletteOpen: (commandPaletteOpen) => {
    set({ commandPaletteOpen });
  },

  toggleCommandPalette: () => {
    set((prev) => ({ commandPaletteOpen: !prev.commandPaletteOpen }));
  },

  setDiagnosticsModalOpen: (diagnosticsModalOpen) => {
    set({ diagnosticsModalOpen });
  },

  setExportLogsModalOpen: (exportLogsModalOpen) => {
    set({ exportLogsModalOpen });
  },

  openSettingsModal: (section, focusRowId) => {
    set((prev) => {
      const normalized = normalizeSettingsSectionId(section, focusRowId);
      const nextSection = normalized ?? prev.settingsActiveSection;
      const inferredTab = inferExtensionsTabFromFocusRow(focusRowId);
      return {
        settingsModalOpen: true,
        settingsActiveSection: nextSection,
        settingsFocusRowId: focusRowId ?? null,
        settingsExtensionsTab: inferredTab ?? prev.settingsExtensionsTab,
      };
    });
  },

  setSettingsSection: (section) => {
    const normalized = normalizeSettingsSectionId(section);
    if (!normalized) return;
    set({
      settingsActiveSection: normalized,
      settingsFocusRowId: null,
    });
  },

  setSettingsExtensionsTab: (tab) => {
    if (!VALID_EXTENSIONS_TABS.has(tab)) return;
    set({
      settingsExtensionsTab: tab,
    });
  },

  closeSettingsModal: () => {
    set({
      settingsModalOpen: false,
      settingsFocusRowId: null,
    });
  },

  setCustomKeybinding: (id, combo) => {
    const trimmed = combo.trim();
    if (!id || !trimmed) return;
    set((prev) => {
      const next = { ...prev.customKeybindings, [id]: trimmed };
      savePersistedCustomKeybindings(next);
      return { customKeybindings: next };
    });
    // 将任务管理器自定义快捷键同步镜像至主进程偏好以重建原生菜单加速键，防硬编码快捷键劫持（design/0101 P1-4）
    if (id === OPEN_TASK_MANAGER_SHORTCUT_ID) {
      void getVerdorClient()
        .updatePreferences({ taskManagerShortcut: trimmed })
        .catch(() => {});
    }
  },

  resetCustomKeybinding: (id) => {
    set((prev) => {
      if (!(id in prev.customKeybindings)) return prev;
      const next = { ...prev.customKeybindings };
      delete next[id];
      savePersistedCustomKeybindings(next);
      return { customKeybindings: next };
    });
    if (id === OPEN_TASK_MANAGER_SHORTCUT_ID) {
      void getVerdorClient()
        .updatePreferences({ taskManagerShortcut: DEFAULT_OPEN_TASK_MANAGER_COMBO })
        .catch(() => {});
    }
  },

  resetAllCustomKeybindings: () => {
    savePersistedCustomKeybindings({});
    set({ customKeybindings: {} });
    void getVerdorClient()
      .updatePreferences({ taskManagerShortcut: DEFAULT_OPEN_TASK_MANAGER_COMBO })
      .catch(() => {});
  },

  adjustPopoverOpenCount: (delta) => {
    set((prev) => ({
      popoverOpenCount: Math.max(0, prev.popoverOpenCount + delta),
    }));
  },

  setPopoverOpen: (open) => {
    set((prev) => ({
      popoverOpenCount: open
        ? prev.popoverOpenCount + 1
        : Math.max(0, prev.popoverOpenCount - 1),
    }));
  },

  adjustModalOpenCount: (delta) => {
    set((prev) => ({
      modalOpenCount: Math.max(0, prev.modalOpenCount + delta),
    }));
  },

  setModalOpen: (open) => {
    set((prev) => ({
      modalOpenCount: open ? prev.modalOpenCount + 1 : Math.max(0, prev.modalOpenCount - 1),
    }));
  },

  setSidebarDragging: (sidebarDragging) => {
    const wasDragging = get().sidebarDragging;
    if (wasDragging === sidebarDragging) return;
    set({ sidebarDragging });
    if (wasDragging && !sidebarDragging && sidebarWidthDirtyDuringDrag) {
      sidebarWidthDirtyDuringDrag = false;
      const sidebarWidth = get().sidebarWidth;
      void getVerdorClient()
        .updatePreferences({ sidebarWidth })
        .catch(() => {});
    }
  },

  setRightDragging: (rightDragging) => {
    const wasDragging = get().rightDragging;
    if (wasDragging === rightDragging) return;
    set({ rightDragging });
    if (wasDragging && !rightDragging) {
      flushRightDragPersistence(get());
    }
  },

  setHoverCardOpen: (open) => {
    set((prev) => {
      const nextCount = open
        ? prev.hoverCardOpenCount + 1
        : Math.max(0, prev.hoverCardOpenCount - 1);
      return {
        hoverCardOpenCount: nextCount,
        hoverCardOpen: nextCount > 0,
      };
    });
  },

  setWindowVisible: (isWindowVisible) => {
    if (get().isWindowVisible === isWindowVisible) return;
    if (!isWindowVisible) {
      flushSessionReadPersistence(get);
    }
    set({ isWindowVisible });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
      colorPalette: get().colorPalette,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible,
    });
  },

  setWindowFullscreen: (isWindowFullscreen) => {
    if (get().isWindowFullscreen === isWindowFullscreen) return;
    set({ isWindowFullscreen });
  },

  setWindowMaximized: (isWindowMaximized) => {
    if (get().isWindowMaximized === isWindowMaximized) return;
    set({ isWindowMaximized });
  },

  syncSystemMediaQueries: () => {
    const { theme, colorPalette, motionMode, isWindowVisible } = get();
    const resolvedTheme = resolveTheme(theme);
    const resolvedMotionMode = resolveMotionMode(motionMode);
    set({ resolvedTheme, resolvedMotionMode });
    syncDocumentThemeAndMotion({ resolvedTheme, colorPalette, resolvedMotionMode, isWindowVisible });
  },

  pushToast: (
    messageOrOptions: string | PushToastOptions,
    level: UiToastLevel = 'info',
    action?: UiToastAction,
  ) => {
    const normalized: PushToastOptions =
      typeof messageOrOptions === 'string'
        ? {
            message: messageOrOptions,
            level,
            ...(action ? { action } : {}),
          }
        : messageOrOptions;
    const resolvedLevel: UiToastLevel = normalized.level ?? 'info';
    const resolvedDurationMs =
      normalized.durationMs !== undefined
        ? normalized.durationMs
        : resolveDefaultToastDurationMs(resolvedLevel, Boolean(normalized.action));
    const dedupeKey = normalized.dedupeKey?.trim() || undefined;
    const now = Date.now();
    let returnedId = '';

    set((prev) => {
      if (dedupeKey) {
        const existingIndex = prev.toasts.findIndex((t) => t.dedupeKey === dedupeKey);
        if (existingIndex >= 0) {
          const existing = prev.toasts[existingIndex]!;
          returnedId = existing.id;
          // 命中同 dedupeKey 时仅保留 id / createdUnixMs / repeatCount 累加，其余展示与错误字段完全按新入参覆写防旧字段污染
          const updated: UiToast = {
            id: existing.id,
            level: resolvedLevel,
            message: normalized.message,
            ...(normalized.description !== undefined
              ? { description: normalized.description }
              : {}),
            ...(normalized.action !== undefined ? { action: normalized.action } : {}),
            ...(normalized.onUserDismiss !== undefined
              ? { onUserDismiss: normalized.onUserDismiss }
              : {}),
            ...(normalized.errorDetail !== undefined
              ? { errorDetail: normalized.errorDetail }
              : {}),
            ...(normalized.errorReason !== undefined
              ? { errorReason: normalized.errorReason }
              : {}),
            ...(normalized.errorMetadata !== undefined
              ? { errorMetadata: normalized.errorMetadata }
              : {}),
            durationMs: resolvedDurationMs,
            dedupeKey,
            repeatCount: existing.repeatCount + 1,
            createdUnixMs: existing.createdUnixMs,
            updatedUnixMs: Math.max(now, existing.updatedUnixMs + 1),
          };
          const others = prev.toasts.filter((_, idx) => idx !== existingIndex);
          return {
            toasts: [...others, updated].slice(-MAX_TOAST_QUEUE_LENGTH),
          };
        }
      }

      const id = `toast-${now}-${Math.random().toString(36).slice(2, 7)}`;
      returnedId = id;
      const nextToast: UiToast = {
        id,
        level: resolvedLevel,
        message: normalized.message,
        ...(normalized.description !== undefined ? { description: normalized.description } : {}),
        ...(normalized.action !== undefined ? { action: normalized.action } : {}),
        ...(normalized.onUserDismiss !== undefined
          ? { onUserDismiss: normalized.onUserDismiss }
          : {}),
        ...(normalized.errorDetail !== undefined ? { errorDetail: normalized.errorDetail } : {}),
        ...(normalized.errorReason !== undefined ? { errorReason: normalized.errorReason } : {}),
        ...(normalized.errorMetadata !== undefined
          ? { errorMetadata: normalized.errorMetadata }
          : {}),
        durationMs: resolvedDurationMs,
        ...(dedupeKey ? { dedupeKey } : {}),
        repeatCount: 1,
        createdUnixMs: now,
        updatedUnixMs: now,
      };
      return {
        toasts: [...prev.toasts, nextToast].slice(-MAX_TOAST_QUEUE_LENGTH),
      };
    });

    return returnedId;
  },

  updateToast: (id: string, patch: UpdateToastPatch) => {
    const now = Date.now();
    set((prev) => {
      const idx = prev.toasts.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const current = prev.toasts[idx]!;
      const nextLevel = patch.level ?? current.level;
      const nextAction = 'action' in patch ? patch.action : current.action;

      let nextDurationMs: number | undefined;
      if ('durationMs' in patch) {
        nextDurationMs =
          patch.durationMs !== undefined
            ? patch.durationMs
            : resolveDefaultToastDurationMs(nextLevel, Boolean(nextAction));
      } else if (nextLevel === 'loading') {
        nextDurationMs = 0;
      } else {
        const prevDefaultDuration = resolveDefaultToastDurationMs(
          current.level,
          Boolean(current.action),
        );
        const wasUsingDefault =
          current.durationMs === undefined || current.durationMs === prevDefaultDuration;
        const leftLoadingSticky =
          current.level === 'loading' && (current.durationMs ?? 0) <= 0;
        if (wasUsingDefault || leftLoadingSticky) {
          nextDurationMs = resolveDefaultToastDurationMs(nextLevel, Boolean(nextAction));
        } else {
          nextDurationMs = current.durationMs;
        }
      }

      const updated: UiToast = {
        ...current,
        level: nextLevel,
        message: patch.message ?? current.message,
        durationMs: nextDurationMs,
        updatedUnixMs: Math.max(now, current.updatedUnixMs + 1),
      };

      if ('description' in patch) {
        if (patch.description === undefined) {
          delete (updated as { description?: string }).description;
        } else {
          (updated as { description?: string }).description = patch.description;
        }
      }
      if ('action' in patch) {
        if (patch.action === undefined) {
          delete (updated as { action?: UiToastAction }).action;
        } else {
          (updated as { action?: UiToastAction }).action = patch.action;
        }
      }
      if ('onUserDismiss' in patch) {
        if (patch.onUserDismiss === undefined) {
          delete (updated as { onUserDismiss?: () => void }).onUserDismiss;
        } else {
          (updated as { onUserDismiss?: () => void }).onUserDismiss = patch.onUserDismiss;
        }
      }
      if ('errorDetail' in patch) {
        if (patch.errorDetail === undefined) {
          delete (updated as { errorDetail?: string }).errorDetail;
        } else {
          (updated as { errorDetail?: string }).errorDetail = patch.errorDetail;
        }
      }
      if ('errorReason' in patch) {
        if (patch.errorReason === undefined) {
          delete (updated as { errorReason?: string | null }).errorReason;
        } else {
          (updated as { errorReason?: string | null }).errorReason = patch.errorReason;
        }
      }
      if ('errorMetadata' in patch) {
        if (patch.errorMetadata === undefined) {
          delete (updated as { errorMetadata?: Readonly<Record<string, string>> | null })
            .errorMetadata;
        } else {
          (updated as { errorMetadata?: Readonly<Record<string, string>> | null }).errorMetadata =
            patch.errorMetadata;
        }
      }

      const nextToasts = [...prev.toasts];
      nextToasts[idx] = updated;
      return { toasts: nextToasts };
    });
  },

  dismissToast: (id) => {
    set((prev) => {
      if (!prev.toasts.some((t) => t.id === id)) return prev;
      return {
        toasts: prev.toasts.filter((t) => t.id !== id),
      };
    });
  },

  dismissAllToasts: () => {
    set((prev) => (prev.toasts.length === 0 ? prev : { toasts: [] }));
  },
  };
};

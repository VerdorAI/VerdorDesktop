/**
 * `[Renderer]` 偏好水合、主题动效、左侧边栏、全局遮挡与系统状态动作切片。
 */

import type { StateCreator } from 'zustand';
import { getVerdorClient } from '@/platform/runtime';
import {
  INITIAL_CODE_WRAP,
  INITIAL_LOCAL_LAUNCH_MODE,
  INITIAL_MARKDOWN_PRESET,
  INITIAL_MARKDOWN_SCALE,
  INITIAL_MARKDOWN_STREAMING_STYLE,
  INITIAL_WEB_PREVIEW_ENABLED,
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
import type { MotionMode, RightPaneState, ThemeMode, UiStoreState } from './types';

// ==============================
// 内部切片类型与构造工厂
// ==============================

// 偏好、侧栏、全局遮挡及系统动作集合。
type PreferencesSidebarActions = Pick<
  UiStoreState,
  | 'hydrateFromPreferences'
  | 'setTheme'
  | 'setMotionMode'
  | 'setCodeWrap'
  | 'toggleCodeWrap'
  | 'setWebPreviewEnabled'
  | 'setWebLinkPreviewEnabled'
  | 'setMarkdownPreset'
  | 'setMarkdownScale'
  | 'setMarkdownStreamingStyle'
  | 'setOnboardingCompleted'
  | 'setLocalLaunchMode'
  | 'setSidebarOpen'
  | 'toggleSidebar'
  | 'setSidebarWidth'
  | 'setSidebarPeekOpen'
  | 'setSidebarQuery'
  | 'togglePinSession'
  | 'setLocalSessionAlias'
  | 'markSessionRead'
  | 'setCommandPaletteOpen'
  | 'toggleCommandPalette'
  | 'setDiagnosticsModalOpen'
  | 'adjustPopoverOpenCount'
  | 'setPopoverOpen'
  | 'adjustModalOpenCount'
  | 'setModalOpen'
  | 'setRightDragging'
  | 'setHoverCardOpen'
  | 'setWindowVisible'
  | 'syncSystemMediaQueries'
  | 'pushToast'
  | 'dismissToast'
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
> = (set, get) => ({
  hydrateFromPreferences: async () => {
    try {
      const prefs = await getVerdorClient().getPreferences();
      const theme: ThemeMode = prefs.theme ?? get().theme;
      const motionMode: MotionMode = prefs.motionMode ?? get().motionMode;
      const resolvedTheme = resolveTheme(theme);
      const resolvedMotionMode = resolveMotionMode(motionMode);

      const rightOpen = prefs.rightOpen ?? prefs.inspectorOpen ?? false;
      const rawRightWidth =
        prefs.rightBaseWidth ?? prefs.inspectorWidth ?? RIGHT_BASE_WIDTH_DEFAULT;
      const rightBaseWidth = clamp(rawRightWidth, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
      const defaultPanes = createInitialRightPanes();
      const panes: [RightPaneState, RightPaneState] = prefs.rightPanes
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
      const markdownPreset =
        prefs.markdownPreset === 'crisp' ||
        prefs.markdownPreset === 'editorial' ||
        prefs.markdownPreset === 'compact'
          ? prefs.markdownPreset
          : INITIAL_MARKDOWN_PRESET;
      const markdownScale =
        prefs.markdownScale === 'sm' ||
        prefs.markdownScale === 'md' ||
        prefs.markdownScale === 'lg'
          ? prefs.markdownScale
          : INITIAL_MARKDOWN_SCALE;
      const markdownStreamingStyle =
        prefs.markdownStreamingStyle === 'smooth' || prefs.markdownStreamingStyle === 'instant'
          ? prefs.markdownStreamingStyle
          : INITIAL_MARKDOWN_STREAMING_STYLE;
      const nextState = {
        theme,
        resolvedTheme,
        motionMode,
        resolvedMotionMode,
        codeWrap: prefs.codeWrap ?? INITIAL_CODE_WRAP,
        webPreviewEnabled,
        webLinkPreviewEnabled: webPreviewEnabled,
        markdownPreset,
        markdownScale,
        markdownStreamingStyle,
        onboardingCompleted: Boolean(prefs.onboardingCompleted),
        localLaunchMode,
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
      };

      set(nextState);
      syncDocumentThemeAndMotion({
        resolvedTheme,
        resolvedMotionMode,
        isWindowVisible: get().isWindowVisible,
      });
      return prefs;
    } catch {
      syncDocumentThemeAndMotion({
        resolvedTheme: get().resolvedTheme,
        resolvedMotionMode: get().resolvedMotionMode,
        isWindowVisible: get().isWindowVisible,
      });
      return null;
    }
  },

  setTheme: (theme) => {
    const resolvedTheme = resolveTheme(theme);
    set({ theme, resolvedTheme });
    syncDocumentThemeAndMotion({
      resolvedTheme,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible: get().isWindowVisible,
    });
    void getVerdorClient()
      .updatePreferences({ theme })
      .catch(() => {});
  },

  setMotionMode: (motionMode) => {
    const resolvedMotionMode = resolveMotionMode(motionMode);
    set({ motionMode, resolvedMotionMode });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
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

  setMarkdownPreset: (markdownPreset) => {
    set({ markdownPreset });
    void getVerdorClient()
      .updatePreferences({ markdownPreset })
      .catch(() => {});
  },

  setMarkdownScale: (markdownScale) => {
    set({ markdownScale });
    void getVerdorClient()
      .updatePreferences({ markdownScale })
      .catch(() => {});
  },

  setMarkdownStreamingStyle: (markdownStreamingStyle) => {
    set({ markdownStreamingStyle });
    void getVerdorClient()
      .updatePreferences({ markdownStreamingStyle })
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
    set({ sidebarWidth });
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

  togglePinSession: (sessionId) => {
    const id = sessionId.trim();
    if (!id) return;
    const current = get().pinnedSessionIds;
    const pinnedSessionIds = current.includes(id)
      ? current.filter((item) => item !== id)
      : [id, ...current];
    set({ pinnedSessionIds });
    void getVerdorClient()
      .updatePreferences({ pinnedSessionIds })
      .catch(() => {});
  },

  setLocalSessionAlias: (sessionId, alias) => {
    const id = sessionId.trim();
    if (!id) return;
    const trimmed = alias.trim().slice(0, 160);
    const nextAliases = { ...get().localSessionAliases };
    if (trimmed) {
      nextAliases[id] = trimmed;
    } else {
      delete nextAliases[id];
    }
    set({ localSessionAliases: nextAliases });
    void getVerdorClient()
      .updatePreferences({ localSessionAliases: nextAliases })
      .catch(() => {});
  },

  markSessionRead: (sessionId, seq) => {
    if (!sessionId || !Number.isFinite(seq)) return;
    const prevSeq = get().sessionReadSeq[sessionId] ?? 0;
    if (seq <= prevSeq) return;
    set((prev) => ({
      sessionReadSeq: {
        ...prev.sessionReadSeq,
        [sessionId]: seq,
      },
    }));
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

  setRightDragging: (rightDragging) => {
    set({ rightDragging });
  },

  setHoverCardOpen: (hoverCardOpen) => {
    set({ hoverCardOpen });
  },

  setWindowVisible: (isWindowVisible) => {
    if (get().isWindowVisible === isWindowVisible) return;
    set({ isWindowVisible });
    syncDocumentThemeAndMotion({
      resolvedTheme: get().resolvedTheme,
      resolvedMotionMode: get().resolvedMotionMode,
      isWindowVisible,
    });
  },

  syncSystemMediaQueries: () => {
    const { theme, motionMode, isWindowVisible } = get();
    const resolvedTheme = resolveTheme(theme);
    const resolvedMotionMode = resolveMotionMode(motionMode);
    set({ resolvedTheme, resolvedMotionMode });
    syncDocumentThemeAndMotion({ resolvedTheme, resolvedMotionMode, isWindowVisible });
  },

  pushToast: (message, level = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((prev) => ({
      toasts: [...prev.toasts.slice(-2), { id, level, message, createdUnixMs: Date.now() }],
    }));
    return id;
  },

  dismissToast: (id) => {
    set((prev) => ({
      toasts: prev.toasts.filter((t) => t.id !== id),
    }));
  },
});

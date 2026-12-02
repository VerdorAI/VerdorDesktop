import { create } from 'zustand';
import type { DesktopPreferences } from '@shared/types/index';
import type { RuntimeKind } from '@/platform/capabilities';
import { getZephyrClient, setSimulatedRuntimeOverride } from '@/platform/runtime';

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';
export type MotionMode = 'system' | 'full' | 'reduced' | 'off';
export type ResolvedMotionMode = 'full' | 'reduced' | 'off';

export interface UiToast {
  readonly id: string;
  readonly level: 'info' | 'warning' | 'error';
  readonly message: string;
  readonly createdUnixMs: number;
}

export const SIDEBAR_WIDTH_DEFAULT = 260;
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_MAX = 340;

export const INSPECTOR_WIDTH_DEFAULT = 460;
export const INSPECTOR_WIDTH_MIN = 300;
export const INSPECTOR_WIDTH_MAX = 560;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function querySystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function querySystemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  if (theme === 'dark' || theme === 'light') return theme;
  return querySystemPrefersDark() ? 'dark' : 'light';
}

export function resolveMotionMode(motionMode: MotionMode): ResolvedMotionMode {
  if (motionMode === 'full' || motionMode === 'reduced' || motionMode === 'off') {
    return motionMode;
  }
  return querySystemPrefersReducedMotion() ? 'reduced' : 'full';
}

/**
 * Synchronizes `html.dark`, `html[data-theme]`, `html[data-motion]`, and
 * `html[data-window-visible]` attributes on `document.documentElement`.
 * Safe no-op in non-DOM (Node/Vitest) environments.
 */
export function syncDocumentThemeAndMotion(state: {
  resolvedTheme: ResolvedTheme;
  resolvedMotionMode: ResolvedMotionMode;
  isWindowVisible: boolean;
}): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.classList.toggle('dark', state.resolvedTheme === 'dark');
  root.dataset.theme = state.resolvedTheme;
  root.dataset.motion = state.isWindowVisible ? state.resolvedMotionMode : 'off';
  root.dataset.windowVisible = state.isWindowVisible ? 'true' : 'false';
}

export interface UiStoreState {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  motionMode: MotionMode;
  resolvedMotionMode: ResolvedMotionMode;
  sidebarOpen: boolean;
  sidebarWidth: number;
  inspectorOpen: boolean;
  inspectorWidth: number;
  isWindowVisible: boolean;
  simulatedRuntime: RuntimeKind | null;
  toasts: UiToast[];

  hydrateFromPreferences: () => Promise<DesktopPreferences | null>;
  setTheme: (theme: ThemeMode) => void;
  setMotionMode: (motionMode: MotionMode) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectorWidth: (width: number) => void;
  setWindowVisible: (visible: boolean) => void;
  setSimulatedRuntime: (runtime: RuntimeKind | null) => void;
  syncSystemMediaQueries: () => void;
  pushToast: (message: string, level?: UiToast['level']) => string;
  dismissToast: (id: string) => void;
  reset: () => void;
}

const initialTheme: ThemeMode = 'dark';
const initialMotion: MotionMode = 'system';

export const useUiStore = create<UiStoreState>((set, get) => ({
  theme: initialTheme,
  resolvedTheme: resolveTheme(initialTheme),
  motionMode: initialMotion,
  resolvedMotionMode: resolveMotionMode(initialMotion),
  sidebarOpen: true,
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
  inspectorOpen: false,
  inspectorWidth: INSPECTOR_WIDTH_DEFAULT,
  isWindowVisible: true,
  simulatedRuntime: null,
  toasts: [],

  hydrateFromPreferences: async () => {
    try {
      const prefs = await getZephyrClient().getPreferences();
      const theme: ThemeMode = prefs.theme ?? get().theme;
      const motionMode: MotionMode = prefs.motionMode ?? get().motionMode;
      const resolvedTheme = resolveTheme(theme);
      const resolvedMotionMode = resolveMotionMode(motionMode);

      const nextState = {
        theme,
        resolvedTheme,
        motionMode,
        resolvedMotionMode,
        sidebarOpen: prefs.sidebarOpen ?? true,
        sidebarWidth: clamp(
          prefs.sidebarWidth || SIDEBAR_WIDTH_DEFAULT,
          SIDEBAR_WIDTH_MIN,
          SIDEBAR_WIDTH_MAX,
        ),
        inspectorOpen: prefs.inspectorOpen ?? false,
        inspectorWidth: clamp(
          prefs.inspectorWidth || INSPECTOR_WIDTH_DEFAULT,
          INSPECTOR_WIDTH_MIN,
          INSPECTOR_WIDTH_MAX,
        ),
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
    void getZephyrClient()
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
    void getZephyrClient()
      .updatePreferences({ motionMode })
      .catch(() => {});
  },

  setSidebarOpen: (sidebarOpen) => {
    set({ sidebarOpen });
    void getZephyrClient()
      .updatePreferences({ sidebarOpen })
      .catch(() => {});
  },

  toggleSidebar: () => {
    get().setSidebarOpen(!get().sidebarOpen);
  },

  setSidebarWidth: (width) => {
    const sidebarWidth = clamp(width, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX);
    set({ sidebarWidth });
    void getZephyrClient()
      .updatePreferences({ sidebarWidth })
      .catch(() => {});
  },

  setInspectorOpen: (inspectorOpen) => {
    set({ inspectorOpen });
    void getZephyrClient()
      .updatePreferences({ inspectorOpen })
      .catch(() => {});
  },

  toggleInspector: () => {
    get().setInspectorOpen(!get().inspectorOpen);
  },

  setInspectorWidth: (width) => {
    const inspectorWidth = clamp(width, INSPECTOR_WIDTH_MIN, INSPECTOR_WIDTH_MAX);
    set({ inspectorWidth });
    void getZephyrClient()
      .updatePreferences({ inspectorWidth })
      .catch(() => {});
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

  setSimulatedRuntime: (simulatedRuntime) => {
    setSimulatedRuntimeOverride(simulatedRuntime);
    set({ simulatedRuntime });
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
      toasts: [...prev.toasts.slice(-4), { id, level, message, createdUnixMs: Date.now() }],
    }));
    return id;
  },

  dismissToast: (id) => {
    set((prev) => ({
      toasts: prev.toasts.filter((t) => t.id !== id),
    }));
  },

  reset: () => {
    setSimulatedRuntimeOverride(null);
    const resolvedTheme = resolveTheme(initialTheme);
    const resolvedMotionMode = resolveMotionMode(initialMotion);
    set({
      theme: initialTheme,
      resolvedTheme,
      motionMode: initialMotion,
      resolvedMotionMode,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      inspectorOpen: false,
      inspectorWidth: INSPECTOR_WIDTH_DEFAULT,
      isWindowVisible: true,
      simulatedRuntime: null,
      toasts: [],
    });
    syncDocumentThemeAndMotion({
      resolvedTheme,
      resolvedMotionMode,
      isWindowVisible: true,
    });
  },
}));

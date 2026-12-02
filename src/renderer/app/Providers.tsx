import React, { useEffect } from 'react';
import { getZephyrClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePetStore } from '@/stores/pet.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ErrorBoundary } from './ErrorBoundary';

export interface ProvidersProps {
  children: React.ReactNode;
}

/**
 * Root runtime orchestrator mounted above the Router:
 * - Hydrates UI preferences (theme, motionMode, panel widths) & connection state.
 * - Bridges `getZephyrClient()` push events into domain Zustand stores.
 * - Hooks `visibilitychange` + window `focus`/`blur` for offscreen power-saving (design/0006 §5.4).
 * - Event-driven (zero-polling) synchronization for the 6-state Pet mood machine.
 */
export const Providers: React.FC<ProvidersProps> = ({ children }) => {
  useEffect(() => {
    const client = getZephyrClient();

    // 1. Hydrate preferences, profiles, and initial connection state.
    void useUiStore
      .getState()
      .hydrateFromPreferences()
      .then((prefs) => {
        if (!prefs) return;
        if (prefs.lastWorkspaceRoot) {
          useSessionStore.setState({ draftWorkspaceRoot: prefs.lastWorkspaceRoot });
          useWorkspaceStore.getState().setWorkspaceRoot(prefs.lastWorkspaceRoot);
        }
        if (typeof prefs.terminalOpen === 'boolean') {
          useTerminalStore.setState({ drawerOpen: prefs.terminalOpen });
        }
        if (typeof prefs.terminalHeight === 'number' && prefs.terminalHeight > 0) {
          useTerminalStore.setState({ drawerHeight: prefs.terminalHeight });
        }
        if (prefs.petPlacement) {
          usePetStore.getState().setPlacement(prefs.petPlacement);
        }
      });

    void useConnectionStore
      .getState()
      .loadProfiles()
      .catch(() => {});

    void useConnectionStore
      .getState()
      .hydrateConnectionState()
      .then((state) => {
        if (state.status === 'connected') {
          void useSessionStore.getState().refreshSessions();
          void useTerminalStore.getState().refreshTasks();
          void usePluginStore
            .getState()
            .refreshPlugins(useWorkspaceStore.getState().workspaceRoot);
        }
        usePetStore.getState().syncPetMoodFromAppState();
      });

    // 2. Subscribe to ZephyrClient push streams (works identically in Electron IPC & Web Connect).
    const unsubConnection = client.onConnectionState((state) => {
      useConnectionStore.getState().applyConnectionState(state);
      if (state.status === 'connected') {
        void useSessionStore.getState().refreshSessions();
        void useTerminalStore.getState().refreshTasks();
        void usePluginStore
          .getState()
          .refreshPlugins(useWorkspaceStore.getState().workspaceRoot);
      } else if (state.status === 'disconnected') {
        useSessionStore.getState().reset();
        useWorkspaceStore.getState().reset();
        useTerminalStore.getState().reset();
        usePluginStore.getState().reset();
      }
      usePetStore.getState().syncPetMoodFromAppState();
    });

    const unsubSessionFrame = client.onSessionFrame((frame) => {
      useSessionStore.getState().enqueueSessionFrame(frame);
    });

    const unsubSnapshotRefresh = client.onSessionSnapshotRefresh((payload) => {
      useSessionStore.getState().applySnapshotRefresh(payload);
      usePetStore.getState().syncPetMoodFromAppState();
    });

    const unsubBackgroundFrame = client.onBackgroundFrame((frame) => {
      useTerminalStore.getState().applyBackgroundFrame(frame);
    });

    const unsubNotice = client.onNotice((frame) => {
      useSessionStore.getState().handleNotice(frame);
      usePluginStore.getState().handleNotice(frame);
      if (frame.payload === 'backgroundTask') {
        void useTerminalStore.getState().refreshTasks();
      }
      usePetStore.getState().syncPetMoodFromAppState();
    });

    // 3. Event-driven Pet mood synchronization on store mutations (no polling timers).
    const unsubPetFromConn = useConnectionStore.subscribe(() => {
      usePetStore.getState().syncPetMoodFromAppState();
    });
    const unsubPetFromSession = useSessionStore.subscribe(() => {
      usePetStore.getState().syncPetMoodFromAppState();
    });

    // 4. Offscreen power saving (`blur`/`focus` + `visibilitychange`) & media query listeners.
    const updateVisibility = () => {
      if (typeof document === 'undefined') return;
      const isVisible = document.visibilityState === 'visible';
      useUiStore.getState().setWindowVisible(isVisible);
    };

    const handleBlur = () => {
      useUiStore.getState().setWindowVisible(false);
    };

    const handleFocus = () => {
      const isDocVisible =
        typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      useUiStore.getState().setWindowVisible(isDocVisible);
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', updateVisibility);
      updateVisibility();
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', handleBlur);
      window.addEventListener('focus', handleFocus);
    }

    const darkMedia =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const reducedMotionMedia =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const handleMediaChange = () => {
      useUiStore.getState().syncSystemMediaQueries();
    };
    darkMedia?.addEventListener?.('change', handleMediaChange);
    reducedMotionMedia?.addEventListener?.('change', handleMediaChange);

    return () => {
      unsubConnection();
      unsubSessionFrame();
      unsubSnapshotRefresh();
      unsubBackgroundFrame();
      unsubNotice();
      unsubPetFromConn();
      unsubPetFromSession();

      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', updateVisibility);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', handleBlur);
        window.removeEventListener('focus', handleFocus);
      }
      darkMedia?.removeEventListener?.('change', handleMediaChange);
      reducedMotionMedia?.removeEventListener?.('change', handleMediaChange);
    };
  }, []);

  return <ErrorBoundary>{children}</ErrorBoundary>;
};

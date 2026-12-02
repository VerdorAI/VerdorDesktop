import * as React from 'react';
import { useUiStore } from '@/stores/ui.store';
import { SidebarPanel } from './SidebarPanel';

export interface SidebarHoverPeekProps {
  enabled: boolean;
  onPinSidebar: () => void;
  onNavigateDone?: () => void;
}

const PEEK_ENTER_DELAY_MS = 120;
const PEEK_LEAVE_GRACE_MS = 220;

function useSupportsFineHover(): boolean {
  const [supports, setSupports] = React.useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  });

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setSupports(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => {
      mql.removeEventListener?.('change', update);
    };
  }, []);

  return supports;
}

/**
 * Left-edge Hover Peek floating drawer when the desktop Sidebar is collapsed (`design/0007 §3.1`):
 * - Mounts a 10px transparent hotspot (`w-2.5`) on non-touch fine-pointer desktops only.
 * - 120ms enter debounce before sliding in (`setSidebarPeekOpen(true)`).
 * - 220ms leave grace before sliding out (`setSidebarPeekOpen(false)`).
 * - Strictly suspends leave collapse while `overlayLocked === true` (context menu, modals, NodeSwitcher).
 */
export const SidebarHoverPeek: React.FC<SidebarHoverPeekProps> = ({
  enabled,
  onPinSidebar,
  onNavigateDone,
}) => {
  const supportsFineHover = useSupportsFineHover();
  const sidebarPeekOpen = useUiStore((s) => s.sidebarPeekOpen);
  const setSidebarPeekOpen = useUiStore((s) => s.setSidebarPeekOpen);

  const [overlayLocked, setOverlayLocked] = React.useState(false);
  const overlayLockedRef = React.useRef(false);
  const pointerInsideRef = React.useRef(false);
  const enterTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = React.useCallback(() => {
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const scheduleLeave = React.useCallback(() => {
    if (overlayLockedRef.current) return;
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
    }
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      if (!overlayLockedRef.current && !pointerInsideRef.current) {
        setSidebarPeekOpen(false);
      }
    }, PEEK_LEAVE_GRACE_MS);
  }, [setSidebarPeekOpen]);

  const handleOverlayLockChange = React.useCallback(
    (locked: boolean) => {
      overlayLockedRef.current = locked;
      setOverlayLocked(locked);
      if (locked) {
        if (leaveTimerRef.current !== null) {
          clearTimeout(leaveTimerRef.current);
          leaveTimerRef.current = null;
        }
      } else if (!pointerInsideRef.current && useUiStore.getState().sidebarPeekOpen) {
        scheduleLeave();
      }
    },
    [scheduleLeave],
  );

  // Reset peek state & timers whenever Hover Peek is disabled or unmounted
  React.useEffect(() => {
    if (!enabled || !supportsFineHover) {
      clearTimers();
      overlayLockedRef.current = false;
      pointerInsideRef.current = false;
      setOverlayLocked(false);
      if (useUiStore.getState().sidebarPeekOpen) {
        setSidebarPeekOpen(false);
      }
    }
  }, [clearTimers, enabled, setSidebarPeekOpen, supportsFineHover]);

  React.useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  // Allow Escape to close an open unlocked peek drawer
  React.useEffect(() => {
    if (!enabled || !sidebarPeekOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !overlayLockedRef.current) {
        setSidebarPeekOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled, setSidebarPeekOpen, sidebarPeekOpen]);

  const handleHotspotEnter = React.useCallback(() => {
    if (!enabled || !supportsFineHover) return;
    pointerInsideRef.current = true;
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (useUiStore.getState().sidebarPeekOpen) return;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
    }
    enterTimerRef.current = setTimeout(() => {
      enterTimerRef.current = null;
      setSidebarPeekOpen(true);
    }, PEEK_ENTER_DELAY_MS);
  }, [enabled, setSidebarPeekOpen, supportsFineHover]);

  const handleHotspotLeave = React.useCallback(() => {
    pointerInsideRef.current = false;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (useUiStore.getState().sidebarPeekOpen && !overlayLockedRef.current) {
      scheduleLeave();
    }
  }, [scheduleLeave]);

  const handleDrawerEnter = React.useCallback(() => {
    pointerInsideRef.current = true;
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const handleDrawerLeave = React.useCallback(() => {
    pointerInsideRef.current = false;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (!overlayLockedRef.current) {
      scheduleLeave();
    }
  }, [scheduleLeave]);

  const handlePin = React.useCallback(() => {
    clearTimers();
    setSidebarPeekOpen(false);
    onPinSidebar();
  }, [clearTimers, onPinSidebar, setSidebarPeekOpen]);

  const handleNavigateDone = React.useCallback(() => {
    clearTimers();
    setSidebarPeekOpen(false);
    onNavigateDone?.();
  }, [clearTimers, onNavigateDone, setSidebarPeekOpen]);

  if (!enabled || !supportsFineHover) {
    return null;
  }

  const isVisible = sidebarPeekOpen || overlayLocked;

  return (
    <>
      <div
        data-slot="sidebar-peek-hotspot"
        onMouseEnter={handleHotspotEnter}
        onMouseLeave={handleHotspotLeave}
        className="fixed top-0 left-0 bottom-0 z-[var(--z-side-float)] w-2.5"
        aria-hidden="true"
      />

      <div
        data-slot="sidebar-hover-peek"
        data-open={isVisible ? 'true' : 'false'}
        onMouseEnter={handleDrawerEnter}
        onMouseLeave={handleDrawerLeave}
      >
        <SidebarPanel
          floating
          isPeek
          onPinSidebar={handlePin}
          onNavigateDone={handleNavigateDone}
          onOverlayLockChange={handleOverlayLockChange}
          className={
            isVisible
              ? 'translate-x-0 opacity-100 pointer-events-auto'
              : '-translate-x-[115%] opacity-0 pointer-events-none'
          }
        />
      </div>
    </>
  );
};
SidebarHoverPeek.displayName = 'SidebarHoverPeek';

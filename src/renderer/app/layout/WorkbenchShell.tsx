import * as React from 'react';
import { Outlet, useLocation } from '@tanstack/react-router';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { SidebarPanel } from '@/features/sidebar';
import { InspectorPanel } from '@/features/workspace-inspector';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';

export interface WorkbenchShellProps {
  /** Optional children override; defaults to TanStack Router `<Outlet />`. */
  children?: React.ReactNode;
  /** Optional low-noise bottom status bar (default false to match the v1 minimal two-pane prototype). */
  showStatusBar?: boolean;
  className?: string;
}

function useMediaQueryMatch(query: string, fallback: boolean): boolean {
  const [matches, setMatches] = React.useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return fallback;
    }
    return window.matchMedia(query).matches;
  });

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => {
      mql.removeEventListener?.('change', update);
    };
  }, [query]);

  return matches;
}

/**
 * Primary Zephyr Workbench layout shell (`ZephyrRouteViews.WorkbenchLayout`):
 * - Wide (`>= 1280px`): Sidebar (260px, collapsible) + Main Stage + Right independent rounded Inspector (`p-2.5 pl-0 rounded-2xl border bg-card`)
 * - Medium (`1024px–1279px`): Sidebar + Main Stage side-by-side; Right Inspector switches to overlay `Drawer` (transform + opacity)
 * - Narrow (`< 1024px`): Both Sidebar and Right Inspector use overlay `Drawer`s; macOS traffic-light spacer auto-reclaimed
 * - Never embeds legacy `TerminalPanel`; zero width/height frame animations; `.contain-panel` on all 3 primary regions.
 */
export const WorkbenchShell: React.FC<WorkbenchShellProps> = ({
  children,
  showStatusBar = false,
  className,
}) => {
  const location = useLocation();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);

  const isWideDesktop = useMediaQueryMatch('(min-width: 1280px)', true);
  const isNarrowViewport = useMediaQueryMatch('(max-width: 1023px)', false);

  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);

  // Close mobile sidebar drawer automatically when expanding back to desktop width
  React.useEffect(() => {
    if (!isNarrowViewport && mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  }, [isNarrowViewport, mobileSidebarOpen]);

  // Suppress redundant right split inspector when viewing the full `/workspace` route
  const isFullWorkspaceRoute = location.pathname.endsWith('/workspace');
  const showInspector = inspectorOpen && !isFullWorkspaceRoute;

  const handleOpenSidebar = () => {
    if (isNarrowViewport) {
      setMobileSidebarOpen(true);
    } else {
      setSidebarOpen(true);
    }
  };

  return (
    <div
      data-slot="workbench-shell"
      className={cn(
        'flex h-screen w-screen overflow-hidden bg-background text-foreground',
        className,
      )}
    >
      {/* 1. Left Navigation Sidebar: docked on >= 1024px, Drawer on < 1024px */}
      {!isNarrowViewport && sidebarOpen ? (
        <SidebarPanel onCollapse={() => setSidebarOpen(false)} />
      ) : null}

      {isNarrowViewport ? (
        <Drawer open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <DrawerContent side="left" showCloseButton={false} className="p-0">
            <DrawerTitle className="sr-only">幽篁导航侧边栏</DrawerTitle>
            <SidebarPanel
              inDrawer
              onCollapse={() => setMobileSidebarOpen(false)}
              onNavigateDone={() => setMobileSidebarOpen(false)}
            />
          </DrawerContent>
        </Drawer>
      ) : null}

      {/* 2. Main Stage + On-Demand Right Artifact/Inspector Split */}
      <div className="flex min-w-0 flex-1 overflow-hidden">
        <main className="contain-panel flex min-w-0 flex-1 flex-col overflow-hidden">
          <TitleBar
            isNarrowViewport={isNarrowViewport}
            onOpenSidebar={handleOpenSidebar}
          />

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {children ?? <Outlet />}
          </div>

          {showStatusBar ? <StatusBar /> : null}
        </main>

        {/* 3. Right Independent Rounded Inspector (>= 1280px side-by-side, < 1280px Drawer) */}
        {showInspector && isWideDesktop ? (
          <aside className="contain-panel w-[460px] shrink-0 p-2.5 pl-0">
            <InspectorPanel
              surface="card"
              onClose={() => setInspectorOpen(false)}
            />
          </aside>
        ) : null}

        {!isWideDesktop ? (
          <Drawer open={showInspector} onOpenChange={setInspectorOpen}>
            <DrawerContent side="right" showCloseButton={false} className="p-0">
              <DrawerTitle className="sr-only">工作区检查器</DrawerTitle>
              <InspectorPanel
                surface="flush"
                onClose={() => setInspectorOpen(false)}
              />
            </DrawerContent>
          </Drawer>
        ) : null}
      </div>
    </div>
  );
};
WorkbenchShell.displayName = 'WorkbenchShell';

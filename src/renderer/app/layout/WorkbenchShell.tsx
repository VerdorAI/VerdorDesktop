import * as React from 'react';
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { CommandPalette } from '@/components/common/CommandPalette';
import { ToastViewport } from '@/components/common/ToastViewport';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { RightSideStack } from '@/features/right-side';
import { SidebarHoverPeek, SidebarPanel } from '@/features/sidebar';
import { dismissTopmostEscapeLayer, registerKeybindings } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { MOBILE_BREAKPOINT_PX, computeCorridorInsets, useUiStore } from '@/stores/ui.store';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';

export interface WorkbenchShellProps {
  /** Optional children override; defaults to TanStack Router `<Outlet />`. */
  children?: React.ReactNode;
  /** Optional low-noise bottom status bar (default false to keep the canvas quiet). */
  showStatusBar?: boolean;
  className?: string;
}

const DEFAULT_VIEWPORT_WIDTH = 1440;
const NARROW_VIEWPORT_BREAKPOINT = 1024;

function readViewportWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_VIEWPORT_WIDTH;
  const width = window.innerWidth;
  return Number.isFinite(width) && width > 0 ? width : DEFAULT_VIEWPORT_WIDTH;
}

function extractNodeIdFromPath(pathname: string): string | null {
  const match = /^\/nodes\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Primary Zephyr Workbench v2 Dual Full-Height Floating Layout Shell (`design/0007` & `design/0008`):
 * - Underlying full-width `Left Side` canvas (`100vw × 100vh`) whose horizontal safe corridor
 *   tracks base widths of floating `Sidebar` & `Right Side` via `computeCorridorInsets`.
 * - Desktop (`>= 1024px`): floating full-height `SidebarPanel` when open, or `SidebarHoverPeek` when collapsed.
 * - Narrow (`< 1024px`): slide-in left `Drawer` for Sidebar; corridor insets collapse to `0`.
 * - Right Side: full-height floating `RightSideStack` (with split & Sheet overlay independent of corridor insets).
 * - Global overlays: `CommandPalette` (`⌘K`, `Z-40`), `ToastViewport` (`Z-50`), keybindings & single-layer `Escape` stack.
 */
export const WorkbenchShell: React.FC<WorkbenchShellProps> = ({
  children,
  showStatusBar = false,
  className,
}) => {
  const location = useLocation();
  const navigate = useNavigate();

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);

  const [viewportWidth, setViewportWidth] = React.useState<number>(readViewportWidth);
  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setViewportWidth(readViewportWidth());
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const isNarrowViewport = viewportWidth < NARROW_VIEWPORT_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const mobileAutoCollapsedRef = React.useRef(false);

  // First entry into mobile Web viewport (< 768px): default-collapse both side panels
  // so Left Side gets full conversation width, without overriding subsequent manual toggles.
  React.useEffect(() => {
    if (isMobileViewport && !mobileAutoCollapsedRef.current) {
      mobileAutoCollapsedRef.current = true;
      const ui = useUiStore.getState();
      if (ui.sidebarOpen) {
        ui.setSidebarOpen(false);
      }
      if (ui.rightOpen) {
        ui.setRightOpen(false);
      }
      setMobileSidebarOpen(false);
    } else if (!isMobileViewport) {
      mobileAutoCollapsedRef.current = false;
    }
  }, [isMobileViewport]);

  // Close mobile sidebar drawer automatically when expanding back to desktop width.
  React.useEffect(() => {
    if (!isNarrowViewport && mobileSidebarOpen) {
      setMobileSidebarOpen(false);
    }
  }, [isNarrowViewport, mobileSidebarOpen]);

  const isNarrowRef = React.useRef(isNarrowViewport);
  isNarrowRef.current = isNarrowViewport;
  const pathnameRef = React.useRef(location.pathname);
  pathnameRef.current = location.pathname;

  // Global workbench shortcuts + single-layer Escape dismissal stack (design/0007 §2).
  React.useEffect(() => {
    return registerKeybindings([
      {
        id: 'workbench.commandPalette',
        combo: 'mod+k',
        description: '打开 / 关闭全局命令面板',
        allowInInput: true,
        handler: () => {
          useUiStore.getState().toggleCommandPalette();
        },
      },
      {
        id: 'workbench.toggleRightSide',
        combo: 'mod+.',
        description: '展开 / 收起右侧面板',
        allowInInput: true,
        handler: () => {
          useUiStore.getState().toggleRight();
        },
      },
      {
        id: 'workbench.toggleSidebar',
        combo: 'mod+\\',
        description: '展开 / 收起左侧边栏',
        allowInInput: true,
        handler: () => {
          if (isNarrowRef.current) {
            setMobileSidebarOpen((prev) => !prev);
          } else {
            useUiStore.getState().toggleSidebar();
          }
        },
      },
      {
        id: 'workbench.newSession',
        combo: 'mod+n',
        description: '新建对话',
        allowInInput: false,
        handler: () => {
          useSessionStore.getState().openNewSessionDraft();
          const nodeId =
            useConnectionStore.getState().activeNodeId ??
            extractNodeIdFromPath(pathnameRef.current);
          if (nodeId) {
            void navigate({
              to: '/nodes/$nodeId',
              params: { nodeId },
            });
          } else {
            void navigate({ to: '/connect' });
          }
        },
      },
      {
        id: 'workbench.escapeStack',
        combo: 'escape',
        description: '逐层关闭当前最顶层浮层',
        allowInInput: true,
        preventDefault: false,
        handler: (event) => {
          const ui = useUiStore.getState();
          const dismissed = dismissTopmostEscapeLayer([
            {
              id: 'command-palette',
              isActive: () => ui.commandPaletteOpen,
              dismiss: () => ui.setCommandPaletteOpen(false),
            },
            {
              id: 'right-side-sheet',
              isActive: () => ui.panes[0].sheetOpen || ui.panes[1].sheetOpen,
              dismiss: () => ui.collapseAllSheets(),
            },
            {
              id: 'sidebar-hover-peek',
              isActive: () => ui.sidebarPeekOpen,
              dismiss: () => ui.setSidebarPeekOpen(false),
            },
            {
              id: 'sidebar-search-query',
              isActive: () => ui.sidebarQuery.trim().length > 0,
              dismiss: () => ui.setSidebarQuery(''),
            },
          ]);
          if (dismissed) {
            event.preventDefault();
          }
        },
      },
    ]);
  }, [navigate]);

  const isFullWorkspaceRoute = location.pathname.endsWith('/workspace');
  const isSettingsRoute = location.pathname.endsWith('/settings');
  const isConnectRoute = location.pathname === '/connect';
  const rightSideRouteVisible = !isFullWorkspaceRoute && !isSettingsRoute && !isConnectRoute;
  const showRightSide = rightOpen && rightSideRouteVisible;

  const insets = React.useMemo(
    () =>
      computeCorridorInsets({
        sidebarOpen,
        sidebarWidth,
        rightOpen: showRightSide,
        rightBaseWidth,
        viewportWidth,
      }),
    [sidebarOpen, sidebarWidth, showRightSide, rightBaseWidth, viewportWidth],
  );

  const handleOpenSidebar = React.useCallback(() => {
    if (isNarrowViewport) {
      setMobileSidebarOpen(true);
    } else {
      setSidebarOpen(true);
    }
  }, [isNarrowViewport, setSidebarOpen]);

  return (
    <div
      data-slot="workbench-shell"
      data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
      className={cn(
        'relative h-screen w-screen overflow-hidden bg-background text-foreground',
        className,
      )}
    >
      {/* 1. Underlying Full-Width Left Side Canvas (corridor tracks base widths only) */}
      <main
        data-slot="left-side"
        className="contain-panel flex h-full w-full flex-col overflow-hidden tx-width"
        style={{
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <TitleBar
          isNarrowViewport={isNarrowViewport}
          onOpenSidebar={handleOpenSidebar}
        />

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {children ?? <Outlet />}
        </div>

        {showStatusBar ? <StatusBar /> : null}
      </main>

      {/* 2. Left Full-Height Floating Sidebar (Desktop floating / Hover Peek; Narrow Drawer) */}
      {!isNarrowViewport && sidebarOpen ? (
        <SidebarPanel floating onCollapse={() => setSidebarOpen(false)} />
      ) : null}

      {!isNarrowViewport && !sidebarOpen ? (
        <SidebarHoverPeek enabled onPinSidebar={() => setSidebarOpen(true)} />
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

      {/* 3. Right Full-Height Floating Right Side Stack */}
      <RightSideStack
        visible={rightSideRouteVisible}
        viewportWidth={viewportWidth}
        isNarrowViewport={isNarrowViewport}
        isMobileViewport={isMobileViewport}
      />

      {/* 4. Global Overlays: Command Palette (Z-40) & Toast Queue (Z-50) */}
      <CommandPalette />
      <ToastViewport />
    </div>
  );
};
WorkbenchShell.displayName = 'WorkbenchShell';

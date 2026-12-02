import * as React from 'react';
import { useLocation } from '@tanstack/react-router';
import { FolderOpen, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface TitleBarProps {
  /** Whether the sidebar is currently rendered in narrow Drawer mode (< 1024px). */
  isNarrowViewport?: boolean;
  /** Callback when clicking the expand-sidebar button. */
  onOpenSidebar?: () => void;
  /** Optional minimal right-side action slot (must never introduce text clutter). */
  rightExtra?: React.ReactNode;
  className?: string;
}

/**
 * Minimal 48px (`h-12`) context bar aligned with design/0007 §4.1:
 * - Preserves Electron macOS drag region and 76px traffic-light safe zone when sidebar is hidden/narrow
 *   (automatically reclaimed in pure static Web runtime).
 * - Left: collapsed/narrow `PanelLeftOpen` toggle + `project / session` breadcrumb (prefers local alias).
 * - Right: strictly icon-only Lucide 1.75px buttons (`FolderOpen` + `PanelRightClose`/`PanelRightOpen`),
 *   zero visible Chinese/English text labels or counters.
 */
export const TitleBar: React.FC<TitleBarProps> = ({
  isNarrowViewport = false,
  onOpenSidebar,
  rightExtra,
  className,
}) => {
  const location = useLocation();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);

  const session = useSessionStore((s) => s.view.session);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const isElectron = capabilities.runtime === 'electron';
  const showExpandButton = isNarrowViewport || !sidebarOpen;
  // When the floating left sidebar is hidden in Electron macOS, TitleBar inherits the 76px traffic-light safe zone.
  const needsTrafficLightOffset = isElectron && showExpandButton;

  const pathname = location.pathname;
  const isSettingsRoute = pathname.endsWith('/settings');
  const isWorkspaceRoute = pathname.endsWith('/workspace');
  const isConnectRoute = pathname === '/connect';
  const isSessionRoute = pathname.includes('/sessions/');

  const projectLabel = React.useMemo(() => {
    const root = session?.workspaceRoot || draftWorkspaceRoot;
    return root ? extractProjectName(root) : '幽篁工作区';
  }, [draftWorkspaceRoot, session?.workspaceRoot]);

  const sessionLabel = React.useMemo(() => {
    const alias = session?.sessionId ? localSessionAliases[session.sessionId]?.trim() : '';
    return alias || session?.title?.trim() || '当前对话';
  }, [localSessionAliases, session?.sessionId, session?.title]);

  const handleOpenFiles = React.useCallback(() => {
    useWorkspaceStore.getState().openRightSideForFile(null, 0);
  }, []);

  const showRightActions = !isWorkspaceRoute && !isSettingsRoute && !isConnectRoute;

  const headerStyle: React.CSSProperties = isElectron
    ? ({
        zIndex: 'var(--z-local-float)',
        WebkitAppRegion: 'drag',
      } as React.CSSProperties)
    : { zIndex: 'var(--z-local-float)' };

  return (
    <header
      data-slot="title-bar"
      style={headerStyle}
      className={cn(
        'relative flex h-12 shrink-0 items-center justify-between gap-3 px-4 select-none',
        needsTrafficLightOffset && 'pl-[76px]',
        className,
      )}
    >
      <div
        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {showExpandButton ? (
          <button
            type="button"
            onClick={onOpenSidebar ?? toggleSidebar}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            aria-label="展开侧边栏"
            title="展开侧边栏 (⌘\)"
          >
            <PanelLeftOpen className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}

        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          {isSettingsRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">偏好设置</span>
          ) : isWorkspaceRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">工作区检查器</span>
          ) : isConnectRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">节点与连接</span>
          ) : isSessionRoute ? (
            <>
              <span className="shrink-0 font-mono text-[12.5px] text-muted-foreground">
                {projectLabel}
              </span>
              <span className="shrink-0 text-muted-foreground/50">/</span>
              <span className="truncate text-[14px] font-medium text-foreground">
                {sessionLabel}
              </span>
            </>
          ) : (
            <>
              <span className="shrink-0 font-mono text-[12.5px] text-muted-foreground">
                {projectLabel}
              </span>
              <span className="shrink-0 text-muted-foreground/50">/</span>
              <span className="truncate text-[14px] font-medium text-muted-foreground">
                新对话
              </span>
            </>
          )}
        </div>
      </div>

      <div
        className="flex shrink-0 items-center gap-1"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {rightExtra}

        {showRightActions ? (
          <>
            <button
              type="button"
              data-open-file="true"
              onClick={handleOpenFiles}
              aria-label="打开文件系统"
              title="打开文件系统"
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <FolderOpen className="size-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={toggleRight}
              aria-pressed={rightOpen}
              aria-label={rightOpen ? '收起右侧面板' : '展开右侧面板'}
              title={rightOpen ? '收起右侧面板 (⌘.)' : '展开右侧面板 (⌘.)'}
              className={cn(
                'flex size-8 items-center justify-center rounded-lg tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
                rightOpen ? 'bg-accent/70 text-foreground' : 'text-muted-foreground',
              )}
            >
              {rightOpen ? (
                <PanelRightClose className="size-4" strokeWidth={1.75} />
              ) : (
                <PanelRightOpen className="size-4" strokeWidth={1.75} />
              )}
            </button>
          </>
        ) : null}
      </div>
    </header>
  );
};
TitleBar.displayName = 'TitleBar';

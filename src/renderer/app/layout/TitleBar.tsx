import * as React from 'react';
import { useLocation } from '@tanstack/react-router';
import { FileDiff, PanelLeft } from 'lucide-react';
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
  /** Optional minimal right-side action slot (must never contain debug/telemetry bars). */
  rightExtra?: React.ReactNode;
  className?: string;
}

/**
 * Minimal 48px (`h-12`) top bar strictly aligned with `0006-desktop-workbench-v1.html` L403-421:
 * - Zero debug/telemetry switches or multi-color pill clutter.
 * - Left: sidebar expand toggle (when collapsed/narrow) + `project / session` breadcrumb.
 * - Electron macOS: reserves 76px traffic-light safe zone + drag region when sidebar is collapsed;
 *   automatically reclaimed in pure static Web runtime.
 * - Right: restrained 「变更」 toggle with tabular changed-file count.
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
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const toggleInspector = useUiStore((s) => s.toggleInspector);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);

  const session = useSessionStore((s) => s.view.session);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const changedCount = useWorkspaceStore((s) => s.gitStatus?.changes?.length ?? 0);
  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const isElectron = capabilities.runtime === 'electron';
  const showExpandButton = isNarrowViewport || !sidebarOpen;
  // When the fixed left sidebar is hidden in Electron macOS, TitleBar inherits the 76px traffic-light safe zone.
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

  const sessionLabel = session?.title?.trim() || '当前对话';

  const handleToggleInspector = () => {
    if (!inspectorOpen) {
      setInspectorTab('diff');
    }
    toggleInspector();
  };

  return (
    <header
      data-slot="title-bar"
      style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
      className={cn(
        'flex h-12 shrink-0 items-center justify-between gap-3 px-4 select-none',
        needsTrafficLightOffset && 'pl-[76px]',
        className,
      )}
    >
      <div
        className="flex min-w-0 items-center gap-2"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {showExpandButton ? (
          <button
            type="button"
            onClick={onOpenSidebar ?? toggleSidebar}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            aria-label="展开侧边栏"
            title="展开侧边栏"
          >
            <PanelLeft className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}

        <div className="flex min-w-0 items-center gap-1.5">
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
              <span className="text-muted-foreground/50">/</span>
              <span className="truncate text-[14px] font-medium text-foreground">
                {sessionLabel}
              </span>
            </>
          ) : (
            <>
              <span className="shrink-0 font-mono text-[12.5px] text-muted-foreground">
                {projectLabel}
              </span>
              <span className="text-muted-foreground/50">/</span>
              <span className="truncate text-[14px] font-medium text-muted-foreground">
                新对话
              </span>
            </>
          )}
        </div>
      </div>

      <div
        className="flex shrink-0 items-center gap-1.5"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {rightExtra}

        {!isWorkspaceRoute && !isSettingsRoute && !isConnectRoute ? (
          <button
            type="button"
            onClick={handleToggleInspector}
            aria-pressed={inspectorOpen}
            title={inspectorOpen ? '收起工作区变更面板' : '展开工作区变更面板'}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-[13px] tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
              inspectorOpen
                ? 'bg-accent font-medium text-foreground'
                : 'text-muted-foreground',
            )}
          >
            <FileDiff className="size-[15px]" strokeWidth={1.75} />
            <span>变更</span>
            <span className="font-mono text-[11.5px] text-muted-foreground tabular">
              {changedCount}
            </span>
          </button>
        ) : null}
      </div>
    </header>
  );
};
TitleBar.displayName = 'TitleBar';

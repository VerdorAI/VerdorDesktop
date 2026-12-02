import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  GitBranch,
  Moon,
  PanelLeft,
  Plus,
  Server,
  Settings,
  Sun,
} from 'lucide-react';
import { ZephyrBrandIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { PetWidget } from '@/features/pet';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { NodeSwitcher } from './NodeSwitcher';
import { ProjectTree } from './ProjectTree';

export interface SidebarPanelProps {
  /** When true (e.g. narrow Drawer mode), drops fixed width & macOS traffic-light spacer. */
  inDrawer?: boolean;
  /** Optional collapse callback; defaults to `useUiStore.getState().toggleSidebar`. */
  onCollapse?: () => void;
  /** Called after any navigation action so a mobile Drawer can auto-close. */
  onNavigateDone?: () => void;
  className?: string;
}

/**
 * Left navigation sidebar (`260px` wide) modeled directly after `0006-desktop-workbench-v1.html`:
 * - Top: Electron macOS traffic-light spacer (auto-reclaimed in Web mode) + Zephyr brand home button + collapse button
 * - Shortcuts: 新对话 / 节点与连接 / 工作区 Worktree
 * - Middle: Collapsible Project -> Session tree
 * - Footer: Quiet 0fps PetWidget + NodeSwitcher + Theme toggle + Settings trigger
 */
export const SidebarPanel: React.FC<SidebarPanelProps> = ({
  inDrawer = false,
  onCollapse,
  onNavigateDone,
  className,
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const activeWorkspaceRoot = useSessionStore((s) => s.view.session?.workspaceRoot);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );
  const isElectron = capabilities.runtime === 'electron';

  // Count visible node entries according to current runtime capabilities (local + saved profiles / connected nodes)
  const visibleNodeCount = React.useMemo(() => {
    const localCount =
      (capabilities.canProbeLocalDaemon ? 1 : 0) + (capabilities.canSpawnSidecar ? 1 : 0);
    const remoteCount = Math.max(
      profiles.filter((p) => capabilities.supportedTransports.includes(p.transport)).length,
      nodes.filter((n) => n.mode === 'remote').length,
      1, // ZephyrHub E2EE slot is always visible
    );
    return localCount + remoteCount;
  }, [capabilities, nodes, profiles]);

  const handleOpenNewChat = React.useCallback(() => {
    const targetRoot = activeWorkspaceRoot || draftWorkspaceRoot || '';
    openNewSessionDraft(targetRoot);
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId: activeNodeId },
      });
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, activeWorkspaceRoot, draftWorkspaceRoot, navigate, onNavigateDone, openNewSessionDraft]);

  const handleOpenNodes = React.useCallback(() => {
    void navigate({ to: '/connect' });
    onNavigateDone?.();
  }, [navigate, onNavigateDone]);

  const handleOpenWorktrees = React.useCallback(() => {
    setInspectorTab('worktrees');
    setInspectorOpen(true);
    if (activeNodeId && location.pathname.includes('/settings')) {
      void navigate({
        to: '/nodes/$nodeId/workspace',
        params: { nodeId: activeNodeId },
        search: { tab: 'worktrees' },
      });
    }
    onNavigateDone?.();
  }, [activeNodeId, location.pathname, navigate, onNavigateDone, setInspectorOpen, setInspectorTab]);

  const handleOpenSettings = React.useCallback(() => {
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId/settings',
        params: { nodeId: activeNodeId },
      });
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const handleToggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  const isNodesActive = location.pathname === '/connect';
  const isSettingsActive = location.pathname.endsWith('/settings');

  return (
    <aside
      data-slot="sidebar-panel"
      className={cn(
        'contain-panel flex h-full flex-col bg-sidebar text-sidebar-foreground',
        inDrawer ? 'w-full' : 'w-[260px] shrink-0 border-r border-sidebar-border',
        className,
      )}
    >
      {/* Top header with Electron macOS traffic-light safe zone */}
      <div
        className="flex h-12 shrink-0 items-center justify-between px-3"
        style={
          isElectron && !inDrawer
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className={cn('flex items-center gap-2', isElectron && !inDrawer && 'pl-[68px]')}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={handleOpenNewChat}
            className="flex items-center gap-2 rounded-md px-1 py-1 text-left tx-fast cursor-pointer hover:bg-sidebar-accent"
            title="回到幽篁首页"
          >
            <ZephyrBrandIcon size={20} />
            <span className="text-[14px] font-medium tracking-[-0.01em] text-foreground">
              幽篁
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={onCollapse ?? toggleSidebar}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
          aria-label="折叠侧边栏"
          title="折叠侧边栏"
        >
          <PanelLeft className="size-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Primary navigation shortcuts */}
      <div className="space-y-0.5 px-2.5 pt-1 pb-2">
        <button
          type="button"
          onClick={handleOpenNewChat}
          className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-sidebar-accent"
        >
          <Plus className="size-4 text-primary" strokeWidth={1.9} />
          <span>新对话</span>
        </button>

        <button
          type="button"
          onClick={handleOpenNodes}
          className={cn(
            'flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[13.5px] tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground',
            isNodesActive
              ? 'bg-sidebar-accent font-medium text-foreground'
              : 'text-sidebar-foreground',
          )}
        >
          <span className="flex items-center gap-2.5">
            <Server className="size-[15px]" strokeWidth={1.75} />
            <span>节点与连接</span>
          </span>
          <span className="font-mono text-[12px] text-muted-foreground tabular">
            {visibleNodeCount}
          </span>
        </button>

        <button
          type="button"
          onClick={handleOpenWorktrees}
          className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[13.5px] text-sidebar-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
        >
          <span className="flex items-center gap-2.5">
            <GitBranch className="size-[15px]" strokeWidth={1.75} />
            <span>工作区 Worktree</span>
          </span>
          <span className="font-mono text-[12px] text-muted-foreground tabular">
            {worktrees.length}
          </span>
        </button>
      </div>

      {/* Collapsible Project -> Session tree */}
      <ProjectTree
        onSelectSession={() => onNavigateDone?.()}
        onNewSessionInProject={() => onNavigateDone?.()}
      />

      {/* Footer: Quiet 0fps PetWidget + Active Node Switcher + Theme & Settings */}
      <div className="shrink-0 space-y-1.5 border-t border-sidebar-border p-2.5">
        <PetWidget variant="sidebar" />

        <div className="flex items-center justify-between gap-1 rounded-lg px-1 py-0.5">
          <NodeSwitcher onOpenNodes={handleOpenNodes} />

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={handleToggleTheme}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
              aria-label="切换明暗主题"
              title={
                resolvedTheme === 'dark'
                  ? '切换至日和竹影浅色主题'
                  : '切换至墨竹夜露暗色主题'
              }
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="size-[15px]" strokeWidth={1.75} />
              ) : (
                <Moon className="size-[15px]" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenSettings}
              className={cn(
                'flex size-7 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground',
                isSettingsActive
                  ? 'bg-sidebar-accent text-foreground'
                  : 'text-muted-foreground',
              )}
              aria-label="偏好与系统设置"
              title="外观、动效与诊断设置"
            >
              <Settings className="size-[15px]" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
SidebarPanel.displayName = 'SidebarPanel';

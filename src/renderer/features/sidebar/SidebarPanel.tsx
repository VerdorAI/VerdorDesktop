import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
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
import {
  FLOATING_EDGE_GAP,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import { NodeSwitcher } from './NodeSwitcher';
import { ProjectTree } from './ProjectTree';

export interface SidebarPanelProps {
  onCollapse?: () => void;
  onNavigateDone?: () => void;
  inDrawer?: boolean;
  floating?: boolean;
  isPeek?: boolean;
  onPinSidebar?: () => void;
  onOverlayLockChange?: (locked: boolean) => void;
  className?: string;
}

/**
 * Full-height floating left navigation Sidebar (`design/0007 §3`):
 * - Floating card (`fixed top-2.5 left-2.5 bottom-2.5 rounded-2xl Z-20`) with right-edge 6px resize handle.
 * - Strict 4 non-scrolling (`shrink-0`) sections:
 *   1. Top header (brand + Electron macOS traffic-light safe zone + PanelLeftClose / PanelLeftOpen)
 *   2. Search bar (controlled `sidebarQuery` + clickable `⌘K` badge)
 *   3. Compact primary shortcuts (`新对话` + `节点与连接`)
 *   4. Middle scrollable `ProjectTree` (`min-h-0 flex-1 overflow-y-auto no-scrollbar`)
 *   5. Footer (`PetWidget` + `NodeSwitcher` + Theme toggle + Settings)
 */
export const SidebarPanel: React.FC<SidebarPanelProps> = ({
  onCollapse,
  onNavigateDone,
  inDrawer = false,
  floating = false,
  isPeek = false,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const setSidebarQuery = useUiStore((s) => s.setSidebarQuery);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);

  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const activeWorkspaceRoot = useSessionStore((s) => s.view.session?.workspaceRoot);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);

  const [treeOverlayLocked, setTreeOverlayLocked] = React.useState(false);
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);

  React.useEffect(() => {
    onOverlayLockChange?.(treeOverlayLocked || nodeSwitcherLocked);
  }, [nodeSwitcherLocked, onOverlayLockChange, treeOverlayLocked]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  // Clean up any active column resize drag on unmount
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );
  const isElectron = capabilities.runtime === 'electron';
  const showTrafficLightSpacer = isElectron && !inDrawer && !isPeek;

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

  const connectionDotClass = React.useMemo(() => {
    if (connection.status === 'connected') {
      return connection.handshake?.ephemeral ? 'bg-amber' : 'bg-primary';
    }
    if (connection.status === 'connecting') return 'bg-amber dot-running';
    if (connection.status === 'error') return 'bg-destructive';
    return 'bg-muted-foreground/45';
  }, [connection.handshake?.ephemeral, connection.status]);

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
  }, [
    activeNodeId,
    activeWorkspaceRoot,
    draftWorkspaceRoot,
    navigate,
    onNavigateDone,
    openNewSessionDraft,
  ]);

  const handleOpenNodes = React.useCallback(() => {
    void navigate({ to: '/connect' });
    onNavigateDone?.();
  }, [navigate, onNavigateDone]);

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

  const handleStartResize = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!floating || inDrawer || isPeek) return;
      event.preventDefault();
      event.stopPropagation();

      if (typeof document === 'undefined' || typeof window === 'undefined') return;

      document.body.classList.add('resizing-col');

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const rawWidth = moveEvent.clientX - FLOATING_EDGE_GAP;
        const nextWidth = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, rawWidth));
        setSidebarWidth(nextWidth);
      };

      const cleanup = () => {
        document.body.classList.remove('resizing-col');
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', cleanup);
        window.removeEventListener('blur', cleanup);
        resizeCleanupRef.current = null;
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', cleanup);
      window.addEventListener('blur', cleanup);
    },
    [floating, inDrawer, isPeek, setSidebarWidth],
  );

  const isNodesActive = location.pathname === '/connect';
  const isSettingsActive = location.pathname.endsWith('/settings');
  const isFloatingCard = floating && !inDrawer;

  return (
    <aside
      data-slot="sidebar-panel"
      data-floating={isFloatingCard ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      style={!inDrawer ? { width: sidebarWidth } : undefined}
      className={cn(
        'contain-panel flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground',
        isFloatingCard
          ? 'fixed top-2.5 left-2.5 bottom-2.5 z-[var(--z-side-float)] rounded-2xl border border-sidebar-border shadow-[var(--shadow-float-panel)] tx-panel'
          : inDrawer
            ? 'h-full w-full'
            : 'h-full shrink-0 border-r border-sidebar-border',
        className,
      )}
    >
      {/* 1. 固定顶栏（strict shrink-0） */}
      <div
        data-slot="sidebar-header"
        className="flex h-12 shrink-0 items-center justify-between px-3"
        style={
          showTrafficLightSpacer
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className={cn('flex items-center gap-2', showTrafficLightSpacer && 'pl-[68px]')}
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

        <div
          className="flex shrink-0 items-center gap-0.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 items-center justify-center rounded-md text-primary tx-fast cursor-pointer hover:bg-sidebar-accent"
              aria-label="固定侧栏"
              title="固定侧栏"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
              aria-label="折叠侧边栏"
              title="折叠侧边栏 (⌘\)"
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 固定搜索框（strict shrink-0） */}
      <div data-slot="sidebar-search" className="shrink-0 px-2.5 pb-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={sidebarQuery}
            onChange={(event) => setSidebarQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && sidebarQuery) {
                event.stopPropagation();
                setSidebarQuery('');
              }
            }}
            placeholder="搜索项目或对话…"
            aria-label="搜索项目或对话"
            className="h-8 w-full rounded-lg border border-sidebar-border bg-background pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-1.5 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tx-fast cursor-pointer hover:border-input hover:text-foreground"
            title="打开全局命令面板 (⌘K)"
            aria-label="打开全局命令面板"
          >
            ⌘K
          </button>
        </div>
      </div>

      {/* 3. 固定主功能快捷带（strict shrink-0，仅保留「新对话」与「节点与连接」） */}
      <div
        data-slot="sidebar-shortcuts"
        className="shrink-0 space-y-0.5 border-b border-sidebar-border/60 px-2.5 pb-2"
      >
        <button
          type="button"
          onClick={handleOpenNewChat}
          className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[13.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-sidebar-accent"
        >
          <span className="flex items-center gap-2.5">
            <Plus className="size-4 text-primary" strokeWidth={1.75} />
            <span>新对话</span>
          </span>
          <span className="font-mono text-[11px] text-muted-foreground/75">⌘N</span>
        </button>

        <button
          type="button"
          onClick={handleOpenNodes}
          className={cn(
            'flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-[13px] tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground',
            isNodesActive
              ? 'bg-sidebar-accent font-medium text-foreground'
              : 'text-sidebar-foreground',
          )}
        >
          <span className="flex items-center gap-2.5">
            <Server className="size-[15px]" strokeWidth={1.75} />
            <span>节点与连接</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className={cn('size-1.5 rounded-full', connectionDotClass)} />
            <span className="font-mono text-[11.5px] text-muted-foreground tabular">
              {visibleNodeCount}
            </span>
          </span>
        </button>
      </div>

      {/* 4. 中部唯一滚动区：项目 -> 对话树（隐藏滚动条） */}
      <ProjectTree
        onSelectSession={() => onNavigateDone?.()}
        onNewSessionInProject={() => onNavigateDone?.()}
        onOverlayLockChange={setTreeOverlayLocked}
      />

      {/* 5. 固定底部收口区（strict shrink-0） */}
      <div
        data-slot="sidebar-footer"
        className="shrink-0 space-y-1.5 border-t border-sidebar-border p-2.5"
      >
        <PetWidget variant="sidebar" />

        <div className="flex items-center justify-between gap-1 rounded-lg px-1 py-0.5">
          <NodeSwitcher
            onOpenNodes={handleOpenNodes}
            onOpenChange={setNodeSwitcherLocked}
          />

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

      {/* 右侧边缘 6px 拖拽调宽手柄（仅非 Peek 悬浮态挂载） */}
      {isFloatingCard && !isPeek ? (
        <div
          data-sidebar-resize="true"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整侧边栏宽度"
          title="拖拽调整悬浮侧边栏宽度"
          onMouseDown={handleStartResize}
          className="absolute right-0 top-3 bottom-3 w-1.5 cursor-col-resize rounded-full tx-fast hover:bg-primary/25"
        />
      ) : null}
    </aside>
  );
};
SidebarPanel.displayName = 'SidebarPanel';

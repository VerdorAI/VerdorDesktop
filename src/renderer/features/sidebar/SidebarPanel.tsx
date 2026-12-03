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
import { VerdorBrandIcon } from '@/components/icons';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  FLOATING_EDGE_GAP,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import { NodeSwitcher } from './NodeSwitcher';
import { ProjectTree } from './ProjectTree';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link SidebarPanel} 组件属性。
 */
export interface SidebarPanelProps {
  /** 折叠按钮点击回调；未传入时默认触发 `useUiStore().toggleSidebar()`。 */
  onCollapse?: () => void;

  /** 侧栏内触发导航跳转（新建对话、节点管理、设置或选中会话）后的通知回调。 */
  onNavigateDone?: () => void;

  /**
   * 是否渲染于窄屏左滑抽屉（`Drawer`）内部；为 `true` 时铺满抽屉容器且不显示右缘拖拽调宽手柄。
   *
   * @defaultValue false
   */
  inDrawer?: boolean;

  /**
   * 是否以桌面悬浮全高圆角卡片形态渲染（`fixed top-2.5 left-2.5 bottom-2.5`）。
   *
   * @defaultValue false
   */
  floating?: boolean;

  /**
   * 是否作为 {@link ./SidebarHoverPeek#SidebarHoverPeek | SidebarHoverPeek} 的左缘悬停预览卡片运行；为 `true` 时顶栏展示固定按钮而非折叠按钮。
   *
   * @defaultValue false
   */
  isPeek?: boolean;

  /** 在悬停预览模式（`isPeek`）下点击固定侧栏按钮时触发的回调。 */
  onPinSidebar?: () => void;

  /** 汇总子级 {@link ProjectTree} 与 {@link NodeSwitcher} 浮层锁定状态后向上传播的回调。 */
  onOverlayLockChange?: (locked: boolean) => void;

  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 悬浮双全高工作台左侧主导航边栏。
 *
 * @remarks
 * 依赖 TanStack Router（`useNavigate` / `useLocation`）及 `uiStore` / `connectionStore` / `sessionStore`：
 * - **严格五段式布局**：顶栏、搜索栏、快捷操作带与底部收口区均保持 `shrink-0` 静止，仅中部 {@link ProjectTree} 承担 `overflow-y-auto no-scrollbar` 滚动；
 * - **Electron macOS 平台适配**：在桌面端非抽屉非预览态（`isElectron && !inDrawer && !isPeek`）下，顶栏启用 `-webkit-app-region: drag` 拖拽区，并保留 `pl-[68px]` 红绿灯窗口控制安全留白，内部按钮标记 `no-drag`；
 * - **右缘 6px 调宽手柄**：仅在桌面固定悬浮卡片模式下挂载，拖拽受 `[SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX]` 约束，组件卸载时自动注销全局鼠标监听并清理 `resizing-col` 类名。
 *
 * @param props - 组件属性 {@link SidebarPanelProps}
 * @returns 左侧边栏 `<aside>` 元素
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

  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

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

  // 组件卸载时兜底清理可能尚未结束的侧栏拖拽调宽监听器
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
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? 'Command + K' : 'Ctrl + K'),
    [],
  );
  // Electron macOS 红绿灯固定位于窗口左上角 (x=20, y=24，垂直中心 y≈31px)，无论是常驻浮动、Hover Peek 还是窄屏 Drawer 都需让位
  const showTrafficLightSpacer = isElectron;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;

  const visibleNodeCount = React.useMemo(() => {
    const localCount =
      (capabilities.canProbeLocalDaemon ? 1 : 0) + (capabilities.canSpawnSidecar ? 1 : 0);
    const remoteCount = Math.max(
      profiles.filter((p) => capabilities.supportedTransports.includes(p.transport)).length,
      nodes.filter((n) => n.mode === 'remote').length,
      1, // VerdorHub 端到端加密中继槽位始终计入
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
    openNewSessionDraft('');
    setDraftRepoIds([]);
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId: activeNodeId },
      });
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone, openNewSessionDraft, setDraftRepoIds]);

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
        className={cn(
          'flex shrink-0 items-center justify-between px-3',
          isFloatingCard ? 'h-10' : showTrafficLightSpacer ? 'h-[52px] pt-2.5' : 'h-12',
        )}
        style={
          enableHeaderDragRegion
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className={cn(
            'flex items-center gap-2',
            showTrafficLightSpacer && (isFloatingCard ? 'pl-[68px]' : 'pl-[80px]'),
          )}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="flex items-center gap-2 px-1 py-1 select-none">
            <VerdorBrandIcon size={20} />
            <span className="text-[14px] font-medium tracking-[-0.01em] text-foreground">
              Verdor
            </span>
          </div>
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

      {/* 2. 固定搜索框与项目库轻量筛选芯片（strict shrink-0） */}
      <div data-slot="sidebar-search" className="shrink-0 space-y-1.5 px-2.5 pb-2">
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
            placeholder="搜索对话或已挂载项目…"
            aria-label="搜索对话或已挂载项目"
            className="h-8 w-full rounded-lg border border-sidebar-border bg-background pl-8 pr-[86px] text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-2.5 text-[11px] font-normal text-muted-foreground/75 tx-fast cursor-pointer hover:text-foreground select-none"
            title={`打开全局命令面板 (${commandPaletteHint})`}
            aria-label="打开全局命令面板"
          >
            {commandPaletteHint}
          </button>
        </div>

        {registeredRepos.length > 0 ? (
          <div
            data-slot="sidebar-repo-filter"
            role="group"
            aria-label="按已登记项目库筛选"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5"
          >
            <button
              type="button"
              aria-pressed={selectedFilterRepoId === null}
              onClick={() => setSelectedFilterRepoId(null)}
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-[11px] tx-fast cursor-pointer',
                selectedFilterRepoId === null
                  ? 'bg-primary/15 font-medium text-primary'
                  : 'bg-background/70 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
              )}
            >
              全部
            </button>
            {registeredRepos.map((repo) => {
              const active = selectedFilterRepoId === repo.repoId;
              return (
                <button
                  key={repo.repoId}
                  type="button"
                  data-filter-repo-id={repo.repoId}
                  aria-pressed={active}
                  title={repo.originRootPath}
                  onClick={() => setSelectedFilterRepoId(active ? null : repo.repoId)}
                  className={cn(
                    'max-w-[120px] shrink-0 truncate rounded-full px-2 py-0.5 font-mono text-[11px] tx-fast cursor-pointer',
                    active
                      ? 'bg-primary/15 font-medium text-primary'
                      : 'bg-background/70 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
                  )}
                >
                  {repo.displayName}
                </button>
              );
            })}
          </div>
        ) : null}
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

      {/* 5. 固定底部收口区（strict shrink-0；PetWidget 暂不在侧栏底部展示） */}
      <div
        data-slot="sidebar-footer"
        className="shrink-0 space-y-1.5 border-t border-sidebar-border p-2.5"
      >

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

      {/* 右侧边缘 6px 拖拽调宽手柄（仅非悬停预览的悬浮固定态挂载） */}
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

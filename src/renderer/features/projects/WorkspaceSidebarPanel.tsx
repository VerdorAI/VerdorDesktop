/**
 * `[Renderer]` 项目管理画板专属 240px 左侧导航栏组件（对应 `/nodes/$nodeId/projects`，`design/0082`）。
 *
 * @remarks
 * 与 {@link @/features/sidebar#SidebarPanel} 共享同一套 `WorkbenchShell` 240px 槽位、
 * macOS 红绿灯安全留白、`ResizeHandle` 拖拽调宽与 `NodeSwitcher` 底部收口：
 * - 顶部 `+` 按钮弹出无头轻量三项菜单（「新建全局标签」「添加本地项目」「新建虚拟工作区」）；
 * - 搜索框下方并列置顶「全部项目」与「标签管理」两项正式一级入口（无 `Beta` 标识）；
 * - 下方以 1px 分隔线承接「虚拟工作区（Beta）」三段分组（已置顶 / 全部工作区 / 草稿），每行固定 `54px` 恒高并挂载 `StatusSpine`。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  Folder,
  FolderPlus,
  Folders,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Search,
  Settings,
  Sun,
  Tag,
} from 'lucide-react';
import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { PopoverActionRow } from '@/components/ui/headless-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { StatusSpine } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { NodeSwitcher } from '@/features/sidebar';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTime } from '@/lib/format';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceCanvasStore } from '@/stores/workspace-canvas.store';
import {
  collectScopedProjectsData,
  listConnectedProjectDevices,
  ProjectDeviceBadge,
  resolveProjectsEffectiveScope,
} from './projectDeviceHelpers';
import type { WorkspaceSidebarPanelProps } from './types';
import {
  deriveWorkspaceActivityState,
  groupWorkspaces,
  resolveWorkspaceMeta,
  resolveWorkspaceSessions,
  type WorkspaceActivityState,
} from './workspaceCanvasHelpers';
import { CreateWorkspaceDialog } from './WorkspaceModals';

// ==============================
// 私有状态映射辅助
// ==============================

function spineToneForActivity(
  state: WorkspaceActivityState,
): 'primary' | 'amber' | 'done' | 'none' {
  if (state === 'running') return 'primary';
  if (state === 'attention') return 'amber';
  if (state === 'unread') return 'done';
  return 'none';
}

// ==============================
// 导出工作区侧栏组件
// ==============================

/**
 * `[Renderer]` 项目管理画板专属 240px 左侧虚拟工作区列表栏。
 */
export const WorkspaceSidebarPanel: React.FC<WorkspaceSidebarPanelProps> = ({
  integrated = false,
  inDrawer = false,
  isPeek = false,
  onCollapse,
  onNavigateDone,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) => {
  const { t, locale } = useAppTranslation('projects');
  const navigate = useNavigate();
  const location = useLocation();

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const pushToast = useUiStore((s) => s.pushToast);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);

  const effectiveScope = resolveProjectsEffectiveScope(
    viewScope,
    devices,
    focusedNodeId || activeNodeId,
  );
  const connectedDevices = React.useMemo(
    () => listConnectedProjectDevices(devices),
    [devices],
  );
  const showDeviceBadges = effectiveScope === 'all' && connectedDevices.length > 1;
  const routeNodeParam =
    devices.length > 0
      ? effectiveScope
      : activeNodeId || focusedNodeId || '';
  const nodeKey =
    effectiveScope === 'all'
      ? 'all'
      : effectiveScope || activeNodeId || 'default';

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topLevelWorkspacePresets = useProjectStore((s) => s.workspacePresets);
  const topLevelRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const topLevelProjectsById = useProjectStore((s) => s.projectsById);
  const loadingPresets = useProjectStore((s) => s.loadingPresets);
  const loadForNode = useProjectStore((s) => s.loadForNode);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const saveWorkspacePreset = useProjectStore((s) => s.saveWorkspacePreset);

  const scopedData = React.useMemo(
    () =>
      collectScopedProjectsData({
        effectiveScope,
        devices,
        fallbackNodeId: focusedNodeId || activeNodeId || 'default',
        projectActiveNodeId,
        byNode: projectByNode,
        topLevelRepos: topLevelRegisteredRepos,
        topLevelPresets: topLevelWorkspacePresets,
        topLevelProjectsById,
      }),
    [
      activeNodeId,
      devices,
      effectiveScope,
      focusedNodeId,
      projectActiveNodeId,
      projectByNode,
      topLevelProjectsById,
      topLevelRegisteredRepos,
      topLevelWorkspacePresets,
    ],
  );
  const workspacePresets = React.useMemo(
    () => scopedData.scopedPresets.map((item) => item.preset),
    [scopedData.scopedPresets],
  );
  const registeredRepos = React.useMemo(
    () => scopedData.scopedRepos.map((item) => item.repo),
    [scopedData.scopedRepos],
  );
  const projectsById = scopedData.projectsById;

  const sessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);

  const localMetaByNode = useWorkspaceCanvasStore((s) => s.localMetaByNode);
  const localMetaByWorkspaceId = React.useMemo(() => {
    if (!showDeviceBadges) {
      return localMetaByNode[nodeKey];
    }
    const merged: Record<string, { readonly description?: string; readonly pinned?: boolean }> = {};
    for (const dev of connectedDevices) {
      Object.assign(merged, localMetaByNode[dev.deviceId] ?? {});
    }
    return merged;
  }, [connectedDevices, localMetaByNode, nodeKey, showDeviceBadges]);
  const setLocalWorkspaceMeta = useWorkspaceCanvasStore((s) => s.setLocalWorkspaceMeta);

  const [query, setQuery] = React.useState('');
  const [plusMenuOpen, setPlusMenuOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);
  const listHoverPlate = useHoverPlate();

  React.useEffect(() => {
    if (devices.length > 0 && effectiveScope === 'all' && connectedDevices.length > 0) {
      for (const dev of connectedDevices) {
        void loadForNode(dev.deviceId);
      }
      void loadTagDefinitions();
      return;
    }
    if (devices.length > 0 && effectiveScope !== 'all') {
      void loadForNode(effectiveScope);
      void loadTagDefinitions(effectiveScope);
      return;
    }
    void loadRegisteredRepos();
    void loadWorkspacePresets();
    void loadTagDefinitions();
  }, [
    activeNodeId,
    connectedDevices,
    devices.length,
    effectiveScope,
    loadForNode,
    loadRegisteredRepos,
    loadTagDefinitions,
    loadWorkspacePresets,
  ]);

  React.useEffect(() => {
    onOverlayLockChange?.(createOpen || plusMenuOpen || nodeSwitcherLocked);
  }, [createOpen, nodeSwitcherLocked, onOverlayLockChange, plusMenuOpen]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  // 组件卸载时清理拖拽监听
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const searchObj = (location.search ?? {}) as {
    view?: 'library' | 'tags' | 'workspace';
    ws?: string;
    tab?: 'overview' | 'changes' | 'board';
  };
  const lastViewMemory = useWorkspaceCanvasStore((s) => s.lastViewByNode[nodeKey]);
  const setLastProjectsView = useWorkspaceCanvasStore((s) => s.setLastProjectsView);

  const reposById = React.useMemo<Record<string, RegisteredRepo__Output>>(() => {
    const map: Record<string, RegisteredRepo__Output> = {};
    for (const repo of registeredRepos) {
      map[repo.repoId] = repo;
    }
    return map;
  }, [registeredRepos]);

  const grouped = React.useMemo(
    () => groupWorkspaces(workspacePresets, query, reposById, localMetaByWorkspaceId),
    [localMetaByWorkspaceId, query, reposById, workspacePresets],
  );

  const defaultSelectedWsId =
    grouped.pinned[0]?.workspaceId ??
    grouped.active[0]?.workspaceId ??
    grouped.drafts[0]?.workspaceId ??
    workspacePresets[0]?.workspaceId ??
    '';

  const isTagsActive =
    searchObj.view === 'tags' ||
    (!searchObj.view && !searchObj.ws && lastViewMemory?.view === 'tags');

  const isLibraryActive =
    !isTagsActive &&
    (searchObj.view === 'library' ||
      (!searchObj.view &&
        !searchObj.ws &&
        (lastViewMemory?.view === 'library' || workspacePresets.length === 0)));

  const activeWsId =
    isLibraryActive || isTagsActive
      ? ''
      : searchObj.ws && workspacePresets.some((w) => w.workspaceId === searchObj.ws)
        ? searchObj.ws
        : lastViewMemory?.view === 'workspace' &&
            lastViewMemory.workspaceId &&
            workspacePresets.some((w) => w.workspaceId === lastViewMemory.workspaceId)
          ? lastViewMemory.workspaceId
          : defaultSelectedWsId;

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? '⌘K' : 'Ctrl+K'),
    [],
  );
  const showTrafficLightSpacer =
    isElectron && isMacPlatform() && !isWindowFullscreen && !integrated;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;
  const canResize = integrated && !inDrawer && !isPeek;

  const handleStartResize = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!canResize) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof document === 'undefined' || typeof window === 'undefined') return;

      document.body.classList.add('resizing-col');
      useUiStore.getState().setSidebarDragging(true);

      let rafId: number | null = null;
      let pendingWidth: number | null = null;
      const flushWidth = () => {
        if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
        }
        rafId = null;
        if (pendingWidth !== null) {
          const widthToApply = pendingWidth;
          pendingWidth = null;
          setSidebarWidth(widthToApply);
        }
      };

      const handleMove = (moveEvent: MouseEvent) => {
        pendingWidth = Math.max(
          SIDEBAR_WIDTH_MIN,
          Math.min(SIDEBAR_WIDTH_MAX, Math.round(moveEvent.clientX - ACTIVITY_BAR_WIDTH)),
        );
        if (typeof window.requestAnimationFrame !== 'function') {
          flushWidth();
          return;
        }
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushWidth);
        }
      };

      const cleanup = () => {
        flushWidth();
        document.body.classList.remove('resizing-col');
        useUiStore.getState().setSidebarDragging(false);
        window.removeEventListener('mousemove', handleMove);
        window.removeEventListener('mouseup', cleanup);
        window.removeEventListener('blur', cleanup);
        if (resizeCleanupRef.current === cleanup) {
          resizeCleanupRef.current = null;
        }
      };

      resizeCleanupRef.current?.();
      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMove);
      window.addEventListener('mouseup', cleanup);
      window.addEventListener('blur', cleanup);
    },
    [canResize, setSidebarWidth],
  );

  const handleSelectLibrary = React.useCallback(() => {
    if (!routeNodeParam) return;
    setLastProjectsView(nodeKey, { view: 'library' });
    void navigate({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: routeNodeParam },
      search: { view: 'library' },
    });
    onNavigateDone?.();
  }, [navigate, nodeKey, onNavigateDone, routeNodeParam, setLastProjectsView]);

  const handleSelectTags = React.useCallback(() => {
    if (!routeNodeParam) return;
    setLastProjectsView(nodeKey, { view: 'tags' });
    void navigate({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: routeNodeParam },
      search: { view: 'tags' },
    });
    onNavigateDone?.();
  }, [navigate, nodeKey, onNavigateDone, routeNodeParam, setLastProjectsView]);

  const handlePlusNewTag = React.useCallback(() => {
    setPlusMenuOpen(false);
    if (!routeNodeParam) return;
    setLastProjectsView(nodeKey, { view: 'tags' });
    void navigate({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: routeNodeParam },
      search: { view: 'tags', add: true },
    });
    onNavigateDone?.();
  }, [navigate, nodeKey, onNavigateDone, routeNodeParam, setLastProjectsView]);

  const handlePlusAddRepo = React.useCallback(() => {
    setPlusMenuOpen(false);
    if (!routeNodeParam) return;
    setLastProjectsView(nodeKey, { view: 'library' });
    void navigate({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: routeNodeParam },
      search: { view: 'library', add: true },
    });
    onNavigateDone?.();
  }, [navigate, nodeKey, onNavigateDone, routeNodeParam, setLastProjectsView]);

  const handlePlusNewWorkspace = React.useCallback(() => {
    setPlusMenuOpen(false);
    setCreateOpen(true);
  }, []);

  const handleSelectWorkspace = React.useCallback(
    (workspaceId: string) => {
      if (!routeNodeParam) return;
      setLastProjectsView(nodeKey, { view: 'workspace', workspaceId });
      void navigate({
        to: '/nodes/$nodeId/projects',
        params: { nodeId: routeNodeParam },
        search: {
          ws: workspaceId,
          ...(searchObj.tab ? { tab: searchObj.tab } : {}),
        },
      });
      onNavigateDone?.();
    },
    [navigate, nodeKey, onNavigateDone, routeNodeParam, searchObj.tab, setLastProjectsView],
  );

  const handleCreateWorkspace = React.useCallback(
    async (payload: {
      readonly name: string;
      readonly description: string;
      readonly repoIds: string[];
      readonly nodeId?: string;
    }) => {
      const targetNode =
        payload.nodeId ||
        (effectiveScope !== 'all' ? effectiveScope : focusedNodeId || activeNodeId || undefined);
      const saved = await saveWorkspacePreset(
        {
          workspaceId: '',
          expectedRevision: '0',
          name: payload.name,
          repoIds: payload.repoIds,
          description: payload.description,
          pinned: false,
        },
        targetNode,
      );
      // 若旧版守护进程忽略了 description 字段，自动回落至本地兜底元数据
      if (payload.description && !(saved.description ?? '').trim()) {
        setLocalWorkspaceMeta(targetNode || nodeKey, saved.workspaceId, {
          description: payload.description,
        });
      }
      pushToast(t('canvas.createdWsToast', { name: saved.name }));
      handleSelectWorkspace(saved.workspaceId);
    },
    [
      activeNodeId,
      effectiveScope,
      focusedNodeId,
      handleSelectWorkspace,
      nodeKey,
      pushToast,
      saveWorkspacePreset,
      setLocalWorkspaceMeta,
      t,
    ],
  );

  const handleOpenNodes = React.useCallback(() => {
    if (activeNodeId) {
      useUiStore.getState().openSettingsModal('devices');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const handleOpenSettings = React.useCallback(() => {
    if (activeNodeId) {
      useUiStore.getState().openSettingsModal('appearance');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const renderGroup = (
    groupKey: string,
    label: string,
    items: readonly WorkspacePreset__Output[],
    isDraftGroup = false,
  ) => {
    if (items.length === 0) return null;
    return (
      <div key={groupKey} className="space-y-0.5">
        <div className="flex items-center justify-between gap-2 px-2 pt-3 pb-1 text-[11px] font-medium text-muted-foreground first:pt-1.5">
          <span className="min-w-0 truncate">{label}</span>
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] opacity-80">
            {isDraftGroup ? (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-muted-foreground/45"
              />
            ) : null}
            <span>{items.length}</span>
          </span>
        </div>

        {items.map((ws) => {
          const wsNodeId = scopedData.presetNodeById[ws.workspaceId];
          const wsDevice = wsNodeId ? devicesById[wsNodeId] : undefined;
          const wsNodeSessions =
            wsNodeId && sessionsByNode[wsNodeId] ? sessionsByNode[wsNodeId] : sessions;
          const meta = resolveWorkspaceMeta(
            ws,
            (wsNodeId ? localMetaByNode[wsNodeId]?.[ws.workspaceId] : undefined) ??
              localMetaByWorkspaceId?.[ws.workspaceId],
          );
          const related = resolveWorkspaceSessions(ws, wsNodeSessions, projectsById);
          const activity = deriveWorkspaceActivityState(
            related,
            pendingApprovalBySession,
            sessionReadSeq,
          );
          const runningCnt = related.filter(
            (s) => s.turnStatus === 'TURN_STATUS_RUNNING',
          ).length;
          const attnCnt = related.filter(
            (s) =>
              (pendingApprovalBySession[s.sessionId] ?? 0) > 0 ||
              s.turnStatus === 'TURN_STATUS_FAILED',
          ).length;

          const metaParts = [
            ws.repoIds.length > 0
              ? t('common.projectCount', { count: ws.repoIds.length })
              : t('common.unlinkedProjects'),
          ];
          if (runningCnt > 0) metaParts.push(t('common.runningCount', { count: runningCnt }));
          else if (attnCnt > 0) metaParts.push(t('common.attentionCount', { count: attnCnt }));

          const updatedMs =
            Number.parseInt(String(ws.updatedUnixMs || ws.createdUnixMs || '0'), 10) || 0;
          const relativeTime =
            locale === 'zh-CN'
              ? formatRelativeTime(updatedMs)
              : formatRelativeTimeIntl(updatedMs, { locale }) || t('common.justNow');
          const isSelected = ws.workspaceId === activeWsId;

          return (
            <button
              key={wsNodeId ? `${wsNodeId}::${ws.workspaceId}` : ws.workspaceId}
              type="button"
              data-slot="workspace-sidebar-row"
              data-workspace-id={ws.workspaceId}
              data-node-id={wsNodeId || undefined}
              aria-current={isSelected ? 'page' : undefined}
              onClick={() => handleSelectWorkspace(ws.workspaceId)}
              onMouseEnter={(event) => listHoverPlate.moveTo(event.currentTarget)}
              onFocus={(event) => listHoverPlate.moveTo(event.currentTarget)}
              className={cn(
                'relative z-[1] flex h-[54px] w-full cursor-pointer flex-col justify-center gap-0.5 rounded-lg pr-2.5 pl-3 text-left tx-fast',
                isSelected && 'bg-sidebar-accent',
              )}
            >
              <StatusSpine
                tone={spineToneForActivity(activity)}
                pulse={activity === 'running'}
                className="top-2.5 bottom-2.5"
              />
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                  {ws.name}
                </span>
                <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                  {relativeTime}
                </span>
              </div>
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                {showDeviceBadges && wsDevice ? (
                  <ProjectDeviceBadge
                    device={wsDevice}
                    compact
                    dataSlot="workspace-sidebar-device-badge"
                  />
                ) : null}
                <span className="min-w-0 flex-1 truncate">{metaParts.join(' · ')}</span>
                {meta.pinned ? (
                  <Pin
                    className="size-3 shrink-0 text-muted-foreground/70"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  const hasAnyMatches =
    grouped.pinned.length > 0 || grouped.active.length > 0 || grouped.drafts.length > 0;

  return (
    <aside
      data-slot="workspace-sidebar-panel"
      data-integrated={integrated ? 'true' : 'false'}
      data-in-drawer={inDrawer ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      aria-label={t('sidebar.listAria')}
      style={!inDrawer && !integrated ? { width: sidebarWidth } : undefined}
      className={cn(
        'contain-panel flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground select-none',
        isPeek
          ? cn(
              floatingShellVariants({ surface: 'sidebar' }),
              'h-full w-full',
            )
          : integrated
            ? 'relative h-full min-w-0 w-full'
            : inDrawer
              ? 'h-full w-full'
              : 'h-full shrink-0 border-r border-sidebar-border',
        className,
      )}
    >
      {integrated ? (
        <div
          aria-hidden="true"
          className={cn('verdor-drag-region shrink-0', isElectron ? 'h-[52px]' : 'h-12')}
        />
      ) : null}

      {/* 1. 顶栏：纯净 Verdor 字标 + 新建工作区按钮 */}
      <div
        data-slot="workspace-sidebar-header"
        className={cn(
          'flex shrink-0 items-center justify-between',
          enableHeaderDragRegion && 'verdor-drag-region',
          integrated ? 'mb-2 h-8 pl-1 pr-2.5' : showTrafficLightSpacer ? 'h-[52px] px-3' : 'h-12 px-3',
        )}
        style={
          enableHeaderDragRegion
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className={cn(
            'flex items-center py-1 select-none',
            !integrated && 'px-1',
            showTrafficLightSpacer && 'pl-[80px]',
          )}
        >
          <span className="verdor-brand-script text-foreground">Verdor</span>
        </div>

        <div
          className="flex shrink-0 items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <Popover open={plusMenuOpen} onOpenChange={setPlusMenuOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  data-slot="workspace-new-btn"
                  className={cn(
                    'flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground/80 tx-fast hover:bg-sidebar-accent hover:text-foreground',
                    plusMenuOpen && 'bg-sidebar-accent text-foreground',
                  )}
                  aria-label={t('common.create')}
                  title={t('common.create')}
                />
              }
            >
              <Plus className="size-4" strokeWidth={1.75} />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              data-slot="projects-sidebar-plus-menu"
              className="w-[186px] p-1.5 select-none"
            >
              <div className="flex flex-col gap-0.5">
                <PopoverActionRow
                  data-slot="projects-sidebar-plus-new-tag"
                  icon={<Tag className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />}
                  onClick={handlePlusNewTag}
                >
                  {t('sidebar.plusNewTag')}
                </PopoverActionRow>
                <PopoverActionRow
                  data-slot="projects-sidebar-plus-add-repo"
                  icon={<FolderPlus className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />}
                  onClick={handlePlusAddRepo}
                >
                  {t('sidebar.plusAddProject')}
                </PopoverActionRow>
                <PopoverActionRow
                  data-slot="projects-sidebar-plus-new-ws"
                  icon={<Folders className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />}
                  onClick={handlePlusNewWorkspace}
                >
                  {t('sidebar.plusNewWorkspace')}
                </PopoverActionRow>
              </div>
            </PopoverContent>
          </Popover>

          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-emphasis tx-fast hover:bg-sidebar-accent"
              aria-label={t('sidebar.pinSidebar')}
              title={t('sidebar.pinSidebar')}
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : integrated ? null : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              aria-label={t('common.collapseSidebar')}
              title={t('common.collapseSidebarTitle', { shortcut: '⌘\\' })}
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 搜索框 */}
      <div className={integrated ? 'shrink-0 pl-1 pr-2 pb-1.5' : 'shrink-0 px-2.5 pb-2'}>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.stopPropagation();
                setQuery('');
              }
            }}
            placeholder={t('popover.searchWorkspacesOrProjectsPlaceholder')}
            aria-label={t('popover.searchWorkspacesOrProjectsAria')}
            className={cn(
              'h-8 w-full select-text border border-sidebar-border pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
              integrated ? 'rounded-lg bg-transparent' : 'rounded-md bg-background',
            )}
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-2.5 cursor-pointer font-mono text-[10.5px] font-medium text-muted-foreground/80 tx-fast hover:text-foreground"
            title={t('sidebar.openCommandPaletteTitle', { shortcut: commandPaletteHint })}
            aria-label={t('sidebar.openCommandPaletteAria')}
          >
            {commandPaletteHint}
          </button>
        </div>
      </div>

      {/* 2.5 置顶双管理一级入口：全部项目 + 标签管理（正式能力，无 Beta 标识，永不被工作区搜索隐藏） */}
      <div className={integrated ? 'shrink-0 space-y-0.5 pl-1 pr-2 pb-1' : 'shrink-0 space-y-0.5 px-2.5 pb-1'}>
        <button
          type="button"
          data-slot="projects-sidebar-library-row"
          aria-current={isLibraryActive ? 'page' : undefined}
          onClick={handleSelectLibrary}
          className={cn(
            'flex h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] tx-fast',
            isLibraryActive
              ? 'bg-sidebar-accent font-medium text-foreground'
              : 'text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Folder className="size-[15px] shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">{t('library.allProjects')}</span>
          </span>
          <span
            data-slot="projects-sidebar-library-count"
            className="shrink-0 rounded-full bg-background/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular-nums"
          >
            {registeredRepos.length}
          </span>
        </button>

        <button
          type="button"
          data-slot="projects-sidebar-tags-row"
          aria-current={isTagsActive ? 'page' : undefined}
          onClick={handleSelectTags}
          className={cn(
            'flex h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] tx-fast',
            isTagsActive
              ? 'bg-sidebar-accent font-medium text-foreground'
              : 'text-sidebar-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Tag className="size-[15px] shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">{t('sidebar.tagManagement')}</span>
          </span>
          <span
            data-slot="projects-sidebar-tags-count"
            className="shrink-0 rounded-full bg-background/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular-nums"
          >
            {tagDefinitions.length}
          </span>
        </button>

        <div className="mx-1.5 mt-2 h-px bg-sidebar-border" />
      </div>

      {/* 3. 中部唯一滚动区：虚拟工作区（Beta）三段分组 */}
      <div className={cn('min-h-0 flex-1 overflow-y-auto no-scrollbar py-1', integrated ? 'pl-1 pr-2' : 'px-2')}>
        <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-0.5">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <span className="truncate">{t('common.workspaces')}</span>
            <span
              data-slot="projects-sidebar-ws-beta"
              aria-label={t('common.betaAria')}
              title={t('common.betaTitle')}
              className="inline-flex h-[17px] shrink-0 items-center rounded-sm border border-amber/35 bg-amber/12 px-1.5 font-mono text-[9.5px] font-medium tracking-wider uppercase text-amber"
            >
              Beta
            </span>
          </span>
        </div>
        {loadingPresets && workspacePresets.length === 0 ? (
          <div className="px-2.5 py-6 text-[12px] text-muted-foreground">{t('sidebar.loading')}</div>
        ) : hasAnyMatches ? (
          <div
            ref={listHoverPlate.containerRef}
            onMouseLeave={listHoverPlate.hide}
            className="relative space-y-1"
          >
            <div
              ref={listHoverPlate.plateRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
            />
            {renderGroup('pinned', t('sidebar.groupPinned'), grouped.pinned)}
            {renderGroup('active', t('sidebar.groupActive'), grouped.active)}
            {renderGroup('drafts', t('sidebar.groupDrafts'), grouped.drafts, true)}
          </div>
        ) : query.trim() ? (
          <div className="px-2.5 py-6 text-[12px] text-muted-foreground">
            {t('sidebar.noMatch', { query: query.trim() })}
          </div>
        ) : (
          <div className="space-y-2.5 px-2.5 py-6 text-center">
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {t('sidebar.emptyHint')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(true)}
            >
              {t('canvas.newWorkspaceBtn')}
            </Button>
          </div>
        )}
      </div>

      {/* 4. 固定底部收口区 */}
      <div
        className={
          integrated
            ? 'shrink-0 pl-1 pr-2 pt-2.5 pb-3'
            : 'shrink-0 border-t border-sidebar-border p-2.5'
        }
      >
        <div className="flex items-center justify-between gap-1 rounded-lg px-1 py-0.5">
          <NodeSwitcher
            onOpenNodes={handleOpenNodes}
            onOpenChange={setNodeSwitcherLocked}
          />
          {!integrated ? (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
                aria-label={t('sidebar.toggleTheme')}
                title={t('sidebar.toggleTheme')}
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
                  'flex size-7 cursor-pointer items-center justify-center rounded-md tx-fast hover:bg-sidebar-accent hover:text-foreground',
                  settingsModalOpen
                    ? 'bg-sidebar-accent text-foreground'
                    : 'text-muted-foreground',
                )}
                aria-label={t('sidebar.openSettings')}
                title={t('sidebar.openSettings')}
              >
                <Settings className="size-[15px]" strokeWidth={1.75} />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {canResize ? (
        <ResizeHandle
          orientation="vertical"
          data-sidebar-resize="true"
          aria-label={t('sidebar.resizeAria')}
          title={t('sidebar.resizeAria')}
          onMouseDown={handleStartResize}
          className="absolute top-[52px] right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]"
        />
      ) : null}

      <CreateWorkspaceDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        registeredRepos={registeredRepos}
        reposByNode={scopedData.reposByNode}
        targetNodeId={effectiveScope !== 'all' ? effectiveScope : undefined}
        onSubmit={handleCreateWorkspace}
      />
    </aside>
  );
};
WorkspaceSidebarPanel.displayName = 'WorkspaceSidebarPanel';

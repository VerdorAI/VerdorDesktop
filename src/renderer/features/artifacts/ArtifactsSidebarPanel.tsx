/**
 * `[Renderer]` 全局产物库画布专属 240px 左侧产物导航栏组件（对应 `/nodes/$nodeId/artifacts`）。
 *
 * @remarks
 * 与 {@link @/features/sidebar#SidebarPanel}、{@link @/features/projects#WorkspaceSidebarPanel}
 * 及 {@link @/features/automation#AutomationSidebarPanel} 共享同一套 `WorkbenchShell` 240px 左侧槽位、
 * macOS 红绿灯留白、`ResizeHandle` 拖拽调宽与底部 `NodeSwitcher` 收口。
 * 遵循 `spec/0007`（自然中文类型与状态文案）与 `spec/0008`（语义 Token、连贯 Hover 滑板、默认 `select-none` 壳体）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { m } from 'motion/react';
import {
  CloudOff,
  FileText,
  Globe,
  Laptop,
  Layers,
  Link2,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  hasArtifactsV1Capability,
  type ArtifactSummaryDto,
} from '@shared/types/artifact';
import type { ArtifactsSearch } from '@/app/routes';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import {
  AnchoredContextMenu,
  type ContextMenuActionItem,
} from '@/components/ui/local-file-actions-menu';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { StatusMicroBadge, StatusSpine } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import {
  filterVisibleArtifacts,
  resolveArtifactTypeDisplayName,
} from '@/features/right-side/artifacts/ArtifactList';
import { NodeSwitcher } from '@/features/sidebar';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { isMacPlatform } from '@/lib/keybindings';
import { resolveEffectiveMotionMode, TRANSITION_INSTANT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useArtifactStore } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import {
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出组件属性契约与私有辅助
// ==============================

/** `[Renderer]` {@link ArtifactsSidebarPanel} 组件属性。 */
export interface ArtifactsSidebarPanelProps {
  /** 是否以主壳体一体化模式挂载（紧邻 ActivityBar 右侧）。 */
  readonly integrated?: boolean;
  /** 是否挂载于窄屏抽屉内。 */
  readonly inDrawer?: boolean;
  /** 是否以折叠悬停浮窗（Hover Peek）形态呈现。 */
  readonly isPeek?: boolean;
  readonly onCollapse?: () => void;
  readonly onNavigateDone?: () => void;
  readonly onPinSidebar?: () => void;
  readonly onOverlayLockChange?: (locked: boolean) => void;
  readonly className?: string;
}

function renderTypeIcon(typeName: string, className = 'size-3.5 shrink-0'): React.ReactNode {
  if (typeName === 'document') {
    return <FileText className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'web') {
    return <Globe className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
  return <Puzzle className={className} strokeWidth={1.75} aria-hidden="true" />;
}

// ==============================
// 导出产物专属左侧边栏组件
// ==============================

/**
 * `[Renderer]` 全局「产物」画布专属 240px 左侧产物导航栏。
 */
export const ArtifactsSidebarPanel: React.FC<ArtifactsSidebarPanelProps> = ({
  integrated = false,
  inDrawer = false,
  isPeek = false,
  onCollapse,
  onNavigateDone,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) => {
  const { t, locale } = useAppTranslation('rightSide');
  const navigate = useNavigate();
  const location = useLocation();

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const pushToast = useUiStore((s) => s.pushToast);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const currentDaemonId = useConnectionStore((s) => s.connection.handshake?.daemonId ?? '');
  const isConnected = useConnectionStore((s) => s.connection.status === 'connected');
  const hasArtifactsCapability = useConnectionStore((s) =>
    hasArtifactsV1Capability(s.connection.handshake?.capabilities),
  );
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  const artifacts = useArtifactStore((s) => s.artifacts);
  const loadingList = useArtifactStore((s) => s.loadingList);
  const nextCursor = useArtifactStore((s) => s.nextCursor);
  const filters = useArtifactStore((s) => s.filters);
  const selectedArtifactId = useArtifactStore((s) => s.selectedArtifactId);
  const typesCatalog = useArtifactStore((s) => s.typesCatalog);
  const typesLoaded = useArtifactStore((s) => s.typesLoaded);
  const writingByArtifactId = useArtifactStore((s) => s.writingByArtifactId);
  const holdsByArtifactId = useArtifactStore((s) => s.holdsByArtifactId);
  const offlineCachedOnlyIds = useArtifactStore((s) => s.offlineCachedOnlyIds);
  const unimplemented = useArtifactStore((s) => s.unimplemented);
  const watching = useArtifactStore((s) => s.watching);

  const setFilters = useArtifactStore((s) => s.setFilters);
  const selectArtifact = useArtifactStore((s) => s.selectArtifact);
  const loadArtifacts = useArtifactStore((s) => s.loadArtifacts);
  const loadTypes = useArtifactStore((s) => s.loadTypes);
  const startWatch = useArtifactStore((s) => s.startWatch);
  const markArtifactSeen = useArtifactStore((s) => s.markArtifactSeen);
  const renameArtifact = useArtifactStore((s) => s.renameArtifact);
  const deleteArtifact = useArtifactStore((s) => s.deleteArtifact);

  const searchObj = (location.search ?? {}) as ArtifactsSearch;
  const isTrashView = searchObj.view === 'trash';
  const isUnsupported = !hasArtifactsCapability || unimplemented;

  const [queryInput, setQueryInput] = React.useState(filters.query);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);
  const [contextMenu, setContextMenu] = React.useState<{
    readonly x: number;
    readonly y: number;
    readonly item: ArtifactSummaryDto;
  } | null>(null);

  const listHoverPlate = useHoverPlate();
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  React.useEffect(() => {
    setQueryInput(filters.query);
  }, [filters.query]);

  React.useEffect(() => {
    onOverlayLockChange?.(nodeSwitcherLocked || contextMenu !== null);
  }, [contextMenu, nodeSwitcherLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  const resizeCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  // 防抖触发服务端全文检索，确保全局产物库跨分页命中。
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const nodeKey = activeNodeId || endpointAddress || 'default';
  const activeTypeFilter = filters.typeName;

  // 切换节点或首次进入全局产物页时，确保以全设备范围拉取产物并建立实时订阅。
  React.useEffect(() => {
    if (!isConnected || isUnsupported) return;
    if (filters.scope !== 'all' || filters.sessionId || filters.projectId) {
      setFilters({ scope: 'all', sessionId: '', projectId: '' });
    }
    void loadArtifacts({
      sessionId: '',
      projectId: '',
      typeName: activeTypeFilter,
      query: filters.query,
      onlyDeleted: false,
      includeDeleted: false,
    });
    if (!typesLoaded) {
      void loadTypes(workspaceRoot);
    }
    if (!watching) {
      void startWatch();
    }
  }, [
    activeTypeFilter,
    isConnected,
    isUnsupported,
    loadArtifacts,
    loadTypes,
    nodeKey,
    startWatch,
    typesLoaded,
    watching,
    workspaceRoot,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const showTrafficLightSpacer =
    isElectron && isMacPlatform() && !isWindowFullscreen && !integrated;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? '⌘K' : 'Ctrl+K'),
    [],
  );
  const canResize = !inDrawer && !isPeek;

  const handleStartResize = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!canResize) return;
      event.preventDefault();
      const offset = integrated ? ACTIVITY_BAR_WIDTH : 0;
      const onMove = (moveEvent: MouseEvent) => {
        const clamped = Math.min(
          SIDEBAR_WIDTH_MAX,
          Math.max(SIDEBAR_WIDTH_MIN, Math.round(moveEvent.clientX - offset)),
        );
        setSidebarWidth(clamped);
      };
      const cleanup = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', cleanup);
        resizeCleanupRef.current = null;
      };
      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', cleanup);
    },
    [canResize, integrated, setSidebarWidth],
  );

  const visibleItems = React.useMemo(
    () =>
      filterVisibleArtifacts({
        artifacts,
        typeFilter: filters.typeName,
        query: queryInput,
        scope: 'all',
      }),
    [artifacts, filters.typeName, queryInput],
  );

  const unreadItems = React.useMemo(
    () => visibleItems.filter((item) => item.headVersion > item.seenVersion),
    [visibleItems],
  );
  const regularItems = React.useMemo(
    () => visibleItems.filter((item) => item.headVersion <= item.seenVersion),
    [visibleItems],
  );

  React.useEffect(() => {
    listHoverPlate.hide();
  }, [listHoverPlate.hide, filters.typeName, queryInput, visibleItems.length]);

  const typeOptions = React.useMemo(() => {
    const options: Array<{ readonly value: string; readonly label: string }> = [
      { value: '', label: t('artifacts.filters.allTypes') },
      { value: 'document', label: t('artifacts.types.document') },
      { value: 'web', label: t('artifacts.types.web') },
    ];
    const seen = new Set<string>(['', 'document', 'web']);
    for (const desc of typesCatalog) {
      const name = desc.typeName.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      options.push({
        value: name,
        label: desc.displayName?.trim() || t('artifacts.types.custom'),
      });
    }
    for (const item of artifacts) {
      const name = item.typeName.trim();
      if (!name || seen.has(name) || item.deletedUnixMs > 0) continue;
      seen.add(name);
      options.push({
        value: name,
        label: resolveArtifactTypeDisplayName(name, typesCatalog, t),
      });
    }
    return options;
  }, [artifacts, t, typesCatalog]);

  const handleQueryChange = React.useCallback(
    (nextQuery: string) => {
      setQueryInput(nextQuery);
      setFilters({ scope: 'all', sessionId: '', projectId: '', query: nextQuery });
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        void loadArtifacts({
          sessionId: '',
          projectId: '',
          typeName: useArtifactStore.getState().filters.typeName,
          query: nextQuery,
          onlyDeleted: false,
          includeDeleted: false,
        });
      }, 180);
    },
    [loadArtifacts, setFilters],
  );

  const handleTypeFilterChange = React.useCallback(
    (nextType: string) => {
      setFilters({ scope: 'all', sessionId: '', projectId: '', typeName: nextType });
      void loadArtifacts({
        sessionId: '',
        projectId: '',
        typeName: nextType,
        query: queryInput,
        onlyDeleted: false,
        includeDeleted: false,
      });
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/artifacts' as never,
          params: { nodeId: activeNodeId } as never,
          search: {
            ...(selectedArtifactId ? { artifact: selectedArtifactId } : {}),
            ...(nextType ? { type: nextType } : {}),
            ...(isTrashView ? { view: 'trash' as const } : {}),
          } as never,
          replace: true,
        });
      }
    },
    [activeNodeId, isTrashView, loadArtifacts, navigate, queryInput, selectedArtifactId, setFilters],
  );

  const handleResetFilters = React.useCallback(() => {
    setQueryInput('');
    setFilters({ scope: 'all', sessionId: '', projectId: '', typeName: '', query: '' });
    void loadArtifacts({
      sessionId: '',
      projectId: '',
      typeName: '',
      query: '',
      onlyDeleted: false,
      includeDeleted: false,
    });
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId/artifacts' as never,
        params: { nodeId: activeNodeId } as never,
        search: {
          ...(selectedArtifactId ? { artifact: selectedArtifactId } : {}),
        } as never,
        replace: true,
      });
    }
  }, [activeNodeId, loadArtifacts, navigate, selectedArtifactId, setFilters]);

  const handleRefresh = React.useCallback(() => {
    if (isUnsupported) return;
    void loadArtifacts({
      sessionId: '',
      projectId: '',
      typeName: filters.typeName,
      query: queryInput,
      onlyDeleted: false,
      includeDeleted: false,
    });
  }, [filters.typeName, isUnsupported, loadArtifacts, queryInput]);

  const handleLoadMore = React.useCallback(() => {
    if (!nextCursor) return;
    void loadArtifacts(
      {
        sessionId: '',
        projectId: '',
        typeName: filters.typeName,
        query: queryInput,
        cursor: nextCursor,
        onlyDeleted: false,
        includeDeleted: false,
      },
      { append: true },
    );
  }, [filters.typeName, loadArtifacts, nextCursor, queryInput]);

  const handleToggleTrash = React.useCallback(() => {
    if (!activeNodeId || isUnsupported) return;
    void navigate({
      to: '/nodes/$nodeId/artifacts' as never,
      params: { nodeId: activeNodeId } as never,
      search: (isTrashView
        ? {
            ...(selectedArtifactId ? { artifact: selectedArtifactId } : {}),
            ...(filters.typeName ? { type: filters.typeName } : {}),
          }
        : {
            ...(selectedArtifactId ? { artifact: selectedArtifactId } : {}),
            ...(filters.typeName ? { type: filters.typeName } : {}),
            view: 'trash',
          }) as never,
      replace: true,
    });
    onNavigateDone?.();
  }, [activeNodeId, filters.typeName, isTrashView, isUnsupported, navigate, onNavigateDone, selectedArtifactId]);

  const handleSelectArtifact = React.useCallback(
    (item: ArtifactSummaryDto) => {
      selectArtifact(item.artifactId, null);
      if (item.headVersion > item.seenVersion) {
        void markArtifactSeen(item.artifactId, item.headVersion);
      }
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/artifacts' as never,
          params: { nodeId: activeNodeId } as never,
          search: {
            artifact: item.artifactId,
            ...(filters.typeName ? { type: filters.typeName } : {}),
          } as never,
          replace: true,
        });
      }
      onNavigateDone?.();
    },
    [activeNodeId, filters.typeName, markArtifactSeen, navigate, onNavigateDone, selectArtifact],
  );

  const handleRename = React.useCallback(
    async (artifactId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      try {
        const updated = await renameArtifact({ artifactId, title: trimmed });
        if (updated) {
          pushToast(t('artifacts.toasts.renamed'));
        }
      } catch (err) {
        pushToast(
          t('artifacts.toasts.actionFailed', {
            reason: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
      }
    },
    [pushToast, renameArtifact, t],
  );

  const handleDelete = React.useCallback(
    async (item: ArtifactSummaryDto) => {
      try {
        const deleted = await deleteArtifact({ artifactId: item.artifactId });
        if (deleted) {
          if (selectedArtifactId === item.artifactId) {
            selectArtifact(null, null);
          }
          pushToast(t('artifacts.toasts.deleted'));
        }
      } catch (err) {
        pushToast(
          t('artifacts.toasts.actionFailed', {
            reason: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
      }
    },
    [deleteArtifact, pushToast, selectArtifact, selectedArtifactId, t],
  );

  const handleOpenSourceSession = React.useCallback(
    (item: ArtifactSummaryDto) => {
      const targetSessionId = (item.latestSessionId || item.creatorSessionId || '').trim();
      if (!activeNodeId || !targetSessionId) return;
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId' as never,
        params: { nodeId: activeNodeId, sessionId: targetSessionId } as never,
      });
      onNavigateDone?.();
    },
    [activeNodeId, navigate, onNavigateDone],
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

  const contextMenuItems = React.useMemo<ContextMenuActionItem[]>(() => {
    if (!contextMenu) return [];
    const target = contextMenu.item;
    const sourceSid = (target.latestSessionId || target.creatorSessionId || '').trim();
    const items: ContextMenuActionItem[] = [
      {
        kind: 'item',
        id: 'rename',
        label: t('artifacts.actions.rename'),
        icon: <Pencil className="size-3.5 text-muted-foreground" strokeWidth={1.75} />,
        dataSlot: 'artifacts-sidebar-context-rename',
        onSelect: () => {
          setRenamingId(target.artifactId);
        },
      },
    ];
    if (sourceSid && activeNodeId) {
      items.push({
        kind: 'item',
        id: 'open-session',
        label: t('artifacts.global.openSourceSession'),
        icon: <MessageSquare className="size-3.5 text-muted-foreground" strokeWidth={1.75} />,
        dataSlot: 'artifacts-sidebar-context-session',
        onSelect: () => {
          handleOpenSourceSession(target);
        },
      });
    }
    items.push(
      {
        kind: 'separator',
        id: 'sep-1',
      },
      {
        kind: 'item',
        id: 'delete',
        label: t('artifacts.actions.delete'),
        icon: <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />,
        dataSlot: 'artifacts-sidebar-context-delete',
        onSelect: () => {
          void handleDelete(target);
        },
      },
    );
    return items;
  }, [activeNodeId, contextMenu, handleDelete, handleOpenSourceSession, t]);

  const openMenuForButton = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, item: ArtifactSummaryDto) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      setContextMenu({
        x: rect.right,
        y: rect.bottom + 4,
        item,
      });
    },
    [],
  );

  const writingTransition =
    effectiveMotionMode === 'full'
      ? { duration: 0.08, ease: 'easeOut' as const }
      : TRANSITION_INSTANT;

  const hasActiveFilter = Boolean(filters.typeName.trim() || queryInput.trim());

  const renderGroup = (label: string, items: readonly ArtifactSummaryDto[]) => {
    if (items.length === 0) return null;
    return (
      <div key={label} className="space-y-0.5">
        <div className="flex items-center justify-between px-2 pt-3 pb-1 text-[11px] font-medium text-muted-foreground first:pt-1.5">
          <span>{label}</span>
          <span className="font-mono text-[10.5px] opacity-80">{items.length}</span>
        </div>

        {items.map((item) => {
          const isSelected = !isTrashView && selectedArtifactId === item.artifactId;
          const hasUnread = item.headVersion > item.seenVersion;
          const writing = writingByArtifactId[item.artifactId];
          const isWriting = Boolean(writing?.live);
          const activeHold = holdsByArtifactId[item.artifactId] ?? item.activeHold;
          const isOfflineCached = Boolean(offlineCachedOnlyIds[item.artifactId]);
          const isRemoteSource = Boolean(
            item.daemonId && currentDaemonId && item.daemonId !== currentDaemonId,
          );
          const typeLabel = resolveArtifactTypeDisplayName(item.typeName, typesCatalog, t);
          const isRenaming = renamingId === item.artifactId;
          const spineTone = isWriting
            ? 'primary'
            : activeHold
              ? 'amber'
              : isSelected || hasUnread
                ? 'primary'
                : 'none';

          return (
            <div
              key={item.artifactId}
              data-slot="artifacts-sidebar-item"
              data-artifact-id={item.artifactId}
              data-selected={isSelected ? 'true' : 'false'}
              data-unread={hasUnread ? 'true' : 'false'}
              onMouseEnter={(event) => listHoverPlate.moveTo(event.currentTarget)}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setContextMenu({ x: event.clientX, y: event.clientY, item });
              }}
              className={cn(
                'group relative z-[1] flex flex-col gap-1 rounded-lg py-2 pr-2 pl-3 tx-fast',
                isSelected && 'bg-sidebar-accent',
              )}
            >
              <StatusSpine
                tone={spineTone}
                pulse={isWriting}
                className="top-2.5 bottom-2.5"
              />

              <div className="flex items-start gap-1.5">
                <button
                  type="button"
                  data-slot="artifacts-sidebar-select-btn"
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() => handleSelectArtifact(item)}
                  onFocus={(event) => listHoverPlate.moveTo(event.currentTarget.closest('[data-slot="artifacts-sidebar-item"]') as HTMLElement | null ?? event.currentTarget)}
                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left focus:outline-none"
                >
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                    {renderTypeIcon(
                      item.typeName,
                      cn('size-3.5 shrink-0', isSelected ? 'text-primary' : 'text-muted-foreground'),
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {hasUnread ? (
                        <span
                          data-slot="artifacts-sidebar-unread-dot"
                          aria-label={t('artifacts.badges.unreadDotAria')}
                          title={t('artifacts.badges.newVersion')}
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                        />
                      ) : null}

                      {isRenaming ? (
                        <InlineTitleEditor
                          initialValue={item.title}
                          placeholder={t('artifacts.actions.renamePlaceholder')}
                          ariaLabel={t('artifacts.actions.renameTitle')}
                          onCommit={(next) => {
                            setRenamingId(null);
                            const trimmed = next.trim();
                            if (trimmed && trimmed !== item.title) {
                              void handleRename(item.artifactId, trimmed);
                            }
                          }}
                          onCancel={() => setRenamingId(null)}
                          inputClassName="h-6 px-1.5 text-[12.5px] font-medium"
                        />
                      ) : (
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate text-[12.5px] leading-snug',
                            hasUnread || isSelected
                              ? 'font-medium text-foreground'
                              : 'text-foreground/90',
                          )}
                          title={item.title}
                        >
                          {item.title}
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="truncate rounded-sm bg-muted/70 px-1.5 py-px text-[10px] text-foreground/80">
                        {typeLabel}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular">
                        {t('artifacts.badges.versionTag', { version: item.headVersion })}
                      </span>
                      {item.openCommentCount > 0 ? (
                        <span
                          title={t('artifacts.badges.commentCount', {
                            count: item.openCommentCount,
                          })}
                          className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] text-primary tabular"
                        >
                          <MessageSquare className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                          <span>{item.openCommentCount}</span>
                        </span>
                      ) : null}
                      {item.updatedUnixMs > 0 ? (
                        <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground/80 tabular">
                          {formatRelativeTimeIntl(item.updatedUnixMs, { locale })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>

                {!isRenaming ? (
                  <button
                    type="button"
                    data-slot="artifacts-sidebar-item-menu-btn"
                    aria-label={t('artifacts.actions.moreActions')}
                    onClick={(event) => openMenuForButton(event, item)}
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-background/80 hover:text-foreground"
                  >
                    <MoreHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              {isWriting || activeHold || isRemoteSource || isOfflineCached || item.linkedRelativePath ? (
                <div className="flex flex-wrap items-center gap-1 pl-6">
                  {isWriting ? (
                    <m.span
                      initial={effectiveMotionMode === 'full' ? { opacity: 0.35 } : false}
                      animate={{ opacity: 1 }}
                      transition={writingTransition}
                      className="inline-flex"
                    >
                      <StatusMicroBadge tone="primary" pulseDot>
                        {writing?.place
                          ? t('artifacts.badges.writingWithPlace', { place: writing.place })
                          : t('artifacts.badges.writing')}
                      </StatusMicroBadge>
                    </m.span>
                  ) : null}

                  {activeHold ? (
                    <StatusMicroBadge tone="amber">
                      {t('artifacts.badges.held')}
                    </StatusMicroBadge>
                  ) : null}

                  {isRemoteSource ? (
                    <StatusMicroBadge
                      tone="lapis"
                      icon={<Laptop className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                    >
                      {t('artifacts.badges.remoteSource')}
                    </StatusMicroBadge>
                  ) : null}

                  {isOfflineCached ? (
                    <StatusMicroBadge
                      tone="amber"
                      icon={<CloudOff className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                    >
                      {t('artifacts.badges.offlineCached')}
                    </StatusMicroBadge>
                  ) : null}

                  {item.linkedRelativePath ? (
                    <StatusMicroBadge
                      tone="muted"
                      icon={<Link2 className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                    >
                      {t('artifacts.badges.linkedFile')}
                    </StatusMicroBadge>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <aside
      data-slot="artifacts-sidebar-panel"
      data-integrated={integrated ? 'true' : 'false'}
      data-in-drawer={inDrawer ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      aria-label={t('artifacts.global.sidebarAria')}
      style={!inDrawer && !integrated ? { width: sidebarWidth } : undefined}
      className={cn(
        'contain-panel flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground select-none',
        isPeek
          ? cn(floatingShellVariants({ surface: 'sidebar' }), 'h-full w-full')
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

      {/* 1. 顶栏：纯净 Verdor 字标 + 回收站 / 刷新快捷按钮 */}
      <div
        data-slot="artifacts-sidebar-header"
        className={cn(
          'flex shrink-0 items-center justify-between px-3',
          enableHeaderDragRegion && 'verdor-drag-region',
          integrated ? 'mb-2 h-8' : showTrafficLightSpacer ? 'h-[52px]' : 'h-12',
        )}
        style={
          enableHeaderDragRegion
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className={cn(
            'flex items-center px-1 py-1 select-none',
            showTrafficLightSpacer && 'pl-[80px]',
          )}
        >
          <span className="verdor-brand-script text-foreground">Verdor</span>
        </div>

        <div
          className="flex shrink-0 items-center gap-0.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            data-slot="artifacts-sidebar-trash-btn"
            disabled={isUnsupported}
            aria-pressed={isTrashView}
            onClick={handleToggleTrash}
            className={cn(
              'flex size-7 cursor-pointer items-center justify-center rounded-md tx-fast disabled:cursor-not-allowed disabled:opacity-40',
              isTrashView
                ? 'bg-sidebar-accent text-foreground'
                : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
            )}
            aria-label={
              isTrashView ? t('artifacts.global.closeTrash') : t('artifacts.global.openTrash')
            }
            title={
              isTrashView ? t('artifacts.global.closeTrash') : t('artifacts.global.openTrash')
            }
          >
            <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-slot="artifacts-sidebar-refresh-btn"
            disabled={isUnsupported || loadingList}
            onClick={handleRefresh}
            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            aria-label={t('artifacts.actions.refresh')}
            title={t('artifacts.actions.refresh')}
          >
            <RefreshCw
              className={cn('size-3.5', loadingList && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>

          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-primary tx-fast hover:bg-sidebar-accent"
              aria-label={t('artifacts.global.pinSidebar')}
              title={t('artifacts.global.pinSidebar')}
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : integrated ? null : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              aria-label={t('artifacts.global.collapseSidebar')}
              title={t('artifacts.global.collapseSidebarTitle')}
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* 2. 搜索框 + 轻量类型筛选胶囊条 */}
      <div
        className={
          integrated ? 'shrink-0 space-y-2 px-2 pb-2' : 'shrink-0 space-y-2 px-2.5 pb-2'
        }
      >
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="text"
            value={queryInput}
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && queryInput) {
                event.stopPropagation();
                handleQueryChange('');
              }
            }}
            placeholder={t('artifacts.filters.searchPlaceholder')}
            aria-label={t('artifacts.filters.searchAria')}
            className={cn(
              'h-8 w-full select-text border border-sidebar-border pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
              integrated ? 'rounded-lg bg-transparent' : 'rounded-md bg-background',
            )}
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-2.5 cursor-pointer font-mono text-[10.5px] font-medium text-muted-foreground/80 tx-fast hover:text-foreground"
            title={t('artifacts.global.commandPaletteTitle', { shortcut: commandPaletteHint })}
            aria-label={t('artifacts.global.commandPaletteAria')}
          >
            {commandPaletteHint}
          </button>
        </div>

        <div
          data-slot="artifacts-sidebar-type-filters"
          role="group"
          aria-label={t('artifacts.filters.allTypes')}
          className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-0.5"
        >
          {typeOptions.map((opt) => {
            const active = filters.typeName === opt.value;
            return (
              <button
                key={opt.value || '__all__'}
                type="button"
                data-slot="artifacts-sidebar-type-chip"
                data-type-filter={opt.value || 'all'}
                aria-pressed={active}
                onClick={() => handleTypeFilterChange(opt.value)}
                className={cn(
                  'inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-2 text-[11px] font-medium tx-fast',
                  active
                    ? 'bg-primary/12 text-primary'
                    : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 中部唯一滚动区：全部产物列表（未读更新优先置顶分组） */}
      <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar px-2 py-1">
        {isUnsupported ? (
          <div className="px-2.5 py-6 text-[12px] leading-relaxed text-muted-foreground">
            {t('artifacts.global.unsupportedSidebar')}
          </div>
        ) : loadingList && artifacts.length === 0 ? (
          <div className="px-2.5 py-6 text-[12px] text-muted-foreground">
            {t('shell.loadingArtifacts')}
          </div>
        ) : visibleItems.length > 0 ? (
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
            {unreadItems.length > 0 ? (
              <>
                {renderGroup(t('artifacts.global.groupUnread'), unreadItems)}
                {renderGroup(t('artifacts.global.groupRecent'), regularItems)}
              </>
            ) : (
              renderGroup(t('artifacts.global.groupRecent'), visibleItems)
            )}

            {nextCursor ? (
              <div className="pt-2 pb-1 text-center">
                <button
                  type="button"
                  data-slot="artifacts-sidebar-load-more-btn"
                  disabled={loadingList}
                  onClick={handleLoadMore}
                  className="inline-flex h-7 cursor-pointer items-center rounded-md px-3 text-[11.5px] text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground disabled:opacity-50"
                >
                  {t('artifacts.actions.loadMore')}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div
            data-slot="artifacts-sidebar-empty"
            className="flex flex-col items-center gap-2 px-3 py-8 text-center"
          >
            <Layers
              className="size-5 text-muted-foreground/60"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {hasActiveFilter
                ? t('artifacts.empty.noMatchDescription')
                : t('artifacts.empty.title')}
            </p>
            {hasActiveFilter ? (
              <button
                type="button"
                data-slot="artifacts-sidebar-reset-filters-btn"
                onClick={handleResetFilters}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast hover:bg-accent"
              >
                {t('artifacts.empty.resetFilters')}
              </button>
            ) : null}
          </div>
        )}
      </div>

      {/* 4. 固定底部收口区 */}
      <div
        className={
          integrated
            ? 'shrink-0 px-2 pt-2.5 pb-3'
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
                aria-label={t('artifacts.global.toggleThemeAria')}
                title={t('artifacts.global.toggleThemeAria')}
              >
                {resolvedTheme === 'dark' ? (
                  <Sun className="size-[15px]" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Moon className="size-[15px]" strokeWidth={1.75} aria-hidden="true" />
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
                aria-label={t('artifacts.global.openSettingsAria')}
                title={t('artifacts.global.openSettingsAria')}
              >
                <Settings className="size-[15px]" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {canResize ? (
        <ResizeHandle
          orientation="vertical"
          data-sidebar-resize="true"
          aria-label={t('artifacts.global.resizeSidebar')}
          title={t('artifacts.global.resizeSidebar')}
          onMouseDown={handleStartResize}
          className="absolute top-[52px] right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]"
        />
      ) : null}

      <AnchoredContextMenu
        open={contextMenu !== null}
        anchorPoint={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        caption={contextMenu?.item.title}
        items={contextMenuItems}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setContextMenu(null);
          }
        }}
      />
    </aside>
  );
};
ArtifactsSidebarPanel.displayName = 'ArtifactsSidebarPanel';

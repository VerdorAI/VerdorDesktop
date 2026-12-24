/**
 * `[Renderer]` 幽篁全局「产物」双栏工作台画布组件（`/nodes/$nodeId/artifacts`，对应 `design/0071`）。
 *
 * @remarks
 * - 与左侧 240px 专属 {@link ArtifactsSidebarPanel} 协同：左侧提供全设备产物浏览、筛选与快捷操作，
 *   右侧主画布以宽敞全幅空间承接文档直编、交互网页沙箱、开放插件查看器、版本历史、服务端真实 Diff、
 *   原始文件视图与 30 天回收站；
 * - 支持 URL 深链 `?artifact=<id>&version=<v>&view=viewer|history|diff|raw|trash&type=<typeName>`，
 *   并提供「前往来源对话」直达链路连接回原对话上下文；
 * - 连接未宣告 `artifacts.v1` 能力位的旧版后台服务时，呈现柔和只读升级提示而不触发异常或报错。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  ArrowUpRight,
  ChevronDown,
  CloudOff,
  Eye,
  FileCode2,
  FileText,
  GitCompareArrows,
  Globe,
  History,
  Layers,
  MessageSquare,
  PanelLeftOpen,
  Pencil,
  Puzzle,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  buildCanonicalArtifactRef,
  computeArtifactOriginHash,
  hasArtifactsV1Capability,
  type ArtifactSummaryDto,
} from '@shared/types/artifact';
import type { ArtifactsCanvasView, ArtifactsSearch } from '@/app/routes';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { ArtifactDiffView } from '@/features/right-side/artifacts/ArtifactDiffView';
import { ArtifactFallbackView } from '@/features/right-side/artifacts/ArtifactFallbackView';
import { filterVisibleArtifacts } from '@/features/right-side/artifacts/ArtifactList';
import { ArtifactTrashDrawer } from '@/features/right-side/artifacts/ArtifactTrashDrawer';
import { ArtifactVersionHistory } from '@/features/right-side/artifacts/ArtifactVersionHistory';
import { DocumentArtifactViewer } from '@/features/right-side/artifacts/DocumentArtifactViewer';
import { PluginArtifactViewer } from '@/features/right-side/artifacts/PluginArtifactViewer';
import { WebArtifactViewer } from '@/features/right-side/artifacts/WebArtifactViewer';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  artifactVersionDetailKey,
  commentTargetKey,
  useArtifactStore,
} from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { MOBILE_BREAKPOINT_PX, useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 私有常量与类型图标辅助
// ==============================

type DetailSubView = Exclude<ArtifactsCanvasView, 'trash'>;

const NARROW_SIDEBAR_BREAKPOINT = 1024;
const EMPTY_FILES = Object.freeze([]) as readonly never[];
const EMPTY_VERSIONS = Object.freeze([]) as readonly never[];
const EMPTY_THREADS = Object.freeze([]) as readonly never[];

function renderDetailTypeIcon(typeName: string): React.ReactNode {
  if (typeName === 'document') {
    return <FileText className="size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'web') {
    return <Globe className="size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <Puzzle className="size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />;
}

// ==============================
// 导出全局产物画布组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/artifacts` 路由挂载的全局「产物」工作台画布。
 */
export const ArtifactsCanvas: React.FC = () => {
  const { t } = useAppTranslation('rightSide');
  const location = useLocation();
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const isConnected = useConnectionStore((s) => s.connection.status === 'connected');
  const hasArtifactsCapability = useConnectionStore((s) =>
    hasArtifactsV1Capability(s.connection.handshake?.capabilities),
  );
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);
  const artifactWebOfflineOnly = useUiStore((s) => s.artifactWebOfflineOnly);
  const setArtifactWebOfflineOnly = useUiStore((s) => s.setArtifactWebOfflineOnly);

  const artifacts = useArtifactStore((s) => s.artifacts);
  const artifactsById = useArtifactStore((s) => s.artifactsById);
  const loadingList = useArtifactStore((s) => s.loadingList);
  const filters = useArtifactStore((s) => s.filters);
  const selectedArtifactId = useArtifactStore((s) => s.selectedArtifactId);
  const selectedVersion = useArtifactStore((s) => s.selectedVersion);
  const versionsByArtifactId = useArtifactStore((s) => s.versionsByArtifactId);
  const versionDetailByKey = useArtifactStore((s) => s.versionDetailByKey);
  const offlineCachedOnlyIds = useArtifactStore((s) => s.offlineCachedOnlyIds);
  const writingByArtifactId = useArtifactStore((s) => s.writingByArtifactId);
  const holdsByArtifactId = useArtifactStore((s) => s.holdsByArtifactId);
  const typesCatalog = useArtifactStore((s) => s.typesCatalog);
  const typesLoaded = useArtifactStore((s) => s.typesLoaded);
  const commentsByTargetKey = useArtifactStore((s) => s.commentsByTargetKey);
  const blockedRequestsByOrigin = useArtifactStore((s) => s.blockedRequestsByOrigin);
  const unimplemented = useArtifactStore((s) => s.unimplemented);
  const watching = useArtifactStore((s) => s.watching);

  const setFilters = useArtifactStore((s) => s.setFilters);
  const selectArtifact = useArtifactStore((s) => s.selectArtifact);
  const loadArtifacts = useArtifactStore((s) => s.loadArtifacts);
  const refreshArtifact = useArtifactStore((s) => s.refreshArtifact);
  const loadArtifactVersions = useArtifactStore((s) => s.loadArtifactVersions);
  const loadArtifactVersion = useArtifactStore((s) => s.loadArtifactVersion);
  const restoreArtifactVersion = useArtifactStore((s) => s.restoreArtifactVersion);
  const renameArtifact = useArtifactStore((s) => s.renameArtifact);
  const deleteArtifact = useArtifactStore((s) => s.deleteArtifact);
  const markArtifactSeen = useArtifactStore((s) => s.markArtifactSeen);
  const loadTypes = useArtifactStore((s) => s.loadTypes);
  const loadCommentThreads = useArtifactStore((s) => s.loadCommentThreads);
  const startWatch = useArtifactStore((s) => s.startWatch);

  const search = (location.search ?? {}) as ArtifactsSearch;
  const isTrashView = search.view === 'trash';
  const isUnsupported = !hasArtifactsCapability || unimplemented;

  const [subView, setSubView] = React.useState<DetailSubView>(() =>
    search.view && search.view !== 'trash' ? search.view : 'viewer',
  );
  const [diffRange, setDiffRange] = React.useState<{
    readonly from: number;
    readonly to: number;
  } | null>(null);
  const [renamingHeader, setRenamingHeader] = React.useState(false);
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const nodeKey = activeNodeId || endpointAddress || 'default';

  // 进入全局产物页时确保全设备产物列表、类型目录与实时事件订阅就绪。
  React.useEffect(() => {
    if (!isConnected || isUnsupported) return;
    if (filters.scope !== 'all' || filters.sessionId || filters.projectId) {
      setFilters({
        scope: 'all',
        sessionId: '',
        projectId: '',
        ...(search.type !== undefined ? { typeName: search.type } : {}),
      });
    } else if (search.type !== undefined && search.type !== filters.typeName) {
      setFilters({ typeName: search.type });
    }
    void loadArtifacts({
      sessionId: '',
      projectId: '',
      typeName: search.type ?? filters.typeName,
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
    isConnected,
    isUnsupported,
    loadArtifacts,
    loadTypes,
    nodeKey,
    search.type,
    startWatch,
    typesLoaded,
    watching,
    workspaceRoot,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // 响应 URL 深链参数 `?artifact=` / `?version=` / `?view=`
  React.useEffect(() => {
    if (search.artifact) {
      const targetVer =
        typeof search.version === 'number' && search.version > 0 ? search.version : null;
      if (selectedArtifactId !== search.artifact || (targetVer !== null && selectedVersion !== targetVer)) {
        selectArtifact(search.artifact, targetVer);
      }
    }
    if (search.view && search.view !== 'trash') {
      setSubView(search.view);
    }
  }, [search.artifact, search.version, search.view, selectArtifact, selectedArtifactId, selectedVersion]);

  const visibleItems = React.useMemo(
    () =>
      filterVisibleArtifacts({
        artifacts,
        typeFilter: filters.typeName,
        query: filters.query,
        scope: 'all',
      }),
    [artifacts, filters.query, filters.typeName],
  );

  const unreadTotalCount = React.useMemo(
    () =>
      artifacts.filter(
        (item) => item.deletedUnixMs <= 0 && item.headVersion > item.seenVersion,
      ).length,
    [artifacts],
  );
  const totalNonDeletedCount = React.useMemo(
    () => artifacts.filter((item) => item.deletedUnixMs <= 0).length,
    [artifacts],
  );

  // 决定当前展示的目标产物：优先 URL 指定 → Store 选中且存活 → 列表首项自动聚焦。
  const requestedId = (search.artifact || selectedArtifactId || '').trim();
  const activeArtifact: ArtifactSummaryDto | null = React.useMemo(() => {
    if (requestedId) {
      const fromMap = artifactsById[requestedId];
      if (fromMap && fromMap.deletedUnixMs <= 0) return fromMap;
      const fromVisible = visibleItems.find((item) => item.artifactId === requestedId);
      if (fromVisible) return fromVisible;
    }
    return visibleItems[0] ?? null;
  }, [artifactsById, requestedId, visibleItems]);

  const activeArtifactId = activeArtifact?.artifactId ?? (requestedId || null);

  // 当列表已加载但 Store 尚无有效选中项时，自动对齐选中首个可见产物，避免进入全局产物页出现空白主区。
  React.useEffect(() => {
    if (isTrashView || isUnsupported) return;
    if (!selectedArtifactId && activeArtifact) {
      selectArtifact(activeArtifact.artifactId, null);
    }
  }, [activeArtifact, isTrashView, isUnsupported, selectArtifact, selectedArtifactId]);

  const effectiveVersion = React.useMemo(() => {
    if (!activeArtifact) return 1;
    if (
      selectedArtifactId === activeArtifact.artifactId &&
      selectedVersion !== null &&
      selectedVersion > 0
    ) {
      return selectedVersion;
    }
    return Math.max(1, activeArtifact.headVersion);
  }, [activeArtifact, selectedArtifactId, selectedVersion]);

  const isHistoricalVersion = Boolean(
    activeArtifact && effectiveVersion < activeArtifact.headVersion,
  );
  const isReadOnly = Boolean(activeArtifact && activeArtifact.deletedUnixMs > 0);

  const activeVersions = activeArtifact
    ? versionsByArtifactId[activeArtifact.artifactId] ?? EMPTY_VERSIONS
    : EMPTY_VERSIONS;
  const activeVersionDetail = activeArtifact
    ? versionDetailByKey[artifactVersionDetailKey(activeArtifact.artifactId, effectiveVersion)] ??
      null
    : null;
  const activeFiles = activeVersionDetail?.files ?? EMPTY_FILES;
  const activeVersionMeta = activeVersionDetail?.versionMeta ?? null;
  const activeHold = activeArtifact
    ? holdsByArtifactId[activeArtifact.artifactId] ?? activeArtifact.activeHold
    : null;
  const activeWriting = activeArtifact ? writingByArtifactId[activeArtifact.artifactId] : undefined;
  const isOfflineCached = Boolean(
    activeArtifact && offlineCachedOnlyIds[activeArtifact.artifactId],
  );
  const activeTypeDescriptor = React.useMemo(() => {
    if (!activeArtifact) return null;
    return typesCatalog.find((entry) => entry.typeName === activeArtifact.typeName) ?? null;
  }, [activeArtifact, typesCatalog]);
  const activeThreads = activeArtifact
    ? commentsByTargetKey[commentTargetKey('ARTIFACT', activeArtifact.artifactId)] ?? EMPTY_THREADS
    : EMPTY_THREADS;

  const blockedRequestCount = React.useMemo(() => {
    if (!activeArtifact) return 0;
    const canonicalHash = computeArtifactOriginHash(
      buildCanonicalArtifactRef(activeArtifact.artifactId, activeArtifact.daemonId),
    );
    const bareHash = computeArtifactOriginHash(activeArtifact.artifactId);
    return (
      blockedRequestsByOrigin[canonicalHash]?.blockedCount ??
      blockedRequestsByOrigin[bareHash]?.blockedCount ??
      0
    );
  }, [activeArtifact, blockedRequestsByOrigin]);

  const sourceSessionId = (
    activeArtifact?.latestSessionId ||
    activeArtifact?.creatorSessionId ||
    ''
  ).trim();
  const sourceSessionTitle = React.useMemo(() => {
    if (!sourceSessionId) return '';
    const match = sessions.find((s) => s.sessionId === sourceSessionId);
    return match?.title?.trim() || '';
  }, [sessions, sourceSessionId]);

  // 切换选中产物时重置子视图与重命名态，并拉取最新元信息、版本历史与评论线程。
  React.useEffect(() => {
    if (!activeArtifactId || isTrashView) return;
    setRenamingHeader(false);
    setDiffRange(null);
    if (!search.view || search.view === 'trash') {
      setSubView('viewer');
    }
  }, [activeArtifactId, isTrashView]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (isTrashView || !activeArtifactId || !isConnected || isUnsupported) return;
    void refreshArtifact(activeArtifactId);
    void loadArtifactVersions(activeArtifactId);
    void loadCommentThreads({
      targetKind: 'ARTIFACT',
      targetId: activeArtifactId,
      includeResolved: true,
    });
  }, [
    activeArtifactId,
    isConnected,
    isTrashView,
    isUnsupported,
    loadArtifactVersions,
    loadCommentThreads,
    refreshArtifact,
  ]);

  React.useEffect(() => {
    if (isTrashView || !activeArtifact || !isConnected || isUnsupported) return;
    const detailKey = artifactVersionDetailKey(activeArtifact.artifactId, effectiveVersion);
    if (!versionDetailByKey[detailKey]) {
      void loadArtifactVersion(activeArtifact.artifactId, effectiveVersion);
    }
  }, [
    activeArtifact,
    effectiveVersion,
    isConnected,
    isTrashView,
    isUnsupported,
    loadArtifactVersion,
    versionDetailByKey,
  ]);

  // 打开未读产物时自动推进单调已读水位。
  React.useEffect(() => {
    if (isTrashView || !activeArtifact) return;
    if (activeArtifact.headVersion > activeArtifact.seenVersion) {
      void markArtifactSeen(activeArtifact.artifactId, activeArtifact.headVersion);
    }
  }, [activeArtifact, isTrashView, markArtifactSeen]);

  const updateRouteSearch = React.useCallback(
    (patch: Partial<ArtifactsSearch> & { readonly clearView?: boolean }) => {
      if (!activeNodeId) return;
      const nextArtifact =
        patch.artifact !== undefined ? patch.artifact : activeArtifact?.artifactId;
      const nextType = patch.type !== undefined ? patch.type : filters.typeName;
      const nextView = patch.clearView
        ? undefined
        : patch.view !== undefined
          ? patch.view
          : isTrashView
            ? 'trash'
            : undefined;
      void navigate({
        to: '/nodes/$nodeId/artifacts' as never,
        params: { nodeId: activeNodeId } as never,
        search: {
          ...(nextArtifact ? { artifact: nextArtifact } : {}),
          ...(patch.version && patch.version > 0 ? { version: patch.version } : {}),
          ...(nextView ? { view: nextView } : {}),
          ...(nextType ? { type: nextType } : {}),
        } as never,
        replace: true,
      });
    },
    [activeArtifact?.artifactId, activeNodeId, filters.typeName, isTrashView, navigate],
  );

  const handleRefresh = React.useCallback(() => {
    if (isUnsupported) return;
    void loadArtifacts({
      sessionId: '',
      projectId: '',
      typeName: filters.typeName,
      query: filters.query,
      onlyDeleted: false,
      includeDeleted: false,
    });
    if (activeArtifact && !isTrashView) {
      void refreshArtifact(activeArtifact.artifactId);
      void loadArtifactVersions(activeArtifact.artifactId);
    }
  }, [
    activeArtifact,
    filters.query,
    filters.typeName,
    isTrashView,
    isUnsupported,
    loadArtifactVersions,
    loadArtifacts,
    refreshArtifact,
  ]);

  const handleToggleTrash = React.useCallback(() => {
    if (isUnsupported) return;
    if (isTrashView) {
      updateRouteSearch({ clearView: true });
    } else {
      updateRouteSearch({ view: 'trash' });
    }
  }, [isTrashView, isUnsupported, updateRouteSearch]);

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
          if (activeArtifact?.artifactId === item.artifactId) {
            selectArtifact(null, null);
            updateRouteSearch({ artifact: '' });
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
    [activeArtifact?.artifactId, deleteArtifact, pushToast, selectArtifact, t, updateRouteSearch],
  );

  const handleRestoreVersion = React.useCallback(
    async (targetVersion: number, note?: string) => {
      if (!activeArtifact) return;
      try {
        const res = await restoreArtifactVersion({
          artifactId: activeArtifact.artifactId,
          targetVersion,
          baseVersion: activeArtifact.headVersion,
          sessionId: sourceSessionId || activeSessionId || undefined,
          note,
        });
        if (res?.artifact) {
          setSubView('viewer');
          void loadArtifactVersions(activeArtifact.artifactId);
          void markArtifactSeen(activeArtifact.artifactId, res.artifact.headVersion);
          pushToast(
            t('artifacts.toasts.versionRestored', { version: res.artifact.headVersion }),
          );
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
    [
      activeArtifact,
      activeSessionId,
      loadArtifactVersions,
      markArtifactSeen,
      pushToast,
      restoreArtifactVersion,
      sourceSessionId,
      t,
    ],
  );

  const handleOpenDiff = React.useCallback((fromVer: number, toVer: number) => {
    setDiffRange({ from: Math.max(1, fromVer), to: Math.max(1, toVer) });
    setSubView('diff');
  }, []);

  const handleToggleDiffView = React.useCallback(() => {
    if (!activeArtifact) return;
    if (subView === 'diff') {
      setSubView('viewer');
      return;
    }
    const toVer = effectiveVersion;
    const fromVer = Math.max(1, toVer - 1);
    setDiffRange({ from: fromVer, to: toVer });
    setSubView('diff');
  }, [activeArtifact, effectiveVersion, subView]);

  const handleOpenSourceSession = React.useCallback(() => {
    if (!activeNodeId || !sourceSessionId) return;
    void navigate({
      to: '/nodes/$nodeId/sessions/$sessionId' as never,
      params: { nodeId: activeNodeId, sessionId: sourceSessionId } as never,
    });
  }, [activeNodeId, navigate, sourceSessionId]);

  const handleOpenMarket = React.useCallback(
    (pluginId?: string) => {
      if (!activeNodeId) return;
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: activeNodeId } as never,
        search: (pluginId
          ? { view: 'discover', section: 'plugins', plugin: pluginId }
          : { view: 'discover', section: 'plugins' }) as never,
      });
    },
    [activeNodeId, navigate],
  );

  const handleResetFilters = React.useCallback(() => {
    setFilters({ scope: 'all', sessionId: '', projectId: '', typeName: '', query: '' });
    void loadArtifacts({
      sessionId: '',
      projectId: '',
      typeName: '',
      query: '',
      onlyDeleted: false,
      includeDeleted: false,
    });
    updateRouteSearch({ type: '' });
  }, [loadArtifacts, setFilters, updateRouteSearch]);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn =
    isNarrowViewport || (!sidebarOpen && !(isElectron && isMacPlatform()));
  const needsTrafficLightOffset = isElectron && isMacPlatform() && showExpandSidebarBtn;
  const hasActiveFilter = Boolean(filters.typeName.trim() || filters.query.trim());
  const effectiveViewerSessionId = sourceSessionId || activeSessionId || null;

  const renderDetailBody = (): React.ReactNode => {
    if (!activeArtifact) {
      return (
        <div
          data-slot="artifacts-canvas-empty"
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-8 text-center"
        >
          <div className="flex size-11 items-center justify-center rounded-2xl bg-muted/70 text-muted-foreground">
            <Layers className="size-5" strokeWidth={1.6} aria-hidden="true" />
          </div>
          <h2 className="text-[14.5px] font-medium text-foreground">
            {hasActiveFilter
              ? t('artifacts.empty.noMatchTitle')
              : totalNonDeletedCount > 0
                ? t('artifacts.global.title')
                : t('artifacts.empty.title')}
          </h2>
          <p className="max-w-[360px] text-[12.5px] leading-relaxed text-muted-foreground">
            {hasActiveFilter
              ? t('artifacts.empty.noMatchDescription')
              : totalNonDeletedCount > 0
                ? t('artifacts.global.selectFromLeft')
                : t('artifacts.empty.description')}
          </p>
          {hasActiveFilter ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="artifacts-canvas-reset-filters-btn"
              onClick={handleResetFilters}
            >
              {t('artifacts.empty.resetFilters')}
            </Button>
          ) : null}
        </div>
      );
    }

    if (subView === 'history') {
      return (
        <ArtifactVersionHistory
          artifact={activeArtifact}
          versions={activeVersions}
          activeVersion={effectiveVersion}
          readOnly={isReadOnly}
          onSelectVersion={(ver) => {
            selectArtifact(activeArtifact.artifactId, ver);
            setSubView('viewer');
          }}
          onCompareVersions={handleOpenDiff}
          onRestoreVersion={handleRestoreVersion}
          onClose={() => setSubView('viewer')}
        />
      );
    }

    if (subView === 'diff') {
      const fromVer = diffRange?.from ?? Math.max(1, effectiveVersion - 1);
      const toVer = diffRange?.to ?? effectiveVersion;
      return (
        <ArtifactDiffView
          artifactId={activeArtifact.artifactId}
          fromVersion={fromVer}
          toVersion={toVer}
          versions={activeVersions}
          onChangeRange={(nextFrom, nextTo) => setDiffRange({ from: nextFrom, to: nextTo })}
          onClose={() => setSubView('viewer')}
        />
      );
    }

    if (subView === 'raw') {
      return (
        <ArtifactFallbackView
          artifact={activeArtifact}
          version={effectiveVersion}
          files={activeFiles}
          reason="raw_inspect"
          providerPluginId={activeArtifact.providerPluginId || undefined}
          onOpenMarket={handleOpenMarket}
        />
      );
    }

    if (activeArtifact.typeName === 'document') {
      return (
        <DocumentArtifactViewer
          artifact={activeArtifact}
          version={effectiveVersion}
          versionMeta={activeVersionMeta}
          files={activeFiles}
          isHistoricalVersion={isHistoricalVersion}
          readOnly={isReadOnly}
          sessionId={effectiveViewerSessionId}
          activeHold={activeHold}
          isWriting={Boolean(activeWriting?.live)}
          threads={activeThreads}
          onSavedVersion={(nextVer) => {
            selectArtifact(activeArtifact.artifactId, null);
            void loadArtifactVersions(activeArtifact.artifactId);
            void markArtifactSeen(activeArtifact.artifactId, nextVer);
          }}
          onOpenDiff={handleOpenDiff}
          onInspectRawFiles={() => setSubView('raw')}
        />
      );
    }

    if (activeArtifact.typeName === 'web') {
      return (
        <WebArtifactViewer
          artifact={activeArtifact}
          version={effectiveVersion}
          versionMeta={activeVersionMeta}
          files={activeFiles}
          isHistoricalVersion={isHistoricalVersion}
          readOnly={isReadOnly}
          sessionId={effectiveViewerSessionId}
          threads={activeThreads}
          offlineOnly={artifactWebOfflineOnly}
          onToggleOfflineOnly={setArtifactWebOfflineOnly}
          blockedRequestCount={blockedRequestCount}
        />
      );
    }

    return (
      <PluginArtifactViewer
        artifact={activeArtifact}
        version={effectiveVersion}
        versionMeta={activeVersionMeta}
        files={activeFiles}
        typeDescriptor={activeTypeDescriptor}
        isHistoricalVersion={isHistoricalVersion}
        readOnly={isReadOnly}
        sessionId={effectiveViewerSessionId}
        onOpenMarket={handleOpenMarket}
      />
    );
  };

  return (
    <div
      data-slot="artifacts-canvas"
      className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-background select-none"
    >
      {/* 1. 全局画布顶栏（与自动化/用量/市场画布一致的高度与拖拽区契约） */}
      <header
        data-slot="artifacts-topbar"
        style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 border-b border-border/65 bg-background/82 px-5 backdrop-blur-sm',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          needsTrafficLightOffset && (isNarrowViewport ? 'pl-[92px]' : 'pl-10'),
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {showExpandSidebarBtn ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('artifacts.global.expandSidebar')}
              title={t('artifacts.global.expandSidebar')}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <h1 className="shrink-0 whitespace-nowrap text-[15px] font-medium text-foreground">
            {t('artifacts.global.title')}
          </h1>

          {!isUnsupported ? (
            <div
              data-slot="artifacts-global-summary"
              className="hidden min-w-0 items-center gap-2 text-[12px] text-muted-foreground md:flex"
            >
              <span className="shrink-0 font-mono text-[11.5px] tabular">
                {t('artifacts.global.totalCount', { count: totalNonDeletedCount })}
              </span>
              {unreadTotalCount > 0 ? (
                <>
                  <span aria-hidden="true" className="text-muted-foreground/45">
                    ·
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-primary">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                    <span>{t('artifacts.global.unreadCount', { count: unreadTotalCount })}</span>
                  </span>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <ContextualDeviceScopePill
            compact={isMobileViewport}
            popoverTitle={t('artifacts.global.devicePopoverTitle')}
            switchToastPrefix={t('artifacts.global.deviceSwitchToastPrefix')}
          />

          <Button
            type="button"
            variant={isTrashView ? 'secondary' : 'ghost'}
            size="sm"
            data-slot="artifacts-topbar-trash-btn"
            disabled={isUnsupported}
            onClick={handleToggleTrash}
            className="h-8 gap-1.5 px-2.5 text-[12px]"
          >
            <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">
              {isTrashView ? t('artifacts.global.closeTrash') : t('artifacts.global.openTrash')}
            </span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="artifacts-topbar-refresh-btn"
            disabled={isUnsupported || loadingList}
            aria-label={t('artifacts.actions.refresh')}
            title={t('artifacts.actions.refresh')}
            onClick={handleRefresh}
            className="size-8 px-0 text-muted-foreground hover:text-foreground"
          >
            <RefreshCw
              className={cn('size-3.5', loadingList && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </Button>

          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 主内容区：旧服务降级 / 回收站全幅视图 / 选中产物工作台 */}
      {isUnsupported ? (
        <div
          data-slot="artifacts-canvas-unsupported"
          className="flex min-h-0 flex-1 items-center justify-center p-6"
        >
          <div className="flex max-w-[420px] flex-col items-center gap-3 rounded-2xl border border-border/70 bg-card/80 p-8 text-center">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <Layers className="size-5" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <h2 className="text-[15px] font-medium text-foreground">
              {t('artifacts.global.unsupportedTitle')}
            </h2>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">
              {t('artifacts.global.unsupportedDesc')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openSettingsModal('devices')}
            >
              {t('artifacts.global.openDeviceSettings')}
            </Button>
          </div>
        </div>
      ) : isTrashView ? (
        <div
          data-slot="artifacts-canvas-trash"
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <ArtifactTrashDrawer
            typesCatalog={typesCatalog}
            onRestored={() => {
              void loadArtifacts({
                sessionId: '',
                projectId: '',
                typeName: filters.typeName,
                query: filters.query,
                onlyDeleted: false,
                includeDeleted: false,
              });
            }}
            onClose={() => updateRouteSearch({ clearView: true })}
            className="mx-auto w-full max-w-[920px]"
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* 产物详情工具栏：标题重命名、版本切换、来源对话直达、差异对比与原始文件切换 */}
          {activeArtifact ? (
            <div
              data-slot="artifacts-detail-header"
              className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-4"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {renderDetailTypeIcon(activeArtifact.typeName)}

                {renamingHeader ? (
                  <InlineTitleEditor
                    initialValue={activeArtifact.title}
                    placeholder={t('artifacts.actions.renamePlaceholder')}
                    ariaLabel={t('artifacts.actions.renameTitle')}
                    autoSize
                    onCommit={(next) => {
                      setRenamingHeader(false);
                      const trimmed = next.trim();
                      if (trimmed && trimmed !== activeArtifact.title) {
                        void handleRename(activeArtifact.artifactId, trimmed);
                      }
                    }}
                    onCancel={() => setRenamingHeader(false)}
                    inputClassName="h-7 px-2 text-[13px] font-medium"
                  />
                ) : (
                  <button
                    type="button"
                    data-slot="artifacts-detail-title"
                    disabled={isReadOnly}
                    onClick={() => {
                      if (!isReadOnly) setRenamingHeader(true);
                    }}
                    title={isReadOnly ? activeArtifact.title : t('artifacts.actions.rename')}
                    className={cn(
                      'min-w-0 truncate rounded px-1.5 py-0.5 text-left text-[13.5px] font-medium text-foreground tx-fast',
                      !isReadOnly && 'cursor-pointer hover:bg-accent/70',
                    )}
                  >
                    {activeArtifact.title}
                  </button>
                )}

                <button
                  type="button"
                  data-slot="artifacts-detail-version-trigger"
                  aria-pressed={subView === 'history'}
                  onClick={() =>
                    setSubView((prev) => (prev === 'history' ? 'viewer' : 'history'))
                  }
                  title={t('artifacts.actions.openHistory')}
                  className={cn(
                    'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 font-mono text-[11px] tabular tx-fast',
                    subView === 'history'
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border/80 bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  <History className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('artifacts.badges.versionTag', { version: effectiveVersion })}</span>
                  <ChevronDown className="size-3 opacity-75" strokeWidth={1.75} aria-hidden="true" />
                </button>

                {isOfflineCached ? (
                  <StatusMicroBadge
                    tone="amber"
                    icon={<CloudOff className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                  >
                    {t('artifacts.badges.offlineCached')}
                  </StatusMicroBadge>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {sourceSessionId && activeNodeId ? (
                  <button
                    type="button"
                    data-slot="artifacts-open-source-session-btn"
                    onClick={handleOpenSourceSession}
                    title={
                      sourceSessionTitle
                        ? t('artifacts.global.openSourceSessionWithTitle', {
                            title: sourceSessionTitle,
                          })
                        : t('artifacts.global.openSourceSession')
                    }
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-card px-2 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <MessageSquare className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span className="hidden max-w-[140px] truncate md:inline">
                      {sourceSessionTitle || t('artifacts.global.openSourceSession')}
                    </span>
                    <ArrowUpRight className="size-3 opacity-75" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}

                {activeArtifact.headVersion >= 2 ? (
                  <button
                    type="button"
                    data-slot="artifacts-detail-diff-toggle"
                    aria-pressed={subView === 'diff'}
                    aria-label={t('artifacts.actions.openDiff')}
                    title={t('artifacts.actions.openDiff')}
                    onClick={handleToggleDiffView}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium tx-fast',
                      subView === 'diff'
                        ? 'bg-accent text-foreground'
                        : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                    )}
                  >
                    <GitCompareArrows className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span className="hidden sm:inline">{t('artifacts.actions.openDiff')}</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  data-slot="artifacts-detail-raw-toggle"
                  aria-pressed={subView === 'raw'}
                  aria-label={
                    subView === 'raw'
                      ? t('artifacts.actions.viewRendered')
                      : t('artifacts.actions.viewRawFiles')
                  }
                  title={
                    subView === 'raw'
                      ? t('artifacts.actions.viewRendered')
                      : t('artifacts.actions.viewRawFiles')
                  }
                  onClick={() => setSubView((prev) => (prev === 'raw' ? 'viewer' : 'raw'))}
                  className={cn(
                    'flex size-7 cursor-pointer items-center justify-center rounded-md tx-fast',
                    subView === 'raw'
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                  )}
                >
                  {subView === 'raw' ? (
                    <Eye className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <FileCode2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>

                {!isReadOnly ? (
                  <>
                    <button
                      type="button"
                      data-slot="artifacts-detail-rename-btn"
                      aria-label={t('artifacts.actions.rename')}
                      title={t('artifacts.actions.rename')}
                      onClick={() => setRenamingHeader(true)}
                      className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
                    >
                      <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      data-slot="artifacts-detail-delete-btn"
                      aria-label={t('artifacts.actions.delete')}
                      title={t('artifacts.actions.delete')}
                      onClick={() => void handleDelete(activeArtifact)}
                      className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* 历史版本只读横幅 */}
          {activeArtifact && isHistoricalVersion && subView === 'viewer' ? (
            <div
              data-slot="artifacts-detail-historical-banner"
              role="status"
              className="flex shrink-0 items-center justify-between gap-2 border-b border-amber/30 bg-amber/10 px-4 py-1.5 text-[11.5px] text-foreground"
            >
              <span>
                {t('artifacts.history.readOnlyBanner', { version: effectiveVersion })}
              </span>
              <button
                type="button"
                data-slot="artifacts-detail-back-latest-btn"
                onClick={() => selectArtifact(activeArtifact.artifactId, null)}
                className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-medium text-primary tx-fast hover:bg-primary/10"
              >
                {t('artifacts.history.backToLatest')}
              </button>
            </div>
          ) : null}

          {/* 主预览与编辑主体 */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{renderDetailBody()}</div>
        </div>
      )}
    </div>
  );
};
ArtifactsCanvas.displayName = 'ArtifactsCanvas';

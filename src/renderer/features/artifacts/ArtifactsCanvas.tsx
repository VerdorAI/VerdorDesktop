/**
 * `[Renderer]` 幽篁全局「产物」双栏工作台画布组件（`/nodes/$nodeId/artifacts`，对应 `design/0071` 与 `design/0085`）。
 *
 * @remarks
 * - 与左侧 240px 专属 {@link ArtifactsSidebarPanel} 协同：左侧提供全设备产物浏览、筛选与快捷操作，
 *   右侧主画布以宽敞全幅空间承接文档直编、交互网页沙箱、开放插件查看器、版本历史、服务端真实 Diff、
 *   原始文件视图与 30 天回收站；
 * - 兼容 `design/0085` 多设备 `viewScope` 混排与新建目标设备选择；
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
  Plus,
  Puzzle,
  RefreshCw,
  Trash2,
  Upload,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { ArtifactDiffView } from '@/features/right-side/artifacts/ArtifactDiffView';
import { ArtifactFallbackView } from '@/features/right-side/artifacts/ArtifactFallbackView';
import { filterVisibleArtifacts } from '@/features/right-side/artifacts/ArtifactList';
import { ArtifactTrashDrawer } from '@/features/right-side/artifacts/ArtifactTrashDrawer';
import { ArtifactVersionHistory } from '@/features/right-side/artifacts/ArtifactVersionHistory';
import {
  ArtifactDeviceBadge,
  ArtifactTargetDeviceSelector,
  listArtifactCapableConnectedDevices,
  listConnectedArtifactDevices,
  resolveArtifactsEffectiveScope,
  resolveArtifactTargetNodeId,
} from '@/features/right-side/artifacts/artifactDeviceHelpers';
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
  type ArtifactWithNodeDto,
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
    return <FileText className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'web') {
    return <Globe className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <Puzzle className="size-4 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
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

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const legacyConnected = useConnectionStore((s) => s.connection.status === 'connected');
  const legacyHasArtifactsCapability = useConnectionStore((s) =>
    hasArtifactsV1Capability(s.connection.handshake?.capabilities),
  );
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  const effectiveScope = React.useMemo(
    () => resolveArtifactsEffectiveScope(viewScope, devices, activeNodeId),
    [activeNodeId, devices, viewScope],
  );
  const connectedDevices = React.useMemo(
    () => listConnectedArtifactDevices(devices),
    [devices],
  );
  const capableDevices = React.useMemo(
    () => listArtifactCapableConnectedDevices(devices),
    [devices],
  );
  const isMultiDeviceAll = effectiveScope === 'all' && devices.length > 0;
  const routeNodeParam =
    effectiveScope === 'all' ? 'all' : effectiveScope || activeNodeId || 'default';
  const targetSingleNodeId =
    effectiveScope !== 'all'
      ? effectiveScope
      : focusedNodeId || activeNodeId || capableDevices[0]?.deviceId || 'default';

  // 从外部直达 `/nodes/$nodeId/artifacts`（含 `/nodes/all/artifacts`）同步视角范围
  const routeNodeSegment = React.useMemo(() => {
    const match = location.pathname.match(/^\/nodes\/([^/]+)\/artifacts(?:\/|$)/);
    return match ? decodeURIComponent(match[1]) : null;
  }, [location.pathname]);
  const lastSyncedRouteSegmentRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!routeNodeSegment || devices.length === 0) return;
    if (lastSyncedRouteSegmentRef.current === routeNodeSegment) return;
    lastSyncedRouteSegmentRef.current = routeNodeSegment;
    if (routeNodeSegment === 'all' && viewScope !== 'all') {
      setViewScope('all');
    } else if (
      routeNodeSegment !== 'all' &&
      devicesById[routeNodeSegment] &&
      viewScope !== routeNodeSegment
    ) {
      setViewScope(routeNodeSegment);
    }
  }, [devices.length, devicesById, routeNodeSegment, setViewScope, viewScope]);

  const sessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);
  const artifactWebOfflineOnly = useUiStore((s) => s.artifactWebOfflineOnly);
  const setArtifactWebOfflineOnly = useUiStore((s) => s.setArtifactWebOfflineOnly);

  const byNode = useArtifactStore((s) => s.byNode);
  const nodeIdByArtifactId = useArtifactStore((s) => s.nodeIdByArtifactId);
  const topArtifacts = useArtifactStore((s) => s.artifacts);
  const topArtifactsById = useArtifactStore((s) => s.artifactsById);
  const topLoadingList = useArtifactStore((s) => s.loadingList);
  const filters = useArtifactStore((s) => s.filters);
  const selectedArtifactId = useArtifactStore((s) => s.selectedArtifactId);
  const selectedArtifactNodeId = useArtifactStore((s) => s.selectedArtifactNodeId);
  const selectedVersion = useArtifactStore((s) => s.selectedVersion);
  const topVersionsByArtifactId = useArtifactStore((s) => s.versionsByArtifactId);
  const topVersionDetailByKey = useArtifactStore((s) => s.versionDetailByKey);
  const topOfflineCachedOnlyIds = useArtifactStore((s) => s.offlineCachedOnlyIds);
  const topWritingByArtifactId = useArtifactStore((s) => s.writingByArtifactId);
  const topHoldsByArtifactId = useArtifactStore((s) => s.holdsByArtifactId);
  const topTypesCatalog = useArtifactStore((s) => s.typesCatalog);
  const topTypesLoaded = useArtifactStore((s) => s.typesLoaded);
  const topCommentsByTargetKey = useArtifactStore((s) => s.commentsByTargetKey);
  const blockedRequestsByOrigin = useArtifactStore((s) => s.blockedRequestsByOrigin);
  const topUnimplemented = useArtifactStore((s) => s.unimplemented);
  const topWatching = useArtifactStore((s) => s.watching);

  const getArtifactsForScope = useArtifactStore((s) => s.getArtifactsForScope);
  const loadForNode = useArtifactStore((s) => s.loadForNode);
  const setFilters = useArtifactStore((s) => s.setFilters);
  const selectArtifact = useArtifactStore((s) => s.selectArtifact);
  const loadArtifacts = useArtifactStore((s) => s.loadArtifacts);
  const refreshArtifact = useArtifactStore((s) => s.refreshArtifact);
  const loadArtifactVersions = useArtifactStore((s) => s.loadArtifactVersions);
  const loadArtifactVersion = useArtifactStore((s) => s.loadArtifactVersion);
  const restoreArtifactVersion = useArtifactStore((s) => s.restoreArtifactVersion);
  const createArtifact = useArtifactStore((s) => s.createArtifact);
  const uploadBlob = useArtifactStore((s) => s.uploadBlob);
  const renameArtifact = useArtifactStore((s) => s.renameArtifact);
  const deleteArtifact = useArtifactStore((s) => s.deleteArtifact);
  const markArtifactSeen = useArtifactStore((s) => s.markArtifactSeen);
  const loadTypes = useArtifactStore((s) => s.loadTypes);
  const loadCommentThreads = useArtifactStore((s) => s.loadCommentThreads);
  const startWatch = useArtifactStore((s) => s.startWatch);

  const search = (location.search ?? {}) as ArtifactsSearch;
  const isTrashView = search.view === 'trash';

  const isConnected = React.useMemo(() => {
    if (devices.length === 0) return legacyConnected;
    if (effectiveScope === 'all') return connectedDevices.length > 0;
    return devicesById[effectiveScope]?.status === 'connected';
  }, [connectedDevices.length, devices.length, devicesById, effectiveScope, legacyConnected]);

  const hasArtifactsCapability = React.useMemo(() => {
    if (devices.length === 0) return legacyHasArtifactsCapability;
    if (effectiveScope === 'all') return capableDevices.length > 0;
    return hasArtifactsV1Capability(devicesById[effectiveScope]?.handshake?.capabilities);
  }, [
    capableDevices.length,
    devices.length,
    devicesById,
    effectiveScope,
    legacyHasArtifactsCapability,
  ]);

  const isUnsupported = React.useMemo(() => {
    if (devices.length === 0) return !legacyHasArtifactsCapability || topUnimplemented;
    if (effectiveScope === 'all') {
      return connectedDevices.length > 0 && capableDevices.length === 0;
    }
    return !hasArtifactsCapability || Boolean(byNode[effectiveScope]?.unimplemented);
  }, [
    byNode,
    capableDevices.length,
    connectedDevices.length,
    devices.length,
    effectiveScope,
    hasArtifactsCapability,
    legacyHasArtifactsCapability,
    topUnimplemented,
  ]);

  const loadingList = React.useMemo(() => {
    if (devices.length === 0 || effectiveScope === 'all') return topLoadingList;
    return byNode[effectiveScope]?.loadingList ?? topLoadingList;
  }, [byNode, devices.length, effectiveScope, topLoadingList]);

  const artifacts = React.useMemo<ArtifactWithNodeDto[]>(() => {
    if (devices.length > 0) {
      return getArtifactsForScope(effectiveScope);
    }
    const fallbackNode = activeNodeId || 'default';
    return topArtifacts.map((item) => ({
      ...item,
      nodeId: nodeIdByArtifactId[item.artifactId] || fallbackNode,
    }));
  }, [activeNodeId, byNode, devices.length, effectiveScope, getArtifactsForScope, nodeIdByArtifactId, topArtifacts]);

  const [subView, setSubView] = React.useState<DetailSubView>(() =>
    search.view && search.view !== 'trash' ? search.view : 'viewer',
  );
  const [diffRange, setDiffRange] = React.useState<{
    readonly from: number;
    readonly to: number;
  } | null>(null);
  const [renamingHeader, setRenamingHeader] = React.useState(false);
  const [createDialogOpen, setCreateDialogOpen] = React.useState(false);
  const [createTargetNodeId, setCreateTargetNodeId] = React.useState<string>(() => targetSingleNodeId);
  const [createTitle, setCreateTitle] = React.useState('');
  const [createTypeName, setCreateTypeName] = React.useState<'document' | 'web'>('document');
  const [createContent, setCreateContent] = React.useState('');
  const [createUploadFile, setCreateUploadFile] = React.useState<{
    readonly name: string;
    readonly bytes: Uint8Array;
    readonly mimeType: string;
  } | null>(null);
  const [creatingArtifact, setCreatingArtifact] = React.useState(false);
  const createFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const capableDeviceIdsKey = React.useMemo(
    () => capableDevices.map((d) => d.deviceId).join('|'),
    [capableDevices],
  );
  const nodeKey =
    effectiveScope === 'all'
      ? `all:${capableDeviceIdsKey}`
      : effectiveScope || activeNodeId || endpointAddress || 'default';

  // 进入全局产物页或切换视角时，按当前视角范围并行加载产物列表、类型目录并开启实时事件订阅。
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
    const listReq = {
      sessionId: '',
      projectId: '',
      typeName: search.type ?? filters.typeName,
      query: filters.query,
      onlyDeleted: false,
      includeDeleted: false,
    };
    if (isMultiDeviceAll) {
      for (const dev of capableDevices) {
        void loadForNode(dev.deviceId, listReq);
      }
      return;
    }
    if (devices.length > 0 && effectiveScope !== 'all') {
      void loadForNode(effectiveScope, listReq);
      return;
    }
    void loadArtifacts(listReq);
    if (!topTypesLoaded) {
      void loadTypes(workspaceRoot);
    }
    if (!topWatching) {
      void startWatch();
    }
  }, [
    capableDeviceIdsKey,
    devices.length,
    effectiveScope,
    isConnected,
    isMultiDeviceAll,
    isUnsupported,
    loadArtifacts,
    loadForNode,
    loadTypes,
    nodeKey,
    search.type,
    startWatch,
    topTypesLoaded,
    topWatching,
    workspaceRoot,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // 响应 URL 深链参数 `?artifact=` / `?version=` / `?view=`
  React.useEffect(() => {
    if (search.artifact) {
      const targetVer =
        typeof search.version === 'number' && search.version > 0 ? search.version : null;
      if (selectedArtifactId !== search.artifact || (targetVer !== null && selectedVersion !== targetVer)) {
        const ownerNode =
          nodeIdByArtifactId[search.artifact] ??
          (effectiveScope !== 'all' ? effectiveScope : undefined);
        selectArtifact(search.artifact, targetVer, ownerNode);
      }
    }
    if (search.view && search.view !== 'trash') {
      setSubView(search.view);
    }
  }, [
    effectiveScope,
    nodeIdByArtifactId,
    search.artifact,
    search.version,
    search.view,
    selectArtifact,
    selectedArtifactId,
    selectedVersion,
  ]);

  const visibleItems = React.useMemo<ArtifactWithNodeDto[]>(
    () =>
      filterVisibleArtifacts({
        artifacts,
        typeFilter: filters.typeName,
        query: filters.query,
        scope: 'all',
      }) as ArtifactWithNodeDto[],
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
  const activeArtifact: ArtifactWithNodeDto | null = React.useMemo(() => {
    if (requestedId) {
      const fromVisible = visibleItems.find((item) => item.artifactId === requestedId);
      if (fromVisible) return fromVisible;
      const fromScoped = artifacts.find(
        (item) => item.artifactId === requestedId && item.deletedUnixMs <= 0,
      );
      if (fromScoped) return fromScoped;
      const fromMap = topArtifactsById[requestedId];
      if (fromMap && fromMap.deletedUnixMs <= 0) {
        const nid =
          nodeIdByArtifactId[requestedId] ||
          selectedArtifactNodeId ||
          (effectiveScope !== 'all' ? effectiveScope : targetSingleNodeId);
        return { ...fromMap, nodeId: nid };
      }
    }
    return visibleItems[0] ?? null;
  }, [
    artifacts,
    effectiveScope,
    nodeIdByArtifactId,
    requestedId,
    selectedArtifactNodeId,
    targetSingleNodeId,
    topArtifactsById,
    visibleItems,
  ]);

  const activeArtifactId = activeArtifact?.artifactId ?? (requestedId || null);
  const activeArtifactNodeId = resolveArtifactTargetNodeId({
    explicitNodeId: activeArtifact?.nodeId ?? selectedArtifactNodeId,
    artifact: activeArtifact,
    artifactId: activeArtifactId,
    fallbackNodeId: effectiveScope !== 'all' ? effectiveScope : targetSingleNodeId,
  });
  const activeArtifactDevice = devicesById[activeArtifactNodeId] ?? null;
  const activeNodeBucket = byNode[activeArtifactNodeId];

  // 当列表已加载但 Store 尚无有效选中项时，自动对齐选中首个可见产物，避免进入全局产物页出现空白主区。
  React.useEffect(() => {
    if (isTrashView || isUnsupported) return;
    if (!selectedArtifactId && activeArtifact) {
      selectArtifact(activeArtifact.artifactId, null, activeArtifact.nodeId);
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

  const versionsByArtifactId = activeNodeBucket
    ? activeNodeBucket.versionsByArtifactId
    : topVersionsByArtifactId;
  const versionDetailByKey = activeNodeBucket
    ? activeNodeBucket.versionDetailByKey
    : topVersionDetailByKey;
  const holdsByArtifactId = activeNodeBucket
    ? activeNodeBucket.holdsByArtifactId
    : topHoldsByArtifactId;
  const writingByArtifactId = activeNodeBucket
    ? activeNodeBucket.writingByArtifactId
    : topWritingByArtifactId;
  const offlineCachedOnlyIds = activeNodeBucket
    ? activeNodeBucket.offlineCachedOnlyIds
    : topOfflineCachedOnlyIds;
  const typesCatalog = activeNodeBucket?.typesCatalog.length
    ? activeNodeBucket.typesCatalog
    : topTypesCatalog;
  const commentsByTargetKey = activeNodeBucket
    ? activeNodeBucket.commentsByTargetKey
    : topCommentsByTargetKey;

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
    const nodeSessions = sessionsByNode[activeArtifactNodeId] ?? sessions;
    const match =
      nodeSessions.find((s) => s.sessionId === sourceSessionId) ??
      sessions.find((s) => s.sessionId === sourceSessionId);
    return match?.title?.trim() || '';
  }, [activeArtifactNodeId, sessions, sessionsByNode, sourceSessionId]);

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
    void refreshArtifact(activeArtifactId, false, activeArtifactNodeId);
    void loadArtifactVersions(activeArtifactId, activeArtifactNodeId);
    void loadCommentThreads(
      {
        targetKind: 'ARTIFACT',
        targetId: activeArtifactId,
        includeResolved: true,
      },
      activeArtifactNodeId,
    );
  }, [
    activeArtifactId,
    activeArtifactNodeId,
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
      void loadArtifactVersion(activeArtifact.artifactId, effectiveVersion, activeArtifactNodeId);
    }
  }, [
    activeArtifact,
    activeArtifactNodeId,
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
      void markArtifactSeen(
        activeArtifact.artifactId,
        activeArtifact.headVersion,
        activeArtifactNodeId,
      );
    }
  }, [activeArtifact, activeArtifactNodeId, isTrashView, markArtifactSeen]);

  const updateRouteSearch = React.useCallback(
    (patch: Partial<ArtifactsSearch> & { readonly clearView?: boolean; readonly nodeParam?: string }) => {
      const targetParam = patch.nodeParam || routeNodeParam;
      if (!targetParam) return;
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
        params: { nodeId: targetParam } as never,
        search: {
          ...(nextArtifact ? { artifact: nextArtifact } : {}),
          ...(patch.version && patch.version > 0 ? { version: patch.version } : {}),
          ...(nextView ? { view: nextView } : {}),
          ...(nextType ? { type: nextType } : {}),
        } as never,
        replace: true,
      });
    },
    [activeArtifact?.artifactId, filters.typeName, isTrashView, navigate, routeNodeParam],
  );

  const handleDeviceScopeChange = React.useCallback(
    (nextScope: 'all' | string) => {
      const targetParam = nextScope === 'all' ? 'all' : nextScope;
      void navigate({
        to: '/nodes/$nodeId/artifacts' as never,
        params: { nodeId: targetParam } as never,
        search: {
          ...(filters.typeName ? { type: filters.typeName } : {}),
          ...(isTrashView ? { view: 'trash' as const } : {}),
        } as never,
        replace: true,
      });
    },
    [filters.typeName, isTrashView, navigate],
  );

  const handleRefresh = React.useCallback(() => {
    if (isUnsupported) return;
    const listReq = {
      sessionId: '',
      projectId: '',
      typeName: filters.typeName,
      query: filters.query,
      onlyDeleted: false,
      includeDeleted: false,
    };
    if (isMultiDeviceAll) {
      for (const dev of capableDevices) {
        void loadForNode(dev.deviceId, listReq);
      }
    } else if (devices.length > 0 && effectiveScope !== 'all') {
      void loadForNode(effectiveScope, listReq);
    } else {
      void loadArtifacts(listReq);
    }
    if (activeArtifact && !isTrashView) {
      void refreshArtifact(activeArtifact.artifactId, false, activeArtifactNodeId);
      void loadArtifactVersions(activeArtifact.artifactId, activeArtifactNodeId);
    }
  }, [
    activeArtifact,
    activeArtifactNodeId,
    capableDevices,
    devices.length,
    effectiveScope,
    filters.query,
    filters.typeName,
    isMultiDeviceAll,
    isTrashView,
    isUnsupported,
    loadArtifactVersions,
    loadArtifacts,
    loadForNode,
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

  const handleOpenCreateDialog = React.useCallback(() => {
    const preferred =
      effectiveScope !== 'all'
        ? effectiveScope
        : capableDevices[0]?.deviceId || targetSingleNodeId;
    setCreateTargetNodeId(preferred);
    setCreateTitle('');
    setCreateTypeName('document');
    setCreateContent('');
    setCreateUploadFile(null);
    setCreateDialogOpen(true);
  }, [capableDevices, effectiveScope, targetSingleNodeId]);

  const handleCreateFilePicked = React.useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      const buf = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();
      const inferredType: 'document' | 'web' =
        lower.endsWith('.html') || lower.endsWith('.htm') ? 'web' : 'document';
      const inferredMime =
        file.type ||
        (inferredType === 'web' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8');
      setCreateUploadFile({ name: file.name, bytes: buf, mimeType: inferredMime });
      setCreateTypeName(inferredType);
      if (!createTitle.trim()) {
        setCreateTitle(file.name.replace(/\.[^.]+$/, '') || file.name);
      }
      if (buf.byteLength <= 131_072) {
        try {
          setCreateContent(new TextDecoder('utf-8', { fatal: false }).decode(buf));
        } catch {
          // 保留二进制字节走 Blob 上传
        }
      }
    },
    [createTitle],
  );

  const handleSubmitCreateArtifact = React.useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const trimmedTitle = createTitle.trim();
      if (!trimmedTitle) {
        pushToast(t('artifacts.create.titleRequired'), 'error');
        return;
      }
      if (creatingArtifact) return;
      setCreatingArtifact(true);
      const targetNode =
        createTargetNodeId && createTargetNodeId !== 'all'
          ? createTargetNodeId
          : capableDevices[0]?.deviceId || targetSingleNodeId;
      try {
        const defaultPath = createTypeName === 'web' ? 'index.html' : 'document.md';
        const defaultMime =
          createTypeName === 'web' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8';
        let fileEntry: {
          readonly path: string;
          readonly inlineContent?: string;
          readonly blobSha256?: string;
          readonly mimeType: string;
        };
        if (createUploadFile && createUploadFile.bytes.byteLength > 131_072) {
          const uploaded = await uploadBlob({ bytes: createUploadFile.bytes }, targetNode);
          if (!uploaded?.blobSha256) {
            throw new Error(t('artifacts.viewer.loadFailed'));
          }
          fileEntry = {
            path: createUploadFile.name || defaultPath,
            blobSha256: uploaded.blobSha256,
            mimeType: createUploadFile.mimeType || defaultMime,
          };
        } else {
          const fallbackContent =
            createTypeName === 'web'
              ? createContent || `<!doctype html><html><body><h1>${trimmedTitle}</h1></body></html>`
              : createContent || `# ${trimmedTitle}\n`;
          fileEntry = {
            path: createUploadFile?.name || defaultPath,
            inlineContent: fallbackContent,
            mimeType: createUploadFile?.mimeType || defaultMime,
          };
        }
        const created = await createArtifact(
          {
            title: trimmedTitle,
            typeName: createTypeName,
            files: [fileEntry],
          },
          targetNode,
        );
        if (created?.artifact) {
          setCreateDialogOpen(false);
          selectArtifact(created.artifact.artifactId, null, targetNode);
          updateRouteSearch({ artifact: created.artifact.artifactId, clearView: true });
          pushToast(t('artifacts.create.createdToast'));
        }
      } catch (err) {
        pushToast(
          t('artifacts.toasts.actionFailed', {
            reason: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
      } finally {
        setCreatingArtifact(false);
      }
    },
    [
      capableDevices,
      createArtifact,
      createContent,
      createTargetNodeId,
      createTitle,
      createTypeName,
      createUploadFile,
      creatingArtifact,
      pushToast,
      selectArtifact,
      t,
      targetSingleNodeId,
      updateRouteSearch,
      uploadBlob,
    ],
  );

  const handleRename = React.useCallback(
    async (artifactId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      const targetNode = resolveArtifactTargetNodeId({
        explicitNodeId: activeArtifactNodeId,
        artifactId,
        fallbackNodeId: targetSingleNodeId,
      });
      try {
        const updated = await renameArtifact({ artifactId, title: trimmed }, targetNode);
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
    [activeArtifactNodeId, pushToast, renameArtifact, t, targetSingleNodeId],
  );

  const handleDelete = React.useCallback(
    async (item: ArtifactSummaryDto) => {
      const targetNode = resolveArtifactTargetNodeId({
        explicitNodeId: activeArtifactNodeId,
        artifact: item,
        fallbackNodeId: targetSingleNodeId,
      });
      try {
        const deleted = await deleteArtifact({ artifactId: item.artifactId }, targetNode);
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
    [
      activeArtifact?.artifactId,
      activeArtifactNodeId,
      deleteArtifact,
      pushToast,
      selectArtifact,
      t,
      targetSingleNodeId,
      updateRouteSearch,
    ],
  );

  const handleRestoreVersion = React.useCallback(
    async (targetVersion: number, note?: string) => {
      if (!activeArtifact) return;
      try {
        const res = await restoreArtifactVersion(
          {
            artifactId: activeArtifact.artifactId,
            targetVersion,
            baseVersion: activeArtifact.headVersion,
            sessionId: sourceSessionId || activeSessionId || undefined,
            note,
          },
          activeArtifactNodeId,
        );
        if (res?.artifact) {
          setSubView('viewer');
          void loadArtifactVersions(activeArtifact.artifactId, activeArtifactNodeId);
          void markArtifactSeen(
            activeArtifact.artifactId,
            res.artifact.headVersion,
            activeArtifactNodeId,
          );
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
      activeArtifactNodeId,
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
    const concreteNode =
      activeArtifactNodeId && activeArtifactNodeId !== 'all'
        ? activeArtifactNodeId
        : targetSingleNodeId;
    if (!concreteNode || !sourceSessionId) return;
    void navigate({
      to: '/nodes/$nodeId/sessions/$sessionId' as never,
      params: { nodeId: concreteNode, sessionId: sourceSessionId } as never,
    });
  }, [activeArtifactNodeId, navigate, sourceSessionId, targetSingleNodeId]);

  const handleOpenMarket = React.useCallback(
    (pluginId?: string) => {
      const concreteNode =
        activeArtifactNodeId && activeArtifactNodeId !== 'all'
          ? activeArtifactNodeId
          : targetSingleNodeId;
      if (!concreteNode) return;
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: concreteNode } as never,
        search: (pluginId
          ? { view: 'discover', section: 'plugins', plugin: pluginId }
          : { view: 'discover', section: 'plugins' }) as never,
      });
    },
    [activeArtifactNodeId, navigate, targetSingleNodeId],
  );

  const handleResetFilters = React.useCallback(() => {
    setFilters({ scope: 'all', sessionId: '', projectId: '', typeName: '', query: '' });
    const listReq = {
      sessionId: '',
      projectId: '',
      typeName: '',
      query: '',
      onlyDeleted: false,
      includeDeleted: false,
    };
    if (isMultiDeviceAll) {
      for (const dev of capableDevices) {
        void loadForNode(dev.deviceId, listReq);
      }
    } else if (devices.length > 0 && effectiveScope !== 'all') {
      void loadForNode(effectiveScope, listReq);
    } else {
      void loadArtifacts(listReq);
    }
    updateRouteSearch({ type: '' });
  }, [
    capableDevices,
    devices.length,
    effectiveScope,
    isMultiDeviceAll,
    loadArtifacts,
    loadForNode,
    setFilters,
    updateRouteSearch,
  ]);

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
            selectArtifact(activeArtifact.artifactId, ver, activeArtifactNodeId);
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
          artifactNodeId={activeArtifactNodeId}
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
          artifactNodeId={activeArtifactNodeId}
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
          artifactNodeId={activeArtifactNodeId}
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
            selectArtifact(activeArtifact.artifactId, null, activeArtifactNodeId);
            void loadArtifactVersions(activeArtifact.artifactId, activeArtifactNodeId);
            void markArtifactSeen(activeArtifact.artifactId, nextVer, activeArtifactNodeId);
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
          artifactNodeId={activeArtifactNodeId}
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
        artifactNodeId={activeArtifactNodeId}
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
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-emphasis">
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
            mode="scope"
            compact={isMobileViewport}
            popoverTitle={t('artifacts.global.devicePopoverTitle')}
            switchToastPrefix={t('artifacts.global.deviceSwitchToastPrefix')}
            onScopeChange={handleDeviceScopeChange}
          />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="artifacts-topbar-create-btn"
            disabled={isUnsupported || !isConnected}
            onClick={handleOpenCreateDialog}
            className="h-8 gap-1.5 px-2.5 text-[12px]"
          >
            <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">{t('artifacts.create.openButton')}</span>
          </Button>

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
            scopeNodeId={effectiveScope}
            showDeviceBadges={isMultiDeviceAll && capableDevices.length > 1}
            onRestored={() => {
              handleRefresh();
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
                      ? 'border-emphasis/40 bg-emphasis/10 text-emphasis'
                      : 'border-border/80 bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  <History className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('artifacts.badges.versionTag', { version: effectiveVersion })}</span>
                  <ChevronDown className="size-3 opacity-75" strokeWidth={1.75} aria-hidden="true" />
                </button>

                {isMultiDeviceAll && activeArtifactDevice ? (
                  <ArtifactDeviceBadge
                    device={activeArtifactDevice}
                    dataSlot="artifacts-detail-device-badge"
                  />
                ) : null}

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
                {sourceSessionId && (activeArtifactNodeId || targetSingleNodeId) ? (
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
                onClick={() => selectArtifact(activeArtifact.artifactId, null, activeArtifactNodeId)}
                className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
              >
                {t('artifacts.history.backToLatest')}
              </button>
            </div>
          ) : null}

          {/* 主预览与编辑主体 */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{renderDetailBody()}</div>
        </div>
      )}

      {/* 新建/导入产物弹窗（多设备下首位选择目标设备） */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent data-slot="create-artifact-dialog" className="max-w-[460px]">
          <form onSubmit={(e) => void handleSubmitCreateArtifact(e)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{t('artifacts.create.dialogTitle')}</DialogTitle>
              <DialogDescription>{t('artifacts.create.dialogDesc')}</DialogDescription>
            </DialogHeader>

            {capableDevices.length > 0 ? (
              <ArtifactTargetDeviceSelector
                devices={capableDevices}
                value={createTargetNodeId}
                onChange={setCreateTargetNodeId}
                label={t('artifacts.targetDeviceLabel')}
                disabled={creatingArtifact}
              />
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="create-artifact-title-input"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('artifacts.create.titleLabel')}
              </label>
              <input
                id="create-artifact-title-input"
                data-slot="create-artifact-title-input"
                type="text"
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                placeholder={t('artifacts.create.titlePlaceholder')}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none select-text"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-foreground">
                {t('artifacts.create.typeLabel')}
              </span>
              <div className="flex items-center gap-2">
                {(['document', 'web'] as const).map((kind) => {
                  const selected = createTypeName === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      data-slot={`create-artifact-type-${kind}`}
                      aria-pressed={selected}
                      onClick={() => setCreateTypeName(kind)}
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-[12px] tx-fast',
                        selected
                          ? 'border-emphasis bg-emphasis/10 font-medium text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {renderDetailTypeIcon(kind)}
                      <span>{t(`artifacts.types.${kind}`)}</span>
                    </button>
                  );
                })}

                <input
                  ref={createFileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => void handleCreateFilePicked(e)}
                />
                <button
                  type="button"
                  data-slot="create-artifact-upload-btn"
                  onClick={() => createFileInputRef.current?.click()}
                  className="ml-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  <Upload className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('artifacts.create.uploadFileBtn')}</span>
                </button>
              </div>
              {createUploadFile ? (
                <p className="text-[11.5px] text-emphasis">
                  {t('artifacts.create.uploadFileLoaded', { name: createUploadFile.name })}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="create-artifact-content-input"
                className="block text-[12px] font-medium text-foreground"
              >
                {t('artifacts.create.contentLabel')}
              </label>
              <textarea
                id="create-artifact-content-input"
                data-slot="create-artifact-content-input"
                rows={4}
                value={createContent}
                onChange={(e) => setCreateContent(e.target.value)}
                placeholder={t('artifacts.create.contentPlaceholder')}
                className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-[12.5px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none select-text"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={creatingArtifact}
                onClick={() => setCreateDialogOpen(false)}
              >
                {t('artifacts.actions.cancel')}
              </Button>
              <Button
                type="submit"
                size="sm"
                data-slot="create-artifact-submit-btn"
                disabled={creatingArtifact || !createTitle.trim()}
              >
                {creatingArtifact ? t('artifacts.create.submitting') : t('artifacts.create.submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
ArtifactsCanvas.displayName = 'ArtifactsCanvas';

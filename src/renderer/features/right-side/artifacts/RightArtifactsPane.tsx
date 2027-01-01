/**
 * `[Renderer]` 右侧栏「产物」工作台容器组件（`design/0071`）。
 *
 * @remarks
 * 以 `sheet-on-select` 双栏工作台形态与 {@link RightSideCard} 协同：
 * - 右侧紧凑列表区（`[data-slot="right-artifacts-list"]`）承载作用域/类型/关键词筛选、
 *   未读新版本圆点、80ms 流式落笔状态、跨机/离线徽标与 30 天回收站入口；
 * - 左侧详情 Sheet 区（`[data-slot="right-artifacts-sheet"]`）在选定产物后展开，提供标题内联重命名、
 *   版本历史切换与恢复、服务端同源真实 Diff 对比、原始文件切页以及按产物类型分派挂载
 *   {@link DocumentArtifactViewer}、{@link WebArtifactViewer} 或 {@link PluginArtifactViewer}
 *   （缺插件/停用/熔断时自动退化至 {@link ArtifactFallbackView}）。
 */

import * as React from 'react';
import { useRouter } from '@tanstack/react-router';
import {
  ChevronDown,
  CloudOff,
  Eye,
  FileCode2,
  FileText,
  GitCompareArrows,
  Globe,
  History,
  Pencil,
  Puzzle,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildCanonicalArtifactRef,
  computeArtifactOriginHash,
  hasArtifactsV1Capability,
  type ArtifactSummaryDto,
} from '@shared/types/artifact';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import {
  artifactVersionDetailKey,
  commentTargetKey,
  useArtifactStore,
} from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ArtifactDiffView } from './ArtifactDiffView';
import { ArtifactFallbackView } from './ArtifactFallbackView';
import { ArtifactList } from './ArtifactList';
import { ArtifactTrashDrawer } from './ArtifactTrashDrawer';
import { ArtifactVersionHistory } from './ArtifactVersionHistory';
import { resolveArtifactTargetNodeId } from './artifactDeviceHelpers';
import { DocumentArtifactViewer } from './DocumentArtifactViewer';
import { PluginArtifactViewer } from './PluginArtifactViewer';
import { WebArtifactViewer } from './WebArtifactViewer';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link RightArtifactsPane} 组件属性契约。
 */
export interface RightArtifactsPaneProps {
  /** 所属右侧面板索引。 */
  readonly paneIdx: 0 | 1;
  /** 当前面板运行时状态快照。 */
  readonly pane: RightPaneState;
  /** 是否处于宽屏内嵌直显双栏模式。 */
  readonly inlineDetail?: boolean;
  /** 是否处于移动视口断点。 */
  readonly isMobileViewport?: boolean;
  /** 可选附加容器类名。 */
  readonly className?: string;
}

type ArtifactSheetSubView = 'viewer' | 'history' | 'diff' | 'raw';

const EMPTY_ARTIFACTS = Object.freeze([]) as readonly ArtifactSummaryDto[];
const EMPTY_FILES = Object.freeze([]) as readonly never[];
const EMPTY_VERSIONS = Object.freeze([]) as readonly never[];
const EMPTY_THREADS = Object.freeze([]) as readonly never[];

function belongsToSession(
  item: ArtifactSummaryDto | null | undefined,
  sessionId: string,
): item is ArtifactSummaryDto {
  if (!item || !sessionId) return false;
  return item.creatorSessionId === sessionId || item.latestSessionId === sessionId;
}

function renderSheetTypeIcon(typeName: string): React.ReactNode {
  if (typeName === 'document') {
    return <FileText className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'web') {
    return <Globe className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <Puzzle className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />;
}

// ==============================
// 导出右侧「产物」工作台组件
// ==============================

/**
 * `[Renderer]` 右侧栏「产物」完整工作台组件。
 */
export const RightArtifactsPane: React.FC<RightArtifactsPaneProps> = ({
  paneIdx,
  pane,
  inlineDetail = false,
  isMobileViewport = false,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');

  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = null;
  }

  // 1. 订阅产物 Store、会话上下文与连接能力（严格按当前会话与归属设备隔离，零读写全局 filters / selectedArtifactId）
  const byNode = useArtifactStore((s) => s.byNode);
  const nodeIdByArtifactId = useArtifactStore((s) => s.nodeIdByArtifactId);
  const topArtifacts = useArtifactStore((s) => s.artifacts);
  const topArtifactsById = useArtifactStore((s) => s.artifactsById);
  const topNextCursor = useArtifactStore((s) => s.nextCursor);
  const topLoadingList = useArtifactStore((s) => s.loadingList);
  const storeSelectedArtifactId = useArtifactStore((s) => s.selectedArtifactId);
  const storeSelectedVersion = useArtifactStore((s) => s.selectedVersion);
  const topVersionsByArtifactId = useArtifactStore((s) => s.versionsByArtifactId);
  const topVersionDetailByKey = useArtifactStore((s) => s.versionDetailByKey);
  const topOfflineCachedOnlyIds = useArtifactStore((s) => s.offlineCachedOnlyIds);
  const topWritingByArtifactId = useArtifactStore((s) => s.writingByArtifactId);
  const topHoldsByArtifactId = useArtifactStore((s) => s.holdsByArtifactId);
  const topTypesCatalog = useArtifactStore((s) => s.typesCatalog);
  const topTypesLoaded = useArtifactStore((s) => s.typesLoaded);
  const topCommentsByTargetKey = useArtifactStore((s) => s.commentsByTargetKey);
  const blockedRequestsByOrigin = useArtifactStore((s) => s.blockedRequestsByOrigin);
  const topWatching = useArtifactStore((s) => s.watching);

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

  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const cleanActiveSessionId = (activeSessionId ?? '').trim();
  const activeSessionNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? null);
  const session = useSessionStore((s) => s.view.session);
  const isArchivedSession = Boolean(
    session?.archivedUnixMs && Number(session.archivedUnixMs) > 0,
  );

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const legacyDaemonId = useConnectionStore((s) => s.connection.handshake?.daemonId ?? '');
  const legacyConnected = useConnectionStore((s) => s.connection.status === 'connected');
  const legacyHasArtifacts = useConnectionStore((s) =>
    hasArtifactsV1Capability(s.connection.handshake?.capabilities),
  );
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);

  const sessionNodeId =
    (activeSessionNodeId || focusedNodeId || activeNodeId || '').trim() || 'default';
  const sessionDevice = devices.length > 0 ? devicesById[sessionNodeId] : undefined;
  const isConnected =
    devices.length > 0 ? sessionDevice?.status === 'connected' : legacyConnected;
  const hasArtifactsCapability =
    devices.length > 0
      ? hasArtifactsV1Capability(sessionDevice?.handshake?.capabilities)
      : legacyHasArtifacts;
  const currentDaemonId = sessionDevice?.handshake?.daemonId ?? legacyDaemonId;

  const hasMultiDevicePool = devices.length > 0;
  const nodeBucket = byNode[sessionNodeId];
  const rawNodeArtifacts = hasMultiDevicePool
    ? (nodeBucket?.artifacts ?? EMPTY_ARTIFACTS)
    : (nodeBucket?.artifacts ?? topArtifacts);
  const rawNodeArtifactsById: Readonly<Record<string, ArtifactSummaryDto>> = hasMultiDevicePool
    ? (nodeBucket?.artifactsById ?? {})
    : (nodeBucket?.artifactsById ?? topArtifactsById);
  const nextCursor = cleanActiveSessionId
    ? (hasMultiDevicePool ? (nodeBucket?.nextCursor ?? '') : (nodeBucket?.nextCursor ?? topNextCursor))
    : '';
  const loadingList = cleanActiveSessionId
    ? (hasMultiDevicePool
        ? Boolean(nodeBucket?.loadingList)
        : (nodeBucket?.loadingList ?? topLoadingList))
    : false;
  const versionsByArtifactId = hasMultiDevicePool
    ? (nodeBucket?.versionsByArtifactId ?? {})
    : (nodeBucket?.versionsByArtifactId ?? topVersionsByArtifactId);
  const versionDetailByKey = hasMultiDevicePool
    ? (nodeBucket?.versionDetailByKey ?? {})
    : (nodeBucket?.versionDetailByKey ?? topVersionDetailByKey);
  const offlineCachedOnlyIds = hasMultiDevicePool
    ? (nodeBucket?.offlineCachedOnlyIds ?? {})
    : (nodeBucket?.offlineCachedOnlyIds ?? topOfflineCachedOnlyIds);
  const writingByArtifactId = hasMultiDevicePool
    ? (nodeBucket?.writingByArtifactId ?? {})
    : (nodeBucket?.writingByArtifactId ?? topWritingByArtifactId);
  const holdsByArtifactId = hasMultiDevicePool
    ? (nodeBucket?.holdsByArtifactId ?? {})
    : (nodeBucket?.holdsByArtifactId ?? topHoldsByArtifactId);
  const typesCatalog = hasMultiDevicePool
    ? (nodeBucket?.typesCatalog ?? [])
    : (nodeBucket?.typesCatalog ?? topTypesCatalog);
  const typesLoaded = hasMultiDevicePool
    ? Boolean(nodeBucket?.typesLoaded)
    : (nodeBucket?.typesLoaded ?? topTypesLoaded);
  const commentsByTargetKey = hasMultiDevicePool
    ? (nodeBucket?.commentsByTargetKey ?? {})
    : (nodeBucket?.commentsByTargetKey ?? topCommentsByTargetKey);
  const watching = hasMultiDevicePool
    ? Boolean(nodeBucket?.watching)
    : (nodeBucket?.watching ?? topWatching);

  const selectItemForSheet = useUiStore((s) => s.selectItemForSheet);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const pushToast = useUiStore((s) => s.pushToast);
  const artifactWebOfflineOnly = useUiStore((s) => s.artifactWebOfflineOnly);
  const setArtifactWebOfflineOnly = useUiStore((s) => s.setArtifactWebOfflineOnly);

  // 2. 对话内右侧面板独立本地交互与筛选态（绝不读写全局 ArtifactCanvas filters）
  const [trashOpen, setTrashOpen] = React.useState(false);
  const [sheetSubView, setSheetSubView] = React.useState<ArtifactSheetSubView>('viewer');
  const [diffRange, setDiffRange] = React.useState<{ readonly from: number; readonly to: number } | null>(
    null,
  );
  const [renamingHeader, setRenamingHeader] = React.useState(false);
  const [typeFilter, setTypeFilter] = React.useState('');
  const [searchInput, setSearchInput] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [localSelectedVersion, setLocalSelectedVersion] = React.useState<number | null>(null);

  React.useEffect(() => {
    setTrashOpen(false);
    setSheetSubView('viewer');
    setDiffRange(null);
    setRenamingHeader(false);
    setLocalSelectedVersion(null);
  }, [cleanActiveSessionId]);

  // 严格收敛于当前对话归属的未删除产物；新对话草稿态（!cleanActiveSessionId）直接短路为空列表
  const sessionArtifacts = React.useMemo<readonly ArtifactSummaryDto[]>(() => {
    if (!cleanActiveSessionId) return EMPTY_ARTIFACTS;
    const out: ArtifactSummaryDto[] = [];
    const seen = new Set<string>();
    for (const item of rawNodeArtifacts) {
      if (item.deletedUnixMs > 0 || !belongsToSession(item, cleanActiveSessionId)) continue;
      seen.add(item.artifactId);
      out.push(item);
    }
    for (const item of Object.values(rawNodeArtifactsById)) {
      if (seen.has(item.artifactId)) continue;
      if (item.deletedUnixMs > 0 || !belongsToSession(item, cleanActiveSessionId)) continue;
      seen.add(item.artifactId);
      out.push(item);
    }
    return out;
  }, [cleanActiveSessionId, rawNodeArtifacts, rawNodeArtifactsById]);

  // 3. 确定当前激活产物与有效查看版本（严格仅认当前会话 pane.selectedItemPath 且校验归属，绝不回退全局 selectedArtifactId 或跨机 topArtifactsById）
  const requestedPaneArtifactId = cleanActiveSessionId
    ? (pane.selectedItemPath || '').trim() || null
    : null;
  const candidateArtifact: ArtifactSummaryDto | null = requestedPaneArtifactId
    ? rawNodeArtifactsById[requestedPaneArtifactId] ??
      rawNodeArtifacts.find((entry) => entry.artifactId === requestedPaneArtifactId) ??
      null
    : null;
  const activeArtifact: ArtifactSummaryDto | null = belongsToSession(
    candidateArtifact,
    cleanActiveSessionId,
  )
    ? candidateArtifact
    : null;
  const activeArtifactId: string | null = activeArtifact
    ? activeArtifact.artifactId
    : requestedPaneArtifactId && !candidateArtifact
      ? requestedPaneArtifactId
      : null;
  const activeArtifactNodeId = resolveArtifactTargetNodeId({
    artifact: activeArtifact,
    artifactId: activeArtifact ? activeArtifact.artifactId : null,
    fallbackNodeId: sessionNodeId,
  });

  const isOverlaySheet = pane.sheetOpen && !inlineDetail;
  const showDetail = inlineDetail || Boolean(activeArtifactId && isOverlaySheet);
  const hideCompactList = isMobileViewport && showDetail;

  const effectiveVersion = React.useMemo(() => {
    if (!activeArtifact) return 1;
    if (localSelectedVersion !== null && localSelectedVersion > 0) {
      return localSelectedVersion;
    }
    if (
      storeSelectedArtifactId === activeArtifact.artifactId &&
      storeSelectedVersion !== null &&
      storeSelectedVersion > 0
    ) {
      return storeSelectedVersion;
    }
    return Math.max(1, activeArtifact.headVersion);
  }, [activeArtifact, localSelectedVersion, storeSelectedArtifactId, storeSelectedVersion]);

  const isHistoricalVersion = Boolean(
    activeArtifact && effectiveVersion < activeArtifact.headVersion,
  );
  const isReadOnly = Boolean(
    isArchivedSession || (activeArtifact && activeArtifact.deletedUnixMs > 0),
  );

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

  // 4. 初始列表、类型目录与实时事件订阅（严格绑定当前活跃会话；草稿态 !cleanActiveSessionId 绝不发拉取全量请求）
  const buildListRequest = React.useCallback(
    (override?: {
      readonly typeName?: string;
      readonly query?: string;
    }) => ({
      sessionId: cleanActiveSessionId,
      projectId: '',
      typeName: override?.typeName ?? typeFilter,
      query: override?.query ?? debouncedQuery,
      onlyDeleted: false,
      includeDeleted: false,
    }),
    [cleanActiveSessionId, debouncedQuery, typeFilter],
  );

  React.useEffect(() => {
    if (!isConnected || !hasArtifactsCapability) return;
    if (!typesLoaded) {
      void loadTypes(workspaceRoot, sessionNodeId);
    }
    if (!watching) {
      void startWatch(undefined, sessionNodeId);
    }
    if (!cleanActiveSessionId) return;
    void loadArtifacts(buildListRequest(), { nodeId: sessionNodeId });
  }, [
    buildListRequest,
    cleanActiveSessionId,
    hasArtifactsCapability,
    isConnected,
    loadArtifacts,
    loadTypes,
    sessionNodeId,
    startWatch,
    typesLoaded,
    watching,
    workspaceRoot,
  ]);

  // 5. 选中产物或版本变化时拉取元信息、版本历史、版本文件与评论，并推进已读水位
  React.useEffect(() => {
    if (!activeArtifactId) return;
    setSheetSubView('viewer');
    setDiffRange(null);
    setRenamingHeader(false);
    setLocalSelectedVersion(null);
  }, [activeArtifactId]);

  // 若时间线卡片直达时本地分桶尚未缓存该产物，拉取单条摘要后再由 belongsToSession 判定是否放行
  React.useEffect(() => {
    if (
      !showDetail ||
      !requestedPaneArtifactId ||
      candidateArtifact !== null ||
      !cleanActiveSessionId ||
      !isConnected ||
      !hasArtifactsCapability
    ) {
      return;
    }
    void refreshArtifact(requestedPaneArtifactId, false, sessionNodeId);
  }, [
    candidateArtifact,
    cleanActiveSessionId,
    hasArtifactsCapability,
    isConnected,
    refreshArtifact,
    requestedPaneArtifactId,
    sessionNodeId,
    showDetail,
  ]);

  React.useEffect(() => {
    if (!showDetail || !activeArtifact || !isConnected || !hasArtifactsCapability) return;
    void refreshArtifact(activeArtifact.artifactId, false, activeArtifactNodeId);
    void loadArtifactVersions(activeArtifact.artifactId, activeArtifactNodeId);
    void loadCommentThreads(
      {
        targetKind: 'ARTIFACT',
        targetId: activeArtifact.artifactId,
        includeResolved: true,
      },
      activeArtifactNodeId,
    );
  }, [
    activeArtifact?.artifactId,
    activeArtifactNodeId,
    hasArtifactsCapability,
    isConnected,
    loadArtifactVersions,
    loadCommentThreads,
    refreshArtifact,
    showDetail,
  ]);

  React.useEffect(() => {
    if (!showDetail || !activeArtifact || !isConnected || !hasArtifactsCapability) return;
    const detailKey = artifactVersionDetailKey(activeArtifact.artifactId, effectiveVersion);
    if (!versionDetailByKey[detailKey]) {
      void loadArtifactVersion(activeArtifact.artifactId, effectiveVersion, activeArtifactNodeId);
    }
  }, [
    activeArtifact,
    activeArtifactNodeId,
    effectiveVersion,
    hasArtifactsCapability,
    isConnected,
    loadArtifactVersion,
    showDetail,
    versionDetailByKey,
  ]);

  // 当通过外部入口（如时间线卡片）直接打开未读产物时自动推进单调已读水位。
  React.useEffect(() => {
    if (!showDetail || !activeArtifact) return;
    if (activeArtifact.headVersion > activeArtifact.seenVersion) {
      void markArtifactSeen(
        activeArtifact.artifactId,
        activeArtifact.headVersion,
        activeArtifactNodeId,
      );
    }
  }, [activeArtifact, activeArtifactNodeId, markArtifactSeen, showDetail]);

  // 6. 交互处理动作
  const handleSelectArtifact = React.useCallback(
    (item: ArtifactSummaryDto) => {
      const targetNode = resolveArtifactTargetNodeId({
        artifact: item,
        fallbackNodeId: sessionNodeId,
      });
      setTrashOpen(false);
      setSheetSubView('viewer');
      setDiffRange(null);
      setRenamingHeader(false);
      setLocalSelectedVersion(null);
      selectItemForSheet(paneIdx, item.artifactId);
      if (item.headVersion > item.seenVersion) {
        void markArtifactSeen(item.artifactId, item.headVersion, targetNode);
      }
    },
    [markArtifactSeen, paneIdx, selectItemForSheet, sessionNodeId],
  );

  const handleTypeFilterChange = React.useCallback(
    (nextType: string) => {
      setTypeFilter(nextType);
      if (!cleanActiveSessionId) return;
      void loadArtifacts(buildListRequest({ typeName: nextType }), { nodeId: sessionNodeId });
    },
    [buildListRequest, cleanActiveSessionId, loadArtifacts, sessionNodeId],
  );

  const handleQueryChange = React.useCallback((nextQuery: string) => {
    setSearchInput(nextQuery);
  }, []);

  const handleQueryDebouncedChange = React.useCallback(
    (nextQuery: string) => {
      setDebouncedQuery(nextQuery);
      if (!cleanActiveSessionId) return;
      void loadArtifacts(buildListRequest({ query: nextQuery }), { nodeId: sessionNodeId });
    },
    [buildListRequest, cleanActiveSessionId, loadArtifacts, sessionNodeId],
  );

  const handleResetFilters = React.useCallback(() => {
    setSearchInput('');
    setDebouncedQuery('');
    setTypeFilter('');
    if (!cleanActiveSessionId) return;
    void loadArtifacts(buildListRequest({ typeName: '', query: '' }), {
      nodeId: sessionNodeId,
    });
  }, [buildListRequest, cleanActiveSessionId, loadArtifacts, sessionNodeId]);

  const handleRefreshList = React.useCallback(() => {
    if (!cleanActiveSessionId) return;
    void loadArtifacts(buildListRequest(), { nodeId: sessionNodeId });
  }, [buildListRequest, cleanActiveSessionId, loadArtifacts, sessionNodeId]);

  const handleLoadMore = React.useCallback(() => {
    if (!nextCursor || !cleanActiveSessionId) return;
    void loadArtifacts(
      { ...buildListRequest(), cursor: nextCursor },
      { append: true, nodeId: sessionNodeId },
    );
  }, [buildListRequest, cleanActiveSessionId, loadArtifacts, nextCursor, sessionNodeId]);

  const handleRename = React.useCallback(
    async (artifactId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      const targetNode = resolveArtifactTargetNodeId({
        artifactId,
        fallbackNodeId: sessionNodeId,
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
    [pushToast, renameArtifact, sessionNodeId, t],
  );

  const handleDelete = React.useCallback(
    async (item: ArtifactSummaryDto) => {
      const targetNode = resolveArtifactTargetNodeId({
        artifact: item,
        fallbackNodeId: sessionNodeId,
      });
      try {
        const deleted = await deleteArtifact({ artifactId: item.artifactId }, targetNode);
        if (deleted) {
          if (activeArtifactId === item.artifactId) {
            setLocalSelectedVersion(null);
            collapsePaneSheet(paneIdx);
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
      activeArtifactId,
      collapsePaneSheet,
      deleteArtifact,
      paneIdx,
      pushToast,
      sessionNodeId,
      t,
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
            sessionId: activeSessionId ?? undefined,
            note,
          },
          activeArtifactNodeId,
        );
        if (res?.artifact) {
          setSheetSubView('viewer');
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
      t,
    ],
  );

  const handleOpenDiff = React.useCallback(
    (fromVer: number, toVer: number) => {
      setDiffRange({ from: Math.max(1, fromVer), to: Math.max(1, toVer) });
      setSheetSubView('diff');
    },
    [],
  );

  const handleToggleDiffView = React.useCallback(() => {
    if (!activeArtifact) return;
    if (sheetSubView === 'diff') {
      setSheetSubView('viewer');
      return;
    }
    const toVer = effectiveVersion;
    const fromVer = Math.max(1, toVer - 1);
    setDiffRange({ from: fromVer, to: toVer });
    setSheetSubView('diff');
  }, [activeArtifact, effectiveVersion, sheetSubView]);

  const handleOpenMarket = React.useCallback(
    (pluginId?: string) => {
      const marketNodeId =
        activeArtifactNodeId && activeArtifactNodeId !== 'all'
          ? activeArtifactNodeId
          : sessionNodeId !== 'all'
            ? sessionNodeId
            : activeNodeId;
      if (router && marketNodeId) {
        void router.navigate({
          to: '/nodes/$nodeId/market' as never,
          params: { nodeId: marketNodeId } as never,
          search: (pluginId
            ? { view: 'discover', section: 'plugins', plugin: pluginId }
            : { view: 'discover', section: 'plugins' }) as never,
        });
      }
    },
    [activeArtifactNodeId, activeNodeId, router, sessionNodeId],
  );

  const renderDetailBody = (): React.ReactNode => {
    if (!activeArtifact) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-[12.5px] text-muted-foreground">
          {t('artifacts.empty.selectToInspect')}
        </div>
      );
    }

    if (sheetSubView === 'history') {
      return (
        <ArtifactVersionHistory
          artifact={activeArtifact}
          versions={activeVersions}
          activeVersion={effectiveVersion}
          readOnly={isReadOnly}
          onSelectVersion={(ver) => {
            setLocalSelectedVersion(ver);
            setSheetSubView('viewer');
          }}
          onCompareVersions={handleOpenDiff}
          onRestoreVersion={handleRestoreVersion}
          onClose={() => setSheetSubView('viewer')}
        />
      );
    }

    if (sheetSubView === 'diff') {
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
          onClose={() => setSheetSubView('viewer')}
        />
      );
    }

    if (sheetSubView === 'raw') {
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
          sessionId={activeSessionId}
          activeHold={activeHold}
          isWriting={Boolean(activeWriting?.live)}
          threads={activeThreads}
          onSavedVersion={(nextVer) => {
            setLocalSelectedVersion(null);
            void loadArtifactVersions(activeArtifact.artifactId, activeArtifactNodeId);
            void markArtifactSeen(activeArtifact.artifactId, nextVer, activeArtifactNodeId);
          }}
          onOpenDiff={handleOpenDiff}
          onInspectRawFiles={() => setSheetSubView('raw')}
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
          sessionId={activeSessionId}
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
        sessionId={activeSessionId}
        onOpenMarket={handleOpenMarket}
      />
    );
  };

  return (
    <div
      data-slot="right-artifacts-pane"
      data-pane-idx={paneIdx}
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      data-mobile={isMobileViewport ? 'true' : 'false'}
      className={cn('flex min-h-0 flex-1 overflow-hidden select-none', className)}
    >
      {/* 左侧详情 Sheet 区 */}
      {showDetail ? (
        <div
          data-slot="right-artifacts-sheet"
          data-sheet-detail-pane={paneIdx}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
        >
          {/* Sheet 顶栏：标题内联重命名、版本选择器、差异/源码开关与操作 */}
          {activeArtifact ? (
            <div
              data-slot="artifact-sheet-header"
              className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {renderSheetTypeIcon(activeArtifact.typeName)}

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
                    inputClassName="h-6.5 px-2 text-[12.5px] font-medium"
                  />
                ) : (
                  <button
                    type="button"
                    data-slot="artifact-sheet-title"
                    disabled={isReadOnly}
                    onClick={() => {
                      if (!isReadOnly) setRenamingHeader(true);
                    }}
                    title={isReadOnly ? activeArtifact.title : t('artifacts.actions.rename')}
                    className={cn(
                      'min-w-0 truncate rounded px-1 py-0.5 text-left text-[13px] font-medium text-foreground tx-fast',
                      !isReadOnly && 'cursor-pointer hover:bg-accent/70',
                    )}
                  >
                    {activeArtifact.title}
                  </button>
                )}

                <ActionTooltip content={t('artifacts.actions.openHistory')} side="bottom">
                  <button
                    type="button"
                    data-slot="artifact-version-trigger"
                    aria-pressed={sheetSubView === 'history'}
                    onClick={() =>
                      setSheetSubView((prev) => (prev === 'history' ? 'viewer' : 'history'))
                    }
                    className={cn(
                      'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 font-mono text-[11px] tabular tx-fast',
                      sheetSubView === 'history'
                        ? 'border-emphasis/40 bg-emphasis/10 text-emphasis'
                        : 'border-border/80 bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <History className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('artifacts.badges.versionTag', { version: effectiveVersion })}</span>
                    <ChevronDown className="size-3 opacity-75" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </ActionTooltip>

                {isOfflineCached ? (
                  <StatusMicroBadge
                    tone="amber"
                    icon={<CloudOff className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                  >
                    {t('artifacts.badges.offlineCached')}
                  </StatusMicroBadge>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                {activeArtifact.headVersion >= 2 ? (
                  <ActionTooltip content={t('artifacts.actions.openDiff')} side="bottom">
                    <button
                      type="button"
                      data-slot="artifact-diff-toggle"
                      aria-pressed={sheetSubView === 'diff'}
                      aria-label={t('artifacts.actions.openDiff')}
                      onClick={handleToggleDiffView}
                      className={cn(
                        'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium tx-fast',
                        sheetSubView === 'diff'
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                      )}
                    >
                      <GitCompareArrows className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('artifacts.actions.openDiff')}</span>
                    </button>
                  </ActionTooltip>
                ) : null}

                <ActionTooltip
                  content={
                    sheetSubView === 'raw'
                      ? t('artifacts.actions.viewRendered')
                      : t('artifacts.actions.viewRawFiles')
                  }
                  side="bottom"
                >
                  <button
                    type="button"
                    data-slot="artifact-raw-toggle"
                    aria-pressed={sheetSubView === 'raw'}
                    aria-label={
                      sheetSubView === 'raw'
                        ? t('artifacts.actions.viewRendered')
                        : t('artifacts.actions.viewRawFiles')
                    }
                    onClick={() =>
                      setSheetSubView((prev) => (prev === 'raw' ? 'viewer' : 'raw'))
                    }
                    className={cn(
                      'flex size-7 cursor-pointer items-center justify-center rounded-md tx-fast',
                      sheetSubView === 'raw'
                        ? 'bg-accent text-foreground'
                        : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                    )}
                  >
                    {sheetSubView === 'raw' ? (
                      <Eye className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <FileCode2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                </ActionTooltip>

                {!isReadOnly ? (
                  <>
                    <ActionTooltip content={t('artifacts.actions.rename')} side="bottom">
                      <button
                        type="button"
                        data-slot="artifact-rename-btn"
                        aria-label={t('artifacts.actions.rename')}
                        onClick={() => setRenamingHeader(true)}
                        className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
                      >
                        <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </ActionTooltip>

                    <ActionTooltip content={t('artifacts.actions.delete')} side="bottom">
                      <button
                        type="button"
                        data-slot="artifact-delete-btn"
                        aria-label={t('artifacts.actions.delete')}
                        onClick={() => void handleDelete(activeArtifact)}
                        className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </ActionTooltip>
                  </>
                ) : null}

                {!isMobileViewport && inlineDetail ? (
                  <ActionTooltip content={t('artifacts.actions.close')} side="bottom">
                    <button
                      type="button"
                      data-slot="artifact-close-inline-btn"
                      aria-label={t('artifacts.actions.close')}
                      onClick={() => {
                        setLocalSelectedVersion(null);
                        collapsePaneSheet(paneIdx);
                      }}
                      className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                    >
                      <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </ActionTooltip>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* 历史版本只读横幅 */}
          {activeArtifact && isHistoricalVersion && sheetSubView === 'viewer' ? (
            <div
              data-slot="artifact-historical-banner"
              role="status"
              className="flex shrink-0 items-center justify-between gap-2 border-b border-amber/30 bg-amber/10 px-3.5 py-1.5 text-[11.5px] text-foreground"
            >
              <span>
                {t('artifacts.history.readOnlyBanner', { version: effectiveVersion })}
              </span>
              <button
                type="button"
                data-slot="artifact-back-latest-btn"
                onClick={() => {
                  setLocalSelectedVersion(null);
                  if (storeSelectedArtifactId === activeArtifact.artifactId && storeSelectedVersion !== null) {
                    useArtifactStore
                      .getState()
                      .selectArtifact(activeArtifact.artifactId, null, activeArtifactNodeId);
                  }
                }}
                className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
              >
                {t('artifacts.history.backToLatest')}
              </button>
            </div>
          ) : null}

          {/* 详情主体 */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{renderDetailBody()}</div>
        </div>
      ) : null}

      {/* 右侧紧凑列表 / 回收站区 */}
      {!hideCompactList ? (
        <div
          data-slot="right-artifacts-list"
          className={cn(
            'flex min-h-0 min-w-0 flex-col overflow-hidden bg-background',
            showDetail ? 'w-[288px] shrink-0 border-l border-border' : 'w-full flex-1',
          )}
        >
          {trashOpen ? (
            <ArtifactTrashDrawer
              typesCatalog={typesCatalog}
              scopeNodeId={sessionNodeId}
              sessionScoped
              sessionId={cleanActiveSessionId}
              onRestored={() => {
                if (cleanActiveSessionId) {
                  void loadArtifacts(buildListRequest(), { nodeId: sessionNodeId });
                }
              }}
              onClose={() => setTrashOpen(false)}
            />
          ) : (
            <ArtifactList
              artifacts={sessionArtifacts}
              loadingList={loadingList}
              nextCursor={nextCursor}
              scope="session"
              hideScopeSelector
              typeFilter={typeFilter}
              query={searchInput}
              activeSessionId={cleanActiveSessionId || null}
              currentDaemonId={currentDaemonId}
              nodeIdByArtifactId={nodeIdByArtifactId}
              selectedArtifactId={activeArtifact ? activeArtifact.artifactId : null}
              typesCatalog={typesCatalog}
              writingByArtifactId={writingByArtifactId}
              holdsByArtifactId={holdsByArtifactId}
              offlineCachedOnlyIds={offlineCachedOnlyIds}
              readOnly={isArchivedSession}
              onTypeFilterChange={handleTypeFilterChange}
              onQueryChange={handleQueryChange}
              onQueryDebouncedChange={handleQueryDebouncedChange}
              onResetFilters={handleResetFilters}
              onRefresh={handleRefreshList}
              onLoadMore={nextCursor ? handleLoadMore : undefined}
              onOpenTrash={() => setTrashOpen(true)}
              onSelectArtifact={handleSelectArtifact}
              onRenameArtifact={handleRename}
              onDeleteArtifact={handleDelete}
            />
          )}
        </div>
      ) : null}
    </div>
  );
};
RightArtifactsPane.displayName = 'RightArtifactsPane';

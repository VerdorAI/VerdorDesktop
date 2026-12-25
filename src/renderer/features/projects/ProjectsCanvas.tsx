/**
 * `[Renderer]` 幽篁「项目管理」（工作区级管控 · Beta）独立画板主视图（对应 `/nodes/$nodeId/projects`）。
 *
 * @remarks
 * - 顶栏为单层 `52px` 无硬底线 L 型顶栏，标题紧邻低饱和琥珀色 `Beta` 标识；
 * - 内部左侧 `244px` 素净项目列（顶部「总览」+ 透明平铺关联项目行 + 底部「从项目库添加」）；
 * - 内部右侧支持「概览 / 变更 / 关系画板」三视图切换，以及原地复用输入舱直聊（严格禁 RightSide）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { PanelLeftOpen, Pencil, Pin, Plus } from 'lucide-react';
import type { RegisteredRepo__Output } from '@shared/types/index';
import type { ProjectsCanvasMode, ProjectsCanvasTab, ProjectsSearch } from '@/app/routes';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  lookupCanvasRepoGit,
  lookupCanvasRepoWorktrees,
  lookupSelectedWorkdir,
  useWorkspaceCanvasStore,
} from '@/stores/workspace-canvas.store';
import {
  collectScopedProjectsData,
  listConnectedProjectDevices,
  ProjectDeviceBadge,
  resolveProjectsEffectiveScope,
} from './projectDeviceHelpers';
import {
  aggregateWorkspaceStats,
  groupWorkspaces,
  resolveWorkspaceMeta,
  resolveWorkspaceSessions,
} from './workspaceCanvasHelpers';
import { WorkspaceChangesView } from './WorkspaceChangesView';
import { WorkspaceInlineChatPane } from './WorkspaceInlineChatPane';
import {
  CreateWorkdirDialog,
  CreateWorkspaceDialog,
  EditWorkspaceDialog,
  ManageWorkspaceReposDialog,
} from './WorkspaceModals';
import { AddProjectDialog, RemoveProjectDialog } from './ProjectLibraryModals';
import { ProjectDetailView } from './ProjectDetailView';
import { ProjectsLibraryView } from './ProjectsLibraryView';
import { TagsSplitView } from './TagsSplitView';
import { WorkspaceOverviewView } from './WorkspaceOverviewView';
import { WorkspaceRelationBoard } from './WorkspaceRelationBoard';

// ==============================
// 私有分段常量
// ==============================

const NARROW_SIDEBAR_BREAKPOINT = 1024;

function readViewportWidth(): number {
  return typeof window === 'undefined' ? 1440 : window.innerWidth;
}

function subscribeViewportWidth(onResize: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}

// ==============================
// 导出工作区画板主组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/projects` 路由挂载的项目管理独立画板组件。
 */
export const ProjectsCanvas: React.FC = () => {
  const { t } = useAppTranslation('projects');
  const location = useLocation();
  const navigate = useNavigate();

  const tabOptions = React.useMemo<
    ReadonlyArray<{ readonly value: ProjectsCanvasTab; readonly label: string }>
  >(
    () => [
      { value: 'overview', label: t('canvas.tabOverview') },
      { value: 'changes', label: t('canvas.tabChanges') },
      { value: 'board', label: t('canvas.tabBoard') },
    ],
    [t],
  );

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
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
    devices.length > 0 ? effectiveScope : activeNodeId || focusedNodeId || '';
  const nodeKey =
    effectiveScope === 'all' ? 'all' : effectiveScope || activeNodeId || 'default';

  // 从路由路径 `/nodes/$nodeId/projects` 同步外部直达时的设备范围（如 `/nodes/all/projects`）
  const routeNodeSegment = React.useMemo(() => {
    const match = location.pathname.match(/^\/nodes\/([^/]+)\/projects(?:\/|$)/);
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

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const pushToast = useUiStore((s) => s.pushToast);

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topLevelWorkspacePresets = useProjectStore((s) => s.workspacePresets);
  const topLevelRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const loadingRepos = useProjectStore((s) => s.loadingRepos);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const topLevelProjectsById = useProjectStore((s) => s.projectsById);
  const loadForNode = useProjectStore((s) => s.loadForNode);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const saveWorkspacePreset = useProjectStore((s) => s.saveWorkspacePreset);
  const deleteWorkspacePreset = useProjectStore((s) => s.deleteWorkspacePreset);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);
  const projectNode = useProjectStore((s) => s.projectNode);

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
    () => scopedData.scopedPresets.map((e) => e.preset),
    [scopedData.scopedPresets],
  );
  const registeredRepos = React.useMemo(
    () => scopedData.scopedRepos.map((e) => e.repo),
    [scopedData.scopedRepos],
  );
  const projectsById = scopedData.projectsById;

  const sessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const setDraftTagIds = useSessionStore((s) => s.setDraftTagIds);

  const repoGitByPath = useWorkspaceCanvasStore((s) => s.repoGitByPath);
  const repoWorktreesByPath = useWorkspaceCanvasStore((s) => s.repoWorktreesByPath);
  const selectedWorkdirByKey = useWorkspaceCanvasStore((s) => s.selectedWorkdirByKey);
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
  const lastViewMemory = useWorkspaceCanvasStore((s) => s.lastViewByNode[nodeKey]);
  const setLastProjectsView = useWorkspaceCanvasStore((s) => s.setLastProjectsView);
  const refreshRepoPaths = useWorkspaceCanvasStore((s) => s.refreshRepoPaths);
  const setSelectedWorkdir = useWorkspaceCanvasStore((s) => s.setSelectedWorkdir);
  const createWorktreeForRepo = useWorkspaceCanvasStore((s) => s.createWorktreeForRepo);
  const setLocalWorkspaceMeta = useWorkspaceCanvasStore((s) => s.setLocalWorkspaceMeta);
  const clearLocalWorkspaceMeta = useWorkspaceCanvasStore((s) => s.clearLocalWorkspaceMeta);

  const [createWsOpen, setCreateWsOpen] = React.useState(false);
  const [createWsInitialRepoIds, setCreateWsInitialRepoIds] = React.useState<string[]>([]);
  const [createWsTargetNodeId, setCreateWsTargetNodeId] = React.useState<string | undefined>(
    undefined,
  );
  const [addProjectOpen, setAddProjectOpen] = React.useState(false);
  const [tagCreateTrigger, setTagCreateTrigger] = React.useState(0);
  const [removingRepoTarget, setRemovingRepoTarget] = React.useState<{
    readonly repo: RegisteredRepo__Output;
    readonly nodeId?: string;
  } | null>(null);
  const [manageReposOpen, setManageReposOpen] = React.useState(false);
  const [editWsOpen, setEditWsOpen] = React.useState(false);
  const [createWorkdirOpen, setCreateWorkdirOpen] = React.useState(false);
  const [createWorkdirTarget, setCreateWorkdirTarget] = React.useState<{
    readonly repo: RegisteredRepo__Output;
    readonly nodeId?: string;
  } | null>(null);
  const [refreshingGit, setRefreshingGit] = React.useState(false);

  const search = (location.search ?? {}) as ProjectsSearch;
  const activeTab: ProjectsCanvasTab =
    search.tab === 'changes' || search.tab === 'board' ? search.tab : 'overview';
  const activeMode: ProjectsCanvasMode = search.mode === 'chat' ? 'chat' : 'board';
  const activeChatSessionId = activeMode === 'chat' ? search.session ?? null : null;
  const isTagsView =
    search.view === 'tags' ||
    (!search.view && !search.ws && lastViewMemory?.view === 'tags');
  const isLibraryView =
    !isTagsView &&
    (search.view === 'library' ||
      (!search.view &&
        !search.ws &&
        (lastViewMemory?.view === 'library' || workspacePresets.length === 0)));
  const libraryUnsupported = React.useMemo(() => {
    if (devices.length > 0 && effectiveScope === 'all' && connectedDevices.length > 0) {
      return connectedDevices.every((dev) => Boolean(unsupportedByNode[dev.deviceId]));
    }
    return Boolean(unsupportedByNode[nodeKey]);
  }, [connectedDevices, devices.length, effectiveScope, nodeKey, unsupportedByNode]);

  const handleScopeChange = React.useCallback(
    (nextScope: 'all' | string) => {
      lastSyncedRouteSegmentRef.current = nextScope;
      const nextSearch: ProjectsSearch = {};
      if (isTagsView) {
        nextSearch.view = 'tags';
      } else if (isLibraryView) {
        nextSearch.view = 'library';
      } else if (search.tab && search.tab !== 'overview') {
        nextSearch.tab = search.tab;
      }
      void navigate({
        to: '/nodes/$nodeId/projects',
        params: { nodeId: nextScope },
        search: nextSearch,
      });
    },
    [isLibraryView, isTagsView, navigate, search.tab],
  );

  const allExistingTags = React.useMemo(() => {
    const set = new Set<string>();
    for (const r of registeredRepos) {
      for (const tag of r.tags ?? []) {
        const trimmed = tag.trim();
        if (trimmed) set.add(trimmed);
      }
    }
    return Array.from(set);
  }, [registeredRepos]);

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

  const reposById = React.useMemo<Record<string, RegisteredRepo__Output>>(() => {
    const map: Record<string, RegisteredRepo__Output> = {};
    for (const repo of registeredRepos) {
      map[repo.repoId] = repo;
    }
    return map;
  }, [registeredRepos]);

  const grouped = React.useMemo(
    () => groupWorkspaces(workspacePresets, '', reposById, localMetaByWorkspaceId),
    [localMetaByWorkspaceId, reposById, workspacePresets],
  );

  const defaultWs =
    grouped.pinned[0] ?? grouped.active[0] ?? grouped.drafts[0] ?? workspacePresets[0] ?? null;

  const activeWorkspace = React.useMemo(() => {
    if (search.ws) {
      const matched = workspacePresets.find((w) => w.workspaceId === search.ws);
      if (matched) return matched;
    }
    if (lastViewMemory?.view === 'workspace' && lastViewMemory.workspaceId) {
      const matched = workspacePresets.find((w) => w.workspaceId === lastViewMemory.workspaceId);
      if (matched) return matched;
    }
    return defaultWs;
  }, [defaultWs, lastViewMemory, search.ws, workspacePresets]);

  const activeWorkspaceNodeId = React.useMemo(() => {
    if (!activeWorkspace) {
      return effectiveScope !== 'all'
        ? effectiveScope
        : focusedNodeId || activeNodeId || undefined;
    }
    return (
      scopedData.presetNodeById[activeWorkspace.workspaceId] ||
      (effectiveScope !== 'all' ? effectiveScope : focusedNodeId || activeNodeId || undefined)
    );
  }, [
    activeNodeId,
    activeWorkspace,
    effectiveScope,
    focusedNodeId,
    scopedData.presetNodeById,
  ]);
  const activeWorkspaceDevice = activeWorkspaceNodeId
    ? devicesById[activeWorkspaceNodeId]
    : undefined;
  const activeWorkspaceSameNodeRepos = React.useMemo(() => {
    if (activeWorkspaceNodeId && scopedData.reposByNode[activeWorkspaceNodeId]) {
      return [...scopedData.reposByNode[activeWorkspaceNodeId]];
    }
    return registeredRepos;
  }, [activeWorkspaceNodeId, registeredRepos, scopedData.reposByNode]);
  const activeWorkspaceReposById = React.useMemo<Record<string, RegisteredRepo__Output>>(() => {
    const map: Record<string, RegisteredRepo__Output> = {};
    for (const repo of activeWorkspaceSameNodeRepos) {
      map[repo.repoId] = repo;
    }
    return map;
  }, [activeWorkspaceSameNodeRepos]);

  const detailRepo = React.useMemo(() => {
    if (!isLibraryView || !search.detailRepo) return null;
    return reposById[search.detailRepo] ?? null;
  }, [isLibraryView, reposById, search.detailRepo]);

  const detailRepoNodeId = detailRepo
    ? scopedData.repoNodeById[detailRepo.repoId] ||
      (effectiveScope !== 'all' ? effectiveScope : focusedNodeId || activeNodeId || undefined)
    : undefined;
  const detailRepoWorkspaces = React.useMemo(() => {
    if (detailRepoNodeId && scopedData.workspacesByNode[detailRepoNodeId]) {
      return [...scopedData.workspacesByNode[detailRepoNodeId]];
    }
    return workspacePresets;
  }, [detailRepoNodeId, scopedData.workspacesByNode, workspacePresets]);
  const detailRepoSessions = React.useMemo(() => {
    if (detailRepoNodeId && sessionsByNode[detailRepoNodeId]) {
      return sessionsByNode[detailRepoNodeId];
    }
    return sessions;
  }, [detailRepoNodeId, sessions, sessionsByNode]);

  // 记忆当前节点的最近一级视图，并在携带一次性 add=true 参数时自动拉起对应新建弹窗后清理 URL
  React.useEffect(() => {
    if (isTagsView) {
      setLastProjectsView(nodeKey, { view: 'tags' });
    } else if (isLibraryView) {
      setLastProjectsView(nodeKey, { view: 'library' });
    } else if (activeWorkspace) {
      setLastProjectsView(nodeKey, { view: 'workspace', workspaceId: activeWorkspace.workspaceId });
    }
  }, [activeWorkspace, isLibraryView, isTagsView, nodeKey, setLastProjectsView]);

  React.useEffect(() => {
    if (!search.add || !routeNodeParam) return;
    if (isTagsView) {
      setTagCreateTrigger((n) => n + 1);
      void navigate({
        to: '/nodes/$nodeId/projects',
        params: { nodeId: routeNodeParam },
        search: {
          view: 'tags',
          ...(search.tag ? { tag: search.tag } : {}),
          ...(search.tagTab ? { tagTab: search.tagTab } : {}),
        },
        replace: true,
      });
      return;
    }
    setAddProjectOpen(true);
    void navigate({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: routeNodeParam },
      search: { view: 'library' },
      replace: true,
    });
  }, [isTagsView, navigate, routeNodeParam, search.add, search.tag, search.tagTab]);

  // 当项目库已加载完成但 URL 中的 detailRepo 已不存在时，自动静默清理悬空查询参数
  React.useEffect(() => {
    if (!isLibraryView || !search.detailRepo || loadingRepos || detailRepo || !routeNodeParam) return;
    void navigate({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: routeNodeParam },
      search: { view: 'library' },
      replace: true,
    });
  }, [detailRepo, isLibraryView, loadingRepos, navigate, routeNodeParam, search.detailRepo]);

  const activeMeta = React.useMemo(
    () =>
      activeWorkspace
        ? resolveWorkspaceMeta(
            activeWorkspace,
            (activeWorkspaceNodeId
              ? localMetaByNode[activeWorkspaceNodeId]?.[activeWorkspace.workspaceId]
              : undefined) ?? localMetaByWorkspaceId?.[activeWorkspace.workspaceId],
          )
        : { description: '', pinned: false },
    [activeWorkspace, activeWorkspaceNodeId, localMetaByNode, localMetaByWorkspaceId],
  );

  const resolvedRepos = React.useMemo<RegisteredRepo__Output[]>(() => {
    if (!activeWorkspace) return [];
    const list: RegisteredRepo__Output[] = [];
    for (const repoId of activeWorkspace.repoIds) {
      const repo = activeWorkspaceReposById[repoId] ?? reposById[repoId];
      if (repo) list.push(repo);
    }
    return list;
  }, [activeWorkspace, activeWorkspaceReposById, reposById]);

  const missingRepoIds = React.useMemo<string[]>(() => {
    if (!activeWorkspace) return [];
    return activeWorkspace.repoIds.filter(
      (repoId) => !activeWorkspaceReposById[repoId] && !reposById[repoId],
    );
  }, [activeWorkspace, activeWorkspaceReposById, reposById]);

  const focusRepoId = React.useMemo(() => {
    if (!activeWorkspace || !search.repo || search.repo === 'all') return null;
    return activeWorkspace.repoIds.includes(search.repo) &&
      (activeWorkspaceReposById[search.repo] || reposById[search.repo])
      ? search.repo
      : null;
  }, [activeWorkspace, activeWorkspaceReposById, reposById, search.repo]);

  const selectedRepo = focusRepoId
    ? activeWorkspaceReposById[focusRepoId] ?? reposById[focusRepoId] ?? null
    : null;

  // 按需拉取当前工作区所有关联项目的 Git 与工作目录状态（严格按所属设备路由）
  const activeRepoPaths = React.useMemo(() => {
    if (!activeWorkspace) return [];
    const paths = new Set<string>();
    for (const repo of resolvedRepos) {
      if (repo.originRootPath) paths.add(repo.originRootPath);
      const selectedDir = lookupSelectedWorkdir(
        selectedWorkdirByKey,
        activeWorkspace.workspaceId,
        repo.repoId,
        activeWorkspaceNodeId,
      );
      if (selectedDir) paths.add(selectedDir);
    }
    return Array.from(paths);
  }, [activeWorkspace, activeWorkspaceNodeId, resolvedRepos, selectedWorkdirByKey]);

  React.useEffect(() => {
    if (activeRepoPaths.length === 0) return;
    void refreshRepoPaths(
      activeRepoPaths,
      activeWorkspaceNodeId ? { nodeId: activeWorkspaceNodeId } : undefined,
    );
  }, [activeRepoPaths, activeWorkspaceNodeId, refreshRepoPaths]);

  const updateSearch = React.useCallback(
    (patch: Partial<ProjectsSearch>) => {
      if (!routeNodeParam) return;
      const next: ProjectsSearch = {
        ...(activeWorkspace ? { ws: activeWorkspace.workspaceId } : {}),
        ...(search.repo ? { repo: search.repo } : {}),
        ...(search.tab ? { tab: search.tab } : {}),
        ...(search.mode ? { mode: search.mode } : {}),
        ...(search.session ? { session: search.session } : {}),
        ...patch,
      };
      // 清除 undefined 键，保持 URL 简洁
      const cleaned: ProjectsSearch = {};
      if (next.ws) cleaned.ws = next.ws;
      if (next.repo && next.repo !== 'all') cleaned.repo = next.repo;
      if (next.tab && next.tab !== 'overview') cleaned.tab = next.tab;
      if (next.mode === 'chat') cleaned.mode = 'chat';
      if (next.mode === 'chat' && next.session) cleaned.session = next.session;

      void navigate({
        to: '/nodes/$nodeId/projects',
        params: { nodeId: routeNodeParam },
        search: cleaned,
      });
    },
    [activeWorkspace, navigate, routeNodeParam, search.mode, search.repo, search.session, search.tab],
  );

  const activeWorkspaceSessionsSource = React.useMemo(() => {
    if (activeWorkspaceNodeId && sessionsByNode[activeWorkspaceNodeId]) {
      return sessionsByNode[activeWorkspaceNodeId];
    }
    return sessions;
  }, [activeWorkspaceNodeId, sessions, sessionsByNode]);

  const allWorkspaceSessions = React.useMemo(
    () =>
      activeWorkspace
        ? resolveWorkspaceSessions(
            activeWorkspace,
            activeWorkspaceSessionsSource,
            projectsById,
            null,
          )
        : [],
    [activeWorkspace, activeWorkspaceSessionsSource, projectsById],
  );

  const scopedSessions = React.useMemo(
    () =>
      activeWorkspace
        ? resolveWorkspaceSessions(
            activeWorkspace,
            activeWorkspaceSessionsSource,
            projectsById,
            focusRepoId,
          )
        : [],
    [activeWorkspace, activeWorkspaceSessionsSource, focusRepoId, projectsById],
  );

  const allStats = React.useMemo(
    () =>
      activeWorkspace
        ? aggregateWorkspaceStats(
            resolvedRepos,
            repoGitByPath,
            repoWorktreesByPath,
            selectedWorkdirByKey,
            activeWorkspace.workspaceId,
            activeWorkspaceNodeId,
          )
        : { totalChanged: 0, totalPlus: 0, totalMinus: 0, totalWorkdirs: 0, diffItems: [] },
    [
      activeWorkspace,
      activeWorkspaceNodeId,
      repoGitByPath,
      repoWorktreesByPath,
      resolvedRepos,
      selectedWorkdirByKey,
    ],
  );

  const scopedStats = React.useMemo(() => {
    if (!activeWorkspace) return allStats;
    if (!selectedRepo) return allStats;
    return aggregateWorkspaceStats(
      [selectedRepo],
      repoGitByPath,
      repoWorktreesByPath,
      selectedWorkdirByKey,
      activeWorkspace.workspaceId,
      activeWorkspaceNodeId,
    );
  }, [
    activeWorkspace,
    activeWorkspaceNodeId,
    allStats,
    repoGitByPath,
    repoWorktreesByPath,
    selectedRepo,
    selectedWorkdirByKey,
  ]);

  const runningCount = allWorkspaceSessions.filter(
    (s) => s.turnStatus === 'TURN_STATUS_RUNNING',
  ).length;

  const viewportWidth = React.useSyncExternalStore(
    subscribeViewportWidth,
    readViewportWidth,
    readViewportWidth,
  );
  const isElectron = getPlatformCapabilities().runtime === 'electron';
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const hasMacTrafficLights = isElectron && isMacPlatform() && !isWindowFullscreen;
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  // 宽屏下全平台由 WorkbenchShell 左上角固定折叠键接管；仅窄屏抽屉模式在顶栏内渲染展开键。
  const showExpandSidebarBtn = isNarrowViewport;

  // ---- 工作区操作处理 ----

  const handleTogglePin = React.useCallback(async () => {
    if (!activeWorkspace) return;
    const targetNode = activeWorkspaceNodeId;
    const metaNodeKey = targetNode || nodeKey;
    const nextPinned = !activeMeta.pinned;
    try {
      const saved = await saveWorkspacePreset(
        {
          workspaceId: activeWorkspace.workspaceId,
          expectedRevision: activeWorkspace.revision,
          name: activeWorkspace.name,
          repoIds: [...activeWorkspace.repoIds],
          description: activeMeta.description,
          pinned: nextPinned,
        },
        targetNode,
      );
      if (Boolean(saved.pinned) !== nextPinned) {
        setLocalWorkspaceMeta(metaNodeKey, activeWorkspace.workspaceId, { pinned: nextPinned });
      } else {
        setLocalWorkspaceMeta(metaNodeKey, activeWorkspace.workspaceId, { pinned: undefined });
      }
      pushToast(
        nextPinned ? t('canvas.pinnedToast', { name: activeWorkspace.name }) : t('canvas.unpinnedToast'),
      );
    } catch (err) {
      // 旧版 Daemon 拒绝空成员更新时仅在本地兜底置顶状态
      setLocalWorkspaceMeta(metaNodeKey, activeWorkspace.workspaceId, { pinned: nextPinned });
      pushToast(
        /repo_ids is required/i.test(presentError(err).message)
          ? nextPinned
            ? t('canvas.pinnedToast', { name: activeWorkspace.name })
            : t('canvas.unpinnedToast')
          : presentError(err).message || t('canvas.pinFailedToast'),
      );
    }
  }, [
    activeMeta.description,
    activeMeta.pinned,
    activeWorkspace,
    activeWorkspaceNodeId,
    nodeKey,
    pushToast,
    saveWorkspacePreset,
    setLocalWorkspaceMeta,
    t,
  ]);

  const handleSaveRepos = React.useCallback(
    async (nextRepoIds: string[]) => {
      if (!activeWorkspace) return;
      await saveWorkspacePreset(
        {
          workspaceId: activeWorkspace.workspaceId,
          expectedRevision: activeWorkspace.revision,
          name: activeWorkspace.name,
          repoIds: nextRepoIds,
          description: activeMeta.description,
          pinned: activeMeta.pinned,
        },
        activeWorkspaceNodeId,
      );
      if (focusRepoId && !nextRepoIds.includes(focusRepoId)) {
        updateSearch({ repo: undefined });
      }
      pushToast(t('canvas.savedReposToast', { count: nextRepoIds.length }));
    },
    [
      activeMeta.description,
      activeMeta.pinned,
      activeWorkspace,
      activeWorkspaceNodeId,
      focusRepoId,
      pushToast,
      saveWorkspacePreset,
      t,
      updateSearch,
    ],
  );

  const handleQuickAttachRepo = React.useCallback(
    (repoId: string) => {
      if (!activeWorkspace || activeWorkspace.repoIds.includes(repoId)) return;
      void handleSaveRepos([...activeWorkspace.repoIds, repoId]).catch((err) => {
        pushToast(presentError(err).message || t('canvas.addRepoFailedToast'));
      });
    },
    [activeWorkspace, handleSaveRepos, pushToast, t],
  );

  const handleDetachSingleRepo = React.useCallback(
    (repoId: string, label: string) => {
      if (!activeWorkspace) return;
      const nextIds = activeWorkspace.repoIds.filter((id) => id !== repoId);
      void handleSaveRepos(nextIds)
        .then(() => {
          pushToast(t('canvas.detachedRepoToast', { name: label }));
        })
        .catch((err) => {
          const msg = presentError(err).message;
          pushToast(
            /repo_ids is required/i.test(msg)
              ? t('common.emptyWorkspaceUnsupported')
              : msg || t('canvas.detachRepoFailedToast'),
          );
        });
    },
    [activeWorkspace, handleSaveRepos, pushToast, t],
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
        createWsTargetNodeId ||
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
      if (payload.description && !(saved.description ?? '').trim()) {
        setLocalWorkspaceMeta(targetNode || nodeKey, saved.workspaceId, {
          description: payload.description,
        });
      }
      pushToast(t('canvas.createdWsToast', { name: saved.name }));
      updateSearch({ ws: saved.workspaceId, repo: undefined, mode: undefined, session: undefined });
    },
    [
      activeNodeId,
      createWsTargetNodeId,
      effectiveScope,
      focusedNodeId,
      nodeKey,
      pushToast,
      saveWorkspacePreset,
      setLocalWorkspaceMeta,
      t,
      updateSearch,
    ],
  );

  const handleEditWorkspace = React.useCallback(
    async (payload: { readonly name: string; readonly description: string }) => {
      if (!activeWorkspace) return;
      const targetNode = activeWorkspaceNodeId;
      const metaNodeKey = targetNode || nodeKey;
      const saved = await saveWorkspacePreset(
        {
          workspaceId: activeWorkspace.workspaceId,
          expectedRevision: activeWorkspace.revision,
          name: payload.name,
          repoIds: [...activeWorkspace.repoIds],
          description: payload.description,
          pinned: activeMeta.pinned,
        },
        targetNode,
      );
      if (payload.description && !(saved.description ?? '').trim()) {
        setLocalWorkspaceMeta(metaNodeKey, saved.workspaceId, {
          description: payload.description,
        });
      } else {
        setLocalWorkspaceMeta(metaNodeKey, saved.workspaceId, { description: undefined });
      }
      pushToast(t('canvas.updatedWsToast'));
    },
    [
      activeMeta.pinned,
      activeWorkspace,
      activeWorkspaceNodeId,
      nodeKey,
      pushToast,
      saveWorkspacePreset,
      setLocalWorkspaceMeta,
      t,
    ],
  );

  const handleDeleteWorkspace = React.useCallback(async () => {
    if (!activeWorkspace) return;
    const targetNode = activeWorkspaceNodeId;
    await deleteWorkspacePreset(
      {
        workspaceId: activeWorkspace.workspaceId,
        expectedRevision: activeWorkspace.revision,
      },
      targetNode,
    );
    clearLocalWorkspaceMeta(targetNode || nodeKey, activeWorkspace.workspaceId);
    pushToast(t('canvas.deletedWsToast', { name: activeWorkspace.name }));
    updateSearch({ ws: undefined, repo: undefined, mode: undefined, session: undefined });
  }, [
    activeWorkspace,
    activeWorkspaceNodeId,
    clearLocalWorkspaceMeta,
    deleteWorkspacePreset,
    nodeKey,
    pushToast,
    t,
    updateSearch,
  ]);

  const handleCreateWorkdir = React.useCallback(
    async (payload: { readonly branch: string; readonly baseRef?: string }) => {
      const targetRepo = createWorkdirTarget?.repo ?? selectedRepo;
      const targetNode = createWorkdirTarget?.nodeId ?? activeWorkspaceNodeId;
      if (!targetRepo) return;
      const created = await createWorktreeForRepo(
        targetRepo.originRootPath,
        payload.branch,
        payload.baseRef,
        targetNode,
      );
      if (activeWorkspace && created.path) {
        setSelectedWorkdir(activeWorkspace.workspaceId, targetRepo.repoId, created.path, targetNode);
      }
      pushToast(
        t('canvas.createdWorkdirToast', { name: targetRepo.displayName, branch: payload.branch }),
      );
    },
    [
      activeWorkspace,
      activeWorkspaceNodeId,
      createWorkdirTarget,
      createWorktreeForRepo,
      pushToast,
      selectedRepo,
      setSelectedWorkdir,
      t,
    ],
  );

  const handleOpenLibraryView = React.useCallback(
    (detailRepoId?: string) => {
      if (!routeNodeParam) return;
      setLastProjectsView(nodeKey, { view: 'library' });
      void navigate({
        to: '/nodes/$nodeId/projects',
        params: { nodeId: routeNodeParam },
        search: detailRepoId ? { view: 'library', detailRepo: detailRepoId } : { view: 'library' },
      });
    },
    [navigate, nodeKey, routeNodeParam, setLastProjectsView],
  );

  const handleOpenTagsView = React.useCallback(
    (tagKey?: string, tagTab?: 'sessions' | 'projects') => {
      if (!routeNodeParam) return;
      setLastProjectsView(nodeKey, { view: 'tags' });
      const nextSearch: ProjectsSearch = { view: 'tags' };
      if (tagKey) nextSearch.tag = tagKey;
      if (tagTab && tagTab !== 'sessions') nextSearch.tagTab = tagTab;
      void navigate({
        to: '/nodes/$nodeId/projects',
        params: { nodeId: routeNodeParam },
        search: nextSearch,
      });
    },
    [navigate, nodeKey, routeNodeParam, setLastProjectsView],
  );

  const handleStartChatWithSingleRepo = React.useCallback(
    (repoId: string, repoNodeId?: string) => {
      const concreteNode =
        repoNodeId ||
        scopedData.repoNodeById[repoId] ||
        (effectiveScope !== 'all' ? effectiveScope : focusedNodeId || activeNodeId);
      if (!concreteNode) return;
      if (devices.length > 0) {
        projectNode(concreteNode);
      }
      setDraftRepoIds([repoId]);
      void navigate({ to: '/nodes/$nodeId', params: { nodeId: concreteNode } });
    },
    [
      activeNodeId,
      devices.length,
      effectiveScope,
      focusedNodeId,
      navigate,
      projectNode,
      scopedData.repoNodeById,
      setDraftRepoIds,
    ],
  );

  const handleNewChatWithTag = React.useCallback(
    (tagId?: string, targetNode?: string) => {
      const concreteNode =
        targetNode ||
        (effectiveScope !== 'all' ? effectiveScope : focusedNodeId || activeNodeId);
      if (!concreteNode) return;
      setDraftTagIds(tagId ? [tagId] : []);
      void navigate({ to: '/nodes/$nodeId', params: { nodeId: concreteNode } });
    },
    [activeNodeId, effectiveScope, focusedNodeId, navigate, setDraftTagIds],
  );

  const handleOpenHomeSession = React.useCallback(
    (sessionId: string, sessionNodeId?: string) => {
      const concreteNode =
        sessionNodeId ||
        useSessionStore.getState().getSessionNodeId(sessionId) ||
        (effectiveScope !== 'all' ? effectiveScope : focusedNodeId || activeNodeId);
      if (!concreteNode) return;
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId',
        params: { nodeId: concreteNode, sessionId },
      });
    },
    [activeNodeId, effectiveScope, focusedNodeId, navigate],
  );

  const affectedWorkspacesForRemoving = React.useMemo(() => {
    if (!removingRepoTarget) return [];
    const ownerList =
      (removingRepoTarget.nodeId
        ? scopedData.workspacesByNode[removingRepoTarget.nodeId]
        : undefined) ?? workspacePresets;
    return ownerList.filter((w) => w.repoIds.includes(removingRepoTarget.repo.repoId));
  }, [removingRepoTarget, scopedData.workspacesByNode, workspacePresets]);

  const handleManualRefreshGit = React.useCallback(async () => {
    if (activeRepoPaths.length === 0) return;
    setRefreshingGit(true);
    try {
      await refreshRepoPaths(activeRepoPaths, {
        force: true,
        ...(activeWorkspaceNodeId ? { nodeId: activeWorkspaceNodeId } : {}),
      });
    } finally {
      setRefreshingGit(false);
    }
  }, [activeRepoPaths, activeWorkspaceNodeId, refreshRepoPaths]);

  // 视图 0：「标签管理」同屏双栏画板（正式能力，无 Beta 标识）
  if (isTagsView) {
    return (
      <TagsSplitView
        sidebarOpen={sidebarOpen}
        isElectron={isElectron}
        hasMacTrafficLights={hasMacTrafficLights}
        isNarrowViewport={isNarrowViewport}
        onExpandSidebar={toggleSidebar}
        selectedTagKey={search.tag}
        activeTagTab={search.tagTab === 'projects' ? 'projects' : 'sessions'}
        onSelectTagKey={(nextTagKey) =>
          handleOpenTagsView(
            nextTagKey,
            nextTagKey === '__all__' || nextTagKey === '__untagged__'
              ? 'sessions'
              : search.tagTab,
          )
        }
        onChangeTagTab={(nextTab) => handleOpenTagsView(search.tag, nextTab)}
        onOpenSession={handleOpenHomeSession}
        onOpenRepoDetail={(repoId) => handleOpenLibraryView(repoId)}
        onNewChatWithTag={handleNewChatWithTag}
        onScopeChange={handleScopeChange}
        externalCreateTrigger={tagCreateTrigger}
      />
    );
  }

  // 视图 A：「全部项目」正式项目库画板 / 单项目设置式详情页（无 Beta 标识）
  if (isLibraryView) {
    return (
      <>
        {detailRepo ? (
          <ProjectDetailView
            key={detailRepoNodeId ? `${detailRepoNodeId}::${detailRepo.repoId}` : detailRepo.repoId}
            repo={detailRepo}
            projectNodeId={detailRepoNodeId}
            existingTags={allExistingTags}
            workspaces={detailRepoWorkspaces}
            sessions={detailRepoSessions}
            projectsById={projectsById}
            sidebarOpen={sidebarOpen}
            isElectron={isElectron}
            hasMacTrafficLights={hasMacTrafficLights}
            isNarrowViewport={isNarrowViewport}
            onExpandSidebar={toggleSidebar}
            onBackToLibrary={() => handleOpenLibraryView()}
            onStartChatWithRepo={(repoId) =>
              handleStartChatWithSingleRepo(repoId, detailRepoNodeId)
            }
            onOpenSession={(sessionId) => handleOpenHomeSession(sessionId, detailRepoNodeId)}
            onCreateWorkspaceWithRepo={(repoId) => {
              setCreateWsInitialRepoIds([repoId]);
              setCreateWsTargetNodeId(detailRepoNodeId);
              setCreateWsOpen(true);
            }}
            onOpenCreateWorkdir={(targetRepo) => {
              setCreateWorkdirTarget({ repo: targetRepo, nodeId: detailRepoNodeId });
              setCreateWorkdirOpen(true);
            }}
            onRequestRemove={(targetRepo) =>
              setRemovingRepoTarget({ repo: targetRepo, nodeId: detailRepoNodeId })
            }
            onManageAllTags={() => handleOpenTagsView()}
            onOpenTagDetail={(tagId) => handleOpenTagsView(tagId, 'sessions')}
          />
        ) : (
          <ProjectsLibraryView
            repos={registeredRepos}
            repoNodeById={scopedData.repoNodeById}
            showDeviceBadges={showDeviceBadges}
            onScopeChange={handleScopeChange}
            loading={loadingRepos}
            unsupported={libraryUnsupported}
            sidebarOpen={sidebarOpen}
            isElectron={isElectron}
            hasMacTrafficLights={hasMacTrafficLights}
            isNarrowViewport={isNarrowViewport}
            onExpandSidebar={toggleSidebar}
            onRefresh={() => {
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
            }}
            onOpenAddProject={() => setAddProjectOpen(true)}
            onOpenDetail={(repoId) => handleOpenLibraryView(repoId)}
            onRequestRemove={(targetRepo, repoNodeId) =>
              setRemovingRepoTarget({
                repo: targetRepo,
                nodeId: repoNodeId || scopedData.repoNodeById[targetRepo.repoId],
              })
            }
            initialTagFilter={search.tagFilter}
            onOpenTagDetail={(tagId) => handleOpenTagsView(tagId, 'projects')}
            onManageTags={() => handleOpenTagsView()}
          />
        )}

        <AddProjectDialog
          open={addProjectOpen}
          onOpenChange={setAddProjectOpen}
          existingTags={allExistingTags}
          workspaces={workspacePresets}
          workspacesByNode={scopedData.workspacesByNode}
          initialTargetNodeId={effectiveScope !== 'all' ? effectiveScope : undefined}
        />

        <RemoveProjectDialog
          repo={removingRepoTarget?.repo ?? null}
          targetNodeId={removingRepoTarget?.nodeId}
          affectedWorkspaces={affectedWorkspacesForRemoving}
          onOpenChange={(open) => {
            if (!open) setRemovingRepoTarget(null);
          }}
          onRemoved={(removedId) => {
            if (detailRepo?.repoId === removedId) {
              handleOpenLibraryView();
            }
          }}
        />

        <CreateWorkspaceDialog
          open={createWsOpen}
          onOpenChange={(open) => {
            setCreateWsOpen(open);
            if (!open) {
              setCreateWsInitialRepoIds([]);
              setCreateWsTargetNodeId(undefined);
            }
          }}
          registeredRepos={registeredRepos}
          reposByNode={scopedData.reposByNode}
          targetNodeId={
            createWsTargetNodeId || (effectiveScope !== 'all' ? effectiveScope : undefined)
          }
          lockTargetDevice={Boolean(createWsTargetNodeId)}
          initialRepoIds={createWsInitialRepoIds}
          onSubmit={handleCreateWorkspace}
        />

        <CreateWorkdirDialog
          open={createWorkdirOpen}
          onOpenChange={(open) => {
            setCreateWorkdirOpen(open);
            if (!open) setCreateWorkdirTarget(null);
          }}
          repo={createWorkdirTarget?.repo ?? null}
          onSubmit={handleCreateWorkdir}
        />
      </>
    );
  }

  // 无任何工作区时的极简引导态
  if (!activeWorkspace) {
    return (
      <section
        data-slot="projects-canvas"
        aria-label={t('common.project')}
        className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground select-none"
      >
        <header
          data-slot="projects-topbar"
          style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
          className={cn(
            'flex shrink-0 items-center justify-between gap-3 bg-sidebar px-4',
            isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
            hasMacTrafficLights && isNarrowViewport && 'pl-[92px]',
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {showExpandSidebarBtn ? (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={t('common.expandSidebar')}
                title={t('common.expandSidebarTitle', { shortcut: '⌘\\' })}
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              >
                <PanelLeftOpen className="size-4" strokeWidth={1.75} />
              </button>
            ) : null}
            <h1 className="truncate text-[15px] font-medium text-foreground">{t('common.workspaces')}</h1>
            <span
              data-slot="projects-beta-label"
              aria-label={t('common.betaAria')}
              title={t('common.betaTitle')}
              className="inline-flex h-[18px] shrink-0 items-center rounded-sm border border-amber/35 bg-amber/12 px-1.5 font-mono text-[10px] font-medium tracking-wider uppercase text-amber"
            >
              Beta
            </span>
          </div>
          <div
            className="flex shrink-0 items-center gap-2"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <ContextualDeviceScopePill mode="scope" onScopeChange={handleScopeChange} />
            <Button type="button" size="sm" onClick={() => setCreateWsOpen(true)} className="shrink-0">
              {t('canvas.newWorkspaceBtn')}
            </Button>
            <WindowControls size="topbar" withDivider />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-tl-xl bg-background px-6 text-center">
          <h2 className="text-[17px] font-medium text-foreground">{t('canvas.emptyWsTitle')}</h2>
          <p className="max-w-[380px] text-[13px] leading-relaxed text-muted-foreground">
            {t('canvas.emptyWsDesc')}
          </p>
          <Button type="button" size="sm" onClick={() => setCreateWsOpen(true)}>
            {t('canvas.newWorkspaceBtn')}
          </Button>
        </div>

        <CreateWorkspaceDialog
          open={createWsOpen}
          onOpenChange={setCreateWsOpen}
          registeredRepos={registeredRepos}
          reposByNode={scopedData.reposByNode}
          targetNodeId={effectiveScope !== 'all' ? effectiveScope : undefined}
          onSubmit={handleCreateWorkspace}
        />
      </section>
    );
  }

  return (
    <section
      data-slot="projects-canvas"
      aria-label={activeWorkspace.name}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-sidebar text-foreground select-none"
    >
      {/* 1. 单层无硬底线顶栏（带显性 Beta 标识） */}
      <header
        data-slot="projects-topbar"
        style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 bg-sidebar pr-4.5 pl-4',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          hasMacTrafficLights && isNarrowViewport && 'pl-[92px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {showExpandSidebarBtn ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('common.expandSidebar')}
              title={t('common.expandSidebarTitle', { shortcut: '⌘\\' })}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          <h1 className="truncate text-[15px] font-medium text-foreground">
            {activeWorkspace.name}
          </h1>

          {showDeviceBadges && activeWorkspaceDevice ? (
            <ProjectDeviceBadge
              device={activeWorkspaceDevice}
              dataSlot="workspace-header-device-badge"
            />
          ) : null}

          <span
            data-slot="projects-beta-label"
            aria-label={t('common.betaAria')}
            title={t('common.betaTitle')}
            className="inline-flex h-[18px] shrink-0 items-center rounded-sm border border-amber/35 bg-amber/12 px-1.5 font-mono text-[10px] font-medium tracking-wider uppercase text-amber"
          >
            Beta
          </span>

          <span className="hidden shrink-0 whitespace-nowrap text-[12px] text-muted-foreground sm:inline">
            {t('common.projectCount', { count: resolvedRepos.length })}
            {runningCount > 0 ? ` · ${t('common.runningCount', { count: runningCount })}` : ''}
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <ContextualDeviceScopePill mode="scope" onScopeChange={handleScopeChange} />

          <button
            type="button"
            data-slot="projects-pin-btn"
            onClick={() => void handleTogglePin()}
            aria-label={activeMeta.pinned ? t('canvas.unpinAria') : t('canvas.pinAria')}
            title={activeMeta.pinned ? t('canvas.unpinAria') : t('canvas.pinAria')}
            className={cn(
              'flex size-7 cursor-pointer items-center justify-center rounded-md tx-fast hover:bg-sidebar-accent',
              activeMeta.pinned ? 'text-emphasis' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Pin className="size-3.5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            data-slot="projects-edit-btn"
            onClick={() => setEditWsOpen(true)}
            aria-label={t('canvas.editWsAria')}
            title={t('canvas.editWsTitle')}
            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
          >
            <Pencil className="size-3.5" strokeWidth={1.75} />
          </button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="projects-manage-repos-btn"
            onClick={() => setManageReposOpen(true)}
            className="h-[29px] shrink-0 bg-background text-[12.5px]"
          >
            {t('library.addProject')}
          </Button>

          <Button
            type="button"
            size="sm"
            data-slot="projects-new-chat-btn"
            onClick={() => updateSearch({ mode: 'chat', session: undefined })}
            className="h-[29px] shrink-0 text-[12.5px]"
          >
            {t('common.newChat')}
          </Button>
          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 圆角无缝主画板（内部左侧 244px 项目列 + 右侧主区） */}
      <div
        className={cn(
          'grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden bg-background md:grid-cols-[244px_minmax(0,1fr)]',
          sidebarOpen && 'rounded-tl-xl',
        )}
      >
        {/* 内部左侧：素净项目列 */}
        <section
          data-slot="projects-inner-list"
          aria-label={t('canvas.innerListAria')}
          className="flex max-h-[210px] min-h-0 flex-col border-b border-border/55 md:max-h-none md:border-r md:border-b-0"
        >
          <div className="flex h-[46px] shrink-0 items-center justify-between pr-2.5 pl-4">
            <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
              <span className="truncate">{t('common.project')}</span>
              <span className="shrink-0 font-mono text-[11px] opacity-75">{resolvedRepos.length}</span>
            </div>
            <button
              type="button"
              onClick={() => setManageReposOpen(true)}
              aria-label={t('canvas.addFromLibrary')}
              title={t('canvas.addFromLibrary')}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto no-scrollbar px-2 pb-2.5">
            {/* 固定首项：总览 */}
            <button
              type="button"
              data-slot="projects-inner-overview-row"
              aria-current={!focusRepoId && activeMode !== 'chat' ? 'page' : undefined}
              onClick={() => updateSearch({ repo: undefined, mode: undefined, session: undefined })}
              className={cn(
                'relative flex min-h-[48px] w-full cursor-pointer flex-col justify-center gap-0.5 rounded-lg py-1.5 pr-2.5 pl-3 text-left tx-fast',
                !focusRepoId ? 'bg-accent' : 'hover:bg-accent/55',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute top-2.5 bottom-2.5 left-0 w-[2.5px] rounded-full',
                  !focusRepoId ? 'bg-primary' : 'bg-transparent',
                )}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-medium text-foreground">{t('canvas.overview')}</span>
                {allStats.totalChanged > 0 ? (
                  <span className="shrink-0 font-mono text-[11px] text-amber">
                    {t('common.changedCount', { count: allStats.totalChanged })}
                  </span>
                ) : null}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {resolvedRepos.length > 0
                  ? t('canvas.overviewMeta', {
                      repoCount: resolvedRepos.length,
                      sessionCount: allWorkspaceSessions.length,
                    })
                  : t('common.unlinkedProjects')}
              </div>
            </button>

            {resolvedRepos.length > 0 || missingRepoIds.length > 0 ? (
              <div className="mx-2 my-1.5 h-px bg-border/55" />
            ) : null}

            {resolvedRepos.map((repo) => {
              const isSelected = focusRepoId === repo.repoId;
              const wdPath =
                lookupSelectedWorkdir(
                  selectedWorkdirByKey,
                  activeWorkspace.workspaceId,
                  repo.repoId,
                  activeWorkspaceNodeId,
                ) || repo.originRootPath;
              const gitStatus = lookupCanvasRepoGit(
                repoGitByPath,
                activeWorkspaceNodeId,
                wdPath,
              )?.status;
              const changedCount = gitStatus?.changes?.length ?? 0;
              const worktreeCount =
                lookupCanvasRepoWorktrees(
                  repoWorktreesByPath,
                  activeWorkspaceNodeId,
                  repo.originRootPath,
                )?.items?.length ?? 0;
              const extraDirs = Math.max(0, worktreeCount - 1);

              return (
                <button
                  key={repo.repoId}
                  type="button"
                  data-slot="projects-inner-repo-row"
                  data-repo-id={repo.repoId}
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() =>
                    updateSearch({ repo: repo.repoId, mode: undefined, session: undefined })
                  }
                  className={cn(
                    'relative flex min-h-[48px] w-full cursor-pointer flex-col justify-center gap-0.5 rounded-lg py-1.5 pr-2.5 pl-3 text-left tx-fast',
                    isSelected ? 'bg-accent' : 'hover:bg-accent/55',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute top-2.5 bottom-2.5 left-0 w-[2.5px] rounded-full',
                      isSelected ? 'bg-primary' : 'bg-transparent',
                    )}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                      {repo.displayName}
                    </span>
                    {changedCount > 0 ? (
                      <span className="shrink-0 font-mono text-[11px] text-amber">
                        {t('common.changedCount', { count: changedCount })}
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">
                    {gitStatus?.branch || t('common.localDir')}
                    {extraDirs > 0 ? t('canvas.extraDirsSuffix', { count: extraDirs }) : ''}
                  </div>
                </button>
              );
            })}

            {missingRepoIds.map((missingId) => (
              <div
                key={missingId}
                className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[11.5px] text-muted-foreground"
              >
                <span className="truncate">{t('canvas.missingRepoRow')}</span>
                <button
                  type="button"
                  onClick={() => handleDetachSingleRepo(missingId, t('canvas.missingRepoFallback'))}
                  className="shrink-0 cursor-pointer text-destructive hover:underline"
                >
                  {t('common.remove')}
                </button>
              </div>
            ))}

            {resolvedRepos.length === 0 && missingRepoIds.length === 0 ? (
              <div className="px-2.5 py-4 text-[12px] leading-relaxed text-muted-foreground">
                {t('canvas.emptyInnerList')}
              </div>
            ) : null}
          </div>

          <div className="shrink-0 border-t border-border/55 px-2.5 py-2.5">
            <button
              type="button"
              onClick={() => setManageReposOpen(true)}
              className="flex h-[30px] w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <Plus className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{t('canvas.addFromLibrary')}</span>
            </button>
          </div>
        </section>

        {/* 内部右侧：三视图或原地直聊（严格禁 RightSide） */}
        <section
          aria-label={t('canvas.detailPaneAria')}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          {activeMode === 'chat' ? (
            <WorkspaceInlineChatPane
              workspace={activeWorkspace}
              workspaceNodeId={activeWorkspaceNodeId}
              repos={resolvedRepos}
              focusRepoId={focusRepoId}
              sessionId={activeChatSessionId}
              onExitChat={() => updateSearch({ mode: undefined, session: undefined })}
              onSessionCreated={(newSessionId) =>
                updateSearch({ mode: 'chat', session: newSessionId })
              }
              onOpenChangesTab={() =>
                updateSearch({ mode: undefined, session: undefined, tab: 'changes' })
              }
            />
          ) : (
            <>
              {/* 画板右侧子栏 */}
              <div className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border/55 px-6 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-medium text-foreground">
                    {selectedRepo ? selectedRepo.displayName : t('canvas.overview')}
                  </div>
                  <div
                    className={cn(
                      'mt-0.5 truncate text-muted-foreground',
                      selectedRepo ? 'select-text font-mono text-[11px]' : 'text-[12px]',
                    )}
                  >
                    {selectedRepo
                      ? selectedRepo.originRootPath
                      : activeMeta.description || t('canvas.overviewSubtitleFallback')}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <SegmentedControl
                    role="tablist"
                    tone="default"
                    ariaLabel={t('canvas.viewTabsAria')}
                    dataSlot="projects-view-tabs"
                    value={activeTab}
                    onChange={(nextTab) => updateSearch({ tab: nextTab })}
                    className="h-[30px]"
                    itemClassName="h-[26px] min-h-0 py-0 text-[12px]"
                    options={tabOptions.map((opt) => ({
                      value: opt.value,
                      label: opt.label,
                      dataSlot: `projects-tab-${opt.value}`,
                    }))}
                  />

                  {selectedRepo ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-slot="projects-detach-single-btn"
                      onClick={() =>
                        handleDetachSingleRepo(selectedRepo.repoId, selectedRepo.displayName)
                      }
                      className="h-[29px] shrink-0 px-2.5 text-[12.5px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      {t('common.remove')}
                    </Button>
                  ) : null}
                </div>
              </div>

              {activeTab === 'overview' ? (
                <WorkspaceOverviewView
                  workspace={activeWorkspace}
                  workspaceNodeId={activeWorkspaceNodeId}
                  repos={resolvedRepos}
                  allRegisteredRepos={activeWorkspaceSameNodeRepos}
                  selectedRepo={selectedRepo}
                  stats={scopedStats}
                  sessions={scopedSessions}
                  pendingApprovalBySession={pendingApprovalBySession}
                  sessionReadSeq={sessionReadSeq}
                  repoGitByPath={repoGitByPath}
                  repoWorktreesByPath={repoWorktreesByPath}
                  selectedWorkdirByKey={selectedWorkdirByKey}
                  reposById={activeWorkspaceReposById}
                  onQuickAttachRepo={handleQuickAttachRepo}
                  onOpenManageRepos={() => setManageReposOpen(true)}
                  onFocusRepo={(repoId) => updateSearch({ repo: repoId })}
                  onSwitchWorkdir={(repoId, dirPath) => {
                    setSelectedWorkdir(
                      activeWorkspace.workspaceId,
                      repoId,
                      dirPath,
                      activeWorkspaceNodeId,
                    );
                    pushToast(t('canvas.switchedWorkdirToast'));
                  }}
                  onOpenCreateWorkdir={() => setCreateWorkdirOpen(true)}
                  onOpenNewChat={() => updateSearch({ mode: 'chat', session: undefined })}
                  onOpenSession={(sessionId) =>
                    updateSearch({ mode: 'chat', session: sessionId })
                  }
                  onClickTag={(tagId, tab) => handleOpenTagsView(tagId, tab)}
                  onOpenAllProjects={() => handleOpenLibraryView()}
                  onOpenProjectDetail={(repoId) => handleOpenLibraryView(repoId)}
                  onManageTags={() => handleOpenTagsView()}
                />
              ) : activeTab === 'changes' ? (
                <WorkspaceChangesView
                  nodeId={activeWorkspaceNodeId}
                  selectedRepo={selectedRepo}
                  diffItems={scopedStats.diffItems}
                  refreshing={refreshingGit}
                  onRefresh={() => void handleManualRefreshGit()}
                />
              ) : (
                <WorkspaceRelationBoard
                  workspace={activeWorkspace}
                  workspaceNodeId={activeWorkspaceNodeId}
                  description={activeMeta.description}
                  repos={resolvedRepos}
                  selectedRepo={selectedRepo}
                  sessions={allWorkspaceSessions}
                  pendingApprovalBySession={pendingApprovalBySession}
                  sessionReadSeq={sessionReadSeq}
                  repoGitByPath={repoGitByPath}
                  selectedWorkdirByKey={selectedWorkdirByKey}
                  onSelectRepo={(repoId) => updateSearch({ repo: repoId })}
                  onOpenSession={(sessionId) =>
                    updateSearch({ mode: 'chat', session: sessionId })
                  }
                />
              )}
            </>
          )}
        </section>
      </div>

      {/* 弹窗集合 */}
      <CreateWorkspaceDialog
        open={createWsOpen}
        onOpenChange={(open) => {
          setCreateWsOpen(open);
          if (!open) {
            setCreateWsInitialRepoIds([]);
            setCreateWsTargetNodeId(undefined);
          }
        }}
        registeredRepos={registeredRepos}
        reposByNode={scopedData.reposByNode}
        targetNodeId={
          createWsTargetNodeId || (effectiveScope !== 'all' ? effectiveScope : undefined)
        }
        lockTargetDevice={Boolean(createWsTargetNodeId)}
        initialRepoIds={createWsInitialRepoIds}
        onSubmit={handleCreateWorkspace}
      />

      <ManageWorkspaceReposDialog
        open={manageReposOpen}
        onOpenChange={setManageReposOpen}
        workspace={activeWorkspace}
        targetNodeId={activeWorkspaceNodeId}
        registeredRepos={activeWorkspaceSameNodeRepos}
        onSubmit={handleSaveRepos}
      />

      <EditWorkspaceDialog
        open={editWsOpen}
        onOpenChange={setEditWsOpen}
        workspace={activeWorkspace}
        targetNodeId={activeWorkspaceNodeId}
        initialDescription={activeMeta.description}
        onSave={handleEditWorkspace}
        onDelete={handleDeleteWorkspace}
      />

      <CreateWorkdirDialog
        open={createWorkdirOpen}
        onOpenChange={(open) => {
          setCreateWorkdirOpen(open);
          if (!open) setCreateWorkdirTarget(null);
        }}
        repo={createWorkdirTarget?.repo ?? selectedRepo}
        onSubmit={handleCreateWorkdir}
      />
    </section>
  );
};
ProjectsCanvas.displayName = 'ProjectsCanvas';

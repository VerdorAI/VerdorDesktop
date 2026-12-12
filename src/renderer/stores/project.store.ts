/**
 * `[Renderer]` 虚拟项目空间（`p/<hash>` 投影）、设置项目库（`registered_repos`）与多挂载聚焦状态库。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，对应设计与故障复盘见 `design/0016`、`design/0017` 与 `incidents/0004`，统一管理：
 * - 「设置 → 项目库」已登记授权仓库列表（`registeredRepos`）；
 * - 虚拟项目摘要与挂载点缓存（`projectsById`）；
 * - 多挂载会话在 `Right Side`（Git / 文件系统）中聚焦的活跃挂载 ID（`activeMountIdBySession`）；
 * - Sidebar 按已登记项目库筛选状态（`selectedFilterRepoId`）与新建草稿预选项目库（`draftRepoIds`）；
 * - 旧版 Daemon 返回 `UNIMPLEMENTED` 时的节点级优雅降级标记（`unsupportedByNode`）；
 * - 消费 `NoticeFrame.projectTopologyChanged` 并联动刷新 `useSessionStore` 与 `useWorkspaceStore`。
 */

import { create } from 'zustand';
import type {
  AttachProjectMountInput,
  AttachProjectMountResult,
  CreateProjectInput,
  DeleteProjectInput,
  DetachProjectMountInput,
  ListProjectsInput,
  ListProjectsResult,
  NoticeFrame__Output,
  ProjectMount__Output,
  ProjectSummary__Output,
  ProjectTopologyChangedNotice__Output,
  RegisteredRepo__Output,
  RegisterRepoInput,
  RegisterRepoResult,
  SessionSummary__Output,
  SwitchMountWorktreeInput,
  SwitchMountWorktreeResult,
  TranslatedPathEntry__Output,
  TranslateProjectPathsInput,
  UpdateRegisteredRepoInput,
} from '@shared/types/index';
import type { DesktopProjectBridge } from '@shared/contracts/desktop-api';
import { getVerdorClient } from '@/platform/runtime';
import { createPresetSlice, emptyPresetState, reconcileDraft, type WorkspacePresetSlice } from './project.presets';
import { useConnectionStore } from './connection.store';
import { useSessionStore } from './session.store';
import { useUiStore } from './ui.store';
import { useWorkspaceStore } from './workspace.store';
import {
  isVirtualProjectProjectionRoot,
  sanitizeWorkspaceRpcRoot,
} from './workspace/helpers';
import { registerProjectPathContextProvider } from './workspace/pathResolver';

export { isVirtualProjectProjectionRoot, sanitizeWorkspaceRpcRoot };

// ==============================
// 导出纯工具函数与路径展示辅助
// ==============================

/**
 * 判断错误是否为旧版守护进程尚未实现 `ProjectService` 的 `UNIMPLEMENTED` 降级信号。
 */
export function isProjectServiceUnimplemented(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /UNIMPLEMENTED/i.test(message) ||
    /\bHTTP\s+(404|501)\b/i.test(message) ||
    /ProjectService.*unavailable/i.test(message) ||
    /unknown service verdor\.core\.v1\.ProjectService/i.test(message)
  );
}

/**
 * 解析当前会话有效的活跃/悬空挂载列表（过滤 `detached`），优先使用 `projectsById` 中的最新缓存。
 */
export function resolveSessionMounts(
  session: SessionSummary__Output | null | undefined,
  projectsById: Readonly<Record<string, ProjectSummary__Output>>,
): ProjectMount__Output[] {
  if (!session) return [];
  const project = session.projectId ? projectsById[session.projectId] : undefined;
  const rawMounts = project?.mounts ?? session.mountedRepos ?? [];
  return rawMounts.filter((mount) => mount.status !== 'detached');
}

/**
 * 解析指定会话当前在 `Right Side` 聚焦的活跃挂载点。
 */
export function resolveActiveMountForSession(
  session: SessionSummary__Output | null | undefined,
  projectsById: Readonly<Record<string, ProjectSummary__Output>>,
  activeMountIdBySession: Readonly<Record<string, string>>,
): ProjectMount__Output | null {
  if (!session) return null;
  const mounts = resolveSessionMounts(session, projectsById);
  if (mounts.length === 0) return null;
  const preferredId = activeMountIdBySession[session.sessionId];
  if (preferredId) {
    const matched = mounts.find((mount) => mount.mountId === preferredId);
    if (matched) return matched;
  }
  return mounts.find((mount) => mount.status === 'active') ?? mounts[0] ?? null;
}

/**
 * 推导指定会话在 `Right Side`（Git / 文件系统 / `@mention`）应聚焦的工作区根路径。
 *
 * @remarks
 * - 当会话存在已挂载项目时，始终返回当前聚焦挂载点的 `activeTargetPath || originRootPath`；
 * - 当会话绑定了虚拟项目（`projectId` 非空）且挂载数为 0 时，返回 `''`（0 挂载空态）；
 * - 兼容存量无 `projectId` 的单仓旧会话，回退至清洗后的 `effectiveCwd || workspaceRoot`（绝不泄露虚拟投影根 `p/<hash>`）。
 */
export function resolveSessionFocusWorkspaceRoot(
  session: SessionSummary__Output | null | undefined,
  projectsById: Readonly<Record<string, ProjectSummary__Output>>,
  activeMountIdBySession: Readonly<Record<string, string>>,
): string {
  if (!session) return '';
  const activeMount = resolveActiveMountForSession(session, projectsById, activeMountIdBySession);
  if (activeMount) {
    return sanitizeWorkspaceRpcRoot(activeMount.activeTargetPath || activeMount.originRootPath);
  }
  if (session.projectId) {
    return '';
  }
  return sanitizeWorkspaceRpcRoot(session.effectiveCwd || session.workspaceRoot);
}

/**
 * 按「0 挂载原样、1 挂载相对/原始路径、多挂载 `[<mount_alias>] <rel_path>`」克制规则格式化路径。
 */
export function formatProjectPathDisplay(
  rawPath: string,
  session: SessionSummary__Output | null | undefined,
  projectsById: Readonly<Record<string, ProjectSummary__Output>>,
): {
  /** 用于界面展示的克制短路径文本。 */
  readonly displayPath: string;
  /** 用于 Tooltip 悬停或复制的完整真实物理路径。 */
  readonly fullPath: string;
  /** 命中的挂载别名（多挂载场景用于定位来源仓）。 */
  readonly mountAlias?: string;
} {
  const trimmed = (rawPath || '').trim();
  if (!trimmed) {
    return { displayPath: '', fullPath: '' };
  }

  const normalizedInput = normalizeSlash(trimmed);
  const mounts = resolveSessionMounts(session, projectsById);
  if (mounts.length === 0) {
    // 兼容无 projectId 的存量单仓旧会话：若路径命中物理工作区前缀，仍优先展示相对路径；0 挂载或仓外路径保持绝对路径。
    if (!session?.projectId) {
      const legacyRoot = sanitizeWorkspaceRpcRoot(session?.effectiveCwd || session?.workspaceRoot);
      if (legacyRoot) {
        const normalizedLegacyRoot = normalizeSlash(legacyRoot).replace(/\/+$/, '');
        if (normalizedInput.startsWith(`${normalizedLegacyRoot}/`)) {
          const rel = normalizedInput.slice(normalizedLegacyRoot.length + 1);
          return {
            displayPath: rel,
            fullPath: `${legacyRoot.replace(/[\\/]+$/, '')}/${rel}`,
          };
        }
      }
    }
    return { displayPath: trimmed, fullPath: trimmed };
  }

  // 1. 尝试命中挂载点的真实物理路径前缀（activeTargetPath 或 originRootPath）
  for (const mount of mounts) {
    const candidates = [mount.activeTargetPath, mount.originRootPath].filter(Boolean);
    for (const root of candidates) {
      const normalizedRoot = normalizeSlash(root).replace(/\/+$/, '');
      if (!normalizedRoot) continue;
      if (normalizedInput === normalizedRoot) {
        const display = mounts.length >= 2 ? `[${mount.mountAlias}]` : mount.mountAlias;
        return { displayPath: display, fullPath: root, mountAlias: mount.mountAlias };
      }
      if (normalizedInput.startsWith(`${normalizedRoot}/`)) {
        const rel = normalizedInput.slice(normalizedRoot.length + 1);
        const display = mounts.length >= 2 ? `[${mount.mountAlias}] ${rel}` : rel;
        return {
          displayPath: display,
          fullPath: `${root.replace(/[\\/]+$/, '')}/${rel}`,
          mountAlias: mount.mountAlias,
        };
      }
    }
  }

  // 2. 兜底拦截未转义的虚拟投影目录 `.../p/<hash>/<alias>/...` 或 `<alias>/...`，绝不向用户暴露 `p/<hash>`
  const project = session?.projectId ? projectsById[session.projectId] : undefined;
  const projectionRoots = [project?.projectionDir, session?.effectiveCwd].filter(Boolean) as string[];
  let relativeCandidate = normalizedInput;
  for (const projRoot of projectionRoots) {
    const normProj = normalizeSlash(projRoot).replace(/\/+$/, '');
    if (normProj && relativeCandidate.startsWith(`${normProj}/`)) {
      relativeCandidate = relativeCandidate.slice(normProj.length + 1);
      break;
    }
  }
  const virtualProjectionMatch = /\/\.verdor\/daemon\/p\/[a-f0-9]+\/(.+)$/i.exec(relativeCandidate);
  if (virtualProjectionMatch) {
    relativeCandidate = virtualProjectionMatch[1];
  }

  for (const mount of mounts) {
    const alias = mount.mountAlias;
    if (!alias) continue;
    const realRoot = (mount.activeTargetPath || mount.originRootPath || '').replace(/[\\/]+$/, '');
    if (relativeCandidate === alias) {
      const display = mounts.length >= 2 ? `[${alias}]` : alias;
      return { displayPath: display, fullPath: realRoot || trimmed, mountAlias: alias };
    }
    if (relativeCandidate.startsWith(`${alias}/`)) {
      const rel = relativeCandidate.slice(alias.length + 1);
      const display = mounts.length >= 2 ? `[${alias}] ${rel}` : rel;
      return {
        displayPath: display,
        fullPath: realRoot ? `${realRoot}/${rel}` : rel,
        mountAlias: alias,
      };
    }
  }

  // 3. 单仓相对路径直接返回，多仓未命中前缀时保持原样
  if (mounts.length === 1 && !normalizedInput.startsWith('/')) {
    const realRoot = (mounts[0].activeTargetPath || mounts[0].originRootPath || '').replace(
      /[\\/]+$/,
      '',
    );
    return {
      displayPath: normalizedInput,
      fullPath: realRoot ? `${realRoot}/${normalizedInput}` : normalizedInput,
      mountAlias: mounts[0].mountAlias,
    };
  }

  return { displayPath: trimmed, fullPath: trimmed };
}

// ==============================
// 导出 Store 状态与动作契约
// ==============================

/**
 * 虚拟项目与项目库状态库（{@link useProjectStore}）的状态字段与操作契约。
 */
export interface ProjectStoreState extends WorkspacePresetSlice {
  /** 「设置 → 项目库」中已登记的授权仓库列表。 */
  registeredRepos: RegisteredRepo__Output[];
  /** 按 `projectId` 索引的虚拟项目摘要缓存。 */
  projectsById: Record<string, ProjectSummary__Output>;
  /** 各会话当前在 `Right Side` 聚焦的活跃挂载点 ID（`sessionId -> mountId`）。 */
  activeMountIdBySession: Record<string, string>;
  /** Sidebar 顶部按已登记项目库筛选的 `repoId`；`null` 表示显示全部。 */
  selectedFilterRepoId: string | null;
  /** 新建会话草稿态中用户预选挂载的项目库 `repoId` 列表（默认空数组即 0 挂载直聊）。 */
  draftRepoIds: string[];
  /** 节点级旧 Daemon `UNIMPLEMENTED` 降级标记（`nodeId -> true`）。 */
  unsupportedByNode: Record<string, boolean>;
  /** 是否正在拉取项目库列表。 */
  loadingRepos: boolean;
  /** 按 `projectId` 索引的虚拟项目加载状态。 */
  loadingProjectIds: Record<string, boolean>;
  /** 最近一次项目库/虚拟项目操作错误消息；无错误时为 `null`。 */
  lastError: string | null;
  /** 外部请求打开顶栏挂载胶囊 Popover 的目标会话标识（`null` 表示无请求）。 */
  mountPopoverRequestId: number;

  /** 判断指定（或当前活跃）节点是否已命中旧版 Daemon `UNIMPLEMENTED` 降级标记。 */
  isNodeUnsupported: (nodeId?: string) => boolean;
  /** 加载「设置 → 项目库」已登记项目列表（遇 `UNIMPLEMENTED` 自动记录节点降级标记并返回空数组）。 */
  loadRegisteredRepos: (query?: string) => Promise<RegisteredRepo__Output[]>;
  /** 登记本机目录至项目库，成功后更新本地缓存。 */
  registerRepo: (req: RegisterRepoInput) => Promise<RegisterRepoResult>;
  /** 更新已登记项目库元信息或重定位物理目录。 */
  updateRegisteredRepo: (req: UpdateRegisteredRepoInput) => Promise<RegisteredRepo__Output>;
  /** 从项目库移出条目（不影响历史会话回放）。 */
  unregisterRepo: (repoId: string) => Promise<boolean>;

  /** 创建虚拟项目空间并写入本地缓存。 */
  createProject: (req?: CreateProjectInput) => Promise<ProjectSummary__Output>;
  /** 分页列举虚拟项目并合并入本地缓存。 */
  listProjects: (req?: ListProjectsInput) => Promise<ListProjectsResult>;
  /** 加载单个虚拟项目最新详情并同步当前会话聚焦工作区。 */
  loadProject: (projectId: string, stillCurrent?: () => boolean) => Promise<ProjectSummary__Output | null>;
  /** 删除或归档虚拟项目并清理本地缓存。 */
  deleteProject: (req: DeleteProjectInput) => Promise<boolean>;

  /** 向虚拟项目动态挂载已登记仓库，并同步刷新会话与聚焦工作区。 */
  attachMount: (req: AttachProjectMountInput) => Promise<AttachProjectMountResult>;
  /** 从虚拟项目安全卸载指定挂载点，并同步刷新会话与聚焦工作区。 */
  detachMount: (req: DetachProjectMountInput) => Promise<ProjectSummary__Output>;
  /** 原子热切挂载仓库 Worktree 或回切主仓，并同步刷新聚焦工作区与 Git/FS 状态。 */
  switchWorktree: (req: SwitchMountWorktreeInput) => Promise<SwitchMountWorktreeResult>;
  /** 批量调用双向路径转义接口。 */
  translateProjectPaths: (req: TranslateProjectPathsInput) => Promise<TranslatedPathEntry__Output[]>;

  /** 切换指定会话在 `Right Side` 聚焦的活跃挂载点，并同步刷新工作区与 Git/文件树。 */
  setActiveMountForSession: (sessionId: string, mountId: string | null) => void;
  /** 同步当前活跃会话的聚焦工作区路径至 `useWorkspaceStore`。 */
  syncActiveSessionFocus: (options?: { refreshGit?: boolean }) => void;
  /** 设置 Sidebar 按已登记项目库筛选的 `repoId`。 */
  setSelectedFilterRepoId: (repoId: string | null) => void;
  /** 设置新建会话草稿态预选挂载的 `repoId` 列表。 */
  setDraftRepoIds: (repoIds: string[]) => void;
  /** 切换新建会话草稿态预选挂载的某个 `repoId`。 */
  toggleDraftRepoId: (repoId: string) => void;
  /** 请求打开顶栏动态挂载项目 Popover（供 Sidebar 右键菜单或 Right Side 空态引导调用）。 */
  requestOpenMountPopover: () => void;

  /** 消费 `ProjectTopologyChangedNotice`，刷新项目与会话挂载并同步聚焦工作区。 */
  applyTopologyNotice: (notice: ProjectTopologyChangedNotice__Output) => Promise<void>;
  /** 统一入口：过滤并消费 `NoticeFrame` 中的 `projectTopologyChanged` 事件。 */
  handleNotice: (frame: NoticeFrame__Output) => void;
  /** 节点断连时重置全部项目库与虚拟项目运行态缓存。 */
  reset: () => void;
}

// ==============================
// 私有辅助函数
// ==============================

function normalizeSlash(input: string): string {
  return input.replace(/\\/g, '/');
}

function resolveCurrentNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function requireProjectBridge(markUnsupported: () => void): DesktopProjectBridge {
  const bridge = getVerdorClient().project;
  if (!bridge) {
    markUnsupported();
    throw new Error('UNIMPLEMENTED: ProjectService is unavailable in current runtime');
  }
  return bridge;
}

// 将最新的虚拟项目挂载列表原位同步到 sessionStore 当前视图及摘要列表，保证 UI 零延迟响应。
function syncProjectSummaryToSessionStore(project: ProjectSummary__Output): void {
  const activeMounts = (project.mounts ?? []).filter((m) => m.status !== 'detached');
  const primaryPath = activeMounts[0]?.activeTargetPath || activeMounts[0]?.originRootPath || '';

  useSessionStore.setState((prev) => {
    let changed = false;
    const nextSessions = prev.sessions.map((s) => {
      if (s.projectId !== project.projectId) return s;
      changed = true;
      return {
        ...s,
        mountedRepos: activeMounts,
        workspaceRoot: primaryPath,
        effectiveCwd: project.projectionDir || s.effectiveCwd,
      };
    });

    const currentSession = prev.view.session;
    const nextView =
      currentSession && currentSession.projectId === project.projectId
        ? {
            ...prev.view,
            session: {
              ...currentSession,
              mountedRepos: activeMounts,
              workspaceRoot: primaryPath,
              effectiveCwd: project.projectionDir || currentSession.effectiveCwd,
            },
          }
        : prev.view;

    let subChanged = false;
    const nextSubMap: Record<string, SessionSummary__Output[]> = {};
    for (const [parentId, children] of Object.entries(prev.subSessionsByParentId)) {
      let groupChanged = false;
      const updatedChildren = children.map((child) => {
        if (child.projectId !== project.projectId) return child;
        groupChanged = true;
        subChanged = true;
        return {
          ...child,
          mountedRepos: activeMounts,
          workspaceRoot: primaryPath,
          effectiveCwd: project.projectionDir || child.effectiveCwd,
        };
      });
      nextSubMap[parentId] = groupChanged ? updatedChildren : children;
    }

    if (!changed && !subChanged && nextView === prev.view) return prev;
    return {
      sessions: nextSessions,
      view: nextView,
      ...(subChanged ? { subSessionsByParentId: nextSubMap } : {}),
    };
  });
}

// ==============================
// 导出 Store 实例
// ==============================

/**
 * 管理设置项目库、虚拟项目投影与多挂载活跃聚焦的 Zustand Store。
 */
export const useProjectStore = create<ProjectStoreState>((set, get) => {
  const markNodeUnsupported = (nodeKey = resolveCurrentNodeKey()) => {
    set((prev) =>
      prev.unsupportedByNode[nodeKey]
        ? prev
        : {
            unsupportedByNode: { ...prev.unsupportedByNode, [nodeKey]: true },
          },
    );
  };

  const markNodeSupported = (nodeKey = resolveCurrentNodeKey()) => {
    set((prev) =>
      prev.unsupportedByNode[nodeKey] === false
        ? prev
        : {
            unsupportedByNode: { ...prev.unsupportedByNode, [nodeKey]: false },
          },
    );
  };

  const syncWorkspaceForActiveSession = (refreshGit = false) => {
    const sessionState = useSessionStore.getState();
    const activeSession =
      sessionState.view.session ??
      sessionState.sessions.find((s) => s.sessionId === sessionState.activeSessionId) ??
      null;
    if (!activeSession) return;

    const { projectsById, activeMountIdBySession } = get();
    const mounts = resolveSessionMounts(activeSession, projectsById);
    const currentSelectedMountId = activeMountIdBySession[activeSession.sessionId];
    if (
      currentSelectedMountId &&
      !mounts.some((m) => m.mountId === currentSelectedMountId)
    ) {
      const fallbackId = mounts.find((m) => m.status === 'active')?.mountId ?? mounts[0]?.mountId;
      set((prev) => {
        const nextMap = { ...prev.activeMountIdBySession };
        if (fallbackId) nextMap[activeSession.sessionId] = fallbackId;
        else delete nextMap[activeSession.sessionId];
        return { activeMountIdBySession: nextMap };
      });
    }

    const focusRoot = resolveSessionFocusWorkspaceRoot(
      activeSession,
      get().projectsById,
      get().activeMountIdBySession,
    );
    const ws = useWorkspaceStore.getState();
    const prevRoot = ws.workspaceRoot;
    if (prevRoot !== focusRoot) {
      ws.setWorkspaceRoot(focusRoot);
      ws.setGitTargetRoot(null);
      if (focusRoot) {
        void ws.loadWorkspaceGit(focusRoot, { silent: Boolean(ws.gitStatusByRoot[focusRoot]) });
      } else {
        void ws.loadWorkspaceGit('');
      }
    } else if (refreshGit && focusRoot) {
      // invalidateDirectories 内部已对前台活跃工作区做防抖 SWR 刷新，不再重复并发调用 loadWorkspaceGit。
      ws.invalidateDirectories(focusRoot, [], true);
    }
  };

  // 模块私有：按单调递增代次防止慢速旧节点回包覆盖新节点项目库列表与草稿关联（incidents/0008）
  let epoch = 0;
  let loadReposGen = 0;
  // 失败提示只属于发起登记的窗口，其他窗口仍按通知刷新列表。
  const pendingDescriptions = new Map<string, string>();
  let registryRequest: Promise<RegisteredRepo__Output[]> | undefined;
  const projectRequests = new Map<string, symbol>();
  const topologyRefreshes = new Map<string, Promise<void>>();

  const acceptRegistryWrite = (start: number) => {
    if (epoch !== start) throw new Error('设备已切换，请刷新项目库');
    if (registryRequest) {
      ++loadReposGen;
      registryRequest = undefined;
      void get().loadRegisteredRepos();
    }
  };

  const publishProject = (project: ProjectSummary__Output) => {
    projectRequests.delete(project.projectId);
    set((prev) => {
      const loadingProjectIds = { ...prev.loadingProjectIds };
      delete loadingProjectIds[project.projectId];
      return {
        loadingProjectIds,
        projectsById: { ...prev.projectsById, [project.projectId]: project },
      };
    });
    syncProjectSummaryToSessionStore(project);
    syncWorkspaceForActiveSession(true);
  };

  return {
    ...createPresetSlice(set, get, () => epoch, publishProject),
    registeredRepos: [],
    projectsById: {},
    activeMountIdBySession: {},
    selectedFilterRepoId: null,
    draftRepoIds: [],
    unsupportedByNode: {},
    loadingRepos: false,
    loadingProjectIds: {},
    lastError: null,
    mountPopoverRequestId: 0,

    isNodeUnsupported: (nodeId) => {
      const key = nodeId || resolveCurrentNodeKey();
      return Boolean(get().unsupportedByNode[key]);
    },

    loadRegisteredRepos: async (query = '') => {
      const nodeKey = resolveCurrentNodeKey();
      if (query.trim()) {
        // 搜索结果不得覆盖完整登记清单或清理草稿。
        const start = epoch;
        try {
          const repos = await requireProjectBridge(() => markNodeUnsupported(nodeKey)).listRegisteredRepos(query);
          return start === epoch ? repos : [];
        } catch {
          return [];
        }
      }
      if (registryRequest) return registryRequest;
      const gen = ++loadReposGen;
      set({ loadingRepos: true, lastError: null });
      const load = async () => {
        try {
          const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
          const repos = await bridge.listRegisteredRepos('');
          if (gen !== loadReposGen) return [];
          markNodeSupported(nodeKey);
          const available = new Set(repos.map((repo) => repo.repoId));
          set((prev) => ({
            registeredRepos: repos,
            loadingRepos: false,
            selectedFilterRepoId:
              prev.selectedFilterRepoId && !available.has(prev.selectedFilterRepoId)
                ? null
                : prev.selectedFilterRepoId,
            ...reconcileDraft(prev, available),
          }));
          return repos;
        } catch (err) {
          if (gen !== loadReposGen) return [];
          if (isProjectServiceUnimplemented(err)) {
            markNodeUnsupported(nodeKey);
            set({ loadingRepos: false, registeredRepos: [], lastError: null });
            return [];
          }
          const message = err instanceof Error ? err.message : String(err);
          set({ loadingRepos: false, lastError: message });
          return get().registeredRepos;
        }
      };
      registryRequest = load().finally(() => {
        if (gen === loadReposGen) registryRequest = undefined;
      });
      return registryRequest;
    },

    registerRepo: async (req) => {
      const start = epoch;
      const nodeKey = resolveCurrentNodeKey();
      set({ lastError: null });
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const result = await bridge.registerRepo(req);
        if (resolveCurrentNodeKey() !== nodeKey) return result;
        acceptRegistryWrite(start);
        const { descriptionPending, ...repo } = result;
        if (descriptionPending) pendingDescriptions.set(repo.repoId, repo.revision);
        markNodeSupported(nodeKey);
        set((prev) => {
          const existing = prev.registeredRepos.find((item) => item.repoId === repo.repoId);
          // 生成通知可能早于登记响应，不用旧的空描述覆盖已刷新的项目。
          if (existing?.revision && repo.revision && BigInt(existing.revision) > BigInt(repo.revision)) {
            return prev;
          }
          return {
            registeredRepos: existing
              ? prev.registeredRepos.map((item) => (item.repoId === repo.repoId ? repo : item))
              : [repo, ...prev.registeredRepos],
          };
        });
        return { ...repo, descriptionPending };
      } catch (err) {
        if (epoch !== start) throw err;
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        const message = err instanceof Error ? err.message : String(err);
        set({ lastError: message });
        throw err;
      }
    },

    updateRegisteredRepo: async (req) => {
      const start = epoch;
      const nodeKey = resolveCurrentNodeKey();
      set({ lastError: null });
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const repo = await bridge.updateRegisteredRepo(req);
        if (resolveCurrentNodeKey() !== nodeKey) return repo;
        acceptRegistryWrite(start);
        markNodeSupported(nodeKey);
        set((prev) => ({
          registeredRepos: prev.registeredRepos.map((item) =>
            item.repoId === repo.repoId ? repo : item,
          ),
        }));
        return repo;
      } catch (err) {
        if (epoch !== start) throw err;
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        const message = err instanceof Error ? err.message : String(err);
        set({ lastError: message });
        throw err;
      }
    },

    unregisterRepo: async (repoId) => {
      const start = epoch;
      const nodeKey = resolveCurrentNodeKey();
      set({ lastError: null });
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const removed = await bridge.unregisterRepo(repoId);
        acceptRegistryWrite(start);
        markNodeSupported(nodeKey);
        if (removed) {
          set((prev) => ({
            registeredRepos: prev.registeredRepos.filter((item) => item.repoId !== repoId),
            selectedFilterRepoId:
              prev.selectedFilterRepoId === repoId ? null : prev.selectedFilterRepoId,
            ...reconcileDraft(prev, new Set(prev.draftRepoIds.filter((id) => id !== repoId))),
          }));
        }
        return removed;
      } catch (err) {
        if (epoch !== start) throw err;
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        const message = err instanceof Error ? err.message : String(err);
        set({ lastError: message });
        throw err;
      }
    },

    createProject: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const project = await bridge.createProject(req);
        markNodeSupported(nodeKey);
        set((prev) => ({
          projectsById: { ...prev.projectsById, [project.projectId]: project },
        }));
        return project;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        throw err;
      }
    },

    listProjects: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const result = await bridge.listProjects(req);
        markNodeSupported(nodeKey);
        set((prev) => {
          const next = { ...prev.projectsById };
          for (const project of result.projects) {
            next[project.projectId] = project;
          }
          return { projectsById: next };
        });
        return result;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
          return { projects: [], total: 0 };
        }
        throw err;
      }
    },

    loadProject: async (projectId, stillCurrent = () => true) => {
      if (!projectId) return null;
      const nodeKey = resolveCurrentNodeKey();
      if (get().unsupportedByNode[nodeKey]) return null;
      const token = Symbol(projectId);
      projectRequests.set(projectId, token);
      set((prev) => ({
        loadingProjectIds: { ...prev.loadingProjectIds, [projectId]: true },
      }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const project = await bridge.getProject(projectId);
        if (projectRequests.get(projectId) !== token) return null;
        if (!stillCurrent() || project.projectId !== projectId) throw new Error('项目响应不匹配');
        projectRequests.delete(projectId);
        markNodeSupported(nodeKey);
        set((prev) => {
          const nextLoading = { ...prev.loadingProjectIds };
          delete nextLoading[projectId];
          return {
            projectsById: { ...prev.projectsById, [project.projectId]: project },
            loadingProjectIds: nextLoading,
          };
        });
        syncProjectSummaryToSessionStore(project);
        syncWorkspaceForActiveSession(false);
        return project;
      } catch (err) {
        if (projectRequests.get(projectId) !== token) return null;
        projectRequests.delete(projectId);
        if (stillCurrent() && isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        set((prev) => {
          const nextLoading = { ...prev.loadingProjectIds };
          delete nextLoading[projectId];
          return { loadingProjectIds: nextLoading };
        });
        return stillCurrent() ? get().projectsById[projectId] ?? null : null;
      }
    },

    deleteProject: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const deleted = await bridge.deleteProject(req);
        markNodeSupported(nodeKey);
        if (deleted) {
          set((prev) => {
            const next = { ...prev.projectsById };
            delete next[req.projectId];
            return { projectsById: next };
          });
        }
        return deleted;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        throw err;
      }
    },

    attachMount: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      set({ lastError: null });
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const res = await bridge.attachProjectMount(req);
        markNodeSupported(nodeKey);
        set((prev) => {
          const nextActiveMap = { ...prev.activeMountIdBySession };
          const activeSessionId = useSessionStore.getState().activeSessionId;
          const activeSession = useSessionStore.getState().view.session;
          if (
            activeSessionId &&
            activeSession?.projectId === res.project.projectId &&
            res.mount?.mountId
          ) {
            nextActiveMap[activeSessionId] = res.mount.mountId;
          }
          return {
            projectsById: { ...prev.projectsById, [res.project.projectId]: res.project },
            activeMountIdBySession: nextActiveMap,
          };
        });
        syncProjectSummaryToSessionStore(res.project);
        syncWorkspaceForActiveSession(true);
        return res;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        const message = err instanceof Error ? err.message : String(err);
        set({ lastError: message });
        throw err;
      }
    },

    detachMount: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      set({ lastError: null });
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const project = await bridge.detachProjectMount(req);
        markNodeSupported(nodeKey);
        set((prev) => ({
          projectsById: { ...prev.projectsById, [project.projectId]: project },
        }));
        syncProjectSummaryToSessionStore(project);
        syncWorkspaceForActiveSession(true);
        return project;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        const message = err instanceof Error ? err.message : String(err);
        set({ lastError: message });
        throw err;
      }
    },

    switchWorktree: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      set({ lastError: null });
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const res = await bridge.switchMountWorktree(req);
        markNodeSupported(nodeKey);
        set((prev) => ({
          projectsById: { ...prev.projectsById, [res.project.projectId]: res.project },
        }));
        syncProjectSummaryToSessionStore(res.project);
        syncWorkspaceForActiveSession(true);
        return res;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        const message = err instanceof Error ? err.message : String(err);
        set({ lastError: message });
        throw err;
      }
    },

    translateProjectPaths: async (req) => {
      const nodeKey = resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey));
        const entries = await bridge.translateProjectPaths(req);
        markNodeSupported(nodeKey);
        return entries;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
          return [];
        }
        throw err;
      }
    },

    setActiveMountForSession: (sessionId, mountId) => {
      if (!sessionId) return;
      set((prev) => {
        const next = { ...prev.activeMountIdBySession };
        if (mountId) next[sessionId] = mountId;
        else delete next[sessionId];
        return { activeMountIdBySession: next };
      });
      if (useSessionStore.getState().activeSessionId === sessionId) {
        syncWorkspaceForActiveSession(true);
      }
    },

    syncActiveSessionFocus: (options) => {
      syncWorkspaceForActiveSession(Boolean(options?.refreshGit));
    },

    setSelectedFilterRepoId: (repoId) => {
      set({ selectedFilterRepoId: repoId });
    },

    setDraftRepoIds: (repoIds) => {
      set({ draftRepoIds: [...new Set(repoIds.filter(Boolean))] });
    },

    toggleDraftRepoId: (repoId) => {
      if (!repoId) return;
      set((prev) => {
        const exists = prev.draftRepoIds.includes(repoId);
        return {
          draftRepoIds: exists
            ? prev.draftRepoIds.filter((id) => id !== repoId)
            : [...prev.draftRepoIds, repoId],
        };
      });
    },

    requestOpenMountPopover: () => {
      set((prev) => ({ mountPopoverRequestId: prev.mountPopoverRequestId + 1 }));
    },

    applyTopologyNotice: async (notice) => {
      const { projectId, action, mountId, activeTargetPath, activeWorktreeBranch, layoutMode } =
        notice;
      if (!projectId) return;

      if (action === 'deleted') {
        set((prev) => {
          const next = { ...prev.projectsById };
          delete next[projectId];
          return { projectsById: next };
        });
        await useSessionStore.getState().refreshSessions();
        syncWorkspaceForActiveSession(true);
        return;
      }

      // 先做轻量乐观刷新，随后通过 GetProject 获取权威拓扑。
      const cached = get().projectsById[projectId];
      if (cached && mountId) {
        const patchedMounts = cached.mounts.map((mount) => {
          if (mount.mountId !== mountId) return mount;
          if (action === 'detach') {
            return { ...mount, status: 'detached' };
          }
          if (action === 'missing') {
            return { ...mount, status: 'missing' };
          }
          if (action === 'switch_worktree') {
            return {
              ...mount,
              activeTargetPath: activeTargetPath || mount.activeTargetPath,
              activeWorktreeBranch: activeWorktreeBranch ?? mount.activeWorktreeBranch,
              isWorktree: Boolean(
                activeTargetPath &&
                  mount.originRootPath &&
                  activeTargetPath !== mount.originRootPath,
              ),
              status: 'active',
            };
          }
          return mount;
        });
        const patchedProject: ProjectSummary__Output = {
          ...cached,
          layoutMode: layoutMode || cached.layoutMode,
          mounts: patchedMounts,
        };
        set((prev) => ({
          projectsById: { ...prev.projectsById, [projectId]: patchedProject },
        }));
        syncProjectSummaryToSessionStore(patchedProject);
      }

      // 同批新增挂载共享一次权威刷新，不把刷新前取到的旧摘要再写回。
      const pending = topologyRefreshes.get(projectId);
      if (pending) return pending;
      const start = epoch;
      const refresh = Promise.resolve().then(async () => {
        if (epoch !== start) return;
        await get().loadProject(projectId);
        if (epoch !== start) return;
        await useSessionStore.getState().refreshSessions();
        if (epoch === start) syncWorkspaceForActiveSession(true);
      }).finally(() => {
        if (epoch === start) topologyRefreshes.delete(projectId);
      });
      topologyRefreshes.set(projectId, refresh);
      return refresh;
    },

    handleNotice: (frame) => {
      if (frame.payload === 'repoDescription' && frame.repoDescription?.repoId) {
        const { repoId, updated } = frame.repoDescription;
        const nodeKey = resolveCurrentNodeKey();
        const revision = pendingDescriptions.get(repoId);
        pendingDescriptions.delete(repoId);
        // 选择器打开时可能已开始读取旧清单，描述通知不能复用写入前的结果。
        if (registryRequest) {
          ++loadReposGen;
          registryRequest = undefined;
        }
        void get().loadRegisteredRepos().then((repos) => {
          if (updated || !revision || nodeKey !== resolveCurrentNodeKey()) return;
          const current = repos.find((repo) => repo.repoId === repoId);
          // 即使用户已将手写描述再次清空，也不能将旧任务误报为生成失败。
          if (!current || current.description || current.revision !== revision) return;
          useUiStore.getState().pushToast('项目已添加，描述未生成。可在项目库中手动填写。');
        });
        return;
      }
      if (frame.payload === 'projectTopologyChanged' && frame.projectTopologyChanged) {
        void get().applyTopologyNotice(frame.projectTopologyChanged);
      } else if (
        frame.payload === 'subSessionChanged' &&
        frame.subSessionChanged?.action === 'scope_expanded'
      ) {
        // 父子联动扩权后同步刷新父会话与子会话对应的虚拟项目挂载，确保双方顶栏胶囊即时生效。
        const { sessionId, parentSessionId } = frame.subSessionChanged;
        const sessionState = useSessionStore.getState();
        const projectIds = new Set<string>();
        const collectProjectId = (sid: string) => {
          if (!sid) return;
          if (sessionState.view.session?.sessionId === sid && sessionState.view.session.projectId) {
            projectIds.add(sessionState.view.session.projectId);
          }
          const top = sessionState.sessions.find((s) => s.sessionId === sid);
          if (top?.projectId) projectIds.add(top.projectId);
          for (const children of Object.values(sessionState.subSessionsByParentId)) {
            const matched = children.find((c) => c.sessionId === sid);
            if (matched?.projectId) projectIds.add(matched.projectId);
          }
        };
        collectProjectId(parentSessionId);
        collectProjectId(sessionId);
        for (const pid of projectIds) {
          void get().loadProject(pid);
        }
      }
    },

    reset: () => {
      pendingDescriptions.clear();
      ++epoch;
      ++loadReposGen;
      registryRequest = undefined;
      projectRequests.clear();
      topologyRefreshes.clear();
      set({
        ...emptyPresetState(),
        registeredRepos: [],
        projectsById: {},
        activeMountIdBySession: {},
        selectedFilterRepoId: null,
        draftRepoIds: [],
        unsupportedByNode: {},
        loadingRepos: false,
        loadingProjectIds: {},
        lastError: null,
        mountPopoverRequestId: 0,
      });
    },
  };
});

// 直接切换节点可能没有中间断连事件，必须同步作废上一设备的清单、草稿及在途动作。
useConnectionStore.subscribe((next, prev) => {
  const before = prev.activeNodeId || prev.connection.endpointAddress || 'default';
  const after = next.activeNodeId || next.connection.endpointAddress || 'default';
  if (before !== after) useProjectStore.getState().reset();
});

// 注册虚拟项目路径上下文提供者，供 workspace.store 与链接预览层零循环依赖地解析多挂载相对链接
registerProjectPathContextProvider({
  getContext: (session) => {
    const state = useProjectStore.getState();
    // 保留已卸载别名以拦截旧链接；实际读取目标只由解析器从非 detached 挂载中选择。
    const mounts = (session?.projectId ? state.projectsById[session.projectId]?.mounts : undefined)
      ?? session?.mountedRepos ?? [];
    const activeMount = resolveActiveMountForSession(
      session,
      state.projectsById,
      state.activeMountIdBySession,
    );
    const focusWorkspaceRoot = resolveSessionFocusWorkspaceRoot(
      session,
      state.projectsById,
      state.activeMountIdBySession,
    );
    const project = session?.projectId ? state.projectsById[session.projectId] : undefined;
    const projectionDirs = [project?.projectionDir, session?.effectiveCwd].filter(
      Boolean,
    ) as string[];
    return {
      focusWorkspaceRoot,
      mounts,
      activeMount,
      projectionDirs,
      registeredRepos: state.registeredRepos,
    };
  },
  switchActiveMount: (sessionId, mountId) => {
    useProjectStore.getState().setActiveMountForSession(sessionId, mountId);
  },
});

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

import * as React from 'react';
import { create } from 'zustand';
import type {
  AttachProjectMountInput,
  AttachProjectMountResult,
  BatchUpdateRepoTagsInput,
  BatchUpdateRepoTagsResult,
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
  RepoTagRef__Output,
  SessionSummary__Output,
  SessionTagDefinition__Output,
  SwitchMountWorktreeInput,
  SwitchMountWorktreeResult,
  TranslatedPathEntry__Output,
  TranslateProjectPathsInput,
  UpdateRegisteredRepoInput,
  WorkspacePreset__Output,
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
  joinWorkspacePathNormalized,
  sanitizeWorkspaceRpcRoot,
} from './workspace/helpers';
import { registerProjectPathContextProvider, resolveWorkspacePathTarget } from './workspace/pathResolver';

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
 * 解析单条已登记项目的展示用统一标签引用列表（`design/0082` 新旧双兼容）。
 *
 * @remarks
 * - 当后端下发结构化 `repo.tagRefs` 时优先使用（并按最新 `tagDefinitions` 校准图标与色系）；
 * - 连接旧版 Daemon（仅下发纯字符串 `repo.tags`）时，按不区分大小写的标签名自动匹配全局标签定义着色，
 *   未命中者回退为 `icon: 'tag'`、`colorToken: 'neutral'` 胶囊。
 */
export function resolveRepoTags(
  repo: RegisteredRepo__Output | null | undefined,
  tagDefinitions: readonly SessionTagDefinition__Output[] = [],
): RepoTagRef__Output[] {
  if (!repo) return [];
  const defById = new Map<string, SessionTagDefinition__Output>();
  const defByNorm = new Map<string, SessionTagDefinition__Output>();
  for (const def of tagDefinitions) {
    if (def.tagId) defById.set(def.tagId, def);
    const norm = def.name.trim().toLowerCase();
    if (norm) defByNorm.set(norm, def);
  }

  if (Array.isArray(repo.tagRefs) && repo.tagRefs.length > 0) {
    return repo.tagRefs.map((ref) => {
      const live = ref.tagId ? defById.get(ref.tagId) : undefined;
      return {
        tagId: ref.tagId,
        name: live?.name || ref.name,
        icon: live?.icon || ref.icon || 'tag',
        colorToken: live?.colorToken || ref.colorToken || 'neutral',
      };
    });
  }

  const out: RepoTagRef__Output[] = [];
  const seen = new Set<string>();
  for (const raw of repo.tags ?? []) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = trimmed.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    const matched = defByNorm.get(norm);
    out.push({
      tagId: matched?.tagId ?? '',
      name: matched?.name ?? trimmed,
      icon: matched?.icon ?? 'tag',
      colorToken: matched?.colorToken ?? 'neutral',
    });
  }
  return out;
}

/**
 * 依据欢迎态预选的 `draftRepoIds` 与项目库 `registeredRepos` 合成只读草稿挂载列表（`design/0102`）。
 *
 * @remarks
 * 挂载 ID 统一使用 `draft:<repoId>` 前缀，与 Daemon `ResolveInvocationScope` 协议 100% 对齐。
 */
export function buildDraftProjectMounts(
  draftRepoIds: readonly string[],
  registeredRepos: readonly RegisteredRepo__Output[],
): ProjectMount__Output[] {
  if (draftRepoIds.length === 0 || registeredRepos.length === 0) return [];
  const byId = new Map(registeredRepos.map((repo) => [repo.repoId, repo]));
  const out: ProjectMount__Output[] = [];
  const seen = new Set<string>();
  for (const rawId of draftRepoIds) {
    const rid = rawId.trim();
    if (!rid || seen.has(rid)) continue;
    const repo = byId.get(rid);
    if (!repo) continue;
    seen.add(rid);
    out.push({
      mountId: `draft:${repo.repoId}`,
      repoId: repo.repoId,
      mountAlias: repo.displayName || repo.originRootPath,
      originRootPath: repo.originRootPath,
      activeTargetPath: repo.originRootPath,
      activeWorktreeBranch: repo.gitMeta?.currentBranch ?? '',
      isWorktree: false,
      status: 'active',
      sortOrder: out.length,
    });
  }
  return out;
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
 * 复用工作区路由，分离仓库标签、展示路径和真实路径。历史步骤不借用当前聚焦仓库。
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
  /** 仅多挂载且来源明确时展示。 */
  readonly mountAlias?: string;
} {
  const trimmed = (rawPath || '').trim();
  if (!trimmed) {
    return { displayPath: '', fullPath: '' };
  }

  const mounts = resolveSessionMounts(session, projectsById);
  const project = session?.projectId ? projectsById[session.projectId] : undefined;
  const single = mounts.length === 1 ? mounts[0] : undefined;
  const legacyRoot = !mounts.length && !session?.projectId
    ? session?.effectiveCwd || session?.workspaceRoot
    : undefined;
  const resolved = resolveWorkspacePathTarget({
    rawPath: trimmed,
    mounts,
    workspaceRoot: single?.activeTargetPath || single?.originRootPath || legacyRoot,
    projectionDirs: projectProjectionDirs(session, project),
    allowRoot: true,
  });
  if (resolved.kind !== 'resolved') return { displayPath: trimmed, fullPath: trimmed };

  const { workspaceRoot, relativePath, mountAlias } = resolved;
  return {
    displayPath: relativePath || (mounts.length > 1 ? '.' : single?.mountAlias || trimmed),
    fullPath: relativePath ? joinWorkspacePathNormalized(workspaceRoot, relativePath) : workspaceRoot,
    mountAlias: mounts.length > 1 ? mountAlias : undefined,
  };
}

// ==============================
// 导出 Store 状态与动作契约
// ==============================

/**
 * 单节点项目库、虚拟项目与工作区预设隔离分桶（多设备并发池真源）。
 */
export interface PerNodeProjectBucket {
  readonly registeredRepos: RegisteredRepo__Output[];
  readonly projectsById: Record<string, ProjectSummary__Output>;
  readonly activeMountIdBySession: Record<string, string>;
  readonly selectedFilterRepoId: string | null;
  readonly draftRepoIds: string[];
  readonly workspacePresets: WorkspacePreset__Output[];
  readonly loadingRepos: boolean;
  readonly loadingProjectIds: Record<string, boolean>;
  readonly loadingPresets: boolean;
  readonly presetsUnsupported: boolean;
  readonly addWorkspaceUnsupported: boolean;
  readonly presetError: string | null;
  readonly addingWorkspace: boolean;
  readonly draftSelectionWarning: string | null;
  readonly loaded: boolean;
  readonly lastError: string | null;
}

/**
 * 虚拟项目与项目库状态库（{@link useProjectStore}）的状态字段与操作契约。
 */
export interface ProjectStoreState extends WorkspacePresetSlice {
  /** 当前投影到顶层的活跃节点标识。 */
  activeNodeId: string;
  /** 按节点 ID 隔离存储的项目库与工作区预设分桶映射表。 */
  byNode: Record<string, PerNodeProjectBucket>;
  /** 「设置 → 项目库」中已登记的授权仓库列表（当前聚焦节点投影）。 */
  registeredRepos: RegisteredRepo__Output[];
  /** 按 `projectId` 索引的虚拟项目摘要缓存（当前聚焦节点投影）。 */
  projectsById: Record<string, ProjectSummary__Output>;
  /** 各会话当前在 `Right Side` 聚焦的活跃挂载点 ID（`sessionId -> mountId`）。 */
  activeMountIdBySession: Record<string, string>;
  /** 欢迎态无会话时按节点记忆的草稿活跃挂载 ID（`nodeId -> "draft:<repoId>"`，`design/0102`）。 */
  activeDraftMountIdByNode: Record<string, string>;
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

  /** 将顶层字段原子切换投影至目标节点分桶（无损保留其他节点状态）。 */
  projectNode: (nodeId: string) => void;
  /** 为指定节点加载已登记项目库与工作区预设并落入对应分桶。 */
  loadForNode: (nodeId: string) => Promise<void>;
  /** 读取全部节点已加载的项目库分桶映射。 */
  getAllReposByNode: () => Record<string, RegisteredRepo__Output[]>;
  /** 按 `viewScope`（`'all'` 或具体 `nodeId`）读取带 `nodeId` 标注的仓库清单。 */
  getReposForScope: (
    scope?: 'all' | string,
  ) => Array<{ readonly nodeId: string; readonly repo: RegisteredRepo__Output }>;
  /** 按 `viewScope`（`'all'` 或具体 `nodeId`）读取带 `nodeId` 标注的工作区预设清单。 */
  getPresetsForScope: (
    scope?: 'all' | string,
  ) => Array<{ readonly nodeId: string; readonly preset: WorkspacePreset__Output }>;
  /** 单节点断连时仅清理该节点的项目库与预设分桶（保留其他在线节点）。 */
  resetNode: (nodeId: string) => void;

  /** 判断指定（或当前活跃）节点是否已命中旧版 Daemon `UNIMPLEMENTED` 降级标记。 */
  isNodeUnsupported: (nodeId?: string) => boolean;
  /** 加载「设置 → 项目库」已登记项目列表（遇 `UNIMPLEMENTED` 自动记录节点降级标记并返回空数组）。 */
  loadRegisteredRepos: (query?: string, targetNodeId?: string) => Promise<RegisteredRepo__Output[]>;
  /** 登记本机目录至项目库，成功后更新本地缓存。 */
  registerRepo: (req: RegisterRepoInput, targetNodeId?: string) => Promise<RegisterRepoResult>;
  /** 更新已登记项目库元信息或重定位物理目录。 */
  updateRegisteredRepo: (
    req: UpdateRegisteredRepoInput,
    targetNodeId?: string,
  ) => Promise<RegisteredRepo__Output>;
  /** 批量对多个已登记项目追加/移除全局标签，并同步刷新项目库与全局标签计数（`design/0082`）。 */
  batchUpdateRepoTags: (
    req: BatchUpdateRepoTagsInput,
    targetNodeId?: string,
  ) => Promise<BatchUpdateRepoTagsResult>;
  /** 从项目库移出条目（不影响历史会话回放）。 */
  unregisterRepo: (repoId: string, targetNodeId?: string) => Promise<boolean>;

  /** 创建虚拟项目空间并写入本地缓存。 */
  createProject: (req?: CreateProjectInput, targetNodeId?: string) => Promise<ProjectSummary__Output>;
  /** 分页列举虚拟项目并合并入本地缓存。 */
  listProjects: (req?: ListProjectsInput, targetNodeId?: string) => Promise<ListProjectsResult>;
  /** 加载单个虚拟项目最新详情并同步当前会话聚焦工作区。 */
  loadProject: (
    projectId: string,
    stillCurrent?: () => boolean,
    targetNodeId?: string,
  ) => Promise<ProjectSummary__Output | null>;
  /** 删除或归档虚拟项目并清理本地缓存。 */
  deleteProject: (req: DeleteProjectInput, targetNodeId?: string) => Promise<boolean>;

  /** 向虚拟项目动态挂载已登记仓库，并同步刷新会话与聚焦工作区。 */
  attachMount: (
    req: AttachProjectMountInput,
    targetNodeId?: string,
  ) => Promise<AttachProjectMountResult>;
  /** 从虚拟项目安全卸载指定挂载点，并同步刷新会话与聚焦工作区。 */
  detachMount: (
    req: DetachProjectMountInput,
    targetNodeId?: string,
  ) => Promise<ProjectSummary__Output>;
  /** 原子热切挂载仓库 Worktree 或回切主仓，并同步刷新聚焦工作区与 Git/FS 状态。 */
  switchWorktree: (
    req: SwitchMountWorktreeInput,
    targetNodeId?: string,
  ) => Promise<SwitchMountWorktreeResult>;
  /** 批量调用双向路径转义接口。 */
  translateProjectPaths: (
    req: TranslateProjectPathsInput,
    targetNodeId?: string,
  ) => Promise<TranslatedPathEntry__Output[]>;

  /** 切换指定会话在 `Right Side` 聚焦的活跃挂载点，并同步刷新工作区与 Git/文件树。 */
  setActiveMountForSession: (sessionId: string, mountId: string | null) => void;
  /** 切换欢迎态指定节点聚焦的草稿项目挂载点（`design/0102`）。 */
  setActiveDraftMountId: (nodeId: string, mountId: string | null) => void;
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
  /**
   * 当会话标题变更（AI 自动命名或用户手工重命名）且该会话独占所属虚拟项目时，
   * 同步刷新 `projectsById[projectId].displayName` 缓存，使看板、审批卡与虚拟项目元数据即时保持一致。
   */
  syncSessionProjectDisplayName: (
    projectId: string | null | undefined,
    sessionId: string | null | undefined,
    displayName: string | null | undefined,
  ) => void;

  /** 消费 `ProjectTopologyChangedNotice`，刷新项目与会话挂载并同步聚焦工作区。 */
  applyTopologyNotice: (
    notice: ProjectTopologyChangedNotice__Output,
    targetNodeId?: string,
  ) => Promise<void>;
  /** 统一入口：过滤并消费 `NoticeFrame` 中的 `projectTopologyChanged` 事件。 */
  handleNotice: (frame: NoticeFrame__Output & { readonly nodeId?: string }) => void;
  /** 节点断连时重置全部项目库与虚拟项目运行态缓存。 */
  reset: () => void;
}

// ==============================
// 私有辅助函数
// ==============================

function projectProjectionDirs(
  session: SessionSummary__Output | null | undefined,
  project: ProjectSummary__Output | undefined,
): string[] {
  const cwd = session?.effectiveCwd;
  return [project?.projectionDir, cwd && isVirtualProjectProjectionRoot(cwd) ? cwd : '']
    .filter((dir): dir is string => Boolean(dir));
}

function createEmptyProjectBucket(): PerNodeProjectBucket {
  return {
    ...emptyPresetState(),
    registeredRepos: [],
    projectsById: {},
    activeMountIdBySession: {},
    selectedFilterRepoId: null,
    draftRepoIds: [],
    loadingRepos: false,
    loadingProjectIds: {},
    loaded: false,
    lastError: null,
  };
}

function snapshotTopLevelToBucket(state: ProjectStoreState): PerNodeProjectBucket {
  const prevBucket = state.byNode[state.activeNodeId];
  return {
    registeredRepos: state.registeredRepos,
    projectsById: state.projectsById,
    activeMountIdBySession: state.activeMountIdBySession,
    selectedFilterRepoId: state.selectedFilterRepoId,
    draftRepoIds: state.draftRepoIds,
    workspacePresets: state.workspacePresets,
    loadingRepos: state.loadingRepos,
    loadingProjectIds: state.loadingProjectIds,
    loadingPresets: state.loadingPresets,
    presetsUnsupported: state.presetsUnsupported,
    addWorkspaceUnsupported: state.addWorkspaceUnsupported,
    presetError: state.presetError,
    addingWorkspace: state.addingWorkspace,
    draftSelectionWarning: state.draftSelectionWarning,
    loaded: prevBucket?.loaded ?? state.registeredRepos.length > 0,
    lastError: state.lastError,
  };
}

function projectBucketFields(bucket: PerNodeProjectBucket) {
  return {
    registeredRepos: bucket.registeredRepos,
    projectsById: bucket.projectsById,
    activeMountIdBySession: bucket.activeMountIdBySession,
    selectedFilterRepoId: bucket.selectedFilterRepoId,
    draftRepoIds: bucket.draftRepoIds,
    workspacePresets: bucket.workspacePresets,
    loadingRepos: bucket.loadingRepos,
    loadingProjectIds: bucket.loadingProjectIds,
    loadingPresets: bucket.loadingPresets,
    presetsUnsupported: bucket.presetsUnsupported,
    addWorkspaceUnsupported: bucket.addWorkspaceUnsupported,
    presetError: bucket.presetError,
    addingWorkspace: bucket.addingWorkspace,
    draftSelectionWarning: bucket.draftSelectionWarning,
    lastError: bucket.lastError,
  };
}

function resolveCurrentNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function requireProjectBridge(
  markUnsupported: () => void,
  targetNodeId?: string,
): DesktopProjectBridge {
  const base = getVerdorClient();
  const clean = (targetNodeId ?? '').trim();
  const client =
    clean && clean !== 'default' && typeof base.forNode === 'function' ? base.forNode(clean) : base;
  const bridge = client.project;
  if (!bridge) {
    markUnsupported();
    throw new Error('UNIMPLEMENTED: ProjectService is unavailable in current runtime');
  }
  return bridge;
}

function safeParseRevision(raw: string | number | undefined | null): bigint | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 0 ? BigInt(raw) : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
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
  const loadReposGenByNode = new Map<string, number>();
  // 失败提示只属于发起登记的窗口，其他窗口仍按通知刷新列表。
  const pendingDescriptions = new Map<string, string>();
  let tagNoticeReposTimer: ReturnType<typeof setTimeout> | null = null;
  const registryRequestByNode = new Map<string, Promise<RegisteredRepo__Output[]>>();
  const projectRequests = new Map<string, symbol>();
  const topologyRefreshes = new Map<string, Promise<void>>();

  const commitBucketPatch = (
    nodeKey: string,
    updater: (bucket: PerNodeProjectBucket, prev: ProjectStoreState) => Partial<PerNodeProjectBucket>,
  ) => {
    set((prev) => {
      const shouldAlignFocus =
        prev.activeNodeId === nodeKey ||
        (prev.activeNodeId === 'default' && nodeKey === resolveCurrentNodeKey());
      const currentBucket = shouldAlignFocus
        ? snapshotTopLevelToBucket(prev)
        : (prev.byNode[nodeKey] ?? createEmptyProjectBucket());
      const patch = updater(currentBucket, prev);
      const nextBucket: PerNodeProjectBucket = {
        ...currentBucket,
        ...patch,
      };
      const nextByNode = {
        ...prev.byNode,
        [nodeKey]: nextBucket,
      };
      if (shouldAlignFocus) {
        return {
          activeNodeId: nodeKey,
          byNode: nextByNode,
          ...projectBucketFields(nextBucket),
        };
      }
      return { byNode: nextByNode };
    });
  };

  const acceptRegistryWrite = (start: number, nodeKey: string) => {
    if (epoch !== start) throw new Error('设备已切换，请刷新项目库');
    if (registryRequestByNode.has(nodeKey)) {
      loadReposGenByNode.set(nodeKey, (loadReposGenByNode.get(nodeKey) ?? 0) + 1);
      registryRequestByNode.delete(nodeKey);
      void get().loadRegisteredRepos('', nodeKey);
    }
  };

  const publishProject = (project: ProjectSummary__Output, targetNodeId?: string) => {
    const nodeKey = (targetNodeId ?? '').trim() || get().activeNodeId || resolveCurrentNodeKey();
    projectRequests.delete(`${nodeKey}::${project.projectId}`);
    commitBucketPatch(nodeKey, (bucket) => {
      const loadingProjectIds = { ...bucket.loadingProjectIds };
      delete loadingProjectIds[project.projectId];
      return {
        loadingProjectIds,
        projectsById: { ...bucket.projectsById, [project.projectId]: project },
      };
    });
    syncProjectSummaryToSessionStore(project);
    if (nodeKey === get().activeNodeId) {
      syncWorkspaceForActiveSession(true);
    }
  };

  return {
    ...createPresetSlice(set, get, () => epoch, publishProject, (nodeKey, patch) => {
      commitBucketPatch(nodeKey, () => patch);
    }),
    activeNodeId: 'default',
    byNode: {},
    registeredRepos: [],
    projectsById: {},
    activeMountIdBySession: {},
    activeDraftMountIdByNode: {},
    selectedFilterRepoId: null,
    draftRepoIds: [],
    unsupportedByNode: {},
    loadingRepos: false,
    loadingProjectIds: {},
    lastError: null,
    mountPopoverRequestId: 0,

    projectNode: (nodeId) => {
      const nextNode = nodeId.trim() || 'default';
      set((prev) => {
        if (prev.activeNodeId === nextNode) return prev;
        const savedPrev = snapshotTopLevelToBucket(prev);
        const nextByNode = {
          ...prev.byNode,
          [prev.activeNodeId]: savedPrev,
        };
        const targetBucket = nextByNode[nextNode] ?? createEmptyProjectBucket();
        return {
          activeNodeId: nextNode,
          byNode: nextByNode,
          ...projectBucketFields(targetBucket),
        };
      });
    },

    loadForNode: async (nodeId) => {
      const target = nodeId.trim() || resolveCurrentNodeKey();
      await Promise.allSettled([
        get().loadRegisteredRepos('', target),
        get().loadWorkspacePresets(target),
      ]);
    },

    getAllReposByNode: () => {
      const state = get();
      const result: Record<string, RegisteredRepo__Output[]> = {};
      for (const [nid, bucket] of Object.entries(state.byNode)) {
        result[nid] = bucket.registeredRepos;
      }
      result[state.activeNodeId] = state.registeredRepos;
      return result;
    },

    getReposForScope: (scope = 'all') => {
      const byNode = get().getAllReposByNode();
      const out: Array<{ readonly nodeId: string; readonly repo: RegisteredRepo__Output }> = [];
      if (scope && scope !== 'all') {
        for (const repo of byNode[scope] ?? []) {
          out.push({ nodeId: scope, repo });
        }
        return out;
      }
      for (const [nodeId, repos] of Object.entries(byNode)) {
        for (const repo of repos) {
          out.push({ nodeId, repo });
        }
      }
      return out;
    },

    getPresetsForScope: (scope = 'all') => {
      const state = get();
      const byNode: Record<string, WorkspacePreset__Output[]> = {};
      for (const [nid, bucket] of Object.entries(state.byNode)) {
        byNode[nid] = bucket.workspacePresets;
      }
      byNode[state.activeNodeId] = state.workspacePresets;
      const out: Array<{ readonly nodeId: string; readonly preset: WorkspacePreset__Output }> = [];
      if (scope && scope !== 'all') {
        for (const preset of byNode[scope] ?? []) {
          out.push({ nodeId: scope, preset });
        }
        return out;
      }
      for (const [nodeId, presets] of Object.entries(byNode)) {
        for (const preset of presets) {
          out.push({ nodeId, preset });
        }
      }
      return out;
    },

    resetNode: (nodeId) => {
      const clean = nodeId.trim();
      if (!clean) return;
      loadReposGenByNode.delete(clean);
      registryRequestByNode.delete(clean);
      const reqPrefix = `${clean}::`;
      for (const key of [...projectRequests.keys()]) {
        if (key.startsWith(reqPrefix)) projectRequests.delete(key);
      }
      for (const key of [...topologyRefreshes.keys()]) {
        if (key.startsWith(reqPrefix)) topologyRefreshes.delete(key);
      }
      set((prev) => {
        const nextByNode = { ...prev.byNode };
        delete nextByNode[clean];
        const nextUnsupported = { ...prev.unsupportedByNode };
        delete nextUnsupported[clean];
        if (prev.activeNodeId === clean) {
          return {
            byNode: nextByNode,
            unsupportedByNode: nextUnsupported,
            ...projectBucketFields(createEmptyProjectBucket()),
          };
        }
        return {
          byNode: nextByNode,
          unsupportedByNode: nextUnsupported,
        };
      });
    },

    isNodeUnsupported: (nodeId) => {
      const key = nodeId || resolveCurrentNodeKey();
      return Boolean(get().unsupportedByNode[key]);
    },

    loadRegisteredRepos: async (query = '', targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      if (query.trim()) {
        const start = epoch;
        try {
          const repos = await requireProjectBridge(
            () => markNodeUnsupported(nodeKey),
            nodeKey,
          ).listRegisteredRepos(query);
          return start === epoch ? repos : [];
        } catch {
          return [];
        }
      }
      const existingReq = registryRequestByNode.get(nodeKey);
      if (existingReq) return existingReq;
      const gen = (loadReposGenByNode.get(nodeKey) ?? 0) + 1;
      loadReposGenByNode.set(nodeKey, gen);
      commitBucketPatch(nodeKey, () => ({ loadingRepos: true, lastError: null }));
      const load = async () => {
        try {
          const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
          const repos = await bridge.listRegisteredRepos('');
          if (loadReposGenByNode.get(nodeKey) !== gen) return [];
          markNodeSupported(nodeKey);
          const available = new Set(repos.map((repo) => repo.repoId));
          commitBucketPatch(nodeKey, (bucket, prev) => ({
            registeredRepos: repos,
            loadingRepos: false,
            loaded: true,
            selectedFilterRepoId:
              bucket.selectedFilterRepoId && !available.has(bucket.selectedFilterRepoId)
                ? null
                : bucket.selectedFilterRepoId,
            ...(prev.activeNodeId === nodeKey ? reconcileDraft(prev, available) : {}),
          }));
          return repos;
        } catch (err) {
          if (loadReposGenByNode.get(nodeKey) !== gen) return [];
          if (isProjectServiceUnimplemented(err)) {
            markNodeUnsupported(nodeKey);
            commitBucketPatch(nodeKey, () => ({
              loadingRepos: false,
              loaded: true,
              registeredRepos: [],
              lastError: null,
            }));
            return [];
          }
          const message = err instanceof Error ? err.message : String(err);
          commitBucketPatch(nodeKey, () => ({ loadingRepos: false, lastError: message }));
          return nodeKey === get().activeNodeId
            ? get().registeredRepos
            : (get().byNode[nodeKey]?.registeredRepos ?? []);
        }
      };
      const reqPromise = load().finally(() => {
        if (loadReposGenByNode.get(nodeKey) === gen) registryRequestByNode.delete(nodeKey);
      });
      registryRequestByNode.set(nodeKey, reqPromise);
      return reqPromise;
    },

    registerRepo: async (req, targetNodeId) => {
      const start = epoch;
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const result = await bridge.registerRepo(req);
        acceptRegistryWrite(start, nodeKey);
        const { descriptionPending, ...repo } = result;
        if (descriptionPending) pendingDescriptions.set(`${nodeKey}::${repo.repoId}`, repo.revision);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => {
          const existing = bucket.registeredRepos.find((item) => item.repoId === repo.repoId);
          const existingRev = safeParseRevision(existing?.revision);
          const incomingRev = safeParseRevision(repo.revision);
          if (existingRev !== null && incomingRev !== null && existingRev > incomingRev) {
            return {};
          }
          return {
            registeredRepos: existing
              ? bucket.registeredRepos.map((item) => (item.repoId === repo.repoId ? repo : item))
              : [repo, ...bucket.registeredRepos],
          };
        });
        if ((req.tagIds && req.tagIds.length > 0) || (req.tags && req.tags.length > 0)) {
          void useSessionStore.getState().loadTagDefinitions(nodeKey);
        }
        return { ...repo, descriptionPending };
      } catch (err) {
        if (epoch !== start) throw err;
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    updateRegisteredRepo: async (req, targetNodeId) => {
      const start = epoch;
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const repo = await bridge.updateRegisteredRepo(req);
        acceptRegistryWrite(start, nodeKey);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => ({
          registeredRepos: bucket.registeredRepos.map((item) =>
            item.repoId === repo.repoId ? repo : item,
          ),
        }));
        if (req.updateTagIds || req.updateTags) {
          void useSessionStore.getState().loadTagDefinitions(nodeKey);
        }
        return repo;
      } catch (err) {
        if (epoch !== start) throw err;
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    batchUpdateRepoTags: async (req, targetNodeId) => {
      const start = epoch;
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        if (typeof bridge.batchUpdateRepoTags !== 'function') {
          throw new Error('UNIMPLEMENTED: ProjectService.BatchUpdateRepoTags is unavailable');
        }
        const result = await bridge.batchUpdateRepoTags(req);
        acceptRegistryWrite(start, nodeKey);
        markNodeSupported(nodeKey);
        if (registryRequestByNode.has(nodeKey)) {
          loadReposGenByNode.set(nodeKey, (loadReposGenByNode.get(nodeKey) ?? 0) + 1);
          registryRequestByNode.delete(nodeKey);
        }
        await Promise.all([
          get().loadRegisteredRepos('', nodeKey),
          useSessionStore.getState().loadTagDefinitions(nodeKey),
        ]);
        return result;
      } catch (err) {
        if (epoch !== start) throw err;
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    unregisterRepo: async (repoId, targetNodeId) => {
      const start = epoch;
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const removed = await bridge.unregisterRepo(repoId);
        acceptRegistryWrite(start, nodeKey);
        markNodeSupported(nodeKey);
        if (removed) {
          commitBucketPatch(nodeKey, (bucket, prev) => ({
            registeredRepos: bucket.registeredRepos.filter((item) => item.repoId !== repoId),
            selectedFilterRepoId:
              bucket.selectedFilterRepoId === repoId ? null : bucket.selectedFilterRepoId,
            ...(prev.activeNodeId === nodeKey
              ? reconcileDraft(prev, new Set(prev.draftRepoIds.filter((id) => id !== repoId)))
              : {}),
          }));
          void useSessionStore.getState().loadTagDefinitions(nodeKey);
        }
        return removed;
      } catch (err) {
        if (epoch !== start) throw err;
        if (isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    createProject: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const project = await bridge.createProject(req);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => ({
          projectsById: { ...bucket.projectsById, [project.projectId]: project },
        }));
        return project;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        throw err;
      }
    },

    listProjects: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const result = await bridge.listProjects(req);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => {
          const next = { ...bucket.projectsById };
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

    loadProject: async (projectId, stillCurrent = () => true, targetNodeId) => {
      if (!projectId) return null;
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      if (get().unsupportedByNode[nodeKey]) return null;
      const reqKey = `${nodeKey}::${projectId}`;
      const token = Symbol(reqKey);
      projectRequests.set(reqKey, token);
      commitBucketPatch(nodeKey, (bucket) => ({
        loadingProjectIds: { ...bucket.loadingProjectIds, [projectId]: true },
      }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const project = await bridge.getProject(projectId);
        if (projectRequests.get(reqKey) !== token) return null;
        if (!stillCurrent() || project.projectId !== projectId) throw new Error('项目响应不匹配');
        projectRequests.delete(reqKey);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => {
          const nextLoading = { ...bucket.loadingProjectIds };
          delete nextLoading[projectId];
          return {
            projectsById: { ...bucket.projectsById, [project.projectId]: project },
            loadingProjectIds: nextLoading,
          };
        });
        syncProjectSummaryToSessionStore(project);
        if (nodeKey === get().activeNodeId) {
          syncWorkspaceForActiveSession(false);
        }
        return project;
      } catch (err) {
        if (projectRequests.get(reqKey) !== token) return null;
        projectRequests.delete(reqKey);
        if (stillCurrent() && isProjectServiceUnimplemented(err)) {
          markNodeUnsupported(nodeKey);
        }
        commitBucketPatch(nodeKey, (bucket) => {
          const nextLoading = { ...bucket.loadingProjectIds };
          delete nextLoading[projectId];
          return { loadingProjectIds: nextLoading };
        });
        return stillCurrent()
          ? (nodeKey === get().activeNodeId
              ? get().projectsById[projectId]
              : get().byNode[nodeKey]?.projectsById[projectId]) ?? null
          : null;
      }
    },

    deleteProject: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const deleted = await bridge.deleteProject(req);
        markNodeSupported(nodeKey);
        if (deleted) {
          commitBucketPatch(nodeKey, (bucket) => {
            const next = { ...bucket.projectsById };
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

    attachMount: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const res = await bridge.attachProjectMount(req);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => {
          const nextActiveMap = { ...bucket.activeMountIdBySession };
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
            projectsById: { ...bucket.projectsById, [res.project.projectId]: res.project },
            activeMountIdBySession: nextActiveMap,
          };
        });
        syncProjectSummaryToSessionStore(res.project);
        if (nodeKey === get().activeNodeId) syncWorkspaceForActiveSession(true);
        return res;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    detachMount: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const project = await bridge.detachProjectMount(req);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => ({
          projectsById: { ...bucket.projectsById, [project.projectId]: project },
        }));
        syncProjectSummaryToSessionStore(project);
        if (nodeKey === get().activeNodeId) syncWorkspaceForActiveSession(true);
        return project;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    switchWorktree: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      commitBucketPatch(nodeKey, () => ({ lastError: null }));
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
        const res = await bridge.switchMountWorktree(req);
        markNodeSupported(nodeKey);
        commitBucketPatch(nodeKey, (bucket) => ({
          projectsById: { ...bucket.projectsById, [res.project.projectId]: res.project },
        }));
        syncProjectSummaryToSessionStore(res.project);
        if (nodeKey === get().activeNodeId) syncWorkspaceForActiveSession(true);
        return res;
      } catch (err) {
        if (isProjectServiceUnimplemented(err)) markNodeUnsupported(nodeKey);
        const message = err instanceof Error ? err.message : String(err);
        commitBucketPatch(nodeKey, () => ({ lastError: message }));
        throw err;
      }
    },

    translateProjectPaths: async (req, targetNodeId) => {
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      try {
        const bridge = requireProjectBridge(() => markNodeUnsupported(nodeKey), nodeKey);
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

    setActiveDraftMountId: (nodeId, mountId) => {
      const cleanNode = nodeId.trim() || resolveCurrentNodeKey();
      set((prev) => {
        const next = { ...prev.activeDraftMountIdByNode };
        if (mountId && mountId.trim()) {
          next[cleanNode] = mountId.trim();
        } else {
          delete next[cleanNode];
        }
        return { activeDraftMountIdByNode: next };
      });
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

    syncSessionProjectDisplayName: (projectId, sessionId, displayName) => {
      const pid = (projectId ?? '').trim();
      const sid = (sessionId ?? '').trim();
      const nextName = (displayName ?? '').trim();
      if (!pid || !sid || !nextName) return;

      const cached = get().projectsById[pid];
      if (!cached || cached.displayName.trim() === nextName) return;

      // 独占校验：若当前状态树中存在其他会话共享同一虚拟项目（如 Fork 分叉或旧版单仓项目），绝不覆写共享项目名。
      const sessionState = useSessionStore.getState();
      const checkSharedPeer = (item: SessionSummary__Output | null | undefined): boolean =>
        Boolean(item && item.projectId === pid && item.sessionId !== sid);
      if (
        checkSharedPeer(sessionState.view.session) ||
        sessionState.sessions.some((item) => checkSharedPeer(item)) ||
        Object.values(sessionState.subSessionsByParentId).some((list) =>
          list.some((item) => checkSharedPeer(item)),
        )
      ) {
        return;
      }

      set((prev) => {
        const latest = prev.projectsById[pid];
        if (!latest || latest.displayName.trim() === nextName) return prev;
        return {
          projectsById: {
            ...prev.projectsById,
            [pid]: {
              ...latest,
              displayName: nextName,
            },
          },
        };
      });
    },

    applyTopologyNotice: async (notice, targetNodeId) => {
      const { projectId, action, mountId, activeTargetPath, activeWorktreeBranch, layoutMode } =
        notice;
      if (!projectId) return;
      const nodeKey = (targetNodeId ?? '').trim() || resolveCurrentNodeKey();
      const refreshKey = `${nodeKey}::${projectId}`;

      if (action === 'deleted') {
        commitBucketPatch(nodeKey, (bucket) => {
          const next = { ...bucket.projectsById };
          delete next[projectId];
          return { projectsById: next };
        });
        await useSessionStore.getState().refreshSessions('', '', nodeKey);
        if (nodeKey === get().activeNodeId) syncWorkspaceForActiveSession(true);
        return;
      }

      if (action === 'renamed') {
        const pending = topologyRefreshes.get(refreshKey);
        if (pending) return pending;
        const start = epoch;
        const refresh = Promise.resolve()
          .then(async () => {
            if (epoch !== start) return;
            await get().loadProject(projectId, () => true, nodeKey);
          })
          .finally(() => {
            if (epoch === start) topologyRefreshes.delete(refreshKey);
          });
        topologyRefreshes.set(refreshKey, refresh);
        return refresh;
      }

      const cached =
        nodeKey === get().activeNodeId
          ? get().projectsById[projectId]
          : get().byNode[nodeKey]?.projectsById[projectId];
      if (cached && mountId) {
        const noticeIsWorktree = (notice as { isWorktree?: boolean }).isWorktree;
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
              isWorktree: typeof noticeIsWorktree === 'boolean' ? noticeIsWorktree : mount.isWorktree,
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
        commitBucketPatch(nodeKey, (bucket) => ({
          projectsById: { ...bucket.projectsById, [projectId]: patchedProject },
        }));
      }

      const pending = topologyRefreshes.get(refreshKey);
      if (pending) return pending;
      const start = epoch;
      const refresh = Promise.resolve().then(async () => {
        if (epoch !== start) return;
        await get().loadProject(projectId, () => true, nodeKey);
        if (epoch !== start) return;
        await useSessionStore.getState().refreshSessions('', '', nodeKey);
        if (epoch === start && nodeKey === get().activeNodeId) syncWorkspaceForActiveSession(true);
      }).finally(() => {
        if (epoch === start) topologyRefreshes.delete(refreshKey);
      });
      topologyRefreshes.set(refreshKey, refresh);
      return refresh;
    },

    handleNotice: (frame) => {
      const nodeKey = (frame.nodeId ?? '').trim() || resolveCurrentNodeKey();
      if (frame.payload === 'repoDescription' && frame.repoDescription?.repoId) {
        const { repoId, updated } = frame.repoDescription;
        const descKey = `${nodeKey}::${repoId}`;
        const revision = pendingDescriptions.get(descKey) ?? pendingDescriptions.get(repoId);
        pendingDescriptions.delete(descKey);
        pendingDescriptions.delete(repoId);
        if (registryRequestByNode.has(nodeKey)) {
          loadReposGenByNode.set(nodeKey, (loadReposGenByNode.get(nodeKey) ?? 0) + 1);
          registryRequestByNode.delete(nodeKey);
        }
        void get().loadRegisteredRepos('', nodeKey).then((repos) => {
          if (updated || !revision || nodeKey !== resolveCurrentNodeKey()) return;
          const current = repos.find((repo) => repo.repoId === repoId);
          if (!current || current.description || current.revision !== revision) return;
          useUiStore.getState().pushToast('项目已添加，描述未生成。可在项目库中手动填写。');
        });
        return;
      }
      if (frame.payload === 'projectTopologyChanged' && frame.projectTopologyChanged) {
        void get().applyTopologyNotice(frame.projectTopologyChanged, nodeKey);
      } else if (
        frame.payload === 'sessionChanged' &&
        frame.sessionChanged &&
        (frame.sessionChanged.action === 'tag_definition_upserted' ||
          frame.sessionChanged.action === 'tag_definition_deleted' ||
          frame.sessionChanged.action === 'tag_definitions_changed')
      ) {
        if (tagNoticeReposTimer) clearTimeout(tagNoticeReposTimer);
        tagNoticeReposTimer = setTimeout(() => {
          tagNoticeReposTimer = null;
          if (registryRequestByNode.has(nodeKey)) {
            loadReposGenByNode.set(nodeKey, (loadReposGenByNode.get(nodeKey) ?? 0) + 1);
            registryRequestByNode.delete(nodeKey);
          }
          void get().loadRegisteredRepos('', nodeKey);
        }, 180);
      } else if (
        frame.payload === 'sessionChanged' &&
        frame.sessionChanged &&
        (frame.sessionChanged.action === 'updated' ||
          frame.sessionChanged.action === 'metadata_updated')
      ) {
        const sid = (frame.sessionChanged.sessionId || '').trim();
        const nextTitle = (frame.sessionChanged.title || '').trim();
        if (sid && nextTitle) {
          const sessionState = useSessionStore.getState();
          let matchedProjectId =
            sessionState.view.session?.sessionId === sid
              ? sessionState.view.session.projectId
              : sessionState.sessions.find((item) => item.sessionId === sid)?.projectId;
          if (!matchedProjectId) {
            for (const list of Object.values(sessionState.subSessionsByParentId)) {
              const child = list.find((item) => item.sessionId === sid);
              if (child?.projectId) {
                matchedProjectId = child.projectId;
                break;
              }
            }
          }
          if (matchedProjectId) {
            get().syncSessionProjectDisplayName(matchedProjectId, sid, nextTitle);
          }
        }
      } else if (
        frame.payload === 'subSessionChanged' &&
        frame.subSessionChanged?.action === 'scope_expanded'
      ) {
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
          void get().loadProject(pid, () => true, nodeKey);
        }
      }
    },

    reset: () => {
      pendingDescriptions.clear();
      if (tagNoticeReposTimer) {
        clearTimeout(tagNoticeReposTimer);
        tagNoticeReposTimer = null;
      }
      ++epoch;
      loadReposGenByNode.clear();
      registryRequestByNode.clear();
      projectRequests.clear();
      topologyRefreshes.clear();
      set({
        activeNodeId: resolveCurrentNodeKey(),
        byNode: {},
        ...projectBucketFields(createEmptyProjectBucket()),
        activeDraftMountIdByNode: {},
        unsupportedByNode: {},
        mountPopoverRequestId: 0,
      });
    },
  };
});

/**
 * 统一解析当前右侧栏上下文的有效挂载列表与聚焦挂载（自动兼容会话挂载与欢迎态草稿多仓，`design/0102`）。
 */
export function useEffectiveMounts(): {
  readonly isDraft: boolean;
  readonly nodeId: string;
  readonly sessionId: string | null;
  readonly mounts: readonly ProjectMount__Output[];
  readonly activeMount: ProjectMount__Output | null;
  readonly setActiveMountId: (mountId: string | null) => void;
} {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const viewSession = useSessionStore((s) => s.view.session);
  const sessions = useSessionStore((s) => s.sessions);
  const isWelcomeMode = useUiStore((s) => s.rightSideContextKind === 'welcome') && !activeSessionId;
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const projectsById = useProjectStore((s) => s.projectsById);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const activeDraftMountIdByNode = useProjectStore((s) => s.activeDraftMountIdByNode);
  const setActiveMountForSession = useProjectStore((s) => s.setActiveMountForSession);
  const setActiveDraftMountId = useProjectStore((s) => s.setActiveDraftMountId);

  const nodeId = focusedNodeId || activeNodeId || 'default-node';
  const effectiveSessionId = isWelcomeMode
    ? null
    : (activeSessionId ?? '').trim() || (viewSession?.sessionId ?? '').trim() || null;
  const activeSession = React.useMemo(
    () =>
      effectiveSessionId
        ? viewSession?.sessionId === effectiveSessionId
          ? viewSession
          : sessions.find((s) => s.sessionId === effectiveSessionId) ?? null
        : null,
    [effectiveSessionId, viewSession, sessions],
  );

  const mounts = React.useMemo(() => {
    if (!isWelcomeMode) {
      return resolveSessionMounts(activeSession, projectsById);
    }
    return buildDraftProjectMounts(draftRepoIds, registeredRepos);
  }, [isWelcomeMode, activeSession, projectsById, draftRepoIds, registeredRepos]);

  const activeMount = React.useMemo(() => {
    if (mounts.length === 0) return null;
    const preferredId = effectiveSessionId
      ? activeMountIdBySession[effectiveSessionId]
      : activeDraftMountIdByNode[nodeId];
    if (preferredId) {
      const matched = mounts.find((m) => m.mountId === preferredId);
      if (matched) return matched;
    }
    return mounts.find((m) => m.status === 'active') ?? mounts[0] ?? null;
  }, [mounts, effectiveSessionId, activeMountIdBySession, activeDraftMountIdByNode, nodeId]);

  const setActiveMountId = React.useCallback(
    (mountId: string | null) => {
      if (effectiveSessionId) {
        setActiveMountForSession(effectiveSessionId, mountId);
      } else {
        setActiveDraftMountId(nodeId, mountId);
      }
    },
    [effectiveSessionId, nodeId, setActiveMountForSession, setActiveDraftMountId],
  );

  return {
    isDraft: isWelcomeMode,
    nodeId,
    sessionId: effectiveSessionId,
    mounts,
    activeMount,
    setActiveMountId,
  };
}

// 多节点池下聚焦切换仅做投影，保留全部已连节点分桶；旧版单节点模式下维持切节点清空语义。
useConnectionStore.subscribe((next, prev) => {
  const before = prev.focusedNodeId || prev.activeNodeId || prev.connection.endpointAddress || 'default';
  const after = next.focusedNodeId || next.activeNodeId || next.connection.endpointAddress || 'default';
  if (before === after) return;
  if (next.devices.length > 0 || prev.devices.length > 0) {
    useProjectStore.getState().projectNode(after);
  } else {
    useProjectStore.getState().reset();
  }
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
    const projectionDirs = projectProjectionDirs(session, project);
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

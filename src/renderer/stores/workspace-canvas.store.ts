/**
 * `[Renderer]` 项目管理画板（`/nodes/$nodeId/projects`）多设备聚合状态库（`design/0072`、`design/0085`）。
 *
 * @remarks
 * 本模块维护按 `nodeId` 隔离分桶的多仓库 Git 状态快照、Worktree 目录列表、工作区×项目聚焦目录选择，
 * 以及面向旧版守护进程的本地置顶/备注兜底元数据：
 * - `repoGitByPath` 与 `repoWorktreesByPath` 使用 `${nodeId}::${path}` 复合键（经 {@link makeCanvasRepoKey} 构造），
 *   彻底避免两台设备存在相同物理路径（如 `/workspace/app`）时相互覆写；
 * - 同时为当前聚焦节点维护向后兼容的裸路径读取兜底，确保既有单节点视图与存量单测零回归；
 * - 全部 Git / Worktree RPC 严格通过 `getVerdorClient().forNode(targetNodeId)` 定向路由；
 * - 多设备断连清理完全由 `Providers.tsx` 通过 {@link WorkspaceCanvasStoreState.resetNode} 精准驱动，
 *   绝不在模块顶层挂载切节点全量清空订阅。
 */

import { create } from 'zustand';
import type {
  GetGitStatusResponse__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { sanitizeWorkspaceRpcRoot } from './workspace/helpers';

// ==============================
// 导出常量与状态类型契约
// ==============================

/** 旧版 Daemon 本地元数据兜底的 `localStorage` 持久化键名。 */
export const WORKSPACE_CANVAS_LOCAL_META_STORAGE_KEY =
  'verdor.workspaceCanvas.localMeta.v1';

/** 单个仓库 Git 与 Worktree 快照的软缓存有效时长（毫秒）。 */
export const WORKSPACE_CANVAS_GIT_TTL_MS = 15_000;

/** 批量刷新多仓库路径时的最大并发度上限。 */
export const WORKSPACE_CANVAS_MAX_CONCURRENCY = 4;

/** 单个物理目录的 Git 状态缓存快照。 */
export interface RepoGitSnapshot {
  readonly status: GetGitStatusResponse__Output | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly fetchedAt: number;
}

/** 单个仓库根路径的 Worktree 目录列表缓存快照。 */
export interface RepoWorktreesSnapshot {
  readonly items: WorktreeInfo__Output[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly fetchedAt: number;
}

/** 供旧版守护进程兜底的工作区本地备注与置顶元数据。 */
export interface LocalWorkspaceMeta {
  readonly description?: string;
  readonly pinned?: boolean;
}

/** 单节点项目管理画板运行态隔离分桶。 */
export interface PerNodeWorkspaceCanvasBucket {
  readonly repoGitByPath: Record<string, RepoGitSnapshot>;
  readonly repoWorktreesByPath: Record<string, RepoWorktreesSnapshot>;
  readonly selectedWorkdirByKey: Record<string, string>;
}

/**
 * 构造跨设备隔离的仓库缓存复合键（`${nodeId}::${path}`）。
 */
export function makeCanvasRepoKey(nodeId: string, repoPath: string): string {
  const cleanNode = (nodeId || '').trim() || 'default';
  const safePath = sanitizeWorkspaceRpcRoot(repoPath) || repoPath.trim();
  return `${cleanNode}::${safePath}`;
}

/**
 * 构造工作区×项目聚焦目录映射键（`${workspaceId}::${repoId}`，传入 `nodeId` 时附加节点前缀）。
 */
export function buildWorkdirSelectionKey(
  workspaceId: string,
  repoId: string,
  nodeId?: string,
): string {
  const cleanNode = (nodeId ?? '').trim();
  return cleanNode ? `${cleanNode}::${workspaceId}::${repoId}` : `${workspaceId}::${repoId}`;
}

/**
 * 读取指定节点与路径的 Git 快照（优先查 `${nodeId}::${path}` 复合键；兼容纯裸键旧结构或当前聚焦节点裸键兜底）。
 */
export function lookupCanvasRepoGit(
  repoGitByPath: Readonly<Record<string, RepoGitSnapshot>>,
  nodeId: string | null | undefined,
  repoPath: string,
): RepoGitSnapshot | undefined {
  const safePath = sanitizeWorkspaceRpcRoot(repoPath) || repoPath.trim();
  if (!safePath) return undefined;
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode) {
    const composite = repoGitByPath[makeCanvasRepoKey(cleanNode, safePath)];
    if (composite !== undefined) return composite;
  }
  const hasAnyComposite = Object.keys(repoGitByPath).some((k) => k.includes('::'));
  if (!hasAnyComposite || !cleanNode || cleanNode === resolveActiveNodeKey()) {
    return repoGitByPath[safePath];
  }
  return undefined;
}

/**
 * 读取指定节点与主仓路径的 Worktree 列表快照（优先查 `${nodeId}::${path}` 复合键；兼容裸键兜底）。
 */
export function lookupCanvasRepoWorktrees(
  repoWorktreesByPath: Readonly<Record<string, RepoWorktreesSnapshot>>,
  nodeId: string | null | undefined,
  repoPath: string,
): RepoWorktreesSnapshot | undefined {
  const safePath = sanitizeWorkspaceRpcRoot(repoPath) || repoPath.trim();
  if (!safePath) return undefined;
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode) {
    const composite = repoWorktreesByPath[makeCanvasRepoKey(cleanNode, safePath)];
    if (composite !== undefined) return composite;
  }
  const hasAnyComposite = Object.keys(repoWorktreesByPath).some((k) => k.includes('::'));
  if (!hasAnyComposite || !cleanNode || cleanNode === resolveActiveNodeKey()) {
    return repoWorktreesByPath[safePath];
  }
  return undefined;
}

/**
 * 读取指定工作区×项目的聚焦工作目录路径（优先节点复合键，回退无前缀兼容键）。
 */
export function lookupSelectedWorkdir(
  selectedWorkdirByKey: Readonly<Record<string, string>>,
  workspaceId: string,
  repoId: string,
  nodeId?: string | null,
): string | undefined {
  const cleanNode = (nodeId ?? '').trim();
  if (cleanNode) {
    const scoped = selectedWorkdirByKey[buildWorkdirSelectionKey(workspaceId, repoId, cleanNode)];
    if (scoped !== undefined) return scoped;
  }
  const hasScopedKeys = Object.keys(selectedWorkdirByKey).some((k) => k.split('::').length >= 3);
  if (!hasScopedKeys || !cleanNode || cleanNode === resolveActiveNodeKey()) {
    return selectedWorkdirByKey[buildWorkdirSelectionKey(workspaceId, repoId)];
  }
  return undefined;
}

/** 单节点「项目」板块上次停留的一级视图记忆。 */
export interface LastProjectsViewMemory {
  readonly view: 'library' | 'tags' | 'workspace';
  readonly workspaceId?: string;
}

/**
 * 项目管理画板聚合 Store 状态与动作契约（{@link useWorkspaceCanvasStore}）。
 */
export interface WorkspaceCanvasStoreState {
  /** 按 `nodeId` 严格隔离的 Git、Worktree 与工作目录聚焦分桶。 */
  byNode: Record<string, PerNodeWorkspaceCanvasBucket>;
  /** 按 `${nodeId}::${path}` 索引的全设备 Git 状态快照表（兼含当前聚焦节点裸路径回退映射）。 */
  repoGitByPath: Record<string, RepoGitSnapshot>;
  /** 按 `${nodeId}::${path}` 索引的全设备 Worktree 列表快照表（兼含当前聚焦节点裸路径回退映射）。 */
  repoWorktreesByPath: Record<string, RepoWorktreesSnapshot>;
  /** 按 `${nodeId}::${workspaceId}::${repoId}`（及兼容 `${workspaceId}::${repoId}`）索引的当前聚焦目录路径。 */
  selectedWorkdirByKey: Record<string, string>;
  /** 按 `nodeId` → `workspaceId` 分桶持久化的旧版 Daemon 本地元数据兜底表。 */
  localMetaByNode: Record<string, Record<string, LocalWorkspaceMeta>>;
  /** 按 `nodeId` 隔离记录「项目」板块最近一次停留的视图（全部项目 / 某工作区）。 */
  lastViewByNode: Record<string, LastProjectsViewMemory>;

  /**
   * 按并发上限 `4` 与软缓存 TTL `15_000ms` 批量刷新指定节点下多个物理目录的 Git 状态与 Worktree 列表。
   */
  refreshRepoPaths: (
    paths: readonly string[],
    options?: { readonly force?: boolean; readonly nodeId?: string },
  ) => Promise<void>;

  /**
   * 切换指定工作区下某个项目的当前聚焦工作目录，并立即定向刷新该节点对应目录的 Git 状态。
   */
  setSelectedWorkdir: (
    workspaceId: string,
    repoId: string,
    dirPath: string,
    nodeId?: string,
  ) => void;

  /**
   * 基于主仓路径在目标节点上创建新的 Git Worktree，并在成功后自动刷新关联目录列表与 Git 快照。
   */
  createWorktreeForRepo: (
    originRootPath: string,
    branch: string,
    baseRef?: string,
    nodeId?: string,
  ) => Promise<WorktreeInfo__Output>;

  /**
   * 写入或局部更新指定节点下工作区的本地兜底备注/置顶状态，并同步持久化至 `localStorage`。
   */
  setLocalWorkspaceMeta: (
    nodeId: string,
    workspaceId: string,
    patch: LocalWorkspaceMeta,
  ) => void;

  /**
   * 清除指定节点下工作区的本地兜底元数据，并同步更新 `localStorage`。
   */
  clearLocalWorkspaceMeta: (nodeId: string, workspaceId: string) => void;

  /**
   * 记忆指定节点在「项目」板块中最近停留的一级视图（全部项目或某虚拟工作区）。
   */
  setLastProjectsView: (nodeId: string, memory: LastProjectsViewMemory) => void;

  /**
   * 单节点断连时精准清理归属 `nodeId` 的全部运行态缓存（保留其他在线设备快照）。
   */
  resetNode: (nodeId: string) => void;

  /**
   * 重置全部节点的运行态 Git/Worktree 与目录聚焦缓存并递增代次（保留跨节点本地兜底表）。
   */
  reset: () => void;
}

// ==============================
// 私有代次守卫、投影重建与持久化辅助
// ==============================

let globalGeneration = 0;
const nodeGenerationByNode = new Map<string, number>();

function getNodeGen(nodeId: string): number {
  return nodeGenerationByNode.get(nodeId) ?? 0;
}

function bumpNodeGen(nodeId: string): void {
  nodeGenerationByNode.set(nodeId, getNodeGen(nodeId) + 1);
}

function resolveActiveNodeKey(): string {
  const { focusedNodeId, activeNodeId, connection } = useConnectionStore.getState();
  return (
    focusedNodeId ||
    activeNodeId ||
    connection.handshake?.daemonId ||
    connection.endpointAddress ||
    (connection.status === 'connected' ? 'default' : '') ||
    'default'
  );
}

function resolveScopedClient(nodeId: string) {
  const base = getVerdorClient();
  const clean = nodeId.trim();
  if (clean && clean !== 'default' && typeof base.forNode === 'function') {
    return base.forNode(clean);
  }
  return base;
}

function createEmptyBucket(): PerNodeWorkspaceCanvasBucket {
  return {
    repoGitByPath: {},
    repoWorktreesByPath: {},
    selectedWorkdirByKey: {},
  };
}

function rebuildProjections(
  byNode: Readonly<Record<string, PerNodeWorkspaceCanvasBucket>>,
  focusedNodeKey: string,
): {
  readonly repoGitByPath: Record<string, RepoGitSnapshot>;
  readonly repoWorktreesByPath: Record<string, RepoWorktreesSnapshot>;
  readonly selectedWorkdirByKey: Record<string, string>;
} {
  const repoGitByPath: Record<string, RepoGitSnapshot> = {};
  const repoWorktreesByPath: Record<string, RepoWorktreesSnapshot> = {};
  const selectedWorkdirByKey: Record<string, string> = {};

  for (const [nid, bucket] of Object.entries(byNode)) {
    for (const [path, snap] of Object.entries(bucket.repoGitByPath)) {
      repoGitByPath[makeCanvasRepoKey(nid, path)] = snap;
    }
    for (const [path, snap] of Object.entries(bucket.repoWorktreesByPath)) {
      repoWorktreesByPath[makeCanvasRepoKey(nid, path)] = snap;
    }
    for (const [wsKey, dirPath] of Object.entries(bucket.selectedWorkdirByKey)) {
      selectedWorkdirByKey[`${nid}::${wsKey}`] = dirPath;
    }
  }

  // 为当前聚焦节点写入向后兼容的裸路径别名（仅聚焦节点，绝不跨设备污染）
  const focusedBucket = byNode[focusedNodeKey];
  if (focusedBucket) {
    for (const [path, snap] of Object.entries(focusedBucket.repoGitByPath)) {
      repoGitByPath[path] = snap;
    }
    for (const [path, snap] of Object.entries(focusedBucket.repoWorktreesByPath)) {
      repoWorktreesByPath[path] = snap;
    }
    for (const [wsKey, dirPath] of Object.entries(focusedBucket.selectedWorkdirByKey)) {
      selectedWorkdirByKey[wsKey] = dirPath;
    }
  }

  return { repoGitByPath, repoWorktreesByPath, selectedWorkdirByKey };
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function readLocalMetaStorage(): Record<string, Record<string, LocalWorkspaceMeta>> {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(WORKSPACE_CANVAS_LOCAL_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const sanitized: Record<string, Record<string, LocalWorkspaceMeta>> = {};
    for (const [nodeId, nodeEntry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!nodeId || !nodeEntry || typeof nodeEntry !== 'object' || Array.isArray(nodeEntry)) {
        continue;
      }
      const wsMap: Record<string, LocalWorkspaceMeta> = {};
      for (const [wsId, metaRaw] of Object.entries(nodeEntry as Record<string, unknown>)) {
        if (!wsId || !metaRaw || typeof metaRaw !== 'object' || Array.isArray(metaRaw)) {
          continue;
        }
        const rec = metaRaw as Record<string, unknown>;
        const entry: LocalWorkspaceMeta = {
          ...(typeof rec.description === 'string' ? { description: rec.description } : {}),
          ...(typeof rec.pinned === 'boolean' ? { pinned: rec.pinned } : {}),
        };
        if (entry.description !== undefined || entry.pinned !== undefined) {
          wsMap[wsId] = entry;
        }
      }
      if (Object.keys(wsMap).length > 0) {
        sanitized[nodeId] = wsMap;
      }
    }
    return sanitized;
  } catch {
    return {};
  }
}

function writeLocalMetaStorage(
  data: Record<string, Record<string, LocalWorkspaceMeta>>,
): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    if (Object.keys(data).length === 0) {
      window.localStorage.removeItem(WORKSPACE_CANVAS_LOCAL_META_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        WORKSPACE_CANVAS_LOCAL_META_STORAGE_KEY,
        JSON.stringify(data),
      );
    }
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

// ==============================
// 导出 Store 实例
// ==============================

/**
 * `[Renderer]` 项目管理画板多设备聚合状态库。
 */
export const useWorkspaceCanvasStore = create<WorkspaceCanvasStoreState>((set, get) => ({
  byNode: {},
  repoGitByPath: {},
  repoWorktreesByPath: {},
  selectedWorkdirByKey: {},
  localMetaByNode: readLocalMetaStorage(),
  lastViewByNode: {},

  refreshRepoPaths: async (paths, options) => {
    const force = Boolean(options?.force);
    const explicitNode = (options?.nodeId ?? '').trim();
    const targetNodeId = explicitNode || resolveActiveNodeKey();
    const gEpoch = globalGeneration;
    const nEpoch = getNodeGen(targetNodeId);

    const isStale = () => {
      if (gEpoch !== globalGeneration || nEpoch !== getNodeGen(targetNodeId)) {
        return true;
      }
      // 未显式指定节点（单节点隐式调用）且活跃焦点已切至其他节点时，丢弃旧焦点过期回包
      if (!explicitNode && resolveActiveNodeKey() !== targetNodeId) {
        return true;
      }
      return false;
    };

    const now = Date.now();
    const uniquePaths: string[] = [];
    const seen = new Set<string>();
    const nodeBucket = get().byNode[targetNodeId];

    for (const rawPath of paths) {
      const safePath = sanitizeWorkspaceRpcRoot(rawPath);
      if (!safePath || seen.has(safePath)) continue;
      seen.add(safePath);

      if (!force) {
        const gitEntry = nodeBucket?.repoGitByPath[safePath];
        const wtEntry = nodeBucket?.repoWorktreesByPath[safePath];
        const gitFresh =
          Boolean(gitEntry) &&
          !gitEntry.loading &&
          gitEntry.fetchedAt > 0 &&
          now - gitEntry.fetchedAt < WORKSPACE_CANVAS_GIT_TTL_MS;
        const wtFresh =
          Boolean(wtEntry) &&
          !wtEntry.loading &&
          wtEntry.fetchedAt > 0 &&
          now - wtEntry.fetchedAt < WORKSPACE_CANVAS_GIT_TTL_MS;
        const alreadyLoading = Boolean(gitEntry?.loading && wtEntry?.loading);
        if ((gitFresh && wtFresh) || alreadyLoading) {
          continue;
        }
      }
      uniquePaths.push(safePath);
    }

    if (uniquePaths.length === 0 || isStale()) {
      return;
    }

    // 批量置位 loading，同时保留旧快照供 SWR 平滑展示
    set((prev) => {
      const prevBucket = prev.byNode[targetNodeId] ?? createEmptyBucket();
      const nextGit = { ...prevBucket.repoGitByPath };
      const nextWorktrees = { ...prevBucket.repoWorktreesByPath };
      for (const p of uniquePaths) {
        const prevGit = nextGit[p];
        nextGit[p] = {
          status: prevGit?.status ?? null,
          loading: true,
          error: null,
          fetchedAt: prevGit?.fetchedAt ?? 0,
        };
        const prevWt = nextWorktrees[p];
        nextWorktrees[p] = {
          items: prevWt?.items ?? [],
          loading: true,
          error: null,
          fetchedAt: prevWt?.fetchedAt ?? 0,
        };
      }
      const nextByNode = {
        ...prev.byNode,
        [targetNodeId]: {
          ...prevBucket,
          repoGitByPath: nextGit,
          repoWorktreesByPath: nextWorktrees,
        },
      };
      return {
        byNode: nextByNode,
        ...rebuildProjections(nextByNode, resolveActiveNodeKey()),
      };
    });

    const client = resolveScopedClient(targetNodeId);
    let cursor = 0;

    const worker = async () => {
      while (cursor < uniquePaths.length) {
        if (isStale()) {
          // 焦点已切离隐式节点时重投影裸路径视图，避免新焦点读取旧节点裸路径缓存
          if (!explicitNode && resolveActiveNodeKey() !== targetNodeId) {
            set((prev) => ({
              ...rebuildProjections(prev.byNode, resolveActiveNodeKey()),
            }));
          }
          return;
        }
        const idx = cursor++;
        const targetPath = uniquePaths[idx];
        if (!targetPath) return;

        const [gitRes, wtRes] = await Promise.allSettled([
          client.getGitStatus(targetPath),
          typeof client.listWorktrees === 'function'
            ? client.listWorktrees(targetPath)
            : Promise.resolve<WorktreeInfo__Output[]>([]),
        ]);

        if (isStale()) {
          if (!explicitNode && resolveActiveNodeKey() !== targetNodeId) {
            set((prev) => ({
              ...rebuildProjections(prev.byNode, resolveActiveNodeKey()),
            }));
          }
          return;
        }
        const completedAt = Date.now();

        set((prev) => {
          const prevBucket = prev.byNode[targetNodeId] ?? createEmptyBucket();
          const prevGit = prevBucket.repoGitByPath[targetPath];
          const prevWt = prevBucket.repoWorktreesByPath[targetPath];

          const nextGitSnapshot: RepoGitSnapshot =
            gitRes.status === 'fulfilled'
              ? {
                  status: gitRes.value,
                  loading: false,
                  error: null,
                  fetchedAt: completedAt,
                }
              : {
                  status: prevGit?.status ?? null,
                  loading: false,
                  error: errorMessageOf(gitRes.reason),
                  fetchedAt: completedAt,
                };

          const nextWtSnapshot: RepoWorktreesSnapshot =
            wtRes.status === 'fulfilled'
              ? {
                  items: Array.isArray(wtRes.value) ? wtRes.value : [],
                  loading: false,
                  error: null,
                  fetchedAt: completedAt,
                }
              : {
                  items: prevWt?.items ?? [],
                  loading: false,
                  error: errorMessageOf(wtRes.reason),
                  fetchedAt: completedAt,
                };

          const nextByNode = {
            ...prev.byNode,
            [targetNodeId]: {
              ...prevBucket,
              repoGitByPath: {
                ...prevBucket.repoGitByPath,
                [targetPath]: nextGitSnapshot,
              },
              repoWorktreesByPath: {
                ...prevBucket.repoWorktreesByPath,
                [targetPath]: nextWtSnapshot,
              },
            },
          };

          return {
            byNode: nextByNode,
            ...rebuildProjections(nextByNode, resolveActiveNodeKey()),
          };
        });
      }
    };

    const workerCount = Math.min(WORKSPACE_CANVAS_MAX_CONCURRENCY, uniquePaths.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  },

  setSelectedWorkdir: (workspaceId, repoId, dirPath, nodeId) => {
    const targetNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
    const key = buildWorkdirSelectionKey(workspaceId, repoId);
    const trimmed = dirPath.trim();
    set((prev) => {
      const prevBucket = prev.byNode[targetNodeId] ?? createEmptyBucket();
      const nextByNode = {
        ...prev.byNode,
        [targetNodeId]: {
          ...prevBucket,
          selectedWorkdirByKey: {
            ...prevBucket.selectedWorkdirByKey,
            [key]: trimmed,
          },
        },
      };
      return {
        byNode: nextByNode,
        ...rebuildProjections(nextByNode, resolveActiveNodeKey()),
      };
    });
    const safePath = sanitizeWorkspaceRpcRoot(trimmed);
    if (safePath) {
      void get().refreshRepoPaths([safePath], { force: true, nodeId: targetNodeId });
    }
  },

  createWorktreeForRepo: async (originRootPath, branch, baseRef, nodeId) => {
    const safeRoot = sanitizeWorkspaceRpcRoot(originRootPath);
    const safeBranch = branch.trim();
    if (!safeRoot) {
      throw new Error('仓库路径无效，无法创建分支目录');
    }
    if (!safeBranch) {
      throw new Error('请填写分支名称');
    }

    const explicitNode = (nodeId ?? '').trim();
    const targetNodeId = explicitNode || resolveActiveNodeKey();
    const gEpoch = globalGeneration;
    const nEpoch = getNodeGen(targetNodeId);
    const client = resolveScopedClient(targetNodeId);
    if (typeof client.createWorktree !== 'function') {
      throw new Error('当前连接暂不支持创建分支目录');
    }
    const created = await client.createWorktree({
      workspaceRoot: safeRoot,
      branch: safeBranch,
      ...(baseRef && baseRef.trim() ? { baseRef: baseRef.trim() } : {}),
    });

    const stillValid =
      gEpoch === globalGeneration &&
      nEpoch === getNodeGen(targetNodeId) &&
      (Boolean(explicitNode) || resolveActiveNodeKey() === targetNodeId);

    if (stillValid) {
      const refreshTargets =
        created?.path && created.path !== safeRoot ? [safeRoot, created.path] : [safeRoot];
      await get().refreshRepoPaths(refreshTargets, { force: true, nodeId: targetNodeId });
    }
    return created;
  },

  setLocalWorkspaceMeta: (nodeId, workspaceId, patch) => {
    const safeNodeId = nodeId.trim();
    const safeWsId = workspaceId.trim();
    if (!safeNodeId || !safeWsId) return;

    set((prev) => {
      const prevNodeMap = prev.localMetaByNode[safeNodeId] ?? {};
      const prevEntry = prevNodeMap[safeWsId] ?? {};
      const nextEntry: LocalWorkspaceMeta = {
        ...prevEntry,
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      };
      const nextAll: Record<string, Record<string, LocalWorkspaceMeta>> = {
        ...prev.localMetaByNode,
        [safeNodeId]: {
          ...prevNodeMap,
          [safeWsId]: nextEntry,
        },
      };
      writeLocalMetaStorage(nextAll);
      return { localMetaByNode: nextAll };
    });
  },

  clearLocalWorkspaceMeta: (nodeId, workspaceId) => {
    const safeNodeId = nodeId.trim();
    const safeWsId = workspaceId.trim();
    if (!safeNodeId || !safeWsId) return;

    set((prev) => {
      const prevNodeMap = prev.localMetaByNode[safeNodeId];
      if (!prevNodeMap || !(safeWsId in prevNodeMap)) {
        return prev;
      }
      const nextNodeMap = { ...prevNodeMap };
      delete nextNodeMap[safeWsId];
      const nextAll = { ...prev.localMetaByNode };
      if (Object.keys(nextNodeMap).length === 0) {
        delete nextAll[safeNodeId];
      } else {
        nextAll[safeNodeId] = nextNodeMap;
      }
      writeLocalMetaStorage(nextAll);
      return { localMetaByNode: nextAll };
    });
  },

  setLastProjectsView: (nodeId, memory) => {
    const safeNodeId = nodeId.trim() || 'default';
    set((prev) => {
      const cur = prev.lastViewByNode[safeNodeId];
      if (cur && cur.view === memory.view && cur.workspaceId === memory.workspaceId) {
        return prev;
      }
      return {
        lastViewByNode: {
          ...prev.lastViewByNode,
          [safeNodeId]: memory,
        },
      };
    });
  },

  resetNode: (nodeId) => {
    const cleanId = nodeId.trim();
    if (!cleanId) return;
    bumpNodeGen(cleanId);
    set((prev) => {
      if (!(cleanId in prev.byNode)) {
        return prev;
      }
      const nextByNode = { ...prev.byNode };
      delete nextByNode[cleanId];
      const focused = resolveActiveNodeKey();
      const effectiveFocus = focused === cleanId ? '' : focused;
      return {
        byNode: nextByNode,
        ...rebuildProjections(nextByNode, effectiveFocus),
      };
    });
  },

  reset: () => {
    globalGeneration += 1;
    nodeGenerationByNode.clear();
    set({
      byNode: {},
      repoGitByPath: {},
      repoWorktreesByPath: {},
      selectedWorkdirByKey: {},
    });
  },
}));

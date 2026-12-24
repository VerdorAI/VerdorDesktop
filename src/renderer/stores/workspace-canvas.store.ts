/**
 * `[Renderer]` 项目管理画板（`/nodes/$nodeId/projects`）聚合状态库。
 *
 * @remarks
 * 本模块维护多仓库 Git 状态快照、Worktree 目录列表、每工作区×项目的聚焦目录选择，
 * 以及面向旧版守护进程的本地置顶/备注兜底元数据。所有异步拉取均以节点代次防串写，
 * 在节点切换或断连后自动丢弃过期回包。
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

/**
 * 构造工作区×项目聚焦目录映射键（`${workspaceId}::${repoId}`）。
 */
export function buildWorkdirSelectionKey(workspaceId: string, repoId: string): string {
  return `${workspaceId}::${repoId}`;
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
  /** 按物理路径索引的 Git 状态快照表。 */
  repoGitByPath: Record<string, RepoGitSnapshot>;
  /** 按仓库主路径索引的 Worktree 列表快照表。 */
  repoWorktreesByPath: Record<string, RepoWorktreesSnapshot>;
  /** 按 `${workspaceId}::${repoId}` 索引的当前聚焦目录路径（缺省回退主仓 `originRootPath`）。 */
  selectedWorkdirByKey: Record<string, string>;
  /** 按 `nodeId` → `workspaceId` 分桶持久化的旧版 Daemon 本地元数据兜底表。 */
  localMetaByNode: Record<string, Record<string, LocalWorkspaceMeta>>;
  /** 按 `nodeId` 隔离记录「项目」板块最近一次停留的视图（全部项目 / 某工作区）。 */
  lastViewByNode: Record<string, LastProjectsViewMemory>;

  /**
   * 按并发上限 `4` 与软缓存 TTL `15_000ms` 批量刷新多个物理目录的 Git 状态与 Worktree 列表。
   */
  refreshRepoPaths: (
    paths: readonly string[],
    options?: { readonly force?: boolean },
  ) => Promise<void>;

  /**
   * 切换指定工作区下某个项目的当前聚焦工作目录，并立即刷新该目录的 Git 状态。
   */
  setSelectedWorkdir: (workspaceId: string, repoId: string, dirPath: string) => void;

  /**
   * 基于主仓路径创建新的 Git Worktree，并在成功后自动刷新关联目录列表与 Git 快照。
   */
  createWorktreeForRepo: (
    originRootPath: string,
    branch: string,
    baseRef?: string,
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
   * 重置当前节点的运行态 Git/Worktree 与目录聚焦缓存并递增节点代次（保留跨节点本地兜底表）。
   */
  reset: () => void;
}

// ==============================
// 私有代次守卫与持久化辅助
// ==============================

let nodeGeneration = 0;

function resolveActiveNodeKey(): string {
  const { activeNodeId, connection } = useConnectionStore.getState();
  return (
    activeNodeId ||
    connection.handshake?.daemonId ||
    connection.endpointAddress ||
    (connection.status === 'connected' ? 'default' : '')
  );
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
 * `[Renderer]` 项目管理画板聚合状态库。
 */
export const useWorkspaceCanvasStore = create<WorkspaceCanvasStoreState>((set, get) => ({
  repoGitByPath: {},
  repoWorktreesByPath: {},
  selectedWorkdirByKey: {},
  localMetaByNode: readLocalMetaStorage(),
  lastViewByNode: {},

  refreshRepoPaths: async (paths, options) => {
    const force = Boolean(options?.force);
    const epoch = nodeGeneration;
    const expectedNodeKey = resolveActiveNodeKey();
    const isStale = () =>
      epoch !== nodeGeneration || resolveActiveNodeKey() !== expectedNodeKey;

    const now = Date.now();
    const uniquePaths: string[] = [];
    const seen = new Set<string>();
    const snapshot = get();

    for (const rawPath of paths) {
      const safePath = sanitizeWorkspaceRpcRoot(rawPath);
      if (!safePath || seen.has(safePath)) continue;
      seen.add(safePath);

      if (!force) {
        const gitEntry = snapshot.repoGitByPath[safePath];
        const wtEntry = snapshot.repoWorktreesByPath[safePath];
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
      const nextGit = { ...prev.repoGitByPath };
      const nextWorktrees = { ...prev.repoWorktreesByPath };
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
      return {
        repoGitByPath: nextGit,
        repoWorktreesByPath: nextWorktrees,
      };
    });

    const client = getVerdorClient();
    let cursor = 0;

    const worker = async () => {
      while (cursor < uniquePaths.length) {
        if (isStale()) return;
        const idx = cursor++;
        const targetPath = uniquePaths[idx];
        if (!targetPath) return;

        const [gitRes, wtRes] = await Promise.allSettled([
          client.getGitStatus(targetPath),
          typeof client.listWorktrees === 'function'
            ? client.listWorktrees(targetPath)
            : Promise.resolve<WorktreeInfo__Output[]>([]),
        ]);

        if (isStale()) return;
        const completedAt = Date.now();

        set((prev) => {
          const prevGit = prev.repoGitByPath[targetPath];
          const prevWt = prev.repoWorktreesByPath[targetPath];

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

          return {
            repoGitByPath: {
              ...prev.repoGitByPath,
              [targetPath]: nextGitSnapshot,
            },
            repoWorktreesByPath: {
              ...prev.repoWorktreesByPath,
              [targetPath]: nextWtSnapshot,
            },
          };
        });
      }
    };

    const workerCount = Math.min(WORKSPACE_CANVAS_MAX_CONCURRENCY, uniquePaths.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  },

  setSelectedWorkdir: (workspaceId, repoId, dirPath) => {
    const key = buildWorkdirSelectionKey(workspaceId, repoId);
    const trimmed = dirPath.trim();
    set((prev) => ({
      selectedWorkdirByKey: {
        ...prev.selectedWorkdirByKey,
        [key]: trimmed,
      },
    }));
    const safePath = sanitizeWorkspaceRpcRoot(trimmed);
    if (safePath) {
      void get().refreshRepoPaths([safePath], { force: true });
    }
  },

  createWorktreeForRepo: async (originRootPath, branch, baseRef) => {
    const safeRoot = sanitizeWorkspaceRpcRoot(originRootPath);
    const safeBranch = branch.trim();
    if (!safeRoot) {
      throw new Error('仓库路径无效，无法创建分支目录');
    }
    if (!safeBranch) {
      throw new Error('请填写分支名称');
    }

    const epoch = nodeGeneration;
    const expectedNodeKey = resolveActiveNodeKey();
    const client = getVerdorClient();
    const created = await client.createWorktree({
      workspaceRoot: safeRoot,
      branch: safeBranch,
      ...(baseRef && baseRef.trim() ? { baseRef: baseRef.trim() } : {}),
    });

    if (epoch === nodeGeneration && resolveActiveNodeKey() === expectedNodeKey) {
      const refreshTargets =
        created?.path && created.path !== safeRoot ? [safeRoot, created.path] : [safeRoot];
      await get().refreshRepoPaths(refreshTargets, { force: true });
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

  reset: () => {
    nodeGeneration += 1;
    set({
      repoGitByPath: {},
      repoWorktreesByPath: {},
      selectedWorkdirByKey: {},
    });
  },
}));

// 监听活跃节点切换，自动推进代次并清理上一节点的运行态快照，杜绝跨节点串读。
let lastTrackedNodeKey = resolveActiveNodeKey();
useConnectionStore.subscribe(() => {
  const nextKey = resolveActiveNodeKey();
  if (nextKey !== lastTrackedNodeKey) {
    lastTrackedNodeKey = nextKey;
    useWorkspaceCanvasStore.getState().reset();
  }
});

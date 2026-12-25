/**
 * `[Renderer]` 项目管理画板纯函数选择器与聚合辅助（零 React / DOM 依赖）。
 */

import type {
  GitFileChange__Output,
  ProjectMount__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import {
  lookupCanvasRepoGit,
  lookupCanvasRepoWorktrees,
  lookupSelectedWorkdir,
  type LocalWorkspaceMeta,
  type RepoGitSnapshot,
  type RepoWorktreesSnapshot,
} from '@/stores/workspace-canvas.store';

// ==============================
// 导出领域派生类型
// ==============================

/** 合并服务端字段与旧版守护进程本地兜底后的工作区元数据。 */
export interface ResolvedWorkspaceMeta {
  /** 工作区展示说明（去除首尾空白）。 */
  readonly description: string;
  /** 工作区是否处于置顶状态。 */
  readonly pinned: boolean;
}

/** 工作区三段分组结果（置顶 / 进行中 / 草稿）。 */
export interface GroupedWorkspaces {
  /** 已置顶的工作区列表。 */
  readonly pinned: WorkspacePreset__Output[];
  /** 未置顶且至少关联一个项目的工作区列表。 */
  readonly active: WorkspacePreset__Output[];
  /** 未置顶且尚未关联任何项目的空草稿工作区列表。 */
  readonly drafts: WorkspacePreset__Output[];
}

/** 工作区状态书脊聚合优先级类型。 */
export type WorkspaceActivityState = 'running' | 'attention' | 'unread' | 'idle';

/** 工作区聚合变更清单中的单条文件变更记录。 */
export interface WorkspaceAggregatedDiffItem {
  /** 所属已登记项目 ID。 */
  readonly repoId: string;
  /** 所属项目展示名称。 */
  readonly repoName: string;
  /** 当前聚焦的物理工作目录路径。 */
  readonly workdirPath: string;
  /** 原始 Git 文件变更条目。 */
  readonly change: GitFileChange__Output;
}

/** 工作区多仓库 Git 与工作目录聚合统计结果。 */
export interface WorkspaceAggregatedStats {
  /** 全部聚焦目录下的改动文件总数。 */
  readonly totalChanged: number;
  /** 汇总新增行数。 */
  readonly totalPlus: number;
  /** 汇总删除行数。 */
  readonly totalMinus: number;
  /** 全部关联项目的可用工作目录总数（含主仓与 Worktree）。 */
  readonly totalWorkdirs: number;
  /** 扁平化的跨仓库文件变更清单。 */
  readonly diffItems: WorkspaceAggregatedDiffItem[];
}

// ==============================
// 私有辅助函数
// ==============================

function parseSeq(raw: string | number | undefined | null): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const parsed = Number.parseInt(raw || '0', 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseSessionTimestampMs(
  session: Pick<SessionSummary__Output, 'updatedUnixMs' | 'createdUnixMs'>,
): number {
  return parseSeq(session.updatedUnixMs) || parseSeq(session.createdUnixMs);
}

function getActiveSessionMounts(
  session: SessionSummary__Output,
  projectsById: Readonly<Record<string, ProjectSummary__Output>>,
): readonly ProjectMount__Output[] {
  const project = session.projectId ? projectsById[session.projectId] : undefined;
  const rawMounts = project?.mounts ?? session.mountedRepos ?? [];
  return rawMounts.filter((mount) => mount.status !== 'detached');
}

function isArchivedOrSubsession(session: SessionSummary__Output): boolean {
  if (Number(session.archivedUnixMs) > 0) return true;
  if (Boolean(session.parentSessionId) || Number(session.subsessionDepth) > 0) return true;
  return false;
}

function resolveChangeLineStats(change: GitFileChange__Output): {
  readonly plus: number;
  readonly minus: number;
} {
  let plus = 0;
  let minus = 0;
  if (change.hasStats || change.hasStagedStats) {
    if (change.hasStats) {
      plus += Math.max(0, change.additions || 0);
      minus += Math.max(0, change.deletions || 0);
    }
    if (change.hasStagedStats) {
      plus += Math.max(0, change.stagedAdditions || 0);
      minus += Math.max(0, change.stagedDeletions || 0);
    }
  } else {
    plus += Math.max(0, change.additions || 0) + Math.max(0, change.stagedAdditions || 0);
    minus += Math.max(0, change.deletions || 0) + Math.max(0, change.stagedDeletions || 0);
  }
  return { plus, minus };
}

// ==============================
// 导出纯函数选择器与聚合器
// ==============================

/**
 * 合并工作区预设的服务端元信息与旧版守护进程本地兜底元数据。
 *
 * @remarks
 * 服务端字段非空/为真时优先采用服务端真源；当旧版守护进程省略备注或置顶字段时，
 * 自动平滑回退至本地持久化的 `localMeta`。
 */
export function resolveWorkspaceMeta(
  preset: Pick<WorkspacePreset__Output, 'description' | 'pinned'>,
  localMeta?: LocalWorkspaceMeta | null,
): ResolvedWorkspaceMeta {
  const serverDescription = (preset.description ?? '').trim();
  const localDescription = (localMeta?.description ?? '').trim();
  return {
    description: serverDescription || localDescription,
    pinned: Boolean(preset.pinned) || Boolean(localMeta?.pinned),
  };
}

/**
 * 按搜索词过滤工作区并将其划分为「已置顶 / 活跃工作区 / 空草稿」三段。
 *
 * @remarks
 * 搜索词不区分大小写，匹配工作区名称、备注（含旧版 Daemon 本地兜底备注）与关联项目展示名称。
 */
export function groupWorkspaces(
  workspaces: readonly WorkspacePreset__Output[],
  query: string,
  reposById: Readonly<Record<string, RegisteredRepo__Output>>,
  localMetaByWorkspaceId?: Readonly<Record<string, LocalWorkspaceMeta>>,
): GroupedWorkspaces {
  const normalizedQuery = query.trim().toLowerCase();
  const pinned: WorkspacePreset__Output[] = [];
  const active: WorkspacePreset__Output[] = [];
  const drafts: WorkspacePreset__Output[] = [];

  for (const workspace of workspaces) {
    const meta = resolveWorkspaceMeta(
      workspace,
      localMetaByWorkspaceId?.[workspace.workspaceId],
    );

    if (normalizedQuery) {
      const repoNames = workspace.repoIds
        .map((repoId) => reposById[repoId]?.displayName ?? '')
        .filter((name) => name.length > 0);
      const haystacks = [workspace.name, meta.description, ...repoNames];
      const matched = haystacks.some((text) =>
        text.toLowerCase().includes(normalizedQuery),
      );
      if (!matched) continue;
    }

    if (meta.pinned) {
      pinned.push(workspace);
    } else if (workspace.repoIds.length > 0) {
      active.push(workspace);
    } else {
      drafts.push(workspace);
    }
  }

  return { pinned, active, drafts };
}

/**
 * 依据虚拟工作区共享本质解析当前工作区（或聚焦单项目）可见的顶层活跃对话列表。
 *
 * @remarks
 * - 自动排除已归档对话（`Number(archivedUnixMs) > 0`）与子会话（`parentSessionId` 或 `subsessionDepth > 0`）；
 * - **总览态**（`!focusRepoId || focusRepoId === 'all'`）：合并「活跃挂载 `repoId` 与 `workspace.repoIds` 有交集的对话」
 *   与「`session.workspaceId === workspace.workspaceId` 的对话」，按 `sessionId` 去重后按 `updatedUnixMs` 降序排列；
 * - **单项目聚焦态**（`focusRepoId` 为具体 `repoId`）：仅保留活跃挂载包含该 `focusRepoId` 的对话，按 `updatedUnixMs` 降序排列。
 */
export function resolveWorkspaceSessions(
  workspace: WorkspacePreset__Output,
  sessions: readonly SessionSummary__Output[],
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
  focusRepoId?: string | null,
): SessionSummary__Output[] {
  const normalizedFocus = focusRepoId && focusRepoId !== 'all' ? focusRepoId : null;
  const workspaceRepoSet = new Set(workspace.repoIds);
  const seen = new Set<string>();
  const matched: SessionSummary__Output[] = [];

  for (const session of sessions) {
    if (!session.sessionId || seen.has(session.sessionId)) continue;
    if (isArchivedOrSubsession(session)) continue;

    const activeMounts = getActiveSessionMounts(session, projectsById);
    let belongs = false;

    if (normalizedFocus) {
      belongs = activeMounts.some((mount) => mount.repoId === normalizedFocus);
    } else {
      const sharesRepo =
        workspaceRepoSet.size > 0 &&
        activeMounts.some((mount) => Boolean(mount.repoId) && workspaceRepoSet.has(mount.repoId));
      const explicitWorkspace =
        Boolean(workspace.workspaceId) && session.workspaceId === workspace.workspaceId;
      belongs = sharesRepo || explicitWorkspace;
    }

    if (belongs) {
      seen.add(session.sessionId);
      matched.push(session);
    }
  }

  matched.sort((a, b) => {
    const timeDiff = parseSessionTimestampMs(b) - parseSessionTimestampMs(a);
    if (timeDiff !== 0) return timeDiff;
    return a.sessionId.localeCompare(b.sessionId);
  });

  return matched;
}

/**
 * 推导工作区书脊的聚合活跃状态。
 *
 * @remarks
 * 复用侧边栏四级注意力优先级：`attention`（待审批或失败）＞ `running`（进行中）＞ `unread`（已完成待查看）＞ `idle`（空闲）。
 */
export function deriveWorkspaceActivityState(
  sessions: readonly SessionSummary__Output[],
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
  sessionReadSeq: Readonly<Record<string, number>> = {},
): WorkspaceActivityState {
  let hasRunning = false;
  let hasUnread = false;

  for (const session of sessions) {
    if (isArchivedOrSubsession(session)) continue;

    const pendingCount = pendingApprovalBySession[session.sessionId] ?? 0;
    if (pendingCount > 0 || session.turnStatus === 'TURN_STATUS_FAILED') {
      return 'attention';
    }
    if (session.turnStatus === 'TURN_STATUS_RUNNING') {
      hasRunning = true;
    }

    const latestSeq = parseSeq(session.latestSeq);
    const effectiveReadSeq = Math.max(
      sessionReadSeq[session.sessionId] ?? 0,
      parseSeq(session.lastReadSeq),
    );
    if (latestSeq > effectiveReadSeq) {
      hasUnread = true;
    }
  }

  if (hasRunning) return 'running';
  if (hasUnread) return 'unread';
  return 'idle';
}

/**
 * 汇总工作区下全部关联项目的 Git 变更文件数、增删行数、工作目录总数与扁平变更列表。
 */
export function aggregateWorkspaceStats(
  repos: readonly RegisteredRepo__Output[],
  repoGitByPath: Readonly<Record<string, RepoGitSnapshot>>,
  repoWorktreesByPath: Readonly<Record<string, RepoWorktreesSnapshot>>,
  selectedWorkdirByKey: Readonly<Record<string, string>>,
  workspaceId: string,
  nodeId?: string | null,
): WorkspaceAggregatedStats {
  let totalChanged = 0;
  let totalPlus = 0;
  let totalMinus = 0;
  let totalWorkdirs = 0;
  const diffItems: WorkspaceAggregatedDiffItem[] = [];

  for (const repo of repos) {
    const workdirPath =
      lookupSelectedWorkdir(selectedWorkdirByKey, workspaceId, repo.repoId, nodeId) ||
      repo.originRootPath;

    const worktreeItems =
      lookupCanvasRepoWorktrees(repoWorktreesByPath, nodeId, repo.originRootPath)?.items ?? [];
    if (worktreeItems.length > 0) {
      totalWorkdirs += worktreeItems.length;
    } else if (repo.originRootPath) {
      totalWorkdirs += 1;
    }

    const gitStatus = lookupCanvasRepoGit(repoGitByPath, nodeId, workdirPath)?.status;
    const changes = gitStatus?.changes ?? [];
    for (const change of changes) {
      totalChanged += 1;
      const { plus, minus } = resolveChangeLineStats(change);
      totalPlus += plus;
      totalMinus += minus;
      diffItems.push({
        repoId: repo.repoId,
        repoName: repo.displayName,
        workdirPath,
        change,
      });
    }
  }

  return {
    totalChanged,
    totalPlus,
    totalMinus,
    totalWorkdirs,
    diffItems,
  };
}

/**
 * 计算在工作区画板发起新对话时默认带入的已登记项目 ID 集合。
 *
 * @remarks
 * - 单项目聚焦态默认预选该单项目（若仍处于有效已登记清单中）；
 * - 总览态默认全选当前工作区所有有效已登记项目，去重并保留原序。
 */
export function buildDefaultChatScopeRepoIds(
  workspace: Pick<WorkspacePreset__Output, 'repoIds'>,
  registeredRepoIds: readonly string[] | ReadonlySet<string>,
  focusRepoId?: string | null,
): string[] {
  const registeredSet =
    registeredRepoIds instanceof Set
      ? registeredRepoIds
      : new Set<string>(registeredRepoIds);

  if (focusRepoId && focusRepoId !== 'all') {
    return registeredSet.has(focusRepoId) ? [focusRepoId] : [];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const repoId of workspace.repoIds) {
    if (registeredSet.has(repoId) && !seen.has(repoId)) {
      seen.add(repoId);
      result.push(repoId);
    }
  }
  return result;
}

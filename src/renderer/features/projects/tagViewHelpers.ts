/**
 * `[Renderer]` 同屏双栏「标签管理」画板纯函数筛选、聚合计数与批量删除预检辅助（`design/0082`）。
 *
 * @remarks
 * 零 React / DOM 依赖，严格遵循 `design/0082` 纯净展示红线：
 * - 左列标签筛选仅支持名称关键词与 6 档幽篁纸墨语义色，不提供任何冗余范围或未使用分类；
 * - 右侧对话筛选仅支持 `all | running | attention`，严禁暴露任何 AI 自动标注状态或来源过滤；
 * - 计数统计兼顾后端聚合字段与旧版服务/本地未及时刷新时的实时推导，确保左右视图数字一致。
 */

import type {
  ProjectSummary__Output,
  RegisteredRepo__Output,
  RepoTagRef__Output,
  SessionSummary__Output,
  SessionTagDefinition__Output,
} from '@shared/types/index';
import { resolveTagColorOption, type TagColorToken } from '@/components/ui/tag-registry';
import { resolveRepoTags, resolveSessionMounts } from '@/stores/project.store';

// ==============================
// 导出快捷选择常量与筛选类型
// ==============================

/** 左列置顶快捷视图键：查看全部未归档顶层对话。 */
export const TAG_SELECTION_ALL = '__all__' as const;

/** 左列置顶快捷视图键：查看未绑定任何标签的未归档顶层对话。 */
export const TAG_SELECTION_UNTAGGED = '__untagged__' as const;

/** 左列 6 档语义色过滤取值（`'all'` 表示不限色系）。 */
export type TagColorFilter = 'all' | TagColorToken;

/** 右侧「对话」列表状态筛选取值（严格禁止 AI 来源筛选）。 */
export type TagSessionStatusFilter = 'all' | 'running' | 'attention';

/** 对话行视觉状态优先级类型。 */
export type TagSessionVisualStatus = 'running' | 'attention' | 'unread' | 'idle';

/** 单个全局标签的对话数、项目数与合计计数。 */
export interface ResolvedTagCounts {
  /** 关联的未归档顶层对话数。 */
  readonly sessionCount: number;
  /** 关联的已授权项目数。 */
  readonly repoCount: number;
  /** 对话数与项目数之和。 */
  readonly totalCount: number;
}

/** 合并或删除标签前的去重影响预估。 */
export interface TagBatchImpactSummary {
  /** 去重后的受影响活跃对话数。 */
  readonly affectedSessionCount: number;
  /** 去重后的受影响已授权项目数。 */
  readonly affectedRepoCount: number;
}

/** 批量删除对话前的风险预检分组结果。 */
export interface BatchDeleteSessionsClassification {
  /** 当前正处于生成运行态（`TURN_STATUS_RUNNING`）的对话。 */
  readonly runningSessions: SessionSummary__Output[];
  /** 绑定了独立工作目录（含活跃 `isWorktree` 挂载或遗留单仓独立目录路径）的对话。 */
  readonly worktreeSessions: SessionSummary__Output[];
  /** 既非运行态也未绑定独立工作目录的普通空闲对话。 */
  readonly normalSessions: SessionSummary__Output[];
}

// ==============================
// 私有通用解析辅助
// ==============================

function parseSafeInt(raw: string | number | undefined | null): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const parsed = Number.parseInt(raw || '0', 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function resolveSessionTimestampMs(
  session: Pick<SessionSummary__Output, 'updatedUnixMs' | 'createdUnixMs'>,
): number {
  return parseSafeInt(session.updatedUnixMs) || parseSafeInt(session.createdUnixMs);
}

/**
 * 判断会话是否为未归档的顶层活跃会话（自动排除已归档会话与派生子会话）。
 */
export function isActiveTopLevelSession(session: SessionSummary__Output): boolean {
  if (!session.sessionId) return false;
  if (Number(session.archivedUnixMs) > 0) return false;
  if (Boolean(session.parentSessionId) || Number(session.subsessionDepth) > 0) return false;
  return true;
}

/**
 * 判断单条会话是否处于「待处理」态（待审批、待决策或上一轮执行失败）。
 */
export function isSessionNeedingAttention(
  session: SessionSummary__Output,
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
  pendingDecisionBySession: Readonly<Record<string, number>> = {},
): boolean {
  return (
    (pendingApprovalBySession[session.sessionId] ?? 0) > 0 ||
    (pendingDecisionBySession[session.sessionId] ?? 0) > 0 ||
    Boolean(session.waitingForDecision) ||
    session.turnStatus === 'TURN_STATUS_FAILED'
  );
}

/**
 * 推导单条对话行书脊与微标对应的视觉状态（优先级：`attention > running > unread > idle`）。
 */
export function resolveTagSessionVisualStatus(
  session: SessionSummary__Output,
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
  pendingDecisionBySession: Readonly<Record<string, number>> = {},
  sessionReadSeq: Readonly<Record<string, number>> = {},
): TagSessionVisualStatus {
  if (isSessionNeedingAttention(session, pendingApprovalBySession, pendingDecisionBySession)) {
    return 'attention';
  }
  if (session.turnStatus === 'TURN_STATUS_RUNNING') {
    return 'running';
  }
  const latest = parseSafeInt(session.latestSeq);
  const read = Math.max(
    sessionReadSeq[session.sessionId] ?? 0,
    parseSafeInt(session.lastReadSeq),
  );
  return latest > read ? 'unread' : 'idle';
}

function findTagNormalizedName(
  tagId: string,
  allTags: readonly SessionTagDefinition__Output[],
): string {
  const matched = allTags.find((item) => item.tagId === tagId);
  return matched ? matched.name.trim().toLowerCase() : '';
}

function repoRefsMatchTagId(
  refs: readonly RepoTagRef__Output[],
  tagId: string,
  targetNameNorm: string,
): boolean {
  for (const ref of refs) {
    if (ref.tagId && ref.tagId === tagId) return true;
    if (!ref.tagId && targetNameNorm && ref.name.trim().toLowerCase() === targetNameNorm) {
      return true;
    }
  }
  return false;
}

// ==============================
// 导出标签筛选、计数与业务预检纯函数
// ==============================

/**
 * 过滤左列全局标签列表：仅按名称关键词与可选 6 档纸墨语义色筛选。
 */
export function filterGlobalTags(
  tags: readonly SessionTagDefinition__Output[],
  query = '',
  colorFilter: TagColorFilter = 'all',
): SessionTagDefinition__Output[] {
  const normalizedQuery = query.trim().toLowerCase();
  return tags.filter((tag) => {
    if (colorFilter !== 'all') {
      const resolvedColor = resolveTagColorOption(tag.colorToken).id;
      if (resolvedColor !== colorFilter) return false;
    }
    if (normalizedQuery && !tag.name.toLowerCase().includes(normalizedQuery)) {
      return false;
    }
    return true;
  });
}

/**
 * 判断单条已登记项目是否关联了指定全局标签（兼容新结构 `tagRefs` 与旧版纯字符串同名匹配）。
 */
export function repoMatchesTag(
  repo: RegisteredRepo__Output,
  tagId: string,
  tagDefinitions: readonly SessionTagDefinition__Output[] = [],
): boolean {
  if (!tagId) return false;
  const refs = resolveRepoTags(repo, tagDefinitions);
  const targetNameNorm = findTagNormalizedName(tagId, tagDefinitions);
  return repoRefsMatchTagId(refs, tagId, targetNameNorm);
}

/**
 * 计算单个全局标签的对话数、项目数与合计计数。
 *
 * @remarks
 * 优先尊重后端聚合的 `tag.sessionCount` / `tag.repoCount`，同时在旧版服务未下发计数（或归一化为 `0`）
 * 及本地会话/项目列表刚刚更新尚未完成重拉时，基于未归档顶层 `sessions` 与 `resolveRepoTags(repo, allTags)`
 * 精确统计，保障左右视图显示数字始终一致。
 */
export function resolveTagCounts(
  tag: SessionTagDefinition__Output,
  sessions: readonly SessionSummary__Output[] = [],
  repos: readonly RegisteredRepo__Output[] = [],
  allTags: readonly SessionTagDefinition__Output[] = [],
): ResolvedTagCounts {
  const catalog = allTags.length > 0 ? allTags : [tag];
  const targetNameNorm = tag.name.trim().toLowerCase();

  let localSessionCount = 0;
  for (const session of sessions) {
    if (!isActiveTopLevelSession(session)) continue;
    if ((session.tags ?? []).some((binding) => binding.tagId === tag.tagId)) {
      localSessionCount += 1;
    }
  }

  let localRepoCount = 0;
  for (const repo of repos) {
    const refs = resolveRepoTags(repo, catalog);
    if (repoRefsMatchTagId(refs, tag.tagId, targetNameNorm)) {
      localRepoCount += 1;
    }
  }

  const backendSessionCount =
    typeof tag.sessionCount === 'number' &&
    Number.isFinite(tag.sessionCount) &&
    tag.sessionCount > 0
      ? Math.floor(tag.sessionCount)
      : 0;

  const backendRepoCount =
    typeof tag.repoCount === 'number' && Number.isFinite(tag.repoCount) && tag.repoCount > 0
      ? Math.floor(tag.repoCount)
      : 0;

  const sessionCount = Math.max(backendSessionCount, localSessionCount);
  const repoCount = Math.max(backendRepoCount, localRepoCount);

  return {
    sessionCount,
    repoCount,
    totalCount: sessionCount + repoCount,
  };
}

/**
 * 统计未归档的顶层对话总数（供左列「全部对话」计数展示）。
 */
export function countActiveTopLevelSessions(
  sessions: readonly SessionSummary__Output[],
): number {
  let count = 0;
  for (const session of sessions) {
    if (isActiveTopLevelSession(session)) count += 1;
  }
  return count;
}

/**
 * 统计未绑定任何标签的未归档顶层对话数（供左列「未打标」计数展示）。
 */
export function countUntaggedSessions(
  sessions: readonly SessionSummary__Output[],
): number {
  let count = 0;
  for (const session of sessions) {
    if (!isActiveTopLevelSession(session)) continue;
    if ((session.tags ?? []).length === 0) {
      count += 1;
    }
  }
  return count;
}

/**
 * 按左列选中项（`'__all__'` / `'__untagged__'` / 具体 `tagId`）、关键词与状态过滤未归档顶层对话。
 *
 * @remarks
 * 状态仅支持 `'all' | 'running' | 'attention'`；关键词匹配标题（含本地别名）、
 * 关联项目名/路径与已绑定标签名；结果按最近活跃时间降序排列。
 */
export function filterSessionsForTagSelection(
  sessions: readonly SessionSummary__Output[],
  selection: string,
  query = '',
  statusFilter: TagSessionStatusFilter = 'all',
  pendingApprovalBySession: Readonly<Record<string, number>> = {},
  pendingDecisionBySession: Readonly<Record<string, number>> = {},
  reposById: Readonly<Record<string, RegisteredRepo__Output>> = {},
  localSessionAliases: Readonly<Record<string, string>> = {},
): SessionSummary__Output[] {
  const normalizedQuery = query.trim().toLowerCase();
  const matched: SessionSummary__Output[] = [];

  for (const session of sessions) {
    if (!isActiveTopLevelSession(session)) continue;

    const tags = session.tags ?? [];
    if (selection === TAG_SELECTION_UNTAGGED) {
      if (tags.length > 0) continue;
    } else if (selection !== TAG_SELECTION_ALL) {
      if (!tags.some((binding) => binding.tagId === selection)) continue;
    }

    if (statusFilter === 'running') {
      if (session.turnStatus !== 'TURN_STATUS_RUNNING') continue;
    } else if (statusFilter === 'attention') {
      if (!isSessionNeedingAttention(session, pendingApprovalBySession, pendingDecisionBySession)) {
        continue;
      }
    }

    if (normalizedQuery) {
      const alias = localSessionAliases[session.sessionId] ?? '';
      const activeMounts = (session.mountedRepos ?? []).filter((m) => m.status !== 'detached');
      const haystacks: string[] = [
        session.title || '',
        alias,
        session.workspaceRoot || '',
        session.effectiveCwd || '',
        session.modelId || '',
        session.providerId || '',
      ];
      for (const mount of activeMounts) {
        haystacks.push(
          mount.mountAlias || '',
          mount.originRootPath || '',
          mount.activeTargetPath || '',
          reposById[mount.repoId]?.displayName || '',
        );
      }
      for (const binding of tags) {
        haystacks.push(binding.name || '');
      }
      const hit = haystacks.some((item) => item.toLowerCase().includes(normalizedQuery));
      if (!hit) continue;
    }

    matched.push(session);
  }

  matched.sort((a, b) => {
    const timeDiff = resolveSessionTimestampMs(b) - resolveSessionTimestampMs(a);
    if (timeDiff !== 0) return timeDiff;
    return a.sessionId.localeCompare(b.sessionId);
  });

  return matched;
}

/**
 * 筛选绑定了指定全局标签的已授权项目列表，支持按项目名称、路径、简介与标签名检索。
 */
export function filterReposForTag(
  repos: readonly RegisteredRepo__Output[],
  tagId: string,
  tagDefinitions: readonly SessionTagDefinition__Output[] = [],
  query = '',
): RegisteredRepo__Output[] {
  if (!tagId) return [];
  const normalizedQuery = query.trim().toLowerCase();
  const targetNameNorm = findTagNormalizedName(tagId, tagDefinitions);

  return repos.filter((repo) => {
    const refs = resolveRepoTags(repo, tagDefinitions);
    if (!repoRefsMatchTagId(refs, tagId, targetNameNorm)) return false;
    if (!normalizedQuery) return true;
    const haystacks = [
      repo.displayName || '',
      repo.originRootPath || '',
      repo.description || '',
      ...refs.map((ref) => ref.name || ''),
    ];
    return haystacks.some((text) => text.toLowerCase().includes(normalizedQuery));
  });
}

/**
 * 对待批量删除的对话列表执行删除前风险分组：运行中对话、含独立工作目录的对话与普通空闲对话。
 *
 * @remarks
 * 一条对话若同时处于运行中且绑定独立工作目录，会同时出现在 `runningSessions` 与
 * `worktreeSessions` 中（不归入 `normalSessions`），以确保弹窗完整提示两类风险。
 */
export function classifyBatchDeleteSessions(
  sessions: readonly SessionSummary__Output[],
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
): BatchDeleteSessionsClassification {
  const runningSessions: SessionSummary__Output[] = [];
  const worktreeSessions: SessionSummary__Output[] = [];
  const normalSessions: SessionSummary__Output[] = [];

  for (const session of sessions) {
    const isRunning = session.turnStatus === 'TURN_STATUS_RUNNING';
    const mounts = resolveSessionMounts(session, projectsById);
    const hasWorktree =
      mounts.some((mount) => Boolean(mount.isWorktree)) ||
      Boolean((session.worktreePath ?? '').trim());

    if (isRunning) {
      runningSessions.push(session);
    }
    if (hasWorktree) {
      worktreeSessions.push(session);
    }
    if (!isRunning && !hasWorktree) {
      normalSessions.push(session);
    }
  }

  return {
    runningSessions,
    worktreeSessions,
    normalSessions,
  };
}

/**
 * 计算合并或批量删除一组源标签时受影响的去重对话数与项目数。
 */
export function estimateTagsImpact(
  tagIds: readonly string[],
  sessions: readonly SessionSummary__Output[],
  repos: readonly RegisteredRepo__Output[],
  allTags: readonly SessionTagDefinition__Output[],
): TagBatchImpactSummary {
  const idSet = new Set(tagIds.filter(Boolean));
  if (idSet.size === 0) {
    return { affectedSessionCount: 0, affectedRepoCount: 0 };
  }

  const nameNormSet = new Set<string>();
  let backendSessionsFallback = 0;
  let backendReposFallback = 0;
  for (const tag of allTags) {
    if (!idSet.has(tag.tagId)) continue;
    const norm = tag.name.trim().toLowerCase();
    if (norm) nameNormSet.add(norm);
    backendSessionsFallback += Math.max(0, Math.floor(tag.sessionCount ?? 0));
    backendReposFallback += Math.max(0, Math.floor(tag.repoCount ?? 0));
  }

  const affectedSessionIds = new Set<string>();
  for (const session of sessions) {
    if (!isActiveTopLevelSession(session)) continue;
    if ((session.tags ?? []).some((binding) => idSet.has(binding.tagId))) {
      affectedSessionIds.add(session.sessionId);
    }
  }

  const affectedRepoIds = new Set<string>();
  for (const repo of repos) {
    const refs = resolveRepoTags(repo, allTags);
    const hit = refs.some(
      (ref) =>
        (ref.tagId && idSet.has(ref.tagId)) ||
        (!ref.tagId && nameNormSet.has(ref.name.trim().toLowerCase())),
    );
    if (hit) {
      affectedRepoIds.add(repo.repoId);
    }
  }

  return {
    affectedSessionCount:
      sessions.length > 0 ? affectedSessionIds.size : backendSessionsFallback,
    affectedRepoCount: repos.length > 0 ? affectedRepoIds.size : backendReposFallback,
  };
}

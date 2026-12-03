import {
  isSubSessionActive,
  isSubSessionSummary,
  type PendingApproval__Output,
  type ProjectSummary__Output,
  type RegisteredRepo__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { extractProjectName } from '@/lib/format';
import { resolveSessionMounts } from '@/stores/project.store';
import type { ProjectSessionGroup } from '@/stores/session.store';
import {
  deriveSidebarSessionIndicator,
  type SidebarSessionIndicator,
} from '@/stores/ui.store';

// ==============================
// 导出公共配置接口与三状态视图契约
// ==============================

/** 左侧边栏三状态视图分区标识：`needs_review`（等待查阅）、`running`（进行中）、`idle`（等待中）。 */
export type SidebarStatusGroup = 'needs_review' | 'running' | 'idle';

/**
 * 侧边栏三状态分区中单条会话的派生渲染条目。
 */
export interface SidebarStatusSessionItem {
  /** 原始会话摘要对象。 */
  readonly session: SessionSummary__Output;
  /** 经「本地别名 ＞ 原始标题 ＞ 新对话」解析的展示标题。 */
  readonly displayTitle: string;
  /** 互斥优先级状态指示器。 */
  readonly indicator: SidebarSessionIndicator;
  /** 归属的状态分组。 */
  readonly group: SidebarStatusGroup;
  /** 是否为已置顶对话。 */
  readonly isPinned: boolean;
  /** 克制的已挂载项目微标（0 挂载为 `null`）。 */
  readonly mountBadge: { readonly label: string; readonly title: string } | null;
  /** 当前父会话下活跃子会话（`running` / `waiting_approval`）数量（0 表示不显示微标）。 */
  readonly activeSubSessionCount: number;
  /** 是否因任一子会话存在待审批事件而驱动父会话进入 `等待查阅`。 */
  readonly hasSubSessionWaitingApproval: boolean;
}

/**
 * 侧边栏单个状态分区的聚合结构。
 */
export interface SidebarStatusSection {
  /** 分区标识。 */
  readonly id: SidebarStatusGroup;
  /** 分区中文标题（等待查阅 / 进行中 / 等待中）。 */
  readonly label: string;
  /** 分区内已排序的会话渲染条目列表。 */
  readonly items: readonly SidebarStatusSessionItem[];
}

/**
 * {@link buildSidebarStatusSections} 的输入参数。
 */
export interface BuildSidebarStatusSectionsOptions {
  /** 全量会话摘要列表。 */
  readonly sessions: readonly SessionSummary__Output[];
  /** 当前活跃会话 ID。 */
  readonly activeSessionId: string | null;
  /** 当前活跃会话是否正在流式运行。 */
  readonly isActiveTurnRunning?: boolean;
  /** 各会话待审批数量映射表。 */
  readonly pendingApprovalBySession?: Readonly<Record<string, number>>;
  /** 各会话已读序列号映射表。 */
  readonly sessionReadSeq?: Readonly<Record<string, number>>;
  /** 已置顶对话 ID 列表。 */
  readonly pinnedSessionIds?: readonly string[];
  /** 本机对话别名映射表。 */
  readonly localSessionAliases?: Readonly<Record<string, string>>;
  /** 虚拟项目详情缓存表。 */
  readonly projectsById?: Readonly<Record<string, ProjectSummary__Output>>;
  /** 搜索过滤词。 */
  readonly query?: string;
  /** 当前选中的项目库筛选条目；`null` 或省略表示不过滤。 */
  readonly filterRepo?: RegisteredRepo__Output | null;
  /** 按父会话 ID 索引的单层派生子会话映射表，用于渲染活跃微标与聚合待审批态。 */
  readonly subSessionsByParentId?: Readonly<Record<string, readonly SessionSummary__Output[]>>;
  /** 当前活跃会话快照中的待审批列表，用于兜底感知父会话内携带 `originSessionId` 的子会话审批。 */
  readonly activeSessionPendingApprovals?: readonly PendingApproval__Output[];
}

/**
 * {@link filterProjectGroups} 的过滤与置顶排序配置选项（向后兼容保留）。
 */
export interface FilterProjectGroupsOptions {
  /** 搜索关键字，按项目名称、工作区根路径、原始标题与本地别名模糊匹配（忽略大小写）。 */
  query?: string;

  /** 已置顶的对话 ID 列表，排序时同一项目分组内按此数组索引升序排在最前。 */
  pinnedSessionIds?: readonly string[];

  /** 本机持久化保存的对话别名映射表（`sessionId -> 别名`），优先级高于后端原始标题。 */
  localSessionAliases?: Readonly<Record<string, string>>;
}

// ==============================
// 内部状态点描述符与常量映射
// ==============================

// 侧边栏非空闲对话状态圆点的视觉与可访问性描述符
interface SessionIndicatorVisualMeta {
  readonly className: string; // Tailwind 尺寸与状态色阶类名
  readonly label: string; // 悬停 title 与 aria-label 文本
}

/**
 * 侧边栏状态圆点描述符映射表，对应优先级顺序 `approval_needed > running > unread`。
 *
 * @internal
 */
export const SESSION_INDICATOR_META: Readonly<
  Record<Exclude<SidebarSessionIndicator, 'idle'>, SessionIndicatorVisualMeta>
> = {
  approval_needed: {
    className: 'size-1.5 shrink-0 rounded-full bg-amber', // 琥珀色提示存在待审批项
    label: '有待决审批', // 待决审批提示文案
  },
  running: {
    className: 'size-1.5 shrink-0 rounded-full bg-primary dot-running', // 主色脉冲指示运行中
    label: '运行中', // 运行中提示文案
  },
  unread: {
    className: 'size-1.5 shrink-0 rounded-full bg-foreground/45', // 中性半透明圆点提示未读更新
    label: '未读更新', // 未读更新提示文案
  },
};

const STATUS_SECTION_LABELS: Readonly<Record<SidebarStatusGroup, string>> = {
  needs_review: '等待查阅',
  running: '进行中',
  idle: '等待中',
};

// ==============================
// 导出纯函数与内部解析辅助
// ==============================

/**
 * 将单条会话的互斥指示器映射为三状态视图分组。
 */
export function deriveSidebarStatusGroup(indicator: SidebarSessionIndicator): SidebarStatusGroup {
  if (indicator === 'approval_needed' || indicator === 'unread') {
    return 'needs_review';
  }
  if (indicator === 'running') {
    return 'running';
  }
  return 'idle';
}

/**
 * 解析会话摘要中的更新或创建时间戳字符串为毫秒数值。
 *
 * @internal
 */
export function parseSessionTimestamp(
  session: Pick<SessionSummary__Output, 'updatedUnixMs' | 'createdUnixMs'>,
): number {
  return Number.parseInt(session.updatedUnixMs || session.createdUnixMs || '0', 10) || 0;
}

/**
 * 解析会话摘要中的 `latestSeq` 字符串序号为整数。
 *
 * @internal
 */
export function parseLatestSeq(session: Pick<SessionSummary__Output, 'latestSeq'>): number {
  return Number.parseInt(session.latestSeq || '0', 10) || 0;
}

/**
 * 解析对话行在侧边栏中的展示标题。
 *
 * @remarks
 * 解析优先级严格为：`localSessionAliases[sessionId]` 非空剪裁串 ＞ 会话原始 `title` ＞ 兜底文案 `'新对话'`。
 */
export function resolveSessionDisplayTitle(
  session: Pick<SessionSummary__Output, 'sessionId' | 'title'>,
  localSessionAliases?: Readonly<Record<string, string>>,
): string {
  const alias = localSessionAliases?.[session.sessionId]?.trim();
  if (alias) return alias;
  const title = session.title?.trim();
  if (title) return title;
  return '新对话';
}

/**
 * 计算单条会话的克制已挂载项目微标（0 挂载不显示，1 挂载显仓库名，N 挂载显 `<主仓名> +(N-1)`）。
 */
export function formatSessionMountBadge(
  session: SessionSummary__Output,
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
): { readonly label: string; readonly title: string } | null {
  const mounts = resolveSessionMounts(session, projectsById);
  if (mounts.length === 1) {
    const primary = mounts[0];
    return {
      label: primary.mountAlias || extractProjectName(primary.originRootPath),
      title: primary.activeTargetPath || primary.originRootPath,
    };
  }
  if (mounts.length > 1) {
    const primaryName = mounts[0].mountAlias || extractProjectName(mounts[0].originRootPath);
    return {
      label: `${primaryName} +${mounts.length - 1}`,
      title: mounts
        .map((m) => `${m.mountAlias}: ${m.activeTargetPath || m.originRootPath}`)
        .join('\n'),
    };
  }
  // 0 挂载的虚拟项目不显示微标；仅兼容存量未绑定 projectId 的旧单仓会话。
  if (!session.projectId && session.workspaceRoot) {
    return {
      label: extractProjectName(session.workspaceRoot),
      title: session.workspaceRoot,
    };
  }
  return null;
}

/**
 * 判断指定会话是否命中某个已登记项目库筛选芯片（按 `repoId` 或规范化路径匹配）。
 */
export function matchesRepoFilter(
  session: SessionSummary__Output,
  filterRepo: RegisteredRepo__Output | null | undefined,
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
): boolean {
  if (!filterRepo) return true;
  const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const targetPath = normalize(filterRepo.originRootPath);

  const mounts = resolveSessionMounts(session, projectsById);
  if (
    mounts.some(
      (mount) =>
        (mount.repoId && mount.repoId === filterRepo.repoId) ||
        (mount.originRootPath && normalize(mount.originRootPath) === targetPath) ||
        (mount.activeTargetPath && normalize(mount.activeTargetPath) === targetPath),
    )
  ) {
    return true;
  }

  if (session.workspaceRoot && normalize(session.workspaceRoot) === targetPath) {
    return true;
  }

  return false;
}

/**
 * 对会话数组执行纯函数不可变排序（仅限对话维度置顶）。
 */
export function sortSessionsWithPins<
  T extends Pick<SessionSummary__Output, 'sessionId' | 'updatedUnixMs' | 'createdUnixMs'>,
>(sessions: readonly T[], pinnedSessionIds: readonly string[]): T[] {
  const pinRank = new Map<string, number>();
  pinnedSessionIds.forEach((id, index) => {
    if (!pinRank.has(id)) {
      pinRank.set(id, index);
    }
  });

  return [...sessions].sort((a, b) => {
    const rankA = pinRank.get(a.sessionId);
    const rankB = pinRank.get(b.sessionId);
    const pinnedA = rankA !== undefined;
    const pinnedB = rankB !== undefined;

    if (pinnedA !== pinnedB) {
      return pinnedA ? -1 : 1;
    }
    if (pinnedA && pinnedB && rankA !== rankB) {
      return rankA - rankB;
    }
    return parseSessionTimestamp(b) - parseSessionTimestamp(a);
  });
}

/**
 * 按注意力优先级构建 Sidebar 三状态视图分区：`等待查阅` → `进行中` → `等待中`。
 *
 * @remarks
 * - `等待查阅`（`needs_review`）与 `进行中`（`running`）在空态时自动省略不返回；
 * - `等待中`（`idle`）内支持仅对话置顶（按 `pinnedSessionIds` 顺序排于顶部），其余按更新时间倒序；
 * - 关键字搜索同时匹配对话标题、本地别名、已挂载项目名与原始物理路径。
 */
export function buildSidebarStatusSections(
  options: BuildSidebarStatusSectionsOptions,
): SidebarStatusSection[] {
  const {
    sessions,
    activeSessionId,
    isActiveTurnRunning = false,
    pendingApprovalBySession = {},
    sessionReadSeq = {},
    pinnedSessionIds = [],
    localSessionAliases = {},
    projectsById = {},
    query = '',
    filterRepo = null,
    subSessionsByParentId = {},
    activeSessionPendingApprovals = [],
  } = options;

  const normalizedQuery = query.trim().toLowerCase();
  const buckets: Record<SidebarStatusGroup, SidebarStatusSessionItem[]> = {
    needs_review: [],
    running: [],
    idle: [],
  };

  for (const session of sessions) {
    // 安静侧栏红线：SubSession 绝不在左侧 Sidebar 主列表平铺干扰极简秩序。
    if (isSubSessionSummary(session)) {
      continue;
    }

    if (!matchesRepoFilter(session, filterRepo, projectsById)) {
      continue;
    }

    const displayTitle = resolveSessionDisplayTitle(session, localSessionAliases);
    const mountBadge = formatSessionMountBadge(session, projectsById);
    const mounts = resolveSessionMounts(session, projectsById);

    if (normalizedQuery) {
      const haystacks = [
        displayTitle,
        session.title ?? '',
        session.workspaceRoot ?? '',
        mountBadge?.label ?? '',
        ...mounts.flatMap((m) => [m.mountAlias, m.originRootPath, m.activeTargetPath]),
      ];
      const matched = haystacks.some((h) => h.toLowerCase().includes(normalizedQuery));
      if (!matched) continue;
    }

    const children = subSessionsByParentId[session.sessionId] ?? [];
    const activeSubSessionCount = children.filter((child) => isSubSessionActive(child)).length;
    const subWaitingApprovalCount = children.filter(
      (child) =>
        (child.subsessionState || '').trim().toLowerCase() === 'waiting_approval' ||
        (pendingApprovalBySession[child.sessionId] ?? 0) > 0,
    ).length;
    const snapshotSubApprovalCount =
      session.sessionId === activeSessionId
        ? activeSessionPendingApprovals.filter((approval) => Boolean(approval.originSessionId))
            .length
        : 0;
    const hasSubSessionWaitingApproval =
      subWaitingApprovalCount > 0 || snapshotSubApprovalCount > 0;
    const effectivePendingApprovalCount = Math.max(
      pendingApprovalBySession[session.sessionId] ?? 0,
      subWaitingApprovalCount,
      snapshotSubApprovalCount,
    );

    const isStreaming =
      session.turnStatus === 'TURN_STATUS_RUNNING' ||
      (session.sessionId === activeSessionId && isActiveTurnRunning);
    const indicator = deriveSidebarSessionIndicator({
      sessionId: session.sessionId,
      activeSessionId,
      pendingApprovalCount: effectivePendingApprovalCount,
      isStreaming,
      latestSeq: parseLatestSeq(session),
      lastReadSeq: sessionReadSeq[session.sessionId] ?? 0,
    });
    const group = deriveSidebarStatusGroup(indicator);

    buckets[group].push({
      session,
      displayTitle,
      indicator,
      group,
      isPinned: pinnedSessionIds.includes(session.sessionId),
      mountBadge,
      activeSubSessionCount,
      hasSubSessionWaitingApproval,
    });
  }

  // 等待查阅：待审批优先于未读，再按更新时间倒序
  buckets.needs_review.sort((a, b) => {
    if (a.indicator !== b.indicator) {
      return a.indicator === 'approval_needed' ? -1 : 1;
    }
    return parseSessionTimestamp(b.session) - parseSessionTimestamp(a.session);
  });

  // 进行中：按更新时间倒序
  buckets.running.sort(
    (a, b) => parseSessionTimestamp(b.session) - parseSessionTimestamp(a.session),
  );

  // 等待中：仅对话置顶优先于顶部，其余按更新时间倒序
  const orderedIdleSessions = sortSessionsWithPins(
    buckets.idle.map((item) => item.session),
    pinnedSessionIds,
  );
  const idleMap = new Map(buckets.idle.map((item) => [item.session.sessionId, item]));
  buckets.idle = orderedIdleSessions
    .map((s) => idleMap.get(s.sessionId))
    .filter((item): item is SidebarStatusSessionItem => Boolean(item));

  const sections: SidebarStatusSection[] = [];
  for (const id of ['needs_review', 'running', 'idle'] as const) {
    if (buckets[id].length > 0) {
      sections.push({
        id,
        label: STATUS_SECTION_LABELS[id],
        items: buckets[id],
      });
    }
  }
  return sections;
}

/**
 * 对侧边栏项目分组执行纯函数过滤与组内对话置顶排序流水线（向后兼容保留）。
 */
export function filterProjectGroups(
  groups: readonly ProjectSessionGroup[],
  options: FilterProjectGroupsOptions = {},
): ProjectSessionGroup[] {
  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const pinnedSessionIds = options.pinnedSessionIds ?? [];
  const localSessionAliases = options.localSessionAliases ?? {};
  const filtered: ProjectSessionGroup[] = [];

  for (const group of groups) {
    const orderedSessions = sortSessionsWithPins(group.sessions, pinnedSessionIds);
    if (!normalizedQuery) {
      filtered.push({
        ...group,
        sessions: orderedSessions,
        sessionCount: orderedSessions.length,
      });
      continue;
    }

    const projectMatched =
      group.projectName.toLowerCase().includes(normalizedQuery) ||
      group.workspaceRoot.toLowerCase().includes(normalizedQuery);

    const matchedSessions = projectMatched
      ? orderedSessions
      : orderedSessions.filter((session) => {
          const rawTitle = (session.title ?? '').toLowerCase();
          const alias = (localSessionAliases[session.sessionId] ?? '').toLowerCase();
          return rawTitle.includes(normalizedQuery) || alias.includes(normalizedQuery);
        });

    if (matchedSessions.length > 0) {
      filtered.push({
        ...group,
        sessions: matchedSessions,
        sessionCount: matchedSessions.length,
      });
    }
  }

  return filtered;
}

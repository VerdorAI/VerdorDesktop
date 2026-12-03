import type { SessionSummary__Output } from '@shared/types/index';
import type { ProjectSessionGroup } from '@/stores/session.store';
import type { SidebarSessionIndicator } from '@/stores/ui.store';

// ==============================
// 导出公共配置接口
// ==============================

/**
 * {@link filterProjectGroups} 的过滤与置顶排序配置选项。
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
  readonly label: string;     // 悬停 title 与 aria-label 文本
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
    className: 'size-1.5 shrink-0 rounded-full bg-amber',            // 琥珀色提示存在待审批项
    label: '有待决审批',                                             // 待决审批提示文案
  },
  running: {
    className: 'size-1.5 shrink-0 rounded-full bg-primary dot-running', // 主色脉冲指示运行中
    label: '运行中',                                                 // 运行中提示文案
  },
  unread: {
    className: 'size-1.5 shrink-0 rounded-full bg-foreground/45',    // 中性半透明圆点提示未读更新
    label: '未读更新',                                               // 未读更新提示文案
  },
};

// ==============================
// 导出纯函数与内部解析辅助
// ==============================

/**
 * 解析会话摘要中的更新或创建时间戳字符串为毫秒数值。
 *
 * @internal
 * @param session - 包含 `updatedUnixMs` 与 `createdUnixMs` 的会话摘要片段
 * @returns 解析失败或为空时回退返回 `0`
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
 * @param session - 包含 `latestSeq` 的会话摘要片段
 * @returns 非法或空串时回退返回 `0`
 */
export function parseLatestSeq(session: Pick<SessionSummary__Output, 'latestSeq'>): number {
  return Number.parseInt(session.latestSeq || '0', 10) || 0;
}

/**
 * 解析对话行在侧边栏中的展示标题。
 *
 * @remarks
 * 解析优先级严格为：`localSessionAliases[sessionId]` 非空剪裁串 ＞ 会话原始 `title` ＞ 兜底文案 `'新对话'`。
 *
 * @param session - 会话摘要中的标识与原始标题字段
 * @param localSessionAliases - 可选的本机对话别名映射表
 * @returns 用于渲染的展示标题文本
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
 * 对单个项目分组内的对话数组执行纯函数不可变排序（仅限对话维度置顶）。
 *
 * @remarks
 * 排序规则如下：
 * 1. 存在于 `pinnedSessionIds` 中的对话排在最前，并按其在 `pinnedSessionIds` 中首次出现的下标升序排列；
 * 2. 未置顶对话按 `updatedUnixMs || createdUnixMs` 时间戳倒序排列。
 *
 * @typeParam T - 携带 `sessionId` 及时间戳字段的会话条目类型
 * @param sessions - 原始会话数组（不会被原地修改）
 * @param pinnedSessionIds - 有序置顶会话 ID 列表
 * @returns 排好序的新会话数组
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
 * 对侧边栏项目分组执行纯函数过滤与组内对话置顶排序流水线。
 *
 * @remarks
 * 架构红线：
 * - 严格保持传入 `groups` 的项目顺序，严禁任何项目目录置顶或跨项目提升；
 * - 每个项目内部通过 {@link sortSessionsWithPins} 对话列表重排；
 * - 若关键字命中项目名称或工作区路径，则保留该项目下全部对话；否则仅保留原始标题或本地别名匹配的对话，并同步更新 `sessionCount`。
 *
 * @param groups - 按项目近期活跃度排好序的原始分组列表
 * @param options - 可选的搜索关键字、置顶 ID 与本地别名映射
 * @returns 过滤与排序后的项目分组数组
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

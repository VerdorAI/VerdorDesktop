/**
 * `[Renderer]` 侧边栏五级优先级分层、置顶排序、项目/标签过滤与时间格式化纯函数（`design/0007`、`design/0027`、`design/0082`、`incidents/0011`）。
 */

import {
  isSubSessionActive,
  isSubSessionSummary,
  type HarnessInfo__Output,
  type HarnessKind,
  type PendingApproval__Output,
  type ProjectSummary__Output,
  type RegisteredRepo__Output,
  type SessionRuntimeState__Output,
  type SessionSummary__Output,
  type WorkspacePreset__Output,
} from '@shared/types/index';
import type { TimelineTurn } from '@/entities/timeline';
import {
  hasActiveLocalQuestionSuppression,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
} from '@/features/approval/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { extractProjectName } from '@/lib/format';
import { formatMountDisplayTarget, resolveSessionMounts } from '@/stores/project.store';
import type { ProjectSessionGroup } from '@/stores/session.store';
import {
  deriveSidebarSessionIndicator,
  getLocalSessionAlias,
  getSessionReadSeq,
  isSessionPinned,
  makeScopedSessionKey,
  parseScopedSessionKey,
  type SidebarKindFilter,
  type SidebarSessionIndicator,
} from '@/stores/ui.store';
import {
  buildRepoIdByPathMap,
  formatPrimaryWorkspaceBadgeLabel,
  matchSessionWorkspacePresets,
  type SessionWorkspaceMatch,
} from './workspaceGrouping';
import { orderWorkspaceSectionsByCustomOrder } from './sidebarDragHelpers';

export {
  buildRepoIdByPathMap,
  formatPrimaryWorkspaceBadgeLabel,
  matchSessionWorkspacePresets,
  resolveSessionRepoInfo,
  type ResolvedSessionRepoInfo,
  type SessionWorkspaceMatch,
} from './workspaceGrouping';

// ==============================
// 导出公共配置接口与五级优先级分层视图契约
// ==============================

/**
 * 左侧边栏五级优先级分组标识：
 * - 优先级 1：`pinned`（已置顶：最高优先级，无论会话处于待审批/失败/进行中/未读/空闲均常驻本组，绝不随状态变更跳入下方分组）
 * - 优先级 2：`attention`（需处理：未置顶的待审批 / 待用户决策 / 已失败会话）
 * - 优先级 3：`running`（进行中：未置顶的正在流式输出或执行任务的会话）
 * - 优先级 4：`completed_unread`（已完成待查看：未置顶的后台已完成新回复，含一键全部已读）
 * - 优先级 5：稳定时间轴 `today`（今天）→ `week`（近 7 天）→ `earlier`（更早）
 */
export type SidebarStatusGroup =
  | 'pinned'
  | 'attention'
  | 'running'
  | 'completed_unread'
  | 'today'
  | 'week'
  | 'earlier';

/** 虚拟工作区分组视图下的兜底或动态工作区分组标识。 */
export type SidebarWorkspaceGroupId = 'ungrouped_projects' | 'free_chats' | `ws:${string}`;

/** 侧边栏统一分组标识（兼容状态优先级流与虚拟工作区分组两种视角）。 */
export type SidebarSectionId = SidebarStatusGroup | SidebarWorkspaceGroupId;

/** 侧边栏分组的语义类别。 */
export type SidebarSectionKind = 'status' | 'workspace' | 'fallback';

/** 侧边栏单条会话的派生渲染条目。 */
export interface SidebarStatusSessionItem {
  /** 原始会话摘要对象。 */
  readonly session: SessionSummary__Output;
  /** 归属节点 ID（多设备混排时用于精准路由与复合偏好查表）。 */
  readonly nodeId?: string;
  /** 跨设备稳定复合身份键（有节点时为 `${nodeId}::${sessionId}`，否则退化为 `sessionId`）。 */
  readonly scopedKey?: string;
  /** 经「本地别名 ＞ 原始标题 ＞ 新对话」解析的展示标题。 */
  readonly displayTitle: string;
  /** 互斥优先级状态指示器（`approval_needed > running > failed > unread > idle`）。 */
  readonly indicator: SidebarSessionIndicator;
  /** 归属的分层分组标识。 */
  readonly group: SidebarSectionId;
  /** 是否为已置顶对话。 */
  readonly isPinned: boolean;
  /** 克制的已挂载项目或虚拟工作区微标（自由对话无关联项目时为 `null`）。 */
  readonly mountBadge: {
    readonly label: string;
    readonly title: string;
    readonly kind?: 'workspace' | 'project';
  } | null;
  /** 命中的虚拟工作区列表（按权重降序；未命中任何工作区时为空数组）。 */
  readonly matchedWorkspaces?: readonly SessionWorkspaceMatch[];
  /** 当前父会话下活跃子会话（`running` / `waiting_approval`）数量。 */
  readonly activeSubSessionCount: number;
  /** 是否因任一子会话存在待审批事件而驱动父会话进入 `需处理`。 */
  readonly hasSubSessionWaitingApproval: boolean;
  /** 紧凑展示的当前模型短名（如 `Sonnet 4.6`、`GPT-5.4`）。 */
  readonly modelLabel: string;
  /** 人类可读的相对时间标签（如 `刚刚`、`12m`、`昨天`）。 */
  readonly relativeTimeLabel: string;
}

/** 侧边栏单个分组的聚合结构（兼容状态视图与虚拟工作区分组视图）。 */
export interface SidebarStatusSection {
  /** 分组标识。 */
  readonly id: SidebarSectionId;
  /** 分组语义类型（缺省视作 `'status'`）。 */
  readonly kind?: SidebarSectionKind;
  /** 分组展示标题。 */
  readonly label: string;
  /** 分区内已排序的会话渲染条目列表。 */
  readonly items: readonly SidebarStatusSessionItem[];
  /** 仅当 `kind === 'workspace'` 时附带对应的虚拟工作区预设对象（供组头快捷新建与排序）。 */
  readonly workspacePreset?: WorkspacePreset__Output;
  /** 仅当 `kind === 'workspace'` 时附带该工作区所属的设备节点 ID。 */
  readonly workspaceNodeId?: string;
}

/** {@link buildSidebarStatusSections} 的输入参数。 */
export interface BuildSidebarStatusSectionsOptions {
  /** 全量会话摘要列表。 */
  readonly sessions: readonly SessionSummary__Output[];
  /** 可选：已绑定精确节点身份的会话条目列表（多设备混排优先使用，避免裸 `sessionId` 碰撞）。 */
  readonly sessionEntries?: ReadonlyArray<{
    readonly nodeId?: string;
    readonly session: SessionSummary__Output;
  }>;
  /** 当前活跃会话 ID。 */
  readonly activeSessionId: string | null;
  /** 可选：当前活跃会话复合身份键（多设备混排时精确匹配同 ID 归属节点）。 */
  readonly activeSessionKey?: { readonly nodeId: string; readonly sessionId: string } | null;
  /** 当前活跃会话是否正在流式运行。 */
  readonly isActiveTurnRunning?: boolean;
  /** 可选：当前活跃会话来自 WatchSession 的权威前景阶段（优先于摘要列表字段，避免跨通道竞态导致侧栏闪跳）。 */
  readonly activeForegroundPhase?: SessionSummary__Output['foregroundPhase'] | null;
  /** 各会话待审批数量映射表。 */
  readonly pendingApprovalBySession?: Readonly<Record<string, number>>;
  /** 各会话非审批通道待用户决策数量映射表（如时间线未作答 `AskUserQuestion` / `ask_question` 卡片）。 */
  readonly pendingDecisionBySession?: Readonly<Record<string, number>>;
  /** 各会话已读序列号映射表。 */
  readonly sessionReadSeq?: Readonly<Record<string, number>>;
  /** 已置顶对话 ID 列表。 */
  readonly pinnedSessionIds?: readonly string[];
  /** 可选：侧栏「分组」视图用户自定义的工作区/项目分组顺序列表。 */
  readonly sidebarWorkspaceOrder?: readonly string[];
  /** 可选：拖拽跨区实时预览或异步提交窗口期使用的置顶覆盖映射（键为 `scopedKey` 或 `sessionId`）。 */
  readonly pinOverrides?: Readonly<Record<string, boolean>>;
  /** 本机对话别名映射表。 */
  readonly localSessionAliases?: Readonly<Record<string, string>>;
  /** 虚拟项目详情缓存表。 */
  readonly projectsById?: Readonly<Record<string, ProjectSummary__Output>>;
  /** 可选：按节点分桶的虚拟项目详情缓存表（多设备混排时隔离各节点项目 ID）。 */
  readonly projectsByNode?: Readonly<
    Record<string, Readonly<Record<string, ProjectSummary__Output>>>
  >;
  /** 可选：当前节点虚拟工作区预设清单（供卡片主工作区徽标与分组视图匹配）。 */
  readonly workspacePresets?: readonly WorkspacePreset__Output[];
  /** 可选：按节点分桶的虚拟工作区预设清单（多设备混排严格同节点隔离）。 */
  readonly workspacePresetsByNode?: Readonly<
    Record<string, readonly WorkspacePreset__Output[]>
  >;
  /** 可选：当前节点已登记仓库清单（用于无 `repoId` 的老挂载按路径反查补全）。 */
  readonly registeredRepos?: readonly RegisteredRepo__Output[];
  /** 可选：按节点分桶的已登记仓库清单。 */
  readonly registeredReposByNode?: Readonly<
    Record<string, readonly RegisteredRepo__Output[]>
  >;
  /** 搜索过滤词（匹配标题、项目、虚拟工作区、标签名与模型短名）。 */
  readonly query?: string;
  /** 对话类型筛选（`all` 全部 / `free` 自由对话 / `project` 项目）。 */
  readonly kindFilter?: SidebarKindFilter;
  /** 当前选中的项目库筛选条目；`null` 或省略表示不过滤。 */
  readonly filterRepo?: RegisteredRepo__Output | null;
  /** 按父会话 ID 索引的单层派生子会话映射表。 */
  readonly subSessionsByParentId?: Readonly<Record<string, readonly SessionSummary__Output[]>>;
  /** 当前活跃会话快照中的待审批列表。 */
  readonly activeSessionPendingApprovals?: readonly PendingApproval__Output[];
  /** 可选会话到节点 ID 的映射表（多设备混排时用于复合偏好键查表与设备名搜索）。 */
  readonly nodeIdBySessionId?: Readonly<Record<string, string>>;
  /** 可选节点 ID 到设备别名的映射表（供搜索过滤匹配所属设备）。 */
  readonly deviceAliasByNodeId?: Readonly<Record<string, string>>;
  /** 可选当前时间戳（毫秒，供单测确定性校验时间分桶）。 */
  readonly nowUnixMs?: number;
}

/** {@link filterProjectGroups} 的过滤与置顶排序配置选项（向后兼容保留）。 */
export interface FilterProjectGroupsOptions {
  query?: string;
  pinnedSessionIds?: readonly string[];
  localSessionAliases?: Readonly<Record<string, string>>;
}

// ==============================
// 内部状态描述符与常量映射
// ==============================

interface SessionIndicatorVisualMeta {
  readonly className: string;
  readonly spineClassName: string;
  readonly label: string;
}

function translateNav(key: string, options?: Record<string, unknown>): string {
  const result = rendererI18n.t(key, {
    ns: 'nav',
    lng: getActiveRendererLocale(),
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

/**
 * 侧边栏状态圆点与左侧书脊色描述符映射表（优先级：`approval_needed > running > failed > unread`）。
 *
 * @internal
 */
export const SESSION_INDICATOR_META: Readonly<
  Record<Exclude<SidebarSessionIndicator, 'idle'>, SessionIndicatorVisualMeta>
> = {
  approval_needed: {
    className: 'size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]',
    spineClassName: 'bg-[var(--verdor-amber)]',
    get label() {
      return translateNav('sidebar.projectTree.indicators.approval_needed');
    },
  },
  running: {
    className: 'size-1.5 shrink-0 rounded-full bg-primary dot-running',
    spineClassName: 'bg-primary verdor-spine-running',
    get label() {
      return translateNav('sidebar.projectTree.indicators.running');
    },
  },
  failed: {
    className: 'size-1.5 shrink-0 rounded-full bg-destructive',
    spineClassName: 'bg-destructive',
    get label() {
      return translateNav('sidebar.projectTree.indicators.failed');
    },
  },
  unread: {
    className: 'size-1.5 shrink-0 rounded-full bg-[var(--verdor-done)]',
    spineClassName: 'bg-[var(--verdor-done)]',
    get label() {
      return translateNav('sidebar.projectTree.indicators.unread');
    },
  },
};

function getStatusSectionLabel(id: SidebarStatusGroup): string {
  return translateNav(`sidebar.projectTree.sections.${id}`);
}

const ATTENTION_PRIORITY: Readonly<Record<SidebarSessionIndicator, number>> = {
  approval_needed: 0,
  failed: 1,
  running: 2,
  unread: 3,
  idle: 4,
};

/**
 * 计算字符串的确定性 32 位无符号 FNV-1a 哈希值，供侧边栏活跃状态分组做稳定排序。
 *
 * @remarks
 * 避免「需处理 / 进行中 / 已完成待查看」分组随 `updatedUnixMs` 高频刷新而上下跳动。
 */
export function computeStableNameHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// 活跃状态分组内按展示名称的确定性 hash 排序；同名或碰撞时回退至 sessionId hash 与字典序以保证严格全序。
function compareByStableNameHash(
  a: Pick<SidebarStatusSessionItem, 'displayTitle' | 'session'>,
  b: Pick<SidebarStatusSessionItem, 'displayTitle' | 'session'>,
): number {
  const titleHashDiff =
    computeStableNameHash(a.displayTitle) - computeStableNameHash(b.displayTitle);
  if (titleHashDiff !== 0) return titleHashDiff;
  const idHashDiff =
    computeStableNameHash(a.session.sessionId) - computeStableNameHash(b.session.sessionId);
  if (idHashDiff !== 0) return idHashDiff;
  return a.session.sessionId.localeCompare(b.session.sessionId);
}

// ==============================
// 导出纯函数与内部解析辅助
// ==============================

/** 解析单条空闲会话归属的时间分桶（`today` / `week` / `earlier`）。 */
export function resolveSessionTimeBucket(
  tsMs: number,
  nowMs: number = Date.now(),
): 'today' | 'week' | 'earlier' {
  if (!tsMs || tsMs <= 0) return 'today';
  const nowDate = new Date(nowMs);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();
  if (tsMs >= startOfToday) return 'today';
  const sevenDaysAgo = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() - 6,
  ).getTime();
  if (tsMs >= sevenDaysAgo) return 'week';
  return 'earlier';
}

/** 将会话时间戳格式化为紧凑相对时间。 */
export function formatRelativeSessionTime(tsMs: number, nowMs: number = Date.now()): string {
  if (!tsMs || tsMs <= 0) return translateNav('sidebar.projectTree.time.justNow');
  const diffMs = Math.max(0, nowMs - tsMs);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return translateNav('sidebar.projectTree.time.justNow');
  if (diffMin < 60) return translateNav('sidebar.projectTree.time.minutes', { count: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return translateNav('sidebar.projectTree.time.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return translateNav('sidebar.projectTree.time.yesterday');
  if (diffDays < 30) return translateNav('sidebar.projectTree.time.daysAgo', { count: diffDays });
  const date = new Date(tsMs);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** 将模型 ID 规整为侧栏搜索与详情展示的紧凑可读短名。 */
export function formatCompactModelLabel(modelId?: string | null, provider?: string | null): string {
  const raw = (modelId ?? '').trim();
  if (!raw) {
    const p = (provider ?? '').trim();
    return p ? p.slice(0, 14) : translateNav('sidebar.projectTree.defaultModel');
  }
  const tail = raw.includes('/') ? (raw.split('/').pop() ?? raw) : raw;
  const lower = tail.toLowerCase();

  const claudeMatch = /claude[-_](sonnet|opus|haiku)[-_](\d+)[.-](\d+)/i.exec(lower);
  if (claudeMatch) {
    const tier = claudeMatch[1].charAt(0).toUpperCase() + claudeMatch[1].slice(1);
    return `${tier} ${claudeMatch[2]}.${claudeMatch[3]}`;
  }
  const claudeOldMatch = /claude[-_](\d+)[.-](\d+)[-_](sonnet|opus|haiku)/i.exec(lower);
  if (claudeOldMatch) {
    const tier = claudeOldMatch[3].charAt(0).toUpperCase() + claudeOldMatch[3].slice(1);
    return `${tier} ${claudeOldMatch[1]}.${claudeOldMatch[2]}`;
  }
  const gptMatch = /^(gpt[-_][\d.]+(?:[-_](?:mini|nano|turbo|codex))?)/i.exec(lower);
  if (gptMatch) {
    return gptMatch[1].replace(/^gpt/i, 'GPT').replace(/_/g, '-');
  }
  const geminiCodenameMatch =
    /^gemini[-_]([\d.]+)[-_](carbon|neon|helium|hydrogen|argon)(?:[-_](xhigh|high|medium|low))?$/i.exec(
      lower,
    );
  if (geminiCodenameMatch) {
    const codename =
      geminiCodenameMatch[2]!.charAt(0).toUpperCase() +
      geminiCodenameMatch[2]!.slice(1).toLowerCase();
    const effortRaw = geminiCodenameMatch[3]?.toLowerCase();
    const effort =
      effortRaw === 'xhigh'
        ? ' (XHigh)'
        : effortRaw
          ? ` (${effortRaw.charAt(0).toUpperCase()}${effortRaw.slice(1)})`
          : '';
    return `Gemini ${codename}${effort}`;
  }
  const geminiMatch = /^gemini[-_]([\d.]+)(?:[-_](pro|flash[-_]?lite|flash))?(?:[-_](preview|exp|thinking))?$/i.exec(lower);
  if (geminiMatch) {
    const variant = geminiMatch[2]?.toLowerCase() ?? '';
    if (variant.includes('lite')) return `Gemini ${geminiMatch[1]} Flash Lite`;
    if (variant === 'flash') return `Gemini ${geminiMatch[1]} Flash`;
    if (variant === 'pro') return `Gemini ${geminiMatch[1]} Pro`;
    return `Gemini ${geminiMatch[1]}`;
  }
  const deepseekMatch = /^deepseek[-_](r\d+|v\d+(?:\.\d+)?)/i.exec(lower);
  if (deepseekMatch) {
    return `DeepSeek ${deepseekMatch[1].toUpperCase()}`;
  }

  return tail.length > 16 ? `${tail.slice(0, 15)}…` : tail;
}

/** 将会话底层 Agent 类型与具名 `providerId` 解析为人类可读短名（用于侧栏前置图标提示，严禁暴露裸 `ACP` 或枚举前缀）。 */
export function formatAgentDisplayLabel(
  harnessKind?: HarnessKind | string | null,
  harnesses: readonly HarnessInfo__Output[] = [],
  providerId?: string | null,
): string {
  const pid = (providerId ?? '').trim().toLowerCase();
  if (pid && pid !== 'acp' && pid !== 'generic-acp') {
    const byId = harnesses.find((h) => (h.id || '').trim().toLowerCase() === pid);
    const byIdName = byId?.displayName?.trim();
    if (byIdName) return byIdName;
    if (pid.startsWith('custom:')) {
      return pid.slice('custom:'.length) || translateNav('sidebar.projectTree.customAgent');
    }
    return pid;
  }
  const kind = String(harnessKind ?? '').trim();
  if (kind && kind !== 'HARNESS_KIND_ACP' && kind !== '2' && kind !== 'HARNESS_KIND_UNSPECIFIED' && kind !== '0') {
    const matched = harnesses.find((h) => String(h.kind) === kind);
    const displayName = matched?.displayName?.trim();
    if (displayName) return displayName;
  }
  switch (kind) {
    case 'HARNESS_KIND_BAMBOO':
    case '1':
      return 'Bamboo';
    case 'HARNESS_KIND_ANTIGRAVITY':
    case '3':
      return 'Antigravity';
    case 'HARNESS_KIND_PI':
    case '4':
      return 'Pi';
    case 'HARNESS_KIND_CLAUDE_CODE':
    case '5':
      return 'Claude Code';
    case 'HARNESS_KIND_CODEX':
    case '6':
      return 'Codex';
    default:
      return translateNav('sidebar.projectTree.agentFallback');
  }
}

/**
 * 检测会话最新回合中是否存在尚未作答的 `AskUserQuestion` / `ask_question` 交互式问答工具调用。
 *
 * @remarks
 * 同时覆盖流式进行中与非阻塞式已暂停等待用户答复（`status === 'completed'` 且尚未作答，或服务端
 * `SessionRuntimeState.waitingForDecision === true`）两类中间态，确保这类会话稳定进入侧边栏「需处理」分组。
 */
export function hasPendingTimelineDecision(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  pendingApprovals?: readonly PendingApproval__Output[],
  runtimeState?: Pick<
    SessionRuntimeState__Output,
    'waitingForDecision' | 'waitingDecisionTurnId'
  > | null,
  options?: {
    readonly submittedQuestionIds?: readonly string[];
    readonly dismissedQuestionToolIds?: ReadonlySet<string>;
  },
): boolean {
  if (
    pendingApprovals?.some((approval) => isAskUserQuestionToolName(approval.toolName))
  ) {
    return true;
  }
  const hasLocalSuppression = hasActiveLocalQuestionSuppression(committedTurns, activeTurn, {
    submittedQuestionIds: options?.submittedQuestionIds,
    dismissedQuestionToolIds: options?.dismissedQuestionToolIds,
    runtimeWaitingForDecision: runtimeState?.waitingForDecision,
    runtimeWaitingDecisionTurnId: runtimeState?.waitingDecisionTurnId,
  });
  if (hasLocalSuppression) {
    return hasPendingAskQuestionDecision(committedTurns, activeTurn, {
      submittedQuestionIds: options?.submittedQuestionIds,
      dismissedQuestionToolIds: options?.dismissedQuestionToolIds,
      runtimeWaitingForDecision: false,
      runtimeWaitingDecisionTurnId: runtimeState?.waitingDecisionTurnId,
    });
  }
  if (runtimeState?.waitingForDecision === true) {
    return true;
  }
  if (
    runtimeState?.waitingForDecision === false &&
    !activeTurn &&
    committedTurns[committedTurns.length - 1]?.status === 'aborted'
  ) {
    return false;
  }
  return hasPendingAskQuestionDecision(committedTurns, activeTurn, {
    submittedQuestionIds: options?.submittedQuestionIds,
    dismissedQuestionToolIds: options?.dismissedQuestionToolIds,
    runtimeWaitingForDecision: runtimeState?.waitingForDecision,
    runtimeWaitingDecisionTurnId: runtimeState?.waitingDecisionTurnId,
  });
}

/**
 * 将单条会话的置顶状态与互斥指示器映射为五级优先级分组标识：
 * - 已置顶（`isPinned === true`）→ 始终归属 `pinned`（已置顶），不受任何状态变更影响
 * - 未置顶且 `approval_needed` / `failed` → `attention`（需处理）
 * - 未置顶且 `running` → `running`（进行中）
 * - 未置顶且 `unread` → `completed_unread`（已完成待查看）
 * - 其余未置顶已读空闲 → 时间分桶（`today` / `week` / `earlier`）
 */
export function deriveSidebarStatusGroup(
  indicator: SidebarSessionIndicator,
  isPinned = false,
  timeBucket: 'today' | 'week' | 'earlier' = 'today',
): SidebarStatusGroup {
  if (isPinned) {
    return 'pinned';
  }
  if (indicator === 'approval_needed' || indicator === 'failed') {
    return 'attention';
  }
  if (indicator === 'running') {
    return 'running';
  }
  if (indicator === 'unread') {
    return 'completed_unread';
  }
  return timeBucket;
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
 * 解析会话摘要中服务端持久化的 `lastReadSeq` 序号。
 *
 * @internal
 */
export function parseLastReadSeq(session: Pick<SessionSummary__Output, 'lastReadSeq'>): number {
  return Number.parseInt(session.lastReadSeq || '0', 10) || 0;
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
  nodeId?: string | null,
): string {
  const alias = getLocalSessionAlias(localSessionAliases, nodeId, session.sessionId);
  if (alias) return alias;
  const title = session.title?.trim();
  if (title) return title;
  return translateNav('sidebar.projectTree.newChatFallback');
}

/**
 * 计算单条会话的克制已挂载项目或虚拟工作区微标。
 *
 * @remarks
 * - 若会话挂载命中的虚拟工作区非空，取权重最高的主工作区展示：`工作区名`（全部在区内）或 `工作区名 +N`（含区外额外项目）；
 * - 否则保持原有单仓/多仓展示（1 挂载显仓库名，N 挂载显 `<主仓名> +(N-1)`），自由对话返回 `null`。
 */
export function formatSessionMountBadge(
  session: SessionSummary__Output,
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
  workspacePresets: readonly WorkspacePreset__Output[] = [],
  registeredRepos: readonly RegisteredRepo__Output[] = [],
  precomputedMatches?: readonly SessionWorkspaceMatch[],
): {
  readonly label: string;
  readonly title: string;
  readonly kind: 'workspace' | 'project';
} | null {
  const mounts = resolveSessionMounts(session, projectsById);
  const matches =
    precomputedMatches ??
    (workspacePresets.length > 0
      ? matchSessionWorkspacePresets(session, projectsById, workspacePresets, registeredRepos)
      : []);

  if (matches.length > 0) {
    const primary = matches[0]!;
    const label = formatPrimaryWorkspaceBadgeLabel(primary);
    const mountLines =
      mounts.length > 0
        ? mounts.map((m) => `${m.mountAlias}: ${formatMountDisplayTarget(m)}`)
        : session.workspaceRoot
          ? [session.workspaceRoot]
          : [];
    return {
      label,
      title: mountLines.length > 0 ? `${primary.preset.name}\n${mountLines.join('\n')}` : primary.preset.name,
      kind: 'workspace',
    };
  }

  if (mounts.length === 1) {
    const primary = mounts[0];
    const displayTarget = formatMountDisplayTarget(primary);
    return {
      label: primary.mountAlias || extractProjectName(displayTarget),
      title: displayTarget,
      kind: 'project',
    };
  }
  if (mounts.length > 1) {
    const primaryName =
      mounts[0].mountAlias || extractProjectName(formatMountDisplayTarget(mounts[0]));
    return {
      label: `${primaryName} +${mounts.length - 1}`,
      title: mounts
        .map((m) => `${m.mountAlias}: ${formatMountDisplayTarget(m)}`)
        .join('\n'),
      kind: 'project',
    };
  }
  // 无挂载虚拟项目按自由对话处理；仅兼容存量未绑定 projectId 的旧单仓会话。
  if (!session.projectId && session.workspaceRoot) {
    return {
      label: extractProjectName(session.workspaceRoot),
      title: session.workspaceRoot,
      kind: 'project',
    };
  }
  return null;
}

/** 判断指定会话是否命中某个已登记项目库筛选芯片。 */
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

/** 对会话数组执行纯函数不可变排序（仅限对话维度置顶，兼容 `${nodeId}::${sessionId}` 与裸 `sessionId`）。 */
export function sortSessionsWithPins<
  T extends Pick<SessionSummary__Output, 'sessionId' | 'updatedUnixMs' | 'createdUnixMs'>,
>(
  sessions: readonly T[],
  pinnedSessionIds: readonly string[],
  nodeIdBySessionId?: Readonly<Record<string, string>>,
): T[] {
  const pinRank = new Map<string, number>();
  pinnedSessionIds.forEach((rawKey, index) => {
    if (!pinRank.has(rawKey)) {
      pinRank.set(rawKey, index);
    }
    const parsed = parseScopedSessionKey(rawKey);
    // 仅当持久化键本身为无节点裸键时填充裸 ID 回退，严禁多设备同名会话跨节点串秩。
    if (!parsed.nodeId && parsed.sessionId && !pinRank.has(parsed.sessionId)) {
      pinRank.set(parsed.sessionId, index);
    }
  });

  const lookupRank = (sid: string): number | undefined => {
    const nid = nodeIdBySessionId?.[sid];
    if (nid) {
      const scoped = makeScopedSessionKey(nid, sid);
      const scopedRank = pinRank.get(scoped);
      if (scopedRank !== undefined) return scopedRank;
    }
    return pinRank.get(sid);
  };

  return [...sessions].sort((a, b) => {
    const rankA = lookupRank(a.sessionId);
    const rankB = lookupRank(b.sessionId);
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

// 共享单条会话派生与过滤流水线，供状态优先级视图与虚拟工作区分组视图共同消费，确保指标与搜索语义 100% 一致。
function deriveFilteredSidebarItems(
  options: BuildSidebarStatusSectionsOptions,
): {
  readonly items: SidebarStatusSessionItem[];
  readonly pinRank: ReadonlyMap<string, number>;
} {
  const {
    sessions,
    sessionEntries,
    activeSessionId,
    activeSessionKey = null,
    isActiveTurnRunning = false,
    activeForegroundPhase = null,
    pendingApprovalBySession = {},
    pendingDecisionBySession = {},
    sessionReadSeq = {},
    pinnedSessionIds = [],
    pinOverrides,
    localSessionAliases = {},
    projectsById = {},
    projectsByNode,
    workspacePresets = [],
    workspacePresetsByNode,
    registeredRepos = [],
    registeredReposByNode,
    query = '',
    kindFilter = 'all',
    filterRepo = null,
    subSessionsByParentId = {},
    activeSessionPendingApprovals = [],
    nodeIdBySessionId = {},
    deviceAliasByNodeId = {},
    nowUnixMs = Date.now(),
  } = options;

  const normalizedQuery = query.trim().toLowerCase();
  const items: SidebarStatusSessionItem[] = [];

  // 预建各节点路径反查索引，避免逐条会话重复扫描 registeredRepos
  const defaultRepoPathMap =
    registeredRepos.length > 0 ? buildRepoIdByPathMap(registeredRepos) : undefined;
  const repoPathMapByNode = new Map<string, ReadonlyMap<string, string>>();
  if (registeredReposByNode) {
    for (const [nid, repos] of Object.entries(registeredReposByNode)) {
      if (repos.length > 0) {
        repoPathMapByNode.set(nid, buildRepoIdByPathMap(repos));
      }
    }
  }

  const resolvedEntries =
    sessionEntries ??
    sessions.map((session) => ({
      session,
      nodeId: nodeIdBySessionId[session.sessionId] || undefined,
    }));

  for (const entry of resolvedEntries) {
    const { session } = entry;
    if (isSubSessionSummary(session)) {
      continue;
    }

    const sessionNodeId = entry.nodeId || nodeIdBySessionId[session.sessionId] || undefined;
    const scopedKey = sessionNodeId
      ? makeScopedSessionKey(sessionNodeId, session.sessionId)
      : session.sessionId;
    const nodeProjectsById =
      (sessionNodeId ? projectsByNode?.[sessionNodeId] : undefined) ?? projectsById;
    const nodePresets =
      (sessionNodeId ? workspacePresetsByNode?.[sessionNodeId] : undefined) ?? workspacePresets;
    const nodeRepos =
      (sessionNodeId ? registeredReposByNode?.[sessionNodeId] : undefined) ?? registeredRepos;
    const nodeRepoPathMap =
      (sessionNodeId ? repoPathMapByNode.get(sessionNodeId) : undefined) ?? defaultRepoPathMap;

    const matchedWorkspaces =
      nodePresets.length > 0
        ? matchSessionWorkspacePresets(
            session,
            nodeProjectsById,
            nodePresets,
            nodeRepos,
            nodeRepoPathMap,
          )
        : [];
    const mountBadge = formatSessionMountBadge(
      session,
      nodeProjectsById,
      nodePresets,
      nodeRepos,
      matchedWorkspaces,
    );
    const hasProject = mountBadge !== null;

    if (kindFilter === 'free' && hasProject) {
      continue;
    }
    if (kindFilter === 'project' && !hasProject) {
      continue;
    }
    if (!matchesRepoFilter(session, filterRepo, nodeProjectsById)) {
      continue;
    }

    const displayTitle = resolveSessionDisplayTitle(session, localSessionAliases, sessionNodeId);
    const mounts = resolveSessionMounts(session, nodeProjectsById);
    const modelLabel = formatCompactModelLabel(session.modelId, session.modelProvider);
    const deviceAliasForSearch = sessionNodeId ? (deviceAliasByNodeId[sessionNodeId] ?? '') : '';

    if (normalizedQuery) {
      const haystacks = [
        displayTitle,
        session.title ?? '',
        session.workspaceRoot ?? '',
        mountBadge?.label ?? '',
        session.modelId ?? '',
        modelLabel,
        deviceAliasForSearch,
        ...matchedWorkspaces.map((m) => m.preset.name),
        ...(session.tags ?? []).map((t) => t.name),
        ...mounts.flatMap((m) => [m.mountAlias, formatMountDisplayTarget(m)]),
      ];
      const matched = haystacks.some((h) => h.toLowerCase().includes(normalizedQuery));
      if (!matched) continue;
    }

    const isActiveMatch = activeSessionKey
      ? activeSessionKey.sessionId === session.sessionId &&
        (!sessionNodeId || activeSessionKey.nodeId === sessionNodeId)
      : session.sessionId === activeSessionId;

    const children = subSessionsByParentId[session.sessionId] ?? [];
    const activeSubSessionCount = children.filter((child) => isSubSessionActive(child)).length;
    const subWaitingApprovalCount = children.filter(
      (child) =>
        (child.subsessionState || '').trim().toLowerCase() === 'waiting_approval' ||
        (pendingApprovalBySession[child.sessionId] ?? 0) > 0,
    ).length;
    const snapshotSubApprovalCount = isActiveMatch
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

    const effectiveForegroundPhase =
      isActiveMatch &&
      activeForegroundPhase &&
      activeForegroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
        ? activeForegroundPhase
        : session.foregroundPhase;
    const isWaitingAsync =
      effectiveForegroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
      String(effectiveForegroundPhase ?? '') === '4';
    // 若 SubAgent 或派生子会话仍在后台运行（WAITING_ASYNC / activeSubSessionCount > 0），
    // 即使主对话本段已停下，侧边栏仍必须维持「进行中」而非误判为绿色已完成待查看或空闲；
    // Inline 尾部隐藏与随时直发由 ActiveTurnTail / ComposerBar 按 WAITING_ASYNC 独立控制。
    const isStreaming =
      session.turnStatus === 'TURN_STATUS_RUNNING' ||
      (isActiveMatch && isActiveTurnRunning) ||
      isWaitingAsync ||
      activeSubSessionCount > 0;
    const isFailed = session.turnStatus === 'TURN_STATUS_FAILED';
    const effectiveReadSeq = Math.max(
      getSessionReadSeq(sessionReadSeq, sessionNodeId, session.sessionId),
      parseLastReadSeq(session),
    );
    const effectivePendingDecisionCount = Math.max(
      pendingDecisionBySession[session.sessionId] ?? 0,
      session.waitingForDecision ? 1 : 0,
    );
    const indicator = deriveSidebarSessionIndicator({
      sessionId: session.sessionId,
      activeSessionId: isActiveMatch ? session.sessionId : null,
      pendingApprovalCount: effectivePendingApprovalCount,
      pendingDecisionCount: effectivePendingDecisionCount,
      isStreaming,
      isFailed,
      latestSeq: parseLatestSeq(session),
      lastReadSeq: effectiveReadSeq,
    });

    const explicitPinOverride =
      pinOverrides !== undefined
        ? (pinOverrides[scopedKey] ?? pinOverrides[session.sessionId])
        : undefined;
    const isPinned =
      explicitPinOverride !== undefined
        ? explicitPinOverride
        : Boolean(session.pinned) ||
          isSessionPinned(pinnedSessionIds, sessionNodeId, session.sessionId);
    const tsMs = parseSessionTimestamp(session);
    const timeBucket = resolveSessionTimeBucket(tsMs, nowUnixMs);
    const group = deriveSidebarStatusGroup(indicator, isPinned, timeBucket);

    items.push({
      session,
      ...(sessionNodeId ? { nodeId: sessionNodeId } : {}),
      scopedKey,
      displayTitle,
      indicator,
      group,
      isPinned,
      mountBadge,
      ...(matchedWorkspaces.length > 0 ? { matchedWorkspaces } : {}),
      activeSubSessionCount,
      hasSubSessionWaitingApproval,
      modelLabel,
      relativeTimeLabel: formatRelativeSessionTime(tsMs, nowUnixMs),
    });
  }

  const pinRank = new Map<string, number>();
  pinnedSessionIds.forEach((rawKey, index) => {
    if (!pinRank.has(rawKey)) pinRank.set(rawKey, index);
    const parsed = parseScopedSessionKey(rawKey);
    // 仅当持久化键本身为无节点裸键时填充裸 ID 回退，严禁 node1::s1 的排序位次泄漏至 node2 的同 ID 服务端置顶会话。
    if (!parsed.nodeId && parsed.sessionId && !pinRank.has(parsed.sessionId)) {
      pinRank.set(parsed.sessionId, index);
    }
  });

  return { items, pinRank };
}

function comparePinnedOrder(
  a: SidebarStatusSessionItem,
  b: SidebarStatusSessionItem,
  pinRank: ReadonlyMap<string, number>,
): number {
  const rankA =
    (a.scopedKey ? pinRank.get(a.scopedKey) : undefined) ?? pinRank.get(a.session.sessionId);
  const rankB =
    (b.scopedKey ? pinRank.get(b.scopedKey) : undefined) ?? pinRank.get(b.session.sessionId);
  const hasA = rankA !== undefined;
  const hasB = rankB !== undefined;
  if (hasA !== hasB) return hasA ? -1 : 1;
  if (hasA && hasB && rankA !== rankB) return rankA - rankB;
  return parseSessionTimestamp(b.session) - parseSessionTimestamp(a.session);
}

/**
 * 按五级优先级构建 Sidebar 分组视图：
 * 1. `已置顶`（最高优先级：所有已置顶会话无论处于何种状态均常驻最前，不跳入下方状态分组）
 * 2. `需处理`（未置顶的待审批 / 待用户决策 / 已失败会话）
 * 3. `进行中`（未置顶的正在流式输出或执行任务的会话）
 * 4. `已完成待查看`（未置顶的后台新完成且尚未查看）
 * 5. 稳定时间轴（`今天` → `近 7 天` → `更早`）
 */
export function buildSidebarStatusSections(
  options: BuildSidebarStatusSectionsOptions,
): SidebarStatusSection[] {
  const { items, pinRank } = deriveFilteredSidebarItems(options);
  const buckets: Record<SidebarStatusGroup, SidebarStatusSessionItem[]> = {
    pinned: [],
    attention: [],
    running: [],
    completed_unread: [],
    today: [],
    week: [],
    earlier: [],
  };

  for (const item of items) {
    buckets[item.group as SidebarStatusGroup].push(item);
  }

  // 1. 已置顶：按 pinnedSessionIds 顺序固定排列（优先按复合身份匹配，防跨节点同 ID 碰撞），其余按更新时间倒序
  buckets.pinned.sort((a, b) => comparePinnedOrder(a, b, pinRank));

  // 2. 需处理：按 待审批/待决策 > 已失败，同级按名称确定性 hash 排序（避免随时间戳跳动）
  buckets.attention.sort((a, b) => {
    if (a.indicator !== b.indicator) {
      return ATTENTION_PRIORITY[a.indicator] - ATTENTION_PRIORITY[b.indicator];
    }
    return compareByStableNameHash(a, b);
  });

  // 3. 进行中：按名称确定性 hash 排序（避免多任务并发流式更新时顺序来回跳动）
  buckets.running.sort(compareByStableNameHash);

  // 4. 已完成待查看：按名称确定性 hash 排序（保持稳定顺序）
  buckets.completed_unread.sort(compareByStableNameHash);

  // 5. 今天 / 近 7 天 / 更早：各自按更新时间倒序
  for (const key of ['today', 'week', 'earlier'] as const) {
    buckets[key].sort(
      (a, b) => parseSessionTimestamp(b.session) - parseSessionTimestamp(a.session),
    );
  }

  const sections: SidebarStatusSection[] = [];
  for (const id of [
    'pinned',
    'attention',
    'running',
    'completed_unread',
    'today',
    'week',
    'earlier',
  ] as const) {
    if (buckets[id].length > 0) {
      sections.push({
        id,
        kind: 'status',
        label: getStatusSectionLabel(id),
        items: buckets[id],
      });
    }
  }
  return sections;
}

/**
 * 按虚拟工作区构建 Sidebar 多对多分组视图：
 * - 只要会话挂载项目命中某个虚拟工作区中至少 1 个项目，即同时归入该工作区分组（支持跨多个工作区并存展示）；
 * - 置顶会话留在各自工作区组内置顶，其余按状态紧急度与更新时间倒序；
 * - 无命中会话的空工作区隐藏；未命中任何虚拟工作区的会话拆分为「其他项目」与「自由对话」两个兜底组。
 */
export function buildSidebarWorkspaceSections(
  options: BuildSidebarStatusSectionsOptions,
): SidebarStatusSection[] {
  const { items, pinRank } = deriveFilteredSidebarItems(options);

  interface WorkspaceBucket {
    readonly id: SidebarWorkspaceGroupId;
    readonly preset: WorkspacePreset__Output;
    readonly nodeId?: string;
    readonly items: SidebarStatusSessionItem[];
    latestTs: number;
  }

  const workspaceBuckets = new Map<string, WorkspaceBucket>();
  const ungroupedProjectItems: SidebarStatusSessionItem[] = [];
  const freeChatItems: SidebarStatusSessionItem[] = [];

  for (const item of items) {
    const matches = item.matchedWorkspaces ?? [];
    if (matches.length === 0) {
      if (item.mountBadge !== null) {
        ungroupedProjectItems.push(item);
      } else {
        freeChatItems.push(item);
      }
      continue;
    }

    const itemTs = parseSessionTimestamp(item.session);
    for (const match of matches) {
      const wsId = (match.preset.workspaceId || match.preset.name).trim();
      const bucketId: SidebarWorkspaceGroupId = item.nodeId
        ? `ws:${item.nodeId}::${wsId}`
        : `ws:${wsId}`;
      let bucket = workspaceBuckets.get(bucketId);
      if (!bucket) {
        bucket = {
          id: bucketId,
          preset: match.preset,
          ...(item.nodeId ? { nodeId: item.nodeId } : {}),
          items: [],
          latestTs: itemTs,
        };
        workspaceBuckets.set(bucketId, bucket);
      }
      bucket.items.push(item);
      if (itemTs > bucket.latestTs) {
        bucket.latestTs = itemTs;
      }
    }
  }

  const sortWorkspaceGroupItems = (list: SidebarStatusSessionItem[]) => {
    list.sort((a, b) => {
      if (a.isPinned !== b.isPinned) {
        return a.isPinned ? -1 : 1;
      }
      if (a.isPinned && b.isPinned) {
        return comparePinnedOrder(a, b, pinRank);
      }
      const priorityDiff = ATTENTION_PRIORITY[a.indicator] - ATTENTION_PRIORITY[b.indicator];
      if (priorityDiff !== 0) return priorityDiff;
      const tsDiff = parseSessionTimestamp(b.session) - parseSessionTimestamp(a.session);
      if (tsDiff !== 0) return tsDiff;
      return a.session.sessionId.localeCompare(b.session.sessionId);
    });
  };

  const orderedWorkspaceBuckets = [...workspaceBuckets.values()].sort((a, b) => {
    const pinnedA = Boolean(a.preset.pinned);
    const pinnedB = Boolean(b.preset.pinned);
    if (pinnedA !== pinnedB) return pinnedA ? -1 : 1;
    if (a.latestTs !== b.latestTs) return b.latestTs - a.latestTs;
    const nameDiff = (a.preset.name ?? '').localeCompare(b.preset.name ?? '');
    if (nameDiff !== 0) return nameDiff;
    return a.id.localeCompare(b.id);
  });

  const workspaceSections: SidebarStatusSection[] = [];
  for (const bucket of orderedWorkspaceBuckets) {
    if (bucket.items.length === 0) continue;
    sortWorkspaceGroupItems(bucket.items);
    workspaceSections.push({
      id: bucket.id,
      kind: 'workspace',
      label: bucket.preset.name.trim(),
      items: bucket.items,
      workspacePreset: bucket.preset,
      ...(bucket.nodeId ? { workspaceNodeId: bucket.nodeId } : {}),
    });
  }

  const fallbackSections: SidebarStatusSection[] = [];
  if (ungroupedProjectItems.length > 0) {
    sortWorkspaceGroupItems(ungroupedProjectItems);
    fallbackSections.push({
      id: 'ungrouped_projects',
      kind: 'fallback',
      label: translateNav('sidebar.projectTree.sections.ungrouped_projects'),
      items: ungroupedProjectItems,
    });
  }

  if (freeChatItems.length > 0) {
    sortWorkspaceGroupItems(freeChatItems);
    fallbackSections.push({
      id: 'free_chats',
      kind: 'fallback',
      label: translateNav('sidebar.projectTree.sections.free_chats'),
      items: freeChatItems,
    });
  }

  return orderWorkspaceSectionsByCustomOrder(
    workspaceSections,
    fallbackSections,
    options.sidebarWorkspaceOrder,
  );
}

/**
 * 统计各会话类型（全部 / 自由对话 / 项目）计数，供顶部三段切换器展示。
 */
export function countSidebarSessionKinds(
  sessions: readonly SessionSummary__Output[],
  projectsById: Readonly<Record<string, ProjectSummary__Output>> = {},
): { readonly all: number; readonly free: number; readonly project: number } {
  let all = 0;
  let free = 0;
  let project = 0;
  for (const session of sessions) {
    if (isSubSessionSummary(session)) continue;
    all += 1;
    if (formatSessionMountBadge(session, projectsById) !== null) {
      project += 1;
    } else {
      free += 1;
    }
  }
  return { all, free, project };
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

/**
 * `[Renderer]` 会话时间线活动步骤、Git 元数据、不可变回合与视图状态核心领域模型。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型、只读常量映射及空状态工厂函数 {@link createEmptySessionViewState}，
 * 供时间线分类器、增量归约器、快照水合器以及上层 React 组件共享。
 */

import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type {
  ApprovalDecisionKind,
  ApprovalExecution__Output,
  SessionRuntimeState__Output,
  AttachmentContentBlock__Output,
  AttachmentKind,
  HarnessCapabilities__Output,
  PendingApproval__Output,
  QuickShellContentBlock__Output,
  SessionConfigOption__Output,
  SessionPlanSnapshot__Output,
  SessionSummary__Output,
  SlashCommandInfo__Output,
  ToolInvocationMeta__Output,
  TurnAttachmentInput,
} from '@shared/types/index';

// ==============================
// 乐观回合临时标识辅助
// ==============================

/** 前端立即乐观发送在收到 Daemon 真实 `turnId` 前分配的临时回合 ID 前缀。 */
export const OPTIMISTIC_TURN_ID_PREFIX = 'optimistic-turn-';

/** 为指定客户端幂等命令 ID 构造前端本地临时乐观回合 ID。 */
export function makeOptimisticTurnId(clientCmdId: string): string {
  return `${OPTIMISTIC_TURN_ID_PREFIX}${clientCmdId.trim()}`;
}

/** 判断指定回合 ID 是否为尚未绑定 Daemon 权威 ID 的本地临时乐观回合 ID。 */
export function isOptimisticTurnId(turnId?: string | null): boolean {
  return Boolean(turnId && turnId.startsWith(OPTIMISTIC_TURN_ID_PREFIX));
}

/** 判断指定回合是否仍包含尚未被服务端权威事件接管的本地乐观用户消息。 */
export function hasOptimisticUserItem(turn?: TimelineTurn | null): boolean {
  return Boolean(
    turn &&
      turn.items.some((item) => item.kind === 'user' && item.optimistic === true),
  );
}

// ==============================
// 活动动词标签与 Diff 统计模型
// ==============================

/**
 * 统一时间线活动步骤的标准化动词分类标识（对应 `design/0006`）。
 */
export type ActivityVerbKind =
  | 'thinking'
  | 'read'
  | 'search'
  | 'edit'
  | 'exec'
  | 'plan'
  | 'subagent'
  | 'subsession'
  | 'git_commit'
  | 'git_push'
  | 'git_switch_repo'
  | 'approval'
  | 'question'
  | 'tool';

/**
 * 活动动词对应的进行态与完成态双态中文展示文案。
 */
export interface ActivityVerbLabel {
  /** 工具或步骤处于运行中时显示的进行态标签（如 `'读取中'`）。 */
  readonly active: string;
  /** 工具或步骤完成后显示的完成态标签（如 `'已读取'`）。 */
  readonly done: string;
}

/**
 * 读取 `chat` 命名空间的本地化文案（支持运行时热切换语种）。
 *
 * @internal
 */
export function tChat(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(key, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

const ACTIVITY_VERB_KINDS: readonly ActivityVerbKind[] = [
  'thinking',
  'read',
  'search',
  'edit',
  'exec',
  'plan',
  'subagent',
  'subsession',
  'git_commit',
  'git_push',
  'git_switch_repo',
  'approval',
  'question',
  'tool',
];

/**
 * 按当前生效语言动态获取标准化活动动词的双态标签。
 */
export function getActivityVerbLabel(verb: ActivityVerbKind): ActivityVerbLabel {
  return {
    active: tChat(`activity.verbs.${verb}.active`),
    done: tChat(`activity.verbs.${verb}.done`),
  };
}

/**
 * 插件工具步骤的语义中性 Lucide 图标种类（`design/0052` ADR：仍保持中性 `text-muted-foreground` 着色）。
 */
export type PluginToolIconKind =
  | 'git-pull-request'
  | 'circle-dot'
  | 'git-commit-horizontal'
  | 'git-branch'
  | 'message-square'
  | 'shield-check'
  | 'puzzle';

/**
 * 解析步骤活动动词展示标签：
 * - 若携带 `verbI18nKey`（如插件工具专属动词），实时按当前生效语言动态翻译；
 * - 若为标准内置动词标签则随当前界面语言实时重译，自定义标签保持原样。
 */
export function resolveLocalizedVerbLabel(
  verb: ActivityVerbKind,
  stored?: ActivityVerbLabel | null,
  verbI18nKey?: string | null,
): ActivityVerbLabel {
  const cleanKey = (verbI18nKey ?? '').trim();
  if (cleanKey) {
    return {
      active: tChat(`${cleanKey}.active`),
      done: tChat(`${cleanKey}.done`),
    };
  }
  const current = getActivityVerbLabel(verb);
  if (!stored) return current;
  const zhActive = String(rendererI18n.t(`activity.verbs.${verb}.active`, { ns: 'chat', lng: 'zh-CN' }));
  const zhDone = String(rendererI18n.t(`activity.verbs.${verb}.done`, { ns: 'chat', lng: 'zh-CN' }));
  const enActive = String(rendererI18n.t(`activity.verbs.${verb}.active`, { ns: 'chat', lng: 'en-US' }));
  const enDone = String(rendererI18n.t(`activity.verbs.${verb}.done`, { ns: 'chat', lng: 'en-US' }));
  const isStandardActive = stored.active === zhActive || stored.active === enActive;
  const isStandardDone = stored.done === zhDone || stored.done === enDone;
  return {
    active: isStandardActive ? current.active : stored.active,
    done: isStandardDone ? current.done : stored.done,
  };
}

/**
 * 标准化活动动词 {@link ActivityVerbKind} 到本地化双态文案 {@link ActivityVerbLabel} 的动态只读映射表。
 */
export const ACTIVITY_VERB_LABELS: Readonly<Record<ActivityVerbKind, ActivityVerbLabel>> = (() => {
  const map = {} as Record<ActivityVerbKind, ActivityVerbLabel>;
  for (const verb of ACTIVITY_VERB_KINDS) {
    Object.defineProperty(map, verb, {
      enumerable: true,
      get: () => getActivityVerbLabel(verb),
    });
  }
  return Object.freeze(map);
})();

/**
 * 文件编辑或提交产出的行级变更统计信息。
 */
export interface DiffStats {
  /** 新增代码行数（`+N`）。 */
  readonly added: number;
  /** 删除代码行数（`-M`）。 */
  readonly removed: number;
}

// ==============================
// Git 专项事件元数据模型
// ==============================

/**
 * 单条 Git 传输/打包阶段进度快照（来自 `Counting / Compressing / Writing / Resolving` 等输出）。
 */
export interface GitProgressStage {
  /** 阶段标识键。 */
  readonly key:
    | 'enumerating'
    | 'counting'
    | 'compressing'
    | 'writing'
    | 'resolving'
    | 'receiving'
    | 'updating'
    | 'finding';
  /** 面向用户的中文阶段标签（如 `'统计对象'`、`'压缩对象'`、`'上传对象'`）。 */
  readonly label: string;
  /** 当前已完成数量。 */
  readonly current: number;
  /** 当前阶段总数量。 */
  readonly total: number;
  /** 当前阶段完成百分比（`0`–`100`）。 */
  readonly percent: number;
  /** 当前阶段是否已完成。 */
  readonly done: boolean;
  /** 可选附加指标（如 `'5.56 KiB · 2.78 MiB/s'`）。 */
  readonly detail?: string;
}

/**
 * 提交命令内提取的变更文件清单条目（来自 `create mode` / `delete mode` / `rename`）。
 */
export interface GitCommitFileEntry {
  /** 变更类型。 */
  readonly status: 'added' | 'deleted' | 'renamed' | 'modified';
  /** 相对仓库根目录的文件路径。 */
  readonly path: string;
}

/** 推送引用变更语义分类（提交更新 / 新建分支 / 标签 / 删除引用 / 强制更新 / 已是最新）。 */
export type GitPushRefKind =
  | 'commit'
  | 'new_branch'
  | 'tag'
  | 'deleted'
  | 'force_update'
  | 'up_to_date';

/** 单条按项目/引用拆分的推送结果（供多项目批量推送或单仓多引用推送使用，见 BUG 0101）。 */
export interface GitPushTargetEntry {
  /** 所属仓库目录名称（可选）。 */
  readonly repo?: string;
  /** 推送远端名称（如 `'origin'`）。 */
  readonly remote: string;
  /** 推送目标分支或标签名。 */
  readonly branch: string;
  /** 推送引用变更类型。 */
  readonly refKind: GitPushRefKind;
  /** 提交范围区间（如 `'9955ef9..a48117f'`）。 */
  readonly refRange?: string;
  /** 远端地址（可选）。 */
  readonly remoteUrl?: string;
  /** 本条推送涉及的提交数量（纯标签/删除/最新为 `0`）。 */
  readonly commitCount: number;
  /** 该段独立的 Git 传输进度阶段（可选）。 */
  readonly progressStages?: readonly GitProgressStage[];
  /** 该段综合完成百分比（`0`–`100`，可选）。 */
  readonly overallPercent?: number;
  /** 该段传输体积与速率摘要（可选）。 */
  readonly transferSummary?: string;
}

/** 多项目批量提交时的单个仓库提交条目（见 BUG 0101）。 */
export interface GitCommitBatchEntry {
  readonly hash: string;
  readonly shortHash: string;
  readonly summary: string;
  readonly repo?: string;
  readonly branch?: string;
  readonly filesChanged?: number;
  readonly insertions?: number;
  readonly deletions?: number;
  readonly changedFiles?: readonly GitCommitFileEntry[];
  readonly inlinePush?: GitInlinePushSummary;
}

/**
 * 同一命令串联 `git commit && git push` 时提取的内联推送摘要与进度。
 */
export interface GitInlinePushSummary {
  /** 推送远端名称（如 `'origin'`）。 */
  readonly remote?: string;
  /** 推送目标分支（如 `'master'`）。 */
  readonly branch?: string;
  /** 推送引用类型（可选）。 */
  readonly refKind?: GitPushRefKind;
  /** 远端地址（可选，已清洗前缀）。 */
  readonly remoteUrl?: string;
  /** 提交范围区间（如 `'9955ef9..a48117f'`）。 */
  readonly refRange?: string;
  /** 提取到的各 Git 传输/远端处理阶段快照。 */
  readonly progressStages: readonly GitProgressStage[];
  /** 综合完成百分比（`0`–`100`）。 */
  readonly overallPercent: number;
  /** 传输体积与速率或对象总数摘要（如 `'5.56 KiB · 2.78 MiB/s'`）。 */
  readonly transferSummary?: string;
  /** 多项目串联提交并推送时的各仓推送明细（可选）。 */
  readonly entries?: readonly GitPushTargetEntry[];
}

/**
 * 从 `git commit` 工具调用或命令输出提取的结构化提交元数据。
 */
export interface GitCommitMetadata {
  /** 完整 40 位或提取到的提交哈希；未知时为空串 `''`。 */
  readonly hash: string;
  /** 7 位短提交哈希；未知时为空串 `''`。 */
  readonly shortHash: string;
  /** 提交首行摘要标题；无法提取时回退为 `'提交变更'`。 */
  readonly summary: string;
  /** 所属仓库目录名称（可选）。 */
  readonly repo?: string;
  /** 提交所在分支名称（可选）。 */
  readonly branch?: string;
  /** 本次提交涉及的变更文件数量（可选）。 */
  readonly filesChanged?: number;
  /** 本次提交总计新增行数（可选）。 */
  readonly insertions?: number;
  /** 本次提交总计删除行数（可选）。 */
  readonly deletions?: number;
  /** 从 `create/delete/rename` 行提取的变更文件清单（可选）。 */
  readonly changedFiles?: readonly GitCommitFileEntry[];
  /** 同命令串联 `git push` 时附带的进度与远端推送结果（可选）。 */
  readonly inlinePush?: GitInlinePushSummary;
  /** 多项目批量提交时按仓库拆分的结构化提交条目（单仓库提交缺省）。 */
  readonly entries?: readonly GitCommitBatchEntry[];
}

/**
 * 单次 `git push` 包含的提交列表条目摘要。
 */
export interface GitPushCommitEntry {
  /** 7 位短提交哈希（缺失时回退为 `'-------'`）。 */
  readonly shortHash: string;
  /** 提交摘要信息。 */
  readonly summary: string;
  /** 该提交涉及的文件数量（可选）。 */
  readonly filesChanged?: number;
}

/**
 * 从 `git push` 工具调用或命令输出提取的推送元数据。
 */
export interface GitPushMetadata {
  /** 推送远端名称（如 `'origin'`）。 */
  readonly remote: string;
  /** 目标分支名称（如 `'main'`）。 */
  readonly branch: string;
  /** 本次推送涵盖的提交总数。 */
  readonly commitCount: number;
  /** 解析到的提交明细列表；若命令行输出未附带列表则为空数组。 */
  readonly commits: readonly GitPushCommitEntry[];
  /** 所属仓库目录名称（可选）。 */
  readonly repo?: string;
  /** 远端地址（可选）。 */
  readonly remoteUrl?: string;
  /** 提交范围区间（如 `'9955ef9..a48117f'`）。 */
  readonly refRange?: string;
  /** 解析到的 Git 传输与远端校验阶段进度列表（可选）。 */
  readonly progressStages?: readonly GitProgressStage[];
  /** 综合完成百分比（`0`–`100`，可选）。 */
  readonly overallPercent?: number;
  /** 传输体积与速率或对象总数摘要（可选）。 */
  readonly transferSummary?: string;
  /** 本次推送引用类型（默认 `'commit'`；识别 `[new tag]`、`[new branch]`、`[deleted]`、`force_update`、`up_to_date`）。 */
  readonly refKind?: GitPushRefKind;
  /** 多项目或多引用批量推送时的结构化条目集合（单项目单引用缺省）。 */
  readonly entries?: readonly GitPushTargetEntry[];
}

/**
 * 切换仓库、分支或 Git Worktree 时提取的上下文变更元数据。
 */
export interface GitSwitchRepoMetadata {
  /** 切换前的源仓库名称（可选）。 */
  readonly fromRepo?: string;
  /** 切换后的目标仓库名称。 */
  readonly toRepo: string;
  /** 切换前的源分支名称（可选）。 */
  readonly fromBranch?: string;
  /** 切换后的目标分支名称（可选）。 */
  readonly toBranch?: string;
  /** 关联的目标 Git Worktree 绝对路径（可选）。 */
  readonly worktreePath?: string;
}

/**
 * 时间线中三类 Git 专项事件的辨析联合类型。
 *
 * @remarks
 * 调用方应通过判别字段 `kind` 执行穷尽分支匹配：
 * - `'git_commit'`：携带 {@link GitCommitMetadata}；
 * - `'git_push'`：携带 {@link GitPushMetadata}；
 * - `'git_switch_repo'`：携带 {@link GitSwitchRepoMetadata}。
 */
export type GitEventMetadata =
  | { readonly kind: 'git_commit'; readonly commit: GitCommitMetadata }
  | { readonly kind: 'git_push'; readonly push: GitPushMetadata }
  | { readonly kind: 'git_switch_repo'; readonly switchRepo: GitSwitchRepoMetadata };

/**
 * 从子代理委派类工具调用（如 `invoke_subagent`、`spawn_agent`、`Agent`、`Task`、`spawn_subsession`）
 * 提取的结构化展示元数据，供时间线步骤与实况看板协同消费。
 */
export interface SubagentStepMetadata {
  /** 子代理角色或展示标题（如 `'Codebase Researcher'`）。 */
  readonly role?: string;
  /** 子代理类型或预设名称（如 `'research'`、`'self'`、`'explore'`）。 */
  readonly agentType?: string;
  /** 委派任务指令或摘要说明。 */
  readonly prompt?: string;
  /** 指定运行的模型名称（可选，已剔除 inherit/default 等占位词）。 */
  readonly model?: string;
  /** 委派入参是否显式声明继承父会话模型（如 `Model: "inherit"`）。 */
  readonly inheritModel?: boolean;
  /** 从返回载荷提取出的关联子代理或子会话标识（如 `conversationId`、`agentId`、`subSessionId`）。 */
  readonly childId?: string;
  /** 子会话是否启用隔离 Git 工作树（仅 `subsession` 派生时有效）。 */
  readonly isolatedWorktree?: boolean;
}

/**
 * 外部 ACP 只读子代理内部产生的单条轻量实时活动记录。
 */
export interface ExternalSubagentActivityStep {
  /** 条目唯一标识（用于同 `itemId` / `toolCallId` 增量合并）。 */
  readonly id: string;
  /** 活动类型：思考、正文输出、工具调用或跨会话消息。 */
  readonly kind: 'thinking' | 'text' | 'tool_call' | 'message';
  /** 工具调用 ID（仅 `kind === 'tool_call'` 时存在）。 */
  readonly toolCallId?: string;
  /** 原始工具名称（仅 `kind === 'tool_call'` 时存在）。 */
  readonly toolName?: string;
  /** 原始工具入参 JSON（用于 `toolCallCompleted` 保留开始时的目标路径与参数摘要）。 */
  readonly inputJson?: string;
  /** 面向人类阅读的活动标题（如 `'已读取 src/app.tsx'` 或 `'跨会话消息'`）。 */
  readonly label: string;
  /** 可选正文、参数或输出结果摘要。 */
  readonly detail?: string;
  /** 工具执行状态（仅 `kind === 'tool_call'` 时存在）。 */
  readonly status?: 'running' | 'completed';
  /** 是否执行失败。 */
  readonly isError?: boolean;
  /** 执行耗时（毫秒，可选）。 */
  readonly durationMs?: number;
  /** 事件时间戳（Unix 毫秒）。 */
  readonly timestampUnixMs: number;
}

/**
 * 渲染层维护的外部 ACP 只读子代理状态快照与隔离活动流（`design/0038`）。
 */
export interface ExternalSubagentState {
  /** 子代理唯一标识（L1 `childSessionId` 或 L2 `meta:<toolCallId>`）。 */
  readonly subagentId: string;
  /** 多级嵌套子代理的直接父子代理 ID；由顶层父会话派生时为空串。 */
  readonly parentSubagentId: string;
  /** 关联的父工具调用 ID（L2 或 L1 SessionReference 锚点）。 */
  readonly parentToolCallId: string;
  /** 后端识别层级（`'acp_native' | 'meta_transcript' | 'heuristic'` 等）。 */
  readonly recognitionTier: string;
  /** 子代理展示标题。 */
  readonly title: string;
  /** 子代理职责或当前任务说明。 */
  readonly description: string;
  /** 规范化前台状态（`'running' | 'idle' | 'requires_action' | 'unknown' | ''`）。 */
  readonly state: string;
  /** 底层代理是否授权客户端独立取消该子代理。 */
  readonly canCancel: boolean;
  /** 子代理有效工作目录（可选）。 */
  readonly cwd: string;
  /** 子代理实际使用或声明的模型标识（可选，由 Daemon 权威透传）。 */
  readonly modelId?: string;
  /** 子代理模型对应的供应方标识（可选）。 */
  readonly modelProvider?: string;
  /** 首次观测到该子代理的时间戳（Unix 毫秒）。 */
  readonly createdUnixMs: number;
  /** 最近一次状态或活动更新时间戳（Unix 毫秒）。 */
  readonly updatedUnixMs: number;
  /** 隔离缓存的子代理内部实时活动摘要（用于小卡片与看板单行展示）。 */
  readonly activities: readonly ExternalSubagentActivityStep[];
  /** 与主对话完全同构的标准时间线条目序列（供只读子代理对话视图 100% 复用 `MessageTurn` 渲染）。 */
  readonly items: readonly TimelineItem[];
  /** 最近一次聚合的正文输出摘要（受字符上限保护）。 */
  readonly latestText: string;
}

/**
 * 单次工具调用经分类后附加的时间线展示元数据。
 */
export interface ActivityStepMeta {
  /** 归一化的活动动词分类。 */
  readonly verb: ActivityVerbKind;
  /** 动词对应的进行态/完成态中文标签对。 */
  readonly verbLabel: ActivityVerbLabel;
  /** 可选自定义动词 i18n 键前缀（含 `.active` / `.done`，支持语言热切实时重译）。 */
  readonly verbI18nKey?: string;
  /** 可选插件工具专属中性图标标识。 */
  readonly pluginToolIcon?: PluginToolIconKind;
  /** 面向摘要行展示的目标对象文本（如文件路径、查询词、命令行或 Git 摘要）。 */
  readonly target: string;
  /** 工具显式提供的仓库或工作目录，仅用于归属展示，不作为编辑文件。 */
  readonly workingDirectory?: string;
  /** 从入参提取出的关联文件路径（可选）。 */
  readonly filePath?: string;
  /** 解析出的行级新增/删除统计（可选）。 */
  readonly diffStats?: DiffStats;
  /** 命中 Git 专项检测时附带的结构化事件元数据（可选）。 */
  readonly git?: GitEventMetadata;
  /** 命中子代理委派类工具时附带的结构化元数据（可选）。 */
  readonly subagent?: SubagentStepMetadata;
}

/**
 * 会话当前跟踪的活动 Git 仓库与分支上下文。
 */
export interface RepoContext {
  /** 当前仓库目录短名。 */
  readonly repo: string;
  /** 当前所处分支名（可选）。 */
  readonly branch?: string;
  /** 当前关联 Worktree 路径（可选）。 */
  readonly worktreePath?: string;
}

// ==============================
// 时间线条目与不可变回合结构
// ==============================

/**
 * 长耗时文件写入/编辑参数流式生成期的瞬时实时进度快照（由 `CallbackService` 推送，不落盘）。
 */
export interface LiveToolEditProgress {
  /** 已解析的目标文件路径（可能为空）。 */
  readonly targetPath?: string;
  /** 累计新增/写入行数估算。 */
  readonly addedLines: number;
  /** 累计删除/被替换行数估算。 */
  readonly removedLines: number;
  /** 已流式接收的编辑载荷字节数。 */
  readonly streamedBytes: number;
  /** 累计已持续耗时（毫秒）。 */
  readonly elapsedMs: number;
  /** 受限（<= 8KB UTF-8）的最新增量预览片段。 */
  readonly previewSnippet: string;
  /** 预览片段是否做过尾部滚动截断。 */
  readonly previewTruncated: boolean;
}

/**
 * 时间线中的工具调用条目，包含输入输出、耗时与活动分类元数据。
 */
export interface ToolCallTimelineItem {
  /** 条目在时间线中的唯一稳定标识（格式 `tool-<toolCallId>`）。 */
  readonly id: string;
  /** 辨析判别字段，固定为 `'tool_call'`。 */
  readonly kind: 'tool_call';
  /** 所属对话回合 ID。 */
  readonly turnId: string;
  /** 守护进程分配的工具调用唯一 ID。 */
  readonly toolCallId: string;
  /** 原始工具名称（如 `'read_file'`、`'bash'`）。 */
  readonly toolName: string;
  /** 工具输入参数 JSON 字符串。 */
  readonly inputJson: string;
  /** 工具累计标准输出或返回文本。 */
  readonly output: string;
  /** 工具执行是否以错误结束。 */
  readonly isError: boolean;
  /** 工具运行生命周期状态（`aborted` 表示轮次中断或手动终止后的非运行终态，见 `design/0052`、`design/0081`）。 */
  readonly status: 'running' | 'completed' | 'aborted';
  /** 是否由用户在前端主动直停关联后台任务（非执行失败，呈现为中性「已手动终止」，见 `design/0081`）。 */
  readonly userStopped?: boolean;
  /** 工具执行耗时（毫秒，仅在完成态且服务端返回时存在）。 */
  readonly durationMs?: number;
  /** 条目创建的 Unix 毫秒时间戳。 */
  readonly timestampUnixMs: number;
  /** 活动动词、目标摘要与统计元信息。 */
  readonly activity: ActivityStepMeta;
  /** 经审批放行后直接合入操作行的「已授权」标记。 */
  readonly approvalGranted?: boolean;
  /** 若该工具行已原地吸收审批允许结果，记录对应审批 ID 供 First-Decision-Wins 幂等查重。 */
  readonly approvalId?: string;
  /** 从 `activity.diffStats` 提升的快捷行级 Diff 统计（可选）。 */
  readonly diffStats?: DiffStats;
  /** 从 `activity.git` 提升的快捷 Git 专项事件元数据（可选）。 */
  readonly gitEvent?: GitEventMetadata;
  /** 父工具调用通过 L1 `SessionReference` 或 L2 `_meta` 链接到的外部子代理 ID（可选）。 */
  readonly linkedSubagentId?: string;
  /** L2 嵌套事件归属的父工具调用 ID（可选）。 */
  readonly parentToolCallId?: string;
  /** 后端识别层级标识（`'acp_native' | 'meta_transcript' | 'heuristic'`，可选）。 */
  readonly recognitionTier?: string;
  /** 运行中长耗时文件编辑的纯内存实时流式进度与预览片段（完成态自动清除）。 */
  readonly liveEditProgress?: LiveToolEditProgress;
  /** Daemon 权威下发的强类型原生工具元数据（`design/0093`，存量旧历史会话为空）。 */
  readonly toolMeta?: ToolInvocationMeta__Output | null;
}

/**
 * 用户消息气泡中持久展示的结构化附件条目（支持图片缩略图与本地文件/文档链接）。
 */
export interface TimelineAttachment {
  /** 原始文件名。 */
  readonly name: string;
  /** MIME 类型。 */
  readonly mimeType: string;
  /** 载体类别（图片 / 本地文件链接 / 轻量内联文档）。 */
  readonly kind: AttachmentKind | string;
  /** 本地绝对路径或服务端暂存路径（可选）。 */
  readonly localPath?: string;
  /** 原始文件体积（字节）。 */
  readonly sizeBytes: number;
  /** 图片缩略图 Data URL（仅当存在受控缩略图载荷时生成）。 */
  readonly thumbnailDataUrl?: string;
}

/** 单张图片在前端立即乐观渲染时编码为内联 Data URL 缩略图的上限（4 MiB）。 */
const MAX_OPTIMISTIC_THUMBNAIL_BYTES = 4 * 1024 * 1024;

function encodeBytesToImageDataUrl(mimeType: string, bytes: Uint8Array): string | undefined {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_OPTIMISTIC_THUMBNAIL_BYTES) {
    return undefined;
  }
  if (typeof btoa !== 'function') return undefined;
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/**
 * 将前端待发送的 {@link TurnAttachmentInput} 列表转换为立即渲染用的 {@link TimelineAttachment} 数组，
 * 使图片与本地文件附件在 0ms 乐观上屏时即展示完整气泡预览，无需等待 Daemon 回包。
 */
export function turnAttachmentInputsToTimelineAttachments(
  inputs?: readonly TurnAttachmentInput[] | null,
): TimelineAttachment[] {
  if (!inputs || inputs.length === 0) return [];
  const out: TimelineAttachment[] = [];
  for (const input of inputs) {
    if (!input) continue;
    const mimeType = input.mimeType || 'application/octet-stream';
    const rawBytes = input.thumbnailData ?? input.data;
    const thumbnailDataUrl =
      mimeType.toLowerCase().startsWith('image/') && rawBytes instanceof Uint8Array
        ? encodeBytesToImageDataUrl(mimeType, rawBytes)
        : undefined;
    const sizeNum = Number(input.sizeBytes ?? input.data?.byteLength ?? 0);
    out.push({
      name: input.name || tChat('activity.step.attachmentFallback'),
      mimeType,
      kind: input.kind || 'ATTACHMENT_KIND_UNSPECIFIED',
      ...(input.localPath ? { localPath: input.localPath } : {}),
      sizeBytes: Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : 0,
      ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
    });
  }
  return out;
}

/**
 * 将后端返回的 `AttachmentContentBlock` 列表归一化为前端时间线可安全渲染的 {@link TimelineAttachment} 数组。
 */
export function toTimelineAttachments(
  blocks?: readonly AttachmentContentBlock__Output[] | null,
): TimelineAttachment[] {
  if (!blocks || blocks.length === 0) return [];
  const out: TimelineAttachment[] = [];
  for (const block of blocks) {
    if (!block) continue;
    const mimeType = block.mimeType || 'application/octet-stream';
    const rawThumb = block.thumbnailData as unknown;
    let thumbnailDataUrl: string | undefined;
    if (mimeType.toLowerCase().startsWith('image/') && rawThumb) {
      if (typeof rawThumb === 'string' && rawThumb.length > 0) {
        thumbnailDataUrl = rawThumb.startsWith('data:')
          ? rawThumb
          : `data:${mimeType};base64,${rawThumb}`;
      } else if (rawThumb instanceof Uint8Array && rawThumb.byteLength > 0) {
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < rawThumb.length; i += chunk) {
          binary += String.fromCharCode(...rawThumb.subarray(i, i + chunk));
        }
        if (typeof btoa === 'function') {
          thumbnailDataUrl = `data:${mimeType};base64,${btoa(binary)}`;
        }
      }
    }
    const sizeNum = Number(block.sizeBytes ?? 0);
    out.push({
      name: block.name || tChat('activity.step.attachmentFallback'),
      mimeType,
      kind: block.kind || 'ATTACHMENT_KIND_UNSPECIFIED',
      ...(block.localPath ? { localPath: block.localPath } : {}),
      sizeBytes: Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : 0,
      ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
    });
  }
  return out;
}

/**
 * 时间线中的文本消息类条目，覆盖用户、助手、思考、插队与系统提示等角色。
 */
export interface MessageTimelineItem {
  /** 条目在时间线中的唯一稳定标识。 */
  readonly id: string;
  /** 辨析判别字段，决定消息气泡或折叠块样式。 */
  readonly kind: 'user' | 'assistant' | 'thinking' | 'steer' | 'follow_up' | 'system' | 'slash';
  /** 所属对话回合 ID。 */
  readonly turnId: string;
  /** 同一流标识可在工具调用前后复用；仅用于合并相邻增量，不作为界面节点标识。 */
  readonly streamItemId?: string;
  /** 消息正文或增量聚合后的完整文本。 */
  readonly text: string;
  /** 发送该指令或消息的客户端标识（可选）。 */
  readonly clientId?: string;
  /** 对应的客户端幂等命令 ID，用于乐观待确认消息与真实 `UserTurnCommittedEvent` 原位收敛去重（BUG 0135）。 */
  readonly clientCmdId?: string;
  /** 是否为已获服务端受理确认但尚未收到下行 `UserTurnCommittedEvent` 的轻量乐观占位条目（BUG 0135）。 */
  readonly optimistic?: boolean;
  /** 用户消息中通过 `@` 引用的上下文路径列表（可选）。 */
  readonly mentions?: readonly string[];
  /** 用户消息附带的外部图片与文件链接列表（可选）。 */
  readonly attachments?: readonly TimelineAttachment[];
  /** 是否为错误提示（常用于 `system` 或 `slash` 失败输出）。 */
  readonly isError?: boolean;
  /** 当 `kind === 'system'` 时透传后端结构化通知码（如 `subsession_auth_required:<provider>` 或 `ErrorReason`）。 */
  readonly noticeCode?: string;
  /** 当 `kind === 'system'` 时保留通知级别（`'info' | 'warning' | 'error'`）。 */
  readonly noticeLevel?: string;
  /** 当 `kind === 'system'` 时保留结构化模板插值参数（供切语言时客户端本地重新渲染）。 */
  readonly noticeParams?: Readonly<Record<string, string>>;
  /** 当 `kind === 'system'` 时保留老版本 Daemon 下发的兜底正文（未带 `[level]` 前缀）。 */
  readonly noticeFallbackMessage?: string;
  /** 当 `kind === 'slash'` 时记录对应的斜杠命令名称（可选）。 */
  readonly command?: string;
  /** 条目创建的 Unix 毫秒时间戳。 */
  readonly timestampUnixMs: number;
}

/**
 * 跨端 First-Decision-Wins 工具审批收敛后在时间线中落盘的横幅条目。
 */
export interface ApprovalResolvedBannerItem {
  /** 条目唯一标识（格式 `approval-res-<approvalId>-<seq>`）。 */
  readonly id: string;
  /** 辨析判别字段，固定为 `'approval_resolved'`。 */
  readonly kind: 'approval_resolved';
  /** 所属对话回合 ID。 */
  readonly turnId: string;
  /** 已完成决策的审批请求 ID。 */
  readonly approvalId: string;
  /** 关联的挂起工具调用 ID。 */
  readonly toolCallId: string;
  /** 关联的可读工具名称（用于无法原位合入时的独立审计展示，严禁裸露内部 ID）。 */
  readonly toolName?: string;
  /** 最终胜出的审批决策枚举值或字符串标识。 */
  readonly decision: ApprovalDecisionKind | string;
  /** 率先提交该决策的客户端 ID（可能是 Desktop 或远端 CLI）。 */
  readonly resolvedByClientId: string;
  /** 可选审批附言或拒绝原因。 */
  readonly reason?: string;
  /** 审批收敛时间戳（Unix 毫秒）。 */
  readonly timestampUnixMs: number;
}

/**
 * 用户快捷终端（`!` / `！` 或代码围栏直跑）在对话时间线中的一等执行卡片条目（`design/0104`）。
 */
export interface QuickShellTimelineItem {
  /** 条目在时间线中的唯一稳定标识（格式 `qs-<messageId>` 或 `qs-<taskId>`）。 */
  readonly id: string;
  /** 辨析判别字段，固定为 `'quick_shell'`。 */
  readonly kind: 'quick_shell';
  /** 所属对话回合 ID（纯本地运行或尚未接续助手时为合成 `qs-turn-<taskId>`）。 */
  readonly turnId: string;
  /** 对应的持久化消息 ID（可选）。 */
  readonly messageId: string;
  /** 归一化后的快捷终端执行块数据。 */
  readonly block: QuickShellContentBlock__Output;
  /** 条目创建的 Unix 毫秒时间戳。 */
  readonly timestampUnixMs: number;
}

/**
 * 时间线虚拟列表与回合容器渲染的条目辨析联合类型。
 *
 * @remarks
 * 通过 `kind` 判别：`'tool_call'` 对应 {@link ToolCallTimelineItem}，
 * `'approval_resolved'` 对应 {@link ApprovalResolvedBannerItem}，
 * `'quick_shell'` 对应 {@link QuickShellTimelineItem}，其余消息类归属
 * {@link MessageTimelineItem}。
 */
export type TimelineItem =
  | MessageTimelineItem
  | ToolCallTimelineItem
  | ApprovalResolvedBannerItem
  | QuickShellTimelineItem;

/**
 * 单个对话回合（Turn）的生命周期状态。
 */
export type TimelineTurnStatus = 'running' | 'completed' | 'aborted' | 'failed';

/**
 * 不可变回合容器单元。
 *
 * @remarks
 * 已落盘的历史回合存放于 `committedTurns` 数组中，在流式增量帧推进 `activeTurn` 期间
 * 严格保持引用不变（`===`），使外层 `React.memo` 组件跳过历史回合重渲染。
 */
export interface TimelineTurn {
  /** 仅来自本轮提交或持久化快照，不回填当前会话的模型。 */
  readonly requestedModel?: { readonly modelProvider: string; readonly modelId: string };
  /** 回合归属的运行段编号（`design/0050`，未切段历史会话为空）。 */
  readonly segmentId?: number;
  /** 回合归属的真实渠道 Provider 标识（避免切换渠道后历史轮次署名被覆盖）。 */
  readonly segmentProviderId?: string;
  /** 回合归属的真实 Harness 引擎类型（兼容无 `segmentProviderId` 的旧段数据）。 */
  readonly segmentHarnessKind?: string;
  /** 回合唯一标识。 */
  readonly turnId: string;
  /** 当前回合生命周期状态。 */
  readonly status: TimelineTurnStatus;
  /** 回合内部按时间顺序排列的时间线条目列表。 */
  readonly items: readonly TimelineItem[];
  /** 回合开始时间戳（Unix 毫秒）。 */
  readonly startedUnixMs: number;
  /** 回合结算时间戳（Unix 毫秒，仅终态回合存在）。 */
  readonly settledUnixMs?: number;
  /** 回合以 `failed` 终态结算时保留的错误原因（跨后续消息与快照重载持久可见，BUG 0159）。 */
  readonly errorMessage?: string;
  /** 回合以 `failed` 终态结算时携带的结构化错误原因码（供客户端按当前语种本地渲染）。 */
  readonly errorReason?: string;
  /** 回合以 `failed` 终态结算时携带的白名单错误参数字典。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
  /**
   * 标记该历史回合是由前景异步等待态（`WAITING_ASYNC`）本地 0ms 乐观发送时临时冻结移入 `committedTurns`，
   * 尚未收到服务端权威 `turnSettled` / `turnAborted` 确认（BUG 0195 Q-08 / Q-09）。
   */
  readonly optimisticallyFrozenFromWaitingAsync?: boolean;
}

// ==============================
// 跨渠道对话接续标记与进行中操作模型（design/0050）
// ==============================

/**
 * 跨渠道对话接续模式枚举（对齐 `ContinuationMode__Output`）。
 */
export type TimelineContinuationMode =
  | 'CONTINUATION_MODE_UNSPECIFIED'
  | 'CONTINUATION_MODE_FULL_TRANSCRIPT'
  | 'CONTINUATION_MODE_SUMMARY'
  | string;

/**
 * 触发对话接续确认的原因枚举（对齐 `ContinuationReason__Output`）。
 */
export type TimelineContinuationReason =
  | 'CONTINUATION_REASON_UNSPECIFIED'
  | 'CONTINUATION_REASON_CROSS_PROVIDER'
  | 'CONTINUATION_REASON_RECIPIENT_CHANGED'
  | 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED'
  | string;

/**
 * 跨渠道接续操作生命周期阶段枚举（对齐 `ContinuationPhase__Output`）。
 */
export type TimelineContinuationPhase =
  | 'CONTINUATION_PHASE_UNSPECIFIED'
  | 'CONTINUATION_PHASE_PREPARING'
  | 'CONTINUATION_PHASE_OPENING_TARGET'
  | 'CONTINUATION_PHASE_DISPATCHING'
  | 'CONTINUATION_PHASE_COMMITTED'
  | 'CONTINUATION_PHASE_FAILED'
  | 'CONTINUATION_PHASE_CANCELLED'
  | 'CONTINUATION_PHASE_RECONCILE_REQUIRED'
  | string;

/**
 * 对话时间线内永久切换标记领域模型（对齐 `ContinuationMarker__Output` 字段）。
 */
export interface TimelineContinuationMarker {
  readonly operationId: string;
  readonly firstTurnId: string;
  readonly markerSeq: string;
  readonly sourceSegmentId: string;
  readonly targetSegmentId: string;
  readonly reason: TimelineContinuationReason;
  readonly mode: TimelineContinuationMode;
  readonly sourceProviderId: string;
  readonly sourceAccountId?: string;
  readonly sourceAccountLabel?: string;
  readonly sourceHarnessKind: string;
  readonly sourceModelProvider: string;
  readonly sourceModelId: string;
  readonly targetProviderId: string;
  readonly targetAccountId?: string;
  readonly targetAccountLabel?: string;
  readonly targetHarnessKind: string;
  readonly targetModelProvider: string;
  readonly targetModelId: string;
  readonly targetRecipientLabel: string;
  readonly includedTurnCount: number;
  readonly throughTurnId: string;
  readonly firstSourceMessageId: string;
  readonly lastSourceMessageId: string;
  readonly includedAttachmentNames: readonly string[];
  readonly omittedAttachmentNames: readonly string[];
  readonly confirmedSummaryText: string;
  readonly createdUnixMs: string;
}

/**
 * 当前进行中或待核对的跨渠道接续操作领域模型（对齐 `ContinuationOperation__Output` 字段）。
 */
export interface TimelineContinuationOperation {
  readonly sessionId: string;
  readonly operationId: string;
  readonly sourceSegmentId: string;
  readonly targetSegmentId: string;
  readonly mode: TimelineContinuationMode;
  readonly phase: TimelineContinuationPhase;
  readonly targetTurnId: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly marker: TimelineContinuationMarker | null;
  readonly updatedUnixMs: string;
}

function compareNumericSeq(a: string, b: string): number {
  let ba = 0n;
  let bb = 0n;
  try {
    ba = BigInt(a || '0');
  } catch {
    ba = 0n;
  }
  try {
    bb = BigInt(b || '0');
  } catch {
    bb = 0n;
  }
  if (ba < bb) return -1;
  if (ba > bb) return 1;
  return 0;
}

function readStringField(obj: Record<string, unknown>, camel: string, snake: string): string {
  const raw = obj[camel] ?? obj[snake];
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return '';
}

function readNumberField(obj: Record<string, unknown>, camel: string, snake: string): number {
  const raw = obj[camel] ?? obj[snake];
  const n = typeof raw === 'number' ? raw : Number(raw ?? 0);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function readStringArrayField(
  obj: Record<string, unknown>,
  camel: string,
  snake: string,
): readonly string[] {
  const raw = obj[camel] ?? obj[snake];
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/**
 * 将协议层或 JSON 形态的接续标记归一化为不可变 {@link TimelineContinuationMarker}。
 */
export function normalizeContinuationMarker(raw: unknown): TimelineContinuationMarker | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const operationId = readStringField(obj, 'operationId', 'operation_id').trim();
  const firstTurnId = readStringField(obj, 'firstTurnId', 'first_turn_id').trim();
  if (!operationId && !firstTurnId) return null;
  return {
    operationId: operationId || `marker-${firstTurnId}`,
    firstTurnId,
    markerSeq: readStringField(obj, 'markerSeq', 'marker_seq') || '0',
    sourceSegmentId: readStringField(obj, 'sourceSegmentId', 'source_segment_id') || '0',
    targetSegmentId: readStringField(obj, 'targetSegmentId', 'target_segment_id') || '0',
    reason: readStringField(obj, 'reason', 'reason') || 'CONTINUATION_REASON_UNSPECIFIED',
    mode: readStringField(obj, 'mode', 'mode') || 'CONTINUATION_MODE_UNSPECIFIED',
    sourceProviderId: readStringField(obj, 'sourceProviderId', 'source_provider_id'),
    sourceAccountId: readStringField(obj, 'sourceAccountId', 'source_account_id'),
    sourceAccountLabel: readStringField(obj, 'sourceAccountLabel', 'source_account_label'),
    sourceHarnessKind: readStringField(obj, 'sourceHarnessKind', 'source_harness_kind'),
    sourceModelProvider: readStringField(obj, 'sourceModelProvider', 'source_model_provider'),
    sourceModelId: readStringField(obj, 'sourceModelId', 'source_model_id'),
    targetProviderId: readStringField(obj, 'targetProviderId', 'target_provider_id'),
    targetAccountId: readStringField(obj, 'targetAccountId', 'target_account_id'),
    targetAccountLabel: readStringField(obj, 'targetAccountLabel', 'target_account_label'),
    targetHarnessKind: readStringField(obj, 'targetHarnessKind', 'target_harness_kind'),
    targetModelProvider: readStringField(obj, 'targetModelProvider', 'target_model_provider'),
    targetModelId: readStringField(obj, 'targetModelId', 'target_model_id'),
    targetRecipientLabel: readStringField(obj, 'targetRecipientLabel', 'target_recipient_label'),
    includedTurnCount: readNumberField(obj, 'includedTurnCount', 'included_turn_count'),
    throughTurnId: readStringField(obj, 'throughTurnId', 'through_turn_id'),
    firstSourceMessageId: readStringField(obj, 'firstSourceMessageId', 'first_source_message_id'),
    lastSourceMessageId: readStringField(obj, 'lastSourceMessageId', 'last_source_message_id'),
    includedAttachmentNames: readStringArrayField(
      obj,
      'includedAttachmentNames',
      'included_attachment_names',
    ),
    omittedAttachmentNames: readStringArrayField(
      obj,
      'omittedAttachmentNames',
      'omitted_attachment_names',
    ),
    confirmedSummaryText: readStringField(obj, 'confirmedSummaryText', 'confirmed_summary_text'),
    createdUnixMs: readStringField(obj, 'createdUnixMs', 'created_unix_ms') || '0',
  };
}

/**
 * 将协议层或 JSON 形态的接续操作归一化为不可变 {@link TimelineContinuationOperation}。
 */
export function normalizeContinuationOperation(raw: unknown): TimelineContinuationOperation | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const operationId = readStringField(obj, 'operationId', 'operation_id').trim();
  const phase = readStringField(obj, 'phase', 'phase').trim();
  if (!operationId && !phase) return null;
  return {
    sessionId: readStringField(obj, 'sessionId', 'session_id'),
    operationId,
    sourceSegmentId: readStringField(obj, 'sourceSegmentId', 'source_segment_id') || '0',
    targetSegmentId: readStringField(obj, 'targetSegmentId', 'target_segment_id') || '0',
    mode: readStringField(obj, 'mode', 'mode') || 'CONTINUATION_MODE_UNSPECIFIED',
    phase: phase || 'CONTINUATION_PHASE_UNSPECIFIED',
    targetTurnId: readStringField(obj, 'targetTurnId', 'target_turn_id'),
    errorCode: readStringField(obj, 'errorCode', 'error_code'),
    errorMessage: readStringField(obj, 'errorMessage', 'error_message'),
    marker: normalizeContinuationMarker(obj.marker),
    updatedUnixMs: readStringField(obj, 'updatedUnixMs', 'updated_unix_ms') || '0',
  };
}

/**
 * 将新增跨渠道接续标记按 `operationId` 幂等去重并按 `markerSeq` 升序合并。
 */
export function mergeContinuationMarkers(
  existing: readonly TimelineContinuationMarker[],
  incoming?: readonly unknown[] | null,
): readonly TimelineContinuationMarker[] {
  if (!incoming || incoming.length === 0) {
    return existing;
  }
  const byOpId = new Map<string, TimelineContinuationMarker>();
  for (const item of existing) {
    if (item.operationId) {
      byOpId.set(item.operationId, item);
    }
  }
  let addedOrUpdated = false;
  for (const raw of incoming) {
    const normalized = normalizeContinuationMarker(raw);
    if (!normalized) continue;
    byOpId.set(normalized.operationId, normalized);
    addedOrUpdated = true;
  }
  if (!addedOrUpdated) {
    return existing;
  }
  return Array.from(byOpId.values()).sort((a, b) => {
    const seqCmp = compareNumericSeq(a.markerSeq, b.markerSeq);
    if (seqCmp !== 0) return seqCmp;
    const tsCmp = compareNumericSeq(a.createdUnixMs, b.createdUnixMs);
    if (tsCmp !== 0) return tsCmp;
    return a.operationId.localeCompare(b.operationId);
  });
}

// ==============================
// 会话视图状态与工厂函数
// ==============================

/**
 * 会话累计 Token 消耗与美元费用汇总。
 */
export interface SessionUsageSummary {
  /** 输入 Token 累计数量。 */
  readonly inputTokens: number;
  /** 输出 Token 累计数量。 */
  readonly outputTokens: number;
  /** Prompt Cache 命中读取 Token 数量。 */
  readonly cacheReadTokens: number;
  /** Prompt Cache 写入 Token 数量。 */
  readonly cacheWriteTokens: number;
  /** 推理 / 思考链路消耗的 Token 数量（可选，兼容既有构造器）。 */
  readonly thoughtTokens?: number;
  /** 累计估算花费（美元）。 */
  readonly costUsd: number;
}

/**
 * 上下文窗口六大互斥一级分类键（对应 `design/0095` `ContextCategory`）。
 */
export type ContextCategoryKey =
  | 'system_instructions'
  | 'skills'
  | 'tools_and_mcp'
  | 'conversation'
  | 'tool_activity'
  | 'host_and_other';

/**
 * 上下文窗口构成拆解口径模式（对应 `design/0095` `ContextBreakdownMode`）。
 */
export type ContextBreakdownMode =
  | 'hybrid_anchored'
  | 'transparent_calibrated'
  | 'estimated_only'
  | 'scaled_to_total';

/**
 * 工具定义加载模式（对应 `design/0095` `ToolSchemaLoadMode`）。
 */
export type ContextToolLoadMode = 'eager' | 'lazy' | 'unspecified';

/**
 * 单个上下文分类下的有界二级细项摘要（对应 `design/0095` `ContextBreakdownSubItem`）。
 */
export interface ContextBreakdownSubItemSummary {
  /** 稳定机器键（如 `'skill:verdor-github-help'`、`'plugin:verdor-github'`、`'mcp:stitch'`）。 */
  readonly key: string;
  /** 仅放语言无关专有名词；结构性名称由前端按 `kind` 走 i18n 渲染。 */
  readonly label: string;
  /** 结构性细项类别（如 `'instruction'`、`'skill_body'`、`'plugin_tools'` 等）。 */
  readonly kind: string;
  /** 该细项占用的 Token 数。 */
  readonly tokens: number;
  /** 关联条目总数（如技能总数或工具总数）。 */
  readonly itemCount: number;
  /** 当前压缩周期内已读或已激活条目数。 */
  readonly activeCount: number;
}

/**
 * 上下文窗口单个一级分类的构成明细（对应 `design/0095` `ContextCategoryBreakdown`）。
 */
export interface ContextCategoryBreakdownSummary {
  /** 归一化后的六大分类键。 */
  readonly category: ContextCategoryKey;
  /** 该分类当前占用的 Token 数。 */
  readonly tokens: number;
  /** 该分类数值是否包含本地估算成分。 */
  readonly estimated: boolean;
  /** 工具加载模式（主要作用于 `tools_and_mcp` 分类）。 */
  readonly toolLoadMode: ContextToolLoadMode;
  /** 关联条目总数。 */
  readonly itemCount: number;
  /** 当前已读或已激活条目数。 */
  readonly activeCount: number;
  /** 有界二级细项列表（Top 8 + 可选 `'other'`）。 */
  readonly subItems: readonly ContextBreakdownSubItemSummary[];
}

/**
 * 上下文窗口六大分类内容构成快照（对应 `design/0095` `ContextCompositionBreakdown`）。
 */
export interface ContextCompositionSummary {
  /** 当前拆解口径模式。 */
  readonly mode: ContextBreakdownMode;
  /** 对齐的权威总水位 Token 数（`estimated_only` 态可为 `0`）。 */
  readonly anchoredTotalTokens: number;
  /** 校准前原始估算总 Token 数。 */
  readonly rawEstimatedTokens: number;
  /** 六大互斥一级分类构成列表。 */
  readonly categories: readonly ContextCategoryBreakdownSummary[];
}

/**
 * 当前单步或 Compact 校准后的真实上下文窗口占用快照（严格与会话累计计费解耦）。
 */
export interface ContextWindowSummary {
  /** 当前生效上下文窗口已用 Token 数。 */
  readonly usedTokens: number;
  /** 引擎实时上报的上下文窗口上限（0 表示未上报，由前端按模型目录解析）。 */
  readonly maxTokens: number;
  /** 最近单步未命中缓存输入 Token。 */
  readonly inputTokens: number;
  /** 最近单步输出 Token。 */
  readonly outputTokens: number;
  /** 最近单步推理思考 Token。 */
  readonly thoughtTokens: number;
  /** 最近单步缓存命中读取 Token。 */
  readonly cacheReadTokens: number;
  /** 最近单步缓存写入 Token。 */
  readonly cacheWriteTokens: number;
  /** 本次快照是否由自动或手动 Compact 触发重置校准。 */
  readonly compacted: boolean;
  /** 六大分类上下文内容构成拆解（旧版守护进程未下发时为 `null` 或 `undefined`）。 */
  readonly composition?: ContextCompositionSummary | null;
}

/**
 * 单个会话在渲染层 Store 中维护的完整不可变视图状态快照。
 */
export interface SessionViewState {
  /** 当前会话摘要元数据；未加载会话时为 `null`。 */
  readonly session: SessionSummary__Output | null;
  /** 已归约处理的最大单调事件序号字符串（用于 BigInt 比较与断线续传）。 */
  readonly latestSeq: string;
  /** 已冻结的既往历史回合列表（流式期间保持严格引用不可变）。 */
  readonly committedTurns: readonly TimelineTurn[];
  /** 当前正在流式执行的活跃回合；无活跃轮次时为 `null`。 */
  readonly activeTurn: TimelineTurn | null;
  /** `committedTurns` 与 `activeTurn` 的扁平化视图，供兼容选择器与虚拟列表使用。 */
  readonly items: readonly TimelineItem[];
  /** 当前挂起等待人工审批的工具调用队列。 */
  readonly pendingApprovals: readonly PendingApproval__Output[];
  /** 当前活跃回合 ID；空串表示无运行中回合。 */
  readonly activeTurnId: string;
  /** 协议原始回合状态枚举字符串（如 `'TURN_STATUS_RUNNING'`）。 */
  readonly turnStatus: string;
  /** 当前会话绑定的 Harness 能力位图；未声明时为 `null`。 */
  readonly capabilities: HarnessCapabilities__Output | null;
  /** 最近一次回合失败或运行时错误信息；无错误时为 `null`。 */
  readonly lastError: string | null;
  /** 最近一次回合失败携带的结构化错误原因码（供热切语言重新渲染）；无错误时为 `null`。 */
  readonly lastErrorReason?: string | null;
  /** 最近一次回合失败携带的白名单错误参数字典；无错误时为 `null`。 */
  readonly lastErrorMetadata?: Readonly<Record<string, string>> | null;
  /** 最近一次错误的产生来源，用于时间线核心报错单卡去重与覆盖归并。 */
  readonly lastErrorSource?: 'turn_settled' | 'stream' | 'snapshot' | null;
  /** 当 `lastErrorSource === 'turn_settled'` 时关联的失败回合 ID。 */
  readonly lastErrorTurnId?: string | null;
  /** 会话累计 Token 与费用摘要；尚无上报时为 `null`。 */
  readonly sessionUsage: SessionUsageSummary | null;
  /** 最近单个回合的计费 Token 用量摘要（兼容旧版守护进程）。 */
  readonly latestTurnUsage: SessionUsageSummary | null;
  /** 当前真实生效的上下文窗口占用水位（与全会话累计计费严格解耦，响应自动/手动 Compact 重置）。 */
  readonly contextWindow: ContextWindowSummary | null;
  /** 当前跟踪的 Git 仓库与分支上下文，随工具切换实时更新。 */
  readonly currentRepoContext: RepoContext | null;
  /** 当前会话的动态配置选项列表（如 ACP/Bamboo 暴露的 `model` / `thought_level` / `mode` 等）。 */
  readonly configOptions: readonly SessionConfigOption__Output[];
  /** 当前会话通过快照或实时流上报的引擎动态可用斜杠命令列表（如 ACP `available_commands_update`）。 */
  readonly availableCommands?: readonly SlashCommandInfo__Output[];
  /** 引擎侧挂起等待投递的远端队列摘要（`steering` / `followUp`）。 */
  readonly deliveryDrafts?: ReadonlyMap<string, import('./session-delivery').DeliveryDraft>;
  readonly remoteQueue: {
    readonly paused?: boolean;
    readonly deliveryId?: string;
    readonly deliveryState?: string;
    readonly reason?: string;
    readonly issuesComplete?: boolean;
    readonly issues?: readonly { deliveryId: string; text: string; state: string }[];
    readonly steeringIds?: readonly string[];
    readonly followUpIds?: readonly string[];
    readonly steering: readonly string[];
    readonly followUp: readonly string[];
    readonly queueRevision?: string;
  };
  /** 当前活跃回合最近一次收到实时事件或心跳帧的客户端接收时间（Unix 毫秒，用于传输层诊断）。 */
  readonly lastFrameReceivedUnixMs?: number;
  /** 最近一次父主线（`subagentId === ''`）思考/正文/工具活动时间戳（Unix 毫秒，严格与子代理/后台任务/心跳隔离，BUG 0195）。 */
  readonly lastMainActivityUnixMs?: number;
  /** 最近一次父主线活动类别（用于区分正文静默 2.5s 与工具完成静默 4.0s 防抖窗口，BUG 0195）。 */
  readonly lastMainActivityKind?: 'thinking' | 'text' | 'tool_running' | 'tool_completed' | 'other';
  /** 本活跃回合是否已派发或观测到阻断型异步等待物（运行中子代理或非持久定时任务，BUG 0195）。 */
  readonly turnDispatchedAsyncWaiter?: boolean;
  /** 是否仍存在比当前时间线更早的持久化历史消息可供向上懒加载。 */
  readonly hasMoreMessages: boolean;
  /** 当前已加载最早一条持久化消息的事件序号（用于 `listSessionMessages` 游标）。 */
  readonly oldestMessageSeq: string;
  /** 当前会话通过 ACP L1/L2 宣告并隔离追踪的外部只读子代理列表（`design/0038`）。 */
  readonly externalSubagents: readonly ExternalSubagentState[];
  /** 按子会话 ID 留存完成通知，允许跨轮次或先于创建结果到达。 */
  readonly subSessionCompletions?: ReadonlyMap<string, string>;
  /** 对话时间线内永久渠道/模型切换标记列表（按 `operationId` 去重、`markerSeq` 升序）。 */
  readonly continuationMarkers: readonly TimelineContinuationMarker[];
  /** 当前进行中或待核对的跨渠道接续操作状态；空闲时为 `null`。 */
  readonly activeContinuation: TimelineContinuationOperation | null;
  /** 审批副作用异步执行的权威状态表（按 `approvalId` 索引，BUG 0107）。 */
  readonly approvalExecutions?: Readonly<Record<string, ApprovalExecution__Output>>;
  /** Daemon 权威会话运行态投影（带单调 `revision`，BUG 0112）。 */
  readonly runtimeState?: SessionRuntimeState__Output | null;
  /** 最近一次从 `WatchAttached` 或节点心跳确认的 Daemon 启动世代（用于重启后重置 `runtimeState.revision` 基线，Q-08）。 */
  readonly daemonEpoch?: string;
  /**
   * 服务端每次离开 `HARNESS_RUNTIME_STATE_REOPENING` / `modeSwitchPending` 时单调递增的重启完成计数。
   * 用于在 16ms 流帧批处理合并多个 `runtimeStateChanged` 时仍能准确观测到真实后台重建收敛。
   */
  readonly reopenCompletedSeq?: number;
  /** Daemon 权威维护的会话步骤计划快照列表（按 `(subagentId, planId)` 槽位隔离，`design/0075`）。 */
  readonly plans: readonly SessionPlanSnapshot__Output[];
  /** 当前会话是否已通过快照、附着或实时帧观测到服务端权威计划通道（`design/0075`）。 */
  readonly hasServerPlans: boolean;
}

/**
 * 创建初始空的 {@link SessionViewState} 对象。
 *
 * @returns 所有队列为空、`latestSeq` 为 `'0'` 的初始会话视图状态
 */
export function createEmptySessionViewState(): SessionViewState {
  return {
    session: null,
    latestSeq: '0',
    committedTurns: [],
    activeTurn: null,
    items: [],
    pendingApprovals: [],
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_UNSPECIFIED',
    capabilities: null,
    lastError: null,
    lastErrorReason: null,
    lastErrorMetadata: null,
    lastErrorSource: null,
    lastErrorTurnId: null,
    sessionUsage: null,
    latestTurnUsage: null,
    contextWindow: null,
    currentRepoContext: null,
    configOptions: [],
    availableCommands: [],
    remoteQueue: { steering: [], followUp: [] },
    lastFrameReceivedUnixMs: undefined,
    lastMainActivityUnixMs: undefined,
    lastMainActivityKind: undefined,
    turnDispatchedAsyncWaiter: undefined,
    hasMoreMessages: false,
    oldestMessageSeq: '0',
    externalSubagents: [],
    continuationMarkers: [],
    activeContinuation: null,
    daemonEpoch: undefined,
    plans: [],
    hasServerPlans: false,
  };
}

/**
 * `[Shared]` 虚拟项目空间（`p/<hash>` 投影）、已登记项目库（`registered_repos`）与路径转义领域类型。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯 TypeScript 类型定义与 Proto 线缆类型重导出，
 * 严禁引入 Node、Electron、DOM 或 `@grpc/*` 运行时依赖。
 */

import type {
  BatchUpdateRepoTagsResponse,
  BatchUpdateRepoTagsResponse__Output,
} from '../gen/verdor/core/v1/BatchUpdateRepoTagsResponse';
import type { PathTranslateDirection, PathTranslateDirection__Output } from '../gen/verdor/core/v1/PathTranslateDirection';
import type { ProjectMount, ProjectMount__Output } from '../gen/verdor/core/v1/ProjectMount';
import type { ProjectSummary, ProjectSummary__Output } from '../gen/verdor/core/v1/ProjectSummary';
import type {
  ProjectTopologyChangedNotice,
  ProjectTopologyChangedNotice__Output,
} from '../gen/verdor/core/v1/ProjectTopologyChangedNotice';
import type {
  RegisteredRepo,
  RegisteredRepo__Output as ProtoRegisteredRepo__Output,
} from '../gen/verdor/core/v1/RegisteredRepo';
import type { RepoContextFile, RepoContextFile__Output } from '../gen/verdor/core/v1/RepoContextFile';
import type { RepoGitMeta, RepoGitMeta__Output } from '../gen/verdor/core/v1/RepoGitMeta';
import type { RepoTagRef, RepoTagRef__Output } from '../gen/verdor/core/v1/RepoTagRef';
import type { TranslatedPathEntry, TranslatedPathEntry__Output } from '../gen/verdor/core/v1/TranslatedPathEntry';
import type { WorkspacePreset__Output } from '../gen/verdor/core/v1/WorkspacePreset';

// ==============================
// Proto 虚拟项目领域类型重导出
// ==============================

export type { WorkspacePreset__Output };

/** 新建时 workspaceId 为空串、expectedRevision 为 '0'；编辑时传回原版本。 */
export interface SaveWorkspacePresetInput {
  workspaceId: string;
  expectedRevision: string;
  name: string;
  repoIds: string[];
  /** 可选工作区说明（最多 200 Unicode 码点，不含控制字符）。 */
  description?: string;
  /** 是否置顶显示该工作区。 */
  pinned?: boolean;
}

/**
 * 归一化单条 `WorkspacePreset`（补齐 Connect-Web Proto3 JSON 可能省略的空数组、空描述与布尔默认值）。
 */
export function normalizeWorkspacePreset(
  raw: Partial<WorkspacePreset__Output> | Record<string, unknown> | null | undefined,
): WorkspacePreset__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawRepoIds = rec.repoIds ?? rec.repo_ids;
  return {
    workspaceId: String(rec.workspaceId ?? rec.workspace_id ?? ''),
    name: String(rec.name ?? ''),
    description: String(rec.description ?? ''),
    pinned: Boolean(rec.pinned),
    repoIds: Array.isArray(rawRepoIds) ? rawRepoIds.map((id) => String(id)) : [],
    revision: String(rec.revision ?? '0'),
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
  };
}

/** 仅删除指定版本的工作区，不改变已有挂载。 */
export interface DeleteWorkspacePresetInput {
  workspaceId: string;
  expectedRevision: string;
}

/** 由节点校验会话绑定与工作区版本，按清单追加缺失成员。 */
export interface AddWorkspaceToSessionInput {
  sessionId: string;
  expectedProjectId: string;
  workspaceId: string;
  expectedRevision: string;
}

/** 两组项目 ID 各自保持工作区成员顺序。 */
export interface AddWorkspaceToSessionResult {
  project: ProjectSummary__Output;
  addedRepoIds: string[];
  existingRepoIds: string[];
}

/**
 * 已登记项目库条目输出契约（对 `design/0076` 的 `.git`/图标缓存字段及 `design/0082` 的全局标签引用 `tagRefs` 保留可选，兼容旧版 Daemon 响应）。
 */
export type RegisteredRepo__Output = Omit<
  ProtoRegisteredRepo__Output,
  'gitMeta' | 'iconDataUrl' | 'iconSource' | 'tagRefs'
> & {
  gitMeta?: RepoGitMeta__Output | null;
  iconDataUrl?: string;
  iconSource?: string;
  /** 绑定的全局标签结构化引用列表（`design/0082`）。 */
  tagRefs?: RepoTagRef__Output[];
};

/**
 * 归一化单条项目全局标签引用（兼容 gRPC-JS 与 Connect-Web camelCase/snake_case，`design/0082`）。
 */
export function normalizeRepoTagRef(
  raw: Partial<RepoTagRef> | Partial<RepoTagRef__Output> | Record<string, unknown> | null | undefined,
): RepoTagRef__Output {
  const item = (raw ?? {}) as Record<string, unknown>;
  return {
    tagId: String(item.tagId ?? item.tag_id ?? ''),
    name: String(item.name ?? ''),
    icon: String(item.icon ?? 'tag') || 'tag',
    colorToken: String(item.colorToken ?? item.color_token ?? 'neutral') || 'neutral',
  };
}

/**
 * 归一化项目全局标签引用列表（Connect-Web 省略空数组时回退为空数组，`design/0082`）。
 */
export function normalizeRepoTagRefs(raw: unknown): RepoTagRef__Output[] {
  if (!Array.isArray(raw)) return [];
  const out: RepoTagRef__Output[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    out.push(normalizeRepoTagRef(entry as Record<string, unknown>));
  }
  return out;
}

/**
 * 归一化单条已登记项目库条目（兼容 gRPC-JS 与 Connect-Web Proto3 JSON 省略空数组与默认字段，`design/0082`）。
 */
export function normalizeRegisteredRepo(
  raw: Partial<RegisteredRepo> | Partial<RegisteredRepo__Output> | Record<string, unknown> | null | undefined,
  fallbackRepoId = '',
): RegisteredRepo__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawGit = (rec.gitMeta ?? rec.git_meta ?? null) as Record<string, unknown> | null;
  const rawTagRefs = rec.tagRefs ?? rec.tag_refs;
  return {
    repoId: String(rec.repoId ?? rec.repo_id ?? fallbackRepoId),
    displayName: String(rec.displayName ?? rec.display_name ?? ''),
    originRootPath: String(rec.originRootPath ?? rec.origin_root_path ?? ''),
    description: String(rec.description ?? ''),
    tags: Array.isArray(rec.tags) ? rec.tags.map(String) : [],
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    revision: String(rec.revision ?? '0'),
    gitMeta: rawGit
      ? {
          isGitRepo: Boolean(rawGit.isGitRepo ?? rawGit.is_git_repo),
          hostKind: String(rawGit.hostKind ?? rawGit.host_kind ?? ''),
          remoteOwner: String(rawGit.remoteOwner ?? rawGit.remote_owner ?? ''),
          remoteRepo: String(rawGit.remoteRepo ?? rawGit.remote_repo ?? ''),
          remoteWebUrl: String(rawGit.remoteWebUrl ?? rawGit.remote_web_url ?? ''),
          currentBranch: String(rawGit.currentBranch ?? rawGit.current_branch ?? ''),
        }
      : null,
    iconDataUrl: String(rec.iconDataUrl ?? rec.icon_data_url ?? ''),
    iconSource: String(rec.iconSource ?? rec.icon_source ?? ''),
    tagRefs: normalizeRepoTagRefs(rawTagRefs),
  };
}

export type {
  BatchUpdateRepoTagsResponse,
  BatchUpdateRepoTagsResponse__Output,
  PathTranslateDirection,
  PathTranslateDirection__Output,
  ProjectMount,
  ProjectMount__Output,
  ProjectSummary,
  ProjectSummary__Output,
  ProjectTopologyChangedNotice,
  ProjectTopologyChangedNotice__Output,
  RegisteredRepo,
  RepoContextFile,
  RepoContextFile__Output,
  RepoGitMeta,
  RepoGitMeta__Output,
  RepoTagRef,
  RepoTagRef__Output,
  TranslatedPathEntry,
  TranslatedPathEntry__Output,
};

// ==============================
// 虚拟项目状态字面量与请求/响应载荷
// ==============================

/** 虚拟项目挂载布局模式：`empty`（0 挂载）、`single`（单仓）或 `multi`（多仓）。 */
export type ProjectLayoutMode = 'empty' | 'single' | 'multi';

/** 虚拟项目挂载点健康状态：`active`（正常）、`missing`（目标缺失）或 `detached`（已卸载）。 */
export type ProjectMountStatus = 'active' | 'missing' | 'detached';

/** 虚拟项目拓扑变更通知动作类型。 */
export type ProjectTopologyAction = 'attach' | 'detach' | 'switch_worktree' | 'missing' | 'deleted';

/**
 * 向「设置 → 项目库」登记合法本地仓库目录的请求参数。
 */
export interface RegisterRepoInput {
  /** 仅本次登记且没有手写描述时请求生成。 */
  generateDescription?: boolean;
  /** 待登记的本地物理目录绝对路径。 */
  originRootPath: string;
  /** 可选显示名称；省略时默认取路径末段目录名。 */
  displayName?: string;
  /** 可选仓库说明（供 AI 感知项目库职责）。 */
  description?: string;
  /** 可选语义标签名称数组（兼容旧版客户端）。 */
  tags?: string[];
  /** 可选全局标签 ID 列表（`design/0082`，非空时优先按全局标签 ID 绑定）。 */
  tagIds?: string[];
}

/** 保留登记结果的平铺结构，生成状态不属于持久化仓库字段。 */
export type RegisterRepoResult = RegisteredRepo__Output & { descriptionPending?: boolean };

/** 建议名与生成时读取的项目版本。 */
export type { SuggestRepoNameResponse__Output as RepoNameSuggestion } from '../gen/verdor/core/v1/SuggestRepoNameResponse';

/** 单项目实时探测请求参数（对应 `InspectRegisteredRepo`，`design/0076`）。 */
export interface InspectRegisteredRepoInput {
  /** 目标已登记项目库 ID。 */
  repoId: string;
  /** 为 `true` 时强制重扫 `.git` 并尝试重新拉取 GitHub 组织图标。 */
  refreshIcon?: boolean;
}

/** 单项目实时探测结果（含 `.git`、路径可达性、规则文件与项目级技能）。 */
export interface InspectRegisteredRepoResult {
  repo: RegisteredRepo__Output;
  pathExists: boolean;
  ruleFiles: RepoContextFile__Output[];
  projectSkills: string[];
}

/** 建议简介与生成时读取的项目版本（`design/0067`）。 */
export type { SuggestRepoDescriptionResponse__Output as RepoDescriptionSuggestion } from '../gen/verdor/core/v1/SuggestRepoDescriptionResponse';

/** 用户确认后只更新显示名称；对话入口须附带一次性提案。 */
export interface ApplyRepoNameInput {
  repoId: string;
  expectedRevision: string;
  displayName: string;
  proposalId?: string;
}

/**
 * 更新已登记项目库条目或重定位物理目录的请求参数。
 */
export interface UpdateRegisteredRepoInput {
  /** 编辑开始时的版本；旧节点没有版本时省略。 */
  expectedRevision?: string;
  /** 目标已登记项目库 ID。 */
  repoId: string;
  /** 可选更新后的显示名称。 */
  displayName?: string;
  /** 可选重定位后的物理目录绝对路径。 */
  originRootPath?: string;
  /** 可选更新后的描述文本。 */
  description?: string;
  /** 更新后的标签列表（需同时置 `updateTags: true` 才会覆盖或清空）。 */
  tags?: string[];
  /** 显式区分未传标签与主动清空标签数组。 */
  updateTags?: boolean;
  /** 更新后的全局标签 ID 列表（`design/0082`，需同时置 `updateTagIds: true` 才会替换项目绑定）。 */
  tagIds?: string[];
  /** 为 `true` 时以 `tagIds` 替换项目全局标签绑定并同步 `tags` 镜像（`design/0082`）。 */
  updateTagIds?: boolean;
}

/**
 * 批量为多个已登记项目追加或移除全局标签的请求载荷（`ProjectService.BatchUpdateRepoTags`，`design/0082`）。
 */
export interface BatchUpdateRepoTagsInput {
  /** 目标已登记项目 ID 列表（1..200 项）。 */
  repoIds: string[];
  /** 待批量追加的全局标签 ID 列表。 */
  addTagIds?: string[];
  /** 待批量移除的全局标签 ID 列表。 */
  removeTagIds?: string[];
}

/**
 * 批量更新已登记项目全局标签绑定的响应结果（`design/0082`）。
 */
export interface BatchUpdateRepoTagsResult {
  /** 实际发生标签变更的项目数。 */
  updatedCount: number;
  /** 因超过单项目 12 标签上限而未能全部追加的项目数。 */
  skippedLimitCount: number;
}

/**
 * 归一化批量更新项目标签响应（补齐 Connect-Web Proto3 JSON 省略的零值计数，`design/0082`）。
 */
export function normalizeBatchUpdateRepoTagsResult(
  raw:
    | Partial<BatchUpdateRepoTagsResponse>
    | Partial<BatchUpdateRepoTagsResponse__Output>
    | Record<string, unknown>
    | null
    | undefined,
): BatchUpdateRepoTagsResult {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    updatedCount: Number(rec.updatedCount ?? rec.updated_count ?? 0) || 0,
    skippedLimitCount: Number(rec.skippedLimitCount ?? rec.skipped_limit_count ?? 0) || 0,
  };
}

/**
 * 创建虚拟项目空间（`p/<hash>/`）的请求参数。
 */
export interface CreateProjectInput {
  /** 可选虚拟项目显示名称。 */
  displayName?: string;
  /** 初始挂载的已登记项目库 ID 列表；为空时创建 0 挂载纯对话空沙盒。 */
  initialRepoIds?: string[];
}

/**
 * 分页查询虚拟项目列表的请求参数。
 */
export interface ListProjectsInput {
  /** 是否包含已归档虚拟项目（默认 `false`）。 */
  includeArchived?: boolean;
  /** 单页返回条数上限。 */
  limit?: number;
  /** 分页偏移量。 */
  offset?: number;
}

/**
 * 分页查询虚拟项目列表的响应载荷。
 */
export interface ListProjectsResult {
  /** 当前页虚拟项目摘要列表。 */
  projects: ProjectSummary__Output[];
  /** 匹配过滤条件的总虚拟项目数。 */
  total: number;
}

/**
 * 归档或删除虚拟项目的请求参数。
 */
export interface DeleteProjectInput {
  /** 目标虚拟项目 ID。 */
  projectId: string;
  /** 为 `true` 时仅归档而不移除虚拟项目目录（绝不删除用户原仓库）。 */
  archiveOnly?: boolean;
}

/**
 * 向虚拟项目动态挂载已登记项目库仓库的请求参数。
 */
export interface AttachProjectMountInput {
  /** 目标虚拟项目 ID。 */
  projectId: string;
  /** 来源项目库 ID（必须已登记于 `registered_repos`）。 */
  repoId: string;
  /** 可选子软链/Junction 挂载别名（最多 32 字符；省略时自动规范化并消重）。 */
  mountAlias?: string;
  /** 可选直接挂载指定 Git Worktree 路径。 */
  worktreePath?: string;
  /** 可选 Worktree 分支名称。 */
  worktreeBranch?: string;
}

/**
 * 动态挂载仓库成功后的响应载荷。
 */
export interface AttachProjectMountResult {
  /** 更新后的虚拟项目摘要。 */
  project: ProjectSummary__Output;
  /** 新建的挂载点详情。 */
  mount?: ProjectMount__Output;
}

/**
 * 从虚拟项目安全摘除指定挂载点的请求参数。
 */
export interface DetachProjectMountInput {
  /** 目标虚拟项目 ID。 */
  projectId: string;
  /** 待卸载的挂载点 ID。 */
  mountId: string;
  /** 为 `true` 时覆盖活跃 Turn 写锁检查。 */
  force?: boolean;
}

/**
 * 原子热切已挂载仓库 Git Worktree 或回切主仓的请求参数。
 */
export interface SwitchMountWorktreeInput {
  /** 目标虚拟项目 ID。 */
  projectId: string;
  /** 目标挂载点 ID。 */
  mountId: string;
  /** 切往既有 Worktree 的物理路径（与 `resetToOrigin` / `createBranch` 配合使用）。 */
  targetWorktreePath?: string;
  /** 非空时基于 `baseRef` 新建 Worktree 后立即原子切换。 */
  createBranch?: string;
  /** 新建 Worktree 时使用的基线引用（如 `HEAD` 或分支名）。 */
  baseRef?: string;
  /** 为 `true` 时回切至主仓 `originRootPath`。 */
  resetToOrigin?: boolean;
  /** 为 `true` 时覆盖活跃 Turn 写锁检查。 */
  force?: boolean;
}

/**
 * 原子热切 Worktree 成功后的响应载荷。
 */
export interface SwitchMountWorktreeResult {
  /** 更新后的虚拟项目摘要。 */
  project: ProjectSummary__Output;
  /** 更新后的挂载点详情。 */
  mount?: ProjectMount__Output;
}

/**
 * 批量执行虚拟路径与真实物理路径双向转义的请求参数。
 */
export interface TranslateProjectPathsInput {
  /** 目标虚拟项目 ID。 */
  projectId: string;
  /** 转义方向（虚拟→真实 或 真实→虚拟）。 */
  direction: PathTranslateDirection;
  /** 待转义的路径字符串数组。 */
  paths: string[];
  /** 历史时间戳（Unix 毫秒字符串或数值）；`0` 或省略表示按当前挂载态转义。 */
  atUnixMs?: number | string;
}

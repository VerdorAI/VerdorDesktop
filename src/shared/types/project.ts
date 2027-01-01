/**
 * `[Shared]` 虚拟项目空间（`p/<hash>` 投影）、已登记项目库（`registered_repos`）与路径转义领域类型。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯 TypeScript 类型定义与 Proto 线缆类型重导出，
 * 严禁引入 Node、Electron、DOM 或 `@grpc/*` 运行时依赖。
 */

import type {
  AttachTempCloneMountRequest,
  AttachTempCloneMountRequest__Output,
} from '../gen/verdor/core/v1/AttachTempCloneMountRequest';
import type {
  AttachTempCloneMountResponse,
  AttachTempCloneMountResponse__Output,
} from '../gen/verdor/core/v1/AttachTempCloneMountResponse';
import type {
  BatchUpdateRepoTagsResponse,
  BatchUpdateRepoTagsResponse__Output,
} from '../gen/verdor/core/v1/BatchUpdateRepoTagsResponse';
import type {
  DiscoveredWorktreeItem,
  DiscoveredWorktreeItem__Output,
} from '../gen/verdor/core/v1/DiscoveredWorktreeItem';
import type {
  DiscoverProjectWorktreesRequest,
  DiscoverProjectWorktreesRequest__Output,
} from '../gen/verdor/core/v1/DiscoverProjectWorktreesRequest';
import type {
  DiscoverProjectWorktreesResponse,
  DiscoverProjectWorktreesResponse__Output,
} from '../gen/verdor/core/v1/DiscoverProjectWorktreesResponse';
import type {
  InspectTempCloneMountRequest,
  InspectTempCloneMountRequest__Output,
} from '../gen/verdor/core/v1/InspectTempCloneMountRequest';
import type {
  InspectTempCloneMountResponse,
  InspectTempCloneMountResponse__Output,
} from '../gen/verdor/core/v1/InspectTempCloneMountResponse';
import type { PathTranslateDirection, PathTranslateDirection__Output } from '../gen/verdor/core/v1/PathTranslateDirection';
import type { ProjectMount, ProjectMount__Output } from '../gen/verdor/core/v1/ProjectMount';
import type {
  ProjectMountSpec,
  ProjectMountSpec__Output,
} from '../gen/verdor/core/v1/ProjectMountSpec';
import type { ProjectSummary, ProjectSummary__Output } from '../gen/verdor/core/v1/ProjectSummary';
import type {
  ProjectTopologyChangedNotice,
  ProjectTopologyChangedNotice__Output,
} from '../gen/verdor/core/v1/ProjectTopologyChangedNotice';
import type {
  PromoteTempCloneMountRequest,
  PromoteTempCloneMountRequest__Output,
} from '../gen/verdor/core/v1/PromoteTempCloneMountRequest';
import type {
  PromoteTempCloneMountResponse,
  PromoteTempCloneMountResponse__Output,
} from '../gen/verdor/core/v1/PromoteTempCloneMountResponse';
import type {
  RegisteredRepo,
  RegisteredRepo__Output as ProtoRegisteredRepo__Output,
} from '../gen/verdor/core/v1/RegisteredRepo';
import type { RepoContextFile, RepoContextFile__Output } from '../gen/verdor/core/v1/RepoContextFile';
import type { RepoGitMeta, RepoGitMeta__Output } from '../gen/verdor/core/v1/RepoGitMeta';
import type { RepoTagRef, RepoTagRef__Output } from '../gen/verdor/core/v1/RepoTagRef';
import type {
  TempCloneProgressNotice,
  TempCloneProgressNotice__Output,
} from '../gen/verdor/core/v1/TempCloneProgressNotice';
import type { TempCloneSpec, TempCloneSpec__Output } from '../gen/verdor/core/v1/TempCloneSpec';
import type { TranslatedPathEntry, TranslatedPathEntry__Output } from '../gen/verdor/core/v1/TranslatedPathEntry';
import type {
  UpdateProjectMountOptionsRequest,
  UpdateProjectMountOptionsRequest__Output,
} from '../gen/verdor/core/v1/UpdateProjectMountOptionsRequest';
import type {
  UpdateProjectMountOptionsResponse,
  UpdateProjectMountOptionsResponse__Output,
} from '../gen/verdor/core/v1/UpdateProjectMountOptionsResponse';
import type { WorkspacePreset__Output } from '../gen/verdor/core/v1/WorkspacePreset';
import type {
  WorktreeDiscoveredNotice,
  WorktreeDiscoveredNotice__Output,
} from '../gen/verdor/core/v1/WorktreeDiscoveredNotice';

// ==============================
// 能力位常量与长耗时 RPC 超时常量（design/0105）
// ==============================

/** 守护进程握手能力位：支持临时远端克隆、直选工作目录与新工作目录发现（`design/0105`）。 */
export const CAPABILITY_TEMP_CLONE_WORKTREE_V1 = 'temp_clone_worktree_v1';

/** 远端临时克隆、转正迁移及归档恢复重克隆的一元 RPC 超时预算（210 秒，覆盖 180s Git 克隆 + 余量）。 */
export const PROJECT_LONG_RPC_TIMEOUT_MS = 210_000;

/**
 * 判断指定节点握手能力列表是否声明支持 `temp_clone_worktree_v1`（`design/0105`）。
 */
export function hasTempCloneWorktreeV1Capability(
  capabilities: readonly string[] | null | undefined,
): boolean {
  if (!Array.isArray(capabilities) || capabilities.length === 0) return false;
  return capabilities.includes(CAPABILITY_TEMP_CLONE_WORKTREE_V1);
}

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
  AttachTempCloneMountRequest,
  AttachTempCloneMountRequest__Output,
  AttachTempCloneMountResponse,
  AttachTempCloneMountResponse__Output,
  BatchUpdateRepoTagsResponse,
  BatchUpdateRepoTagsResponse__Output,
  DiscoveredWorktreeItem,
  DiscoveredWorktreeItem__Output,
  DiscoverProjectWorktreesRequest,
  DiscoverProjectWorktreesRequest__Output,
  DiscoverProjectWorktreesResponse,
  DiscoverProjectWorktreesResponse__Output,
  InspectTempCloneMountRequest,
  InspectTempCloneMountRequest__Output,
  InspectTempCloneMountResponse,
  InspectTempCloneMountResponse__Output,
  PathTranslateDirection,
  PathTranslateDirection__Output,
  ProjectMount,
  ProjectMount__Output,
  ProjectMountSpec,
  ProjectMountSpec__Output,
  ProjectSummary,
  ProjectSummary__Output,
  ProjectTopologyChangedNotice,
  ProjectTopologyChangedNotice__Output,
  PromoteTempCloneMountRequest,
  PromoteTempCloneMountRequest__Output,
  PromoteTempCloneMountResponse,
  PromoteTempCloneMountResponse__Output,
  RegisteredRepo,
  RepoContextFile,
  RepoContextFile__Output,
  RepoGitMeta,
  RepoGitMeta__Output,
  RepoTagRef,
  RepoTagRef__Output,
  TempCloneProgressNotice,
  TempCloneProgressNotice__Output,
  TempCloneSpec,
  TempCloneSpec__Output,
  TranslatedPathEntry,
  TranslatedPathEntry__Output,
  UpdateProjectMountOptionsRequest,
  UpdateProjectMountOptionsRequest__Output,
  UpdateProjectMountOptionsResponse,
  UpdateProjectMountOptionsResponse__Output,
  WorktreeDiscoveredNotice,
  WorktreeDiscoveredNotice__Output,
};

// ==============================
// 虚拟项目状态字面量与请求/响应载荷
// ==============================

/** 虚拟项目挂载布局模式：`empty`（0 挂载）、`single`（单仓）或 `multi`（多仓）。 */
export type ProjectLayoutMode = 'empty' | 'single' | 'multi';

/** 虚拟项目挂载点健康状态：`active`（正常）、`missing`（目标缺失）或 `detached`（已卸载）。 */
export type ProjectMountStatus = 'active' | 'missing' | 'detached';

/** 虚拟项目挂载点类型：`repo_link`（项目库目录/独立工作目录）或 `temp_clone`（远端临时克隆）。 */
export type ProjectMountKind = 'repo_link' | 'temp_clone';

/** 虚拟项目拓扑变更通知动作类型。 */
export type ProjectTopologyAction =
  | 'attach'
  | 'detach'
  | 'switch_worktree'
  | 'missing'
  | 'deleted'
  | 'renamed'
  | 'attach_temp_clone'
  | 'promote_temp_clone'
  | 'auto_attach_worktree';

/** 临时克隆远端 Git 仓库规格入参（`design/0105`）。 */
export interface TempCloneSpecInput {
  /** 远端 Git 仓库地址（支持 `https://`、`ssh://`、`git@host:org/repo.git`、明文 `http://`）。 */
  remoteUrl: string;
  /** 可选指定分支、标签或提交哈希。 */
  cloneRef?: string;
  /** 可选浅克隆深度（`0` 且 `fullClone` 为 `false` 时默认使用 `--depth 1`）。 */
  depth?: number;
  /** 为 `true` 时执行完整克隆，忽略 `depth`。 */
  fullClone?: boolean;
  /** 可选挂载别名（留空时由守护进程从地址末段自动推导）。 */
  mountAlias?: string;
}

/** 建项目/建会话时使用的结构化挂载规格入参（`design/0105`）。 */
export interface ProjectMountSpecInput {
  /** 已登记项目库 ID（与 `tempClone` 互斥）。 */
  repoId?: string;
  /** 可选挂载别名。 */
  mountAlias?: string;
  /** 可选直选既有独立工作目录绝对路径。 */
  worktreePath?: string;
  /** 可选直选或对应工作目录分支名。 */
  worktreeBranch?: string;
  /** 可选基于 `baseRef` 新建分支独立工作目录的分支名。 */
  createBranch?: string;
  /** 可选新建分支时的起始引用（默认 `HEAD`）。 */
  baseRef?: string;
  /** 是否开启自动挂入该主项目后续新建的独立工作目录。 */
  autoAttachNewWorktrees?: boolean;
  /** 可选远端临时克隆规格（与 `repoId` 互斥）。 */
  tempClone?: TempCloneSpecInput | null;
}

/** 欢迎页新建会话草稿中的结构化挂载条目（兼容项目库、直选工作目录、新建分支与临时克隆，`design/0105`）。 */
export interface DraftMountSpec extends ProjectMountSpecInput {
  /** 渲染层草稿项稳定标识（用于移除、去重与右侧栏聚焦映射）。 */
  draftId?: string;
}

/** 将前端 {@link ProjectMountSpecInput} 规范化为线缆 {@link ProjectMountSpec}。 */
export function toWireProjectMountSpec(spec: ProjectMountSpecInput): ProjectMountSpec {
  const wire: ProjectMountSpec = {};
  if (spec.repoId?.trim()) wire.repoId = spec.repoId.trim();
  if (spec.mountAlias?.trim()) wire.mountAlias = spec.mountAlias.trim();
  if (spec.worktreePath?.trim()) wire.worktreePath = spec.worktreePath.trim();
  if (spec.worktreeBranch?.trim()) wire.worktreeBranch = spec.worktreeBranch.trim();
  if (spec.createBranch?.trim()) wire.createBranch = spec.createBranch.trim();
  if (spec.baseRef?.trim()) wire.baseRef = spec.baseRef.trim();
  if (spec.autoAttachNewWorktrees) wire.autoAttachNewWorktrees = true;
  if (spec.tempClone && spec.tempClone.remoteUrl.trim()) {
    wire.tempClone = {
      remoteUrl: spec.tempClone.remoteUrl.trim(),
      ...(spec.tempClone.cloneRef?.trim() ? { cloneRef: spec.tempClone.cloneRef.trim() } : {}),
      ...(spec.tempClone.depth !== undefined && spec.tempClone.depth > 0
        ? { depth: Math.trunc(spec.tempClone.depth) }
        : {}),
      ...(spec.tempClone.fullClone ? { fullClone: true } : {}),
      ...(spec.tempClone.mountAlias?.trim()
        ? { mountAlias: spec.tempClone.mountAlias.trim() }
        : {}),
    };
  }
  return wire;
}

/** 判断结构化挂载规格列表中是否包含至少一项远端临时克隆（用于自动抬升 RPC 超时至 `210_000ms`）。 */
export function hasTempCloneMountSpec(
  specs: readonly ProjectMountSpecInput[] | null | undefined,
): boolean {
  if (!Array.isArray(specs) || specs.length === 0) return false;
  return specs.some((item) => Boolean(item?.tempClone && item.tempClone.remoteUrl?.trim()));
}

/** 判断远端地址是否使用明文非加密传输协议（`http://` 或 `git://`，用于渲染层琥珀色风险提示）。 */
export function isPlainHttpGitUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = (rawUrl ?? '').trim().toLowerCase();
  return trimmed.startsWith('http://') || trimmed.startsWith('git://');
}

/** 从临时克隆规格推导用于展示的简洁名称（优先 `mountAlias`，其次取地址末段仓库名）。 */
export function deriveTempCloneAlias(
  spec: Pick<TempCloneSpecInput, 'mountAlias' | 'remoteUrl'> | null | undefined,
): string {
  if (!spec) return '';
  const alias = (spec.mountAlias ?? '').trim();
  if (alias) return alias;
  const raw = (spec.remoteUrl ?? '').trim().replace(/[\\/]+$/, '');
  if (!raw) return '';
  const stripped = raw.replace(/\.git$/i, '');
  const parts = stripped.split(/[/:\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? stripped;
}

/**
 * 面向 L0–L2 界面脱敏格式化挂载点目标展示文本（`design/0105 §3.1`）。
 *
 * @remarks
 * - `mountKind === 'temp_clone'` 时始终返回 `mount.remoteUrl || mount.mountAlias`，
 *   绝不向用户暴露受管存储路径 `~/.verdor/daemon/p/<hash>/`；
 * - 其余普通/独立工作目录挂载返回 `mount.activeTargetPath || mount.originRootPath || mount.mountAlias`。
 */
export function formatMountDisplayTarget(
  mount:
    | Pick<
        ProjectMount__Output,
        'mountKind' | 'remoteUrl' | 'mountAlias' | 'activeTargetPath' | 'originRootPath'
      >
    | null
    | undefined,
): string {
  if (!mount) return '';
  if (mount.mountKind === 'temp_clone') {
    return (mount.remoteUrl || '').trim() || (mount.mountAlias || '').trim();
  }
  return (
    (mount.activeTargetPath || '').trim() ||
    (mount.originRootPath || '').trim() ||
    (mount.mountAlias || '').trim()
  );
}

/** 归一化单条 `ProjectMount`（兼容 gRPC-JS 与 Connect-Web Proto3 JSON 省略默认值与 camelCase/snake_case）。 */
export function normalizeProjectMount(
  raw: Partial<ProjectMount> | Partial<ProjectMount__Output> | Record<string, unknown> | null | undefined,
): ProjectMount__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawKind = String(rec.mountKind ?? rec.mount_kind ?? '').trim();
  return {
    mountId: String(rec.mountId ?? rec.mount_id ?? ''),
    repoId: String(rec.repoId ?? rec.repo_id ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    originRootPath: String(rec.originRootPath ?? rec.origin_root_path ?? ''),
    activeTargetPath: String(rec.activeTargetPath ?? rec.active_target_path ?? ''),
    activeWorktreeBranch: String(rec.activeWorktreeBranch ?? rec.active_worktree_branch ?? ''),
    status: String(rec.status ?? 'active') || 'active',
    isWorktree: Boolean(rec.isWorktree ?? rec.is_worktree),
    sortOrder: Number(rec.sortOrder ?? rec.sort_order ?? 0) || 0,
    mountKind: rawKind === 'temp_clone' ? 'temp_clone' : rawKind || 'repo_link',
    remoteUrl: String(rec.remoteUrl ?? rec.remote_url ?? ''),
    cloneRef: String(rec.cloneRef ?? rec.clone_ref ?? ''),
    cloneDepth: Number(rec.cloneDepth ?? rec.clone_depth ?? 0) || 0,
    parentMountId: String(rec.parentMountId ?? rec.parent_mount_id ?? ''),
    autoAttachNewWorktrees: Boolean(
      rec.autoAttachNewWorktrees ?? rec.auto_attach_new_worktrees,
    ),
  };
}

/** 归一化单条 `ProjectSummary`（补齐 Connect-Web Proto3 JSON 省略的 `mounts` 与新增挂载字段）。 */
export function normalizeProjectSummary(
  raw: Partial<ProjectSummary> | Partial<ProjectSummary__Output> | Record<string, unknown> | null | undefined,
): ProjectSummary__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawMounts = rec.mounts;
  return {
    projectId: String(rec.projectId ?? rec.project_id ?? ''),
    projectHash: String(rec.projectHash ?? rec.project_hash ?? ''),
    displayName: String(rec.displayName ?? rec.display_name ?? ''),
    projectionDir: String(rec.projectionDir ?? rec.projection_dir ?? ''),
    layoutMode: String(rec.layoutMode ?? rec.layout_mode ?? 'empty') || 'empty',
    mounts: Array.isArray(rawMounts) ? rawMounts.map((item) => normalizeProjectMount(item as Record<string, unknown>)) : [],
    createdUnixMs: String(rec.createdUnixMs ?? rec.created_unix_ms ?? '0'),
    updatedUnixMs: String(rec.updatedUnixMs ?? rec.updated_unix_ms ?? '0'),
    archivedUnixMs: String(rec.archivedUnixMs ?? rec.archived_unix_ms ?? '0'),
  };
}

/** 归一化单条新发现独立工作目录候选 `DiscoveredWorktreeItem`（`design/0105`）。 */
export function normalizeDiscoveredWorktreeItem(
  raw:
    | Partial<DiscoveredWorktreeItem>
    | Partial<DiscoveredWorktreeItem__Output>
    | Record<string, unknown>
    | null
    | undefined,
): DiscoveredWorktreeItem__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    repoId: String(rec.repoId ?? rec.repo_id ?? ''),
    parentMountId: String(rec.parentMountId ?? rec.parent_mount_id ?? ''),
    repoDisplayName: String(rec.repoDisplayName ?? rec.repo_display_name ?? ''),
    worktreePath: String(rec.worktreePath ?? rec.worktree_path ?? ''),
    branch: String(rec.branch ?? ''),
    headCommit: String(rec.headCommit ?? rec.head_commit ?? ''),
    alreadyMounted: Boolean(rec.alreadyMounted ?? rec.already_mounted),
  };
}

/** 归一化 `InspectTempCloneMountResponse`（`design/0105`）。 */
export function normalizeInspectTempCloneMountResult(
  raw:
    | Partial<InspectTempCloneMountResponse>
    | Partial<InspectTempCloneMountResponse__Output>
    | Record<string, unknown>
    | null
    | undefined,
): InspectTempCloneMountResult {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    mountId: String(rec.mountId ?? rec.mount_id ?? ''),
    remoteUrl: String(rec.remoteUrl ?? rec.remote_url ?? ''),
    activeBranch: String(rec.activeBranch ?? rec.active_branch ?? ''),
    headCommitSha: String(rec.headCommitSha ?? rec.head_commit_sha ?? ''),
    dirtyFileCount: Number(rec.dirtyFileCount ?? rec.dirty_file_count ?? 0) || 0,
    unpushedCommitCount: Number(rec.unpushedCommitCount ?? rec.unpushed_commit_count ?? 0) || 0,
    stashCount: Number(rec.stashCount ?? rec.stash_count ?? 0) || 0,
    inspectFailed: Boolean(rec.inspectFailed ?? rec.inspect_failed),
    hasUnsavedChanges: Boolean(rec.hasUnsavedChanges ?? rec.has_unsaved_changes),
    diskUsageBytes: String(rec.diskUsageBytes ?? rec.disk_usage_bytes ?? '0'),
  };
}

/** 归一化 `TempCloneProgressNotice` 实时进度通知（`design/0105`）。 */
export function normalizeTempCloneProgressNotice(
  raw:
    | Partial<TempCloneProgressNotice>
    | Partial<TempCloneProgressNotice__Output>
    | Record<string, unknown>
    | null
    | undefined,
): TempCloneProgressNotice__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    projectId: String(rec.projectId ?? rec.project_id ?? ''),
    clientOperationId: String(rec.clientOperationId ?? rec.client_operation_id ?? ''),
    remoteUrl: String(rec.remoteUrl ?? rec.remote_url ?? ''),
    mountAlias: String(rec.mountAlias ?? rec.mount_alias ?? ''),
    stage: String(rec.stage ?? ''),
    percent: Number(rec.percent ?? 0) || 0,
    detail: String(rec.detail ?? ''),
    errorReason: String(rec.errorReason ?? rec.error_reason ?? ''),
  };
}

/** 归一化 `WorktreeDiscoveredNotice` 新工作目录发现通知（`design/0105`）。 */
export function normalizeWorktreeDiscoveredNotice(
  raw:
    | Partial<WorktreeDiscoveredNotice>
    | Partial<WorktreeDiscoveredNotice__Output>
    | Record<string, unknown>
    | null
    | undefined,
): WorktreeDiscoveredNotice__Output {
  const rec = (raw ?? {}) as Record<string, unknown>;
  const rawSessionIds = rec.sessionIds ?? rec.session_ids;
  const rawItem = rec.item;
  return {
    projectId: String(rec.projectId ?? rec.project_id ?? ''),
    sessionIds: Array.isArray(rawSessionIds)
      ? rawSessionIds.filter((item): item is string => typeof item === 'string')
      : [],
    item:
      rawItem && typeof rawItem === 'object'
        ? normalizeDiscoveredWorktreeItem(rawItem as Record<string, unknown>)
        : null,
    autoAttached: Boolean(rec.autoAttached ?? rec.auto_attached),
  };
}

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
  /** 可选结构化初始挂载规格列表（支持直选工作目录、新建分支与远端临时克隆，`design/0105`）。 */
  initialMounts?: ProjectMountSpecInput[];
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
  /** 非空时基于 `baseRef` 新建分支独立工作目录并立即并列挂载（`design/0105`）。 */
  createBranch?: string;
  /** 新建分支独立工作目录时的基线引用（默认 `HEAD`，`design/0105`）。 */
  baseRef?: string;
  /** 是否开启自动挂入该主项目后续新建的独立工作目录（`design/0105`）。 */
  autoAttachNewWorktrees?: boolean;
  /** 可选归属主项目挂载点 ID（用于新发现/并列工作目录溯源，`design/0105`）。 */
  parentMountId?: string;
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
  /** 移除含未保存改动的临时克隆时，必须显式二次确认（`design/0105`）。 */
  confirmDiscardTempClone?: boolean;
}

/** 向虚拟项目附加远端临时克隆挂载点的请求参数（`design/0105`）。 */
export interface AttachTempCloneMountInput {
  /** 目标虚拟项目 ID。 */
  projectId: string;
  /** 临时克隆远端仓库规格。 */
  spec: TempCloneSpecInput;
  /** 客户端生成的幂等与取消关联操作 ID；省略时自动生成 UUID。 */
  clientOperationId?: string;
}

/** `attachTempCloneMount` 客户端调用可选控制项（支持 `AbortSignal` 取消穿透）。 */
export interface AttachTempCloneMountOptions {
  /** 中止信号：触发后穿透调用主进程 gRPC `call.cancel()` 或 Web `AbortController.abort()`。 */
  signal?: AbortSignal;
}

/** 附加远端临时克隆挂载点成功后的响应载荷（`design/0105`）。 */
export interface AttachTempCloneMountResult {
  /** 更新后的虚拟项目摘要。 */
  project: ProjectSummary__Output;
  /** 新建的临时克隆挂载点详情。 */
  mount?: ProjectMount__Output;
  /** 克隆完成后的 HEAD 提交哈希。 */
  headCommitSha: string;
  /** 克隆完成后的当前活动分支名。 */
  activeBranch: string;
  /** 是否通过明文非加密 `http://` 协议拉取。 */
  insecureTransport: boolean;
}

/** 检查临时克隆挂载点未保存改动与磁盘占用的请求参数（`design/0105`）。 */
export interface InspectTempCloneMountInput {
  projectId: string;
  mountId: string;
}

/** 临时克隆挂载点只读状态探测结果（`design/0105`）。 */
export type InspectTempCloneMountResult = InspectTempCloneMountResponse__Output;

/** 将临时克隆挂载点一键转正并登记至本机项目库的请求参数（`design/0105`）。 */
export interface PromoteTempCloneMountInput {
  projectId: string;
  mountId: string;
  /** 转正落盘的目标本机文件夹绝对路径（须为空目录或尚未存在）。 */
  targetRootPath: string;
  /** 可选显示名称。 */
  displayName?: string;
  /** 可选项目简介。 */
  description?: string;
  /** 可选全局标签 ID 列表。 */
  tagIds?: string[];
  /** 为 `true` 时覆盖活跃 Turn 写锁检查。 */
  force?: boolean;
}

/** 临时克隆一键转正成功后的响应载荷（`design/0105`）。 */
export interface PromoteTempCloneMountResult {
  /** 新登记至项目库的本地仓库记录。 */
  repo: RegisteredRepo__Output;
  /** 更新后的虚拟项目摘要。 */
  project: ProjectSummary__Output;
  /** 更新为常规项目库链接后的挂载点详情。 */
  mount?: ProjectMount__Output;
}

/** 更新虚拟项目指定挂载点运行时选项的请求参数（`design/0105`）。 */
export interface UpdateProjectMountOptionsInput {
  projectId: string;
  mountId: string;
  autoAttachNewWorktrees: boolean;
}

/** 更新挂载点选项成功后的响应载荷（`design/0105`）。 */
export interface UpdateProjectMountOptionsResult {
  project: ProjectSummary__Output;
  mount?: ProjectMount__Output;
}

/** 主动扫描虚拟项目已挂载主项目的新建独立工作目录候选的请求参数（`design/0105`）。 */
export interface DiscoverProjectWorktreesInput {
  projectId: string;
}

/** 扫描新发现独立工作目录候选的响应载荷（`design/0105`）。 */
export interface DiscoverProjectWorktreesResult {
  candidates: DiscoveredWorktreeItem__Output[];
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

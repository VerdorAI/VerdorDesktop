/**
 * `[Shared]` 工作区文件补全、直接 FS/Git 读写、Worktree 与斜杠命令共享类型。
 *
 * @remarks
 * 本模块仅从生成的 `verdor.core.v1` 类型定义重导出工作区领域输出模型并声明纯请求输入 DTO
 * （承接 `design/0009`、`design/0010`、`design/0015` 与 `design/0017`），
 * 不包含任何运行时依赖，供主进程 `WorkspaceRpcService`、Preload 与渲染层共同引用。
 */

import type { CommitWorkspaceChangesResponse__Output } from '../gen/verdor/core/v1/CommitWorkspaceChangesResponse';
import type { DirectoryEntry__Output } from '../gen/verdor/core/v1/DirectoryEntry';
import type { DiscardWorkspaceFilesResponse__Output } from '../gen/verdor/core/v1/DiscardWorkspaceFilesResponse';
import type { GetFileDiffContentsResponse__Output } from '../gen/verdor/core/v1/GetFileDiffContentsResponse';
import type { GetFileDiffResponse__Output } from '../gen/verdor/core/v1/GetFileDiffResponse';
import type { GetGitCommitDetailResponse__Output } from '../gen/verdor/core/v1/GetGitCommitDetailResponse';
import type { GetGitStatusResponse__Output } from '../gen/verdor/core/v1/GetGitStatusResponse';
import type { GitCommitFileChange__Output } from '../gen/verdor/core/v1/GitCommitFileChange';
import type { GitCommitSortOrder, GitCommitSortOrder__Output } from '../gen/verdor/core/v1/GitCommitSortOrder';
import type { GitCommitSummary__Output } from '../gen/verdor/core/v1/GitCommitSummary';
import type { GitFileChange__Output } from '../gen/verdor/core/v1/GitFileChange';
import type { GitRefDecoration__Output } from '../gen/verdor/core/v1/GitRefDecoration';
import type { ImportSkillResponse__Output } from '../gen/verdor/core/v1/ImportSkillResponse';
import type { ListDirectoryResponse__Output } from '../gen/verdor/core/v1/ListDirectoryResponse';
import type { ListGitCommitsResponse__Output } from '../gen/verdor/core/v1/ListGitCommitsResponse';
import type { LocalSkillCandidate, LocalSkillCandidate__Output } from '../gen/verdor/core/v1/LocalSkillCandidate';
import type { MentionCandidate__Output } from '../gen/verdor/core/v1/MentionCandidate';
import type { ReadExternalFileResponse__Output } from '../gen/verdor/core/v1/ReadExternalFileResponse';
import type { ReadSkillContentResponse__Output } from '../gen/verdor/core/v1/ReadSkillContentResponse';
import type { ReadWorkspaceFileResponse__Output } from '../gen/verdor/core/v1/ReadWorkspaceFileResponse';
import type { ScanLocalSkillsResponse__Output } from '../gen/verdor/core/v1/ScanLocalSkillsResponse';
import type {
  SkillInfo,
  SkillInfo__Output as ProtoSkillInfo__Output,
} from '../gen/verdor/core/v1/SkillInfo';
import type { SlashCommandInfo__Output } from '../gen/verdor/core/v1/SlashCommandInfo';
import type { StageWorkspaceFilesResponse__Output } from '../gen/verdor/core/v1/StageWorkspaceFilesResponse';
import type { SuggestCommitMessageResponse__Output } from '../gen/verdor/core/v1/SuggestCommitMessageResponse';
import type { UpdateSessionSkillsResponse__Output } from '../gen/verdor/core/v1/UpdateSessionSkillsResponse';
import type { WatchWorkspaceDirsResponse__Output } from '../gen/verdor/core/v1/WatchWorkspaceDirsResponse';
import type { WorkspaceFsChangedNotice__Output } from '../gen/verdor/core/v1/WorkspaceFsChangedNotice';
import type { WorktreeInfo__Output } from '../gen/verdor/core/v1/WorktreeInfo';
import type { WorktreeMode } from '../gen/verdor/core/v1/WorktreeMode';

// ==============================
// Proto 工作区领域类型重导出
// ==============================

export type {
  CommitWorkspaceChangesResponse__Output,
  DirectoryEntry__Output,
  DiscardWorkspaceFilesResponse__Output,
  GetFileDiffContentsResponse__Output,
  GetFileDiffResponse__Output,
  GetGitCommitDetailResponse__Output,
  GetGitStatusResponse__Output,
  GitCommitFileChange__Output,
  GitCommitSortOrder,
  GitCommitSortOrder__Output,
  GitCommitSummary__Output,
  GitFileChange__Output,
  GitRefDecoration__Output,
  ImportSkillResponse__Output,
  ListDirectoryResponse__Output,
  ListGitCommitsResponse__Output,
  LocalSkillCandidate,
  LocalSkillCandidate__Output,
  MentionCandidate__Output,
  ReadExternalFileResponse__Output,
  ReadSkillContentResponse__Output,
  ReadWorkspaceFileResponse__Output,
  ScanLocalSkillsResponse__Output,
  SkillInfo,
  SlashCommandInfo__Output,
  StageWorkspaceFilesResponse__Output,
  SuggestCommitMessageResponse__Output,
  UpdateSessionSkillsResponse__Output,
  WatchWorkspaceDirsResponse__Output,
  WorkspaceFsChangedNotice__Output,
  WorktreeInfo__Output,
  WorktreeMode,
};

/**
 * 技能元信息输出契约（对 `design/0087` 新增的外部只读发现与去重字段保留可选，兼容旧版 Daemon 与存量单测桩）。
 */
export type SkillInfo__Output = Omit<
  ProtoSkillInfo__Output,
  | 'originEcosystem'
  | 'readonlyExternal'
  | 'originKey'
  | 'discoveryApprovalState'
  | 'shadowedEcosystems'
  | 'sourceSha256'
  | 'originScope'
> & {
  originEcosystem?: string;
  readonlyExternal?: boolean;
  originKey?: string;
  discoveryApprovalState?: string;
  shadowedEcosystems?: string[];
  sourceSha256?: string;
  originScope?: string;
};

// ==============================
// 工作区直接 FS/Git 与 Worktree 请求输入 DTO
// ==============================

/** 创建隔离 Git Worktree 的请求参数。 */
export interface CreateWorktreeInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 目标分支名称。 */
  readonly branch: string;
  /** 可选基准提交或分支引用（为空默认 HEAD）。 */
  readonly baseRef?: string;
  /** 可选自定义 Worktree 目标目录路径。 */
  readonly path?: string;
}

/** 移除非主 Git Worktree 的请求参数。 */
export interface RemoveWorktreeInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 待移除的 Worktree 目录路径。 */
  readonly worktreePath: string;
  /** 是否强制删除包含未提交变更的脏 Worktree。 */
  readonly force?: boolean;
}

/** 拉取单个文件 Unified Diff 的请求参数（`design/0009`）。 */
export interface GetFileDiffInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 相对工作区根的 POSIX 路径。 */
  readonly relativePath: string;
  /** `true` 读取已暂存差异（`--cached`），`false` 读取工作区未暂存或未跟踪差异。 */
  readonly staged?: boolean;
  /** 上下文行数，默认 `3`。 */
  readonly contextLines?: number;
  /** 最大返回字节数，上限 `524288`（512 KiB）。 */
  readonly maxBytes?: number;
}

/** 拉取单个文件双侧（或冲突三阶段）完整 UTF-8 原文的请求参数（`design/0103`）。 */
export interface GetFileDiffContentsInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 相对工作区根的 POSIX 路径。 */
  readonly relativePath: string;
  /** `true` 读取已暂存差异（HEAD vs Index），`false` 读取工作树差异或冲突三阶段。 */
  readonly staged?: boolean;
  /** 非空时读取指定提交与其父提交的完整文件对比。 */
  readonly commitHash?: string;
  /** 单侧最大字节数（由服务端钳位：双栏 `<= 1.5 MiB`，三栏冲突 `<= 768 KiB`）。 */
  readonly maxSideBytes?: number;
  /** Merge Commit 对比时指定父提交下标（0-based）。 */
  readonly parentIndex?: number;
  /** 重命名/复制文件的旧路径（留空时由 Daemon 在工作区态自动回查）。 */
  readonly oldRelativePath?: string;
}

/** 分页查询 Git 只读提交历史的请求参数（`design/0070`）。 */
export interface ListGitCommitsInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 可选分支/标签/引用过滤条件（留空时遍历全部分支与标签，并排除 `refs/verdor/*`）。 */
  readonly refFilter?: string;
  /** 可选搜索关键词（标题、作者或短哈希前缀，上限 128 字符）。 */
  readonly searchQuery?: string;
  /** 每页提交条数（默认 `80`，上限 `200`）。 */
  readonly pageSize?: number;
  /** 分页跳过条数（默认 `0`，上限 `100000`）。 */
  readonly skip?: number;
  /** 排序策略：`'topo'`（拓扑顺序，默认）或 `'date'`（按时间顺序），也兼容 Proto 枚举值。 */
  readonly sortOrder?: 'topo' | 'date' | GitCommitSortOrder;
}

/** 查询单个 Git 提交元信息与变更文件清单的请求参数（`design/0070`）。 */
export interface GetGitCommitDetailInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 目标提交哈希（7–64 位十六进制）。 */
  readonly commitHash: string;
  /** 对比基准父提交索引（默认 `0`，即第一父提交）。 */
  readonly parentIndex?: number;
}

/** 查询单个 Git 提交内指定文件 Unified Diff 的请求参数（`design/0070`）。 */
export interface GetGitCommitFileDiffInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 目标提交哈希（7–64 位十六进制）。 */
  readonly commitHash: string;
  /** 目标文件相对仓库根路径（纯词法校验，允许历史已删文件）。 */
  readonly relativePath: string;
  /** 对比基准父提交索引（默认 `0`，即第一父提交）。 */
  readonly parentIndex?: number;
  /** 上下文行数，默认 `3`。 */
  readonly contextLines?: number;
  /** 最大返回字节数，上限 `524288`（512 KiB）。 */
  readonly maxBytes?: number;
  /** 重命名/复制文件的旧相对路径（非空时传 `-M -- <old> <new>`）。 */
  readonly oldRelativePath?: string;
}

/** 暂存或取消暂存工作区文件的请求参数。 */
export interface StageWorkspaceFilesInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 待操作相对路径列表；空数组表示全量暂存/取消暂存。 */
  readonly paths?: readonly string[];
  /** `true` 表示取消暂存，`false` 表示加入暂存区。 */
  readonly unstage?: boolean;
}

/** 丢弃/回滚指定工作区文件改动的请求参数。 */
export interface DiscardWorkspaceFilesInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 待丢弃的相对路径列表（严禁为空）。 */
  readonly paths: readonly string[];
}

/** 提交已暂存工作区变更的请求参数。 */
export interface CommitWorkspaceChangesInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 提交说明正文。 */
  readonly message: string;
  /** 是否执行 `--amend` 追加修正上一次提交。 */
  readonly amend?: boolean;
}

/** 基于已暂存变更生成提交说明草稿的统一请求载荷（`design/0067`）。 */
export interface SuggestCommitMessageInput {
  readonly workspaceRoot: string;
  readonly projectId?: string;
  readonly mountId?: string;
  readonly locale?: string;
  readonly preferSource?: 'auto' | 'builtin' | 'plugin';
}

/** 按层列出工作区目录条目的请求参数（`design/0010`）。 */
export interface ListDirectoryInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 相对目录路径（空字符串表示根目录）。 */
  readonly relativeDir?: string;
  /** 是否包含命中 `.gitignore` 的忽略条目。 */
  readonly includeIgnored?: boolean;
}

/** 读取工作区受限文件正文或白名单图片二进制内容的请求参数（`design/0010`）。 */
export interface ReadWorkspaceFileInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 相对工作区根的文件路径。 */
  readonly relativePath: string;
  /** 文本分段读取字节偏移，默认 `0`。 */
  readonly offsetBytes?: number;
  /** 单次读取字节上限（文本硬上限 256 KiB，白名单图像硬上限 2 MiB）。 */
  readonly maxBytes?: number;
  /** 是否允许在命中安全图像 MIME 时回传 `binaryData`。 */
  readonly allowBinaryImage?: boolean;
}

/** 工作区文件受控写回请求参数（支持可选 `expectedSha256` 乐观锁防覆盖、`createIfMissing` 与 `forceOverwrite`）。 */
export interface WriteWorkspaceFileInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 相对工作区根的文件路径。 */
  readonly relativePath: string;
  /** 待写回的完整 UTF-8 文本正文。 */
  readonly textContent: string;
  /** 可选乐观锁 SHA-256；非空时需与当前磁盘文件摘要一致。 */
  readonly expectedSha256?: string;
  /** 为 `true` 且 `expectedSha256` 为空时，允许在工作区边界内原子新建缺失文件（用于外部删除后恢复写盘）。 */
  readonly createIfMissing?: boolean;
  /** 为 `true` 时忽略 `expectedSha256` 冲突保护，强制覆盖目标常规文件。 */
  readonly forceOverwrite?: boolean;
}

/** 工作区文件写回响应（含乐观锁冲突时的最新磁盘正文与摘要，供前端展示差异对比）。 */
export interface WriteWorkspaceFileResult {
  /** 写回后的文件总字节数（冲突时为 0 或最新字节数）。 */
  readonly totalBytes: number;
  /** 写回后的最新 SHA-256 十六进制摘要（冲突时为空或由 `latestSha256` 提供）。 */
  readonly sha256: string;
  /** 写回后的文件修改时间 Unix 毫秒时间戳。 */
  readonly modTimeUnixMs?: number;
  /** 是否因 `expectedSha256` 不匹配发生乐观锁冲突。 */
  readonly conflict?: boolean;
  /** 冲突时服务端回传的最新磁盘文本内容。 */
  readonly latestTextContent?: string;
  /** 冲突时服务端回传的最新磁盘 SHA-256 摘要。 */
  readonly latestSha256?: string;
}

/**
 * 渲染层安全的读取工作区文件响应（兼容主进程 `Uint8Array` 结构化克隆与纯 Web base64 解码）。
 */
export interface ReadWorkspaceFileResult {
  /** UTF-8 文本正文。 */
  readonly textContent: string;
  /** 安全图像二进制字节（非图像或二进制关闭时为空数组）。 */
  readonly binaryData: Uint8Array;
  /** 是否被字节上限截断。 */
  readonly truncated: boolean;
  /** 是否被探测为二进制文件。 */
  readonly isBinary: boolean;
  /** 探测到的 MIME 类型。 */
  readonly detectedMime: string;
  /** 文件总字节数。 */
  readonly totalBytes: number;
  /** 文件内容 SHA-256 十六进制摘要。 */
  readonly sha256: string;
}

/** 读取仓库之外受控外部常规文件的请求参数（`bugs/0026`）。 */
export interface ReadExternalFileInput {
  /** 外部文件绝对路径或宿主机 `~/` 路径。 */
  readonly path: string;
  /** 文本分段读取字节偏移，默认 `0`。 */
  readonly offsetBytes?: number;
  /** 单次读取字节上限（文本硬上限 256 KiB，白名单位图硬上限 2 MiB）。 */
  readonly maxBytes?: number;
  /** 是否允许在命中安全图像 MIME 时回传 `binaryData`。 */
  readonly allowBinaryImage?: boolean;
}

/**
 * 读取仓库之外受控外部常规文件的安全响应，附带服务端规范解析路径。
 */
export interface ReadExternalFileResult extends ReadWorkspaceFileResult {
  /** 经 `~/` 展开与符号链接解析后的规范绝对路径。 */
  readonly resolvedPath: string;
}

/** 注册工作区活跃展开目录 `fsnotify` 监听的请求参数。 */
export interface WatchWorkspaceDirsInput {
  /** 工作区根目录绝对路径。 */
  readonly workspaceRoot: string;
  /** 当前已展开且需要监听的相对目录列表。 */
  readonly relativeDirs: readonly string[];
  /** 是否同步监听 `.git` 元数据变更以驱动 Git 状态刷新。 */
  readonly includeGitDir?: boolean;
  /** 多端监听隔离订阅 ID（BUG 0113）。 */
  readonly subscriptionId?: string;
  /** 调用方客户端实例 ID（可选，缺省由 Daemon 从请求头提取）。 */
  readonly clientInstanceId?: string;
  /** 同订阅内单调递增的修订号，防止乱序旧包覆盖最新订阅。 */
  readonly subscriptionRevision?: string | number;
}

/**
 * 查询可用技能（Skill）清单的扩展请求参数（支持按工作区、会话或虚拟项目作用域查询）。
 */
export interface ListSkillsInput {
  /** 可选工作区根目录绝对路径。 */
  readonly workspacePath?: string;
  /** 可选受管会话 ID（传入时附带该会话的显式启停状态）。 */
  readonly sessionId?: string;
  /** 可选虚拟项目 ID（传入时汇聚活跃挂载仓库的技能）。 */
  readonly projectId?: string;
}

/**
 * 更新指定会话动态技能启用/禁用名单的请求参数（`design/0017`）。
 */
export interface UpdateSessionSkillsInput {
  /** 目标受管会话 ID。 */
  readonly sessionId: string;
  /** 本次显式启用的技能名称列表。 */
  readonly enabledSkillNames?: readonly string[];
  /** 本次显式禁用的技能名称列表。 */
  readonly disabledSkillNames?: readonly string[];
}

/**
 * 更新会话技能开关后的响应载荷（已对 `activeSkills` 做空数组归一化）。
 */
export interface UpdateSessionSkillsResult {
  /** 变更后当前会话实际生效的技能快照列表。 */
  readonly activeSkills: readonly SkillInfo__Output[];
}

/**
 * 只读预览已发现技能（`SKILL.md` 及参考文档）的请求参数（`design/0037`）。
 */
export interface ReadSkillContentInput {
  readonly name: string;
  readonly scope?: string;
  readonly workspaceRoot?: string;
  readonly sessionId?: string;
  readonly projectId?: string;
  readonly resourcePath?: string;
}

/**
 * 归一化只读技能正文响应（兼容 Connect-Web 空 `references` 省略）。
 */
export function normalizeReadSkillContentResponse(
  raw?: Partial<ReadSkillContentResponse__Output> | null,
): ReadSkillContentResponse__Output {
  return {
    name: typeof raw?.name === 'string' ? raw.name : '',
    resourcePath: typeof raw?.resourcePath === 'string' ? raw.resourcePath : 'SKILL.md',
    content: typeof raw?.content === 'string' ? raw.content : '',
    truncated: Boolean(raw?.truncated),
    references: Array.isArray(raw?.references)
      ? raw.references.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [],
    sourcePluginId: typeof raw?.sourcePluginId === 'string' ? raw.sourcePluginId : '',
    sourceMarketId: typeof raw?.sourceMarketId === 'string' ? raw.sourceMarketId : '',
    path: typeof raw?.path === 'string' ? raw.path : '',
  };
}

/**
 * 将单条原始技能元信息归一化为字段齐备的 {@link SkillInfo__Output}。
 *
 * @remarks
 * 兼容 Proto3 JSON（Connect-Web）省略默认 `false` 布尔值与空字符串的序列化行为。
 */
export function normalizeSkillInfo(
  raw: Partial<SkillInfo> | Partial<SkillInfo__Output> | null | undefined,
): SkillInfo__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const asStr = (v: unknown) => (typeof v === 'string' ? v : '');
  const rawShadowed = r.shadowedEcosystems ?? r.shadowed_ecosystems;
  return {
    name: asStr(r.name),
    description: asStr(r.description),
    scope: asStr(r.scope),
    path: asStr(r.path),
    enabled: Boolean(r.enabled),
    hasReferences: Boolean(r.hasReferences ?? r.has_references),
    sourcePluginId: asStr(r.sourcePluginId ?? r.source_plugin_id),
    sourceMarketId: asStr(r.sourceMarketId ?? r.source_market_id),
    originEcosystem: asStr(r.originEcosystem ?? r.origin_ecosystem),
    readonlyExternal: Boolean(r.readonlyExternal ?? r.readonly_external),
    originKey: asStr(r.originKey ?? r.origin_key),
    discoveryApprovalState: asStr(r.discoveryApprovalState ?? r.discovery_approval_state),
    shadowedEcosystems: Array.isArray(rawShadowed)
      ? rawShadowed.map((v) => String(v ?? '')).filter(Boolean)
      : [],
    sourceSha256: asStr(r.sourceSha256 ?? r.source_sha256),
    originScope: asStr(r.originScope ?? r.origin_scope),
  };
}

/**
 * 将可能省略或为 `undefined` 的技能数组归一化为标准 {@link SkillInfo__Output} 数组。
 */
export function normalizeSkillList(
  rawList: ReadonlyArray<Partial<SkillInfo> | Partial<SkillInfo__Output>> | null | undefined,
): SkillInfo__Output[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  return rawList.map((item) => normalizeSkillInfo(item));
}

// ==============================
// 本机技能扫描与安全导入 DTO 及归一化（design/0037）
// ==============================

/** 扫描本机未托管技能候选目录的请求参数（`design/0037`）。 */
export interface ScanLocalSkillsInput {
  /** 可选工作区根目录绝对路径（附带扫描工作区内 `.agents/skills` 等目录）。 */
  readonly workspaceRoot?: string;
}

/** 本机扫描发现的单条 `SKILL.md` 技能候选摘要。 */
export interface LocalSkillCandidateDto {
  /** 技能目录标识（slug）。 */
  readonly slug: string;
  /** 技能展示名称。 */
  readonly name: string;
  /** 技能简介说明。 */
  readonly description: string;
  /** 技能所在本地目录或 `SKILL.md` 绝对路径。 */
  readonly sourcePath: string;
  /** 发现来源生态标识（如 `"agents"` | `"claude"` | `"codex"` | `"workspace"`）。 */
  readonly sourceOrigin: string;
  /** 是否已被幽篁托管目录接管。 */
  readonly alreadyManaged: boolean;
  /** 是否包含同级 `references/` 参考文档。 */
  readonly hasReferences: boolean;
}

/** 本机技能扫描响应载荷（已对 `candidates` 空数组做 Connect-Web 归一化）。 */
export interface ScanLocalSkillsResult {
  /** 扫描发现的候选技能列表。 */
  readonly candidates: readonly LocalSkillCandidateDto[];
  /** 旧版守护进程不支持该 RPC 时的温和降级标记。 */
  readonly unimplemented?: boolean;
}

/** 从 Git 仓库或本地目录安全导入托管技能的请求参数（`design/0037`）。 */
export interface ImportSkillInput {
  /** 导入来源类型：`"git"` 或 `"local"`。 */
  readonly sourceKind: 'git' | 'local';
  /** Git 仓库 URL 或本地技能目录路径。 */
  readonly sourceUri: string;
  /** 目标托管作用域：`"global"`（全局）或 `"workspace"`（当前工作区）。 */
  readonly targetScope?: 'global' | 'workspace';
  /** 目标工作区根目录路径（`targetScope === 'workspace'` 时必填）。 */
  readonly workspaceRoot?: string;
  /** 目标 slug 已存在时是否允许原子覆盖。 */
  readonly overwrite?: boolean;
  /** 可选自定义目标目录 slug（留空由守护进程从来源推导）。 */
  readonly slug?: string;
}

/** 导入托管技能后的安全响应载荷。 */
export interface ImportSkillResult {
  /** 导入完成后的技能元信息快照；若服务端未回传则为 `null`。 */
  readonly skill: SkillInfo__Output | null;
  /** 实际落盘的托管目录绝对路径。 */
  readonly installedPath: string;
  /** 本次导入是否覆盖了既有同名托管技能。 */
  readonly overwritten: boolean;
}

/**
 * 将单条原始本机技能候选归一化为字段齐备的 {@link LocalSkillCandidateDto}。
 *
 * @remarks
 * 兼容 Proto3 JSON（Connect-Web）省略默认 `false` 布尔值与空字符串的序列化行为（`incidents/0004`）。
 */
export function normalizeLocalSkillCandidate(
  raw: Partial<LocalSkillCandidate> | Partial<LocalSkillCandidate__Output> | Record<string, unknown> | null | undefined,
): LocalSkillCandidateDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const slug = typeof r.slug === 'string' ? r.slug : '';
  return {
    slug,
    name: typeof r.name === 'string' && r.name ? r.name : slug,
    description: typeof r.description === 'string' ? r.description : '',
    sourcePath: typeof r.sourcePath === 'string' ? r.sourcePath : '',
    sourceOrigin: typeof r.sourceOrigin === 'string' ? r.sourceOrigin : '',
    alreadyManaged: Boolean(r.alreadyManaged),
    hasReferences: Boolean(r.hasReferences),
  };
}

/**
 * 将原始 `ScanLocalSkillsResponse` 归一化为 {@link ScanLocalSkillsResult}。
 *
 * @remarks
 * 严格遵循 `incidents/0004` 防回归约束：Connect-Web JSON 省略空 `repeated candidates` 字段时，
 * 必须回退为空数组 `[]` 而非 `undefined`。
 */
export function normalizeScanLocalSkillsResponse(
  raw?: Partial<ScanLocalSkillsResponse__Output> | { candidates?: unknown; unimplemented?: boolean } | null,
): ScanLocalSkillsResult {
  const rawCandidates = raw && typeof raw === 'object' ? (raw as { candidates?: unknown }).candidates : undefined;
  const unimplemented =
    raw && typeof raw === 'object' && 'unimplemented' in raw
      ? Boolean((raw as { unimplemented?: boolean }).unimplemented)
      : false;
  return {
    candidates: Array.isArray(rawCandidates)
      ? rawCandidates.map((item) => normalizeLocalSkillCandidate(item as Record<string, unknown>))
      : [],
    ...(unimplemented ? { unimplemented: true } : {}),
  };
}

/**
 * 将原始 `ImportSkillResponse` 归一化为 {@link ImportSkillResult}。
 */
export function normalizeImportSkillResponse(
  raw?: Partial<ImportSkillResponse__Output> | Partial<ImportSkillResult> | Record<string, unknown> | null,
): ImportSkillResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    skill: r.skill && typeof r.skill === 'object' ? normalizeSkillInfo(r.skill as Partial<SkillInfo>) : null,
    installedPath: typeof r.installedPath === 'string' ? r.installedPath : '',
    overwritten: Boolean(r.overwritten),
  };
}

// ==============================
// Git 只读提交历史 Proto3 JSON 归一化（design/0070）
// ==============================

function toNonNegInt(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.trunc(n);
}

function toInt64String(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim() || '0';
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(Math.trunc(raw));
  return '0';
}

/**
 * 将排序偏好或 Proto 枚举值编码为标准 {@link GitCommitSortOrder__Output} 字符串。
 */
export function toProtoGitCommitSortOrder(
  sortOrder?: ListGitCommitsInput['sortOrder'],
): GitCommitSortOrder__Output {
  if (
    sortOrder === 'date' ||
    sortOrder === 2 ||
    sortOrder === 'GIT_COMMIT_SORT_ORDER_DATE'
  ) {
    return 'GIT_COMMIT_SORT_ORDER_DATE';
  }
  if (sortOrder === 0 || sortOrder === 'GIT_COMMIT_SORT_ORDER_UNSPECIFIED') {
    return 'GIT_COMMIT_SORT_ORDER_UNSPECIFIED';
  }
  return 'GIT_COMMIT_SORT_ORDER_TOPO';
}

/**
 * 归一化单条 `GitRefDecoration`（兼容 Connect-Web Proto3 JSON 默认值省略与 snake_case 键名）。
 */
export function normalizeGitRefDecoration(
  raw?: Partial<GitRefDecoration__Output> | Record<string, unknown> | null,
): GitRefDecoration__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    name: typeof r.name === 'string' ? r.name : '',
    fullRef: typeof r.fullRef === 'string' ? r.fullRef : typeof r.full_ref === 'string' ? r.full_ref : '',
    kind: typeof r.kind === 'string' ? r.kind : '',
    isCurrent: Boolean(r.isCurrent ?? r.is_current),
  };
}

/**
 * 归一化单条 `GitCommitSummary`（兜底省略的 `parentHashes`、`refs` 与标量默认值）。
 */
export function normalizeGitCommitSummary(
  raw?: Partial<GitCommitSummary__Output> | Record<string, unknown> | null,
): GitCommitSummary__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawParents = r.parentHashes ?? r.parent_hashes;
  const rawRefs = r.refs;
  return {
    hash: typeof r.hash === 'string' ? r.hash : '',
    shortHash:
      typeof r.shortHash === 'string' ? r.shortHash : typeof r.short_hash === 'string' ? r.short_hash : '',
    parentHashes: Array.isArray(rawParents)
      ? rawParents.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [],
    subject: typeof r.subject === 'string' ? r.subject : '',
    authorName:
      typeof r.authorName === 'string' ? r.authorName : typeof r.author_name === 'string' ? r.author_name : '',
    authorEmail:
      typeof r.authorEmail === 'string'
        ? r.authorEmail
        : typeof r.author_email === 'string'
          ? r.author_email
          : '',
    authorTimeUnix: toInt64String(r.authorTimeUnix ?? r.author_time_unix),
    refs: Array.isArray(rawRefs) ? rawRefs.map((item) => normalizeGitRefDecoration(item as Record<string, unknown>)) : [],
    isHead: Boolean(r.isHead ?? r.is_head),
  };
}

/**
 * 归一化单条 `GitCommitFileChange`（兜底省略的 `oldPath`、统计数字与布尔标志）。
 */
export function normalizeGitCommitFileChange(
  raw?: Partial<GitCommitFileChange__Output> | Record<string, unknown> | null,
): GitCommitFileChange__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    path: typeof r.path === 'string' ? r.path : '',
    oldPath: typeof r.oldPath === 'string' ? r.oldPath : typeof r.old_path === 'string' ? r.old_path : '',
    status: typeof r.status === 'string' ? r.status : '',
    additions: toNonNegInt(r.additions),
    deletions: toNonNegInt(r.deletions),
    hasStats: Boolean(r.hasStats ?? r.has_stats),
    isBinary: Boolean(r.isBinary ?? r.is_binary),
  };
}

/**
 * 归一化 `ListGitCommitsResponse`（兜底 Connect-Web Proto3 JSON 省略的 `commits`、`availableRefs` 与标量默认值）。
 */
export function normalizeListGitCommitsResponse(
  raw?: Partial<ListGitCommitsResponse__Output> | Record<string, unknown> | null,
): ListGitCommitsResponse__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawCommits = r.commits;
  const rawAvailableRefs = r.availableRefs ?? r.available_refs;
  return {
    isGitRepo: Boolean(r.isGitRepo ?? r.is_git_repo),
    headCommit:
      typeof r.headCommit === 'string' ? r.headCommit : typeof r.head_commit === 'string' ? r.head_commit : '',
    currentBranch:
      typeof r.currentBranch === 'string'
        ? r.currentBranch
        : typeof r.current_branch === 'string'
          ? r.current_branch
          : '',
    commits: Array.isArray(rawCommits)
      ? rawCommits.map((item) => normalizeGitCommitSummary(item as Record<string, unknown>))
      : [],
    hasMore: Boolean(r.hasMore ?? r.has_more),
    nextSkip: toNonNegInt(r.nextSkip ?? r.next_skip),
    isShallow: Boolean(r.isShallow ?? r.is_shallow),
    availableRefs: Array.isArray(rawAvailableRefs)
      ? rawAvailableRefs.map((item) => normalizeGitRefDecoration(item as Record<string, unknown>))
      : [],
  };
}

/**
 * 归一化 `GetGitCommitDetailResponse`（兜底 Connect-Web Proto3 JSON 省略的 `files`、`commit` 与标量默认值）。
 */
export function normalizeGetGitCommitDetailResponse(
  raw?: Partial<GetGitCommitDetailResponse__Output> | Record<string, unknown> | null,
): GetGitCommitDetailResponse__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawFiles = r.files;
  return {
    commit:
      r.commit && typeof r.commit === 'object'
        ? normalizeGitCommitSummary(r.commit as Record<string, unknown>)
        : null,
    body: typeof r.body === 'string' ? r.body : '',
    committerName:
      typeof r.committerName === 'string'
        ? r.committerName
        : typeof r.committer_name === 'string'
          ? r.committer_name
          : '',
    committerEmail:
      typeof r.committerEmail === 'string'
        ? r.committerEmail
        : typeof r.committer_email === 'string'
          ? r.committer_email
          : '',
    committerTimeUnix: toInt64String(r.committerTimeUnix ?? r.committer_time_unix),
    files: Array.isArray(rawFiles)
      ? rawFiles.map((item) => normalizeGitCommitFileChange(item as Record<string, unknown>))
      : [],
    filesTruncated: Boolean(r.filesTruncated ?? r.files_truncated),
  };
}

/**
 * 归一化 `GetFileDiffResponse`（兼容 Connect-Web Proto3 JSON 省略的空字符串、计数与布尔值）。
 */
export function normalizeGetFileDiffResponse(
  raw?: Partial<GetFileDiffResponse__Output> | Record<string, unknown> | null,
): GetFileDiffResponse__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    unifiedDiff:
      typeof r.unifiedDiff === 'string'
        ? r.unifiedDiff
        : typeof r.unified_diff === 'string'
          ? r.unified_diff
          : '',
    additions: toNonNegInt(r.additions),
    deletions: toNonNegInt(r.deletions),
    hunkCount: toNonNegInt(r.hunkCount ?? r.hunk_count),
    isBinary: Boolean(r.isBinary ?? r.is_binary),
    truncated: Boolean(r.truncated),
  };
}

/**
 * 归一化 `GetFileDiffContentsResponse`（兼容 Connect-Web Proto3 JSON 省略的空字符串与布尔零值，`design/0103`）。
 */
export function normalizeGetFileDiffContentsResponse(
  raw?: Partial<GetFileDiffContentsResponse__Output> | Record<string, unknown> | null,
): GetFileDiffContentsResponse__Output {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pickStr = (camel: string, snake: string): string =>
    typeof r[camel] === 'string'
      ? (r[camel] as string)
      : typeof r[snake] === 'string'
        ? (r[snake] as string)
        : '';
  return {
    oldContent: pickStr('oldContent', 'old_content'),
    newContent: pickStr('newContent', 'new_content'),
    baseContent: pickStr('baseContent', 'base_content'),
    oursContent: pickStr('oursContent', 'ours_content'),
    theirsContent: pickStr('theirsContent', 'theirs_content'),
    oldMissing: Boolean(r.oldMissing ?? r.old_missing),
    newMissing: Boolean(r.newMissing ?? r.new_missing),
    isBinary: Boolean(r.isBinary ?? r.is_binary),
    isConflict: Boolean(r.isConflict ?? r.is_conflict),
    truncated: Boolean(r.truncated),
    newSha256: pickStr('newSha256', 'new_sha256'),
    oldLabel: pickStr('oldLabel', 'old_label'),
    newLabel: pickStr('newLabel', 'new_label'),
    baseMissing: Boolean(r.baseMissing ?? r.base_missing),
    oursMissing: Boolean(r.oursMissing ?? r.ours_missing),
    theirsMissing: Boolean(r.theirsMissing ?? r.theirs_missing),
    conflictStatus: pickStr('conflictStatus', 'conflict_status'),
  };
}

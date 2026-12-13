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
import type { GetFileDiffResponse__Output } from '../gen/verdor/core/v1/GetFileDiffResponse';
import type { GetGitStatusResponse__Output } from '../gen/verdor/core/v1/GetGitStatusResponse';
import type { ListDirectoryResponse__Output } from '../gen/verdor/core/v1/ListDirectoryResponse';
import type { MentionCandidate__Output } from '../gen/verdor/core/v1/MentionCandidate';
import type { ReadExternalFileResponse__Output } from '../gen/verdor/core/v1/ReadExternalFileResponse';
import type { ReadSkillContentResponse__Output } from '../gen/verdor/core/v1/ReadSkillContentResponse';
import type { ReadWorkspaceFileResponse__Output } from '../gen/verdor/core/v1/ReadWorkspaceFileResponse';
import type { SkillInfo, SkillInfo__Output } from '../gen/verdor/core/v1/SkillInfo';
import type { SlashCommandInfo__Output } from '../gen/verdor/core/v1/SlashCommandInfo';
import type { StageWorkspaceFilesResponse__Output } from '../gen/verdor/core/v1/StageWorkspaceFilesResponse';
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
  GetFileDiffResponse__Output,
  GetGitStatusResponse__Output,
  ListDirectoryResponse__Output,
  MentionCandidate__Output,
  ReadExternalFileResponse__Output,
  ReadSkillContentResponse__Output,
  ReadWorkspaceFileResponse__Output,
  SkillInfo,
  SkillInfo__Output,
  SlashCommandInfo__Output,
  StageWorkspaceFilesResponse__Output,
  UpdateSessionSkillsResponse__Output,
  WatchWorkspaceDirsResponse__Output,
  WorkspaceFsChangedNotice__Output,
  WorktreeInfo__Output,
  WorktreeMode,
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
  return {
    name: typeof raw?.name === 'string' ? raw.name : '',
    description: typeof raw?.description === 'string' ? raw.description : '',
    scope: typeof raw?.scope === 'string' ? raw.scope : '',
    path: typeof raw?.path === 'string' ? raw.path : '',
    enabled: Boolean(raw?.enabled),
    hasReferences: Boolean(raw?.hasReferences),
    sourcePluginId: typeof raw?.sourcePluginId === 'string' ? raw.sourcePluginId : '',
    sourceMarketId: typeof raw?.sourceMarketId === 'string' ? raw.sourceMarketId : '',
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

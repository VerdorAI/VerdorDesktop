/**
 * `[Renderer]` 产物工作台、内置/插件双查看器与统一评论浮层的冻结共享接口契约（`design/0071` / `plan/0083` Stage 4A ∥ 4B）。
 *
 * @remarks
 * 本模块在 Stage 3 一次性冻结，为 Stage 4A（工作台、版本/Diff/回收站、插件查看器）与
 * Stage 4B（`document`/`web` 双查看器、统一评论线程 UI）提供零物理文件交集的共享类型边界，
 * 同时提供工作区文件评论目标规范标识构造函数 {@link buildWorkspaceFileTargetId}。
 */

import {
  computeSha256Hex,
  type ArtifactHoldStateDto,
  type ArtifactSummaryDto,
  type ArtifactTypeDescriptorDto,
  type ArtifactVersionFileDto,
  type ArtifactVersionSummaryDto,
  type CommentAnchorDto,
  type CommentTargetKind,
  type CommentThreadDto,
} from '@shared/types/artifact';

// ==============================
// 导出双查看器、降级视图与评论浮层 Props 契约
// ==============================

/**
 * 内置文档（`document`）产物查看器与块级直编组件属性契约（Stage 4B 实现，Stage 4A 挂载）。
 */
export interface DocumentArtifactViewerProps {
  /** 当前审阅或编辑的产物摘要。 */
  readonly artifact: ArtifactSummaryDto;
  /** 可选产物真实归属的设备节点 ID（用于多设备定向 RPC 路由）。 */
  readonly artifactNodeId?: string | null;
  /** 当前展示的版本号（可为最新版本或历史只读版本）。 */
  readonly version: number;
  /** 当前版本的元信息摘要；加载中或离线降级时可为 `null`。 */
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  /** 当前版本内的只读文件清单。 */
  readonly files: readonly ArtifactVersionFileDto[];
  /** 是否正在查看历史非最新版本（历史版本强制只读）。 */
  readonly isHistoricalVersion: boolean;
  /** 外部强制只读标志（如归档会话或软删回收站预览）。 */
  readonly readOnly?: boolean;
  /** 当前活跃对话 ID（用于归属新建批注与直编归因）。 */
  readonly sessionId?: string | null;
  /** 当前生效的回合级局部占用锁（命中时自动切换只读态并允许继续阅读与评论）。 */
  readonly activeHold?: ArtifactHoldStateDto | null;
  /** 是否正处于智能体流式落笔状态。 */
  readonly isWriting?: boolean;
  /** 该产物已加载的统一评论线程列表。 */
  readonly threads?: readonly CommentThreadDto[];
  /** 用户完成编辑并生成新版本后的回调。 */
  readonly onSavedVersion?: (nextVersion: number) => void;
  /** 触发打开版本差异视图的回调。 */
  readonly onOpenDiff?: (fromVersion: number, toVersion: number) => void;
  /** 触发切至原始文件列表查看的回调。 */
  readonly onInspectRawFiles?: () => void;
  /** 可选容器附加样式类名。 */
  readonly className?: string;
}

/**
 * 内置交互网页（`web`）产物沙箱查看器属性契约（Stage 4B 实现，Stage 4A 挂载）。
 */
export interface WebArtifactViewerProps {
  /** 当前预览的产物摘要。 */
  readonly artifact: ArtifactSummaryDto;
  /** 可选产物真实归属的设备节点 ID（用于 `buildPreviewUrl` 与多设备定向 RPC 路由）。 */
  readonly artifactNodeId?: string | null;
  /** 当前展示的版本号。 */
  readonly version: number;
  /** 当前版本元信息摘要。 */
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  /** 当前版本内的全部静态资源文件清单。 */
  readonly files: readonly ArtifactVersionFileDto[];
  /** 是否正在查看历史非最新版本。 */
  readonly isHistoricalVersion: boolean;
  /** 外部强制只读标志（如归档会话或回收站预览）。 */
  readonly readOnly?: boolean;
  /** 当前活跃对话 ID。 */
  readonly sessionId?: string | null;
  /** 该产物关联的统一评论线程列表。 */
  readonly threads?: readonly CommentThreadDto[];
  /** 当前是否开启纯离线模式。 */
  readonly offlineOnly?: boolean;
  /** 切换纯离线模式的回调（联动 `useUiStore.setArtifactWebOfflineOnly` 并重载沙箱）。 */
  readonly onToggleOfflineOnly?: (offlineOnly: boolean) => void;
  /** 当前产物已被拦截的外联请求累计次数。 */
  readonly blockedRequestCount?: number;
  /** 可选容器附加样式类名。 */
  readonly className?: string;
}

/**
 * 统一锚定评论线程浮层属性契约（同时服务工作区文档与产物 `document`/`web` 查看器）。
 */
export interface UnifiedCommentThreadPopoverProps {
  /** 浮层是否打开。 */
  readonly open: boolean;
  /** 开关变化回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 统一评论目标类别（`'ARTIFACT'` 或 `'WORKSPACE_FILE'`）。 */
  readonly targetKind: CommentTargetKind;
  /** 统一评论目标 ID（产物 ID 或 {@link buildWorkspaceFileTargetId} 生成的工作区文件标识）。 */
  readonly targetId: string;
  /** 可选目标真实归属的设备节点 ID（用于评论读写多设备定向路由）。 */
  readonly artifactNodeId?: string | null;
  /** 可选展示标题。 */
  readonly targetTitle?: string;
  /** 当前活跃对话 ID（用于隔离待发草稿归属）。 */
  readonly sessionId?: string | null;
  /** 新建评论线程时绑定的位置锚点。 */
  readonly anchor: Partial<CommentAnchorDto>;
  /** 当前锚点命中的已有评论线程列表。 */
  readonly threads: readonly CommentThreadDto[];
  /** 是否禁止新增或回复（归档只读会话）。 */
  readonly readOnly?: boolean;
  /** 新建线程成功回调。 */
  readonly onThreadCreated?: (thread: CommentThreadDto) => void;
  /** 回复或更新线程状态成功回调。 */
  readonly onThreadUpdated?: (thread: CommentThreadDto) => void;
  /** 删除线程成功回调。 */
  readonly onThreadDeleted?: (threadId: string) => void;
  /** 可选浮层定位锚点 DOM 元素。 */
  readonly anchorElement?: HTMLElement | null;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

/** 产物回退至原始文件只读视图的原因分类。 */
export type ArtifactFallbackReason =
  | 'plugin_missing'
  | 'plugin_disabled'
  | 'plugin_circuit_open'
  | 'unsupported_type'
  | 'raw_inspect';

/**
 * 开放插件产物缺失、停用、熔断或用户主动查看原始文件时的统一降级视图属性契约。
 */
export interface ArtifactFallbackViewProps {
  /** 当前产物摘要。 */
  readonly artifact: ArtifactSummaryDto;
  /** 可选产物真实归属的设备节点 ID（用于 Blob 拉取多设备定向路由）。 */
  readonly artifactNodeId?: string | null;
  /** 当前展示的版本号。 */
  readonly version: number;
  /** 当前版本的原始文件清单。 */
  readonly files: readonly ArtifactVersionFileDto[];
  /** 进入原始文件视图的原因。 */
  readonly reason?: ArtifactFallbackReason;
  /** 缺失或停用的提供方插件 ID（用于引导前往扩展市场）。 */
  readonly providerPluginId?: string;
  /** 跳转至扩展市场查看对应插件的回调。 */
  readonly onOpenMarket?: (pluginId?: string) => void;
  /** 插件恢复或用户重试插件查看器的回调。 */
  readonly onRetryPluginView?: () => void;
  /** 可选容器附加样式类名。 */
  readonly className?: string;
}

/**
 * 开放插件扩展类型（`artifact.type@v1`）查看器属性契约（Stage 4A 实现）。
 */
export interface PluginArtifactViewerProps {
  /** 当前产物摘要。 */
  readonly artifact: ArtifactSummaryDto;
  /** 可选产物真实归属的设备节点 ID（透传至降级视图与插件上下文）。 */
  readonly artifactNodeId?: string | null;
  /** 当前展示的版本号。 */
  readonly version: number;
  /** 当前版本元信息摘要。 */
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  /** 当前版本原始文件清单（供「查看原始文件」切页与降级回退复用）。 */
  readonly files: readonly ArtifactVersionFileDto[];
  /** 当前产物类型在服务端注册表中的元信息描述符；未安装或停用时可为 `null`。 */
  readonly typeDescriptor: ArtifactTypeDescriptorDto | null;
  /** 是否正在查看历史非最新版本。 */
  readonly isHistoricalVersion: boolean;
  /** 外部强制只读标志。 */
  readonly readOnly?: boolean;
  /** 当前活跃对话 ID。 */
  readonly sessionId?: string | null;
  /** 跳转至扩展市场查看提供方插件的回调。 */
  readonly onOpenMarket?: (pluginId?: string) => void;
  /** 可选容器附加样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出工作区文件统一评论目标标识构造纯函数
// ==============================

/** 构造工作区文件统一评论 `target_id` 的入参。 */
export interface BuildWorkspaceFileTargetIdInput {
  /** 已登记仓库的规范 ID；存在时优先生成跨路径稳定的 `repo:<repo_id>:<posix_rel>`。 */
  readonly repoId?: string | null;
  /** 未登记仓库时的物理工作区绝对根路径，用于生成确定性 `ws:<sha256[:16]>:<posix_rel>`。 */
  readonly workspaceRoot?: string | null;
  /** 相对工作区根路径的文件路径（自动归一化为 POSIX 斜杠且去除前导 `./` 与 `/`）。 */
  readonly relativePath: string;
}

function normalizePosixRelativePath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

function normalizeCleanAbsRoot(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/');
  if (!normalized || normalized === '/') return normalized || '/';
  return normalized.replace(/\/+$/, '');
}

/**
 * 构造工作区文件在统一评论系统中的规范 `target_id`（`design/0071 §3.2`）。
 *
 * @remarks
 * - 命中已登记仓库时返回 `repo:<repo_id>:<posix_rel>`，确保工作副本或路径迁移后批注仍精确关联；
 * - 未登记独立工作区目录回退为 `ws:<sha256(clean_abs_root)[:16]>:<posix_rel>`。
 */
export function buildWorkspaceFileTargetId(input: BuildWorkspaceFileTargetIdInput): string {
  const rel = normalizePosixRelativePath(input.relativePath);
  const cleanRepoId = (input.repoId ?? '').trim();
  if (cleanRepoId) {
    return `repo:${cleanRepoId}:${rel}`;
  }
  const cleanRoot = normalizeCleanAbsRoot(input.workspaceRoot ?? '');
  const rootHash = computeSha256Hex(cleanRoot).slice(0, 16);
  return `ws:${rootHash}:${rel}`;
}

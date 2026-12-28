/**
 * `[Shared]` 产物（Artifact）子系统、跨机分块同步与统一评论线程的共享领域模型及安全归一化辅助（`design/0071`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅依赖纯 TypeScript 与纯 JS `@noble/hashes/sha2.js`，
 * 严禁引入 Node、Electron 或浏览器 DOM 运行时依赖，供 `main`、`preload` 与 `renderer` 共用。
 * 所有反序列化辅助均严格处理 `protojson` 将 `uint64`/`int64` 序列化为十进制字符串、
 * 省略默认值（`0` / `false` / `""` / `[]`）以及 `snake_case` 与 `camelCase` 双口径差异。
 */

import { sha256 } from '@noble/hashes/sha2.js';

// ==============================
// 导出协议与安全边界常量
// ==============================

/** `NodeService.Handshake` 宣告产物子系统与统一评论能力位的权威标识。 */
export const CAPABILITY_ARTIFACTS_V1 = 'artifacts.v1';

/**
 * `web` 产物在非纯离线模式下默认允许访问的 7 个固定只读静态资源 HTTPS CDN 域名白名单。
 *
 * @remarks
 * 仅允许 `GET` / `HEAD` 请求；开启 `artifactWebOfflineOnly` 后全部 7 个域名立即切断。
 */
export const ARTIFACT_ALLOWED_CDN_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'esm.sh',
  'esm.run',
] as const;

/** 7 个默认放行只读 CDN 域名的 O(1) 小写查找集合。 */
export const ARTIFACT_ALLOWED_CDN_HOST_SET: ReadonlySet<string> = new Set(
  ARTIFACT_ALLOWED_CDN_HOSTS,
);

/** 纯 Web SPA / Hub 零知识中继环境下强制采用的 `UploadArtifactBlobChunk` 分片大小（256 KiB）。 */
export const ARTIFACT_WEB_UPLOAD_CHUNK_BYTES = 256 * 1024;

/** Electron 本机直连 gRPC 环境下采用的 `UploadArtifactBlobChunk` 分片大小（1 MiB）。 */
export const ARTIFACT_LOCAL_UPLOAD_CHUNK_BYTES = 1024 * 1024;

/** `PullArtifactBlob` 默认服务端流式分块大小（256 KiB）。 */
export const ARTIFACT_PULL_CHUNK_BYTES = 256 * 1024;

/** Base64 编码的分块循环切片大小（32 KiB，杜绝 `String.fromCharCode(...chunk)` 调用栈溢出）。 */
export const ARTIFACT_BASE64_CHUNK_BYTES = 32 * 1024;

/** 分片上传在弱网与中继链路下使用的单请求超时预算（60s）。 */
export const ARTIFACT_UPLOAD_TIMEOUT_MS = 60_000;

// ==============================
// 导出枚举与核心领域 DTO
// ==============================

/** 统一评论目标类别：产物本体或工作区 Markdown 文件。 */
export type CommentTargetKind = 'ARTIFACT' | 'WORKSPACE_FILE';

/** 统一评论线程状态。 */
export type CommentThreadStatus = 'OPEN' | 'RESOLVED';

/** 评论消息作者身份。 */
export type CommentAuthorKind = 'USER' | 'AGENT';

/** 产物版本差异条目变更类别。 */
export type ArtifactDiffChangeKind = 'ADDED' | 'REMOVED' | 'MODIFIED';

/** 产物版本变更推送动作类型。 */
export type ArtifactChangeAction =
  | 'created'
  | 'updated'
  | 'restored'
  | 'renamed'
  | 'deleted'
  | 'undeleted'
  | 'erased'
  | 'seen'
  | string;

/** 评论线程变更推送动作类型。 */
export type CommentChangeAction =
  | 'created'
  | 'replied'
  | 'resolved'
  | 'reopened'
  | 'deleted'
  | 'sent'
  | 'reanchored'
  | string;

/** 产物查看器类型枚举。 */
export type ArtifactViewerKind =
  | 'builtin_document'
  | 'builtin_web'
  | 'sdui'
  | 'iframe'
  | 'fallback';

/** 回合级局部占用锁（`held`）状态。 */
export interface ArtifactHoldStateDto {
  readonly artifactId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly pieces: readonly string[];
  readonly updatedUnixMs: number;
}

/** 产物列表与详情核心摘要。 */
export interface ArtifactSummaryDto {
  readonly artifactId: string;
  readonly daemonId: string;
  readonly projectId: string;
  readonly creatorSessionId: string;
  readonly latestSessionId: string;
  readonly title: string;
  readonly typeName: string;
  readonly providerPluginId: string;
  readonly headVersion: number;
  readonly seenVersion: number;
  readonly linkedMountId: string;
  readonly linkedRelativePath: string;
  readonly createdUnixMs: number;
  readonly updatedUnixMs: number;
  readonly deletedUnixMs: number;
  readonly openCommentCount: number;
  readonly unsentCommentCount: number;
  readonly activeHold: ArtifactHoldStateDto | null;
}

/** 产物不可变版本元信息摘要。 */
export interface ArtifactVersionSummaryDto {
  readonly artifactId: string;
  readonly version: number;
  readonly typeName: string;
  readonly formatVersion: number;
  readonly authorSessionId: string;
  readonly note: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly createdUnixMs: number;
}

/** 产物版本内的单个文件内容寻址条目。 */
export interface ArtifactVersionFileDto {
  readonly path: string;
  readonly blobSha256: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

/** 创建或更新产物时的单文件输入。 */
export interface ArtifactFileInputDto {
  readonly path: string;
  readonly inlineContent?: Uint8Array | string;
  readonly blobSha256?: string;
  readonly sourceMountId?: string;
  readonly sourceRelativePath?: string;
  readonly mimeType?: string;
}

/** 更新产物时的局部文本替换补丁。 */
export interface ArtifactTextEditDto {
  readonly path: string;
  readonly oldText: string;
  readonly newText: string;
  readonly replaceAll?: boolean;
}

/** 宿主同源计算的真实版本差异条目。 */
export interface ArtifactDiffEntryDto {
  readonly path: string;
  readonly changeKind: ArtifactDiffChangeKind;
  readonly sectionLabel: string;
  readonly blockIndex: number;
  readonly beforeExcerpt: string;
  readonly afterExcerpt: string;
  readonly fromSha256: string;
  readonly toSha256: string;
  readonly fromBytes: number;
  readonly toBytes: number;
}

/** 统一评论锚点（同时覆盖产物与工作区文件）。 */
export interface CommentAnchorDto {
  readonly artifactId: string;
  readonly version: number;
  readonly path: string;
  readonly blockIndex: number;
  readonly blockTextHash: string;
  readonly quoteText: string;
  readonly offset: number;
  readonly elementTag: string;
  readonly missing: boolean;
  readonly mountId: string;
  readonly relativePath: string;
  readonly contentSha256: string;
  readonly anchorKind: '' | 'line' | 'paragraph' | string;
  readonly startLine: number;
  readonly endLine: number;
  readonly startBlock: number;
  readonly endBlock: number;
}

/** 单条评论消息。 */
export interface CommentEntryDto {
  readonly commentId: string;
  readonly threadId: string;
  readonly seq: number;
  readonly authorKind: CommentAuthorKind;
  readonly authorSessionId: string;
  readonly body: string;
  readonly sentUnixMs: number;
  readonly createdUnixMs: number;
}

/** 统一持久化评论线程。 */
export interface CommentThreadDto {
  readonly threadId: string;
  readonly targetKind: CommentTargetKind;
  readonly targetId: string;
  readonly creatorSessionId: string;
  readonly anchor: CommentAnchorDto;
  readonly status: CommentThreadStatus;
  readonly sentSessionId: string;
  readonly sentUnixMs: number;
  readonly createdUnixMs: number;
  readonly updatedUnixMs: number;
  readonly resolvedUnixMs: number;
  readonly entries: readonly CommentEntryDto[];
}

/** 类型参考资料摘要。 */
export interface ArtifactTypeReferenceSummaryDto {
  readonly name: string;
  readonly title: string;
}

/** 内置或开放插件产物类型描述。 */
export interface ArtifactTypeDescriptorDto {
  readonly typeName: string;
  readonly displayName: string;
  readonly formatVersion: number;
  readonly entryFile: string;
  readonly builtin: boolean;
  readonly providerPluginId: string;
  readonly viewerKind: ArtifactViewerKind;
  readonly available: boolean;
  readonly description: string;
  readonly references: readonly ArtifactTypeReferenceSummaryDto[];
}

/** 流式落笔状态推送事件。 */
export interface ArtifactWritingEventDto {
  readonly artifactId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly callId: string;
  readonly place: string;
  readonly path: string;
  readonly live: boolean;
  readonly timestampUnixMs: number;
}

/** 产物版本/元信息变更推送事件。 */
export interface ArtifactVersionChangedEventDto {
  readonly artifact: ArtifactSummaryDto | null;
  readonly action: ArtifactChangeAction;
}

/** 回合局部占用锁变更推送事件。 */
export interface ArtifactHoldChangedEventDto {
  readonly artifactId: string;
  readonly held: boolean;
  readonly hold: ArtifactHoldStateDto | null;
}

/** 统一评论线程变更推送事件。 */
export interface CommentThreadChangedEventDto {
  readonly targetKind: CommentTargetKind;
  readonly targetId: string;
  readonly action: CommentChangeAction;
  readonly thread: CommentThreadDto | null;
  readonly deletedThreadId: string;
}

/** `WatchArtifactEvents` 白名单序列化后的统一事件帧。 */
export interface ArtifactEventFrameDto {
  readonly nodeId?: string;
  readonly eventSeq: number;
  readonly timestampUnixMs: number;
  readonly event: 'versionChanged' | 'writing' | 'holdChanged' | 'commentChanged' | null;
  readonly versionChanged: ArtifactVersionChangedEventDto | null;
  readonly writing: ArtifactWritingEventDto | null;
  readonly holdChanged: ArtifactHoldChangedEventDto | null;
  readonly commentChanged: CommentThreadChangedEventDto | null;
}

/** 网络守卫拦截源自 `verdor-artifact:` 的外联请求后上报给渲染层的柔和摘要。 */
export interface ArtifactBlockedRequestReport {
  readonly originHash: string;
  readonly artifactId?: string;
  readonly url: string;
  readonly method: string;
  readonly reason: 'offline_only' | 'non_readonly_method' | 'disallowed_host' | 'cross_artifact_origin' | 'disallowed_scheme';
  readonly blockedCount: number;
  readonly totalBlockedCount: number;
  readonly timestampUnixMs: number;
}

/** 桌面/Web 产物安全与本地缓存诊断摘要（供 L3 诊断区与安全设置展示）。 */
export interface ArtifactSecurityStatsDto {
  readonly offlineOnly: boolean;
  readonly totalBlockedCount: number;
  readonly blockedByOrigin: Readonly<Record<string, number>>;
  readonly cacheEntryCount: number;
  readonly cacheTotalBytes: number;
  readonly cacheMaxBytes: number;
}

// ==============================
// RPC 请求与响应 DTO
// ==============================

/** 分页查询产物列表的请求入参（支持按项目、会话、类型与软删态筛选）。 */
export interface ListArtifactsInputDto {
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly typeName?: string;
  readonly includeDeleted?: boolean;
  readonly onlyDeleted?: boolean;
  readonly query?: string;
  readonly pageSize?: number;
  readonly cursor?: string;
}

/** 分页查询产物列表的响应载荷。 */
export interface ListArtifactsResultDto {
  readonly artifacts: readonly ArtifactSummaryDto[];
  readonly nextCursor: string;
}

/** 获取单个产物详情及最新版本文件清单的请求入参。 */
export interface GetArtifactInputDto {
  readonly artifactId: string;
  readonly includeDeleted?: boolean;
}

/** 获取单个产物详情、头版本元数据与文件列表的响应载荷。 */
export interface GetArtifactResultDto {
  readonly artifact: ArtifactSummaryDto | null;
  readonly headVersionMeta: ArtifactVersionSummaryDto | null;
  readonly headFiles: readonly ArtifactVersionFileDto[];
}

/** 分页查询产物历史版本列表的请求入参。 */
export interface ListArtifactVersionsInputDto {
  readonly artifactId: string;
  readonly pageSize?: number;
  readonly cursor?: string;
}

/** 分页查询产物历史版本列表的响应载荷。 */
export interface ListArtifactVersionsResultDto {
  readonly versions: readonly ArtifactVersionSummaryDto[];
  readonly nextCursor: string;
}

/** 获取指定产物历史版本元数据与文件清单的请求入参。 */
export interface GetArtifactVersionInputDto {
  readonly artifactId: string;
  readonly version: number;
}

/** 获取指定产物历史版本元数据与文件清单的响应载荷。 */
export interface GetArtifactVersionResultDto {
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  readonly files: readonly ArtifactVersionFileDto[];
}

/** 对比产物两个历史版本差异的请求入参。 */
export interface GetArtifactDiffInputDto {
  readonly artifactId: string;
  readonly fromVersion: number;
  readonly toVersion: number;
}

/** 产物版本差异条目与变更路径列表响应载荷。 */
export interface GetArtifactDiffResultDto {
  readonly artifactId: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly entries: readonly ArtifactDiffEntryDto[];
  readonly changedPaths: readonly string[];
}

/** 分片上传产物二进制 Blob 单个分块的请求入参（严守 4 MiB Unary 载荷守卫）。 */
export interface UploadArtifactBlobChunkInputDto {
  readonly uploadId?: string;
  readonly offset: number;
  readonly chunk: Uint8Array;
  readonly totalBytes: number;
  readonly expectedSha256?: string;
  readonly isFinal: boolean;
}

/** 单次产物 Blob 分片上传的回执与终态 SHA-256 校验结果。 */
export interface UploadArtifactBlobChunkResultDto {
  readonly uploadId: string;
  readonly receivedBytes: number;
  readonly finalized: boolean;
  readonly blobSha256: string;
  readonly sizeBytes: number;
}

/** 高层整包上传产物二进制 Blob 的便捷请求入参（内部自动按片切分上传）。 */
export interface UploadArtifactBlobInputDto {
  readonly bytes: Uint8Array;
  readonly expectedSha256?: string;
  readonly chunkBytes?: number;
}

/** 整包上传产物二进制 Blob 成功后的内容寻址回执。 */
export interface UploadArtifactBlobResultDto {
  readonly blobSha256: string;
  readonly sizeBytes: number;
}

/** 中止未完成产物 Blob 分片上传会话的请求入参。 */
export interface AbortArtifactBlobUploadInputDto {
  readonly uploadId: string;
}

/** 中止产物 Blob 分片上传会话的回执结果。 */
export interface AbortArtifactBlobUploadResultDto {
  readonly aborted: boolean;
}

/** 按 `blobSha256` 分块拉取产物二进制载荷的请求入参。 */
export interface PullArtifactBlobInputDto {
  readonly blobSha256: string;
  readonly offset?: number;
  readonly chunkBytes?: number;
  readonly bypassCache?: boolean;
}

/** 拉取产物二进制载荷的响应结果（含是否命中本地 CAS 缓存标记）。 */
export interface PullArtifactBlobResultDto {
  readonly blobSha256: string;
  readonly bytes: Uint8Array;
  readonly totalBytes: number;
  readonly fromCache: boolean;
}

/** 创建新产物及其首个版本的请求入参。 */
export interface CreateArtifactInputDto {
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly title: string;
  readonly typeName: string;
  readonly note?: string;
  readonly files: readonly ArtifactFileInputDto[];
  readonly linkedMountId?: string;
  readonly linkedRelativePath?: string;
}

/** 创建新产物成功后的摘要、头版本与文件列表响应。 */
export interface CreateArtifactResultDto {
  readonly artifact: ArtifactSummaryDto | null;
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  readonly files: readonly ArtifactVersionFileDto[];
}

/** 基于 `baseVersion` 乐观锁更新产物内容或文件的请求入参。 */
export interface UpdateArtifactInputDto {
  readonly artifactId: string;
  readonly baseVersion: number;
  readonly sessionId?: string;
  readonly title?: string;
  readonly note?: string;
  readonly replaceAllFiles?: boolean;
  readonly files?: readonly ArtifactFileInputDto[];
  readonly edits?: readonly ArtifactTextEditDto[];
  readonly deletePaths?: readonly string[];
  readonly linkedExpectedSha256?: string;
}

/** 更新产物内容的响应载荷（含乐观锁冲突状态与最新版本信息）。 */
export interface UpdateArtifactResultDto {
  readonly artifact: ArtifactSummaryDto | null;
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  readonly files: readonly ArtifactVersionFileDto[];
  readonly conflict: boolean;
  readonly latestVersion: number;
  readonly changedPaths: readonly string[];
}

/** 将产物回滚恢复到指定历史版本（生成新头版本）的请求入参。 */
export interface RestoreArtifactVersionInputDto {
  readonly artifactId: string;
  readonly targetVersion: number;
  readonly baseVersion: number;
  readonly sessionId?: string;
  readonly note?: string;
}

/** 恢复产物历史版本成功后的新头版本响应载荷。 */
export interface RestoreArtifactVersionResultDto {
  readonly artifact: ArtifactSummaryDto | null;
  readonly versionMeta: ArtifactVersionSummaryDto | null;
  readonly files: readonly ArtifactVersionFileDto[];
}

/** 重命名产物标题的请求入参。 */
export interface RenameArtifactInputDto {
  readonly artifactId: string;
  readonly title: string;
}

/** 软删除产物（移入回收站）的请求入参。 */
export interface DeleteArtifactInputDto {
  readonly artifactId: string;
}

/** 从回收站恢复软删除产物的请求入参。 */
export interface RestoreDeletedArtifactInputDto {
  readonly artifactId: string;
}

/** 彻底物理抹除软删除产物的请求入参。 */
export interface EraseArtifactInputDto {
  readonly artifactId: string;
}

/** 彻底物理抹除产物后的清理回执。 */
export interface EraseArtifactResultDto {
  readonly erased: boolean;
  readonly purgedBlobs: number;
}

/** 按保留期限批量清理过期软删产物的请求入参。 */
export interface PurgeExpiredArtifactsInputDto {
  readonly retentionMs?: number;
}

/** 批量清理过期软删产物的统计回执。 */
export interface PurgeExpiredArtifactsResultDto {
  readonly purgedArtifacts: number;
  readonly purgedBlobs: number;
  readonly reclaimedBytes: number;
}

/** 推进产物已读版本号水位的请求入参。 */
export interface MarkArtifactSeenInputDto {
  readonly artifactId: string;
  readonly version: number;
}

/** 推进产物已读版本号水位的确认回执。 */
export interface MarkArtifactSeenResultDto {
  readonly artifactId: string;
  readonly seenVersion: number;
}

/** 订阅产物实时事件流（版本变更/落笔/占用锁/评论）的过滤入参。 */
export interface WatchArtifactEventsInputDto {
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly artifactId?: string;
}

/** 查询产物或工作区文件统一评论线程列表的请求入参。 */
export interface ListCommentThreadsInputDto {
  readonly targetKind?: CommentTargetKind;
  readonly targetId?: string;
  readonly creatorSessionId?: string;
  readonly includeResolved?: boolean;
  readonly onlyUnsent?: boolean;
}

/** 查询统一评论线程列表的响应载荷。 */
export interface ListCommentThreadsResultDto {
  readonly threads: readonly CommentThreadDto[];
}

/** 新建一条带锚点定位的评论线程请求入参。 */
export interface CreateCommentThreadInputDto {
  readonly targetKind: CommentTargetKind;
  readonly targetId: string;
  readonly creatorSessionId?: string;
  readonly anchor: Partial<CommentAnchorDto>;
  readonly body: string;
}

/** 向已有评论线程追加回复条目的请求入参。 */
export interface ReplyCommentThreadInputDto {
  readonly threadId: string;
  readonly authorKind?: CommentAuthorKind;
  readonly authorSessionId?: string;
  readonly body: string;
}

/** 回复评论线程成功后的线程与新增回复条目响应。 */
export interface ReplyCommentThreadResultDto {
  readonly thread: CommentThreadDto | null;
  readonly entry: CommentEntryDto | null;
}

/** 切换评论线程已解决/重新打开状态的请求入参。 */
export interface SetCommentThreadResolvedInputDto {
  readonly threadId: string;
  readonly resolved: boolean;
}

/** 删除整条评论线程的请求入参。 */
export interface DeleteCommentThreadInputDto {
  readonly threadId: string;
}

/** 删除整条评论线程的回执结果。 */
export interface DeleteCommentThreadResultDto {
  readonly deleted: boolean;
}

/** 删除单条尚未发送给智能体的草稿评论请求入参。 */
export interface DeleteUnsentCommentInputDto {
  readonly commentId: string;
}

/** 删除未发送评论条目的回执（若为空线程会级联删除线程）。 */
export interface DeleteUnsentCommentResultDto {
  readonly deleted: boolean;
  readonly threadDeleted: boolean;
}

/** 将若干评论线程批量标记为已提交至目标会话的请求入参。 */
export interface MarkCommentsSentInputDto {
  readonly threadIds: readonly string[];
  readonly sessionId: string;
}

/** 批量标记评论已发送的确认回执。 */
export interface MarkCommentsSentResultDto {
  readonly markedThreads: number;
  readonly sentUnixMs: number;
}

/** 查询内置与插件扩展产物类型注册表的请求入参。 */
export interface ListArtifactTypesInputDto {
  readonly workspaceRoot?: string;
}

/** 查询可用产物类型注册表的响应载荷。 */
export interface ListArtifactTypesResultDto {
  readonly types: readonly ArtifactTypeDescriptorDto[];
}

/** 读取指定产物类型创作指南与参考文档的请求入参。 */
export interface GetArtifactTypeGuidanceInputDto {
  readonly typeName: string;
  readonly referenceName?: string;
  readonly workspaceRoot?: string;
}

/** 产物类型创作指南与参考文档正文响应载荷。 */
export interface GetArtifactTypeGuidanceResultDto {
  readonly typeName: string;
  readonly formatVersion: number;
  readonly guidanceMarkdown: string;
  readonly referenceName: string;
  readonly referenceMarkdown: string;
  readonly references: readonly ArtifactTypeReferenceSummaryDto[];
}

/** 向主进程请求签发按 `(daemonId, artifactId)` 隔离的 `verdor-artifact://` 预览地址入参。 */
export interface BuildArtifactPreviewUrlInputDto {
  readonly nodeId?: string;
  readonly artifactId: string;
  readonly version: number;
  readonly assetPath?: string;
  readonly daemonId?: string;
}

/** 主进程签发的安全 `verdor-artifact://` 预览 URL 与对应独占 Origin 哈希。 */
export interface BuildArtifactPreviewUrlResultDto {
  readonly url: string;
  readonly originHash: string;
}

/** 清空桌面端本地磁盘产物 CAS 缓存后的统计回执。 */
export interface ClearArtifactCacheResultDto {
  readonly clearedEntries: number;
  readonly reclaimedBytes: number;
}

// ==============================
// 纯函数：能力检测、寻址哈希与安全编解码
// ==============================

/** 判断服务端握手宣告的能力位列表是否支持 `artifacts.v1`。 */
export function hasArtifactsV1Capability(
  capabilities: readonly string[] | null | undefined,
): boolean {
  return Array.isArray(capabilities) && capabilities.includes(CAPABILITY_ARTIFACTS_V1);
}

/**
 * 判断一条统一评论线程是否仍存在尚未发送给对话的用户评论或追问回复。
 *
 * @remarks
 * 既覆盖整条尚未发送的新建草稿线程（`sentUnixMs <= 0`），也覆盖已发线程内用户新增的待发追问条目
 * （`authorKind === 'USER' && sentUnixMs <= 0`），用于统一驱动两段式发送闭环。
 */
export function hasUnsentUserEntries(thread: CommentThreadDto): boolean {
  if (thread.status !== 'OPEN') return false;
  return (
    thread.sentUnixMs <= 0 ||
    thread.entries.some((entry) => entry.authorKind === 'USER' && entry.sentUnixMs <= 0)
  );
}

/** 构造规范产物跨机引用标识（本机可省略 `daemonId`，远端统一 `<daemon_id>:<artifact_id>`）。 */
export function buildCanonicalArtifactRef(
  artifactId: string,
  daemonId?: string | null,
): string {
  const cleanId = artifactId.trim();
  const cleanDaemon = (daemonId ?? '').trim();
  return cleanDaemon ? `${cleanDaemon}:${cleanId}` : cleanId;
}

/** 将字节数组转为小写十六进制字符串（零 Node/DOM 依赖）。 */
export function bytesToHexLower(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

/** 计算给定字节数组或 UTF-8 字符串的完整 64 位小写 SHA-256 十六进制摘要（零 Node/DOM 依赖）。 */
export function computeSha256Hex(input: Uint8Array | string): string {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return bytesToHexLower(sha256(bytes));
}

/**
 * 为 `verdor-artifact://<originHash>/` 计算每产物独占的 26 位小写十六进制 Origin 标识。
 */
export function computeArtifactOriginHash(artifactRef: string): string {
  return computeSha256Hex(artifactRef.trim()).slice(0, 26);
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * 使用 32 KiB 分块循环将字节数组安全编码为标准 Base64 字符串。
 *
 * @remarks
 * 严格避免 `String.fromCharCode(...chunk)` 展开引发 V8 参数栈溢出（`RangeError`），
 * 且零 Node `Buffer` / DOM 依赖，在 Electron、浏览器与单元测试环境行为 100% 一致。
 */
export function encodeBytesToBase64Chunked(
  bytes: Uint8Array,
  chunkSize = ARTIFACT_BASE64_CHUNK_BYTES,
): string {
  if (bytes.byteLength === 0) return '';
  const step = Math.max(3, Math.floor(chunkSize / 3) * 3);
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += step) {
    const end = Math.min(offset + step, bytes.byteLength);
    let chunkOut = '';
    let i = offset;
    while (i + 2 < end) {
      const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
      chunkOut +=
        BASE64_ALPHABET[(n >>> 18) & 63]! +
        BASE64_ALPHABET[(n >>> 12) & 63]! +
        BASE64_ALPHABET[(n >>> 6) & 63]! +
        BASE64_ALPHABET[n & 63]!;
      i += 3;
    }
    const rem = end - i;
    if (rem === 1) {
      const n = bytes[i]! << 16;
      chunkOut +=
        BASE64_ALPHABET[(n >>> 18) & 63]! +
        BASE64_ALPHABET[(n >>> 12) & 63]! +
        '==';
    } else if (rem === 2) {
      const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
      chunkOut +=
        BASE64_ALPHABET[(n >>> 18) & 63]! +
        BASE64_ALPHABET[(n >>> 12) & 63]! +
        BASE64_ALPHABET[(n >>> 6) & 63]! +
        '=';
    }
    parts.push(chunkOut);
  }
  return parts.join('');
}

const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  table['-'.charCodeAt(0)] = 62;
  table['_'.charCodeAt(0)] = 63;
  return table;
})();

/**
 * 将 `Uint8Array`、`ArrayBuffer` 或 Base64 字符串解码为独立 `Uint8Array`（零 Node/DOM 依赖）。
 */
export function decodeBase64ToBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (typeof raw !== 'string' || raw.length === 0) {
    return new Uint8Array(0);
  }
  const clean = raw.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;

  const outLen = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let acc = 0;
  let bits = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    if (code === 61 /* '=' */) break;
    if (code >= 128) continue;
    const val = BASE64_LOOKUP[code]!;
    if (val < 0) continue;
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (outIdx < outLen) {
        out[outIdx] = (acc >>> bits) & 0xff;
        outIdx += 1;
      }
    }
  }
  return outIdx === outLen ? out : out.subarray(0, outIdx);
}

// ==============================
// Proto3 / protojson 强健归一化辅助
// ==============================

/**
 * 归一化 `protojson` / gRPC `uint64` 字段（兼容字符串 `"42"`、省略 `undefined` 回退 `0`、非负钳制）。
 */
export function normalizeProtoUint64(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return fallback;
    return Math.floor(value);
  }
  if (typeof value === 'bigint') {
    if (value < 0n) return fallback;
    return Number(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return fallback;
    return Math.floor(parsed);
  }
  if (typeof value === 'object' && value !== null && 'toString' in value) {
    const parsed = Number(String(value));
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return fallback;
}

/**
 * 归一化 `protojson` / gRPC `int64` 字段（兼容字符串 `"-1"` / `"1700000000000"`、省略回退 `0`）。
 */
export function normalizeProtoInt64(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : fallback;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
  }
  if (typeof value === 'object' && value !== null && 'toString' in value) {
    const parsed = Number(String(value));
    return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
  }
  return fallback;
}

function asRec(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function asStr(raw: unknown): string {
  return typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
}

function asStrArray(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((item) => asStr(item)) : [];
}

/** 将 Proto 枚举归一化为 {@link CommentTargetKind}（默认 `'ARTIFACT'`）。 */
export function normalizeCommentTargetKind(raw: unknown): CommentTargetKind {
  if (raw === 2 || raw === 'WORKSPACE_FILE' || raw === 'COMMENT_TARGET_KIND_WORKSPACE_FILE') {
    return 'WORKSPACE_FILE';
  }
  return 'ARTIFACT';
}

/** 将 {@link CommentTargetKind} 编码为 Proto 枚举字符串。 */
export function toProtoCommentTargetKind(
  kind?: CommentTargetKind | null,
): 'COMMENT_TARGET_KIND_UNSPECIFIED' | 'COMMENT_TARGET_KIND_ARTIFACT' | 'COMMENT_TARGET_KIND_WORKSPACE_FILE' {
  if (kind === 'ARTIFACT') return 'COMMENT_TARGET_KIND_ARTIFACT';
  if (kind === 'WORKSPACE_FILE') return 'COMMENT_TARGET_KIND_WORKSPACE_FILE';
  return 'COMMENT_TARGET_KIND_UNSPECIFIED';
}

/** 将 Proto 枚举归一化为 {@link CommentThreadStatus}（默认 `'OPEN'`）。 */
export function normalizeCommentThreadStatus(raw: unknown): CommentThreadStatus {
  if (raw === 2 || raw === 'RESOLVED' || raw === 'COMMENT_THREAD_STATUS_RESOLVED') {
    return 'RESOLVED';
  }
  return 'OPEN';
}

/** 将 Proto 枚举归一化为 {@link CommentAuthorKind}（默认 `'USER'`）。 */
export function normalizeCommentAuthorKind(raw: unknown): CommentAuthorKind {
  if (raw === 2 || raw === 'AGENT' || raw === 'COMMENT_AUTHOR_KIND_AGENT') {
    return 'AGENT';
  }
  return 'USER';
}

/** 将 {@link CommentAuthorKind} 编码为 Proto 枚举字符串。 */
export function toProtoCommentAuthorKind(
  kind?: CommentAuthorKind | null,
): 'COMMENT_AUTHOR_KIND_UNSPECIFIED' | 'COMMENT_AUTHOR_KIND_USER' | 'COMMENT_AUTHOR_KIND_AGENT' {
  if (kind === 'USER') return 'COMMENT_AUTHOR_KIND_USER';
  if (kind === 'AGENT') return 'COMMENT_AUTHOR_KIND_AGENT';
  return 'COMMENT_AUTHOR_KIND_UNSPECIFIED';
}

/** 将 Proto 枚举归一化为 {@link ArtifactDiffChangeKind}（默认 `'MODIFIED'`）。 */
export function normalizeArtifactDiffChangeKind(raw: unknown): ArtifactDiffChangeKind {
  if (raw === 1 || raw === 'ADDED' || raw === 'ARTIFACT_DIFF_CHANGE_KIND_ADDED') {
    return 'ADDED';
  }
  if (raw === 2 || raw === 'REMOVED' || raw === 'ARTIFACT_DIFF_CHANGE_KIND_REMOVED') {
    return 'REMOVED';
  }
  return 'MODIFIED';
}

/** 归一化产物当前运行占用锁状态；载荷为空时返回 `null`。 */
export function normalizeArtifactHoldState(raw: unknown): ArtifactHoldStateDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = asRec(raw);
  const artifactId = asStr(r.artifactId ?? r.artifact_id);
  const sessionId = asStr(r.sessionId ?? r.session_id);
  const turnId = asStr(r.turnId ?? r.turn_id);
  const pieces = asStrArray(r.pieces);
  if (!artifactId && !sessionId && !turnId && pieces.length === 0) {
    return null;
  }
  return {
    artifactId,
    sessionId,
    turnId,
    pieces,
    updatedUnixMs: normalizeProtoInt64(r.updatedUnixMs ?? r.updated_unix_ms, 0),
  };
}

/** 归一化单条产物摘要 DTO（兼容 gRPC 与 Connect-Web camelCase/snake_case）。 */
export function normalizeArtifactSummary(raw: unknown): ArtifactSummaryDto {
  const r = asRec(raw);
  return {
    artifactId: asStr(r.artifactId ?? r.artifact_id),
    daemonId: asStr(r.daemonId ?? r.daemon_id),
    projectId: asStr(r.projectId ?? r.project_id),
    creatorSessionId: asStr(r.creatorSessionId ?? r.creator_session_id),
    latestSessionId: asStr(r.latestSessionId ?? r.latest_session_id),
    title: asStr(r.title),
    typeName: asStr(r.typeName ?? r.type_name),
    providerPluginId: asStr(r.providerPluginId ?? r.provider_plugin_id),
    headVersion: normalizeProtoUint64(r.headVersion ?? r.head_version, 0),
    seenVersion: normalizeProtoUint64(r.seenVersion ?? r.seen_version, 0),
    linkedMountId: asStr(r.linkedMountId ?? r.linked_mount_id),
    linkedRelativePath: asStr(r.linkedRelativePath ?? r.linked_relative_path),
    createdUnixMs: normalizeProtoInt64(r.createdUnixMs ?? r.created_unix_ms, 0),
    updatedUnixMs: normalizeProtoInt64(r.updatedUnixMs ?? r.updated_unix_ms, 0),
    deletedUnixMs: normalizeProtoInt64(r.deletedUnixMs ?? r.deleted_unix_ms, 0),
    openCommentCount: normalizeProtoUint64(r.openCommentCount ?? r.open_comment_count, 0),
    unsentCommentCount: normalizeProtoUint64(r.unsentCommentCount ?? r.unsent_comment_count, 0),
    activeHold: normalizeArtifactHoldState(r.activeHold ?? r.active_hold),
  };
}

/** 归一化单条产物历史版本元数据 DTO。 */
export function normalizeArtifactVersionSummary(raw: unknown): ArtifactVersionSummaryDto {
  const r = asRec(raw);
  return {
    artifactId: asStr(r.artifactId ?? r.artifact_id),
    version: normalizeProtoUint64(r.version, 0),
    typeName: asStr(r.typeName ?? r.type_name),
    formatVersion: normalizeProtoUint64(r.formatVersion ?? r.format_version, 1),
    authorSessionId: asStr(r.authorSessionId ?? r.author_session_id),
    note: asStr(r.note),
    fileCount: normalizeProtoUint64(r.fileCount ?? r.file_count, 0),
    totalBytes: normalizeProtoUint64(r.totalBytes ?? r.total_bytes, 0),
    createdUnixMs: normalizeProtoInt64(r.createdUnixMs ?? r.created_unix_ms, 0),
  };
}

/** 归一化单个产物版本内文件索引项 DTO。 */
export function normalizeArtifactVersionFile(raw: unknown): ArtifactVersionFileDto {
  const r = asRec(raw);
  return {
    path: asStr(r.path),
    blobSha256: asStr(r.blobSha256 ?? r.blob_sha256).toLowerCase(),
    sizeBytes: normalizeProtoUint64(r.sizeBytes ?? r.size_bytes, 0),
    mimeType: asStr(r.mimeType ?? r.mime_type) || 'application/octet-stream',
  };
}

/** 归一化单条产物版本差异条目 DTO。 */
export function normalizeArtifactDiffEntry(raw: unknown): ArtifactDiffEntryDto {
  const r = asRec(raw);
  return {
    path: asStr(r.path),
    changeKind: normalizeArtifactDiffChangeKind(r.changeKind ?? r.change_kind),
    sectionLabel: asStr(r.sectionLabel ?? r.section_label),
    blockIndex: normalizeProtoUint64(r.blockIndex ?? r.block_index, 0),
    beforeExcerpt: asStr(r.beforeExcerpt ?? r.before_excerpt),
    afterExcerpt: asStr(r.afterExcerpt ?? r.after_excerpt),
    fromSha256: asStr(r.fromSha256 ?? r.from_sha256),
    toSha256: asStr(r.toSha256 ?? r.to_sha256),
    fromBytes: normalizeProtoUint64(r.fromBytes ?? r.from_bytes, 0),
    toBytes: normalizeProtoUint64(r.toBytes ?? r.to_bytes, 0),
  };
}

/** 归一化统一评论定位锚点 DTO。 */
export function normalizeCommentAnchor(raw: unknown): CommentAnchorDto {
  const r = asRec(raw);
  return {
    artifactId: asStr(r.artifactId ?? r.artifact_id),
    version: normalizeProtoUint64(r.version, 0),
    path: asStr(r.path),
    blockIndex: normalizeProtoUint64(r.blockIndex ?? r.block_index, 0),
    blockTextHash: asStr(r.blockTextHash ?? r.block_text_hash),
    quoteText: asStr(r.quoteText ?? r.quote_text),
    offset: normalizeProtoUint64(r.offset, 0),
    elementTag: asStr(r.elementTag ?? r.element_tag),
    missing: Boolean(r.missing),
    mountId: asStr(r.mountId ?? r.mount_id),
    relativePath: asStr(r.relativePath ?? r.relative_path),
    contentSha256: asStr(r.contentSha256 ?? r.content_sha256),
    anchorKind: asStr(r.anchorKind ?? r.anchor_kind),
    startLine: normalizeProtoUint64(r.startLine ?? r.start_line, 0),
    endLine: normalizeProtoUint64(r.endLine ?? r.end_line, 0),
    startBlock: normalizeProtoUint64(r.startBlock ?? r.start_block, 0),
    endBlock: normalizeProtoUint64(r.endBlock ?? r.end_block, 0),
  };
}

/** 归一化单条评论消息条目 DTO。 */
export function normalizeCommentEntry(raw: unknown): CommentEntryDto {
  const r = asRec(raw);
  return {
    commentId: asStr(r.commentId ?? r.comment_id),
    threadId: asStr(r.threadId ?? r.thread_id),
    seq: normalizeProtoUint64(r.seq, 0),
    authorKind: normalizeCommentAuthorKind(r.authorKind ?? r.author_kind),
    authorSessionId: asStr(r.authorSessionId ?? r.author_session_id),
    body: asStr(r.body),
    sentUnixMs: normalizeProtoInt64(r.sentUnixMs ?? r.sent_unix_ms, 0),
    createdUnixMs: normalizeProtoInt64(r.createdUnixMs ?? r.created_unix_ms, 0),
  };
}

/** 归一化整条统一评论线程及其内部回复列表 DTO。 */
export function normalizeCommentThread(raw: unknown): CommentThreadDto {
  const r = asRec(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  return {
    threadId: asStr(r.threadId ?? r.thread_id),
    targetKind: normalizeCommentTargetKind(r.targetKind ?? r.target_kind),
    targetId: asStr(r.targetId ?? r.target_id),
    creatorSessionId: asStr(r.creatorSessionId ?? r.creator_session_id),
    anchor: normalizeCommentAnchor(r.anchor),
    status: normalizeCommentThreadStatus(r.status),
    sentSessionId: asStr(r.sentSessionId ?? r.sent_session_id),
    sentUnixMs: normalizeProtoInt64(r.sentUnixMs ?? r.sent_unix_ms, 0),
    createdUnixMs: normalizeProtoInt64(r.createdUnixMs ?? r.created_unix_ms, 0),
    updatedUnixMs: normalizeProtoInt64(r.updatedUnixMs ?? r.updated_unix_ms, 0),
    resolvedUnixMs: normalizeProtoInt64(r.resolvedUnixMs ?? r.resolved_unix_ms, 0),
    entries: rawEntries.map((item) => normalizeCommentEntry(item)),
  };
}

/** 归一化单条产物类型描述符 DTO（未知 `viewerKind` 回退 `'fallback'`）。 */
export function normalizeArtifactTypeDescriptor(raw: unknown): ArtifactTypeDescriptorDto {
  const r = asRec(raw);
  const rawViewer = asStr(r.viewerKind ?? r.viewer_kind);
  const viewerKind: ArtifactViewerKind =
    rawViewer === 'builtin_document' ||
    rawViewer === 'builtin_web' ||
    rawViewer === 'sdui' ||
    rawViewer === 'iframe'
      ? rawViewer
      : 'fallback';
  const rawRefs = Array.isArray(r.references) ? r.references : [];
  return {
    typeName: asStr(r.typeName ?? r.type_name),
    displayName: asStr(r.displayName ?? r.display_name),
    formatVersion: normalizeProtoUint64(r.formatVersion ?? r.format_version, 1),
    entryFile: asStr(r.entryFile ?? r.entry_file),
    builtin: Boolean(r.builtin),
    providerPluginId: asStr(r.providerPluginId ?? r.provider_plugin_id),
    viewerKind,
    available: Boolean(r.available),
    description: asStr(r.description),
    references: rawRefs.map((ref) => {
      const rr = asRec(ref);
      return {
        name: asStr(rr.name),
        title: asStr(rr.title),
      };
    }),
  };
}

/** 归一化产物事件推送帧（`WatchArtifactEvents`），自动推导 `event` 判别分支。 */
export function normalizeArtifactEventFrame(raw: unknown): ArtifactEventFrameDto {
  const r = asRec(raw);
  const rawVersionChanged = r.versionChanged ?? r.version_changed;
  const rawWriting = r.writing;
  const rawHoldChanged = r.holdChanged ?? r.hold_changed;
  const rawCommentChanged = r.commentChanged ?? r.comment_changed;

  const versionChanged: ArtifactVersionChangedEventDto | null =
    rawVersionChanged && typeof rawVersionChanged === 'object'
      ? {
          artifact: asRec(rawVersionChanged).artifact
            ? normalizeArtifactSummary(asRec(rawVersionChanged).artifact)
            : null,
          action: asStr(asRec(rawVersionChanged).action),
        }
      : null;

  const writing: ArtifactWritingEventDto | null =
    rawWriting && typeof rawWriting === 'object'
      ? {
          artifactId: asStr(asRec(rawWriting).artifactId ?? asRec(rawWriting).artifact_id),
          sessionId: asStr(asRec(rawWriting).sessionId ?? asRec(rawWriting).session_id),
          turnId: asStr(asRec(rawWriting).turnId ?? asRec(rawWriting).turn_id),
          callId: asStr(asRec(rawWriting).callId ?? asRec(rawWriting).call_id),
          place: asStr(asRec(rawWriting).place),
          path: asStr(asRec(rawWriting).path),
          live: Boolean(asRec(rawWriting).live),
          timestampUnixMs: normalizeProtoInt64(
            asRec(rawWriting).timestampUnixMs ?? asRec(rawWriting).timestamp_unix_ms,
            0,
          ),
        }
      : null;

  const holdChanged: ArtifactHoldChangedEventDto | null =
    rawHoldChanged && typeof rawHoldChanged === 'object'
      ? {
          artifactId: asStr(asRec(rawHoldChanged).artifactId ?? asRec(rawHoldChanged).artifact_id),
          held: Boolean(asRec(rawHoldChanged).held),
          hold: normalizeArtifactHoldState(asRec(rawHoldChanged).hold),
        }
      : null;

  const commentChanged: CommentThreadChangedEventDto | null =
    rawCommentChanged && typeof rawCommentChanged === 'object'
      ? {
          targetKind: normalizeCommentTargetKind(
            asRec(rawCommentChanged).targetKind ?? asRec(rawCommentChanged).target_kind,
          ),
          targetId: asStr(asRec(rawCommentChanged).targetId ?? asRec(rawCommentChanged).target_id),
          action: asStr(asRec(rawCommentChanged).action),
          thread: asRec(rawCommentChanged).thread
            ? normalizeCommentThread(asRec(rawCommentChanged).thread)
            : null,
          deletedThreadId: asStr(
            asRec(rawCommentChanged).deletedThreadId ?? asRec(rawCommentChanged).deleted_thread_id,
          ),
        }
      : null;

  let event: ArtifactEventFrameDto['event'] = null;
  if (versionChanged) event = 'versionChanged';
  else if (writing) event = 'writing';
  else if (holdChanged) event = 'holdChanged';
  else if (commentChanged) event = 'commentChanged';

  return {
    eventSeq: normalizeProtoUint64(r.eventSeq ?? r.event_seq, 0),
    timestampUnixMs: normalizeProtoInt64(r.timestampUnixMs ?? r.timestamp_unix_ms, 0),
    event,
    versionChanged,
    writing,
    holdChanged,
    commentChanged,
  };
}

/** 归一化 `ListArtifacts` 响应载荷。 */
export function normalizeListArtifactsResult(raw: unknown): ListArtifactsResultDto {
  const r = asRec(raw);
  const list = Array.isArray(r.artifacts) ? r.artifacts : [];
  return {
    artifacts: list.map((item) => normalizeArtifactSummary(item)),
    nextCursor: asStr(r.nextCursor ?? r.next_cursor),
  };
}

/** 归一化 `GetArtifact` 响应载荷。 */
export function normalizeGetArtifactResult(raw: unknown): GetArtifactResultDto {
  const r = asRec(raw);
  const rawFiles = r.headFiles ?? r.head_files;
  const rawMeta = r.headVersionMeta ?? r.head_version_meta;
  return {
    artifact: r.artifact ? normalizeArtifactSummary(r.artifact) : null,
    headVersionMeta: rawMeta ? normalizeArtifactVersionSummary(rawMeta) : null,
    headFiles: Array.isArray(rawFiles)
      ? rawFiles.map((f) => normalizeArtifactVersionFile(f))
      : [],
  };
}

/** 归一化 `ListArtifactVersions` 响应载荷。 */
export function normalizeListArtifactVersionsResult(raw: unknown): ListArtifactVersionsResultDto {
  const r = asRec(raw);
  const list = Array.isArray(r.versions) ? r.versions : [];
  return {
    versions: list.map((v) => normalizeArtifactVersionSummary(v)),
    nextCursor: asStr(r.nextCursor ?? r.next_cursor),
  };
}

/** 归一化 `GetArtifactVersion` 响应载荷。 */
export function normalizeGetArtifactVersionResult(raw: unknown): GetArtifactVersionResultDto {
  const r = asRec(raw);
  const rawMeta = r.versionMeta ?? r.version_meta;
  const rawFiles = Array.isArray(r.files) ? r.files : [];
  return {
    versionMeta: rawMeta ? normalizeArtifactVersionSummary(rawMeta) : null,
    files: rawFiles.map((f) => normalizeArtifactVersionFile(f)),
  };
}

/** 归一化 `GetArtifactDiff` 响应载荷。 */
export function normalizeGetArtifactDiffResult(raw: unknown): GetArtifactDiffResultDto {
  const r = asRec(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  return {
    artifactId: asStr(r.artifactId ?? r.artifact_id),
    fromVersion: normalizeProtoUint64(r.fromVersion ?? r.from_version, 0),
    toVersion: normalizeProtoUint64(r.toVersion ?? r.to_version, 0),
    entries: rawEntries.map((e) => normalizeArtifactDiffEntry(e)),
    changedPaths: asStrArray(r.changedPaths ?? r.changed_paths),
  };
}

/** 归一化 `UploadArtifactBlobChunk` 响应载荷。 */
export function normalizeUploadArtifactBlobChunkResult(
  raw: unknown,
): UploadArtifactBlobChunkResultDto {
  const r = asRec(raw);
  return {
    uploadId: asStr(r.uploadId ?? r.upload_id),
    receivedBytes: normalizeProtoUint64(r.receivedBytes ?? r.received_bytes, 0),
    finalized: Boolean(r.finalized),
    blobSha256: asStr(r.blobSha256 ?? r.blob_sha256).toLowerCase(),
    sizeBytes: normalizeProtoUint64(r.sizeBytes ?? r.size_bytes, 0),
  };
}

/** 归一化 `CreateArtifact` 响应载荷。 */
export function normalizeCreateArtifactResult(raw: unknown): CreateArtifactResultDto {
  const r = asRec(raw);
  const rawMeta = r.versionMeta ?? r.version_meta;
  const rawFiles = Array.isArray(r.files) ? r.files : [];
  return {
    artifact: r.artifact ? normalizeArtifactSummary(r.artifact) : null,
    versionMeta: rawMeta ? normalizeArtifactVersionSummary(rawMeta) : null,
    files: rawFiles.map((f) => normalizeArtifactVersionFile(f)),
  };
}

/** 归一化 `UpdateArtifact` 响应载荷。 */
export function normalizeUpdateArtifactResult(raw: unknown): UpdateArtifactResultDto {
  const r = asRec(raw);
  const rawMeta = r.versionMeta ?? r.version_meta;
  const rawFiles = Array.isArray(r.files) ? r.files : [];
  return {
    artifact: r.artifact ? normalizeArtifactSummary(r.artifact) : null,
    versionMeta: rawMeta ? normalizeArtifactVersionSummary(rawMeta) : null,
    files: rawFiles.map((f) => normalizeArtifactVersionFile(f)),
    conflict: Boolean(r.conflict),
    latestVersion: normalizeProtoUint64(r.latestVersion ?? r.latest_version, 0),
    changedPaths: asStrArray(r.changedPaths ?? r.changed_paths),
  };
}

/** 归一化 `RestoreArtifactVersion` 响应载荷。 */
export function normalizeRestoreArtifactVersionResult(
  raw: unknown,
): RestoreArtifactVersionResultDto {
  const r = asRec(raw);
  const rawMeta = r.versionMeta ?? r.version_meta;
  const rawFiles = Array.isArray(r.files) ? r.files : [];
  return {
    artifact: r.artifact ? normalizeArtifactSummary(r.artifact) : null,
    versionMeta: rawMeta ? normalizeArtifactVersionSummary(rawMeta) : null,
    files: rawFiles.map((f) => normalizeArtifactVersionFile(f)),
  };
}

/** 归一化 `EraseArtifact` 响应载荷。 */
export function normalizeEraseArtifactResult(raw: unknown): EraseArtifactResultDto {
  const r = asRec(raw);
  return {
    erased: Boolean(r.erased),
    purgedBlobs: normalizeProtoUint64(r.purgedBlobs ?? r.purged_blobs, 0),
  };
}

/** 归一化 `PurgeExpiredArtifacts` 响应载荷。 */
export function normalizePurgeExpiredArtifactsResult(
  raw: unknown,
): PurgeExpiredArtifactsResultDto {
  const r = asRec(raw);
  return {
    purgedArtifacts: normalizeProtoUint64(r.purgedArtifacts ?? r.purged_artifacts, 0),
    purgedBlobs: normalizeProtoUint64(r.purgedBlobs ?? r.purged_blobs, 0),
    reclaimedBytes: normalizeProtoUint64(r.reclaimedBytes ?? r.reclaimed_bytes, 0),
  };
}

/** 归一化 `MarkArtifactSeen` 响应载荷。 */
export function normalizeMarkArtifactSeenResult(raw: unknown): MarkArtifactSeenResultDto {
  const r = asRec(raw);
  return {
    artifactId: asStr(r.artifactId ?? r.artifact_id),
    seenVersion: normalizeProtoUint64(r.seenVersion ?? r.seen_version, 0),
  };
}

/** 归一化 `ListCommentThreads` 响应载荷。 */
export function normalizeListCommentThreadsResult(raw: unknown): ListCommentThreadsResultDto {
  const r = asRec(raw);
  const list = Array.isArray(r.threads) ? r.threads : [];
  return {
    threads: list.map((t) => normalizeCommentThread(t)),
  };
}

/** 归一化 `ReplyCommentThread` 响应载荷。 */
export function normalizeReplyCommentThreadResult(raw: unknown): ReplyCommentThreadResultDto {
  const r = asRec(raw);
  return {
    thread: r.thread ? normalizeCommentThread(r.thread) : null,
    entry: r.entry ? normalizeCommentEntry(r.entry) : null,
  };
}

/** 归一化 `DeleteUnsentComment` 响应载荷。 */
export function normalizeDeleteUnsentCommentResult(raw: unknown): DeleteUnsentCommentResultDto {
  const r = asRec(raw);
  return {
    deleted: Boolean(r.deleted),
    threadDeleted: Boolean(r.threadDeleted ?? r.thread_deleted),
  };
}

/** 归一化 `MarkCommentsSent` 响应载荷。 */
export function normalizeMarkCommentsSentResult(raw: unknown): MarkCommentsSentResultDto {
  const r = asRec(raw);
  return {
    markedThreads: normalizeProtoUint64(r.markedThreads ?? r.marked_threads, 0),
    sentUnixMs: normalizeProtoInt64(r.sentUnixMs ?? r.sent_unix_ms, 0),
  };
}

/** 归一化 `ListArtifactTypes` 响应载荷。 */
export function normalizeListArtifactTypesResult(raw: unknown): ListArtifactTypesResultDto {
  const r = asRec(raw);
  const list = Array.isArray(r.types) ? r.types : [];
  return {
    types: list.map((item) => normalizeArtifactTypeDescriptor(item)),
  };
}

/** 归一化 `GetArtifactTypeGuidance` 响应载荷。 */
export function normalizeGetArtifactTypeGuidanceResult(
  raw: unknown,
): GetArtifactTypeGuidanceResultDto {
  const r = asRec(raw);
  const rawRefs = Array.isArray(r.references) ? r.references : [];
  return {
    typeName: asStr(r.typeName ?? r.type_name),
    formatVersion: normalizeProtoUint64(r.formatVersion ?? r.format_version, 1),
    guidanceMarkdown: asStr(r.guidanceMarkdown ?? r.guidance_markdown),
    referenceName: asStr(r.referenceName ?? r.reference_name),
    referenceMarkdown: asStr(r.referenceMarkdown ?? r.reference_markdown),
    references: rawRefs.map((ref) => {
      const rr = asRec(ref);
      return { name: asStr(rr.name), title: asStr(rr.title) };
    }),
  };
}

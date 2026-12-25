/**
 * `[Shared]` `ArtifactService`（产物版本库、跨机分块传输、统一评论线程与安全沙箱状态）跨进程双栖契约（`design/0071`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯 TypeScript 接口定义，严禁引入 Node/Electron/DOM 运行时。
 * Electron 预加载脚本通过 `window.verdor.artifact` 暴露 {@link DesktopArtifactBridge}，
 * 纯 Web 适配器经 Connect-Web HTTP/1.1 实现完全对等的接口。
 */

import type { WithNodeId } from '../../types/connection';
import type {
  AbortArtifactBlobUploadInputDto,
  AbortArtifactBlobUploadResultDto,
  ArtifactBlockedRequestReport,
  ArtifactEventFrameDto,
  ArtifactSecurityStatsDto,
  ArtifactSummaryDto,
  BuildArtifactPreviewUrlInputDto,
  BuildArtifactPreviewUrlResultDto,
  ClearArtifactCacheResultDto,
  CommentThreadDto,
  CreateArtifactInputDto,
  CreateArtifactResultDto,
  CreateCommentThreadInputDto,
  DeleteArtifactInputDto,
  DeleteCommentThreadInputDto,
  DeleteCommentThreadResultDto,
  DeleteUnsentCommentInputDto,
  DeleteUnsentCommentResultDto,
  EraseArtifactInputDto,
  EraseArtifactResultDto,
  GetArtifactDiffInputDto,
  GetArtifactDiffResultDto,
  GetArtifactInputDto,
  GetArtifactResultDto,
  GetArtifactTypeGuidanceInputDto,
  GetArtifactTypeGuidanceResultDto,
  GetArtifactVersionInputDto,
  GetArtifactVersionResultDto,
  ListArtifactTypesInputDto,
  ListArtifactTypesResultDto,
  ListArtifactVersionsInputDto,
  ListArtifactVersionsResultDto,
  ListArtifactsInputDto,
  ListArtifactsResultDto,
  ListCommentThreadsInputDto,
  ListCommentThreadsResultDto,
  MarkArtifactSeenInputDto,
  MarkArtifactSeenResultDto,
  MarkCommentsSentInputDto,
  MarkCommentsSentResultDto,
  PullArtifactBlobInputDto,
  PullArtifactBlobResultDto,
  PurgeExpiredArtifactsInputDto,
  PurgeExpiredArtifactsResultDto,
  RenameArtifactInputDto,
  ReplyCommentThreadInputDto,
  ReplyCommentThreadResultDto,
  RestoreArtifactVersionInputDto,
  RestoreArtifactVersionResultDto,
  RestoreDeletedArtifactInputDto,
  SetCommentThreadResolvedInputDto,
  UpdateArtifactInputDto,
  UpdateArtifactResultDto,
  UploadArtifactBlobChunkInputDto,
  UploadArtifactBlobChunkResultDto,
  UploadArtifactBlobInputDto,
  UploadArtifactBlobResultDto,
  WatchArtifactEventsInputDto,
} from '../../types/artifact';

// ==============================
// 产物服务双栖跨进程桥接接口
// ==============================

/**
 * 覆盖 `verdor.core.v1.ArtifactService` 全部 RPC、分块传输缓存、实时事件流与安全沙箱状态的统一桥接契约。
 */
export interface ArtifactAPI {
  listArtifacts(req?: ListArtifactsInputDto): Promise<ListArtifactsResultDto>;
  getArtifact(req: GetArtifactInputDto): Promise<GetArtifactResultDto>;
  listArtifactVersions(req: ListArtifactVersionsInputDto): Promise<ListArtifactVersionsResultDto>;
  getArtifactVersion(req: GetArtifactVersionInputDto): Promise<GetArtifactVersionResultDto>;
  getArtifactDiff(req: GetArtifactDiffInputDto): Promise<GetArtifactDiffResultDto>;

  uploadArtifactBlobChunk(
    req: UploadArtifactBlobChunkInputDto,
  ): Promise<UploadArtifactBlobChunkResultDto>;
  uploadArtifactBlob(req: UploadArtifactBlobInputDto): Promise<UploadArtifactBlobResultDto>;
  abortArtifactBlobUpload(
    req: AbortArtifactBlobUploadInputDto,
  ): Promise<AbortArtifactBlobUploadResultDto>;
  pullArtifactBlob(req: PullArtifactBlobInputDto): Promise<PullArtifactBlobResultDto>;

  createArtifact(req: CreateArtifactInputDto): Promise<CreateArtifactResultDto>;
  updateArtifact(req: UpdateArtifactInputDto): Promise<UpdateArtifactResultDto>;
  restoreArtifactVersion(
    req: RestoreArtifactVersionInputDto,
  ): Promise<RestoreArtifactVersionResultDto>;
  renameArtifact(req: RenameArtifactInputDto): Promise<ArtifactSummaryDto | null>;
  deleteArtifact(req: DeleteArtifactInputDto): Promise<ArtifactSummaryDto | null>;
  restoreDeletedArtifact(req: RestoreDeletedArtifactInputDto): Promise<ArtifactSummaryDto | null>;
  eraseArtifact(req: EraseArtifactInputDto): Promise<EraseArtifactResultDto>;
  purgeExpiredArtifacts(
    req?: PurgeExpiredArtifactsInputDto,
  ): Promise<PurgeExpiredArtifactsResultDto>;

  markArtifactSeen(req: MarkArtifactSeenInputDto): Promise<MarkArtifactSeenResultDto>;
  watchArtifactEvents(req?: WatchArtifactEventsInputDto): Promise<{ watching: boolean }>;
  unwatchArtifactEvents(): Promise<void>;

  listCommentThreads(req?: ListCommentThreadsInputDto): Promise<ListCommentThreadsResultDto>;
  createCommentThread(req: CreateCommentThreadInputDto): Promise<CommentThreadDto | null>;
  replyCommentThread(req: ReplyCommentThreadInputDto): Promise<ReplyCommentThreadResultDto>;
  setCommentThreadResolved(
    req: SetCommentThreadResolvedInputDto,
  ): Promise<CommentThreadDto | null>;
  deleteCommentThread(req: DeleteCommentThreadInputDto): Promise<DeleteCommentThreadResultDto>;
  deleteUnsentComment(req: DeleteUnsentCommentInputDto): Promise<DeleteUnsentCommentResultDto>;
  markCommentsSent(req: MarkCommentsSentInputDto): Promise<MarkCommentsSentResultDto>;

  listArtifactTypes(req?: ListArtifactTypesInputDto): Promise<ListArtifactTypesResultDto>;
  getArtifactTypeGuidance(
    req: GetArtifactTypeGuidanceInputDto,
  ): Promise<GetArtifactTypeGuidanceResultDto>;

  /** Electron 下绑定产物专属 Origin 并返回 `verdor-artifact://` 预览 URL；纯 Web 下返回空串（走静态 Opaque 壳）。 */
  buildPreviewUrl(req: BuildArtifactPreviewUrlInputDto): Promise<BuildArtifactPreviewUrlResultDto>;
  /** 获取当前纯离线策略、外联拦截计数与本机磁盘/内存缓存统计。 */
  getSecurityStats(): Promise<ArtifactSecurityStatsDto>;
  /** 清理本机缓存分块（绝不删除服务端正式产物）。 */
  clearCache(): Promise<ClearArtifactCacheResultDto>;

  /** 订阅 `WatchArtifactEvents` 实时推送事件帧（返回幂等注销函数）。 */
  onArtifactEvent(cb: (frame: WithNodeId<ArtifactEventFrameDto>) => void): () => void;
  /** 订阅网络守卫拦截产物外联请求的计数上报事件（返回幂等注销函数）。 */
  onArtifactNetworkBlocked(cb: (report: ArtifactBlockedRequestReport) => void): () => void;
}

/** 挂载于 `window.verdor.artifact` 的桌面预加载桥接类型别名。 */
export type DesktopArtifactBridge = ArtifactAPI;

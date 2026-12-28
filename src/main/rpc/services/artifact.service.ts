/**
 * `[Main]` `verdor.core.v1.ArtifactService` 主进程 gRPC 包装器与本地分片传输服务（`design/0071`）。
 *
 * @remarks
 * 覆盖 `ArtifactService` 全部 RPC，并提供：
 * - `uploadArtifactBlob`：按 `1 MiB` 分片调用幂等 Unary `UploadArtifactBlobChunk`（超时 `60s`），失败自动中止清理；
 * - `pullArtifactBlob`：优先命中本地磁盘 CAS 缓存（{@link ArtifactDiskCache}），未命中时经
 *   `PullArtifactBlob` 服务端流拉取、双向核验 SHA-256 并原子落盘。
 */

import crypto from 'node:crypto';
import type * as grpc from '@grpc/grpc-js';
import type { ArtifactFileInput as ProtoArtifactFileInput } from '../../../shared/gen/verdor/core/v1/ArtifactFileInput';
import type { CommentAnchor as ProtoCommentAnchor } from '../../../shared/gen/verdor/core/v1/CommentAnchor';
import type { CommentAuthorKind as ProtoCommentAuthorKind } from '../../../shared/gen/verdor/core/v1/CommentAuthorKind';
import type { CommentTargetKind as ProtoCommentTargetKind } from '../../../shared/gen/verdor/core/v1/CommentTargetKind';
import type { PullArtifactBlobResponse__Output } from '../../../shared/gen/verdor/core/v1/PullArtifactBlobResponse';
import {
  ARTIFACT_LOCAL_UPLOAD_CHUNK_BYTES,
  ARTIFACT_PULL_CHUNK_BYTES,
  ARTIFACT_UPLOAD_TIMEOUT_MS,
  normalizeArtifactSummary,
  normalizeCommentThread,
  normalizeCreateArtifactResult,
  normalizeDeleteUnsentCommentResult,
  normalizeEraseArtifactResult,
  normalizeGetArtifactDiffResult,
  normalizeGetArtifactResult,
  normalizeGetArtifactTypeGuidanceResult,
  normalizeGetArtifactVersionResult,
  normalizeListArtifactTypesResult,
  normalizeListArtifactVersionsResult,
  normalizeListArtifactsResult,
  normalizeListCommentThreadsResult,
  normalizeMarkArtifactSeenResult,
  normalizeMarkCommentsSentResult,
  normalizeProtoUint64,
  normalizePurgeExpiredArtifactsResult,
  normalizeReplyCommentThreadResult,
  normalizeRestoreArtifactVersionResult,
  normalizeUpdateArtifactResult,
  normalizeUploadArtifactBlobChunkResult,
  toProtoCommentAuthorKind,
  toProtoCommentTargetKind,
  type AbortArtifactBlobUploadInputDto,
  type AbortArtifactBlobUploadResultDto,
  type ArtifactFileInputDto,
  type ArtifactSummaryDto,
  type CommentAnchorDto,
  type CommentThreadDto,
  type CreateArtifactInputDto,
  type CreateArtifactResultDto,
  type CreateCommentThreadInputDto,
  type DeleteArtifactInputDto,
  type DeleteCommentThreadInputDto,
  type DeleteCommentThreadResultDto,
  type DeleteUnsentCommentInputDto,
  type DeleteUnsentCommentResultDto,
  type EraseArtifactInputDto,
  type EraseArtifactResultDto,
  type GetArtifactDiffInputDto,
  type GetArtifactDiffResultDto,
  type GetArtifactInputDto,
  type GetArtifactResultDto,
  type GetArtifactTypeGuidanceInputDto,
  type GetArtifactTypeGuidanceResultDto,
  type GetArtifactVersionInputDto,
  type GetArtifactVersionResultDto,
  type ListArtifactTypesInputDto,
  type ListArtifactTypesResultDto,
  type ListArtifactVersionsInputDto,
  type ListArtifactVersionsResultDto,
  type ListArtifactsInputDto,
  type ListArtifactsResultDto,
  type ListCommentThreadsInputDto,
  type ListCommentThreadsResultDto,
  type MarkArtifactSeenInputDto,
  type MarkArtifactSeenResultDto,
  type MarkCommentsSentInputDto,
  type MarkCommentsSentResultDto,
  type PullArtifactBlobInputDto,
  type PullArtifactBlobResultDto,
  type PurgeExpiredArtifactsInputDto,
  type PurgeExpiredArtifactsResultDto,
  type RenameArtifactInputDto,
  type ReplyCommentThreadInputDto,
  type ReplyCommentThreadResultDto,
  type RestoreArtifactVersionInputDto,
  type RestoreArtifactVersionResultDto,
  type RestoreDeletedArtifactInputDto,
  type SetCommentThreadResolvedInputDto,
  type UpdateArtifactInputDto,
  type UpdateArtifactResultDto,
  type UploadArtifactBlobChunkInputDto,
  type UploadArtifactBlobChunkResultDto,
  type UploadArtifactBlobInputDto,
  type UploadArtifactBlobResultDto,
} from '../../../shared/types/artifact';
import type { ArtifactDiskCache } from '../../protocol/artifact-cache';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

// ==============================
// 私有超时常量与映射辅助
// ==============================

const ARTIFACT_RPC_TIMEOUT_MS = 15_000;
const ARTIFACT_PULL_TIMEOUT_MS = 60_000;

function toProtoFileInput(input: ArtifactFileInputDto): ProtoArtifactFileInput {
  let inlineContent: Buffer | undefined;
  if (input.inlineContent !== undefined) {
    inlineContent =
      typeof input.inlineContent === 'string'
        ? Buffer.from(input.inlineContent, 'utf8')
        : Buffer.from(
            input.inlineContent.buffer,
            input.inlineContent.byteOffset,
            input.inlineContent.byteLength,
          );
  }
  return {
    path: input.path,
    ...(inlineContent !== undefined ? { inlineContent } : {}),
    ...(input.blobSha256 ? { blobSha256: input.blobSha256 } : {}),
    ...(input.sourceMountId ? { sourceMountId: input.sourceMountId } : {}),
    ...(input.sourceRelativePath ? { sourceRelativePath: input.sourceRelativePath } : {}),
    ...(input.mimeType ? { mimeType: input.mimeType } : {}),
  };
}

function toProtoCommentAnchor(anchor?: Partial<CommentAnchorDto>): ProtoCommentAnchor {
  return {
    artifactId: anchor?.artifactId ?? '',
    version: String(anchor?.version ?? 0),
    path: anchor?.path ?? '',
    blockIndex: anchor?.blockIndex ?? 0,
    blockTextHash: anchor?.blockTextHash ?? '',
    quoteText: anchor?.quoteText ?? '',
    offset: anchor?.offset ?? 0,
    elementTag: anchor?.elementTag ?? '',
    missing: Boolean(anchor?.missing),
    mountId: anchor?.mountId ?? '',
    relativePath: anchor?.relativePath ?? '',
    contentSha256: anchor?.contentSha256 ?? '',
    anchorKind: anchor?.anchorKind ?? '',
    startLine: anchor?.startLine ?? 0,
    endLine: anchor?.endLine ?? 0,
    startBlock: anchor?.startBlock ?? 0,
    endBlock: anchor?.endBlock ?? 0,
  };
}

// ==============================
// 导出产物服务 RPC 包装类
// ==============================

/**
 * `[Main]` `ArtifactService` 产物版本库、分片传输与统一评论线程 gRPC 包装服务（`design/0071`、`design/0085`）。
 *
 * @remarks
 * 所有方法支持按可选 `nodeId` 定向至多设备连接池中的指定槽位，并对 Proto3 响应执行归一化。
 */
export class ArtifactRpcService {
  constructor(private readonly pool: GrpcClientPool) {}

  public listArtifacts(
    req?: ListArtifactsInputDto,
    nodeId?: string,
  ): Promise<ListArtifactsResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.listArtifacts(
        {
          projectId: req?.projectId?.trim() ?? '',
          sessionId: req?.sessionId?.trim() ?? '',
          typeName: req?.typeName?.trim() ?? '',
          includeDeleted: Boolean(req?.includeDeleted),
          onlyDeleted: Boolean(req?.onlyDeleted),
          query: req?.query?.trim() ?? '',
          pageSize: req?.pageSize ?? 0,
          cursor: req?.cursor?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeListArtifactsResult(res));
        },
      );
    });
  }

  public getArtifact(
    req: GetArtifactInputDto,
    nodeId?: string,
  ): Promise<GetArtifactResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.getArtifact(
        {
          artifactId: req.artifactId.trim(),
          includeDeleted: Boolean(req.includeDeleted),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeGetArtifactResult(res));
        },
      );
    });
  }

  public listArtifactVersions(
    req: ListArtifactVersionsInputDto,
    nodeId?: string,
  ): Promise<ListArtifactVersionsResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.listArtifactVersions(
        {
          artifactId: req.artifactId.trim(),
          pageSize: req.pageSize ?? 0,
          cursor: req.cursor?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeListArtifactVersionsResult(res));
        },
      );
    });
  }

  public getArtifactVersion(
    req: GetArtifactVersionInputDto,
    nodeId?: string,
  ): Promise<GetArtifactVersionResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.getArtifactVersion(
        {
          artifactId: req.artifactId.trim(),
          version: String(req.version ?? 0),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeGetArtifactVersionResult(res));
        },
      );
    });
  }

  public getArtifactDiff(
    req: GetArtifactDiffInputDto,
    nodeId?: string,
  ): Promise<GetArtifactDiffResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.getArtifactDiff(
        {
          artifactId: req.artifactId.trim(),
          fromVersion: String(req.fromVersion),
          toVersion: String(req.toVersion),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeGetArtifactDiffResult(res));
        },
      );
    });
  }

  public uploadArtifactBlobChunk(
    req: UploadArtifactBlobChunkInputDto,
    nodeId?: string,
  ): Promise<UploadArtifactBlobChunkResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    const buf = Buffer.from(req.chunk.buffer, req.chunk.byteOffset, req.chunk.byteLength);
    return new Promise((resolve, reject) => {
      conn.artifact.uploadArtifactBlobChunk(
        {
          uploadId: req.uploadId?.trim() ?? '',
          offset: String(req.offset),
          chunk: buf,
          totalBytes: String(req.totalBytes),
          expectedSha256: req.expectedSha256?.trim().toLowerCase() ?? '',
          isFinal: Boolean(req.isFinal),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_UPLOAD_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeUploadArtifactBlobChunkResult(res));
        },
      );
    });
  }

  /**
   * 端到端分片上传完整字节数组（本机 gRPC 默认 `1 MiB`/chunk，超时 `60s`），中途失败自动中止清理。
   */
  public async uploadArtifactBlob(
    req: UploadArtifactBlobInputDto,
    nodeId?: string,
  ): Promise<UploadArtifactBlobResultDto> {
    const bytes = req.bytes instanceof Uint8Array ? req.bytes : new Uint8Array(req.bytes);
    const totalBytes = bytes.byteLength;
    const expectedSha256 =
      req.expectedSha256?.trim().toLowerCase() ||
      crypto.createHash('sha256').update(bytes).digest('hex');
    const chunkSize = Math.max(
      64 * 1024,
      Math.min(1024 * 1024, Math.floor(req.chunkBytes ?? ARTIFACT_LOCAL_UPLOAD_CHUNK_BYTES)),
    );

    let uploadId = '';
    try {
      if (totalBytes === 0) {
        const res = await this.uploadArtifactBlobChunk(
          {
            uploadId: '',
            offset: 0,
            chunk: new Uint8Array(0),
            totalBytes: 0,
            expectedSha256,
            isFinal: true,
          },
          nodeId,
        );
        return {
          blobSha256: res.blobSha256 || expectedSha256,
          sizeBytes: res.sizeBytes,
        };
      }

      let offset = 0;
      let lastRes: UploadArtifactBlobChunkResultDto | null = null;
      while (offset < totalBytes) {
        const end = Math.min(offset + chunkSize, totalBytes);
        const slice = bytes.subarray(offset, end);
        const isFinal = end >= totalBytes;
        const res = await this.uploadArtifactBlobChunk(
          {
            uploadId,
            offset,
            chunk: slice,
            totalBytes,
            expectedSha256: isFinal ? expectedSha256 : '',
            isFinal,
          },
          nodeId,
        );
        if (!uploadId && res.uploadId) {
          uploadId = res.uploadId;
        }
        lastRes = res;
        offset = end;
      }

      return {
        blobSha256: lastRes?.blobSha256 || expectedSha256,
        sizeBytes: lastRes?.sizeBytes ?? totalBytes,
      };
    } catch (err) {
      if (uploadId) {
        await this.abortArtifactBlobUpload({ uploadId }, nodeId).catch(() => {});
      }
      throw err;
    }
  }

  public abortArtifactBlobUpload(
    req: AbortArtifactBlobUploadInputDto,
    nodeId?: string,
  ): Promise<AbortArtifactBlobUploadResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.abortArtifactBlobUpload(
        { uploadId: req.uploadId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve({ aborted: Boolean(res?.aborted) });
        },
      );
    });
  }

  /**
   * 优先命中本机磁盘 CAS 缓存；未命中时流式调用 `PullArtifactBlob`、校验 SHA-256 一致并落盘缓存。
   */
  public async pullArtifactBlob(
    req: PullArtifactBlobInputDto,
    cache?: ArtifactDiskCache,
    nodeId?: string,
  ): Promise<PullArtifactBlobResultDto> {
    const sha = req.blobSha256.trim().toLowerCase();
    const startOffset = Math.max(0, Math.floor(req.offset ?? 0));

    if (!req.bypassCache && startOffset === 0 && cache) {
      const cached = cache.get(sha);
      if (cached) {
        return {
          blobSha256: sha,
          bytes: cached,
          totalBytes: cached.byteLength,
          fromCache: true,
        };
      }
    }

    const conn = this.pool.require('ArtifactService', nodeId);
    const releaseInFlight =
      typeof this.pool.trackInFlight === 'function' ? this.pool.trackInFlight(conn) : () => {};
    const chunkBytes = Math.max(
      16 * 1024,
      Math.min(1024 * 1024, Math.floor(req.chunkBytes ?? ARTIFACT_PULL_CHUNK_BYTES)),
    );

    let bytes: Uint8Array;
    let totalBytes: number;
    try {
      const pulled = await new Promise<{
        bytes: Uint8Array;
        totalBytes: number;
      }>((resolve, reject) => {
        const stream = conn.artifact.pullArtifactBlob(
          {
            blobSha256: sha,
            offset: String(startOffset),
            chunkBytes,
          },
          conn.buildMetadata(),
          conn.buildCallOptions(ARTIFACT_PULL_TIMEOUT_MS),
        );

        const parts: Buffer[] = [];
        let declaredTotal = 0;

        stream.on('data', (frame: PullArtifactBlobResponse__Output) => {
          const frameTotal = normalizeProtoUint64(frame.totalBytes, 0);
          if (frameTotal > 0) declaredTotal = frameTotal;
          if (frame.chunk && frame.chunk.length > 0) {
            parts.push(Buffer.isBuffer(frame.chunk) ? frame.chunk : Buffer.from(frame.chunk));
          }
        });

        stream.on('error', (err: grpc.ServiceError) => {
          reject(formatGrpcError(err));
        });

        stream.on('end', () => {
          const combined = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
          resolve({
            bytes: new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength),
            totalBytes: declaredTotal || combined.byteLength,
          });
        });
      });
      bytes = pulled.bytes;
      totalBytes = pulled.totalBytes;
    } finally {
      releaseInFlight();
    }

    if (startOffset === 0) {
      const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actualSha !== sha) {
        throw new Error(
          `ARTIFACT_BLOB_CHECKSUM_MISMATCH: pulled blob checksum mismatch (expected ${sha}, got ${actualSha})`,
        );
      }
      if (cache) {
        try {
          cache.put(sha, bytes);
        } catch {
          // 缓存落盘异常不影响本次内存直返
        }
      }
    }

    return {
      blobSha256: sha,
      bytes,
      totalBytes: totalBytes || bytes.byteLength,
      fromCache: false,
    };
  }

  public createArtifact(
    req: CreateArtifactInputDto,
    nodeId?: string,
  ): Promise<CreateArtifactResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.createArtifact(
        {
          projectId: req.projectId?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          title: req.title,
          typeName: req.typeName.trim(),
          note: req.note ?? '',
          files: (req.files ?? []).map(toProtoFileInput),
          linkedMountId: req.linkedMountId?.trim() ?? '',
          linkedRelativePath: req.linkedRelativePath?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeCreateArtifactResult(res));
        },
      );
    });
  }

  public updateArtifact(
    req: UpdateArtifactInputDto,
    nodeId?: string,
  ): Promise<UpdateArtifactResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.updateArtifact(
        {
          artifactId: req.artifactId.trim(),
          baseVersion: String(req.baseVersion),
          sessionId: req.sessionId?.trim() ?? '',
          title: req.title ?? '',
          note: req.note ?? '',
          replaceAllFiles: Boolean(req.replaceAllFiles),
          files: (req.files ?? []).map(toProtoFileInput),
          edits: (req.edits ?? []).map((e) => ({
            path: e.path,
            oldText: e.oldText,
            newText: e.newText,
            replaceAll: Boolean(e.replaceAll),
          })),
          deletePaths: req.deletePaths ? [...req.deletePaths] : [],
          linkedExpectedSha256: req.linkedExpectedSha256?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeUpdateArtifactResult(res));
        },
      );
    });
  }

  public restoreArtifactVersion(
    req: RestoreArtifactVersionInputDto,
    nodeId?: string,
  ): Promise<RestoreArtifactVersionResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.restoreArtifactVersion(
        {
          artifactId: req.artifactId.trim(),
          targetVersion: String(req.targetVersion),
          baseVersion: String(req.baseVersion),
          sessionId: req.sessionId?.trim() ?? '',
          note: req.note ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeRestoreArtifactVersionResult(res));
        },
      );
    });
  }

  public renameArtifact(
    req: RenameArtifactInputDto,
    nodeId?: string,
  ): Promise<ArtifactSummaryDto | null> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.renameArtifact(
        { artifactId: req.artifactId.trim(), title: req.title },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(res?.artifact ? normalizeArtifactSummary(res.artifact) : null);
        },
      );
    });
  }

  public deleteArtifact(
    req: DeleteArtifactInputDto,
    nodeId?: string,
  ): Promise<ArtifactSummaryDto | null> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.deleteArtifact(
        { artifactId: req.artifactId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(res?.artifact ? normalizeArtifactSummary(res.artifact) : null);
        },
      );
    });
  }

  public restoreDeletedArtifact(
    req: RestoreDeletedArtifactInputDto,
    nodeId?: string,
  ): Promise<ArtifactSummaryDto | null> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.restoreDeletedArtifact(
        { artifactId: req.artifactId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(res?.artifact ? normalizeArtifactSummary(res.artifact) : null);
        },
      );
    });
  }

  public eraseArtifact(
    req: EraseArtifactInputDto,
    nodeId?: string,
  ): Promise<EraseArtifactResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.eraseArtifact(
        { artifactId: req.artifactId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeEraseArtifactResult(res));
        },
      );
    });
  }

  public purgeExpiredArtifacts(
    req?: PurgeExpiredArtifactsInputDto,
    nodeId?: string,
  ): Promise<PurgeExpiredArtifactsResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.purgeExpiredArtifacts(
        { retentionMs: String(req?.retentionMs ?? 0) },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizePurgeExpiredArtifactsResult(res));
        },
      );
    });
  }

  public markArtifactSeen(
    req: MarkArtifactSeenInputDto,
    nodeId?: string,
  ): Promise<MarkArtifactSeenResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.markArtifactSeen(
        {
          artifactId: req.artifactId.trim(),
          version: String(req.version),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeMarkArtifactSeenResult(res));
        },
      );
    });
  }

  public listCommentThreads(
    req?: ListCommentThreadsInputDto,
    nodeId?: string,
  ): Promise<ListCommentThreadsResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.listCommentThreads(
        {
          targetKind: toProtoCommentTargetKind(req?.targetKind) as ProtoCommentTargetKind,
          targetId: req?.targetId?.trim() ?? '',
          creatorSessionId: req?.creatorSessionId?.trim() ?? '',
          includeResolved: Boolean(req?.includeResolved),
          onlyUnsent: Boolean(req?.onlyUnsent),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeListCommentThreadsResult(res));
        },
      );
    });
  }

  public createCommentThread(
    req: CreateCommentThreadInputDto,
    nodeId?: string,
  ): Promise<CommentThreadDto | null> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.createCommentThread(
        {
          targetKind: toProtoCommentTargetKind(req.targetKind) as ProtoCommentTargetKind,
          targetId: req.targetId.trim(),
          creatorSessionId: req.creatorSessionId?.trim() ?? '',
          anchor: toProtoCommentAnchor(req.anchor),
          body: req.body,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(res?.thread ? normalizeCommentThread(res.thread) : null);
        },
      );
    });
  }

  public replyCommentThread(
    req: ReplyCommentThreadInputDto,
    nodeId?: string,
  ): Promise<ReplyCommentThreadResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.replyCommentThread(
        {
          threadId: req.threadId.trim(),
          authorKind: toProtoCommentAuthorKind(req.authorKind ?? 'USER') as ProtoCommentAuthorKind,
          authorSessionId: req.authorSessionId?.trim() ?? '',
          body: req.body,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeReplyCommentThreadResult(res));
        },
      );
    });
  }

  public setCommentThreadResolved(
    req: SetCommentThreadResolvedInputDto,
    nodeId?: string,
  ): Promise<CommentThreadDto | null> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.setCommentThreadResolved(
        {
          threadId: req.threadId.trim(),
          resolved: Boolean(req.resolved),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(res?.thread ? normalizeCommentThread(res.thread) : null);
        },
      );
    });
  }

  public deleteCommentThread(
    req: DeleteCommentThreadInputDto,
    nodeId?: string,
  ): Promise<DeleteCommentThreadResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.deleteCommentThread(
        { threadId: req.threadId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve({ deleted: Boolean(res?.deleted) });
        },
      );
    });
  }

  public deleteUnsentComment(
    req: DeleteUnsentCommentInputDto,
    nodeId?: string,
  ): Promise<DeleteUnsentCommentResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.deleteUnsentComment(
        { commentId: req.commentId.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeDeleteUnsentCommentResult(res));
        },
      );
    });
  }

  public markCommentsSent(
    req: MarkCommentsSentInputDto,
    nodeId?: string,
  ): Promise<MarkCommentsSentResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.markCommentsSent(
        {
          threadIds: [...req.threadIds],
          sessionId: req.sessionId.trim(),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeMarkCommentsSentResult(res));
        },
      );
    });
  }

  public listArtifactTypes(
    req?: ListArtifactTypesInputDto,
    nodeId?: string,
  ): Promise<ListArtifactTypesResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.listArtifactTypes(
        { workspaceRoot: req?.workspaceRoot?.trim() ?? '' },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeListArtifactTypesResult(res));
        },
      );
    });
  }

  public getArtifactTypeGuidance(
    req: GetArtifactTypeGuidanceInputDto,
    nodeId?: string,
  ): Promise<GetArtifactTypeGuidanceResultDto> {
    const conn = this.pool.require('ArtifactService', nodeId);
    return new Promise((resolve, reject) => {
      conn.artifact.getArtifactTypeGuidance(
        {
          typeName: req.typeName.trim(),
          referenceName: req.referenceName?.trim() ?? '',
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(ARTIFACT_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) return reject(formatGrpcError(err));
          resolve(normalizeGetArtifactTypeGuidanceResult(res));
        },
      );
    });
  }
}

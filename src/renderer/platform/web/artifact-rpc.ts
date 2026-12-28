/**
 * `[Renderer]` 纯 Web 适配器的 `verdor.core.v1.ArtifactService` Connect-Web RPC、分块传输与实时流封装模块（`design/0071`）。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部网络传输封装（`@internal`），严格落实：
 * - 上传分片大小强制上限 `256 KiB`（{@link ARTIFACT_WEB_UPLOAD_CHUNK_BYTES}），单分片超时 `60_000ms`；
 * - Base64 编码使用 `32 KiB` 分块循环（{@link encodeBytesToBase64Chunked}），杜绝参数展开溢出；
 * - 拉取内容块优先走浏览器 WebCrypto `crypto.subtle.digest('SHA-256', ...)` 核验完整性，
 *   并在无 `crypto.subtle` 的非安全上下文回退纯 JS SHA-256，校验失败拒绝落缓存；
 * - 所有响应经共享归一化辅助处理 `protojson` 字符串化 `uint64`/`int64` 与缺省 `0` 值。
 */

import { encodeEnvelope, transformSplitEnvelope } from '@connectrpc/connect/protocol';
import { endStreamFlag } from '@connectrpc/connect/protocol-connect';
import {
  ARTIFACT_PULL_CHUNK_BYTES,
  ARTIFACT_UPLOAD_TIMEOUT_MS,
  ARTIFACT_WEB_UPLOAD_CHUNK_BYTES,
  bytesToHexLower,
  computeSha256Hex,
  decodeBase64ToBytes,
  encodeBytesToBase64Chunked,
  normalizeArtifactEventFrame,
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
  type ArtifactEventFrameDto,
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
  type WatchArtifactEventsInputDto,
} from '@shared/types/artifact';
import {
  buildConnectBaseHeaders,
  invokeConnectUnary,
  resolveEndpointFetcher,
  type ConnectEndpointConfig,
} from './rpc';
import { parseConnectEndStreamError } from './streams';

// ==============================
// 内部常量与内存分块缓存（@internal）
// ==============================

const ARTIFACT_SERVICE = 'verdor.core.v1.ArtifactService';
const MAX_CONNECT_FRAME_BYTES = 64 * 1024 * 1024;
const DEFAULT_WEB_BLOB_CACHE_MAX_BYTES = 64 * 1024 * 1024;

/**
 * 纯 Web 运行时的内容寻址内存 LRU 缓存（默认上限 64 MiB）。
 *
 * @internal
 */
export class WebArtifactBlobCache {
  private readonly entries = new Map<string, Uint8Array>();
  private totalBytes = 0;

  constructor(private readonly maxBytes = DEFAULT_WEB_BLOB_CACHE_MAX_BYTES) {}

  get(sha256: string): Uint8Array | null {
    const key = sha256.trim().toLowerCase();
    const hit = this.entries.get(key);
    if (!hit) return null;
    // LRU 提升至末尾
    this.entries.delete(key);
    this.entries.set(key, hit);
    return new Uint8Array(hit);
  }

  put(sha256: string, bytes: Uint8Array): void {
    const key = sha256.trim().toLowerCase();
    if (!key || bytes.byteLength > this.maxBytes) return;
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.byteLength;
      this.entries.delete(key);
    }
    const copy = new Uint8Array(bytes);
    this.entries.set(key, copy);
    this.totalBytes += copy.byteLength;
    this.evictIfNeeded();
  }

  clear(): { clearedEntries: number; reclaimedBytes: number } {
    const clearedEntries = this.entries.size;
    const reclaimedBytes = this.totalBytes;
    this.entries.clear();
    this.totalBytes = 0;
    return { clearedEntries, reclaimedBytes };
  }

  getStats(): { entryCount: number; totalBytes: number; maxBytes: number } {
    return {
      entryCount: this.entries.size,
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
    };
  }

  private evictIfNeeded(): void {
    while (this.totalBytes > this.maxBytes && this.entries.size > 0) {
      const oldest = this.entries.entries().next();
      if (oldest.done) break;
      const [key, val] = oldest.value;
      this.entries.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - val.byteLength);
    }
  }
}

// ==============================
// 私有校验与序列化辅助
// ==============================

/**
 * 优先使用浏览器 WebCrypto `crypto.subtle.digest('SHA-256', ...)` 计算摘要，
 * 仅在非安全上下文或测试环境缺失 `crypto.subtle` 时回退纯 JS 实现。
 */
export async function digestSha256HexWeb(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const view =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : bytes.slice().buffer;
    const digest = await subtle.digest('SHA-256', view);
    return bytesToHexLower(new Uint8Array(digest));
  }
  return computeSha256Hex(bytes);
}

function serializeFileInputToProtoJson(input: ArtifactFileInputDto): Record<string, unknown> {
  let inlineContentB64: string | undefined;
  if (input.inlineContent !== undefined) {
    const rawBytes =
      typeof input.inlineContent === 'string'
        ? new TextEncoder().encode(input.inlineContent)
        : input.inlineContent;
    inlineContentB64 = encodeBytesToBase64Chunked(rawBytes);
  }
  return {
    path: input.path,
    ...(inlineContentB64 !== undefined ? { inlineContent: inlineContentB64 } : {}),
    ...(input.blobSha256 ? { blobSha256: input.blobSha256 } : {}),
    ...(input.sourceMountId ? { sourceMountId: input.sourceMountId } : {}),
    ...(input.sourceRelativePath ? { sourceRelativePath: input.sourceRelativePath } : {}),
    ...(input.mimeType ? { mimeType: input.mimeType } : {}),
  };
}

function serializeCommentAnchorToProtoJson(
  anchor?: Partial<CommentAnchorDto>,
): Record<string, unknown> {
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

async function openConnectServerStream(
  url: string,
  payload: Record<string, unknown>,
  endpoint: ConnectEndpointConfig,
  signal: AbortSignal,
): Promise<Response> {
  const fetcher = resolveEndpointFetcher(endpoint, url);
  const bodyJson = JSON.stringify(payload);
  const headers = buildConnectBaseHeaders(endpoint);
  const envelope = encodeEnvelope(0, new TextEncoder().encode(bodyJson));

  let response = await fetcher(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/connect+json' },
    body: new Uint8Array(envelope),
    signal,
  });

  if ((response.status === 415 || response.status === 400) && !signal.aborted) {
    await response.body?.cancel().catch(() => undefined);
    response = await fetcher(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: bodyJson,
      signal,
    });
  }
  return response;
}

async function* iterateConnectJsonStreamFrames(
  response: Response,
  signal: AbortSignal,
  fallbackErrorMessage: string,
): AsyncGenerator<Record<string, unknown>> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const cancelReader = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancelReader, { once: true });

  const decoder = new TextDecoder();
  const contentType = response.headers.get('Content-Type');

  try {
    if (signal.aborted) return;
    let first = await reader.read();
    while (!first.done && first.value.length === 0) {
      first = await reader.read();
    }
    if (first.done || signal.aborted) return;
    const firstChunk = first.value;

    const isFramed =
      contentType?.toLowerCase().includes('application/connect+json') || firstChunk[0]! <= 3;

    if (isFramed) {
      async function* framedChunks(): AsyncGenerator<Uint8Array> {
        yield firstChunk;
        while (!signal.aborted) {
          const next = await reader.read();
          if (next.done) break;
          yield next.value;
        }
      }
      const envelopes = transformSplitEnvelope(MAX_CONNECT_FRAME_BYTES)(framedChunks());
      for await (const env of envelopes) {
        if (signal.aborted) break;
        if ((env.flags & endStreamFlag) !== 0) {
          const endErr = parseConnectEndStreamError(
            decoder.decode(env.data),
            fallbackErrorMessage,
          );
          if (endErr) throw endErr;
          return;
        }
        if (env.flags !== 0) continue;
        const text = decoder.decode(env.data).trim();
        if (!text) continue;
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          yield parsed as Record<string, unknown>;
        }
      }
      return;
    }

    let buffer = decoder.decode(firstChunk, { stream: true });
    const parseBufferLines = (): Record<string, unknown>[] => {
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      const out: Record<string, unknown>[] = [];
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          out.push(parsed as Record<string, unknown>);
        }
      }
      return out;
    };

    for (const item of parseBufferLines()) {
      yield item;
    }
    while (!signal.aborted) {
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      for (const item of parseBufferLines()) {
        yield item;
      }
    }
    buffer += decoder.decode();
    const tail = buffer.trim();
    if (tail && !signal.aborted) {
      const parsed = JSON.parse(tail) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        yield parsed as Record<string, unknown>;
      }
    }
  } finally {
    signal.removeEventListener('abort', cancelReader);
  }
}

// ==============================
// 导出 Connect-Web 产物 RPC 封装（@internal）
// ==============================

/** 经 Connect-Web 分页查询产物列表（`design/0071`）。 @internal */
export async function listArtifactsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListArtifactsInputDto,
): Promise<ListArtifactsResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'ListArtifacts',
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
  );
  return normalizeListArtifactsResult(res);
}

/** 经 Connect-Web 获取单个产物详情及头版本文件列表。 @internal */
export async function getArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetArtifactInputDto,
): Promise<GetArtifactResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'GetArtifact',
    {
      artifactId: req.artifactId.trim(),
      includeDeleted: Boolean(req.includeDeleted),
    },
  );
  return normalizeGetArtifactResult(res);
}

/** 经 Connect-Web 分页查询产物历史版本列表。 @internal */
export async function listArtifactVersionsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListArtifactVersionsInputDto,
): Promise<ListArtifactVersionsResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'ListArtifactVersions',
    {
      artifactId: req.artifactId.trim(),
      pageSize: req.pageSize ?? 0,
      cursor: req.cursor?.trim() ?? '',
    },
  );
  return normalizeListArtifactVersionsResult(res);
}

/** 经 Connect-Web 获取指定产物历史版本元数据与文件索引。 @internal */
export async function getArtifactVersionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetArtifactVersionInputDto,
): Promise<GetArtifactVersionResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'GetArtifactVersion',
    {
      artifactId: req.artifactId.trim(),
      version: String(req.version ?? 0),
    },
  );
  return normalizeGetArtifactVersionResult(res);
}

/** 经 Connect-Web 获取产物两个版本间的差异条目。 @internal */
export async function getArtifactDiffViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetArtifactDiffInputDto,
): Promise<GetArtifactDiffResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'GetArtifactDiff',
    {
      artifactId: req.artifactId.trim(),
      fromVersion: String(req.fromVersion),
      toVersion: String(req.toVersion),
    },
  );
  return normalizeGetArtifactDiffResult(res);
}

/**
 * 纯 Web / 中继单分片上传（32 KiB 分块循环 Base64 编码 + 60s 超时预算）。
 */
export async function uploadArtifactBlobChunkViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UploadArtifactBlobChunkInputDto,
): Promise<UploadArtifactBlobChunkResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'UploadArtifactBlobChunk',
    {
      uploadId: req.uploadId?.trim() ?? '',
      offset: String(req.offset),
      chunk: encodeBytesToBase64Chunked(req.chunk),
      totalBytes: String(req.totalBytes),
      expectedSha256: req.expectedSha256?.trim().toLowerCase() ?? '',
      isFinal: Boolean(req.isFinal),
    },
    { timeoutMs: ARTIFACT_UPLOAD_TIMEOUT_MS },
  );
  return normalizeUploadArtifactBlobChunkResult(res);
}

/**
 * 端到端分片上传（Web / Hub 零知识中继强制 256 KiB 分片、60s 单片超时、中途异常自动中止清理）。
 */
export async function uploadArtifactBlobViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UploadArtifactBlobInputDto,
): Promise<UploadArtifactBlobResultDto> {
  const bytes = req.bytes instanceof Uint8Array ? req.bytes : new Uint8Array(req.bytes);
  const totalBytes = bytes.byteLength;
  const expectedSha256 =
    req.expectedSha256?.trim().toLowerCase() || (await digestSha256HexWeb(bytes));
  // Web / 中继模式严格限制最大 256 KiB 分片
  const chunkSize = Math.max(
    16 * 1024,
    Math.min(
      ARTIFACT_WEB_UPLOAD_CHUNK_BYTES,
      Math.floor(req.chunkBytes ?? ARTIFACT_WEB_UPLOAD_CHUNK_BYTES),
    ),
  );

  let uploadId = '';
  try {
    if (totalBytes === 0) {
      const res = await uploadArtifactBlobChunkViaConnect(endpoint, {
        uploadId: '',
        offset: 0,
        chunk: new Uint8Array(0),
        totalBytes: 0,
        expectedSha256,
        isFinal: true,
      });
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
      const res = await uploadArtifactBlobChunkViaConnect(endpoint, {
        uploadId,
        offset,
        chunk: slice,
        totalBytes,
        expectedSha256: isFinal ? expectedSha256 : '',
        isFinal,
      });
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
      await abortArtifactBlobUploadViaConnect(endpoint, { uploadId }).catch(() => undefined);
    }
    throw err;
  }
}

/** 经 Connect-Web 中止未完成的产物 Blob 分片上传会话。 @internal */
export async function abortArtifactBlobUploadViaConnect(
  endpoint: ConnectEndpointConfig,
  req: AbortArtifactBlobUploadInputDto,
): Promise<AbortArtifactBlobUploadResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, { aborted?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'AbortArtifactBlobUpload',
    { uploadId: req.uploadId.trim() },
  );
  return { aborted: Boolean(res?.aborted) };
}

/**
 * 优先命中浏览器内存分块缓存；未命中时流式调用 `PullArtifactBlob` 并通过 WebCrypto 校验完整性。
 */
export async function pullArtifactBlobViaConnect(
  endpoint: ConnectEndpointConfig,
  req: PullArtifactBlobInputDto,
  cache?: WebArtifactBlobCache,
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

  if (!endpoint.baseUrl) {
    throw new Error('当前客户端尚未连接到远端设备服务');
  }

  const chunkBytes = Math.max(
    16 * 1024,
    Math.min(
      ARTIFACT_PULL_CHUNK_BYTES,
      Math.floor(req.chunkBytes ?? ARTIFACT_PULL_CHUNK_BYTES),
    ),
  );
  const url = `${endpoint.baseUrl}/${ARTIFACT_SERVICE}/PullArtifactBlob`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ARTIFACT_UPLOAD_TIMEOUT_MS);

  try {
    const response = await openConnectServerStream(
      url,
      {
        blobSha256: sha,
        offset: String(startOffset),
        chunkBytes,
      },
      endpoint,
      controller.signal,
    );

    if (!response.ok) {
      const rawErr = await response.text().catch(() => '');
      throw new Error(rawErr || `拉取产物内容失败（HTTP ${response.status}）`);
    }

    const parts: Uint8Array[] = [];
    let totalReceived = 0;
    let declaredTotal = 0;

    for await (const frame of iterateConnectJsonStreamFrames(
      response,
      controller.signal,
      'PullArtifactBlob failed',
    )) {
      const frameTotal = normalizeProtoUint64(frame.totalBytes ?? frame.total_bytes, 0);
      if (frameTotal > 0) declaredTotal = frameTotal;
      const chunkBytesDecoded = decodeBase64ToBytes(frame.chunk);
      if (chunkBytesDecoded.byteLength > 0) {
        parts.push(chunkBytesDecoded);
        totalReceived += chunkBytesDecoded.byteLength;
      }
    }

    const combined = new Uint8Array(totalReceived);
    let cursor = 0;
    for (const part of parts) {
      combined.set(part, cursor);
      cursor += part.byteLength;
    }

    if (startOffset === 0) {
      const actualSha = await digestSha256HexWeb(combined);
      if (actualSha !== sha) {
        throw new Error(
          `ARTIFACT_BLOB_CHECKSUM_MISMATCH: expected ${sha}, got ${actualSha}`,
        );
      }
      cache?.put(sha, combined);
    }

    return {
      blobSha256: sha,
      bytes: combined,
      totalBytes: declaredTotal || combined.byteLength,
      fromCache: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 经 Connect-Web 创建新产物及其首个版本。 @internal */
export async function createArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateArtifactInputDto,
): Promise<CreateArtifactResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'CreateArtifact',
    {
      projectId: req.projectId?.trim() ?? '',
      sessionId: req.sessionId?.trim() ?? '',
      title: req.title,
      typeName: req.typeName.trim(),
      note: req.note ?? '',
      files: (req.files ?? []).map(serializeFileInputToProtoJson),
      linkedMountId: req.linkedMountId?.trim() ?? '',
      linkedRelativePath: req.linkedRelativePath?.trim() ?? '',
    },
  );
  return normalizeCreateArtifactResult(res);
}

/** 经 Connect-Web 乐观锁更新产物内容与文件集合。 @internal */
export async function updateArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateArtifactInputDto,
): Promise<UpdateArtifactResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'UpdateArtifact',
    {
      artifactId: req.artifactId.trim(),
      baseVersion: String(req.baseVersion),
      sessionId: req.sessionId?.trim() ?? '',
      title: req.title ?? '',
      note: req.note ?? '',
      replaceAllFiles: Boolean(req.replaceAllFiles),
      files: (req.files ?? []).map(serializeFileInputToProtoJson),
      edits: (req.edits ?? []).map((e) => ({
        path: e.path,
        oldText: e.oldText,
        newText: e.newText,
        replaceAll: Boolean(e.replaceAll),
      })),
      deletePaths: req.deletePaths ? [...req.deletePaths] : [],
      linkedExpectedSha256: req.linkedExpectedSha256?.trim() ?? '',
    },
  );
  return normalizeUpdateArtifactResult(res);
}

/** 经 Connect-Web 将产物恢复到指定历史版本。 @internal */
export async function restoreArtifactVersionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RestoreArtifactVersionInputDto,
): Promise<RestoreArtifactVersionResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'RestoreArtifactVersion',
    {
      artifactId: req.artifactId.trim(),
      targetVersion: String(req.targetVersion),
      baseVersion: String(req.baseVersion),
      sessionId: req.sessionId?.trim() ?? '',
      note: req.note ?? '',
    },
  );
  return normalizeRestoreArtifactVersionResult(res);
}

/** 经 Connect-Web 重命名产物标题。 @internal */
export async function renameArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RenameArtifactInputDto,
): Promise<ArtifactSummaryDto | null> {
  const res = await invokeConnectUnary<Record<string, unknown>, { artifact?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'RenameArtifact',
    { artifactId: req.artifactId.trim(), title: req.title },
  );
  return res?.artifact ? normalizeArtifactSummary(res.artifact) : null;
}

/** 经 Connect-Web 软删除产物（移入回收站）。 @internal */
export async function deleteArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteArtifactInputDto,
): Promise<ArtifactSummaryDto | null> {
  const res = await invokeConnectUnary<Record<string, unknown>, { artifact?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'DeleteArtifact',
    { artifactId: req.artifactId.trim() },
  );
  return res?.artifact ? normalizeArtifactSummary(res.artifact) : null;
}

/** 经 Connect-Web 从回收站恢复已软删除产物。 @internal */
export async function restoreDeletedArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RestoreDeletedArtifactInputDto,
): Promise<ArtifactSummaryDto | null> {
  const res = await invokeConnectUnary<Record<string, unknown>, { artifact?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'RestoreDeletedArtifact',
    { artifactId: req.artifactId.trim() },
  );
  return res?.artifact ? normalizeArtifactSummary(res.artifact) : null;
}

/** 经 Connect-Web 永久物理抹除产物及其无引用 Blob。 @internal */
export async function eraseArtifactViaConnect(
  endpoint: ConnectEndpointConfig,
  req: EraseArtifactInputDto,
): Promise<EraseArtifactResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'EraseArtifact',
    { artifactId: req.artifactId.trim() },
  );
  return normalizeEraseArtifactResult(res);
}

/** 经 Connect-Web 批量清理超过保留期的软删产物。 @internal */
export async function purgeExpiredArtifactsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: PurgeExpiredArtifactsInputDto,
): Promise<PurgeExpiredArtifactsResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'PurgeExpiredArtifacts',
    { retentionMs: String(req?.retentionMs ?? 0) },
  );
  return normalizePurgeExpiredArtifactsResult(res);
}

/** 经 Connect-Web 推进产物已读版本号水位。 @internal */
export async function markArtifactSeenViaConnect(
  endpoint: ConnectEndpointConfig,
  req: MarkArtifactSeenInputDto,
): Promise<MarkArtifactSeenResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'MarkArtifactSeen',
    {
      artifactId: req.artifactId.trim(),
      version: String(req.version),
    },
  );
  return normalizeMarkArtifactSeenResult(res);
}

/** 经 Connect-Web 查询产物或工作区文件的统一评论线程列表。 @internal */
export async function listCommentThreadsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListCommentThreadsInputDto,
): Promise<ListCommentThreadsResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'ListCommentThreads',
    {
      targetKind: toProtoCommentTargetKind(req?.targetKind),
      targetId: req?.targetId?.trim() ?? '',
      creatorSessionId: req?.creatorSessionId?.trim() ?? '',
      includeResolved: Boolean(req?.includeResolved),
      onlyUnsent: Boolean(req?.onlyUnsent),
    },
  );
  return normalizeListCommentThreadsResult(res);
}

/** 经 Connect-Web 创建带定位锚点的统一评论线程。 @internal */
export async function createCommentThreadViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CreateCommentThreadInputDto,
): Promise<CommentThreadDto | null> {
  const res = await invokeConnectUnary<Record<string, unknown>, { thread?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'CreateCommentThread',
    {
      targetKind: toProtoCommentTargetKind(req.targetKind),
      targetId: req.targetId.trim(),
      creatorSessionId: req.creatorSessionId?.trim() ?? '',
      anchor: serializeCommentAnchorToProtoJson(req.anchor),
      body: req.body,
    },
  );
  return res?.thread ? normalizeCommentThread(res.thread) : null;
}

/** 经 Connect-Web 向指定评论线程追加回复条目。 @internal */
export async function replyCommentThreadViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReplyCommentThreadInputDto,
): Promise<ReplyCommentThreadResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'ReplyCommentThread',
    {
      threadId: req.threadId.trim(),
      authorKind: toProtoCommentAuthorKind(req.authorKind ?? 'USER'),
      authorSessionId: req.authorSessionId?.trim() ?? '',
      body: req.body,
    },
  );
  return normalizeReplyCommentThreadResult(res);
}

/** 经 Connect-Web 切换评论线程的已解决/未解决状态。 @internal */
export async function setCommentThreadResolvedViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SetCommentThreadResolvedInputDto,
): Promise<CommentThreadDto | null> {
  const res = await invokeConnectUnary<Record<string, unknown>, { thread?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'SetCommentThreadResolved',
    {
      threadId: req.threadId.trim(),
      resolved: Boolean(req.resolved),
    },
  );
  return res?.thread ? normalizeCommentThread(res.thread) : null;
}

/** 经 Connect-Web 删除整条评论线程。 @internal */
export async function deleteCommentThreadViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteCommentThreadInputDto,
): Promise<DeleteCommentThreadResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, { deleted?: unknown }>(
    endpoint,
    ARTIFACT_SERVICE,
    'DeleteCommentThread',
    { threadId: req.threadId.trim() },
  );
  return { deleted: Boolean(res?.deleted) };
}

/** 经 Connect-Web 删除单条尚未发送的评论草稿条目。 @internal */
export async function deleteUnsentCommentViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DeleteUnsentCommentInputDto,
): Promise<DeleteUnsentCommentResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'DeleteUnsentComment',
    { commentId: req.commentId.trim() },
  );
  return normalizeDeleteUnsentCommentResult(res);
}

/** 经 Connect-Web 批量标记评论线程已提交至会话。 @internal */
export async function markCommentsSentViaConnect(
  endpoint: ConnectEndpointConfig,
  req: MarkCommentsSentInputDto,
): Promise<MarkCommentsSentResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'MarkCommentsSent',
    {
      threadIds: [...req.threadIds],
      sessionId: req.sessionId.trim(),
    },
  );
  return normalizeMarkCommentsSentResult(res);
}

/** 经 Connect-Web 查询节点支持的产物类型描述符列表。 @internal */
export async function listArtifactTypesViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListArtifactTypesInputDto,
): Promise<ListArtifactTypesResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'ListArtifactTypes',
    { workspaceRoot: req?.workspaceRoot?.trim() ?? '' },
  );
  return normalizeListArtifactTypesResult(res);
}

/** 经 Connect-Web 读取指定产物类型的创作指南与参考文档。 @internal */
export async function getArtifactTypeGuidanceViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetArtifactTypeGuidanceInputDto,
): Promise<GetArtifactTypeGuidanceResultDto> {
  const res = await invokeConnectUnary<Record<string, unknown>, unknown>(
    endpoint,
    ARTIFACT_SERVICE,
    'GetArtifactTypeGuidance',
    {
      typeName: req.typeName.trim(),
      referenceName: req.referenceName?.trim() ?? '',
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
    },
  );
  return normalizeGetArtifactTypeGuidanceResult(res);
}

/**
 * 消费 `ArtifactService/WatchArtifactEvents` Connect-Web 服务端实时事件流。
 *
 * @returns `'unimplemented'`（旧版服务端）| `'reconnect'`（可退避重连）| `'stopped'`（主动取消）
 */
export async function consumeArtifactEventsStream(
  req: WatchArtifactEventsInputDto | undefined,
  endpoint: ConnectEndpointConfig,
  signal: AbortSignal,
  onFrame: (frame: ArtifactEventFrameDto) => void,
  nodeId?: string,
): Promise<'unimplemented' | 'reconnect' | 'stopped'> {
  if (!endpoint.baseUrl || signal.aborted) return 'stopped';
  const effectiveNodeId = nodeId?.trim() || endpoint.nodeId?.trim() || undefined;
  const url = `${endpoint.baseUrl}/${ARTIFACT_SERVICE}/WatchArtifactEvents`;

  try {
    const response = await openConnectServerStream(
      url,
      {
        projectId: req?.projectId?.trim() ?? '',
        sessionId: req?.sessionId?.trim() ?? '',
        artifactId: req?.artifactId?.trim() ?? '',
      },
      endpoint,
      signal,
    );

    if (response.status === 404 || response.status === 501) {
      await response.body?.cancel().catch(() => undefined);
      return 'unimplemented';
    }
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      if (errText.toLowerCase().includes('unimplemented')) {
        return 'unimplemented';
      }
      return signal.aborted ? 'stopped' : 'reconnect';
    }

    for await (const raw of iterateConnectJsonStreamFrames(
      response,
      signal,
      'WatchArtifactEvents failed',
    )) {
      if (signal.aborted) return 'stopped';
      const normalized = normalizeArtifactEventFrame(raw);
      onFrame(effectiveNodeId ? { ...normalized, nodeId: effectiveNodeId } : normalized);
    }
    return signal.aborted ? 'stopped' : 'reconnect';
  } catch (err) {
    if (signal.aborted) return 'stopped';
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('unimplemented')) {
      return 'unimplemented';
    }
    return 'reconnect';
  }
}

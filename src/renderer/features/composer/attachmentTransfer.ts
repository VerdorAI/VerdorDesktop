/**
 * `[Renderer]` 外部图片/文档附件提交前分流编码、体积预算守卫与浏览器元素圈选快照转换模块（对应 `design/0019`、`design/0061`、`design/0086`）。
 */

import type { TurnAttachmentInput } from '@shared/types/index';
import { tryNormalizeWorkspaceRelativePath, type ComposerQuote } from '@/stores/workspace.store';
import type { ExternalAttachmentItem } from './ComposerAttachments';
import { tComposer } from './composerI18n';

/** 将浏览器圈选标注自带的局部元素裁切图（Data URL）转为标准多模态图像附件载荷（仅当模型支持图像输入时附加）。 */
export function buildBrowserAnnotationAttachments(
  quotes: readonly ComposerQuote[],
  supportsMultimodalImage: boolean,
): TurnAttachmentInput[] {
  if (!supportsMultimodalImage) return [];
  const out: TurnAttachmentInput[] = [];
  for (const quote of quotes) {
    if (quote.kind !== 'browser_annotation' || !quote.elementSnapshotDataUrl) continue;
    const prefix = 'data:image/png;base64,';
    if (!quote.elementSnapshotDataUrl.startsWith(prefix)) continue;
    const b64 = quote.elementSnapshotDataUrl.slice(prefix.length);
    try {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (bytes.byteLength === 0 || bytes.byteLength > 256 * 1024) continue;
      out.push({
        name: `browser-element-${quote.annotationId}.png`,
        mimeType: 'image/png',
        kind: 'ATTACHMENT_KIND_IMAGE',
        data: bytes,
        sizeBytes: bytes.byteLength,
        thumbnailData: bytes,
      });
    } catch {
      // Data URL 解码失败时静默降级为纯文本元素标注。
    }
  }
  return out;
}

// ==============================
// 导出附件分流限额与判定辅助
// ==============================

/** 单张内联多模态图片体积上限（10 MiB，与守护进程硬门禁对齐）。 */
export const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
/** 远程/Web 轻量内联文档单文件上限（4 MiB，避免膨胀消息载荷）。 */
export const MAX_INLINE_DOC_BYTES = 4 * 1024 * 1024;
/** 单轮全部内联附件总上限（20 MiB）。 */
export const MAX_TOTAL_INLINE_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** 持久化图片缩略图最长边像素与目标体积上限。 */
const THUMBNAIL_MAX_EDGE_PX = 320;
const THUMBNAIL_MAX_BYTES = 192 * 1024;

const ARCHIVE_EXT_RE = /\.(zip|tar|gz|tgz|bz2|xz|7z|rar|zst|dmg|iso|pkg)$/i;
const ARCHIVE_MIME_RE = /(zip|x-tar|gzip|7z-compressed|vnd\.rar|x-bzip2|x-xz|x-apple-diskimage|x-iso9660)/i;
const INLINE_DOC_EXT_RE = /\.(pdf|txt|md|markdown|json|jsonl|csv|tsv|yaml|yml|xml|log|html|htm|toml|ini|sql|svg)$/i;

/**
 * 判断文件是否为压缩包或磁盘镜像（此类文件严禁内联上传字节，仅支持本地路径链接引用）。
 */
export function isArchiveAttachment(name: string, mimeType = ''): boolean {
  return ARCHIVE_EXT_RE.test(name.trim()) || ARCHIVE_MIME_RE.test(mimeType.trim());
}

/**
 * 判断非图片文件是否属于远程/Web 场景允许受控内联暂存的轻量文档类型。
 */
export function isLightInlineDocument(name: string, mimeType = ''): boolean {
  const mime = mimeType.trim().toLowerCase();
  if (mime.startsWith('text/') || mime === 'application/pdf' || mime === 'application/json') {
    return true;
  }
  return INLINE_DOC_EXT_RE.test(name.trim());
}

/**
 * 附件发送前分流准备入参。
 */
export interface PrepareExternalAttachmentsOptions {
  /** 输入栏上方托盘中的外部附件列表。 */
  readonly externalFiles: readonly ExternalAttachmentItem[];
  /** 当前工作区根目录绝对路径（用于识别工作区内已挂载文件并自动归一化为 `mentions`）。 */
  readonly workspaceRoot: string;
  /** 当前所选 Provider 是否声明支持多模态图像输入。 */
  readonly supportsMultimodalImage: boolean;
  /** 当前连接是否为本机守护进程（仅本机守护进程可直接访问客户端磁盘 `localPath`）。 */
  readonly isLocalDaemon: boolean;
}

/**
 * 附件发送前分流准备结果。
 */
export interface PreparedExternalAttachments {
  /** 命中工作区内已挂载文件而归一化产出的 `@mention` 相对路径列表（零拷贝）。 */
  readonly mentions: string[];
  /** 需要随 `SubmitTurnCommand.attachments` 发送至后端的结构化附件载荷列表。 */
  readonly attachments: TurnAttachmentInput[];
  /** 非阻断性降级提示（如不支持多模态图片的引擎已改用本地文件路径引用）。 */
  readonly warnings: string[];
  /** 若存在超出能力或不可达限制的附件，返回面向用户的中文阻断说明。 */
  readonly error?: string;
}

/**
 * 按「载体类别 × 运行环境（本地 Electron vs 远程/Web SPA）」执行外部附件分流与字节编码。
 *
 * @remarks
 * - **工作区内已挂载普通文件**：自动归一化并入 `mentions`，零拷贝不占用消息字节预算；
 * - **多模态图片**：编码为 `ATTACHMENT_KIND_IMAGE` 并生成轻量缩略图；当 Provider 不支持多模态时，
 *   有本机路径且连接本机守护进程则降级为 `ATTACHMENT_KIND_FILE_LINK`，纯内存截图则诚实阻断；
 * - **压缩包 / 大体积 / 本地外部文件**：本机连接一律走 `ATTACHMENT_KIND_FILE_LINK`（绝不上传字节）；
 *   远程/Web 无法读取本机路径时，压缩包与超大文件诚实阻断，仅轻量文档（<= 4 MiB）走 `ATTACHMENT_KIND_INLINE_FILE`。
 */
export async function prepareExternalAttachmentsForSubmit({
  externalFiles,
  workspaceRoot,
  supportsMultimodalImage,
  isLocalDaemon,
}: PrepareExternalAttachmentsOptions): Promise<PreparedExternalAttachments> {
  const mentions: string[] = [];
  const attachments: TurnAttachmentInput[] = [];
  const warnings: string[] = [];
  let totalInlineBytes = 0;

  for (const att of externalFiles) {
    const file = att.file;
    const localPath = (att.localPath || '').trim();
    const mimeType = (file?.type || '').trim() || inferMimeFromName(att.name, att.kind);
    const sizeBytes = file?.size ?? 0;

    // 1. 工作区内已挂载的非图片文件：直接归一化并入 mentions（零拷贝）。
    if (att.kind === 'file' && localPath && workspaceRoot) {
      const rel = tryNormalizeWorkspaceRelativePath(workspaceRoot, localPath);
      if (rel) {
        mentions.push(rel);
        continue;
      }
    }

    // 2. 多模态图片分流。
    if (att.kind === 'image') {
      if (!supportsMultimodalImage) {
        if (isLocalDaemon && localPath) {
          attachments.push({
            name: att.name,
            mimeType,
            kind: 'ATTACHMENT_KIND_FILE_LINK',
            localPath,
            sizeBytes,
          });
          warnings.push(tComposer('attachmentTransfer.downgradeImageToPath', { name: att.name }));
          continue;
        }
        return {
          mentions,
          attachments,
          warnings,
          error: tComposer('attachmentTransfer.imageNotSupported', { name: att.name }),
        };
      }

      if (!file) {
        if (isLocalDaemon && localPath) {
          attachments.push({
            name: att.name,
            mimeType,
            kind: 'ATTACHMENT_KIND_FILE_LINK',
            localPath,
            sizeBytes,
          });
          continue;
        }
        return {
          mentions,
          attachments,
          warnings,
          error: tComposer('attachmentTransfer.imageUnreadable', { name: att.name }),
        };
      }

      if (file.size > MAX_INLINE_IMAGE_BYTES) {
        return {
          mentions,
          attachments,
          warnings,
          error: tComposer('attachmentTransfer.imageTooLarge', {
            name: att.name,
            maxMb: MAX_INLINE_IMAGE_BYTES / (1024 * 1024),
          }),
        };
      }

      const bytes = await readFileBytes(file);
      totalInlineBytes += bytes.byteLength;
      if (totalInlineBytes > MAX_TOTAL_INLINE_ATTACHMENT_BYTES) {
        return {
          mentions,
          attachments,
          warnings,
          error: tComposer('attachmentTransfer.imagesTotalTooLarge', {
            maxMb: MAX_TOTAL_INLINE_ATTACHMENT_BYTES / (1024 * 1024),
          }),
        };
      }

      const thumbnailData = await buildImageThumbnailBytes(file, bytes);
      attachments.push({
        name: att.name,
        mimeType: mimeType || 'image/png',
        kind: 'ATTACHMENT_KIND_IMAGE',
        data: bytes,
        ...(isLocalDaemon && localPath ? { localPath } : {}),
        sizeBytes: bytes.byteLength,
        ...(thumbnailData ? { thumbnailData } : {}),
      });
      continue;
    }

    // 3. 压缩包、大体积或常规外部文件分流。
    if (isLocalDaemon && localPath) {
      attachments.push({
        name: att.name,
        mimeType: mimeType || 'application/octet-stream',
        kind: 'ATTACHMENT_KIND_FILE_LINK',
        localPath,
        sizeBytes,
      });
      continue;
    }

    // 远程节点或纯 Web 浏览器场景：无法把客户端磁盘路径直接传给远端守护进程。
    if (isArchiveAttachment(att.name, mimeType)) {
      return {
        mentions,
        attachments,
        warnings,
        error: tComposer('attachmentTransfer.archiveRemoteUnsupported', { name: att.name }),
      };
    }

    if (!file) {
      return {
        mentions,
        attachments,
        warnings,
        error: tComposer('attachmentTransfer.remoteFileUnreadable', { name: att.name }),
      };
    }

    if (!isLightInlineDocument(att.name, mimeType) || file.size > MAX_INLINE_DOC_BYTES) {
      return {
        mentions,
        attachments,
        warnings,
        error: tComposer('attachmentTransfer.remoteFileUnsupported', {
          name: att.name,
          maxMb: MAX_INLINE_DOC_BYTES / (1024 * 1024),
        }),
      };
    }

    const bytes = await readFileBytes(file);
    totalInlineBytes += bytes.byteLength;
    if (totalInlineBytes > MAX_TOTAL_INLINE_ATTACHMENT_BYTES) {
      return {
        mentions,
        attachments,
        warnings,
        error: tComposer('attachmentTransfer.attachmentsTotalTooLarge', {
          maxMb: MAX_TOTAL_INLINE_ATTACHMENT_BYTES / (1024 * 1024),
        }),
      };
    }

    attachments.push({
      name: att.name,
      mimeType: mimeType || 'application/octet-stream',
      kind: 'ATTACHMENT_KIND_INLINE_FILE',
      data: bytes,
      sizeBytes: bytes.byteLength,
    });
  }

  return { mentions, attachments, warnings };
}

// ==============================
// 私有字节读取与缩略图压缩辅助
// ==============================

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error(tComposer('attachmentTransfer.readContentFailed')));
      }
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error(tComposer('attachmentTransfer.readContentFailed')));
    reader.readAsArrayBuffer(file);
  });
}

async function buildImageThumbnailBytes(
  file: File,
  rawBytes: Uint8Array,
): Promise<Uint8Array | undefined> {
  if (rawBytes.byteLength <= THUMBNAIL_MAX_BYTES) {
    return rawBytes;
  }
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return undefined;
  }
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, THUMBNAIL_MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height, 1));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/webp', 0.78),
      );
      if (!blob || blob.size > THUMBNAIL_MAX_BYTES) return undefined;
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
}

function inferMimeFromName(name: string, kind: 'image' | 'file'): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt') || lower.endsWith('.log')) return 'text/plain';
  return kind === 'image' ? 'image/png' : 'application/octet-stream';
}

/**
 * `[Renderer]` 工作区缓存键、路径规范化、错误分类、审阅批注格式化与 Git Porcelain 拆分纯辅助模块（`design/0009`、`design/0010`、`design/0016`、`incidents/0017`）。
 */

import type { DirectoryEntry__Output, MentionCandidate__Output } from '@shared/types/index';
import type { PendingReviewComment } from '../workspace.store';

/** 单次分页读取工作区文件的默认字节步长（256 KiB）。 */
export const FILE_PAGE_BYTES = 256 * 1024;
/** 工作区文件预览内存缓存（`filePreviewCache`）LRU 条目上限（40 条，`incidents/0017`）。 */
export const FILE_PREVIEW_LIMIT = 40;
/** 右侧文件预览内存缓存条目的空闲主动卸载超时（5 分钟）。 */
export const FILE_PREVIEW_IDLE_TTL_MS = 5 * 60 * 1000;
/** 外部临时只读文件标签与预览缓存使用的虚拟隔离根键名（绝不传入 Workspace RPC）。 */
export const EXTERNAL_WORKSPACE_ROOT = '__verdor_external__';

const VIRTUAL_PROJECT_PROJECTION_ROOT_RE = /(?:^|[\\/])\.verdor[\\/]daemon[\\/]p[\\/][a-f0-9]+$/i;

/**
 * 判断路径是否为不可直接作为 Workspace RPC 目标的虚拟项目投影根目录（`.../.verdor/daemon/p/<project_hash>`）。
 *
 * @remarks
 * 虚拟项目根目录本身不带 `<mount_alias>`，Daemon 路径翻译器会对其返回 `INVALID_ARGUMENT`；
 * 带 `<mount_alias>` 的子路径（如 `.../p/<hash>/<alias>`）不受拦截。
 */
export function isVirtualProjectProjectionRoot(rawPath: string | null | undefined): boolean {
  const trimmed = (rawPath || '').trim().replace(/[\\/]+$/, '');
  if (!trimmed) return false;
  return VIRTUAL_PROJECT_PROJECTION_ROOT_RE.test(trimmed);
}

/**
 * 清洗供 Workspace RPC（Git / 文件树 / `@mention` / 目录监听）使用的工作区根路径。
 * 若入参为空或指向虚拟项目投影根目录（`p/<hash>`），统一归一化为空串 `''`。
 */
export function sanitizeWorkspaceRpcRoot(rawPath: string | null | undefined): string {
  const trimmed = (rawPath || '').trim();
  if (!trimmed || trimmed === EXTERNAL_WORKSPACE_ROOT || isVirtualProjectProjectionRoot(trimmed)) {
    return '';
  }
  return trimmed;
}

/** 判断错误对象是否对应 gRPC `UNIMPLEMENTED (12)` 或旧版 Connect-Web 裸 HTTP 404/501。 */
export function isUnimplemented(error: unknown): boolean {
  const errObj = error as { code?: unknown; grpcCode?: unknown } | null;
  const code = errObj?.code ?? errObj?.grpcCode;
  if (code === 12 || code === 'UNIMPLEMENTED' || code === 'unimplemented') {
    return true;
  }
  const text = error instanceof Error ? error.message : String(error ?? '');
  if (/\bunimplemented\b|^(?:Error: )?12(?:\b|:)|\[gRPC UNIMPLEMENTED\]|\bHTTP\s*501\b/i.test(text)) {
    return true;
  }
  // Connect-Web 旧版服务对未知 RPC 可能返回裸 HTTP 404（排除明确的 Connect not_found 业务错误）
  if (/\bHTTP\s*404\b/i.test(text) && !/"code"\s*:\s*"not_found"|\bnot_found\b/i.test(text)) {
    return true;
  }
  return false;
}

/** 判断错误对象是否表示文件或目标不存在（gRPC `NOT_FOUND (5)` / `ENOENT`，排除 `UNIMPLEMENTED`）。 */
export function isNotFoundError(error: unknown): boolean {
  if (isUnimplemented(error)) return false;
  const errObj = error as { code?: unknown; grpcCode?: unknown; errorReason?: unknown } | null;
  const code = errObj?.code ?? errObj?.grpcCode;
  if (
    code === 5 ||
    code === 'NOT_FOUND' ||
    code === 'not_found' ||
    code === 'ENOENT' ||
    errObj?.errorReason === 'NOT_FOUND'
  ) {
    return true;
  }
  const text = error instanceof Error ? error.message : String(error ?? '');
  return /\bnot[_ ]?found\b|\[gRPC NOT_FOUND\]|\bENOENT\b|no such file(?: or directory)?|file does not exist|未找到|不存在|^(?:Error: )?5(?:\b|:)/i.test(text);
}

/** 构造 `${root}::${path}` 形式的工作区条目缓存键。 */
export function workspaceCacheKey(root: string, path: string): string {
  return `${root}::${path}`;
}

/** 构造外部临时只读文件专用的隔离预览缓存键。 */
export function externalFileCacheKey(path: string): string {
  return workspaceCacheKey(EXTERNAL_WORKSPACE_ROOT, path);
}

/** 构造区分暂存区/工作区的单文件 Diff 缓存键。 */
export function fileDiffKey(root: string, path: string, staged: boolean): string {
  return workspaceCacheKey(root, `${staged ? 'staged' : 'unstaged'}::${path}`);
}

/** 将绝对或相对文件路径剥离 `root` 前缀，归一化为工作区相对 POSIX 路径。 */
export function workspaceRelativePath(root: string, path: string): string {
  const normPath = path.replace(/\\/g, '/').replace(/^\/([a-zA-Z]:\/)/, '$1');
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (normRoot) {
    const prefix = `${normRoot}/`;
    const caseInsensitive = /^(?:[a-zA-Z]:\/|\/\/)/.test(prefix);
    const matches = caseInsensitive
      ? normPath.toLowerCase().startsWith(prefix.toLowerCase())
      : normPath.startsWith(prefix);
    if (matches) {
      return normPath.slice(prefix.length);
    }
  }
  return normPath.startsWith('./') ? normPath.slice(2) : normPath;
}

/** 返回 POSIX 相对路径的父目录部分；顶层路径返回空串 `''`。 */
export function parentDirectory(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

/** 从扁平 `@mention` 候选列表推导出指定子目录下的直接子项列表（用于回退目录浏览）。 */
export function mentionDirectoryEntries(
  root: string, dir: string, candidates: readonly MentionCandidate__Output[],
): DirectoryEntry__Output[] {
  const entries = new Map<string, DirectoryEntry__Output>();
  const prefix = dir ? `${dir}/` : '';
  for (const candidate of candidates) {
    const path = workspaceRelativePath(root, candidate.path).replace(/\/$/, '');
    if (!path.startsWith(prefix) || path.startsWith('/') || path.split('/').includes('..')) continue;
    const [name, ...rest] = path.slice(prefix.length).split('/');
    if (!name) continue;
    const isDir = rest.length > 0 || /^(?:directory|dir|folder)$/i.test(candidate.kind);
    if (entries.get(name)?.isDir) continue;
    entries.set(name, {
      path: prefix + name, name, isDir, sizeBytes: '0', modTimeUnixMs: '0',
      isIgnored: false, gitStatus: '',
    });
  }
  return [...entries.values()];
}

/**
 * 规范化审阅消息与路径拼接场景下的分隔符：统一转为 POSIX `/`，折叠多余斜杠并剔除前导 `./`（BUG 0176）。
 */
export function normalizeReviewPath(rawPath: string): string {
  const trimmed = (rawPath || '').trim();
  if (!trimmed) return '';
  let normalized = trimmed.replace(/\\/g, '/');
  if (normalized.startsWith('//')) {
    normalized = `//${normalized.slice(2).replace(/\/{2,}/g, '/')}`;
  } else {
    normalized = normalized.replace(/\/{2,}/g, '/');
  }
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  if (normalized.length > 1 && !/^[A-Za-z]:\/$/.test(normalized)) {
    normalized = normalized.replace(/\/+$/, '');
  }
  return normalized;
}

/**
 * 规范拼接工作区根路径与相对路径，确保绝不产生 Windows `\` 与 POSIX `/` 混用（BUG 0176）。
 */
export function joinWorkspacePathNormalized(
  workspaceRoot: string | undefined,
  filePath: string,
): string {
  const normFile = normalizeReviewPath(filePath);
  if (!normFile) return normalizeReviewPath(workspaceRoot ?? '');
  if (normFile.startsWith('/') || /^[A-Za-z]:\//.test(normFile)) {
    return normFile;
  }
  const normRoot = normalizeReviewPath(workspaceRoot ?? '');
  if (!normRoot) return normFile;
  return normRoot === '/' || /^[A-Za-z]:\/$/.test(normRoot)
    ? `${normRoot}${normFile}`
    : `${normRoot}/${normFile}`;
}

const ARTIFACT_ID_REF_RE = /^(?:[A-Za-z0-9._-]+:)?art_[0-9A-HJKMNP-TV-Z]{6,}$/i;

/**
 * 判断单条审阅批注是否归属于产物（Artifact）对象，用于排除工作区 `mentions[]` 污染与路由跳转分流。
 */
export function isArtifactReviewComment(item: PendingReviewComment): boolean {
  const kind = String(item.targetKind ?? '').trim().toLowerCase();
  if (kind === 'artifact') return true;
  if (typeof item.artifactId === 'string' && item.artifactId.trim().length > 0) return true;
  const targetId = (item.targetId ?? '').trim();
  if (targetId && ARTIFACT_ID_REF_RE.test(targetId)) return true;
  const filePath = (item.filePath ?? '').trim();
  if (filePath && ARTIFACT_ID_REF_RE.test(filePath)) return true;
  return false;
}

/** 将待提交的代码行级、文档段落级或产物级审阅批注列表格式化为发给智能体的自然语言提示词。 */
export function formatPendingReviewForComposer(comments: readonly PendingReviewComment[]): string {
  if (!comments.length) return '';
  const hasNonLine = comments.some(
    (item) => item.anchorKind === 'paragraph' || isArtifactReviewComment(item),
  );
  const header = hasNonLine ? '请处理以下审阅意见：' : '请处理以下代码审阅意见：';
  return [
    header,
    ...comments.map((item) => {
      const displayPath = normalizeReviewPath(item.filePath);
      const body = item.comment.trim().replace(/\n/g, '\n  ');
      const isArtifact = isArtifactReviewComment(item);
      const artifactId = (item.artifactId || (isArtifact ? item.targetId : '') || '').trim();
      const threadId = (item.threadId ?? '').trim();
      const metaTags: string[] = [];
      if (artifactId) {
        const version = Math.max(1, Math.floor(item.artifactVersion ?? 1));
        metaTags.push(`[artifact_id: ${artifactId} v${version}]`);
      }
      if (threadId) {
        metaTags.push(`[thread_id: ${threadId}]`);
      }
      const metaLine = metaTags.length > 0 ? `  ${metaTags.join(' ')}` : '';

      if (item.anchorKind === 'paragraph') {
        const startBlock = Math.max(1, Math.floor(item.startBlock ?? 1));
        const endBlock = Math.max(startBlock, Math.floor(item.endBlock ?? startBlock));
        const blockLabel =
          startBlock === endBlock
            ? `§${startBlock}（第 ${startBlock} 段）`
            : `§${startBlock}–§${endBlock}（第 ${startBlock}–${endBlock} 段）`;
        const lineHint =
          item.startLine > 0
            ? item.startLine === item.endLine || !(item.endLine > 0)
              ? ` · 约 L${item.startLine}`
              : ` · 约 L${item.startLine}–L${item.endLine}`
            : '';
        const quote = item.quoteText?.trim().replace(/\s+/g, ' ');
        const lines = [`- ${displayPath}:${blockLabel}${lineHint}`];
        if (quote) {
          lines.push(`  原文：「${quote}」`);
        }
        if (metaLine) {
          lines.push(metaLine);
        }
        lines.push(`  ${body}`);
        return lines.join('\n');
      }
      if (isArtifact && !(item.startLine > 0)) {
        const quote = item.quoteText?.trim().replace(/\s+/g, ' ');
        const lines = [`- ${displayPath || artifactId}`];
        if (quote) {
          lines.push(`  原文：「${quote}」`);
        }
        if (metaLine) {
          lines.push(metaLine);
        }
        lines.push(`  ${body}`);
        return lines.join('\n');
      }
      const lineRange =
        item.startLine === item.endLine
          ? `L${item.startLine}`
          : `L${item.startLine}–L${item.endLine}`;
      const side = item.side === 'deletions' ? '（旧版）' : '';
      const lines = [`- ${displayPath}:${lineRange}${side}`];
      if (metaLine) {
        lines.push(metaLine);
      }
      lines.push(`  ${body}`);
      return lines.join('\n');
    }),
  ].join('\n');
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']);

/** 为未截断的受支持图片或 SVG 字节内容创建浏览器预览用 `blob:` ObjectURL。 */
export function createPreviewUrl(mime: string, data: Uint8Array, text: string, truncated: boolean): string | undefined {
  if (truncated || typeof URL.createObjectURL !== 'function') return;
  if (mime === 'image/svg+xml' && text) return URL.createObjectURL(new Blob([text], { type: mime }));
  if (data.length && IMAGE_TYPES.has(mime)) {
    return URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }));
  }
}

/** 判断 Git Porcelain 状态码是否属于合并冲突态（`C`/`U`/`DD`/`AU`/`UD`/`UA`/`DU`/`AA`/`UU`）。 */
export const isGitConflict = (status: string): boolean => /^(?:C|U|DD|AU|UD|UA|DU|AA|UU)$/.test(status);

interface GitChange {
  path: string;
  oldPath: string;
  staged: boolean;
  status: string;
  additions?: number;
  deletions?: number;
  hasStats?: boolean;
  isBinary?: boolean;
  stagedAdditions?: number;
  stagedDeletions?: number;
  hasStagedStats?: boolean;
  stagedIsBinary?: boolean;
}

/**
 * 将 Daemon 返回的 Git 变更列表归一化为去重的统一 `HEAD ↔ Worktree` 单条目视图（`staged: false`）。
 *
 * @remarks
 * 新版 Daemon 直接通过隔离虚拟索引返回统一 `HEAD ↔ Worktree` 净差异（含未暂存跨目录重命名 `R`）；
 * 连接旧版 Daemon 返回双字符 Porcelain XY（如 `MM`、`M.`、`AM`）时，同样在此归一为单条记录并合并可用统计，
 * 避免界面再次拆分为「已暂存 / 未暂存」双行。
 */
export function splitGitChanges(changes: readonly GitChange[] = []): GitChange[] {
  const byPath = new Map<string, GitChange>();
  for (const change of changes ?? []) {
    const rawStatus = change.status ?? '';
    let normalized: GitChange;
    if (isGitConflict(rawStatus)) {
      normalized = { ...change, status: rawStatus, staged: false };
    } else if (/^[.MADRCT]{2}$/.test(rawStatus) && rawStatus !== '..') {
      const [index, working] = rawStatus;
      const hasBothSides = index !== '.' && working !== '.';
      const unifiedStatus = working === 'D' ? 'D' : index !== '.' ? index : working;
      let additions = change.additions;
      let deletions = change.deletions;
      let hasStats = change.hasStats;
      let isBinary = change.isBinary;
      if (hasBothSides) {
        const hasWorking = Boolean(change.hasStats);
        const hasStaged = Boolean(change.hasStagedStats);
        if (hasWorking && hasStaged) {
          isBinary = Boolean(change.isBinary || change.stagedIsBinary);
          additions = isBinary ? 0 : (change.additions ?? 0) + (change.stagedAdditions ?? 0);
          deletions = isBinary ? 0 : (change.deletions ?? 0) + (change.stagedDeletions ?? 0);
          hasStats = true;
        } else if (hasStaged) {
          additions = change.stagedAdditions;
          deletions = change.stagedDeletions;
          isBinary = change.stagedIsBinary;
          hasStats = true;
        }
      } else if (index !== '.' && change.hasStagedStats) {
        additions = change.stagedAdditions;
        deletions = change.stagedDeletions;
        isBinary = change.stagedIsBinary;
        hasStats = true;
      }
      normalized = {
        ...change,
        staged: false,
        status: unifiedStatus,
        additions,
        deletions,
        hasStats,
        isBinary,
      };
    } else {
      normalized = { ...change, status: rawStatus, staged: false };
    }

    const existing = byPath.get(normalized.path);
    if (!existing || isGitConflict(normalized.status)) {
      byPath.set(normalized.path, normalized);
    }
  }
  return [...byPath.values()];
}

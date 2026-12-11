import type { DirectoryEntry__Output, MentionCandidate__Output } from '@shared/types/index';
import type { PendingReviewComment } from '../workspace.store';

export const FILE_PAGE_BYTES = 256 * 1024;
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

export function isUnimplemented(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 12 || code === 'UNIMPLEMENTED' || code === 'unimplemented' ||
    /\bunimplemented\b|^(?:Error: )?12(?:\b|:)/i.test(String(error));
}

export function workspaceCacheKey(root: string, path: string): string {
  return `${root}::${path}`;
}

export function externalFileCacheKey(path: string): string {
  return workspaceCacheKey(EXTERNAL_WORKSPACE_ROOT, path);
}

export function fileDiffKey(root: string, path: string, staged: boolean): string {
  return workspaceCacheKey(root, `${staged ? 'staged' : 'unstaged'}::${path}`);
}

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

export function parentDirectory(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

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

export function formatPendingReviewForComposer(comments: readonly PendingReviewComment[]): string {
  if (!comments.length) return '';
  return ['请处理以下代码审阅意见：', ...comments.map((item) => {
    const lines = item.startLine === item.endLine
      ? `L${item.startLine}` : `L${item.startLine}–L${item.endLine}`;
    const side = item.side === 'deletions' ? '（旧版）' : '';
    return `- ${item.filePath}:${lines}${side}\n  ${item.comment.trim().replace(/\n/g, '\n  ')}`;
  })].join('\n');
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']);

export function createPreviewUrl(mime: string, data: Uint8Array, text: string, truncated: boolean): string | undefined {
  if (truncated || typeof URL.createObjectURL !== 'function') return;
  if (mime === 'image/svg+xml' && text) return URL.createObjectURL(new Blob([text], { type: mime }));
  if (data.length && IMAGE_TYPES.has(mime)) {
    return URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }));
  }
}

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

/** Porcelain v2 的 XY 分别描述索引区与工作区，两列都修改时都应可审阅，并分别保留对应侧行数统计。 */
export function splitGitChanges(changes: readonly GitChange[] = []): GitChange[] {
  return (changes ?? []).flatMap((change) => {
    const status = change.status ?? '';
    if (isGitConflict(status)) return [{ ...change, status, staged: false }];
    if (!/^[.MADRCT]{2}$/.test(status) || status === '..') return [{ ...change, status }];
    const [index, working] = status;
    const stagedItem: GitChange[] =
      index === '.'
        ? []
        : [
            {
              ...change,
              staged: true,
              status: index,
              additions: change.hasStagedStats ? change.stagedAdditions : change.additions,
              deletions: change.hasStagedStats ? change.stagedDeletions : change.deletions,
              hasStats: change.hasStagedStats ?? change.hasStats,
              isBinary: change.hasStagedStats ? change.stagedIsBinary : change.isBinary,
            },
          ];
    const workingItem: GitChange[] =
      working === '.'
        ? []
        : [
            {
              ...change,
              staged: false,
              status: working,
            },
          ];
    return [...stagedItem, ...workingItem];
  });
}

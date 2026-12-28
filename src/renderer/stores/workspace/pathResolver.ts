/**
 * `[Renderer]` 工作区与多挂载虚拟项目（`p/<hash>/<alias>`）相对/绝对路径解析模块（`design/0016`、`incidents/0001`）。
 *
 * @remarks
 * 将 AI 工具或时间线中引用的各类路径安全映射回真实已授权挂载根与合法相对 POSIX 路径，
 * 拦截虚拟投影根 `p/<hash>` 裸传与路径穿越，保障右侧文件预览与 Diff 跳转准确无越界。
 */

import type {
  ProjectMount__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { sanitizeWorkspaceRpcRoot } from './helpers';

// ==============================
// 导出工作区与虚拟项目路径解析契约
// ==============================

/**
 * 工作区相对路径解析成功结果（可直接安全送入 `ReadWorkspaceFile` / `FilePreviewSheet`）。
 */
export interface ResolvedWorkspacePathTarget {
  readonly kind: 'resolved';
  /** 归一化后的目标真实挂载根路径（绝非虚拟投影根目录 `p/<hash>`）。 */
  readonly workspaceRoot: string;
  /** 严格合法的工作区相对 POSIX 路径（无前导 `/`、无 `..`、无 `\`）。 */
  readonly relativePath: string;
  /** 命中的虚拟项目挂载 ID（传统单仓会话为空）。 */
  readonly mountId?: string;
  /** 命中的虚拟项目挂载别名。 */
  readonly mountAlias?: string;
  /** 目标是否落在与当前聚焦根不同的同项目其他已授权挂载中。 */
  readonly switchedMount: boolean;
  /** 显式指定了虚拟挂载，不能按裸相对路径回退搜索其他仓库。 */
  readonly explicitMount?: boolean;
}

/**
 * 工作区外或未授权路径解析拦截结果（前端前置拦阻，绝不透传给 `verdor:workspace:read-file`）。
 */
export interface OutsideWorkspacePathResult {
  readonly kind: 'outside_workspace';
  /** 原始输入路径。 */
  readonly rawPath: string;
  /** 尽力归一化后的路径（用于日志或提示，不发起工作区读取）。 */
  readonly normalizedPath: string;
  /** 拦截原因分类。 */
  readonly reason: 'outside_root' | 'escapes_root' | 'no_workspace' | 'invalid_path';
  /** 若该路径为可直接尝试外部只读预览的合法绝对或 `~/` 文件路径，保留规范外部目标路径。 */
  readonly externalPath?: string;
  /** 若该路径恰好命中项目库中已登记但尚未挂载的仓库，附带其 `repoId`。 */
  readonly matchedRegisteredRepoId?: string;
  /** 若命中未挂载已登记仓库，附带其展示名。 */
  readonly matchedRegisteredRepoName?: string;
  /** 若该路径恰好命中未挂载已登记仓库的根目录本身（目录而非仓内文件），置为 `true`。 */
  readonly matchedRegisteredRepoIsRoot?: boolean;
}

/**
 * 统一「仓内工作区 / 外部临时只读 / 不可读拦截」三级解析结果（`bugs/0026`）。
 */
export type WorkspaceOrExternalPathResolution =
  | (Omit<ResolvedWorkspacePathTarget, 'kind'> & { readonly kind: 'workspace' })
  | {
      readonly kind: 'external';
      readonly rawPath: string;
      readonly externalPath: string;
      readonly matchedRegisteredRepoId?: string;
      readonly matchedRegisteredRepoName?: string;
      readonly matchedRegisteredRepoIsRoot?: boolean;
    }
  | {
      readonly kind: 'outside_unreadable';
      readonly resolution: OutsideWorkspacePathResult;
    };

/**
 * {@link resolveWorkspacePathTarget} 返回的辨析联合类型结果。
 */
export type WorkspacePathResolution =
  | ResolvedWorkspacePathTarget
  | OutsideWorkspacePathResult;

/**
 * {@link resolveWorkspacePathTarget} 的上下文入参。
 */
export interface ResolveWorkspacePathParams {
  /** 待解析的原始路径（支持 `./`、`../`、相对路径、绝对路径与 `file://` URI）。 */
  readonly rawPath: string;
  /** 当前聚焦的工作区根路径（单仓根或当前活跃挂载的物理根）。 */
  readonly workspaceRoot?: string;
  /** 当前文档所在目录（相对 `workspaceRoot` 或其子绝对路径，用于解析相对链接）。 */
  readonly baseDir?: string;
  /** 当前虚拟项目会话的所有有效挂载列表（已过滤 `detached`）。 */
  readonly mounts?: readonly ProjectMount__Output[];
  /** 当前虚拟项目会话聚焦中的活跃挂载点。 */
  readonly activeMount?: ProjectMount__Output | null;
  /** 虚拟项目投影根目录候选列表（如 `project.projectionDir` / `session.effectiveCwd`）。 */
  readonly projectionDirs?: readonly string[];
  /** 项目库已登记仓库清单（用于未挂载路径命中时给出精准友好引导）。 */
  readonly registeredRepos?: readonly RegisteredRepo__Output[];
  /** 是否允许直接解析到工作区或挂载点根目录本身（`relativePath: ''`），适用于文件夹定位场景。 @defaultValue `false` */
  readonly allowRoot?: boolean;
}

// ==============================
// 私有词法归一化与前缀比对辅助
// ==============================

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:\//;
const FORBIDDEN_SCHEME_RE = /^(?:javascript|data|vbscript|blob|about|http|https|mailto|tel|ws|wss|ftp|sftp|ssh|verdor|streamdown):/i;
const GENERIC_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const VIRTUAL_PROJECTION_SUBPATH_RE = /(?:^|\/)\.verdor\/daemon\/p\/[a-f0-9]+\/(.+)$/i;

function isWindowsPath(p: string): boolean {
  return WINDOWS_DRIVE_RE.test(p) || p.startsWith('//');
}

/** 判断路径是否以宿主家目录波浪号（`~` 或 `~/`）开头。 */
export function isTildePath(p: string): boolean {
  return p === '~' || p.startsWith('~/');
}

/** 判断归一化路径是否为可作为外部文件读取目标的非根绝对或 `~/` 路径。 */
export function isReadableExternalFilePath(p: string | null | undefined): p is string {
  if (!p) return false;
  if (p === '/' || p === '~' || /^[a-zA-Z]:\/$/.test(p)) return false;
  return p.startsWith('/') || WINDOWS_DRIVE_RE.test(p) || p.startsWith('~/');
}

/**
 * 词法归一化 `~` / `~/` 路径；若向上 `..` 越出家目录本身则返回 `null`。
 */
export function normalizeTildePath(raw: string): string | null {
  const replaced = raw.trim().replace(/\\/g, '/');
  if (replaced === '~') return '~';
  if (!replaced.startsWith('~/')) return null;
  const { segments, escapedLevels } = normalizeRelativeSegments([], replaced.slice(2));
  if (escapedLevels > 0) return null;
  return segments.length === 0 ? '~' : `~/${segments.join('/')}`;
}

/**
 * 提取外部文件绝对路径或 `~/` 路径的父级目录（兼容 POSIX 与 Windows 盘符）。
 */
export function dirnameExternalPath(filePath: string): string {
  const clean = filePath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!clean || clean === '/' || clean === '~') return clean;
  if (/^[a-zA-Z]:$/.test(clean)) return `${clean}/`;
  const lastSlash = clean.lastIndexOf('/');
  if (lastSlash < 0) return '';
  if (lastSlash === 0) return '/';
  const dir = clean.slice(0, lastSlash);
  return /^[a-zA-Z]:$/.test(dir) ? `${dir}/` : dir;
}

function normalizeRootForCompare(rawRoot: string | null | undefined): string | null {
  const safe = sanitizeWorkspaceRpcRoot(rawRoot);
  if (!safe) return null;
  const candidate =
    safe === '/' || /^[A-Za-z]:[\\/]*$/.test(safe)
      ? safe.replace(/\\/g, '/').replace(/\/+$/, '/')
      : safe.replace(/[\\/]+$/, '');
  return normalizePosixAbsolutePath(candidate);
}

function stripAbsoluteRootPrefix(normalizedAbs: string, normalizedRoot: string): string | null {
  const rootPrefix =
    normalizedRoot === '/' || /^[A-Za-z]:\/$/.test(normalizedRoot)
      ? normalizedRoot
      : `${normalizedRoot}/`;
  const caseInsensitive = isWindowsPath(rootPrefix) || isWindowsPath(normalizedAbs);
  const absCmp = caseInsensitive ? normalizedAbs.toLowerCase() : normalizedAbs;
  const rootCmp = caseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot;
  const prefixCmp = caseInsensitive ? rootPrefix.toLowerCase() : rootPrefix;
  if (absCmp === rootCmp) return '';
  if (!absCmp.startsWith(prefixCmp)) return null;
  return normalizedAbs.slice(rootPrefix.length);
}

function decodeAndCleanInputPath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes('\0')) return null;
  let trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  if (/^file:\/\//i.test(trimmed)) {
    // 仅允许本机 file:///、file://localhost/... 及 Windows 盘符 file://C:/...，严格拒绝远端主机 URI（如 file://host/share）
    const localhostMatch = /^file:\/\/localhost(\/.*)$/i.exec(trimmed);
    const localPosixMatch = /^file:\/\/(\/.*)$/i.exec(trimmed);
    const localWinMatch = /^file:\/\/([A-Za-z]:[\\/].*)$/i.exec(trimmed);
    if (localhostMatch) {
      trimmed = localhostMatch[1];
    } else if (localPosixMatch) {
      trimmed = localPosixMatch[1];
    } else if (localWinMatch) {
      trimmed = localWinMatch[1];
    } else {
      return null;
    }
  } else if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || FORBIDDEN_SCHEME_RE.test(trimmed)) {
    return null;
  }

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    // 保留原始非标准百分号路径，避免误伤含字面 `%` 的本地文件名
    decoded = trimmed;
  }
  if (!decoded || decoded.includes('\0')) return null;

  const normalized = decoded.replace(/\\/g, '/').replace(/^\/([a-zA-Z]:\/)/, '$1');
  if (normalized.startsWith('//') || FORBIDDEN_SCHEME_RE.test(normalized)) {
    return null;
  }
  if (GENERIC_SCHEME_RE.test(normalized) && !WINDOWS_DRIVE_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function normalizeBaseDirSegments(
  baseDir: string | undefined,
  normalizedRoot: string | null,
): string[] | null {
  if (!baseDir || !baseDir.trim()) return [];
  const cleanBase = baseDir.trim().replace(/\\/g, '/').replace(/^\/([a-zA-Z]:\/)/, '$1');
  if (cleanBase.includes('\0')) return null;

  if (cleanBase.startsWith('/') || WINDOWS_DRIVE_RE.test(cleanBase)) {
    if (!normalizedRoot) return null;
    const absBase = normalizePosixAbsolutePath(cleanBase);
    if (!absBase) return null;
    const rel = stripAbsoluteRootPrefix(absBase, normalizedRoot);
    if (rel === null) return null;
    return rel ? rel.split('/').filter(Boolean) : [];
  }

  const { segments, escapedLevels } = normalizeRelativeSegments([], cleanBase);
  if (escapedLevels > 0) return null;
  return segments;
}

function resolveMountPhysicalRoot(mount: ProjectMount__Output): string {
  return sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath);
}

function matchMountByAbsolutePath(
  normalizedAbs: string,
  mounts: readonly ProjectMount__Output[],
  allowRoot = false,
): { mount: ProjectMount__Output; workspaceRoot: string; relativePath: string } | null {
  // 按候选物理根长度倒序匹配，避免嵌套仓库路径误命中外层父目录
  const candidates: Array<{
    mount: ProjectMount__Output;
    rawRoot: string;
    normRoot: string;
  }> = [];

  for (const mount of mounts) {
    if (mount.status === 'detached') continue;
    const activeRaw = sanitizeWorkspaceRpcRoot(mount.activeTargetPath);
    const originRaw = sanitizeWorkspaceRpcRoot(mount.originRootPath);
    const seen = new Set<string>();
    for (const raw of [activeRaw, originRaw]) {
      if (!raw) continue;
      const norm = normalizeRootForCompare(raw);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      candidates.push({ mount, rawRoot: raw, normRoot: norm });
    }
  }

  candidates.sort((a, b) => b.normRoot.length - a.normRoot.length);

  for (const item of candidates) {
    const rel = stripAbsoluteRootPrefix(normalizedAbs, item.normRoot);
    if (rel === '' && allowRoot) {
      return {
        mount: item.mount,
        workspaceRoot: item.rawRoot,
        relativePath: '',
      };
    }
    if (rel !== null && rel.length > 0 && isValidWorkspaceRelativePath(rel)) {
      return {
        mount: item.mount,
        workspaceRoot: item.rawRoot,
        relativePath: rel,
      };
    }
  }
  return null;
}

function matchMountByAliasPath(
  aliasPrefixedPath: string,
  mounts: readonly ProjectMount__Output[],
  allowRoot = false,
): { mount: ProjectMount__Output; workspaceRoot: string; relativePath: string } | null {
  const cleaned = aliasPrefixedPath.replace(/^\/+/, '').replace(/\/+$/, '');
  for (const mount of mounts) {
    if (mount.status === 'detached') continue;
    const alias = (mount.mountAlias || '').trim();
    if (!alias) continue;
    if (cleaned === alias) {
      if (!allowRoot) continue;
      const targetRoot = resolveMountPhysicalRoot(mount);
      if (targetRoot) {
        return {
          mount,
          workspaceRoot: targetRoot,
          relativePath: '',
        };
      }
      continue;
    }
    if (!cleaned.startsWith(`${alias}/`)) continue;
    const rel = cleaned.slice(alias.length + 1);
    const normRel = normalizeRelativeSegments([], rel);
    if (normRel.escapedLevels > 0 || normRel.segments.length === 0) continue;
    const joined = normRel.segments.join('/');
    const targetRoot = resolveMountPhysicalRoot(mount);
    if (targetRoot && isValidWorkspaceRelativePath(joined)) {
      return {
        mount,
        workspaceRoot: targetRoot,
        relativePath: joined,
      };
    }
  }
  return null;
}

function matchRegisteredRepoByAbsolutePath(
  normalizedAbs: string | null,
  registeredRepos: readonly RegisteredRepo__Output[] | undefined,
): { repoId: string; displayName: string; isRoot: boolean } | null {
  if (!normalizedAbs || !registeredRepos?.length) return null;
  const candidates = registeredRepos
    .map((repo) => ({
      repo,
      normRoot: normalizeRootForCompare(repo.originRootPath),
    }))
    .filter((item): item is { repo: RegisteredRepo__Output; normRoot: string } => Boolean(item.normRoot))
    .sort((a, b) => b.normRoot.length - a.normRoot.length);

  for (const { repo, normRoot } of candidates) {
    const rel = stripAbsoluteRootPrefix(normalizedAbs, normRoot);
    if (rel !== null) {
      return {
        repoId: repo.repoId,
        displayName: repo.displayName || repo.repoId,
        isRoot: rel === '',
      };
    }
  }
  return null;
}

function isSameRoot(a: string, b: string): boolean {
  const normA = normalizeRootForCompare(a);
  const normB = normalizeRootForCompare(b);
  if (!normA || !normB) return a === b;
  if (isWindowsPath(normA) || isWindowsPath(normB)) {
    return normA.toLowerCase() === normB.toLowerCase();
  }
  return normA === normB;
}

// ==============================
// 导出纯词法归一化与统一路径解析函数
// ==============================

/**
 * 纯词法归一化绝对 POSIX 或 Windows 盘符路径；向上越过文件系统根时返回 `null`。
 */
export function normalizePosixAbsolutePath(input: string): string | null {
  const replaced = input.replace(/\\/g, '/').replace(/^\/([a-zA-Z]:\/)/, '$1');
  let prefix = '';
  let body = replaced;

  if (WINDOWS_DRIVE_RE.test(replaced)) {
    prefix = replaced.slice(0, 2);
    body = replaced.slice(2);
  } else if (replaced.startsWith('/')) {
    prefix = '/';
    body = replaced.slice(1);
  } else {
    return null;
  }

  const stack: string[] = [];
  for (const segment of body.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(segment);
  }

  return prefix === '/' ? `/${stack.join('/')}` : `${prefix}/${stack.join('/')}`;
}

/**
 * 结合基准目录分段逐段消解相对路径，返回规范分段与向上越出基准根的层数（`escapedLevels`）。
 */
export function normalizeRelativeSegments(
  baseSegments: readonly string[],
  relPath: string,
): { segments: string[]; escapedLevels: number } {
  const stack: string[] = [...baseSegments];
  let escapedLevels = 0;

  for (const segment of relPath.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (stack.length > 0) {
        stack.pop();
      } else {
        escapedLevels += 1;
      }
      continue;
    }
    stack.push(segment);
  }

  return { segments: stack, escapedLevels };
}

/**
 * 校验路径是否为可直接发送给 `VerdorDaemon` Workspace RPC 的合法相对路径。
 */
export function isValidWorkspaceRelativePath(rel: string): boolean {
  if (!rel || rel === '.' || rel.includes('\0') || rel.includes('\\')) return false;
  if (rel.startsWith('/') || rel.endsWith('/') || WINDOWS_DRIVE_RE.test(rel)) return false;
  const parts = rel.split('/');
  return parts.every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/**
 * 在单一工作区根内进行严格词法路径归一化（支持 `./`、仓内 `../`、`baseDir` 与落在该根内的绝对路径）。
 *
 * @returns 严格落在 `workspaceRoot` 内的规范相对 POSIX 路径；越界、绝对路径不匹配或非法时返回 `null`。
 */
export function tryNormalizeWorkspaceRelativePath(
  workspaceRoot: string | null | undefined,
  rawPath: string,
  baseDir?: string,
): string | null {
  const normalized = decodeAndCleanInputPath(rawPath);
  if (!normalized || isTildePath(normalized)) return null;

  const normalizedRoot = normalizeRootForCompare(workspaceRoot);

  if (normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    if (!normalizedRoot) return null;
    const normalizedAbs = normalizePosixAbsolutePath(normalized);
    if (!normalizedAbs) return null;
    const rel = stripAbsoluteRootPrefix(normalizedAbs, normalizedRoot);
    if (!rel || !isValidWorkspaceRelativePath(rel)) return null;
    return rel;
  }

  const baseSegments = normalizeBaseDirSegments(baseDir, normalizedRoot);
  if (baseSegments === null) return null;

  const { segments, escapedLevels } = normalizeRelativeSegments(baseSegments, normalized);
  if (escapedLevels > 0 || segments.length === 0) return null;
  const joined = segments.join('/');
  return isValidWorkspaceRelativePath(joined) ? joined : null;
}

/**
 * 统一解析工作区及虚拟文件夹系统（`p/<hash>/<mount_alias>` 与多挂载布局）下的文件链接路径。
 *
 * @remarks
 * - 支持同挂载仓内相对链接（`./`、`../`、结合 `baseDir`）；
 * - 支持虚拟项目投影路径（`p/<hash>/<alias>/...`）、跨挂载别名相对链接（`../<alias>/...`）
 *   以及命中同虚拟项目其他已授权挂载物理根的绝对/相对路径；
 * - 任何越界或未授权路径绝不放行给后端 RPC，统一返回 `outside_workspace` 供前端友好提示。
 */
export function resolveWorkspacePathTarget({
  rawPath,
  workspaceRoot,
  baseDir,
  mounts = [],
  activeMount = null,
  projectionDirs = [],
  registeredRepos,
  allowRoot = false,
}: ResolveWorkspacePathParams): WorkspacePathResolution {
  const trimmedRaw = (rawPath || '').trim();
  const normalized = decodeAndCleanInputPath(trimmedRaw);
  if (!normalized) {
    return {
      kind: 'outside_workspace',
      rawPath: trimmedRaw,
      normalizedPath: trimmedRaw,
      reason: 'invalid_path',
    };
  }

  const activeMounts = mounts.filter((m) => m.status !== 'detached');
  const currentSafeRoot = sanitizeWorkspaceRpcRoot(
    workspaceRoot || (activeMount ? resolveMountPhysicalRoot(activeMount) : ''),
  );
  const currentNormRoot = normalizeRootForCompare(currentSafeRoot);

  const resolveAbsoluteTarget = (
    normalizedAbs: string,
  ): WorkspacePathResolution => {
    // A1. 识别虚拟项目投影路径 `.../.verdor/daemon/p/<hash>/<alias>/...` 或 `<projectionDir>/<alias>/...`
    if (activeMounts.length > 0) {
      let aliasRelCandidate: string | null = null;
      for (const projDir of projectionDirs) {
        const normProj = normalizePosixAbsolutePath((projDir || '').trim().replace(/[\\/]+$/, ''));
        if (!normProj) continue;
        const stripped = stripAbsoluteRootPrefix(normalizedAbs, normProj);
        if (stripped) {
          aliasRelCandidate = stripped;
          break;
        }
      }
      if (!aliasRelCandidate) {
        const projMatch = VIRTUAL_PROJECTION_SUBPATH_RE.exec(normalizedAbs);
        if (projMatch?.[1]) {
          aliasRelCandidate = projMatch[1];
        }
      }
      if (aliasRelCandidate) {
        const matched = matchMountByAliasPath(aliasRelCandidate, activeMounts, allowRoot);
        if (matched) {
          return {
            kind: 'resolved',
            workspaceRoot: matched.workspaceRoot,
            relativePath: matched.relativePath,
            mountId: matched.mount.mountId,
            mountAlias: matched.mount.mountAlias,
            switchedMount:
              Boolean(activeMount && matched.mount.mountId !== activeMount.mountId) ||
              (Boolean(currentSafeRoot) && !isSameRoot(matched.workspaceRoot, currentSafeRoot)),
          };
        }
      }
    }

    // A2. 多挂载按最长物理根匹配，避免聚焦父仓库时打开嵌套仓库的错误 Diff。
    const matched = matchMountByAbsolutePath(normalizedAbs, activeMounts, allowRoot);
    if (matched) {
      return {
        kind: 'resolved',
        workspaceRoot: matched.workspaceRoot,
        relativePath: matched.relativePath,
        mountId: matched.mount.mountId,
        mountAlias: matched.mount.mountAlias,
        switchedMount:
          Boolean(activeMount && matched.mount.mountId !== activeMount.mountId) ||
          (Boolean(currentSafeRoot) && !isSameRoot(matched.workspaceRoot, currentSafeRoot)),
      };
    }

    // A3. 兼容未绑定项目的工作区。
    if (currentNormRoot) {
      const rel = stripAbsoluteRootPrefix(normalizedAbs, currentNormRoot);
      if ((rel === '' && allowRoot) || (rel && isValidWorkspaceRelativePath(rel))) {
        return {
          kind: 'resolved',
          workspaceRoot: currentSafeRoot,
          relativePath: rel,
          mountId: activeMount?.mountId,
          mountAlias: activeMount?.mountAlias,
          switchedMount: false,
        };
      }
    }

    // A4. 未落在任何已授权工作区或挂载内 -> 标注可外部只读读取的目标路径并反查项目库提示
    const matchedReg = matchRegisteredRepoByAbsolutePath(normalizedAbs, registeredRepos);
    return {
      kind: 'outside_workspace',
      rawPath: trimmedRaw,
      normalizedPath: normalizedAbs,
      reason: !currentNormRoot && activeMounts.length === 0 ? 'no_workspace' : 'outside_root',
      ...(isReadableExternalFilePath(normalizedAbs) ? { externalPath: normalizedAbs } : {}),
      matchedRegisteredRepoId: matchedReg?.repoId,
      matchedRegisteredRepoName: matchedReg?.displayName,
      matchedRegisteredRepoIsRoot: matchedReg?.isRoot,
    };
  };

  // 分支 A0：输入为宿主家目录波浪号路径（`~` / `~/...`），绝不误拼进工作区相对路径
  if (isTildePath(normalized)) {
    const normTilde = normalizeTildePath(normalized);
    if (!normTilde) {
      return {
        kind: 'outside_workspace',
        rawPath: trimmedRaw,
        normalizedPath: normalized,
        reason: 'invalid_path',
      };
    }
    return {
      kind: 'outside_workspace',
      rawPath: trimmedRaw,
      normalizedPath: normTilde,
      reason: !currentNormRoot && activeMounts.length === 0 ? 'no_workspace' : 'outside_root',
      ...(isReadableExternalFilePath(normTilde) ? { externalPath: normTilde } : {}),
    };
  }

  // 分支 A：输入为绝对路径（含 file:// 解码后的绝对路径）
  if (normalized.startsWith('/') || WINDOWS_DRIVE_RE.test(normalized)) {
    const normalizedAbs = normalizePosixAbsolutePath(normalized);
    if (!normalizedAbs) {
      return {
        kind: 'outside_workspace',
        rawPath: trimmedRaw,
        normalizedPath: normalized,
        reason: 'invalid_path',
      };
    }
    return resolveAbsoluteTarget(normalizedAbs);
  }

  // 分支 B0：若基准目录 baseDir 本身指向仓库外部绝对路径或 ~/ 路径（如外部 Markdown 文档精读），基于外部基准消解
  const cleanExternalBase = (baseDir || '').trim().replace(/\\/g, '/').replace(/^\/([a-zA-Z]:\/)/, '$1');
  if (
    cleanExternalBase &&
    (cleanExternalBase.startsWith('/') || WINDOWS_DRIVE_RE.test(cleanExternalBase) || isTildePath(cleanExternalBase))
  ) {
    const inCurrentRoot =
      currentNormRoot &&
      (cleanExternalBase.startsWith('/') || WINDOWS_DRIVE_RE.test(cleanExternalBase)) &&
      (() => {
        const absBase = normalizePosixAbsolutePath(cleanExternalBase);
        return absBase ? stripAbsoluteRootPrefix(absBase, currentNormRoot) !== null : false;
      })();

    if (!inCurrentRoot) {
      if (isTildePath(cleanExternalBase)) {
        const normBase = normalizeTildePath(cleanExternalBase);
        const combined = normBase ? normalizeTildePath(`${normBase.replace(/\/+$/, '')}/${normalized}`) : null;
        if (!combined) {
          return {
            kind: 'outside_workspace',
            rawPath: trimmedRaw,
            normalizedPath: normalized,
            reason: 'invalid_path',
          };
        }
        return {
          kind: 'outside_workspace',
          rawPath: trimmedRaw,
          normalizedPath: combined,
          reason: !currentNormRoot && activeMounts.length === 0 ? 'no_workspace' : 'outside_root',
          ...(isReadableExternalFilePath(combined) ? { externalPath: combined } : {}),
        };
      }
      const absBase = normalizePosixAbsolutePath(cleanExternalBase);
      const combinedAbs = absBase
        ? normalizePosixAbsolutePath(`${absBase.replace(/\/+$/, '')}/${normalized}`)
        : null;
      if (!combinedAbs) {
        return {
          kind: 'outside_workspace',
          rawPath: trimmedRaw,
          normalizedPath: normalized,
          reason: 'invalid_path',
        };
      }
      return resolveAbsoluteTarget(combinedAbs);
    }
  }

  // 分支 B：输入为相对路径（含 `./...`、`../...`、`<alias>/...` 或纯相对路径）
  if (!currentNormRoot && activeMounts.length === 0) {
    return {
      kind: 'outside_workspace',
      rawPath: trimmedRaw,
      normalizedPath: normalized,
      reason: 'no_workspace',
    };
  }

  const baseSegments = normalizeBaseDirSegments(baseDir, currentNormRoot);
  if (baseSegments === null) {
    return {
      kind: 'outside_workspace',
      rawPath: trimmedRaw,
      normalizedPath: normalized,
      reason: 'invalid_path',
    };
  }

  const { segments, escapedLevels } = normalizeRelativeSegments(baseSegments, normalized);

  // B1. 未越出当前根
  if (escapedLevels === 0) {
    if (segments.length === 0) {
      if (allowRoot && currentSafeRoot) {
        return {
          kind: 'resolved',
          workspaceRoot: currentSafeRoot,
          relativePath: '',
          mountId: activeMount?.mountId,
          mountAlias: activeMount?.mountAlias,
          switchedMount: false,
        };
      }
      return {
        kind: 'outside_workspace',
        rawPath: trimmedRaw,
        normalizedPath: normalized,
        reason: 'invalid_path',
      };
    }
    const joined = segments.join('/');
    // 虚拟项目根下的首段是挂载别名，当前挂载也须剥离。文档内的相对链接仍基于所在目录。
    if (baseSegments.length === 0 && (mounts.length > 1 || !activeMount)) {
      const aliasMatched = matchMountByAliasPath(joined, activeMounts, allowRoot);
      if (aliasMatched) {
        return {
          kind: 'resolved',
          workspaceRoot: aliasMatched.workspaceRoot,
          relativePath: aliasMatched.relativePath,
          mountId: aliasMatched.mount.mountId,
          mountAlias: aliasMatched.mount.mountAlias,
          explicitMount: true,
          switchedMount:
            Boolean(activeMount && aliasMatched.mount.mountId !== activeMount.mountId) ||
            (Boolean(currentSafeRoot) && !isSameRoot(aliasMatched.workspaceRoot, currentSafeRoot)),
        };
      }
      if (segments.length > 1 && mounts.some((m) => m.mountAlias === segments[0])) {
        return { kind: 'outside_workspace', rawPath: trimmedRaw, normalizedPath: joined, reason: 'outside_root' };
      }
    }

    if (currentSafeRoot && isValidWorkspaceRelativePath(joined)) {
      return {
        kind: 'resolved',
        workspaceRoot: currentSafeRoot,
        relativePath: joined,
        mountId: activeMount?.mountId,
        mountAlias: activeMount?.mountAlias,
        switchedMount: false,
      };
    }

    // 兜底：若当前无 currentSafeRoot 但存在虚拟挂载，按挂载别名尝试匹配
    if (activeMounts.length > 0) {
      const aliasMatched = matchMountByAliasPath(joined, activeMounts, allowRoot);
      if (aliasMatched) {
        return {
          kind: 'resolved',
          workspaceRoot: aliasMatched.workspaceRoot,
          relativePath: aliasMatched.relativePath,
          mountId: aliasMatched.mount.mountId,
          mountAlias: aliasMatched.mount.mountAlias,
          switchedMount: true,
        };
      }
    }

    return {
      kind: 'outside_workspace',
      rawPath: trimmedRaw,
      normalizedPath: joined,
      reason: 'no_workspace',
    };
  }

  // B2. 向上穿越 `..` 超出当前挂载根：尝试虚拟文件夹系统跨挂载解析（严守已授权挂载白名单）
  // B2.1 虚拟别名跨挂载：`../<mount_alias_b>/...`（越出当前挂载 1 层进入虚拟投影根 `p/<hash>/`）
  if (escapedLevels === 1 && activeMounts.length > 0 && segments.length >= (allowRoot ? 1 : 2)) {
    const aliasMatched = matchMountByAliasPath(segments.join('/'), activeMounts, allowRoot);
    if (aliasMatched) {
      return {
        kind: 'resolved',
        workspaceRoot: aliasMatched.workspaceRoot,
        relativePath: aliasMatched.relativePath,
        mountId: aliasMatched.mount.mountId,
        mountAlias: aliasMatched.mount.mountAlias,
        switchedMount:
          Boolean(activeMount && aliasMatched.mount.mountId !== activeMount.mountId) ||
          (Boolean(currentSafeRoot) && !isSameRoot(aliasMatched.workspaceRoot, currentSafeRoot)),
      };
    }
  }

  // B2.2 物理同级目录跨挂载：拼接出真实绝对路径后仅在同项目已授权挂载内反查（如 ../VerdorDocument/spec.md）
  let resolvedEscapedAbs: string | null = null;
  if (currentNormRoot) {
    const basePart = baseSegments.length > 0 ? `${baseSegments.join('/')}/` : '';
    const joinedRawAbs = `${currentNormRoot.replace(/\/+$/, '')}/${basePart}${normalized}`;
    resolvedEscapedAbs = normalizePosixAbsolutePath(joinedRawAbs);
    if (resolvedEscapedAbs && activeMounts.length > 0) {
      const physMatched = matchMountByAbsolutePath(resolvedEscapedAbs, activeMounts, allowRoot);
      if (physMatched) {
        return {
          kind: 'resolved',
          workspaceRoot: physMatched.workspaceRoot,
          relativePath: physMatched.relativePath,
          mountId: physMatched.mount.mountId,
          mountAlias: physMatched.mount.mountAlias,
          switchedMount:
            Boolean(activeMount && physMatched.mount.mountId !== activeMount.mountId) ||
            !isSameRoot(physMatched.workspaceRoot, currentSafeRoot),
        };
      }
    }
  }

  const matchedReg = matchRegisteredRepoByAbsolutePath(resolvedEscapedAbs, registeredRepos);
  return {
    kind: 'outside_workspace',
    rawPath: trimmedRaw,
    normalizedPath: resolvedEscapedAbs ?? normalized,
    reason: 'escapes_root',
    ...(isReadableExternalFilePath(resolvedEscapedAbs) ? { externalPath: resolvedEscapedAbs } : {}),
    matchedRegisteredRepoId: matchedReg?.repoId,
    matchedRegisteredRepoName: matchedReg?.displayName,
    matchedRegisteredRepoIsRoot: matchedReg?.isRoot,
  };
}

/**
 * 统一解析工作区仓内目标与仓库外外部临时只读目标（`bugs/0026`）。
 *
 * @remarks
 * 在完整保留 {@link resolveWorkspacePathTarget} 工作区越界语义的同时，为文件快捷渲染、
 * 本地图片与右侧临时预览面板输出统一的 `'workspace' | 'external' | 'outside_unreadable'` 分流结果。
 */
export function resolveWorkspaceOrExternalTarget(
  params: ResolveWorkspacePathParams,
): WorkspaceOrExternalPathResolution {
  const res = resolveWorkspacePathTarget(params);
  if (res.kind === 'resolved') {
    const { kind: _kind, ...rest } = res;
    return { kind: 'workspace', ...rest };
  }
  if (res.externalPath) {
    return {
      kind: 'external',
      rawPath: res.rawPath,
      externalPath: res.externalPath,
      matchedRegisteredRepoId: res.matchedRegisteredRepoId,
      matchedRegisteredRepoName: res.matchedRegisteredRepoName,
      matchedRegisteredRepoIsRoot: res.matchedRegisteredRepoIsRoot,
    };
  }
  return { kind: 'outside_unreadable', resolution: res };
}

/**
 * 将越界/未授权路径解析结果格式化为符合 L0–L2 产品文案规范的用户友好提示。
 */
export function formatOutsideWorkspaceMessage(
  result: OutsideWorkspacePathResult,
  options?: { readonly isFolder?: boolean },
): string {
  const isFolder = Boolean(options?.isFolder);
  if (result.matchedRegisteredRepoName) {
    return isFolder
      ? `该文件夹位于项目库中的「${result.matchedRegisteredRepoName}」，请先在当前项目中挂载该仓库后再查看`
      : `该文件位于项目库中的「${result.matchedRegisteredRepoName}」，请先在当前项目中挂载该仓库后再查看`;
  }
  if (result.reason === 'no_workspace') {
    return isFolder
      ? '当前对话尚未关联工作区或已挂载仓库，暂无法定位本地文件夹'
      : '当前对话尚未关联工作区或已挂载仓库，暂无法预览本地文件';
  }
  return isFolder
    ? '该文件夹不在当前工作区或已挂载仓库范围内，暂无法在文件系统中选中'
    : '该路径不在当前工作区或已挂载仓库范围内，暂无法直接预览';
}

// ==============================
// 导出虚拟项目路径上下文桥接（零循环依赖）
// ==============================

/**
 * 当前活跃会话对应的虚拟项目挂载上下文快照。
 */
export interface ProjectPathContextSnapshot {
  readonly focusWorkspaceRoot: string;
  readonly mounts: readonly ProjectMount__Output[];
  readonly activeMount: ProjectMount__Output | null;
  readonly projectionDirs: readonly string[];
  readonly registeredRepos: readonly RegisteredRepo__Output[];
}

/**
 * 由 `project.store` 注册的虚拟项目路径上下文提供者，用于让 `workspace.store` 与链接预览层
 * 在不产生 Store 循环依赖的前提下读取多挂载上下文并切换聚焦挂载。
 */
export interface ProjectPathContextProvider {
  readonly getContext: (session: SessionSummary__Output | null | undefined) => ProjectPathContextSnapshot;
  readonly switchActiveMount: (sessionId: string, mountId: string) => void;
}

let activeProjectPathContextProvider: ProjectPathContextProvider | null = null;

/** 注册虚拟项目路径上下文提供者（由 `project.store` 初始化时调用）。 */
export function registerProjectPathContextProvider(provider: ProjectPathContextProvider): void {
  activeProjectPathContextProvider = provider;
}

/** 获取指定会话的虚拟项目路径上下文；若提供者尚未注册则回退至会话自身字段。 */
export function getProjectPathContextSnapshot(
  session: SessionSummary__Output | null | undefined,
  fallbackWorkspaceRoot?: string,
): ProjectPathContextSnapshot {
  if (activeProjectPathContextProvider) {
    const snapshot = activeProjectPathContextProvider.getContext(session);
    if (snapshot.focusWorkspaceRoot || snapshot.mounts.length > 0 || snapshot.registeredRepos.length > 0) {
      return snapshot;
    }
    return {
      ...snapshot,
      focusWorkspaceRoot: sanitizeWorkspaceRpcRoot(fallbackWorkspaceRoot),
    };
  }
  const mounts = (session?.mountedRepos ?? []).filter((m) => m.status !== 'detached');
  const activeMount = mounts.find((m) => m.status === 'active') ?? mounts[0] ?? null;
  const focusWorkspaceRoot = sanitizeWorkspaceRpcRoot(
    (activeMount ? activeMount.activeTargetPath || activeMount.originRootPath : '') ||
      fallbackWorkspaceRoot ||
      session?.effectiveCwd ||
      session?.workspaceRoot,
  );
  const projectionDirs = [session?.effectiveCwd].filter(Boolean) as string[];
  return {
    focusWorkspaceRoot,
    mounts,
    activeMount,
    projectionDirs,
    registeredRepos: [],
  };
}

/** 通知虚拟项目状态库将指定会话的右侧栏聚焦挂载切换至目标 `mountId`。 */
export function switchSessionActiveMount(sessionId: string, mountId: string): void {
  if (!sessionId || !mountId) return;
  activeProjectPathContextProvider?.switchActiveMount(sessionId, mountId);
}


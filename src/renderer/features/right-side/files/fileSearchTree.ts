/**
 * `[Renderer]` 工作区文件与目录搜索结果树构建及节点名高亮匹配纯算法（BUG 0139）。
 *
 * @remarks
 * - 目录本身可独立命中（保留 `kind === 'dir'` / `'directory'` / `'folder'` 候选项并融合已缓存目录）；
 * - 多仓按仓库分组、单仓按根组织，自动补齐并展开命中项的祖先目录，不同仓库或不同目录同名文件绝不合并；
 * - 用户在搜索结果树中展开目录时，按需合并 `directoryCache` 中的真实子项以支持继续浏览；
 * - 每行仅展示当前节点名并高亮匹配片段，完整路径通过行悬停 `title` 查看。
 */

import type { DirectoryEntry__Output, MentionCandidate__Output } from '@shared/types/index';
import { workspaceRelativePath } from '@/stores/workspace.store';
import {
  computeFileSearchHighlightSegments,
  type WorkspaceFileSearchOptions,
} from './fileSearchQuery';

// ==============================
// 导出数据结构与辅助判断
// ==============================

/** 单条工作区搜索命中记录（支持文件与独立命中的目录）。 */
export interface SearchResultEntry {
  readonly root: string;
  readonly mountId?: string;
  readonly mountLabel?: string;
  /** 相对于 `root` 的 POSIX 路径（不含前导 `/`）。 */
  readonly path: string;
  readonly isDir: boolean;
  /** 是否来源于被忽略的目录条目（供排除忽略目录开关过滤及视觉弱化使用）。 */
  readonly isIgnored?: boolean;
}

/** 参与构建搜索树的多仓挂载元信息。 */
export interface SearchTreeMountInfo {
  readonly mountId: string;
  readonly root: string;
  readonly label: string;
  readonly isMissing?: boolean;
}

/** 节点名称的高亮分段。 */
export interface HighlightSegment {
  readonly text: string;
  readonly matched: boolean;
}

/** 构建完成的搜索结果树快照。 */
export interface SearchResultTreeModel {
  /** 供 `FileTree` 直接消费的目录映射（多仓节点 ID 已编码挂载前缀）。 */
  readonly directories: Record<string, DirectoryEntry__Output[]>;
  /** 命中项祖先目录路径集合（用于默认自动展开）。 */
  readonly autoExpandedPaths: string[];
  /** 直接命中的节点 ID 集合（含独立命中的目录与文件）。 */
  readonly directMatchIds: Set<string>;
}

/** 判断补全候选项类型是否为目录。 */
export function isDirectoryCandidateKind(kind: string | undefined): boolean {
  return /^(directory|dir|folder)$/i.test((kind ?? '').trim());
}

/**
 * 将单个仓库的 `CompleteMention` 候选项（含目录与文件）与已缓存目录条目合并为去重的搜索结果列表。
 *
 * @remarks
 * 后端 `CompleteMention` 已支持返回 `kind="dir"`；额外扫描 `directoryCache` 可兜底空目录或本地刚刷新的目录，
 * 确保任意目录即使没有同名子文件也能被独立搜到。
 */
export function collectSearchEntriesForRoot(params: {
  readonly root: string;
  readonly term: string;
  readonly candidates: readonly MentionCandidate__Output[];
  readonly directoryCache: Readonly<Record<string, readonly DirectoryEntry__Output[]>>;
  readonly mountId?: string;
  readonly mountLabel?: string;
  /**
   * 为 `true` 时将已缓存目录中的全部条目（含 `isIgnored` 元数据）并入候选集合，
   * 交由上层三阶段搜索引擎统一执行 `ext:` / `path:` / 通配符 / 正则与忽略目录开关过滤。
   */
  readonly includeAllCachedEntries?: boolean;
}): SearchResultEntry[] {
  const {
    root,
    term,
    candidates,
    directoryCache,
    mountId,
    mountLabel,
    includeAllCachedEntries = false,
  } = params;
  const trimmedTerm = term.trim().toLowerCase();
  const byPath = new Map<string, { isDir: boolean; isIgnored: boolean }>();

  const normalizeRelPath = (rawPath: string): string => {
    const rel = workspaceRelativePath(root, rawPath).replace(/\/+$/, '');
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) return '';
    return rel;
  };

  for (const candidate of candidates) {
    const rel = normalizeRelPath(candidate.path);
    if (!rel) continue;
    const isDir = isDirectoryCandidateKind(candidate.kind);
    const prev = byPath.get(rel);
    if (!prev) {
      byPath.set(rel, { isDir, isIgnored: false });
    } else if (isDir && !prev.isDir) {
      byPath.set(rel, { ...prev, isDir: true });
    }
  }

  // 融合已缓存目录（兜底空目录、已浏览目录及被忽略目录元数据）。
  if (includeAllCachedEntries || trimmedTerm) {
    const prefix = `${root}::`;
    for (const [cacheKey, list] of Object.entries(directoryCache)) {
      if (!cacheKey.startsWith(prefix)) continue;
      for (const entry of list) {
        const rel = normalizeRelPath(entry.path);
        if (!rel) continue;
        if (!includeAllCachedEntries) {
          const lowerRel = rel.toLowerCase();
          const lowerName = entry.name.toLowerCase();
          if (!lowerRel.includes(trimmedTerm) && !lowerName.includes(trimmedTerm)) {
            continue;
          }
        }
        const prev = byPath.get(rel);
        if (!prev) {
          byPath.set(rel, { isDir: entry.isDir, isIgnored: Boolean(entry.isIgnored) });
        } else {
          byPath.set(rel, {
            isDir: prev.isDir || entry.isDir,
            isIgnored: prev.isIgnored || Boolean(entry.isIgnored),
          });
        }
      }
    }
  }

  return Array.from(byPath.entries()).map(([path, meta]) => ({
    root,
    mountId,
    mountLabel,
    path,
    isDir: meta.isDir,
    ...(meta.isIgnored ? { isIgnored: true } : {}),
  }));
}

/**
 * 构建树形搜索结果模型（供 `FileTree` 渲染）。
 *
 * @remarks
 * - 多仓模式下按 `mountItems` 顺序分组，仅展示包含命中结果的仓库；
 * - 所有命中项的祖先目录自动构建并写入 `autoExpandedPaths`；
 * - 若用户在搜索树中显式展开了某个目录（`userExpandedPaths`），则合并 `directoryCache` 中该目录的真实子项。
 */
export function buildSearchResultTree(params: {
  readonly entries: readonly SearchResultEntry[];
  readonly mountItems: readonly SearchTreeMountInfo[];
  readonly isMultiMount: boolean;
  readonly directoryCache: Readonly<Record<string, readonly DirectoryEntry__Output[]>>;
  readonly encodeNodeId: (mountId: string, relPath: string) => string;
  readonly userExpandedPaths?: ReadonlySet<string>;
}): SearchResultTreeModel {
  const { entries, mountItems, isMultiMount, directoryCache, encodeNodeId, userExpandedPaths } =
    params;

  const directories: Record<string, DirectoryEntry__Output[]> = {};
  const autoExpandedSet = new Set<string>();
  const directMatchIds = new Set<string>();
  const childMap = new Map<string, Map<string, DirectoryEntry__Output>>();

  const ensureChild = (parentKey: string, entry: DirectoryEntry__Output) => {
    let bucket = childMap.get(parentKey);
    if (!bucket) {
      bucket = new Map<string, DirectoryEntry__Output>();
      childMap.set(parentKey, bucket);
    }
    const existing = bucket.get(entry.path);
    if (!existing) {
      bucket.set(entry.path, entry);
    } else if (!existing.isDir && entry.isDir) {
      bucket.set(entry.path, { ...existing, isDir: true });
    }
  };

  const makeEntry = (
    name: string,
    nodePath: string,
    isDir: boolean,
    isIgnored = false,
  ): DirectoryEntry__Output => ({
    name,
    path: nodePath,
    isDir,
    sizeBytes: '0',
    modTimeUnixMs: '0',
    isIgnored,
    gitStatus: '',
  });

  const mountByRoot = new Map<string, SearchTreeMountInfo>();
  for (const m of mountItems) {
    mountByRoot.set(m.root, m);
  }

  const matchedMountIds = new Set<string>();

  for (const item of entries) {
    const cleanPath = item.path.replace(/^\/+|\/+$/g, '');
    if (!cleanPath) continue;
    const segments = cleanPath.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    const mount = isMultiMount ? mountByRoot.get(item.root) : undefined;
    if (isMultiMount && !mount) continue;
    if (mount) {
      matchedMountIds.add(mount.mountId);
      autoExpandedSet.add(encodeNodeId(mount.mountId, ''));
    }

    const toNodeId = (relPath: string) =>
      mount ? encodeNodeId(mount.mountId, relPath) : relPath;

    let parentKey = mount ? encodeNodeId(mount.mountId, '') : '';
    let accPath = '';

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const isLast = i === segments.length - 1;
      accPath = accPath ? `${accPath}/${seg}` : seg;
      const nodeId = toNodeId(accPath);
      const isDir = isLast ? item.isDir : true;

      ensureChild(parentKey, makeEntry(seg, nodeId, isDir, isLast ? Boolean(item.isIgnored) : false));

      if (!isLast) {
        autoExpandedSet.add(nodeId);
        parentKey = nodeId;
      } else {
        directMatchIds.add(nodeId);
        // 确保直接命中的空目录在 directories 中拥有条目占位（如果尚未加载，展开时可触发懒加载）
        if (isDir && !childMap.has(nodeId)) {
          childMap.set(nodeId, new Map<string, DirectoryEntry__Output>());
        }
      }
    }
  }

  // 多仓按原始仓库顺序挂载有命中的仓库根节点。
  if (isMultiMount) {
    const rootList: DirectoryEntry__Output[] = [];
    for (const m of mountItems) {
      if (!matchedMountIds.has(m.mountId)) continue;
      rootList.push({
        name: m.label,
        path: encodeNodeId(m.mountId, ''),
        isDir: true,
        sizeBytes: '0',
        modTimeUnixMs: '0',
        isIgnored: Boolean(m.isMissing),
        gitStatus: '',
      });
    }
    directories[''] = rootList;
  }

  // 当用户在搜索树中显式展开某目录时，融合 directoryCache 中的真实子项，允许无缝浏览目录全部内容。
  if (userExpandedPaths && userExpandedPaths.size > 0) {
    const mountById = new Map<string, SearchTreeMountInfo>();
    for (const m of mountItems) {
      mountById.set(m.mountId, m);
    }

    const resolveTarget = (nodeId: string): { root: string; relDir: string; mountId?: string } | null => {
      if (!isMultiMount) {
        const singleRoot = mountItems[0]?.root ?? entries[0]?.root;
        return singleRoot ? { root: singleRoot, relDir: nodeId } : null;
      }
      const sep = nodeId.indexOf('::');
      if (sep <= 0) return null;
      const mountId = nodeId.slice(0, sep);
      const relDir = nodeId.slice(sep + 2);
      const m = mountById.get(mountId);
      return m ? { root: m.root, relDir, mountId } : null;
    };

    for (const expandedId of userExpandedPaths) {
      const target = resolveTarget(expandedId);
      if (!target) continue;
      const cached = directoryCache[`${target.root}::${target.relDir}`];
      if (!cached) continue;
      if (!childMap.has(expandedId)) {
        childMap.set(expandedId, new Map<string, DirectoryEntry__Output>());
      }
      for (const child of cached) {
        const childId = target.mountId ? encodeNodeId(target.mountId, child.path) : child.path;
        ensureChild(expandedId, { ...child, path: childId });
      }
    }
  }

  for (const [parentKey, bucket] of childMap.entries()) {
    if (isMultiMount && parentKey === '') continue;
    const list = Array.from(bucket.values());
    list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    directories[parentKey] = list;
  }

  if (!isMultiMount && !directories['']) {
    directories[''] = [];
  }

  return {
    directories,
    autoExpandedPaths: Array.from(autoExpandedSet),
    directMatchIds,
  };
}

/**
 * 计算当前节点名称的高亮分段（支持大小写、引号字面量、限定词、通配符、正则与模糊回退）。
 *
 * @remarks
 * - 默认模式优先匹配完整查询词或路径片段；
 * - 传入 `options` 时同步遵循三阶段搜索配置（`caseSensitive` / `patternMode` / `fuzzy`）；
 * - 若无匹配片段（如仅祖先目录命中），返回未高亮原文。
 */
export function computeMatchHighlightSegments(
  name: string,
  rawQuery: string,
  options?: Partial<WorkspaceFileSearchOptions> & { readonly fuzzy?: boolean },
): HighlightSegment[] {
  return computeFileSearchHighlightSegments(name, rawQuery, options);
}

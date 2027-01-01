/**
 * `[Renderer]` 右侧 Git 变更列表的类 GitHub 压缩文件树构树、排序、拍平与祖先定位纯算法模块。
 *
 * @remarks
 * 严格零外部依赖，供 `gitListVirtual.ts` 与 `RightGitPane.tsx` 共用：
 * - **单支目录压缩（Compact Folders）**：当目录节点不含直接文件且仅有唯一子目录时自动合并为
 *   `a/b/c` 单行节点，避免 280px 窄栏出现多层无效空缩进；
 * - **目录优先字典序**：同一目录下文件夹排在文件之前，各按字典序稳定排列；
 * - **折叠聚合**：递归汇总子树 `fileCount` 与 `hasConflict`，供折叠态右侧低调展示。
 */

import type { EnrichedGitFile } from '../rightPaneUtils';
import { gitFileId, isGitConflict } from './gitChanges';

// ==============================
// 导出文件树节点与拍平行契约
// ==============================

/** 压缩后的 Git 变更目录节点。 */
export interface GitChangeTreeDirNode {
  readonly kind: 'dir';
  /** 该压缩目录的完整相对路径（如 `'src/renderer/features/sidebar'`）。 */
  readonly path: string;
  /** 展示名（可能包含多段压缩路径如 `'src/renderer/features'`）。 */
  readonly label: string;
  /** 已排序并压缩完成的子节点列表（目录在前、文件在后）。 */
  readonly children: readonly GitChangeTreeNode[];
  /** 当前子树下包含的变更文件总数。 */
  readonly fileCount: number;
  /** 当前子树下是否存在合并冲突文件。 */
  readonly hasConflict: boolean;
}

/** Git 变更文件叶子节点。 */
export interface GitChangeTreeFileNode {
  readonly kind: 'file';
  /** 文件相对仓库路径（已归一化 `/`）。 */
  readonly path: string;
  /** 文件名（末段 basename）。 */
  readonly name: string;
  /** 原始变更文件对象。 */
  readonly file: EnrichedGitFile;
  /** 稳定复合条目标识（`${staged|unstaged}::${path}`）。 */
  readonly fileId: string;
}

/** Git 变更目录树节点联合类型。 */
export type GitChangeTreeNode = GitChangeTreeDirNode | GitChangeTreeFileNode;

/** 拍平后的单条树渲染项（不含虚拟偏移坐标，由调用方叠加行高与顶偏）。 */
export type FlatGitChangeTreeEntry =
  | {
      readonly kind: 'dir';
      readonly path: string;
      readonly label: string;
      readonly depth: number;
      readonly isCollapsed: boolean;
      readonly fileCount: number;
      readonly hasConflict: boolean;
    }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly name: string;
      readonly depth: number;
      readonly file: EnrichedGitFile;
      readonly fileId: string;
    };

// ==============================
// 私有可变构树结构与辅助函数
// ==============================

interface MutableDirNode {
  readonly segment: string;
  readonly fullPath: string;
  readonly dirs: Map<string, MutableDirNode>;
  readonly files: GitChangeTreeFileNode[];
}

function normalizeRelativePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function createMutableDir(segment: string, fullPath: string): MutableDirNode {
  return {
    segment,
    fullPath,
    dirs: new Map(),
    files: [],
  };
}

function finalizeDirNode(node: MutableDirNode): GitChangeTreeDirNode {
  const childDirs = Array.from(node.dirs.values())
    .sort((a, b) => a.segment.localeCompare(b.segment))
    .map(finalizeDirNode);
  const childFiles = [...node.files].sort((a, b) => {
    const nameDiff = a.name.localeCompare(b.name);
    return nameDiff !== 0 ? nameDiff : a.fileId.localeCompare(b.fileId);
  });

  // 单支目录压缩（GitHub Compact Folders）：无直接文件且仅含唯一子目录时折叠为单一压缩路径段
  if (childFiles.length === 0 && childDirs.length === 1) {
    const onlyChild = childDirs[0]!;
    return {
      kind: 'dir',
      path: onlyChild.path,
      label: `${node.segment}/${onlyChild.label}`,
      children: onlyChild.children,
      fileCount: onlyChild.fileCount,
      hasConflict: onlyChild.hasConflict,
    };
  }

  let fileCount = childFiles.length;
  let hasConflict = childFiles.some((f) => isGitConflict(f.file.status));
  for (const dir of childDirs) {
    fileCount += dir.fileCount;
    if (dir.hasConflict) hasConflict = true;
  }

  return {
    kind: 'dir',
    path: node.fullPath,
    label: node.segment,
    children: [...childDirs, ...childFiles],
    fileCount,
    hasConflict,
  };
}

// ==============================
// 导出构树、遍历、拍平与定位纯函数
// ==============================

/**
 * 将平铺的 Git 变更文件列表构造为类 GitHub 压缩目录树（目录在前、文件在后、自动单支压缩）。
 *
 * @param files - 变更文件列表
 * @returns 顶层树节点序列
 */
export function buildGitChangeTree(
  files: readonly EnrichedGitFile[],
): readonly GitChangeTreeNode[] {
  if (files.length === 0) return [];

  const root = createMutableDir('', '');
  for (const file of files) {
    const normalized = normalizeRelativePath(file.path);
    const segments = normalized ? normalized.split('/').filter(Boolean) : [file.path];
    const fileName = segments[segments.length - 1] ?? file.path;
    let cursor = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i]!;
      const nextPath = cursor.fullPath ? `${cursor.fullPath}/${seg}` : seg;
      let child = cursor.dirs.get(seg);
      if (!child) {
        child = createMutableDir(seg, nextPath);
        cursor.dirs.set(seg, child);
      }
      cursor = child;
    }
    cursor.files.push({
      kind: 'file',
      path: normalized || file.path,
      name: fileName,
      file,
      fileId: gitFileId(file),
    });
  }

  const topDirs = Array.from(root.dirs.values())
    .sort((a, b) => a.segment.localeCompare(b.segment))
    .map(finalizeDirNode);
  const topFiles = [...root.files].sort((a, b) => {
    const nameDiff = a.name.localeCompare(b.name);
    return nameDiff !== 0 ? nameDiff : a.fileId.localeCompare(b.fileId);
  });

  return [...topDirs, ...topFiles];
}

/**
 * 按文件树展示顺序（深度优先、目录在前）收集全部叶子文件，用于与连续 Diff 流保持严格同序。
 */
export function collectGitChangeTreeFiles(
  nodes: readonly GitChangeTreeNode[],
): EnrichedGitFile[] {
  const out: EnrichedGitFile[] = [];
  const walk = (list: readonly GitChangeTreeNode[]) => {
    for (const node of list) {
      if (node.kind === 'file') {
        out.push(node.file);
      } else {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

/**
 * 按当前折叠目录集合将树节点拍平为线性渲染项序列。
 *
 * @param nodes - 顶层压缩目录树节点
 * @param isDirCollapsed - 判定指定目录 `path` 当前是否折叠的函数
 * @param baseDepth - 初始缩进层级（默认 `0`）
 * @returns 拍平后的目录行与文件行序列
 */
export function flattenGitChangeTree(
  nodes: readonly GitChangeTreeNode[],
  isDirCollapsed: (dirPath: string) => boolean,
  baseDepth = 0,
): FlatGitChangeTreeEntry[] {
  const entries: FlatGitChangeTreeEntry[] = [];
  const walk = (list: readonly GitChangeTreeNode[], depth: number) => {
    for (const node of list) {
      if (node.kind === 'file') {
        entries.push({
          kind: 'file',
          path: node.path,
          name: node.name,
          depth,
          file: node.file,
          fileId: node.fileId,
        });
        continue;
      }
      const collapsed = isDirCollapsed(node.path);
      entries.push({
        kind: 'dir',
        path: node.path,
        label: node.label,
        depth,
        isCollapsed: collapsed,
        fileCount: node.fileCount,
        hasConflict: node.hasConflict,
      });
      if (!collapsed) {
        walk(node.children, depth + 1);
      }
    }
  };
  walk(nodes, baseDepth);
  return entries;
}

/**
 * 查找目标文件在压缩目录树中的所有祖先目录 `path`（从外到内），
 * 用于外部跳转或批注定位时自动展开被折叠的祖先目录。
 */
export function findGitTreeAncestorDirPaths(
  nodes: readonly GitChangeTreeNode[],
  targetFileId: string,
): string[] {
  const trail: string[] = [];
  const dfs = (list: readonly GitChangeTreeNode[]): boolean => {
    for (const node of list) {
      if (node.kind === 'file') {
        if (node.fileId === targetFileId) return true;
        continue;
      }
      trail.push(node.path);
      if (dfs(node.children)) return true;
      trail.pop();
    }
    return false;
  };
  return dfs(nodes) ? trail : [];
}

/**
 * `[Renderer]` 拖入代码/Markdown 编辑器时的智能路径计算（相对 vs 绝对）与 Markdown 语法构建纯函数。
 *
 * @packageDocumentation
 */

import { extractFrontmatterDocument } from '@/components/markdown/frontmatter';
import type { DraggableLabelChipPayload } from './types';
import { getDragFileBasename, isDraggableImageFilePath } from './fileDragAdapter';

// ==============================
// 导出路径解析、标题提取与编辑器插值构建契约
// ==============================

const MARKDOWN_EXT_RE = /\.(?:md|mdx|markdown)$/i;
const WINDOWS_ABS_RE = /^[A-Za-z]:\//;

/**
 * 判断路径是否为 Markdown 文档。
 */
export function isMarkdownDocumentPath(filePath: string): boolean {
  return MARKDOWN_EXT_RE.test(filePath.trim());
}

function normalizePosixPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

function normalizeRoot(raw?: string): string {
  if (!raw) return '';
  return normalizePosixPath(raw);
}

function isAbsolutePosixOrWindows(path: string): boolean {
  return path.startsWith('/') || WINDOWS_ABS_RE.test(path);
}

function joinRootAndRelative(root: string, rel: string): string {
  const cleanRoot = normalizeRoot(root);
  const cleanRel = normalizePosixPath(rel).replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanRoot) return cleanRel;
  if (!cleanRel) return cleanRoot;
  return `${cleanRoot}/${cleanRel}`;
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * 计算两个同工作区内相对路径之间的规范 POSIX 相对路径（同目录或子目录带 `./`，上级带 `../`）。
 */
function computePosixRelativePath(fromFilePath: string, toFilePath: string): string {
  const fromNorm = normalizePosixPath(fromFilePath).replace(/^\.\//, '');
  const toNorm = normalizePosixPath(toFilePath).replace(/^\.\//, '');

  const fromParts = fromNorm.split('/').filter(Boolean);
  fromParts.pop(); // 丢弃目标文件名，仅保留所在目录段
  const toParts = toNorm.split('/').filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }

  const upCount = fromParts.length - common;
  const downParts = toParts.slice(common);

  if (upCount === 0) {
    return downParts.length > 0 ? `./${downParts.join('/')}` : './';
  }
  const ups = Array.from({ length: upCount }, () => '..');
  return [...ups, ...downParts].join('/');
}

/**
 * 决策拖入编辑器时应使用的相对路径或绝对路径。
 *
 * @remarks
 * - 当被拖文件与当前编辑文件同属同一非空工作区根目录且均非外部文件时，返回规范 POSIX 相对路径（`./...` 或 `../...`）；
 * - 若跨不同挂载仓库或任一侧为仓库外外部文件，则返回规范绝对路径；
 * - 若两端均无 `workspaceRoot`（例如离线单测或仅含相对路径），仍按同工作区相对路径计算。
 */
export function computeRelativeOrAbsoluteDropPath(params: {
  readonly sourceFilePath: string;
  readonly sourceWorkspaceRoot?: string;
  readonly sourceIsExternal?: boolean;
  readonly targetFilePath: string;
  readonly targetWorkspaceRoot?: string;
  readonly targetIsExternal?: boolean;
}): string {
  const srcRoot = normalizeRoot(params.sourceWorkspaceRoot);
  const dstRoot = normalizeRoot(params.targetWorkspaceRoot);
  const srcPath = normalizePosixPath(params.sourceFilePath);
  const dstPath = normalizePosixPath(params.targetFilePath);

  if (!srcPath) return '';

  const srcIsAbs = Boolean(params.sourceIsExternal) || isAbsolutePosixOrWindows(srcPath);
  const dstIsAbs = Boolean(params.targetIsExternal) || isAbsolutePosixOrWindows(dstPath);

  // 若一侧为绝对路径而另一侧有同根，先尝试剥离根前缀判断同仓关系
  if (srcIsAbs && dstRoot && srcPath.startsWith(`${dstRoot}/`) && !dstIsAbs) {
    const srcRel = srcPath.slice(dstRoot.length + 1);
    return computePosixRelativePath(dstPath, srcRel);
  }

  // 任一侧为外部文件或物理根不同（跨仓挂载） -> 使用绝对路径
  if (srcIsAbs || dstIsAbs) {
    return srcIsAbs ? srcPath : joinRootAndRelative(srcRoot, srcPath);
  }

  if (srcRoot && dstRoot && srcRoot !== dstRoot) {
    return joinRootAndRelative(srcRoot, srcPath);
  }

  if (srcRoot && !dstRoot) {
    return joinRootAndRelative(srcRoot, srcPath);
  }

  return computePosixRelativePath(dstPath, srcPath);
}

/**
 * 从 Markdown 文档内容中提取首条标题（优先 YAML / TOML Frontmatter `title`，其次首个 `#` 标题或 Setext 一级标题）。
 */
export function extractMarkdownDocumentTitle(markdown: string | null | undefined): string | null {
  if (!markdown || !markdown.trim()) return null;
  let body = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  // 复用唯一共享 Frontmatter 解析器，兼容 UTF-8 BOM、YAML/TOML 及复杂多行结构
  const extracted = extractFrontmatterDocument(markdown);
  if (extracted) {
    const titleEntry = extracted.frontmatter.entries.find(
      (entry) => entry.key.toLowerCase() === 'title',
    );
    if (titleEntry && typeof titleEntry.value === 'string' && titleEntry.value.trim()) {
      return titleEntry.value.trim();
    }
    body = extracted.body;
  }

  const lines = body.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;

    // ATX 标题（优先 # ~ ###### 首个非空标题）
    const atx = trimmed.match(/^#{1,6}\s+(.+?)(?:\s+#+\s*)?$/);
    if (atx?.[1]) {
      const title = cleanInlineMarkdownTitle(atx[1]);
      if (title) return title;
    }

    // Setext 标题（下一行为 === 或 ---）
    if (i + 1 < lines.length && /^(?:={3,}|-{3,})\s*$/.test(lines[i + 1]!.trim())) {
      const title = cleanInlineMarkdownTitle(trimmed);
      if (title) return title;
    }
  }

  return null;
}

function cleanInlineMarkdownTitle(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatMarkdownDestination(path: string): string {
  if (/[\s()]/.test(path)) {
    return `<${path}>`;
  }
  return path;
}

function escapeMarkdownLabel(label: string): string {
  return label.replace(/([[\]])/g, '\\$1');
}

/**
 * 根据被拖入的文件载荷与目标编辑器上下文，构建最终插入编辑器的智能文本。
 */
export function resolveEditorDropText(params: {
  readonly payload: DraggableLabelChipPayload;
  readonly targetFilePath: string;
  readonly targetWorkspaceRoot?: string;
  readonly targetIsExternal?: boolean;
  /** 可选：若被拖入的是 Markdown 文档，可提供其内容以提取首条标题。 */
  readonly sourceMarkdownContent?: string | null;
  /** 可选强制 Markdown 输出模式（省略时依据 `targetFilePath` 扩展名自动判断）。 */
  readonly asMarkdown?: boolean;
}): string {
  const {
    payload,
    targetFilePath,
    targetWorkspaceRoot,
    targetIsExternal,
    sourceMarkdownContent,
    asMarkdown,
  } = params;

  const isTargetMarkdown = asMarkdown ?? isMarkdownDocumentPath(targetFilePath);

  // 多文件批量拖拽（例如从 Git 变更列表一次拖入多个文件）
  if (payload.gitBatch && payload.gitBatch.paths.length > 1) {
    return payload.gitBatch.paths
      .map((path) =>
        resolveSingleItemDropText({
          sourceFilePath: path,
          sourceWorkspaceRoot: payload.gitBatch!.root,
          sourceIsExternal: false,
          isDir: false,
          targetFilePath,
          targetWorkspaceRoot,
          targetIsExternal,
          isTargetMarkdown,
        }),
      )
      .filter(Boolean)
      .join('\n');
  }

  const rawSourcePath = extractPayloadPath(payload);
  if (!rawSourcePath) return '';

  return resolveSingleItemDropText({
    sourceFilePath: rawSourcePath,
    sourceWorkspaceRoot: payload.workspaceRoot,
    sourceIsExternal: payload.isExternal,
    isDir: Boolean(
      payload.isDir ||
        payload.targetKey.startsWith('folder:') ||
        payload.targetKey.startsWith('dir:'),
    ),
    displayName: payload.displayName,
    targetFilePath,
    targetWorkspaceRoot,
    targetIsExternal,
    sourceMarkdownContent,
    isTargetMarkdown,
  });
}

function extractPayloadPath(payload: DraggableLabelChipPayload): string {
  if (payload.filePath && payload.filePath.trim()) {
    return payload.filePath.trim();
  }
  const key = payload.targetKey.trim();
  for (const prefix of ['file:', 'diff:', 'folder:', 'dir:', 'img:']) {
    if (key.startsWith(prefix)) {
      return key.slice(prefix.length).trim();
    }
  }
  return '';
}

function resolveSingleItemDropText(params: {
  readonly sourceFilePath: string;
  readonly sourceWorkspaceRoot?: string;
  readonly sourceIsExternal?: boolean;
  readonly isDir: boolean;
  readonly displayName?: string;
  readonly targetFilePath: string;
  readonly targetWorkspaceRoot?: string;
  readonly targetIsExternal?: boolean;
  readonly sourceMarkdownContent?: string | null;
  readonly isTargetMarkdown: boolean;
}): string {
  const resolvedPath = computeRelativeOrAbsoluteDropPath({
    sourceFilePath: params.sourceFilePath,
    sourceWorkspaceRoot: params.sourceWorkspaceRoot,
    sourceIsExternal: params.sourceIsExternal,
    targetFilePath: params.targetFilePath,
    targetWorkspaceRoot: params.targetWorkspaceRoot,
    targetIsExternal: params.targetIsExternal,
  });
  if (!resolvedPath) return '';

  if (!params.isTargetMarkdown) {
    return resolvedPath;
  }

  const dest = formatMarkdownDestination(resolvedPath);
  const baseName = getDragFileBasename(params.sourceFilePath) || resolvedPath;

  if (!params.isDir && isDraggableImageFilePath(params.sourceFilePath)) {
    const alt = escapeMarkdownLabel(stripExtension(baseName) || baseName);
    return `![${alt}](${dest})`;
  }

  if (!params.isDir && isMarkdownDocumentPath(params.sourceFilePath)) {
    const extractedTitle = extractMarkdownDocumentTitle(params.sourceMarkdownContent);
    const label = escapeMarkdownLabel(extractedTitle || stripExtension(baseName) || baseName);
    return `[${label}](${dest})`;
  }

  const label = escapeMarkdownLabel(params.displayName?.trim() || baseName);
  return `[${label}](${dest})`;
}

/**
 * `[Renderer]` 开放宿主原生代码审阅文件树 SDUI 原语（`kind: "file_tree"`）。
 *
 * @remarks
 * 承接 `design/0010`、`design/0078` 与 `spec/0005` / `spec/0008`：
 * - 复用宿主多色文件/目录图标网关（{@link FileTypeColorIcon}、{@link FolderTypeColorIcon}）与
 *   18×18 语义变更微标（{@link FileGitStatusBadge}）；
 * - 支持 `node.dataKey` 切片按需加载、单子目录自动折叠（如 `plugins/github`）、顶部柔底 0ms 本地筛选、
 *   左侧 `2.5px` 选中指示直条（拒绝圆角 `inset box-shadow`）、绿红 `+N -M` 行数统计及评论数微标；
 * - 点击文件时 0ms 更新 `stateKey`（默认 `'active_file'`），若声明 `linkTargetId` 则纯本地滚动定位至
 *   对应的 `[data-sdui-diff-file]` 差异锚点，`clientOnly: true` 时全程零后端 RPC。
 */

import * as React from 'react';
import { ChevronDown, ChevronRight, MessageSquare, Search, X } from 'lucide-react';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons';
import { FileGitStatusBadge } from '@/features/right-side/files/FileGitStatusBadge';
import { cn } from '@/lib/utils';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice } from './context';

// ==============================
// 导出文件树条目契约
// ==============================

/**
 * `file_tree` 原语单条变更文件描述结构。
 */
export interface SduiFileTreeItem {
  /** 工作区或仓库内规范化相对路径（如 `'plugins/github/client.go'`）。 */
  readonly path: string;
  /** 重命名变更时的原路径。 */
  readonly previousPath?: string;
  /** Git 变更状态码（`'A'` / `'M'` / `'D'` / `'R'` / `'C'` 等）。 */
  readonly status?: string;
  /** 新增行数统计。 */
  readonly additions?: number;
  /** 删除行数统计。 */
  readonly deletions?: number;
  /** 是否为二进制文件。 */
  readonly isBinary?: boolean;
  /** 该文件关联的行内审阅评论数。 */
  readonly commentCount?: number;
}

// ==============================
// 私有目录压缩树构建辅助
// ==============================

interface RawDirBuilder {
  name: string;
  path: string;
  dirs: Map<string, RawDirBuilder>;
  files: SduiFileTreeItem[];
}

interface CompactTreeDirNode {
  readonly kind: 'dir';
  readonly name: string;
  readonly path: string;
  readonly fileCount: number;
  readonly children: readonly CompactTreeNode[];
}

interface CompactTreeFileNode {
  readonly kind: 'file';
  readonly name: string;
  readonly item: SduiFileTreeItem;
}

type CompactTreeNode = CompactTreeDirNode | CompactTreeFileNode;

function normalizeFileItems(raw: unknown): SduiFileTreeItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { files?: unknown }).files)
      ? (raw as { files: unknown[] }).files
      : [];
  const out: SduiFileTreeItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const cleanPath = String(rec.path ?? '').trim().replace(/^\/+/, '');
    if (!cleanPath) continue;
    out.push({
      path: cleanPath,
      ...(typeof rec.previousPath === 'string' && rec.previousPath
        ? { previousPath: rec.previousPath }
        : {}),
      ...(typeof rec.status === 'string' && rec.status ? { status: rec.status } : {}),
      ...(typeof rec.additions === 'number' ? { additions: rec.additions } : {}),
      ...(typeof rec.deletions === 'number' ? { deletions: rec.deletions } : {}),
      ...(typeof rec.isBinary === 'boolean' ? { isBinary: rec.isBinary } : {}),
      ...(typeof rec.commentCount === 'number' ? { commentCount: rec.commentCount } : {}),
    });
  }
  return out;
}

function finalizeCompactDir(builder: RawDirBuilder): CompactTreeDirNode {
  let cur = builder;
  let mergedName = builder.name;
  while (cur.dirs.size === 1 && cur.files.length === 0) {
    const onlyChild = Array.from(cur.dirs.values())[0]!;
    mergedName = mergedName ? `${mergedName}/${onlyChild.name}` : onlyChild.name;
    cur = onlyChild;
  }

  const childDirs = Array.from(cur.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeCompactDir);
  const childFiles: CompactTreeFileNode[] = [...cur.files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((item) => {
      const slashIdx = item.path.lastIndexOf('/');
      return {
        kind: 'file',
        name: slashIdx >= 0 ? item.path.slice(slashIdx + 1) : item.path,
        item,
      };
    });

  const dirFileTotal = childDirs.reduce((acc, d) => acc + d.fileCount, 0) + childFiles.length;
  return {
    kind: 'dir',
    name: mergedName,
    path: cur.path,
    fileCount: dirFileTotal,
    children: [...childDirs, ...childFiles],
  };
}

function buildCompactedFileTree(files: readonly SduiFileTreeItem[]): readonly CompactTreeNode[] {
  const root: RawDirBuilder = { name: '', path: '', dirs: new Map(), files: [] };

  for (const file of files) {
    const segments = file.path.split('/').filter(Boolean);
    if (segments.length <= 1) {
      root.files.push(file);
      continue;
    }
    let cursor = root;
    let accPath = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i]!;
      accPath = accPath ? `${accPath}/${seg}` : seg;
      let next = cursor.dirs.get(seg);
      if (!next) {
        next = { name: seg, path: accPath, dirs: new Map(), files: [] };
        cursor.dirs.set(seg, next);
      }
      cursor = next;
    }
    cursor.files.push(file);
  }

  const topDirs = Array.from(root.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeCompactDir);
  const topFiles: CompactTreeFileNode[] = [...root.files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((item) => ({ kind: 'file', name: item.path, item }));

  return [...topDirs, ...topFiles];
}

function scrollToLinkedDiffFile(filePath: string): void {
  if (typeof document === 'undefined' || !filePath) return;
  const candidates = document.querySelectorAll<HTMLElement>('[data-sdui-diff-file]');
  for (const el of candidates) {
    if (el.getAttribute('data-sdui-diff-file') === filePath) {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
  }
}

// ==============================
// 导出文件树原语组件
// ==============================

/**
 * {@link SduiFileTreeNode} 组件输入属性。
 */
export interface SduiFileTreeNodeProps extends SduiNodeProps {
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

/**
 * `[Renderer]` 渲染宿主原生风格变更文件树原语。
 */
export const SduiFileTreeNode: React.FC<SduiFileTreeNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const { data: sliceData, loading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
  );
  const [query, setQuery] = React.useState('');
  const [collapsedDirs, setCollapsedDirs] = React.useState<Readonly<Record<string, boolean>>>({});

  const allFiles = React.useMemo(() => {
    const fromSlice = normalizeFileItems(sliceData);
    return fromSlice.length > 0 ? fromSlice : normalizeFileItems(props.files);
  }, [props.files, sliceData]);

  const trimmedQuery = query.trim().toLowerCase();
  const filteredFiles = React.useMemo(() => {
    if (!trimmedQuery) return allFiles;
    return allFiles.filter(
      (f) =>
        f.path.toLowerCase().includes(trimmedQuery) ||
        Boolean(f.previousPath?.toLowerCase().includes(trimmedQuery)),
    );
  }, [allFiles, trimmedQuery]);

  const treeNodes = React.useMemo(
    () => buildCompactedFileTree(filteredFiles),
    [filteredFiles],
  );

  const stateKey = node.stateKey || 'active_file';
  const activeFile = typeof state[stateKey] === 'string' ? String(state[stateKey]) : '';
  const filterPlaceholder =
    typeof props.filterPlaceholder === 'string' && props.filterPlaceholder
      ? props.filterPlaceholder
      : '筛选变更文件…';

  const handleSelectFile = React.useCallback(
    (item: SduiFileTreeItem) => {
      onStateChange(stateKey, item.path);
      if (node.linkTargetId) {
        scrollToLinkedDiffFile(item.path);
      }
      if (!node.clientOnly && node.actionId) {
        onAction({
          actionId: node.actionId,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: JSON.stringify({ path: item.path, [stateKey]: item.path }),
        });
      }
    },
    [node.actionId, node.actionKind, node.clientOnly, node.linkTargetId, onAction, onStateChange, stateKey],
  );

  const toggleDir = React.useCallback((dirPath: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  }, []);

  const renderTreeNodes = (nodes: readonly CompactTreeNode[], depth: number): React.ReactNode =>
    nodes.map((entry) => {
      if (entry.kind === 'dir') {
        const isCollapsed = !trimmedQuery && Boolean(collapsedDirs[entry.path]);
        return (
          <div key={`dir:${entry.path}`} data-sdui-tree-dir={entry.path}>
            <button
              type="button"
              onClick={() => toggleDir(entry.path)}
              style={{ paddingLeft: `${depth * 12 + 8}px` }}
              className="flex h-7 w-full items-center gap-1.5 pr-2 text-left text-[12px] text-foreground/85 tx-fast cursor-pointer select-none hover:bg-accent/55 hover:text-foreground"
            >
              {isCollapsed ? (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <FolderTypeColorIcon
                folderPath={entry.path}
                open={!isCollapsed}
                size={14}
                className="shrink-0"
              />
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{entry.name}</span>
              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {entry.fileCount}
              </span>
            </button>
            {!isCollapsed ? renderTreeNodes(entry.children, depth + 1) : null}
          </div>
        );
      }

      const { item } = entry;
      const isActive = activeFile === item.path;
      const hasStats =
        !item.isBinary &&
        ((item.additions !== undefined && item.additions > 0) ||
          (item.deletions !== undefined && item.deletions > 0));

      return (
        <button
          key={`file:${item.path}`}
          type="button"
          title={item.previousPath ? `${item.previousPath} → ${item.path}` : item.path}
          data-sdui-tree-file={item.path}
          data-selected={isActive ? 'true' : undefined}
          onClick={() => handleSelectFile(item)}
          style={{ paddingLeft: `${depth * 12 + 12}px` }}
          className={cn(
            'group relative flex h-7 w-full items-center gap-1.5 pr-2 text-left text-[12px] tx-fast cursor-pointer select-none',
            isActive ? 'bg-accent font-medium text-foreground' : 'text-foreground/90 hover:bg-accent/50',
          )}
        >
          {isActive ? (
            <span
              data-slot="sdui-file-tree-spine"
              aria-hidden="true"
              className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-[1px] bg-emphasis"
            />
          ) : null}
          <FileTypeColorIcon filePath={item.path} size={14} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{entry.name}</span>
          {item.commentCount && item.commentCount > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
              <MessageSquare className="size-3" strokeWidth={1.75} />
              {item.commentCount}
            </span>
          ) : null}
          {hasStats ? (
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums">
              {item.additions ? (
                <span className="text-[var(--diff-add-fg)]">+{item.additions}</span>
              ) : null}
              {item.deletions ? <span className="text-destructive">-{item.deletions}</span> : null}
            </span>
          ) : null}
          <FileGitStatusBadge status={item.status} filePath={item.path} />
        </button>
      );
    });

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="file_tree"
      className="flex min-h-0 flex-1 flex-col select-none"
    >
      <div className="border-b border-border/60 px-2.5 py-1.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
          <input
            type="search"
            data-sdui-file-tree-filter={node.id}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={filterPlaceholder}
            aria-label={filterPlaceholder}
            className="h-7 w-full rounded-md bg-muted/50 pr-6 pl-7 text-[11.5px] text-foreground placeholder:text-muted-foreground focus:bg-muted/75 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空筛选"
              className="absolute right-1.5 flex size-4 items-center justify-center rounded text-muted-foreground cursor-pointer hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1" role="tree">
        {treeNodes.length > 0 ? (
          renderTreeNodes(treeNodes, 0)
        ) : (
          <div className="px-3 py-4 text-center text-[11.5px] text-muted-foreground">
            {loading ? '正在读取文件清单…' : trimmedQuery ? '未找到匹配的变更文件' : '暂无变更文件'}
          </div>
        )}
      </div>
    </div>
  );
};

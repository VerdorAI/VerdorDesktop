import * as React from 'react';
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { DirectoryEntry__Output } from '@shared/types/index';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons';
import { FileGitStatusBadge } from '@/features/right-side/files/FileGitStatusBadge';
import { useUiStore } from '@/stores/ui.store';
import { cn } from '@/lib/utils';

export function sortFileTreeEntries<T extends Pick<DirectoryEntry__Output, 'isDir' | 'name'>>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => Number(right.isDir) - Number(left.isDir) ||
    left.name.localeCompare(right.name, undefined, { sensitivity: 'base', numeric: true }) ||
    left.name.localeCompare(right.name));
}

export interface FileTreeProps {
  directories: Readonly<Record<string, readonly DirectoryEntry__Output[]>>;
  expanded: string[];
  selectedPath?: string | null;
  revealPath?: string | null;
  revealNonce?: number;
  gitStatusByPath?: ReadonlyMap<string, string>;
  onExpandedChange: (paths: string[]) => void;
  onOpen: (entry: DirectoryEntry__Output) => void;
  /** 双击文件条目时固定该文件为常驻预览标签页。 */
  onPin?: (entry: DirectoryEntry__Output) => void;
  onOpenDiff?: (entry: DirectoryEntry__Output) => void;
  renderActions?: (entry: DirectoryEntry__Output) => React.ReactNode;
  /** 可选自定义行悬停标题（多项目合成树中去除内部前缀）。 */
  getEntryTitle?: (entry: DirectoryEntry__Output) => string;
  /** 可选自定义前导图标渲染（返回 `undefined` 时回退默认文件/目录图标）。 */
  renderLeading?: (entry: DirectoryEntry__Output, expanded: boolean) => React.ReactNode | undefined;
  /** 可选：保持顶层根节点原始顺序而不按名称重排（适用于多挂载项目根节点）。 */
  preserveRootOrder?: boolean;
}

const ROOT = '.';

/** `[Renderer]` 文件树节点前导图标（目录保留 `lucide-react` 折叠箭头 + 彩色语义文件夹，文件走类型彩标）。 */
export function FileTreeEntryLeading({
  isFolder,
  expanded,
  path,
}: {
  readonly isFolder: boolean;
  readonly expanded: boolean;
  readonly path: string;
}) {
  if (!isFolder) {
    return (
      <>
        <span className="w-3 shrink-0" />
        <FileTypeColorIcon filePath={path} size={14} className="shrink-0" />
      </>
    );
  }
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <>
      <Chevron className="size-3 shrink-0" />
      <FolderTypeColorIcon folderPath={path} open={expanded} size={14} className="shrink-0" />
    </>
  );
}

export function FileTree({
  directories,
  expanded,
  selectedPath,
  revealPath,
  revealNonce,
  gitStatusByPath,
  onExpandedChange,
  onOpen,
  onPin,
  onOpenDiff,
  renderActions,
  getEntryTitle,
  renderLeading,
  preserveRootOrder = false,
}: FileTreeProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const lastRevealedKeyRef = React.useRef<string | null>(null);
  const openedDuringClickRef = React.useRef(false);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const data = React.useMemo(() => {
    const items = new Map<string, DirectoryEntry__Output>();
    const children = new Map<string, string[]>();
    for (const [dir, entries] of Object.entries(directories)) {
      const ordered = preserveRootOrder && !dir ? [...entries] : sortFileTreeEntries(entries);
      children.set(dir || ROOT, ordered.map((entry) => {
        items.set(entry.path, entry);
        return entry.path;
      }));
    }
    return { items, children };
  }, [directories, preserveRootOrder]);
  const tree = useTree<DirectoryEntry__Output>({
    rootItemId: ROOT,
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
    state: { expandedItems: expanded },
    setExpandedItems: (update) => onExpandedChange(typeof update === 'function' ? update(expanded) : update),
    dataLoader: {
      getItem: (id) => data.items.get(id) ?? {
        name: id, path: id, isDir: id === ROOT, sizeBytes: '0', modTimeUnixMs: '0', isIgnored: false, gitStatus: '',
      },
      getChildren: (id) => data.children.get(id) ?? [],
    },
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => item.getItemData().isDir,
    onPrimaryAction: (item) => {
      if (!item.isFolder()) {
        openedDuringClickRef.current = true;
        onOpen(item.getItemData());
      }
    },
    scrollToItem: (item) => {
      const index = tree.getItems().findIndex((row) => row.getId() === item.getId());
      if (index >= 0) virtualizer.scrollToIndex(index);
    },
  });
  React.useLayoutEffect(() => tree.rebuildTree(), [data, expanded, tree]);
  const items = tree.getItems();
  const focusedIndex = items.findIndex((item) => item.isFocused());
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight, overscan: 10,
    rangeExtractor: (range) => [...new Set([...defaultRangeExtractor(range), ...(focusedIndex < 0 ? [] : [focusedIndex])])]
      .sort((a, b) => a - b),
  });
  React.useLayoutEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);
  React.useEffect(() => {
    if (!revealPath) {
      lastRevealedKeyRef.current = null;
      return;
    }
    const revealKey = `${revealNonce ?? 0}::${revealPath}`;
    if (lastRevealedKeyRef.current === revealKey) return;
    const index = tree.getItems().findIndex((item) => item.getId() === revealPath);
    if (index >= 0) {
      lastRevealedKeyRef.current = revealKey;
      virtualizer.scrollToIndex(index, { align: 'center' });
      tree.getItems()[index].setFocused();
    }
  }, [revealPath, revealNonce, data, expanded, tree, virtualizer]);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
      <div {...tree.getContainerProps('工作区文件')} style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((row) => {
          const item = items[row.index];
          const entry = item.getItemData();
          const isFolder = item.isFolder();
          const itemProps = item.getProps();
          const rawGitStatus = !isFolder
            ? (gitStatusByPath?.get(entry.path) ?? entry.gitStatus)
            : entry.gitStatus;
          return (
            <div
              {...itemProps}
              key={item.getKey()}
              data-slot="file-tree-row"
              data-entry-path={entry.path}
              data-entry-dir={isFolder ? 'true' : 'false'}
              title={getEntryTitle ? getEntryTitle(entry) : entry.path}
              aria-selected={selectedPath === entry.path}
              onClick={(event) => {
                // 行内独立动作按钮（如 `@` 引用或右侧 Diff Label 胶囊）阻断整行打开。
                const target = event.target as { closest?: (selector: string) => unknown } | null;
                if (typeof target?.closest === 'function' && target.closest('button')) {
                  return;
                }
                openedDuringClickRef.current = false;
                itemProps.onClick?.(event);
                // 兜底保证左主区单击非目录文件行立即触发预览且不与 primaryAction 重复连发。
                if (!isFolder && !openedDuringClickRef.current) {
                  item.setFocused();
                  onOpen(entry);
                }
              }}
              onDoubleClick={(event) => {
                const target = event.target as { closest?: (selector: string) => unknown } | null;
                if (typeof target?.closest === 'function' && target.closest('button')) {
                  return;
                }
                if (!isFolder && onPin) {
                  item.setFocused();
                  onPin(entry);
                }
              }}
              className={cn(
                'group absolute inset-x-0 flex cursor-pointer items-center gap-1.5 pr-2 text-xs outline-none hover:bg-accent/55 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                selectedPath === entry.path && 'bg-accent',
                entry.isIgnored && 'text-muted-foreground/65',
              )}
              style={{ height: row.size, transform: `translateY(${row.start}px)`, paddingLeft: 8 + item.getItemMeta().level * 14 }}
            >
              {renderLeading?.(entry, item.isExpanded()) ?? (
                <FileTreeEntryLeading isFolder={isFolder} expanded={item.isExpanded()} path={entry.path} />
              )}
              <span data-slot="file-tree-entry-name" className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]">{entry.name}</span>
              {renderActions?.(entry)}
              <FileGitStatusBadge
                status={rawGitStatus}
                filePath={isFolder ? undefined : entry.path}
                onClick={!isFolder && onOpenDiff ? () => {
                  item.setFocused();
                  onOpenDiff(entry);
                } : undefined}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

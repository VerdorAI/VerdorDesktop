import * as React from 'react';
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { animate } from 'motion/react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { DirectoryEntry__Output } from '@shared/types/index';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons';
import { FileGitStatusBadge } from '@/features/right-side/files/FileGitStatusBadge';
import { EASE_OUT_EXPO, resolveEffectiveMotionMode } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import { cn } from '@/lib/utils';

// ==============================
// 导出目录排序与逐级滑动寻路纯函数
// ==============================

export function sortFileTreeEntries<T extends Pick<DirectoryEntry__Output, 'isDir' | 'name'>>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => Number(right.isDir) - Number(left.isDir) ||
    left.name.localeCompare(right.name, undefined, { sensitivity: 'base', numeric: true }) ||
    left.name.localeCompare(right.name));
}

/** 计算文件树单步滑动寻路的目标 `scrollTop`（文件夹偏上 1/3 方便展开后预览子项，目标文件垂直居中）。 */
export function computeTreeRevealScrollTop(params: {
  readonly index: number;
  readonly rowHeight: number;
  readonly totalCount: number;
  readonly viewportHeight: number;
  readonly align: 'center' | 'upper-third';
}): number {
  const { index, rowHeight, totalCount, viewportHeight, align } = params;
  if (index < 0 || rowHeight <= 0 || totalCount <= 0 || viewportHeight <= 0) {
    return 0;
  }
  const totalHeight = totalCount * rowHeight;
  const maxScroll = Math.max(0, totalHeight - viewportHeight);
  const anchorRatio = align === 'upper-third' ? 0.3 : 0.5;
  const desired = index * rowHeight - viewportHeight * anchorRatio + rowHeight * anchorRatio;
  return Math.max(0, Math.min(maxScroll, Math.round(desired)));
}

/** 根据单步滚动距离与剩余步骤数计算自适应平滑滚动时长（单位：毫秒）。 */
export function computeRevealScrollDurationMs(distancePx: number, remainingSteps: number): number {
  if (!Number.isFinite(distancePx) || distancePx < 2) {
    return 0;
  }
  const baseMs = 140 + Math.min(distancePx, 1200) * 0.14;
  const paceFactor = remainingSteps >= 4 ? 0.72 : remainingSteps >= 2 ? 0.85 : 1;
  return Math.max(130, Math.min(300, Math.round(baseMs * paceFactor)));
}

/**
 * 合并用户对（可能带逐级寻路遮罩的）展开集发起的增量改动至真实 `expanded` 列表，
 * 确保用户在寻路途中点击其他文件夹时不会误删被暂缓展示的祖先目录。
 */
export function mergeUserExpandedUpdate(
  actualExpanded: readonly string[],
  effectiveExpanded: readonly string[],
  nextEffectiveExpanded: readonly string[],
): string[] {
  const prevEff = new Set(effectiveExpanded);
  const nextEff = new Set(nextEffectiveExpanded);
  const result = new Set(actualExpanded);
  for (const id of nextEff) {
    if (!prevEff.has(id)) {
      result.add(id);
    }
  }
  for (const id of prevEff) {
    if (!nextEff.has(id)) {
      result.delete(id);
    }
  }
  return [...result];
}

// ==============================
// 导出组件属性与节点前导图标
// ==============================

export interface FileTreeProps {
  directories: Readonly<Record<string, readonly DirectoryEntry__Output[]>>;
  expanded: string[];
  selectedPath?: string | null;
  revealPath?: string | null;
  revealNonce?: number;
  /** 本次被动定位触发前原本处于折叠状态的祖先目录 ID（按由浅入深排列），用于逐级滑动展开寻路。 */
  revealCollapsedAncestors?: readonly string[];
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
const FOLDER_STEP_PAUSE_MS = 60;
const REVEAL_WAIT_DATA_TIMEOUT_MS = 1800;
const REVEAL_ARRIVED_HIGHLIGHT_MS = 520;
const EMPTY_REVEAL_ANCESTORS: readonly string[] = [];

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

// ==============================
// 导出 FileTree 组件实现
// ==============================

export function FileTree({
  directories,
  expanded,
  selectedPath,
  revealPath,
  revealNonce,
  revealCollapsedAncestors = EMPTY_REVEAL_ANCESTORS,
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
  const activeScrollAnimRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const revealKey = revealPath ? `${revealNonce ?? 0}::${revealPath}` : null;
  const [stagedReveal, setStagedReveal] = React.useState<{
    readonly key: string | null;
    readonly pendingCollapsed: readonly string[];
  }>({ key: null, pendingCollapsed: EMPTY_REVEAL_ANCESTORS });
  const [steppingFolderPath, setSteppingFolderPath] = React.useState<string | null>(null);
  const [arrivedPath, setArrivedPath] = React.useState<string | null>(null);

  // 新定位请求到达时，在 full 动效档位暂缓展开原本折叠的祖先目录，以便逐级滑动展开。
  if (stagedReveal.key !== revealKey) {
    const initialPending =
      revealKey && effectiveMotionMode === 'full' && revealCollapsedAncestors.length > 0
        ? revealCollapsedAncestors.filter((dir, idx, arr) => dir.length > 0 && arr.indexOf(dir) === idx)
        : EMPTY_REVEAL_ANCESTORS;
    setStagedReveal({ key: revealKey, pendingCollapsed: initialPending });
    if (steppingFolderPath !== null) setSteppingFolderPath(null);
  } else if (effectiveMotionMode !== 'full' && stagedReveal.pendingCollapsed.length > 0) {
    setStagedReveal({ key: revealKey, pendingCollapsed: EMPTY_REVEAL_ANCESTORS });
    if (steppingFolderPath !== null) setSteppingFolderPath(null);
  }

  const effectiveExpanded = React.useMemo(() => {
    if (stagedReveal.pendingCollapsed.length === 0) return expanded;
    const heldBack = new Set(stagedReveal.pendingCollapsed);
    return expanded.filter((id) => !heldBack.has(id));
  }, [expanded, stagedReveal.pendingCollapsed]);

  const stopActiveRevealMotion = React.useCallback((markSettledKey?: string | null) => {
    const anim = activeScrollAnimRef.current;
    activeScrollAnimRef.current = null;
    if (anim) {
      if (typeof anim.cancel === 'function') {
        anim.cancel();
      } else {
        anim.stop();
      }
    }
    if (markSettledKey) {
      lastRevealedKeyRef.current = markSettledKey;
    }
    setSteppingFolderPath(null);
    setStagedReveal((prev) =>
      prev.pendingCollapsed.length > 0
        ? { key: prev.key, pendingCollapsed: EMPTY_REVEAL_ANCESTORS }
        : prev,
    );
  }, []);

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
    state: { expandedItems: effectiveExpanded },
    setExpandedItems: (update) => {
      const nextEffective = typeof update === 'function' ? update(effectiveExpanded) : update;
      if (stagedReveal.pendingCollapsed.length > 0) {
        stopActiveRevealMotion(revealKey);
        onExpandedChange(mergeUserExpandedUpdate(expanded, effectiveExpanded, nextEffective));
        return;
      }
      onExpandedChange(nextEffective);
    },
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
  React.useLayoutEffect(() => tree.rebuildTree(), [data, effectiveExpanded, tree]);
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

  // 落位到达柔光提示自动淡出清理。
  React.useEffect(() => {
    if (!arrivedPath) return;
    const timer = setTimeout(() => setArrivedPath(null), REVEAL_ARRIVED_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [arrivedPath]);

  // 逐级平滑滑动寻路编排：先滑向首个折叠祖先并展开，再继续滑向下一层，直至居中聚焦目标文件。
  React.useEffect(() => {
    if (!revealPath || !revealKey) {
      lastRevealedKeyRef.current = null;
      setSteppingFolderPath(null);
      return;
    }
    if (lastRevealedKeyRef.current === revealKey) return;

    const pendingCollapsed = stagedReveal.key === revealKey ? stagedReveal.pendingCollapsed : EMPTY_REVEAL_ANCESTORS;
    const isFolderStep = pendingCollapsed.length > 0;
    const stepTargetId = isFolderStep ? pendingCollapsed[0] : revealPath;
    const currentItems = tree.getItems();
    const index = currentItems.findIndex((item) => item.getId() === stepTargetId);

    if (index < 0) {
      // 目标层目录仍在异步拉取时温和等待，超时后释放全部遮罩防永久停留在折叠态。
      const fallbackTimer = setTimeout(() => {
        if (isFolderStep) {
          setStagedReveal((prev) =>
            prev.key === revealKey
              ? { key: prev.key, pendingCollapsed: EMPTY_REVEAL_ANCESTORS }
              : prev,
          );
        }
      }, REVEAL_WAIT_DATA_TIMEOUT_MS);
      return () => clearTimeout(fallbackTimer);
    }

    const scrollEl = scrollRef.current;
    const canAnimateScroll =
      effectiveMotionMode === 'full' && Boolean(scrollEl) && (scrollEl?.clientHeight ?? 0) > 0;

    if (!canAnimateScroll || !scrollEl) {
      if (isFolderStep) {
        setStagedReveal({ key: revealKey, pendingCollapsed: EMPTY_REVEAL_ANCESTORS });
        return;
      }
      lastRevealedKeyRef.current = revealKey;
      setSteppingFolderPath(null);
      virtualizer.scrollToIndex(index, { align: 'center' });
      currentItems[index]?.setFocused();
      return;
    }

    let cancelled = false;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;
    const targetTop = computeTreeRevealScrollTop({
      index,
      rowHeight,
      totalCount: currentItems.length,
      viewportHeight: scrollEl.clientHeight,
      align: isFolderStep ? 'upper-third' : 'center',
    });
    const startTop = scrollEl.scrollTop;
    const durationMs = computeRevealScrollDurationMs(
      Math.abs(targetTop - startTop),
      pendingCollapsed.length + 1,
    );

    const onUserInterrupt = () => {
      if (cancelled) return;
      cancelled = true;
      if (pauseTimer !== null) {
        clearTimeout(pauseTimer);
        pauseTimer = null;
      }
      stopActiveRevealMotion(revealKey);
    };

    scrollEl.addEventListener('wheel', onUserInterrupt, { passive: true });
    scrollEl.addEventListener('pointerdown', onUserInterrupt, { passive: true });
    scrollEl.addEventListener('touchstart', onUserInterrupt, { passive: true });

    const finishStep = () => {
      if (cancelled) return;
      activeScrollAnimRef.current = null;
      if (isFolderStep) {
        setSteppingFolderPath(stepTargetId);
        pauseTimer = setTimeout(() => {
          if (cancelled) return;
          setSteppingFolderPath(null);
          setStagedReveal((prev) =>
            prev.key === revealKey
              ? { key: prev.key, pendingCollapsed: prev.pendingCollapsed.slice(1) }
              : prev,
          );
        }, FOLDER_STEP_PAUSE_MS);
      } else {
        lastRevealedKeyRef.current = revealKey;
        setSteppingFolderPath(null);
        currentItems[index]?.setFocused();
        setArrivedPath(revealPath);
      }
    };

    if (durationMs <= 0) {
      scrollEl.scrollTop = targetTop;
      finishStep();
    } else {
      const controls = animate(startTop, targetTop, {
        duration: durationMs / 1000,
        ease: EASE_OUT_EXPO,
        onUpdate: (latest) => {
          if (!cancelled) {
            scrollEl.scrollTop = latest;
          }
        },
      });
      activeScrollAnimRef.current = controls;
      void controls.then(finishStep, finishStep);
    }

    return () => {
      cancelled = true;
      if (pauseTimer !== null) {
        clearTimeout(pauseTimer);
      }
      const anim = activeScrollAnimRef.current;
      activeScrollAnimRef.current = null;
      if (anim) {
        if (typeof anim.cancel === 'function') {
          anim.cancel();
        } else {
          anim.stop();
        }
      }
      scrollEl.removeEventListener('wheel', onUserInterrupt);
      scrollEl.removeEventListener('pointerdown', onUserInterrupt);
      scrollEl.removeEventListener('touchstart', onUserInterrupt);
    };
  }, [
    revealPath,
    revealKey,
    stagedReveal,
    data,
    effectiveExpanded,
    effectiveMotionMode,
    rowHeight,
    stopActiveRevealMotion,
    tree,
    virtualizer,
  ]);

  return (
    <div ref={scrollRef} data-slot="file-tree-scroll" className="min-h-0 flex-1 overflow-auto">
      <div {...tree.getContainerProps('工作区文件')} style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((row) => {
          const item = items[row.index];
          const entry = item.getItemData();
          const isFolder = item.isFolder();
          const itemProps = item.getProps();
          const rawGitStatus = !isFolder
            ? (gitStatusByPath?.get(entry.path) ?? entry.gitStatus)
            : entry.gitStatus;
          const isSteppingFolder = isFolder && steppingFolderPath === entry.path;
          const isRevealArrived = !isFolder && arrivedPath === entry.path;
          return (
            <div
              {...itemProps}
              key={item.getKey()}
              data-slot="file-tree-row"
              data-entry-path={entry.path}
              data-entry-dir={isFolder ? 'true' : 'false'}
              data-reveal-stepping={isSteppingFolder ? 'true' : undefined}
              data-reveal-arrived={isRevealArrived ? 'true' : undefined}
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
                'group absolute inset-x-0 flex cursor-pointer items-center gap-1.5 pr-2 text-xs outline-none tx-fast hover:bg-accent/55 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                selectedPath === entry.path && 'bg-accent',
                isSteppingFolder && 'bg-accent/70 ring-1 ring-inset ring-primary/30',
                isRevealArrived && 'bg-primary/12 ring-1 ring-inset ring-primary/40',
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

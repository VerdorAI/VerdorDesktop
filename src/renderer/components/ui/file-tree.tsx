import * as React from 'react';
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { animate } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import type { DirectoryEntry__Output } from '@shared/types/index';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons';
import { shouldSuppressLabelDragClick } from '@/components/label-drag';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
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
  /** 可选：文件/目录行 `onPointerDown` 回调（用于接入统一物理 Label 拖拽）。 */
  onEntryPointerDown?: (
    event: React.PointerEvent<HTMLElement>,
    entry: DirectoryEntry__Output,
  ) => void;
  /** 可选：当前正被物理拎起拖拽的条目路径（用于原位淡化占位）。 */
  draggingEntryPath?: string | null;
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
  return (
    <>
      <ChevronRight
        className={cn(
          'size-3 shrink-0 transition-transform duration-150 ease-out',
          expanded && 'rotate-90',
        )}
      />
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
  onEntryPointerDown,
  draggingEntryPath,
}: FileTreeProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const lastRevealedKeyRef = React.useRef<string | null>(null);
  const openedDuringClickRef = React.useRef(false);
  const activeScrollAnimRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const hoverPlate = useHoverPlate();

  const revealKey = revealPath ? `${revealNonce ?? 0}::${revealPath}` : null;
  const [stagedReveal, setStagedReveal] = React.useState<{
    readonly key: string | null;
    readonly pendingCollapsed: readonly string[];
  }>({ key: null, pendingCollapsed: EMPTY_REVEAL_ANCESTORS });
  const [steppingFolderPath, setSteppingFolderPath] = React.useState<string | null>(null);
  const [arrivedPath, setArrivedPath] = React.useState<string | null>(null);
  // 统一文件夹展开/收起抽屉推拉动画状态（打开时真实推开下方兄弟行，关闭时真实拉回下方兄弟行，大小目录 100% 一致）。
  interface FolderDrawerAnim {
    readonly seq: number;
    readonly direction: 'open' | 'close';
    readonly folderId: string;
    readonly folderIdx: number;
    readonly lastDescIdx: number;
    readonly fullSpanPx: number;
    readonly visualSpanPx: number;
    readonly extraSiblingIndices: readonly number[];
  }
  const [drawerAnim, setDrawerAnim] = React.useState<FolderDrawerAnim | null>(null);
  const drawerAnimRef = React.useRef<FolderDrawerAnim | null>(null);
  drawerAnimRef.current = drawerAnim;
  const drawerSeqRef = React.useRef(0);
  const drawerControlsRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const treeContentRef = React.useRef<HTMLDivElement | null>(null);
  const rowElementsRef = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const prevExpandedForDrawerRef = React.useRef<Set<string> | null>(null);
  const pendingColdExpandRef = React.useRef<{ readonly folderId: string; readonly ts: number } | null>(null);
  const itemsSnapshotRef = React.useRef<
    readonly { readonly id: string; readonly level: number }[]
  >([]);

  const resetRowInlineDrawerStyles = React.useCallback((curRowHeight: number, totalHeightPx?: number) => {
    for (const [idx, el] of rowElementsRef.current.entries()) {
      el.style.transform = `translateY(${idx * curRowHeight}px)`;
      el.style.opacity = '';
      el.style.clipPath = '';
      el.style.pointerEvents = '';
    }
    if (treeContentRef.current && totalHeightPx !== undefined) {
      treeContentRef.current.style.height = `${totalHeightPx}px`;
    }
  }, []);

  const stopDrawerAnim = React.useCallback(
    (curRowHeight: number) => {
      const ctrl = drawerControlsRef.current;
      drawerControlsRef.current = null;
      if (ctrl) {
        if (typeof ctrl.cancel === 'function') ctrl.cancel();
        else ctrl.stop();
      }
      resetRowInlineDrawerStyles(curRowHeight);
      if (drawerAnimRef.current !== null) {
        drawerAnimRef.current = null;
        setDrawerAnim(null);
      }
    },
    [resetRowInlineDrawerStyles],
  );

  React.useEffect(() => {
    return () => {
      const ctrl = drawerControlsRef.current;
      drawerControlsRef.current = null;
      if (ctrl) {
        if (typeof ctrl.cancel === 'function') ctrl.cancel();
        else ctrl.stop();
      }
    };
  }, []);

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
    const heldBack =
      stagedReveal.pendingCollapsed.length > 0 ? new Set(stagedReveal.pendingCollapsed) : null;
    const base = heldBack ? expanded.filter((id) => !heldBack.has(id)) : expanded;
    if (
      drawerAnim &&
      drawerAnim.direction === 'close' &&
      !heldBack?.has(drawerAnim.folderId) &&
      !base.includes(drawerAnim.folderId)
    ) {
      return [...base, drawerAnim.folderId];
    }
    return base;
  }, [expanded, stagedReveal.pendingCollapsed, drawerAnim]);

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
  const buildDrawerAnimForFolder = React.useCallback(
    (
      direction: 'open' | 'close',
      folderId: string,
      snapshot: readonly { readonly id: string; readonly level: number }[],
    ): FolderDrawerAnim | null => {
      const folderIdx = snapshot.findIndex((it) => it.id === folderId);
      if (folderIdx < 0) return null;
      const folderLevel = snapshot[folderIdx]!.level;
      let lastDescIdx = folderIdx;
      for (let i = folderIdx + 1; i < snapshot.length; i += 1) {
        if (snapshot[i]!.level <= folderLevel) break;
        lastDescIdx = i;
      }
      const descCount = lastDescIdx - folderIdx;
      if (descCount <= 0) return null;

      const viewportH = Math.max(scrollRef.current?.clientHeight || 420, rowHeight * 8);
      const fullSpanPx = descCount * rowHeight;
      const visualSpanPx = Math.min(fullSpanPx, viewportH);
      // 大文件夹展开/收起时，临时保活下方紧邻兄弟行，确保它们能被真实平滑推出视口底部或从视口底部平滑拉回。
      const visibleRows = Math.ceil(viewportH / Math.max(1, rowHeight)) + 4;
      const extraSiblingIndices: number[] = [];
      for (
        let idx = lastDescIdx + 1;
        idx < snapshot.length && extraSiblingIndices.length < visibleRows;
        idx += 1
      ) {
        extraSiblingIndices.push(idx);
      }

      return {
        seq: ++drawerSeqRef.current,
        direction,
        folderId,
        folderIdx,
        lastDescIdx,
        fullSpanPx,
        visualSpanPx,
        extraSiblingIndices,
      };
    },
    [rowHeight],
  );

  const tree = useTree<DirectoryEntry__Output>({
    rootItemId: ROOT,
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
    state: { expandedItems: effectiveExpanded },
    setExpandedItems: (update) => {
      const nextEffective = typeof update === 'function' ? update(effectiveExpanded) : update;
      const closingId = drawerAnimRef.current?.direction === 'close' ? drawerAnimRef.current.folderId : null;
      const sanitizedNext = closingId
        ? nextEffective.filter((id) => id !== closingId)
        : nextEffective;

      // 在同一次交互批处理中提前启动收起抽屉状态，确保子项一帧都不提前卸载，下方兄弟行从原位零跳变平滑拉回。
      if (effectiveMotionMode !== 'off' && stagedReveal.pendingCollapsed.length === 0) {
        const nextSet = new Set(sanitizedNext);
        const collapsedIds = expanded.filter((id) => !nextSet.has(id));
        if (collapsedIds.length === 1) {
          const anim = buildDrawerAnimForFolder('close', collapsedIds[0]!, itemsSnapshotRef.current);
          if (anim) {
            const prevCtrl = drawerControlsRef.current;
            drawerControlsRef.current = null;
            if (prevCtrl) {
              if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
              else prevCtrl.stop();
            }
            drawerAnimRef.current = anim;
            setDrawerAnim(anim);
          }
        }
      }

      if (stagedReveal.pendingCollapsed.length > 0) {
        stopActiveRevealMotion(revealKey);
        onExpandedChange(mergeUserExpandedUpdate(expanded, effectiveExpanded, sanitizedNext));
        return;
      }
      onExpandedChange(sanitizedNext);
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
    rangeExtractor: (range) => {
      const base = defaultRangeExtractor(range);
      const extra = drawerAnim?.extraSiblingIndices ?? [];
      if (focusedIndex < 0 && extra.length === 0) return base;
      const merged = new Set(base);
      if (focusedIndex >= 0 && focusedIndex < items.length) merged.add(focusedIndex);
      for (const idx of extra) {
        if (idx >= 0 && idx < items.length) merged.add(idx);
      }
      return [...merged].sort((a, b) => a - b);
    },
  });
  React.useLayoutEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  // 监测目录展开（含首次点击冷目录异步返回子项），在 tree.rebuildTree() 之后同步读取最新树节点并启动抽屉推开动画。
  React.useLayoutEffect(() => {
    const currentSnapshot = tree.getItems().map((it) => ({
      id: it.getId(),
      level: it.getItemMeta().level,
    }));
    const prevSnapshot = itemsSnapshotRef.current;
    itemsSnapshotRef.current = currentSnapshot;

    const prevSet = prevExpandedForDrawerRef.current;
    const nextSet = new Set(expanded);
    prevExpandedForDrawerRef.current = nextSet;

    if (!prevSet) {
      return;
    }

    if (effectiveMotionMode === 'off') {
      hoverPlate.hide();
      pendingColdExpandRef.current = null;
      stopDrawerAnim(rowHeight);
      return;
    }

    const newlyOpened: string[] = [];
    for (const id of nextSet) {
      if (!prevSet.has(id)) newlyOpened.push(id);
    }

    const newlyClosed: string[] = [];
    for (const id of prevSet) {
      if (!nextSet.has(id)) newlyClosed.push(id);
    }

    // 外部直接触发收起（例如未走 setExpandedItems 的受控变更）：回退用上一帧快照保活并播收起动画
    if (
      newlyClosed.length === 1 &&
      newlyOpened.length === 0 &&
      !(drawerAnimRef.current?.direction === 'close' && drawerAnimRef.current.folderId === newlyClosed[0])
    ) {
      const anim = buildDrawerAnimForFolder('close', newlyClosed[0]!, prevSnapshot);
      if (anim) {
        const prevCtrl = drawerControlsRef.current;
        drawerControlsRef.current = null;
        if (prevCtrl) {
          if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
          else prevCtrl.stop();
        }
        drawerAnimRef.current = anim;
        setDrawerAnim(anim);
        return;
      }
    }

    if (newlyOpened.length === 1) {
      const targetFolder = newlyOpened[0]!;
      const anim = buildDrawerAnimForFolder('open', targetFolder, currentSnapshot);
      if (anim) {
        pendingColdExpandRef.current = null;
        const prevCtrl = drawerControlsRef.current;
        drawerControlsRef.current = null;
        if (prevCtrl) {
          if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
          else prevCtrl.stop();
        }
        drawerAnimRef.current = anim;
        setDrawerAnim(anim);
        return;
      }
      // 冷目录数据尚在异步读取：记下待触发标记，数据到达后立即补播推开动画
      pendingColdExpandRef.current = { folderId: targetFolder, ts: Date.now() };
      return;
    }

    // 冷目录子项异步到达：立即启动推开动画
    const pendingCold = pendingColdExpandRef.current;
    if (pendingCold) {
      if (!nextSet.has(pendingCold.folderId) || Date.now() - pendingCold.ts > 1600) {
        pendingColdExpandRef.current = null;
      } else {
        const anim = buildDrawerAnimForFolder('open', pendingCold.folderId, currentSnapshot);
        if (anim) {
          pendingColdExpandRef.current = null;
          const prevCtrl = drawerControlsRef.current;
          drawerControlsRef.current = null;
          if (prevCtrl) {
            if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
            else prevCtrl.stop();
          }
          drawerAnimRef.current = anim;
          setDrawerAnim(anim);
        }
      }
    }
  }, [expanded, data, effectiveMotionMode, rowHeight, tree, buildDrawerAnimForFolder, stopDrawerAnim]);

  // 120fps 零 React 重渲染驱动：卷帘裁切揭开/收拢子项 + 同步推开/拉回下方兄弟行 + 同步平滑归位容器高度与 scrollTop。
  React.useLayoutEffect(() => {
    if (!drawerAnim) {
      // 等关闭动画卸载完子项、React 重排完真实 row.index 之后再统一清空残留内联样式，彻底消除终态回闪 1 帧！
      resetRowInlineDrawerStyles(rowHeight, items.length * rowHeight);
      return;
    }
    hoverPlate.hide();
    const anim = drawerAnim;
    const folderBottomY = (anim.folderIdx + 1) * rowHeight;
    const isReduced = effectiveMotionMode === 'reduced';
    const isOpen = anim.direction === 'open';
    const scrollEl = scrollRef.current;
    const contentEl = treeContentRef.current;
    const viewportH = scrollEl?.clientHeight || 0;
    const expandedTotalHeight = items.length * rowHeight;
    const closedTotalHeight = Math.max(0, expandedTotalHeight - anim.fullSpanPx);
    const startScrollTop = scrollEl?.scrollTop ?? 0;
    const maxClosedScrollTop = Math.max(0, closedTotalHeight - viewportH);
    const needsScrollPullBack = !isOpen && !isReduced && startScrollTop > maxClosedScrollTop;
    const startHeightForClose = Math.max(
      expandedTotalHeight,
      startScrollTop + viewportH,
    );

    const applyFrame = (p: number) => {
      const clampedP = Math.max(0, Math.min(1, p));
      const revealedPx = clampedP * anim.visualSpanPx;
      const curtainBottomY = folderBottomY + revealedPx;
      const slightSlidePx = isReduced ? 0 : -(1 - clampedP) * Math.min(8, rowHeight * 0.28);

      // 关闭时同步平滑归回 scrollTop 与内容高度，防止折叠后滚动条消失或 maxScroll 收缩造成最后 1 帧猛跳。
      if (!isOpen && !isReduced) {
        if (needsScrollPullBack && scrollEl) {
          scrollEl.scrollTop =
            maxClosedScrollTop + (startScrollTop - maxClosedScrollTop) * clampedP;
        }
        if (contentEl) {
          const targetHeight =
            closedTotalHeight + (startHeightForClose - closedTotalHeight) * clampedP;
          contentEl.style.height = `${Math.max(closedTotalHeight, Math.round(targetHeight))}px`;
        }
      }

      for (const [idx, el] of rowElementsRef.current.entries()) {
        const rowStart = idx * rowHeight;
        if (idx <= anim.folderIdx) {
          el.style.transform = `translateY(${rowStart}px)`;
          el.style.opacity = '';
          el.style.clipPath = '';
          el.style.pointerEvents = '';
        } else if (idx <= anim.lastDescIdx) {
          el.style.pointerEvents = isOpen ? '' : 'none';
          if (isReduced) {
            el.style.transform = `translateY(${rowStart}px)`;
            el.style.opacity = clampedP.toFixed(3);
            el.style.clipPath = '';
          } else {
            const visualY = rowStart + slightSlidePx;
            if (rowStart >= curtainBottomY) {
              el.style.transform = `translateY(${visualY.toFixed(1)}px)`;
              el.style.opacity = '0';
              el.style.clipPath = 'inset(0 0 100% 0)';
            } else {
              const topClip = Math.max(0, folderBottomY - visualY);
              const bottomClip = Math.max(0, visualY + rowHeight - curtainBottomY);
              const visRatio = Math.max(0, Math.min(1, (curtainBottomY - rowStart) / rowHeight));
              el.style.transform = `translateY(${visualY.toFixed(1)}px)`;
              el.style.opacity = (0.2 + 0.8 * visRatio).toFixed(3);
              el.style.clipPath =
                topClip > 0.5 || bottomClip > 0.5
                  ? `inset(${topClip.toFixed(1)}px 0 ${bottomClip.toFixed(1)}px 0)`
                  : '';
            }
          }
        } else {
          // 下方兄弟行：p=0 时精准停在折叠位，p=1 时被真实推开（或随 p: 1->0 真实向上拉回至 0px 误差落位）
          const closedStart = rowStart - anim.fullSpanPx;
          const visualY = isReduced ? rowStart : closedStart + revealedPx;
          el.style.transform = `translateY(${visualY.toFixed(1)}px)`;
          el.style.opacity = '';
          el.style.clipPath = '';
          el.style.pointerEvents = '';
        }
      }
    };

    const startP = isOpen ? 0 : 1;
    const endP = isOpen ? 1 : 0;
    // 在浏览器绘制第一帧前同步写入起点几何位置，彻底杜绝首帧闪烁与跳变
    applyFrame(startP);

    let finished = false;
    const durationSec = isReduced
      ? 0.11
      : Math.max(0.18, Math.min(0.26, 0.17 + anim.visualSpanPx * 0.00016));

    const finish = () => {
      if (finished) return;
      finished = true;
      drawerControlsRef.current = null;
      // 打开态立即归位；关闭态保持 p=0 终态样式直到下方 !drawerAnim 的 useLayoutEffect 在子项卸载后同步清理，杜绝回闪 1 帧！
      if (isOpen) {
        resetRowInlineDrawerStyles(rowHeight, expandedTotalHeight);
      } else {
        applyFrame(0);
      }
      setDrawerAnim((prev) => (prev && prev.seq === anim.seq ? null : prev));
    };

    const controls = animate(startP, endP, {
      duration: durationSec,
      ease: EASE_OUT_EXPO,
      onUpdate: applyFrame,
    });
    drawerControlsRef.current = controls;
    void controls.then(finish, finish);

    const onWheelInterrupt = () => {
      if (finished) return;
      if (typeof controls.cancel === 'function') controls.cancel();
      else controls.stop();
      finish();
    };
    scrollEl?.addEventListener('wheel', onWheelInterrupt, { passive: true });

    return () => {
      const wasFinished = finished;
      finished = true;
      scrollEl?.removeEventListener('wheel', onWheelInterrupt);
      if (drawerControlsRef.current === controls) {
        drawerControlsRef.current = null;
      }
      if (typeof controls.cancel === 'function') controls.cancel();
      else controls.stop();
      // 仅在被新动画打断或组件卸载时才清理，正常关闭结束交给 !drawerAnim 分支在子项移除后再清
      if (isOpen || !wasFinished) {
        resetRowInlineDrawerStyles(rowHeight, expandedTotalHeight);
      }
    };
  }, [drawerAnim, effectiveMotionMode, rowHeight, resetRowInlineDrawerStyles]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollRef}
      data-slot="file-tree-scroll"
      onMouseLeave={hoverPlate.hide}
      style={{ scrollbarGutter: 'stable' }}
      className="min-h-0 flex-1 overflow-auto"
    >
      {(() => {
        const containerProps = tree.getContainerProps('工作区文件');
        const rawContainerRef = (containerProps as { ref?: React.Ref<HTMLDivElement> }).ref;
        return (
          <div
            {...containerProps}
            ref={(node) => {
              if (typeof rawContainerRef === 'function') {
                rawContainerRef(node);
              } else if (rawContainerRef && typeof rawContainerRef === 'object' && 'current' in rawContainerRef) {
                (rawContainerRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
              }
              treeContentRef.current = node;
              hoverPlate.containerRef.current = node;
            }}
            style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
          >
            <div
              ref={hoverPlate.plateRef}
              data-slot="file-tree-hover-plate"
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
            />
        {virtualItems.map((row) => {
          const item = items[row.index];
          const entry = item.getItemData();
          const isFolder = item.isFolder();
          const itemProps = item.getProps();
          const isClosingFolder =
            drawerAnim?.direction === 'close' && drawerAnim.folderId === entry.path;
          const isVisuallyExpanded = item.isExpanded() && !isClosingFolder;
          const rawGitStatus = !isFolder
            ? (gitStatusByPath?.get(entry.path) ?? entry.gitStatus)
            : entry.gitStatus;
          const isSteppingFolder = isFolder && steppingFolderPath === entry.path;
          const isRevealArrived = !isFolder && arrivedPath === entry.path;
          const isDraggingEntry = Boolean(draggingEntryPath && draggingEntryPath === entry.path);
          return (
            <div
              {...itemProps}
              key={item.getKey()}
              ref={(node) => {
                const rawRef = (itemProps as { ref?: React.Ref<HTMLDivElement> }).ref;
                if (typeof rawRef === 'function') {
                  rawRef(node);
                } else if (rawRef && typeof rawRef === 'object' && 'current' in rawRef) {
                  (rawRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
                }
                if (node) {
                  rowElementsRef.current.set(row.index, node);
                } else {
                  rowElementsRef.current.delete(row.index);
                }
              }}
              data-slot="file-tree-row"
              data-entry-path={entry.path}
              data-entry-dir={isFolder ? 'true' : 'false'}
              data-reveal-stepping={isSteppingFolder ? 'true' : undefined}
              data-reveal-arrived={isRevealArrived ? 'true' : undefined}
              data-label-dragging-source={isDraggingEntry ? 'true' : undefined}
              title={getEntryTitle ? getEntryTitle(entry) : entry.path}
              aria-selected={selectedPath === entry.path}
              onMouseEnter={(event) => {
                if (effectiveMotionMode !== 'off' && !drawerAnimRef.current) {
                  hoverPlate.moveTo(event.currentTarget);
                }
              }}
              onPointerDown={
                onEntryPointerDown
                  ? (event) => {
                      const target = event.target as { closest?: (selector: string) => unknown } | null;
                      if (typeof target?.closest === 'function' && target.closest('button')) {
                        return;
                      }
                      onEntryPointerDown(event, entry);
                    }
                  : undefined
              }
              onClick={(event) => {
                if (shouldSuppressLabelDragClick()) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                // 行内独立动作按钮（如 `@` 引用或右侧 Diff Label 胶囊）阻断整行打开。
                const target = event.target as { closest?: (selector: string) => unknown } | null;
                if (typeof target?.closest === 'function' && target.closest('button')) {
                  return;
                }
                // 若用户反手再次点击正在收拢过渡中的目录，立刻取消收起并重新展开
                if (isFolder && isClosingFolder) {
                  stopDrawerAnim(rowHeight);
                  if (!expanded.includes(entry.path)) {
                    onExpandedChange([...expanded, entry.path]);
                  }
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
                if (shouldSuppressLabelDragClick()) return;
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
                'group absolute inset-x-0 flex cursor-pointer items-center gap-1.5 pr-2 text-xs outline-none transition-[background-color,color,opacity] duration-150 ease-out focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                effectiveMotionMode === 'off' && 'hover:bg-accent/55',
                selectedPath === entry.path && 'bg-accent',
                isSteppingFolder && 'bg-accent/70 ring-1 ring-inset ring-primary/30',
                isRevealArrived && 'bg-primary/12 ring-1 ring-inset ring-primary/40',
                isDraggingEntry && 'opacity-45',
                entry.isIgnored && 'text-muted-foreground/65',
              )}
              style={{
                height: row.size,
                transform: `translateY(${row.start}px)`,
                paddingLeft: 8 + item.getItemMeta().level * 14,
              }}
            >
              {renderLeading?.(entry, isVisuallyExpanded) ?? (
                <FileTreeEntryLeading isFolder={isFolder} expanded={isVisuallyExpanded} path={entry.path} />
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
        );
      })()}
    </div>
  );
}

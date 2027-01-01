/**
 * `[Renderer]` 基于 `@headless-tree/react` 与 `@tanstack/react-virtual` 的虚拟化文件树与逐级滑动寻路原语（`design/0010`、`design/0029`、`spec/0011`）。
 */

import * as React from 'react';
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { animate } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import type { DirectoryEntry__Output } from '@shared/types/index';
import { FileTypeColorIcon, FolderTypeColorIcon } from '@/components/icons';
import { shouldSuppressLabelDragClick } from '@/components/label-drag';
import { useHorizontalRailFade } from '@/components/ui/useHorizontalRailFade';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { FileGitStatusBadge, normalizeFileGitStatus } from '@/features/right-side/files/FileGitStatusBadge';
import {
  computeHorizontalScrollContentWidth,
  estimateMonospaceTextWidth,
} from '@/features/right-side/files/fileTreeLayout';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { EASE_OUT_EXPO, resolveEffectiveMotionMode } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import { cn } from '@/lib/utils';

// ==============================
// 导出目录排序与逐级滑动寻路纯函数
// ==============================

/** 按「目录优先、自然数值序不区分大小写」规则对同级目录条目进行稳定排序。 */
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

/** 扁平可见文件树节点（与 `@headless-tree/core` 同源 DFS 顺序）。 */
export interface FileTreeFlatNode {
  readonly id: string;
  readonly level: number;
}

/** 单个文件夹展开/收起抽屉推拉动画的精确几何与身份契约（`BUG 0132`）。 */
export interface FolderDrawerAnimPlan {
  readonly direction: 'open' | 'close';
  readonly folderId: string;
  readonly folderIdx: number;
  readonly lastDescIdx: number;
  readonly descendantIds: ReadonlySet<string>;
  readonly expectedTotalCount: number;
  readonly fullSpanPx: number;
  readonly visualSpanPx: number;
  readonly extraSiblingIndices: readonly number[];
}

/**
 * 纯函数推导受控 `expandedIds` 对应的最新扁平可见树快照，
 * 彻底避免依赖滞后一拍或残留已卸载内层子项的过期 `itemsSnapshotRef`（`BUG 0132`）。
 */
export function computeVisibleTreeSnapshot(
  childrenMap: ReadonlyMap<string, readonly string[]>,
  rootId: string,
  expandedIds: readonly string[],
): FileTreeFlatNode[] {
  const expandedSet = new Set(expandedIds);
  const result: FileTreeFlatNode[] = [];
  const visit = (parentId: string, level: number) => {
    const kids = childrenMap.get(parentId);
    if (!kids) return;
    for (const childId of kids) {
      result.push({ id: childId, level });
      if (expandedSet.has(childId)) {
        visit(childId, level + 1);
      }
    }
  };
  visit(rootId, 0);
  return result;
}

/**
 * 基于精确扁平可见树快照计算文件夹抽屉动画的真实后代集合与推拉跨度；
 * 以稳定 `descendantIds` 集合锁定参与卷帘裁切的后代行，杜绝越界波及外层兄弟行（`BUG 0132`）。
 */
export function buildFolderDrawerAnimPlan(params: {
  readonly direction: 'open' | 'close';
  readonly folderId: string;
  readonly snapshot: readonly FileTreeFlatNode[];
  readonly rowHeight: number;
  readonly viewportHeight: number;
}): FolderDrawerAnimPlan | null {
  const { direction, folderId, snapshot, rowHeight, viewportHeight } = params;
  const folderIdx = snapshot.findIndex((it) => it.id === folderId);
  if (folderIdx < 0) return null;
  const folderLevel = snapshot[folderIdx]!.level;
  const descendantIds = new Set<string>();
  let lastDescIdx = folderIdx;
  for (let i = folderIdx + 1; i < snapshot.length; i += 1) {
    const node = snapshot[i]!;
    if (node.level <= folderLevel) break;
    descendantIds.add(node.id);
    lastDescIdx = i;
  }
  const descCount = descendantIds.size;
  if (descCount <= 0) return null;

  const safeViewportH = Math.max(viewportHeight || 420, rowHeight * 8);
  const fullSpanPx = descCount * rowHeight;
  const visualSpanPx = Math.min(fullSpanPx, safeViewportH);
  const visibleRows = Math.ceil(safeViewportH / Math.max(1, rowHeight)) + 4;
  const extraSiblingIndices: number[] = [];
  for (
    let idx = lastDescIdx + 1;
    idx < snapshot.length && extraSiblingIndices.length < visibleRows;
    idx += 1
  ) {
    extraSiblingIndices.push(idx);
  }

  return {
    direction,
    folderId,
    folderIdx,
    lastDescIdx,
    descendantIds,
    expectedTotalCount: snapshot.length,
    fullSpanPx,
    visualSpanPx,
    extraSiblingIndices,
  };
}

/**
 * 依据节点稳定 `id` 与当前索引判定某行在抽屉推拉动画中的角色（`BUG 0132`）：
 * 仅命中 `anim.descendantIds` 的真实后代会被卷帘裁切，外层兄弟行永不会被误裁切。
 */
export function classifyRowForDrawerAnim(
  id: string,
  index: number,
  anim: Pick<FolderDrawerAnimPlan, 'folderId' | 'folderIdx' | 'lastDescIdx' | 'descendantIds'>,
): 'above' | 'descendant' | 'sibling' {
  if (id === anim.folderId || index <= anim.folderIdx) {
    return 'above';
  }
  if (anim.descendantIds.has(id)) {
    return 'descendant';
  }
  if (index > anim.lastDescIdx) {
    return 'sibling';
  }
  return 'above';
}

// ==============================
// 导出组件属性与节点前导图标
// ==============================

/** {@link FileTree} 组件输入属性。 */
export interface FileTreeProps {
  /** 按目录相对路径缓存的子条目映射表。 */
  directories: Readonly<Record<string, readonly DirectoryEntry__Output[]>>;
  /** 当前展开的目录路径列表。 */
  expanded: string[];
  /** 当前高亮选中的文件或目录路径。 */
  selectedPath?: string | null;
  /** 外部被动请求定位并逐级展开的目标路径。 */
  revealPath?: string | null;
  /** 递增以重新触发同一 `revealPath` 的定位滚动与闪光高亮。 */
  revealNonce?: number;
  /** 本次被动定位触发前原本处于折叠状态的祖先目录 ID（按由浅入深排列），用于逐级滑动展开寻路。 */
  revealCollapsedAncestors?: readonly string[];
  /** 按相对路径索引的 Git 变更状态码映射。 */
  gitStatusByPath?: ReadonlyMap<string, string>;
  /** 展开目录集合变更回调。 */
  onExpandedChange: (paths: string[]) => void;
  /** 单击打开文件预览的回调。 */
  onOpen: (entry: DirectoryEntry__Output) => void;
  /** 双击文件条目时固定该文件为常驻预览标签页。 */
  onPin?: (entry: DirectoryEntry__Output) => void;
  /** 点击条目 Git 变更徽标打开 Diff 视图的回调。 */
  onOpenDiff?: (entry: DirectoryEntry__Output) => void;
  /** 可选行尾操作按钮渲染器。 */
  renderActions?: (entry: DirectoryEntry__Output) => React.ReactNode;
  /** 可选自定义行悬停标题（多项目合成树中去除内部前缀）。 */
  getEntryTitle?: (entry: DirectoryEntry__Output) => string;
  /** 可选自定义前导图标渲染（返回 `undefined` 时回退默认文件/目录图标）。 */
  renderLeading?: (entry: DirectoryEntry__Output, expanded: boolean) => React.ReactNode | undefined;
  /** 可选自定义节点名称渲染（例如搜索结果树中仅显示当前节点名并高亮匹配片段）。 */
  renderName?: (entry: DirectoryEntry__Output) => React.ReactNode;
  /** 可选：对外暴露内部滚动容器 ref，便于搜索前后记录并恢复原树滚动位置（BUG 0139）。 */
  scrollContainerRef?: React.MutableRefObject<HTMLDivElement | null>;
  /** 可选：保持顶层根节点原始顺序而不按名称重排（适用于多挂载项目根节点）。 */
  preserveRootOrder?: boolean;
  /** 可选：文件/目录行 `onPointerDown` 回调（用于接入统一物理 Label 拖拽）。 */
  onEntryPointerDown?: (
    event: React.PointerEvent<HTMLElement>,
    entry: DirectoryEntry__Output,
  ) => void;
  /** 可选：文件/目录行右键上下文菜单回调（由外层单实例浮层承接，严禁逐行包裹 DOM）。 */
  onEntryContextMenu?: (
    event: React.MouseEvent<HTMLElement>,
    entry: DirectoryEntry__Output,
  ) => void;
  /** 可选：当前正被物理拎起拖拽的条目路径（用于原位淡化占位）。 */
  draggingEntryPath?: string | null;
  /** 可选：行尾操作区的离屏预估宽度（px，如搜索树双按钮传 `56`，默认单按钮 `28`）。 */
  estimatedActionsWidthPx?: number;
  /** 可选：目录行是否也渲染行尾操作区（搜索树中目录亦有定位与 `@` 按钮）。 */
  actionsOnDirs?: boolean;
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

/**
 * `[Renderer]` 虚拟化工作区文件树组件，支持键盘导航、平滑悬浮滑板、逐级展开寻路与统一物理拖拽接入。
 */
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
  renderName,
  scrollContainerRef,
  preserveRootOrder = false,
  onEntryPointerDown,
  onEntryContextMenu,
  draggingEntryPath,
  estimatedActionsWidthPx = 28,
  actionsOnDirs = false,
}: FileTreeProps) {
  const { t } = useAppTranslation('common');
  const workspaceFilesAria = t('ui.fileTree.workspaceFilesAria');
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const lastRevealedKeyRef = React.useRef<string | null>(null);
  const openedDuringClickRef = React.useRef(false);
  const activeScrollAnimRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const codeFontSizePx = useUiStore((state) => state.resolvedFonts.codeFontSizePx);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const hoverPlate = useHoverPlate({
    rowSelector: '[data-slot="file-tree-row"]',
  });

  const revealKey = revealPath ? `${revealNonce ?? 0}::${revealPath}` : null;
  const [stagedReveal, setStagedReveal] = React.useState<{
    readonly key: string | null;
    readonly pendingCollapsed: readonly string[];
  }>({ key: null, pendingCollapsed: EMPTY_REVEAL_ANCESTORS });
  const [steppingFolderPath, setSteppingFolderPath] = React.useState<string | null>(null);
  const [arrivedPath, setArrivedPath] = React.useState<string | null>(null);
  // 统一文件夹展开/收起抽屉推拉动画状态（打开时真实推开下方兄弟行，关闭时真实拉回下方兄弟行，大小目录 100% 一致）。
  interface FolderDrawerAnim extends FolderDrawerAnimPlan {
    readonly seq: number;
  }
  const [drawerAnim, setDrawerAnim] = React.useState<FolderDrawerAnim | null>(null);
  const drawerAnimRef = React.useRef<FolderDrawerAnim | null>(null);
  drawerAnimRef.current = drawerAnim;
  const drawerSeqRef = React.useRef(0);
  const drawerControlsRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const treeContentRef = React.useRef<HTMLDivElement | null>(null);
  const rowElementsRef = React.useRef<Map<string, { el: HTMLDivElement; index: number }>>(new Map());
  const rowLeftElementsRef = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const rowRightElementsRef = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const measuredRowWidthsRef = React.useRef<
    Map<
      string,
      {
        readonly name: string;
        readonly level: number;
        readonly hasBadge: boolean;
        readonly left: number;
        readonly right: number;
        readonly baseRight: number;
      }
    >
  >(new Map());
  const measuredFontSizeRef = React.useRef(codeFontSizePx);
  const [scrollViewportWidth, setScrollViewportWidth] = React.useState(0);
  const [horizontalMetrics, setHorizontalMetrics] = React.useState<{
    readonly contentWidthPx: number | null;
    readonly overflowing: boolean;
    readonly defaultRailWidthPx: number;
  }>({ contentWidthPx: null, overflowing: false, defaultRailWidthPx: 28 });
  const prevExpandedForDrawerRef = React.useRef<Set<string> | null>(null);
  const pendingUserCloseFolderRef = React.useRef<string | null>(null);
  const pendingColdExpandRef = React.useRef<{ readonly folderId: string; readonly ts: number } | null>(null);

  const resetRowInlineDrawerStyles = React.useCallback((curRowHeight: number, totalHeightPx?: number) => {
    for (const { el, index } of rowElementsRef.current.values()) {
      el.style.transform = `translateY(${index * curRowHeight}px)`;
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
      snapshot: readonly FileTreeFlatNode[],
    ): FolderDrawerAnim | null => {
      const plan = buildFolderDrawerAnimPlan({
        direction,
        folderId,
        snapshot,
        rowHeight,
        viewportHeight: scrollRef.current?.clientHeight || 420,
      });
      if (!plan) return null;
      return {
        seq: ++drawerSeqRef.current,
        ...plan,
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

      // 在同一次交互批处理中基于最新有效树（排除已关闭/被打断的内层目录、仅保活目标目录）提前启动收起抽屉状态，
      // 彻底消除过期快照越界吞并外层兄弟行与双入口二次重放（BUG 0132）。
      if (effectiveMotionMode !== 'off' && stagedReveal.pendingCollapsed.length === 0) {
        const nextSet = new Set(sanitizedNext);
        const collapsedIds = expanded.filter((id) => !nextSet.has(id));
        if (collapsedIds.length === 1) {
          const targetFolderId = collapsedIds[0]!;
          const freshCloseSnapshot = computeVisibleTreeSnapshot(
            data.children,
            ROOT,
            [...sanitizedNext, targetFolderId],
          );
          const anim = buildDrawerAnimForFolder('close', targetFolderId, freshCloseSnapshot);
          pendingUserCloseFolderRef.current = targetFolderId;
          if (anim) {
            const prevCtrl = drawerControlsRef.current;
            drawerControlsRef.current = null;
            if (prevCtrl) {
              if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
              else prevCtrl.stop();
            }
            drawerAnimRef.current = anim;
            setDrawerAnim(anim);
          } else {
            stopDrawerAnim(rowHeight);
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

  // 监测目录展开（含首次点击冷目录异步返回子项）与外部受控收起；
  // 全部通过纯函数 computeVisibleTreeSnapshot 从最新 data.children 推导快照，杜绝过期快照与重复重放（BUG 0132）。
  React.useLayoutEffect(() => {
    const prevSet = prevExpandedForDrawerRef.current;
    const nextSet = new Set(expanded);
    prevExpandedForDrawerRef.current = nextSet;

    if (!prevSet) {
      return;
    }

    if (effectiveMotionMode === 'off') {
      hoverPlate.hide();
      pendingColdExpandRef.current = null;
      pendingUserCloseFolderRef.current = null;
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

    // 若本次收起已由 setExpandedItems 抢先启动过（含同一轮交互已结束或正在播放），直接消费标记严禁对外层二次重放
    if (pendingUserCloseFolderRef.current && newlyClosed.includes(pendingUserCloseFolderRef.current)) {
      const handledId = pendingUserCloseFolderRef.current;
      pendingUserCloseFolderRef.current = null;
      if (newlyClosed.length === 1 && newlyOpened.length === 0 && newlyClosed[0] === handledId) {
        return;
      }
    } else if (newlyOpened.length > 0 || newlyClosed.length > 0) {
      pendingUserCloseFolderRef.current = null;
    }

    // 外部直接触发收起（例如未走 setExpandedItems 的受控变更）：基于最新树（仅保活目标目录）精确构建收起动画
    if (
      newlyClosed.length === 1 &&
      newlyOpened.length === 0 &&
      !(drawerAnimRef.current?.direction === 'close' && drawerAnimRef.current.folderId === newlyClosed[0])
    ) {
      const targetFolderId = newlyClosed[0]!;
      const freshCloseSnapshot = computeVisibleTreeSnapshot(
        data.children,
        ROOT,
        [...expanded, targetFolderId],
      );
      const anim = buildDrawerAnimForFolder('close', targetFolderId, freshCloseSnapshot);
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
      const currentSnapshot = computeVisibleTreeSnapshot(data.children, ROOT, effectiveExpanded);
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
        const currentSnapshot = computeVisibleTreeSnapshot(data.children, ROOT, effectiveExpanded);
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
  }, [expanded, effectiveExpanded, data, effectiveMotionMode, rowHeight, buildDrawerAnimForFolder, stopDrawerAnim]);

  // 当无在途抽屉动画时（含关闭动画卸载子项重排完毕后），同步归位每行 transform 与容器高度，杜绝终态回闪。
  React.useLayoutEffect(() => {
    if (drawerAnim) return;
    resetRowInlineDrawerStyles(rowHeight, items.length * rowHeight);
  }, [drawerAnim, items.length, rowHeight, resetRowInlineDrawerStyles]);

  // 120fps 零 React 重渲染驱动：按稳定节点 ID（descendantIds）精确卷帘裁切后代 + 同步推开/拉回下方兄弟行。
  React.useLayoutEffect(() => {
    if (!drawerAnim) {
      return;
    }
    const anim = drawerAnim;
    // 若树尚未完成本拍 rebuildTree（例如打断内层关闭立即关闭外层时，前一次内层子项尚未卸载），
    // 等待紧随其后的 rebuildTree 同步提交再起帧，杜绝对过期行错误施加动画（BUG 0132）。
    if (items.length !== anim.expectedTotalCount) {
      return;
    }
    hoverPlate.hide();
    const folderBottomY = (anim.folderIdx + 1) * rowHeight;
    const isReduced = effectiveMotionMode === 'reduced';
    const isOpen = anim.direction === 'open';
    const scrollEl = scrollRef.current;
    const contentEl = treeContentRef.current;
    const viewportH = scrollEl?.clientHeight || 0;
    const expandedTotalHeight = anim.expectedTotalCount * rowHeight;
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

      for (const [entryId, { el, index: idx }] of rowElementsRef.current.entries()) {
        const rowStart = idx * rowHeight;
        const role = classifyRowForDrawerAnim(entryId, idx, anim);
        if (role === 'above') {
          el.style.transform = `translateY(${rowStart}px)`;
          el.style.opacity = '';
          el.style.clipPath = '';
          el.style.pointerEvents = '';
        } else if (role === 'descendant') {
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
      // 打开态立即归位；关闭态保持 p=0 终态样式直到上方 !drawerAnim 的 useLayoutEffect 在子项卸载后同步清理，杜绝回闪 1 帧！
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
  }, [drawerAnim, effectiveMotionMode, items.length, rowHeight, resetRowInlineDrawerStyles]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const virtualRangeSig =
    virtualItems.length > 0
      ? `${virtualItems[0]!.index}:${virtualItems[virtualItems.length - 1]!.index}:${virtualItems.length}`
      : 'empty';

  // 监测文件树滚动容器可见宽度变化（含拖拽调宽、窗口缩放与 Sheet 切换），驱动水平滚动上限实时校准。
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const syncWidth = () => {
      const next = Math.round(el.clientWidth);
      setScrollViewportWidth((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 计算文件树水平滚动所需总宽：最长左侧缩进+文件名宽度 + 最宽右侧固定栏（Git 徽标 / 操作按钮）+ 尾距。
  React.useLayoutEffect(() => {
    if (measuredFontSizeRef.current !== codeFontSizePx) {
      measuredFontSizeRef.current = codeFontSizePx;
      measuredRowWidthsRef.current.clear();
    }
    if (scrollViewportWidth <= 0 || items.length === 0) {
      setHorizontalMetrics((prev) =>
        prev.contentWidthPx === null && !prev.overflowing
          ? prev
          : { contentWidthPx: null, overflowing: false, defaultRailWidthPx: 28 },
      );
      return;
    }

    const activePaths = new Set<string>();
    for (const item of items) {
      const entry = item.getItemData();
      activePaths.add(entry.path);
      const leftEl = rowLeftElementsRef.current.get(entry.path);
      if (leftEl) {
        const isFolder = item.isFolder();
        const rawGit = !isFolder
          ? (gitStatusByPath?.get(entry.path) ?? entry.gitStatus)
          : entry.gitStatus;
        const hasBadge = Boolean(normalizeFileGitStatus(rawGit));
        const rightEl = rowRightElementsRef.current.get(entry.path);
        const actionsReveal = rightEl?.querySelector<HTMLElement>('[data-slot="file-tree-row-actions-reveal"]');
        const rawRightW = rightEl ? Math.ceil(rightEl.offsetWidth) : 0;
        const currentActionsW = actionsReveal ? Math.ceil(actionsReveal.offsetWidth) : 0;
        const baseRightW = Math.max(0, rawRightW - currentActionsW);
        measuredRowWidthsRef.current.set(entry.path, {
          name: entry.name,
          level: item.getItemMeta().level,
          hasBadge,
          left: Math.ceil(leftEl.scrollWidth),
          right: rawRightW,
          baseRight: baseRightW,
        });
      }
    }
    for (const key of measuredRowWidthsRef.current.keys()) {
      if (!activePaths.has(key)) {
        measuredRowWidthsRef.current.delete(key);
      }
    }

    let maxLeftWidthPx = 0;
    let maxPinnedRightWidthPx = 0;
    const hasActionsRenderer = typeof renderActions === 'function';
    for (const item of items) {
      const entry = item.getItemData();
      const level = item.getItemMeta().level;
      const isFolder = item.isFolder();
      const rawGit = !isFolder
        ? (gitStatusByPath?.get(entry.path) ?? entry.gitStatus)
        : entry.gitStatus;
      const hasBadge = Boolean(normalizeFileGitStatus(rawGit));
      const measured = measuredRowWidthsRef.current.get(entry.path);
      const validMeasured =
        measured &&
        measured.name === entry.name &&
        measured.level === level &&
        measured.hasBadge === hasBadge
          ? measured
          : null;

      const leftW = validMeasured
        ? validMeasured.left
        : 8 + level * 14 + 38 + estimateMonospaceTextWidth(entry.name, codeFontSizePx);
      if (leftW > maxLeftWidthPx) maxLeftWidthPx = leftW;

      const rowHasActions = hasActionsRenderer && (!isFolder || actionsOnDirs);
      const rightW = validMeasured
        ? validMeasured.right
        : (hasBadge ? 28 : 0) + (rowHasActions ? estimatedActionsWidthPx : 0) + 8;
      if (rightW > maxPinnedRightWidthPx) maxPinnedRightWidthPx = rightW;
    }

    const next = computeHorizontalScrollContentWidth({
      viewportWidthPx: scrollViewportWidth,
      maxLeftWidthPx,
      maxPinnedRightWidthPx,
    });
    const nextDefaultRail = Math.max(0, maxPinnedRightWidthPx);
    setHorizontalMetrics((prev) =>
      prev.contentWidthPx === next.contentWidthPx &&
      prev.overflowing === next.overflowing &&
      prev.defaultRailWidthPx === nextDefaultRail
        ? prev
        : { ...next, defaultRailWidthPx: nextDefaultRail },
    );
  }, [
    actionsOnDirs,
    codeFontSizePx,
    estimatedActionsWidthPx,
    gitStatusByPath,
    items,
    renderActions,
    scrollViewportWidth,
    virtualRangeSig,
  ]);

  useHorizontalRailFade({
    scrollRef,
    enabled: items.length > 0,
    defaultRailWidthPx: horizontalMetrics.defaultRailWidthPx,
    overflowing: horizontalMetrics.overflowing,
    contentSig: `${horizontalMetrics.contentWidthPx ?? 0}:${scrollViewportWidth}:${virtualRangeSig}`,
  });

  return (
    <div
      ref={(node) => {
        (scrollRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
        if (scrollContainerRef) {
          scrollContainerRef.current = node;
        }
      }}
      data-slot="file-tree-scroll"
      data-horizontal-overflow={horizontalMetrics.overflowing ? 'true' : 'false'}
      onMouseLeave={hoverPlate.hide}
      style={{ scrollbarGutter: 'stable' }}
      className="min-h-0 flex-1 overflow-auto"
    >
      {(() => {
        const containerProps = tree.getContainerProps(workspaceFilesAria);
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
            style={{
              height: virtualizer.getTotalSize(),
              position: 'relative',
              width:
                horizontalMetrics.contentWidthPx !== null
                  ? `${horizontalMetrics.contentWidthPx}px`
                  : undefined,
              minWidth: '100%',
            }}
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
          const hasGitBadge = Boolean(normalizeFileGitStatus(rawGitStatus));
          const actionsNode = renderActions?.(entry);
          const hasRightRail = hasGitBadge || (actionsNode !== null && actionsNode !== undefined);
          const hasAlwaysVisibleRight = hasGitBadge || (isFolder && actionsNode !== null && actionsNode !== undefined);
          const isSteppingFolder = isFolder && steppingFolderPath === entry.path;
          const isRevealArrived = !isFolder && arrivedPath === entry.path;
          const isDraggingEntry = Boolean(draggingEntryPath && draggingEntryPath === entry.path);
          const isRowSelected = selectedPath === entry.path;
          const hasHoverRevealAction =
            !hasAlwaysVisibleRight || (hasGitBadge && !isFolder && actionsNode !== null && actionsNode !== undefined);
          const measuredRow = measuredRowWidthsRef.current.get(entry.path);
          const measuredBaseRightW =
            measuredRow && measuredRow.hasBadge === hasGitBadge ? measuredRow.baseRight : 0;
          const baseRightRailPx = !hasRightRail
            ? 0
            : isFolder && actionsNode !== null && actionsNode !== undefined
              ? measuredBaseRightW > 0
                ? measuredBaseRightW
                : estimatedActionsWidthPx + 14
              : hasGitBadge
                ? measuredBaseRightW > 0
                  ? measuredBaseRightW
                  : 30
                : 0;
          const hoverExtraRailPx = !hasRightRail || !hasHoverRevealAction
            ? 0
            : estimatedActionsWidthPx + (baseRightRailPx === 0 ? 14 : 4);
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
                  rowElementsRef.current.set(entry.path, { el: node, index: row.index });
                } else {
                  rowElementsRef.current.delete(entry.path);
                }
              }}
              data-slot="file-tree-row"
              data-entry-path={entry.path}
              data-entry-dir={isFolder ? 'true' : 'false'}
              data-reveal-stepping={isSteppingFolder ? 'true' : undefined}
              data-reveal-arrived={isRevealArrived ? 'true' : undefined}
              data-label-dragging-source={isDraggingEntry ? 'true' : undefined}
              data-has-hover-actions={hoverExtraRailPx > 0 ? 'true' : undefined}
              title={getEntryTitle ? getEntryTitle(entry) : entry.path}
              aria-selected={isRowSelected}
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
              onContextMenu={
                onEntryContextMenu
                  ? (event) => {
                      onEntryContextMenu(event, entry);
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
                  pendingUserCloseFolderRef.current = null;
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
                'group absolute left-0 flex w-full cursor-pointer items-center text-xs outline-none transition-[background-color,color,opacity] duration-150 ease-out focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                effectiveMotionMode === 'off' && 'hover:bg-accent/55',
                isRowSelected &&
                  "bg-accent before:absolute before:inset-y-0 before:left-0 before:my-auto before:h-4 before:w-[2.5px] before:content-[''] before:rounded-full before:bg-primary",
                isSteppingFolder && 'bg-accent/70 ring-1 ring-inset ring-emphasis/30',
                isRevealArrived && 'bg-emphasis/12 ring-1 ring-inset ring-emphasis/40',
                isDraggingEntry && 'opacity-45',
                entry.isIgnored && 'text-muted-foreground/65',
              )}
              style={{
                height: row.size,
                transform: `translateY(${row.start}px)`,
                ...(hasRightRail
                  ? ({
                      '--verdor-row-rail-w': `${baseRightRailPx}px`,
                      ...(hoverExtraRailPx > 0
                        ? { '--verdor-row-hover-extra': `${hoverExtraRailPx}px` }
                        : {}),
                    } as React.CSSProperties)
                  : {}),
              }}
            >
              <div
                data-slot="file-tree-row-left-track"
                className={cn(
                  'flex flex-1 items-center',
                  horizontalMetrics.overflowing
                    ? cn('min-w-max', hasRightRail && 'verdor-hscroll-left-mask')
                    : cn('min-w-0 overflow-hidden', hasRightRail && 'verdor-rail-left-clip'),
                )}
              >
                <div
                  ref={(node) => {
                    if (node) rowLeftElementsRef.current.set(entry.path, node);
                    else rowLeftElementsRef.current.delete(entry.path);
                  }}
                  data-slot="file-tree-row-content"
                  className="flex shrink-0 items-center gap-1.5 whitespace-nowrap pr-2"
                  style={{ paddingLeft: 8 + item.getItemMeta().level * 14 }}
                >
                  {renderLeading?.(entry, isVisuallyExpanded) ?? (
                    <FileTreeEntryLeading isFolder={isFolder} expanded={isVisuallyExpanded} path={entry.path} />
                  )}
                  <span data-slot="file-tree-entry-name" className="whitespace-nowrap font-mono text-[length:var(--code-font-size)]">
                    {renderName ? renderName(entry) : entry.name}
                  </span>
                </div>
              </div>
              {hasRightRail ? (
                <div
                  ref={(node) => {
                    if (node) rowRightElementsRef.current.set(entry.path, node);
                    else rowRightElementsRef.current.delete(entry.path);
                  }}
                  data-slot="file-tree-row-right-rail"
                  className="sticky right-0 z-[1] flex h-full shrink-0 items-center bg-transparent pl-1.5 pr-2"
                >
                  {actionsNode}
                  <FileGitStatusBadge
                    status={rawGitStatus}
                    filePath={isFolder ? undefined : entry.path}
                    onClick={!isFolder && onOpenDiff ? () => {
                      item.setFocused();
                      onOpenDiff(entry);
                    } : undefined}
                  />
                </div>
              ) : (
                <span className="w-2 shrink-0" aria-hidden="true" />
              )}
            </div>
          );
        })}
          </div>
        );
      })()}
    </div>
  );
}

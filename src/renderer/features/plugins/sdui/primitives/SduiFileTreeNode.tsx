/**
 * `[Renderer]` 开放宿主原生代码审阅文件树 SDUI 原语（`kind: "file_tree"`）。
 *
 * @remarks
 * 承接 `design/0010`、`design/0078` 与 `spec/0005` / `spec/0008`，并与宿主原生
 * {@link FileTree}（`file-tree.tsx`）及 {@link GitChangeRow} 保持 1:1 视觉与物理动效同源：
 * - 复用原生 {@link FileTreeEntryLeading}（`ChevronRight` 150ms 平滑 90° 旋转 + 多色目录/文件图标）、
 *   {@link SearchFilterInput} 搜索框与 18×18 {@link FileGitStatusBadge}；
 * - 复用原生 `buildFolderDrawerAnimPlan` / `classifyRowForDrawerAnim` + `motion/react` `EASE_OUT_EXPO`
 *   实现 120fps 文件夹展开/收起卷帘抽屉推拉动效（真实推开/拉回下方兄弟行，中途反向点击无缝打断，零闪跳）；
 * - 复用原生 {@link useHoverPlate} GPU 行间滑板、`resolvedFonts.fileTreeRowHeightPx` 行高、
 *   `--code-font-size` 字号与 `left-0 h-4 w-[2.5px] rounded-full bg-primary` 左侧圆头指示条；
 * - 点击文件时 0ms 更新 `stateKey`（默认 `'active_file'`），若声明 `linkTargetId` 则通过
 *   `verdor:sdui-diff-jump` 瞬移定位至左侧差异段落，`clientOnly: true` 时全程零后端 RPC。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { animate } from 'motion/react';
import { MessageSquare } from 'lucide-react';
import { SearchFilterInput } from '@/components/common/SearchFilterInput';
import {
  buildFolderDrawerAnimPlan,
  classifyRowForDrawerAnim,
  FileTreeEntryLeading,
  type FileTreeFlatNode,
  type FolderDrawerAnimPlan,
} from '@/components/ui/file-tree';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { FileGitStatusBadge } from '@/features/right-side/files/FileGitStatusBadge';
import { EASE_OUT_EXPO, resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice } from './context';
import { useSduiBlurTransition } from './SduiBlurTransition';
import { parseSduiPollingConfig } from './pollingScheduler';
import { SDUI_DIFF_JUMP_EVENT, type SduiDiffJumpEventDetail } from './SduiDiffViewerNode';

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
// 私有目录压缩树与扁平可见行构建辅助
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

interface FlatSduiTreeRow extends FileTreeFlatNode {
  readonly entry: CompactTreeNode;
  readonly isExpanded: boolean;
}

interface FolderDrawerAnim extends FolderDrawerAnimPlan {
  readonly seq: number;
}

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
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    .map(finalizeCompactDir);
  const childFiles: CompactTreeFileNode[] = [...cur.files]
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true }))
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
  for (const item of files) {
    const segments = item.path.split('/').filter(Boolean);
    if (segments.length <= 1) {
      root.files.push(item);
      continue;
    }
    let cur = root;
    let accPath = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i]!;
      accPath = accPath ? `${accPath}/${seg}` : seg;
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { name: seg, path: accPath, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(item);
  }

  const topDirs = Array.from(root.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    .map(finalizeCompactDir);
  const topFiles: CompactTreeFileNode[] = [...root.files]
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base', numeric: true }))
    .map((item) => ({ kind: 'file', name: item.path, item }));
  return [...topDirs, ...topFiles];
}

function flattenCompactedTree(
  nodes: readonly CompactTreeNode[],
  collapsedDirs: Readonly<Record<string, boolean>>,
  forceExpandAll: boolean,
  keepOpenDirId?: string | null,
): FlatSduiTreeRow[] {
  const out: FlatSduiTreeRow[] = [];
  const visit = (list: readonly CompactTreeNode[], level: number) => {
    for (const entry of list) {
      if (entry.kind === 'dir') {
        const id = `dir:${entry.path}`;
        const isExpanded = forceExpandAll || id === keepOpenDirId || !collapsedDirs[entry.path];
        out.push({ id, level, entry, isExpanded });
        if (isExpanded) {
          visit(entry.children, level + 1);
        }
      } else {
        out.push({
          id: `file:${entry.item.path}`,
          level,
          entry,
          isExpanded: false,
        });
      }
    }
  };
  visit(nodes, 0);
  return out;
}

function scrollToLinkedDiffFile(targetId: string, filePath: string): void {
  if (!filePath) return;
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<SduiDiffJumpEventDetail>(SDUI_DIFF_JUMP_EVENT, {
        detail: { targetId, path: filePath },
      }),
    );
    return;
  }
  if (typeof document === 'undefined') return;
  const candidates = document.querySelectorAll<HTMLElement>('[data-sdui-diff-file]');
  for (const el of candidates) {
    if (el.getAttribute('data-sdui-diff-file') === filePath) {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'instant', block: 'start' });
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
 * `[Renderer]` 渲染宿主原生同源变更文件树原语（含 120fps 文件夹卷帘抽屉动效与 GPU 滑板）。
 */
export const SduiFileTreeNode: React.FC<SduiFileTreeNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const rowHeight = useUiStore((s) => s.resolvedFonts.fileTreeRowHeightPx);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const hoverPlate = useHoverPlate();

  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const { data: sliceData, loading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
    { polling: pollingConfig },
  );
  const [query, setQuery] = React.useState('');
  const [collapsedDirs, setCollapsedDirs] = React.useState<Readonly<Record<string, boolean>>>({});
  const [drawerAnim, setDrawerAnim] = React.useState<FolderDrawerAnim | null>(null);
  const drawerAnimRef = React.useRef<FolderDrawerAnim | null>(null);
  drawerAnimRef.current = drawerAnim;
  const drawerSeqRef = React.useRef(0);
  const drawerControlsRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const rowElementsRef = React.useRef<Map<string, { el: HTMLElement; index: number }>>(new Map());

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

  const treeNodes = React.useMemo(() => buildCompactedFileTree(filteredFiles), [filteredFiles]);

  const keepOpenDirId = drawerAnim?.direction === 'close' ? drawerAnim.folderId : null;
  const flatRows = React.useMemo(
    () => flattenCompactedTree(treeNodes, collapsedDirs, Boolean(trimmedQuery), keepOpenDirId),
    [collapsedDirs, keepOpenDirId, treeNodes, trimmedQuery],
  );

  const resetRowInlineDrawerStyles = React.useCallback(
    (curRowHeight: number, totalHeightPx?: number) => {
      for (const { el, index } of rowElementsRef.current.values()) {
        el.style.transform = `translateY(${index * curRowHeight}px)`;
        el.style.opacity = '';
        el.style.clipPath = '';
        el.style.pointerEvents = '';
      }
      if (contentRef.current && totalHeightPx !== undefined) {
        contentRef.current.style.height = `${totalHeightPx}px`;
      }
    },
    [],
  );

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

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, trimmedQuery, flatRows.length]);

  // 同步归位（无抽屉动画时清理 inline 变换并保证高度严丝合缝，杜绝关闭终态回闪 1 帧）
  React.useLayoutEffect(() => {
    if (drawerAnim) return;
    resetRowInlineDrawerStyles(rowHeight, flatRows.length * rowHeight);
  }, [drawerAnim, flatRows.length, rowHeight, resetRowInlineDrawerStyles]);

  // 1:1 复刻原生 FileTree 的 120fps 文件夹卷帘抽屉推拉动效
  React.useLayoutEffect(() => {
    if (!drawerAnim) return;
    const anim = drawerAnim;
    if (flatRows.length !== anim.expectedTotalCount) return;

    hoverPlate.hide();
    const folderBottomY = (anim.folderIdx + 1) * rowHeight;
    const isReduced = effectiveMotionMode === 'reduced';
    const isOpen = anim.direction === 'open';
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    const viewportH = scrollEl?.clientHeight || 0;
    const expandedTotalHeight = anim.expectedTotalCount * rowHeight;
    const closedTotalHeight = Math.max(0, expandedTotalHeight - anim.fullSpanPx);
    const startScrollTop = scrollEl?.scrollTop ?? 0;
    const maxClosedScrollTop = Math.max(0, closedTotalHeight - viewportH);
    const needsScrollPullBack = !isOpen && !isReduced && startScrollTop > maxClosedScrollTop;
    const startHeightForClose = Math.max(expandedTotalHeight, startScrollTop + viewportH);

    const applyFrame = (p: number) => {
      const clampedP = Math.max(0, Math.min(1, p));
      const revealedPx = clampedP * anim.visualSpanPx;
      const curtainBottomY = folderBottomY + revealedPx;
      const slightSlidePx = isReduced ? 0 : -(1 - clampedP) * Math.min(8, rowHeight * 0.28);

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
    applyFrame(startP);

    let finished = false;
    const durationSec = isReduced
      ? 0.11
      : Math.max(0.18, Math.min(0.26, 0.17 + anim.visualSpanPx * 0.00016));

    const finish = () => {
      if (finished) return;
      finished = true;
      drawerControlsRef.current = null;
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
      if (isOpen || !wasFinished) {
        resetRowInlineDrawerStyles(rowHeight, expandedTotalHeight);
      }
    };
  }, [drawerAnim, effectiveMotionMode, flatRows.length, hoverPlate, rowHeight, resetRowInlineDrawerStyles]);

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
        scrollToLinkedDiffFile(node.linkTargetId, item.path);
      }
      if (!node.clientOnly && node.actionId) {
        onAction({
          actionId: node.actionId,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: JSON.stringify({ path: item.path, [stateKey]: item.path }),
        });
      }
    },
    [
      node.actionId,
      node.actionKind,
      node.clientOnly,
      node.linkTargetId,
      onAction,
      onStateChange,
      stateKey,
    ],
  );

  const toggleDir = React.useCallback(
    (dirPath: string) => {
      if (trimmedQuery) return;
      const dirId = `dir:${dirPath}`;
      const isClosingSelf =
        drawerAnimRef.current?.direction === 'close' && drawerAnimRef.current.folderId === dirId;

      // 反手点击正在收拢中的目录：立即取消关闭并保持展开
      if (isClosingSelf) {
        stopDrawerAnim(rowHeight);
        setCollapsedDirs((prev) => ({ ...prev, [dirPath]: false }));
        return;
      }

      const currentlyCollapsed = Boolean(collapsedDirs[dirPath]);
      const nextCollapsed: Record<string, boolean> = {
        ...collapsedDirs,
        [dirPath]: !currentlyCollapsed,
      };

      if (effectiveMotionMode === 'off') {
        stopDrawerAnim(rowHeight);
        setCollapsedDirs(nextCollapsed);
        return;
      }

      const viewportHeight = scrollRef.current?.clientHeight || 420;
      if (!currentlyCollapsed) {
        // 展开 → 收起：基于当前最新展开树（排除先前正在关闭的其他目录、仅保活目标目录）推导快照
        const closeSnapshot = flattenCompactedTree(treeNodes, nextCollapsed, false, dirId);
        const plan = buildFolderDrawerAnimPlan({
          direction: 'close',
          folderId: dirId,
          snapshot: closeSnapshot,
          rowHeight,
          viewportHeight,
        });
        const prevCtrl = drawerControlsRef.current;
        drawerControlsRef.current = null;
        if (prevCtrl) {
          if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
          else prevCtrl.stop();
        }
        setCollapsedDirs(nextCollapsed);
        if (plan) {
          const anim: FolderDrawerAnim = { seq: ++drawerSeqRef.current, ...plan };
          drawerAnimRef.current = anim;
          setDrawerAnim(anim);
        } else {
          resetRowInlineDrawerStyles(rowHeight);
          drawerAnimRef.current = null;
          setDrawerAnim(null);
        }
      } else {
        // 收起 → 展开：推导展开后快照并同步推开下方兄弟行
        const openSnapshot = flattenCompactedTree(treeNodes, nextCollapsed, false);
        const plan = buildFolderDrawerAnimPlan({
          direction: 'open',
          folderId: dirId,
          snapshot: openSnapshot,
          rowHeight,
          viewportHeight,
        });
        const prevCtrl = drawerControlsRef.current;
        drawerControlsRef.current = null;
        if (prevCtrl) {
          if (typeof prevCtrl.cancel === 'function') prevCtrl.cancel();
          else prevCtrl.stop();
        }
        setCollapsedDirs(nextCollapsed);
        if (plan) {
          const anim: FolderDrawerAnim = { seq: ++drawerSeqRef.current, ...plan };
          drawerAnimRef.current = anim;
          setDrawerAnim(anim);
        } else {
          resetRowInlineDrawerStyles(rowHeight);
          drawerAnimRef.current = null;
          setDrawerAnim(null);
        }
      }
    },
    [
      collapsedDirs,
      effectiveMotionMode,
      resetRowInlineDrawerStyles,
      rowHeight,
      stopDrawerAnim,
      treeNodes,
      trimmedQuery,
    ],
  );

  const fileTreePhase = flatRows.length > 0 ? 'ready' : loading ? 'loading' : 'empty';
  useSduiBlurTransition<HTMLDivElement>(fileTreePhase, {
    externalRef: scrollRef,
    radiusPx: 2.2,
    yPx: 0,
    fromOpacity: 0.38,
    durationMs: 180,
  });

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="file_tree"
      className="flex min-h-0 flex-1 flex-col select-none"
    >
      <div className="px-2 py-1.5">
        <SearchFilterInput
          data-sdui-file-tree-filter={node.id}
          value={query}
          onChange={setQuery}
          debounceMs={0}
          placeholder={filterPlaceholder}
          aria-label={filterPlaceholder}
          className="h-7 px-2"
          inputClassName="text-[12px]"
        />
      </div>

      <div
        ref={scrollRef}
        onMouseLeave={hoverPlate.hide}
        style={{ scrollbarGutter: 'stable' }}
        className="min-h-0 flex-1 overflow-auto"
        role="tree"
      >
        {flatRows.length > 0 ? (
          <div
            ref={(el) => {
              contentRef.current = el;
              hoverPlate.containerRef.current = el;
            }}
            style={{ height: flatRows.length * rowHeight, position: 'relative' }}
            className="mx-1"
          >
            <div
              ref={hoverPlate.plateRef}
              data-slot="sdui-file-tree-hover-plate"
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
            />
            {flatRows.map((row, idx) => {
              const { entry } = row;
              const indentPx = 8 + row.level * 14;

              if (entry.kind === 'dir') {
                const isClosing =
                  drawerAnim?.direction === 'close' && drawerAnim.folderId === row.id;
                const isVisuallyExpanded = row.isExpanded && !isClosing;
                return (
                  <button
                    key={row.id}
                    type="button"
                    ref={(el) => {
                      if (el) {
                        rowElementsRef.current.set(row.id, { el, index: idx });
                      } else {
                        rowElementsRef.current.delete(row.id);
                      }
                    }}
                    data-sdui-tree-dir={entry.path}
                    aria-expanded={isVisuallyExpanded}
                    onClick={() => toggleDir(entry.path)}
                    onMouseEnter={(e) => {
                      if (effectiveMotionMode !== 'off' && !drawerAnimRef.current) {
                        hoverPlate.moveTo(e.currentTarget);
                      }
                    }}
                    style={{
                      height: rowHeight,
                      transform: `translateY(${idx * rowHeight}px)`,
                      paddingLeft: indentPx,
                    }}
                    className={cn(
                      'group absolute inset-x-0 z-[1] flex w-full cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-xs text-foreground/85 outline-none transition-[background-color,color] duration-150 ease-out select-none hover:text-foreground',
                      effectiveMotionMode === 'off' && 'hover:bg-accent/55',
                    )}
                  >
                    <FileTreeEntryLeading
                      isFolder
                      expanded={isVisuallyExpanded}
                      path={entry.path}
                    />
                    <span className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]">
                      {entry.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {entry.fileCount}
                    </span>
                  </button>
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
                  key={row.id}
                  type="button"
                  ref={(el) => {
                    if (el) {
                      rowElementsRef.current.set(row.id, { el, index: idx });
                    } else {
                      rowElementsRef.current.delete(row.id);
                    }
                  }}
                  title={item.previousPath ? `${item.previousPath} → ${item.path}` : item.path}
                  data-sdui-tree-file={item.path}
                  data-selected={isActive ? 'true' : undefined}
                  onMouseEnter={(e) => {
                    if (effectiveMotionMode !== 'off' && !drawerAnimRef.current) {
                      hoverPlate.moveTo(e.currentTarget);
                    }
                  }}
                  onClick={() => handleSelectFile(item)}
                  style={{
                    height: rowHeight,
                    transform: `translateY(${idx * rowHeight}px)`,
                    paddingLeft: indentPx,
                  }}
                  className={cn(
                    'group absolute inset-x-0 z-[1] flex w-full cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-xs outline-none transition-[background-color,color] duration-150 ease-out select-none',
                    effectiveMotionMode === 'off' && 'hover:bg-accent/55',
                    isActive ? 'bg-accent text-foreground' : 'text-foreground/90',
                  )}
                >
                  {isActive ? (
                    <span
                      data-slot="sdui-file-tree-spine"
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 my-auto h-4 w-[2.5px] rounded-full bg-primary"
                    />
                  ) : null}
                  <FileTreeEntryLeading isFolder={false} expanded={false} path={item.path} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)]">
                    {entry.name}
                  </span>
                  {item.commentCount && item.commentCount > 0 ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      <MessageSquare className="size-3" strokeWidth={1.75} />
                      {item.commentCount}
                    </span>
                  ) : null}
                  {hasStats ? (
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums">
                      {item.additions ? (
                        <span className="text-diff-add-fg">+{item.additions}</span>
                      ) : null}
                      {item.deletions ? (
                        <span className="text-[var(--diff-del-fg)]">-{item.deletions}</span>
                      ) : null}
                    </span>
                  ) : null}
                  <FileGitStatusBadge status={item.status} filePath={item.path} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="px-3 py-4 text-center text-xs text-muted-foreground">
            {loading ? '正在读取文件清单…' : trimmedQuery ? '未找到匹配的变更文件' : '暂无变更文件'}
          </div>
        )}
      </div>
    </div>
  );
};

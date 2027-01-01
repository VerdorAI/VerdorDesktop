/**
 * `[Renderer]` 右侧协作面板 Git 变更连续流 Diff 预览、行选审阅批注与大列表虚拟化抽屉组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0009`、`design/0059`、`spec/0007`、`spec/0008` 与 `BUG 0190`；
 * 结合步进式渲染窗口（`gitDiffWindow.ts`）与 `@tanstack/react-virtual` 控制同时挂载的 Diff 语法高亮节点数，
 * 支持自动/双栏/单栏 Diff 模式切换、页内查找、暂存操作以及行选待发审阅批注。
 */

import * as React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  ExternalLink,
  FileCode2,
  GitMerge,
  MessageSquareQuote,
  Rows2,
  Search,
  WrapText,
} from 'lucide-react';
import type { GetFileDiffContentsResponse__Output } from '@shared/types/index';
import type { DiffLineAnnotation, SelectedLineRange } from '@/components/common/diffTypes';
import { DiffViewer } from '@/components/common/DiffViewer';
import { FileTypeColorIcon } from '@/components/icons';

const LazyRibbonDiffEditor = React.lazy(() =>
  import('@/components/code-editor/diff').then((m) => ({ default: m.RibbonDiffEditor })),
);

const LazyThreeWayMergeEditor = React.lazy(() =>
  import('@/components/code-editor/diff').then((m) => ({ default: m.ThreeWayMergeEditor })),
);
import { FloatingFindBar, useSheetFindController } from '@/components/find-bar';
import {
  buildFileLabelDragDescriptor,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
} from '@/components/label-drag';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { LocalFileActionsMenuButton } from '@/components/ui/local-file-actions-menu';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { DiffFlipCounter } from '@/features/chat-timeline/DiffFlipCounter';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  openLocalFileWithFeedback,
  resolvePhysicalLocalPath,
  useCanOpenLocalFiles,
} from '@/lib/localFileActions';
import { useUiStore } from '@/stores/ui.store';
import {
  DiffLoadCancelledError,
  fileDiffKey,
  useWorkspaceStore,
  type PendingReviewComment,
} from '@/stores/workspace.store';
import { selectProgressiveDiffTargets } from '@/stores/workspace/diffSync';
import { isBrowserAsyncRenderRuntime, scheduleAfterPaintTransition, useDeferredMount } from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { SheetContentLoading } from '../SheetContentLoading';
import { useSheetExpandPhaseContext } from '../sheetExpandPhase';
import { FileLoadError } from '../FileLoadError';
import {
  FILE_GIT_STATUS_META,
  normalizeFileGitStatus,
} from '../files/FileGitStatusBadge';
import { useWorkspaceFile } from '../files/filePreview';
import { getFileBasename, type EnrichedGitFile } from '../rightPaneUtils';
import { gitFileId, gitStatusLetter, isGitConflict } from './gitChanges';
import {
  resolveDiffHiddenGate,
  type DiffHiddenGate,
} from './diffDisplayPolicy';
import {
  GIT_VIRTUAL_FALLBACK_RECT,
  isRealDomVirtualRuntime,
  observeGitVirtualElementRect,
} from './gitListVirtual';
import {
  buildAnchorDiffWindow,
  clampDiffWindow,
  DIFF_FAST_SCROLL_SETTLE_MS,
  DIFF_PROGRESSIVE_PREFETCH_CAP,
  DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT,
  DIFF_VISIBLE_OFFSCREEN_BUFFER,
  fitDiffWindowToViewport,
  isFastDiffScrollVelocity,
  isIndexInDiffWindow,
  pruneDiffWindowToVisible,
  shouldCompensateScrollForItemResize,
  type DiffRenderWindow,
  type VisibleIndexRange,
} from './gitDiffWindow';

// ==============================
// 私有常量、内部接口与 DOM 辅助函数
// ==============================

/** 超过该变更文件数时在真实浏览器 DOM 下启用 `@tanstack/react-virtual` 连续流切片虚拟化（BUG 0190）。 */
const DIFF_SHEET_VIRTUAL_THRESHOLD = 16;
const DIFF_SECTION_HEADER_ESTIMATE_PX = 34;

interface DiffVirtualizerBridge {
  readonly scrollToIndex: (index: number) => void;
  readonly getTopVisibleIndex: (scrollTop: number) => number | null;
  readonly getVisibleIndexRange: () => VisibleIndexRange | null;
}

interface PinnedNavigationTarget {
  readonly id: string;
  readonly index: number;
  readonly hasComment: boolean;
}

interface ViewportScrollAnchor {
  readonly id: string;
  readonly index: number;
  readonly offsetTop: number;
}

interface ReviewSelection {
  file: EnrichedGitFile;
  range: SelectedLineRange;
  pointer?: { x: number; y: number };
}

interface GitDiffSheetProps {
  root: string;
  files: readonly EnrichedGitFile[];
  active: string | null;
  /** 是否处于「激活态用户实际查看 Diff」（窗口可见 + 右侧面板展开 + Git 变更视图），缺省为 `true`。 */
  activeViewing?: boolean;
  comments: readonly PendingReviewComment[];
  moveTo: { id: string; sequence: number; comment?: PendingReviewComment } | null;
  onActive: (id: string) => void;
  onNavigate: (file: EnrichedGitFile) => void;
  onComment: (comment: PendingReviewComment) => void;
  /** 点击文件头「在文件中打开」时跳转至右侧「文件」模块对应文件。 */
  onOpenInFiles?: (file: EnrichedGitFile) => void;
  /** 仅覆盖型详情浮层传入收起回调；宽屏内嵌直显态省略以隐藏收起按钮。 */
  onClose?: () => void;
  onStage: (file: EnrichedGitFile) => void;
  writable: boolean;
  pendingReview: React.ReactNode;
}

const iconButton = 'rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40';
const EMPTY_DIFF_COMMENTS: readonly PendingReviewComment[] = [];

const GitSectionHeaderDiffStat = React.memo(function GitSectionHeaderDiffStat({
  root,
  file,
  onOpenDiff,
}: {
  readonly root: string;
  readonly file: EnrichedGitFile;
  readonly onOpenDiff: () => void;
}) {
  const key = fileDiffKey(root, file.path, file.staged);
  const cachedStats = useWorkspaceStore((state) => {
    const entry = state.fileDiffCache[key];
    if (!entry) return null;
    return `${entry.additions}:${entry.deletions}`;
  });
  let added = file.added ?? 0;
  let removed = file.removed ?? 0;
  if (cachedStats) {
    const [aStr, rStr] = cachedStats.split(':');
    added = Number(aStr) || 0;
    removed = Number(rStr) || 0;
  }
  return <DiffFlipCounter added={added} removed={removed} onOpenDiff={onOpenDiff} />;
});

function matchingLine(section: HTMLElement | undefined, line: number, side?: SelectedLineRange['side']) {
  if (!section) return null;
  const ribbon = section.querySelector<HTMLElement>('[data-slot="ribbon-diff-editor"]');
  if (ribbon) {
    const diffSide = side === 'deletions' ? 'deletions' : 'additions';
    const marker =
      ribbon.querySelector<HTMLElement>(
        `[data-line-number="${line}"][data-diff-side="${diffSide}"]`,
      ) ?? ribbon.querySelector<HTMLElement>(`[data-line-number="${line}"]`);
    if (marker) {
      return marker.closest<HTMLElement>('.cm-gutterElement') ?? marker;
    }
    const paneSelector =
      diffSide === 'deletions'
        ? '[data-slot="ribbon-diff-left-pane"]'
        : '[data-slot="ribbon-diff-right-pane"]';
    const selectedFallback =
      ribbon.querySelector<HTMLElement>(`${paneSelector} .verdor-diff-selected-gutter`) ??
      ribbon.querySelector<HTMLElement>('.verdor-diff-selected-gutter');
    if (selectedFallback) return selectedFallback;
  }
  const query = `[data-slot="diff-code-line"][data-line="${line}"]`;
  if (side === 'deletions') {
    return section.querySelector<HTMLElement>(
      `[data-slot="diff-code-line"][data-side="deletions"][data-line="${line}"], [data-slot="diff-code-line"][data-alt-line="${line}"], ${query}[data-line-type="change-deletion"]`,
    );
  }
  return section.querySelector<HTMLElement>(
    `[data-slot="diff-code-line"][data-side="additions"][data-line="${line}"], ${query}:not([data-line-type="change-deletion"])`,
  );
}

// ==============================
// 导出 Git Diff 连续流抽屉组件
// ==============================

/**
 * `[Renderer]` 右侧 Git 变更连续流 Diff 预览与行选审阅抽屉组件。
 *
 * @remarks
 * - 首帧通过 `useDeferredMount` 与极小初始锚点窗口让出主线程渲染轻量骨架，随后异步扩窗加载临近文件；
 * - 超过 {@link DIFF_SHEET_VIRTUAL_THRESHOLD} 个变更文件时在真实浏览器 DOM 下自动启用连续流虚拟化；
 * - 支持待发审阅评论定位跳回、行内二次编辑、文件级暂存/取消暂存及页内关键字查找。
 *
 * @param props - 仓库根路径、变更文件列表、激活条目、评论集合与导航/暂存回调
 * @returns Git Diff 连续流预览抽屉元素
 */
export function GitDiffSheet(props: GitDiffSheetProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const { root, files, active, activeViewing = true, comments, moveTo, onActive, onNavigate, onComment, onOpenInFiles, onStage, writable, pendingReview } = props;
  const { contentReady: expandContentReady } = useSheetExpandPhaseContext();
  // 从其他界面跳转、或大屏内嵌直显/缓存已展开态进入大 Diff 时，先让出首帧绘制轻量骨架，再经 rAF + startTransition 异步挂载 Diff 正文。
  const mountReady = useDeferredMount(root);
  const contentReady = expandContentReady && mountReady;
  const sheet = React.useRef<HTMLDivElement>(null);
  const scroll = React.useRef<HTMLDivElement>(null);
  const sections = React.useRef(new Map<string, HTMLElement>());
  const measuredHeights = React.useRef(new Map<string, number>());
  const ignoreScrollUntil = React.useRef(0);
  const scrollRaf = React.useRef<number | null>(null);
  const pinnedTargetRef = React.useRef<PinnedNavigationTarget | null>(null);
  const viewportAnchorRef = React.useRef<ViewportScrollAnchor | null>(null);
  const pinAlignRafRef = React.useRef<number | null>(null);
  const didInitialActiveAlignRef = React.useRef(false);
  const [fastScrolling, setFastScrolling] = React.useState(false);
  const fastScrollingRef = React.useRef(false);
  const lastScrollSampleRef = React.useRef<{ readonly top: number; readonly at: number } | null>(null);
  const fastScrollSettleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set());
  const [revealedFiles, setRevealedFiles] = React.useState<Set<string>>(() => new Set());
  const revealedFilesRef = React.useRef(revealedFiles);
  revealedFilesRef.current = revealedFiles;
  const [inlineEditingFileIds, setInlineEditingFileIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const inlineEditingCountByFileRef = React.useRef(new Map<string, number>());
  const handleInlineCommentEditChange = React.useCallback((fileId: string, editing: boolean) => {
    const counts = inlineEditingCountByFileRef.current;
    const prev = counts.get(fileId) ?? 0;
    const next = Math.max(0, prev + (editing ? 1 : -1));
    if (next === 0) counts.delete(fileId);
    else counts.set(fileId, next);
    setInlineEditingFileIds((prevSet) => {
      const has = prevSet.has(fileId);
      if ((next > 0) === has) return prevSet;
      const copy = new Set(prevSet);
      if (next > 0) copy.add(fileId);
      else copy.delete(fileId);
      return copy;
    });
  }, []);
  const scrollbarDraggingRef = React.useRef(false);
  const [wide, setWide] = React.useState(false);
  const [selection, setSelection] = React.useState<ReviewSelection | null>(null);
  const [mergeFileId, setMergeFileId] = React.useState<string | null>(null);
  const [mergeContents, setMergeContents] =
    React.useState<GetFileDiffContentsResponse__Output | null>(null);
  const [mergeLoading, setMergeLoading] = React.useState(false);
  const requestedMode = useWorkspaceStore((state) => state.diffViewMode);
  const mode = requestedMode === 'auto' ? wide ? 'split' : 'unified' : requestedMode;
  const index = files.findIndex((file) => gitFileId(file) === active);
  const anchorIndex = index >= 0 ? index : 0;
  const activeFile = files[anchorIndex];
  const activeFileId = activeFile ? gitFileId(activeFile) : '';
  const wrapLines = useUiStore((state) => state.codeWrap);
  const mergeFile = React.useMemo(
    () => (mergeFileId ? (files.find((f) => gitFileId(f) === mergeFileId) ?? null) : null),
    [files, mergeFileId],
  );
  const activeFileDiff = useWorkspaceStore((state) =>
    activeFile ? state.fileDiffCache[fileDiffKey(root, activeFile.path, activeFile.staged)] : undefined,
  );
  const handleOpenInFiles = React.useCallback(
    (file: EnrichedGitFile) => {
      if (onOpenInFiles) {
        onOpenInFiles(file);
        return;
      }
      useUiStore.getState().openFileTabInPane(0, root, file.path);
    },
    [onOpenInFiles, root],
  );
  const hasBlockingModalOpen = useUiStore(
    (state) => state.settingsModalOpen || state.commandPaletteOpen || state.diagnosticsModalOpen,
  );
  const allFolded = files.length > 0 && files.every((file) => collapsed.has(gitFileId(file)));

  // 浏览器运行时首帧先仅挂载聚焦锚点 1 个文件（radius=0），下一帧经 rAF + startTransition 自动扩至 [anchor-1, anchor+1]；
  // SSR/静态渲染保持默认半径 1 保障单测与无脚本输出一致。
  const initialRadius = isBrowserAsyncRenderRuntime() ? 0 : 1;
  const [renderWindow, setRenderWindow] = React.useState<DiffRenderWindow>(() =>
    buildAnchorDiffWindow(files.length, anchorIndex, initialRadius),
  );
  const renderWindowRef = React.useRef(renderWindow);
  renderWindowRef.current = renderWindow;

  const useVirtualizedSections =
    isRealDomVirtualRuntime() && files.length > DIFF_SHEET_VIRTUAL_THRESHOLD;
  const virtualBridgeRef = React.useRef<DiffVirtualizerBridge | null>(null);
  const pendingVirtualScrollRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    setRenderWindow((prev) => clampDiffWindow(prev, files.length, anchorIndex));
  }, [anchorIndex, files.length]);

  // 仅在首帧或点击直达收敛为单文件窗（start === end === anchorIndex）时，
  // 于下一帧低优补齐至 [anchor - 1, anchor + 1]；常规滚动绝不再只扩不收导致窗口膨胀泄露。
  React.useEffect(() => {
    if (!contentReady || files.length <= 1 || !isBrowserAsyncRenderRuntime()) return;
    const cur = renderWindowRef.current;
    if (cur.start !== cur.end || cur.start !== anchorIndex) return;
    const target = buildAnchorDiffWindow(files.length, anchorIndex, 1);
    if (cur.start === target.start && cur.end === target.end) return;
    return scheduleAfterPaintTransition(() => {
      setRenderWindow((prev) =>
        prev.start === prev.end && prev.start === anchorIndex ? target : prev,
      );
    }, 1);
  }, [anchorIndex, contentReady, files.length]);

  React.useEffect(() => {
    return () => {
      if (scrollRaf.current !== null) {
        cancelAnimationFrame(scrollRaf.current);
      }
      if (pinAlignRafRef.current !== null) {
        cancelAnimationFrame(pinAlignRafRef.current);
      }
      if (fastScrollSettleTimerRef.current !== null) {
        clearTimeout(fastScrollSettleTimerRef.current);
      }
    };
  }, []);

  // Sheet 展开动画期间先行高优预取当前锚点文件 Diff（零 DOM 重型挂载，数据拉取与动画并行完成）。
  React.useEffect(() => {
    if (!activeViewing || contentReady || !root || !activeFile) return;
    const key = fileDiffKey(root, activeFile.path, activeFile.staged);
    const cached = useWorkspaceStore.getState().fileDiffCache[key];
    if (cached && cached.source !== 'session_fallback') return;
    void useWorkspaceStore
      .getState()
      .loadFileDiff(root, activeFile.path, activeFile.staged, { priority: 'high' })
      .catch(() => {});
  }, [activeViewing, contentReady, root, activeFile?.path, activeFile?.staged]);

  // BUG 0127：仅在激活态用户停滚稳定后（320ms 防抖），按低优温和节拍预热紧邻的最多 6 个未缓存 Diff；
  // 杜绝边滚边排入数十个离屏 RPC 与频繁取消抖动，离开查看态立即取消剩余低优队列。
  const filesSignature = React.useMemo(
    () => files.map((file) => gitFileId(file)).join('\n'),
    [files],
  );
  React.useEffect(() => {
    if (!activeViewing || !contentReady || !root || files.length === 0 || fastScrolling) {
      useWorkspaceStore.getState().cancelLowPriorityDiffLoads();
      return;
    }
    const timer = setTimeout(() => {
      const store = useWorkspaceStore.getState();
      const currentFiles = filesRef.current;
      const filesById = new Map(currentFiles.map((file) => [gitFileId(file), file]));
      const targets = selectProgressiveDiffTargets({
        root,
        files: currentFiles,
        anchorIndex: anchorIndexRef.current,
        fileDiffCache: store.fileDiffCache,
        excludeWindow: renderWindowRef.current,
        maxTargets: DIFF_PROGRESSIVE_PREFETCH_CAP,
        shouldSkip: (candidate) => {
          const targetId = gitFileId(candidate);
          const entry = filesById.get(targetId);
          return Boolean(
            entry &&
              resolveDiffHiddenGate({
                statusLetter: gitStatusLetter(entry.status),
                fileAdded: entry.added,
                fileRemoved: entry.removed,
                revealed: revealedFilesRef.current.has(targetId),
              }) !== null,
          );
        },
      });
      for (const target of targets) {
        void store
          .loadFileDiff(root, target.path, target.staged, { priority: 'low' })
          .catch(() => {});
      }
    }, 320);
    return () => {
      clearTimeout(timer);
      useWorkspaceStore.getState().cancelLowPriorityDiffLoads();
    };
  }, [activeViewing, anchorIndex, contentReady, fastScrolling, filesSignature, root]); // eslint-disable-line react-hooks/exhaustive-deps

  // 仅在展开动画落位后启动宽窄模式 ResizeObserver，杜绝 .tx-sheet 扩张中途触发 unified <-> split 闪切重排；
  // 拖拽调宽（rightDragging）期间暂缓切换，松手后一次收敛（BUG 0190）。
  React.useEffect(() => {
    if (!contentReady || !sheet.current) return;
    const el = sheet.current;
    const syncWide = (width: number) => {
      if (width > 0 && !useUiStore.getState().rightDragging) {
        setWide(width >= 760);
      }
    };
    syncWide(el.getBoundingClientRect?.().width ?? 0);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(([entry]) => {
            if (entry) syncWide(entry.contentRect.width);
          });
    observer?.observe(el);
    const unsubDrag = useUiStore.subscribe((state, prev) => {
      if (prev.rightDragging && !state.rightDragging && sheet.current) {
        syncWide(sheet.current.getBoundingClientRect?.().width ?? 0);
      }
    });
    return () => {
      observer?.disconnect();
      unsubDrag();
    };
  }, [contentReady]);

  const filesRef = React.useRef(files);
  filesRef.current = files;
  const anchorIndexRef = React.useRef(anchorIndex);
  anchorIndexRef.current = anchorIndex;
  const lastHandledMoveToSeqRef = React.useRef<number | null>(null);
  const hasMoveToTarget = Boolean(
    moveTo && files.some((file) => gitFileId(file) === moveTo.id),
  );
  const hasPendingMoveTo = Boolean(
    moveTo && hasMoveToTarget && lastHandledMoveToSeqRef.current !== moveTo.sequence,
  );

  // 解析当前处于锁定/驻留态的锚定文件索引，供上方加载向上挤压、下方加载向下延伸统一分界。
  const getEffectiveAnchorIndex = React.useCallback((): number => {
    const currentFiles = filesRef.current;
    const pinned = pinnedTargetRef.current;
    if (pinned) {
      const idx = currentFiles.findIndex((file) => gitFileId(file) === pinned.id);
      if (idx >= 0) return idx;
      pinnedTargetRef.current = null;
    }
    const anchor = viewportAnchorRef.current;
    if (anchor) {
      const idx = currentFiles.findIndex((file) => gitFileId(file) === anchor.id);
      if (idx >= 0) return idx;
    }
    return anchorIndexRef.current;
  }, []);
  const getEffectiveAnchorIndexRef = React.useRef(getEffectiveAnchorIndex);
  getEffectiveAnchorIndexRef.current = getEffectiveAnchorIndex;

  // 用户发生主动滚动（滚轮、触摸、拖动滚动条或键盘翻页）时立即交回滚轴控制权并解除点击导航钉住态。
  const releasePinnedNavigation = React.useCallback(() => {
    pinnedTargetRef.current = null;
    ignoreScrollUntil.current = 0;
    if (pinAlignRafRef.current !== null) {
      cancelAnimationFrame(pinAlignRafRef.current);
      pinAlignRafRef.current = null;
    }
  }, []);

  // 将已钉住的目标文件精准对齐至视口顶部（上方懒加载撑开时自动向上挤压，杜绝选中文件被刷走）。
  const alignPinnedTargetNow = React.useCallback(() => {
    const pinned = pinnedTargetRef.current;
    const scroller = scroll.current;
    if (!pinned || pinned.hasComment || !scroller) return false;
    const currentFiles = filesRef.current;
    const targetIdx = currentFiles.findIndex((file) => gitFileId(file) === pinned.id);
    if (targetIdx < 0) {
      pinnedTargetRef.current = null;
      return false;
    }
    const section = sections.current.get(pinned.id);
    if (!section) {
      if (useVirtualizedSections && virtualBridgeRef.current) {
        ignoreScrollUntil.current = performance.now() + 300;
        virtualBridgeRef.current.scrollToIndex(targetIdx);
        return true;
      }
      return false;
    }
    const viewport = scroller.getBoundingClientRect();
    const rect = section.getBoundingClientRect();
    const drift = rect.top - viewport.top;
    if (Math.abs(drift) >= 1) {
      ignoreScrollUntil.current = performance.now() + 300;
      scroller.scrollTop = Math.max(0, scroller.scrollTop + drift);
      viewportAnchorRef.current = { id: pinned.id, index: targetIdx, offsetTop: 0 };
      return true;
    }
    viewportAnchorRef.current = { id: pinned.id, index: targetIdx, offsetTop: 0 };
    return false;
  }, [useVirtualizedSections]);

  const getPinnedIndex = React.useCallback((): number | null => {
    const pinned = pinnedTargetRef.current;
    if (!pinned) return null;
    const idx = filesRef.current.findIndex((file) => gitFileId(file) === pinned.id);
    return idx >= 0 ? idx : null;
  }, []);
  const getPinnedIndexRef = React.useRef(getPinnedIndex);
  getPinnedIndexRef.current = getPinnedIndex;

  const schedulePinnedAlignment = React.useCallback(() => {
    if (!pinnedTargetRef.current || pinnedTargetRef.current.hasComment) return;
    if (pinAlignRafRef.current !== null) return;
    if (typeof requestAnimationFrame !== 'function') {
      alignPinnedTargetNow();
      return;
    }
    pinAlignRafRef.current = requestAnimationFrame(() => {
      pinAlignRafRef.current = null;
      alignPinnedTargetNow();
    });
  }, [alignPinnedTargetNow]);

  React.useEffect(() => {
    setRevealedFiles(new Set());
    pinnedTargetRef.current = null;
    viewportAnchorRef.current = null;
    didInitialActiveAlignRef.current = false;
  }, [root]);

  // 首次展开/切回 Sheet 且无显式 moveTo，但右侧已选中非首项文件时，自动精准引导并钉住该文件。
  React.useEffect(() => {
    if (!contentReady || didInitialActiveAlignRef.current) return;
    didInitialActiveAlignRef.current = true;
    if (moveTo || anchorIndex <= 0 || !activeFile) return;
    const targetId = gitFileId(activeFile);
    pinnedTargetRef.current = { id: targetId, index: anchorIndex, hasComment: false };
    viewportAnchorRef.current = { id: targetId, index: anchorIndex, offsetTop: 0 };
    ignoreScrollUntil.current = performance.now() + 600;
    if (useVirtualizedSections) {
      if (virtualBridgeRef.current) {
        virtualBridgeRef.current.scrollToIndex(anchorIndex);
      } else {
        pendingVirtualScrollRef.current = anchorIndex;
      }
    } else {
      sections.current.get(targetId)?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    }
    if (typeof requestAnimationFrame !== 'function') {
      alignPinnedTargetNow();
      return;
    }
    const f1 = requestAnimationFrame(() => {
      alignPinnedTargetNow();
    });
    return () => cancelAnimationFrame(f1);
  }, [activeFile, alignPinnedTargetNow, anchorIndex, contentReady, moveTo, useVirtualizedSections]);

  const revealFile = React.useCallback((id: string) => {
    setRevealedFiles((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  // BUG 0175：每个 moveTo.sequence 仅消费一次；后台 Git 刷新导致 files 数组引用更新时绝不重复触发
  // setRenderWindow 与 section.scrollIntoView，杜绝静止浏览长 Diff 时被突然弹回顶部。
  React.useEffect(() => {
    if (!moveTo || !contentReady || !hasMoveToTarget) return;
    if (lastHandledMoveToSeqRef.current === moveTo.sequence) return;

    const currentFiles = filesRef.current;
    const targetIdx = currentFiles.findIndex((file) => gitFileId(file) === moveTo.id);
    if (targetIdx < 0) return;

    lastHandledMoveToSeqRef.current = moveTo.sequence;
    // 用户显式点选右侧文件直达时，立即退出高速甩滚暂缓态，确保目标文件 0ms 挂载加载。
    if (fastScrollSettleTimerRef.current !== null) {
      clearTimeout(fastScrollSettleTimerRef.current);
      fastScrollSettleTimerRef.current = null;
    }
    if (fastScrollingRef.current) {
      fastScrollingRef.current = false;
      setFastScrolling(false);
    }
    const targetFile = currentFiles[targetIdx]!;
    // 立刻按高优先级预取目标文件 Diff，与滚动引导并行就绪。
    if (activeViewing && root) {
      const targetKey = fileDiffKey(root, targetFile.path, targetFile.staged);
      const cached = useWorkspaceStore.getState().fileDiffCache[targetKey];
      if (!cached || cached.source === 'session_fallback') {
        void useWorkspaceStore
          .getState()
          .loadFileDiff(root, targetFile.path, targetFile.staged, { priority: 'high' })
          .catch(() => {});
      }
    }
    // 钉住本次右侧点击的目标文件，直到用户主动滚动；期间上方懒加载统一向上挤压，目标文件纹丝不动。
    pinnedTargetRef.current = {
      id: moveTo.id,
      index: targetIdx,
      hasComment: Boolean(moveTo.comment),
    };
    viewportAnchorRef.current = { id: moveTo.id, index: targetIdx, offsetTop: 0 };
    // 点击目标文件直达：先将活跃窗口收敛至目标单文件（下一帧再由异步扩窗与视口自愈补齐可见项），杜绝沿途加载风暴。
    setRenderWindow(buildAnchorDiffWindow(currentFiles.length, targetIdx, isBrowserAsyncRenderRuntime() ? 0 : 1));
    setCollapsed((prev) => {
      if (!prev.has(moveTo.id)) return prev;
      const next = new Set(prev);
      next.delete(moveTo.id);
      return next;
    });
    if (moveTo.comment) {
      revealFile(moveTo.id);
    }
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    ignoreScrollUntil.current = performance.now() + 600;
    if (useVirtualizedSections) {
      if (virtualBridgeRef.current) {
        virtualBridgeRef.current.scrollToIndex(targetIdx);
      } else {
        pendingVirtualScrollRef.current = targetIdx;
      }
    } else {
      const section = sections.current.get(moveTo.id);
      // 跨多文件直达跳转采用 instant 避免平滑滚动过程中经过几十个文件误触懒加载。
      section?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    }
    if (!moveTo.comment) {
      if (typeof requestAnimationFrame !== 'function') {
        alignPinnedTargetNow();
        return;
      }
      // 等待目标 section 真实落入 DOM 后连续两帧精确对齐顶部（修正虚拟列表估高误差与上方首次展开偏移）。
      let settleFrameA = 0;
      let settleFrameB = 0;
      settleFrameA = requestAnimationFrame(() => {
        alignPinnedTargetNow();
        settleFrameB = requestAnimationFrame(() => {
          alignPinnedTargetNow();
        });
      });
      return () => {
        cancelAnimationFrame(settleFrameA);
        cancelAnimationFrame(settleFrameB);
      };
    }
    const comment = moveTo.comment;
    let frame = 0;
    let syncFrame = 0;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const until = performance.now() + 4_000;
    const syncCommentAnchorOffset = () => {
      const scroller = scroll.current;
      const section = sections.current.get(moveTo.id);
      if (!scroller || !section) return;
      const viewportTop = scroller.getBoundingClientRect().top;
      const sectionTop = section.getBoundingClientRect().top;
      viewportAnchorRef.current = {
        id: moveTo.id,
        index: targetIdx,
        offsetTop: sectionTop - viewportTop,
      };
      lastScrollSampleRef.current = { top: scroller.scrollTop, at: performance.now() };
    };
    const locate = () => {
      const section = sections.current.get(moveTo.id);
      const target = matchingLine(section, comment.endLine, comment.side);
      if (!target) {
        if (performance.now() < until) frame = requestAnimationFrame(locate);
        return;
      }
      ignoreScrollUntil.current = performance.now() + 450;
      target.scrollIntoView?.({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
      // 同步刷新批注所在文件相对视口顶部的实际 offsetTop，防止上方文件加载把居中批注拽回文件头。
      syncCommentAnchorOffset();
      if (typeof requestAnimationFrame === 'function') {
        syncFrame = requestAnimationFrame(syncCommentAnchorOffset);
      }
      if (!reduced) {
        syncTimer = setTimeout(syncCommentAnchorOffset, 480);
      }
      if (!reduced) target.animate?.([
        { boxShadow: 'inset 0 0 0 2px var(--review)' }, { boxShadow: 'inset 0 0 0 0 transparent' },
      ], { duration: 1050, iterations: 2 });
    };
    frame = requestAnimationFrame(locate);
    return () => {
      cancelAnimationFrame(frame);
      if (syncFrame) cancelAnimationFrame(syncFrame);
      if (syncTimer !== null) clearTimeout(syncTimer);
    };
  }, [activeViewing, alignPinnedTargetNow, contentReady, hasMoveToTarget, moveTo, revealFile, root, useVirtualizedSections]);

  // 当某个 Diff 段落高度变化时：缓存实测高度，并执行锚点防漂移补偿（上方加载向上挤压，下方加载向下延伸）。
  const handleMeasureBodyHeight = React.useCallback((id: string, height: number) => {
    if (height > 24) {
      measuredHeights.current.set(id, Math.round(height));
    }
    const scroller = scroll.current;
    if (!scroller) return;

    // 1. 若用户刚从右侧点选并钉住了目标文件：立即把目标文件钉回视口顶部，绝不让上方懒加载把它冲走。
    if (pinnedTargetRef.current && !pinnedTargetRef.current.hasComment) {
      alignPinnedTargetNow();
      return;
    }

    // 2. 非虚拟化模式下的常规浏览态：若变化段落位于当前视口锚点上方，同步反向补偿 scrollTop 向上挤压。
    // 用户正在拖拽滚动条滑块时让位于手动拖拽，避免持续撑高将滑块拉回旧位置。
    if (!useVirtualizedSections && viewportAnchorRef.current && !scrollbarDraggingRef.current) {
      const currentFiles = filesRef.current;
      const changedIdx = currentFiles.findIndex((file) => gitFileId(file) === id);
      const anchor = viewportAnchorRef.current;
      const anchorIdx = currentFiles.findIndex((file) => gitFileId(file) === anchor.id);
      if (
        changedIdx >= 0 &&
        anchorIdx >= 0 &&
        shouldCompensateScrollForItemResize({ itemIndex: changedIdx, anchorIndex: anchorIdx })
      ) {
        const anchorEl = sections.current.get(anchor.id);
        if (anchorEl) {
          const viewport = scroller.getBoundingClientRect();
          const currentOffsetTop = anchorEl.getBoundingClientRect().top - viewport.top;
          const drift = currentOffsetTop - anchor.offsetTop;
          if (Math.abs(drift) >= 1) {
            ignoreScrollUntil.current = performance.now() + 180;
            scroller.scrollTop = Math.max(0, scroller.scrollTop + drift);
          }
        }
      }
    }
  }, [alignPinnedTargetNow, useVirtualizedSections]);

  const handleSyncVisibleRange = React.useCallback(
    (visibleRange: VisibleIndexRange | null) => {
      if (!visibleRange || fastScrollingRef.current) return;
      // 装新必卸旧：严格围绕当前可见区间保留 ±1 缓冲，及时卸载已滚远的 Diff 编辑器。
      setRenderWindow((prev) =>
        pruneDiffWindowToVisible(prev, filesRef.current.length, visibleRange, DIFF_VISIBLE_OFFSCREEN_BUFFER),
      );
    },
    [],
  );

  const fitViewport = React.useCallback((viewport: DOMRect) => {
    if (fastScrollingRef.current) return;
    const win = renderWindowRef.current;
    const visibleHint = useVirtualizedSections
      ? virtualBridgeRef.current?.getVisibleIndexRange() ?? null
      : null;
    if (useVirtualizedSections && visibleHint) {
      const pruned = pruneDiffWindowToVisible(
        win,
        files.length,
        visibleHint,
        DIFF_VISIBLE_OFFSCREEN_BUFFER,
      );
      if (pruned !== win) setRenderWindow((prev) => (prev === win ? pruned : prev));
      return;
    }
    // 非虚拟化模式下（<= 16 文件）同样扫描真实可见区间，按 [visStart - 1, visEnd + 1] 紧致装载与卸载远端。
    if (viewport.bottom > viewport.top) {
      let visStart = -1;
      let visEnd = -1;
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const rect = file && sections.current.get(gitFileId(file))?.getBoundingClientRect();
        if (!rect) continue;
        if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
          if (visStart === -1) visStart = i;
          visEnd = i;
        } else if (visStart !== -1 && rect.top >= viewport.bottom) {
          break;
        }
      }
      if (visStart !== -1) {
        const pruned = pruneDiffWindowToVisible(
          win,
          files.length,
          { start: visStart, end: visEnd },
          DIFF_VISIBLE_OFFSCREEN_BUFFER,
        );
        if (pruned !== win) setRenderWindow((prev) => (prev === win ? pruned : prev));
        return;
      }
    }
    const next = fitDiffWindowToViewport(
      win,
      files.length,
      viewport,
      (i) => {
        const file = files[i];
        return file && sections.current.get(gitFileId(file))?.getBoundingClientRect();
      },
      visibleHint,
    );
    if (next !== win) setRenderWindow((prev) => (prev === win ? next : prev));
  }, [files, useVirtualizedSections]);

  // 自动定位不一定产生 scroll。首帧、扩窗和异步正文重排后都补齐视口，但不改变用户点选的文件。
  React.useEffect(() => {
    const scroller = scroll.current;
    if (!activeViewing || !contentReady || !scroller || !files.length) return;
    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null || useUiStore.getState().rightDragging) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!useUiStore.getState().rightDragging) {
          alignPinnedTargetNow();
          fitViewport(scroller.getBoundingClientRect());
        }
      });
    };
    schedule();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(scroller);
    for (let i = renderWindow.start; i <= renderWindow.end; i++) {
      const file = files[i];
      const section = file && sections.current.get(gitFileId(file));
      if (section) observer?.observe(section);
    }
    return () => {
      observer?.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [activeViewing, alignPinnedTargetNow, contentReady, fastScrolling, files, fitViewport, renderWindow]);

  const syncScrollAndStepWindow = React.useCallback(() => {
    const scroller = scroll.current;
    if (!scroller) return;
    const viewport = scroller.getBoundingClientRect();
    const win = renderWindowRef.current;

    // 导航钉住态期间：拒绝被动重排 scroll 篡改右侧选中项，同时保持钉住对齐与视口内必加载补齐。
    if (pinnedTargetRef.current && !pinnedTargetRef.current.hasComment) {
      alignPinnedTargetNow();
      fitViewport(viewport);
      return;
    }

    if (performance.now() >= ignoreScrollUntil.current) {
      let current: string | undefined;
      let currentIndex = -1;
      let currentOffsetTop = 0;
      for (let i = Math.max(0, win.start); i <= Math.min(files.length - 1, win.end); i++) {
        const file = files[i];
        if (!file) continue;
        const id = gitFileId(file);
        const rect = sections.current.get(id)?.getBoundingClientRect();
        if (!rect) continue;
        if (rect.top <= viewport.top + 30 && rect.bottom > viewport.top + 30) {
          current = id;
          currentIndex = i;
          currentOffsetTop = rect.top - viewport.top;
          break;
        }
      }
      // 若用户手动拉动滚动条大幅跳出当前活跃窗口，以当前视口真实可见区间为中心立即重新锚定窗口。
      if (!current && files.length > 0) {
        if (useVirtualizedSections) {
          const visibleRange = virtualBridgeRef.current?.getVisibleIndexRange() ?? null;
          const hitIndex =
            visibleRange?.start ?? virtualBridgeRef.current?.getTopVisibleIndex(scroller.scrollTop);
          if (hitIndex !== null && hitIndex !== undefined) {
            const hitFile = files[hitIndex];
            if (hitFile) {
              const id = gitFileId(hitFile);
              const hitRect = sections.current.get(id)?.getBoundingClientRect();
              viewportAnchorRef.current = {
                id,
                index: hitIndex,
                offsetTop: hitRect ? hitRect.top - viewport.top : 0,
              };
              if (id !== active) onActive(id);
              setRenderWindow((prev) =>
                visibleRange
                  ? pruneDiffWindowToVisible(prev, files.length, visibleRange, DIFF_VISIBLE_OFFSCREEN_BUFFER)
                  : buildAnchorDiffWindow(files.length, hitIndex),
              );
              return;
            }
          }
        } else {
          for (let i = 0; i < files.length; i++) {
            const id = gitFileId(files[i]!);
            const rect = sections.current.get(id)?.getBoundingClientRect();
            if (rect && rect.bottom > viewport.top + 30) {
              viewportAnchorRef.current = {
                id,
                index: i,
                offsetTop: rect.top - viewport.top,
              };
              if (id !== active) onActive(id);
              setRenderWindow(buildAnchorDiffWindow(files.length, i));
              return;
            }
          }
        }
      }
      if (current && currentIndex >= 0) {
        viewportAnchorRef.current = { id: current, index: currentIndex, offsetTop: currentOffsetTop };
        if (current !== active) onActive(current);
      }
    }

    fitViewport(viewport);
  }, [active, alignPinnedTargetNow, files, fitViewport, onActive, useVirtualizedSections]);

  const syncScrollAndStepWindowRef = React.useRef(syncScrollAndStepWindow);
  syncScrollAndStepWindowRef.current = syncScrollAndStepWindow;

  const handleScroll = React.useCallback(() => {
    const scroller = scroll.current;
    if (scroller) {
      const now = performance.now();
      const top = scroller.scrollTop;
      const prev = lastScrollSampleRef.current;
      // 无论是否处于程序化跳转/补偿期均实时刷新采样点，杜绝跨文件直达后轻拨滚轮被旧坐标误判为高速甩滚。
      lastScrollSampleRef.current = { top, at: now };
      if (
        !pinnedTargetRef.current &&
        performance.now() >= ignoreScrollUntil.current &&
        prev &&
        isFastDiffScrollVelocity(top - prev.top, now - prev.at)
      ) {
        if (!fastScrollingRef.current) {
          fastScrollingRef.current = true;
          setFastScrolling(true);
        }
        if (fastScrollSettleTimerRef.current !== null) {
          clearTimeout(fastScrollSettleTimerRef.current);
        }
        fastScrollSettleTimerRef.current = setTimeout(() => {
          fastScrollSettleTimerRef.current = null;
          fastScrollingRef.current = false;
          setFastScrolling(false);
          syncScrollAndStepWindowRef.current();
        }, DIFF_FAST_SCROLL_SETTLE_MS);
        return;
      }
    }
    if (scrollRaf.current !== null) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null;
      syncScrollAndStepWindowRef.current();
    });
  }, []);

  const toggle = React.useCallback((id: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }), []);

  const attachSection = React.useCallback((id: string, node: HTMLElement | null) => {
    if (node) sections.current.set(id, node);
    else sections.current.delete(id);
  }, []);

  // 按文件索引预聚合批注，消除数百个 Diff 文件渲染时的 O(files × comments) 过滤与新数组引用抖动。
  const commentsByFileId = React.useMemo(() => {
    const map = new Map<string, PendingReviewComment[]>();
    if (comments.length === 0) return map;
    for (const item of comments) {
      if (item.staged === undefined || item.staged === true) {
        const stagedKey = `staged::${item.filePath}`;
        const bucket = map.get(stagedKey);
        if (bucket) bucket.push(item);
        else map.set(stagedKey, [item]);
      }
      if (item.staged === undefined || item.staged === false) {
        const unstagedKey = `unstaged::${item.filePath}`;
        const bucket = map.get(unstagedKey);
        if (bucket) bucket.push(item);
        else map.set(unstagedKey, [item]);
      }
    }
    return map;
  }, [comments]);

  // 三栏合并解决模式拉取冲突三阶段（:1: base / :2: ours / :3: theirs）原文
  React.useEffect(() => {
    if (!mergeFile || !root) {
      setMergeContents(null);
      setMergeLoading(false);
      return;
    }
    let cancelled = false;
    setMergeLoading(true);
    void useWorkspaceStore
      .getState()
      .loadFileDiffContents({
        workspaceRoot: root,
        relativePath: mergeFile.path,
        staged: false,
      })
      .then((res) => {
        if (!cancelled) {
          setMergeContents(res);
          setMergeLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMergeContents(null);
          setMergeLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mergeFile?.path, root]);

  const handleApplyThreeWayResolved = React.useCallback(
    async (resolvedContent: string, markStaged: boolean) => {
      if (!mergeFile || !mergeContents || !root) return;
      const ws = useWorkspaceStore.getState();
      ws.updateFileDraft(
        root,
        mergeFile.path,
        resolvedContent,
        mergeContents.newSha256 || '',
        mergeContents.newContent,
      );
      const saveRes = await ws.saveFileDraft(root, mergeFile.path, {
        createIfMissing: Boolean(mergeContents.newMissing),
      });
      if (!saveRes.ok) {
        if (saveRes.conflict) {
          useUiStore.getState().pushToast(t('files.preview.conflictToast'), 'error');
        } else if (saveRes.error) {
          useUiStore.getState().pushToast(saveRes.error, 'error');
        }
        return;
      }
      if (markStaged) {
        await ws.stageFiles(root, [mergeFile.path], false);
        useUiStore.getState().pushToast(t('common:diff.merge.allResolved'), 'success');
        setMergeFileId(null);
      } else {
        useUiStore.getState().pushToast(t('files.preview.savedToast'), 'success');
      }
    },
    [mergeContents, mergeFile, root, t],
  );

  // Diff 视图内悬浮查找：连续流限定当前活跃 section（BUG 0139）。
  const getActiveDiffSectionRoot = React.useCallback(
    () => (activeFileId ? sections.current.get(activeFileId) ?? null : null),
    [activeFileId],
  );
  const ensureActiveDiffExpanded = React.useCallback(() => {
    if (!activeFileId) return;
    setCollapsed((prev) => {
      if (!prev.has(activeFileId)) return prev;
      const next = new Set(prev);
      next.delete(activeFileId);
      return next;
    });
  }, [activeFileId]);
  const findController = useSheetFindController({
    mode: activeFile ? 'diff' : 'none',
    canReplace: false,
    contentVersion: `${activeFileId}::${mode}::${activeFileDiff?.unifiedDiff.length ?? 0}::${collapsed.has(activeFileId) ? '1' : '0'}`,
    shortcutsEnabled: Boolean(activeViewing && contentReady && !hasBlockingModalOpen),
    sheetRef: sheet,
    getDomRoot: getActiveDiffSectionRoot,
    onBeforeOpen: ensureActiveDiffExpanded,
  });

  // 点击 Diff 空白处或外部区域时释放受控行选高亮与评论弹出框（穿透 Shadow DOM 检查事件路径）。
  React.useEffect(() => {
    if (!selection) return;
    const handlePointerDown = (event: PointerEvent) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      const keepOpen = path.some((node) => {
        if (!(node instanceof Element)) return false;
        const slot = node.getAttribute('data-slot');
        if (slot === 'git-review-draft') {
          return true;
        }
        // 正在点击行号列重新拖选代码行时交由 DiffViewer / RibbonDiffEditor 接管，不提前打断拖拽。
        return (
          node.hasAttribute('data-column-number') ||
          node.hasAttribute('data-line-number') ||
          node.classList.contains('verdor-diff-lineNumbers')
        );
      });
      if (!keepOpen) {
        setSelection(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [selection]);

  return (
    <div ref={sheet} data-slot="right-git-sheet" className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-10 shrink-0 items-center justify-end gap-1.5 border-b border-border px-2 text-xs">
        <div className="inline-flex items-center gap-0.5">
          <button type="button" className={iconButton} disabled={index <= 0} aria-label={t('git.diffSheet.prevFileAria')}
            onClick={() => {
              const target = files[index - 1];
              if (!target) return;
              onNavigate(target);
            }}><ChevronLeft className="size-3.5" /></button>
          <span className="px-1 font-mono tabular">{files.length ? Math.max(0, index) + 1 : 0}/{files.length}</span>
          <button type="button" className={iconButton} disabled={index >= files.length - 1} aria-label={t('git.diffSheet.nextFileAria')}
            onClick={() => {
              const target = files[index + 1];
              if (!target) return;
              onNavigate(target);
            }}><ChevronRight className="size-3.5" /></button>
        </div>
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
        <div data-slot="git-diff-utility-actions" className="inline-flex items-center gap-1">
          <ActionTooltip content={t('git.diffSheet.findInDiffTitle')} side="bottom">
            <button
              type="button"
              data-slot="git-diff-find-btn"
              aria-pressed={findController.open}
              disabled={!activeFile}
              aria-label={t('git.diffSheet.findInDiffAria')}
              className={cn(iconButton, findController.open && 'bg-accent text-emphasis')}
              onClick={findController.toggleFind}
            >
              <Search className="size-3.5" strokeWidth={1.75} />
            </button>
          </ActionTooltip>
          <ActionTooltip
            content={wrapLines ? t('common:codeBlock.disableWrap') : t('common:codeBlock.enableWrap')}
            side="bottom"
          >
            <button
              type="button"
              data-slot="git-diff-wrap-toggle"
              aria-label={wrapLines ? t('common:codeBlock.disableWrap') : t('common:codeBlock.enableWrap')}
              aria-pressed={wrapLines}
              className={cn(iconButton, wrapLines && 'bg-accent text-emphasis')}
              onClick={() => useUiStore.getState().toggleCodeWrap()}
            >
              <WrapText className="size-3.5" strokeWidth={1.75} />
            </button>
          </ActionTooltip>
          <ActionTooltip
            content={allFolded ? t('git.diffSheet.expandAll') : t('git.diffSheet.collapseAll')}
            side="bottom"
          >
            <button
              type="button"
              data-slot="git-diff-collapse-all-btn"
              aria-pressed={allFolded}
              disabled={!files.length}
              aria-label={allFolded ? t('git.diffSheet.expandAll') : t('git.diffSheet.collapseAll')}
              className={cn(iconButton, allFolded && 'bg-accent text-foreground')}
              onClick={() => setCollapsed(allFolded ? new Set() : new Set(files.map(gitFileId)))}
            >
              {allFolded ? (
                <ChevronsUpDown className="size-3.5" strokeWidth={1.75} />
              ) : (
                <ChevronsDownUp className="size-3.5" strokeWidth={1.75} />
              )}
            </button>
          </ActionTooltip>
        </div>
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
        <SegmentedControl
          role="group"
          size="xs"
          dataSlot="git-diff-mode-group"
          ariaLabel={t('common:diff.viewModeGroup')}
          value={mode}
          onChange={(option) => useWorkspaceStore.getState().setDiffViewMode(option)}
          className="rounded-md bg-muted/75 p-0.5"
          itemClassName="size-6 min-h-0 rounded-sm p-0"
          options={[
            {
              value: 'unified',
              dataSlot: 'git-diff-mode-unified',
              ariaLabel: t('git.diffSheet.inlineDiff'),
              title: t('git.diffSheet.inlineDiff'),
              label: <Rows2 className="size-3.5" strokeWidth={1.75} />,
            },
            {
              value: 'split',
              dataSlot: 'git-diff-mode-split',
              ariaLabel: t('git.diffSheet.splitDiff'),
              title: t('git.diffSheet.splitDiff'),
              label: <Columns2 className="size-3.5" strokeWidth={1.75} />,
            },
          ]}
        />
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <FloatingFindBar {...findController.findBarProps} />
        <div ref={scroll} tabIndex={-1} onScroll={handleScroll}
          onWheel={releasePinnedNavigation}
          onTouchStart={releasePinnedNavigation}
          onTouchMove={releasePinnedNavigation}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              releasePinnedNavigation();
              scrollbarDraggingRef.current = true;
              const releaseDrag = () => {
                scrollbarDraggingRef.current = false;
                window.removeEventListener('pointerup', releaseDrag);
                window.removeEventListener('pointercancel', releaseDrag);
              };
              window.addEventListener('pointerup', releaseDrag, { once: true });
              window.addEventListener('pointercancel', releaseDrag, { once: true });
            }
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'ArrowDown' ||
              event.key === 'ArrowUp' ||
              event.key === 'PageDown' ||
              event.key === 'PageUp' ||
              event.key === 'Home' ||
              event.key === 'End' ||
              event.key === ' '
            ) {
              releasePinnedNavigation();
            }
          }}
          className={cn(
            mergeFile
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden outline-none select-none'
              : 'min-h-0 flex-1 overflow-auto outline-none select-text [overflow-anchor:none]',
            !mergeFile && comments.length && 'pb-14',
          )}>
        {!contentReady ? (
          <SheetContentLoading variant="diff" label={t('loading.diff')} />
        ) : mergeFile ? (
          <div data-slot="git-diff-three-way-merge-viewport" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {mergeLoading && !mergeContents ? (
              <SheetContentLoading variant="diff" label={t('loading.diff')} />
            ) : mergeContents &&
              mergeContents.isConflict &&
              !mergeContents.isBinary &&
              !mergeContents.truncated ? (
              <React.Suspense
                fallback={<SheetContentLoading variant="diff" label={t('common:diff.preparingView')} />}
              >
                <LazyThreeWayMergeEditor
                  filePath={mergeFile.path}
                  baseContent={mergeContents.baseContent}
                  oursContent={mergeContents.oursContent}
                  theirsContent={mergeContents.theirsContent}
                  baseMissing={mergeContents.baseMissing}
                  oursMissing={mergeContents.oursMissing}
                  theirsMissing={mergeContents.theirsMissing}
                  onApplyResolved={handleApplyThreeWayResolved}
                  onClose={() => setMergeFileId(null)}
                />
              </React.Suspense>
            ) : (
              <div className="flex flex-col items-start gap-2 p-4 text-xs text-muted-foreground">
                <p>
                  {mergeContents?.isBinary
                    ? t('files.preview.binaryUnsupported')
                    : mergeContents?.truncated
                      ? t('common:diff.largeFileFallbackNotice')
                      : t('git.diffSheet.sessionFallbackNotice')}
                </p>
                <button
                  type="button"
                  className="rounded border border-border bg-secondary px-2.5 py-1 text-foreground tx-fast cursor-pointer hover:bg-accent"
                  onClick={() => setMergeFileId(null)}
                >
                  {t('git.diffSheet.closeThreeWayMerge')}
                </button>
              </div>
            )}
          </div>
        ) : useVirtualizedSections && files.length > 0 ? (
          <GitDiffVirtualizedSections
            root={root}
            files={files}
            mode={mode}
            collapsed={collapsed}
            revealedFiles={revealedFiles}
            onRevealFile={revealFile}
            renderWindow={renderWindow}
            anchorIndex={anchorIndex}
            hasPendingMoveTo={hasPendingMoveTo}
            fastScrolling={fastScrolling}
            pinnedMountedFileIds={inlineEditingFileIds}
            getEffectiveAnchorIndexRef={getEffectiveAnchorIndexRef}
            getPinnedIndexRef={getPinnedIndexRef}
            onSyncVisibleRange={handleSyncVisibleRange}
            onPinnedSectionLayout={schedulePinnedAlignment}
            activeViewing={activeViewing}
            scrollRef={scroll}
            measuredHeightsRef={measuredHeights}
            bridgeRef={virtualBridgeRef}
            pendingScrollRef={pendingVirtualScrollRef}
            onMeasureBodyHeight={handleMeasureBodyHeight}
            onAttachSection={attachSection}
            onToggleSection={toggle}
            onOpenInFiles={handleOpenInFiles}
            onOpenThreeWayMerge={(target) => {
              onNavigate(target);
              setMergeFileId(gitFileId(target));
            }}
            onStageFile={onStage}
            writable={writable}
            commentsByFileId={commentsByFileId}
            onComment={onComment}
            onSelect={setSelection}
            onInlineEditChange={handleInlineCommentEditChange}
            selection={selection}
          />
        ) : (
          <>
            {!files.length && <p className="p-4 text-sm text-muted-foreground">{t('git.diffSheet.noChangesToReview')}</p>}
            {files.map((file, fileIndex) => {
              const id = gitFileId(file);
              const keepMountedForEdit =
                inlineEditingFileIds.has(id) || (selection !== null && gitFileId(selection.file) === id);
              const mountedInWindow = isIndexInDiffWindow(fileIndex, renderWindow) || keepMountedForEdit;
              const isAnchor = fileIndex === anchorIndex;
              return <GitDiffSection key={id} id={id} index={fileIndex} isLast={fileIndex === files.length - 1} root={root} file={file} mode={mode}
                collapsed={collapsed.has(id)} revealed={revealedFiles.has(id)} onReveal={revealFile}
                mountedInWindow={mountedInWindow} isAnchor={isAnchor}
                activeViewing={activeViewing}
                cachedBodyHeight={measuredHeights.current.get(id) ?? DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT}
                onMeasureBodyHeight={handleMeasureBodyHeight}
                onAttachSection={attachSection}
                onToggleSection={toggle}
                onOpenInFiles={handleOpenInFiles}
                onOpenThreeWayMerge={(target) => {
                  onNavigate(target);
                  setMergeFileId(gitFileId(target));
                }}
                onStageFile={onStage} writable={writable}
                comments={commentsByFileId.get(id) ?? EMPTY_DIFF_COMMENTS}
                onComment={onComment} onSelect={setSelection}
                onInlineEditChange={handleInlineCommentEditChange}
                selectedLines={selection && gitFileId(selection.file) === id ? selection.range : null} />;
            })}
          </>
        )}
        </div>
      </div>
      {pendingReview && <div className="pointer-events-none absolute inset-x-2 bottom-2 z-20 [&>*]:pointer-events-auto">{pendingReview}</div>}
      {selection && <ReviewDraft key={`${gitFileId(selection.file)}-${selection.range.start}-${selection.range.end}-${selection.range.side ?? 'additions'}`}
        selection={selection} sheet={sheet} scroll={scroll}
        findSection={() => sections.current.get(gitFileId(selection.file))}
        reserve={comments.length ? 54 : 0} onClose={() => setSelection(null)} onSubmit={(comment) => {
          const { file, range } = selection;
          const normalizedSide =
            range.start <= range.end
              ? (range.endSide ?? range.side ?? 'additions')
              : (range.side ?? range.endSide ?? 'additions');
          useWorkspaceStore.getState().addPendingReviewComment({
            workspaceRoot: root, staged: file.staged, filePath: file.path, comment,
            startLine: Math.min(range.start, range.end), endLine: Math.max(range.start, range.end),
            side: normalizedSide, isConflict: isGitConflict(file.status),
          });
          setSelection(null);
        }} />}
    </div>
  );
}

/**
 * 仅在真实浏览器 DOM 且文件数超过 {@link DIFF_SHEET_VIRTUAL_THRESHOLD} 时挂载的连续流虚拟化子列表（BUG 0190）。
 * 隔离 `@tanstack/react-virtual` Hook，确保小规模 Diff 与无真实 DOM 的单测零额外 Hook 开销。
 */
function GitDiffVirtualizedSections({
  root,
  files,
  mode,
  collapsed,
  revealedFiles,
  onRevealFile,
  renderWindow,
  anchorIndex,
  hasPendingMoveTo,
  fastScrolling,
  pinnedMountedFileIds,
  getEffectiveAnchorIndexRef,
  getPinnedIndexRef,
  onSyncVisibleRange,
  onPinnedSectionLayout,
  activeViewing,
  scrollRef,
  measuredHeightsRef,
  bridgeRef,
  pendingScrollRef,
  onMeasureBodyHeight,
  onAttachSection,
  onToggleSection,
  onOpenInFiles,
  onOpenThreeWayMerge,
  onStageFile,
  writable,
  commentsByFileId,
  onComment,
  onSelect,
  onInlineEditChange,
  selection,
}: {
  readonly root: string;
  readonly files: readonly EnrichedGitFile[];
  readonly mode: 'unified' | 'split';
  readonly collapsed: ReadonlySet<string>;
  readonly revealedFiles: ReadonlySet<string>;
  readonly onRevealFile: (id: string) => void;
  readonly renderWindow: DiffRenderWindow;
  readonly anchorIndex: number;
  readonly hasPendingMoveTo: boolean;
  readonly fastScrolling: boolean;
  readonly pinnedMountedFileIds: ReadonlySet<string>;
  readonly getEffectiveAnchorIndexRef: React.RefObject<() => number>;
  readonly getPinnedIndexRef: React.RefObject<() => number | null>;
  readonly onSyncVisibleRange: (range: VisibleIndexRange | null) => void;
  readonly onPinnedSectionLayout: () => void;
  readonly activeViewing: boolean;
  readonly scrollRef: React.RefObject<HTMLDivElement | null>;
  readonly measuredHeightsRef: React.RefObject<Map<string, number>>;
  readonly bridgeRef: React.MutableRefObject<DiffVirtualizerBridge | null>;
  readonly pendingScrollRef: React.MutableRefObject<number | null>;
  readonly onMeasureBodyHeight: (id: string, height: number) => void;
  readonly onAttachSection: (id: string, node: HTMLElement | null) => void;
  readonly onToggleSection: (id: string) => void;
  readonly onOpenInFiles: (file: EnrichedGitFile) => void;
  readonly onOpenThreeWayMerge: (file: EnrichedGitFile) => void;
  readonly onStageFile: (file: EnrichedGitFile) => void;
  readonly writable: boolean;
  readonly commentsByFileId: ReadonlyMap<string, PendingReviewComment[]>;
  readonly onComment: (comment: PendingReviewComment) => void;
  readonly onSelect: (value: ReviewSelection | null) => void;
  readonly onInlineEditChange: (fileId: string, editing: boolean) => void;
  readonly selection: ReviewSelection | null;
}) {
  const diffVirtualizer = useVirtualizer({
    count: files.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: React.useCallback(
      (idx: number) => {
        const file = files[idx];
        return file ? gitFileId(file) : `diff:${idx}`;
      },
      [files],
    ),
    estimateSize: React.useCallback(
      (idx: number) => {
        const file = files[idx];
        if (!file) return DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT + DIFF_SECTION_HEADER_ESTIMATE_PX;
        const id = gitFileId(file);
        if (collapsed.has(id)) return DIFF_SECTION_HEADER_ESTIMATE_PX;
        return (
          (measuredHeightsRef.current.get(id) ?? DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT) +
          DIFF_SECTION_HEADER_ESTIMATE_PX
        );
      },
      [collapsed, files, measuredHeightsRef],
    ),
    overscan: 1,
    initialRect: GIT_VIRTUAL_FALLBACK_RECT,
    observeElementRect: observeGitVirtualElementRect,
  });
  // 核心防漂移：常规浏览态下以当前锚定文件索引为分界，上方段落加载高度变化一律向上挤压补偿 scrollTop，
  // 锚定文件自身及下方段落高度变化则向下自然延伸；右侧点击钉住态交由 alignPinnedTargetNow 单一真源精准对齐，
  // 避免与 virtual-core 延迟补测产生单帧双补偿。
  diffVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item) => {
    if (getPinnedIndexRef.current() !== null) return false;
    return shouldCompensateScrollForItemResize({
      itemIndex: item.index,
      anchorIndex: getEffectiveAnchorIndexRef.current(),
    });
  };
  const virtualizerRef = React.useRef(diffVirtualizer);
  virtualizerRef.current = diffVirtualizer;

  const computeVisibleIndexRange = React.useCallback((): VisibleIndexRange | null => {
    const items = virtualizerRef.current.getVirtualItems();
    if (items.length === 0) return null;
    const scroller = scrollRef.current;
    const scrollTop = scroller?.scrollTop ?? virtualizerRef.current.scrollOffset ?? 0;
    const viewportHeight =
      scroller?.clientHeight || virtualizerRef.current.scrollRect?.height || GIT_VIRTUAL_FALLBACK_RECT.height;
    const viewportBottom = scrollTop + viewportHeight;
    let start = -1;
    let end = -1;
    for (const item of items) {
      if (item.end > scrollTop && item.start < viewportBottom) {
        if (start === -1) start = item.index;
        end = item.index;
      }
    }
    if (start === -1) {
      return { start: items[0]!.index, end: items[items.length - 1]!.index };
    }
    return { start, end };
  }, [scrollRef]);

  React.useLayoutEffect(() => {
    bridgeRef.current = {
      scrollToIndex: (index) => {
        virtualizerRef.current.scrollToIndex(index, { align: 'start', behavior: 'auto' });
      },
      getTopVisibleIndex: (scrollTop) => {
        const items = virtualizerRef.current.getVirtualItems();
        const hit = items.find((item) => item.end > scrollTop + 30) ?? items[0];
        return hit ? hit.index : null;
      },
      getVisibleIndexRange: computeVisibleIndexRange,
    };
    if (pendingScrollRef.current !== null) {
      const targetIdx = pendingScrollRef.current;
      pendingScrollRef.current = null;
      virtualizerRef.current.scrollToIndex(targetIdx, { align: 'start', behavior: 'auto' });
      onPinnedSectionLayout();
    }
    return () => {
      bridgeRef.current = null;
    };
  }, [bridgeRef, computeVisibleIndexRange, onPinnedSectionLayout, pendingScrollRef]);

  React.useEffect(() => {
    virtualizerRef.current.measure();
  }, [collapsed]);

  const virtualItems = diffVirtualizer.getVirtualItems();
  const visibleRange = computeVisibleIndexRange();
  const pinnedIndex = getPinnedIndexRef.current();
  // 若仍在等待首帧或点击直达滚向目标索引（尚未进入当前视口），暂不对旧视口抢跑挂载，
  // 避免点选第 12 个文件打开抽屉瞬间把 0..4 号文件误加载进通道。
  const awaitingPinnedArrival =
    hasPendingMoveTo ||
    pendingScrollRef.current !== null ||
    (pinnedIndex !== null &&
      visibleRange !== null &&
      (pinnedIndex < visibleRange.start || pinnedIndex > visibleRange.end));
  const vStart = virtualItems.length > 0 ? virtualItems[0]!.index : anchorIndex;
  const vEnd = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : anchorIndex;

  // 若当前可见虚拟项已落出 renderWindow 或离屏旧段超出紧致缓冲，停滚/慢滚时同步装载可见并卸载远端。
  const visibleStart = visibleRange?.start ?? -1;
  const visibleEnd = visibleRange?.end ?? -1;
  React.useEffect(() => {
    if (fastScrolling || awaitingPinnedArrival || visibleStart < 0 || visibleEnd < visibleStart) return;
    const expectedStart = Math.max(0, visibleStart - DIFF_VISIBLE_OFFSCREEN_BUFFER);
    const expectedEnd = Math.min(files.length - 1, visibleEnd + DIFF_VISIBLE_OFFSCREEN_BUFFER);
    if (renderWindow.start !== expectedStart || renderWindow.end !== expectedEnd) {
      onSyncVisibleRange({ start: visibleStart, end: visibleEnd });
    }
  }, [
    awaitingPinnedArrival,
    fastScrolling,
    files.length,
    onSyncVisibleRange,
    renderWindow.end,
    renderWindow.start,
    visibleEnd,
    visibleStart,
  ]);

  const windowTouchesViewport =
    renderWindow.start <= renderWindow.end &&
    renderWindow.end >= vStart - 2 &&
    renderWindow.start <= vEnd + 2;
  const sliceStart = Math.max(
    0,
    windowTouchesViewport ? Math.min(vStart, renderWindow.start) : vStart,
  );
  const sliceEnd = Math.min(
    files.length - 1,
    windowTouchesViewport ? Math.max(vEnd, renderWindow.end) : vEnd,
  );
  const measurements = diffVirtualizer.measurementsCache;
  const firstMeasure = measurements[sliceStart];
  const lastMeasure = measurements[sliceEnd];
  const topSpacerPx = firstMeasure ? firstMeasure.start : 0;
  const bottomSpacerPx = lastMeasure
    ? Math.max(0, diffVirtualizer.getTotalSize() - lastMeasure.end)
    : 0;

  React.useLayoutEffect(() => {
    onPinnedSectionLayout();
  }, [onPinnedSectionLayout, sliceStart, sliceEnd, topSpacerPx]);

  return (
    <div data-slot="git-diff-virtual-flow" data-virtualized="true">
      {topSpacerPx > 0 ? (
        <div
          data-slot="git-diff-virtual-top-spacer"
          style={{ height: topSpacerPx }}
          aria-hidden="true"
        />
      ) : null}
      {files.slice(sliceStart, sliceEnd + 1).map((file, offset) => {
        const fileIndex = sliceStart + offset;
        const id = gitFileId(file);
        const isVisibleInViewport =
          !fastScrolling &&
          !awaitingPinnedArrival &&
          visibleRange !== null &&
          fileIndex >= visibleRange.start &&
          fileIndex <= visibleRange.end;
        const keepMountedForEdit =
          pinnedMountedFileIds.has(id) || (selection !== null && gitFileId(selection.file) === id);
        // 停滚或慢滚时：视口内可见文件 100% 立即装载；处于行内编辑中的文件豁免卸载防止丢失草稿。
        const mountedInWindow =
          isIndexInDiffWindow(fileIndex, renderWindow) || isVisibleInViewport || keepMountedForEdit;
        const isAnchor = fileIndex === anchorIndex;
        return (
          <GitDiffSection
            key={id}
            id={id}
            index={fileIndex}
            isLast={fileIndex === files.length - 1}
            root={root}
            file={file}
            mode={mode}
            collapsed={collapsed.has(id)}
            revealed={revealedFiles.has(id)}
            onReveal={onRevealFile}
            mountedInWindow={mountedInWindow}
            isAnchor={isAnchor}
            activeViewing={activeViewing}
            cachedBodyHeight={measuredHeightsRef.current.get(id) ?? DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT}
            onMeasureBodyHeight={onMeasureBodyHeight}
            onAttachSection={onAttachSection}
            measureElement={diffVirtualizer.measureElement}
            onToggleSection={onToggleSection}
            onOpenInFiles={onOpenInFiles}
            onOpenThreeWayMerge={onOpenThreeWayMerge}
            onStageFile={onStageFile}
            writable={writable}
            comments={commentsByFileId.get(id) ?? EMPTY_DIFF_COMMENTS}
            onComment={onComment}
            onSelect={onSelect}
            onInlineEditChange={onInlineEditChange}
            selectedLines={selection && gitFileId(selection.file) === id ? selection.range : null}
          />
        );
      })}
      {bottomSpacerPx > 0 ? (
        <div
          data-slot="git-diff-virtual-bottom-spacer"
          style={{ height: bottomSpacerPx }}
          aria-hidden="true"
        />
      ) : null}
    </div>
  );
}

/**
 * 仅在当前文件处于活跃挂载窗口且未折叠时才挂载的 Diff 正文子组件：
 * 将 `fileDiffCache` 订阅、冲突文件读取、拉取队列与 `ResizeObserver` 严格隔离在此处，
 * 避免数百个离屏 `GitDiffSection` 持有数百份 Store 订阅与副作用。
 */
const GitDiffSectionBody = React.memo(function GitDiffSectionBody({
  id,
  root,
  file,
  mode,
  revealed,
  onReveal,
  isAnchor,
  activeViewing,
  cachedBodyHeight,
  writable,
  conflict,
  onMeasureBodyHeight,
  comments,
  onComment,
  onSelect,
  onInlineEditChange,
  selectedLines,
  pointerRef,
}: {
  readonly id: string;
  readonly root: string;
  readonly file: EnrichedGitFile;
  readonly mode: 'unified' | 'split';
  readonly revealed: boolean;
  readonly onReveal: (id: string) => void;
  readonly isAnchor: boolean;
  readonly activeViewing: boolean;
  readonly cachedBodyHeight: number;
  readonly writable: boolean;
  readonly conflict: boolean;
  readonly onMeasureBodyHeight: (id: string, height: number) => void;
  readonly comments: readonly PendingReviewComment[];
  readonly onComment: (comment: PendingReviewComment) => void;
  readonly onSelect: (value: ReviewSelection | null) => void;
  readonly onInlineEditChange: (fileId: string, editing: boolean) => void;
  readonly selectedLines?: SelectedLineRange | null;
  readonly pointerRef: React.RefObject<{ x: number; y: number } | undefined>;
}) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const key = fileDiffKey(root, file.path, file.staged);
  const storeDiff = useWorkspaceStore((state) => state.fileDiffCache[key]);
  // BUG 0175：保留同文件最近一次有效 Diff 防止后台静默刷新时出现单帧 undefined 闪出加载占位并导致滚动高度塌缩。
  const lastValidDiffRef = React.useRef<{ readonly key: string; readonly diff: NonNullable<typeof storeDiff> } | null>(null);
  if (error !== null) {
    lastValidDiffRef.current = null;
  } else if (storeDiff) {
    lastValidDiffRef.current = { key, diff: storeDiff };
  } else if (lastValidDiffRef.current && lastValidDiffRef.current.key !== key) {
    lastValidDiffRef.current = null;
  }
  const diff =
    storeDiff ??
    (error === null && lastValidDiffRef.current?.key === key ? lastValidDiffRef.current.diff : undefined);
  const { preview } = useWorkspaceFile(root, conflict ? file.path : null);
  const conflictText = preview && !preview.truncated && /^<<<<<<< /m.test(preview.textContent) ? preview.textContent : undefined;
  const filePath = file.path;
  const staged = file.staged;
  const statusLetter = gitStatusLetter(file.status);

  const [full, setFull] = React.useState<GetFileDiffContentsResponse__Output | null>();
  const wrap = useUiStore((state) => state.codeWrap);

  const preFetchGate = resolveDiffHiddenGate({
    statusLetter,
    fileAdded: file.added,
    fileRemoved: file.removed,
    revealed,
  });
  const preContentsGate = resolveDiffHiddenGate({
    statusLetter,
    fileAdded: file.added,
    fileRemoved: file.removed,
    diffAdditions: diff?.additions,
    diffDeletions: diff?.deletions,
    revealed,
  });
  const hiddenGate = resolveDiffHiddenGate({
    statusLetter,
    fileAdded: file.added,
    fileRemoved: file.removed,
    diffAdditions: diff?.additions,
    diffDeletions: diff?.deletions,
    contents: full,
    revealed,
  });

  const showSplit =
    mode === 'split' && !conflict && !diff?.isBinary && preContentsGate === null;
  React.useEffect(() => {
    if (!showSplit || !diff) {
      setFull(undefined);
      return;
    }
    if (!activeViewing) return;
    const controller = new AbortController();
    void useWorkspaceStore.getState().loadFileDiffContents({
      workspaceRoot: root, relativePath: filePath, staged, oldRelativePath: file.oldPath ?? '',
    }, controller.signal).catch(() => null).then((value) => {
      if (!controller.signal.aborted) setFull(value);
    });
    return () => controller.abort();
  }, [activeViewing, showSplit, root, filePath, staged, file.oldPath, diff?.unifiedDiff, attempt]);

  const skipPreFetch = preFetchGate !== null;

  // 仅在处于激活查看态、挂载于活跃窗口且未被全删/超长门控拦截时入队拉取；卸载或失活时立即取消。
  React.useEffect(() => {
    if (!activeViewing || skipPreFetch) {
      useWorkspaceStore.getState().cancelQueuedFileDiff(root, filePath, staged);
      return;
    }
    setError(null);
    if (storeDiff && storeDiff.source !== 'session_fallback') return;
    let current = true;
    void useWorkspaceStore
      .getState()
      .loadFileDiff(root, filePath, staged, { priority: isAnchor ? 'high' : 'normal' })
      .catch((err: unknown) => {
        if (err instanceof DiffLoadCancelledError) return;
        if (current) setError(String(err));
      });
    return () => {
      current = false;
      useWorkspaceStore.getState().cancelQueuedFileDiff(root, filePath, staged);
    };
  }, [activeViewing, skipPreFetch, root, filePath, staged, isAnchor, storeDiff?.source, file.diffPatch, attempt]);

  const hasSettledBody = Boolean(hiddenGate || error !== null || diff || conflictText);

  // 记录已挂载真实正文高度，以便滚出活跃窗口时保留准确占位高度；避免将临时 loading 占位误存为真实高度。
  React.useEffect(() => {
    if (!hasSettledBody || !bodyRef.current || typeof ResizeObserver === 'undefined') {
      return;
    }
    const el = bodyRef.current;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.height > 24) {
        onMeasureBodyHeight(id, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasSettledBody, id, onMeasureBodyHeight]);

  const annotations: DiffLineAnnotation<unknown>[] = React.useMemo(
    () =>
      comments.map((item) => ({
        lineNumber: item.endLine,
        side: item.side ?? 'additions',
        metadata: item,
      })),
    [comments],
  );

  const handleLineSelectionEnd = React.useCallback(
    (range: SelectedLineRange | null) =>
      onSelect(range && { file, range, pointer: pointerRef.current }),
    [file, onSelect, pointerRef],
  );

  const renderInlineAnnotation = React.useCallback(
    ({ metadata }: DiffLineAnnotation<unknown>) => {
      const item = metadata as PendingReviewComment;
      return (
        <GitInlineCommentCard
          key={item.id}
          item={item}
          onJump={onComment}
          onEditStateChange={(editing) => onInlineEditChange(id, editing)}
        />
      );
    },
    [id, onComment, onInlineEditChange],
  );

  return (
    <div ref={bodyRef}>
      {hiddenGate ? (
        <DiffDeferredGateBanner gate={hiddenGate} onReveal={() => onReveal(id)} />
      ) : error !== null ? <FileLoadError operation="diff" message={error} onRetry={() => setAttempt((n) => n + 1)} />
        : diff?.isBinary ? (
          <div className="p-2">
            <p className="rounded bg-muted/50 p-3 text-xs">{t('files.preview.binaryUnsupported')}</p>
          </div>
        )
        : showSplit && full === undefined && diff ? <SheetContentLoading variant="diff" label={t('loading.diff')} />
        : showSplit && full && !full.isBinary && !full.truncated && !full.isConflict ? (
          <React.Suspense fallback={<SheetContentLoading variant="diff" label={t('loading.diff')} />}>
            <LazyRibbonDiffEditor filePath={filePath} embeddedInFlow layoutMode="ribbon" mirrorGutter collapseUnchanged
              oldContent={full.oldContent} newContent={full.newContent}
              missingSide={full.oldMissing ? 'left' : full.newMissing ? 'right' : null}
              editableSide="none" wrapLines={wrap}
              selectedLines={selectedLines} lineAnnotations={annotations} onLineSelectionEnd={handleLineSelectionEnd}
              renderAnnotation={renderInlineAnnotation}
            />
          </React.Suspense>
        ) : diff || conflictText ? (
          <>
            <DiffViewer filePath={file.path} diff={diff?.unifiedDiff} mode={mode} wrapLines={wrap} hideHeader
              conflictContent={conflictText} selectedLines={selectedLines}
              lineAnnotations={annotations}
              onLineSelectionEnd={handleLineSelectionEnd}
              onMergeConflictAction={({ resolution, conflict: region }) => {
                const labels = {
                  current: t('common:diff.acceptCurrent'),
                  incoming: t('common:diff.acceptIncoming'),
                  both: t('common:diff.acceptBoth'),
                };
                // 当前 RPC 只能读取冲突文件。将区间和处理意图加入可发送的审阅队列。
                useWorkspaceStore.getState().addPendingReviewComment({
                  workspaceRoot: root, filePath: file.path, staged, startLine: region.startLineNumber,
                  endLine: region.endLineNumber, isConflict: true,
                  comment: t('git.diffSheet.conflictCommentPrompt', { resolution: labels[resolution] }),
                });
              }}
              renderAnnotation={renderInlineAnnotation} />
            {diff?.source === 'session_fallback' && <p className="px-3 pb-2 text-xs text-muted-foreground">{t('git.diffSheet.sessionFallbackNotice')}</p>}
            {diff?.truncated && <p className="px-3 pb-2 text-xs text-muted-foreground">{t('files.preview.diffTruncated')}</p>}
          </>
        ) : (
          <p
            style={{ minHeight: cachedBodyHeight }}
            className="p-3 text-xs text-muted-foreground"
          >
            {t('loading.diff')}
          </p>
        )}
    </div>
  );
});

const GitInlineCommentCard = React.memo(function GitInlineCommentCard({
  item,
  onJump,
  onEditStateChange,
}: {
  readonly item: PendingReviewComment;
  readonly onJump: (comment: PendingReviewComment) => void;
  readonly onEditStateChange?: (editing: boolean) => void;
}) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const [editing, setEditing] = React.useState(false);
  const editCbRef = React.useRef(onEditStateChange);
  editCbRef.current = onEditStateChange;
  React.useEffect(() => {
    if (!editing) return;
    editCbRef.current?.(true);
    return () => {
      editCbRef.current?.(false);
    };
  }, [editing]);

  return (
    <div
      data-slot="git-inline-comment-slot"
      className="flex items-start gap-2.5 border-y border-border bg-muted/35 px-3 py-2 text-xs select-none"
    >
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]"
      >
        <MessageSquareQuote className="size-3" strokeWidth={1.75} />
      </span>
      <div
        data-slot="git-inline-comment-card"
        className="min-w-0 flex-1 rounded-lg border border-[var(--verdor-lapis)]/40 bg-card px-3 py-2 shadow-xs"
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <button
            type="button"
            className="inline-flex min-w-0 items-center gap-1.5 text-left cursor-pointer"
            onClick={() => onJump(item)}
          >
            <span className="text-[11.5px] font-semibold text-foreground">{t('files.reviewDraft.cardTitle')}</span>
            <StatusMicroBadge tone="lapis" className="font-mono tabular">
              L{item.startLine}–L{item.endLine}
            </StatusMicroBadge>
            <StatusMicroBadge tone="primary">{t('files.reviewDraft.pendingBadge')}</StatusMicroBadge>
          </button>
          {!editing ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-slot="review-comment-edit-btn"
                aria-label={t('files.reviewDraft.editAria')}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                onClick={() => setEditing(true)}
              >
                {t('common:actions.edit')}
              </button>
              <button
                type="button"
                aria-label={t('files.reviewDraft.deleteAria')}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
                onClick={() => useWorkspaceStore.getState().removePendingReviewComment(item.id)}
              >
                {t('common:actions.remove')}
              </button>
            </div>
          ) : null}
        </div>
        {editing ? (
          <InlineReviewCommentEditor
            initialValue={item.comment}
            compact
            onSave={(nextText) => {
              useWorkspaceStore.getState().updatePendingReviewComment(item.id, nextText);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
            onRemove={() => {
              useWorkspaceStore.getState().removePendingReviewComment(item.id);
              setEditing(false);
            }}
          />
        ) : (
          <p
            title={t('files.reviewDraft.clickToEditTitle')}
            onClick={() => {
              if (shouldEnterInlineEditOnBodyClick()) {
                setEditing(true);
              }
            }}
            className="cursor-text select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground/90"
          >
            {item.comment}
          </p>
        )}
      </div>
    </div>
  );
});

function DiffDeferredGateBanner({
  gate,
  onReveal,
}: {
  readonly gate: DiffHiddenGate;
  readonly onReveal: () => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const notice =
    gate.kind === 'deleted'
      ? gate.lineCount > 0
        ? t('git.diffSheet.deletedHiddenNoticeWithLines', { count: gate.lineCount })
        : t('git.diffSheet.deletedHiddenNotice')
      : t('git.diffSheet.largeAddedHiddenNotice', { count: gate.lineCount });
  const actionLabel =
    gate.kind === 'deleted'
      ? t('git.diffSheet.loadDeletedContent')
      : t('git.diffSheet.loadLargeAddedContent');

  return (
    <div
      data-slot="git-diff-deferred-gate"
      data-gate-kind={gate.kind}
      className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground select-none"
    >
      <span className="min-w-0 truncate">{notice}</span>
      <button
        type="button"
        data-slot="git-diff-deferred-load-btn"
        onClick={onReveal}
        className="shrink-0 rounded-md border border-border bg-secondary px-2.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
      >
        {actionLabel}
      </button>
    </div>
  );
}

const GitDiffSection = React.memo(function GitDiffSection({ id, index, isLast = false, root, file, mode, collapsed, revealed, onReveal, mountedInWindow, isAnchor, activeViewing,
  cachedBodyHeight, onMeasureBodyHeight, onAttachSection, measureElement, onToggleSection, onOpenInFiles, onOpenThreeWayMerge, onStageFile, writable,
  comments, onComment, onSelect, onInlineEditChange, selectedLines }: {
  id: string;
  index?: number;
  isLast?: boolean;
  root: string;
  file: EnrichedGitFile;
  mode: 'unified' | 'split';
  collapsed: boolean;
  revealed: boolean;
  onReveal: (id: string) => void;
  mountedInWindow: boolean;
  isAnchor: boolean;
  activeViewing: boolean;
  cachedBodyHeight: number;
  onMeasureBodyHeight: (id: string, height: number) => void;
  onAttachSection: (id: string, node: HTMLElement | null) => void;
  measureElement?: (node: Element | null) => void;
  onToggleSection: (id: string) => void;
  onOpenInFiles: (file: EnrichedGitFile) => void;
  onOpenThreeWayMerge: (file: EnrichedGitFile) => void;
  onStageFile: (file: EnrichedGitFile) => void;
  writable: boolean;
  comments: readonly PendingReviewComment[];
  onComment: (comment: PendingReviewComment) => void;
  onSelect: (value: ReviewSelection | null) => void;
  onInlineEditChange: (fileId: string, editing: boolean) => void;
  selectedLines?: SelectedLineRange | null;
}) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const canOpenLocalFiles = useCanOpenLocalFiles();
  const section = React.useRef<HTMLElement>(null);
  const pointer = React.useRef<{ x: number; y: number } | undefined>(undefined);
  const conflict = isGitConflict(file.status);
  const statusCode = normalizeFileGitStatus(file.status);
  const statusTone = statusCode
    ? FILE_GIT_STATUS_META[statusCode].badgeClassName
    : 'bg-muted/60 text-muted-foreground';
  const isDeletedFile = gitStatusLetter(file.status) === 'D';
  const physicalPath = isDeletedFile
    ? null
    : resolvePhysicalLocalPath({ filePath: file.path, workspaceRoot: root });

  const handleOpenDiff = React.useCallback(() => {
    section.current?.scrollIntoView?.();
  }, []);

  const handleSectionRef = React.useCallback(
    (node: HTMLElement | null) => {
      section.current = node;
      onAttachSection(id, node);
      if (node && measureElement) {
        measureElement(node);
      }
    },
    [id, measureElement, onAttachSection],
  );

  return (
    <section
      data-slot="git-diff-section"
      data-index={index}
      data-mounted={mountedInWindow ? 'true' : 'false'}
      ref={handleSectionRef}
      onPointerUpCapture={(event) => { pointer.current = { x: event.clientX, y: event.clientY }; }}>
      <header className="sticky top-0 z-10 flex min-h-8 items-center gap-1.5 border-b border-border bg-muted px-2 text-xs">
        <button
          type="button"
          onPointerDown={(event) => {
            const descriptor = buildFileLabelDragDescriptor({
              sourceId: `git-diff-header:${root}:${id}`,
              filePath: file.path,
              workspaceRoot: root,
              isDiff: true,
            });
            startPendingLabelDrag(event, descriptor);
          }}
          onClick={(event) => {
            if (shouldSuppressLabelDragClick()) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            onToggleSection(id);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
          <FileTypeColorIcon filePath={file.path} size={14} className="shrink-0" />
          <span className="shrink-0 font-mono text-[length:var(--code-font-size)] font-medium">{getFileBasename(file.path)}</span>
          {file.oldPath && file.oldPath !== file.path ? (
            <span
              data-slot="git-diff-section-rename"
              className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground"
              title={`${file.oldPath} → ${file.path}`}
            >
              {file.oldPath} → {file.path}
            </span>
          ) : (
            <span className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground" title={file.path}>{file.path.slice(0, file.path.lastIndexOf('/') + 1)}</span>
          )}
        </button>
        <span
          data-slot="git-diff-section-status"
          data-git-status={statusCode ?? undefined}
          className={cn(
            'inline-flex size-[18px] shrink-0 items-center justify-center rounded-sm p-0 font-mono text-[10.5px] font-medium leading-none tabular-nums',
            statusTone,
          )}
        >
          {gitStatusLetter(file.status)}
        </span>
        <GitSectionHeaderDiffStat root={root} file={file} onOpenDiff={handleOpenDiff} />
        {comments.length > 0 && (
          <ActionTooltip content={t('git.pane.jumpToFileComment')} side="bottom">
            <button type="button" className="rounded bg-review/15 px-1.5 text-review" onClick={() => onComment(comments[0])}>
              {comments.length}
            </button>
          </ActionTooltip>
        )}
        {conflict && writable ? (
          <>
            <button
              type="button"
              data-slot="git-section-three-way-merge-btn"
              className={cn(iconButton, 'inline-flex items-center gap-1 px-1.5 text-foreground')}
              onClick={() => onOpenThreeWayMerge(file)}
            >
              <GitMerge className="size-3.5" />
              <span>{t('git.diffSheet.openThreeWayMerge')}</span>
            </button>
            <button type="button" className={iconButton} onClick={() => onStageFile(file)}>
              {t('git.diffSheet.markResolved')}
            </button>
          </>
        ) : null}
        {!isDeletedFile ? (
          <ActionTooltip content={t('git.diffSheet.openInFiles')} side="bottom">
            <button
              type="button"
              data-slot="git-section-open-in-files-btn"
              className={iconButton}
              aria-label={t('git.diffSheet.openInFiles')}
              onClick={() => onOpenInFiles(file)}
            >
              <FileCode2 className="size-3.5" />
            </button>
          </ActionTooltip>
        ) : null}
        {canOpenLocalFiles && physicalPath ? (
          <ActionTooltip content={t('common:ui.localFileMenu.openWithDefaultApp')} side="bottom">
            <button
              type="button"
              data-slot="git-section-open-default-btn"
              className={iconButton}
              aria-label={t('common:ui.localFileMenu.openWithDefaultApp')}
              onClick={() => void openLocalFileWithFeedback(physicalPath)}
            >
              <ExternalLink className="size-3.5" />
            </button>
          </ActionTooltip>
        ) : null}
        <LocalFileActionsMenuButton
          physicalPath={physicalPath}
          dataSlot="git-diff-local-actions"
          buttonClassName={iconButton}
        />
      </header>
      {!collapsed && (
        !mountedInWindow ? (
          <div
            data-slot="git-diff-offscreen-placeholder"
            style={{ height: cachedBodyHeight }}
            className="bg-muted/15"
            aria-hidden="true"
          />
        ) : (
          <GitDiffSectionBody
            writable={writable}
            id={id}
            root={root}
            file={file}
            mode={mode}
            revealed={revealed}
            onReveal={onReveal}
            isAnchor={isAnchor}
            activeViewing={activeViewing}
            cachedBodyHeight={cachedBodyHeight}
            conflict={conflict}
            onMeasureBodyHeight={onMeasureBodyHeight}
            comments={comments}
            onComment={onComment}
            onSelect={onSelect}
            onInlineEditChange={onInlineEditChange}
            selectedLines={selectedLines}
            pointerRef={pointer}
          />
        )
      )}
      {!collapsed ? (
        isLast ? (
          <div aria-hidden="true" className="border-b border-border" />
        ) : (
          <div
            aria-hidden="true"
            data-slot="git-diff-section-divider"
            className="h-px bg-[color-mix(in_oklch,var(--foreground)_12%,var(--border))]"
          />
        )
      ) : null}
    </section>
  );
});

function ReviewDraft({ selection, sheet, scroll, findSection, reserve, onClose, onSubmit }: {
  selection: ReviewSelection;
  sheet: React.RefObject<HTMLDivElement | null>;
  scroll: React.RefObject<HTMLDivElement | null>;
  findSection: () => HTMLElement | undefined;
  reserve: number;
  onClose: () => void;
  onSubmit: (text: string) => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const card = React.useRef<HTMLFormElement>(null);
  const [position, setPosition] = React.useState({ left: 8, top: 42, width: 300 });
  const [text, setText] = React.useState('');
  const { range, pointer, file } = selection;
  const start = Math.min(range.start, range.end);
  const end = Math.max(range.start, range.end);

  React.useLayoutEffect(() => {
    const update = () => {
      const viewport = sheet.current?.getBoundingClientRect();
      if (!viewport) return;
      const section = findSection();
      const side = range.endSide ?? range.side;
      const startEl = matchingLine(section, start, side);
      const endEl = matchingLine(section, end, side);
      const startRect = startEl?.getBoundingClientRect();
      const endRect = endEl?.getBoundingClientRect();
      const anchorEl = endEl ?? startEl;
      const fallback = section?.getBoundingClientRect();

      const selTop =
        (startRect && endRect
          ? Math.min(startRect.top, endRect.top)
          : (startRect?.top ?? endRect?.top ?? pointer?.y ?? fallback?.top ?? viewport.top + 44)) -
        viewport.top;
      const selBottom =
        (startRect && endRect
          ? Math.max(startRect.bottom, endRect.bottom)
          : (endRect?.bottom ?? startRect?.bottom ?? pointer?.y ?? fallback?.top ?? viewport.top + 44)) -
        viewport.top;

      const paneEl = anchorEl?.closest<HTMLElement>(
        '[data-slot="ribbon-diff-left-pane"], [data-slot="ribbon-diff-right-pane"], [data-slot="ribbon-diff-unified-pane"]',
      );
      const paneRect = paneEl?.getBoundingClientRect();
      const width = paneRect
        ? Math.min(344, Math.max(240, Math.min(paneRect.width - 16, viewport.width - 16)))
        : Math.min(344, viewport.width - 16);
      const height = card.current?.offsetHeight ?? 148;
      const topMin = 44;
      const limit = viewport.height - reserve - 8;
      const belowTop = selBottom + 8;
      const aboveTop = selTop - height - 8;
      let nextTop: number;
      if (belowTop + height <= limit) {
        nextTop = Math.max(topMin, belowTop);
      } else if (aboveTop >= topMin) {
        nextTop = aboveTop;
      } else {
        const spaceBelow = limit - selBottom;
        const spaceAbove = selTop - topMin;
        nextTop =
          spaceBelow >= spaceAbove
            ? Math.max(topMin, Math.min(limit - height, belowTop))
            : Math.max(topMin, Math.min(limit - height, aboveTop));
      }

      let anchorLeftViewport: number;
      if (paneEl && paneRect) {
        const leadingGutter = paneEl.querySelector<HTMLElement>('.cm-gutters-before');
        const gutterRight =
          leadingGutter && leadingGutter.getBoundingClientRect().width > 0
            ? leadingGutter.getBoundingClientRect().right + 8
            : paneRect.left + 10;
        anchorLeftViewport = gutterRight - viewport.left;
      } else {
        anchorLeftViewport =
          (pointer?.x ?? endRect?.left ?? startRect?.left ?? viewport.left + 8) - viewport.left;
      }

      setPosition({
        width,
        top: nextTop,
        left: Math.max(8, Math.min(viewport.width - width - 8, anchorLeftViewport)),
      });
    };
    const sheetEl = sheet.current;
    const scroller = scroll.current;
    const sectionEl = findSection();
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (sheetEl) observer?.observe(sheetEl);
    if (card.current) observer?.observe(card.current);
    if (sectionEl) observer?.observe(sectionEl);
    scroller?.addEventListener('scroll', update);
    // 捕获阶段监听内嵌 CM6 .cm-scroller 滚动，专注态下滚动时评论浮卡同步跟随选中行
    sheetEl?.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      scroller?.removeEventListener('scroll', update);
      sheetEl?.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [sheet, scroll, findSection, start, end, range, pointer, reserve]);

  return (
    <form ref={card} data-slot="git-review-draft" style={position} className="absolute z-30 rounded-xl border border-review/40 bg-card p-2.5 text-xs shadow-md"
      onSubmit={(event) => { event.preventDefault(); if (text.trim()) onSubmit(text.trim()); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (text.trim()) onSubmit(text.trim()); }
      }}>
      <div className="mb-1 flex items-center justify-between gap-2 text-review">
        <label className="truncate font-mono text-[length:var(--code-font-size)]" htmlFor="git-review-comment">{getFileBasename(file.path)} · L{start}–L{end}</label>
        <button className={iconButton} type="button" aria-label={t('files.reviewDraft.closeCommentAria')} onClick={onClose}>×</button>
      </div>
      <textarea id="git-review-comment" autoFocus value={text} rows={3} onChange={(event) => setText(event.target.value)}
        placeholder={t('git.diffSheet.commentPlaceholder')} className="w-full resize-none rounded-md border border-border bg-background p-2 outline-none select-text focus:border-review" />
      <button type="submit" disabled={!text.trim()} className="mt-1.5 rounded-md bg-primary px-2.5 py-1 text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-40">{t('files.reviewDraft.addPendingReview')}</button>
    </form>
  );
}

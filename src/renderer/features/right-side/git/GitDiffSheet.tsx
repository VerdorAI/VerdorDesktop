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
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsRight, MessageSquarePlus, MessageSquareQuote, Search } from 'lucide-react';
import type { DiffLineAnnotation, SelectedLineRange } from '@/components/common/diffTypes';
import { DiffViewer, extractValidDiffLineRanges } from '@/components/common/DiffViewer';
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
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { DiffFlipCounter } from '@/features/chat-timeline/DiffFlipCounter';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolvePhysicalLocalPath } from '@/lib/localFileActions';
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
import { SheetContentLoading } from '../SheetContentLoading';
import { useSheetExpandPhaseContext } from '../sheetExpandPhase';
import { FileLoadError } from '../FileLoadError';
import { useWorkspaceFile } from '../files/filePreview';
import { getFileBasename, type EnrichedGitFile } from '../rightPaneUtils';
import { gitFileId, gitStatusLetter, isGitConflict } from './gitChanges';
import {
  GIT_VIRTUAL_FALLBACK_RECT,
  isRealDomVirtualRuntime,
  observeGitVirtualElementRect,
} from './gitListVirtual';
import {
  buildAnchorDiffWindow,
  clampDiffWindow,
  DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT,
  fitDiffWindowToViewport,
  isIndexInDiffWindow,
  type DiffRenderWindow,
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

function resolveFirstDiffSelectionRange(
  section: HTMLElement | null | undefined,
  root: string,
  file: EnrichedGitFile,
): SelectedLineRange {
  const first =
    section?.querySelector('diffs-container')?.shadowRoot?.querySelector<HTMLElement>('[data-line]') ??
    section?.querySelector<HTMLElement>('[data-slot="diff-code-line"][data-line]');
  if (first) {
    const line = Number(first.getAttribute('data-line'));
    if (Number.isInteger(line) && line > 0) {
      const attrSide = first.getAttribute('data-side');
      const lineType = first.getAttribute('data-line-type');
      const isDeletion =
        attrSide === 'deletions' ||
        lineType === 'change-deletion' ||
        Boolean(first.closest?.('[data-deletions]'));
      const side: 'deletions' | 'additions' = isDeletion ? 'deletions' : 'additions';
      return { start: line, end: line, side, endSide: side };
    }
  }
  const cachedDiff =
    useWorkspaceStore.getState().fileDiffCache[fileDiffKey(root, file.path, file.staged)]?.unifiedDiff ??
    file.diffPatch ??
    '';
  const valid = extractValidDiffLineRanges(cachedDiff);
  if (valid.firstValidLine) {
    const { line, side } = valid.firstValidLine;
    return { start: line, end: line, side, endSide: side };
  }
  return { start: 1, end: 1 };
}

function matchingLine(section: HTMLElement | undefined, line: number, side?: SelectedLineRange['side']) {
  if (!section) return null;
  const shadow = section.querySelector('diffs-container')?.shadowRoot;
  if (shadow) {
    const query = `[data-line="${line}"]`;
    if (side === 'deletions') {
      return shadow.querySelector<HTMLElement>(
        `[data-deletions] ${query}, ${query}[data-line-type="change-deletion"], [data-alt-line="${line}"]`,
      );
    }
    return shadow.querySelector<HTMLElement>(
      `[data-additions] ${query}, ${query}:not([data-line-type="change-deletion"])`,
    );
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
  const { t } = useAppTranslation('rightSide');
  const { root, files, active, activeViewing = true, comments, moveTo, onActive, onNavigate, onComment, onClose, onStage, writable, pendingReview } = props;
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
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set());
  const [wide, setWide] = React.useState(false);
  const [selection, setSelection] = React.useState<ReviewSelection | null>(null);
  const requestedMode = useWorkspaceStore((state) => state.diffViewMode);
  const mode = requestedMode === 'auto' ? wide ? 'split' : 'unified' : requestedMode;
  const index = files.findIndex((file) => gitFileId(file) === active);
  const anchorIndex = index >= 0 ? index : 0;
  const activeFile = files[anchorIndex];
  const activeFileId = activeFile ? gitFileId(activeFile) : '';
  const activeFileDiff = useWorkspaceStore((state) =>
    activeFile ? state.fileDiffCache[fileDiffKey(root, activeFile.path, activeFile.staged)] : undefined,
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

  // 锚点首帧稳定后，在下一帧低优先级把活跃窗口补齐至 [anchor - 1, anchor + 1]，兼顾首帧瞬出与邻近预热。
  React.useEffect(() => {
    if (!contentReady || files.length <= 1 || !isBrowserAsyncRenderRuntime()) return;
    const target = buildAnchorDiffWindow(files.length, anchorIndex, 1);
    const cur = renderWindowRef.current;
    if (cur.start <= target.start && cur.end >= target.end) return;
    return scheduleAfterPaintTransition(() => {
      setRenderWindow((prev) => ({
        start: Math.min(prev.start, target.start),
        end: Math.max(prev.end, target.end),
      }));
    }, 1);
  }, [anchorIndex, contentReady, files.length]);

  React.useEffect(() => {
    return () => {
      if (scrollRaf.current !== null) {
        cancelAnimationFrame(scrollRaf.current);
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

  // BUG 0127：仅在激活态用户实际查看 Diff 且展开动画落位后，按低优温和节拍慢慢异步拉完其余 Diff 内容；
  // 绝不一次性全量并发打满，后续由 CallbackService 增量回调原地更新，离开查看态立刻取消剩余低优队列。
  const filesSignature = React.useMemo(
    () => files.map((file) => gitFileId(file)).join('\n'),
    [files],
  );
  React.useEffect(() => {
    if (!activeViewing || !contentReady || !root || files.length === 0) {
      useWorkspaceStore.getState().cancelLowPriorityDiffLoads();
      return;
    }
    const store = useWorkspaceStore.getState();
    const targets = selectProgressiveDiffTargets({
      root,
      files,
      anchorIndex,
      fileDiffCache: store.fileDiffCache,
      excludeWindow: renderWindowRef.current,
    });
    for (const target of targets) {
      void store
        .loadFileDiff(root, target.path, target.staged, { priority: 'low' })
        .catch(() => {});
    }
    return () => {
      useWorkspaceStore.getState().cancelLowPriorityDiffLoads();
    };
  }, [activeViewing, anchorIndex, contentReady, filesSignature, root]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const lastHandledMoveToSeqRef = React.useRef<number | null>(null);
  const hasMoveToTarget = Boolean(
    moveTo && files.some((file) => gitFileId(file) === moveTo.id),
  );

  // BUG 0175：每个 moveTo.sequence 仅消费一次；后台 Git 刷新导致 files 数组引用更新时绝不重复触发
  // setRenderWindow 与 section.scrollIntoView，杜绝静止浏览长 Diff 时被突然弹回顶部。
  React.useEffect(() => {
    if (!moveTo || !contentReady || !hasMoveToTarget) return;
    if (lastHandledMoveToSeqRef.current === moveTo.sequence) return;

    const currentFiles = filesRef.current;
    const targetIdx = currentFiles.findIndex((file) => gitFileId(file) === moveTo.id);
    if (targetIdx < 0) return;

    lastHandledMoveToSeqRef.current = moveTo.sequence;
    // 点击目标文件直达：先将活跃窗口收敛至目标单文件（下一帧再由异步扩窗补齐邻近项），杜绝沿途加载风暴。
    setRenderWindow(buildAnchorDiffWindow(currentFiles.length, targetIdx, isBrowserAsyncRenderRuntime() ? 0 : 1));
    setCollapsed((prev) => {
      if (!prev.has(moveTo.id)) return prev;
      const next = new Set(prev);
      next.delete(moveTo.id);
      return next;
    });
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    ignoreScrollUntil.current = performance.now() + 450;
    if (useVirtualizedSections) {
      if (virtualBridgeRef.current) {
        virtualBridgeRef.current.scrollToIndex(targetIdx);
      } else {
        pendingVirtualScrollRef.current = targetIdx;
      }
    } else {
      const section = sections.current.get(moveTo.id);
      if (!section) return;
      // 跨多文件直达跳转采用 instant 避免平滑滚动过程中经过几十个文件误触懒加载。
      section.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    }
    const comment = moveTo.comment;
    if (!comment) return;
    let frame = 0;
    const until = performance.now() + 4_000;
    const locate = () => {
      const section = sections.current.get(moveTo.id);
      const target = matchingLine(section, comment.endLine, comment.side);
      if (!target) {
        if (performance.now() < until) frame = requestAnimationFrame(locate);
        return;
      }
      ignoreScrollUntil.current = performance.now() + 450;
      target.scrollIntoView?.({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
      if (!reduced) target.animate?.([
        { boxShadow: 'inset 0 0 0 2px var(--review)' }, { boxShadow: 'inset 0 0 0 0 transparent' },
      ], { duration: 1050, iterations: 2 });
    };
    frame = requestAnimationFrame(locate);
    return () => cancelAnimationFrame(frame);
  }, [contentReady, hasMoveToTarget, moveTo, useVirtualizedSections]);

  const handleMeasureBodyHeight = React.useCallback((id: string, height: number) => {
    if (height > 24) {
      measuredHeights.current.set(id, Math.round(height));
    }
  }, []);

  const fitViewport = React.useCallback((viewport: DOMRect) => {
    const win = renderWindowRef.current;
    const next = fitDiffWindowToViewport(win, files.length, viewport, (i) => {
      const file = files[i];
      return file && sections.current.get(gitFileId(file))?.getBoundingClientRect();
    });
    if (next !== win) setRenderWindow((prev) => prev === win ? next : prev);
  }, [files]);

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
  }, [activeViewing, contentReady, files, fitViewport, renderWindow]);

  const syncScrollAndStepWindow = React.useCallback(() => {
    const scroller = scroll.current;
    if (!scroller) return;
    const viewport = scroller.getBoundingClientRect();
    const win = renderWindowRef.current;

    if (performance.now() >= ignoreScrollUntil.current) {
      let current: string | undefined;
      for (let i = Math.max(0, win.start); i <= Math.min(files.length - 1, win.end); i++) {
        const file = files[i];
        if (!file) continue;
        const id = gitFileId(file);
        const rect = sections.current.get(id)?.getBoundingClientRect();
        if (!rect) continue;
        if (rect.top <= viewport.top + 30 && rect.bottom > viewport.top + 30) {
          current = id;
          break;
        }
      }
      // 若用户手动拉动滚动条大幅跳出当前活跃窗口，以当前视口顶部命中的文件为中心重新锚定窗口。
      if (!current && files.length > 0) {
        if (useVirtualizedSections) {
          const hitIndex = virtualBridgeRef.current?.getTopVisibleIndex(scroller.scrollTop);
          if (hitIndex !== null && hitIndex !== undefined) {
            const hitFile = files[hitIndex];
            if (hitFile) {
              const id = gitFileId(hitFile);
              if (id !== active) onActive(id);
              setRenderWindow(buildAnchorDiffWindow(files.length, hitIndex));
              return;
            }
          }
        } else {
          for (let i = 0; i < files.length; i++) {
            const id = gitFileId(files[i]!);
            const rect = sections.current.get(id)?.getBoundingClientRect();
            if (rect && rect.bottom > viewport.top + 30) {
              if (id !== active) onActive(id);
              setRenderWindow(buildAnchorDiffWindow(files.length, i));
              return;
            }
          }
        }
      }
      if (current && current !== active) onActive(current);
    }

    fitViewport(viewport);
  }, [active, files, fitViewport, onActive, useVirtualizedSections]);

  const handleScroll = React.useCallback(() => {
    if (scrollRaf.current !== null) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null;
      syncScrollAndStepWindow();
    });
  }, [syncScrollAndStepWindow]);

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

  // Diff 视图内悬浮查找：作用域严格限定在当前活跃文件的 section 内，绝不串到其他文件（BUG 0139）。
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
        if (slot === 'git-review-draft' || slot === 'git-diff-comment-trigger') {
          return true;
        }
        // 正在点击行号列重新拖选代码行时交由 DiffViewer 接管，不提前打断拖拽。
        return node.hasAttribute('data-column-number') || node.hasAttribute('data-line-number');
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
        <button type="button" className={iconButton} disabled={index <= 0} aria-label={t('git.diffSheet.prevFileAria')}
          onClick={() => onNavigate(files[index - 1])}><ChevronLeft className="size-3.5" /></button>
        <span className="font-mono tabular">{files.length ? Math.max(0, index) + 1 : 0}/{files.length}</span>
        <button type="button" className={iconButton} disabled={index >= files.length - 1} aria-label={t('git.diffSheet.nextFileAria')}
          onClick={() => onNavigate(files[index + 1])}><ChevronRight className="size-3.5" /></button>
        {(['unified', 'split'] as const).map((option) => (
          <button key={option} type="button" aria-pressed={mode === option}
            className={cn(iconButton, mode === option && 'bg-accent text-foreground font-medium')}
            onClick={() => useWorkspaceStore.getState().setDiffViewMode(option)}>
            {option === 'unified' ? t('git.diffSheet.inlineDiff') : t('git.diffSheet.splitDiff')}
          </button>
        ))}
        <button type="button" className={iconButton}
          onClick={() => setCollapsed(allFolded ? new Set() : new Set(files.map(gitFileId)))}>
          {allFolded ? t('git.diffSheet.expandAll') : t('git.diffSheet.collapseAll')}
        </button>
        <button
          type="button"
          data-slot="git-diff-find-btn"
          aria-pressed={findController.open}
          disabled={!activeFile}
          title={t('git.diffSheet.findInDiffTitle')}
          aria-label={t('git.diffSheet.findInDiffAria')}
          className={cn(iconButton, findController.open && 'bg-accent text-emphasis')}
          onClick={findController.toggleFind}
        >
          <Search className="size-3.5" />
        </button>
        <button type="button" data-slot="git-diff-comment-trigger" className={iconButton} disabled={!activeFile} onClick={() => {
          if (!activeFile) return;
          toggleIfCollapsed(activeFile);
          const fallback = sections.current.get(gitFileId(activeFile));
          const range = resolveFirstDiffSelectionRange(fallback, root, activeFile);
          setSelection({ file: activeFile, range });
        }}>{t('git.diffSheet.comment')}</button>
        {onClose ? (
          <button type="button" className={iconButton} title={t('shell.collapseDetail')} aria-label={t('shell.collapseDetail')}
            onClick={onClose}><ChevronsRight className="size-4" /></button>
        ) : null}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <FloatingFindBar {...findController.findBarProps} />
        <div ref={scroll} tabIndex={-1} onScroll={handleScroll}
          onWheel={() => { ignoreScrollUntil.current = 0; }} onTouchMove={() => { ignoreScrollUntil.current = 0; }} className={cn('min-h-0 flex-1 overflow-auto outline-none select-text', comments.length && 'pb-14')}>
        {!contentReady ? (
          <SheetContentLoading variant="diff" label={t('loading.diff')} />
        ) : useVirtualizedSections && files.length > 0 ? (
          <GitDiffVirtualizedSections
            root={root}
            files={files}
            mode={mode}
            collapsed={collapsed}
            renderWindow={renderWindow}
            anchorIndex={anchorIndex}
            activeViewing={activeViewing}
            scrollRef={scroll}
            measuredHeightsRef={measuredHeights}
            bridgeRef={virtualBridgeRef}
            pendingScrollRef={pendingVirtualScrollRef}
            onMeasureBodyHeight={handleMeasureBodyHeight}
            onAttachSection={attachSection}
            onToggleSection={toggle}
            onStageFile={onStage}
            writable={writable}
            commentsByFileId={commentsByFileId}
            onComment={onComment}
            onSelect={setSelection}
            selection={selection}
          />
        ) : (
          <>
            {!files.length && <p className="p-4 text-sm text-muted-foreground">{t('git.diffSheet.noChangesToReview')}</p>}
            {files.map((file, fileIndex) => {
              const id = gitFileId(file);
              const mountedInWindow = isIndexInDiffWindow(fileIndex, renderWindow);
              const isAnchor = fileIndex === anchorIndex;
              return <GitDiffSection key={id} id={id} index={fileIndex} root={root} file={file} mode={mode}
                collapsed={collapsed.has(id)} mountedInWindow={mountedInWindow} isAnchor={isAnchor}
                activeViewing={activeViewing}
                cachedBodyHeight={measuredHeights.current.get(id) ?? DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT}
                onMeasureBodyHeight={handleMeasureBodyHeight}
                onAttachSection={attachSection}
                onToggleSection={toggle} onStageFile={onStage} writable={writable}
                comments={commentsByFileId.get(id) ?? EMPTY_DIFF_COMMENTS}
                onComment={onComment} onSelect={setSelection}
                selectedLines={selection && gitFileId(selection.file) === id ? selection.range : null} />;
            })}
          </>
        )}
        </div>
      </div>
      {pendingReview && <div className="pointer-events-none absolute inset-x-2 bottom-2 z-20 [&>*]:pointer-events-auto">{pendingReview}</div>}
      {selection && <ReviewDraft key={`${gitFileId(selection.file)}-${selection.range.start}-${selection.range.end}`}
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

  function toggleIfCollapsed(file: EnrichedGitFile) {
    const id = gitFileId(file);
    if (collapsed.has(id)) toggle(id);
  }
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
  renderWindow,
  anchorIndex,
  activeViewing,
  scrollRef,
  measuredHeightsRef,
  bridgeRef,
  pendingScrollRef,
  onMeasureBodyHeight,
  onAttachSection,
  onToggleSection,
  onStageFile,
  writable,
  commentsByFileId,
  onComment,
  onSelect,
  selection,
}: {
  readonly root: string;
  readonly files: readonly EnrichedGitFile[];
  readonly mode: 'unified' | 'split';
  readonly collapsed: ReadonlySet<string>;
  readonly renderWindow: DiffRenderWindow;
  readonly anchorIndex: number;
  readonly activeViewing: boolean;
  readonly scrollRef: React.RefObject<HTMLDivElement | null>;
  readonly measuredHeightsRef: React.RefObject<Map<string, number>>;
  readonly bridgeRef: React.MutableRefObject<DiffVirtualizerBridge | null>;
  readonly pendingScrollRef: React.MutableRefObject<number | null>;
  readonly onMeasureBodyHeight: (id: string, height: number) => void;
  readonly onAttachSection: (id: string, node: HTMLElement | null) => void;
  readonly onToggleSection: (id: string) => void;
  readonly onStageFile: (file: EnrichedGitFile) => void;
  readonly writable: boolean;
  readonly commentsByFileId: ReadonlyMap<string, PendingReviewComment[]>;
  readonly onComment: (comment: PendingReviewComment) => void;
  readonly onSelect: (value: ReviewSelection | null) => void;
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
    overscan: 3,
    initialRect: GIT_VIRTUAL_FALLBACK_RECT,
    observeElementRect: observeGitVirtualElementRect,
  });
  const virtualizerRef = React.useRef(diffVirtualizer);
  virtualizerRef.current = diffVirtualizer;

  React.useEffect(() => {
    bridgeRef.current = {
      scrollToIndex: (index) => {
        virtualizerRef.current.scrollToIndex(index, { align: 'start', behavior: 'auto' });
      },
      getTopVisibleIndex: (scrollTop) => {
        const items = virtualizerRef.current.getVirtualItems();
        const hit = items.find((item) => item.end > scrollTop + 30) ?? items[0];
        return hit ? hit.index : null;
      },
    };
    if (pendingScrollRef.current !== null) {
      const targetIdx = pendingScrollRef.current;
      pendingScrollRef.current = null;
      virtualizerRef.current.scrollToIndex(targetIdx, { align: 'start', behavior: 'auto' });
    }
    return () => {
      bridgeRef.current = null;
    };
  }, [bridgeRef, pendingScrollRef]);

  React.useEffect(() => {
    virtualizerRef.current.measure();
  }, [collapsed]);

  const virtualItems = diffVirtualizer.getVirtualItems();
  const vStart = virtualItems.length > 0 ? virtualItems[0]!.index : anchorIndex;
  const vEnd = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : anchorIndex;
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
        const mountedInWindow = isIndexInDiffWindow(fileIndex, renderWindow);
        const isAnchor = fileIndex === anchorIndex;
        return (
          <GitDiffSection
            key={id}
            id={id}
            index={fileIndex}
            root={root}
            file={file}
            mode={mode}
            collapsed={collapsed.has(id)}
            mountedInWindow={mountedInWindow}
            isAnchor={isAnchor}
            activeViewing={activeViewing}
            cachedBodyHeight={measuredHeightsRef.current.get(id) ?? DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT}
            onMeasureBodyHeight={onMeasureBodyHeight}
            onAttachSection={onAttachSection}
            measureElement={diffVirtualizer.measureElement}
            onToggleSection={onToggleSection}
            onStageFile={onStageFile}
            writable={writable}
            comments={commentsByFileId.get(id) ?? EMPTY_DIFF_COMMENTS}
            onComment={onComment}
            onSelect={onSelect}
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
  isAnchor,
  activeViewing,
  conflict,
  onMeasureBodyHeight,
  comments,
  onComment,
  onSelect,
  selectedLines,
  pointerRef,
}: {
  readonly id: string;
  readonly root: string;
  readonly file: EnrichedGitFile;
  readonly mode: 'unified' | 'split';
  readonly isAnchor: boolean;
  readonly activeViewing: boolean;
  readonly conflict: boolean;
  readonly onMeasureBodyHeight: (id: string, height: number) => void;
  readonly comments: readonly PendingReviewComment[];
  readonly onComment: (comment: PendingReviewComment) => void;
  readonly onSelect: (value: ReviewSelection | null) => void;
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

  // 仅在处于激活查看态且挂载于活跃窗口时按优先级入队拉取；卸载或失活时立即取消尚在排队的请求。
  React.useEffect(() => {
    if (!activeViewing) {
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
  }, [activeViewing, root, filePath, staged, isAnchor, storeDiff?.source, file.diffPatch, attempt]);

  // 记录已挂载正文高度，以便滚出活跃窗口卸载重型 DOM 时用精确占位高度防止滚动条跳动。
  React.useEffect(() => {
    if (!bodyRef.current || typeof ResizeObserver === 'undefined') {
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
  }, [id, onMeasureBodyHeight]);

  const annotations: DiffLineAnnotation<unknown>[] = React.useMemo(
    () =>
      comments.map((item) => ({
        lineNumber: item.endLine,
        side: item.side ?? 'additions',
        metadata: item,
      })),
    [comments],
  );
  const annotationCSS = React.useMemo(() => {
    const lineSelectors = new Set<string>();
    const gutterSelectors = new Set<string>();
    for (const item of comments) {
      for (let line = item.startLine; line <= Math.min(item.endLine, item.startLine + 3000); line++) {
        if (!Number.isInteger(line)) break;
        const side = item.side === 'deletions';
        const kind = side ? 'deletion' : 'addition';
        lineSelectors.add(`[data-${kind}s] [data-line="${line}"]`);
        lineSelectors.add(`[data-line-type="change-${kind}"][data-line="${line}"]`);
        gutterSelectors.add(`[data-${kind}s] [data-column-number="${line}"]`);
        gutterSelectors.add(`[data-line-type="change-${kind}"][data-column-number="${line}"]`);
        if (!side) {
          lineSelectors.add(`[data-line-type="context"][data-line="${line}"]`);
          gutterSelectors.add(`[data-line-type="context"][data-column-number="${line}"]`);
        }
      }
    }
    if (!lineSelectors.size) return '';
    return [
      `${[...lineSelectors, ...gutterSelectors].join(',')} { background: color-mix(in oklch, var(--review) 12%, transparent); }`,
      `${[...gutterSelectors].join(',')} { box-shadow: inset 3px 0 0 var(--review); }`,
    ].join('\n');
  }, [comments]);

  const handleLineSelectionEnd = React.useCallback(
    (range: SelectedLineRange | null) =>
      onSelect(range && { file, range, pointer: pointerRef.current }),
    [file, onSelect, pointerRef],
  );

  return (
    <div ref={bodyRef}>
      {error !== null ? <FileLoadError operation="diff" message={error} onRetry={() => setAttempt((n) => n + 1)} />
        : diff?.isBinary ? <p className="m-2 rounded bg-muted/50 p-3 text-xs">{t('files.preview.binaryUnsupported')}</p>
        : diff || conflictText ? (
          <>
            <DiffViewer filePath={file.path} diff={diff?.unifiedDiff} mode={mode} hideHeader
              conflictContent={conflictText} selectedLines={selectedLines}
              lineAnnotations={annotations} annotationCSS={annotationCSS}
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
              renderAnnotation={({ metadata }) => {
                const item = metadata as PendingReviewComment;
                return <GitInlineCommentCard key={item.id} item={item} onJump={onComment} />;
              }} />
            {diff?.source === 'session_fallback' && <p className="px-3 pb-2 text-xs text-muted-foreground">{t('git.diffSheet.sessionFallbackNotice')}</p>}
            {diff?.truncated && <p className="px-3 pb-2 text-xs text-muted-foreground">{t('files.preview.diffTruncated')}</p>}
          </>
        ) : <p className="min-h-16 p-3 text-xs text-muted-foreground">{t('loading.diff')}</p>}
    </div>
  );
});

const GitInlineCommentCard = React.memo(function GitInlineCommentCard({
  item,
  onJump,
}: {
  readonly item: PendingReviewComment;
  readonly onJump: (comment: PendingReviewComment) => void;
}) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const [editing, setEditing] = React.useState(false);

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

const GitDiffSection = React.memo(function GitDiffSection({ id, index, root, file, mode, collapsed, mountedInWindow, isAnchor, activeViewing,
  cachedBodyHeight, onMeasureBodyHeight, onAttachSection, measureElement, onToggleSection, onStageFile, writable,
  comments, onComment, onSelect, selectedLines }: {
  id: string;
  index?: number;
  root: string;
  file: EnrichedGitFile;
  mode: 'unified' | 'split';
  collapsed: boolean;
  mountedInWindow: boolean;
  isAnchor: boolean;
  activeViewing: boolean;
  cachedBodyHeight: number;
  onMeasureBodyHeight: (id: string, height: number) => void;
  onAttachSection: (id: string, node: HTMLElement | null) => void;
  measureElement?: (node: Element | null) => void;
  onToggleSection: (id: string) => void;
  onStageFile: (file: EnrichedGitFile) => void;
  writable: boolean;
  comments: readonly PendingReviewComment[];
  onComment: (comment: PendingReviewComment) => void;
  onSelect: (value: ReviewSelection | null) => void;
  selectedLines?: SelectedLineRange | null;
}) {
  const { t } = useAppTranslation('rightSide');
  const section = React.useRef<HTMLElement>(null);
  const pointer = React.useRef<{ x: number; y: number } | undefined>(undefined);
  const conflict = isGitConflict(file.status);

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
      style={
        mountedInWindow
          ? undefined
          : {
              contentVisibility: 'auto',
              containIntrinsicSize: `auto ${collapsed ? 32 : cachedBodyHeight + 32}px`,
            }
      }
      onPointerUpCapture={(event) => { pointer.current = { x: event.clientX, y: event.clientY }; }}>
      <header className="sticky top-0 z-10 flex min-h-8 items-center gap-1.5 border-b border-border bg-background px-2 text-xs">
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
          <span className="shrink-0 font-mono text-[length:var(--code-font-size)] font-medium">{getFileBasename(file.path)}</span>
          <span className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground" title={file.path}>{file.path.slice(0, file.path.lastIndexOf('/') + 1)}</span>
        </button>
        <span className={cn('rounded bg-muted px-1 font-mono text-[length:var(--code-font-size)]', conflict && 'text-amber')}>{gitStatusLetter(file.status)}</span>
        <GitSectionHeaderDiffStat root={root} file={file} onOpenDiff={handleOpenDiff} />
        {comments.length > 0 && <button type="button" className="rounded bg-review/15 px-1.5 text-review" title={t('git.pane.jumpToFileComment')}
          onClick={() => onComment(comments[0])}>{comments.length}</button>}
        {conflict && writable ? <button type="button" className={iconButton} onClick={() => onStageFile(file)}>{t('git.diffSheet.markResolved')}</button>
          : <button type="button" data-slot="git-diff-comment-trigger" className={iconButton} title={t('git.diffSheet.comment')} aria-label={t('git.diffSheet.comment')}
            onClick={() => {
              if (collapsed) onToggleSection(id);
              const range = resolveFirstDiffSelectionRange(section.current, root, file);
              onSelect({ file, range });
            }}>
            <MessageSquarePlus className="size-3.5" />
          </button>}
        <LocalFileActionsMenuButton
          physicalPath={
            gitStatusLetter(file.status) === 'D'
              ? null
              : resolvePhysicalLocalPath({ filePath: file.path, workspaceRoot: root })
          }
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
            id={id}
            root={root}
            file={file}
            mode={mode}
            isAnchor={isAnchor}
            activeViewing={activeViewing}
            conflict={conflict}
            onMeasureBodyHeight={onMeasureBodyHeight}
            comments={comments}
            onComment={onComment}
            onSelect={onSelect}
            selectedLines={selectedLines}
            pointerRef={pointer}
          />
        )
      )}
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
      const row = matchingLine(section, range.end, range.endSide ?? range.side)?.getBoundingClientRect();
      const fallback = section?.getBoundingClientRect();
      const top = (row?.top ?? pointer?.y ?? fallback?.top ?? viewport.top + 40) - viewport.top;
      const bottom = (row?.bottom ?? pointer?.y ?? fallback?.top ?? viewport.top + 40) - viewport.top;
      const width = Math.min(344, viewport.width - 16);
      const height = card.current?.offsetHeight ?? 140;
      const limit = viewport.height - reserve - 8;
      setPosition({
        width,
        top: Math.max(40, Math.min(limit - height, bottom + 8 + height > limit ? top - height - 8 : bottom + 8)),
        left: Math.max(8, Math.min(viewport.width - width - 8, (pointer?.x ?? row?.left ?? viewport.left + 8) - viewport.left)),
      });
    };
    const scroller = scroll.current;
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (sheet.current) observer?.observe(sheet.current);
    if (card.current) observer?.observe(card.current);
    scroller?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      scroller?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [sheet, scroll, findSection, range, pointer, reserve]);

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

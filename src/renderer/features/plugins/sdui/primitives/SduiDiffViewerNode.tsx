/**
 * `[Renderer]` 开放宿主原生连续多文件代码审阅差异流 SDUI 原语（`kind: "diff_viewer"`）。
 *
 * @remarks
 * 承接 `design/0009`、`design/0078` 与 `spec/0005` / `spec/0008`，并 1:1 复刻宿主原生 `GitDiffSheet`
 * 与 `gitDiffWindow.ts` 的滚动视窗虚拟化性能体系：
 * - 等 Sheet 弹性展开动画落位（{@link useSheetExpandPhaseContext}）且让出首帧（{@link useDeferredMount}）后
 *   仅挂载锚点 `1` 个文件（`radius = 0`），下一帧低优先级扩至 `[anchor - 1, anchor + 1]`，同时挂载上限 `8` 个；
 * - 离屏文件自动卸载重型 CodeMirror 6 差异视图并以实测记忆高度占位，零滚动条跳动、零并发补丁轰炸；
 * - 响应右侧 `file_tree` 的 `verdor:sdui-diff-jump` 瞬移跳窗事件（`instant` 定位），杜绝平滑滚过沿途几十文件误触懒加载；
 * - 滚动过程中以 rAF 合并回写 `state[stateKey]`（`active_file`），与右侧文件树双向实时联动。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  Rows2,
  Search,
  WrapText,
} from 'lucide-react';
import { FloatingFindBar, useSheetFindController } from '@/components/find-bar';
import { SegmentedControl } from '@/components/ui/segmented-control';
import {
  buildAnchorDiffWindow,
  clampDiffWindow,
  DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT,
  DIFF_WINDOW_MAX_MOUNTED,
  fitDiffWindowToViewport,
  isIndexInDiffWindow,
  type DiffRenderWindow,
} from '@/features/right-side/git/gitDiffWindow';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { useSheetExpandPhaseContext } from '@/features/right-side/sheetExpandPhase';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useDeferredMount,
} from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import { buildPluginDraftViewKey, usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import {
  buildPluginDataSliceCacheKey,
  sharedPluginDataSliceCache,
} from '../viewCache';
import type { SduiNodeProps } from '../sduiStyles';
import {
  useActivePluginDaemonKey,
  useSduiDataSlice,
  useSduiHostContext,
  type SduiActionHandler,
} from './context';
import { parseSduiPollingConfig } from './pollingScheduler';
import { useSduiBlurTransition } from './SduiBlurTransition';
import { extractInlineAvatarMap } from './SduiUserAvatar';
import {
  SduiDiffFileSection,
  type SduiDiffComposeState,
} from './SduiDiffFileSection';
import {
  SduiDiffFloatingReviewCard,
  SduiPendingReviewDock,
  SduiPrReviewPopover,
  type SduiDiffCommentItem,
  type SduiDiffFileEntry,
  type SduiDiffLineSide,
  type SduiPendingReviewDraft,
} from './SduiDiffReviewParts';

// ==============================
// 导出跨原语瞬移定位事件名
// ==============================

/** 右侧 `file_tree` 向左侧 `diff_viewer` 发送瞬移锚定跳窗信号的自定义事件名。 */
export const SDUI_DIFF_JUMP_EVENT = 'verdor:sdui-diff-jump';

/** {@link SDUI_DIFF_JUMP_EVENT} 的事件载荷结构。 */
export interface SduiDiffJumpEventDetail {
  readonly targetId: string;
  readonly path: string;
}

// ==============================
// 私有数据归一化辅助
// ==============================

const EMPTY_DRAFTS: readonly SduiPendingReviewDraft[] = [];
const TOOLBAR_ICON_BTN =
  'rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer disabled:cursor-default';
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function normalizeDiffComments(
  raw: unknown,
  reviewerFallback: string,
): SduiDiffCommentItem[] {
  if (!Array.isArray(raw)) return [];
  const out: SduiDiffCommentItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const body = String(rec.body ?? '').trim();
    if (!body) continue;
    const rawSide = String(rec.side ?? '').trim().toLowerCase();
    const side: SduiDiffLineSide | undefined =
      rawSide === 'left' || rawSide === 'deletions'
        ? 'deletions'
        : rawSide === 'right' || rawSide === 'additions'
          ? 'additions'
          : undefined;
    const rawStartSide = String(rec.startSide ?? rec.start_side ?? '').trim().toLowerCase();
    const startSide: SduiDiffLineSide | undefined =
      rawStartSide === 'left' || rawStartSide === 'deletions'
        ? 'deletions'
        : rawStartSide === 'right' || rawStartSide === 'additions'
          ? 'additions'
          : undefined;
    const startLine = Math.max(0, Math.trunc(Number(rec.startLine ?? rec.start_line ?? 0) || 0));
    out.push({
      id: String(rec.id ?? `c-${i}`),
      line: Math.max(0, Math.trunc(Number(rec.line ?? 0) || 0)),
      ...(startLine > 0 ? { startLine } : {}),
      ...(side ? { side } : {}),
      ...(startSide ? { startSide } : {}),
      author: String(rec.author ?? reviewerFallback),
      ...(typeof rec.authorAvatar === 'string' && rec.authorAvatar
        ? { authorAvatar: rec.authorAvatar }
        : {}),
      ...(typeof rec.createdAt === 'string' && rec.createdAt ? { createdAt: rec.createdAt } : {}),
      body,
    });
  }
  return out;
}

function normalizeDiffFiles(raw: unknown, reviewerFallback: string): SduiDiffFileEntry[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { files?: unknown }).files)
      ? (raw as { files: unknown[] }).files
      : [];
  const out: SduiDiffFileEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const path = String(rec.path ?? '').trim().replace(/^\/+/, '');
    if (!path) continue;
    out.push({
      path,
      ...(typeof rec.previousPath === 'string' && rec.previousPath
        ? { previousPath: rec.previousPath }
        : {}),
      ...(typeof rec.status === 'string' && rec.status ? { status: rec.status } : {}),
      ...(typeof rec.additions === 'number' ? { additions: rec.additions } : {}),
      ...(typeof rec.deletions === 'number' ? { deletions: rec.deletions } : {}),
      ...(typeof rec.unifiedDiff === 'string' ? { unifiedDiff: rec.unifiedDiff } : {}),
      ...(typeof rec.patchDataKey === 'string' && rec.patchDataKey
        ? { patchDataKey: rec.patchDataKey }
        : {}),
      ...(typeof rec.deferredLargeDiff === 'boolean'
        ? { deferredLargeDiff: rec.deferredLargeDiff }
        : {}),
      ...(typeof rec.patchBytes === 'number' && Number.isFinite(rec.patchBytes) && rec.patchBytes > 0
        ? { patchBytes: Math.trunc(rec.patchBytes) }
        : {}),
      ...(typeof rec.maxDiffBytes === 'number' &&
      Number.isFinite(rec.maxDiffBytes) &&
      rec.maxDiffBytes > 0
        ? { maxDiffBytes: Math.trunc(rec.maxDiffBytes) }
        : {}),
      ...(typeof rec.truncated === 'boolean' ? { truncated: rec.truncated } : {}),
      ...(typeof rec.isBinary === 'boolean' ? { isBinary: rec.isBinary } : {}),
      comments: normalizeDiffComments(rec.comments, reviewerFallback),
    });
  }
  return out;
}

// ==============================
// 导出代码审阅差异流原语组件
// ==============================

/**
 * {@link SduiDiffViewerNode} 组件输入属性。
 */
export interface SduiDiffViewerNodeProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调（确认后端成功返回 `true`，失败返回 `false`）。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

/**
 * `[Renderer]` 渲染全出血多文件连续 Diff 审阅原语（支持原生级滚动视窗虚拟化）。
 */
export const SduiDiffViewerNode: React.FC<SduiDiffViewerNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const {
    pluginId,
    workspaceRoot,
    sessionId,
    viewId,
    sharedStateViewId,
    isSlotVisible = true,
  } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const draftViewKey = React.useMemo(
    () =>
      buildPluginDraftViewKey({
        nodeKey: daemonKey,
        workspaceRoot,
        pluginId,
        viewId: sharedStateViewId || viewId,
      }),
    [daemonKey, pluginId, sharedStateViewId, viewId, workspaceRoot],
  );
  const pendingReviews = usePluginStore(
    (s) => s.reviewDraftsByView[draftViewKey]?.comments ?? EMPTY_DRAFTS,
  );
  const addReviewDraft = usePluginStore((s) => s.addReviewDraft);
  const removeReviewDraft = usePluginStore((s) => s.removeReviewDraft);
  const clearReviewDrafts = usePluginStore((s) => s.clearReviewDrafts);
  const wrapLines = useUiStore((s) => s.codeWrap);
  const hasBlockingModalOpen = useUiStore(
    (s) => s.settingsModalOpen || s.commandPaletteOpen || s.diagnosticsModalOpen,
  );

  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const { data: sliceData, loading: sliceLoading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
    { polling: pollingConfig },
  );
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(sliceData), [sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;

  // 对齐原生 GitDiffSheet：等待 Sheet 弹性展开动画落位并让出首帧再挂载重型 Diff 语法高亮。
  const { contentReady: expandContentReady } = useSheetExpandPhaseContext();
  const diffMountKey = `${pluginId}::${viewId}::${node.id}::${node.dataKey ?? ''}`;
  const mountReady = useDeferredMount(diffMountKey);
  const contentReady = expandContentReady && mountReady;

  const initialRequestedMode: 'auto' | 'unified' | 'split' =
    props.defaultMode === 'split'
      ? 'split'
      : props.defaultMode === 'unified'
        ? 'unified'
        : 'auto';
  const [requestedMode, setRequestedMode] = React.useState<'auto' | 'unified' | 'split'>(
    initialRequestedMode,
  );
  const [wide, setWide] = React.useState(false);
  const mode: 'unified' | 'split' =
    requestedMode === 'auto' ? (wide ? 'split' : 'unified') : requestedMode;
  const [collapsedByPath, setCollapsedByPath] = React.useState<Readonly<Record<string, boolean>>>(
    {},
  );
  const [composingTarget, setComposingTarget] = React.useState<SduiDiffComposeState | null>(null);
  const [dockHeightPx, setDockHeightPx] = React.useState(0);
  const composeDraftDirtyRef = React.useRef(false);

  const sliceObj =
    sliceData && typeof sliceData === 'object' && !Array.isArray(sliceData)
      ? (sliceData as Record<string, unknown>)
      : null;
  const headSha = typeof sliceObj?.headSha === 'string' ? sliceObj.headSha.trim() : undefined;
  const rawPrState = String(sliceObj?.state ?? props.state ?? '').trim().toLowerCase();
  const viewerLogin = String(sliceObj?.viewerLogin ?? props.viewerLogin ?? '').trim();
  const bodyAuthor = String(sliceObj?.bodyAuthor ?? props.bodyAuthor ?? '').trim();
  const viewerIsAuthor = Boolean(
    viewerLogin && bodyAuthor && viewerLogin.toLowerCase() === bodyAuthor.toLowerCase(),
  );
  const allowReviewFlag =
    sliceObj?.allowReview !== undefined
      ? sliceObj.allowReview !== false
      : props.allowReview !== false;
  const stateAllowsReview = rawPrState === '' || rawPrState === 'open' || rawPrState === 'draft';

  const mountId = typeof props.mountId === 'string' ? props.mountId.trim() : '';
  const allowInlineComment =
    Boolean(props.allowInlineComment) && allowReviewFlag && stateAllowsReview;
  const reviewSubmitActionId =
    typeof props.reviewSubmitActionId === 'string' ? props.reviewSubmitActionId.trim() : '';
  const canSubmitReview = Boolean(reviewSubmitActionId) && allowReviewFlag && stateAllowsReview;
  const canShowReviewToolbarButton =
    canSubmitReview && (!viewerIsAuthor || pendingReviews.length > 0);
  const effectiveReviewSubmitActionId = canSubmitReview ? reviewSubmitActionId : '';
  const repoSlug = typeof props.repo === 'string' ? props.repo.trim() : '';
  const targetNumber =
    typeof props.targetNumber === 'number' && Number.isFinite(props.targetNumber)
      ? Math.trunc(props.targetNumber)
      : 0;
  const activeStateKey = node.stateKey || 'active_file';
  const activeFilePath = typeof state[activeStateKey] === 'string' ? String(state[activeStateKey]) : '';
  const reviewerFallback = t('sdui.diff.reviewerFallback');

  const files = React.useMemo(() => {
    const fromSlice = normalizeDiffFiles(sliceData, reviewerFallback);
    return fromSlice.length > 0 ? fromSlice : normalizeDiffFiles(props.files, reviewerFallback);
  }, [props.files, reviewerFallback, sliceData]);

  const anchorIndex = React.useMemo(() => {
    if (!activeFilePath || files.length === 0) return 0;
    const idx = files.findIndex((f) => f.path === activeFilePath);
    return idx >= 0 ? idx : 0;
  }, [activeFilePath, files]);

  // 浏览器运行时首帧仅挂锚点 1 个文件（radius=0），下一帧经 rAF + startTransition 扩至 [anchor-1, anchor+1]；
  // SSR/静态渲染保持全量窗口（上限 DIFF_WINDOW_MAX_MOUNTED）保障单测与无脚本输出一致。
  const initialRadius = isBrowserAsyncRenderRuntime() ? 0 : DIFF_WINDOW_MAX_MOUNTED;
  const [renderWindow, setRenderWindow] = React.useState<DiffRenderWindow>(() =>
    buildAnchorDiffWindow(files.length, anchorIndex, initialRadius),
  );
  const renderWindowRef = React.useRef(renderWindow);
  renderWindowRef.current = renderWindow;

  const sheetRef = React.useRef<HTMLDivElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const sectionsRef = React.useRef(new Map<string, HTMLElement>());
  const measuredHeightsRef = React.useRef(new Map<string, number>());
  const ignoreScrollUntilRef = React.useRef(0);
  const scrollRafRef = React.useRef<number | null>(null);
  const filesRef = React.useRef(files);
  filesRef.current = files;
  const prevHeadShaRef = React.useRef(headSha ?? '');
  const contentReadyRef = React.useRef(contentReady);
  contentReadyRef.current = contentReady;
  // 跨 Tab 跳文件落位缓冲：挂载时接管当前 activeFilePath，若事件到达时未就绪则暂存待水合完成当帧执行（plan/0099 P0-1）。
  const pendingJumpPathRef = React.useRef<string | null>(activeFilePath || null);

  // PR head.sha 变更时主动失效所有已缓存的单文件懒加载补丁（覆盖当前未挂载的离屏虚拟文件，BUG 0203 P1-11）。
  React.useEffect(() => {
    const nextSha = headSha ?? '';
    const prevSha = prevHeadShaRef.current;
    prevHeadShaRef.current = nextSha;
    if (!prevSha || !nextSha || prevSha === nextSha || !pluginId) return;
    for (const f of filesRef.current) {
      if (!f.patchDataKey) continue;
      const patchCacheKey = buildPluginDataSliceCacheKey({
        nodeKey: daemonKey,
        workspaceScope: workspaceRoot,
        pluginId,
        dataKey: f.patchDataKey,
        paramsJson: '{}',
      });
      sharedPluginDataSliceCache.invalidateKey(patchCacheKey);
    }
  }, [daemonKey, headSha, pluginId, workspaceRoot]);

  React.useEffect(() => {
    setRenderWindow((prev) => clampDiffWindow(prev, files.length, anchorIndex));
  }, [anchorIndex, files.length]);

  // 锚点首帧落稳后，在下一帧低优先级把活跃窗口补齐至 [anchor - 1, anchor + 1]，兼顾瞬出与邻近预热。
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

  React.useEffect(
    () => () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );

  // 对齐原生 GitDiffSheet：宽屏（>= 760px）自动双栏丝带、窄屏单栏；拖拽调宽期间暂缓切换防闪排。
  React.useEffect(() => {
    if (!contentReady || !sheetRef.current) return;
    const el = sheetRef.current;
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
    const unsubDrag = useUiStore.subscribe((s, prev) => {
      if (prev.rightDragging && !s.rightDragging && sheetRef.current) {
        syncWide(sheetRef.current.getBoundingClientRect?.().width ?? 0);
      }
    });
    return () => {
      observer?.disconnect();
      unsubDrag();
    };
  }, [contentReady]);

  // 监听右侧 file_tree 或讨论行批注触发的瞬移跳窗事件：若内容或目标文件尚未就绪，暂存至 pendingJumpPathRef 而非丢弃。
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleJump = (ev: Event) => {
      const detail = (ev as CustomEvent<SduiDiffJumpEventDetail>).detail;
      if (!detail?.path) return;
      if (detail.targetId && detail.targetId !== node.id) return;
      const curFiles = filesRef.current;
      const targetIdx = curFiles.findIndex((f) => f.path === detail.path);
      if (!contentReadyRef.current || targetIdx < 0) {
        pendingJumpPathRef.current = detail.path;
        return;
      }

      setRenderWindow(
        buildAnchorDiffWindow(curFiles.length, targetIdx, isBrowserAsyncRenderRuntime() ? 0 : 1),
      );
      setCollapsedByPath((prev) => {
        if (!prev[detail.path]) return prev;
        const next = { ...prev };
        delete next[detail.path];
        return next;
      });
      const section = sectionsRef.current.get(detail.path);
      if (section && typeof section.scrollIntoView === 'function') {
        pendingJumpPathRef.current = null;
        ignoreScrollUntilRef.current = performance.now() + 450;
        section.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else {
        pendingJumpPathRef.current = detail.path;
      }
    };
    window.addEventListener(SDUI_DIFF_JUMP_EVENT, handleJump);
    return () => window.removeEventListener(SDUI_DIFF_JUMP_EVENT, handleJump);
  }, [node.id]);

  // 目标文件段落挂载且视窗就绪当帧立即完成瞬移定位并保护滚动同步（防止跨 Tab 卸载重建后丢跳或回写首文件）。
  useIsomorphicLayoutEffect(() => {
    const targetPath = pendingJumpPathRef.current;
    if (!targetPath || !contentReady || files.length === 0) return;
    const targetIdx = files.findIndex((f) => f.path === targetPath);
    if (targetIdx < 0) {
      if (!sliceLoading) {
        pendingJumpPathRef.current = null;
      }
      return;
    }

    if (!isIndexInDiffWindow(targetIdx, renderWindow)) {
      setRenderWindow(
        buildAnchorDiffWindow(files.length, targetIdx, isBrowserAsyncRenderRuntime() ? 0 : 1),
      );
      return;
    }

    setCollapsedByPath((prev) => {
      if (!prev[targetPath]) return prev;
      const next = { ...prev };
      delete next[targetPath];
      return next;
    });

    const section = sectionsRef.current.get(targetPath);
    if (section && typeof section.scrollIntoView === 'function') {
      ignoreScrollUntilRef.current = performance.now() + 450;
      section.scrollIntoView({ block: 'start', behavior: 'instant' });
      pendingJumpPathRef.current = null;
    }
  }, [contentReady, files, renderWindow, sliceLoading]);

  const fitViewport = React.useCallback(
    (viewport: DOMRect) => {
      const win = renderWindowRef.current;
      const next = fitDiffWindowToViewport(win, files.length, viewport, (i) => {
        const f = files[i];
        return f && sectionsRef.current.get(f.path)?.getBoundingClientRect();
      });
      if (next !== win) {
        setRenderWindow((prev) => (prev === win ? next : prev));
      }
    },
    [files],
  );

  // 首帧、扩窗与异步补丁撑开后自动补齐当前视口可见文件段。
  React.useEffect(() => {
    const scroller = scrollRef.current;
    if (!contentReady || !scroller || files.length === 0 || !isBrowserAsyncRenderRuntime()) return;
    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        fitViewport(scroller.getBoundingClientRect());
      });
    };
    schedule();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(scroller);
    for (let i = renderWindow.start; i <= renderWindow.end; i += 1) {
      const f = files[i];
      const sec = f && sectionsRef.current.get(f.path);
      if (sec) observer?.observe(sec);
    }
    return () => {
      observer?.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [contentReady, files, fitViewport, renderWindow]);

  const syncScrollAndStepWindow = React.useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const viewport = scroller.getBoundingClientRect();
    const win = renderWindowRef.current;

    if (performance.now() >= ignoreScrollUntilRef.current) {
      let currentPath: string | undefined;
      for (let i = Math.max(0, win.start); i <= Math.min(files.length - 1, win.end); i += 1) {
        const f = files[i];
        if (!f) continue;
        const rect = sectionsRef.current.get(f.path)?.getBoundingClientRect();
        if (rect && rect.top <= viewport.top + 36 && rect.bottom > viewport.top + 36) {
          currentPath = f.path;
          break;
        }
      }
      // 用户大幅拖动滚动条跳出当前活跃窗口时，立即以视口顶部命中文件为中心重锚窗口。
      if (!currentPath && files.length > 0) {
        for (let i = 0; i < files.length; i += 1) {
          const f = files[i]!;
          const rect = sectionsRef.current.get(f.path)?.getBoundingClientRect();
          if (rect && rect.bottom > viewport.top + 36) {
            if (f.path !== activeFilePath) onStateChange(activeStateKey, f.path);
            setRenderWindow(buildAnchorDiffWindow(files.length, i));
            return;
          }
        }
      }
      if (currentPath && currentPath !== activeFilePath) {
        onStateChange(activeStateKey, currentPath);
      }
    }

    fitViewport(viewport);
  }, [activeFilePath, activeStateKey, files, fitViewport, onStateChange]);

  const handleScroll = React.useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      syncScrollAndStepWindow();
    });
  }, [syncScrollAndStepWindow]);

  const handleAttachSection = React.useCallback((path: string, el: HTMLElement | null) => {
    if (el) sectionsRef.current.set(path, el);
    else sectionsRef.current.delete(path);
  }, []);

  const handleMeasureBodyHeight = React.useCallback((path: string, height: number) => {
    if (height > 24) {
      measuredHeightsRef.current.set(path, Math.round(height));
    }
  }, []);

  const handleToggleCollapse = React.useCallback((path: string) => {
    setCollapsedByPath((prev) => ({ ...prev, [path]: !prev[path] }));
  }, []);

  const handleStartCompose = React.useCallback((target: SduiDiffComposeState) => {
    setComposingTarget(target);
  }, []);

  const handleAddDraft = React.useCallback(
    (
      path: string,
      line: number,
      body: string,
      meta?: {
        readonly startLine?: number;
        readonly side?: SduiDiffLineSide;
        readonly startSide?: SduiDiffLineSide;
      },
    ) => {
      const id = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      addReviewDraft(draftViewKey, {
        id,
        path,
        line,
        ...(meta?.startLine && meta.startLine > 0 ? { startLine: meta.startLine } : {}),
        ...(meta?.side ? { side: meta.side } : {}),
        ...(meta?.startSide ? { startSide: meta.startSide } : {}),
        body,
      });
      composeDraftDirtyRef.current = false;
      setComposingTarget(null);
    },
    [addReviewDraft, draftViewKey],
  );

  const handleRemoveDraft = React.useCallback(
    (draftId: string) => {
      removeReviewDraft(draftViewKey, draftId);
    },
    [draftViewKey, removeReviewDraft],
  );

  const handleClearDrafts = React.useCallback(() => {
    clearReviewDrafts(draftViewKey);
  }, [clearReviewDrafts, draftViewKey]);

  const handleCancelCompose = React.useCallback(() => {
    composeDraftDirtyRef.current = false;
    setComposingTarget(null);
  }, []);

  // 点击空白处或外部区域时释放受控行选高亮与悬浮批注浮卡：
  // 若浮卡内已有未提交输入文本或点击位于滚动条轨道区域，则不自动销毁草稿（P2-2）。
  React.useEffect(() => {
    if (!composingTarget) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (composeDraftDirtyRef.current) return;
      const scroller = scrollRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const vBarWidth = scroller.offsetWidth - scroller.clientWidth;
        const hBarHeight = scroller.offsetHeight - scroller.clientHeight;
        if (
          (vBarWidth > 0 &&
            event.clientX >= rect.right - vBarWidth &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom) ||
          (hBarHeight > 0 &&
            event.clientY >= rect.bottom - hBarHeight &&
            event.clientY <= rect.bottom &&
            event.clientX >= rect.left &&
            event.clientX <= rect.right)
        ) {
          return;
        }
      }
      if (event.target instanceof HTMLElement) {
        const targetEl = event.target;
        const tRect = targetEl.getBoundingClientRect();
        const tvBar = targetEl.offsetWidth - targetEl.clientWidth;
        const thBar = targetEl.offsetHeight - targetEl.clientHeight;
        if (
          (tvBar > 0 && event.clientX >= tRect.right - tvBar && event.clientX <= tRect.right) ||
          (thBar > 0 && event.clientY >= tRect.bottom - thBar && event.clientY <= tRect.bottom)
        ) {
          return;
        }
      }
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      const keepOpen = path.some((el) => {
        if (!(el instanceof Element)) return false;
        const slot = el.getAttribute('data-slot');
        if (slot === 'sdui-diff-floating-review' || el.hasAttribute('data-sdui-add-comment')) {
          return true;
        }
        return (
          el.hasAttribute('data-column-number') ||
          el.hasAttribute('data-line-number') ||
          el.classList.contains('verdor-diff-lineNumbers')
        );
      });
      if (!keepOpen) {
        setComposingTarget(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [composingTarget]);

  // 按文件预聚合待提交草稿，避免渲染单文件时重复 filter 生成新数组引用击穿 React.memo。
  const draftsByPath = React.useMemo(() => {
    const map = new Map<string, SduiPendingReviewDraft[]>();
    for (const d of pendingReviews) {
      const bucket = map.get(d.path);
      if (bucket) bucket.push(d);
      else map.set(d.path, [d]);
    }
    return map;
  }, [pendingReviews]);

  const activeFile = files[anchorIndex];
  const activePath = activeFile?.path ?? '';

  const jumpToFileIndex = React.useCallback(
    (targetIdx: number) => {
      const target = files[targetIdx];
      if (!target) return;
      onStateChange(activeStateKey, target.path);
      setRenderWindow(
        buildAnchorDiffWindow(files.length, targetIdx, isBrowserAsyncRenderRuntime() ? 0 : 1),
      );
      setCollapsedByPath((prev) => {
        if (!prev[target.path]) return prev;
        const next = { ...prev };
        delete next[target.path];
        return next;
      });
      const section = sectionsRef.current.get(target.path);
      if (section && typeof section.scrollIntoView === 'function') {
        pendingJumpPathRef.current = null;
        ignoreScrollUntilRef.current = performance.now() + 450;
        section.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else {
        pendingJumpPathRef.current = target.path;
      }
    },
    [activeStateKey, files, onStateChange],
  );

  // 对齐原生 GitDiffSheet：支持页内悬浮查找（限定当前活跃文件段，折叠态自动展开）。
  const getActiveDiffSectionRoot = React.useCallback(
    () => (activePath ? (sectionsRef.current.get(activePath) ?? null) : null),
    [activePath],
  );
  const ensureActiveDiffExpanded = React.useCallback(() => {
    if (!activePath) return;
    setCollapsedByPath((prev) => {
      if (!prev[activePath]) return prev;
      const next = { ...prev };
      delete next[activePath];
      return next;
    });
  }, [activePath]);
  const findController = useSheetFindController({
    mode: activeFile ? 'diff' : 'none',
    canReplace: false,
    contentVersion: `${activePath}::${mode}::${activeFile?.unifiedDiff?.length ?? 0}::${collapsedByPath[activePath] ? '1' : '0'}`,
    shortcutsEnabled: Boolean(isSlotVisible && contentReady && !hasBlockingModalOpen),
    sheetRef,
    getDomRoot: getActiveDiffSectionRoot,
    onBeforeOpen: ensureActiveDiffExpanded,
  });

  const allCollapsed = files.length > 0 && files.every((f) => Boolean(collapsedByPath[f.path]));

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsedByPath({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const f of files) next[f.path] = true;
    setCollapsedByPath(next);
  };

  const findComposingSection = React.useCallback(
    () => (composingTarget ? sectionsRef.current.get(composingTarget.path) : undefined),
    [composingTarget],
  );

  const diffViewportPhase =
    !contentReady && files.length > 0
      ? 'preparing'
      : files.length === 0
        ? sliceLoading
          ? 'loading'
          : 'empty'
        : 'ready';
  useSduiBlurTransition<HTMLDivElement>(`${mode}::${diffViewportPhase}`, {
    externalRef: scrollRef,
    radiusPx: 2.4,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 190,
  });

  return (
    <div
      ref={sheetRef}
      data-sdui-node={node.id}
      data-sdui-kind="diff_viewer"
      data-diff-mode={mode}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* 顶部 40px 极简工具条（1:1 对齐原生 GitDiffSheet：上下文件切换 | 查找/换行/折叠纯图标 | 行内/双栏 ButtonGroup | 审阅审批） */}
      <div
        data-slot="sdui-diff-toolbar"
        className="flex h-10 shrink-0 items-center justify-end gap-1.5 border-b border-border bg-background px-2 text-xs select-none"
      >
        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            className={TOOLBAR_ICON_BTN}
            disabled={anchorIndex <= 0}
            aria-label={t('git.diffSheet.prevFileAria')}
            onClick={() => jumpToFileIndex(anchorIndex - 1)}
          >
            <ChevronLeft className="size-3.5" />
          </button>
          <span className="px-1 font-mono tabular">
            {files.length ? anchorIndex + 1 : 0}/{files.length}
          </span>
          <button
            type="button"
            className={TOOLBAR_ICON_BTN}
            disabled={anchorIndex >= files.length - 1}
            aria-label={t('git.diffSheet.nextFileAria')}
            onClick={() => jumpToFileIndex(anchorIndex + 1)}
          >
            <ChevronRight className="size-3.5" />
          </button>
        </div>
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
        <div data-slot="sdui-diff-utility-actions" className="inline-flex items-center gap-1">
          <button
            type="button"
            data-slot="sdui-diff-find-btn"
            aria-pressed={findController.open}
            disabled={!activeFile}
            title={t('git.diffSheet.findInDiffTitle')}
            aria-label={t('git.diffSheet.findInDiffAria')}
            className={cn(TOOLBAR_ICON_BTN, findController.open && 'bg-accent text-emphasis')}
            onClick={findController.toggleFind}
          >
            <Search className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            data-slot="sdui-diff-wrap-toggle"
            title={
              wrapLines ? t('common:codeBlock.disableWrap') : t('common:codeBlock.enableWrap')
            }
            aria-label={
              wrapLines ? t('common:codeBlock.disableWrap') : t('common:codeBlock.enableWrap')
            }
            aria-pressed={wrapLines}
            className={cn(TOOLBAR_ICON_BTN, wrapLines && 'bg-accent text-emphasis')}
            onClick={() => useUiStore.getState().toggleCodeWrap()}
          >
            <WrapText className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            data-slot="sdui-diff-collapse-all-btn"
            aria-pressed={allCollapsed}
            disabled={!files.length}
            title={allCollapsed ? t('sdui.diff.expandAll') : t('sdui.diff.collapseAll')}
            aria-label={allCollapsed ? t('sdui.diff.expandAll') : t('sdui.diff.collapseAll')}
            className={cn(TOOLBAR_ICON_BTN, allCollapsed && 'bg-accent text-foreground')}
            onClick={toggleAllCollapsed}
          >
            {allCollapsed ? (
              <ChevronsUpDown className="size-3.5" strokeWidth={1.75} />
            ) : (
              <ChevronsDownUp className="size-3.5" strokeWidth={1.75} />
            )}
          </button>
        </div>
        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
        <SegmentedControl
          role="group"
          size="xs"
          dataSlot="sdui-diff-mode-group"
          ariaLabel={t('sdui.diff.switchModeAria')}
          value={mode}
          onChange={(option) => setRequestedMode(option)}
          className="rounded-md bg-muted/75 p-0.5"
          itemClassName="size-6 min-h-0 rounded-sm p-0"
          options={[
            {
              value: 'unified',
              dataSlot: 'sdui-diff-mode-unified',
              ariaLabel: t('git.diffSheet.inlineDiff'),
              title: t('git.diffSheet.inlineDiff'),
              label: <Rows2 className="size-3.5" strokeWidth={1.75} />,
            },
            {
              value: 'split',
              dataSlot: 'sdui-diff-mode-split',
              ariaLabel: t('git.diffSheet.splitDiff'),
              title: t('git.diffSheet.splitDiff'),
              label: <Columns2 className="size-3.5" strokeWidth={1.75} />,
            },
          ]}
        />
        {canShowReviewToolbarButton ? (
          <>
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />
            <SduiPrReviewPopover
              side="bottom"
              align="end"
              repo={repoSlug || undefined}
              targetNumber={targetNumber || undefined}
              draftViewKey={draftViewKey}
              drafts={pendingReviews}
              onClearDrafts={handleClearDrafts}
              reviewSubmitActionId={effectiveReviewSubmitActionId}
              viewerIsAuthor={viewerIsAuthor}
              onAction={onAction}
              trigger={
                <button
                  type="button"
                  data-sdui-diff-review-btn="true"
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-primary px-2 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                >
                  <CheckCircle2 className="size-3" strokeWidth={1.9} />
                  <span>{t('sdui.review.toolbarTriggerLabel')}</span>
                  {pendingReviews.length > 0 ? (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-primary-foreground/20 px-1 font-mono text-[10px] tabular-nums">
                      {pendingReviews.length}
                    </span>
                  ) : null}
                  <ChevronDown className="size-3 opacity-80" strokeWidth={2} />
                </button>
              }
            />
          </>
        ) : null}
      </div>

      {/* 独立滚动视口 + 页内查找浮条 + 原生级活跃窗口虚拟化连续 Diff 流 */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <FloatingFindBar {...findController.findBarProps} />
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          onWheel={() => {
            ignoreScrollUntilRef.current = 0;
          }}
          onTouchMove={() => {
            ignoreScrollUntilRef.current = 0;
          }}
          className="min-h-0 flex-1 overflow-y-auto outline-none select-text"
        >
          {!contentReady && files.length > 0 ? (
            <SheetContentLoading variant="diff" label={t('sdui.diff.preparingDiff')} />
          ) : files.length === 0 ? (
            sliceLoading ? (
              <SheetContentLoading variant="diff" label={t('sdui.diff.loadingDiff')} />
            ) : (
              <div className="px-4 py-8 text-center text-[12px] text-muted-foreground select-none">
                {t('sdui.diff.emptyDiff')}
              </div>
            )
          ) : (
            files.map((file, fileIdx) => {
              const isComposingThis = composingTarget?.path === file.path;
              return (
                <SduiDiffFileSection
                  key={file.path}
                  file={file}
                  mode={mode}
                  wrapLines={wrapLines}
                  isLast={fileIdx === files.length - 1}
                  collapsed={Boolean(collapsedByPath[file.path])}
                  mountedInWindow={isIndexInDiffWindow(fileIdx, renderWindow) || isComposingThis}
                  cachedBodyHeight={
                    measuredHeightsRef.current.get(file.path) ??
                    DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT
                  }
                  pluginId={pluginId}
                  daemonKey={daemonKey}
                  workspaceRoot={workspaceRoot}
                  sessionId={sessionId}
                  mountId={mountId}
                  headSha={headSha}
                  avatarResolveDataKey={avatarResolveDataKey}
                  inlineAvatarMap={inlineAvatarMap}
                  allowInlineComment={allowInlineComment}
                  fileDrafts={draftsByPath.get(file.path) ?? EMPTY_DRAFTS}
                  composing={isComposingThis ? composingTarget : null}
                  onAttachSection={handleAttachSection}
                  onMeasureBodyHeight={handleMeasureBodyHeight}
                  onToggleCollapse={handleToggleCollapse}
                  onStartCompose={handleStartCompose}
                  onAddDraft={handleAddDraft}
                  onRemoveDraft={handleRemoveDraft}
                  onCancelCompose={handleCancelCompose}
                  onAction={onAction}
                />
              );
            })
          )}
        </div>
      </div>

      {composingTarget ? (
        <SduiDiffFloatingReviewCard
          filePath={composingTarget.path}
          startLine={composingTarget.startLine}
          endLine={composingTarget.endLine}
          side={composingTarget.side}
          startSide={composingTarget.startSide}
          editableLine={composingTarget.fromHeader}
          pointer={composingTarget.pointer}
          sheetRef={sheetRef}
          scrollRef={scrollRef}
          findSection={findComposingSection}
          reserveBottomPx={pendingReviews.length > 0 ? Math.max(56, dockHeightPx + 16) : 8}
          draftDirtyRef={composeDraftDirtyRef}
          onSubmit={(line, body, meta) => handleAddDraft(composingTarget.path, line, body, meta)}
          onClose={handleCancelCompose}
        />
      ) : null}

      <SduiPendingReviewDock
        drafts={pendingReviews}
        draftViewKey={draftViewKey}
        reviewSubmitActionId={effectiveReviewSubmitActionId || undefined}
        repo={repoSlug || undefined}
        targetNumber={targetNumber || undefined}
        onClearDrafts={handleClearDrafts}
        onHeightChange={setDockHeightPx}
        onAction={onAction}
      />
    </div>
  );
};

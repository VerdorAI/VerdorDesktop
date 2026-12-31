/**
 * `[Renderer]` JetBrains 风格双栏连接带代码差异编辑器（`design/0103`）。
 *
 * @remarks
 * - 基于双实例 CodeMirror 6 + 18 家族 Lezer 语法高亮 + 中央 SVG 三次贝塞尔连接带 + 原生镜像行号
 *   （`gutter({ side: 'after' })`）+ 视口中线分段同步滚动（`knots`）+ 概览标尺；
 * - 支持 `ribbon`（无空行连接带）、`aligned`（留空对齐）与 `unified`（单栏统一）三种布局模式；
 * - 全文 `<= 128 KiB` 同步零闪烁计算，大文本自动卸载至独立 ESM Web Worker 异步计算；
 * - 原生暴露 {@link RibbonDiffEditorHandle}（兼容 `CodeEditorFindHandle` 全量跨折叠查找替换、
 *   `revealLine` 跳行脉冲与 `navigateHunk` 变更块跳转）。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import {
  Compartment,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  type DecorationSet,
} from '@codemirror/view';
import type { DiffLineAnnotation, SelectedLineRange } from '@/components/common/diffTypes';
import type { FindRange, ReplaceChange } from '@/components/find-bar/findEngine';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import '../renderers/base.css';
import './diff.css';
import { ExternalSyncAnnotation, verdorSyntaxHighlighting } from '../extensions/highlighter';
import { createVerdorSearchExtension, setVerdorFindHighlightEffect } from '../extensions/searchPanel';
import { getCachedLanguageBundle, loadLanguageBundle } from '../languages/loadLanguage';
import { resolveLanguageProfile } from '../languages/registry';
import {
  createDiffDecorationsExtension,
  createStaticFoldBarWidget,
  diffFoldWidgetGutterExtension,
  diffLineExtensions,
  measureFoldBlockPixels,
  measureRefoldBlockPixels,
  measureSourceRangePixels,
  resolveViewDocumentOffset,
  setDiffDecorationsEffect,
  type DiffPaneDecorationsPayload,
} from './cm6/diffDecorations';
import {
  createDiffLineNumberGutter,
  initVirtualLineNumbers,
  initVirtualLineSides,
  setVirtualLineNumbersEffect,
  setVirtualLineSidesEffect,
} from './cm6/mirrorGutter';
import {
  createDiffReviewExtension,
  setDiffAnnotatedRangesEffect,
  setDiffAnnotationsEffect,
  setDiffRevealLineEffect,
  setDiffSelectedLinesEffect,
  type DiffAnnotationSlotDescriptor,
  type DiffLineHighlightRange,
  type DiffReviewExtensionCallbacks,
} from './cm6/reviewAnnotations';
import {
  computeDiffSmart,
  DIFF_WORKER_OFFLOAD_BYTES,
} from './engine/diffWorkerClient';
import {
  buildDiffComputedModel,
  findFoldGapContainingSourceLine,
  hunkScrollSpan,
  posOfTop,
  sideScroll,
  sourceLineToDisplayRow,
} from './engine/knotMap';
import { detectDominantEol } from './engine/myersDiff';
import { projectUnifiedPatchToModel } from './engine/patchProjector';
import { OverviewRuler } from './OverviewRuler';
import {
  RibbonCanvas,
  syncRibbonCanvasDomDirect,
  type RibbonFoldGeometry,
  type RibbonHunkGeometry,
} from './RibbonCanvas';
import { RibbonDiffErrorBoundary } from './RibbonDiffErrorBoundary';
import type {
  DiffComputedModel,
  DiffDisplayRow,
  DiffLayoutMode,
  LineRange,
  RibbonDiffEditorHandle,
  RibbonDiffEditorProps,
} from './types';

// ==============================
// 导出双栏连接带代码差异编辑器组件
// ==============================

const RIBBON_WIDTH_PX = 40;
const PANE_FIND_SEPARATOR = '\u0000';
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * 同步冲刷单个 CodeMirror 6 视图的挂起布局测量（绕过 CM6 DOMObserver 默认 50–125ms resize 防抖），
 * 使拖拽调宽与自动换行重排在同一帧绘制前完成行高表与行号槽同步。
 */
function flushViewMeasureNow(view: EditorView | null): void {
  if (!view) return;
  try {
    view.requestMeasure();
    view.lineBlockAtHeight(0);
  } catch {
    // 若视图正处于内部更新阶段，保留已排队的 requestMeasure 帧内合批
  }
}

/**
 * `[Renderer]` JetBrains 风格双栏连接带与单栏统一代码差异编辑器组件。
 */
export const RibbonDiffEditor = React.forwardRef<RibbonDiffEditorHandle, RibbonDiffEditorProps>(
  function RibbonDiffEditor(props, ref) {
    return (
      <RibbonDiffErrorBoundary
        key={props.filePath}
        filePath={props.filePath}
        oldContent={props.oldContent}
        newContent={props.newContent}
        unifiedPatch={props.unifiedPatch}
      >
        <RibbonDiffEditorInner {...props} forwardedRef={ref} />
      </RibbonDiffErrorBoundary>
    );
  },
);

// ==============================
// 私有内部实现与多视图装配
// ==============================

interface RibbonDiffEditorInnerProps extends RibbonDiffEditorProps {
  readonly forwardedRef: React.ForwardedRef<RibbonDiffEditorHandle>;
}

interface RibbonRenderSnapshot {
  readonly height: number;
  readonly hunks: readonly RibbonHunkGeometry[];
  readonly folds: readonly RibbonFoldGeometry[];
}

import { pixelPath } from './engine/pixelPath';
import { subscribeFlow } from './flowScroll';

interface UnifiedViewProjection {
  readonly docText: string;
  readonly virtualOldNumbers: readonly number[];
  readonly virtualNewNumbers: readonly number[];
  readonly lineKinds: readonly ('context' | 'add' | 'del')[];
  readonly lineSides: readonly ('deletions' | 'additions')[];
  readonly gapSeparators: readonly {
    readonly beforeLineIndex: number;
    readonly gap: number;
    readonly hiddenCount: number;
  }[];
  readonly wordMarks: readonly (readonly { readonly start: number; readonly end: number; readonly kind: 'add' | 'del'; readonly ws?: boolean }[])[];
}

function detectPatchSingleSide(patch: string): 'left' | 'right' | null {
  let inHunk = false;
  let hasOld = false;
  let hasNew = false;
  for (const raw of patch.replace(/\r\n?/g, '\n').split('\n')) {
    if (raw.startsWith('@@ ')) {
      inHunk = true;
      continue;
    }
    if (
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ')
    ) {
      inHunk = false;
      continue;
    }
    if (!inHunk || raw.startsWith('\\') || raw === '') continue;
    if (raw.startsWith('-')) hasOld = true;
    else if (raw.startsWith('+')) hasNew = true;
    else {
      hasOld = true;
      hasNew = true;
    }
    if (hasOld && hasNew) return null;
  }
  if (!hasOld && hasNew) return 'left';
  if (hasOld && !hasNew) return 'right';
  return null;
}

const EMPTY_LINE_ANNOTATIONS: readonly DiffLineAnnotation<unknown>[] = [];
const EMPTY_ANNOTATED_RANGES: readonly SelectedLineRange[] = [];

function RibbonDiffEditorInner({
  filePath,
  oldContent,
  newContent,
  unifiedPatch,
  sideTitles,
  missingSide = null,
  layoutMode = 'ribbon',
  editableSide = 'none',
  mirrorGutter = true,
  collapseUnchanged = true,
  showLineNumbers = true,
  wrapLines = false,
  showOverviewRuler = true,
  embeddedInFlow = false,
  onChange,
  onSave,
  onLineSelectionEnd,
  selectedLines = null,
  annotatedRanges = EMPTY_ANNOTATED_RANGES,
  lineAnnotations = EMPTY_LINE_ANNOTATIONS,
  renderAnnotation,
  onContentVersionChange,
  className,
  forwardedRef,
}: RibbonDiffEditorInnerProps) {
  const { t } = useAppTranslation('common');

  const isPatchOnly =
    oldContent === undefined && newContent === undefined && unifiedPatch !== undefined;
  const normalizedPropOld = React.useMemo(
    () => (oldContent ?? '').replace(/\r\n?/g, '\n'),
    [oldContent],
  );
  const normalizedPropNew = React.useMemo(
    () => (newContent ?? '').replace(/\r\n?/g, '\n'),
    [newContent],
  );

  // 本地镜像文档文本（可编辑侧键入时即时驱动差分重算，外部受控变更同步更新）
  const [liveLeftText, setLiveLeftText] = React.useState(normalizedPropOld);
  const [liveRightText, setLiveRightText] = React.useState(normalizedPropNew);

  const patchMissingSide = React.useMemo(
    () => (isPatchOnly ? detectPatchSingleSide(unifiedPatch ?? '') : null),
    [isPatchOnly, unifiedPatch],
  );

  // 只读视图下的全新文件或全删文件（含纯补丁单侧场景）不分栏，直接以全宽单栏展示以最大化阅读空间
  const isWholeFileSingleSide =
    editableSide === 'none' &&
    (missingSide === 'left' ||
      missingSide === 'right' ||
      patchMissingSide !== null ||
      (!isPatchOnly &&
        ((liveLeftText.length === 0 && liveRightText.length > 0) ||
          (liveRightText.length === 0 && liveLeftText.length > 0))));
  const effectiveLayoutMode: DiffLayoutMode = isWholeFileSingleSide ? 'unified' : layoutMode;
  const isUnifiedMode = effectiveLayoutMode === 'unified';

  // 记录原始行尾以便写回时 100% 还原
  const leftEolRef = React.useRef<'\r\n' | '\n'>(detectDominantEol(oldContent ?? ''));
  const rightEolRef = React.useRef<'\r\n' | '\n'>(detectDominantEol(newContent ?? ''));
  React.useEffect(() => {
    if (oldContent !== undefined) leftEolRef.current = detectDominantEol(oldContent);
  }, [oldContent]);
  React.useEffect(() => {
    if (newContent !== undefined) rightEolRef.current = detectDominantEol(newContent);
  }, [newContent]);

  React.useEffect(() => {
    setLiveLeftText(normalizedPropOld);
  }, [normalizedPropOld, filePath]);
  React.useEffect(() => {
    setLiveRightText(normalizedPropNew);
  }, [normalizedPropNew, filePath]);

  const [expandedGaps, setExpandedGaps] = React.useState<ReadonlySet<number>>(() => new Set());
  const [pinnedRightRanges, setPinnedRightRanges] = React.useState<readonly LineRange[]>([]);
  const [splitShare, setSplitShare] = React.useState(0.5);
  const [fadingHunkIdx, setFadingHunkIdx] = React.useState<number | null>(null);
  const [overviewScrollPos, setOverviewScrollPos] = React.useState(0);
  const [visibleRowsEst, setVisibleRowsEst] = React.useState(24);
  const [ribbonSnapshot, setRibbonSnapshot] = React.useState<RibbonRenderSnapshot>({
    height: 240,
    hunks: [],
    folds: [],
  });

  // 切换文件时重置折叠与钉住状态
  React.useEffect(() => {
    setExpandedGaps(new Set());
    setPinnedRightRanges([]);
    setFadingHunkIdx(null);
  }, [filePath]);

  // 模型计算（小文本同步零闪烁；大文本 > 128 KiB 走 ESM Worker 异步防抖）
  const syncModel = React.useMemo<DiffComputedModel | null>(() => {
    if (isPatchOnly) {
      return projectUnifiedPatchToModel(unifiedPatch ?? '', effectiveLayoutMode);
    }
    if (liveLeftText.length + liveRightText.length <= DIFF_WORKER_OFFLOAD_BYTES) {
      return buildDiffComputedModel(liveLeftText, liveRightText, {
        layoutMode: effectiveLayoutMode,
        collapseUnchanged,
        expandedGaps,
        pinnedRightRanges,
        oldMissing: missingSide === 'left',
        newMissing: missingSide === 'right',
      });
    }
    return null;
  }, [
    collapseUnchanged,
    effectiveLayoutMode,
    expandedGaps,
    isPatchOnly,
    liveLeftText,
    liveRightText,
    missingSide,
    pinnedRightRanges,
    unifiedPatch,
  ]);

  const [asyncModel, setAsyncModel] = React.useState<DiffComputedModel | null>(null);
  const computeSeqRef = React.useRef(0);

  React.useEffect(() => {
    if (syncModel) {
      setAsyncModel(null);
      return;
    }
    const seq = ++computeSeqRef.current;
    let cancelled = false;
    void computeDiffSmart({
      oldText: liveLeftText,
      newText: liveRightText,
      layoutMode: effectiveLayoutMode,
      collapseUnchanged,
      expandedGaps,
      pinnedRightRanges,
      oldMissing: missingSide === 'left',
      newMissing: missingSide === 'right',
    }).then((computed) => {
      if (cancelled || computeSeqRef.current !== seq) return;
      setAsyncModel(computed);
    });
    return () => {
      cancelled = true;
    };
  }, [
    collapseUnchanged,
    effectiveLayoutMode,
    expandedGaps,
    liveLeftText,
    liveRightText,
    missingSide,
    pinnedRightRanges,
    syncModel,
  ]);

  const model = React.useMemo<DiffComputedModel>(() => {
    if (syncModel) return syncModel;
    if (asyncModel) return asyncModel;
    return buildDiffComputedModel('', '', { layoutMode: effectiveLayoutMode, collapseUnchanged: false });
  }, [asyncModel, effectiveLayoutMode, syncModel]);

  const leftDisplayDoc = React.useMemo(
    () => (isPatchOnly ? model.oldLines.join('\n') : liveLeftText),
    [isPatchOnly, liveLeftText, model.oldLines],
  );
  const rightDisplayDoc = React.useMemo(
    () => (isPatchOnly ? model.newLines.join('\n') : liveRightText),
    [isPatchOnly, liveRightText, model.newLines],
  );

  // Unified 模式单栏文档投影
  const unifiedProjection = React.useMemo<UnifiedViewProjection | null>(() => {
    if (!isUnifiedMode) return null;
    return buildUnifiedViewProjection(model);
  }, [isUnifiedMode, model]);
  const unifiedProjectionRef = React.useRef<UnifiedViewProjection | null>(unifiedProjection);
  unifiedProjectionRef.current = unifiedProjection;

  // DOM & CM6 Refs
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const leftPaneRef = React.useRef<HTMLDivElement | null>(null);
  const rightPaneRef = React.useRef<HTMLDivElement | null>(null);
  const leftHeaderSideRef = React.useRef<HTMLDivElement | null>(null);
  const rightHeaderSideRef = React.useRef<HTMLDivElement | null>(null);
  const leftMountRef = React.useRef<HTMLDivElement | null>(null);
  const rightMountRef = React.useRef<HTMLDivElement | null>(null);
  const unifiedMountRef = React.useRef<HTMLDivElement | null>(null);
  const ribbonElRef = React.useRef<HTMLDivElement | null>(null);
  const leftScrollTrackRef = React.useRef<HTMLDivElement | null>(null);
  const leftScrollThumbRef = React.useRef<HTMLDivElement | null>(null);

  const leftViewRef = React.useRef<EditorView | null>(null);
  const rightViewRef = React.useRef<EditorView | null>(null);
  const unifiedViewRef = React.useRef<EditorView | null>(null);

  const masterPosRef = React.useRef(0);
  const distanceRef = React.useRef(0);
  const idleRef = React.useRef<number | undefined>(undefined);
  const expectedScrollTopRef = React.useRef<[number, number]>([0, 0]);
  const activeHunkIdxRef = React.useRef(-1);
  const contentVersionRef = React.useRef(0);
  const ribbonRafRef = React.useRef<number | null>(null);
  const syncingGeometryRef = React.useRef(false);
  const splitShareRef = React.useRef(splitShare);
  splitShareRef.current = splitShare;
  const splitterDragCleanupRef = React.useRef<(() => void) | null>(null);
  const embeddedOffsetsRef = React.useRef<[number, number]>([0, 0]);
  const lastDispatchedSplitDecoRef = React.useRef<{
    readonly model: DiffComputedModel;
    readonly layoutMode: DiffLayoutMode;
  } | null>(null);
  const lastDispatchedUnifiedProjRef = React.useRef<UnifiedViewProjection | null>(null);
  const appliedLanguageIdRef = React.useRef<string | null>(null);
  const prevCompartmentSigRef = React.useRef<string | null>(null);

  const modelRef = React.useRef(model);
  modelRef.current = model;
  const effectiveLayoutRef = React.useRef(effectiveLayoutMode);
  effectiveLayoutRef.current = effectiveLayoutMode;
  const editableSideRef = React.useRef(editableSide);
  editableSideRef.current = editableSide;
  const wrapLinesRef = React.useRef(wrapLines);
  wrapLinesRef.current = wrapLines;
  const embeddedRef = React.useRef(embeddedInFlow);
  embeddedRef.current = embeddedInFlow;
  const fadingHunkRef = React.useRef(fadingHunkIdx);
  fadingHunkRef.current = fadingHunkIdx;

  const callbacksRef = React.useRef({
    onChange,
    onSave,
    onLineSelectionEnd,
    onContentVersionChange,
    t,
  });
  callbacksRef.current = {
    onChange,
    onSave,
    onLineSelectionEnd,
    onContentVersionChange,
    t,
  };

  // Portal 审阅批注容器映射（零 createRoot 泄漏）
  const [annotationHosts, setAnnotationHosts] = React.useState<ReadonlyMap<string, HTMLElement>>(
    () => new Map(),
  );
  const handleMountAnnotationHost = React.useCallback((key: string, el: HTMLElement) => {
    setAnnotationHosts((prev) => {
      if (prev.get(key) === el) return prev;
      const next = new Map(prev);
      next.set(key, el);
      return next;
    });
  }, []);
  const handleUnmountAnnotationHost = React.useCallback((key: string) => {
    setAnnotationHosts((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  }, []);

  const leftReviewCallbacksRef = React.useRef<DiffReviewExtensionCallbacks>({
    side: 'deletions',
    getVirtualLineNumbers: () => modelRef.current.virtualLineNumbers?.[0] ?? null,
    onLineSelectionEnd: (range) => callbacksRef.current.onLineSelectionEnd?.(range),
    onMountAnnotationHost: handleMountAnnotationHost,
    onUnmountAnnotationHost: handleUnmountAnnotationHost,
  });
  leftReviewCallbacksRef.current = {
    side: 'deletions',
    getVirtualLineNumbers: () => modelRef.current.virtualLineNumbers?.[0] ?? null,
    onLineSelectionEnd: (range) => callbacksRef.current.onLineSelectionEnd?.(range),
    onMountAnnotationHost: handleMountAnnotationHost,
    onUnmountAnnotationHost: handleUnmountAnnotationHost,
  };

  const rightReviewCallbacksRef = React.useRef<DiffReviewExtensionCallbacks>({
    side: 'additions',
    getVirtualLineNumbers: () => modelRef.current.virtualLineNumbers?.[1] ?? null,
    onLineSelectionEnd: (range) => callbacksRef.current.onLineSelectionEnd?.(range),
    onMountAnnotationHost: handleMountAnnotationHost,
    onUnmountAnnotationHost: handleUnmountAnnotationHost,
  });
  rightReviewCallbacksRef.current = {
    side: 'additions',
    getVirtualLineNumbers: () => modelRef.current.virtualLineNumbers?.[1] ?? null,
    onLineSelectionEnd: (range) => callbacksRef.current.onLineSelectionEnd?.(range),
    onMountAnnotationHost: handleMountAnnotationHost,
    onUnmountAnnotationHost: handleUnmountAnnotationHost,
  };

  const unifiedDiffSide: 'deletions' | 'additions' =
    missingSide === 'right' ||
    patchMissingSide === 'right' ||
    (!isPatchOnly && liveRightText.length === 0 && liveLeftText.length > 0)
      ? 'deletions'
      : 'additions';

  const compartmentSig = `${filePath}|${embeddedInFlow}|${isUnifiedMode}|${editableSide}|${wrapLines}|${mirrorGutter}|${showLineNumbers}|${unifiedDiffSide}`;

  const unifiedReviewCallbacksRef = React.useRef<DiffReviewExtensionCallbacks>({
    side: unifiedDiffSide,
    getVirtualLineNumbers: () => unifiedProjectionRef.current?.virtualNewNumbers ?? null,
    getLineSides: () => unifiedProjectionRef.current?.lineSides ?? null,
    onLineSelectionEnd: (range) => callbacksRef.current.onLineSelectionEnd?.(range),
    onMountAnnotationHost: handleMountAnnotationHost,
    onUnmountAnnotationHost: handleUnmountAnnotationHost,
  });
  unifiedReviewCallbacksRef.current = {
    side: unifiedDiffSide,
    getVirtualLineNumbers: () => unifiedProjectionRef.current?.virtualNewNumbers ?? null,
    getLineSides: () => unifiedProjectionRef.current?.lineSides ?? null,
    onLineSelectionEnd: (range) => callbacksRef.current.onLineSelectionEnd?.(range),
    onMountAnnotationHost: handleMountAnnotationHost,
    onUnmountAnnotationHost: handleUnmountAnnotationHost,
  };

  const leftCompsRef = React.useRef<{
    language: Compartment;
    readOnly: Compartment;
    lineWrapping: Compartment;
    gutter: Compartment;
    enhancer: Compartment;
  } | null>(null);
  if (!leftCompsRef.current) {
    leftCompsRef.current = {
      language: new Compartment(),
      readOnly: new Compartment(),
      lineWrapping: new Compartment(),
      gutter: new Compartment(),
      enhancer: new Compartment(),
    };
  }

  const rightCompsRef = React.useRef<{
    language: Compartment;
    readOnly: Compartment;
    lineWrapping: Compartment;
    gutter: Compartment;
    enhancer: Compartment;
  } | null>(null);
  if (!rightCompsRef.current) {
    rightCompsRef.current = {
      language: new Compartment(),
      readOnly: new Compartment(),
      lineWrapping: new Compartment(),
      gutter: new Compartment(),
      enhancer: new Compartment(),
    };
  }

  const unifiedCompsRef = React.useRef<{
    language: Compartment;
    lineWrapping: Compartment;
    gutter: Compartment;
    enhancer: Compartment;
  } | null>(null);
  if (!unifiedCompsRef.current) {
    unifiedCompsRef.current = {
      language: new Compartment(),
      lineWrapping: new Compartment(),
      gutter: new Compartment(),
      enhancer: new Compartment(),
    };
  }

  // 语言配置检测（与 UnifiedCodeEditor 共享 18 语法家族注册表）
  const firstLineSample = React.useMemo(() => {
    const sample = rightDisplayDoc || leftDisplayDoc;
    const nl = sample.indexOf('\n');
    return nl >= 0 ? sample.slice(0, nl) : sample.slice(0, 160);
  }, [leftDisplayDoc, rightDisplayDoc]);

  const langProfile = React.useMemo(
    () => resolveLanguageProfile(filePath, firstLineSample),
    [filePath, firstLineSample],
  );

  // 折叠展开/收起回调
  const handleExpandFold = React.useCallback((gap: number) => {
    setExpandedGaps((prev) => {
      if (prev.has(gap)) return prev;
      const next = new Set(prev);
      next.add(gap);
      return next;
    });
  }, []);

  const handleCollapseFold = React.useCallback((gap: number) => {
    setExpandedGaps((prev) => {
      if (!prev.has(gap)) return prev;
      const next = new Set(prev);
      next.delete(gap);
      return next;
    });
  }, []);

  // 同步更新远左侧自定义滚动条滑块高度与位置（零 React 重渲染）
  const syncLeftScrollbarDom = React.useCallback((length?: number) => {
    const track = leftScrollTrackRef.current;
    const thumb = leftScrollThumbRef.current;
    const lv = leftViewRef.current;
    if (!track || !thumb || !lv) return;
    const { clientHeight } = lv.scrollDOM;
    const rv = rightViewRef.current;
    if (!rv) return;
    const maxScroll = length ?? dualPath(lv, rv, modelRef.current).length;
    const scrollHeight = maxScroll + clientHeight;
    const scrollTop = distanceRef.current;
    if (maxScroll <= 1 || clientHeight <= 0) {
      track.dataset.scrollable = 'false';
      thumb.style.opacity = '0';
      thumb.style.pointerEvents = 'none';
      return;
    }
    track.dataset.scrollable = 'true';
    const trackH = track.clientHeight || clientHeight;
    const thumbH = Math.max(24, Math.min(trackH, Math.round((clientHeight / scrollHeight) * trackH)));
    const maxThumbTop = Math.max(0, trackH - thumbH);
    const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll));
    thumb.style.height = `${thumbH}px`;
    thumb.style.transform = `translate3d(0, ${(ratio * maxThumbTop).toFixed(1)}px, 0)`;
    thumb.style.opacity = '1';
    thumb.style.pointerEvents = 'auto';
  }, []);

  // 即时测量中央 SVG 连接带真实像素坐标（可在滚轮/滚动同一帧同步调用）
  const measureCurrentRibbonSnapshot = React.useCallback((): RibbonRenderSnapshot | null => {
    const lv = leftViewRef.current;
    const rv = rightViewRef.current;
    const ribbonEl = ribbonElRef.current;
    if (!lv || !rv || !ribbonEl) return null;

    const rect = ribbonEl.getBoundingClientRect();
    const leftDocOffset = resolveViewDocumentOffset(lv, rect.top);
    const rightDocOffset = resolveViewDocumentOffset(rv, rect.top);
    const curModel = modelRef.current;
    const canRight = editableSideRef.current === 'right' || editableSideRef.current === 'both';
    const canLeft = editableSideRef.current === 'both';
    const applyRightLabel =
      editableSideRef.current === 'right'
        ? callbacksRef.current.t('diff.revertHunk')
        : callbacksRef.current.t('diff.applyLeftHunk');
    const applyLeftLabel = callbacksRef.current.t('diff.applyRightHunk');

    const hunks: RibbonHunkGeometry[] = curModel.hunks.map((h) => {
      const leftSpan = measureSourceRangePixels(
        lv,
        h.old.start,
        h.old.end,
        rect.top,
        curModel.oldLines.length === 0,
        leftDocOffset,
      );
      const rightSpan = measureSourceRangePixels(
        rv,
        h.new.start,
        h.new.end,
        rect.top,
        curModel.newLines.length === 0,
        rightDocOffset,
      );
      return {
        key: `h-${h.index}-${h.old.start}-${h.new.start}`,
        index: h.index,
        variant: h.kind,
        leftTop: leftSpan.top,
        leftBottom: leftSpan.bottom,
        leftMidY: leftSpan.firstLineMidY,
        rightTop: rightSpan.top,
        rightBottom: rightSpan.bottom,
        rightMidY: rightSpan.firstLineMidY,
        fading: fadingHunkRef.current === h.index,
        canApplyRight: canRight,
        applyRightTitle: applyRightLabel,
        canApplyLeft: canLeft,
        applyLeftTitle: applyLeftLabel,
      };
    });

    const folds: RibbonFoldGeometry[] = [];
    for (let i = 0; i < curModel.foldPairs.length; i += 1) {
      const [lRowIdx, rRowIdx] = curModel.foldPairs[i]!;
      const lRow = curModel.rows[0][lRowIdx];
      const rRow = curModel.rows[1][rRowIdx];
      if (!lRow || !rRow || lRow.kind !== 'fold' || rRow.kind !== 'fold') continue;
      const lPix = measureFoldBlockPixels(lv, lRow.lines.start, rect.top, leftDocOffset);
      const rPix = measureFoldBlockPixels(rv, rRow.lines.start, rect.top, rightDocOffset);
      folds.push({
        key: `f-${lRow.gap}-${i}`,
        leftTop: lPix.top,
        leftBottom: lPix.bottom,
        rightTop: rPix.top,
        rightBottom: rPix.bottom,
      });
    }

    for (let i = 0; i < curModel.openFolds.length; i += 1) {
      const openFold = curModel.openFolds[i]!;
      const lRow = curModel.rows[0][openFold.leftRow];
      const rRow = curModel.rows[1][openFold.rightRow];
      if (!lRow || !rRow || lRow.kind !== 'line' || rRow.kind !== 'line') continue;
      const lPix = measureRefoldBlockPixels(lv, lRow.line, rect.top, leftDocOffset);
      const rPix = measureRefoldBlockPixels(rv, rRow.line, rect.top, rightDocOffset);
      if (!lPix || !rPix) continue;
      folds.push({
        key: `rf-${openFold.gap}-${i}`,
        leftTop: lPix.top,
        leftBottom: lPix.bottom,
        rightTop: rPix.top,
        rightBottom: rPix.bottom,
      });
    }

    return {
      height: Math.max(1, Math.round(rect.height)),
      hunks,
      folds,
    };
  }, []);

  // 连续流嵌入态：根据外层容器当前滚动进度按 knots 视口中线实时同步左右双栏纵向位姿并同帧直绘 SVG
  const embeddedScrollParentRef = React.useRef<HTMLElement | null>(null);

  const syncEmbeddedTransforms = React.useCallback((): boolean => {
    if (!embeddedRef.current) return false;
    const lv = leftViewRef.current;
    const rv = rightViewRef.current;
    const bodyEl = bodyRef.current;
    const leftMount = leftMountRef.current;
    const rightMount = rightMountRef.current;
    if (!lv || !rv || !bodyEl || !leftMount || !rightMount) return false;

    const reset = () => {
      if (leftMount.style.transform) leftMount.style.transform = '';
      if (rightMount.style.transform) rightMount.style.transform = '';
    };

    if (effectiveLayoutRef.current !== 'ribbon') {
      reset();
      return false;
    }

    let scrollParent = embeddedScrollParentRef.current;
    if (!scrollParent || !scrollParent.isConnected) {
      scrollParent = findVerticalScrollParent(bodyEl);
      embeddedScrollParentRef.current = scrollParent;
    }
    if (!scrollParent) {
      reset();
      return false;
    }

    const bodyRect = bodyEl.getBoundingClientRect();
    const vpRect = scrollParent.getBoundingClientRect();
    // 远在视口外的多文件区段直接跳过计算，保障大列表滚动性能
    if (bodyRect.bottom < vpRect.top - 480 || bodyRect.top > vpRect.bottom + 480) {
      return false;
    }

    const sectionHeader = bodyEl.closest('section')?.querySelector<HTMLElement>(':scope > header');
    const headerH = sectionHeader ? sectionHeader.getBoundingClientRect().height : 0;
    const visibleTop = vpRect.top + headerH;
    const viewH = Math.max(120, vpRect.bottom - visibleTop);

    const hLeft = leftMount.offsetHeight || lv.dom.getBoundingClientRect().height;
    const hRight = rightMount.offsetHeight || rv.dom.getBoundingClientRect().height;
    const hSection = Math.max(hLeft, hRight);

    if (hSection <= viewH + 1 || Math.abs(hLeft - hRight) < 1 && modelRef.current.hunks.length === 0) {
      reset();
      return true;
    }

    const maxOffset = Math.max(0, hSection - viewH);
    if (maxOffset <= 1) {
      reset();
      return true;
    }

    const s = Math.max(0, Math.min(maxOffset, visibleTop - bodyRect.top));
    const path = dualPath(lv, rv, modelRef.current, viewH, [hLeft - viewH, hRight - viewH]);
    const tops = path.at(path.length * s / maxOffset);
    // 短栏不引入顶部空洞也不反向移动：固定贴齐可见区顶边，滚出文件区段后随文件自然离场。
    const offsetL = s - tops[0]!;
    const offsetR = s - tops[1]!;
    const formatTransform = (offset: number) =>
      Math.abs(offset) < 0.25 ? '' : `translate3d(0, ${offset.toFixed(1)}px, 0)`;
    const nextL = formatTransform(offsetL);
    const nextR = formatTransform(offsetR);
    if (leftMount.style.transform !== nextL) leftMount.style.transform = nextL;
    if (rightMount.style.transform !== nextR) rightMount.style.transform = nextR;
    // 大幅不对称位移（例如拉动外层滚动条越过大变更块）时主动通知 CM6 同步视口，避免短栏渲染窗口落后
    const prevOffsets = embeddedOffsetsRef.current;
    const jumpedL = Math.abs(offsetL - prevOffsets[0]) > 200;
    const jumpedR = Math.abs(offsetR - prevOffsets[1]) > 200;
    embeddedOffsetsRef.current = [offsetL, offsetR];
    if (!syncingGeometryRef.current && (jumpedL || jumpedR)) {
      syncingGeometryRef.current = true;
      try {
        if (jumpedL) flushViewMeasureNow(lv);
        if (jumpedR) flushViewMeasureNow(rv);
      } finally {
        syncingGeometryRef.current = false;
      }
    }
    return true;
  }, []);

  // 重新测量 SVG 连接带并合帧同步 React 快照（供布局变化、新块进视口与概览标尺同步）
  const scheduleRibbonRedraw = React.useCallback(() => {
    if (ribbonRafRef.current !== null) return;
    ribbonRafRef.current = window.requestAnimationFrame(() => {
      ribbonRafRef.current = null;
      const rv = rightViewRef.current;
      if (embeddedRef.current) {
        syncEmbeddedTransforms();
      }
      const snap = measureCurrentRibbonSnapshot();
      syncLeftScrollbarDom();
      if (!rv || !snap) return;

      syncRibbonCanvasDomDirect(ribbonElRef.current, RIBBON_WIDTH_PX, snap.height, snap.hunks, snap.folds);
      setRibbonSnapshot((prev) =>
        isSameRibbonSnapshot(prev, snap.height, snap.hunks, snap.folds) ? prev : snap,
      );

      const lineH = rv.defaultLineHeight || 21;
      const visRows = Math.max(1, rv.scrollDOM.clientHeight / lineH);
      setVisibleRowsEst(visRows);
      setOverviewScrollPos(masterPosRef.current);
    });
  }, [measureCurrentRibbonSnapshot, syncEmbeddedTransforms, syncLeftScrollbarDom]);

  // 位置只由 DOM 直绘；新增节点或停止输入后再提交 React 快照。
  const syncRibbonAndScrollbarsNow = React.useCallback((length?: number) => {
    syncLeftScrollbarDom(length);
    const snap = measureCurrentRibbonSnapshot();
    if (!snap) return;
    const complete = syncRibbonCanvasDomDirect(
      ribbonElRef.current, RIBBON_WIDTH_PX, snap.height, snap.hunks, snap.folds,
    );
    window.clearTimeout(idleRef.current);
    if (!complete) scheduleRibbonRedraw();
    else idleRef.current = window.setTimeout(scheduleRibbonRedraw, 120);
  }, [measureCurrentRibbonSnapshot, scheduleRibbonRedraw, syncLeftScrollbarDom]);

  React.useEffect(
    () => () => {
      splitterDragCleanupRef.current?.();
      window.clearTimeout(idleRef.current);
      if (ribbonRafRef.current !== null) {
        window.cancelAnimationFrame(ribbonRafRef.current);
      }
    },
    [],
  );

  // 同帧同步嵌入位移与中央连接带（带重入守卫，供 update.geometryChanged 与 ResizeObserver 共用）
  const syncGeometrySameFrame = React.useCallback((flushEditors = false) => {
    if (syncingGeometryRef.current) return;
    syncingGeometryRef.current = true;
    try {
      if (flushEditors) {
        flushViewMeasureNow(leftViewRef.current);
        flushViewMeasureNow(rightViewRef.current);
      }
      if (embeddedRef.current) {
        syncEmbeddedTransforms();
      }
      syncRibbonAndScrollbarsNow();
    } finally {
      syncingGeometryRef.current = false;
    }
  }, [syncEmbeddedTransforms, syncRibbonAndScrollbarsNow]);

  const applyDistance = React.useCallback(
    (path: ReturnType<typeof pixelPath>, target: number, source?: number) => {
      const lv = leftViewRef.current;
      const rv = rightViewRef.current;
      if (!lv || !rv) return;
      distanceRef.current = Math.max(0, Math.min(path.length, target));
      const tops = path.at(distanceRef.current);
      if (source !== 0) lv.scrollDOM.scrollTop = tops[0]!;
      if (source !== 1) rv.scrollDOM.scrollTop = tops[1]!;
      expectedScrollTopRef.current = [lv.scrollDOM.scrollTop, rv.scrollDOM.scrollTop];
      const visible = rv.scrollDOM.clientHeight / (rv.defaultLineHeight || 21);
      masterPosRef.current = Math.max(0, modelRef.current.totalScrollRows - visible) *
        distanceRef.current / (path.length || 1);
      syncRibbonAndScrollbarsNow(path.length);
    },
    [syncRibbonAndScrollbarsNow],
  );

  const applyMasterPos = React.useCallback((pos: number) => {
    const lv = leftViewRef.current;
    const rv = rightViewRef.current;
    if (!lv || !rv) return;
    const model = modelRef.current;
    const path = dualPath(lv, rv, model);
    const visible = rv.scrollDOM.clientHeight / (rv.defaultLineHeight || 21);
    const targets = [lv, rv].map((view, index) => {
      const side = index === 0 ? 0 : 1;
      const row = sideScroll(model.knots, side, model.rows[side].length, pos, visible, effectiveLayoutRef.current);
      return path.inverse(side, displayRowToPixelTop(view, model.rows[side], row), 0);
    });
    applyDistance(path, Math.max(...targets));
  }, [applyDistance]);

  const drivePaneScroll = React.useCallback((side: 0 | 1) => {
    const lv = leftViewRef.current;
    const rv = rightViewRef.current;
    if (!lv || !rv) return;
    const path = dualPath(lv, rv, modelRef.current);
    const top = (side === 0 ? lv : rv).scrollDOM.scrollTop;
    applyDistance(path, path.inverse(side, top, distanceRef.current), side);
  }, [applyDistance]);

  // 1. 挂载双栏 CodeMirror 6 实例（仅在切文件或切入/切出 unified 模式时重建；首帧同步注入差异装饰与已缓存语法包）
  useIsomorphicLayoutEffect(() => {
    if (isUnifiedMode) return;
    const leftMount = leftMountRef.current;
    const rightMount = rightMountRef.current;
    const lComps = leftCompsRef.current;
    const rComps = rightCompsRef.current;
    if (!leftMount || !rightMount || !lComps || !rComps) return;

    const leftReadOnly = editableSide !== 'both';
    const rightReadOnly = editableSide !== 'right' && editableSide !== 'both';
    const cachedLang = getCachedLanguageBundle(langProfile);
    appliedLanguageIdRef.current = cachedLang ? cachedLang.languageId : null;
    const initialLangExt = cachedLang?.support ?? [];
    const initialEnhancerExt = cachedLang?.enhancer ?? [];

    const initialLeftPayload: DiffPaneDecorationsPayload = {
      side: 0,
      model,
      layoutMode: effectiveLayoutMode,
      onExpandFold: handleExpandFold,
      onCollapseFold: handleCollapseFold,
      lineHeightPx: 21.45,
    };
    const initialRightPayload: DiffPaneDecorationsPayload = {
      side: 1,
      model,
      layoutMode: effectiveLayoutMode,
      onExpandFold: handleExpandFold,
      onCollapseFold: handleCollapseFold,
      lineHeightPx: 21.45,
    };

    const leftState = EditorState.create({
      doc: leftDisplayDoc,
      extensions: [
        initVirtualLineNumbers(model.virtualLineNumbers?.[0] ?? null),
        lComps.gutter.of(
          showLineNumbers
            ? createDiffLineNumberGutter({
                side: mirrorGutter ? 'after' : 'before',
                diffSide: 'deletions',
              })
            : [],
        ),
        createDiffDecorationsExtension(initialLeftPayload),
        createDiffReviewExtension(leftReviewCallbacksRef),
        createVerdorSearchExtension(),
        verdorSyntaxHighlighting,
        drawSelection(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        indentOnInput(),
        Prec.high(
          keymap.of([
            {
              key: 'Mod-s',
              run: (v) => {
                if (editableSideRef.current === 'both') {
                  const text = v.state.doc.toString().replace(/\n/g, leftEolRef.current);
                  callbacksRef.current.onSave?.('left', text);
                }
                return true;
              },
            },
          ]),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const isExternal = update.transactions.every((tr) =>
              Boolean(tr.annotation(ExternalSyncAnnotation)),
            );
            if (!isExternal) {
              const raw = update.state.doc.toString();
              setLiveLeftText(raw);
              contentVersionRef.current += 1;
              callbacksRef.current.onContentVersionChange?.(contentVersionRef.current);
              callbacksRef.current.onChange?.('left', raw.replace(/\n/g, leftEolRef.current));
            }
          }
          if (update.geometryChanged || update.docChanged) {
            syncGeometrySameFrame();
          }
        }),
        lComps.language.of(initialLangExt),
        lComps.readOnly.of([
          EditorState.readOnly.of(leftReadOnly),
          EditorView.editable.of(!leftReadOnly),
        ]),
        lComps.lineWrapping.of(wrapLines ? EditorView.lineWrapping : []),
        lComps.enhancer.of(initialEnhancerExt),
      ],
    });

    const rightState = EditorState.create({
      doc: rightDisplayDoc,
      extensions: [
        initVirtualLineNumbers(model.virtualLineNumbers?.[1] ?? null),
        rComps.gutter.of(
          showLineNumbers
            ? createDiffLineNumberGutter({
                side: 'before',
                diffSide: 'additions',
              })
            : [],
        ),
        createDiffDecorationsExtension(initialRightPayload),
        createDiffReviewExtension(rightReviewCallbacksRef),
        createVerdorSearchExtension(),
        verdorSyntaxHighlighting,
        drawSelection(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        indentOnInput(),
        Prec.high(
          keymap.of([
            {
              key: 'Mod-s',
              run: (v) => {
                if (
                  editableSideRef.current === 'right' ||
                  editableSideRef.current === 'both'
                ) {
                  const text = v.state.doc.toString().replace(/\n/g, rightEolRef.current);
                  callbacksRef.current.onSave?.('right', text);
                }
                return true;
              },
            },
          ]),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const isExternal = update.transactions.every((tr) =>
              Boolean(tr.annotation(ExternalSyncAnnotation)),
            );
            if (!isExternal) {
              const raw = update.state.doc.toString();
              setLiveRightText(raw);
              contentVersionRef.current += 1;
              callbacksRef.current.onContentVersionChange?.(contentVersionRef.current);
              callbacksRef.current.onChange?.('right', raw.replace(/\n/g, rightEolRef.current));
            }
          }
          if (update.geometryChanged || update.docChanged) {
            syncGeometrySameFrame();
          }
        }),
        rComps.language.of(initialLangExt),
        rComps.readOnly.of([
          EditorState.readOnly.of(rightReadOnly),
          EditorView.editable.of(!rightReadOnly),
        ]),
        rComps.lineWrapping.of(wrapLines ? EditorView.lineWrapping : []),
        rComps.enhancer.of(initialEnhancerExt),
      ],
    });

    const leftView = new EditorView({ state: leftState, parent: leftMount });
    const rightView = new EditorView({ state: rightState, parent: rightMount });
    distanceRef.current = 0;
    masterPosRef.current = 0;
    expectedScrollTopRef.current = [0, 0];
    embeddedOffsetsRef.current = [0, 0];
    leftViewRef.current = leftView;
    rightViewRef.current = rightView;
    lastDispatchedSplitDecoRef.current = { model, layoutMode: effectiveLayoutMode };
    prevCompartmentSigRef.current = compartmentSig;

    // 滚动监听：原生拖拉滚动条或键盘移动光标时同帧同步对侧与中央连接带，绝不回写用户正在拖动的侧
    const handlePaneScroll = (sourceSide: 0 | 1) => {
      const srcView = sourceSide === 0 ? leftView : rightView;
      const dstView = sourceSide === 0 ? rightView : leftView;

      // 横向 scrollLeft 1:1 镜像（关闭自动换行时）
      if (!wrapLinesRef.current && Math.abs(dstView.scrollDOM.scrollLeft - srcView.scrollDOM.scrollLeft) > 0.5) {
        dstView.scrollDOM.scrollLeft = srcView.scrollDOM.scrollLeft;
      }

      if (embeddedRef.current || srcView.scrollDOM.scrollTop === expectedScrollTopRef.current[sourceSide]) return;

      drivePaneScroll(sourceSide);
    };

    const onLeftScroll = () => handlePaneScroll(0);
    const onRightScroll = () => handlePaneScroll(1);
    leftView.scrollDOM.addEventListener('scroll', onLeftScroll, { passive: true });
    rightView.scrollDOM.addEventListener('scroll', onRightScroll, { passive: true });

    // ResizeObserver 同时观测外框与左右双窗格：绘制前同帧冲刷 CM6 测量（绕过其 50–125ms 防抖）并直绘连接带
    let lastLeftW = leftPaneRef.current?.clientWidth ?? -1;
    let lastRightW = rightPaneRef.current?.clientWidth ?? -1;
    let lastBodyH = bodyRef.current?.clientHeight ?? -1;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            const leftW = leftPaneRef.current?.clientWidth ?? -1;
            const rightW = rightPaneRef.current?.clientWidth ?? -1;
            const bodyH = bodyRef.current?.clientHeight ?? -1;
            if (leftW === lastLeftW && rightW === lastRightW && bodyH === lastBodyH) return;
            const widthChanged =
              (lastLeftW >= 0 && leftW !== lastLeftW) || (lastRightW >= 0 && rightW !== lastRightW);
            lastLeftW = leftW;
            lastRightW = rightW;
            lastBodyH = bodyH;
            syncGeometrySameFrame(widthChanged);
          });
    if (bodyRef.current) observer?.observe(bodyRef.current);
    if (leftPaneRef.current) observer?.observe(leftPaneRef.current);
    if (rightPaneRef.current) observer?.observe(rightPaneRef.current);

    // 首帧绘制前同步测量初始 SVG 连接带与滚动条，避免首帧空白再晚一帧弹出
    if (embeddedRef.current) {
      syncEmbeddedTransforms();
    }
    syncLeftScrollbarDom();
    const initialSnap = measureCurrentRibbonSnapshot();
    if (initialSnap) {
      setRibbonSnapshot((prev) =>
        isSameRibbonSnapshot(prev, initialSnap.height, initialSnap.hunks, initialSnap.folds)
          ? prev
          : initialSnap,
      );
    } else {
      scheduleRibbonRedraw();
    }

    return () => {
      observer?.disconnect();
      leftView.scrollDOM.removeEventListener('scroll', onLeftScroll);
      rightView.scrollDOM.removeEventListener('scroll', onRightScroll);
      leftView.destroy();
      rightView.destroy();
      leftViewRef.current = null;
      rightViewRef.current = null;
      lastDispatchedSplitDecoRef.current = null;
      appliedLanguageIdRef.current = null;
    };
    // 仅在切换文件、布局进出 unified 或切换 embedded 模式时重建 EditorView；其余经 Compartment 热重配
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, isUnifiedMode, embeddedInFlow]);

  // 2. 挂载 Unified 单栏 CodeMirror 6 实例（首帧同步注入差异装饰与已缓存语法包）
  useIsomorphicLayoutEffect(() => {
    if (!isUnifiedMode) return;
    const mount = unifiedMountRef.current;
    const comps = unifiedCompsRef.current;
    if (!mount || !comps) return;

    const cachedLang = getCachedLanguageBundle(langProfile);
    appliedLanguageIdRef.current = cachedLang ? cachedLang.languageId : null;

    const state = EditorState.create({
      doc: unifiedProjection?.docText ?? '',
      extensions: [
        initVirtualLineNumbers(unifiedProjection?.virtualNewNumbers ?? null),
        initVirtualLineSides(unifiedProjection?.lineSides ?? null),
        comps.gutter.of(
          showLineNumbers
            ? createDiffLineNumberGutter({ side: 'before', diffSide: unifiedDiffSide })
            : [],
        ),
        createDiffReviewExtension(unifiedReviewCallbacksRef),
        createVerdorSearchExtension(),
        verdorSyntaxHighlighting,
        drawSelection(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        comps.language.of(cachedLang?.support ?? []),
        comps.lineWrapping.of(wrapLines ? EditorView.lineWrapping : []),
        comps.enhancer.of(cachedLang?.enhancer ?? []),
        unifiedDecorationsField.init((s) =>
          unifiedProjection ? buildUnifiedDecorations(s.doc, unifiedProjection) : Decoration.none,
        ),
        diffFoldWidgetGutterExtension(),
      ],
    });
    const view = new EditorView({ state, parent: mount });
    unifiedViewRef.current = view;
    lastDispatchedUnifiedProjRef.current = unifiedProjection;
    prevCompartmentSigRef.current = compartmentSig;
    return () => {
      view.destroy();
      unifiedViewRef.current = null;
      lastDispatchedUnifiedProjRef.current = null;
      appliedLanguageIdRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, isUnifiedMode, unifiedDiffSide]);

  // 3. 外部文本变更安全同步至 CM6（附带 ExternalSyncAnnotation 且不进撤销栈）
  useIsomorphicLayoutEffect(() => {
    if (isUnifiedMode) return;
    const lv = leftViewRef.current;
    if (lv && lv.state.doc.toString() !== leftDisplayDoc) {
      lv.dispatch({
        changes: { from: 0, to: lv.state.doc.length, insert: leftDisplayDoc },
        annotations: [ExternalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
      });
    }
    const rv = rightViewRef.current;
    if (rv && rv.state.doc.toString() !== rightDisplayDoc) {
      rv.dispatch({
        changes: { from: 0, to: rv.state.doc.length, insert: rightDisplayDoc },
        annotations: [ExternalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
      });
    }
  }, [isUnifiedMode, leftDisplayDoc, rightDisplayDoc]);

  // Unified 模式文档与高亮同步
  useIsomorphicLayoutEffect(() => {
    if (!isUnifiedMode || !unifiedProjection) return;
    if (lastDispatchedUnifiedProjRef.current === unifiedProjection) return;
    const uv = unifiedViewRef.current;
    if (!uv) return;
    lastDispatchedUnifiedProjRef.current = unifiedProjection;
    const current = uv.state.doc.toString();
    const effects = [
      setVirtualLineNumbersEffect.of(unifiedProjection.virtualNewNumbers),
      setVirtualLineSidesEffect.of(unifiedProjection.lineSides),
      setUnifiedDecorationsEffect.of(unifiedProjection),
    ];
    if (current !== unifiedProjection.docText) {
      uv.dispatch({
        changes: { from: 0, to: current.length, insert: unifiedProjection.docText },
        effects,
        annotations: [ExternalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
      });
    } else {
      uv.dispatch({ effects });
    }
  }, [isUnifiedMode, unifiedDiffSide, unifiedProjection]);

  // 4. Compartment 原地热重配 readOnly / wrapLines / mirrorGutter / showLineNumbers（仅在配置真实变更时派发）
  React.useEffect(() => {
    if (prevCompartmentSigRef.current === compartmentSig) return;
    prevCompartmentSigRef.current = compartmentSig;

    if (isUnifiedMode) {
      const uv = unifiedViewRef.current;
      const comps = unifiedCompsRef.current;
      if (uv && comps) {
        uv.dispatch({
          effects: [
            comps.lineWrapping.reconfigure(wrapLines ? EditorView.lineWrapping : []),
            comps.gutter.reconfigure(
              showLineNumbers
                ? createDiffLineNumberGutter({ side: 'before', diffSide: unifiedDiffSide })
                : [],
            ),
          ],
        });
      }
      return;
    }
    const lv = leftViewRef.current;
    const rv = rightViewRef.current;
    const lComps = leftCompsRef.current;
    const rComps = rightCompsRef.current;
    if (!lv || !rv || !lComps || !rComps) return;
    const leftRO = editableSide !== 'both';
    const rightRO = editableSide !== 'right' && editableSide !== 'both';
    lv.dispatch({
      effects: [
        lComps.readOnly.reconfigure([
          EditorState.readOnly.of(leftRO),
          EditorView.editable.of(!leftRO),
        ]),
        lComps.lineWrapping.reconfigure(wrapLines ? EditorView.lineWrapping : []),
        lComps.gutter.reconfigure(
          showLineNumbers
            ? createDiffLineNumberGutter({
                side: mirrorGutter ? 'after' : 'before',
                diffSide: 'deletions',
              })
            : [],
        ),
      ],
    });
    rv.dispatch({
      effects: [
        rComps.readOnly.reconfigure([
          EditorState.readOnly.of(rightRO),
          EditorView.editable.of(!rightRO),
        ]),
        rComps.lineWrapping.reconfigure(wrapLines ? EditorView.lineWrapping : []),
        rComps.gutter.reconfigure(
          showLineNumbers
            ? createDiffLineNumberGutter({
                side: 'before',
                diffSide: 'additions',
              })
            : [],
        ),
      ],
    });
    syncGeometrySameFrame(true);
  }, [compartmentSig, editableSide, isUnifiedMode, mirrorGutter, showLineNumbers, syncGeometrySameFrame, unifiedDiffSide, wrapLines]);

  // 5. 异步加载 Lezer 18 家族语言包（带代次守卫；若首帧已命中同步缓存则跳过重复派发）
  const langGenRef = React.useRef(0);
  React.useEffect(() => {
    if (appliedLanguageIdRef.current === langProfile.id) return;
    const applyBundle = (bundle: { readonly languageId: string; readonly support: import('@codemirror/state').Extension; readonly enhancer: import('@codemirror/state').Extension }) => {
      if (bundle.languageId !== langProfile.id) return;
      appliedLanguageIdRef.current = bundle.languageId;
      if (leftViewRef.current && leftCompsRef.current) {
        leftViewRef.current.dispatch({
          effects: [
            leftCompsRef.current.language.reconfigure(bundle.support),
            leftCompsRef.current.enhancer.reconfigure(bundle.enhancer),
          ],
        });
      }
      if (rightViewRef.current && rightCompsRef.current) {
        rightViewRef.current.dispatch({
          effects: [
            rightCompsRef.current.language.reconfigure(bundle.support),
            rightCompsRef.current.enhancer.reconfigure(bundle.enhancer),
          ],
        });
      }
      if (unifiedViewRef.current && unifiedCompsRef.current) {
        unifiedViewRef.current.dispatch({
          effects: [
            unifiedCompsRef.current.language.reconfigure(bundle.support),
            unifiedCompsRef.current.enhancer.reconfigure(bundle.enhancer),
          ],
        });
      }
    };

    const cached = getCachedLanguageBundle(langProfile);
    if (cached) {
      applyBundle(cached);
      return;
    }

    const gen = ++langGenRef.current;
    let cancelled = false;
    void loadLanguageBundle(langProfile).then((bundle) => {
      if (cancelled || langGenRef.current !== gen) return;
      applyBundle(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [filePath, isUnifiedMode, langProfile, unifiedDiffSide]);

  // 6. 同步差异装饰、虚拟行号与折叠块至左右双栏（首帧已随 EditorState.create 注入时跳过重复派发）
  useIsomorphicLayoutEffect(() => {
    if (isUnifiedMode) return;
    const prev = lastDispatchedSplitDecoRef.current;
    if (prev && prev.model === model && prev.layoutMode === effectiveLayoutMode) return;
    const lv = leftViewRef.current;
    const rv = rightViewRef.current;
    if (!lv || !rv) return;
    lastDispatchedSplitDecoRef.current = { model, layoutMode: effectiveLayoutMode };
    const lineHeightPx = rv.defaultLineHeight || 21.45;
    lv.dispatch({
      effects: [
        setVirtualLineNumbersEffect.of(model.virtualLineNumbers?.[0] ?? null),
        setDiffDecorationsEffect.of({
          side: 0,
          model,
          layoutMode: effectiveLayoutMode,
          onExpandFold: handleExpandFold,
          onCollapseFold: handleCollapseFold,
          lineHeightPx,
        }),
      ],
    });
    rv.dispatch({
      effects: [
        setVirtualLineNumbersEffect.of(model.virtualLineNumbers?.[1] ?? null),
        setDiffDecorationsEffect.of({
          side: 1,
          model,
          layoutMode: effectiveLayoutMode,
          onExpandFold: handleExpandFold,
          onCollapseFold: handleCollapseFold,
          lineHeightPx,
        }),
      ],
    });
    if (embeddedRef.current) {
      syncEmbeddedTransforms();
    }
    syncLeftScrollbarDom();
    const snap = measureCurrentRibbonSnapshot();
    if (snap) {
      syncRibbonCanvasDomDirect(ribbonElRef.current, RIBBON_WIDTH_PX, snap.height, snap.hunks, snap.folds);
      setRibbonSnapshot((old) =>
        isSameRibbonSnapshot(old, snap.height, snap.hunks, snap.folds) ? old : snap,
      );
    } else {
      scheduleRibbonRedraw();
    }
  }, [
    effectiveLayoutMode,
    handleCollapseFold,
    handleExpandFold,
    isUnifiedMode,
    measureCurrentRibbonSnapshot,
    model,
    scheduleRibbonRedraw,
    syncEmbeddedTransforms,
    syncLeftScrollbarDom,
  ]);

  // 7. 同步外部 selectedLines、annotatedRanges 与 lineAnnotations 到双栏/单栏
  const annotationDescriptors = React.useMemo(() => {
    const left: DiffAnnotationSlotDescriptor[] = [];
    const right: DiffAnnotationSlotDescriptor[] = [];
    const byKey = new Map<string, DiffLineAnnotation<unknown>>();
    lineAnnotations.forEach((ann, idx) => {
      const side = ann.side === 'deletions' ? 'deletions' : 'additions';
      const key = `${side}:${ann.lineNumber}:${idx}`;
      byKey.set(key, ann);
      const item: DiffAnnotationSlotDescriptor = { key, lineNumber: ann.lineNumber, annotation: ann };
      if (side === 'deletions') left.push(item);
      else right.push(item);
    });
    return { left, right, byKey };
  }, [lineAnnotations]);

  const splitAnnotatedRanges = React.useMemo(() => {
    const left: DiffLineHighlightRange[] = [];
    const right: DiffLineHighlightRange[] = [];
    const unified: DiffLineHighlightRange[] = [];
    for (const r of annotatedRanges) {
      const startSide = r.side ?? r.endSide ?? 'additions';
      const endSide = r.endSide ?? r.side ?? 'additions';
      if (startSide !== endSide) {
        if (r.start > 0) {
          const item: DiffLineHighlightRange = { start: r.start, end: r.start, side: startSide };
          (startSide === 'deletions' ? left : right).push(item);
          unified.push(item);
        }
        if (r.end > 0) {
          const item: DiffLineHighlightRange = { start: r.end, end: r.end, side: endSide };
          (endSide === 'deletions' ? left : right).push(item);
          unified.push(item);
        }
        continue;
      }
      const lo = Math.min(r.start, r.end);
      const hi = Math.max(r.start, r.end);
      if (hi <= 0) continue;
      const item: DiffLineHighlightRange = { start: Math.max(1, lo), end: hi, side: endSide };
      (endSide === 'deletions' ? left : right).push(item);
      unified.push(item);
    }
    return { left, right, unified };
  }, [annotatedRanges]);

  useIsomorphicLayoutEffect(() => {
    const leftSel =
      selectedLines && selectedLines.side === 'deletions'
        ? { start: selectedLines.start, end: selectedLines.end }
        : null;
    const rightSel =
      selectedLines && selectedLines.side !== 'deletions'
        ? { start: selectedLines.start, end: selectedLines.end }
        : null;

    leftViewRef.current?.dispatch({
      effects: [
        setDiffSelectedLinesEffect.of(leftSel),
        setDiffAnnotatedRangesEffect.of(splitAnnotatedRanges.left),
        setDiffAnnotationsEffect.of(annotationDescriptors.left),
      ],
    });
    rightViewRef.current?.dispatch({
      effects: [
        setDiffSelectedLinesEffect.of(rightSel),
        setDiffAnnotatedRangesEffect.of(splitAnnotatedRanges.right),
        setDiffAnnotationsEffect.of(annotationDescriptors.right),
      ],
    });
    const unifiedSel = selectedLines
      ? {
          start: selectedLines.start,
          end: selectedLines.end,
          side: selectedLines.side === 'deletions' ? ('deletions' as const) : ('additions' as const),
        }
      : null;
    unifiedViewRef.current?.dispatch({
      effects: [
        setDiffSelectedLinesEffect.of(unifiedSel),
        setDiffAnnotatedRangesEffect.of(splitAnnotatedRanges.unified),
        setDiffAnnotationsEffect.of([...annotationDescriptors.left, ...annotationDescriptors.right]),
      ],
    });
    syncGeometrySameFrame();
  }, [
    annotationDescriptors,
    filePath,
    isUnifiedMode,
    selectedLines,
    showLineNumbers,
    splitAnnotatedRanges,
    syncGeometrySameFrame,
  ]);

  // 8. 全局统一滚轮拦截（按真实像素斜率 1:1 连续推进双栏并同帧直绘 SVG，彻底杜绝脱钩与跳帧）
  React.useEffect(() => {
    const body = bodyRef.current;
    if (!body || isUnifiedMode || embeddedInFlow) return;

    const handleWheel = (ev: WheelEvent) => {
      if (ev.ctrlKey || ev.metaKey) return;
      if (Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) return;
      const lv = leftViewRef.current;
      const rv = rightViewRef.current;
      if (!lv || !rv) return;
      const curModel = modelRef.current;
      const path = dualPath(lv, rv, curModel);
      if (!path.length || !ev.cancelable || ev.defaultPrevented) return;
      ev.preventDefault();
      const unit = ev.deltaMode === 2 ? rv.scrollDOM.clientHeight : ev.deltaMode === 1 ? rv.defaultLineHeight : 1;
      applyDistance(path, distanceRef.current + ev.deltaY * unit);
    };

    body.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      body.removeEventListener('wheel', handleWheel);
    };
  }, [applyDistance, embeddedInFlow, isUnifiedMode]);

  // 8a. 连续流嵌入态：监听外层容器滚动，实时按 knots 中线同步双栏纵向位移并同帧直绘 SVG 连接带
  useIsomorphicLayoutEffect(() => {
    if (!embeddedInFlow || isUnifiedMode) return;
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;

    const scrollParent = findVerticalScrollParent(bodyEl);
    embeddedScrollParentRef.current = scrollParent;
    if (!scrollParent) return;

    const onOuterScroll = () => {
      if (syncingGeometryRef.current) return;
      if (!syncEmbeddedTransforms()) return;
      syncRibbonAndScrollbarsNow();
    };

    const unsubscribe = subscribeFlow(scrollParent, onOuterScroll);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onOuterScroll);
    observer?.observe(scrollParent);
    if (leftMountRef.current) observer?.observe(leftMountRef.current);
    if (rightMountRef.current) observer?.observe(rightMountRef.current);
    onOuterScroll();

    return () => {
      observer?.disconnect();
      unsubscribe();
      embeddedScrollParentRef.current = null;
      embeddedOffsetsRef.current = [0, 0];
      if (leftMountRef.current) leftMountRef.current.style.transform = '';
      if (rightMountRef.current) rightMountRef.current.style.transform = '';
    };
  }, [
    embeddedInFlow,
    isUnifiedMode,
    syncRibbonAndScrollbarsNow,
    syncEmbeddedTransforms,
  ]);

  // 8b. 远左侧自定义滚动条拖拽与轨道点击跳转
  const handleLeftScrollbarThumbMouseDown = React.useCallback(
    (ev: React.MouseEvent<HTMLDivElement>) => {
      if (ev.button !== 0) return;
      const lv = leftViewRef.current;
      const track = leftScrollTrackRef.current;
      const thumb = leftScrollThumbRef.current;
      if (!lv || !track || !thumb) return;
      const rv = rightViewRef.current;
      if (!rv) return;
      const path = dualPath(lv, rv, modelRef.current);
      const maxScroll = path.length;
      if (maxScroll <= 1) return;

      ev.preventDefault();
      ev.stopPropagation();
      const startY = ev.clientY;
      const startScrollTop = distanceRef.current;
      const trackH = track.clientHeight || lv.scrollDOM.clientHeight;
      const thumbH = thumb.getBoundingClientRect().height || 24;
      const maxThumbTop = Math.max(1, trackH - thumbH);

      const onMove = (moveEv: MouseEvent) => {
        const deltaRatio = (moveEv.clientY - startY) / maxThumbTop;
        applyDistance(path, startScrollTop + deltaRatio * maxScroll);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [applyDistance],
  );

  const handleLeftScrollbarTrackMouseDown = React.useCallback(
    (ev: React.MouseEvent<HTMLDivElement>) => {
      if (ev.button !== 0 || ev.target === leftScrollThumbRef.current) return;
      const lv = leftViewRef.current;
      const track = leftScrollTrackRef.current;
      const thumb = leftScrollThumbRef.current;
      if (!lv || !track || !thumb) return;
      const rv = rightViewRef.current;
      if (!rv) return;
      const path = dualPath(lv, rv, modelRef.current);
      const maxScroll = path.length;
      if (maxScroll <= 1) return;

      ev.preventDefault();
      const rect = track.getBoundingClientRect();
      const thumbH = thumb.getBoundingClientRect().height || 24;
      const maxThumbTop = Math.max(1, rect.height - thumbH);
      const targetRatio = Math.max(0, Math.min(1, (ev.clientY - rect.top - thumbH * 0.5) / maxThumbTop));
      applyDistance(path, targetRatio * maxScroll);
    },
    [applyDistance],
  );

  // 9. 左右分栏 0ms 拖拽调节（[0.25, 0.75]）：拖拽期间直写 DOM flex 零 React 重渲染，由同帧 ResizeObserver 冲刷 CM6 并直绘连接带，松手后一次落盘
  const handleResizeStart = React.useCallback((startX: number) => {
    const body = bodyRef.current;
    if (!body) return;
    const bodyWidth = body.getBoundingClientRect().width - RIBBON_WIDTH_PX;
    if (bodyWidth <= 100) return;
    splitterDragCleanupRef.current?.();
    const initialShare = splitShareRef.current;
    document.body.classList.add('resizing-col');

    const applyShareDom = (nextShare: number) => {
      splitShareRef.current = nextShare;
      const leftFlex = `${nextShare} 1 0%`;
      const rightFlex = `${1 - nextShare} 1 0%`;
      if (leftPaneRef.current) leftPaneRef.current.style.flex = leftFlex;
      if (rightPaneRef.current) rightPaneRef.current.style.flex = rightFlex;
      if (leftHeaderSideRef.current) leftHeaderSideRef.current.style.flex = leftFlex;
      if (rightHeaderSideRef.current) rightHeaderSideRef.current.style.flex = rightFlex;
    };

    const onMove = (ev: MouseEvent) => {
      const nextShare = Math.max(
        0.25,
        Math.min(0.75, initialShare + (ev.clientX - startX) / bodyWidth),
      );
      applyShareDom(nextShare);
      if (typeof ResizeObserver === 'undefined') {
        syncGeometrySameFrame(true);
      }
    };
    const cleanup = () => {
      document.body.classList.remove('resizing-col');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      splitterDragCleanupRef.current = null;
      setSplitShare(splitShareRef.current);
    };
    splitterDragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  }, [syncGeometrySameFrame]);

  // 10. Hunk 搬运（`»` 左 → 右还原/采用，`«` 右 → 左采用）
  const handleApplyRight = React.useCallback((hunkIndex: number) => {
    if (editableSideRef.current !== 'right' && editableSideRef.current !== 'both') return;
    const rv = rightViewRef.current;
    const curModel = modelRef.current;
    const hunk = curModel.hunks[hunkIndex];
    if (!rv || !hunk) return;

    const change = computeHunkLinePatch(
      rv.state.doc,
      hunk.new,
      curModel.oldLines.slice(hunk.old.start, hunk.old.end),
      curModel.newLines.length === 0,
    );
    if (!change) return;

    setFadingHunkIdx(hunkIndex);
    window.setTimeout(() => setFadingHunkIdx(null), 200);

    // 钉住还原后的目标行区间防止被立即折叠
    const insertedCount = hunk.old.end - hunk.old.start;
    setPinnedRightRanges((prev) => [
      ...prev,
      { start: hunk.new.start, end: hunk.new.start + Math.max(1, insertedCount) },
    ]);

    rv.dispatch({
      changes: change,
      userEvent: 'input.diff.applyRight',
    });
  }, []);

  const handleApplyLeft = React.useCallback((hunkIndex: number) => {
    if (editableSideRef.current !== 'both') return;
    const lv = leftViewRef.current;
    const curModel = modelRef.current;
    const hunk = curModel.hunks[hunkIndex];
    if (!lv || !hunk) return;

    const change = computeHunkLinePatch(
      lv.state.doc,
      hunk.old,
      curModel.newLines.slice(hunk.new.start, hunk.new.end),
      curModel.oldLines.length === 0,
    );
    if (!change) return;

    setFadingHunkIdx(hunkIndex);
    window.setTimeout(() => setFadingHunkIdx(null), 200);
    lv.dispatch({
      changes: change,
      userEvent: 'input.diff.applyLeft',
    });
  }, []);

  // 11. 暴露命令式句柄（兼容统一 FloatingFindBar + revealLine + navigateHunk）
  React.useImperativeHandle(
    forwardedRef,
    () => ({
      getDocText: () => {
        if (effectiveLayoutRef.current === 'unified') {
          return unifiedViewRef.current?.state.doc.toString() ?? '';
        }
        const leftText = leftViewRef.current?.state.doc.toString() ?? '';
        const rightText = rightViewRef.current?.state.doc.toString() ?? '';
        return `${leftText}${PANE_FIND_SEPARATOR}${rightText}`;
      },
      getSelectionRange: () => {
        if (effectiveLayoutRef.current === 'unified') {
          const sel = unifiedViewRef.current?.state.selection.main;
          return sel && !sel.empty ? { from: sel.from, to: sel.to } : null;
        }
        const lv = leftViewRef.current;
        const rv = rightViewRef.current;
        if (rv && rv.hasFocus && !rv.state.selection.main.empty) {
          const offset = (lv?.state.doc.length ?? 0) + 1;
          return {
            from: rv.state.selection.main.from + offset,
            to: rv.state.selection.main.to + offset,
          };
        }
        if (lv && !lv.state.selection.main.empty) {
          return { from: lv.state.selection.main.from, to: lv.state.selection.main.to };
        }
        return null;
      },
      getSelectedInlineText: () => {
        const active =
          effectiveLayoutRef.current === 'unified'
            ? unifiedViewRef.current
            : rightViewRef.current?.hasFocus
              ? rightViewRef.current
              : leftViewRef.current;
        if (!active) return '';
        const sel = active.state.selection.main;
        if (sel.empty || sel.to - sel.from > 200) return '';
        const text = active.state.doc.sliceString(sel.from, sel.to);
        return text.includes('\n') ? '' : text;
      },
      getCaretOffset: () => {
        if (effectiveLayoutRef.current === 'unified') {
          return unifiedViewRef.current?.state.selection.main.head ?? 0;
        }
        const lv = leftViewRef.current;
        const rv = rightViewRef.current;
        if (rv && rv.hasFocus) {
          return (lv?.state.doc.length ?? 0) + 1 + rv.state.selection.main.head;
        }
        return lv?.state.selection.main.head ?? 0;
      },
      setHighlights: (matches: readonly FindRange[], currentIndex: number, scope = null) => {
        if (effectiveLayoutRef.current === 'unified') {
          unifiedViewRef.current?.dispatch({
            effects: setVerdorFindHighlightEffect.of({ matches, currentIndex, scope }),
          });
          return;
        }
        const lv = leftViewRef.current;
        const rv = rightViewRef.current;
        if (!lv || !rv) return;
        const leftLen = lv.state.doc.length;
        const sepOffset = leftLen + 1;

        const leftMatches: FindRange[] = [];
        const rightMatches: FindRange[] = [];
        let leftCurrent = -1;
        let rightCurrent = -1;

        for (let i = 0; i < matches.length; i += 1) {
          const m = matches[i]!;
          if (m.to <= leftLen) {
            if (i === currentIndex) leftCurrent = leftMatches.length;
            leftMatches.push(m);
          } else if (m.from >= sepOffset) {
            if (i === currentIndex) rightCurrent = rightMatches.length;
            rightMatches.push({ from: m.from - sepOffset, to: m.to - sepOffset });
          }
        }

        const leftScope = scope && scope.to <= leftLen ? scope : null;
        const rightScope =
          scope && scope.from >= sepOffset
            ? { from: scope.from - sepOffset, to: scope.to - sepOffset }
            : null;

        lv.dispatch({
          effects: setVerdorFindHighlightEffect.of({
            matches: leftMatches,
            currentIndex: leftCurrent,
            scope: leftScope,
          }),
        });
        rv.dispatch({
          effects: setVerdorFindHighlightEffect.of({
            matches: rightMatches,
            currentIndex: rightCurrent,
            scope: rightScope,
          }),
        });
      },
      scrollToMatch: (match: FindRange) => {
        if (effectiveLayoutRef.current === 'unified') {
          const uv = unifiedViewRef.current;
          if (!uv) return;
          const pos = Math.max(0, Math.min(match.from, uv.state.doc.length));
          uv.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
          return;
        }
        const lv = leftViewRef.current;
        const rv = rightViewRef.current;
        if (!lv || !rv) return;
        const leftLen = lv.state.doc.length;
        const sepOffset = leftLen + 1;
        const isRight = match.from >= sepOffset;
        const targetView = isRight ? rv : lv;
        const localFrom = Math.max(
          0,
          Math.min(isRight ? match.from - sepOffset : match.from, targetView.state.doc.length),
        );
        const srcLine0 = targetView.state.doc.lineAt(localFrom).number - 1;
        const sideIdx: 0 | 1 = isRight ? 1 : 0;
        const curModel = modelRef.current;
        const foldedGap = findFoldGapContainingSourceLine(curModel.rows[sideIdx], srcLine0);
        if (foldedGap !== null) {
          handleExpandFold(foldedGap);
        }
        window.requestAnimationFrame(() => {
          targetView.dispatch({ effects: EditorView.scrollIntoView(localFrom, { y: 'center' }) });
          scheduleRibbonRedraw();
        });
      },
      replaceRange: (range: FindRange, replacement: string) => {
        if (effectiveLayoutRef.current === 'unified') return false;
        const lv = leftViewRef.current;
        const rv = rightViewRef.current;
        if (!lv || !rv) return false;
        const leftLen = lv.state.doc.length;
        const sepOffset = leftLen + 1;
        if (range.from >= sepOffset) {
          if (editableSideRef.current !== 'right' && editableSideRef.current !== 'both') return false;
          const from = range.from - sepOffset;
          const to = range.to - sepOffset;
          if (from < 0 || to > rv.state.doc.length || from > to) return false;
          rv.dispatch({
            changes: { from, to, insert: replacement },
            selection: { anchor: from + replacement.length },
            userEvent: 'input.replace',
          });
          return true;
        }
        if (range.to <= leftLen && editableSideRef.current === 'both') {
          lv.dispatch({
            changes: { from: range.from, to: range.to, insert: replacement },
            selection: { anchor: range.from + replacement.length },
            userEvent: 'input.replace',
          });
          return true;
        }
        return false;
      },
      replaceAll: (changes: readonly ReplaceChange[]) => {
        if (effectiveLayoutRef.current === 'unified' || changes.length === 0) return false;
        const lv = leftViewRef.current;
        const rv = rightViewRef.current;
        if (!lv || !rv) return false;
        const leftLen = lv.state.doc.length;
        const sepOffset = leftLen + 1;

        const leftChanges: Array<{ from: number; to: number; insert: string }> = [];
        const rightChanges: Array<{ from: number; to: number; insert: string }> = [];
        for (const ch of changes) {
          if (ch.from >= sepOffset) {
            rightChanges.push({
              from: ch.from - sepOffset,
              to: ch.to - sepOffset,
              insert: ch.insert,
            });
          } else if (ch.to <= leftLen) {
            leftChanges.push({ from: ch.from, to: ch.to, insert: ch.insert });
          }
        }

        let applied = false;
        if (
          rightChanges.length > 0 &&
          (editableSideRef.current === 'right' || editableSideRef.current === 'both')
        ) {
          rv.dispatch({ changes: rightChanges, userEvent: 'input.replace.all' });
          applied = true;
        }
        if (leftChanges.length > 0 && editableSideRef.current === 'both') {
          lv.dispatch({ changes: leftChanges, userEvent: 'input.replace.all' });
          applied = true;
        }
        return applied;
      },
      focus: () => {
        if (effectiveLayoutRef.current === 'unified') {
          unifiedViewRef.current?.focus();
        } else {
          (rightViewRef.current ?? leftViewRef.current)?.focus();
        }
      },
      revealLine: (line1: number, side: 'deletions' | 'additions') => {
        if (effectiveLayoutRef.current === 'unified') {
          const uv = unifiedViewRef.current;
          if (!uv) return;
          const clamped = Math.max(1, Math.min(line1, uv.state.doc.lines));
          uv.dispatch({
            effects: [
              EditorView.scrollIntoView(uv.state.doc.line(clamped).from, { y: 'center' }),
              setDiffRevealLineEffect.of(clamped),
            ],
          });
          window.setTimeout(() => {
            unifiedViewRef.current?.dispatch({ effects: setDiffRevealLineEffect.of(null) });
          }, 1800);
          return;
        }
        const sideIdx: 0 | 1 = side === 'deletions' ? 0 : 1;
        const targetView = sideIdx === 0 ? leftViewRef.current : rightViewRef.current;
        if (!targetView) return;
        const curModel = modelRef.current;
        const srcLine0 = Math.max(0, line1 - 1);
        const foldedGap = findFoldGapContainingSourceLine(curModel.rows[sideIdx], srcLine0);
        if (foldedGap !== null) {
          handleExpandFold(foldedGap);
        }

        window.requestAnimationFrame(() => {
          const freshModel = modelRef.current;
          const displayRow = sourceLineToDisplayRow(freshModel.rows[sideIdx], srcLine0);
          const lineH = targetView.defaultLineHeight || 21;
          const visRows = Math.max(1, targetView.scrollDOM.clientHeight / lineH);
          const targetTopRow = Math.max(0, displayRow - visRows * 0.45);
          const nextPos = posOfTop(
            freshModel.knots,
            sideIdx,
            freshModel.rows[sideIdx].length,
            targetTopRow,
            visRows,
            freshModel.totalScrollRows,
            effectiveLayoutRef.current,
            masterPosRef.current,
          );
          applyMasterPos(nextPos);
          targetView.dispatch({ effects: setDiffRevealLineEffect.of(line1) });
          window.setTimeout(() => {
            targetView.dispatch({ effects: setDiffRevealLineEffect.of(null) });
          }, 1800);
        });
      },
      navigateHunk: (direction: 'prev' | 'next') => {
        const curModel = modelRef.current;
        if (curModel.hunks.length === 0) return;
        const total = curModel.hunks.length;
        let nextIdx: number;
        if (activeHunkIdxRef.current < 0) {
          nextIdx = direction === 'next' ? 0 : total - 1;
        } else {
          nextIdx =
            direction === 'next'
              ? (activeHunkIdxRef.current + 1) % total
              : (activeHunkIdxRef.current - 1 + total) % total;
        }
        activeHunkIdxRef.current = nextIdx;

        if (effectiveLayoutRef.current === 'unified') {
          const uv = unifiedViewRef.current;
          const targetHunk = curModel.hunks[nextIdx];
          if (uv && targetHunk) {
            const lineNo = Math.max(1, Math.min(targetHunk.new.start + 1, uv.state.doc.lines));
            uv.dispatch({
              effects: EditorView.scrollIntoView(uv.state.doc.line(lineNo).from, { y: 'center' }),
            });
          }
          return;
        }

        const span = hunkScrollSpan(curModel, nextIdx);
        const rv = rightViewRef.current;
        const lineH = rv?.defaultLineHeight || 21;
        const visRows = rv ? Math.max(1, rv.scrollDOM.clientHeight / lineH) : 24;
        applyMasterPos(Math.max(0, span.startPos - visRows * 0.35));
      },
    }),
    [applyMasterPos, handleExpandFold, scheduleRibbonRedraw],
  );

  // 渲染 Portal 审阅批注卡片
  const annotationPortals = React.useMemo(() => {
    if (!renderAnnotation || annotationHosts.size === 0) return null;
    const portals: React.ReactPortal[] = [];
    for (const [key, hostEl] of annotationHosts) {
      const ann = annotationDescriptors.byKey.get(key);
      if (!ann) continue;
      portals.push(createPortal(renderAnnotation(ann), hostEl, key));
    }
    return portals;
  }, [annotationDescriptors.byKey, annotationHosts, renderAnnotation]);

  return (
    <div
      data-slot="ribbon-diff-editor"
      data-layout-mode={effectiveLayoutMode}
      className={cn(
        'verdor-ribbon-diff',
        embeddedInFlow && 'verdor-ribbon-diff--embedded',
        className,
      )}
    >
      {/* 可选双侧标题栏 */}
      {sideTitles && !isUnifiedMode ? (
        <div className="verdor-ribbon-diff-header" data-slot="ribbon-diff-header">
          {!embeddedInFlow && mirrorGutter ? <div className="w-[10px] flex-none" /> : null}
          <div
            ref={leftHeaderSideRef}
            className="verdor-ribbon-diff-header-side"
            style={{ flex: `${splitShare} 1 0%` }}
          >
            <span className="truncate font-medium text-foreground/85">{sideTitles[0]}</span>
          </div>
          <div className="verdor-ribbon-diff-header-spacer" />
          <div
            ref={rightHeaderSideRef}
            className="verdor-ribbon-diff-header-side"
            style={{ flex: `${1 - splitShare} 1 0%` }}
          >
            <span className="truncate font-medium text-foreground/85">{sideTitles[1]}</span>
          </div>
          {showOverviewRuler && !embeddedInFlow ? <div className="w-[12px] flex-none" /> : null}
        </div>
      ) : null}

      {/* 主体区域 */}
      <div ref={bodyRef} className="verdor-ribbon-diff-body">
        {isUnifiedMode ? (
          <div data-slot="ribbon-diff-unified-pane" className="verdor-ribbon-diff-pane flex-1">
            <div ref={unifiedMountRef} className="verdor-code-editor" />
          </div>
        ) : (
          <>
            {/* 远左侧同步滚动条（仅非嵌入镜像行号模式显示，保持镜像行号与中央连接带之间零阻隔） */}
            {!embeddedInFlow && mirrorGutter ? (
              <div
                ref={leftScrollTrackRef}
                data-slot="ribbon-left-scrollbar"
                data-scrollable="false"
                aria-hidden="true"
                onMouseDown={handleLeftScrollbarTrackMouseDown}
                className="verdor-ribbon-left-scrollbar"
              >
                <div
                  ref={leftScrollThumbRef}
                  data-slot="ribbon-left-scrollbar-thumb"
                  onMouseDown={handleLeftScrollbarThumbMouseDown}
                  className="verdor-ribbon-left-scrollbar-thumb"
                />
              </div>
            ) : null}

            {/* 左侧旧版本窗格 */}
            <div
              ref={leftPaneRef}
              data-slot="ribbon-diff-left-pane"
              style={{ flex: `${splitShare} 1 0%` }}
              className={cn(
                'verdor-ribbon-diff-pane',
                mirrorGutter && 'verdor-ribbon-diff-pane--mirror',
              )}
            >
              {missingSide === 'left' ? (
                <div className="verdor-ribbon-diff-missing-badge">
                  {t('diff.missingFileLabel')}
                </div>
              ) : null}
              <div ref={leftMountRef} className="verdor-code-editor" />
            </div>

            {/* 中央 SVG 三次贝塞尔连接带 */}
            <RibbonCanvas
              containerRef={ribbonElRef}
              width={RIBBON_WIDTH_PX}
              height={ribbonSnapshot.height}
              hunks={ribbonSnapshot.hunks}
              folds={ribbonSnapshot.folds}
              onApplyRight={
                editableSide === 'right' || editableSide === 'both' ? handleApplyRight : undefined
              }
              onApplyLeft={editableSide === 'both' ? handleApplyLeft : undefined}
              onResizeStart={handleResizeStart}
            />

            {/* 右侧新版本窗格 */}
            <div
              ref={rightPaneRef}
              data-slot="ribbon-diff-right-pane"
              style={{ flex: `${1 - splitShare} 1 0%` }}
              className="verdor-ribbon-diff-pane"
            >
              {missingSide === 'right' ? (
                <div className="verdor-ribbon-diff-missing-badge">
                  {t('diff.missingFileLabel')}
                </div>
              ) : null}
              <div ref={rightMountRef} className="verdor-code-editor" />
            </div>

            {/* 右侧全局概览标尺 */}
            {showOverviewRuler && !embeddedInFlow ? (
              <OverviewRuler
                model={model}
                scrollPos={overviewScrollPos}
                visibleRows={visibleRowsEst}
                onSeek={applyMasterPos}
              />
            ) : null}
          </>
        )}
      </div>

      {annotationPortals}
    </div>
  );
}

// ==============================
// 私有辅助：单栏投影、行像素换算与 Hunk 补丁构造
// ==============================

const setUnifiedDecorationsEffect = StateEffect.define<UnifiedViewProjection>();
const UNIFIED_LINE_ADD = Decoration.line({ class: 'verdor-diff-line-add' });
const UNIFIED_LINE_DEL = Decoration.line({ class: 'verdor-diff-line-del' });
const UNIFIED_WORD_ADD = Decoration.mark({ class: 'verdor-diff-word-add' });
const UNIFIED_WORD_DEL = Decoration.mark({ class: 'verdor-diff-word-del' });

function buildUnifiedDecorations(
  doc: EditorView['state']['doc'],
  proj: UnifiedViewProjection,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const total = Math.min(doc.lines, proj.lineKinds.length);
  for (const sep of proj.gapSeparators) {
    if (sep.hiddenCount <= 0 || total <= 0) continue;
    const lineNo = Math.max(1, Math.min(sep.beforeLineIndex + 1, doc.lines));
    ranges.push(
      Decoration.widget({
        widget: createStaticFoldBarWidget(sep.gap, sep.hiddenCount),
        block: true,
        side: -1,
      }).range(doc.line(lineNo).from),
    );
  }
  for (let i = 0; i < total; i += 1) {
    const kind = proj.lineKinds[i];
    const lineObj = doc.line(i + 1);
    if (kind === 'add' || kind === 'del') {
      ranges.push((kind === 'add' ? UNIFIED_LINE_ADD : UNIFIED_LINE_DEL).range(lineObj.from));
    }
    const marks = proj.wordMarks[i];
    if (!marks || marks.length === 0) continue;
    const lineLen = lineObj.to - lineObj.from;
    for (const m of marks) {
      const s = Math.max(0, Math.min(m.start, lineLen));
      const e = Math.max(s, Math.min(m.end, lineLen));
      if (s < e) {
        ranges.push((m.kind === 'add' ? UNIFIED_WORD_ADD : UNIFIED_WORD_DEL).range(lineObj.from + s, lineObj.from + e));
      }
    }
  }
  return Decoration.set(ranges, true);
}

const unifiedDecorationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let proj: UnifiedViewProjection | null = null;
    for (const eff of tr.effects) {
      if (eff.is(setUnifiedDecorationsEffect)) proj = eff.value;
    }
    if (!proj) return deco;
    return buildUnifiedDecorations(tr.state.doc, proj);
  },
  provide: diffLineExtensions,
});

function buildUnifiedViewProjection(model: DiffComputedModel): UnifiedViewProjection {
  const lines: string[] = [];
  const virtualOldNumbers: number[] = [];
  const virtualNewNumbers: number[] = [];
  const lineKinds: Array<'context' | 'add' | 'del'> = [];
  const lineSides: Array<'deletions' | 'additions'> = [];
  const gapSeparators: Array<{
    readonly beforeLineIndex: number;
    readonly gap: number;
    readonly hiddenCount: number;
  }> = [];
  const wordMarks: Array<
    readonly { readonly start: number; readonly end: number; readonly kind: 'add' | 'del'; readonly ws?: boolean }[]
  > = [];

  // 收集纯补丁投影中不可展开的 Hunk 省略间隔，按目标行游标回填分隔条
  const foldBeforeOld = new Map<number, { readonly gap: number; readonly hiddenCount: number }>();
  const foldBeforeNew = new Map<number, { readonly gap: number; readonly hiddenCount: number }>();
  if (model.isPatchProjected) {
    const collectFolds = (
      rows: readonly DiffDisplayRow[],
      target: Map<number, { readonly gap: number; readonly hiddenCount: number }>,
    ) => {
      for (let idx = 0; idx < rows.length; idx += 1) {
        const row = rows[idx]!;
        if (row.kind !== 'fold' || !row.unexpandable) continue;
        const hiddenCount = Math.max(0, row.lines.end - row.lines.start);
        if (hiddenCount <= 0) continue;
        for (let next = idx + 1; next < rows.length; next += 1) {
          const nextRow = rows[next]!;
          if (nextRow.kind === 'line') {
            target.set(nextRow.line, { gap: row.gap, hiddenCount });
            break;
          }
        }
      }
    };
    collectFolds(model.rows[0], foldBeforeOld);
    collectFolds(model.rows[1], foldBeforeNew);
  }
  const emittedGaps = new Set<number>();
  const maybeEmitGap = (oldIdx: number, newIdx: number) => {
    const hit = foldBeforeNew.get(newIdx) ?? foldBeforeOld.get(oldIdx);
    if (!hit || emittedGaps.has(hit.gap)) return;
    emittedGaps.add(hit.gap);
    gapSeparators.push({
      beforeLineIndex: lines.length,
      gap: hit.gap,
      hiddenCount: hit.hiddenCount,
    });
  };

  let oldCursor = 0;
  let newCursor = 0;
  for (let h = 0; h < model.hunks.length; h += 1) {
    const hunk = model.hunks[h]!;
    while (oldCursor < hunk.old.start && newCursor < hunk.new.start) {
      maybeEmitGap(oldCursor, newCursor);
      lines.push(model.newLines[newCursor] ?? model.oldLines[oldCursor] ?? '');
      virtualOldNumbers.push(model.virtualLineNumbers?.[0][oldCursor] ?? oldCursor + 1);
      virtualNewNumbers.push(model.virtualLineNumbers?.[1][newCursor] ?? newCursor + 1);
      lineKinds.push('context');
      lineSides.push('additions');
      wordMarks.push([]);
      oldCursor += 1;
      newCursor += 1;
    }

    const inlineMarks = model.inline[h];
    for (let i = hunk.old.start; i < hunk.old.end; i += 1) {
      maybeEmitGap(i, newCursor);
      lines.push(model.oldLines[i] ?? '');
      virtualOldNumbers.push(model.virtualLineNumbers?.[0][i] ?? i + 1);
      virtualNewNumbers.push(model.virtualLineNumbers?.[0][i] ?? i + 1);
      lineKinds.push('del');
      lineSides.push('deletions');
      const spans = inlineMarks?.old[i - hunk.old.start] ?? [];
      wordMarks.push(spans.map((s) => ({ start: s.start, end: s.end, kind: 'del', ws: s.whitespaceOnly })));
    }
    for (let j = hunk.new.start; j < hunk.new.end; j += 1) {
      maybeEmitGap(oldCursor, j);
      lines.push(model.newLines[j] ?? '');
      virtualOldNumbers.push(model.virtualLineNumbers?.[1][j] ?? j + 1);
      virtualNewNumbers.push(model.virtualLineNumbers?.[1][j] ?? j + 1);
      lineKinds.push('add');
      lineSides.push('additions');
      const spans = inlineMarks?.new[j - hunk.new.start] ?? [];
      wordMarks.push(spans.map((s) => ({ start: s.start, end: s.end, kind: 'add', ws: s.whitespaceOnly })));
    }
    oldCursor = hunk.old.end;
    newCursor = hunk.new.end;
  }

  while (newCursor < model.newLines.length) {
    maybeEmitGap(oldCursor, newCursor);
    lines.push(model.newLines[newCursor] ?? '');
    virtualOldNumbers.push(model.virtualLineNumbers?.[0][oldCursor] ?? oldCursor + 1);
    virtualNewNumbers.push(model.virtualLineNumbers?.[1][newCursor] ?? newCursor + 1);
    lineKinds.push('context');
    lineSides.push('additions');
    wordMarks.push([]);
    oldCursor += 1;
    newCursor += 1;
  }

  return {
    docText: lines.join('\n'),
    virtualOldNumbers,
    virtualNewNumbers,
    lineKinds,
    lineSides,
    gapSeparators,
    wordMarks,
  };
}

function findVerticalScrollParent(el: HTMLElement | null): HTMLElement | null {
  if (typeof window === 'undefined') return null;
  let cur = el?.parentElement ?? null;
  while (cur) {
    const overflowY = window.getComputedStyle(cur).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function dualPath(
  lv: EditorView, rv: EditorView, model: DiffComputedModel,
  height = rv.scrollDOM.clientHeight,
  maxima = [lv, rv].map(v => v.scrollDOM.scrollHeight - v.scrollDOM.clientHeight),
) {
  return pixelPath(maxima, model.knots.map(k => [
    rowPixelTop(lv, model.rows[0], k.left) - height / 2,
    rowPixelTop(rv, model.rows[1], k.right) - height / 2,
  ]));
}

function rowPixelTop(view: EditorView, rows: readonly DiffDisplayRow[], rowIdx: number): number {
  const doc = view.state.doc;
  if (rows.length === 0 || doc.lines === 0) return 0;
  if (rowIdx <= 0) return 0;
  if (rowIdx >= rows.length) {
    const lastBlock = view.lineBlockAt(doc.line(doc.lines).from);
    return lastBlock.top + lastBlock.height;
  }
  const row = rows[rowIdx]!;
  const srcLine0 = row.kind === 'line' ? row.line : row.lines.start;
  const lineNo = Math.max(1, Math.min(srcLine0 + 1, doc.lines));
  return view.lineBlockAt(doc.line(lineNo).from).top;
}

function displayRowToPixelTop(
  view: EditorView,
  rows: readonly DiffDisplayRow[],
  displayRow: number,
): number {
  if (rows.length === 0) return 0;
  const clamped = Math.max(0, Math.min(displayRow, rows.length));
  const lo = Math.floor(clamped);
  const frac = clamped - lo;
  const y0 = rowPixelTop(view, rows, lo);
  if (frac <= 1e-4 || lo >= rows.length) return y0;
  const y1 = rowPixelTop(view, rows, lo + 1);
  return y0 + (y1 - y0) * frac;
}

function computeHunkLinePatch(
  doc: EditorView['state']['doc'],
  targetRange: LineRange,
  replacementLines: readonly string[],
  isTargetDocEmpty: boolean,
): { readonly from: number; readonly to: number; readonly insert: string } | null {
  const insertedText = replacementLines.join('\n');
  const targetLen = targetRange.end - targetRange.start;

  if (isTargetDocEmpty) {
    return { from: 0, to: doc.length, insert: insertedText };
  }

  if (targetLen === 0) {
    // 插入到目标空位
    if (replacementLines.length === 0) return null;
    if (targetRange.start <= 0) {
      return { from: 0, to: 0, insert: `${insertedText}\n` };
    }
    if (targetRange.start < doc.lines) {
      const pos = doc.line(targetRange.start + 1).from;
      return { from: pos, to: pos, insert: `${insertedText}\n` };
    }
    const endPos = doc.line(doc.lines).to;
    return { from: endPos, to: endPos, insert: `\n${insertedText}` };
  }

  // 替换或删除既有行
  const startNo = Math.max(1, Math.min(targetRange.start + 1, doc.lines));
  const endNo = Math.max(startNo, Math.min(targetRange.end, doc.lines));

  if (replacementLines.length === 0) {
    if (endNo < doc.lines) {
      return {
        from: doc.line(startNo).from,
        to: doc.line(endNo + 1).from,
        insert: '',
      };
    }
    if (startNo > 1) {
      return {
        from: doc.line(startNo - 1).to,
        to: doc.line(endNo).to,
        insert: '',
      };
    }
    return { from: 0, to: doc.length, insert: '' };
  }

  return {
    from: doc.line(startNo).from,
    to: doc.line(endNo).to,
    insert: insertedText,
  };
}

function isSameRibbonSnapshot(
  prev: RibbonRenderSnapshot,
  height: number,
  hunks: readonly RibbonHunkGeometry[],
  folds: readonly RibbonFoldGeometry[],
): boolean {
  if (prev.height !== height || prev.hunks.length !== hunks.length || prev.folds.length !== folds.length) {
    return false;
  }
  const eps = 0.35;
  for (let i = 0; i < hunks.length; i += 1) {
    const a = prev.hunks[i]!;
    const b = hunks[i]!;
    if (
      a.key !== b.key ||
      a.variant !== b.variant ||
      a.fading !== b.fading ||
      a.canApplyRight !== b.canApplyRight ||
      a.canApplyLeft !== b.canApplyLeft ||
      Math.abs(a.leftTop - b.leftTop) > eps ||
      Math.abs(a.leftBottom - b.leftBottom) > eps ||
      Math.abs(a.rightTop - b.rightTop) > eps ||
      Math.abs(a.rightBottom - b.rightBottom) > eps
    ) {
      return false;
    }
  }
  for (let i = 0; i < folds.length; i += 1) {
    const a = prev.folds[i]!;
    const b = folds[i]!;
    if (
      a.key !== b.key ||
      Math.abs(a.leftTop - b.leftTop) > eps ||
      Math.abs(a.rightTop - b.rightTop) > eps
    ) {
      return false;
    }
  }
  return true;
}

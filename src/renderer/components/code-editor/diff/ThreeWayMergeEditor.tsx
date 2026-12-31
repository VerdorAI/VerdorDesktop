/**
 * `[Renderer]` JetBrains 风格三栏合并冲突解决器（`Ours | Result | Theirs`，对应 `design/0103`）。
 *
 * @remarks
 * - 左栏 `Ours`（只读 · 镜像行号 `gutter({ side: 'after' })` · 黛蓝 `--diff-ours-*`）
 *   × 中栏 `Result`（实时可编辑 CM6 · 冲突槽位偏移实时追踪）
 *   × 右栏 `Theirs`（只读 · 固定绿 `--diff-add-*`）；
 * - 两条独立中央 SVG 三次贝塞尔连接带分别连接 `Ours → Result` 与 `Result ← Theirs`，
 *   支持逐块采纳当前（`»`）、采纳传入（`«`）、保留双方、忽略冲突与一键全采；
 * - 全部冲突归零后可点击「保存并标记已解决」落盘并联动 `StageWorkspaceFiles` 清除 Git 未合并索引。
 */

import * as React from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
} from '@codemirror/view';
import { Check, ChevronDown, ChevronUp, GitMerge, X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import '../renderers/base.css';
import './diff.css';
import { verdorSyntaxHighlighting } from '../extensions/highlighter';
import { createVerdorSearchExtension } from '../extensions/searchPanel';
import { getCachedLanguageBundle, loadLanguageBundle } from '../languages/loadLanguage';
import { resolveLanguageProfile } from '../languages/registry';
import {
  buildInitialTrackedSlots,
  buildSlotReplacementChange,
  conflictSlotsField,
  countRemainingConflicts,
  createMergeSideDecorationsExtension,
  createResultConflictSlotsExtension,
  initConflictSlotsEffect,
  markConflictSlotResolvedEffect,
  setMergeSideSlotsEffect,
  trackedSlotToLineRange,
  type TrackedConflictSlot,
} from './cm6/conflictSlots';
import {
  measureSourceRangePixels,
  resolveViewDocumentOffset,
} from './cm6/diffDecorations';
import { createDiffLineNumberGutter } from './cm6/mirrorGutter';
import { pixelPath } from './engine/pixelPath';
import { computeThreeWayMerge } from './engine/threeWayMerge';
import {
  RibbonCanvas,
  syncRibbonCanvasDomDirect,
  type RibbonHunkGeometry,
} from './RibbonCanvas';
import type { Merge3Model, MergeSlotResolution, ThreeWayMergeEditorProps } from './types';

// ==============================
// 导出三栏合并冲突解决器组件
// ==============================

const MERGE_RIBBON_WIDTH = 40;
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function flushMergeViewMeasureNow(view: EditorView | null): void {
  if (!view) return;
  try {
    view.requestMeasure();
    view.lineBlockAtHeight(0);
  } catch {
    // 视图处于内部事务期间保留 requestMeasure 合批
  }
}

/**
 * `[Renderer]` JetBrains 风格三栏合并冲突解决器组件（`Ours | Result | Theirs`）。
 */
export function ThreeWayMergeEditor({
  filePath,
  baseContent,
  oursContent,
  theirsContent,
  baseMissing = false,
  oursMissing = false,
  theirsMissing = false,
  sideTitles,
  wrapLines = false,
  onResultChange,
  onApplyResolved,
  onClose,
  className,
}: ThreeWayMergeEditorProps) {
  const { t } = useAppTranslation('common');

  const model = React.useMemo<Merge3Model>(
    () =>
      computeThreeWayMerge(baseContent, oursContent, theirsContent, {
        baseMissing,
        oursMissing,
        theirsMissing,
      }),
    [baseContent, baseMissing, oursContent, oursMissing, theirsContent, theirsMissing],
  );

  const oursDoc = React.useMemo(() => model.oursLines.join('\n'), [model.oursLines]);
  const theirsDoc = React.useMemo(() => model.theirsLines.join('\n'), [model.theirsLines]);
  const initialResultDoc = React.useMemo(() => model.resultLines.join('\n'), [model.resultLines]);

  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const oursMountRef = React.useRef<HTMLDivElement | null>(null);
  const resultMountRef = React.useRef<HTMLDivElement | null>(null);
  const theirsMountRef = React.useRef<HTMLDivElement | null>(null);
  const leftRibbonElRef = React.useRef<HTMLDivElement | null>(null);
  const rightRibbonElRef = React.useRef<HTMLDivElement | null>(null);
  const oursScrollTrackRef = React.useRef<HTMLDivElement | null>(null);
  const oursScrollThumbRef = React.useRef<HTMLDivElement | null>(null);

  const oursViewRef = React.useRef<EditorView | null>(null);
  const resultViewRef = React.useRef<EditorView | null>(null);
  const theirsViewRef = React.useRef<EditorView | null>(null);

  const masterPosRef = React.useRef(0);
  const activeConflictCursorRef = React.useRef(-1);
  const ribbonRafRef = React.useRef<number | null>(null);
  const syncingMergeGeometryRef = React.useRef(false);
  const appliedMergeLanguageIdRef = React.useRef<string | null>(null);

  const modelRef = React.useRef(model);
  modelRef.current = model;
  const callbacksRef = React.useRef({ onResultChange, onApplyResolved, t });
  callbacksRef.current = { onResultChange, onApplyResolved, t };

  const [remainingConflicts, setRemainingConflicts] = React.useState(model.conflictCount);
  const [saving, setSaving] = React.useState(false);
  const [leftRibbon, setLeftRibbon] = React.useState<{
    readonly height: number;
    readonly hunks: readonly RibbonHunkGeometry[];
  }>({ height: 240, hunks: [] });
  const [rightRibbon, setRightRibbon] = React.useState<{
    readonly height: number;
    readonly hunks: readonly RibbonHunkGeometry[];
  }>({ height: 240, hunks: [] });

  const langCompsRef = React.useRef<{
    ours: Compartment;
    result: Compartment;
    theirs: Compartment;
    wrapOurs: Compartment;
    wrapResult: Compartment;
    wrapTheirs: Compartment;
  } | null>(null);
  if (!langCompsRef.current) {
    langCompsRef.current = {
      ours: new Compartment(),
      result: new Compartment(),
      theirs: new Compartment(),
      wrapOurs: new Compartment(),
      wrapResult: new Compartment(),
      wrapTheirs: new Compartment(),
    };
  }

  const firstLineSample = React.useMemo(() => {
    const text = initialResultDoc || oursDoc || theirsDoc;
    const nl = text.indexOf('\n');
    return nl >= 0 ? text.slice(0, nl) : text.slice(0, 160);
  }, [initialResultDoc, oursDoc, theirsDoc]);

  const langProfile = React.useMemo(
    () => resolveLanguageProfile(filePath, firstLineSample),
    [filePath, firstLineSample],
  );

  // 刷新左右只读侧已解决状态装饰
  const syncSideSlotDecorations = React.useCallback((tracked: readonly TrackedConflictSlot[]) => {
    const resolvedIds = new Set<number>();
    for (const s of tracked) {
      if (s.resolved) resolvedIds.add(s.id);
    }
    const curModel = modelRef.current;
    oursViewRef.current?.dispatch({
      effects: setMergeSideSlotsEffect.of({
        side: 'ours',
        slots: curModel.slots,
        resolvedIds,
      }),
    });
    theirsViewRef.current?.dispatch({
      effects: setMergeSideSlotsEffect.of({
        side: 'theirs',
        slots: curModel.slots,
        resolvedIds,
      }),
    });
  }, []);

  // 同步更新 Ours 远左侧自定义滚动条滑块
  const syncOursScrollbarDom = React.useCallback(() => {
    const track = oursScrollTrackRef.current;
    const thumb = oursScrollThumbRef.current;
    const ov = oursViewRef.current;
    if (!track || !thumb || !ov) return;
    const { clientHeight } = ov.scrollDOM;
    const rv = resultViewRef.current;
    const tv = theirsViewRef.current;
    if (!rv || !tv) return;
    const path = mergePath(ov, rv, tv);
    const maxScroll = path.length;
    const scrollHeight = maxScroll + clientHeight;
    const scrollTop = masterPosRef.current;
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

  // 即时测量两条 SVG 连接带真实像素坐标（供滚动同帧直绘与 React 快照复用）
  const measureRibbonsSnapshot = React.useCallback(() => {
    const ov = oursViewRef.current;
    const rv = resultViewRef.current;
    const tv = theirsViewRef.current;
    const lEl = leftRibbonElRef.current;
    const rEl = rightRibbonElRef.current;
    if (!ov || !rv || !tv || !lEl || !rEl) return null;

    const curModel = modelRef.current;
    const tracked = rv.state.field(conflictSlotsField, false) ?? [];
    const lRect = lEl.getBoundingClientRect();
    const rRect = rEl.getBoundingClientRect();
    const oursLeftOffset = resolveViewDocumentOffset(ov, lRect.top);
    const resLeftOffset = resolveViewDocumentOffset(rv, lRect.top);
    const resRightOffset = resolveViewDocumentOffset(rv, rRect.top);
    const theirsRightOffset = resolveViewDocumentOffset(tv, rRect.top);
    const tFn = callbacksRef.current.t;

    const lHunks: RibbonHunkGeometry[] = [];
    const rHunks: RibbonHunkGeometry[] = [];

    for (const slot of tracked) {
      const resRange = trackedSlotToLineRange(rv.state.doc, slot);
      const isUnresolvedConflict = slot.kind === 'conflict' && !slot.resolved;

      const oursSpan = measureSourceRangePixels(
        ov,
        slot.ours.start,
        slot.ours.end,
        lRect.top,
        curModel.oursLines.length === 0,
        oursLeftOffset,
      );
      const resLeftSpan = measureSourceRangePixels(
        rv,
        resRange.start,
        resRange.end,
        lRect.top,
        rv.state.doc.length === 0,
        resLeftOffset,
      );
      const resRightSpan = measureSourceRangePixels(
        rv,
        resRange.start,
        resRange.end,
        rRect.top,
        rv.state.doc.length === 0,
        resRightOffset,
      );
      const theirsSpan = measureSourceRangePixels(
        tv,
        slot.theirs.start,
        slot.theirs.end,
        rRect.top,
        curModel.theirsLines.length === 0,
        theirsRightOffset,
      );

      if (slot.kind === 'auto-ours' || slot.kind === 'conflict') {
        lHunks.push({
          key: `ml-${slot.id}`,
          index: slot.id,
          variant: isUnresolvedConflict ? 'conflict' : 'ours',
          leftTop: oursSpan.top,
          leftBottom: oursSpan.bottom,
          leftMidY: oursSpan.firstLineMidY,
          rightTop: resLeftSpan.top,
          rightBottom: resLeftSpan.bottom,
          rightMidY: resLeftSpan.firstLineMidY,
          fading: slot.kind === 'conflict' && slot.resolved,
          canApplyRight: isUnresolvedConflict,
          applyRightTitle: tFn('diff.acceptCurrent'),
          canDismiss: isUnresolvedConflict,
          dismissTitle: tFn('diff.merge.ignoreConflict'),
        });
      }

      if (slot.kind === 'auto-theirs' || slot.kind === 'conflict') {
        rHunks.push({
          key: `mr-${slot.id}`,
          index: slot.id,
          variant: isUnresolvedConflict ? 'conflict' : 'added',
          leftTop: resRightSpan.top,
          leftBottom: resRightSpan.bottom,
          leftMidY: resRightSpan.firstLineMidY,
          rightTop: theirsSpan.top,
          rightBottom: theirsSpan.bottom,
          rightMidY: theirsSpan.firstLineMidY,
          fading: slot.kind === 'conflict' && slot.resolved,
          canApplyLeft: isUnresolvedConflict,
          applyLeftTitle: tFn('diff.acceptIncoming'),
        });
      }
    }

    return {
      left: { height: Math.max(1, Math.round(lRect.height)), hunks: lHunks },
      right: { height: Math.max(1, Math.round(rRect.height)), hunks: rHunks },
    };
  }, []);

  // 重新测量两条 SVG 连接带真实像素坐标（rAF 合帧）
  const scheduleRibbonsRedraw = React.useCallback(() => {
    if (ribbonRafRef.current !== null) return;
    ribbonRafRef.current = window.requestAnimationFrame(() => {
      ribbonRafRef.current = null;
      syncOursScrollbarDom();
      const measured = measureRibbonsSnapshot();
      if (!measured) return;
      syncRibbonCanvasDomDirect(leftRibbonElRef.current, MERGE_RIBBON_WIDTH, measured.left.height, measured.left.hunks, []);
      syncRibbonCanvasDomDirect(rightRibbonElRef.current, MERGE_RIBBON_WIDTH, measured.right.height, measured.right.hunks, []);
      setLeftRibbon(measured.left);
      setRightRibbon(measured.right);
    });
  }, [measureRibbonsSnapshot, syncOursScrollbarDom]);

  // 滚动/滚轮同帧同步直绘两条 SVG 连接带与 Ours 左滚动条
  const syncRibbonsNow = React.useCallback(() => {
    syncOursScrollbarDom();
    const measured = measureRibbonsSnapshot();
    if (!measured) return;
    const left = syncRibbonCanvasDomDirect(leftRibbonElRef.current, MERGE_RIBBON_WIDTH, measured.left.height, measured.left.hunks, []);
    const right = syncRibbonCanvasDomDirect(rightRibbonElRef.current, MERGE_RIBBON_WIDTH, measured.right.height, measured.right.hunks, []);
    if (!left || !right) scheduleRibbonsRedraw();
  }, [measureRibbonsSnapshot, scheduleRibbonsRedraw, syncOursScrollbarDom]);

  React.useEffect(
    () => () => {
      if (ribbonRafRef.current !== null) window.cancelAnimationFrame(ribbonRafRef.current);
    },
    [],
  );

  const expected = React.useRef([0, 0, 0]);
  const applyDistance = React.useCallback((path: ReturnType<typeof pixelPath>, target: number, source?: number) => {
    const views = [oursViewRef.current, resultViewRef.current, theirsViewRef.current];
    masterPosRef.current = Math.max(0, Math.min(path.length, target));
    const tops = path.at(masterPosRef.current);
    views.forEach((view, side) => {
      if (view && side !== source) view.scrollDOM.scrollTop = tops[side]!;
    });
    expected.current = views.map(v => v?.scrollDOM.scrollTop ?? 0);
    syncRibbonsNow();
  }, [syncRibbonsNow]);

  // 解决单个冲突槽位（支持 ours / theirs / both / dismissed）
  const resolveConflictSlot = React.useCallback(
    (slotId: number, resolution: MergeSlotResolution) => {
      const rv = resultViewRef.current;
      if (!rv) return;
      const tracked = rv.state.field(conflictSlotsField, false) ?? [];
      const slot = tracked.find((s) => s.id === slotId);
      if (!slot || slot.resolved) return;

      const curModel = modelRef.current;
      let replacementLines: readonly string[];
      if (resolution === 'ours') {
        replacementLines = curModel.oursLines.slice(slot.ours.start, slot.ours.end);
      } else if (resolution === 'theirs') {
        replacementLines = curModel.theirsLines.slice(slot.theirs.start, slot.theirs.end);
      } else if (resolution === 'both') {
        replacementLines = [
          ...curModel.oursLines.slice(slot.ours.start, slot.ours.end),
          ...curModel.theirsLines.slice(slot.theirs.start, slot.theirs.end),
        ];
      } else {
        // dismissed: 清空冲突槽位占位
        replacementLines = [];
      }

      const change = buildSlotReplacementChange(rv.state.doc, slot, replacementLines);
      rv.dispatch({
        changes: { from: change.from, to: change.to, insert: change.insert },
        effects: markConflictSlotResolvedEffect.of({
          id: slotId,
          resolution,
          nextEmpty: change.nextEmpty,
        }),
        userEvent: `input.merge.${resolution}`,
      });
    },
    [],
  );

  // 批量解决全部剩余冲突
  const resolveAllConflicts = React.useCallback(
    (resolution: 'ours' | 'theirs') => {
      const rv = resultViewRef.current;
      if (!rv) return;
      const tracked = rv.state.field(conflictSlotsField, false) ?? [];
      // 逆序应用确保多槽位文档偏移不互相干扰
      const unresolved = tracked
        .filter((s) => s.kind === 'conflict' && !s.resolved)
        .sort((a, b) => b.from - a.from);
      for (const slot of unresolved) {
        resolveConflictSlot(slot.id, resolution);
      }
    },
    [resolveConflictSlot],
  );

  // 跳转至上一处 / 下一处未解决冲突
  const navigateConflict = React.useCallback(
    (direction: 'prev' | 'next') => {
      const rv = resultViewRef.current;
      if (!rv) return;
      const tracked = rv.state.field(conflictSlotsField, false) ?? [];
      const unresolved = tracked.filter((s) => s.kind === 'conflict' && !s.resolved);
      if (unresolved.length === 0) return;

      const cur = activeConflictCursorRef.current;
      const nextIdx =
        cur < 0
          ? direction === 'next'
            ? 0
            : unresolved.length - 1
          : direction === 'next'
            ? (cur + 1) % unresolved.length
            : (cur - 1 + unresolved.length) % unresolved.length;
      activeConflictCursorRef.current = nextIdx;

      const target = unresolved[nextIdx]!;
      rv.dispatch({
        selection: { anchor: Math.min(target.from, rv.state.doc.length) },
        effects: EditorView.scrollIntoView(Math.min(target.from, rv.state.doc.length), {
          y: 'center',
        }),
      });
    },
    [],
  );

  // 1. 挂载三栏 CodeMirror 6 实例
  useIsomorphicLayoutEffect(() => {
    const oursMount = oursMountRef.current;
    const resultMount = resultMountRef.current;
    const theirsMount = theirsMountRef.current;
    const comps = langCompsRef.current;
    if (!oursMount || !resultMount || !theirsMount || !comps) return;

    const cachedLang = getCachedLanguageBundle(langProfile);
    appliedMergeLanguageIdRef.current = cachedLang ? cachedLang.languageId : null;
    const initialLangExt = cachedLang?.support ?? [];

    const syncGeometryNow = (flushViews = false) => {
      if (syncingMergeGeometryRef.current) return;
      syncingMergeGeometryRef.current = true;
      try {
        if (flushViews) {
          flushMergeViewMeasureNow(oursViewRef.current);
          flushMergeViewMeasureNow(resultViewRef.current);
          flushMergeViewMeasureNow(theirsViewRef.current);
        }
        syncRibbonsNow();
      } finally {
        syncingMergeGeometryRef.current = false;
      }
    };

    const oursView = new EditorView({
      state: EditorState.create({
        doc: oursDoc,
        extensions: [
          createDiffLineNumberGutter({ side: 'after', diffSide: 'ours' }),
          createMergeSideDecorationsExtension(),
          createVerdorSearchExtension(),
          verdorSyntaxHighlighting,
          drawSelection(),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          comps.ours.of(initialLangExt),
          comps.wrapOurs.of(wrapLines ? EditorView.lineWrapping : []),
          EditorView.updateListener.of((u) => {
            if (u.geometryChanged) syncGeometryNow();
          }),
        ],
      }),
      parent: oursMount,
    });

    const resultState = EditorState.create({
      doc: initialResultDoc,
      extensions: [
        createDiffLineNumberGutter({ side: 'before', diffSide: 'result' }),
        createResultConflictSlotsExtension(),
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
                const rem = countRemainingConflicts(v.state);
                const text = v.state.doc.toString().replace(/\n/g, modelRef.current.resultEol);
                void callbacksRef.current.onApplyResolved?.(text, rem === 0);
                return true;
              },
            },
          ]),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        comps.result.of(initialLangExt),
        comps.wrapResult.of(wrapLines ? EditorView.lineWrapping : []),
        EditorView.updateListener.of((u) => {
          if (u.docChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(markConflictSlotResolvedEffect)))) {
            const rem = countRemainingConflicts(u.state);
            setRemainingConflicts(rem);
            const tracked = u.state.field(conflictSlotsField, false) ?? [];
            syncSideSlotDecorations(tracked);
            const restored = u.state.doc.toString().replace(/\n/g, modelRef.current.resultEol);
            callbacksRef.current.onResultChange?.(restored, rem);
          }
          if (u.geometryChanged || u.docChanged) {
            syncGeometryNow();
          }
        }),
      ],
    });
    const resultView = new EditorView({ state: resultState, parent: resultMount });

    const theirsView = new EditorView({
      state: EditorState.create({
        doc: theirsDoc,
        extensions: [
          createDiffLineNumberGutter({ side: 'before', diffSide: 'theirs' }),
          createMergeSideDecorationsExtension(),
          createVerdorSearchExtension(),
          verdorSyntaxHighlighting,
          drawSelection(),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          comps.theirs.of(initialLangExt),
          comps.wrapTheirs.of(wrapLines ? EditorView.lineWrapping : []),
          EditorView.updateListener.of((u) => {
            if (u.geometryChanged) syncGeometryNow();
          }),
        ],
      }),
      parent: theirsMount,
    });

    oursViewRef.current = oursView;
    resultViewRef.current = resultView;
    theirsViewRef.current = theirsView;

    // 初始化中栏冲突槽位与左右只读装饰
    const initialTracked = buildInitialTrackedSlots(resultView.state.doc, modelRef.current);
    resultView.dispatch({ effects: initConflictSlotsEffect.of(initialTracked) });
    syncSideSlotDecorations(initialTracked);
    setRemainingConflicts(countRemainingConflicts(resultView.state));

    const views = [oursView, resultView, theirsView];
    const onScroll = (event: Event) => {
      const side = views.findIndex(view => view.scrollDOM === event.currentTarget);
      if (side < 0) return;
      const top = views[side]!.scrollDOM.scrollTop;
      if (top === expected.current[side]) return;
      const path = mergePath(oursView, resultView, theirsView);
      applyDistance(path, path.inverse(side, top, masterPosRef.current), side);
    };
    oursView.scrollDOM.addEventListener('scroll', onScroll, { passive: true });
    resultView.scrollDOM.addEventListener('scroll', onScroll, { passive: true });
    theirsView.scrollDOM.addEventListener('scroll', onScroll, { passive: true });

    let lastBodyW = -1;
    let lastBodyH = -1;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            const b = bodyRef.current;
            if (!b) return;
            const w = b.clientWidth;
            const h = b.clientHeight;
            if (w === lastBodyW && h === lastBodyH) return;
            const widthChanged = lastBodyW >= 0 && w !== lastBodyW;
            lastBodyW = w;
            lastBodyH = h;
            syncGeometryNow(widthChanged);
          });
    if (bodyRef.current) observer?.observe(bodyRef.current);
    const initialMeasured = measureRibbonsSnapshot();
    syncOursScrollbarDom();
    if (initialMeasured) {
      setLeftRibbon(initialMeasured.left);
      setRightRibbon(initialMeasured.right);
    } else {
      scheduleRibbonsRedraw();
    }

    return () => {
      observer?.disconnect();
      oursView.scrollDOM.removeEventListener('scroll', onScroll);
      resultView.scrollDOM.removeEventListener('scroll', onScroll);
      theirsView.scrollDOM.removeEventListener('scroll', onScroll);
      oursView.destroy();
      resultView.destroy();
      theirsView.destroy();
      oursViewRef.current = null;
      resultViewRef.current = null;
      theirsViewRef.current = null;
    };
    // 仅在切换文件或初始冲突三侧内容变更时重建三栏视图
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, initialResultDoc, oursDoc, theirsDoc]);

  // 2. 异步加载 18 语法家族高亮包（已同步预热命中时跳过重复 dispatch）
  React.useEffect(() => {
    if (appliedMergeLanguageIdRef.current === langProfile.id) return;
    let cancelled = false;
    void loadLanguageBundle(langProfile).then((bundle) => {
      if (cancelled || !langCompsRef.current) return;
      appliedMergeLanguageIdRef.current = bundle.languageId;
      oursViewRef.current?.dispatch({
        effects: langCompsRef.current.ours.reconfigure(bundle.support),
      });
      resultViewRef.current?.dispatch({
        effects: langCompsRef.current.result.reconfigure(bundle.support),
      });
      theirsViewRef.current?.dispatch({
        effects: langCompsRef.current.theirs.reconfigure(bundle.support),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [filePath, langProfile]);

  // 3. 统一滚轮三栏联动滚动
  React.useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const onWheel = (ev: WheelEvent) => {
      if (ev.ctrlKey || ev.metaKey || Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) return;
      const ov = oursViewRef.current;
      const rv = resultViewRef.current;
      const tv = theirsViewRef.current;
      if (!ov || !rv || !tv) return;
      const lineH = rv.defaultLineHeight || 21;
      const path = mergePath(ov, rv, tv);
      if (!path.length || !ev.cancelable || ev.defaultPrevented) return;
      ev.preventDefault();
      const deltaPx =
        ev.deltaMode === 1
          ? ev.deltaY * lineH
          : ev.deltaMode === 2
            ? ev.deltaY * rv.scrollDOM.clientHeight
            : ev.deltaY;
      applyDistance(path, masterPosRef.current + deltaPx);
    };
    body.addEventListener('wheel', onWheel, { passive: false });
    return () => body.removeEventListener('wheel', onWheel);
  }, [applyDistance]);

  const handleOursScrollbarThumbMouseDown = React.useCallback(
    (ev: React.MouseEvent<HTMLDivElement>) => {
      if (ev.button !== 0) return;
      const ov = oursViewRef.current;
      const track = oursScrollTrackRef.current;
      const thumb = oursScrollThumbRef.current;
      if (!ov || !track || !thumb) return;
      const rv = resultViewRef.current;
      const tv = theirsViewRef.current;
      if (!rv || !tv) return;
      const path = mergePath(ov, rv, tv);
      const maxScroll = path.length;
      if (maxScroll <= 1) return;
      ev.preventDefault();
      ev.stopPropagation();
      const startY = ev.clientY;
      const startTop = masterPosRef.current;
      const trackH = track.clientHeight || ov.scrollDOM.clientHeight;
      const thumbH = thumb.getBoundingClientRect().height || 24;
      const maxThumbTop = Math.max(1, trackH - thumbH);
      const onMove = (moveEv: MouseEvent) => {
        const nextTop = Math.max(0, Math.min(maxScroll, startTop + ((moveEv.clientY - startY) / maxThumbTop) * maxScroll));
        applyDistance(path, nextTop);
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

  const handleOursScrollbarTrackMouseDown = React.useCallback(
    (ev: React.MouseEvent<HTMLDivElement>) => {
      if (ev.button !== 0 || ev.target === oursScrollThumbRef.current) return;
      const ov = oursViewRef.current;
      const track = oursScrollTrackRef.current;
      const thumb = oursScrollThumbRef.current;
      if (!ov || !track || !thumb) return;
      const rv = resultViewRef.current;
      const tv = theirsViewRef.current;
      if (!rv || !tv) return;
      const path = mergePath(ov, rv, tv);
      const maxScroll = path.length;
      if (maxScroll <= 1) return;
      ev.preventDefault();
      const rect = track.getBoundingClientRect();
      const thumbH = thumb.getBoundingClientRect().height || 24;
      const maxThumbTop = Math.max(1, rect.height - thumbH);
      const ratio = Math.max(0, Math.min(1, (ev.clientY - rect.top - thumbH * 0.5) / maxThumbTop));
      applyDistance(path, ratio * maxScroll);
    },
    [applyDistance],
  );

  const handleApply = React.useCallback(
    async (markStaged: boolean) => {
      const rv = resultViewRef.current;
      if (!rv || !onApplyResolved || saving) return;
      const text = rv.state.doc.toString().replace(/\n/g, modelRef.current.resultEol);
      setSaving(true);
      try {
        await onApplyResolved(text, markStaged);
      } finally {
        setSaving(false);
      }
    },
    [onApplyResolved, saving],
  );

  const labels = sideTitles ?? [
    t('diff.merge.oursTitle'),
    t('diff.merge.resultTitle'),
    t('diff.merge.theirsTitle'),
  ];

  return (
    <div
      data-slot="three-way-merge-editor"
      data-remaining-conflicts={remainingConflicts}
      className={cn('verdor-ribbon-diff', className)}
    >
      {/* 顶部冲突状态与操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-2 text-xs select-none">
        <div className="flex min-w-0 items-center gap-2">
          <GitMerge className="size-3.5 shrink-0 text-foreground" />
          <span className="truncate font-mono font-medium text-foreground">{filePath}</span>
          <span
            data-slot="merge-conflict-counter"
            className={cn(
              'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
              remainingConflicts > 0
                ? 'bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]'
                : 'bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]',
            )}
          >
            {remainingConflicts > 0
              ? t('diff.merge.remainingConflicts', { count: remainingConflicts })
              : t('diff.merge.allResolved')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-slot="merge-prev-conflict-btn"
            disabled={remainingConflicts === 0}
            title={t('diff.merge.prevConflict')}
            aria-label={t('diff.merge.prevConflict')}
            onClick={() => navigateConflict('prev')}
            className="inline-flex size-7 items-center justify-center rounded border border-border bg-background text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            data-slot="merge-next-conflict-btn"
            disabled={remainingConflicts === 0}
            title={t('diff.merge.nextConflict')}
            aria-label={t('diff.merge.nextConflict')}
            onClick={() => navigateConflict('next')}
            className="inline-flex size-7 items-center justify-center rounded border border-border bg-background text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <ChevronDown className="size-3.5" />
          </button>
          <button
            type="button"
            data-slot="merge-accept-all-ours-btn"
            disabled={remainingConflicts === 0}
            onClick={() => resolveAllConflicts('ours')}
            className="h-7 rounded border border-border bg-background px-2 text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-40"
          >
            {t('diff.merge.acceptAllOurs')}
          </button>
          <button
            type="button"
            data-slot="merge-accept-all-theirs-btn"
            disabled={remainingConflicts === 0}
            onClick={() => resolveAllConflicts('theirs')}
            className="h-7 rounded border border-border bg-background px-2 text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-40"
          >
            {t('diff.merge.acceptAllTheirs')}
          </button>
          {onApplyResolved ? (
            <>
              <button
                type="button"
                data-slot="merge-apply-only-btn"
                disabled={saving}
                onClick={() => void handleApply(false)}
                className="h-7 rounded border border-border bg-secondary px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-40"
              >
                {t('diff.merge.applyOnly')}
              </button>
              <button
                type="button"
                data-slot="merge-apply-and-stage-btn"
                disabled={remainingConflicts > 0 || saving}
                onClick={() => void handleApply(true)}
                className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-40"
              >
                <Check className="size-3.5" />
                <span>{t('diff.merge.applyAndStage')}</span>
              </button>
            </>
          ) : null}
          {onClose ? (
            <button
              type="button"
              data-slot="merge-close-btn"
              aria-label={t('actions.close')}
              onClick={onClose}
              className="inline-flex size-7 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 三栏标题条 */}
      <div className="verdor-ribbon-diff-header">
        <div className="w-[10px] flex-none" />
        <div className="verdor-ribbon-diff-header-side flex-1">
          <span className="truncate font-medium text-[var(--diff-ours-fg)]">{labels[0]}</span>
        </div>
        <div style={{ width: MERGE_RIBBON_WIDTH }} className="flex-none" />
        <div className="verdor-ribbon-diff-header-side flex-[1.15]">
          <span className="truncate font-medium text-foreground">{labels[1]}</span>
        </div>
        <div style={{ width: MERGE_RIBBON_WIDTH }} className="flex-none" />
        <div className="verdor-ribbon-diff-header-side flex-1">
          <span className="truncate font-medium text-[var(--diff-add-fg)]">{labels[2]}</span>
        </div>
      </div>

      {/* 三栏核心主体 */}
      <div ref={bodyRef} className="verdor-ribbon-diff-body">
        {/* Ours 远左侧同步滚动条 */}
        <div
          ref={oursScrollTrackRef}
          data-slot="merge-left-scrollbar"
          data-scrollable="false"
          aria-hidden="true"
          onMouseDown={handleOursScrollbarTrackMouseDown}
          className="verdor-ribbon-left-scrollbar"
        >
          <div
            ref={oursScrollThumbRef}
            data-slot="merge-left-scrollbar-thumb"
            onMouseDown={handleOursScrollbarThumbMouseDown}
            className="verdor-ribbon-left-scrollbar-thumb"
          />
        </div>

        {/* 左栏 Ours（只读 · 镜像行号） */}
        <div
          data-slot="merge-ours-pane"
          className="verdor-ribbon-diff-pane verdor-ribbon-diff-pane--mirror flex-1"
        >
          {oursMissing ? (
            <div className="verdor-ribbon-diff-missing-badge">{t('diff.missingFileLabel')}</div>
          ) : null}
          <div ref={oursMountRef} className="verdor-code-editor" />
        </div>

        {/* 左连接带 Ours -> Result */}
        <RibbonCanvas
          containerRef={leftRibbonElRef}
          width={MERGE_RIBBON_WIDTH}
          height={leftRibbon.height}
          hunks={leftRibbon.hunks}
          onApplyRight={(slotId) => resolveConflictSlot(slotId, 'ours')}
          onDismiss={(slotId) => resolveConflictSlot(slotId, 'dismissed')}
        />

        {/* 中栏 Result（实时可编辑） */}
        <div data-slot="merge-result-pane" className="verdor-ribbon-diff-pane flex-[1.15]">
          <div ref={resultMountRef} className="verdor-code-editor" />
        </div>

        {/* 右连接带 Result <- Theirs */}
        <RibbonCanvas
          containerRef={rightRibbonElRef}
          width={MERGE_RIBBON_WIDTH}
          height={rightRibbon.height}
          hunks={rightRibbon.hunks}
          onApplyLeft={(slotId) => resolveConflictSlot(slotId, 'theirs')}
        />

        {/* 右栏 Theirs（只读） */}
        <div data-slot="merge-theirs-pane" className="verdor-ribbon-diff-pane flex-1">
          {theirsMissing ? (
            <div className="verdor-ribbon-diff-missing-badge">{t('diff.missingFileLabel')}</div>
          ) : null}
          <div ref={theirsMountRef} className="verdor-code-editor" />
        </div>
      </div>
    </div>
  );
}

// Result 可编辑，使用与连接带完全相同的实时槽位，而非初始 knots3。
function mergePath(ours: EditorView, result: EditorView, theirs: EditorView) {
  const views = [ours, result, theirs];
  const slots = result.state.field(conflictSlotsField, false) ?? [];
  const anchors = slots.flatMap(slot => {
    const ranges = [slot.ours, trackedSlotToLineRange(result.state.doc, slot), slot.theirs];
    return (['start', 'end'] as const).map(edge => views.map((view, i) => {
      const row = ranges[i]![edge];
      const doc = view.state.doc;
      const top = row >= doc.lines ? view.contentHeight : view.lineBlockAt(doc.line(row + 1).from).top;
      return top - view.scrollDOM.clientHeight / 2;
    }));
  });
  return pixelPath(views.map(v => v.scrollDOM.scrollHeight - v.scrollDOM.clientHeight), anchors);
}

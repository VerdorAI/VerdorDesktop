/**
 * `[Renderer]` 差异编辑器行号拖拽选区、审阅批注 Portal 承载位与跳行脉冲高亮扩展（`design/0103`）。
 *
 * @remarks
 * - 使用纯 DOM 占位 `WidgetType` 搭配上层 `React.createPortal` 渲染 `renderAnnotation`，
 *   保留完整 React Context 且杜绝手工 `createRoot` 卸载泄漏；
 * - 行号槽位拖拽兼容 `Shift + 点击` 与虚拟行号映射，松手后回调 `onLineSelectionEnd`。
 */

import { RangeSet, RangeSetBuilder, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  gutterLineClass,
  type DecorationSet,
} from '@codemirror/view';
import type { DiffLineAnnotation, SelectedLineRange } from '@/components/common/diffTypes';

// ==============================
// 导出状态效应与扩展工厂
// ==============================

/** 单条待挂载的批注 Portal 描述。 */
export interface DiffAnnotationSlotDescriptor {
  readonly key: string;
  readonly lineNumber: number;
  readonly annotation: DiffLineAnnotation<unknown>;
}

/** 单条行区间高亮描述（1-based 源行号；单栏模式可附带侧别以区分同名增删行号）。 */
export interface DiffLineHighlightRange {
  readonly start: number;
  readonly end: number;
  readonly side?: 'deletions' | 'additions';
}

/** 更新当前侧差异视图的行内审阅批注集合。 */
export const setDiffAnnotationsEffect = StateEffect.define<readonly DiffAnnotationSlotDescriptor[]>();
/** 更新当前侧已加入待发批注的持续高亮行区间列表（朱批柔和底色 + 侧边竖线）。 */
export const setDiffAnnotatedRangesEffect = StateEffect.define<readonly DiffLineHighlightRange[]>();
/** 更新当前侧行号拖选高亮区间（1-based 源行号；单栏模式可附带侧别以区分同名增删行号）。 */
export const setDiffSelectedLinesEffect = StateEffect.define<DiffLineHighlightRange | null>();
/** 更新当前侧瞬态脉冲定位高亮行号（1-based 源行号）。 */
export const setDiffRevealLineEffect = StateEffect.define<number | null>();

/** 差异审阅扩展回调集合。 */
export interface DiffReviewExtensionCallbacks {
  readonly side: 'deletions' | 'additions';
  readonly getVirtualLineNumbers?: () => readonly number[] | null;
  readonly getLineSides?: () => readonly ('deletions' | 'additions')[] | null;
  readonly onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  readonly onMountAnnotationHost?: (key: string, el: HTMLElement) => void;
  readonly onUnmountAnnotationHost?: (key: string) => void;
}

class AnnotationPortalSlotWidget extends WidgetType {
  constructor(
    private readonly slotKey: string,
    private readonly callbacksRef: { current: DiffReviewExtensionCallbacks },
  ) {
    super();
  }

  eq(other: AnnotationPortalSlotWidget): boolean {
    return this.slotKey === other.slotKey;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'verdor-diff-annotation-slot';
    el.dataset.slot = 'diff-annotation-portal-host';
    el.dataset.annotationKey = this.slotKey;
    this.callbacksRef.current.onMountAnnotationHost?.(this.slotKey, el);
    return el;
  }

  destroy(): void {
    this.callbacksRef.current.onUnmountAnnotationHost?.(this.slotKey);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class SelectedDiffGutterMarker extends GutterMarker {
  readonly elementClass = 'verdor-diff-selected-gutter';
}

class AnnotatedDiffGutterMarker extends GutterMarker {
  readonly elementClass = 'verdor-diff-annotated-gutter';
}

const SELECTED_GUTTER_MARKER = new SelectedDiffGutterMarker();
const ANNOTATED_GUTTER_MARKER = new AnnotatedDiffGutterMarker();
const SELECTED_LINE_DEC = Decoration.line({ class: 'verdor-diff-line-selected' });
const ANNOTATED_LINE_DEC = Decoration.line({ class: 'verdor-diff-line-annotated' });
const REVEAL_LINE_DEC = Decoration.line({ class: 'verdor-diff-line-reveal' });

function collectDocLinesForRanges(
  ranges: readonly DiffLineHighlightRange[],
  virtualMap: readonly number[] | null | undefined,
  totalDocLines: number,
  lineSides?: readonly ('deletions' | 'additions')[] | null,
): number[] {
  if (ranges.length === 0) return [];
  const lineSet = new Set<number>();
  for (const r of ranges) {
    const aDoc = mapDisplayLineToDocLine(Math.min(r.start, r.end), virtualMap, totalDocLines, lineSides, r.side);
    const bDoc = mapDisplayLineToDocLine(Math.max(r.start, r.end), virtualMap, totalDocLines, lineSides, r.side);
    const startDoc = Math.min(aDoc, bDoc);
    const endDoc = Math.min(Math.max(aDoc, bDoc), startDoc + 2000);
    for (let ln = startDoc; ln <= endDoc; ln += 1) {
      lineSet.add(ln);
    }
  }
  return Array.from(lineSet).sort((a, b) => a - b);
}

function mapDisplayLineToDocLine(
  displayLineNo: number,
  virtualMap: readonly number[] | null | undefined,
  totalDocLines: number,
  lineSides?: readonly ('deletions' | 'additions')[] | null,
  targetSide?: 'deletions' | 'additions',
): number {
  if (!virtualMap || virtualMap.length === 0) {
    return Math.max(1, Math.min(displayLineNo, totalDocLines));
  }
  if (lineSides && targetSide) {
    for (let i = 0; i < virtualMap.length; i += 1) {
      if (virtualMap[i] === displayLineNo && lineSides[i] === targetSide) {
        return Math.max(1, Math.min(i + 1, totalDocLines));
      }
    }
  }
  for (let i = 0; i < virtualMap.length; i += 1) {
    if (virtualMap[i] === displayLineNo) {
      return Math.max(1, Math.min(i + 1, totalDocLines));
    }
  }
  return Math.max(1, Math.min(displayLineNo, totalDocLines));
}

function mapDocLineToDisplayLine(
  docLineNo: number,
  virtualMap: readonly number[] | null | undefined,
): number {
  if (virtualMap && docLineNo >= 1 && docLineNo <= virtualMap.length) {
    const mapped = virtualMap[docLineNo - 1];
    if (typeof mapped === 'number' && mapped > 0) return mapped;
  }
  return docLineNo;
}

function resolveDocLineAtClientY(view: EditorView, clientY: number): number {
  const docTop =
    typeof view.documentTop === 'number' && Number.isFinite(view.documentTop)
      ? view.documentTop
      : view.scrollDOM.getBoundingClientRect().top - view.scrollDOM.scrollTop;
  const block = view.lineBlockAtHeight(Math.max(0, clientY - docTop));
  return view.state.doc.lineAt(block.from).number;
}

/**
 * 构造单侧差异视图的审阅批注 Portal 槽、行号拖选与跳行高光扩展。
 */
export function createDiffReviewExtension(callbacksRef: {
  current: DiffReviewExtensionCallbacks;
}): Extension {
  const annotationsState = StateField.define<readonly DiffAnnotationSlotDescriptor[]>({
    create: () => [],
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setDiffAnnotationsEffect)) return eff.value;
      }
      return value;
    },
  });

  const annotatedRangesState = StateField.define<readonly DiffLineHighlightRange[]>({
    create: () => [],
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setDiffAnnotatedRangesEffect)) return eff.value;
      }
      return value;
    },
  });

  const selectedRangeState = StateField.define<DiffLineHighlightRange | null>({
    create: () => null,
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setDiffSelectedLinesEffect)) return eff.value;
      }
      return value;
    },
  });

  const revealLineState = StateField.define<number | null>({
    create: () => null,
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setDiffRevealLineEffect)) return eff.value;
      }
      return value;
    },
  });

  const decorationsField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      const touched = tr.effects.some(
        (e) =>
          e.is(setDiffAnnotationsEffect) ||
          e.is(setDiffAnnotatedRangesEffect) ||
          e.is(setDiffSelectedLinesEffect) ||
          e.is(setDiffRevealLineEffect),
      );
      if (!touched && !tr.docChanged) return deco;

      const doc = tr.state.doc;
      const total = Math.max(1, doc.lines);
      const virtualMap = callbacksRef.current.getVirtualLineNumbers?.() ?? null;
      const lineSides = callbacksRef.current.getLineSides?.() ?? null;
      const ranges: Range<Decoration>[] = [];

      const revealLine = tr.state.field(revealLineState);
      if (revealLine !== null && revealLine >= 1) {
        const docLine = mapDisplayLineToDocLine(revealLine, virtualMap, total, lineSides);
        ranges.push(REVEAL_LINE_DEC.range(doc.line(docLine).from));
      }

      const annotatedLines = collectDocLinesForRanges(
        tr.state.field(annotatedRangesState),
        virtualMap,
        total,
        lineSides,
      );
      for (const ln of annotatedLines) {
        ranges.push(ANNOTATED_LINE_DEC.range(doc.line(ln).from));
      }

      const sel = tr.state.field(selectedRangeState);
      if (sel) {
        const aDoc = mapDisplayLineToDocLine(Math.min(sel.start, sel.end), virtualMap, total, lineSides, sel.side);
        const bDoc = mapDisplayLineToDocLine(Math.max(sel.start, sel.end), virtualMap, total, lineSides, sel.side);
        const startDoc = Math.min(aDoc, bDoc);
        const endDoc = Math.max(aDoc, bDoc);
        const capEnd = Math.min(endDoc, startDoc + 2000);
        for (let ln = startDoc; ln <= capEnd; ln += 1) {
          ranges.push(SELECTED_LINE_DEC.range(doc.line(ln).from));
        }
      }

      const annotations = tr.state.field(annotationsState);
      for (const ann of annotations) {
        const annSide = ann.annotation.side === 'deletions' ? 'deletions' : 'additions';
        const docLine = mapDisplayLineToDocLine(ann.lineNumber, virtualMap, total, lineSides, annSide);
        ranges.push(
          Decoration.widget({
            widget: new AnnotationPortalSlotWidget(ann.key, callbacksRef),
            block: true,
            side: 1,
          }).range(doc.line(docLine).to),
        );
      }

      return Decoration.set(ranges, true);
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const selectedGutterField = StateField.define<RangeSet<GutterMarker>>({
    create: () => RangeSet.empty,
    update(markers, tr) {
      if (
        !tr.effects.some(
          (e) => e.is(setDiffSelectedLinesEffect) || e.is(setDiffAnnotatedRangesEffect),
        ) &&
        !tr.docChanged
      ) {
        return markers;
      }
      const sel = tr.state.field(selectedRangeState);
      const annRanges = tr.state.field(annotatedRangesState);
      if (!sel && annRanges.length === 0) return RangeSet.empty;

      const doc = tr.state.doc;
      const total = Math.max(1, doc.lines);
      const virtualMap = callbacksRef.current.getVirtualLineNumbers?.() ?? null;
      const lineSides = callbacksRef.current.getLineSides?.() ?? null;
      const selectedSet = new Set<number>(
        sel ? collectDocLinesForRanges([sel], virtualMap, total, lineSides) : [],
      );
      const annotatedSet = new Set<number>(
        collectDocLinesForRanges(annRanges, virtualMap, total, lineSides),
      );
      const allDocLines = Array.from(new Set([...selectedSet, ...annotatedSet])).sort(
        (a, b) => a - b,
      );
      const builder = new RangeSetBuilder<GutterMarker>();
      for (const ln of allDocLines) {
        const pos = doc.line(ln).from;
        builder.add(pos, pos, selectedSet.has(ln) ? SELECTED_GUTTER_MARKER : ANNOTATED_GUTTER_MARKER);
      }
      return builder.finish();
    },
    provide: (field) => gutterLineClass.from(field),
  });

  const gutterDragPlugin = ViewPlugin.fromClass(
    class {
      private stopDrag: (() => void) | null = null;
      private lastAnchorDisplayLine: number | null = null;
      private readonly onMouseDown: (ev: MouseEvent) => void;

      constructor(private readonly view: EditorView) {
        this.onMouseDown = (ev: MouseEvent) => {
          if (ev.button !== 0) return;
          if (!callbacksRef.current.onLineSelectionEnd) return;
          const target =
            ev.target instanceof Element
              ? ev.target
              : ev.target instanceof Node
                ? ev.target.parentElement
                : null;
          if (!target?.closest?.('.verdor-diff-lineNumbers')) return;

          ev.preventDefault();
          ev.stopPropagation();
          this.stopDrag?.();

          const virtualMap = callbacksRef.current.getVirtualLineNumbers?.() ?? null;
          const lineSides = callbacksRef.current.getLineSides?.() ?? null;
          const clickedDocLine = resolveDocLineAtClientY(this.view, ev.clientY);
          const clickedDisplay = mapDocLineToDisplayLine(clickedDocLine, virtualMap);
          const resolveSide = (docLine: number): 'deletions' | 'additions' =>
            lineSides && docLine >= 1 && docLine <= lineSides.length
              ? lineSides[docLine - 1]!
              : callbacksRef.current.side;
          const prevSel = this.view.state.field(selectedRangeState, false);
          const anchorDisplay = ev.shiftKey
            ? (this.lastAnchorDisplayLine ?? prevSel?.start ?? clickedDisplay)
            : clickedDisplay;
          const anchorSide = ev.shiftKey ? (prevSel?.side ?? resolveSide(clickedDocLine)) : resolveSide(clickedDocLine);
          if (!ev.shiftKey) {
            this.lastAnchorDisplayLine = clickedDisplay;
          }

          const wasSameSingle =
            !ev.shiftKey &&
            prevSel != null &&
            prevSel.start === clickedDisplay &&
            prevSel.end === clickedDisplay &&
            (prevSel.side ?? anchorSide) === anchorSide;

          let hoverDisplay = clickedDisplay;
          let hoverSide = resolveSide(clickedDocLine);
          let moved = false;
          this.view.dispatch({
            effects: setDiffSelectedLinesEffect.of({
              start: Math.min(anchorDisplay, clickedDisplay),
              end: Math.max(anchorDisplay, clickedDisplay),
              side: anchorSide,
            }),
          });

          const onMove = (moveEv: MouseEvent) => {
            moveEv.preventDefault();
            const docLine = resolveDocLineAtClientY(this.view, moveEv.clientY);
            const disp = mapDocLineToDisplayLine(docLine, virtualMap);
            if (disp === hoverDisplay) return;
            hoverDisplay = disp;
            hoverSide = resolveSide(docLine);
            moved = true;
            this.view.dispatch({
              effects: setDiffSelectedLinesEffect.of({
                start: Math.min(anchorDisplay, disp),
                end: Math.max(anchorDisplay, disp),
                side: anchorSide,
              }),
            });
          };

          const finish = (cancelled: boolean) => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('blur', onBlur);
            this.stopDrag = null;
            if (cancelled || (wasSameSingle && !moved)) {
              this.lastAnchorDisplayLine = null;
              this.view.dispatch({ effects: setDiffSelectedLinesEffect.of(null) });
              callbacksRef.current.onLineSelectionEnd?.(null);
              return;
            }
            const forward = anchorDisplay <= hoverDisplay;
            callbacksRef.current.onLineSelectionEnd?.({
              start: Math.min(anchorDisplay, hoverDisplay),
              end: Math.max(anchorDisplay, hoverDisplay),
              side: forward ? anchorSide : hoverSide,
              endSide: forward ? hoverSide : anchorSide,
            });
          };

          const onUp = () => finish(false);
          const onBlur = () => finish(true);
          this.stopDrag = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('blur', onBlur);
            this.stopDrag = null;
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
          window.addEventListener('blur', onBlur);
        };

        this.view.dom.addEventListener('mousedown', this.onMouseDown);
      }

      destroy(): void {
        this.stopDrag?.();
        this.view.dom.removeEventListener('mousedown', this.onMouseDown);
      }
    },
  );

  return [
    annotationsState,
    annotatedRangesState,
    selectedRangeState,
    revealLineState,
    decorationsField,
    selectedGutterField,
    gutterDragPlugin,
  ];
}

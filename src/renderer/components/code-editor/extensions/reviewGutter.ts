/**
 * `[Renderer]` 代码编辑器行号拖拽选行、纯 DOM 轻量原地批注嵌卡与跳转高光行扩展（`design/0059 §二.4.3`）。
 *
 * @remarks
 * - 不再渲染独立的左侧 `+` 审阅 Gutter 列，保持行号区极简克制；
 * - 支持在 `.cm-lineNumbers` 行号列直接点击或拖拽多行（含 `Shift + 点击` 扩选）整行选中代码；
 * - 采用纯 DOM `WidgetType` 原地渲染 `data-slot="source-inline-comment-card"`，
 *   零 React `createRoot` 卸载泄漏风险，并将 `endLine` 严格钳位至 `[1, doc.lines]`。
 */

import {
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  gutterLineClass,
  type DecorationSet,
} from '@codemirror/view';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { PendingReviewComment } from '@/stores/workspace.store';
import type { SourceLineRange } from './highlighter';

function tCommon(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(key, {
      ns: 'common',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

// ==============================
// 导出审阅批注状态效应、完整行选区高光与扩展工厂
// ==============================

/** 同步更新当前编辑器审阅批注集合的 CodeMirror StateEffect。 */
export const setReviewCommentsEffect = StateEffect.define<readonly PendingReviewComment[]>();
/** 设置或清除目标定位高亮行号（1-based）的 CodeMirror StateEffect。 */
export const setRevealLineEffect = StateEffect.define<number | null>();
/** 设置或清除行号槽位拖拽选中的起止行区间的 CodeMirror StateEffect。 */
export const setSelectedLineRangeEffect = StateEffect.define<SourceLineRange | null>();

/** 审阅行号槽位与内嵌批注卡片向宿主回传事件的回调集合。 */
export interface ReviewGutterCallbacks {
  /** 是否允许新增待发布审阅批注。 */
  readonly canAddPendingReview: boolean;
  /** 点击既有批注卡片进入编辑态的回调。 */
  readonly onEditComment?: (comment: PendingReviewComment) => void;
  /** 删除指定审阅批注的回调。 */
  readonly onRemoveComment: (id: string) => void;
  /** 行号列开始点击/拖拽整行选择时触发（用于临时收起旧浮层，避免拖拽中途抖动）。 */
  readonly onGutterLineDragStart?: () => void;
  /** 行号列点击/拖拽松手后触发，返回完整起止行区间或 `null`（再次点击同单行取消）。 */
  readonly onGutterLineSelectionEnd?: (range: SourceLineRange | null) => void;
}

class InlineCommentCardWidget extends WidgetType {
  constructor(
    private readonly comment: PendingReviewComment,
    private readonly onRemove: (id: string) => void,
    private readonly onEdit?: (comment: PendingReviewComment) => void,
  ) {
    super();
  }

  eq(other: InlineCommentCardWidget): boolean {
    return (
      this.comment.id === other.comment.id &&
      this.comment.comment === other.comment.comment &&
      this.comment.startLine === other.comment.startLine &&
      this.comment.endLine === other.comment.endLine &&
      Boolean(this.onEdit) === Boolean(other.onEdit)
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'verdor-cm-inline-comment-wrap';

    const card = document.createElement('div');
    card.className = 'verdor-cm-inline-comment-card';
    card.dataset.slot = 'source-inline-comment-card';
    card.dataset.commentId = this.comment.id;

    const head = document.createElement('div');
    head.className = 'verdor-cm-inline-comment-head';

    const rangeLabel =
      this.comment.startLine === this.comment.endLine
        ? `L${this.comment.startLine}`
        : `L${this.comment.startLine}–L${this.comment.endLine}`;
    const badge = document.createElement('span');
    badge.className = 'verdor-cm-inline-comment-badge';
    badge.textContent = tCommon('codeEditor.inlineReviewBadge', { range: rangeLabel });
    head.appendChild(badge);

    const actions = document.createElement('div');
    actions.className = 'verdor-cm-inline-comment-actions';

    if (this.onEdit) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'verdor-cm-inline-comment-edit';
      editBtn.dataset.slot = 'source-inline-comment-edit-btn';
      editBtn.textContent = tCommon('actions.edit');
      editBtn.setAttribute('aria-label', tCommon('codeEditor.editCommentAria'));
      editBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.onEdit?.(this.comment);
      });
      actions.appendChild(editBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'verdor-cm-inline-comment-del';
    delBtn.textContent = tCommon('actions.remove');
    delBtn.setAttribute('aria-label', tCommon('codeEditor.removeCommentAria'));
    delBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.onRemove(this.comment.id);
    });
    actions.appendChild(delBtn);
    head.appendChild(actions);

    const body = document.createElement('div');
    body.className = 'verdor-cm-inline-comment-body';
    body.textContent = this.comment.comment;
    if (this.onEdit) {
      body.title = tCommon('codeEditor.clickToEditComment');
      body.addEventListener('click', (ev) => {
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        if (sel && !sel.isCollapsed) return;
        ev.stopPropagation();
        this.onEdit?.(this.comment);
      });
    }

    card.appendChild(head);
    card.appendChild(body);
    wrap.appendChild(card);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const REVEAL_LINE_DEC = Decoration.line({ class: 'verdor-cm-reveal-line' });
const COMMENTED_LINE_DEC = Decoration.line({ class: 'verdor-cm-commented-line' });
const SELECTED_LINE_DEC = Decoration.line({ class: 'verdor-cm-selected-line' });

class SelectedLineGutterMarker extends GutterMarker {
  readonly elementClass = 'verdor-cm-selected-gutter';
}

const SELECTED_GUTTER_MARKER = new SelectedLineGutterMarker();

function normalizeLineRange(
  range: SourceLineRange | null,
  totalLines: number,
): SourceLineRange | null {
  if (!range || totalLines <= 0) return null;
  const lo = Math.max(1, Math.min(Math.trunc(range.startLine), Math.trunc(range.endLine), totalLines));
  const hi = Math.max(
    lo,
    Math.min(Math.max(Math.trunc(range.startLine), Math.trunc(range.endLine)), totalLines),
  );
  return { startLine: lo, endLine: hi };
}

const selectedLineRangeState = StateField.define<SourceLineRange | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    for (const eff of tr.effects) {
      if (eff.is(setSelectedLineRangeEffect)) {
        next = eff.value;
      }
    }
    if (next && tr.docChanged) {
      return normalizeLineRange(next, tr.state.doc.lines);
    }
    return next;
  },
});

const selectedLineDecorationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    const rangeChanged = tr.effects.some((e) => e.is(setSelectedLineRangeEffect));
    if (!rangeChanged && !tr.docChanged) {
      return deco;
    }
    const range = normalizeLineRange(tr.state.field(selectedLineRangeState), tr.state.doc.lines);
    if (!range) return Decoration.none;
    const builder = new RangeSetBuilder<Decoration>();
    const maxLine = Math.min(range.endLine, range.startLine + 3000);
    for (let ln = range.startLine; ln <= maxLine; ln += 1) {
      const pos = tr.state.doc.line(ln).from;
      builder.add(pos, pos, SELECTED_LINE_DEC);
    }
    return builder.finish();
  },
  provide: (field) => EditorView.decorations.from(field),
});

const selectedGutterMarkersField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(markers, tr) {
    const rangeChanged = tr.effects.some((e) => e.is(setSelectedLineRangeEffect));
    if (!rangeChanged && !tr.docChanged) {
      return markers;
    }
    const range = normalizeLineRange(tr.state.field(selectedLineRangeState), tr.state.doc.lines);
    if (!range) return RangeSet.empty;
    const builder = new RangeSetBuilder<GutterMarker>();
    const maxLine = Math.min(range.endLine, range.startLine + 3000);
    for (let ln = range.startLine; ln <= maxLine; ln += 1) {
      const pos = tr.state.doc.line(ln).from;
      builder.add(pos, pos, SELECTED_GUTTER_MARKER);
    }
    return builder.finish();
  },
  provide: (field) => gutterLineClass.from(field),
});

/**
 * 解析鼠标垂直坐标在 `EditorView` 中对应的行号（1-based）；若超出文档末尾则钳位至末行。
 */
function resolveLineNumberAtClientY(view: EditorView, clientY: number): number {
  const docTop =
    typeof view.documentTop === 'number' && Number.isFinite(view.documentTop)
      ? view.documentTop
      : view.scrollDOM.getBoundingClientRect().top - view.scrollDOM.scrollTop;
  const yInDoc = Math.max(0, clientY - docTop);
  const block = view.lineBlockAtHeight(yInDoc);
  return view.state.doc.lineAt(block.from).number;
}

/**
 * 构造行号列直接点击/拖拽整行选择扩展（含 `Shift + 点击` 连续扩选，1:1 对齐 Diff 行号整行高亮交互）。
 *
 * @remarks
 * - CodeMirror 6 的 `EditorView.domEventHandlers` 仅绑定在 `view.contentDOM`（正文区），
 *   无法接收兄弟节点 `.cm-gutters` / `.cm-lineNumbers` 上的鼠标事件，因此通过 `ViewPlugin` 挂载在 `view.dom`；
 * - 拖拽期间不走锯齿状字符文本选区（`.cm-selectionBackground`），而是实时驱动整行装饰 + 行号槽左侧竖条
 *   （`verdor-cm-selected-line` + `verdor-cm-selected-gutter`），松手后统一回调浮起锚定批注卡片。
 */
export function createLineNumberDragSelectionExtension(callbacksRef?: {
  current: ReviewGutterCallbacks;
}): Extension {
  return ViewPlugin.fromClass(
    class {
      private stopDrag: (() => void) | null = null;
      private lastAnchorLine: number | null = null;
      private readonly handleMouseDown: (event: MouseEvent) => void;

      constructor(private readonly view: EditorView) {
        this.handleMouseDown = (event: MouseEvent) => {
          if (event.button !== 0) return;
          const rawTarget = event.target;
          const targetEl =
            rawTarget instanceof Element
              ? rawTarget
              : rawTarget instanceof Node
                ? rawTarget.parentElement
                : null;
          if (!targetEl?.closest?.('.cm-lineNumbers')) return;

          event.preventDefault();
          event.stopPropagation();
          this.stopDrag?.();

          const clickedLine = resolveLineNumberAtClientY(this.view, event.clientY);
          const currentSelected = this.view.state.field(selectedLineRangeState, false) ?? null;
          const anchorLine = event.shiftKey
            ? (this.lastAnchorLine ?? currentSelected?.startLine ?? clickedLine)
            : clickedLine;
          if (!event.shiftKey) {
            this.lastAnchorLine = clickedLine;
          }

          const wasSameSingleLine =
            !event.shiftKey &&
            currentSelected !== null &&
            currentSelected.startLine === clickedLine &&
            currentSelected.endLine === clickedLine;

          let lastHoverLine = clickedLine;
          let didMoveToOtherLine = false;

          callbacksRef?.current.onGutterLineDragStart?.();

          const initialRange: SourceLineRange = {
            startLine: Math.min(anchorLine, clickedLine),
            endLine: Math.max(anchorLine, clickedLine),
          };
          const lineFrom = this.view.state.doc.line(clickedLine).from;
          this.view.dispatch({
            ...(this.view.state.selection.main.empty ? {} : { selection: { anchor: lineFrom } }),
            effects: setSelectedLineRangeEffect.of(initialRange),
          });

          const handleMouseMove = (moveEv: MouseEvent) => {
            moveEv.preventDefault();
            const scrollerRect = this.view.scrollDOM.getBoundingClientRect();
            const edgeThreshold = 28;
            if (moveEv.clientY < scrollerRect.top + edgeThreshold) {
              this.view.scrollDOM.scrollTop -= 14;
            } else if (moveEv.clientY > scrollerRect.bottom - edgeThreshold) {
              this.view.scrollDOM.scrollTop += 14;
            }
            const clampedY =
              scrollerRect.bottom > scrollerRect.top
                ? Math.max(scrollerRect.top, Math.min(scrollerRect.bottom, moveEv.clientY))
                : moveEv.clientY;
            const hoverLine = resolveLineNumberAtClientY(this.view, clampedY);
            if (hoverLine === lastHoverLine) return;
            lastHoverLine = hoverLine;
            didMoveToOtherLine = true;
            this.view.dispatch({
              effects: setSelectedLineRangeEffect.of({
                startLine: Math.min(anchorLine, hoverLine),
                endLine: Math.max(anchorLine, hoverLine),
              }),
            });
          };

          const finishDrag = (cancelled: boolean) => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('blur', handleBlur);
            this.stopDrag = null;
            if (cancelled) {
              this.view.dispatch({ effects: setSelectedLineRangeEffect.of(null) });
              callbacksRef?.current.onGutterLineSelectionEnd?.(null);
              return;
            }
            if (wasSameSingleLine && !didMoveToOtherLine) {
              this.lastAnchorLine = null;
              this.view.dispatch({ effects: setSelectedLineRangeEffect.of(null) });
              callbacksRef?.current.onGutterLineSelectionEnd?.(null);
              return;
            }
            const finalRange: SourceLineRange = {
              startLine: Math.min(anchorLine, lastHoverLine),
              endLine: Math.max(anchorLine, lastHoverLine),
            };
            callbacksRef?.current.onGutterLineSelectionEnd?.(finalRange);
          };

          const handleMouseUp = () => finishDrag(false);
          const handleBlur = () => finishDrag(true);

          this.stopDrag = () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('blur', handleBlur);
            this.stopDrag = null;
          };
          window.addEventListener('mousemove', handleMouseMove);
          window.addEventListener('mouseup', handleMouseUp);
          window.addEventListener('blur', handleBlur);
        };

        this.view.dom.addEventListener('mousedown', this.handleMouseDown);
      }

      destroy() {
        this.stopDrag?.();
        this.view.dom.removeEventListener('mousedown', this.handleMouseDown);
      }
    },
  );
}

/** 构造纯 DOM 原地审阅批注嵌卡 + 跳转高光行 + Diff 同源整行号拖拽选行组合扩展（无冗余 `+` Gutter 列）。 */
export function createReviewGutterExtension(callbacksRef: {
  current: ReviewGutterCallbacks;
}): Extension {
  const commentsState = StateField.define<readonly PendingReviewComment[]>({
    create: () => [],
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setReviewCommentsEffect)) {
          return eff.value;
        }
      }
      return value;
    },
  });

  const revealLineState = StateField.define<number | null>({
    create: () => null,
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setRevealLineEffect)) {
          return eff.value;
        }
      }
      return value;
    },
  });

  const inlineWidgetsField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      const commentsChanged = tr.effects.some((e) => e.is(setReviewCommentsEffect));
      const revealChanged = tr.effects.some((e) => e.is(setRevealLineEffect));
      if (!commentsChanged && !revealChanged && !tr.docChanged) {
        return deco;
      }

      const doc = tr.state.doc;
      const totalLines = Math.max(1, doc.lines);
      const comments = tr.state.field(commentsState);
      const revealLine = tr.state.field(revealLineState);

      const entries: Array<{ pos: number; order: number; dec: Decoration }> = [];
      if (revealLine !== null && revealLine >= 1 && revealLine <= totalLines) {
        const lineObj = doc.line(revealLine);
        entries.push({ pos: lineObj.from, order: 0, dec: REVEAL_LINE_DEC });
      }

      const commentedLines = new Set<number>();
      for (const item of comments) {
        if (item.anchorKind === 'paragraph') continue;
        const clampedStart = Math.max(1, Math.min(item.startLine || 1, totalLines));
        const clampedEnd = Math.max(clampedStart, Math.min(item.endLine || clampedStart, totalLines));
        for (let ln = clampedStart; ln <= Math.min(clampedEnd, clampedStart + 500); ln += 1) {
          commentedLines.add(ln);
        }
        const lineObj = doc.line(clampedEnd);
        entries.push({
          pos: lineObj.to,
          order: 2,
          dec: Decoration.widget({
            widget: new InlineCommentCardWidget(
              item,
              (id) => callbacksRef.current.onRemoveComment(id),
              callbacksRef.current.onEditComment
                ? (target) => callbacksRef.current.onEditComment?.(target)
                : undefined,
            ),
            block: true,
            side: 1,
          }),
        });
      }

      for (const ln of commentedLines) {
        entries.push({ pos: doc.line(ln).from, order: 1, dec: COMMENTED_LINE_DEC });
      }

      entries.sort((a, b) => a.pos - b.pos || a.order - b.order);
      const builder = new RangeSetBuilder<Decoration>();
      for (const entry of entries) {
        builder.add(entry.pos, entry.pos, entry.dec);
      }
      return builder.finish();
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  return [
    commentsState,
    revealLineState,
    selectedLineRangeState,
    selectedLineDecorationsField,
    selectedGutterMarkersField,
    inlineWidgetsField,
    createLineNumberDragSelectionExtension(callbacksRef),
  ];
}

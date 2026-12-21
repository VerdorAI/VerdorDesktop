/**
 * `[Renderer]` 代码编辑器行号拖拽选行、纯 DOM 轻量原地批注嵌卡与跳转高光行扩展（`design/0059 §二.4.3`）。
 *
 * @remarks
 * - 不再渲染独立的左侧 `+` 审阅 Gutter 列，保持行号区极简克制；
 * - 支持在 `.cm-lineNumbers` 行号列直接点击或拖拽多行（含 `Shift + 点击` 扩选）整行选中代码；
 * - 采用纯 DOM `WidgetType` 原地渲染 `data-slot="source-inline-comment-card"`，
 *   零 React `createRoot` 卸载泄漏风险，并将 `endLine` 严格钳位至 `[1, doc.lines]`。
 */

import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';
import type { PendingReviewComment } from '@/stores/workspace.store';

// ==============================
// 导出审阅批注状态效应、高光行与扩展工厂
// ==============================

export const setReviewCommentsEffect = StateEffect.define<readonly PendingReviewComment[]>();
export const setRevealLineEffect = StateEffect.define<number | null>();

export interface ReviewGutterCallbacks {
  readonly canAddPendingReview: boolean;
  readonly onOpenDraftForLine: (line: number) => void;
  readonly onEditComment?: (comment: PendingReviewComment) => void;
  readonly onRemoveComment: (id: string) => void;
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
    badge.textContent = `审阅批注 · ${rangeLabel} · 待发送`;
    head.appendChild(badge);

    const actions = document.createElement('div');
    actions.className = 'verdor-cm-inline-comment-actions';

    if (this.onEdit) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'verdor-cm-inline-comment-edit';
      editBtn.dataset.slot = 'source-inline-comment-edit-btn';
      editBtn.textContent = '编辑';
      editBtn.setAttribute('aria-label', '编辑批注');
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
    delBtn.textContent = '移除';
    delBtn.setAttribute('aria-label', '移除批注');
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
      body.title = '点击编辑批注';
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

/**
 * 解析鼠标垂直坐标在 `EditorView` 中对应的行号（1-based）；若超出文档末尾则钳位至末行。
 */
function resolveLineNumberAtClientY(view: EditorView, clientY: number): number {
  const scrollerRect = view.scrollDOM.getBoundingClientRect();
  const yInDoc = clientY - scrollerRect.top + view.scrollDOM.scrollTop;
  const clampedY = Math.max(0, yInDoc);
  const block = view.lineBlockAtHeight(clampedY);
  return view.state.doc.lineAt(block.from).number;
}

/**
 * 选中从 `anchorLine` 到 `headLine` 的完整代码行（支持正向与反向拖拽）。
 */
function selectFullLineRange(view: EditorView, anchorLine: number, headLine: number): void {
  const doc = view.state.doc;
  const totalLines = Math.max(1, doc.lines);
  const clampedAnchor = Math.max(1, Math.min(anchorLine, totalLines));
  const clampedHead = Math.max(1, Math.min(headLine, totalLines));
  const startLine = Math.min(clampedAnchor, clampedHead);
  const endLine = Math.max(clampedAnchor, clampedHead);
  const from = doc.line(startLine).from;
  const to = doc.line(endLine).to;
  // 空行时至少覆盖至换行符以保证 sel.empty === false，从而触发选区浮条
  const effectiveTo = to === from && to < doc.length ? to + 1 : to;
  view.dispatch({
    selection: clampedHead >= clampedAnchor
      ? { anchor: from, head: effectiveTo }
      : { anchor: effectiveTo, head: from },
  });
}

/**
 * 构造行号列直接点击/拖拽整行选择扩展（含 `Shift + 点击` 连续扩选）。
 */
export function createLineNumberDragSelectionExtension(): Extension {
  return EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0) return false;
      const target = event.target as HTMLElement | null;
      const lineNumEl = target?.closest?.('.cm-lineNumbers .cm-gutterElement');
      if (!lineNumEl) return false;

      event.preventDefault();
      view.focus();

      const clickedLine = resolveLineNumberAtClientY(view, event.clientY);
      const anchorLine = event.shiftKey
        ? view.state.doc.lineAt(view.state.selection.main.anchor).number
        : clickedLine;

      selectFullLineRange(view, anchorLine, clickedLine);

      const handleMouseMove = (moveEv: MouseEvent) => {
        const hoverLine = resolveLineNumberAtClientY(view, moveEv.clientY);
        selectFullLineRange(view, anchorLine, hoverLine);
      };

      const handleMouseUp = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      return true;
    },
  });
}

/** 构造纯 DOM 原地审阅批注嵌卡 + 跳转高光行 + 行号拖拽选行组合扩展（无冗余 `+` Gutter 列）。 */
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
    inlineWidgetsField,
    createLineNumberDragSelectionExtension(),
  ];
}

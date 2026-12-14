/**
 * `[Renderer]` 审阅批注左侧 Gutter、纯 DOM 轻量原地批注嵌卡与跳转高光行扩展（`design/0059 §二.4.3`）。
 *
 * @remarks
 * 采用纯 DOM `WidgetType` 原地渲染 `data-slot="source-inline-comment-card"`，
 * 零 React `createRoot` 卸载泄漏风险，并将 `endLine` 严格钳位至 `[1, doc.lines]`。
 */

import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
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
  readonly onRemoveComment: (id: string) => void;
}

class ReviewLineGutterMarker extends GutterMarker {
  constructor(
    private readonly lineNumber: number,
    private readonly hasComment: boolean,
    private readonly canAdd: boolean,
    private readonly onOpenDraftForLine: (line: number) => void,
  ) {
    super();
  }

  eq(other: ReviewLineGutterMarker): boolean {
    return (
      this.lineNumber === other.lineNumber &&
      this.hasComment === other.hasComment &&
      this.canAdd === other.canAdd
    );
  }

  toDOM(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'verdor-cm-review-btn';
    btn.dataset.slot = 'code-editor-gutter-review-btn';
    btn.dataset.line = String(this.lineNumber);
    btn.dataset.hasComment = this.hasComment ? 'true' : 'false';
    btn.title = this.hasComment
      ? `第 ${this.lineNumber} 行已有审阅批注，点击继续添加`
      : `对第 ${this.lineNumber} 行添加审阅批注`;
    btn.setAttribute('aria-label', btn.title);

    if (this.hasComment) {
      const dot = document.createElement('span');
      dot.className = 'verdor-cm-review-dot';
      btn.appendChild(dot);
    } else if (this.canAdd) {
      btn.textContent = '+';
    } else {
      btn.style.pointerEvents = 'none';
    }

    if (this.canAdd) {
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.onOpenDraftForLine(this.lineNumber);
      });
    }
    return btn;
  }
}

class InlineCommentCardWidget extends WidgetType {
  constructor(
    private readonly comment: PendingReviewComment,
    private readonly onRemove: (id: string) => void,
  ) {
    super();
  }

  eq(other: InlineCommentCardWidget): boolean {
    return (
      this.comment.id === other.comment.id &&
      this.comment.comment === other.comment.comment &&
      this.comment.startLine === other.comment.startLine &&
      this.comment.endLine === other.comment.endLine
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
    head.appendChild(delBtn);

    const body = document.createElement('div');
    body.className = 'verdor-cm-inline-comment-body';
    body.textContent = this.comment.comment;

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

/** 构造审阅批注 Gutter + 纯 DOM 行内嵌卡 + 跳转高光行组合扩展。 */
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

      for (const item of comments) {
        if (item.anchorKind === 'paragraph') continue;
        const clampedEnd = Math.max(1, Math.min(item.endLine || item.startLine || 1, totalLines));
        const lineObj = doc.line(clampedEnd);
        entries.push({
          pos: lineObj.to,
          order: 1,
          dec: Decoration.widget({
            widget: new InlineCommentCardWidget(item, (id) => callbacksRef.current.onRemoveComment(id)),
            block: true,
            side: 1,
          }),
        });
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

  const reviewGutterExt = gutter({
    class: 'cm-reviewGutter',
    lineMarker(view, line) {
      const lineNo = view.state.doc.lineAt(line.from).number;
      const comments = view.state.field(commentsState);
      const hasComment = comments.some(
        (c) =>
          c.anchorKind !== 'paragraph' &&
          lineNo >= Math.min(c.startLine, c.endLine) &&
          lineNo <= Math.max(c.startLine, c.endLine),
      );
      const cb = callbacksRef.current;
      if (!hasComment && !cb.canAddPendingReview) {
        return null;
      }
      return new ReviewLineGutterMarker(lineNo, hasComment, cb.canAddPendingReview, cb.onOpenDraftForLine);
    },
    lineMarkerChange(update) {
      return update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(setReviewCommentsEffect)),
      );
    },
  });

  return [commentsState, revealLineState, inlineWidgetsField, reviewGutterExt];
}

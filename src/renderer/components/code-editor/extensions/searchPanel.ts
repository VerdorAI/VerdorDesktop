/**
 * `[Renderer]` CodeMirror 6 统一悬浮查找高亮扩展（BUG 0139）。
 *
 * @remarks
 * 不再挂载 CodeMirror 内置的顶部停靠搜索条与内置 `searchKeymap`，避免与跨视图统一的
 * `FloatingFindBar` 冲突并弹出两个查找条；改为通过 `setVerdorFindHighlightEffect`
 * 驱动精准的普通命中、当前命中与选区范围 Decoration。
 */

import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { FindRange } from '@/components/find-bar/findEngine';

// ==============================
// 导出查找高亮状态契约与扩展工厂
// ==============================

/** 外部悬浮查找条下发给 CodeMirror 的高亮快照。 */
export interface VerdorFindHighlightPayload {
  readonly matches: readonly FindRange[];
  readonly currentIndex: number;
  readonly scope?: FindRange | null;
}

/** 更新编辑器内查找匹配与选区范围高亮的 StateEffect。 */
export const setVerdorFindHighlightEffect = StateEffect.define<VerdorFindHighlightPayload>();

const matchMark = Decoration.mark({ class: 'verdor-cm-find-match' });
const currentMatchMark = Decoration.mark({ class: 'verdor-cm-find-match-current' });
const scopeMark = Decoration.mark({ class: 'verdor-cm-find-scope' });

function buildDecorations(docLength: number, payload: VerdorFindHighlightPayload): DecorationSet {
  const entries: Array<{ from: number; to: number; deco: Decoration }> = [];

  if (payload.scope && payload.scope.from < payload.scope.to) {
    const from = Math.max(0, Math.min(payload.scope.from, docLength));
    const to = Math.max(from, Math.min(payload.scope.to, docLength));
    if (from < to) {
      entries.push({ from, to, deco: scopeMark });
    }
  }

  for (let i = 0; i < payload.matches.length; i += 1) {
    const m = payload.matches[i]!;
    const from = Math.max(0, Math.min(m.from, docLength));
    const to = Math.max(from, Math.min(m.to, docLength));
    if (from >= to) continue;
    entries.push({
      from,
      to,
      deco: i === payload.currentIndex ? currentMatchMark : matchMark,
    });
  }

  entries.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of entries) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

const verdorFindHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    for (const effect of tr.effects) {
      if (effect.is(setVerdorFindHighlightEffect)) {
        next = buildDecorations(tr.state.doc.length, effect.value);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 组装由统一 `FloatingFindBar` 驱动的 CodeMirror 6 高亮扩展。 */
export function createVerdorSearchExtension(): Extension {
  return [verdorFindHighlightField];
}

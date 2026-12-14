/**
 * `[Renderer]` 代码正文选区快捷浮层坐标与行区计算辅助（`design/0059 §二.4.3`）。
 */

import type { EditorView } from '@codemirror/view';

// ==============================
// 导出选区浮层快照类型与计算函数
// ==============================

export interface SelectionBubbleSnapshot {
  readonly startLine: number;
  readonly endLine: number;
  readonly snippet: string;
  readonly top: number;
  readonly left: number;
}

/** 根据当前 `EditorView` 主选区计算相对于宿主容器的快捷浮层位置与代码片段；无非空选区时返回 `null`。 */
export function computeSelectionBubbleSnapshot(
  view: EditorView,
  hostEl: HTMLElement | null,
): SelectionBubbleSnapshot | null {
  if (!hostEl) return null;
  const sel = view.state.selection.main;
  if (sel.empty) return null;

  const doc = view.state.doc;
  const startLineObj = doc.lineAt(sel.from);
  const effectiveTo = sel.to > sel.from && doc.sliceString(sel.to - 1, sel.to) === '\n' ? sel.to - 1 : sel.to;
  const endLineObj = doc.lineAt(Math.max(sel.from, effectiveTo));
  const coords = view.coordsAtPos(sel.from);
  if (!coords) return null;

  const hostRect = hostEl.getBoundingClientRect();
  const rawTop = coords.top - hostRect.top - 40;
  const top = Math.max(6, Math.min(rawTop, Math.max(6, hostRect.height - 44)));
  const rawLeft = coords.left - hostRect.left;
  const left = Math.max(12, Math.min(rawLeft, Math.max(12, hostRect.width - 240)));
  const snippet = doc.sliceString(startLineObj.from, endLineObj.to);

  return {
    startLine: startLineObj.number,
    endLine: endLineObj.number,
    snippet,
    top,
    left,
  };
}

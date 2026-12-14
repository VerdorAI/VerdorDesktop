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
  /** 覆盖起止完整代码行的片段（用于引用到对话与批注上下文）。 */
  readonly snippet: string;
  /** 用户真实划选的精确文本（用于一键复制）。 */
  readonly selectedText: string;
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
  const left = Math.max(12, Math.min(rawLeft, Math.max(12, hostRect.width - 210)));
  const snippet = doc.sliceString(startLineObj.from, endLineObj.to);
  const selectedText = doc.sliceString(sel.from, sel.to);

  return {
    startLine: startLineObj.number,
    endLine: endLineObj.number,
    snippet,
    selectedText,
    top,
    left,
  };
}

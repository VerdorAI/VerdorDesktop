/**
 * `[Renderer]` 极轻 1px 缩进引导线与 4 级循环彩虹嵌套括号装饰扩展（`design/0059 §三.1`）。
 */

import { RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';

// ==============================
// 私有行数保护上限与装饰标记常量
// ==============================

const MAX_LINES = 20_000;
const MAX_LINE_CHARS = 10_000;

const INDENT_MARK = Decoration.mark({ class: 'cm-indent-guide' });
const BRACKET_MARKS = [
  Decoration.mark({ class: 'tok-bracket-1' }),
  Decoration.mark({ class: 'tok-bracket-2' }),
  Decoration.mark({ class: 'tok-bracket-3' }),
  Decoration.mark({ class: 'tok-bracket-4' }),
];

// ==============================
// 导出缩进引导与彩虹括号扩展工厂
// ==============================

/** 构造视口级缩进引导线与 4 级彩虹括号扩展。 */
export function createIndentGuidesAndBracketsExtension(tabSize = 2): Extension {
  const step = Math.max(2, tabSize);
  return ViewPlugin.fromClass(
    class IndentAndBracketPlugin {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildDecorations(view, step);
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildDecorations(update.view, step);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

function buildDecorations(view: EditorView, step: number): DecorationSet {
  const doc = view.state.doc;
  if (doc.lines > MAX_LINES) {
    return Decoration.none;
  }
  const items: Array<{ from: number; to: number; dec: Decoration }> = [];
  let bracketDepth = 0;

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      if (line.length > MAX_LINE_CHARS) {
        return Decoration.none;
      }
      const text = line.text;

      // 1. 缩进引导线（仅标定行首纯空白区域）
      let leadingSpaces = 0;
      while (leadingSpaces < text.length && (text[leadingSpaces] === ' ' || text[leadingSpaces] === '\t')) {
        if (text[leadingSpaces] === '\t') {
          items.push({ from: line.from + leadingSpaces, to: line.from + leadingSpaces + 1, dec: INDENT_MARK });
        } else if (leadingSpaces > 0 && leadingSpaces % step === 0) {
          items.push({ from: line.from + leadingSpaces, to: line.from + leadingSpaces + 1, dec: INDENT_MARK });
        }
        leadingSpaces += 1;
      }

      // 2. 轻量 4 级循环括号着色（跳过字符串内简化处理）
      let inQuote: string | null = null;
      for (let i = leadingSpaces; i < text.length; i += 1) {
        const ch = text[i]!;
        if (inQuote) {
          if (ch === '\\') {
            i += 1;
            continue;
          }
          if (ch === inQuote) inQuote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          inQuote = ch;
          continue;
        }
        if (ch === '(' || ch === '[' || ch === '{') {
          const mark = BRACKET_MARKS[bracketDepth % BRACKET_MARKS.length]!;
          items.push({ from: line.from + i, to: line.from + i + 1, dec: mark });
          bracketDepth += 1;
        } else if (ch === ')' || ch === ']' || ch === '}') {
          bracketDepth = Math.max(0, bracketDepth - 1);
          const mark = BRACKET_MARKS[bracketDepth % BRACKET_MARKS.length]!;
          items.push({ from: line.from + i, to: line.from + i + 1, dec: mark });
        }
      }

      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }

  items.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.dec);
  }
  return builder.finish();
}

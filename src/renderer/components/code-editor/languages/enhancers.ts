/**
 * `[Renderer]` 视口级轻语言增强装饰器（`design/0059 §二.3`）。
 *
 * @remarks
 * - JSON / Go / Rust / TSX 优先基于 Lezer `syntaxTree(view.state)` 在 `view.visibleRanges` 内遍历
 *   （解析器未就绪时静默跳过，避免仅扫纯文本丢失跨视口深度）；
 * - YAML 按行首缩进估算 0..3 级键名着色；
 * - CSS/SCSS 在视口内合法颜色字面量前渲染 `10×10px` 微色块（`.cm-css-swatch`）；
 * - 受单行 `> 10,000` 字符或总行数 `> 20,000` 行熔断阀保护，保障压缩大文件零卡顿。
 */

import { syntaxTree } from '@codemirror/language';
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';

// ==============================
// 导出熔断常量与按语言增强器工厂
// ==============================

const MAX_ENHANCER_TOTAL_LINES = 20_000;
const MAX_ENHANCER_LINE_CHARS = 10_000;

export type LanguageEnhancerKind =
  | 'json-depth'
  | 'yaml-depth'
  | 'css-swatch'
  | 'go-struct-tag'
  | 'rust-semantics'
  | 'tsx-components'
  | 'sfc-directives';

/** 按语言增强器类型构造对应的视口级 `ViewPlugin` 扩展。 */
export function createLanguageEnhancer(kind: LanguageEnhancerKind): Extension {
  return ViewPlugin.fromClass(
    class LanguageEnhancerPlugin {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildEnhancerDecorations(view, kind);
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
          this.decorations = buildEnhancerDecorations(update.view, kind);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

// ==============================
// 私有视口遍历与熔断辅助
// ==============================

const DEPTH_MARKS = [
  Decoration.mark({ class: 'tok-depth-0' }),
  Decoration.mark({ class: 'tok-depth-1' }),
  Decoration.mark({ class: 'tok-depth-2' }),
  Decoration.mark({ class: 'tok-depth-3' }),
];

const GO_TAG_MARK = Decoration.mark({ class: 'tok-lang-go-tag' });
const RUST_LIFETIME_MARK = Decoration.mark({ class: 'tok-lang-rust-lifetime' });
const RUST_MACRO_MARK = Decoration.mark({ class: 'tok-lang-rust-macro' });
const RUST_UNSAFE_MARK = Decoration.mark({ class: 'tok-lang-rust-unsafe' });
const JSX_COMPONENT_MARK = Decoration.mark({ class: 'tok-lang-jsx-component' });
const DECORATOR_MARK = Decoration.mark({ class: 'tok-lang-decorator' });
const SFC_DIRECTIVE_MARK = Decoration.mark({ class: 'tok-lang-sfc-directive' });

const CSS_COLOR_RE =
  /(#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\([^()\n]{1,64}\))/g;

class CssColorSwatchWidget extends WidgetType {
  constructor(private readonly cssColor: string) {
    super();
  }

  eq(other: CssColorSwatchWidget): boolean {
    return this.cssColor === other.cssColor;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-css-swatch';
    span.setAttribute('aria-hidden', 'true');
    span.style.backgroundColor = this.cssColor;
    return span;
  }
}

function shouldCircuitBreak(view: EditorView): boolean {
  if (view.state.doc.lines > MAX_ENHANCER_TOTAL_LINES) {
    return true;
  }
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      if (line.length > MAX_ENHANCER_LINE_CHARS) {
        return true;
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
  return false;
}

interface PendingDecoration {
  readonly from: number;
  readonly to: number;
  readonly decoration: Decoration;
}

function buildEnhancerDecorations(view: EditorView, kind: LanguageEnhancerKind): DecorationSet {
  if (shouldCircuitBreak(view)) {
    return Decoration.none;
  }

  const items: PendingDecoration[] = [];
  if (kind === 'yaml-depth') {
    collectYamlDepthDecorations(view, items);
  } else if (kind === 'css-swatch') {
    collectCssSwatchDecorations(view, items);
  } else {
    collectTreeDecorations(view, kind, items);
  }

  items.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.decoration);
  }
  return builder.finish();
}

function collectTreeDecorations(
  view: EditorView,
  kind: LanguageEnhancerKind,
  out: PendingDecoration[],
): void {
  const tree = syntaxTree(view.state);
  if (tree.length === 0) {
    return;
  }
  const doc = view.state.doc;

  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.from >= node.to) return;
        const name = node.name;

        if (kind === 'json-depth' && name === 'PropertyName') {
          let depth = 0;
          let parent = node.node.parent;
          while (parent) {
            if (parent.name === 'Object') depth += 1;
            parent = parent.parent;
          }
          const level = Math.max(0, depth - 1) % DEPTH_MARKS.length;
          out.push({ from: node.from, to: node.to, decoration: DEPTH_MARKS[level]! });
          return;
        }

        if (kind === 'go-struct-tag' && (name === 'String' || name === 'RawString')) {
          if (node.node.parent?.name === 'FieldDeclaration') {
            out.push({ from: node.from, to: node.to, decoration: GO_TAG_MARK });
          }
          return;
        }

        if (kind === 'rust-semantics') {
          if (name === 'Lifetime') {
            out.push({ from: node.from, to: node.to, decoration: RUST_LIFETIME_MARK });
          } else if (name === 'MacroInvocation') {
            const text = doc.sliceString(node.from, Math.min(node.to, node.from + 64));
            const bangIdx = text.indexOf('!');
            if (bangIdx > 0) {
              out.push({
                from: node.from,
                to: node.from + bangIdx + 1,
                decoration: RUST_MACRO_MARK,
              });
            }
          } else if (name === 'unsafe' || (name === 'Identifier' && doc.sliceString(node.from, node.to) === 'unsafe')) {
            out.push({ from: node.from, to: node.to, decoration: RUST_UNSAFE_MARK });
          }
          return;
        }

        if (kind === 'tsx-components') {
          if (name === 'JSXIdentifier') {
            const text = doc.sliceString(node.from, node.to);
            if (/^[A-Z]/.test(text)) {
              out.push({ from: node.from, to: node.to, decoration: JSX_COMPONENT_MARK });
            }
          } else if (name === 'Decorator') {
            out.push({ from: node.from, to: node.to, decoration: DECORATOR_MARK });
          }
          return;
        }

        if (kind === 'sfc-directives' && name === 'AttributeName') {
          const text = doc.sliceString(node.from, node.to);
          if (/^(?:v-|@|:|#|on:|bind:|use:|transition:|in:|out:|animate:)/.test(text)) {
            out.push({ from: node.from, to: node.to, decoration: SFC_DIRECTIVE_MARK });
          }
        }
      },
    });
  }
}

function collectYamlDepthDecorations(view: EditorView, out: PendingDecoration[]): void {
  const doc = view.state.doc;
  const keyRe = /^(\s*)(?:-\s+)?([A-Za-z0-9_.-]+|"[^"\n]+"|'[^'\n]+')(\s*:)(?:\s|$)/;
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      const match = keyRe.exec(line.text);
      if (match) {
        const indent = match[1]!.length;
        const keyText = match[2]!;
        const keyOffset = line.text.indexOf(keyText, indent);
        if (keyOffset >= 0) {
          const depth = Math.floor(indent / 2) % DEPTH_MARKS.length;
          out.push({
            from: line.from + keyOffset,
            to: line.from + keyOffset + keyText.length,
            decoration: DEPTH_MARKS[depth]!,
          });
        }
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
}

function collectCssSwatchDecorations(view: EditorView, out: PendingDecoration[]): void {
  const doc = view.state.doc;
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      CSS_COLOR_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = CSS_COLOR_RE.exec(line.text)) !== null) {
        const colorLiteral = match[1]!;
        const offset = line.from + match.index;
        out.push({
          from: offset,
          to: offset,
          decoration: Decoration.widget({
            widget: new CssColorSwatchWidget(colorLiteral),
            side: -1,
          }),
        });
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
}

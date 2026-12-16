/**
 * `[Renderer]` 视口级轻语言增强装饰器（`design/0059 §二.3` · BUG 0143）。
 *
 * @remarks
 * - JSON / YAML / Go / Rust / TSX / SFC 优先基于 Lezer `syntaxTree(view.state)` 在 `view.visibleRanges` 内遍历
 *   （解析器未就绪时静默跳过，避免误染块标量或注释正文）；
 * - YAML 结合 `yamlAnalysis.ts` 计算映射键真实层级深度（`.tok-depth-0..3`）与无引号标量语义着色
 *   （`.tok-lang-yaml-{string,number,bool,null,meta}`），并支持 `contextPrefix` 透传完整文件前置上下文，
 *   确保悬浮预览从嵌套段落开始截取时层级色不重置、块标量不误判；
 * - CSS/SCSS 在视口内合法颜色字面量前渲染 `10×10px` 微色块（`.cm-css-swatch`）；
 * - 受单行 `> 10,000` 字符或总行数 `> 20,000` 行熔断阀保护，保障压缩大文件零卡顿。
 */

import { syntaxTree } from '@codemirror/language';
import { RangeSetBuilder, type EditorState, type Extension, type Text } from '@codemirror/state';
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';
import type { LanguageEnhancerKind } from './detect';
import {
  YAML_DEPTH_LEVELS,
  analyzeYamlLineDepths,
  classifyYamlPlainScalar,
  type YamlLineDepthAnalysis,
} from './yamlAnalysis';

// ==============================
// 导出熔断常量、增强器契约与工厂函数
// ==============================

export type { LanguageEnhancerKind } from './detect';

const MAX_ENHANCER_TOTAL_LINES = 20_000;
const MAX_ENHANCER_LINE_CHARS = 10_000;

/** 构造语言增强器时的可选上下文参数（用于局部预览窗口继承完整文件前缀状态）。 */
export interface LanguageEnhancerOptions {
  /** 可选完整文件位于当前文档之前的纯文本前缀（仅局部预览切片窗口传入）。 */
  readonly contextPrefix?: string;
}

/** 单个语义装饰区间描述（无 DOM，供纯状态比对与 `Decoration.mark` 构建共用）。 */
export interface EnhancerMarkSpan {
  readonly from: number;
  readonly to: number;
  readonly className: string;
}

/** 按语言增强器类型构造对应的视口级 `ViewPlugin` 扩展。 */
export function createLanguageEnhancer(
  kind: LanguageEnhancerKind,
  options?: LanguageEnhancerOptions,
): Extension {
  const normalizedOptions = normalizeEnhancerOptions(options);
  return ViewPlugin.fromClass(
    class LanguageEnhancerPlugin {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildEnhancerDecorations(view, kind, normalizedOptions);
      }

      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.state) !== syntaxTree(update.startState)
        ) {
          this.decorations = buildEnhancerDecorations(update.view, kind, normalizedOptions);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

/**
 * 纯无 DOM 计算给定 `EditorState` 与可见区间内的语义增强类名列表。
 *
 * @remarks
 * 由运行时 `ViewPlugin` 与单元测试共享同一计算管线，确保源码编辑器与悬浮预览在任意窗口切片上输出一致语义类。
 */
export function collectEnhancerMarksForState(
  state: EditorState,
  kind: LanguageEnhancerKind,
  ranges: readonly { readonly from: number; readonly to: number }[] = [
    { from: 0, to: state.doc.length },
  ],
  options?: LanguageEnhancerOptions,
): readonly EnhancerMarkSpan[] {
  if (shouldCircuitBreakState(state, ranges)) {
    return [];
  }
  const normalized = normalizeEnhancerOptions(options);
  const out: EnhancerMarkSpan[] = [];
  if (kind === 'yaml-depth') {
    collectYamlSemanticsMarks(state, ranges, normalized, out);
  } else if (kind !== 'css-swatch') {
    collectTreeMarks(state, kind, ranges, normalized, out);
  }
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  return out;
}

// ==============================
// 私有装饰标记池、缓存与遍历辅助
// ==============================

interface NormalizedEnhancerOptions {
  readonly contextPrefix: string;
  readonly contextPrefixLines: readonly string[];
  readonly jsonBaseObjectDepth: number;
}

const MARK_CACHE = new Map<string, Decoration>();
const DEPTH_CLASSES = ['tok-depth-0', 'tok-depth-1', 'tok-depth-2', 'tok-depth-3'] as const;

function getMarkDecoration(className: string): Decoration {
  let mark = MARK_CACHE.get(className);
  if (!mark) {
    mark = Decoration.mark({ class: className });
    MARK_CACHE.set(className, mark);
  }
  return mark;
}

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

function normalizeEnhancerOptions(
  options?: LanguageEnhancerOptions,
): NormalizedEnhancerOptions {
  const raw = options?.contextPrefix ?? '';
  if (!raw) {
    return {
      contextPrefix: '',
      contextPrefixLines: [],
      jsonBaseObjectDepth: 0,
    };
  }
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  return {
    contextPrefix: normalized,
    contextPrefixLines: lines,
    jsonBaseObjectDepth: countUnclosedJsonObjects(normalized),
  };
}

function countUnclosedJsonObjects(prefix: string): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < prefix.length; i += 1) {
    const ch = prefix[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
    }
  }
  return depth;
}

function shouldCircuitBreakState(
  state: EditorState,
  ranges: readonly { readonly from: number; readonly to: number }[],
): boolean {
  if (state.doc.lines > MAX_ENHANCER_TOTAL_LINES) {
    return true;
  }
  for (const { from, to } of ranges) {
    let pos = from;
    while (pos <= to) {
      const line = state.doc.lineAt(pos);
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

function buildEnhancerDecorations(
  view: EditorView,
  kind: LanguageEnhancerKind,
  options: NormalizedEnhancerOptions,
): DecorationSet {
  if (shouldCircuitBreakState(view.state, view.visibleRanges)) {
    return Decoration.none;
  }

  const items: PendingDecoration[] = [];
  if (kind === 'css-swatch') {
    collectCssSwatchDecorations(view, items);
  } else {
    const spans = collectEnhancerMarksForState(view.state, kind, view.visibleRanges, options);
    for (const span of spans) {
      items.push({
        from: span.from,
        to: span.to,
        decoration: getMarkDecoration(span.className),
      });
    }
  }

  items.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.decoration);
  }
  return builder.finish();
}

// 按 CM6 Text 实例 + contextPrefix 缓存 YAML 逐行深度分析，滚动视口时 O(1) 命中
const yamlAnalysisCache = new WeakMap<Text, Map<string, YamlLineDepthAnalysis>>();

function getYamlLineAnalysis(
  doc: Text,
  options: NormalizedEnhancerOptions,
): YamlLineDepthAnalysis {
  let byPrefix = yamlAnalysisCache.get(doc);
  if (!byPrefix) {
    byPrefix = new Map<string, YamlLineDepthAnalysis>();
    yamlAnalysisCache.set(doc, byPrefix);
  }
  const existing = byPrefix.get(options.contextPrefix);
  if (existing) {
    return existing;
  }
  const lines: string[] = [];
  for (let ln = 1; ln <= doc.lines; ln += 1) {
    lines.push(doc.line(ln).text);
  }
  const computed = analyzeYamlLineDepths(lines, {
    contextPrefixLines: options.contextPrefixLines,
  });
  byPrefix.set(options.contextPrefix, computed);
  return computed;
}

const YAML_META_NODE_NAMES = new Set([
  'Anchor',
  'Alias',
  'Tag',
  'DirectiveEnd',
  'DocEnd',
  'BlockLiteralHeader',
]);

function collectYamlSemanticsMarks(
  state: EditorState,
  ranges: readonly { readonly from: number; readonly to: number }[],
  options: NormalizedEnhancerOptions,
  out: EnhancerMarkSpan[],
): void {
  const doc = state.doc;
  const analysis = getYamlLineAnalysis(doc, options);
  const tree = syntaxTree(state);

  if (tree.length === 0) {
    return;
  }

  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.from >= node.to) return;
        const line = doc.lineAt(node.from);
        const lineIdx = line.number - 1;

        // 局部预览恰好落在前文未闭合块标量内时，跳过误解析产生的伪 YAML 结构
        if (analysis.inPrefixBlockScalarByLine[lineIdx]) {
          return false;
        }

        const name = node.name;
        if (name === 'BlockLiteralContent') {
          return false;
        }

        if (name === 'Key') {
          let flowDepth = 0;
          let ancestor = node.node.parent;
          while (ancestor) {
            if (ancestor.name === 'FlowMapping') {
              flowDepth += 1;
            }
            ancestor = ancestor.parent;
          }
          const baseDepth =
            flowDepth === 0
              ? (analysis.keyDepthByLine[lineIdx] ?? analysis.enclosingDepthByLine[lineIdx] ?? 0)
              : (analysis.enclosingDepthByLine[lineIdx] ?? 0) + flowDepth;
          const level = ((baseDepth % YAML_DEPTH_LEVELS) + YAML_DEPTH_LEVELS) % YAML_DEPTH_LEVELS;
          out.push({
            from: node.from,
            to: node.to,
            className: DEPTH_CLASSES[level]!,
          });
          // 跳过 Key 内部子节点（Literal / QuotedLiteral），避免给键名重复套值类型类
          return false;
        }

        if (name === 'Literal') {
          const parentName = node.node.parent?.name;
          if (parentName === 'Key' || parentName === 'BlockLiteralContent') {
            return;
          }
          const text = doc.sliceString(node.from, node.to);
          const scalarKind = classifyYamlPlainScalar(text);
          out.push({
            from: node.from,
            to: node.to,
            className: `tok-lang-yaml-${scalarKind}`,
          });
          return;
        }

        if (YAML_META_NODE_NAMES.has(name)) {
          out.push({
            from: node.from,
            to: node.to,
            className: 'tok-lang-yaml-meta',
          });
        }
      },
    });
  }
}

function collectTreeMarks(
  state: EditorState,
  kind: LanguageEnhancerKind,
  ranges: readonly { readonly from: number; readonly to: number }[],
  options: NormalizedEnhancerOptions,
  out: EnhancerMarkSpan[],
): void {
  const tree = syntaxTree(state);
  if (tree.length === 0) {
    return;
  }
  const doc = state.doc;

  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.from >= node.to) return;
        const name = node.name;

        if (kind === 'json-depth' && name === 'PropertyName') {
          let depth = options.jsonBaseObjectDepth;
          let parent = node.node.parent;
          while (parent) {
            if (parent.name === 'Object') depth += 1;
            parent = parent.parent;
          }
          const level = Math.max(0, depth - 1) % DEPTH_CLASSES.length;
          out.push({ from: node.from, to: node.to, className: DEPTH_CLASSES[level]! });
          return;
        }

        if (kind === 'go-struct-tag' && (name === 'String' || name === 'RawString')) {
          if (node.node.parent?.name === 'FieldDeclaration') {
            out.push({ from: node.from, to: node.to, className: 'tok-lang-go-tag' });
          }
          return;
        }

        if (kind === 'rust-semantics') {
          if (name === 'Lifetime') {
            out.push({ from: node.from, to: node.to, className: 'tok-lang-rust-lifetime' });
          } else if (name === 'MacroInvocation') {
            const text = doc.sliceString(node.from, Math.min(node.to, node.from + 64));
            const bangIdx = text.indexOf('!');
            if (bangIdx > 0) {
              out.push({
                from: node.from,
                to: node.from + bangIdx + 1,
                className: 'tok-lang-rust-macro',
              });
            }
          } else if (
            name === 'unsafe' ||
            (name === 'Identifier' && doc.sliceString(node.from, node.to) === 'unsafe')
          ) {
            out.push({ from: node.from, to: node.to, className: 'tok-lang-rust-unsafe' });
          }
          return;
        }

        if (kind === 'tsx-components') {
          if (name === 'JSXIdentifier') {
            const text = doc.sliceString(node.from, node.to);
            if (/^[A-Z]/.test(text)) {
              out.push({ from: node.from, to: node.to, className: 'tok-lang-jsx-component' });
            }
          } else if (name === 'Decorator') {
            out.push({ from: node.from, to: node.to, className: 'tok-lang-decorator' });
          }
          return;
        }

        if (kind === 'sfc-directives' && name === 'AttributeName') {
          const text = doc.sliceString(node.from, node.to);
          if (/^(?:v-|@|:|#|on:|bind:|use:|transition:|in:|out:|animate:)/.test(text)) {
            out.push({ from: node.from, to: node.to, className: 'tok-lang-sfc-directive' });
          }
        }
      },
    });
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

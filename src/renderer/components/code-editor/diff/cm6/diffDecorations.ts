/**
 * `[Renderer]` CodeMirror 6 差异行背景、多区间词级高亮、未改动折叠块与精确像素测量（`design/0103`）。
 *
 * @remarks
 * - 全部块级替换（`Decoration.replace({ block: true })`）与块级组件（0 行锚线、展开后重折叠条、对齐占位块）
 *   严格通过 `StateField` 提供，满足 CodeMirror 6 块级装饰约束；
 * - 导出 {@link measureSourceRangePixels} 与 {@link measureFoldBlockPixels}，严格剔除附属 `WidgetBefore/After`
 *   （例如 120px 行内审阅卡片）并叠加 `view.documentTop - containerTop`，消除 `.cm-content` 内边距偏移误差。
 */

import { RangeSet, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import {
  BlockType,
  Decoration,
  EditorView,
  GutterMarker,
  gutterLineClass,
  gutterWidgetClass,
  WidgetType,
  type BlockInfo,
  type DecorationSet,
} from '@codemirror/view';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { DiffComputedModel, DiffHunkKind, DiffLayoutMode, DiffSideIndex } from '../types';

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
// 导出差异装饰更新载荷与精确像素测量工具
// ==============================

/** 单侧编辑器差异装饰全量更新载荷。 */
export interface DiffPaneDecorationsPayload {
  readonly side: DiffSideIndex;
  readonly model: DiffComputedModel;
  readonly layoutMode: DiffLayoutMode;
  readonly onExpandFold?: (gap: number) => void;
  readonly onCollapseFold?: (gap: number) => void;
  /** 可选自定义颜色语义（如三栏合并左栏 Ours 走 `--diff-ours-*`）。 */
  readonly colorVariant?: 'default' | 'ours';
  /** `aligned` 模式下单行高度（像素）。 */
  readonly lineHeightPx?: number;
}

/** 同步更新单侧编辑器差异高亮、折叠块与占位区的 StateEffect。 */
export const setDiffDecorationsEffect = StateEffect.define<DiffPaneDecorationsPayload>();

/** 测量结果（全部像素值均相对于连接带容器 `ribbonRect.top`）。 */
export interface MeasuredVerticalSpan {
  readonly top: number;
  readonly bottom: number;
  readonly firstLineMidY: number;
}

/**
 * 提取单个（可能包含多个子块的）`BlockInfo` 中纯文本行（或折叠块本身）的真实垂直起止范围，
 * 自动剥离附着在行前/行后的审阅卡片、重折叠条等块级 Widget 高度。
 */
export function extractTextBlockBounds(
  block: BlockInfo,
  preferWidgetRange = false,
): { readonly top: number; readonly bottom: number } {
  const blockType = block.type;
  if (!Array.isArray(blockType)) {
    return { top: block.top, bottom: block.top + block.height };
  }

  let minTop = Number.POSITIVE_INFINITY;
  let maxBottom = Number.NEGATIVE_INFINITY;
  const targetKind = preferWidgetRange ? BlockType.WidgetRange : BlockType.Text;

  for (const sub of blockType) {
    if (sub.type === targetKind) {
      if (sub.top < minTop) minTop = sub.top;
      const b = sub.top + sub.height;
      if (b > maxBottom) maxBottom = b;
    }
  }

  if (minTop <= maxBottom) {
    return { top: minTop, bottom: maxBottom };
  }

  // 若目标行位于折叠替换区间内，兜底取 WidgetRange
  for (const sub of blockType) {
    if (sub.type === BlockType.WidgetRange || sub.type === BlockType.Text) {
      if (sub.top < minTop) minTop = sub.top;
      const b = sub.top + sub.height;
      if (b > maxBottom) maxBottom = b;
    }
  }

  if (minTop <= maxBottom) {
    return { top: minTop, bottom: maxBottom };
  }
  return { top: block.top, bottom: block.top + block.height };
}

/**
 * 计算当前 `EditorView` 文档首行顶边相对于 `containerTop`（如连接带容器顶边）的像素偏移，
 * 供同一帧批量测量全部 Hunk 与折叠块时复用，避免逐块重复触发 `getBoundingClientRect()`。
 */
export function resolveViewDocumentOffset(view: EditorView, containerTop: number): number {
  return getSafeDocumentTop(view) - containerTop;
}

/**
 * 计算源行区间 `[startLine0, endLine0)`（0-based 左闭右开）在给定 CM6 `EditorView` 中
 * 相对于 `containerTop`（即 `ribbonEl.getBoundingClientRect().top`）的精确像素坐标。
 */
export function measureSourceRangePixels(
  view: EditorView,
  startLine0: number,
  endLine0: number,
  containerTop: number,
  isDocEmpty = false,
  cachedDocOffset?: number,
): MeasuredVerticalSpan {
  const doc = view.state.doc;
  const docOffset = cachedDocOffset ?? getSafeDocumentTop(view) - containerTop;

  if (doc.lines <= 0 || isDocEmpty) {
    const base = extractTextBlockBounds(view.lineBlockAt(0));
    const y = docOffset + base.top;
    return { top: y, bottom: y, firstLineMidY: y };
  }

  if (startLine0 < endLine0) {
    const firstNo = clampInt(startLine0 + 1, 1, doc.lines);
    const lastNo = clampInt(endLine0, firstNo, doc.lines);
    const firstBlock = extractTextBlockBounds(view.lineBlockAt(doc.line(firstNo).from));
    const lastBlock = extractTextBlockBounds(view.lineBlockAt(doc.line(lastNo).from));
    const top = docOffset + firstBlock.top;
    const bottom = docOffset + lastBlock.bottom;
    const firstLineMidY = docOffset + (firstBlock.top + firstBlock.bottom) * 0.5;
    return { top, bottom, firstLineMidY };
  }

  // 0 行空侧：锚定在插入缝隙处（首行顶 / 上一行底 / 末行底）
  let anchorY: number;
  if (startLine0 <= 0) {
    const firstBlock = extractTextBlockBounds(view.lineBlockAt(doc.line(1).from));
    anchorY = docOffset + firstBlock.top;
  } else if (startLine0 < doc.lines) {
    const prevBlock = extractTextBlockBounds(view.lineBlockAt(doc.line(startLine0).from));
    anchorY = docOffset + prevBlock.bottom;
  } else {
    const lastBlock = extractTextBlockBounds(view.lineBlockAt(doc.line(doc.lines).from));
    anchorY = docOffset + lastBlock.bottom;
  }
  return { top: anchorY, bottom: anchorY, firstLineMidY: anchorY };
}

/**
 * 测量折叠占位条（源行起点 `foldStartLine0`）相对于 `containerTop` 的垂直区间。
 */
export function measureFoldBlockPixels(
  view: EditorView,
  foldStartLine0: number,
  containerTop: number,
  cachedDocOffset?: number,
): { readonly top: number; readonly bottom: number } {
  const doc = view.state.doc;
  const docOffset = cachedDocOffset ?? getSafeDocumentTop(view) - containerTop;
  const lineNo = clampInt(foldStartLine0 + 1, 1, doc.lines);
  const bounds = extractTextBlockBounds(view.lineBlockAt(doc.line(lineNo).from), true);
  return {
    top: docOffset + bounds.top,
    bottom: docOffset + bounds.bottom,
  };
}

/**
 * 测量已展开未改动区顶部「收起未改动内容」控制条（`WidgetBefore` 块级装饰）相对于 `containerTop` 的垂直区间。
 */
export function measureRefoldBlockPixels(
  view: EditorView,
  sourceLine0: number,
  containerTop: number,
  cachedDocOffset?: number,
): { readonly top: number; readonly bottom: number } | null {
  const doc = view.state.doc;
  if (doc.lines <= 0) return null;
  const docOffset = cachedDocOffset ?? getSafeDocumentTop(view) - containerTop;
  const lineNo = clampInt(sourceLine0 + 1, 1, doc.lines);
  const block = view.lineBlockAt(doc.line(lineNo).from);
  const blockType = block.type;
  if (Array.isArray(blockType)) {
    let fallback: BlockInfo | null = null;
    for (const sub of blockType) {
      if (sub.type !== BlockType.WidgetBefore) continue;
      if (sub.height > 0) {
        return {
          top: docOffset + sub.top,
          bottom: docOffset + sub.top + sub.height,
        };
      }
      fallback ??= sub;
    }
    if (fallback) {
      return {
        top: docOffset + fallback.top,
        bottom: docOffset + fallback.top + fallback.height,
      };
    }
  }
  return null;
}

/**
 * 构造单侧差异视图全部 CM6 装饰扩展（整行底色、多区间词级高亮、折叠块、0 行锚线、对齐留空）。
 * 支持传入 `initialPayload`，使 `EditorState.create` 首帧直接携带差异着色与折叠块，消除首帧白板与二次重排。
 */
export function createDiffDecorationsExtension(
  initialPayload: DiffPaneDecorationsPayload | null = null,
): Extension {
  const payloadState = StateField.define<DiffPaneDecorationsPayload | null>({
    create: () => initialPayload,
    update(value, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setDiffDecorationsEffect)) {
          return eff.value;
        }
      }
      return value;
    },
  });

  const blockDecorationsField = StateField.define<DecorationSet>({
    create: (state) =>
      initialPayload ? buildBlockDecorations(state.doc, initialPayload) : Decoration.none,
    update(deco, tr) {
      const updated = tr.effects.some((e) => e.is(setDiffDecorationsEffect));
      if (!updated && !tr.docChanged) return deco;
      const payload = tr.state.field(payloadState);
      if (!payload) return Decoration.none;
      return buildBlockDecorations(tr.state.doc, payload);
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const inlineDecorationsField = StateField.define<DecorationSet>({
    create: (state) =>
      initialPayload ? buildInlineDecorations(state.doc, initialPayload) : Decoration.none,
    update(deco, tr) {
      const updated = tr.effects.some((e) => e.is(setDiffDecorationsEffect));
      if (!updated && !tr.docChanged) return deco;
      const payload = tr.state.field(payloadState);
      if (!payload) return Decoration.none;
      return buildInlineDecorations(tr.state.doc, payload);
    },
    provide: diffLineExtensions,
  });

  return [payloadState, blockDecorationsField, inlineDecorationsField,
    gutterWidgetClass.of((_view, widget) =>
      widget instanceof FoldBarWidget || widget instanceof RefoldBarWidget ? foldMarker :
        widget instanceof ZeroLineMarkerWidget ? new DiffMarker(`verdor-diff-gutter-zero verdor-diff-zero-marker--${widget.variant}`) : null),
  ];
}

// ==============================
// 私有实现：Widget 与 Decoration 构建
// ==============================

const LINE_DEC_ADD = Decoration.line({ class: 'verdor-diff-line-add' });
const LINE_DEC_DEL = Decoration.line({ class: 'verdor-diff-line-del' });
const LINE_DEC_MOD = Decoration.line({ class: 'verdor-diff-line-mod' });
const LINE_DEC_OURS = Decoration.line({ class: 'verdor-diff-line-ours' });

const WORD_DEC_ADD = Decoration.mark({ class: 'verdor-diff-word-add' });
const WORD_DEC_ADD_WS = Decoration.mark({ class: 'verdor-diff-word-add verdor-diff-word-ws' });
const WORD_DEC_DEL = Decoration.mark({ class: 'verdor-diff-word-del' });
const WORD_DEC_DEL_WS = Decoration.mark({ class: 'verdor-diff-word-del verdor-diff-word-ws' });
const WORD_DEC_MOD = Decoration.mark({ class: 'verdor-diff-word-mod' });
const WORD_DEC_MOD_WS = Decoration.mark({ class: 'verdor-diff-word-mod verdor-diff-word-ws' });
const WORD_DEC_OURS = Decoration.mark({ class: 'verdor-diff-word-ours' });
const WORD_DEC_OURS_WS = Decoration.mark({ class: 'verdor-diff-word-ours verdor-diff-word-ws' });

class DiffMarker extends GutterMarker {
  constructor(readonly elementClass: string) { super(); }
  eq(other: DiffMarker) { return this.elementClass === other.elementClass; }
}
const foldMarker = new DiffMarker('verdor-diff-gutter-fold');

/** 创建用于单栏补丁视图的不可展开省略分隔条 Widget（与双栏共享样式与行号槽 `···` 标记）。 */
export function createStaticFoldBarWidget(gap: number, hiddenCount: number): WidgetType {
  return new FoldBarWidget(gap, hiddenCount, true);
}

/** 供单栏补丁视图复用 `FoldBarWidget` 对应的行号槽 `···` 样式标记。 */
export function diffFoldWidgetGutterExtension(): Extension {
  return gutterWidgetClass.of((_view, widget) =>
    widget instanceof FoldBarWidget || widget instanceof RefoldBarWidget ? foldMarker : null,
  );
}

/** 直接派生自正文装饰，避免合并槽位、编辑后行号和正文分别计算范围。 */
export function diffLineExtensions(field: StateField<DecorationSet>): Extension {
  return [EditorView.decorations.from(field), gutterLineClass.from(field, (decorations) => {
    const markers: Range<GutterMarker>[] = [];
    for (let it = decorations.iter(); it.value; it.next()) {
      const cls = it.value.spec.class;
      if (typeof cls === 'string' && cls.startsWith('verdor-diff-line-')) {
        markers.push(new DiffMarker(cls.replace('-line-', '-gutter-')).range(it.from));
      }
    }
    return RangeSet.of(markers, true);
  })];
}

function foldIcon(collapse = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('fill', 'none');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', collapse ? 'M3 1l3 3 3-3M3 11l3-3 3 3' : 'M3 4l3-3 3 3M3 8l3 3 3-3');
  svg.append(path);
  return svg;
}

class FoldBarWidget extends WidgetType {
  constructor(
    private readonly gap: number,
    private readonly hiddenCount: number,
    private readonly unexpandable: boolean,
    private readonly onExpand?: (gap: number) => void,
  ) {
    super();
  }

  eq(other: FoldBarWidget): boolean {
    return (
      this.gap === other.gap &&
      this.hiddenCount === other.hiddenCount &&
      this.unexpandable === other.unexpandable
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement(this.unexpandable ? 'div' : 'button');
    if (el instanceof HTMLButtonElement) {
      el.type = 'button';
    }
    el.className = this.unexpandable
      ? 'verdor-diff-fold-bar verdor-diff-fold-bar--static'
      : 'verdor-diff-fold-bar';
    el.dataset.slot = 'diff-fold-bar';
    el.dataset.gap = String(this.gap);
    if (!this.unexpandable) el.append(foldIcon());
    el.append(tCommon('diff.expandUnchanged', { count: this.hiddenCount }));
    if (!this.unexpandable && this.onExpand) {
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.onExpand?.(this.gap);
      });
    }
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class RefoldBarWidget extends WidgetType {
  constructor(
    private readonly gap: number,
    private readonly onCollapse?: (gap: number) => void,
  ) {
    super();
  }

  eq(other: RefoldBarWidget): boolean {
    return this.gap === other.gap;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'verdor-diff-refold-bar';
    wrap.dataset.slot = 'diff-refold-bar';
    const triggerCollapse = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.onCollapse?.(this.gap);
    };
    wrap.addEventListener('click', triggerCollapse);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'verdor-diff-refold-btn';
    btn.append(foldIcon(true), tCommon('diff.collapseUnchanged'));
    btn.addEventListener('click', triggerCollapse);
    wrap.appendChild(btn);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class ZeroLineMarkerWidget extends WidgetType {
  constructor(readonly variant: 'add' | 'del' | 'mod' | 'ours') {
    super();
  }

  eq(other: ZeroLineMarkerWidget): boolean {
    return this.variant === other.variant;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = `verdor-diff-zero-marker verdor-diff-zero-marker--${this.variant}`;
    el.dataset.slot = 'diff-zero-marker';
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class AlignedSpacerWidget extends WidgetType {
  constructor(
    private readonly lineCount: number,
    private readonly lineHeightPx: number,
  ) {
    super();
  }

  eq(other: AlignedSpacerWidget): boolean {
    return this.lineCount === other.lineCount && this.lineHeightPx === other.lineHeightPx;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'verdor-diff-spacer-widget';
    el.dataset.slot = 'diff-aligned-spacer';
    el.style.height = `${Math.max(1, this.lineCount) * this.lineHeightPx}px`;
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function resolveLineDecSet(
  kind: DiffHunkKind,
  side: DiffSideIndex,
  colorVariant: 'default' | 'ours',
) {
  if (colorVariant === 'ours') return LINE_DEC_OURS;
  if (kind === 'added') return LINE_DEC_ADD;
  if (kind === 'deleted') return LINE_DEC_DEL;
  return side === 0 || side === 1 ? LINE_DEC_MOD : LINE_DEC_MOD;
}

function resolveWordDec(
  kind: DiffHunkKind,
  side: DiffSideIndex,
  whitespaceOnly: boolean,
  colorVariant: 'default' | 'ours',
): Decoration {
  if (colorVariant === 'ours') return whitespaceOnly ? WORD_DEC_OURS_WS : WORD_DEC_OURS;
  if (kind === 'added') return whitespaceOnly ? WORD_DEC_ADD_WS : WORD_DEC_ADD;
  if (kind === 'deleted') return whitespaceOnly ? WORD_DEC_DEL_WS : WORD_DEC_DEL;
  if (side === 0) return whitespaceOnly ? WORD_DEC_MOD_WS : WORD_DEC_MOD;
  return whitespaceOnly ? WORD_DEC_MOD_WS : WORD_DEC_MOD;
}

function buildBlockDecorations(
  doc: EditorView['state']['doc'],
  payload: DiffPaneDecorationsPayload,
): DecorationSet {
  const { side, model, layoutMode, onExpandFold, onCollapseFold, colorVariant = 'default' } = payload;
  const lineHeightPx = payload.lineHeightPx ?? 21.45;
  const ranges: Range<Decoration>[] = [];
  const docLines = doc.lines;
  const rows = model.rows[side];
  const sideTotalLines = side === 0 ? model.oldLines.length : model.newLines.length;

  // 1. 折叠未改动区间（仅全文模式存在真实被替换行时生成 Decoration.replace；补丁模式插入分割条）
  for (const row of rows) {
    if (row.kind !== 'fold') continue;
    const hiddenCount = Math.max(0, row.lines.end - row.lines.start);
    if (hiddenCount <= 0) continue;

    if (row.unexpandable || model.isPatchProjected) {
      // 补丁投影模式：在紧随其后的首行上方插入不可展开分隔条
      const anchorLineNo = clampInt(row.lines.start + 1, 1, docLines);
      const pos = doc.line(anchorLineNo).from;
      ranges.push(
        Decoration.widget({
          widget: new FoldBarWidget(row.gap, hiddenCount, true),
          block: true,
          side: -1,
        }).range(pos),
      );
      continue;
    }

    if (sideTotalLines > 0 && row.lines.start < docLines && row.lines.end <= docLines) {
      const from = doc.line(row.lines.start + 1).from;
      const to = doc.line(row.lines.end).to;
      if (from <= to) {
        ranges.push(
          Decoration.replace({
            widget: new FoldBarWidget(row.gap, hiddenCount, false, onExpandFold),
            block: true,
          }).range(from, to),
        );
      }
    }
  }

  // 2. 已展开的未改动间隙：左右双侧同步渲染「收起未改动内容」控制条，确保展开后两侧严格齐平
  if (onCollapseFold && model.openFolds.length > 0 && sideTotalLines > 0) {
    for (const openFold of model.openFolds) {
      const targetRow = rows[side === 0 ? openFold.leftRow : openFold.rightRow];
      if (!targetRow || targetRow.kind !== 'line') continue;
      const lineNo = clampInt(targetRow.line + 1, 1, docLines);
      const pos = doc.line(lineNo).from;
      ranges.push(
        Decoration.widget({
          widget: new RefoldBarWidget(openFold.gap, onCollapseFold),
          block: true,
          side: -1,
        }).range(pos),
      );
    }
  }

  // 3. 0 行插入 / 删除细线锚点 & aligned 留空占位块
  for (const hunk of model.hunks) {
    const myRange = side === 0 ? hunk.old : hunk.new;
    const otherRange = side === 0 ? hunk.new : hunk.old;
    const myLen = myRange.end - myRange.start;
    const otherLen = otherRange.end - otherRange.start;

    if (myLen === 0 && otherLen > 0) {
      const variant =
        colorVariant === 'ours'
          ? 'ours'
          : hunk.kind === 'added'
            ? 'add'
            : hunk.kind === 'deleted'
              ? 'del'
              : 'mod';
      if (myRange.start < docLines || myRange.start === 0) {
        const pos = doc.line(myRange.start + 1).from;
        ranges.push(
          Decoration.widget({
            widget: new ZeroLineMarkerWidget(variant),
            block: true,
            side: -1,
          }).range(pos),
        );
      } else {
        const pos = doc.line(docLines).to;
        ranges.push(
          Decoration.widget({
            widget: new ZeroLineMarkerWidget(variant),
            block: true,
            side: 1,
          }).range(pos),
        );
      }
    }

    if (layoutMode === 'aligned' && myLen < otherLen) {
      const missingLines = otherLen - myLen;
      const insertAfterLine = myLen > 0 ? myRange.end : myRange.start;
      if (insertAfterLine <= 0) {
        ranges.push(
          Decoration.widget({
            widget: new AlignedSpacerWidget(missingLines, lineHeightPx),
            block: true,
            side: -1,
          }).range(doc.line(1).from),
        );
      } else {
        const lineNo = clampInt(insertAfterLine, 1, docLines);
        ranges.push(
          Decoration.widget({
            widget: new AlignedSpacerWidget(missingLines, lineHeightPx),
            block: true,
            side: 1,
          }).range(doc.line(lineNo).to),
        );
      }
    }
  }

  return Decoration.set(ranges, true);
}

function buildInlineDecorations(
  doc: EditorView['state']['doc'],
  payload: DiffPaneDecorationsPayload,
): DecorationSet {
  const { side, model, colorVariant = 'default' } = payload;
  const sideTotalLines = side === 0 ? model.oldLines.length : model.newLines.length;
  if (sideTotalLines === 0) return Decoration.none;

  const ranges: Range<Decoration>[] = [];
  const docLines = doc.lines;

  for (let h = 0; h < model.hunks.length; h += 1) {
    const hunk = model.hunks[h]!;
    const lineRange = side === 0 ? hunk.old : hunk.new;
    const lineDec = resolveLineDecSet(hunk.kind, side, colorVariant);
    const inlineMarks = model.inline[h];
    const sideInline = inlineMarks ? (side === 0 ? inlineMarks.old : inlineMarks.new) : null;

    for (let srcLine = lineRange.start; srcLine < lineRange.end; srcLine += 1) {
      const lineNo1 = srcLine + 1;
      if (lineNo1 < 1 || lineNo1 > docLines) continue;
      const lineObj = doc.line(lineNo1);
      ranges.push(lineDec.range(lineObj.from));

      const spans = sideInline?.[srcLine - lineRange.start];
      if (!spans || spans.length === 0) continue;
      const lineLen = lineObj.to - lineObj.from;
      for (const span of spans) {
        const s = Math.max(0, Math.min(span.start, lineLen));
        const e = Math.max(s, Math.min(span.end, lineLen));
        if (s >= e) continue;
        const markDec = resolveWordDec(
          hunk.kind,
          side,
          Boolean(span.whitespaceOnly),
          colorVariant,
        );
        ranges.push(markDec.range(lineObj.from + s, lineObj.from + e));
      }
    }
  }

  return Decoration.set(ranges, true);
}

function getSafeDocumentTop(view: EditorView): number {
  if (typeof view.documentTop === 'number' && Number.isFinite(view.documentTop)) {
    return view.documentTop;
  }
  return view.scrollDOM.getBoundingClientRect().top - view.scrollDOM.scrollTop;
}

function clampInt(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

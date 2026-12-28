/**
 * `[Renderer]` Markdown WordPress Gutenberg 块模型 + Typora 块级字节保真切分与重组模块（`design/0055` / BUG 0103）。
 *
 * @remarks
 * 将任意 Markdown 文档精确拆解为独立的顶级内容块（Frontmatter 独立置于顶部，不计入 `1-based` 段落号）：
 * - 未被编辑的块在重组装时 **100% 逐字节原样输出**，零格式破坏、零多余 Diff；
 * - 完整识别 ATX/Setext 标题、围栏代码块（`` ``` `` / `~~~`）、块级公式（`$$...$$`）、GFM 表格、
 *   GFM Alert（`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`）、引用块、有序/无序/任务列表、分割线与自然段；
 * - 复用 `serializer.ts` 的文本哈希与 Frontmatter 解析规则，无缝兼容 `ParagraphGutter` 与 `PendingReview`。
 */

import {
  slugifyHeading,
  type MarkdownDocumentMeta,
  type TocHeading,
} from '@/components/markdown';
import { draftMarkdownSpans } from '@/features/composer/draftMarkdown';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import {
  computeBlockTextHash,
  extractEditorFrontmatter,
  serializeFrontmatterBlock,
  toReadonlyFrontmatter,
  type ParsedEditorFrontmatter,
  type TopLevelBlockMeta,
} from './serializer';

// ==============================
// 导出块模型类型契约
// ==============================

/** 单个顶级 Markdown 块的语义类别（用于块悬浮工具栏标签展示）。 */
export type MarkdownBlockKind =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'table'
  | 'blockquote'
  | 'alert'
  | 'code'
  | 'math'
  | 'hr';

/** 单个顶级内容块的源码切片与元信息。 */
export interface MarkdownBlockSlice {
  /** 稳定渲染键（结合块索引与内容指纹）。 */
  readonly id: string;
  /** `1-based` 顶级块段落号（与 `ParagraphGutter` 严格一致）。 */
  readonly blockIndex: number;
  /** 语义块类型。 */
  readonly kind: MarkdownBlockKind;
  /** 该块原始未改动的 Markdown 源码切片（不含块间空行分隔符）。 */
  readonly raw: string;
  /** 该块之后紧跟的原始换行分隔符（如 `'\n\n'`），用于字节级无损重组。 */
  readonly separatorAfter: string;
  /** 估算的 `1-based` 源码起始行号（含 Frontmatter 行偏移）。 */
  readonly approxStartLine: number;
  /** 估算的 `1-based` 源码结束行号。 */
  readonly approxEndLine: number;
  /** 块内容文本指纹（用于与 `PendingReviewComment` 轻量重匹配）。 */
  readonly textHash: string;
  /** 标题块的去重目录锚点 ID（非标题块为 `undefined`）。 */
  readonly headingId?: string;
  /** 标题级别（`1..6`，非标题块为 `undefined`），供编辑态原位保真复用标题字号与字重。 */
  readonly headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
}

/** 列表块的视觉子类型（用于编辑态 1:1 映射阅读态左侧缩进基线）。 */
export type MarkdownListStyle = 'ordered' | 'unordered' | 'task';

/** 块级编辑态实时推导出的排版样式元信息（确保编辑态与阅读态字阶/块型一致，不随意缩放）。 */
export interface EditingBlockVisualMeta {
  readonly kind: MarkdownBlockKind;
  readonly headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  readonly listStyle?: MarkdownListStyle;
}

/** 单个列表块内的顶级列表项无损切片（供所见即所得编辑器实现 Typora 级单项原位展开）。 */
export interface MarkdownListItemSlice {
  /** `0-based` 顶级列表项下标。 */
  readonly itemIndex: number;
  /** 该顶级项（含其缩进续行与嵌套子列表）的原始 Markdown 源码切片，不含项间分隔换行。 */
  readonly raw: string;
  /** 紧随该项之后的原始换行分隔符（如 `'\n'` 或 `'\n\n'`），末项为空字符串。 */
  readonly separatorAfter: string;
  /** 列表风格分类（有序 / 无序 / 任务）。 */
  readonly listStyle: MarkdownListStyle;
  /** 有序列表该项在渲染态应展示的连续序号（非有序项为 `undefined`）。 */
  readonly displayNumber?: number;
}

/** 块级编辑态语义着色镜面片段（仅承载纯绘制样式类名，不改变字宽）。 */
export interface HighlightedEditorToken {
  readonly text: string;
  readonly styles: readonly string[];
}

/** 文档完整块级结构模型。 */
export interface ParsedMarkdownBlockDoc {
  readonly frontmatter: ParsedEditorFrontmatter | null;
  readonly blocks: readonly MarkdownBlockSlice[];
  readonly topBlocks: readonly TopLevelBlockMeta[];
  readonly headings: readonly TocHeading[];
  readonly lineEnding: '\n' | '\r\n';
  readonly trailingNewline: boolean;
  readonly leadingBlankLines: string;
}

function tMarkdownEditor(key: string): string {
  return String(
    rendererI18n.t(`markdownEditor.${key}`, {
      ns: 'rightSide',
      lng: getActiveRendererLocale(),
    }),
  );
}

/** Markdown 混合块类别到当前界面语言展示标签的只读映射表（通过 getter 实时跟随语种切换）。 */
export const BLOCK_KIND_LABELS: Readonly<Record<MarkdownBlockKind, string>> = Object.freeze({
  get heading() {
    return tMarkdownEditor('blockKinds.heading');
  },
  get paragraph() {
    return tMarkdownEditor('blockKinds.paragraph');
  },
  get list() {
    return tMarkdownEditor('blockKinds.list');
  },
  get table() {
    return tMarkdownEditor('blockKinds.table');
  },
  get blockquote() {
    return tMarkdownEditor('blockKinds.blockquote');
  },
  get alert() {
    return tMarkdownEditor('blockKinds.alert');
  },
  get code() {
    return tMarkdownEditor('blockKinds.code');
  },
  get math() {
    return tMarkdownEditor('blockKinds.math');
  },
  get hr() {
    return tMarkdownEditor('blockKinds.hr');
  },
});

// ==============================
// 导出解析、重组与大纲提取纯函数
// ==============================

const ATX_HEADING_RE = /^(#{1,6})\s+(.*)$/;
const SETEXT_UNDERLINE_RE = /^\s*(?:={2,}|-{2,})\s*$/;
const HR_LINE_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})\s*$/;
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;
const LIST_ITEM_RE = /^\s*(?:[-+*]|\d+[.)])\s+/;
const ORDERED_LIST_LINE_RE = /^(\s*)(\d+)([.)])(\s+)/;
const UNORDERED_LIST_LINE_RE = /^(\s*)([-+*])(\s+)/;
const TASK_LIST_LINE_RE = /^\s*[-+*]\s+\[[ xX]\]\s+/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const ALERT_FIRST_RE = /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+.*)?$/i;

/**
 * 将原始 Markdown 文本无损拆解为顶级块序列（Frontmatter 独立提取，不占段落号）。
 */
export function parseMarkdownToBlocks(markdown: string): ParsedMarkdownBlockDoc {
  const lineEnding: '\n' | '\r\n' =
    markdown.includes('\r\n') && !markdown.replace(/\r\n/g, '').includes('\n') ? '\r\n' : '\n';
  const trailingNewline = markdown.endsWith('\n');
  const normalized = markdown.replace(/\r\n/g, '\n');

  const extractedFm = extractEditorFrontmatter(normalized);
  const frontmatter = extractedFm ? extractedFm.frontmatter : null;
  const body = extractedFm ? extractedFm.body : normalized;
  const bodyStartLine = (extractedFm ? extractedFm.bodyStartLineOffset : 0) + 1;

  const leadingMatch = body.match(/^\n+/);
  const leadingBlankLines = leadingMatch ? leadingMatch[0] : '';
  const leadingOffset = leadingBlankLines ? leadingBlankLines.split('\n').length - 1 : 0;
  const trimmedBody = leadingBlankLines ? body.slice(leadingBlankLines.length) : body;

  if (!trimmedBody.trim()) {
    return {
      frontmatter,
      blocks: [],
      topBlocks: [],
      headings: [],
      lineEnding,
      trailingNewline,
      leadingBlankLines,
    };
  }

  const lines = trimmedBody.replace(/\n+$/, '').split('\n');
  const rawSegments: Array<{
    kind: MarkdownBlockKind;
    startIdx: number;
    endIdx: number;
    separatorLines: number;
  }> = [];

  let i = 0;
  const n = lines.length;

  while (i < n) {
    while (i < n && lines[i]!.trim() === '') i += 1;
    if (i >= n) break;

    const startIdx = i;
    const line = lines[i]!;
    const trimmed = line.trim();
    let kind: MarkdownBlockKind = 'paragraph';

    // 1. 围栏代码块（``` 或 ~~~）
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      kind = 'code';
      const marker = fenceMatch[1]!;
      const fenceChar = marker[0]!;
      const fenceLen = marker.length;
      i += 1;
      while (i < n) {
        const cur = lines[i]!.trim();
        if (
          cur.startsWith(fenceChar.repeat(fenceLen)) &&
          cur.replace(new RegExp(`\\${fenceChar}`, 'g'), '').trim() === ''
        ) {
          i += 1;
          break;
        }
        i += 1;
      }
    }
    // 2. 块级数学公式（$$ ... $$）
    else if (trimmed.startsWith('$$')) {
      kind = 'math';
      if (trimmed.length > 2 && trimmed.endsWith('$$')) {
        i += 1;
      } else {
        i += 1;
        while (i < n) {
          if (lines[i]!.trim().endsWith('$$')) {
            i += 1;
            break;
          }
          i += 1;
        }
      }
    }
    // 3. ATX 标题
    else if (ATX_HEADING_RE.test(trimmed)) {
      kind = 'heading';
      i += 1;
    }
    // 4. 水平分割线（避免误吃 Setext 标题下划线）
    else if (HR_LINE_RE.test(line)) {
      kind = 'hr';
      i += 1;
    }
    // 5. 引用块 / GFM Alert
    else if (/^\s*>/.test(line)) {
      kind = ALERT_FIRST_RE.test(line) ? 'alert' : 'blockquote';
      i += 1;
      while (i < n && /^\s*>/.test(lines[i]!)) {
        i += 1;
      }
    }
    // 6. GFM 表格（当前行含 | 且下一行匹配分隔符行）
    else if (line.includes('|') && i + 1 < n && TABLE_SEP_RE.test(lines[i + 1]!)) {
      kind = 'table';
      i += 2;
      while (i < n && lines[i]!.trim() !== '' && lines[i]!.includes('|')) {
        i += 1;
      }
    }
    // 7. 列表容器（有序 / 无序 / 任务列表，兼容缩进续行与单空行松散列表）
    else if (LIST_ITEM_RE.test(line)) {
      kind = 'list';
      i += 1;
      while (i < n) {
        const cur = lines[i]!;
        if (cur.trim() === '') {
          const nextNonEmpty = lines[i + 1];
          if (nextNonEmpty && (LIST_ITEM_RE.test(nextNonEmpty) || /^\s{2,}\S/.test(nextNonEmpty))) {
            i += 1;
            continue;
          }
          break;
        }
        if (LIST_ITEM_RE.test(cur) || /^\s{2,}\S/.test(cur)) {
          i += 1;
          continue;
        }
        if (
          ATX_HEADING_RE.test(cur.trim()) ||
          FENCE_OPEN_RE.test(cur) ||
          /^\s*>/.test(cur) ||
          HR_LINE_RE.test(cur) ||
          cur.trim().startsWith('$$')
        ) {
          break;
        }
        i += 1;
      }
    }
    // 8. Setext 标题或普通自然段
    else {
      if (i + 1 < n && SETEXT_UNDERLINE_RE.test(lines[i + 1]!)) {
        kind = 'heading';
        i += 2;
      } else {
        kind = 'paragraph';
        i += 1;
        while (i < n) {
          const cur = lines[i]!;
          const curTrimmed = cur.trim();
          if (curTrimmed === '') break;
          if (
            ATX_HEADING_RE.test(curTrimmed) ||
            FENCE_OPEN_RE.test(cur) ||
            /^\s*>/.test(cur) ||
            LIST_ITEM_RE.test(cur) ||
            HR_LINE_RE.test(cur) ||
            curTrimmed.startsWith('$$') ||
            (cur.includes('|') && i + 1 < n && TABLE_SEP_RE.test(lines[i + 1]!))
          ) {
            break;
          }
          i += 1;
        }
      }
    }

    const endIdx = i - 1;
    let separatorLines = 0;
    while (i < n && lines[i]!.trim() === '') {
      separatorLines += 1;
      i += 1;
    }
    rawSegments.push({ kind, startIdx, endIdx, separatorLines });
  }

  const headings: TocHeading[] = [];
  const slugCounts = new Map<string, number>();

  const blocks: MarkdownBlockSlice[] = rawSegments.map((seg, idx) => {
    const blockIndex = idx + 1;
    const raw = lines.slice(seg.startIdx, seg.endIdx + 1).join('\n');
    const separatorAfter =
      idx === rawSegments.length - 1
        ? ''
        : '\n'.repeat(Math.max(1, seg.separatorLines + 1));
    const approxStartLine = bodyStartLine + leadingOffset + seg.startIdx;
    const approxEndLine = bodyStartLine + leadingOffset + seg.endIdx;
    const plain = stripSyntaxForHash(raw);
    const textHash = computeBlockTextHash(plain);

    let headingId: string | undefined;
    let headingLevel: 1 | 2 | 3 | 4 | 5 | 6 | undefined;
    if (seg.kind === 'heading') {
      const parsedHeading = parseHeadingLine(raw);
      if (parsedHeading) {
        headingLevel = Math.min(6, Math.max(1, parsedHeading.level)) as 1 | 2 | 3 | 4 | 5 | 6;
        if (parsedHeading.level <= 4 && parsedHeading.text) {
          const base = slugifyHeading(parsedHeading.text);
          const seen = slugCounts.get(base) ?? 0;
          slugCounts.set(base, seen + 1);
          headingId = seen === 0 ? base : `${base}-${seen + 1}`;
          headings.push({
            id: headingId,
            level: parsedHeading.level as 1 | 2 | 3 | 4,
            text: parsedHeading.text,
          });
        }
      }
    }

    return {
      id: `md-block-${blockIndex}-${textHash}`,
      blockIndex,
      kind: seg.kind,
      raw,
      separatorAfter,
      approxStartLine,
      approxEndLine,
      textHash,
      headingId,
      headingLevel,
    };
  });

  const topBlocks: TopLevelBlockMeta[] = blocks.map((block) => {
    const plain = stripSyntaxForHash(block.raw);
    return {
      blockIndex: block.blockIndex,
      nodeType: block.kind,
      textHash: block.textHash,
      previewText: plain.slice(0, 120),
      approxStartLine: block.approxStartLine,
      approxEndLine: block.approxEndLine,
    };
  });

  return {
    frontmatter,
    blocks,
    topBlocks,
    headings,
    lineEnding,
    trailingNewline,
    leadingBlankLines,
  };
}

/**
 * 将块级模型无损拼装回完整 Markdown 文本（未修改块逐字节原样输出）。
 */
export function assembleMarkdownFromBlocks(doc: ParsedMarkdownBlockDoc): string {
  const fmPrefix = doc.frontmatter ? serializeFrontmatterBlock(doc.frontmatter) : '';
  const body = doc.blocks
    .map((block, idx) => {
      const sep = idx < doc.blocks.length - 1 ? block.separatorAfter || '\n\n' : '';
      return `${block.raw}${sep}`;
    })
    .join('');

  let combined = `${fmPrefix}${doc.leadingBlankLines}${body}`;
  if (doc.trailingNewline && combined.length > 0 && !combined.endsWith('\n')) {
    combined += '\n';
  }
  return doc.lineEnding === '\r\n' ? combined.replace(/\n/g, '\r\n') : combined;
}

/**
 * 更新指定块的原始 Markdown 源码并返回重新组装后的完整文档字符串。
 *
 * @remarks
 * - 若 `nextRaw` 被清空（纯空白），自动移除该块；
 * - 若 `nextRaw` 与原块源码完全一致，直接返回原文档重组结果（上层据此保持零 `onChange`）；
 * - 若 `nextRaw` 包含空行拆出多个新块，重组后再经 {@link parseMarkdownToBlocks} 自动拆块生效。
 */
export function replaceBlockRawInDoc(
  doc: ParsedMarkdownBlockDoc,
  blockIndex: number,
  nextRaw: string,
): string {
  const cleaned = nextRaw.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
  const nextBlocks = doc.blocks
    .map((block) => (block.blockIndex === blockIndex ? { ...block, raw: cleaned } : block))
    .filter((block) => block.raw.trim().length > 0);
  return assembleMarkdownFromBlocks({
    ...doc,
    blocks: nextBlocks,
  });
}

/**
 * 在指定块之后插入一个新块并返回重组后的完整 Markdown 字符串（传入 `0` 则插入文档开头）。
 */
export function insertBlockAfterInDoc(
  doc: ParsedMarkdownBlockDoc,
  afterBlockIndex: number,
  newRaw: string,
): { readonly markdown: string; readonly insertedBlockIndex: number } {
  const cleaned = newRaw.replace(/\r\n/g, '\n').trim() || tMarkdownEditor('newParagraph');
  const insertAt = Math.min(Math.max(0, afterBlockIndex), doc.blocks.length);
  const placeholder: MarkdownBlockSlice = {
    id: `md-block-new-${insertAt + 1}`,
    blockIndex: insertAt + 1,
    kind: 'paragraph',
    raw: cleaned,
    separatorAfter: insertAt < doc.blocks.length ? '\n\n' : '',
    approxStartLine: 1,
    approxEndLine: 1,
    textHash: computeBlockTextHash(cleaned),
  };

  const nextBlocks = [...doc.blocks];
  if (insertAt > 0 && !nextBlocks[insertAt - 1]!.separatorAfter) {
    nextBlocks[insertAt - 1] = { ...nextBlocks[insertAt - 1]!, separatorAfter: '\n\n' };
  }
  nextBlocks.splice(insertAt, 0, placeholder);

  return {
    markdown: assembleMarkdownFromBlocks({ ...doc, blocks: nextBlocks }),
    insertedBlockIndex: insertAt + 1,
  };
}

/**
 * 从块级模型提取文档大纲（`headings`）与只读 Frontmatter 供顶栏 `DocumentTocPopover` 展示。
 */
export function extractDocumentMetaFromBlocks(doc: ParsedMarkdownBlockDoc): MarkdownDocumentMeta {
  return {
    frontmatter: toReadonlyFrontmatter(doc.frontmatter),
    headings: doc.headings,
  };
}

/**
 * 检测一段列表源码的视觉子类型（有序 / 无序 / 任务列表），供编辑态复刻阅读态左侧缩进基线。
 */
export function detectListStyle(raw: string): MarkdownListStyle {
  const firstLine = raw.replace(/\r\n/g, '\n').split('\n')[0] ?? '';
  if (TASK_LIST_LINE_RE.test(firstLine)) return 'task';
  if (ORDERED_LIST_LINE_RE.test(firstLine)) return 'ordered';
  return 'unordered';
}

/**
 * 将单个列表块源码无损拆分为顶级列表项切片序列（保留嵌套子列表、续行与空行分隔符，重组逐字节保真）。
 */
export function splitListBlockIntoTopItems(raw: string): readonly MarkdownListItemSlice[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];
  const lines = normalized.split('\n');
  const firstLine = lines[0] ?? '';
  if (!LIST_ITEM_RE.test(firstLine)) return [];

  const baseIndent = firstLine.length - firstLine.trimStart().length;
  const segments: Array<{
    startIdx: number;
    endIdx: number;
    separatorLines: number;
    listStyle: MarkdownListStyle;
    parsedNumber?: number;
  }> = [];

  let i = 0;
  const n = lines.length;
  let activeFenceChar = '';
  let activeFenceLen = 0;

  while (i < n) {
    const startIdx = i;
    const startLine = lines[i]!;
    const listStyle = detectListStyle(startLine);
    const orderedMatch = startLine.match(ORDERED_LIST_LINE_RE);
    const parsedNumber = orderedMatch ? Number.parseInt(orderedMatch[2]!, 10) : undefined;
    i += 1;

    while (i < n) {
      const cur = lines[i]!;
      const curTrimmed = cur.trim();

      if (activeFenceChar) {
        if (
          curTrimmed.startsWith(activeFenceChar.repeat(activeFenceLen)) &&
          curTrimmed.replace(new RegExp(`\\${activeFenceChar}`, 'g'), '').trim() === ''
        ) {
          activeFenceChar = '';
          activeFenceLen = 0;
        }
        i += 1;
        continue;
      }

      const fenceMatch = cur.match(FENCE_OPEN_RE);
      if (fenceMatch) {
        const marker = fenceMatch[1]!;
        activeFenceChar = marker[0]!;
        activeFenceLen = marker.length;
        i += 1;
        continue;
      }

      if (curTrimmed === '') {
        let lookahead = i;
        while (lookahead < n && lines[lookahead]!.trim() === '') {
          lookahead += 1;
        }
        if (lookahead < n) {
          const nextLine = lines[lookahead]!;
          const nextIndent = nextLine.length - nextLine.trimStart().length;
          if (nextIndent <= baseIndent && LIST_ITEM_RE.test(nextLine)) {
            break;
          }
        }
        i += 1;
        continue;
      }

      const curIndent = cur.length - cur.trimStart().length;
      if (curIndent <= baseIndent && LIST_ITEM_RE.test(cur)) {
        break;
      }
      i += 1;
    }

    let endIdx = i - 1;
    while (endIdx > startIdx && lines[endIdx]!.trim() === '') {
      endIdx -= 1;
    }
    while (i < n && lines[i]!.trim() === '') {
      i += 1;
    }
    // endIdx 与下一项起始行 i 之间的精确空行数（0 表示紧凑列表 '\n'，1 表示单空行松散列表 '\n\n'）
    const blankLinesBetween = i < n ? Math.max(0, i - endIdx - 1) : 0;
    segments.push({
      startIdx,
      endIdx,
      separatorLines: blankLinesBetween,
      listStyle,
      parsedNumber,
    });
  }

  let runningOrderedNumber: number | undefined;
  return segments.map((seg, idx) => {
    const itemRaw = lines.slice(seg.startIdx, seg.endIdx + 1).join('\n');
    const separatorAfter =
      idx === segments.length - 1 ? '' : '\n'.repeat(Math.max(1, seg.separatorLines + 1));
    let displayNumber: number | undefined;
    if (seg.listStyle === 'ordered') {
      if (runningOrderedNumber === undefined) {
        runningOrderedNumber = seg.parsedNumber ?? 1;
      } else {
        runningOrderedNumber += 1;
      }
      displayNumber = runningOrderedNumber;
    } else {
      runningOrderedNumber = undefined;
    }
    return {
      itemIndex: idx,
      raw: itemRaw,
      separatorAfter,
      listStyle: seg.listStyle,
      displayNumber,
    };
  });
}

/**
 * 将顶级列表项切片序列重新组装为完整列表块源码（未改动项 100% 逐字节保真）。
 */
export function assembleListItemsToRaw(items: readonly MarkdownListItemSlice[]): string {
  return items
    .map((item, idx) => {
      const sep = idx < items.length - 1 ? item.separatorAfter || '\n' : '';
      return `${item.raw}${sep}`;
    })
    .join('');
}

/**
 * 替换列表块内指定顶级项的源码并重组回完整列表块源码；若该项被清空则自动移除。
 */
export function replaceListItemInRaw(
  listRaw: string,
  itemIndex: number,
  nextItemRaw: string,
): string {
  const items = splitListBlockIntoTopItems(listRaw);
  if (itemIndex < 0 || itemIndex >= items.length) {
    return nextItemRaw.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
  }
  const cleaned = nextItemRaw.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
  const nextItems = items
    .map((item) => (item.itemIndex === itemIndex ? { ...item, raw: cleaned } : item))
    .filter((item) => item.raw.trim().length > 0);
  return assembleListItemsToRaw(nextItems);
}

/**
 * 为只读展示用的连续列表项片段构建渲染源码：若片段首项为有序项且渲染序号与源码首字不同（例如 `1. ` 实为第 3 项），
 * 仅在预览字符串中调整首行序号以保证 `<ol start>` 渲染准确，绝不改动真实文档源码。
 */
export function buildListSlicePreviewMarkdown(items: readonly MarkdownListItemSlice[]): string {
  if (items.length === 0) return '';
  const adjusted = items.map((item, idx) => {
    if (idx === 0 && item.listStyle === 'ordered' && item.displayNumber !== undefined) {
      const firstLineEnd = item.raw.indexOf('\n');
      const firstLine = firstLineEnd === -1 ? item.raw : item.raw.slice(0, firstLineEnd);
      const rest = firstLineEnd === -1 ? '' : item.raw.slice(firstLineEnd);
      const replaced = firstLine.replace(
        ORDERED_LIST_LINE_RE,
        (_, indent: string, _num: string, punct: string, space: string) =>
          `${indent}${item.displayNumber}${punct}${space}`,
      );
      if (replaced !== firstLine) {
        return { ...item, raw: `${replaced}${rest}` };
      }
    }
    return item;
  });
  return assembleListItemsToRaw(adjusted);
}

/**
 * 根据正在编辑的块源码实时推导当前视觉块类别与标题级别，确保标题与各类块在编辑态保持原有大小与排版语义。
 */
export function detectEditingBlockVisualMeta(
  raw: string,
  fallbackKind: MarkdownBlockKind,
): EditingBlockVisualMeta {
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const firstLine = (lines[0] ?? '').trim();
  if (!firstLine) {
    return {
      kind: fallbackKind,
      listStyle: fallbackKind === 'list' ? 'unordered' : undefined,
    };
  }

  const parsedHeading = parseHeadingLine(normalized);
  if (parsedHeading) {
    return {
      kind: 'heading',
      headingLevel: Math.min(6, Math.max(1, parsedHeading.level)) as 1 | 2 | 3 | 4 | 5 | 6,
    };
  }
  if (FENCE_OPEN_RE.test(lines[0] ?? '')) return { kind: 'code' };
  if (firstLine.startsWith('$$')) return { kind: 'math' };
  if (HR_LINE_RE.test(lines[0] ?? '') && lines.length === 1) return { kind: 'hr' };
  if (ALERT_FIRST_RE.test(lines[0] ?? '')) return { kind: 'alert' };
  if (/^\s*>/.test(lines[0] ?? '')) return { kind: 'blockquote' };
  if ((lines[0] ?? '').includes('|') && lines.length >= 2 && TABLE_SEP_RE.test(lines[1] ?? '')) {
    return { kind: 'table' };
  }
  if (LIST_ITEM_RE.test(lines[0] ?? '')) {
    return { kind: 'list', listStyle: detectListStyle(normalized) };
  }
  if (UNORDERED_LIST_LINE_RE.test(lines[0] ?? '')) {
    return { kind: 'list', listStyle: 'unordered' };
  }
  return { kind: 'paragraph' };
}

/**
 * 将编辑态原始 Markdown 源码切片为无重叠的语义着色片段（严格只做纯绘制着色，绝不改变字符宽度）。
 */
export function buildHighlightedEditorTokens(raw: string): HighlightedEditorToken[] {
  if (!raw) return [];
  const spans = draftMarkdownSpans(raw);
  if (spans.length === 0) {
    return [{ text: raw, styles: [] }];
  }

  const boundarySet = new Set<number>([0, raw.length]);
  for (const span of spans) {
    const start = Math.max(0, Math.min(span.start, raw.length));
    const end = Math.max(start, Math.min(span.end, raw.length));
    if (end > start) {
      boundarySet.add(start);
      boundarySet.add(end);
    }
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const tokens: HighlightedEditorToken[] = [];

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i]!;
    const end = boundaries[i + 1]!;
    if (end <= start) continue;
    const styles: string[] = [];
    for (const span of spans) {
      if (span.start <= start && span.end >= end && !styles.includes(span.style)) {
        styles.push(span.style);
      }
    }
    tokens.push({ text: raw.slice(start, end), styles });
  }
  return tokens;
}

function parseHeadingLine(raw: string): { level: number; text: string } | null {
  const lines = raw.split('\n');
  const firstLine = lines[0] ?? '';
  const atx = firstLine.trim().match(ATX_HEADING_RE);
  if (atx) {
    return {
      level: atx[1]!.length,
      text: atx[2]!.replace(/\s+#+\s*$/, '').trim(),
    };
  }
  const secondLine = lines[1]?.trim() ?? '';
  if (SETEXT_UNDERLINE_RE.test(secondLine)) {
    return {
      level: secondLine.startsWith('=') ? 1 : 2,
      text: firstLine.trim(),
    };
  }
  return null;
}

function stripSyntaxForHash(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

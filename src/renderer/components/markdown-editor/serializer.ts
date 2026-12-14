/**
 * `[Renderer]` Markdown 混合块级所见即所得编辑器双向序列化与块级锚点引擎（`design/0055`）。
 *
 * @remarks
 * 本模块为纯 TypeScript 无 DOM 实现，负责：
 * 1. 无损剥离与还原文档顶部 YAML Frontmatter（保留原注释、空行与键值顺序）；
 * 2. 识别并解析 GFM 5 类 Alerts、围栏代码块（含 lang/meta/mermaid）、块级与行内 KaTeX 公式（沿用单 `$` 金额防误判规则）、
 *    GFM 表格、任务列表、工作区图片，以及不透明原始 HTML/MDX 块（`import`/`export`/JSX）；
 * 3. **未修改块字节级保真**：每个顶级块在解析时记录 `rawSource` 与归一化语义指纹 `originFingerprint`，
 *    序列化时若该块语义未变化则原样输出 `rawSource`，避免全篇产生无意义 Git Diff 噪音或丢失复杂 MDX 语法；
 * 4. 顶级内容块（`1-based`）序号、估算源码行范围与轻量文本哈希提取，供左侧段落号轨道与原地批注卡片防漂移重匹配。
 */

import type { JSONContent } from '@tiptap/core';
import {
  slugifyHeading,
  type FrontmatterEntry,
  type MarkdownAlertKind,
  type ParsedFrontmatter,
  type TocHeading,
} from '@/components/markdown';
import type { PendingReviewComment } from '@/stores/workspace.store';

// ==============================
// 导出数据结构契约
// ==============================

export interface ParsedEditorFrontmatter {
  /** 原始完整 Frontmatter 文本（含首尾 `---` 及紧随其后的分隔空行），用于未修改时字节级原样输出。 */
  readonly rawBlock: string;
  /** 不含首尾 `---` 的原始 YAML 正文。 */
  readonly raw: string;
  /** 结构化键值条目（兼容 `FrontmatterCard` 展示与编辑）。 */
  readonly entries: readonly FrontmatterEntry[];
  /** 用户是否在 UI 中编辑过 Frontmatter；未编辑时始终原样写回 `rawBlock`。 */
  readonly modified?: boolean;
}

export interface TopLevelBlockMeta {
  /** 1-based 顶级内容块序号（与左侧段落号轨道 `1, 2, 3…` 严格一致）。 */
  readonly blockIndex: number;
  /** ProseMirror 节点类型名（如 `paragraph`、`heading`、`bulletList`、`verdorAlert` 等）。 */
  readonly nodeType: string;
  /** 块内纯文本轻量防漂移哈希（FNV-1a 32 位十六进制）。 */
  readonly textHash: string;
  /** 块内前 120 字符纯文本预览（用于辅助匹配与可访问性提示）。 */
  readonly previewText: string;
  /** 估算源码起始行（1-based；新插入块无映射时为 0）。 */
  readonly approxStartLine: number;
  /** 估算源码结束行（1-based；新插入块无映射时为 0）。 */
  readonly approxEndLine: number;
}

export interface ParseMarkdownEditorResult {
  readonly frontmatter: ParsedEditorFrontmatter | null;
  readonly doc: JSONContent;
  readonly topBlocks: readonly TopLevelBlockMeta[];
  readonly headings: readonly TocHeading[];
  readonly trailingNewline: boolean;
  /** 原始换行符风格（`\r\n` 或 `\n`），写回时自动还原。 */
  readonly lineEnding: '\n' | '\r\n';
}

export interface MatchedBlockComments {
  /** 按 `1-based` `blockIndex` 分组的原地批注卡片。 */
  readonly byBlockIndex: ReadonlyMap<number, readonly PendingReviewComment[]>;
  /** 原段落已被删除且无法按指纹/引文找回的批注（仍保留在底部 `<PendingReview />` 坞中）。 */
  readonly orphaned: readonly PendingReviewComment[];
}

// ==============================
// 导出轻量哈希与辅助函数
// ==============================

/** 计算文本的轻量确定性 FNV-1a 32 位十六进制哈希（用于段落批注编辑期防漂移对齐）。 */
export function computeBlockTextHash(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** 从 ProseMirror JSON 节点递归提取纯文本。 */
export function extractNodePlainText(node: JSONContent | null | undefined): string {
  if (!node) return '';
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'verdorMathBlock' || node.type === 'verdorInlineMath') {
    return typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
  }
  if (node.type === 'verdorRawBlock') {
    return typeof node.attrs?.raw === 'string' ? node.attrs.raw : '';
  }
  if (node.type === 'verdorImage') {
    const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
    const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
    return alt || src;
  }
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';
  return node.content.map(extractNodePlainText).join(isContainerBlock(node.type) ? '\n' : '');
}

function isContainerBlock(type?: string): boolean {
  return (
    type === 'doc' ||
    type === 'blockquote' ||
    type === 'verdorAlert' ||
    type === 'bulletList' ||
    type === 'orderedList' ||
    type === 'taskList' ||
    type === 'listItem' ||
    type === 'taskItem' ||
    type === 'table' ||
    type === 'tableRow'
  );
}

/** 从 ProseMirror `doc` 提取顶级内容块元数据（严格对应左侧段落号 `1, 2, 3…`）。 */
export function extractTopLevelBlocksFromDoc(doc: JSONContent): TopLevelBlockMeta[] {
  const children = Array.isArray(doc.content) ? doc.content : [];
  return children.map((node, idx) => {
    const plain = extractNodePlainText(node).replace(/\s+/g, ' ').trim();
    const startLine = typeof node.attrs?.approxStartLine === 'number' ? node.attrs.approxStartLine : 0;
    const endLine = typeof node.attrs?.approxEndLine === 'number' ? node.attrs.approxEndLine : startLine;
    return {
      blockIndex: idx + 1,
      nodeType: node.type ?? 'paragraph',
      textHash: computeBlockTextHash(plain),
      previewText: plain.slice(0, 120),
      approxStartLine: startLine,
      approxEndLine: endLine,
    };
  });
}

/** 从 ProseMirror `doc` 实时提取 H1–H4 目录大纲（供 `DocumentTocPopover` 同步刷新）。 */
export function extractHeadingsFromDoc(doc: JSONContent): TocHeading[] {
  const children = Array.isArray(doc.content) ? doc.content : [];
  const headings: TocHeading[] = [];
  const slugCounts = new Map<string, number>();

  for (const node of children) {
    if (node.type !== 'heading') continue;
    const level = Number(node.attrs?.level ?? 1);
    if (level < 1 || level > 4) continue;
    const text = extractNodePlainText(node).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const base = slugifyHeading(text);
    const seen = slugCounts.get(base) ?? 0;
    slugCounts.set(base, seen + 1);
    headings.push({
      id: seen === 0 ? base : `${base}-${seen + 1}`,
      level: level as 1 | 2 | 3 | 4,
      text,
    });
  }
  return headings;
}

/**
 * 将当前文件的待发段落批注与文档最新顶级块做轻量防漂移对齐：
 * 1. 若原 `endBlock` 存在且 `blockTextHash` 匹配（或未提供哈希），直接定位；
 * 2. 若因上方增删段落导致块号漂移，按 `blockTextHash` 或 `quoteText` 子串重匹配目标块；
 * 3. 若段落已被整段删除，归入 `orphaned` 以便底部 `<PendingReview />` 仍完整保留。
 */
export function matchCommentsToBlocks(
  comments: readonly PendingReviewComment[],
  blocks: readonly TopLevelBlockMeta[],
): MatchedBlockComments {
  const map = new Map<number, PendingReviewComment[]>();
  const orphaned: PendingReviewComment[] = [];

  for (const comment of comments) {
    if (comment.anchorKind !== 'paragraph') continue;
    const targetIdx = comment.endBlock ?? comment.startBlock ?? 1;
    const directBlock = blocks[targetIdx - 1];
    let resolvedIndex: number | null = null;

    if (
      directBlock &&
      (!comment.blockTextHash || directBlock.textHash === comment.blockTextHash)
    ) {
      resolvedIndex = directBlock.blockIndex;
    } else if (comment.blockTextHash) {
      const byHash = blocks.find((b) => b.textHash === comment.blockTextHash);
      if (byHash) {
        resolvedIndex = byHash.blockIndex;
      }
    }

    if (resolvedIndex === null && comment.quoteText?.trim()) {
      const needle = comment.quoteText.replace(/\s+/g, ' ').trim().slice(0, 60);
      if (needle) {
        const byQuote = blocks.find((b) => b.previewText.includes(needle));
        if (byQuote) {
          resolvedIndex = byQuote.blockIndex;
        }
      }
    }

    if (resolvedIndex === null && !comment.blockTextHash && directBlock) {
      resolvedIndex = directBlock.blockIndex;
    }

    if (resolvedIndex !== null) {
      const list = map.get(resolvedIndex) ?? [];
      list.push(comment);
      map.set(resolvedIndex, list);
    } else {
      orphaned.push(comment);
    }
  }

  return { byBlockIndex: map, orphaned };
}

// ==============================
// 核心解析：Markdown -> ProseMirror JSONContent
// ==============================

interface RawBlockSlice {
  readonly raw: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly separatorBefore: string;
}

const ALERT_HEADER_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+(.+))?\s*$/i;
const FENCE_OPEN_RE = /^([ \t]{0,3})(`{3,}|~{3,})([^\n]*)$/;
const HEADING_RE = /^[ \t]{0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const HR_RE = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const TASK_ITEM_RE = /^([ \t]*)[-*+][ \t]+\[([ xX])\][ \t]+(.*)$/;
const BULLET_ITEM_RE = /^([ \t]*)[-*+][ \t]+(.*)$/;
const ORDERED_ITEM_RE = /^([ \t]*)(\d+)\.[ \t]+(.*)$/;
const MDX_ESM_RE = /^(?:import|export)\s+/;
const HTML_OPEN_TAG_RE = /^<([A-Za-z][A-Za-z0-9._-]*)(\s[^>]*)?(\/?)>[ \t]*$/;
const HTML_COMMENT_OPEN_RE = /^<!--/;

/** 将完整 Markdown 文本解析为 TipTap/ProseMirror 文档模型与块级元数据。 */
export function parseMarkdownToEditorDoc(rawInput: string): ParseMarkdownEditorResult {
  const lineEnding: '\n' | '\r\n' = rawInput.includes('\r\n') ? '\r\n' : '\n';
  const normalized = rawInput.replace(/\r\n/g, '\n');
  const trailingNewline = normalized.endsWith('\n');

  let body = normalized;
  let lineOffset = 0;
  let frontmatter: ParsedEditorFrontmatter | null = null;

  const extractedFm = extractEditorFrontmatter(normalized);
  if (extractedFm) {
    frontmatter = extractedFm.frontmatter;
    body = extractedFm.body;
    lineOffset = extractedFm.bodyStartLineOffset;
  }

  const rawSlices = segmentTopLevelBlocks(body, lineOffset);
  const content: JSONContent[] = [];

  for (const slice of rawSlices) {
    const node = parseSingleTopLevelBlock(slice);
    const fingerprint = computeNodeSemanticFingerprint(node);
    const attrs = {
      ...(node.attrs ?? {}),
      rawSource: slice.raw,
      originFingerprint: fingerprint,
      separatorBefore: slice.separatorBefore,
      approxStartLine: slice.startLine,
      approxEndLine: slice.endLine,
    };
    content.push({ ...node, attrs });
  }

  if (content.length === 0) {
    content.push({
      type: 'paragraph',
      attrs: {
        rawSource: '',
        originFingerprint: computeNodeSemanticFingerprint({ type: 'paragraph' }),
        separatorBefore: '',
        approxStartLine: lineOffset + 1,
        approxEndLine: lineOffset + 1,
      },
    });
  }

  const doc: JSONContent = { type: 'doc', content };
  return {
    frontmatter,
    doc,
    topBlocks: extractTopLevelBlocksFromDoc(doc),
    headings: extractHeadingsFromDoc(doc),
    trailingNewline,
    lineEnding,
  };
}

/** 将 TipTap/ProseMirror 文档模型与可选 Frontmatter 无损序列化回 Markdown 文本。 */
export function serializeEditorDocToMarkdown(
  doc: JSONContent,
  frontmatter: ParsedEditorFrontmatter | null,
  options: {
    readonly trailingNewline?: boolean;
    readonly lineEnding?: '\n' | '\r\n';
  } = {},
): string {
  const children = Array.isArray(doc.content) ? doc.content : [];
  const parts: string[] = [];

  // 若文档仅包含唯一空段落且无 Frontmatter 且原始无内容，返回空串
  const isSingleEmptyDoc =
    children.length === 1 &&
    children[0]?.type === 'paragraph' &&
    (!children[0].content || children[0].content.length === 0) &&
    children[0].attrs?.rawSource === '';

  if (!isSingleEmptyDoc) {
    for (let i = 0; i < children.length; i += 1) {
      const node = children[i];
      if (!node) continue;
      const serialized = serializeTopLevelNode(node);
      if (i === 0) {
        parts.push(serialized);
      } else {
        const sep =
          typeof node.attrs?.separatorBefore === 'string' && node.attrs.separatorBefore.length > 0
            ? node.attrs.separatorBefore
            : '\n\n';
        parts.push(sep + serialized);
      }
    }
  }

  let bodyText = parts.join('');
  let output = '';

  if (frontmatter) {
    const fmBlock = serializeFrontmatterBlock(frontmatter);
    output = bodyText ? `${fmBlock}${bodyText}` : fmBlock.replace(/\n+$/, '\n');
  } else {
    output = bodyText;
  }

  if (options.trailingNewline && output.length > 0 && !output.endsWith('\n')) {
    output += '\n';
  } else if (options.trailingNewline === false && output.endsWith('\n')) {
    output = output.replace(/\n+$/, '');
  }

  if (options.lineEnding === '\r\n') {
    return output.replace(/\n/g, '\r\n');
  }
  return output;
}

/** 将结构化 Frontmatter 条目转换为标准 YAML 文本（未编辑时直接返回原始 `rawBlock`）。 */
export function serializeFrontmatterBlock(frontmatter: ParsedEditorFrontmatter): string {
  if (!frontmatter.modified && frontmatter.rawBlock) {
    return frontmatter.rawBlock;
  }
  const body = frontmatter.raw.trimEnd();
  if (!body) return '';
  return `---\n${body}\n---\n\n`;
}

/** 将 `ParsedEditorFrontmatter` 转换为兼容只读 `FrontmatterCard` 的 `ParsedFrontmatter`。 */
export function toReadonlyFrontmatter(fm: ParsedEditorFrontmatter | null): ParsedFrontmatter | null {
  if (!fm) return null;
  return { raw: fm.raw, entries: fm.entries };
}

// ==============================
// 私有实现：Frontmatter 剥离与顶级块切分
// ==============================

export function extractEditorFrontmatter(input: string): {
  readonly frontmatter: ParsedEditorFrontmatter;
  readonly body: string;
  readonly bodyStartLineOffset: number;
} | null {
  if (!input.startsWith('---\n')) return null;
  const lines = input.split('\n');
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i] ?? '')) {
      closeIdx = i;
      break;
    }
    if (i > 60) return null;
  }
  if (closeIdx <= 1) return null;

  const rawLines = lines.slice(1, closeIdx);
  const entries = parseYamlEntries(rawLines);
  if (!entries || entries.length === 0) return null;

  let bodyStartIdx = closeIdx + 1;
  while (bodyStartIdx < lines.length && (lines[bodyStartIdx] ?? '') === '') {
    bodyStartIdx += 1;
  }

  const rawBlock = lines.slice(0, bodyStartIdx).join('\n') + (bodyStartIdx < lines.length ? '\n' : '');
  const body = lines.slice(bodyStartIdx).join('\n');

  return {
    frontmatter: {
      rawBlock,
      raw: rawLines.join('\n'),
      entries,
      modified: false,
    },
    body,
    bodyStartLineOffset: bodyStartIdx,
  };
}

/** 轻量 YAML 标量与列表解析（与 `components/markdown/preprocessor.ts` 口径一致）。 */
export function parseYamlEntries(lines: readonly string[]): FrontmatterEntry[] | null {
  const entries: FrontmatterEntry[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1;
      continue;
    }
    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kvMatch) return null;
    const key = kvMatch[1].trim();
    const rawVal = kvMatch[2].trim();

    if (!rawVal) {
      const listItems: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const listMatch = /^\s+-\s+(.+)$/.exec(lines[j] ?? '');
        if (!listMatch) break;
        listItems.push(unquoteYaml(listMatch[1].trim()));
        j += 1;
      }
      if (listItems.length > 0) {
        entries.push({ key, value: listItems });
        i = j;
        continue;
      }
      entries.push({ key, value: '' });
      i += 1;
      continue;
    }

    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      const items = inner
        ? inner
            .split(',')
            .map((item) => unquoteYaml(item.trim()))
            .filter(Boolean)
        : [];
      entries.push({ key, value: items });
      i += 1;
      continue;
    }

    entries.push({ key, value: unquoteYaml(rawVal) });
    i += 1;
  }

  return entries;
}

function unquoteYaml(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function segmentTopLevelBlocks(body: string, lineOffset: number): RawBlockSlice[] {
  const trimmedTrailing = body.replace(/\n+$/, '');
  if (!trimmedTrailing.trim()) return [];
  const lines = trimmedTrailing.split('\n');
  const slices: RawBlockSlice[] = [];
  let i = 0;
  let pendingSeparator = '';

  const pushSlice = (startIdx: number, endIdx: number) => {
    slices.push({
      raw: lines.slice(startIdx, endIdx + 1).join('\n'),
      startLine: lineOffset + startIdx + 1,
      endLine: lineOffset + endIdx + 1,
      separatorBefore: slices.length === 0 ? '' : pendingSeparator || '\n\n',
    });
    pendingSeparator = '';
  };

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      let blankCount = 0;
      while (i < lines.length && !(lines[i] ?? '').trim()) {
        blankCount += 1;
        i += 1;
      }
      pendingSeparator = '\n'.repeat(blankCount + 1);
      continue;
    }

    const startIdx = i;

    // 1. Fenced code block (``` or ~~~)
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch && !(fenceMatch[2][0] === '`' && (fenceMatch[3] ?? '').includes('`'))) {
      const fenceChar = fenceMatch[2][0];
      const fenceLen = fenceMatch[2].length;
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i] ?? '')) {
        i += 1;
      }
      const endIdx = Math.min(i, lines.length - 1);
      pushSlice(startIdx, endIdx);
      i = endIdx + 1;
      continue;
    }

    // 2. Display math block ($$ ... $$)
    if (/^[ \t]{0,3}\$\$[ \t]*$/.test(line)) {
      i += 1;
      while (i < lines.length && !/^[ \t]{0,3}\$\$[ \t]*$/.test(lines[i] ?? '')) {
        i += 1;
      }
      const endIdx = Math.min(i, lines.length - 1);
      pushSlice(startIdx, endIdx);
      i = endIdx + 1;
      continue;
    }
    if (/^[ \t]{0,3}\$\$.+\$\$[ \t]*$/.test(line)) {
      pushSlice(startIdx, startIdx);
      i += 1;
      continue;
    }

    // 3. MDX import / export block
    if (MDX_ESM_RE.test(line)) {
      while (
        i + 1 < lines.length &&
        (lines[i + 1] ?? '').trim() !== '' &&
        (MDX_ESM_RE.test(lines[i + 1] ?? '') || /^[ \t]/.test(lines[i + 1] ?? '') || /^[\}\];]/.test(lines[i + 1] ?? ''))
      ) {
        i += 1;
      }
      pushSlice(startIdx, i);
      i += 1;
      continue;
    }

    // 4. HTML comment or raw HTML / JSX component block
    if (HTML_COMMENT_OPEN_RE.test(line.trim())) {
      while (i < lines.length && !(lines[i] ?? '').includes('-->')) {
        i += 1;
      }
      const endIdx = Math.min(i, lines.length - 1);
      pushSlice(startIdx, endIdx);
      i = endIdx + 1;
      continue;
    }
    const htmlOpen = HTML_OPEN_TAG_RE.exec(line.trim());
    if (htmlOpen) {
      const tagName = htmlOpen[1];
      const selfClosing = htmlOpen[3] === '/';
      if (!selfClosing && !line.includes(`</${tagName}>`)) {
        const closeTag = `</${tagName}>`;
        i += 1;
        while (i < lines.length && !(lines[i] ?? '').includes(closeTag)) {
          i += 1;
        }
        const endIdx = Math.min(i, lines.length - 1);
        pushSlice(startIdx, endIdx);
        i = endIdx + 1;
        continue;
      }
      pushSlice(startIdx, startIdx);
      i += 1;
      continue;
    }

    // 5. ATX Heading
    if (HEADING_RE.test(line)) {
      pushSlice(startIdx, startIdx);
      i += 1;
      continue;
    }

    // 6. Horizontal rule
    if (HR_RE.test(line)) {
      pushSlice(startIdx, startIdx);
      i += 1;
      continue;
    }

    // 7. Blockquote or GFM Alert
    if (/^[ \t]{0,3}>/.test(line)) {
      while (i + 1 < lines.length && /^[ \t]{0,3}>/.test(lines[i + 1] ?? '')) {
        i += 1;
      }
      pushSlice(startIdx, i);
      i += 1;
      continue;
    }

    // 8. GFM Table (header + separator row)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorRow(lines[i + 1] ?? '')
    ) {
      i += 1;
      while (i + 1 < lines.length && (lines[i + 1] ?? '').includes('|') && (lines[i + 1] ?? '').trim() !== '') {
        i += 1;
      }
      pushSlice(startIdx, i);
      i += 1;
      continue;
    }

    // 9. List block (task / bullet / ordered)
    const listKind = detectListLineKind(line);
    if (listKind) {
      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1] ?? '';
        if (!nextLine.trim()) {
          // 宽松列表检查：空行后紧跟缩进延续或同类列表项
          const afterBlank = lines[i + 2] ?? '';
          if (afterBlank && (/^[ \t]{2,}/.test(afterBlank) || detectListLineKind(afterBlank) === listKind)) {
            i += 1;
            continue;
          }
          break;
        }
        if (detectListLineKind(nextLine) || /^[ \t]{2,}/.test(nextLine)) {
          i += 1;
          continue;
        }
        break;
      }
      pushSlice(startIdx, i);
      i += 1;
      continue;
    }

    // 10. Standalone image paragraph `![alt](src)`
    if (/^[ \t]*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)[ \t]*$/.test(line)) {
      pushSlice(startIdx, startIdx);
      i += 1;
      continue;
    }

    // 11. Standard paragraph until blank line or next block opener
    while (i + 1 < lines.length) {
      const nextLine = lines[i + 1] ?? '';
      if (!nextLine.trim()) break;
      if (isTopLevelBlockOpener(nextLine, lines[i + 2])) break;
      i += 1;
    }
    pushSlice(startIdx, i);
    i += 1;
  }

  return slices;
}

function detectListLineKind(line: string): 'task' | 'bullet' | 'ordered' | null {
  if (TASK_ITEM_RE.test(line)) return 'task';
  if (BULLET_ITEM_RE.test(line)) return 'bullet';
  if (ORDERED_ITEM_RE.test(line)) return 'ordered';
  return null;
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c.trim()));
}

function isTopLevelBlockOpener(line: string, nextLine?: string): boolean {
  if (FENCE_OPEN_RE.test(line)) return true;
  if (/^[ \t]{0,3}\$\$/.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (/^[ \t]{0,3}>/.test(line)) return true;
  if (detectListLineKind(line) !== null) return true;
  if (MDX_ESM_RE.test(line)) return true;
  if (HTML_COMMENT_OPEN_RE.test(line.trim()) || HTML_OPEN_TAG_RE.test(line.trim())) return true;
  if (line.includes('|') && nextLine && isTableSeparatorRow(nextLine)) return true;
  return false;
}

// ==============================
// 单块解析：RawBlockSlice -> JSONContent
// ==============================

function parseSingleTopLevelBlock(slice: RawBlockSlice): JSONContent {
  const raw = slice.raw;
  const lines = raw.split('\n');
  const first = lines[0] ?? '';

  // 1. Code Fence
  const fenceMatch = FENCE_OPEN_RE.exec(first);
  if (fenceMatch && !(fenceMatch[2][0] === '`' && (fenceMatch[3] ?? '').includes('`'))) {
    const fenceChar = fenceMatch[2][0];
    const fenceLen = fenceMatch[2].length;
    const info = (fenceMatch[3] ?? '').trim();
    const spaceIdx = info.search(/\s/);
    const language = spaceIdx === -1 ? info : info.slice(0, spaceIdx);
    const meta = spaceIdx === -1 ? '' : info.slice(spaceIdx + 1).trim();
    const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
    const hasCloser = lines.length > 1 && closeRe.test(lines[lines.length - 1] ?? '');
    const codeBody = lines.slice(1, hasCloser ? lines.length - 1 : lines.length).join('\n');
    return {
      type: 'codeBlock',
      attrs: {
        language: language || null,
        meta,
        fenceChar,
        fenceLen,
      },
      content: codeBody ? [{ type: 'text', text: codeBody }] : [],
    };
  }

  // 2. Display Math Block ($$ ... $$)
  if (/^[ \t]{0,3}\$\$/.test(first)) {
    let latex = '';
    if (lines.length === 1) {
      latex = first.trim().replace(/^\$\$/, '').replace(/\$\$$/, '').trim();
    } else {
      const hasCloser = /^[ \t]{0,3}\$\$[ \t]*$/.test(lines[lines.length - 1] ?? '');
      latex = lines.slice(1, hasCloser ? lines.length - 1 : lines.length).join('\n');
    }
    return {
      type: 'verdorMathBlock',
      attrs: { latex },
    };
  }

  // 3. Opaque HTML / MDX Raw Block
  if (
    MDX_ESM_RE.test(first) ||
    HTML_COMMENT_OPEN_RE.test(first.trim()) ||
    HTML_OPEN_TAG_RE.test(first.trim())
  ) {
    return {
      type: 'verdorRawBlock',
      attrs: { raw },
    };
  }

  // 4. Heading
  const headingMatch = HEADING_RE.exec(first);
  if (headingMatch && lines.length === 1) {
    const level = headingMatch[1].length;
    const text = (headingMatch[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim();
    return {
      type: 'heading',
      attrs: { level },
      content: parseInlineMarkdown(text),
    };
  }

  // 5. Horizontal Rule
  if (HR_RE.test(first) && lines.length === 1) {
    return { type: 'horizontalRule' };
  }

  // 6. GFM Alert or Blockquote
  if (/^[ \t]{0,3}>/.test(first)) {
    const alertMatch = ALERT_HEADER_RE.exec(first.trim());
    if (alertMatch) {
      const kind = alertMatch[1].toLowerCase() as MarkdownAlertKind;
      const title = (alertMatch[2] ?? '').trim();
      const innerBody = lines
        .slice(1)
        .map((l) => l.replace(/^[ \t]{0,3}>[ \t]?/, ''))
        .join('\n')
        .trim();
      const innerNodes = innerBody
        ? segmentTopLevelBlocks(innerBody, slice.startLine).map(parseSingleTopLevelBlock)
        : [{ type: 'paragraph' }];
      return {
        type: 'verdorAlert',
        attrs: { kind, title },
        content: innerNodes.length > 0 ? innerNodes : [{ type: 'paragraph' }],
      };
    }

    const innerBody = lines.map((l) => l.replace(/^[ \t]{0,3}>[ \t]?/, '')).join('\n').trim();
    const innerNodes = innerBody
      ? segmentTopLevelBlocks(innerBody, slice.startLine).map(parseSingleTopLevelBlock)
      : [{ type: 'paragraph' }];
    return {
      type: 'blockquote',
      content: innerNodes.length > 0 ? innerNodes : [{ type: 'paragraph' }],
    };
  }

  // 7. GFM Table
  if (lines.length >= 2 && first.includes('|') && isTableSeparatorRow(lines[1] ?? '')) {
    const headerCells = splitTableRow(first);
    const sepCells = splitTableRow(lines[1] ?? '');
    const alignments = sepCells.map((cell) => {
      const t = cell.trim();
      if (t.startsWith(':') && t.endsWith(':')) return 'center';
      if (t.endsWith(':')) return 'right';
      if (t.startsWith(':')) return 'left';
      return null;
    });
    const rows: JSONContent[] = [
      {
        type: 'tableRow',
        content: headerCells.map((cell, idx) => ({
          type: 'tableHeader',
          attrs: { textAlign: alignments[idx] ?? null },
          content: [{ type: 'paragraph', content: parseInlineMarkdown(cell.trim()) }],
        })),
      },
    ];
    for (let r = 2; r < lines.length; r += 1) {
      const cells = splitTableRow(lines[r] ?? '');
      while (cells.length < headerCells.length) cells.push('');
      rows.push({
        type: 'tableRow',
        content: cells.slice(0, headerCells.length).map((cell, idx) => ({
          type: 'tableCell',
          attrs: { textAlign: alignments[idx] ?? null },
          content: [{ type: 'paragraph', content: parseInlineMarkdown(cell.trim()) }],
        })),
      });
    }
    return { type: 'table', content: rows };
  }

  // 8. Lists (task / bullet / ordered)
  const listKind = detectListLineKind(first);
  if (listKind) {
    return parseListBlock(lines, listKind);
  }

  // 9. Standalone image
  const imgMatch = /^[ \t]*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)[ \t]*$/.exec(raw.trim());
  if (imgMatch && lines.length === 1) {
    return {
      type: 'verdorImage',
      attrs: {
        alt: imgMatch[1] ?? '',
        src: imgMatch[2] ?? '',
        title: imgMatch[3] ?? '',
      },
    };
  }

  // 10. Paragraph (preserve soft line breaks cleanly)
  const content: JSONContent[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) {
      const prevLine = lines[idx - 1] ?? '';
      if (prevLine.endsWith('  ') || prevLine.endsWith('\\')) {
        content.push({ type: 'hardBreak' });
      } else {
        content.push({ type: 'text', text: '\n' });
      }
    }
    const cleaned = line.replace(/(?:  |\\)$/, '');
    content.push(...parseInlineMarkdown(cleaned));
  });

  return {
    type: 'paragraph',
    content: mergeAdjacentPlainText(content),
  };
}

function parseListBlock(lines: readonly string[], kind: 'task' | 'bullet' | 'ordered'): JSONContent {
  const items: JSONContent[] = [];
  let startNumber = 1;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (kind === 'task') {
      const m = TASK_ITEM_RE.exec(line);
      if (m) {
        const checked = m[2].toLowerCase() === 'x';
        const itemLines = [m[3]];
        while (i + 1 < lines.length && /^[ \t]{2,}/.test(lines[i + 1] ?? '')) {
          i += 1;
          itemLines.push((lines[i] ?? '').replace(/^[ \t]{2}/, ''));
        }
        items.push({
          type: 'taskItem',
          attrs: { checked },
          content: [{ type: 'paragraph', content: parseInlineMarkdown(itemLines.join('\n').trim()) }],
        });
        i += 1;
        continue;
      }
    } else if (kind === 'ordered') {
      const m = ORDERED_ITEM_RE.exec(line);
      if (m) {
        if (items.length === 0) startNumber = Math.max(1, Number(m[2]) || 1);
        const itemLines = [m[3]];
        while (i + 1 < lines.length && /^[ \t]{2,}/.test(lines[i + 1] ?? '')) {
          i += 1;
          itemLines.push((lines[i] ?? '').replace(/^[ \t]{2}/, ''));
        }
        items.push({
          type: 'listItem',
          content: [{ type: 'paragraph', content: parseInlineMarkdown(itemLines.join('\n').trim()) }],
        });
        i += 1;
        continue;
      }
    } else {
      const m = BULLET_ITEM_RE.exec(line);
      if (m) {
        const itemLines = [m[2]];
        while (i + 1 < lines.length && /^[ \t]{2,}/.test(lines[i + 1] ?? '')) {
          i += 1;
          itemLines.push((lines[i] ?? '').replace(/^[ \t]{2}/, ''));
        }
        items.push({
          type: 'listItem',
          content: [{ type: 'paragraph', content: parseInlineMarkdown(itemLines.join('\n').trim()) }],
        });
        i += 1;
        continue;
      }
    }

    // Fallback continuation line
    if (items.length > 0) {
      const lastItem = items[items.length - 1];
      if (lastItem?.content?.[0]) {
        lastItem.content[0].content = mergeAdjacentPlainText([
          ...(lastItem.content[0].content ?? []),
          { type: 'text', text: `\n${line.trim()}` },
        ]);
      }
    }
    i += 1;
  }

  if (kind === 'task') {
    return { type: 'taskList', content: items };
  }
  if (kind === 'ordered') {
    return { type: 'orderedList', attrs: { start: startNumber }, content: items };
  }
  return { type: 'bulletList', content: items };
}

function splitTableRow(row: string): string[] {
  let trimmed = row.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(cur);
      cur = '';
      continue;
    }
    cur += trimmed[i];
  }
  cells.push(cur);
  return cells;
}

// ==============================
// 行内 Markdown 解析（含金额 `$100` 防公式误判）
// ==============================

type MarkObj = { type: string; attrs?: Record<string, unknown> };

function parseInlineMarkdown(text: string, activeMarks: readonly MarkObj[] = []): JSONContent[] {
  if (!text) return [];
  const out: JSONContent[] = [];
  let plain = '';
  let i = 0;

  const flushPlain = () => {
    if (!plain) return;
    const node: JSONContent = { type: 'text', text: plain };
    if (activeMarks.length > 0) {
      node.marks = activeMarks.map((m) => (m.attrs ? { type: m.type, attrs: { ...m.attrs } } : { type: m.type }));
    }
    out.push(node);
    plain = '';
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped character (`\$`, `\*`, `\\`, etc.)
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|$~]/.test(text[i + 1] ?? '')) {
      plain += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code (`...`)
    if (ch === '`') {
      let ticks = 1;
      while (text[i + ticks] === '`') ticks += 1;
      const closer = '`'.repeat(ticks);
      const endIdx = text.indexOf(closer, i + ticks);
      if (endIdx !== -1) {
        flushPlain();
        const codeText = text.slice(i + ticks, endIdx);
        out.push({
          type: 'text',
          text: codeText,
          marks: [...activeMarks, { type: 'code' }],
        });
        i = endIdx + ticks;
        continue;
      }
    }

    // Inline math (`$...$`) with strict currency/env-var protection ($100, $50-$80, $HOME)
    if (ch === '$' && text[i + 1] !== '$' && text[i - 1] !== '\\') {
      const rest = text.slice(i + 1);
      const isCurrencyStart = /^\d[\d,.]*(?:\s|$|[-–—/+,.;:!?）)】，。；：！？]|(?:k|K|m|M|b|B|元|美元|刀)\b)/.test(
        rest,
      );
      if (!isCurrencyStart && rest.length > 0 && !/^\s/.test(rest)) {
        const closeIdx = findClosingInlineDollar(text, i + 1);
        if (closeIdx !== -1) {
          const inner = text.slice(i + 1, closeIdx);
          // 跳过明显像两个金额之间被误吞的片段（例如 `$50 - $80` 或结尾紧跟空白）
          if (inner.length > 0 && !/\s$/.test(inner) && !/^\d[\d,.]*\s*[-–—]\s*$/.test(inner)) {
            flushPlain();
            out.push({
              type: 'verdorInlineMath',
              attrs: { latex: inner },
            });
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    // Link `[label](url)`
    if (ch === '[') {
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          flushPlain();
          const label = text.slice(i + 1, closeBracket);
          const rawHref = text.slice(closeBracket + 2, closeParen).trim();
          const hrefMatch = /^(\S+)(?:\s+"([^"]*)")?$/.exec(rawHref);
          const href = hrefMatch ? hrefMatch[1] : rawHref;
          const nextMarks = [...activeMarks, { type: 'link', attrs: { href } }];
          out.push(...parseInlineMarkdown(label, nextMarks));
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold `**...**`
    if (ch === '*' && text[i + 1] === '*') {
      const endIdx = text.indexOf('**', i + 2);
      if (endIdx !== -1 && endIdx > i + 2) {
        flushPlain();
        out.push(...parseInlineMarkdown(text.slice(i + 2, endIdx), [...activeMarks, { type: 'bold' }]));
        i = endIdx + 2;
        continue;
      }
    }

    // Strike `~~...~~`
    if (ch === '~' && text[i + 1] === '~') {
      const endIdx = text.indexOf('~~', i + 2);
      if (endIdx !== -1 && endIdx > i + 2) {
        flushPlain();
        out.push(...parseInlineMarkdown(text.slice(i + 2, endIdx), [...activeMarks, { type: 'strike' }]));
        i = endIdx + 2;
        continue;
      }
    }

    // Italic `*...*`
    if (ch === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ') {
      const endIdx = text.indexOf('*', i + 1);
      if (endIdx !== -1 && endIdx > i + 1 && text[endIdx - 1] !== ' ') {
        flushPlain();
        out.push(...parseInlineMarkdown(text.slice(i + 1, endIdx), [...activeMarks, { type: 'italic' }]));
        i = endIdx + 1;
        continue;
      }
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return mergeAdjacentPlainText(out);
}

function findClosingInlineDollar(text: string, start: number): number {
  for (let j = start; j < text.length; j += 1) {
    if (text[j] === '\\') {
      j += 1;
      continue;
    }
    if (text[j] === '\n') return -1;
    if (text[j] === '$' && text[j + 1] !== '$') {
      return j;
    }
  }
  return -1;
}

function findMatchingBracket(text: string, openIdx: number): number {
  let depth = 0;
  for (let j = openIdx; j < text.length; j += 1) {
    if (text[j] === '\\') {
      j += 1;
      continue;
    }
    if (text[j] === '[') depth += 1;
    else if (text[j] === ']') {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function findClosingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let j = openIdx; j < text.length; j += 1) {
    if (text[j] === '\\') {
      j += 1;
      continue;
    }
    if (text[j] === '(') depth += 1;
    else if (text[j] === ')') {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function mergeAdjacentPlainText(nodes: readonly JSONContent[]): JSONContent[] {
  const merged: JSONContent[] = [];
  for (const node of nodes) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.type === 'text' &&
      node.type === 'text' &&
      !prev.marks?.length &&
      !node.marks?.length
    ) {
      prev.text = (prev.text ?? '') + (node.text ?? '');
      continue;
    }
    merged.push(node);
  }
  return merged;
}

// ==============================
// 序列化：ProseMirror JSONContent -> Markdown（未修改块字节级保真）
// ==============================

function computeNodeSemanticFingerprint(node: JSONContent): string {
  return computeBlockTextHash(serializeNodeContentOnly(node));
}

function serializeTopLevelNode(node: JSONContent): string {
  const rawSource = typeof node.attrs?.rawSource === 'string' ? node.attrs.rawSource : null;
  const originFp =
    typeof node.attrs?.originFingerprint === 'string' ? node.attrs.originFingerprint : null;

  if (rawSource !== null && originFp !== null) {
    const currentFp = computeNodeSemanticFingerprint(node);
    if (currentFp === originFp) {
      return rawSource;
    }
  }
  return serializeNodeContentOnly(node);
}

function serializeNodeContentOnly(node: JSONContent): string {
  switch (node.type) {
    case 'paragraph':
      return serializeInlineNodes(node.content ?? []);

    case 'heading': {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level ?? 1)));
      return `${'#'.repeat(level)} ${serializeInlineNodes(node.content ?? [])}`;
    }

    case 'horizontalRule':
      return '---';

    case 'codeBlock': {
      const lang = typeof node.attrs?.language === 'string' ? node.attrs.language.trim() : '';
      const meta = typeof node.attrs?.meta === 'string' ? node.attrs.meta.trim() : '';
      const fenceChar = node.attrs?.fenceChar === '~' ? '~' : '`';
      const body = extractNodePlainText(node);
      const minLen = Math.max(3, Number(node.attrs?.fenceLen ?? 3) || 3);
      const neededLen = body.includes(fenceChar.repeat(minLen)) ? minLen + 1 : minLen;
      const fence = fenceChar.repeat(neededLen);
      const header = [lang, meta].filter(Boolean).join(' ');
      return `${fence}${header}\n${body}\n${fence}`;
    }

    case 'verdorMathBlock': {
      const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
      return `$$\n${latex}\n$$`;
    }

    case 'verdorRawBlock':
      return typeof node.attrs?.raw === 'string' ? node.attrs.raw : '';

    case 'verdorImage': {
      const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
      const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
      const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
    }

    case 'verdorAlert': {
      const kind = String(node.attrs?.kind ?? 'note').toUpperCase();
      const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const header = title ? `> [!${kind}] ${title}` : `> [!${kind}]`;
      const bodyBlocks = (node.content ?? []).map((child) => serializeNodeContentOnly(child));
      const bodyLines = bodyBlocks
        .join('\n\n')
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'));
      return [header, ...bodyLines].join('\n');
    }

    case 'blockquote': {
      const bodyBlocks = (node.content ?? []).map((child) => serializeNodeContentOnly(child));
      return bodyBlocks
        .join('\n\n')
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    }

    case 'bulletList':
      return (node.content ?? [])
        .map((item) => serializeListItem(item, '- '))
        .join('\n');

    case 'orderedList': {
      const start = Math.max(1, Number(node.attrs?.start ?? 1) || 1);
      return (node.content ?? [])
        .map((item, idx) => serializeListItem(item, `${start + idx}. `))
        .join('\n');
    }

    case 'taskList':
      return (node.content ?? [])
        .map((item) => {
          const checked = Boolean(item.attrs?.checked);
          return serializeListItem(item, checked ? '- [x] ' : '- [ ] ');
        })
        .join('\n');

    case 'table':
      return serializeTableNode(node);

    default:
      return serializeInlineNodes(node.content ?? []);
  }
}

function serializeListItem(item: JSONContent, prefix: string): string {
  const indent = ' '.repeat(prefix.length);
  const blocks = (item.content ?? []).map((child) => serializeNodeContentOnly(child));
  const joined = blocks.join('\n\n');
  const lines = joined.split('\n');
  return lines.map((line, idx) => (idx === 0 ? `${prefix}${line}` : `${indent}${line}`)).join('\n');
}

function serializeTableNode(table: JSONContent): string {
  const rows = table.content ?? [];
  if (rows.length === 0) return '';
  const matrix = rows.map((row) =>
    (row.content ?? []).map((cell) => {
      const raw = (cell.content ?? [])
        .map((child) => serializeNodeContentOnly(child))
        .join('<br>')
        .replace(/\|/g, '\\|');
      const align = cell.attrs?.textAlign as string | null | undefined;
      return { text: raw, align };
    }),
  );
  const colCount = Math.max(...matrix.map((r) => r.length), 1);
  const header = matrix[0] ?? [];
  const headerRow = `| ${Array.from({ length: colCount }, (_, i) => header[i]?.text ?? '').join(' | ')} |`;
  const sepRow = `| ${Array.from({ length: colCount }, (_, i) => {
    const align = header[i]?.align;
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    if (align === 'left') return ':---';
    return '---';
  }).join(' | ')} |`;
  const bodyRows = matrix
    .slice(1)
    .map(
      (r) =>
        `| ${Array.from({ length: colCount }, (_, i) => r[i]?.text ?? '').join(' | ')} |`,
    );
  return [headerRow, sepRow, ...bodyRows].join('\n');
}

function serializeInlineNodes(nodes: readonly JSONContent[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      out += '  \n';
      continue;
    }
    if (node.type === 'verdorInlineMath') {
      const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
      out += `$${latex}$`;
      continue;
    }
    if (node.type === 'verdorImage') {
      const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
      const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
      const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      out += title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
      continue;
    }
    if (node.type === 'text') {
      let chunk = node.text ?? '';
      const marks = node.marks ?? [];
      const hasCode = marks.some((m) => m.type === 'code');
      if (hasCode) {
        const ticks = chunk.includes('`') ? '``' : '`';
        const pad = ticks.length > 1 && (chunk.startsWith('`') || chunk.endsWith('`')) ? ' ' : '';
        chunk = `${ticks}${pad}${chunk}${pad}${ticks}`;
      }
      for (const mark of marks) {
        if (mark.type === 'code') continue;
        if (mark.type === 'bold') chunk = `**${chunk}**`;
        else if (mark.type === 'italic') chunk = `*${chunk}*`;
        else if (mark.type === 'strike') chunk = `~~${chunk}~~`;
        else if (mark.type === 'link') {
          const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
          chunk = `[${chunk}](${href})`;
        }
      }
      out += chunk;
    }
  }
  return out;
}

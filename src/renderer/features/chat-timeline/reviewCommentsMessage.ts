/**
 * `[Renderer]` 用户消息中文档/代码审阅意见的确定性纯函数解析器（BUG 0176）。
 *
 * @remarks
 * 无需任何后端 Proto 或 SQLite Schema 变更，即可对以下全部来源的审阅用户消息做零误判结构化解析：
 * 1. 新版「发给对话框」与「直接发送」产出的规范 POSIX 相对路径审阅正文；
 * 2. 存量历史对话中被 `> [path]` + 无语言围栏代码块包裹的旧格式审阅消息；
 * 3. Windows 反斜杠与 POSIX 正斜杠混用的历史绝对路径（锚点从末尾定界，绝不被 `C:` 盘符冒号误截断）；
 * 4. 审阅正文后追加的用户自然语言附加指令（分离至 `extraPrompt` 继续走标准 Markdown 渲染）。
 */

import { tChat } from '@/entities/timeline/index';
import { normalizeReviewPath } from '@/stores/workspace/helpers';

// ==============================
// 导出结构化审阅消息数据契约
// ==============================

/** 审阅消息类别：纯文档段落审阅、纯代码行审阅或混合审阅。 */
export type ReviewCommentsKind = 'document' | 'code' | 'mixed';

/** 单条解析后的审阅批注条目。 */
export interface ParsedReviewCommentItem {
  /** 原始路径文本（保留用于路径解析与历史绝对路径映射）。 */
  readonly rawPath: string;
  /** 统一 POSIX `/` 分隔符后的归一化路径。 */
  readonly normalizedPath: string;
  /** 锚点类型：段落级（Markdown）或行级（源码/Diff）。 */
  readonly anchorKind: 'paragraph' | 'line';
  /** 段落起始编号（1 基，仅 `paragraph` 有效）。 */
  readonly startBlock?: number;
  /** 段落结束编号（1 基，仅 `paragraph` 有效）。 */
  readonly endBlock?: number;
  /** 起始行号（1 基；段落批注中为可选估算行号）。 */
  readonly startLine?: number;
  /** 结束行号（1 基；段落批注中为可选估算行号）。 */
  readonly endLine?: number;
  /** Diff 旧版删除侧标记（仅源码/Diff 旧版行批注有效）。 */
  readonly side?: 'deletions';
  /** 段落/划选原文摘录（剥离 `原文：「...」` 包装）。 */
  readonly quoteText?: string;
  /** 用户审阅意见正文（保留多行换行）。 */
  readonly comment: string;
}

/** 按规范化路径聚合后的单文件审阅分组。 */
export interface ParsedReviewFileGroup {
  /** 分组内首个条目的原始路径（交由 `formatProjectPathDisplay` / `openRightSideForFile` 解析）。 */
  readonly rawPath: string;
  /** 规范化后的 POSIX 路径（作为分组键）。 */
  readonly normalizedPath: string;
  /** 该文件下的全部审阅条目（按原发送顺序排列）。 */
  readonly items: readonly ParsedReviewCommentItem[];
}

/** 整条用户消息中提取出的结构化审阅载荷。 */
export interface ParsedReviewCommentsMessage {
  /** 审阅类别（决定卡片主标题文案）。 */
  readonly kind: ReviewCommentsKind;
  /** 按文件去重合并后的分组列表。 */
  readonly groups: readonly ParsedReviewFileGroup[];
  /** 全部审阅条目的总数（必然 `>= 1`）。 */
  readonly totalCount: number;
  /** 原始审阅纯文本（供「查看原文」与「复制原文」无损展示）。 */
  readonly rawText: string;
  /** 用户在审阅意见后附带的自然语言指令（无附加内容时为空串）。 */
  readonly extraPrompt: string;
}

// ==============================
// 导出确定性解析函数与格式化辅助
// ==============================

const REVIEW_HEADER_RE = /^请处理以下(代码)?审阅意见[：:][ \t]*$/;
const LEGACY_QUOTE_HEADER_RE = /^>[ \t]*\[[^\n]+\][ \t]*$/;
const LEGACY_FENCE_OPEN_RE = /^```(?:text|plaintext|markdown|md)?[ \t]*$/i;
const LEGACY_FENCE_CLOSE_RE = /^```[ \t]*$/;

// 锚点从行尾匹配，确保 Windows `C:\...` 盘符冒号绝不被误当作路径与锚点分隔符。
const PARAGRAPH_ITEM_RE =
  /^(.+?):§(\d+)(?:[–-]§?(\d+))?(?:（[^）]*）)?(?:\s*·\s*约\s*L(\d+)(?:[–-]L?(\d+))?)?$/;
const LINE_ITEM_RE =
  /^(.+?):L(\d+)(?:[–-]L?(\d+))?(?:（(旧版)）)?$/;
const QUOTE_EXCERPT_RE = /^原文[：:]「([\s\S]*)」$/;

/**
 * 格式化审阅条目的紧凑位置徽章文案（如 `§12 · 约 L45–L50` 或 `L9–L12 · 旧版`）。
 */
export function formatReviewAnchorBadge(item: ParsedReviewCommentItem): string {
  if (item.anchorKind === 'paragraph') {
    const startBlock = Math.max(1, item.startBlock ?? 1);
    const endBlock = Math.max(startBlock, item.endBlock ?? startBlock);
    const blockPart = startBlock === endBlock ? `§${startBlock}` : `§${startBlock}–§${endBlock}`;
    if (item.startLine && item.startLine > 0) {
      const endLine = item.endLine && item.endLine >= item.startLine ? item.endLine : item.startLine;
      const linePart =
        endLine === item.startLine
          ? tChat('review.approxLine', { line: item.startLine })
          : tChat('review.approxLineRange', { start: item.startLine, end: endLine });
      return `${blockPart} · ${linePart}`;
    }
    return blockPart;
  }
  const startLine = Math.max(1, item.startLine ?? 1);
  const endLine = item.endLine && item.endLine >= startLine ? item.endLine : startLine;
  const linePart = endLine === startLine ? `L${startLine}` : `L${startLine}–L${endLine}`;
  return item.side === 'deletions' ? `${linePart} · ${tChat('review.oldVersion')}` : linePart;
}

/**
 * 从用户消息正文中确定性解析审阅批注结构；若不符合审阅消息格式则返回 `null` 回退普通 Markdown。
 */
export function parseReviewCommentsMessage(text: string): ParsedReviewCommentsMessage | null {
  if (!text || !text.includes('审阅意见')) return null;

  const normalizedText = text.replace(/\r\n?/g, '\n');
  const lines = normalizedText.split('\n');
  const allItems: ParsedReviewCommentItem[] = [];
  const rawBlocks: string[] = [];

  let cursor = 0;
  while (cursor < lines.length) {
    while (cursor < lines.length && lines[cursor]!.trim() === '') {
      cursor += 1;
    }
    if (cursor >= lines.length) break;

    const block = tryConsumeLegacyFencedBlock(lines, cursor) ?? tryConsumePlainReviewBlock(lines, cursor);
    if (!block) break;

    allItems.push(...block.items);
    rawBlocks.push(block.rawText);
    cursor = block.nextIdx;
  }

  if (allItems.length === 0) return null;

  const extraPrompt = lines.slice(cursor).join('\n').trim();
  const groups = groupReviewItemsByFile(allItems);

  let hasParagraph = false;
  let hasLine = false;
  for (const item of allItems) {
    if (item.anchorKind === 'paragraph') hasParagraph = true;
    else hasLine = true;
  }
  const kind: ReviewCommentsKind =
    hasParagraph && hasLine ? 'mixed' : hasParagraph ? 'document' : 'code';

  return {
    kind,
    groups,
    totalCount: allItems.length,
    rawText: rawBlocks.join('\n\n').trim(),
    extraPrompt,
  };
}

// ==============================
// 私有逐行解析与文件分组辅助
// ==============================

interface ConsumedReviewBlock {
  readonly items: readonly ParsedReviewCommentItem[];
  readonly rawText: string;
  readonly nextIdx: number;
}

interface ParsedItemHeader {
  readonly rawPath: string;
  readonly normalizedPath: string;
  readonly anchorKind: 'paragraph' | 'line';
  readonly startBlock?: number;
  readonly endBlock?: number;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly side?: 'deletions';
}

function parseReviewItemHeaderLine(line: string): ParsedItemHeader | null {
  if (!line.startsWith('- ')) return null;
  const content = line.slice(2).trim();
  if (!content) return null;

  const paraMatch = PARAGRAPH_ITEM_RE.exec(content);
  if (paraMatch) {
    const rawPath = paraMatch[1]!.trim();
    const normalizedPath = normalizeReviewPath(rawPath);
    if (!normalizedPath) return null;
    const startBlock = Number.parseInt(paraMatch[2]!, 10);
    const endBlock = paraMatch[3] ? Number.parseInt(paraMatch[3], 10) : startBlock;
    const startLine = paraMatch[4] ? Number.parseInt(paraMatch[4], 10) : undefined;
    const endLine = paraMatch[5] ? Number.parseInt(paraMatch[5], 10) : startLine;
    return {
      rawPath,
      normalizedPath,
      anchorKind: 'paragraph',
      startBlock,
      endBlock: Math.max(startBlock, endBlock),
      ...(startLine !== undefined ? { startLine, endLine: Math.max(startLine, endLine ?? startLine) } : {}),
    };
  }

  const lineMatch = LINE_ITEM_RE.exec(content);
  if (lineMatch) {
    const rawPath = lineMatch[1]!.trim();
    const normalizedPath = normalizeReviewPath(rawPath);
    if (!normalizedPath) return null;
    const startLine = Number.parseInt(lineMatch[2]!, 10);
    const endLine = lineMatch[3] ? Number.parseInt(lineMatch[3], 10) : startLine;
    const isDeletions = lineMatch[4] === '旧版';
    return {
      rawPath,
      normalizedPath,
      anchorKind: 'line',
      startLine,
      endLine: Math.max(startLine, endLine),
      ...(isDeletions ? { side: 'deletions' as const } : {}),
    };
  }

  return null;
}

function finalizeReviewItem(
  header: ParsedItemHeader,
  bodyLines: readonly string[],
): ParsedReviewCommentItem | null {
  let quoteText: string | undefined;
  const commentLines: string[] = [];

  for (let i = 0; i < bodyLines.length; i += 1) {
    const rawLine = bodyLines[i]!;
    const stripped = rawLine.startsWith('  ') ? rawLine.slice(2) : rawLine.trimStart();
    if (
      i === 0 &&
      header.anchorKind === 'paragraph' &&
      quoteText === undefined
    ) {
      const qMatch = QUOTE_EXCERPT_RE.exec(stripped.trim());
      if (qMatch) {
        const extracted = qMatch[1]!.trim();
        if (extracted) {
          quoteText = extracted;
          continue;
        }
      }
    }
    commentLines.push(stripped);
  }

  const comment = commentLines.join('\n').trim();
  if (!comment) return null;

  return {
    rawPath: header.rawPath,
    normalizedPath: header.normalizedPath,
    anchorKind: header.anchorKind,
    ...(header.startBlock !== undefined ? { startBlock: header.startBlock } : {}),
    ...(header.endBlock !== undefined ? { endBlock: header.endBlock } : {}),
    ...(header.startLine !== undefined ? { startLine: header.startLine } : {}),
    ...(header.endLine !== undefined ? { endLine: header.endLine } : {}),
    ...(header.side ? { side: header.side } : {}),
    ...(quoteText ? { quoteText } : {}),
    comment,
  };
}

function parseReviewItemsFromLines(
  lines: readonly string[],
  startIdx: number,
  endIdx: number,
  stopAtTrailingNonItem: boolean,
): { readonly items: readonly ParsedReviewCommentItem[]; readonly consumedEndIdx: number } {
  const items: ParsedReviewCommentItem[] = [];
  let currentHeader: ParsedItemHeader | null = null;
  let currentBody: string[] = [];
  let idx = startIdx;

  const flushCurrent = (): boolean => {
    if (!currentHeader) return true;
    const built = finalizeReviewItem(currentHeader, currentBody);
    currentHeader = null;
    currentBody = [];
    if (!built) return false;
    items.push(built);
    return true;
  };

  while (idx < endIdx) {
    const line = lines[idx]!;
    const parsedHeader = parseReviewItemHeaderLine(line);
    if (parsedHeader) {
      if (!flushCurrent()) {
        return { items: [], consumedEndIdx: startIdx };
      }
      currentHeader = parsedHeader;
      idx += 1;
      continue;
    }

    if (currentHeader && line.startsWith('  ')) {
      currentBody.push(line);
      idx += 1;
      continue;
    }

    if (line.trim() === '') {
      // 探测空行之后是否仍属于当前多行批注（2 空格缩进）或下一条审阅项；否则视为审阅块结束。
      let lookahead = idx + 1;
      while (lookahead < endIdx && lines[lookahead]!.trim() === '') {
        lookahead += 1;
      }
      if (lookahead < endIdx) {
        const nextLine = lines[lookahead]!;
        if (currentHeader && nextLine.startsWith('  ')) {
          currentBody.push('');
          idx += 1;
          continue;
        }
        if (parseReviewItemHeaderLine(nextLine)) {
          idx = lookahead;
          continue;
        }
      }
      if (stopAtTrailingNonItem) {
        break;
      }
      idx += 1;
      continue;
    }

    if (stopAtTrailingNonItem) {
      break;
    }
    return { items: [], consumedEndIdx: startIdx };
  }

  if (!flushCurrent()) {
    return { items: [], consumedEndIdx: startIdx };
  }
  return { items, consumedEndIdx: idx };
}

function tryConsumeLegacyFencedBlock(
  lines: readonly string[],
  startIdx: number,
): ConsumedReviewBlock | null {
  let idx = startIdx;
  if (LEGACY_QUOTE_HEADER_RE.test(lines[idx]!)) {
    idx += 1;
    if (idx >= lines.length) return null;
  }
  if (!LEGACY_FENCE_OPEN_RE.test(lines[idx]!)) return null;
  const contentStart = idx + 1;

  let closeIdx = -1;
  for (let i = contentStart; i < lines.length; i += 1) {
    if (LEGACY_FENCE_CLOSE_RE.test(lines[i]!)) {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx <= contentStart) return null;

  let headerIdx = contentStart;
  while (headerIdx < closeIdx && lines[headerIdx]!.trim() === '') {
    headerIdx += 1;
  }
  if (headerIdx >= closeIdx || !REVIEW_HEADER_RE.test(lines[headerIdx]!)) {
    return null;
  }

  const { items } = parseReviewItemsFromLines(lines, headerIdx + 1, closeIdx, false);
  if (items.length === 0) return null;

  return {
    items,
    rawText: lines.slice(headerIdx, closeIdx).join('\n').trim(),
    nextIdx: closeIdx + 1,
  };
}

function tryConsumePlainReviewBlock(
  lines: readonly string[],
  startIdx: number,
): ConsumedReviewBlock | null {
  if (!REVIEW_HEADER_RE.test(lines[startIdx]!)) return null;
  const { items, consumedEndIdx } = parseReviewItemsFromLines(
    lines,
    startIdx + 1,
    lines.length,
    true,
  );
  if (items.length === 0) return null;

  return {
    items,
    rawText: lines.slice(startIdx, consumedEndIdx).join('\n').trim(),
    nextIdx: consumedEndIdx,
  };
}

function normalizeFileGroupKey(normalizedPath: string): string {
  return /^[A-Za-z]:\//.test(normalizedPath)
    ? normalizedPath.toLowerCase()
    : normalizedPath;
}

function groupReviewItemsByFile(
  items: readonly ParsedReviewCommentItem[],
): ParsedReviewFileGroup[] {
  const byKey = new Map<string, { rawPath: string; normalizedPath: string; items: ParsedReviewCommentItem[] }>();
  for (const item of items) {
    const key = normalizeFileGroupKey(item.normalizedPath);
    const existing = byKey.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      byKey.set(key, {
        rawPath: item.rawPath,
        normalizedPath: item.normalizedPath,
        items: [item],
      });
    }
  }
  return Array.from(byKey.values());
}

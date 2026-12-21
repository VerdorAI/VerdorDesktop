/**
 * `[Renderer]` 幽篁共享 Frontmatter 纯 TypeScript 确定性解析器（`BUG 0171`）。
 *
 * @remarks
 * 严守 `spec/0009` / `spec/0011` 零新增依赖约束，作为全仓唯一 Frontmatter 解析真源，
 * 供 `components/markdown/preprocessor.ts`、`components/markdown-editor/serializer.ts`
 * 与 `components/label-drag/editorDrop.ts` 共同复用：
 * - 兼容可选 UTF-8 BOM（`\uFEFF`）、`\r\n` 换行及分隔行尾随空白；
 * - 支持 YAML（`---` 起，`---` 或 `...` 闭）与 TOML（`+++ ... +++`），扫描上限 120 行；
 * - 完整支持对象数组（如 `relations:\n  - type: ...`）、嵌套映射、`|`/`>` 多行块标量、
 *   零缩进列表、多行流式数组/对象、Unicode/引号键名与空块；
 * - 流式未闭合或含普通正文段落的横线区块严格返回 `null` 回退原文，绝不吞字或误判 `<hr>`。
 */

import type { FrontmatterEntry, FrontmatterFormat, ParsedFrontmatter } from './types';

// ==============================
// 导出常量、提取结果契约与主入口
// ==============================

/** 最大向前扫描闭合分隔符的行数（覆盖大型知识库 Frontmatter，同时防止长文档误扫 `<hr>`）。 */
export const MAX_FRONTMATTER_SCAN_LINES = 120;

/** 共享 Frontmatter 提取结果（同时满足只读渲染剥离与编辑器字节级无损往返）。 */
export interface ExtractedFrontmatterDocument {
  /** 解析后的结构化 Frontmatter 元数据。 */
  readonly frontmatter: ParsedFrontmatter;
  /** 原始完整 Frontmatter 区块（含可选 BOM、首尾分隔行及紧随空行），供编辑器无损回写。 */
  readonly rawBlock: string;
  /** 剥离 Frontmatter 与紧随空行后的正文内容。 */
  readonly body: string;
  /** 正文在原始文档中的 0-based 起始行偏移量。 */
  readonly bodyStartLineOffset: number;
  /** 首行开启分隔符。 */
  readonly openDelimiter: '---' | '+++';
  /** 闭合行分隔符。 */
  readonly closeDelimiter: '---' | '...' | '+++';
}

/**
 * 提取并解析文档最顶部的合法 YAML / TOML Frontmatter。
 *
 * @param input - 原始 Markdown 文本（允许包含 `\r\n` 与开头 UTF-8 BOM `\uFEFF`）
 * @returns 合法闭合的 Frontmatter 提取结果；未命中、未闭合或非键值正文块返回 `null`
 */
export function extractFrontmatterDocument(input: string): ExtractedFrontmatterDocument | null {
  if (!input) return null;

  const bomPrefix = input.startsWith('\uFEFF') ? '\uFEFF' : '';
  const withoutBom = bomPrefix ? input.slice(1) : input;
  const normalized = withoutBom.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length < 2) return null;

  const firstLine = lines[0] ?? '';
  let format: FrontmatterFormat;
  let openDelimiter: '---' | '+++';
  let closePattern: RegExp;

  if (/^---[ \t]*$/.test(firstLine)) {
    format = 'yaml';
    openDelimiter = '---';
    closePattern = /^(---|\.\.\.)[ \t]*$/;
  } else if (/^\+\+\+[ \t]*$/.test(firstLine)) {
    format = 'toml';
    openDelimiter = '+++';
    closePattern = /^(\+\+\+)[ \t]*$/;
  } else {
    return null;
  }

  let closeIdx = -1;
  let closeDelimiter: '---' | '...' | '+++' = openDelimiter;
  const maxIdx = Math.min(lines.length - 1, MAX_FRONTMATTER_SCAN_LINES);
  for (let i = 1; i <= maxIdx; i += 1) {
    const match = closePattern.exec(lines[i] ?? '');
    if (match) {
      closeIdx = i;
      closeDelimiter = match[1] as '---' | '...' | '+++';
      break;
    }
  }
  if (closeIdx < 1) return null;

  const rawLines = lines.slice(1, closeIdx);
  const isPureEmptyBlock = rawLines.every((line) => line.trim().length === 0);

  let entries: FrontmatterEntry[] | null;
  if (isPureEmptyBlock) {
    // 仅当分隔符之间完全为空白（如 `---\n---` / `---\n\n---` / `+++\n+++`）时视为空 Frontmatter 块；
    // 若仅含 `# ...` 而无任何合法键值对，则拒绝误判，避免吞掉两道 `<hr>` 之间的 Markdown `# 标题`。
    entries = [];
  } else {
    entries =
      format === 'yaml'
        ? parseYamlFrontmatterEntries(rawLines)
        : parseTomlFrontmatterEntries(rawLines);
    if (!entries || entries.length === 0) return null;
  }

  let bodyStartIdx = closeIdx + 1;
  while (bodyStartIdx < lines.length && (lines[bodyStartIdx] ?? '') === '') {
    bodyStartIdx += 1;
  }

  const rawBlockBody =
    lines.slice(0, bodyStartIdx).join('\n') + (bodyStartIdx < lines.length ? '\n' : '');
  const body = lines.slice(bodyStartIdx).join('\n');

  return {
    frontmatter: {
      raw: rawLines.join('\n'),
      entries,
      format,
    },
    rawBlock: `${bomPrefix}${rawBlockBody}`,
    body,
    bodyStartLineOffset: bodyStartIdx,
    openDelimiter,
    closeDelimiter,
  };
}

/**
 * 解析 YAML Frontmatter 行数组为顶级键值条目。
 *
 * @remarks
 * 支持标量、引号/Unicode 键名、行内与多行流式数组/对象、零缩进与缩进列表、对象数组、
 * 嵌套映射及 `|`/`>` 块标量；若出现无法归属于任何键的顶层正文行则返回 `null`。
 */
export function parseYamlFrontmatterEntries(
  lines: readonly string[],
): FrontmatterEntry[] | null {
  const entries: FrontmatterEntry[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1;
      continue;
    }

    const kv = matchTopLevelYamlKey(line);
    if (!kv) {
      return null;
    }

    const { key, rawVal } = kv;
    const cleanedVal = stripUnquotedComment(rawVal).trim();

    // 1. 多行块标量（| / > / |- / >- / |+ / >+ / |2 等）
    const blockScalarMatch = /^([|>])(?:([+-])?(\d+)?|(\d+)?([+-])?)$/.exec(cleanedVal);
    if (blockScalarMatch) {
      const style = blockScalarMatch[1] as '|' | '>';
      const chomp = (blockScalarMatch[2] || blockScalarMatch[5] || '') as '' | '-' | '+';
      const { blockLines, nextIndex } = collectIndentedContinuationLines(lines, i + 1);
      const dedented = dedentLines(blockLines);
      const textValue = foldBlockScalarText(dedented, style, chomp);
      const rawBlockText = dedented.join('\n').trimEnd();
      entries.push(
        rawBlockText.includes('\n')
          ? { key, value: textValue, rawValue: rawBlockText }
          : { key, value: textValue },
      );
      i = nextIndex;
      continue;
    }

    // 2. 流式数组 `[...]`（支持单行与多行跨行）
    if (cleanedVal.startsWith('[')) {
      const { combined, nextIndex, closed } = collectBalancedFlowExpression(
        lines,
        i,
        cleanedVal,
        '[',
        ']',
      );
      if (closed) {
        const parsedFlow = parseYamlFlowArray(combined);
        entries.push(
          parsedFlow.isComplex
            ? { key, value: parsedFlow.items, rawValue: combined }
            : { key, value: parsedFlow.items },
        );
        i = nextIndex;
        continue;
      }
      // 未闭合流式数组：若为单行残缺则按原文降级保留，不误退回正文
      entries.push({ key, value: cleanedVal, rawValue: cleanedVal });
      i += 1;
      continue;
    }

    // 3. 流式对象 `{...}`（支持单行与多行跨行）
    if (cleanedVal.startsWith('{')) {
      const { combined, nextIndex } = collectBalancedFlowExpression(
        lines,
        i,
        cleanedVal,
        '{',
        '}',
      );
      entries.push({
        key,
        value: summarizeInlineObject(combined),
        rawValue: combined,
      });
      i = nextIndex;
      continue;
    }

    // 4. 空行内值：向后收集缩进子块或零缩进列表
    if (!cleanedVal) {
      const { childLines, nextIndex } = collectYamlKeyBlockLines(lines, i + 1);
      if (childLines.length === 0) {
        entries.push({ key, value: '' });
        i = nextIndex;
        continue;
      }

      const parsedChild = parseYamlNestedBlock(childLines);
      if (parsedChild.rawValue !== undefined) {
        entries.push({ key, value: parsedChild.value, rawValue: parsedChild.rawValue });
      } else {
        entries.push({ key, value: parsedChild.value });
      }
      i = nextIndex;
      continue;
    }

    // 5. 普通单行标量（检查是否存在更深缩进的普通多行续行）
    const { blockLines, nextIndex } = collectIndentedContinuationLines(lines, i + 1);
    if (blockLines.length > 0) {
      const dedentedCont = dedentLines(blockLines).map((l) => l.trim()).filter(Boolean);
      const scalarHead = unquoteScalar(cleanedVal);
      const merged = [scalarHead, ...dedentedCont].join(' ');
      const rawValue = [cleanedVal, ...dedentLines(blockLines)].join('\n').trimEnd();
      entries.push({ key, value: merged, rawValue });
      i = nextIndex;
      continue;
    }

    entries.push({ key, value: unquoteScalar(cleanedVal) });
    i += 1;
  }

  return entries;
}

/**
 * 解析 TOML Frontmatter（`+++ ... +++`）行数组为顶级键值条目。
 */
export function parseTomlFrontmatterEntries(
  lines: readonly string[],
): FrontmatterEntry[] | null {
  const entries: FrontmatterEntry[] = [];
  const tableBuckets = new Map<string, { summaries: string[]; rawLines: string[] }>();
  let activeTableKey: string | null = null;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      if (activeTableKey) {
        tableBuckets.get(activeTableKey)?.rawLines.push(line);
      }
      i += 1;
      continue;
    }

    // 表头 `[section]` 或数组表头 `[[array_of_tables]]`
    const tableMatch = /^(\[{1,2})\s*([A-Za-z0-9_.\-"'\s]+?)\s*(\]{1,2})\s*(?:#.*)?$/.exec(trimmed);
    if (tableMatch && tableMatch[1].length === tableMatch[3].length) {
      const rawTableName = tableMatch[2].trim();
      const topTable = unquoteScalar(rawTableName.split('.')[0]?.trim() ?? rawTableName);
      if (!topTable) return null;
      activeTableKey = topTable;
      let bucket = tableBuckets.get(topTable);
      if (!bucket) {
        bucket = { summaries: [], rawLines: [] };
        tableBuckets.set(topTable, bucket);
        entries.push({ key: topTable, value: '' });
      }
      bucket.rawLines.push(trimmed);
      i += 1;
      continue;
    }

    const kv = matchTomlKeyValue(trimmed);
    if (!kv) {
      return null;
    }

    const { key, rawVal } = kv;
    const { parsedValue, rawValueText, nextIndex, isComplex } = parseTomlValue(lines, i, rawVal);

    if (activeTableKey) {
      const bucket = tableBuckets.get(activeTableKey)!;
      const summaryVal = Array.isArray(parsedValue) ? parsedValue.join(', ') : parsedValue;
      bucket.summaries.push(`${key}: ${summaryVal}`);
      bucket.rawLines.push(`${key} = ${rawValueText}`);
      i = nextIndex;
      continue;
    }

    if (isComplex) {
      entries.push({ key, value: parsedValue, rawValue: rawValueText });
    } else {
      entries.push({ key, value: parsedValue });
    }
    i = nextIndex;
  }

  // 回填表头分组条目
  return entries.map((entry) => {
    const bucket = tableBuckets.get(entry.key);
    if (!bucket) return entry;
    const rawValue = bucket.rawLines.join('\n').trim();
    return {
      key: entry.key,
      value: bucket.summaries.length > 0 ? bucket.summaries : rawValue,
      rawValue,
    };
  });
}

/**
 * 按指定格式解析 Frontmatter 原始正文（供编辑器实时编辑同步摘要使用）。
 */
export function parseFrontmatterEntries(
  raw: string,
  format: FrontmatterFormat = 'yaml',
): FrontmatterEntry[] | null {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  return format === 'toml'
    ? parseTomlFrontmatterEntries(lines)
    : parseYamlFrontmatterEntries(lines);
}

// ==============================
// 私有 YAML 解析与防误判辅助
// ==============================

const DOUBLE_QUOTED_KEY_RE = /^"((?:[^"\\]|\\.)+)"[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/;
const SINGLE_QUOTED_KEY_RE = /^'((?:[^']|'')+)'[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/;
const BARE_YAML_KEY_RE =
  /^([A-Za-z0-9_\u00C0-\u024F\u4E00-\u9FFF./-][A-Za-z0-9_\u00C0-\u024F\u4E00-\u9FFF _./-]*?)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/;

function matchTopLevelYamlKey(
  line: string,
): { readonly key: string; readonly rawVal: string } | null {
  if (!line || /^[ \t]/.test(line)) return null;
  if (line.startsWith('- ') || line === '-') return null;

  const dq = DOUBLE_QUOTED_KEY_RE.exec(line);
  if (dq) {
    return { key: unescapeDoubleQuoted(dq[1]), rawVal: (dq[2] ?? '').trim() };
  }

  const sq = SINGLE_QUOTED_KEY_RE.exec(line);
  if (sq) {
    return { key: sq[1].replace(/''/g, "'"), rawVal: (sq[2] ?? '').trim() };
  }

  const bare = BARE_YAML_KEY_RE.exec(line);
  if (!bare) return null;

  const key = bare[1].trim();
  if (!key || key.length > 80) return null;
  if (/^[-.]+$/.test(key)) return null;
  if (key.includes('://')) return null;

  return { key, rawVal: (bare[2] ?? '').trim() };
}

function stripUnquotedComment(value: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote === '"') {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        if (value[i + 1] === "'") {
          i += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]!))) {
      return value.slice(0, i);
    }
  }
  return value;
}

function unescapeDoubleQuoted(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function unquoteScalar(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return unescapeDoubleQuoted(trimmed.slice(1, -1));
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function collectIndentedContinuationLines(
  lines: readonly string[],
  startIdx: number,
): { readonly blockLines: string[]; readonly nextIndex: number } {
  const collected: string[] = [];
  let idx = startIdx;

  while (idx < lines.length) {
    const line = lines[idx] ?? '';
    if (line.trim() === '') {
      collected.push(line);
      idx += 1;
      continue;
    }
    if (/^[ \t]+/.test(line)) {
      collected.push(line);
      idx += 1;
      continue;
    }
    break;
  }

  // 将末尾纯空行退回外层，避免吞掉下一键前的分隔空行
  while (collected.length > 0 && collected[collected.length - 1]!.trim() === '') {
    collected.pop();
    idx -= 1;
  }

  return { blockLines: collected, nextIndex: idx };
}

function collectYamlKeyBlockLines(
  lines: readonly string[],
  startIdx: number,
): { readonly childLines: string[]; readonly nextIndex: number } {
  const collected: string[] = [];
  let idx = startIdx;

  while (idx < lines.length) {
    const line = lines[idx] ?? '';
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      collected.push(line);
      idx += 1;
      continue;
    }
    // 缩进子行或零缩进 YAML 列表项（`- item` / `-`）均属于当前键
    if (/^[ \t]+/.test(line) || /^-(?:[ \t]+.*|[ \t]*)$/.test(line)) {
      collected.push(line);
      idx += 1;
      continue;
    }
    break;
  }

  while (
    collected.length > 0 &&
    (collected[collected.length - 1]!.trim() === '' ||
      collected[collected.length - 1]!.trim().startsWith('#'))
  ) {
    collected.pop();
    idx -= 1;
  }

  return { childLines: collected, nextIndex: idx };
}

function dedentLines(lines: readonly string[]): string[] {
  let minIndent = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (line.trim() === '') continue;
    const match = /^([ \t]*)/.exec(line);
    const indent = match ? match[1].length : 0;
    if (indent < minIndent) minIndent = indent;
  }
  if (!Number.isFinite(minIndent) || minIndent === 0) {
    return [...lines];
  }
  return lines.map((line) => (line.trim() === '' ? '' : line.slice(minIndent)));
}

function foldBlockScalarText(
  dedented: readonly string[],
  style: '|' | '>',
  chomp: '' | '-' | '+',
): string {
  let text: string;
  if (style === '|') {
    text = dedented.join('\n');
  } else {
    // 折叠块标量 `>`：相邻非空非缩进行以空格连接，空行保留为段落换行
    const out: string[] = [];
    for (let idx = 0; idx < dedented.length; idx += 1) {
      const curr = dedented[idx]!;
      if (curr === '') {
        out.push('\n');
        continue;
      }
      const prev = idx > 0 ? dedented[idx - 1]! : '';
      if (idx > 0 && prev !== '' && !/^[ \t]/.test(curr) && !/^[ \t]/.test(prev)) {
        out.push(' ', curr);
      } else if (idx > 0 && prev !== '') {
        out.push('\n', curr);
      } else {
        out.push(curr);
      }
    }
    text = out.join('');
  }

  return chomp === '+' ? text : text.trimEnd();
}

function collectBalancedFlowExpression(
  lines: readonly string[],
  startIdx: number,
  firstValue: string,
  openChar: '[' | '{',
  closeChar: ']' | '}',
): { readonly combined: string; readonly nextIndex: number; readonly closed: boolean } {
  const parts: string[] = [firstValue];
  let depth = 0;
  let quote: '"' | "'" | null = null;

  const scanText = (segment: string): boolean => {
    for (let c = 0; c < segment.length; c += 1) {
      const ch = segment[c]!;
      if (quote === '"') {
        if (ch === '\\') {
          c += 1;
          continue;
        }
        if (ch === '"') quote = null;
        continue;
      }
      if (quote === "'") {
        if (ch === "'") {
          if (segment[c + 1] === "'") {
            c += 1;
            continue;
          }
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === openChar) {
        depth += 1;
      } else if (ch === closeChar) {
        depth -= 1;
        if (depth <= 0) return true;
      }
    }
    return false;
  };

  if (scanText(firstValue)) {
    return { combined: firstValue, nextIndex: startIdx + 1, closed: true };
  }

  let idx = startIdx + 1;
  while (idx < lines.length) {
    const cleanedLine = stripUnquotedComment(lines[idx] ?? '').trim();
    parts.push(cleanedLine);
    idx += 1;
    if (scanText(cleanedLine)) {
      return { combined: parts.join('\n'), nextIndex: idx, closed: true };
    }
  }

  return { combined: parts.join('\n'), nextIndex: startIdx + 1, closed: false };
}

function splitTopLevelFlowItems(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let bracketDepth = 0;
  let braceDepth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        current += inner[i + 1]!;
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'") {
        if (inner[i + 1] === "'") {
          current += "'";
          i += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);

    if (ch === ',' && bracketDepth === 0 && braceDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) items.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) items.push(tail);
  return items;
}

function parseYamlFlowArray(combined: string): {
  readonly items: string[];
  readonly isComplex: boolean;
} {
  const trimmed = combined.trim();
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return { items: [], isComplex: false };

  const rawItems = splitTopLevelFlowItems(inner);
  let isComplex = combined.includes('\n');
  const items = rawItems.map((raw) => {
    if (raw.startsWith('{') || raw.startsWith('[')) {
      isComplex = true;
      return summarizeInlineObject(raw);
    }
    return unquoteScalar(raw);
  });

  return { items, isComplex };
}

function summarizeInlineObject(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function parseYamlNestedBlock(childLines: readonly string[]): {
  readonly value: string | readonly string[];
  readonly rawValue?: string;
} {
  const dedented = dedentLines(childLines);
  const nonEmpty = dedented.filter((line) => {
    const t = line.trim();
    return t.length > 0 && !t.startsWith('#');
  });

  if (nonEmpty.length === 0) {
    return { value: '' };
  }

  // 判断是否为列表块（首个有效子行以 `-` 开头）
  if (/^-(?:[ \t]+.*|[ \t]*)$/.test(nonEmpty[0]!)) {
    const groups: string[][] = [];
    for (const line of dedented) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (/^-(?:[ \t]+.*|[ \t]*)$/.test(line)) {
        groups.push([line]);
      } else if (groups.length > 0) {
        groups[groups.length - 1]!.push(line);
      } else {
        groups.push([line]);
      }
    }

    let isSimpleScalarList = true;
    const simpleItems: string[] = [];
    const complexSummaries: string[] = [];

    for (const group of groups) {
      const head = group[0]!;
      const headMatch = /^-(?:[ \t]+(.*)|[ \t]*)$/.exec(head);
      const headBody = stripUnquotedComment(headMatch?.[1] ?? '').trim();

      const looksLikeObjectHead =
        headBody.length > 0 &&
        !headBody.startsWith('"') &&
        !headBody.startsWith("'") &&
        /^[A-Za-z0-9_\u00C0-\u024F\u4E00-\u9FFF./-][A-Za-z0-9_\u00C0-\u024F\u4E00-\u9FFF _./-]*?[ \t]*:(?:[ \t]+.*|[ \t]*)$/.test(
          headBody,
        );

      if (group.length === 1 && headBody && !looksLikeObjectHead && !headBody.startsWith('{') && !headBody.startsWith('[')) {
        const scalar = unquoteScalar(headBody);
        simpleItems.push(scalar);
        complexSummaries.push(scalar);
      } else {
        isSimpleScalarList = false;
        const fields: string[] = [];
        if (headBody) {
          fields.push(headBody.replace(/\s+/g, ' '));
        }
        for (let idx = 1; idx < group.length; idx += 1) {
          const sub = stripUnquotedComment(group[idx]!).trim();
          if (sub) fields.push(sub.replace(/\s+/g, ' '));
        }
        complexSummaries.push(fields.join(' · ') || '—');
      }
    }

    if (isSimpleScalarList) {
      return { value: simpleItems };
    }
    return {
      value: complexSummaries,
      rawValue: dedented.join('\n').trimEnd(),
    };
  }

  // 嵌套映射或复杂多行结构：保留原始缩进结构并提炼首层紧凑摘要
  const summaryParts: string[] = [];
  for (const line of nonEmpty) {
    if (!/^[ \t]/.test(line)) {
      const cleaned = stripUnquotedComment(line).trim();
      if (cleaned) summaryParts.push(cleaned);
    }
    if (summaryParts.length >= 3) break;
  }

  return {
    value: summaryParts.join(' · ') || nonEmpty[0]!.trim(),
    rawValue: dedented.join('\n').trimEnd(),
  };
}

// ==============================
// 私有 TOML 解析辅助
// ==============================

const TOML_KV_RE =
  /^([A-Za-z0-9_.-]+|"[^"\n]+"|'[^'\n]+')[ \t]*=[ \t]*(.*)$/;

function matchTomlKeyValue(
  trimmedLine: string,
): { readonly key: string; readonly rawVal: string } | null {
  const match = TOML_KV_RE.exec(trimmedLine);
  if (!match) return null;
  return {
    key: unquoteScalar(match[1]),
    rawVal: match[2].trim(),
  };
}

function parseTomlValue(
  lines: readonly string[],
  startIdx: number,
  rawVal: string,
): {
  readonly parsedValue: string | readonly string[];
  readonly rawValueText: string;
  readonly nextIndex: number;
  readonly isComplex: boolean;
} {
  // 多行三引号字符串 `"""..."""` / `'''...'''`
  for (const triple of ['"""', "'''"] as const) {
    if (rawVal.startsWith(triple)) {
      const afterOpen = rawVal.slice(3);
      const sameLineClose = afterOpen.indexOf(triple);
      if (sameLineClose >= 0) {
        const inner = afterOpen.slice(0, sameLineClose);
        return {
          parsedValue: inner,
          rawValueText: inner,
          nextIndex: startIdx + 1,
          isComplex: inner.includes('\n'),
        };
      }
      const parts: string[] = afterOpen ? [afterOpen] : [];
      let idx = startIdx + 1;
      while (idx < lines.length) {
        const curr = lines[idx] ?? '';
        const closePos = curr.indexOf(triple);
        if (closePos >= 0) {
          parts.push(curr.slice(0, closePos));
          const text = parts.join('\n').trimEnd();
          return {
            parsedValue: text,
            rawValueText: text,
            nextIndex: idx + 1,
            isComplex: text.includes('\n'),
          };
        }
        parts.push(curr);
        idx += 1;
      }
      const fallback = parts.join('\n').trimEnd();
      return {
        parsedValue: fallback,
        rawValueText: fallback,
        nextIndex: startIdx + 1,
        isComplex: true,
      };
    }
  }

  const cleaned = stripUnquotedComment(rawVal).trim();

  // 数组 `[...]`（支持单行与多行）
  if (cleaned.startsWith('[')) {
    const { combined, nextIndex, closed } = collectBalancedFlowExpression(
      lines,
      startIdx,
      cleaned,
      '[',
      ']',
    );
    if (closed) {
      const parsed = parseYamlFlowArray(combined);
      return {
        parsedValue: parsed.items,
        rawValueText: combined,
        nextIndex,
        isComplex: parsed.isComplex,
      };
    }
  }

  // 内联表 `{ ... }`
  if (cleaned.startsWith('{')) {
    const { combined, nextIndex } = collectBalancedFlowExpression(
      lines,
      startIdx,
      cleaned,
      '{',
      '}',
    );
    return {
      parsedValue: summarizeInlineObject(combined),
      rawValueText: combined,
      nextIndex,
      isComplex: true,
    };
  }

  const scalar = unquoteScalar(cleaned);
  return {
    parsedValue: scalar,
    rawValueText: cleaned,
    nextIndex: startIdx + 1,
    isComplex: false,
  };
}

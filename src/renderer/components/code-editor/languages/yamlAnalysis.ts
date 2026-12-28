/**
 * `[Renderer]` YAML 层级深度与无引号标量语义分析（零 DOM 依赖）。
 *
 * @remarks
 * 供 `enhancers.ts` 的 `yaml-depth` 增强器在右侧源码编辑器与悬浮预览中共同复用（BUG 0143）：
 * - 基于映射键列栈追踪真实嵌套深度（兼容 2/4 空格缩进、`- key:` 列表内映射与多文档 `---`）；
 * - 支持接收 `contextPrefixLines`（完整文件在当前预览窗口之前的行），精准继承块标量状态与祖先栈；
 * - 即使在无前文的独立嵌套局部片段中，也能自动推断缩进步长并预填虚拟祖先栈，绝不重置层级色为 0；
 * - 依据 YAML 1.2 Core Schema 识别无引号标量（`bool` / `number` / `null` / `string`），弥补 Lezer
 *   `@codemirror/lang-yaml` 将未加引号值统一归为 `Literal` 导致缺乏类型区分的不足。
 */

// ==============================
// 导出 YAML 标量分类与层级分析接口
// ==============================

/** YAML 层级键名循环色阶数（对应 `.tok-depth-0` 至 `.tok-depth-3`）。 */
export const YAML_DEPTH_LEVELS = 4;

/** YAML 无引号标量值的语义分类。 */
export type YamlScalarKind = 'string' | 'number' | 'bool' | 'null';

/** 单份 YAML 文档或局部预览窗口的逐行层级分析结果（下标为 0-based 行索引）。 */
export interface YamlLineDepthAnalysis {
  /** 每行块级映射键的逻辑嵌套深度（0 为顶层，非键行或块标量内容为 `null`）。 */
  readonly keyDepthByLine: readonly (number | null)[];
  /** 每行所处的最近块级映射深度（用于行内 FlowMapping `{ a: 1 }` 累加层级）。 */
  readonly enclosingDepthByLine: readonly number[];
  /** 标记来自 `contextPrefixLines` 延续未闭合的块标量内容行，避免局部截取时误判为键或标量。 */
  readonly inPrefixBlockScalarByLine: readonly boolean[];
}

/** {@link analyzeYamlLineDepths} 的可选上下文配置。 */
export interface AnalyzeYamlLineDepthsOptions {
  /** 可选完整文件位于当前预览窗口之前的行集合，用于精确继承祖先层级栈与块标量状态。 */
  readonly contextPrefixLines?: readonly string[];
}

const YAML_BOOL_RE = /^(?:true|True|TRUE|false|False|FALSE)$/;
const YAML_NULL_RE = /^(?:null|Null|NULL|~)$/;
const YAML_NUMBER_RE =
  /^(?:[-+]?(?:0|[1-9][0-9_]*)|0o[0-7_]+|0x[0-9a-fA-F_]+|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;

/** 按 YAML 1.2 Core Schema 区分无引号标量值类型（布尔、空值、数值、纯文本字符串）。 */
export function classifyYamlPlainScalar(rawText: string): YamlScalarKind {
  const trimmed = rawText.trim();
  if (!trimmed) return 'string';
  if (YAML_BOOL_RE.test(trimmed)) return 'bool';
  if (YAML_NULL_RE.test(trimmed)) return 'null';
  if (YAML_NUMBER_RE.test(trimmed)) return 'number';
  return 'string';
}

/**
 * 逐行计算 YAML 文档或局部预览窗口中每个映射键的真实嵌套深度。
 *
 * @param lines - 当前文档或预览窗口的文本行数组
 * @param options - 可选前文上下文行集合（用于局部预览精确衔接完整文件层级）
 * @returns 逐行键深度、外层映射深度及前文块标量延续标记
 */
export function analyzeYamlLineDepths(
  lines: readonly string[],
  options?: AnalyzeYamlLineDepthsOptions,
): YamlLineDepthAnalysis {
  const prefixLines = options?.contextPrefixLines ?? [];
  const colStack: number[] = [];
  let blockScalarIndent: number | null = null;
  let fromPrefixBlockScalar = false;

  // 1. 先扫描完整文件的前置上下文行，重建进入预览窗口时的精确列栈与块标量状态
  for (const rawLine of prefixLines) {
    const step = advanceLineState(rawLine, colStack, blockScalarIndent, true);
    blockScalarIndent = step.blockScalarIndent;
  }
  fromPrefixBlockScalar = blockScalarIndent !== null;

  const hasPrefixContext = prefixLines.length > 0;
  let seededVirtualAncestors = hasPrefixContext;
  const inferredIndentUnit = hasPrefixContext ? 2 : inferYamlIndentUnit(lines);

  const keyDepthByLine: Array<number | null> = new Array(lines.length).fill(null);
  const enclosingDepthByLine: number[] = new Array(lines.length).fill(0);
  const inPrefixBlockScalarByLine: boolean[] = new Array(lines.length).fill(false);

  // 2. 扫描当前窗口每一行，记录块键真实深度与外层上下文深度
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed) {
      enclosingDepthByLine[i] = Math.max(0, colStack.length - 1);
      if (fromPrefixBlockScalar && blockScalarIndent !== null) {
        inPrefixBlockScalarByLine[i] = true;
      }
      continue;
    }

    const leadingSpaces = countLeadingIndent(rawLine);
    if (blockScalarIndent !== null) {
      if (leadingSpaces > blockScalarIndent) {
        enclosingDepthByLine[i] = Math.max(0, colStack.length - 1);
        if (fromPrefixBlockScalar) {
          inPrefixBlockScalarByLine[i] = true;
        }
        continue;
      }
      // 已回退到块标量外层，退出块标量模式
      blockScalarIndent = null;
      fromPrefixBlockScalar = false;
    }

    if (trimmed.startsWith('#')) {
      enclosingDepthByLine[i] = Math.max(0, colStack.length - 1);
      continue;
    }

    if (leadingSpaces === 0 && (trimmed === '---' || trimmed === '...' || trimmed.startsWith('--- '))) {
      colStack.length = 0;
      enclosingDepthByLine[i] = 0;
      continue;
    }

    const parsedKey = parseYamlBlockKeyLine(rawLine, leadingSpaces);
    if (parsedKey) {
      // 无前文上下文的独立嵌套局部片段：依据首键缩进预填虚拟祖先列，防止层级色被重置为 0
      if (!seededVirtualAncestors && colStack.length === 0 && parsedKey.anchorIndent > 0) {
        for (let col = 0; col < parsedKey.anchorIndent; col += inferredIndentUnit) {
          colStack.push(col);
        }
      }
      seededVirtualAncestors = true;

      while (colStack.length > 0 && colStack[colStack.length - 1]! >= parsedKey.keyCol) {
        colStack.pop();
      }
      colStack.push(parsedKey.keyCol);
      const depth = colStack.length - 1;
      keyDepthByLine[i] = depth;
      enclosingDepthByLine[i] = depth;

      if (parsedKey.startsBlockScalar) {
        blockScalarIndent = parsedKey.anchorIndent;
        fromPrefixBlockScalar = false;
      }
      continue;
    }

    // 纯序列项 `- |` / `- >` 也可能开启块标量
    if (SEQUENCE_BLOCK_SCALAR_RE.test(rawLine)) {
      blockScalarIndent = leadingSpaces;
      fromPrefixBlockScalar = false;
    }
    enclosingDepthByLine[i] = Math.max(0, colStack.length - 1);
  }

  return {
    keyDepthByLine,
    enclosingDepthByLine,
    inPrefixBlockScalarByLine,
  };
}

// ==============================
// 私有缩进推断与键行解析辅助
// ==============================

interface ParsedYamlBlockKeyLine {
  /** 行首缩进列（序列项 `- key:` 时为 `-` 的列位置，用于块标量退出判据与虚拟祖先对齐）。 */
  readonly anchorIndent: number;
  /** 键名起始列位置（同级 `- name:` 与后续兄弟 `uses:` 的 `keyCol` 严格对齐）。 */
  readonly keyCol: number;
  /** 该键值对是否以 `|` / `>` 等块标量头开启多行正文。 */
  readonly startsBlockScalar: boolean;
}

const YAML_BLOCK_KEY_RE =
  /^([ \t]*)((?:-[ \t]+)*)(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\n]|'')*'|[^:\s#[\]{},][^:\n]*?)([ \t]*):(?=[ \t]|$)(.*)$/;
const BLOCK_SCALAR_AFTER_COLON_RE = /^[ \t]*(?:&[^\s]+[ \t]+|![^\s]+[ \t]+)*[|>][+-]?[1-9]?(?:[ \t]+#.*|[ \t]*)$/;
const SEQUENCE_BLOCK_SCALAR_RE = /^[ \t]*-[ \t]+[|>][+-]?[1-9]?(?:[ \t]+#.*|[ \t]*)$/;

function countLeadingIndent(line: string): number {
  let cols = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charCodeAt(i);
    if (ch === 32) cols += 1;
    else if (ch === 9) cols += 2;
    else break;
  }
  return cols;
}

function parseYamlBlockKeyLine(
  line: string,
  leadingSpaces: number,
): ParsedYamlBlockKeyLine | null {
  const match = YAML_BLOCK_KEY_RE.exec(line);
  if (!match) return null;
  const dashPrefix = match[2] ?? '';
  const afterColon = match[4] ?? '';
  const keyCol = leadingSpaces + dashPrefix.length;
  return {
    anchorIndent: leadingSpaces,
    keyCol,
    startsBlockScalar: BLOCK_SCALAR_AFTER_COLON_RE.test(afterColon),
  };
}

function advanceLineState(
  rawLine: string,
  colStack: number[],
  blockScalarIndent: number | null,
  _isPrefix: boolean,
): { readonly blockScalarIndent: number | null } {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return { blockScalarIndent };
  }
  const leadingSpaces = countLeadingIndent(rawLine);
  if (blockScalarIndent !== null) {
    if (leadingSpaces > blockScalarIndent) {
      return { blockScalarIndent };
    }
    blockScalarIndent = null;
  }
  if (trimmed.startsWith('#')) {
    return { blockScalarIndent };
  }
  if (leadingSpaces === 0 && (trimmed === '---' || trimmed === '...' || trimmed.startsWith('--- '))) {
    colStack.length = 0;
    return { blockScalarIndent: null };
  }
  const parsedKey = parseYamlBlockKeyLine(rawLine, leadingSpaces);
  if (parsedKey) {
    while (colStack.length > 0 && colStack[colStack.length - 1]! >= parsedKey.keyCol) {
      colStack.pop();
    }
    colStack.push(parsedKey.keyCol);
    return {
      blockScalarIndent: parsedKey.startsBlockScalar ? parsedKey.anchorIndent : null,
    };
  }
  if (SEQUENCE_BLOCK_SCALAR_RE.test(rawLine)) {
    return { blockScalarIndent: leadingSpaces };
  }
  return { blockScalarIndent };
}

function inferYamlIndentUnit(lines: readonly string[]): number {
  const indents: number[] = [];
  let blockScalarIndent: number | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const leadingSpaces = countLeadingIndent(rawLine);
    if (blockScalarIndent !== null) {
      if (leadingSpaces > blockScalarIndent) continue;
      blockScalarIndent = null;
    }
    if (trimmed.startsWith('#')) continue;
    const parsedKey = parseYamlBlockKeyLine(rawLine, leadingSpaces);
    if (!parsedKey) continue;
    indents.push(parsedKey.anchorIndent);
    if (parsedKey.startsBlockScalar) {
      blockScalarIndent = parsedKey.anchorIndent;
    }
    if (indents.length >= 48) break;
  }

  let minPositiveDiff = Infinity;
  for (let i = 1; i < indents.length; i += 1) {
    const diff = Math.abs(indents[i]! - indents[i - 1]!);
    if (diff >= 2 && diff < minPositiveDiff) {
      minPositiveDiff = diff;
    }
  }
  if (Number.isFinite(minPositiveDiff) && minPositiveDiff <= 8) {
    return minPositiveDiff;
  }
  return 2;
}

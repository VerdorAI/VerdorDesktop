/**
 * `[Renderer]` 幽篁纯 TypeScript 嵌套代码围栏容错升格状态机（`design/0023 §4.3.1` · `BUG 0196`）。
 *
 * @remarks
 * 严守 `spec/0009` / `spec/0011` 零新增依赖与零上游魔改约束，在文本送入 `Streamdown` 之前通过
 * 同符号外层围栏长度升格（`maxInnerRun + 1`）一次性对齐 `marked`、`streamdown` `tn()`/`Fr()`、
 * `remend`、`remark` 与 `hasExcessiveMarkdownBlocks` 全链路解析：
 * 1. **外层语言分层作用范围**：
 *    - Tier 1（流式 + 静态即时生效）：Markdown 容器家族（`markdown`/`md`/`mdx`/`mkd`/`mkdn`/`mdown`/`gfm`/`rmd`/`qmd`）
 *      及首行 meta 含 `.md`/`.mdx`/`.markdown` 文件名的围栏；
 *    - Tier 2A（流式 + 静态无栈防护）：`diff`/`patch` 补丁中带前导空格的 `.md` 上下文围栏行（Hunk 行数预算 + 补丁续行前瞻）；
 *    - Tier 2B（结算态零悬挂验证修复）：`text`/`txt`/`plaintext`/`prompt` 模板容器；
 *    - 普通编程语言（`bash`/`python`/`ts`/`tsx`/`json` 等）始终严格遵守 CommonMark，零干预；
 * 2. **严格 $O(N)$ 有界双遍架构**：先单遍预提取候选围栏词元 `fenceTokens` 并施加步数预算 `4 * M` 与最大嵌套深 `8`；
 * 3. **双时态安全护栏**：流式单调不减尾行暂缓（`In-Flight Tail Fence Guard`，原位替换为 `''` 保留前导 `\n`）与
 *    结算未闭合回退（`Settlement Fallback Guard`）；
 * 4. **裸内层围栏确定性消歧**：支持列表内缩进裸围栏与 Pass 2 三不变量零悬挂唯一配对，绝不强合并同缩进双独立块。
 */

// ==============================
// 导出围栏分块契约、辅助判定与主入口
// ==============================

/** 预处理围栏切分产出的普通正文区或围栏代码保护区切片。 */
export interface MarkdownTextChunk {
  readonly kind: 'markdown' | 'fence';
  readonly content: string;
}

/** {@link splitMarkdownByCodeFences} 容错与流式选项。 */
export interface SplitMarkdownCodeFencesOptions {
  /** 是否启用嵌套代码围栏容错升格（由 `MarkdownProfileConfig.repairNestedCodeFences` 声明式控制）。 */
  readonly repairNestedFences: boolean;
  /** 当前是否仍处于实时流式输出阶段（控制流式防闪烁护栏与结算回退/Pass 2 触发时机）。 */
  readonly isStreaming: boolean;
}

/**
 * 判断围栏首行首个空白分隔词元是否属于「无显式语言标识的隐式元信息首词」（如 `title="..."`、
 * `{1-3}`、带路径分隔符或常见文件扩展名的文件名），供 `fenceRepair.ts` 与 `preprocessor.ts` 共用。
 *
 * @param token - 围栏首行首个空白分隔词元。
 * @returns 若该词元应作为元信息而非编程语言名处理则返回 `true`。
 */
export function isImplicitMetaFirstToken(token: string): boolean {
  if (!token) return false;
  if (token.includes('=') || token.startsWith('{')) return true;
  if (token.includes('/') || token.includes('\\')) return true;
  return IMPLICIT_META_FILENAME_RE.test(token);
}

/**
 * 按 CommonMark 及（可选）分层嵌套围栏容错策略将已归一化 `\n` 的 Markdown 切分为普通区与围栏保护区。
 *
 * @param input - 已统一 `\n` 换行的 Markdown 源文本。
 * @param options - 容错升格与流式状态开关。
 * @returns 按原文顺序排列的普通 Markdown 切片与围栏保护区切片数组。
 *
 * @remarks
 * 严守无分隔拼接不变量：未触发外层升格与流式尾行暂缓时，`chunks.map((c) => c.content).join('') === input`
 * 逐字节恒等；触发外层升格时仅升级外层开/闭围栏标记字符数，内部正文逐字节不变。
 */
export function splitMarkdownByCodeFences(
  input: string,
  options: SplitMarkdownCodeFencesOptions,
): MarkdownTextChunk[] {
  if (!input) return [];

  const lines = input.split('\n');
  const hasTrailingNewline = input.endsWith('\n');
  const fenceTokens = extractFenceCandidates(lines);

  if (fenceTokens.length === 0) {
    return [{ kind: 'markdown', content: input }];
  }

  let chosenPass = runFencePass(lines, fenceTokens, hasTrailingNewline, options, 'pass1');

  if (options.repairNestedFences && !options.isStreaming && chosenPass.danglingCount > 0) {
    const pass2 = runFencePass(lines, fenceTokens, hasTrailingNewline, options, 'pass2');
    if (pass2.danglingCount === 0) {
      chosenPass = pass2;
    }
  }

  return materializeChunks(lines, chosenPass.blocks);
}

// ==============================
// 私有常量、词法判定与有界双遍状态机实现
// ==============================

type FenceMarkerChar = '`' | '~';
type OuterFenceTier = 'markdown' | 'diff' | 'text' | 'other';

interface FenceCandidate {
  readonly lineIdx: number;
  readonly visualIndent: number;
  readonly char: FenceMarkerChar;
  readonly len: number;
  readonly rawInfo: string;
  readonly isPureClosing: boolean;
  readonly isValidOuterOpener: boolean;
  readonly isValidInnerOpener: boolean;
  readonly containerTier: OuterFenceTier;
}

interface InnerStackFrame {
  readonly len: number;
  readonly minCloseIndent: number;
  readonly isMarkdownContainer: boolean;
}

interface FenceBlockSpan {
  readonly openLineIdx: number;
  readonly closeLineIdx: number;
  readonly outerChar: FenceMarkerChar;
  readonly outerLen: number;
  readonly escalate: boolean;
  readonly holdBackTailLine: boolean;
}

interface FencePassResult {
  readonly blocks: readonly FenceBlockSpan[];
  readonly danglingCount: number;
}

/** 最大容器嵌套栈深上限，防止极端嵌套输入。 */
const MAX_CONTAINER_NEST_DEPTH = 8;

/** 匹配任意前导空白后的 3+ 反引号或波浪号围栏行。 */
const ANY_INDENT_FENCE_RE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;

/** 识别 Unified Diff Hunk 头部以计算精确新旧行数预算。 */
const DIFF_HUNK_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

/** 识别合法 Unified Diff 续行前缀（用于 Hunk 计数偏差时的上下文前瞻校验）。 */
const DIFF_CONTINUATION_RE = /^(?:[ +\-@\\]|diff --git |index |--- |\+\+\+ )/;

/** 识别带有常见源码/文档扩展名的无语言裸文件名首词。 */
const IMPLICIT_META_FILENAME_RE =
  /^[A-Za-z0-9_.-]+\.(?:md|mdx|markdown|ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|ya?ml|toml|ini|go|rs|py|java|kt|swift|dart|c|cc|cpp|h|hpp|cs|php|rb|sh|bash|zsh|css|scss|less|html?|xml|svg|vue|svelte|sql|proto|graphql|diff|patch|txt|log|env)$/i;

const MARKDOWN_CONTAINER_LANGS = new Set([
  'markdown',
  'md',
  'mdx',
  'mkd',
  'mkdn',
  'mdown',
  'gfm',
  'rmd',
  'qmd',
]);

const DIFF_CONTAINER_LANGS = new Set(['diff', 'patch']);

const TEXT_CONTAINER_LANGS = new Set(['text', 'txt', 'plaintext', 'prompt']);

const MARKDOWN_FILE_EXT_RE = /\.(?:md|mdx|markdown)$/i;

const TRAILING_PROSE_PUNCT_RE = /[,.;:!?，。；：！？]$/;

const VALID_LANG_IDENT_RE = /^[A-Za-z0-9_+#.-]+$/;

/** 允许内层开围栏直接以裸相对文件路径作首词（如 `src/main.go`、`docs/SKILL.md`，排除 `//` 注释）。 */
const VALID_BARE_FILE_PATH_RE = /^(?!\/\/)[A-Za-z0-9_.][A-Za-z0-9_./\\-]*\.[A-Za-z0-9]{1,10}$/;

const STRUCTURED_KV_PREFIX_RE = /^[A-Za-z_][\w-]*=/;

const FILE_EXT_SUFFIX_RE = /\.[A-Za-z0-9]{1,10}$/;

/**
 * 按 CommonMark §2.2 4 列制表位语义计算行首视觉缩进宽度。
 */
function computeVisualIndent(prefix: string): number {
  let col = 0;
  for (let i = 0; i < prefix.length; i += 1) {
    if (prefix[i] === '\t') {
      col += 4 - (col % 4);
    } else {
      col += 1;
    }
  }
  return col;
}

/**
 * 检测围栏信息串（`title="..."`、`filename=...` 或裸路径词元）是否声明了 `.md`/`.mdx`/`.markdown` 文件名。
 */
function hasMarkdownFilenameInInfo(trimmedInfo: string): boolean {
  if (!trimmedInfo) return false;
  const attrRe = /\b(?:title|filename)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(trimmedInfo)) !== null) {
    const val = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (MARKDOWN_FILE_EXT_RE.test(val)) return true;
  }

  const stripped = trimmedInfo
    .replace(/"[^"\n]*"/g, ' ')
    .replace(/'[^'\n]*'/g, ' ')
    .replace(/\{[^{}\n]*\}/g, ' ');
  for (const tok of stripped.split(/\s+/)) {
    if (!tok || tok.includes('=')) continue;
    if (MARKDOWN_FILE_EXT_RE.test(tok)) return true;
  }
  return false;
}

/**
 * 按分层策略判定外层围栏所属容器档位（`diff` 优先于 `.md` 文件名，确保 `diff title="README.md"` 归入 Tier 2A）。
 */
function classifyOuterFenceTier(rawInfo: string): OuterFenceTier {
  const trimmed = rawInfo.trim();
  if (!trimmed) return 'other';

  const firstWs = trimmed.search(/[ \t]/);
  const firstToken = firstWs === -1 ? trimmed : trimmed.slice(0, firstWs);
  const lowerFirst = firstToken.toLowerCase();

  if (MARKDOWN_CONTAINER_LANGS.has(lowerFirst)) return 'markdown';
  if (DIFF_CONTAINER_LANGS.has(lowerFirst)) return 'diff';

  if (
    hasMarkdownFilenameInInfo(trimmed) &&
    (TEXT_CONTAINER_LANGS.has(lowerFirst) || isImplicitMetaFirstToken(firstToken))
  ) {
    return 'markdown';
  }

  if (TEXT_CONTAINER_LANGS.has(lowerFirst)) return 'text';
  return 'other';
}

function isStructuredMetaToken(token: string): boolean {
  return (
    token.includes('=') ||
    token.includes('/') ||
    token.includes('\\') ||
    FILE_EXT_SUFFIX_RE.test(token)
  );
}

/**
 * 严格校验内层开围栏词法（`design/0023 §4.3.1`）：
 * 拒绝行首行内代码（含反引号）、`~~~ 标题 ~~~` 装饰行、句读标点结尾及带前导空格的英文说明句。
 */
function isValidInnerFenceOpener(char: FenceMarkerChar, rawInfo: string): boolean {
  const trimmed = rawInfo.trim();
  if (!trimmed) return false;
  if (char === '`' && rawInfo.includes('`')) return false;
  if (char === '~' && /~{3,}[ \t]*$/.test(trimmed)) return false;

  const hasLeadingSpace = /^[ \t]+/.test(rawInfo);

  // 剥离合法双/单引号值与花括号属性组，保留键名前缀（如 `title=`）与裸词元做结构校验
  const withoutQuoted = trimmed
    .replace(/"[^"\n]*"/g, '')
    .replace(/'[^'\n]*'/g, '')
    .replace(/\{[^{}\n]*\}/g, ' ');
  const tokens = withoutQuoted.split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return /^\{[^{}\n]*\}/.test(trimmed);
  }

  const first = tokens[0]!;
  if (TRAILING_PROSE_PUNCT_RE.test(first)) return false;
  if (
    !VALID_LANG_IDENT_RE.test(first) &&
    !STRUCTURED_KV_PREFIX_RE.test(first) &&
    !VALID_BARE_FILE_PATH_RE.test(first)
  ) {
    return false;
  }

  let bareExtraCount = 0;
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (TRAILING_PROSE_PUNCT_RE.test(tok)) return false;
    if (isStructuredMetaToken(tok)) continue;
    if (hasLeadingSpace) {
      // 标记后带前导空格（如 ` ``` is forbidden `）时，后续词元必须全部为结构化 meta
      return false;
    }
    if (!VALID_LANG_IDENT_RE.test(tok)) return false;
    bareExtraCount += 1;
    if (bareExtraCount > 1) return false;
  }

  return true;
}

/**
 * 单遍预提取全文所有围栏候选行，使结构配对与 Pass 2 仅运行在候选数组 `fenceTokens` 上。
 */
function extractFenceCandidates(lines: readonly string[]): FenceCandidate[] {
  const out: FenceCandidate[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = ANY_INDENT_FENCE_RE.exec(lines[i]!);
    if (!match) continue;
    const indentStr = match[1]!;
    const marker = match[2]!;
    const rawInfo = match[3] ?? '';
    const char = marker[0] as FenceMarkerChar;
    const len = marker.length;
    const visualIndent = computeVisualIndent(indentStr);
    const trimmedInfo = rawInfo.trim();
    const isPureClosing = trimmedInfo === '';
    const isValidOuterOpener = visualIndent <= 3 && !(char === '`' && rawInfo.includes('`'));
    const isValidInnerOpener = visualIndent <= 3 && isValidInnerFenceOpener(char, rawInfo);

    out.push({
      lineIdx: i,
      visualIndent,
      char,
      len,
      rawInfo,
      isPureClosing,
      isValidOuterOpener,
      isValidInnerOpener,
      containerTier: isValidOuterOpener ? classifyOuterFenceTier(rawInfo) : 'other',
    });
  }
  return out;
}

/**
 * 检测流式末行（无尾随 `\n`）是否为尚未输入完毕的潜在围栏前缀（1+ 同字符标记，后仅跟空白）。
 */
function isInFlightTailFencePrefix(
  line: string,
  outerChar: FenceMarkerChar,
  outerVisualIndent: number,
  allowDiffIndent: boolean,
): boolean {
  if (!line) return false;
  const match = /^([ \t]*)([`~]+)[ \t]*$/.exec(line);
  if (!match) return false;
  const marker = match[2]!;
  if (marker[0] !== outerChar) return false;
  const visualIndent = computeVisualIndent(match[1]!);
  if (visualIndent > 3) return false;
  if (allowDiffIndent) {
    return visualIndent <= 3 || visualIndent > outerVisualIndent;
  }
  return true;
}

function isAlignedOuterCloseLine(line: string, outer: FenceCandidate): boolean {
  const match = ANY_INDENT_FENCE_RE.exec(line);
  if (!match) return false;
  const visualIndent = computeVisualIndent(match[1]!);
  const marker = match[2]!;
  const info = (match[3] ?? '').trim();
  return (
    visualIndent <= outer.visualIndent &&
    marker[0] === outer.char &&
    marker.length >= outer.len &&
    info === ''
  );
}

/**
 * 按视觉列宽剥离行首 `cols` 列空白（兼容列表内 1–3 空格缩进的 `diff` 围栏）。
 * 若非空行缩进不足 `cols` 列说明已退出当前缩进容器，返回 `null`。
 */
function stripLeadingVisualColumns(line: string, cols: number): string | null {
  if (cols <= 0) return line;
  if (line === '') return '';
  let col = 0;
  let idx = 0;
  while (idx < line.length && col < cols) {
    const ch = line[idx];
    if (ch === ' ') {
      col += 1;
      idx += 1;
    } else if (ch === '\t') {
      col += 4 - (col % 4);
      idx += 1;
    } else {
      return null;
    }
  }
  if (col < cols) return null;
  // 若 Tab 跨越目标列宽，保留超出的虚拟空格以准确区分补丁 `' '` 上下文行
  const extraSpaces = col > cols ? ' '.repeat(col - cols) : '';
  return `${extraSpaces}${line.slice(idx)}`;
}

/**
 * Tier 2A `diff` / `patch` 无栈补丁上下文扫描器（`design/0023 §4.3.1`）：
 * 先按 `outer.visualIndent` 剥离列表缩进，再通过 Hunk 行数预算 `(oldRemaining, newRemaining)` 与
 * 补丁续行前瞻保护带前导空格的 `.md` 上下文围栏行，`+``` ` / `-``` ` 绝不压栈。
 */
function scanDiffOuterFence(
  lines: readonly string[],
  outer: FenceCandidate,
  isStreaming: boolean,
  hasTrailingNewline: boolean,
): FenceBlockSpan {
  let inPatchContext = false;
  let oldRemaining = 0;
  let newRemaining = 0;
  let seenAdd = false;
  let seenDel = false;
  let firstStrictCloseIdx = -1;
  let outerCloseIdx = -1;
  let holdBackTailLine = false;

  for (let i = outer.lineIdx + 1; i < lines.length; i += 1) {
    const line = lines[i]!;

    if (isStreaming && i === lines.length - 1 && !hasTrailingNewline) {
      if (isInFlightTailFencePrefix(line, outer.char, outer.visualIndent, true)) {
        holdBackTailLine = true;
        break;
      }
    }

    const fenceMatch = ANY_INDENT_FENCE_RE.exec(line);
    if (fenceMatch) {
      const visualIndent = computeVisualIndent(fenceMatch[1]!);
      const marker = fenceMatch[2]!;
      const char = marker[0] as FenceMarkerChar;
      const len = marker.length;
      const isPureClosing = (fenceMatch[3] ?? '').trim() === '';

      if (visualIndent <= 3 && char === outer.char) {
        if (firstStrictCloseIdx === -1 && isPureClosing && len >= outer.len) {
          firstStrictCloseIdx = i;
        }

        if (visualIndent > outer.visualIndent) {
          let isProtectedDiffContext = false;
          if (!isPureClosing) {
            isProtectedDiffContext = true;
          } else if (oldRemaining > 0 || newRemaining > 0) {
            isProtectedDiffContext = true;
          } else if (inPatchContext) {
            // 前瞻下一条非空行（剥离 outer.visualIndent 后校验，防缩进中文段首空格误判为补丁续行）
            let nextNonEmpty: string | null = null;
            for (let k = i + 1; k < lines.length; k += 1) {
              if (lines[k]!.trim() !== '') {
                nextNonEmpty = lines[k]!;
                break;
              }
            }
            if (nextNonEmpty !== null) {
              const strippedNext = stripLeadingVisualColumns(nextNonEmpty, outer.visualIndent);
              if (
                isAlignedOuterCloseLine(nextNonEmpty, outer) ||
                (strippedNext !== null && DIFF_CONTINUATION_RE.test(strippedNext))
              ) {
                isProtectedDiffContext = true;
              }
            } else if (isStreaming) {
              isProtectedDiffContext = true;
            }
          }

          if (isProtectedDiffContext) {
            if (oldRemaining > 0) oldRemaining -= 1;
            if (newRemaining > 0) newRemaining -= 1;
            continue;
          }
        }

        if (isPureClosing && len >= outer.len) {
          outerCloseIdx = i;
          break;
        }
      }
    }

    // 正常补丁行状态更新（剥离外层列表缩进后解析，兼容 `  ```diff` 列表内嵌补丁；`+``` ` / `-``` ` 绝不入栈）
    const diffLine = stripLeadingVisualColumns(line, outer.visualIndent);
    if (diffLine === null) continue;

    const hunkMatch = DIFF_HUNK_RE.exec(diffLine);
    if (hunkMatch) {
      oldRemaining = hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
      newRemaining = hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;
      inPatchContext = true;
    } else if (/^(?:diff --git |index |--- |\+\+\+ )/.test(diffLine)) {
      inPatchContext = true;
    } else if (diffLine.startsWith('+')) {
      seenAdd = true;
      if (seenDel) inPatchContext = true;
      if (newRemaining > 0) newRemaining -= 1;
    } else if (diffLine.startsWith('-')) {
      seenDel = true;
      if (seenAdd) inPatchContext = true;
      if (oldRemaining > 0) oldRemaining -= 1;
    } else if (diffLine.startsWith(' ')) {
      if (oldRemaining > 0) oldRemaining -= 1;
      if (newRemaining > 0) newRemaining -= 1;
    } else if (diffLine === '' && (oldRemaining > 0 || newRemaining > 0)) {
      if (oldRemaining > 0) oldRemaining -= 1;
      if (newRemaining > 0) newRemaining -= 1;
    }
  }

  let fellBackToStrict = false;
  if (!isStreaming && outerCloseIdx === -1 && firstStrictCloseIdx !== -1) {
    outerCloseIdx = firstStrictCloseIdx;
    fellBackToStrict = true;
  }

  return {
    openLineIdx: outer.lineIdx,
    closeLineIdx: outerCloseIdx,
    outerChar: outer.char,
    outerLen: outer.len,
    escalate: !fellBackToStrict,
    holdBackTailLine,
  };
}

/**
 * 列表内缩进裸围栏前瞻：确认裸围栏对之间零 `open(lang)` 且无更浅缩进闭合干扰，
 * 同时后文存在同/更深缩进的配对闭合行及对齐外层缩进的外层闭合行。
 */
function hasIndentedBarePairAndOuterClose(
  fenceTokens: readonly FenceCandidate[],
  startTokIdx: number,
  bareOpener: FenceCandidate,
  outer: FenceCandidate,
  consumeBudget: () => boolean,
): boolean {
  let matchedBareClose = false;
  for (let k = startTokIdx + 1; k < fenceTokens.length; k += 1) {
    if (!consumeBudget()) return false;
    const cand = fenceTokens[k]!;
    if (cand.visualIndent > 3 || cand.char !== outer.char) continue;
    if (!matchedBareClose) {
      // 裸围栏对之间严禁跨过非纯闭合开围栏（如顶层 ```ts）或更浅缩进闭合行，杜绝跨块合并与前瞻/弹栈分裂
      if (!cand.isPureClosing || cand.visualIndent < bareOpener.visualIndent) {
        return false;
      }
      if (cand.len >= bareOpener.len) {
        matchedBareClose = true;
      }
      continue;
    }
    if (
      cand.isPureClosing &&
      cand.len >= outer.len &&
      cand.visualIndent <= outer.visualIndent
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 按指定遍次（`pass1` 或结算态零悬挂校验 `pass2`）在候选围栏数组上运行有界 $O(N)$ 状态机。
 */
function runFencePass(
  lines: readonly string[],
  fenceTokens: readonly FenceCandidate[],
  hasTrailingNewline: boolean,
  options: SplitMarkdownCodeFencesOptions,
  mode: 'pass1' | 'pass2',
): FencePassResult {
  const blocks: FenceBlockSpan[] = [];
  const maxTransitions = Math.max(64, 4 * fenceTokens.length);
  let transitions = 0;
  let budgetExhausted = false;
  let danglingCount = 0;

  const consumeBudget = (): boolean => {
    transitions += 1;
    if (transitions > maxTransitions) {
      budgetExhausted = true;
      return false;
    }
    return true;
  };

  const advanceTokenIdxPastLine = (fromIdx: number, lineIdx: number): number => {
    let idx = fromIdx;
    while (idx < fenceTokens.length && fenceTokens[idx]!.lineIdx <= lineIdx) {
      idx += 1;
    }
    return idx;
  };

  let tokIdx = 0;
  while (tokIdx < fenceTokens.length) {
    const outer = fenceTokens[tokIdx]!;
    if (!outer.isValidOuterOpener) {
      tokIdx += 1;
      continue;
    }

    const useStrictCommonMark =
      budgetExhausted ||
      !options.repairNestedFences ||
      outer.containerTier === 'other' ||
      (outer.containerTier === 'text' && mode === 'pass1');

    if (useStrictCommonMark) {
      let closeTokIdx = -1;
      for (let j = tokIdx + 1; j < fenceTokens.length; j += 1) {
        const t = fenceTokens[j]!;
        if (
          t.visualIndent <= 3 &&
          t.char === outer.char &&
          t.len >= outer.len &&
          t.isPureClosing
        ) {
          closeTokIdx = j;
          break;
        }
      }
      const closeLineIdx = closeTokIdx !== -1 ? fenceTokens[closeTokIdx]!.lineIdx : -1;
      if (closeLineIdx === -1) danglingCount += 1;
      blocks.push({
        openLineIdx: outer.lineIdx,
        closeLineIdx,
        outerChar: outer.char,
        outerLen: outer.len,
        escalate: false,
        holdBackTailLine: false,
      });
      tokIdx = closeTokIdx !== -1 ? closeTokIdx + 1 : fenceTokens.length;
      continue;
    }

    if (outer.containerTier === 'diff') {
      const diffSpan = scanDiffOuterFence(lines, outer, options.isStreaming, hasTrailingNewline);
      if (diffSpan.closeLineIdx === -1) danglingCount += 1;
      blocks.push(diffSpan);
      tokIdx =
        diffSpan.closeLineIdx !== -1
          ? advanceTokenIdxPastLine(tokIdx + 1, diffSpan.closeLineIdx)
          : fenceTokens.length;
      continue;
    }

    // Tier 1（Markdown 容器）及 Pass 2 下的 Tier 2B（text / prompt 模板容器）
    const isMarkdownRoot = outer.containerTier === 'markdown';
    const isTextTier2B = outer.containerTier === 'text';
    const innerStack: InnerStackFrame[] = [];
    let firstStrictCloseTokIdx = -1;
    let hasExplicitInnerOpener = false;
    let hasExplicitBeforeFirstStrict = false;
    let usedSameIndentBarePair = false;
    let closeTokIdx = -1;

    for (let j = tokIdx + 1; j < fenceTokens.length; j += 1) {
      if (!consumeBudget()) break;
      const t = fenceTokens[j]!;
      if (t.visualIndent > 3 || t.char !== outer.char) continue;

      // 流式末行无尾随 `\n` 且为纯围栏标记前缀：暂缓判定闭合/弹栈，交由末尾单调护栏统一处理
      if (options.isStreaming && !hasTrailingNewline && t.lineIdx === lines.length - 1 && t.isPureClosing) {
        continue;
      }

      if (firstStrictCloseTokIdx === -1 && t.isPureClosing && t.len >= outer.len) {
        firstStrictCloseTokIdx = j;
      }

      const activeLen =
        innerStack.length > 0 ? innerStack[innerStack.length - 1]!.len : outer.len;
      const currentAllowsNesting =
        innerStack.length > 0
          ? innerStack[innerStack.length - 1]!.isMarkdownContainer
          : isMarkdownRoot || isTextTier2B;

      if (t.isPureClosing) {
        if (innerStack.length > 0) {
          const top = innerStack[innerStack.length - 1]!;
          if (t.len >= top.len && t.visualIndent >= top.minCloseIndent) {
            innerStack.pop();
          }
          continue;
        }

        // 列表内缩进裸围栏确定性消歧（Tier 1 专属）
        if (
          isMarkdownRoot &&
          t.len >= outer.len &&
          t.visualIndent > outer.visualIndent &&
          innerStack.length < MAX_CONTAINER_NEST_DEPTH &&
          hasIndentedBarePairAndOuterClose(fenceTokens, j, t, outer, consumeBudget)
        ) {
          innerStack.push({
            len: t.len,
            minCloseIndent: t.visualIndent,
            isMarkdownContainer: false,
          });
          hasExplicitInnerOpener = true;
          continue;
        }

        // Pass 2 不变量 A：同缩进候选裸围栏对必须紧邻（之间零 open(lang) 间隔），且后文仍有围栏词元
        if (
          mode === 'pass2' &&
          isMarkdownRoot &&
          t.len >= outer.len &&
          j + 2 < fenceTokens.length
        ) {
          const nextTok = fenceTokens[j + 1]!;
          if (
            nextTok.visualIndent <= 3 &&
            nextTok.char === outer.char &&
            nextTok.isPureClosing &&
            nextTok.len >= t.len
          ) {
            usedSameIndentBarePair = true;
            j += 1;
            continue;
          }
        }

        if (t.len >= outer.len) {
          closeTokIdx = j;
          break;
        }
        continue;
      }

      // 显式带合法 info string 的内层开围栏
      if (
        t.isValidInnerOpener &&
        t.len >= activeLen &&
        currentAllowsNesting &&
        innerStack.length < MAX_CONTAINER_NEST_DEPTH
      ) {
        if (isTextTier2B && firstStrictCloseTokIdx === -1) {
          hasExplicitBeforeFirstStrict = true;
        }
        innerStack.push({
          len: t.len,
          minCloseIndent: 0,
          isMarkdownContainer: t.containerTier === 'markdown',
        });
        hasExplicitInnerOpener = true;
      }
    }

    let fellBackToStrict = false;

    // 预算耗尽、Tier 2B 不变量 C、Pass 2 不变量 B 或结算未闭合均安全回退严格 CommonMark
    if (
      budgetExhausted ||
      (isTextTier2B && !hasExplicitBeforeFirstStrict) ||
      (mode === 'pass2' && usedSameIndentBarePair && !hasExplicitInnerOpener) ||
      (!options.isStreaming && closeTokIdx === -1 && firstStrictCloseTokIdx !== -1)
    ) {
      closeTokIdx = firstStrictCloseTokIdx;
      fellBackToStrict = true;
    }

    const closeLineIdx = closeTokIdx !== -1 ? fenceTokens[closeTokIdx]!.lineIdx : -1;
    const isUnclosedOrUnbalanced =
      closeLineIdx === -1 || (!fellBackToStrict && innerStack.length > 0);
    if (isUnclosedOrUnbalanced) {
      danglingCount += 1;
    }

    const holdBackTailLine =
      closeLineIdx === -1 &&
      !fellBackToStrict &&
      options.isStreaming &&
      !hasTrailingNewline &&
      isInFlightTailFencePrefix(lines[lines.length - 1]!, outer.char, outer.visualIndent, false);

    blocks.push({
      openLineIdx: outer.lineIdx,
      closeLineIdx,
      outerChar: outer.char,
      outerLen: outer.len,
      escalate: !fellBackToStrict,
      holdBackTailLine,
    });

    tokIdx = closeTokIdx !== -1 ? closeTokIdx + 1 : fenceTokens.length;
  }

  return { blocks, danglingCount };
}

function upgradeFenceMarkerLength(
  line: string,
  markerChar: FenceMarkerChar,
  targetLen: number,
): string {
  const match = ANY_INDENT_FENCE_RE.exec(line);
  if (!match) return line;
  const indentStr = match[1]!;
  const marker = match[2]!;
  const rest = match[3] ?? '';
  if (marker[0] !== markerChar || marker.length >= targetLen) {
    return line;
  }
  return `${indentStr}${markerChar.repeat(targetLen)}${rest}`;
}

/**
 * 将围栏区间表物化为连续无重叠切片，按需执行全内部任意前导空白 `maxInnerRun + 1` 外层升格与
 * 单调不减流式尾行原位清空（严守 `chunks.join('') === input` 换行契约）。
 */
function materializeChunks(
  lines: readonly string[],
  blocks: readonly FenceBlockSpan[],
): MarkdownTextChunk[] {
  const chunks: MarkdownTextChunk[] = [];
  let cursor = 0;

  for (const block of blocks) {
    if (cursor < block.openLineIdx) {
      chunks.push({
        kind: 'markdown',
        content: `${lines.slice(cursor, block.openLineIdx).join('\n')}\n`,
      });
    }

    const endLineIdx = block.closeLineIdx !== -1 ? block.closeLineIdx : lines.length - 1;
    const fenceLines = lines.slice(block.openLineIdx, endLineIdx + 1);

    if (block.holdBackTailLine && fenceLines.length > 1) {
      // 仅剥离尾部潜在围栏标记与尾随空白、保留已上屏的前导缩进与上一行 `\n`，保证任意缩进下流式长度严格单调不减
      fenceLines[fenceLines.length - 1] = fenceLines[fenceLines.length - 1]!.replace(
        /[`~]+[ \t]*$/,
        '',
      );
    }

    if (block.escalate && fenceLines.length > 1) {
      const scanEnd =
        block.closeLineIdx !== -1 ? fenceLines.length - 1 : fenceLines.length;
      let maxInnerRun = 0;
      for (let k = 1; k < scanEnd; k += 1) {
        const innerMatch = ANY_INDENT_FENCE_RE.exec(fenceLines[k]!);
        if (!innerMatch) continue;
        const innerMarker = innerMatch[2]!;
        if (innerMarker[0] === block.outerChar && innerMarker.length > maxInnerRun) {
          maxInnerRun = innerMarker.length;
        }
      }

      if (maxInnerRun >= block.outerLen) {
        const targetLen = maxInnerRun + 1;
        fenceLines[0] = upgradeFenceMarkerLength(fenceLines[0]!, block.outerChar, targetLen);
        if (block.closeLineIdx !== -1) {
          fenceLines[fenceLines.length - 1] = upgradeFenceMarkerLength(
            fenceLines[fenceLines.length - 1]!,
            block.outerChar,
            targetLen,
          );
        }
      }
    }

    const hasMoreAfter = endLineIdx < lines.length - 1;
    const joined = fenceLines.join('\n');
    chunks.push({
      kind: 'fence',
      content: hasMoreAfter ? `${joined}\n` : joined,
    });
    cursor = endLineIdx + 1;
  }

  if (cursor < lines.length) {
    chunks.push({
      kind: 'markdown',
      content: lines.slice(cursor).join('\n'),
    });
  }

  return chunks;
}

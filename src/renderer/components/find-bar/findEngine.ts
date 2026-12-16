/**
 * `[Renderer]` 统一文件内查找与替换纯算法引擎（BUG 0139）。
 *
 * @remarks
 * - 零 DOM/CodeMirror 依赖，源码编辑器、Diff 视图与渲染视图共享同一匹配与捕获组替换语义；
 * - 支持区分大小写、全词匹配、正则表达式与 `$1` / `$2` / `$&` / `$$` 捕获组替换；
 * - 支持「仅在选区中查找」范围限定，零宽正则安全步进防死循环，无效正则返回明确中文错误。
 */

// ==============================
// 导出查找配置与结果契约
// ==============================

/** 查找匹配选项。 */
export interface FindOptions {
  /** 是否区分大小写。 */
  readonly caseSensitive: boolean;
  /** 是否全词匹配。 */
  readonly wholeWord: boolean;
  /** 是否将查找词作为正则表达式解析。 */
  readonly regex: boolean;
}

/** 默认查找匹配选项（不区分大小写、非全词、纯文本）。 */
export const DEFAULT_FIND_OPTIONS: FindOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

/** 文本内半开区间 `[from, to)`。 */
export interface FindRange {
  readonly from: number;
  readonly to: number;
}

/** 一次文本匹配计算结果。 */
export interface FindMatchesResult {
  readonly matches: readonly FindRange[];
  readonly error: string | null;
}

/** 编译后的查找正则结果。 */
export interface CompiledFindPattern {
  readonly regex: RegExp | null;
  readonly error: string | null;
}

/** 捕获组展开的替换变更条目（供编辑器原子事务批量提交）。 */
export interface ReplaceChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

// ==============================
// 导出核心查找与替换函数
// ==============================

/** 转义正则元字符。 */
export function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && WORD_CHAR_RE.test(ch));
}

/**
 * 将查找词与选项编译为带全局 `g` 标志的正则表达式。
 *
 * @remarks
 * - 空白查找词返回 `{ regex: null, error: null }`；
 * - 无效正则不抛异常，返回可读中文错误信息供悬浮条提示并禁用替换按钮。
 */
export function compileFindPattern(query: string, options: FindOptions): CompiledFindPattern {
  if (!query) {
    return { regex: null, error: null };
  }
  const source = options.regex ? query : escapeRegExpLiteral(query);
  const flags = options.caseSensitive ? 'gu' : 'giu';
  try {
    return { regex: new RegExp(source, flags), error: null };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { regex: null, error: `正则表达式无效：${detail}` };
  }
}

/**
 * 在纯文本中查找所有匹配区间（可选按 `scope` 限定在选区范围内）。
 *
 * @remarks
 * - 全词匹配对匹配首尾字符做 Unicode 词边界检查（兼容英文标识符与中文混合场景）；
 * - 若正则产生零宽命中（`match[0].length === 0`），自动过滤或安全推进 `lastIndex`，杜绝死循环。
 */
export function findMatchesInText(
  text: string,
  query: string,
  options: FindOptions,
  scope?: FindRange | null,
): FindMatchesResult {
  if (!query) {
    return { matches: [], error: null };
  }
  const compiled = compileFindPattern(query, options);
  if (compiled.error || !compiled.regex) {
    return { matches: [], error: compiled.error };
  }

  const startBound = scope ? Math.max(0, Math.min(scope.from, text.length)) : 0;
  const endBound = scope ? Math.max(startBound, Math.min(scope.to, text.length)) : text.length;
  const slice = startBound === 0 && endBound === text.length ? text : text.slice(startBound, endBound);
  const re = compiled.regex;
  re.lastIndex = 0;

  const matches: FindRange[] = [];
  let execMatch: RegExpExecArray | null;
  while ((execMatch = re.exec(slice)) !== null) {
    const matchedText = execMatch[0];
    if (matchedText.length === 0) {
      // 防零宽正则死循环
      if (re.lastIndex >= slice.length) break;
      re.lastIndex += 1;
      continue;
    }
    const absFrom = startBound + execMatch.index;
    const absTo = absFrom + matchedText.length;

    if (options.wholeWord) {
      const firstCh = matchedText[0];
      const lastCh = matchedText[matchedText.length - 1];
      const prevCh = absFrom > 0 ? text[absFrom - 1] : undefined;
      const nextCh = absTo < text.length ? text[absTo] : undefined;
      const leftOk = !isWordChar(firstCh) || !isWordChar(prevCh);
      const rightOk = !isWordChar(lastCh) || !isWordChar(nextCh);
      if (!leftOk || !rightOk) {
        continue;
      }
    }

    matches.push({ from: absFrom, to: absTo });
    // 防超大规模误输入把内存打爆
    if (matches.length >= 20_000) break;
  }

  return { matches, error: null };
}

/**
 * 计算单处命中对应的替换文本。
 *
 * @remarks
 * - 纯文本模式直接返回 `replacement`（留空即删除匹配文本），不误解析 `$1`；
 * - 正则模式支持 `$1`、`$2`、`$0` / `$&`、`$$` 与 `\n` / `\t` 常用转义替换。
 */
export function computeReplacementText(
  matchedText: string,
  query: string,
  replacement: string,
  options: FindOptions,
): string {
  if (!options.regex) {
    return replacement;
  }
  const flags = options.caseSensitive ? 'u' : 'iu';
  try {
    const singleRe = new RegExp(query, flags);
    const expandedTemplate = replacement
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\$0/g, '$&');
    return matchedText.replace(singleRe, expandedTemplate);
  } catch {
    return replacement;
  }
}

/**
 * 为当前全部命中生成批量替换变更集（供 CodeMirror 单次原子事务提交以支持一次撤销）。
 */
export function buildReplaceAllChanges(
  text: string,
  matches: readonly FindRange[],
  query: string,
  replacement: string,
  options: FindOptions,
): ReplaceChange[] {
  return matches.map((m) => ({
    from: m.from,
    to: m.to,
    insert: computeReplacementText(text.slice(m.from, m.to), query, replacement, options),
  }));
}

/**
 * 纯文本执行全部替换（主要用于单测与非 CodeMirror 文本校验）。
 */
export function applyReplaceChangesToText(
  text: string,
  changes: readonly ReplaceChange[],
): string {
  if (changes.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const ch of changes) {
    out += text.slice(cursor, ch.from);
    out += ch.insert;
    cursor = ch.to;
  }
  out += text.slice(cursor);
  return out;
}

/**
 * 根据原索引与新命中总数，计算环形步进后的目标命中索引。
 */
export function stepFindIndex(currentIndex: number, total: number, delta: 1 | -1): number {
  if (total <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= total) {
    return delta > 0 ? 0 : total - 1;
  }
  return (currentIndex + delta + total) % total;
}

/**
 * 查找距离给定文档光标偏移最近的下一个（含当前位置）命中索引。
 */
export function findNearestMatchIndex(matches: readonly FindRange[], caretOffset: number): number {
  if (matches.length === 0) return -1;
  const idx = matches.findIndex((m) => m.from >= caretOffset || (m.from <= caretOffset && m.to >= caretOffset));
  return idx >= 0 ? idx : 0;
}

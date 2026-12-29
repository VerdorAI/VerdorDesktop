/**
 * `[Renderer]` 工作区文件树三阶段搜索引擎与轻量条件查询语法纯算法（`VerdorDesktop#26`）。
 *
 * @remarks
 * - **第一阶段（核心匹配收紧）**：不含路径分隔符默认仅匹配条目自身名称（连续子串）；含 `/` 或 `\` 匹配相对路径；
 *   默认绝不将低质量跨目录子序列模糊噪音混入精确结果树，仅在常规模式严格匹配为 0 条时自动回退模糊匹配并显式标注；
 * - **第二阶段（轻量条件开关）**：正交组合区分大小写（`Aa`）、精确全名匹配、目标类型（全部/仅文件/仅文件夹）、
 *   通配符（`*`/`?`/`**`）与正则（`RegExp`）以及依赖/忽略目录过滤；
 * - **第三阶段（轻量条件语法）**：零成本在同一输入框内支持 `ext:md` / `ext:ts,tsx`、`path:docs/`、`name:README.md`、
 *   `type:file` / `type:dir`、`-vendor` / `-ext:` / `-path:` / `-name:` 与双引号精确字面量 `"README.md"`。
 */

// ==============================
// 导出类型定义与默认常量
// ==============================

/** 文件树搜索目标类型筛选枚举。 */
export type FileSearchTargetType = 'all' | 'files' | 'dirs';

/** 文件树搜索模式匹配策略枚举。 */
export type FileSearchPatternMode = 'plain' | 'glob' | 'regex';

/** 文件树搜索控制面板的可组合筛选选项。 */
export interface WorkspaceFileSearchOptions {
  /** 是否区分大小写（`Aa`）。 */
  readonly caseSensitive: boolean;
  /** 是否启用精确全名匹配（普通无分隔符词须完整等于条目名称）。 */
  readonly exactMatch: boolean;
  /** 目标条目类型：全部 / 仅文件 / 仅文件夹。 */
  readonly targetType: FileSearchTargetType;
  /** 词项匹配模式：常规连续子串 / 通配符 / 正则表达式。 */
  readonly patternMode: FileSearchPatternMode;
  /** 是否隐藏忽略项及常见第三方依赖/构建目录（`vendor`、`third_party`、`node_modules` 等）。 */
  readonly excludeIgnoredAndDeps: boolean;
}

/** 文件树搜索默认筛选配置。 */
export const DEFAULT_FILE_SEARCH_OPTIONS: Readonly<WorkspaceFileSearchOptions> = Object.freeze({
  caseSensitive: false,
  exactMatch: false,
  targetType: 'all',
  patternMode: 'plain',
  excludeIgnoredAndDeps: true,
});

/** 默认一键排除的第三方依赖、缓存与构建产物目录集合（小写规范化）。 */
export const DEFAULT_EXCLUDED_DEPENDENCY_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'vendor',
  'third_party',
  'bower_components',
  'pods',
  'target',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.gradle',
  '.idea',
  '.vscode',
  'coverage',
]);

/** 解析后的单个自由词项。 */
export interface ParsedSearchTerm {
  /** 原始文本（保留正则转义与大小写）。 */
  readonly text: string;
  /** 是否由引号包裹（强制按精确字面量匹配）。 */
  readonly quoted: boolean;
  /** 匹配作用域：无路径分隔符仅匹配名称，含路径分隔符匹配相对路径。 */
  readonly scope: 'name' | 'path';
}

/** 解析后的限定词值项。 */
export interface ParsedQualifierValue {
  readonly text: string;
  readonly quoted: boolean;
}

/** 轻量查询语法解析结果。 */
export interface ParsedFileSearchQuery {
  readonly raw: string;
  readonly terms: readonly ParsedSearchTerm[];
  readonly names: readonly ParsedQualifierValue[];
  readonly excludeNames: readonly ParsedQualifierValue[];
  readonly paths: readonly ParsedQualifierValue[];
  readonly excludePaths: readonly ParsedQualifierValue[];
  /** 每个元素表示一个 `ext:` 限定词内的 OR 扩展名列表（不含前导 `.`）。 */
  readonly extensionGroups: readonly (readonly string[])[];
  readonly excludeExtensions: readonly string[];
  /** 简写排除项（如 `-vendor`、`-docs/archive`）。 */
  readonly excludeTerms: readonly string[];
  /** 语法内显式声明的目标类型（如 `type:file` / `type:dir`）。 */
  readonly explicitTargetType: FileSearchTargetType | null;
  readonly hasAnyCondition: boolean;
}

/** 参与筛选计算的候选项最小字段契约。 */
export interface FileSearchCandidateLike {
  readonly path: string;
  readonly isDir: boolean;
  readonly isIgnored?: boolean;
  readonly mountLabel?: string;
}

/** 节点名称高亮分段（与 `fileSearchTree.ts` 共用契约）。 */
export interface FileSearchHighlightSegment {
  readonly text: string;
  readonly matched: boolean;
}

/** 评估后的搜索结果快照。 */
export interface WorkspaceFileSearchEvaluation<T extends FileSearchCandidateLike> {
  readonly entries: readonly T[];
  /** 是否因严格匹配无结果而自动回退至模糊子序列匹配。 */
  readonly usedFuzzyFallback: boolean;
  /** 当正则表达式语法非法时的错误说明，否则为 `null`。 */
  readonly syntaxError: string | null;
  readonly parsed: ParsedFileSearchQuery;
  readonly effectiveOptions: WorkspaceFileSearchOptions;
}

// ==============================
// 私有词法解析与模式编译辅助
// ==============================

interface RawToken {
  readonly text: string;
  readonly quoted: boolean;
  readonly qualifierKey?: string;
  readonly negated: boolean;
}

const MAX_PATTERN_LENGTH = 256;
const QUALIFIER_KEYS = new Set(['ext', 'path', 'name', 'type', 'is']);

function normalizeSlash(input: string): string {
  return input.replace(/\\/g, '/');
}

function getEntryBasename(relPath: string): string {
  const clean = normalizeSlash(relPath).replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function getFileExtension(basename: string): string {
  const idx = basename.lastIndexOf('.');
  if (idx <= 0 || idx === basename.length - 1) return '';
  return basename.slice(idx + 1);
}

/**
 * 判定文件名是否命中指定扩展名（支持单段如 `md` 以及多段如 `test.ts`、`d.ts`、`spec.tsx`）。
 */
function matchesFileExtension(
  basename: string,
  wantedExt: string,
  caseSensitive: boolean,
): boolean {
  const cleaned = wantedExt.trim().replace(/^\.+/, '');
  if (!cleaned) return false;
  const normBase = normalizeForCompare(basename, caseSensitive);
  const normWanted = normalizeForCompare(cleaned, caseSensitive);
  if (normWanted.includes('.')) {
    return normBase.length > normWanted.length + 1 && normBase.endsWith(`.${normWanted}`);
  }
  const singleExt = getFileExtension(basename);
  return singleExt.length > 0 && normalizeForCompare(singleExt, caseSensitive) === normWanted;
}

function normalizeForCompare(value: string, caseSensitive: boolean): string {
  return caseSensitive ? value : value.toLowerCase();
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readQuotedSegment(
  source: string,
  startIdx: number,
  quoteChar: '"' | "'",
): { readonly value: string; readonly nextIdx: number } {
  let out = '';
  let i = startIdx + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '\\' && i + 1 < source.length) {
      const next = source[i + 1]!;
      if (next === quoteChar || next === '\\') {
        out += next;
        i += 2;
        continue;
      }
    }
    if (ch === quoteChar) {
      return { value: out, nextIdx: i + 1 };
    }
    out += ch;
    i += 1;
  }
  return { value: out, nextIdx: i };
}

function tokenizeSearchQuery(rawQuery: string): RawToken[] {
  const tokens: RawToken[] = [];
  const len = rawQuery.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(rawQuery[i]!)) i += 1;
    if (i >= len) break;

    let negated = false;
    if (rawQuery[i] === '-' && i + 1 < len && !/\s/.test(rawQuery[i + 1]!)) {
      negated = true;
      i += 1;
    }

    const ch = rawQuery[i]!;
    if (ch === '"' || ch === "'") {
      const { value, nextIdx } = readQuotedSegment(rawQuery, i, ch);
      i = nextIdx;
      if (value.length > 0) {
        tokens.push({ text: value, quoted: true, negated });
      }
      continue;
    }

    // 尝试解析 `<qualifier>:<value>`（支持引号值如 `path:"my docs/"`）
    const colonScanStart = i;
    let keyEnd = i;
    while (keyEnd < len && /[A-Za-z]/.test(rawQuery[keyEnd]!)) keyEnd += 1;
    if (keyEnd > colonScanStart && keyEnd < len && rawQuery[keyEnd] === ':') {
      const maybeKey = rawQuery.slice(colonScanStart, keyEnd).toLowerCase();
      if (QUALIFIER_KEYS.has(maybeKey)) {
        const valStart = keyEnd + 1;
        if (valStart >= len || /\s/.test(rawQuery[valStart]!)) {
          i = valStart;
          continue;
        }
        const firstValChar = rawQuery[valStart]!;
        if (firstValChar === '"' || firstValChar === "'") {
          const { value, nextIdx } = readQuotedSegment(rawQuery, valStart, firstValChar);
          i = nextIdx;
          if (value.length > 0) {
            tokens.push({ text: value, quoted: true, qualifierKey: maybeKey, negated });
          }
          continue;
        }
        let valEnd = valStart;
        while (valEnd < len && !/\s/.test(rawQuery[valEnd]!)) {
          if (rawQuery[valEnd] === '\\' && valEnd + 1 < len && rawQuery[valEnd + 1] === ' ') {
            valEnd += 2;
            continue;
          }
          valEnd += 1;
        }
        const val = rawQuery.slice(valStart, valEnd);
        i = valEnd;
        if (val.length > 0) {
          tokens.push({ text: val, quoted: false, qualifierKey: maybeKey, negated });
        }
        continue;
      }
    }

    let end = i;
    while (end < len && !/\s/.test(rawQuery[end]!)) {
      if (rawQuery[end] === '\\' && end + 1 < len && rawQuery[end + 1] === ' ') {
        end += 2;
        continue;
      }
      end += 1;
    }
    const text = rawQuery.slice(i, end);
    i = end;
    if (text.length > 0) {
      tokens.push({ text, quoted: false, negated });
    }
  }

  return tokens;
}

function parseTargetTypeToken(rawValue: string): FileSearchTargetType | null {
  const low = rawValue.trim().toLowerCase();
  if (low === 'file' || low === 'files' || low === 'f') return 'files';
  if (low === 'dir' || low === 'dirs' || low === 'directory' || low === 'folder' || low === 'd') {
    return 'dirs';
  }
  if (low === 'all') return 'all';
  return null;
}

function compileGlobRegExp(pattern: string, caseSensitive: boolean, pathScoped: boolean): RegExp {
  // 折叠连续 3 个及以上 `*`（如 `***` -> `**`），防止生成冗余 `.*.*` 回溯项。
  const safePattern = normalizeSlash(pattern.slice(0, MAX_PATTERN_LENGTH)).replace(/\*{3,}/g, '**');
  let regexSource = '^';
  for (let i = 0; i < safePattern.length; i += 1) {
    const ch = safePattern[i]!;
    if (ch === '*') {
      if (safePattern[i + 1] === '*') {
        // `**/` 匹配零层或多层祖先目录，其余 `**` 匹配任意字符序列
        if (safePattern[i + 2] === '/') {
          regexSource += '(?:.*/)?';
          i += 2;
        } else {
          regexSource += '.*';
          i += 1;
        }
      } else {
        regexSource += pathScoped ? '[^/]*' : '.*';
      }
    } else if (ch === '?') {
      regexSource += pathScoped ? '[^/]' : '.';
    } else {
      regexSource += escapeRegExpLiteral(ch);
    }
  }
  regexSource += '$';
  return new RegExp(regexSource, caseSensitive ? '' : 'i');
}

function compileUserRegExp(
  pattern: string,
  caseSensitive: boolean,
): { readonly regex: RegExp | null; readonly error: string | null } {
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { regex: null, error: 'pattern_too_long' };
  }
  try {
    return { regex: new RegExp(pattern, caseSensitive ? '' : 'i'), error: null };
  } catch (err: unknown) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function extractLongestLiteralFromGlob(pattern: string): string {
  const parts = normalizeSlash(pattern)
    .split(/[*?]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  parts.sort((a, b) => b.length - a.length);
  return parts[0] ?? '';
}

interface RegexQuantifierInfo {
  readonly nextIdx: number;
  /** 量词下界为 `0`（`?`、`*`、`{0,n}`），表示前导原子是可选的，不可作为必选初筛锚点。 */
  readonly optional: boolean;
  /** 量词可重复或变长（`+`、`*`、`?`、`{m,n}`），命中后须断开连续字面量段避免拼接伪字面量。 */
  readonly breaksRun: boolean;
}

function readRegexQuantifier(pattern: string, idx: number): RegexQuantifierInfo {
  if (idx >= pattern.length) {
    return { nextIdx: idx, optional: false, breaksRun: false };
  }
  const ch = pattern[idx]!;
  if (ch === '?' || ch === '*') {
    const nextIdx = idx + 1 < pattern.length && pattern[idx + 1] === '?' ? idx + 2 : idx + 1;
    return { nextIdx, optional: true, breaksRun: true };
  }
  if (ch === '+') {
    const nextIdx = idx + 1 < pattern.length && pattern[idx + 1] === '?' ? idx + 2 : idx + 1;
    return { nextIdx, optional: false, breaksRun: true };
  }
  if (ch === '{') {
    const rest = pattern.slice(idx);
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(rest);
    if (match) {
      const minCount = Number(match[1]);
      let nextIdx = idx + match[0].length;
      if (nextIdx < pattern.length && pattern[nextIdx] === '?') nextIdx += 1;
      const isExactOne = minCount === 1 && !match[0].includes(',');
      return { nextIdx, optional: minCount === 0, breaksRun: !isExactOne };
    }
  }
  return { nextIdx: idx, optional: false, breaksRun: false };
}

/**
 * 基于递归下降语法分析提取正则表达式的必选字面量锚点（最多 3 个并集分支）。
 *
 * @remarks
 * 严格排除负向断言 `(?!...)` / `(?<!...)`、可选分组 `(...)?` / `(...)*` / `(...){0,n}`
 * 与组内分支 `(a|b)` 中的非必选片段；若顶层存在 `|` 分支且各分支均含非空必选字面量（`<= 3` 支），
 * 返回多锚点供后端并集召回；任一分支无必选字面量时安全回退 `['']` 防止漏检。
 */
function extractRegexRequiredAnchors(pattern: string): readonly string[] {
  const len = pattern.length;

  const parseBranch = (
    startIdx: number,
    stopAtParen: boolean,
  ): { readonly literals: string[]; readonly nextIdx: number } => {
    const literals: string[] = [];
    let currentRun = '';
    let i = startIdx;

    const flushRun = () => {
      if (currentRun.length > 0) {
        literals.push(currentRun);
        currentRun = '';
      }
    };

    while (i < len) {
      const ch = pattern[i]!;
      if (ch === '|') break;
      if (stopAtParen && ch === ')') break;

      if (ch === '[') {
        flushRun();
        i += 1;
        while (i < len) {
          if (pattern[i] === '\\' && i + 1 < len) {
            i += 2;
            continue;
          }
          if (pattern[i] === ']') {
            i += 1;
            break;
          }
          i += 1;
        }
        i = readRegexQuantifier(pattern, i).nextIdx;
        continue;
      }

      if (ch === '(') {
        flushRun();
        let groupStart = i + 1;
        let isNegative = false;
        if (pattern[groupStart] === '?') {
          if (pattern.startsWith('?!', groupStart) || pattern.startsWith('?<!', groupStart)) {
            isNegative = true;
            groupStart += pattern.startsWith('?<!', groupStart) ? 3 : 2;
          } else if (pattern.startsWith('?:', groupStart) || pattern.startsWith('?=', groupStart)) {
            groupStart += 2;
          } else if (pattern.startsWith('?<=', groupStart)) {
            groupStart += 3;
          } else if (pattern.startsWith('?<', groupStart)) {
            const closeName = pattern.indexOf('>', groupStart + 2);
            groupStart = closeName > 0 ? closeName + 1 : groupStart + 2;
          }
        }
        const inner = parseAlternation(groupStart, true);
        i = inner.nextIdx;
        if (i < len && pattern[i] === ')') i += 1;
        const quant = readRegexQuantifier(pattern, i);
        i = quant.nextIdx;

        // 仅在非负向断言、非可选量词且组内无 `|` 分支时，组内必选字面量才对整个外层分支必选
        if (!isNegative && !quant.optional && inner.branches.length === 1) {
          for (const lit of inner.branches[0]!) {
            if (lit) literals.push(lit);
          }
        }
        continue;
      }

      if (ch === '\\' && i + 1 < len) {
        const next = pattern[i + 1]!;
        const quant = readRegexQuantifier(pattern, i + 2);
        i = quant.nextIdx;
        // `\d`/`\w`/`\s`/`\b`/`\1` 等非字面量转义断开当前连续段；标点转义如 `\.`、`\ ` 保留作字面量
        if (/[a-zA-Z0-9]/.test(next)) {
          flushRun();
        } else if (!quant.optional) {
          currentRun += next;
          if (quant.breaksRun) flushRun();
        } else {
          flushRun();
        }
        continue;
      }

      if (ch === '^' || ch === '$' || ch === '.') {
        flushRun();
        i = readRegexQuantifier(pattern, i + 1).nextIdx;
        continue;
      }

      const quant = readRegexQuantifier(pattern, i + 1);
      i = quant.nextIdx;
      if (quant.optional) {
        flushRun();
      } else {
        currentRun += ch;
        if (quant.breaksRun) flushRun();
      }
    }

    flushRun();
    return { literals, nextIdx: i };
  };

  const parseAlternation = (
    startIdx: number,
    stopAtParen: boolean,
  ): { readonly branches: string[][]; readonly nextIdx: number } => {
    const branches: string[][] = [];
    let i = startIdx;
    while (i <= len) {
      const branch = parseBranch(i, stopAtParen);
      branches.push(branch.literals);
      i = branch.nextIdx;
      if (i < len && pattern[i] === '|') {
        i += 1;
        continue;
      }
      break;
    }
    return { branches, nextIdx: i };
  };

  const parsed = parseAlternation(0, false);
  const pickBest = (list: readonly string[]): string => {
    let best = '';
    for (const s of list) {
      if (s.length > best.length) best = s;
    }
    return best;
  };

  if (parsed.branches.length === 1) {
    const best = pickBest(parsed.branches[0]!);
    return best ? [best] : [''];
  }

  if (parsed.branches.length <= 3) {
    const branchBest = parsed.branches.map(pickBest);
    if (branchBest.every((s) => s.length > 0)) {
      return Array.from(new Set(branchBest));
    }
  }
  return [''];
}

function matchesSubsequence(
  text: string,
  pattern: string,
  caseSensitive: boolean,
): number[] | null {
  if (!pattern) return [];
  const hay = normalizeForCompare(text, caseSensitive);
  const needle = normalizeForCompare(pattern, caseSensitive);
  const indices: number[] = [];
  let ti = 0;
  for (let pi = 0; pi < needle.length; pi += 1) {
    const found = hay.indexOf(needle[pi]!, ti);
    if (found < 0) return null;
    indices.push(found);
    ti = found + 1;
  }
  return indices;
}

function matchesExcludeTerm(
  relPath: string,
  basename: string,
  rawExclude: string,
  caseSensitive: boolean,
): boolean {
  const cleanExclude = normalizeSlash(rawExclude).replace(/^\/+/, '');
  if (!cleanExclude) return false;
  const normPath = normalizeForCompare(normalizeSlash(relPath), caseSensitive);
  const normBase = normalizeForCompare(basename, caseSensitive);
  const normTarget = normalizeForCompare(cleanExclude.replace(/\/+$/, ''), caseSensitive);
  if (!normTarget) return false;

  if (cleanExclude.includes('*') || cleanExclude.includes('?')) {
    const scoped = cleanExclude.includes('/');
    const re = compileGlobRegExp(cleanExclude.replace(/\/+$/, ''), caseSensitive, scoped);
    return scoped ? re.test(relPath) : re.test(basename) || relPath.split('/').some((seg) => re.test(seg));
  }

  if (cleanExclude.endsWith('/')) {
    const segments = normPath.split('/');
    return (
      segments.includes(normTarget) ||
      normPath === normTarget ||
      normPath.startsWith(`${normTarget}/`) ||
      normPath.includes(`/${normTarget}/`)
    );
  }

  if (cleanExclude.includes('/')) {
    return normPath.includes(normTarget);
  }

  // 单词排除（如 `-vendor`、`-.lock`）：命中任意路径段相等、以该词加 `.` 开头（如 `vendor.json`）或带点后缀匹配
  const segments = normPath.split('/');
  if (segments.some((seg) => seg === normTarget || seg.startsWith(`${normTarget}.`))) {
    return true;
  }
  if (normTarget.startsWith('.') && normBase.endsWith(normTarget)) {
    return true;
  }
  return false;
}

/**
 * 提取用户在 `path:`、`name:` 或带路径分隔符词项中显式点名的被排除依赖目录段（小写），
 * 供前端按需通过 `ListDirectory(includeIgnored: true)` 穿透召回并免受默认排除误杀。
 */
export function collectExplicitlyMentionedExcludedDirs(parsed: ParsedFileSearchQuery): Set<string> {
  const out = new Set<string>();
  const addSegments = (raw: string) => {
    for (const seg of normalizeSlash(raw).split('/')) {
      const cleaned = seg.trim().toLowerCase();
      if (cleaned && DEFAULT_EXCLUDED_DEPENDENCY_DIRS.has(cleaned)) {
        out.add(cleaned);
      }
    }
  };
  for (const p of parsed.paths) addSegments(p.text);
  for (const n of parsed.names) addSegments(n.text);
  for (const t of parsed.terms) {
    if (t.scope === 'path' || DEFAULT_EXCLUDED_DEPENDENCY_DIRS.has(t.text.trim().toLowerCase())) {
      addSegments(t.text);
    }
  }
  return out;
}

function collectExplicitlyMentionedDirSegments(parsed: ParsedFileSearchQuery): Set<string> {
  return collectExplicitlyMentionedExcludedDirs(parsed);
}

function hasExcludedDependencySegment(
  relPath: string,
  explicitlyMentioned: ReadonlySet<string>,
): boolean {
  const segments = normalizeSlash(relPath).split('/');
  for (const seg of segments) {
    const low = seg.toLowerCase();
    if (DEFAULT_EXCLUDED_DEPENDENCY_DIRS.has(low) && !explicitlyMentioned.has(low)) {
      return true;
    }
  }
  return false;
}

function mergeRanges(
  ranges: readonly { readonly start: number; readonly end: number }[],
): Array<{ start: number; end: number }> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges]
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (sorted.length === 0) return [];
  const merged: Array<{ start: number; end: number }> = [{ start: sorted[0]!.start, end: sorted[0]!.end }];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1]!;
    const cur = sorted[i]!;
    if (cur.start <= prev.end) {
      if (cur.end > prev.end) prev.end = cur.end;
    } else {
      merged.push({ start: cur.start, end: cur.end });
    }
  }
  return merged;
}

// ==============================
// 导出查询解析与远端初筛键提取
// ==============================

/**
 * 将原始文件树搜索字符串解析为结构化查询模型（支持引号字面量与轻量限定词）。
 *
 * @param rawQuery - 搜索框输入文本
 * @param patternMode - 可选模式（为 `'regex'` 时保留反斜杠作正则转义，不当作路径分隔符）
 * @returns 结构化查询对象 {@link ParsedFileSearchQuery}
 */
export function parseWorkspaceFileSearchQuery(
  rawQuery: string,
  patternMode: FileSearchPatternMode = 'plain',
): ParsedFileSearchQuery {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return {
      raw: rawQuery,
      terms: [],
      names: [],
      excludeNames: [],
      paths: [],
      excludePaths: [],
      extensionGroups: [],
      excludeExtensions: [],
      excludeTerms: [],
      explicitTargetType: null,
      hasAnyCondition: false,
    };
  }

  const tokens = tokenizeSearchQuery(trimmed);
  const terms: ParsedSearchTerm[] = [];
  const names: ParsedQualifierValue[] = [];
  const excludeNames: ParsedQualifierValue[] = [];
  const paths: ParsedQualifierValue[] = [];
  const excludePaths: ParsedQualifierValue[] = [];
  const extensionGroups: string[][] = [];
  const excludeExtensions: string[] = [];
  const excludeTerms: string[] = [];
  let explicitTargetType: FileSearchTargetType | null = null;

  for (const token of tokens) {
    if (token.qualifierKey === 'ext') {
      const exts = token.text
        .split(',')
        .map((s) => s.trim().replace(/^\.+/, ''))
        .filter((s) => s.length > 0);
      if (exts.length === 0) continue;
      if (token.negated) {
        excludeExtensions.push(...exts);
      } else {
        extensionGroups.push(exts);
      }
      continue;
    }

    if (token.qualifierKey === 'path') {
      if (token.negated) {
        excludePaths.push({ text: token.text, quoted: token.quoted });
      } else {
        paths.push({ text: token.text, quoted: token.quoted });
      }
      continue;
    }

    if (token.qualifierKey === 'name') {
      if (token.negated) {
        excludeNames.push({ text: token.text, quoted: token.quoted });
      } else {
        names.push({ text: token.text, quoted: token.quoted });
      }
      continue;
    }

    if (token.qualifierKey === 'type' || token.qualifierKey === 'is') {
      const parsedType = parseTargetTypeToken(token.text);
      if (parsedType) {
        if (token.negated) {
          explicitTargetType =
            parsedType === 'files' ? 'dirs' : parsedType === 'dirs' ? 'files' : explicitTargetType;
        } else {
          explicitTargetType = parsedType;
        }
      }
      continue;
    }

    if (token.negated) {
      excludeTerms.push(token.text);
      continue;
    }

    const hasPathSep =
      patternMode === 'regex' ? token.text.includes('/') : token.text.includes('/') || token.text.includes('\\');
    terms.push({
      text: token.text,
      quoted: token.quoted,
      scope: hasPathSep ? 'path' : 'name',
    });
  }

  const hasAnyCondition =
    terms.length > 0 ||
    names.length > 0 ||
    excludeNames.length > 0 ||
    paths.length > 0 ||
    excludePaths.length > 0 ||
    extensionGroups.length > 0 ||
    excludeExtensions.length > 0 ||
    excludeTerms.length > 0 ||
    explicitTargetType !== null;

  return {
    raw: rawQuery,
    terms,
    names,
    excludeNames,
    paths,
    excludePaths,
    extensionGroups,
    excludeExtensions,
    excludeTerms,
    explicitTargetType,
    hasAnyCondition,
  };
}

/**
 * 从结构化查询中提取用于后端 `CompleteMention` RPC 初筛的字面量查询词列表（最多 3 个）。
 *
 * @remarks
 * 当用户输入 `ext:md`、`path:docs/`、`*.md`、`^README.*\.md$` 等语法或模式时，直接将原文传给
 * 后端会命中 0 条；本函数提取最具区分度的安全字面量锚点（如 `README`、`docs/`、`.md`），
 * 使后端能在 10 万条工作区预算内召回目标候选，再交由前端引擎精确过滤。
 */
export function extractBackendSearchQueries(
  parsed: ParsedFileSearchQuery,
  options: WorkspaceFileSearchOptions,
): readonly string[] {
  const anchorsFromValue = (text: string, quoted: boolean): readonly string[] => {
    if (quoted || options.patternMode === 'plain') {
      const clean = normalizeSlash(text).trim();
      return clean ? [clean] : [''];
    }
    if (options.patternMode === 'glob') {
      const lit = extractLongestLiteralFromGlob(text);
      return lit ? [lit] : [''];
    }
    return extractRegexRequiredAnchors(text);
  };

  // 1. 优先从正向自由词项与 `name:` 限定词提取最具区分度的安全必选锚点集
  const bestPool: Array<readonly string[]> = [];
  for (const term of parsed.terms) {
    const anchors = anchorsFromValue(term.text, term.quoted);
    if (anchors.some((a) => a.length > 0)) bestPool.push(anchors);
  }
  for (const nameItem of parsed.names) {
    const anchors = anchorsFromValue(nameItem.text, nameItem.quoted);
    if (anchors.some((a) => a.length > 0)) bestPool.push(anchors);
  }
  if (bestPool.length > 0) {
    // 优先选择单锚点且字面量最长者；否则采用分支数最少且最短分支最长者
    bestPool.sort((a, b) => {
      if ((a.length === 1) !== (b.length === 1)) return a.length === 1 ? -1 : 1;
      const minA = Math.min(...a.map((s) => s.length));
      const minB = Math.min(...b.map((s) => s.length));
      return minB - minA;
    });
    return bestPool[0]!;
  }

  // 2. 其次从 `path:` 限定词提取路径锚点
  const pathPool: Array<readonly string[]> = [];
  for (const p of parsed.paths) {
    const anchors = anchorsFromValue(p.text, p.quoted);
    if (anchors.some((a) => a.length > 0)) pathPool.push(anchors);
  }
  if (pathPool.length > 0) {
    pathPool.sort((a, b) => {
      if ((a.length === 1) !== (b.length === 1)) return a.length === 1 ? -1 : 1;
      const minA = Math.min(...a.map((s) => s.length));
      const minB = Math.min(...b.map((s) => s.length));
      return minB - minA;
    });
    return pathPool[0]!;
  }

  // 3. 再次从 `ext:` 扩展名组提取（如 `ext:ts,tsx` -> `['.ts', '.tsx']`，最多 3 个并集召回）
  if (parsed.extensionGroups.length > 0) {
    const primaryGroup = parsed.extensionGroups[0]!;
    const queries = Array.from(new Set(primaryGroup.map((ext) => `.${ext.toLowerCase()}`))).slice(0, 3);
    if (queries.length > 0) return queries;
  }

  // 4. 纯过滤条件（如 `-vendor`、`type:dir`、纯通配符 `*` 或无必选字面量的正则）退回空词广度召回
  return [''];
}

/**
 * 针对多挂载仓库将前端路径初筛锚点改写为目标单仓 `CompleteMention` 可识别的仓内查询词。
 *
 * @remarks
 * 解决多仓下输入 `VerdorDesktop/src/index.ts` 或 `path:VerdorDesktop/src` 时，
 * 单仓后端 `slashRel` 不含挂载别名前缀导致的 0 召回问题；若锚点显式指向另一挂载仓别名，
 * 则返回 `skipMount: true` 跳过无关仓库的无效 RPC。
 */
export function resolveBackendQueryForMount(
  rawAnchor: string,
  mountLabel: string | undefined,
  allMountLabels?: readonly string[],
): { readonly query: string; readonly skipMount: boolean } {
  const normalized = normalizeSlash(rawAnchor).replace(/^\/+/, '');
  if (!normalized || !mountLabel) {
    return { query: normalized, skipMount: false };
  }
  const lowAnchor = normalized.toLowerCase();
  const lowLabel = mountLabel.toLowerCase();
  if (lowAnchor === lowLabel) {
    return { query: '', skipMount: false };
  }
  if (lowAnchor.startsWith(`${lowLabel}/`)) {
    return { query: normalized.slice(mountLabel.length + 1), skipMount: false };
  }
  if (allMountLabels && allMountLabels.length > 1) {
    for (const other of allMountLabels) {
      const lowOther = other.toLowerCase();
      if (!lowOther || lowOther === lowLabel) continue;
      if (lowAnchor === lowOther || lowAnchor.startsWith(`${lowOther}/`)) {
        return { query: normalized, skipMount: true };
      }
    }
  }
  return { query: normalized, skipMount: false };
}

/**
 * 统计当前搜索配置中与默认策略不同的条件数量（用于筛选按钮徽标与活跃条件条显隐）。
 */
export function countActiveFileSearchFilters(options: WorkspaceFileSearchOptions): number {
  let count = 0;
  if (options.caseSensitive !== DEFAULT_FILE_SEARCH_OPTIONS.caseSensitive) count += 1;
  if (options.exactMatch !== DEFAULT_FILE_SEARCH_OPTIONS.exactMatch) count += 1;
  if (options.targetType !== DEFAULT_FILE_SEARCH_OPTIONS.targetType) count += 1;
  if (options.patternMode !== DEFAULT_FILE_SEARCH_OPTIONS.patternMode) count += 1;
  if (options.excludeIgnoredAndDeps !== DEFAULT_FILE_SEARCH_OPTIONS.excludeIgnoredAndDeps) count += 1;
  return count;
}

// ==============================
// 导出核心评估与高亮纯算法
// ==============================

/**
 * 对候选工作区条目执行完整的三阶段过滤、严格匹配与零结果模糊降级评估。
 */
export function evaluateWorkspaceFileSearch<T extends FileSearchCandidateLike>(
  entries: readonly T[],
  rawQuery: string,
  optionsOverride?: Partial<WorkspaceFileSearchOptions>,
): WorkspaceFileSearchEvaluation<T> {
  const effectiveOptions: WorkspaceFileSearchOptions = {
    ...DEFAULT_FILE_SEARCH_OPTIONS,
    ...optionsOverride,
  };
  const parsed = parseWorkspaceFileSearchQuery(rawQuery, effectiveOptions.patternMode);

  if (!parsed.hasAnyCondition && !rawQuery.trim() && effectiveOptions.targetType === 'all') {
    return {
      entries,
      usedFuzzyFallback: false,
      syntaxError: null,
      parsed,
      effectiveOptions,
    };
  }

  // 预编译正则或通配符规则，若用户正则非法则立即返回结构化错误而不崩溃。
  const compiledTerms = new Map<ParsedSearchTerm, RegExp>();
  const compiledNames = new Map<ParsedQualifierValue, RegExp>();
  const compiledExcludeNames = new Map<ParsedQualifierValue, RegExp>();
  const compiledPaths = new Map<ParsedQualifierValue, RegExp>();
  const compiledExcludePaths = new Map<ParsedQualifierValue, RegExp>();

  const compileIfNeeded = (
    text: string,
    quoted: boolean,
    pathScoped: boolean,
  ): { readonly regex: RegExp | null; readonly error: string | null } => {
    if (quoted || effectiveOptions.patternMode === 'plain') {
      return { regex: null, error: null };
    }
    if (effectiveOptions.patternMode === 'glob') {
      return {
        regex: compileGlobRegExp(text, effectiveOptions.caseSensitive, pathScoped),
        error: null,
      };
    }
    return compileUserRegExp(text, effectiveOptions.caseSensitive);
  };

  for (const term of parsed.terms) {
    const res = compileIfNeeded(term.text, term.quoted, term.scope === 'path');
    if (res.error) {
      return { entries: [], usedFuzzyFallback: false, syntaxError: res.error, parsed, effectiveOptions };
    }
    if (res.regex) compiledTerms.set(term, res.regex);
  }
  for (const item of parsed.names) {
    const res = compileIfNeeded(item.text, item.quoted, false);
    if (res.error) {
      return { entries: [], usedFuzzyFallback: false, syntaxError: res.error, parsed, effectiveOptions };
    }
    if (res.regex) compiledNames.set(item, res.regex);
  }
  for (const item of parsed.excludeNames) {
    const res = compileIfNeeded(item.text, item.quoted, false);
    if (res.error) {
      return { entries: [], usedFuzzyFallback: false, syntaxError: res.error, parsed, effectiveOptions };
    }
    if (res.regex) compiledExcludeNames.set(item, res.regex);
  }
  for (const item of parsed.paths) {
    const res = compileIfNeeded(item.text, item.quoted, true);
    if (res.error) {
      return { entries: [], usedFuzzyFallback: false, syntaxError: res.error, parsed, effectiveOptions };
    }
    if (res.regex) compiledPaths.set(item, res.regex);
  }
  for (const item of parsed.excludePaths) {
    const res = compileIfNeeded(item.text, item.quoted, true);
    if (res.error) {
      return { entries: [], usedFuzzyFallback: false, syntaxError: res.error, parsed, effectiveOptions };
    }
    if (res.regex) compiledExcludePaths.set(item, res.regex);
  }

  const effectiveTargetType = parsed.explicitTargetType ?? effectiveOptions.targetType;
  const explicitlyMentionedDirs = collectExplicitlyMentionedDirSegments(parsed);
  const { caseSensitive, exactMatch, excludeIgnoredAndDeps, patternMode } = effectiveOptions;

  const matchValueAgainstTarget = (
    target: string,
    rawText: string,
    quoted: boolean,
    compiledRe: RegExp | undefined,
    forceExactWhenPlain: boolean,
  ): boolean => {
    if (compiledRe) {
      return compiledRe.test(target);
    }
    const normTarget = normalizeForCompare(target, caseSensitive);
    const normQuery = normalizeForCompare(normalizeSlash(rawText), caseSensitive);
    if (quoted || forceExactWhenPlain) {
      return normTarget === normQuery;
    }
    return normTarget.includes(normQuery);
  };

  // 硬筛选阶段：所有非自由词项条件（类型、忽略/依赖目录、排除项、ext、path、name）在严格与模糊阶段均严格生效。
  const hardFiltered: T[] = [];
  for (const entry of entries) {
    if (effectiveTargetType === 'files' && entry.isDir) continue;
    if (effectiveTargetType === 'dirs' && !entry.isDir) continue;

    const relPath = normalizeSlash(entry.path).replace(/^\/+|\/+$/g, '');
    if (!relPath) continue;
    const basename = getEntryBasename(relPath);
    const displayPath = entry.mountLabel ? `${entry.mountLabel}/${relPath}` : relPath;

    if (excludeIgnoredAndDeps) {
      if (entry.isIgnored) continue;
      if (hasExcludedDependencySegment(relPath, explicitlyMentionedDirs)) continue;
    }

    if (
      parsed.excludeTerms.some(
        (ex) =>
          matchesExcludeTerm(relPath, basename, ex, caseSensitive) ||
          (entry.mountLabel ? matchesExcludeTerm(displayPath, basename, ex, caseSensitive) : false),
      )
    ) {
      continue;
    }

    if (parsed.extensionGroups.length > 0 || parsed.excludeExtensions.length > 0) {
      if (parsed.extensionGroups.length > 0) {
        if (entry.isDir) continue;
        const ok = parsed.extensionGroups.every((group) =>
          group.some((wanted) => matchesFileExtension(basename, wanted, caseSensitive)),
        );
        if (!ok) continue;
      }
      if (
        !entry.isDir &&
        parsed.excludeExtensions.some((ex) => matchesFileExtension(basename, ex, caseSensitive))
      ) {
        continue;
      }
    }

    if (
      parsed.names.some(
        (item) =>
          !matchValueAgainstTarget(
            basename,
            item.text,
            item.quoted,
            compiledNames.get(item),
            exactMatch,
          ),
      )
    ) {
      continue;
    }
    if (
      parsed.excludeNames.some((item) =>
        matchValueAgainstTarget(
          basename,
          item.text,
          item.quoted,
          compiledExcludeNames.get(item),
          false,
        ),
      )
    ) {
      continue;
    }

    if (
      parsed.paths.some((item) => {
        const re = compiledPaths.get(item);
        return (
          !matchValueAgainstTarget(relPath, item.text, item.quoted, re, false) &&
          !(
            entry.mountLabel &&
            matchValueAgainstTarget(displayPath, item.text, item.quoted, re, false)
          )
        );
      })
    ) {
      continue;
    }
    if (
      parsed.excludePaths.some((item) => {
        const re = compiledExcludePaths.get(item);
        return (
          matchValueAgainstTarget(relPath, item.text, item.quoted, re, false) ||
          Boolean(
            entry.mountLabel &&
              matchValueAgainstTarget(displayPath, item.text, item.quoted, re, false),
          )
        );
      })
    ) {
      continue;
    }

    hardFiltered.push(entry);
  }

  if (parsed.terms.length === 0) {
    return {
      entries: hardFiltered,
      usedFuzzyFallback: false,
      syntaxError: null,
      parsed,
      effectiveOptions,
    };
  }

  // 第一阶段严格匹配：无路径分隔符仅匹配条目自身名称；含分隔符匹配相对路径。
  const strictMatches = hardFiltered.filter((entry) => {
    const relPath = normalizeSlash(entry.path).replace(/^\/+|\/+$/g, '');
    const basename = getEntryBasename(relPath);
    const displayPath = entry.mountLabel ? `${entry.mountLabel}/${relPath}` : relPath;

    return parsed.terms.every((term) => {
      const re = compiledTerms.get(term);
      if (term.scope === 'name') {
        return matchValueAgainstTarget(basename, term.text, term.quoted, re, exactMatch);
      }
      return (
        matchValueAgainstTarget(relPath, term.text, term.quoted, re, exactMatch) ||
        (entry.mountLabel
          ? matchValueAgainstTarget(displayPath, term.text, term.quoted, re, exactMatch)
          : false)
      );
    });
  });

  if (strictMatches.length > 0) {
    return {
      entries: strictMatches,
      usedFuzzyFallback: false,
      syntaxError: null,
      parsed,
      effectiveOptions,
    };
  }

  // 降级模糊匹配：仅在常规模式、未勾选精确匹配、且不包含引号字面量时于严格匹配 0 条后回退；
  // 无路径分隔符词项仅在条目自身名称内做子序列模糊匹配，绝不跨祖先目录拼凑散落字符噪音。
  const allowFuzzyFallback =
    patternMode === 'plain' && !exactMatch && !parsed.terms.some((term) => term.quoted);
  if (!allowFuzzyFallback) {
    return {
      entries: [],
      usedFuzzyFallback: false,
      syntaxError: null,
      parsed,
      effectiveOptions,
    };
  }

  const fuzzyMatches = hardFiltered.filter((entry) => {
    const relPath = normalizeSlash(entry.path).replace(/^\/+|\/+$/g, '');
    const basename = getEntryBasename(relPath);
    const displayPath = entry.mountLabel ? `${entry.mountLabel}/${relPath}` : relPath;
    return parsed.terms.every((term) => {
      const q = normalizeSlash(term.text);
      if (term.scope === 'name') {
        return matchesSubsequence(basename, q, caseSensitive) !== null;
      }
      return (
        matchesSubsequence(relPath, q, caseSensitive) !== null ||
        (entry.mountLabel ? matchesSubsequence(displayPath, q, caseSensitive) !== null : false)
      );
    });
  });

  return {
    entries: fuzzyMatches,
    usedFuzzyFallback: fuzzyMatches.length > 0,
    syntaxError: null,
    parsed,
    effectiveOptions,
  };
}

/**
 * 计算文件树节点名称的命中高亮分段（支持三阶段语法、大小写、通配符、正则与模糊回退）。
 */
export function computeFileSearchHighlightSegments(
  name: string,
  rawQuery: string,
  options?: Partial<WorkspaceFileSearchOptions> & { readonly fuzzy?: boolean },
): FileSearchHighlightSegment[] {
  if (!name) return [];
  const trimmed = rawQuery.trim();
  if (!trimmed) return [{ text: name, matched: false }];

  const effectiveOptions: WorkspaceFileSearchOptions = {
    ...DEFAULT_FILE_SEARCH_OPTIONS,
    ...options,
  };
  const { caseSensitive, patternMode } = effectiveOptions;
  const fuzzy = options?.fuzzy === true;
  const parsed = parseWorkspaceFileSearchQuery(trimmed, patternMode);
  const ranges: Array<{ start: number; end: number }> = [];

  const addSubstringMatches = (needle: string) => {
    if (!needle) return;
    const hay = normalizeForCompare(name, caseSensitive);
    const normNeedle = normalizeForCompare(needle, caseSensitive);
    let cursor = 0;
    while (cursor < hay.length) {
      const idx = hay.indexOf(normNeedle, cursor);
      if (idx < 0) break;
      ranges.push({ start: idx, end: idx + normNeedle.length });
      cursor = idx + normNeedle.length;
    }
  };

  const addRegexMatches = (pattern: string) => {
    const { regex } = compileUserRegExp(pattern, caseSensitive);
    if (!regex) return;
    const flags = caseSensitive ? 'g' : 'gi';
    const globalRe = new RegExp(regex.source, flags);
    let match: RegExpExecArray | null;
    let guard = 0;
    while ((match = globalRe.exec(name)) !== null && guard < 64) {
      guard += 1;
      if (match[0].length > 0) {
        ranges.push({ start: match.index, end: match.index + match[0].length });
      } else {
        globalRe.lastIndex += 1;
      }
    }
  };

  const addPatternToken = (text: string, quoted: boolean, splitPathSegments: boolean) => {
    if (!text) return;
    if (!quoted && patternMode === 'regex') {
      addRegexMatches(text);
      return;
    }
    if (!quoted && patternMode === 'glob') {
      const parts = normalizeSlash(text)
        .split(/[/*?]+/)
        .filter((s) => s.length > 0);
      for (const part of parts) addSubstringMatches(part);
      return;
    }
    const clean = normalizeSlash(text);
    const prevCount = ranges.length;
    addSubstringMatches(clean);
    if (splitPathSegments && ranges.length === prevCount && clean.includes('/')) {
      const segs = clean
        .split('/')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .sort((a, b) => b.length - a.length);
      for (const seg of segs) {
        const before = ranges.length;
        addSubstringMatches(seg);
        if (ranges.length > before) break;
      }
    }
  };

  for (const term of parsed.terms) {
    addPatternToken(term.text, term.quoted, term.scope === 'path');
  }
  for (const item of parsed.names) {
    addPatternToken(item.text, item.quoted, false);
  }
  for (const item of parsed.paths) {
    addPatternToken(item.text, item.quoted, true);
  }
  for (const group of parsed.extensionGroups) {
    const matchedExt = group.find((ext) => matchesFileExtension(name, ext, caseSensitive));
    if (matchedExt) {
      const cleaned = matchedExt.trim().replace(/^\.+/, '');
      const start = name.length - cleaned.length - 1;
      if (start >= 0) {
        ranges.push({ start, end: name.length });
      }
    }
  }

  // 模糊回退模式下，若无连续子串命中，高亮节点名中的子序列匹配字符。
  if (ranges.length === 0 && fuzzy && patternMode === 'plain') {
    for (const term of parsed.terms) {
      if (term.quoted) continue;
      const indices = matchesSubsequence(name, normalizeSlash(term.text), caseSensitive);
      if (indices) {
        for (const idx of indices) {
          ranges.push({ start: idx, end: idx + 1 });
        }
      }
    }
  }

  const merged = mergeRanges(ranges);
  if (merged.length === 0) {
    return [{ text: name, matched: false }];
  }

  const segments: FileSearchHighlightSegment[] = [];
  let pos = 0;
  for (const r of merged) {
    if (r.start > pos) {
      segments.push({ text: name.slice(pos, r.start), matched: false });
    }
    segments.push({ text: name.slice(r.start, r.end), matched: true });
    pos = r.end;
  }
  if (pos < name.length) {
    segments.push({ text: name.slice(pos), matched: false });
  }
  return segments;
}

/**
 * `[Renderer]` 通用声明式 GitHub 风格限定词搜索语法解析、高亮分词与光标感知补全纯函数模块。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0008`：
 * - 完全由 `ViewNode.propsJson` 驱动（`qualifiers` / `presets` / `scopeStateKey`），零业务插件硬编码；
 * - 保证高亮分词拼接后与原字符串逐字符相等，确保透明 `<input>` 光标、选区与 IME 组合输入 1:1 像素对齐。
 *
 * @packageDocumentation
 */

// ==============================
// 导出限定词配置、分词与补全契约
// ==============================

/** 单个限定词候选值定义。 */
export interface QualifierValueOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly scopes?: readonly string[];
}

/** 单个限定词键定义（如 `is:`、`state:`、`author:`）。 */
export interface QualifierDefinition {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  readonly icon?: string;
  readonly scopes?: readonly string[];
  readonly values: readonly QualifierValueOption[];
}

/** 快捷筛选预设（一键切换整个查询串）。 */
export interface SearchPresetOption {
  readonly label: string;
  readonly query: string;
  readonly scopes?: readonly string[];
}

/** `kind: "search"` (`mode: "qualifier"`) 归一化配置。 */
export interface QualifierSearchConfig {
  readonly placeholder: string;
  readonly accountHandle?: string;
  readonly scopeStateKey?: string;
  readonly qualifiers: readonly QualifierDefinition[];
  readonly presets: readonly SearchPresetOption[];
}

/** 行内高亮层使用的逐字符保真分词片段。 */
export type DisplaySearchSegment =
  | { readonly kind: 'whitespace'; readonly text: string }
  | { readonly kind: 'qualifier'; readonly prefix: string; readonly value: string }
  | { readonly kind: 'mention'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string };

/** 补全下拉中的单条候选动作。 */
export interface SearchAutocompleteSuggestion {
  readonly id: string;
  readonly kind: 'qualifier' | 'value' | 'mention';
  readonly keyHint?: string;
  readonly label: string;
  readonly description?: string;
  readonly icon?: string;
  readonly insertText: string;
  readonly keepOpen: boolean;
}

/** 基于当前光标位置解析出的补全弹窗状态。 */
export interface SearchAutocompleteContext {
  readonly mode: 'qualifiers' | 'values' | 'mentions';
  readonly activeQualifierKey?: string;
  readonly tokenStart: number;
  readonly tokenEnd: number;
  readonly suggestions: readonly SearchAutocompleteSuggestion[];
  readonly presets: readonly SearchPresetOption[];
}

// ==============================
// 导出配置归一化与语法高亮分词
// ==============================

/**
 * 从 `ViewNode.propsJson` 解析通用的限定词搜索配置。
 */
export function parseQualifierSearchConfig(props: Record<string, unknown>): QualifierSearchConfig {
  const placeholder = typeof props.placeholder === 'string' ? props.placeholder : '';
  const accountHandle =
    typeof props.accountHandle === 'string' && props.accountHandle.trim()
      ? props.accountHandle.trim()
      : undefined;
  const scopeStateKey =
    typeof props.scopeStateKey === 'string' && props.scopeStateKey.trim()
      ? props.scopeStateKey.trim()
      : undefined;

  const qualifiers: QualifierDefinition[] = [];
  if (Array.isArray(props.qualifiers)) {
    for (const raw of props.qualifiers) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const key = String(rec.key ?? '').trim().toLowerCase();
      if (!key) continue;
      const values: QualifierValueOption[] = [];
      if (Array.isArray(rec.values)) {
        for (const vRaw of rec.values) {
          if (!vRaw || typeof vRaw !== 'object' || Array.isArray(vRaw)) continue;
          const vr = vRaw as Record<string, unknown>;
          const val = String(vr.value ?? '').trim();
          if (!val) continue;
          values.push({
            value: val,
            label: String(vr.label ?? val).trim() || val,
            ...(typeof vr.description === 'string' && vr.description.trim()
              ? { description: vr.description.trim() }
              : {}),
            ...(Array.isArray(vr.scopes) ? { scopes: toCleanStrings(vr.scopes) } : {}),
          });
        }
      }
      qualifiers.push({
        key,
        label: String(rec.label ?? key).trim() || key,
        ...(typeof rec.description === 'string' && rec.description.trim()
          ? { description: rec.description.trim() }
          : {}),
        ...(typeof rec.icon === 'string' && rec.icon.trim() ? { icon: rec.icon.trim() } : {}),
        ...(Array.isArray(rec.scopes) ? { scopes: toCleanStrings(rec.scopes) } : {}),
        values,
      });
    }
  }

  const presets: SearchPresetOption[] = [];
  if (Array.isArray(props.presets)) {
    for (const raw of props.presets) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const label = String(rec.label ?? '').trim();
      if (!label) continue;
      presets.push({
        label,
        query: typeof rec.query === 'string' ? rec.query : '',
        ...(Array.isArray(rec.scopes) ? { scopes: toCleanStrings(rec.scopes) } : {}),
      });
    }
  }

  return {
    placeholder,
    accountHandle,
    scopeStateKey,
    qualifiers,
    presets,
  };
}

/**
 * 将搜索字符串拆分为逐字符保真的语法高亮片段（支持 `-key:val`、`key:"quoted val"` 与 `@me`）。
 */
export function tokenizeQualifierDisplay(raw: string): DisplaySearchSegment[] {
  if (!raw) return [];
  const segments: DisplaySearchSegment[] = [];
  let i = 0;
  const n = raw.length;

  while (i < n) {
    if (isWhitespaceChar(raw[i])) {
      const start = i;
      while (i < n && isWhitespaceChar(raw[i])) i += 1;
      segments.push({ kind: 'whitespace', text: raw.slice(start, i) });
      continue;
    }

    // 扫描完整非空白 token（允许内部含成对引号）。
    const start = i;
    let quote: string | null = null;
    while (i < n) {
      const ch = raw[i];
      if (quote) {
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (isWhitespaceChar(ch)) break;
      i += 1;
    }

    const token = raw.slice(start, i);
    const qualMatch = /^(-?[a-zA-Z][a-zA-Z0-9_-]*:)(.*)$/.exec(token);
    if (qualMatch) {
      segments.push({
        kind: 'qualifier',
        prefix: qualMatch[1],
        value: qualMatch[2],
      });
    } else if (/^@[a-zA-Z0-9_-]+$/.test(token)) {
      segments.push({ kind: 'mention', text: token });
    } else {
      segments.push({ kind: 'text', text: token });
    }
  }

  return segments;
}

// ==============================
// 导出光标感知补全状态与插入变换
// ==============================

/**
 * 根据当前输入文本、光标偏移与活跃标签作用域计算补全候选项列表。
 */
export function resolveAutocompleteContext(
  raw: string,
  cursorPos: number,
  config: QualifierSearchConfig,
  activeScope?: string,
): SearchAutocompleteContext {
  const safeCursor = Math.max(0, Math.min(cursorPos, raw.length));
  const { start, end, token } = findTokenBoundsAtCursor(raw, safeCursor);

  // 若传入的历史缓存作用域已不在当前配置声明的作用域集合内，自动回落为无作用域过滤，防止补全空白。
  const declaredScopes = new Set<string>();
  for (const q of config.qualifiers) {
    for (const sc of q.scopes ?? []) declaredScopes.add(sc.toLowerCase());
  }
  const effectiveScope =
    activeScope && (declaredScopes.size === 0 || declaredScopes.has(activeScope.toLowerCase()))
      ? activeScope
      : undefined;

  const scopedQualifiers = config.qualifiers.filter((q) => matchesScope(q.scopes, effectiveScope));
  const scopedPresets = config.presets.filter((p) => matchesScope(p.scopes, effectiveScope));

  // 1. 光标位于 `key:partialValue` 之内：优先提示该限定词候选值。
  const kvMatch = /^(-?)([a-zA-Z][a-zA-Z0-9_-]*):(.*)$/.exec(token);
  if (kvMatch) {
    const negPrefix = kvMatch[1];
    const keyLower = kvMatch[2].toLowerCase();
    const rawVal = kvMatch[3];
    const cleanVal = rawVal.replace(/^["']/, '').toLowerCase();
    const matchedDef = scopedQualifiers.find((q) => q.key === keyLower);

    if (matchedDef) {
      const suggestions: SearchAutocompleteSuggestion[] = matchedDef.values
        .filter((v) => matchesScope(v.scopes, effectiveScope))
        .filter(
          (v) =>
            !cleanVal ||
            v.value.toLowerCase().includes(cleanVal) ||
            v.label.toLowerCase().includes(cleanVal),
        )
        .map((v) => ({
          id: `val:${matchedDef.key}:${v.value}`,
          kind: 'value',
          keyHint: `${negPrefix}${matchedDef.key}:${v.value}`,
          label: v.label,
          description: v.description,
          icon: matchedDef.icon,
          insertText: `${negPrefix}${matchedDef.key}:${quoteIfNeeded(v.value)} `,
          keepOpen: false,
        }));

      return {
        mode: 'values',
        activeQualifierKey: matchedDef.key,
        tokenStart: start,
        tokenEnd: end,
        suggestions,
        presets: scopedPresets,
      };
    }
  }

  // 2. 光标正在输入裸 `@` 提及（如 `@` / `@m` / `@me`）：快捷提示 `@me` 及常用身份限定词。
  if (token.startsWith('@')) {
    const needle = token.slice(1).toLowerCase();
    const handleDesc = config.accountHandle || undefined;
    const mentionCandidates: SearchAutocompleteSuggestion[] = (
      [
        {
          id: 'mention:@me',
          kind: 'mention' as const,
          keyHint: '@me',
          label: '@me',
          description: handleDesc,
          icon: 'at-sign',
          insertText: '@me ',
          keepOpen: false,
        },
        ...scopedQualifiers
          .filter((q) => q.values.some((v) => v.value.toLowerCase() === '@me'))
          .map((q) => ({
            id: `mention:${q.key}:@me`,
            kind: 'mention' as const,
            keyHint: `${q.key}:@me`,
            label: q.label,
            description: q.description,
            icon: q.icon,
            insertText: `${q.key}:@me `,
            keepOpen: false,
          })),
      ] as SearchAutocompleteSuggestion[]
    ).filter(
      (item) =>
        !needle ||
        item.label.toLowerCase().includes(needle) ||
        (item.keyHint?.toLowerCase().includes(needle) ?? false),
    );

    return {
      mode: 'mentions',
      tokenStart: start,
      tokenEnd: end,
      suggestions: mentionCandidates,
      presets: scopedPresets,
    };
  }

  // 3. 常规限定词键补全（按前缀与标签过滤，选中后自动补 `:` 并保持弹窗打开选值）。
  const negPrefix = token.startsWith('-') ? '-' : '';
  const needle = (negPrefix ? token.slice(1) : token).toLowerCase();
  const suggestions: SearchAutocompleteSuggestion[] = scopedQualifiers
    .filter(
      (q) =>
        !needle ||
        q.key.toLowerCase().includes(needle) ||
        q.label.toLowerCase().includes(needle),
    )
    .map((q) => ({
      id: `qual:${q.key}`,
      kind: 'qualifier',
      keyHint: `${negPrefix}${q.key}:`,
      label: q.label,
      description: q.description,
      icon: q.icon,
      insertText: `${negPrefix}${q.key}:`,
      keepOpen: q.values.length > 0,
    }));

  return {
    mode: 'qualifiers',
    tokenStart: start,
    tokenEnd: end,
    suggestions,
    presets: scopedPresets,
  };
}

/**
 * 将选中的补全建议应用至原字符串并计算新光标位置。
 */
export function applyAutocompleteSuggestion(
  raw: string,
  tokenStart: number,
  tokenEnd: number,
  suggestion: Pick<SearchAutocompleteSuggestion, 'insertText' | 'keepOpen'>,
): { readonly nextValue: string; readonly nextCursor: number; readonly keepOpen: boolean } {
  const before = raw.slice(0, tokenStart);
  const after = raw.slice(tokenEnd);
  let inserted = suggestion.insertText;
  if (inserted.endsWith(' ') && after.startsWith(' ')) {
    inserted = inserted.slice(0, -1);
  }
  const nextValue = `${before}${inserted}${after}`;
  const nextCursor = before.length + inserted.length;
  return {
    nextValue,
    nextCursor,
    keepOpen: suggestion.keepOpen,
  };
}

// ==============================
// 私有辅助函数
// ==============================

function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function matchesScope(scopes: readonly string[] | undefined, activeScope?: string): boolean {
  if (!scopes || scopes.length === 0 || !activeScope) return true;
  return scopes.some((s) => s.toLowerCase() === activeScope.toLowerCase());
}

function quoteIfNeeded(val: string): string {
  return /\s/.test(val) ? `"${val.replace(/"/g, '\\"')}"` : val;
}

function toCleanStrings(list: readonly unknown[]): string[] {
  return list.map((x) => String(x ?? '').trim()).filter(Boolean);
}

function findTokenBoundsAtCursor(
  raw: string,
  cursorPos: number,
): { readonly start: number; readonly end: number; readonly token: string } {
  let start = cursorPos;
  while (start > 0 && !isWhitespaceChar(raw[start - 1])) {
    start -= 1;
  }
  let end = cursorPos;
  while (end < raw.length && !isWhitespaceChar(raw[end])) {
    end += 1;
  }
  return {
    start,
    end,
    token: raw.slice(start, end),
  };
}

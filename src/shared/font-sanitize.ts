/**
 * `[Shared]` 三域字体偏好白名单校验与 CSS 防注入清洗纯函数模块（`design/0024`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严格零宿主依赖（无 Node / Electron / DOM），
 * 供主进程 `store-sanitize.ts`、纯 Web `platform/web/storage.ts` 与渲染层 `lib/fonts/` 共同复用，
 * 确保任意恶意或损坏的持久化配置在写盘与注入 DOM 前均经过同一套白名单清洗。
 */

import type {
  CodeFontScale,
  DesktopFontPreferences,
  FontPreferenceValue,
  MarkdownReadingScale,
} from './types/preferences';

// ==============================
// 导出默认字体偏好与合法预设白名单
// ==============================

/** 三类语义字体域标识。 */
export type FontSanitizeDomain = 'ui' | 'prose' | 'code';

/** 允许的「软件界面字体」内置预设 ID 白名单（不含 `preset:` 前缀）。 */
export const VALID_UI_FONT_PRESET_IDS: ReadonlySet<string> = new Set([
  'modern-sans',
  'humanist-sans',
  'system-clean',
]);

/** 允许的「对话输出内容字体」内置预设 ID 白名单（不含 `preset:` 前缀）。 */
export const VALID_PROSE_FONT_PRESET_IDS: ReadonlySet<string> = new Set([
  'clean-sans',
  'editorial-serif',
  'humanist-reading',
]);

/** 允许的「代码字体」内置预设 ID 白名单（不含 `preset:` 前缀）。 */
export const VALID_CODE_FONT_PRESET_IDS: ReadonlySet<string> = new Set([
  'system-mono',
  'apple-mono',
  'windows-mono',
  'fira-code',
]);

/** 允许的代码字号三档枚举白名单。 */
export const VALID_CODE_FONT_SCALES: ReadonlySet<CodeFontScale> = new Set(['sm', 'md', 'lg']);

/** 软件界面字号安全下限（像素）。 */
export const UI_FONT_SIZE_MIN = 11;
/** 软件界面字号安全上限（像素）。 */
export const UI_FONT_SIZE_MAX = 16;
/** 软件界面默认字号（像素）。 */
export const UI_FONT_SIZE_DEFAULT = 13;

/** 对话与文档阅读字号安全下限（像素）。 */
export const PROSE_FONT_SIZE_MIN = 12;
/** 对话与文档阅读字号安全上限（像素）。 */
export const PROSE_FONT_SIZE_MAX = 20;
/** 对话与文档阅读默认字号（像素）。 */
export const PROSE_FONT_SIZE_DEFAULT = 15;

/** 代码区域字号安全下限（像素）。 */
export const CODE_FONT_SIZE_MIN = 10;
/** 代码区域字号安全上限（像素）。 */
export const CODE_FONT_SIZE_MAX = 18;
/** 代码区域默认字号（像素）。 */
export const CODE_FONT_SIZE_DEFAULT = 12;

/** 三域字体与三域字号的默认持久化偏好快照。 */
export const DEFAULT_FONT_PREFERENCES: Readonly<Required<DesktopFontPreferences>> = Object.freeze({
  ui: 'default',
  prose: 'inherit-ui',
  code: 'default',
  uiFontSizePx: UI_FONT_SIZE_DEFAULT,
  proseFontSizePx: PROSE_FONT_SIZE_DEFAULT,
  codeFontSizePx: CODE_FONT_SIZE_DEFAULT,
  codeScale: 'md',
  codeLigatures: true,
});

/** 校验像素字号是否为安全闭区间内的有限整数。 */
export function isValidFontSizePx(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** 将数值字号四舍五入并钳位至安全闭区间。 */
export function clampFontSizePx(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 旧三档代码尺度映射到基准像素字号。 */
export function codeScaleToPx(scale: CodeFontScale): number {
  return scale === 'sm' ? 11 : scale === 'lg' ? 13 : 12;
}

/** 代码像素字号映射回兼容三档尺度标签。 */
export function pxToCodeScale(px: number): CodeFontScale {
  return px <= 11 ? 'sm' : px >= 13 ? 'lg' : 'md';
}

/** 旧三档阅读尺度映射到基准像素字号。 */
export function markdownScaleToPx(scale: MarkdownReadingScale): number {
  return scale === 'sm' ? 14 : scale === 'lg' ? 16 : 15;
}

/** 阅读像素字号映射回兼容三档尺度标签。 */
export function pxToMarkdownScale(px: number): MarkdownReadingScale {
  return px <= 14 ? 'sm' : px >= 16 ? 'lg' : 'md';
}

// ==============================
// 导出清洗与归一化纯函数
// ==============================

/**
 * 清洗并校验本机字体族名称（不含 `system:` 前缀），拦截 CSS 注入字符、控制字符与非法关键字。
 *
 * @param raw - 原始字体族名称输入
 * @returns 清洗后的安全字族名；不合法时返回 `null`
 */
export function sanitizeSystemFontFamily(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  if (CONTROL_CHAR_RE.test(raw) || DANGEROUS_CSS_CHAR_RE.test(raw)) {
    return null;
  }
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized.length < 1 || normalized.length > MAX_FONT_FAMILY_LENGTH) {
    return null;
  }
  if (FORBIDDEN_CSS_KEYWORDS.has(normalized.toLowerCase())) {
    return null;
  }
  return normalized;
}

/**
 * 按字体域白名单校验 `prose` 域字体槽位值（允许 `'inherit-ui'` 继承界面字族）。
 *
 * @param domain - 固定为 `'prose'`
 * @param raw - 原始槽位值
 * @returns 合法且经过清洗的 {@link FontPreferenceValue}；不合法时返回 `undefined`
 */
export function sanitizeFontPreferenceValue(
  domain: 'prose',
  raw: unknown,
): FontPreferenceValue | undefined;
/**
 * 按字体域白名单校验 `ui` 或 `code` 域字体槽位值（禁止 `'inherit-ui'`）。
 *
 * @param domain - `'ui'` 或 `'code'`
 * @param raw - 原始槽位值
 * @returns 合法且经过清洗的字体槽位值（不含 `'inherit-ui'`）；不合法时返回 `undefined`
 */
export function sanitizeFontPreferenceValue(
  domain: 'ui' | 'code',
  raw: unknown,
): Exclude<FontPreferenceValue, 'inherit-ui'> | undefined;
/**
 * 按动态字体域白名单校验单个字体槽位值。
 *
 * @param domain - 所属语义域（`'ui'` / `'prose'` / `'code'`）
 * @param raw - 原始槽位值
 * @returns 合法且经过清洗的 {@link FontPreferenceValue}；不合法时返回 `undefined`
 */
export function sanitizeFontPreferenceValue(
  domain: FontSanitizeDomain,
  raw: unknown,
): FontPreferenceValue | undefined;
/** 实现签名：按字体域白名单统一校验并清洗单个字体槽位值。 */
export function sanitizeFontPreferenceValue(
  domain: FontSanitizeDomain,
  raw: unknown,
): FontPreferenceValue | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed === 'default') {
    return 'default';
  }
  if (trimmed === 'inherit-ui') {
    return domain === 'prose' ? 'inherit-ui' : undefined;
  }
  if (trimmed.startsWith('preset:')) {
    const presetId = trimmed.slice('preset:'.length);
    const allowed = PRESET_SET_BY_DOMAIN[domain];
    return allowed.has(presetId) ? (`preset:${presetId}` as FontPreferenceValue) : undefined;
  }
  if (trimmed.startsWith('system:')) {
    const rawFamily = trimmed.slice('system:'.length);
    const safeFamily = sanitizeSystemFontFamily(rawFamily);
    return safeFamily ? (`system:${safeFamily}` as FontPreferenceValue) : undefined;
  }
  return undefined;
}

/**
 * 按白名单清洗完整的 {@link DesktopFontPreferences} 对象，剔除任何未知或非法字段。
 *
 * @param raw - 来自磁盘、`localStorage` 或调用方的未知字体偏好对象
 * @returns 至少包含一个有效字段的清洗后偏好对象；全部非法或缺失时返回 `undefined`
 */
export function sanitizeFontPreferences(raw: unknown): DesktopFontPreferences | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const candidate = raw as Record<string, unknown>;
  const result: DesktopFontPreferences = {};
  let hasField = false;

  const ui = sanitizeFontPreferenceValue('ui', candidate.ui);
  if (ui !== undefined) {
    result.ui = ui;
    hasField = true;
  }

  const prose = sanitizeFontPreferenceValue('prose', candidate.prose);
  if (prose !== undefined) {
    result.prose = prose;
    hasField = true;
  }

  const code = sanitizeFontPreferenceValue('code', candidate.code);
  if (code !== undefined) {
    result.code = code;
    hasField = true;
  }

  if (isValidFontSizePx(candidate.uiFontSizePx, UI_FONT_SIZE_MIN, UI_FONT_SIZE_MAX)) {
    result.uiFontSizePx = candidate.uiFontSizePx;
    hasField = true;
  }

  if (isValidFontSizePx(candidate.proseFontSizePx, PROSE_FONT_SIZE_MIN, PROSE_FONT_SIZE_MAX)) {
    result.proseFontSizePx = candidate.proseFontSizePx;
    hasField = true;
  }

  if (isValidFontSizePx(candidate.codeFontSizePx, CODE_FONT_SIZE_MIN, CODE_FONT_SIZE_MAX)) {
    result.codeFontSizePx = candidate.codeFontSizePx;
    hasField = true;
  }

  if (
    typeof candidate.codeScale === 'string' &&
    VALID_CODE_FONT_SCALES.has(candidate.codeScale as CodeFontScale)
  ) {
    result.codeScale = candidate.codeScale as CodeFontScale;
    hasField = true;
  }

  if (typeof candidate.codeLigatures === 'boolean') {
    result.codeLigatures = candidate.codeLigatures;
    hasField = true;
  }

  return hasField ? result : undefined;
}

/**
 * 将可选或部分字体偏好清洗并补齐为完整的 `Required<DesktopFontPreferences>`。
 *
 * @param raw - 可选或未知的字体偏好输入
 * @param fallbackMarkdownScale - 旧版独立 `markdownScale` 兜底（当未保存 `proseFontSizePx` 时平滑迁移）
 * @returns 全部字段均有确定合法值的完整字体偏好对象
 */
export function normalizeFontPreferences(
  raw: unknown,
  fallbackMarkdownScale?: MarkdownReadingScale,
): Required<DesktopFontPreferences> {
  const sanitized = sanitizeFontPreferences(raw);
  const codeFontSizePx =
    sanitized?.codeFontSizePx ??
    (sanitized?.codeScale ? codeScaleToPx(sanitized.codeScale) : DEFAULT_FONT_PREFERENCES.codeFontSizePx);
  const codeScale =
    sanitized?.codeFontSizePx !== undefined
      ? pxToCodeScale(sanitized.codeFontSizePx)
      : (sanitized?.codeScale ?? DEFAULT_FONT_PREFERENCES.codeScale);
  const proseFontSizePx =
    sanitized?.proseFontSizePx ??
    (fallbackMarkdownScale
      ? markdownScaleToPx(fallbackMarkdownScale)
      : DEFAULT_FONT_PREFERENCES.proseFontSizePx);

  return {
    ui: sanitized?.ui ?? DEFAULT_FONT_PREFERENCES.ui,
    prose: sanitized?.prose ?? DEFAULT_FONT_PREFERENCES.prose,
    code: sanitized?.code ?? DEFAULT_FONT_PREFERENCES.code,
    uiFontSizePx: sanitized?.uiFontSizePx ?? DEFAULT_FONT_PREFERENCES.uiFontSizePx,
    proseFontSizePx,
    codeFontSizePx,
    codeScale,
    codeLigatures: sanitized?.codeLigatures ?? DEFAULT_FONT_PREFERENCES.codeLigatures,
  };
}

// ==============================
// 私有校验常量与映射
// ==============================

const MAX_FONT_FAMILY_LENGTH = 80;

// 控制字符（含 \r \n \t、ASCII C0 与 C1 控制位 U+0080–U+009F）
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/;

// CSS 危险注入字符白名单反集：严禁分号、花括号、括号、引号、反斜杠、斜杠、尖括号与 @ 规则符
const DANGEROUS_CSS_CHAR_RE = /[;{}()"'\\/<>@]/;

// 禁止被当作本机字族名写入的 CSS 全局关键字与表达式关键字
const FORBIDDEN_CSS_KEYWORDS: ReadonlySet<string> = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'default',
  'none',
  'expression',
  'url',
  'var',
  'calc',
]);

const PRESET_SET_BY_DOMAIN: Readonly<Record<FontSanitizeDomain, ReadonlySet<string>>> = {
  ui: VALID_UI_FONT_PRESET_IDS,
  prose: VALID_PROSE_FONT_PRESET_IDS,
  code: VALID_CODE_FONT_PRESET_IDS,
};

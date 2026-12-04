/**
 * `[Renderer]` 三域安全字体栈与代码排版尺度合成纯函数（`design/0024`）。
 *
 * @remarks
 * 根据 {@link DesktopFontPreferences} 确定性生成：
 * - 带跨平台 CJK 中文兜底与 Emoji 兜底的 `--font-ui` / `--font-prose` / `--font-code` 字族栈；
 * - 三档代码字号（`11 / 12 / 13px`）、行高（`18 / 20 / 22px`）与 `FileTree` 虚拟行高（`26 / 28 / 30px`）；
 * - `isProseCustom`（控制 `editorial` 预设衬线标题优先级）与精确递增的 `codeRevision`。
 */

import { normalizeFontPreferences, sanitizeSystemFontFamily } from '@shared/font-sanitize';
import type {
  CodeFontScale,
  DesktopFontPreferences,
  FontPreferenceValue,
} from '@shared/types/preferences';
import {
  BUNDLED_CODE_FONT_FAMILY,
  CJK_SANS_FALLBACK,
  CJK_SERIF_FALLBACK,
  DEFAULT_CODE_FAMILIES,
  DEFAULT_UI_FAMILIES,
  EMOJI_FALLBACK,
  findFontPreset,
} from './presets';

// ==============================
// 导出运行时字体快照与尺度映射
// ==============================

/** 代码字号三档精确像素度量。 */
export interface CodeScaleMetrics {
  readonly codeFontSizePx: 11 | 12 | 13;
  readonly codeLineHeightPx: 18 | 20 | 22;
  readonly fileTreeRowHeightPx: 26 | 28 | 30;
}

/** 三档 `codeScale` 到像素度量的唯一权威映射表。 */
export const CODE_SCALE_METRICS: Readonly<Record<CodeFontScale, CodeScaleMetrics>> = Object.freeze({
  sm: Object.freeze({ codeFontSizePx: 11, codeLineHeightPx: 18, fileTreeRowHeightPx: 26 }),
  md: Object.freeze({ codeFontSizePx: 12, codeLineHeightPx: 20, fileTreeRowHeightPx: 28 }),
  lg: Object.freeze({ codeFontSizePx: 13, codeLineHeightPx: 22, fileTreeRowHeightPx: 30 }),
});

/** 解析后的三域运行时字体与代码排版快照。 */
export interface ResolvedFontState {
  readonly ui: string;
  readonly prose: string;
  readonly code: string;
  readonly codeScale: CodeFontScale;
  /** 代码区域像素字号（11 / 12 / 13），供 `@xterm/xterm` 等非 CSS 引擎直读。 */
  readonly codeFontSizePx: 11 | 12 | 13;
  /** 代码区域像素行高（18 / 20 / 22）。 */
  readonly codeLineHeightPx: 18 | 20 | 22;
  /** Right Side `FileTree` 虚拟列表单行像素高度（26 / 28 / 30）。 */
  readonly fileTreeRowHeightPx: 26 | 28 | 30;
  /** 是否启用代码连字。 */
  readonly codeLigatures: boolean;
  /** 用户是否为对话输出内容显式选择了非默认/非继承字体（与 `design/0023` `editorial` 预设协同）。 */
  readonly isProseCustom: boolean;
  /** 当前代码字体栈是否包含随仓内置的 `"Verdor JetBrains Mono"`。 */
  readonly usesBundledCodeFont: boolean;
  /** 代码字体栈、代码字号或代码连字任一有效变更时递增，供 `@pierre/diffs` 与 `@xterm/xterm` 精确响应。 */
  readonly codeRevision: number;
}

/**
 * 纯函数：将持久化偏好解析为安全可用的运行时 {@link ResolvedFontState} 快照。
 *
 * @param prefs - 原始或部分字体偏好（内部经白名单清洗）
 * @param prev - 上一次解析快照（用于精确计算 `codeRevision` 是否需要递增）
 */
export function resolveFontState(
  prefs: DesktopFontPreferences | undefined,
  prev?: ResolvedFontState,
): ResolvedFontState {
  const normalized = normalizeFontPreferences(prefs);
  const ui = resolveUiStack(normalized.ui);
  const isProseCustom = normalized.prose !== 'inherit-ui' && normalized.prose !== 'default';
  const prose = isProseCustom ? resolveProseStack(normalized.prose) : ui;
  const code = resolveCodeStack(normalized.code);
  const metrics = CODE_SCALE_METRICS[normalized.codeScale];
  const usesBundledCodeFont = code.includes(`"${BUNDLED_CODE_FONT_FAMILY}"`);

  const codeChanged = Boolean(
    prev &&
      (prev.code !== code ||
        prev.codeScale !== normalized.codeScale ||
        prev.codeLigatures !== normalized.codeLigatures),
  );
  const codeRevision = prev ? (codeChanged ? prev.codeRevision + 1 : prev.codeRevision) : 0;

  return Object.freeze({
    ui,
    prose,
    code,
    codeScale: normalized.codeScale,
    codeFontSizePx: metrics.codeFontSizePx,
    codeLineHeightPx: metrics.codeLineHeightPx,
    fileTreeRowHeightPx: metrics.fileTreeRowHeightPx,
    codeLigatures: normalized.codeLigatures,
    isProseCustom,
    usesBundledCodeFont,
    codeRevision,
  });
}

/**
 * 判断一组规范化后的字体偏好是否与全默认配置完全一致。
 */
export function isDefaultFontPreferences(prefs: DesktopFontPreferences | undefined): boolean {
  const normalized = normalizeFontPreferences(prefs);
  return (
    normalized.ui === 'default' &&
    normalized.prose === 'inherit-ui' &&
    normalized.code === 'default' &&
    normalized.codeScale === 'md' &&
    normalized.codeLigatures === true
  );
}

/**
 * 将单个字族名格式化为安全的 CSS `font-family` 列表项（非通用关键字一律双引号包裹）。
 */
export function formatFontFamilyToken(rawFamily: string): string | null {
  const trimmed = rawFamily.trim();
  if (!trimmed) return null;
  if (GENERIC_FONT_KEYWORDS.has(trimmed)) {
    return trimmed;
  }
  const safe = sanitizeSystemFontFamily(trimmed);
  if (!safe) return null;
  return `"${safe}"`;
}

// ==============================
// 私有字体栈合成辅助函数
// ==============================

const GENERIC_FONT_KEYWORDS: ReadonlySet<string> = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  '-apple-system',
  'BlinkMacSystemFont',
]);

function joinFontStack(
  primary: readonly string[],
  cjkFallback: readonly string[],
  generic: 'sans-serif' | 'serif' | 'monospace',
): string {
  const seen = new Set<string>();
  const tokens: string[] = [];

  const append = (list: readonly string[]) => {
    for (const item of list) {
      const formatted = formatFontFamilyToken(item);
      if (!formatted) continue;
      const key = formatted.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tokens.push(formatted);
    }
  };

  append(primary);
  append(cjkFallback);
  append(EMOJI_FALLBACK);
  append([generic]);

  return tokens.join(', ');
}

function resolveUiStack(value: Exclude<FontPreferenceValue, 'inherit-ui'>): string {
  if (value === 'default') {
    return joinFontStack(DEFAULT_UI_FAMILIES, CJK_SANS_FALLBACK, 'sans-serif');
  }
  if (value.startsWith('preset:')) {
    const preset = findFontPreset('ui', value.slice('preset:'.length));
    if (preset) {
      return joinFontStack(
        preset.families,
        preset.generic === 'serif' ? CJK_SERIF_FALLBACK : CJK_SANS_FALLBACK,
        preset.generic,
      );
    }
  }
  if (value.startsWith('system:')) {
    const family = sanitizeSystemFontFamily(value.slice('system:'.length));
    if (family) {
      return joinFontStack([family, ...DEFAULT_UI_FAMILIES], CJK_SANS_FALLBACK, 'sans-serif');
    }
  }
  return joinFontStack(DEFAULT_UI_FAMILIES, CJK_SANS_FALLBACK, 'sans-serif');
}

function resolveProseStack(value: FontPreferenceValue): string {
  if (value.startsWith('preset:')) {
    const preset = findFontPreset('prose', value.slice('preset:'.length));
    if (preset) {
      const isSerif = preset.generic === 'serif';
      return joinFontStack(
        preset.families,
        isSerif ? CJK_SERIF_FALLBACK : CJK_SANS_FALLBACK,
        preset.generic,
      );
    }
  }
  if (value.startsWith('system:')) {
    const family = sanitizeSystemFontFamily(value.slice('system:'.length));
    if (family) {
      const isLikelySerif = /(serif|song|ming|kai|fangsong|georgia|times|garamond|宋体|明体|楷体|仿宋)/i.test(
        family,
      );
      return joinFontStack(
        [family],
        isLikelySerif ? CJK_SERIF_FALLBACK : CJK_SANS_FALLBACK,
        isLikelySerif ? 'serif' : 'sans-serif',
      );
    }
  }
  return joinFontStack(DEFAULT_UI_FAMILIES, CJK_SANS_FALLBACK, 'sans-serif');
}

function resolveCodeStack(value: Exclude<FontPreferenceValue, 'inherit-ui'>): string {
  if (value === 'default') {
    return joinFontStack(DEFAULT_CODE_FAMILIES, CJK_SANS_FALLBACK, 'monospace');
  }
  if (value.startsWith('preset:')) {
    const preset = findFontPreset('code', value.slice('preset:'.length));
    if (preset) {
      return joinFontStack(preset.families, CJK_SANS_FALLBACK, 'monospace');
    }
  }
  if (value.startsWith('system:')) {
    const family = sanitizeSystemFontFamily(value.slice('system:'.length));
    if (family) {
      return joinFontStack([family, ...DEFAULT_CODE_FAMILIES], CJK_SANS_FALLBACK, 'monospace');
    }
  }
  return joinFontStack(DEFAULT_CODE_FAMILIES, CJK_SANS_FALLBACK, 'monospace');
}

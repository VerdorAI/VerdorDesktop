/**
 * `[Renderer]` 基于当前主题语义色锚点的 OKLCH 动态语法色盘算色引擎（`design/0059 §二.2`）。
 *
 * @remarks
 * 本模块零 `@codemirror/*` / `@lezer/*` 依赖，作为统一代码编辑器、悬浮预览、代码块、Diff 视图与 18 语法家族 CSS
 * 的唯一 `--syn-*` 动态色盘真源；所有输出均经 8-bit 量化后 WCAG 2.1 AA 对比度复核。
 */

import {
  clampContrastToHex,
  gamutMapOklchToSrgb,
  mixOklch,
  parseCssColor,
  rotateHue,
  scaleChroma,
  srgbToHex,
  srgbToOklch,
  type OklchColor,
  type RgbColor,
} from './oklch';

// ==============================
// 导出算色输入输出契约与主算色函数
// ==============================

/** 当前活跃主题的语义色锚点输入（缺省辅助色自动从 `primary` 色相和谐衍生）。 */
export interface ThemeAnchorColors {
  readonly mode: 'light' | 'dark';
  readonly background: string;
  readonly foreground: string;
  readonly muted: string;
  readonly mutedForeground: string;
  readonly primary: string;
  readonly lapis?: string;
  readonly amber?: string;
  readonly plum?: string;
  readonly destructive?: string;
}

/** 算色引擎输出的完整 22+ 维 `--syn-*` CSS 变量与标准化 sRGB Hex 映射。 */
export interface DerivedSyntaxPalette {
  readonly mode: 'light' | 'dark';
  /** 写入 `:root` 的全量 `--syn-*` CSS 自定义属性表。 */
  readonly cssVariables: Readonly<Record<`--syn-${string}`, string>>;
  /** 与 CSS 变量同源的标准化 sRGB Hex 语义色表。 */
  readonly hexTokens: {
    readonly bg: string;
    readonly fg: string;
    readonly gutterBg: string;
    readonly gutterFg: string;
    readonly comment: string;
    readonly punctuation: string;
    readonly keyword: string;
    readonly control: string;
    readonly string: string;
    readonly stringSpecial: string;
    readonly number: string;
    readonly function: string;
    readonly type: string;
    readonly property: string;
    readonly variable: string;
    readonly variableSpecial: string;
    readonly decorator: string;
    readonly tag: string;
    readonly operator: string;
    readonly bracket1: string;
    readonly bracket2: string;
    readonly bracket3: string;
    readonly bracket4: string;
    readonly invalid: string;
  };
}

/**
 * 依据当前主题语义锚点动态推算纸墨轩克制美学的完整 18+ 维语法色盘，
 * 并通过 OKLCH + sRGB 色域映射 + WCAG 2.1 对比度二分校准确保零 `NaN` 与高可读性。
 */
export function deriveSyntaxPalette(anchors: ThemeAnchorColors): DerivedSyntaxPalette {
  const isLightMode = anchors.mode === 'light';
  const fallback = isLightMode ? LIGHT_FALLBACK_OKLCH : DARK_FALLBACK_OKLCH;

  const bgRgb = parseOrFallbackRgb(anchors.background, fallback.bg);
  const bg = srgbToOklch(bgRgb);
  const effectiveLight = bg.l >= 0.55;
  const preferredDir: 'darker' | 'lighter' = effectiveLight ? 'darker' : 'lighter';

  const fg = srgbToOklch(parseOrFallbackRgb(anchors.foreground, fallback.fg));
  const muted = srgbToOklch(parseOrFallbackRgb(anchors.muted, fallback.muted));
  const mutedFg = srgbToOklch(parseOrFallbackRgb(anchors.mutedForeground, fallback.mutedFg));
  const primary = srgbToOklch(parseOrFallbackRgb(anchors.primary, fallback.primary));

  // 单主色极简主题兜底：未单独提供 lapis/amber/plum/destructive 时从 primary 色相和谐旋转衍生
  const lapis = anchors.lapis
    ? srgbToOklch(parseOrFallbackRgb(anchors.lapis, rotateHue(primary, 60)))
    : rotateHue(primary, 60);
  const amber = anchors.amber
    ? srgbToOklch(parseOrFallbackRgb(anchors.amber, rotateHue(primary, -75)))
    : rotateHue(primary, -75);
  const plum = anchors.plum
    ? srgbToOklch(parseOrFallbackRgb(anchors.plum, rotateHue(primary, 145)))
    : rotateHue(primary, 145);
  const danger = anchors.destructive
    ? srgbToOklch(parseOrFallbackRgb(anchors.destructive, { l: primary.l, c: 0.14, h: 25 }))
    : { l: primary.l, c: Math.max(0.11, primary.c), h: 25 };

  // 将彩色语法 Token 统一收敛到纸墨轩低饱和温润目标明度与彩度区间
  const tuneAccent = (c: OklchColor): OklchColor => ({
    l: effectiveLight ? clampRange(c.l, 0.34, 0.48) : clampRange(c.l, 0.70, 0.83),
    c: effectiveLight ? clampRange(c.c, 0.06, 0.14) : clampRange(c.c, 0.06, 0.13),
    h: c.h,
  });

  const bgHex = srgbToHex(bgRgb);
  const fgHex = clampContrastToHex(fg, bgRgb, 7.0, { preferredDirection: preferredDir });
  const gutterBgHex = srgbToHex(gamutMapOklchToSrgb(mixOklch(bg, muted, 0.25)));
  const gutterFgHex = clampContrastToHex(
    mixOklch(mutedFg, bg, 0.22),
    bgRgb,
    3.1,
    { preferredDirection: preferredDir },
  );

  const commentHex = clampContrastToHex(
    scaleChroma(mutedFg, 0.55),
    bgRgb,
    3.2,
    { preferredDirection: preferredDir },
  );
  const punctuationHex = clampContrastToHex(
    mixOklch(fg, bg, 0.42),
    bgRgb,
    3.2,
    { preferredDirection: preferredDir },
  );

  const keywordHex = clampContrastToHex(tuneAccent(lapis), bgRgb, 4.8, {
    preferredDirection: preferredDir,
  });
  const controlHex = clampContrastToHex(tuneAccent(plum), bgRgb, 4.8, {
    preferredDirection: preferredDir,
  });
  const stringHex = clampContrastToHex(tuneAccent(primary), bgRgb, 4.8, {
    preferredDirection: preferredDir,
  });
  const stringSpecialHex = clampContrastToHex(tuneAccent(rotateHue(primary, 36)), bgRgb, 4.6, {
    preferredDirection: preferredDir,
  });
  const numberHex = clampContrastToHex(tuneAccent(amber), bgRgb, 4.6, {
    preferredDirection: preferredDir,
  });
  const functionHex = clampContrastToHex(tuneAccent(mixOklch(primary, lapis, 0.45)), bgRgb, 4.8, {
    preferredDirection: preferredDir,
  });
  const typeHex = clampContrastToHex(tuneAccent(rotateHue(lapis, -26)), bgRgb, 4.8, {
    preferredDirection: preferredDir,
  });
  const propertyHex = clampContrastToHex(tuneAccent(mixOklch(fg, lapis, 0.52)), bgRgb, 5.2, {
    preferredDirection: preferredDir,
  });
  const variableHex = clampContrastToHex(mixOklch(fg, bg, 0.06), bgRgb, 7.0, {
    preferredDirection: preferredDir,
  });
  const variableSpecialHex = clampContrastToHex(
    tuneAccent(mixOklch(danger, plum, 0.45)),
    bgRgb,
    4.6,
    { preferredDirection: preferredDir },
  );
  const decoratorHex = clampContrastToHex(
    tuneAccent(mixOklch(amber, plum, 0.42)),
    bgRgb,
    4.6,
    { preferredDirection: preferredDir },
  );
  const tagHex = clampContrastToHex(tuneAccent(mixOklch(danger, amber, 0.35)), bgRgb, 4.6, {
    preferredDirection: preferredDir,
  });
  const operatorHex = clampContrastToHex(tuneAccent(mixOklch(fg, lapis, 0.5)), bgRgb, 4.6, {
    preferredDirection: preferredDir,
  });

  const bracket1Hex = clampContrastToHex(scaleChroma(tuneAccent(lapis), 0.8), bgRgb, 4.2, {
    preferredDirection: preferredDir,
  });
  const bracket2Hex = clampContrastToHex(scaleChroma(tuneAccent(amber), 0.8), bgRgb, 4.2, {
    preferredDirection: preferredDir,
  });
  const bracket3Hex = clampContrastToHex(scaleChroma(tuneAccent(primary), 0.8), bgRgb, 4.2, {
    preferredDirection: preferredDir,
  });
  const bracket4Hex = clampContrastToHex(scaleChroma(tuneAccent(plum), 0.8), bgRgb, 4.2, {
    preferredDirection: preferredDir,
  });
  const invalidHex = clampContrastToHex(tuneAccent(danger), bgRgb, 4.8, {
    preferredDirection: preferredDir,
  });

  const cssVariables: Record<`--syn-${string}`, string> = {
    '--syn-bg': bgHex,
    '--syn-fg': fgHex,
    '--syn-gutter-bg': gutterBgHex,
    '--syn-gutter-fg': gutterFgHex,
    '--syn-active-line': 'color-mix(in oklch, var(--foreground) 3.5%, transparent)',
    '--syn-selection': 'color-mix(in oklch, var(--verdor-lapis, var(--primary)) 18%, transparent)',
    '--syn-comment': commentHex,
    '--syn-punctuation': punctuationHex,
    '--syn-keyword': keywordHex,
    '--syn-control': controlHex,
    '--syn-string': stringHex,
    '--syn-string-special': stringSpecialHex,
    '--syn-number': numberHex,
    '--syn-function': functionHex,
    '--syn-type': typeHex,
    '--syn-property': propertyHex,
    '--syn-variable': variableHex,
    '--syn-variable-special': variableSpecialHex,
    '--syn-decorator': decoratorHex,
    '--syn-tag': tagHex,
    '--syn-operator': operatorHex,
    '--syn-bracket-1': bracket1Hex,
    '--syn-bracket-2': bracket2Hex,
    '--syn-bracket-3': bracket3Hex,
    '--syn-bracket-4': bracket4Hex,
    '--syn-invalid': invalidHex,
  };

  return {
    mode: anchors.mode,
    cssVariables,
    hexTokens: {
      bg: bgHex,
      fg: fgHex,
      gutterBg: gutterBgHex,
      gutterFg: gutterFgHex,
      comment: commentHex,
      punctuation: punctuationHex,
      keyword: keywordHex,
      control: controlHex,
      string: stringHex,
      stringSpecial: stringSpecialHex,
      number: numberHex,
      function: functionHex,
      type: typeHex,
      property: propertyHex,
      variable: variableHex,
      variableSpecial: variableSpecialHex,
      decorator: decoratorHex,
      tag: tagHex,
      operator: operatorHex,
      bracket1: bracket1Hex,
      bracket2: bracket2Hex,
      bracket3: bracket3Hex,
      bracket4: bracket4Hex,
      invalid: invalidHex,
    },
  };
}

// ==============================
// 私有 OKLCH 兜底锚点与数值钳制辅助
// ==============================

interface FallbackAnchorOklch {
  readonly bg: OklchColor;
  readonly fg: OklchColor;
  readonly muted: OklchColor;
  readonly mutedFg: OklchColor;
  readonly primary: OklchColor;
}

const LIGHT_FALLBACK_OKLCH: FallbackAnchorOklch = {
  bg: { l: 0.982, c: 0.006, h: 95 },
  fg: { l: 0.23, c: 0.006, h: 85 },
  muted: { l: 0.935, c: 0.01, h: 92 },
  mutedFg: { l: 0.52, c: 0.012, h: 88 },
  primary: { l: 0.39, c: 0.068, h: 162 },
};

const DARK_FALLBACK_OKLCH: FallbackAnchorOklch = {
  bg: { l: 0.195, c: 0.006, h: 260 },
  fg: { l: 0.94, c: 0.005, h: 95 },
  muted: { l: 0.26, c: 0.01, h: 260 },
  mutedFg: { l: 0.67, c: 0.014, h: 265 },
  primary: { l: 0.63, c: 0.095, h: 162 },
};

function parseOrFallbackRgb(raw: string | undefined, fallbackOklch: OklchColor): RgbColor {
  return parseCssColor(raw) ?? gamutMapOklchToSrgb(fallbackOklch);
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

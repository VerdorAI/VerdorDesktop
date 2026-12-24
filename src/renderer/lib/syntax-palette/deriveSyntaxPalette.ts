/**
 * `[Renderer]` 基于当前主题语义色锚点的 OKLCH 动态语法色盘算色引擎（`design/0059 §二.2`）。
 *
 * @remarks
 * 本模块零 `@codemirror/*` / `@lezer/*` 依赖，作为统一代码编辑器、悬浮预览、代码块、Diff 视图与 18 语法家族 CSS
 * 的唯一 `--syn-*` 动态色盘真源；所有输出均经 8-bit 量化后 WCAG 2.1 AA 对比度复核。
 *
 * 算色分三步：
 * 1. **色相角色位**：关键字直接取主题语法锚点色相；其余 6 个彩色色相位各自守一段「东方颜料」规范色相窗
 *    （竹黄 82° 字符串 / 石青 214° 函数 / 堇紫 300° 类型 / 朱·柿 40° 数字与标签 / 胭脂 2° 控制流 / 藕荷 330° 装饰器），
 *    窗内若有主题锚点（副色、金徽、紫、危险色）就吸附过去与界面同韵，再按优先级做最小色相间隔求解，
 *    保证任意主题下彩色角色两两拉开、且全部窗口避开 110°–190° 绿青带。
 * 2. **声部明度**：各角色按日 / 夜给定不同目标明度与彩度倍率，避免「全员同一明度」的扁平感。
 * 3. **气质与可读性**：界面主色无彩（如琴漆朱批的浓墨 / 月白）时整体降彩、中性色不染；主色有彩（如月下竹影的黛）
 *    时属性 / 运算符 / 标点随主色淡染。最后逐色二分明度满足 WCAG 对比度目标。
 */

import {
  clampContrastToHex,
  gamutMapOklchToSrgb,
  hueDistance,
  mixOklab,
  parseCssColor,
  scaleChroma,
  srgbToHex,
  srgbToOklch,
  type OklchColor,
  type RgbColor,
} from './oklch';

// ==============================
// 导出算色输入输出契约与主算色函数
// ==============================

/** 当前活跃主题的语义色锚点输入（缺省辅助色时对应角色回落规范色相）。 */
export interface ThemeAnchorColors {
  readonly mode: 'light' | 'dark';
  readonly background: string;
  readonly foreground: string;
  readonly muted: string;
  readonly mutedForeground: string;
  /** 语法彩色锚点（`--syntax-anchor-primary`，缺省为 `--primary`），决定关键字色相。 */
  readonly primary: string;
  /**
   * 界面真实主色（`--primary`），仅用于判定语法气质：无彩 → 墨本克制；有彩 → 随主色淡染。
   * 缺省视同 {@link ThemeAnchorColors.primary}。
   */
  readonly uiPrimary?: string;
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
 * 依据当前主题语义锚点推算完整语法色盘：色相角色位吸附主题锚点并两两拉开间隔，
 * 再按日 / 夜声部明度与主题气质调彩，最后经 OKLCH 色域映射与 WCAG 2.1 对比度二分校准（零 `NaN`）。
 */
export function deriveSyntaxPalette(anchors: ThemeAnchorColors): DerivedSyntaxPalette {
  const fallback = anchors.mode === 'light' ? LIGHT_FALLBACK_OKLCH : DARK_FALLBACK_OKLCH;

  const bgRgb = parseOrFallbackRgb(anchors.background, fallback.bg);
  const bg = srgbToOklch(bgRgb);
  const isLight = bg.l >= 0.55;
  const dir: ContrastDirection = { preferredDirection: isLight ? 'darker' : 'lighter' };

  const fg = srgbToOklch(parseOrFallbackRgb(anchors.foreground, fallback.fg));
  const muted = srgbToOklch(parseOrFallbackRgb(anchors.muted, fallback.muted));
  const mutedFg = srgbToOklch(parseOrFallbackRgb(anchors.mutedForeground, fallback.mutedFg));
  const syntaxPrimary = srgbToOklch(parseOrFallbackRgb(anchors.primary, fallback.primary));
  const uiPrimary = anchors.uiPrimary
    ? srgbToOklch(parseOrFallbackRgb(anchors.uiPrimary, syntaxPrimary))
    : syntaxPrimary;

  const pool = collectAnchorPool(anchors);
  const keywordHue = syntaxPrimary.c >= CHROMATIC_MIN ? syntaxPrimary.h : DEFAULT_KEYWORD_HUE;
  const hues = solveRoleHues(keywordHue, pool);

  // 主色无彩（浓墨 / 月白）→ 墨本克制：整体降彩、中性色不染；主色有彩 → 中性色随关键字色相淡染
  const isTinted = uiPrimary.c >= CHROMATIC_MIN;
  const temperament = isTinted ? 1 : RESTRAINED_CHROMA_SCALE;
  const meanChroma =
    pool.length > 0
      ? pool.reduce((sum, anchor) => sum + anchor.color.c, 0) / pool.length
      : Math.max(syntaxPrimary.c, 0.1);

  const voiceColor = (voice: RoleVoice, hue: number, baseChroma: number): OklchColor => {
    const [minC, maxC] = isLight ? LIGHT_CHROMA_BAND : DARK_CHROMA_BAND;
    return {
      l: isLight ? voice.light : voice.dark,
      c: clampRange(baseChroma * voice.chroma * temperament, minC, maxC),
      h: hue,
    };
  };
  const accentHex = (role: keyof typeof ROLE_VOICES, hue: number, baseChroma: number, chromaScale = 1): string => {
    const voice = ROLE_VOICES[role];
    const color = scaleChroma(voiceColor(voice, hue, baseChroma), chromaScale);
    return clampContrastToHex(color, bgRgb, voice.contrast, dir);
  };
  const chromaOf = (role: HueRole): number => hues[role].chroma ?? meanChroma;

  const keywordChroma = syntaxPrimary.c >= CHROMATIC_MIN ? syntaxPrimary.c : meanChroma;
  const keywordHex = accentHex('keyword', keywordHue, keywordChroma);
  const stringHex = accentHex('string', hues.string.hue, chromaOf('string'));
  const functionHex = accentHex('function', hues.function.hue, chromaOf('function'));
  const numberHex = accentHex('number', hues.number.hue, chromaOf('number'));
  const controlHex = accentHex('control', hues.control.hue, chromaOf('control'));
  const typeHex = accentHex('type', hues.type.hue, chromaOf('type'));
  const tagHex = accentHex('tag', hues.number.hue, chromaOf('number'));
  const decoratorHex = accentHex('decorator', hues.decorator.hue, chromaOf('decorator'));
  const stringSpecialHex = accentHex('stringSpecial', hues.function.hue, chromaOf('function'));
  const variableSpecialHex = accentHex('variableSpecial', hues.control.hue, chromaOf('control'));

  const danger = pool.find((anchor) => anchor.key === 'destructive')?.color;
  const invalidHex = accentHex('invalid', danger?.h ?? DEFAULT_DANGER_HUE, Math.max(danger?.c ?? 0, 0.14));

  const bracket1Hex = accentHex('bracket', keywordHue, keywordChroma, BRACKET_CHROMA_SCALE);
  const bracket2Hex = accentHex('bracket', hues.string.hue, chromaOf('string'), BRACKET_CHROMA_SCALE);
  const bracket3Hex = accentHex('bracket', hues.type.hue, chromaOf('type'), BRACKET_CHROMA_SCALE);
  const bracket4Hex = accentHex('bracket', hues.function.hue, chromaOf('function'), BRACKET_CHROMA_SCALE);

  // 中性色：OKLab 直角混合（不绕色相弧），有彩气质下随关键字色相极淡染
  const neutralTint = (base: OklchColor, chroma: number): OklchColor =>
    isTinted ? { l: base.l, c: chroma, h: keywordHue } : { l: base.l, c: Math.min(base.c, 0.012), h: base.h };

  const bgHex = srgbToHex(bgRgb);
  const fgHex = clampContrastToHex(fg, bgRgb, 7.0, dir);
  const variableHex = clampContrastToHex(mixOklab(fg, bg, 0.06), bgRgb, 7.0, dir);
  const gutterBgHex = srgbToHex(gamutMapOklchToSrgb(mixOklab(bg, muted, 0.25)));
  const gutterFgHex = clampContrastToHex(mixOklab(mutedFg, bg, 0.22), bgRgb, 3.1, dir);
  const commentHex = clampContrastToHex(
    mixOklab(scaleChroma(mutedFg, 0.55), bg, 0.12),
    bgRgb,
    4.5,
    dir,
  );
  const punctuationHex = clampContrastToHex(
    neutralTint(mixOklab(fg, bg, 0.46), 0.016),
    bgRgb,
    3.2,
    dir,
  );
  const propertyHex = clampContrastToHex(
    {
      l: fg.l + ((isLight ? ROLE_VOICES.keyword.light : ROLE_VOICES.keyword.dark) - fg.l) * 0.5,
      c: isTinted ? 0.05 : 0.028,
      h: keywordHue,
    },
    bgRgb,
    5.2,
    dir,
  );
  const operatorHex = clampContrastToHex(
    neutralTint(mixOklab(fg, bg, 0.3), 0.045),
    bgRgb,
    4.6,
    dir,
  );

  const cssVariables: Record<`--syn-${string}`, string> = {
    '--syn-bg': bgHex,
    '--syn-fg': fgHex,
    '--syn-gutter-bg': gutterBgHex,
    '--syn-gutter-fg': gutterFgHex,
    '--syn-active-line': 'color-mix(in oklch, var(--foreground) 3.5%, transparent)',
    '--syn-selection': `color-mix(in oklch, ${keywordHex} 20%, transparent)`,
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
// 私有色相角色位、声部与求解器
// ==============================

type ContrastDirection = { readonly preferredDirection: 'darker' | 'lighter' };
type AnchorKey = 'lapis' | 'amber' | 'plum' | 'destructive';
type HueRole = 'string' | 'function' | 'type' | 'number' | 'control' | 'decorator';

interface PoolAnchor {
  readonly key: AnchorKey;
  readonly color: OklchColor;
}

interface HueRoleSpec {
  readonly role: HueRole;
  /** 规范色相（东方颜料取义），窗口内无锚点时直接采用。 */
  readonly canonical: number;
  /** 允许偏离规范色相的半宽（度）：吸附锚点与拉开间隔都只在窗内进行。 */
  readonly window: number;
}

interface ResolvedRoleHue {
  readonly hue: number;
  /** 吸附到主题锚点时继承其彩度；未吸附为 `undefined`（回落锚点平均彩度）。 */
  readonly chroma: number | undefined;
}

interface RoleVoice {
  /** 日间目标明度（OKLCH L）。 */
  readonly light: number;
  /** 夜间目标明度（OKLCH L）。 */
  readonly dark: number;
  /** 相对基准彩度的倍率。 */
  readonly chroma: number;
  /** 对背景的最低 WCAG 对比度。 */
  readonly contrast: number;
}

/**
 * 按优先级排列：越靠前越先锁定色相，后者在窗口内避让。
 *
 * @remarks
 * 日间浅底上深色的橙 / 褐 / 金会糊成一片「褐」，所以暖色侧只留朱（数字 / 标签）与竹黄（字符串）两个色相族，
 * 类型、装饰器放在堇紫 / 藕荷一侧，控制流取胭脂。
 */
const HUE_ROLE_SPECS: readonly HueRoleSpec[] = [
  { role: 'string', canonical: 82, window: 22 }, // 竹黄 / 金徽
  { role: 'function', canonical: 214, window: 18 }, // 石青
  { role: 'type', canonical: 300, window: 22 }, // 堇紫
  { role: 'number', canonical: 40, window: 14 }, // 朱 / 柿
  { role: 'control', canonical: 2, window: 18 }, // 胭脂
  { role: 'decorator', canonical: 330, window: 14 }, // 藕荷
];

/** 声部：不同角色错开明度与彩度，让同屏色彩有前后层次而非一片等亮。 */
const ROLE_VOICES = {
  keyword: { light: 0.45, dark: 0.76, chroma: 1.0, contrast: 4.8 },
  control: { light: 0.47, dark: 0.75, chroma: 1.0, contrast: 4.8 },
  string: { light: 0.5, dark: 0.81, chroma: 1.0, contrast: 4.8 },
  stringSpecial: { light: 0.47, dark: 0.8, chroma: 0.9, contrast: 4.6 },
  number: { light: 0.5, dark: 0.77, chroma: 1.05, contrast: 4.6 },
  function: { light: 0.46, dark: 0.78, chroma: 0.8, contrast: 4.8 },
  type: { light: 0.46, dark: 0.78, chroma: 0.95, contrast: 4.8 },
  tag: { light: 0.45, dark: 0.74, chroma: 1.1, contrast: 4.8 },
  decorator: { light: 0.5, dark: 0.79, chroma: 0.75, contrast: 4.6 },
  variableSpecial: { light: 0.44, dark: 0.81, chroma: 0.8, contrast: 4.6 },
  invalid: { light: 0.47, dark: 0.7, chroma: 1.0, contrast: 4.8 },
  bracket: { light: 0.5, dark: 0.76, chroma: 1.0, contrast: 4.2 },
} as const satisfies Record<string, RoleVoice>;

const CHROMATIC_MIN = 0.035;
const MIN_HUE_SEPARATION = 30;
const SEPARATION_WEIGHT = 4;
const RESTRAINED_CHROMA_SCALE = 0.8;
const BRACKET_CHROMA_SCALE = 0.75;
const DEFAULT_KEYWORD_HUE = 258;
const DEFAULT_DANGER_HUE = 25;
const LIGHT_CHROMA_BAND: readonly [number, number] = [0.06, 0.13];
const DARK_CHROMA_BAND: readonly [number, number] = [0.06, 0.12];

/** 收集可供吸附的彩色主题锚点（无彩或无法解析的锚点不参与）。 */
function collectAnchorPool(anchors: ThemeAnchorColors): PoolAnchor[] {
  const pool: PoolAnchor[] = [];
  for (const key of ['lapis', 'amber', 'plum', 'destructive'] as const) {
    const rgb = parseCssColor(anchors[key]);
    if (!rgb) continue;
    const color = srgbToOklch(rgb);
    if (color.c >= CHROMATIC_MIN) pool.push({ key, color });
  }
  return pool;
}

/**
 * 依优先级为每个彩色角色求解色相：先在窗口内吸附最近的未占用锚点作为偏好色相，
 * 再以 1° 步长网格搜索「与已定色相的最小间隔（封顶 {@link MIN_HUE_SEPARATION}）× 权重 − 偏离偏好」最大者。
 */
function solveRoleHues(keywordHue: number, pool: readonly PoolAnchor[]): Record<HueRole, ResolvedRoleHue> {
  const assigned: number[] = [keywordHue];
  const claimed = new Set<AnchorKey>();
  const result = {} as Record<HueRole, ResolvedRoleHue>;

  for (const spec of HUE_ROLE_SPECS) {
    let snapped: PoolAnchor | undefined;
    for (const anchor of pool) {
      if (claimed.has(anchor.key)) continue;
      const distance = hueDistance(anchor.color.h, spec.canonical);
      if (distance > spec.window) continue;
      if (!snapped || distance < hueDistance(snapped.color.h, spec.canonical)) snapped = anchor;
    }
    if (snapped) claimed.add(snapped.key);
    const preferred = snapped?.color.h ?? spec.canonical;

    let bestHue = preferred;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let offset = -spec.window; offset <= spec.window; offset += 1) {
      const hue = normalizeHue(spec.canonical + offset);
      const gap = Math.min(MIN_HUE_SEPARATION, ...assigned.map((taken) => hueDistance(hue, taken)));
      const score = gap * SEPARATION_WEIGHT - hueDistance(hue, preferred);
      if (score > bestScore) {
        bestScore = score;
        bestHue = hue;
      }
    }
    assigned.push(bestHue);
    result[spec.role] = { hue: bestHue, chroma: snapped?.color.c };
  }
  return result;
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
  bg: { l: 0.973, c: 0.004, h: 85 },
  fg: { l: 0.22, c: 0.005, h: 75 },
  muted: { l: 0.935, c: 0.006, h: 90 },
  mutedFg: { l: 0.48, c: 0.008, h: 80 },
  primary: { l: 0.48, c: 0.09, h: 258 },
};

const DARK_FALLBACK_OKLCH: FallbackAnchorOklch = {
  bg: { l: 0.19, c: 0.002, h: 100 },
  fg: { l: 0.93, c: 0.006, h: 85 },
  muted: { l: 0.25, c: 0.003, h: 100 },
  mutedFg: { l: 0.67, c: 0.008, h: 85 },
  primary: { l: 0.72, c: 0.07, h: 258 },
};

function parseOrFallbackRgb(raw: string | undefined, fallbackOklch: OklchColor): RgbColor {
  return parseCssColor(raw) ?? gamutMapOklchToSrgb(fallbackOklch);
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function normalizeHue(h: number): number {
  const mod = h % 360;
  return mod < 0 ? mod + 360 : mod;
}

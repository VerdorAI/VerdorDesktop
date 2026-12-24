/**
 * `[Renderer]` 零依赖纯 TS sRGB ↔ OKLCH 色彩空间转换、sRGB 降彩度色域映射与 WCAG 2.1 对比度计算模块。
 *
 * @remarks
 * 本模块归属首屏轻模块 `src/renderer/lib/syntax-palette/`，严禁引入 `@codemirror/*` 或 `@lezer/*`。
 * 对应 `design/0059 §二.2`。
 */

// ==============================
// 导出色彩空间数据结构与转换原语
// ==============================

/** 归一化线性/非线性 sRGB 通道（各分量位于 `[0, 1]`）。 */
export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** 感知均匀 OKLCH 色彩坐标（`l ∈ [0, 1]`，`c >= 0`，`h ∈ [0, 360)`）。 */
export interface OklchColor {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

/**
 * 解析 CSS 颜色字面量（支持 `#rgb`、`#rrggbb`、`#rrggbbaa`、`rgb(...)`、`rgba(...)`、`oklch(...)`）。
 * 无法解析时返回 `null`。
 */
export function parseCssColor(raw: string | undefined | null): RgbColor | null {
  const input = (raw ?? '').trim().toLowerCase();
  if (!input) return null;

  if (input.startsWith('#')) {
    const hex = input.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      if ([r, g, b].some(Number.isNaN)) return null;
      return { r: r / 255, g: g / 255, b: b / 255 };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].some(Number.isNaN)) return null;
      return { r: r / 255, g: g / 255, b: b / 255 };
    }
    return null;
  }

  const rgbMatch = /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*[0-9.]+%?)?\s*\)$/.exec(
    input,
  );
  if (rgbMatch) {
    const parseChannel = (token: string): number => {
      if (token.endsWith('%')) {
        return clamp01(Number.parseFloat(token.slice(0, -1)) / 100);
      }
      return clamp01(Number.parseFloat(token) / 255);
    };
    const r = parseChannel(rgbMatch[1]!);
    const g = parseChannel(rgbMatch[2]!);
    const b = parseChannel(rgbMatch[3]!);
    if ([r, g, b].some((v) => !Number.isFinite(v))) return null;
    return { r, g, b };
  }

  const oklchMatch = /^oklch\(\s*([0-9.]+%?)\s+([0-9.]+)\s+([0-9.]+(?:deg|rad|turn)?)(?:\s*\/\s*[0-9.]+%?)?\s*\)$/.exec(
    input,
  );
  if (oklchMatch) {
    const lRaw = oklchMatch[1]!;
    const l = lRaw.endsWith('%') ? Number.parseFloat(lRaw.slice(0, -1)) / 100 : Number.parseFloat(lRaw);
    const c = Number.parseFloat(oklchMatch[2]!);
    const hRaw = oklchMatch[3]!;
    let h = Number.parseFloat(hRaw);
    if (hRaw.endsWith('rad')) h = (h * 180) / Math.PI;
    else if (hRaw.endsWith('turn')) h *= 360;
    if ([l, c, h].some((v) => !Number.isFinite(v))) return null;
    return gamutMapOklchToSrgb({ l: clamp01(l), c: Math.max(0, c), h: normalizeHue(h) });
  }

  return null;
}

/** 将 sRGB（`[0, 1]`）转换为感知均匀 OKLCH 坐标。 */
export function srgbToOklch(rgb: RgbColor): OklchColor {
  const r = srgbToLinear(clamp01(rgb.r));
  const g = srgbToLinear(clamp01(rgb.g));
  const b = srgbToLinear(clamp01(rgb.b));

  const lCone = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const mCone = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const sCone = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, lCone));
  const m_ = Math.cbrt(Math.max(0, mCone));
  const s_ = Math.cbrt(Math.max(0, sCone));

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bVal = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

  const C = Math.hypot(a, bVal);
  const H = C < 1e-6 ? 0 : normalizeHue((Math.atan2(bVal, a) * 180) / Math.PI);
  return {
    l: clamp01(Number.isFinite(L) ? L : 0),
    c: Number.isFinite(C) ? Math.max(0, C) : 0,
    h: Number.isFinite(H) ? H : 0,
  };
}

/**
 * 将 OKLCH 映射至合法 sRGB 色域：保持感知明度 `L` 与色相 `H` 不变，超出 `[0, 1]` 时沿 `C` 轴二分降彩度。
 */
export function gamutMapOklchToSrgb(color: OklchColor): RgbColor {
  const l = clamp01(Number.isFinite(color.l) ? color.l : 0.5);
  const c = Math.max(0, Number.isFinite(color.c) ? color.c : 0);
  const h = normalizeHue(Number.isFinite(color.h) ? color.h : 0);

  if (l <= 0) return { r: 0, g: 0, b: 0 };
  if (l >= 1) return { r: 1, g: 1, b: 1 };

  const direct = oklchToUnclampedSrgb(l, c, h);
  if (isInSrgbGamut(direct)) {
    return { r: clamp01(direct.r), g: clamp01(direct.g), b: clamp01(direct.b) };
  }

  let lo = 0;
  let hi = c;
  let best = oklchToUnclampedSrgb(l, 0, h);
  for (let i = 0; i < 16; i += 1) {
    const mid = (lo + hi) * 0.5;
    const candidate = oklchToUnclampedSrgb(l, mid, h);
    if (isInSrgbGamut(candidate)) {
      best = candidate;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return { r: clamp01(best.r), g: clamp01(best.g), b: clamp01(best.b) };
}

/** 将归一化 sRGB 量化为 8-bit 十六进制字符串（`#rrggbb`）。 */
export function srgbToHex(rgb: RgbColor): string {
  const toByte = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(clamp01(v) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(rgb.r)}${toByte(rgb.g)}${toByte(rgb.b)}`;
}

/** 将归一化 sRGB 量化为 8-bit 精度后的精确 sRGB 值（用于量化后 WCAG 复核）。 */
export function quantizeSrgb8(rgb: RgbColor): RgbColor {
  return {
    r: Math.max(0, Math.min(255, Math.round(clamp01(rgb.r) * 255))) / 255,
    g: Math.max(0, Math.min(255, Math.round(clamp01(rgb.g) * 255))) / 255,
    b: Math.max(0, Math.min(255, Math.round(clamp01(rgb.b) * 255))) / 255,
  };
}

/** 按 WCAG 2.1 规范计算相对亮度 `Y ∈ [0, 1]`。 */
export function relativeLuminance(rgb: RgbColor): number {
  const r = srgbToLinear(clamp01(rgb.r));
  const g = srgbToLinear(clamp01(rgb.g));
  const b = srgbToLinear(clamp01(rgb.b));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 按 WCAG 2.1 规范计算两色对比度（`[1, 21]`）。 */
export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/** 在 OKLCH 空间内沿最短色相弧插值混合两色（`t ∈ [0, 1]`，0 偏 `a`、1 偏 `b`）。 */
export function mixOklch(a: OklchColor, b: OklchColor, t: number): OklchColor {
  const ratio = clamp01(t);
  let deltaH = ((b.h - a.h + 540) % 360) - 180;
  if (a.c < 1e-4) deltaH = 0;
  const baseH = a.c < 1e-4 ? b.h : a.h;
  return {
    l: a.l + (b.l - a.l) * ratio,
    c: a.c + (b.c - a.c) * ratio,
    h: normalizeHue(baseH + deltaH * ratio),
  };
}

/**
 * 在 OKLab 直角坐标内线性混合两色（`t ∈ [0, 1]`，0 偏 `a`、1 偏 `b`）。
 *
 * @remarks
 * 与 {@link mixOklch} 不同，本函数不沿色相弧插值：近无彩色与彩色混合时只会「淡染」而不会绕出第三种色相
 * （例如冷灰混竹黄不会途经粉紫、黛蓝混竹黄不会途经青绿），适合正文 / 标点 / 行号等中性色调和。
 */
export function mixOklab(a: OklchColor, b: OklchColor, t: number): OklchColor {
  const ratio = clamp01(t);
  const toLab = (c: OklchColor): readonly [number, number, number] => {
    const rad = (c.h * Math.PI) / 180;
    return [c.l, c.c * Math.cos(rad), c.c * Math.sin(rad)];
  };
  const [la, aa, ba] = toLab(a);
  const [lb, ab, bb] = toLab(b);
  const l = la + (lb - la) * ratio;
  const aMix = aa + (ab - aa) * ratio;
  const bMix = ba + (bb - ba) * ratio;
  const c = Math.hypot(aMix, bMix);
  return {
    l: clamp01(l),
    c,
    h: c < 1e-6 ? a.h : normalizeHue((Math.atan2(bMix, aMix) * 180) / Math.PI),
  };
}

/** 计算两个色相角之间的最短圆周距离（度，`[0, 180]`）。 */
export function hueDistance(a: number, b: number): number {
  const delta = Math.abs(normalizeHue(a) - normalizeHue(b));
  return delta > 180 ? 360 - delta : delta;
}

/** 旋转 OKLCH 色相角（度）。 */
export function rotateHue(color: OklchColor, deg: number): OklchColor {
  return {
    l: color.l,
    c: color.c,
    h: normalizeHue(color.h + deg),
  };
}

/** 缩放 OKLCH 彩度（`factor ∈ [0, 1]` 为降彩度）。 */
export function scaleChroma(color: OklchColor, factor: number): OklchColor {
  return {
    l: color.l,
    c: Math.max(0, color.c * factor),
    h: color.h,
  };
}

/**
 * 基于背景色在 OKLCH 中二分调整明度 `L`（自动色域映射并在 8-bit 量化后复核），
 * 确保输出颜色在可读底色下稳定满足 WCAG 对比度目标；在极端中灰底色下返回物理可达最高对比度且绝不产 `NaN`。
 */
export function clampContrastToHex(
  candidate: OklchColor,
  bgRgb: RgbColor,
  targetRatio: number,
  options?: { readonly preferredDirection?: 'darker' | 'lighter' },
): string {
  const bgQuant = quantizeSrgb8(bgRgb);
  const bgLum = relativeLuminance(bgQuant);
  const blackContrast = contrastRatio({ r: 0, g: 0, b: 0 }, bgQuant);
  const whiteContrast = contrastRatio({ r: 1, g: 1, b: 1 }, bgQuant);

  // 决定向深或向浅二分搜索方向：若优先方向物理不可达目标，则自动切向对比度更高的另一侧
  let goDarker =
    options?.preferredDirection === 'darker'
      ? true
      : options?.preferredDirection === 'lighter'
        ? false
        : bgLum >= 0.1791;
  if (goDarker && blackContrast < targetRatio && whiteContrast > blackContrast) {
    goDarker = false;
  } else if (!goDarker && whiteContrast < targetRatio && blackContrast > whiteContrast) {
    goDarker = true;
  }

  const evalL = (l: number): { readonly hex: string; readonly ratio: number } => {
    const mapped = quantizeSrgb8(gamutMapOklchToSrgb({ l, c: candidate.c, h: candidate.h }));
    return { hex: srgbToHex(mapped), ratio: contrastRatio(mapped, bgQuant) };
  };

  const initial = evalL(clamp01(candidate.l));
  if (initial.ratio >= targetRatio) {
    return initial.hex;
  }

  // 二分逼近刚刚达到 targetRatio 的最接近原 L 的明度
  const extremeL = goDarker ? 0 : 1;
  const extremeEval = evalL(extremeL);
  if (extremeEval.ratio < targetRatio) {
    // 若极端明度因高彩度仍受限，则降彩度至 0 取物理最大对比度端点
    const achromatic = quantizeSrgb8(gamutMapOklchToSrgb({ l: extremeL, c: 0, h: 0 }));
    return contrastRatio(achromatic, bgQuant) > extremeEval.ratio
      ? srgbToHex(achromatic)
      : extremeEval.hex;
  }

  let lo = clamp01(candidate.l);
  let hi = extremeL;
  let bestHex = extremeEval.hex;
  for (let i = 0; i < 20; i += 1) {
    const mid = (lo + hi) * 0.5;
    const res = evalL(mid);
    if (res.ratio >= targetRatio) {
      bestHex = res.hex;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return bestHex;
}

// ==============================
// 私有色彩数学辅助函数
// ==============================

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function normalizeHue(h: number): number {
  if (!Number.isFinite(h)) return 0;
  const mod = h % 360;
  return mod < 0 ? mod + 360 : mod;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055;
}

function oklchToUnclampedSrgb(l: number, c: number, h: number): RgbColor {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.2914855480 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  const rLin = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const gLin = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const bLin = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3;

  return {
    r: linearToSrgb(rLin),
    g: linearToSrgb(gLin),
    b: linearToSrgb(bLin),
  };
}

function isInSrgbGamut(rgb: RgbColor): boolean {
  const eps = 1e-4;
  return (
    rgb.r >= -eps &&
    rgb.r <= 1 + eps &&
    rgb.g >= -eps &&
    rgb.g <= 1 + eps &&
    rgb.b >= -eps &&
    rgb.b <= 1 + eps
  );
}

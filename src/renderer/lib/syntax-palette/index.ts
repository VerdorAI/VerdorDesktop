/**
 * `[Renderer]` 零编辑器依赖的首屏动态语法算色引擎出口（`design/0059 §二.2`）。
 */

export {
  clampContrastToHex,
  contrastRatio,
  gamutMapOklchToSrgb,
  hueDistance,
  mixOklab,
  mixOklch,
  parseCssColor,
  quantizeSrgb8,
  relativeLuminance,
  rotateHue,
  scaleChroma,
  srgbToHex,
  srgbToOklch,
  type OklchColor,
  type RgbColor,
} from './oklch';
export {
  deriveSyntaxPalette,
  type DerivedSyntaxPalette,
  type ThemeAnchorColors,
} from './deriveSyntaxPalette';
export { syncSyntaxPalette } from './syncSyntaxPalette';

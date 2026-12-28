/**
 * `[Renderer]` 零编辑器依赖的首屏动态语法算色引擎统一入口（`design/0059 §二.2`）。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，纯函数无 CodeMirror / Shiki 依赖，用于在主题或配色切换时
 * 基于当前 CSS 锚点色在 OKLCH 色彩空间实时推导高对比度语法令牌，并同步写入文档根级 CSS 变量。
 *
 * ## 核心能力分组
 *
 * - **OKLCH 色彩空间原语**：{@link parseCssColor}、{@link srgbToOklch}、{@link gamutMapOklchToSrgb}、
 *   {@link mixOklab}、{@link mixOklch}、{@link contrastRatio}、{@link clampContrastToHex}；
 * - **语法调色盘推导与 DOM 同步**：{@link deriveSyntaxPalette}、{@link syncSyntaxPalette} 及契约类型
 *   {@link DerivedSyntaxPalette}、{@link ThemeAnchorColors}。
 *
 * @packageDocumentation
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

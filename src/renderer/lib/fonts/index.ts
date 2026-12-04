/**
 * `[Renderer]` 字体适配层公共入口（`design/0024`）。
 *
 * @packageDocumentation
 */

export {
  BUNDLED_CODE_FONT_FAMILY,
  CJK_SANS_FALLBACK,
  CJK_SERIF_FALLBACK,
  CODE_FONT_PRESETS,
  DEFAULT_CODE_FAMILIES,
  DEFAULT_UI_FAMILIES,
  EMOJI_FALLBACK,
  findFontPreset,
  getPresetsForDomain,
  PROSE_FONT_PRESETS,
  UI_FONT_PRESETS,
  type FontDomain,
  type FontPresetDefinition,
} from './presets';

export {
  CODE_SCALE_METRICS,
  formatFontFamilyToken,
  isDefaultFontPreferences,
  resolveFontState,
  type CodeScaleMetrics,
  type ResolvedFontState,
} from './resolver';

export { syncDocumentFonts, watchBundledFontReady } from './sync';

export {
  checkFontAvailability,
  discoverSystemFonts,
  getCachedSystemFonts,
  resetFontDiscoveryCache,
  type DiscoverSystemFontsResult,
  type SystemFontEntry,
} from './discovery';

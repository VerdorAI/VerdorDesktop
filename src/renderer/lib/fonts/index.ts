/**
 * `[Renderer]` 字体适配层公共入口（`design/0024`、`spec/0008`）。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，负责桌面端 UI、Markdown 正文与代码块的字体预设目录、
 * CSS 变量推导、文档级 `documentElement` 样式同步以及跨运行时系统字体枚举与缓存。
 * 对应设计与规范见 `design/0024` 与 `spec/0008`。
 *
 * ## 核心能力分组
 *
 * - **字体预设与回退栈（`./presets`）**：{@link UI_FONT_PRESETS}、{@link PROSE_FONT_PRESETS}、
 *   {@link CODE_FONT_PRESETS}、{@link BUNDLED_CODE_FONT_FAMILY}、{@link findFontPreset}、{@link getPresetsForDomain}；
 * - **运行时解析与字号缩放（`./resolver`）**：{@link resolveFontState}、{@link formatFontFamilyToken}、
 *   {@link isDefaultFontPreferences}、{@link CODE_SCALE_METRICS}；
 * - **DOM 样式同步与字体就绪监听（`./sync`）**：{@link syncDocumentFonts}、{@link watchBundledFontReady}；
 * - **系统字体探测与缓存（`./discovery`）**：{@link discoverSystemFonts}、{@link checkFontAvailability}、
 *   {@link getCachedSystemFonts}、{@link resetFontDiscoveryCache}。
 *
 * {@link watchBundledFontReady} 返回幂等清理函数，组件卸载或偏好切换时需及时释放监听。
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
  computeCodeScaleMetrics,
  computeProseLineHeight,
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

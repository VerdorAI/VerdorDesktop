/**
 * `[Renderer]` 三域精选字体预设目录与跨平台 CJK / Emoji 兜底栈定义（`design/0024`）。
 *
 * @remarks
 * 所有预设 ID 必须与 `@shared/font-sanitize` 中的白名单集合严格一致；
 * 本模块仅包含纯只读常量与查找函数，零外部网络字库链接，完全离线可用。
 */

import { getActiveRendererLocale, rendererI18n } from '@/i18n';

// ==============================
// 导出领域类型与兜底字族栈常量
// ==============================

/** 三类语义字体域标识。 */
export type FontDomain = 'ui' | 'prose' | 'code';

/** 精选字体预设描述。 */
export interface FontPresetDefinition {
  /** 预设唯一标识（不含 `preset:` 前缀，须登记于 `@shared/font-sanitize`）。 */
  readonly id: string;
  /** 所属字体语义域。 */
  readonly domain: FontDomain;
  /** 面向用户展示的中文预设名称。 */
  readonly label: string;
  /** 简洁直白的风格说明（遵守 `spec/0007` 零工程黑话）。 */
  readonly hint: string;
  /** 优先命中的跨平台字族序列。 */
  readonly families: readonly string[];
  /** 末端 CSS 通用字体族。 */
  readonly generic: 'sans-serif' | 'serif' | 'monospace';
}

/** 随仓内嵌离线拉丁等宽字族名称（声明于 `src/renderer/styles/fonts.css`）。 */
export const BUNDLED_CODE_FONT_FAMILY = 'Verdor JetBrains Mono';

/** 跨平台 CJK 中文无衬线兜底栈。 */
export const CJK_SANS_FALLBACK: readonly string[] = Object.freeze([
  'PingFang SC',
  'Hiragino Sans GB',
  'Noto Sans SC',
  'Microsoft YaHei UI',
  'Microsoft YaHei',
  'Source Han Sans SC',
]);

/** 跨平台 CJK 中文衬线兜底栈。 */
export const CJK_SERIF_FALLBACK: readonly string[] = Object.freeze([
  'Songti SC',
  'Noto Serif SC',
  'Source Han Serif SC',
  'STSong',
  'SimSun',
]);

/** 跨平台彩色 Emoji 兜底栈。 */
export const EMOJI_FALLBACK: readonly string[] = Object.freeze([
  'Apple Color Emoji',
  'Segoe UI Emoji',
  'Noto Color Emoji',
]);

/** 默认软件界面字族首选序列。 */
export const DEFAULT_UI_FAMILIES: readonly string[] = Object.freeze([
  'Inter',
  '-apple-system',
  'BlinkMacSystemFont',
  'SF Pro Text',
  'Segoe UI',
]);

/** 默认代码字族首选序列（内置 JetBrains Mono 拉丁子集优先）。 */
export const DEFAULT_CODE_FAMILIES: readonly string[] = Object.freeze([
  BUNDLED_CODE_FONT_FAMILY,
  'JetBrains Mono',
  'SF Mono',
  'Cascadia Mono',
  'ui-monospace',
  'SFMono-Regular',
  'Menlo',
  'Monaco',
  'Consolas',
]);

// ==============================
// 导出三域精选跨平台预设目录
// ==============================

function makeFontPreset(spec: {
  readonly id: string;
  readonly domain: FontDomain;
  readonly families: readonly string[];
  readonly generic: 'sans-serif' | 'serif' | 'monospace';
}): FontPresetDefinition {
  return Object.freeze({
    id: spec.id,
    domain: spec.domain,
    families: spec.families,
    generic: spec.generic,
    get label() {
      return String(
        rendererI18n.t(`fonts.presets.${spec.id}.label`, {
          ns: 'common',
          lng: getActiveRendererLocale(),
        }),
      );
    },
    get hint() {
      return String(
        rendererI18n.t(`fonts.presets.${spec.id}.hint`, {
          ns: 'common',
          lng: getActiveRendererLocale(),
        }),
      );
    },
  });
}

/** 软件界面字体精选预设列表。 */
export const UI_FONT_PRESETS: readonly FontPresetDefinition[] = Object.freeze([
  makeFontPreset({
    id: 'modern-sans',
    domain: 'ui',
    families: ['Inter', 'SF Pro Text', 'Segoe UI', 'PingFang SC'],
    generic: 'sans-serif',
  }),
  makeFontPreset({
    id: 'humanist-sans',
    domain: 'ui',
    families: ['SF Pro Rounded', 'HarmonyOS Sans SC', 'PingFang SC', 'Microsoft YaHei UI'],
    generic: 'sans-serif',
  }),
  makeFontPreset({
    id: 'system-clean',
    domain: 'ui',
    families: ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI'],
    generic: 'sans-serif',
  }),
]);

/** 对话输出内容字体精选预设列表。 */
export const PROSE_FONT_PRESETS: readonly FontPresetDefinition[] = Object.freeze([
  makeFontPreset({
    id: 'clean-sans',
    domain: 'prose',
    families: ['PingFang SC', 'Noto Sans SC', 'Inter', 'Microsoft YaHei UI'],
    generic: 'sans-serif',
  }),
  makeFontPreset({
    id: 'editorial-serif',
    domain: 'prose',
    families: ['Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'Georgia'],
    generic: 'serif',
  }),
  makeFontPreset({
    id: 'humanist-reading',
    domain: 'prose',
    families: ['Hiragino Sans GB', 'PingFang SC', 'Segoe UI', 'Microsoft YaHei UI'],
    generic: 'sans-serif',
  }),
]);

/** 代码字体精选预设列表。 */
export const CODE_FONT_PRESETS: readonly FontPresetDefinition[] = Object.freeze([
  makeFontPreset({
    id: 'system-mono',
    domain: 'code',
    families: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas'],
    generic: 'monospace',
  }),
  makeFontPreset({
    id: 'apple-mono',
    domain: 'code',
    families: ['SF Mono', 'Menlo', 'Monaco', BUNDLED_CODE_FONT_FAMILY],
    generic: 'monospace',
  }),
  makeFontPreset({
    id: 'windows-mono',
    domain: 'code',
    families: ['Cascadia Code', 'Cascadia Mono', 'Consolas', BUNDLED_CODE_FONT_FAMILY],
    generic: 'monospace',
  }),
  makeFontPreset({
    id: 'fira-code',
    domain: 'code',
    families: ['Fira Code', BUNDLED_CODE_FONT_FAMILY, 'JetBrains Mono'],
    generic: 'monospace',
  }),
]);

/**
 * 获取指定语义域的全部内置精选预设列表。
 */
export function getPresetsForDomain(domain: FontDomain): readonly FontPresetDefinition[] {
  if (domain === 'ui') return UI_FONT_PRESETS;
  if (domain === 'prose') return PROSE_FONT_PRESETS;
  return CODE_FONT_PRESETS;
}

/**
 * 按语义域与预设 ID（不含 `preset:` 前缀）查找对应预设定义。
 */
export function findFontPreset(
  domain: FontDomain,
  presetId: string,
): FontPresetDefinition | undefined {
  return getPresetsForDomain(domain).find((item) => item.id === presetId);
}

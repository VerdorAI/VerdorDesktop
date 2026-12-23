/**
 * `[Shared]` 幽篁全栈国际化（i18n）纯 TypeScript 语言常量、BCP-47 归一化与命名空间定义。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，严格零 React / DOM / Node 运行时依赖，
 * 且**严禁静态导入多语 JSON 词典**，防止污染 `preload` 包体或破坏渲染层按语种动态懒加载。
 * 对应设计与规范见 `design/0080` 与 `spec/0011`。
 *
 * @packageDocumentation
 */

// ==============================
// 导出语言常量、命名空间与偏好类型
// ==============================

/** 全应用受控支持的规范 BCP-47 语言列表（Phase 1）。 */
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;

/** 受控支持的规范语言联合类型。 */
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** 系统语言不在受控支持列表时的统一默认兜底语言（`design/0080 §7.2`）。 */
export const DEFAULT_FALLBACK_LOCALE: SupportedLocale = 'en-US';

/** 桌面/浏览器端用户可配置的界面语言偏好。 */
export type UiLanguagePreference = 'system' | SupportedLocale;

/** 平台内置高阶能力（`bamboo_capabilities.output_locale`）的 AI 输出语言偏好。 */
export type AiOutputLocalePreference = 'follow_ui' | SupportedLocale;

/** 全端共享的 11 个标准国际化命名空间（`diagnostics` 独立隔离 L3 诊断文案）。 */
export const I18N_NAMESPACES = [
  'common',
  'nav',
  'chat',
  'composer',
  'rightSide',
  'projects',
  'settings',
  'diagnostics',
  'market',
  'notifications',
  'errors',
] as const;

/** 国际化命名空间标识联合类型。 */
export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

/** Electron 主进程按需加载的最小命名空间子集（零 React 依赖）。 */
export const MAIN_I18N_NAMESPACES = [
  'common',
  'nav',
  'notifications',
  'diagnostics',
  'settings',
] as const;

/** 主进程国际化命名空间标识联合类型。 */
export type MainI18nNamespace = (typeof MAIN_I18N_NAMESPACES)[number];

/** gRPC / Connect 跨进程与跨端语言透传标准请求头键名。 */
export const VERDOR_LOCALE_HEADER = 'x-verdor-locale';

// ==============================
// 导出类型守卫与 BCP-47 归一化纯函数
// ==============================

/** 判断任意值是否为受控支持的规范语言（`'zh-CN' | 'en-US'`）。 */
export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return value === 'zh-CN' || value === 'en-US';
}

/** 判断任意值是否为合法的界面语言偏好（`'system' | 'zh-CN' | 'en-US'`）。 */
export function isUiLanguagePreference(value: unknown): value is UiLanguagePreference {
  return value === 'system' || isSupportedLocale(value);
}

/** 判断任意值是否为合法的 AI 输出语言偏好（`'follow_ui' | 'zh-CN' | 'en-US'`）。 */
export function isAiOutputLocalePreference(value: unknown): value is AiOutputLocalePreference {
  return value === 'follow_ui' || isSupportedLocale(value);
}

/** 将未知输入归一化为合法的界面语言偏好，非法或空值回落 `'system'`。 */
export function normalizeUiLanguagePreference(value: unknown): UiLanguagePreference {
  if (typeof value !== 'string') return 'system';
  const trimmed = value.trim();
  if (isUiLanguagePreference(trimmed)) return trimmed;
  if (!trimmed || trimmed.toLowerCase() === 'system') return 'system';
  return resolveLocale(trimmed);
}

/** 将未知输入归一化为合法的 AI 输出语言偏好，非法或空值回落 `'follow_ui'`。 */
export function normalizeAiOutputLocalePreference(value: unknown): AiOutputLocalePreference {
  if (typeof value !== 'string') return 'follow_ui';
  const trimmed = value.trim();
  if (isAiOutputLocalePreference(trimmed)) return trimmed;
  if (!trimmed || trimmed.toLowerCase() === 'follow_ui') return 'follow_ui';
  return resolveLocale(trimmed);
}

/**
 * 将任意系统或客户端传入的 BCP-47 / POSIX 语言标签归一化为受控支持语言。
 *
 * @remarks
 * 归一化规则（对齐 `design/0080 §2.2`）：
 * - 任何 `zh`、`zh-*`（含 `zh-CN`、`zh-SG`、`zh-TW`、`zh-HK`、`zh-Hans`、`zh-Hant`、`zh_CN`）→ `'zh-CN'`；
 * - 任何 `en`、`en-*`（如 `en-US`、`en-GB`、`en-AU`）→ `'en-US'`；
 * - 未收录语言（如 `fr-FR`、`ja-JP`）、空值或非法输入 → 统一兜底 `'en-US'`。
 *
 * @param raw - 单个语言字符串或按优先级排列的语言列表（如 `navigator.languages`）
 * @returns 归一化后的受控语言 `'zh-CN' | 'en-US'`
 */
export function resolveLocale(raw?: string | readonly string[] | null): SupportedLocale {
  const candidates: string[] = [];
  if (typeof raw === 'string') {
    candidates.push(raw);
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') candidates.push(item);
    }
  }

  for (const candidate of candidates) {
    const normalized = candidate.trim().replace(/_/g, '-').toLowerCase();
    if (!normalized || normalized === 'system' || normalized === 'c' || normalized === 'posix') {
      continue;
    }
    if (normalized === 'zh' || normalized.startsWith('zh-')) {
      return 'zh-CN';
    }
    if (normalized === 'en' || normalized.startsWith('en-')) {
      return 'en-US';
    }
  }

  return DEFAULT_FALLBACK_LOCALE;
}

/**
 * 结合用户偏好（`'system' | 'zh-CN' | 'en-US'`）与操作系统/浏览器语言列表解析最终生效语言。
 *
 * @param preference - 用户配置的界面语言偏好
 * @param systemLocales - 系统语言标识或语言列表（仅 `preference === 'system'` 时生效）
 * @returns 最终生效的受控规范语言
 */
export function resolveEffectiveLocale(
  preference: UiLanguagePreference,
  systemLocales?: string | readonly string[] | null,
): SupportedLocale {
  if (isSupportedLocale(preference)) {
    return preference;
  }
  return resolveLocale(systemLocales);
}

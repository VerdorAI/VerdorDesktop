/**
 * `[Renderer]` 渲染进程 `i18next` + `react-i18next` 国际化运行时初始化与热切换入口（`design/0080`）。
 *
 * @remarks
 * 本模块仅运行于 `[Renderer]` 渲染层（遵循 `spec/0011`：`react-i18next` 严禁进入 `shared`/`main`/`preload`）。
 * 依据 `design/0080` 统一语言模型（`system | zh-CN | en-US`），按当前激活语种通过动态 `import()` 懒加载
 * 11 个命名空间 JSON，切换语言时同步刷新 `document.documentElement.lang` 与 `document.title`。
 *
 * @packageDocumentation
 */

import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  I18N_NAMESPACES,
  resolveEffectiveLocale,
  type I18nNamespace,
  type SupportedLocale,
  type UiLanguagePreference,
} from '@shared/i18n/index';

// ==============================
// 私有按语种懒加载器与实例状态
// ==============================

type LocaleBundleMap = Record<I18nNamespace, Record<string, unknown>>;

const loadedLocales = new Set<SupportedLocale>();
const inFlightLocaleLoads = new Map<SupportedLocale, Promise<void>>();

let activeRendererLocale: SupportedLocale = 'zh-CN';
let testSystemLocaleOverride: string | readonly string[] | null = null;
let initPromise: Promise<void> | null = null;

/** 渲染进程唯一共享的 `i18next` 实例（供 `<I18nextProvider>` 与非组件模块复用）。 */
export const rendererI18n: I18nInstance = i18next.createInstance();

async function importLocaleBundle(locale: SupportedLocale): Promise<LocaleBundleMap> {
  if (locale === 'en-US') {
    const [
      common,
      nav,
      chat,
      composer,
      rightSide,
      projects,
      settings,
      diagnostics,
      market,
      notifications,
      errors,
    ] = await Promise.all([
      import('@shared/i18n/locales/en-US/common.json'),
      import('@shared/i18n/locales/en-US/nav.json'),
      import('@shared/i18n/locales/en-US/chat.json'),
      import('@shared/i18n/locales/en-US/composer.json'),
      import('@shared/i18n/locales/en-US/rightSide.json'),
      import('@shared/i18n/locales/en-US/projects.json'),
      import('@shared/i18n/locales/en-US/settings.json'),
      import('@shared/i18n/locales/en-US/diagnostics.json'),
      import('@shared/i18n/locales/en-US/market.json'),
      import('@shared/i18n/locales/en-US/notifications.json'),
      import('@shared/i18n/locales/en-US/errors.json'),
    ]);
    return {
      common: common.default,
      nav: nav.default,
      chat: chat.default,
      composer: composer.default,
      rightSide: rightSide.default,
      projects: projects.default,
      settings: settings.default,
      diagnostics: diagnostics.default,
      market: market.default,
      notifications: notifications.default,
      errors: errors.default,
    };
  }

  const [
    common,
    nav,
    chat,
    composer,
    rightSide,
    projects,
    settings,
    diagnostics,
    market,
    notifications,
    errors,
  ] = await Promise.all([
    import('@shared/i18n/locales/zh-CN/common.json'),
    import('@shared/i18n/locales/zh-CN/nav.json'),
    import('@shared/i18n/locales/zh-CN/chat.json'),
    import('@shared/i18n/locales/zh-CN/composer.json'),
    import('@shared/i18n/locales/zh-CN/rightSide.json'),
    import('@shared/i18n/locales/zh-CN/projects.json'),
    import('@shared/i18n/locales/zh-CN/settings.json'),
    import('@shared/i18n/locales/zh-CN/diagnostics.json'),
    import('@shared/i18n/locales/zh-CN/market.json'),
    import('@shared/i18n/locales/zh-CN/notifications.json'),
    import('@shared/i18n/locales/zh-CN/errors.json'),
  ]);
  return {
    common: common.default,
    nav: nav.default,
    chat: chat.default,
    composer: composer.default,
    rightSide: rightSide.default,
    projects: projects.default,
    settings: settings.default,
    diagnostics: diagnostics.default,
    market: market.default,
    notifications: notifications.default,
    errors: errors.default,
  };
}

async function ensureI18nInitialized(initialLocale: SupportedLocale): Promise<void> {
  if (rendererI18n.isInitialized) return;
  if (!initPromise) {
    initPromise = rendererI18n
      .use(initReactI18next)
      .init({
        lng: initialLocale,
        fallbackLng: ['zh-CN', 'en-US'],
        ns: [...I18N_NAMESPACES],
        defaultNS: 'common',
        resources: {},
        interpolation: {
          escapeValue: false,
        },
        react: {
          useSuspense: false,
        },
        returnNull: false,
      })
      .then(() => undefined);
  }
  await initPromise;
}

async function ensureLocaleLoaded(locale: SupportedLocale): Promise<void> {
  if (loadedLocales.has(locale)) return;
  const existing = inFlightLocaleLoads.get(locale);
  if (existing) {
    await existing;
    return;
  }
  const task = (async () => {
    const bundle = await importLocaleBundle(locale);
    for (const ns of I18N_NAMESPACES) {
      rendererI18n.addResourceBundle(locale, ns, bundle[ns], true, true);
    }
    loadedLocales.add(locale);
  })().finally(() => {
    inFlightLocaleLoads.delete(locale);
  });
  inFlightLocaleLoads.set(locale, task);
  await task;
}

/** 探测浏览器或测试覆盖的系统语言列表。 */
export function detectRendererSystemLocale(): string | readonly string[] | null {
  if (testSystemLocaleOverride !== null) {
    return testSystemLocaleOverride;
  }
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      return navigator.languages;
    }
    if (typeof navigator.language === 'string' && navigator.language.trim()) {
      return navigator.language;
    }
  }
  return null;
}

/** 同步更新 `document.documentElement.lang` 与可选 `document.title`。 */
export function syncDocumentLocale(locale: SupportedLocale, syncTitle = true): void {
  if (typeof document === 'undefined') return;
  if (document.documentElement) {
    document.documentElement.lang = locale;
  }
  if (!syncTitle) {
    return;
  }
  const fallbackTitle = locale === 'zh-CN' ? '幽篁 · VerdorDesktop' : 'VerdorDesktop';
  const title = rendererI18n.isInitialized
    ? rendererI18n.t('notifications:shell.appWindowTitle', {
        lng: locale,
        defaultValue: fallbackTitle,
      })
    : fallbackTitle;
  if (title) {
    document.title = title;
  }
}

// ==============================
// 导出初始化、热切换与测试基线接口
// ==============================

/** {@link initRendererI18n} 初始化选项。 */
export interface InitRendererI18nOptions {
  /** 用户保存的界面语言偏好，默认 `'system'`。 */
  readonly preference?: UiLanguagePreference;
  /** 可选系统语言覆盖值（Electron 可传入 `app.getLocale()` 结果）。 */
  readonly systemLocale?: string | readonly string[] | null;
  /** 是否同步覆写 `document.title` 为主应用标题，默认 `true`（独立原生子窗口可置 `false`，Carbon P1-1）。 */
  readonly syncDocumentTitle?: boolean;
}

/**
 * 初始化渲染进程 `i18next` 运行时、懒加载目标语种词典并同步 DOM 语言属性。
 *
 * @param options - 初始偏好与可选系统语言来源
 * @returns 最终激活的规范语言标识（`'zh-CN' | 'en-US'`）
 */
export async function initRendererI18n(
  options: InitRendererI18nOptions = {},
): Promise<SupportedLocale> {
  const preference = options.preference ?? 'system';
  const systemLocale =
    options.systemLocale !== undefined ? options.systemLocale : detectRendererSystemLocale();
  const targetLocale = resolveEffectiveLocale(preference, systemLocale);

  await ensureI18nInitialized(targetLocale);
  await ensureLocaleLoaded(targetLocale);
  activeRendererLocale = targetLocale;
  if (rendererI18n.language !== targetLocale) {
    await rendererI18n.changeLanguage(targetLocale);
  }
  syncDocumentLocale(targetLocale, options.syncDocumentTitle ?? true);
  return targetLocale;
}

/**
 * 热切换渲染进程界面语言（按需动态加载目标语种词典，同步更新 `html[lang]` 与可选 `document.title`）。
 *
 * @param preference - 新的界面语言偏好（`'system' | 'zh-CN' | 'en-US'`）
 * @param systemLocale - 可选系统语言标识（仅 `preference === 'system'` 时生效）
 * @param options - 可选行为配置（独立原生子窗口可传 `{ syncDocumentTitle: false }`）
 * @returns 切换后生效的规范语言标识
 */
export async function changeRendererLanguage(
  preference: UiLanguagePreference,
  systemLocale?: string | readonly string[] | null,
  options?: { readonly syncDocumentTitle?: boolean },
): Promise<SupportedLocale> {
  const effectiveSystemLocale =
    systemLocale !== undefined ? systemLocale : detectRendererSystemLocale();
  const targetLocale = resolveEffectiveLocale(preference, effectiveSystemLocale);

  await ensureI18nInitialized(targetLocale);
  await ensureLocaleLoaded(targetLocale);
  activeRendererLocale = targetLocale;
  await rendererI18n.changeLanguage(targetLocale);
  syncDocumentLocale(targetLocale, options?.syncDocumentTitle ?? true);
  return targetLocale;
}

/**
 * 同步读取当前渲染进程生效的规范语言标识（供 `presentError`、Web RPC 动态请求头与 `formatIntl` 使用）。
 */
export function getActiveRendererLocale(): SupportedLocale {
  return activeRendererLocale;
}

/**
 * 在单元测试/E2E 环境中显式覆盖系统语言探测结果（传 `null` 恢复浏览器探测）。
 *
 * @internal
 */
export function setTestSystemLocaleOverride(
  locale: string | readonly string[] | null,
): void {
  testSystemLocaleOverride = locale;
}

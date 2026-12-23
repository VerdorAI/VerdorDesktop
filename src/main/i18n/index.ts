/**
 * `[Main]` Electron 主进程独立 `i18next` 实例（零 React 依赖）。
 *
 * @remarks
 * 仅加载主进程原生壳层与诊断导出所需的 5 个命名空间（`common` / `nav` / `notifications` /
 * `diagnostics` / `settings`），绝不引入 `react-i18next` 或渲染层大体积词典。
 * 对应设计与规范见 `design/0080` 与 `spec/0011`。
 *
 * @packageDocumentation
 */

import i18next, { type i18n as I18nInstance } from 'i18next';
import {
  MAIN_I18N_NAMESPACES,
  resolveLocale,
  type SupportedLocale,
} from '../../shared/i18n/index';
import commonZh from '../../shared/i18n/locales/zh-CN/common.json';
import navZh from '../../shared/i18n/locales/zh-CN/nav.json';
import notificationsZh from '../../shared/i18n/locales/zh-CN/notifications.json';
import diagnosticsZh from '../../shared/i18n/locales/zh-CN/diagnostics.json';
import settingsZh from '../../shared/i18n/locales/zh-CN/settings.json';
import commonEn from '../../shared/i18n/locales/en-US/common.json';
import navEn from '../../shared/i18n/locales/en-US/nav.json';
import notificationsEn from '../../shared/i18n/locales/en-US/notifications.json';
import diagnosticsEn from '../../shared/i18n/locales/en-US/diagnostics.json';
import settingsEn from '../../shared/i18n/locales/en-US/settings.json';

// ==============================
// 私有主进程实例初始化
// ==============================

const mainI18n: I18nInstance = i18next.createInstance();
let activeMainLocale: SupportedLocale = 'zh-CN';

void mainI18n.init({
  lng: activeMainLocale,
  fallbackLng: ['zh-CN', 'en-US'],
  ns: [...MAIN_I18N_NAMESPACES],
  defaultNS: 'common',
  resources: {
    'zh-CN': {
      common: commonZh,
      nav: navZh,
      notifications: notificationsZh,
      diagnostics: diagnosticsZh,
      settings: settingsZh,
    },
    'en-US': {
      common: commonEn,
      nav: navEn,
      notifications: notificationsEn,
      diagnostics: diagnosticsEn,
      settings: settingsEn,
    },
  },
  interpolation: {
    escapeValue: false,
  },
  returnNull: false,
});

// ==============================
// 导出主进程语言读写与翻译接口
// ==============================

/**
 * 读取主进程当前生效的规范语言标识（`'zh-CN' | 'en-US'`）。
 */
export function getMainLocale(): SupportedLocale {
  return activeMainLocale;
}

/**
 * 同步切换主进程当前生效语言，并返回归一化后的规范语言标识。
 *
 * @param rawLocale - 客户端传入或操作系统探测的语言标识
 * @returns 切换后实际生效的受控语言
 */
export function setMainLocale(rawLocale: string): SupportedLocale {
  const next = resolveLocale(rawLocale);
  activeMainLocale = next;
  if (mainI18n.language !== next) {
    void mainI18n.changeLanguage(next);
  }
  return next;
}

/**
 * 按当前主进程语言渲染指定命名空间键的本地化文本。
 *
 * @param key - 翻译键（支持 `ns:path.to.key` 或默认 `common` 命名空间键）
 * @param options - 可选插值参数与兜底值
 * @returns 渲染后的本地化字符串
 */
export function tMain(key: string, options?: Record<string, unknown>): string {
  const result = mainI18n.t(key, {
    lng: activeMainLocale,
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

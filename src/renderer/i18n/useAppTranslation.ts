/**
 * `[Renderer]` 渲染层组件国际化 Hook（独立于 `i18n/index.ts` 启动模块，兼容轻量 Hook 测试支架）。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import type { I18nNamespace, SupportedLocale } from '@shared/i18n/index';
import { getActiveRendererLocale, rendererI18n } from './index';

// ==============================
// 私有调度器探测、外部存储订阅与稳定翻译器缓存
// ==============================

type AppTranslateFn = (key: string, options?: Record<string, unknown>) => string;

const translatorCache = new Map<string, AppTranslateFn>();

function getCachedTranslator(
  locale: SupportedLocale,
  nsKey: string,
  nsParam: I18nNamespace | I18nNamespace[],
): AppTranslateFn {
  const cacheKey = `${locale}::${nsKey}`;
  const cached = translatorCache.get(cacheKey);
  if (cached) return cached;

  const fn: AppTranslateFn = (key, options) => {
    const result = rendererI18n.t(key, {
      ns: nsParam,
      lng: locale,
      ...(options ?? {}),
    });
    return typeof result === 'string' ? result : String(result);
  };
  translatorCache.set(cacheKey, fn);
  return fn;
}

function subscribeRendererLocale(onStoreChange: () => void): () => void {
  rendererI18n.on('languageChanged', onStoreChange);
  return () => {
    rendererI18n.off('languageChanged', onStoreChange);
  };
}

const CLIENT_INTERNALS_KEY = '__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE';
const SERVER_INTERNALS_KEY = '__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE';

/**
 * 探测当前调用栈是否位于活跃的 React 19 Hook Dispatcher 中（覆盖客户端渲染与 SSR `renderToStaticMarkup`）。
 * 在轻量 Hook 支架（`settings-test-harness`）或直接函数调用场景下返回 `false`，零警告、零 `try/catch` 吞错。
 */
function hasActiveReactDispatcher(): boolean {
  const mod = React as unknown as Record<string, { H?: unknown } | null | undefined>;
  if (CLIENT_INTERNALS_KEY in mod && mod[CLIENT_INTERNALS_KEY]?.H) {
    return true;
  }
  if (SERVER_INTERNALS_KEY in mod && mod[SERVER_INTERNALS_KEY]?.H) {
    return true;
  }
  return false;
}

// ==============================
// 导出组件级翻译 Hook
// ==============================

/**
 * 订阅渲染层语言热切换并返回指定命名空间的翻译函数。
 *
 * @remarks
 * - 在活跃 React 19 渲染树与 SSR `renderToStaticMarkup` 中优先通过 `React.useSyncExternalStore`
 *   订阅 {@link rendererI18n} 的 `'languageChanged'` 事件，彻底消除挂载与订阅之间的事件窗口竞态；
 * - 若运行在精简 React 兼容环境（无 `useSyncExternalStore`），退化至 `useState` + `useEffect`
 *   并在注册监听后立即校对一次 {@link getActiveRendererLocale}；
 * - 在 `settings-test-harness` 与无 Dispatcher 直接函数调用单测中安全跳过 Hook 注册，直接读取最新语种并复用稳定翻译器引用。
 */
export function useAppTranslation(
  ns: I18nNamespace | readonly I18nNamespace[] = 'common',
) {
  const nsParam: I18nNamespace | I18nNamespace[] = Array.isArray(ns)
    ? [...ns]
    : (ns as I18nNamespace);
  const nsKey: string = Array.isArray(ns) ? ns.join(',') : (ns as string);

  let locale: SupportedLocale;
  if (hasActiveReactDispatcher()) {
    if (typeof React.useSyncExternalStore === 'function') {
      locale = React.useSyncExternalStore(
        subscribeRendererLocale,
        getActiveRendererLocale,
        getActiveRendererLocale,
      );
    } else {
      const [lng, setLng] = React.useState<SupportedLocale>(getActiveRendererLocale);
      React.useEffect(() => {
        const handleChanged = () => {
          const current = getActiveRendererLocale();
          setLng((prev) => (prev === current ? prev : current));
        };
        rendererI18n.on('languageChanged', handleChanged);
        handleChanged();
        return () => {
          rendererI18n.off('languageChanged', handleChanged);
        };
      }, []);
      locale = getActiveRendererLocale() || lng;
    }
  } else {
    locale = getActiveRendererLocale();
  }

  const t = getCachedTranslator(locale, nsKey, nsParam);
  return { t, i18n: rendererI18n, locale };
}

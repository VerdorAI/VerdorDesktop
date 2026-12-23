/**
 * `[Shared]` 国际化命名空间词典的纯类型推导契约（零运行时导入）。
 *
 * @remarks
 * 本模块**仅包含 `import type` 与 TypeScript 类型别名**，编译后零运行时产物，
 * 既为渲染层与主进程提供编译期键校验，又绝不将多语 JSON 静态打入 `preload` 或首屏主包。
 *
 * @packageDocumentation
 */

import type commonZh from './locales/zh-CN/common.json';
import type navZh from './locales/zh-CN/nav.json';
import type chatZh from './locales/zh-CN/chat.json';
import type composerZh from './locales/zh-CN/composer.json';
import type rightSideZh from './locales/zh-CN/rightSide.json';
import type projectsZh from './locales/zh-CN/projects.json';
import type settingsZh from './locales/zh-CN/settings.json';
import type diagnosticsZh from './locales/zh-CN/diagnostics.json';
import type marketZh from './locales/zh-CN/market.json';
import type notificationsZh from './locales/zh-CN/notifications.json';
import type errorsZh from './locales/zh-CN/errors.json';
import type { I18nNamespace, MainI18nNamespace } from './index';

// ==============================
// 导出命名空间资源结构与嵌套键路径推导
// ==============================

/** 全应用 11 个国际化命名空间的词典类型映射（以 `zh-CN` 为结构权威真源）。 */
export interface I18nResources {
  readonly common: typeof commonZh;
  readonly nav: typeof navZh;
  readonly chat: typeof chatZh;
  readonly composer: typeof composerZh;
  readonly rightSide: typeof rightSideZh;
  readonly projects: typeof projectsZh;
  readonly settings: typeof settingsZh;
  readonly diagnostics: typeof diagnosticsZh;
  readonly market: typeof marketZh;
  readonly notifications: typeof notificationsZh;
  readonly errors: typeof errorsZh;
}

/** 仅包含主进程 5 个命名空间的资源类型子集。 */
export type MainI18nResources = Pick<I18nResources, MainI18nNamespace>;

/** 递归提取嵌套 JSON 词典对象的点分键路径联合类型。 */
export type NestedTranslationKey<T> = T extends Record<string, unknown>
  ? {
      [K in keyof T & string]: T[K] extends Record<string, unknown>
        ? `${K}.${NestedTranslationKey<T[K]>}`
        : K;
    }[keyof T & string]
  : never;

/** 指定命名空间下全部合法点分翻译键联合类型。 */
export type I18nKeyOf<NS extends I18nNamespace> = NestedTranslationKey<I18nResources[NS]>;

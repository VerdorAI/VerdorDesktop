/**
 * `[Renderer]` 输入舱（`composer` 命名空间）零循环依赖纯函数双语读取辅助。
 *
 * @remarks
 * 本模块仅依赖 `@/i18n`，不引入任何 store 或业务组件，供 `providerCatalog`、`composerDraft`、
 * `composerTriggers`、`attachmentTransfer` 等工具模块安全复用，避免 ESM 循环初始化。
 */

import { getActiveRendererLocale, rendererI18n } from '@/i18n';

// ==============================
// 导出输入舱纯函数双语读取辅助
// ==============================

/**
 * 按当前活跃渲染层语言动态读取 `composer` 命名空间文案。
 */
export function tComposer(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(key, {
      ns: 'composer',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

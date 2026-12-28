/**
 * `[Renderer]` 按需动态加载语言解析器与家族 CSS 渲染器（带缓存与失败明文降级）。
 */

import type { Extension } from '@codemirror/state';
import type { LanguageEnhancerOptions } from './enhancers';
import type { LanguageProfile, SupportedLanguageId } from './registry';

// ==============================
// 导出带缓存异步语言加载入口
// ==============================

/** 异步加载完成的单语言解析扩展与视口增强扩展包。 */
export interface LoadedLanguageBundle {
  /** 已加载的目标语言标识。 */
  readonly languageId: SupportedLanguageId;
  /** CodeMirror 语言语法解析扩展。 */
  readonly support: Extension;
  /** 视口级语义增强装饰扩展（无增强时为空数组）。 */
  readonly enhancer: Extension;
}

const supportCache = new Map<SupportedLanguageId, Promise<Extension>>();
const cssLoaded = new Set<string>();

/**
 * 并行按需加载语言解析器扩展与专属家族 CSS；若任一动态 chunk 加载失败则平滑降级为空扩展明文。
 */
export async function loadLanguageBundle(
  profile: LanguageProfile,
  options?: LanguageEnhancerOptions,
): Promise<LoadedLanguageBundle> {
  const cssPromise = cssLoaded.has(profile.rendererCssFile)
    ? Promise.resolve()
    : profile
        .loadRendererCss()
        .then(() => {
          cssLoaded.add(profile.rendererCssFile);
        })
        .catch(() => {
          // CSS 动态加载失败时安全降级为 base.css 默认 --syn-* 着色
        });

  let supportPromise = supportCache.get(profile.id);
  if (!supportPromise) {
    supportPromise = profile.loadSupport().catch(() => {
      supportCache.delete(profile.id);
      return [] as Extension;
    });
    supportCache.set(profile.id, supportPromise);
  }

  const [support] = await Promise.all([supportPromise, cssPromise]);
  const enhancer = profile.enhancer ? profile.enhancer(options) : [];

  return {
    languageId: profile.id,
    support,
    enhancer,
  };
}

import type { BrowserViewportBounds, BrowserViewportPreset } from '@shared/types/browser';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { normalizeAllowedBrowserUrl } from '@/stores/browser.store';

/** 计算宿主内的实际视口矩形，保持两种运行时的手机尺寸和居中位置一致。 */
export function computeBrowserPresetRect(
  containerRect: BrowserViewportBounds,
  preset: BrowserViewportPreset,
): BrowserViewportBounds {
  if (preset === 'fill') return containerRect;
  const width = Math.min(390, containerRect.width);
  const height = Math.min(844, containerRect.height);
  return {
    x: containerRect.x + (containerRect.width - width) / 2,
    y: containerRect.y + (containerRect.height - height) / 2,
    width,
    height,
  };
}

/** 校验地址栏输入并返回可直接加载的 HTTP/HTTPS 地址或面向用户的错误。 */
export function validateBrowserInputUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const url = normalizeAllowedBrowserUrl(raw);
  if (url) return { ok: true, url };
  const lng = getActiveRendererLocale();
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(raw.trim())?.[0].toLowerCase();
  if (scheme && scheme !== 'http:' && scheme !== 'https:') {
    return {
      ok: false,
      error: rendererI18n.t('rightSide:browser.unsupportedScheme', { lng, scheme }),
    };
  }
  return {
    ok: false,
    error: rendererI18n.t('rightSide:browser.invalidUrl', { lng }),
  };
}

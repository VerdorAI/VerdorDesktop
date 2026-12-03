import type { BrowserViewportBounds, BrowserViewportPreset } from '@shared/types/browser';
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
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(raw.trim())?.[0].toLowerCase();
  if (scheme && scheme !== 'http:' && scheme !== 'https:') {
    return { ok: false, error: `浏览器预览不支持 ${scheme} 协议，请使用 HTTP 或 HTTPS 地址。` };
  }
  return { ok: false, error: '请输入有效的 HTTP 或 HTTPS 地址。' };
}

/**
 * `[Main]` 独立用户授权的内置浏览器可视化元素圈选标注器（`AnnotationOnly`，`design/0061`）。
 *
 * @remarks
 * 通过 Electron 隔离世界（`executeJavaScriptInIsolatedWorld`）向目标页面挂载只读 Closed Shadow DOM 悬停框，
 * 不依赖 `webContents.debugger`，因此既不与 DevTools 互斥，也绝不向智能体授予页面控制权。
 */

import { captureWithoutEmbeddedDof } from './dof-overlay-injector';
import type { WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import type { BrowserElementAnnotation, BrowserSurfaceKey } from '../../shared/types/browser';

// ==============================
// 导出独立标注模式控制器
// ==============================

const ANNOTATION_ISOLATED_WORLD_ID = 19_421;
const MAX_ELEMENT_CROP_PNG_BYTES = 256 * 1024; // 单元素裁切图硬上限 256 KiB

interface RawPickedElementPayload {
  readonly cancelled?: boolean;
  readonly selector?: string;
  readonly role?: string;
  readonly accessibleName?: string;
  readonly textPreview?: string;
  readonly outerHtmlPreview?: string;
  readonly computedStyles?: Record<string, string>;
  readonly boundingBox?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/**
 * 在指定 `WebContents` 上激活一次性可视化元素圈选标注；
 * 用户点击元素后自动清理遮罩并返回脱敏后的 {@link BrowserElementAnnotation}，按 Esc 或外部取消返回 `null`。
 */
export async function runElementAnnotationPicker(
  contents: WebContents,
  surfaceKey: BrowserSurfaceKey,
  tabId: string,
): Promise<BrowserElementAnnotation | null> {
  if (contents.isDestroyed()) return null;

  const raw = (await contents.executeJavaScriptInIsolatedWorld(ANNOTATION_ISOLATED_WORLD_ID, [
    { code: PICKER_INJECTION_SCRIPT },
  ])) as RawPickedElementPayload | null;

  if (!raw || raw.cancelled || !raw.selector || !raw.boundingBox || contents.isDestroyed()) {
    return null;
  }

  let elementSnapshotDataUrl: string | undefined;
  try {
    const rect = {
      x: Math.max(0, Math.floor(raw.boundingBox.x)),
      y: Math.max(0, Math.floor(raw.boundingBox.y)),
      width: Math.max(1, Math.min(1200, Math.ceil(raw.boundingBox.width))),
      height: Math.max(1, Math.min(1200, Math.ceil(raw.boundingBox.height))),
    };
    const img = await captureWithoutEmbeddedDof(contents, () => contents.capturePage(rect));
    if (!img.isEmpty()) {
      const png = img.toPNG();
      if (png.byteLength > 0 && png.byteLength <= MAX_ELEMENT_CROP_PNG_BYTES) {
        elementSnapshotDataUrl = `data:image/png;base64,${png.toString('base64')}`;
      }
    }
  } catch {
    // 裁切截图失败时降级仅传结构化文本与样式上下文，绝不阻断标注回填。
  }

  return {
    annotationId: `ann_${randomUUID().slice(0, 12)}`,
    surfaceKey,
    tabId,
    url: contents.getURL(),
    title: contents.getTitle(),
    selector: String(raw.selector).slice(0, 240),
    role: raw.role ? String(raw.role).slice(0, 48) : undefined,
    accessibleName: raw.accessibleName ? String(raw.accessibleName).slice(0, 140) : undefined,
    textPreview: raw.textPreview ? String(raw.textPreview).slice(0, 280) : undefined,
    outerHtmlPreview: raw.outerHtmlPreview ? String(raw.outerHtmlPreview).slice(0, 480) : undefined,
    computedStyles: raw.computedStyles,
    boundingBox: {
      x: Math.round(raw.boundingBox.x),
      y: Math.round(raw.boundingBox.y),
      width: Math.round(raw.boundingBox.width),
      height: Math.round(raw.boundingBox.height),
    },
    elementSnapshotDataUrl,
    note: '',
  };
}

/** 强制撤销指定页面上尚未结束的圈选标注遮罩（重复调用安全）。 */
export async function cancelElementAnnotationPicker(contents: WebContents): Promise<void> {
  if (contents.isDestroyed()) return;
  try {
    await contents.executeJavaScriptInIsolatedWorld(ANNOTATION_ISOLATED_WORLD_ID, [
      { code: 'window.__verdorAnnotationCleanup && window.__verdorAnnotationCleanup(true);' },
    ]);
  } catch {
    // 页面已导航或销毁时静默忽略。
  }
}

// ==============================
// 隔离世界 Closed Shadow DOM 悬停框注入脚本
// ==============================

const PICKER_INJECTION_SCRIPT = `(() => {
  if (typeof window.__verdorAnnotationCleanup === 'function') {
    window.__verdorAnnotationCleanup(true);
  }
  return new Promise((resolve) => {
    const host = document.createElement('div');
    host.setAttribute('data-verdor-annotation-host', '1');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'closed' });

    const box = document.createElement('div');
    box.style.cssText = [
      'position:fixed',
      'pointer-events:none',
      'border:2px solid #B8893A',
      'background:rgba(212,172,98,0.16)',
      'border-radius:6px',
      'box-shadow:0 0 0 1px rgba(255,255,255,0.65),0 6px 18px rgba(15,23,42,0.18)',
      'transition:left 60ms ease-out,top 60ms ease-out,width 60ms ease-out,height 60ms ease-out',
      'display:none',
    ].join(';');

    const badge = document.createElement('div');
    badge.style.cssText = [
      'position:fixed',
      'pointer-events:none',
      'padding:3px 8px',
      'border-radius:6px',
      'background:rgba(15,23,42,0.88)',
      'color:#F8FAFC',
      'font:500 11px/1.3 -apple-system,BlinkMacSystemFont,sans-serif',
      'max-width:320px',
      'overflow:hidden',
      'text-overflow:ellipsis',
      'white-space:nowrap',
      'display:none',
    ].join(';');

    shadow.appendChild(box);
    shadow.appendChild(badge);
    document.documentElement.appendChild(host);

    const buildSelector = (el) => {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) return '#' + CSS.escape(el.id);
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 5) {
        let seg = cur.tagName.toLowerCase();
        if (cur.id) {
          parts.unshift('#' + CSS.escape(cur.id));
          break;
        }
        const cls = Array.from(cur.classList || []).filter((c) => c && !c.startsWith('verdor-')).slice(0, 2);
        if (cls.length) seg += '.' + cls.map((c) => CSS.escape(c)).join('.');
        const parent = cur.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
          if (siblings.length > 1) {
            seg += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
          }
        }
        parts.unshift(seg);
        cur = parent;
        depth += 1;
      }
      return parts.join(' > ');
    };

    const internal = '[data-verdor-internal-overlay="dof"], [data-verdor-annotation-host]';
    const isInternal = (el) => Boolean(el?.closest?.(internal));
    let hovered = null;
    let finished = false;

    const onPageHide = () => {
      cleanup(true);
    };

    const cleanup = (cancelled, payload) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pagehide', onPageHide, true);
      host.remove();
      delete window.__verdorAnnotationCleanup;
      resolve(cancelled ? { cancelled: true } : payload);
    };

    const onMove = (e) => {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (!target || isInternal(target)) {
        hovered = null;
        box.style.display = badge.style.display = 'none';
        return;
      }
      hovered = target;
      const rect = target.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = rect.left + 'px';
      box.style.top = rect.top + 'px';
      box.style.width = rect.width + 'px';
      box.style.height = rect.height + 'px';
      badge.style.display = 'block';
      badge.textContent = target.tagName.toLowerCase() + ' · ' + Math.round(rect.width) + '×' + Math.round(rect.height);
      badge.style.left = Math.max(8, Math.min(window.innerWidth - 220, rect.left)) + 'px';
      badge.style.top = Math.max(8, rect.top > 28 ? rect.top - 26 : rect.bottom + 6) + 'px';
    };

    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const el = hovered || e.target;
      if (!el || el.nodeType !== 1 || isInternal(el) || isInternal(e.target) || el === document.documentElement) {
        cleanup(true);
        return;
      }
      const rect = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      const isPassword = el.tagName === 'INPUT' && (el.type === 'password' || /pass|secret|token/i.test(el.name || ''));
      const styles = {
        display: cs.display,
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        padding: cs.padding,
        borderRadius: cs.borderRadius,
        border: cs.border,
      };
      const text = isPassword ? '[REDACTED]' : String(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 260);
      const rawHtml = isPassword ? '<input type="password" />' : String(el.outerHTML || '').replace(/\\s+/g, ' ').trim().slice(0, 440);
      cleanup(false, {
        selector: buildSelector(el),
        role: el.getAttribute('role') || el.tagName.toLowerCase(),
        accessibleName: el.getAttribute('aria-label') || el.getAttribute('title') || text.slice(0, 80),
        textPreview: text,
        outerHtmlPreview: rawHtml,
        computedStyles: styles,
        boundingBox: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      });
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(true);
      }
    };

    window.__verdorAnnotationCleanup = (cancelled) => cleanup(Boolean(cancelled));
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pagehide', onPageHide, true);
  });
})();`;

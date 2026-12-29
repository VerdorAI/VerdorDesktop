/**
 * `[Renderer]` 同进程透明子窗口 Overlay Portal（`verdor-overlay-portal`）单实例承载与样式镜像器（`bugs/0156`）。
 *
 * @remarks
 * - 在 Electron 桌面态（具备 `browser.syncOverlayPortal` 桥接）通过 `window.open('', 'verdor-overlay-portal')`
 *   拉起与主窗口同 OS 渲染进程的透明无边框子窗口，支持 `ReactDOM.createPortal` 直接挂载主树组件，零跨进程序列化；
 * - 自动镜像主窗口 `<style>` / `<link rel="stylesheet">`（将相对样式表链接解析为绝对 URL 兼容打包态 `file://`）
 *   及 `document.documentElement` 的主题类（`.dark`）、`data-theme`、`data-motion`、`data-ui-scale` 与内联 CSS 变量；
 * - 维护单活租约（`activeOwnerId`），防止多张 HoverCard 快速切换时旧卡延迟关闭误隐藏新卡的子窗口。
 */

import {
  BROWSER_PILL_PORTAL_WINDOW_NAME,
  OVERLAY_PORTAL_SHADOW_MARGIN_PX,
  OVERLAY_PORTAL_WINDOW_NAME,
  type OverlayPortalBounds,
  type OverlayPortalSyncResult,
} from '@shared/types/browser';
import { installGlobalNativeTooltipSuppressor } from '@/components/ui/custom-hover-context';
import { getNativeBrowserBridge } from '@/features/right-side/browser/browserSurface';
import { detectHostPlatform } from '@/lib/localFileActions';

// ==============================
// 导出租约句柄、纯样式同步与单实例 Portal 控制接口
// ==============================

/** 获取透明子窗口承载槽位后返回的宿主句柄。 */
export interface OverlayPortalSlotHandle {
  /** 同进程透明子窗口全局对象。 */
  readonly portalWindow: Window;
  /** 用于 `ReactDOM.createPortal` 挂载的透明定位容器节点。 */
  readonly slotElement: HTMLElement;
}

const SYNCED_ROOT_ATTRIBUTES = [
  'class',
  'style',
  'data-theme',
  'data-palette',
  'data-motion',
  'data-window-visible',
  'data-ui-scale',
] as const;

const PORTAL_BASE_STYLE_ATTR = 'data-verdor-overlay-portal-base';
const PORTAL_BASE_CSS = [
  'html, body {',
  '  margin: 0 !important;',
  '  padding: 0 !important;',
  '  width: 100%;',
  '  height: 100%;',
  '  overflow: hidden !important;',
  '  background: transparent !important;',
  '  background-color: transparent !important;',
  '}',
].join('\n');

/**
 * 将主文档 `<html>` 根节点的主题类名、内联 CSS 变量与语义 `data-*` 属性同步到目标透明子窗口文档。
 */
export function syncPortalRootAttributes(
  sourceRoot: HTMLElement,
  targetRoot: HTMLElement,
): void {
  for (const attr of SYNCED_ROOT_ATTRIBUTES) {
    const value = sourceRoot.getAttribute(attr);
    if (value === null) {
      targetRoot.removeAttribute(attr);
    } else if (targetRoot.getAttribute(attr) !== value) {
      targetRoot.setAttribute(attr, value);
    }
  }
}

/**
 * 将主文档 `<head>` 中的 `<style>` 与 `<link rel="stylesheet">` 完整克隆至透明子窗口，并建立增量 `MutationObserver` 同步。
 *
 * @remarks
 * 对 `<link rel="stylesheet">` 自动基于 `sourceDoc.baseURI` 解析为绝对 URL，避免 `about:blank` 子窗口在打包态 `file://` 下丢失样式。
 *
 * @returns 幂等的清理函数，注销所有 `MutationObserver`。
 */
export function mirrorPortalDocumentStyles(
  sourceDoc: Document,
  targetDoc: Document,
): () => void {
  const mirroredNodes = new Map<Node, HTMLElement>();

  const ensureBaseStyle = () => {
    if (targetDoc.head.querySelector(`style[${PORTAL_BASE_STYLE_ATTR}="true"]`)) {
      return;
    }
    const baseStyle = targetDoc.createElement('style');
    baseStyle.setAttribute(PORTAL_BASE_STYLE_ATTR, 'true');
    baseStyle.textContent = PORTAL_BASE_CSS;
    targetDoc.head.appendChild(baseStyle);
  };

  const cloneStyleNode = (node: Node): HTMLElement | null => {
    if (node.nodeType !== 1) return null;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'STYLE') {
      const copy = targetDoc.createElement('style');
      for (const attr of Array.from(el.attributes)) {
        copy.setAttribute(attr.name, attr.value);
      }
      copy.textContent = el.textContent ?? '';
      return copy;
    }
    if (tag === 'LINK') {
      const rel = (el.getAttribute('rel') ?? '').toLowerCase();
      if (!rel.split(/\s+/).includes('stylesheet')) return null;
      const rawHref = el.getAttribute('href') ?? '';
      if (!rawHref) return null;
      const copy = targetDoc.createElement('link');
      copy.rel = 'stylesheet';
      const resolvedHref = resolveStylesheetHref(el as HTMLLinkElement, rawHref, sourceDoc.baseURI);
      copy.href = resolvedHref;
      const media = el.getAttribute('media');
      if (media) copy.media = media;
      return copy;
    }
    return null;
  };

  const syncAllHeadNodes = () => {
    const currentHeadChildren = Array.from(sourceDoc.head.childNodes);
    const alive = new Set<Node>(currentHeadChildren);

    for (const [srcNode, dstNode] of [...mirroredNodes.entries()]) {
      if (!alive.has(srcNode)) {
        dstNode.remove();
        mirroredNodes.delete(srcNode);
      }
    }

    const baseStyle = targetDoc.head.querySelector(`style[${PORTAL_BASE_STYLE_ATTR}="true"]`);
    for (const srcNode of currentHeadChildren) {
      const existing = mirroredNodes.get(srcNode);
      if (existing) {
        if (existing.tagName.toUpperCase() === 'STYLE') {
          const nextText = srcNode.textContent ?? '';
          if (existing.textContent !== nextText) {
            existing.textContent = nextText;
          }
        } else if (existing.tagName.toUpperCase() === 'LINK') {
          const el = srcNode as HTMLLinkElement;
          const rawHref = el.getAttribute('href') ?? '';
          if (rawHref) {
            const nextHref = resolveStylesheetHref(el, rawHref, sourceDoc.baseURI);
            if (existing.getAttribute('href') !== nextHref) {
              existing.setAttribute('href', nextHref);
            }
          }
        }
        continue;
      }

      const cloned = cloneStyleNode(srcNode);
      if (!cloned) continue;
      mirroredNodes.set(srcNode, cloned);
      if (baseStyle && baseStyle.parentNode === targetDoc.head) {
        targetDoc.head.insertBefore(cloned, baseStyle);
      } else {
        targetDoc.head.appendChild(cloned);
      }
    }

    ensureBaseStyle();
  };

  ensureBaseStyle();
  syncAllHeadNodes();
  syncPortalRootAttributes(sourceDoc.documentElement, targetDoc.documentElement);

  const MutationObserverCtor =
    typeof MutationObserver === 'function' ? MutationObserver : undefined;
  if (!MutationObserverCtor) {
    return () => {
      mirroredNodes.clear();
    };
  }

  const headObserver = new MutationObserverCtor(() => {
    syncAllHeadNodes();
  });
  headObserver.observe(sourceDoc.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href', 'media', 'rel'],
  });

  const rootObserver = new MutationObserverCtor(() => {
    syncPortalRootAttributes(sourceDoc.documentElement, targetDoc.documentElement);
  });
  rootObserver.observe(sourceDoc.documentElement, {
    attributes: true,
    attributeFilter: [...SYNCED_ROOT_ATTRIBUTES],
  });

  return () => {
    headObserver.disconnect();
    rootObserver.disconnect();
    mirroredNodes.clear();
  };
}

// ==============================
// 导出单实例同进程透明子窗口管理器
// ==============================

interface PortalRuntimeState {
  portalWindow: Window;
  slotElement: HTMLElement;
  cleanupStyles: () => void;
  cleanupBeforeUnload: () => void;
  activeOwnerId: string | null;
  lastBoundsKey: string | null;
  syncSeq: number;
}

let runtimeState: PortalRuntimeState | null = null;
let browserPillRuntimeState: PortalRuntimeState | null = null;
const overlayPortalOwnerListeners = new Set<(ownerId: string | null) => void>();

function notifyOverlayPortalOwnerChange(ownerId: string | null): void {
  for (const listener of overlayPortalOwnerListeners) {
    listener(ownerId);
  }
}

/** 读取当前占用主透明子窗口（`verdor-overlay-portal`）的浮层持有者 ID（无占用返回 `null`）。 */
export function getOverlayPortalActiveOwnerId(): string | null {
  return runtimeState && !runtimeState.portalWindow.closed ? runtimeState.activeOwnerId : null;
}

/**
 * 订阅主透明子窗口（`verdor-overlay-portal`）的单活租约变更，返回幂等注销函数。
 *
 * @remarks
 * 供低优先级常驻浮层（如 {@link ToastViewport}）感知 `HoverCard` 临时接管与释放事件：
 * 被接管时立即退回主窗口 DOM 防同槽叠压，释放后无缝重申提层防子窗隐藏失联。
 */
export function subscribeOverlayPortalOwner(
  listener: (ownerId: string | null) => void,
): () => void {
  overlayPortalOwnerListeners.add(listener);
  return () => {
    overlayPortalOwnerListeners.delete(listener);
  };
}

/** 检测当前运行时是否具备 Electron 同进程透明子窗口 Portal 能力。 */
export function isElectronOverlayPortalAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (typeof window.open !== 'function') {
    return false;
  }
  const bridge = getNativeBrowserBridge();
  return Boolean(bridge?.syncOverlayPortal && bridge?.hideOverlayPortal);
}

/**
 * 静默预热同进程透明子窗口（不显示），在首个原生浏览器视口激活时调用以实现后续 0ms 零延迟提升。
 */
export function warmElectronOverlayPortal(): boolean {
  return ensurePortalRuntime() !== null;
}

/**
 * 为指定浮层实例申请单活透明子窗口挂载槽（若已有旧实例占用则自动平滑接管）。
 */
export function acquireOverlayPortalHost(ownerId: string): OverlayPortalSlotHandle | null {
  const state = ensurePortalRuntime();
  if (!state) return null;
  const changed = state.activeOwnerId !== ownerId;
  state.activeOwnerId = ownerId;
  state.lastBoundsKey = null;
  if (changed) {
    notifyOverlayPortalOwnerChange(ownerId);
  }
  return {
    portalWindow: state.portalWindow,
    slotElement: state.slotElement,
  };
}

/**
 * 同步透明子窗口相对主窗口客户区的矩形边界并以非激活态展示，同时校准内容偏移防屏幕边缘裁切。
 */
export async function syncOverlayPortalBounds(
  ownerId: string,
  bounds: OverlayPortalBounds,
): Promise<OverlayPortalSyncResult | null> {
  const state = runtimeState;
  if (!state || state.activeOwnerId !== ownerId || state.portalWindow.closed) {
    return null;
  }
  const bridge = getNativeBrowserBridge();
  if (!bridge?.syncOverlayPortal) {
    return null;
  }

  const paddingPx = bounds.paddingPx ?? OVERLAY_PORTAL_SHADOW_MARGIN_PX;
  const normalized: OverlayPortalBounds = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(1, Math.round(bounds.width)),
    height: Math.max(1, Math.round(bounds.height)),
    paddingPx,
  };
  const boundsKey = `${normalized.x},${normalized.y},${normalized.width},${normalized.height},${paddingPx}`;
  if (state.lastBoundsKey === boundsKey) {
    return null;
  }
  state.lastBoundsKey = boundsKey;
  const seq = ++state.syncSeq;

  // 先预定位至默认 padding 偏移，避免 IPC 往返前首帧偏移跳动
  applySlotOffset(state.slotElement, paddingPx, paddingPx);

  try {
    const result = await bridge.syncOverlayPortal(normalized);
    if (
      runtimeState === state &&
      state.activeOwnerId === ownerId &&
      state.syncSeq === seq &&
      !state.portalWindow.closed
    ) {
      applySlotOffset(state.slotElement, result.offsetX, result.offsetY);
    }
    return result;
  } catch {
    if (runtimeState === state && state.activeOwnerId === ownerId) {
      state.lastBoundsKey = null;
    }
    return null;
  }
}

/**
 * 释放指定浮层实例对透明子窗口的占用；仅当其仍为当前活跃持有者时才隐藏透明子窗口。
 */
export function releaseOverlayPortalHost(ownerId: string): void {
  const state = runtimeState;
  if (!state || state.activeOwnerId !== ownerId) {
    return;
  }
  state.activeOwnerId = null;
  state.lastBoundsKey = null;
  state.syncSeq += 1;
  notifyOverlayPortalOwnerChange(null);
  const bridge = getNativeBrowserBridge();
  if (bridge?.hideOverlayPortal) {
    void bridge.hideOverlayPortal().catch(() => {});
  }
}

/**
 * 清理单实例透明子窗口缓存与监听器（仅限单元测试隔离）。
 *
 * @internal
 */
export function disposeElectronOverlayPortalForTests(): void {
  teardownPortalRuntime(true);
  teardownBrowserPillPortalRuntime(true);
}

// ==============================
// 导出内嵌浏览器悬浮控制条专用透明子窗口 Portal 控制接口
// ==============================

/** 检测当前运行时是否具备内嵌浏览器悬浮控制条专用透明子窗口 Portal 能力（Linux 统一降级防 Wayland/X11 游离窗口，见 `bugs/0170`）。 */
export function isElectronBrowserPillPortalAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (typeof window.open !== 'function') {
    return false;
  }
  if (detectHostPlatform() === 'linux') {
    return false;
  }
  const bridge = getNativeBrowserBridge();
  return Boolean(bridge?.syncBrowserPillPortal && bridge?.hideBrowserPillPortal);
}

/** 为内嵌浏览器悬浮控制条申请独立透明子窗口挂载槽（与 HoverCard Portal 彻底隔离互不抢占）。 */
export function acquireBrowserPillPortalHost(ownerId: string): OverlayPortalSlotHandle | null {
  const state = ensureBrowserPillPortalRuntime();
  if (!state) return null;
  state.activeOwnerId = ownerId;
  state.lastBoundsKey = null;
  return {
    portalWindow: state.portalWindow,
    slotElement: state.slotElement,
  };
}

/** 同步内嵌浏览器悬浮控制条专用透明子窗口相对主窗口客户区的矩形边界并以非激活态展示。 */
export async function syncBrowserPillPortalBounds(
  ownerId: string,
  bounds: OverlayPortalBounds,
): Promise<OverlayPortalSyncResult | null> {
  const state = browserPillRuntimeState;
  if (!state || state.activeOwnerId !== ownerId || state.portalWindow.closed) {
    return null;
  }
  const bridge = getNativeBrowserBridge();
  if (!bridge?.syncBrowserPillPortal) {
    return null;
  }

  const paddingPx = bounds.paddingPx ?? OVERLAY_PORTAL_SHADOW_MARGIN_PX;
  const normalized: OverlayPortalBounds = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(1, Math.round(bounds.width)),
    height: Math.max(1, Math.round(bounds.height)),
    paddingPx,
  };
  const boundsKey = `${normalized.x},${normalized.y},${normalized.width},${normalized.height},${paddingPx}`;
  if (state.lastBoundsKey === boundsKey) {
    return null;
  }
  state.lastBoundsKey = boundsKey;
  const seq = ++state.syncSeq;

  applySlotOffset(state.slotElement, paddingPx, paddingPx);

  try {
    const result = await bridge.syncBrowserPillPortal(normalized);
    if (
      browserPillRuntimeState === state &&
      state.activeOwnerId === ownerId &&
      state.syncSeq === seq &&
      !state.portalWindow.closed
    ) {
      applySlotOffset(state.slotElement, result.offsetX, result.offsetY);
    }
    return result;
  } catch {
    if (browserPillRuntimeState === state && state.activeOwnerId === ownerId) {
      state.lastBoundsKey = null;
    }
    return null;
  }
}

/** 释放内嵌浏览器悬浮控制条透明子窗口占用并在仍为当前持有者时隐藏子窗口。 */
export function releaseBrowserPillPortalHost(ownerId: string): void {
  const state = browserPillRuntimeState;
  if (!state || state.activeOwnerId !== ownerId) {
    return;
  }
  state.activeOwnerId = null;
  state.lastBoundsKey = null;
  state.syncSeq += 1;
  const bridge = getNativeBrowserBridge();
  if (bridge?.hideBrowserPillPortal) {
    void bridge.hideBrowserPillPortal().catch(() => {});
  }
}

// ==============================
// 私有子窗口创建、槽位定位与销毁辅助
// ==============================

function ensurePortalRuntime(): PortalRuntimeState | null {
  if (!isElectronOverlayPortalAvailable()) {
    return null;
  }
  if (runtimeState) {
    if (!runtimeState.portalWindow.closed) {
      return runtimeState;
    }
    teardownPortalRuntime(false);
  }

  let portalWindow: Window | null = null;
  try {
    portalWindow = window.open('', OVERLAY_PORTAL_WINDOW_NAME);
  } catch {
    return null;
  }
  if (!portalWindow || portalWindow.closed || !portalWindow.document) {
    return null;
  }

  const portalDoc = portalWindow.document;
  portalDoc.title = '';
  if (!portalDoc.body) {
    const body = portalDoc.createElement('body');
    portalDoc.documentElement.appendChild(body);
  }

  const cleanupStyles = mirrorPortalDocumentStyles(document, portalDoc);
  const cleanupTooltipSuppressor = installGlobalNativeTooltipSuppressor(portalDoc);

  let slotElement = portalDoc.getElementById('verdor-overlay-portal-root');
  if (!slotElement) {
    slotElement = portalDoc.createElement('div');
    slotElement.id = 'verdor-overlay-portal-root';
    slotElement.setAttribute('data-overlay-portal-host', 'true');
    slotElement.style.position = 'fixed';
    slotElement.style.left = `${OVERLAY_PORTAL_SHADOW_MARGIN_PX}px`;
    slotElement.style.top = `${OVERLAY_PORTAL_SHADOW_MARGIN_PX}px`;
    slotElement.style.margin = '0';
    slotElement.style.padding = '0';
    slotElement.style.background = 'transparent';
    portalDoc.body.appendChild(slotElement);
  }

  const handleBeforeUnload = () => {
    teardownPortalRuntime(true);
  };
  window.addEventListener('beforeunload', handleBeforeUnload);

  runtimeState = {
    portalWindow,
    slotElement,
    cleanupStyles: () => {
      cleanupTooltipSuppressor();
      cleanupStyles();
    },
    cleanupBeforeUnload: () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      }
    },
    activeOwnerId: null,
    lastBoundsKey: null,
    syncSeq: 0,
  };
  return runtimeState;
}

function teardownPortalRuntime(closeWindow: boolean): void {
  const state = runtimeState;
  runtimeState = null;
  if (!state) return;
  const hadOwner = state.activeOwnerId !== null;
  state.activeOwnerId = null;
  state.cleanupStyles();
  state.cleanupBeforeUnload();
  if (closeWindow && !state.portalWindow.closed) {
    try {
      state.portalWindow.close();
    } catch {
      // 忽略关闭竞争异常
    }
  }
  if (hadOwner) {
    notifyOverlayPortalOwnerChange(null);
  }
}

function ensureBrowserPillPortalRuntime(): PortalRuntimeState | null {
  if (!isElectronBrowserPillPortalAvailable()) {
    return null;
  }
  if (browserPillRuntimeState) {
    if (!browserPillRuntimeState.portalWindow.closed) {
      return browserPillRuntimeState;
    }
    teardownBrowserPillPortalRuntime(false);
  }

  let portalWindow: Window | null = null;
  try {
    portalWindow = window.open('', BROWSER_PILL_PORTAL_WINDOW_NAME);
  } catch {
    return null;
  }
  if (!portalWindow || portalWindow.closed || !portalWindow.document) {
    return null;
  }

  const portalDoc = portalWindow.document;
  portalDoc.title = '';
  if (!portalDoc.body) {
    const body = portalDoc.createElement('body');
    portalDoc.documentElement.appendChild(body);
  }

  const cleanupStyles = mirrorPortalDocumentStyles(document, portalDoc);
  const cleanupTooltipSuppressor = installGlobalNativeTooltipSuppressor(portalDoc);

  let slotElement = portalDoc.getElementById('verdor-browser-pill-portal-root');
  if (!slotElement) {
    slotElement = portalDoc.createElement('div');
    slotElement.id = 'verdor-browser-pill-portal-root';
    slotElement.setAttribute('data-browser-pill-portal-host', 'true');
    slotElement.style.position = 'fixed';
    slotElement.style.left = `${OVERLAY_PORTAL_SHADOW_MARGIN_PX}px`;
    slotElement.style.top = `${OVERLAY_PORTAL_SHADOW_MARGIN_PX}px`;
    slotElement.style.margin = '0';
    slotElement.style.padding = '0';
    slotElement.style.background = 'transparent';
    portalDoc.body.appendChild(slotElement);
  }

  const handleBeforeUnload = () => {
    teardownBrowserPillPortalRuntime(true);
  };
  window.addEventListener('beforeunload', handleBeforeUnload);

  browserPillRuntimeState = {
    portalWindow,
    slotElement,
    cleanupStyles: () => {
      cleanupTooltipSuppressor();
      cleanupStyles();
    },
    cleanupBeforeUnload: () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      }
    },
    activeOwnerId: null,
    lastBoundsKey: null,
    syncSeq: 0,
  };
  return browserPillRuntimeState;
}

function teardownBrowserPillPortalRuntime(closeWindow: boolean): void {
  const state = browserPillRuntimeState;
  browserPillRuntimeState = null;
  if (!state) return;
  state.cleanupStyles();
  state.cleanupBeforeUnload();
  if (closeWindow && !state.portalWindow.closed) {
    try {
      state.portalWindow.close();
    } catch {
      // 忽略关闭竞争异常
    }
  }
}

function applySlotOffset(slotElement: HTMLElement, offsetX: number, offsetY: number): void {
  const nextLeft = `${Math.max(0, Math.round(offsetX))}px`;
  const nextTop = `${Math.max(0, Math.round(offsetY))}px`;
  if (slotElement.style.left !== nextLeft) {
    slotElement.style.left = nextLeft;
  }
  if (slotElement.style.top !== nextTop) {
    slotElement.style.top = nextTop;
  }
}

function resolveStylesheetHref(
  linkEl: HTMLLinkElement,
  rawHref: string,
  baseURI: string,
): string {
  if (linkEl.href && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(linkEl.href)) {
    return linkEl.href;
  }
  try {
    return new URL(rawHref, baseURI).href;
  } catch {
    return rawHref;
  }
}

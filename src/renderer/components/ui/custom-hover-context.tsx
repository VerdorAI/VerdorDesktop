/**
 * `[Renderer]` 整套应用文档级原生 Hover Tooltip 屏蔽守护（单一全局真源）。
 */

// ==============================
// 全局原生 Hover Tooltip 屏蔽守护（文档级）
// ==============================

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const MAX_SHADOW_POINT_DEPTH = 16;

interface SavedTitleEntry {
  title: string;
  addedAriaDescription: boolean;
}

interface SavedSvgTitleEntry {
  text: string;
  svg: Element;
  addedAriaLabel: boolean;
}

interface ActiveGlobalSuppressor {
  count: number;
  dispose: () => void;
}

const activeGlobalSuppressors = new WeakMap<Document, ActiveGlobalSuppressor>();

function isElementNode(node: unknown): node is Element {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as { nodeType?: number }).nodeType === 1
  );
}

function isShadowRootNode(node: unknown): node is ShadowRoot {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as { nodeType?: number }).nodeType === 11 &&
    'host' in node
  );
}

function isIframeElement(el: Element): boolean {
  return typeof el.tagName === 'string' && el.tagName.toUpperCase() === 'IFRAME';
}

function isDisabledControl(el: Element): boolean {
  if (typeof el.matches !== 'function') return false;
  try {
    return el.matches(':disabled');
  } catch {
    return false;
  }
}

function isFieldsetElement(el: Element): boolean {
  return typeof el.tagName === 'string' && el.tagName.toUpperCase() === 'FIELDSET';
}

function isSvgElement(el: Element): boolean {
  return el.namespaceURI === SVG_NAMESPACE;
}

function isConnectedNode(el: Element): boolean {
  return el.isConnected !== false;
}

function collectAncestorChainFromElement(start: Element | null): Element[] {
  const chain: Element[] = [];
  let current: Node | null = start;
  while (current) {
    if (isElementNode(current)) {
      chain.push(current);
      if (current.parentElement) {
        current = current.parentElement;
        continue;
      }
      current = current.parentNode;
      continue;
    }
    if (isShadowRootNode(current)) {
      current = current.host;
      continue;
    }
    break;
  }
  return chain;
}

/**
 * `[Renderer]` 在指定 `Document` 上安装全局原生 Hover Tooltip 屏蔽守护，返回引用计数的幂等卸载函数。
 *
 * @remarks
 * 统一承接原 `BUG 0121` / `BUG 0061` 的原生提示屏蔽需求并升级为整套应用全局单一真源，
 * 同时覆盖主窗口与 `verdor-overlay-portal` 透明子窗口，业务组件与悬浮层不再需要各自维护局部守卫：
 * - **指针路径捕获抑制**：在 `pointerover`、`mouseover` 与 `pointermove` 捕获阶段沿
 *   `event.composedPath()`（自动穿透 `@pierre/diffs` 等 Shadow DOM）将当前悬停祖先链上的原生
 *   `title` 暂存至 `WeakMap` 并移除，在无 `aria-label` / `aria-description` 时补齐 `aria-description`
 *   保留无障碍语义；离开该元素时无损还原（未悬停的正常元素保留原始 `title`，兼容现有 E2E 选择器）；
 * - **静止鼠标滚动与动态变更守卫**：监听被动 `scroll`（`rAF` 合帧按 `elementFromPoint` 穿透
 *   Shadow DOM 校验）及 `MutationObserver`（含动态发现的 ShadowRoot），阻断悬停期间由 React、
 *   CodeMirror、xterm 或自定义悬浮守卫恢复/写入的 `title`；
 * - **禁用表单控件兜底**：针对 Chromium 仍会对 `:disabled` 元素弹出原生 Tooltip 且不派发
 *   指针事件的特性，提前屏蔽禁用控件（含 `<fieldset disabled>` 子树）的 `title`，并在启用后还原；
 * - **SVG `<title>` 节点抑制**：对 `pele` 等图形库注入的 SVG 直系 `<title>` 子节点在悬停期间
 *   暂存并清空文本（绝不摘除 DOM 节点，避免破坏 React 协调），离开后无损还原；
 * - **可访问性豁免**：跳过 `<iframe>` 的 `title` 属性以保留 WCAG 可访问名称。
 *
 * 同一 `Document` 多次调用会按引用计数复用单一监听器实例（兼容 React 19 `StrictMode` 双次挂载），
 * 仅当最后一个调用方卸载时完整恢复原状并释放全部监听。
 *
 * @param targetDocument - 目标宿主文档，默认取全局 `document`
 * @returns 幂等的清理卸载函数（调用多次不会重复递减计数）
 */
export function installGlobalNativeTooltipSuppressor(targetDocument?: Document): () => void {
  const doc = targetDocument ?? (typeof document !== 'undefined' ? document : undefined);
  if (
    !doc ||
    !doc.documentElement ||
    typeof doc.addEventListener !== 'function' ||
    typeof doc.removeEventListener !== 'function'
  ) {
    return () => {};
  }

  const existing = activeGlobalSuppressors.get(doc);
  if (existing) {
    existing.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      existing.count -= 1;
      if (existing.count <= 0) {
        activeGlobalSuppressors.delete(doc);
        existing.dispose();
      }
    };
  }

  const win = doc.defaultView ?? null;
  const savedTitles = new WeakMap<Element, SavedTitleEntry>();
  const savedSvgTitleTexts = new WeakMap<Element, SavedSvgTitleEntry>();
  const hoveredElements = new Set<Element>();
  const disabledSuppressed = new Set<Element>();
  const suppressedSvgTitlesByHost = new WeakMap<Element, Set<Element>>();
  const observedShadowRoots = new WeakSet<ShadowRoot>();

  let lastPointerTarget: EventTarget | null = null;
  let lastClientX: number | null = null;
  let lastClientY: number | null = null;
  let pointerInside = false;
  let scrollRafId: number | null = null;
  let disposed = false;

  const requestRaf = (cb: FrameRequestCallback): number | null => {
    if (win && typeof win.requestAnimationFrame === 'function') {
      return win.requestAnimationFrame(cb);
    }
    if (typeof requestAnimationFrame === 'function') {
      return requestAnimationFrame(cb);
    }
    return null;
  };

  const cancelRaf = (id: number): void => {
    if (win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(id);
    } else if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(id);
    }
  };

  const suppressElementTitle = (el: Element): void => {
    if (
      isIframeElement(el) ||
      typeof el.hasAttribute !== 'function' ||
      !el.hasAttribute('title')
    ) {
      return;
    }
    const rawTitle = el.getAttribute('title');
    if (rawTitle === null) {
      return;
    }

    const previous = savedTitles.get(el);
    if (previous) {
      // 悬停期间若 React 或第三方库更新了 title，同步刷新暂存值与自动补齐的无障碍描述。
      previous.title = rawTitle;
      if (previous.addedAriaDescription) {
        if (el.hasAttribute('aria-label')) {
          el.removeAttribute('aria-description');
          previous.addedAriaDescription = false;
        } else if (rawTitle) {
          el.setAttribute('aria-description', rawTitle);
        } else {
          el.removeAttribute('aria-description');
          previous.addedAriaDescription = false;
        }
      }
      el.removeAttribute('title');
      return;
    }

    let addedAriaDescription = false;
    if (rawTitle && !el.hasAttribute('aria-label') && !el.hasAttribute('aria-description')) {
      el.setAttribute('aria-description', rawTitle);
      addedAriaDescription = true;
    }
    savedTitles.set(el, { title: rawTitle, addedAriaDescription });
    el.removeAttribute('title');
  };

  const restoreElementTitle = (el: Element): void => {
    const saved = savedTitles.get(el);
    if (!saved) return;
    savedTitles.delete(el);
    if (!isConnectedNode(el)) return;
    if (!el.hasAttribute('title')) {
      el.setAttribute('title', saved.title);
    }
    if (saved.addedAriaDescription) {
      el.removeAttribute('aria-description');
    }
  };

  const suppressDirectSvgTitles = (el: Element): void => {
    if (!isSvgElement(el) || !el.children) return;
    let tracked = suppressedSvgTitlesByHost.get(el);
    const len = el.children.length;
    for (let i = 0; i < len; i += 1) {
      const child = el.children[i];
      if (!child || child.localName !== 'title' || child.namespaceURI !== SVG_NAMESPACE) {
        continue;
      }
      const rawText = child.textContent ?? '';
      const existingSaved = savedSvgTitleTexts.get(child);
      if (existingSaved) {
        if (rawText) {
          existingSaved.text = rawText;
          if (existingSaved.addedAriaLabel && isConnectedNode(el) && !el.hasAttribute('aria-labelledby')) {
            el.setAttribute('aria-label', rawText);
          }
          child.textContent = '';
        }
        continue;
      }
      if (!rawText) continue;
      let addedAriaLabel = false;
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) {
        el.setAttribute('aria-label', rawText);
        addedAriaLabel = true;
      }
      savedSvgTitleTexts.set(child, { text: rawText, svg: el, addedAriaLabel });
      child.textContent = '';
      if (!tracked) {
        tracked = new Set<Element>();
        suppressedSvgTitlesByHost.set(el, tracked);
      }
      tracked.add(child);
    }
  };

  const restoreDirectSvgTitles = (el: Element): void => {
    const tracked = suppressedSvgTitlesByHost.get(el);
    if (!tracked) return;
    suppressedSvgTitlesByHost.delete(el);
    for (const child of tracked) {
      const saved = savedSvgTitleTexts.get(child);
      if (!saved) continue;
      savedSvgTitleTexts.delete(child);
      if (isConnectedNode(child) && (child.textContent ?? '') === '') {
        child.textContent = saved.text;
      }
      if (saved.addedAriaLabel && isConnectedNode(saved.svg)) {
        saved.svg.removeAttribute('aria-label');
      }
    }
  };

  const suppressIfDisabled = (el: Element): void => {
    if (
      isIframeElement(el) ||
      typeof el.hasAttribute !== 'function' ||
      !el.hasAttribute('title') ||
      !isDisabledControl(el)
    ) {
      return;
    }
    suppressElementTitle(el);
    disabledSuppressed.add(el);
  };

  const suppressDisabledInSubtree = (root: Element): void => {
    suppressIfDisabled(root);
    if (typeof root.querySelectorAll !== 'function') return;
    const titled = root.querySelectorAll('[title]');
    for (let i = 0; i < titled.length; i += 1) {
      const node = titled[i];
      if (node) suppressIfDisabled(node);
    }
  };

  const pruneDisconnectedEntries = (): void => {
    for (const el of hoveredElements) {
      if (!isConnectedNode(el)) {
        hoveredElements.delete(el);
        savedTitles.delete(el);
        suppressedSvgTitlesByHost.delete(el);
      }
    }
    for (const el of disabledSuppressed) {
      if (!isConnectedNode(el)) {
        disabledSuppressed.delete(el);
        savedTitles.delete(el);
      }
    }
  };

  const ObserverCtor = win?.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  const observerOptions: MutationObserverInit = {
    attributes: true,
    attributeFilter: ['title', 'disabled'],
    childList: true,
    subtree: true,
  };

  const observer = ObserverCtor
    ? new ObserverCtor((mutations) => {
        if (disposed) return;
        let sawRemoval = false;
        for (let i = 0; i < mutations.length; i += 1) {
          const mutation = mutations[i];
          if (!mutation) continue;
          if (mutation.type === 'attributes') {
            const target = mutation.target;
            if (!isElementNode(target)) continue;
            if (mutation.attributeName === 'title') {
              if (hoveredElements.has(target)) {
                suppressElementTitle(target);
              } else if (isDisabledControl(target)) {
                suppressIfDisabled(target);
              }
            } else if (mutation.attributeName === 'disabled') {
              if (isFieldsetElement(target)) {
                if (target.hasAttribute('disabled')) {
                  suppressDisabledInSubtree(target);
                } else {
                  for (const tracked of disabledSuppressed) {
                    if (
                      tracked === target ||
                      (typeof target.contains === 'function' && target.contains(tracked))
                    ) {
                      if (!isDisabledControl(tracked)) {
                        disabledSuppressed.delete(tracked);
                        if (!hoveredElements.has(tracked)) {
                          restoreElementTitle(tracked);
                        }
                      }
                    }
                  }
                }
              } else if (isDisabledControl(target)) {
                suppressIfDisabled(target);
              } else if (disabledSuppressed.has(target)) {
                disabledSuppressed.delete(target);
                if (!hoveredElements.has(target)) {
                  restoreElementTitle(target);
                }
              }
            }
          } else if (mutation.type === 'childList') {
            if (mutation.removedNodes && mutation.removedNodes.length > 0) {
              sawRemoval = true;
            }
            const added = mutation.addedNodes;
            if (added) {
              for (let j = 0; j < added.length; j += 1) {
                const node = added[j];
                if (isElementNode(node)) {
                  suppressDisabledInSubtree(node);
                  if (hoveredElements.has(node) || (node.parentElement && hoveredElements.has(node.parentElement))) {
                    if (node.parentElement && isSvgElement(node.parentElement)) {
                      suppressDirectSvgTitles(node.parentElement);
                    }
                    suppressDirectSvgTitles(node);
                  }
                }
              }
            }
          }
        }
        if (sawRemoval) {
          pruneDisconnectedEntries();
        }
      })
    : null;

  const observeShadowRoot = (shadowRoot: ShadowRoot): void => {
    if (!observer || observedShadowRoots.has(shadowRoot)) return;
    observedShadowRoots.add(shadowRoot);
    observer.observe(shadowRoot, observerOptions);
    if (typeof shadowRoot.querySelectorAll === 'function') {
      const titled = shadowRoot.querySelectorAll('[title]');
      for (let i = 0; i < titled.length; i += 1) {
        const node = titled[i];
        if (node) suppressIfDisabled(node);
      }
    }
  };

  const applyActiveChain = (elements: Element[]): void => {
    const nextHovered = new Set<Element>(elements);
    for (const prev of hoveredElements) {
      if (!nextHovered.has(prev)) {
        hoveredElements.delete(prev);
        if (!disabledSuppressed.has(prev)) {
          restoreElementTitle(prev);
        }
        restoreDirectSvgTitles(prev);
      }
    }
    for (let i = 0; i < elements.length; i += 1) {
      const el = elements[i];
      if (!el) continue;
      hoveredElements.add(el);
      suppressElementTitle(el);
      suppressDirectSvgTitles(el);
    }
  };

  const clearHoveredChain = (): void => {
    for (const prev of hoveredElements) {
      if (!disabledSuppressed.has(prev)) {
        restoreElementTitle(prev);
      }
      restoreDirectSvgTitles(prev);
    }
    hoveredElements.clear();
  };

  const syncFromEvent = (event: Event): void => {
    const mouseEvent = event as PointerEvent | MouseEvent;
    if (typeof mouseEvent.clientX === 'number' && typeof mouseEvent.clientY === 'number') {
      lastClientX = mouseEvent.clientX;
      lastClientY = mouseEvent.clientY;
    }
    pointerInside = true;

    const rawTarget = event.target;
    if (event.type === 'pointermove' && rawTarget === lastPointerTarget) {
      return;
    }
    lastPointerTarget = rawTarget;

    const pathNodes = typeof event.composedPath === 'function' ? event.composedPath() : null;
    const elements: Element[] = [];
    if (pathNodes && pathNodes.length > 0) {
      for (let i = 0; i < pathNodes.length; i += 1) {
        const node = pathNodes[i];
        if (isShadowRootNode(node)) {
          observeShadowRoot(node);
        } else if (isElementNode(node)) {
          elements.push(node);
        }
      }
    } else if (isElementNode(rawTarget)) {
      elements.push(...collectAncestorChainFromElement(rawTarget));
    }
    applyActiveChain(elements);
  };

  const handlePointerOut = (event: Event): void => {
    const mouseEvent = event as PointerEvent | MouseEvent;
    if (mouseEvent.relatedTarget === null) {
      pointerInside = false;
      lastPointerTarget = null;
      clearHoveredChain();
    }
  };

  const resolveDeepestElementAtPoint = (x: number, y: number): Element | null => {
    if (typeof doc.elementFromPoint !== 'function') return null;
    let current = doc.elementFromPoint(x, y);
    let depth = 0;
    while (current && depth < MAX_SHADOW_POINT_DEPTH) {
      const shadowRoot = (current as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot ?? null;
      if (!shadowRoot || typeof shadowRoot.elementFromPoint !== 'function') {
        break;
      }
      observeShadowRoot(shadowRoot);
      const inner = shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === current) {
        break;
      }
      current = inner;
      depth += 1;
    }
    return current;
  };

  const handleScroll = (): void => {
    if (!pointerInside || lastClientX === null || lastClientY === null || scrollRafId !== null) {
      return;
    }
    scrollRafId = requestRaf(() => {
      scrollRafId = null;
      if (disposed || !pointerInside || lastClientX === null || lastClientY === null) {
        return;
      }
      const underPointer = resolveDeepestElementAtPoint(lastClientX, lastClientY);
      lastPointerTarget = underPointer;
      applyActiveChain(collectAncestorChainFromElement(underPointer));
    });
  };

  // 初始化扫描禁用控件并启动文档级观察者。
  suppressDisabledInSubtree(doc.documentElement);
  observer?.observe(doc.documentElement, observerOptions);

  doc.addEventListener('pointerover', syncFromEvent, true);
  doc.addEventListener('mouseover', syncFromEvent, true);
  doc.addEventListener('pointermove', syncFromEvent, true);
  doc.addEventListener('pointerout', handlePointerOut, true);
  doc.addEventListener('scroll', handleScroll, { capture: true, passive: true });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (scrollRafId !== null) {
      cancelRaf(scrollRafId);
      scrollRafId = null;
    }
    observer?.disconnect();
    doc.removeEventListener('pointerover', syncFromEvent, true);
    doc.removeEventListener('mouseover', syncFromEvent, true);
    doc.removeEventListener('pointermove', syncFromEvent, true);
    doc.removeEventListener('pointerout', handlePointerOut, true);
    doc.removeEventListener('scroll', handleScroll, true);

    clearHoveredChain();
    for (const el of disabledSuppressed) {
      restoreElementTitle(el);
    }
    disabledSuppressed.clear();
  };

  const entry: ActiveGlobalSuppressor = { count: 1, dispose };
  activeGlobalSuppressors.set(doc, entry);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.count -= 1;
    if (entry.count <= 0) {
      activeGlobalSuppressors.delete(doc);
      entry.dispose();
    }
  };
}

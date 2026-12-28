/**
 * `[Renderer]` 渲染预览与统一 Diff 视图零破坏 DOM 查找与高亮适配器（BUG 0139）。
 *
 * @remarks
 * - **渲染视图**：按块级语义边界拼接真实可见文本，跳过 `aria-hidden`、隐藏元素、批注按钮、工具栏及隐藏标记，
 *   支持跨 `<strong>`/`<code>`/`<a>` 的连续正文匹配，绝不把隐藏 Markdown 标记或 UI 控件当成可见命中；
 * - **Diff 视图**：优先穿透 `@pierre/diffs`（`diffs-container`）Shadow DOM 扫描 `[data-content] [data-line]`
 *   代码行，并在降级表格视图下扫描 `[data-slot="diff-line-content"]`（覆盖左侧删除行、右侧新增行与上下文行，
 *   天然排除行号列、分隔条与批注插槽），定位时滚至正确行与侧，不串到其他文件；
 * - 使用原生 CSS Custom Highlight API（`CSS.highlights`）零 DOM 破坏高亮，并区分普通命中与当前命中。
 */

import { findMatchesInText, type FindOptions } from './findEngine';

// ==============================
// 导出 DOM 命中句柄与高亮控制接口
// ==============================

/** 单条 DOM 可见文本命中记录。 */
export interface DomFindMatch {
  readonly range: Range;
  /** 用于滚动定位与视觉焦点锚定的宿主元素（Diff 下精确指向命中行或命中侧单元格）。 */
  readonly anchorEl: HTMLElement | null;
}

/** 一次 DOM 扫描结果。 */
export interface DomFindScanResult {
  readonly matches: readonly DomFindMatch[];
  readonly error: string | null;
}

/** CSS Custom Highlight API 注册的全部普通命中高亮名称（对应 `::highlight(verdor-find-match)`）。 */
export const FIND_HIGHLIGHT_ALL_NAME = 'verdor-find-match';
/** CSS Custom Highlight API 注册的当前聚焦命中高亮名称（对应 `::highlight(verdor-find-current)`）。 */
export const FIND_HIGHLIGHT_CURRENT_NAME = 'verdor-find-current';

interface TextSegment {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
}

const SKIP_ELEMENT_SELECTOR = [
  '[data-slot="floating-find-bar"]',
  '[data-slot="markdown-block-toolbar"]',
  '[data-slot="markdown-block-comment-pill"]',
  '[data-slot="markdown-block-add-comment"]',
  '[data-slot="markdown-block-comments-popover"]',
  '[data-slot="markdown-review-floating-anchor"]',
  '[data-slot="markdown-table-mode-toggle"]',
  '[data-slot="paragraph-review-gutter"]',
  '[data-column-number]',
  '[data-line-number]',
  '[data-separator]',
  '[aria-hidden="true"]',
  '.sr-only',
  'button',
  'script',
  'style',
  'noscript',
  'template',
  'textarea',
  'input',
  'select',
].join(', ');

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DETAILS',
  'DIALOG',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

function isElementHidden(el: Element | null, boundaryRoot: Node): boolean {
  let cur: Element | null = el;
  while (cur && cur !== boundaryRoot) {
    if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') {
      return true;
    }
    if (cur.matches(SKIP_ELEMENT_SELECTOR)) {
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

function findNearestBlockAncestor(node: Node, boundaryRoot: Node): Node {
  let cur: Node | null = node.parentNode;
  while (cur && cur !== boundaryRoot) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as Element;
      if (BLOCK_TAGS.has(el.tagName) || el.hasAttribute('data-line')) {
        return el;
      }
    }
    cur = cur.parentNode;
  }
  return boundaryRoot;
}

function buildMatchesWithinSegments(
  segments: readonly TextSegment[],
  combinedText: string,
  query: string,
  options: FindOptions,
  doc: Document,
  resolveAnchor: (textNode: Text) => HTMLElement | null,
): { matches: DomFindMatch[]; error: string | null } {
  const { matches, error } = findMatchesInText(combinedText, query, options);
  if (error || matches.length === 0) {
    return { matches: [], error };
  }

  const out: DomFindMatch[] = [];
  for (const m of matches) {
    let startSeg: TextSegment | null = null;
    let endSeg: TextSegment | null = null;
    for (const seg of segments) {
      if (!startSeg && m.from >= seg.start && m.from < seg.end) {
        startSeg = seg;
      }
      if (m.to > seg.start && m.to <= seg.end) {
        endSeg = seg;
        break;
      }
    }
    if (!startSeg || !endSeg) continue;
    try {
      const range = doc.createRange();
      range.setStart(startSeg.node, m.from - startSeg.start);
      range.setEnd(endSeg.node, m.to - endSeg.start);
      out.push({
        range,
        anchorEl: resolveAnchor(startSeg.node),
      });
    } catch {
      // 节点在异步渲染间被卸载时安全跳过
    }
  }
  return { matches: out, error: null };
}

function scanVisibleTree(
  rootNode: Node,
  query: string,
  options: FindOptions,
  resolveAnchor: (textNode: Text) => HTMLElement | null,
): DomFindScanResult {
  const doc = rootNode.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!doc || !query) return { matches: [], error: null };

  const walker = doc.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
  const groups = new Map<Node, Text[]>();
  const groupOrder: Node[] = [];

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    if (textNode.data.length > 0 && !isElementHidden(textNode.parentElement, rootNode)) {
      const block = findNearestBlockAncestor(textNode, rootNode);
      let bucket = groups.get(block);
      if (!bucket) {
        bucket = [];
        groups.set(block, bucket);
        groupOrder.push(block);
      }
      bucket.push(textNode);
    }
    current = walker.nextNode();
  }

  const allMatches: DomFindMatch[] = [];
  for (const block of groupOrder) {
    const nodes = groups.get(block);
    if (!nodes || nodes.length === 0) continue;
    const segments: TextSegment[] = [];
    let combined = '';
    for (const node of nodes) {
      const start = combined.length;
      combined += node.data;
      segments.push({ node, start, end: combined.length });
    }
    const res = buildMatchesWithinSegments(segments, combined, query, options, doc, resolveAnchor);
    if (res.error) {
      return { matches: [], error: res.error };
    }
    allMatches.push(...res.matches);
  }

  return { matches: allMatches, error: null };
}

/**
 * 扫描渲染视图（Markdown 等）中的可见正文匹配，跳过隐藏标记与工具栏控件。
 */
export function scanRenderedDomMatches(
  container: HTMLElement | null,
  query: string,
  options: FindOptions,
): DomFindScanResult {
  if (!container || !query) return { matches: [], error: null };
  return scanVisibleTree(container, query, options, (textNode) => textNode.parentElement);
}

/**
 * 扫描单个 Diff 视图容器内的匹配（覆盖新增、删除与上下文两侧）。
 *
 * @remarks
 * 严格限定在传入的单个文件 `container` 内扫描，绝不跨文件串扰。
 */
export function scanDiffDomMatches(
  container: HTMLElement | null,
  query: string,
  options: FindOptions,
): DomFindScanResult {
  if (!container || !query) return { matches: [], error: null };

  // 1. 优先扫描 @pierre/diffs Shadow DOM 中的代码内容行（覆盖 Unified 与 Split 两侧增删与上下文，跳过行号与分隔条）
  const pierreHosts = container.querySelectorAll<HTMLElement>('diffs-container');
  if (pierreHosts.length > 0) {
    const matches: DomFindMatch[] = [];
    let foundShadowLines = false;
    for (const host of Array.from(pierreHosts)) {
      const shadow = host.shadowRoot;
      if (!shadow) continue;
      const lineEls = shadow.querySelectorAll<HTMLElement>('[data-content] [data-line]');
      if (lineEls.length === 0) continue;
      foundShadowLines = true;
      for (const lineEl of Array.from(lineEls)) {
        const res = scanVisibleTree(lineEl, query, options, () => lineEl);
        if (res.error) return { matches: [], error: res.error };
        matches.push(...res.matches);
      }
    }
    if (foundShadowLines) {
      return { matches, error: null };
    }
  }

  // 2. 降级标准 DOM Diff 视图代码单元格（覆盖 Unified 与 Split 两侧增删与上下文，天然跳过行号列与分隔按钮）
  const diffCells = container.querySelectorAll<HTMLElement>('[data-slot="diff-line-content"]');
  if (diffCells.length > 0) {
    const matches: DomFindMatch[] = [];
    for (const cell of Array.from(diffCells)) {
      const anchor = cell.closest<HTMLElement>('[data-slot="diff-code-line"]') ?? cell;
      const res = scanVisibleTree(cell, query, options, () => anchor);
      if (res.error) return { matches: [], error: res.error };
      matches.push(...res.matches);
    }
    return { matches, error: null };
  }

  // Fallback 表格 Diff 视图（跳过行号列与 hunk meta 按钮，仅扫描代码单元格）
  const fallbackCells = container.querySelectorAll<HTMLElement>('td.select-text, pre');
  if (fallbackCells.length > 0) {
    const matches: DomFindMatch[] = [];
    for (const cell of Array.from(fallbackCells)) {
      const res = scanVisibleTree(cell, query, options, () => cell.closest('tr') ?? cell);
      if (res.error) return { matches: [], error: res.error };
      matches.push(...res.matches);
    }
    return { matches, error: null };
  }

  return scanVisibleTree(container, query, options, (textNode) => textNode.parentElement);
}

/**
 * 使用 CSS Custom Highlight API 高亮所有 DOM 命中并突出当前命中项；同时管理降级行高亮属性。
 */
export function applyDomFindHighlights(
  matches: readonly DomFindMatch[],
  activeIndex: number,
  prevActiveAnchorRef?: React.MutableRefObject<HTMLElement | null>,
): void {
  if (prevActiveAnchorRef?.current) {
    prevActiveAnchorRef.current.removeAttribute('data-verdor-find-active-line');
    prevActiveAnchorRef.current = null;
  }

  const activeMatch = activeIndex >= 0 && activeIndex < matches.length ? matches[activeIndex] : null;
  if (activeMatch?.anchorEl) {
    activeMatch.anchorEl.setAttribute('data-verdor-find-active-line', 'true');
    if (prevActiveAnchorRef) {
      prevActiveAnchorRef.current = activeMatch.anchorEl;
    }
  }

  const cssObj = typeof globalThis !== 'undefined' ? (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS : undefined;
  const HighlightCtor = typeof globalThis !== 'undefined' ? (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight : undefined;
  if (!cssObj?.highlights || typeof HighlightCtor !== 'function') {
    return;
  }

  if (matches.length === 0) {
    cssObj.highlights.delete(FIND_HIGHLIGHT_ALL_NAME);
    cssObj.highlights.delete(FIND_HIGHLIGHT_CURRENT_NAME);
    return;
  }

  const otherRanges: Range[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    if (i !== activeIndex) {
      otherRanges.push(matches[i]!.range);
    }
  }

  if (otherRanges.length > 0) {
    cssObj.highlights.set(FIND_HIGHLIGHT_ALL_NAME, new HighlightCtor(...otherRanges));
  } else {
    cssObj.highlights.delete(FIND_HIGHLIGHT_ALL_NAME);
  }

  if (activeMatch) {
    cssObj.highlights.set(FIND_HIGHLIGHT_CURRENT_NAME, new HighlightCtor(activeMatch.range));
  } else {
    cssObj.highlights.delete(FIND_HIGHLIGHT_CURRENT_NAME);
  }
}

/** 清除全局 `CSS.highlights` 中的查找高亮以及上次命中的降级行属性。 */
export function clearDomFindHighlights(
  prevActiveAnchorRef?: React.MutableRefObject<HTMLElement | null>,
): void {
  applyDomFindHighlights([], -1, prevActiveAnchorRef);
}

/** 将当前 DOM 命中滚入可视区域中心（支持 Shadow DOM 内元素）。 */
export function scrollDomFindMatchIntoView(match: DomFindMatch | null | undefined): void {
  if (!match) return;
  const el = match.anchorEl ?? match.range.startContainer.parentElement;
  if (!el || typeof el.scrollIntoView !== 'function') return;
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({
    block: 'center',
    inline: 'nearest',
    behavior: reduced ? 'instant' : 'smooth',
  });
}

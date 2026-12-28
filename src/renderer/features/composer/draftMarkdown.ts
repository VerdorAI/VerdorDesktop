/**
 * `[Renderer]` 输入舱草稿轻量 Markdown 词法扫描与 CSS Custom Highlight API 实时语法着色模块（对应 `design/0019`、`design/0023`）。
 */

// ==============================
// 私有高亮区间类型定义
// ==============================

type DraftStyle =
  | 'heading'
  | 'marker'
  | 'strong'
  | 'emphasis'
  | 'strike'
  | 'code'
  | 'block'
  | 'quote'
  | 'link'
  | 'link-meta'
  | 'hr';
interface DraftSpan {
  style: DraftStyle;
  start: number;
  end: number;
}

// ==============================
// 导出词法扫描、DOM 遍历与实时高亮引擎
// ==============================

/** 只标注源码区间，不生成 HTML。偏移与 DOM Range 一样按 UTF-16 计数。 */
export function draftMarkdownSpans(source: string): DraftSpan[] {
  const spans: DraftSpan[] = [];
  let fence = '';
  let offset = 0;
  for (const line of source.split('\n')) {
    const base = offset;
    offset += line.length + 1;
    const mark = (style: DraftStyle, start = 0, end = line.length) => {
      if (end > start) spans.push({ style, start: base + start, end: base + end });
    };
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      mark('block');
      if (delimiter?.startsWith(fence) && line.trim() === delimiter) fence = '';
      continue;
    }
    if (delimiter && !(delimiter.startsWith('`') && line.trimStart().slice(delimiter.length).includes('`'))) {
      fence = delimiter;
      mark('block');
      continue;
    }

    if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      mark('hr');
      continue;
    }

    const prefix = /^\s*(#{1,6}(?=\s)|>|(?:[-*+]|\d{1,9}[.)])(?=\s)(?:\s+\[[ xX]\])?)/.exec(line);
    if (prefix) {
      if (prefix[1].startsWith('#')) mark('heading');
      if (prefix[1] === '>') mark('quote');
      mark('marker', 0, prefix[0].length);
    }

    // 先配对等长反引号，代码中的强调符与链接不参与匹配；未闭合的标记保持原样。
    const tokens = Array.from(line.matchAll(/\\.|`+|\*+|_+|~~/g));
    const nextTick = new Map<string, number>();
    const pairs = new Map<number, number>();
    for (let i = tokens.length - 1; i >= 0; i--) {
      const key = tokens[i][0];
      if (!key.startsWith('`')) continue;
      const next = nextTick.get(key);
      if (next !== undefined) pairs.set(i, next);
      nextTick.set(key, i);
    }
    const codeRanges: Array<readonly [number, number]> = [];
    const open = new Map<string, number>();
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const key = token[0];
      const start = token.index!;
      if (start < (prefix?.[0].length ?? 0) || key.startsWith('\\')) continue;
      if (key.startsWith('`')) {
        const next = pairs.get(i);
        if (next !== undefined) {
          const end = tokens[next].index! + key.length;
          mark('code', start, end);
          codeRanges.push([start, end]);
          i = next;
        }
        continue;
      }
      if (key.length > 3) continue;
      const end = start + key.length;
      const before = line[start - 1] ?? '';
      const after = line[end] ?? '';
      if (key.startsWith('_') && /\w/.test(before) && /\w/.test(after)) continue;
      const from = open.get(key);
      if (from !== undefined && /\S/.test(before)) {
        mark(key === '~~' ? 'strike' : key.length === 1 ? 'emphasis' : 'strong', from, end);
        if (key.length === 3) mark('emphasis', from, end);
        open.delete(key);
      } else if (/\S/.test(after)) {
        open.set(key, start);
      }
    }

    // 标注代码区间之外的 Markdown 链接 / 图片 `[label](url)` / `![alt](url)`，严格遵循渲染器链接语义色。
    const inCodeRange = (start: number, end: number) =>
      codeRanges.some(([cs, ce]) => start < ce && end > cs);
    const linkStart = prefix?.[0].length ?? 0;
    const linkRe = /(!?\[[^\]\n]+\])(\([^)\s\n]+(?:\s+"[^"\n]*")?\))/g;
    linkRe.lastIndex = linkStart;
    let linkMatch: RegExpExecArray | null = linkRe.exec(line);
    while (linkMatch) {
      const fullStart = linkMatch.index;
      const labelPart = linkMatch[1];
      const metaPart = linkMatch[2];
      const labelEnd = fullStart + labelPart.length;
      const fullEnd = labelEnd + metaPart.length;
      if (!inCodeRange(fullStart, fullEnd)) {
        mark('link', fullStart, labelEnd);
        mark('link-meta', labelEnd, fullEnd);
      }
      linkMatch = linkRe.exec(line);
    }
  }
  return spans;
}

/** 统一浏览器粘贴产生的段落、Shift+Enter 与回填换行；不进入芯片内部。 */
export function visitDraftContent(editor: HTMLElement, append: (node: Text | HTMLElement | null) => void): void {
  const visit = (parent: HTMLElement) => {
    let previousBlock = false;
    parent.childNodes.forEach((node, index) => {
      const el = node.nodeType === 1 ? node as HTMLElement : null;
      const block = el?.tagName === 'DIV' || el?.tagName === 'P';
      if (index && (block || previousBlock)) append(null);
      previousBlock = block;
      if (node.nodeType === 3) append(node as Text);
      else if (el?.dataset.refKey) append(el);
      else if (el?.tagName === 'BR') {
        // 浏览器在空行末放置占位 BR，它本身不是额外的换行。
        if (el.dataset.draftBreak || index < parent.childNodes.length - 1) append(null);
      } else if (el) visit(el);
    });
  };
  visit(editor);
}

/** 只读映射编辑器正文。芯片占一格但不进入高亮，跨节点的标记仍可配对。 */
export function highlightDraftMarkdown(editor: HTMLElement): () => void {
  const view = editor.ownerDocument.defaultView;
  if (!view?.CSS?.highlights || !view.Highlight || !view.StaticRange) return () => {};
  const registry = view.CSS.highlights;
  const runs: { node: Text; start: number; end: number }[] = [];
  let source = '';
  visitDraftContent(editor, (node) => {
    if (!node) source += '\n';
    else if (node.nodeType === 1) source += '\uFFFC';
    else {
      const start = source.length;
      source += node.textContent ?? '';
      runs.push({ node: node as Text, start, end: source.length });
    }
  });

  // 注册表属于整个文档：只撤回当前实例拥有的区间，避免误清其他编辑器。
  const owned = new Map<string, StaticRange[]>();
  let cursor = 0;
  for (const span of draftMarkdownSpans(source).sort((a, b) => a.start - b.start)) {
    while (cursor < runs.length && runs[cursor].end <= span.start) cursor++;
    for (let i = cursor; i < runs.length && runs[i].start < span.end; i++) {
      const { node, start, end } = runs[i];
      if (end === start) continue;
      const name = `composer-md-${span.style}`;
      const range = new view.StaticRange({
        startContainer: node, startOffset: Math.max(span.start - start, 0),
        endContainer: node, endOffset: Math.min(span.end, end) - start,
      });
      if (!owned.has(name)) owned.set(name, []);
      owned.get(name)!.push(range);
    }
  }
  for (const [name, ranges] of owned) {
    let highlight = registry.get(name);
    if (!highlight) {
      highlight = new view.Highlight();
      highlight.priority = name.endsWith('-code')
        ? 3
        : name.endsWith('-link') || name.endsWith('-link-meta')
          ? 2
          : name.endsWith('-marker')
            ? 1
            : 0;
      registry.set(name, highlight);
    }
    for (const range of ranges) highlight.add(range);
  }
  return () => {
    for (const [name, ranges] of owned) {
      const highlight = registry.get(name);
      if (!highlight) continue;
      for (const range of ranges) highlight.delete(range);
      if (!highlight.size) registry.delete(name);
    }
  };
}

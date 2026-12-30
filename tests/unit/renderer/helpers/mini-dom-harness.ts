/**
 * 面向真实 React 19 `createRoot` 与 `motion-dom` 动画运行时的轻量 Node DOM 沙箱（供单元测试复用）。
 */

export class MiniStyle {
  private readonly props = new Map<string, string>();
  get opacity(): string { return this.props.get('opacity') ?? ''; }
  set opacity(v: string) { this.setProperty('opacity', v); }
  get transform(): string { return this.props.get('transform') ?? ''; }
  set transform(v: string) { this.setProperty('transform', v); }
  get willChange(): string { return this.props.get('will-change') ?? ''; }
  set willChange(v: string) { this.setProperty('will-change', v); }
  get height(): string { return this.props.get('height') ?? ''; }
  set height(v: string) { this.setProperty('height', v); }
  get cssText(): string {
    return Array.from(this.props.entries()).map(([k, v]) => `${k}:${v}`).join(';');
  }
  set cssText(v: string) {
    this.props.clear();
    for (const part of v.split(';')) {
      const idx = part.indexOf(':');
      if (idx > 0) this.props.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  setProperty(k: string, v: string) {
    if (v === '' || v == null) this.props.delete(k);
    else this.props.set(k, String(v));
  }
  removeProperty(k: string) { this.props.delete(k); return ''; }
  getPropertyValue(k: string) { return this.props.get(k) ?? ''; }
}

export class MiniEl {
  readonly nodeType: number;
  readonly tagName: string;
  readonly nodeName: string;
  parentNode: MiniEl | null = null;
  readonly childNodes: MiniEl[] = [];
  readonly style = new MiniStyle();
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  ownerDocument: MiniDomDoc;
  textContent = '';
  scrollTop = 0;
  clientWidth = 720;
  clientHeight = 600;
  scrollHeightOverride: number | null = null;
  rectHeight = 64;
  rectTopOverride: number | null = null;

  constructor(doc: MiniDomDoc, nodeType: number, tag = '') {
    this.ownerDocument = doc;
    this.nodeType = nodeType;
    this.tagName = tag.toUpperCase();
    this.nodeName = nodeType === 3 ? '#text' : this.tagName;
  }
  get children(): MiniEl[] { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstChild(): MiniEl | null { return this.childNodes[0] ?? null; }
  get lastChild(): MiniEl | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): MiniEl | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null;
  }
  get scrollHeight(): number {
    if (this.scrollHeightOverride !== null) return this.scrollHeightOverride;
    return this.children.reduce((sum, c) => sum + c.rectHeight, 0) || this.clientHeight;
  }
  appendChild<T extends MiniEl>(c: T): T {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  insertBefore<T extends MiniEl>(c: T, ref: MiniEl | null): T {
    if (!ref) return this.appendChild(c);
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = this.childNodes.indexOf(ref);
    c.parentNode = this;
    if (i < 0) this.childNodes.push(c);
    else this.childNodes.splice(i, 0, c);
    return c;
  }
  removeChild<T extends MiniEl>(c: T): T {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, String(v));
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k: string) { return this.attributes.get(k) ?? null; }
  removeAttribute(k: string) {
    this.attributes.delete(k);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }
  addEventListener() {}
  removeEventListener() {}
  matches(selector: string): boolean {
    const slotMatch = /^\[data-slot="([^"]+)"\]$/.exec(selector);
    if (slotMatch) return this.dataset.slot === slotMatch[1];
    if (selector === '[data-flow-block-key]') return Boolean(this.dataset.flowBlockKey);
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }
  querySelector(selector: string): MiniEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string): MiniEl[] {
    if (selector.startsWith(':scope > ')) {
      const sub = selector.slice(9).trim();
      return this.children.filter((c) => c.matches(sub));
    }
    const out: MiniEl[] = [];
    const walk = (node: MiniEl) => {
      for (const c of node.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  getBoundingClientRect() {
    const top = this.rectTopOverride ?? 0;
    const h = this.rectHeight;
    return { left: 0, top, width: this.clientWidth, height: h, right: this.clientWidth, bottom: top + h };
  }
  animate(): Animation {
    let cancelled = false;
    let resolveFinished!: () => void;
    const finished = new Promise<Animation>((r) => {
      resolveFinished = () => r(anim as unknown as Animation);
    });
    const anim = {
      currentTime: 0,
      playState: 'running',
      playbackRate: 1,
      startTime: 0,
      finished,
      onfinish: null as null | (() => void),
      oncancel: null as null | (() => void),
      effect: { getTiming: () => ({ duration: 200, delay: 0 }), getComputedTiming: () => ({ progress: 0 }) },
      pause() { this.playState = 'paused'; },
      play() { this.playState = 'running'; },
      finish() { this.playState = 'finished'; this.onfinish?.(); resolveFinished(); },
      cancel() { if (!cancelled) { cancelled = true; this.playState = 'idle'; this.oncancel?.(); } },
      commitStyles() {},
    };
    return anim as unknown as Animation;
  }
}

export class MiniDomDoc {
  readonly nodeType = 9;
  readonly nodeName = '#document';
  readonly documentElement: MiniEl;
  readonly body: MiniEl;
  readonly activeElement: MiniEl | null = null;
  readonly fonts = { addEventListener() {}, removeEventListener() {} };
  constructor() {
    this.documentElement = new MiniEl(this, 1, 'html');
    this.body = new MiniEl(this, 1, 'body');
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string) { return new MiniEl(this, 1, tag); }
  createElementNS(_ns: string, tag: string) { return new MiniEl(this, 1, tag); }
  createTextNode(text: string) { const n = new MiniEl(this, 3); n.textContent = text; return n; }
  addEventListener() {}
  removeEventListener() {}
  querySelectorAll(s: string) { return this.body.querySelectorAll(s); }
}

class FakeShadowRoot {}
class FakeNodeList {}
class FakeHTMLCollection {}
class FakeSVGElement extends MiniEl {}

export function installMiniDomWithRaf() {
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window', 'document', 'HTMLElement', 'Element', 'Node', 'ShadowRoot',
    'NodeList', 'HTMLCollection', 'SVGElement', 'requestAnimationFrame',
    'cancelAnimationFrame', 'getComputedStyle', 'ResizeObserver', 'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const prev = Object.fromEntries(keys.map((k) => [k, g[k]]));

  const doc = new MiniDomDoc();
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  let nextRaf = 1;
  let nowMs = 16;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const raf = (cb: FrameRequestCallback) => { const id = nextRaf++; rafQueue.set(id, cb); return id; };
  const caf = (id: number) => { rafQueue.delete(id); };
  const flushRafFrames = (count = 3) => {
    for (let i = 0; i < count; i += 1) {
      nowMs += 16;
      const batch = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of batch) cb(nowMs);
    }
  };
  const getComputedStyle = (el: MiniEl) => ({
    opacity: el?.style?.opacity || '1',
    transform: el?.style?.transform || 'none',
    getPropertyValue: (p: string) => el?.style?.getPropertyValue(p) || '',
  });
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.HTMLElement = MiniEl;
  g.Element = MiniEl;
  g.Node = MiniEl;
  g.ShadowRoot = FakeShadowRoot;
  g.NodeList = FakeNodeList;
  g.HTMLCollection = FakeHTMLCollection;
  g.SVGElement = FakeSVGElement;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.getComputedStyle = getComputedStyle;
  g.ResizeObserver = FakeResizeObserver;
  g.window = {
    innerWidth: 1440,
    document: doc,
    HTMLElement: MiniEl,
    Element: MiniEl,
    HTMLIFrameElement: FakeShadowRoot,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    getComputedStyle,
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout,
    clearTimeout,
  };

  return {
    doc,
    container: container as unknown as HTMLElement,
    flushRafFrames,
    restore: () => {
      for (const k of keys) {
        if (prev[k] === undefined) delete g[k];
        else g[k] = prev[k];
      }
    },
  };
}

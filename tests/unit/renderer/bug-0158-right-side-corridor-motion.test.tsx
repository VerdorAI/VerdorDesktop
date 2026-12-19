/**
 * @vitest-environment node
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MotionValue } from 'motion/react';

// 精简重子卡依赖，让测试在真实 React DOM + 真实 motion/react（LazyMotion + domMax + VisualElement +
// animationState.animateChanges）下完整运行 CorridorMotion 与 RightSideStack 的共享 rightEdgeX 生命周期。
vi.mock('@/features/right-side/RightSideCard', () => ({
  RightSideCard: ({ paneIdx }: { paneIdx: number }) =>
    React.createElement('div', { 'data-pane-card': String(paneIdx) }, `pane-${paneIdx}`),
}));

vi.mock('@/components/label-drag', () => ({
  useActiveLabelDrag: () => null,
}));

vi.mock('@/components/ui/anchored-portal', () => ({
  renderAnchoredPortal: (node: React.ReactNode) => node,
}));

vi.mock('@/components/ui/resize-handle', () => ({
  ResizeHandle: (props: Record<string, unknown>) => React.createElement('div', props),
}));

// ==============================
// 最小真实 DOM 与 rAF 帧驱动桩
// ==============================

interface MiniDomEnv {
  container: FakeDomElement;
  setInnerWidth: (width: number) => void;
  advanceFrames: (count: number, stepMs?: number) => Promise<void>;
  resetContainer: () => void;
  cleanup: () => void;
}

class FakeStyleMap {
  private readonly props = new Map<string, string>();

  setProperty(name: string, value: string): void {
    this.props.set(name, String(value));
  }

  getPropertyValue(name: string): string {
    return this.props.get(name) ?? '';
  }

  removeProperty(name: string): string {
    const prev = this.props.get(name) ?? '';
    this.props.delete(name);
    return prev;
  }

  get cssText(): string {
    return Array.from(this.props.entries())
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ');
  }

  set cssText(text: string) {
    this.props.clear();
    for (const part of String(text).split(';')) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key) this.props.set(key, val);
    }
  }
}

function createStyleProxy(map: FakeStyleMap): CSSStyleDeclaration {
  const toCssName = (prop: string) =>
    prop.startsWith('--') ? prop : prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

  return new Proxy(map as unknown as Record<string, unknown>, {
    get(target, prop) {
      if (prop in target) {
        const val = target[prop as string];
        return typeof val === 'function' ? val.bind(target) : val;
      }
      if (typeof prop === 'string') {
        return map.getPropertyValue(toCssName(prop));
      }
      return undefined;
    },
    set(target, prop, value) {
      if (prop === 'cssText') {
        map.cssText = String(value ?? '');
        return true;
      }
      if (typeof prop === 'string') {
        const cssName = toCssName(prop);
        if (value === '' || value === null || value === undefined) {
          map.removeProperty(cssName);
        } else {
          map.setProperty(cssName, String(value));
        }
        return true;
      }
      target[prop as unknown as string] = value;
      return true;
    },
  }) as unknown as CSSStyleDeclaration;
}

class FakeDomNode extends EventTarget {
  nodeType: number;
  nodeName: string;
  parentNode: FakeDomElement | null = null;
  ownerDocument: FakeDocument;
  childNodes: FakeDomNode[] = [];
  private _textContent = '';

  constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): FakeDomNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeDomNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): FakeDomNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get previousSibling(): FakeDomNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this._textContent;
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(value: string) {
    if (this.nodeType === 3) {
      this._textContent = String(value ?? '');
      return;
    }
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (value) {
      this.appendChild(this.ownerDocument.createTextNode(String(value)));
    }
  }

  get nodeValue(): string | null {
    return this.nodeType === 3 ? this._textContent : null;
  }

  set nodeValue(value: string | null) {
    if (this.nodeType === 3) this._textContent = String(value ?? '');
  }

  appendChild<T extends FakeDomNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this as unknown as FakeDomElement;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends FakeDomNode>(child: T, ref: FakeDomNode | null): T {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this as unknown as FakeDomElement;
    if (idx === -1) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }

  removeChild<T extends FakeDomNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }

  contains(other: FakeDomNode | null): boolean {
    let cur: FakeDomNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeDomElement extends FakeDomNode {
  readonly tagName: string;
  readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
  readonly styleMap = new FakeStyleMap();
  readonly style: CSSStyleDeclaration;
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  className = '';
  id = '';
  tabIndex = -1;

  constructor(tag: string, ownerDocument: FakeDocument) {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
    this.style = createStyleProxy(this.styleMap);
  }

  get children(): FakeDomElement[] {
    return this.childNodes.filter((n): n is FakeDomElement => n.nodeType === 1);
  }

  setAttribute(name: string, value: string): void {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === 'class') this.className = str;
    if (name === 'id') this.id = str;
    if (name === 'style') this.style.cssText = str;
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[key] = str;
    }
  }

  getAttribute(name: string): string | null {
    if (name === 'class') return this.className || null;
    if (name === 'id') return this.id || null;
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === 'class') this.className = '';
    if (name === 'id') this.id = '';
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  querySelector(selector: string): FakeDomElement | null {
    const slotMatch = /^\[data-slot="([^"]+)"\]$/.exec(selector);
    const visit = (node: FakeDomElement): FakeDomElement | null => {
      if (slotMatch && node.getAttribute('data-slot') === slotMatch[1]) return node;
      for (const child of node.children) {
        const hit = visit(child);
        if (hit) return hit;
      }
      return null;
    };
    for (const child of this.children) {
      const hit = visit(child);
      if (hit) return hit;
    }
    return null;
  }

  getBoundingClientRect(): DOMRect {
    return {
      x: 0, y: 0, width: 340, height: 800, top: 0, left: 0, right: 340, bottom: 800,
      toJSON: () => ({}),
    } as DOMRect;
  }

  get classList() {
    return {
      add: (...tokens: string[]) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) set.add(t);
        this.className = Array.from(set).join(' ');
      },
      remove: (...tokens: string[]) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) set.delete(t);
        this.className = Array.from(set).join(' ');
      },
      contains: (token: string) => this.className.split(/\s+/).includes(token),
      toggle: (token: string, force?: boolean) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        const shouldAdd = force !== undefined ? force : !set.has(token);
        if (shouldAdd) set.add(token);
        else set.delete(token);
        this.className = Array.from(set).join(' ');
        return shouldAdd;
      },
    };
  }
}

class FakeDocument extends EventTarget {
  readonly nodeType = 9;
  readonly nodeName = '#document';
  readonly documentElement: FakeDomElement;
  readonly head: FakeDomElement;
  readonly body: FakeDomElement;
  readonly defaultView: unknown;
  activeElement: FakeDomElement | null = null;

  constructor(win: unknown) {
    super();
    this.defaultView = win;
    this.documentElement = new FakeDomElement('html', this);
    this.head = new FakeDomElement('head', this);
    this.body = new FakeDomElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeDomElement {
    return new FakeDomElement(tag, this);
  }

  createElementNS(_ns: string, tag: string): FakeDomElement {
    return new FakeDomElement(tag, this);
  }

  createTextNode(text: string): FakeDomNode {
    const node = new FakeDomNode(3, '#text', this);
    node.textContent = text;
    return node;
  }

  createComment(text: string): FakeDomNode {
    const node = new FakeDomNode(8, '#comment', this);
    node.nodeValue = text;
    return node;
  }

  querySelector(selector: string): FakeDomElement | null {
    return this.body.querySelector(selector);
  }
}

function setupMiniDomEnv(innerWidth = 3000): MiniDomEnv {
  let nowMs = 1_000;
  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();

  const fakeWin = Object.assign(new EventTarget(), {
    innerWidth,
    innerHeight: 1578,
    devicePixelRatio: 1,
    setTimeout,
    clearTimeout,
    performance: { now: () => nowMs },
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      rafQueue.delete(id);
    },
    getComputedStyle: (el: FakeDomElement) => ({
      getPropertyValue: (prop: string) => el?.style?.getPropertyValue?.(prop) ?? '',
      transform: el?.style?.getPropertyValue?.('transform') || 'none',
      opacity: el?.style?.getPropertyValue?.('opacity') || '1',
    }),
    matchMedia: () => ({
      matches: false,
      media: '',
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
  });

  const fakeDoc = new FakeDocument(fakeWin);
  class FakeSVGElement extends FakeDomElement {}
  class FakeHTMLIFrameElement extends FakeDomElement {}
  Object.assign(fakeWin, {
    document: fakeDoc,
    HTMLElement: FakeDomElement,
    HTMLIFrameElement: FakeHTMLIFrameElement,
    Element: FakeDomElement,
    SVGElement: FakeSVGElement,
    Node: FakeDomNode,
  });

  const container = fakeDoc.createElement('div');
  fakeDoc.body.appendChild(container);

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', fakeWin);
  vi.stubGlobal('document', fakeDoc);
  vi.stubGlobal('HTMLElement', FakeDomElement);
  vi.stubGlobal('HTMLIFrameElement', FakeHTMLIFrameElement);
  vi.stubGlobal('Element', FakeDomElement);
  vi.stubGlobal('SVGElement', FakeSVGElement);
  vi.stubGlobal('Node', FakeDomNode);
  vi.stubGlobal('performance', fakeWin.performance);
  vi.stubGlobal('requestAnimationFrame', fakeWin.requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', fakeWin.cancelAnimationFrame);
  vi.stubGlobal('getComputedStyle', fakeWin.getComputedStyle);
  vi.stubGlobal('matchMedia', fakeWin.matchMedia);

  const advanceFrames = async (count: number, stepMs = 16) => {
    for (let i = 0; i < count; i += 1) {
      nowMs += stepMs;
      const batch = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of batch) {
        cb(nowMs);
      }
      // 模拟真实浏览器 rAF 帧间微任务排空，触发 motion-dom sync-time clearTime()
      await Promise.resolve();
      await Promise.resolve();
    }
  };

  const resetContainer = () => {
    container.textContent = '';
  };

  return {
    container,
    setInnerWidth: (width: number) => {
      fakeWin.innerWidth = width;
    },
    advanceFrames,
    resetContainer,
    cleanup: () => {
      rafQueue.clear();
      vi.unstubAllGlobals();
    },
  };
}

function parseTranslateX(el: FakeDomElement | null): number {
  const transform = el?.style?.getPropertyValue('transform') ?? '';
  if (!transform || transform === 'none') return 0;
  const match = /translateX\(([-\d.]+)px\)/.exec(transform);
  if (match) return Number.parseFloat(match[1]);
  const translate3d = /translate3d\(([-\d.]+)px/.exec(transform);
  if (translate3d) return Number.parseFloat(translate3d[1]);
  return 0;
}

describe('BUG 0158 · 真实 motion/react 下 CorridorMotion 与 RightSideStack 共享 rightEdgeX 回归', () => {
  let domEnv: MiniDomEnv;
  let root: ReturnType<typeof createRoot> | null = null;
  let motionMod: typeof import('motion/react');
  let libMotionMod: typeof import('@/lib/motion');
  let corridorMod: typeof import('@/app/layout/CorridorMotion');
  let rightStackMod: typeof import('@/features/right-side/RightSideStack');
  let uiStoreMod: typeof import('@/stores/ui.store');

  beforeAll(async () => {
    // 必须在首次加载 motion/react 之前挂好 window/requestAnimationFrame，
    // 确保 motion-dom 单例 frameloop 绑定到本测试的可控帧时钟。
    domEnv = setupMiniDomEnv(3000);
    [motionMod, libMotionMod, corridorMod, rightStackMod, uiStoreMod] = await Promise.all([
      import('motion/react'),
      import('@/lib/motion'),
      import('@/app/layout/CorridorMotion'),
      import('@/features/right-side/RightSideStack'),
      import('@/stores/ui.store'),
    ]);
  });

  beforeEach(() => {
    domEnv.resetContainer();
    uiStoreMod.useUiStore.getState().reset();
  });

  afterEach(async () => {
    if (root) {
      await React.act(async () => {
        root?.unmount();
      });
      root = null;
    }
    // 排空卸载阶段排队的 frame 回调，确保 motion-dom batcher 的 runNextFrame 复位为 false
    await domEnv.advanceFrames(4, 16);
    domEnv.resetContainer();
    uiStoreMod.useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  afterAll(() => {
    domEnv.cleanup();
  });

  async function mountHarness(viewportWidth: number) {
    domEnv.setInnerWidth(viewportWidth);
    const { m, motionValue } = motionMod;
    const { MotionFeatureBoundary } = libMotionMod;
    const { CorridorColumn, CorridorMotion, useCorridorWidthAnimation } = corridorMod;
    const { RightSideStack } = rightStackMod;
    const { computeCorridorInsets, resolveEffectiveChatContentWidth, useUiStore } = uiStoreMod;

    const rightEdgeX: MotionValue<number> = motionValue(0);
    const edgeSamples: number[] = [];
    const widthAnimEvents: boolean[] = [];
    const unsubscribeEdge = rightEdgeX.on('change', (v) => {
      edgeSamples.push(v);
    });

    const WidthAnimProbe: React.FC = () => {
      const lifecycle = useCorridorWidthAnimation();
      React.useEffect(() => lifecycle.subscribe((active) => {
        widthAnimEvents.push(active);
      }), [lifecycle]);
      return null;
    };

    interface HarnessProps {
      visible: boolean;
      viewportWidth: number;
      onClose?: () => void;
    }

    const TestShell: React.FC<HarnessProps> = ({ visible, viewportWidth: vw, onClose }) => {
      const sidebarOpen = useUiStore((s) => s.sidebarOpen);
      const sidebarWidth = useUiStore((s) => s.sidebarWidth);
      const rightOpen = useUiStore((s) => s.rightOpen);
      const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
      const rightDragging = useUiStore((s) => s.rightDragging);
      const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
      const isWindowVisible = useUiStore((s) => s.isWindowVisible);
      const isNarrowViewport = vw < 1024;
      const isMobileViewport = vw < 768;
      const showRightSide = visible && rightOpen;
      const target = computeCorridorInsets({
        sidebarOpen,
        sidebarWidth,
        rightOpen: showRightSide,
        rightBaseWidth,
        viewportWidth: vw,
      });
      const motionEnabled =
        resolvedMotionMode === 'full' && isWindowVisible && !isNarrowViewport && !rightDragging;

      const chatAvailWidth = Math.max(0, vw - target.left - target.right);
      const chatWidth = resolveEffectiveChatContentWidth({
        persistedWidthPx: null,
        chatAvailWidth,
      });

      return (
        <MotionFeatureBoundary>
          <div data-slot="workbench-shell">
            <div data-slot="title-bar-wrap" style={{ marginRight: target.right }}>
              <m.div data-slot="title-bar-actions" style={{ x: rightEdgeX }} />
            </div>
            <CorridorMotion
              viewportWidth={vw}
              left={target.left}
              right={target.right}
              rightInset={target.right}
              edgeX={rightEdgeX}
              enabled={motionEnabled}
            >
              <WidthAnimProbe />
              <div
                data-slot="content-corridor"
                style={{ marginLeft: target.left, marginRight: target.right }}
              >
                <CorridorColumn
                  data-slot="chat-timeline-column"
                  style={{ maxWidth: `${chatWidth.effectiveWidthPx}px` }}
                />
              </div>
            </CorridorMotion>
            <m.aside
              data-slot="floating-board-overlay"
              style={{ marginRight: target.right, x: rightEdgeX }}
            />
            <RightSideStack
              openingX={!isNarrowViewport ? rightEdgeX : undefined}
              visible={visible}
              viewportWidth={vw}
              isNarrowViewport={isNarrowViewport}
              isMobileViewport={isMobileViewport}
              onCloseAnimationComplete={onClose}
            />
          </div>
        </MotionFeatureBoundary>
      );
    };

    root = createRoot(domEnv.container as unknown as HTMLElement);

    const render = async (props: HarnessProps) => {
      await React.act(async () => {
        root!.render(<TestShell {...props} />);
      });
    };

    const getCorridorMotionEl = () => {
      const corridor = domEnv.container.querySelector('[data-slot="content-corridor"]');
      return corridor?.parentNode ?? null;
    };

    const getRightStackEl = () =>
      domEnv.container.querySelector('[data-slot="right-side-stack"]');

    const getTitleBarActionsEl = () =>
      domEnv.container.querySelector('[data-slot="title-bar-actions"]');

    const getFloatingBoardEl = () =>
      domEnv.container.querySelector('[data-slot="floating-board-overlay"]');

    const getTimelineColumnEl = () =>
      domEnv.container.querySelector('[data-slot="chat-timeline-column"]');

    return {
      useUiStore,
      rightEdgeX,
      edgeSamples,
      widthAnimEvents,
      render,
      advanceFrames: (count: number, stepMs = 16) => domEnv.advanceFrames(count, stepMs),
      getCorridorMotionEl,
      getRightStackEl,
      getTitleBarActionsEl,
      getFloatingBoardEl,
      getTimelineColumnEl,
      dispose: () => unsubscribeEdge(),
    };
  }

  it('场景 A（悬浮看板新建对话后展开 RightSide）：共享 rightEdgeX 绝不被回退动画劫持锁死，默认宽与半屏宽均准确归零', async () => {
    const h = await mountHarness(3000);
    try {
      // 1. 欢迎页阶段（visible=false），悬浮看板模式，右侧宽设为接近半屏（1490px，对应用户实机截图）
      h.useUiStore.setState({
        sidebarOpen: true,
        sidebarWidth: 280,
        rightOpen: false,
        rightBaseWidth: 1490,
        boardPlacement: 'floating',
        floatingBoardVisible: true,
        resolvedMotionMode: 'full',
        isWindowVisible: true,
      });
      await h.render({ visible: false, viewportWidth: 3000 });

      // 2. 发起新对话进入会话页：applySessionStartBoard 保持 rightOpen=false，RightSideStack 以关闭态首次挂载
      await React.act(async () => {
        h.useUiStore.getState().applySessionStartBoard();
      });
      await h.render({ visible: true, viewportWidth: 3000 });
      await h.advanceFrames(2);

      expect(h.useUiStore.getState().rightOpen).toBe(false);
      expect(h.rightEdgeX.get()).toBe(0);
      // 关闭态面板应停在视口外 +closedOffsetX（1490 + 24 = 1514），绝不污染 rightEdgeX
      expect(parseTranslateX(h.getRightStackEl())).toBe(1514);

      // 3. 点击展开 RightSide（rightOpen: false -> true）：旧代码此处会触发 motion-dom removedKeys
      //    将共享 rightEdgeX 劫持并永久锁死在 +1514px
      h.edgeSamples.length = 0;
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      // 首帧应精确位于 rightInset（1490 + 10 = 1500），绝不跳到 +1514 或双倍偏移
      expect(h.rightEdgeX.get()).toBe(1500);

      // 逐帧推进至动画落稳（90 帧 ≈ 1440ms）
      for (let i = 0; i < 90; i += 1) {
        await h.advanceFrames(1, 16);
        const corridorX = parseTranslateX(h.getCorridorMotionEl());
        const stackX = parseTranslateX(h.getRightStackEl());
        // 每一帧走廊与面板左缘保持零缝同步，且严禁冲向 closedOffsetX (1514)
        expect(Math.abs(corridorX - stackX)).toBeLessThanOrEqual(0.01);
        expect(h.rightEdgeX.get()).toBeLessThanOrEqual(1500);
      }

      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);
      expect(Number(h.getRightStackEl()?.style.getPropertyValue('opacity') || '0')).toBeCloseTo(1, 2);

      // 4. 切换默认宽度 340px 收起再展开，同样准确归零
      await React.act(async () => {
        h.useUiStore.setState({ rightBaseWidth: 340, rightOpen: false });
      });
      await h.advanceFrames(80, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBeCloseTo(364, 0);

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      expect(h.rightEdgeX.get()).toBe(350);
      await h.advanceFrames(90, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);
      expect(Number(h.getRightStackEl()?.style.getPropertyValue('opacity') || '0')).toBeCloseTo(1, 2);
    } finally {
      h.dispose();
    }
  });

  it('场景 B（内嵌看板新建对话自动展开 + 连续收放 3 次）：首帧精确为 1x rightInset（零双倍甩偏），反复开关零残留', async () => {
    const h = await mountHarness(1800);
    try {
      // 1. 欢迎页阶段，内嵌看板模式，默认面板宽 340px（rightInset = 350, closedOffsetX = 364）
      h.useUiStore.setState({
        sidebarOpen: true,
        sidebarWidth: 280,
        rightOpen: false,
        rightBaseWidth: 340,
        boardPlacement: 'embedded',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
      });
      await h.render({ visible: false, viewportWidth: 1800 });
      expect(h.rightEdgeX.get()).toBe(0);

      // 2. 从欢迎页发起新对话：applySessionStartBoard 自动开启 rightOpen=true 并递增 sessionBoardRevealSeq，
      //    同步切换至会话路由（visible: false -> true）
      await React.act(async () => {
        h.useUiStore.getState().applySessionStartBoard();
      });
      expect(h.useUiStore.getState().rightOpen).toBe(true);
      expect(h.useUiStore.getState().sessionBoardRevealSeq).toBe(1);

      await h.render({ visible: true, viewportWidth: 1800 });

      // 首帧核心断言：edgeX 精确为 rightInset (350)，严禁因 initial.x 污染叠加为 closedOffsetX + rightInset (714)！
      expect(h.rightEdgeX.get()).toBe(350);

      // 推进首帧渲染，确认走廊与 RightSideStack 同步处于同帧位移并在动画后双双归零
      await h.advanceFrames(1, 16);
      expect(Math.abs(parseTranslateX(h.getCorridorMotionEl()) - parseTranslateX(h.getRightStackEl()))).toBeLessThanOrEqual(0.01);

      await h.advanceFrames(90, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);
      expect(Number(h.getRightStackEl()?.style.getPropertyValue('opacity') || '0')).toBeCloseTo(1, 2);

      // 3. 连续收起/展开 3 次，收起首帧精确为 -rightInset（滚动条同步随面板右推），每次均零残留
      for (let cycle = 0; cycle < 3; cycle += 1) {
        await React.act(async () => {
          h.useUiStore.getState().setRightOpen(false);
        });
        expect(h.rightEdgeX.get()).toBe(-350);
        await h.advanceFrames(80, 16);
        expect(h.rightEdgeX.get()).toBe(0);
        expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
        expect(parseTranslateX(h.getRightStackEl())).toBeCloseTo(364, 0);

        await React.act(async () => {
          h.useUiStore.getState().setRightOpen(true);
        });
        expect(h.rightEdgeX.get()).toBe(350);
        await h.advanceFrames(90, 16);
        expect(h.rightEdgeX.get()).toBe(0);
        expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
        expect(parseTranslateX(h.getRightStackEl())).toBe(0);
      }
    } finally {
      h.dispose();
    }
  });

  it('中途快速反向、窄屏独立抽屉及 reduced/off 低动效档均稳定收敛', async () => {
    const h = await mountHarness(1440);
    try {
      h.useUiStore.setState({
        sidebarOpen: true,
        sidebarWidth: 240,
        rightOpen: false,
        rightBaseWidth: 400,
        boardPlacement: 'floating',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
      });
      await h.render({ visible: true, viewportWidth: 1440 });
      await h.advanceFrames(2, 16);

      // 展开到一半立即收起，收起到一半立即再展开
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      await h.advanceFrames(6, 16);
      const midOpenX = parseTranslateX(h.getRightStackEl());
      expect(midOpenX).toBeGreaterThan(0);
      expect(midOpenX).toBeLessThan(410);

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(false);
      });
      // 中途打断关闭：共享 rightEdgeX 从 midOpenX - 410 无缝负向折返，零瞬移跳回 0
      const reverseCloseStartEdge = h.rightEdgeX.get();
      expect(reverseCloseStartEdge).toBeCloseTo(midOpenX - 410, 1);
      await h.advanceFrames(4, 16);
      const midCloseEdge = h.rightEdgeX.get();
      expect(midCloseEdge).toBeGreaterThan(reverseCloseStartEdge);
      expect(midCloseEdge).toBeLessThan(0);

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      // 收起中途再次展开：共享 rightEdgeX 从 midCloseEdge + 410 无缝折返滑入
      expect(h.rightEdgeX.get()).toBeCloseTo(midCloseEdge + 410, 1);
      await h.advanceFrames(90, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);
      expect(Number(h.getRightStackEl()?.style.getPropertyValue('opacity') || '0')).toBeCloseTo(1, 2);

      // 窄屏断点（openingX === undefined）：独立驱动 panelX 正常开合
      await h.render({ visible: true, viewportWidth: 900 });
      await h.advanceFrames(4, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(false);
      });
      await h.advanceFrames(80, 16);
      expect(parseTranslateX(h.getRightStackEl())).toBeGreaterThan(300);

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      await h.advanceFrames(90, 16);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);

      // reduced / off 模式：不发生水平位移
      await h.render({ visible: true, viewportWidth: 1440 });
      await React.act(async () => {
        h.useUiStore.setState({ resolvedMotionMode: 'reduced', rightOpen: false });
      });
      await h.advanceFrames(4, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);

      await React.act(async () => {
        h.useUiStore.setState({ resolvedMotionMode: 'off', rightOpen: true });
      });
      await h.advanceFrames(4, 16);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBe(0);
    } finally {
      h.dispose();
    }
  });

  it('TitleBar、悬浮看板、滚动条走廊与 RSide 四者共用单一 rightEdgeX 双向同步：展开被推左、收起同步推回零穿模', async () => {
    const h = await mountHarness(1440);
    try {
      h.useUiStore.setState({
        sidebarOpen: true,
        sidebarWidth: 240,
        rightOpen: false,
        rightBaseWidth: 400,
        boardPlacement: 'floating',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
      });
      await h.render({ visible: true, viewportWidth: 1440 });
      await h.advanceFrames(2, 16);
      expect(parseTranslateX(h.getTitleBarActionsEl())).toBe(0);
      expect(parseTranslateX(h.getFloatingBoardEl())).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);

      // 1. 展开 RSide（rightInset: 0 -> 410）：四者共享 rightEdgeX，逐帧严丝合缝被推向左
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      for (let i = 0; i < 90; i += 1) {
        await h.advanceFrames(1, 16);
        const actionsX = parseTranslateX(h.getTitleBarActionsEl());
        const boardX = parseTranslateX(h.getFloatingBoardEl());
        const corridorX = parseTranslateX(h.getCorridorMotionEl());
        const stackX = parseTranslateX(h.getRightStackEl());
        expect(Math.abs(actionsX - stackX)).toBeLessThanOrEqual(0.01);
        expect(Math.abs(boardX - stackX)).toBeLessThanOrEqual(0.01);
        expect(Math.abs(corridorX - stackX)).toBeLessThanOrEqual(0.01);
      }
      expect(parseTranslateX(h.getTitleBarActionsEl())).toBe(0);
      expect(parseTranslateX(h.getFloatingBoardEl())).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);

      // 2. 收起 RSide（rightInset: 410 -> 0）：首帧走廊与顶栏/看板均停在 -410（滚动条绝不瞬移），
      //    逐帧同源推回 0 且 RSide 左缘始终位于滚动条/顶栏右侧零穿模
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(false);
      });
      expect(h.rightEdgeX.get()).toBe(-410);
      await h.advanceFrames(1, 16);
      const firstCloseCorridorX = parseTranslateX(h.getCorridorMotionEl());
      expect(firstCloseCorridorX).toBeLessThan(-300);

      for (let i = 0; i < 90; i += 1) {
        await h.advanceFrames(1, 16);
        const actionsX = parseTranslateX(h.getTitleBarActionsEl());
        const boardX = parseTranslateX(h.getFloatingBoardEl());
        const corridorX = parseTranslateX(h.getCorridorMotionEl());
        const stackX = parseTranslateX(h.getRightStackEl());
        // 顶栏按钮、悬浮看板与内容走廊右界（滚动条）三者 0.00px 同源锁死
        expect(Math.abs(actionsX - corridorX)).toBeLessThanOrEqual(0.01);
        expect(Math.abs(boardX - corridorX)).toBeLessThanOrEqual(0.01);
        // 走廊右缘距窗口右缘 = -corridorX；退场中 RSide 左缘距窗口右缘 = max(0, 410 - stackX)
        const corridorDistFromRight = -corridorX;
        const rsideLeftFromRight = Math.max(0, 410 - stackX);
        expect(corridorDistFromRight + 0.5).toBeGreaterThanOrEqual(rsideLeftFromRight);
      }
      expect(parseTranslateX(h.getTitleBarActionsEl())).toBe(0);
      expect(parseTranslateX(h.getFloatingBoardEl())).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
      expect(parseTranslateX(h.getRightStackEl())).toBeCloseTo(424, 0);

      // 3. 打开到一半立即反向关闭：视觉位置（rightInset - x）跨帧 0 跳变连续折返，最终平滑归零
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      await h.advanceFrames(6, 16);
      const distBeforeReverse = 410 - parseTranslateX(h.getTitleBarActionsEl());
      expect(distBeforeReverse).toBeGreaterThan(50);
      expect(distBeforeReverse).toBeLessThan(380);

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(false);
      });
      const exactDistAtReverse = -h.rightEdgeX.get();
      expect(Math.abs(exactDistAtReverse - distBeforeReverse)).toBeLessThanOrEqual(0.5);
      await h.advanceFrames(90, 16);
      expect(parseTranslateX(h.getTitleBarActionsEl())).toBe(0);
      expect(parseTranslateX(h.getCorridorMotionEl())).toBe(0);
    } finally {
      h.dispose();
    }
  });

  it('Timeline 与对话框内部宽度（CorridorColumn）随 RSide 压窄与释放平滑弹簧过渡，并广播动画生命周期保障零缓存雪崩', async () => {
    // 1280px 视口 + 292px 左导航 + 410px 右面板 -> 走廊可用 578px，对话列 maxWidth 从 740px 压窄至 530px
    const h = await mountHarness(1280);
    const readMaxWidth = () =>
      Number.parseFloat(h.getTimelineColumnEl()?.style.getPropertyValue('max-width') || '0');

    try {
      h.useUiStore.setState({
        sidebarOpen: true,
        sidebarWidth: 240,
        rightOpen: false,
        rightBaseWidth: 400,
        boardPlacement: 'floating',
        resolvedMotionMode: 'full',
        isWindowVisible: true,
      });
      await h.render({ visible: true, viewportWidth: 1280 });
      await h.advanceFrames(2, 16);
      expect(readMaxWidth()).toBe(740);
      expect(h.widthAnimEvents).toEqual([]);

      // 1. 展开 RSide：宽度从 740px 平滑收缩向 530px，动画期广播 true 并在落稳时广播 false
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      expect(h.widthAnimEvents).toEqual([true]);
      await h.advanceFrames(4, 16);
      const midShrinkWidth = readMaxWidth();
      expect(midShrinkWidth).toBeLessThan(740);
      expect(midShrinkWidth).toBeGreaterThan(560);

      await h.advanceFrames(90, 16);
      expect(readMaxWidth()).toBe(530);
      expect(h.widthAnimEvents).toEqual([true, false]);
      expect(h.getTimelineColumnEl()?.style.getPropertyValue('width')).toBe('');
      expect(h.getTimelineColumnEl()?.style.getPropertyValue('margin-left')).toBe('');
      expect(h.getTimelineColumnEl()?.style.getPropertyValue('contain')).toBe('');

      // 2. 收起 RSide：宽度从 530px 平滑舒展回 740px，同时走廊右界同步从 -410 推回 0
      h.widthAnimEvents.length = 0;
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(false);
      });
      expect(h.rightEdgeX.get()).toBe(-410);
      expect(h.widthAnimEvents).toEqual([true]);
      await h.advanceFrames(4, 16);
      const midExpandWidth = readMaxWidth();
      expect(midExpandWidth).toBeGreaterThan(530);
      expect(midExpandWidth).toBeLessThan(710);

      await h.advanceFrames(90, 16);
      expect(readMaxWidth()).toBe(740);
      expect(h.rightEdgeX.get()).toBe(0);
      expect(h.widthAnimEvents).toEqual([true, false]);
      expect(h.getTimelineColumnEl()?.style.getPropertyValue('width')).toBe('');
      expect(h.getTimelineColumnEl()?.style.getPropertyValue('margin-left')).toBe('');
      expect(h.getTimelineColumnEl()?.style.getPropertyValue('contain')).toBe('');

      // 3. 大屏宽走廊（1800px，maxWidth 恒为 740px 不变）：开关 RSide 绝不触发宽度动画，严格纯 GPU 零重排
      await h.render({ visible: true, viewportWidth: 1800 });
      await h.advanceFrames(2, 16);
      h.widthAnimEvents.length = 0;

      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(true);
      });
      await h.advanceFrames(90, 16);
      await React.act(async () => {
        h.useUiStore.getState().setRightOpen(false);
      });
      await h.advanceFrames(90, 16);
      expect(h.widthAnimEvents).toEqual([]);
      expect(readMaxWidth()).toBe(740);
    } finally {
      h.dispose();
    }
  });
});

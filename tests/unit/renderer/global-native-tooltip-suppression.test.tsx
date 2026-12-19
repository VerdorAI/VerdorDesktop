/**
 * `[Test]` 全局原生 Hover Tooltip 屏蔽守护单元测试（纯 Node 轻量化 Mock DOM，遵循 `spec/0003` 无 jsdom）。
 */

import { describe, expect, it, vi } from 'vitest';
import { installGlobalNativeTooltipSuppressor } from '@/components/ui/custom-hover-context';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface MockNode {
  nodeType: number;
  isConnected: boolean;
  parentElement: MockElement | null;
  parentNode: MockNode | null;
}

interface MockElement extends MockNode {
  tagName: string;
  localName: string;
  namespaceURI: string;
  children: MockElement[];
  textContent: string;
  shadowRoot: MockShadowRoot | null;
  hasAttribute: (name: string) => boolean;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  matches: (selector: string) => boolean;
  contains: (other: unknown) => boolean;
  querySelectorAll: (selector: string) => MockElement[];
}

interface MockShadowRoot extends MockNode {
  host: MockElement;
  children: MockElement[];
  querySelectorAll: (selector: string) => MockElement[];
  elementFromPoint: (x: number, y: number) => MockElement | null;
}

interface MutationRecordLike {
  type: 'attributes' | 'childList';
  target: MockElement;
  attributeName?: string;
  addedNodes?: MockNode[];
  removedNodes?: MockNode[];
}

class MockMutationObserver {
  public static instances: MockMutationObserver[] = [];
  public observedTargets: unknown[] = [];
  public disconnected = false;
  private readonly callback: (records: MutationRecordLike[]) => void;

  public constructor(callback: (records: MutationRecordLike[]) => void) {
    this.callback = callback;
    MockMutationObserver.instances.push(this);
  }

  public observe(target: unknown): void {
    this.observedTargets.push(target);
  }

  public disconnect(): void {
    this.disconnected = true;
  }

  public emit(records: MutationRecordLike[]): void {
    this.callback(records);
  }
}

function createMockElement(
  tagName: string,
  attrs: Record<string, string> = {},
  options: {
    namespaceURI?: string;
    textContent?: string;
    children?: MockElement[];
    parentFieldsetDisabled?: () => boolean;
  } = {},
): MockElement {
  const attrMap = new Map<string, string>(Object.entries(attrs));
  const children = options.children ? [...options.children] : [];
  const el: MockElement = {
    nodeType: 1,
    isConnected: true,
    parentElement: null,
    parentNode: null,
    tagName: tagName.toUpperCase(),
    localName: tagName.toLowerCase(),
    namespaceURI: options.namespaceURI ?? 'http://www.w3.org/1999/xhtml',
    children,
    textContent: options.textContent ?? '',
    shadowRoot: null,
    hasAttribute: (name: string) => attrMap.has(name),
    getAttribute: (name: string) => attrMap.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrMap.set(name, value);
    },
    removeAttribute: (name: string) => {
      attrMap.delete(name);
    },
    matches: (selector: string) => {
      if (selector === ':disabled') {
        const disabledCapable = ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'FIELDSET', 'OPTGROUP', 'OPTION'];
        if (disabledCapable.includes(el.tagName) && attrMap.has('disabled')) {
          return true;
        }
        if (disabledCapable.includes(el.tagName) && options.parentFieldsetDisabled?.()) {
          return true;
        }
        return false;
      }
      return false;
    },
    contains: (other: unknown) => {
      if (other === el) return true;
      for (const child of children) {
        if (child.contains(other)) return true;
      }
      return false;
    },
    querySelectorAll: (selector: string) => {
      const matched: MockElement[] = [];
      const attrName = selector === '[title]' ? 'title' : '';
      const walk = (nodes: MockElement[]) => {
        for (const node of nodes) {
          if (attrName && node.hasAttribute(attrName)) {
            matched.push(node);
          }
          walk(node.children);
        }
      };
      walk(children);
      return matched;
    },
  };
  for (const child of children) {
    child.parentElement = el;
    child.parentNode = el;
  }
  return el;
}

function createMockShadowRoot(host: MockElement, children: MockElement[]): MockShadowRoot {
  const root: MockShadowRoot = {
    nodeType: 11,
    isConnected: true,
    parentElement: null,
    parentNode: null,
    host,
    children,
    querySelectorAll: (selector: string) => {
      const matched: MockElement[] = [];
      const attrName = selector === '[title]' ? 'title' : '';
      const walk = (nodes: MockElement[]) => {
        for (const node of nodes) {
          if (attrName && node.hasAttribute(attrName)) {
            matched.push(node);
          }
          walk(node.children);
        }
      };
      walk(children);
      return matched;
    },
    elementFromPoint: () => children[0] ?? null,
  };
  for (const child of children) {
    child.parentNode = root;
    child.parentElement = null;
  }
  host.shadowRoot = root;
  return root;
}

function createMockDocument(rootChildren: MockElement[]) {
  MockMutationObserver.instances = [];
  const docEl = createMockElement('html', {}, { children: rootChildren });
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let pointTarget: MockElement | null = null;
  let rafQueue: Array<() => void> = [];
  let rafSeq = 0;

  const mockWin = {
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: vi.fn((cb: () => void) => {
      rafSeq += 1;
      rafQueue.push(cb);
      return rafSeq;
    }),
    cancelAnimationFrame: vi.fn(() => {
      rafQueue = [];
    }),
  };

  const doc = {
    documentElement: docEl,
    defaultView: mockWin,
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
    removeEventListener: (type: string, handler: (event: unknown) => void) => {
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(
        type,
        list.filter((fn) => fn !== handler),
      );
    },
    elementFromPoint: () => pointTarget,
  };

  const dispatch = (
    type: string,
    target: unknown,
    path: unknown[],
    extra: Record<string, unknown> = {},
  ) => {
    const event = {
      type,
      target,
      clientX: 40,
      clientY: 20,
      relatedTarget: undefined,
      composedPath: () => path,
      ...extra,
    };
    const list = listeners.get(type) ?? [];
    for (const fn of [...list]) {
      fn(event);
    }
  };

  const flushRaf = () => {
    const pending = [...rafQueue];
    rafQueue = [];
    for (const fn of pending) fn();
  };

  const setElementFromPoint = (el: MockElement | null) => {
    pointTarget = el;
  };

  return {
    doc: doc as unknown as Document,
    docEl,
    listeners,
    mockWin,
    dispatch,
    flushRaf,
    setElementFromPoint,
    getObserver: () => MockMutationObserver.instances[0]!,
  };
}

describe('全局原生 Hover Tooltip 屏蔽守护', () => {
  it('沿着 composedPath 屏蔽整条祖先链及 Shadow DOM 内原生 title，保留无障碍描述并按 diff 还原', () => {
    const shadowInner = createMockElement('span', { title: 'Diff 行提示' });
    const shadowHost = createMockElement('div', { title: 'Diff 容器提示' });
    const shadowRoot = createMockShadowRoot(shadowHost, [shadowInner]);
    const siblingChild = createMockElement('span', { title: '作者名', 'aria-label': '作者 Konata' });
    const sharedParent = createMockElement(
      'div',
      { title: '提交行提示' },
      { children: [shadowHost, siblingChild] },
    );

    const env = createMockDocument([sharedParent]);
    const dispose = installGlobalNativeTooltipSuppressor(env.doc);

    // 悬停进入 Shadow DOM 内节点：未悬停的兄弟节点保留 title（兼容 E2E 选择器）
    env.dispatch('pointerover', shadowInner, [shadowInner, shadowRoot, shadowHost, sharedParent, env.docEl]);

    expect(shadowInner.getAttribute('title')).toBeNull();
    expect(shadowInner.getAttribute('aria-description')).toBe('Diff 行提示');
    expect(shadowHost.getAttribute('title')).toBeNull();
    expect(shadowHost.getAttribute('aria-description')).toBe('Diff 容器提示');
    expect(sharedParent.getAttribute('title')).toBeNull();
    expect(sharedParent.getAttribute('aria-description')).toBe('提交行提示');
    expect(siblingChild.getAttribute('title')).toBe('作者名');
    expect(env.getObserver().observedTargets).toContain(shadowRoot);

    // 移动到共享父元素下的另一子节点：共享父元素持续保持屏蔽，已离开的 shadow 节点无损还原
    env.dispatch('pointerover', siblingChild, [siblingChild, sharedParent, env.docEl]);

    expect(shadowInner.getAttribute('title')).toBe('Diff 行提示');
    expect(shadowInner.getAttribute('aria-description')).toBeNull();
    expect(shadowHost.getAttribute('title')).toBe('Diff 容器提示');
    expect(sharedParent.getAttribute('title')).toBeNull();
    expect(siblingChild.getAttribute('title')).toBeNull();
    expect(siblingChild.getAttribute('aria-label')).toBe('作者 Konata');
    expect(siblingChild.getAttribute('aria-description')).toBeNull();

    // 指针移出窗口（relatedTarget 为 null）：全部还原
    env.dispatch('pointerout', siblingChild, [siblingChild, sharedParent, env.docEl], {
      relatedTarget: null,
    });
    expect(sharedParent.getAttribute('title')).toBe('提交行提示');
    expect(siblingChild.getAttribute('title')).toBe('作者名');

    dispose();
  });

  it('悬停期间 React 或第三方库动态写入/更新 title 会被 MutationObserver 立即再次屏蔽', () => {
    const row = createMockElement('span', { title: '旧提交说明' });
    const env = createMockDocument([row]);
    const dispose = installGlobalNativeTooltipSuppressor(env.doc);

    env.dispatch('pointerover', row, [row, env.docEl]);
    expect(row.getAttribute('title')).toBeNull();
    expect(row.getAttribute('aria-description')).toBe('旧提交说明');

    // 模拟悬停期间 title 属性被更新为新文案
    row.setAttribute('title', '新提交说明');
    env.getObserver().emit([{ type: 'attributes', target: row, attributeName: 'title' }]);

    expect(row.getAttribute('title')).toBeNull();
    expect(row.getAttribute('aria-description')).toBe('新提交说明');

    // 离开后还原的是最新文案
    env.dispatch('pointerout', row, [row, env.docEl], { relatedTarget: null });
    expect(row.getAttribute('title')).toBe('新提交说明');
    expect(row.getAttribute('aria-description')).toBeNull();

    dispose();
  });

  it('初始化主动屏蔽禁用表单控件及 fieldset[disabled] 子树，启用后准确还原且保持独立禁用子项屏蔽', () => {
    const fieldsetRef: { el: MockElement | null } = { el: null };
    const inheritedBtn = createMockElement(
      'button',
      { title: '随分组禁用按钮' },
      { parentFieldsetDisabled: () => Boolean(fieldsetRef.el?.hasAttribute('disabled')) },
    );
    const selfDisabledBtn = createMockElement('button', { disabled: '', title: '独立禁用按钮' });
    const fieldset = createMockElement(
      'fieldset',
      { disabled: '' },
      { children: [inheritedBtn, selfDisabledBtn] },
    );
    fieldsetRef.el = fieldset;
    const enabledBtn = createMockElement('button', { title: '正常按钮' });

    const env = createMockDocument([fieldset, enabledBtn]);
    const dispose = installGlobalNativeTooltipSuppressor(env.doc);

    expect(inheritedBtn.getAttribute('title')).toBeNull();
    expect(selfDisabledBtn.getAttribute('title')).toBeNull();
    expect(enabledBtn.getAttribute('title')).toBe('正常按钮');

    // 解除 fieldset 的 disabled：继承禁用的按钮恢复 title，独立禁用按钮继续保持屏蔽
    fieldset.removeAttribute('disabled');
    env.getObserver().emit([{ type: 'attributes', target: fieldset, attributeName: 'disabled' }]);

    expect(inheritedBtn.getAttribute('title')).toBe('随分组禁用按钮');
    expect(selfDisabledBtn.getAttribute('title')).toBeNull();

    dispose();
    expect(selfDisabledBtn.getAttribute('title')).toBe('独立禁用按钮');
  });

  it('屏蔽 SVG 直系 <title> 文本（不摘除节点）并跳过 iframe 的 WCAG title 属性', () => {
    const svgTitle = createMockElement('title', {}, { namespaceURI: SVG_NS, textContent: '流程图说明' });
    const svg = createMockElement('svg', {}, { namespaceURI: SVG_NS, children: [svgTitle] });
    const iframe = createMockElement('iframe', { title: 'plugin-demo-right' });

    const env = createMockDocument([svg, iframe]);
    const dispose = installGlobalNativeTooltipSuppressor(env.doc);

    env.dispatch('pointerover', svg, [svg, env.docEl]);
    expect(svgTitle.textContent).toBe('');
    expect(svg.getAttribute('aria-label')).toBe('流程图说明');
    expect(svg.children).toContain(svgTitle);

    env.dispatch('pointerover', iframe, [iframe, env.docEl]);
    expect(svgTitle.textContent).toBe('流程图说明');
    expect(svg.getAttribute('aria-label')).toBeNull();
    expect(iframe.getAttribute('title')).toBe('plugin-demo-right');

    dispose();
  });

  it('支持静止鼠标滚动合帧探测与 StrictMode 引用计数幂等卸载', () => {
    const rowA = createMockElement('div', { title: '行 A' });
    const rowB = createMockElement('div', { title: '行 B' });
    const env = createMockDocument([rowA, rowB]);

    const releaseFirst = installGlobalNativeTooltipSuppressor(env.doc);
    const releaseSecond = installGlobalNativeTooltipSuppressor(env.doc);
    expect(MockMutationObserver.instances).toHaveLength(1);

    env.dispatch('pointerover', rowA, [rowA, env.docEl]);
    expect(rowA.getAttribute('title')).toBeNull();

    // 滚动使 rowB 滑入鼠标正下方，rAF 后自动切换屏蔽对象
    env.setElementFromPoint(rowB);
    env.dispatch('scroll', env.docEl, [env.docEl]);
    env.flushRaf();
    expect(rowA.getAttribute('title')).toBe('行 A');
    expect(rowB.getAttribute('title')).toBeNull();

    // 释放第一次引用（及重复释放）不应销毁监听器
    releaseFirst();
    releaseFirst();
    expect(env.getObserver().disconnected).toBe(false);
    expect(rowB.getAttribute('title')).toBeNull();

    // 释放最后一次引用后完整卸载并还原 DOM
    releaseSecond();
    expect(env.getObserver().disconnected).toBe(true);
    expect(rowB.getAttribute('title')).toBe('行 B');
  });
});

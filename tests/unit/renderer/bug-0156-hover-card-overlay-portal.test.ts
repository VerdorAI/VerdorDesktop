import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { RightSideBrowserTab } from '@/features/right-side/RightSideBrowserTab';
import {
  BROWSER_AABB_TOLERANCE_PX,
  computeBrowserAvoidanceCollisionPadding,
  getActiveNativeBrowserRects,
  intersectsAnyRect,
  rectsIntersect,
  resetActiveNativeBrowserRectsForTests,
  setActiveNativeBrowserRect,
  type ClientRectBox,
} from '@/features/right-side/browser/browserViewportRegistry';
import { createCrossDocHoverGuard } from '@/components/ui/OverlayPortalHoverSurface';
import {
  acquireOverlayPortalHost,
  disposeElectronOverlayPortalForTests,
  mirrorPortalDocumentStyles,
  releaseOverlayPortalHost,
  syncOverlayPortalBounds,
  syncPortalRootAttributes,
} from '@/lib/electronOverlayPortal';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useBrowserStore } from '@/stores/browser.store';
import { useUiStore } from '@/stores/ui.store';

afterEach(() => {
  useUiStore.getState().reset();
  useBrowserStore.getState().reset();
  resetActiveNativeBrowserRectsForTests();
  disposeElectronOverlayPortalForTests();
  resetVerdorClientForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('BUG 0156 · 浏览器视口几何避让与 AABB 碰撞检测', () => {
  const rightBrowserRect: ClientRectBox = {
    left: 960,
    top: 64,
    right: 1580,
    bottom: 940,
    width: 620,
    height: 876,
  };

  it('带 4px 外扩容差精确判定 AABB 相交与分离', () => {
    // 完全落在对话走廊内且距浏览器 > 4px：不相交
    const safeCard: ClientRectBox = {
      left: 500,
      top: 200,
      right: 950,
      bottom: 520,
      width: 450,
      height: 320,
    };
    expect(rectsIntersect(safeCard, rightBrowserRect, BROWSER_AABB_TOLERANCE_PX)).toBe(false);
    expect(intersectsAnyRect(safeCard, [rightBrowserRect])).toBe(false);

    // 贴近浏览器左边缘在 4px 容差带内（958 > 960 - 4）：判定相交提前走透明子窗口
    const grazingCard: ClientRectBox = {
      left: 600,
      top: 200,
      right: 958,
      bottom: 520,
      width: 358,
      height: 320,
    };
    expect(rectsIntersect(grazingCard, rightBrowserRect, BROWSER_AABB_TOLERANCE_PX)).toBe(true);

    // 明显重叠压在浏览器正上方：判定相交
    const overlappingCard: ClientRectBox = {
      left: 820,
      top: 180,
      right: 1180,
      bottom: 500,
      width: 360,
      height: 320,
    };
    expect(intersectsAnyRect(overlappingCard, [rightBrowserRect])).toBe(true);
  });

  it('宽屏走廊充足时动态收紧右侧 collisionPadding 优先避让浏览器，窄屏时不强行挤压', () => {
    // 宽屏 1600px，浏览器在 x=960，触发芯片在对话走廊 [520, 760]：收紧 right 边距避开浏览器
    const widePadding = computeBrowserAvoidanceCollisionPadding({
      triggerRect: { left: 520, right: 760 },
      browserRects: [rightBrowserRect],
      viewportWidth: 1600,
      basePadding: 12,
      minCorridorWidthPx: 460,
    });
    expect(widePadding).toEqual({
      top: 12,
      right: 1600 - 960 + 8,
      bottom: 12,
      left: 12,
    });

    // 窄屏或 3/4 Sheet 覆盖：浏览器左边界在 x=300，左侧走廊不足 460px，保持标准 12px 避免卡片被挤变形
    const narrowBrowser: ClientRectBox = {
      left: 300,
      top: 64,
      right: 1080,
      bottom: 860,
      width: 780,
      height: 796,
    };
    const narrowPadding = computeBrowserAvoidanceCollisionPadding({
      triggerRect: { left: 60, right: 220 },
      browserRects: [narrowBrowser],
      viewportWidth: 1100,
      basePadding: 12,
      minCorridorWidthPx: 460,
    });
    expect(narrowPadding).toEqual({ top: 12, right: 12, bottom: 12, left: 12 });

    // 触发元素本身已在浏览器右侧或无活跃浏览器：保持默认边距
    expect(
      computeBrowserAvoidanceCollisionPadding({
        triggerRect: { left: 1000, right: 1100 },
        browserRects: [rightBrowserRect],
        viewportWidth: 1600,
      }),
    ).toEqual({ top: 12, right: 12, bottom: 12, left: 12 });
  });

  it('注册表按分栏精确登记、去重并清理活跃原生浏览器矩形', () => {
    expect(getActiveNativeBrowserRects()).toEqual([]);
    setActiveNativeBrowserRect('pane-0', rightBrowserRect);
    const snap1 = getActiveNativeBrowserRects();
    expect(snap1).toEqual([rightBrowserRect]);
    // 相同坐标写入保持快照引用不变，避免触发无关组件重渲染
    setActiveNativeBrowserRect('pane-0', { ...rightBrowserRect });
    expect(getActiveNativeBrowserRects()).toBe(snap1);

    setActiveNativeBrowserRect('pane-0', null);
    expect(getActiveNativeBrowserRects()).toEqual([]);
  });
});

describe('BUG 0156 · 跨文档悬停保活状态机', () => {
  it('鼠标从主窗口 Trigger 滑入透明子窗口 Popup 时拦截误关，移出后按 closeDelay 关闭', () => {
    vi.useFakeTimers();
    let open = true;
    const onRequestClose = vi.fn(() => {
      open = false;
    });
    const guard = createCrossDocHoverGuard({
      getCloseDelayMs: () => 200,
      isOpen: () => open,
      onRequestClose,
    });

    guard.onTriggerEnter();
    guard.onTriggerLeave();
    guard.onPortalEnter();

    // 主窗口 Base UI 发出 trigger-hover 离开关闭信号时必须拦截保活
    expect(guard.shouldSuppressClose('trigger-hover')).toBe(true);
    expect(guard.shouldSuppressClose(undefined)).toBe(true);

    // 显式 Escape 或外部点击关闭绝不拦截
    expect(guard.shouldSuppressClose('escape-key')).toBe(false);
    expect(guard.shouldSuppressClose('outside-press')).toBe(false);

    // 移出子窗口后启动 200ms 延迟关闭；期间移回主窗 Trigger 取消关闭
    guard.onPortalLeave();
    vi.advanceTimersByTime(120);
    expect(onRequestClose).not.toHaveBeenCalled();
    guard.onTriggerEnter();
    vi.advanceTimersByTime(200);
    expect(onRequestClose).not.toHaveBeenCalled();

    // 再次进入子窗口再移出并等待完整延迟后正常关闭
    guard.onTriggerLeave();
    guard.onPortalEnter();
    guard.onPortalLeave();
    vi.advanceTimersByTime(199);
    expect(onRequestClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onRequestClose).toHaveBeenCalledOnce();
  });
});

describe('BUG 0156 · 同进程透明子窗口样式镜像与单活租约', () => {
  function createFakeElement(tag: string) {
    const attrs = new Map<string, string>();
    const children: FakeElement[] = [];
    const el: FakeElement = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: '',
      rel: '',
      href: '',
      media: '',
      textContent: '',
      style: {} as Record<string, string>,
      parentNode: null,
      get childNodes() {
        return children;
      },
      get attributes() {
        return Array.from(attrs.entries()).map(([name, value]) => ({ name, value }));
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
        if (name === 'id') this.id = value;
        if (name === 'href') this.href = value;
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name: string) {
        attrs.delete(name);
      },
      appendChild(child: FakeElement) {
        child.parentNode = this;
        children.push(child);
        return child;
      },
      insertBefore(child: FakeElement, ref: FakeElement | null) {
        child.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        return child;
      },
      remove() {
        if (!this.parentNode) return;
        const idx = this.parentNode.childNodes.indexOf(this);
        if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
        this.parentNode = null;
      },
      querySelector(selector: string) {
        if (selector.includes('data-verdor-overlay-portal-base')) {
          return children.find((c) => c.getAttribute('data-verdor-overlay-portal-base') === 'true') ?? null;
        }
        return null;
      },
    };
    return el;
  }

  interface FakeElement {
    nodeType: number;
    tagName: string;
    id: string;
    rel: string;
    href: string;
    media: string;
    textContent: string;
    style: Record<string, string>;
    parentNode: FakeElement | null;
    readonly childNodes: FakeElement[];
    readonly attributes: Array<{ name: string; value: string }>;
    setAttribute(name: string, value: string): void;
    getAttribute(name: string): string | null;
    removeAttribute(name: string): void;
    appendChild(child: FakeElement): FakeElement;
    insertBefore(child: FakeElement, ref: FakeElement | null): FakeElement;
    remove(): void;
    querySelector(selector: string): FakeElement | null;
  }

  function createFakeDocument(baseURI: string) {
    const documentElement = createFakeElement('html');
    const head = createFakeElement('head');
    const body = createFakeElement('body');
    documentElement.appendChild(head);
    documentElement.appendChild(body);
    return {
      title: '',
      baseURI,
      documentElement,
      head,
      body,
      createElement: (tag: string) => createFakeElement(tag),
      getElementById: (id: string) => body.childNodes.find((c) => c.id === id) ?? null,
    };
  }

  it('镜像 <style> 与相对路径 <link rel="stylesheet"> 并同步根主题属性', () => {
    const sourceDoc = createFakeDocument('file:///Applications/Verdor.app/Contents/Resources/app/dist/renderer/index.html');
    const targetDoc = createFakeDocument('about:blank');

    sourceDoc.documentElement.setAttribute('class', 'dark');
    sourceDoc.documentElement.setAttribute('data-theme', 'dark');
    sourceDoc.documentElement.setAttribute('data-motion', 'full');
    sourceDoc.documentElement.setAttribute('style', '--syn-keyword: #9e86c8;');

    const styleNode = sourceDoc.createElement('style');
    styleNode.textContent = '.popover-glass { color: var(--popover-foreground); }';
    sourceDoc.head.appendChild(styleNode);

    const linkNode = sourceDoc.createElement('link');
    linkNode.setAttribute('rel', 'stylesheet');
    linkNode.setAttribute('href', './assets/index-abc.css');
    sourceDoc.head.appendChild(linkNode);

    const cleanup = mirrorPortalDocumentStyles(
      sourceDoc as unknown as Document,
      targetDoc as unknown as Document,
    );
    try {
      expect(targetDoc.documentElement.getAttribute('class')).toBe('dark');
      expect(targetDoc.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(targetDoc.documentElement.getAttribute('style')).toBe('--syn-keyword: #9e86c8;');

      const mirroredStyle = targetDoc.head.childNodes.find(
        (n) => n.tagName === 'STYLE' && !n.getAttribute('data-verdor-overlay-portal-base'),
      );
      expect(mirroredStyle?.textContent).toContain('.popover-glass');

      const mirroredLink = targetDoc.head.childNodes.find((n) => n.tagName === 'LINK');
      expect(mirroredLink?.href).toBe(
        'file:///Applications/Verdor.app/Contents/Resources/app/dist/renderer/assets/index-abc.css',
      );

      // 主题切换同步
      sourceDoc.documentElement.removeAttribute('class');
      sourceDoc.documentElement.setAttribute('data-theme', 'light');
      syncPortalRootAttributes(
        sourceDoc.documentElement as unknown as HTMLElement,
        targetDoc.documentElement as unknown as HTMLElement,
      );
      expect(targetDoc.documentElement.getAttribute('class')).toBeNull();
      expect(targetDoc.documentElement.getAttribute('data-theme')).toBe('light');
    } finally {
      cleanup();
    }
  });

  it('单活租约保障多张 HoverCard 快速切换时旧卡释放不误隐藏新卡子窗口', async () => {
    const syncOverlayPortal = vi.fn(async () => ({ visible: true, offsetX: 16, offsetY: 16 }));
    const hideOverlayPortal = vi.fn(async () => undefined);
    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests({
      browser: {
        syncOverlayPortal,
        hideOverlayPortal,
      },
    } as unknown as VerdorClient);

    const mainDoc = createFakeDocument('http://127.0.0.1:5173/');
    const portalDoc = createFakeDocument('about:blank');
    const fakePortalWindow = {
      closed: false,
      document: portalDoc,
      close: vi.fn(() => {
        fakePortalWindow.closed = true;
      }),
    };
    const fakeMainWindow = {
      open: vi.fn(() => fakePortalWindow),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    vi.stubGlobal('document', mainDoc);
    vi.stubGlobal('window', fakeMainWindow);
    try {
      const handleA = acquireOverlayPortalHost('card-a');
      expect(handleA).not.toBeNull();
      expect(fakeMainWindow.open).toHaveBeenCalledWith('', 'verdor-overlay-portal');

      await syncOverlayPortalBounds('card-a', { x: 800, y: 120, width: 320, height: 220 });
      expect(syncOverlayPortal).toHaveBeenCalledTimes(1);

      // 卡片 B 接管透明子窗口（复用同一预热实例，不重复 window.open）
      const handleB = acquireOverlayPortalHost('card-b');
      expect(handleB?.portalWindow).toBe(fakePortalWindow);
      expect(fakeMainWindow.open).toHaveBeenCalledTimes(1);

      // 旧卡片 A 延迟释放：因为当前活跃持有者已是 card-b，绝不触发 hideOverlayPortal
      releaseOverlayPortalHost('card-a');
      expect(hideOverlayPortal).not.toHaveBeenCalled();

      // 卡片 B 正常同步并释放后才隐藏
      await syncOverlayPortalBounds('card-b', { x: 840, y: 160, width: 340, height: 240 });
      expect(syncOverlayPortal).toHaveBeenCalledTimes(2);
      releaseOverlayPortalHost('card-b');
      expect(hideOverlayPortal).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('BUG 0156 · RightSideBrowserTab 退场倒序收口渲染契约', () => {
  it('解除遮挡瞬间仍保留静帧快照垫底直至原生层落屏清空，且不渲染高频静态快照角标', () => {
    const bridge: DesktopBrowserBridge = {
      navigate: vi.fn(async () => undefined),
      goBack: vi.fn(async () => undefined),
      goForward: vi.fn(async () => undefined),
      reload: vi.fn(async () => undefined),
      openDevTools: vi.fn(async () => undefined),
      syncBounds: vi.fn(async () => undefined),
      setOccluded: vi.fn(async () => ({})),
      disposeView: vi.fn(async () => undefined),
      onNavigationState: vi.fn(() => () => {}),
    };
    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests({ browser: bridge } as unknown as VerdorClient);

    const ui = useUiStore.getState();
    ui.setRightOpen(true);
    ui.openModuleInPane(0, 'browser');
    useBrowserStore
      .getState()
      .openUrlInRightBrowser('http://localhost:5173/preview', 'pane-0', { openSheet: true });
    const surfaceKey = useBrowserStore.getState().byPane['pane-0'].tabs[0]!.surfaceKey;
    useBrowserStore.getState().setSnapshotDataUrl(surfaceKey, 'blob:verdor/snapshot-active');

    const html = renderToStaticMarkup(
      React.createElement(RightSideBrowserTab, { paneIdx: 0, visible: true }),
    );
    expect(html).toContain('data-occluded="false"');
    expect(html).toContain('data-slot="browser-frozen-snapshot"');
    expect(html).toContain('src="blob:verdor/snapshot-active"');
    expect(html).not.toContain('已切换静态预览快照');
  });
});

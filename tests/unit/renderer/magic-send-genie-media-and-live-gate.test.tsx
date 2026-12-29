// @vitest-environment node
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  consumePendingGenieMessage,
  hasBlockingMagicSendGenie,
  MAGIC_SEND_GENIE_DURATION_MS,
  MAGIC_SEND_GENIE_REDUCED_DURATION_MS,
  MagicSendGenieOverlay,
  markPendingGenieMessage,
  resetMagicSendGenieState,
  triggerMessageGenieLaunch,
} from '@/components/ui/magic-send-genie';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { SteerOrFollowUpBlock } from '@/features/chat-timeline/MessageTurnParts';
import { MotionFeatureBoundary } from '@/lib/motion';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import type { TimelineAttachment, TimelineTurn } from '@/entities/timeline/types';

function makeImageAttachment(name: string): TimelineAttachment {
  return {
    name,
    mimeType: 'image/png',
    kind: 'ATTACHMENT_KIND_IMAGE',
    localPath: `/tmp/${name}`,
    sizeBytes: 2048,
    thumbnailDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  };
}

function makeRunningTurn(turnId: string, clientCmdId: string, attachments?: TimelineAttachment[]): TimelineTurn {
  return {
    turnId,
    status: 'running',
    startedUnixMs: Date.now() - 1000,
    items: [{ id: `msg-${clientCmdId}`, kind: 'user', turnId, clientCmdId, text: attachments ? '请看截图' : '你好幽篁', timestampUnixMs: Date.now() - 1000, ...(attachments ? { attachments } : {}) }],
  };
}

type FakeEl = {
  tagName: string; className: string; dataset: Record<string, string>; style: Record<string, string>;
  attrs: Record<string, string>; children: FakeEl[]; childNodes: FakeEl[]; isConnected: boolean;
  inert?: boolean; textContent?: string;
  setAttribute: (k: string, v: string) => void; removeAttribute: (k: string) => void;
  appendChild: (c: FakeEl) => FakeEl; replaceChildren: (...cs: FakeEl[]) => void;
  remove: () => void; cloneNode: () => FakeEl; querySelectorAll: () => FakeEl[];
  getBoundingClientRect: () => DOMRect;
};

function makeFakeEl(tag: string, rect?: Partial<DOMRect>): FakeEl {
  return {
    tagName: tag, className: '', dataset: {}, style: { opacity: '' }, attrs: {}, children: [], childNodes: [], isConnected: true,
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { this.children.push(c); this.childNodes.push(c); return c; },
    replaceChildren(...cs) { this.children = [...cs]; this.childNodes = [...cs]; },
    remove() { this.isConnected = false; },
    cloneNode() {
      const cloned = makeFakeEl(tag, rect);
      cloned.dataset = { ...this.dataset };
      cloned.children = [...this.children];
      cloned.childNodes = [...this.childNodes];
      return cloned;
    },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: rect?.left ?? 180, top: rect?.top ?? 120, right: rect?.right ?? 480, bottom: rect?.bottom ?? 240, width: rect?.width ?? 300, height: rect?.height ?? 120 }) as DOMRect,
  };
}

describe('MagicSendGenie · 复合媒体栈飞行与底栏实时状态行门控', () => {
  afterEach(() => {
    resetMagicSendGenieState();
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('带附件（含纯附件无文字与 Steer）把媒体堆叠与气泡包进 data-genie-composite，纯文本保持单层目标', () => {
    const mixedHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <MessageTurn
          turn={{
            turnId: 't-mixed',
            status: 'completed',
            startedUnixMs: 1,
            items: [
              {
                id: 'm-mixed',
                kind: 'user',
                turnId: 't-mixed',
                clientCmdId: 'cmd-mixed',
                text: '看看这两张图',
                timestampUnixMs: 1,
                attachments: [makeImageAttachment('a.png'), makeImageAttachment('b.png')],
              },
            ],
          }}
        />
      </MotionFeatureBoundary>,
    );
    const compositePos = mixedHtml.indexOf('data-slot="user-message-genie-target"');
    const mediaPos = mixedHtml.indexOf('data-slot="user-message-attachments"');
    const bubblePos = mixedHtml.indexOf('data-slot="user-message"');
    expect(compositePos).toBeGreaterThan(-1);
    expect(mixedHtml).toContain('data-genie-composite="true"');
    expect(mediaPos).toBeGreaterThan(compositePos);
    expect(bubblePos).toBeGreaterThan(mediaPos);

    const steerHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <SteerOrFollowUpBlock
          subKind="steer"
          item={{
            id: 'm-steer-media',
            kind: 'user',
            turnId: 't-mixed',
            clientCmdId: 'cmd-steer',
            text: '补充一张图',
            timestampUnixMs: 2,
            attachments: [makeImageAttachment('c.png')],
          }}
        />
      </MotionFeatureBoundary>,
    );
    expect(steerHtml).toContain('data-slot="steer-message-genie-target"');
    expect(steerHtml).toContain('data-genie-composite="true"');
    expect(steerHtml).toContain('data-slot="user-message-attachments"');

    const imageOnlyHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <MessageTurn
          turn={{
            turnId: 't-img-only',
            status: 'completed',
            startedUnixMs: 1,
            items: [
              {
                id: 'm-img-only',
                kind: 'user',
                turnId: 't-img-only',
                clientCmdId: 'cmd-img-only',
                text: '',
                timestampUnixMs: 1,
                attachments: [makeImageAttachment('only.png')],
              },
            ],
          }}
        />
      </MotionFeatureBoundary>,
    );
    expect(imageOnlyHtml).toContain('data-slot="user-message-genie-target"');
    expect(imageOnlyHtml).toContain('data-genie-composite="true"');
    expect(imageOnlyHtml).toContain('data-slot="user-message-attachments"');

    const textOnlyHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <MessageTurn
          turn={{
            turnId: 't-text-only',
            status: 'completed',
            startedUnixMs: 1,
            items: [
              { id: 'm-text-only', kind: 'user', turnId: 't-text-only', text: '只有纯文本', timestampUnixMs: 1 },
            ],
          }}
        />
      </MotionFeatureBoundary>,
    );
    expect(textOnlyHtml).not.toContain('data-slot="user-message-genie-target"');
    expect(textOnlyHtml).not.toContain('data-genie-composite="true"');
    expect(textOnlyHtml).toContain('data-slot="user-message"');
  });

  it('支持纯附件按 clientCmdId 登记与 alternateMessageId 消费，且正确区分 blocksLiveIndicator 与 off 降级', () => {
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });

    markPendingGenieMessage('sess-media', '', { messageId: 'cmd-only-img' });
    expect(hasBlockingMagicSendGenie('sess-media')).toBe(true);
    expect(hasBlockingMagicSendGenie('sess-other')).toBe(false);

    useUiStore.setState({ resolvedMotionMode: 'off' });
    expect(hasBlockingMagicSendGenie('sess-media')).toBe(false);
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: false });
    expect(hasBlockingMagicSendGenie('sess-media')).toBe(false);
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    expect(hasBlockingMagicSendGenie('sess-media')).toBe(true);

    expect(consumePendingGenieMessage('sess-media', '', 'srv-msg-99', 'cmd-only-img')).toBe(true);
    expect(hasBlockingMagicSendGenie('sess-media')).toBe(false);
    expect(consumePendingGenieMessage('sess-media', '', 'srv-msg-99', 'cmd-only-img')).toBe(false);

    markPendingGenieMessage('sess-steer', '插队指令', {
      messageId: 'msg-steer-1',
      blocksLiveIndicator: false,
    });
    expect(hasBlockingMagicSendGenie('sess-steer')).toBe(false);
  });

  it('ActiveTurnTail 在魔术发送未播完前隐藏底部实时状态行，播完或 off 档后立刻显示', () => {
    const sessionId = 'sess-live-gate';
    const cmdId = 'cmd-live-1';
    const runningTurn = makeRunningTurn('turn-live-1', cmdId, [makeImageAttachment('pic.png')]);
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: sessionId,
      loadingSnapshot: false,
      activeTurn: runningTurn,
      view: { ...prev.view, activeTurn: runningTurn, activeTurnId: runningTurn.turnId, lastFrameReceivedUnixMs: Date.now() },
    }));

    markPendingGenieMessage(sessionId, '请看截图', { messageId: cmdId });
    const blockedHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ActiveTurnTail animatedStepIds={new Set()} />
      </MotionFeatureBoundary>,
    );
    expect(blockedHtml).toContain('data-slot="user-message-genie-target"');
    expect(blockedHtml).not.toContain('data-slot="active-turn-live-indicator"');

    useUiStore.setState({ resolvedMotionMode: 'off' });
    const offHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ActiveTurnTail animatedStepIds={new Set()} />
      </MotionFeatureBoundary>,
    );
    expect(offHtml).toContain('data-slot="active-turn-live-indicator"');

    useUiStore.setState({ resolvedMotionMode: 'full' });
    resetMagicSendGenieState();
    const landedHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ActiveTurnTail animatedStepIds={new Set()} />
      </MotionFeatureBoundary>,
    );
    expect(landedHtml).toContain('data-slot="active-turn-live-indicator"');
  });

  it('复合目标全帧飞行抵达即原子交接并解除门控，reduced 档 120ms 淡入完毕后解除门控', () => {
    vi.useFakeTimers();
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevPerf = globalThis.performance;

    let nowMs = 1000;
    const rafQueue = new Map<number, FrameRequestCallback>();
    let rafSeed = 0;
    const hostEl = makeFakeEl('div');

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        innerWidth: 1280,
        innerHeight: 800,
        getComputedStyle: () => ({
          borderRadius: '0px', backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '0px', borderTopColor: 'rgba(0, 0, 0, 0)',
          font: '14px sans-serif', letterSpacing: '0px', paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px',
        }) as CSSStyleDeclaration,
        requestAnimationFrame: (cb: FrameRequestCallback) => { const id = ++rafSeed; rafQueue.set(id, cb); return id; },
        cancelAnimationFrame: (id: number) => { rafQueue.delete(id); },
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        createElement: (tag: string) => makeFakeEl(tag),
        createElementNS: (_ns: string, tag: string) => makeFakeEl(tag),
        querySelectorAll: () => [],
      },
    });
    Object.defineProperty(globalThis, 'performance', {
      configurable: true,
      writable: true,
      value: { now: () => nowMs },
    });

    const flushFrame = (nextNow: number) => {
      nowMs = nextNow;
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of entries) cb(nextNow);
    };

    try {
      useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
      const OverlayRaw = (MagicSendGenieOverlay as unknown as { type: React.FC }).type;
      const overlayTree = OverlayRaw({}) as React.ReactElement<{ ref?: (node: unknown) => void }>;
      overlayTree.props.ref?.(hostEl);

      const targetEl = makeFakeEl('div', { left: 200, top: 120, right: 500, bottom: 260, width: 300, height: 140 });
      targetEl.dataset.genieComposite = 'true';
      targetEl.appendChild(makeFakeEl('div'));
      const onLanded = vi.fn();

      triggerMessageGenieLaunch({
        text: '',
        targetEl: targetEl as unknown as HTMLElement,
        sessionId: 'sess-flight',
        messageId: 'cmd-img',
        sourceRect: { left: 480, right: 510, top: 680, bottom: 710, width: 30, height: 30 },
        motionMode: 'full',
        onLanded,
      });

      expect(hasBlockingMagicSendGenie('sess-flight')).toBe(true);
      expect(targetEl.style.opacity).toBe('0');
      expect(hostEl.children).toHaveLength(1);

      flushFrame(1000 + MAGIC_SEND_GENIE_DURATION_MS * 0.45);
      expect(hasBlockingMagicSendGenie('sess-flight')).toBe(true);
      expect(onLanded).not.toHaveBeenCalled();

      flushFrame(1000 + MAGIC_SEND_GENIE_DURATION_MS * 0.65);
      expect(onLanded).toHaveBeenCalledTimes(1);
      expect(hasBlockingMagicSendGenie('sess-flight')).toBe(false);
      expect(targetEl.style.opacity).toBe('');

      const reducedTarget = makeFakeEl('div');
      const onReducedLanded = vi.fn();
      triggerMessageGenieLaunch({
        text: 'reduced test',
        targetEl: reducedTarget as unknown as HTMLElement,
        sessionId: 'sess-reduced',
        messageId: 'cmd-reduced',
        motionMode: 'reduced',
        onLanded: onReducedLanded,
      });
      expect(hasBlockingMagicSendGenie('sess-reduced')).toBe(true);
      vi.advanceTimersByTime(MAGIC_SEND_GENIE_REDUCED_DURATION_MS + 25);
      expect(onReducedLanded).toHaveBeenCalledTimes(1);
      expect(hasBlockingMagicSendGenie('sess-reduced')).toBe(false);

      overlayTree.props.ref?.(null);
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: prevWindow });
      Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: prevDocument });
      Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: prevPerf });
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindSessionHoverIntent } from '@/features/sidebar/sessionHoverIntent';

class TestRow {
  constructor(readonly dataset: { hoverSessionId: string }) {}
  closest() { return this; }
  matches() { return true; }
}

function fixture() {
  const first = new TestRow({ hoverSessionId: 'first' });
  const second = new TestRow({ hoverSessionId: 'second' });
  const rows = new Set([first, second]);
  const elementFromPoint = vi.fn(() => first);
  const doc = { elementFromPoint, activeElement: first, defaultView: new EventTarget() };
  const list = Object.assign(new EventTarget(), {
    ownerDocument: doc,
    contains: (row: TestRow) => rows.has(row),
  });
  const changed = vi.fn();
  const controller = bindSessionHoverIntent(list as unknown as HTMLElement, changed);
  const move = (row: TestRow, x = 0, type = 'pointermove') => {
    const event = Object.assign(new Event(type), { pointerType: 'mouse', clientX: x, clientY: 10, buttons: 0 });
    Object.defineProperty(event, 'target', { value: row });
    list.dispatchEvent(event);
  };
  return { first, second, rows, doc, list, changed, controller, move };
}

describe('BUG 0152 · 会话列表悬停意图', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Element', TestRow);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('快速跨行、行内缓慢移动共用一个计时器，停稳后只打开最后一行', () => {
    const { move, first, second, doc, changed } = fixture();
    for (let i = 0; i < 20; i++) {
      move(i % 2 ? first : second);
      vi.advanceTimersByTime(20);
      expect(vi.getTimerCount()).toBe(1);
    }
    for (let x = 0; x <= 12; x++) {
      move(second, x);
      vi.advanceTimersByTime(50);
    }
    expect(doc.elementFromPoint).not.toHaveBeenCalled();
    doc.elementFromPoint.mockReturnValue(second);
    move(second, 14);
    vi.advanceTimersByTime(269);
    expect(changed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(changed).toHaveBeenCalledExactlyOnceWith({ row: second, sessionId: 'second' });
  });

  it('滚动时关闭旧卡；指针不动也会重新命中，并允许移入卡片', () => {
    const { move, first, second, doc, list, controller, changed } = fixture();
    move(first);
    vi.advanceTimersByTime(320);
    expect(changed).toHaveBeenCalledWith({ row: first, sessionId: 'first' });
    doc.elementFromPoint.mockReturnValue(second);
    for (let i = 0; i < 10; i++) {
      list.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(50);
    }
    expect(changed).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenLastCalledWith(null);
    vi.advanceTimersByTime(270);
    expect(changed).toHaveBeenLastCalledWith({ row: second, sessionId: 'second' });
    list.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(100);
    controller.hold();
    vi.advanceTimersByTime(200);
    expect(changed).toHaveBeenCalledTimes(3);
    controller.leave();
    vi.advanceTimersByTime(160);
    expect(changed).toHaveBeenLastCalledWith(null);
  });

  it('离开、右键、失焦、复用行或卸载时不补弹旧卡', () => {
    const { move, first, doc, list, controller, changed } = fixture();
    for (const type of ['pointerleave', 'contextmenu', 'pointerdown', 'pointercancel']) {
      move(first);
      list.dispatchEvent(new Event(type));
      vi.advanceTimersByTime(350);
    }
    move(first);
    doc.defaultView.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(350);
    move(first);
    first.dataset.hoverSessionId = 'reused';
    vi.advanceTimersByTime(350);
    move(first, 12);
    controller.dispose();
    move(first, 24);
    vi.advanceTimersByTime(350);
    expect(changed).not.toHaveBeenCalled();
  });

  it('键盘聚焦走相同的等待时间，不依赖鼠标坐标', () => {
    const { move, first, doc, list, changed } = fixture();
    move(first, 0, 'focusin');
    vi.advanceTimersByTime(320);
    expect(changed).toHaveBeenCalledExactlyOnceWith({ row: first, sessionId: 'first' });
    expect(doc.elementFromPoint).not.toHaveBeenCalled();
    list.dispatchEvent(new Event('focusout'));
    vi.advanceTimersByTime(160);
    expect(changed).toHaveBeenLastCalledWith(null);
  });
});

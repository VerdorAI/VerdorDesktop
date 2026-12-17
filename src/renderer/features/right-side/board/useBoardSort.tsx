import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { BoardCardId } from '@shared/board-preferences';
import { useUiStore } from '@/stores/ui.store';

/** 在可见子序列中移动卡片，暂时隐藏的分组不丢失原位置。工作区不是可排序项。 */
export function moveVisibleCard(
  order: readonly BoardCardId[], visible: readonly BoardCardId[], id: BoardCardId, to: number,
): readonly BoardCardId[] {
  const from = visible.indexOf(id);
  if (from < 0 || from === to || to < 0 || to >= visible.length) return order;
  const next = [...visible];
  next.splice(from, 1);
  next.splice(to, 0, id);
  let i = 0;
  return order.map((key) => visible.includes(key) ? next[i++] : key);
}

interface DropHint {
  label: string;
  left: number;
  top: number;
  line: { left: number; top: number; width: number } | null;
}

/** 在真实滚动容器上判定插槽。只有松手时写偏好，拖动中不重排 DOM 或重挂载会话。 */
export function useBoardSort(visible: readonly BoardCardId[]) {
  const [hint, setHint] = useState<DropHint | null>(null);
  const abort = useRef<(() => void) | null>(null);
  const keys = visible.join(',');
  useEffect(() => () => abort.current?.(), [keys]);

  function commit(root: HTMLElement, id: BoardCardId, to: number) {
    const { boardCardOrder, setBoardCardOrder } = useUiStore.getState();
    const next = moveVisibleCard(boardCardOrder, visible, id, to);
    if (next === boardCardOrder) return;
    setBoardCardOrder(next);
    requestAnimationFrame(() => {
      const head = root.querySelector<HTMLButtonElement>(`[data-board-key="${id}"] [data-board-toggle]`);
      head?.focus({ preventScroll: true });
      head?.scrollIntoView({ block: 'nearest' });
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.altKey || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const target = event.target as HTMLElement;
    if (!target.matches('[data-board-toggle]')) return;
    const id = target.closest<HTMLElement>('[data-board-key]')?.dataset.boardKey as BoardCardId;
    event.preventDefault();
    event.stopPropagation();
    commit(event.currentTarget, id, visible.indexOf(id) + (event.key === 'ArrowDown' ? 1 : -1));
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || visible.length < 2) return;
    const head = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-board-toggle]');
    const source = head?.closest<HTMLElement>('[data-board-key]');
    if (!head || !source) return;
    const root = event.currentTarget;
    const cards = Array.from(root.querySelectorAll<HTMLElement>('[data-board-key]'));
    const id = source.dataset.boardKey as BoardCardId;
    const from = visible.indexOf(id);
    const scroll = root.closest<HTMLElement>('.overflow-y-auto, .overflow-auto');
    const label = source.querySelector('h3')?.textContent ?? '';
    const { pointerId, clientX, clientY } = event;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let target = -1;
    let x = clientX;
    let y = clientY;
    let timer: number | undefined;
    let dragging = false;

    function point() {
      const column = cards.filter((el) => {
        const rect = el.getBoundingClientRect();
        return x >= rect.left - 4 && x <= rect.right + 4;
      });
      const box = (scroll ?? root).getBoundingClientRect();
      const next = column.find((el) => {
        const rect = el.querySelector('[data-board-header]')!.getBoundingClientRect();
        const delta = y - rect.top - rect.height / 2;
        return Math.abs(delta) < 2 ? cards.indexOf(el) < from : delta < 0;
      });
      const anchor = next ?? column.at(-1);
      let line: DropHint['line'] = null;
      target = -1;
      if (anchor && y >= box.top && y <= box.bottom) {
        const slot = cards.indexOf(anchor) + (next ? 0 : 1);
        target = slot > from ? slot - 1 : slot;
        const rect = anchor.getBoundingClientRect();
        if (target !== from) line = {
          left: rect.left + 6, width: rect.width - 12,
          top: Math.min(box.bottom - 2, Math.max(box.top, next ? rect.top : rect.bottom)),
        };
      }
      setHint({ label, line, left: Math.max(6, Math.min(innerWidth - 92, x + 10)), top: Math.max(6, Math.min(innerHeight - 42, y + 8)) });
    }

    function end(drop = false) {
      controller.abort();
      abort.current = null;
      window.clearInterval(timer);
      if (!dragging) return;
      setHint(null);
      if (drop) commit(root, id, target);
    }
    abort.current = () => end();
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!dragging) {
        if (Math.hypot(x - clientX, y - clientY) < 5) return;
        dragging = true;
        // 捕获到容器而不是标题按钮，松手不会额外折叠卡片。
        root.setPointerCapture(pointerId);
        if (scroll) timer = window.setInterval(() => {
          const rect = scroll.getBoundingClientRect();
          if (y > rect.bottom - 32 || y < rect.top + 32) {
            scroll.scrollTop += y < rect.top + 32 ? -10 : 10;
            point();
          }
        }, 20);
      }
      point();
    }, options);
    window.addEventListener('pointerup', (e) => { if (e.pointerId === pointerId) end(true); }, options);
    window.addEventListener('pointercancel', () => end(), options);
    window.addEventListener('blur', () => end(), options);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') end(); }, options);
  }

  const preview = hint && createPortal(
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[var(--z-popover)]">
      {hint.line && <div className="absolute h-0.5 rounded-full bg-primary" style={hint.line} />}
      <div className="absolute rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-[var(--shadow-popover)]" style={{ left: hint.left, top: hint.top }}>
        {hint.label}
      </div>
    </div>, document.body,
  );
  return { onKeyDown, onPointerDown, preview };
}

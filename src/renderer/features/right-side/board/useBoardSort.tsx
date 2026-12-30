/**
 * `[Renderer]` 实况看板整卡实体拖拽重排与 WAAPI FLIP 让位动效 Hook 及纯重排辅助模块。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`spec/0008` 与 `spec/0020`；
 * 支持指针跟手 1:1 克隆拖拽、键盘 `Alt + 方向键` 无障碍重排、边缘自动滚动及卸载/中断全量清理。
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { BoardCardId } from '@shared/board-preferences';
import { EASE_PANEL, resolveEffectiveMotionMode } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 私有布局副作用别名
// ==============================

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// ==============================
// 导出纯排序计算辅助
// ==============================

/** 在可见子序列中移动卡片，暂时隐藏的分组不丢失原位置。工作区不是可排序项。 */
export function moveVisibleCard(
  order: readonly BoardCardId[],
  visible: readonly BoardCardId[],
  id: BoardCardId,
  to: number,
): readonly BoardCardId[] {
  const from = visible.indexOf(id);
  if (from < 0 || from === to || to < 0 || to >= visible.length) return order;
  const next = [...visible];
  next.splice(from, 1);
  next.splice(to, 0, id);
  let i = 0;
  return order.map((key) => (visible.includes(key) ? next[i++] : key));
}

// ==============================
// 私有 FLIP 几何采样与克隆净化辅助
// ==============================

function captureCardRects(root: HTMLElement): Map<string, DOMRect> {
  const rects = new Map<string, DOMRect>();
  root
    .querySelectorAll<HTMLElement>('[data-board-key]:not([data-board-exiting="true"])')
    .forEach((el) => {
      const key = el.dataset.boardKey;
      if (key) rects.set(key, el.getBoundingClientRect());
    });
  return rects;
}

function playFlipAnimations(
  root: HTMLElement,
  firstRects: Map<string, DOMRect>,
  skipKey: string | null,
) {
  const { resolvedMotionMode, isWindowVisible } = useUiStore.getState();
  const mode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  if (mode === 'off') return;
  const duration = mode === 'reduced' ? 110 : 240;

  root
    .querySelectorAll<HTMLElement>('[data-board-key]:not([data-board-exiting="true"])')
    .forEach((el) => {
      const key = el.dataset.boardKey;
      if (!key || key === skipKey) return;
      const first = firstRects.get(key);
      if (!first) return;
      const last = el.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      if (typeof el.animate === 'function') {
        el.animate(
          [
            { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration, easing: `cubic-bezier(${EASE_PANEL.join(',')})` },
        );
      }
    });
}

function resolveCardVisualElement(slotEl: HTMLElement): HTMLElement {
  return slotEl.querySelector<HTMLElement>('[data-board-surface]') ?? slotEl;
}

function sanitizeCloneNode(node: HTMLElement): HTMLElement {
  const clone = node.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  clone.setAttribute('aria-hidden', 'true');
  return clone;
}

// ==============================
// 导出拖拽排序 Hook
// ==============================

/**
 * `[Renderer]` 实况看板 1:1 整卡实体拖拽 + FLIP 丝绒让位排序 Hook（`design/0011 v2`）。
 *
 * @remarks
 * - 支持单列悬浮栈、内嵌单列与内嵌 2D Bento 双列网格的全卡片跟手拖拽；
 * - 拖拽时克隆真实卡片 1:1 跟随指针，原位化为等高光学虚线占位槽，相邻卡片经 `useLayoutEffect` + WAAPI FLIP 平滑让位；
 * - 仅在松手时写入持久化顺序 `boardCardOrder`；`Escape` 或中断自动恢复原序；
 * - 支持键盘聚焦组头按 `Alt + ↑/↓/←/→` 同等丝绒重排。
 */
export function useBoardSort(visible: readonly BoardCardId[]) {
  const [liveOrder, setLiveOrder] = useState<readonly BoardCardId[] | null>(null);
  const [draggingId, setDraggingId] = useState<BoardCardId | null>(null);
  const abortRef = useRef<(() => void) | null>(null);
  const pendingFlipRef = useRef<{
    root: HTMLElement;
    rects: Map<string, DOMRect>;
    skipKey: string | null;
  } | null>(null);

  const visibleKey = visible.join(',');
  useEffect(() => {
    return () => {
      abortRef.current?.();
    };
  }, [visibleKey]);

  const displayIds =
    liveOrder &&
    liveOrder.length === visible.length &&
    liveOrder.every((id) => visible.includes(id))
      ? liveOrder
      : visible;

  const displayKey = displayIds.join(',');
  useIsomorphicLayoutEffect(() => {
    const pending = pendingFlipRef.current;
    if (!pending) return;
    pendingFlipRef.current = null;
    playFlipAnimations(pending.root, pending.rects, pending.skipKey);
  }, [displayKey]);

  function commitOrder(root: HTMLElement, nextVisibleOrder: readonly BoardCardId[], focusId: BoardCardId) {
    const { boardCardOrder, setBoardCardOrder } = useUiStore.getState();
    let idx = 0;
    const merged = boardCardOrder.map((key) => (visible.includes(key) ? nextVisibleOrder[idx++] : key));
    const changed = merged.some((key, i) => key !== boardCardOrder[i]);
    if (!changed) return;
    setBoardCardOrder(merged);
    requestAnimationFrame(() => {
      const head = root.querySelector<HTMLButtonElement>(`[data-board-key="${focusId}"] [data-board-toggle]`);
      head?.focus({ preventScroll: true });
      head?.scrollIntoView({ block: 'nearest' });
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.altKey || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      return;
    }
    const target = event.target as HTMLElement;
    if (!target.matches('[data-board-toggle]')) return;
    const id = target.closest<HTMLElement>('[data-board-key]')?.dataset.boardKey as BoardCardId | undefined;
    if (!id) return;
    const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
    const from = visible.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= visible.length) return;

    event.preventDefault();
    event.stopPropagation();
    const root = event.currentTarget;
    pendingFlipRef.current = {
      root,
      rects: captureCardRects(root),
      skipKey: null,
    };
    const nextOrder = moveVisibleCard(useUiStore.getState().boardCardOrder, visible, id, to);
    useUiStore.getState().setBoardCardOrder(nextOrder);
    requestAnimationFrame(() => {
      const head = root.querySelector<HTMLButtonElement>(`[data-board-key="${id}"] [data-board-toggle]`);
      head?.focus({ preventScroll: true });
      head?.scrollIntoView({ block: 'nearest' });
    });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || visible.length < 2) return;
    const targetEl = event.target as HTMLElement | null;
    if (targetEl?.closest('[data-no-sort-drag="true"]')) return;
    const head = targetEl?.closest<HTMLButtonElement>('[data-board-toggle]');
    const source = head?.closest<HTMLElement>('[data-board-key]');
    if (!head || !source || source.dataset.boardExiting === 'true') return;

    const root = event.currentTarget;
    const id = source.dataset.boardKey as BoardCardId | undefined;
    if (!id || !visible.includes(id)) return;

    const scroll = root.closest<HTMLElement>('.overflow-y-auto, .overflow-auto');
    const { pointerId, clientX, clientY } = event;
    const visualSource = resolveCardVisualElement(source);
    const initRect = visualSource.getBoundingClientRect();
    const offsetX = clientX - initRect.left;
    const offsetY = clientY - initRect.top;

    const controller = new AbortController();
    const options = { signal: controller.signal };
    let dragging = false;
    let clone: HTMLElement | null = null;
    let autoScrollTimer: number | undefined;
    let currentOrder: BoardCardId[] = [...visible];
    let lastX = clientX;
    let lastY = clientY;

    const updateReorder = (cx: number, cy: number) => {
      const activityRoot = source.parentElement ?? root;
      const cards = Array.from(
        activityRoot.querySelectorAll<HTMLElement>(':scope > [data-board-key]:not([data-board-exiting="true"])'),
      );
      if (cards.length < 2) return;
      const isGrid = getComputedStyle(activityRoot).display === 'grid';
      const activeIdx = currentOrder.indexOf(id);
      if (activeIdx < 0) return;

      for (const el of cards) {
        const otherKey = el.dataset.boardKey as BoardCardId | undefined;
        if (!otherKey || otherKey === id) continue;
        const otherIdx = currentOrder.indexOf(otherKey);
        if (otherIdx < 0) continue;
        const rect = el.getBoundingClientRect();

        let shouldSwap = false;
        if (isGrid) {
          const inX = cx >= rect.left + rect.width * 0.14 && cx <= rect.right - rect.width * 0.14;
          const inY = cy >= rect.top + rect.height * 0.14 && cy <= rect.bottom - rect.height * 0.14;
          shouldSwap = inX && inY;
        } else {
          const midY = rect.top + rect.height / 2;
          shouldSwap = (activeIdx < otherIdx && cy > midY) || (activeIdx > otherIdx && cy < midY);
        }

        if (shouldSwap) {
          pendingFlipRef.current = {
            root,
            rects: captureCardRects(root),
            skipKey: id,
          };
          const next = [...currentOrder];
          next.splice(activeIdx, 1);
          next.splice(otherIdx, 0, id);
          currentOrder = next;
          setLiveOrder(next);
          break;
        }
      }
    };

    const cleanupCloneImmediate = () => {
      clone?.remove();
      clone = null;
    };

    const end = (drop = false) => {
      controller.abort();
      abortRef.current = null;
      window.clearInterval(autoScrollTimer);
      if (!dragging) return;

      const finalOrder = [...currentOrder];
      const { resolvedMotionMode, isWindowVisible } = useUiStore.getState();
      const mode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
      const settleSlot = root.querySelector<HTMLElement>(
        `[data-board-key="${id}"]:not([data-board-exiting="true"])`,
      );
      const settleTarget = settleSlot ? resolveCardVisualElement(settleSlot) : null;

      if (clone && settleTarget && mode !== 'off') {
        const dest = settleTarget.getBoundingClientRect();
        const activeClone = clone;
        clone = null;
        const dur = mode === 'reduced' ? 95 : 185;
        let settled = false;
        const finishSettle = () => {
          if (settled) return;
          settled = true;
          abortRef.current = null;
          activeClone.remove();
          setDraggingId(null);
          setLiveOrder(null);
        };
        if (typeof activeClone.animate === 'function') {
          const anim = activeClone.animate(
            [
              {
                left: activeClone.style.left,
                top: activeClone.style.top,
                transform: 'scale(1.018)',
              },
              {
                left: `${dest.left}px`,
                top: `${dest.top}px`,
                transform: 'scale(1)',
              },
            ],
            { duration: dur, easing: `cubic-bezier(${EASE_PANEL.join(',')})`, fill: 'forwards' },
          );
          anim.onfinish = finishSettle;
          anim.oncancel = finishSettle;
          // 保持吸合期间 abortRef 有效，若期间卸载或切会话可立即清理孤儿浮卡并解除占位态（P1-5）。
          abortRef.current = () => {
            try {
              anim.cancel();
            } catch {
              // 忽略底层动画已回收
            }
            finishSettle();
          };
        } else {
          finishSettle();
        }
      } else {
        cleanupCloneImmediate();
        setDraggingId(null);
        setLiveOrder(null);
      }

      if (drop) {
        commitOrder(root, finalOrder, id);
      }
    };

    abortRef.current = () => {
      cleanupCloneImmediate();
      controller.abort();
      window.clearInterval(autoScrollTimer);
      setDraggingId(null);
      setLiveOrder(null);
    };

    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== pointerId) return;
        lastX = e.clientX;
        lastY = e.clientY;
        if (!dragging) {
          if (Math.hypot(lastX - clientX, lastY - clientY) < 5) return;
          dragging = true;
          // 捕获到容器而不是标题按钮，松手绝不会误触发折叠点击。
          try {
            root.setPointerCapture(pointerId);
          } catch {
            // 忽略脱离捕获状态
          }
          const rect = visualSource.getBoundingClientRect();
          clone = sanitizeCloneNode(visualSource);
          clone.classList.add('board-card-drag-clone');
          clone.style.width = `${rect.width}px`;
          clone.style.height = `${rect.height}px`;
          clone.style.left = `${rect.left}px`;
          clone.style.top = `${rect.top}px`;
          clone.style.transform = 'scale(1.018)';
          document.body.appendChild(clone);
          setDraggingId(id);

          if (scroll) {
            autoScrollTimer = window.setInterval(() => {
              const sRect = scroll.getBoundingClientRect();
              if (lastY > sRect.bottom - 36 || lastY < sRect.top + 36) {
                scroll.scrollTop += lastY < sRect.top + 36 ? -10 : 10;
                updateReorder(lastX, lastY);
              }
            }, 20);
          }
        }
        if (clone) {
          clone.style.left = `${lastX - offsetX}px`;
          clone.style.top = `${lastY - offsetY}px`;
        }
        updateReorder(lastX, lastY);
      },
      options,
    );

    window.addEventListener('pointerup', (e) => {
      if (e.pointerId === pointerId) end(true);
    }, options);
    window.addEventListener('pointercancel', () => end(false), options);
    window.addEventListener('blur', () => end(false), options);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') end(false);
    }, options);
  }

  return {
    displayIds,
    draggingId,
    onKeyDown,
    onPointerDown,
    preview: null,
  };
}

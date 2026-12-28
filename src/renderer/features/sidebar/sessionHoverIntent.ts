/**
 * `[Renderer]` 侧边栏长列表共享停稳悬浮意图检测器（`incidents/0014`）。
 *
 * @remarks
 * 区分「快速滑过」与「真实停留」：整个滚动列表仅维护一份候选目标与停稳定时器，
 * 指针移动超过 `3px` 或列表滚动时重算延迟，停稳 `320ms` 后才复核并确认目标，
 * 滚动结束时按视口坐标重新命中行元素，杜绝快速跨行时逐行挂载预览与重复扫描 `title`。
 */

// ==============================
// 导出悬浮延迟常量与目标契约
// ==============================

/** 指针在会话行停稳后展开详情悬浮卡的延迟时间（毫秒，对应 `incidents/0014`）。 */
export const DETAIL_OPEN_DELAY_MS = 320;

/** 指针移出会话行与悬浮卡后的宽限关闭延迟（毫秒，允许鼠标平滑移入卡片操作，对应 `incidents/0014`）。 */
export const DETAIL_CLOSE_DELAY_MS = 160;

/** 经停稳检测确认后的当前悬浮会话行目标。 */
export interface SessionHoverTarget {
  /** 命中的会话行宿主元素。 */
  readonly row: HTMLElement;
  /** 会话唯一 ID。 */
  readonly sessionId: string;
  /** 可选带设备作用域的复合会话键。 */
  readonly scopedKey?: string;
}

// ==============================
// 私有防抖抖动阈值
// ==============================

const JITTER_PX = 3;

// ==============================
// 导出共享悬浮意图绑定函数
// ==============================

/** 绑定到实际滚动容器；指针坐标为视口坐标，惯性滚动结束后重新命中而非复用旧行。 */
export function bindSessionHoverIntent(
  list: HTMLElement,
  onChange: (target: SessionHoverTarget | null) => void,
) {
  const doc = list.ownerDocument;
  const listeners = new AbortController();
  const { signal } = listeners;
  let point: { x: number; y: number } | null = null;
  let candidate: SessionHoverTarget | null = null;
  let active: HTMLElement | null = null;
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0;

  function rowAt(target: EventTarget | null) {
    const row = target instanceof Element ? target.closest<HTMLElement>('[data-hover-session-id]') : null;
    return row && list.contains(row) ? row : null;
  }

  function cancelRest() {
    clearTimeout(restTimer);
    restTimer = undefined;
    candidate = null;
  }

  function close() {
    clearTimeout(closeTimer);
    closeTimer = undefined;
    if (!active) return;
    active = null;
    onChange(null);
  }

  function reset() {
    point = null;
    cancelRest();
    close();
  }

  function hold() {
    clearTimeout(closeTimer);
    closeTimer = undefined;
  }

  function scheduleClose() {
    if (active && closeTimer === undefined) closeTimer = setTimeout(close, DETAIL_CLOSE_DELAY_MS);
  }

  function leave() {
    point = null;
    cancelRest();
    scheduleClose();
  }

  function checkRest() {
    const remaining = deadline - performance.now();
    if (remaining > 0) {
      restTimer = setTimeout(checkRest, remaining);
      return;
    }
    restTimer = undefined;
    const row = point ? rowAt(doc.elementFromPoint(point.x, point.y)) : rowAt(doc.activeElement);
    // 滚动时主动丢弃旧候选；其余情况必须仍命中最初的同一个行元素。
    if (!row || !row.dataset.hoverSessionId) return;
    const hitScopedKey = row.dataset.hoverSessionKey || undefined;
    if (
      candidate &&
      (candidate.row !== row ||
        candidate.sessionId !== row.dataset.hoverSessionId ||
        candidate.scopedKey !== hitScopedKey)
    ) {
      return;
    }
    hold();
    active = row;
    onChange({
      row,
      sessionId: row.dataset.hoverSessionId,
      ...(hitScopedKey ? { scopedKey: hitScopedKey } : {}),
    });
  }

  function waitForRest(row: HTMLElement | null) {
    const hitScopedKey = row?.dataset.hoverSessionKey || undefined;
    candidate = row
      ? {
          row,
          sessionId: row.dataset.hoverSessionId!,
          ...(hitScopedKey ? { scopedKey: hitScopedKey } : {}),
        }
      : null;
    deadline = performance.now() + DETAIL_OPEN_DELAY_MS;
    // 移动只更新截止时间，不为每次 pointermove 或每一行重建定时器。
    if (restTimer === undefined) restTimer = setTimeout(checkRest, DETAIL_OPEN_DELAY_MS);
  }

  function move(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const row = rowAt(event.target);
    const { clientX: x, clientY: y } = event;
    if (point && row === candidate?.row && Math.hypot(x - point.x, y - point.y) <= JITTER_PX) return;
    point = { x, y };
    if (row && row === active) {
      hold();
      cancelRest();
      return;
    }
    scheduleClose();
    if (row) waitForRest(row);
    else cancelRest();
  }

  function scroll() {
    if (!point) return;
    close();
    waitForRest(null);
  }

  function focus(event: FocusEvent) {
    const row = rowAt(event.target);
    if (!row || !(event.target instanceof Element) || !event.target.matches(':focus-visible')) return;
    point = null;
    if (row === active) hold();
    else waitForRest(row);
  }

  list.addEventListener('pointerover', move, { signal });
  list.addEventListener('pointermove', move, { signal });
  list.addEventListener('pointerleave', leave, { signal });
  list.addEventListener('pointerdown', reset, { signal });
  list.addEventListener('pointercancel', reset, { signal });
  list.addEventListener('contextmenu', reset, { signal });
  list.addEventListener('scroll', scroll, { passive: true, signal });
  list.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') reset();
  }, { signal });
  list.addEventListener('focusin', focus, { signal });
  list.addEventListener('focusout', leave, { signal });
  doc.defaultView?.addEventListener('blur', reset, { signal });

  return {
    hold,
    leave,
    reset,
    dispose() {
      listeners.abort();
      cancelRest();
      hold();
    },
  };
}

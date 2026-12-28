/**
 * `[Renderer]` 对话时间轴视口入场动效并发预算与滚屏即停调度 Hook 模块（对应 `design/0006 §5.2`、`spec/0020`）。
 */

import * as React from 'react';
import { animate } from 'motion/react';
import type { TimelineTurn } from '@/entities/timeline';
import {
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  TIMELINE_ENTER_BLUR_PX,
  TIMELINE_ENTER_DURATION_MS,
  TIMELINE_ENTER_Y_PX,
  clampTransientBlurPx,
  clampTransientDurationMs,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import { MAX_ANIMATED_STEPS_PER_BATCH, TIMELINE_STAGGER_STEP_MS } from './ActivityTimeline';
import { TIMELINE_MAX_DELAY_MS } from './TimelineStep';

/** 当前视口共享一份预算，预渲染和已排队的动画不能重复领名额。 */
export function timelineMotionSlots(visible: number, candidates: number, running: number, mode: 'full' | 'reduced' | 'off') {
  const limit = mode === 'off' ? 0 : mode === 'reduced' ? 1 : MAX_ANIMATED_STEPS_PER_BATCH;
  return Math.min(candidates, Math.max(0, Math.min(limit, Math.ceil(visible / 4)) - running));
}

/** 数据首次到达时登记全部 ID；每帧只给仍在屏幕内的最后几条新增步骤入场。 */
export function useTimelineMotionBudget(
  article: React.RefObject<HTMLElement | null>,
  turn: TimelineTurn,
  live: boolean,
  animatedStepIds?: Set<string>,
) {
  const local = React.useRef(new Set<string>());
  const seen = animatedStepIds ?? local.current;
  const pending = React.useRef(new Set<string>());
  const frame = React.useRef<number | null>(null);
  const mode = useUiStore(s => s.isWindowVisible ? s.resolvedMotionMode : 'off');
  const running = React.useRef(new Map<HTMLElement, () => void>());
  const scrolling = React.useRef(false);

  React.useEffect(() => {
    if (!live || mode === 'off') return;
    const root = article.current?.closest<HTMLElement>('[data-timeline-scroll]');
    let timer: number | undefined;
    const onScroll = () => {
      scrolling.current = true;
      pending.current.clear();
      for (const stop of running.current.values()) stop();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { scrolling.current = false; }, 100);
    };
    const onKey = (event: KeyboardEvent) => {
      if (['PageDown', 'PageUp', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) onScroll();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target === root) onScroll();
    };
    root?.addEventListener('keydown', onKey);
    root?.addEventListener('pointerdown', onPointer);
    root?.addEventListener('wheel', onScroll, { passive: true });
    root?.addEventListener('touchmove', onScroll, { passive: true });
    return () => {
      root?.removeEventListener('keydown', onKey);
      root?.removeEventListener('pointerdown', onPointer);
      root?.removeEventListener('wheel', onScroll);
      root?.removeEventListener('touchmove', onScroll);
      window.clearTimeout(timer);
      scrolling.current = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      pending.current.clear();
      for (const stop of running.current.values()) stop();
      running.current.clear();
    };
  }, [article, live, turn.turnId, mode]);

  React.useEffect(() => {
    if (!live) return;
    for (const item of turn.items) {
      if (item.kind !== 'thinking' && item.kind !== 'tool_call') continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (mode !== 'off' && !scrolling.current) pending.current.add(item.id);
    }
    if (!pending.current.size || frame.current !== null || !article.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const ids = pending.current;
      pending.current = new Set();
      const root = article.current?.closest<HTMLElement>('[data-timeline-scroll]');
      if (!root || root.dataset.timelinePositioning || scrolling.current || document.hidden) return;
      const bounds = root.getBoundingClientRect();
      const activeArticle = article.current!;
      const visible = Array.from(activeArticle.querySelectorAll<HTMLElement>('[data-timeline-node]')).filter(row => {
        const box = row.getBoundingClientRect();
        return box.bottom > bounds.top && box.top < bounds.bottom && box.height > 0;
      });
      const candidates = visible.filter(
        (row) => row.dataset.timelineDeclarativeMotion !== 'true' && ids.has(row.dataset.timelineNode!),
      );
      const slots = timelineMotionSlots(visible.length, candidates.length, running.current.size, mode);
      if (!slots) return;
      const enterBlur = clampTransientBlurPx(TIMELINE_ENTER_BLUR_PX);
      const enterDurationSec = clampTransientDurationMs(TIMELINE_ENTER_DURATION_MS) / 1000;
      candidates.slice(-slots).forEach((row, i) => {
        const reduced = mode === 'reduced';
        const controls = animate(row, reduced ? { opacity: [0, 1] } : {
          opacity: [0, 1],
          y: [TIMELINE_ENTER_Y_PX, 0],
          filter: [`blur(${enterBlur}px)`, 'blur(0px)'],
        }, {
          duration: reduced ? REDUCED_FADE_MAX_MS / 1000 : enterDurationSec,
          delay: Math.min(i * TIMELINE_STAGGER_STEP_MS, TIMELINE_MAX_DELAY_MS) / 1000,
          ease: EASE_OUT_EXPO,
        });
        const release = () => {
          row.style.removeProperty('filter');
          row.style.removeProperty('opacity');
          row.style.removeProperty('transform');
          row.style.removeProperty('will-change');
          running.current.delete(row);
        };
        running.current.set(row, () => { controls.stop(); release(); });
        void controls.then(release);
      });
    });
  }, [article, turn.items, live, mode, seen]);
}

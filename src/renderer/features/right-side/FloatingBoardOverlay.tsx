import { useRef, useState } from 'react';
import { PanelRight } from 'lucide-react';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import { boardActionClass } from './board/BoardCard';
import { resolveBoardLayout, useDesktopBoardLayout } from './board/boardPlacement';

function clampHeight(value: number) {
  return Math.round(Math.max(20, Math.min(85, value)));
}

/**
 * 对话区实况看板。宿主需提供定位上下文与可用高度，并允许宽屏态在 flex 行中占列。
 */
export function FloatingBoardOverlay({ chatAvailWidth }: { chatAvailWidth: number }) {
  const placement = useUiStore((state) => state.boardPlacement);
  const heightPct = useUiStore((state) => state.floatingOverlayHeightPct);
  const desktop = useDesktopBoardLayout();
  const layout = resolveBoardLayout(placement, chatAvailWidth, desktop);
  const overlay = useRef<HTMLElement>(null);
  const drag = useRef<{ pointer: number; startY: number; pct: number; height: number } | null>(null);
  const [draftPct, setDraftPct] = useState<number | null>(null);
  if (layout === 'embedded') return null;

  const covered = layout === 'overlay';
  const pct = draftPct ?? heightPct;
  const dock = () => {
    const ui = useUiStore.getState();
    ui.setBoardPlacement('embedded');
    const paneIdx = ui.rightSplit && ui.panes[1].activeTab === 'board' ? 1 : 0;
    ui.openModuleInPane(paneIdx, 'board');
  };
  const dragHeight = (clientY: number) => {
    const start = drag.current;
    return start ? clampHeight(start.pct + (clientY - start.startY) * 100 / start.height) : pct;
  };

  return (
    <aside ref={overlay} aria-label="悬浮实况看板"
      className={`group/board z-20 flex min-h-0 w-[348px] max-w-[calc(100%_-_1rem)] flex-col ${covered ? 'absolute right-2 top-2' : 'relative shrink-0'}`}
      style={covered ? { height: `${pct}%` } : undefined}>
      <button type="button" title="停靠右侧" aria-label="停靠右侧" onClick={dock}
        className={`${boardActionClass} absolute right-3 top-1 z-10 bg-card opacity-0 group-hover/board:opacity-100 focus-visible:opacity-100`}>
        <PanelRight className="size-3.5" />
      </button>
      <div className={`min-h-0 flex-1 overflow-y-auto ${covered ? 'pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%_-_24px),transparent)]' : 'pb-2'}`}>
        <BoardCardsStack />
      </div>
      {covered && (
        <div role="slider" aria-label="悬浮看板高度" aria-orientation="vertical"
          aria-valuemin={20} aria-valuemax={85} aria-valuenow={pct} aria-valuetext={`${pct}%`} tabIndex={0}
          className="group flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-primary"
          onPointerDown={(event) => {
            const height = overlay.current?.parentElement?.clientHeight ?? 0;
            if (event.button !== 0 || !height || drag.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointer: event.pointerId, startY: event.clientY, pct, height };
          }}
          onPointerMove={(event) => {
            if (drag.current?.pointer === event.pointerId) setDraftPct(dragHeight(event.clientY));
          }}
          onPointerUp={(event) => {
            if (drag.current?.pointer !== event.pointerId) return;
            useUiStore.getState().setFloatingOverlayHeightPct(dragHeight(event.clientY));
            drag.current = null;
            setDraftPct(null);
          }}
          onLostPointerCapture={() => { drag.current = null; setDraftPct(null); }}
          onKeyDown={(event) => {
            const next = { ArrowDown: pct - 2, ArrowUp: pct + 2, Home: 20, End: 85 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            useUiStore.getState().setFloatingOverlayHeightPct(clampHeight(next));
          }}>
          <span className="h-0.5 w-8 rounded-full bg-border group-hover:bg-primary" aria-hidden="true" />
        </div>
      )}
    </aside>
  );
}

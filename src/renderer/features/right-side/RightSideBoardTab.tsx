import { PanelRight, Settings } from 'lucide-react';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import { boardActionClass } from './board/BoardCard';
import { useDesktopBoardLayout } from './board/boardPlacement';

/**
 * 右侧实况看板标签页：内嵌态采用纯净无框平铺分区并隐藏 y 轴滚动条；形态切换统一归口设置中心（`design/0011`、`design/0025`）。
 */
export function RightSideBoardTab({ paneIdx = 0 }: { paneIdx?: 0 | 1 } = {}) {
  const placement = useUiStore((state) => state.boardPlacement);
  const setPlacement = useUiStore((state) => state.setBoardPlacement);
  const rightOpen = useUiStore((state) => state.rightOpen);
  const desktop = useDesktopBoardLayout();

  if (placement === 'floating' && desktop) {
    return (
      <div
        data-slot="right-board-floating-placeholder"
        className="flex h-full select-none flex-col items-center justify-center gap-2.5 p-4 text-center text-xs text-muted-foreground"
      >
        <p>看板当前处于外部悬浮状态</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={`${boardActionClass} border border-border bg-card px-2.5 text-foreground`}
            onClick={() => setPlacement('embedded')}
          >
            <PanelRight className="size-3.5 text-primary" aria-hidden="true" />
            <span>停靠回右侧</span>
          </button>
          <button
            type="button"
            className={`${boardActionClass} border border-border bg-card px-2.5`}
            onClick={() => useUiStore.getState().openSettingsModal('appearance', 'settings-row-board-placement')}
          >
            <Settings className="size-3.5" aria-hidden="true" />
            <span>看板设置</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <section
      id={`right-board-${paneIdx}`}
      inert={!rightOpen}
      data-slot="right-board-tab"
      className="@container flex h-full min-h-0 select-none flex-col bg-card"
    >
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto py-1">
        <BoardCardsStack paneIdx={paneIdx} embedded />
      </div>
    </section>
  );
}

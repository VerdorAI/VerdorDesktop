import { PanelRight, PictureInPicture2 } from 'lucide-react';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import { boardActionClass } from './board/BoardCard';
import { useDesktopBoardLayout } from './board/boardPlacement';

/** 右侧实况看板标签页。切换到悬浮形态后保留停靠入口。 */
export function RightSideBoardTab({ paneIdx = 0 }: { paneIdx?: 0 | 1 } = {}) {
  const placement = useUiStore((state) => state.boardPlacement);
  const setPlacement = useUiStore((state) => state.setBoardPlacement);
  const desktop = useDesktopBoardLayout();

  if (placement === 'floating' && desktop) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-xs text-muted-foreground">
        <p>实况看板已悬浮于对话区</p>
        <button type="button" className={boardActionClass} onClick={() => setPlacement('embedded')}>
          <PanelRight className="size-3.5" /> 停靠回右侧
        </button>
      </div>
    );
  }

  return (
    <section className="@container flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5">
        <h2 className="text-sm font-medium">实况看板</h2>
        {desktop && (
          <button type="button" className={boardActionClass} onClick={() => setPlacement('floating')}>
            <PictureInPicture2 className="size-3.5" /> 外部悬浮
          </button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <BoardCardsStack paneIdx={paneIdx} embedded />
      </div>
    </section>
  );
}

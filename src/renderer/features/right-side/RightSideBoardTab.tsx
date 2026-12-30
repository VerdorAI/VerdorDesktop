/**
 * `[Renderer]` 右侧协作面板内嵌实况看板标签页容器。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0008` 与 `spec/0008`；
 * 当桌面端看板处于外部悬浮态时渲染引导回嵌占位提示，否则展示内嵌分卡栈（{@link BoardCardsStack}）。
 */

import { PanelRight, Settings } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import { boardActionClass } from './board/BoardCard';
import { useDesktopBoardLayout } from './board/boardPlacement';

/**
 * 右侧实况看板标签页（`design/0011 v2`）：
 * 内嵌态在极轻退隐纸墨托底上承载按模块独立切开的素笺分卡，支持单列与宽屏 Bento 均衡栅格及整卡拖拽重排。
 */
export function RightSideBoardTab({
  paneIdx = 0,
  deferred = false,
}: {
  paneIdx?: 0 | 1;
  deferred?: boolean;
} = {}) {
  const { t } = useAppTranslation('rightSide');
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
        <p>{t('shell.boardFloatingHint')}</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={`${boardActionClass} border border-border bg-card px-2.5 text-foreground`}
            onClick={() => setPlacement('embedded')}
          >
            <PanelRight className="size-3.5 text-emphasis" aria-hidden="true" />
            <span>{t('shell.dockToRight')}</span>
          </button>
          <button
            type="button"
            className={`${boardActionClass} border border-border bg-card px-2.5`}
            onClick={() => useUiStore.getState().openSettingsModal('appearance', 'settings-row-board-placement')}
          >
            <Settings className="size-3.5" aria-hidden="true" />
            <span>{t('shell.boardSettings')}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <section
      id={`right-board-${paneIdx}`}
      inert={!rightOpen || deferred}
      aria-busy={deferred || undefined}
      data-slot="right-board-tab"
      className="@container board-embedded-canvas flex h-full min-h-0 select-none flex-col"
    >
      <div className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2.5">
        <BoardCardsStack paneIdx={paneIdx} embedded deferred={deferred} />
      </div>
    </section>
  );
}

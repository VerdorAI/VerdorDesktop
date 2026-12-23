import * as React from 'react';
import { m } from 'motion/react';
import { ChevronsRight } from 'lucide-react';
import { PluginPaneContent } from '@/features/plugins/PluginPaneContent';
import { buildPluginViewCacheKey } from '@/features/plugins/sdui/viewCache';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount } from '@/lib/asyncRender';
import {
  cancelElementMotion,
  clearInlineMotionFilter,
  createTransientBlurPreset,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import {
  useUiStore,
  type RightPaneState,
  type RightSidePluginSlot,
} from '@/stores/ui.store';
import { RightPluginIcon } from './RightModuleIcon';
import { SheetContentLoading } from './SheetContentLoading';
import { useSheetExpandPhaseContext } from './sheetExpandPhase';

// ==============================
// 导出组件 Props 接口（内部子组件）
// ==============================

/**
 * {@link RightPluginSlotPane} 组件属性。
 *
 * @internal
 */
export interface RightPluginSlotPaneProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为分栏副面板）。 */
  paneIdx: 0 | 1;

  /** 当前面板运行时状态快照。 */
  pane: RightPaneState;

  /** 当前激活的 `ui.right_side@v1` 插件槽位注册描述。 */
  slot: RightSidePluginSlot;

  /** 是否处于移动 Web 视口（`< 768px`），用于在 Sheet 展开时隐藏右侧紧凑列表。 */
  isMobileViewport: boolean;

  /** 是否处于大屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;
}

// ==============================
// 导出组件实现（内部子组件）
// ==============================

/**
 * `[Renderer]` 标准化 `ui.right_side@v1` 插件槽位容器壳层。
 *
 * @internal
 *
 * @remarks
 * 依据插件槽位契约协调双区布局与安全渲染边界：
 * - **策略约束**：严格区分 `locked-compact`（禁止展开 Sheet）与 `sheet-on-select` / `sheet-on-open`；
 * - **运行时挂载**：当 {@link usePluginStore} 中存在已同步的插件宿主实例时，通过 {@link PluginPaneContent}
 *   按模式挂载声明式 SDUI 视图、沙箱 `<iframe sandbox="allow-scripts">` 或未信任插件审批卡；未连接宿主实例时回退渲染槽位说明卡片；
 * - **瞬态模糊入场与移动端适配**：展开 Sheet 时左侧详情槽位使用 `m.div` 与 {@link createTransientBlurPreset}
 *   播放 `<= 3px` 瞬态模糊入场并在完成后调用 {@link clearInlineMotionFilter} 回收滤镜，右侧紧凑列表保持静止；
 *   在移动 Web（`< 768px`）Sheet 全屏展开态下自动隐藏右侧紧凑列表以让出全屏阅读宽度。
 *
 * @param props - 组件属性 {@link RightPluginSlotPaneProps}
 * @returns 插件槽位容器元素
 */
export const RightPluginSlotPane: React.FC<RightPluginSlotPaneProps> = ({
  paneIdx,
  pane,
  slot,
  isMobileViewport,
  inlineDetail = false,
}) => {
  const { t } = useAppTranslation('rightSide');
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const requestPluginSheetOpen = useUiStore((s) => s.requestPluginSheetOpen);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const hasLivePlugin = usePluginStore((s) =>
    s.plugins.some((p) => p.pluginId === slot.pluginId),
  );
  const sheetViewId = pane.selectedItemPath || 'main';
  const sheetCacheKey = buildPluginViewCacheKey(slot.pluginId, sheetViewId, 'sheet');
  const sheetDocTitle = usePluginStore((s) => s.views[sheetCacheKey]?.document.title ?? '');
  const { contentReady: expandContentReady } = useSheetExpandPhaseContext();
  const sheetViewKey = `${slot.pluginId}::${sheetViewId}`;
  const sheetViewReady = useDeferredMount(sheetViewKey);
  const contentReady = expandContentReady && sheetViewReady;

  const sheetRef = React.useRef<HTMLDivElement | null>(null);
  const sheetPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: 3,
        yPx: 4,
        durationMs: 220,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible],
  );

  React.useEffect(() => {
    if (!sheetPreset.enabled) {
      cancelElementMotion(sheetRef.current);
    }
  }, [sheetPreset.enabled]);

  const allowSheet = slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
  const isOverlaySheet = allowSheet && pane.sheetOpen && !inlineDetail;
  const showSheet = allowSheet && (isOverlaySheet || inlineDetail);
  const hideCompactList = isMobileViewport && showSheet;

  return (
    <div
      data-slot="right-plugin-pane"
      data-plugin-id={slot.pluginId}
      data-plugin-sheet-policy={slot.sheet.policy}
      data-plugin-locked-compact={allowSheet ? 'false' : 'true'}
      data-inline-detail={inlineDetail && allowSheet ? 'true' : 'false'}
      className="flex min-h-0 flex-1 overflow-hidden"
    >
      {showSheet ? (
        <m.div
          ref={sheetRef}
          data-slot="right-plugin-sheet"
          data-sheet-detail-pane={paneIdx}
          initial={sheetPreset.initial}
          animate={sheetPreset.animate}
          transition={sheetPreset.transition}
          onAnimationComplete={() => clearInlineMotionFilter(sheetRef.current)}
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
        >
          {!isMobileViewport ? (
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/25 px-3.5 text-[12px]">
              <div className="flex min-w-0 items-center gap-2">
                <RightPluginIcon icon={slot.icon} className="size-3.5 shrink-0 text-primary" />
                <span className="shrink-0 font-medium text-foreground">{slot.title}</span>
                {sheetDocTitle && sheetDocTitle !== slot.title ? (
                  <span className="truncate text-[11.5px] text-muted-foreground">
                    · {sheetDocTitle}
                  </span>
                ) : null}
              </div>
              {isOverlaySheet ? (
                <button
                  type="button"
                  onClick={() => collapsePaneSheet(paneIdx)}
                  className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  title={t('shell.collapseDetail')}
                  aria-label={t('shell.collapseDetail')}
                >
                  <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}

          <div
            data-plugin-view-slot="sheet"
            className="min-h-0 flex-1 overflow-y-auto p-4 text-[12.5px]"
          >
            {!contentReady ? (
              <SheetContentLoading
                variant="plugin"
                label={t('shell.preparingExtensionView')}
                className="p-0"
              />
            ) : hasLivePlugin ? (
              <PluginPaneContent
                pluginId={slot.pluginId}
                slot="sheet"
                viewId={sheetViewId}
              />
            ) : (
              <div className="space-y-3 rounded-lg border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-foreground">
                    {t('shell.pluginDetailTitle', { title: slot.title })}
                  </span>
                </div>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {slot.description || t('shell.pluginDetailFallback')}
                </p>
              </div>
            )}
          </div>
        </m.div>
      ) : null}

      {!hideCompactList ? (
        <div
          data-slot="right-plugin-list"
          className={cn(
            'flex min-w-0 flex-col overflow-y-auto bg-background p-3',
            showSheet ? 'w-[292px] shrink-0 border-l border-border' : 'w-full flex-1',
          )}
        >
          {hasLivePlugin ? (
            <div data-plugin-view-slot="compact" className="min-w-0 flex-1 space-y-2.5 text-[12px]">
              <PluginPaneContent pluginId={slot.pluginId} slot="compact" />
              {allowSheet && !showSheet ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    data-plugin-open-sheet-trigger={slot.pluginId}
                    onClick={() =>
                      requestPluginSheetOpen(
                        paneIdx,
                        slot.tabId,
                        pane.selectedItemPath || 'main',
                      )
                    }
                    className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
                  >
                    {t('shell.expandDetail')}
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-border bg-muted/45 px-3 py-2 text-[12px]">
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                  <RightPluginIcon icon={slot.icon} className="size-3.5 shrink-0 text-primary" />
                  <span className="truncate">{slot.title}</span>
                </span>
              </div>

              <div
                data-plugin-view-slot="compact"
                className="space-y-2.5 rounded-lg border border-dashed border-border bg-background/50 p-3.5 text-[12px]"
              >
                <p className="leading-relaxed text-foreground/90">
                  {slot.description || t('shell.pluginCompactFallback')}
                </p>
                {allowSheet ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      data-plugin-open-sheet-trigger={slot.pluginId}
                      onClick={() =>
                        requestPluginSheetOpen(
                          paneIdx,
                          slot.tabId,
                          pane.selectedItemPath || 'main',
                        )
                      }
                      className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
                    >
                      {showSheet ? t('shell.refreshDetailView') : t('shell.expandDetail')}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
RightPluginSlotPane.displayName = 'RightPluginSlotPane';

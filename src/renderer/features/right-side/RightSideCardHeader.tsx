import * as React from 'react';
import { ArrowLeft, ChevronsRight, Rows2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useBrowserStore } from '@/stores/browser.store';
import {
  getRightSideModuleMeta,
  useUiStore,
  type RightPaneState,
  type RightSidePluginSlot,
  type RightSideTabId,
} from '@/stores/ui.store';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';
import { RightModulePickerPopover } from './RightModulePickerPopover';
import { splitSheetItemPath } from './rightSideHelpers';

// ==============================
// 导出组件 Props 接口（内部子组件）
// ==============================

/**
 * {@link RightSideCardHeader} 组件属性。
 *
 * @internal
 */
export interface RightSideCardHeaderProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为上下分栏副面板）。 */
  paneIdx: 0 | 1;

  /** 当前面板运行时状态快照。 */
  pane: RightPaneState;

  /** 当前有效激活的标签页标识（内置模块、插件标签或 `null` 启动台）。 */
  effectiveActiveTab: RightSideTabId | null;

  /** 当前已注册且允许展示的插件槽位元信息数组。 */
  registeredPluginSlots: readonly RightSidePluginSlot[];

  /** 当前激活标签对应的插件槽位信息；若当前为内置模块或启动台则为 `null`。 */
  activePluginSlot: RightSidePluginSlot | null;

  /** 当前右侧卡片的实时计算宽度（像素），用于桌面端宽度徽章显示。 */
  cardWidth: number;

  /** 是否处于移动 Web 小屏模式（`< 768px`）。 */
  isMobileViewport: boolean;

  /** 是否处于移动全屏 Sheet 推进视图态（`isMobileViewport && pane.sheetOpen`）。 */
  isMobileFullscreenSheet: boolean;

  /** 绑定至 Sheet 分层标题区域 DOM 的 Ref，供 `RightSideCard` 原地驱动命令式局部模糊动效。 */
  headerTitleRef: React.RefObject<HTMLDivElement | null>;
}

// ==============================
// 导出组件实现（内部子组件）
// ==============================

/**
 * `[Renderer]` 右侧浮动卡片的顶部栏、可关闭模块标签栏与分层 Sheet 副标题栏。
 *
 * @internal
 *
 * @remarks
 * 根据运行视口与 Sheet 展开状态渲染两套标题结构：
 * - **移动全屏 Sheet 模式**：渲染含「返回列表」、文件名/目录双行标题及「关闭回对话」按钮的推进式顶栏；
 * - **标准桌面/移动列表模式**：渲染包含 `role="tablist"` 可横向滚动标签栏（支持内置模块与插件扩展标签）、
 *   实时宽度徽章 `[data-pane-badge]`、{@link RightModulePickerPopover} 模块选择器、上下分栏切换按钮（仅 `paneIdx === 0`）、
 *   桌面端收起 Sheet 按钮或移动端关闭面板按钮；
 * - **桌面 Sheet 分层副标题栏**：当桌面端展开 Sheet 时追加展示文件基名与父级目录路径条，在切换条目时通过
 *   `headerTitleRef` 独立播放 `<= 2.5px` 命令式瞬态模糊过渡。
 *
 * @param props - 组件属性 {@link RightSideCardHeaderProps}
 * @returns 头部与可选 Sheet 分层副标题栏片段
 */
export const RightSideCardHeader: React.FC<RightSideCardHeaderProps> = ({
  paneIdx,
  pane,
  effectiveActiveTab,
  registeredPluginSlots,
  activePluginSlot,
  cardWidth,
  isMobileViewport,
  isMobileFullscreenSheet,
  headerTitleRef,
}) => {
  const rightSplit = useUiStore((s) => s.rightSplit);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const closeTabInPane = useUiStore((s) => s.closeTabInPane);
  const openPluginInPane = useUiStore((s) => s.openPluginInPane);
  const closePluginTabInPane = useUiStore((s) => s.closePluginTabInPane);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const toggleRightSplit = useUiStore((s) => s.toggleRightSplit);

  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const browserActiveTab = useBrowserStore((s) => {
    const rec = s.byPane[paneKey];
    if (!rec.activeTabId) return null;
    return rec.tabs.find((t) => t.id === rec.activeTabId) ?? null;
  });
  const isBrowserTabActive = !activePluginSlot && pane.activeTab === 'browser';
  const splitItem = splitSheetItemPath(pane.selectedItemPath);
  const sheetFileName = isBrowserTabActive
    ? browserActiveTab?.navState?.title || browserActiveTab?.title || browserActiveTab?.url || '新标签页'
    : splitItem.fileName;
  const sheetDirPath = isBrowserTabActive
    ? browserActiveTab?.url && browserActiveTab.url !== sheetFileName
      ? browserActiveTab.url
      : ''
    : splitItem.dirPath;
  const sheetTitleFallback = activePluginSlot
    ? activePluginSlot.title
    : pane.activeTab
      ? getRightSideModuleMeta(pane.activeTab).label
      : '详情';

  return (
    <>
      {isMobileFullscreenSheet ? (
        <header
          data-pane-header={paneIdx}
          data-mobile-sheet-header={paneIdx}
          className="relative flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2.5"
        >
          <button
            type="button"
            data-mobile-sheet-back="true"
            onClick={() => collapsePaneSheet(paneIdx)}
            aria-label="返回列表"
            title="返回列表"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            <span>返回列表</span>
          </button>

          <div
            ref={headerTitleRef}
            data-sheet-header-title={paneIdx}
            className="min-w-0 flex-1 text-center"
          >
            <div className="truncate font-mono text-[12px] font-medium text-foreground">
              {sheetFileName || sheetTitleFallback}
            </div>
            {sheetDirPath ? (
              <div className="truncate font-mono text-[10px] text-muted-foreground">
                {sheetDirPath}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            data-mobile-sheet-close="true"
            onClick={() => setRightOpen(false)}
            aria-label="关闭回对话"
            title="关闭回对话"
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
      ) : (
        <header
          data-pane-header={paneIdx}
          className="relative flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5"
        >
          {/* 可横向滚动的可关闭模块与插件标签列表 */}
          <div
            role="tablist"
            aria-label={`右侧面板 ${paneIdx + 1} 标签栏`}
            className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          >
            {pane.openTabs.map((tabId) => {
              const meta = getRightSideModuleMeta(tabId);
              const isActive = effectiveActiveTab === tabId;
              return (
                <div
                  key={tabId}
                  className={cn(
                    'group inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[12.5px] tx-fast',
                    isActive
                      ? 'border-border bg-accent/85 font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => openModuleInPane(paneIdx, tabId)}
                    className="inline-flex items-center gap-1.5 cursor-pointer focus:outline-none"
                  >
                    <RightModuleIcon
                      moduleId={tabId}
                      className={cn('size-3.5 shrink-0', isActive ? 'text-primary' : '')}
                    />
                    <span className="whitespace-nowrap">{meta.label}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTabInPane(paneIdx, tabId);
                    }}
                    aria-label={`关闭 ${meta.label}`}
                    title={`关闭 ${meta.label}`}
                    className="ml-0.5 flex size-4 items-center justify-center rounded text-muted-foreground/80 tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            {pane.openPluginTabs.map((pluginTabId) => {
              const slot = rightSidePluginSlots[pluginTabId];
              if (!slot || !slot.register) return null;
              const isActive = effectiveActiveTab === pluginTabId;
              return (
                <div
                  key={pluginTabId}
                  data-plugin-tab={slot.pluginId}
                  className={cn(
                    'group inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[12.5px] tx-fast',
                    isActive
                      ? 'border-border bg-accent/85 font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => openPluginInPane(paneIdx, pluginTabId)}
                    className="inline-flex items-center gap-1.5 cursor-pointer focus:outline-none"
                  >
                    <RightPluginIcon
                      icon={slot.icon}
                      className={cn('size-3.5 shrink-0', isActive ? 'text-primary' : '')}
                    />
                    <span className="whitespace-nowrap">{slot.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closePluginTabInPane(paneIdx, pluginTabId);
                    }}
                    aria-label={`关闭 ${slot.title}`}
                    title={`关闭 ${slot.title}`}
                    className="ml-0.5 flex size-4 items-center justify-center rounded text-muted-foreground/80 tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* 右侧控制按钮组：宽度徽章 + 添加模块弹出菜单 + 分栏按钮 + 收起 Sheet / 移动端关闭 */}
          <div className="flex shrink-0 items-center gap-0.5">
            {!isMobileViewport ? (
              <span
                data-pane-badge="true"
                className={cn(
                  'px-1 font-mono text-[10.5px] tabular',
                  pane.sheetOpen ? 'font-medium text-primary' : 'text-muted-foreground/80',
                )}
              >
                {Math.round(cardWidth)}px
              </span>
            ) : null}

            <RightModulePickerPopover
              paneIdx={paneIdx}
              pane={pane}
              effectiveActiveTab={effectiveActiveTab}
              registeredPluginSlots={registeredPluginSlots}
            />

            {paneIdx === 0 && !isMobileViewport ? (
              <button
                type="button"
                onClick={() => toggleRightSplit()}
                aria-pressed={rightSplit}
                aria-label="上下一分二"
                title="上下一分二"
                className={cn(
                  'flex size-7 items-center justify-center rounded-md tx-fast cursor-pointer',
                  rightSplit
                    ? 'bg-accent text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <Rows2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {!isMobileViewport && pane.sheetOpen ? (
              <button
                type="button"
                onClick={() => collapsePaneSheet(paneIdx)}
                aria-label="收起详情"
                title="收起详情"
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ChevronsRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {isMobileViewport ? (
              <button
                type="button"
                data-mobile-right-close="true"
                onClick={() => setRightOpen(false)}
                aria-label="关闭回对话"
                title="关闭回对话"
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </header>
      )}

      {/* 桌面端 Sheet 展开后的分层文件名与父级目录路径条（切换条目时独立播放 <= 2.5px 模糊过渡） */}
      {!isMobileViewport && pane.sheetOpen ? (
        <div
          data-sheet-header-bar={paneIdx}
          className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 text-[11.5px]"
        >
          <div
            ref={headerTitleRef}
            data-sheet-header-title={paneIdx}
            className="flex min-w-0 items-baseline gap-2"
          >
            <span className="truncate font-mono font-medium text-foreground">
              {sheetFileName || sheetTitleFallback}
            </span>
            {sheetDirPath ? (
              <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                {sheetDirPath}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
};
RightSideCardHeader.displayName = 'RightSideCardHeader';

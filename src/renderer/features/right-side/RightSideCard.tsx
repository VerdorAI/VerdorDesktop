import * as React from 'react';
import { ArrowLeft, Check, ChevronsRight, Lock, Plus, Rows2, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PluginPaneContent } from '@/features/plugins/PluginPaneContent';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import {
  FLOATING_EDGE_GAP,
  PLUGIN_SHEET_WIDTH_RATIO_DEFAULT,
  RIGHT_BASE_WIDTH_MAX,
  RIGHT_MIN_WIDTH,
  RIGHT_SIDE_MODULES,
  getEffectiveActiveTab,
  getRightSideModuleMeta,
  useUiStore,
  type PluginTabId,
  type RightPaneState,
  type RightSideModuleId,
  type RightSidePluginSlot,
} from '@/stores/ui.store';
import { RightFilesPane } from './RightFilesPane';
import { RightGitPane } from './RightGitPane';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';
import { RightModuleLaunchpad } from './RightModuleLaunchpad';
import { RightPostDesignPane } from './RightPostDesignPane';
import {
  computePaneVerticalGeometry,
  computeRightCardWidth,
  shouldTriggerBlurTransition,
  shouldTriggerSheetItemContentBlur,
  splitSheetItemPath,
  type RightBlurTransitionSnapshot,
} from './rightSideHelpers';
import { useOutsideSheetCollapse } from './useOutsideSheetCollapse';

export interface RightSideCardProps {
  paneIdx: 0 | 1;
  viewportWidth: number;
  isNarrowViewport?: boolean;
  isMobileViewport?: boolean;
  className?: string;
}

interface RightPluginSlotPaneProps {
  paneIdx: 0 | 1;
  pane: RightPaneState;
  slot: RightSidePluginSlot;
  isMobileViewport: boolean;
  isSheetBodyBlurAnimating: boolean;
  onSheetBodyAnimationEnd: (event: React.AnimationEvent<HTMLDivElement>) => void;
}

/**
 * Standardized `ui.right_side@v1` plugin slot container shell (spec/0005 & design/0014 §4.1):
 * - Enforces `locked-compact` vs `sheet-on-select` / `sheet-on-open` layout contracts
 * - Supports layered Sheet body blur (`.sheet-body-blur-enter`) with static right-anchored list
 * - In mobile Web `< 768px`, hides the compact list completely when Sheet is open
 */
const RightPluginSlotPane: React.FC<RightPluginSlotPaneProps> = ({
  paneIdx,
  pane,
  slot,
  isMobileViewport,
  isSheetBodyBlurAnimating,
  onSheetBodyAnimationEnd,
}) => {
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const requestPluginSheetOpen = useUiStore((s) => s.requestPluginSheetOpen);
  const hasLivePlugin = usePluginStore((s) =>
    s.plugins.some((p) => p.pluginId === slot.pluginId),
  );

  const allowSheet = slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
  const showSheet = allowSheet && pane.sheetOpen;
  const hideCompactList = isMobileViewport && showSheet;
  const ratioPct = Math.round(
    (slot.sheet.defaultWidthRatio ?? PLUGIN_SHEET_WIDTH_RATIO_DEFAULT) * 100,
  );

  return (
    <div
      data-slot="right-plugin-pane"
      data-plugin-id={slot.pluginId}
      data-plugin-sheet-policy={slot.sheet.policy}
      data-plugin-locked-compact={allowSheet ? 'false' : 'true'}
      className="flex min-h-0 flex-1 overflow-hidden"
    >
      {showSheet ? (
        <div
          data-slot="right-plugin-sheet"
          data-sheet-detail-pane={paneIdx}
          onAnimationEnd={onSheetBodyAnimationEnd}
          className={cn(
            'flex min-w-0 flex-1 flex-col overflow-hidden bg-background',
            isSheetBodyBlurAnimating && 'sheet-body-blur-enter',
          )}
        >
          {!isMobileViewport ? (
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/35 px-3 text-[12px]">
              <div className="flex min-w-0 items-center gap-2">
                <RightPluginIcon icon={slot.icon} className="size-3.5 shrink-0 text-primary" />
                <span className="truncate font-medium text-foreground">{slot.title}</span>
                {pane.selectedItemPath ? (
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    · {pane.selectedItemPath}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => collapsePaneSheet(paneIdx)}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                title="收起详情"
                aria-label="收起详情"
              >
                <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <div
            data-plugin-view-slot="sheet"
            className="min-h-0 flex-1 overflow-y-auto p-4 text-[12.5px]"
          >
            {hasLivePlugin ? (
              <PluginPaneContent
                pluginId={slot.pluginId}
                slot="sheet"
                viewId={pane.selectedItemPath || 'main'}
              />
            ) : (
              <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-medium text-foreground">
                    {pane.selectedItemPath || `${slot.pluginId} 详情视图`}
                  </span>
                  <span className="rounded bg-primary/12 px-1.5 py-0.5 font-mono text-[10.5px] text-primary">
                    {slot.sheet.policy} · {ratioPct}%
                  </span>
                </div>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {slot.description ||
                    '此区域为插件 ui.right_side@v1 左侧 Sheet 详情宿位，支持声明式 SDUI 与沙箱 iframe 挂载。'}
                </p>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {!hideCompactList ? (
        <div
          data-slot="right-plugin-list"
          className={cn(
            'flex min-w-0 flex-col space-y-3 overflow-y-auto p-3.5',
            showSheet ? 'w-[280px] shrink-0 border-l border-border' : 'w-full flex-1',
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border bg-muted/45 px-3 py-2 text-[12px]">
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              <RightPluginIcon icon={slot.icon} className="size-3.5 shrink-0 text-primary" />
              <span className="truncate">{slot.title}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {!allowSheet ? (
                <Lock className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
              ) : null}
              <span>{allowSheet ? `Sheet · ${ratioPct}%` : '锁定紧凑'}</span>
            </span>
          </div>

          <div
            data-plugin-view-slot="compact"
            className="space-y-2.5 rounded-xl border border-dashed border-border bg-background/50 p-3.5 text-[12px]"
          >
            {hasLivePlugin ? (
              <PluginPaneContent pluginId={slot.pluginId} slot="compact" />
            ) : (
              <p className="leading-relaxed text-foreground/90">
                {slot.description || `已挂载插件扩展槽位（${slot.tabId}）。`}
              </p>
            )}
            {allowSheet ? (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  data-plugin-open-sheet-trigger={slot.pluginId}
                  onClick={() =>
                    requestPluginSheetOpen(
                      paneIdx,
                      slot.tabId,
                      pane.selectedItemPath || `${slot.pluginId}/overview`,
                    )
                  }
                  className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-primary/50 hover:text-primary"
                >
                  {showSheet ? '刷新详情视图' : '展开详情 Sheet'}
                </button>
              </div>
            ) : (
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                该插件声明为锁定紧凑（locked-compact），禁止展开 Sheet。
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};

/**
 * Single floating Right Side rounded card supporting:
 * - Dual-mode left-edge 6px drag handle (base synchronized corridor scaling vs Sheet overlay width)
 * - 3/4-screen adaptive Sheet width & `[0.45, 0.80]` plugin ratio clamping with custom width memory
 * - Dual-dimension horizontal + vertical (split full-height) spring transition (`.tx-sheet`)
 * - Layered transient Gaussian blur:
 *   - Whole-body `<= 3.5px` (`.right-blur-enter`) on Sheet toggle, Tab switch, or `fsViewMode` switch
 *   - Item-only switch while Sheet stays open: static right list (zero flicker), header `.sheet-header-blur-enter` (`<= 2.5px`), detail body `.sheet-body-blur-enter` (`<= 3px`)
 * - Mobile Web `< 768px` full-screen Sheet push view with back-to-list & close-to-chat navigation
 * - Outside-click (`mousedown`) Sheet collapse via `useOutsideSheetCollapse` (auto-disabled on mobile)
 * - Built-in modules + registered `ui.right_side@v1` plugin tabs & `+` extension menu
 */
export const RightSideCard: React.FC<RightSideCardProps> = ({
  paneIdx,
  viewportWidth,
  isNarrowViewport = false,
  isMobileViewport = false,
  className,
}) => {
  const pane = useUiStore((s) => s.panes[paneIdx]);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const rightSplit = useUiStore((s) => s.rightSplit);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);

  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const setRightBaseWidth = useUiStore((s) => s.setRightBaseWidth);
  const setPaneSheetWidth = useUiStore((s) => s.setPaneSheetWidth);
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const closeTabInPane = useUiStore((s) => s.closeTabInPane);
  const openPluginInPane = useUiStore((s) => s.openPluginInPane);
  const closePluginTabInPane = useUiStore((s) => s.closePluginTabInPane);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const toggleRightSplit = useUiStore((s) => s.toggleRightSplit);
  const adjustPopoverOpenCount = useUiStore((s) => s.adjustPopoverOpenCount);

  const cardRef = React.useRef<HTMLElement | null>(null);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const headerTitleRef = React.useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = React.useRef<(() => void) | null>(null);
  const popoverCountedRef = React.useRef(false);

  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [isBlurAnimating, setIsBlurAnimating] = React.useState(false);
  const isBlurAnimatingRef = React.useRef(false);
  isBlurAnimatingRef.current = isBlurAnimating;

  const [isSheetHeaderBlurAnimating, setIsSheetHeaderBlurAnimating] = React.useState(false);
  const [isSheetBodyBlurAnimating, setIsSheetBodyBlurAnimating] = React.useState(false);
  const isSheetHeaderBlurRef = React.useRef(false);
  isSheetHeaderBlurRef.current = isSheetHeaderBlurAnimating;

  const effectiveActiveTab = getEffectiveActiveTab(pane);

  const registeredPluginSlots = React.useMemo(
    () => Object.values(rightSidePluginSlots).filter((slot) => slot.register),
    [rightSidePluginSlots],
  );

  const activePluginSlot: RightSidePluginSlot | null = React.useMemo(() => {
    if (!pane.activePluginTabId) return null;
    const slot = rightSidePluginSlots[pane.activePluginTabId];
    return slot && slot.register ? slot : null;
  }, [pane.activePluginTabId, rightSidePluginSlots]);

  const effectiveViewportWidth =
    viewportWidth > 0
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1440;

  const { cardWidth, sheetMax } = computeRightCardWidth({
    viewportWidth: effectiveViewportWidth,
    sidebarOpen: isNarrowViewport ? false : sidebarOpen,
    sidebarWidth,
    rightBaseWidth,
    sheetOpen: pane.sheetOpen,
    customSheetWidth: pane.customSheetWidth,
    activePluginSlot,
  });

  const verticalGeometry = isMobileViewport
    ? { top: '0px', height: '100%', zIndex: pane.sheetOpen ? 25 : 20 }
    : computePaneVerticalGeometry({
        paneIdx,
        rightSplit,
        splitRatio,
        sheetOpen: pane.sheetOpen,
      });

  // Automatically collapse Sheet when clicking outside the card (disabled in mobile Web `< 768px`)
  const handleCollapse = React.useCallback(() => {
    collapsePaneSheet(paneIdx);
  }, [collapsePaneSheet, paneIdx]);

  useOutsideSheetCollapse({
    cardRef,
    sheetOpen: pane.sheetOpen,
    onCollapse: handleCollapse,
    disabled: isMobileViewport,
  });

  // Sync `+` Popover open count into ui.store so native WebContentsView receives occlusion signals
  const handlePickerOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setPickerOpen(nextOpen);
      if (nextOpen && !popoverCountedRef.current) {
        popoverCountedRef.current = true;
        adjustPopoverOpenCount(1);
      } else if (!nextOpen && popoverCountedRef.current) {
        popoverCountedRef.current = false;
        adjustPopoverOpenCount(-1);
      }
    },
    [adjustPopoverOpenCount],
  );

  React.useEffect(() => {
    return () => {
      if (popoverCountedRef.current) {
        popoverCountedRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  // Layered transient Gaussian blur controller (design/0008 §1):
  // 1) Whole-body <= 3.5px on Sheet toggle / Tab switch / fsViewMode switch
  // 2) Item-only switch while Sheet remains open: static right list, header <= 2.5px + left detail <= 3px
  const prevSnapshotRef = React.useRef<RightBlurTransitionSnapshot | null>(null);

  React.useEffect(() => {
    const currentSnapshot: RightBlurTransitionSnapshot = {
      sheetOpen: pane.sheetOpen,
      activeTab: effectiveActiveTab,
      fsViewMode: pane.fsViewMode,
      selectedItemPath: pane.selectedItemPath,
    };

    const shouldWholeBlur = shouldTriggerBlurTransition(prevSnapshotRef.current, currentSnapshot);
    const shouldItemBlur = shouldTriggerSheetItemContentBlur(
      prevSnapshotRef.current,
      currentSnapshot,
    );
    prevSnapshotRef.current = currentSnapshot;

    if (resolvedMotionMode === 'off') {
      return;
    }

    if (shouldWholeBlur) {
      setIsSheetHeaderBlurAnimating(false);
      setIsSheetBodyBlurAnimating(false);

      const bodyEl = bodyRef.current;
      if (bodyEl && isBlurAnimatingRef.current) {
        bodyEl.classList.remove('right-blur-enter');
        void bodyEl.offsetWidth;
        bodyEl.classList.add('right-blur-enter');
      } else {
        setIsBlurAnimating(true);
      }

      const fallbackTimer = setTimeout(() => {
        setIsBlurAnimating(false);
      }, 360);
      return () => clearTimeout(fallbackTimer);
    }

    if (shouldItemBlur) {
      const headerEl = headerTitleRef.current;
      if (headerEl && isSheetHeaderBlurRef.current) {
        headerEl.classList.remove('sheet-header-blur-enter');
        void headerEl.offsetWidth;
        headerEl.classList.add('sheet-header-blur-enter');
      } else {
        setIsSheetHeaderBlurAnimating(true);
      }
      setIsSheetBodyBlurAnimating(true);

      const fallbackTimer = setTimeout(() => {
        setIsSheetHeaderBlurAnimating(false);
        setIsSheetBodyBlurAnimating(false);
      }, 300);
      return () => clearTimeout(fallbackTimer);
    }
  }, [
    pane.sheetOpen,
    effectiveActiveTab,
    pane.fsViewMode,
    pane.selectedItemPath,
    resolvedMotionMode,
  ]);

  // Apply `.sheet-body-blur-enter` precisely to built-in left Sheet detail surfaces without blurring right-anchored lists
  React.useEffect(() => {
    if (!isSheetBodyBlurAnimating || resolvedMotionMode === 'off') {
      return;
    }
    const detailEl = bodyRef.current?.querySelector<HTMLElement>(
      '[data-slot="right-git-sheet"], [data-slot="right-files-sheet"]',
    );
    if (!detailEl) {
      return;
    }

    detailEl.classList.remove('sheet-body-blur-enter');
    void detailEl.offsetWidth;
    detailEl.classList.add('sheet-body-blur-enter');

    const handleAnimEnd = (event: AnimationEvent) => {
      if (event.target === detailEl) {
        detailEl.classList.remove('sheet-body-blur-enter');
        setIsSheetBodyBlurAnimating(false);
      }
    };
    detailEl.addEventListener('animationend', handleAnimEnd);
    return () => {
      detailEl.removeEventListener('animationend', handleAnimEnd);
      detailEl.classList.remove('sheet-body-blur-enter');
    };
  }, [isSheetBodyBlurAnimating, pane.selectedItemPath, resolvedMotionMode]);

  React.useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  // Dual-mode left-edge 6px drag handle
  const handleResizeMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isMobileViewport) return;
    event.preventDefault();
    event.stopPropagation();

    dragCleanupRef.current?.();
    document.body.classList.add('resizing-col');
    useUiStore.getState().setRightDragging(true);

    const isSheetDrag = pane.sheetOpen;
    const handleMouseMove = (moveEvent: MouseEvent) => {
      const vw =
        typeof window !== 'undefined' && window.innerWidth > 0
          ? window.innerWidth
          : effectiveViewportWidth;
      const rawTarget = vw - moveEvent.clientX - FLOATING_EDGE_GAP;

      if (isSheetDrag) {
        // Mode B: Resize Sheet width freely within [RIGHT_MIN_WIDTH, sheetMax] without pushing Left Side
        const clamped = Math.max(RIGHT_MIN_WIDTH, Math.min(sheetMax, Math.round(rawTarget)));
        setPaneSheetWidth(paneIdx, clamped);
      } else {
        // Mode A: Resize base width (>= 340px), synchronously resizing underlying Left Side corridor
        const maxBase = Math.max(RIGHT_MIN_WIDTH, Math.min(RIGHT_BASE_WIDTH_MAX, sheetMax));
        const clamped = Math.max(RIGHT_MIN_WIDTH, Math.min(maxBase, Math.round(rawTarget)));
        setRightBaseWidth(clamped);
      }
    };

    const cleanup = () => {
      document.body.classList.remove('resizing-col');
      useUiStore.getState().setRightDragging(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const handleOpenModuleFromMenu = (moduleId: RightSideModuleId) => {
    openModuleInPane(paneIdx, moduleId);
    handlePickerOpenChange(false);
  };

  const handleOpenPluginFromMenu = (pluginTabId: PluginTabId) => {
    openPluginInPane(paneIdx, pluginTabId);
    handlePickerOpenChange(false);
  };

  const handleBodyAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      setIsBlurAnimating(false);
    }
  };

  const handleSheetHeaderAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      setIsSheetHeaderBlurAnimating(false);
    }
  };

  const handleSheetBodyAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      setIsSheetBodyBlurAnimating(false);
    }
  };

  const resizeTitle = pane.sheetOpen
    ? `自由拖拽调整 Sheet 宽度（上限 ${sheetMax}px，不挤压主画布）`
    : `拖拽同步缩放 Left Side 与 Right Side 基础宽度（最小锁定 ${RIGHT_MIN_WIDTH}px）`;

  const { fileName: sheetFileName, dirPath: sheetDirPath } = splitSheetItemPath(
    pane.selectedItemPath,
  );
  const sheetTitleFallback = activePluginSlot
    ? activePluginSlot.title
    : pane.activeTab
      ? getRightSideModuleMeta(pane.activeTab).label
      : '详情';

  const isMobileFullscreenSheet = isMobileViewport && pane.sheetOpen;

  return (
    <aside
      ref={cardRef}
      data-slot="right-side-card"
      data-pane-card={paneIdx}
      data-sheet-open={pane.sheetOpen ? 'true' : 'false'}
      data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
      data-mobile-sheet-fullscreen={isMobileFullscreenSheet ? 'true' : 'false'}
      className={cn(
        'contain-panel tx-sheet absolute right-0 flex flex-col overflow-hidden bg-card text-card-foreground',
        isMobileViewport
          ? 'inset-0 rounded-none border-0'
          : 'rounded-2xl border border-border',
        className,
      )}
      style={{
        top: verticalGeometry.top,
        height: verticalGeometry.height,
        width: isMobileViewport ? '100%' : `${cardWidth}px`,
        zIndex: verticalGeometry.zIndex,
        boxShadow: isMobileViewport
          ? 'none'
          : pane.sheetOpen
            ? 'var(--shadow-sheet-panel)'
            : 'var(--shadow-float-panel)',
      }}
    >
      {/* Left-edge 6px dual-mode drag handle (hidden in mobile Web `< 768px`) */}
      {!isMobileViewport ? (
        <div
          data-pane-resize="true"
          data-pane-idx={paneIdx}
          role="separator"
          aria-orientation="vertical"
          aria-label={pane.sheetOpen ? '调整详情 Sheet 宽度' : '调整右侧面板基础宽度'}
          title={resizeTitle}
          onMouseDown={handleResizeMouseDown}
          className="group absolute left-0 top-3 bottom-3 z-20 flex w-[6px] cursor-col-resize items-center justify-start pl-[1px]"
        >
          <div className="h-14 w-1 rounded-full bg-transparent tx-fast group-hover:bg-primary/60" />
        </div>
      ) : null}

      {/* Mobile full-screen Sheet pushed header vs standard Tab header */}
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
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            <span>返回列表</span>
          </button>

          <div
            ref={headerTitleRef}
            data-sheet-header-title={paneIdx}
            onAnimationEnd={handleSheetHeaderAnimationEnd}
            className={cn(
              'min-w-0 flex-1 text-center',
              isSheetHeaderBlurAnimating && 'sheet-header-blur-enter',
            )}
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
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
      ) : (
        <header
          data-pane-header={paneIdx}
          className="relative flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5"
        >
          {/* Scrollable closable tab list (built-in modules + registered plugins) */}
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
                    'group inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[12.5px] tx-fast',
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
                    'group inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[12.5px] tx-fast',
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

          {/* Right controls: live width badge + add module popover + split toggle + sheet collapse / mobile close */}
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

            <Popover open={pickerOpen} onOpenChange={handlePickerOpenChange}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="添加或切换模块"
                  aria-haspopup="menu"
                  aria-expanded={pickerOpen}
                  title="打开协作模块"
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                role="menu"
                aria-label="选择右侧模块"
                className="popover-glass z-[var(--z-popover)] w-56 rounded-xl border border-border p-1.5"
              >
                <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  打开协作模块
                </div>
                <div className="space-y-0.5">
                  {RIGHT_SIDE_MODULES.map((mod) => {
                    const isOpen = pane.openTabs.includes(mod.id);
                    const isActive = effectiveActiveTab === mod.id;
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        role="menuitem"
                        onClick={() => handleOpenModuleFromMenu(mod.id)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer',
                          isActive
                            ? 'bg-accent font-medium text-foreground'
                            : 'text-foreground/90 hover:bg-accent/65',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <RightModuleIcon
                            moduleId={mod.id}
                            className={cn(
                              'size-3.5 shrink-0',
                              isActive ? 'text-primary' : 'text-muted-foreground',
                            )}
                          />
                          <span className="truncate">{mod.label}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="text-[10px] text-muted-foreground">
                            {mod.policy === 'sheet-on-select' ? 'Sheet' : '紧凑'}
                          </span>
                          {isOpen ? (
                            <Check
                              className="size-3.5 text-primary"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {registeredPluginSlots.length > 0 ? (
                  <div
                    data-slot="right-menu-extensions"
                    className="mt-1.5 border-t border-border pt-1.5"
                  >
                    <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                      扩展
                    </div>
                    <div className="space-y-0.5">
                      {registeredPluginSlots.map((slot) => {
                        const isOpen = pane.openPluginTabs.includes(slot.tabId);
                        const isActive = effectiveActiveTab === slot.tabId;
                        const isSheetCapable =
                          slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
                        return (
                          <button
                            key={slot.tabId}
                            type="button"
                            role="menuitem"
                            data-menu-plugin-id={slot.pluginId}
                            onClick={() => handleOpenPluginFromMenu(slot.tabId)}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer',
                              isActive
                                ? 'bg-accent font-medium text-foreground'
                                : 'text-foreground/90 hover:bg-accent/65',
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <RightPluginIcon
                                icon={slot.icon}
                                className={cn(
                                  'size-3.5 shrink-0',
                                  isActive ? 'text-primary' : 'text-muted-foreground',
                                )}
                              />
                              <span className="truncate">{slot.title}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <span className="text-[10px] text-muted-foreground">
                                {isSheetCapable ? 'Sheet' : '紧凑'}
                              </span>
                              {isOpen ? (
                                <Check
                                  className="size-3.5 text-primary"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </PopoverContent>
            </Popover>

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

      {/* Desktop Sheet layered filename/path bar (plays top-down <= 2.5px `.sheet-header-blur-enter` on item switches) */}
      {!isMobileViewport && pane.sheetOpen ? (
        <div
          data-sheet-header-bar={paneIdx}
          className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 text-[11.5px]"
        >
          <div
            ref={headerTitleRef}
            data-sheet-header-title={paneIdx}
            onAnimationEnd={handleSheetHeaderAnimationEnd}
            className={cn(
              'flex min-w-0 items-baseline gap-2',
              isSheetHeaderBlurAnimating && 'sheet-header-blur-enter',
            )}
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

      {/* Card Body with whole-body <= 3.5px blur on mode transitions & zero right-list flicker on item switches */}
      <div
        ref={bodyRef}
        data-pane-body={paneIdx}
        data-sheet-item-blur={isSheetBodyBlurAnimating ? 'true' : 'false'}
        onAnimationEnd={handleBodyAnimationEnd}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden',
          isBlurAnimating && 'right-blur-enter',
          isMobileFullscreenSheet &&
            '[&_[data-slot=right-git-list]]:hidden [&_[data-slot=right-files-list]]:hidden',
        )}
      >
        {effectiveActiveTab === null ? (
          <RightModuleLaunchpad paneIdx={paneIdx} />
        ) : activePluginSlot ? (
          <RightPluginSlotPane
            paneIdx={paneIdx}
            pane={pane}
            slot={activePluginSlot}
            isMobileViewport={isMobileViewport}
            isSheetBodyBlurAnimating={isSheetBodyBlurAnimating}
            onSheetBodyAnimationEnd={handleSheetBodyAnimationEnd}
          />
        ) : pane.activeTab === 'git' ? (
          <RightGitPane paneIdx={paneIdx} pane={pane} />
        ) : pane.activeTab === 'files' ? (
          <RightFilesPane paneIdx={paneIdx} pane={pane} />
        ) : pane.activeTab ? (
          <RightPostDesignPane moduleId={pane.activeTab} />
        ) : (
          <RightModuleLaunchpad paneIdx={paneIdx} />
        )}
      </div>
    </aside>
  );
};
RightSideCard.displayName = 'RightSideCard';

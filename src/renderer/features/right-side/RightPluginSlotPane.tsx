/**
 * `[Renderer]` 标准化 `ui.right_side@v1` 右侧插件槽位容器与语境导航轨壳层。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0078`（v2.1）、`design/0091`、`spec/0005` 与 `spec/0008`；
 * 负责 `locked-compact` / `sheet-on-select` 策略分流、`edge` 全出血两栏语境导航、0ms 乐观展开与独立窗口弹离。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { ArrowLeft, ChevronsRight, ExternalLink, RefreshCw } from 'lucide-react';
import type { PluginViewNodeDto } from '@shared/types/index';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { PluginPaneContent } from '@/features/plugins/PluginPaneContent';
import { useActivePluginDaemonKey } from '@/features/plugins/sdui/primitives/context';
import { useEffectivePluginScope } from '@/features/plugins/sdui/primitives/effectivePluginScope';
import { useSduiBlurTransition } from '@/features/plugins/sdui/primitives/SduiBlurTransition';
import { evaluateSafeBool } from '@/features/plugins/sdui/safeExpr';
import { parseSduiProps } from '@/features/plugins/sdui/sduiStyles';
import { buildPluginViewCacheKey } from '@/features/plugins/sdui/viewCache';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount } from '@/lib/asyncRender';
import {
  cancelElementMotion,
  clearInlineMotionFilter,
  createTransientBlurPreset,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import {
  PLUGIN_RAIL_WIDTH_DEFAULT,
  PLUGIN_RAIL_WIDTH_MAX,
  PLUGIN_RAIL_WIDTH_MIN,
  useUiStore,
  type RightPaneState,
  type RightSidePluginSlot,
} from '@/stores/ui.store';
import { RightPluginIcon } from './RightModuleIcon';
import { RightPluginViewTabList } from './RightPluginViewTabList';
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

  /** 当前插件槽位是否处于真实可见态（综合右侧栏展开、Keep-Alive 活动态与退场动画，缺省 `true`）。 */
  isSlotVisible?: boolean;
}

/**
 * 探测当前激活的 Sheet 视图树中是否存在可见的镜像双栏 `git_graph` 原语（零插件 ID 特判）：
 * 当命中时，由该 `git_graph` 统一接管左右两栏（左侧提交信息表 + 右侧 `:rail` 顶栏与泳道图/短哈希），
 * 1:1 对齐原生 `RightGitPane` 历史镜像双栏工艺，避免右侧再叠一层空轨。
 */
function hasActiveMirroredGitGraph(
  node: PluginViewNodeDto | null | undefined,
  state: Record<string, unknown>,
): boolean {
  if (!node) return false;
  if (!evaluateSafeBool(node.visibleWhen, state, true)) return false;
  if (node.kind === 'git_graph') {
    const parsed = parseSduiProps(node.propsJson);
    return parsed.mode === 'mirrored';
  }
  for (const ch of node.children ?? []) {
    if (hasActiveMirroredGitGraph(ch, state)) return true;
  }
  return false;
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
 * 承接 `design/0008`、`design/0078` 与 `spec/0005` / `spec/0008`：
 * - **策略约束**：严格区分紧凑锁定与按需展开策略，在按需选择展开策略或 `chromeMode: 'edge'` 下
 *   默认保持紧凑单列且不渲染底部冗余展开按钮；
 * - **全出血无框与严格两栏语境导航（`chromeMode: 'edge'`）**：去除宿主默认 `p-3` / `p-4` 外边距与重复的
 *   二级 `h-10` 顶栏（顶栏收起统一由卡片头承载），并在展开非 `main` 详情 Sheet 时，以左侧 `flex-1`
 *   全出血主画幅配对右侧 `280px` `${sheetViewId}:rail` 语境导航轨（共享同一份 `localViewState`，未实现 `:rail` 时优雅回退 `main`）；
 * - **0ms 乐观展开**：当缓存视图或乐观快照已就绪时跳过延迟骨架门控，并行发起视图与切片拉取。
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
  isSlotVisible = true,
}) => {
  const { t } = useAppTranslation('rightSide');
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const closePluginTabInPane = useUiStore((s) => s.closePluginTabInPane);
  const pushToast = useUiStore((s) => s.pushToast);
  const requestPluginSheetOpen = useUiStore((s) => s.requestPluginSheetOpen);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const pluginRailWidthPx = useUiStore((s) => s.pluginRailWidthPx);
  const setPluginRailWidthPx = useUiStore((s) => s.setPluginRailWidthPx);
  const resetPluginRailWidthPx = useUiStore((s) => s.resetPluginRailWidthPx);
  const paneRootRef = React.useRef<HTMLDivElement | null>(null);
  const [dragRailWidthPx, setDragRailWidthPx] = React.useState<number | null>(null);
  const railDragCleanupRef = React.useRef<(() => void) | null>(null);
  const {
    workspaceRoot,
    sessionId: activeSessionId,
    repoIds,
    workspaceScope,
  } = useEffectivePluginScope();
  const daemonKey = useActivePluginDaemonKey();
  const [narrowRefreshing, setNarrowRefreshing] = React.useState(false);
  const narrowRefreshingRef = React.useRef(false);
  const mountedRef = React.useRef(true);

  React.useEffect(
    () => () => {
      mountedRef.current = false;
      railDragCleanupRef.current?.();
      railDragCleanupRef.current = null;
    },
    [],
  );

  const livePlugin = usePluginStore(
    (s) => s.plugins.find((p) => p.pluginId === slot.pluginId) ?? null,
  );
  const hasLivePlugin = Boolean(livePlugin);
  const popOutBlueprint = React.useMemo(() => {
    if (!livePlugin || !livePlugin.enabled || !livePlugin.trusted) return null;
    if (!livePlugin.abilitiesProvides.includes('ui.window@v1')) return null;
    return (
      livePlugin.windows?.find((w) => w.preset === 'panel' && w.allowPopOutFromTab) ?? null
    );
  }, [livePlugin]);
  const handlePopOutFromSheet = React.useCallback(async () => {
    if (!livePlugin || !popOutBlueprint) return;
    const res = await usePluginStore.getState().popOutPluginTab({
      pluginId: livePlugin.pluginId,
      pluginDisplayName: livePlugin.displayName || slot.title,
      pluginIcon: popOutBlueprint.icon || slot.icon,
      workspaceRoot: livePlugin.workspaceRoot || workspaceRoot,
      windowKey: popOutBlueprint.windowKey,
      blueprint: popOutBlueprint,
      title: popOutBlueprint.title || slot.title,
      uiMode: popOutBlueprint.uiMode,
      viewId: (pane.selectedItemPath && pane.selectedItemPath !== 'main'
        ? pane.selectedItemPath
        : popOutBlueprint.viewId) || 'main',
      entry: popOutBlueprint.entry,
      grantedPermissions: livePlugin.grantedPermissions,
    });
    if (res.ok) {
      closePluginTabInPane(paneIdx, slot.tabId);
    } else {
      pushToast(t('shell.popOutToWindowFailed'), 'warning');
    }
  }, [
    closePluginTabInPane,
    livePlugin,
    pane.selectedItemPath,
    paneIdx,
    popOutBlueprint,
    pushToast,
    slot.icon,
    slot.tabId,
    slot.title,
    t,
    workspaceRoot,
  ]);
  const rawSelectedViewId = (pane.selectedItemPath ?? '').trim();
  const hasSelectedDetail = Boolean(rawSelectedViewId && rawSelectedViewId !== 'main');
  const sheetViewId = hasSelectedDetail ? rawSelectedViewId : 'main';
  const scopedSheetKey = buildPluginViewCacheKey({
    nodeKey: daemonKey,
    workspaceScope,
    pluginId: slot.pluginId,
    viewId: sheetViewId,
    slot: 'sheet',
  });
  const compatSheetKey = buildPluginViewCacheKey(slot.pluginId, sheetViewId, 'sheet');
  const sheetCachedEntry = usePluginStore(
    (s) =>
      s.views[scopedSheetKey] ??
      (workspaceScope === '__global__' ? s.views[compatSheetKey] : undefined),
  );
  const scopedCompactKey = buildPluginViewCacheKey({
    nodeKey: daemonKey,
    workspaceScope,
    pluginId: slot.pluginId,
    viewId: 'main',
    slot: 'compact',
  });
  const compatCompactKey = buildPluginViewCacheKey(slot.pluginId, 'main', 'compact');
  const compactCachedEntry = usePluginStore(
    (s) =>
      s.views[scopedCompactKey] ??
      (workspaceScope === '__global__' ? s.views[compatCompactKey] : undefined),
  );
  const optimisticSheet = usePluginStore(
    (s) => s.optimisticSheetByPlugin[slot.pluginId] ?? null,
  );

  const sheetDoc = sheetCachedEntry?.document;
  const sheetDocTitle = sheetDoc?.title ?? '';
  const isEdgeChrome =
    slot.chromeMode === 'edge' ||
    sheetDoc?.chromeMode === 'edge' ||
    compactCachedEntry?.document.chromeMode === 'edge';

  const { contentReady: expandContentReady } = useSheetExpandPhaseContext();
  const sheetViewKey = `${slot.pluginId}::${sheetViewId}`;
  const canImmediateMountSheet = Boolean(sheetCachedEntry || optimisticSheet || isEdgeChrome);
  const sheetViewReady = useDeferredMount(sheetViewKey, {
    immediate: canImmediateMountSheet,
  });
  const contentReady = canImmediateMountSheet || (expandContentReady && sheetViewReady);

  const sheetRef = React.useRef<HTMLDivElement | null>(null);
  const sheetPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: 3,
        yPx: 0,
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
  const showContextualRail = showSheet && isEdgeChrome && hasSelectedDetail;
  const [railFellBackToMain, setRailFellBackToMain] = React.useState(false);
  const [compactSubView, setCompactSubView] = React.useState<'browse' | 'tabs'>('browse');

  React.useEffect(() => {
    setRailFellBackToMain(false);
  }, [sheetViewId, showContextualRail]);

  // 展开详情 Sheet 时顶部横向标签栏恢复可见，紧凑栏自动回到主列表视图
  React.useEffect(() => {
    if (showSheet) {
      setCompactSubView('browse');
    }
  }, [showSheet]);

  const visiblePluginViewTabs = React.useMemo(
    () => (pane.openPluginViewTabs ?? []).filter((tab) => tab.pluginId === slot.pluginId),
    [pane.openPluginViewTabs, slot.pluginId],
  );
  const showCollapsedModeSwitcher =
    !showSheet && allowSheet && isEdgeChrome && hasLivePlugin;
  const compactToolbarSwitcher = React.useMemo(() => {
    if (!showCollapsedModeSwitcher) return undefined;
    const tabsCount = visiblePluginViewTabs.length;
    return (
      <SegmentedControl<'browse' | 'tabs'>
        value={compactSubView}
        onChange={setCompactSubView}
        ariaLabel={t('shell.pluginCompactModeAria')}
        role="tablist"
        tone="default"
        size="xs"
        layout="inline"
        dataSlot="right-plugin-compact-mode-switch"
        className="shrink-0 flex-nowrap"
        options={[
          {
            value: 'browse',
            label: slot.title,
            dataAttributes: { 'data-plugin-compact-mode': 'browse' },
          },
          {
            value: 'tabs',
            label:
              tabsCount > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <span>{t('shell.pluginCompactTabsSegment')}</span>
                  <span className="font-mono text-[10px] opacity-70 tabular-nums">
                    {tabsCount}
                  </span>
                </span>
              ) : (
                t('shell.pluginCompactTabsSegment')
              ),
            dataAttributes: { 'data-plugin-compact-mode': 'tabs' },
          },
        ]}
      />
    );
  }, [compactSubView, showCollapsedModeSwitcher, slot.title, t, visiblePluginViewTabs.length]);

  const compactTabsOverlay =
    showCollapsedModeSwitcher && compactSubView === 'tabs' ? (
      <RightPluginViewTabList
        paneIdx={paneIdx}
        slot={slot}
        tabs={visiblePluginViewTabs}
        isMobileViewport={isMobileViewport}
      />
    ) : null;

  const isUnifiedMirroredSplit = React.useMemo(
    () =>
      Boolean(
        showSheet &&
          showContextualRail &&
          !railFellBackToMain &&
          !hideCompactList &&
          hasLivePlugin &&
          hasActiveMirroredGitGraph(sheetDoc?.root ?? undefined, sheetCachedEntry?.state ?? {}),
      ),
    [
      hasLivePlugin,
      hideCompactList,
      railFellBackToMain,
      sheetCachedEntry?.state,
      sheetDoc?.root,
      showContextualRail,
      showSheet,
    ],
  );

  const mirroredSplitRightHeader = React.useMemo(() => {
    if (!isUnifiedMirroredSplit) return undefined;
    return (
      <PluginPaneContent
        key={`rail-header:${sheetViewId}`}
        pluginId={slot.pluginId}
        slot="compact"
        viewId={`${sheetViewId}:rail`}
        sharedStateViewId={sheetViewId}
        paneIdx={paneIdx}
        edgeChrome
        isSlotVisible={isSlotVisible && showSheet}
        railHeaderOnly
      />
    );
  }, [isSlotVisible, isUnifiedMirroredSplit, paneIdx, sheetViewId, showSheet, slot.pluginId]);

  const isResizingRail = dragRailWidthPx !== null;
  const canResizeRail = showSheet && !hideCompactList && !isMobileViewport;
  const defaultRailWidthPx = isEdgeChrome ? PLUGIN_RAIL_WIDTH_DEFAULT : 292;
  const resolveRailMaxWidth = React.useCallback(() => {
    const paneWidth = paneRootRef.current?.getBoundingClientRect().width ?? 0;
    if (paneWidth <= 0) return PLUGIN_RAIL_WIDTH_MAX;
    return Math.max(
      PLUGIN_RAIL_WIDTH_MIN,
      Math.min(PLUGIN_RAIL_WIDTH_MAX, Math.floor(paneWidth - 360)),
    );
  }, []);
  const effectiveRailWidthPx = Math.max(
    PLUGIN_RAIL_WIDTH_MIN,
    Math.min(
      PLUGIN_RAIL_WIDTH_MAX,
      dragRailWidthPx ??
        (pluginRailWidthPx !== PLUGIN_RAIL_WIDTH_DEFAULT
          ? pluginRailWidthPx
          : defaultRailWidthPx),
    ),
  );

  const handleRailResizeMouseDown = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !canResizeRail) return;
      event.preventDefault();
      railDragCleanupRef.current?.();

      const startX = event.clientX;
      const startWidth = effectiveRailWidthPx;
      const maxWidth = resolveRailMaxWidth();
      let latestWidth = startWidth;
      setDragRailWidthPx(startWidth);

      const onMouseMove = (moveEvent: MouseEvent) => {
        const delta = startX - moveEvent.clientX;
        latestWidth = Math.max(
          PLUGIN_RAIL_WIDTH_MIN,
          Math.min(maxWidth, Math.round(startWidth + delta)),
        );
        setDragRailWidthPx(latestWidth);
      };

      const finish = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('blur', finish);
        railDragCleanupRef.current = null;
        if (mountedRef.current) {
          setDragRailWidthPx(null);
        }
        setPluginRailWidthPx(latestWidth, { persist: true });
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', finish);
      window.addEventListener('blur', finish);
      railDragCleanupRef.current = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('blur', finish);
      };
    },
    [canResizeRail, effectiveRailWidthPx, resolveRailMaxWidth, setPluginRailWidthPx],
  );

  const handleRailResizeDoubleClick = React.useCallback(() => {
    resetPluginRailWidthPx();
  }, [resetPluginRailWidthPx]);

  const handleRailResizeKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!canResizeRail) return;
      if (event.key === 'Home') {
        event.preventDefault();
        resetPluginRailWidthPx();
        return;
      }
      const delta =
        event.key === 'ArrowLeft' ? 16 : event.key === 'ArrowRight' ? -16 : 0;
      if (delta === 0) return;
      event.preventDefault();
      const maxWidth = resolveRailMaxWidth();
      const nextWidth = Math.max(
        PLUGIN_RAIL_WIDTH_MIN,
        Math.min(maxWidth, effectiveRailWidthPx + delta),
      );
      setPluginRailWidthPx(nextWidth, { persist: true });
    },
    [
      canResizeRail,
      effectiveRailWidthPx,
      resetPluginRailWidthPx,
      resolveRailMaxWidth,
      setPluginRailWidthPx,
    ],
  );

  const requiresSelectionForDetail = isEdgeChrome || slot.sheet.policy === 'sheet-on-select';
  const showEmptySheetState =
    showSheet && hasLivePlugin && requiresSelectionForDetail && !hasSelectedDetail;
  const showInlineCloseButton =
    !isMobileViewport &&
    inlineDetail &&
    hasSelectedDetail &&
    (!isEdgeChrome || railFellBackToMain);
  const showLegacyExpandTrigger =
    allowSheet && !showSheet && !isEdgeChrome && slot.sheet.policy !== 'sheet-on-select';
  const showNarrowSheetBar = hideCompactList && showSheet && hasLivePlugin;

  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const shouldSpinNarrowRefresh = narrowRefreshing && effectiveMotionMode === 'full';

  // 右侧语境轨在主列表与实体语境轨之间切换（含跨实体 Tab 切轨与回退主列表）时触发局部瞬态高斯模糊，消除硬闪。
  const railTransitionKey = hasLivePlugin
    ? showContextualRail
      ? railFellBackToMain
        ? 'compact:main'
        : `rail:${sheetViewId}`
      : 'compact:main'
    : 'compact:fallback';
  const railBlurRef = useSduiBlurTransition<HTMLDivElement>(railTransitionKey, {
    enabled: !hideCompactList,
    radiusPx: 2.6,
    yPx: 0,
    fromOpacity: 0.34,
    durationMs: 200,
  });

  // 左侧详情槽位在空态/准备态与实时视图之间切态时柔焦衔接（实体间切换已由 RightSideCard 分层模糊承接，零重复模糊）。
  const sheetSlotTransitionKey = showEmptySheetState
    ? 'empty'
    : !contentReady
      ? 'loading'
      : hasLivePlugin
        ? 'live'
        : 'fallback';
  const sheetSlotBlurRef = useSduiBlurTransition<HTMLDivElement>(sheetSlotTransitionKey, {
    enabled: showSheet,
    radiusPx: 2.4,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 200,
  });

  const handleNarrowSheetRefresh = React.useCallback(() => {
    if (narrowRefreshingRef.current) return;
    narrowRefreshingRef.current = true;
    setNarrowRefreshing(true);
    void usePluginStore
      .getState()
      .invokePluginAction({
        pluginId: slot.pluginId,
        workspaceRoot,
        sessionId: activeSessionId,
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
        viewId: sheetViewId,
        slot: 'sheet',
        paneIdx,
        actionId: 'refresh',
        payloadJson: '{}',
      })
      .then((res) => {
        if (res && !res.ok && (res.errorReason || res.errorMessage)) {
          const presented = res.errorReason
            ? presentStructuredError({
                errorReason: res.errorReason,
                errorMetadata: res.errorMetadata,
                fallbackMessage: res.errorMessage,
              })
            : presentError(new Error(res.errorMessage));
          useUiStore.getState().pushToast(presented.message, 'warning');
        }
      })
      .catch((err) => {
        const presented = presentError(err);
        useUiStore.getState().pushToast(presented.message, 'warning');
      })
      .finally(() => {
        narrowRefreshingRef.current = false;
        if (mountedRef.current) {
          setNarrowRefreshing(false);
        }
      });
  }, [activeSessionId, paneIdx, repoIds, sheetViewId, slot.pluginId, workspaceRoot]);

  return (
    <div
      ref={paneRootRef}
      data-slot="right-plugin-pane"
      data-plugin-id={slot.pluginId}
      data-chrome-mode={isEdgeChrome ? 'edge' : 'default'}
      data-plugin-sheet-policy={slot.sheet.policy}
      data-plugin-locked-compact={allowSheet ? 'false' : 'true'}
      data-inline-detail={inlineDetail && allowSheet ? 'true' : 'false'}
      data-unified-mirrored-split={isUnifiedMirroredSplit ? 'true' : undefined}
      className="relative flex min-h-0 flex-1 overflow-hidden"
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
          {!isMobileViewport && !isEdgeChrome ? (
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/25 px-3.5 text-[12px]">
              <div className="flex min-w-0 items-center gap-2">
                <RightPluginIcon icon={slot.icon} className="size-3.5 shrink-0 text-emphasis" />
                <span className="shrink-0 font-medium text-foreground">{slot.title}</span>
                {sheetDocTitle && sheetDocTitle !== slot.title ? (
                  <span className="truncate text-[11.5px] text-muted-foreground">
                    · {sheetDocTitle}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {popOutBlueprint ? (
                  <button
                    type="button"
                    data-slot="right-plugin-sheet-pop-out-btn"
                    onClick={() => void handlePopOutFromSheet()}
                    className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    title={t('shell.popOutToWindow')}
                    aria-label={t('shell.popOutToWindow')}
                  >
                    <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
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
                ) : showInlineCloseButton ? (
                  <button
                    type="button"
                    data-slot="right-plugin-inline-close-btn"
                    onClick={() => collapsePaneSheet(paneIdx)}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    title={t('shell.backToList')}
                    aria-label={t('shell.backToList')}
                  >
                    <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('shell.backToList')}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : showNarrowSheetBar ? (
            <div
              data-slot="right-plugin-narrow-sheet-bar"
              className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background px-2.5 text-[12px] select-none"
            >
              <button
                type="button"
                data-slot="right-plugin-narrow-back-btn"
                onClick={() => collapsePaneSheet(paneIdx)}
                className="inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                title={t('shell.backToList')}
                aria-label={t('shell.backToList')}
              >
                <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('shell.backToList')}</span>
              </button>
              {sheetDocTitle ? (
                <span className="min-w-0 flex-1 truncate text-center text-[11.5px] text-muted-foreground">
                  {sheetDocTitle}
                </span>
              ) : null}
              <button
                type="button"
                data-slot="right-plugin-narrow-refresh-btn"
                disabled={narrowRefreshing}
                aria-busy={narrowRefreshing || undefined}
                onClick={handleNarrowSheetRefresh}
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                title={t('shell.refresh')}
                aria-label={t('shell.refresh')}
              >
                <RefreshCw
                  className={cn(
                    'size-3.5',
                    shouldSpinNarrowRefresh && 'motion-safe:animate-spin',
                  )}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </button>
            </div>
          ) : isEdgeChrome && showInlineCloseButton ? (
            <div
              data-slot="right-plugin-inline-back-bar"
              className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background px-2.5 text-[12px] select-none"
            >
              <button
                type="button"
                data-slot="right-plugin-inline-close-btn"
                onClick={() => collapsePaneSheet(paneIdx)}
                className="inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                title={t('shell.backToList')}
                aria-label={t('shell.backToList')}
              >
                <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('shell.backToList')}</span>
              </button>
              {sheetDocTitle ? (
                <span className="min-w-0 flex-1 truncate text-center text-[11.5px] text-muted-foreground">
                  {sheetDocTitle}
                </span>
              ) : null}
              <button
                type="button"
                data-slot="right-plugin-inline-refresh-btn"
                disabled={narrowRefreshing}
                aria-busy={narrowRefreshing || undefined}
                onClick={handleNarrowSheetRefresh}
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                title={t('shell.refresh')}
                aria-label={t('shell.refresh')}
              >
                <RefreshCw
                  className={cn(
                    'size-3.5',
                    shouldSpinNarrowRefresh && 'motion-safe:animate-spin',
                  )}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </button>
            </div>
          ) : null}

          <div
            ref={sheetSlotBlurRef}
            data-plugin-view-slot="sheet"
            className={cn(
              'min-h-0 flex-1 text-[12.5px]',
              isEdgeChrome || showEmptySheetState
                ? 'flex flex-col overflow-hidden'
                : 'overflow-y-auto p-4',
            )}
          >
            {showEmptySheetState ? (
              <div
                data-slot="right-plugin-sheet-empty"
                className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground select-none"
              >
                {t('shell.selectPluginItemHint')}
              </div>
            ) : !contentReady ? (
              <SheetContentLoading
                variant="plugin"
                label={t('shell.preparingExtensionView')}
                className="p-0"
              />
            ) : hasLivePlugin ? (
              <PluginPaneContent
                key={`sheet:${slot.pluginId}:${sheetViewId}`}
                pluginId={slot.pluginId}
                slot="sheet"
                viewId={sheetViewId}
                paneIdx={paneIdx}
                edgeChrome={isEdgeChrome}
                isSlotVisible={isSlotVisible && showSheet}
                mirroredSplitRightWidthPx={isUnifiedMirroredSplit ? effectiveRailWidthPx : undefined}
                mirroredSplitRightHeader={mirroredSplitRightHeader}
              />
            ) : (
              <div className={cn('space-y-3 rounded-lg border border-border bg-card p-4', isEdgeChrome && 'm-3')}>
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

      {canResizeRail && isUnifiedMirroredSplit ? (
        <div
          style={{ right: effectiveRailWidthPx }}
          className="pointer-events-none absolute top-0 bottom-0 z-[var(--z-local-float)] w-0"
        >
          <ResizeHandle
            orientation="vertical"
            active={isResizingRail}
            tabIndex={0}
            data-slot="right-plugin-rail-resize-handle"
            aria-label={t('shell.pluginRailResizeAria')}
            aria-valuemin={PLUGIN_RAIL_WIDTH_MIN}
            aria-valuemax={PLUGIN_RAIL_WIDTH_MAX}
            aria-valuenow={effectiveRailWidthPx}
            title={t('shell.pluginRailResizeTitle', { width: defaultRailWidthPx })}
            onMouseDown={handleRailResizeMouseDown}
            onDoubleClick={handleRailResizeDoubleClick}
            onKeyDown={handleRailResizeKeyDown}
            className="pointer-events-auto absolute top-3 bottom-3 -left-[3px] w-[7px]"
          />
        </div>
      ) : null}

      {canResizeRail && !isUnifiedMirroredSplit ? (
        <div className="relative z-[var(--z-local-float)] w-0 shrink-0 self-stretch">
          <ResizeHandle
            orientation="vertical"
            active={isResizingRail}
            tabIndex={0}
            data-slot="right-plugin-rail-resize-handle"
            aria-label={t('shell.pluginRailResizeAria')}
            aria-valuemin={PLUGIN_RAIL_WIDTH_MIN}
            aria-valuemax={PLUGIN_RAIL_WIDTH_MAX}
            aria-valuenow={effectiveRailWidthPx}
            title={t('shell.pluginRailResizeTitle', { width: defaultRailWidthPx })}
            onMouseDown={handleRailResizeMouseDown}
            onDoubleClick={handleRailResizeDoubleClick}
            onKeyDown={handleRailResizeKeyDown}
            className="absolute top-3 bottom-3 -left-[3px] w-[7px]"
          />
        </div>
      ) : null}

      {!hideCompactList && !isUnifiedMirroredSplit ? (
        <div
          data-slot="right-plugin-list"
          data-contextual-rail={showContextualRail ? 'true' : undefined}
          data-rail-width={showSheet ? String(effectiveRailWidthPx) : undefined}
          style={showSheet ? { width: effectiveRailWidthPx } : undefined}
          className={cn(
            'flex min-h-0 min-w-0 flex-col bg-background',
            isEdgeChrome ? 'overflow-hidden' : 'overflow-y-auto p-3',
            showSheet ? 'shrink-0 border-l border-border' : 'w-full flex-1',
          )}
        >
          {hasLivePlugin ? (
            <div
              ref={railBlurRef}
              data-plugin-view-slot="compact"
              className={cn(
                'min-h-0 min-w-0 flex-1 text-[12px]',
                isEdgeChrome ? 'flex flex-col overflow-hidden' : 'space-y-2.5',
              )}
            >
              {showContextualRail ? (
                <PluginPaneContent
                  key={`rail:${sheetViewId}`}
                  pluginId={slot.pluginId}
                  slot="compact"
                  viewId={`${sheetViewId}:rail`}
                  sharedStateViewId={sheetViewId}
                  fallbackToMainOnMissing
                  onFallbackToMainChange={setRailFellBackToMain}
                  paneIdx={paneIdx}
                  edgeChrome
                  isSlotVisible={isSlotVisible && !hideCompactList}
                />
              ) : (
                <PluginPaneContent
                  key="compact:main"
                  pluginId={slot.pluginId}
                  slot="compact"
                  viewId="main"
                  paneIdx={paneIdx}
                  edgeChrome={isEdgeChrome}
                  isSlotVisible={isSlotVisible && !hideCompactList}
                  toolbarTrailing={compactToolbarSwitcher}
                  compactBodyOverlay={compactTabsOverlay}
                  compactBodyModeKey={showCollapsedModeSwitcher ? compactSubView : undefined}
                />
              )}
              {showLegacyExpandTrigger ? (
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
                    className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/50 hover:text-emphasis"
                  >
                    {t('shell.expandDetail')}
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className={cn('space-y-3', isEdgeChrome && 'p-3')}>
              <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-border bg-muted/45 px-3 py-2 text-[12px]">
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                  <RightPluginIcon icon={slot.icon} className="size-3.5 shrink-0 text-emphasis" />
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
                {showLegacyExpandTrigger ? (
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
                      className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/50 hover:text-emphasis"
                    >
                      {t('shell.expandDetail')}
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

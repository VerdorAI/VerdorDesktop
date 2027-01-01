/**
 * `[Renderer]` 右侧协作面板内置浏览器标签页，协同主进程原生 `WebContentsView`、
 * Chrome 风格单行垂直标签轨、真实网站图标、Sidebar 同款 Hover 滑板、拖拽排序与链接拖入建页、
 * 悬浮纯图标控制条与终端开放端口快捷入口渲染网页视图。
 *
 * @remarks
 * 对应设计与规范见 `design/0013`、`design/0061`、`design/0063`、`design/0090`、`spec/0007`、`spec/0008`、
 * `spec/0015` 以及 `incidents/0017`、`incidents/0018`。
 */

import * as React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ExternalLink,
  Globe,
  Loader2,
  MessageSquareQuote,
  Monitor,
  MousePointerClick,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCw,
  Send,
  ShieldAlert,
  Smartphone,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type { BrowserControlState, BrowserTabControlAction } from '@shared/types/browser';
import {
  buildBrowserTabLabelDragDescriptor,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useActiveLabelDrag,
  useLabelDropZone,
} from '@/components/label-drag';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount, useSafeDeferredValue } from '@/lib/asyncRender';
import { detectHostPlatform } from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import {
  formatBrowserIssuesForQuote,
  parseBrowserSurfaceKey,
  useBrowserStore,
  type BrowserTabRecord,
} from '@/stores/browser.store';
import { useSessionStore } from '@/stores/session.store';
import { selectMergedTasksForContext, useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BrowserControlPill } from './browser/BrowserControlPill';
import { BrowserDepthFrame, resolveBrowserDepthMode } from './browser/BrowserDepthFrame';
import { validateBrowserInputUrl } from './browser/browserHelpers';
import { getNativeBrowserBridge } from './browser/browserSurface';
import {
  computeVerticalInsertIndex,
  extractDroppedBrowserUrl,
  hasBrowserLinkDragTypes,
  isNoopTabReorder,
} from './browser/browserTabDnd';
import {
  selectRunningTerminalOpenPorts,
  type TerminalOpenPortEntry,
} from './browser/terminalOpenPorts';
import { useBrowserOcclusion } from './browser/useBrowserOcclusion';
import { SheetContentLoading } from './SheetContentLoading';
import { useSheetExpandPhaseContext } from './sheetExpandPhase';

// ==============================
// 私有样式常量、辅助函数与子组件
// ==============================

const recoveryButton =
  'rounded-md border border-border bg-card px-2.5 py-1 text-[11px] tx-fast cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';

const toolbarIconButton =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed';

function formatCompactHost(rawUrl: string, waitingLabel: string): string {
  if (!rawUrl) return waitingLabel;
  try {
    const parsed = new URL(rawUrl);
    const suffix = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.host}${suffix}`;
  } catch {
    return rawUrl;
  }
}

/** 拖拽排序或拖入外部链接时展示的零抖动插入位置指示线。 */
const BrowserTabDropIndicator: React.FC<{
  readonly kind: 'tab' | 'link';
  readonly index: number;
  readonly edge: 'top' | 'bottom';
  readonly compact?: boolean;
}> = ({ kind, index, edge, compact = false }) => (
  <div
    data-slot="right-browser-drop-indicator"
    data-drop-kind={kind}
    data-insert-index={index}
    aria-hidden="true"
    className={cn(
      'pointer-events-none absolute z-[var(--z-local-float)] flex items-center',
      compact ? 'right-0.5 left-0.5' : 'right-1 left-1',
      edge === 'top' ? '-top-[2px]' : '-bottom-[2px]',
    )}
  >
    <span className="size-1.5 shrink-0 rounded-full bg-primary" />
    <span className="h-[2px] flex-1 rounded-xs bg-primary" />
  </div>
);

/**
 * 单行标签与紧凑图标轨共用的网站图标渲染器：优先展示主进程抓取的真实 Favicon，
 * 加载中显示旋转指示，缺失或解码失败时平滑降级为 `Globe`；若受 AI 托管则在右下角叠加语义圆点。
 */
const BrowserTabFavicon: React.FC<{
  readonly faviconUrl?: string;
  readonly isLoading: boolean;
  readonly controlState?: BrowserControlState;
  readonly size?: 'sm' | 'md';
}> = ({ faviconUrl, isLoading, controlState, size = 'sm' }) => {
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [faviconUrl]);

  const showImage = Boolean(faviconUrl) && !imgFailed;
  const isControlled = Boolean(controlState && controlState !== 'idle');
  const iconBoxClass = size === 'md' ? 'size-[18px]' : 'size-4';
  const fallbackIconClass = size === 'md' ? 'size-4' : 'size-3.5';

  return (
    <span
      data-slot="right-browser-tab-favicon"
      className={cn('relative flex shrink-0 items-center justify-center text-muted-foreground', iconBoxClass)}
    >
      {isLoading ? (
        <Loader2
          className={cn(fallbackIconClass, 'animate-spin text-emphasis')}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      ) : showImage ? (
        <img
          src={faviconUrl}
          alt=""
          aria-hidden="true"
          data-slot="right-browser-tab-favicon-img"
          onError={() => setImgFailed(true)}
          className={cn(iconBoxClass, 'rounded-xs object-contain select-none')}
        />
      ) : (
        <Globe className={fallbackIconClass} strokeWidth={1.75} aria-hidden="true" />
      )}

      {isControlled ? (
        <span
          aria-hidden="true"
          data-slot="right-browser-tab-ai-dot"
          className={cn(
            'absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-card',
            controlState === 'agent_controlled' && 'bg-primary animate-pulse',
            controlState === 'agent_standby' && 'bg-muted-foreground',
            controlState === 'paused_by_human' && 'bg-amber',
            controlState === 'paused_by_devtools' && 'bg-destructive',
          )}
        />
      ) : null}
    </span>
  );
};

// ==============================
// 导出右侧浏览器面板组件
// ==============================

/**
 * 右侧协作浏览器面板（`sheet-on-select` + Chrome 风格单行垂直标签 + 可收起图标轨 + 实时终端开放端口）。
 *
 * @remarks
 * - 默认合上态（`sheetOpen: false`）在右侧栏展示已打开网页单行标签列表与底部新增 `+` 按钮；
 * - 展开浏览态（`showBrowserView`）左侧展示全高网页视口与底部居中悬浮纯图标控制条，
 *   右侧为 260px 垂直标签栏（可一键收起为 50px 仅图标轨）；
 * - 复用侧边栏同款 {@link useHoverPlate} GPU 滑动高亮底板，支持拖拽标签排序、拖拽链接定向插入新标签、
 *   以及网页中键新建后台标签与标签中键快速关闭；
 * - 智能体可直接读取当前会话全部已打开标签并按需控制，无需任何人工「交给智能体」按钮；
 * - 当当前会话/工作区存在运行中且监听端口的终端任务时，在展开标签栏底部以全宽单行形式展示「终端开放端口」快捷入口。
 */
export const RightSideBrowserTab: React.FC<{
  paneIdx: 0 | 1;
  visible?: boolean;
  inlineDetail?: boolean;
}> = ({
  paneIdx,
  visible = true,
  inlineDetail = false,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const paneRecord = useBrowserStore((s) => s.byPane[paneKey]);
  const annotatingSurfaceKey = useBrowserStore((s) => s.annotatingSurfaceKey);
  const pendingAnnotation = useBrowserStore((s) => s.pendingAnnotation);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const terminalTasks = useTerminalStore((s) => s.tasks);
  const terminalSessionTasks = useTerminalStore((s) => s.sessionTasksBySessionId);
  const terminalDetectedUrls = useTerminalStore((s) => s.detectedLocalUrls);
  const sheetOpen = useUiStore((s) => s.panes[paneIdx].sheetOpen);
  const isOverlaySheet = sheetOpen && !inlineDetail;
  const showBrowserView = isOverlaySheet || inlineDetail;
  const urlInputRef = React.useRef<HTMLInputElement>(null);
  const tabListAsideRef = React.useRef<HTMLElement>(null);
  const tabListItemsRef = React.useRef<HTMLDivElement>(null);
  const [annotationNote, setAnnotationNote] = React.useState('');
  const [tabRailCompact, setTabRailCompact] = React.useState(false);
  const [linkDropIndicator, setLinkDropIndicator] = React.useState<{
    readonly kind: 'link';
    readonly insertIndex: number;
  } | null>(null);

  const tabHoverPlate = useHoverPlate();
  const portHoverPlate = useHoverPlate();
  const activeLabelDrag = useActiveLabelDrag();
  const browserTabDropZoneId = `browser-tab-list-${paneKey}`;
  const activeBrowserDragTabId =
    activeLabelDrag?.phase === 'dragging' &&
    activeLabelDrag.source.chipPayload.browserTab?.paneKey === paneKey
      ? activeLabelDrag.source.chipPayload.browserTab.tabId
      : null;
  const isLabelDraggingAcrossViewport = Boolean(
    activeLabelDrag &&
      activeLabelDrag.phase === 'dragging' &&
      activeLabelDrag.hoveredZoneId !== browserTabDropZoneId,
  );

  const isCompactRail = showBrowserView && tabRailCompact;

  const activeTab: BrowserTabRecord | null = React.useMemo(() => {
    if (!paneRecord.activeTabId) return paneRecord.tabs[0] ?? null;
    return paneRecord.tabs.find((tab) => tab.id === paneRecord.activeTabId) ?? paneRecord.tabs[0] ?? null;
  }, [paneRecord.activeTabId, paneRecord.tabs]);

  const url = activeTab?.url ?? paneRecord.url;
  const inputValue = activeTab?.inputValue ?? paneRecord.inputValue;
  const preset = activeTab?.preset ?? paneRecord.preset;
  const navState = activeTab?.navState ?? paneRecord.navState;
  const snapshotDataUrl = activeTab?.snapshotDataUrl ?? paneRecord.snapshotDataUrl;
  const activeSurfaceKey = activeTab?.surfaceKey ?? paneKey;
  const isAnnotatingCurrent = annotatingSurfaceKey === activeSurfaceKey;
  const depthMode = resolveBrowserDepthMode(activeTab?.controlState, isAnnotatingCurrent);
  const isControlLocked =
    activeTab?.controlState === 'agent_controlled' ||
    activeTab?.controlState === 'agent_standby';
  const activePendingAnnotation =
    pendingAnnotation && parseBrowserSurfaceKey(pendingAnnotation.surfaceKey).paneKey === paneKey
      ? pendingAnnotation
      : null;

  const sessionScopedTabs = React.useMemo(
    () =>
      paneRecord.tabs.filter(
        (tab) => !activeSessionId || !tab.ownerSessionId || tab.ownerSessionId === activeSessionId,
      ),
    [paneRecord.tabs, activeSessionId],
  );
  const deferredSessionScopedTabs = useSafeDeferredValue(sessionScopedTabs);

  const terminalOpenPorts: readonly TerminalOpenPortEntry[] = React.useMemo(
    () =>
      selectRunningTerminalOpenPorts({
        tasks: terminalTasks,
        sessionTasksBySessionId: terminalSessionTasks,
        detectedLocalUrls: terminalDetectedUrls,
        sessionId: activeSessionId,
        workspaceRoot,
      }),
    [terminalTasks, terminalSessionTasks, terminalDetectedUrls, activeSessionId, workspaceRoot],
  );

  const resolveInsertIndex = React.useCallback(
    (clientY: number): number => {
      const listRoot = tabListItemsRef.current;
      if (!listRoot) return deferredSessionScopedTabs.length;
      const nodes = listRoot.querySelectorAll<HTMLElement>('[data-slot="right-browser-tab-item"]');
      const rects = Array.from(nodes).map((node) => {
        const box = node.getBoundingClientRect();
        return { top: box.top, height: box.height };
      });
      return computeVerticalInsertIndex(clientY, rects);
    },
    [deferredSessionScopedTabs.length],
  );

  useLabelDropZone({
    id: browserTabDropZoneId,
    kind: 'browser-tab-list',
    priority: 30,
    elementRef: tabListAsideRef,
    disabled: !visible,
    accepts: (payload) => payload.browserTab?.paneKey === paneKey,
    onDrop: (payload, point) => {
      if (!payload.browserTab || payload.browserTab.paneKey !== paneKey) return false;
      const insertIndex = resolveInsertIndex(point.y);
      useBrowserStore.getState().reorderTab(paneKey, payload.browserTab.tabId, insertIndex);
      return true;
    },
  });

  const tabLabelDropIndicator = React.useMemo<{
    readonly kind: 'tab';
    readonly insertIndex: number;
  } | null>(() => {
    if (
      !activeBrowserDragTabId ||
      !activeLabelDrag ||
      activeLabelDrag.phase !== 'dragging' ||
      activeLabelDrag.hoveredZoneId !== browserTabDropZoneId
    ) {
      return null;
    }
    const insertIndex = resolveInsertIndex(activeLabelDrag.pointer.y);
    const fromIndex = deferredSessionScopedTabs.findIndex(
      (tab) => tab.id === activeBrowserDragTabId,
    );
    if (isNoopTabReorder(fromIndex, insertIndex)) {
      return null;
    }
    return { kind: 'tab', insertIndex };
  }, [
    activeBrowserDragTabId,
    activeLabelDrag,
    browserTabDropZoneId,
    deferredSessionScopedTabs,
    resolveInsertIndex,
  ]);

  const dropIndicator = tabLabelDropIndicator ?? linkDropIndicator;

  // 布局形态切换、标签集合变化或进入拖拽时及时收起滑板，避免停留在陈旧几何位置。
  React.useEffect(() => {
    tabHoverPlate.hide();
  }, [isCompactRail, deferredSessionScopedTabs, activeBrowserDragTabId, tabHoverPlate.hide]);

  React.useEffect(() => {
    portHoverPlate.hide();
  }, [isCompactRail, terminalOpenPorts.length, portHoverPlate.hide]);

  const bridge = getNativeBrowserBridge();
  const { contentReady: expandContentReady, isExpanding } = useSheetExpandPhaseContext();
  // Web SPA iframe key 绑定稳定 tab.id 与显式 reloadToken，确保欢迎态无缝接力换 surfaceKey 时零重载（design/0102）。
  const activeFrameKey = activeTab ? `${activeTab.id}::${activeTab.reloadToken}` : '';
  const mountedFramesRef = React.useRef<Set<string>>(new Set());
  const isAlreadyMountedFrame = Boolean(activeFrameKey && mountedFramesRef.current.has(activeFrameKey));
  const tabFrameReady = useDeferredMount(activeFrameKey || 'empty', {
    immediate: Boolean(bridge) || !showBrowserView || !url || isAlreadyMountedFrame,
  });
  const contentReady = expandContentReady && tabFrameReady;
  const { hostRef, isOccluded, viewport } = useBrowserOcclusion(paneIdx, bridge, {
    isSheetExpanding: isOverlaySheet && isExpanding,
    inlineDetail,
    forceOccluded: !visible || isLabelDraggingAcrossViewport,
  });

  const [loadedFrames, setLoadedFrames] = React.useState<Record<string, boolean>>({});
  if (!bridge) {
    const liveKeys = new Set<string>();
    for (const tab of sessionScopedTabs) {
      if (!tab.url) continue;
      const key = `${tab.id}::${tab.reloadToken}`;
      liveKeys.add(key);
      const isActiveTab = tab.id === activeTab?.id;
      const canMountLazy = !tab.hydratedLazy || (showBrowserView && isActiveTab);
      if (visible && contentReady && canMountLazy) {
        mountedFramesRef.current.add(key);
      }
    }
    for (const existingKey of mountedFramesRef.current) {
      if (!liveKeys.has(existingKey)) {
        mountedFramesRef.current.delete(existingKey);
      }
    }
  }
  React.useEffect(() => {
    if (!bridge && visible && showBrowserView && contentReady && activeTab?.hydratedLazy) {
      useBrowserStore.getState().markTabActivated(paneKey, activeTab.id);
    }
  }, [bridge, visible, showBrowserView, contentReady, activeTab?.id, activeTab?.hydratedLazy, paneKey]);

  const showExpandingLoading =
    isOverlaySheet &&
    isExpanding &&
    Boolean(url) &&
    !navState?.lastError &&
    !(bridge && snapshotDataUrl);
  const issueCount =
    (navState?.recentConsoleErrors.length ?? 0) + Number(Boolean(navState?.lastError));
  const isLoading = bridge
    ? Boolean(navState?.isLoading)
    : Boolean(url) && !loadedFrames[activeFrameKey];
  const nativeViewportLive = Boolean(
    bridge &&
      visible &&
      showBrowserView &&
      !isOccluded &&
      Boolean(url) &&
      !navState?.lastError &&
      !showExpandingLoading,
  );
  // Linux 下 Wayland/X11 不支持独立透明子窗口精确跟随（bugs/0170），原生浏览器活跃时停靠到视口正下方防 WebContentsView 遮挡。
  const dockPillBelowViewport = Boolean(bridge && detectHostPlatform() === 'linux');

  function runNative(operation: () => Promise<void>) {
    void operation().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      useUiStore.getState().pushToast(t('browser.operationFailed', { message }), 'error');
    });
  }

  function reloadCurrent() {
    if (!activeTab) return;
    if (bridge && navState?.lastError && url) {
      useBrowserStore.getState().setPaneUrl(paneKey, url);
    } else if (bridge) {
      runNative(() => bridge.reload(activeSurfaceKey));
    } else {
      useBrowserStore.getState().reloadActiveTab(paneKey);
    }
  }

  function submitUrl(raw: string) {
    const result = validateBrowserInputUrl(raw);
    if (!result.ok) {
      useUiStore.getState().pushToast(result.error, 'error');
      return;
    }
    const store = useBrowserStore.getState();
    store.setPaneUrl(paneKey, result.url);
    store.recordDetectedLocalUrl(result.url);
    const updated = useBrowserStore.getState().byPane[paneKey];
    if (updated.activeTabId) {
      useUiStore.getState().selectItemForSheet(paneIdx, updated.activeTabId);
    }
  }

  function openExternalCurrent() {
    const target = validateBrowserInputUrl(url || inputValue);
    if (!target.ok) {
      useUiStore.getState().pushToast(target.error, 'error');
      return;
    }
    window.open(target.url, '_blank', 'noopener,noreferrer');
  }

  function handleCreateBlankTab() {
    const tab = useBrowserStore.getState().createTab(paneKey, '', { openSheet: true });
    useUiStore.getState().selectItemForSheet(paneIdx, tab.id);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => urlInputRef.current?.focus());
    }
  }

  function handleOpenTerminalPort(targetUrl: string, background = false) {
    React.startTransition(() => {
      if (background) {
        useBrowserStore.getState().insertTabAt(paneKey, targetUrl, undefined, {
          activate: false,
          openSheet: false,
        });
      } else {
        useBrowserStore.getState().openUrlInRightBrowser(targetUrl, paneKey, { openSheet: true });
      }
    });
  }

  function handleSelectTab(tabId: string) {
    React.startTransition(() => {
      useBrowserStore.getState().selectTab(paneKey, tabId, { openSheet: true });
    });
  }

  function handleCloseTab(event: React.MouseEvent, tabId: string) {
    event.stopPropagation();
    useBrowserStore.getState().closeTab(paneKey, tabId);
  }

  function handleTabPointerDown(
    event: React.PointerEvent<HTMLElement>,
    tab: BrowserTabRecord,
    displayTitle: string,
  ) {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-slot="right-browser-close-tab"]')) {
      return;
    }
    startPendingLabelDrag(event, {
      ...buildBrowserTabLabelDragDescriptor({
        sourceId: `browser-tab:${paneIdx}:${tab.id}`,
        paneKey,
        tabId: tab.id,
        url: tab.url,
        title: displayTitle,
        compactRail: isCompactRail,
      }),
      onActivate: () => {
        tabHoverPlate.hide();
      },
    });
  }

  function handleTabListDragOver(event: React.DragEvent<HTMLElement>) {
    const types = event.dataTransfer.types;
    const hasFilesOnly =
      Array.from(types).includes('Files') &&
      !Array.from(types).includes('text/uri-list');
    if (hasFilesOnly || !hasBrowserLinkDragTypes(types)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';

    const insertIndex = resolveInsertIndex(event.clientY);
    setLinkDropIndicator((prev) =>
      prev?.kind === 'link' && prev.insertIndex === insertIndex
        ? prev
        : { kind: 'link', insertIndex },
    );
  }

  function handleTabListDragLeave(event: React.DragEvent<HTMLElement>) {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    setLinkDropIndicator(null);
  }

  function handleTabListDrop(event: React.DragEvent<HTMLElement>) {
    const insertIndex = resolveInsertIndex(event.clientY);
    setLinkDropIndicator(null);

    const droppedUrl = extractDroppedBrowserUrl(event.dataTransfer);
    if (!droppedUrl) return;
    event.preventDefault();
    const created = useBrowserStore.getState().insertTabAt(paneKey, droppedUrl, insertIndex, {
      openSheet: true,
      activate: true,
    });
    const ui = useUiStore.getState();
    if (ui.panes[paneIdx].activeTab !== 'browser' || ui.panes[paneIdx].activePluginTabId) {
      ui.openModuleInPane(paneIdx, 'browser');
    }
    ui.selectItemForSheet(paneIdx, created.id);
  }

  function quoteErrors() {
    if (!url || !issueCount) return;
    const quote = formatBrowserIssuesForQuote(
      url,
      navState?.recentConsoleErrors ?? [],
      navState?.lastError,
    );
    useWorkspaceStore.getState().enqueueComposerQuote(quote);
    useUiStore.getState().pushToast(t('browser.quotedIssuesToast'), 'info');
  }

  function handleTabControlAction(
    surfaceKey: BrowserTabRecord['surfaceKey'],
    action: BrowserTabControlAction,
  ) {
    if (!bridge?.setTabControlState) {
      useUiStore.getState().pushToast(t('browser.handoffUnsupported'), 'warning');
      return;
    }
    void bridge
      .setTabControlState(surfaceKey, action, activeSessionId ?? undefined)
      .then((event) => {
        useBrowserStore.getState().applyControlStateEvent(event);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        useUiStore.getState().pushToast(t('browser.controlStateFailed', { message }), 'error');
      });
  }

  function handleToggleAnnotation() {
    if (!bridge?.setAnnotationMode) {
      useUiStore.getState().pushToast(t('browser.annotationDesktopOnly'), 'warning');
      return;
    }
    const nextEnabled = !isAnnotatingCurrent;
    useBrowserStore.getState().setAnnotatingSurface(nextEnabled ? activeSurfaceKey : null);
    void bridge.setAnnotationMode(activeSurfaceKey, nextEnabled).catch((error: unknown) => {
      useBrowserStore.getState().setAnnotatingSurface(null);
      const message = error instanceof Error ? error.message : String(error);
      useUiStore.getState().pushToast(t('browser.annotationFailed', { message }), 'error');
    });
  }

  function handleConfirmAnnotation(event: React.FormEvent) {
    event.preventDefault();
    if (!activePendingAnnotation) return;
    const note = annotationNote.trim();
    const shortLabel = activePendingAnnotation.accessibleName
      ? `${activePendingAnnotation.role ?? t('browser.defaultElementRole')} · ${activePendingAnnotation.accessibleName}`
      : activePendingAnnotation.selector;
    useWorkspaceStore.getState().enqueueComposerQuote({
      kind: 'browser_annotation',
      annotationId: activePendingAnnotation.annotationId,
      sourceSessionId: activeSessionId ?? '',
      label: note ? `${shortLabel}（${note.slice(0, 18)}）` : shortLabel,
      url: activePendingAnnotation.url,
      title: activePendingAnnotation.title,
      selector: activePendingAnnotation.selector,
      role: activePendingAnnotation.role,
      accessibleName: activePendingAnnotation.accessibleName,
      textPreview: activePendingAnnotation.textPreview,
      outerHtmlPreview: activePendingAnnotation.outerHtmlPreview,
      computedStyles: activePendingAnnotation.computedStyles,
      note,
      elementSnapshotDataUrl: activePendingAnnotation.elementSnapshotDataUrl,
      filePath: activePendingAnnotation.url,
    });
    setAnnotationNote('');
    useBrowserStore.getState().setPendingAnnotation(null);
    useUiStore.getState().pushToast(t('browser.annotationQuotedToast'), 'info');
  }

  return (
    <div
      data-slot="right-side-browser-tab"
      data-pane={paneKey}
      data-sheet-open={isOverlaySheet ? 'true' : 'false'}
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      data-occluded={isOccluded ? 'true' : 'false'}
      className={cn(
        visible ? 'flex min-h-0 flex-1 overflow-hidden select-none' : 'hidden',
      )}
    >
      {/* 左侧全高网页视口：折叠态以 hidden 保持 DOM 与所有保活 iframe 挂载，绝不销毁刷新 */}
      <section
        data-slot="right-browser-sheet"
        aria-label={t('browser.viewportAria')}
        className={cn(
          showBrowserView
            ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/40'
            : 'hidden',
        )}
      >
        {/* 网页控制工具栏（40px，移除机器人手动交接按钮并将收起网页按钮移至右侧标签栏） */}
        <form
          data-slot="right-browser-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            if (isControlLocked) return;
            submitUrl(inputValue);
          }}
          className="flex h-10 shrink-0 items-center gap-1 border-b border-border/80 bg-card/70 px-2"
        >
          <ActionTooltip
            content={t('browser.back')}
            side="top"
            collisionAvoidance={{ side: 'none', align: 'shift' }}
          >
            <button
              type="button"
              aria-label={t('browser.back')}
              disabled={!bridge || !navState?.canGoBack || isControlLocked}
              onClick={() => bridge && !isControlLocked && runNative(() => bridge.goBack(activeSurfaceKey))}
              className={toolbarIconButton}
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </ActionTooltip>
          <ActionTooltip
            content={t('browser.forward')}
            side="top"
            collisionAvoidance={{ side: 'none', align: 'shift' }}
          >
            <button
              type="button"
              aria-label={t('browser.forward')}
              disabled={!bridge || !navState?.canGoForward || isControlLocked}
              onClick={() => bridge && !isControlLocked && runNative(() => bridge.goForward(activeSurfaceKey))}
              className={toolbarIconButton}
            >
              <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </ActionTooltip>
          <ActionTooltip
            content={t('browser.reload')}
            side="top"
            collisionAvoidance={{ side: 'none', align: 'shift' }}
          >
            <button
              type="button"
              aria-label={t('browser.reload')}
              disabled={!url || isControlLocked}
              onClick={() => {
                if (!isControlLocked) reloadCurrent();
              }}
              className={toolbarIconButton}
            >
              <RotateCw
                className={cn('size-3.5', isLoading && 'animate-spin')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </ActionTooltip>

          <input
            ref={urlInputRef}
            type="text"
            value={inputValue}
            disabled={isControlLocked}
            onChange={(event) => useBrowserStore.getState().setInputValue(paneKey, event.target.value)}
            placeholder={t('browser.urlPlaceholder')}
            aria-label={t('browser.urlAria')}
            data-slot="right-browser-url-input"
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background/80 px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 select-text"
          />

          <ActionTooltip
            content={preset === 'fill' ? t('browser.switchToMobile') : t('browser.switchToFill')}
            side="top"
            collisionAvoidance={{ side: 'none', align: 'shift' }}
          >
            <button
              type="button"
              aria-label={preset === 'fill' ? t('browser.switchToMobile') : t('browser.switchToFill')}
              disabled={isControlLocked}
              data-slot="right-browser-preset-toggle"
              onClick={() =>
                !isControlLocked &&
                useBrowserStore
                  .getState()
                  .setPreset(paneKey, preset === 'fill' ? 'mobile_390' : 'fill')
              }
              className={cn(
                toolbarIconButton,
                preset === 'mobile_390' && 'bg-accent text-foreground',
              )}
            >
              {preset === 'fill' ? (
                <Monitor className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Smartphone className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </ActionTooltip>

          {bridge ? (
            <>
              <ActionTooltip
                content={isAnnotatingCurrent ? t('browser.exitAnnotate') : t('browser.startAnnotate')}
                side="top"
                collisionAvoidance={{ side: 'none', align: 'shift' }}
              >
                <button
                  type="button"
                  aria-label={isAnnotatingCurrent ? t('browser.exitAnnotate') : t('browser.startAnnotate')}
                  disabled={!url}
                  data-slot="right-browser-annotate-toggle"
                  onClick={handleToggleAnnotation}
                  className={cn(
                    toolbarIconButton,
                    isAnnotatingCurrent && 'bg-emphasis/15 text-emphasis',
                  )}
                >
                  <MousePointerClick className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </ActionTooltip>

              <ActionTooltip
                content={t('browser.openDevTools')}
                side="top"
                collisionAvoidance={{ side: 'none', align: 'shift' }}
              >
                <button
                  type="button"
                  aria-label={t('browser.openDevTools')}
                  disabled={!url}
                  data-slot="right-browser-devtools"
                  onClick={() => runNative(() => bridge.openDevTools(activeSurfaceKey))}
                  className={toolbarIconButton}
                >
                  <Wrench className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </ActionTooltip>
            </>
          ) : null}

          <ActionTooltip
            content={t('browser.openExternal')}
            side="top"
            collisionAvoidance={{ side: 'none', align: 'shift' }}
          >
            <button
              type="button"
              aria-label={t('browser.openExternal')}
              disabled={!url && !inputValue.trim()}
              data-slot="right-browser-open-external"
              onClick={openExternalCurrent}
              className={toolbarIconButton}
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </ActionTooltip>

          {issueCount > 0 ? (
            <ActionTooltip
              content={t('browser.quoteErrorsTitle')}
              side="top"
              collisionAvoidance={{ side: 'none', align: 'shift' }}
            >
              <button
                type="button"
                aria-label={t('browser.quoteErrorsAria', { count: issueCount })}
                data-slot="right-browser-quote-errors"
                onClick={quoteErrors}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-destructive/12 px-1.5 text-[11px] font-medium tabular-nums text-destructive tx-fast cursor-pointer hover:bg-destructive/20"
              >
                <MessageSquareQuote className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{issueCount}</span>
              </button>
            </ActionTooltip>
          ) : null}
        </form>

        {/* 网页视口宿主区（无内边框 p-1 同心呼吸边 + rounded-lg 同心圆角 + 受控贴边微光 + 底部居中悬浮纯图标控制条） */}
        <BrowserDepthFrame mode={depthMode} suppressDomGlow={nativeViewportLive}>
          <div
            ref={hostRef}
            data-slot="right-browser-viewport-host"
            data-preset={preset}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-muted/20"
          >
            {/* 无 URL 时的空标签页提示（仅当终端存在真实运行端口时展示快捷入口，彻底移除静态假推荐） */}
            {!url ? (
              <div
                data-slot="right-browser-empty"
                className="flex max-w-sm flex-col items-center gap-3 px-5 text-center"
              >
                <div className="flex size-10 items-center justify-center rounded-md bg-accent/70 text-foreground">
                  <Globe className="size-5" strokeWidth={1.6} aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-foreground">{t('browser.emptyTitle')}</div>
                  <div className="text-[11.5px] leading-relaxed text-muted-foreground">
                    {t('browser.emptyDesc')}
                  </div>
                </div>
                {terminalOpenPorts.length > 0 ? (
                  <div className="flex w-full max-w-[260px] flex-col gap-1 pt-1">
                    {terminalOpenPorts.map((entry) => (
                      <button
                        key={`empty-port-${entry.port}`}
                        type="button"
                        onClick={() => submitUrl(entry.url)}
                        aria-label={t('browser.openTerminalPortAria', { port: entry.port })}
                        className="group flex h-[30px] w-full items-center gap-2 rounded-md border border-border/70 bg-card/80 px-2.5 text-left tx-fast cursor-pointer hover:bg-accent"
                      >
                        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                        <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-foreground">
                          :{entry.port}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                          {entry.label}
                        </span>
                        <ArrowUpRight
                          className="size-3 shrink-0 text-muted-foreground/70 tx-fast group-hover:text-foreground"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* 原生加载失败恢复卡片 */}
            {url && navState?.lastError ? (
              <div
                data-slot="right-browser-error-card"
                className="z-[var(--z-local-float)] flex max-w-sm flex-col items-center gap-3 rounded-lg border border-border bg-card/95 p-5 text-center shadow-sm"
              >
                <ShieldAlert className="size-6 text-destructive" strokeWidth={1.6} aria-hidden="true" />
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-foreground">{t('browser.loadFailedTitle')}</div>
                  <div className="break-all font-mono text-[11px] text-muted-foreground select-text">
                    {navState.lastError}
                  </div>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={reloadCurrent} className={recoveryButton}>
                    {t('browser.retryLoad')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ui = useUiStore.getState();
                      ui.openModuleInPane(paneIdx, 'terminal');
                      const termState = useTerminalStore.getState();
                      const workspaceRoot = useWorkspaceStore.getState().workspaceRoot;
                      const merged = selectMergedTasksForContext(
                        termState,
                        activeSessionId,
                        workspaceRoot,
                      );
                      const targetTaskId =
                        (termState.activeTaskId &&
                        merged.some((item) => item.taskId === termState.activeTaskId)
                          ? termState.activeTaskId
                          : merged[0]?.taskId) ?? null;
                      if (targetTaskId) {
                        termState.setActiveTask(targetTaskId);
                        ui.selectItemForSheet(paneIdx, targetTaskId);
                      }
                    }}
                    className={recoveryButton}
                  >
                    {t('browser.viewTerminal')}
                  </button>
                  <button type="button" onClick={openExternalCurrent} className={recoveryButton}>
                    {t('browser.openExternal')}
                  </button>
                </div>
              </div>
            ) : null}

            {/* 遮挡态静帧快照垫底 */}
            {bridge && url && !navState?.lastError && Boolean(snapshotDataUrl) ? (
              <div
                data-slot="right-browser-snapshot"
                className="relative flex h-full w-full items-center justify-center"
              >
                <img
                  data-slot="browser-frozen-snapshot"
                  src={snapshotDataUrl ?? undefined}
                  alt={t('browser.frozenSnapshotAlt')}
                  style={
                    viewport
                      ? { width: viewport.width, height: viewport.height }
                      : undefined
                  }
                  className={cn(
                    'block select-none object-fill',
                    preset === 'fill'
                      ? 'h-full w-full'
                      : 'rounded-lg border border-border shadow-xs',
                  )}
                />
              </div>
            ) : null}

            {/* 展开动画期轻量占位 */}
            {showExpandingLoading ? (
              <SheetContentLoading
                variant="browser"
                label={t('loading.browser')}
                className="h-full w-full"
              />
            ) : null}

            {/* 纯 Web 运行时多标签保活 iframe 池 */}
            {!bridge
              ? sessionScopedTabs.map((tab) => {
                  if (!tab.url) return null;
                  const isActiveTab = tab.id === activeTab?.id;
                  const frameKey = `${tab.id}::${tab.reloadToken}`;
                  if (tab.hydratedLazy && (!showBrowserView || !isActiveTab) && !mountedFramesRef.current.has(frameKey)) {
                    return null;
                  }
                  if (!contentReady && !mountedFramesRef.current.has(frameKey)) {
                    return null;
                  }
                  const showFrame = isActiveTab && contentReady;
                  let sameOrigin = false;
                  if (typeof window !== 'undefined') {
                    try {
                      sameOrigin = new URL(tab.url).origin === window.location.origin;
                    } catch {
                      sameOrigin = false;
                    }
                  }
                  return (
                    <iframe
                      key={frameKey}
                      src={tab.url}
                      title={tab.title || tab.url}
                      data-slot={isActiveTab ? 'right-browser-iframe' : 'right-browser-iframe-bg'}
                      data-tab-id={tab.id}
                      sandbox={
                        sameOrigin
                          ? 'allow-scripts allow-forms allow-popups'
                          : 'allow-scripts allow-forms allow-popups allow-same-origin'
                      }
                      onLoad={() =>
                        setLoadedFrames((prev) =>
                          prev[frameKey] ? prev : { ...prev, [frameKey]: true },
                        )
                      }
                      style={
                        showFrame && preset === 'mobile_390' && viewport
                          ? { width: viewport.width, height: viewport.height }
                          : undefined
                      }
                      className={cn(
                        showFrame
                          ? preset === 'fill'
                            ? 'h-full w-full border-0 bg-white'
                            : 'rounded-lg border border-border bg-white shadow-xs'
                          : 'hidden',
                      )}
                    />
                  );
                })
              : null}
          </div>

          {/* 视口底部居中悬浮纯图标人机共驾控制条（macOS/Windows 走透明子窗口浮于原生层之上；Web/快照走视口内 absolute 浮层） */}
          {!dockPillBelowViewport ? (
            <BrowserControlPill
              mode={depthMode}
              devtoolsOpened={Boolean(activeTab?.devtoolsOpened)}
              handedOffFromUser={Boolean(activeTab?.handedOffFromUser)}
              pauseReason={activeTab?.pauseReason}
              hostRef={hostRef}
              useNativePortal={nativeViewportLive}
              ownerId={`browser-pill-${paneKey}`}
              onAction={(action) => handleTabControlAction(activeSurfaceKey, action)}
              onCancelAnnotation={handleToggleAnnotation}
            />
          ) : null}
        </BrowserDepthFrame>

        {/* Linux 原生浏览器降级停靠槽：紧贴视口底部外沿零遮挡、随主窗原子移动且绝不产生游离独立窗口 */}
        {dockPillBelowViewport ? (
          <BrowserControlPill
            mode={depthMode}
            devtoolsOpened={Boolean(activeTab?.devtoolsOpened)}
            handedOffFromUser={Boolean(activeTab?.handedOffFromUser)}
            pauseReason={activeTab?.pauseReason}
            dockedBelowViewport
            ownerId={`browser-pill-${paneKey}`}
            onAction={(action) => handleTabControlAction(activeSurfaceKey, action)}
            onCancelAnnotation={handleToggleAnnotation}
          />
        ) : null}

        {/* 圈选元素后的零遮挡快捷批注确认条 */}
        {activePendingAnnotation ? (
          <form
            data-slot="right-browser-annotation-composer"
            onSubmit={handleConfirmAnnotation}
            className="flex shrink-0 items-center gap-2 border-t border-border/80 bg-card/90 px-3 py-2"
          >
            <MousePointerClick className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
            <span
              title={activePendingAnnotation.selector}
              className="max-w-[160px] shrink-0 truncate rounded bg-emphasis/10 px-1.5 py-0.5 font-mono text-[10.5px] text-emphasis"
            >
              {activePendingAnnotation.accessibleName || activePendingAnnotation.selector}
            </span>
            <input
              type="text"
              value={annotationNote}
              onChange={(event) => setAnnotationNote(event.target.value)}
              placeholder={t('browser.annotationNotePlaceholder')}
              aria-label={t('browser.annotationNoteAria')}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background/85 px-2 text-[11.5px] text-foreground placeholder:text-muted-foreground/75 focus:border-ring focus:outline-none select-text"
            />
            <button
              type="submit"
              data-slot="right-browser-annotation-confirm"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
            >
              <Send className="size-3" strokeWidth={1.8} aria-hidden="true" />
              <span>{t('browser.quoteAction')}</span>
            </button>
            <button
              type="button"
              aria-label={t('browser.cancelAnnotationAria')}
              onClick={() => {
                setAnnotationNote('');
                useBrowserStore.getState().setPendingAnnotation(null);
              }}
              className={toolbarIconButton}
            >
              <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </form>
        ) : null}
      </section>

      {/* 右侧锚定列：Chrome 风格单行垂直标签轨（可像文件系统般收起为 50px 仅图标轨，支持物理 Label 拖拽排序与拖入对话区引用，以及外链拖入建页） */}
      <aside
        ref={tabListAsideRef}
        data-slot="right-browser-list"
        data-compact-rail={isCompactRail ? 'true' : 'false'}
        data-link-drop-active={dropIndicator?.kind === 'link' ? 'true' : 'false'}
        aria-label={t('browser.tabListAria')}
        onDragOver={handleTabListDragOver}
        onDragLeave={handleTabListDragLeave}
        onDrop={handleTabListDrop}
        className={cn(
          'flex min-h-0 flex-col overflow-hidden bg-card/50 transition-[width] duration-150 ease-out',
          dropIndicator?.kind === 'link' && 'bg-emphasis/5 ring-1 ring-inset ring-emphasis/35',
          showBrowserView
            ? isCompactRail
              ? 'w-[50px] shrink-0 border-l border-border'
              : 'w-[260px] shrink-0 border-l border-border'
            : 'min-w-0 flex-1',
        )}
      >
        {isCompactRail ? (
          <>
            {/* 紧凑 50px 图标轨顶栏：居中展开按钮（向上弹出并右对齐，严禁探入左侧原生 WebContentsView） */}
            <div className="flex h-10 shrink-0 items-center justify-center border-b border-border/80">
              <ActionTooltip
                content={t('browser.expandTabRail')}
                side="top"
                align="end"
                collisionAvoidance={{ side: 'none', align: 'shift' }}
              >
                <button
                  type="button"
                  data-slot="right-browser-rail-toggle"
                  aria-label={t('browser.expandTabRail')}
                  onClick={() => setTabRailCompact(false)}
                  className={toolbarIconButton}
                >
                  <PanelRightOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </ActionTooltip>
            </div>

            {/* 紧凑 50px 图标轨主区：Sidebar 同款滑板 + 34×34 rounded-lg 图标瓷砖 + 下方 + 按钮 */}
            <div className="verdor-floating-scrollbar min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
              <div
                ref={tabHoverPlate.containerRef}
                onMouseLeave={tabHoverPlate.hide}
                className="relative flex flex-col items-center gap-1.5"
              >
                <div
                  ref={tabHoverPlate.plateRef}
                  data-slot="right-browser-tab-hover-plate"
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 rounded-lg bg-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
                />

                <div
                  ref={tabListItemsRef}
                  className="relative flex flex-col items-center gap-1.5"
                  role="list"
                >
                  {deferredSessionScopedTabs.map((tab, idx) => {
                    const isSelected = tab.id === activeTab?.id;
                    const tabLoading = Boolean(tab.navState?.isLoading);
                    const displayTitle = tab.navState?.title || tab.title || t('browser.newTab');
                    const displaySub = formatCompactHost(tab.url, t('browser.waitingForUrl'));
                    const tooltip = tab.url ? `${displayTitle}\n${displaySub}` : displayTitle;
                    const faviconSrc = tab.navState?.faviconUrl ?? tab.faviconUrl;
                    const showTopDrop = dropIndicator?.insertIndex === idx;
                    const showBottomDrop =
                      idx === deferredSessionScopedTabs.length - 1 &&
                      dropIndicator?.insertIndex === deferredSessionScopedTabs.length;

                    return (
                      <div key={tab.id} className="relative">
                        {showTopDrop && dropIndicator ? (
                          <BrowserTabDropIndicator
                            kind={dropIndicator.kind}
                            index={dropIndicator.insertIndex}
                            edge="top"
                            compact
                          />
                        ) : null}
                        <button
                          type="button"
                          role="listitem"
                          data-slot="right-browser-tab-item"
                          data-tab-id={tab.id}
                          data-control-state={tab.controlState ?? 'idle'}
                          data-active={isSelected && showBrowserView ? 'true' : 'false'}
                          data-label-draggable="true"
                          data-label-dragging-source={activeBrowserDragTabId === tab.id ? 'true' : undefined}
                          aria-label={displayTitle}
                          title={tooltip}
                          onPointerDown={(event) => handleTabPointerDown(event, tab, displayTitle)}
                          onClick={(event) => {
                            if (shouldSuppressLabelDragClick()) {
                              event.preventDefault();
                              event.stopPropagation();
                              return;
                            }
                            handleSelectTab(tab.id);
                          }}
                          onMouseDown={(event) => {
                            if (event.button === 1) event.preventDefault();
                          }}
                          onAuxClick={(event) => {
                            if (event.button === 1) {
                              event.preventDefault();
                              handleCloseTab(event, tab.id);
                            }
                          }}
                          onMouseEnter={(event) => {
                            if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                          }}
                          onFocus={(event) => {
                            if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                          }}
                          className={cn(
                            'relative z-[1] flex size-[34px] shrink-0 items-center justify-center rounded-lg tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            isSelected
                              ? 'bg-accent text-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                            activeBrowserDragTabId === tab.id && 'opacity-45',
                          )}
                        >
                          <BrowserTabFavicon
                            faviconUrl={faviconSrc}
                            isLoading={tabLoading}
                            controlState={tab.controlState}
                            size="md"
                          />
                        </button>
                        {showBottomDrop && dropIndicator ? (
                          <BrowserTabDropIndicator
                            kind={dropIndicator.kind}
                            index={dropIndicator.insertIndex}
                            edge="bottom"
                            compact
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                <ActionTooltip
                  content={t('browser.newTabBtn')}
                  side="top"
                  align="end"
                  collisionAvoidance={{ side: 'none', align: 'shift' }}
                >
                  <button
                    type="button"
                    data-slot="right-browser-new-tab"
                    aria-label={t('browser.newTabBtn')}
                    onClick={handleCreateBlankTab}
                    onMouseEnter={(event) => {
                      if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                    }}
                    onFocus={(event) => {
                      if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                    }}
                    className="relative z-[1] flex size-[34px] shrink-0 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Plus className="size-4" strokeWidth={1.85} aria-hidden="true" />
                  </button>
                </ActionTooltip>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* 展开态右侧标签栏顶栏：左侧图标+标题+计数，右侧放置收起标签栏按钮（收起详情统一归口卡片右上角） */}
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/80 px-3">
              <div className="flex min-w-0 items-center gap-1.5">
                <Globe className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate text-[12px] font-medium text-foreground">
                  {t('browser.openPagesHeading')}
                </span>
                {sessionScopedTabs.length > 0 ? (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                    {sessionScopedTabs.length}
                  </span>
                ) : null}
              </div>
              {showBrowserView ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  <ActionTooltip content={t('browser.collapseTabRail')} side="bottom">
                    <button
                      type="button"
                      data-slot="right-browser-rail-toggle"
                      aria-label={t('browser.collapseTabRail')}
                      onClick={() => setTabRailCompact(true)}
                      className={toolbarIconButton}
                    >
                      <PanelRightClose className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </ActionTooltip>
                </div>
              ) : null}
            </div>

            {/* 单行 Chrome 风格垂直标签列表（Sidebar 同款 Hover 滑板 + 拖拽排序/链接拖入指示线）+ 下方全宽 + 按钮 */}
            <div className="verdor-floating-scrollbar min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
              {sessionScopedTabs.length === 0 ? (
                <div
                  data-slot="right-browser-list-empty"
                  className={cn(
                    'flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-6 text-center tx-fast',
                    dropIndicator?.kind === 'link'
                      ? 'border-emphasis/60 bg-emphasis/8'
                      : 'border-border/80 bg-background/40',
                  )}
                >
                  <div className="flex size-9 items-center justify-center rounded-md bg-accent/60 text-muted-foreground">
                    <Globe className="size-4" strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-[12.5px] font-medium text-foreground">
                      {t('browser.noOpenPagesTitle')}
                    </div>
                    <div className="text-[11px] leading-relaxed text-muted-foreground">
                      {t('browser.noOpenPagesDesc')}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-slot="right-browser-new-tab"
                    onClick={handleCreateBlankTab}
                    aria-label={t('browser.newTabBtn')}
                    title={t('browser.newTabBtn')}
                    className="flex h-[34px] w-full items-center justify-center gap-1.5 rounded-md bg-accent/70 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Plus className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                    <span>{t('browser.newTabBtn')}</span>
                  </button>
                </div>
              ) : (
                <div
                  ref={tabHoverPlate.containerRef}
                  onMouseLeave={tabHoverPlate.hide}
                  className="relative flex flex-col"
                >
                  <div
                    ref={tabHoverPlate.plateRef}
                    data-slot="right-browser-tab-hover-plate"
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
                  />

                  <div ref={tabListItemsRef} className="space-y-0.5" role="list">
                    {deferredSessionScopedTabs.map((tab, idx) => {
                      const isSelected = tab.id === activeTab?.id;
                      const tabIssues =
                        (tab.navState?.recentConsoleErrors.length ?? 0) +
                        Number(Boolean(tab.navState?.lastError));
                      const tabLoading = Boolean(tab.navState?.isLoading);
                      const displayTitle = tab.navState?.title || tab.title || t('browser.newTab');
                      const displaySub = formatCompactHost(tab.url, t('browser.waitingForUrl'));
                      const tooltip = tab.url ? `${displayTitle}\n${displaySub}` : displayTitle;
                      const faviconSrc = tab.navState?.faviconUrl ?? tab.faviconUrl;
                      const showTopDrop = dropIndicator?.insertIndex === idx;
                      const showBottomDrop =
                        idx === deferredSessionScopedTabs.length - 1 &&
                        dropIndicator?.insertIndex === deferredSessionScopedTabs.length;

                      return (
                        <div key={tab.id} className="relative">
                          {showTopDrop && dropIndicator ? (
                            <BrowserTabDropIndicator
                              kind={dropIndicator.kind}
                              index={dropIndicator.insertIndex}
                              edge="top"
                            />
                          ) : null}
                          <div
                            role="listitem"
                            data-slot="right-browser-tab-item"
                            data-tab-id={tab.id}
                            data-control-state={tab.controlState ?? 'idle'}
                            data-active={isSelected && showBrowserView ? 'true' : 'false'}
                            data-label-draggable="true"
                            data-label-dragging-source={activeBrowserDragTabId === tab.id ? 'true' : undefined}
                            title={tooltip}
                            onPointerDown={(event) => handleTabPointerDown(event, tab, displayTitle)}
                            onClick={(event) => {
                              if (shouldSuppressLabelDragClick()) {
                                event.preventDefault();
                                event.stopPropagation();
                                return;
                              }
                              handleSelectTab(tab.id);
                            }}
                            onMouseDown={(event) => {
                              if (event.button === 1) event.preventDefault();
                            }}
                            onAuxClick={(event) => {
                              if (event.button === 1) {
                                event.preventDefault();
                                handleCloseTab(event, tab.id);
                              }
                            }}
                            onMouseEnter={(event) => {
                              if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                            }}
                            onFocus={(event) => {
                              if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                handleSelectTab(tab.id);
                              }
                            }}
                            tabIndex={0}
                            className={cn(
                              'group relative z-[1] flex h-[34px] items-center rounded-md px-2 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              isSelected && showBrowserView
                                ? 'bg-accent text-foreground font-medium'
                                : isSelected
                                  ? 'bg-accent/65 text-foreground'
                                  : 'text-foreground/90 hover:text-foreground',
                              activeBrowserDragTabId === tab.id && 'opacity-45',
                            )}
                          >
                            <span className="mr-2 flex shrink-0 items-center">
                              <BrowserTabFavicon
                                faviconUrl={faviconSrc}
                                isLoading={tabLoading}
                                controlState={tab.controlState}
                                size="sm"
                              />
                            </span>

                            <span className="min-w-0 flex-1 truncate text-[12.5px] leading-none">
                              {displayTitle}
                            </span>

                            {tabIssues > 0 ? (
                              <span
                                title={t('browser.tabIssuesTitle', { count: tabIssues })}
                                className="ml-1.5 shrink-0 rounded-sm bg-destructive/15 px-1 py-0.5 text-[10px] font-medium leading-none tabular-nums text-destructive"
                              >
                                {tabIssues}
                              </span>
                            ) : null}

                            <div
                              data-slot="right-browser-close-tab-reveal"
                              className="grid shrink-0 grid-cols-[0fr] opacity-0 pointer-events-none transition-[grid-template-columns,opacity] duration-200 ease-[var(--ease-panel)] group-hover:grid-cols-[1fr] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-visible:grid-cols-[1fr] group-focus-visible:opacity-100 group-focus-visible:pointer-events-auto has-[:focus-visible]:grid-cols-[1fr] has-[:focus-visible]:opacity-100 has-[:focus-visible]:pointer-events-auto"
                            >
                              <div className="flex min-w-0 items-center overflow-hidden pl-1.5 translate-x-1.5 transition-transform duration-200 ease-[var(--ease-panel)] group-hover:translate-x-0 group-focus-visible:translate-x-0 has-[:focus-visible]:translate-x-0">
                                <ActionTooltip content={t('browser.closeTabTitle')} side="top">
                                  <button
                                    type="button"
                                    aria-label={t('browser.closeTabAria', { title: displayTitle })}
                                    data-slot="right-browser-close-tab"
                                    onPointerDown={(event) => event.stopPropagation()}
                                    onClick={(event) => handleCloseTab(event, tab.id)}
                                    className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-background/70 hover:text-foreground"
                                  >
                                    <X className="size-3" strokeWidth={1.8} aria-hidden="true" />
                                  </button>
                                </ActionTooltip>
                              </div>
                            </div>
                          </div>
                          {showBottomDrop && dropIndicator ? (
                            <BrowserTabDropIndicator
                              kind={dropIndicator.kind}
                              index={dropIndicator.insertIndex}
                              edge="bottom"
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  {/* Chrome 风格：全宽 + 按钮紧贴最后一个标签正下方（与标签共用滑板，滚动溢出时吸底） */}
                  <div className="sticky bottom-0 mt-1 pt-0.5">
                    <ActionTooltip content={t('browser.newTabBtn')} side="top">
                      <button
                        type="button"
                        data-slot="right-browser-new-tab"
                        aria-label={t('browser.newTabBtn')}
                        onClick={handleCreateBlankTab}
                        onMouseEnter={(event) => {
                          if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                        }}
                        onFocus={(event) => {
                          if (!activeBrowserDragTabId) tabHoverPlate.moveTo(event.currentTarget);
                        }}
                        className="relative z-[1] flex h-[34px] w-full items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Plus className="size-4" strokeWidth={1.85} aria-hidden="true" />
                      </button>
                    </ActionTooltip>
                  </div>
                </div>
              )}
            </div>

            {/* 底部实时「终端开放端口」区：仅识别到运行中终端端口时显示，全宽无边框单行 + Sidebar 同款滑板 + 支持拖拽与中键开页 */}
            {terminalOpenPorts.length > 0 ? (
              <section
                data-slot="right-browser-terminal-ports"
                aria-label={t('browser.terminalOpenPorts')}
                className="shrink-0 border-t border-border/70 px-2 py-2"
              >
                <div className="mb-1 flex items-center justify-between px-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-muted-foreground">
                    <Terminal className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('browser.terminalOpenPorts')}</span>
                  </span>
                  <span className="text-[10px] font-medium tabular-nums text-muted-foreground">
                    {terminalOpenPorts.length}
                  </span>
                </div>
                <div
                  ref={portHoverPlate.containerRef}
                  onMouseLeave={portHoverPlate.hide}
                  className="relative space-y-0.5"
                  role="list"
                >
                  <div
                    ref={portHoverPlate.plateRef}
                    data-slot="right-browser-port-hover-plate"
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
                  />
                  {terminalOpenPorts.map((entry) => (
                    <button
                      key={entry.port}
                      type="button"
                      role="listitem"
                      draggable
                      data-slot="right-browser-terminal-port-item"
                      data-port={entry.port}
                      aria-label={t('browser.openTerminalPortAria', { port: entry.port })}
                      title={`${entry.url} · ${entry.label}`}
                      onClick={() => handleOpenTerminalPort(entry.url)}
                      onMouseDown={(event) => {
                        if (event.button === 1) event.preventDefault();
                      }}
                      onAuxClick={(event) => {
                        if (event.button === 1) {
                          event.preventDefault();
                          handleOpenTerminalPort(entry.url, true);
                        }
                      }}
                      onMouseEnter={(event) => portHoverPlate.moveTo(event.currentTarget)}
                      onFocus={(event) => portHoverPlate.moveTo(event.currentTarget)}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'copy';
                        event.dataTransfer.setData('text/uri-list', entry.url);
                        event.dataTransfer.setData('text/plain', entry.url);
                        portHoverPlate.hide();
                      }}
                      className="group relative z-[1] flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                      />
                      <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-foreground">
                        :{entry.port}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                        {entry.label}
                      </span>
                      <ArrowUpRight
                        className="size-3 shrink-0 text-muted-foreground/70 tx-fast group-hover:text-foreground"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
      </aside>
    </div>
  );
};
RightSideBrowserTab.displayName = 'RightSideBrowserTab';

/**
 * `[Renderer]` 右侧协作面板内置浏览器标签页，协同主进程原生 `WebContentsView` 与遮挡协调信号渲染网页视图。
 *
 * @remarks
 * 对应设计见 `design/0013`、`design/0008` 与 `spec/0008`。
 */

import * as React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ChevronsRight,
  ExternalLink,
  Globe,
  Loader2,
  MessageSquareQuote,
  Monitor,
  MousePointerClick,
  Plus,
  RotateCw,
  Send,
  ShieldAlert,
  Smartphone,
  Wrench,
  X,
} from 'lucide-react';
import type { BrowserTabControlAction } from '@shared/types/browser';
import { useDeferredMount, useSafeDeferredValue } from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import {
  BROWSER_LOCAL_URL_PRESETS,
  formatBrowserIssuesForQuote,
  parseBrowserSurfaceKey,
  useBrowserStore,
  type BrowserTabRecord,
} from '@/stores/browser.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BrowserControlPill } from './browser/BrowserControlPill';
import { BrowserDepthFrame, resolveBrowserDepthMode } from './browser/BrowserDepthFrame';
import { validateBrowserInputUrl } from './browser/browserHelpers';
import { getNativeBrowserBridge } from './browser/browserSurface';
import { useBrowserOcclusion } from './browser/useBrowserOcclusion';
import { SheetContentLoading } from './SheetContentLoading';
import { useSheetExpandPhaseContext } from './sheetExpandPhase';

const recoveryButton =
  'rounded-md border border-border bg-card px-2.5 py-1 text-[11px] tx-fast cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring';

const toolbarIconButton =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed';

function formatCompactHost(rawUrl: string): string {
  if (!rawUrl) return '等待输入网址';
  try {
    const parsed = new URL(rawUrl);
    const suffix = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.host}${suffix}`;
  } catch {
    return rawUrl;
  }
}

/**
 * 右侧协作浏览器面板（`sheet-on-select` + 多标签折叠保活）。
 *
 * @remarks
 * - 默认合上态（`sheetOpen: false`）在右侧栏展示已打开的浏览器标签页列表；
 * - 点击任意标签页或外部链接时向左展开全高 Sheet 显示网页视图，同时在右侧保留标签页列表便于无刷新快切；
 * - 折叠 Sheet、切换标签页或切换其他右侧模块时，原生 `WebContentsView` 与 Web `<iframe>` 均保持存活，
 *   再次展开时直接恢复页面实例与滚动定位，绝不重新刷新。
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
  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const paneRecord = useBrowserStore((s) => s.byPane[paneKey]);
  const detectedLocalUrls = useBrowserStore((s) => s.detectedLocalUrls);
  const annotatingSurfaceKey = useBrowserStore((s) => s.annotatingSurfaceKey);
  const pendingAnnotation = useBrowserStore((s) => s.pendingAnnotation);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const sheetOpen = useUiStore((s) => s.panes[paneIdx].sheetOpen);
  const isOverlaySheet = sheetOpen && !inlineDetail;
  const showBrowserView = isOverlaySheet || inlineDetail;
  const urlInputRef = React.useRef<HTMLInputElement>(null);
  const [annotationNote, setAnnotationNote] = React.useState('');
  const [pendingHandoffSurfaceKey, setPendingHandoffSurfaceKey] = React.useState<
    BrowserTabRecord['surfaceKey'] | null
  >(null);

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
  const activePendingAnnotation =
    pendingAnnotation && parseBrowserSurfaceKey(pendingAnnotation.surfaceKey).paneKey === paneKey
      ? pendingAnnotation
      : null;

  const sessionScopedTabs = React.useMemo(
    () =>
      paneRecord.tabs.filter(
        (t) => !activeSessionId || !t.ownerSessionId || t.ownerSessionId === activeSessionId,
      ),
    [paneRecord.tabs, activeSessionId],
  );
  const deferredSessionScopedTabs = useSafeDeferredValue(sessionScopedTabs);
  const controlledTabs = React.useMemo(
    () => deferredSessionScopedTabs.filter((t) => Boolean(t.controlState && t.controlState !== 'idle')),
    [deferredSessionScopedTabs],
  );
  const manualTabs = React.useMemo(
    () => deferredSessionScopedTabs.filter((t) => !t.controlState || t.controlState === 'idle'),
    [deferredSessionScopedTabs],
  );

  const bridge = getNativeBrowserBridge();
  const { contentReady: expandContentReady, isExpanding } = useSheetExpandPhaseContext();
  // 首次挂载尚未缓存的新 Web 网页标签时先让出首帧绘制地址栏与标签切换高亮，再经 rAF 挂载 iframe；已挂载保活标签立即直出。
  const activeFrameKey = activeTab ? `${activeTab.surfaceKey}::${activeTab.reloadToken}` : '';
  const mountedFramesRef = React.useRef<Set<string>>(new Set());
  const isAlreadyMountedFrame = Boolean(activeFrameKey && mountedFramesRef.current.has(activeFrameKey));
  const tabFrameReady = useDeferredMount(activeFrameKey || 'empty', {
    immediate: Boolean(bridge) || !showBrowserView || !url || isAlreadyMountedFrame,
  });
  const contentReady = expandContentReady && tabFrameReady;
  const { hostRef, isOccluded, viewport } = useBrowserOcclusion(paneIdx, bridge, {
    isSheetExpanding: isOverlaySheet && isExpanding,
    inlineDetail,
  });

  // 记录已加载完成的 Web iframe 键（仅用于加载态微标，绝不作为卸载或重置依据）。
  const [loadedFrames, setLoadedFrames] = React.useState<Record<string, boolean>>({});
  // 记录已创建并保活的 Web iframe 键：展开动画期间与懒加载未激活标签推迟首次挂载，已存在的 iframe 仅切 hidden 绝不卸载刷新。
  if (!bridge) {
    const liveKeys = new Set<string>();
    for (const tab of sessionScopedTabs) {
      if (!tab.url) continue;
      const key = `${tab.surfaceKey}::${tab.reloadToken}`;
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

  const quickUrls = React.useMemo(() => {
    const merged = [...detectedLocalUrls, ...BROWSER_LOCAL_URL_PRESETS];
    return [...new Set(merged)].slice(0, 6);
  }, [detectedLocalUrls]);

  function runNative(operation: () => Promise<void>) {
    void operation().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      useUiStore.getState().pushToast(`浏览器操作失败：${message}`, 'error');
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

  function handleOpenQuickUrl(targetUrl: string) {
    React.startTransition(() => {
      useBrowserStore.getState().openUrlInRightBrowser(targetUrl, paneKey, { openSheet: true });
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

  function handleCollapseSheet() {
    useUiStore.getState().collapsePaneSheet(paneIdx);
  }

  function quoteErrors() {
    if (!url || !issueCount) return;
    const quote = formatBrowserIssuesForQuote(
      url,
      navState?.recentConsoleErrors ?? [],
      navState?.lastError,
    );
    useWorkspaceStore.getState().enqueueComposerQuote(quote);
    useUiStore.getState().pushToast('已将页面问题引用至输入舱', 'info');
  }

  function requestTabControlAction(
    surfaceKey: BrowserTabRecord['surfaceKey'],
    action: BrowserTabControlAction,
  ) {
    if (action === 'handoff') {
      if (!bridge?.setTabControlState) {
        useUiStore.getState().pushToast('当前运行环境暂不支持智能体控制内置浏览器', 'warning');
        return;
      }
      if (!activeSessionId) {
        useUiStore.getState().pushToast('请先进入一个对话会话，再将标签页交给智能体', 'warning');
        return;
      }
      setPendingHandoffSurfaceKey(surfaceKey);
      return;
    }
    setPendingHandoffSurfaceKey(null);
    handleTabControlAction(surfaceKey, action);
  }

  function handleTabControlAction(
    surfaceKey: BrowserTabRecord['surfaceKey'],
    action: BrowserTabControlAction,
  ) {
    if (!bridge?.setTabControlState) {
      useUiStore.getState().pushToast('当前运行环境暂不支持智能体控制内置浏览器', 'warning');
      return;
    }
    if (action === 'handoff' && !activeSessionId) {
      useUiStore.getState().pushToast('请先进入一个对话会话，再将标签页交给智能体', 'warning');
      return;
    }
    void bridge
      .setTabControlState(surfaceKey, action, activeSessionId ?? undefined)
      .then((event) => {
        useBrowserStore.getState().applyControlStateEvent(event);
        if (action === 'handoff') {
          useUiStore
            .getState()
            .pushToast('已将当前标签页交给智能体，包含当前登录态；随时点击页面可立即接管', 'info');
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        useUiStore.getState().pushToast(`切换控制状态失败：${message}`, 'error');
      });
  }

  function handleToggleAnnotation() {
    if (!bridge?.setAnnotationMode) {
      useUiStore.getState().pushToast('元素圈选标注仅支持桌面端内置浏览器', 'warning');
      return;
    }
    const nextEnabled = !isAnnotatingCurrent;
    useBrowserStore.getState().setAnnotatingSurface(nextEnabled ? activeSurfaceKey : null);
    void bridge.setAnnotationMode(activeSurfaceKey, nextEnabled).catch((error: unknown) => {
      useBrowserStore.getState().setAnnotatingSurface(null);
      const message = error instanceof Error ? error.message : String(error);
      useUiStore.getState().pushToast(`元素圈选失败：${message}`, 'error');
    });
  }

  function handleConfirmAnnotation(event: React.FormEvent) {
    event.preventDefault();
    if (!activePendingAnnotation) return;
    const note = annotationNote.trim();
    const shortLabel = activePendingAnnotation.accessibleName
      ? `${activePendingAnnotation.role ?? '元素'} · ${activePendingAnnotation.accessibleName}`
      : activePendingAnnotation.selector;
    useWorkspaceStore.getState().enqueueComposerQuote({
      kind: 'browser_annotation',
      annotationId: activePendingAnnotation.annotationId,
      sourceSessionId: activeSessionId ?? undefined,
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
    useUiStore.getState().pushToast('已将页面元素标注加入输入舱', 'info');
  }

  return (
    <div
      data-slot="right-side-browser-tab"
      data-pane={paneKey}
      data-sheet-open={isOverlaySheet ? 'true' : 'false'}
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      data-occluded={isOccluded ? 'true' : 'false'}
      className={cn(
        visible ? 'flex min-h-0 flex-1 overflow-hidden' : 'hidden',
      )}
    >
      {/* 左侧全高网页视口：折叠态以 hidden 保持 DOM 与所有保活 iframe 挂载，绝不销毁刷新 */}
      <section
        data-slot="right-browser-sheet"
        aria-label="浏览器网页视图"
        className={cn(
          showBrowserView
            ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/40'
            : 'hidden',
        )}
      >
        {/* 网页控制工具栏（40px） */}
        <form
          data-slot="right-browser-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            submitUrl(inputValue);
          }}
          className="flex h-10 shrink-0 items-center gap-1 border-b border-border/80 bg-card/70 px-2"
        >
          <button
            type="button"
            aria-label="后退"
            title="后退"
            disabled={!bridge || !navState?.canGoBack}
            onClick={() => bridge && runNative(() => bridge.goBack(activeSurfaceKey))}
            className={toolbarIconButton}
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="前进"
            title="前进"
            disabled={!bridge || !navState?.canGoForward}
            onClick={() => bridge && runNative(() => bridge.goForward(activeSurfaceKey))}
            className={toolbarIconButton}
          >
            <ArrowRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="刷新页面"
            title="刷新页面"
            disabled={!url}
            onClick={reloadCurrent}
            className={toolbarIconButton}
          >
            <RotateCw
              className={cn('size-3.5', isLoading && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>

          <input
            ref={urlInputRef}
            type="text"
            value={inputValue}
            onChange={(event) => useBrowserStore.getState().setInputValue(paneKey, event.target.value)}
            placeholder="输入网页地址（如 https://... 或 http://localhost:5173）"
            aria-label="浏览器地址"
            data-slot="right-browser-url-input"
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background/80 px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none"
          />

          <button
            type="button"
            aria-label={preset === 'fill' ? '切换至手机视口（390px）' : '切换至自适应宽度'}
            title={preset === 'fill' ? '切换至手机视口（390px）' : '切换至自适应宽度'}
            data-slot="right-browser-preset-toggle"
            onClick={() =>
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

          {bridge ? (
            <>
              <button
                type="button"
                aria-label={isAnnotatingCurrent ? '退出元素圈选标注' : '圈选页面元素添加标注'}
                title={isAnnotatingCurrent ? '退出元素圈选标注' : '圈选页面元素添加标注'}
                disabled={!url}
                data-slot="right-browser-annotate-toggle"
                onClick={handleToggleAnnotation}
                className={cn(
                  toolbarIconButton,
                  isAnnotatingCurrent && 'bg-primary/15 text-primary',
                )}
              >
                <MousePointerClick className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>

              <button
                type="button"
                aria-label={
                  activeTab?.controlState && activeTab.controlState !== 'idle'
                    ? '收回智能体控制权'
                    : '将当前标签页交给智能体'
                }
                title={
                  activeTab?.controlState && activeTab.controlState !== 'idle'
                    ? '收回智能体控制权'
                    : '将当前标签页交给智能体（包含当前登录态）'
                }
                disabled={!url}
                data-slot="right-browser-handoff-toggle"
                onClick={() =>
                  requestTabControlAction(
                    activeSurfaceKey,
                    activeTab?.controlState && activeTab.controlState !== 'idle'
                      ? 'reclaim'
                      : 'handoff',
                  )
                }
                className={cn(
                  toolbarIconButton,
                  activeTab?.controlState &&
                    activeTab.controlState !== 'idle' &&
                    'bg-primary/15 text-primary',
                )}
              >
                <Bot className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>

              <button
                type="button"
                aria-label="打开开发者工具"
                title="打开开发者工具"
                disabled={!url}
                data-slot="right-browser-devtools"
                onClick={() => runNative(() => bridge.openDevTools(activeSurfaceKey))}
                className={toolbarIconButton}
              >
                <Wrench className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </>
          ) : null}

          <button
            type="button"
            aria-label="在外部浏览器打开"
            title="在外部浏览器打开"
            disabled={!url && !inputValue.trim()}
            data-slot="right-browser-open-external"
            onClick={openExternalCurrent}
            className={toolbarIconButton}
          >
            <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>

          {issueCount > 0 ? (
            <button
              type="button"
              aria-label={`引用页面报错到对话（${issueCount}）`}
              title="引用页面报错到对话"
              data-slot="right-browser-quote-errors"
              onClick={quoteErrors}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-destructive/12 px-1.5 text-[11px] font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive/20"
            >
              <MessageSquareQuote className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{issueCount}</span>
            </button>
          ) : null}

          {isOverlaySheet ? (
            <button
              type="button"
              aria-label="收起网页回到标签列表"
              title="收起网页回到标签列表（保留页面状态）"
              data-slot="right-browser-collapse-sheet"
              onClick={handleCollapseSheet}
              className={toolbarIconButton}
            >
              <ChevronsRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </form>

        {/* 网页视口宿主区（受控/标注态展示四层光学景深边框，底部为独立零遮挡状态胶囊槽） */}
        <BrowserDepthFrame mode={depthMode}>
          <div
            ref={hostRef}
            data-slot="right-browser-viewport-host"
            data-preset={preset}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-muted/20"
          >
            {/* 无 URL 时的空标签页快捷入口 */}
            {!url ? (
              <div
                data-slot="right-browser-empty"
                className="flex max-w-sm flex-col items-center gap-3 px-5 text-center"
              >
                <div className="flex size-10 items-center justify-center rounded-md bg-accent/70 text-foreground">
                  <Globe className="size-5" strokeWidth={1.6} aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-foreground">输入地址开始浏览</div>
                  <div className="text-[11.5px] leading-relaxed text-muted-foreground">
                    支持本地开发服务与公网网页预览，折叠后仍会保留当前页面与滚动位置。
                  </div>
                </div>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {quickUrls.map((candidate) => (
                    <button
                      key={candidate}
                      type="button"
                      onClick={() => submitUrl(candidate)}
                      className={recoveryButton}
                    >
                      {formatCompactHost(candidate)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* 原生加载失败恢复卡片 */}
            {url && navState?.lastError ? (
              <div
                data-slot="right-browser-error-card"
                className="z-10 flex max-w-sm flex-col items-center gap-3 rounded-lg border border-border bg-card/95 p-5 text-center shadow-sm"
              >
                <ShieldAlert className="size-6 text-destructive" strokeWidth={1.6} aria-hidden="true" />
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-foreground">目标页面暂时无法加载</div>
                  <div className="break-all font-mono text-[11px] text-muted-foreground">
                    {navState.lastError}
                  </div>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={reloadCurrent} className={recoveryButton}>
                    重试加载
                  </button>
                  <button
                    type="button"
                    onClick={() => useUiStore.getState().openModuleInPane(paneIdx, 'terminal')}
                    className={recoveryButton}
                  >
                    查看终端
                  </button>
                  <button type="button" onClick={openExternalCurrent} className={recoveryButton}>
                    在外部浏览器打开
                  </button>
                </div>
              </div>
            ) : null}

            {/* 遮挡态静帧快照垫底（防止 Electron 原生层穿透上层浮层） */}
            {bridge && url && !navState?.lastError && isOccluded && snapshotDataUrl ? (
              <div
                data-slot="right-browser-snapshot"
                className="relative flex h-full w-full items-center justify-center"
              >
                <img
                  data-slot="browser-frozen-snapshot"
                  src={snapshotDataUrl}
                  alt="已切换静态预览快照"
                  style={
                    preset === 'mobile_390' && viewport
                      ? { width: viewport.width, height: viewport.height }
                      : undefined
                  }
                  className={cn(
                    'object-contain',
                    preset === 'fill' ? 'h-full w-full' : 'rounded-lg border border-border shadow-xs',
                  )}
                />
                <span className="pointer-events-none absolute right-2 bottom-2 rounded-sm bg-card/90 px-2 py-0.5 text-[10px] text-muted-foreground shadow-xs">
                  已切换静态预览快照
                </span>
              </div>
            ) : null}

            {/* 展开动画期轻量占位（原生层无静帧快照或纯 Web 运行时使用，避免首帧同步加载拖慢 Sheet 展开） */}
            {showExpandingLoading ? (
              <SheetContentLoading
                variant="browser"
                label="正在准备页面…"
                className="h-full w-full"
              />
            ) : null}

            {/* 纯 Web 运行时多标签保活 iframe 池（按会话隔离且遵守 hydratedLazy 懒加载边界） */}
            {!bridge
              ? sessionScopedTabs.map((tab) => {
                  if (!tab.url) return null;
                  const isActiveTab = tab.id === activeTab?.id;
                  const frameKey = `${tab.surfaceKey}::${tab.reloadToken}`;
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
        </BrowserDepthFrame>

        {/* 圈选元素后的零遮挡快捷批注确认条 */}
        {activePendingAnnotation ? (
          <form
            data-slot="right-browser-annotation-composer"
            onSubmit={handleConfirmAnnotation}
            className="flex shrink-0 items-center gap-2 border-t border-border/80 bg-card/90 px-3 py-2"
          >
            <MousePointerClick className="size-3.5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden="true" />
            <span
              title={activePendingAnnotation.selector}
              className="max-w-[160px] shrink-0 truncate rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] text-primary"
            >
              {activePendingAnnotation.accessibleName || activePendingAnnotation.selector}
            </span>
            <input
              type="text"
              value={annotationNote}
              onChange={(event) => setAnnotationNote(event.target.value)}
              placeholder="补充修改说明（可选），回车引用到输入舱…"
              aria-label="元素修改说明"
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background/85 px-2 text-[11.5px] text-foreground placeholder:text-muted-foreground/75 focus:border-ring focus:outline-none select-text"
            />
            <button
              type="submit"
              data-slot="right-browser-annotation-confirm"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
            >
              <Send className="size-3" strokeWidth={1.8} aria-hidden="true" />
              <span>引用</span>
            </button>
            <button
              type="button"
              aria-label="取消元素标注"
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

        {/* 移交手工标签页前的登录态确认提示条（事前确认，零原生视图遮挡） */}
        {pendingHandoffSurfaceKey ? (
          <div
            role="alertdialog"
            aria-label="确认将标签页交给智能体"
            data-slot="right-browser-handoff-confirm"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-amber/35 bg-amber-soft px-3 py-2 text-[11.5px] text-foreground"
          >
            <span className="min-w-0 flex-1 leading-snug">
              该页面可能包含当前登录状态。移交给智能体后，随时点击或输入页面即可无缝接管。
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-slot="right-browser-handoff-confirm-cancel"
                onClick={() => setPendingHandoffSurfaceKey(null)}
                className={recoveryButton}
              >
                取消
              </button>
              <button
                type="button"
                data-slot="right-browser-handoff-confirm-ok"
                onClick={() => {
                  const target = pendingHandoffSurfaceKey;
                  setPendingHandoffSurfaceKey(null);
                  handleTabControlAction(target, 'handoff');
                }}
                className="inline-flex h-6 items-center rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
              >
                确认移交
              </button>
            </div>
          </div>
        ) : null}

        {/* 底部零遮挡人机共驾状态胶囊 */}
        <BrowserControlPill
          mode={depthMode}
          devtoolsOpened={Boolean(activeTab?.devtoolsOpened)}
          handedOffFromUser={Boolean(activeTab?.handedOffFromUser)}
          onAction={(action) => handleTabControlAction(activeSurfaceKey, action)}
          onCancelAnnotation={handleToggleAnnotation}
        />
      </section>

      {/* 右侧锚定列：浏览器标签页列表（窄态占满全宽；展开或宽屏内嵌态缩为右侧 260px 列表便于秒切） */}
      <aside
        data-slot="right-browser-list"
        aria-label="浏览器标签页列表"
        className={cn(
          'flex min-h-0 flex-col overflow-hidden bg-card/50',
          showBrowserView ? 'w-[260px] shrink-0 border-l border-border' : 'min-w-0 flex-1',
        )}
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/80 px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Globe className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate text-[12px] font-medium text-foreground">已打开网页</span>
            {sessionScopedTabs.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] font-medium text-muted-foreground">
                {sessionScopedTabs.length}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            data-slot="right-browser-new-tab"
            onClick={handleCreateBlankTab}
            aria-label="新建标签页"
            title="新建标签页"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-background/70 px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <Plus className="size-3" strokeWidth={1.9} aria-hidden="true" />
            <span>新建</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {sessionScopedTabs.length === 0 ? (
            <div
              data-slot="right-browser-list-empty"
              className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border/80 bg-background/40 px-4 py-6 text-center"
            >
              <div className="flex size-9 items-center justify-center rounded-md bg-accent/60 text-muted-foreground">
                <Globe className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <div className="text-[12.5px] font-medium text-foreground">暂无打开的网页</div>
                <div className="text-[11px] leading-relaxed text-muted-foreground">
                  点击对话中的网页链接或新建标签页即可展开浏览，合上后仍会保留页面状态。
                </div>
              </div>
              <button
                type="button"
                onClick={handleCreateBlankTab}
                className={recoveryButton}
              >
                新建标签页
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {[
                { key: 'controlled', heading: '本会话受控', items: controlledTabs },
                { key: 'manual', heading: controlledTabs.length > 0 ? '手动浏览' : '', items: manualTabs },
              ]
                .filter((group) => group.items.length > 0)
                .map((group) => (
                  <div key={group.key} className="space-y-1">
                    {group.heading ? (
                      <div className="px-1 text-[10.5px] font-medium text-muted-foreground">
                        {group.heading}
                      </div>
                    ) : null}
                    <div className="space-y-1" role="list">
                      {group.items.map((tab) => {
                        const isSelected = tab.id === activeTab?.id;
                        const tabIssues =
                          (tab.navState?.recentConsoleErrors.length ?? 0) +
                          Number(Boolean(tab.navState?.lastError));
                        const tabLoading = Boolean(tab.navState?.isLoading);
                        const displayTitle = tab.navState?.title || tab.title || '新标签页';
                        const displaySub = formatCompactHost(tab.url);
                        const tabControlled = Boolean(tab.controlState && tab.controlState !== 'idle');

                        return (
                          <div
                            key={tab.id}
                            role="listitem"
                            data-slot="right-browser-tab-item"
                            data-tab-id={tab.id}
                            data-control-state={tab.controlState ?? 'idle'}
                            data-active={isSelected && showBrowserView ? 'true' : 'false'}
                            onClick={() => handleSelectTab(tab.id)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                handleSelectTab(tab.id);
                              }
                            }}
                            tabIndex={0}
                            className={cn(
                              'group flex items-start gap-2 rounded-md border px-2.5 py-2 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              isSelected && showBrowserView
                                ? 'border-primary/40 bg-primary/8 text-foreground'
                                : isSelected
                                  ? 'border-border bg-accent/50 text-foreground hover:bg-accent/70'
                                  : 'border-transparent bg-background/50 text-foreground hover:border-border/70 hover:bg-accent/45',
                            )}
                          >
                            <div className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                              {tabLoading ? (
                                <Loader2 className="size-3.5 animate-spin text-primary" strokeWidth={1.8} aria-hidden="true" />
                              ) : tabControlled ? (
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'size-2 rounded-full',
                                    tab.controlState === 'agent_controlled' && 'bg-primary animate-pulse',
                                    tab.controlState === 'paused_by_human' && 'bg-amber',
                                    tab.controlState === 'paused_by_devtools' && 'bg-destructive',
                                  )}
                                />
                              ) : (
                                <Globe className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-[12px] font-medium leading-tight">
                                  {displayTitle}
                                </span>
                                {tabIssues > 0 ? (
                                  <span
                                    title={`页面有 ${tabIssues} 条告警或错误`}
                                    className="shrink-0 rounded-full bg-destructive/15 px-1.5 text-[10px] font-medium text-destructive"
                                  >
                                    {tabIssues}
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
                                {displaySub}
                              </div>
                              {bridge && tab.url && !tabControlled ? (
                                <button
                                  type="button"
                                  data-slot="right-browser-tab-handoff"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    requestTabControlAction(tab.surfaceKey, 'handoff');
                                  }}
                                  className="mt-1 inline-flex items-center gap-1 rounded border border-border/80 bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tx-fast cursor-pointer hover:border-primary/40 hover:text-primary"
                                >
                                  <Bot className="size-2.5" strokeWidth={1.8} aria-hidden="true" />
                                  <span>交给智能体</span>
                                </button>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              aria-label={`关闭标签页 ${displayTitle}`}
                              title="关闭标签页"
                              data-slot="right-browser-close-tab"
                              onClick={(event) => handleCloseTab(event, tab.id)}
                              className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-65 tx-fast cursor-pointer hover:bg-accent hover:text-foreground group-hover:opacity-100"
                            >
                              <X className="size-3" strokeWidth={1.8} aria-hidden="true" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {/* 快捷开发服务入口 */}
          <div className="mt-4 space-y-1.5 border-t border-border/60 pt-3">
            <div className="px-1 text-[10.5px] font-medium text-muted-foreground">
              常用本地预览
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickUrls.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  onClick={() => handleOpenQuickUrl(candidate)}
                  className={recoveryButton}
                >
                  {formatCompactHost(candidate)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
RightSideBrowserTab.displayName = 'RightSideBrowserTab';

/**
 * `[Renderer]` 独立插件面板窗口宿主壳（`preset === 'panel'`，`design/0091 §工作方式.4`）。
 *
 * @remarks
 * - `standard` 边框模式渲染 `36px` 幽篁四态语义顶栏（不可伪造宿主插件身份徽标、多机在线时 8 档设备语义色圆点与别名、
 *   原生拖窗区、Pin 置顶、按需收拢回右侧栏与关闭）；
 * - `frameless` 边框模式渲染全出血画布并由宿主永久在右上角叠置不可被 `<iframe>` 遮挡的安全拖拽/关闭微胶囊；
 * - 缩放拖拽期自动在 `<iframe>` 上覆盖透明捕获防断触层，防止光标滑入子帧导致缩放中断；
 * - 聚焦面板订阅主进程 `QuitGuard` 状态并在顶部浮现克制防误退提示条。
 */

import * as React from 'react';
import {
  BellOff,
  Check,
  GripVertical,
  PanelRight,
  Pin,
  PinOff,
  Power,
  Puzzle,
  RefreshCw,
  X,
} from 'lucide-react';
import type { QuitGuardState } from '@shared/contracts/apis/quit-guard';
import type {
  PluginViewDocumentDto,
  PluginWindowBootstrapPayload,
  PluginWindowDragStatePayload,
  PluginWindowPointerVectorPayload,
  PluginWindowPreloadApi,
} from '@shared/types/plugin';
import type { TaskManagerDataSource } from '@shared/types/task-manager';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { TaskManagerView } from '@/features/task-manager';
import { cn } from '@/lib/utils';
import { SpriteSheetRuntimeContext } from '@/features/plugins/sdui/primitives/SduiSpriteSheetNode';
import type { SduiActionContext } from '@/features/plugins/sdui/sduiStyles';
import { PluginWindowSduiRenderer } from './PluginWindowSduiRenderer';
import { resolvePluginWindowStrings } from './strings';
import {
  buildHostWindowContextPayload,
  collectWindowHostThemeTokens,
  createPluginWindowIframeMessageHandler,
  postHostMessageToPluginIframe,
} from './windowBridge';

// ==============================
// 导出独立面板宿主壳属性与组件
// ==============================

/** `[Renderer]` {@link PanelWindowShell} 独立插件面板窗口宿主壳组件属性（`design/0091`）。 */
export interface PanelWindowShellProps {
  readonly bootstrap: PluginWindowBootstrapPayload;
  readonly api: PluginWindowPreloadApi;
  readonly dragState: PluginWindowDragStatePayload | null;
  readonly pointerVector: PluginWindowPointerVectorPayload | null;
  readonly lastMenuAction: { readonly actionId: string; readonly seq: number } | null;
  readonly quitGuardState: QuitGuardState | null;
}

const RESIZE_EDGE_PX = 10;

function parseInitialStateJson(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * `[Renderer]` 可拖拽缩放的独立插件面板（`panel`）宿主壳组件（`design/0091`）。
 *
 * @remarks
 * 渲染不可伪造身份顶栏（插件名、多设备色标、收归右侧栏与自动弹窗抑制提示）、
 * 无框边缘缩放热区与受控 `iframe` / SDUI 视图宿主。
 */
export const PanelWindowShell: React.FC<PanelWindowShellProps> = ({
  bootstrap,
  api,
  dragState,
  pointerVector,
  lastMenuAction,
  quitGuardState,
}) => {
  const strings = resolvePluginWindowStrings(bootstrap.locale);
  const isNativeTaskManager =
    bootstrap.windowKind === 'native' && bootstrap.nativeViewId === 'task-manager';
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const lastRefreshSeqRef = React.useRef(bootstrap.viewRefreshSeq ?? 0);
  const framelessDraggingRef = React.useRef(false);
  const lastFramelessHeartbeatRef = React.useRef(0);
  const [autoPopupDismissed, setAutoPopupDismissed] = React.useState(false);
  const [suppressingAuto, setSuppressingAuto] = React.useState(false);
  const [resizeShieldActive, setResizeShieldActive] = React.useState(false);

  // 声明式 SDUI 视图状态
  const [sduiDoc, setSduiDoc] = React.useState<PluginViewDocumentDto | null>(null);
  const [sduiState, setSduiState] = React.useState<Record<string, unknown>>(() => ({
    ...(bootstrap.initialState ?? {}),
  }));
  const [loadingView, setLoadingView] = React.useState(bootstrap.uiMode === 'declarative');

  const loadDeclarativeView = React.useCallback(async () => {
    if (isNativeTaskManager || bootstrap.uiMode !== 'declarative') return;
    setLoadingView(true);
    try {
      const res = await api.getPluginView({
        workspaceRoot: bootstrap.workspaceRoot,
        sessionId: bootstrap.sessionId,
        viewId: bootstrap.viewId || 'main',
      });
      if (res?.document) {
        setSduiDoc(res.document);
        setSduiState((prev) => ({
          ...parseInitialStateJson(res.document?.stateJson),
          ...(bootstrap.initialState ?? {}),
          ...prev,
        }));
      }
    } catch {
      // 保留空态由重载按钮恢复
    } finally {
      setLoadingView(false);
    }
  }, [api, bootstrap.initialState, bootstrap.sessionId, bootstrap.uiMode, bootstrap.viewId, bootstrap.workspaceRoot]);

  React.useEffect(() => {
    if (!isNativeTaskManager && bootstrap.uiMode === 'declarative') {
      void loadDeclarativeView();
    }
  }, [bootstrap.uiMode, bootstrap.viewRefreshSeq, isNativeTaskManager, loadDeclarativeView]);

  // HTML 沙箱模式：窗口缩放与靠边指针防断触保护层
  React.useEffect(() => {
    if (isNativeTaskManager || bootstrap.uiMode !== 'html' || typeof window === 'undefined') {
      return undefined;
    }
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    const armShield = () => {
      setResizeShieldActive(true);
      if (releaseTimer) clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        setResizeShieldActive(false);
        releaseTimer = null;
      }, 180);
    };
    const handlePointerMove = (e: PointerEvent) => {
      const nearEdge =
        e.clientX <= RESIZE_EDGE_PX ||
        e.clientY <= RESIZE_EDGE_PX ||
        e.clientX >= window.innerWidth - RESIZE_EDGE_PX ||
        e.clientY >= window.innerHeight - RESIZE_EDGE_PX;
      if (nearEdge && e.buttons === 1) {
        armShield();
      }
    };
    window.addEventListener('resize', armShield);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener('resize', armShield);
      window.removeEventListener('pointermove', handlePointerMove);
      if (releaseTimer) clearTimeout(releaseTimer);
    };
  }, [bootstrap.uiMode]);

  // HTML 沙箱模式：绑定双向 WindowHostBridge
  const pushWindowContext = React.useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !bootstrap.expectedOrigin) return;
    const tokens = collectWindowHostThemeTokens();
    postHostMessageToPluginIframe(win, bootstrap.expectedOrigin, {
      type: 'host:theme',
      payload: {
        theme: bootstrap.theme,
        palette: bootstrap.palette,
        motionMode: bootstrap.motionMode,
        tokens,
        pluginId: bootstrap.pluginId,
        slot: 'panel',
      },
    });
    postHostMessageToPluginIframe(win, bootstrap.expectedOrigin, {
      type: 'host:windowContext',
      payload: buildHostWindowContextPayload(bootstrap, tokens),
    });
  }, [bootstrap]);

  React.useEffect(() => {
    if (isNativeTaskManager || bootstrap.uiMode !== 'html') return;
    pushWindowContext();
  }, [bootstrap, isNativeTaskManager, pushWindowContext]);

  React.useEffect(() => {
    const seq = bootstrap.viewRefreshSeq ?? 0;
    if (bootstrap.uiMode !== 'html' || seq <= lastRefreshSeqRef.current) return;
    lastRefreshSeqRef.current = seq;
    postHostMessageToPluginIframe(iframeRef.current?.contentWindow, bootstrap.expectedOrigin, {
      type: 'host:windowRefresh',
      payload: {
        seq,
        summary: bootstrap.summary ?? null,
      },
    });
  }, [bootstrap.expectedOrigin, bootstrap.summary, bootstrap.uiMode, bootstrap.viewRefreshSeq]);

  React.useEffect(() => {
    if (bootstrap.uiMode !== 'html' || !dragState) return;
    postHostMessageToPluginIframe(iframeRef.current?.contentWindow, bootstrap.expectedOrigin, {
      type: 'host:windowDragState',
      payload: dragState,
    });
  }, [bootstrap.expectedOrigin, bootstrap.uiMode, dragState]);

  React.useEffect(() => {
    if (bootstrap.uiMode !== 'html' || !pointerVector) return;
    postHostMessageToPluginIframe(iframeRef.current?.contentWindow, bootstrap.expectedOrigin, {
      type: 'host:windowPointerVector',
      payload: pointerVector,
    });
  }, [bootstrap.expectedOrigin, bootstrap.uiMode, pointerVector]);

  React.useEffect(() => {
    if (bootstrap.uiMode !== 'html' || !lastMenuAction) return;
    postHostMessageToPluginIframe(iframeRef.current?.contentWindow, bootstrap.expectedOrigin, {
      type: 'host:windowMenuAction',
      payload: { actionId: lastMenuAction.actionId },
    });
  }, [bootstrap.expectedOrigin, bootstrap.uiMode, lastMenuAction]);

  React.useEffect(() => {
    if (isNativeTaskManager || bootstrap.uiMode !== 'html') return undefined;
    const handler = createPluginWindowIframeMessageHandler({
      getIframeWindow: () => iframeRef.current?.contentWindow,
      expectedOrigin: bootstrap.expectedOrigin,
      bootstrap,
      api,
    });
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [api, bootstrap]);

  const handleDeclarativeAction = React.useCallback(
    (action: SduiActionContext) => {
      let parsed: Record<string, unknown> = {};
      try {
        const raw = JSON.parse(action.payloadJson || '{}');
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        // 忽略非法 JSON
      }

      if (action.actionKind === 'compose_quote') {
        if (typeof parsed.text === 'string' && parsed.text) {
          void api.requestComposeQuote(parsed.text).catch(() => {});
        }
        return;
      }
      if (action.actionKind === 'open_link') {
        if (typeof parsed.url === 'string' && /^https?:\/\//i.test(parsed.url)) {
          window.open(parsed.url, '_blank', 'noopener,noreferrer');
        }
        return;
      }
      if (action.actionKind === 'open_window') {
        const windowKey = String(parsed.windowKey ?? parsed.window_key ?? 'main').trim() || 'main';
        void api
          .openWindow({
            windowKey,
            ...(typeof parsed.blueprintKey === 'string' ? { blueprintKey: parsed.blueprintKey } : {}),
            ...(parsed.preset === 'overlay' || parsed.preset === 'panel'
              ? { preset: parsed.preset }
              : {}),
            ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
            ...(typeof parsed.viewId === 'string' ? { viewId: parsed.viewId } : {}),
            ...(typeof parsed.entry === 'string' ? { entry: parsed.entry } : {}),
            ...(typeof parsed.width === 'number' ? { width: parsed.width } : {}),
            ...(typeof parsed.height === 'number' ? { height: parsed.height } : {}),
            ...(parsed.initialState && typeof parsed.initialState === 'object' && !Array.isArray(parsed.initialState)
              ? { initialState: parsed.initialState as Record<string, unknown> }
              : {}),
          })
          .catch(() => {});
        return;
      }
      if (action.actionKind === 'close_window') {
        const windowKey = String(parsed.windowKey ?? parsed.window_key ?? '').trim();
        void api.closeWindow(windowKey ? { windowKey } : undefined).catch(() => {});
        return;
      }
      if (action.actionKind === 'ui_navigate' || action.actionKind === 'ui:navigate') {
        const mod = parsed.module === 'git' ? 'git' : parsed.module === 'files' ? 'files' : null;
        const relativePath = String(parsed.relativePath ?? parsed.path ?? '').trim();
        if (mod && relativePath) {
          void api
            .requestUiNavigate({
              module: mod,
              mountId: typeof parsed.mountId === 'string' ? parsed.mountId : '',
              relativePath,
              line: typeof parsed.line === 'number' ? parsed.line : 0,
              staged: Boolean(parsed.staged),
            })
            .catch(() => {});
        }
        return;
      }

      void api
        .invokePluginAction({
          workspaceRoot: bootstrap.workspaceRoot,
          sessionId: bootstrap.sessionId,
          viewId: bootstrap.viewId || 'main',
          actionId: action.actionId,
          payloadJson: action.payloadJson || '{}',
          stateJson: JSON.stringify(sduiState),
          cursor: action.cursor,
        })
        .then((res) => {
          if (res?.updatedDocument) {
            setSduiDoc(res.updatedDocument);
            setSduiState((prev) => ({
              ...prev,
              ...parseInitialStateJson(res.updatedDocument?.stateJson),
            }));
          }
          if (res?.ok && res.composeQuote) {
            void api.requestComposeQuote(res.composeQuote).catch(() => {});
          }
          if (res?.ok && res.navigateTarget) {
            void api.requestUiNavigate(res.navigateTarget).catch(() => {});
          }
        })
        .catch(() => {});
    },
    [api, bootstrap.sessionId, bootstrap.viewId, bootstrap.workspaceRoot, sduiState],
  );

  const handleSuppressAutoPopup = React.useCallback(async () => {
    if (suppressingAuto) return;
    setSuppressingAuto(true);
    try {
      await api.suppressAutoPopup();
      setAutoPopupDismissed(true);
    } finally {
      setSuppressingAuto(false);
    }
  }, [api, suppressingAuto]);

  const showDeviceBadge = bootstrap.connectedDeviceCount > 1 && Boolean(bootstrap.deviceAlias);
  const deviceTone = resolveDeviceColorTone(bootstrap.deviceColorToken);
  const isFrameless = bootstrap.chromeMode === 'frameless';
  const showAutoBanner =
    bootstrap.autoOpenedNotice && !bootstrap.autoPopupSuppressed && !autoPopupDismissed;
  const showQuitGuard = Boolean(quitGuardState && quitGuardState.phase !== 'idle');

  const spriteRuntimeValue = React.useMemo(
    () => ({
      dragState,
      pointerVector,
      reducedMotion: bootstrap.reducedMotion,
      assetBaseUrl: bootstrap.expectedOrigin,
      pluginId: bootstrap.pluginId,
      workspaceRoot: bootstrap.workspaceRoot,
    }),
    [bootstrap.expectedOrigin, bootstrap.pluginId, bootstrap.reducedMotion, bootstrap.workspaceRoot, dragState, pointerVector],
  );

  const hostActivity = React.useMemo(() => {
    const rawState = bootstrap.initialState?.activityState;
    const activityState: 'waiting' | 'failed' | 'review' | 'running' | 'idle' =
      rawState === 'waiting' ||
      rawState === 'failed' ||
      rawState === 'review' ||
      rawState === 'running' ||
      rawState === 'idle'
        ? rawState
        : 'idle';
    const pendingApprovalCount = Number(bootstrap.initialState?.pendingApprovalCount ?? 0) || 0;
    const runningSessionCount = Number(bootstrap.initialState?.runningSessionCount ?? 0) || 0;
    return {
      activityState,
      pendingApprovalCount,
      runningSessionCount,
      reducedMotion: bootstrap.reducedMotion,
    };
  }, [bootstrap.initialState, bootstrap.reducedMotion]);

  const nativeTaskManagerDataSource = React.useMemo<TaskManagerDataSource | null>(() => {
    if (!isNativeTaskManager || !api.taskManager) return null;
    const tm = api.taskManager;
    return {
      runtime: 'electron-window',
      listObservableDevices: () => tm.listObservableDevices(),
      getSnapshot: (nodeId) => tm.getSnapshot(nodeId, { includeChildProcesses: true }),
      subscribe: (nodeId, intervalMs, onSnapshot, onStatus) =>
        tm.subscribe({ nodeId, intervalMs }, onSnapshot, onStatus),
      focusSession: (nodeId, sessionId) => tm.focusSessionInMainWindow(nodeId, sessionId),
    };
  }, [api.taskManager, isNativeTaskManager]);

  if (isNativeTaskManager && nativeTaskManagerDataSource) {
    return (
      <div
        data-slot="native-panel-window-shell"
        data-window-kind="native"
        data-native-view="task-manager"
        className="relative flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground select-none"
      >
        {/* 聚焦原生独立面板时复用同源 QuitGuard 防误退横幅 */}
        {showQuitGuard && quitGuardState ? (
          <div
            role="status"
            aria-live="assertive"
            data-slot="plugin-panel-quit-guard-banner"
            className="pointer-events-none fixed top-11 left-1/2 z-[var(--z-toast)] -translate-x-1/2"
          >
            <div className="popover-glass flex items-center gap-2.5 rounded-xl border border-destructive/45 px-3 py-2 text-[12px]">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-destructive/12 text-destructive">
                {quitGuardState.phase === 'quitting' ? (
                  <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Power className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">
                  {quitGuardState.phase === 'quitting'
                    ? strings.quitGuardQuittingTitle
                    : strings.quitGuardTitle}
                </div>
                <div className="truncate text-[10.5px] text-muted-foreground">
                  {quitGuardState.phase === 'quitting'
                    ? strings.quitGuardQuittingSubtitle
                    : strings.quitGuardSubtitle}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <TaskManagerView
          dataSource={nativeTaskManagerDataSource}
          initialNodeId={bootstrap.targetNodeId || bootstrap.nodeId}
          windowChrome={{
            alwaysOnTop: bootstrap.alwaysOnTop,
            onTogglePin: () => void api.togglePin().catch(() => {}),
            onClose: () => void api.closeWindow().catch(() => {}),
            onHeaderContextMenu: (e) => {
              e.preventDefault();
              void api.showContextMenu({ x: Math.round(e.clientX), y: Math.round(e.clientY) }).catch(() => {});
            },
            onTargetNodeChanged: (nodeId) => {
              void api.taskManager?.switchTargetNode(nodeId).catch(() => {});
            },
          }}
        />
      </div>
    );
  }

  return (
    <div
      data-slot="plugin-panel-window-shell"
      data-chrome-mode={bootstrap.chromeMode}
      data-plugin-id={bootstrap.pluginId}
      data-window-key={bootstrap.windowKey}
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground select-none"
    >
      {/* 1. Standard 36px 四态宿主身份顶栏（不可被插件伪造） */}
      {!isFrameless ? (
        <header
          data-slot="plugin-panel-titlebar"
          className="verdor-drag-region flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-sidebar px-2.5 text-[12px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              data-slot="plugin-panel-identity-badge"
              className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border/80 bg-card/85 px-1.5 py-0.5 text-[11px] font-medium text-foreground"
            >
              <Puzzle className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
              <span className="max-w-[140px] truncate">{bootstrap.pluginDisplayName}</span>
            </span>

            {bootstrap.title && bootstrap.title !== bootstrap.pluginDisplayName ? (
              <span className="min-w-0 truncate text-[11.5px] text-muted-foreground">
                {bootstrap.title}
              </span>
            ) : null}

            {showDeviceBadge ? (
              <span
                data-slot="plugin-panel-device-badge"
                className="inline-flex max-w-[132px] shrink-0 items-center gap-1 rounded-sm border border-border/75 bg-card/75 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: deviceTone.dotColor }}
                />
                <span className="truncate">{bootstrap.deviceAlias}</span>
              </span>
            ) : null}
          </div>

          <div data-no-drag="true" className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              data-slot="plugin-panel-pin-btn"
              aria-pressed={bootstrap.alwaysOnTop}
              aria-label={bootstrap.alwaysOnTop ? strings.unpinWindow : strings.pinWindow}
              title={bootstrap.alwaysOnTop ? strings.unpinWindow : strings.pinWindow}
              onClick={() => void api.togglePin().catch(() => {})}
              className={cn(
                'flex size-6.5 items-center justify-center rounded-md tx-fast cursor-pointer',
                bootstrap.alwaysOnTop
                  ? 'bg-emphasis/12 text-emphasis'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {bootstrap.alwaysOnTop ? (
                <PinOff className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Pin className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>

            {bootstrap.allowDockToRightSide ? (
              <button
                type="button"
                data-slot="plugin-panel-dock-btn"
                aria-label={strings.dockToRightSide}
                title={strings.dockToRightSide}
                onClick={() => void api.dockToRightSide().catch(() => {})}
                className="flex size-6.5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <PanelRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            <button
              type="button"
              data-slot="plugin-panel-close-btn"
              aria-label={strings.closeWindow}
              title={strings.closeWindow}
              onClick={() => void api.closeWindow().catch(() => {})}
              className="flex size-6.5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive"
            >
              <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>
      ) : (
        /* Frameless 模式：宿主右上角永久置顶、不可被 iframe 遮挡的安全拖拽与关闭微胶囊 */
        <div
          data-slot="plugin-panel-frameless-capsule"
          className="popover-glass fixed top-2 right-2 z-[var(--z-popover)] inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] text-foreground"
        >
          <button
            type="button"
            data-slot="plugin-panel-frameless-drag"
            aria-label={strings.dragHandleAria}
            onPointerDown={(e) => {
              if (e.button === 0) {
                framelessDraggingRef.current = true;
                lastFramelessHeartbeatRef.current = Date.now();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // 忽略
                }
                api.beginDrag({ pointerId: e.pointerId });
              }
            }}
            onPointerMove={(e) => {
              if (!framelessDraggingRef.current) return;
              if ((e.buttons & 1) === 0) {
                framelessDraggingRef.current = false;
                api.endDrag();
                return;
              }
              const now = Date.now();
              if (now - lastFramelessHeartbeatRef.current >= 80) {
                lastFramelessHeartbeatRef.current = now;
                api.heartbeatDrag?.();
              }
            }}
            onPointerUp={() => {
              if (framelessDraggingRef.current) {
                framelessDraggingRef.current = false;
                api.endDrag();
              }
            }}
            onPointerCancel={() => {
              if (framelessDraggingRef.current) {
                framelessDraggingRef.current = false;
                api.endDrag();
              }
            }}
            onLostPointerCapture={() => {
              if (framelessDraggingRef.current) {
                framelessDraggingRef.current = false;
                api.endDrag();
              }
            }}
            className="inline-flex cursor-grab items-center gap-1 pr-1 text-muted-foreground active:cursor-grabbing hover:text-foreground"
          >
            <GripVertical className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span className="max-w-[100px] truncate font-medium text-foreground">
              {bootstrap.pluginDisplayName}
            </span>
          </button>

          {showDeviceBadge ? (
            <span
              data-slot="plugin-panel-device-badge"
              className="inline-flex max-w-[92px] items-center gap-1 border-l border-border/70 pl-1.5 text-[10px] text-muted-foreground"
            >
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: deviceTone.dotColor }}
              />
              <span className="truncate">{bootstrap.deviceAlias}</span>
            </span>
          ) : null}

          {bootstrap.allowDockToRightSide ? (
            <button
              type="button"
              data-slot="plugin-panel-dock-btn"
              aria-label={strings.dockToRightSide}
              title={strings.dockToRightSide}
              onClick={() => void api.dockToRightSide().catch(() => {})}
              className="flex size-5 items-center justify-center rounded-full text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <PanelRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            data-slot="plugin-panel-close-btn"
            aria-label={strings.closeWindow}
            title={strings.closeWindow}
            onClick={() => void api.closeWindow().catch(() => {})}
            className="flex size-5 items-center justify-center rounded-full text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive"
          >
            <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 2. 非手势后台自动弹出温和提醒横幅（一键永久抑制） */}
      {showAutoBanner ? (
        <div
          data-slot="plugin-panel-auto-opened-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border/75 bg-muted/45 px-3 py-1.5 text-[11.5px] text-muted-foreground"
        >
          <span className="truncate">{strings.autoOpenedBanner}</span>
          <button
            type="button"
            disabled={suppressingAuto}
            data-slot="plugin-panel-suppress-auto-btn"
            onClick={() => void handleSuppressAutoPopup()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis disabled:opacity-50"
          >
            <BellOff className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{strings.autoOpenedSuppressAction}</span>
          </button>
        </div>
      ) : null}

      {/* 3. 聚焦独立面板时的防误退提示胶囊（与主工作台 QuitGuardHud 视觉同源） */}
      {showQuitGuard && quitGuardState ? (
        <div
          role="status"
          aria-live="assertive"
          data-slot="plugin-panel-quit-guard-banner"
          className="pointer-events-none fixed top-11 left-1/2 z-[var(--z-toast)] -translate-x-1/2"
        >
          <div className="popover-glass flex items-center gap-2.5 rounded-xl border border-destructive/45 px-3 py-2 text-[12px]">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-destructive/12 text-destructive">
              {quitGuardState.phase === 'quitting' ? (
                <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Power className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <div className="truncate font-medium text-foreground">
                {quitGuardState.phase === 'quitting'
                  ? strings.quitGuardQuittingTitle
                  : strings.quitGuardTitle}
              </div>
              <div className="truncate text-[10.5px] text-muted-foreground">
                {quitGuardState.phase === 'quitting'
                  ? strings.quitGuardQuittingSubtitle
                  : strings.quitGuardSubtitle}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 4. 主内容承载区（HTML 沙箱 iframe 或轻壳 SDUI 声明式视图） */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {bootstrap.uiMode === 'html' ? (
          <>
            <iframe
              ref={iframeRef}
              title={bootstrap.title || bootstrap.pluginDisplayName}
              data-slot="plugin-panel-iframe"
              src={bootstrap.iframeUrl}
              sandbox="allow-scripts allow-same-origin"
              onLoad={pushWindowContext}
              className="h-full w-full border-0 bg-background"
            />
            {resizeShieldActive ? (
              <div
                data-slot="panel-iframe-resize-shield"
                aria-hidden="true"
                className="fixed inset-0 z-[var(--z-local-float)] bg-transparent"
              />
            ) : null}
          </>
        ) : (
          <SpriteSheetRuntimeContext.Provider value={spriteRuntimeValue}>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {sduiDoc ? (
                <PluginWindowSduiRenderer
                  document={sduiDoc}
                  state={sduiState}
                  hostActivity={hostActivity}
                  strings={strings}
                  onStateChange={(key, val) =>
                    setSduiState((prev) => ({ ...prev, [key]: val }))
                  }
                  onAction={handleDeclarativeAction}
                />
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-[12px] text-muted-foreground">
                  <span>{loadingView ? strings.loadingView : strings.emptyView}</span>
                  {!loadingView ? (
                    <button
                      type="button"
                      onClick={() => void loadDeclarativeView()}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[11.5px] text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis"
                    >
                      <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      <span>{strings.reloadView}</span>
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </SpriteSheetRuntimeContext.Provider>
        )}
      </main>
    </div>
  );
};
PanelWindowShell.displayName = 'PanelWindowShell';

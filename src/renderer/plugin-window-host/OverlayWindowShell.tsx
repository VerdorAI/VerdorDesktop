/**
 * `[Renderer]` 无边框全透明悬浮扩展宿主壳（`preset === 'overlay'`，`design/0091 §工作方式.4`）。
 *
 * @remarks
 * - 全透明舞台（`bg-transparent`），本地 `O(1)` 查验 `HitBitmap` 与 `InteractiveRegions`，
 *   仅在命中布尔态翻转时向主进程发送 `setHitTestResult(opaque)`；
 * - 当运行于 Linux Wayland（`capabilities.pixelClickThrough === false`）时自动启用紧凑圆角语义胶囊热区；
 * - 支持 `declarative`（直渲 `PluginWindowSduiRenderer` + `SduiSpriteSheetNode` 并自动采样 `HitBitmap`）与
 *   `html`（内嵌 `<iframe sandbox="allow-scripts allow-same-origin">` + 完整 `WindowHostBridge` 双向转发）；
 * - 右键统一弹出由主进程渲染的不可屏蔽原生逃生安全菜单（`showContextMenu`）。
 */

import * as React from 'react';
import type {
  PluginViewDocumentDto,
  PluginWindowBootstrapPayload,
  PluginWindowDragStatePayload,
  PluginWindowHitBitmapPayload,
  PluginWindowInteractiveRegionDto,
  PluginWindowPointerVectorPayload,
  PluginWindowPreloadApi,
} from '@shared/types/plugin';
import { cn } from '@/lib/utils';
import { SpriteSheetRuntimeContext } from '@/features/plugins/sdui/primitives/SduiSpriteSheetNode';
import type { SduiActionContext } from '@/features/plugins/sdui/sduiStyles';
import { PluginWindowSduiRenderer } from './PluginWindowSduiRenderer';
import { resolvePluginWindowStrings } from './strings';
import {
  buildHostWindowContextPayload,
  collectWindowHostThemeTokens,
  createPluginWindowIframeMessageHandler,
  decodeHitBitmap,
  hitTestDecodedBitmap,
  hitTestInteractiveRegions,
  postHostMessageToPluginIframe,
  type DecodedHitBitmap,
} from './windowBridge';

// ==============================
// 导出悬浮扩展宿主壳属性与组件
// ==============================

/** `[Renderer]` {@link OverlayWindowShell} 悬浮挂件窗口宿主壳组件属性（`design/0091`）。 */
export interface OverlayWindowShellProps {
  readonly bootstrap: PluginWindowBootstrapPayload;
  readonly api: PluginWindowPreloadApi;
  readonly dragState: PluginWindowDragStatePayload | null;
  readonly pointerVector: PluginWindowPointerVectorPayload | null;
  readonly lastMenuAction: { readonly actionId: string; readonly seq: number } | null;
}

const DRAG_START_THRESHOLD_PX = 3;

function parseStateJson(raw: string | undefined): Record<string, unknown> {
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
 * `[Renderer]` 无边框透明插件悬浮挂件（`overlay`）宿主壳组件（`design/0091`）。
 *
 * @remarks
 * 承载 `ui.sdui@v1` 或 `verdor-plugin://` 隔离 iframe 内容，实现动态 `HitBitmap` / 交互区域
 * 穿透切换、防 DPI 漂移屏幕拖拽、右键菜单触发与指针极角透传。
 */
export const OverlayWindowShell: React.FC<OverlayWindowShellProps> = ({
  bootstrap,
  api,
  dragState,
  pointerVector,
  lastMenuAction,
}) => {
  const strings = resolvePluginWindowStrings(bootstrap.locale);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);

  const decodedBitmapRef = React.useRef<DecodedHitBitmap | null>(null);
  const regionsRef = React.useRef<readonly PluginWindowInteractiveRegionDto[]>([]);
  const lastOpaqueRef = React.useRef<boolean | null>(null);
  const draggingRef = React.useRef(false);
  const dragOriginRef = React.useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const lastDragHeartbeatMsRef = React.useRef(0);
  const lastRefreshSeqRef = React.useRef(bootstrap.viewRefreshSeq ?? 0);

  const [sduiDoc, setSduiDoc] = React.useState<PluginViewDocumentDto | null>(null);
  const [sduiState, setSduiState] = React.useState<Record<string, unknown>>(() => ({
    ...(bootstrap.initialState ?? {}),
  }));

  const emitHitTestFlip = React.useCallback(
    (opaque: boolean) => {
      if (lastOpaqueRef.current === opaque) return;
      lastOpaqueRef.current = opaque;
      api.setHitTestResult(opaque);
    },
    [api],
  );

  // 加载声明式 overlay 文档（并在 viewRefreshSeq 递增时实时重拉）
  React.useEffect(() => {
    if (bootstrap.uiMode !== 'declarative') return undefined;
    let cancelled = false;
    void api
      .getPluginView({
        workspaceRoot: bootstrap.workspaceRoot,
        sessionId: bootstrap.sessionId,
        viewId: bootstrap.viewId || 'main',
      })
      .then((res) => {
        if (cancelled || !res?.document) return;
        setSduiDoc(res.document);
        setSduiState((prev) => ({
          ...prev,
          ...(bootstrap.initialState ?? {}),
          ...parseStateJson(res.document?.stateJson),
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    api,
    bootstrap.initialState,
    bootstrap.sessionId,
    bootstrap.uiMode,
    bootstrap.viewId,
    bootstrap.viewRefreshSeq,
    bootstrap.workspaceRoot,
  ]);

  // 主进程看门狗或外部终止拖拽时同步释放本地拖拽锁
  React.useEffect(() => {
    if (dragState?.phase === 'end') {
      draggingRef.current = false;
      dragOriginRef.current = null;
    }
  }, [dragState?.phase]);

  // 宿主层强制结束拖拽兜底（当底层透明面板丢 pointerup 或检测到松键时立即停止跟鼠标）
  const forceStopDrag = React.useCallback(() => {
    dragOriginRef.current = null;
    if (!draggingRef.current) return;
    draggingRef.current = false;
    api.endDrag();
    if (bootstrap.uiMode === 'html') {
      postHostMessageToPluginIframe(iframeRef.current?.contentWindow, bootstrap.expectedOrigin, {
        type: 'host:windowDragState',
        payload: { phase: 'end', dx: 0, dy: 0, vx: 0, vy: 0, dockedEdge: null },
      });
    }
  }, [api, bootstrap.expectedOrigin, bootstrap.uiMode]);

  // 本地 O(1) HitBitmap / InteractiveRegions 指针穿透判定（仅在翻转时 IPC 通知主进程）
  // 注意：macOS setIgnoreMouseEvents(true, { forward: true }) 转发的是 mousemove 事件，
  // 需同时监听 mousemove 与 pointermove 才能在指针移回实体像素时立即解除穿透，
  // 并在拖拽期校验 (buttons & 1) === 0 时立即终止粘连拖拽。
  React.useEffect(() => {
    if (!bootstrap.capabilities.pixelClickThrough) {
      emitHitTestFlip(true);
    }
    const evaluatePoint = (clientX: number, clientY: number, buttons: number) => {
      if (draggingRef.current) {
        if ((buttons & 1) === 0) {
          forceStopDrag();
          return;
        }
        emitHitTestFlip(true);
        return;
      }
      if (!bootstrap.capabilities.pixelClickThrough) return;
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const x = clientX - rect.left;
      const y = clientY - rect.top;

      let opaque = true;
      if (decodedBitmapRef.current) {
        opaque = hitTestDecodedBitmap(
          decodedBitmapRef.current,
          x / rect.width,
          y / rect.height,
        );
      } else if (regionsRef.current.length > 0) {
        opaque = hitTestInteractiveRegions(regionsRef.current, x, y);
      }
      emitHitTestFlip(opaque);
    };
    const handlePointerMove = (e: PointerEvent) => evaluatePoint(e.clientX, e.clientY, e.buttons);
    const handleMouseMove = (e: MouseEvent) => evaluatePoint(e.clientX, e.clientY, e.buttons);
    const handleRelease = () => {
      if (draggingRef.current) {
        forceStopDrag();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && draggingRef.current) {
        forceStopDrag();
      }
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true, capture: true });
    window.addEventListener('mousemove', handleMouseMove, { passive: true, capture: true });
    window.addEventListener('pointerup', handleRelease, true);
    window.addEventListener('mouseup', handleRelease, true);
    window.addEventListener('blur', handleRelease);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('mousemove', handleMouseMove, true);
      window.removeEventListener('pointerup', handleRelease, true);
      window.removeEventListener('mouseup', handleRelease, true);
      window.removeEventListener('blur', handleRelease);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [bootstrap.capabilities.pixelClickThrough, emitHitTestFlip, forceStopDrag]);

  const handleHitBitmapUpdate = React.useCallback(
    (bitmap: PluginWindowHitBitmapPayload) => {
      decodedBitmapRef.current = decodeHitBitmap(bitmap);
      void api.setHitBitmap(bitmap).catch(() => {});
    },
    [api],
  );

  // HTML 沙箱模式双向桥接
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
        slot: 'overlay',
      },
    });
    postHostMessageToPluginIframe(win, bootstrap.expectedOrigin, {
      type: 'host:windowContext',
      payload: buildHostWindowContextPayload(bootstrap, tokens),
    });
  }, [bootstrap]);

  React.useEffect(() => {
    if (bootstrap.uiMode !== 'html') return;
    pushWindowContext();
  }, [bootstrap, pushWindowContext]);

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
    if (bootstrap.uiMode !== 'html') return undefined;
    const handler = createPluginWindowIframeMessageHandler({
      getIframeWindow: () => iframeRef.current?.contentWindow,
      expectedOrigin: bootstrap.expectedOrigin,
      bootstrap,
      api,
      onLocalHitBitmap: (bitmap) => {
        decodedBitmapRef.current = decodeHitBitmap(bitmap);
      },
      onLocalInteractiveRegions: (regions) => {
        regionsRef.current = regions;
      },
      onLocalHitTestResult: (opaque) => {
        if (draggingRef.current && !opaque) {
          emitHitTestFlip(true);
          return;
        }
        lastOpaqueRef.current = opaque;
      },
      onLocalDragPhase: (phase) => {
        if (phase === 'begin') {
          draggingRef.current = true;
          emitHitTestFlip(true);
        } else {
          draggingRef.current = false;
        }
      },
    });
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [api, bootstrap]);

  // 声明式 overlay 拖拽手势接管（超过 3px 启动主进程 setPosition 拖拽，单击仍透传至原语动作）
  const handleDeclarativePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (bootstrap.uiMode !== 'declarative' || e.button !== 0) return;
    dragOriginRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略无指针捕获能力的环境
    }
  };

  const handleDeclarativePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (bootstrap.uiMode !== 'declarative') return;
    if ((dragOriginRef.current || draggingRef.current) && (e.buttons & 1) === 0) {
      finishDeclarativeDrag();
      return;
    }
    if (draggingRef.current) {
      const now = Date.now();
      if (now - lastDragHeartbeatMsRef.current >= 80) {
        lastDragHeartbeatMsRef.current = now;
        api.heartbeatDrag?.();
      }
      return;
    }
    if (!dragOriginRef.current) return;
    const dist = Math.hypot(
      e.clientX - dragOriginRef.current.x,
      e.clientY - dragOriginRef.current.y,
    );
    if (dist >= DRAG_START_THRESHOLD_PX) {
      draggingRef.current = true;
      lastDragHeartbeatMsRef.current = Date.now();
      emitHitTestFlip(true);
      api.beginDrag({ pointerId: dragOriginRef.current.pointerId });
    }
  };

  const finishDeclarativeDrag = () => {
    const pid = dragOriginRef.current?.pointerId ?? null;
    dragOriginRef.current = null;
    if (pid !== null && stageRef.current) {
      try {
        stageRef.current.releasePointerCapture(pid);
      } catch {
        // 忽略已释放指针
      }
    }
    if (draggingRef.current) {
      draggingRef.current = false;
      api.endDrag();
    }
  };

  const handleDeclarativeAction = React.useCallback(
    (action: SduiActionContext) => {
      if (draggingRef.current) return;
      let parsed: Record<string, unknown> = {};
      try {
        const raw = JSON.parse(action.payloadJson || '{}');
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        // 忽略非法 JSON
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
      void api
        .invokePluginAction({
          workspaceRoot: bootstrap.workspaceRoot,
          sessionId: bootstrap.sessionId,
          viewId: bootstrap.viewId || 'main',
          actionId: action.actionId,
          payloadJson: action.payloadJson || '{}',
          stateJson: JSON.stringify(sduiState),
        })
        .then((res) => {
          if (res?.updatedDocument) {
            setSduiDoc(res.updatedDocument);
            setSduiState((prev) => ({
              ...prev,
              ...parseStateJson(res.updatedDocument?.stateJson),
            }));
          }
        })
        .catch(() => {});
    },
    [api, bootstrap.sessionId, bootstrap.viewId, bootstrap.workspaceRoot, sduiState],
  );

  const spriteRuntimeValue = React.useMemo(
    () => ({
      dragState,
      pointerVector,
      reducedMotion: bootstrap.reducedMotion,
      assetBaseUrl: bootstrap.expectedOrigin,
      pluginId: bootstrap.pluginId,
      workspaceRoot: bootstrap.workspaceRoot,
      onHitBitmap: handleHitBitmapUpdate,
    }),
    [
      bootstrap.expectedOrigin,
      bootstrap.pluginId,
      bootstrap.reducedMotion,
      bootstrap.workspaceRoot,
      dragState,
      handleHitBitmapUpdate,
      pointerVector,
    ],
  );

  const hostActivity = React.useMemo(() => {
    const rawState = sduiState.activityState ?? bootstrap.initialState?.activityState;
    const activityState: 'waiting' | 'failed' | 'review' | 'running' | 'idle' =
      rawState === 'waiting' ||
      rawState === 'failed' ||
      rawState === 'review' ||
      rawState === 'running' ||
      rawState === 'idle'
        ? rawState
        : 'idle';
    const pendingApprovalCount = Number(sduiState.pendingApprovalCount ?? bootstrap.initialState?.pendingApprovalCount ?? 0) || 0;
    const runningSessionCount = Number(sduiState.runningSessionCount ?? bootstrap.initialState?.runningSessionCount ?? 0) || 0;
    return {
      activityState,
      pendingApprovalCount,
      runningSessionCount,
      reducedMotion: bootstrap.reducedMotion,
    };
  }, [bootstrap.initialState, bootstrap.reducedMotion, sduiState.activityState, sduiState.pendingApprovalCount, sduiState.runningSessionCount]);

  const isCapsuleFallback = !bootstrap.capabilities.pixelClickThrough;

  return (
    <div
      ref={stageRef}
      data-slot="plugin-overlay-window-shell"
      data-plugin-id={bootstrap.pluginId}
      data-window-key={bootstrap.windowKey}
      data-click-through={bootstrap.capabilities.pixelClickThrough ? 'pixel' : 'capsule'}
      onContextMenu={(e) => {
        e.preventDefault();
        void api.showContextMenu({ x: Math.round(e.clientX), y: Math.round(e.clientY) }).catch(() => {});
      }}
      onPointerDown={handleDeclarativePointerDown}
      onPointerMove={handleDeclarativePointerMove}
      onPointerUp={finishDeclarativeDrag}
      onPointerCancel={finishDeclarativeDrag}
      onLostPointerCapture={finishDeclarativeDrag}
      className={cn(
        'relative flex h-screen w-screen items-center justify-center overflow-hidden select-none',
        isCapsuleFallback
          ? 'popover-glass rounded-xl border border-border/75 p-1.5'
          : 'bg-transparent',
      )}
    >
      {bootstrap.uiMode === 'html' ? (
        <iframe
          ref={iframeRef}
          title={bootstrap.title || bootstrap.pluginDisplayName}
          data-slot="plugin-overlay-iframe"
          src={bootstrap.iframeUrl}
          sandbox="allow-scripts allow-same-origin"
          onLoad={pushWindowContext}
          style={{ colorScheme: 'normal', backgroundColor: 'transparent' }}
          className="h-full w-full border-0 bg-transparent"
        />
      ) : (
        <SpriteSheetRuntimeContext.Provider value={spriteRuntimeValue}>
          {sduiDoc ? (
            <PluginWindowSduiRenderer
              document={sduiDoc}
              state={sduiState}
              hostActivity={hostActivity}
              strings={strings}
              transparent
              onStateChange={(key, val) => setSduiState((prev) => ({ ...prev, [key]: val }))}
              onAction={handleDeclarativeAction}
              className="items-center justify-center"
            />
          ) : null}
        </SpriteSheetRuntimeContext.Provider>
      )}
    </div>
  );
};
OverlayWindowShell.displayName = 'OverlayWindowShell';

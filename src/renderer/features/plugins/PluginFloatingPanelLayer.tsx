/**
 * `[Renderer]` 纯静态 Web SPA 运行时多窗口自由浮动面板与贴边挂件层（`design/0091 §工作方式.5.1`）。
 *
 * @remarks
 * 仅在无法创建操作系统独立窗口的纯 Web 运行时（`!getPlatformCapabilities().canFloatWindow`）激活：
 * - `panel` 形态渲染工作台顶层可自由拖拽标题栏、八向拉伸缩放与点击前置的多窗口卡片，
 *   支持一键收拢回右侧栏（`dockPluginWindow`）；
 * - `overlay` 形态渲染工作台边缘可拖拽贴边吸附微挂件（不占用 `Right Side` 宽度），
 *   复用同一套 `SduiRenderer`（含只读 `$host.activityState`）与 Connect-Web `readPluginAssetChunk` 分片加载；
 * - 严格遵守 `spec/0008` 六级 `--z-*`（容器锁定 `z-[var(--z-sheet-float)]`，同层前后序由 `zOrder` 稳定排序决定，
 *   零硬编码 `z-[>=10]` 或十六进制色值）。
 */

import * as React from 'react';
import { PanelRight, Puzzle, X } from 'lucide-react';
import type { PluginWindowDragStatePayload } from '@shared/types/index';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  usePluginStore,
  type WebFloatingPluginWindowState,
} from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { PluginIframeHost } from './PluginIframeHost';
import { PluginPaneContent } from './PluginPaneContent';
import { SpriteSheetRuntimeContext } from './sdui/primitives/SduiSpriteSheetNode';

// ==============================
// 导出纯几何边界钳位与贴边吸附算法
// ==============================

/** 八向缩放控制方向枚举。 */
export type FloatingResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** 浮动窗口矩形描述。 */
export interface FloatingRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const MIN_PANEL_W = 280;
const MIN_PANEL_H = 240;
const MIN_OVERLAY_EDGE = 48;
const MAX_OVERLAY_EDGE = 420;
const VIEWPORT_PADDING_PX = 12;
const TOP_SAFE_MARGIN_PX = 48;
const EDGE_SNAP_THRESHOLD_PX = 36;

/**
 * 将自由浮动面板矩形钳位至当前浏览器视口安全边界（宽/高不低于最小下限且不超 85% 视口，标题栏永不拖出可视区）。
 */
export function clampFloatingPanelRect(
  rect: FloatingRect,
  viewport: { readonly width: number; readonly height: number },
  preset: 'panel' | 'overlay' = 'panel',
): FloatingRect {
  const vw = Math.max(320, Math.round(viewport.width));
  const vh = Math.max(280, Math.round(viewport.height));

  if (preset === 'overlay') {
    const width = Math.max(MIN_OVERLAY_EDGE, Math.min(MAX_OVERLAY_EDGE, Math.round(rect.width)));
    const height = Math.max(MIN_OVERLAY_EDGE, Math.min(MAX_OVERLAY_EDGE, Math.round(rect.height)));
    const x = Math.max(VIEWPORT_PADDING_PX, Math.min(vw - width - VIEWPORT_PADDING_PX, Math.round(rect.x)));
    const y = Math.max(TOP_SAFE_MARGIN_PX, Math.min(vh - height - VIEWPORT_PADDING_PX, Math.round(rect.y)));
    return { x, y, width, height };
  }

  const maxW = Math.max(MIN_PANEL_W, Math.round(vw * 0.85));
  const maxH = Math.max(MIN_PANEL_H, Math.round(vh * 0.85));
  const width = Math.max(MIN_PANEL_W, Math.min(maxW, Math.round(rect.width)));
  const height = Math.max(MIN_PANEL_H, Math.min(maxH, Math.round(rect.height)));
  const maxX = Math.max(VIEWPORT_PADDING_PX, vw - Math.min(width, 96));
  const minX = Math.min(VIEWPORT_PADDING_PX, -width + 96);
  const x = Math.max(minX, Math.min(maxX, Math.round(rect.x)));
  const y = Math.max(
    VIEWPORT_PADDING_PX,
    Math.min(Math.max(VIEWPORT_PADDING_PX, vh - 48), Math.round(rect.y)),
  );
  return { x, y, width, height };
}

/**
 * 按八向缩放增量计算新的面板矩形，并确保对侧边锚定稳定且严格满足最小/最大尺寸约束。
 */
export function applyFloatingPanelResize(
  origin: FloatingRect,
  dir: FloatingResizeDirection,
  dx: number,
  dy: number,
  viewport: { readonly width: number; readonly height: number },
): FloatingRect {
  const vw = Math.max(320, Math.round(viewport.width));
  const vh = Math.max(280, Math.round(viewport.height));
  const maxW = Math.max(MIN_PANEL_W, Math.round(vw * 0.85));
  const maxH = Math.max(MIN_PANEL_H, Math.round(vh * 0.85));

  let left = origin.x;
  let top = origin.y;
  let right = origin.x + origin.width;
  let bottom = origin.y + origin.height;

  if (dir.includes('e')) {
    right = left + Math.max(MIN_PANEL_W, Math.min(maxW, origin.width + dx));
  }
  if (dir.includes('s')) {
    bottom = top + Math.max(MIN_PANEL_H, Math.min(maxH, origin.height + dy));
  }
  if (dir.includes('w')) {
    const nextW = Math.max(MIN_PANEL_W, Math.min(maxW, origin.width - dx));
    left = right - nextW;
  }
  if (dir.includes('n')) {
    const nextH = Math.max(MIN_PANEL_H, Math.min(maxH, origin.height - dy));
    top = bottom - nextH;
  }

  return clampFloatingPanelRect(
    { x: left, y: top, width: right - left, height: bottom - top },
    viewport,
    'panel',
  );
}

/** 计算 `overlay` 拖拽松手后的左右贴边吸附坐标。 */
export function computeEdgeSnappedOverlayPosition(
  rect: FloatingRect,
  viewport: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number; readonly dockedEdge: 'left' | 'right' | null } {
  const clamped = clampFloatingPanelRect(rect, viewport, 'overlay');
  const distLeft = clamped.x - VIEWPORT_PADDING_PX;
  const distRight = viewport.width - VIEWPORT_PADDING_PX - (clamped.x + clamped.width);
  if (distLeft <= EDGE_SNAP_THRESHOLD_PX) {
    return { x: VIEWPORT_PADDING_PX, y: clamped.y, dockedEdge: 'left' };
  }
  if (distRight <= EDGE_SNAP_THRESHOLD_PX) {
    return {
      x: Math.max(VIEWPORT_PADDING_PX, viewport.width - clamped.width - VIEWPORT_PADDING_PX),
      y: clamped.y,
      dockedEdge: 'right',
    };
  }
  return { x: clamped.x, y: clamped.y, dockedEdge: null };
}

// ==============================
// 导出纯 Web 浮动多窗层组件
// ==============================

/** {@link PluginFloatingPanelLayer} 组件属性。 */
export interface PluginFloatingPanelLayerProps {
  /** 测试或预览专用：强制启用纯 Web 浮动层而不受运行时检测门控。 @defaultValue false */
  readonly forceEnable?: boolean;
}

const RESIZE_HANDLES: ReadonlyArray<{
  readonly dir: FloatingResizeDirection;
  readonly className: string;
}> = [
  { dir: 'n', className: 'top-0 right-2 left-2 h-1.5 cursor-ns-resize' },
  { dir: 's', className: 'right-2 bottom-0 left-2 h-1.5 cursor-ns-resize' },
  { dir: 'e', className: 'top-2 right-0 bottom-2 w-1.5 cursor-ew-resize' },
  { dir: 'w', className: 'top-2 bottom-2 left-0 w-1.5 cursor-ew-resize' },
  { dir: 'ne', className: 'top-0 right-0 size-2.5 cursor-nesw-resize' },
  { dir: 'nw', className: 'top-0 left-0 size-2.5 cursor-nwse-resize' },
  { dir: 'se', className: 'right-0 bottom-0 size-2.5 cursor-nwse-resize' },
  { dir: 'sw', className: 'bottom-0 left-0 size-2.5 cursor-nesw-resize' },
];

function readViewportSize(): { readonly width: number; readonly height: number } {
  if (typeof window === 'undefined') return { width: 1440, height: 900 };
  return {
    width: window.innerWidth > 0 ? window.innerWidth : 1440,
    height: window.innerHeight > 0 ? window.innerHeight : 900,
  };
}

/**
 * `[Renderer]` 挂载于 `WorkbenchShell` 内的纯 Web SPA 多窗口自由浮动与悬浮挂件承载层。
 */
export const PluginFloatingPanelLayer: React.FC<PluginFloatingPanelLayerProps> = ({
  forceEnable = false,
}) => {
  const { t } = useAppTranslation('market');
  const webFloatingWindows = usePluginStore((s) => s.webFloatingWindows);
  const pluginOverlaysHidden = usePluginStore((s) => s.pluginOverlaysHidden);
  const bringToFront = usePluginStore((s) => s.bringWebFloatingWindowToFront);
  const updateRect = usePluginStore((s) => s.updateWebFloatingWindowRect);
  const closePluginWindow = usePluginStore((s) => s.closePluginWindow);
  const dockPluginWindow = usePluginStore((s) => s.dockPluginWindow);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const connectedDeviceCount = useConnectionStore((s) => s.devices.length);
  const reducedMotion = useUiStore((s) => s.resolvedMotionMode !== 'full');

  const isWebLayerEnabled = forceEnable || !getPlatformCapabilities().canFloatWindow;
  const [activeDragByKey, setActiveDragByKey] = React.useState<
    Record<string, PluginWindowDragStatePayload>
  >({});

  // 稳定按 alwaysOnTop 与 zOrder 升序排列，靠后 DOM 节点自然浮于前层，零硬编码 zIndex
  const visibleWindows = React.useMemo(() => {
    return webFloatingWindows
      .filter((win) => win.visible && !(win.preset === 'overlay' && pluginOverlaysHidden))
      .sort((a, b) => {
        if (a.alwaysOnTop !== b.alwaysOnTop) return a.alwaysOnTop ? 1 : -1;
        return a.zOrder - b.zOrder;
      });
  }, [pluginOverlaysHidden, webFloatingWindows]);

  if (!isWebLayerEnabled || visibleWindows.length === 0) {
    return null;
  }

  const startDrag = (
    win: WebFloatingPluginWindowState,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    bringToFront(win.runtimeKey);
    const startX = event.clientX;
    const startY = event.clientY;
    const origin: FloatingRect = {
      x: win.x,
      y: win.y,
      width: win.width,
      height: win.height,
    };
    let lastX = startX;
    let lastY = startY;
    let lastTs = Date.now();
    let latestRect = origin;

    setActiveDragByKey((prev) => ({
      ...prev,
      [win.runtimeKey]: {
        phase: 'start',
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0,
        dockedEdge: win.dockedEdge,
      },
    }));

    const handleMove = (moveEvent: PointerEvent) => {
      const now = Date.now();
      const dt = Math.max(1, now - lastTs);
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const vx = ((moveEvent.clientX - lastX) / dt) * 1000;
      const vy = ((moveEvent.clientY - lastY) / dt) * 1000;
      lastX = moveEvent.clientX;
      lastY = moveEvent.clientY;
      lastTs = now;

      const clamped = clampFloatingPanelRect(
        { x: origin.x + dx, y: origin.y + dy, width: origin.width, height: origin.height },
        readViewportSize(),
        win.preset,
      );
      latestRect = clamped;
      updateRect(win.runtimeKey, { x: clamped.x, y: clamped.y });
      setActiveDragByKey((prev) => ({
        ...prev,
        [win.runtimeKey]: {
          phase: 'move',
          dx,
          dy,
          vx,
          vy,
          dockedEdge: null,
        },
      }));
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);

      let dockedEdge = win.dockedEdge;
      if (win.preset === 'overlay') {
        const snapped = computeEdgeSnappedOverlayPosition(latestRect, readViewportSize());
        dockedEdge = snapped.dockedEdge;
        updateRect(win.runtimeKey, {
          x: snapped.x,
          y: snapped.y,
          dockedEdge: snapped.dockedEdge,
        });
      }
      setActiveDragByKey((prev) => {
        const next = { ...prev };
        delete next[win.runtimeKey];
        return next;
      });
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const startResize = (
    win: WebFloatingPluginWindowState,
    dir: FloatingResizeDirection,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0 || !win.resizable) return;
    event.preventDefault();
    event.stopPropagation();
    bringToFront(win.runtimeKey);
    const startX = event.clientX;
    const startY = event.clientY;
    const origin: FloatingRect = {
      x: win.x,
      y: win.y,
      width: win.width,
      height: win.height,
    };

    const handleMove = (moveEvent: PointerEvent) => {
      const nextRect = applyFloatingPanelResize(
        origin,
        dir,
        moveEvent.clientX - startX,
        moveEvent.clientY - startY,
        readViewportSize(),
      );
      updateRect(win.runtimeKey, nextRect);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  return (
    <div
      data-slot="plugin-floating-panel-layer"
      aria-label={t('plugins.windows.floatingLayerAria')}
      className="pointer-events-none fixed inset-0 z-[var(--z-sheet-float)] overflow-hidden"
    >
      {visibleWindows.map((win) => {
        const dev = win.nodeId ? devicesById[win.nodeId] : undefined;
        const deviceTone = dev ? resolveDeviceColorTone(dev.colorToken) : null;
        const showDeviceBadge = connectedDeviceCount > 1 && Boolean(dev?.alias);
        const readAssetChunk = (req: Parameters<NonNullable<ReturnType<typeof getVerdorClient>['readPluginAssetChunk']>>[0]) => {
          const base = getVerdorClient();
          const scoped =
            win.nodeId && typeof base.forNode === 'function' ? base.forNode(win.nodeId) : base;
          if (typeof scoped.readPluginAssetChunk !== 'function') {
            return Promise.reject(new Error('UNSUPPORTED'));
          }
          return scoped.readPluginAssetChunk(req);
        };

        const spriteRuntime = {
          dragState: activeDragByKey[win.runtimeKey] ?? null,
          reducedMotion,
          pluginId: win.pluginId,
          workspaceRoot: win.workspaceRoot,
          readAssetChunk,
        };

        if (win.preset === 'overlay') {
          return (
            <section
              key={win.runtimeKey}
              data-slot="web-floating-overlay"
              data-plugin-id={win.pluginId}
              data-window-key={win.windowKey}
              data-docked-edge={win.dockedEdge ?? ''}
              aria-label={win.title || t('plugins.windows.floatingOverlayAria')}
              onPointerDown={(e) => startDrag(win, e)}
              style={{
                left: `${win.x}px`,
                top: `${win.y}px`,
                width: `${win.width}px`,
                height: `${win.height}px`,
              }}
              className="popover-glass pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border border-border/80 select-none cursor-grab active:cursor-grabbing"
            >
              <button
                type="button"
                data-slot="web-floating-overlay-close"
                aria-label={t('plugins.windows.closeStandaloneWindow')}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  void closePluginWindow({
                    nodeId: win.nodeId,
                    pluginId: win.pluginId,
                    windowKey: win.windowKey,
                  });
                }}
                className="absolute top-1 right-1 z-[1] flex size-5 items-center justify-center rounded-full bg-popover/90 text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive"
              >
                <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
              </button>
              <SpriteSheetRuntimeContext.Provider value={spriteRuntime}>
                <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-1.5">
                  {win.uiMode === 'html' ? (
                    <PluginIframeHost
                      pluginId={win.pluginId}
                      nodeId={win.nodeId}
                      daemonId={win.daemonId}
                      entry={win.entry}
                      workspaceRoot={win.workspaceRoot}
                      sessionId={win.sessionId}
                      slot="compact"
                      className="h-full w-full border-0 bg-transparent"
                    />
                  ) : (
                    <PluginPaneContent
                      pluginId={win.pluginId}
                      slot="compact"
                      viewId={win.viewId}
                      paneIdx={0}
                      edgeChrome
                    />
                  )}
                </div>
              </SpriteSheetRuntimeContext.Provider>
            </section>
          );
        }

        return (
          <section
            key={win.runtimeKey}
            data-slot="web-floating-panel"
            data-plugin-id={win.pluginId}
            data-window-key={win.windowKey}
            data-z-order={win.zOrder}
            aria-label={win.title || win.pluginDisplayName}
            onPointerDown={() => bringToFront(win.runtimeKey)}
            style={{
              left: `${win.x}px`,
              top: `${win.y}px`,
              width: `${win.width}px`,
              height: `${win.height}px`,
              boxShadow: 'var(--shadow-float-panel)',
            }}
            className="pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground select-none"
          >
            {/* 自由浮动面板顶栏（拖拽移动 + 收拢回右侧栏 + 关闭） */}
            <header
              data-slot="web-floating-panel-titlebar"
              onPointerDown={(e) => startDrag(win, e)}
              className="flex h-9 shrink-0 cursor-grab items-center justify-between gap-2 border-b border-border/80 bg-sidebar px-2.5 text-[12px] active:cursor-grabbing"
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border/80 bg-card/85 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                  <Puzzle className="size-3 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                  <span className="max-w-[120px] truncate">{win.pluginDisplayName}</span>
                </span>
                {win.title && win.title !== win.pluginDisplayName ? (
                  <span className="min-w-0 truncate text-[11.5px] text-muted-foreground">
                    {win.title}
                  </span>
                ) : null}
                {showDeviceBadge && deviceTone ? (
                  <span className="inline-flex max-w-[110px] shrink-0 items-center gap-1 rounded-sm bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: deviceTone.dotColor }}
                    />
                    <span className="truncate">{dev?.alias}</span>
                  </span>
                ) : null}
              </div>

              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="flex shrink-0 items-center gap-0.5"
              >
                {win.allowDockToRightSide ? (
                  <button
                    type="button"
                    data-slot="web-floating-panel-dock-btn"
                    aria-label={t('plugins.windows.dockToRightSide')}
                    title={t('plugins.windows.dockToRightSide')}
                    onClick={() =>
                      void dockPluginWindow({
                        nodeId: win.nodeId,
                        pluginId: win.pluginId,
                        windowKey: win.windowKey,
                      })
                    }
                    className="flex size-6.5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <PanelRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  data-slot="web-floating-panel-close-btn"
                  aria-label={t('plugins.windows.closeStandaloneWindow')}
                  title={t('plugins.windows.closeStandaloneWindow')}
                  onClick={() =>
                    void closePluginWindow({
                      nodeId: win.nodeId,
                      pluginId: win.pluginId,
                      windowKey: win.windowKey,
                    })
                  }
                  className="flex size-6.5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive"
                >
                  <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </header>

            <SpriteSheetRuntimeContext.Provider value={spriteRuntime}>
              <div className="min-h-0 flex-1 overflow-y-auto bg-background p-3">
                {win.uiMode === 'html' ? (
                  <PluginIframeHost
                    pluginId={win.pluginId}
                    nodeId={win.nodeId}
                    daemonId={win.daemonId}
                    entry={win.entry}
                    workspaceRoot={win.workspaceRoot}
                    sessionId={win.sessionId}
                    slot="sheet"
                    className="h-full min-h-[200px] w-full rounded-md border border-border bg-background"
                  />
                ) : (
                  <PluginPaneContent
                    pluginId={win.pluginId}
                    slot="compact"
                    viewId={win.viewId}
                    paneIdx={0}
                  />
                )}
              </div>
            </SpriteSheetRuntimeContext.Provider>

            {/* 八向自由缩放抓手 */}
            {win.resizable
              ? RESIZE_HANDLES.map((handle) => (
                  <div
                    key={handle.dir}
                    data-slot="web-floating-panel-resize-handle"
                    data-resize-dir={handle.dir}
                    aria-label={t('plugins.windows.floatingResizeAria')}
                    onPointerDown={(e) => startResize(win, handle.dir, e)}
                    className={cn('absolute z-[1]', handle.className)}
                  />
                ))
              : null}
          </section>
        );
      })}
    </div>
  );
};
PluginFloatingPanelLayer.displayName = 'PluginFloatingPanelLayer';

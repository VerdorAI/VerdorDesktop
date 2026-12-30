/**
 * `[Renderer]` 纯静态 `VerdorWeb` 同源浮动任务管理器面板（`design/0101` · P2-1 零冗余新标签页路由）。
 *
 * @remarks
 * 仅在 `!getPlatformCapabilities().canFloatWindow`（纯静态 Web 运行时）响应
 * {@link VERDOR_WEB_OPEN_TASK_MANAGER_EVENT} 唤出：
 * - 100% 复用 `PluginFloatingPanelLayer.tsx` 的纯几何钳位（{@link clampFloatingPanelRect}）与
 *   八向缩放（{@link applyFloatingPanelResize}）算法，层级锁定 `z-[var(--z-sheet-float)]`；
 * - 通过 {@link TaskManagerDataSource} 注入 `getVerdorClient().forNode(nodeId)` Connect-Web 只读流，
 *   自动隐藏桌面端 Electron 进程组，并在点击「主窗口查看」时通过 TanStack Router 原地跳转对话；
 * - 注意：本组件仅供主工作台 `WorkbenchShell` 挂载，**严禁**被 `plugin-window-host` 导入。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import type {
  CombinedRuntimeSnapshotDto,
  ObservableDeviceSummaryDto,
  TaskManagerDataSource,
  TaskManagerStreamStatusDto,
} from '@shared/types/task-manager';
import {
  applyFloatingPanelResize,
  clampFloatingPanelRect,
  type FloatingRect,
  type FloatingResizeDirection,
} from '@/features/plugins/PluginFloatingPanelLayer';
import {
  getPlatformCapabilities,
  getVerdorClient,
  VERDOR_WEB_OPEN_TASK_MANAGER_EVENT,
  type WebOpenTaskManagerEventDetail,
} from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { TaskManagerView } from './TaskManagerView';

// ==============================
// 导出纯 Web 浮动任务管理器组件
// ==============================

const WEB_RESIZE_HANDLES: ReadonlyArray<{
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
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return {
    width: window.innerWidth > 0 ? window.innerWidth : 1280,
    height: window.innerHeight > 0 ? window.innerHeight : 800,
  };
}

function isUnimplementedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /unimplemented|not implemented|code\s*=\s*12|404/i.test(msg);
}

/**
 * `[Renderer]` 挂载于 `WorkbenchShell` 内的纯 Web 同源自由浮动任务管理器承载层。
 */
export const WebTaskManagerFloatingPanel: React.FC<{ readonly forceEnable?: boolean }> = ({
  forceEnable = false,
}) => {
  const navigate = useNavigate();
  const enabled = forceEnable || !getPlatformCapabilities().canFloatWindow;
  const [open, setOpen] = React.useState(false);
  const [initialNodeId, setInitialNodeId] = React.useState<string>('');
  const [rect, setRect] = React.useState<FloatingRect>(() => {
    const vp = readViewportSize();
    const w = Math.min(980, Math.round(vp.width * 0.8));
    const h = Math.min(660, Math.round(vp.height * 0.8));
    return clampFloatingPanelRect(
      { x: Math.round((vp.width - w) / 2), y: Math.round((vp.height - h) / 2), width: w, height: h },
      vp,
      'panel',
    );
  });

  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;
    const onOpen = (rawEvent: Event) => {
      const detail = (rawEvent as CustomEvent<WebOpenTaskManagerEventDetail>).detail;
      const conn = useConnectionStore.getState();
      const target =
        detail?.nodeId?.trim() ||
        conn.getPreferredTargetNodeId() ||
        conn.focusedNodeId ||
        conn.activeNodeId ||
        '';
      if (target) setInitialNodeId(target);
      setOpen(true);
    };
    window.addEventListener(VERDOR_WEB_OPEN_TASK_MANAGER_EVENT, onOpen);
    return () => window.removeEventListener(VERDOR_WEB_OPEN_TASK_MANAGER_EVENT, onOpen);
  }, [enabled]);

  // 视口缩放时实时钳位避免标题栏跑出可视区
  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;
    const onResize = () => {
      setRect((prev) => clampFloatingPanelRect(prev, readViewportSize(), 'panel'));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  const dataSource = React.useMemo<TaskManagerDataSource>(
    () => ({
      runtime: 'web-floating',
      listObservableDevices: async (): Promise<readonly ObservableDeviceSummaryDto[]> => {
        const conn = useConnectionStore.getState();
        if (conn.devices.length > 0) {
          return conn.devices.map((d) => ({
            nodeId: d.deviceId,
            daemonId: d.daemonId || d.deviceId,
            alias: d.alias || d.hostname || d.deviceId,
            colorToken: d.colorToken,
            isLocal: false,
            status: d.reconnecting ? 'reconnecting' : d.status,
            transportKind:
              d.activeLinkKind === 'hub_zk_relay' ? 'hub_zk_relay' : 'connect_https',
            hostname: d.hostname,
          }));
        }
        const activeId = conn.activeNodeId || conn.connection.handshake?.daemonId || 'default';
        return [
          {
            nodeId: activeId,
            daemonId: conn.connection.handshake?.daemonId || activeId,
            alias: conn.connection.handshake?.hostname || activeId,
            isLocal: false,
            status: conn.connection.status,
            hostname: conn.connection.handshake?.hostname,
          },
        ];
      },
      getSnapshot: async (nodeId: string): Promise<CombinedRuntimeSnapshotDto> => {
        const base = getVerdorClient();
        const scoped = nodeId && typeof base.forNode === 'function' ? base.forNode(nodeId) : base;
        if (typeof scoped.getRuntimeMonitorSnapshot !== 'function') {
          return {
            nodeId,
            isLocalNode: false,
            sampledUnixMs: Date.now(),
            daemon: null,
            desktopProcesses: [],
            desktopTotalCpuPercent: 0,
            desktopTotalRssBytes: 0,
            combinedCpuPercent: 0,
            combinedRssBytes: 0,
            daemonUnimplemented: true,
          };
        }
        try {
          const snap = await scoped.getRuntimeMonitorSnapshot({ includeChildProcesses: true });
          return {
            nodeId,
            isLocalNode: false,
            sampledUnixMs: snap.sampledUnixMs || Date.now(),
            daemon: snap,
            desktopProcesses: [],
            desktopTotalCpuPercent: 0,
            desktopTotalRssBytes: 0,
            combinedCpuPercent: snap.host.cpuSampleReady ? snap.host.verdorTotalCpuPercent : 0,
            combinedRssBytes: snap.host.verdorTotalRssBytes,
            combinedCpuReady: snap.host.cpuSampleReady,
            samplePartial: snap.host.samplePartial,
          };
        } catch (err) {
          return {
            nodeId,
            isLocalNode: false,
            sampledUnixMs: Date.now(),
            daemon: null,
            desktopProcesses: [],
            desktopTotalCpuPercent: 0,
            desktopTotalRssBytes: 0,
            combinedCpuPercent: 0,
            combinedRssBytes: 0,
            daemonUnimplemented: isUnimplementedError(err),
            daemonErrorMessage: err instanceof Error ? err.message : String(err),
          };
        }
      },
      subscribe: (
        nodeId: string,
        intervalMs: number,
        onSnapshot: (snapshot: CombinedRuntimeSnapshotDto) => void,
        onStatus: (status: TaskManagerStreamStatusDto) => void,
      ) => {
        const base = getVerdorClient();
        const scoped = nodeId && typeof base.forNode === 'function' ? base.forNode(nodeId) : base;
        if (typeof scoped.watchRuntimeMonitor !== 'function') {
          onStatus({ state: 'unimplemented', nodeId });
          return () => {};
        }
        onStatus({ state: 'connecting', nodeId });
        return scoped.watchRuntimeMonitor(
          { intervalMs, includeChildProcesses: true },
          (snap) => {
            onSnapshot({
              nodeId,
              isLocalNode: false,
              sampledUnixMs: snap.sampledUnixMs || Date.now(),
              daemon: snap,
              desktopProcesses: [],
              desktopTotalCpuPercent: 0,
              desktopTotalRssBytes: 0,
              combinedCpuPercent: snap.host.cpuSampleReady ? snap.host.verdorTotalCpuPercent : 0,
              combinedRssBytes: snap.host.verdorTotalRssBytes,
              combinedCpuReady: snap.host.cpuSampleReady,
              samplePartial: snap.host.samplePartial,
            });
          },
          (err) => {
            if (isUnimplementedError(err)) {
              onStatus({ state: 'unimplemented', nodeId });
            } else {
              onStatus({
                state: 'disconnected',
                nodeId,
                message: err instanceof Error ? err.message : String(err ?? ''),
              });
            }
          },
        );
      },
      focusSession: async (nodeId: string, sessionId: string) => {
        const ui = useUiStore.getState();
        ui.closeSettingsModal();
        ui.setDiagnosticsModalOpen(false);
        ui.setCommandPaletteOpen(false);
        ui.closeEditSessionModal();
        void navigate({
          to: '/nodes/$nodeId/sessions/$sessionId',
          params: { nodeId, sessionId },
        } as never);
        void useSessionStore
          .getState()
          .selectSession(sessionId, nodeId)
          .catch(() => {});
        return true;
      },
    }),
    [navigate],
  );

  const handleHeaderPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const origin = rect;

      const onMove = (moveEvent: PointerEvent) => {
        setRect(
          clampFloatingPanelRect(
            {
              x: origin.x + (moveEvent.clientX - startX),
              y: origin.y + (moveEvent.clientY - startY),
              width: origin.width,
              height: origin.height,
            },
            readViewportSize(),
            'panel',
          ),
        );
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [rect],
  );

  const startResize = React.useCallback(
    (dir: FloatingResizeDirection, event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startY = event.clientY;
      const origin = rect;

      const onMove = (moveEvent: PointerEvent) => {
        setRect(
          applyFloatingPanelResize(
            origin,
            dir,
            moveEvent.clientX - startX,
            moveEvent.clientY - startY,
            readViewportSize(),
          ),
        );
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [rect],
  );

  // 纯 Web 浮动面板支持二阶 Escape 收起：若内部设备菜单/检视抽屉或更上层弹窗仍开启，则先由其消费（Carbon P1-2）
  React.useEffect(() => {
    if (!enabled || !open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      if (
        typeof document !== 'undefined' &&
        document.querySelector(
          '[role="dialog"], [data-slot="task-manager-device-popover"], [data-slot="task-manager-inspector-drawer"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown, false);
    return () => window.removeEventListener('keydown', handleKeyDown, false);
  }, [enabled, open]);

  if (!enabled || !open) {
    return null;
  }

  return (
    <div
      data-slot="web-task-manager-floating-layer"
      className="pointer-events-none fixed inset-0 z-[var(--z-sheet-float)] overflow-hidden"
    >
      <section
        data-slot="web-task-manager-floating-panel"
        style={{
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        }}
        className="popover-glass pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border border-border/85"
      >
        <TaskManagerView
          dataSource={dataSource}
          initialNodeId={initialNodeId}
          windowChrome={{
            onHeaderPointerDown: handleHeaderPointerDown,
            onClose: () => setOpen(false),
            onTargetNodeChanged: (nodeId) => setInitialNodeId(nodeId),
          }}
        />
        {WEB_RESIZE_HANDLES.map((h) => (
          <div
            key={h.dir}
            aria-hidden="true"
            onPointerDown={(e) => startResize(h.dir, e)}
            className={`absolute ${h.className}`}
          />
        ))}
      </section>
    </div>
  );
};
WebTaskManagerFloatingPanel.displayName = 'WebTaskManagerFloatingPanel';

/**
 * `[Renderer]` Verdor 内部原生任务管理器主视图（`design/0101` · 幽篁书斋双层观象台）。
 *
 * @remarks
 * - **物理强只读**：全界面零终止进程、关闭协程、强停智能体或禁停任务管理器操作；
 * - **轻壳零膨胀**：严禁静态导入 `@/stores/*` 或重型编辑器模块，所有设备与实时流经注入
 *   {@link TaskManagerDataSource} 驱动，同时服务 Electron 独立窗口与纯 Web 浮动面板；
 * - **窄窗自适应护栏（Carbon P2-2）**：利用容器查询（`@container`）在宽度 `< 820px` 时自动折叠
 *   「只读监视」文字与「暂停刷新」文案为图标按钮，并限制设备胶囊最大宽度 `160px`，
 *   保证 `36px` 顶栏在 `720px` 最小窗宽下仍留有 `>= 80px` 顺滑拖拽空白。
 */

import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { AnimatePresence } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  Pause,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Shield,
  WifiOff,
  X,
} from 'lucide-react';
import {
  TASK_MANAGER_INTERVAL_OPTIONS,
  type TaskManagerDataSource,
} from '@shared/types/task-manager';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  getInspectedEntityHistoryKey,
  type InspectedEntityTarget,
} from './formatters';
import { GoroutineRuntimePanel } from './GoroutineRuntimePanel';
import { HarnessSessionTree } from './HarnessSessionTree';
import { HeroResourceLedger } from './HeroResourceLedger';
import { ProcessTreeTable } from './ProcessTreeTable';
import { ReadOnlyInspectorDrawer } from './ReadOnlyInspectorDrawer';
import { useTaskManagerStream } from './useTaskManagerStream';

// ==============================
// 导出属性契约与主视图组件
// ==============================

/** 任务管理器主体三视图分段键。 */
export type TaskManagerTabId = 'harnesses' | 'goroutines' | 'processes';

/** 同源 `36px` 顶栏窗口壳控制回调（由 `PanelWindowShell` 或纯 Web 浮动面板注入）。 */
export interface TaskManagerWindowChromeProps {
  /** 是否处于 Electron 独立原生窗口置顶态。 */
  readonly alwaysOnTop?: boolean;
  /** 切换独立窗口置顶态（纯 Web 浮动窗缺省）。 */
  readonly onTogglePin?: () => void;
  /** 关闭当前任务管理器观测窗口/浮动面板（仅关闭观测视图自身，不影响后台服务）。 */
  readonly onClose?: () => void;
  /** 纯 Web 浮动面板拖拽标题栏回调。 */
  readonly onHeaderPointerDown?: (event: React.PointerEvent<HTMLElement>) => void;
  /** Electron 独立窗口右键弹出 3 项原生安全菜单回调。 */
  readonly onHeaderContextMenu?: (event: React.MouseEvent<HTMLElement>) => void;
  /** Electron 独立窗口设备切换时同步主进程 `targetNodeId` 回调。 */
  readonly onTargetNodeChanged?: (nodeId: string) => void;
}

/** {@link TaskManagerView} 组件属性。 */
export interface TaskManagerViewProps {
  /** 注入的双运行时只读数据源。 */
  readonly dataSource: TaskManagerDataSource;
  /** 可选初始观测目标设备节点 ID。 */
  readonly initialNodeId?: string;
  /** 可选同源 `36px` 顶栏窗口控制接口。 */
  readonly windowChrome?: TaskManagerWindowChromeProps;
  /** 附加容器类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` Verdor 内部原生任务管理器完整只读观象台界面。
 */
export const TaskManagerView: React.FC<TaskManagerViewProps> = ({
  dataSource,
  initialNodeId,
  windowChrome,
  className,
}) => {
  const { t } = useAppTranslation('diagnostics');
  const [activeTab, setActiveTab] = React.useState<TaskManagerTabId>('harnesses');
  const [selectedEntity, setSelectedEntity] = React.useState<InspectedEntityTarget | null>(null);
  const [deviceMenuOpen, setDeviceMenuOpen] = React.useState(false);

  const stream = useTaskManagerStream({
    dataSource,
    initialNodeId,
  });

  // 切换设备时自动收起旧实体的检视抽屉并通知宿主窗口同步 targetNodeId
  const handleSwitchDevice = React.useCallback(
    (nodeId: string) => {
      setDeviceMenuOpen(false);
      setSelectedEntity(null);
      stream.setSelectedNodeId(nodeId);
      windowChrome?.onTargetNodeChanged?.(nodeId);
    },
    [stream, windowChrome],
  );

  const handleFocusSession = React.useCallback(
    (sessionId: string) => {
      if (!stream.selectedNodeId || !sessionId) return;
      void dataSource.focusSession(stream.selectedNodeId, sessionId).catch(() => {});
    },
    [dataSource, stream.selectedNodeId],
  );

  const activeDeviceLabel = React.useMemo(() => {
    const dev = stream.selectedDevice;
    if (!dev) return stream.selectedNodeId || t('taskManager.states.unavailable');
    return dev.isLocal
      ? t('taskManager.deviceLocalPrefix', { name: dev.alias })
      : dev.alias;
  }, [stream.selectedDevice, stream.selectedNodeId, t]);

  const activeDeviceTone = resolveDeviceColorTone(stream.selectedDevice?.colorToken);

  const inspectedHistory = React.useMemo(() => {
    if (!selectedEntity) return undefined;
    return stream.entityHistories.get(getInspectedEntityHistoryKey(selectedEntity));
  }, [selectedEntity, stream.entityHistories]);

  const isElectronWindow = dataSource.runtime === 'electron-window';
  const showLoading = !stream.snapshot && stream.streamStatus.state === 'connecting';
  const showOfflineBanner = stream.streamStatus.state === 'disconnected';
  const showUnimplemented =
    stream.streamStatus.state === 'unimplemented' || Boolean(stream.snapshot?.daemonUnimplemented);
  const showErrorBanner =
    stream.streamStatus.state === 'error' && Boolean(stream.streamStatus.message);

  // 旧版守护服务下若仍观测本机且有桌面端进程树，自动允许切换到「全部进程」查看桌面端
  const effectiveTab: TaskManagerTabId =
    showUnimplemented && !stream.snapshot?.daemon ? 'processes' : activeTab;

  return (
    <div
      data-slot="task-manager-root"
      data-runtime={dataSource.runtime}
      className={cn(
        '@container flex h-full w-full flex-col overflow-hidden bg-background text-foreground select-none',
        className,
      )}
    >
      {/* 1. 同源 36px 原生窗口顶栏（零插件 Puzzle 图标；< 820px 自动收折文字保底 >= 80px 拖拽区） */}
      <header
        data-slot="task-manager-titlebar"
        onPointerDown={windowChrome?.onHeaderPointerDown}
        onContextMenu={windowChrome?.onHeaderContextMenu}
        className={cn(
          'flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-sidebar px-2.5 text-[12px]',
          isElectronWindow ? 'verdor-drag-region' : 'cursor-grab active:cursor-grabbing',
        )}
      >
        {/* 左侧：原生身份标 + 只读微标（宽窗） + 设备切换器 */}
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            data-slot="task-manager-identity-badge"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-border/80 bg-card/90 px-2 py-0.5 text-[11.5px] font-medium text-foreground"
          >
            <Activity className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.85} aria-hidden="true" />
            <span>{t('taskManager.title')}</span>
          </span>

          <span
            data-slot="task-manager-readonly-badge"
            className="hidden shrink-0 items-center gap-1 rounded-sm border border-border/70 bg-muted/60 px-1.5 py-0.5 text-[10.5px] text-muted-foreground @[820px]:inline-flex"
          >
            <Shield className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('taskManager.readOnlyBadge')}</span>
          </span>

          {/* 设备切换无头浮层（基于 @base-ui/react/popover，零原生 <select>） */}
          <PopoverPrimitive.Root open={deviceMenuOpen} onOpenChange={setDeviceMenuOpen}>
            <PopoverPrimitive.Trigger
              type="button"
              data-no-drag="true"
              data-slot="task-manager-device-trigger"
              aria-label={t('taskManager.deviceSelectorAria')}
              onPointerDown={(e) => e.stopPropagation()}
              className="inline-flex max-w-[160px] shrink-0 items-center gap-1.5 rounded-md border border-border/75 bg-card/80 px-2 py-0.5 text-[11px] text-foreground tx-fast cursor-pointer hover:border-border hover:bg-card"
            >
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: activeDeviceTone.dotColor }}
              />
              <span className="truncate">{activeDeviceLabel}</span>
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            </PopoverPrimitive.Trigger>
            <PopoverPrimitive.Portal>
              <PopoverPrimitive.Positioner
                side="bottom"
                align="start"
                sideOffset={6}
                className="z-[var(--z-popover)]"
              >
                <PopoverPrimitive.Popup
                  data-slot="task-manager-device-popover"
                  className="popover-glass w-[240px] rounded-xl border p-1.5 text-[12px] text-popover-foreground outline-none"
                >
                  {stream.devices.length === 0 ? (
                    <div className="px-2 py-1.5 text-[11.5px] text-muted-foreground">
                      {t('taskManager.states.unavailable')}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {stream.devices.map((dev) => {
                        const tone = resolveDeviceColorTone(dev.colorToken);
                        const isActive = dev.nodeId === stream.selectedNodeId;
                        const label = dev.isLocal
                          ? t('taskManager.deviceLocalPrefix', { name: dev.alias })
                          : dev.alias;
                        return (
                          <button
                            key={dev.nodeId}
                            type="button"
                            data-slot={`task-manager-device-opt-${dev.nodeId}`}
                            onClick={() => handleSwitchDevice(dev.nodeId)}
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: tone.dotColor }}
                              />
                              <span className="truncate font-medium text-foreground">{label}</span>
                            </span>
                            {isActive ? (
                              <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.85} aria-hidden="true" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </PopoverPrimitive.Popup>
              </PopoverPrimitive.Positioner>
            </PopoverPrimitive.Portal>
          </PopoverPrimitive.Root>
        </div>

        {/* 中段弹性拖拽安全留白区（确保窄窗 >= 80px 可拖拽） */}
        <div className="min-w-[80px] flex-1" aria-hidden="true" />

        {/* 右侧：采样节拍 + 暂停/继续 + 置顶 Pin + 关闭观察窗 */}
        <div
          data-no-drag="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="flex shrink-0 items-center gap-1"
        >
          {/* 1s / 2s / 5s 采样节拍分段 */}
          <div
            role="group"
            aria-label={t('taskManager.intervalAria')}
            className="inline-flex items-center rounded-md p-0.5"
            style={{ backgroundColor: 'var(--monitor-seg-track)' }}
          >
            {TASK_MANAGER_INTERVAL_OPTIONS.map((ms) => {
              const active = stream.intervalMs === ms;
              return (
                <button
                  key={ms}
                  type="button"
                  data-slot={`task-manager-interval-${ms}`}
                  aria-pressed={active}
                  onClick={() => stream.setIntervalMs(ms)}
                  className={cn(
                    'rounded-sm px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums tx-fast cursor-pointer',
                    active
                      ? 'font-medium text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  style={active ? { backgroundColor: 'var(--monitor-seg-active)' } : undefined}
                >
                  {ms / 1000}s
                </button>
              );
            })}
          </div>

          {/* 暂停/继续刷新（< 820px 自动折叠为图标按钮） */}
          <button
            type="button"
            data-slot="task-manager-pause-btn"
            aria-pressed={stream.paused}
            aria-label={
              stream.paused ? t('taskManager.resumeRefresh') : t('taskManager.pauseRefresh')
            }
            title={
              stream.paused ? t('taskManager.resumeRefresh') : t('taskManager.pauseRefresh')
            }
            onClick={stream.togglePaused}
            className={cn(
              'inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11px] tx-fast cursor-pointer',
              stream.paused
                ? 'bg-[color-mix(in_srgb,var(--verdor-amber)_15%,transparent)] text-amber'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {stream.paused ? (
              <Play className="size-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
            ) : (
              <Pause className="size-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
            )}
            <span className="hidden @[820px]:inline">
              {stream.paused ? t('taskManager.resumeRefresh') : t('taskManager.pauseRefresh')}
            </span>
          </button>

          {windowChrome?.onTogglePin ? (
            <button
              type="button"
              data-slot="plugin-panel-pin-btn"
              aria-pressed={Boolean(windowChrome.alwaysOnTop)}
              aria-label={
                windowChrome.alwaysOnTop ? t('taskManager.unpinWindow') : t('taskManager.pinWindow')
              }
              title={
                windowChrome.alwaysOnTop ? t('taskManager.unpinWindow') : t('taskManager.pinWindow')
              }
              onClick={windowChrome.onTogglePin}
              className={cn(
                'flex size-6.5 items-center justify-center rounded-md tx-fast cursor-pointer',
                windowChrome.alwaysOnTop
                  ? 'bg-emphasis/12 text-emphasis'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {windowChrome.alwaysOnTop ? (
                <PinOff className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Pin className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          ) : null}

          {windowChrome?.onClose ? (
            <button
              type="button"
              data-slot="plugin-panel-close-btn"
              aria-label={t('taskManager.closeWindow')}
              title={t('taskManager.closeWindow')}
              onClick={windowChrome.onClose}
              className="flex size-6.5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive"
            >
              <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      {/* 2. 状态边界提示带（断连静帧 / 旧版守护服务 / 采集异常） */}
      {showOfflineBanner ? (
        <div
          role="status"
          data-slot="task-manager-offline-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border/75 bg-[color-mix(in_srgb,var(--verdor-amber)_10%,transparent)] px-5 py-1.5 text-[11.5px] text-foreground"
        >
          <span className="flex items-center gap-1.5">
            <WifiOff className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('taskManager.states.offlineBanner')}</span>
          </span>
          <button
            type="button"
            data-slot="task-manager-reconnect-btn"
            onClick={stream.refreshDevicesAndReconnect}
            className="inline-flex items-center gap-1 rounded-sm border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('taskManager.states.reconnectAction')}</span>
          </button>
        </div>
      ) : showErrorBanner ? (
        <div
          role="status"
          data-slot="task-manager-error-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border/75 bg-destructive/8 px-5 py-1.5 text-[11.5px] text-destructive"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">
              {t('taskManager.states.errorBanner', { message: stream.streamStatus.message ?? '' })}
            </span>
          </span>
          <button
            type="button"
            onClick={stream.refreshDevicesAndReconnect}
            className="shrink-0 rounded-sm border border-destructive/30 px-2 py-0.5 text-[11px] font-medium tx-fast cursor-pointer hover:bg-destructive/12"
          >
            {t('taskManager.states.reconnectAction')}
          </button>
        </div>
      ) : null}

      {/* 3. 主观象台画布 + 右侧按需只读检视抽屉 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {showLoading ? (
            <div
              data-slot="task-manager-loading"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
            >
              <Activity className="size-5 animate-pulse text-emphasis" strokeWidth={1.75} aria-hidden="true" />
              <div className="text-[13px] font-medium text-foreground">
                {t('taskManager.states.loadingTitle')}
              </div>
              <p className="max-w-[340px] text-[12px] text-muted-foreground">
                {t('taskManager.states.loadingDesc')}
              </p>
            </div>
          ) : (
            <>
              {/* 上部无框四维英雄总览 */}
              <HeroResourceLedger snapshot={stream.snapshot} heroHistory={stream.heroHistory} />

              {/* 旧版守护服务升级提示条（本机视角下仍允许浏览下方桌面端进程树） */}
              {showUnimplemented ? (
                <div
                  data-slot="task-manager-unimplemented-banner"
                  className="mx-5 mt-3 rounded-lg border border-border/80 bg-muted/40 px-4 py-3 text-[12px]"
                >
                  <div className="font-medium text-foreground">
                    {t('taskManager.states.unimplementedTitle')}
                  </div>
                  <p className="mt-0.5 text-muted-foreground">
                    {t('taskManager.states.unimplementedDesc')}
                  </p>
                  {stream.snapshot?.isLocalNode && stream.snapshot.desktopProcesses.length > 0 ? (
                    <p className="mt-1 text-[11.5px] text-muted-foreground">
                      {t('taskManager.states.unimplementedLocalHint')}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* 三视图无框分段切换条 */}
              <nav
                role="tablist"
                aria-label={t('taskManager.tabs.ariaLabel')}
                className="flex shrink-0 items-center justify-between gap-2 border-b border-border/75 px-5 pt-2.5"
              >
                <div className="flex items-center gap-5">
                  {(['harnesses', 'goroutines', 'processes'] as const).map((tabId) => {
                    const disabled = showUnimplemented && !stream.snapshot?.daemon && tabId !== 'processes';
                    const active = effectiveTab === tabId;
                    return (
                      <button
                        key={tabId}
                        type="button"
                        role="tab"
                        disabled={disabled}
                        aria-selected={active}
                        data-slot={`task-manager-tab-${tabId}`}
                        onClick={() => setActiveTab(tabId)}
                        className={cn(
                          'relative pb-2 text-[12.5px] font-medium tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-45',
                          active
                            ? 'text-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {t(`taskManager.tabs.${tabId}`)}
                        {active ? (
                          <span
                            aria-hidden="true"
                            className="absolute right-0 bottom-0 left-0 h-[2px] rounded-[1px] bg-emphasis"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                {stream.paused ? (
                  <span className="pb-2 text-[11px] font-medium text-amber">
                    {t('taskManager.pausedTag')}
                  </span>
                ) : null}
              </nav>

              {/* 主体滚动视口 */}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {stream.snapshot ? (
                  effectiveTab === 'harnesses' && stream.snapshot.daemon ? (
                    <HarnessSessionTree
                      daemonSnapshot={stream.snapshot.daemon}
                      selectedEntity={selectedEntity}
                      onSelectHarness={(instanceId) =>
                        setSelectedEntity({ kind: 'harness', instanceId })
                      }
                      onFocusSession={handleFocusSession}
                    />
                  ) : effectiveTab === 'goroutines' && stream.snapshot.daemon ? (
                    <GoroutineRuntimePanel daemonSnapshot={stream.snapshot.daemon} />
                  ) : (
                    <ProcessTreeTable
                      snapshot={stream.snapshot}
                      runtime={dataSource.runtime}
                      selectedEntity={selectedEntity}
                      onSelectDaemonProcess={(pid, startTimeMarker) =>
                        setSelectedEntity({ kind: 'daemon-process', pid, startTimeMarker })
                      }
                      onSelectDesktopProcess={(pid, generationKey) =>
                        setSelectedEntity({ kind: 'desktop-process', pid, generationKey })
                      }
                    />
                  )
                ) : null}
              </div>
            </>
          )}
        </div>

        {/* 右侧按需只读检视抽屉（单层 Escape 收起） */}
        <AnimatePresence initial={false}>
          {selectedEntity && stream.snapshot ? (
            <ReadOnlyInspectorDrawer
              key={getInspectedEntityHistoryKey(selectedEntity)}
              target={selectedEntity}
              snapshot={stream.snapshot}
              deviceLabel={activeDeviceLabel}
              history={inspectedHistory}
              suspendEscape={deviceMenuOpen}
              onClose={() => setSelectedEntity(null)}
              onFocusSession={handleFocusSession}
            />
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
};
TaskManagerView.displayName = 'TaskManagerView';
